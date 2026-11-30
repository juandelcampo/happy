// La montaña: fija, determinista. Un cono irregular con una ruta viable en
// zigzag por la ladera, tallada como cornisas que giran en rellanos. En
// algunos rellanos la cornisa sigue derecho y termina sin salida.
//
// Cómo se arma:
// 1. Se calcula el perfil de la ruta (alturas) con las pendientes de las
//    cinco zonas del documento.
// 2. Se elige el cono para que su cima coincida con el final de la ruta.
// 3. Cada tramo se ubica sobre el cono (radio y ángulo) de modo que suba con
//    su pendiente y quede apenas tallado en la ladera.
// 4. El terreno = cono + ruido, con la ruta tallada encima (bancos planos de
//    ancho variable que se mezclan con la ladera en un borde suave).
// 5. Todo se precalcula en una grilla de 2 m; el detalle fino se suma al vuelo.

import {
  type Landing,
  type Obstacle,
  type Pebble,
  type Surface,
  type TerrainDef,
  fbm,
  hash2,
  smoothstep,
  valueNoise,
} from './terrain.ts';

// ---------------------------------------------------------------------------
// Parámetros de la montaña

const R0 = 480; // radio de la base del cono (m)
const CONE_A = 0.85; // forma: 1 = cóncavo puro, 0 = cono recto
const THETA0 = Math.PI / 2; // la ruta sube por la ladera que mira a +Z
const ROUTE_LENGTH = 1200;

interface ZoneSpec {
  name: string;
  until: number; // fracción de la ruta
  slope: [number, number]; // grados
  leg: number; // largo típico de cada tramo (m)
  halfWidth: number; // medio ancho de la cornisa
}
export const ZONES: ZoneSpec[] = [
  { name: 'La base', until: 0.15, slope: [5, 10], leg: 70, halfWidth: 6 },
  { name: 'La ladera', until: 0.4, slope: [10, 18], leg: 72, halfWidth: 5 },
  { name: 'Los escalones', until: 0.6, slope: [18, 25], leg: 60, halfWidth: 4.2 },
  { name: 'Las nubes', until: 0.8, slope: [20, 25], leg: 55, halfWidth: 4.2 },
  { name: 'Sobre las nubes', until: 1, slope: [25, 32], leg: 38, halfWidth: 3.6 },
];
const LANDING_LEN = 16; // largo del rellano (giro) a lo largo de la ruta
const LANDING_HALF = 6.5; // medio ancho del rellano
const BAND = 5; // borde de transición entre cornisa y ladera
const DS = 2; // paso de la ruta
const BERM_H = 0.6; // lomo del borde de afuera (m)

// Generador determinista
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// 1. Perfil: lista de tramos con su pendiente y largo

interface LegSpec {
  zone: number;
  length: number;
  slope: number; // grados
}

const rand = mulberry32(7);
const LEGS: LegSpec[] = [];
let HEND = 0;
{
  let s = 0;
  let h = 0;
  while (s < ROUTE_LENGTH - 10) {
    const z = ZONES.findIndex((zz) => s / ROUTE_LENGTH < zz.until);
    const spec = ZONES[z < 0 ? ZONES.length - 1 : z];
    const zi = z < 0 ? ZONES.length - 1 : z;
    const length = Math.min(spec.leg * (0.8 + rand() * 0.4), ROUTE_LENGTH - s);
    const slope = spec.slope[0] + rand() * (spec.slope[1] - spec.slope[0]);
    LEGS.push({ zone: zi, length, slope });
    h += Math.tan((slope * Math.PI) / 180) * length;
    s += length + LANDING_LEN;
  }
  HEND = h;
}

// ---------------------------------------------------------------------------
// 2. El cono

const SUMMIT_R = 14; // radio de la explanada de la cima
function shape(u: number): number {
  return CONE_A * u * u + (1 - CONE_A) * u;
}
// La cima del cono queda unos metros sobre el final de la ruta: la explanada
// la recorta.
const HS = (HEND + 6) / shape(1 - SUMMIT_R / R0);

