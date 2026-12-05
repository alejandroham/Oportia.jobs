# Fuentes de ofertas e importar por enlace

## Qué hace
- El **índice diario** (GitHub Actions, 08:00 de Chile) junta ofertas de: Empleos Públicos y GetOnBoard (API oficiales), portales de empleo de empresas (Greenhouse, Lever, Ashby, SmartRecruiters), ChileTrabajos y, desde 1.6.16, **CHUMI-IT** (chumi-it.com/trabajos, tecnología).
- **Buscar empleo** busca primero en ese índice; por eso una fuente del índice aparece sola en la búsqueda y en la carga automática.
- **Importar por enlace** lee la página de la oferta. Desde 1.6.16, si la página publica la oferta con datos estructurados (schema.org `JobPosting`), usa esos datos: empresa, lugar y descripción completa.

## CHUMI-IT
| Paso | Detalle |
|---|---|
| Permiso | Su `robots.txt` permite leer `/trabajos` (bloquea solo bots de entrenamiento de IA y zonas privadas). |
| Lista | `/trabajos?page=1…` hasta una página vacía o repetida (máx. 15). Cada tarjeta trae cargo, empresa, lugar y modalidad. |
| Detalle | Cada oferta (`/trabajos/<slug>`) trae `JobPosting`: empresa, lugar, fecha de publicación, cierre (si hay) y descripción completa. |
| Pausas | 1 segundo entre páginas y entre ofertas. Una vez al día (~120 ofertas, ~3 minutos). |
| Filtro | Solo ofertas en Chile o remotas (el sitio también publica presenciales en México). |
| Limpieza | Se quita el código interno al inicio del cargo ("ROD1101 - …"). Descripción hasta 2.500 caracteres (otras fuentes: 500). |
| Si falla | Una oferta sin detalle queda con lo que mostró la lista; si el sitio no responde, el índice sigue sin CHUMI-IT y el correo lo marca con "⚠ sin ofertas hoy". |

El buscador del sitio no filtra en el servidor (devuelve lo mismo con cualquier palabra), por eso no se consulta en vivo en cada búsqueda.

## Entradas y salidas
| Pieza | Entrada | Salida |
|---|---|---|
| `scrapers/jsonld.py` · `job_from_jsonld(html)` | HTML de una página | `{title, company, location, description, posted_at, deadline, modality, is_remote, url}` o `None`. Acepta objeto, lista o `@graph`; ignora bloques dañados. |
| `scrapers/chumi_it.py` · `parse_listing(html)` | HTML de una página de la lista | Tarjetas `{url, title, company, location, modality}`. |
| `scrapers/chumi_it.py` · `ChumiITScraper.crawl()` | — | `List[JobPosting]` con `source="chumiit"`. |

## Pruebas que la cubren
`backend/tests/test_chumi_it.py` (datos ficticios, sin red): lectura estructurada, lista, recorrido de páginas, tope de páginas, filtro Chile/remoto, sitio caído, importar por enlace con y sin datos estructurados, índice con CHUMI-IT.

## Historial
- 1.6.16: CHUMI-IT en el índice; importar por enlace usa datos estructurados.
