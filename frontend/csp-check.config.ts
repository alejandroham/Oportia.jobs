/**
 * 1.6.18 (H-6): sirve el build con la CSP de vercel.json en modo estricto y anota cada violación en CSP_LOG.
 * Uso (ver docs/especificaciones/SEGURIDAD.md):
 *   npm run build && CSP_LOG=/tmp/csp.log npx vite preview --config csp-check.config.ts --strictPort
 *   ./node_modules/.bin/playwright test        # en otra terminal; luego revisar /tmp/csp.log
 * Las pruebas de accesibilidad (axe) fallan aquí: inyectan su script en línea. No es un problema de la app.
 */
import { defineConfig, mergeConfig } from 'vite'
import fs from 'node:fs'
import base from './vite.config'

const vercel = JSON.parse(fs.readFileSync('../vercel.json', 'utf8'))
const headers = vercel.routes[0].headers
const csp: string = headers['Content-Security-Policy'] ?? headers['Content-Security-Policy-Report-Only']
const LOG = process.env.CSP_LOG || 'csp-violations.log'

export default mergeConfig(base, defineConfig({
  preview: { port: 3000, headers: { 'Content-Security-Policy': `${csp}; report-uri /__csp` } },
  plugins: [{
    name: 'csp-collector',
    configurePreviewServer(server) {
      server.middlewares.use('/__csp', (req, res) => {
        let body = ''
        req.on('data', (c) => (body += c))
        req.on('end', () => { fs.appendFileSync(LOG, body + '\n'); res.statusCode = 204; res.end() })
      })
    },
  }],
}))