export function coneHeight(r: number): number {
  const u = Math.min(1, Math.max(0, 1 - r / R0));
  return HS * shape(u);
}
function coneSlope(r: number): number {
  const u = Math.min(1, Math.max(0, 1 - r / R0));
  return (HS / R0) * (2 * CONE_A * u + (1 - CONE_A));
}
function coneRadiusFor(h: number): number {
  const k = Math.max(0, h) / HS;
  const u = (-(1 - CONE_A) + Math.sqrt((1 - CONE_A) ** 2 + 4 * CONE_A * k)) / (2 * CONE_A);
  return R0 * (1 - Math.min(1, u));
}

/** Ladera sin tallar: cono + ruido de crestas y canaletas. */
export function bareHeight(x: number, z: number): number {
  const r = Math.hypot(x, z);
  let h = coneHeight(r);
  const u = Math.min(1, Math.max(0, 1 - r / R0));
  // Irregularidad grande en la ladera media, nula en la base y en la cima.
  const amp = 22 * Math.sin(Math.PI * Math.min(1, u * 1.15)) ** 1.5;
  h += (fbm(x / 140 + 3, z / 140 - 7, 4) - 0.5) * 2 * amp;
  // Espolones y canaletas: ruido estirado en la dirección radial.
  // (coordenadas periódicas en el ángulo, para no tener costura)
  const cx = r > 1 ? x / r : 1, cz = r > 1 ? z / r : 0;
  h += (fbm(cx * 6 + r / 300 + 40, cz * 6 - r / 300, 3) - 0.5) * 2 * amp * 0.8;
  // Fuera del cono: llanura apenas ondulada.
  if (r > R0) h += (fbm(x / 90, z / 90, 3) - 0.5) * 4 - (r - R0) * 0.02;
  return h;
}

// ---------------------------------------------------------------------------
// 3. Trazado de la ruta sobre el cono

interface Piece {
  kind: 'leg' | 'landing' | 'branch' | 'summit' | 'ring';
  zone: number;
  xs: number[];
  zs: number[];
  hs: number[];
  halfWidth: number;
  index: number; // número de tramo o de rellano
}

const PIECES: Piece[] = [];
export const LANDINGS: (Landing & { zone: number; h: number })[] = [];
const LEDGES: { x: number; z: number; yaw: number; halfWidth: number }[] = [];

