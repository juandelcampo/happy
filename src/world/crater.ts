// El cráter de la partida: donde cayó la piedra (meteor.ts).
//
// Un cuenco alargado en la dirección en que venía: del lado de la montaña
// (de donde vino, y hacia donde se empuja) una rampa larga y un borde bajo,
// para que salir no sea un muro; del lado del llano, el borde alto de lo que
// la piedra levantó al frenar. Afuera, solo color: tierra quemada en el
// cuenco y rayos de polvo claro hacia el llano.
//
// Se puede apagar (antes de que caiga, en la presentación) y prender (en la
// nube de polvo del impacto). Prendido por defecto: al continuar una partida
// o después del final, el cráter ya está.

import { smoothstep, valueNoise } from './terrain.ts';

const DEPTH = 0.32; // m bajo el suelo, en el centro
const RIM_LOW = 0.08; // borde del lado de la montaña
const RIM_HIGH = 0.42; // borde del lado del llano
const AXIS_DOWN = 3.4; // radio del cuenco hacia el llano (m)
const AXIS_UP = 4.6; // ... hacia la montaña (la rampa)
const AXIS_SIDE = 3.7; // ... de costado
const SKIRT = 1.35; // lo que llega lo levantado, en radios del cuenco
const REACH = 5.6; // m: nada de altura más allá (la roca de la inscripción está a 6)
const RAYS = 16; // m: hasta dónde llega el color

export interface Crater {
  x: number;
  z: number;
  /** Hacia dónde iba la piedra (horizontal, unitario). */
  ux: number;
  uz: number;
}

let C: Crater | null = null;
let on = 1;

export function setCraterSite(c: Crater): void {
  C = c;
}

export function craterSite(): Crater | null {
  return C;
}

/** 0 = sin cráter, 1 = con cráter. */
export function setCrater(k: number): void {
  on = k;
}

export function craterOn(): number {
  return on;
}

/** Coordenadas del cuenco: a lo largo (+ hacia el llano), de costado, y la
 *  distancia en radios del cuenco. */
function local(x: number, z: number): { along: number; across: number; q: number; r: number } {
  const dx = x - C!.x, dz = z - C!.z;
  const along = dx * C!.ux + dz * C!.uz;
  const across = -dx * C!.uz + dz * C!.ux;
  const a = along > 0 ? AXIS_DOWN : AXIS_UP;
  const q = Math.hypot(along / a, across / AXIS_SIDE);
  return { along, across, q, r: Math.hypot(dx, dz) };
}

/** Cuánto cambia la altura del suelo (m). */
export function craterHeight(x: number, z: number): number {
  if (!C || on <= 0) return 0;
  if (Math.abs(x - C.x) > REACH || Math.abs(z - C.z) > REACH) return 0;
  const { along, q, r } = local(x, z);
  if (r >= REACH) return 0;
  const cos = along / Math.max(r, 1e-3);
  // El borde: más alto hacia el llano, y desparejo.
  const rim = (RIM_LOW + (RIM_HIGH - RIM_LOW) * smoothstep(-0.5, 0.85, cos)) * (0.7 + 0.6 * valueNoise(x * 0.8 + 41, z * 0.8 - 17));
  let h: number;
  if (q < 1) {
    h = -DEPTH + (DEPTH + rim) * q * q;
    // Tierra removida en el fondo.
    h += (valueNoise(x * 1.7 - 3, z * 1.7 + 9) - 0.5) * 0.08 * q;
  } else {
    const k = 1 - smoothstep(1, SKIRT, q);
    h = rim * k * k;
  }
  return h * (1 - smoothstep(REACH - 0.9, REACH, r)) * on;
}

/** Tierra quemada (0..1) y polvo claro (0..1) para el color del suelo. */
export function craterTint(x: number, z: number): { burn: number; dust: number } {
  if (!C || on <= 0) return NONE;
  if (Math.abs(x - C.x) > RAYS || Math.abs(z - C.z) > RAYS) return NONE;
  const { along, q, r } = local(x, z);
  if (r >= RAYS) return NONE;
  const burn = (1 - smoothstep(0.35, 1.25, q)) * (0.75 + 0.25 * valueNoise(x * 2.3, z * 2.3)) * on;
  // Rayos: lo que salió despedido, sobre todo hacia el llano.
  const ang = Math.atan2(z - C.z, x - C.x);
  const ray = valueNoise(Math.cos(ang) * 4 + 50, Math.sin(ang) * 4 - 20);
  const fwd = smoothstep(-0.7, 0.9, along / Math.max(r, 1e-3));
  const dust = smoothstep(0.55, 0.85, ray) * smoothstep(0.8, 1.3, q) * (1 - smoothstep(4, RAYS, r)) * (0.3 + 0.7 * fwd) * on;
  return { burn, dust };
}

const NONE = { burn: 0, dust: 0 };
