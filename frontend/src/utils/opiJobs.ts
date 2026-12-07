import type { JobPosting } from '../types';

/**
 * 1.6.20 (H-3): ofertas que Opi ve cuando le preguntas por vacantes. Antes las buscaba en la base del
 * servidor, que en producción (sin estado) siempre está vacía. Se envía lo mínimo: sin descripción,
 * documentos ni notas. El servidor elige las 8 más relacionadas con la pregunta.
 */
export const MAX_OPI_JOBS = 40;

export type OpiJob = Pick<JobPosting, 'id' | 'title' | 'company' | 'location' | 'is_remote' | 'fit_score' | 'status'>;

const CLOSED = new Set<JobPosting['status']>(['eval_discarded', 'rejected', 'archived']);

export function opiJobs(jobs: JobPosting[]): OpiJob[] {
  const tracked = (j: JobPosting) => (j.status === 'discovered' ? 0 : 1);
  return jobs
    .filter((j) => j.title && !CLOSED.has(j.status))
    .sort((a, b) => tracked(b) - tracked(a) || (b.fit_score ?? -1) - (a.fit_score ?? -1))
    .slice(0, MAX_OPI_JOBS)
    .map(({ id, title, company, location, is_remote, fit_score, status }) => ({ id, title, company, location, is_remote, fit_score, status }));
}
