// Sonido provisorio, sintetizado con la Web Audio API, hasta tener las
// grabaciones del hito 4. Alcanza para juzgar si empujar se siente físico.

import { clamp, lerp } from '../player/state.ts';

export interface AudioFrame {
  rockSpeed: number; // m/s
  rockGrounded: boolean;
  rockDistance: number; // m desde el jugador
  lean: number; // −1..1
  fatigue: number;
  steady: number; // 0..1, firmeza sostenida
  pushing: boolean;
  surface: string;
  leash: number; // 0..1, intensidad de la correa
}

export class ProtoAudio {
  private ctx: AudioContext;
  private master: GainNode;
  private noise: AudioBuffer;
  private grindGain: GainNode;
  private grindFilter: BiquadFilterNode;
  private gravelGain: GainNode;
  private windGain: GainNode;
  private nextBreath = 0;
  private breathIn = true;
  private lastCrunch = 0;
  private ambient: BiquadFilterNode;
  private paused = false;
  private silence = 0;
  private leashK = 0;
  private cloudK = 0;
  private humGain: GainNode;

  constructor() {
    this.ctx = new AudioContext();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0;
    this.master.connect(this.ctx.destination);
    this.noise = this.makeNoise(3);
    // Sonidos del mundo (viento; después cigarras, pájaros): pasan por un
    // filtro que la correa va cerrando.
    this.ambient = this.ctx.createBiquadFilter();
    this.ambient.type = 'lowpass';
    this.ambient.frequency.value = 20000;
    this.ambient.Q.value = 0.5;
    this.ambient.connect(this.master);

    // Zumbido eléctrico del cartel: 50 Hz y armónicos, filtrado.
    this.humGain = this.ctx.createGain();
    this.humGain.gain.value = 0;
    const humFilter = this.ctx.createBiquadFilter();
    humFilter.type = 'lowpass';
    humFilter.frequency.value = 520;
    for (const [f, type, g] of [[50, 'sine', 0.6], [100, 'sawtooth', 0.25], [150, 'square', 0.06]] as const) {
      const o = this.ctx.createOscillator();
      o.type = type;
      o.frequency.value = f;
      const og = this.ctx.createGain();
      og.gain.value = g;
      o.connect(og).connect(humFilter);
      o.start();
    }
    humFilter.connect(this.humGain).connect(this.master);

    // Roce de la piedra: ruido marrón filtrado, sigue la velocidad.
    const brown = this.makeBrown(4);
    const grind = this.loop(brown);
    this.grindFilter = this.ctx.createBiquadFilter();
    this.grindFilter.type = 'lowpass';
    this.grindFilter.frequency.value = 380;
    this.grindFilter.Q.value = 1.2;
    this.grindGain = this.ctx.createGain();
    this.grindGain.gain.value = 0;
    grind.connect(this.grindFilter).connect(this.grindGain).connect(this.master);

    // Piedritas arrastradas: ruido blanco pasa-banda, en el pedregal.
    const gravel = this.loop(this.noise);
    const gf = this.ctx.createBiquadFilter();
    gf.type = 'bandpass';
    gf.frequency.value = 2400;
    gf.Q.value = 0.7;
    this.gravelGain = this.ctx.createGain();
    this.gravelGain.gain.value = 0;
    gravel.connect(gf).connect(this.gravelGain).connect(this.master);

    // Viento suave de fondo, con vaivén lento.
    const wind = this.loop(brown, 0.5);
    const wf = this.ctx.createBiquadFilter();
    wf.type = 'lowpass';
    wf.frequency.value = 500;
    this.windGain = this.ctx.createGain();
    this.windGain.gain.value = 0.05;
    wind.connect(wf).connect(this.windGain).connect(this.ambient);
    const lfo = this.ctx.createOscillator();
    lfo.frequency.value = 0.07;
    const lfoGain = this.ctx.createGain();
    lfoGain.gain.value = 0.03;
    lfo.connect(lfoGain).connect(this.windGain.gain);
    lfo.start();
    const lfo2 = this.ctx.createOscillator();
    lfo2.frequency.value = 0.11;
    const lfo2Gain = this.ctx.createGain();
    lfo2Gain.gain.value = 250;
    lfo2.connect(lfo2Gain).connect(wf.frequency);
    lfo2.start();
  }

  async resume(): Promise<void> {
    await this.ctx.resume();
    this.master.gain.setTargetAtTime(0.9, this.ctx.currentTime, 1.5);
  }

  private applyMaster(tau: number): void {
    const g = this.paused ? 0 : 0.9 * (1 - 0.95 * this.silence);
    this.master.gain.setTargetAtTime(g, this.ctx.currentTime, tau);
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    this.applyMaster(0.2);
  }

