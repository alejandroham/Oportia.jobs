import React, { useState, useMemo, useEffect, useRef } from 'react';
import type { JobPosting, ApplicationDraft, CandidateProfile, CvOptions } from '../../types';
import { defaultCvLength } from './CvOptionsPanel';
import { useAppStore } from '../../state/useAppStore';
import { ApplicationList } from './ApplicationList';
import { ApplicationDetail } from './ApplicationDetail';
import { EmptyState } from '../../components/common/EmptyState';
import { Briefcase, Plus, Send } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api, isAINotConnectedError, isAIBusyError, getHumanErrorMessage, AI_BUSY_MESSAGE } from '../../api';
import { useToast } from '../../components/Toast';
import { useFitRanking } from '../../state/useFitRanking';
import { openOpiInterview } from '../../utils/opiInterview';
import { StaleFitBanner } from '../../components/ui/StaleFitBanner';
import { sortByRecentlyAdded } from '../../utils/applications';

interface ApplicationsPageProps {
  jobs: JobPosting[];
  applications: ApplicationDraft[];
  profile: CandidateProfile | null;
  onRefresh?: () => Promise<void>;
  onApply: (job: JobPosting) => Promise<void>;
}

type StatusFilter = 'all' | 'saved' | 'applied' | 'interview' | 'offer' | 'closed';

