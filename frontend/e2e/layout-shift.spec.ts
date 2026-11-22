/** 1.6.13 (QA-031): sin desplazamientos de la página al cargar (CLS < 0,1). Antes Ajustes llegaba a 0,75 en celular. */
import { test, expect, type Page } from '@playwright/test';

const SETTINGS = {
  provider: 'gemini', has_active_key: false, active_model_name: 'gemini-3.6-flash', status_label: '', status_color: 'yellow',
  has_gemini_key: false, has_openai_key: false, has_claude_key: false, gemini_model: 'gemini-3.6-flash', openai_model: 'gpt-6.2-sol',
  claude_model: 'claude-sonnet-5-5', shared_ai: { available: true, provider: 'gemini', daily_limit: 15, remaining: 15, state: 'ok', retry_after: 0 }
};
const PROFILE = { name: 'Paula Prueba', headline: 'TENS', technical_skills: ['Signos vitales'], soft_skills: [], languages: {}, education: [], certifications: [],
  experiences: [{ id: 'e1', role: 'TENS', company: 'Hospital Ficticio', start_date: '2023', end_date: 'Actual', is_remote: false, description: '', technologies: [], bullet_achievements: [] }] };

async function setup(page: Page, withCv: boolean) {
  await page.addInitScript(() => {
    (window as any).__cls = 0;
    new PerformanceObserver((l) => { for (const e of l.getEntries() as any[]) if (!e.hadRecentInput) (window as any).__cls += e.value; })
      .observe({ type: 'layout-shift', buffered: true });
  });
  await page.route('**/api/**', async (r) => {
    const url = r.request().url();
    // La respuesta de Ajustes tarda como en producción (~0,5 s): es lo que antes hacía saltar la página.
    if (url.includes('/api/settings')) { await new Promise((ok) => setTimeout(ok, 500)); return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(SETTINGS) }); }
    if (url.includes('/legacy-export')) return r.fulfill({ status: 200, contentType: 'application/json', body: '{"found":false}' });
    return r.fulfill({ status: 200, contentType: 'application/json', body: r.request().method() === 'GET' ? '[]' : '{}' });
  });
  if (withCv) {
    await page.goto('/conoce-oportia');
    await page.evaluate(async (p) => {
      localStorage.setItem('nexusjob_onboarding_completed', 'true');
      await new Promise<void>((res) => { const q = indexedDB.open('NexusJob_SovereignDB', 1); q.onupgradeneeded = () => q.result.createObjectStore('client_session');
        q.onsuccess = () => { const tx = q.result.transaction('client_session', 'readwrite'); tx.objectStore('client_session').put(p, 'profile'); tx.objectStore('client_session').put(true, 'onboarding_completed'); tx.oncomplete = () => res(); }; });
    }, PROFILE);
  }
}

for (const [label, viewport] of [['celular', { width: 375, height: 812 }], ['escritorio', { width: 1366, height: 800 }]] as const) {
  for (const withCv of [false, true]) {
    test(`CLS < 0,1 en ${label} ${withCv ? 'con' : 'sin'} CV`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await setup(page, withCv);
      for (const route of ['/', '/empleos', '/postulaciones', '/aprender', '/perfil', '/ajustes']) {
        await page.goto(route);
        await page.waitForLoadState('networkidle');
        await page.waitForTimeout(1200);
        const cls = await page.evaluate(() => (window as any).__cls as number);
        expect(cls, `${route}`).toBeLessThan(0.1);
      }
    });
  }
}
