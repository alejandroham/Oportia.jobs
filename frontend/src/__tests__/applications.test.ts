/** 1.6.15: Mis postulaciones — orden, próximo paso y correo para postular. */
import { describe, it, expect } from 'vitest';
import { sortByRecentlyAdded, nextStep, buildApplicationEmail } from '../utils/applications';
import type { JobPosting, CandidateProfile } from '../types';

const job = (over: Partial<JobPosting>): JobPosting =>
  ({ id: 'j', title: 'TENS Urgencia', company: 'Clínica X', location: 'Valparaíso', is_remote: false, description: '', source: 't', tags: [], status: 'applied_no_response', ...over } as JobPosting);

describe('sortByRecentlyAdded', () => {
  it('lo último que agregaste queda arriba (importada, pegada o guardada)', () => {
    const out = sortByRecentlyAdded([
      job({ id: 'vieja', tracked_at: '2026-11-01T10:00:00Z' }),
      job({ id: 'nueva', tracked_at: '2026-12-04T09:00:00Z' }),
      job({ id: 'media', tracked_at: '2026-11-20T10:00:00Z' })
    ]);
    expect(out.map((j) => j.id)).toEqual(['nueva', 'media', 'vieja']);
  });
  it('sin fecha de seguimiento usa la de descubrimiento y no cambia el arreglo original', () => {
    const input = [job({ id: 'a', discovered_at: '2026-11-02' }), job({ id: 'b', tracked_at: '2026-11-03T00:00:00Z' }), job({ id: 'c' })];
    expect(sortByRecentlyAdded(input).map((j) => j.id)).toEqual(['b', 'a', 'c']);
    expect(input.map((j) => j.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('nextStep', () => {
  it('sin documentos: generar CV y carta', () => {
    expect(nextStep(job({}), false)).toMatchObject({ step: 1, action: 'adapt' });
  });
  it('con documentos y sin enviar: enviar la postulación', () => {
    expect(nextStep(job({ status: 'ready_to_send' }), true)).toMatchObject({ step: 2, action: 'send' });
    expect(nextStep(job({ status: 'applied_no_response' }), true)).toMatchObject({ step: 2, action: 'send' });
  });
  it('enviada: seguimiento y preparar la entrevista', () => {
    expect(nextStep(job({ status: 'applied' }), true)).toMatchObject({ step: 3, action: 'interview' });
    expect(nextStep(job({ status: 'interview_scheduled' }), true)).toMatchObject({ step: 3, action: 'interview' });
  });
  it('cerrada u oferta: sin acción pendiente', () => {
    expect(nextStep(job({ status: 'offer' }), true).action).toBe('none');
    expect(nextStep(job({ status: 'rejected' }), false).action).toBe('none');
  });
});

describe('buildApplicationEmail', () => {
  const profile = { name: 'Paula Rojas', email: 'paula@example.com', phone: '+56 9 1111 2222', headline: 'TENS' } as CandidateProfile;
  it('arma asunto y cuerpo con el cargo, la empresa y tus datos', () => {
    const e = buildApplicationEmail(job({ contact_email: 'rrhh@clinicax.cl' }), profile);
    expect(e.to).toBe('rrhh@clinicax.cl');
    expect(e.subject).toBe('Postulación: TENS Urgencia – Paula Rojas');
    expect(e.body).toContain('TENS Urgencia');
    expect(e.body).toContain('Clínica X');
    expect(e.body).toContain('Adjunto mi CV');
    expect(e.body).toContain('+56 9 1111 2222');
    expect(e.mailto).toMatch(/^mailto:rrhh@clinicax\.cl\?subject=Postulaci%C3%B3n/);
  });
  it('respeta lo que la persona ya editó', () => {
    const e = buildApplicationEmail(job({ email_subject: 'Mi asunto', email_body: 'Mi texto' }), profile);
    expect([e.subject, e.body, e.to]).toEqual(['Mi asunto', 'Mi texto', '']);
    expect(e.mailto.startsWith('mailto:?subject=Mi%20asunto')).toBe(true);
  });
});

describe('addedLabel', () => {
  // Fechas locales: el resultado no depende de la zona horaria de la máquina (CI corre en UTC).
  const now = new Date(2026, 11, 4, 15, 0);
  const local = (month: number, day: number, hour: number) => new Date(2026, month - 1, day, hour).toISOString();
  it('dice cuándo la agregaste, en palabras simples', async () => {
    const { addedLabel } = await import('../utils/applications');
    expect(addedLabel(local(12, 4, 9), now)).toBe('Agregada hoy');
    expect(addedLabel(local(12, 3, 22), now)).toBe('Agregada ayer');
    expect(addedLabel(local(11, 30, 10), now)).toBe('Agregada hace 4 días');
    expect(addedLabel(undefined, now)).toBe('');
  });
});
