// Estado del jugador. Todo invisible: nada de esto se muestra en pantalla
// salvo en el panel de depuración.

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
  /** Clic izquierdo / derecho mantenido: empujar solo con esa mano */
  handL?: boolean;
  handR?: boolean;
}

/** Por qué se escapó la piedra (para depurar). */
export type EscapeCause = 'jolt' | 'tooFar' | 'exhausted' | 'released';

export type SimEvent =
  | { type: 'escape'; cause: EscapeCause }
  | { type: 'release' }
  | { type: 'engage' }
  | { type: 'exhausted' }
  | { type: 'catch'; strength: number }
  | { type: 'knocked' }
  | { type: 'step'; surface: string; pushing: boolean };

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
  strain: number; // 0..1+: fracción de la fuerza máxima que se está haciendo (suavizada)
  fatigue: number; // 0..1
  exhausted: boolean;
  holdT: number; // segundos desde que se dejó de empujar en pendiente
  giveT: number; // agotado y sosteniendo: segundos hasta que ceden las manos
  lastEscape: EscapeCause | null; // para el panel de depuración
  anchored: boolean; // suelta en pendiente pero trabada: las manos descansan
  engageT: number;
  slipT: number;
  shake: number;
  stepPhase: number;
  stillTime: number;
  eye: number; // altura de ojos actual (se inclina al empujar)
  running: number; // 0..1, suavizado
  leash: number; // 0..1, intensidad de la correa (la calcula leash.ts)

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
    strain: 0,
    fatigue: 0,
    exhausted: false,
    holdT: 0,
    giveT: 0,
    anchored: false,
    lastEscape: null,
    engageT: 0,
    slipT: 0,
    shake: 0,
    stepPhase: 0,
    stillTime: 0,
    eye: 1.42,
    running: 0,
    leash: 0,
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
