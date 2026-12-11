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
  /**
   * En una pendiente: el suelo sin cráter. Ahí es un pozo excavado (gouge), no
   * un cuenco con borde: si no, la piedra se salía sola ladera abajo, y con el
   * suelo nivelado alrededor parecía una rosquilla (Juan).
   */
  ground?: (x: number, z: number) => number;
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

const GOUGE = 0.95; // m bajo el suelo, donde quedó la piedra
const GOUGE_DOWN = 3.1; // radios (m): hacia adelante
const GOUGE_UP = 7; // ... hacia atrás, por donde entró arrastrándose (la salida, tendida)
const GOUGE_SIDE = 3.1;
const GOUGE_REACH = 10.5;

/** Distancia al centro en radios del pozo, con el contorno mordido y torcido. */
function gougeQ(x: number, z: number, along: number, across: number): number {
  const side = across + 0.5 * (valueNoise(along * 0.45 + 12, 3.3) - 0.5) * smoothstep(0, -3, along);
  // Hacia atrás se afina, como un surco.
  const w = GOUGE_SIDE * (1 - 0.32 * smoothstep(0, -GOUGE_UP, along));
  const q = Math.hypot(along / (along > 0 ? GOUGE_DOWN : GOUGE_UP), side / w);
  const bite = (valueNoise(x * 0.55 + 7, z * 0.55 - 31) - 0.5) * 0.42 + (valueNoise(x * 1.5 - 19, z * 1.5 + 5) - 0.5) * 0.2;
  return Math.max(0, q + bite * smoothstep(0.25, 0.9, q));
}

function gougeHeight(x: number, z: number): number {
  const { along, across, r } = local(x, z);
  if (r >= GOUGE_REACH) return 0;
  const y = C!.ground!(x, z), q = gougeQ(x, z, along, across);
  // Excavado desde la altura del centro: donde el pozo queda arriba del suelo, no hay pozo.
  const bowl = C!.ground!(C!.x, C!.z) - GOUGE * (1 - q * q) + (valueNoise(x * 1.7 - 3, z * 1.7 + 9) - 0.5) * 0.1 * q;
  const K = 0.45, k = Math.max(0, K - Math.abs(bowl - y)) / K;
  const cut = Math.min(bowl, y) - k * k * K * 0.25 - y;
  // La tierra que saltó: montones bajos y sueltos, más hacia adelante.
  const fwd = smoothstep(-0.6, 0.8, along / Math.max(r, 1e-3));
  const heap = smoothstep(0.45, 0.8, valueNoise(x * 0.62 + 88, z * 0.62 + 14)) * 0.3 + smoothstep(0.5, 0.85, valueNoise(x * 1.4 - 9, z * 1.4 + 61)) * 0.14;
  const ring = smoothstep(0.85, 1.25, q) * (1 - smoothstep(1.5, 2.6, q));
  return (cut + heap * ring * (0.2 + 0.8 * fwd)) * (1 - smoothstep(GOUGE_REACH - 2, GOUGE_REACH, r)) * on;
}

/** Cuánto cambia la altura del suelo (m). */
export function craterHeight(x: number, z: number): number {
  if (!C || on <= 0) return 0;
  if (C.ground) return Math.abs(x - C.x) > GOUGE_REACH || Math.abs(z - C.z) > GOUGE_REACH ? 0 : gougeHeight(x, z);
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
  const { along, across, q: round, r } = local(x, z);
  if (r >= RAYS) return NONE;
  const q = C.ground ? gougeQ(x, z, along, across) : round;
  const burn = (1 - smoothstep(0.35, 1.25, q)) * (0.75 + 0.25 * valueNoise(x * 2.3, z * 2.3)) * on;
  // Rayos: lo que salió despedido, sobre todo hacia el llano.
  const ang = Math.atan2(z - C.z, x - C.x);
  const ray = valueNoise(Math.cos(ang) * 4 + 50, Math.sin(ang) * 4 - 20);
  const fwd = smoothstep(-0.7, 0.9, along / Math.max(r, 1e-3));
  const dust = smoothstep(0.55, 0.85, ray) * smoothstep(0.8, 1.3, q) * (1 - smoothstep(4, RAYS, r)) * (0.3 + 0.7 * fwd) * on;
  return { burn, dust };
}

const NONE = { burn: 0, dust: 0 };
