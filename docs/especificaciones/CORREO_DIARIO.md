# Correo diario (resumen del índice)

## Qué hace
Cada mañana, después de armar el índice, envía un correo con el **resumen del día** (desde 1.6.16):
1. **Cifras:** ofertas vigentes (y diferencia con ayer), nuevas hoy, ya no disponibles (vencidas y retiradas por la fuente).
2. **Tabla por área:** vigentes, nuevas hoy y ya no disponibles. Primero las áreas con más novedades.
3. **Tabla por fuente:** cuántas ofertas trajo cada portal; un portal con 0 se marca "⚠ sin ofertas hoy".
4. **Algunas ofertas nuevas:** 3 por área (antes 8), máximo 2 por empresa. Con `NOTIFY_KEYWORDS`, las destacadas son las de esas búsquedas.

## Entradas y salidas
| Pieza | Entrada | Salida |
|---|---|---|
| `indexer/notify.py` · `area_rows(index, removed)` | índice del día, ofertas que salieron hoy | Filas `{area, current, new, removed}`. |
| `indexer/notify.py` · `build_email(index, keywords, removed, previous_count)` | índice, palabras clave, salidas de hoy, total de ayer | `(asunto, html, texto)` o `None`. |
| `indexer/build.py` · `removed_offers(previous, index, now)` | índice de ayer y de hoy | Ofertas que estaban ayer y hoy no, con motivo `vencida` o `ya no publicada`. |

## Reglas
- No se envía si no hubo ofertas nuevas **ni** ofertas que salieron.
- Tablas en HTML simple con estilos en línea (lo que muestran bien Gmail y Outlook) y versión de texto equivalente.
- El destinatario es el secreto `NOTIFY_EMAIL`; nunca se imprime en registros (los errores ocultan correos).

## Pruebas que la cubren
`backend/tests/test_daily_email.py`: cifras por área, tablas, marca de fuente sin ofertas, máximo de destacadas, envío cuando solo hubo retiradas.

## Historial
- 1.6.16: de lista de ofertas a resumen con tablas.
