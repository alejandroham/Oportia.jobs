import hmac
import os
import re
import uuid
import json
import tempfile
import logging
from pathlib import Path
from datetime import datetime
from app.utils.concurrency import run_with_deadline
from app.utils.keywords import normalize as normalize_keywords, relevance_score

logger = logging.getLogger(__name__)
from typing import Optional, List, Dict, Any
from fastapi import FastAPI, UploadFile, File, Form, HTTPException, BackgroundTasks, Request, Depends
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse

from app.config import settings
from app import telemetry
from app.privacy.context import current_person
from app.agents.llm_context import current_ai_deadline, REQUEST_AI_BUDGET_SECONDS
import time
from pydantic import BaseModel, Field
from app.models.schemas import (
    CandidateProfile, UserPreferences, JobPosting, 
    FitEvaluation, ApplicationDraft, FeedbackAction, LLMConfig,
    OutcomeSubmission, UpskillPlan, CompetencyDiagnosticItem,
    LearningCourseResource, LearningPath, TutorPracticeChallenge,
    TutorEvaluationResult,
    StatelessJobEvaluationRequest, StatelessApplicationDraftRequest,
    StatelessInterviewPrepRequest, StatelessInterviewEvalRequest,
    StatelessCoachDiagnosticRequest, StatelessLearningPathRequest,
    StatelessTutorChallengeRequest, StatelessTutorEvalRequest,
    StatelessChatOpiRequest, JobSearchRequest, JobSearchResponse,
    StatelessJobRankRequest, StatelessOutcomeRequest, StatelessGapsRequest
)
from app.storage.db import db
from app.agents.profile_analyzer import (
    extract_text_from_file, analyze_cv, analyze_cv_content, assist_profile_content,
    suggest_roles_from_experience, tailor_profile_for_role
)
from app.agents.fit_evaluator import fit_evaluator
from app.agents.drafter_reviewer import drafter_reviewer
from app.agents.preference_learner import preference_learner
from app.agents.interview_coach import interview_coach
from app.agents.career_coach import career_coach
from app.agents.outcome_agent import outcome_agent
from app.agents.llm_provider import llm, LLMProviderError, AINotConnectedError
from app.agents import shared_ai
from app.agents.gap_analyzer import analyze_gaps
from app.agents.career_insights import career_insights
from app.agents.job_text_parser import parse_job_text, restricted_portal
from app.agents.shared_ai import SharedAIRequest, current_shared_ai_request
from app.agents.models import DEFAULT_GEMINI_MODEL, DEFAULT_OPENAI_MODEL, DEFAULT_CLAUDE_MODEL, CATALOG
from app.agents.llm_context import current_llm_credentials, LLMCredentials
from app.utils.cache import job_search_cache
from app.indexer.store import index_cache
from app.indexer.search import search_index, search_index_for_profile
from app.utils.rate_limiter import ai_rate_limiter, search_rate_limiter, feedback_rate_limiter, event_rate_limiter
from app.feedback import FeedbackRequest, FeedbackRateLimited, FeedbackUnavailable, save_feedback
from app.scrapers.remote_boards import RemoteBoardsScraper
from app.scrapers.linkedin_guest import LinkedInGuestScraper
from app.scrapers.url_parser import extract_job_from_url
from app.scrapers.chile_portals import ChilePortalsScraper
from app.scrapers.ats_scraper import ats_scraper
from app.agents.role_recommender import role_recommender
from app.utils.chile_regions import calculate_geographic_priority, detect_region_and_commune, get_all_regions_list
from app.models.schemas import (
    CompanyDirectoryItem, RoleRecommendation, GeneratedATSQuery
)

app = FastAPI(title="Oportia Jobs IA API", version=settings.VERSION)

# Restrict CORS to allowed origins (Task 1.6)
allowed_origins_list = [o.strip() for o in settings.ALLOWED_ORIGINS.split(",") if o.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["X-LLM-Provider", "X-LLM-Model", "X-Shared-AI-Remaining"],
)

@app.middleware("http")
async def extract_llm_credentials_middleware(request: Request, call_next):
    """
    Extracts ephemeral client-provided API keys from HTTP headers (Task 1.2).
    Keys are held only in a request-scoped ContextVar and immediately reset.
    Zero disk retention, zero logging.
    """
    provider = request.headers.get("X-LLM-Provider")
    api_key = request.headers.get("X-LLM-Key")
    model_name = request.headers.get("X-LLM-Model")

    # IA gratuita de Oportia: identidad anónima del navegador, IP y consentimiento.
    shared_req = SharedAIRequest(
        client_id=_clean_client_id(request.headers.get("X-Oportia-Client")),
        ip=_client_ip(request),
        consent=request.headers.get("X-Oportia-Shared-AI-Consent") == "1",
    )
    shared_token = current_shared_ai_request.set(shared_req)
    person_token = current_person.set(None)  # cada petición parte sin datos de nadie
    deadline_token = current_ai_deadline.set(time.monotonic() + REQUEST_AI_BUDGET_SECONDS)
    if api_key:
        token = current_llm_credentials.set(
            LLMCredentials(
                provider=(provider or "gemini").lower(),
                api_key=api_key.strip(),
                model_name=model_name
            )
        )
    else:
        token = current_llm_credentials.set(None)
    try:
        response = await call_next(request)
        if shared_req.remaining is not None:
            response.headers["X-Shared-AI-Remaining"] = str(shared_req.remaining)
        _record_request(request, response.status_code, shared_req, bool(api_key))
        return response
    finally:
        current_llm_credentials.reset(token)
        current_shared_ai_request.reset(shared_token)
        current_person.reset(person_token)
        current_ai_deadline.reset(deadline_token)


# Rutas que se cuentan en el portal de administración (solo el tipo de acción, nunca el contenido).
_TRACKED_ROUTES = {
    "/api/settings": "visita",
    "/api/jobs/search": "busqueda",
    "/api/profile/upload": "cv_subido",
    "/api/profile/reanalyze": "cv_reanalizado",
    "/api/profile/career-insights": "cargos_y_logros",
    "/api/jobs/rank": "compatibilidad_lote",
    "/api/jobs/evaluate": "compatibilidad_detalle",
    "/api/coach/gaps": "brechas",
    "/api/jobs/from-text": "oferta_pegada",
    "/api/jobs/import-url": "oferta_por_enlace",
    "/api/chat/opi": "chat_opi",
    "/api/opinion": "opinion",
    "/api/applications/draft": "cv_adaptado",
    "/api/coach/interview-prep": "entrevista_preparada",
    "/api/coach/interview-eval": "entrevista_evaluada",
}


def _record_request(request: Request, status: int, shared_req: "SharedAIRequest", own_key: bool) -> None:
    path = request.url.path
    ip = _client_ip(request)
    version = settings.VERSION
    if status == 429:
        telemetry.record("limite_peticiones", "seguridad", {"ruta": path}, shared_req.client_id, ip, version)
        return
    if status >= 500:
        telemetry.record("error_servidor", "error", {"ruta": path, "estado": status}, shared_req.client_id, ip, version)
        return
    kind = _TRACKED_ROUTES.get(path)
    if not kind or request.method == "OPTIONS":
        return
    ai = "propia" if own_key else ("gratuita" if shared_req.remaining is not None else "ninguna")
    telemetry.record(kind, "uso", {"ia": ai, "ok": status < 400}, shared_req.client_id, "", version)


def _client_ip(request: Request) -> str:
    forwarded_for = request.headers.get("X-Forwarded-For")
    if forwarded_for:
        return forwarded_for.split(",")[0].strip()
    return request.client.host if request.client else "127.0.0.1"


def _clean_client_id(value: Optional[str]) -> str:
    """ID anónimo generado en el navegador (UUID). Se descarta si no tiene forma válida."""
    v = (value or "").strip()
    if 8 <= len(v) <= 64 and all(c.isalnum() or c == "-" for c in v):
        return v
    return ""

FRONTEND_DIST = settings.BASE_DIR / "frontend" / "dist"

