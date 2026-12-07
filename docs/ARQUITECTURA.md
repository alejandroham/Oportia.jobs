# Arquitectura de Oportia

Actualizado en la versión **1.6.14** (3-dic-2026). Cada versión que cambie una pieza o un recorrido de datos actualiza este archivo.

## Vista general

```mermaid
flowchart LR
  subgraph Navegador["Navegador de la persona"]
    APP["App Oportia<br/>React + Vite (PWA)"]
    IDB[("IndexedDB<br/>perfil, CV, ofertas guardadas,<br/>postulaciones, chat con Opi")]
    LS[("localStorage<br/>claves de IA propias (cifradas),<br/>consentimiento, ID anónimo")]
    APP <--> IDB
    APP <--> LS
  end

  subgraph Vercel["Vercel"]
    STATIC["Archivos de la app<br/>+ cabeceras de seguridad"]
    API["API FastAPI (Python)<br/>api/index.py → backend/app/main.py<br/>sin estado"]
    ADMIN["Portal admin<br/>React (proyecto aparte)"]
  end

  subgraph Google["Google"]
    GEM["Gemini 3.6 Flash<br/>(respaldo 3.5 Flash-Lite)"]
  end
  OTRAS["OpenAI / Claude<br/>(solo con clave propia)"]

  subgraph Supabase["Supabase"]
    IDX[("Storage: oportia-index<br/>índice diario de ofertas")]
    DB[("Postgres: feedback,<br/>app_events (anónimos),<br/>ai_quota (cupo IA, hash)")]
    AUTH["Auth + MFA (TOTP)"]
  end

  GHA["GitHub Actions<br/>índice diario 08:00 Chile"]
  PORTALES["Portales y bolsas de empleo<br/>(con términos que lo permiten)"]
  RESEND["Resend<br/>correo diario"]

  APP -- "HTTPS /api/*<br/>perfil y datos viajan por petición" --> API
  STATIC --> APP
  API -- "IA gratuita (clave del servidor,<br/>cupo 50/persona/día) o clave propia" --> GEM
  API -- "clave propia" --> OTRAS
  API -- "lee" --> IDX
  API -- "opiniones y eventos anónimos" --> DB
  GHA -- "busca" --> PORTALES
  GHA -- "publica" --> IDX
  GHA -- "avisa" --> RESEND
  GHA -- "borra datos antiguos" --> DB
  ADMIN --> AUTH
  ADMIN -- "lee estadísticas" --> DB
  ADMIN -- "estado" --> API
```

## Principios

- **Los datos de la persona viven en su navegador.** El CV, el perfil y el historial con Opi están en IndexedDB. La API no los guarda: llegan en cada petición y se descartan al responder (modo sin estado, `settings.STATELESS`).
- **La IA no recibe datos de contacto.** Nombre, correo, teléfono y enlaces se ocultan antes de llamar a la IA (`backend/app/privacy/`). El contexto de Opi tampoco los incluye.
- **Sin IA también funciona:** la lectura del CV, las búsquedas, el índice y los pedidos simples a Opi ("agrega Excel a mis habilidades") son deterministas.

## Piezas del backend (`backend/app`)

| Carpeta | Qué hace |
|---|---|
| `main.py` | Rutas de la API (73). Errores de IA → códigos 401/403/429/503/504 con mensaje para la persona. |
| `agents/llm_provider.py` | Conexión con la IA: Gemini, OpenAI o Claude; reintento con Flash-Lite, plazos, cortacircuitos. |
| `agents/shared_ai.py` | IA gratuita: cupo diario por persona/IP/total y cortacircuitos Desde 1.6.20 el cupo se cuenta en Supabase (`ai_quota`, compartido entre instancias); sin clave o si Supabase falla, en memoria. |
| `agents/preference_learner.py` | Opi: conversación, aprendizaje de logros y preferencias. |
| `agents/opi_context.py` | Opi: lo que sabe de la persona, modos (entrevista, mejorar CV) y filtro de seguridad. Funciones puras. |
| `agents/profile_analyzer.py`, `cv_builder.py` | Lectura del CV y armado del CV adaptado. |
| `agents/career_coach.py`, `interview_coach.py` | Brechas, cursos y preparación de entrevistas. |
| `indexer/` | Índice diario de ofertas y correo con el resumen del día. Lo ejecuta GitHub Actions; desde 1.6.17 lo inicia Vercel Cron a las 08:00 de Chile (`trigger.py`, `/api/cron/daily-index`). |
| `scrapers/` | Búsqueda en vivo en portales permitidos. `chumi_it.py`: CHUMI-IT (solo índice). `jsonld.py`: lee ofertas con datos estructurados (schema.org). |
| `privacy/` | Ocultar datos personales antes de la IA. |

## Piezas de la app (`frontend/src`)

| Carpeta | Qué hace |
|---|---|
| `api.ts` | Única puerta hacia la API; traduce errores a mensajes. |
| `state/useAppStore.ts` | Estado (Zustand) y guardado en IndexedDB. |
| `features/` | Páginas: empleos, postulaciones, aprender, perfil. |
| `components/MemoryChat.tsx` | Chat con Opi. |
| `utils/profileCommands.ts` | Pedidos a Opi que se resuelven sin IA. |
| `utils/opiMode.ts` | Modo vigente de Opi y aviso para terminarlo. |
| `utils/opiInterview.ts` | "Preparar entrevista": abre a Opi con los datos de la oferta (evento `oportia:opi-interview`). |
| `utils/interviewGuide.ts` | Guía para la entrevista, sin IA. |
| `utils/opiJobs.ts` | Ofertas guardadas que se envían a Opi (sin descripción). |
| `utils/autoSearch.ts` | Carga diaria de ofertas según el perfil y mezcla de resultados sin perder puntajes. |
| `utils/applications.ts` | Orden de Mis postulaciones, Próximo paso y correo para postular. |

## Recorrido: un mensaje a Opi

```mermaid
sequenceDiagram
  participant P as Persona
  participant A as App (MemoryChat)
  participant API as /api/memory/chat
  participant O as opi_context
  participant IA as Gemini
  P->>A: "Entrevístame para TENS"
  A->>A: ¿Es un pedido de cambio al perfil? (sin IA)
  A->>API: mensaje + historial (20) + perfil + preferencias + modo actual + ofertas guardadas (+ oferta si prepara entrevista)
  API->>O: is_prohibited · detect_mode · build_candidate_context · build_jobs_context · build_offer_context
  API->>IA: instrucciones (personalidad + modo) + lo que sabe de la persona
  IA-->>API: JSON (respuesta, respuestas rápidas, logros aprendidos)
  API-->>A: respuesta + modo
  A->>A: guarda el chat en IndexedDB y muestra el aviso del modo
```

## Despliegue

- `main` en GitHub → Vercel publica la app, la API y el portal admin. CI (`.github/workflows/ci.yml`) corre en `main`, `release/**` y `fase-*`.
- Detalle en [DESPLIEGUE_VERCEL.md](DESPLIEGUE_VERCEL.md) e [INDICE_DIARIO.md](INDICE_DIARIO.md).
