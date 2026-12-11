// La base (parte I de la subida): el llano, el pie del muro y la ranura.
//
// Delante de la montaña se levanta un macizo de arenisca de más de cien
// metros, a pique, sin falda: sale del llano de golpe. Al pie, lo que se le
// fue cayendo: bloques del tamaño de una casa y un talud de cascotes. Una
// grieta lo parte en diagonal (la ranura): adentro el cielo es una línea, en
// el medio se abre una sala, y del otro lado se sale a la ladera.
//
// Todo esto se calcula acá con fórmulas, no en la grilla de 2 m de
// mountain.ts: las paredes a pique y una grieta de pocos metros, en la
// grilla, saldrían en escalones. mountain.ts arma el camino de esta parte con
// buildBase() y le pide la altura con baseHeight().

import { fbm, hash2, smoothstep, valueNoise } from './terrain.ts';

// ---------------------------------------------------------------------------
// Utilidades

/** Lo que ocupa la base: fuera de esta caja, baseHeight no toca nada. */
export const BASE_BOX = { x0: -215, x1: 215, z0: 345, z1: 600 };

export function inBase(x: number, z: number): boolean {
  return x > BASE_BOX.x0 && x < BASE_BOX.x1 && z > BASE_BOX.z0 && z < BASE_BOX.z1;
}

/** La arenisca en capas (sRGB): rosa, ocre, crema, rojo oscuro, gris violáceo (Petra). */
export const STRATA_PAL = [
  [0.74, 0.5, 0.4],
  [0.8, 0.6, 0.38],
  [0.87, 0.77, 0.6],
  [0.6, 0.36, 0.27],
  [0.78, 0.55, 0.44],
  [0.58, 0.5, 0.48],
  [0.83, 0.66, 0.47],
];
/** Su promedio (lineal): el color de los vértices donde la capa la pone el shader. */
export const STRATA_AVG = [0, 1, 2].map((j) => STRATA_PAL.reduce((a, c) => a + c[j] ** 2.2, 0) / STRATA_PAL.length) as [number, number, number];

// ---------------------------------------------------------------------------
// El llano

/**
 * El llano: arena casi plana, con ondas largas y bajas. Sube apenas hacia el
 * muro (3 m en cien): la hora avanza con la altura, y el sol tiene que salir
 * mientras se cruza el llano.
 */
function llanoRaw(x: number, z: number): number {
  const rise = 3.2 * (1 - smoothstep(0, 120, z - frontRaw(x)));
  const g = 0.3 + rise + (fbm(x / 85 + 11, z / 85 - 4, 3) - 0.5) * 1.6 + (valueNoise(x / 19 + 3, z / 19 - 8) - 0.5) * 0.35 + dunes(x, z) + fanAt(x, z);
  const m = massifAt(x, z);
  return m > g ? smax(g, m, 4) : g;
}

/**
 * Los macizos del fondo: lo que queda de la misma meseta, que el desierto
 * fue comiendo. Pocos y grandes, detrás y a los costados de la partida (a
 * 100-200 m: la bruma los aclara). Paredes casi a pique con canaletas, la
 * cima redondeada (nunca en punta), un escalón de derrumbe al pie y la arena
 * subida contra ellos. Sin nada raro: es geografía, no una colección.
 * x, z, radio, alto, giro, estiramiento.
 */
const MASSIFS: [number, number, number, number, number, number][] = [
  [-12, 562, 26, 44, 0.4, 1.5],
  [104, 568, 20, 34, -0.3, 1.3],
  [-138, 530, 30, 58, 1.1, 1.25],
  [172, 515, 22, 40, 0.2, 1.6],
];

function massifAt(x: number, z: number): number {
  let best = -Infinity;
  for (const [mx, mz, R, H, yaw, st] of MASSIFS) {
    const reach = R * st * 2.3;
    if (Math.abs(x - mx) > reach || Math.abs(z - mz) > reach) continue;
    const dx = x - mx, dz = z - mz;
    const c = Math.cos(yaw), sn = Math.sin(yaw);
    const u = (dx * c + dz * sn) / st, v = -dx * sn + dz * c;
    const d = Math.hypot(u, v);
    const ang = Math.atan2(v, u);
    // La planta: bahías y espolones, y canaletas verticales en la pared.
    const rr = R * (0.88 + 0.24 * fbm(Math.cos(ang) * 1.6 + mx * 0.01, Math.sin(ang) * 1.6 + mz * 0.01, 3) + 0.025 * Math.sin(ang * Math.round(R * 0.9) + 3 * valueNoise(ang * 3, mx)));
    const s = d / rr;
    if (s > 2.3) continue;
    // Arriba: casi plana, redondeada hacia el borde.
    const top = H * (1 - 0.1 * s * s) + (fbm(x / 14 + mx, z / 14 - mz, 2) - 0.5) * H * 0.1;
    const cliff = 1 - smoothstep(0.9, 1.0, s);
    // El escalón de derrumbe y la arena contra el pie.
    const bench = H * 0.26 * (1 - smoothstep(1.0, 1.35, s)) * (0.7 + 0.6 * valueNoise(ang * 4 + mx, 2));
    const apron = H * 0.12 * (1 - smoothstep(1.2, 2.2, s));
    best = Math.max(best, Math.max(top * cliff, bench, apron));
  }
  return best;
}

/** Cuánto es pared de macizo (0..1): para los estratos. */
function massifRock(x: number, z: number): number {
  let w = 0;
  for (const [mx, mz, R, , , st] of MASSIFS) {
    const d = Math.hypot(x - mx, z - mz);
    if (d < R * st * 1.6) w = Math.max(w, 1 - smoothstep(R * 0.9, R * st * 1.5, d));
  }
  return w;
}

/**
 * El abanico: la arena y los cascotes que salieron por la boca del portal
 * se abren en un cono bajo contra el muro. Es el suelo el que sube; el
 * camino solo lo sigue.
 */
function fanAt(x: number, z: number): number {
  const d = Math.hypot(x - 38, (z - 447) * 0.9);
  // Ancho y bajo: la subida a la boca, playa, empieza antes del cráter
  // (~6° lo más empinado; la boca, a la misma altura que antes).
  return 6.2 * (1 - smoothstep(0, 90, d));
}

/**
 * Dunas alrededor del arranque: crestas largas, suaves de un lado y caídas
 * del otro (el viento). Ni en el camino al portal ni pegadas al muro.
 */
function dunes(x: number, z: number): number {
  const away = Math.min(segDist(x, z, 44, 500, 39, 452) - 14, z - frontRaw(x) - 18);
  const m = smoothstep(0, 30, away);
  if (m <= 0) return 0;
  const u = (x * 0.6 + z * 0.8) / 26 + (fbm(x / 60 + 7, z / 60 - 1, 2) - 0.5) * 2.2;
  const t = u - Math.floor(u);
  const prof = t < 0.72 ? smoothstep(0, 0.72, t) : 1 - smoothstep(0.72, 1, t);
  return prof * 3.8 * (0.4 + 0.8 * fbm(x / 90 + 2, z / 90 - 6, 2)) * m;
}

/** Cuánto manda el llano (0..1): delante del muro, no a los costados lejanos. */
export function llanoWeight(x: number, z: number): number {
  return smoothstep(-2, 30, z - frontZ(x)) * (1 - smoothstep(200, 214, Math.abs(x)));
}

