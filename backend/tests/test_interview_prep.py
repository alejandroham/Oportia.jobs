"""1.6.13: /api/coach/interview-prep ya no responde 404 "Empleo no encontrado" cuando falla la IA."""
from fastapi.testclient import TestClient

from app.main import app
from app.agents.llm_provider import llm, LLMProviderError
from app.utils.rate_limiter import ai_rate_limiter
from tests.test_fit_stateless import JOB, PROFILE


def client():
    ai_rate_limiter.clear()
    return TestClient(app, raise_server_exceptions=False)


def test_without_ai_returns_the_ai_error_not_404(monkeypatch):
    def no_ai(*a, **k):
        raise LLMProviderError(code="service_unavailable", message="La IA no está disponible ahora.", provider="gemini")
    monkeypatch.setattr(llm, "generate_json", no_ai)
    r = client().post("/api/coach/interview-prep", json={"job": JOB, "profile": PROFILE})
    assert r.status_code == 503, r.text
    assert "Empleo no encontrado" not in r.text


def test_incomplete_or_invalid_payload_is_422():
    r = client().post("/api/coach/interview-prep", json={"job": JOB})
    assert r.status_code == 422
    r = client().post("/api/coach/interview-prep", json={"job": {"title": 3}, "profile": PROFILE})
    assert r.status_code == 422
    assert "Empleo no encontrado" not in r.text


def test_happy_path(monkeypatch):
    monkeypatch.setattr(llm, "generate_json", lambda *a, **k: {"interviewer_perspective": "Ajuste", "anticipated_hard_questions": []})
    r = client().post("/api/coach/interview-prep", json={"job": JOB, "profile": PROFILE, "interviewer_role": "rrhh"})
    assert r.status_code == 200, r.text
    assert r.json()["interviewer_perspective"] == "Ajuste"
