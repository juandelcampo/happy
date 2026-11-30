// Sonido del prototipo: Web Audio API. Viento, pasos y jadeo usan las
// grabaciones de public/audio; el resto sigue sintetizado. Mientras las
// grabaciones cargan (o si fallan), suena la versión sintetizada.

import { clamp, lerp } from '../player/state.ts';

export interface AudioFrame {
  rockSpeed: number; // m/s
  rockSpin: number; // rad/s
  rockRadius: number; // m
  rockSlip: number; // m/s del punto de apoyo: 0 si rueda limpio, >0 si se arrastra
  rockContact: number; // 0..1: fracción del cuadro apoyada (0 = en el aire)
  rockLoad: number; // carga mientras toca, en pesos de la piedra
  rockHeight: number; // m del centro sobre el suelo (más alto = más parada)
  rockRise: number; // m/s que sube el centro respecto del suelo
  rockSurface: string;
  rockGrounded: boolean;
  rockDistance: number; // m desde el jugador
  strain: number; // 0..1+: cuánta fuerza se hace (fracción de la máxima)
  fatigue: number;
  heartPhase: number; // 0..1 dentro del latido
  exhausted: boolean;
  pushing: boolean;
  surface: string;
  leash: number; // 0..1, intensidad de la correa
}

type Vec3 = { x: number; y: number; z: number };

/** Energía de un chasquido: ley de potencia ("crackling noise"): la mayoría
 *  muy chiquitos, cada tanto uno fuerte. Mediana ≈ 0.11, 1 de cada 30 ≥ 1. */
function powerLaw(): number {
  return Math.min(1.5, 0.06 * Math.pow(1 - Math.random(), -0.85));
}

const AUDIO_URL = `${import.meta.env.BASE_URL}audio/`;
const range = (prefix: string, n: number) =>
  Array.from({ length: n }, (_, i) => `${prefix}_${String(i + 1).padStart(2, '0')}`);

interface Samples {
  wind: AudioBuffer;
  walk: AudioBuffer[];
  run: AudioBuffer[];
  pant: AudioBuffer[];
  grunt: AudioBuffer[];
}

interface ClickBank {
  small: AudioBuffer[];
  big: AudioBuffer[];
  chunk: AudioBuffer[];
  sand: AudioBuffer[];
}

export class ProtoAudio {
  private samples: Samples | null = null;
  private lastPick = new Map<AudioBuffer[], number>();
  private windSynthGain: GainNode | null = null;
  private ctx: AudioContext;
  private master: GainNode;
  private noise: AudioBuffer;
  private clicks: ClickBank;
  private crackleT = Infinity;
  private sandT = Infinity;
  private windGain: GainNode;
  private nextBreath = 0;
  private breathIn = true;
  private lastHeart = 0;
  private ambient: BiquadFilterNode;
  private paused = false;
  private silence = 0;
  private leashK = 0;
  private cloudK = 0;
  private humGain: GainNode;
  private pushOff = 99;
  private pushTime = 0;
  private exertion = 0; // 0..1: cuánto se esforzó hace poco (se recupera al soltar)
  private lastGrunt = 0;
  private hardTime = 0;
  private nextHardSound = 0;
  private struggling = false;
  private lastStruggle = -99;
  // Canal de la piedra: aire (filtro de distancia) → panner 3D, y un envío
  // a un eco de montaña que crece con la distancia.
  private rockIn: GainNode;
  private rockAir: BiquadFilterNode;
  private rockPan: PannerNode;
  private rockWet: GainNode;
  private lastPebble = 0;
  private movingTime = 0;
  private prevLoad = 1;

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

    // Canal de la piedra.
    this.rockIn = this.ctx.createGain();
    this.rockAir = this.ctx.createBiquadFilter();
    this.rockAir.type = 'lowpass';
    this.rockAir.frequency.value = 20000;
    this.rockAir.Q.value = 0.5;
    this.rockPan = this.ctx.createPanner();
    this.rockPan.panningModel = 'HRTF';
    this.rockPan.distanceModel = 'linear';
    this.rockPan.rolloffFactor = 0; // el volumen por distancia lo llevamos a mano
    // Todo lo de la piedra más opaco: estante de agudos −8 dB desde 2 kHz.
    const dull = this.ctx.createBiquadFilter();
    dull.type = 'highshelf';
    dull.frequency.value = 2000;
    dull.gain.value = -8;
    this.rockIn.connect(dull).connect(this.rockAir).connect(this.rockPan).connect(this.master);
    this.rockWet = this.ctx.createGain();
    this.rockWet.gain.value = 0;
    const echo = this.ctx.createConvolver();
    echo.buffer = this.makeMountainEcho();
    this.rockAir.connect(this.rockWet).connect(echo).connect(this.master);

    // Partículas: banco de chasquidos de milisegundos (ver particle()).
    this.clicks = this.makeClickBank();
    const brown = this.makeBrown(4);

    // Viento suave de fondo, con vaivén lento.
    const wind = this.loop(brown, 0.5);
    const wf = this.ctx.createBiquadFilter();
    wf.type = 'lowpass';
    wf.frequency.value = 500;
    this.windGain = this.ctx.createGain();
    this.windGain.gain.value = 0.05;
    this.windSynthGain = this.ctx.createGain();
    wind.connect(wf).connect(this.windSynthGain).connect(this.windGain).connect(this.ambient);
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

