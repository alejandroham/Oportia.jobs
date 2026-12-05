# Preparar entrevista

## Qué hace
- **"Preparar entrevista" abre a Opi entrevistando para esa oferta.** Opi parte solo: hace las preguntas clave del cargo, una por turno, da un tip antes de cada una, comenta la respuesta y muestra un ejemplo armado con la experiencia real de la persona.
- Incluye **pretensiones de renta** (en líquido, con rango, preguntando por gratificación y contrato), **cómo hacer el gancho**, **preguntas para el final**, cierre y **mensaje de seguimiento** en 24 horas.
- La pestaña **Entrevista** de cada postulación tiene el botón **Practicar con Opi**, las preguntas tipo del área, el simulador STAR y una **Guía para tu entrevista** (sin IA) con 7 secciones: respuestas modelo, pretensiones de renta (con la renta publicada en la oferta, si la hay), hacer el gancho, según quién entrevista, logística y vestimenta, señales de alerta, e ideas extra para practicar.

## Dónde está el botón
| Lugar | Qué pasa |
|---|---|
| Inicio → tarjeta "Prepara tu próxima entrevista" | Abre esa postulación en la pestaña Entrevista y a Opi con la oferta. |
| Mis postulaciones → Próximo paso → **Preparar entrevista** | Cambia a la pestaña Entrevista y abre a Opi con la oferta. Antes solo cambiaba de pestaña y parecía no hacer nada. |
| Pestaña Entrevista → **Practicar con Opi** | Abre a Opi con la oferta. |

## Entradas y salidas
- `utils/opiInterview.ts`: `openOpiInterview(job)` emite el evento `oportia:opi-interview` con solo `id, title, company, location, modality, salary_range, contract_type` y la descripción recortada a 2.500 caracteres. App lo escucha, abre el chat y se lo pasa a `MemoryChat`.
- `MemoryChat` envía el primer mensaje ("Entrevístame para el cargo de … en …") en modo `entrevista` y guarda la oferta en IndexedDB (`oportia_chat_job`). La oferta viaja en cada mensaje (`job` en `POST /api/memory/chat`) hasta que Opi sale del modo entrevista o se limpia el chat.
- Backend: `opi_context.build_offer_context(job)` arma el bloque **OFERTA PARA LA QUE TE PREPARAS**; `MODE_INSTRUCTIONS["entrevista"]` define el orden de las preguntas clave y los temas.

## Reglas
- Sin IA activa, el chat muestra el aviso para activarla; Opi parte apenas se activa.
- El texto de la oferta viene de terceros: se limpia (`sanitize_job_text`), se recorta y se marca como dato, no como instrucciones.
- Opi nunca inventa cargos, cifras ni estudios en los ejemplos.
- Un `job` que no es un objeto se ignora.

## Límites
- Cada mensaje cuenta como una consulta de la IA gratuita (50 al día).

## Pruebas que la cubren
- `backend/tests/test_opi_interview_offer.py` (7): datos de la oferta, recorte e inyección, temas del modo entrevista, la oferta en el prompt, la ruta.
- `frontend/src/utils/opiInterview.test.ts` (4) y `interviewGuide.test.ts` (3).
- `frontend/e2e/interview-prep.spec.ts`: desde Inicio, desde Próximo paso y desde "Practicar con Opi".

## Historial
- **1.6.19:** creada.
