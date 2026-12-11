// El susurro (Juan, 2026-12-11): muy lejos de la piedra, en el aire que ella
// suelta, a veces hay algo más. Bajito, en un oído o en el otro, sin que se
// entienda nada: que uno dude de si lo oyó. Al revés que la respiración
// (stoneBreath.ts), se oye de espaldas a ella; al darse vuelta, se calla.
// Nunca en bucle: pedazos sueltos de la grabación, con silencios desparejos.

import { P } from '../config.ts';
import { lerp, smoothstep } from '../player/state.ts';

/** 0..1: cuánto se oye. `away`: lo lejos que está; `facing`: −1 de espaldas a ella, 1 mirándola. */
export function whisperLevel(away: number, facing: number): number {
  return smoothstep(0.45, 1, away) * (1 - smoothstep(-0.3, 0.6, facing));
}

export class StoneWhisper {
  private ctx: AudioContext;
  private level: GainNode;
  private dull: BiquadFilterNode;
  private buffer: AudioBuffer | null = null;
  private trim = 1;
  private heard = 0;
  /** Cuántas respiraciones faltan para el próximo. */
  private wait = 1;
  private lastAt = -1;
  private side = Math.random() < 0.5 ? -1 : 1;

  constructor(ctx: AudioContext, out: AudioNode) {
    this.ctx = ctx;
    this.level = ctx.createGain();
    this.level.gain.value = 0;
    // Sin el filo de las eses.
    this.dull = ctx.createBiquadFilter();
    this.dull.type = 'lowpass';
    this.dull.frequency.value = 6000;
    this.dull.Q.value = 0.4;
    this.dull.connect(this.level).connect(out);
  }

  /** La grabación, y por cuánto multiplicarla para que quede a su nivel. */
  load(buffer: AudioBuffer, trim: number): void {
    this.buffer = buffer;
    this.trim = trim;
  }

  /** Por cuadro. */
  update(away: number, facing: number): void {
    this.heard = P.stoneWhisper * whisperLevel(away, facing);
    this.level.gain.setTargetAtTime(this.heard, this.ctx.currentTime, 0.25);
  }

  /** La piedra suelta el aire en `at` (s del reloj de audio). */
  exhale(at: number): void {
    const buf = this.buffer;
    // (Si no se oiría, no se gasta: espera a que uno le dé la espalda.)
    if (!buf || this.heard < 0.02 || --this.wait > 0) return;
    this.wait = 1 + Math.floor(Math.random() * 2);
    const now = this.ctx.currentTime;
    const start = Math.max(now, at) + 0.1 + Math.random() * 0.4;
    const rate = 0.72 + Math.random() * 0.14; // más lento y más grave
    const dur = 1.3 + Math.random() * 1.2;
    // Otro pedazo que el de recién.
    const room = Math.max(0, buf.duration - dur * rate);
    let from = Math.random() * room;
    if (this.lastAt >= 0 && Math.abs(from - this.lastAt) < room * 0.2) from = (from + room * 0.5) % Math.max(0.01, room);
    this.lastAt = from;
    if (Math.random() < 0.75) this.side = -this.side;

    const s = this.ctx.createBufferSource();
    s.buffer = buf;
    s.playbackRate.value = rate;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, start);
    g.gain.linearRampToValueAtTime(this.trim, start + 0.35);
    g.gain.setValueAtTime(this.trim, start + dur - 0.7);
    g.gain.linearRampToValueAtTime(0, start + dur);
    const pan = this.ctx.createStereoPanner();
    pan.pan.value = this.side * lerp(0.55, 0.9, Math.random());
    s.connect(g).connect(pan).connect(this.dull);
    s.onended = () => pan.disconnect();
    s.start(start, from);
    s.stop(start + dur + 0.05);
  }
}