    void this.loadSamples();
  }

  private async loadBuffer(name: string): Promise<AudioBuffer> {
    const res = await fetch(`${AUDIO_URL}${name}.ogg`);
    if (!res.ok) throw new Error(`audio ${name}: ${res.status}`);
    return this.ctx.decodeAudioData(await res.arrayBuffer());
  }

  private async loadSamples(): Promise<void> {
    try {
      const all = (names: string[]) => Promise.all(names.map((n) => this.loadBuffer(n)));
      const [wind, walk, run, pant, grunt] = await Promise.all([
        this.loadBuffer('wind'),
        all(range('step_sand_walk', 8)),
        all(range('step_sand_run', 8)),
        all(range('pant_heavy', 3)),
        all(['grunt1', 'grunt2']),
      ]);
      this.samples = { wind, walk, run, pant, grunt };
      this.harvestClicks([...walk, ...run]);
      this.startWind(wind);
    } catch (err) {
      console.warn('No se pudieron cargar los sonidos grabados; sigue el sintetizado.', err);
    }
  }

  /** Viento grabado: dos copias desfasadas y a velocidades apenas distintas
   *  para que el bucle de 5 s no se note. Reemplaza al viento sintetizado. */
  private startWind(buffer: AudioBuffer): void {
    const now = this.ctx.currentTime;
    const g = this.ctx.createGain();
    g.gain.value = 0;
    g.connect(this.windGain);
    for (const rate of [0.94, 1.07]) {
      const src = this.ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      src.playbackRate.value = rate;
      src.connect(g);
      src.start(now, Math.random() * buffer.duration);
    }
    // windGain ronda 0.05 ± 0.03: lo compensa para el nivel de la grabación.
    g.gain.setTargetAtTime(5.6, now, 1.5);
    this.windSynthGain?.gain.setTargetAtTime(0, now, 1.5);
  }

  /** Golpe de la piedra contra el suelo, leído de la física: un aterrizaje
   *  después de un salto o un pico de carga al pasar sobre una arista. */
  rockHit(strength: number, air: number, distance: number, surface: string): void {
    const att = 1 / (1 + distance / 8);
    // Un salto de verdad (más de un cuarto de segundo en el aire): impacto.
    if (air > 0.25 && strength > 2.5) {
      this.impact(strength, distance);
      return;
    }
    // Rodando: cae de una arista a la siguiente, o pasa sobre un bulto.
    const hard = surface === 'rock', gravel = surface === 'gravel';
    const k = clamp(strength / (air > 0 ? 5 : 1.2), 0, 1);
    const g = (0.15 + 0.85 * k) * att * (0.85 + Math.random() * 0.3);
    const freq = (hard ? 62 : gravel ? 52 : 44) * (0.9 + Math.random() * 0.2);
    this.thump(0.55 * g, freq, hard ? 0.18 : 0.28, 0, undefined, this.rockIn);
    // El golpe aplasta el ripio de abajo: una avalancha de chasquidos.
    this.avalanche(this.ctx.currentTime + 0.004, Math.round(4 + 14 * k), 0.04 + 0.08 * k, 0.6 * att, surface);
  }

  /** Piedra apoyada. Modelo de partículas (Cook, PhISEM; Fontana y Papetti,
   *  "crumpling"): rodar, raspar o aplastar el ripio no es un ruido continuo
   *  sino muchos chasquidos de milisegundos, más seguidos cuanta más energía
   *  entra (peso × velocidad), con energías de ley de potencia (muchos
   *  chiquitos, pocos fuertes) y en rachas. Los golpes llegan por rockHit.
   *  En el aire, silencio. */
  private rockRoll(f: AudioFrame, att: number, dt: number): void {
    const gravel = f.rockSurface === 'gravel';
    const hard = f.rockSurface === 'rock';
    // Carga: apoyada con todo su peso cruje pleno; rebotando o sostenida, menos.
    const weight = f.rockContact * clamp(Math.sqrt(f.rockLoad), 0, 1.4);
    // Rodadura: la parte de la velocidad que no es deslizamiento.
    const rollSpeed = Math.max(0, Math.min(f.rockSpeed, f.rockSpin * f.rockRadius) - f.rockSlip * 0.5);
    const slip = Math.max(0, f.rockSlip - 0.05);
    // Cambio de carga (se mece, cae de una arista, la empujan) y presión sin
    // avanzar: el ripio de abajo cede.
    const dLoad = Math.abs(f.rockLoad - this.prevLoad);
    this.prevLoad += (f.rockLoad - this.prevLoad) * 0.3;
    const still = 1 - clamp(f.rockSpeed / 0.4, 0, 1);
    const pressed = f.pushing ? clamp((f.strain - 0.4) / 0.5, 0, 1) * still : 0;

    // Cuánto ripio hay para crujir: mucho en el pedregal, poco en roca pelada.
    const K = gravel ? 1 : hard ? 0.25 : 0.6;
    const rate = weight * K * (
      70 * clamp(rollSpeed, 0, 2.5) + // rodar
      (hard ? 160 : 120) * clamp(slip, 0, 2) + // raspar: más denso
      40 * clamp(dLoad / 0.3, 0, 1) + // carga que cambia
      18 * pressed // apretada sin avanzar
    );
    const amp = att * (gravel ? 0.55 : hard ? 0.45 : 0.42) * clamp(0.6 + 0.3 * f.rockSpeed, 0.6, 1.2);
    // Escombro: menos eventos que arenilla, pero más grandes.
    this.crackle(Math.min(rate * 0.65, 200), amp, f.rockSurface, dt + 0.03);

    // Arenilla opaca de fondo: muchos granos sordos y bajitos, parejos, que
    // rellenan entre los cascotes. Sigue a la misma energía.
    this.sandTrickle(Math.min(rate * 1.6, 400), amp * 0.22, dt + 0.03);
  }

  /** Programa los chasquidos de un proceso de Poisson hasta `horizon` s
   *  adelante, con tiempos exactos (no uno por cuadro). */
  private crackle(rate: number, amp: number, surface: string, horizon: number): void {
    const now = this.ctx.currentTime;
    if (rate < 0.3) {
      this.crackleT = Infinity;
      return;
    }
    if (this.crackleT === Infinity || this.crackleT < now - 0.1) this.crackleT = now - Math.log(1 - Math.random()) / rate;
    const end = now + horizon;
    while (this.crackleT < end) {
      if (this.crackleT >= now) this.particle(this.crackleT, amp * powerLaw(), surface, true);
      this.crackleT += -Math.log(1 - Math.random()) / rate;
    }
  }

  /** Granos de arenilla: Poisson denso, volumen parejo (sin ley de potencia). */
  private sandTrickle(rate: number, amp: number, horizon: number): void {
    const now = this.ctx.currentTime;
    if (rate < 1) {
      this.sandT = Infinity;
      return;
    }
    if (this.sandT === Infinity || this.sandT < now - 0.1) this.sandT = now - Math.log(1 - Math.random()) / rate;
    const end = now + horizon;
    const bank = this.clicks.sand;
    while (this.sandT < end) {
      if (this.sandT >= now) {
        const src = this.ctx.createBufferSource();
        src.buffer = bank[Math.floor(Math.random() * bank.length)];
        src.playbackRate.value = 0.85 + Math.random() * 0.3;
        const g = this.ctx.createGain();
        g.gain.value = amp * (0.4 + Math.random() * 0.6);
        src.connect(g).connect(this.rockIn);
        src.start(this.sandT);
      }
      this.sandT += -Math.log(1 - Math.random()) / rate;
    }
  }

  /** Muchos chasquidos casi juntos: lo que pasa abajo en un golpe. */
  private avalanche(at: number, n: number, spread: number, amp: number, surface: string): void {
    // Arenilla que se escurre con el golpe.
    for (let i = 0; i < n * 2; i++) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.clicks.sand[Math.floor(Math.random() * this.clicks.sand.length)];
      const g = this.ctx.createGain();
      g.gain.value = amp * 0.25 * (0.4 + Math.random() * 0.6);
      src.connect(g).connect(this.rockIn);
      src.start(at + Math.random() * spread * 2.5);
    }
    for (let i = 0; i < n; i++) {
      const t = at + Math.pow(Math.random(), 1.5) * spread;
      this.particle(t, amp * powerLaw() * (1 - 0.5 * (t - at) / spread), surface, false);
    }
  }

  /** Un choque entre piedritas: un chasquido seco de milisegundos.
   *  Los grandes suenan más graves (piedras más grandes). A veces
   *  arrastra a otros enseguida: la racha "trk". */
  private particle(at: number, a: number, surface: string, chain: boolean): void {
    if (a < 0.004) return;
    // Cuanto más energía, más grande el pedazo: arenilla, piedrita, cascote.
    const r = Math.random();
    const bank = a > 0.22 && r < 0.75 ? this.clicks.chunk
      : a > 0.1 && r < 0.5 ? this.clicks.big
      : this.clicks.small;
    const buf = bank[Math.floor(Math.random() * bank.length)];
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    // Tierra: más sordo; roca: un poco más seco y agudo.
    src.playbackRate.value = (surface === 'rock' ? 1.1 : surface === 'gravel' ? 1 : 0.8) * (0.9 + Math.random() * 0.2);
    const g = this.ctx.createGain();
    g.gain.value = Math.min(a, 1.2);
    src.connect(g).connect(this.rockIn);
    src.start(at);
    if (!chain) return;
    if (bank === this.clicks.chunk && Math.random() < 0.3) {
      // Un cascote que se suelta y rebota: clac... clac.. clac.clac
      this.tumble(at, a, surface);
    } else if (Math.random() < 0.35) {
      // Racha: otros que ceden enseguida ("trk").
      let t = at;
      const n = 1 + Math.floor(Math.random() * 3);
      for (let i = 0; i < n; i++) {
        t += 0.003 + Math.random() * 0.015;
        this.particle(t, a * (0.3 + Math.random() * 0.5), surface, false);
      }
    }
  }

  /** Rebotes de un pedazo suelto: intervalos y golpes cada vez más chicos. */
  private tumble(at: number, a: number, surface: string): void {
    let t = at, gap = 0.05 + Math.random() * 0.05, amp = a;
    const n = 3 + Math.floor(Math.random() * 4);
    for (let i = 0; i < n; i++) {
      gap *= 0.62 + Math.random() * 0.12;
      amp *= 0.55 + Math.random() * 0.2;
      t += gap;
      this.particle(t, amp, surface, false);
    }
  }

  /** Banco de chasquidos sintéticos. Piedra contra piedra no tiene tono:
   *  un golpe seco de banda ancha. Ruido que se apaga en milisegundos, solo
   *  recortado arriba y abajo con filtros de un polo (sin resonancia: con
   *  resonancia suena a gotas). Chicos (piedritas) y grandes (piedras). */
  private makeClickBank(): ClickBank {
    const sr = this.ctx.sampleRate;
    const make = (tau: number, lp: number, hp: number): AudioBuffer => {
      const len = Math.floor(sr * tau * 7);
      const b = this.ctx.createBuffer(1, len, sr);
      const d = b.getChannelData(0);
      const a = Math.exp((-2 * Math.PI * lp) / sr);
      const h = Math.exp((-2 * Math.PI * hp) / sr);
      let l = 0, hl = 0, peak = 0;
      for (let i = 0; i < len; i++) {
        // Ataque de 0.1 ms y caída exponencial; algo de rugosidad en la caída.
        const env = Math.min(1, i / (sr * 0.0001)) * Math.exp(-i / (tau * sr)) * (0.7 + 0.3 * Math.random());
        const x = (Math.random() * 2 - 1) * env;
        l = (1 - a) * x + a * l;
        hl = (1 - h) * l + h * hl;
        d[i] = l - hl;
        peak = Math.max(peak, Math.abs(d[i]));
      }
      for (let i = 0; i < len; i++) d[i] /= peak || 1;
      return b;
    };
    const small: AudioBuffer[] = [], big: AudioBuffer[] = [];
    for (let i = 0; i < 16; i++) small.push(make(0.0005 + Math.random() * 0.0012, 1500 + Math.random() * 1300, 300));
    for (let i = 0; i < 8; i++) big.push(make(0.0018 + Math.random() * 0.0028, 550 + Math.random() * 500, 100));

    // Cascotes: el "clac" de un pedazo mediano. Un golpe excita unos pocos
    // modos inarmónicos, con Q bajo y caída corta: timbre de piedra, no nota.
    const chunk: AudioBuffer[] = [];
    for (let n = 0; n < 12; n++) {
      const len = Math.floor(sr * 0.035);
      const b = this.ctx.createBuffer(1, len, sr);
      const d = b.getChannelData(0);
      const f0 = 300 + Math.random() * 450;
      const modes = [1, 1.45 + Math.random() * 0.4, 2.2 + Math.random() * 0.7, 3.4 + Math.random() * 1].map((m, k) => {
        const f = f0 * m, q = 1.8 + Math.random() * 1.6;
        const rr = Math.exp((-Math.PI * f) / q / sr), w = (2 * Math.PI * f) / sr;
        return { c1: 2 * rr * Math.cos(w), c2: -rr * rr, g: (1 - rr) / (1 + k * 0.6), y1: 0, y2: 0 };
      });
      const tauEx = 0.0003 + Math.random() * 0.0005, tau = 0.004 + Math.random() * 0.006;
      let peak = 0;
      for (let i = 0; i < len; i++) {
        const x = (Math.random() * 2 - 1) * Math.exp(-i / (tauEx * sr));
        let y = 0.25 * x;
        for (const m of modes) {
          const v = x * m.g + m.c1 * m.y1 + m.c2 * m.y2;
          m.y2 = m.y1;
          m.y1 = v;
          y += v;
        }
        d[i] = y * Math.exp(-i / (tau * sr));
        peak = Math.max(peak, Math.abs(d[i]));
      }
      for (let i = 0; i < len; i++) d[i] /= peak || 1;
      chunk.push(b);
    }
    // Arenilla: granos sordos y suaves, de 1 a 3 ms, sin agudos.
    const sand: AudioBuffer[] = [];
    for (let i = 0; i < 12; i++) sand.push(make(0.001 + Math.random() * 0.002, 800 + Math.random() * 600, 140));
    return { small, big, chunk, sand };
  }

  /** Chasquidos reales: los transitorios ("crac") de los pasos grabados,
   *  recortados en ventanas de ~8 ms con caída rápida. Se suman al banco. */
  private harvestClicks(buffers: AudioBuffer[]): void {
    const sr = this.ctx.sampleRate;
    const pre = Math.floor(sr * 0.0005), len = Math.floor(sr * 0.008), gap = Math.floor(sr * 0.012);
    for (const buf of buffers) {
      const src = buf.getChannelData(0);
      let max = 0;
      for (let i = 0; i < src.length; i++) max = Math.max(max, Math.abs(src[i]));
      // Picos locales fuertes, separados entre sí.
      const peaks: number[] = [];
      for (let i = pre; i < src.length - len && peaks.length < 6; i++) {
        const v = Math.abs(src[i]);
        if (v < 0.3 * max) continue;
        if (peaks.length && i - peaks[peaks.length - 1] < gap) continue;
        let isMax = true;
        for (let k = -24; k <= 24 && isMax; k++) if (Math.abs(src[i + k] ?? 0) > v) isMax = false;
        if (isMax) peaks.push(i);
      }
      for (const p of peaks) {
        const b = this.ctx.createBuffer(1, len, sr);
        const d = b.getChannelData(0);
        for (let i = 0; i < len; i++) {
          const env = Math.min(1, i / pre) * Math.exp(-Math.max(0, i - pre) / (sr * 0.0018));
          d[i] = src[p - pre + i] * env;
        }
        // Opacos: pasa-bajos de un polo a ~2 kHz, dos veces.
        const a = Math.exp((-2 * Math.PI * 2000) / sr);
        for (let pass = 0; pass < 2; pass++) {
          let l = 0;
          for (let i = 0; i < len; i++) d[i] = l = (1 - a) * d[i] + a * l;
        }
        let peak = 0;
        for (let i = 0; i < len; i++) peak = Math.max(peak, Math.abs(d[i]));
        for (let i = 0; i < len; i++) d[i] /= peak || 1;
        this.clicks.small.push(b);
      }
    }
  }

  /** La piedra pisa una piedrita: un crac seco de piedra contra piedra. */
  pebbleCrack(speed: number, distance: number): void {
    const now = this.ctx.currentTime;
    if (now - this.lastPebble < 0.04) return;
    this.lastPebble = now;
    const att = 1 / (1 + distance / 8);
    const g = att * clamp(0.3 + speed / 1.5, 0.3, 1) * (0.7 + Math.random() * 0.6);
    // Un chasquido fuerte con su racha, y la piedrita que se parte.
    this.particle(now, 0.9 * g, 'gravel', true);
    this.avalanche(now + 0.004, 3 + Math.floor(Math.random() * 4), 0.03, 0.4 * g, 'gravel');
  }

  /** La piedra se detiene: un último crujido y arena que sigue cayendo. */
  private settle(att: number, surface: string): void {
    const now = this.ctx.currentTime;
    this.thump(0.25 * att, 36 + Math.random() * 8, 0.45, 0, undefined, this.rockIn);
    // Lo último que cede abajo, y unas piedritas sueltas que se acomodan.
    this.avalanche(now + 0.01, surface === 'gravel' ? 14 : 8, 0.18, 0.5 * att, surface);
    const n = surface === 'gravel' ? 10 : 6;
    for (let i = 0; i < n; i++) {
      const at = now + 0.15 + Math.pow(Math.random(), 1.8) * 1.1;
      this.particle(at, att * 0.4 * powerLaw() * (1 - (at - now) / 1.4), surface, true);
    }
  }

  /** Oído (cámara) y piedra en el mundo: dirección, aire y eco. */
  setSpace(ear: Vec3, forward: Vec3, rock: Vec3): void {
    const t = this.ctx.currentTime;
    const L = this.ctx.listener;
    if (L.positionX) {
      L.positionX.setTargetAtTime(ear.x, t, 0.02);
      L.positionY.setTargetAtTime(ear.y, t, 0.02);
      L.positionZ.setTargetAtTime(ear.z, t, 0.02);
      L.forwardX.setTargetAtTime(forward.x, t, 0.02);
      L.forwardY.setTargetAtTime(forward.y, t, 0.02);
      L.forwardZ.setTargetAtTime(forward.z, t, 0.02);
      L.upX.value = 0;
      L.upY.value = 1;
      L.upZ.value = 0;
    } else {
      L.setPosition(ear.x, ear.y, ear.z);
      L.setOrientation(forward.x, forward.y, forward.z, 0, 1, 0);
    }
    const P = this.rockPan;
    P.positionX.setTargetAtTime(rock.x, t, 0.02);
    P.positionY.setTargetAtTime(rock.y, t, 0.02);
    P.positionZ.setTargetAtTime(rock.z, t, 0.02);
    // De lejos el aire se come los agudos y pesa más el eco.
    const d = Math.hypot(rock.x - ear.x, rock.y - ear.y, rock.z - ear.z);
    this.rockAir.frequency.setTargetAtTime(clamp(20000 / (1 + d / 7), 700, 20000), t, 0.1);
    // De cerca, nada de eco: con los golpes graves sonaba a trueno.
    this.rockWet.gain.setTargetAtTime(clamp((d - 12) / 80, 0, 0.4), t, 0.1);
  }

  /** Eco de montaña: algunos rebotes sueltos y una cola difusa y oscura. */
  private makeMountainEcho(): AudioBuffer {
    const sr = this.ctx.sampleRate;
    const len = Math.floor(sr * 1.6);
    const b = this.ctx.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch);
      // Cola: ruido que se apaga, filtrado pasa-bajos a mano.
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const tt = i / sr;
        lp += 0.12 * ((Math.random() * 2 - 1) - lp);
        d[i] = lp * 0.3 * Math.exp(-tt / 0.3) * Math.min(1, tt / 0.04);
      }
      // Rebotes en laderas: unos pocos ecos discretos, distintos por oído.
      for (const [delay, g] of [[0.19, 0.5], [0.37, 0.32], [0.62, 0.22], [1.05, 0.12]] as const) {
        const at = Math.floor((delay + (ch ? 0.023 : 0) + Math.random() * 0.02) * sr);
        for (let k = 0; k < 220 && at + k < len; k++) d[at + k] += g * (Math.random() * 2 - 1) * Math.exp(-k / 60);
      }
    }
    return b;
  }

  /** Quejido de esfuerzo. Respeta una pausa mínima para no repetirse y,
   *  salvo que sea urgente (atajar, golpe), una pausa general entre quejidos
   *  de 2.5–4 s. Cada uno sale distinto: con dos grabaciones, varía tono,
   *  color de la voz, largo (a veces solo el arranque, "hm!"), punto de
   *  arranque y brillo; más esfuerzo → más fuerte, más largo y más brillante. */
  private grunt(gain: number, minGap: number, rate = 1, opts: { urgent?: boolean; effort?: number } = {}): boolean {
    const now = this.ctx.currentTime;
    if (!this.samples) return false;
    const since = now - this.lastGrunt;
    if (since < minGap) return false;
    if (!opts.urgent && since < 2.5 + Math.random() * 1.5) return false;
    const effort = clamp(opts.effort ?? 0.5, 0, 1);
    const buf = this.pick(this.samples.grunt);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const pitch = rate * (0.88 + Math.random() * 0.22) * lerp(0.96, 1.04, effort);
    src.playbackRate.value = pitch;
    // Color de la voz: un realce o recorte suave en un lugar distinto cada vez.
    const color = this.ctx.createBiquadFilter();
    color.type = 'peaking';
    color.frequency.value = 500 + Math.random() * 1500;
    color.Q.value = 1;
    color.gain.value = -5 + Math.random() * 10;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = lerp(1800, 6000, effort) * (0.7 + Math.random() * 0.6);
    const g = this.ctx.createGain();
    const vol = gain * (0.75 + Math.random() * 0.45);
    const offset = Math.random() * 0.06;
    const full = (buf.duration - offset) / pitch;
    // Corto ("hm!") o entero: con poco esfuerzo, más seguido corto.
    const short = Math.random() < lerp(0.55, 0.2, effort);
    const dur = short ? full * (0.35 + Math.random() * 0.25) : full;
    g.gain.setValueAtTime(vol, now);
    if (short) g.gain.setTargetAtTime(0.0001, now + dur * 0.8, 0.05);
    src.connect(color).connect(lp).connect(g).connect(this.master);
    src.start(now, offset);
    src.stop(now + dur + 0.3);
    this.lastGrunt = now + dur;
    // El jadeo espera a que termine el quejido.
    this.nextBreath = Math.max(this.nextBreath, now + dur + 0.15);
    // Cada tanto, después del quejido suelta el aire.
    if (!opts.urgent && Math.random() < 0.3) this.sigh(effort * 0.7, true);
    return true;
  }

  /** Suspiro al dejar de empujar: una exhalación larga que baja. Si hay
   *  grabaciones, un jadeo estirado y apagado; debajo, aire con formantes de
   *  "ah" que cae de tono. */
  private sigh(fatigue: number, soft = false): void {
    const now = this.ctx.currentTime;
    // Si recién soltó un quejido, espera a que termine.
    const at = Math.max(now + 0.12, this.lastGrunt + 0.05 + (soft ? Math.random() * 0.2 : 0));
    // Suave (después de un quejido): más corto y más bajo.
    const dur = lerp(1.0, 1.5, fatigue) * (0.9 + Math.random() * 0.2) * (soft ? 0.6 : 1);
    const vol = lerp(0.35, 0.6, fatigue) * (0.85 + Math.random() * 0.3) * (soft ? 0.55 : 1);
    if (this.samples) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.pick(this.samples.pant);
      src.playbackRate.value = 0.74 + Math.random() * 0.08;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(3200, at);
      lp.frequency.exponentialRampToValueAtTime(1100, at + dur);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, at);
      g.gain.exponentialRampToValueAtTime(vol, at + 0.07);
      g.gain.setTargetAtTime(0.0001, at + dur * 0.35, dur * 0.25);
      src.connect(lp).connect(g).connect(this.master);
      src.start(at);
      src.stop(at + dur + 0.3);
    }
    // Aire: dos formantes de "ah" que bajan, como una exhalación larga.
    for (const [f0, f1, k] of [[760, 560, 1], [1250, 950, 0.6]] as const) {
      this.burst({ at, dur, gain: vol * 0.12 * k, type: 'bandpass', freq: f0, freqEnd: f1, q: 1.6, attack: 0.09 });
    }
    this.nextBreath = Math.max(this.nextBreath, at + dur + 0.4);
  }

  /** Jadeo fuerte suelto, de esfuerzo (no del ritmo de la respiración). */
  private hardPant(fatigue: number): void {
    const now = this.ctx.currentTime;
    if (!this.samples || now < this.lastGrunt) return; // no pisar un quejido
    const rate = lerp(0.9, 1.02, fatigue) * (0.94 + Math.random() * 0.12);
    const d = this.play(this.pick(this.samples.pant), lerp(0.6, 0.85, fatigue) * (0.85 + Math.random() * 0.3), rate, { lowpass: 3500 + Math.random() * 4500 });
    this.nextBreath = Math.max(this.nextBreath, now + d + 0.2);
  }

  /** Elige una grabación al azar sin repetir la anterior. */
  private pick(set: AudioBuffer[]): AudioBuffer {
    const last = this.lastPick.get(set) ?? -1;
    let i = Math.floor(Math.random() * set.length);
    if (set.length > 1 && i === last) i = (i + 1) % set.length;
    this.lastPick.set(set, i);
    return set[i];
  }

  /** Reproduce una grabación una vez. Devuelve cuánto dura (s). */
  private play(buffer: AudioBuffer, gain: number, rate = 1, opts: { lowpass?: number; at?: number } = {}): number {
    const t = opts.at ?? this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = rate;
    const g = this.ctx.createGain();
    g.gain.value = gain;
    let out: AudioNode = src;
    if (opts.lowpass) {
      const f = this.ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = opts.lowpass;
      out = out.connect(f);
    }
    out.connect(g).connect(this.master);
    src.start(t);
    return buffer.duration / rate;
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
    if (this.grunt(0.6 + 0.3 * strength, 0.3, 1, { urgent: true, effort: 0.6 + 0.4 * strength })) return;
    this.burst({ at: this.ctx.currentTime + 0.05, dur: 0.45, gain: 0.12 + 0.1 * strength, type: 'bandpass', freq: 900, q: 1.4, attack: 0.02, freqEnd: 600 });
  }

  /** La piedra pasa y lo aparta de un golpe. */
  knocked(): void {
    this.thump(0.5, 60, 0.3, 0.6);
    if (this.grunt(0.8, 0.3, 1.08, { urgent: true, effort: 0.9 })) return;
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
    dest?: AudioNode;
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
    src.connect(f).connect(g).connect(opts.dest ?? this.master);
    src.start(t, Math.random() * 2);
    src.stop(t + opts.dur + 0.05);
  }

  /** Golpe grave: seno con caída de tono más un chasquido. */
  private thump(gain: number, freq: number, dur: number, click = 0.5, at?: number, dest: AudioNode = this.master): void {
    const t = at ?? this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(freq, t);
    o.frequency.exponentialRampToValueAtTime(freq * 0.6, t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(dest);
    o.start(t);
    o.stop(t + dur + 0.05);
    if (click > 0) this.burst({ at: t, dur: 0.08, gain: gain * click, type: 'lowpass', freq: 900, dest });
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
    this.thump(0.7 * g, lerp(70, 40, clamp(strength / 5, 0, 1)), 0.5, 0.9, undefined, this.rockIn);
    this.burst({ dur: 0.6, gain: 0.1 * g, type: 'bandpass', freq: 1300, q: 0.6, attack: 0.01, dest: this.rockIn });
  }

  step(surface: string, pushing: boolean, running = 0): void {
    const gravel = surface === 'gravel';
    if (this.samples) {
      const run = running > 0.5;
      const buf = this.pick(run ? this.samples.run : this.samples.walk);
      // La arena grabada sirve de base; la superficie cambia el tono.
      const rate = (surface === 'rock' ? 1.18 : surface === 'landing' ? 1.06 : 1) * (0.93 + Math.random() * 0.14);
      // Caminando, pasos discretos; empujando, el pie se clava con más peso.
      const gain = (pushing ? 0.32 : run ? 0.25 : 0.17) * (0.85 + Math.random() * 0.3);
      this.play(buf, gain, rate, surface === 'rock' ? { lowpass: 2500 } : {});
      // En el pedregal, encima, el crujido de piedritas.
      if (gravel) this.burst({ dur: 0.14, gain: 0.04, type: 'bandpass', freq: 3000, q: 0.6, attack: 0.01 });
      return;
    }
    this.burst({
      dur: gravel ? 0.14 : 0.09,
      gain: pushing ? 0.07 : 0.05,
      type: gravel ? 'bandpass' : 'lowpass',
      freq: gravel ? 3000 : 700,
      q: 0.6,
      attack: 0.01,
    });
  }

  /** Agotado: una exhalación larga y pesada (las manos siguen en la piedra). */
  exhausted(): void {
    if (this.samples) {
      const d = this.play(this.pick(this.samples.pant), 0.9, 0.88);
      this.nextBreath = Math.max(this.nextBreath, this.ctx.currentTime + d + 0.1);
      return;
    }
    this.burst({ dur: 1.3, gain: 0.2, type: 'bandpass', freq: 650, q: 0.7, attack: 0.05, freqEnd: 420 });
  }

  handsOff(): void {
    this.burst({ dur: 0.25, gain: 0.05, type: 'bandpass', freq: 1500, q: 0.5, attack: 0.02 });
  }

  handsOn(): void {
    this.thump(0.15, 80, 0.15, 0.3);
  }

  /** Un latido: "lub" grave y "dub" más suave. Más fuerte con el cansancio
   *  y con el esfuerzo (empujando fuerte, y un rato después de soltar). Con
   *  esfuerzo suma un golpe sordo audible también en parlantes chicos. */
  private heartbeat(fatigue: number, exhausted: boolean, effort: number): void {
    const tired = Math.max(0, (fatigue - 0.2) / 0.8) ** 1.4 * (exhausted ? 0.55 : 0.4);
    const pushing = clamp((effort - 0.3) / 0.6, 0, 1) ** 1.2 * 0.42;
    const g = Math.max(tired, pushing);
    if (g < 0.01) return;
    const t = this.ctx.currentTime;
    const thud = 0.25 * clamp(effort, 0, 1);
    this.thump(g, 52, 0.16, thud);
    this.thump(g * 0.6, 44, 0.14, thud * 0.6, t + 0.17);
  }

  /** Por cuadro: capas continuas y respiración. */
  update(f: AudioFrame, dt: number): void {
    const now = this.ctx.currentTime;
    // El corazón: un latido cada vez que la fase vuelve a empezar.
    if (f.heartPhase < this.lastHeart) {
      // Esfuerzo del momento: fuerza que hace ahora o lo que le queda de antes.
      const effortNow = Math.max(f.pushing ? clamp(f.strain, 0, 1) * 0.8 + 0.2 * this.exertion : 0, this.exertion);
      this.heartbeat(f.fatigue, f.exhausted, effortNow);
    }
    this.lastHeart = f.heartPhase;
    const att = 1 / (1 + f.rockDistance / 8);
    this.rockRoll(f, att, dt);

    // Asentarse: venía rodando un rato y se frena apoyada.
    if (f.rockSpeed > 0.25 && f.rockContact > 0.5) this.movingTime += dt;
    else if (f.rockSpeed < 0.06 && f.rockContact > 0.5) {
      if (this.movingTime > 0.6) this.settle(att, f.rockSurface);
      this.movingTime = 0;
    } else if (f.rockContact < 0.5) this.movingTime = 0;

    // Arrancar a empujar: un quejido al hacer fuerza, si venía sin empujar.
    if (f.pushing) {
      // No siempre: la mitad de las veces arranca en silencio.
      if (this.pushOff > 1.5 && Math.random() < 0.5) this.grunt(lerp(0.45, 0.7, f.fatigue), 1.2, 1, { effort: 0.3 + 0.4 * f.fatigue });
      this.pushOff = 0;
      this.pushTime += dt;
      // Esfuerzo acumulado: sube empujando, más rápido con más fuerza.
      this.exertion = Math.min(1, this.exertion + dt * (0.02 + 0.16 * clamp(f.strain, 0, 1)));
    } else {
      // Soltó: el cuerpo se recupera de a poco (unos 7 s).
      this.exertion *= Math.exp(-dt / 7);
      // Deja de empujar después de un rato: suelta el aire.
      if (this.pushOff === 0 && this.pushTime > 1.2 && !f.exhausted) this.sigh(f.fatigue);
      this.pushOff += dt;
      this.pushTime = 0;
    }

    // Cuesta hacerla rodar: la está levantando sobre una arista (el centro
    // sube mientras empuja), está parada sobre un costado, o hace bastante
    // fuerza y avanza poco. Cada vez que se pone así, un quejido de esfuerzo.
    const lifting = clamp((f.rockRise - 0.03) / 0.1, 0, 1);
    const tall = clamp((f.rockHeight - 0.88) / 0.06, 0, 1);
    const grinding = clamp((f.strain - 0.45) / 0.35, 0, 1) * (1 - clamp(f.rockSpeed / 0.6, 0, 1));
    const struggle = f.pushing && !f.exhausted ? Math.max(lifting, grinding) * (0.75 + 0.25 * tall) + 0.25 * tall * grinding : 0;
    if (!this.struggling && struggle > 0.55) {
      this.struggling = true;
      if (now - this.lastStruggle > 5 + Math.random() * 3 && this.grunt(lerp(0.5, 0.75, f.fatigue) * (0.8 + 0.3 * struggle), 1.2, 1, { effort: struggle })) {
        this.lastStruggle = now;
        // Que el siguiente sonido de esfuerzo sostenido no se le pegue.
        this.nextHardSound = Math.max(this.nextHardSound, now + 2);
      }
    } else if (this.struggling && struggle < 0.3) {
      this.struggling = false;
    }

    // Cuesta empujar: hace mucha fuerza y la piedra casi no avanza (pendiente
    // fuerte, trabada). Al ponerse difícil, un quejido; mientras siga así,
    // cada tanto un quejido o un jadeo fuerte, más seguido con cansancio.
    const hard = f.pushing && !f.exhausted
      ? clamp((f.strain - 0.65) / 0.3, 0, 1) * (1 - clamp(f.rockSpeed / 0.5, 0, 1))
      : 0;
    if (hard > 0.5) {
      const wasEasy = this.hardTime < 0.35;
      this.hardTime += dt;
      if (wasEasy && this.hardTime >= 0.35) {
        // Se puso difícil.
        this.grunt(lerp(0.55, 0.8, f.fatigue), 1.5, 1, { effort: 0.7 + 0.3 * f.fatigue });
        this.nextHardSound = now + lerp(5, 3, f.fatigue) * (0.8 + Math.random() * 0.4);
      } else if (this.hardTime >= 0.35 && now >= this.nextHardSound) {
        if (Math.random() < 0.65) {
          this.hardPant(f.fatigue);
        } else {
          this.grunt(lerp(0.45, 0.7, f.fatigue), 1.5, 1, { effort: hard });
        }
        this.nextHardSound = now + lerp(7, 3.5, f.fatigue) * (0.75 + Math.random() * 0.5);
      }
    } else {
      this.hardTime = Math.max(0, this.hardTime - dt * 2);
    }

    // Respiración: tranquila → audible → jadeo.
    if (now >= this.nextBreath) {
      // La correa: respiración pesada y lenta, de agotamiento, aunque no lo esté.
      // Al soltar después de un esfuerzo sigue jadeando y se va calmando.
      const recovering = f.pushing ? 0 : 0.95 * this.exertion;
      const calm = lerp(4.2, 1.0, Math.pow(Math.max(f.fatigue, recovering * 0.8), 0.8));
      const period = lerp(calm, 3.4, f.leash);
      const effort = Math.max(Math.pow(f.fatigue, 1.2), 0.6 * clamp(f.strain, 0, 1), recovering);
      const vol = Math.max(lerp(0.012, 0.16, effort) * (f.pushing ? 1.2 : 1), 0.17 * f.leash);
      // Con esfuerzo alto (o la correa), jadeo grabado en vez del soplido.
      const heavy = Math.max(effort, 0.9 * f.leash);
      if (this.samples && heavy > 0.45) {
        const k = clamp((heavy - 0.45) / 0.55, 0, 1);
        const rate = lerp(0.9, 1.05, Math.pow(f.fatigue, 0.8)) * lerp(1, 0.86, f.leash) * (0.94 + Math.random() * 0.12);
        const dyn = 0.8 + Math.random() * 0.35;
        const d = this.play(this.pick(this.samples.pant), lerp(0.25, 0.8, k) * (f.pushing ? 1.1 : 1) * dyn, rate, { lowpass: 3000 + Math.random() * 5000 });
        this.nextBreath = now + d + lerp(0.7, 0.05, k) * (0.8 + Math.random() * 0.4);
        this.breathIn = true;
      } else if (this.breathIn) {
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
