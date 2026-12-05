"""1.6.17: el índice y el correo diario parten a las 08:00 de Chile (Vercel Cron → GitHub Actions)."""

from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient

from app.indexer import trigger
from app.main import app


def utc(month, day, hour, minute=5):
    return datetime(2026, month, day, hour, minute, tzinfo=timezone.utc)


# ---------- ¿Es la hora? ----------

def test_dispatches_only_at_eight_in_chile_summer_and_winter():
    # Verano (UTC-3): 11:xx UTC son las 08:xx en Chile; 12:xx UTC ya son las 09:xx.
    assert trigger.is_index_hour(utc(12, 5, 11)) is True
    assert trigger.is_index_hour(utc(12, 5, 12)) is False
    # Invierno (UTC-4): al revés.
    assert trigger.is_index_hour(utc(7, 5, 11)) is False
    assert trigger.is_index_hour(utc(7, 5, 12)) is True


def test_already_built_today_uses_chile_date():
    # 02:00 UTC del 5 de diciembre todavía es 4 de diciembre en Chile.
    assert trigger.built_today({"generated_at": "2026-12-05T02:00:00+00:00"}, utc(12, 4, 23)) is True
    assert trigger.built_today({"generated_at": "2026-12-04T11:10:00+00:00"}, utc(12, 5, 11)) is False
    assert trigger.built_today(None, utc(12, 5, 11)) is False
    assert trigger.built_today({"generated_at": "dañado"}, utc(12, 5, 11)) is False


def test_dispatch_calls_github_without_showing_the_token(monkeypatch):
    sent = {}

    class R:
        status_code = 204
        text = ""

    def fake_post(url, json, headers, timeout):
        sent.update(url=url, json=json, headers=headers)
        return R()

    monkeypatch.setattr(trigger.requests, "post", fake_post)
    trigger.dispatch("ghp_secreto", "dueño/repo")
    assert sent["url"] == "https://api.github.com/repos/dueño/repo/actions/workflows/daily-index.yml/dispatches"
    assert sent["json"] == {"ref": "main"}
    assert sent["headers"]["Authorization"] == "Bearer ghp_secreto"

    R.status_code, R.text = 403, "Bad credentials ghp_secreto"
    with pytest.raises(RuntimeError) as e:
        trigger.dispatch("ghp_secreto", "dueño/repo")
    assert "ghp_secreto" not in str(e.value) and "403" in str(e.value)


# ---------- Ruta que llama Vercel Cron ----------

client = TestClient(app)


@pytest.fixture
def configured(monkeypatch):
    monkeypatch.setenv("CRON_SECRET", "cron-123")
    monkeypatch.setenv("GITHUB_DISPATCH_TOKEN", "ghp_x")
    calls = []
    monkeypatch.setattr(trigger, "dispatch", lambda token, repo: calls.append((token, repo)))
    return calls


def test_cron_requires_the_secret(configured):
    assert client.get("/api/cron/daily-index").status_code == 401
    assert client.get("/api/cron/daily-index", headers={"Authorization": "Bearer otro"}).status_code == 401
    assert configured == []


def test_cron_not_configured_says_what_is_missing(monkeypatch):
    monkeypatch.delenv("CRON_SECRET", raising=False)
    monkeypatch.delenv("GITHUB_DISPATCH_TOKEN", raising=False)
    res = client.get("/api/cron/daily-index", headers={"Authorization": "Bearer x"})
    assert res.status_code == 503
    assert "CRON_SECRET" in res.json()["detail"]


def test_cron_dispatches_at_eight_and_skips_other_hours(configured, monkeypatch):
    auth = {"Authorization": "Bearer cron-123"}
    monkeypatch.setattr(trigger, "now_utc", lambda: utc(12, 5, 11, 20))
    assert client.get("/api/cron/daily-index", headers=auth).json() == {"dispatched": True}
    assert configured == [("ghp_x", trigger.DEFAULT_REPO)]
    monkeypatch.setattr(trigger, "now_utc", lambda: utc(12, 5, 12, 20))
    body = client.get("/api/cron/daily-index", headers=auth).json()
    assert body["dispatched"] is False and "09" in body["reason"]
    assert len(configured) == 1


# ---------- Respaldo: la programación de GitHub no repite el trabajo ----------

def test_build_skips_when_index_already_built_today(monkeypatch):
    from app.indexer import build, store

    monkeypatch.setattr(trigger, "now_utc", lambda: utc(12, 5, 19))
    monkeypatch.setattr(store, "download_index", lambda: {"generated_at": "2026-12-05T11:08:00+00:00", "jobs": []})
    monkeypatch.setattr(build, "collect", lambda *a, **k: pytest.fail("no debe volver a recolectar"))
    assert build.main(["--skip-if-done-today"]) == 0


def test_build_runs_when_today_is_missing(monkeypatch):
    from app.indexer import build, store

    monkeypatch.setattr(trigger, "now_utc", lambda: utc(12, 5, 19))
    monkeypatch.setattr(store, "download_index", lambda: {"generated_at": "2026-12-04T11:08:00+00:00", "jobs": []})
    ran = []
    monkeypatch.setattr(build, "collect", lambda *a, **k: ran.append(1) or ([], {}))
    assert build.main(["--skip-if-done-today", "--no-upload"]) == 1  # sin ofertas: 1, pero sí recolectó
    assert ran == [1]
