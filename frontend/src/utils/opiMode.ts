import type { OpiMode } from '../types';

/** 1.6.14: el modo vigente es el último que devolvió Opi (los mensajes sin modo, como los cambios al perfil, no lo cortan). */
export function currentOpiMode(messages: Array<{ role: string; mode?: OpiMode }>): OpiMode {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role === 'assistant' && m.mode) return m.mode;
  }
  return 'chat';
}

/** Aviso sobre la caja de texto mientras dura un modo, y la frase que lo termina. */
export const OPI_MODE_BANNER: Record<Exclude<OpiMode, 'chat'>, { label: string; hint: string; stop: string }> = {
  entrevista: { label: '🎤 Simulación de entrevista', hint: 'Opi hace una pregunta a la vez y te dice cómo mejorar tu respuesta.', stop: 'Terminar entrevista' },
  mejorar_cv: { label: '📝 Mejorando tu CV', hint: 'Opi pregunta por lo que falta y te propone cómo escribirlo.', stop: 'Terminar' }
};
