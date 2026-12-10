// La piedra respira (Juan, 2026-12-10): con las manos apoyadas un rato largo,
// el viento se apaga de a poco y adentro de la cabeza queda una respiración.
// Es la de él, más grave y lenta: primero va con la suya, después se atrasa, y
// cuando él aguanta el aire, sigue. Es un episodio: se queda un rato, toma aire
// una última vez y lo aguanta (silencio), y vuelve todo junto. Después no pasa
// por varios minutos. Si la suelta antes, se corta. (Antes duraba hasta que la
// soltara, y en la subida soltarla es perderla.)
// Se ve: el brillo de la piedra va con esa respiración y el mundo pierde luz
// (main.ts, post.ts). No se explica en ningún lado.

import { P } from '../config.ts';
import { clamp, lerp, smoothstep } from '../player/state.ts';
import { seamless } from './loops.ts';

/** s que tarda en irse si se termina el tramo con las manos puestas (sin golpe). */
const LEAVE_SECONDS = 8;

/** Cuánto entró y cuándo toma aire la piedra (sin sonido: se prueba solo). */
export class StoneRhythm {
  /** 0..1: cuánto entró. */
  k = 0;
  /** Aguantando el aire: el silencio del final. */
  holding = false;
  private stayed = 0; // s desde que entró del todo
  private held = 0; // s aguantando el aire
  private rested = Infinity; // s desde el último episodio
  private peak = 0;
  private last = false; // ya tomó el último aire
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
   * Por cuadro. `his`: cuándo tomó aire él por última vez (s, mismo reloj que
   * `now`). Devuelve si la piedra empieza una respiración, o la última (la
   * que no suelta).
   */
  update(now: number, dt: number, held: boolean, here: boolean, his: number): 'breath' | 'last' | null {
    this.rested += dt;
    if (!held) this.finish();
    else if (this.last) {
      this.holding = now >= this.top;
      if (this.holding) this.held += dt;
      if (this.held >= P.stoneHold) this.finish();
      return null;
    } else if (here && (this.k > 0 || this.rested >= P.stoneRest)) this.k = Math.min(1, this.k + dt / Math.max(0.1, P.stoneSeconds));
    else if (this.k > 0) {
      this.k = Math.max(0, this.k - dt / LEAVE_SECONDS);
      if (this.k === 0) this.finish();
    }
    this.peak = Math.max(this.peak, this.k);
    if (this.k === 1) this.stayed += dt;
    if (his > this.heard) {
      const gap = his - this.heard;
      if (gap < 8) this.period = lerp(this.period, clamp(gap, 2.6, 5), 0.4);
      this.heard = his;
      // Lo sigue: al principio encima, después cada vez más tarde. Si
      // todavía está soltando el aire de la anterior, termina primero.
      if (!this.follows) {
        this.follows = true;
        this.next = Math.max(this.busy, his + 1.3 * smoothstep(0.45, 1, this.k));
      }
    }
    if (this.k < 0.2) {
      // La primera entra justo con una de él (o sola, si no está respirando).
      this.follows = false;
      this.next = now + 6;
      return null;
    }
    if (now < this.next || now < this.busy) return null;
    this.follows = false;
    this.last = this.stayed >= P.stoneStay;
    return this.last ? 'last' : 'breath';
  }

  /** Se terminó, o la soltó. Si llegó a notarse, no vuelve por un rato. */
  private finish(): void {
    if (this.peak > 0.5) this.rested = 0;
    this.k = this.peak = this.stayed = this.held = 0;
    this.last = this.holding = false;
    this.from = this.top = this.end = -1;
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
    if (now < this.top || this.last) return smoothstep(this.from, this.top, now);
    return 1 - smoothstep(this.top, this.end, now);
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
  private src: AudioBufferSourceNode | null = null;
  private last = -1;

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

  /** 0..1: cuánto se apagó el mundo. */
  get hush(): number {
    const h = P.stoneHush * smoothstep(0, 1, this.rhythm.k);
    return this.rhythm.holding ? Math.max(h, 0.97 * Math.min(1, P.stoneHush / 0.85)) : h;
  }

  /** 0..1: el brillo de la piedra, con el aire que tiene. */
  get glow(): number {
    return smoothstep(0.15, 0.8, this.rhythm.k) * this.rhythm.lift(this.ctx.currentTime);
  }

  /** 0..1: cuánto se apaga el mundo a la vista. */
  get dim(): number {
    return smoothstep(0.1, 1, this.rhythm.k);
  }

  /** Aguantando el aire: el silencio del final. */
  get holding(): boolean {
    return this.rhythm.holding;
  }

  /** Por cuadro. `held`: las manos en la piedra; `here`: en el tramo donde pasa. */
  update(dt: number, held: boolean, here: boolean, his: number, pants: StonePant[]): void {
    const now = this.ctx.currentTime;
    const begins = this.rhythm.update(now, dt, held && P.stoneBreath > 0, here, his);
    const k = this.rhythm.k;
    const tau = k > 0 ? 0.3 : 0.04; // al soltar, de golpe
    this.level.gain.setTargetAtTime(0.27 * P.stoneBreath * smoothstep(0.15, 0.9, k), now, tau);
    // Aguantando el aire, ni el grave: silencio.
    this.pressure.gain.setTargetAtTime(this.rhythm.holding ? 0 : 0.1 * P.stoneBreath * smoothstep(0.05, 0.8, k), now, tau);
    if (k > 0 && !this.lowSrc) this.startLow();
    else if (k === 0) this.stop(now);
    if (begins && pants.length) this.breathe(now, pants, begins === 'last');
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

  private stop(now: number): void {
    this.src?.stop(now + 0.3);
    this.lowSrc?.stop(now + 0.3);
    this.src = this.lowSrc = null;
  }

  /** Un jadeo suyo, estirado: se oye más tomar el aire, y lo suelta sin el golpe (`last`: no lo suelta). */
  private breathe(now: number, pants: StonePant[], last: boolean): void {
    let i = Math.floor(Math.random() * pants.length);
    if (pants.length > 1 && i === this.last) i = (i + 1) % pants.length;
    this.last = i;
    const { buffer, outAt } = pants[i];
    const rate = 0.56 + Math.random() * 0.05;
    const dur = buffer.duration / rate, out = now + outAt / rate;
    const s = this.ctx.createBufferSource();
    s.buffer = buffer;
    s.playbackRate.value = rate;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(1.9, now);
    g.gain.setValueAtTime(1.9, Math.max(now, out - 0.15));
    g.gain.linearRampToValueAtTime(last ? 0 : 0.3, out);
    if (!last) g.gain.linearRampToValueAtTime(0.8, out + 0.6);
    s.connect(g).connect(this.body);
    s.start(now);
    this.src = s;
    this.rhythm.started(now, outAt / rate, dur);
  }
}
