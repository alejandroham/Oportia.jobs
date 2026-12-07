# Portal de especificaciones de Oportia

Una ficha por función: qué hace, qué recibe, sus reglas, sus errores y qué pruebas la cubren. Se actualiza en la misma versión que cambia la función.

| Función | Ficha | Última versión |
|---|---|---|
| Opi (copiloto) | [OPI.md](OPI.md) | 1.6.20 |
| Preparar entrevista | [ENTREVISTA.md](ENTREVISTA.md) | 1.6.19 |
| Buscar empleo y Mis postulaciones | [POSTULACIONES.md](POSTULACIONES.md) | 1.6.15 |
| Fuentes de ofertas e importar por enlace | [FUENTES.md](FUENTES.md) | 1.6.16 |
| Correo diario | [CORREO_DIARIO.md](CORREO_DIARIO.md) | 1.6.17 |
| Seguridad (dependencias y CSP) | [SEGURIDAD.md](SEGURIDAD.md) | 1.6.18 |

Otros documentos:
- [Arquitectura](../ARQUITECTURA.md)
- [Revisión antes de 1.7.0](REVISION_PRE_1.7.0.md) (reglas de trabajo y hallazgos abiertos)
- [Análisis: Playwright y postular desde Oportia](ANALISIS_PLAYWRIGHT_Y_POSTULAR.md)
- [Manual de usuario](../MANUAL_DE_USUARIO.md)

## Plantilla de ficha

```
# <Función>
## Qué hace
## Entradas y salidas
## Reglas
## Errores y mensajes
## Límites
## Pruebas que la cubren
## Historial
```

## Glosario

| Término | Significado |
|---|---|
| Opi | El copiloto de Oportia (mascota y chat). |
| IA gratuita | La IA de Oportia con la clave del servidor; tiene cupo diario. |
| Clave propia | Clave de Gemini, OpenAI o Claude de la persona; sin cupo de Oportia. |
| Logro STAR | Logro descrito como Situación, Tarea, Acción y Resultado. En la app: "Mis logros". |
| Modo de Opi | `chat` (conversación), `entrevista` (simulación) o `mejorar_cv` (preguntas para completar el CV). |
| Índice diario | Archivo con las ofertas del día, armado por GitHub Actions. |
| Próximo paso | Tarjeta de cada postulación con la etapa (Documentos · Enviar · Seguimiento) y el botón de lo que toca hacer. |
| Datos estructurados | Bloque `JobPosting` (schema.org) que muchos sitios publican con los datos de la oferta. |
| CSP | Política de seguridad del navegador: qué scripts, estilos y conexiones acepta la página. |
| Sin estado | La API no guarda datos de la persona entre peticiones. |
