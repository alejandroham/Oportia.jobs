"""
IA gratuita de Oportia: clave de Gemini del servidor con cupo diario.

Reglas:
- Si la persona envía su propia clave (X-LLM-Key), se usa esa, sin cupo.
- Si no, y el servidor tiene GEMINI_API_KEY, se puede usar la "IA gratuita de Oportia",
  pero SOLO si la persona aceptó el aviso (cabecera X-Oportia-Shared-AI-Consent: 1).
  La clave usa el plan gratuito de la API de Gemini, en el que Google puede usar el
  contenido enviado para mejorar sus productos; por eso el consentimiento es obligatorio.
- Cada petición que use IA descuenta 1 consulta (aunque internamente haga varias llamadas),
  con un cupo por persona (ID anónimo del navegador), otro por IP y uno total diario.
- Si se agota cualquier cupo, o Google responde que no hay cuota, se responde
  "El servicio de IA está descansando un momento..." (código ai_resting).

1.6.20 (H-4): los contadores viven en Supabase (tabla ai_quota, ver supabase/migrations/20261206_ai_quota.sql),
compartidos entre todas las instancias del servidor. Se activa con SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY.
Sin esas variables, o si Supabase no responde, se cuenta como antes: en la memoria de cada instancia
(se reinicia cada día, hora de Chile, o al reiniciar). Si se excede la cuota real de Google, Google
responde 429 sin costo y se muestra el mismo mensaje.
"""

import contextvars
import hashlib
import logging
import os
import threading
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Dict, Optional, Tuple

import requests

logger = logging.getLogger(__name__)

RESTING_MESSAGE = (
    "El servicio de IA está descansando un momento, intenta de nuevo en unos minutos. "
    "Si tienes tu propia clave de IA, conéctala en Ajustes para seguir sin límites."
)

# Chile continental (UTC-3/-4). Para el corte diario basta un desfase fijo de -4 h.
_CHILE_OFFSET = timedelta(hours=-4)


def _env_int(name: str, default: int) -> int:
    try:
        return max(0, int(os.getenv(name, str(default))))
    except ValueError:
        return default


def per_user_limit() -> int:
    # 1.6.14: de 15 a 50 consultas por persona al día (Opi conversa más: entrevistas y mejorar CV).
    return _env_int("SHARED_AI_DAILY_LIMIT_PER_USER", 50)


def per_ip_limit() -> int:
    # Varias personas pueden compartir IP (oficina, liceo); se permite el triple.
    return _env_int("SHARED_AI_DAILY_LIMIT_PER_IP", per_user_limit() * 3)


def total_limit() -> int:
    return _env_int("SHARED_AI_DAILY_LIMIT_TOTAL", 500)


def shared_key() -> str:
    if os.getenv("SHARED_AI_ENABLED", "true").lower() in ("0", "false", "no"):
        return ""
    from app.config import settings
    return settings.GEMINI_API_KEY or os.environ.get("GEMINI_API_KEY", "")


def is_enabled() -> bool:
    return bool(shared_key())


@dataclass
class SharedAIRequest:
    """Datos de la petición actual (los fija el middleware)."""
    client_id: str
    ip: str
    consent: bool
    charged: bool = False
    remaining: Optional[int] = None


current_shared_ai_request: contextvars.ContextVar[Optional[SharedAIRequest]] = contextvars.ContextVar(
    "current_shared_ai_request", default=None
)


def _today() -> str:
    return (datetime.now(timezone.utc) + _CHILE_OFFSET).strftime("%Y-%m-%d")


def _anon(value: str) -> str:
    """No se guardan IP ni IDs en claro: solo un hash corto."""
    return hashlib.sha256(value.encode("utf-8")).hexdigest()[:16]


@dataclass
class _DayCounters:
    day: str
    users: Dict[str, int] = field(default_factory=dict)
    ips: Dict[str, int] = field(default_factory=dict)
    total: int = 0


class SupabaseQuotaStore:
    """Cupo compartido: funciones SQL atómicas en Supabase (oportia_ai_consume, _remaining y _refund)."""

    TIMEOUT_SECONDS = 3.0

    def __init__(self, base_url: str, key: str) -> None:
        self._base = base_url.rstrip("/")
        self._key = key

    def call(self, fn: str, day: str, user_key: str, ip_key: str) -> int:
        from app.indexer.store import auth_headers  # mismas reglas de clave que el índice diario
        res = requests.post(
            f"{self._base}/rest/v1/rpc/{fn}",
            json={"p_day": day, "p_user": user_key, "p_ip": ip_key, "p_user_limit": per_user_limit(),
                  "p_ip_limit": per_ip_limit(), "p_total_limit": total_limit()},
            headers={**auth_headers(self._key), "Content-Type": "application/json"},
            timeout=self.TIMEOUT_SECONDS,
        )
        if res.status_code >= 300:
            # Solo el código: la respuesta podría repetir datos de la petición.
            raise RuntimeError(f"Supabase respondió {res.status_code} en {fn}")
        return int(res.json())


def quota_store() -> Optional[SupabaseQuotaStore]:
    from app.indexer.store import clean_key
    base = (os.environ.get("SUPABASE_URL") or "").strip()
    key = clean_key(os.environ.get("SUPABASE_SERVICE_ROLE_KEY") or "")
    return SupabaseQuotaStore(base, key) if base and key else None


def _shared(fn: str, client_id: str, ip: str, keys: Tuple[str, str]) -> Optional[int]:
    """Llama a Supabase; None si no está configurado o falló (entonces se cuenta en memoria)."""
    store = quota_store()
    if store is None:
        return None
    try:
        return store.call(fn, _today(), keys[0], keys[1])
    except Exception as e:  # red, clave o tabla faltante: la app sigue funcionando
        logger.warning(f"[IA gratuita] Cupo compartido no disponible ({type(e).__name__}: {e}); se cuenta en memoria.")
        return None


