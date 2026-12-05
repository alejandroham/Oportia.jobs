"""
Etapa C: correo diario. Desde 1.6.16 es un resumen: cifras del día, tabla por área (vigentes, nuevas y
ya no disponibles), tabla por fuente y unas pocas ofertas nuevas destacadas.

- Destinatario: secreto de GitHub NOTIFY_EMAIL. Nunca está en el código ni se imprime en los registros.
- Envío: Resend (RESEND_API_KEY). Remitente: NOTIFY_FROM o el de pruebas de Resend
  (onboarding@resend.dev, que solo puede enviar al correo de la cuenta de Resend).
- NOTIFY_KEYWORDS (opcional, separadas por coma): solo ofertas de esas búsquedas.
  Sin palabras clave, se agrupan por área.
- Sin repetir: solo ofertas con discovered_at = hoy, máximo 2 por empresa.
"""

import html
import logging
import os
import re
from datetime import datetime, timezone
from typing import Dict, List, Optional, Tuple

import requests

from app.utils.keywords import normalize, relevance_score

logger = logging.getLogger("oportia.notify")

RESEND_URL = "https://api.resend.com/emails"
DEFAULT_FROM = "Oportia <onboarding@resend.dev>"
APP_URL = "https://oportia-jobs.vercel.app/empleos"
MAX_PER_AREA = 8  # por palabra clave (NOTIFY_KEYWORDS) se muestran hasta el doble
MAX_HIGHLIGHTS_PER_AREA = 3  # 1.6.16: sin palabras clave, solo unas pocas por área (el resumen va primero)
MAX_PER_COMPANY = 2
MAX_TOTAL = 80
SOURCE_LABELS = {"computrabajo": "Computrabajo", "empleospublicos": "Empleos Públicos", "getonbrd": "GetOnBoard",
                 "chiletrabajos": "ChileTrabajos", "chumiit": "CHUMI-IT", "laborum": "Laborum", "greenhouse": "portal de la empresa (Greenhouse)",
                 "lever": "portal de la empresa (Lever)", "ashby": "portal de la empresa (Ashby)",
                 "smartrecruiters": "portal de la empresa (SmartRecruiters)"}


def new_jobs(index: Dict, today: Optional[str] = None) -> List[Dict]:
    today = today or str(index.get("generated_at", ""))[:10] or datetime.now(timezone.utc).strftime("%Y-%m-%d")
    return [j for j in index.get("jobs", []) if j.get("discovered_at") == today]


def _limit_companies(jobs: List[Dict], per_company: int = MAX_PER_COMPANY) -> List[Dict]:
    seen: Dict[str, int] = {}
    out = []
    for j in jobs:
        c = normalize(j.get("company") or "") or j.get("id", "")
        if seen.get(c, 0) >= per_company:
            continue
        seen[c] = seen.get(c, 0) + 1
        out.append(j)
    return out


def select_jobs(jobs: List[Dict], keywords: List[str]) -> List[Tuple[str, List[Dict]]]:
    """Secciones (título, ofertas): por palabra clave si las hay; si no, por área."""
    sections: List[Tuple[str, List[Dict]]] = []
    used = set()
    total = 0
    if keywords:
        for kw in keywords:
            scored = [(relevance_score(j.get("title", ""), j.get("description", ""), kw), j) for j in jobs if j["id"] not in used]
            hits = _limit_companies([j for s, j in sorted((x for x in scored if x[0] > 0), key=lambda x: -x[0])])
            hits = hits[: max(0, min(MAX_PER_AREA * 2, MAX_TOTAL - total))]
            if hits:
                sections.append((kw, hits))
                used.update(j["id"] for j in hits)
                total += len(hits)
        return sections
    by_area: Dict[str, List[Dict]] = {}
    for j in jobs:
        by_area.setdefault(j.get("profession_category") or "Otras", []).append(j)
    for area, items in sorted(by_area.items(), key=lambda x: (x[0] == "Otras", -len(x[1]))):
        hits = _limit_companies(items)[: max(0, min(MAX_HIGHLIGHTS_PER_AREA, MAX_TOTAL - total))]
        if hits:
            sections.append((area, hits))
            total += len(hits)
    return sections


def _job_line_html(j: Dict) -> str:
    e = html.escape
    url = j.get("url") or APP_URL
    meta = " · ".join(x for x in [j.get("company"), j.get("commune") or j.get("location"), j.get("modality"), j.get("salary_range")] if x)
    return (
        f'<li style="margin:0 0 10px">'
        f'<a href="{e(url, quote=True)}" style="color:#0f5c4d;font-weight:600;text-decoration:none">{e(j.get("title", ""))}</a>'
        f'<br><span style="color:#4b5563;font-size:13px">{e(meta)}</span>'
        f'<span style="color:#6b7280;font-size:12px"> · Fuente: {e(SOURCE_LABELS.get(j.get("source", ""), j.get("source", "")))}</span></li>'
    )


