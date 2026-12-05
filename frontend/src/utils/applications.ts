import type { CandidateProfile, JobPosting } from '../types';

/** 1.6.15: lo último que agregaste (importada, pegada, guardada) queda arriba en Mis postulaciones. */
export function sortByRecentlyAdded(jobs: JobPosting[]): JobPosting[] {
  const when = (j: JobPosting) => j.tracked_at || j.discovered_at || '';
  return [...jobs].sort((a, b) => when(b).localeCompare(when(a)));
}

export type NextAction = 'adapt' | 'send' | 'interview' | 'none';
export interface NextStep {
  step: 1 | 2 | 3 | 4;
  action: NextAction;
  title: string;
  hint: string;
}

const SENT = new Set(['applied', 'pending_send', 'contact_received', 'interview_scheduled', 'interview_done', 'final_stage', 'in_evaluation', 'interviewing', 'responded']);
const CLOSED = new Set(['offer', 'rejected', 'archived', 'eval_discarded']);

/** Qué conviene hacer ahora con esta postulación (1 Documentos · 2 Enviar · 3 Seguimiento · 4 Cerrada). */
export function nextStep(job: Pick<JobPosting, 'status'>, hasDocs: boolean): NextStep {
  if (CLOSED.has(job.status)) {
    return { step: 4, action: 'none', title: job.status === 'offer' ? '¡Recibiste una oferta!' : 'Proceso cerrado', hint: 'Queda en tu historial para aprender de él.' };
  }
  if (SENT.has(job.status)) {
    return { step: 3, action: 'interview', title: 'Prepara la entrevista', hint: 'Practica con preguntas del cargo y anota cada contacto en el historial.' };
  }
  if (!hasDocs) {
    return { step: 1, action: 'adapt', title: 'Genera tu CV y carta para esta oferta', hint: 'Opi elige tus experiencias más relevantes, sin inventar nada.' };
  }
  return { step: 2, action: 'send', title: 'Envía tu postulación', hint: 'Usa el enlace de la oferta o el correo listo, y luego márcala como enviada.' };
}

export interface ApplicationEmail {
  to: string;
  subject: string;
  body: string;
  mailto: string;
}

/** Correo para postular. Si la persona lo editó, se respeta lo suyo (job.email_subject / email_body). */
export function buildApplicationEmail(job: JobPosting, profile: Pick<CandidateProfile, 'name' | 'email' | 'phone' | 'headline'> | null): ApplicationEmail {
  const name = profile?.name?.trim() || '';
  const to = (job.contact_email || '').trim();
  const subject = job.email_subject?.trim() || `Postulación: ${job.title}${name ? ` – ${name}` : ''}`;
  const contact = [profile?.phone, profile?.email].filter(Boolean).join(' · ');
  const body =
    job.email_body?.trim() ||
    [
      'Estimado equipo de selección:',
      '',
      `Les escribo para postular al cargo de ${job.title} en ${job.company}.` +
        (profile?.headline ? ` Me desempeño como ${profile.headline} y creo que mi experiencia calza con lo que buscan.` : ''),
      '',
      'Adjunto mi CV y mi carta de presentación. Quedo atento(a) a la posibilidad de conversar en una entrevista.',
      '',
      'Saludos cordiales,',
      name,
      contact
    ]
      .filter((line, i, all) => !(line === '' && all[i - 1] === ''))
      .join('\n')
      .trim();
  const mailto = `mailto:${encodeURIComponent(to).replace(/%40/g, '@')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  return { to, subject, body, mailto };
}

/** "Agregada hoy" / "Agregada ayer" / "Agregada hace N días" (días calendario locales). */
export function addedLabel(trackedAt: string | undefined, now: Date = new Date()): string {
  if (!trackedAt) return '';
  const d = new Date(trackedAt);
  if (Number.isNaN(d.getTime())) return '';
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((day(now) - day(d)) / 86400000);
  if (days <= 0) return 'Agregada hoy';
  if (days === 1) return 'Agregada ayer';
  return `Agregada hace ${days} días`;
}
