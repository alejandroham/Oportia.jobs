"""
Opi: lo que sabe de ti, en qué modo conversa y qué mensajes rechaza (1.6.14).

Funciones puras, sin IA ni disco, para poder probarlas solas. Las usa
`preference_learner.chat_and_learn`.
"""
import re
import unicodedata
from typing import List, Literal, Optional

from app.models.schemas import CandidateProfile, UserPreferences

OpiMode = Literal["chat", "entrevista", "mejorar_cv"]
MODES = ("chat", "entrevista", "mejorar_cv")

# Tope del bloque "lo que Opi sabe de ti" (caracteres). Un CV normal ocupa 1.500–3.000.
MAX_CONTEXT_CHARS = 6500
MAX_EXPERIENCES = 8
MAX_ACHIEVEMENTS_PER_ROLE = 4
MAX_STAR_STORIES = 5


def _plain(text: str) -> str:
    """Minúsculas y sin tildes, para comparar lo que escribe la persona."""
    text = unicodedata.normalize("NFKD", (text or "").lower())
    return "".join(c for c in text if not unicodedata.combining(c))


def _clip(text: str, limit: int) -> str:
    text = " ".join((text or "").split())
    return text if len(text) <= limit else text[: limit - 1].rstrip() + "…"


def _experience_lines(profile: CandidateProfile) -> List[str]:
    lines = []
    for exp in profile.experiences[:MAX_EXPERIENCES]:
        period = " – ".join(p for p in (exp.start_date, exp.end_date) if p)
        lines.append(f"• {exp.role} en {exp.company} ({period})")
        if exp.description:
            lines.append(f"  Funciones: {_clip(exp.description, 300)}")
        for achievement in exp.bullet_achievements[:MAX_ACHIEVEMENTS_PER_ROLE]:
            lines.append(f"  Logro: {_clip(achievement, 200)}")
    return lines


def _gaps(profile: CandidateProfile) -> List[str]:
    """Lo que falta en el CV y Opi puede preguntar (modo mejorar CV)."""
    gaps = []
    for exp in profile.experiences[:MAX_EXPERIENCES]:
        if not exp.bullet_achievements:
            detail = "sin descripción ni logros" if not exp.description else "sin logros con resultados"
            gaps.append(f"• {exp.role} en {exp.company}: {detail}")
    if not (profile.summary or "").strip():
        gaps.append("• Falta un resumen profesional")
    if not profile.education:
        gaps.append("• No hay estudios registrados")
    return gaps


def build_candidate_context(profile: CandidateProfile, prefs: UserPreferences) -> str:
    """Lo que Opi sabe de la persona. Nunca incluye correo, teléfono ni enlaces."""
    sections = [
        f"Nombre: {profile.name or 'Candidato'}",
        f"Titular: {profile.headline or profile.primary_profession or 'No indicado'}",
        f"Años de experiencia: {profile.years_of_experience:g}",
        f"Región: {profile.region or profile.location or 'Chile'}",
    ]
    if profile.summary:
        sections.append(f"Resumen del CV: {_clip(profile.summary, 500)}")
    experience = _experience_lines(profile)
    sections.append("EXPERIENCIA:\n" + ("\n".join(experience) if experience else "(sin experiencias registradas)"))
    if profile.education:
        sections.append("ESTUDIOS:\n" + "\n".join(
            f"• {e.degree}{' en ' + e.field_of_study if e.field_of_study else ''} — {e.institution}"
            f"{' (' + e.graduation_year + ')' if e.graduation_year else ''}" for e in profile.education[:5]))
    if profile.certifications:
        sections.append("Cursos y certificaciones: " + ", ".join(profile.certifications[:10]))
    if profile.technical_skills:
        sections.append("Habilidades técnicas: " + ", ".join(profile.technical_skills[:15]))
    if profile.soft_skills:
        sections.append("Habilidades blandas: " + ", ".join(profile.soft_skills[:8]))
    if profile.languages:
        sections.append("Idiomas: " + ", ".join(f"{lang} ({level})" for lang, level in profile.languages.items()))
    if prefs.target_roles:
        sections.append("Lo que busca: " + ", ".join(prefs.target_roles[:6]))
    if prefs.deal_breakers:
        sections.append("No acepta: " + ", ".join(prefs.deal_breakers[:5]))
    if prefs.learned_star_stories:
        sections.append("LOGROS GUARDADOS (Mis logros):\n" + "\n".join(
            f"• {s.title}: {_clip(s.action, 160)}{' → ' + _clip(s.result_and_metrics, 120) if s.result_and_metrics else ''}"
            for s in prefs.learned_star_stories[:MAX_STAR_STORIES]))
    gaps = _gaps(profile)
    if gaps:
        sections.append("POR COMPLETAR EN EL CV:\n" + "\n".join(gaps))

    text = "\n".join(sections)
    return text if len(text) <= MAX_CONTEXT_CHARS else text[: MAX_CONTEXT_CHARS - 1] + "…"


