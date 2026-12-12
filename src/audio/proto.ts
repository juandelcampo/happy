// Sonido del prototipo: Web Audio API. Viento, pasos y jadeo usan las
// grabaciones de public/audio; el resto sigue sintetizado. Mientras las
// grabaciones cargan (o si fallan), suena la versión sintetizada.

import { P } from '../config.ts';
import { clamp, lerp, smoothstep } from '../player/state.ts';
import { levelTo, seamless } from './loops.ts';
import { type ChannelId, bus } from './mixer.ts';
import { StoneBreath, type StonePant } from './stoneBreath.ts';
import { StoneWhisper } from './stoneWhisper.ts';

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
  /** 0..1: el suelo bajo la piedra, mojado (barro) y con nieve. */
  rockWet: number;
  rockSnow: number;
  rockGrounded: boolean;
  rockDistance: number; // m desde el jugador
  strain: number; // 0..1+: cuánta fuerza se hace (fracción de la máxima)
  fatigue: number;
  heartPhase: number; // 0..1 dentro del latido
  heartAbove: number; // latidos por minuto por encima del reposo
  exhausted: boolean;
  pushing: boolean;
  surface: string;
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
  /** Ripio que se arrastra: ~2 s, arranca de golpe, se sostiene y se apaga. */
  slide: AudioBuffer[];
  /** El cuerpo que cae sobre el ripio: el golpe a ~0,1 s y la cola de piedritas. */
  bodyHit: AudioBuffer;
  /** El ripio que salta con el golpe: se suma al del cuerpo. */
  gravelHit: AudioBuffer[];
  /** Pierde pie: los pies que se enredan y raspan. */
  trip: AudioBuffer;
}

interface ClickBank {
  small: AudioBuffer[];
  big: AudioBuffer[];
  chunk: AudioBuffer[];
  sand: AudioBuffer[];
}

/** Margen del contexto de la música (s): a una canción no se le nota el atraso. */
const MUSIC_LATENCY = 0.25;

