# Revisión antes de 1.7.0

Fecha: 3-dic-2026 · Base: `main` en 1.6.13 (`5ecb384`).

## Reglas de trabajo desde ahora

- **Clean code** con el skill [`ub-mode`](https://github.com/unclebob/ub-mode): primero que funcione (prueba que falla antes del cambio, el cambio más pequeño), después que quede bien (corregir la causa, no tapar el síntoma) y commits chicos que dicen por qué y cómo se probó.
- **Cambios quirúrgicos:** no se refactoriza lo que funciona. Lo raro se anota aquí (sección "Hallazgos") y se decide aparte.
- **Documentar siempre:** cada versión actualiza el diagrama de arquitectura y las especificaciones de lo que cambió, además de README y CHANGELOG.

## Tamaño actual

| Parte | Líneas (sin pruebas) | Archivo más grande |
|---|---|---|
| API (`backend/app`) | 12.588 | `main.py` (1.532 líneas, 73 rutas) |
| App (`frontend/src`) | 19.699 | `api.ts` (832) |
| Portal admin (`admin/src`) | 814 | — |

Pruebas: 218 unitarias y 50 de punta a punta (frontend) y 276 del backend, todas en verde en 1.6.13.

## Cómo funciona Opi hoy

- La app llama a `POST /api/memory/chat` con tu perfil, preferencias e historial (últimos 20 mensajes). La IA responde en JSON: respuesta, respuestas rápidas y lo que aprendió (logros STAR, preferencias, propuesta de valor).
- **Lo que Opi sabe de ti:** nombre, titular, años de experiencia, 8 habilidades, región, resumen ("ADN") y 5 preferencias. **No recibe tus cargos, empresas, logros, estudios, cursos ni lo que buscas.** Por eso no puede responder bien sobre tu experiencia.
- Sin IA, Opi solo entiende pedidos de cambio al perfil ("agrega Excel a mis habilidades", 1.6.13).
- Cupo de la IA gratuita: **15 consultas por persona al día**, 45 por IP y **500 en total al día** (`backend/app/agents/shared_ai.py`; Vercel no tiene variables que lo cambien).

## Hallazgos (no se corrigen sin decisión)

Estado: H-1 y H-2 **resueltos en 1.6.14**. H-9 a H-11 encontrados en 1.6.15; H-12 y H-13 en 1.6.16. H-6 y H-13 **resueltos en 1.6.18**; H-14 encontrado en 1.6.18. H-14 **resuelto en 1.6.19**; H-15 y H-16 encontrados en 1.6.19. H-3, H-4, H-15 y H-17 **resueltos en 1.6.20** (H-4 se activa al configurar la clave en Vercel). El resto sigue abierto (plan de acción al final).

| # | Hallazgo | Dónde | Efecto |
|---|---|---|---|
| H-1 ✅ 1.6.14 | Opi rechaza los mensajes que contienen "actua como" (sin tilde) como si fueran un intento de saltarse reglas. | `preference_learner.py`, lista `prohibited_intents` | "actua como entrevistador" recibe el mensaje de seguridad en vez de la simulación. También bloquea palabras como "hackathon" (contiene "hack"). |
| H-2 ✅ 1.6.14 | Hay dos rutas de Opi: `/api/chat/opi` (sin uso) y `/api/memory/chat` (la que usa la app). La que se usa **no tiene** el límite por minuto (`ai_rate_limiter`); la que no se usa sí. | `main.py` | Con clave propia no hay freno por minuto en el chat. El cupo diario de la IA gratuita sí aplica. |
| H-3 ✅ 1.6.20 | Cuando preguntas por ofertas, Opi busca en la base del servidor, que en producción (sin estado) siempre está vacía. | `preference_learner.py`, `db.get_jobs()` | Opi nunca ve las ofertas de tu radar. Desde 1.6.19 ve la oferta de la entrevista y desde 1.6.20 tus ofertas guardadas (enviadas por el navegador). |
| H-4 ✅ 1.6.20 | El cupo diario se cuenta en la memoria de cada instancia del servidor (pendiente DT-16, Redis). | `shared_ai.py` | Con varias instancias el cupo real puede ser mayor al anunciado. Subir a 50 lo amplifica. |
| H-5 | Hay unas 13 rutas de la API que ni la app ni el portal usan (por ejemplo `/api/jobs/{id}/track`, `/api/jobs/batch-rank`, `/api/coach/interview-eval`, `/api/profile/import-linkedin`). | `main.py` | Código que mantener sin uso. Candidatas a quitar en una versión de limpieza. |
| H-6 ✅ 1.6.18 | La política de seguridad del navegador (CSP) sigue en modo "solo reportar"; el plan era activarla después del 27-nov. | `vercel.json` | Pendiente de decidir. |
| H-7 | La copia principal (`Job-Search-All-IA`, rama `docs/1.6.0`) tiene 4 archivos sin guardar en git. | — | Trabajo tuyo pendiente; no lo toco. |
| H-9 | El estado `applied_no_response` se muestra como "Guardada" aunque su nombre dice "postulada sin respuesta". | `types.ts`, etiquetas de estado | Confunde al leer el código; para la persona se ve bien. |
| H-10 | `email_subject` y `email_body` solo los usaba el `db.py` antiguo (con estado). Desde 1.6.15 los usa la pestaña Correo en el navegador. | `types.ts`, `db.py` | Campo con dos dueños; al limpiar `db.py` no borrarlos. |
| H-11 | "Postular" desde Buscar empleo (`handleApplyToJob`) conserva la fecha antigua de seguimiento si la oferta ya estaba guardada. | `JobSearchPage.tsx` | Esa oferta no sube al primer lugar. Se dejó así a propósito (cambio no pedido). |
| H-12 | La clase `ChileTrabajosСraper` tiene una «С» del alfabeto ruso (U+0421) en vez de la «C» latina. | `chile_portals.py`, `build.py`, `test_daily_index.py` | Funciona porque todos copian el mismo nombre; escribirlo a mano da error. Renombrar es un cambio chico, pero toca 3 archivos. |
| H-13 ✅ 1.6.18 | GitHub avisa 2 vulnerabilidades en dependencias de main (1 crítica, 1 alta). `npm audit` da 0 en `frontend` y `admin`, así que probablemente son mínimos de versión de Python (`requirements.txt`, p. ej. `python-multipart>=0.0.9`). | `requirements.txt`, `backend/requirements.txt` | Ver el detalle en GitHub → Security → Dependabot (requiere tu sesión) y subir los mínimos. |
| H-14 ✅ 1.6.19 | El `requirements.txt` de la raíz (el que instala Vercel) incluye `pytest` y `pytest-asyncio`, que solo sirven para pruebas. | `requirements.txt` | Paquetes de más en producción (tamaño y superficie de ataque). Se puede separar en `requirements-dev.txt`; toca CI. |
| H-15 ✅ 1.6.20 | Opi guarda las preferencias en el disco del servidor al actualizar el "resumen profesional", aunque la petición sea sin estado (`save_to_db=False`). | `preference_learner.py` (~línea 595, `db.save_preferences(prefs)` sin `if save_to_db`) | Datos de una persona escritos en el disco temporal de la instancia. No se vuelven a leer, pero no deberían escribirse. Arreglo de una línea. |
| H-16 ✅ 1.6.19 | El chat de Opi leía su historial dos veces al abrirse en desarrollo (React StrictMode) y la segunda lectura podía pisar lo escrito entre medio. | `MemoryChat.tsx` | Encontrado al probar la entrevista: la oferta activa se perdía. Corregido con una marca de cancelación. |
| H-17 ✅ 1.6.20 | Sin IA, si pides tu "propuesta de valor", Opi la arma con `years_of_experience or 7` y un título por defecto ("Ingeniero y Líder Profesional"). | `preference_learner.py`, respuesta de respaldo | Inventa 7 años y un cargo si el CV no los trae; contradice "nunca inventa datos". Corregido: usa solo cargo, años y habilidades reales; sin cargo, pregunta. |
| H-8 | Textos de Opi con jerga ("Fit Score", "ADN Profesional", "Propuesta de Valor Sintetizada"). | prompt y respuestas rápidas | Lenguaje poco claro para quien no es del área. |

## Propuesta 1.6.14 (antes de 1.7.0)

1. **Documentación base**
   - `docs/ARQUITECTURA.md`: diagrama (Mermaid) de la app, la API en Vercel, Gemini, el índice diario en Supabase, GitHub Actions, el correo diario y el portal admin, con el recorrido de los datos y qué se guarda dónde.
   - Portal de especificaciones en `docs/especificaciones/`: una ficha por función (qué hace, entradas, reglas, errores, pruebas que la cubren). Se empieza por Opi.
2. **Opi**
   - Conoce tu experiencia completa: cargos, empresas, fechas, logros, estudios, cursos, idiomas, lo que buscas y tus logros STAR guardados (con un tope de tamaño).
   - **Modo mejorar CV:** hace preguntas concretas sobre lo que falta (logros sin números, cargos sin descripción) y propone cómo escribirlo.
   - **Modo entrevistador:** "entrevístame para [cargo]" → Opi hace una pregunta a la vez, espera tu respuesta, te dice qué estuvo bien, qué falta y un ejemplo de respuesta basado en tu experiencia real.
   - **Más personalidad:** cercano, directo, con humor ligero y español de Chile, sin jerga; mismas reglas de seguridad.
   - **Cupo de 15 a 50 consultas por día por persona.**
   - Corregir H-1 y H-2 porque afectan directamente lo anterior.

## Plan de acción 1.6.19 (llamadas repetidas, H-3, H-4, H-14)

| Tema | Qué pasaba | Acción | Estado |
|---|---|---|---|
| Llamadas repetidas al abrir | Por cada carga: `/api/settings` 2 veces (`initStore` y el inicio de App), una 3.ª si se muestra la tarjeta de IA gratuita; `/api/legacy-export` en cada visita sin nombre en el perfil. | `refreshSharedAI` comparte la llamada en curso (`useAppStore.ts`); la migración antigua se revisa una vez por navegador (`utils/legacyExport.ts`). Prueba: `startupCalls.test.ts` y `interview-prep.spec.ts` (1 sola llamada a settings). | ✅ 1.6.19 |
| H-14 | `pytest` y `pytest-asyncio` se instalaban en producción. | `requirements-dev.txt` (= producción + pruebas); CI instala ese. Prueba: `test_requirements_split.py`. | ✅ 1.6.19 |
| H-3 | Opi buscaba ofertas en la base del servidor (vacía). | Paso 1: Opi recibe la oferta de "Preparar entrevista" (1.6.19). Paso 2: enviar a Opi un resumen de las ofertas guardadas y del índice diario (cargo, empresa, compatibilidad) cuando pregunta por ofertas, y quitar `db.get_jobs()` del chat. | ✅ 1.6.20 (`opiJobs.ts`, `build_jobs_context`) |
| H-4 | El cupo diario de la IA gratuita se cuenta en la memoria de cada instancia. | Guardar los contadores en un lugar compartido: tabla en Supabase (ya usado por el índice) con fila por persona y día, o Redis (Upstash). Incremento atómico, mismo límite de 50. Requiere crear la tabla o el servicio y su variable en Vercel (lo haces tú; Claude no maneja credenciales). | ✅ 1.6.20: Supabase (`ai_quota` y 3 funciones atómicas, `supabase/migrations/20261206_ai_quota.sql`). Respaldo en memoria si no hay clave o falla. Activación: pasos en [Opi](OPI.md). |
| H-15 | Escritura de preferencias en el disco del servidor sin estado. | `if save_to_db:` en las 3 escrituras del chat (propuesta de valor con y sin IA, logro STAR sin IA). Prueba: `test_opi_jobs_context.py`. | ✅ 1.6.20 |

