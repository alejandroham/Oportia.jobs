"""1.6.16: fuente CHUMI-IT (chumi-it.com/trabajos) y lectura de ofertas con datos estructurados (schema.org)."""

import json

import httpx

from app.models.schemas import JobPosting

from app.scrapers import url_parser as up
from app.scrapers.chumi_it import ChumiITScraper, parse_listing
from app.scrapers.jsonld import job_from_jsonld

# Datos ficticios con la misma forma que publica el sitio.
LD = {
    "@context": "https://schema.org",
    "@type": "JobPosting",
    "title": "ABC0101 - Analista de Datos",
    "description": "En Empresa Ficticia buscamos Analista de Datos.<br>\r\n\r\nRequisitos:\r\n-SQL y Python.\r\n\r\n🏢 Modalidad: Hibrido. Santiago\r\n💰 Renta: a convenir.",
    "datePosted": "2026-11-23T19:03:57+00:00",
    "validThrough": "2026-12-31T23:59:00+00:00",
    "employmentType": "FULL_TIME",
    "hiringOrganization": {"@type": "Organization", "name": "Empresa Ficticia"},
    "jobLocation": {"@type": "Place", "address": {"@type": "PostalAddress", "addressCountry": "CL", "addressLocality": "Santiago"}},
    "url": "https://chumi-it.com/trabajos/abc0101-analista-de-datos",
}


def detail_html(ld=LD):
    return (
        "<html><head><script type=\"application/ld+json\">{\"@type\": \"WebSite\", \"name\": \"x\"}</script>"
        f"<script type=\"application/ld+json\">{json.dumps(ld, ensure_ascii=False)}</script></head>"
        "<body><h1>Otro título</h1></body></html>"
    )


def card(slug, title, company, place, modality):
    return (
        f'<div class="card-hover"><a href="/trabajos/{slug}" class="block">'
        f'<h2 class="text-base font-semibold">{title}</h2><p class="text-sm text-gray-600 truncate">{company}</p>'
        f'<div><i class="bx bx-map-pin"></i><span>{place}</span></div>'
        f'<span class="text-xs bg-primary-50">\n  {modality}\n</span></a></div>'
    )


PAGE_1 = "<html><body>" + card("abc0101-analista-de-datos", "ABC0101 - Analista de Datos", "Empresa Ficticia", "Chile", "Híbrida") + \
    card("dev-frontend", "Desarrollador Frontend", "Otra SpA", "Santiago", "Remota") + \
    '<a href="https://chumi-it.com/trabajos?page=2">2</a></body></html>'
PAGE_2 = "<html><body>" + card("soporte-ti", "Soporte TI", "Tercera Ltda", "Concepción", "Presencial") + "</body></html>"
EMPTY = "<html><body><p>No hay ofertas</p></body></html>"


# ---------- Datos estructurados (schema.org JobPosting) ----------

def test_reads_jobposting_and_ignores_other_blocks():
    job = job_from_jsonld(detail_html())
    assert job["title"] == "ABC0101 - Analista de Datos"
    assert job["company"] == "Empresa Ficticia"
    assert job["location"] == "Santiago"
    assert job["posted_at"] == "2026-11-23"
    assert job["deadline"] == "2026-12-31"
    assert "Requisitos" in job["description"] and "<br>" not in job["description"]
    assert job["modality"] == "Híbrido"


def test_reads_graph_and_list_forms_and_survives_bad_json():
    graph = {"@context": "https://schema.org", "@graph": [{"@type": "Organization"}, {**LD, "@type": ["JobPosting"]}]}
    assert job_from_jsonld(detail_html(graph))["company"] == "Empresa Ficticia"
    assert job_from_jsonld(detail_html([LD]))["title"].endswith("Analista de Datos")
    assert job_from_jsonld('<script type="application/ld+json">{no es json</script>') is None
    assert job_from_jsonld("<html><body>sin datos</body></html>") is None


def test_remote_location_type_means_remote():
    remote = {**LD, "jobLocationType": "TELECOMMUTE", "description": "Trabajo 100% a distancia"}
    assert job_from_jsonld(detail_html(remote))["modality"] == "Remoto"


# ---------- CHUMI-IT ----------

def test_parse_listing_reads_cards():
    items = parse_listing(PAGE_1)
    assert [i["url"] for i in items] == [
        "https://chumi-it.com/trabajos/abc0101-analista-de-datos",
        "https://chumi-it.com/trabajos/dev-frontend",
    ]
    assert items[1] == {"url": "https://chumi-it.com/trabajos/dev-frontend", "title": "Desarrollador Frontend",
                        "company": "Otra SpA", "location": "Santiago", "modality": "Remoto"}


def fake_site(pages, details, calls=None):
    def fetch(url):
        if calls is not None:
            calls.append(url)
        if "/trabajos?page=" in url:
            return pages.get(int(url.rsplit("=", 1)[1]), EMPTY)
        return details.get(url)
    return fetch