// ---------------------------------------------------------------------------
// El muro (el macizo)

/**
 * Entrantes de la cara: bahías que se meten en el macizo (anfiteatros de
 * paredes, como los de Petra). x del centro, medio ancho, hondura.
 */
const BAYS: [number, number, number][] = [
  [-98, 24, 26],
  [-38, 13, 11],
  [118, 19, 20],
];

/** Donde está la cara que mira al llano (z), según x. */
function frontRaw(x: number): number {
  // Ondula de a poco; contrafuertes que avanzan, de canto neto; chimeneas
  // angostas y hondas; acanaladuras finas (el agua que bajó por siglos).
  const wander = (fbm(x / 70 + 3, 1.7, 3) - 0.5) * 12;
  const buttress = 7 * smoothstep(0.56, 0.64, valueNoise(x / 27 + 7, 4.2));
  const slit = 1 - Math.abs(2 * valueNoise(x / 19 + 2, 6.6) - 1);
  const chimney = -9 * slit ** 14;
  const ridge = 1 - Math.abs(2 * valueNoise(x / 6.3 + 1, 9.1) - 1);
  const groove = -1.4 * ridge ** 3 - 0.6 * (1 - Math.abs(2 * valueNoise(x / 2.4 - 5, 3.3) - 1)) ** 4;
  let bay = 0;
  for (const [c, w, d] of BAYS) {
    const u = (x - c) / w;
    if (Math.abs(u) < 1) bay -= d * (1 - u * u) ** 1.5;
  }
  // Se curva hacia adelante a los costados: el muro rodea el llano del arranque.
  const wrap = 0.0015 * (x - 40) ** 2;
  return 447 + wander + buttress + chimney + groove + bay + wrap;
}

// ---------------------------------------------------------------------------
// Tablas: lo que depende de una sola coordenada (la línea de la cara, los
// costados) o es suave (arriba del macizo, el llano) se calcula una vez. La
// malla de la base pide miles de alturas por bloque.

const TX0 = BASE_BOX.x0 - 20, TX1 = BASE_BOX.x1 + 20, TZ0 = BASE_BOX.z0 - 20, TZ1 = BASE_BOX.z1 + 20;
/** Una tabla de f(u) cada `du`, interpolada. */
// (Se arman la primera vez que se usan: la montaña del juego importa este
// archivo por sus colores y no las usa; armarlas al cargar costaba ~1 s.)
function table1(u0: number, u1: number, du: number, f: (u: number) => number): (u: number) => number {
  const n = Math.ceil((u1 - u0) / du) + 1;
  let t: Float32Array | null = null;
  return (u: number) => {
    if (!t) {
      t = new Float32Array(n);
      for (let i = 0; i < n; i++) t[i] = f(u0 + i * du);
    }
    const fu = Math.min(n - 1.001, Math.max(0, (u - u0) / du));
    const i = Math.floor(fu), k = fu - i;
    return t[i] + (t[i + 1] - t[i]) * k;
  };
}
/** Lo mismo en dos dimensiones, sobre la caja de la base. */
function table2(du: number, f: (x: number, z: number) => number): (x: number, z: number) => number {
  const nx = Math.ceil((TX1 - TX0) / du) + 1, nz = Math.ceil((TZ1 - TZ0) / du) + 1;
  let t: Float32Array | null = null;
  return (x: number, z: number) => {
    if (!t) {
      t = new Float32Array(nx * nz);
      for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) t[j * nx + i] = f(TX0 + i * du, TZ0 + j * du);
    }
    const fx = Math.min(nx - 1.001, Math.max(0, (x - TX0) / du)), fz = Math.min(nz - 1.001, Math.max(0, (z - TZ0) / du));
    const i = Math.floor(fx), j = Math.floor(fz), a = fx - i, b = fz - j;
    const k = j * nx + i;
    return (t[k] * (1 - a) + t[k + 1] * a) * (1 - b) + (t[k + nx] * (1 - a) + t[k + nx + 1] * a) * b;
  };
}
/** Donde está la cara que mira al llano (z), según x. */
export const frontZ = table1(TX0, TX1, 0.25, frontRaw);
/** El llano. */
export const llanoHeight = table2(1, llanoRaw);

// ---------------------------------------------------------------------------
// Los bloques caídos

interface Block {
  x: number;
  z: number;
  yaw: number;
  /** Medio largo y medio ancho (m). */
  a: number;
  b: number;
  /** Alto sobre el suelo (m). */
  h: number;
  /** Inclinación de la cara de arriba (m por m, a lo largo y a lo ancho). */
  ta: number;
  tb: number;
  /** Radio de las aristas. */
  r: number;
  /** En pie, donde estaba (una torre): sus capas siguen horizontales. */
  standing?: boolean;
  /** Un bolón: piedra gastada, redonda (a y b son sus radios). */
  round?: boolean;
}

export const BLOCKS: Block[] = [];
const BLOCK_GRID = new Map<number, number[]>();
const NO_BLOCKS: number[] = [];

/** Distancia con signo a un rectángulo redondeado (negativa adentro). */
function rectSd(px: number, pz: number, a: number, b: number, r: number): number {
  const qx = Math.abs(px) - (a - r), qz = Math.abs(pz) - (b - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0) - r;
}

function blockHeight(bl: Block, x: number, z: number, g: number): number {
  const dx = x - bl.x, dz = z - bl.z;
  const c = Math.cos(bl.yaw), s = Math.sin(bl.yaw);
  const la = dx * c + dz * s, lb = -dx * s + dz * c;
  if (bl.round) {
    // Medio huevo, de costados casi a pique abajo y lomo redondo arriba.
    const q = (la / bl.a) ** 2 + (lb / bl.b) ** 2;
    if (q >= 1) return -Infinity;
    const dome = (1 - q) ** 0.42;
    return g + (bl.h + la * bl.ta + lb * bl.tb) * dome + (valueNoise(x / 1.9 + bl.x, z / 1.9) - 0.5) * 0.25 * dome;
  }
  const sd = rectSd(la, lb, bl.a, bl.b, Math.min(bl.r * 2, bl.a, bl.b));
  if (sd >= 0) return -Infinity;
  const top = g + bl.h + la * bl.ta + lb * bl.tb + (valueNoise(x / 3.7 + bl.x, z / 3.7) - 0.5) * 0.8;
  // La arista: un cuarto de círculo de radio r, y el costado a pique.
  const t = Math.min(1, -sd / bl.r);
  const edge = Math.sqrt(1 - (1 - t) * (1 - t));
  return g + (top - g) * edge;
}

// ---------------------------------------------------------------------------
// El camino de esta parte

/** Un punto del camino: dónde, a qué altura, y cómo es a los costados. */
interface PathPt {
  x: number;
  z: number;
  h: number;
  /** Medio ancho del piso. */
  hw: number;
  /** Cuánto tarda en subir la pared, a la izquierda y a la derecha (m). */
  bl: number;
  br: number;
  /** Adentro de la grieta (0..1): ahí la pared hace ondas (el agua la lavó). */
  slot: number;
}

const PATH: PathPt[] = [];
/** Índice espacial: celda de 8 m → segmentos cercanos. */
const PB = 8;
const PBUCKET = new Map<number, number[]>();
const pkey = (bx: number, bz: number) => (bx + 500) * 2000 + (bz + 500);