API_ROOT_PREFIXES = (
    "/profile", "/preferences", "/memory", "/chat", "/feedback",
    "/companies", "/roles", "/jobs", "/regions", "/applications",
    "/interview", "/coach", "/settings", "/purge-all", "/legacy-export"
)

STATIC_EXTENSIONS = (
    ".svg", ".webp", ".png", ".jpg", ".jpeg", ".ico", ".json",
    ".css", ".js", ".map", ".txt", ".woff", ".woff2", ".ttf"
)

@app.middleware("http")
async def ensure_api_prefix_middleware(request, call_next):
    """
    Transparently rewrites root endpoint requests (e.g. /settings, /profile, /jobs)
    to /api/* so frontend calls work seamlessly whether VITE_API_URL has /api or not.
    Static files and SPA navigation routes are NOT rewritten.
    """
    path = request.url.path
    if (
        path.startswith("/api")
        or path.startswith("/docs")
        or path.startswith("/openapi")
        or path.startswith("/redoc")
        or path.startswith("/assets")
        or path.startswith("/opi")
        or path.startswith("/health")
        or path == "/"
        or path.endswith(STATIC_EXTENSIONS)
    ):
        return await call_next(request)

    # Do not rewrite if it corresponds to an existing static file in frontend/dist
    if FRONTEND_DIST.exists():
        rel_path = path.lstrip("/")
        if (FRONTEND_DIST / rel_path).is_file():
            return await call_next(request)

    # Only rewrite known backend API prefixes
    if path.startswith(API_ROOT_PREFIXES):
        request.scope["path"] = f"/api{path}"

    return await call_next(request)

@app.exception_handler(LLMProviderError)
async def llm_provider_exception_handler(request: Request, exc: LLMProviderError):
    status_code = 400
    if exc.code == "invalid_key":
        status_code = 401
    elif exc.code in ("quota_exceeded", "ai_resting"):
        status_code = 429
    elif exc.code == "shared_ai_consent_required":
        status_code = 403
    elif exc.code == "timeout":
        status_code = 504
    elif exc.code == "service_unavailable":
        status_code = 503
    headers = {}
    if exc.code == "ai_resting":
        # DT-17: la app muestra "con demanda" y sabe cuándo reintentar.
        st = shared_ai.status()
        headers["X-Oportia-AI-State"] = str(st["state"])
        if st["retry_after"]:
            headers["Retry-After"] = str(st["retry_after"])
    return JSONResponse(
        status_code=status_code,
        content=exc.to_dict(),
        headers=headers
    )

@app.get("/health")
@app.get("/api/health")
def health_check():
    """Health check endpoint for Render, Vercel, and monitoring."""
    return {
        "status": "healthy",
        "service": "oportia-backend",
        "version": settings.VERSION,
        "provider": settings.DEFAULT_PROVIDER
    }

# --- Profile Endpoints ---

@app.get("/api/profile", response_model=CandidateProfile)
def get_profile():
    return db.get_profile()

@app.put("/api/profile", response_model=CandidateProfile)
def update_profile(profile: CandidateProfile):
    db.save_profile(profile)
    return profile

MAX_CV_BYTES = 4 * 1024 * 1024
CV_TOO_LARGE_MESSAGE = "Tu archivo pesa más de 4 MB. Guarda el PDF con menor tamaño (sin imágenes) o súbelo en Word."


@app.post("/api/profile/upload", dependencies=[Depends(ai_rate_limiter)])
async def upload_cv(file: UploadFile = File(...)):
    filename = file.filename or "cv.pdf"
    suffix = Path(filename).suffix.lower()
    if suffix not in [".pdf", ".docx", ".doc", ".txt"]:
        raise HTTPException(
            status_code=400,
            detail="Formato no compatible. Sube tu CV en PDF, Word (.docx) o texto (.txt)."
        )
    content = await file.read()
    if len(content) > MAX_CV_BYTES:
        # Vercel rechaza archivos de más de ~4,5 MB antes de llegar aquí; el límite propio da un mensaje claro.
        raise HTTPException(status_code=413, detail=CV_TOO_LARGE_MESSAGE)
    with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tmp:
        tmp_path = Path(tmp.name)
        tmp.write(content)

    try:
        text = extract_text_from_file(tmp_path)
    finally:
        try:
            if tmp_path.exists():
                tmp_path.unlink()
        except Exception as e:
            logger.warning(f"Error unlinking temp file {tmp_path}: {e}")

    if not text:
        detail = ("No pudimos leer un archivo .doc antiguo. Guárdalo como .docx o PDF y vuelve a subirlo." if suffix == ".doc"
                  else "No encontramos texto en el archivo. Si es un PDF escaneado (una imagen), súbelo en Word o como PDF con texto seleccionable.")
        raise HTTPException(status_code=400, detail=detail)

    # Sin estado: el perfil vuelve al navegador (IndexedDB); el servidor no lo guarda.
    # Usa la IA si la persona tiene su clave o aceptó la IA gratuita; si no, el lector por secciones.
    profile, method, note = analyze_cv(text)
    return {"message": "CV analizado exitosamente", "profile": profile, "method": method, "note": note}


class ReanalyzeCVRequest(BaseModel):
    text: str = Field(min_length=50, max_length=200_000)


@app.post("/api/profile/reanalyze", dependencies=[Depends(ai_rate_limiter)])
def reanalyze_cv(req: ReanalyzeCVRequest):
    """Vuelve a analizar el texto del CV ya cargado (por ejemplo, después de activar la IA). Sin estado."""
    profile, method, note = analyze_cv(req.text)
    return {"profile": profile, "method": method, "note": note}

@app.post("/api/profile/extract-preview")
async def extract_profile_preview(file: UploadFile = File(...)):
    filename = file.filename or ""
    suffix = Path(filename).suffix.lower()
    if suffix not in [".pdf", ".docx", ".doc"]:
        raise HTTPException(
            status_code=400,
            detail="Formato no compatible. Por favor sube tu currículum exclusivamente en formato PDF (.pdf) o Word (.docx, .doc)."
        )
    with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tmp:
        tmp_path = Path(tmp.name)
        content = await file.read()
        tmp.write(content)

    try:
        text = extract_text_from_file(tmp_path)
    finally:
        try:
            if tmp_path.exists():
                tmp_path.unlink()
        except Exception as e:
            logger.warning(f"Error unlinking temp file {tmp_path}: {e}")

    if not text:
        raise HTTPException(status_code=400, detail="No se pudo extraer texto del archivo subido.")

    # Extract without saving to DB (requires explicit candidate review & confirmation)
    extracted = analyze_cv_content(text, save_to_db=False)
    return {
        "message": "Currículum analizado para revisión previa",
        "extracted_profile": extracted,
        "filename": filename,
        "text_length": len(text)
    }

@app.post("/api/profile/ai-assist")
def ai_assist_profile_endpoint(data: dict):
    section = data.get("section", "summary")
    action = data.get("action", "improve")
    current_text = data.get("current_text", "")
    target_role = data.get("target_role")
    res = assist_profile_content(section, action, current_text, target_role)
    return res

@app.post("/api/profile/import-linkedin")
async def import_from_linkedin():
    raise HTTPException(
        status_code=400,
        detail="La importación directa desde perfiles de LinkedIn ha sido deshabilitada para evitar distorsiones en la experiencia profesional. Por favor sube tu currículum oficial en formato PDF (.pdf) o Word (.docx, .doc)."
    )

class CareerInsightsRequest(BaseModel):
    profile: CandidateProfile
    preferences: Optional[UserPreferences] = None
    use_ai: bool = True


@app.post("/api/profile/career-insights", dependencies=[Depends(ai_rate_limiter)])
def career_insights_endpoint(req: CareerInsightsRequest):
    """Cargos afines (con resumen) y logros STAR desde el CV, en una sola consulta a la IA. Sin estado."""
    if not _has_analyzed_cv(req.profile):
        raise HTTPException(status_code=400, detail="Para sugerir cargos y logros primero sube tu CV en Mi perfil.")
    return career_insights(req.profile, req.preferences, use_ai=req.use_ai)


