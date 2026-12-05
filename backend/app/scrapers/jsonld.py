"""
Ofertas publicadas con datos estructurados (schema.org JobPosting, bloque <script type="application/ld+json">).

Es el formato que piden Google y otros buscadores de empleo, así que muchos sitios lo publican:
cargo, empresa, lugar, fechas y descripción completa, sin tener que adivinar desde el HTML.
1.6.16: lo usan la fuente CHUMI-IT y "Importar oferta por enlace".
"""

import json
import re
from typing import Any, Dict, Iterator, Optional

from bs4 import BeautifulSoup

_REMOTE = re.compile(r"remot|teletrabajo|a distancia|home office", re.I)
_HYBRID = re.compile(r"h[ií]brid", re.I)


def _blocks(soup: BeautifulSoup) -> Iterator[Any]:
    for tag in soup.find_all("script", type="application/ld+json"):
        try:
            yield json.loads(tag.string or tag.get_text() or "")
        except (ValueError, TypeError):
            continue  # un bloque dañado no impide leer los demás


def _job_postings(data: Any) -> Iterator[Dict[str, Any]]:
    """Recorre las formas habituales: objeto suelto, lista de objetos o {"@graph": [...]}."""
    if isinstance(data, list):
        for item in data:
            yield from _job_postings(item)
    elif isinstance(data, dict):
        kind = data.get("@type")
        kinds = kind if isinstance(kind, list) else [kind]
        if "JobPosting" in kinds:
            yield data
        yield from _job_postings(data.get("@graph"))


def _text(value: Any) -> str:
    if isinstance(value, dict):
        value = value.get("name") or ""
    return str(value or "").strip()


def _day(value: Any) -> Optional[str]:
    m = re.match(r"(\d{4}-\d{2}-\d{2})", str(value or ""))
    return m.group(1) if m else None


def _location(posting: Dict[str, Any]) -> str:
    places = posting.get("jobLocation")
    place = (places[0] if places else {}) if isinstance(places, list) else (places or {})
    address = place.get("address") if isinstance(place, dict) else None
    if isinstance(address, str):
        return address.strip()
    if isinstance(address, dict):
        parts = [_text(address.get(k)) for k in ("addressLocality", "addressRegion")]
        return ", ".join(dict.fromkeys(p for p in parts if p))
    return ""


def _description(raw: Any) -> str:
    text = BeautifulSoup(str(raw or ""), "html.parser").get_text("\n")
    lines = [" ".join(line.split()) for line in text.replace("\r", "\n").split("\n")]
    return re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip()


def _modality(posting: Dict[str, Any], description: str) -> str:
    if str(posting.get("jobLocationType", "")).upper() == "TELECOMMUTE":
        return "Remoto"
    if _HYBRID.search(description):
        return "Híbrido"
    if _REMOTE.search(description):
        return "Remoto"
    return "Presencial"


def job_from_jsonld(html: str) -> Optional[Dict[str, Any]]:
    """La primera oferta JobPosting de la página, o None si la página no publica datos estructurados."""
    soup = BeautifulSoup(html or "", "html.parser")
    for data in _blocks(soup):
        for posting in _job_postings(data):
            title = _text(posting.get("title"))
            if not title:
                continue
            description = _description(posting.get("description"))
            modality = _modality(posting, description)
            return {
                "title": title,
                "company": _text(posting.get("hiringOrganization")),
                "location": _location(posting),
                "description": description,
                "posted_at": _day(posting.get("datePosted")),
                "deadline": _day(posting.get("validThrough")),
                "modality": modality,
                "is_remote": modality == "Remoto",
                "url": _text(posting.get("url")) or None,
            }
    return None