export interface BasePiece {
  kind: 'leg' | 'landing';
  xs: number[];
  zs: number[];
  hs: number[];
  halfWidth: number;
}

export interface BaseLanding {
  name: string;
  x: number;
  z: number;
  yaw: number;
  h: number;
}

/**
 * Los puntos de control de cada pieza: x, z, altura (NaN: la del llano),
 * medio ancho, pared izquierda y derecha, grieta.
 */
type Ctl = [number, number, number, number, number, number, number];

/** Curva suave (Catmull-Rom) por los puntos, cada `ds` m. */
function spline(ctl: Ctl[], ds: number): Ctl[] {
  const dense: Ctl[] = [];
  for (let i = 0; i < ctl.length - 1; i++) {
    const p0 = ctl[Math.max(0, i - 1)], p1 = ctl[i], p2 = ctl[i + 1], p3 = ctl[Math.min(ctl.length - 1, i + 2)];
    for (let k = 0; k < 24; k++) {
      const t = k / 24, t2 = t * t, t3 = t2 * t;
      const cr = (a: number, b: number, c: number, d: number) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      const lin = (j: number) => p1[j] + (p2[j] - p1[j]) * t;
      dense.push([cr(p0[0], p1[0], p2[0], p3[0]), cr(p0[1], p1[1], p2[1], p3[1]), lin(2), lin(3), lin(4), lin(5), lin(6)]);
    }
  }
  dense.push([...ctl[ctl.length - 1]] as Ctl);
  // Por largo: un punto cada ds.
  const out: Ctl[] = [dense[0]];
  let acc = 0;
  for (let i = 1; i < dense.length; i++) {
    const a = dense[i - 1], b = dense[i];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    let from = 0;
    while (acc + (L - from) >= ds) {
      const f = (from + (ds - acc)) / L;
      out.push(a.map((v, j) => v + (b[j] - v) * f) as Ctl);
      from += ds - acc;
      acc = 0;
    }
    acc += L - from;
  }
  const last = dense[dense.length - 1];
  if (Math.hypot(out[out.length - 1][0] - last[0], out[out.length - 1][1] - last[1]) > ds * 0.3) out.push(last);
  else out[out.length - 1] = last;
  return out;
}

/** El largo de una lista de puntos. */
function lengthOf(pts: Ctl[]): number {
  let L = 0;
  for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return L;
}

/**
 * Arma el camino de la base, que termina donde empieza `end` (el primer
 * rellano de la ladera, que arma mountain.ts): las piezas, en orden, y los
 * dos rellanos (al pie del muro y en la sala de la ranura).
 */
export function buildBase(end: { x: number; z: number; h: number }, ds: number): { pieces: BasePiece[]; landings: BaseLanding[] } {
  const N = NaN;
  // La piedra cae (el meteorito) en el llano, frente a la boca del portal:
  // un corredor ancho entre paredes que se mete en el muro, subiendo un poco
  // empinado. Adentro se abre (el primer rellano), sigue hasta la sala, y de
  // ahí una grieta angosta sale a la ladera. Alturas: sobre la del arranque.
  // La altura en la boca: de ahí para adentro, todo se mide desde esta.
  const h0 = llanoHeight(38, 446) - 7.2;
  const legA: Ctl[] = [
    [44, 490, N, 6, 6, 6, 0],
    [43, 478, N, 8, 12, 12, 0],
    [41, 466, N, 9, 12, 12, 0],
    [39, 455, N, 10, 10, 10, 0],
    [38, 446, N, 11, 8, 8, 1],
  ];
  // (La subida no es del camino: es el abanico de arena del llano, fanAt.)
  for (const p of legA) p[2] = llanoHeight(p[0], p[1]);
  // Adentro del portal: un ensanche entre paredes altas (ancho: desde acá,
  // por la muesca del fondo, se ve la cima con el sol detrás).
  const land0: Ctl[] = [
    [38, 446, h0 + 7.6, 11, 6, 6, 1],
    [36, 437, h0 + 7.6, 12, 6, 6, 1],
    [33, 429, h0 + 7.6, 11, 6, 6, 1],
  ];
  // El corredor, todavía ancho, hasta la sala.
  const legB: Ctl[] = [
    [33, 429, h0 + 7.6, 9, 4, 4, 1],
    [29, 419, h0 + 8.6, 7, 3, 3, 1],
    [24, 409, h0 + 9.4, 4.5, 3, 3, 1],
  ];
  // La sala: el corredor se abre en una cámara redonda; de arriba entra el sol.
  const hs = h0 + 9.6;
  const land1: Ctl[] = [
    [24, 409, hs, 6.5, 6, 6, 1],
    [17, 404, hs, 7.5, 7, 7, 1],
    [9, 401, hs, 6.5, 6, 6, 1],
  ];
  // De la sala, por una grieta angosta, a la salida y al rellano de la ladera.
  const legC: Ctl[] = [
    [9, 401, hs, 3.0, 2.0, 2.0, 1],
    [1, 399, hs + 1.2, 2.3, 1.3, 1.4, 1],
    [-9, 394, hs + 3.0, 2.0, 1.2, 1.2, 1],
    [-21, 395, hs + 5.0, 2.2, 1.3, 1.6, 1],
    [-33, 390, hs + 7.0, 2.6, 1.6, 1.4, 1],
    [-40, 381, hs + 9.0, 3.2, 2.0, 1.8, 1],
    [-38, 372, hs + 12.0, 4.0, 3.5, 3.5, 0.4],
    [-28, 364, hs + 15.0, 4.6, 5, 5, 0],
    [end.x, end.z, end.h, 5, 5, 5, 0],
  ];
  // Sobre el llano, la altura es la del llano.

  const pieces: BasePiece[] = [];
  const landings: BaseLanding[] = [];
  PATH.length = 0;
  const add = (kind: 'leg' | 'landing', ctl: Ctl[], name?: string) => {
    const pts = spline(ctl, ds);
    // En el llano, cada punto a la altura del llano (no la recta entre dos).
    if (kind === 'leg') for (const p of pts) if (p[6] === 0 && ctl === legA) p[2] = llanoHeight(p[0], p[1]);
    const piece: BasePiece = { kind, xs: [], zs: [], hs: [], halfWidth: kind === 'landing' ? 6.5 : 4.5 };
    for (const p of pts) {
      piece.xs.push(p[0]);
      piece.zs.push(p[1]);
      piece.hs.push(p[2]);
      if (PATH.length && Math.hypot(PATH[PATH.length - 1].x - p[0], PATH[PATH.length - 1].z - p[1]) < 0.05) continue;
      PATH.push({ x: p[0], z: p[1], h: p[2], hw: p[3], bl: p[4], br: p[5], slot: p[6] });
    }
    pieces.push(piece);
    if (kind === 'landing' && name) {
      const mid = Math.floor(pts.length / 2);
      const a = pts[Math.max(0, mid - 2)], b = pts[Math.min(pts.length - 1, mid + 2)];
      const tx = b[0] - a[0], tz = b[1] - a[1];
      landings.push({ name, x: pts[mid][0], z: pts[mid][1], yaw: Math.atan2(-tx, -tz), h: pts[mid][2] });
    }
  };
  add('leg', legA);
  add('landing', land0, 'Rellano 1 · El portal');
  add('leg', legB);
  add('landing', land1, 'Rellano 2 · La ranura');
  add('leg', legC);

  // El índice de los segmentos.
  PBUCKET.clear();
  lastX = lastZ = NaN;
  for (let i = 0; i < PATH.length - 1; i++) {
    const a = PATH[i], b = PATH[i + 1];
    const reach = Math.max(a.hw + Math.max(a.bl, a.br), b.hw + Math.max(b.bl, b.br)) + 14;
    for (let bx = Math.floor((Math.min(a.x, b.x) - reach) / PB); bx <= Math.floor((Math.max(a.x, b.x) + reach) / PB); bx++)
      for (let bz = Math.floor((Math.min(a.z, b.z) - reach) / PB); bz <= Math.floor((Math.max(a.z, b.z) + reach) / PB); bz++) {
        const k = pkey(bx, bz);
        let arr = PBUCKET.get(k);
        if (!arr) PBUCKET.set(k, (arr = []));
        arr.push(i);
      }
  }
  placeRocks();
  placeBlocks();
  return { pieces, landings };
}

