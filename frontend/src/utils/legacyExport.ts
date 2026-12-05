import type { CandidateProfile } from '../types';

/**
 * 1.6.19: /api/legacy-export trae datos que versiones antiguas guardaban en el disco del servidor.
 * Antes se preguntaba en cada visita sin nombre en el perfil; ahora una sola vez por navegador
 * (se marca después de importar; si la importación falla, se vuelve a intentar en la próxima visita).
 */
export const LEGACY_CHECKED_KEY = 'oportia_legacy_export_checked';

export function shouldCheckLegacyExport(profile: Pick<CandidateProfile, 'name'> | null | undefined): boolean {
  if (localStorage.getItem(LEGACY_CHECKED_KEY) === '1') return false;
  const name = (profile?.name || '').trim().toLowerCase();
  return !name || name === 'candidato';
}

export function markLegacyExportChecked(): void {
  localStorage.setItem(LEGACY_CHECKED_KEY, '1');
}
