"""
Hora fija para el índice y el correo diario (1.6.17).

GitHub Actions no garantiza la hora de sus tareas programadas: en noviembre y diciembre la de las 08:00
partió entre 6 y 12 horas tarde. Ahora la inicia Vercel Cron (que sí respeta la hora, con margen de
unos minutos) llamando a /api/cron/daily-index, que pide a GitHub correr el flujo "daily-index.yml".
La programación de GitHub queda de respaldo y no repite el trabajo si el índice de hoy ya existe.

Secretos (en Vercel, nunca en el código): CRON_SECRET (Vercel lo envía en cada llamada del cron) y
GITHUB_DISPATCH_TOKEN (token de GitHub con permiso "Actions: lectura y escritura" solo en este repositorio).
"""

from datetime import datetime, timezone
from typing import Dict, Optional
from zoneinfo import ZoneInfo

import requests

CHILE = ZoneInfo("America/Santiago")
INDEX_HOUR_CHILE = 8
DEFAULT_REPO = "alejandroham/Oportia.jobs"
WORKFLOW = "daily-index.yml"


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def chile_time(moment: datetime) -> datetime:
    return moment.astimezone(CHILE)


def is_index_hour(moment: datetime) -> bool:
    """Vercel llama a las 11 y a las 12 UTC; solo una de las dos es las 08 en Chile (cambia con el horario de verano)."""
    return chile_time(moment).hour == INDEX_HOUR_CHILE


def built_today(index: Optional[Dict], moment: datetime) -> bool:
    """True si el índice publicado ya se armó hoy (fecha de Chile)."""
    try:
        generated = datetime.fromisoformat(str((index or {}).get("generated_at")))
    except ValueError:
        return False
    if generated.tzinfo is None:
        generated = generated.replace(tzinfo=timezone.utc)
    return chile_time(generated).date() == chile_time(moment).date()


def dispatch(token: str, repo: str = DEFAULT_REPO) -> None:
    """Pide a GitHub correr el flujo del índice en la rama main."""
    res = requests.post(
        f"https://api.github.com/repos/{repo}/actions/workflows/{WORKFLOW}/dispatches",
        json={"ref": "main"},
        headers={"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json",
                 "X-GitHub-Api-Version": "2022-11-28"},
        timeout=15,
    )
    if res.status_code >= 300:
        # Solo el código: la respuesta de GitHub podría repetir el token.
        raise RuntimeError(f"GitHub respondió {res.status_code} al pedir el índice diario.")
