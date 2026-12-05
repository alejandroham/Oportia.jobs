/** 1.6.15: Buscar empleo trae solo ofertas según tu perfil y experiencia (desde el índice diario, sin IA). */
export const AUTO_SEARCH_DAY_KEY = 'oportia_auto_search_day';

/** Una vez al día y solo con CV. No mira el radar: al entrar, la app puede no haber terminado de cargarlo. */
export function shouldAutoLoadOffers(s: { hasCv: boolean; lastAutoDay: string | null; today: string }): boolean {
  return s.hasCv && s.lastAutoDay !== s.today;
}

/** Día local (Chile) en formato AAAA-MM-DD. */
export const localDay = (d: Date = new Date()): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/**
 * Junta lo que ya tenías con lo que trajo la búsqueda: tus postulaciones primero, luego las ofertas encontradas.
 * Si una oferta encontrada ya tenía porcentaje de compatibilidad, lo conserva (antes se perdía y la IA
 * volvía a calcularlo, gastando cupo). Si tu perfil cambió, el aviso de "desactualizado" sigue funcionando.
 */
export function mergeSearchResults<T extends { id: string; status?: string; fit_score?: number; fit_profile_key?: string; fit_scored_at?: string }>(current: T[], found: T[]): T[] {
  const tracked = current.filter((j) => j.status && j.status !== 'discovered');
  const trackedIds = new Set(tracked.map((j) => j.id));
  const previous = new Map(current.map((j) => [j.id, j]));
  const fresh = found
    .filter((j) => !trackedIds.has(j.id))
    .map((j) => {
      const before = previous.get(j.id);
      return before?.fit_score != null && j.fit_score == null
        ? { ...j, fit_score: before.fit_score, fit_profile_key: before.fit_profile_key, fit_scored_at: before.fit_scored_at }
        : j;
    });
  return [...tracked, ...fresh];
}
