// El macizo (desde el oasis hasta la cima): primero el terreno, después el
// camino. El camino rodea la montaña: sube por el este, pasa por detrás,
// trepa al oeste y vuelve a asomar sobre el llano para llegar a la cima.
// Cada sector tiene su espacio (ver el plano: «Plano de la montaña»):
// abierto, cerrado entre paredes, al borde del vacío, una pared en zigzag.
//
// Cómo se arma el terreno: cada sector dice qué hay a los costados del
// camino (paredes que suben, el vacío que baja, un llano), y eso se fija
// como alturas en una grilla gruesa junto con la cima, el borde del mundo y
// lo que ya estaba (la base y el oasis). El resto se rellena como una
// membrana tensa entre esas alturas (Laplace, de lo grueso a lo fino), y
// encima va el ruido de la roca. mountain.ts talla el camino sobre esto.
//
// Módulo puro (sin Three ni Rapier).

import { fbm, smoothstep } from './terrain.ts';

// ---------------------------------------------------------------------------
// Los sectores

export interface SectorSpec {
  name: string;
  en: string;
  /** Medio ancho del camino (m). */
  hw: number;
  /** El carácter del borde (mountain.ts: legShape). */
  style?: 'open' | 'brink';
  /** Alturas a los costados, relativas al camino, a 4 y a 20 m del borde: hacia la montaña (in) y hacia afuera (out). null: la membrana decide. */
  in: [number, number] | null;
  out: [number, number] | null;
}

export const SECTORS: Record<number, SectorSpec> = {
  4: { name: 'El pueblo', en: 'The village', hw: 3.4, in: [9, 16], out: [7, 12] },
  5: { name: 'Las agujas', en: 'The needles', hw: 7, style: 'open', in: [3, 10], out: [-2, -9] },
  6: { name: 'La escalera', en: 'The stair', hw: 2.8, in: [12, 24], out: [12, 24] },
  7: { name: 'La cornisa', en: 'The ledge', hw: 3.6, style: 'brink', in: [12, 40], out: [-10, -55] },
  8: { name: 'La hondonada', en: 'The hollow', hw: 6, in: [12, 34], out: [12, 34] },
  9: { name: 'Los túneles', en: 'The tunnels', hw: 3.2, in: [16, 32], out: [16, 32] },
  10: { name: 'El agua quieta', en: 'The still water', hw: 3.6, in: [14, 36], out: [14, 36] },
  11: { name: 'El gran muro', en: 'The great wall', hw: 3.4, in: null, out: null },
  12: { name: 'La meseta', en: 'The blind mesa', hw: 11, in: null, out: null },
  13: { name: 'El arco', en: 'The arch', hw: 4, in: [18, 28], out: [18, 28] },
  14: { name: 'La salida', en: 'The way out', hw: 3.2, in: [16, 30], out: [16, 30] },
  15: { name: 'Los planos', en: 'The planes', hw: 11, in: null, out: null },
  16: { name: 'La cima', en: 'The summit', hw: 5, in: [4, 10], out: [-4, -12] },
};

// ---------------------------------------------------------------------------
// El camino: los puntos por donde pasa (x, z, altura) y a qué sector
// pertenece el tramo que llega a cada uno. `rest`: un rellano (descanso);
// `turn`: el giro de un zigzag (plano, pero no es un descanso).

interface Node {
  x: number;
  z: number;
  h: number;
  sector: number;
  rest?: string;
  turn?: boolean;
  /** El tramo que llega a este punto va tal cual (sin suavizar): el puente, la escalera. */
  pin?: boolean;
}
const n = (x: number, z: number, h: number, sector: number, o: { rest?: string; turn?: boolean; pin?: boolean } = {}): Node => ({ x, z, h, sector, ...o });

// ---------------------------------------------------------------------------
// El puente de la cornisa: el modelo de piedra (props: 'bridge') cruza el
// tajo, una grieta que baja de la pared y se abre al vacío. Lo que se pisa es
// su tablero, sin baranda; lo que se ve abajo, el tajo.
// Si la piedra se cae, no se puede bajar a buscarla: vuelve al rellano.

/** El modelo, sin escalar: x a lo largo (−28 a 43,6; el lomo en 0), y desde la base. */
const BR_X0 = -28.18, BR_X1 = 43.64;
/** El tablero: plano en el lomo, baja 1 cada 10 hacia las puntas. */
export const brDeck = (xm: number) => 14.91 - 0.1 * Math.max(0, Math.abs(xm) - 6);
/** El modelo trae un pretil a los costados; se le saca (props.ts lo aplana): el tablero queda pelado hasta el borde. */
const BR_EDGE = 2.13;

export const BRIDGE = (() => {
  // A: donde arranca (la punta baja del modelo); hacia B, la punta alta.
  const ax = 264.5, az = 0, ah = 145;
  const sx = 0.9, sy = 1, sz = 1.3;
  const ang = Math.atan2(-60, -14);
  const dx = Math.cos(ang), dz = Math.sin(ang);
  const len = (BR_X1 - BR_X0) * sx;
  const baseY = ah - brDeck(BR_X1) * sy;
  // El lomo (x = 0 del modelo): el +x del modelo apunta hacia A.
  const hx = ax + dx * BR_X1 * sx, hz = az + dz * BR_X1 * sx;
  // Hacia la pared: hacia el eje de la montaña.
  let px = -dz, pz = dx;
  if (px * -hx + pz * -hz < 0) { px = -px; pz = -pz; }
  return {
    ax, az, ah, bx: ax + dx * len, bz: az + dz * len, bh: baseY + brDeck(BR_X0) * sy,
    dx, dz, px, pz, hx, hz, sx, sy, sz, baseY, len,
    /** El centro de la caja del modelo (props.ts lo apoya por ahí). */
    cx: hx - dx * ((BR_X0 + BR_X1) / 2) * sx, cz: hz - dz * ((BR_X0 + BR_X1) / 2) * sx,
    /** Hacia dónde gira el modelo (props: rotation.y = yaw + π lleva su +x hacia A). */
    yaw: Math.atan2(dz, -dx) - Math.PI,
  };
})();

/** (x, z) en el marco del puente: xm, en m del modelo sin escalar (+ hacia A); w, m hacia la pared. */
function brLocal(x: number, z: number): { xm: number; w: number } {
  const B = BRIDGE, rx = x - B.hx, rz = z - B.hz;
  return { xm: -(rx * B.dx + rz * B.dz) / B.sx, w: rx * B.px + rz * B.pz };
}

/** Lo que se pisa sobre el puente (el tablero, sin baranda), o null fuera. */
export function bridgeDeck(x: number, z: number): number | null {
  const { xm, w } = brLocal(x, z);
  if (xm < BR_X0 || xm > BR_X1 || Math.abs(w) > BR_EDGE * BRIDGE.sz) return null;
  return BRIDGE.baseY + brDeck(xm) * BRIDGE.sy;
}

/** Cerca del puente y su tajo (ahí no van rocas sueltas, pilares ni derrumbes). */
export function nearBridge(x: number, z: number, margin = 4): boolean {
  const { xm, w } = brLocal(x, z);
  const m = margin / BRIDGE.sx;
  return xm > BR_X0 - m && xm < BR_X1 + m && w > -30 - margin && w < 75 + margin;
}

/**
 * El tajo: el terreno bajo el puente. Los arcos chicos se apoyan en un
 * escalón 11 m abajo del camino; el arco grande salta la grieta, que se
 * mete en la pared angostándose y es honda como la pared.
 */
export function bridgeCut(x: number, z: number, h: number): number {
  const { xm, w } = brLocal(x, z);
  if (xm < BR_X0 - 12 || xm > BR_X1 + 12 || w < -40 || w > 80) return h;
  const B = BRIDGE;
  // Las puntas, sobre roca firme: el piso sube (o baja) al ras del tablero,
  // más ancho que la cornisa, y se funde con ella unos metros más allá.
  for (const [end, dir] of [[BR_X1, 1], [BR_X0, -1]] as const) {
    const past = (xm - end) * dir * B.sx; // m más allá de la punta
    if (past < -1 || past > 9 || Math.abs(w) > 8) continue;
    const k = (1 - smoothstep(2.5, 9, past)) * (1 - smoothstep(5.5, 8, Math.abs(w)));
    const top = B.baseY + brDeck(end) * B.sy;
    h += (top - h) * k;
  }
  let t = Infinity;
  if (xm > -29 && xm < 44.5) {
    t = B.baseY - 0.3;
    if (xm < -24) t += (-24 - xm) * 3 * B.sy; // la punta alta: el estribo la tapa
    // La punta baja: la rampa maciza; desde 40, firme a la altura del tablero.
    if (xm > 31) t = Math.max(t, B.baseY + Math.min(1, (xm - 31) / 9) * brDeck(Math.min(xm, BR_X1)) * B.sy - 0.15);
    if (w > 6) t += (w - 6) * 2.5; // hacia la pared, sube
  }
  // La grieta: borde irregular, más angosta hacia adentro.
  const half = (w <= 6 ? 12.5 : Math.max(3, 12.5 - (w - 6) * 0.15)) + (fbm(w / 9 + 31, xm / 9, 3) - 0.5) * 3;
  const edge = (Math.abs(xm) - half) * B.sx;
  let slot = B.baseY - 70 + Math.max(0, edge + 1.5) * 45;
  if (w > 70) slot += (w - 70) * 12;
  if (w < -30) slot += (-30 - w) * 12;
  return Math.min(h, t, slot);
}