  private applyAmbient(): void {
    const fl = 20000 * Math.pow(300 / 20000, Math.pow(this.leashK, 0.7));
    const fc = 20000 * Math.pow(700 / 20000, this.cloudK);
    this.ambient.frequency.setTargetAtTime(Math.min(fl, fc), this.ctx.currentTime, 0.15);
  }

  /** Dentro del banco de nubes: todo suena apagado, envuelto. */
  setCloud(k: number): void {
    if (Math.abs(k - this.cloudK) < 0.01) return;
    this.cloudK = k;
    this.applyAmbient();
  }

  /** Zumbido del cartel (0..1). */
  setHum(level: number): void {
    this.humGain.gain.setTargetAtTime(level * 0.07, this.ctx.currentTime, 0.08);
  }

  /** Clic de relé. */
  relay(): void {
    this.burst({ dur: 0.04, gain: 0.25, type: 'highpass', freq: 1800, q: 0.7 });
    this.thump(0.12, 120, 0.06, 0.3);
  }

  /** Chisporroteo de una lamparita que se quema. */
  spark(): void {
    const t = this.ctx.currentTime;
    for (let i = 0; i < 4; i++) this.burst({ at: t + Math.random() * 0.12, dur: 0.02 + Math.random() * 0.03, gain: 0.08 + Math.random() * 0.1, type: 'highpass', freq: 3000 + Math.random() * 3000, q: 0.5 });
  }

  /** Correa: el mundo se apaga; en el fundido a blanco, casi silencio. */
  setLeash(intensity: number, white: number): void {
    if (Math.abs(intensity - this.leashK) > 0.005) {
      this.leashK = intensity;
      this.applyAmbient();
    }
    if (Math.abs(white - this.silence) > 0.01) {
      this.silence = white;
      this.applyMaster(0.1);
    }
  }

  /** Atajar la piedra: golpe pesado contra el cuerpo y un quejido. */
  catchRock(strength: number): void {
    this.thump(0.4 + 0.4 * strength, 48, 0.4, 0.7);
    this.burst({ at: this.ctx.currentTime + 0.05, dur: 0.45, gain: 0.12 + 0.1 * strength, type: 'bandpass', freq: 900, q: 1.4, attack: 0.02, freqEnd: 600 });
  }

  /** La piedra pasa y lo aparta de un golpe. */
  knocked(): void {
    this.thump(0.5, 60, 0.3, 0.6);
    this.burst({ dur: 0.35, gain: 0.15, type: 'bandpass', freq: 1100, q: 1.2, attack: 0.01, freqEnd: 700 });
  }

