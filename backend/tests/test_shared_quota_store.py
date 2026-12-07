"""1.6.20 (H-4): el cupo de la IA gratuita se cuenta en Supabase, compartido entre instancias del servidor."""
from pathlib import Path

import pytest

from app.agents import shared_ai
from app.agents.llm_provider import AIRestingError

SQL = Path(__file__).resolve().parents[2] / "supabase" / "migrations" / "20261206_ai_quota.sql"


class FakeSupabase:
    """Imita las funciones SQL: guarda los contadores y responde como PostgREST."""

    def __init__(self, fail=False):
        self.calls, self.used, self.fail = [], {}, fail

    def post(self, url, json, headers, timeout):
        self.calls.append({"url": url, "json": json, "headers": headers})
        if self.fail:
            raise ConnectionError("Supabase caído")
        fn = url.rsplit("/", 1)[1]
        keys = (json["p_user"], json["p_ip"], "total")
        used = [self.used.get(k, 0) for k in keys]
        limits = (json.get("p_user_limit"), json.get("p_ip_limit"), json.get("p_total_limit"))
        if fn == "oportia_ai_consume":
            if any(u >= l for u, l in zip(used, limits)):
                return _Resp(-1)
            for k in keys:
                self.used[k] = self.used.get(k, 0) + 1
            used = [u + 1 for u in used]
        elif fn == "oportia_ai_refund":
            for k in keys:
                self.used[k] = max(0, self.used.get(k, 0) - 1)
            used = [self.used.get(k, 0) for k in keys]
        return _Resp(max(0, min(l - u for u, l in zip(used, limits))))


class _Resp:
    status_code = 200

    def __init__(self, value):
        self._value = value

    def json(self):
        return self._value


@pytest.fixture
def supabase(monkeypatch):
    fake = FakeSupabase()
    monkeypatch.setenv("SUPABASE_URL", "https://proyecto.supabase.co")
    monkeypatch.setenv("SUPABASE_SERVICE_ROLE_KEY", "sb_secret_prueba")
    monkeypatch.setenv("SHARED_AI_DAILY_LIMIT_PER_USER", "2")
    monkeypatch.setattr(shared_ai.requests, "post", fake.post)
    shared_ai.quota.reset()
    yield fake
    shared_ai.quota.reset()


def test_counts_in_supabase_with_hashed_keys(supabase):
    assert shared_ai.quota.consume("cliente-1", "200.1.2.3") == 1
    call = supabase.calls[0]
    assert call["url"] == "https://proyecto.supabase.co/rest/v1/rpc/oportia_ai_consume"
    assert call["headers"]["apikey"] == "sb_secret_prueba"
    payload = str(call["json"])
    assert "cliente-1" not in payload and "200.1.2.3" not in payload  # nunca en claro
    assert call["json"]["p_user_limit"] == 2 and call["json"]["p_total_limit"] == 500


def test_shared_between_instances_and_rests_when_exhausted(supabase):
    other_instance = shared_ai.SharedAIQuota()  # otra instancia de Vercel, misma base
    shared_ai.quota.consume("c", "1.1.1.1")
    other_instance.consume("c", "1.1.1.1")
    with pytest.raises(AIRestingError):
        shared_ai.quota.consume("c", "1.1.1.1")


def test_refund_and_remaining_use_supabase(supabase):
    shared_ai.quota.consume("c", "1.1.1.1")
    assert shared_ai.quota.remaining("c", "1.1.1.1") == 1
    assert shared_ai.quota.refund("c", "1.1.1.1") == 2
    fns = [c["url"].rsplit("/", 1)[1] for c in supabase.calls]
    assert fns == ["oportia_ai_consume", "oportia_ai_remaining", "oportia_ai_refund"]


def test_falls_back_to_memory_if_supabase_fails(supabase, monkeypatch):
    broken = FakeSupabase(fail=True)
    monkeypatch.setattr(shared_ai.requests, "post", broken.post)
    assert shared_ai.quota.consume("c", "1.1.1.1") == 1  # cuenta en memoria, como antes
    assert shared_ai.quota.remaining("c", "1.1.1.1") == 1


def test_without_secret_key_uses_memory_only(monkeypatch):
    monkeypatch.setenv("SUPABASE_URL", "https://proyecto.supabase.co")
    monkeypatch.delenv("SUPABASE_SERVICE_ROLE_KEY", raising=False)
    monkeypatch.setattr(shared_ai.requests, "post", lambda *a, **k: pytest.fail("no debe llamar a Supabase"))
    shared_ai.quota.reset()
    shared_ai.quota.consume("c", "1.1.1.1")
    shared_ai.quota.reset()


def test_migration_creates_private_table_and_functions():
    sql = SQL.read_text()
    assert "create table if not exists public.ai_quota" in sql
    assert "enable row level security" in sql
    for fn in ("oportia_ai_consume", "oportia_ai_refund", "oportia_ai_remaining"):
        assert f"function public.{fn}" in sql
        assert f"revoke all on function public.{fn}" in sql  # la clave pública no puede gastar ni devolver cupo
    assert "for update" in sql  # incremento atómico