/**
 * La roca que cuelga sobre la cornisa, pasando el puente: un bloque que sale
 * de la pared por encima del camino (overhang.ts lo arma; el terreno no
 * puede hacer voladizos). Va por el tramo recto que sigue al puente.
 */
export const OVERHANG = (() => {
  const ex = 205 - BRIDGE.bx, ez = -110 - BRIDGE.bz, el = Math.hypot(ex, ez);
  const tx = ex / el, tz = ez / el;
  const a = 14, b = 50;
  return { x0: BRIDGE.bx + tx * a, z0: BRIDGE.bz + tz * a, x1: BRIDGE.bx + tx * b, z1: BRIDGE.bz + tz * b, tx, tz };
})();

/** Debajo de la roca que cuelga (ahí no caen derrumbes: los taparía). */
export function nearOverhang(x: number, z: number, margin = 6): boolean {
  const O = OVERHANG, L = Math.hypot(O.x1 - O.x0, O.z1 - O.z0);
  const u = (x - O.x0) * O.tx + (z - O.z0) * O.tz, v = -(x - O.x0) * O.tz + (z - O.z0) * O.tx;
  return u > -margin && u < L + margin && Math.abs(v) < 20 + margin;
}

/**
 * El arco: un puente de roca natural de borde a borde de la ranura que sube
 * al rellano del arco (arch.ts lo arma). Se pasa por debajo; los pies se
 * meten en las paredes. (x, z): sobre el camino; (tx, tz): hacia donde se sube.
 */
export const ARCH = (() => {
  const ax = -170, az = 40, dx = -140 - ax, dz = 85 - az, L = Math.hypot(dx, dz);
  const tx = dx / L, tz = dz / L, t = 36;
  return { x: ax + tx * t, z: az + tz * t, tx, tz, half: 13 };
})();

/** Cerca del arco (ahí no caen derrumbes: lo atravesarían). */
export function nearArch(x: number, z: number, margin = 6): boolean {
  const A = ARCH, dx = x - A.x, dz = z - A.z;
  const u = dx * A.tx + dz * A.tz, v = -dx * A.tz + dz * A.tx;
  return Math.abs(u) < 6 + margin && Math.abs(v) < A.half + 4 + margin;
}

// ---------------------------------------------------------------------------
// Los cortes: alguien sacó bloques enteros de la montaña (no se sabe quién).
// Cajas a plomo, de aristas netas, en la roca natural: el piso plano a una
// altura, y las paredes rectas hasta donde llegue la roca.

interface Cut {
  /** El medio del frente (sobre la pared), hacia dónde entra (n) y a lo ancho (t). */
  x: number;
  z: number;
  nx: number;
  nz: number;
  /** Ancho, hondo (m) y la altura del piso. */
  w: number;
  d: number;
  floor: number;
}

/** Un corte que abre a un camino: frente a `off` m del medio del camino, hacia la montaña. */
function cutAt(ax: number, az: number, bx: number, bz: number, off: number, w: number, d: number, floor: number): Cut {
  const tl = Math.hypot(bx - ax, bz - az), tx = (bx - ax) / tl, tz = (bz - az) / tl;
  const mx = (ax + bx) / 2, mz = (az + bz) / 2;
  let nx = -tz, nz = tx;
  if (nx * -mx + nz * -mz < 0) { nx = -nx; nz = -nz; }
  return { x: mx + nx * off, z: mz + nz * off, nx, nz, w, d, floor };
}

export const CUTS: Cut[] = [
  // La cornisa, antes del puente: una sala cuadrada a la altura del camino.
  cutAt(256, 35, 267.6, 13.8, 3.8, 16, 14, 144.6),
];

/**
 * El túnel: pasando el rellano de los túneles, el tramo entre paredes altas
 * se techa con tres losas de roca (arch.ts) y la luz entra por los huecos de
 * entre una y otra. Sobre la recta de (55, -205) a (5, -215): s en m desde
 * el primero; la altura del camino crece de 152 a 158.
 */
export const TUNNEL = (() => {
  const ax = 55, az = -205, bx = 5, bz = -215, L = Math.hypot(bx - ax, bz - az);
  const tx = (bx - ax) / L, tz = (bz - az) / L;
  const at = (s: number) => ({ x: ax + tx * s, z: az + tz * s, h: 152 + (6 * s) / L });
  /** Las losas: de dónde a dónde (s). */
  const slabs: [number, number][] = [[22, 29], [33.5, 40], [44.5, 49.5]];
  return { tx, tz, at, slabs, half: 9.5, crown: 10, under: 7.6 };
})();

/** 0..1: bajo las losas del túnel, por debajo de su cara de abajo. */
export function tunnelShelter(x: number, z: number, y: number): number {
  const T = TUNNEL, o = T.at(0);
  const dx = x - o.x, dz = z - o.z;
  const s = dx * T.tx + dz * T.tz, v = Math.abs(-dx * T.tz + dz * T.tx);
  const [a0] = T.slabs[0], b1 = T.slabs[T.slabs.length - 1][1];
  if (s < a0 - 2 || s > b1 + 2 || v > T.half + 1) return 0;
  // Bajo una losa (borroso: el sol cambia de lugar con la hora).
  let k = 0;
  for (const [a, b] of T.slabs) k = Math.max(k, smoothstep(a - 1.2, a + 1.2, s) * (1 - smoothstep(b - 1.2, b + 1.2, s)));
  const top = T.at(s).h + T.under;
  return k * (1 - smoothstep(T.half - 1.5, T.half + 1, v)) * (1 - smoothstep(top - 1.5, top + 0.5, y));
}

export function nearTunnel(x: number, z: number, margin = 6): boolean {
  const T = TUNNEL, o = T.at(0);
  const dx = x - o.x, dz = z - o.z;
  const s = dx * T.tx + dz * T.tz, v = Math.abs(-dx * T.tz + dz * T.tx);
  return s > T.slabs[0][0] - margin && s < T.slabs[T.slabs.length - 1][1] + margin && v < T.half + margin;
}

/**
 * La ventana de la salida: en la costilla de roca que separa la fila de
 * (-136, 57) a (-96, 56) del precipicio, una abertura natural (bordes
 * gastados, no un corte) que deja ver el llano desde adentro. Un antepecho a
 * la altura de la cintura; arriba, un dintel de roca (arch.ts) sobre la parte
 * de adentro, y más allá la ranura abierta al cielo hasta el borde.
 * (x, z): sobre el camino; (dx, dz): hacia afuera.
 */
export const WINDOW = { x: -117, z: 56.52, dx: 0, dz: -1, len: 40, sill: 266.3, lintel: 8, lip: 28 };

/** La ventana, en el terreno: la ranura con su piso (∞ fuera de ella). */
function windowFloor(x: number, z: number): number {
  const W = WINDOW, rx = x - W.x, rz = z - W.z;
  const d = rx * W.dx + rz * W.dz, a = -rx * W.dz + rz * W.dx;
  if (d < 3.4 || d > W.len) return Infinity;
  // Se abre hacia afuera; los bordes, gastados.
  const hw = 2.5 + 0.06 * (d - 4) + (fbm(d / 5 + 17, a > 0 ? 3 : 9, 2) - 0.5) * 1.4;
  if (Math.abs(a) > hw + 0.5) return Infinity;
  const k = smoothstep(hw + 0.5, hw - 0.3, Math.abs(a)) * smoothstep(3.4, 4.2, d);
  // El antepecho, y al final el labio que se cae.
  const floor = W.sill - Math.max(0, d - W.lip) * 0.45 + (fbm(x / 1.7, z / 1.7, 2) - 0.5) * 0.3;
  return floor + (1 - k) * 40;
}