class SharedAIQuota:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._c = _DayCounters(day=_today())

    def _roll(self) -> None:
        today = _today()
        if self._c.day != today:
            self._c = _DayCounters(day=today)

    def _keys(self, client_id: str, ip: str) -> Tuple[str, str]:
        return _anon("u:" + (client_id or ip)), _anon("ip:" + ip)

    def remaining(self, client_id: str, ip: str) -> int:
        shared = _shared("oportia_ai_remaining", client_id, ip, self._keys(client_id, ip))
        if shared is not None:
            return shared
        with self._lock:
            self._roll()
            u, i = self._keys(client_id, ip)
            return max(0, min(
                per_user_limit() - self._c.users.get(u, 0),
                per_ip_limit() - self._c.ips.get(i, 0),
                total_limit() - self._c.total,
            ))

    def consume(self, client_id: str, ip: str) -> int:
        """Descuenta 1 consulta. Devuelve lo que queda o lanza AIRestingError."""
        shared = _shared("oportia_ai_consume", client_id, ip, self._keys(client_id, ip))
        if shared is not None:
            if shared < 0:
                from app.agents.llm_provider import AIRestingError  # import diferido: evita ciclo
                raise AIRestingError(RESTING_MESSAGE)
            return shared
        with self._lock:
            self._roll()
            u, i = self._keys(client_id, ip)
            used_u, used_i = self._c.users.get(u, 0), self._c.ips.get(i, 0)
            if used_u >= per_user_limit() or used_i >= per_ip_limit() or self._c.total >= total_limit():
                from app.agents.llm_provider import AIRestingError  # import diferido: evita ciclo
                raise AIRestingError(RESTING_MESSAGE)
            self._c.users[u] = used_u + 1
            self._c.ips[i] = used_i + 1
            self._c.total += 1
            return max(0, min(
                per_user_limit() - self._c.users[u],
                per_ip_limit() - self._c.ips[i],
                total_limit() - self._c.total,
            ))

    def refund(self, client_id: str, ip: str) -> int:
        """Devuelve 1 consulta (cuando la falla fue de Google y no de la persona)."""
        shared = _shared("oportia_ai_refund", client_id, ip, self._keys(client_id, ip))
        if shared is not None:
            return shared
        with self._lock:
            self._roll()
            u, i = self._keys(client_id, ip)
            if self._c.users.get(u, 0) > 0:
                self._c.users[u] -= 1
            if self._c.ips.get(i, 0) > 0:
                self._c.ips[i] -= 1
            if self._c.total > 0:
                self._c.total -= 1
        return self.remaining(client_id, ip)

    def reset(self) -> None:
        with self._lock:
            self._c = _DayCounters(day=_today())


quota = SharedAIQuota()


# 1.6.5 (DT-17): "cortacircuitos" de la IA gratuita. Si Google falla varias veces seguidas (sin cuota, sin
# responder a tiempo o caído), se deja de consultar unos minutos: la app avisa al instante ("con mucha
# demanda") en vez de hacer esperar 40 segundos para fallar igual. Vive en la memoria de cada instancia.
BREAKER_FAILURES = 3          # fallas seguidas...
BREAKER_WINDOW_SECONDS = 300  # ...dentro de 5 minutos
BREAKER_COOLDOWN_SECONDS = 120  # pausa antes de volver a intentar

BUSY_MESSAGE = (
    "La IA gratuita está con mucha demanda en este momento. No se descontó de tu cupo; "
    "intenta de nuevo en unos minutos o conecta tu propia clave en Ajustes."
)


class SharedAIBreaker:
    def __init__(self, clock=None) -> None:
        import time
        self._clock = clock or time.monotonic
        self._lock = threading.Lock()
        self._failures: list = []
        self._open_until = 0.0

    def record_failure(self) -> None:
        now = self._clock()
        with self._lock:
            self._failures = [t for t in self._failures if now - t < BREAKER_WINDOW_SECONDS] + [now]
            if len(self._failures) >= BREAKER_FAILURES:
                self._open_until = now + BREAKER_COOLDOWN_SECONDS
                self._failures = []

    def record_success(self) -> None:
        with self._lock:
            self._failures = []
            self._open_until = 0.0

    def retry_after(self) -> int:
        """Segundos que faltan para volver a intentar (0 = disponible)."""
        with self._lock:
            return max(0, int(round(self._open_until - self._clock())))

    def is_open(self) -> bool:
        return self.retry_after() > 0

    def reset(self) -> None:
        with self._lock:
            self._failures = []
            self._open_until = 0.0


breaker = SharedAIBreaker()


def status() -> Dict[str, object]:
    """Estado público de la IA gratuita: "ok", "busy" (con demanda, con retry_after) u "off"."""
    if not is_enabled():
        return {"state": "off", "retry_after": 0}
    wait = breaker.retry_after()
    return {"state": "busy" if wait else "ok", "retry_after": wait}


def charge_current_request() -> None:
    """Descuenta el cupo una sola vez por petición HTTP."""
    req = current_shared_ai_request.get()
    if req is None:
        # Fuera de una petición HTTP (scripts, MCP local): sin cupo.
        return
    if req.charged:
        return
    req.remaining = quota.consume(req.client_id, req.ip)
    req.charged = True


def refund_current_request() -> None:
    """Si la consulta ya se descontó y Google falló, se devuelve."""
    req = current_shared_ai_request.get()
    if req is None or not req.charged:
        return
    req.remaining = quota.refund(req.client_id, req.ip)
    req.charged = False
