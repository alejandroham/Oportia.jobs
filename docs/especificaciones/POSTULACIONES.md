# Buscar empleo y Mis postulaciones

## Qué hace
- **Buscar empleo** carga sola, una vez al día, ofertas según tu perfil y tu experiencia (sin apretar "Buscar").
- Las ofertas que agregas (a mano, pegando texto o por enlace) quedan **primero** en **Mis postulaciones** y la app te lleva directo a ellas.
- Cada postulación muestra un **Próximo paso** (Documentos → Enviar → Seguimiento) con el botón de lo que conviene hacer ahora.
- La pestaña **Documentos** tiene tres vistas: **CV adaptado**, **Carta** y **Correo** (para postular por correo).

## Entradas y salidas
| Pieza | Entrada | Salida |
|---|---|---|
| `utils/autoSearch.ts` · `shouldAutoLoadOffers` | `{hasCv, lastAutoDay, today}` | `true` si hay CV y hoy no se cargó. Día guardado en `localStorage` `oportia_auto_search_day`. |
| `utils/autoSearch.ts` · `mergeSearchResults` | ofertas actuales, ofertas encontradas | Guardadas primero; las encontradas conservan su puntaje de compatibilidad previo (no se vuelve a gastar IA). |
| `utils/profileKeywords.ts` · `profileSearchTerms` | perfil, máx., cargos buscados | Términos de búsqueda: palabras clave, profesión, cargos buscados, 3 cargos más recientes, otras profesiones, habilidades. |
| `utils/applications.ts` · `sortByRecentlyAdded` | postulaciones | Ordenadas por `tracked_at` (o `discovered_at`), la más nueva primero. |
| `utils/applications.ts` · `nextStep` | oferta, ¿hay documentos? | Paso 1–4 y acción: `adapt`, `send`, `interview` o `none`. |
| `utils/applications.ts` · `buildApplicationEmail` | oferta, perfil | `{to, subject, body, mailto}`. Respeta lo que la persona ya editó (`email_subject`, `email_body`, `contact_email`). |
| `utils/jobContact.ts` · `jobContact` | oferta | Correos de contacto (del texto de la oferta **y** el guardado en la postulación) y enlace oficial. |

## Reglas
- La carga automática ocurre como máximo una vez al día y solo si hay CV. No muestra aviso de "sin resultados".
- Si dos búsquedas se cruzan, solo cuenta la última.
- Al importar una oferta se guarda con estado "Guardada", fecha de hoy y se abre en `/postulaciones?oferta=<id>`.
- "Generar CV y carta" del Próximo paso usa el mismo flujo que la pestaña Documentos (incluida la advertencia si ya había documentos).
- Oportia **no envía correos**: abre tu programa de correo (`mailto:`) o copia el texto. Los PDF se adjuntan a mano.
- Lo editado en la pestaña Correo se guarda al salir de cada campo.

## Errores y mensajes
- Carga automática con resultados: "Cargamos N ofertas según tu perfil y tu experiencia".
- Correo copiado: "Pégalo en tu correo y adjunta tu CV y tu carta."

## Límites
- La carga automática puede ordenar por compatibilidad con IA (1 consulta por búsqueda, del cupo diario).
- Un `mailto:` muy largo puede cortarse en algunos programas de correo; "Copiar correo" no tiene ese límite.

## Pruebas que la cubren
- Unitarias: `applications.test.ts`, `autoSearch.test.ts`, `jobContact.test.ts`.
- De punta a punta: `e2e/applications-flow.spec.ts` (carga automática, importar y llegar primero, Próximo paso, pestaña Correo guardada), `critical-flow.spec.ts`, `fit-auto-rank.spec.ts`.

## Historial
- 1.6.15: carga automática por perfil, ofertas nuevas primero, Próximo paso y pestaña Correo.
