import { describe, it, expect, vi, afterEach } from 'vitest';
import { interviewJob, interviewStartMessage, openOpiInterview, OPI_INTERVIEW_EVENT, interviewEnded } from './opiInterview';
import type { JobPosting } from '../types';

const job = {
  id: 'j1', title: 'TENS de Pabellón', company: 'Clínica Ficticia', location: 'Concepción',
  modality: 'Presencial', salary_range: '$750.000 líquidos', contract_type: 'Plazo fijo',
  description: 'Turnos 4x4. '.repeat(400), url: 'https://x.cl', source: 'manual'
} as unknown as JobPosting;

afterEach(() => vi.restoreAllMocks());

describe('Opi entrevistador por oferta (1.6.19)', () => {
  it('envía solo los datos que necesita la entrevista, con la descripción recortada', () => {
    const data = interviewJob(job);
    expect(Object.keys(data).sort()).toEqual(['company', 'contract_type', 'description', 'id', 'location', 'modality', 'salary_range', 'title']);
    expect(data.description.length).toBeLessThanOrEqual(2500);
  });

  it('arranca pidiendo las preguntas clave y que enseñe a responder', () => {
    const text = interviewStartMessage(interviewJob(job));
    expect(text).toContain('TENS de Pabellón');
    expect(text).toContain('Clínica Ficticia');
    expect(text).toMatch(/^Entrevístame/);
    expect(text).toMatch(/enséñame a responder/);
  });

  it('avisa a la app para abrir a Opi con la oferta', () => {
    const seen: unknown[] = [];
    const listener = (e: Event) => seen.push((e as CustomEvent).detail);
    window.addEventListener(OPI_INTERVIEW_EVENT, listener);
    openOpiInterview(job);
    window.removeEventListener(OPI_INTERVIEW_EVENT, listener);
    expect(seen).toEqual([interviewJob(job)]);
  });

  it('la entrevista termina cuando Opi deja el modo entrevista', () => {
    expect(interviewEnded('chat')).toBe(true);
    expect(interviewEnded('mejorar_cv')).toBe(true);
    expect(interviewEnded('entrevista')).toBe(false);
    expect(interviewEnded(undefined)).toBe(false);
  });
});
