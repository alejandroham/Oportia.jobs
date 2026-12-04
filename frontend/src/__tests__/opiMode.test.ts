import { describe, it, expect } from 'vitest';
import { currentOpiMode, OPI_MODE_BANNER } from '../utils/opiMode';

describe('currentOpiMode (1.6.14)', () => {
  it('sin mensajes de Opi con modo, es una conversación normal', () => {
    expect(currentOpiMode([])).toBe('chat');
    expect(currentOpiMode([{ role: 'assistant' }, { role: 'user' }])).toBe('chat');
  });
  it('sigue en la entrevista aunque haya un cambio de perfil entremedio', () => {
    expect(currentOpiMode([{ role: 'assistant', mode: 'entrevista' }, { role: 'user' }, { role: 'assistant' }])).toBe('entrevista');
  });
  it('vale el último modo que devolvió Opi', () => {
    expect(currentOpiMode([{ role: 'assistant', mode: 'entrevista' }, { role: 'assistant', mode: 'chat' }])).toBe('chat');
    expect(currentOpiMode([{ role: 'assistant', mode: 'chat' }, { role: 'assistant', mode: 'mejorar_cv' }])).toBe('mejorar_cv');
  });
  it('la frase para terminar coincide con la que reconoce el servidor', () => {
    expect(OPI_MODE_BANNER.entrevista.stop).toMatch(/^Terminar/);
    expect(OPI_MODE_BANNER.mejorar_cv.stop).toMatch(/^Terminar/);
  });
});
