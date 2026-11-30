// Estado del jugador. Todo invisible: nada de esto se muestra en pantalla
// salvo en el panel de depuración.

export type Phase = 'contact' | 'engaging' | 'slipping' | 'walking';

export interface Intent {
  /** W / flecha arriba mantenida */
  push: boolean;
  /** Espacio (flanco de bajada): afirmarse */
  brace: boolean;
  /** S (flanco): soltar la piedra y alejarse */
  leave: boolean;
  /** Ejes de caminata, -1..1 */
  fwd: number;
  strafe: number;
  /** Shift mantenido: correr (solo caminando sin la piedra) */
  run: boolean;
  /** Clic izquierdo / derecho mantenido: apretar esa mano (modo clics) */
  gripL?: boolean;
  gripR?: boolean;
}

/** Por qué se escapó la piedra (para depurar). */
export type EscapeCause = 'imbalance' | 'jolt' | 'tooFar' | 'exhausted' | 'released';

export type SimEvent =
  | { type: 'brace' }
  | { type: 'edge' } // al borde del vuelco
  | { type: 'saved' } // ... y se salvó
  | { type: 'escape'; cause: EscapeCause }
  | { type: 'release' }
  | { type: 'engage' }
  | { type: 'exhausted' }
  | { type: 'catch'; strength: number }
  | { type: 'knocked' }
  | { type: 'step'; surface: string; pushing: boolean };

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

  lean: number; // −1..1: inclinación de la piedra hacia la derecha; ±1 se vuelca
  leanVel: number;
  hands: number; // −1..1: dónde apoyan las manos (el mouse, empujando)
  handTravel: number; // cuánto se movieron las manos desde el último cuadro (cansa)
  gripL: number; // 0..1: cuánto aprieta cada mano (modo clics)
  gripR: number;
  strainL: number; // 0..1: carga de cada brazo por apretar (modo clics)
  strainR: number;
  clock: number;
  fatigue: number; // 0..1
  exhausted: boolean;
  steadiness: number; // 0..1: qué tan derecha viene la piedra (promedio)
  steadyTime: number; // segundos seguidos firme
  holdT: number; // segundos desde que se dejó de empujar en pendiente
  giveT: number; // agotado y sosteniendo: segundos hasta que ceden las manos
  effort: number; // 0..1: empujar más fuerte cuando la piedra no avanza
  lastEscape: EscapeCause | null; // para el panel de depuración
  anchored: boolean; // suelta en pendiente pero trabada: las manos descansan
  heavySide: number; // −1..1: hacia dónde cae su centro de masa
  braceCooldown: number;
  edgeT: number; // segundos al borde del vuelco (0 = no está al borde)
  braceAnim: number; // 1 → 0 durante el gesto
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
  targetSpeed: number;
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
    lean: 0,
    leanVel: 0,
    hands: 0,
    handTravel: 0,
    gripL: 0,
    gripR: 0,
    strainL: 0,
    strainR: 0,
    clock: 0,
    fatigue: 0,
    exhausted: false,
    steadiness: 0.5,
    steadyTime: 0,
    holdT: 0,
    giveT: 0,
    anchored: false,
    lastEscape: null,
    effort: 0,
    heavySide: 0,
    braceCooldown: 0,
    edgeT: 0,
    braceAnim: 0,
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
    targetSpeed: 0,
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
