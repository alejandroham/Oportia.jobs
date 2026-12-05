import React from 'react';
import type { JobPosting, CandidateProfile } from '../../types';
import { InterviewSimulator } from '../shared/InterviewSimulator';
import { typicalInterviewQuestions } from '../../utils/interviewQuestions';
import { HelpCircle, DollarSign, ChevronDown, BookOpen, Mic } from 'lucide-react';
import { OpiAvatar } from '../../components/ui/OpiAvatar';
import { openOpiInterview } from '../../utils/opiInterview';
import { INTERVIEW_GUIDE, salaryNote } from '../../utils/interviewGuide';

interface ApplicationInterviewTabProps {
  job: JobPosting;
  profile: CandidateProfile | null;
}

export const ApplicationInterviewTab: React.FC<ApplicationInterviewTabProps> = ({
  job,
  profile
}) => {
  // DT-36: preguntas tipo del área de la oferta (sin IA), no 3 preguntas fijas "técnicas" para todos.
  const { area, questions: anticipatedQuestions } = typicalInterviewQuestions(job);

  return (
    <div className="space-y-6">
      {/* 1.6.19: práctica conversada con Opi para ESTA oferta */}
      <div className="p-4 rounded-2xl bg-brand-50/70 dark:bg-brand-950/40 border border-brand-200/70 dark:border-brand-800/50 flex flex-col sm:flex-row sm:items-center gap-3">
        <OpiAvatar expression="saludando" size={44} decorative />
        <div className="flex-1 min-w-0">
          <p className="text-sm font-bold text-ink dark:text-white">Practica esta entrevista con Opi</p>
          <p className="text-xs text-ink-muted dark:text-ink-200">
            Te hace las preguntas clave de {job.title}, te enseña a responder con tu experiencia y te prepara para hablar de renta.
          </p>
        </div>
        <button
          type="button"
          onClick={() => openOpiInterview(job)}
          className="inline-flex items-center justify-center gap-1.5 px-3.5 min-h-[44px] rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold shadow-xs transition cursor-pointer focus-visible:ring-2 focus-visible:ring-brand-500/40 focus-visible:outline-none"
        >
          <Mic className="w-3.5 h-3.5" aria-hidden="true" /> Practicar con Opi
        </button>
      </div>

      {/* Simulador STAR interactivo vinculado al cargo */}
      <InterviewSimulator
        jobContext={{ title: job.title, company: job.company }}
        job={job}
        profile={profile || undefined}
        initialQuestion={anticipatedQuestions[0]}
      />

      {/* Preguntas anticipadas de la empresa */}
      <div className="p-5 rounded-2xl bg-white dark:bg-ink-surface border border-gray-200/80 dark:border-ink-border shadow-sm space-y-3">
        <h4 className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-ink-200 flex items-center gap-1.5">
          <HelpCircle className="w-3.5 h-3.5 text-brand-700 dark:text-brand-300" />
          Preguntas tipo{area ? ` · ${area}` : ''}
        </h4>
        <p className="text-xs text-ink-muted dark:text-ink-200">
          Preguntas frecuentes en entrevistas {area ? 'de esta área' : 'de cualquier área'}, sin IA. Practica la que quieras en el simulador.
        </p>

        <div className="space-y-2">
          {anticipatedQuestions.map((q, idx) => (
            <div
              key={idx}
              className="p-3 rounded-xl bg-gray-50 dark:bg-ink-raised/60 border border-gray-200/60 dark:border-ink-line/60 text-xs text-gray-800 dark:text-gray-200 font-medium"
            >
              {idx + 1}. {q}
            </div>
          ))}
        </div>
      </div>

      {/* 1.6.19: guía para leer antes de la entrevista (reemplaza los 3 consejos fijos de antes) */}
      <div className="p-5 rounded-2xl bg-white dark:bg-ink-surface border border-gray-200/80 dark:border-ink-border shadow-sm space-y-3">
        <h4 className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-ink-200 flex items-center gap-1.5">
          <BookOpen className="w-3.5 h-3.5 text-brand-700 dark:text-brand-300" />
          Guía para tu entrevista
        </h4>
        <div className="space-y-2">
          {INTERVIEW_GUIDE.map((section) => (
            <details key={section.id} className="group rounded-xl border border-gray-200/60 dark:border-ink-line/60 bg-gray-50 dark:bg-ink-raised/60">
              <summary className="cursor-pointer list-none flex items-center justify-between gap-2 px-3 min-h-[44px] text-xs font-semibold text-ink dark:text-gray-100 focus-visible:ring-2 focus-visible:ring-brand-500/40 focus-visible:outline-none rounded-xl">
                {section.title}
                <ChevronDown className="w-3.5 h-3.5 shrink-0 transition group-open:rotate-180" aria-hidden="true" />
              </summary>
              <ul className="px-3 pb-3 space-y-2 text-xs leading-relaxed">
                {section.id === 'renta' && (
                  <li className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200/50 text-amber-900 dark:text-amber-200 flex items-start gap-1.5">
                    <DollarSign className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{salaryNote(job.salary_range)}</span>
                  </li>
                )}
                {section.items.map((item) => (
                  <li key={item.title} className="text-gray-700 dark:text-ink-200">
                    <strong className="text-ink dark:text-gray-100">{item.title}.</strong> {item.text}
                  </li>
                ))}
              </ul>
            </details>
          ))}
        </div>
      </div>
    </div>
  );
};
