import { describe, it, expect } from 'vitest';
import { opiJobs, MAX_OPI_JOBS } from './opiJobs';
import type { JobPosting } from '../types';

const job = (id: string, extra: Partial<JobPosting> = {}) =>
  ({ id, title: `Cargo ${id}`, company: 'E', location: 'Santiago', is_remote: false, description: 'larga '.repeat(500), status: 'discovered', ...extra }) as JobPosting;

describe('Ofertas que ve Opi (1.6.20, H-3)', () => {
  it('envía solo lo necesario, sin descripción ni documentos', () => {
    const [j] = opiJobs([job('a', { fit_score: 80, tailored_cv_markdown: '# CV' })]);
    expect(j).toEqual({ id: 'a', title: 'Cargo a', company: 'E', location: 'Santiago', is_remote: false, fit_score: 80, status: 'discovered' });
  });

  it('primero las postulaciones, luego las de más compatibilidad; con tope', () => {
    const list = [job('baja', { fit_score: 10 }), job('alta', { fit_score: 95 }), job('postulada', { status: 'applied', fit_score: 5 })];
    expect(opiJobs(list).map((j) => j.id)).toEqual(['postulada', 'alta', 'baja']);
    const many = Array.from({ length: 100 }, (_, i) => job(String(i)));
    expect(opiJobs(many)).toHaveLength(MAX_OPI_JOBS);
  });

  it('descarta ofertas descartadas por la persona', () => {
    expect(opiJobs([job('x', { status: 'eval_discarded' }), job('y')]).map((j) => j.id)).toEqual(['y']);
  });
});
