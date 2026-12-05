import React, { useEffect, useState } from 'react';
import { Copy, Check, Mail, Paperclip } from 'lucide-react';
import type { CandidateProfile, JobPosting } from '../../types';
import { buildApplicationEmail } from '../../utils/applications';
import { useAppStore } from '../../state/useAppStore';
import { useToast } from '../../components/Toast';

/**
 * 1.6.15: correo para postular. Se arma con el cargo, la empresa y tus datos; lo que edites queda
 * guardado en la postulación (job.email_subject / email_body). Oportia no envía correos: abre tu
 * programa de correo o copia el texto.
 */
export const ApplicationEmailPanel: React.FC<{ job: JobPosting; profile: CandidateProfile | null }> = ({ job, profile }) => {
  const toast = useToast();
  const initial = buildApplicationEmail(job, profile);
  const [to, setTo] = useState(initial.to);
  const [subject, setSubject] = useState(initial.subject);
  const [body, setBody] = useState(initial.body);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const e = buildApplicationEmail(job, profile);
    setTo(e.to);
    setSubject(e.subject);
    setBody(e.body);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job.id]);

  const current = buildApplicationEmail({ ...job, contact_email: to, email_subject: subject, email_body: body }, profile);

  const save = async () => {
    const latest = useAppStore.getState().jobs.find((j) => j.id === job.id) ?? job;
    if (latest.email_subject === subject && latest.email_body === body && (latest.contact_email || '') === to) return;
    await useAppStore.getState().addOrUpdateJob({ ...latest, email_subject: subject, email_body: body, contact_email: to || undefined });
  };

  const copy = async () => {
    await navigator.clipboard.writeText(`Asunto: ${subject}\n\n${body}`);
    setCopied(true);
    toast.success('Correo copiado', 'Pégalo en tu correo y adjunta tu CV y tu carta.');
    setTimeout(() => setCopied(false), 2000);
  };

  const field = 'w-full px-3 py-2 rounded-xl bg-gray-50 dark:bg-ink-raised border border-gray-200 dark:border-ink-line text-xs text-ink dark:text-white focus-visible:ring-2 focus-visible:ring-brand-500/40 focus-visible:outline-none';

  return (
    <div className="p-5 sm:p-6 rounded-2xl bg-white dark:bg-ink-surface border border-gray-200/80 dark:border-ink-border shadow-sm space-y-3 text-xs">
      <div className="space-y-1">
        <label htmlFor="app-email-to" className="font-semibold text-ink dark:text-gray-200">Para</label>
        <input id="app-email-to" type="email" value={to} onChange={(e) => setTo(e.target.value)} onBlur={save}
          placeholder="Correo de la empresa (si la oferta lo indica)" className={field} />
      </div>
      <div className="space-y-1">
        <label htmlFor="app-email-subject" className="font-semibold text-ink dark:text-gray-200">Asunto</label>
        <input id="app-email-subject" value={subject} maxLength={200} onChange={(e) => setSubject(e.target.value)} onBlur={save} className={field} />
      </div>
      <div className="space-y-1">
        <label htmlFor="app-email-body" className="font-semibold text-ink dark:text-gray-200">Mensaje</label>
        <textarea id="app-email-body" rows={10} value={body} maxLength={3000} onChange={(e) => setBody(e.target.value)} onBlur={save}
          className={`${field} leading-relaxed resize-y`} />
      </div>
      <p className="flex items-start gap-1.5 text-ink-muted dark:text-ink-200">
        <Paperclip className="w-3.5 h-3.5 mt-0.5 shrink-0" aria-hidden="true" />
        Adjunta tu CV y tu carta en PDF (botón «Imprimir / PDF» en cada documento). Oportia no envía el correo por ti.
      </p>
      <div className="flex flex-wrap gap-2">
        <a href={current.mailto} onClick={() => void save()}
          className="inline-flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-xl bg-brand-600 hover:bg-brand-700 text-white font-semibold shadow-xs transition focus-visible:ring-2 focus-visible:ring-brand-500/40 focus-visible:outline-none">
          <Mail className="w-3.5 h-3.5" aria-hidden="true" /> Abrir en mi correo
        </a>
        <button type="button" onClick={() => void copy()}
          className="inline-flex items-center gap-1.5 px-3 min-h-[40px] rounded-xl border border-gray-200 dark:border-ink-line font-semibold text-ink dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-ink-raised transition cursor-pointer focus-visible:ring-2 focus-visible:ring-brand-500/40 focus-visible:outline-none">
          {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" /> : <Copy className="w-3.5 h-3.5" aria-hidden="true" />}
          {copied ? 'Copiado' : 'Copiar correo'}
        </button>
      </div>
    </div>
  );
};