export function nearWindow(x: number, z: number, margin = 6): boolean {
  const W = WINDOW, rx = x - W.x, rz = z - W.z;
  const d = rx * W.dx + rz * W.dz, a = -rx * W.dz + rz * W.dx;
  return d > -margin && d < W.len + margin && Math.abs(a) < 6 + margin;
}

/** El terreno con los cortes. */
export function geoCut(x: number, z: number, h: number): number {
  if (Math.abs(x - WINDOW.x) < 12 && z < WINDOW.z + 2 && z > WINDOW.z - WINDOW.len - 2) h = Math.min(h, windowFloor(x, z));
  for (const c of CUTS) {
    if (h <= c.floor) continue;
    const dx = x - c.x, dz = z - c.z;
    const b = dx * c.nx + dz * c.nz, a = -dx * c.nz + dz * c.nx;
    if (b < -0.5 || b > c.d || Math.abs(a) > c.w / 2) continue;
    // El frente se funde con la pared de abajo (medio metro); el resto, a plomo.
    const k = b < 0 ? (b + 0.5) / 0.5 : 1;
    h -= (h - c.floor) * k;
  }
  return h;
}

// El gran muro tallado: entre una fila y la de arriba no queda ladera; la
// fila de abajo se ensancha hasta el pie de una pared a plomo, lisa, con
// pilastras en relieve cada 7 m (una fachada sacada de la roca), y arriba
// pasa la fila siguiente, al borde.

interface Row { ax: number; az: number; ah: number; bx: number; bz: number; bh: number }
const GM_HW = 3.4;
/** Las filas, de abajo hacia arriba, como van en NODES (la que sigue empieza donde dobla la anterior). */
let gmRowsCache: Row[] | null = null;
const gmRows = (): Row[] => (gmRowsCache ??= [
  { ax: -55, az: -210, ah: 158, bx: -95, bz: -216, bh: 166 },
  { ax: -97, az: -203, ah: 166, bx: STAIR.cx, bz: STAIR.cz - STAIR.r, bh: STAIR.foot },
  { ax: STAIR.cx, az: STAIR.cz + STAIR.r, ah: STAIR.top, bx: -112, bz: -182, bh: 186 },
  { ax: -114, az: -169, ah: 186, bx: -68, bz: -164, bh: 196 },
  { ax: -70, az: -151, ah: 196, bx: -118, bz: -146, bh: 206 },
]);

/** Dónde cae (x, z) respecto de una fila: a lo largo (t, 0..1, y m) y de costado (m, + hacia `side`). */
function rowFrame(r: Row, x: number, z: number, sx: number, sz: number) {
  const vx = r.bx - r.ax, vz = r.bz - r.az, L = Math.hypot(vx, vz);
  const tx = vx / L, tz = vz / L;
  const dx = x - r.ax, dz = z - r.az;
  const along = dx * tx + dz * tz;
  // El costado que mira hacia (sx, sz).
  let nx = -tz, nz = tx;
  if (nx * sx + nz * sz < 0) { nx = -nx; nz = -nz; }
  return { along, L, t: along / L, side: dx * nx + dz * nz };
}

/** Las pilastras: cuánto sobresale la pared (m) a lo largo de la fila de arriba. */
const pilaster = (m: number) => {
  const f = ((m % 7) + 7) % 7;
  return f < 1.6 ? 0.9 : 0;
};

/** Entre dos filas: { piso de la de abajo, distancia al pie de la pared } o null. */
function gmBetween(x: number, z: number): { floor: number; toWall: number; along: number } | null {
  const rows = gmRows();
  for (let i = 0; i + 1 < rows.length; i++) {
    const A = rows[i], B = rows[i + 1];
    const mBx = (B.ax + B.bx) / 2 - (A.ax + A.bx) / 2, mBz = (B.az + B.bz) / 2 - (A.az + A.bz) / 2;
    const fa = rowFrame(A, x, z, mBx, mBz);
    const fb = rowFrame(B, x, z, -mBx, -mBz);
    // Ni cerca del giro (el final de la de abajo, donde dobla hacia la de arriba).
    if (fa.along < 2 || fa.along > fa.L - 10 || fb.along < 10 || fb.along > fb.L - 2) continue;
    const wall = GM_HW + pilaster(fb.along);
    if (fa.side > GM_HW && fb.side > wall - 0.01) {
      return { floor: A.ah + (A.bh - A.ah) * fa.t, toWall: fb.side - wall, along: fb.along };
    }
  }
  return null;
}

/** El terreno del gran muro: lo que había entre las filas, sacado hasta el piso de la de abajo. */
export function gmCut(x: number, z: number, h: number): number {
  if (x > -40 || x < -135 || z < -225 || z > -135) return h;
  const g = gmBetween(x, z);
  if (!g || h <= g.floor) return h;
  return g.floor;
}

/** 0..1: la pared lisa del gran muro (al pie y en la cara). */
function gmCarve(x: number, z: number): number {
  if (x > -40 || x < -135 || z < -225 || z > -135) return 0;
  const rows = gmRows();
  for (let i = 0; i + 1 < rows.length; i++) {
    const A = rows[i], B = rows[i + 1];
    const mBx = (B.ax + B.bx) / 2 - (A.ax + A.bx) / 2, mBz = (B.az + B.bz) / 2 - (A.az + A.bz) / 2;
    const fa = rowFrame(A, x, z, mBx, mBz);
    const fb = rowFrame(B, x, z, -mBx, -mBz);
    if (fa.along < 2 || fa.along > fa.L - 10 || fb.along < 10 || fb.along > fb.L - 2) continue;
    if (fa.side < GM_HW - 1) continue;
    const d = fb.side - GM_HW;
    if (d > -2 && d < 2.5) return 1;
  }
  return 0;
}

/** Cerca de un corte (ahí no se arman derrumbes: la pared es a plomo y lisa). */
export function nearCut(x: number, z: number, margin = 8): boolean {
  if (nearWindow(x, z, margin)) return true;
  return CUTS.some((c) => Math.hypot(x - c.x, z - c.z) < Math.hypot(c.w / 2, c.d) + margin);
}

/** 0..1: en las paredes de un corte (y un poco más allá, para que la cara entera salga lisa). */
export function carveAt(x: number, z: number): number {
  let k = gmCarve(x, z);
  for (const c of CUTS) {
    const dx = x - c.x, dz = z - c.z;
    const b = dx * c.nx + dz * c.nz, a = Math.abs(-dx * c.nz + dz * c.nx);
    const ka = 1 - smoothstep(c.w / 2 + 0.4, c.w / 2 + 1.4, a);
    const kb = smoothstep(-1, 0, b) * (1 - smoothstep(c.d + 0.4, c.d + 1.4, b));
    k = Math.max(k, ka * kb);
  }
  return k;
}

/** ¿Está en el fondo del tajo (donde no se llega)? */
export function inGorge(x: number, z: number, h: number): boolean {
  return nearBridge(x, z, 0) && bridgeDeck(x, z) === null && h < BRIDGE.baseY + 8;
}

// ---------------------------------------------------------------------------
// La escalera redonda del gran muro (props: 'stairsRound'): en vez de un giro
// en U, media vuelta de escalones que sube de una fila a la de arriba, en un
// nicho redondo cortado en la roca. Se pisa una rampa por las narices de los
// escalones (la piedra no entra entre uno y otro); abajo, el piso de la fila.

/**
 * El modelo, sin escalar: media corona (x ≤ 0) alrededor del eje; se entra
 * por z = +5 (abajo) y se sale por z = −5 (arriba). Los escalones suben
 * parejo con el ángulo: φ (desde +x, hacia +z) de 90° a 270°.
 */
const ST_RIN = 3.1, ST_ROUT = 6.9, ST_RISE = 13.9, ST_FIRST = 0.7, ST_NOSE = 0.3;

export const STAIR = (() => {
  const s = 1.15, sy = 0.45;
  // Girada media vuelta: el lado abierto mira al oeste (por donde vienen las
  // filas), la entrada al sur (la fila de abajo), la salida al norte.
  const foot = 175;
  const ex = -62, ez = -197; // la entrada (donde termina la fila de abajo)
  const r = 5 * s;
  const cx = ex, cz = ez + r;
  const base = foot - (ST_FIRST + ST_NOSE) * sy;
  const top = base + (ST_FIRST + ST_RISE + ST_NOSE) * sy;
  return { s, sy, cx, cz, base, foot, top, r,
    /** El centro de la caja del modelo: x de −6,8 a 0 (girado, hacia el este). */
    bx: cx + 3.4 * s, bz: cz };
})();