/** El oído de un contexto: en la cámara, mirando hacia `forward`. */
function listen(ctx: AudioContext, ear: Vec3, forward: Vec3): void {
  const t = ctx.currentTime;
  const L = ctx.listener;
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
  /** Granos pendientes por destino; se mezclan juntos en flushGrains(). */
  private grains = new Map<AudioNode, { at: number; buf: AudioBuffer; rate: number; gain: number }[]>();
  private grainFlush = false;
  /** Un panner fijo por mano (antes uno nuevo por cada apoyo). */
  private handPans: StereoPannerNode[] = [];
  private windGain: GainNode;
  private nextBreath = 0;
  private breathIn = true;
  private lastHeart = 0;
  private ambient: BiquadFilterNode;
  /** Lo que la piedra apaga del mundo cuando uno se aleja (stoneBreath.ts). */
  private worldHush: GainNode;
  private stone: StoneBreath;
  private whisper: StoneWhisper;
  /** Los pasos, lejos de la piedra: sordos, como sin suelo. */
  private stepsLp: BiquadFilterNode;
  /** Y sin quejidos: en lo negro no se queja (Juan). */
  private gruntFade: GainNode;
  /** Y en lo negro, latidos (heartStep): qué pie toca, y cuándo fue el último. */
  private heartFoot = false;
  private heartStepAt = -9;
  private away = 0;
  private stonePants: StonePant[] = [];
  /** Cuándo tomó aire él por última vez (reloj del audio). */
  private inhaledAt = 0;
  private paused = false;
  private silence = 0;
  private volume = 1;
  /** Sin corazón, respiración ni quejidos (la cinemática del final). */
  quietBody = false;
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
  private lastSting = 0;
  // La voz (respiración, jadeos, suspiros, quejidos) es un solo canal: una
  // cosa por vez. Lo que suena ahora, para poder cortarlo, y cuándo termina.
  private voice: { srcs: AudioScheduledSourceNode[]; gains: GainNode[]; end: number } | null = null;
  private voiceEnd = 0;
  // Lo que hace el pecho, para la cámara: tramos de inhalar, exhalar, jadeo
  // (sigue la envolvente de la grabación) y contener (durante un quejido).
  private chest: { t0: number; t1: number; kind: 'in' | 'out' | 'env' | 'hold'; depth: number; env?: Float32Array; rate?: number; from: number }[] = [];
  private chestLift = 0.3;
  private pantEnv = new Map<AudioBuffer, Float32Array>();
  /** En cada jadeo grabado, dónde termina de tomar aire y empieza a soltarlo (tramos de 10 ms). */
  private pantOut = new Map<Float32Array, number>();
  // Ambiente: capas de vida que dependen de la hora y la altura.
  private windAlt: GainNode;
  private windPan!: StereoPannerNode;
  /** El ripio, más sordo en el barro y en la nieve. */
  private gritLp!: BiquadFilterNode;
  /** Cerca de la cima: cuánto se apagó el mundo (0..1). */
  quiet = 0;
  private cicadaBus: GainNode;
  private cricketBus: GainNode;
  private birdBus: GainNode;
  private crickets: { gate: GainNode; period: number; next: number }[] = [];
  private cricketSynth = true;
  private cicadaSynth: GainNode;
  private birds: AudioBuffer[] = [];
  private nextBird = 0;
  private birdLevel = 0;
  /** Las chicharras cantan a ratos: cuándo cambia y si ahora cantan. */
  private cicadaNext = 0;
  private cicadaPan!: StereoPannerNode;
  private cicadaLp!: BiquadFilterNode;
  /** De dónde cantan (x, z en m); vacío: de todos lados, como antes. */
  private cicadaSpots: { x: number; z: number }[] = [];
  /** Cuánto llegan desde esos lugares ahora (0..1). */
  private cicadaNear = 1;
  private cicadaOn = false; // la primera vuelta la prende
  private cicadaStarted = false; // ya hubo una tanda desde que clareó
  // Sucesos sueltos: una mosca de mañana, lobos lejanos de noche.
  private fly: { buf: AudioBuffer; trim: number } | null = null;
  private nextFly = 0;
  private wolves: AudioBuffer[] = [];
  private wolfTrim = 0;
  private nextWolf = 0;
  /** Eco de montaña para lo que suena lejos (los lobos). */
  private farEcho: ConvolverNode;
  /** El eco de la piedra y si le está llegando sonido (ver setSpace). */
  private rockEcho!: ConvolverNode;
  private rockEchoOn = true;
  private rockEchoOffAt = 0;
  // Canales de la mezcla (mixer.ts): el ripio y los golpes van al canal de
  // la piedra; lo demás, directo a la salida o al filtro del ambiente.
  private rockGrit: GainNode;
  private rockHits: GainNode;
  private ears: BiquadFilterNode;
  /** Desprendimientos: su propio canal, ubicado donde caen. */
  private fallIn: GainNode;
  private fallPan: PannerNode;
  private out: Record<'pasos' | 'manos' | 'respiracion' | 'quejidos' | 'corazon' | 'cuerpo' | 'cartel' | 'meteorito' | 'mosca' | 'lobos', GainNode>;

  constructor() {
    this.ctx = new AudioContext();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0;
    // Un golpe fuerte en la cabeza deja todo sordo un momento (fallHit).
    this.ears = this.ctx.createBiquadFilter();
    this.ears.type = 'lowpass';
    this.ears.frequency.value = 20000;
    this.ears.Q.value = 0.5;
    this.master.connect(this.ears).connect(this.ctx.destination);
    this.noise = this.makeNoise(3);
    // Sonidos del mundo (viento; después cigarras, pájaros): pasan por un
    // filtro que se va cerrando lejos de la piedra.
    this.ambient = this.ctx.createBiquadFilter();
    this.ambient.type = 'lowpass';
    this.ambient.frequency.value = 20000;
    this.ambient.Q.value = 0.5;
    this.worldHush = this.ctx.createGain();
    this.ambient.connect(this.worldHush).connect(this.master);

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
    const ch = (id: ChannelId, dest: AudioNode = this.master) => bus(this.ctx, id, dest);
    this.gruntFade = this.ctx.createGain();
    this.gruntFade.connect(this.master);
    this.stepsLp = this.ctx.createBiquadFilter();
    this.stepsLp.type = 'lowpass';
    this.stepsLp.frequency.value = 20000;
    this.stepsLp.Q.value = 0.5;
    this.stepsLp.connect(this.master);
    this.out = {
      pasos: ch('pasos', this.stepsLp),
      manos: ch('manos'),
      respiracion: ch('respiracion'),
      quejidos: ch('quejidos', this.gruntFade),
      corazon: ch('corazon'),
      cuerpo: ch('cuerpo'),
      cartel: ch('cartel'),
      meteorito: ch('meteorito'),
      mosca: ch('mosca', this.ambient),
      lobos: ch('lobos', this.ambient),
    };
    humFilter.connect(this.humGain).connect(this.out.cartel);

    // Canal de la piedra.
    this.rockIn = this.ctx.createGain();
    this.rockAir = this.ctx.createBiquadFilter();
    this.rockAir.type = 'lowpass';
    this.rockAir.frequency.value = 20000;
    this.rockAir.Q.value = 0.5;
    this.rockPan = this.ctx.createPanner();
    this.rockPan.panningModel = 'equalpower';
    this.rockPan.distanceModel = 'linear';
    this.rockPan.rolloffFactor = 0; // el volumen por distancia lo llevamos a mano
    // Todo lo de la piedra más opaco: estante de agudos −12 dB desde 1,2 kHz
    // (con −8 dB desde 2 kHz el ripio sonaba demasiado brillante).
    const dull = this.ctx.createBiquadFilter();
    dull.type = 'highshelf';
    dull.frequency.value = 1200;
    dull.gain.value = -12;
    this.rockIn.connect(dull).connect(this.rockAir).connect(this.rockPan).connect(this.master);
    this.rockWet = this.ctx.createGain();
    this.rockWet.gain.value = 0;
    const echo = this.ctx.createConvolver();
    echo.buffer = this.makeMountainEcho();
    this.rockAir.connect(this.rockWet).connect(echo).connect(this.master);
    this.rockEcho = echo;
    this.gritLp = this.ctx.createBiquadFilter();
    this.gritLp.type = 'lowpass';
    this.gritLp.frequency.value = 16000;
    this.gritLp.connect(this.rockIn);
    this.rockGrit = ch('ripio', this.gritLp);
    this.rockHits = ch('golpes', this.rockIn);
    this.farEcho = this.ctx.createConvolver();
    this.farEcho.buffer = echo.buffer;
    this.fallPan = this.ctx.createPanner();
    this.fallPan.panningModel = 'equalpower';
    this.fallPan.distanceModel = 'linear';
    this.fallPan.rolloffFactor = 0; // la distancia la lleva cada sonido
    const fallDull = this.ctx.createBiquadFilter();
    fallDull.type = 'highshelf';
    fallDull.frequency.value = 1500;
    fallDull.gain.value = -9;
    this.fallPan.connect(fallDull).connect(this.master);
    this.fallIn = ch('derrumbes', this.fallPan);
    // Contra la pared, todo retumba un poco.
    const fallWet = this.ctx.createGain();
    fallWet.gain.value = 0.35;
    // El mismo eco que la piedra (una reverb es lo que más pesa en el hilo de
    // audio: con una por cosa, el sonido se cortaba).
    this.fallIn.connect(fallWet).connect(echo);

    // Partículas: banco de chasquidos de milisegundos (ver particle()).
    this.clicks = this.makeClickBank();
    const brown = this.makeBrown(4);
    this.stone = new StoneBreath(this.ctx, ch('alientoPiedra'), brown);
    this.whisper = new StoneWhisper(this.ctx, ch('susurro'));
    this.stone.onExhale = (at) => this.whisper.exhale(at);

    // Viento suave de fondo, con vaivén lento.
    const wind = this.loop(brown, 0.5);
    const wf = this.ctx.createBiquadFilter();
    wf.type = 'lowpass';
    wf.frequency.value = 500;
    this.windGain = this.ctx.createGain();
    this.windGain.gain.value = 0.05;
    this.windSynthGain = this.ctx.createGain();
    this.windAlt = this.ctx.createGain();
    // De donde sopla (setListener lo gira con la vista).
    this.windPan = this.ctx.createStereoPanner();
    wind.connect(wf).connect(this.windSynthGain).connect(this.windGain).connect(this.windAlt).connect(this.windPan).connect(ch('viento', this.ambient));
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

    // Vida: chicharras de día, grillos de noche, pájaros (si hay grabaciones).
    this.cicadaBus = this.ctx.createGain();
    this.cricketBus = this.ctx.createGain();
    this.birdBus = this.ctx.createGain();
    for (const [b, id] of [[this.cricketBus, 'grillos'], [this.birdBus, 'pajaros']] as const) {
      b.gain.value = 0;
      b.connect(ch(id, this.ambient));
    }
    // Las chicharras, desde lugares del llano (sin 3D: un paneo y un filtro
    // para todas; lejos, más bajo y más apagado).
    this.cicadaBus.gain.value = 0;
    this.cicadaPan = this.ctx.createStereoPanner();
    this.cicadaLp = this.ctx.createBiquadFilter();
    this.cicadaLp.type = 'lowpass';
    this.cicadaLp.frequency.value = 12000;
    this.cicadaBus.connect(this.cicadaPan).connect(this.cicadaLp).connect(ch('chicharras', this.ambient));
    this.farEcho.connect(this.out.lobos);
    this.cicadaSynth = this.makeCicadas();
    this.makeCrickets();

    void this.loadSamples();
    void this.loadAmbience();
  }

  private async loadBuffer(name: string): Promise<AudioBuffer> {
    const res = await fetch(`${AUDIO_URL}${name}.ogg`);
    if (!res.ok) throw new Error(`audio ${name}: ${res.status}`);
    return this.ctx.decodeAudioData(await res.arrayBuffer());
  }

  private async loadSamples(): Promise<void> {
    try {
      const all = (names: string[]) => Promise.all(names.map((n) => this.loadBuffer(n)));
      const [wind, walk, run, pant, grunt, slide, bodyHit, gravelHit, trip] = await Promise.all([
        this.loadBuffer('wind'),
        all(range('step_sand_walk', 8)),
        all(range('step_sand_run', 8)),
        all(range('pant_heavy', 3)),
        all(['grunt1', 'grunt2']),
        all(['gravel-slide1', 'gravel-slide2', 'gravel-slide3', 'gravel-slide4']),
        this.loadBuffer('gravel-body-hit'),
        all(['gravel-hit1', 'gravel-hit2']),
        this.loadBuffer('tropiezo'),
      ]);
      this.samples = { wind, walk, run, pant, grunt, slide, bodyHit, gravelHit, trip };
      this.bodyHitPeak = this.peakTime(bodyHit);
      for (const b of gravelHit) this.hitPeak.set(b, this.peakTime(b));
      for (const b of slide) this.slideStart.set(b, this.leadingSilence(b));
      this.harvestClicks([...walk, ...run]);
      for (const b of pant) {
        const env = this.envelope(b);
        this.pantEnv.set(b, env);
        // Toma aire (agudo, más bajo), un silencio y lo suelta (lo más
        // fuerte): desde el pico, para atrás hasta ese silencio.
        let i = env.indexOf(Math.max(...env));
        while (i > 0 && env[i] > 0.08) i--;
        this.pantOut.set(env, i);
        this.stonePants.push({ buffer: b, outAt: i * 0.01 });
      }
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

  /** La piedra se asienta: el ripio de abajo cede y calla. Dice que ya se la puede dejar. */
  seat(surface: string): void {
    this.avalanche(this.ctx.currentTime, 9, 0.35, 0.4, surface);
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
    this.thump(0.55 * g, freq, hard ? 0.18 : 0.28, 0, undefined, this.rockHits);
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
    // En el barro y en la nieve, mucho menos y más sordo (se hunde, no cruje).
    const soft = Math.max(hard ? 0 : 0.8 * f.rockWet, f.rockSnow);
    const K = (gravel ? 1 : hard ? 0.25 : 0.6) * (1 - 0.6 * soft);
    this.gritLp.frequency.setTargetAtTime(16000 - 14500 * soft, this.ctx.currentTime, 0.3);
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
    // En el barro y la nieve, lo que se oye es más el arrastre sordo.
    this.sandTrickle(Math.min(rate * (1.6 + 2 * soft), 400), amp * (0.22 + 0.25 * soft), dt + 0.03);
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
        const buf = bank[Math.floor(Math.random() * bank.length)];
        this.grain(this.sandT, buf, 0.85 + Math.random() * 0.3, amp * (0.4 + Math.random() * 0.6), this.rockGrit);
      }
      this.sandT += -Math.log(1 - Math.random()) / rate;
    }
  }

  /** Muchos chasquidos casi juntos: lo que pasa abajo en un golpe. */
  private avalanche(at: number, n: number, spread: number, amp: number, surface: string, out: AudioNode = this.rockGrit): void {
    // Arenilla que se escurre con el golpe.
    for (let i = 0; i < n * 2; i++) {
      const buf = this.clicks.sand[Math.floor(Math.random() * this.clicks.sand.length)];
      this.grain(at + Math.random() * spread * 2.5, buf, 1, amp * 0.25 * (0.4 + Math.random() * 0.6), out);
    }
    for (let i = 0; i < n; i++) {
      const t = at + Math.pow(Math.random(), 1.5) * spread;
      this.particle(t, amp * powerLaw() * (1 - 0.5 * (t - at) / spread), surface, false, out);
    }
  }

  /** Un choque entre piedritas: un chasquido seco de milisegundos.
   *  Los grandes suenan más graves (piedras más grandes). A veces
   *  arrastra a otros enseguida: la racha "trk". */
  private particle(at: number, a: number, surface: string, chain: boolean, out: AudioNode = this.rockGrit): void {
    if (a < 0.004) return;
    // Cuanto más energía, más grande el pedazo: arenilla, piedrita, cascote.
    const r = Math.random();
    const bank = a > 0.22 && r < 0.75 ? this.clicks.chunk
      : a > 0.1 && r < 0.5 ? this.clicks.big
      : this.clicks.small;
    const buf = bank[Math.floor(Math.random() * bank.length)];
    // Tierra: más sordo; roca: un poco más seco y agudo.
    const rate = (surface === 'rock' ? 1.1 : surface === 'gravel' ? 1 : 0.8) * (0.9 + Math.random() * 0.2);
    this.grain(at, buf, rate, Math.min(a, 1.2), out);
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
    this.thump(0.25 * att, 36 + Math.random() * 8, 0.45, 0, undefined, this.rockHits);
    // Lo último que cede abajo, y unas piedritas sueltas que se acomodan.
    this.avalanche(now + 0.01, surface === 'gravel' ? 14 : 8, 0.18, 0.5 * att, surface);
    const n = surface === 'gravel' ? 10 : 6;
    for (let i = 0; i < n; i++) {
      const at = now + 0.15 + Math.pow(Math.random(), 1.8) * 1.1;
      this.particle(at, att * 0.4 * powerLaw() * (1 - (at - now) / 1.4), surface, true);
    }
  }

  // ── Manos ──────────────────────────────────────────────────────────────

  /** Destino de un sonido de mano: un poco hacia su lado. */
  private handOut(side: number): AudioNode {
    let p = this.handPans[side];
    if (!p) {
      p = this.handPans[side] = this.ctx.createStereoPanner();
      p.pan.value = side === 0 ? -0.45 : 0.45;
      p.connect(this.out.manos);
    }
    return p;
  }

  /** La palma se apoya en la piedra: palmada sorda de piel contra piedra,
   *  y si la mano está sucia, la tierra que cruje entre la palma y la roca.
   *  Con la mano lastimada, a veces un "tss" de dolor. */
  handPlant(side: number, dirt: number, wound: number, hurry: number): void {
    const now = this.ctx.currentTime;
    const out = this.handOut(side);
    const k = clamp(0.7 + 0.6 * hurry, 0.5, 1.4) * (0.8 + Math.random() * 0.4);
    this.burst({ dur: 0.03 + Math.random() * 0.02, gain: 0.11 * k, type: 'bandpass', freq: 700 + Math.random() * 600, q: 0.8, attack: 0.002, dest: out });
    this.thump(0.07 * k, 130 + Math.random() * 50, 0.06, 0, now, out);
    const n = Math.round(1 + dirt * 6 * Math.random());
    for (let i = 0; i < n; i++) this.grit(now + 0.004 + Math.random() * 0.05, 0.05 + 0.08 * dirt, out);
    if (wound > 0.35 && now - this.lastSting > 4 && Math.random() < wound * 0.6) {
      this.lastSting = now;
      // Aire entre los dientes.
      this.burst({ at: now + 0.06, dur: 0.3 + Math.random() * 0.15, gain: 0.045 + 0.04 * wound, type: 'bandpass', freq: 4800 + Math.random() * 1200, q: 1.2, attack: 0.04, dest: this.out.manos });
    }
  }

  /** La palma se despega: un roce corto de piel y, si está sucia, unos
   *  granitos de tierra que caen. */
  handLift(side: number, dirt: number): void {
    const now = this.ctx.currentTime;
    const out = this.handOut(side);
    this.burst({ dur: 0.07 + Math.random() * 0.05, gain: 0.025 * (0.8 + Math.random() * 0.4), type: 'bandpass', freq: 1800 + Math.random() * 900, q: 0.7, attack: 0.02, dest: out });
    const n = Math.round(dirt * 4 * Math.random());
    for (let i = 0; i < n; i++) this.grit(now + 0.05 + Math.random() * 0.3, 0.03 + 0.04 * dirt, out);
  }

  /** La mano se resbala sobre la piedra mojada: piel que patina, un
   *  chirrido corto que baja, y un golpe de aire por la sorpresa. */
  handSlip(side: number): void {
    const now = this.ctx.currentTime;
    const out = this.handOut(side);
    this.burst({ dur: 0.16 + Math.random() * 0.06, gain: 0.06, type: 'bandpass', freq: 2600 + Math.random() * 600, freqEnd: 1300, q: 2.2, attack: 0.01, dest: out });
    this.burst({ at: now + 0.05, dur: 0.12, gain: 0.03, type: 'bandpass', freq: 900, q: 0.8, attack: 0.01, dest: out });
    this.grunt(0.45, 1.5, 1.05, { effort: 0.5 });
  }

  /** Se le va un pie para atrás en el barro: el pie que patina y el cuerpo
   *  que se ataja. */
  footSlip(surface: string, walking = false): void {
    // En lo negro no hay suelo: ni patina ni da un paso de más (sería un latido fuera de ritmo).
    if (this.away > 0.6) return;
    const now = this.ctx.currentTime;
    this.step(surface, true);
    if (this.samples) {
      const sl = this.slidePick(0);
      this.play(sl.buf, 0.5 * (0.85 + Math.random() * 0.3), 0.9 + Math.random() * 0.15, {
        at: now + 0.02, offset: sl.offset, dur: 0.6, lowpass: surface === 'rock' ? 7000 : 4000, dest: this.out.pasos,
      });
    } else this.burst({ at: now + 0.02, dur: 0.28, gain: 0.07, type: 'bandpass', freq: 1100, freqEnd: 450, q: 0.7, attack: 0.03, dest: this.out.pasos });
    this.thump(0.12, 70, 0.12, 0.3, now + 0.18, this.out.cuerpo);
    // Caminando contra la ladera es más un resoplido que una queja.
    this.grunt(walking ? 0.3 : 0.6, 0.8, 1.02, { urgent: true, effort: walking ? 0.5 : 0.7 });
  }

  /**
   * Desprendimientos (world/rockfall.ts), oídos desde donde pasan. `d`: m al
   * oído. El crujido: la piedra que se raja con el sol, seco y agudo, y el
   * primer rodar de arenilla. El hilo: piedritas que se escurren por la
   * pared. El golpe: una piedra que pega contra el suelo.
   */
  rockfall(kind: 'crack' | 'trickle' | 'hit', at: Vec3, d: number, strength = 1, size = 0.5): void {
    const now = this.ctx.currentTime;
    const P = this.fallPan;
    P.positionX.setValueAtTime(at.x, now);
    P.positionY.setValueAtTime(at.y, now);
    P.positionZ.setValueAtTime(at.z, now);
    const att = 1 / (1 + d / 14);
    const out = this.fallIn;
    if (kind === 'crack') {
      this.burst({ dur: 0.05, gain: 0.35 * att, type: 'highpass', freq: 2500, q: 0.7, attack: 0.001, dest: out });
      this.thump(0.25 * att, 140, 0.12, 0.6, now + 0.01, out);
      this.burst({ at: now + 0.04, dur: 0.18, gain: 0.08 * att, type: 'bandpass', freq: 1800, q: 1.4, attack: 0.005, freqEnd: 900, dest: out });
      this.avalanche(now + 0.15, 6, 0.6, 0.5 * att, 'gravel', out);
    } else if (kind === 'trickle') {
      this.avalanche(now, Math.min(12, Math.round(strength)), 0.4, 0.45 * att, 'gravel', out);
    } else {
      const k = clamp(strength, 0, 1) * clamp(size / 0.9, 0.15, 1.4);
      const freq = lerp(95, 38, clamp(size / 1.2, 0, 1)) * (0.9 + Math.random() * 0.2);
      this.thump(0.9 * k * att, freq, 0.25 + 0.35 * clamp(size, 0, 1), 0.7, now, out);
      this.avalanche(now + 0.004, Math.round(4 + 14 * k), 0.06 + 0.1 * k, 0.7 * att * (0.3 + k), 'gravel', out);
    }
  }

  /** Un granito de tierra o arena. */
  private grit(at: number, gain: number, out: AudioNode): void {
    const bank = Math.random() < 0.5 ? this.clicks.sand : this.clicks.small;
    this.grain(at, bank[Math.floor(Math.random() * bank.length)], 0.9 + Math.random() * 0.4, gain * (0.4 + Math.random() * 0.6), out);
  }

  /** Un grano (chasquido de milisegundos) a mezclar. No crea nodos: los
   *  granos de una misma tanda se suman en JS a un solo buffer (flushGrains).
   *  Con un nodo por grano eran cientos por segundo empujando, y el hilo de
   *  audio no daba abasto: se cortaba todo (pasos, respiración), sobre todo
   *  girando la piedra, que suma golpes con avalancha. */
  private grain(at: number, buf: AudioBuffer, rate: number, gain: number, out: AudioNode): void {
    let list = this.grains.get(out);
    if (!list) this.grains.set(out, (list = []));
    list.push({ at, buf, rate, gain });
    if (!this.grainFlush) {
      this.grainFlush = true;
      // Al terminar la tarea actual (el cuadro): todo lo de este cuadro junto.
      queueMicrotask(() => this.flushGrains());
    }
  }

  /** Mezcla los granos pendientes: un buffer y un nodo por destino. */
  private flushGrains(): void {
    this.grainFlush = false;
    const sr = this.ctx.sampleRate;
    const now = this.ctx.currentTime;
    for (const [out, list] of this.grains) {
      let t0 = Infinity, t1 = 0;
      for (const g of list) {
        g.at = Math.max(g.at, now);
        t0 = Math.min(t0, g.at);
        t1 = Math.max(t1, g.at + g.buf.duration / g.rate);
      }
      const b = this.ctx.createBuffer(1, Math.ceil((t1 - t0) * sr) + 2, sr);
      const d = b.getChannelData(0);
      for (const g of list) {
        const src = g.buf.getChannelData(0);
        const off = Math.round((g.at - t0) * sr);
        // Cambio de velocidad con interpolación lineal, como playbackRate.
        const n = Math.min(Math.floor((src.length - 1) / g.rate), d.length - off);
        for (let i = 0; i < n; i++) {
          const x = i * g.rate, j = x | 0;
          d[off + i] += g.gain * (src[j] + (src[j + 1] - src[j]) * (x - j));
        }
      }
      const s = this.ctx.createBufferSource();
      s.buffer = b;
      s.connect(out);
      s.start(t0);
    }
    this.grains.clear();
  }

  // ── Ambiente ───────────────────────────────────────────────────────────

  /** Grabaciones de ambiente en public/audio: cicadas.ogg; crickets_ok.ogg
   *  (los grillos de adelante) sobre crickets.ogg (un fondo más lejano);
   *  fly.ogg (una mosca que pasa); wolf1..3.ogg (aullidos); y, si están,
   *  amb_birds_01.ogg, amb_birds_02.ogg, … (cantos sueltos). Lo que no
   *  cargue queda sintetizado (o en silencio, la mosca y los lobos).
   *  Los niveles (dBFS medios con el bus en 1) se fijan acá. */
  private async loadAmbience(): Promise<void> {
    const tryLoad = async (name: string) => {
      try {
        return await this.loadBuffer(name);
      } catch {
        return null;
      }
    };
    const [cicadas, crickets, cricketsFar, fly, whisper, ...wolves] = await Promise.all(
      ['cicadas', 'crickets_ok', 'crickets', 'fly', 'whisperogg', 'wolf1', 'wolf2', 'wolf3'].map(tryLoad),
    );
    if (cicadas) {
      this.cicadaSynth.gain.setTargetAtTime(0, this.ctx.currentTime, 1);
      this.ambLoop(seamless(this.ctx, cicadas), this.cicadaBus, levelTo(cicadas, -41));
    }
    if (crickets || cricketsFar) {
      this.cricketSynth = false;
      if (crickets) this.ambLoop(seamless(this.ctx, crickets), this.cricketBus, levelTo(crickets, -40));
      // El fondo, más bajo y sin brillo: profundidad, y tapa la repetición
      // del bucle corto de adelante.
      if (cricketsFar) this.ambLoop(seamless(this.ctx, cricketsFar), this.cricketBus, levelTo(cricketsFar, crickets ? -49 : -41), crickets ? 3500 : 0);
    }
    if (fly) this.fly = { buf: fly, trim: levelTo(fly, -40) };
    if (whisper) this.whisper.load(whisper, levelTo(whisper, -38));
    this.wolves = wolves.filter((b): b is AudioBuffer => !!b);
    if (this.wolves.length) this.wolfTrim = levelTo(this.wolves[0], -39);
    for (let i = 1; i <= 12; i++) {
      const b = await tryLoad(`amb_birds_${String(i).padStart(2, '0')}`);
      if (!b) break;
      this.birds.push(b);
    }
  }

  /** Bucle de ambiente: dos copias desfasadas, abiertas en estéreo (cada
   *  una a −3 dB, así el par queda en `trim`). */
  private ambLoop(buffer: AudioBuffer, bus: GainNode, trim: number, lowpass = 0): void {
    const g = this.ctx.createGain();
    g.gain.value = trim * Math.SQRT1_2;
    let into: AudioNode = g;
    if (lowpass) {
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = lowpass;
      lp.connect(g);
      into = lp;
    }
    g.connect(bus);
    for (const [rate, pan] of [[0.97, -0.5], [1.03, 0.5]] as const) {
      const src = this.ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      src.playbackRate.value = rate;
      const p = this.ctx.createStereoPanner();
      p.pan.value = pan;
      src.connect(p).connect(into);
      src.start(0, Math.random() * buffer.duration);
    }
  }

  /** Los lugares del llano de donde cantan las chicharras. */
  setCicadaSpots(spots: { x: number; z: number }[]): void {
    this.cicadaSpots = spots;
  }

  /**
   * Dónde está el que escucha y hacia dónde mira (yaw: adelante es
   * (−sen, −cos)). Cada lugar suma según la distancia; el paneo sale de
   * dónde queda cada uno respecto de la vista. Por cuadro.
   */
  setListener(x: number, z: number, yaw: number, windX = 0, windZ = 0, wind = 0): void {
    const now = this.ctx.currentTime;
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);
    // El viento se oye del lado de donde viene (no del todo: envuelve).
    this.windPan.pan.setTargetAtTime(-0.55 * Math.min(1, wind * 2) * (windX * rx + windZ * rz), now, 0.4);
    if (!this.cicadaSpots.length) return;
    let sum = 0, pan = 0, near = 0;
    for (const p of this.cicadaSpots) {
      const dx = p.x - x, dz = p.z - z;
      const d = Math.hypot(dx, dz);
      // Fuerte a unos 25 m; a 150 m apenas; a 400 m, casi nada.
      const g = 1 / (1 + (d / 45) ** 2);
      sum += g;
      pan += (g * (dx * rx + dz * rz)) / Math.max(1, d);
      near = Math.max(near, smoothstep(250, 20, d));
    }
    this.cicadaNear = Math.min(1, sum * 1.6);
    // De muy cerca, de un lado; al alejarse, todo se junta al medio.
    this.cicadaPan.pan.setTargetAtTime(sum > 1e-4 ? clamp((pan / sum) * 0.85, -0.85, 0.85) : 0, now, 0.25);
    this.cicadaLp.frequency.setTargetAtTime(2200 + 9800 * near, now, 0.5);
  }

  /** Chicharras sintetizadas: ruido muy agudo en banda angosta, modulado a
   *  ~70 Hz (el zumbido), con oleadas lentas. Dos, una a cada lado. */
  private makeCicadas(): GainNode {
    const out = this.ctx.createGain();
    out.gain.value = 0.5 * 0.05;
    out.connect(this.cicadaBus);
    for (const [f, am, swell, pan] of [[5600, 68, 0.045, -0.6], [6300, 77, 0.06, 0.55]] as const) {
      const src = this.loop(this.noise);
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = f;
      bp.Q.value = 5;
      const buzz = this.ctx.createGain();
      buzz.gain.value = 0.5;
      const o = this.ctx.createOscillator();
      o.frequency.value = am;
      const od = this.ctx.createGain();
      od.gain.value = 0.5;
      o.connect(od).connect(buzz.gain);
      o.start();
      const sw = this.ctx.createGain();
      sw.gain.value = 0.6;
      const l = this.ctx.createOscillator();
      l.frequency.value = swell;
      const ld = this.ctx.createGain();
      ld.gain.value = 0.4;
      l.connect(ld).connect(sw.gain);
      l.start();
      const p = this.ctx.createStereoPanner();
      p.pan.value = pan;
      src.connect(bp).connect(buzz).connect(sw).connect(p).connect(out);
    }
    return out;
  }

  /** Grillos sintetizados: un tono agudo que se abre en pulsos (cri-cri-cri),
   *  cada uno con su ritmo, tono y lado. */
  private makeCrickets(): void {
    const out = this.ctx.createGain();
    out.gain.value = 0.035;
    out.connect(this.cricketBus);
    for (const [f, period, pan] of [[4400, 0.62, -0.7], [4750, 0.81, 0.4], [4150, 0.7, 0.8]] as const) {
      const o = this.ctx.createOscillator();
      o.frequency.value = f;
      const gate = this.ctx.createGain();
      gate.gain.value = 0;
      const p = this.ctx.createStereoPanner();
      p.pan.value = pan;
      o.connect(gate).connect(p).connect(out);
      o.start();
      this.crickets.push({ gate, period, next: 0 });
    }
  }

  /** Por cuadro: hora del día (0 amanecer, 0.42 mediodía, 0.72 atardecer,
   *  ≥ 0.9 noche), avance en la montaña (0 base, 1 cima) y lluvia (0..1).
   *  Más arriba, menos vida y más viento. */
  setWorld(tod: number, progress: number, rain = 0): void {
    const now = this.ctx.currentTime;
    const life = 1 - smoothstep(0.3, 0.75, progress);
    const bell = (x: number, c: number, w: number) => Math.exp(-(((x - c) / w) ** 2));
    // Las chicharras arrancan con el amanecer y crecen mientras sale el sol (Juan, 2026-12-11).
    // Rápido: el amanecer de la llegada avanza muy despacio y con 0.035–0.1 recién
    // se oían a los ~4 min, cuando ya se había ido del llano.
    const cicadas = life * smoothstep(0.03, 0.06, tod) * (1 - smoothstep(0.62, 0.72, tod)) * (0.75 + 0.25 * bell(tod, 0.42, 0.15));
    const crickets = (1 - 0.8 * smoothstep(0.5, 0.9, progress)) * smoothstep(0.7, 0.86, tod);
    this.birdLevel = life * Math.max(bell(tod, 0.06, 0.12), 0.45 * bell(tod, 0.68, 0.06), 0.15 * (tod < 0.75 ? 1 : 0));
    const dry = 1 - smoothstep(0.1, 0.5, rain);
    // A ratos, como de verdad: un rato cantan (15–40 s) y otro callan (20–60 s); entran y se van despacio.
    // (De noche esperan calladas: la primera tanda entra apenas clarea.)
    // La primera tanda espera a que se oigan (si no, se gastaba en silencio) y es larga.
    if (cicadas < 0.3 && !this.cicadaStarted) {
      this.cicadaOn = false;
      this.cicadaNext = now;
    } else if (cicadas < 0.02) {
      this.cicadaOn = false;
      this.cicadaStarted = false;
      this.cicadaNext = now;
    } else if (now >= this.cicadaNext) {
      this.cicadaOn = !this.cicadaOn;
      this.cicadaNext = now + (this.cicadaOn ? (this.cicadaStarted ? 15 + Math.random() * 25 : 45 + Math.random() * 20) : 12 + Math.random() * 25);
      this.cicadaStarted = true;
    }
    this.cicadaBus.gain.setTargetAtTime(cicadas * dry * this.cicadaNear * (this.cicadaOn ? 1 : 0), now, this.cicadaOn ? 2.5 : 4);
    // Cerca de la cima el mundo se apaga: queda la respiración y el viento.
    this.quiet = smoothstep(0.88, 0.98, progress);
    this.cricketBus.gain.setTargetAtTime(crickets * (1 - this.quiet), now, 1);
    this.birdBus.gain.setTargetAtTime(0.5 * (1 - this.quiet), now, 1);
    this.windAlt.gain.setTargetAtTime(1.4 * (1 + 1.3 * smoothstep(0.2, 1, progress)), now, 2); // ×1,4: más viento (Juan)

    // Grillos: programa los cri-cri con un poco de anticipación.
    if (this.cricketSynth && crickets > 0.01) {
      for (const c of this.crickets) {
        if (c.next < now) c.next = now + Math.random() * c.period;
        while (c.next < now + 0.2) {
          const t0 = c.next;
          for (let k = 0; k < 3; k++) {
            const t = t0 + k * 0.045;
            c.gate.gain.setValueAtTime(0, t);
            c.gate.gain.linearRampToValueAtTime(1, t + 0.006);
            c.gate.gain.setValueAtTime(1, t + 0.018);
            c.gate.gain.linearRampToValueAtTime(0, t + 0.026);
          }
          c.next += c.period * (0.92 + Math.random() * 0.16);
        }
      }
    }

    // Pájaros: cantos sueltos, lejanos y de lados distintos.
    if (this.birds.length && this.birdLevel > 0.03 && now >= this.nextBird) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.pick(this.birds);
      src.playbackRate.value = 0.94 + Math.random() * 0.12;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 3000 + Math.random() * 4000;
      const g = this.ctx.createGain();
      g.gain.value = this.birdLevel * (0.25 + Math.random() * 0.6);
      const p = this.ctx.createStereoPanner();
      p.pan.value = Math.random() * 1.6 - 0.8;
      src.connect(lp).connect(g).connect(p).connect(this.birdBus);
      src.start(now);
      this.nextBird = now + src.buffer.duration + lerp(16, 4, this.birdLevel) * (0.6 + Math.random() * 0.8);
    }

    // Mosca: por momentos, de mañana, si no llueve. Desde que clarea, en el
    // llano de la salida (antes, desde la hora 0.17, que ahí nunca llega), y
    // hasta el tercer tramo (0.62); más arriba, menos.
    const flyLevel = smoothstep(0.03, 0.06, tod) * (1 - smoothstep(0.5, 0.6, tod)) * (0.3 + 0.7 * life) * dry;
    if (!this.fly || flyLevel < 0.05) this.nextFly = 0;
    else if (this.nextFly === 0) this.nextFly = now + 4 + Math.random() * 8;
    else if (now >= this.nextFly) {
      const dur = this.flyBy(flyLevel);
      this.nextFly = now + dur + 25 + Math.random() * 60;
    }

    // Lobos: de noche, lejos, desde el valle. A veces contesta otro.
    const wolfLevel = smoothstep(0.76, 0.86, tod);
    if (!this.wolves.length || wolfLevel < 0.05) this.nextWolf = 0;
    else if (this.nextWolf === 0) this.nextWolf = now + 6 + Math.random() * 14;
    else if (now >= this.nextWolf) {
      const pan = (Math.random() < 0.5 ? -1 : 1) * (0.3 + Math.random() * 0.5);
      let end = this.howl(wolfLevel, pan, 0, 0.7 + Math.random() * 0.3);
      if (Math.random() < 0.4) end = Math.max(end, this.howl(wolfLevel, -pan * 0.8, 3 + Math.random() * 5, 0.45 + Math.random() * 0.2));
      this.nextWolf = now + end + 40 + Math.random() * 70;
    }
  }

  /** Una mosca que da vueltas cerca de la cabeza: un tramo de la grabación,
   *  de un lado al otro. Devuelve cuánto dura (s). */
  private flyBy(level: number): number {
    const { buf, trim } = this.fly!;
    const t = this.ctx.currentTime;
    const rate = 0.94 + Math.random() * 0.14;
    const from = Math.random() * buf.duration * 0.35;
    const dur = Math.min((buf.duration - from) / rate, 4 + Math.random() * 6);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    const g = this.ctx.createGain();
    const peak = level * trim * (0.6 + Math.random() * 0.5);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.4);
    g.gain.setValueAtTime(peak, t + dur - 0.8);
    g.gain.linearRampToValueAtTime(0, t + dur);
    const p = this.ctx.createStereoPanner();
    const side = Math.random() < 0.5 ? -1 : 1;
    p.pan.setValueAtTime(0.8 * side, t);
    p.pan.linearRampToValueAtTime(-0.6 * side, t + dur * 0.55);
    p.pan.linearRampToValueAtTime(0.3 * side * (Math.random() * 2 - 1), t + dur);
    src.connect(g).connect(p).connect(this.out.mosca);
    src.start(t, from);
    src.stop(t + dur + 0.05);
    return dur;
  }

  /** Un aullido lejano, opaco y con eco de montaña, `delay` s desde ahora.
   *  Devuelve en cuánto termina (s). */
  private howl(level: number, pan: number, delay: number, loud: number): number {
    const t = this.ctx.currentTime + delay;
    const src = this.ctx.createBufferSource();
    src.buffer = this.pick(this.wolves);
    src.playbackRate.value = 0.93 + Math.random() * 0.1;
    // Lejos el aire se come los agudos: más bajo, más opaco.
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 1400 + 1800 * loud;
    const g = this.ctx.createGain();
    g.gain.value = level * this.wolfTrim * loud;
    const p = this.ctx.createStereoPanner();
    p.pan.value = clamp(pan, -1, 1);
    src.connect(lp).connect(g).connect(p).connect(this.out.lobos);
    const wet = this.ctx.createGain();
    wet.gain.value = 0.9;
    g.connect(wet).connect(this.farEcho);
    src.start(t);
    return delay + src.buffer.duration / src.playbackRate.value;
  }

  /** Oído (cámara) y piedra en el mundo: dirección, aire y eco. */
  setSpace(ear: Vec3, forward: Vec3, rock: Vec3): void {
    const t = this.ctx.currentTime;
    listen(this.ctx, ear, forward);
    if (this.musicCtx) listen(this.musicCtx, ear, forward);
    const P = this.rockPan;
    P.positionX.setTargetAtTime(rock.x, t, 0.02);
    P.positionY.setTargetAtTime(rock.y, t, 0.02);
    P.positionZ.setTargetAtTime(rock.z, t, 0.02);
    // De lejos el aire se come los agudos y pesa más el eco.
    const d = Math.hypot(rock.x - ear.x, rock.y - ear.y, rock.z - ear.z);
    this.rockAir.frequency.setTargetAtTime(clamp(20000 / (1 + d / 7), 700, 20000), t, 0.1);
    // De cerca, nada de eco: con los golpes graves sonaba a trueno.
    const wet = clamp((d - 12) / 80, 0, 0.4);
    this.rockWet.gain.setTargetAtTime(wet, t, 0.1);
    // Una reverb es lo que más pesa en el hilo de audio, y procesa mientras
    // le llegue sonido aunque sea con volumen 0: empujando (de cerca, sin
    // eco) era la mayor parte de la carga y el sonido se cortaba. Se
    // desconecta cuando no se oye (después de que se apague la cola) y se
    // vuelve a conectar al hacer falta.
    if (wet > 0) {
      this.rockEchoOffAt = t + 2;
      if (!this.rockEchoOn) {
        this.rockWet.connect(this.rockEcho);
        this.rockEchoOn = true;
      }
    } else if (this.rockEchoOn && t > this.rockEchoOffAt) {
      this.rockWet.disconnect(this.rockEcho);
      this.rockEchoOn = false;
    }
  }

  private placed = new Map<HTMLAudioElement, PannerNode>();
  private musicCtx: AudioContext | null = null;

  /**
   * Música que sale de un lugar del mundo (el equipo del rellano): parlante
   * chico (sin graves ni agudos de más), con dirección y distancia. La
   * reverb viene puesta en el archivo. Tiene su propio contexto, con un
   * margen grande: en el de los efectos (que responde al instante), cada
   * atraso del hilo de audio la cortaba. El volumen lo lleva el elemento (el
   * de la música, no el de los efectos).
   */
  placeMusic(el: HTMLAudioElement, at: Vec3): void {
    let pan = this.placed.get(el);
    if (!pan) {
      const ctx = (this.musicCtx ??= new AudioContext({ latencyHint: MUSIC_LATENCY }));
      void ctx.resume();
      const src = ctx.createMediaElementSource(el);
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 140;
      hp.Q.value = 0.8;
      const box = ctx.createBiquadFilter();
      box.type = 'peaking';
      box.frequency.value = 1700;
      box.Q.value = 0.9;
      box.gain.value = 4;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 6500;
      pan = ctx.createPanner();
      pan.panningModel = 'equalpower';
      pan.distanceModel = 'inverse';
      pan.refDistance = 10;
      pan.rolloffFactor = 0.45;
      pan.maxDistance = 10000;
      src.connect(hp).connect(box).connect(lp).connect(pan).connect(ctx.destination);
      this.placed.set(el, pan);
    }
    pan.positionX.value = at.x;
    pan.positionY.value = at.y;
    pan.positionZ.value = at.z;
  }

  /** Eco de montaña: algunos rebotes sueltos y una cola difusa y oscura. */
  private makeMountainEcho(): AudioBuffer {
    const sr = this.ctx.sampleRate;
    const len = Math.floor(sr * 1.25); // el último rebote, a ~1,1 s; la cola ya se apagó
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

  /** Envolvente de una grabación en cuadros de 10 ms, normalizada (0..1). */
  private envelope(b: AudioBuffer): Float32Array {
    const d = b.getChannelData(0), hop = Math.floor(b.sampleRate * 0.01);
    const env = new Float32Array(Math.ceil(d.length / hop));
    let max = 0;
    for (let i = 0; i < env.length; i++) {
      let sum = 0;
      for (let k = i * hop; k < Math.min(d.length, (i + 1) * hop); k++) sum += d[k] * d[k];
      env[i] = Math.sqrt(sum / hop);
      max = Math.max(max, env[i]);
    }
    for (let i = 0; i < env.length; i++) env[i] /= max || 1;
    return env;
  }

  /** Agrega un tramo de lo que hace el pecho. */
  private chestSeg(t0: number, t1: number, kind: 'in' | 'out' | 'env' | 'hold', depth: number, env?: Float32Array, rate?: number): void {
    this.chest = this.chest.filter((c) => c.t1 > this.ctx.currentTime - 1 && c.t0 < t0);
    this.chest.push({ t0, t1, kind, depth, env, rate, from: this.chestLift });
    if (kind === 'in' || kind === 'env') this.inhaledAt = t0;
  }

  /** Cuánto está inflado el pecho ahora (0..1, ya con la profundidad): para
   *  que la cámara suba al inhalar y baje al exhalar, al ritmo de lo que se
   *  oye. */
  breathLift(): number {
    const now = this.ctx.currentTime;
    let seg = null;
    for (const c of this.chest) if (c.t0 <= now) seg = c;
    let target = this.chestLift;
    if (seg) {
      const u = clamp((now - seg.t0) / Math.max(0.01, seg.t1 - seg.t0), 0, 1);
      const e = 0.5 - 0.5 * Math.cos(Math.PI * u); // suave en los extremos
      if (seg.kind === 'in') target = lerp(seg.from, seg.depth, e);
      else if (seg.kind === 'out') target = lerp(seg.from, 0.05, e);
      else if (seg.kind === 'hold') target = Math.max(seg.from, 0.75 * seg.depth);
      else if (seg.env && now < seg.t1) {
        // Jadeo: en cada resoplido el pecho baja; entre uno y otro, sube.
        const i = Math.min(seg.env.length - 1, Math.floor(((now - seg.t0) * (seg.rate ?? 1)) / 0.01));
        target = seg.depth * (0.75 - 0.7 * seg.env[i]);
      } else if (seg.kind === 'env') target = 0.35 * seg.depth;
    }
    // Suavizado, para que el pecho no salte entre tramos.
    this.chestLift += (target - this.chestLift) * 0.25;
    return this.chestLift;
  }

  /** Cuánto aire está soltando ahora (0..1; 0 al tomar aire, al contenerlo y
   *  entre respiraciones): para el vaho. */
  exhale(): number {
    const now = this.ctx.currentTime;
    let seg = null;
    for (const c of this.chest) if (c.t0 <= now) seg = c;
    if (!seg || now >= seg.t1) return 0;
    if (seg.kind === 'out') return Math.sin(Math.PI * Math.pow((now - seg.t0) / Math.max(0.01, seg.t1 - seg.t0), 0.7));
    if (seg.kind !== 'env' || !seg.env) return 0;
    const i = Math.floor(((now - seg.t0) * (seg.rate ?? 1)) / 0.01);
    if (i < (this.pantOut.get(seg.env) ?? 0)) return 0;
    return clamp(((seg.env[i] ?? 0) - 0.08) / 0.4, 0, 1);
  }

  /** Registra lo que suena ahora en la voz. */
  private setVoice(srcs: AudioScheduledSourceNode[], gains: GainNode[], end: number): void {
    this.voice = { srcs, gains, end };
    this.voiceEnd = Math.max(this.voiceEnd, end);
  }

  /** Corta lo que esté sonando en la voz con un fundido rápido. */
  private cutVoice(at: number): void {
    const v = this.voice;
    if (v && v.end > at) {
      for (const g of v.gains) {
        const p = g.gain;
        if ('cancelAndHoldAtTime' in p) p.cancelAndHoldAtTime(at);
        else (p as AudioParam).cancelScheduledValues(at);
        p.setTargetAtTime(0, at, 0.025);
      }
      for (const src of v.srcs) {
        try {
          src.stop(at + 0.15);
        } catch {
          /* ya estaba programado para parar antes */
        }
      }
    }
    this.voice = null;
    this.voiceEnd = Math.min(this.voiceEnd, at + 0.05);
    this.chest = this.chest.filter((c) => c.t0 <= at);
  }

  /** Una grabación por la voz. Devuelve cuánto dura (s). */
  private voicePlay(buffer: AudioBuffer, gain: number, rate: number, lowpass: number, at = this.ctx.currentTime): number {
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = rate;
    const f = this.ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = lowpass;
    const g = this.ctx.createGain();
    g.gain.value = gain;
    src.connect(f).connect(g).connect(this.out.respiracion);
    src.start(at);
    const d = buffer.duration / rate;
    this.setVoice([src], [g], at + d);
    const env = this.pantEnv.get(buffer);
    if (env) this.chestSeg(at, at + d, 'env', clamp(0.5 + gain * 0.6, 0.5, 1), env, rate);
    return d;
  }

  /** Quejido de esfuerzo. Respeta una pausa mínima para no repetirse y,
   *  salvo que sea urgente (atajar, golpe), una pausa general entre quejidos
   *  de 2.5–4 s. Cada uno sale distinto: con dos grabaciones, varía tono,
   *  color de la voz, largo (a veces solo el arranque, "hm!"), punto de
   *  arranque y brillo; más esfuerzo → más fuerte, más largo y más brillante. */
  private grunt(gain: number, minGap: number, rate = 1, opts: { urgent?: boolean; effort?: number } = {}): boolean {
    const now = this.ctx.currentTime;
    if (!this.samples || this.away > 0.8) return false; // en lo negro, ni eso (ni corta la respiración)
    const since = now - this.lastGrunt;
    if (since < minGap) return false;
    if (!opts.urgent && since < 2.5 + Math.random() * 1.5) return false;
    const effort = clamp(opts.effort ?? 0.5, 0, 1);
    // El quejido manda: corta la respiración que esté sonando.
    this.cutVoice(now);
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
    if (short) g.gain.setTargetAtTime(0.0001, now + 0.03 + dur * 0.8, 0.05);
    const at = now + 0.03; // deja terminar el fundido de lo cortado
    g.gain.setValueAtTime(vol, at);
    src.connect(color).connect(lp).connect(g).connect(this.out.quejidos);
    src.start(at, offset);
    src.stop(at + dur + 0.3);
    this.setVoice([src], [g], at + dur);
    // Pujando, el pecho se traba lleno; al final suelta.
    this.chestSeg(at, at + dur, 'hold', 0.85 + 0.15 * effort);
    this.chestSeg(at + dur, at + dur + 0.35, 'out', 1);
    this.lastGrunt = at + dur;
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
    const at = Math.max(now + 0.12, this.voiceEnd + 0.05 + (soft ? Math.random() * 0.2 : 0));
    const srcs: AudioScheduledSourceNode[] = [], gains: GainNode[] = [];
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
      src.connect(lp).connect(g).connect(this.out.respiracion);
      src.start(at);
      src.stop(at + dur + 0.3);
      srcs.push(src);
      gains.push(g);
    }
    // Aire: dos formantes de "ah" que bajan, como una exhalación larga.
    for (const [f0, f1, k] of [[760, 560, 1], [1250, 950, 0.6]] as const) {
      const b = this.burst({ at, dur, gain: vol * 0.12 * k, type: 'bandpass', freq: f0, freqEnd: f1, q: 1.6, attack: 0.09, dest: this.out.respiracion });
      srcs.push(b.src);
      gains.push(b.g);
    }
    this.setVoice(srcs, gains, at + dur);
    // Toma aire rápido y lo suelta largo.
    this.chestSeg(Math.max(now, at - 0.35), at, 'in', soft ? 0.8 : 1);
    this.chestSeg(at, at + dur, 'out', 1);
    this.nextBreath = Math.max(this.nextBreath, at + dur + 0.4);
  }

  /** Jadeo fuerte suelto, de esfuerzo (no del ritmo de la respiración). */
  private hardPant(fatigue: number): void {
    const now = this.ctx.currentTime;
    if (!this.samples || now < this.voiceEnd) return; // la voz está ocupada
    const rate = lerp(0.9, 1.02, fatigue) * (0.94 + Math.random() * 0.12);
    const d = this.voicePlay(this.pick(this.samples.pant), lerp(0.6, 0.85, fatigue) * (0.85 + Math.random() * 0.3), rate, 3500 + Math.random() * 4500);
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
  private play(
    buffer: AudioBuffer, gain: number, rate = 1,
    opts: { lowpass?: number; at?: number; dest?: AudioNode; offset?: number; dur?: number } = {},
  ): number {
    const t = opts.at ?? this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = rate;
    const g = this.ctx.createGain();
    g.gain.value = gain;
    const offset = opts.offset ?? 0;
    // `dur` (s): solo un tramo, que se apaga solo (sin chasquido al cortar).
    if (opts.dur !== undefined) {
      g.gain.setValueAtTime(gain, t);
      g.gain.setTargetAtTime(0, t + opts.dur * 0.55, opts.dur * 0.15);
    }
    let out: AudioNode = src;
    if (opts.lowpass) {
      const f = this.ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = opts.lowpass;
      out = out.connect(f);
    }
    out.connect(g).connect(opts.dest ?? this.master);
    src.start(t, offset);
    // Después de start: antes, el navegador tira error y no suena nada.
    if (opts.dur !== undefined) src.stop(t + opts.dur);
    return opts.dur ?? (buffer.duration - offset) / rate;
  }

  async resume(): Promise<void> {
    await this.ctx.resume();
    this.applyMaster(1.5);
  }

  /** Volumen del jugador (opciones), 0..1. */
  setVolume(v: number, tau = 0.05): void {
    this.volume = v;
    this.applyMaster(tau);
  }

  private applyMaster(tau: number): void {
    const g = this.paused ? 0 : 0.9 * this.volume * (1 - 0.95 * this.silence);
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
    this.burst({ dur: 0.04, gain: 0.25, type: 'highpass', freq: 1800, q: 0.7, dest: this.out.cartel });
    this.thump(0.12, 120, 0.06, 0.3, undefined, this.out.cartel);
  }

  /** Chisporroteo de una lamparita que se quema. */
  spark(): void {
    const t = this.ctx.currentTime;
    for (let i = 0; i < 4; i++) this.burst({ at: t + Math.random() * 0.12, dur: 0.02 + Math.random() * 0.03, gain: 0.08 + Math.random() * 0.1, type: 'highpass', freq: 3000 + Math.random() * 3000, q: 0.5, dest: this.out.cartel });
  }

  /** Lejos de la piedra el mundo se apaga; en el fundido a negro de volver, casi silencio. */
  setLeash(intensity: number, black: number): void {
    if (Math.abs(intensity - this.leashK) > 0.005) {
      this.leashK = intensity;
      this.applyAmbient();
    }
    if (Math.abs(black - this.silence) > 0.01) {
      this.silence = black;
      this.applyMaster(0.1);
    }
  }

  /** Atajar la piedra: golpe pesado contra el cuerpo y un quejido. */
  catchRock(strength: number): void {
    this.thump(0.4 + 0.4 * strength, 48, 0.4, 0.7, undefined, this.out.cuerpo);
    if (this.grunt(0.6 + 0.3 * strength, 0.3, 1, { urgent: true, effort: 0.6 + 0.4 * strength })) return;
    this.burst({ at: this.ctx.currentTime + 0.05, dur: 0.45, gain: 0.12 + 0.1 * strength, type: 'bandpass', freq: 900, q: 1.4, attack: 0.02, freqEnd: 600, dest: this.out.quejidos });
  }

  /** Echarse atrás para meter el hombro: toma aire, corto. */
  heaveLoad(): void {
    this.gasp(0.25, 0.11, 1150, 1700);
  }

  /** Toma aire en `dur` s y lo aguanta: holdBreath, por cuadro, lo sigue aguantando. */
  private gasp(dur: number, gain: number, freq: number, freqEnd: number): void {
    const now = this.ctx.currentTime;
    this.cutVoice(now);
    const b = this.burst({ at: now + 0.03, dur, gain, type: 'bandpass', freq, freqEnd, q: 0.8, attack: dur * 0.58, dest: this.out.respiracion });
    this.setVoice([b.src], [b.g], now + dur + 0.03);
    this.chestSeg(now, now + dur, 'in', 1);
    this.chestSeg(now + dur, now + dur + 0.4, 'hold', 1);
    this.heldFrom = now;
    this.pushTime = 0; // que no suelte el suspiro de dejar de empujar
    this.holdBreath();
  }

  /** Por cuadro, cargado: no respira (unos segundos; después no aguanta más). */
  holdBreath(): void {
    const now = this.ctx.currentTime;
    if (now - this.heldFrom < 3.5) this.nextBreath = Math.max(this.nextBreath, now + 0.25);
  }
  private heldFrom = 0;

  /**
   * La piedra se va de lado (push.ts, updateSide), por cuadro. `side`: m que
   * el cuerpo quedó corrido (+ a la derecha: la piedra se va a la izquierda).
   * Raspa el ripio de ese lado, más cuanto más se corre (y antes, si se va
   * rápido); cuando se pone fea se corta el aire, y si la salva lo suelta.
   */
  rockSide(side: number, rockSpeed: number, fatigue: number, held: boolean, busy: boolean, surface: string, dt: number): void {
    const now = this.ctx.currentTime;
    const off = Math.abs(side);
    const going = dt > 0 ? Math.max(0, off - this.sideWas) / dt : 0;
    this.sideWas = off;
    this.sideGo += (going - this.sideGo) * Math.min(1, dt / 0.3);
    if (!held) {
      // Se le fue (o la soltó): sin alivio.
      this.sideGasp = false;
      return;
    }
    const x = clamp((off + 0.15 * this.sideGo - 0.15) / 0.35, 0, 1);
    const k = x * x * (3 - 2 * x);
    if (k > 0.02) {
      if (!this.sidePan) {
        this.sidePan = this.ctx.createStereoPanner();
        this.sidePan.connect(this.rockGrit);
      }
      this.sidePan.pan.setTargetAtTime(-Math.sign(side) * 0.75, now, 0.05);
      // Empieza a ceder: un crujido sordo, antes de que se vea.
      if (k > 0.15 && !this.sideOn) {
        this.sideOn = true;
        if (now - this.sideLast > 4) {
          this.thump(0.14, 58, 0.22, 0.4, now, this.sidePan);
          this.avalanche(now, 5, 0.14, 0.28, surface, this.sidePan);
          this.sideLast = now;
        }
      }
      // Raspa: cascotes sueltos y arenilla (un proceso de Poisson, por cuadro).
      const move = 0.35 + 0.65 * clamp(rockSpeed / 0.15, 0, 1);
      const n = 90 * k * move * dt;
      const amp = 0.14 + 0.14 * k;
      for (let i = Math.floor(n + Math.random()); i > 0; i--) this.particle(now + Math.random() * dt, amp * powerLaw(), surface, true, this.sidePan);
      for (let i = Math.floor(n * 2 + Math.random()); i > 0; i--) {
        const buf = this.clicks.sand[Math.floor(Math.random() * this.clicks.sand.length)];
        this.grain(now + Math.random() * dt, buf, 0.7 + Math.random() * 0.2, amp * 0.35 * (0.4 + Math.random() * 0.6), this.sidePan);
      }
    }
    if (k < 0.05) this.sideOn = false;
    if (!this.sideGasp && k > 0.55 && !busy && now - this.heldFrom > 8) {
      this.sideGasp = true;
      this.gasp(0.24, 0.12, 1500, 2300);
    } else if (this.sideGasp) {
      if (k > 0.3) this.holdBreath();
      else if (k < 0.12) {
        this.sideGasp = false;
        this.sigh(fatigue, true);
      }
    }
  }
  private sidePan: StereoPannerNode | null = null;
  private sideWas = 0;
  private sideGo = 0;
  private sideOn = false;
  private sideLast = 0;
  private sideGasp = false;

  /** 0..1: cuánto apagó el mundo la piedra (para el clima, que suena aparte). */
  get stoneHush(): number {
    return this.stone.hush;
  }

  /** 0..1: el brillo de la piedra, con la respiración que se le oye. */
  get stoneGlow(): number {
    return this.stone.glow;
  }

  /** Lejos de la piedra, por cuadro. `away`: 0..1; `facing`: −1 de espaldas a ella, 1 mirándola; `lit`: cuánto late con el mundo prendido; `dist`: m hasta ella. */
  stoneCall(away: number, facing: number, lit = 0, dist = 0): void {
    this.away = away;
    this.gruntFade.gain.setTargetAtTime(1 - smoothstep(0.4, 0.8, away), this.ctx.currentTime, 0.1);
    // Los pasos pierden primero el crujido de la arena y después casi todo.
    this.stepsLp.frequency.setTargetAtTime(20000 * Math.pow(P.stepsFar / 20000, Math.pow(away, 0.6)), this.ctx.currentTime, 0.2);
    this.whisper.update(this.quietBody ? 0 : away, facing);
    this.stone.update(this.quietBody ? 0 : away, facing, this.inhaledAt, this.stonePants, this.quietBody ? 0 : lit, dist);
    this.worldHush.gain.setTargetAtTime(1 - this.stone.hush, this.ctx.currentTime, 0.3);
  }

  /** Meter el hombro: el golpe sordo del cuerpo contra la piedra y el esfuerzo. */
  heave(strength: number): void {
    this.thump(0.2 + 0.45 * strength, 52, 0.28, 0.45, undefined, this.out.cuerpo);
    if (strength > 0.25) this.grunt(0.45 + 0.4 * strength, 0.4, 1, { urgent: true, effort: 0.4 + 0.6 * strength });
  }

  /** La piedra pasa y lo aparta de un golpe. */
  knocked(): void {
    this.thump(0.5, 60, 0.3, 0.6, undefined, this.out.cuerpo);
    if (this.grunt(0.8, 0.3, 1.08, { urgent: true, effort: 0.9 })) return;
    this.burst({ dur: 0.35, gain: 0.15, type: 'bandpass', freq: 1100, q: 1.2, attack: 0.01, freqEnd: 700, dest: this.out.quejidos });
  }

  // ── Caer rodando (player/walk.ts) ──────────────────────────────────────

  /**
   * Un golpe del cuerpo: el peso (grave), la carne (sorda y seca), lo que
   * pisa (tierra y piedritas que saltan; en la nieve, casi nada) y, si es
   * fuerte o contra roca, el chasquido. Los fuertes sacan el aire y dejan
   * todo sordo un momento.
   */
  fallHit(strength: number, surface: string, snow: number, wet: number): void {
    const now = this.ctx.currentTime;
    const out = this.fallOut();
    const k = clamp(strength, 0, 1);
    const vary = 0.88 + Math.random() * 0.24;
    const bare = 1 - clamp(snow, 0, 1);
    // En el ripio, la grabación: más grave, más larga y más abierta cuanto más fuerte. En la nieve, el golpe sintético (ahogado).
    const rec = this.samples && bare > 0.1 ? this.samples.bodyHit : null;
    if (rec) {
      const rate = lerp(1.12, 0.86, k) * (0.94 + Math.random() * 0.12);
      const lead = 0.012;
      this.play(rec, (0.3 + 0.75 * k) * bare, rate, {
        offset: Math.max(0, this.bodyHitPeak - lead),
        dur: 0.35 + 1.2 * k, lowpass: lerp(2200, 9000, k) * vary, dest: out,
      });
      // Y a la vez, el ripio que salta: pega en el mismo instante.
      const gh = this.pick(this.samples!.gravelHit);
      this.play(gh, (0.25 + 0.6 * k) * bare * (0.85 + Math.random() * 0.3), lerp(1.1, 0.9, k) * (0.94 + Math.random() * 0.12), {
        offset: Math.max(0, (this.hitPeak.get(gh) ?? 0) - lead), lowpass: lerp(3500, 12000, k), dest: out,
      });
    }
    const synth = rec ? 1 - bare : 1;
    if (synth > 0.05) {
      this.thump((0.2 + 0.7 * k) * vary * synth, lerp(84, 44, k) * vary, 0.14 + 0.26 * k, 0, now, out);
      this.burst({ at: now, dur: 0.07 + 0.09 * k, gain: (0.15 + 0.5 * k) * (0.6 + 0.4 * bare) * synth, type: 'lowpass', freq: lerp(700, 380, k) * vary, q: 0.7, attack: 0.002, dest: out });
    }
    if (snow > 0.1) this.burst({ at: now, dur: 0.25 + 0.2 * k, gain: (0.06 + 0.14 * k) * snow, type: 'bandpass', freq: 1100 * vary, freqEnd: 500, q: 0.6, attack: 0.01, dest: out });
    if (wet * bare > 0.3) this.burst({ at: now, dur: 0.12, gain: (0.05 + 0.1 * k) * wet, type: 'bandpass', freq: 1500 * vary, freqEnd: 600, q: 0.9, attack: 0.004, dest: out });
    if (bare > 0.1 && !rec) {
      this.avalanche(now + 0.004, Math.round((5 + 18 * k) * bare), 0.05 + 0.12 * k, (0.35 + 0.6 * k) * bare, surface, out);
      // Lo que sigue cayendo después del golpe.
      if (k > 0.4) this.avalanche(now + 0.16, Math.round(7 * k * bare), 0.6, 0.3 * k * bare, surface, out);
    }
    if (surface === 'rock' && bare > 0.3) {
      this.burst({ at: now, dur: 0.03, gain: 0.12 + 0.28 * k, type: 'highpass', freq: 1900, q: 0.7, attack: 0.001, dest: out });
      this.thump(0.1 + 0.2 * k, 165 * vary, 0.06, 0, now, out);
    }
    // La voz: los chicos casi no se quejan; los fuertes, y después sin aire.
    if (k > 0.65) this.grunt(0.8, 0.5, 1.04, { urgent: true, effort: 1 });
    else if (k > 0.35 || Math.random() < 0.25) this.grunt(0.45 + 0.5 * k, 1.1, 1.06, { urgent: true, effort: 0.3 + 0.6 * k });
    this.nextBreath = Math.max(this.nextBreath, now + 0.4 + 0.8 * k);
    if (k > 0.6) {
      const f = this.ears.frequency;
      const low = lerp(1500, 550, (k - 0.6) / 0.4);
      f.cancelScheduledValues(now);
      f.setValueAtTime(20000, now); // el golpe, entero
      f.setValueAtTime(20000, now + 0.05);
      f.exponentialRampToValueAtTime(low, now + 0.14);
      f.setValueAtTime(low, now + 0.35);
      f.exponentialRampToValueAtTime(20000, now + 1.2 + 1.3 * k);
    }
  }

  /** Pierde pie en el suelo: los pies que se enredan. El golpe viene después, al caer (fallHit). */
  trip(): void {
    if (!this.samples || this.away > 0.6) return;
    this.play(this.samples.trip, 1, 0.95 + Math.random() * 0.1, { dest: this.out.pasos });
  }

  /** Resbalando rápido, la mano busca agarre y raspa: el ripio bajo la palma, sin golpe ni queja. */
  handScrape(side: number, surface: string): void {
    if (this.away > 0.6) return;
    const now = this.ctx.currentTime, out = this.handOut(side);
    for (let i = 0; i < 6; i++) this.grit(now + Math.random() * 0.12, 0.08, out);
    if (!this.samples) return;
    const sl = this.slidePick(0.05 + Math.random() * 0.2);
    this.play(sl.buf, 0.3 * (0.85 + Math.random() * 0.3), (surface === 'rock' ? 1.2 : 1.05) * (0.94 + Math.random() * 0.12), {
      offset: sl.offset, dur: 0.35, lowpass: surface === 'rock' ? 8000 : 5500, dest: out,
    });
  }

  /** Se levanta del suelo: el ripio que se corre bajo las manos y las rodillas. */
  getUp(surface: string): void {
    if (!this.samples || this.away > 0.6) return;
    const sl = this.slidePick(0);
    this.play(sl.buf, 0.5 * (0.85 + Math.random() * 0.3), (surface === 'rock' ? 1.1 : 1) * (0.94 + Math.random() * 0.12), {
      offset: sl.offset, dur: 1.1, lowpass: surface === 'rock' ? 7000 : 4500, dest: this.out.pasos,
    });
  }

  /** Se quedó sin suelo: toma aire de golpe y lo aguanta hasta el golpe. */
  fallOff(): void {
    this.gasp(0.2, 0.16, 1500, 2500);
  }

  /** Por cuadro. `slide`: m/s contra el suelo; `speed`: m/s rodando (con lo que cae); `air`: despegado. */
  fallRun(slide: number, speed: number, tumbling: boolean, air: boolean, surface: string, snow: number, dt: number): void {
    const now = this.ctx.currentTime;
    if (this.fallWas && !tumbling) {
      // Quedó tirado: lo último que se acomoda, un silencio, y recién ahí el aire.
      this.avalanche(now + 0.1, 5, 0.9, 0.2 * (1 - snow), surface, this.fallOut());
      this.cutVoice(now);
      if (this.samples) {
        const d = this.voicePlay(this.pick(this.samples.pant), 0.85, 0.86, 9000, now + 0.9);
        this.nextBreath = now + 0.9 + d + 0.2;
      }
    }
    this.fallWas = tumbling;
    if (!air && slide > 0.3 && dt > 0) {
      const k = clamp(slide / 6, 0, 1), bare = 1 - 0.85 * snow;
      for (let i = Math.floor(55 * k * bare * dt + Math.random()); i > 0; i--) this.particle(now + Math.random() * dt, (0.1 + 0.25 * k) * powerLaw(), surface, true, this.fallOut());
      if (this.samples) this.slideOn(now, k * (1 - 0.6 * snow), surface);
      else for (let i = Math.floor(260 * k * dt + Math.random()); i > 0; i--) {
        const buf = this.clicks.sand[Math.floor(Math.random() * this.clicks.sand.length)];
        this.grain(now + Math.random() * dt, buf, 0.6 + Math.random() * 0.3, (0.05 + 0.12 * k) * (0.4 + Math.random() * 0.6), this.fallOut());
      }
    }
    if (this.slideBus && (air || slide <= 0.3)) this.slideBus.gain.setTargetAtTime(0, now, 0.12);
    // El aire en los oídos: un solo ruido, conectado solo mientras hace falta.
    const want = 0.3 * clamp((speed - 2) / 12, 0, 1) ** 1.3;
    if (want > 0 && !this.rush) {
      const src = this.loop(this.noise);
      const f = this.ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.Q.value = 0.5;
      const g = this.ctx.createGain();
      g.gain.value = 0;
      src.connect(f).connect(g).connect(this.fallOut());
      this.rush = { src, f, g, off: now };
    }
    if (this.rush) {
      const r = this.rush;
      r.g.gain.setTargetAtTime(want, now, want > 0 ? 0.08 : 0.2);
      r.f.frequency.setTargetAtTime(350 + 70 * Math.min(speed, 20), now, 0.1);
      if (want > 0) r.off = now;
      else if (now - r.off > 1.5) {
        r.src.stop();
        r.g.disconnect();
        this.rush = null;
      }
    }
  }

  /** Los golpes de la caída juntan muchas capas: un tope suave, que además los aprieta (sin él, saturaban). */
  private fallOut(): AudioNode {
    if (this.fallBus) return this.fallBus;
    const g = this.ctx.createGain();
    g.gain.value = 0.4; // la curva va de −1 a 1: entran hasta 2,5
    const top = this.ctx.createWaveShaper();
    const curve = new Float32Array(1025);
    for (let i = 0; i < curve.length; i++) curve[i] = 0.62 * Math.tanh((((i / 512) - 1) * 2.5) / 0.62);
    top.curve = curve;
    g.connect(top).connect(this.out.cuerpo);
    return (this.fallBus = g);
  }
  private fallBus: GainNode | null = null;

  /** El cuerpo que se arrastra por el ripio: las grabaciones una tras otra,
   *  encimadas en la cola, con el volumen siguiendo la velocidad (`k`, 0..1). */
  private slideOn(now: number, k: number, surface: string): void {
    if (!this.samples) return;
    if (!this.slideBus) {
      this.slideBus = this.ctx.createGain();
      this.slideBus.gain.value = 0;
      this.slideBus.connect(this.fallOut());
    }
    this.slideBus.gain.setTargetAtTime(0.25 + 0.75 * k, now, 0.08);
    if (now < this.slideNext) return;
    // La primera con su arranque; las que siguen, desde la parte sostenida.
    const fresh = now - this.slideNext > 0.3;
    const rate = (surface === 'rock' ? 1.1 : 0.95) * (0.9 + 0.2 * k) * (0.95 + Math.random() * 0.1);
    const sl = this.slidePick(fresh ? 0 : 0.2 + Math.random() * 0.2);
    const d = this.play(sl.buf, 0.9, rate, {
      offset: sl.offset, lowpass: surface === 'rock' ? 8000 : 5000, dest: this.slideBus,
    });
    this.slideNext = now + Math.max(0.4, d - 0.55);
  }
  private slideBus: GainNode | null = null;
  private slideNext = 0;
  /** Dónde empieza a sonar cada grabación de ripio (alguna trae silencio adelante). */
  private slideStart = new Map<AudioBuffer, number>();

  /** Un tramo de ripio: `skip` s pasado el arranque real de la grabación. */
  private slidePick(skip: number): { buf: AudioBuffer; offset: number } {
    const buf = this.pick(this.samples!.slide);
    return { buf, offset: (this.slideStart.get(buf) ?? 0) + skip };
  }

  /** Dónde pega el golpe de la grabación del cuerpo (s): se arranca un poco antes, para que pegue en el momento. */
  private bodyHitPeak = 0;
  private hitPeak = new Map<AudioBuffer, number>();
  private peakTime(b: AudioBuffer): number {
    let at = 0, top = 0;
    for (let c = 0; c < b.numberOfChannels; c++) {
      const d = b.getChannelData(c);
      for (let i = 0; i < d.length; i++) if (Math.abs(d[i]) > top) (top = Math.abs(d[i])), (at = i);
    }
    return at / b.sampleRate;
  }

  private leadingSilence(b: AudioBuffer): number {
    const d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) if (Math.abs(d[i]) > 0.01) return Math.max(0, i / b.sampleRate - 0.01);
    return 0;
  }
  private fallWas = false;
  private rush: { src: AudioBufferSourceNode; f: BiquadFilterNode; g: GainNode; off: number } | null = null;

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
  }): { src: AudioBufferSourceNode; g: GainNode } {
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
    return { src, g };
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

  /**
   * Se le va de las manos. Nada de golpe ni de soplido: las dos palmas que se
   * despegan raspando, el pie que busca apoyo y la voz. La piedra que se va
   * suena sola, por lo que rueda (rockRoll, rockHit).
   */
  escape(downhill: boolean, surface: string, dirt: readonly number[]): void {
    const now = this.ctx.currentTime;
    for (const side of [0, 1]) {
      this.handLift(side, 1);
      const n = 5 + Math.round(6 * (dirt[side] ?? 0));
      for (let i = 0; i < n; i++) this.grit(now + Math.random() * 0.14, 0.1, this.handOut(side));
    }
    this.skid(downhill ? 0.8 : 1, surface);
    this.grunt(downhill ? 0.5 : 0.75, 0.5, 1.03, { urgent: true, effort: downhill ? 0.45 : 0.8 });
  }

  /** El talón se clava y patina: la pisada grabada, más lenta y pesada, y el ripio que arrastra. */
  skid(k: number, surface: string): void {
    if (this.away > 0.6) return;
    const now = this.ctx.currentTime;
    if (this.samples) {
      const rate = (surface === 'rock' ? 0.85 : 0.68) * (0.92 + Math.random() * 0.16);
      this.play(this.pick(this.samples.run), 0.3 * k * (0.85 + Math.random() * 0.3), rate, { lowpass: 2600, dest: this.out.pasos });
      // El ripio que arrastra: un tramo corto de la grabación (va uno por paso; enteros se amontonarían).
      const sl = this.slidePick(Math.random() * 0.3);
      this.play(sl.buf, 0.45 * k * (0.85 + Math.random() * 0.3), (surface === 'rock' ? 1.1 : 0.95) * (0.92 + Math.random() * 0.16), {
        at: now + 0.03, offset: sl.offset, dur: 0.45 + 0.35 * k, lowpass: surface === 'rock' ? 7000 : 4500, dest: this.out.pasos,
      });
    } else this.avalanche(now + 0.03, Math.round(4 + 7 * k), 0.22, 0.28 * k, surface, this.out.pasos);
  }

  /** Impacto durante una caída, atenuado por la distancia. */
  impact(strength: number, distance: number): void {
    const att = 1 / (1 + distance / 10);
    const g = clamp(strength / 4, 0.05, 1) * att;
    this.thump(0.7 * g, lerp(70, 40, clamp(strength / 5, 0, 1)), 0.5, 0.9, undefined, this.rockHits);
    this.burst({ dur: 0.6, gain: 0.1 * g, type: 'bandpass', freq: 1300, q: 0.6, attack: 0.01, dest: this.rockHits });
  }

  // -------------------------------------------------------------------------
  // La piedra que cae del cielo (meteor.ts): un rugido continuo (ruido por
  // un pasabanda que se abre a medida que se acerca, más un retumbo grave),
  // el golpe, y después el chisporroteo de la piedra que se enfría.

  private sky: { roar: GainNode; band: BiquadFilterNode; rumble: GainNode; hiss: GainNode } | null = null;
  private tickT = 0;

  private skyNodes(): NonNullable<ProtoAudio['sky']> {
    if (this.sky) return this.sky;
    const loop = (dest: AudioNode) => {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noise;
      src.loop = true;
      src.start(this.ctx.currentTime, Math.random() * 2);
      src.connect(dest);
    };
    const roar = this.ctx.createGain();
    roar.gain.value = 0;
    const band = this.ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = 300;
    band.Q.value = 0.6;
    loop(band);
    band.connect(roar).connect(this.out.meteorito);
    const rumble = this.ctx.createGain();
    rumble.gain.value = 0;
    const low = this.ctx.createBiquadFilter();
    low.type = 'lowpass';
    low.frequency.value = 90;
    loop(low);
    low.connect(rumble).connect(this.out.meteorito);
    const hiss = this.ctx.createGain();
    hiss.gain.value = 0;
    const high = this.ctx.createBiquadFilter();
    high.type = 'highpass';
    high.frequency.value = 3800;
    loop(high);
    high.connect(hiss).connect(this.out.meteorito);
    this.sky = { roar, band, rumble, hiss };
    return this.sky;
  }

  /**
   * El rugido de la piedra en el aire. `level` 0..1 (lo fuerte que llega),
   * `near` 0..1 (cerca: más agudo y desgarrado), `rumble` 0..1 (el retumbo
   * que queda en el aire después del golpe), `hiss` 0..1 (la piedra
   * caliente: siseo y chasquidos).
   */
  skyFire(level: number, near: number, rumble = 0, hiss = 0): void {
    const n = this.skyNodes();
    const now = this.ctx.currentTime;
    n.roar.gain.setTargetAtTime(0.5 * level, now, 0.08);
    n.band.frequency.setTargetAtTime(220 + 1500 * near * near, now, 0.1);
    n.band.Q.setTargetAtTime(0.5 + 0.6 * (1 - near), now, 0.1);
    n.rumble.gain.setTargetAtTime(0.9 * Math.max(level * 0.8, rumble), now, 0.15);
    n.hiss.gain.setTargetAtTime(0.018 * hiss, now, 0.3);
    // Chispas del fuego y, quieta, el crujido de la piedra al enfriarse.
    const rate = level * 30 + hiss * 7;
    if (rate > 0.3) {
      if (this.tickT < now) this.tickT = now;
      while (this.tickT < now + 0.12) {
        this.particle(this.tickT, (level * 0.25 + hiss * 0.12) * powerLaw(), 'rock', false, this.out.meteorito);
        this.tickT += -Math.log(1 - Math.random()) / rate;
      }
    }
  }

  /** El golpe de la piedra contra el suelo, oído a `distance` m (el sonido llega tarde). */
  skyImpact(distance: number): void {
    const at = this.ctx.currentTime + distance / 343;
    const near = 1 / (1 + distance / 60);
    const far = 1 / (1 + distance / 400);
    // El golpe seco (de cerca) y el trueno grave (de cerca y de lejos).
    const m = this.out.meteorito;
    this.thump(0.9 * near, 70, 0.7, 1, at, m);
    this.thump(Math.max(0.35 * far, 0.9 * near), 38, 3.2, 0.6 * near, at, m);
    this.burst({ at, dur: 1.4, gain: 0.3 * near, type: 'bandpass', freq: 900, q: 0.5, attack: 0.004, freqEnd: 300, dest: m });
    this.burst({ at, dur: 2.8, gain: 0.5 * Math.max(far * 0.6, near), type: 'lowpass', freq: 240, attack: 0.02, freqEnd: 60, dest: m });
    // Tierra y piedritas que vuelven a caer.
    if (near > 0.2) {
      this.avalanche(at + 0.05, 40, 0.5, 0.9 * near, 'dirt', m);
      this.avalanche(at + 0.6, 30, 2.6, 0.5 * near, 'gravel', m);
    }
  }

  step(surface: string, pushing: boolean, running = 0): void {
    // Lejos de la piedra, de la pisada queda el peso: un golpe sordo.
    // Y en lo negro ya no son pasos: son su corazón.
    const heart = P.stepsHeart > 0 ? smoothstep(0.6, 0.97, this.away) : 0;
    const soft = 1 - heart;
    if (heart > 0) this.heartStep(heart, running);
    if (soft <= 0) return;
    const far = smoothstep(0.4, 1, this.away);
    if (far > 0) this.thump(P.stepsThud * far * soft * (running > 0.5 ? 1.35 : 1) * (0.8 + Math.random() * 0.4), 88 + Math.random() * 14, 0.13, 0.5, undefined, this.out.pasos);
    const gravel = surface === 'gravel';
    if (this.samples) {
      const run = running > 0.5;
      const buf = this.pick(run ? this.samples.run : this.samples.walk);
      // La arena grabada sirve de base; la superficie cambia el tono.
      const rate = (surface === 'rock' ? 1.18 : surface === 'landing' ? 1.06 : 1) * (0.93 + Math.random() * 0.14);
      // Caminando, pasos discretos; empujando, el pie se clava con más peso.
      const gain = (pushing ? 0.32 : run ? 0.25 : 0.17) * (0.85 + Math.random() * 0.3) * soft;
      this.play(buf, gain, rate, { lowpass: surface === 'rock' ? 2500 : undefined, dest: this.out.pasos });
      // En el pedregal, encima, el crujido de piedritas.
      if (gravel) this.burst({ dur: 0.14, gain: 0.04, type: 'bandpass', freq: 3000, q: 0.6, attack: 0.01, dest: this.out.pasos });
      return;
    }
    this.burst({
      dur: gravel ? 0.14 : 0.09,
      gain: pushing ? 0.07 : 0.05,
      type: gravel ? 'bandpass' : 'lowpass',
      freq: gravel ? 3000 : 700,
      q: 0.6,
      attack: 0.01,
      dest: this.out.pasos,
    });
  }

  /**
   * Lejos de la piedra, los pasos se vuelven latidos (Juan): un pie es el
   * "lub" y el otro el "dub"; caminando, ~60 por minuto. El primero sale un
   * poco tarde, así el ritmo cojea como el de un corazón y no es parejo como
   * el de los pasos. Si se queda quieto, se calla.
   */
  private heartStep(k: number, running: number): void {
    const now = this.ctx.currentTime;
    const gap = clamp(now - this.heartStepAt, 0.25, 0.6);
    this.heartStepAt = now;
    this.heartFoot = !this.heartFoot;
    const g = P.stepsHeart * k * lerp(0.16, 0.24, clamp(running, 0, 1)) * (0.92 + Math.random() * 0.16);
    if (this.heartFoot) this.thump(g, 54, 0.17, 0.22, now + gap * 0.24 * k, this.out.corazon);
    else this.thump(g * 0.65, 46, 0.14, 0.18, now, this.out.corazon);
  }

  /** Agotado: una exhalación larga y pesada (las manos siguen en la piedra). */
  exhausted(): void {
    if (this.samples) {
      // Agotarse manda sobre cualquier respiración en curso.
      const now = this.ctx.currentTime;
      this.cutVoice(now);
      const d = this.voicePlay(this.pick(this.samples.pant), 0.9, 0.88, 20000, now + 0.03);
      this.nextBreath = Math.max(this.nextBreath, now + d + 0.1);
      return;
    }
    this.burst({ dur: 1.3, gain: 0.2, type: 'bandpass', freq: 650, q: 0.7, attack: 0.05, freqEnd: 420, dest: this.out.respiracion });
  }

  /** Un latido: "lub" grave y "dub" más suave. Más fuerte con el cansancio
   *  y con el esfuerzo (empujando fuerte, y un rato después de soltar). Con
   *  esfuerzo suma un golpe sordo audible también en parlantes chicos. */
  private heartbeat(fatigue: number, exhausted: boolean, above: number): void {
    const tired = Math.max(0, (fatigue - 0.2) / 0.8) ** 1.4 * (exhausted ? 0.55 : 0.4);
    // Se oye según lo acelerado que está: al soltar, el pulso se va
    // espaciando y recién cerca del reposo deja de oírse.
    const racing = clamp((above - 12) / 45, 0, 1) ** 1.1 * 0.45;
    // En lo negro, andando, el corazón son los pasos (heartStep).
    const walking = this.ctx.currentTime - this.heartStepAt < 1.2 ? smoothstep(0.6, 0.97, this.away) : 0;
    const g = Math.max(tired, racing) * (1 - walking);
    if (g < 0.01) return;
    const t = this.ctx.currentTime;
    const thud = 0.25 * clamp(racing * 2.2, 0, 1);
    this.thump(g, 52, 0.16, thud, t, this.out.corazon);
    this.thump(g * 0.6, 44, 0.14, thud * 0.6, t + 0.17, this.out.corazon);
  }

  /** Por cuadro: capas continuas y respiración. */
  update(f: AudioFrame, dt: number): void {
    const now = this.ctx.currentTime;
    // El corazón: un latido cada vez que la fase vuelve a empezar.
    if (f.heartPhase < this.lastHeart && !this.quietBody) this.heartbeat(f.fatigue, f.exhausted, f.heartAbove);
    this.lastHeart = f.heartPhase;
    const att = 1 / (1 + f.rockDistance / 8);
    this.rockRoll(f, att, dt);

    // Asentarse: venía rodando un rato y se frena apoyada.
    if (f.rockSpeed > 0.25 && f.rockContact > 0.5) this.movingTime += dt;
    else if (f.rockSpeed < 0.06 && f.rockContact > 0.5) {
      if (this.movingTime > 0.6) this.settle(att, f.rockSurface);
      this.movingTime = 0;
    } else if (f.rockContact < 0.5) this.movingTime = 0;

    // En la cinemática del final no se oye el cuerpo: la cámara está lejos.
    if (this.quietBody) return;

    // Arrancar a empujar: un quejido al hacer fuerza, si venía sin empujar.
    if (f.pushing) {
      // No siempre: la mitad de las veces arranca en silencio.
      if (this.pushOff > 1.5 && Math.random() < 0.5) this.grunt(lerp(0.45, 0.7, f.fatigue), 1.2, 1, { effort: 0.3 + 0.4 * f.fatigue });
      this.pushOff = 0;
      this.pushTime += dt;
      // Esfuerzo acumulado: sube empujando, más rápido con más fuerza.
      this.exertion = Math.min(1, this.exertion + dt * (0.02 + 0.16 * clamp(f.strain, 0, 1)));
    } else {
      // Soltó: el cuerpo se recupera de a poco; muy cansado, tarda mucho más
      // (de unos 7 s descansado a unos 20 s agotado).
      this.exertion *= Math.exp(-dt / lerp(7, 20, f.fatigue));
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
    if (now >= this.nextBreath && now >= this.voiceEnd) {
      // Al soltar después de un esfuerzo sigue jadeando y se va calmando.
      const recovering = f.pushing ? 0 : 0.95 * this.exertion;
      const period = lerp(4.2, 1.0, Math.pow(Math.max(f.fatigue, recovering * 0.8), 0.8));
      const effort = Math.max(Math.pow(f.fatigue, 1.2), 0.6 * clamp(f.strain, 0, 1), recovering);
      const vol = lerp(0.012, 0.16, effort) * (f.pushing ? 1.2 : 1);
      // Con esfuerzo alto, jadeo grabado en vez del soplido.
      if (this.samples && effort > 0.45) {
        const k = clamp((effort - 0.45) / 0.55, 0, 1);
        // Muy cansado: respiraciones más hondas y largas, no más cortas.
        const rate = lerp(1.02, 0.86, Math.pow(Math.max(f.fatigue, recovering), 0.8)) * (0.94 + Math.random() * 0.12);
        const dyn = 0.8 + Math.random() * 0.35;
        const d = this.voicePlay(this.pick(this.samples.pant), lerp(0.25, 0.8, k) * (f.pushing ? 1.1 : 1) * dyn, rate, 3000 + Math.random() * 5000);
        this.nextBreath = now + d + lerp(0.7, 0.05, k) * (0.8 + Math.random() * 0.4);
        this.breathIn = true;
      } else if (this.breathIn) {
        const b = this.burst({ dur: period * 0.4, gain: vol * 0.7, type: 'bandpass', freq: 1300, q: 0.7, attack: period * 0.25, dest: this.out.respiracion });
        this.setVoice([b.src], [b.g], now + period * 0.4);
        this.chestSeg(now, now + period * 0.4, 'in', lerp(0.35, 1, effort));
        this.nextBreath = now + period * 0.42;
      } else {
        const b = this.burst({ dur: period * 0.5, gain: vol, type: 'bandpass', freq: 750, q: 0.8, attack: period * 0.08, dest: this.out.respiracion });
        this.setVoice([b.src], [b.g], now + period * 0.5);
        this.chestSeg(now, now + period * 0.5, 'out', 1);
        this.nextBreath = now + period * 0.58;
      }
      this.breathIn = !this.breathIn;
    }
  }
}