@app.api_route("/api/profile/suggest-roles", methods=["GET", "POST"])
def suggest_roles_endpoint(data: Optional[dict] = None):
    """Generates suggested career roles derived directly from candidate's CV experiences and taxonomy"""
    profile = None
    if data and data.get("profile"):
        try:
            profile = CandidateProfile(**data["profile"])
        except Exception:
            profile = None
    if not profile:
        profile = db.get_profile()
    if not profile or not profile.name or profile.name.lower() == "candidato":
        return []
    return suggest_roles_from_experience(profile)

@app.post("/api/profile/tailor-version")
def tailor_version_endpoint(data: dict):
    """Tailors headline, executive summary, and prioritizes skills for a target role without hallucinations"""
    target_role = data.get("target_role", "").strip()
    version_name = data.get("version_name", "").strip() or None
    if not target_role:
        raise HTTPException(status_code=400, detail="Debes indicar un cargo objetivo para optimizar la versión.")
    
    profile_data = data.get("profile")
    if profile_data:
        profile = CandidateProfile(**profile_data)
    else:
        profile = db.get_profile()

    if not profile or not profile.name or profile.name.lower() == "candidato":
        raise HTTPException(status_code=400, detail="Se requiere un currículum cargado para optimizar con IA.")

    tailored = tailor_profile_for_role(profile, target_role, version_name)
    return tailored

# --- Preferences & Learning Endpoints ---

@app.get("/api/preferences", response_model=UserPreferences)
def get_preferences():
    return db.get_preferences()

@app.put("/api/preferences", response_model=UserPreferences)
def update_preferences(prefs: UserPreferences):
    db.save_preferences(prefs)
    return prefs

@app.post("/api/memory/consolidate", response_model=UserPreferences)
def consolidate_ai_memory():
    """Triggers deep cognitive memory synthesis across CV, Applications, Radar & STAR answers"""
    return preference_learner.consolidate_memory()

@app.post("/api/memory/reset", response_model=UserPreferences)
def reset_ai_memory():
    """Wipes all learned memory, DNA, STAR stories and feedback history to start 100% fresh"""
    return preference_learner.reset_memory()

@app.delete("/api/memory/stories/{story_id}", response_model=UserPreferences)
def delete_learned_star_story(story_id: str):
    """Allows user to remove a learned STAR story from memory"""
    prefs = db.get_preferences()
    prefs.learned_star_stories = [s for s in prefs.learned_star_stories if s.id != story_id]
    preference_learner._update_maturity(prefs)
    db.save_preferences(prefs)
    return prefs

@app.post("/api/chat/opi", dependencies=[Depends(ai_rate_limiter)])
def chat_opi_stateless(req: StatelessChatOpiRequest):
    """
    Stateless conversational Opi Copilot endpoint (Option A).
    Accepts message, profile, preferences, history.
    Zero server disk read/write.
    """
    creds = current_llm_credentials.get()
    has_key = bool(creds and creds.api_key) or shared_ai.is_enabled()
    if not has_key:
        raise HTTPException(
            status_code=403,
            detail=(
                "Opi Copiloto requiere una clave de API activa (Google Gemini, OpenAI o Claude). "
                "La clave se custodia exclusivamente en tu navegador y viaja de forma segura por petición."
            )
        )
    return preference_learner.chat_and_learn(
        message=req.message,
        chat_history=req.history,
        profile=req.profile,
        prefs=req.preferences,
        save_to_db=False
    )

# 1.6.14 (H-2): el chat que usa la app tiene el mismo freno por minuto que las otras rutas de IA.
@app.post("/api/memory/chat", dependencies=[Depends(ai_rate_limiter)])
def memory_chat(payload: dict):
    """Conversational Memory Coach to feed and enrich AI cognitive memory in real-time"""
    message = payload.get("message", "").strip()
    history = payload.get("history", [])
    if not message:
        raise HTTPException(status_code=400, detail="El mensaje no puede estar vacío.")

    creds = current_llm_credentials.get()
    has_key = bool(creds and creds.api_key) or shared_ai.is_enabled()
    if not has_key:
        raise HTTPException(
            status_code=403,
            detail=(
                "Opi Copiloto requiere una clave de API activa (Google Gemini, OpenAI o Claude) para interactuar en vivo. "
                "La clave no es guardada por la aplicación en servidores externos y se mantiene 100% segura y cifrada en tu propio equipo."
            )
        )

    profile_data = payload.get("profile")
    prefs_data = payload.get("preferences")
    profile = CandidateProfile(**profile_data) if profile_data else None
    prefs = UserPreferences(**prefs_data) if prefs_data else None
    if settings.STATELESS:
        # Nunca leer ni guardar "lo que Opi sabe" en el disco compartido del servidor.
        save_to_db = False
        profile = profile or CandidateProfile()
        prefs = prefs or UserPreferences()
    else:
        save_to_db = not (profile or prefs)

    result = preference_learner.chat_and_learn(
        message=message,
        chat_history=history,
        profile=profile,
        prefs=prefs,
        save_to_db=save_to_db,
        mode=payload.get("mode"),  # 1.6.14: "chat", "entrevista" o "mejorar_cv" (el último que devolvió Opi)
        job=payload.get("job") if isinstance(payload.get("job"), dict) else None,  # 1.6.19: oferta de la entrevista
        jobs=payload.get("jobs") if isinstance(payload.get("jobs"), list) else None,  # 1.6.20 (H-3): ofertas del navegador
    )
    return result

@app.post("/api/feedback")
def record_feedback(event: FeedbackAction):
    updated_prefs = preference_learner.process_feedback(event)
    return {"status": "success", "learned_insights": updated_prefs.auto_learned_insights}

# --- Companies Directory & ATS Endpoints ---

@app.get("/api/companies", response_model=List[CompanyDirectoryItem])
def list_companies(country: Optional[str] = None, industry: Optional[str] = None):
    return db.get_companies(country=country, industry=industry)

def _has_analyzed_cv(profile: Optional[CandidateProfile]) -> bool:
    """Verifies that a real CV has been uploaded and analyzed before allowing AI evaluations."""
    if not profile or not profile.name or profile.name.strip().lower() == "candidato":
        return False
    return bool(profile.experiences or profile.technical_skills or profile.headline or profile.primary_profession)

@app.get("/api/roles/recommendations", response_model=List[RoleRecommendation])
def get_role_recommendations(force_refresh: bool = False):
    profile = db.get_profile()
    if not _has_analyzed_cv(profile):
        return []

    existing = db.get_role_recommendations()
    # Auto-refresh if stored recs are legacy placeholders (<=3 or containing 'Profesional & Especialidad')
    is_stale_or_default = False
    if existing:
        if len(existing) < 4 or any("Profesional & Especialidad" in r.role_family for r in existing):
            is_stale_or_default = True

    if existing and not force_refresh and not is_stale_or_default:
        return existing

    prefs = db.get_preferences()
    recs = role_recommender.recommend_roles(profile, prefs)
    db.save_role_recommendations(recs)
    return recs

@app.post("/api/roles/recommendations/{rec_id}/status", response_model=RoleRecommendation)
def update_role_rec_status(rec_id: str, data: dict):
    approved = data.get("approved", True)
    updated = db.update_role_recommendation_status(rec_id, approved=approved)
    if not updated:
        raise HTTPException(status_code=404, detail="Recomendación no encontrada")
    return updated

@app.get("/api/roles/ats-queries", response_model=List[GeneratedATSQuery])
def get_ats_queries():
    profile = db.get_profile()
    if not _has_analyzed_cv(profile):
        return []

    prefs = db.get_preferences()
    recs = db.get_role_recommendations()
    if not recs:
        recs = role_recommender.recommend_roles(profile, prefs)
        db.save_role_recommendations(recs)
    queries = role_recommender.generate_ats_queries(profile, prefs, recs)
    return queries

@app.post("/api/jobs/scrape-query")
def scrape_custom_query(data: dict):
    query = data.get("query")
    if not query:
        raise HTTPException(status_code=400, detail="Consulta no proporcionada")
    jobs = ats_scraper.search(keywords=query, limit=15)
    added = db.save_jobs(jobs)
    return {
        "message": f"Búsqueda ATS ejecutada: {len(jobs)} ofertas encontradas ({added} nuevas).",
        "total_fetched": len(jobs),
        "new_added": added,
        "query": query
    }