/** (x, z) en el marco del modelo (sin escalar): girado media vuelta. */
function stLocal(x: number, z: number): { lx: number; lz: number } {
  return { lx: -(x - STAIR.cx) / STAIR.s, lz: -(z - STAIR.cz) / STAIR.s };
}

/** Lo que se pisa en la escalera (la rampa de las narices), o null fuera. */
export function stairDeck(x: number, z: number): number | null {
  const { lx, lz } = stLocal(x, z);
  const r = Math.hypot(lx, lz);
  if (lx > 0.05 || r < ST_RIN || r > ST_ROUT) return null;
  let phi = (Math.atan2(lz, lx) * 180) / Math.PI;
  if (phi < 0) phi += 360;
  phi = Math.max(90, Math.min(270, phi));
  return STAIR.base + (ST_FIRST + ((phi - 90) / 180) * ST_RISE + ST_NOSE) * STAIR.sy;
}

/** Puntos por donde va el camino en la escalera: por el medio de la corona. */
export function stairPath(): { x: number; z: number; h: number }[] {
  const out: { x: number; z: number; h: number }[] = [];
  for (let phi = 90; phi <= 270; phi += 22.5) {
    const a = (phi * Math.PI) / 180, rm = (ST_RIN + ST_ROUT) / 2;
    const x = STAIR.cx - Math.cos(a) * rm * STAIR.s, z = STAIR.cz - Math.sin(a) * rm * STAIR.s;
    out.push({ x, z, h: stairDeck(x, z)! });
  }
  return out;
}

/** Cerca de la escalera (sin rocas sueltas ni derrumbes). */
export function nearStair(x: number, z: number, margin = 3): boolean {
  return Math.hypot(x - STAIR.cx, z - STAIR.cz) < (ST_ROUT + 0.6) * STAIR.s + margin;
}

/** El nicho: media rueda cortada en la roca hasta el piso de la fila de abajo. */
export function stairCut(x: number, z: number, h: number): number {
  const { lx, lz } = stLocal(x, z);
  if (lx > 0.5) return h;
  const R = (ST_ROUT + 0.6) * STAIR.s, r = Math.hypot(lx, lz) * STAIR.s;
  if (r > R + 1) return h;
  const floor = STAIR.base - 0.1;
  // Hacia arriba (el último cuarto de la vuelta) el nicho se cierra: los
  // escalones de arriba entran en la roca de la fila de arriba.
  let phi = (Math.atan2(lz, lx) * 180) / Math.PI;
  if (phi < 0) phi += 360;
  const open = 1 - smoothstep(205, 245, phi);
  // Pared casi a plomo en el borde, y del lado abierto, nada.
  const k = (1 - smoothstep(R - 0.3, R + 0.8, r)) * (1 - smoothstep(-0.2, 0.4, lx)) * open;
  if (h > floor) h -= (h - floor) * k;
  // La roca no tapa los escalones (ni el hueco del medio, más abajo).
  const rl = r / STAIR.s;
  if (lx < 0.3 && rl < ST_ROUT + 0.3) {
    const ramp = STAIR.base + (ST_FIRST + ((Math.max(90, Math.min(270, phi)) - 90) / 180) * ST_RISE) * STAIR.sy;
    h = Math.min(h, rl < ST_RIN ? ramp - 1 : ramp - 0.1);
  }
  return h;
}

const NODES: Node[] = [
  n(40, 262, 72, 4),
  n(100, 252, 81, 4, { rest: 'El pueblo' }),
  n(150, 240, 86, 4),
  n(195, 195, 96, 5, { rest: 'Las agujas' }),
  n(228, 148, 108, 6, { rest: 'La escalera' }),
  n(240, 128, 113, 6),
  n(247, 103, 123, 6, { rest: 'La escalera' }),
  n(248, 78, 133, 6, { rest: 'La escalera' }),
  n(250, 62, 140, 6),
  n(256, 35, 144, 7, { rest: 'La cornisa' }),
  // Se llega al puente derecho, ya alineado.
  n(BRIDGE.ax - BRIDGE.dx * 16, BRIDGE.az - BRIDGE.dz * 16, BRIDGE.ah, 7),
  n(BRIDGE.ax, BRIDGE.az, BRIDGE.ah, 7),
  n(BRIDGE.bx, BRIDGE.bz, BRIDGE.bh, 7, { pin: true }),
  n(205, -110, 150, 7),
  n(178, -126, 142, 8),
  n(160, -150, 134, 8, { rest: 'La hondonada' }),
  n(134, -166, 140, 8),
  n(105, -180, 147, 8),
  n(80, -192, 149, 9),
  n(55, -205, 152, 9, { rest: 'Los túneles' }),
  n(5, -215, 158, 9),
  n(-30, -212, 158, 10, { rest: 'El agua quieta' }),
  n(-55, -210, 158, 10),
  // El gran muro: filas cortadas en la cara, unidas por giros en U.
  n(-95, -216, 166, 11, { turn: true }),
  n(-97, -203, 166, 11),
  // La escalera redonda en vez del giro: se sube de una fila a la otra.
  n(STAIR.cx, STAIR.cz - STAIR.r, STAIR.foot, 11, { rest: 'El gran muro' }),
  ...stairPath().slice(1).map((p) => n(p.x, p.z, p.h, 11, { pin: true })),
  n(-112, -182, 186, 11, { turn: true, rest: 'El gran muro' }),
  n(-114, -169, 186, 11),
  n(-68, -164, 196, 11, { turn: true, rest: 'El gran muro' }),
  n(-70, -151, 196, 11),
  n(-118, -146, 206, 11),
  n(-122, -130, 211, 12),
  n(-150, -105, 215, 12, { rest: 'La meseta' }),
  n(-182, -62, 220, 12),
  n(-170, 40, 228, 12, { rest: 'La meseta' }),
  n(-140, 85, 236, 13, { rest: 'El arco' }),
  // La salida: por adentro de la roca, en zigzag.
  n(-100, 96, 247, 14, { turn: true }),
  n(-98, 83, 247, 14),
  n(-136, 70, 258, 14, { turn: true, rest: 'La salida' }),
  n(-136, 57, 258, 14),
  n(-96, 56, 269, 14, { rest: 'La salida' }),
  n(-64, 56, 280, 14),
  n(-45, 42, 285, 15, { rest: 'Los planos' }),
  n(-25, 20, 288, 15),
  n(6, 40, 297, 16, { rest: 'La cima' }),
  n(34, 18, 303, 16, { rest: 'La cima' }),
  n(28, -10, 311, 16),
  n(12, -14, 318, 16),
];

/** Otros caminos (se tallan, pero no son «la ruta»): [x, z] o [x, z, h]. Los extremos tocan la ruta. */
const ALTS: { sector: number; pts: number[][] }[] = [
  { sector: 5, pts: [[150, 240], [168, 198], [228, 148]] },
  { sector: 5, pts: [[150, 240], [214, 222], [238, 182], [228, 148]] },
  { sector: 8, pts: [[205, -110, 150], [172, -118, 152], [132, -150, 152], [105, -180, 147]] },
  { sector: 9, pts: [[105, -180], [66, -182], [5, -215]] },
];
/** El sin salida de los túneles: termina en la pared donde está la cueva. */
const BRANCH = { sector: 9, from: [55, -205], to: [72, -248] };

/** Llanos: dentro del polígono la altura es la del camino más cercano. */
const FLATS: { sector: number; poly: number[][] }[] = [
  { sector: 12, poly: [[-108, -162], [-200, -150], [-232, -40], [-214, 60], [-150, 58], [-140, -60]] },
  { sector: 15, poly: [[-86, 62], [-44, 80], [-4, 50], [-10, 8], [-50, 12], [-88, 36]] },
];

/**
 * Las torres del macizo: mesas de techo plano (como las de las fotos del
 * desierto) entre las que pasa el camino. Entre dos torres queda un collado.
 * Así la montaña no es una cúpula: se ve por partes, una masa detrás de otra.
 */
const TOWERS: { x: number; z: number; r: number; h: number }[] = [
  { x: 130, z: 130, r: 26, h: 300 }, // sobre las agujas y la escalera
  { x: 150, z: 25, r: 18, h: 268 }, // la pared de adentro de la cornisa
  { x: 70, z: -110, r: 28, h: 300 }, // los túneles pasan por debajo
  { x: -10, z: -160, r: 16, h: 256 }, // sobre el agua quieta
  { x: -80, z: -70, r: 22, h: 312 }, // detrás de la meseta
  { x: -40, z: 170, r: 30, h: 250 }, // la cara del llano
];
/** Los valles entre las torres: [x, z, h], de arriba hacia abajo. */
const VALLEYS: number[][][] = [
  [[60, 50, 236], [140, 78, 188], [208, 92, 156]],
  [[-20, -40, 262], [-30, -100, 226], [-36, -140, 206]],
  [[-50, 100, 262], [-80, 140, 214], [-100, 178, 176]],
  [[40, -40, 270], [110, -40, 218], [170, -60, 178]],
];
/** El borde de la meseta: cae a pique hacia afuera (m bajo el llano de arriba, y a cuántos m del borde). */
const FLAT_CLIFF: Record<number, { drop: number; off: number }> = { 12: { drop: 85, off: 26 } };

