"""1.6.20 (H-17): sin IA, la propuesta de valor se arma solo con datos reales del CV."""
from app.agents.llm_provider import llm
from app.agents.opi_context import value_proposition_from_profile
from app.agents.preference_learner import PreferenceLearner
from app.models.schemas import CandidateProfile, UserPreferences


def test_uses_only_real_data():
    vp = value_proposition_from_profile(CandidateProfile(headline="TENS", years_of_experience=4, technical_skills=["Curaciones", "Signos vitales"]))
    assert vp == "TENS con 4 años de experiencia, con conocimientos en Curaciones y Signos vitales."


def test_without_years_or_skills_does_not_invent_them():
    vp = value_proposition_from_profile(CandidateProfile(primary_profession="Vendedora"))
    assert vp == "Vendedora."
    assert "7" not in vp and "años" not in vp


def test_uses_latest_role_and_returns_none_without_any_title():
    profile = CandidateProfile.model_validate({"experiences": [{"role": "Cajero", "company": "Super X", "start_date": "2022", "description": ""}]})
    assert value_proposition_from_profile(profile).startswith("Cajero")
    assert value_proposition_from_profile(CandidateProfile()) is None


def test_fallback_without_ai_asks_instead_of_inventing(monkeypatch):
    def fail(prompt, system_instruction=None):
        raise RuntimeError("IA caída")
    monkeypatch.setattr(llm, "generate_json", fail)
    out = PreferenceLearner().chat_and_learn("actualiza mi propuesta de valor", [], CandidateProfile(), UserPreferences(), save_to_db=False)
    reply = out["reply"]
    assert "Ingeniero y Líder Profesional" not in reply and "7 años" not in reply
    assert "cargo o profesión" in reply
    assert out["preferences"]["profile_dna"]["summary"] == UserPreferences().profile_dna.summary  # sin cambios