{
  const rr = mulberry32(11);
  let theta = THETA0 - 0.05;
  let r = R0 - 20;
  let h = bareHeight(r * Math.cos(theta), r * Math.sin(theta));
  h = Math.max(0, h);
  let dir = 1;
  let landingCount = 0;
  const startH = h;
  // La ruta arranca a la altura de la base; el perfil se desplaza.
  let legIndex = 0;
  for (const leg of LEGS) {
    const piece: Piece = { kind: 'leg', zone: leg.zone, xs: [], zs: [], hs: [], halfWidth: ZONES[leg.zone].halfWidth, index: legIndex++ };
    const push = (p: Piece) => {
      p.xs.push(r * Math.cos(theta));
      p.zs.push(r * Math.sin(theta));
      p.hs.push(h);
    };
    push(piece);
    const grade = Math.tan((leg.slope * Math.PI) / 180);
    const cutStart = coneHeight(r) - h;
    const steps = Math.max(2, Math.round(leg.length / DS));
    for (let i = 1; i <= steps; i++) {
      h += grade * DS;
      // Que la cornisa quede apenas tallada (1 m) hacia el final del tramo.
      const cut = cutStart + (1 - cutStart) * (i / steps);
      let rNew = coneRadiusFor(h + cut);
      let dr = rNew - r;
      const maxDr = DS * 0.9;
      if (Math.abs(dr) > maxDr) dr = Math.sign(dr) * maxDr;
      rNew = r + dr;
      theta += (dir * Math.sqrt(Math.max(0, DS * DS - dr * dr))) / Math.max(20, r);
      r = rNew;
      push(piece);
      // Resaltes en la zona de los escalones
      if (leg.zone === 2 && i % 9 === 4 && rr() < 0.7) {
        const tx = -Math.sin(theta) * dir, tz = Math.cos(theta) * dir;
        LEDGES.push({ x: r * Math.cos(theta), z: r * Math.sin(theta), yaw: Math.atan2(tx, tz), halfWidth: piece.halfWidth });
      }
    }
    PIECES.push(piece);

    const last = legIndex === LEGS.length;
    if (last) break;

    const spiral = LEGS[legIndex].zone >= 4; // el próximo tramo ya es la espiral final
    // Callejón sin salida: en algunos rellanos la cornisa sigue derecho.
    if (leg.zone >= 1 && leg.zone <= 3 && !spiral && rr() < 0.45) {
      const br: Piece = { kind: 'branch', zone: leg.zone, xs: [], zs: [], hs: [], halfWidth: piece.halfWidth, index: legIndex };
      let bt = theta, brr = r, bh = h;
      br.xs.push(brr * Math.cos(bt)); br.zs.push(brr * Math.sin(bt)); br.hs.push(bh);
      const blen = 30 + rr() * 40;
      const n = Math.round(blen / DS);
      for (let i = 1; i <= n; i++) {
        // Sube cada vez más empinado hasta volverse imposible.
        const g = Math.tan(((leg.slope + (i / n) ** 2 * 26) * Math.PI) / 180);
        bh += g * DS;
        let rNew = coneRadiusFor(bh + 1);
        let dr = rNew - brr;
        if (Math.abs(dr) > DS * 0.9) dr = Math.sign(dr) * DS * 0.9;
        bt += (dir * Math.sqrt(Math.max(0, DS * DS - dr * dr))) / Math.max(20, brr);
        brr += dr;
        br.xs.push(brr * Math.cos(bt)); br.zs.push(brr * Math.sin(bt)); br.hs.push(bh);
      }
      PIECES.push(br);
    }

    // Rellano. En el zigzag: giro hacia adentro, plano. En la espiral final
    // (sobre las nubes): un tramo plano que sigue dando la vuelta.
    // Cerca de la cima no hay rellano: el último tramo llega a la explanada.
    if (spiral && r < SUMMIT_R + 12) continue;
    const land: Piece = { kind: 'landing', zone: leg.zone, xs: [], zs: [], hs: [], halfWidth: LANDING_HALF, index: landingCount };
    push(land);
    const lsteps = Math.round(LANDING_LEN / DS);
    for (let i = 1; i <= lsteps; i++) {
      if (spiral) theta += (dir * DS) / Math.max(20, r);
      else r -= DS;
      push(land);
    }
    PIECES.push(land);
    const mid = Math.floor(land.xs.length / 2);
    if (!spiral) dir = -dir;
    // Hacia dónde sigue la subida: tangente en la dirección nueva.
    const tx = -Math.sin(theta) * dir, tz = Math.cos(theta) * dir;
    LANDINGS.push({
      name: `Rellano ${landingCount + 1} · ${ZONES[leg.zone].name}`,
      x: land.xs[mid],
      z: land.zs[mid],
      yaw: Math.atan2(-tx, -tz),
      zone: leg.zone,
      h,
    });
    landingCount++;
  }
  void startH;

  // La cima: explanada desde el final de la ruta hasta el centro.
  const sum: Piece = { kind: 'summit', zone: 4, xs: [], zs: [], hs: [], halfWidth: SUMMIT_R, index: 0 };
  const n = Math.max(2, Math.round(r / DS));
  for (let i = 0; i <= n; i++) {
    const rr2 = r * (1 - i / n);
    sum.xs.push(rr2 * Math.cos(theta));
    sum.zs.push(rr2 * Math.sin(theta));
    sum.hs.push(h);
  }
  PIECES.push(sum);
  HEND = h;

  // Anillos: cornisas naturales planas que rodean la cumbre (una apenas
  // sobre el mar de nubes, otra a media altura de la última zona). Frenan
  // la piedra que cae de la espiral final, de cualquier lado que caiga.
  let hz = 0;
  for (const l of LEGS) if (l.zone <= 3) hz += Math.tan((l.slope * Math.PI) / 180) * l.length;
  const top4 = hz + startH;
  for (const hr of [top4 - 4, (top4 + HEND) / 2]) {
    const rr0 = coneRadiusFor(hr + 1);
    // Se corta donde pasa cerca de la ruta: ahí manda la ruta.
    const routePts: [number, number][] = [];
    for (const p of PIECES) if (p.kind !== 'ring') for (let i = 0; i < p.xs.length; i++) routePts.push([p.xs[i], p.zs[i]]);
    const n = Math.max(24, Math.round((2 * Math.PI * rr0) / DS));
    let ring: Piece | null = null;
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * Math.PI * 2;
      const x = rr0 * Math.cos(a), z = rr0 * Math.sin(a);
      const clear = routePts.every(([px, pz]) => (px - x) ** 2 + (pz - z) ** 2 > 18 * 18);
      if (clear) {
        if (!ring) ring = { kind: 'ring', zone: 4, xs: [], zs: [], hs: [], halfWidth: 3.2, index: 0 };
        ring.xs.push(x);
        ring.zs.push(z);
        ring.hs.push(hr);
      } else if (ring) {
        if (ring.xs.length > 2) PIECES.push(ring);
        ring = null;
      }
    }
    if (ring && ring.xs.length > 2) PIECES.push(ring);
  }
}

