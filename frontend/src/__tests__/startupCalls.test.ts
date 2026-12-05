import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useAppStore } from '../state/useAppStore';
import { api } from '../api';
import { shouldCheckLegacyExport, markLegacyExportChecked, LEGACY_CHECKED_KEY } from '../utils/legacyExport';

// 1.6.19: al abrir la app se pedía /api/settings 2–3 veces y /api/legacy-export en cada visita.
describe('Llamadas al abrir la app', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it('pedidos simultáneos del estado de la IA gratuita usan una sola llamada', async () => {
    let release: (v: unknown) => void = () => {};
    const spy = vi.spyOn(api, 'getSettings').mockImplementation(() => new Promise((r) => { release = r; }) as never);
    const { refreshSharedAI } = useAppStore.getState();
    const all = Promise.all([refreshSharedAI(), refreshSharedAI(), refreshSharedAI()]);
    release({ shared_ai: { available: true } });
    await all;
    expect(spy).toHaveBeenCalledTimes(1);
    // Terminada la anterior, una nueva consulta sí vuelve a preguntar.
    spy.mockResolvedValue({ shared_ai: { available: true } } as never);
    await refreshSharedAI();
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('la migración de datos antiguos se revisa una sola vez por navegador', () => {
    expect(shouldCheckLegacyExport(null)).toBe(true);
    expect(shouldCheckLegacyExport({ name: 'Candidato' })).toBe(true);
    expect(shouldCheckLegacyExport({ name: 'Ana Pérez' })).toBe(false);
    markLegacyExportChecked();
    expect(localStorage.getItem(LEGACY_CHECKED_KEY)).toBe('1');
    expect(shouldCheckLegacyExport(null)).toBe(false);
  });
});
