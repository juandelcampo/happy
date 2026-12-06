// La montaña: fija, determinista.
//
// Cómo se arma:
// 1. La base (base.ts) y la subida hasta el oasis: lo de antes, un cono con
//    cornisas que giran en rellanos (se sigue armando igual, para que esa
//    parte quede idéntica; lo que venía después del oasis se descarta).
// 2. Desde el oasis, el macizo (massif.ts): el camino rodea la montaña por
//    sectores (abiertos, cerrados, al borde del vacío, paredes en zigzag), y
//    el terreno se arma primero alrededor de lo que pide cada sector.
// 3. El camino se talla encima (bancos planos de ancho variable que se
//    mezclan con la ladera en un borde suave).
// 4. Todo se precalcula en una grilla de 2 m; el detalle fino se suma al vuelo.

import {
  type Landing,
  type Obstacle,
  type Outcrop,
  type Pebble,
  RUIN_DIM,
  type RuinKind,
  type RuinPiece,
  type Surface,
  type TerrainDef,
  fbm,
  hash2,
  smoothstep,
  valueNoise,
} from './terrain.ts';
import { craterHeight, craterTint, setCraterSite } from './crater.ts';
import { P } from '../config.ts';
import { poolBed, poolHeight, poolWet, setPoolSite } from './pool.ts';
import { PLACES, groundPads } from './propPlaces.ts';
import { type Massif, SECTORS, bridgeCut, bridgeDeck, buildRoute, inGorge, massifNoise, nearBridge, nearStair, stairCut, stairDeck, geoCut, gmCut, carveAt, tunnelShelter, pillarAt, pillarNear, placePillars, PUEBLO_HOUSES, STREET_EDGE, solveMassif } from './massif.ts';
import { BASE_BOX, STRATA_AVG, STRATA_PAL, baseHeight, baseRouteDistance, blockAt, buildBase, inBase, keepBaseClear, llanoWeight, setBasePads, slotAt, strataWeight, talusAt, trailAt } from './base.ts';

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
/** Dónde terminan las zonas (m): la hora del día, las nubes y la nieve van por acá. */
export const ZONE_TOPS = [26.39, 75.17, 182, 226, 318];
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

const SUMMIT_R = 18; // radio de la explanada de la cima
// La cueva: una gruta (el modelo, caveView.ts) metida en la pared de un
// rellano. La montaña que se ve no se toca: el terreno que cae dentro del
// hueco no se dibuja (terrainMesh.ts) y adentro se pisa el piso de la gruta
// (mountainHeight). Afuera, solo se aplana la entrada.
const CAVE_LANDING = 14;
/** Medidas por dentro (m, con la escala del modelo): medio ancho, alto, largo desde la boca. */
const CAVE_IN_HALF_W = 2.9;
const CAVE_IN_H = 4.5;
const CAVE_LEN = 16.5;
/** Alto por fuera (techo de roca incluido) y cuánto asoma la boca de la pared. */
const CAVE_OUT_H = 5.4;
const CAVE_LIP = 0.6;
/** Hasta dónde (m desde la boca del modelo) se aplana la entrada; lo de adelante del modelo no se dibuja (caveView.ts): el borde lo hace la montaña. */
const CAVE_CUT = 2.4;
/** Dónde quedó: la boca en el piso (x, y, z), adelante (t) y hacia adentro (n); `len` 0 = sin cueva. */
export const CAVE = { landing: CAVE_LANDING, halfW: CAVE_IN_HALF_W, height: CAVE_IN_H, len: 0, lip: CAVE_LIP, cut: CAVE_CUT, x: 0, z: 0, y: 0, tx: 1, tz: 0, nx: 0, nz: 1 };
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

