// La piedra respira (Juan, 2026-12-10): cuando uno se aleja, el mundo se calla
// (player/leash.ts) y adentro de la cabeza se la oye respirar. Es la respiración
// de él, más grave y lenta: primero va con la suya; más lejos, se atrasa.
// Mirando hacia ella se oye clara; de espaldas, sorda: así se la encuentra
// aunque no se la vea. El brillo (main.ts) y la respiración son una sola cosa:
// laten juntos, crecen juntos cuanto más lejos, y ninguno pasa sin el otro.
// No se explica en ningún lado.

import { P } from '../config.ts';
import { clamp, lerp, smoothstep } from '../player/state.ts';
import { seamless } from './loops.ts';

/** Desde cuánto (0..1, lo lejos que está) respira. */
const FROM = 0.12;

/**
 * Cuánto brilla en lo más alto del latido, a `d` metros: cuanto más lejos, más
 * (Juan). De a poco: si bajara más rápido de lo que ella crece en la pantalla,
 * volver sería verla apagarse.
 */
export function stoneReach(d: number): number {
  const k = 0.75 + 0.65 * clamp((d - 4) / Math.max(1, P.voidFar - 4), 0, 1);
  return Math.max(0, lerp(1, k, P.stoneFar));
}

/** Cuándo toma aire la piedra (sin sonido: se prueba solo). */
export class StoneRhythm {
  private awake = false;
  private next = 0;
  private busy = 0;
  private period = 4;
  private heard = 0;
  private follows = false;
  // La respiración de ahora: cuándo empezó, hasta cuándo toma aire y cuándo termina.
  private from = -1;
  private top = -1;
  private end = -1;

  /**
   * Por cuadro. `on`: si respira; `away`: 0..1, lo lejos que está; `his`:
   * cuándo tomó aire él por última vez (s, mismo reloj que `now`). Devuelve si
   * la piedra empieza una respiración.
   */
  update(now: number, on: boolean, away: number, his: number): boolean {
    if (his > this.heard) {
      const gap = his - this.heard;
      if (gap < 8) this.period = lerp(this.period, clamp(gap, 2.6, 5), 0.4);
      this.heard = his;
      // Lo sigue: cerca, encima; más lejos, cada vez más tarde. Si todavía
      // está soltando el aire de la anterior, termina primero.
      if (!this.follows) {
        this.follows = true;
        this.next = Math.max(this.busy, his + 1.3 * smoothstep(0.35, 1, away));
      }
    }
    if (!on) {
      this.awake = this.follows = false;
      return false;
    }
    if (!this.awake) {
      // La primera entra justo con una de él (o sola, si no está respirando).
      this.awake = true;
      if (!this.follows) this.next = Math.max(this.busy, now + 6);
    }
    if (now < this.next || now < this.busy) return false;
    this.follows = false;
    return true;
  }

  /** La respiración que empezó en `now`: toma aire `rise` s y en total dura `dur`. Si él no vuelve a respirar, la próxima llega sola. */
  started(now: number, rise: number, dur: number): void {
    this.from = now;
    this.top = now + rise;
    this.end = now + dur;
    this.busy = this.end + 0.25;
    this.next = Math.max(this.busy, now + this.period * 1.25);
  }

  /** 0..1: cuánto aire tiene adentro ahora. */
  lift(now: number): number {
    if (this.from < 0) return 0;
    return now < this.top ? smoothstep(this.from, this.top, now) : smoothstep(this.end, this.top, now);
  }
}

export interface StonePant {
  buffer: AudioBuffer;
  /** s de la grabación en que termina de tomar aire y empieza a soltarlo. */
  outAt: number;
}

export class StoneBreath {
  private ctx: AudioContext;
  private rhythm = new StoneRhythm();
  private body: BiquadFilterNode;
  private level: GainNode;
  private pressure: GainNode;
  private low: AudioBuffer;
  private lowSrc: AudioBufferSourceNode | null = null;
  private last = -1;
  private lit = 0;
  private dist = 0;
  private away = 0;
  /** Cuando empieza una respiración: en qué momento va a soltar el aire (s, reloj de audio). */
  onExhale: ((at: number) => void) | null = null;

