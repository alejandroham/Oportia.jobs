/** 1.6.15: lo que importas va directo a Mis postulaciones (primero), con "Próximo paso" y correo para postular. */
import { test, expect } from '@playwright/test';

const PROFILE = { name: 'Paula Prueba', email: 'paula@example.com', phone: '+56 9 1111 2222', headline: 'TENS', primary_profession: 'TENS',
  technical_skills: ['Curaciones'], soft_skills: [], languages: {}, education: [], certifications: [], keywords: [],
  experiences: [{ id: 'e1', role: 'TENS Urgencia', company: 'Hospital Ficticio', start_date: '2021', is_remote: false, description: 'Urgencia', technologies: [], bullet_achievements: [] }] };
const OLD = { id: 'vieja', title: 'Auxiliar de farmacia', company: 'Farmacia Uno', location: 'Santiago', is_remote: false, description: 'x', source: 't', tags: [],
  status: 'applied_no_response', tracked_at: '2026-11-01T10:00:00Z' };
const PASTED = { method: 'ia', note: null, job: { id: 'p1', title: 'TENS de Pabellón', company: 'Clínica Sur', location: 'Temuco', is_remote: false,
  description: 'Pabellón', url: 'https://empresa.cl/oferta/1', contact_email: 'seleccion@clinicasur.cl', source: 'pegada', tags: [], status: 'discovered' } };

test('importar lleva a Mis postulaciones, primera, y guía hasta postular por correo', async ({ page }) => {
  const searches: string[][] = [];
  await page.route('**/api/**', async (r) => {
    const url = r.request().url();
    if (url.includes('/api/jobs/search')) {
      searches.push(r.request().postDataJSON().profile_keywords || []);
      return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ jobs: [], sources_failed: [], total: 0 }) });
    }
    if (url.includes('/api/jobs/from-text')) return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(PASTED) });
    if (url.includes('/legacy-export')) return r.fulfill({ status: 200, contentType: 'application/json', body: '{"found":false}' });
    return r.fulfill({ status: 200, contentType: 'application/json', body: r.request().method() === 'GET' ? '[]' : '{}' });
  });
  await page.goto('/conoce-oportia');
  await page.evaluate(async ({ p, old }) => {
    localStorage.setItem('nexusjob_onboarding_completed', 'true');
    await new Promise<void>((res) => { const q = indexedDB.open('NexusJob_SovereignDB', 1); q.onupgradeneeded = () => q.result.createObjectStore('client_session');
      q.onsuccess = () => { const tx = q.result.transaction('client_session', 'readwrite'); const s = tx.objectStore('client_session');
        s.put(p, 'profile'); s.put([old], 'jobs'); s.put({ target_roles: ['TENS de pabellón'] }, 'preferences'); s.put(true, 'onboarding_completed'); tx.oncomplete = () => res(); }; });
  }, { p: PROFILE, old: OLD });

  // Al entrar, Buscar empleo carga solo ofertas según tu perfil, experiencia y lo que buscas.
  await page.goto('/empleos');
  await expect.poll(() => searches.length).toBe(1);
  expect(searches[0]).toEqual(expect.arrayContaining(['TENS', 'TENS de pabellón', 'TENS Urgencia']));
  // Volver a entrar el mismo día no vuelve a cargar.
  await page.goto('/postulaciones');
  await page.goto('/empleos');
  await page.waitForTimeout(500);
  expect(searches.length).toBe(1);

  // Importar (pegar texto) → directo a Mis postulaciones, primera de la lista y abierta.
  await page.getByRole('button', { name: 'Más opciones' }).click();
  await page.getByText('Importar oferta (pegar texto o enlace)').click();
  await page.getByPlaceholder(/selecciona todo su texto/).fill('TENS de Pabellón\nClínica Sur\nTemuco\nBuscamos TENS para pabellón.');
  await page.getByRole('button', { name: 'Ordenar y guardar' }).click();
  await expect(page).toHaveURL(/\/postulaciones/);
  const cards = page.locator('button', { has: page.locator('h4') });
  await expect(cards.first()).toContainText('TENS de Pabellón');
  await expect(cards.first()).toContainText('Agregada hoy');
  await expect(cards.nth(1)).toContainText('Auxiliar de farmacia');

  // Próximo paso: primero generar documentos.
  const next = page.getByRole('region', { name: 'Próximo paso' });
  await expect(next).toContainText('Genera tu CV y carta para esta oferta');
  await expect(next.getByRole('button', { name: 'Generar CV y carta' })).toBeVisible();

  // Pestaña Correo: listo para enviar a la empresa, editable y guardado.
  await page.getByRole('button', { name: 'Correo', exact: true }).click();
  await expect(page.getByLabel('Para')).toHaveValue('seleccion@clinicasur.cl');
  await expect(page.getByLabel('Asunto')).toHaveValue('Postulación: TENS de Pabellón – Paula Prueba');
  await expect(page.getByLabel('Mensaje')).toHaveValue(/Clínica Sur/);
  const mail = page.getByRole('link', { name: 'Abrir en mi correo' });
  await expect(mail).toHaveAttribute('href', /^mailto:seleccion@clinicasur\.cl\?subject=Postulaci%C3%B3n/);
  await page.getByLabel('Asunto').fill('Postulación TENS Pabellón');
  await page.getByLabel('Mensaje').click();
  // Se guarda en la postulación (IndexedDB) al salir del campo.
  await expect.poll(() => page.evaluate(() => new Promise<string | undefined>((res) => {
    const q = indexedDB.open('NexusJob_SovereignDB', 1);
    q.onsuccess = () => { const g = q.result.transaction('client_session').objectStore('client_session').get('jobs');
      g.onsuccess = () => res((g.result || []).find((j: any) => j.title === 'TENS de Pabellón')?.email_subject); };
  }))).toBe('Postulación TENS Pabellón');
  await page.reload();
  await page.getByRole('button', { name: 'Correo', exact: true }).click();
  await expect(page.getByLabel('Asunto')).toHaveValue('Postulación TENS Pabellón');
});