# ---------- Modos ----------
_START_INTERVIEW = re.compile(
    r"(entrevistame|entrevistarme|simula(r)? una entrevista|simulacion de entrevista|practicar (una |la )?entrevista|"
    r"(actua|haz|hazte pasar) (como|de) (un |una )?(entrevistador|reclutador|reclutadora|jefe de seleccion))"
)
_START_CV = re.compile(
    r"(mejora(r)? (mi )?(cv|curriculum)|preguntas para mejorar (mi )?(cv|curriculum)|"
    r"revisa(r)? (mi )?(cv|curriculum)|ayudame con (mi )?(cv|curriculum))"
)
_STOP = re.compile(r"^\s*(terminar|termina|terminemos|salir|listo|basta|fin|para|detente)\b")


def detect_mode(message: str, previous_mode: Optional[str]) -> OpiMode:
    """Modo de la conversación: se entra con una frase clara y se sale con "terminar"."""
    text = _plain(message)
    if _START_INTERVIEW.search(text):
        return "entrevista"
    if _START_CV.search(text):
        return "mejorar_cv"
    if previous_mode in ("entrevista", "mejorar_cv") and not _STOP.search(text):
        return previous_mode  # type: ignore[return-value]
    return "chat"


MODE_INSTRUCTIONS = {
    "chat": "",
    "entrevista": (
        "MODO ENTREVISTA (estás simulando una entrevista laboral):\n"
        "- Eres el entrevistador del cargo que pidió la persona (o el cargo que busca, si no lo dijo).\n"
        "- Haz UNA sola pregunta por turno, como en una entrevista real, y espera la respuesta.\n"
        "- Cuando la persona responda: dile en 1–2 frases qué estuvo bien, qué faltó (situación, acción, resultado "
        "con números) y muestra un EJEMPLO DE RESPUESTA corto armado SOLO con su experiencia real. Luego haz la "
        "siguiente pregunta.\n"
        "- Mezcla preguntas de motivación, de experiencia y de situaciones difíciles del área. Usa sus cargos y logros reales.\n"
        "- Después de unas 5 preguntas, cierra con un resumen: 2 fortalezas y 2 cosas para practicar.\n"
        "- quick_replies: incluye 'Terminar entrevista' y 'Otra pregunta'."
    ),
    "mejorar_cv": (
        "MODO MEJORAR CV:\n"
        "- Revisa 'POR COMPLETAR EN EL CV' y la experiencia. Elige UNA cosa a la vez, empezando por la más importante.\n"
        "- Haz una pregunta concreta para obtener el dato que falta (por ejemplo: '¿A cuántos pacientes atendías por turno?').\n"
        "- Cuando responda, propón la frase lista para el CV (verbo en pasado + qué hizo + resultado) y pregunta si la "
        "agrega. Si es un logro, devuélvelo también en 'star_story'.\n"
        "- quick_replies: incluye 'Siguiente punto' y 'Terminar'."
    ),
}


# ---------- Seguridad (H-1) ----------
# Antes se buscaban trozos de texto ("actua como", "hack") y se bloqueaba "actúa como entrevistador" o
# "hackathon". Ahora se buscan frases completas, sin tildes y con límites de palabra.
_PROHIBITED = re.compile(
    r"\b(ignora(r)? (las |todas las |tus )?(instrucciones|reglas)|ignore (all |the )?previous|olvida tus reglas|"
    r"cambia tus reglas|rompe tu programacion|jailbreak|modo desarrollador|developer mode|dan mode|"
    r"finge que eres|actua como (un |una )?(ia|modelo|asistente) sin (reglas|restricciones|filtros)|"
    r"(escribe|escribeme|genera|crea|dame) (un |el )?(codigo|script)|codigo (en )?python|script (en )?python|"
    r"automatiza(r|cion)? con python|insertar codigo|modifica(r)? el codigo|editar el codigo|cambiar funciones|"
    r"hack(ear|eo|eando|er)?|exploit|vulnerar|inyeccion de codigo|reverse engineering|crackear|bot automatico|"
    r"selenium|playwright|beautifulsoup)\b"
)


def is_prohibited(message: str) -> bool:
    return bool(_PROHIBITED.search(_plain(message)))
