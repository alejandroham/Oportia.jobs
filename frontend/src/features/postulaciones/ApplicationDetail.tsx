import React, { useEffect, useState } from 'react';
import type { JobPosting, CandidateProfile, ApplicationDraft, TrackingHistoryEvent, CvOptions } from '../../types';
import { ApplicationDocumentsTab } from './ApplicationDocumentsTab';
import { ApplicationInterviewTab } from './ApplicationInterviewTab';
import { ApplicationTimelineTab } from './ApplicationTimelineTab';
import { OfferSummary } from './OfferSummary';
import { NextStepCard } from './NextStepCard';
import type { ApplicationDoc } from './ApplicationDocumentsTab';
import { nextStep } from '../../utils/applications';
import { ArrowLeft, ExternalLink, Trash2, Building2, MapPin, Sparkles, CheckCircle2 } from 'lucide-react';
import { ExpiryBadge } from '../../components/ui/ExpiryBadge';
import { FitScoreBadge } from '../shared/FitScoreBadge';
import { useAppStore } from '../../state/useAppStore';
import { api } from '../../api';
import { safeExternalUrl } from '../../utils/jobSource';
import { useToast } from '../../components/Toast';
import { openOpiInterview } from '../../utils/opiInterview';
import { Dialog } from '../../components/ui/Dialog';
import { Button } from '../../components/ui/Button';
import { useConfirm } from '../../components/ui/useConfirm';

interface ApplicationDetailProps {
  job: JobPosting;
  application?: ApplicationDraft | null;
  profile: CandidateProfile | null;
  onBackToList?: () => void;
  onUpdateJob: (updated: JobPosting) => Promise<void>;
  onDeleteJob: (jobId: string) => Promise<void>;
  onAdaptCv: (options?: CvOptions) => Promise<void>;
  isAdapting: boolean;
  initialTab?: 'docs' | 'interview' | 'timeline';
}


/**
 * Texto del historial al cambiar el estado. Lo marca la persona: Oportia no envía postulaciones
 * (1.6.1, DT-04: antes decía "Candidatura enviada formalmente").
 */
export const STATUS_EVENT_TITLES: Record<string, string> = {
  applied: 'Marcaste esta postulación como enviada',
  contact_received: 'Contacto recibido por el reclutador',
  interview_scheduled: 'Entrevista agendada',
  offer: '🎉 ¡Oferta de empleo recibida!',
  ready_to_send: 'Documentación lista para enviar'
};

