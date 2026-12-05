"""Etapa C: correo diario con las ofertas nuevas (sin red: Resend simulado)."""

import pytest

from app.indexer import notify


def job(i, title, company="Empresa", area="Comercio y ventas", day="2026-11-17", **kw):
    return {"id": f"ix-{i}", "title": title, "company": company, "profession_category": area,
            "discovered_at": day, "url": f"https://x.cl/{i}", "source": "computrabajo", "description": title, **kw}


def index(jobs):
    return {"generated_at": "2026-11-17T11:05:00+00:00", "count": len(jobs) + 500, "jobs": jobs}


def test_only_new_jobs_and_max_two_per_company():
    jobs = [job(1, "Vendedor", "A"), job(2, "Vendedora", "A"), job(3, "Cajero", "A"),
            job(4, "Reponedor", "B"), job(5, "Vendedor antiguo", "C", day="2026-11-10")]
    subject, body_html, text = notify.build_email(index(jobs))
    assert "4 ofertas nuevas" in subject
    assert "Vendedor antiguo" not in text
    assert text.count("· A ·") == 2  # máximo 2 por empresa
    assert "Reponedor" in body_html


def test_keywords_filter_and_html_is_escaped():
    jobs = [job(1, "Encargado de Informática <b>", "TI SpA", "Tecnología"), job(2, "Psicólogo", "Salud SA", "Salud"),
            job(3, "Soporte TI", "Otra", "Tecnología")]
    subject, body_html, text = notify.build_email(index(jobs), ["encargado informatica"])
    assert "Psicólogo" not in text
    assert "Encargado de Informática &lt;b&gt;" in body_html
    assert "<b>" not in body_html.split("Encargado de Informática")[1][:10]


def test_nothing_new_sends_nothing(monkeypatch):
    monkeypatch.setenv("RESEND_API_KEY", "re_test")
    monkeypatch.setenv("NOTIFY_EMAIL", "persona@example.com")
    monkeypatch.setattr(notify.requests, "post", lambda *a, **k: pytest.fail("no debe enviar"))
    assert notify.build_email(index([job(1, "Vendedor", day="2026-11-01")])) is None
    assert notify.send_daily_email(index([job(1, "Vendedor", day="2026-11-01")])) == 0


def test_disabled_without_secrets(monkeypatch):
    monkeypatch.delenv("RESEND_API_KEY", raising=False)
    monkeypatch.delenv("NOTIFY_EMAIL", raising=False)
    assert notify.send_daily_email(index([job(1, "Vendedor")])) is None


def test_sends_with_resend(monkeypatch):
    sent = {}

    class R:
        status_code = 200
        text = "{}"

    def fake_post(url, json, headers, timeout):
        sent.update(url=url, body=json, headers=headers)
        return R()

    monkeypatch.setenv("RESEND_API_KEY", "re_test")
    monkeypatch.setenv("NOTIFY_EMAIL", "persona@example.com, otra@example.com")
    monkeypatch.delenv("NOTIFY_FROM", raising=False)
    monkeypatch.delenv("NOTIFY_KEYWORDS", raising=False)
    monkeypatch.setattr(notify.requests, "post", fake_post)
    assert notify.send_daily_email(index([job(1, "Vendedor"), job(2, "Bodeguero", "B", "Logística y transporte")])) == 2
    assert sent["url"] == notify.RESEND_URL
    assert sent["headers"]["Authorization"] == "Bearer re_test"
    assert sent["body"]["to"] == ["persona@example.com", "otra@example.com"]
    assert sent["body"]["from"] == notify.DEFAULT_FROM
    assert "Logística y transporte" in sent["body"]["html"]


def test_errors_never_show_the_email(monkeypatch):
    class R:
        status_code = 403
        text = "You can only send testing emails to your own email address (persona@example.com)."

    monkeypatch.setenv("RESEND_API_KEY", "re_test")
    monkeypatch.setenv("NOTIFY_EMAIL", "persona@example.com")
    monkeypatch.setattr(notify.requests, "post", lambda *a, **k: R())
    with pytest.raises(RuntimeError) as e:
        notify.send_daily_email(index([job(1, "Vendedor")]))
    assert "persona@example.com" not in str(e.value)
    assert "[correo oculto]" in str(e.value)


def test_first_run_is_a_sample():
    jobs = [job(i, f"Vendedor {i}", f"Empresa {i}") for i in range(300)]
    idx = {"generated_at": "2026-11-17T11:05:00+00:00", "count": 300, "jobs": jobs}
    subject, body_html, text = notify.build_email(idx)
    assert "Primer índice" in text
    assert sum(1 for line in text.splitlines() if line.startswith("- ")) <= notify.MAX_TOTAL


# ---------- 1.6.16: el correo como resumen (dashboard) ----------

def dash_index():
    jobs = [job(1, "Vendedor", "A"), job(2, "Cajero", "B"), job(3, "Reponedor", "C"), job(4, "Promotor", "D"),
            job(5, "TENS", "H", "Salud"), job(6, "Vendedor antiguo", "E", day="2026-11-10"),
            job(7, "Enfermera", "H2", "Salud", day="2026-11-12")]
    return {"generated_at": "2026-11-17T11:05:00+00:00", "count": 7, "jobs": jobs,
            "sources": {"Empleos Públicos": 3, "GetOnBoard": 4, "CHUMI-IT": 0}}


REMOVED = [{"id": "ix-90", "title": "Garzón", "profession_category": "Gastronomía y turismo", "reason": "vencida"},
           {"id": "ix-91", "title": "Cajera", "profession_category": "Comercio y ventas", "reason": "ya no publicada"},
           {"id": "ix-92", "title": "Matrona", "profession_category": "Salud", "reason": "ya no publicada"}]


def test_dashboard_numbers_by_area():
    rows = notify.area_rows(dash_index(), REMOVED)
    assert rows[0] == {"area": "Comercio y ventas", "current": 5, "new": 4, "removed": 1}
    assert {"area": "Salud", "current": 2, "new": 1, "removed": 1} in rows
    assert {"area": "Gastronomía y turismo", "current": 0, "new": 0, "removed": 1} in rows


def test_dashboard_email_has_summary_tables_and_few_highlights():
    subject, body_html, text = notify.build_email(dash_index(), removed=REMOVED, previous_count=6)
    assert "5 ofertas nuevas" in subject
    assert "7 vigentes (+1 desde ayer)" in text
    assert "3 ya no disponibles (1 vencida, 2 retiradas por la fuente)" in text
    assert "Comercio y ventas | 5 | 4 | 1" in text
    assert "<table" in body_html and "Ya no disponibles" in body_html
    # Fuentes: la que no trajo ofertas se marca para revisarla.
    assert "CHUMI-IT | 0 ⚠ sin ofertas hoy" in text
    # Destacadas: máximo 3 por área (Comercio y ventas tiene 4 nuevas).
    highlights = [line for line in text.splitlines() if line.startswith("- ")]
    commerce = [h for h in highlights if h.split(" · ")[0][2:] in {"Vendedor", "Cajero", "Reponedor", "Promotor"}]
    assert len(commerce) == notify.MAX_HIGHLIGHTS_PER_AREA


def test_sends_when_only_offers_were_removed():
    idx = dash_index()
    idx["jobs"] = [j for j in idx["jobs"] if j["discovered_at"] != "2026-11-17"]
    subject, _, text = notify.build_email(idx, removed=REMOVED, previous_count=5)
    assert "0 ofertas nuevas" in subject and "3 ya no disponibles" in text
    assert notify.build_email(idx, removed=[], previous_count=2) is None
