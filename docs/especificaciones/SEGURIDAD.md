# Seguridad: dependencias y política del navegador (CSP)

## Dependencias (H-13, resuelto en 1.6.18)
GitHub (Dependabot) avisaba 2 vulnerabilidades en main. `npm audit` daba 0 en `frontend` y `admin`; las alertas venían de los **mínimos de versión de Python**, que permitían versiones con fallas conocidas (consultado en la base pública OSV).

| Paquete | Mínimo antes | Mínimo ahora | Motivo |
|---|---|---|---|
| `pypdf` | 5.1.0 | 6.21.4 | Lectura de PDF (CV): fallas de PDFs maliciosos que bloquean o agotan memoria. |
| `python-multipart` | 0.0.9 | 0.0.31 | Subida de archivos: fallas de denegación de servicio. |
| `python-dotenv` | 1.0.1 | 1.2.2 | Falla moderada. |
| `pytest` | 8.4.2 | 9.0.3 | Solo pruebas; falla moderada. |

Vercel y CI ya instalaban versiones nuevas (los rangos son `>=`), así que en producción no cambia el comportamiento; el cambio evita que una instalación quede en una versión vulnerable.

**Cómo revisar de nuevo:** GitHub → Security → Dependabot, o consultar cada mínimo de `requirements.txt` en https://osv.dev.

## Política de seguridad del navegador (CSP, H-6, activada en 1.6.18)
La política está en `vercel.json` (encabezado `Content-Security-Policy`). Desde 1.6.18 el navegador **bloquea** lo que no cumple; antes solo lo reportaba.

| Regla | Qué permite |
|---|---|
| `script-src 'self'` | Solo los scripts de Oportia (nada en línea ni de terceros). |
| `style-src 'self' 'unsafe-inline' fonts.googleapis.com` | Estilos de la app y de Google Fonts. |
| `font-src 'self' fonts.gstatic.com data:` | Fuentes. |
| `connect-src 'self'` | La app solo habla con su propia API. |
| `frame-src 'self' blob:` | Vista de impresión del CV y la carta. |
| `frame-ancestors 'none'` | Nadie puede mostrar Oportia dentro de otra página. |

**Cómo se comprobó:** el build servido con la política en modo estricto y las 52 pruebas de punta a punta (`frontend/csp-check.config.ts`):
- La app no produjo ninguna violación. La impresión real del CV conserva la tipografía.
- Las 13 pruebas de accesibilidad (axe) fallan solo en esta comprobación porque inyectan su script en línea: es la herramienta de prueba, no la app.

```bash
cd frontend && npm run build && CSP_LOG=/tmp/csp.log npx vite preview --config csp-check.config.ts --strictPort
```
En otra terminal: `cd frontend && ./node_modules/.bin/playwright test`, y revisar `/tmp/csp.log` (vacío = sin violaciones).

**Antes de agregar un servicio externo** (analítica, otro tipo de letra, otra API llamada desde el navegador) hay que sumarlo a la política y repetir la comprobación; si no, el navegador lo bloqueará.

## Historial
- 1.6.18: mínimos de Python actualizados (H-13) y CSP activada (H-6).
