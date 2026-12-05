# Análisis: Playwright para ofertas y postular desde Oportia (1.6.16)

Estado: **análisis, sin código**. Decisión pendiente para 1.7.x.

## 1. Playwright para leer ofertas
Playwright abre un navegador real. Solo aporta en sitios que **necesitan JavaScript** para mostrar las ofertas.

| Pregunta | Respuesta |
|---|---|
| ¿Lo necesita CHUMI-IT? | No. Publica la lista en HTML y cada oferta con datos estructurados. |
| ¿Dónde podría correr? | En el índice diario (GitHub Actions). **No** en Vercel: el navegador no cabe en una función y tarda demasiado. |
| Costo | +1–2 minutos y ~300 MB por ejecución diaria; más fallas por cambios de diseño de los sitios. |
| Límites | No sirve para portales que prohíben la lectura automática (LinkedIn, Computrabajo, Laborum): sigue prohibido aunque se use un navegador. |

**Recomendación:** usarlo solo si aparece una fuente valiosa que lo exija, por fuente y en el índice diario. Hoy ninguna lo necesita.

Uso que sí recomiendo hoy: Playwright ya está en el proyecto para **pruebas** de la app (e2e). Se puede usar también para revisar que el correo diario se vea bien (como se hizo en 1.6.16).

## 2. Postular desde Oportia
| Opción | Qué implica | Riesgo |
|---|---|---|
| A. Robot en el servidor que llena formularios | Tu usuario y contraseña de cada portal y tu CV pasan por el servidor. | Alto: rompe la privacidad actual (tus datos viven en tu navegador), choca con CAPTCHAs y condiciones de uso; LinkedIn bloquea cuentas. |
| B. Postular por correo (ya existe, 1.6.15) | Correo armado + abrir en tu programa de correo. | Bajo. Solo sirve si la oferta publica un correo. |
| C. Extensión de Chrome que llena el formulario en tu navegador | Tú abres la oferta; la extensión propone los datos y tú apruebas y envías. | Medio: hay que mantener una extensión y adaptarla a cada formulario. Tus datos no salen de tu equipo. |
| D. API oficial de postulación | Algunos portales (Greenhouse, Lever) tienen API para que **la empresa** reciba postulaciones; requieren clave de la empresa. | No disponible para Oportia como tercero. |

**Recomendación:** no hacer A. Mantener B y, si se quiere ir más allá, evaluar C en 1.7.x como prototipo para 1–2 portales (por ejemplo Empleos Públicos), siempre con tu aprobación antes de enviar.