# --- Jobs & Radar Endpoints ---

@app.get("/api/regions")
def list_regions():
    """Returns official list of all 16 Chilean regions and communes for filters."""
    return get_all_regions_list()

@app.get("/api/jobs", response_model=List[JobPosting])
def list_jobs(status: Optional[str] = None):
    jobs = db.get_jobs(status=status)
    prefs = db.get_preferences()
    profile = db.get_profile()
    user_reg = prefs.preferred_region or profile.region or None
    user_comm = prefs.preferred_communes[0] if prefs.preferred_communes else (profile.commune or None)

    # Dynamically annotate region and geographic priority according to user's active preferences
    for j in jobs:
        geo_cat, _, reg, comm = calculate_geographic_priority(
            j.location,
            user_region=user_reg,
            user_commune=user_comm
        )
        if reg and not j.region:
            j.region = reg
        if comm and not j.commune:
            j.commune = comm
        j.is_user_region = (geo_cat == "user_region")
        if not j.modality:
            j.modality = "Remoto" if j.is_remote else "Presencial"

    return jobs

# Límite por grupo de portales chilenos y total de la búsqueda (las funciones serverless cortan ~10 s).
SEARCH_SOURCE_DEADLINE_SECONDS = 6.0
SEARCH_TOTAL_DEADLINE_SECONDS = 7.0
# Con al menos estas ofertas del índice diario se responde al instante, sin buscar en vivo.
INDEX_MIN_RESULTS = 8

def _annotate_search_results(jobs: List[JobPosting], req: JobSearchRequest) -> None:
    """Región, comuna, modalidad y si la oferta está en la región de la persona."""
    for j in jobs:
        geo_cat, _, reg, comm = calculate_geographic_priority(
            j.location,
            user_region=req.region,
            user_commune=req.commune
        )
        if reg and not j.region:
            j.region = reg
        if comm and not j.commune:
            j.commune = comm
        j.is_user_region = (geo_cat == "user_region")
        if not j.modality:
            j.modality = "Remoto" if j.is_remote else "Presencial"


@app.post("/api/opinion", dependencies=[Depends(feedback_rate_limiter)])
def submit_feedback(req: FeedbackRequest):
    """Opinión sobre la app. Contacto solo con autorización. No se guarda nada en el servidor."""
    if req.website:
        # Bot (llenó el campo trampa): se responde igual, sin guardar nada.
        telemetry.record("bot_opiniones", "seguridad", {}, app_version=settings.VERSION)
        return {"ok": True, "id": str(uuid.uuid4())}
    try:
        feedback_id = save_feedback(req, settings.VERSION)
    except FeedbackRateLimited as e:
        raise HTTPException(status_code=429, detail=str(e))
    except FeedbackUnavailable as e:
        raise HTTPException(status_code=503, detail=str(e))
    return {"ok": True, "id": feedback_id}


# Eventos que ocurren solo en el navegador (aceptar un aviso, descargar un PDF). Lista cerrada de tipos y de
# valores: nunca contenido, nombres, correos ni el CV. Se guardan con la misma huella diaria anónima.
CLIENT_EVENTS = {
    "consentimiento_ia": {"accion": {"acepta", "retira"}, "version": None, "codigo": None},
    "pdf_cv": {"tipo": {"base", "adaptado"}},
    "pdf_carta": {},
    "comprobante_ia": {},
}


class ClientEvent(BaseModel):
    kind: str
    detail: Dict[str, str] = {}


@app.post("/api/event", dependencies=[Depends(event_rate_limiter)])
def client_event(ev: ClientEvent, request: Request):
    spec = CLIENT_EVENTS.get(ev.kind)
    if spec is None:
        raise HTTPException(status_code=400, detail="Tipo de evento no permitido.")
    detail = {}
    for key, allowed in spec.items():
        value = str(ev.detail.get(key, ""))[:20]
        if not value:
            continue
        if allowed is None and re.fullmatch(r"[A-Za-z0-9-]{1,20}", value):
            detail[key] = value  # versión (2026-11-18) o código de comprobante (A1B2C3D4)
        elif allowed and value in allowed:
            detail[key] = value
    client_id = _clean_client_id(request.headers.get("X-Oportia-Client"))
    telemetry.record(ev.kind, "uso", detail, client_id, "", settings.VERSION)
    return {"ok": True}


@app.get("/api/status")
def public_status():
    """
    Resumen PÚBLICO del servicio (sin datos personales) para el portal de administración y monitoreo:
    versión, índice diario e IA gratuita. Se puede leer desde cualquier origen (CORS *, sin credenciales).
    """
    index = index_cache.get()
    body = {
        "version": settings.VERSION,
        "index": {
            "available": bool(index),
            "generated_at": (index or {}).get("generated_at"),
            "count": (index or {}).get("count", 0),
            "new_today": (index or {}).get("new_today", 0),
            "sources": (index or {}).get("sources", {}),
            "areas": (index or {}).get("areas", {}),
        },
        # DT-17: "state" ok | busy (con demanda; retry_after en segundos) | off.
        "shared_ai": {"available": shared_ai.is_enabled(), "daily_limit": shared_ai.per_user_limit(), **shared_ai.status()},
    }
    return JSONResponse(body, headers={"Access-Control-Allow-Origin": "*", "Cache-Control": "no-store"})


@app.get("/api/jobs/index/status")
def job_index_status():
    """Estado del índice diario (sin ofertas): fecha, total, nuevas de hoy, áreas y fuentes."""
    index = index_cache.get()
    if not index:
        return {"available": False}
    return {
        "available": True,
        "generated_at": index.get("generated_at"),
        "count": index.get("count", 0),
        "new_today": index.get("new_today", 0),
        "areas": index.get("areas", {}),
        "sources": index.get("sources", {}),
    }


@app.get("/api/cron/daily-index")
def cron_daily_index(request: Request):
    """
    1.6.17: Vercel Cron llama aquí a las 11 y 12 UTC; a las 08 de Chile se pide a GitHub armar el índice
    y enviar el correo. Así el correo llega a la hora (la programación de GitHub partía con horas de atraso).
    """
    from app.indexer import trigger
    secret = (os.environ.get("CRON_SECRET") or "").strip()
    token = (os.environ.get("GITHUB_DISPATCH_TOKEN") or "").strip()
    if not secret or not token:
        missing = [name for name, v in (("CRON_SECRET", secret), ("GITHUB_DISPATCH_TOKEN", token)) if not v]
        raise HTTPException(status_code=503, detail=f"Índice a hora fija desactivado: falta {' y '.join(missing)} en Vercel.")
    if not hmac.compare_digest(request.headers.get("Authorization", ""), f"Bearer {secret}"):
        raise HTTPException(status_code=401, detail="No autorizado.")
    now = trigger.now_utc()
    if not trigger.is_index_hour(now):
        return {"dispatched": False, "reason": f"En Chile son las {trigger.chile_time(now):%H:%M}; el índice se pide a las 08."}
    trigger.dispatch(token, os.environ.get("GITHUB_REPOSITORY") or trigger.DEFAULT_REPO)
    return {"dispatched": True}


