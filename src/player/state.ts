// Estado del jugador. Todo invisible: nada de esto se muestra en pantalla
// salvo en el panel de depuración.

import { P } from '../config.ts';

export type Phase = 'contact' | 'engaging' | 'slipping' | 'walking';

export interface Intent {
  /** W / flecha arriba mantenida: empujar con las dos manos */
  push: boolean;
  /** S (flanco): soltar la piedra y alejarse */
  leave: boolean;
  /** Ejes de caminata, -1..1 */
  fwd: number;
  strafe: number;
  /** Shift mantenido: correr (solo caminando sin la piedra) */
  run: boolean;
  /** Clic izquierdo / derecho mantenido: girar la piedra sobre su eje */
  handL?: boolean;
  handR?: boolean;
  /** Espacio mantenido: cargar el cuerpo (al soltar, mete el hombro). Sin definir: controles trabados. */
  body?: boolean;
}

/** Por qué se escapó la piedra (para depurar). */
export type EscapeCause = 'jolt' | 'tooFar' | 'released' | 'side' | 'downhill';

export type SimEvent =
  | { type: 'escape'; cause: EscapeCause }
  | { type: 'release' }
  | { type: 'seat' } // la piedra quedó asentada: se la puede dejar
  | { type: 'engage' }
  | { type: 'exhausted' }
  | { type: 'catch'; strength: number }
  | { type: 'heaveLoad' } // empezó a cargar el cuerpo
  | { type: 'heave'; strength: number } // metió el hombro (0..1)
  | { type: 'sway'; strength: number } // empujó a tiempo: 0..1 de envión
  | { type: 'knocked' }
  | { type: 'collapse' } // se le aflojaron las piernas
  /** Cayendo, se golpeó. `x`, `z`: hacia dónde iba (largo 1); `rock`: contra una roca, no contra el suelo. */
  | { type: 'hit'; strength: number; x?: number; z?: number; rock?: boolean }
  | { type: 'fall' } // se quedó sin suelo: cae al vacío
  | { type: 'getUp'; surface: string } // tirado, se empieza a levantar
  | { type: 'handScrape'; side: number } // resbalando rápido, la mano raspa el suelo y no agarra
  | { type: 'trip' } // pierde pie en el suelo: empieza a rodar (el golpe viene al caer)
  | { type: 'climbGrip'; side: number } // escalando, se agarró una mano (0 izq, 1 der)
  | { type: 'footSlip'; surface: string; walking?: boolean } // resbaló un pie: empujando (mojado) o caminando contra lo que no se sube
  | { type: 'handSlip'; side: number } // empujando, resbaló una mano sobre la piedra mojada
  | { type: 'step'; surface: string; pushing: boolean; running: number };

type V3 = { x: number; y: number; z: number };

/**
 * Una mano sobre la piedra. Apoyada, queda agarrada a un punto de la piedra
 * (en sus coordenadas) y lo acompaña cuando rueda; cuando el brazo queda
 * incómodo, se suelta y se apoya de nuevo más abajo. Mientras se reacomoda,
 * no empuja.
 */
export interface Grip {
  planted: boolean;
  local: V3; // punto de apoyo, en coordenadas de la piedra
  normal: V3; // normal de la superficie ahí, en coordenadas de la piedra
  move: number; // 0..1: cuánto lleva reacomodándose
  from: V3; // dónde se soltó (mundo)
  home: V3; // dónde se apoyaría ahora (mundo)
  homeNormal: V3;
  homeOk: boolean;
}

export function createGrip(): Grip {
  const z = () => ({ x: 0, y: 0, z: 0 });
  return { planted: false, local: z(), normal: z(), move: 0, from: z(), home: z(), homeNormal: z(), homeOk: false };
}

/**
 * Una mano escalando. Va (por el aire, `move` de 0 a 1) a donde se miraba al
 * hacer clic y ahí se agarra (`planted`). Agarrada, sostiene y tira.
 */
