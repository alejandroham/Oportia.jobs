import { describe, it, expect } from 'vitest';
import { INTERVIEW_GUIDE, salaryNote } from './interviewGuide';

const all = INTERVIEW_GUIDE.map((s) => [s.title, ...s.items.map((i) => `${i.title} ${i.text}`)].join(' ')).join(' ').toLowerCase();

describe('Guía de entrevista (1.6.19)', () => {
  it('cubre lo que pidió la persona: respuestas modelo, renta, gancho, logística y alertas', () => {
    for (const topic of ['háblame de ti', 'presente', 'pretensiones', 'líquido', 'gancho', '30 días', 'star',
      'seguimiento', '24 horas', 'presencial', 'online', 'gratificación', 'plazo fijo', 'reclutador', 'jefatura', 'vestimenta']) {
      expect(all, topic).toContain(topic);
    }
  });

  it('cada sección tiene id único y contenido', () => {
    const ids = INTERVIEW_GUIDE.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    INTERVIEW_GUIDE.forEach((s) => expect(s.items.length).toBeGreaterThan(0));
  });

  it('usa la renta publicada en la oferta cuando existe', () => {
    expect(salaryNote('$900.000 líquidos')).toContain('$900.000 líquidos');
    expect(salaryNote(undefined)).toMatch(/no publica renta/i);
    expect(salaryNote('  ')).toMatch(/no publica renta/i);
  });
});