/** Largo de la base (m), para medir. */
export function baseInfo(): { length: number; points: number } {
  let L = 0;
  for (let i = 1; i < PATH.length; i++) L += Math.hypot(PATH[i].x - PATH[i - 1].x, PATH[i].z - PATH[i - 1].z);
  return { length: L, points: PATH.length };
}
void lengthOf;

/** El punto del camino más cercano: distancia, de qué lado y cómo es ahí. */
interface Near {
  d: number;
  side: number;
  /** Fracción a lo largo de todo el camino (0..1) y metros desde el final. */
  toEnd: number;
  h: number;
  hw: number;
  band: number;
  slot: number;
}
const NEAR: Near = { d: Infinity, side: 1, toEnd: 0, h: 0, hw: 0, band: 5, slot: 0 };
let PATH_LEN = 0;

let lastX = NaN, lastZ = NaN, lastHit: Near | null = null;
function nearPath(x: number, z: number): Near | null {
  // La misma pregunta seguida (la altura, el color y la luz del mismo punto).
  if (x === lastX && z === lastZ) return lastHit;
  lastX = x;
  lastZ = z;
  lastHit = findNear(x, z);
  return lastHit;
}

function findNear(x: number, z: number): Near | null {
  const arr = PBUCKET.get(pkey(Math.floor(x / PB), Math.floor(z / PB)));
  if (!arr) return null;
  let bd = Infinity, bi = -1, bt = 0, bcross = 0;
  for (const i of arr) {
    const a = PATH[i], b = PATH[i + 1];
    const vx = b.x - a.x, vz = b.z - a.z;
    const L2 = vx * vx + vz * vz || 1;
    const t = Math.max(0, Math.min(1, ((x - a.x) * vx + (z - a.z) * vz) / L2));
    const px = a.x + vx * t, pz = a.z + vz * t;
    const d = Math.hypot(x - px, z - pz);
    if (d < bd) {
      bd = d;
      bi = i;
      bt = t;
      bcross = vx * (z - a.z) - vz * (x - a.x);
    }
  }
  if (bi < 0) return null;
  const a = PATH[bi], b = PATH[bi + 1];
  const lerp = (u: number, v: number) => u + (v - u) * bt;
  NEAR.d = bd;
  NEAR.side = bcross >= 0 ? 1 : -1;
  NEAR.h = lerp(a.h, b.h);
  NEAR.hw = lerp(a.hw, b.hw);
  NEAR.band = NEAR.side > 0 ? lerp(a.bl, b.bl) : lerp(a.br, b.br);
  NEAR.slot = lerp(a.slot, b.slot);
  if (!PATH_LEN) for (let i = 1; i < PATH.length; i++) PATH_LEN += Math.hypot(PATH[i].x - PATH[i - 1].x, PATH[i].z - PATH[i - 1].z);
  // Metros hasta el final (aproximado por índice: los puntos van cada ~2 m).
  NEAR.toEnd = (PATH.length - 1 - (bi + bt)) * (PATH_LEN / Math.max(1, PATH.length - 1));
  return NEAR;
}

/** Distancia al camino de la base (∞ lejos de él). */
/** Cuánto pulir los cantos acá (terrainMesh.ts): [bajar, llenar]. El piso del camino y su borde, nada. */
export function basePolish(x: number, z: number, out: [number, number]): void {
  const n = nearPath(x, z);
  if (!n) {
    out[0] = out[1] = 1;
    return;
  }
  out[0] = smoothstep(n.hw + 1, n.hw + 4, n.d);
  out[1] = smoothstep(n.hw + 4, n.hw + 10, n.d);
}

export function baseRouteDistance(x: number, z: number): number {
  return nearPath(x, z)?.d ?? Infinity;
}

// ---------------------------------------------------------------------------
// Los bloques: dónde quedaron

/** La mirada del arranque a la boca de la grieta (x0, z0, x1, z1): sin bloques. */
const SIGHT = [44, 500, 39, 452] as const;

function segDist(x: number, z: number, x0: number, z0: number, x1: number, z1: number): number {
  const dx = x1 - x0, dz = z1 - z0;
  const t = Math.max(0, Math.min(1, ((x - x0) * dx + (z - z0) * dz) / (dx * dx + dz * dz)));
  return Math.hypot(x - x0 - dx * t, z - z0 - dz * t);
}

/**
 * La huella (0..1): un sendero angosto que serpentea apenas sobre el camino,
 * en el llano y al pie del muro (en la grieta, no: ahí no hay por dónde
 * perderse). Como si alguien hubiera pasado antes.
 */
export function trailAt(x: number, z: number): number {
  if (!inBase(x, z) || z < TRAIL_END - 4) return 0;
  const n = nearPath(x, z);
  if (!n || n.d > 4.5) return 0;
  // Con signo: el ruido la corre de lado a lado, no la angosta.
  const d = n.d * n.side + (valueNoise(x / 6 + 11, z / 6 - 3) - 0.5) * 1.6;
  const k = (1 - smoothstep(0.8, 2.1, Math.abs(d))) * smoothstep(TRAIL_END - 4, TRAIL_END + 3, z);
  if (k <= 0) return 0;
  // Surcos a lo largo, de la piedra arrastrada una y otra vez.
  const streak = valueNoise(d * 2.6 + 5, n.toEnd / 9);
  return k * (0.7 + 0.45 * smoothstep(0.35, 0.8, streak));
}

/** Hasta dónde llega la huella clara: adentro de la boca, por la curva del rellano 1. */
const TRAIL_END = 421;

/**
 * La huella hundida (m, ≤ 0 en el medio): del ancho de la piedra, apenas
 * honda, con la arena corrida amontonada a los costados. Ya pasó por acá.
 */
function trailGroove(z: number, d: number): number {
  if (z < TRAIL_END - 4) return 0;
  const k = smoothstep(TRAIL_END - 4, TRAIL_END + 3, z);
  const u = d / 1.5;
  return k * (-0.16 * Math.exp(-u * u * 1.6) + 0.07 * Math.exp(-((d - 2.3) ** 2) * 1.5));
}

