/** 1.6.15: Buscar empleo carga solo ofertas según tu perfil y experiencia. */
import { describe, it, expect } from 'vitest';
import { shouldAutoLoadOffers } from '../utils/autoSearch';
import { profileSearchTerms } from '../utils/profileKeywords';
import type { CandidateProfile } from '../types';

describe('shouldAutoLoadOffers', () => {
  const base = { hasCv: true, lastAutoDay: null as string | null, today: '2026-12-04' };
  it('carga al entrar si tienes CV y hoy no se ha cargado', () => {
    expect(shouldAutoLoadOffers(base)).toBe(true);
    expect(shouldAutoLoadOffers({ ...base, lastAutoDay: '2026-12-03' })).toBe(true);
  });
  it('una sola vez al día, aunque el radar parezca vacío mientras la app termina de cargar', () => {
    expect(shouldAutoLoadOffers({ ...base, lastAutoDay: '2026-12-04' })).toBe(false);
  });
  it('sin CV no carga (no hay perfil para elegir)', () => {
    expect(shouldAutoLoadOffers({ ...base, hasCv: false })).toBe(false);
  });
});

describe('profileSearchTerms con experiencia y lo que buscas', () => {
  it('incluye tus cargos recientes y los cargos de "Qué busco"', () => {
    const profile = { primary_profession: 'TENS', keywords: [], secondary_professions: [], technical_skills: ['Curaciones'],
      experiences: [{ role: 'TENS Urgencia' }, { role: 'Auxiliar de farmacia' }] } as unknown as CandidateProfile;
    const terms = profileSearchTerms(profile, 15, ['TENS de pabellón']);
    expect(terms).toEqual(expect.arrayContaining(['TENS', 'TENS de pabellón', 'TENS Urgencia', 'Auxiliar de farmacia', 'Curaciones']));
    // Lo que buscas va antes que las habilidades (pesa más en la búsqueda).
    expect(terms.indexOf('TENS de pabellón')).toBeLessThan(terms.indexOf('Curaciones'));
  });
});

describe('mergeSearchResults (1.6.15)', () => {
  it('una oferta que ya tenía porcentaje lo conserva al volver a buscar (no se gasta IA de nuevo)', async () => {
    const { mergeSearchResults } = await import('../utils/autoSearch');
    const old = [
      { id: 'a', title: 'A', status: 'discovered', fit_score: 91, fit_profile_key: 'k1', fit_scored_at: '2026-12-04' },
      { id: 't', title: 'T', status: 'applied' }
    ] as any[];
    const found = [{ id: 'a', title: 'A nueva', status: 'discovered' }, { id: 'b', title: 'B', status: 'discovered' }] as any[];
    const out = mergeSearchResults(old, found);
    expect(out.map((j) => j.id)).toEqual(['t', 'a', 'b']);
    expect(out[1]).toMatchObject({ title: 'A nueva', fit_score: 91, fit_profile_key: 'k1' });
    expect(out[2].fit_score).toBeUndefined();
  });
});
