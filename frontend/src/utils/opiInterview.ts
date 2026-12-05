import type { JobPosting, OpiMode } from '../types';

/**
 * 1.6.19: "Preparar entrevista" abre a Opi como entrevistador de ESA oferta.
 * Cualquier pantalla llama a openOpiInterview(job); App escucha el evento, abre el chat y se lo pasa a Opi.
 */
export const OPI_INTERVIEW_EVENT = 'oportia:opi-interview';
export const MAX_INTERVIEW_DESCRIPTION = 2500;

export type InterviewJob = Pick<JobPosting, 'id' | 'title' | 'company' | 'location' | 'description' | 'salary_range' | 'modality' | 'contract_type'>;

/** Solo lo que Opi necesita para entrevistar (no el CV adaptado, ni notas, ni enlaces). */
export function interviewJob(job: JobPosting): InterviewJob {
  return {
    id: job.id,
    title: job.title,
    company: job.company,
    location: job.location,
    modality: job.modality,
    salary_range: job.salary_range,
    contract_type: job.contract_type,
    description: (job.description || '').slice(0, MAX_INTERVIEW_DESCRIPTION)
  };
}

export function interviewStartMessage(job: InterviewJob): string {
  return `Entrevístame para el cargo de ${job.title} en ${job.company}: empieza con las preguntas clave y enséñame a responder (incluye pretensiones de renta).`;
}

export function openOpiInterview(job: JobPosting): void {
  window.dispatchEvent(new CustomEvent<InterviewJob>(OPI_INTERVIEW_EVENT, { detail: interviewJob(job) }));
}

/** Opi respondió fuera del modo entrevista: la persona la terminó y la oferta deja de enviarse. */
export function interviewEnded(mode: OpiMode | undefined): boolean {
  return Boolean(mode) && mode !== 'entrevista';
}