function placeBlocks(): void {
  BLOCKS.length = 0;
  let seed = 9173;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const clear = (x: number, z: number, rad: number, margin: number, force: boolean, overlap = false) => {
    const n = nearPath(x, z);
    if (n && n.d < n.hw + rad + margin) return false;
    if (nearRock(x, z, rad + 1)) return false;
    if (!overlap) for (const b of BLOCKS) if (Math.hypot(b.x - x, b.z - z) < Math.max(b.a, b.b) + rad + 1.5) return false;
    if (force) return true;
    for (const p of PADS) if (Math.hypot(p.x - x, p.z - z) < p.r + rad + 4) return false;
    for (const k of KEEP_CLEAR) if (Math.hypot(k[0] - x, k[1] - z) < k[2] + rad) return false;
    // Desde donde se arranca se tiene que ver la boca de la grieta.
    if (segDist(x, z, SIGHT[0], SIGHT[1], SIGHT[2], SIGHT[3]) < rad + 4) return false;
    return true;
  };
  /** Un bloque; `tilt`: cuánto puede estar volcado; `edge`: radio de las aristas. */
  const put = (x: number, z: number, a: number, b: number, h: number, yaw: number, o: { margin?: number; tilt?: number; edge?: number; force?: boolean; standing?: boolean; round?: boolean; overlap?: boolean } = {}) => {
    const rad = o.round ? Math.max(a, b) : Math.hypot(a, b);
    if (!clear(x, z, rad, o.margin ?? 2.5, o.force ?? false, o.overlap)) return false;
    const tilt = o.tilt ?? 0.4;
    // Aristas gastadas: la arenisca se redondea (las fotos del pie del muro).
    BLOCKS.push({ x, z, yaw, a, b, h, ta: (rnd() - 0.5) * tilt, tb: (rnd() - 0.5) * tilt, r: Math.min(o.edge ?? 1.1 + rnd() * 1.6, a * 0.45, b * 0.45), standing: o.standing, round: o.round });
    return true;
  };
  // Al pie del rellano, el bloque grande contra el que quedó el basural.
  put(88, 452, 9, 6, 11, 0.35, { margin: 1.5, tilt: 0.2, force: true });
  put(26, 468, 11, 7, 16, 0.9, { margin: 2, force: true });
  // Torres sueltas, más allá de las puntas del macizo: lo que quedó en pie
  // cuando la punta se vino abajo.
  for (const [x, z, a, b, h, yaw] of [
    [-172, 436, 7, 6, 78, 0.3], [-163, 404, 5.5, 4.5, 52, 1.1], [-188, 412, 4.5, 4, 34, 0.7],
    [176, 430, 6.5, 5.5, 66, 0.9], [172, 398, 5, 4.5, 88, 0.2], [193, 420, 4, 3.5, 41, 1.4],
  ] as const)
    put(x, z, a, b, h, yaw, { tilt: 0.06, edge: 1.4, standing: true });
  // Más bloques al pie de la cara, mezclados: grandes, medianos y alguna
  // laja parada (más alta que ancha, como un monolito que se soltó).
  for (let k = 0, tries = 0; k < 30 && tries < 800; tries++) {
    const x = -140 + rnd() * 285;
    const out = 4 + rnd() ** 1.6 * 46; // casi todos cerca de la cara
    const z = frontZ(x) + out;
    const kind = rnd();
    if (kind < 0.12) {
      // La laja parada.
      const a = 3 + rnd() * 3;
      if (put(x, z, a, 1 + rnd() * 0.8, 9 + rnd() * 9, rnd() * Math.PI, { tilt: 0.12, edge: 0.4 })) k++;
      continue;
    }
    const big = kind < 0.45;
    const a = big ? 7 + rnd() * 9 : 2.5 + rnd() * 4;
    const b = a * (0.45 + rnd() * 0.4);
    const h = big ? 6 + rnd() * 13 : 1.8 + rnd() * 4;
    if (put(x, z, a, b, h, rnd() * Math.PI)) k++;
  }
  // Unos pocos solos, lejos, en el llano: de un derrumbe de hace mucho.
  for (let k = 0, tries = 0; k < 4 && tries < 200; tries++) {
    const x = -170 + rnd() * 330, z = 500 + rnd() * 85;
    const a = 5 + rnd() * 8;
    if (put(x, z, a, a * (0.5 + rnd() * 0.3), 5 + rnd() * 9, rnd() * Math.PI, { margin: 6 })) k++;
  }
  // Bolones apilados contra el pie de la cara: uno grande y los que se le
  // juntaron alrededor, medio enterrados en la arena.
  for (let k = 0, tries = 0; k < 7 && tries < 300; tries++) {
    const x = -135 + rnd() * 275;
    const z = frontZ(x) + 3 + rnd() * 9;
    const R = 3.2 + rnd() * 2.2;
    if (!put(x, z, R, R * (0.75 + rnd() * 0.2), R * (0.85 + rnd() * 0.3), rnd() * Math.PI, { round: true, tilt: 0.15, margin: 3 })) continue;
    k++;
    const m = 3 + Math.floor(rnd() * 5);
    for (let j = 0; j < m; j++) {
      const a = rnd() * Math.PI * 2, d = R * (0.7 + rnd() * 0.8);
      const r = 1.1 + rnd() * 2.2;
      put(x + Math.cos(a) * d, z + Math.sin(a) * d, r, r * (0.7 + rnd() * 0.3), r * (0.8 + rnd() * 0.4), rnd() * Math.PI, { round: true, tilt: 0.25, margin: 2, overlap: true });
    }
  }
  // Piedras redondas sueltas a los costados de la huella, hasta la grieta.
  for (let i = 0; i < PATH.length; i += 5) {
    const p = PATH[i];
    if (p.slot > 0.1 || rnd() > 0.55) continue;
    const q = PATH[Math.min(PATH.length - 1, i + 1)], o = PATH[Math.max(0, i - 1)];
    const tx = q.x - o.x, tz = q.z - o.z, tl = Math.hypot(tx, tz) || 1;
    const side = rnd() < 0.5 ? -1 : 1, off = p.hw + 2.5 + rnd() * 7;
    const r = 0.8 + rnd() ** 2 * 2;
    const x = p.x + (-tz / tl) * side * off, z = p.z + (tx / tl) * side * off;
    if (nearRock(x, z, 4)) continue;
    put(x, z, r, r * (0.7 + rnd() * 0.3), r * (0.7 + rnd() * 0.5), rnd() * Math.PI, { round: true, tilt: 0.3, margin: 1.5 });
  }
  // Índice: qué bloques tocan cada celda de 16 m.
  BLOCK_GRID.clear();
  BLOCKS.forEach((bl, i) => {
    const reach = Math.hypot(bl.a, bl.b) + 1;
    for (let bx = Math.floor((bl.x - reach) / 16); bx <= Math.floor((bl.x + reach) / 16); bx++)
      for (let bz = Math.floor((bl.z - reach) / 16); bz <= Math.floor((bl.z + reach) / 16); bz++) {
        const key = (bx + 100) * 1000 + bz + 100;
        let a = BLOCK_GRID.get(key);
        if (!a) BLOCK_GRID.set(key, (a = []));
        a.push(i);
      }
  });
}

/** Lugares de la base donde no puede caer un bloque (x, z, radio): las cosas del camino. */
const KEEP_CLEAR: [number, number, number][] = [];
export function keepBaseClear(spots: [number, number, number][]): void {
  KEEP_CLEAR.length = 0;
  KEEP_CLEAR.push(...spots);
}

// ---------------------------------------------------------------------------
// La altura

/** Ondas en la pared de la grieta: bandas horizontales que dejó el agua. */
function flute(y: number, x: number, z: number): number {
  const w = y / 2.3 + (valueNoise(x / 9 + 4, z / 9) - 0.5) * 2.4;
  return 0.5 + 0.5 * Math.sin(w * Math.PI);
}

