# Correo diario (resumen del índice)

## Qué hace
Cada mañana, después de armar el índice, envía un correo con el **resumen del día** (desde 1.6.16):
1. **Cifras:** ofertas vigentes (y diferencia con ayer), nuevas hoy, ya no disponibles (vencidas y retiradas por la fuente).
2. **Tabla por área:** vigentes, nuevas hoy y ya no disponibles. Primero las áreas con más novedades.
3. **Tabla por fuente:** cuántas ofertas trajo cada portal; un portal con 0 se marca "⚠ sin ofertas hoy".
4. **Algunas ofertas nuevas:** 3 por área (antes 8), máximo 2 por empresa. Con `NOTIFY_KEYWORDS`, las destacadas son las de esas búsquedas.

## Hora de envío (1.6.17)
**Problema:** el correo llegaba entre las 10:00 y las 18:00. La tarea programada de GitHub (08:00 Chile) partió entre 6 y 12 horas tarde casi todos los días de noviembre y diciembre: GitHub no garantiza la hora de sus tareas programadas.

**Solución:**
```
Vercel Cron (11:00 y 12:00 UTC)
  → GET /api/cron/daily-index  (valida CRON_SECRET; solo sigue si en Chile son las 08)
  → GitHub API: workflow_dispatch de daily-index.yml
  → arma el índice y envía el correo (~3 minutos)
```
- Dos horarios porque Chile cambia de hora: en verano (UTC-3) sirve el de las 11 UTC; en invierno (UTC-4), el de las 12.
- En el plan gratuito de Vercel el cron llega dentro de esa hora: el correo llega entre 08:00 y 09:00.
- La programación de GitHub queda de respaldo con `--skip-if-done-today`: si el índice de hoy ya existe, no repite el trabajo ni el correo. Para forzarlo a mano: Actions → Índice diario → Run workflow → marcar *force*.

**Configuración (una vez, la hace la persona dueña del proyecto):**
1. GitHub → Settings → Developer settings → Fine-grained tokens → nuevo token solo para el repositorio `Oportia.jobs`, con permiso **Actions: Read and write**. Fecha de vencimiento: la que prefieras (anotarla para renovarlo).
2. Vercel → proyecto → Settings → Environment Variables (Production):
   - `GITHUB_DISPATCH_TOKEN` = el token del paso 1.
   - `CRON_SECRET` = una clave larga al azar (Vercel la envía sola en cada llamada del cron).
3. Volver a desplegar (Redeploy) para que tome las variables.

Sin esas variables, `/api/cron/daily-index` responde 503 diciendo cuál falta y todo sigue como antes (solo el respaldo de GitHub).

## Entradas y salidas
| Pieza | Entrada | Salida |
|---|---|---|
| `indexer/notify.py` · `area_rows(index, removed)` | índice del día, ofertas que salieron hoy | Filas `{area, current, new, removed}`. |
| `indexer/notify.py` · `build_email(index, keywords, removed, previous_count)` | índice, palabras clave, salidas de hoy, total de ayer | `(asunto, html, texto)` o `None`. |
| `indexer/trigger.py` · `is_index_hour(ahora)`, `built_today(índice, ahora)`, `dispatch(token)` | hora UTC, índice publicado | ¿Son las 08 en Chile?, ¿ya se armó hoy?, pedir el flujo a GitHub. |
| `indexer/build.py` · `removed_offers(previous, index, now)` | índice de ayer y de hoy | Ofertas que estaban ayer y hoy no, con motivo `vencida` o `ya no publicada`. |

## Reglas
- No se envía si no hubo ofertas nuevas **ni** ofertas que salieron.
- Tablas en HTML simple con estilos en línea (lo que muestran bien Gmail y Outlook) y versión de texto equivalente.
- El destinatario es el secreto `NOTIFY_EMAIL`; nunca se imprime en registros (los errores ocultan correos).

## Pruebas que la cubren
`backend/tests/test_daily_trigger.py` (hora de Chile en verano e invierno, clave del cron, respaldo sin repetir) y `backend/tests/test_daily_email.py`: cifras por área, tablas, marca de fuente sin ofertas, máximo de destacadas, envío cuando solo hubo retiradas.

## Historial
- 1.6.17: hora fija con Vercel Cron; GitHub queda de respaldo.
- 1.6.16: de lista de ofertas a resumen con tablas.