export const ROUTE_START = (() => {
  const p = PIECES[0];
  const x = p.xs[2], z = p.zs[2];
  const tx = p.xs[3] - p.xs[1], tz = p.zs[3] - p.zs[1];
  return { x, z, yaw: Math.atan2(-tx, -tz) };
})();

/** Puntos de la ruta viable en orden (para el jugador simulado). */
export function routePolyline(): { x: number; z: number; h: number; kind: string }[] {
  const out: { x: number; z: number; h: number; kind: string }[] = [];
  for (const p of PIECES) {
    if (p.kind === 'branch' || p.kind === 'ring') continue;
    for (let i = 0; i < p.xs.length; i++) out.push({ x: p.xs[i], z: p.zs[i], h: p.hs[i], kind: p.kind });
  }
  return out;
}

// ---------------------------------------------------------------------------
// 4. Grilla precalculada

const CELL = 2;
const EXT = 600;
const N = Math.round((2 * EXT) / CELL); // subdivisiones
const STRIDE = N + 1;
const HMAP = new Float32Array(STRIDE * STRIDE);
const MASK = new Uint8Array(STRIDE * STRIDE); // 0..255: cuánto es ruta
const KIND = new Uint8Array(STRIDE * STRIDE); // 0 ladera, 1 tramo, 2 rellano, 3 sin salida, 4 cima
const ZONE = new Uint8Array(STRIDE * STRIDE);

// Índice espacial de segmentos
const BUCKET = 16;
const buckets = new Map<number, number[]>(); // celda → [pieza, segmento, ...]
const bkey = (bx: number, bz: number) => (bx + 1000) * 4000 + (bz + 1000);
PIECES.forEach((p, pi) => {
  const reach = p.halfWidth + BAND;
  for (let i = 0; i < p.xs.length - 1; i++) {
    const x0 = Math.min(p.xs[i], p.xs[i + 1]) - reach, x1 = Math.max(p.xs[i], p.xs[i + 1]) + reach;
    const z0 = Math.min(p.zs[i], p.zs[i + 1]) - reach, z1 = Math.max(p.zs[i], p.zs[i + 1]) + reach;
    for (let bx = Math.floor(x0 / BUCKET); bx <= Math.floor(x1 / BUCKET); bx++)
      for (let bz = Math.floor(z0 / BUCKET); bz <= Math.floor(z1 / BUCKET); bz++) {
        const k = bkey(bx, bz);
        let arr = buckets.get(k);
        if (!arr) buckets.set(k, (arr = []));
        arr.push(pi, i);
      }
  }
});

const KIND_CODE = { leg: 1, landing: 2, branch: 3, summit: 4, ring: 5 } as const;

