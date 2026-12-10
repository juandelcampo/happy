// El sonido del clima: la lluvia (grabada, rain.ogg; mientras carga, ruido
// filtrado), el viento (ruido filtrado) y los truenos (grabaciones de
// public/audio/). Tiene su propio contexto de audio
// (se crea con el primer clic, como el resto).

import type { WeatherState } from '../world/weather.ts';
import { levelTo, seamless } from './loops.ts';
import { bus } from './mixer.ts';

function noiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
  const b = ctx.createBuffer(1, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate);
  const d = b.getChannelData(0);
  // Ruido rosado aproximado: más grave que el blanco, suena a agua y aire.
  let b0 = 0, b1 = 0, b2 = 0;
  for (let i = 0; i < d.length; i++) {
    const w = Math.random() * 2 - 1;
    b0 = 0.997 * b0 + w * 0.029;
    b1 = 0.985 * b1 + w * 0.032;
    b2 = 0.95 * b2 + w * 0.048;
    d[i] = (b0 + b1 + b2 + w * 0.04) * 0.9;
  }
  return b;
}

export class WeatherAudio {
  private ctx = new AudioContext();
  private rainGain: GainNode;
  private rainHiss: GainNode;
  private windGain: GainNode;
  private windFilter: BiquadFilterNode;
  private windPan: StereoPannerNode;
  private quietGain: GainNode;
  private windQuiet: GainNode;
  private out: GainNode;
  /** Lo que apaga la piedra cuando se la oye respirar (stoneBreath.ts). */
  private hushGain: GainNode;
  private thunderOut: GainNode;
  private noise: AudioBuffer;
  private thunderNear: AudioBuffer | null = null;
  private thunderFar: AudioBuffer | null = null;
  /** La lluvia grabada, ya cargada (con lluvia plena suena a ~−20 dBFS). */
  private rainRec: GainNode | null = null;

  constructor() {
    const ctx = this.ctx;
    const out = ctx.createGain();
    out.gain.value = 0.9;
    this.hushGain = ctx.createGain();
    out.connect(this.hushGain).connect(ctx.destination);
    this.out = out;
    // Canales de la mezcla (mixer.ts).
    // Cerca de la cima se apaga todo menos el viento (update).
    this.quietGain = ctx.createGain();
    this.quietGain.connect(out);
    this.windQuiet = ctx.createGain();
    this.windQuiet.connect(out);
    const rain = bus(ctx, 'lluvia', this.quietGain);
    const wind = bus(ctx, 'rafagas', this.windQuiet);
    this.thunderOut = bus(ctx, 'truenos', this.quietGain);
    const loop = (buf: AudioBuffer) => {
      const s = ctx.createBufferSource();
      s.buffer = buf;
      s.loop = true;
      s.start(0, Math.random() * buf.duration);
      return s;
    };
    const buf = noiseBuffer(ctx, 4);
    this.noise = buf;
    const load = (name: string) =>
      fetch(`${import.meta.env.BASE_URL}audio/${name}`)
        .then((r) => r.arrayBuffer())
        .then((a) => ctx.decodeAudioData(a));
    load('thunder_close.ogg').then((b) => (this.thunderNear = b)).catch(() => {});
    load('thunder_far.ogg').then((b) => (this.thunderFar = b)).catch(() => {});
    load('rain.ogg')
      .then((b) => {
        // Dos copias desfasadas, a velocidades apenas distintas y abiertas
        // en estéreo: el bucle de 40 s no se reconoce.
        const rec = ctx.createGain();
        rec.gain.value = 0;
        rec.connect(rain);
        const trim = ctx.createGain();
        trim.gain.value = levelTo(b, -20) * Math.SQRT1_2;
        trim.connect(rec);
        const buf = seamless(ctx, b, 2);
        for (const [rate, pan] of [[0.985, -0.45], [1.015, 0.45]] as const) {
          const p = ctx.createStereoPanner();
          p.pan.value = pan;
          const s = loop(buf);
          s.playbackRate.value = rate;
          s.connect(p).connect(trim);
        }
        this.rainRec = rec;
      })
      .catch(() => {});

    // Lluvia: un rumor grave (gotas en la tierra) y un siseo agudo.
    const rumble = ctx.createBiquadFilter();
    rumble.type = 'lowpass';
    rumble.frequency.value = 900;
    this.rainGain = ctx.createGain();
    this.rainGain.gain.value = 0;
    loop(buf).connect(rumble).connect(this.rainGain).connect(rain);
    const hiss = ctx.createBiquadFilter();
    hiss.type = 'highpass';
    hiss.frequency.value = 3500;
    this.rainHiss = ctx.createGain();
    this.rainHiss.gain.value = 0;
    loop(buf).connect(hiss).connect(this.rainHiss).connect(rain);

    // Viento: ruido con un filtro que se mueve (ráfagas).
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 400;
    this.windFilter.Q.value = 0.8;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    this.windPan = ctx.createStereoPanner();
    loop(buf).connect(this.windFilter).connect(this.windGain).connect(this.windPan).connect(wind);
  }