/** Las cosas grandes (casa, auto) que piden piso plano en la base. */
let PADS: { x: number; z: number; r: number; h: number }[] = [];
export function setBasePads(pads: { x: number; z: number; r: number }[]): void {
  PADS = pads.filter((p) => inBase(p.x, p.z)).map((p) => ({ ...p, h: llanoHeight(p.x, p.z) }));
}

/**
 * La altura de la base en (x, z), sobre el suelo `g` de la montaña sin la
 * base (el cono y sus tramos). Fuera de BASE_BOX devuelve `g`.
 */
/** Máximo suave: donde dos superficies se cruzan, el rincón se llena (radio ~k/4 de alto). */
function smax(a: number, b: number, k: number): number {
  const t = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.max(a, b) + t * t * k * 0.25;
}

export function baseHeight(x: number, z: number, g: number): number {
  if (!inBase(x, z)) return g;
  let h = g;
  // El llano, delante del muro.
  const wl = llanoWeight(x, z);
  if (wl > 0) h += (llanoHeight(x, z) - h) * wl;
  for (const p of PADS) {
    const k = 1 - smoothstep(p.r, p.r + 4, Math.hypot(x - p.x, z - p.z));
    if (k > 0) h += (p.h - h) * k;
  }
  const near = nearPath(x, z);
  // Lejos del camino quedan el talud y los bloques; cerca, nada encima del paso.
  const keep = near ? smoothstep(near.hw + 1.5, near.hw + 6, near.d) : 1;
  const ground = h;
  if (keep > 0) {
    for (const bi of BLOCK_GRID.get((Math.floor(x / 16) + 100) * 1000 + Math.floor(z / 16) + 100) ?? NO_BLOCKS) {
      const bl = BLOCKS[bi];
      const reach = Math.hypot(bl.a, bl.b) + 1;
      if (Math.abs(x - bl.x) > reach || Math.abs(z - bl.z) > reach) continue;
      // Los bolones se apoyan en el suelo (no 60 cm abajo, como los bloques).
      const hb = blockHeight(bl, x, z, ground - (bl.round ? 0.35 : 0.6));
      // El bloque, asentado: la arena se junta contra su pie.
      h += (smax(h, hb, 3) - h) * keep;
    }
  }
  // Las rocas: nacen del suelo con un rincón lleno de arena, no en un pliegue.
  const rk = rocksAt(x, z);
  if (rk > -Infinity) h = smax(h, ground + rk, 5);
  // El camino: el piso a su altura y las paredes que suben al costado.
  if (near) {
    // Al final se apaga: ahí sigue el tallado de la montaña (el rellano).
    const fade = smoothstep(0, 8, near.toEnd);
    let d = near.d;
    if (near.slot > 0) {
      // La pared, con ondas según la altura a la que va (aproximada).
      const w0 = smoothstep(near.hw, near.hw + near.band, d);
      const yEst = near.h + (h - near.h) * w0;
      d -= (flute(yEst, x, z) - 0.5) * 0.9 * near.slot * Math.min(1, w0 * 4);
    }
    const w = (1 - smoothstep(near.hw, near.hw + near.band, d)) * fade;
    if (w > 0) {
      // El piso, apenas cóncavo (la arena se junta en el medio... y sube al borde).
      const u = Math.min(1, near.d / Math.max(0.5, near.hw));
      let floor = near.h + 0.12 * u * u * near.slot;
      if (near.d < 4.5) floor += trailGroove(z, Math.abs(near.d * near.side + (valueNoise(x / 6 + 11, z / 6 - 3) - 0.5) * 1.6));
      const wall = h - floor;
      h += (floor - h) * w;
      // Contra el pie de una pared, la arena que bajó se amontona en una
      // rampa suave; donde no hay pared (el llano), nada.
      if (wall > 2) {
        // Solo donde es angosto: en el corredor ancho la pared ya sube de a
        // poco, y una rampa ahí manda al medio lo que cae de arriba.
        const k = smoothstep(2, 10, wall) * fade * (1 - smoothstep(3.2, 4.5, near.hw));
        const r = smoothstep(near.hw - 0.9, near.hw + 0.5, near.d);
        h = Math.max(h, floor + 1.1 * k * r * r);
      }
    }
  }
  return h;
}

// ---------------------------------------------------------------------------
// Las rocas: lo que queda de la meseta, en pedazos

/**
 * Entre el llano y la ladera, la meseta no es un muro: son pedazos sueltos,
 * con aire entre ellos (mesetas chicas, aletas largas y angostas, agujas),
 * de alturas distintas. Paredes casi a pique que se retiran en repisas (los
 * estratos), cimas redondeadas, nunca en punta, y la arena subida contra el
 * pie. El camino pasa entre ellas; ninguna tapa la cima vista desde la
 * entrada (el hueco sale solo, entre dos).
 */
interface Rock {
  x: number;
  z: number;
  /** Radio (m), alto (m sobre el suelo), giro, estiramiento (largo/ancho). */
  R: number;
  H: number;
  yaw: number;
  st: number;
  /** Repisas en la pared (cuántos escalones de estratos). */
  tiers: number;
  /** Qué tan redondeada la cima (0 casi plana, 1 domo). */
  dome: number;
  seed: number;
  /** Las diaclasas: caras rectas de la planta (normal y a cuánto, en radios). */
  faces?: [number, number, number][];
  /** La cima inclinada (hacia dónde, cuánto) y una grieta que la parte (normal, corrimiento, profundidad). */
  tilt?: [number, number];
  cleft?: [number, number, number, number];
}

/** Lo que sale de la semilla de cada roca (no del sorteo: las rocas no se mueven). */
function rockTraits(r: Rock): void {
  if (r.faces) return;
  const h = (k: number) => hash2(r.seed * 7.31 + k * 1.7, k * 3.9 - r.seed);
  // 5 a 7 caras, repartidas con desorden: esquinas, no un círculo.
  const n = 5 + Math.floor(h(1) * 3);
  r.faces = [];
  for (let i = 0; i < n; i++) {
    const a = ((i + (h(10 + i) - 0.5) * 0.55) / n) * Math.PI * 2;
    r.faces.push([Math.cos(a), Math.sin(a), 0.82 + 0.3 * h(20 + i)]);
  }
  const ta = h(2) * Math.PI * 2;
  r.tilt = [ta, 0.04 + 0.1 * h(3)];
  // La mitad de las grandes tienen una grieta que baja la cima en un tramo.
  const ca = h(4) * Math.PI * 2;
  r.cleft = [Math.cos(ca), Math.sin(ca), (h(5) - 0.5) * 0.9, h(6) < 0.5 && r.R > 9 ? 0.3 + 0.25 * h(7) : 0];
}
const ROCKS: Rock[] = [];
const ROCK_GRID = new Map<number, number[]>();
const NO_ROCKS: number[] = [];
const rkey = (x: number, z: number) => (Math.floor(x / 16) + 100) * 1000 + Math.floor(z / 16) + 100;

/** Hasta dónde llega (m desde el centro, en lo largo): pared, repisas y arena. */
function rockReach(r: Rock): number {
  return r.R * r.st * 2.1;
}

/** Qué tan redondas las esquinas de la planta (más chico, más redondas). */
const SOFT_K = 7;