function carve(x: number, z: number): { h: number; mask: number; kind: number; zone: number } {
  const bare = bareHeight(x, z);
  const arr = buckets.get(bkey(Math.floor(x / BUCKET), Math.floor(z / BUCKET)));
  if (!arr) return { h: bare, mask: 0, kind: 0, zone: zoneForHeight(bare) };
  // Por pieza: la distancia mínima y la altura de la ruta en ese punto.
  const best = new Map<number, { d: number; h: number; w: number; branchK: number }>();
  for (let k = 0; k < arr.length; k += 2) {
    const pi = arr[k], i = arr[k + 1];
    const p = PIECES[pi];
    const ax = p.xs[i], az = p.zs[i], bx = p.xs[i + 1], bz = p.zs[i + 1];
    const vx = bx - ax, vz = bz - az;
    const len2 = vx * vx + vz * vz || 1;
    const tr = ((x - ax) * vx + (z - az) * vz) / len2;
    const t = Math.min(1, Math.max(0, tr));
    let d = Math.hypot(x - (ax + vx * t), z - (az + vz * t));
    // Más allá de las puntas de un rellano, su influencia se acorta mucho:
    // no tiene que aplanar el arranque de los tramos vecinos.
    const flat = p.kind === 'landing' || p.kind === 'summit';
    const beyond = (i === 0 && tr < 0) || (i === p.xs.length - 2 && tr > 1);
    if (flat && beyond) {
      const len = Math.sqrt(len2);
      const lateral = Math.abs((x - ax) * vz - (z - az) * vx) / len;
      const past = (tr < 0 ? -tr : tr - 1) * len;
      d = Math.hypot(lateral, past * 3);
    }
    const cur = best.get(pi);
    if (!cur || d < cur.d) {
      let h = p.hs[i] + (p.hs[i + 1] - p.hs[i]) * t;
      // Cornisa inclinada hacia la montaña (la piedra que se escapa va contra la
      // pared, no al vacío) y lomo en el borde de afuera.
      if (p.kind === 'leg' || p.kind === 'branch' || p.kind === 'ring') {
        const px = ax + vx * t, pz = az + vz * t;
        const outer = x * x + z * z > px * px + pz * pz;
        const tilt = Math.tan(((p.zone >= 2 ? 6 : 3) * Math.PI) / 180);
        h += (outer ? 1 : -1) * Math.min(d, p.halfWidth) * tilt;
        if (outer) {
          const u = (d - (p.halfWidth - 0.4)) / 1.1;
          if (u > -1 && u < 1) h += BERM_H * (1 - u * u);
        }
      }
      best.set(pi, { d, h, w: p.halfWidth, branchK: p.kind === 'branch' ? smoothstep(4, 7, i + t) * 0.98 + 0.02 : 1 });
    }
  }
  let sw = 0, sh = 0, m = 0, kind = 0, zone = 0, kw = -1;
  for (const [pi, b] of best) {
    const w = 1 - smoothstep(b.w, b.w + BAND, b.d);
    if (w <= 0) continue;
    // Los callejones sin salida casi no cuentan en sus primeros metros, donde
    // se cruzan con el rellano del que salen: el rellano queda plano.
    // Cada pieza manda sobre su propio eje: el peso crece cerca del centro.
    const ww = (w ** 4 / (0.6 + b.d) ** 3) * (PIECES[pi].kind === 'branch' ? b.branchK : 1);
    sw += ww;
    sh += ww * b.h;
    if (w > m) m = w;
    if (ww > kw) {
      kw = ww;
      kind = KIND_CODE[PIECES[pi].kind];
      zone = PIECES[pi].zone;
    }
  }
  if (sw <= 0) return { h: bare, mask: 0, kind: 0, zone: zoneForHeight(bare) };
  const hb = sh / sw;
  return { h: bare + (hb - bare) * m, mask: m, kind, zone };
}

function zoneForHeight(h: number): number {
  const f = h / HEND;
  // Las zonas por altura: aproximadas a partir del perfil.
  for (let i = 0; i < ZONE_HEIGHTS.length; i++) if (f < ZONE_HEIGHTS[i]) return i;
  return ZONES.length - 1;
}

// Altura relativa en que termina cada zona (según el perfil).
const ZONE_HEIGHTS: number[] = (() => {
  const out: number[] = [];
  let h = 0;
  for (let z = 0; z < ZONES.length; z++) {
    for (const l of LEGS) if (l.zone === z) h += Math.tan((l.slope * Math.PI) / 180) * l.length;
    out.push(h / HEND);
  }
  return out;
})();
export const ZONE_TOPS = ZONE_HEIGHTS.map((f) => f * HEND);