export interface ClimbHand {
  planted: boolean;
  at: V3; // dónde está agarrada, o a dónde va (mundo)
  from: V3; // de dónde salió el último movimiento
  move: number; // 0..1 mientras va hacia su nuevo agarre (1: llegó o no está)
  dur: number; // s que tarda en llegar
  shown: boolean; // escalando: la mano está en la ladera (agarrada o yendo)
  queued: boolean; // clic que espera a que la otra mano se agarre
}

export function createClimbHand(): ClimbHand {
  const z = () => ({ x: 0, y: 0, z: 0 });
  return { planted: false, at: z(), from: z(), move: 1, dur: 0.35, shown: false, queued: false };
}

export interface PlayerState {
  phase: Phase;
  pushing: boolean;
  /** Mirada en el mundo (rad). yaw 0 mira hacia -Z. */
  lookYaw: number;
  pitch: number;
  /** Hacia dónde está orientado el cuerpo respecto de la piedra. */
  bodyYaw: number;
  /** Hacia dónde va el empuje (cuerpo + desvío por la mirada). */
  pushYaw: number;
  freeLook: boolean;
  lookOverflow: number;
  /** Pies del jugador */
  pos: { x: number; y: number; z: number };

  grips: [Grip, Grip]; // izquierda, derecha
  pushL: boolean; // qué manos empujan
  pushR: boolean;
  forceL: number; // N que hace cada mano ahora (empujando o sosteniendo)
  forceR: number;
  // Sin la piedra, en lo empinado: resbalar, caer rodando, escalar.
  slide: { x: number; z: number }; // m/s ladera abajo (resbalando o cayendo)
  tumble: number; // 0..1: cayendo y rodando
  /** Rodando: orientación de la vista (cuaternión), giro (rad/s), y saltitos. */
  tq: { x: number; y: number; z: number; w: number };
  tw: { x: number; y: number; z: number };
  hop: number; // m sobre el suelo (rebotando al rodar)
  hopV: number; // m/s
  hitDue: number; // rodando: golpe que va a sonar al volver a tocar el suelo (0..1; 0, ninguno)
  tumbleStill: number; // s rodando casi quieto (trabado)
  tumbleFlat: number; // rodando: 1 tirado plano (de espaldas o boca abajo), 0 de canto
  balk: number; // 0..1: caminando contra lo que no se sube: el cuerpo se inclina y hace fuerza
  scramble: boolean; // un escalón corto: las manos se agarraron solas (climb.ts autoScramble)
  walkSide: number; // -1/1: hacia qué costado se desvía subiendo de frente lo muy empinado
  lying: number; // 0..1: tirado en el suelo (después de caer), levantándose
  climb: [ClimbHand, ClimbHand]; // manos escalando (izquierda, derecha)
  climbT: number; // 0..1 suavizado: cuánto está escalando (cámara, manos, sombra)
  climbN: { x: number; y: number; z: number }; // normal de la ladera bajo el cuerpo (suavizada)
  climbHeave: number; // fase del tirón (cada tirón es un envión, no una velocidad pareja)
  climbMove: number; // m/s a lo largo de la ladera ahora (+ sube, − baja)
  climbPull: boolean; // tirando para subir (hace fuerza)
  climbSway: number; // −1..1 suavizado: hacia qué mano carga el cuerpo (la única agarrada)
  prevHandL: boolean; // clics del cuadro anterior (para detectar el clic)
  prevHandR: boolean;
  twist: number; // −1..1: girando la piedra (clics): 1 a la izquierda (suavizado: los brazos cargan de a poco)
  twistLoad: number; // −1..1: cuánto par hacen de verdad las manos (fracción de la fuerza máxima; para el cuerpo y la vista)
  veer: number; // 0..1: acá la piedra se va de lado (P.veer)
  side: number; // m que el cuerpo quedó corrido detrás de la piedra (+ a la derecha; P.veer)
  sideT: number; // s que lleva demasiado corrido
  heaveLoad: number; // 0..1: cargando el cuerpo para meter el hombro (Espacio)
  heaveAsk: number; // s que se recuerda el toque de Espacio
  prevBody: boolean; // Espacio, el cuadro anterior
  heaveT: number; // s que le quedan al empujón del hombro
  heaveFor: number; // s que dura ese empujón
  heaveK: number; // 0..1: con cuánto salió ese empujón
  heaveRest: number; // s hasta poder cargar otra vez
  heaveSide: number; // −1/1: qué hombro entra (el del pie que quedó adelante)
  heaves: number; // cuántos buenos metió (ya sabe: el cuerpo deja de insinuarlo)
  stallT: number; // s empujando con la piedra trabada
  brake: number; // 0..1 suavizado: en bajada, el cuerpo echado atrás reteniéndola (para la vista)
  slipV: { x: number; z: number }; // m/s: el envión que le queda al cuerpo cuando se le va en una bajada
  heaveLean: number; // −1..1 suavizado: el cuerpo echado atrás (cargando) o metido en la piedra (para la vista)
  swayStuck: number; // s trabada contra un escalón (updateSway)
  swaying: boolean; // W suelta: se la deja venir, y el cuerpo la devuelve
  swayBack: number; // m que se vino desde donde se trabó
  swayPeak: number; // m: lo más que se vino esta vez
  swayT: number; // s desde que dio la vuelta (o desde que se soltó W)
  swayGo: number; // s que le quedan al empujón a tiempo
  sway: number; // 0..1: el envión juntado
  swayX: number; // dónde se trabó
  swayZ: number;
  strain: number; // 0..1+: fracción de la fuerza máxima que se está haciendo (suavizada)
  power: number; // W que hacen las manos sobre la piedra (suavizado)
  powerNow: number; // ... en el último paso de física
  effort: number; // 0..1: qué tan duro se trabaja (fuerza contra algo trabado, o potencia)
  fatigue: number; // 0..1
  exhausted: boolean;
  spent: number; // 0..1: llegó al límite hace poco (se recupera más lento, agarra peor)
  footSlip: number; // 0..1: un pie resbaló (pierde fuerza un instante)
  stumble: number; // 1→0 en ~0,8 s: caminando, se le fue un pie: el cuerpo se va adelante y abajo y se ataja
  stumbleSide: number; // ±1: hacia dónde se tuerce al atajarse
  holdT: number; // segundos desde que se dejó de empujar en pendiente
  weak: number; // 0..1: flojera de este momento (cansado, la fuerza cae a ratos)
  collapsed: boolean; // cayó de rodillas (agotado, insistiendo)
  kneel: number; // 0..1: cuánto está de rodillas (suavizado)
  insistT: number; // s insistiendo en empujar agotado
  bodyClock: number; // s, para las flojeras
  heartRate: number; // latidos por minuto (suavizado)
  heartPhase: number; // 0..1 dentro del latido actual
  breathLift: number; // 0..1 cuánto está inflado el pecho (del audio); < 0 si no hay
  lastEscape: EscapeCause | null; // para el panel de depuración
  seated: boolean; // asentada: se queda sola donde está hasta que la vuelva a empujar
  seatT: number; // s que lleva quieta, sostenida sin empujar
  yieldT: number; // s que le quedan cediendo despacio, recién soltada en lo empinado
  walkVX: number; // m/s caminando (0 quieto): con esto llega a la piedra
  walkVZ: number;
  /** m/s: el envión al soltar después de correr (sigue unos pasos, frenando). */
  coastX: number;
  coastZ: number;
  charge: number; // m/s con los que se le viene encima (embestida); 0 si la agarra de parado
  anchored: boolean; // suelta en pendiente pero trabada: las manos descansan
  engageT: number;
  slipT: number;
  shake: number;
  stepPhase: number;
  stillTime: number;
  eye: number; // altura de ojos actual (se inclina al empujar)
  running: number; // 0..1, suavizado
  dirt: [number, number]; // 0..1 por mano: tierra (wear.ts)
  wound: [number, number]; // 0..1 por mano: heridas abiertas
  scar: [number, number]; // por debajo de esto ya no cierran
  turns: number; // vueltas que dio la piedra bajo las manos en esta subida
  wasPlanted: [boolean, boolean];

