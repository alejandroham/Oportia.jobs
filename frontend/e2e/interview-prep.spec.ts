/** 1.6.19: "Preparar entrevista" abre a Opi entrevistando para ESA oferta; al abrir la app no se repiten llamadas. */
import { test, expect, type Page } from '@playwright/test';

const SETTINGS = { provider: 'gemini', has_active_key: true, has_own_key: false, active_model_name: 'gemini', status_label: 'IA', status_color: 'green',
  has_gemini_key: false, has_openai_key: false, has_claude_key: false, shared_ai: { available: true, remaining: 50, daily_limit: 50, state: 'ok', retry_after: 0 } };
const PROFILE = { name: 'Paula Prueba', headline: 'TENS', primary_profession: 'TENS', technical_skills: ['Curaciones'], soft_skills: [], languages: {}, education: [],
  certifications: [], keywords: [],
  experiences: [{ id: 'e1', role: 'TENS Urgencia', company: 'Hospital Ficticio', start_date: '2021', is_remote: false, description: 'Urgencia', technologies: [], bullet_achievements: [] }] };
const JOB = { id: 'ent1', title: 'TENS de Pabellón', company: 'Clínica Sur', location: 'Temuco', is_remote: false, description: 'Turnos 4x4 en pabellón.',
  salary_range: '$750.000 líquidos', source: 'pegada', tags: [], status: 'interview_scheduled', tracked_at: '2026-12-01T10:00:00Z', tailored_cv_markdown: '# CV' };

type Sent = { message: string; mode?: string; job?: { id: string; title: string; salary_range?: string }; jobs?: Array<{ id: string; description?: string }> };

async function setup(page: Page, profile: object = PROFILE) {
  const sent: Sent[] = [];
  const calls = { settings: 0, legacy: 0 };
  await page.route('**/api/**', async (r) => {
    const url = r.request().url();
    if (url.includes('/api/settings')) { calls.settings++; return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(SETTINGS) }); }
    if (url.includes('/legacy-export')) { calls.legacy++; return r.fulfill({ status: 200, contentType: 'application/json', body: '{"found":false}' }); }
    if (url.includes('/api/memory/chat')) {
      const body = r.request().postDataJSON();
      sent.push(body);
      const ending = /^Terminar/.test(body.message);
      return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
        reply: ending ? 'Buen trabajo. Practica tu rango de renta.' : 'Partamos 🎤 Primera pregunta para Paula.',
        has_new_story: false, new_insights: [], new_deal_breakers: [], quick_replies: ['Terminar entrevista', 'Otra pregunta'],
        preferences: {}, mode: ending ? 'chat' : 'entrevista' }) });
    }
    return r.fulfill({ status: 200, contentType: 'application/json', body: r.request().method() === 'GET' ? '[]' : '{}' });
  });
  await page.goto('/conoce-oportia');
  await page.evaluate(async ({ p, j }) => {
    localStorage.setItem('nexusjob_onboarding_completed', 'true');
    localStorage.setItem('oportia_shared_ai_consent', '2026-11-18');
    await new Promise<void>((res) => { const q = indexedDB.open('NexusJob_SovereignDB', 1); q.onupgradeneeded = () => q.result.createObjectStore('client_session');
      q.onsuccess = () => { const tx = q.result.transaction('client_session', 'readwrite'); const s = tx.objectStore('client_session');
        s.put(p, 'profile'); s.put([j], 'jobs'); s.put({ target_roles: ['TENS'] }, 'preferences'); s.put(true, 'onboarding_completed'); tx.oncomplete = () => res(); }; });
  }, { p: profile, j: JOB });
  return { sent, calls };
}

test('desde Inicio: abre la postulación en Entrevista y Opi parte entrevistando para esa oferta', async ({ page }) => {
  const { sent, calls } = await setup(page);
  calls.settings = 0;
  calls.legacy = 0;
  await page.goto('/');
  await page.getByRole('button', { name: 'Preparar entrevista' }).first().click();

  await expect(page.getByText('Primera pregunta para Paula.')).toBeVisible();
  expect(sent[0].message).toContain('TENS de Pabellón');
  expect(sent[0].mode).toBe('entrevista');
  expect(sent[0].job).toMatchObject({ id: 'ent1', title: 'TENS de Pabellón', salary_range: '$750.000 líquidos' });
  // 1.6.20 (H-3): Opi también recibe tus ofertas guardadas, sin la descripción.
  expect(sent[0].jobs?.map((j) => j.id)).toEqual(['ent1']);
  expect(sent[0].jobs?.[0].description).toBeUndefined();
  await expect(page.getByRole('status').filter({ hasText: 'TENS de Pabellón en Clínica Sur' })).toBeVisible();

  // La oferta viaja en cada respuesta mientras dure la entrevista, y deja de enviarse al terminarla.
  const box = page.getByLabel('Mensaje para el copiloto Opi');
  await box.fill('Soy TENS hace 4 años en urgencias');
  await box.press('Enter');
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1].job?.id).toBe('ent1');
  await page.getByRole('status').getByRole('button', { name: 'Terminar entrevista' }).click();
  await expect(page.getByText('Practica tu rango de renta.')).toBeVisible();
  await box.fill('gracias');
  await box.press('Enter');
  await expect.poll(() => sent.length).toBe(4);
  expect(sent[3].job).toBeUndefined();

  // Detrás del chat quedó la pestaña Entrevista de esa postulación, con la guía y la renta de la oferta.
  await page.getByLabel('Cerrar chat de Opi').click();
  await expect(page).toHaveURL(/\/postulaciones/);
  await page.getByText('Pretensiones de renta (Chile)').click();
  await expect(page.getByText('Esta oferta publica: $750.000 líquidos')).toBeVisible();

  // Al abrir la app: una sola consulta de la IA gratuita (antes 2–3).
  expect(calls.settings).toBe(1);
});

test('en la postulación: "Preparar entrevista" y "Practicar con Opi" abren el chat con la oferta', async ({ page }) => {
  const { sent } = await setup(page);
  await page.goto('/postulaciones');
  await page.getByText('TENS de Pabellón').first().click();
  await page.getByRole('region', { name: 'Próximo paso' }).getByRole('button', { name: 'Preparar entrevista' }).click();
  await expect(page.getByText('Primera pregunta para Paula.')).toBeVisible();
  expect(sent[0].job?.title).toBe('TENS de Pabellón');
  await page.getByLabel('Cerrar chat de Opi').click();
  await page.getByRole('button', { name: 'Practicar con Opi' }).click();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1]).toMatchObject({ mode: 'entrevista', job: { id: 'ent1' } });
});

test('la migración de datos antiguos se consulta una sola vez por navegador', async ({ page }) => {
  // La primera visita (la de setup) ya consultó; las siguientes no vuelven a preguntar.
  const { calls } = await setup(page, { ...PROFILE, name: '' });
  await expect.poll(() => calls.legacy).toBe(1);
  await page.goto('/');
  await page.reload();
  await expect(page.getByRole('navigation', { name: 'Navegación principal' })).toBeVisible();
  await page.waitForTimeout(500);
  expect(calls.legacy).toBe(1);
});
