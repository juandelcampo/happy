// Sonidos de los menús: un toque apagado al pasar de una opción a otra y uno
// más grave al aceptar. Sintetizados (madera golpeada, corta). El contexto se
// crea con el primer gesto; antes, no suena nada.

import { bus } from './audio/mixer.ts';
import { settings } from './settings.ts';

let ctx: AudioContext | null = null;
let out: GainNode | null = null;
let last = 0;

function context(): AudioContext | null {
  if (!ctx) {
    try {
      ctx = new AudioContext();
      out = bus(ctx, 'interfaz', ctx.destination);
    } catch {
      return null;
    }
  }
  if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
  return ctx.state === 'running' ? ctx : null;
}

function knock(freq: number, gain: number, decay: number): void {
  const c = context();
  const v = gain * settings.volume * settings.sfx;
  if (!c || v <= 0.001) return;
  const t = c.currentTime;
  const o = c.createOscillator();
  o.type = 'sine';
  o.frequency.setValueAtTime(freq * 1.6, t);
  o.frequency.exponentialRampToValueAtTime(freq, t + 0.02);
  const f = c.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.value = freq * 3;
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(v, t + 0.004);
  g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
  o.connect(f).connect(g).connect(out ?? c.destination);
  o.start(t);
  o.stop(t + decay + 0.02);
}

/** Pasar de una opción a otra. */
export function uiMove(): void {
  const now = performance.now();
  if (now - last < 40) return; // barrer el mouse por el menú no hace ruido de más
  last = now;
  knock(620 + Math.random() * 40, 0.05, 0.09);
}

/** Aceptar. */
export function uiSelect(): void {
  knock(300, 0.1, 0.22);
}

/** Que el contexto ya exista (llamar desde un gesto). */
export function uiUnlock(): void {
  context();
}