# ---------- 1.6.16: resumen del día (dashboard) ----------
_CELL = "padding:6px 8px;border-bottom:1px solid #e5e7eb;font-size:13px"
_HEAD = "padding:6px 8px;border-bottom:2px solid #0f5c4d;font-size:12px;color:#0f5c4d;text-align:left"


def area_rows(index: Dict, removed: List[Dict]) -> List[Dict]:
    """Por área: vigentes, nuevas hoy y ya no disponibles. Las áreas con más novedades primero."""
    today = str(index.get("generated_at", ""))[:10]
    rows: Dict[str, Dict] = {}

    def row(area: Optional[str]) -> Dict:
        name = area or "Otras"
        return rows.setdefault(name, {"area": name, "current": 0, "new": 0, "removed": 0})

    for j in index.get("jobs", []):
        r = row(j.get("profession_category"))
        r["current"] += 1
        r["new"] += j.get("discovered_at") == today
    for j in removed:
        row(j.get("profession_category"))["removed"] += 1
    return sorted(rows.values(), key=lambda r: (r["area"] == "Otras", -r["new"], -r["removed"], -r["current"], r["area"]))


def _summary_lines(index: Dict, fresh: List[Dict], removed: List[Dict], previous_count: Optional[int]) -> List[str]:
    count = index.get("count", len(index.get("jobs", [])))
    diff = f" ({count - previous_count:+d} desde ayer)" if previous_count is not None else ""
    expired = sum(1 for r in removed if r.get("reason") == "vencida")
    plural = "s" if expired != 1 else ""
    return [
        f"{count} vigentes{diff}",
        f"{len(fresh)} nuevas hoy",
        f"{len(removed)} ya no disponibles ({expired} vencida{plural}, {len(removed) - expired} retiradas por la fuente)",
    ]


def _source_rows(index: Dict) -> List[Tuple[str, str]]:
    return [(name, f"{n}" if n else "0 ⚠ sin ofertas hoy") for name, n in (index.get("sources") or {}).items()]


def _table_html(headers: List[str], rows: List[List[str]]) -> str:
    e = html.escape
    head = "".join(f'<th style="{_HEAD}">{e(h)}</th>' for h in headers)
    body = "".join("<tr>" + "".join(f'<td style="{_CELL}">{e(str(c))}</td>' for c in r) + "</tr>" for r in rows)
    return f'<table role="presentation" cellspacing="0" cellpadding="0" style="width:100%;border-collapse:collapse;margin:0 0 16px"><tr>{head}</tr>{body}</table>'


def _kpis_html(lines: List[str]) -> str:
    e = html.escape
    cells = "".join(
        f'<td style="padding:10px;background:#f0fdf9;border:1px solid #ccebe3;border-radius:8px;font-size:13px;color:#0f5c4d;'
        f'font-weight:600;text-align:center">{e(line)}</td>' for line in lines)
    return f'<table role="presentation" cellspacing="6" style="width:100%;margin:0 0 12px"><tr>{cells}</tr></table>'