def test_crawl_reads_every_page_and_full_offer():
    details = {"https://chumi-it.com/trabajos/abc0101-analista-de-datos": detail_html()}
    jobs = ChumiITScraper(fetch=fake_site({1: PAGE_1, 2: PAGE_2}, details), pause=0).crawl()
    assert [j.title for j in jobs] == ["Analista de Datos", "Desarrollador Frontend", "Soporte TI"]
    full = jobs[0]
    assert (full.company, full.location, full.modality, full.source) == ("Empresa Ficticia", "Santiago", "Híbrido", "chumiit")
    assert full.posted_at == "2026-11-23" and full.deadline == "2026-12-31"
    assert "SQL y Python" in full.description
    # Sin detalle (página caída): queda lo que mostró la lista.
    assert (jobs[1].company, jobs[1].is_remote, jobs[1].modality) == ("Otra SpA", True, "Remoto")
    assert jobs[2].location == "Concepción"


def test_crawl_stops_on_repeated_or_empty_page_and_on_page_limit():
    calls = []
    ChumiITScraper(fetch=fake_site({1: PAGE_1, 2: PAGE_1}, {}, calls), pause=0).crawl(with_details=False)
    assert [c for c in calls if "page=" in c] == ["https://chumi-it.com/trabajos?page=1", "https://chumi-it.com/trabajos?page=2"]
    calls.clear()
    pages = {n: card(f"o{n}", f"Oferta {n}", "E", "Chile", "Presencial") for n in range(1, 50)}
    ChumiITScraper(fetch=fake_site(pages, {}, calls), pause=0, max_pages=3).crawl(with_details=False)
    assert len([c for c in calls if "page=" in c]) == 3


def test_search_filters_by_keyword():
    jobs = ChumiITScraper(fetch=fake_site({1: PAGE_1, 2: PAGE_2}, {}), pause=0).search("frontend")
    assert [j.title for j in jobs] == ["Desarrollador Frontend"]


def test_site_down_returns_empty():
    def broken(url):
        raise httpx.ConnectTimeout("caído")
    assert ChumiITScraper(fetch=broken, pause=0).crawl() == []


# ---------- Importar por enlace ----------

class FakeResp:
    status_code = 200
    is_redirect = False
    headers = {}

    def __init__(self, text):
        self.text = text
        self.content = text.encode()


def test_import_by_link_uses_structured_data(monkeypatch):
    monkeypatch.setattr(up, "_safe_get", lambda client, url: FakeResp(detail_html()))
    job = up.extract_job_from_url("https://chumi-it.com/trabajos/abc0101-analista-de-datos")
    assert job["title"] == "ABC0101 - Analista de Datos"
    assert job["company"] == "Empresa Ficticia"
    assert job["location"] == "Santiago"
    assert "SQL y Python" in job["description"]


def test_import_by_link_without_structured_data_keeps_old_behavior(monkeypatch):
    page = "<html><body><h1>Vendedor</h1><p>Trabajo remoto en ventas</p></body></html>"
    monkeypatch.setattr(up, "_safe_get", lambda client, url: FakeResp(page))
    job = up.extract_job_from_url("https://empresa.cl/oferta")
    assert job["title"] == "Vendedor"
    assert job["company"] == "Empresa extraída de URL"
    assert job["is_remote"] is True


# ---------- Índice diario ----------

def test_index_reads_chumi_once_and_keeps_more_description(monkeypatch):
    from datetime import datetime, timezone
    from app.indexer import build

    long_text = "Requisitos del cargo. " * 120  # ~2.600 caracteres
    chumi = JobPosting(title="Analista de Datos", company="Empresa Ficticia", description=long_text,
                       url="https://chumi-it.com/trabajos/x", source="chumiit")
    calls = []
    monkeypatch.setattr(build.ChumiITScraper, "crawl", lambda self: calls.append(1) or [chumi])
    monkeypatch.setattr(build.EmpleosPublicosScraper, "search", lambda self, **kw: [])
    monkeypatch.setattr(build, "fetch_company_boards", lambda: {})
    monkeypatch.setattr(build, "QUERY_SOURCES", {})
    jobs, counts = build.collect(["datos", "ventas"], pause=0)
    assert calls == [1] and counts["CHUMI-IT"] == 1 and jobs == [chumi]

    now = datetime(2026, 12, 4, tzinfo=timezone.utc)
    record = build.compact(chumi, "2026-12-04", now)
    other = build.compact(chumi.model_copy(update={"source": "chiletrabajos"}), "2026-12-04", now)
    assert len(other["description"]) <= build.DESCRIPTION_CHARS + 1
    assert build.DESCRIPTION_CHARS < len(record["description"]) <= build.FULL_DESCRIPTION_CHARS + 1


def test_crawl_keeps_chile_and_remote_only():
    page = "<html><body>" + card("cl", "Analista", "E", "Chile", "Híbrida") + card("mx", "Arquitecto SAP", "E", "Mexico (México)", "Híbrida") + \
        card("mx-remoto", "Desarrollador", "E", "Mexico (México)", "Remota") + card("stgo", "Soporte", "E", "Santiago", "Presencial") + "</body></html>"
    jobs = ChumiITScraper(fetch=fake_site({1: page}, {}), pause=0).crawl(with_details=False)
    assert [j.title for j in jobs] == ["Analista", "Desarrollador", "Soporte"]
