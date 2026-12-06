// La poza del oasis (el rellano del árbol), como las de los wadis: agua
// quieta al pie de la pared del fondo, casi al ras del piso. Del lado de la
// pared, el agua llega a la roca; del lado de donde se viene, una orilla
// baja y tendida de arena mojada, sin borde. Poco fondo en la orilla, más
// hondo en el medio.
//
// La forma la pone el terreno (solo baja lo que está a la altura del piso:
// la pared queda entera); el agua (props.ts) tiene su propio borde, liso, con
// la misma orilla despareja: el terreno sigue apenas por debajo hasta ahí.

import { smoothstep, valueNoise } from './terrain.ts';

export const POOL = {
  /** Medio largo, a lo largo de la pared (m). */
  along: 5.8,
  /** Medio ancho, hacia afuera de la pared (m). */
  across: 3.9,
  /** El agua, respecto del piso (m). */
  water: -0.14,
  /** Lo más hondo, en el medio (m bajo el agua). */
  deep: 0.8,
  /** La orilla: cuánto tarda en subir hasta el piso (en medios anchos). */
  shore: 0.45,
};

interface Site {
  x: number;
  z: number;
  /** Altura del piso. */
  y: number;
  /** A lo largo de la pared (horizontal, unitario). */
  nx: number;
  nz: number;
  /** Hacia la pared del fondo (horizontal, unitario). */
  wx: number;
  wz: number;
}

let S: Site | null = null;

export function setPoolSite(s: Site): void {
  S = s;
}

export function poolSite(): Site | null {
  return S;
}

/** La orilla no es un óvalo: bahías y puntas (× el radio, según el ángulo en metros). */
export function poolWobble(ang: number): number {
  return 1 + 0.07 * Math.sin(ang * 3 + 1.1) + 0.04 * Math.sin(ang * 5 + 0.4) + 0.02 * Math.sin(ang * 9 + 2.3);
}

/** Coordenadas de la poza: a lo largo de la pared (u) y hacia afuera (v), en m. */
export function poolLocal(x: number, z: number): [number, number] {
  const dx = x - S!.x, dz = z - S!.z;
  return [dx * S!.nx + dz * S!.nz, -dx * S!.nz + dz * S!.nx];
}

/** Distancia en óvalos (1 = la orilla del agua). */
export function poolOvals(x: number, z: number): number {
  const [u, v] = poolLocal(x, z);
  return Math.hypot(u / POOL.along, v / POOL.across) / poolWobble(Math.atan2(v, u));
}
const ovals = poolOvals;

/** Cuánto baja el suelo (m, ≤ 0), dada la altura `h` que tendría sin la poza. */
export function poolHeight(x: number, z: number, h: number): number {
  if (!S) return 0;
  const reach = POOL.along * (1 + POOL.shore) + 0.5;
  if (Math.abs(x - S.x) > reach || Math.abs(z - S.z) > reach) return 0;
  const q = ovals(x, z);
  if (q >= 1 + POOL.shore) return 0;
  const w0 = S.y + POOL.water;
  let target: number;
  // Bajo el agua hasta un poco más allá de su borde (el borde lo dibuja el agua, liso); después la orilla sube.
  if (q < 1.06) target = w0 - 0.16 - POOL.deep * (1 - Math.min(1, q * q)) ** 2;
  else target = w0 - 0.16 + (S.y - w0 + 0.16) * smoothstep(1.06, 1.06 + POOL.shore, q);
  // Arena removida en el fondo, nada parejo.
  target += (valueNoise(x * 1.4 + 7, z * 1.4 - 2) - 0.5) * 0.06;
  // Solo lo que está a la altura del piso: la pared y las piedras grandes quedan.
  const keep = 1 - smoothstep(0.35, 1.1, h - S.y);
  return Math.min(0, target - h) * keep;
}

/** Para el color: la arena mojada (0..1) de la orilla y lo de abajo del agua. */
export function poolWet(x: number, z: number): number {
  if (!S) return 0;
  const reach = POOL.along * 1.5;
  if (Math.abs(x - S.x) > reach || Math.abs(z - S.z) > reach) return 0;
  const q = ovals(x, z);
  return 1 - smoothstep(1.0, 1.22 + 0.12 * valueNoise(x * 2.1, z * 2.1), q);
}

/** Para el color: el fondo bajo el agua (0..1), caliza clara. */
export function poolBed(x: number, z: number): number {
  if (!S) return 0;
  const reach = POOL.along * 1.2;
  if (Math.abs(x - S.x) > reach || Math.abs(z - S.z) > reach) return 0;
  return 1 - smoothstep(0.82, 1.0, ovals(x, z));
}
