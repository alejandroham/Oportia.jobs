# Opi (copiloto)

## Qué hace
- Conversa sobre empleabilidad usando la experiencia real de la persona.
- **Modo entrevista:** simula una entrevista para un cargo; una pregunta por turno, comentario sobre la respuesta (qué estuvo bien, qué faltó) y un ejemplo de respuesta armado solo con su experiencia. Cierra con un resumen después de unas 5 preguntas.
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

Respuesta: `reply`, `quick_replies` (2–4), `mode`, `has_new_story`, `new_story`, `new_insights`, `new_deal_breakers`, `preferences`.

## Reglas
- **Lo que Opi sabe** (`opi_context.build_candidate_context`): titular, años, región, resumen; hasta 8 experiencias con fechas, funciones y 4 logros cada una; estudios; cursos; habilidades técnicas y blandas; idiomas; lo que busca; condiciones; 5 logros guardados; lista "por completar". Tope: 6.500 caracteres. **Nunca** correo, teléfono ni enlaces.
- **Modo** (`opi_context.detect_mode`): se entra con frases como "entrevístame", "simula una entrevista", "actúa como entrevistador", "mejorar mi CV", "revisa mi currículum". Se mantiene mientras la persona responde. Se sale con "terminar", "salir", "listo", "basta" o el botón **Terminar** del aviso.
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
- El cupo se cuenta en la memoria de cada instancia del servidor (hallazgo H-4, pendiente DT-16).

## Pruebas que la cubren
- `backend/tests/test_opi_modes.py`: contexto, datos de contacto excluidos, tope, modos, filtro, ruta con modo y freno por minuto, cupo 50.
- `frontend/src/__tests__/opiMode.test.ts`: modo vigente y frase para terminar.
- `frontend/e2e/opi-modes.spec.ts`: entrevista de punta a punta (modo enviado, aviso, terminar).
- `frontend/src/__tests__/profileCommands.test.ts`: pedidos sin IA.

## Historial
- **1.6.14:** experiencia completa, modos entrevista y mejorar CV, personalidad, cupo 15 → 50, filtro de seguridad corregido (H-1) y freno por minuto en el chat (H-2).
- **1.6.13:** separa varios datos de un mensaje sin IA.
- **1.6.6:** tolera campos vacíos de Gemini 3.x.