export let GEN_MS = 0;
{
  const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
  for (let iz = 0; iz <= N; iz++) {
    const z = -EXT + iz * CELL;
    for (let ix = 0; ix <= N; ix++) {
      const x = -EXT + ix * CELL;
      const c = carve(x, z);
      const i = iz * STRIDE + ix;
      HMAP[i] = c.h;
      MASK[i] = Math.round(c.mask * 255);
      KIND[i] = c.kind;
      ZONE[i] = c.zone;
    }
  }
  // Explanada de la cima: recorta el cono a la altura del final de la ruta.
  for (let iz = 0; iz <= N; iz++) {
    const z = -EXT + iz * CELL;
    for (let ix = 0; ix <= N; ix++) {
      const x = -EXT + ix * CELL;
      const r = Math.hypot(x, z);
      if (r < SUMMIT_R + 10) {
        const i = iz * STRIDE + ix;
        const k = smoothstep(SUMMIT_R + 10, SUMMIT_R, r);
        HMAP[i] = HMAP[i] + (Math.min(HMAP[i], HEND) - HMAP[i]) * k;
        if (r < SUMMIT_R) { KIND[i] = 4; MASK[i] = 255; }
      }
    }
  }
  if (typeof performance !== 'undefined') GEN_MS = performance.now() - t0;
}

function sample(arr: Float32Array, x: number, z: number): number {
  const fx = (x + EXT) / CELL, fz = (z + EXT) / CELL;
  const ix = Math.min(N - 1, Math.max(0, Math.floor(fx)));
  const iz = Math.min(N - 1, Math.max(0, Math.floor(fz)));
  const tx = Math.min(1, Math.max(0, fx - ix)), tz = Math.min(1, Math.max(0, fz - iz));
  const i = iz * STRIDE + ix;
  const a = arr[i], b = arr[i + 1], c = arr[i + STRIDE], d = arr[i + STRIDE + 1];
  return (a * (1 - tx) + b * tx) * (1 - tz) + (c * (1 - tx) + d * tx) * tz;
}
function nearestIndex(x: number, z: number): number {
  const ix = Math.min(N, Math.max(0, Math.round((x + EXT) / CELL)));
  const iz = Math.min(N, Math.max(0, Math.round((z + EXT) / CELL)));
  return iz * STRIDE + ix;
}

/** Detalle fino: irregularidad de pocos centímetros. */
function detail(x: number, z: number): number {
  const onRoute = MASK[nearestIndex(x, z)] / 255;
  const k = 1 - 0.55 * onRoute;
  return ((valueNoise(x * 0.9, z * 0.9) - 0.5) * 0.08 + (valueNoise(x * 3.1 + 17, z * 3.1) - 0.5) * 0.035) * k;
}

// Resaltes: un escalón de ~22 cm de frente (cuesta abajo) que baja suave atrás.
const LEDGE_H = 0.22;
function ledgeBump(x: number, z: number): number {
  for (const l of LEDGES) {
    const dx = x - l.x, dz = z - l.z;
    if (dx * dx + dz * dz > 64) continue;
    const ux = Math.sin(l.yaw), uz = Math.cos(l.yaw); // hacia arriba de la ruta
    const along = dx * ux + dz * uz;
    const across = Math.abs(-dx * uz + dz * ux);
    if (across > l.halfWidth + 1 || along < -0.4 || along > 3) continue;
    const side = 1 - smoothstep(l.halfWidth - 0.5, l.halfWidth + 1, across);
    const prof = along < 0 ? smoothstep(-0.4, 0, along) : 1 - smoothstep(0.2, 3, along);
    return LEDGE_H * prof * side;
  }
  return 0;
}

function mountainHeight(x: number, z: number): number {
  return sample(HMAP, x, z) + detail(x, z) + ledgeBump(x, z);
}

/** Ladera de pedregal suelto fuera de la ruta: frena a la piedra que cae (1/s). */
function mountainScree(x: number, z: number): number {
  const i = nearestIndex(x, z);
  const off = 1 - MASK[i] / 255;
  const zone = ZONE[i];
  // Afuera, pedregal suelto; sobre la ruta alta, grava que también frena.
  const outside = zone >= 3 ? 2.2 : zone === 2 ? 1.2 : 0.4;
  const onRoute = zone >= 3 ? 0.85 : zone === 2 ? 0.4 : 0.12;
  return off * outside + (1 - off) * onRoute;
}