export const REST_HALF = 8; // m de rellano a cada lado del punto

// ---------------------------------------------------------------------------
// Armado del camino

export interface RoutePiece {
  kind: 'leg' | 'landing' | 'branch';
  sector: number;
  xs: number[];
  zs: number[];
  hs: number[];
  halfWidth: number;
  style?: 'open' | 'brink';
  /** Rellano de descanso (con nombre) o giro (sin). */
  rest?: string;
  alt?: boolean;
}

function lerpKeys(keys: [number, number][], s: number): number {
  if (s <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++)
    if (s <= keys[i][0]) {
      const [s0, h0] = keys[i - 1], [s1, h1] = keys[i];
      return s1 > s0 ? h0 + ((h1 - h0) * (s - s0)) / (s1 - s0) : h1;
    }
  return keys[keys.length - 1][1];
}

/** Puntos cada `ds` m sobre la poligonal (con los extremos). */
function densify(pts: number[][], ds: number): number[][] {
  const out: number[][] = [pts[0]];
  for (let k = 1; k < pts.length; k++) {
    const a = pts[k - 1], b = pts[k];
    const m = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / ds));
    for (let i = 1; i <= m; i++) out.push(a.map((v, j) => v + ((b[j] ?? v) - v) * (i / m)));
  }
  return out;
}

export function buildRoute(start: { x: number; z: number; h: number }, ds: number): RoutePiece[] {
  const nodes = [n(start.x, start.z, start.h, 4), ...NODES];
  // Poligonal densa, recordando dónde cae cada punto de paso.
  const X: number[] = [], Z: number[] = [], SEC: number[] = [], AT: number[] = [];
  for (let k = 0; k < nodes.length; k++) {
    if (k === 0) {
      X.push(nodes[0].x); Z.push(nodes[0].z); SEC.push(4); AT.push(0);
      continue;
    }
    const a = nodes[k - 1], b = nodes[k];
    const m = Math.max(1, Math.round(Math.hypot(b.x - a.x, b.z - a.z) / ds));
    for (let i = 1; i <= m; i++) {
      X.push(a.x + ((b.x - a.x) * i) / m);
      Z.push(a.z + ((b.z - a.z) * i) / m);
      SEC.push(b.sector);
      AT.push(i === m ? k : -1);
    }
  }
  // Suavizado: las curvas no son quiebres. Los giros del zigzag, sí.
  const pin = new Uint8Array(X.length);
  AT.forEach((k, i) => {
    // Los giros (y el punto donde terminan) quedan en ángulo: el tramo plano que los une, recto.
    if (k >= 0 && (nodes[k].turn || nodes[k - 1]?.turn)) for (let j = Math.max(0, i - 2); j <= Math.min(X.length - 1, i + 2); j++) pin[j] = 1;
  });
  // El puente y la escalera, tal cual.
  AT.forEach((k, i) => {
    if (k < 0 || !nodes[k].pin) return;
    for (let j = AT.lastIndexOf(k - 1, i); j <= i; j++) pin[j] = 1;
  });
  pin[0] = pin[1] = pin[X.length - 1] = 1;
  for (let it = 0; it < 4; it++) {
    const x0 = X.slice(), z0 = Z.slice();
    for (let i = 2; i < X.length - 2; i++) {
      if (pin[i]) continue;
      X[i] = (x0[i - 2] + x0[i - 1] + x0[i] + x0[i + 1] + x0[i + 2]) / 5;
      Z[i] = (z0[i - 2] + z0[i - 1] + z0[i] + z0[i + 1] + z0[i + 2]) / 5;
    }
  }
  const S = [0];
  for (let i = 1; i < X.length; i++) S.push(S[i - 1] + Math.hypot(X[i] - X[i - 1], Z[i] - Z[i - 1]));
  // Alturas: rectas entre los puntos de paso; planas en rellanos y giros.
  const keys: [number, number][] = [];
  const wins: { s0: number; s1: number; node: Node }[] = [];
  AT.forEach((k, i) => {
    if (k < 0) return;
    const nd = nodes[k], s = S[i];
    if (nd.turn) {
      // El giro en U: plano desde acá hasta el punto que sigue.
      const j = AT.indexOf(k + 1);
      keys.push([s, nd.h]);
      wins.push({ s0: s, s1: S[j], node: nd });
    } else if (nd.rest) {
      // Al pie de la escalera, el rellano termina en el primer escalón.
      const after = nodes[k + 1]?.pin ? 0 : REST_HALF;
      keys.push([s - REST_HALF, nd.h], [s + after, nd.h]);
      wins.push({ s0: s - REST_HALF, s1: s + after, node: nd });
    } else keys.push([s, nd.h]);
  });
  keys.sort((a, b) => a[0] - b[0]);
  const H = S.map((s) => lerpKeys(keys, s));
  // Sobre el puente, la altura del tablero.
  for (let i = 0; i < X.length; i++) {
    const dk = SEC[i] === 7 ? bridgeDeck(X[i], Z[i]) : SEC[i] === 11 ? stairDeck(X[i], Z[i]) : null;
    if (dk !== null) H[i] = dk;
  }
  // Cortar en piezas.
  const winAt = (s: number) => wins.findIndex((w) => s >= w.s0 - 1e-6 && s <= w.s1 + 1e-6);
  const pieces: RoutePiece[] = [];
  let cur: RoutePiece | null = null, curWin = -2;
  for (let i = 0; i < X.length; i++) {
    const w = winAt(S[i]);
    if (!cur || w !== curWin) {
      const sec = SEC[Math.min(X.length - 1, i + 1)];
      const spec = SECTORS[sec];
      const prev: RoutePiece | null = cur;
      cur = w >= 0
        ? { kind: 'landing', sector: sec, xs: [], zs: [], hs: [], halfWidth: Math.max(wins[w].node.rest ? 6.5 : 4.5, spec.hw), rest: wins[w].node.rest ?? '' }
        : { kind: 'leg', sector: sec, xs: [], zs: [], hs: [], halfWidth: spec.hw, style: spec.style };
      // El punto donde se juntan va en las dos.
      if (prev && prev.xs.length) {
        cur.xs.push(prev.xs[prev.xs.length - 1]);
        cur.zs.push(prev.zs[prev.zs.length - 1]);
        cur.hs.push(prev.hs[prev.hs.length - 1]);
      }
      pieces.push(cur);
      curWin = w;
    }
    cur.xs.push(X[i]);
    cur.zs.push(Z[i]);
    cur.hs.push(H[i]);
  }
  const main = pieces.filter((p) => p.xs.length >= 2);

  // Altura del camino principal más cercano (para los otros caminos).
  const near = (x: number, z: number) => {
    let bd = Infinity, bh = 0;
    for (let i = 0; i < X.length; i++) {
      const d = (X[i] - x) ** 2 + (Z[i] - z) ** 2;
      if (d < bd) { bd = d; bh = H[i]; }
    }
    return bh;
  };
  for (const a of ALTS) {
    const pts = a.pts.map((p) => [p[0], p[1], p[2] ?? NaN]);
    // Sin altura dada: la del camino en los extremos, repartida por el largo.
    const h0 = Number.isNaN(pts[0][2]) ? near(pts[0][0], pts[0][1]) : pts[0][2];
    const last = pts[pts.length - 1];
    const h1 = Number.isNaN(last[2]) ? near(last[0], last[1]) : last[2];
    const d = densify(pts, ds);
    let tot = 0;
    for (let i = 1; i < d.length; i++) tot += Math.hypot(d[i][0] - d[i - 1][0], d[i][1] - d[i - 1][1]);
    let acc = 0;
    const p: RoutePiece = { kind: 'leg', sector: a.sector, xs: [], zs: [], hs: [], halfWidth: SECTORS[a.sector].hw * 0.6, alt: true };
    d.forEach((q, i) => {
      if (i) acc += Math.hypot(q[0] - d[i - 1][0], q[1] - d[i - 1][1]);
      p.xs.push(q[0]);
      p.zs.push(q[1]);
      p.hs.push(Number.isNaN(q[2]) ? h0 + ((h1 - h0) * acc) / tot : q[2]);
    });
    main.push(p);
  }
  {
    const h = near(BRANCH.from[0], BRANCH.from[1]);
    const d = densify([BRANCH.from, BRANCH.to], ds);
    main.push({ kind: 'branch', sector: BRANCH.sector, xs: d.map((q) => q[0]), zs: d.map((q) => q[1]), hs: d.map((_, i) => h + (i / (d.length - 1)) * 1.2), halfWidth: 3 });
  }
  return main;
}

