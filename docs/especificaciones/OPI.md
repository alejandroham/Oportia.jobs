# Opi (copiloto)

## Qué hace
- Conversa sobre empleabilidad usando la experiencia real de la persona.
- **Modo entrevista:** simula una entrevista para un cargo; una pregunta por turno, comentario sobre la respuesta (qué estuvo bien, qué faltó) y un ejemplo de respuesta armado solo con su experiencia. Cierra con un resumen después de unas 6 preguntas. Desde 1.6.19 enseña a responder las preguntas clave (háblame de ti, logro STAR, debilidad, pretensiones de renta, proyección), el gancho, las preguntas para el final y el seguimiento; si recibe una oferta, entrevista para ese cargo (ver [Preparar entrevista](ENTREVISTA.md)).
- **Modo mejorar CV:** revisa lo que falta en el CV (cargos sin logros, sin descripción, sin resumen o sin estudios), pregunta un dato a la vez y propone la frase lista para el CV.
- Aprende logros STAR, preferencias y condiciones que la persona menciona.
- Sin IA: entiende pedidos de cambio al perfil ("agrega Excel a mis habilidades", "hablo inglés y portugués") y siempre pide confirmación antes de guardar.

## Entradas y salidas
`POST /api/memory/chat`

| Campo | Tipo | Nota |
|---|---|---|
| `message` | texto | Obligatorio. |
| `history` | lista `{role, content}` | Se usan los últimos 20. |
| `profile`, `preferences` | objetos | Vienen del navegador; el servidor no los guarda. |
| `mode` | `chat` · `entrevista` · `mejorar_cv` | El último modo que devolvió Opi (opcional). |
| `jobs` | lista | 1.6.20, opcional: hasta 40 ofertas guardadas en el navegador (cargo, empresa, lugar, remoto, compatibilidad, estado; sin descripción). Postulaciones primero, luego por compatibilidad; sin descartadas ni archivadas. |
| `job` | objeto | 1.6.19, opcional: oferta de "Preparar entrevista" (cargo, empresa, lugar, modalidad, renta, contrato y descripción hasta 2.500 caracteres). |

Respuesta: `reply`, `quick_replies` (2–4), `mode`, `has_new_story`, `new_story`, `new_insights`, `new_deal_breakers`, `preferences`.

## Reglas
- **Lo que Opi sabe** (`opi_context.build_candidate_context`): titular, años, región, resumen; hasta 8 experiencias con fechas, funciones y 4 logros cada una; estudios; cursos; habilidades técnicas y blandas; idiomas; lo que busca; condiciones; 5 logros guardados; lista "por completar". Tope: 6.500 caracteres. **Nunca** correo, teléfono ni enlaces.
- **Modo** (`opi_context.detect_mode`): se entra con frases como "entrevístame", "simula una entrevista", "actúa como entrevistador", "mejorar mi CV", "revisa mi currículum". Se mantiene mientras la persona responde. Se sale con "terminar", "salir", "listo", "basta" o el botón **Terminar** del aviso.
- **Ofertas** (`opi_context.build_jobs_context`, 1.6.20): si preguntas por ofertas, Opi ve las 8 más relacionadas con tu pregunta (o remotas si lo pides), con compatibilidad y si ya postulaste. Sin ofertas guardadas, te sugiere ir a Buscar empleo y no inventa vacantes. Ya no usa la base del servidor (vacía sin estado, H-3).
- **Sin estado** (1.6.20, H-15): con perfil y preferencias del navegador, Opi no escribe nada en el disco del servidor; lo aprendido vuelve en la respuesta.
- **Oferta** (`opi_context.build_offer_context`): limpia y recorta los datos de la oferta y los marca como datos, no instrucciones.
- **Personalidad:** cercano, directo y optimista; español de Chile, de tú, sin jerga; humor ligero; respuestas de 6–8 líneas; nunca inventa datos.
- **Seguridad** (`opi_context.is_prohibited`): rechaza pedidos de ignorar reglas, generar código o scripts, hackear o automatizar portales. Compara sin tildes y por frases completas: "actúa como entrevistador" y "hackathon" no se bloquean.