export const ApplicationDetail: React.FC<ApplicationDetailProps> = ({
  job,
  application,
  profile,
  onBackToList,
  onUpdateJob,
  onDeleteJob,
  onAdaptCv,
  isAdapting,
  initialTab = 'docs'
}) => {
  const [activeTab, setActiveTab] = useState<'docs' | 'interview' | 'timeline'>(initialTab);
  // 1.6.19: al llegar desde "Preparar entrevista" en Inicio, la postulación puede estar ya abierta.
  useEffect(() => {
    if (initialTab === 'interview') setActiveTab('interview');
  }, [initialTab, job.id]);
  const [activeDoc, setActiveDoc] = useState<ApplicationDoc>('cv');
  const [adaptRequested, setAdaptRequested] = useState(false);
  const hasDocs = Boolean(application || job.tailored_cv_markdown);
  const next = nextStep(job, hasDocs);
  const [showOutcomeDialog, setShowOutcomeDialog] = useState(false);
  const [outcomeReason, setOutcomeReason] = useState('');
  const [outcomeFeedback, setOutcomeFeedback] = useState('');
  const toast = useToast();
  const [confirm, confirmDialog] = useConfirm();

  const handleStatusChange = async (newStatus: string) => {
    if (newStatus === 'rejected') {
      setShowOutcomeDialog(true);
      return;
    }

    const updatedJob: JobPosting = {
      ...job,
      status: newStatus as any,
      applied_date: newStatus === 'applied' && !job.applied_date ? new Date().toISOString() : job.applied_date
    };

    if (STATUS_EVENT_TITLES[newStatus]) {
      const historyEvent: TrackingHistoryEvent = {
        id: 'evt_' + Date.now(),
        timestamp: new Date().toISOString(),
        event_type: newStatus === 'offer' ? 'offer' : 'note',
        title: STATUS_EVENT_TITLES[newStatus],
        date: new Date().toISOString().substring(0, 10)
      };
      updatedJob.history = [historyEvent, ...(job.history || [])];
    }

    await onUpdateJob(updatedJob);
    toast.success('Estado actualizado');
  };

  const handleSaveOutcome = async (wasSuccessful: boolean) => {
    try {
      const { profile, preferences, setPreferences } = useAppStore.getState();
      let learned: { upskill_recommendations: string[]; auto_learned_insights: string[] } | null = null;
      try {
        learned = await api.submitOutcome(
          {
            job_id: job.id,
            status: wasSuccessful ? 'offer' : 'rejected',
            was_successful: wasSuccessful,
            reason: outcomeReason,
            feedback_details: outcomeFeedback
          },
          job,
          profile,
          preferences
        );
        // Lo que Opi aprende del resultado se guarda en TU navegador (no en el servidor).
        if (preferences && learned?.auto_learned_insights?.length) {
          await setPreferences({ ...preferences, auto_learned_insights: learned.auto_learned_insights });
        }
      } catch (err) {
        // Sin IA o sin conexión, el resultado se registra igual en tu historial.
        console.warn('No se pudo generar el plan de mejora:', err);
      }

      const updatedJob: JobPosting = {
        ...job,
        upskill_recommendations: learned?.upskill_recommendations?.length ? learned.upskill_recommendations : job.upskill_recommendations,
        status: wasSuccessful ? 'offer' : 'rejected',
        outcome_success: wasSuccessful,
        outcome_reason: outcomeReason,
        outcome_feedback: outcomeFeedback,
        outcome_date: new Date().toISOString()
      };
      await onUpdateJob(updatedJob);
      setShowOutcomeDialog(false);
      toast.info('Resultado registrado en el historial de aprendizaje');
    } catch (e: any) {
      toast.error('Error al guardar desenlace: ' + (e?.message || e));
    }
  };

  const handleAddHistoryEvent = async (event: TrackingHistoryEvent) => {
    const updatedJob: JobPosting = {
      ...job,
      history: [event, ...(job.history || [])]
    };
    await onUpdateJob(updatedJob);
  };

  return (
    <div className="space-y-5">
      {confirmDialog}
      {/* Barra superior: Volver (móvil), Título, Enlace y Eliminar */}
      <div className="p-5 rounded-2xl bg-white dark:bg-ink-surface border border-gray-200/80 dark:border-ink-border shadow-sm space-y-4">
        {onBackToList && (
          <button
            type="button"
            onClick={onBackToList}
            className="lg:hidden inline-flex items-center gap-1.5 min-h-[44px] text-xs font-semibold text-ink-muted hover:text-ink dark:hover:text-white cursor-pointer focus-visible:ring-2 focus-visible:ring-brand-500/40 focus-visible:outline-none"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Volver a la lista de postulaciones</span>
          </button>
        )}

        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1 min-w-0 flex-1">
            <div className="flex items-center gap-2 text-xs text-ink-muted">
              <Building2 className="w-3.5 h-3.5" />
              <span className="font-semibold text-ink dark:text-gray-300">{job.company}</span>
              <span>•</span>
              <span>{job.location || 'Chile'}</span>
            </div>
            <h2 className="text-lg sm:text-xl font-bold text-ink dark:text-gray-100 leading-snug">
              {job.title}
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <ExpiryBadge job={job} />
              {job.fit_score !== undefined && job.fit_score !== null && <FitScoreBadge score={job.fit_score} size="sm" />}
            </div>
          </div>

          <div className="flex items-center gap-2">
            {safeExternalUrl(job.url) && (
              <a
                href={safeExternalUrl(job.url) as string}
                target="_blank"
                rel="noreferrer"
                aria-label="Abrir oferta original"
                className="p-2 min-h-[44px] rounded-xl border border-gray-200 dark:border-ink-line text-ink-muted hover:text-ink dark:hover:text-white text-xs flex items-center gap-1 transition focus-visible:ring-2 focus-visible:ring-brand-500/40 focus-visible:outline-none"
                title="Abrir oferta original"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Oferta</span>
              </a>
            )}
            <button
              type="button"
              onClick={async () => {
                const ok = await confirm({
                  title: 'Quitar postulación',
                  message: `Se quitará «${job.title}» de Mis postulaciones, con sus documentos y notas.`,
                  confirmLabel: 'Quitar',
                  danger: true
                });
                if (ok) onDeleteJob(job.id);
              }}
              aria-label="Quitar postulación"
              className="p-2 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-ink-muted hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition cursor-pointer focus-visible:ring-2 focus-visible:ring-rose-500/40 focus-visible:outline-none"
              title="Quitar postulación"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Selector de estado directo en 1 clic */}
        <div className="pt-3 border-t border-gray-100 dark:border-ink-border flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-gray-500">Estado:</span>
            <select
              value={job.status}
              onChange={(e) => handleStatusChange(e.target.value)}
              className="px-3 py-1.5 rounded-xl bg-gray-50 dark:bg-ink-raised border border-gray-200 dark:border-ink-line font-semibold text-gray-900 dark:text-gray-100 focus:outline-none"
            >
              <optgroup label="Etapa inicial">
                <option value="applied_no_response">Guardada / Por preparar</option>
                <option value="ready_to_send">Documentos listos para enviar</option>
              </optgroup>
              <optgroup label="En proceso">
                <option value="applied">Postulación enviada</option>
                <option value="contact_received">Contacto de reclutador recibido</option>
                <option value="interview_scheduled">Entrevista agendada</option>
                <option value="interview_done">Entrevista realizada</option>
                <option value="final_stage">Etapa final</option>
              </optgroup>
              <optgroup label="Desenlace">
                <option value="offer">🎉 Oferta recibida</option>
                <option value="rejected">❌ Proceso finalizado / Descartada</option>
              </optgroup>
            </select>
          </div>

          {job.applied_date && (
            <span className="text-xs text-gray-400">
              Enviada el: {new Date(job.applied_date).toLocaleDateString('es-CL')}
            </span>
          )}
        </div>
      </div>

      {/* 1.6.15: qué hacer ahora, con su botón (antes había que buscarlo entre pestañas). */}
      <NextStepCard
        next={next}
        offerUrl={safeExternalUrl(job.url)}
        isAdapting={isAdapting}
        onAdapt={() => { setActiveTab('docs'); setActiveDoc('cv'); setAdaptRequested(true); }}
        onShowEmail={() => { setActiveTab('docs'); setActiveDoc('email'); }}
        onMarkSent={() => void handleStatusChange('applied')}
        onPrepareInterview={() => {
          // 1.6.19: antes solo cambiaba de pestaña (parecía no hacer nada). Ahora abre a Opi con esta oferta.
          setActiveTab('interview');
          openOpiInterview(job);
        }}
      />

      {/* Resumen de la oferta: empresa, datos clave y cómo postular (plegable) */}
      <OfferSummary key={job.id} job={job} />

      {/* Navegación por 3 pestañas */}
      <div className="flex border-b border-gray-200 dark:border-ink-border gap-4 text-xs font-semibold">
        <button
          type="button"
          onClick={() => setActiveTab('docs')}
          className={`pb-3 border-b-2 transition ${
            activeTab === 'docs' ? 'border-[#20A88A] text-brand-700' : 'border-transparent text-gray-500 hover:text-gray-800'
          } dark:text-brand-300`}
        >
          Documentos (CV, carta y correo)
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('interview')}
          className={`pb-3 border-b-2 transition ${
            activeTab === 'interview' ? 'border-[#20A88A] text-brand-700' : 'border-transparent text-gray-500 hover:text-gray-800'
          } dark:text-brand-300`}
        >
          Preparar entrevista
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('timeline')}
          className={`pb-3 border-b-2 transition ${
            activeTab === 'timeline' ? 'border-[#20A88A] text-brand-700' : 'border-transparent text-gray-500 hover:text-gray-800'
          } dark:text-brand-300`}
        >
          Historial y notas
        </button>
      </div>

      {/* Contenido de la pestaña activa */}
      {activeTab === 'docs' && (
        <ApplicationDocumentsTab
          job={job}
          application={application}
          profile={profile}
          onAdaptCv={onAdaptCv}
          isAdapting={isAdapting}
          activeDoc={activeDoc}
          onActiveDocChange={setActiveDoc}
          adaptRequested={adaptRequested}
          onAdaptRequestHandled={() => setAdaptRequested(false)}
        />
      )}

      {activeTab === 'interview' && (
        <ApplicationInterviewTab
          job={job}
          profile={profile}
        />
      )}

      {activeTab === 'timeline' && (
        <ApplicationTimelineTab
          job={job}
          onAddHistoryEvent={handleAddHistoryEvent}
        />
      )}

      {/* Modal de retroalimentación al cerrar proceso */}
      <Dialog
        isOpen={showOutcomeDialog}
        onClose={() => setShowOutcomeDialog(false)}
        title="Registrar resultado del proceso"
        description="Registrar si te dieron feedback ayuda a Opi a sugerir mejoras en tus postulaciones futuras:"
        maxWidth="md"
      >
        <div className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="outcome-feedback" className="block text-xs font-semibold text-ink dark:text-gray-200">
              Motivo o comentario (opcional):
            </label>
            <textarea
              id="outcome-feedback"
              rows={3}
              value={outcomeFeedback}
              onChange={(e) => setOutcomeFeedback(e.target.value)}
              placeholder="Ej. Buscaban alguien con más experiencia en Kubernetes, o el proceso se pausó..."
              className="w-full text-xs p-2.5 rounded-xl border border-gray-200 dark:border-ink-line bg-gray-50 dark:bg-ink-raised text-ink dark:text-white resize-none focus-visible:ring-2 focus-visible:ring-brand-500/40 focus-visible:outline-none"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              size="md"
              onClick={() => setShowOutcomeDialog(false)}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              variant="danger"
              size="md"
              onClick={() => handleSaveOutcome(false)}
            >
              Guardar como cerrada
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
};