// ---------------------------------------------------------------------------
// El terreno: la membrana

const EXT = 600;
const LEVELS = [16, 8, 4];
const ITERS = [500, 140, 70];

/** Prioridad de cada altura fija: el camino manda sobre sus costados, que mandan sobre el resto. */
const PRIO = { edge: 0.5, far: 1, near: 2, keep: 2.5, route: 3 };

export interface Massif {
  /** Altura del macizo sin tallar (sin el ruido). */
  base(x: number, z: number): number;
  /** Distancia (m) al camino nuevo, aproximada. */
  routeDist(x: number, z: number): number;
  /** 1 donde manda lo de antes (la base, el oasis), 0 lejos. */
  keep(x: number, z: number): number;
  ms: number;
}

function inPoly(x: number, z: number, poly: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i], [xj, zj] = poly[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

export function solveMassif(
  pieces: RoutePiece[],
  opts: { summit: { x: number; z: number; h: number; r: number }; keepAt: (x: number, z: number) => boolean; keepHeight: (x: number, z: number) => number; plain: (x: number, z: number) => number },
): Massif {
  const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
  // Las alturas fijas, como puntos (se pasan a cada grilla).
  const pts: { x: number; z: number; h: number; p: number; d: number }[] = [];
  const add = (x: number, z: number, h: number, p: number, d: number) => pts.push({ x, z, h, p, d });
  const mainPts: { x: number; z: number; h: number; sec: number }[] = [];
  for (const pc of pieces) {
    const spec = SECTORS[pc.sector];
    for (let i = 0; i < pc.xs.length; i++) {
      const x = pc.xs[i], z = pc.zs[i], h = pc.hs[i];
      add(x, z, h, PRIO.route, 0);
      if (!pc.alt && pc.kind !== 'branch') mainPts.push({ x, z, h, sec: pc.sector });
      if (pc.kind === 'branch' || pc.alt) continue;
      // Los costados: hacia la montaña (el centro) y hacia afuera.
      const a = Math.max(0, i - 1), b = Math.min(pc.xs.length - 1, i + 1);
      let tx = pc.xs[b] - pc.xs[a], tz = pc.zs[b] - pc.zs[a];
      const tl = Math.hypot(tx, tz) || 1;
      tx /= tl;
      tz /= tl;
      let nx = opts.summit.x - x, nz = opts.summit.z - z;
      const al = nx * tx + nz * tz;
      nx -= tx * al;
      nz -= tz * al;
      const nl = Math.hypot(nx, nz) || 1;
      nx /= nl;
      nz /= nl;
      const hw = pc.halfWidth;
      for (const [side, prof] of [[1, spec.in], [-1, spec.out]] as const) {
        if (!prof) continue;
        add(x + nx * side * (hw + 4), z + nz * side * (hw + 4), h + prof[0], PRIO.near, hw + 4);
        add(x + nx * side * (hw + 20), z + nz * side * (hw + 20), h + prof[1], PRIO.far, hw + 20);
      }
    }
  }
  // El sin salida termina contra una pared (ahí la cueva).
  {
    const br = pieces.find((p) => p.kind === 'branch');
    if (br) {
      const k = br.xs.length - 1;
      const dx = br.xs[k] - br.xs[k - 1], dz = br.zs[k] - br.zs[k - 1], l = Math.hypot(dx, dz) || 1;
      for (const [f, up] of [[8, 14], [20, 30]])
        for (const u of [-6, 0, 6])
          add(br.xs[k] + (dx / l) * f - (dz / l) * u, br.zs[k] + (dz / l) * f + (dx / l) * u, br.hs[k] + up, PRIO.near, f);
    }
  }
  // El borde a pique de los llanos de arriba.
  for (const f of FLATS) {
    const c = FLAT_CLIFF[f.sector];
    if (!c) continue;
    const cx = f.poly.reduce((a, p) => a + p[0], 0) / f.poly.length, cz = f.poly.reduce((a, p) => a + p[1], 0) / f.poly.length;
    const ring = [...f.poly, f.poly[0]].map(([x, z]) => {
      const l = Math.hypot(x - cx, z - cz) || 1;
      return [x + ((x - cx) / l) * c.off, z + ((z - cz) / l) * c.off];
    });
    for (const q of densify(ring, 4)) {
      // Del lado del camino no: ahí se llega.
      let dmin = Infinity, hh = 0;
      for (const m of mainPts) {
        const d = (m.x - q[0]) ** 2 + (m.z - q[1]) ** 2;
        if (d < dmin) { dmin = d; hh = m.h; }
      }
      if (dmin < 40 * 40) continue;
      add(q[0], q[1], hh - c.drop, PRIO.far, c.off);
    }
  }
  for (const v of VALLEYS) for (const q of densify(v, 4)) add(q[0], q[1], q[2], PRIO.far, 0);
  const nearMain = (x: number, z: number, sec: number) => {
    let bd = Infinity, bh = 0;
    for (const q of mainPts) {
      if (q.sec !== sec) continue;
      const d = (q.x - x) ** 2 + (q.z - z) ** 2;
      if (d < bd) { bd = d; bh = q.h; }
    }
    return bh;
  };

  let field: Float32Array | null = null;
  let prevN = 0, prevC = 0;
  let fixedFinal: Int8Array | null = null;
  let cellFinal = 0, nFinal = 0;
  for (let L = 0; L < LEVELS.length; L++) {
    const c = LEVELS[L];
    const N = Math.round((2 * EXT) / c) + 1;
    const val = new Float32Array(N * N);
    const pr = new Float32Array(N * N).fill(-1);
    const dd = new Float32Array(N * N).fill(1e9);
    const put = (ix: number, iz: number, h: number, p: number, d: number) => {
      if (ix < 0 || iz < 0 || ix >= N || iz >= N) return;
      const i = iz * N + ix;
      if (p > pr[i] || (p === pr[i] && d < dd[i])) { pr[i] = p; dd[i] = d; val[i] = h; }
    };
    const idx = (v: number) => Math.round((v + EXT) / c);
    for (const q of pts) put(idx(q.x), idx(q.z), q.h, q.p, q.d);
    // Llanos, la cima, lo de antes y el borde del mundo.
    for (let iz = 0; iz < N; iz++)
      for (let ix = 0; ix < N; ix++) {
        const x = -EXT + ix * c, z = -EXT + iz * c;
        const r = Math.hypot(x - opts.summit.x, z - opts.summit.z);
        if (r < opts.summit.r + 2) put(ix, iz, opts.summit.h + 3, PRIO.route + 1, 0);
        for (const f of FLATS) if (inPoly(x, z, f.poly)) put(ix, iz, nearMain(x, z, f.sector) - 0.4, PRIO.near, 0);
        for (const t of TOWERS) {
          const d = Math.hypot(x - t.x, z - t.z);
          if (d < t.r) put(ix, iz, t.h + (1 - d / t.r) * 3, PRIO.far, d);
        }
        if (opts.keepAt(x, z)) put(ix, iz, opts.keepHeight(x, z), PRIO.keep, 0);
        // El borde: el llano de afuera (más allá, lo pone mountain.ts).
        const rr = Math.hypot(x, z);
        if (rr > 470) put(ix, iz, rr < 470 + 2 * c ? opts.plain(x, z) : 0, PRIO.edge, 0);
      }
    // Arranque: lo de la grilla anterior (o el promedio).
    const u = new Float32Array(N * N);
    if (field) {
      for (let iz = 0; iz < N; iz++)
        for (let ix = 0; ix < N; ix++) {
          const fx = (ix * c) / prevC, fz = (iz * c) / prevC;
          const jx = Math.min(prevN - 2, Math.floor(fx)), jz = Math.min(prevN - 2, Math.floor(fz));
          const ax = fx - jx, az = fz - jz, j = jz * prevN + jx;
          u[iz * N + ix] = (field[j] * (1 - ax) + field[j + 1] * ax) * (1 - az) + (field[j + prevN] * (1 - ax) + field[j + prevN + 1] * ax) * az;
        }
    } else u.fill(120);
    for (let i = 0; i < N * N; i++) if (pr[i] >= 0) u[i] = val[i];
    // Gauss-Seidel con sobrerrelajación.
    const w = 1.85;
    let nf = 0;
    const free = new Int32Array(N * N);
    for (let iz = 1; iz < N - 1; iz++) for (let ix = 1; ix < N - 1; ix++) if (pr[iz * N + ix] < 0) free[nf++] = iz * N + ix;
    for (let it = 0; it < ITERS[L]; it++)
      for (let k = 0; k < nf; k++) {
        const i = free[k];
        u[i] += w * ((u[i - 1] + u[i + 1] + u[i - N] + u[i + N]) * 0.25 - u[i]);
      }
    field = u;
    prevN = N;
    prevC = c;
    if (L === LEVELS.length - 1) {
      fixedFinal = new Int8Array(N * N);
      for (let i = 0; i < N * N; i++) fixedFinal[i] = pr[i] >= PRIO.route ? 1 : pr[i] === PRIO.keep ? 2 : 0;
      cellFinal = c;
      nFinal = N;
    }
  }
  const F = field!, C = cellFinal, NN = nFinal;
  // Distancias (chaflán) al camino y a lo de antes.
  const chamfer = (seed: (i: number) => boolean) => {
    const d = new Float32Array(NN * NN).fill(1e9);
    for (let i = 0; i < NN * NN; i++) if (seed(i)) d[i] = 0;
    const D1 = C, D2 = C * Math.SQRT2;
    for (const fwd of [true, false]) {
      const s = fwd ? 1 : -1;
      for (let iz = fwd ? 0 : NN - 1; fwd ? iz < NN : iz >= 0; iz += s)
        for (let ix = fwd ? 0 : NN - 1; fwd ? ix < NN : ix >= 0; ix += s) {
          const i = iz * NN + ix;
          let v = d[i];
          const jz = iz - s;
          if (ix - s >= 0 && ix - s < NN) v = Math.min(v, d[i - s] + D1);
          if (jz >= 0 && jz < NN) {
            v = Math.min(v, d[jz * NN + ix] + D1);
            if (ix - s >= 0 && ix - s < NN) v = Math.min(v, d[jz * NN + ix - s] + D2);
            if (ix + s >= 0 && ix + s < NN) v = Math.min(v, d[jz * NN + ix + s] + D2);
          }
          d[i] = v;
        }
    }
    return d;
  };
  const RD = chamfer((i) => fixedFinal![i] === 1);
  const KD = chamfer((i) => fixedFinal![i] === 2);
  const samp = (arr: Float32Array, x: number, z: number) => {
    const fx = Math.min(NN - 1.001, Math.max(0, (x + EXT) / C)), fz = Math.min(NN - 1.001, Math.max(0, (z + EXT) / C));
    const ix = Math.floor(fx), iz = Math.floor(fz), ax = fx - ix, az = fz - iz, i = iz * NN + ix;
    return (arr[i] * (1 - ax) + arr[i + 1] * ax) * (1 - az) + (arr[i + NN] * (1 - ax) + arr[i + NN + 1] * ax) * az;
  };
  // La altura, con un B-spline cúbico: en bilineal, el borde de una pared
  // (la meseta) dibujaba los quiebres de cada celda de 4 m, y contra el cielo
  // o el mar de nubes salía en escalones. Éste no se pasa de largo (nada de
  // rebotes al pie de una pared) y apenas redondea el canto.
  const bs = (t: number, w: number[]) => {
    const t2 = t * t, t3 = t2 * t;
    w[0] = (1 - 3 * t + 3 * t2 - t3) / 6;
    w[1] = (4 - 6 * t2 + 3 * t3) / 6;
    w[2] = (1 + 3 * t + 3 * t2 - 3 * t3) / 6;
    w[3] = t3 / 6;
  };
  const wx = [0, 0, 0, 0], wz = [0, 0, 0, 0];
  const smooth = (arr: Float32Array, x: number, z: number) => {
    const fx = Math.min(NN - 2.001, Math.max(1, (x + EXT) / C)), fz = Math.min(NN - 2.001, Math.max(1, (z + EXT) / C));
    const ix = Math.floor(fx), iz = Math.floor(fz);
    bs(fx - ix, wx);
    bs(fz - iz, wz);
    let h = 0;
    for (let j = 0; j < 4; j++) {
      const r = (iz - 1 + j) * NN + ix - 1;
      h += wz[j] * (arr[r] * wx[0] + arr[r + 1] * wx[1] + arr[r + 2] * wx[2] + arr[r + 3] * wx[3]);
    }
    return h;
  };
  const ms = typeof performance !== 'undefined' ? performance.now() - t0 : 0;
  return {
    base: (x, z) => smooth(F, x, z),
    routeDist: (x, z) => samp(RD, x, z),
    keep: (x, z) => 1 - smoothstep(20, 55, samp(KD, x, z)),
    ms,
  };
}

/** La roca encima de la membrana: lomos y canaletas, más fuertes lejos del camino. */
export function massifNoise(x: number, z: number, dRoute: number): number {
  const amp = 1.2 + 18 * smoothstep(10, 90, dRoute) * (1 - smoothstep(380, 470, Math.hypot(x, z)));
  const r = Math.hypot(x, z) || 1;
  const cx = x / r, cz = z / r;
  return (fbm(x / 130 + 3, z / 130 - 7, 4) - 0.5) * 2 * amp + (fbm(cx * 6 + r / 300 + 40, cz * 6 - r / 300, 3) - 0.5) * 1.6 * amp;
}

// ---------------------------------------------------------------------------
// Las agujas y los pilares: columnas de roca del mismo terreno (como las
// torres sueltas de la base), de costados casi a pique, con las bandas de
// las capas y la cabeza redonda. En las agujas, un bosque a los dos lados del
// camino; en la hondonada, pilares más bajos sembrados en el fondo.

interface Pillar {
  x: number;
  z: number;
  /** Radio del pie (m) y alto (m). */
  r: number;
  h: number;
  seed: number;
}
const PILLARS: Pillar[] = [];
const PILLAR_GRID = new Map<number, number[]>();
const pgk = (bx: number, bz: number) => (bx + 100) * 1000 + bz + 100;

/** Dónde van: zonas (x, z, radio), cuántas, y de qué tamaño. */
const PILLAR_FIELDS: { x: number; z: number; rad: number; n: number; r: [number, number]; h: [number, number] }[] = [
  { x: 175, z: 222, rad: 42, n: 34, r: [2, 4.5], h: [14, 42] },
  { x: 214, z: 172, rad: 38, n: 30, r: [2, 4.5], h: [14, 46] },
  { x: 158, z: -150, rad: 30, n: 22, r: [1.6, 2.8], h: [5, 15] },
];

export function placePillars(pieces: RoutePiece[]): void {
  PILLARS.length = 0;
  PILLAR_GRID.clear();
  let seed = 4417;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const segs: { ax: number; az: number; bx: number; bz: number; hw: number }[] = [];
  for (const p of pieces)
    for (let i = 0; i + 1 < p.xs.length; i++) segs.push({ ax: p.xs[i], az: p.zs[i], bx: p.xs[i + 1], bz: p.zs[i + 1], hw: p.halfWidth });
  let near = segs;
  const clearOf = (x: number, z: number, r: number) => {
    for (const s of near) {
      const vx = s.bx - s.ax, vz = s.bz - s.az, l2 = vx * vx + vz * vz || 1;
      const t = Math.max(0, Math.min(1, ((x - s.ax) * vx + (z - s.az) * vz) / l2));
      if (Math.hypot(x - s.ax - vx * t, z - s.az - vz * t) < s.hw + r + 3) return false;
    }
    for (const q of PILLARS) if (Math.hypot(q.x - x, q.z - z) < q.r + r + 1.2) return false;
    return true;
  };
  for (const f of PILLAR_FIELDS) {
    // Sólo los tramos que pasan cerca del campo.
    const reach = f.rad + 30;
    near = segs.filter((s) => Math.hypot(s.ax - f.x, s.az - f.z) < reach || Math.hypot(s.bx - f.x, s.bz - f.z) < reach);
    for (let k = 0, tries = 0; k < f.n && tries < f.n * 40; tries++) {
      // Más juntas hacia el medio del campo.
      const a = rnd() * Math.PI * 2, d = f.rad * Math.sqrt(rnd()) ** 1.3;
      const x = f.x + Math.cos(a) * d, z = f.z + Math.sin(a) * d;
      const r = f.r[0] + (f.r[1] - f.r[0]) * rnd() ** 1.5;
      if (!clearOf(x, z, r)) continue;
      // Las finas, más altas.
      const h = f.h[0] + (f.h[1] - f.h[0]) * (0.35 * rnd() + 0.65 * (1 - (r - f.r[0]) / (f.r[1] - f.r[0] || 1)) * rnd());
      PILLARS.push({ x, z, r, h, seed: rnd() * 1000 });
      k++;
    }
  }
  placeMonoliths(segs, rnd);
  PILLARS.forEach((p, i) => {
    for (let bx = Math.floor((p.x - p.r * 1.3) / 16); bx <= Math.floor((p.x + p.r * 1.3) / 16); bx++)
      for (let bz = Math.floor((p.z - p.r * 1.3) / 16); bz <= Math.floor((p.z + p.r * 1.3) / 16); bz++) {
        let a = PILLAR_GRID.get(pgk(bx, bz));
        if (!a) PILLAR_GRID.set(pgk(bx, bz), (a = []));
        a.push(i);
      }
  });
}

const NONE: number[] = [];
/** Cuánto sube el terreno en (x, z) por una aguja o un pilar (0 fuera). */
export function pillarAt(x: number, z: number): number {
  const list = PILLAR_GRID.get(pgk(Math.floor(x / 16), Math.floor(z / 16))) ?? NONE;
  let best = 0;
  for (const i of list) {
    const p = PILLARS[i];
    const dx = x - p.x, dz = z - p.z;
    const d = Math.hypot(dx, dz);
    if (d > p.r * 1.3) continue;
    // El borde, irregular: la piedra no es un cilindro.
    const ang = Math.atan2(dz, dx);
    const R = p.r * (1 + 0.14 * Math.sin(ang * 3 + p.seed) + 0.08 * Math.sin(ang * 7 - p.seed * 2));
    const t = d / R;
    if (t >= 1.15) continue;
    // Costado casi a pique y la cabeza redonda; abajo, un pie de cascotes.
    let h = p.h * Math.pow(Math.max(0, 1 - Math.pow(Math.min(1, t), 7)), 0.3);
    if (t > 0.85) h = Math.max(h * (t < 1 ? 1 : 0), 1.4 * (1 - smoothstep(0.85, 1.15, t)));
    // Las capas: escalones de ~2.6 m donde la piedra se retira un poco.
    const band = h / 2.6;
    h -= Math.max(0, Math.sin(band * Math.PI * 2 + p.seed) - 0.6) * 0.8 * smoothstep(0.55, 0.95, t);
    if (h > best) best = h;
  }
  return Math.max(best, monolithAt(x, z));
}

/** ¿Hay una aguja o un pilar acá (con margen)? */
export function pillarNear(x: number, z: number, pad: number): boolean {
  for (const i of PILLAR_GRID.get(pgk(Math.floor(x / 16), Math.floor(z / 16))) ?? NONE) {
    const p = PILLARS[i];
    if (Math.hypot(x - p.x, z - p.z) < p.r * 1.2 + pad) return true;
  }
  for (const m of MONOLITHS) if (Math.hypot(x - m.x, z - m.z) < Math.hypot(m.w, m.d) + pad) return true;
  return false;
}

// ---------------------------------------------------------------------------
// Los planos: monolitos. Pocos bloques grandes de caras planas, parados
// sueltos en el llano de arriba, como las lajas y los bloques de las fotos de
// los planos: uno alto y fino, otros anchos, dos lajas juntas, alguno
// inclinado. Caras casi a pique, aristas apenas gastadas.

interface Monolith {
  x: number;
  z: number;
  /** Semiancho, semiespesor, alto (m), giro y cuánto se inclina el techo. */
  w: number;
  d: number;
  h: number;
  rot: number;
  tilt: number;
}
const MONOLITHS: Monolith[] = [];
/** Las formas: [semiancho, semiespesor, alto] (m). */
const MONO_SHAPES: [number, number, number][] = [
  [2.2, 1.6, 26],
  [6, 2.4, 14],
  [3.2, 1.1, 17],
  [3.0, 1.0, 15],
  [4.5, 4.5, 11],
  [2.6, 1.8, 21],
];

function placeMonoliths(segs: { ax: number; az: number; bx: number; bz: number; hw: number }[], rnd: () => number): void {
  MONOLITHS.length = 0;
  const poly = FLATS.find((f) => f.sector === 15)!.poly;
  const near = segs.filter((s) => inPoly(s.ax, s.az, poly) || Math.hypot(s.ax + 45, s.az - 42) < 70);
  const clear = (x: number, z: number, r: number) => {
    for (const s of near) {
      const vx = s.bx - s.ax, vz = s.bz - s.az, l2 = vx * vx + vz * vz || 1;
      const t = Math.max(0, Math.min(1, ((x - s.ax) * vx + (z - s.az) * vz) / l2));
      if (Math.hypot(x - s.ax - vx * t, z - s.az - vz * t) < s.hw + r + 4) return false;
    }
    return !MONOLITHS.some((m) => Math.hypot(m.x - x, m.z - z) < Math.hypot(m.w, m.d) + r + 5);
  };
  for (const [w, d, h] of MONO_SHAPES)
    for (let tries = 0; tries < 200; tries++) {
      const x = -88 + 84 * rnd(), z = 8 + 72 * rnd();
      const r = Math.hypot(w, d);
      if (!inPoly(x, z, poly) || !clear(x, z, r)) continue;
      MONOLITHS.push({ x, z, w, d, h: h * (0.9 + 0.2 * rnd()), rot: rnd() * Math.PI, tilt: (rnd() - 0.5) * 0.12 });
      // Las dos lajas juntas: la segunda, al lado de la primera.
      if (w === 3.2) {
        const m = MONOLITHS[MONOLITHS.length - 1];
        const ox = Math.cos(m.rot) * (w * 2 + 1.6), oz = Math.sin(m.rot) * (w * 2 + 1.6);
        MONOLITHS.push({ x: x + ox, z: z + oz, w: 3.0, d: 1.0, h: 15, rot: m.rot + 0.12, tilt: -m.tilt });
      }
      break;
    }
}

function monolithAt(x: number, z: number): number {
  let best = 0;
  for (const m of MONOLITHS) {
    const dx = x - m.x, dz = z - m.z;
    if (Math.abs(dx) > m.w + m.d + 2 || Math.abs(dz) > m.w + m.d + 2) continue;
    const c = Math.cos(m.rot), sn = Math.sin(m.rot);
    const u = (dx * c + dz * sn) / m.w, v = (-dx * sn + dz * c) / m.d;
    // Un rectángulo de aristas apenas redondeadas.
    const q = Math.pow(Math.pow(Math.abs(u), 10) + Math.pow(Math.abs(v), 10), 0.1);
    if (q > 1.25) continue;
    const top = m.h * (1 + m.tilt * u);
    // Las caras, casi a pique; al pie, un poco de arena y cascotes.
    const h = q <= 1 ? top * (1 - 0.06 * Math.pow(q, 12)) : 1.2 * (1 - smoothstep(1, 1.25, q));
    if (h > best) best = h;
  }
  return best;
}

// ---------------------------------------------------------------------------
// El pueblo: casas talladas en la pared de la calle que sube desde el oasis
// (los modelos de propPlaces.ts). Cada una en su nicho: el terreno se corta
// a la altura de la calle, a la medida de la casa (mountain.ts), así la
// fachada queda al ras de la roca y lo de atrás, adentro.

/** Desde dónde (m del centro de la calle) empieza el nicho: el borde de la calle. */
export const STREET_EDGE = 4.2;

export const PUEBLO_HOUSES: {
  key: 'massing11' | 'massing16' | 'massing22' | 'massing26';
  /** Dónde: m de la ruta, y de qué lado (+1 hacia la montaña, −1 hacia afuera). */
  s: number;
  side: 1 | -1;
  /** Alto (m); ancho y fondo, como fracción del alto (las medidas del modelo). */
  size: number;
  w: number;
  d: number;
}[] = [
  { key: 'massing11', s: 404, side: 1, size: 22, w: 0.82, d: 0.53 },
  { key: 'massing26', s: 421, side: -1, size: 17, w: 0.66, d: 0.45 },
  { key: 'massing16', s: 440, side: 1, size: 22, w: 0.7, d: 0.62 },
  { key: 'massing11', s: 458, side: -1, size: 17, w: 0.82, d: 0.53 },
  { key: 'massing26', s: 474, side: 1, size: 20, w: 0.66, d: 0.45 },
  { key: 'massing22', s: 507, side: 1, size: 13, w: 0.82, d: 0.58 },
];