  resume(): Promise<void> {
    return this.ctx.resume();
  }

  /** Volumen del jugador (opciones), 0..1. */
  setVolume(v: number, tau = 0.05): void {
    this.out.gain.setTargetAtTime(0.9 * v, this.ctx.currentTime, tau);
  }

  setPaused(p: boolean): void {
    void (p ? this.ctx.suspend() : this.ctx.resume());
  }

  /**
   * Un trueno de un rayo que cayó a `distance` m: cerca, el cercano, fuerte y
   * seco; lejos, el lejano, más bajo y sin agudos (el sonido que viaja lejos
   * pierde los agudos). Cada uno un poco más grave o agudo que el anterior.
   */
  private thunder(distance: number): void {
    const ctx = this.ctx;
    const near = distance < 700;
    const buf = near ? this.thunderNear : this.thunderFar;
    const gain = ctx.createGain();
    gain.gain.value = Math.min(1, 1.1 - distance / 3600) * (near ? 1 : 0.85);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = near ? 16000 : Math.max(500, 4000 - distance * 1.1);
    lp.connect(gain).connect(this.thunderOut);
    if (buf) {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = 0.88 + Math.random() * 0.2;
      src.connect(lp);
      src.start();
      return;
    }
    // Sin la grabación: un retumbe de ruido grave que crece y se apaga.
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const env = ctx.createGain();
    const t = ctx.currentTime;
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(near ? 1 : 0.6, t + (near ? 0.05 : 0.6));
    env.gain.exponentialRampToValueAtTime(0.001, t + (near ? 6 : 9));
    lp.frequency.value = near ? 900 : 300;
    src.connect(env).connect(lp);
    src.start(t);
    src.stop(t + 10);
  }

  /** Por cuadro. */
  update(w: WeatherState, yaw = 0, quiet = 0, hush = 0): void {
    const now = this.ctx.currentTime;
    this.hushGain.gain.setTargetAtTime(1 - hush, now, hush > 0 ? 0.3 : 0.05);
    // Las ráfagas, del lado de donde vienen.
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);
    this.windPan.pan.setTargetAtTime(-0.65 * (w.windX * rx + w.windZ * rz), now, 0.3);
    // Cerca de la cima, el mundo se apaga: la lluvia y los truenos casi no se oyen; el viento, un poco menos.
    this.quietGain.gain.setTargetAtTime(1 - 0.9 * quiet, now, 1.5);
    this.windQuiet.gain.setTargetAtTime(1 - 0.35 * quiet, now, 1.5);
    // Los truenos que llegan ahora.
    while (w.thunders.length && w.thunders[0].at <= w.time) this.thunder(w.thunders.shift()!.distance);
    const synth = this.rainRec ? 0 : 1;
    this.rainRec?.gain.setTargetAtTime(w.rain, now, 0.5);
    this.rainGain.gain.setTargetAtTime(0.35 * w.rain * synth, now, 0.5);
    this.rainHiss.gain.setTargetAtTime(0.12 * w.rain * synth, now, 0.5);
    // Ráfagas: el viento sube y baja, y cambia de tono.
    // La ráfaga que empuja se oye venir: más fuerte y más aguda.
    const gust = w.gustShape;
    // En la tormenta de nieve, el viento no para: más fuerte y más agudo.
    this.windGain.gain.setTargetAtTime(1.4 * (0.22 * w.wind * gust + 0.12 * w.gust + 0.18 * w.storm * (0.6 + 0.4 * gust)), now, 0.6); // ×1,4 (Juan)
    this.windFilter.frequency.setTargetAtTime(250 + 450 * w.wind * gust + 500 * w.gust + 400 * w.storm, now, 0.6);
  }
}