/** La ladera de antes (cono + ruido): queda donde está lo de antes (la base, la subida al oasis). */
function coneBare(x: number, z: number): number {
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

/**
 * El carácter de los tramos de la ladera, uno distinto cada uno: 'open', la
 * falda abierta (el camino se ensancha y se borra hacia afuera); 'brink', la
 * cornisa al borde del vacío (angosta, el borde neto y abajo nada);
 * 'gullies', cárcavas secas que cruzan el paso y un pedrero suelto.
 */
type LegStyle = 'open' | 'brink' | 'gullies';

interface Piece {
  kind: 'leg' | 'landing' | 'branch' | 'summit' | 'ring';
  zone: number;
  style?: LegStyle;
  xs: number[];
  zs: number[];
  hs: number[];
  halfWidth: number;
  index: number; // número de tramo o de rellano
  /** De la base (base.ts): su forma la da base.ts, no el tallado de acá. */
  base?: boolean;
  /** Del macizo nuevo (massif.ts): su sector. */
  sector?: number;
  /** Otro camino (se talla, pero no es la ruta). */
  alt?: boolean;
}

const PIECES: Piece[] = [];
export const LANDINGS: (Landing & { zone: number; h: number })[] = [];
const LEDGES: { x: number; z: number; yaw: number; halfWidth: number }[] = [];

{
  const rr = mulberry32(11);
  let theta = THETA0 - 0.05;
  let r = R0 - 20;
  let h = coneBare(r * Math.cos(theta), r * Math.sin(theta));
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

// La ladera: en orden de subida, con cárcavas, al borde, abierta. (Las
// cárcavas, en el primero: abajo tiene la pared de la base, que no se corta.)
{
  const styles: LegStyle[] = ['gullies', 'brink', 'open'];
  PIECES.filter((p) => p.kind === 'leg' && p.zone === 1).forEach((p, k) => {
    p.style = styles[k];
    if (p.style === 'brink') p.halfWidth = 3.8;
  });
}

// La base (base.ts): el llano, el pie del muro y la ranura reemplazan a los
// tramos de abajo del zigzag. Llega al rellano donde empieza la ladera; los
// dos rellanos de la base ocupan el lugar de los dos de antes (los números
// de los rellanos de arriba no cambian). Las piezas de antes quedan
// anotadas: los frenos de la ruta se reparten igual que antes (mismo azar).
const ORIG_PIECES = PIECES.slice();
const REMOVED = new Set<Piece>();
{
  const keepFrom = PIECES.findIndex((p) => p.kind === 'landing' && p.index === 2);
  const L2 = PIECES[keepFrom];
  for (const p of PIECES.slice(0, keepFrom)) REMOVED.add(p);
  setBasePads(groundPads());
  // Donde van las cosas del camino no cae ningún bloque.
  keepBaseClear(PLACES.flatMap((p) => ('x' in p.at ? [[p.at.x, p.at.z, Math.max(p.block ?? 0, p.size * 0.6) + 3] as [number, number, number]] : [])));
  const built = buildBase({ x: L2.xs[0], z: L2.zs[0], h: L2.hs[0] }, DS);
  let li = 0, gi = 0;
  const fresh: Piece[] = built.pieces.map((b) => ({
    kind: b.kind, zone: 0, xs: b.xs, zs: b.zs, hs: b.hs, halfWidth: b.halfWidth, index: b.kind === 'landing' ? li++ : gi++, base: true,
  }));
  PIECES.splice(0, keepFrom, ...fresh);
  LANDINGS.splice(0, 2, ...built.landings.map((l) => ({ ...l, zone: 0 })));
}

// El macizo nuevo (massif.ts): desde el oasis, el camino rodea la montaña.
// De lo de antes queda la base y la subida hasta el oasis; lo demás (el
// zigzag, los anillos, la cima) se va.
const OASIS_LANDING = 4;
let MASSIF: Massif;
/** Donde termina el sin salida de los túneles: ahí, en la pared, la cueva. */
let CAVE_SITE: { x: number; z: number; h: number; nx: number; nz: number } | null = null;
{
  const cut = PIECES.findIndex((p) => p.kind === 'landing' && !p.base && p.index === OASIS_LANDING) + 1;
  for (const p of PIECES.slice(cut)) REMOVED.add(p);
  PIECES.length = cut;
  LANDINGS.length = OASIS_LANDING + 1;
  LEDGES.length = 0;
  // Lo de antes, para que el macizo lo respete (celdas de 16 m).
  const KB = new Map<number, number[]>();
  const kk = (bx: number, bz: number) => (bx + 100) * 1000 + bz + 100;
  for (const p of PIECES)
    for (let i = 0; i < p.xs.length; i++) {
      const key = kk(Math.floor(p.xs[i] / 16), Math.floor(p.zs[i] / 16));
      let a = KB.get(key);
      if (!a) KB.set(key, (a = []));
      a.push(p.xs[i], p.zs[i]);
    }
  const keepAt = (x: number, z: number) => {
    if (x > BASE_BOX.x0 - 10 && x < BASE_BOX.x1 + 10 && z > BASE_BOX.z0 - 10 && z < BASE_BOX.z1 + 10) return true;
    const bx = Math.floor(x / 16), bz = Math.floor(z / 16);
    for (let dz = -2; dz <= 2; dz++)
      for (let dx = -2; dx <= 2; dx++) {
        const a = KB.get(kk(bx + dx, bz + dz));
        if (a) for (let i = 0; i < a.length; i += 2) if ((a[i] - x) ** 2 + (a[i + 1] - z) ** 2 < 28 * 28) return true;
      }
    return false;
  };
  const last = PIECES[cut - 1], k = last.xs.length - 1;
  const route = buildRoute({ x: last.xs[k], z: last.zs[k], h: last.hs[k] }, DS);
  let legI = 100;
  for (const rp of route) {
    const p: Piece = { kind: rp.kind, zone: zoneForHeight(rp.hs[0]), style: rp.style, xs: rp.xs, zs: rp.zs, hs: rp.hs, halfWidth: rp.halfWidth, index: legI++, sector: rp.sector, alt: rp.alt };
    PIECES.push(p);
    if (rp.kind === 'landing' && rp.rest) {
      const mid = Math.floor(p.xs.length / 2), e = p.xs.length - 1;
      const tx = p.xs[e] - p.xs[mid], tz = p.zs[e] - p.zs[mid];
      p.index = LANDINGS.length;
      LANDINGS.push({ name: `Rellano ${LANDINGS.length + 1} · ${rp.rest}`, x: p.xs[mid], z: p.zs[mid], yaw: Math.atan2(-tx, -tz), zone: p.zone, h: p.hs[mid] });
    }
    if (rp.kind === 'branch') {
      const e = p.xs.length - 1, dx = p.xs[e] - p.xs[e - 1], dz = p.zs[e] - p.zs[e - 1], l = Math.hypot(dx, dz) || 1;
      CAVE_SITE = { x: p.xs[e], z: p.zs[e], h: p.hs[e], nx: dx / l, nz: dz / l };
    }
  }
  // La cima: del final del camino al centro.
  const main = PIECES.filter((p) => p.sector && !p.alt && p.kind !== 'branch');
  const end = main[main.length - 1], e = end.xs.length - 1;
  HEND = end.hs[e];
  const sum: Piece = { kind: 'summit', zone: 4, xs: [], zs: [], hs: [], halfWidth: SUMMIT_R, index: 0 };
  const ns = Math.max(2, Math.round(Math.hypot(end.xs[e], end.zs[e]) / DS));
  for (let i = 0; i <= ns; i++) {
    sum.xs.push(end.xs[e] * (1 - i / ns));
    sum.zs.push(end.zs[e] * (1 - i / ns));
    sum.hs.push(HEND);
  }
  PIECES.push(sum);
  placePillars(route);
  MASSIF = solveMassif(
    route.map((r) => r),
    { summit: { x: 0, z: 0, h: HEND, r: SUMMIT_R }, keepAt, keepHeight: coneBare, plain: coneBare },
  );
}

/** Ladera sin tallar: el macizo (massif.ts), y el cono de antes donde está lo de antes. */
export function bareHeight(x: number, z: number): number {
  // Afuera, el llano de antes.
  const out = smoothstep(468, 478, Math.hypot(x, z));
  const k = Math.max(out, MASSIF.keep(x, z));
  const cone = k > 0 ? coneBare(x, z) : 0;
  if (k >= 1) return cone;
  const m = MASSIF.base(x, z) + massifNoise(x, z, MASSIF.routeDist(x, z));
  return m + (cone - m) * k;
}

/** Hasta dónde, del lado de afuera, la ladera baja desde el borde del tramo (m). */
const FALL_REACH = 30;
/** Cuánto baja hacia afuera, por metro, después del borde (la falda, el vacío). */
const FALL: Record<LegStyle, number> = { open: 0.32, brink: 1.35, gullies: 0.55 };
/** Las cárcavas: dónde cruzan el tramo (fracción del largo), medio ancho y hondura (m). */
const GULLIES = [
  { at: 0.3, half: 5.5, depth: 0.8 },
  { at: 0.72, half: 6, depth: 0.7 },
];
/** El pedrero: entre qué fracciones del tramo de las cárcavas. */
const SCREE: [number, number] = [0.44, 0.58];

/** Medio ancho, transición de cada lado y lomo, en el punto `sAlong` (m) del tramo. */
function legShape(p: Piece, sAlong: number, outer: boolean): { hw: number; band: number; berm: number; taper: number } {
  const len = (p.xs.length - 1) * DS;
  // Cerca de los rellanos, el tramo es el de siempre (ahí se une).
  const taper = smoothstep(0, 12, sAlong) * smoothstep(0, 12, len - sAlong);
  let hw = p.halfWidth, band = BAND, berm = BERM_H;
  if (p.style === 'open') {
    const widen = 5 * smoothstep(0.25, 0.75, valueNoise(sAlong / 16 + p.index * 13.7, 3.1)) * taper;
    hw += outer ? widen : widen * 0.25;
    band += (outer ? 6 : 2) * taper;
    // El lomo de afuera, de a ratos: lo que queda es la falda.
    berm *= 1 - taper * smoothstep(0.3, 0.6, valueNoise(sAlong / 9 + p.index * 3.3, 8.2));
  } else if (p.style === 'brink' && outer) {
    band = BAND - 2.5 * taper;
    berm *= 1 - 0.3 * taper;
  }
  return { hw, band, berm, taper };
}

/** Hondura de las cárcavas en el punto `sAlong` del tramo (0 fuera de ellas). */
function gullyDepth(p: Piece, sAlong: number): number {
  const len = (p.xs.length - 1) * DS;
  let g = 0;
  for (const c of GULLIES) {
    const u = Math.abs(sAlong - c.at * len) / c.half;
    if (u < 1) g = Math.max(g, c.depth * 0.5 * (1 + Math.cos(Math.PI * u)));
  }
  return g;
}

export const ROUTE_START = (() => {
  const p = PIECES[0];
  const x = p.xs[2], z = p.zs[2];
  const tx = p.xs[3] - p.xs[1], tz = p.zs[3] - p.zs[1];
  return { x, z, yaw: Math.atan2(-tx, -tz) };
})();
// La piedra cae ahí, viniendo desde la cima hacia el llano (meteor.ts).
{
  const r = Math.hypot(ROUTE_START.x, ROUTE_START.z) || 1;
  setCraterSite({ x: ROUTE_START.x, z: ROUTE_START.z, ux: ROUTE_START.x / r, uz: ROUTE_START.z / r });
}
// La poza del oasis: donde propPlaces pone el agua (`pool`), con el mismo
// marco que usa ahí (adelante: la subida; n: hacia el eje, a lo largo de la
// pared del fondo del rellano).
{
  const p = PLACES.find((q) => q.pool && 'landing' in q.at);
  const at = p?.at as { landing: number; a: number; c: number } | undefined;
  const L = at && LANDINGS[at.landing];
  if (at && L) {
    const tx = -Math.sin(L.yaw), tz = -Math.cos(L.yaw);
    let nx = -L.x, nz = -L.z;
    const along = nx * tx + nz * tz;
    nx -= tx * along;
    nz -= tz * along;
    const l = Math.hypot(nx, nz) || 1;
    nx /= l;
    nz /= l;
    setPoolSite({ x: L.x + tx * at.a + nx * at.c, z: L.z + tz * at.a + nz * at.c, y: L.h, nx, nz, wx: -tx, wz: -tz });
  }
}

/** Puntos de la ruta viable en orden (para el jugador simulado). */
export function routePolyline(): { x: number; z: number; h: number; kind: string }[] {
  const out: { x: number; z: number; h: number; kind: string }[] = [];
  for (const p of PIECES) {
    if (p.kind === 'branch' || p.kind === 'ring' || p.alt) continue;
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
/** El suelo sin la base (el cono y sus tramos): base.ts arma la base encima, con más detalle que la grilla. */
const GROUND = new Float32Array(STRIDE * STRIDE);
const MASK = new Uint8Array(STRIDE * STRIDE); // 0..255: cuánto es ruta
const KIND = new Uint8Array(STRIDE * STRIDE); // 0 ladera, 1 tramo, 2 rellano, 3 sin salida, 4 cima
const ZONE = new Uint8Array(STRIDE * STRIDE);
/** Lo que baja cada cresta en el dibujo (≤ 0; sculptRock, 3). */
const CREST = new Float32Array(STRIDE * STRIDE);
/** Lo que baja lo convexo de toda la montaña en el dibujo (≤ 0; sculptRock, 4), × P.terrainRound. */
const ROUND = new Float32Array(STRIDE * STRIDE);
const SCREE_CELL = new Uint8Array(STRIDE * STRIDE); // 1: pedrero suelto (la ladera)
const GULLY_CELL = new Uint8Array(STRIDE * STRIDE); // hondura de la cárcava (cm)

// Índice espacial de segmentos
const BUCKET = 16;
const buckets = new Map<number, number[]>(); // celda → [pieza, segmento, ...]
const bkey = (bx: number, bz: number) => (bx + 1000) * 4000 + (bz + 1000);
PIECES.forEach((p, pi) => {
  // Los de la ladera llegan más lejos: afuera, la falda baja desde su borde.
  // Sus vecinos también: su pared no tiene que quedar debajo de esa falda.
  const reach = p.style ? p.halfWidth + FALL_REACH + 2 : p.zone <= 1 ? p.halfWidth + 21 : p.halfWidth + BAND;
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

function carve(x: number, z: number): { h: number; mask: number; kind: number; zone: number; scree?: boolean; gully?: number } {
  let bare = bareHeight(x, z);
  const arr = buckets.get(bkey(Math.floor(x / BUCKET), Math.floor(z / BUCKET)));
  if (!arr) return { h: bare, mask: 0, kind: 0, zone: zoneForHeight(bare) };
  // Por pieza: el segmento más cercano (y a qué distancia).
  const near = new Map<number, { d: number; i: number; t: number }>();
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
    const cur = near.get(pi);
    if (!cur || d < cur.d) near.set(pi, { d, i, t });
  }
  // Por pieza: la altura de la ruta en ese punto y cómo se mezcla.
  const best = new Map<number, { d: number; h: number; w: number; band: number; branchK: number; fall: number; floor: number; gully: number; scree: boolean }>();
  for (const [pi, { d, i, t }] of near) {
    const p = PIECES[pi];
    const flat = p.kind === 'landing' || p.kind === 'summit';
    const px = p.xs[i] + (p.xs[i + 1] - p.xs[i]) * t, pz = p.zs[i] + (p.zs[i + 1] - p.zs[i]) * t;
    const outer = x * x + z * z > px * px + pz * pz;
    let h = p.hs[i] + (p.hs[i + 1] - p.hs[i]) * t;
    const hc = h;
    let hw = p.halfWidth, band = BAND, berm = BERM_H, fall = Infinity, gully = 0, scree = false;
    if (p.style) {
      const sAlong = (i + t) * DS;
      const sh = legShape(p, sAlong, outer);
      hw = sh.hw;
      band = sh.band;
      berm = sh.berm;
      // Afuera, la ladera no sube por encima de un plano que baja desde el
      // borde: se ve el vacío, la falda, el desierto (no una zanja).
      if (outer && sh.taper > 0 && d < hw + FALL_REACH) {
        fall = hc - FALL[p.style] * Math.max(0, d - hw - 0.8) + (1 - sh.taper) * 60 + 60 * smoothstep(FALL_REACH - 8, FALL_REACH, d - hw);
      }
      if (p.style === 'gullies') {
        gully = gullyDepth(p, sAlong) * (1 - smoothstep(hw + 4, hw + 16, d));
        const f = sAlong / ((p.xs.length - 1) * DS);
        // El borde del pedrero, deshilachado.
        const edge = (valueNoise(x / 3.1 + 4, z / 3.1 - 2) - 0.5) * 0.08;
        scree = f > SCREE[0] + edge && f < SCREE[1] - edge && d < hw + 2.5;
      }
    }
    // Cornisa inclinada hacia la montaña (la piedra que se escapa va contra la
    // pared, no al vacío) y lomo en el borde de afuera.
    if (p.kind === 'leg' || p.kind === 'branch' || p.kind === 'ring') {
      const tilt = Math.tan(((p.zone >= 2 ? 6 : 3) * Math.PI) / 180);
      h += (outer ? 1 : -1) * Math.min(d, hw) * tilt;
      if (outer) {
        const u = (d - (hw - 0.4)) / 1.1;
        if (u > -1 && u < 1) h += berm * (1 - u * u);
      }
    }
    // Lo que la falda de otro tramo no puede bajar: este tramo y su pared,
    // que sube por lo menos hasta 6 m sobre él (lo de más arriba sí se
    // corta: de ahí se ve por encima). Los rellanos, de cualquier lado.
    let floor = -Infinity;
    if (p.kind !== 'summit' && p.kind !== 'ring') {
      if (d <= hw + 0.5) floor = hc + 0.6;
      // La pared de la base no se toca: ahí caen los desprendimientos (rockfall.ts).
      else if (!outer && d < hw + 20 && p.zone === 0) floor = Infinity;
      else if ((!outer && d < hw + 20) || (flat && d < hw + 8)) floor = hc + 0.6 + Math.min(6, 0.8 * (d - hw - 0.5));
    }
    best.set(pi, { d, h, w: hw, band, floor, branchK: p.kind === 'branch' ? smoothstep(4, 7, i + t) * 0.98 + 0.02 : 1, fall, gully, scree });
  }
  // La ladera baja hacia afuera de sus tramos; las cárcavas bajan todo.
  let gully = 0, scree = false, lim = Infinity, floor = -Infinity;
  for (const b of best.values()) {
    if (b.fall < lim) lim = b.fall;
    if (b.floor > floor) floor = b.floor;
    if (b.gully > gully) gully = b.gully;
    scree ||= b.scree;
  }
  if (lim < Infinity) bare = Math.min(bare, Math.max(lim, floor));
  let sw = 0, sh = 0, m = 0, kind = 0, zone = 0, kw = -1;
  for (const [pi, b] of best) {
    const w = 1 - smoothstep(b.w, b.w + b.band, b.d);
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
  if (sw <= 0) return { h: bare - gully, mask: 0, kind: 0, zone: zoneForHeight(bare), gully };
  const hb = sh / sw;
  return { h: bare + (hb - bare) * m - gully, mask: m, kind, zone, scree, gully };
}

function zoneForHeight(h: number): number {
  for (let i = 0; i < ZONE_TOPS.length; i++) if (h < ZONE_TOPS[i]) return i;
  return ZONES.length - 1;
}

// La roca de Doré (sculptRock, más abajo): antes de generar, que la usa.
/** m que abarca una repetición de la textura de pared (P.doreCliffScale). */
export const ROCK_TILE = 30;
/** Las cornisas de marble_cliff_03: fracción de la repetición, desde abajo. */
const STRATA = [0.242, 0.539, 0.828];
const ROUND_SIGMA = 4; // celdas: el tamaño de "alrededor"
const ROUND_LIFT = 2; // m que puede sobresalir antes de recortarse
const TERRACE_AMT = 0.9;
const CREST_ROUND = 1.5; // cuánto baja lo convexo hacia el promedio de alrededor, por pasada
const CREST_DROP = 1.2; // m: lo más que baja una cresta
const ROUND_PASSES = 24; // el pulido: pasadas (hasta que los cantos quedan con su radio)
const ROUND_R = 7; // m: radio de los cantos con P.terrainRound = 2 (el dibujo toma la mitad con 1)
const ROUND_DROP = 2; // m: lo más que baja un canto (en una pared alta, solo el borde)
const ROUND_FILL = 1.5; // m: lo más que se llena un rincón

export let GEN_MS = 0;
export const MASSIF_MS = () => MASSIF.ms;
{
  const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
  for (let iz = 0; iz <= N; iz++) {
    const z = -EXT + iz * CELL;
    for (let ix = 0; ix <= N; ix++) {
      const x = -EXT + ix * CELL;
      const c = carve(x, z);
      const i = iz * STRIDE + ix;
      GROUND[i] = c.h;
      HMAP[i] = baseHeight(x, z, c.h);
      MASK[i] = Math.round(c.mask * 255);
      KIND[i] = c.kind;
      ZONE[i] = c.zone;
      SCREE_CELL[i] = c.scree ? 1 : 0;
      GULLY_CELL[i] = Math.round(Math.min(2.55, c.gully ?? 0) * 100);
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
  sculptRock();
  carveCave();
  flattenPads();
  if (typeof performance !== 'undefined') GEN_MS = performance.now() - t0;
}

/**
 * La roca de los grabados de Doré, lejos de la ruta. Primero las puntas: lo
 * que sobresale mucho de su alrededor (picos, aristas, las pirámides donde la
 * falda de un tramo corta la pared del otro) se recorta a la forma suave de
 * alrededor, y quedan masas redondeadas. Después las paredes empinadas se
 * vuelven escalones (repisa y frente casi a pique) a las alturas de las
 * cornisas de la textura de pared (terrainMesh.ts): el dibujo y la forma
 * coinciden. No se toca: la ruta y unos metros a cada lado, las paredes del
 * desierto (ahí caen los desprendimientos, rockfall.ts), la cueva y la cima.
 */
/** Escalones: cada tramo entre dos cornisas es repisa abajo y frente arriba. */
function terrace(h: number): number {
  const k = Math.floor(h / ROCK_TILE);
  let lo = 0, hi = 0;
  for (let j = -1; j < STRATA.length; j++) {
    lo = (k + (j < 0 ? STRATA[STRATA.length - 1] - 1 : STRATA[j])) * ROCK_TILE;
    hi = (k + (j + 1 < STRATA.length ? STRATA[j + 1] : STRATA[0] + 1)) * ROCK_TILE;
    if (h < hi) break;
  }
  const f = (h - lo) / (hi - lo);
  return lo + (hi - lo) * smoothstep(0.45, 1, f);
}

/** 0 en la caja de la base, 1 a 30 m de ella o más. */
function baseClear(x: number, z: number): number {
  const B = BASE_BOX;
  const dx = Math.max(B.x0 - x, 0, x - B.x1), dz = Math.max(B.z0 - z, 0, z - B.z1);
  return smoothstep(0, 30, Math.hypot(dx, dz));
}

function sculptRock(): void {
  const n = STRIDE * STRIDE;
  // Distancia a la ruta (m), la zona y la altura de su punto más cercano
  // (chamfer: una pasada hacia adelante y una hacia atrás).
  const dist = new Float32Array(n).fill(1e9);
  const zone = new Uint8Array(n);
  const routeH = new Float32Array(n);
  // La ruta es lo que es ruta más que ladera; la cola de la franja de
  // transición ya es la pared que sube (ahí también quedaban puntas).
  for (let i = 0; i < n; i++) if (MASK[i] >= 128) { dist[i] = 0; zone[i] = ZONE[i]; routeH[i] = HMAP[i]; }
  const D1 = CELL, D2 = CELL * Math.SQRT2;
  const pass = (fwd: boolean) => {
    const s = fwd ? 1 : -1;
    // Vecinos ya vistos en esta pasada: el de atrás en la fila y tres de la fila anterior.
    const off = [-s, -s * STRIDE, -s * STRIDE - s, -s * STRIDE + s];
    const cost = [D1, D1, D2, D2];
    for (let iz = fwd ? 0 : N; fwd ? iz <= N : iz >= 0; iz += s)
      for (let ix = fwd ? 0 : N; fwd ? ix <= N : ix >= 0; ix += s) {
        const i = iz * STRIDE + ix;
        let d = dist[i], j = -1;
        for (let k = 0; k < 4; k++) {
          const jx = ix + (k === 0 ? -s : k === 2 ? -s : k === 3 ? s : 0);
          const jz = iz - (k === 0 ? 0 : s);
          if (jx < 0 || jx > N || jz < 0 || jz > N) continue;
          const c = dist[i + off[k]] + cost[k];
          if (c < d) { d = c; j = i + off[k]; }
        }
        if (j >= 0) { dist[i] = d; zone[i] = zone[j]; routeH[i] = routeH[j]; }
      }
  };
  pass(true);
  pass(false);
  const cave = CAVE_SITE;
  const r0 = SUMMIT_R + 25, r1 = SUMMIT_R + 45;
  // Cuánto se toca cada celda: las puntas, hasta casi el borde de la ruta
  // (las crestas entre dos tramos del zigzag tienen ruta a los dos lados);
  // los escalones, un poco más lejos.
  const weight = new Float32Array(n), roundW = new Float32Array(n), crestW = new Float32Array(n);
  for (let iz = 0; iz <= N; iz++)
    for (let ix = 0; ix <= N; ix++) {
      const i = iz * STRIDE + ix;
      const di = dist[i];
      if (di < 0.5) continue;
      const x = -EXT + ix * CELL, z = -EXT + iz * CELL;
      let w = (1 - MASK[i] / 255) ** 2;
      if (cave) w *= smoothstep(35, 50, Math.sqrt((x - cave.x) ** 2 + (z - cave.z) ** 2));
      w *= smoothstep(r0, r1, Math.sqrt(x * x + z * z));
      // La base no se toca: tiene su propia forma (base.ts), y en su caja se
      // dibuja desde GROUND, no desde acá.
      w *= baseClear(x, z);
      if (w <= 0) continue;
      // Las crestas: lo que está bien por encima de la ruta (el borde de
      // afuera de la cornisa, no), también en el desierto: solo se dibuja.
      crestW[i] = w * smoothstep(0.5, 3, di) * smoothstep(4, 6, HMAP[i] - routeH[i]);
      if (zone[i] === 0) w *= smoothstep(40, 60, di);
      if (w <= 0) continue;
      roundW[i] = w * smoothstep(0.5, 3, di);
      weight[i] = w * smoothstep(1.5, 7, di);
    }
  // Lo de alrededor: tres desenfoques de caja seguidos (casi un gaussiano
  // de ROUND_SIGMA celdas), con suma corrida: no depende del radio.
  const blur = Float32Array.from(HMAP);
  const tmp = new Float32Array(n);
  const R = Math.round(Math.sqrt((4 * ROUND_SIGMA * ROUND_SIGMA) / 3 + 0.25) - 0.5) || 1;
  const box = (src: Float32Array, dst: Float32Array, step: number, lineStep: number) => {
    const inv = 1 / (2 * R + 1);
    for (let L = 0; L <= N; L++) {
      const base = L * lineStep;
      let acc = src[base] * (R + 1);
      for (let k = 1; k <= R; k++) acc += src[base + Math.min(N, k) * step];
      for (let k = 0; k <= N; k++) {
        dst[base + k * step] = acc * inv;
        acc += src[base + Math.min(N, k + R + 1) * step] - src[base + Math.max(0, k - R) * step];
      }
    }
  };
  for (let it = 0; it < 3; it++) {
    box(blur, tmp, 1, STRIDE);
    box(tmp, blur, STRIDE, 1);
  }
  // Cerca de la ruta, la pared de al lado no baja de 6 m sobre ella (como
  // la deja carve: no se ve por encima de lo que no hay que ver).
  const keep = (i: number, was: number, h: number) =>
    dist[i] < 22 && h < was ? Math.max(h, Math.min(was, routeH[i] + 6.6)) : h;
  // 1. Las puntas, recortadas con un mínimo suave (sin dejar otra arista).
  for (let i = 0; i < n; i++) {
    const w = roundW[i];
    if (w <= 0) continue;
    const a = HMAP[i], b = blur[i] + ROUND_LIFT;
    const kk = 3;
    const hh = Math.max(0, Math.min(1, 0.5 + (0.5 * (b - a)) / kk));
    const smin = b + (a - b) * hh - kk * hh * (1 - hh);
    HMAP[i] = keep(i, a, a + (smin - a) * w);
  }
  // 2. Escalones en lo empinado (la pendiente, de antes de escalonar).
  tmp.set(HMAP);
  for (let iz = 1; iz < N; iz++)
    for (let ix = 1; ix < N; ix++) {
      const i = iz * STRIDE + ix;
      const w = weight[i];
      if (w <= 0) continue;
      const g = Math.hypot(tmp[i + 1] - tmp[i - 1], tmp[i + STRIDE] - tmp[i - STRIDE]) / (2 * CELL);
      const k = smoothstep(0.7, 1.15, g) * w * TERRACE_AMT;
      if (k > 0) HMAP[i] = keep(i, tmp[i], tmp[i] + (terrace(tmp[i]) - tmp[i]) * k);
    }
  // 3. El borde de arriba de las paredes, redondeado: subía a pique y se
  // aplanaba en un metro, y la malla (un vértice por metro, la grilla de 2 m)
  // partía esa arista en diagonal en dientes. Lo que sobresale de sus
  // vecinos (lo convexo) baja hacia el promedio; lo cóncavo, el pie de la
  // pared y las repisas, no se toca. Baja a lo sumo CREST_DROP: la pared
  // sigue tapando lo que tapaba. Solo en el dibujo (CREST): los
  // desprendimientos eligen su pared y nacen detrás de la cresta de la
  // física, y eso no cambia.
  const round = Float32Array.from(HMAP);
  for (let it = 0; it < 3; it++) {
    tmp.set(round);
    for (let iz = 1; iz < N; iz++)
      for (let ix = 1; ix < N; ix++) {
        const i = iz * STRIDE + ix;
        const w = crestW[i];
        if (w <= 0) continue;
        const avg =
          (4 * tmp[i] + 2 * (tmp[i - 1] + tmp[i + 1] + tmp[i - STRIDE] + tmp[i + STRIDE]) +
            tmp[i - STRIDE - 1] + tmp[i - STRIDE + 1] + tmp[i + STRIDE - 1] + tmp[i + STRIDE + 1]) / 16;
        const e = tmp[i] - avg;
        if (e > 0) round[i] = Math.max(HMAP[i] - CREST_DROP, tmp[i] - e * CREST_ROUND * w);
      }
  }
  for (let i = 0; i < n; i++) CREST[i] = round[i] - HMAP[i];
  // 4. Toda la montaña, pulida: los cantos. Las caras (planas o apenas
  // curvas) quedan como están; solo se recorta lo más filoso que un canto
  // de radio ROUND_R: las aristas y las puntas bajan lo justo para quedar
  // redondeadas, y los rincones hacia adentro (lejos de la ruta) se llenan
  // con la misma curva. Con la grilla de 2 m y el promedio de 3×3, lo que
  // sobresale del promedio en una curva de radio R es ~1/R (en una punta,
  // el doble). Ni la ruta ni el borde de afuera de la cornisa. Solo en el
  // dibujo: ROUND guarda el canto más redondo (P.terrainRound = 2) y el
  // dibujo toma una parte. Los cortes tallados se aplican después: sus
  // aristas quedan.
  const wear = Float32Array.from(round);
  const wearW = new Float32Array(n), fillW = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const di = dist[i];
    if (di < 0.5) continue;
    const iz = Math.floor(i / STRIDE), ix = i - iz * STRIDE;
    const x = -EXT + ix * CELL, z = -EXT + iz * CELL;
    const w = (1 - MASK[i] / 255) ** 2 * smoothstep(0.5, 3, di) * baseClear(x, z);
    wearW[i] = w * Math.max(smoothstep(1.5, 4, HMAP[i] - routeH[i]), smoothstep(12, 25, di));
    // Llenar un rincón levanta lo que se ve: lejos de donde se pisa.
    fillW[i] = w * smoothstep(8, 16, di);
  }
  const eMax = 1 / ROUND_R;
  // Solo donde todavía cambia algo (y sus vecinos): la primera pasada, todo.
  let active: number[] = [];
  for (let iz = 1; iz < N; iz++) for (let ix = 1; ix < N; ix++) active.push(iz * STRIDE + ix);
  const mark = new Uint32Array(n);
  for (let it = 0; it < ROUND_PASSES && active.length; it++) {
    tmp.set(wear);
    const next: number[] = [];
    for (const i of active) {
      if (wearW[i] <= 0 && fillW[i] <= 0) continue;
      const avg =
        (4 * tmp[i] + 2 * (tmp[i - 1] + tmp[i + 1] + tmp[i - STRIDE] + tmp[i + STRIDE]) +
          tmp[i - STRIDE - 1] + tmp[i - STRIDE + 1] + tmp[i + STRIDE - 1] + tmp[i + STRIDE + 1]) / 16;
      const e = tmp[i] - avg;
      let h = tmp[i];
      if (e > eMax && wearW[i] > 0) h = Math.max(round[i] - ROUND_DROP, tmp[i] - 0.5 * (e - eMax) * wearW[i]);
      else if (e < -eMax && fillW[i] > 0) h = Math.min(round[i] + ROUND_FILL, tmp[i] - 0.5 * (e + eMax) * fillW[i]);
      if (Math.abs(h - tmp[i]) < 0.005) continue;
      wear[i] = h;
      for (const o of [0, -1, 1, -STRIDE, STRIDE, -STRIDE - 1, -STRIDE + 1, STRIDE - 1, STRIDE + 1]) {
        const j = i + o, jz = Math.floor(j / STRIDE), jx = j - jz * STRIDE;
        if (jz < 1 || jz >= N || jx < 1 || jx >= N || mark[j] === it + 1) continue;
        mark[j] = it + 1;
        next.push(j);
      }
    }
    active = next;
  }
  for (let i = 0; i < n; i++) ROUND[i] = wear[i] - round[i];
}

/**
 * La boca de la cueva: hacia la pared desde el rellano, donde la ladera ya
 * tapa el techo de la gruta; un poco más afuera, para que asome el labio.
 * Adelante se aplana la entrada (de eso sí queda marca en la montaña).
 */
function carveCave(): void {
  const S = CAVE_SITE;
  if (!S) return;
  // Hacia la pared: para donde iba el sin salida; t, de costado.
  const nx = S.nx, nz = S.nz, tx = -nz, tz = nx;
  let c = 0;
  while (c < 30 && sample(HMAP, S.x + nx * c, S.z + nz * c) - S.h < CAVE_OUT_H) c += 0.25;
  c -= CAVE_LIP;
  const mx = S.x + nx * c, mz = S.z + nz * c;
  const L = { h: S.h };
  Object.assign(CAVE, { x: mx, z: mz, y: S.h, tx, tz, nx, nz, len: CAVE_LEN });
  for (let iz = Math.floor((mz - 12 + EXT) / CELL); iz <= Math.ceil((mz + 12 + EXT) / CELL); iz++)
    for (let ix = Math.floor((mx - 12 + EXT) / CELL); ix <= Math.ceil((mx + 12 + EXT) / CELL); ix++) {
      const x = -EXT + ix * CELL, z = -EXT + iz * CELL;
      const u = (x - mx) * tx + (z - mz) * tz, v = (x - mx) * nx + (z - mz) * nz;
      // La entrada: de la boca hacia afuera, del ancho de la gruta.
      // (hasta un poco adentro: con celdas de 2 m, la pared se levantaría delante de la boca)
      if (v > CAVE_CUT || v < -8) continue;
      const k = (1 - smoothstep(CAVE_IN_HALF_W, CAVE_IN_HALF_W + 2.5, Math.abs(u))) * (1 - smoothstep(-6, -8, v));
      const i = iz * STRIDE + ix;
      if (k > 0 && HMAP[i] > L.h) HMAP[i] += (L.h - HMAP[i]) * k;
      if (k > 0.5) {
        KIND[i] = 2;
        MASK[i] = 255;
      }
    }
}

/**
 * Debajo de las cosas grandes (la casa, el auto) el piso se aplana a su
 * altura media, con un borde suave: no quedan enterradas de un lado ni
 * flotando del otro.
 */
function flattenPads(): void {
  for (const p of groundPads()) {
    if (inBase(p.x, p.z)) continue; // la base los aplana ella (base.ts)
    const R = p.r + 4;
    let sum = 0, n = 0;
    for (let a = 0; a < 12; a++)
      for (const f of [0, 0.5, 1]) {
        sum += sample(HMAP, p.x + Math.cos(a * 0.5236) * p.r * f, p.z + Math.sin(a * 0.5236) * p.r * f);
        n++;
      }
    const h = sum / n;
    for (let iz = Math.floor((p.z - R + EXT) / CELL); iz <= Math.ceil((p.z + R + EXT) / CELL); iz++)
      for (let ix = Math.floor((p.x - R + EXT) / CELL); ix <= Math.ceil((p.x + R + EXT) / CELL); ix++) {
        const d = Math.hypot(-EXT + ix * CELL - p.x, -EXT + iz * CELL - p.z);
        const k = 1 - smoothstep(p.r, R, d);
        if (k <= 0) continue;
        const i = iz * STRIDE + ix;
        HMAP[i] += (h - HMAP[i]) * k;
      }
  }
}

/** El piso de la gruta si (x, z) está adentro; si no, null. */
export function caveFloorAt(x: number, z: number): number | null {
  if (!CAVE.len) return null;
  const u = (x - CAVE.x) * CAVE.tx + (z - CAVE.z) * CAVE.tz, v = (x - CAVE.x) * CAVE.nx + (z - CAVE.z) * CAVE.nz;
  // La boca es más angosta que adentro.
  const hw = Math.min(CAVE.halfW, 1.7 + Math.max(0, v) * 0.6);
  if (v < -0.3 || v > CAVE.len || Math.abs(u) > hw) return null;
  return CAVE.y;
}

function sample(arr: ArrayLike<number>, x: number, z: number): number {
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

// Rellanos (y cima) como 0..255, para apagar el desnivel de la ruta en ellos.
const FLAT = new Uint8Array(STRIDE * STRIDE);
for (let i = 0; i < FLAT.length; i++) FLAT[i] = KIND[i] === 2 || KIND[i] === 4 ? 255 : 0;

/** Cuánto es rellano en este punto (0..1), suavizado unos metros. */
function flatness(x: number, z: number): number {
  let f = 0;
  // Dos anillos (3 y 6 m): el desnivel se apaga de a poco al llegar, sin
  // dejar un escalón en el borde del rellano.
  const R = [[0, 0], [3, 0], [-3, 0], [0, 3], [0, -3], [6, 0], [-6, 0], [0, 6], [0, -6]];
  for (const [dx, dz] of R) f += sample(FLAT, x + dx, z + dz);
  return Math.min(1, (f / (255 * R.length)) * 1.8);
}

/**
 * El desnivel de la ruta: no es una rampa. Ondulaciones largas que la
 * inclinan de costado y la hacen más o menos empinada, lomas y pozos cada
 * pocos metros, y escalones y piedras incrustadas. Crece con la altura, se
 * apaga en los rellanos (para descansar) y se modera donde la ruta ya es
 * muy empinada.
 */
function routeRelief(x: number, z: number): number {
  const flat = flatness(x, z);
  if (flat >= 0.999) return 0;
  const h = sample(HMAP, x, z);
  const rough = 0.6 + 0.7 * smoothstep(0, HEND, h);
  // Pendiente de la ruta acá (de la grilla, ±2 m).
  const gx = (sample(HMAP, x + 2, z) - sample(HMAP, x - 2, z)) / 4;
  const gz = (sample(HMAP, x, z + 2) - sample(HMAP, x, z - 2)) / 4;
  const slopeDeg = (Math.atan(Math.hypot(gx, gz)) * 180) / Math.PI;
  const steep = 1 - 0.6 * smoothstep(26, 36, slopeDeg);
  // Ondulaciones largas (~18 m): inclinación de costado y tramos más o menos
  // empinados.
  // Más una segunda, más corta (~11 m): la inclinación cambia seguido y la
  // piedra se va para un costado o para el otro.
  const swell =
    ((valueNoise(x / 18 + 71, z / 18 - 33) - 0.5) * 2.8 + (valueNoise(x / 11 - 40, z / 11 + 18) - 0.5) * 1.6) * steep;
  // Lomas y pozos (~4 m).
  const bumps = (valueNoise(x / 4 - 9, z / 4 + 51) - 0.5) * 0.55;
  // Escalones y piedras incrustadas (1–2 m): crestas de ruido, solo los picos.
  const ridge = 1 - Math.abs(2 * valueNoise(x / 1.6 + 13, z / 1.6 - 7) - 1);
  const steps = smoothstep(0.72, 0.95, ridge) * 0.22;
  return (swell + (bumps + steps) * rough * (0.5 + 0.5 * steep)) * (1 - flat);
}

/** Detalle fino: irregularidad de pocos centímetros sobre la ruta, más su
 * desnivel; afuera, roca viva: crestas, afloramientos y escalones de hasta
 * un metro. */
function detail(x: number, z: number): number {
  const onRoute = sample(MASK, x, z) / 255;
  const k = 1 - 0.55 * onRoute;
  const fine = ((valueNoise(x * 0.9, z * 0.9) - 0.5) * 0.08 + (valueNoise(x * 3.1 + 17, z * 3.1) - 0.5) * 0.035) * k;
  // En la base: el llano es arena (sin roca viva) y el camino no tiene el
  // desnivel de las cornisas, apenas lomas y pozos.
  const llano = inBase(x, z) ? llanoWeight(x, z) : 0;
  const inB = inBase(x, z) ? 1 : 0;
  const relief = onRoute > 0.001 ? routeRelief(x, z) * onRoute * (1 - 0.7 * inB) : 0;
  const off = (1 - onRoute) ** 2 * (1 - 0.8 * llano);
  if (off < 0.001) return fine + relief;
  // Más áspero cuanto más alto.
  const amp = 0.7 + 0.6 * smoothstep(0, HEND, sample(HMAP, x, z));
  const ridge = 1 - Math.abs(2 * valueNoise(x / 8 + 31, z / 8 - 12) - 1);
  const crag = 1 - Math.abs(2 * valueNoise(x / 3.2 - 5, z / 3.2 + 44) - 1);
  return fine + relief + (ridge * ridge * 0.8 + crag * crag * 0.25 + (valueNoise(x / 1.3, z / 1.3) - 0.5) * 0.12) * amp * off;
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

/**
 * La base, ya calculada: baldosas de 32 m con un punto cada 50 cm (base.ts
 * es caro, y la malla y la física piden miles de alturas). Se arman la
 * primera vez que se piden, o de a poco alrededor del jugador (warmBase).
 */
const FT = 32, FC = 0.5, FN = FT / FC + 1;
const FINE = new Map<number, Float32Array>();
function fineTile(tx: number, tz: number): Float32Array {
  const key = (tx + 100) * 1000 + (tz + 100);
  let t = FINE.get(key);
  if (t) return t;
  t = new Float32Array(FN * FN);
  for (let j = 0; j < FN; j++)
    for (let i = 0; i < FN; i++) {
      const x = tx * FT + i * FC, z = tz * FT + j * FC;
      t[j * FN + i] = baseHeight(x, z, sample(GROUND, x, z));
    }
  FINE.set(key, t);
  return t;
}

/** Arma baldosas de la base que falten cerca de (x, z), hasta gastar `ms`. */
function warmBase(x: number, z: number, ms: number): void {
  if (!inBase(x, z) && baseClear(x, z) >= 1) return;
  const t0 = performance.now();
  const cx = Math.floor(x / FT), cz = Math.floor(z / FT);
  for (let r = 0; r <= 4; r++)
    for (let dz = -r; dz <= r; dz++)
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
        const tx = cx + dx, tz = cz + dz;
        if (!inBase(tx * FT + FT / 2, tz * FT + FT / 2) && !inBase(tx * FT, tz * FT) && !inBase(tx * FT + FT, tz * FT + FT)) continue;
        if (FINE.has((tx + 100) * 1000 + (tz + 100))) continue;
        fineTile(tx, tz);
        if (performance.now() - t0 > ms) return;
      }
}

/** La altura de la grilla; en la base, la que arma base.ts sobre el suelo. */
function gridHeight(x: number, z: number): number {
  if (!inBase(x, z)) return sample(HMAP, x, z);
  const tx = Math.floor(x / FT), tz = Math.floor(z / FT);
  const t = fineTile(tx, tz);
  const fx = (x - tx * FT) / FC, fz = (z - tz * FT) / FC;
  const i = Math.min(FN - 2, Math.floor(fx)), j = Math.min(FN - 2, Math.floor(fz));
  const a = fx - i, b = fz - j, k = j * FN + i;
  return (t[k] * (1 - a) + t[k + 1] * a) * (1 - b) + (t[k + FN] * (1 - a) + t[k + FN + 1] * a) * b;
}

/** La montaña como se ve: la forma, con las crestas redondeadas (sculptRock, 3). */
function mountainRenderHeight(x: number, z: number): number {
  const h = mountainShape(x, z);
  return inBase(x, z) ? h : h + sample(CREST, x, z) + (P.terrainRound > 0 ? sample(ROUND, x, z) * Math.min(1, P.terrainRound / 2) : 0);
}

/** La forma de la montaña (sin la cueva: el hueco lo recorta el dibujo). */
function mountainShape(x: number, z: number): number {
  const h = gmCut(x, z, geoCut(x, z, stairCut(x, z, bridgeCut(x, z, nicheCut(x, z, gridHeight(x, z) + detail(x, z) + ledgeBump(x, z) + craterHeight(x, z) + pillarAt(x, z))))));
  return h + poolHeight(x, z, h);
}

/** La montaña como se pisa: adentro de la cueva, su piso; sobre el puente, el tablero. */
function mountainHeight(x: number, z: number): number {
  const cave = caveFloorAt(x, z);
  if (cave !== null) return cave;
  const h = mountainShape(x, z), deck = bridgeDeck(x, z) ?? stairDeck(x, z);
  return deck === null ? h : Math.max(h, deck);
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
  if (SCREE_CELL[i]) return 'gravel';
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

// Paleta (sRGB): desierto de ocre y arena, roca cálida. Nada vivo. La
// piedra de Sísifo es lo único oscuro del paisaje.
const C = {
  rocaSombra: [0.42, 0.35, 0.28],
  roca: [0.6, 0.52, 0.42],
  rocaLuz: [0.76, 0.69, 0.58],
  ocre: [0.72, 0.53, 0.29],
  arena: [0.82, 0.67, 0.43],
  polvo: [0.86, 0.77, 0.6],
  quemado: [0.2, 0.16, 0.13],
};
function mix3(a: number[], b: number[], t: number, out: [number, number, number]) {
  out[0] = a[0] + (b[0] - a[0]) * t;
  out[1] = a[1] + (b[1] - a[1]) * t;
  out[2] = a[2] + (b[2] - a[2]) * t;
}

/** La arenisca en capas, según la altura (en el vértice; en lo empinado la pone el shader). */
function strataColor(x: number, z: number, y: number, out: [number, number, number]): void {
  // Las mismas capas que en el shader (terrainMesh.ts): se ondulan apenas.
  const w = y + Math.sin(x / 37) * 2.4 + Math.sin(z / 53 + 1.3) * 3.1;
  const t = w / 5.5;
  const k = Math.floor(t);
  const f = smoothstep(0.6, 1, t - k);
  const pick = (n: number) => {
    const h = Math.sin(n * 127.1) * 43758.5453;
    return STRATA_PAL[Math.floor((h - Math.floor(h)) * 6.999)];
  };
  mix3(pick(k), pick(k + 1), f, out);
  mix3(STRATA_AVG_SRGB, out, 0.62, out);
}
/** El promedio de las capas, en sRGB (el vértice neutro donde las pone el shader). */
const STRATA_AVG_SRGB = STRATA_AVG.map((c) => c ** (1 / 2.2));

/**
 * Cuánto cielo ve el punto (0..1), de la grilla: en el fondo de la grieta,
 * casi nada. Solo en la base (afuera la montaña queda como estaba).
 */
function skyView(x: number, z: number, y: number): number {
  let occ = 0;
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2 + 0.3;
    const dx = Math.cos(a), dz = Math.sin(a);
    let tan = 0;
    for (const r of [2.5, 6, 14, 32]) tan = Math.max(tan, (sample(HMAP, x + dx * r, z + dz * r) - y) / r);
    occ += tan / Math.hypot(1, tan);
  }
  return 1 - occ / 8;
}

function mountainColor(x: number, z: number, slopeDeg: number, out: [number, number, number], y?: number): void {
  if (inBase(x, z)) return baseColor(x, z, slopeDeg, out, y ?? gridHeight(x, z));
  const i = nearestIndex(x, z);
  const zone = ZONE[i];
  const route = sample(MASK, x, z) / 255;
  const n = fbm(x / 23, z / 23, 3);
  // Ladera: arena y ocre en lo tendido, roca en lo empinado y arriba.
  const rocky = Math.min(1, smoothstep(20, 36, slopeDeg) + zone * 0.15);
  const sand: [number, number, number] = [0, 0, 0];
  mix3(C.arena, C.ocre, smoothstep(0.35, 0.7, n), sand);
  const rock: [number, number, number] = [0, 0, 0];
  const r = Math.hypot(x, z) || 1;
  // Vetas de pedregal que bajan por la ladera (ruido estirado en lo radial).
  const streak = fbm((x / r) * 40 + r / 60, (z / r) * 40 - r / 60, 2);
  mix3(C.rocaSombra, C.roca, smoothstep(0.25, 0.75, n * 0.6 + streak * 0.6), rock);
  if (streak > 0.6) mix3(rock, C.rocaLuz, smoothstep(0.6, 0.8, streak) * 0.6, rock);
  // Arena acumulada en las vetas claras aunque sea empinado.
  mix3(sand, rock, rocky * (1 - smoothstep(0.55, 0.75, streak) * 0.5), out);
  // La ruta: polvo pisado, más pálido que todo lo demás (se lee de lejos).
  if (route > 0) {
    const path: [number, number, number] = [0, 0, 0];
    mix3(C.polvo, C.rocaLuz, Math.min(1, zone * 0.2) * 0.6, path);
    mix3(out, path, route * 0.8, out);
  }
  if (KIND[i] === 2) mix3(out, C.polvo, 0.2, out);
  // Las cárcavas: el fondo de arena que dejó el agua, más oscura en el cauce.
  const gully = sample(GULLY_CELL, x, z) / 100;
  if (gully > 0.02) {
    const bed: [number, number, number] = [0, 0, 0];
    mix3(C.arena, C.rocaSombra, 0.35 + 0.25 * valueNoise(x / 2.3, z / 2.3), bed);
    mix3(out, bed, smoothstep(0.05, 0.5, gully) * 0.75, out);
  }
  // El pedrero: piedra suelta, gris y despareja (se lee antes de pisarlo).
  const scree = sample(SCREE_CELL, x, z);
  if (scree > 0.01) {
    const stones: [number, number, number] = [0, 0, 0];
    mix3(C.rocaSombra, C.rocaLuz, valueNoise(x / 0.9 + 3, z / 0.9 - 1), stones);
    mix3(out, stones, scree * 0.8, out);
  }
  // El cráter de la partida: tierra quemada y rayos de polvo.
  const ct = craterTint(x, z);
  if (ct.dust > 0) mix3(out, C.polvo, ct.dust * 0.55, out);
  if (ct.burn > 0) mix3(out, C.quemado, ct.burn * 0.8, out);
  // La poza: la arena mojada de la orilla, y la de abajo del agua.
  const wet = poolWet(x, z);
  if (wet > 0) mix3(out, [0.5, 0.45, 0.36], wet * 0.75, out);
  // El fondo, bajo el agua: caliza clara (el turquesa lo pone el agua encima).
  const bed = poolBed(x, z);
  if (bed > 0) mix3(out, [0.78, 0.76, 0.66], bed * 0.8, out);
  // Manchas: nada es parejo.
  const v = 0.88 + valueNoise(x / 4.3 + 9, z / 4.3) * 0.2;
  // La paleta está en sRGB; la malla quiere lineal.
  out[0] = (out[0] * v) ** 2.2;
  out[1] = (out[1] * v) ** 2.2;
  out[2] = (out[2] * v) ** 2.2;
}

/** La base: arena del llano, cascotes del talud, la arenisca en capas, la grieta en sombra. */
function baseColor(x: number, z: number, slopeDeg: number, out: [number, number, number], y: number): void {
  const n = fbm(x / 23, z / 23, 3);
  // El llano: arena, con manchas más ocres y más pálidas.
  const sand: [number, number, number] = [0, 0, 0];
  mix3(C.arena, C.ocre, smoothstep(0.35, 0.75, n) * 0.6, sand);
  mix3(sand, C.polvo, smoothstep(0.55, 0.8, fbm(x / 61 + 4, z / 61, 2)) * 0.45, sand);
  // La roca: la arenisca en capas.
  const rock: [number, number, number] = [0, 0, 0];
  const bi = blockAt(x, z);
  if (bi >= 0) {
    // Un bloque caído: de una sola capa (cada uno vino de otra altura).
    const c = STRATA_PAL[Math.floor(hash2(bi, 31) * STRATA_PAL.length)];
    mix3(c, STRATA_AVG_SRGB, 0.35, rock);
  } else {
    strataColor(x, z, y, rock);
    // Donde el shader pone las capas (lo empinado), el vértice queda neutro.
    const steep = 1 - smoothstep(0.5, 0.8, Math.cos((slopeDeg * Math.PI) / 180));
    mix3(rock, STRATA_AVG_SRGB, steep * strataWeight(x, z), rock);
  }
  const rocky = smoothstep(24, 42, slopeDeg);
  mix3(sand, rock, rocky, out);
  // El talud: cascotes de la misma piedra, más claros y desparejos.
  const tal = talusAt(x, z) * (1 - rocky);
  if (tal > 0) {
    const stones: [number, number, number] = [0, 0, 0];
    mix3(rock, C.rocaLuz, 0.35 + 0.4 * valueNoise(x / 0.9 + 3, z / 0.9 - 1), stones);
    mix3(out, stones, tal * 0.75, out);
  }
  // El camino casi no se marca: arena pisada, apenas más pálida.
  const route = sample(MASK, x, z) / 255;
  if (route > 0) mix3(out, C.polvo, route * 0.18 * (1 - rocky), out);
  // La huella, sí: angosta, fina y clara; es lo que dice por dónde se va.
  const tr = trailAt(x, z) * (1 - rocky);
  if (tr > 0) mix3(out, [0.9, 0.83, 0.69], Math.min(1, tr * 0.75), out);
  // Adentro de la grieta, el piso es arena fina, más fría (no le da el sol).
  const slot = slotAt(x, z) * (1 - rocky);
  if (slot > 0) mix3(out, [0.7, 0.6, 0.5], slot * 0.5, out);
  const ct = craterTint(x, z);
  if (ct.dust > 0) mix3(out, C.polvo, ct.dust * 0.55, out);
  if (ct.burn > 0) mix3(out, C.quemado, ct.burn * 0.8, out);
  // Cuánto cielo ve: lo hondo de la grieta y el pie de las paredes, oscuro.
  const sky = skyView(x, z, y);
  const ao = 0.55 + 0.45 * smoothstep(0.15, 0.85, sky);
  const v = 0.9 + valueNoise(x / 4.3 + 9, z / 4.3) * 0.18;
  out[0] = (out[0] * v) ** 2.2 * ao;
  out[1] = (out[1] * v) ** 2.2 * ao;
  out[2] = (out[2] * v) ** 2.2 * ao;
}

// ---------------------------------------------------------------------------
// 5. Frenos, árboles, piedritas

const OBST: Obstacle[] = [];
{
  const rr = mulberry32(23);
  // Sobre las piezas de antes (el mismo azar que siempre); las de la base
  // vieja ya no están y no dejan nada.
  for (const p of ORIG_PIECES) {
    if (p.kind !== 'leg') continue;
    const gone = REMOVED.has(p);
    // Rocas grandes en el borde de afuera de cada tramo. Arriba, donde una
    // caída no tiene nada debajo, forman casi una baranda.
    // En la cornisa al vacío, pocas y sobre el labio: que se vea abajo.
    const brink = p.style === 'brink';
    const gap = p.zone >= 3 ? 4 : p.zone >= 2 ? 7 : brink ? 15 : 10;
    for (let i = 3; i < p.xs.length - 2; i += gap + Math.floor(rr() * (p.zone >= 3 ? 2 : 6))) {
      const x = p.xs[i], z = p.zs[i];
      const r = Math.hypot(x, z);
      const ox = x / r, oz = z / r; // hacia afuera (cuesta abajo)
      const off = brink ? p.halfWidth - 0.1 + rr() * 0.5 : p.halfWidth + (p.zone >= 3 ? 0.7 : 1.2) + rr() * (p.zone >= 3 ? 0.5 : 2);
      const size = (p.zone >= 3 ? 0.8 : 0.9) + rr() * 0.6;
      if (!gone) OBST.push({ kind: 'boulder', x: x + ox * off, z: z + oz * off, size });
    }
  }
  // Olivos y un ciprés: como mucho cinco en toda la montaña, abajo.
  const legs = ORIG_PIECES.filter((p) => p.kind === 'leg' && p.zone <= 1);
  const picks = [0, 1, 2, 4].filter((k) => k < legs.length);
  for (const k of picks) {
    const p = legs[k];
    const i = Math.floor(p.xs.length * (0.3 + rr() * 0.4));
    const x = p.xs[i], z = p.zs[i];
    const r = Math.hypot(x, z);
    const side = rr() < 0.5 ? 1 : -1;
    const off = (p.halfWidth + 2 + rr() * 3) * side;
    if (!REMOVED.has(p)) OBST.push({ kind: 'olive', x: x + (x / r) * off, z: z + (z / r) * off, size: 0.35 });
  }
  // La roca de la partida (la grabada, inscriptions.ts): al costado del
  // arranque, en el llano.
  {
    const p = PIECES[0];
    const tx = p.xs[4] - p.xs[0], tz = p.zs[4] - p.zs[0], tl = Math.hypot(tx, tz) || 1;
    OBST.push({ kind: 'boulder', x: p.xs[1] - (tz / tl) * 5.2, z: p.zs[1] + (tx / tl) * 5.2, size: 1.25 });
  }
  if (legs.length > 3 && !REMOVED.has(legs[3])) {
    const p = legs[3];
    const i = Math.floor(p.xs.length / 2);
    const x = p.xs[i], z = p.zs[i], r = Math.hypot(x, z);
    OBST.push({ kind: 'cypress', x: x - (x / r) * (p.halfWidth + 3), z: z - (z / r) * (p.halfWidth + 3), size: 0.3 });
  }
}
// Rocas en el borde de afuera del camino nuevo, donde se ve el vacío o la falda.
{
  const rr = mulberry32(29);
  for (const p of PIECES) {
    if (p.kind !== 'leg' || !p.sector || p.alt) continue;
    const spec = SECTORS[p.sector];
    if (spec.style !== 'brink' && spec.style !== 'open' && p.sector !== 16) continue;
    const gap = p.style === 'brink' ? 12 : 8;
    for (let i = 3; i < p.xs.length - 3; i += gap + Math.floor(rr() * 6)) {
      const x = p.xs[i], z = p.zs[i], r = Math.hypot(x, z) || 1;
      const off = p.style === 'brink' ? p.halfWidth - 0.1 + rr() * 0.5 : p.halfWidth + 1.2 + rr() * 2;
      OBST.push({ kind: 'boulder', x: x + (x / r) * off, z: z + (z / r) * off, size: 0.8 + rr() * 0.6 });
    }
  }
}
// Los nichos de las casas del pueblo (massif.ts: PUEBLO_HOUSES): el mismo
// lugar que les da propPlaces.ts (m de la ruta, hacia la montaña o afuera).
const NICHES = (() => {
  const route = routePolyline().filter((p) => p.kind !== 'summit');
  const cum = [0];
  for (let i = 1; i < route.length; i++) cum.push(cum[i - 1] + Math.hypot(route[i].x - route[i - 1].x, route[i].z - route[i - 1].z));
  return PUEBLO_HOUSES.map((hs) => {
    const i = Math.max(1, Math.min(route.length - 2, cum.findIndex((c) => c >= hs.s)));
    const a = route[i - 1], b = route[i + 1], p = route[i];
    const tl = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const tx = (b.x - a.x) / tl, tz = (b.z - a.z) / tl;
    let nx = -p.x, nz = -p.z;
    const al = nx * tx + nz * tz;
    nx -= tx * al;
    nz -= tz * al;
    const nl = Math.hypot(nx, nz) || 1;
    // El piso del nicho sube con la calle (si no, en la calle que sube queda un escalón).
    const grade = (b.h - a.h) / tl;
    return { x: p.x, z: p.z, tx, tz, nx: (nx / nl) * hs.side, nz: (nz / nl) * hs.side, half: (hs.size * hs.w) / 2, deep: STREET_EDGE + hs.size * hs.d, floor: p.h, grade };
  });
})();

/** El terreno, con los nichos de las casas del pueblo cortados hasta la calle. */
function nicheCut(x: number, z: number, h: number): number {
  for (const n of NICHES) {
    const dx = x - n.x, dz = z - n.z;
    const su = dx * n.tx + dz * n.tz, u = Math.abs(su), v = dx * n.nx + dz * n.nz;
    // Solo del borde de la calle hacia adentro de la pared: la calle no se toca.
    if (u > n.half + 1.5 || v < STREET_EDGE - 1 || v > n.deep + 1.5) continue;
    const floor = n.floor + n.grade * su;
    if (h <= floor) continue;
    const k = smoothstep(STREET_EDGE - 1, STREET_EDGE, v) * (1 - smoothstep(n.half + 0.3, n.half + 1.4, u)) * (1 - smoothstep(n.deep + 0.2, n.deep + 1.4, v));
    h -= (h - floor) * k;
  }
  return h;
}

// Rocas sueltas a lo largo de todo el camino nuevo (variedad: las dibuja
// scene.ts con las formas de los packs): al pie de las paredes, de un lado o
// del otro, nunca dentro del ancho del camino; más grandes donde hay lugar.
{
  const rr = mulberry32(31);
  for (const p of PIECES) {
    if (p.kind !== 'leg' || !p.sector || p.alt) continue;
    for (let i = 4; i < p.xs.length - 4; i += 4 + Math.floor(rr() * 4)) {
      const x = p.xs[i], z = p.zs[i];
      const tx = p.xs[i + 1] - p.xs[i - 1], tz = p.zs[i + 1] - p.zs[i - 1], tl = Math.hypot(tx, tz) || 1;
      const side = rr() < 0.5 ? 1 : -1;
      const nx = (-tz / tl) * side, nz = (tx / tl) * side;
      const h0 = p.hs[i];
      // El pie de la pared (o el borde, si del lado de afuera baja).
      let foot = -1;
      for (let d = p.halfWidth; d <= p.halfWidth + 10; d += 0.5)
        if (Math.abs(sample(HMAP, x + nx * d, z + nz * d) - h0) > 1.2) { foot = d; break; }
      const room = (foot < 0 ? p.halfWidth + 10 : foot) - p.halfWidth;
      const big = room > 5 && rr() < 0.35;
      const size = big ? 1.4 + rr() * 1.2 : 0.45 + rr() * 0.8;
      // Que apoye en el piso, no en la cara de la pared: se acerca al camino
      // hasta que el suelo fino (no la grilla) esté a la altura del camino.
      const min = p.halfWidth + 0.3 + size * 0.6;
      let off = Math.max(min, foot < 0 ? p.halfWidth + 2 + rr() * 4 : foot - size * 0.3);
      while (off > min && Math.abs(mountainShape(x + nx * off, z + nz * off) - h0) > 0.6) off -= 0.25;
      if (Math.abs(mountainShape(x + nx * off, z + nz * off) - h0) > 0.9) continue;
      const ox = x + nx * off, oz = z + nz * off;
      if (LANDINGS.some((l) => Math.hypot(l.x - ox, l.z - oz) < 12)) continue;
      if (pillarNear(ox, oz, 1.5)) continue;
      if (OBST.some((o) => Math.hypot(o.x - ox, o.z - oz) < o.size + size + 1)) continue;
      OBST.push({ kind: 'boulder', x: ox, z: oz, size });
    }
  }
}

// Por dónde entra el camino a la explanada de la cima (el cartel la mira de frente).
const SUMMIT_ENTRY = (() => {
  const route = routePolyline().filter((p) => p.kind !== 'summit');
  return [...route].reverse().find((p) => Math.hypot(p.x, p.z) > SUMMIT_R + 4) ?? route[route.length - 1];
})();

// Las piedras de los que subieron antes: en la cima y alrededor, cada una
// con su forma (variantes de la misma piedra, ver relics.ts). Dejan libre
// la llegada del camino y el cartel (del lado opuesto), y el medio de la
// explanada, donde hay que dejar la piedra.
{
  const rr = mulberry32(777);
  const entry = SUMMIT_ENTRY;
  const thIn = Math.atan2(entry.z, entry.x), thSign = thIn + Math.PI;
  const dAng = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  const placed: { x: number; z: number; size: number }[] = [];
  const tryPlace = (r0: number, r1: number, n: number, ok: (x: number, z: number, th: number) => boolean) => {
    for (let tries = 0, got = 0; tries < n * 60 && got < n; tries++) {
      const th = rr() * Math.PI * 2, r = r0 + (r1 - r0) * Math.sqrt(rr());
      const x = Math.cos(th) * r, z = Math.sin(th) * r;
      const size = 0.68 + rr() * 0.36;
      if (!ok(x, z, th)) continue;
      // A veces apoyadas una contra otra; nunca encimadas.
      if (placed.some((p) => Math.hypot(p.x - x, p.z - z) < (p.size + size) * 1.05)) continue;
      placed.push({ x, z, size });
      OBST.push({ kind: 'relic', x, z, size, yaw: rr() * Math.PI * 2, variant: Math.floor(rr() * 1e6) });
      got++;
    }
  };
  // En la explanada, contra el borde.
  tryPlace(9.8, SUMMIT_R - 0.8, 22, (_x, _z, th) => dAng(th, thIn) > 0.85 && dAng(th, thSign) > 0.4);
  // Afuera, hasta el borde del acantilado: donde no sea empinado ni el camino.
  tryPlace(SUMMIT_R + 0.3, SUMMIT_R + 6, 30, (x, z, th) => {
    if (dAng(th, thIn) < 0.5 || sample(MASK, x, z) > 60) return false;
    const g = Math.hypot(sample(HMAP, x + 2, z) - sample(HMAP, x - 2, z), sample(HMAP, x, z + 2) - sample(HMAP, x, z - 2)) / 4;
    return g < 0.75;
  });
}

// Los resaltes son parte del terreno (ver ledgeBump): un escalón que sigue
// la pendiente, con el frente hacia abajo.

const PEBBLE_DENS: Record<Surface, number> = { landing: 0.35, dirt: 0.7, gravel: 0.3, rock: 0.45 };

/**
 * ¿Se puede apoyar una piedrita acá? Solo en suelo que la malla dibuja casi
 * plano: en una pared, o en el pliegue donde la pared se junta con el piso,
 * el triángulo pasa lejos de la altura del punto y la piedra flota.
 */
function restsFlat(x: number, z: number, r: number): boolean {
  const h = mountainShape(x, z), e = 0.6, tol = 0.12 + r;
  if (!(Math.abs(mountainShape(x + e, z) - h) < tol && Math.abs(mountainShape(x - e, z) - h) < tol &&
    Math.abs(mountainShape(x, z + e) - h) < tol && Math.abs(mountainShape(x, z - e) - h) < tol)) return false;
  // Ni en una repisa de la pared ni al lado: las paredes son roca, no arena
  // con cascotes. A 1,6 m, el suelo no sube ni baja más de ~20°.
  const E = 1.6, T = 0.6;
  return Math.abs(mountainShape(x + E, z) - h) < T && Math.abs(mountainShape(x - E, z) - h) < T &&
    Math.abs(mountainShape(x, z + E) - h) < T && Math.abs(mountainShape(x, z - E) - h) < T;
}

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
      if (caveFloorAt(px, pz) !== null) continue; // adentro de la cueva, nada
      if (!restsFlat(px, pz, r) || (inBase(px, pz) && trailAt(px, pz) > 0.3)) continue;
      out.push({ x: px, z: pz, r, y: mountainHeight(px, pz) + r * 0.3 });
    }
  }
  return out;
}

/** Nieve: sobre el banco de nubes, en manchas, menos en lo empinado y en la
 * ruta (pisada). Solo se ve. */
function mountainSnow(x: number, z: number, slopeDeg: number): number {
  const h = sample(HMAP, x, z);
  const top = ZONE_TOPS[3];
  let s = smoothstep(top + 2, top + 30, h);
  if (s <= 0) return 0;
  s *= smoothstep(0.3, 0.55, fbm(x / 9 + 4, z / 9 - 2, 3) + s * 0.35);
  s *= 1 - smoothstep(30, 48, slopeDeg);
  s *= 1 - (sample(MASK, x, z) / 255) * 0.35;
  return s;
}

/**
 * Ruinas: grupos de piezas (templo, muro, columna caída, resto suelto) al
 * costado de la ruta, fuera de ella. Abajo, más enteras y frecuentes; arriba,
 * pocas, partidas y enterradas. Solo se ven.
 */
const RUINS: RuinPiece[] = [];
const RUIN_SITES: { x: number; z: number; r: number }[] = [];
{
  const rr = mulberry32(41);
  const D = RUIN_DIM;
  const TAU = Math.PI * 2;
  /** ¿El círculo está libre de ruta, de otras ruinas y adentro del cono? */
  const free = (x: number, z: number, rad: number) => {
    const r = Math.hypot(x, z);
    if (r > R0 + 70 || r < SUMMIT_R + rad + 6) return false;
    for (const s of RUIN_SITES) if (Math.hypot(s.x - x, s.z - z) < s.r + rad + 6) return false;
    for (const k of [0, 0.5, 1])
      for (let a = 0; a < 8; a++) {
        const px = x + Math.cos((a * TAU) / 8) * rad * k, pz = z + Math.sin((a * TAU) / 8) * rad * k;
        if (sample(MASK, px, pz) > 0) return false;
        if (k === 0) break;
      }
    return true;
  };
  /** Suelo más bajo bajo la huella (la pieza no flota en ningún borde). */
  const floor = (x: number, z: number, rad: number) =>
    Math.min(mountainHeight(x, z), mountainHeight(x + rad, z), mountainHeight(x - rad, z), mountainHeight(x, z + rad), mountainHeight(x, z - rad));
  /** Pendiente (tangente) del suelo hacia (dx, dz). */
  const grade = (x: number, z: number, dx: number, dz: number) => (mountainHeight(x + dx, z + dz) - mountainHeight(x - dx, z - dz)) / 2;
  const slopeDeg = (x: number, z: number) => (Math.atan(Math.hypot(grade(x, z, 1.5, 0), grade(x, z, 0, 1.5)) / 1.5) * 180) / Math.PI;
  const jit = (a: number) => (rr() - 0.5) * 2 * a;

  /**
   * Agrega una pieza. `half`: media altura (las de origen al centro) o 0 (al
   * pie). `sink`: cuánto se entierra (m). `follow`: cuánto sigue la pendiente.
   */
  const put = (
    kind: RuinKind, x: number, z: number, yaw: number,
    o: { half?: number; sink?: number; lay?: boolean; follow?: number; foot?: number; s?: number; sy?: number; lean?: number; tone?: number } = {},
  ) => {
    const s = o.s ?? 1;
    const fwdX = Math.sin(yaw), fwdZ = Math.cos(yaw);
    const rgtX = Math.cos(yaw), rgtZ = -Math.sin(yaw);
    const follow = o.follow ?? 0.8;
    const lean = o.lean ?? 0.04;
    const gf = grade(x, z, fwdX, fwdZ), gr = grade(x, z, rgtX, rgtZ);
    RUINS.push({
      kind, x, z, yaw,
      y: floor(x, z, (o.foot ?? 0.6) * s) + (o.half ?? 0) * s - (o.sink ?? 0),
      tiltX: -Math.atan(gf) * follow + jit(lean),
      tiltZ: Math.atan(gr) * follow + jit(lean),
      lay: o.lay ?? false,
      spin: rr() * TAU,
      s,
      sy: o.sy ?? 1,
      tone: o.tone ?? 0.88 + rr() * 0.2,
    });
  };

  /** Columna que cayó desde (x, z) hacia `dir`: tambores en fila y el capitel. */
  const toppled = (x: number, z: number, dir: number, drums: number, startGap: number) => {
    let d = startGap + D.drumH / 2;
    let a = dir;
    for (let k = 0; k < drums; k++) {
      // Al caer, cada tambor rueda y se corre un poco de la línea.
      a += jit(0.25);
      const px = x + Math.sin(dir) * d + Math.cos(dir) * jit(0.35);
      const pz = z + Math.cos(dir) * d - Math.sin(dir) * jit(0.35);
      put('drum', px, pz, a + (rr() < 0.3 ? jit(1.2) : 0), { half: D.colR, sink: D.colR * (0.35 + rr() * 0.5), lay: true, follow: 1, foot: 0.5, lean: 0.12 });
      d += D.drumH * (1.05 + rr() * 0.5);
    }
    if (rr() < 0.75) {
      put('capital', x + Math.sin(a) * (d + 0.5), z + Math.cos(a) * (d + 0.5), rr() * TAU, {
        half: D.capitalH / 2, sink: D.capitalH * (0.2 + rr() * 0.45), follow: 1, foot: 0.6, lean: 0.5,
      });
    }
  };

  /** Escombro suelto: bloques y algún dintel tirados alrededor. */
  const rubble = (x: number, z: number, rad: number, n: number, downYaw: number) => {
    for (let k = 0; k < n; k++) {
      const a = downYaw + jit(1.3), d = rad * (0.3 + rr() * 0.9);
      const px = x + Math.sin(a) * d, pz = z + Math.cos(a) * d;
      if (rr() < 0.8) put('block', px, pz, rr() * TAU, { half: D.block[1] / 2, sink: 0.1 + rr() * 0.3, follow: 1, lean: 0.35, s: 0.75 + rr() * 0.35 });
      else put('lintel', px, pz, rr() * TAU, { half: D.lintel[1] / 2, sink: 0.15 + rr() * 0.3, follow: 1, lean: 0.2, foot: 1 });
    }
  };

  type Site = 'temple' | 'wall' | 'fallen' | 'lone';
  /**
   * Arma un sitio. (ax, az): a lo largo de la ladera (las filas siguen la
   * curva de nivel); (ox, oz): cuesta abajo.
   */
  const build = (site: Site, cx: number, cz: number, ax: number, az: number, ox: number, oz: number, zone: number) => {
    const P = (u: number, v: number) => [cx + ax * u + ox * v, cz + az * u + oz * v] as const;
    const rowYaw = Math.atan2(ax, az);
    const downYaw = Math.atan2(ox, oz);
    if (site === 'temple') {
      // Una fila de columnas sobre el estilóbato: algunas en pie, partidas a
      // distinta altura; las que faltan están tiradas cuesta abajo.
      const n = 3 + Math.floor(rr() * 3);
      const gap = 2.6;
      for (let k = 0; k < n; k++) {
        const u = (k - (n - 1) / 2) * gap;
        const [x, z] = P(u, 0);
        if (rr() < 0.8) put('step', ...P(u, 0.4), rowYaw + jit(0.03), { half: D.step[1] / 2, sink: 0.12 + rr() * 0.12, follow: 0.4, lean: 0.03, foot: 1.2 });
        const roll = rr();
        if (roll < 0.3 - zone * 0.08) put('shaft', x, z, 0, { sink: 0.05, follow: 0.05, lean: 0.03, foot: 0.45, sy: 0.55 + rr() * 0.5 });
        else if (roll < 0.7) put('stump', x, z, 0, { sink: 0.05, follow: 0.05, lean: 0.02, foot: 0.45, sy: 0.4 + rr() * 0.9 });
        else toppled(x, z, downYaw + jit(0.7), 2 + Math.floor(rr() * 3), 0.6);
      }
      // Restos del entablamento caídos al frente.
      const nl = 1 + Math.floor(rr() * 2);
      for (let k = 0; k < nl; k++) {
        const [x, z] = P(jit(gap * (n - 1) / 2), 1.8 + rr() * 2.5);
        put('lintel', x, z, rowYaw + jit(0.35), { half: D.lintel[1] / 2, sink: 0.15 + rr() * 0.25, follow: 1, lean: 0.12, foot: 1 });
      }
      rubble(...P(0, 2), 2 + gap * n * 0.4, 2 + Math.floor(rr() * 4), downYaw);
      return gap * n * 0.5 + 4;
    }
    if (site === 'wall') {
      // Muro de sillares: la primera hilada casi entera, las de arriba con
      // huecos, siempre apoyadas en algo.
      const n = 3 + Math.floor(rr() * 4);
      const [bw, bh] = D.block;
      const heights: number[] = [];
      for (let k = 0; k < n; k++) {
        const courses = rr() < 0.15 ? 0 : 1 + (rr() < 0.65 ? 1 : 0) + (rr() < 0.3 - zone * 0.1 ? 1 : 0);
        heights.push(courses);
      }
      // Las hiladas se trazan corridas medio sillar, como un muro de verdad.
      for (let c = 0; c < 3; c++)
        for (let k = 0; k < n; k++) {
          if (heights[k] <= c) continue;
          const u = (k - (n - 1) / 2 + (c % 2) * 0.5) * bw * 1.01;
          const [x, z] = P(u + jit(0.04), jit(0.05));
          const [bx, bz] = P((k - (n - 1) / 2) * bw, 0);
          const base = floor(bx, bz, 0.8) - 0.22;
          RUINS.push({
            kind: 'block', x, z, y: base + bh / 2 + c * bh * 1.005, yaw: rowYaw + jit(0.03),
            tiltX: jit(0.015), tiltZ: jit(0.015), lay: false, spin: rr() < 0.5 ? 0 : Math.PI, s: 1, sy: 1, tone: 0.86 + rr() * 0.2,
          });
        }
      rubble(...P(0, 1.2), 1.5 + n * 0.5, 2 + Math.floor(rr() * 5), downYaw);
      return n * bw * 0.5 + 3;
    }
    if (site === 'fallen') {
      // Una columna sola: el muñón y el resto caído cuesta abajo.
      if (rr() < 0.5) put('step', cx, cz, rowYaw + jit(0.4), { half: D.step[1] / 2, sink: 0.15 + rr() * 0.12, follow: 0.6, foot: 1.2 });
      put('stump', cx, cz, 0, { sink: 0.1 + rr() * 0.2, follow: 0.05, foot: 0.45, sy: 0.35 + rr() * 0.6 });
      toppled(cx, cz, downYaw + jit(0.8), 2 + Math.floor(rr() * 3), 0.5);
      if (rr() < 0.5) rubble(cx, cz, 3, 1 + Math.floor(rr() * 3), downYaw);
      return 6;
    }
    // Un resto suelto, hundido.
    const pick = rr();
    if (pick < 0.35) put('capital', cx, cz, rr() * TAU, { half: D.capitalH / 2, sink: D.capitalH * (0.3 + rr() * 0.3), follow: 1, lean: 0.4 });
    else if (pick < 0.6) put('drum', cx, cz, rr() * TAU, { half: D.colR, sink: D.colR * (0.5 + rr() * 0.4), lay: true, follow: 1, lean: 0.15, foot: 0.5 });
    else if (pick < 0.85) put('stump', cx, cz, 0, { sink: 0.2 + rr() * 0.4, follow: 0.1, lean: 0.12, foot: 0.45, sy: 0.4 + rr() * 0.5 });
    else put('block', cx, cz, rr() * TAU, { half: D.block[1] / 2, sink: 0.2 + rr() * 0.2, follow: 1, lean: 0.3 });
    return 2.5;
  };

  // Probabilidades por zona (base → sobre las nubes).
  // La ruta entera mide ~1200 m: cada cuántos metros se intenta un sitio.
  const SPACING = [22, 24, 28, 30, 34];
  const CHANCE = [0.85, 0.8, 0.7, 0.6, 0.5];
  const MIX: [Site, number][][] = [
    [['temple', 0.45], ['wall', 0.4], ['fallen', 0.15]],
    [['temple', 0.3], ['wall', 0.3], ['fallen', 0.4]],
    [['wall', 0.25], ['fallen', 0.5], ['lone', 0.25]],
    [['fallen', 0.35], ['lone', 0.65]],
    [['lone', 1]],
  ];
  const RAD: Record<Site, number> = { temple: 9, wall: 6, fallen: 6, lone: 2.5 };
  const choose = (zone: number): Site => {
    let t = rr();
    for (const [s, w] of MIX[zone]) if ((t -= w) <= 0) return s;
    return MIX[zone][0][0];
  };
  // Pendiente máxima (grados, medida en el centro y en el borde) para cada
  // sitio. La ladera de la montaña casi nunca baja de 30°: donde no hay
  // lugar para un templo queda una columna caída, y si no, un resto que rodó
  // y se trabó.
  const MAX_SLOPE: Record<Site, number> = { temple: 22, wall: 26, fallen: 36, lone: 54 };
  const DEGRADE: Record<Site, Site | null> = { temple: 'wall', wall: 'fallen', fallen: 'lone', lone: null };
  /** Pendiente del lugar: la peor entre el centro y cuatro puntos del borde. */
  const siteSlope = (x: number, z: number, rad: number) => {
    let m = slopeDeg(x, z);
    for (let a = 0; a < 4; a++) m = Math.max(m, slopeDeg(x + Math.cos(a * 1.571) * rad * 0.6, z + Math.sin(a * 1.571) * rad * 0.6));
    return m;
  };
  const trySite = (want: Site, x: number, z: number, tx: number, tz: number, zone: number, sides: number[], minOff: number) => {
    const r = Math.hypot(x, z);
    const ox = x / r, oz = z / r; // hacia afuera = cuesta abajo
    const tl = Math.hypot(tx, tz) || 1;
    const ax = tx / tl, az = tz / tl;
    // Se prueban varios lugares alrededor y se queda con el más tendido en
    // el que entra la ruina pedida, o la que le sigue.
    for (let site: Site | null = want; site; site = DEGRADE[site]) {
      const rad = RAD[site];
      let best: { x: number; z: number; s: number } | null = null;
      for (const side of sides)
        for (const extra of [0, 4, 9, 15])
          for (const along of [0, -6, 6, -12, 12]) {
            const off = minOff + rad + extra;
            const cx = x + ox * off * side + ax * along, cz = z + oz * off * side + az * along;
            if (!free(cx, cz, rad)) continue;
            // Un poco de preferencia por el lado elegido y por cerca de la ruta.
            const s = siteSlope(cx, cz, rad) + extra * 0.15 + (side === sides[0] ? 0 : 2);
            if (!best || s < best.s) best = { x: cx, z: cz, s };
          }
      if (best && siteSlope(best.x, best.z, rad) <= MAX_SLOPE[site]) {
        const used = build(site, best.x, best.z, ax, az, ox, oz, zone);
        RUIN_SITES.push({ x: best.x, z: best.z, r: used });
        return true;
      }
    }
    return false;
  };

  // (Antes, lo primero que se veía era un templo en la llanura, al lado del
  // arranque. Ahora el llano está vacío: lo primero es el muro.)
  if (false as boolean) {
    const p = PIECES[0];
    const tx = p.xs[3] - p.xs[1], tz = p.zs[3] - p.zs[1];
    const tl = Math.hypot(tx, tz);
    const sx = p.xs[2], sz = p.zs[2];
    const r = Math.hypot(sx, sz);
    let best: { x: number; z: number; s: number } | null = null;
    for (const out of [14, 22, 30, 40])
      for (const along of [-30, -20, -10, 0, 10, 20])
        for (const side of [1, -1]) {
          const x = sx + (sx / r) * out * side + (tx / tl) * along, z = sz + (sz / r) * out * side + (tz / tl) * along;
          if (!free(x, z, RAD.temple)) continue;
          const s = siteSlope(x, z, RAD.temple) + out * 0.05;
          if (!best || s < best.s) best = { x, z, s };
        }
    if (best && siteSlope(best.x, best.z, RAD.temple) < 18) {
      // Zona -2: el doble de chances de columnas en pie que en la base.
      const used = build('temple', best.x, best.z, tx / tl, tz / tl, sx / r, sz / r, -2);
      RUIN_SITES.push({ x: best.x, z: best.z, r: used });
    }
  }

  // La distancia se cuenta a lo largo de toda la ruta: arriba los tramos son
  // más cortos que el espaciado.
  let next = SPACING[0] * 0.4;
  let walked = 0;
  for (const p of PIECES) {
    if (p.kind !== 'leg' || p.base || p.alt) continue;
    for (let i = 1; i < p.xs.length - 1; i++) {
      walked += DS;
      if (walked < next) continue;
      next = walked + SPACING[p.zone] * (0.75 + rr() * 0.5);
      if (rr() > CHANCE[p.zone]) continue;
      const tx = p.xs[i + 1] - p.xs[i - 1], tz = p.zs[i + 1] - p.zs[i - 1];
      // Más arriba de la cornisa que abajo: se ven al subir.
      const sides = rr() < 0.65 ? [-1, 1] : [1, -1];
      trySite(choose(p.zone), p.xs[i], p.zs[i], tx, tz, p.zone, sides, p.halfWidth + BAND);
    }
  }
  // Al final de algunos callejones sin salida, algo que fue un lugar.
  for (const p of PIECES) {
    if (p.kind !== 'branch' || rr() > 0.7) continue;
    const k = p.xs.length - 1;
    const tx = p.xs[k] - p.xs[k - 2], tz = p.zs[k] - p.zs[k - 2];
    const tl = Math.hypot(tx, tz) || 1;
    const ex = p.xs[k] + (tx / tl) * 8, ez = p.zs[k] + (tz / tl) * 8;
    trySite(p.zone <= 1 ? 'temple' : 'fallen', ex, ez, tx, tz, p.zone, [-1, 1, 0.3], 0);
  }
}

/** Lajas de roca por la ladera, lejos de la ruta: chatas y del color del
 * suelo, para que nada se confunda con la piedra. Solo se ven. */
const OUTCROPS: Outcrop[] = [];
{
  const cell = 7;
  const lim = R0 + 60;
  for (let cz = Math.floor(-lim / cell); cz <= lim / cell; cz++)
    for (let cx = Math.floor(-lim / cell); cx <= lim / cell; cx++) {
      const x = (cx + hash2(cx * 5 + 3, cz * 9 + 1)) * cell;
      const z = (cz + hash2(cx * 11 + 7, cz * 3 + 2)) * cell;
      const r = Math.hypot(x, z);
      if (r > lim || r < SUMMIT_R + 4) continue;
      // Lejos de la ruta (y de sus bordes).
      if (sample(MASK, x, z) > 0 || sample(MASK, x + 5, z) > 0 || sample(MASK, x - 5, z) > 0 || sample(MASK, x, z + 5) > 0 || sample(MASK, x, z - 5) > 0) continue;
      // Ni encima de una ruina, ni pegada a una aguja.
      if (RUIN_SITES.some((s) => Math.hypot(s.x - x, s.z - z) < s.r)) continue;
      if (pillarNear(x, z, 2)) continue;
      // En la base: solo en el llano (ni en el talud, ni en los bloques, ni en el muro).
      if (inBase(x, z)) {
        if (talusAt(x, z) > 0.1 || baseRouteDistance(x, z) < 12) continue;
        const gx = mountainHeight(x + 2, z) - mountainHeight(x - 2, z), gz = mountainHeight(x, z + 2) - mountainHeight(x, z - 2);
        if (Math.hypot(gx, gz) / 4 > 0.25) continue;
      }
      const h = sample(HMAP, x, z);
      // Campos de pedregal: manchas donde se amontonan.
      const field = fbm(x / 60 + 7, z / 60 - 3, 3);
      const dens = 0.06 + smoothstep(0.5, 0.75, field) * 0.4 + smoothstep(0, HEND, h) * 0.15;
      const roll = hash2(cx * 13 + 17, cz * 7 + 23);
      if (roll > dens) continue;
      const t = hash2(cx + 71, cz + 83);
      const size = 0.5 + t * t * 1.6;
      // Sobre el punto más bajo alrededor: de lejos la malla tiene menos
      // detalle y en las crestas queda más baja (la laja flotaría).
      const ground = Math.min(mountainHeight(x, z), mountainHeight(x + 4, z), mountainHeight(x - 4, z), mountainHeight(x, z + 4), mountainHeight(x, z - 4));
      OUTCROPS.push({ x, y: ground - size * 0.12, z, size, yaw: hash2(cx + 3, cz + 5) * 6.283, variant: Math.floor(hash2(cx + 9, cz + 1) * 3) });
    }
}

/** Cascotes sueltos fuera de la ruta, cerca del jugador. Solo se ven. */
function mountainStones(x0: number, z0: number, x1: number, z1: number): Pebble[] {
  const out: Pebble[] = [];
  const cell = 1.1;
  for (let cz = Math.floor(z0 / cell); cz <= Math.floor(z1 / cell); cz++) {
    for (let cx = Math.floor(x0 / cell); cx <= Math.floor(x1 / cell); cx++) {
      const roll = hash2(cx * 17 + 4, cz * 19 + 8);
      if (roll > 0.6) continue;
      const px = (cx + hash2(cx + 401, cz + 77)) * cell;
      const pz = (cz + hash2(cx + 133, cz + 911)) * cell;
      if (px < x0 || px > x1 || pz < z0 || pz > z1) continue;
      const m = sample(MASK, px, pz);
      if (m >= 90) continue; // la ruta tiene sus propias piedritas
      if (roll > 0.6 * (1 - m / 90)) continue;
      const t = hash2(cx + 59, cz + 613);
      const r = 0.04 + t * t * 0.16;
      if (caveFloorAt(px, pz) !== null) continue; // adentro de la cueva, nada
      if (!restsFlat(px, pz, r)) continue;
      out.push({ x: px, z: pz, r, y: mountainHeight(px, pz) + r * 0.15 });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------

// El tajo del puente queda limpio: ni rocas sueltas ni afloramientos.
// La escalera, igual. Y debajo de lo grande puesto a mano (el bebé de piedra).
const BIG = PLACES.filter((p) => 'x' in p.at && (p.block ?? 0) > 5).map((p) => ({ ...(p.at as { x: number; z: number }), r: p.block! + 3 }));
const clearOfWorks = (x: number, z: number) => !nearBridge(x, z) && !nearStair(x, z) && !BIG.some((b) => Math.hypot(x - b.x, z - b.z) < b.r);
for (let i = OBST.length - 1; i >= 0; i--) if (!clearOfWorks(OBST[i].x, OBST[i].z)) OBST.splice(i, 1);
for (let i = OUTCROPS.length - 1; i >= 0; i--) if (!clearOfWorks(OUTCROPS[i].x, OUTCROPS[i].z)) OUTCROPS.splice(i, 1);

export function mountainTerrain(): TerrainDef {
  return {
    name: 'montaña',
    bounds: { xMin: -EXT, xMax: EXT, zMin: -EXT, zMax: EXT },
    heightAt: mountainHeight,
    renderHeightAt: mountainRenderHeight,
    carveAt,
    shelterAt: tunnelShelter,
    surfaceAt: mountainSurface,
    screeAt: mountainScree,
    colorAt: mountainColor,
    snowAt: mountainSnow,
    strataAt: strataWeight,
    warm: warmBase,
    glowAt: (x, z) => (inBase(x, z) ? slotAt(x, z) * 0.8 : 0),
    obstacles: OBST,
    pebblesIn: mountainPebbles,
    stonesIn: mountainStones,
    outcrops: OUTCROPS,
    ruins: RUINS,
    start: ROUTE_START,
    landings: LANDINGS,
    route: routePolyline().filter((p) => p.kind !== 'summit'),
    progressAt: (h) => Math.min(1, Math.max(0, h / HEND)),
    fixedTime: null,
    summit: { x: 0, z: 0, y: HEND, r: SUMMIT_R, entry: { x: SUMMIT_ENTRY.x, z: SUMMIT_ENTRY.z } },
    cave: CAVE,
    clouds: { bottom: ZONE_TOPS[2], top: ZONE_TOPS[3] },
    // El sol sale mientras se empuja el primer tramo: a los ¾ ya está afuera
    // (0.05 en sky.ts), antes de que el rellano lo tape y la ruta dé la
    // vuelta. Después, fin de zona → hora: media mañana, mediodía, tarde,
    // atardecer, noche cerrada.
    timeKeys: [
      [0, 0],
      [Math.min((LANDINGS[0].h - PIECES[0].hs[0]) * 0.75, ZONE_TOPS[0] * 0.5) / HEND, 0.05],
      ...ZONE_TOPS.map((h, i) => [h / HEND, [0.18, 0.42, 0.62, 0.8, 1][i]] as [number, number]),
    ],
    bareHeightAt: (x, z) => {
      const r = Math.hypot(x, z);
      if (r < SUMMIT_R) return HEND;
      const h = baseHeight(x, z, bareHeight(x, z)) + detail(x, z) + craterHeight(x, z);
      return h + poolHeight(x, z, h);
    },
    reachable(x, z) {
      if (Math.abs(x) > EXT - 10 || Math.abs(z) > EXT - 10) return false;
      // Lo que se cayó del puente al tajo.
      if (inGorge(x, z, mountainHeight(x, z))) return false;
      // La ruta (y su borde) siempre: el desnivel y las paredes de la cornisa
      // no la vuelven inalcanzable.
      if (sample(MASK, x, z) > 40) return true;
      // Afuera, la pendiente medida en 4 m (un escalón no es un barranco).
      const g = Math.hypot(mountainHeight(x + 2, z) - mountainHeight(x - 2, z), mountainHeight(x, z + 2) - mountainHeight(x, z - 2)) / 4;
      return g < Math.tan((40 * Math.PI) / 180);
    },
  };
}

export const MOUNTAIN_INFO = {
  get legs() { return PIECES.filter((p) => p.kind === 'leg' && !p.alt).length; },
  get landings() { return LANDINGS.length; },
  get height() { return HEND; },
  get branches() { return PIECES.filter((p) => p.kind === 'branch').length; },
  get rings() { return PIECES.filter((p) => p.kind === 'ring').map((p) => Math.hypot(p.xs[0], p.zs[0])); },
  zoneTops: ZONE_TOPS,
  coneSlopeAt: coneSlope,
};