  // Derivados por cuadro (para cámara, audio, manos y depuración)
  slopeDeg: number;
  onLanding: boolean;
  surface: string;
  rockSpeedAlong: number;
  rockSpeed: number;
  pushedDistance: number;
}

export function createPlayerState(): PlayerState {
  return {
    phase: 'contact',
    pushing: false,
    lookYaw: Math.PI,
    pitch: -0.12,
    bodyYaw: Math.PI,
    pushYaw: Math.PI,
    freeLook: false,
    lookOverflow: 0,
    pos: { x: 0, y: 0, z: 2.5 },
    grips: [createGrip(), createGrip()],
    pushL: false,
    pushR: false,
    forceL: 0,
    forceR: 0,
    slide: { x: 0, z: 0 },
    tumble: 0,
    tq: { x: 0, y: 0, z: 0, w: 1 },
    tw: { x: 0, y: 0, z: 0 },
    hop: 0,
    hopV: 0,
    hitDue: 0,
    tumbleStill: 0,
    tumbleFlat: 1,
    balk: 0,
    walkSide: 1,
    scramble: false,
    lying: 0,
    climb: [createClimbHand(), createClimbHand()],
    climbT: 0,
    climbN: { x: 0, y: 1, z: 0 },
    climbHeave: 0,
    climbMove: 0,
    climbPull: false,
    climbSway: 0,
    prevHandL: false,
    prevHandR: false,
    twist: 0,
    twistLoad: 0,
    veer: 0,
    side: 0,
    sideT: 0,
    heaveLoad: 0,
    heaveAsk: 0,
    prevBody: false,
    heaveT: 0,
    heaveFor: 1,
    heaveK: 0,
    heaveRest: 0,
    heaveSide: 1,
    heaves: 0,
    stallT: 0,
    brake: 0,
    slipV: { x: 0, z: 0 },
    heaveLean: 0,
    swayStuck: 0,
    swaying: false,
    swayBack: 0,
    swayPeak: 0,
    swayT: 0,
    swayGo: 0,
    sway: 0,
    swayX: 0,
    swayZ: 0,
    strain: 0,
    power: 0,
    powerNow: 0,
    effort: 0,
    fatigue: 0,
    exhausted: false,
    spent: 0,
    footSlip: 0,
    stumble: 0,
    stumbleSide: 1,
    holdT: 0,
    weak: 0,
    collapsed: false,
    kneel: 0,
    insistT: 0,
    bodyClock: 0,
    heartRate: 60,
    heartPhase: 0,
    breathLift: -1,
    seated: false,
    seatT: 0,
    yieldT: 0,
    walkVX: 0,
    walkVZ: 0,
    coastX: 0,
    coastZ: 0,
    charge: 0,
    anchored: false,
    lastEscape: null,
    engageT: 0,
    slipT: 0,
    shake: 0,
    stepPhase: 0,
    stillTime: 0,
    eye: 1.42,
    running: 0,
    dirt: [0, 0],
    wound: [0, 0],
    scar: [0, 0],
    turns: 0,
    wasPlanted: [false, false],
    slopeDeg: 0,
    onLanding: true,
    surface: 'landing',
    rockSpeedAlong: 0,
    rockSpeed: 0,
    pushedDistance: 0,
  };
}

export function wrapAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function clamp(x: number, a: number, b: number): number {
  return x < a ? a : x > b ? b : x;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(a: number, b: number, x: number): number {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Qué tan al límite está (0..1): el cansancio muy alto, o haber llegado al
 * límite hace poco. De esto salen el temblor, el mal agarre, las heridas de
 * más y los puntitos en la vista.
 */
export function tiredness(s: PlayerState): number {
  if (!P.fatigueEnabled) return 0;
  return Math.max(smoothstep(0.7, 1, s.fatigue), s.spent * (0.35 + 0.65 * smoothstep(0.2, 0.7, s.fatigue)));
}
