/** 1.6.14: Opi entrevista y ayuda a mejorar el CV; la app recuerda el modo y deja terminarlo. */
import { test, expect } from '@playwright/test';

const SETTINGS = { provider: 'gemini', has_active_key: true, has_own_key: false, active_model_name: 'gemini', status_label: 'IA', status_color: 'green',
  has_gemini_key: false, has_openai_key: false, has_claude_key: false, shared_ai: { available: true, remaining: 50, daily_limit: 50, state: 'ok', retry_after: 0 } };
const PROFILE = { name: 'Paula Prueba', headline: 'TENS', technical_skills: ['Signos vitales'], soft_skills: [], languages: {}, education: [], certifications: [],
  experiences: [{ id: 'e1', role: 'TENS Urgencia', company: 'Hospital Ficticio', start_date: '2021', is_remote: false, description: '', technologies: [], bullet_achievements: [] }] };

test('entrevista: envía el modo, muestra el aviso y se termina con un toque', async ({ page }) => {
  const sent: Array<{ message: string; mode?: string; profile?: { experiences: unknown[] } }> = [];
  await page.route('**/api/**', async (r) => {
    const url = r.request().url();
    if (url.includes('/api/settings')) return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(SETTINGS) });
    if (url.includes('/api/memory/chat')) {
      const body = r.request().postDataJSON();
      sent.push(body);
      const ending = /^Terminar/.test(body.message);
      return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
        reply: ending ? '¡Buena práctica, Paula! Lo hiciste bien.' : 'Partamos 🎤 ¿Por qué quieres trabajar en urgencias?',
        has_new_story: false, new_insights: [], new_deal_breakers: [], quick_replies: ending ? ['Mejorar mi CV'] : ['Terminar entrevista'],
        preferences: {}, mode: ending ? 'chat' : 'entrevista' }) });
    }
    if (url.includes('/legacy-export')) return r.fulfill({ status: 200, contentType: 'application/json', body: '{"found":false}' });
    return r.fulfill({ status: 200, contentType: 'application/json', body: r.request().method() === 'GET' ? '[]' : '{}' });
  });
  await page.goto('/conoce-oportia');
  await page.evaluate(async (p) => {
    localStorage.setItem('nexusjob_onboarding_completed', 'true');
    localStorage.setItem('oportia_shared_ai_consent', '2026-11-18'); // AI_NOTICE_VERSION
    await new Promise<void>((res) => { const q = indexedDB.open('NexusJob_SovereignDB', 1); q.onupgradeneeded = () => q.result.createObjectStore('client_session');
      q.onsuccess = () => { const tx = q.result.transaction('client_session', 'readwrite'); tx.objectStore('client_session').put(p, 'profile'); tx.objectStore('client_session').put(true, 'onboarding_completed'); tx.oncomplete = () => res(); }; });
  }, PROFILE);
  await page.goto('/');
  await page.getByText('Opi Copiloto').first().click();

  await page.getByRole('button', { name: /Entrevístame para un cargo/ }).click();
  await expect(page.getByText('¿Por qué quieres trabajar en urgencias?')).toBeVisible();
  expect(sent[0].mode).toBe('chat');
  expect(sent[0].profile?.experiences).toHaveLength(1); // Opi recibe la experiencia

  const banner = page.getByRole('status').filter({ hasText: 'Simulación de entrevista' });
  await expect(banner).toBeVisible();

  // La respuesta de la persona viaja en modo entrevista.
  await page.getByLabel('Mensaje para el copiloto Opi').fill('Porque me gusta la acción y ayudar rápido');
  await page.getByLabel('Mensaje para el copiloto Opi').press('Enter');
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1].mode).toBe('entrevista');

  await banner.getByRole('button', { name: 'Terminar entrevista' }).click();
  await expect(page.getByText('¡Buena práctica, Paula!')).toBeVisible();
  expect(sent[2]).toMatchObject({ message: 'Terminar entrevista', mode: 'entrevista' });
  await expect(banner).toBeHidden();
});