/** La roca en (x, z): alto sobre el suelo (−∞ fuera) y qué tan adentro (s: 1 = el pie de la pared). */
function rockShape(r: Rock, x: number, z: number): { h: number; s: number } {
  rockTraits(r);
  const dx = x - r.x, dz = z - r.z;
  const c = Math.cos(r.yaw), sn = Math.sin(r.yaw);
  let u = (dx * c + dz * sn) / r.st, v = -dx * sn + dz * c;
  if (u * u + v * v > (r.R * 2.0) ** 2) return { h: -Infinity, s: 2 };
  // La erosión tuerce las caras rectas (sin que dejen de serlo de lejos).
  const wq = r.R * 0.14, wf = 1 / (r.R * 0.6);
  const wu = fbm(u * wf + r.seed, v * wf, 2) - 0.5, wv = fbm(u * wf - r.seed, v * wf + 7.7, 2) - 0.5;
  u += wu * 2 * wq;
  v += wv * 2 * wq;
  // La planta: un polígono de diaclasas, con las esquinas gastadas. Con el
  // máximo suave: con el de verdad, las curvas de nivel eran polígonos y la
  // cima, un techo a cuatro aguas (una pirámide con aristas).
  let poly = 0, soft = 0;
  for (const [fx, fz, fr] of r.faces!) poly = Math.max(poly, (u * fx + v * fz) / (r.R * fr));
  for (const [fx, fz, fr] of r.faces!) soft += Math.exp(SOFT_K * ((u * fx + v * fz) / (r.R * fr) - poly));
  const ang = Math.atan2(v, u);
  // Corrido para que las esquinas queden donde estaban (las caras salen un poco).
  const sm = poly + Math.log(soft) / SOFT_K - Math.LN2 / SOFT_K;
  // Canaletas verticales (el agua de siglos) en las caras.
  const s = sm * (1 + 0.035 * (valueNoise(ang * r.R * 0.9, r.seed) - 0.5));
  if (s > 1.45) return { h: -Infinity, s };
  // La cima: casi plana y un poco inclinada (el estrato), los hombros
  // redondeados, nunca en punta; donde la parte una grieta, más baja.
  const [ta, tk] = r.tilt!;
  const tilt = 1 + tk * ((u * Math.cos(ta) + v * Math.sin(ta)) / r.R);
  const [cx, cz, co, cd] = r.cleft!;
  const cl = cd * (1 - smoothstep(0.05, 0.16, Math.abs((u * cx + v * cz) / r.R - co)));
  const sh = 0.07 + 0.22 * r.dome;
  const top = r.H * tilt * (1 - cl) * (1 - sh * s ** 4) + (fbm(x / 13 + r.seed, z / 13 - r.seed, 2) - 0.5) * r.H * 0.07;
  // El borde de arriba, redondeado en el último 12-17 % (antes 7: una arista).
  let h = top * (1 - smoothstep(0.88 - 0.05 * r.dome, 1.0, s));
  // La pared se retira en repisas, pero no en todos los lados: hay caras a
  // pique de arriba abajo y otras escalonadas (cada estrato un poco más afuera y más bajo).
  for (let k = 1; k <= r.tiers; k++) {
    const lvl = r.H * (1 - k / (r.tiers + 1)) * (0.85 + 0.3 * valueNoise(ang * 1.6 + k * 3.1, r.seed + k));
    const ledge = Math.max(0, 1.5 * valueNoise(ang * 1.3 + k * 0.7, r.seed - k) - 0.35);
    const out = 1 + k * 0.08 * ledge;
    h = Math.max(h, lvl * (1 - smoothstep(out - 0.06, out, s)));
  }
  // El derrumbe y la arena contra el pie.
  const last = 1 + r.tiers * 0.08 + 0.05;
  const apron = r.H * 0.1 * (1 - smoothstep(last, 1.45, s)) * (0.7 + 0.6 * valueNoise(ang * 4 + r.seed, 2));
  return { h: Math.max(h, apron), s };
}

/** Las rocas en (x, z): el alto sobre el suelo (−∞ si no hay ninguna). */
function rocksAt(x: number, z: number): number {
  let best = -Infinity;
  for (const i of ROCK_GRID.get(rkey(x, z)) ?? NO_ROCKS) best = Math.max(best, rockShape(ROCKS[i], x, z).h);
  return best;
}

/** Cuánto es pared de roca acá (0..1): para los estratos. */
function rocksStrata(x: number, z: number): number {
  let w = 0;
  for (const i of ROCK_GRID.get(rkey(x, z)) ?? NO_ROCKS) {
    const { s } = rockShape(ROCKS[i], x, z);
    w = Math.max(w, 1 - smoothstep(1.1, 1.5, s));
  }
  return w;
}

/** ¿Hay roca a menos de `pad` m de (x, z)? (aproximado por el contorno del pie). */
function nearRock(x: number, z: number, pad: number): boolean {
  for (const r of ROCKS) {
    const reach = r.R * r.st * 1.45 + pad;
    if (Math.abs(x - r.x) > reach || Math.abs(z - r.z) > reach) continue;
    const dx = x - r.x, dz = z - r.z;
    const c = Math.cos(r.yaw), sn = Math.sin(r.yaw);
    const u = (dx * c + dz * sn) / r.st, v = -dx * sn + dz * c;
    if (Math.hypot(u, v) < r.R * 1.38 + pad / Math.max(1, r.st * 0.6)) return true;
  }
  return false;
}

/** La cima (mountain.ts: el centro, a HEND). */
const SUMMIT_AT = [0, 0, 318] as const;

/** Desde dónde se tiene que ver la cima (x, z, ojos, pendiente de la mirada): el llano de la salida y la entrada. */
function sightViews(): [number, number, number, number][] {
  const h0 = llanoHeight(38, 446) - 7.2;
  const pts: [number, number, number][] = [
    [44, 488, llanoHeight(44, 488)],
    [43, 478, llanoHeight(43, 478)],
    [41, 466, llanoHeight(41, 466)],
    [39, 455, llanoHeight(39, 455)],
    [38, 446, h0 + 7.6],
    [36, 437, h0 + 7.6],
  ];
  return pts.map(([x, z, y]) => {
    const eye = y + 1.7;
    return [x, z, eye, (SUMMIT_AT[2] - eye) / Math.hypot(SUMMIT_AT[0] - x, SUMMIT_AT[1] - z)];
  });
}

