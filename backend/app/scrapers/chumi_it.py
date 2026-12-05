"""
CHUMI-IT (chumi-it.com/trabajos): ofertas de tecnología en Chile y LATAM (1.6.16).

- Su robots.txt permite leer /trabajos. Se lee una vez al día, con pausas, en el índice diario.
- La lista trae cargo, empresa, lugar y modalidad. Cada oferta publica sus datos completos con
  schema.org JobPosting (ver jsonld.py): empresa, lugar, fechas y descripción completa.
- El buscador del sitio no filtra en el servidor, así que se leen todas las páginas (son pocas).
"""

import logging
import re
import time
from typing import Callable, Dict, List, Optional

import httpx
from bs4 import BeautifulSoup

from app.models.schemas import JobPosting
from app.scrapers.base import BaseScraper
from app.scrapers.jsonld import job_from_jsonld
from app.utils.chile_regions import detect_region_and_commune
from app.utils.keywords import keyword_matches

logger = logging.getLogger(__name__)

BASE_URL = "https://chumi-it.com"
SOURCE = "chumiit"
MAX_PAGES = 15
_HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    "Accept-Language": "es-CL,es;q=0.9",
}
# Código interno del aviso al inicio del cargo ("ROD1101 - Ingeniero…"): no le dice nada a la persona.
_CODE_PREFIX = re.compile(r"^[A-Z]{2,5}\d{3,5}\s*[-–]\s*")
_MODALITY = {"remota": "Remoto", "remoto": "Remoto", "híbrida": "Híbrido", "hibrida": "Híbrido",
             "híbrido": "Híbrido", "hibrido": "Híbrido", "presencial": "Presencial"}

Fetch = Callable[[str], Optional[str]]


def _in_chile_or_remote(item: Dict[str, str]) -> bool:
    """Oportia es para Chile: el sitio también publica ofertas presenciales en otros países (p. ej. México)."""
    place = item["location"]
    return item["modality"] == "Remoto" or "chile" in place.lower() or bool(detect_region_and_commune(place)[0])


def _http_fetch(url: str) -> Optional[str]:
    resp = httpx.get(url, headers=_HEADERS, timeout=15.0, follow_redirects=True)
    return resp.text if resp.status_code == 200 else None


def _clean_title(title: str) -> str:
    return _CODE_PREFIX.sub("", " ".join(title.split())).strip()


def parse_listing(html: str) -> List[Dict[str, str]]:
    """Tarjetas de la lista: url, cargo, empresa, lugar y modalidad."""
    soup = BeautifulSoup(html or "", "html.parser")
    items, seen = [], set()
    for link in soup.select('a[href^="/trabajos/"]'):
        title_el = link.find("h2")
        if not title_el:
            continue
        url = BASE_URL + link["href"].split("?")[0]
        if url in seen:
            continue
        seen.add(url)
        company_el = link.find("p")
        place_el = link.select_one(".bx-map-pin")
        place = place_el.find_next("span") if place_el else None
        modality_el = place.find_next("span") if place else None
        modality = _MODALITY.get(modality_el.get_text(strip=True).lower(), "Presencial") if modality_el else "Presencial"
        items.append({
            "url": url,
            "title": title_el.get_text(" ", strip=True),
            "company": company_el.get_text(" ", strip=True) if company_el else "",
            "location": place.get_text(" ", strip=True) if place else "Chile",
            "modality": modality,
        })
    return items


class ChumiITScraper(BaseScraper):
    def __init__(self, fetch: Fetch = _http_fetch, pause: float = 1.0, max_pages: int = MAX_PAGES):
        self._fetch = fetch
        self._pause = pause
        self._max_pages = max_pages

    @property
    def name(self) -> str:
        return SOURCE

    def _listing(self) -> List[Dict[str, str]]:
        items: List[Dict[str, str]] = []
        seen = set()
        for page in range(1, self._max_pages + 1):
            found = [i for i in parse_listing(self._fetch(f"{BASE_URL}/trabajos?page={page}") or "") if i["url"] not in seen]
            if not found:  # página vacía o repetida: se acabó la lista
                break
            seen.update(i["url"] for i in found)
            items.extend(found)
            time.sleep(self._pause)
        return items

    def _job(self, item: Dict[str, str], with_details: bool) -> JobPosting:
        full = None
        if with_details:
            try:
                full = job_from_jsonld(self._fetch(item["url"]) or "")
            except httpx.HTTPError as e:
                logger.warning(f"[CHUMI-IT] {item['url']}: {e}")
            time.sleep(self._pause)
        data = {**item, **{k: v for k, v in (full or {}).items() if v}}
        # La modalidad de la tarjeta la escribe el sitio; la del detalle se deduce del texto.
        data["modality"] = item["modality"]
        return JobPosting(
            title=_clean_title(data["title"]),
            company=data["company"] or "Empresa en CHUMI-IT",
            location=data["location"] or "Chile",
            modality=data["modality"],
            is_remote=data["modality"] == "Remoto",
            description=data.get("description") or f"{data['title']} en {data['company']}. Ubicación: {data['location']}.",
            url=item["url"],
            source=SOURCE,
            posted_at=data.get("posted_at"),
            deadline=data.get("deadline"),
        )

    def crawl(self, with_details: bool = True) -> List[JobPosting]:
        """Todas las ofertas del sitio. Con with_details entra a cada una para leer la información completa."""
        try:
            items = [i for i in self._listing() if _in_chile_or_remote(i)]
            jobs = [self._job(item, with_details) for item in items]
        except httpx.HTTPError as e:
            logger.warning(f"[CHUMI-IT] Sitio no disponible: {e}")
            return []
        logger.info(f"[CHUMI-IT] {len(jobs)} ofertas")
        return jobs

    def search(self, keywords: str = "", remote_only: bool = False, limit: int = 20) -> List[JobPosting]:
        jobs = self.crawl(with_details=False)
        kw = (keywords or "").strip()
        hits = [j for j in jobs if (not kw or keyword_matches(f"{j.title} {j.description}", kw)) and (not remote_only or j.is_remote)]
        return hits[:limit]