  private makeNoise(seconds: number): AudioBuffer {
    const b = this.ctx.createBuffer(1, this.ctx.sampleRate * seconds, this.ctx.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return b;
  }

  private makeBrown(seconds: number): AudioBuffer {
    const b = this.ctx.createBuffer(1, this.ctx.sampleRate * seconds, this.ctx.sampleRate);
    const d = b.getChannelData(0);
    let last = 0;
    for (let i = 0; i < d.length; i++) {
      last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
      d[i] = last * 3.5;
    }
    return b;
  }

  private loop(buffer: AudioBuffer, rate = 1): AudioBufferSourceNode {
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.playbackRate.value = rate;
    src.loopStart = Math.random() * buffer.duration * 0.5;
    src.start(0, Math.random() * buffer.duration);
    return src;
  }

  /** Ráfaga de ruido filtrado con envolvente. */
  private burst(opts: {
    at?: number;
    dur: number;
    gain: number;
    type: BiquadFilterType;
    freq: number;
    q?: number;
    attack?: number;
    freqEnd?: number;
  }): void {
    const t = opts.at ?? this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    const f = this.ctx.createBiquadFilter();
    f.type = opts.type;
    f.frequency.setValueAtTime(opts.freq, t);
    if (opts.freqEnd) f.frequency.exponentialRampToValueAtTime(opts.freqEnd, t + opts.dur);
    f.Q.value = opts.q ?? 1;
    const g = this.ctx.createGain();
    const a = opts.attack ?? 0.005;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, opts.gain), t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + opts.dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random() * 2);
    src.stop(t + opts.dur + 0.05);
  }

  /** Golpe grave: seno con caída de tono más un chasquido. */
  private thump(gain: number, freq: number, dur: number, click = 0.5): void {
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(freq, t);
    o.frequency.exponentialRampToValueAtTime(freq * 0.6, t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.05);
    if (click > 0) this.burst({ dur: 0.08, gain: gain * click, type: 'lowpass', freq: 900 });
  }

  /** Reacomodar: golpe sordo y roce de manos. Opaco si fue temprano. */
  /** Afirmarse: golpe seco de pies y manos. */
  brace(): void {
    this.burst({ dur: 0.2, gain: 0.25, type: 'lowpass', freq: 200, q: 1.5, attack: 0.005, freqEnd: 120 });
    this.burst({ dur: 0.15, gain: 0.06, type: 'bandpass', freq: 1800, q: 0.6, attack: 0.01 });
  }

  /** Al borde del vuelco: crujido tenso que sube. */
  edge(): void {
    this.burst({ dur: 0.5, gain: 0.18, type: 'bandpass', freq: 500, q: 2.5, attack: 0.03, freqEnd: 900 });
    this.thump(0.25, 55, 0.25, 0.4);
  }

  /** Se salvó: la piedra vuelve a asentarse, golpe grave y aire. */
  saved(): void {
    this.thump(0.35, 50, 0.35, 0.6);
    this.burst({ at: this.ctx.currentTime + 0.1, dur: 0.6, gain: 0.06, type: 'lowpass', freq: 600, q: 0.7, attack: 0.08, freqEnd: 300 });
  }

  escape(): void {
    this.thump(0.6, 45, 0.6, 0.8);
    this.burst({ dur: 1.4, gain: 0.12, type: 'bandpass', freq: 2600, q: 0.5, attack: 0.05 });
    this.burst({ at: this.ctx.currentTime + 0.08, dur: 0.5, gain: 0.2, type: 'bandpass', freq: 1100, q: 1.5, attack: 0.03, freqEnd: 700 });
  }

  /** Impacto durante una caída, atenuado por la distancia. */
  impact(strength: number, distance: number): void {
    const att = 1 / (1 + distance / 10);
    const g = clamp(strength / 4, 0.05, 1) * att;
    this.thump(0.7 * g, lerp(70, 40, clamp(strength / 5, 0, 1)), 0.5, 0.9);
    this.burst({ dur: 0.6, gain: 0.1 * g, type: 'bandpass', freq: 2000, q: 0.6, attack: 0.01 });
  }

  step(surface: string, pushing: boolean): void {
    const gravel = surface === 'gravel';
    this.burst({
      dur: gravel ? 0.14 : 0.09,
      gain: pushing ? 0.07 : 0.05,
      type: gravel ? 'bandpass' : 'lowpass',
      freq: gravel ? 3000 : 700,
      q: 0.6,
      attack: 0.01,
    });
  }

  handsOff(): void {
    this.burst({ dur: 0.25, gain: 0.05, type: 'bandpass', freq: 1500, q: 0.5, attack: 0.02 });
  }

  handsOn(): void {
    this.thump(0.15, 80, 0.15, 0.3);
  }

  /** Por cuadro: capas continuas y respiración. */
  update(f: AudioFrame, _dt: number): void {
    const now = this.ctx.currentTime;
    const att = 1 / (1 + f.rockDistance / 8);
    const speed = f.rockGrounded ? clamp(f.rockSpeed / 0.6, 0, 1.5) : 0;
    this.grindGain.gain.setTargetAtTime(speed * 0.4 * att, now, 0.08);
    // Más grave y estable con buen ritmo.
    this.grindFilter.frequency.setTargetAtTime(lerp(420, 230, f.steady) + speed * 80, now, 0.3);
    this.grindFilter.Q.setTargetAtTime(lerp(1.4, 3, f.steady), now, 0.3);
    const gravel = f.surface === 'gravel' ? 1 : 0.15;
    this.gravelGain.gain.setTargetAtTime(speed * 0.05 * gravel * att, now, 0.1);

    // Crujido grave de roca contra tierra cuando se inclina: cada vez más seguido.
    const lean = Math.abs(f.lean);
    const crunchGap = lerp(0.8, 0.14, clamp((lean - 0.35) / 0.65, 0, 1));
    if (lean > 0.35 && now - this.lastCrunch > crunchGap * (0.85 + Math.random() * 0.3)) {
      this.lastCrunch = now;
      this.burst({ dur: 0.18, gain: 0.12 + lean * 0.25, type: 'lowpass', freq: 220, q: 2, attack: 0.01 });
      this.burst({ dur: 0.06, gain: 0.04, type: 'bandpass', freq: 1400, q: 1 });
    }

    // Respiración: tranquila → audible → jadeo.
    if (now >= this.nextBreath) {
      // La correa: respiración pesada y lenta, de agotamiento, aunque no lo esté.
      const period = lerp(lerp(4.2, 1.0, Math.pow(f.fatigue, 0.8)), 3.4, f.leash);
      const vol = Math.max(lerp(0.012, 0.16, Math.pow(f.fatigue, 1.2)) * (f.pushing ? 1.2 : 1), 0.17 * f.leash);
      if (this.breathIn) {
        this.burst({ dur: period * 0.4, gain: vol * 0.7, type: 'bandpass', freq: 1300, q: 0.7, attack: period * 0.25 });
        this.nextBreath = now + period * 0.42;
      } else {
        this.burst({ dur: period * 0.5, gain: vol, type: 'bandpass', freq: 750, q: 0.8, attack: period * 0.08 });
        this.nextBreath = now + period * 0.58;
      }
      this.breathIn = !this.breathIn;
    }
  }
}