function mountainSurface(x: number, z: number): Surface {
  const i = nearestIndex(x, z);
  const kind = KIND[i];
  if (kind === 2 || kind === 4) return 'landing';
  const zone = ZONE[i];
  if (MASK[i] > 128) {
    if (zone === 1 && valueNoise(x / 9, z / 9) > 0.55) return 'gravel';
    if (zone === 2 || zone === 4) return 'rock';
    return 'dirt';
  }
  // Ladera: según la pendiente local
  const g = Math.hypot(sample(HMAP, x + 2, z) - sample(HMAP, x - 2, z), sample(HMAP, x, z + 2) - sample(HMAP, x, z - 2)) / 4;
  if (g > 0.6) return 'rock';
  if (zone === 1 && valueNoise(x / 11 + 5, z / 11) > 0.6) return 'gravel';
  return 'dirt';
}

// Paleta del documento (sRGB → aproximada en lineal por el renderer).
const C = {
  calizaSol: [0.91, 0.886, 0.831],
  calizaSombra: [0.612, 0.576, 0.518],
  tierra: [0.722, 0.525, 0.353],
  ocre: [0.788, 0.659, 0.361],
  olivo: [0.49, 0.518, 0.388],
};
function mix3(a: number[], b: number[], t: number, out: [number, number, number]) {
  out[0] = a[0] + (b[0] - a[0]) * t;
  out[1] = a[1] + (b[1] - a[1]) * t;
  out[2] = a[2] + (b[2] - a[2]) * t;
}

function mountainColor(x: number, z: number, slopeDeg: number, out: [number, number, number]): void {
  const i = nearestIndex(x, z);
  const zone = ZONE[i];
  const route = MASK[i] / 255;
  const n = fbm(x / 23, z / 23, 3);
  // Ladera: pasto seco y matorral abajo, caliza arriba y en lo empinado.
  const rocky = Math.min(1, smoothstep(24, 40, slopeDeg) + zone * 0.18);
  const veg: [number, number, number] = [0, 0, 0];
  mix3(C.ocre, C.olivo, smoothstep(0.45, 0.7, n) * (zone < 2 ? 0.8 : 0.3), veg);
  const rock: [number, number, number] = [0, 0, 0];
  mix3(C.calizaSombra, C.calizaSol, 0.35 + n * 0.5, rock);
  mix3(veg, rock, rocky, out);
  // La ruta: tierra pisada (abajo) o roca clara (arriba).
  if (route > 0) {
    const path: [number, number, number] = [0, 0, 0];
    mix3(C.tierra, C.calizaSol, Math.min(1, zone * 0.25) * 0.8, path);
    mix3(out, path, route * 0.75, out);
  }
  if (KIND[i] === 2) mix3(out, C.calizaSol, 0.15, out);
  // La paleta está en sRGB; la malla quiere lineal.
  out[0] = out[0] ** 2.2;
  out[1] = out[1] ** 2.2;
  out[2] = out[2] ** 2.2;
}

// ---------------------------------------------------------------------------
// 5. Frenos, árboles, piedritas

const OBST: Obstacle[] = [];
{
  const rr = mulberry32(23);
  for (const p of PIECES) {
    if (p.kind !== 'leg') continue;
    // Rocas grandes en el borde de afuera de cada tramo. Arriba, donde una
    // caída no tiene nada debajo, forman casi una baranda.
    const gap = p.zone >= 3 ? 4 : p.zone >= 2 ? 7 : 10;
    for (let i = 3; i < p.xs.length - 2; i += gap + Math.floor(rr() * (p.zone >= 3 ? 2 : 6))) {
      const x = p.xs[i], z = p.zs[i];
      const r = Math.hypot(x, z);
      const ox = x / r, oz = z / r; // hacia afuera (cuesta abajo)
      const off = p.halfWidth + (p.zone >= 3 ? 0.7 : 1.2) + rr() * (p.zone >= 3 ? 0.5 : 2);
      OBST.push({ kind: 'boulder', x: x + ox * off, z: z + oz * off, size: (p.zone >= 3 ? 0.8 : 0.9) + rr() * 0.6 });
    }
  }
  // Olivos y un ciprés: como mucho cinco en toda la montaña, abajo.
  const legs = PIECES.filter((p) => p.kind === 'leg' && p.zone <= 1);
  const picks = [0, 1, 2, 4].filter((k) => k < legs.length);
  for (const k of picks) {
    const p = legs[k];
    const i = Math.floor(p.xs.length * (0.3 + rr() * 0.4));
    const x = p.xs[i], z = p.zs[i];
    const r = Math.hypot(x, z);
    const side = rr() < 0.5 ? 1 : -1;
    const off = (p.halfWidth + 2 + rr() * 3) * side;
    OBST.push({ kind: 'olive', x: x + (x / r) * off, z: z + (z / r) * off, size: 0.35 });
  }
  if (legs.length > 3) {
    const p = legs[3];
    const i = Math.floor(p.xs.length / 2);
    const x = p.xs[i], z = p.zs[i], r = Math.hypot(x, z);
    OBST.push({ kind: 'cypress', x: x - (x / r) * (p.halfWidth + 3), z: z - (z / r) * (p.halfWidth + 3), size: 0.3 });
  }
}
// Los resaltes son parte del terreno (ver ledgeBump): un escalón que sigue
// la pendiente, con el frente hacia abajo.

