import { describe, it, expect } from 'vitest';
import { parseProfileCommand, applyProfileChanges, describeChange } from '../utils/profileCommands';
import { suggestKeywords, getProfileLinks } from '../utils/profileKeywords';
import type { CandidateProfile } from '../types';

const base: CandidateProfile = {
  name: 'Paula', headline: 'Técnico en Enfermería', primary_profession: 'Técnico en Enfermería', years_of_experience: 6,
  technical_skills: ['Curaciones'], soft_skills: [], languages: {}, experiences: [], education: [], certifications: []
};

describe('Cambios al perfil desde el chat', () => {
  it('habilidades: "agrega Excel avanzado y SAP a mis habilidades"', () => {
    const c = parseProfileCommand('Opi, agrega Excel avanzado y SAP a mis habilidades');
    expect(c).toEqual([{ kind: 'skills', values: ['Excel avanzado', 'SAP'] }]);
    const p = applyProfileChanges(base, c);
    expect(p.technical_skills).toEqual(['Curaciones', 'Excel avanzado', 'SAP']);
  });

  it('no duplica habilidades existentes (sin importar mayúsculas/tildes)', () => {
    const p = applyProfileChanges(base, parseProfileCommand('añade curaciones a mis habilidades'));
    expect(p.technical_skills).toEqual(['Curaciones']);
  });

  it('palabras clave y habilidades blandas', () => {
    expect(parseProfileCommand('agrega IAAS a mis palabras clave')[0]).toEqual({ kind: 'keywords', values: ['IAAS'] });
    expect(parseProfileCommand('suma liderazgo a mis habilidades blandas')[0]).toEqual({ kind: 'soft_skills', values: ['Liderazgo'] });
  });

  it('diplomado y curso van a certificaciones', () => {
    const c = parseProfileCommand('Tengo un diplomado en Gestión en Salud de la Universidad de Chile');
    expect(c).toEqual([{ kind: 'certifications', values: ['Diplomado en Gestión en Salud'] }]);
    expect(parseProfileCommand('terminé un curso de Excel avanzado')[0].kind).toBe('certifications');
  });

  it('un segundo título va a educación', () => {
    const c = parseProfileCommand('Tengo un título de Técnico en Administración del IP Santo Tomás');
    expect(c[0].kind).toBe('education');
    const p = applyProfileChanges(base, c);
    expect(p.education).toHaveLength(1);
    expect(describeChange(c[0])).toContain('Técnico en Administración');
  });

  it('idiomas con nivel', () => {
    expect(parseProfileCommand('hablo inglés intermedio')[0]).toEqual({ kind: 'language', language: 'Inglés', level: 'Intermedio' });
    expect(parseProfileCommand('manejo portugués nivel básico')[0]).toEqual({ kind: 'language', language: 'Portugués', level: 'Básico' });
  });

  it('enlaces con nombre', () => {
    const c = parseProfileCommand('mi linkedin es linkedin.com/in/paula-rojas');
    expect(c[0]).toEqual({ kind: 'link', link: { label: 'LinkedIn', url: 'https://linkedin.com/in/paula-rojas' } });
    const p = applyProfileChanges(base, c);
    expect(getProfileLinks(p)).toEqual([{ label: 'LinkedIn', url: 'https://linkedin.com/in/paula-rojas' }]);
    expect(parseProfileCommand('agrega mi portafolio https://paula.cl')[0]).toMatchObject({ kind: 'link', link: { label: 'Portafolio' } });
  });

  it('profesión adicional', () => {
    expect(parseProfileCommand('también soy técnico en administración')[0]).toEqual({ kind: 'profession', value: 'Técnico en administración' });
  });

  it('una pregunta normal no se interpreta como cambio', () => {
    expect(parseProfileCommand('¿Cómo mejoro mi CV para un cargo de urgencia?')).toEqual([]);
    expect(parseProfileCommand('Hola Opi')).toEqual([]);
  });
});

describe('Palabras clave sugeridas', () => {
  it('sugiere términos de salud para una TENS y omite los que ya tiene', () => {
    const s = suggestKeywords({ ...base, technical_skills: ['Curaciones'] });
    expect(s).toContain('Signos vitales');
    expect(s).not.toContain('Curaciones');
  });
  it('sugiere términos de informática para soporte TI', () => {
    expect(suggestKeywords({ ...base, headline: 'Encargado de Informática', primary_profession: 'Encargado de Informática' })).toContain('Mesa de ayuda');
  });
});

// 1.6.13 (QA-012): sin IA, Opi separa cada dato de un mensaje en vez de guardar solo el primero o mezclarlos.
describe('parseProfileCommand separa entidades', () => {
  it('dos idiomas en una frase', () => {
    expect(parseProfileCommand('hablo inglés avanzado y portugués básico')).toEqual([
      { kind: 'language', language: 'Inglés', level: 'Avanzado' },
      { kind: 'language', language: 'Portugués', level: 'Básico' }
    ]);
  });
  it('dos cursos o títulos son dos registros', () => {
    expect(parseProfileCommand('tengo un diplomado en Gestión en Salud y un curso de Excel avanzado')).toEqual([
      { kind: 'certifications', values: ['Diplomado en Gestión en Salud', 'Curso de Excel avanzado'] }
    ]);
    expect(parseProfileCommand('tengo licencia de conducir clase B y un curso de grúa horquilla')[0]).toEqual({
      kind: 'certifications', values: ['Licencia de conducir clase B', 'Curso de grúa horquilla']
    });
  });
  it('separa habilidades técnicas de blandas', () => {
    expect(parseProfileCommand('Agrega Python, Excel y trabajo en equipo a mis habilidades')).toEqual([
      { kind: 'skills', values: ['Python', 'Excel'] },
      { kind: 'soft_skills', values: ['Trabajo en equipo'] }
    ]);
  });
  it('varios pedidos en un mensaje', () => {
    expect(parseProfileCommand('agrega SAP a mis habilidades, y también busco trabajo de bodeguero')).toEqual([
      { kind: 'skills', values: ['SAP'] },
      { kind: 'target_role', action: 'add', value: 'Bodeguero' }
    ]);
    expect(parseProfileCommand('Hablo inglés intermedio. Tengo un curso de primeros auxilios.')).toEqual([
      { kind: 'language', language: 'Inglés', level: 'Intermedio' },
      { kind: 'certifications', values: ['Curso de primeros auxilios'] }
    ]);
    expect(parseProfileCommand('quita capataz de lo que busco y agrega jefe de obra a lo que busco')).toEqual([
      { kind: 'target_role', action: 'remove', value: 'Capataz' },
      { kind: 'target_role', action: 'add', value: 'Jefe de obra' }
    ]);
  });
  it('no corta una habilidad que parece verbo', () => {
    expect(parseProfileCommand('agrega Excel y manejo de grúa a mis habilidades')).toEqual([{ kind: 'skills', values: ['Excel', 'Manejo de grúa'] }]);
  });
});