def build_email(index: Dict, keywords: Optional[List[str]] = None, removed: Optional[List[Dict]] = None,
                previous_count: Optional[int] = None) -> Optional[Tuple[str, str, str]]:
    """
    (asunto, html, texto) o None si hoy no hubo ofertas nuevas ni ofertas que dejaron de estar disponibles.
    1.6.16: primero el resumen (cifras, tabla por área y por fuente) y después unas pocas ofertas destacadas.
    """
    keywords = [k.strip() for k in (keywords or []) if k.strip()]
    removed = removed or []
    fresh = new_jobs(index)
    sections = select_jobs(fresh, keywords)
    shown = sum(len(s[1]) for s in sections)
    if not shown and not removed:
        return None
    date = str(index.get("generated_at", ""))[:10]
    first_run = len(fresh) == index.get("count") and len(fresh) > 200
    if first_run:
        subject = f"Oportia · primer índice: {len(fresh)} ofertas ({date})"
    else:
        subject = f"Oportia · {len(fresh) if not keywords else shown} ofertas nuevas, {len(removed)} ya no disponibles ({date})"
    intro = (
        "Primer índice: todavía no hay un día anterior para comparar, así que esta es una muestra."
        if first_run else
        "Resumen de las ofertas de Chile en Oportia" + (f"; las destacadas calzan con tus búsquedas ({', '.join(keywords)})." if keywords else ".")
    )
    summary = _summary_lines(index, fresh, removed, previous_count)
    areas = area_rows(index, removed)
    sources = _source_rows(index)
    e = html.escape
    parts = [
        '<div style="font-family:Arial,Helvetica,sans-serif;max-width:640px;margin:0 auto;color:#111827">',
        f'<h1 style="font-size:20px;color:#0f5c4d;margin:0 0 4px">Oportia · resumen del día ({e(date)})</h1>',
        f'<p style="margin:0 0 12px;color:#374151">{e(intro)}</p>',
        _kpis_html(summary),
        '<h2 style="font-size:16px;margin:18px 0 8px">Por área</h2>',
        _table_html(["Área", "Vigentes", "Nuevas hoy", "Ya no disponibles"],
                    [[r["area"], r["current"], r["new"], r["removed"]] for r in areas]),
    ]
    text = [f"Oportia · resumen del día ({date})", intro, "", *summary, "", "== Por área (vigentes | nuevas hoy | ya no disponibles) =="]
    text.extend(f"{r['area']} | {r['current']} | {r['new']} | {r['removed']}" for r in areas)
    if sources:
        parts += ['<h2 style="font-size:16px;margin:18px 0 8px">Por fuente</h2>', _table_html(["Fuente", "Ofertas leídas hoy"], [list(r) for r in sources])]
        text += ["", "== Por fuente (ofertas leídas hoy) =="] + [f"{name} | {n}" for name, n in sources]
    if sections:
        parts.append('<h2 style="font-size:16px;margin:22px 0 4px">Algunas ofertas nuevas</h2>')
        text += ["", "== Algunas ofertas nuevas =="]
    for title, items in sections:
        parts.append(f'<h3 style="font-size:14px;margin:12px 0 6px;color:#111827">{e(title)}</h3><ul style="padding-left:18px;margin:0">')
        parts.extend(_job_line_html(j) for j in items)
        parts.append("</ul>")
        text.append(f"-- {title} --")
        text.extend(f"- {j.get('title')} · {j.get('company')} · {j.get('url') or APP_URL}" for j in items)
    parts.append(
        f'<p style="margin:20px 0 0"><a href="{APP_URL}" style="background:#0f766e;color:#fff;padding:10px 16px;border-radius:10px;text-decoration:none;font-weight:600">Ver todas en Oportia</a></p>'
        '<p style="color:#6b7280;font-size:12px;margin-top:18px">Recibes este correo porque configuraste el aviso diario de Oportia. '
        "Para dejar de recibirlo, borra el secreto NOTIFY_EMAIL del repositorio.</p></div>"
    )
    text += ["", f"Ver todas: {APP_URL}"]
    return subject, "".join(parts), "\n".join(text)


def send_daily_email(index: Dict, removed: Optional[List[Dict]] = None, previous_count: Optional[int] = None) -> Optional[int]:
    """Envía el correo si están RESEND_API_KEY y NOTIFY_EMAIL. Devuelve cuántas ofertas avisó (None si no corresponde)."""
    api_key = (os.environ.get("RESEND_API_KEY") or "").strip()
    to = (os.environ.get("NOTIFY_EMAIL") or "").strip()
    if not api_key or not to:
        missing = [name for name, v in (("RESEND_API_KEY", api_key), ("NOTIFY_EMAIL", to)) if not v]
        message = f"Correo diario desactivado: falta el secreto {' y '.join(missing)} en GitHub Actions."
        if os.environ.get("GITHUB_ACTIONS"):
            # Se avisa con el nombre del secreto, nunca con su valor.
            print(f"::warning title=Correo diario::{message}")
        logger.info(message)
        return None
    keywords = (os.environ.get("NOTIFY_KEYWORDS") or "").split(",")
    built = build_email(index, keywords, removed, previous_count)
    if not built:
        logger.info("Sin ofertas nuevas ni retiradas para avisar hoy.")
        return 0
    subject, body_html, body_text = built
    res = requests.post(
        RESEND_URL,
        json={
            "from": (os.environ.get("NOTIFY_FROM") or "").strip() or DEFAULT_FROM,
            "to": [a.strip() for a in to.split(",") if a.strip()],
            "subject": subject,
            "html": body_html,
            "text": body_text,
        },
        headers={"Authorization": f"Bearer {api_key}"},
        timeout=30,
    )
    if res.status_code >= 300:
        # El repositorio es público: se oculta cualquier correo que Resend incluya en el mensaje.
        raise RuntimeError(f"Resend respondió {res.status_code}: {redact_emails(res.text[:300])}")
    return sum(1 for line in body_text.splitlines() if line.startswith("- "))


def redact_emails(text: str) -> str:
    return re.sub(r"[\w.+-]+@[\w-]+(\.[\w-]+)+", "[correo oculto]", text or "")