const PEBBLE_DENS: Record<Surface, number> = { landing: 0.35, dirt: 0.7, gravel: 0.3, rock: 0.45 };

function mountainPebbles(x0: number, z0: number, x1: number, z1: number): Pebble[] {
  const out: Pebble[] = [];
  const cell = 0.8;
  for (let cz = Math.floor(z0 / cell); cz <= Math.floor(z1 / cell); cz++) {
    for (let cx = Math.floor(x0 / cell); cx <= Math.floor(x1 / cell); cx++) {
      const roll = hash2(cx * 7 + 1, cz * 13 + 5);
      if (roll > 0.75) continue; // descarte rápido
      const px = (cx + hash2(cx + 101, cz + 7)) * cell;
      const pz = (cz + hash2(cx + 33, cz + 211)) * cell;
      if (px < x0 || px > x1 || pz < z0 || pz > z1) continue;
      const i = nearestIndex(px, pz);
      if (MASK[i] < 90) continue; // solo sobre la ruta y su borde
      const dens = PEBBLE_DENS[mountainSurface(px, pz)];
      if (roll > dens) continue;
      const big = hash2(cx * 3 + 11, cz * 5 + 17) < 0.007;
      const t = hash2(cx + 59, cz + 61);
      const r = big ? 0.1 + t * 0.04 : 0.03 + t * t * 0.055;
      out.push({ x: px, z: pz, r, y: mountainHeight(px, pz) + r * 0.3 });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------

export function mountainTerrain(): TerrainDef {
  return {
    name: 'montaña',
    bounds: { xMin: -EXT, xMax: EXT, zMin: -EXT, zMax: EXT },
    heightAt: mountainHeight,
    surfaceAt: mountainSurface,
    screeAt: mountainScree,
    colorAt: mountainColor,
    obstacles: OBST,
    pebblesIn: mountainPebbles,
    start: ROUTE_START,
    landings: LANDINGS,
    progressAt: (h) => Math.min(1, Math.max(0, h / HEND)),
    fixedTime: null,
    summit: { x: 0, z: 0, y: HEND, r: SUMMIT_R },
    clouds: { bottom: ZONE_TOPS[2], top: ZONE_TOPS[3] },
    // Fin de zona → hora: media mañana, mediodía, tarde, atardecer, noche cerrada.
    timeKeys: [[0, 0], ...ZONE_TOPS.map((h, i) => [h / HEND, [0.18, 0.42, 0.62, 0.8, 1][i]] as [number, number])],
    bareHeightAt: (x, z) => {
      const r = Math.hypot(x, z);
      return r < SUMMIT_R ? HEND : bareHeight(x, z) + detail(x, z);
    },
    reachable(x, z) {
      if (Math.abs(x) > EXT - 10 || Math.abs(z) > EXT - 10) return false;
      const g = Math.hypot(mountainHeight(x + 1, z) - mountainHeight(x - 1, z), mountainHeight(x, z + 1) - mountainHeight(x, z - 1)) / 2;
      return g < Math.tan((40 * Math.PI) / 180);
    },
  };
}

export const MOUNTAIN_INFO = {
  get legs() { return LEGS.length; },
  get landings() { return LANDINGS.length; },
  get height() { return HEND; },
  get branches() { return PIECES.filter((p) => p.kind === 'branch').length; },
  get rings() { return PIECES.filter((p) => p.kind === 'ring').map((p) => Math.hypot(p.xs[0], p.zs[0])); },
  zoneTops: ZONE_TOPS,
  coneSlopeAt: coneSlope,
};
