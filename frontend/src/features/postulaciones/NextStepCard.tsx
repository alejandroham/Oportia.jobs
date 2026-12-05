import React from 'react';
import { Check, ExternalLink, Mail, Mic, Send, Sparkles, Loader2 } from 'lucide-react';
import type { NextStep } from '../../utils/applications';

/**
 * 1.6.15: "Próximo paso" de la postulación. Muestra en qué etapa vas (Documentos · Enviar · Seguimiento)
 * y el botón de lo que conviene hacer ahora, para no tener que buscarlo entre pestañas.
 */
interface NextStepCardProps {
  next: NextStep;
  offerUrl: string | null;
  isAdapting: boolean;
  onAdapt: () => void;
  onShowEmail: () => void;
  onMarkSent: () => void;
  onPrepareInterview: () => void;
}

const STEPS = ['Documentos', 'Enviar', 'Seguimiento'] as const;

const primary =
  'inline-flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold shadow-xs transition cursor-pointer disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-brand-500/40 focus-visible:outline-none';
const secondary =
  'inline-flex items-center gap-1.5 px-3 min-h-[40px] rounded-xl border border-gray-200 dark:border-ink-line text-xs font-semibold text-ink dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-ink-raised transition cursor-pointer focus-visible:ring-2 focus-visible:ring-brand-500/40 focus-visible:outline-none';

export const NextStepCard: React.FC<NextStepCardProps> = ({ next, offerUrl, isAdapting, onAdapt, onShowEmail, onMarkSent, onPrepareInterview }) => (
  <section aria-label="Próximo paso" className="p-4 rounded-2xl bg-brand-50/70 dark:bg-brand-950/40 border border-brand-200/70 dark:border-brand-800/50 space-y-3">
    <ol className="flex items-center gap-1.5 text-xs" aria-label="Etapas de la postulación">
      {STEPS.map((label, i) => {
        const n = i + 1;
        const done = next.step > n;
        const current = next.step === n;
        return (
          <li key={label} className="flex items-center gap-1.5 flex-1 min-w-0" aria-current={current ? 'step' : undefined}>
            <span
              className={`shrink-0 w-6 h-6 rounded-full flex items-center justify-center font-bold ${
                done ? 'bg-brand-600 text-white' : current ? 'bg-white dark:bg-ink-surface text-brand-700 dark:text-brand-300 ring-2 ring-brand-500' : 'bg-gray-200/80 dark:bg-ink-raised text-ink-muted'
              }`}
            >
              {done ? <Check className="w-3.5 h-3.5" aria-label="lista" /> : n}
            </span>
            <span className={`truncate ${current ? 'font-bold text-ink dark:text-white' : 'text-ink-muted'}`}>{label}</span>
            {n < STEPS.length && <span aria-hidden="true" className={`flex-1 h-px ${done ? 'bg-brand-500' : 'bg-gray-300 dark:bg-ink-line'}`} />}
          </li>
        );
      })}
    </ol>

    <div>
      <p className="text-sm font-bold text-ink dark:text-white">{next.title}</p>
      <p className="text-xs text-ink-muted dark:text-ink-200">{next.hint}</p>
    </div>

    {next.action !== 'none' && (
      <div className="flex flex-wrap gap-2">
        {next.action === 'adapt' && (
          <button type="button" onClick={onAdapt} disabled={isAdapting} className={primary}>
            {isAdapting ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />}
            {isAdapting ? 'Generando…' : 'Generar CV y carta'}
          </button>
        )}
        {next.action === 'send' && (
          <>
            {offerUrl && (
              <a href={offerUrl} target="_blank" rel="noreferrer" className={primary}>
                <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" /> Postular en la oferta
              </a>
            )}
            <button type="button" onClick={onShowEmail} className={offerUrl ? secondary : primary}>
              <Mail className="w-3.5 h-3.5" aria-hidden="true" /> Postular por correo
            </button>
            <button type="button" onClick={onMarkSent} className={secondary}>
              <Send className="w-3.5 h-3.5" aria-hidden="true" /> Ya la envié
            </button>
          </>
        )}
        {next.action === 'interview' && (
          <button type="button" onClick={onPrepareInterview} className={primary}>
            <Mic className="w-3.5 h-3.5" aria-hidden="true" /> Preparar entrevista
          </button>
        )}
      </div>
    )}
  </section>
);