/** Reparte las rocas (después del camino: lo esquivan). */
function placeRocks(): void {
  ROCKS.length = 0;
  let seed = 51721;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const views = sightViews();
  /** Distancia del camino al punto (todo el camino: las rocas son grandes). */
  const pathDist = (x: number, z: number) => {
    let best = Infinity;
    for (const p of PATH) best = Math.min(best, Math.hypot(x - p.x, z - p.z) - p.hw - Math.max(p.bl, p.br));
    return best;
  };
  const ok = (r: Rock) => {
    const foot = r.R * r.st * 1.25;
    // Fuera del camino, con aire (en lo largo, la aleta se mide por puntos).
    const c = Math.cos(r.yaw), sn = Math.sin(r.yaw);
    for (const t of [-1, -0.5, 0, 0.5, 1]) {
      const ax = r.x + c * t * r.R * r.st, az = r.z + sn * t * r.R * r.st;
      if (pathDist(ax, az) < r.R * 1.3 + 6) return false;
    }
    // Aire entre rocas.
    for (const o of ROCKS) if (Math.hypot(o.x - r.x, o.z - r.z) < foot + o.R * o.st * 1.25 + 10) return false;
    for (const p of PADS) if (Math.hypot(p.x - r.x, p.z - r.z) < p.r + foot + 6) return false;
    for (const k of KEEP_CLEAR) if (Math.hypot(k[0] - r.x, k[1] - r.z) < k[2] + foot + 4) return false;
    // La cima tiene que verse desde la entrada: ninguna roca más alta que la mirada sobre ella.
    for (const [vx, vz, vy, tan] of views) {
      const lx = SUMMIT_AT[0] - vx, lz = SUMMIT_AT[1] - vz, ll = Math.hypot(lx, lz);
      const along = ((r.x - vx) * lx + (r.z - vz) * lz) / ll;
      if (along < 0) continue;
      const side = Math.abs((r.x - vx) * lz - (r.z - vz) * lx) / ll;
      if (side < foot + 4 && r.H + llanoHeight(r.x, r.z) > vy + along * tan - 6) return false;
    }
    return true;
  };
  // Primero las que acompañan el camino (a un costado, con aire); después
  // el resto de la franja entre el llano y la ladera.
  // Primero las grandes (mesetas y aletas), y en lo que queda, unas agujas.
  const make = (x: number, z: number, small = false): Rock => {
    const k = rnd();
    const kind = small ? 'needle' : k < 0.62 ? 'mesa' : 'fin';
    const R = kind === 'mesa' ? 13 + rnd() * 17 : kind === 'fin' ? 7 + rnd() * 4 : 7 + rnd() * 4;
    const st = kind === 'mesa' ? 1.1 + rnd() * 0.7 : kind === 'fin' ? 2.4 + rnd() * 1.6 : 1 + rnd() * 0.3;
    const H = kind === 'needle' ? 22 + rnd() * 26 : kind === 'fin' ? 24 + rnd() * 46 : 30 + rnd() ** 0.8 * 60;
    return { x, z, R, H, yaw: rnd() * Math.PI, st, tiers: 2 + Math.floor(rnd() * 3), dome: kind === 'needle' ? 0.8 : rnd() * 0.5, seed: rnd() * 50 };
  };
  for (let i = 0, tries = 0; tries < 900 && i < PATH.length; tries++) {
    i += 3 + Math.floor(rnd() * 5);
    if (i >= PATH.length) break;
    const p = PATH[i], q = PATH[Math.min(PATH.length - 1, i + 1)], o = PATH[Math.max(0, i - 1)];
    const tx = q.x - o.x, tz = q.z - o.z, tl = Math.hypot(tx, tz) || 1;
    const side = rnd() < 0.5 ? -1 : 1;
    const r = make(0, 0);
    const off = p.hw + Math.max(p.bl, p.br) + r.R * 1.3 + 7 + rnd() * 12;
    r.x = p.x + (-tz / tl) * side * off;
    r.z = p.z + (tx / tl) * side * off;
    if (r.z < 360 || r.z > 476 || Math.abs(r.x) > 190) continue;
    if (ok(r)) ROCKS.push(r);
  }
  for (let tries = 0; tries < 2500 && ROCKS.length < 20; tries++) {
    const r = make(-185 + rnd() * 370, 378 + rnd() * 92);
    if (ok(r)) ROCKS.push(r);
  }
  for (let tries = 0, n = 0; tries < 800 && n < 6; tries++) {
    const r = make(-185 + rnd() * 370, 378 + rnd() * 92, true);
    if (ok(r)) {
      ROCKS.push(r);
      n++;
    }
  }
  // La subida falsa: detrás del rellano 1, entre el camino que dobla y la
  // pared de la montaña, el suelo sube en rampa suave hasta un callejón. Una
  // aleta atravesada la corta: pared a pique hasta el suelo, sin repisas.
  // (Al final: no cambia dónde quedaron las otras.)
  ROCKS.push({ x: 60, z: 416.5, R: 6.5, H: 15, yaw: 0.06, st: 2.9, tiers: 0, dome: 0.2, seed: 17.3 });
  ROCK_GRID.clear();
  ROCKS.forEach((r, i) => {
    const reach = rockReach(r);
    for (let x = r.x - reach; x <= r.x + reach + 16; x += 16)
      for (let z = r.z - reach; z <= r.z + reach + 16; z += 16) {
        const key = rkey(Math.min(x, r.x + reach), Math.min(z, r.z + reach));
        let a = ROCK_GRID.get(key);
        if (!a) ROCK_GRID.set(key, (a = []));
        if (!a.includes(i)) a.push(i);
      }
  });
}


/** Las rocas (para medir y para las pruebas). */
export function baseRocks(): readonly Rock[] {
  return ROCKS;
}

/** Cuánto es pared de la base acá (0..1): para no tallarla como la montaña. */
export function baseInfluence(x: number, z: number): number {
  if (!inBase(x, z)) return 0;
  // La franja de las rocas, entre el llano y la ladera, y el llano.
  const band = smoothstep(350, 372, z) * (1 - smoothstep(196, 214, Math.abs(x)));
  return Math.max(band, llanoWeight(x, z));
}

/** ¿Es talud (cascotes sueltos)? Para la superficie y el color. */
export function talusAt(x: number, z: number): number {
  if (!inBase(x, z)) return 0;
  return 0;
}

/** Adentro de la grieta (0..1), según el camino. */
export function slotAt(x: number, z: number): number {
  const n = nearPath(x, z);
  if (!n) return 0;
  return n.slot * (1 - smoothstep(n.hw + 2, n.hw + 12, n.d));
}

/** Cuánto es arenisca en capas acá (0..1): el macizo, los bloques y el talud. */
export function strataWeight(x: number, z: number): number {
  if (!inBase(x, z)) return 0;
  let w = Math.max(rocksStrata(x, z), massifRock(x, z));
  if (w >= 1) return 1;
  // Las torres (en pie) también; los bloques caídos no: rodaron, sus capas
  // quedaron para cualquier lado (ver blockAt).
  for (const bl of BLOCKS) {
    if (!bl.standing) continue;
    const reach = Math.hypot(bl.a, bl.b) + 2;
    const d = Math.hypot(x - bl.x, z - bl.z);
    if (d < reach + 6) w = Math.max(w, 1 - smoothstep(reach, reach + 6, d));
  }
  return w;
}

/** El bloque caído en (x, z) (con un margen de `pad` m), o −1. */
export function blockAt(x: number, z: number, pad = 0.5): number {
  if (!inBase(x, z)) return -1;
  for (let i = 0; i < BLOCKS.length; i++) {
    const bl = BLOCKS[i];
    if (bl.standing) continue;
    const dx = x - bl.x, dz = z - bl.z;
    const reach = Math.hypot(bl.a, bl.b) + pad;
    if (dx * dx + dz * dz > reach * reach) continue;
    const c = Math.cos(bl.yaw), s = Math.sin(bl.yaw);
    const la = dx * c + dz * s, lb = -dx * s + dz * c;
    if (bl.round) {
      if ((la / (bl.a + pad)) ** 2 + (lb / (bl.b + pad)) ** 2 < 1) return i;
      continue;
    }
    if (rectSd(la, lb, bl.a, bl.b, Math.min(bl.r * 2, bl.a, bl.b)) < pad) return i;
  }
  return -1;
}