## Errores y mensajes
| Caso | Código | Mensaje |
|---|---|---|
| Sin IA conectada | 403 | Pide activar la IA gratuita o conectar una clave. |
| Cupo diario agotado | 429 | "El servicio de IA está descansando…" |
| Más de 40 llamadas de IA por minuto desde una IP | 429 | Indica cuántos segundos esperar. |
| Falla de la IA | — | Respuesta de respaldo sin IA (no se descuenta del cupo si falló Google). |

## Límites
- IA gratuita: **50 consultas por persona al día** (`SHARED_AI_DAILY_LIMIT_PER_USER`), 150 por IP y **500 en total** (`SHARED_AI_DAILY_LIMIT_TOTAL`). Cada mensaje a Opi es una consulta.
- **Cupo compartido (1.6.20, H-4):** se cuenta en Supabase (tabla `ai_quota`, funciones `oportia_ai_consume`, `_remaining` y `_refund`, atómicas), igual para todas las instancias del servidor. Solo guarda un hash corto de la persona y la IP, y borra lo de hace más de 7 días. Sin `SUPABASE_SERVICE_ROLE_KEY` en Vercel, o si Supabase no responde en 3 s, se cuenta como antes, en la memoria de cada instancia.

### Activar el cupo compartido (una vez)
1. En Supabase → SQL Editor, ejecutar `supabase/migrations/20261206_ai_quota.sql`.
2. En Supabase → Settings → API Keys, crear o copiar una clave **secreta** (`sb_secret_…`). Nunca la publicable: con ella cualquiera podría gastar cupo ajeno.
3. En Vercel → oportia-jobs → Settings → Environment Variables, agregar `SUPABASE_SERVICE_ROLE_KEY` (Production, tipo Sensitive) y volver a desplegar.
4. Comprobar: tras un mensaje a Opi, la tabla `ai_quota` tiene filas del día.

## Pruebas que la cubren
- `backend/tests/test_opi_modes.py`: contexto, datos de contacto excluidos, tope, modos, filtro, ruta con modo y freno por minuto, cupo 50.
- `frontend/src/__tests__/opiMode.test.ts`: modo vigente y frase para terminar.
- `frontend/e2e/opi-modes.spec.ts`: entrevista de punta a punta (modo enviado, aviso, terminar).
- `backend/tests/test_shared_quota_store.py` (6): cupo en Supabase, compartido, con hash, respaldo en memoria y migración.
- `backend/tests/test_opi_no_invented_data.py` (4): propuesta de valor sin IA solo con datos reales.
- `backend/tests/test_opi_jobs_context.py` (9) y `frontend/src/utils/opiJobs.test.ts` (3): ofertas para Opi y nada escrito en el servidor.
- `backend/tests/test_opi_interview_offer.py` y `frontend/e2e/interview-prep.spec.ts`: entrevista para una oferta.
- `frontend/src/__tests__/profileCommands.test.ts`: pedidos sin IA.

## Historial
- **1.6.20:** Opi ve tus ofertas guardadas (H-3), no escribe en el disco del servidor (H-15), cupo compartido en Supabase (H-4) y sin datos inventados en la respuesta sin IA (H-17).
- **1.6.19:** entrevista para una oferta (`job`), preguntas clave con tips, pretensiones de renta, gancho y seguimiento.
- **1.6.14:** experiencia completa, modos entrevista y mejorar CV, personalidad, cupo 15 → 50, filtro de seguridad corregido (H-1) y freno por minuto en el chat (H-2).
- **1.6.13:** separa varios datos de un mensaje sin IA.
- **1.6.6:** tolera campos vacíos de Gemini 3.x.