  /** `out`: directo a la salida, sin paneo ni lugar: adentro de la cabeza. */
  constructor(ctx: AudioContext, out: AudioNode, brown: AudioBuffer) {
    this.ctx = ctx;
    this.level = ctx.createGain();
    this.level.gain.value = 0;
    this.level.connect(out);
    // Como a través de una pared: sin agudos, con algo de pecho.
    const chest = ctx.createBiquadFilter();
    chest.type = 'peaking';
    chest.frequency.value = 260;
    chest.Q.value = 0.8;
    chest.gain.value = 5;
    this.body = ctx.createBiquadFilter();
    this.body.type = 'lowpass';
    this.body.frequency.value = 620;
    this.body.Q.value = 0.5;
    this.body.connect(chest).connect(this.level);
    this.low = seamless(ctx, brown, 1);
    this.pressure = ctx.createGain();
    this.pressure.gain.value = 0;
    this.pressure.connect(out);
  }

  /** 0..1: cuánto calla el viento y la lluvia. */
  get hush(): number {
    return P.stoneHush * this.away;
  }

  /** Cuánto late: el brillo y el volumen salen los dos de acá. */
  private get force(): number {
    return Math.max(this.lit, smoothstep(FROM * 0.6, 0.5, this.away)) * stoneReach(this.dist);
  }

  /** 0..1 (de muy lejos, algo más): el brillo, con el aire que tiene adentro. Vacía, queda una brasa. */
  get glow(): number {
    const reach = stoneReach(this.dist);
    const ember = lerp(P.stoneEmber, P.stoneEmberFar, smoothstep(0.3, 0.9, this.away));
    return (this.force / Math.max(0.01, reach)) * lerp(ember, reach, this.rhythm.lift(this.ctx.currentTime) ** 1.5);
  }

  /**
   * Por cuadro. `away`: 0..1, lo lejos que está; `facing`: −1 de espaldas a
   * ella, 1 mirándola; `his`: cuándo tomó aire él; `lit`: 0..1, cuánto late
   * aunque no esté lejos; `dist`: m hasta ella.
   */
  update(away: number, facing: number, his: number, pants: StonePant[], lit = 0, dist = 0): void {
    const now = this.ctx.currentTime;
    this.away = away;
    this.lit = lit;
    this.dist = dist;
    const on = P.stoneBreath * this.force;
    const begins = this.rhythm.update(now, this.force > 0.02, away, his);
    // Hacia ella, clara; de espaldas, como del otro lado de una pared.
    const f = smoothstep(-0.5, 0.95, facing);
    this.level.gain.setTargetAtTime(0.3 * on * lerp(0.5, 1, f), now, 0.3);
    this.body.frequency.setTargetAtTime(lerp(300, 1100, f * f), now, 0.2);
    this.pressure.gain.setTargetAtTime(0.1 * on * smoothstep(FROM, 0.6, away), now, 1.2);
    if (away > FROM && !this.lowSrc) this.startLow();
    else if (away < FROM * 0.5 && this.lowSrc) this.stopLow(now);
    if (begins && pants.length) this.breathe(now, pants);
  }

  private startLow(): void {
    const s = this.ctx.createBufferSource();
    s.buffer = this.low;
    s.loop = true;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 85;
    s.connect(lp).connect(this.pressure);
    s.start();
    this.lowSrc = s;
  }

  /** El grave de fondo, cuando ya no se oye. (La respiración nunca se corta: termina sola, más bajo.) */
  private stopLow(now: number): void {
    this.pressure.gain.setTargetAtTime(0, now, 0.4);
    this.lowSrc?.stop(now + 2.5);
    this.lowSrc = null;
  }

  /** Un jadeo suyo, estirado: se oye más tomar el aire, y lo suelta sin el golpe. */
  private breathe(now: number, pants: StonePant[]): void {
    let i = Math.floor(Math.random() * pants.length);
    if (pants.length > 1 && i === this.last) i = (i + 1) % pants.length;
    this.last = i;
    const { buffer, outAt } = pants[i];
    const rate = 0.56 + Math.random() * 0.05;
    const rise = outAt / rate, out = now + rise;
    this.rhythm.started(now, rise, buffer.duration / rate);
    this.onExhale?.(out);
    const s = this.ctx.createBufferSource();
    s.buffer = buffer;
    s.playbackRate.value = rate;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(1.9, now);
    g.gain.setValueAtTime(1.9, Math.max(now, out - 0.15));
    g.gain.linearRampToValueAtTime(0.3, out);
    g.gain.linearRampToValueAtTime(0.8, out + 0.6);
    s.connect(g).connect(this.body);
    s.start(now);
  }
}