export const ApplicationsPage: React.FC<ApplicationsPageProps> = ({
  jobs,
  applications,
  profile,
  onApply
}) => {
  const navigate = useNavigate();
  const toast = useToast();
  const { addOrUpdateJob, removeJob, addOrUpdateApplication, preferences } = useAppStore();

  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [isAdapting, setIsAdapting] = useState(false);

  // Consideramos postulaciones a todas las ofertas que no están solo en estado 'discovered'
  const trackedJobs = useMemo(() => {
    // 1.6.15: lo último que agregaste (importada, pegada o guardada) queda arriba.
    return sortByRecentlyAdded(jobs.filter((j) => j.status && j.status !== 'discovered'));
  }, [jobs]);

  // Porcentajes de compatibilidad calculados con un perfil anterior (cambió tu experiencia o lo que Opi sabe de ti).
  const { staleJobs, rank, aiReady, usesSharedQuota } = useFitRanking();
  const staleTracked = useMemo(() => staleJobs.filter((j) => j.status && j.status !== 'discovered'), [staleJobs]);
  const [isRefreshingFit, setIsRefreshingFit] = useState(false);
  const handleRefreshFit = async () => {
    setIsRefreshingFit(true);
    try {
      const n = await rank(staleTracked, usesSharedQuota ? 1 : 3);
      toast.success(`${n} porcentajes actualizados con tu perfil actual`);
    } catch (e) {
      toast.error('No se pudieron actualizar: ' + getHumanErrorMessage(e));
    } finally {
      setIsRefreshingFit(false);
    }
  };

  // Filtrado por estado
  const filteredJobs = useMemo(() => {
    return trackedJobs.filter((j) => {
      if (statusFilter === 'all') return true;
      if (statusFilter === 'saved') {
        return j.status === 'applied_no_response' || j.status === 'ready_to_send' || j.status === 'saved';
      }
      if (statusFilter === 'applied') {
        return j.status === 'applied' || j.status === 'pending_send';
      }
      if (statusFilter === 'interview') {
        return (
          j.status === 'interview_scheduled' ||
          j.status === 'interview_done' ||
          j.status === 'final_stage' ||
          j.status === 'contact_received' ||
          j.status === 'interviewing'
        );
      }
      if (statusFilter === 'offer') {
        return j.status === 'offer';
      }
      if (statusFilter === 'closed') {
        return j.status === 'rejected' || j.status === 'archived';
      }
      return true;
    });
  }, [trackedJobs, statusFilter]);

  // Si no hay seleccionado y hay elementos, seleccionar el primero en desktop
  const activeJob = useMemo(() => {
    if (selectedJobId) {
      return trackedJobs.find((j) => j.id === selectedJobId) || null;
    }
    return filteredJobs[0] || null;
  }, [selectedJobId, trackedJobs, filteredJobs]);

  const activeApplication = useMemo(() => {
    if (!activeJob) return null;
    return applications.find((a) => a.job_id === activeJob.id) || null;
  }, [activeJob, applications]);

  // Adaptar CV con IA para una postulación (por defecto, la activa)
  const handleAdaptCv = async (target?: JobPosting, cvOptions?: CvOptions) => {
    const job = target ?? activeJob;
    if (!job) return;
    // Siempre el perfil recién guardado (por ejemplo, justo después de elegir qué fecha es la correcta).
    const latestProfile = useAppStore.getState().profile ?? profile;
    if (!latestProfile) {
      toast.error('Primero sube tu CV en Mi perfil para adaptar la postulación.');
      return;
    }
    setIsAdapting(true);
    try {
      const draft = await api.applyJob(job, latestProfile, preferences, cvOptions);
      await addOrUpdateApplication(draft);
      const latest = useAppStore.getState().jobs.find((j) => j.id === job.id) ?? job;
      const updatedJob: JobPosting = {
        ...latest,
        // Con los documentos listos pasa a "Documentos listos para enviar" (si aún no se envió).
        status: !latest.status || latest.status === 'saved' || latest.status === 'discovered' ? 'ready_to_send' : latest.status,
        tailored_cv_markdown: draft.tailored_cv_markdown,
        tailored_cover_letter: draft.cover_letter
      };
      await addOrUpdateJob(updatedJob);
      toast.success('CV y carta adaptados con IA', 'Revísalos en Documentos y descárgalos en PDF.');
    } catch (e: any) {
      if (isAIBusyError(e)) {
        toast.withAction(AI_BUSY_MESSAGE, { label: 'Reintentar', onClick: () => void handleAdaptCv(job, cvOptions) });
      } else if (isAINotConnectedError(e)) {
        toast.info('Para adaptar tu CV con IA, activa la IA gratuita o conecta tu clave en Ajustes.');
      } else {
        toast.error('Error al adaptar documentos: ' + getHumanErrorMessage(e));
      }
    } finally {
      setIsAdapting(false);
    }
  };

  // Llegada desde "Postular con CV adaptado": seleccionar la oferta y generar los documentos.
  const [searchParams, setSearchParams] = useSearchParams();
  const autoAdaptDone = useRef<string | null>(null);
  const [interviewJobId, setInterviewJobId] = useState<string | null>(null);
  useEffect(() => {
    const ofertaId = searchParams.get('oferta');
    if (!ofertaId) return;
    const job = trackedJobs.find((j) => j.id === ofertaId);
    if (!job) return;
    setStatusFilter('all');
    setSelectedJobId(ofertaId);
    const wantsAdapt = searchParams.get('adaptar') === '1';
    // 1.6.19: "Preparar entrevista" desde Inicio abre esta oferta en su pestaña Entrevista y a Opi con ella.
    const wantsInterview = searchParams.get('entrevista') === '1';
    setSearchParams({}, { replace: true });
    setInterviewJobId(wantsInterview ? ofertaId : null);
    if (wantsInterview) openOpiInterview(job);
    const hasDocs = applications.some((a) => a.job_id === ofertaId) || Boolean(job.tailored_cv_markdown);
    if (wantsAdapt && !hasDocs && autoAdaptDone.current !== ofertaId) {
      autoAdaptDone.current = ofertaId;
      void handleAdaptCv(job, { length: defaultCvLength(profile?.experiences?.length ?? 0), experience_ids: null });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, trackedJobs]);

  const handleUpdateJob = async (updated: JobPosting) => {
    await addOrUpdateJob(updated);
  };

  const handleDeleteJob = async (jobId: string) => {
    await removeJob(jobId);
    if (selectedJobId === jobId) {
      setSelectedJobId(null);
    }
    toast.info('Postulación eliminada del seguimiento');
  };

  if (trackedJobs.length === 0) {
    return (
      <div className="space-y-6">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-gray-100">
            Mis postulaciones
          </h1>
          <p className="text-xs text-gray-500">
            Gestiona tus procesos de selección, documentos adaptados y preparación de entrevistas.
          </p>
        </div>

        <EmptyState
          icon={Briefcase}
          opiExpression="curioso"
          title="Aún no guardas postulaciones"
          description="Explora las ofertas disponibles en el radar, guarda las que te interesen o postula con un CV adaptado."
          actionLabel="Buscar empleo"
          onAction={() => navigate('/empleos')}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Cabecera y Filtros de estado por pastillas */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-gray-100">
            Mis postulaciones
          </h1>
          <p className="text-xs text-gray-500">
            {trackedJobs.length} procesos activos · Haz clic para ver documentos y preparar entrevistas
          </p>
        </div>

        {/* Pastillas de filtro */}
        <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-2xl bg-gray-100 dark:bg-ink-raised text-xs font-semibold">
          <button
            type="button"
            onClick={() => setStatusFilter('all')}
            className={`px-3 py-2 min-h-[38px] rounded-xl transition cursor-pointer focus-visible:ring-2 focus-visible:ring-brand-500/40 focus-visible:outline-none ${
              statusFilter === 'all' ? 'bg-white dark:bg-ink-surface text-ink dark:text-white shadow-xs font-bold' : 'text-ink-muted hover:text-ink dark:hover:text-white'
            }`}
          >
            Todas ({trackedJobs.length})
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter('saved')}
            className={`px-3 py-2 min-h-[38px] rounded-xl transition cursor-pointer focus-visible:ring-2 focus-visible:ring-brand-500/40 focus-visible:outline-none ${
              statusFilter === 'saved' ? 'bg-white dark:bg-ink-surface text-ink dark:text-white shadow-xs font-bold' : 'text-ink-muted hover:text-ink dark:hover:text-white'
            }`}
          >
            Guardadas
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter('applied')}
            className={`px-3 py-2 min-h-[38px] rounded-xl transition cursor-pointer focus-visible:ring-2 focus-visible:ring-brand-500/40 focus-visible:outline-none ${
              statusFilter === 'applied' ? 'bg-white dark:bg-ink-surface text-ink dark:text-white shadow-xs font-bold' : 'text-ink-muted hover:text-ink dark:hover:text-white'
            }`}
          >
            Postuladas
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter('interview')}
            className={`px-3 py-2 min-h-[38px] rounded-xl transition cursor-pointer focus-visible:ring-2 focus-visible:ring-brand-500/40 focus-visible:outline-none ${
              statusFilter === 'interview' ? 'bg-white dark:bg-ink-surface text-ink dark:text-white shadow-xs font-bold' : 'text-ink-muted hover:text-ink dark:hover:text-white'
            }`}
          >
            En entrevista
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter('offer')}
            className={`px-3 py-2 min-h-[38px] rounded-xl transition cursor-pointer focus-visible:ring-2 focus-visible:ring-brand-500/40 focus-visible:outline-none ${
              statusFilter === 'offer' ? 'bg-white dark:bg-ink-surface text-ink dark:text-white shadow-xs font-bold' : 'text-ink-muted hover:text-ink dark:hover:text-white'
            }`}
          >
            Oferta
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter('closed')}
            className={`px-3 py-2 min-h-[38px] rounded-xl transition cursor-pointer focus-visible:ring-2 focus-visible:ring-brand-500/40 focus-visible:outline-none ${
              statusFilter === 'closed' ? 'bg-white dark:bg-ink-surface text-ink dark:text-white shadow-xs font-bold' : 'text-ink-muted hover:text-ink dark:hover:text-white'
            }`}
          >
            Cerradas
          </button>
        </div>
      </div>

      <StaleFitBanner
        count={staleTracked.length}
        isUpdating={isRefreshingFit}
        aiReady={aiReady}
        onUpdate={handleRefreshFit}
        onOpenSettings={() => navigate('/ajustes')}
      />

      {/* Disposición Master-Detail (2 columnas en desktop, vista alterna en móvil) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Columna Izquierda: Lista de postulaciones */}
        <div className={`lg:col-span-5 ${selectedJobId ? 'hidden lg:block' : 'block'}`}>
          <ApplicationList
            jobs={filteredJobs}
            selectedJobId={activeJob?.id || null}
            onSelectJob={(j) => setSelectedJobId(j.id)}
          />
        </div>

        {/* Columna Derecha: Detalle de la postulación activa */}
        <div className={`lg:col-span-7 ${selectedJobId ? 'block' : 'hidden lg:block'}`}>
          {activeJob ? (
            <ApplicationDetail
              job={activeJob}
              initialTab={interviewJobId === activeJob.id ? 'interview' : 'docs'}
              application={activeApplication}
              profile={profile}
              onBackToList={() => setSelectedJobId(null)}
              onUpdateJob={handleUpdateJob}
              onDeleteJob={handleDeleteJob}
              onAdaptCv={(options) => handleAdaptCv(undefined, options)}
              isAdapting={isAdapting}
            />
          ) : (
            <div className="p-12 text-center rounded-3xl bg-white dark:bg-ink-surface border border-gray-200/80 dark:border-ink-border text-xs text-gray-400">
              Selecciona una postulación del listado para ver sus documentos y bitácora.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