@app.post("/api/jobs/search", response_model=JobSearchResponse, dependencies=[Depends(search_rate_limiter)])
def search_jobs_stateless(req: JobSearchRequest):
    """
    Stateless job search across Chilean portals, Remote boards, and ATS corporativo (Option A).
    Executes sources concurrently and returns whatever arrives within ~7s.
    Results are cached in server RAM for 15 minutes.
    Zero server disk retention (db.save_jobs is NEVER called).
    """
    cache_key = (
        f"{normalize_keywords(req.keywords)}:{req.remote_only}:{req.search_scope}:{req.region}:{req.commune}:{req.live}:"
        + "|".join(sorted(normalize_keywords(t) for t in (req.profile_keywords or [])[:15]))
    )
    cached = job_search_cache.get(cache_key)
    if cached is not None:
        if isinstance(cached, JobSearchResponse):
            return cached
        if isinstance(cached, dict):
            return JobSearchResponse(**cached)
        if isinstance(cached, list):
            return JobSearchResponse(jobs=cached, sources_failed=[], total=len(cached))

    kw = req.keywords.strip()
    jobs: List[JobPosting] = []
    sources_failed: List[str] = []

    # "regional" (filtro "Solo mi región") busca en Chile; la región se aplica al anotar y en el frontend.
    scope = "chile" if req.search_scope == "regional" else req.search_scope

    # Índice diario (solo Chile): primero, y si alcanza, sin esperar a los portales.
    index = index_cache.get() if scope in ("chile", "all") else None
    profile_terms = [t for t in (req.profile_keywords or []) if t.strip()][:15]
    if index and profile_terms:
        # "Para ti": búsqueda + palabras clave del perfil (sin repetir).
        index_hits = search_index_for_profile(index, ([kw] if kw else []) + profile_terms, remote_only=req.remote_only)
    else:
        index_hits = search_index(index, kw, remote_only=req.remote_only) if index else []
    index_meta = {
        "index_generated_at": (index or {}).get("generated_at"),
        "index_count": int((index or {}).get("count") or 0),
    }
    if index_hits and not req.live and len(index_hits) >= INDEX_MIN_RESULTS:
        _annotate_search_results(index_hits, req)
        response = JobSearchResponse(jobs=index_hits, total=len(index_hits), from_index=True, **index_meta)
        job_search_cache.set(cache_key, response)
        return response
    jobs.extend(index_hits)

    def fetch_remote_boards():
        return RemoteBoardsScraper().search_with_status(keywords=kw, remote_only=req.remote_only, limit=20)

    def fetch_linkedin_remote():
        # LinkedIn sin ubicación devuelve ofertas de EE. UU.; solo se usa para trabajo remoto.
        return LinkedInGuestScraper().search(keywords=kw, remote_only=True, limit=8), []

    def fetch_chile():
        return ChilePortalsScraper().search_with_status(
            keywords=kw, remote_only=req.remote_only, limit=40, deadline=SEARCH_SOURCE_DEADLINE_SECONDS
        )

    def fetch_ats():
        return ats_scraper.search(keywords=kw, remote_only=req.remote_only, limit=15), []

    tasks: Dict[str, Any] = {}
    if scope in ("global", "all"):
        tasks["Tableros Remotos"] = fetch_remote_boards
        if req.remote_only:
            tasks["LinkedIn Remoto"] = fetch_linkedin_remote
    if scope in ("chile", "all"):
        tasks["Portales Chile"] = fetch_chile
    tasks["ATS Corporativo"] = fetch_ats

    results, failed_groups = run_with_deadline(tasks, deadline=SEARCH_TOTAL_DEADLINE_SECONDS)
    sources_failed.extend(failed_groups)
    for result in results.values():
        if isinstance(result, tuple):
            found_jobs, partial_failures = result
            jobs.extend(found_jobs)
            sources_failed.extend(partial_failures or [])
        elif isinstance(result, list):
            jobs.extend(result)

    _annotate_search_results(jobs, req)

    # Deduplicate by url or title+company
    seen = set()
    deduped: List[JobPosting] = []
    for j in jobs:
        uniq = j.url or f"{j.title}:{j.company}".lower()
        if uniq not in seen:
            seen.add(uniq)
            deduped.append(j)

    # Relevancia central (todas las fuentes): se descartan las que no son del área buscada
    # y se ordenan primero las que coinciden en el cargo.
    if kw or profile_terms:
        # Con palabras clave del perfil, basta calzar con la búsqueda o con alguna de ellas.
        terms = ([kw] if kw else []) + profile_terms
        scored = [(max(relevance_score(j.title, j.description or "", t) for t in terms), i, j) for i, j in enumerate(deduped)]
        deduped = [j for score, i, j in sorted((x for x in scored if x[0] > 0), key=lambda x: (-x[0], x[1]))]

    response = JobSearchResponse(
        jobs=deduped,
        sources_failed=sorted(list(set(sources_failed))),
        total=len(deduped),
        **index_meta,
    )
    # No guardar en caché resultados incompletos: la próxima búsqueda reintenta las fuentes caídas.
    if not response.sources_failed:
        job_search_cache.set(cache_key, response)
    return response

@app.post("/api/jobs/scrape")
def trigger_scrape(keywords: Optional[str] = None, remote_only: bool = False, scope: str = "chile"):
    """
    Scrape job postings from multiple sources dynamically based on candidate profession.
    """
    prefs = db.get_preferences()
    profile = db.get_profile()

    # Dynamic search keyword: prefer user keyword, then profile primary profession, then target_roles
    kw = keywords or (profile.primary_profession or (prefs.target_roles[0] if prefs.target_roles else ""))
    user_reg = prefs.preferred_region or profile.region or None
    user_comm = prefs.preferred_communes[0] if prefs.preferred_communes else (profile.commune or None)

    jobs: list = []

    # ── International / Global remote boards ────────────────────────────────
    if scope in ("global", "all"):
        try:
            remote_scraper = RemoteBoardsScraper()
            global_jobs = remote_scraper.search(keywords=kw, remote_only=remote_only, limit=20)
            jobs.extend(global_jobs)
        except Exception as e:
            import logging; logging.getLogger(__name__).warning(f"Remote boards error: {e}")

        try:
            linkedin_scraper = LinkedInGuestScraper()
            li_jobs = linkedin_scraper.search(keywords=kw, remote_only=remote_only, limit=8)
            jobs.extend(li_jobs)
        except Exception:
            pass

    # ── Chilean Portals ──────────────────────────────────────────────────────
    if scope in ("chile", "all"):
        try:
            chile_scraper = ChilePortalsScraper()
            chile_jobs = chile_scraper.search(keywords=kw, remote_only=remote_only, limit=40)
            jobs.extend(chile_jobs)
        except Exception as e:
            import logging; logging.getLogger(__name__).warning(f"Chile portals error: {e}")

    # ── Direct ATS Corporate Scraper (Workday, Greenhouse, Lever, Ashby) ──
    try:
        ats_jobs = ats_scraper.search(keywords=kw, remote_only=remote_only, limit=15)
        jobs.extend(ats_jobs)
    except Exception as e:
        import logging; logging.getLogger(__name__).warning(f"ATS direct error: {e}")

    # Annotate all scraped jobs with geographic categorization & modality
    for j in jobs:
        geo_cat, _, reg, comm = calculate_geographic_priority(
            j.location,
            user_region=user_reg,
            user_commune=user_comm
        )
        if reg and not j.region:
            j.region = reg
        if comm and not j.commune:
            j.commune = comm
        j.is_user_region = (geo_cat == "user_region")
        if not j.modality:
            j.modality = "Remoto" if j.is_remote else "Presencial"

    added = db.save_jobs(jobs)
    scope_labels = {
        "global": "portales internacionales remotos + ATS",
        "chile": "portales chilenos (nacional + regional) + ATS",
        "all": "portales globales + chilenos + ATS Corporativo"
    }
    return {
        "message": f"Radar actualizado ({kw or 'búsqueda general'}) — {scope_labels.get(scope, scope)}: {len(jobs)} vacantes encontradas ({added} nuevas).",
        "total_fetched": len(jobs),
        "new_added": added,
        "scope": scope,
        "user_region": user_reg,
        "sources": list({j.source for j in jobs})
    }

class JobFromTextRequest(BaseModel):
    text: str = Field(min_length=60, max_length=30_000)
    url: Optional[str] = Field(default=None, max_length=2000)
    use_ai: bool = True


@app.post("/api/jobs/from-text", dependencies=[Depends(ai_rate_limiter)])
def job_from_text(req: JobFromTextRequest):
    """'Pegar el texto de una oferta' (uso personal). Sin estado: la oferta vuelve al navegador."""
    url = (req.url or "").strip() or None
    if url and not re.match(r"^https?://", url):
        url = None
    job, method, note = parse_job_text(req.text, url, use_ai=req.use_ai)
    return {"job": job, "method": method, "note": note}


