import React, { useState, useRef, useEffect } from 'react';
import {
  Send,
  Sparkles,
  Star,
  ShieldAlert,
  Lightbulb,
  CheckCircle2,
  Briefcase,
  TrendingUp,
  KeyRound,
  ShieldCheck,
  Lock,
  ExternalLink,
  Bot,
  RotateCcw,
  Brain,
  ChevronDown
} from 'lucide-react';
import type { UserPreferences, LLMSettings, OpiMode } from '../types';
import { currentOpiMode, OPI_MODE_BANNER } from '../utils/opiMode';
import { api, getHumanErrorMessage, isAIBusyError, AI_BUSY_MESSAGE } from '../api';
import { useToast } from './Toast';
import { OpiAvatar } from './ui/OpiAvatar';
import { useAppStore, DEFAULT_EMPTY_PREFERENCES } from '../state/useAppStore';
import { SharedAICard } from './settings/SharedAICard';
import { saveClientStore, getClientStore } from '../utils/storage';
import { parseProfileCommand, describeChange, applyProfileChanges, applyPreferenceChanges, isPreferenceChange, type ProfileChange } from '../utils/profileCommands';
import { formatChatTime, nowChatTime } from '../utils/format';
import { interviewEnded, interviewStartMessage, type InterviewJob } from '../utils/opiInterview';
import { opiJobs } from '../utils/opiJobs';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  quickReplies?: string[];
  learnedStory?: {
    title: string;
    action: string;
    result_and_metrics?: string;
  };
  learnedInsights?: string[];
  learnedDealBreakers?: string[];
  /** Cambio al perfil propuesto por Opi; se guarda solo si la persona lo confirma. */
  profileChanges?: ProfileChange[];
  profileChangesStatus?: 'pending' | 'applied' | 'dismissed';
  /** 1.6.14: modo en que respondió Opi (entrevista, mejorar CV o conversación). */
  mode?: OpiMode;
}

interface MemoryChatProps {
  preferences: UserPreferences;
  onPreferencesUpdated: (p: UserPreferences) => void;
  llmSettings?: LLMSettings | null;
  onOpenSettings?: () => void;
  className?: string;
  /** 1.6.19: "Preparar entrevista" en una postulación; Opi parte entrevistando para esa oferta. */
  startInterviewFor?: InterviewJob | null;
  onInterviewStarted?: () => void;
}

const CHAT_JOB_KEY = 'oportia_chat_job';

const ACTIONABLE_SUGGESTIONS = [
  {
    icon: Star,
    label: 'Extraer logros STAR',
    prompt: 'Hazme preguntas sobre mi mayor desafío o proyecto laboral para redactar un caso de éxito con métricas verificables bajo el método STAR.'
  },
  {
    icon: TrendingUp,
    label: 'Subir compatibilidad al 90%',
    prompt: '¿Cómo puedo adaptar y redactar mejor mis experiencias laborales para alcanzar una compatibilidad superior al 90% en las ofertas del Radar?'
  },
  {
    icon: Sparkles,
    label: 'Palabras clave ATS',
    prompt: '¿Qué competencias técnicas, verbos de acción y palabras clave críticas debería añadir a mi CV para superar los filtros ATS de los empleadores?'
  },
  {
    icon: Briefcase,
    label: 'Ofertas con mayor afinidad',
    prompt: '¿Cuáles son las vacantes laborales actualmente disponibles en Buscar empleo que presentan mayor afinidad con mi experiencia y perfil?'
  },
  {
    icon: Lightbulb,
    label: 'Mejorar resumen profesional',
    prompt: 'Ayúdame a redactar un resumen ejecutivo de 3 líneas con alto impacto, enfoque en resultados y métricas para el encabezado de mi currículum.'
  }
];