@app.post("/api/jobs/import-url")
def import_job_from_url(data: dict):
    url = data.get("url")
    if not url:
        raise HTTPException(status_code=400, detail="URL es requerida")
    portal = restricted_portal(url)
    if portal:
        telemetry.record("portal_restringido", "seguridad", {"portal": portal}, app_version=settings.VERSION)
        # Sus condiciones prohíben que otras apps lean o reproduzcan sus avisos: el servidor no descarga la página.
        raise HTTPException(
            status_code=400,
            detail=f"{portal} no permite que otras apps lean sus avisos. Abre la oferta, copia su texto y usa «Pegar texto» en esta misma ventana.",
        )

    parsed = extract_job_from_url(url)
    if "error" in parsed:
        raise HTTPException(status_code=400, detail=parsed["error"])

    job = JobPosting(
        title=parsed.get("title", "Posición Detectada"),
        company=parsed.get("company", "Empresa Externa"),
        location=parsed.get("location", "Remoto"),
        is_remote=parsed.get("is_remote", True),
        description=parsed.get("description", ""),
        url=url,
        source="url_import"
    )

    if not settings.STATELESS:
        db.save_jobs([job])
    return {"message": "Oferta importada exitosamente", "job": job}

@app.post("/api/jobs/evaluate", response_model=FitEvaluation, dependencies=[Depends(ai_rate_limiter)])
def evaluate_job_stateless(req: StatelessJobEvaluationRequest):
    """
    Pure stateless fit evaluation (Option A).
    Evaluates fit score directly from client-provided job, profile, and preferences.
    Zero server disk read/write.
    """
    if not _has_analyzed_cv(req.profile):
        raise HTTPException(
            status_code=400,
            detail="Para evaluar el Fit Score con IA primero debes cargar tu currículum vitae."
        )
    return fit_evaluator.evaluate(req.job, req.profile, req.preferences, persist=False)


AI_BUSY_MESSAGE = ("La IA está con mucha demanda en este momento. Tus porcentajes no se perdieron: "
                   "Oportia lo intentará de nuevo en unos minutos.")

# Máximo de ofertas por consulta de "Ordenar ofertas con IA" (una sola llamada a la IA).
RANK_MAX_JOBS = 15


@app.post("/api/jobs/rank", dependencies=[Depends(ai_rate_limiter)])
def rank_jobs_stateless(req: StatelessJobRankRequest):
    """
    "Ordenar ofertas con IA" sin estado: el navegador envía su perfil y las ofertas.
    Reemplaza a /api/jobs/batch-rank, que buscaba el CV en el disco del servidor (vacío en Vercel).
    Una sola consulta a la IA (descuenta 1 del cupo gratuito).
    """
    if not _has_analyzed_cv(req.profile):
        raise HTTPException(
            status_code=400,
            detail="Para ordenar ofertas con IA primero sube tu CV en Mi perfil.",
        )
    jobs = req.jobs[:RANK_MAX_JOBS]
    if not jobs:
        return {"results": []}
    try:
        return {"results": fit_evaluator.quick_rank(jobs, req.profile, req.preferences)}
    except LLMProviderError as e:
        # Google con alta demanda (503) o lento: no es un error de Oportia ni de la persona.
        # Se responde 200 con "busy" para que la app muestre un aviso tranquilo y reintente más tarde.
        if e.code not in ("service_unavailable", "timeout"):
            raise
        telemetry.record("ia_ocupada", "error", {"ruta": "/api/jobs/rank", "codigo": e.code}, "", "", settings.VERSION)
        return {"results": [], "busy": True, "message": AI_BUSY_MESSAGE}