export const MemoryChat: React.FC<MemoryChatProps> = ({
  preferences,
  onPreferencesUpdated,
  llmSettings,
  onOpenSettings,
  className,
  startInterviewFor,
  onInterviewStarted
}) => {
  const toast = useToast();
  const hasKey = Boolean(llmSettings?.has_active_key);

  const DEFAULT_WELCOME_MESSAGE: ChatMessage = {
    id: 'welcome',
    role: 'assistant',
    content:
      '¡Hola! Soy Opi 👋\nPuedo ayudarte a encontrar oportunidades, analizar tu CV, preparar entrevistas y descubrir qué habilidades puedes desarrollar.\nTú decides qué hacer; yo te ayudo a organizar el camino.',
    timestamp: nowChatTime(),
    quickReplies: [
      '🎤 Entrevístame para un cargo',
      '📝 Hazme preguntas para mejorar mi CV',
      '🎯 Extraer logros STAR de mi CV',
      '📈 ¿Cómo subir mi compatibilidad con ofertas?',
      '💼 Ver ofertas top en mi Radar',
      '🎓 Recomendar cursos y capacitaciones',
      '🚫 Definir mis límites laborales'
    ]
  };

  const [messages, setMessages] = useState<ChatMessage[]>([DEFAULT_WELCOME_MESSAGE]);
  const [inputValue, setInputValue] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [showScrollBottomBtn, setShowScrollBottomBtn] = useState(false);
  // Oferta de la entrevista en curso: se envía a Opi en cada mensaje hasta que la entrevista termina.
  const [activeJob, setActiveJob] = useState<InterviewJob | null>(null);
  const [historyLoaded, setHistoryLoaded] = useState(false);

  const chatContainerRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const isFirstLoadRef = useRef(true);

  // Restore persistent conversation history from sovereign client storage
  useEffect(() => {
    // 1.6.19: si el efecto se desmonta antes de leer (React lo monta dos veces en desarrollo), esa lectura
    // tardía ya no pisa lo que se escribió después (p. ej. la oferta de una entrevista recién iniciada).
    let cancelled = false;
    getClientStore<ChatMessage[]>('oportia_chat_history').then(async (cached) => {
      const history = (cached && cached.length > 0)
        ? cached
        : await getClientStore<ChatMessage[]>('nexus_chat_history');
      const storedJob = await getClientStore<InterviewJob>(CHAT_JOB_KEY);
      if (cancelled) return;
      if (history && Array.isArray(history) && history.length > 0) {
        setMessages(history);
      }
      setActiveJob(storedJob || null);
      setHistoryLoaded(true);
      // On initial load, set internal scroll to bottom instantly WITHOUT scrolling the whole browser page
      setTimeout(() => {
        if (chatContainerRef.current) {
          chatContainerRef.current.scrollTop = chatContainerRef.current.scrollHeight;
        }
        isFirstLoadRef.current = false;
      }, 100);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const scrollToBottom = (behavior: ScrollBehavior = 'smooth') => {
    if (chatContainerRef.current) {
      chatContainerRef.current.scrollTo({
        top: chatContainerRef.current.scrollHeight,
        behavior
      });
    }
  };

  const handleContainerScroll = () => {
    if (!chatContainerRef.current) return;
    const { scrollTop, scrollHeight, clientHeight } = chatContainerRef.current;
    // Show 'scroll to bottom' button if user has scrolled up more than 120px
    const isUp = scrollHeight - scrollTop - clientHeight > 120;
    setShowScrollBottomBtn(isUp);
  };

  // Se lee el valor actual sin volver a desplazar cada vez que cambia (1.6.12: sin la advertencia de dependencias).
  const scrolledUpRef = useRef(showScrollBottomBtn);
  scrolledUpRef.current = showScrollBottomBtn;
  useEffect(() => {
    if (isFirstLoadRef.current) return;
    // Solo baja si la persona ya estaba cerca del final (no interrumpe la lectura de mensajes anteriores).
    if (!scrolledUpRef.current) {
      scrollToBottom('smooth');
    }
  }, [messages, isLoading]);

  const rememberJob = (job: InterviewJob | null) => {
    setActiveJob(job);
    saveClientStore(CHAT_JOB_KEY, job);
  };

  const handleClearHistory = async () => {
    setMessages([DEFAULT_WELCOME_MESSAGE]);
    rememberJob(null);
    await saveClientStore('oportia_chat_history', [DEFAULT_WELCOME_MESSAGE]);
    toast.info('Historial y contexto del chat reiniciados');
  };

  // Confirmar o descartar un cambio de perfil propuesto en el chat.
  const resolveProfileChange = async (msgId: string, accept: boolean) => {
    const target = messages.find((m) => m.id === msgId);
    if (!target?.profileChanges) return;
    if (accept) {
      const { profile, setProfile, preferences, setPreferences } = useAppStore.getState();
      const prefChanges = target.profileChanges.filter(isPreferenceChange);
      const profileChanges = target.profileChanges.filter((c) => !isPreferenceChange(c));
      if (profileChanges.length) {
        if (!profile) {
          toast.error('Primero sube tu CV en Mi perfil.');
          return;
        }
        await setProfile(applyProfileChanges(profile, profileChanges));
      }
      if (prefChanges.length) {
        await setPreferences(applyPreferenceChanges(preferences || DEFAULT_EMPTY_PREFERENCES, prefChanges));
      }
      toast.success(
        prefChanges.length && !profileChanges.length ? 'Listo, lo guardé' : 'Perfil actualizado',
        'Puedes revisarlo en Mi perfil (Mi CV, Qué busco o Mis logros).'
      );
    }
    const next = messages.map((m) => (m.id === msgId ? { ...m, profileChangesStatus: accept ? ('applied' as const) : ('dismissed' as const) } : m));
    setMessages(next);
    saveClientStore('oportia_chat_history', next);
  };

  const handleSend = async (textToSend?: string, interviewFor?: InterviewJob) => {
    // "Agrega X a mis habilidades", "tengo un diplomado en…", "hablo inglés…": se resuelve aquí,
    // sin IA, y Opi pide confirmación antes de modificar el perfil.
    const commandText = (textToSend || inputValue).trim();
    const changes = commandText ? parseProfileCommand(commandText) : [];
    if (changes.length && !isLoading) {
      const now = nowChatTime();
      const next: ChatMessage[] = [
        ...messages,
        { id: Math.random().toString(36).substring(2, 9), role: 'user', content: commandText, timestamp: now },
        {
          id: Math.random().toString(36).substring(2, 9),
          role: 'assistant',
          content: changes.length > 1
            ? `Entendí estos cambios para tu perfil:\n• ${changes.map(describeChange).join('\n• ')}\n\n¿Los guardo?`
            : `Entendí este cambio para tu perfil:\n• ${describeChange(changes[0])}\n\n¿Lo guardo?`,
          timestamp: now,
          profileChanges: changes,
          profileChangesStatus: 'pending'
        }
      ];
      setMessages(next);
      saveClientStore('oportia_chat_history', next);
      setInputValue('');
      setTimeout(() => scrollToBottom('smooth'), 50);
      return;
    }

    if (!hasKey) {
      if (onOpenSettings) onOpenSettings();
      toast.error('Activa la IA gratuita de Oportia o conecta tu clave en Ajustes para conversar con Opi.');
      return;
    }

    const text = (textToSend || inputValue).trim();
    if (!text || isLoading) return;

    const userMsg: ChatMessage = {
      id: Math.random().toString(36).substring(2, 9),
      role: 'user',
      content: text,
      timestamp: nowChatTime()
    };

    // Extract chronological conversation history excluding initial welcome greeting
    const history = messages
      .filter((m) => m.id !== 'welcome')
      .map((m) => ({ role: m.role, content: m.content }));

    const updatedMessages = [...messages, userMsg];
    setMessages(updatedMessages);
    saveClientStore('oportia_chat_history', updatedMessages);

    setInputValue('');
    if (textareaRef.current) {
      textareaRef.current.style.height = '44px';
    }
    setIsLoading(true);
    setShowScrollBottomBtn(false);
    setTimeout(() => scrollToBottom('smooth'), 50);

    try {
      // Se envían el perfil y las preferencias del navegador: el servidor no guarda ni lee
      // "lo que Opi sabe de ti" en su disco (antes los mezclaba entre personas).
      const job = interviewFor ?? activeJob ?? undefined;
      const res = await api.chatMemory(
        text, history, useAppStore.getState().profile ?? undefined, preferences ?? undefined,
        interviewFor ? 'entrevista' : currentOpiMode(messages), job,
        opiJobs(useAppStore.getState().jobs) // 1.6.20 (H-3): Opi ve tus ofertas guardadas
      );
      if (job && interviewEnded(res.mode)) rememberJob(null);

      const assistantMsg: ChatMessage = {
        id: Math.random().toString(36).substring(2, 9),
        role: 'assistant',
        content: res.reply,
        timestamp: nowChatTime(),
        quickReplies: res.quick_replies && res.quick_replies.length > 0 ? res.quick_replies : undefined,
        mode: res.mode,
        learnedStory: res.new_story
          ? {
              title: res.new_story.title,
              action: res.new_story.action,
              result_and_metrics: res.new_story.result_and_metrics
            }
          : undefined,
        learnedInsights: res.new_insights && res.new_insights.length > 0 ? res.new_insights : undefined,
        learnedDealBreakers:
          res.new_deal_breakers && res.new_deal_breakers.length > 0 ? res.new_deal_breakers : undefined
      };

      const finalMessages = [...updatedMessages, assistantMsg];
      setMessages(finalMessages);
      saveClientStore('oportia_chat_history', finalMessages);
      setShowScrollBottomBtn(false);
      setTimeout(() => scrollToBottom('smooth'), 50);

      if (res.preferences) {
        const oldVp = preferences?.profile_dna?.summary;
        const newVp = res.preferences?.profile_dna?.summary;
        if (newVp && newVp !== oldVp) {
          toast.success('Propuesta de Valor Actualizada', 'Tu ADN profesional ha sido calibrado.');
        }
        onPreferencesUpdated(res.preferences);
      }

      if (res.has_new_story && res.new_story?.title) {
        toast.success('Nueva Historia STAR aprendida', res.new_story.title);
      } else if (res.new_insights && res.new_insights.length > 0) {
        toast.success('Preferencia registrada en tu memoria IA');
      }
    } catch (e: any) {
      if (isAIBusyError(e)) {
        // Opi responde en el chat, durmiendo, en vez de un error genérico.
        setMessages((prev) => [
          ...prev,
          {
            id: `resting-${Date.now()}`,
            role: 'assistant',
            content: AI_BUSY_MESSAGE,
            timestamp: nowChatTime()
          } as ChatMessage
        ]);
        // Reintentar con el mismo texto: este handleSend conserva la conversación previa, así que
        // el mensaje fallido y el aviso se reemplazan en vez de duplicarse.
        toast.withAction('Opi no pudo responder ahora.', { label: 'Reintentar', onClick: () => void handleSend(text) });
      } else {
        toast.error('Error al comunicarse con Opi: ' + getHumanErrorMessage(e));
      }
    } finally {
      setIsLoading(false);
    }
  };

  // 1.6.19: al llegar desde "Preparar entrevista", Opi parte solo (cuando ya cargó el historial y hay IA).
  useEffect(() => {
    if (!startInterviewFor || !historyLoaded || !hasKey || isLoading) return;
    rememberJob(startInterviewFor);
    onInterviewStarted?.();
    void handleSend(interviewStartMessage(startInterviewFor), startInterviewFor);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startInterviewFor, historyLoaded, hasKey]);

  const historyCount = messages.filter((m) => m.id !== 'welcome').length;
  const activeMode = currentOpiMode(messages);
  const modeBanner = activeMode === 'chat' ? null : OPI_MODE_BANNER[activeMode];

  return (
    <div className={`flex flex-col rounded-3xl bg-white/[0.85] dark:bg-ink-surface/85 border border-black/[0.06] dark:border-ink-border shadow-xl backdrop-blur-xl overflow-hidden ${className || 'h-[620px] max-h-[calc(100vh-200px)] min-h-[500px]'}`}>
      
      {/* Chat Header */}
      <div className="px-4 sm:px-5 py-3.5 border-b border-black/[0.06] dark:border-ink-border bg-gray-50/70 dark:bg-ink-surface/70 flex items-center justify-between shrink-0">
        <div className="flex items-center space-x-3">
          <OpiAvatar expression={!hasKey ? 'durmiendo' : isLoading ? 'pensando' : 'saludando'} size={44} />
          <div>
            <div className="flex items-center space-x-2">
              <h3 className="font-bold text-sm text-[#1D1D1F] dark:text-gray-100">
                Opi — Tu copiloto profesional
              </h3>
              {hasKey ? (
                <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-300/60 dark:border-emerald-800/60 flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  <span>{llmSettings?.provider?.toUpperCase() || 'IA Activa'}</span>
                </span>
              ) : (
                <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-300/60 dark:border-amber-800/60 flex items-center gap-1">
                  <Lock className="w-2.5 h-2.5" />
                  <span>IA sin activar</span>
                </span>
              )}
            </div>
            <p className="text-xs text-ink-muted dark:text-ink-200 truncate max-w-[240px] sm:max-w-md">
              La IA organiza y te orienta. Tú decides tu camino.
            </p>
          </div>
        </div>

        <div className="flex items-center space-x-2 shrink-0">
          {historyCount > 0 && (
            <span
              className="hidden md:inline-flex items-center space-x-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-brand-50 dark:bg-brand-950/40 text-brand-700 dark:text-brand-300 border border-brand-200/60 dark:border-brand-800/60"
              title="El asistente mantiene el contexto completo de preguntas y respuestas de esta conversación"
            >
              <Brain className="w-3 h-3 shrink-0" />
              <span>Memoria activa ({historyCount} turnos)</span>
            </span>
          )}

          {historyCount > 0 && (
            <button
              type="button"
              onClick={handleClearHistory}
              aria-label="Reiniciar conversación y comenzar nuevo tema"
              className="min-h-[44px] px-3 py-1 rounded-xl text-ink-muted hover:text-ink dark:hover:text-white hover:bg-gray-100 dark:hover:bg-ink-raised text-xs font-medium transition flex items-center space-x-1 cursor-pointer focus-visible:ring-2 focus-visible:ring-brand-500/40 focus-visible:outline-none"
              title="Reiniciar conversación y comenzar un nuevo tema"
            >
              <RotateCcw className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">Limpiar chat</span>
            </button>
          )}

          <div className="text-right hidden sm:block shrink-0 border-l border-black/10 dark:border-white/10 pl-3">
            <span className="text-xs font-medium text-ink-muted">Madurez:</span>
            <span className="ml-1 font-bold text-brand-700 dark:text-brand-400 text-xs">
              {preferences.memory_stats?.maturity_percentage || 0}%
            </span>
          </div>
        </div>
      </div>

      {/* Main Content Area (Messages OR API Key Lock Screen) */}
      {!hasKey ? (
        /* GATED LOCK SCREEN: Active API Key Required + Zero-Knowledge Guarantee */
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-4 my-auto animate-fade-in max-w-md mx-auto">
          <OpiAvatar expression="durmiendo" size={120} decorative />

          <div className="space-y-1.5">
            <h4 className="text-base font-bold text-ink dark:text-white">
              Opi necesita IA para conversar
            </h4>
            <p className="text-xs text-ink-muted leading-relaxed">
              Para conversar en vivo, extraer logros STAR con métricas y orientar tu desarrollo profesional, el copiloto necesita estar conectado a un motor de inteligencia artificial.
            </p>
          </div>

          {llmSettings?.shared_ai?.available && !llmSettings?.has_own_key ? (
            /* IA gratuita disponible: se activa aquí mismo, con el aviso de privacidad */
            <div className="w-full text-left">
              <SharedAICard />
            </div>
          ) : (
          <>
          {/* Security & Sovereign Storage Guarantee Box */}
          <div className="w-full text-left p-4 rounded-2xl bg-brand-50/80 dark:bg-brand-950/40 border border-brand-200/80 dark:border-brand-900/60 space-y-2 text-xs text-brand-950 dark:text-brand-200">
            <div className="flex items-center space-x-2 font-bold text-brand-700 dark:text-brand-300">
              <ShieldCheck className="w-4 h-4 text-brand-700 dark:text-brand-400 shrink-0" />
              <span>Tu privacidad</span>
            </div>
            <p className="text-xs text-brand-900/90 dark:text-brand-200/90 leading-relaxed">
              <strong>Tu clave de API no se guarda en nuestros servidores</strong> ni se comparte con terceros: queda cifrada en tu equipo, igual que tu CV y tus conversaciones con Opi. Puedes descargar o borrar tus datos en Ajustes → Privacidad & Datos.
            </p>
          </div>

          {/* Actions */}
          <div className="w-full space-y-2.5 pt-1">
            <button
              type="button"
              onClick={onOpenSettings}
              className="w-full min-h-[44px] px-5 py-2.5 rounded-2xl bg-brand-600 hover:bg-brand-700 text-white font-semibold text-xs shadow-md shadow-brand-500/20 transition active:scale-95 flex items-center justify-center space-x-2 cursor-pointer focus-visible:ring-2 focus-visible:ring-brand-500/40 focus-visible:outline-none"
            >
              <KeyRound className="w-4 h-4" />
              <span>Activar IA en Ajustes</span>
            </button>

            <a
              href="https://aistudio.google.com/app/apikey"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center space-x-1.5 text-xs font-medium text-brand-700 dark:text-brand-400 hover:underline pt-1"
            >
              <span>Obtener clave gratis en Google AI Studio (Gemini)</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
          </>
          )}
        </div>
      ) : (
        /* ACTIVE MESSAGES SCROLL AREA */
        <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden">
          <div
            ref={chatContainerRef}
            onScroll={handleContainerScroll}
            className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 min-h-0"
          >
            {messages.map((msg) => {
              const isUser = msg.role === 'user';
              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${isUser ? 'items-end' : 'items-start'} space-y-1.5`}
                >
                  <div
                    className={`max-w-[88%] sm:max-w-[80%] rounded-2xl px-4 py-3 text-xs leading-relaxed shadow-xs transition ${
                      isUser
                        ? 'bg-brand-600 text-white rounded-tr-none'
                        : 'bg-gray-100/95 dark:bg-ink-raised/95 text-ink dark:text-gray-100 rounded-tl-none border border-black/[0.06] dark:border-ink-border'
                    }`}
                  >
                    <div className="whitespace-pre-wrap">{msg.content}</div>
                    <div
                      className={`text-[12px] mt-1.5 text-right ${
                        isUser ? 'text-brand-100' : 'text-ink-muted'
                      }`}
                    >
                      {formatChatTime(msg.timestamp)}
                    </div>
                  </div>

                  {msg.profileChanges && (
                    <div className="w-full max-w-[88%] sm:max-w-[80%] flex flex-wrap items-center gap-2">
                      {msg.profileChangesStatus === 'pending' ? (
                        <>
                          <button
                            type="button"
                            onClick={() => resolveProfileChange(msg.id, true)}
                            className="min-h-[40px] px-3.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold cursor-pointer focus-visible:ring-2 focus-visible:ring-brand-500/40 focus-visible:outline-none"
                          >
                            Sí, guardar en mi perfil
                          </button>
                          <button
                            type="button"
                            onClick={() => resolveProfileChange(msg.id, false)}
                            className="min-h-[40px] px-3.5 rounded-xl border border-gray-300 dark:border-ink-line text-xs font-semibold text-ink dark:text-white hover:bg-gray-50 dark:hover:bg-ink-hover cursor-pointer focus-visible:ring-2 focus-visible:ring-brand-500/40 focus-visible:outline-none"
                          >
                            No, dejarlo así
                          </button>
                        </>
                      ) : (
                        <span className="text-xs font-semibold text-gray-600 dark:text-ink-200" role="status">
                          {msg.profileChangesStatus === 'applied' ? '✓ Guardado en tu perfil' : 'No se hicieron cambios'}
                        </span>
                      )}
                    </div>
                  )}

                  {/* Detected STAR Story Badge Card */}
                  {msg.learnedStory && (
                    <div className="w-full max-w-[88%] sm:max-w-[80%] rounded-2xl p-3.5 bg-amber-50/90 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-800/60 text-xs text-amber-900 dark:text-amber-200 space-y-1.5 animate-fade-in shadow-xs">
                      <div className="flex items-center space-x-1.5 font-bold text-xs text-amber-700 dark:text-amber-300">
                        <Star className="w-4 h-4 fill-amber-500 text-amber-500 shrink-0" />
                        <span>¡Caso de éxito extraído y guardado en memoria!</span>
                      </div>
                      <div className="font-semibold text-ink dark:text-white text-xs">
                        {msg.learnedStory.title}
                      </div>
                      {msg.learnedStory.result_and_metrics && (
                        <p className="text-xs text-ink-muted dark:text-gray-300">
                          <strong className="text-amber-600 dark:text-amber-400 font-semibold">Métrica: </strong>
                          {msg.learnedStory.result_and_metrics}
                        </p>
                      )}
                    </div>
                  )}

                  {/* Detected Insights Badge */}
                  {msg.learnedInsights && msg.learnedInsights.length > 0 && (
                    <div className="w-full max-w-[88%] sm:max-w-[80%] rounded-2xl p-3 bg-teal-50/90 dark:bg-teal-950/30 border border-teal-200/60 dark:border-teal-800/60 text-xs text-teal-900 dark:text-teal-200 space-y-1 animate-fade-in">
                      <div className="flex items-center space-x-1.5 font-bold text-brand-700 dark:text-brand-300">
                        <Lightbulb className="w-3.5 h-3.5 text-brand-700 dark:text-brand-300" />
                        <span>Regla de afinidad aprendida:</span>
                      </div>
                      {msg.learnedInsights.map((ins, i) => (
                        <div key={i} className="text-ink-muted dark:text-gray-300 ml-4 list-disc">
                          • {ins}
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Detected Deal-Breakers Badge */}
                  {msg.learnedDealBreakers && msg.learnedDealBreakers.length > 0 && (
                    <div className="w-full max-w-[88%] sm:max-w-[80%] rounded-2xl p-3 bg-rose-50/90 dark:bg-rose-950/30 border border-rose-200/60 dark:border-rose-800/60 text-xs text-rose-900 dark:text-rose-200 space-y-1 animate-fade-in">
                      <div className="flex items-center space-x-1.5 font-bold text-rose-700 dark:text-rose-300">
                        <ShieldAlert className="w-3.5 h-3.5 text-rose-500" />
                        <span>Límite / Deal-Breaker innegociable registrado:</span>
                      </div>
                      {msg.learnedDealBreakers.map((db_item, i) => (
                        <div key={i} className="text-ink-muted dark:text-gray-300 ml-4 list-disc">
                          • {db_item}
                        </div>
                      ))}
                    </div>
                  )}
                  {/* Proactive Quick Reply Chips */}
                  {!isUser && msg.quickReplies && msg.quickReplies.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1.5 max-w-[95%] animate-fade-in">
                      {msg.quickReplies.map((qr, qIdx) => (
                        <button
                          key={qIdx}
                          type="button"
                          onClick={() => handleSend(qr)}
                          disabled={isLoading}
                          className="min-h-[44px] px-3.5 py-1.5 rounded-full bg-brand-50/90 dark:bg-brand-950/50 hover:bg-brand-100 dark:hover:bg-brand-900/60 text-brand-700 dark:text-brand-300 border border-brand-200/80 dark:border-brand-800/60 text-xs font-semibold transition active:scale-95 shadow-2xs flex items-center space-x-1.5 cursor-pointer disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-brand-500/40 focus-visible:outline-none"
                        >
                          <span className="text-xs">💬</span>
                          <span>{qr}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}

            {isLoading && (
              <div className="flex items-center space-x-2 text-ink-muted dark:text-ink-200 text-xs py-2 animate-pulse">
                <OpiAvatar expression="pensando" size={32} decorative />
                <span>Opi está analizando tu consulta y organizando recomendaciones...</span>
              </div>
            )}
          </div>

          {/* Floating 'Ir al final' pill when scrolled up */}
          {showScrollBottomBtn && (
            <button
              type="button"
              onClick={() => {
                scrollToBottom('smooth');
                setShowScrollBottomBtn(false);
              }}
              aria-label="Ir a los últimos mensajes"
              className="absolute bottom-3 left-1/2 -translate-x-1/2 min-h-[44px] px-3.5 py-1.5 rounded-full bg-brand-500/95 hover:bg-brand-600 text-white text-xs font-semibold shadow-lg backdrop-blur-md transition-all active:scale-95 flex items-center space-x-1.5 z-10 animate-fade-in cursor-pointer border border-white/20 focus-visible:ring-2 focus-visible:ring-brand-500/40 focus-visible:outline-none"
            >
              <ChevronDown className="w-3.5 h-3.5 animate-bounce" />
              <span>Ir a los últimos mensajes</span>
            </button>
          )}
        </div>
      )}

      {/* Suggested Prompt Pills (Only active when key is configured) */}
      {hasKey && (
        <div className="px-3.5 sm:px-4 py-2 border-t border-black/[0.06] dark:border-ink-border bg-gray-50/60 dark:bg-ink-surface/60 overflow-x-auto no-scrollbar flex items-center space-x-2 shrink-0">
          <span className="text-xs font-bold uppercase tracking-wider text-ink-muted shrink-0 flex items-center gap-1">
            <Sparkles className="w-3 h-3 text-brand-700 dark:text-brand-300" />
            <span>Sugerencias:</span>
          </span>
          {ACTIONABLE_SUGGESTIONS.map((item, i) => {
            const IconComp = item.icon;
            return (
              <button
                key={i}
                type="button"
                onClick={() => handleSend(item.prompt)}
                disabled={isLoading}
                className="min-h-[44px] px-3.5 py-1.5 rounded-full text-xs font-medium bg-white dark:bg-ink-raised text-ink dark:text-white border border-black/[0.06] dark:border-ink-border hover:border-brand-500 hover:text-brand-600 dark:hover:text-brand-400 transition whitespace-nowrap shrink-0 shadow-2xs disabled:opacity-50 active:scale-95 cursor-pointer flex items-center space-x-1.5 focus-visible:ring-2 focus-visible:ring-brand-500/40 focus-visible:outline-none"
                title={item.prompt}
              >
                <IconComp className="w-3.5 h-3.5 text-brand-700 shrink-0 dark:text-brand-300" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Chat Input Box */}
      <div className="p-3 sm:p-4 border-t border-black/[0.06] dark:border-ink-border bg-white/95 dark:bg-ink-surface/95 shrink-0">
        {!hasKey ? (
          <div className="flex flex-col sm:flex-row items-center justify-between gap-2 p-2.5 rounded-2xl bg-gray-100/70 dark:bg-ink-raised/60 border border-black/[0.06] dark:border-ink-border text-xs text-ink-muted">
            <div className="flex items-center space-x-2">
              <Lock className="w-4 h-4 text-amber-500 shrink-0" />
              <span>Chat en pausa. Activa la IA gratuita o conecta tu clave en Ajustes.</span>
            </div>
            <button
              type="button"
              onClick={onOpenSettings}
              className="min-h-[44px] px-4 py-1.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white font-semibold text-xs shadow-xs transition shrink-0 cursor-pointer active:scale-95 focus-visible:ring-2 focus-visible:ring-brand-500/40 focus-visible:outline-none"
            >
              Activar IA
            </button>
          </div>
        ) : (
          <>
          {modeBanner && (
            <div role="status" className="mb-2 flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-brand-50 dark:bg-brand-950/40 border border-brand-200/70 dark:border-brand-800/60 text-xs">
              <span className="text-ink dark:text-gray-100">
                <strong>{modeBanner.label}</strong>
                {activeMode === 'entrevista' && activeJob && (
                  <span className="font-semibold"> · {activeJob.title} en {activeJob.company}</span>
                )}{' '}
                <span className="text-gray-600 dark:text-gray-300">{modeBanner.hint}</span>
              </span>
              <button
                type="button"
                onClick={() => handleSend(modeBanner.stop)}
                disabled={isLoading}
                className="shrink-0 min-h-[32px] px-3 rounded-lg font-semibold text-brand-700 dark:text-brand-300 hover:bg-brand-100 dark:hover:bg-brand-900/50 focus-visible:ring-2 focus-visible:ring-brand-500/40 focus-visible:outline-none cursor-pointer disabled:opacity-40"
              >
                {modeBanner.stop}
              </button>
            </div>
          )}
          <div className="flex items-end space-x-2">
            <div className="relative flex-1">
              <textarea
                ref={textareaRef}
                value={inputValue}
                onChange={(e) => {
                  setInputValue(e.target.value);
                  if (textareaRef.current) {
                    textareaRef.current.style.height = 'auto';
                    textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 120)}px`;
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleSend();
                  }
                }}
                placeholder="Escribe a Opi: consulta ofertas, comparte un logro o define condiciones... (Enter para enviar)"
                rows={1}
                disabled={isLoading}
                aria-label="Mensaje para el copiloto Opi"
                className="w-full max-h-32 min-h-[44px] px-4 py-3 rounded-2xl bg-gray-100/90 dark:bg-ink-raised/90 border border-black/[0.06] dark:border-ink-border focus:border-brand-500 dark:focus:border-brand-500 focus:outline-hidden text-xs resize-none placeholder-gray-400 dark:placeholder-ink-300 transition leading-relaxed text-ink dark:text-white"
              />
            </div>

            <button
              type="button"
              onClick={() => handleSend()}
              disabled={!inputValue.trim() || isLoading}
              aria-label="Enviar mensaje a Opi"
              className="min-h-[44px] min-w-[44px] rounded-2xl bg-brand-600 hover:bg-brand-700 dark:bg-brand dark:hover:bg-brand-700 disabled:opacity-40 disabled:cursor-not-allowed text-white flex items-center justify-center shrink-0 shadow-md shadow-brand/20 transition cursor-pointer active:scale-95 focus-visible:ring-2 focus-visible:ring-brand-500/40 focus-visible:outline-none"
              title="Enviar mensaje a Opi"
            >
              <Send className="w-4 h-4" />
            </button>
          </div>
          </>
        )}
      </div>

    </div>
  );
};