@app.post("/api/jobs/{job_id}/evaluate", response_model=FitEvaluation)
def evaluate_job(job_id: str):
    profile = db.get_profile()
    if not _has_analyzed_cv(profile):
        raise HTTPException(
            status_code=400,
            detail="Para evaluar el Fit Score con IA primero debes cargar y analizar tu currículum vitae en 'Perfil & CV'."
        )

    job = db.get_job_by_id(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Empleo no encontrado")
    
    prefs = db.get_preferences()
    evaluation = fit_evaluator.evaluate(job, profile, prefs)
    return evaluation

@app.get("/api/jobs/{job_id}/evaluation", response_model=Optional[FitEvaluation])
def get_job_evaluation(job_id: str):
    return db.get_evaluation(job_id)

@app.post("/api/jobs/batch-rank")
def batch_rank_jobs():
    profile = db.get_profile()
    if not _has_analyzed_cv(profile):
        raise HTTPException(
            status_code=400,
            detail="No se puede evaluar el Fit Score sin un currículum cargado y analizado. Carga tu CV primero en 'Perfil & CV'."
        )

    jobs = db.get_jobs()
    prefs = db.get_preferences()

    evaluated_count = 0
    # Evaluate unevaluated jobs first (or top batch)
    unevaluated = [j for j in jobs if j.fit_score is None]
    target_jobs = unevaluated if unevaluated else jobs
    for job in target_jobs[:20]:
        fit_evaluator.evaluate(job, profile, prefs)
        evaluated_count += 1

    return {"message": f"{evaluated_count} ofertas evaluadas con IA y ordenadas por Fit Score (de mayor a menor porcentaje)."}

@app.post("/api/jobs/{job_id}/track", response_model=JobPosting)
def track_job_endpoint(job_id: str):
    job = db.track_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Empleo no encontrado")
    return job

@app.put("/api/jobs/{job_id}", response_model=JobPosting)
def update_job_endpoint(job_id: str, data: dict):
    updated = db.update_job(job_id, data)
    if not updated:
        raise HTTPException(status_code=404, detail="Empleo no encontrado")
    return updated

@app.post("/api/jobs/{job_id}/classify", response_model=JobPosting)
def classify_job_endpoint(job_id: str, data: dict):
    status = data.get("status")
    allowed_statuses = (
        "offer", "rejected", "applied", "interviewing", "saved", "responded",
        "eval_pending", "eval_approved", "eval_discarded",
        "preparing", "ready_to_send", "pending_send",
        "applied_no_response", "contact_received",
        "interview_scheduled", "interview_done", "in_evaluation", "final_stage"
    )
    if status not in allowed_statuses:
        raise HTTPException(status_code=400, detail="Estado de clasificación inválido")
    reason = data.get("reason")
    feedback = data.get("feedback")
    classified = db.classify_job(job_id, status=status, reason=reason, feedback=feedback)
    if not classified:
        raise HTTPException(status_code=404, detail="Empleo no encontrado")
    return classified

@app.post("/api/jobs/{job_id}/history", response_model=JobPosting)
def add_job_history_endpoint(job_id: str, data: dict):
    updated = db.add_job_history_event(job_id, data)
    if not updated:
        raise HTTPException(status_code=404, detail="Empleo no encontrado")
    return updated

@app.delete("/api/jobs/{job_id}/history/{event_id}", response_model=JobPosting)
def delete_job_history_endpoint(job_id: str, event_id: str):
    updated = db.delete_job_history_event(job_id, event_id)
    if not updated:
        raise HTTPException(status_code=404, detail="Empleo o evento no encontrado")
    return updated

@app.delete("/api/jobs/{job_id}")
def delete_job(job_id: str, from_section: str = "radar"):
    db.delete_job(job_id, from_section=from_section)
    msg = "Oportunidad descartada del Radar" if from_section == "radar" else "Registro eliminado del Seguimiento"
    return {"message": msg}

@app.delete("/api/jobs")
def clear_all_jobs():
    db.clear_radar_jobs()
    return {"message": "Radar limpiado exitosamente. Las ofertas en Seguimiento se mantienen protegidas."}

@app.put("/api/jobs/{job_id}/status")
def update_job_status_endpoint(job_id: str, data: dict):
    new_status = data.get("status", "saved")
    job = db.get_job_by_id(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Empleo no encontrado")
    db.update_job_status(job_id, status=new_status)
    return {"message": f"Estado actualizado a {new_status}"}

@app.post("/api/jobs/outcome")
def register_job_outcome_stateless(req: StatelessOutcomeRequest):
    """
    Registrar el resultado de una postulación sin estado: el navegador envía la oferta, el perfil
    y las preferencias, y recibe el plan de mejora y el aprendizaje para guardarlos localmente.
    """
    prefs = req.preferences or UserPreferences()
    job = req.job.model_copy(deep=True)
    plan = outcome_agent.process_outcome(req.submission, job, req.profile, prefs, persist=False)
    return {
        "plan": plan,
        "upskill_recommendations": job.upskill_recommendations,
        "auto_learned_insights": prefs.auto_learned_insights,
    }


@app.post("/api/jobs/{job_id}/outcome", response_model=UpskillPlan)
def register_job_outcome(job_id: str, submission: OutcomeSubmission):
    job = db.get_job_by_id(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Empleo no encontrado")
    profile = db.get_profile()
    prefs = db.get_preferences()
    plan = outcome_agent.process_outcome(submission, job, profile, prefs)
    return plan

# --- Drafter-Reviewer Application Endpoints ---

@app.post("/api/applications/draft", response_model=ApplicationDraft, dependencies=[Depends(ai_rate_limiter)])
def draft_application_stateless(req: StatelessApplicationDraftRequest):
    """
    Pure stateless application generator (Option A).
    Zero server database read/write.
    """
    return drafter_reviewer.generate_application(req.job, req.profile, preferences=req.preferences, persist=False,
                                                 cv_options=req.cv_options)

@app.post("/api/jobs/{job_id}/apply", response_model=ApplicationDraft)
def apply_to_job(job_id: str):
    job = db.get_job_by_id(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Empleo no encontrado")
    
    profile = db.get_profile()
    draft = drafter_reviewer.generate_application(job, profile)
    return draft

@app.get("/api/applications", response_model=List[ApplicationDraft])
def list_applications():
    return db.get_applications()

@app.get("/api/applications/{job_id}", response_model=Optional[ApplicationDraft])
def get_application(job_id: str):
    return db.get_application_by_job_id(job_id)

@app.delete("/api/applications/{job_id}")
def delete_application_endpoint(job_id: str):
    db.delete_application(job_id)
    return {"message": "Postulación eliminada exitosamente"}

# --- Interview Coach Endpoints ---

@app.post("/api/jobs/{job_id}/interview-prep")
def get_interview_prep(job_id: str):
    job = db.get_job_by_id(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Empleo no encontrado")
    
    profile = db.get_profile()
    kit = interview_coach.generate_prep_kit(job, profile)
    return kit

@app.post("/api/interview/evaluate-answer")
def evaluate_interview_answer(data: dict):
    question = data.get("question", "")
    answer = data.get("answer", "")
    company = data.get("company", None)
    if not question or not answer:
        raise HTTPException(status_code=400, detail="Pregunta y respuesta requeridas")
    eval_res = interview_coach.evaluate_mock_answer(question, answer)
    if settings.STATELESS:
        # El aprendizaje automático de logros escribía en el disco compartido; sin estado se omite.
        return eval_res
    try:
        preference_learner.learn_from_star_answer(question, answer, eval_res, company=company)
    except Exception as e:
        logger.warning(f"Error auto-learning from interview answer: {type(e).__name__}")
    return eval_res

# --- Coach IA Endpoints (Desarrollo y Crecimiento Profesional) ---

@app.api_route("/api/coach/diagnostic", methods=["GET", "POST"], response_model=List[CompetencyDiagnosticItem])
def get_coach_diagnostic(payload: Optional[dict] = None):
    profile = None
    if payload and payload.get("profile"):
        try:
            profile = CandidateProfile(**payload["profile"])
        except Exception:
            profile = None
    if settings.STATELESS:
        if not profile:
            return []
        return career_coach.generate_or_get_diagnostic(profile, persist=False)
    if not profile:
        profile = db.get_profile()
    return career_coach.generate_or_get_diagnostic(profile)

@app.put("/api/coach/competencies/{comp_id}", response_model=CompetencyDiagnosticItem)
def update_coach_competency(comp_id: str, data: dict):
    comps = db.get_competencies()
    target = None
    for c in comps:
        if c.id == comp_id:
            if "declared_level" in data:
                c.declared_level = data["declared_level"]
            if "validation_status" in data:
                c.validation_status = data["validation_status"]
            if "evidence" in data and data["evidence"]:
                if data["evidence"] not in c.evidences:
                    c.evidences.append(data["evidence"])
            c.updated_at = datetime.utcnow().isoformat()
            target = c
            break
    if not target:
        raise HTTPException(status_code=404, detail="Competencia no encontrada")
    db.save_competency(target)
    return target

@app.post("/api/coach/sync-gaps/{job_id}", response_model=List[CompetencyDiagnosticItem])
def sync_gaps_from_job(job_id: str):
    job = db.get_job_by_id(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Empleo no encontrado")
    evaluation = db.get_evaluation(job_id)
    if not evaluation:
        profile = db.get_profile()
        prefs = db.get_preferences()
        evaluation = fit_evaluator.evaluate(job, profile, prefs)
    return career_coach.sync_gaps_from_evaluation(evaluation, job.title)

@app.post("/api/coach/gaps", dependencies=[Depends(ai_rate_limiter)])
def analyze_gaps_stateless(req: StatelessGapsRequest):
    """
    Brechas reales sin estado: requisitos de las ofertas guardadas/evaluadas vs. el CV enviado
    por el navegador. Con IA (1 consulta) si está disponible; si no, con reglas. No guarda nada.
    """
    if not _has_analyzed_cv(req.profile):
        raise HTTPException(status_code=400, detail="Para ver tus brechas primero sube tu CV en Mi perfil.")
    return analyze_gaps(req.profile, req.jobs, req.preferences, use_ai=req.use_ai)


@app.get("/api/coach/courses", response_model=List[LearningCourseResource])
def search_coach_courses(query: Optional[str] = None, competency: Optional[str] = None, cost: Optional[str] = None):
    return career_coach.search_verified_courses(query=query or "", competency=competency or "", cost_filter=cost)

@app.post("/api/coach/learning-path", response_model=LearningPath)
def generate_coach_learning_path(data: dict):
    target_role = data.get("target_role", "Especialista TI")
    gaps = data.get("gaps", [])
    profile_data = data.get("profile")
    if settings.STATELESS:
        profile = CandidateProfile(**profile_data) if profile_data else CandidateProfile()
        return career_coach.generate_learning_path(target_role, gaps, profile, persist=False)
    profile = CandidateProfile(**profile_data) if profile_data else db.get_profile()
    return career_coach.generate_learning_path(target_role, gaps, profile)

@app.get("/api/coach/learning-paths", response_model=List[LearningPath])
def get_coach_learning_paths():
    # Sin estado: las rutas viven en el navegador (coachData.learningPaths).
    if settings.STATELESS:
        return []
    return db.get_learning_paths()

@app.put("/api/coach/learning-paths/{path_id}/milestones/{step_number}", response_model=LearningPath)
def update_milestone(path_id: str, step_number: int, data: dict):
    status = data.get("status", "completed")
    evidence = data.get("evidence", None)
    res = db.update_milestone_status(path_id, step_number, status, evidence)
    if not res:
        raise HTTPException(status_code=404, detail="Ruta de aprendizaje o hito no encontrado")
    return res

@app.post("/api/coach/tutor/challenge", response_model=TutorPracticeChallenge)
def generate_tutor_challenge(data: dict):
    competency = data.get("competency", "Continuidad Operacional")
    seniority = data.get("seniority", "Intermedio")
    return career_coach.generate_practice_challenge(competency, seniority)

@app.post("/api/coach/tutor/evaluate", response_model=TutorEvaluationResult)
def evaluate_tutor_solution(data: dict):
    challenge_data = data.get("challenge")
    solution = data.get("solution", "")
    if not challenge_data or not solution:
        raise HTTPException(status_code=400, detail="Desafío y solución del candidato requeridos")
    challenge = TutorPracticeChallenge(**challenge_data)
    return career_coach.evaluate_tutor_response(challenge, solution)

@app.post("/api/coach/interview-prep")
def get_targeted_interview_prep(data: dict):
    interviewer_role = data.get("interviewer_role", "all")
    job_data = data.get("job")
    profile_data = data.get("profile")
    if job_data or profile_data:
        # 1.6.13: antes cualquier error (sin IA, cupo agotado, datos incompletos) caía a la búsqueda por
        # job_id y respondía 404 "Empleo no encontrado". Ahora los errores de la IA llegan tal cual
        # (401/429/503 con su mensaje) y los datos incompletos responden 422.
        if not (job_data and profile_data):
            raise HTTPException(status_code=422, detail="Faltan los datos de la oferta o de tu perfil para preparar la entrevista")
        try:
            job = JobPosting(**job_data)
            profile = CandidateProfile(**profile_data)
        except Exception as e:
            logger.warning(f"Invalid stateless interview prep payload: {type(e).__name__}")  # sin contenido del perfil
            raise HTTPException(status_code=422, detail="Los datos de la oferta o de tu perfil no son válidos")
        return career_coach.generate_targeted_interview_prep(job, profile, interviewer_role)
    job_id = data.get("job_id")
    job = db.get_job_by_id(job_id) if job_id else None
    if not job:
        raise HTTPException(status_code=404, detail="Empleo no encontrado")
    profile = db.get_profile()
    return career_coach.generate_targeted_interview_prep(job, profile, interviewer_role)

@app.post("/api/coach/interview-eval")
def evaluate_interview_eval_stateless(req: StatelessInterviewEvalRequest):
    return interview_coach.evaluate_mock_answer(req.question, req.answer)

# --- Settings & Keys Endpoints ---

@app.get("/api/settings")
def get_current_settings(request: Request):
    """
    Returns available LLM catalog and current defaults.
    Under Option A (Stateless), the server retains zero client keys.
    """
    provider = settings.DEFAULT_PROVIDER
    active_model_name = (
        settings.GEMINI_MODEL if provider == "gemini"
        else settings.OPENAI_MODEL if provider == "openai"
        else settings.CLAUDE_MODEL
    ) or DEFAULT_GEMINI_MODEL

    return {
        "provider": provider,
        "has_active_key": False,
        "active_model_name": active_model_name,
        "status_label": "IA no conectada",
        "status_color": "yellow",
        "has_gemini_key": False,
        "has_openai_key": False,
        "has_claude_key": False,
        "gemini_model": settings.GEMINI_MODEL or DEFAULT_GEMINI_MODEL,
        "openai_model": settings.OPENAI_MODEL or DEFAULT_OPENAI_MODEL,
        "claude_model": settings.CLAUDE_MODEL or DEFAULT_CLAUDE_MODEL,
        "available_models": CATALOG,
        # IA gratuita de Oportia (clave del servidor, plan gratuito de Gemini, con cupo diario).
        "shared_ai": {
            "available": shared_ai.is_enabled(),
            "provider": "gemini",
            "daily_limit": shared_ai.per_user_limit(),
            "remaining": shared_ai.quota.remaining(
                _clean_client_id(request.headers.get("X-Oportia-Client")), _client_ip(request)
            ) if shared_ai.is_enabled() else 0,
            **shared_ai.status(),
        },
    }

@app.post("/api/settings")
def update_llm_settings(config: LLMConfig):
    """
    Compatibilidad: ya no modifica nada en el servidor.
    Antes cambiaba el proveedor/modelo GLOBAL para todas las personas. Cada navegador envía
    su proveedor y modelo en cada petición (X-LLM-Provider / X-LLM-Model).
    """
    return {"message": "Tu proveedor y modelo se guardan en tu navegador y viajan con cada petición."}

@app.post("/api/settings/purge")
def purge_settings_and_keys():
    """
    Las claves de las personas nunca se guardan en el servidor (viajan por petición), así que
    no hay nada que borrar aquí. La clave del servidor (IA gratuita) solo se configura por
    variable de entorno: antes este endpoint, sin autenticación, la borraba para todos.
    """
    return {"message": "Tus claves se guardan solo en tu navegador; bórralas desde Ajustes."}

@app.post("/api/purge-all")
def purge_all_data():
    """
    Stateless Option A: Clears server RAM caches (search cache, rate limiters, LLM credentials).
    Under stateless architecture, all user data resides exclusively in client IndexedDB.
    """
    job_search_cache.clear()
    ai_rate_limiter.clear()
    search_rate_limiter.clear()
    db.purge_all_data()
    return {"message": "Caché de servidor purgada exitosamente. Todo dato de usuario reside exclusivamente en tu navegador."}

@app.get("/api/legacy-export")
def get_legacy_export():
    """
    Stateless Migration Helper (Task 1.8).
    Transfers pre-existing server disk data to the client's browser (IndexedDB) once.
    Renames the local legacy files to .bak after export so they are never read again.
    """
    if settings.STATELESS:
        # En Vercel no hay datos "antiguos" propios: el disco es compartido y no debe entregarse.
        return {"found": False}
    profile_path = settings.PROFILE_FILE
    if not profile_path.exists():
        return {"found": False}

    try:
        with open(profile_path, "r", encoding="utf-8") as f:
            profile_data = json.load(f)
    except Exception:
        profile_data = None

    if not profile_data or not profile_data.get("name") or profile_data.get("name").strip().lower() == "candidato":
        return {"found": False}

    preferences_data = None
    if settings.PREFERENCES_FILE.exists():
        try:
            with open(settings.PREFERENCES_FILE, "r", encoding="utf-8") as f:
                preferences_data = json.load(f)
        except Exception:
            pass

    jobs_data = []
    if settings.JOBS_FILE.exists():
        try:
            with open(settings.JOBS_FILE, "r", encoding="utf-8") as f:
                jobs_data = json.load(f)
        except Exception:
            pass

    applications_data = []
    if settings.APPLICATIONS_FILE.exists():
        try:
            with open(settings.APPLICATIONS_FILE, "r", encoding="utf-8") as f:
                applications_data = json.load(f)
        except Exception:
            pass

    coach_data = None
    if settings.COACH_DATA_FILE.exists():
        try:
            with open(settings.COACH_DATA_FILE, "r", encoding="utf-8") as f:
                coach_data = json.load(f)
        except Exception:
            pass

    # Rename legacy files to .bak so they are archived and not re-read
    legacy_files = [
        settings.PROFILE_FILE,
        settings.PREFERENCES_FILE,
        settings.JOBS_FILE,
        settings.APPLICATIONS_FILE,
        settings.COACH_DATA_FILE,
        settings.EVALUATIONS_FILE,
        settings.FEEDBACK_FILE
    ]
    for p in legacy_files:
        if p.exists():
            try:
                bak_path = p.with_suffix(p.suffix + ".bak")
                p.rename(bak_path)
            except Exception as e:
                logger.warning(f"Could not rename legacy file {p} to .bak: {e}")

    return {
        "found": True,
        "profile": profile_data,
        "preferences": preferences_data,
        "jobs": jobs_data,
        "applications": applications_data,
        "coach_data": coach_data
    }

# Serve frontend build if present.
# Se resuelve FRONTEND_DIST en cada petición (no al importar) para que los tests puedan
# usar una carpeta temporal y para que un `npm run build` posterior se sirva sin reiniciar.
@app.get("/{full_path:path}", include_in_schema=False)
async def serve_spa(full_path: str):
    dist = FRONTEND_DIST
    if full_path.startswith("api/") or full_path == "api" or not dist.exists():
        raise HTTPException(status_code=404, detail="Recurso no encontrado")

    dist_root = dist.resolve()
    candidate = (dist_root / full_path).resolve()
    # Evita salir de dist con rutas tipo ../../
    if candidate != dist_root and dist_root not in candidate.parents:
        raise HTTPException(status_code=404, detail="Recurso no encontrado")
    if candidate.is_file():
        return FileResponse(candidate)

    # Un archivo con extensión que no existe es un 404 real, no una ruta de la app.
    if full_path.lower().endswith(STATIC_EXTENSIONS):
        raise HTTPException(status_code=404, detail="Archivo no encontrado")

    index = dist_root / "index.html"
    if not index.is_file():
        raise HTTPException(status_code=404, detail="Frontend no compilado")
    return FileResponse(index)
