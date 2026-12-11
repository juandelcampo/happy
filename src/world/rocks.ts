// Las rocas grandes del camino: dónde apoya cada una y con qué choca. Las hay
// que estorban (hay que rodearlas) y las hay sueltas por la ladera. El lugar
// de cada una está en rockPlaces.gen.ts; el dibujo, en rocksView.ts.
//
// Sin dependencias de dibujo: la física y el cuerpo usan lo mismo.

import { BEACH_ROCKS } from './beachRocks.gen.ts';
import { groundSlope, heightAt, terrain } from './terrain.ts';

/**
 * [x, z, cuál (BEACH_ROCKS), escala, giro (rad), fracción de su alto que va
 * enterrada (al menos 0,22: el faldón de arena que traen del escaneo)]
 */
export type RockPlace = [number, number, number, number, number, number];

/** m: lo que asoma menos que esto no estorba (la piedra y el cuerpo le pasan por encima). */
const SOLID = 0.4;
/** Cuánto se acuesta con la ladera (0 a plomo, 1 del todo). */
const LEAN = 0.65;

export interface RockBody {
  place: RockPlace;
  x: number;
  y: number;
  z: number;
  q: { x: number; y: number; z: number; w: number };
  /** Las tajadas, en el mundo (x, y, z); ninguna si es tan chica que no estorba. */
  hulls: Float32Array[];
  /** Las mismas, vistas de arriba: polígonos convexos (x, z), para el cuerpo. */
  prints: [number, number][][];
  /** m: hasta dónde llega desde (x, z). */
  r: number;
  /** m que asoma del suelo. */
  top: number;
}

/** m: las que estorban, guardadas por zonas de este lado (todas entran en la suya y las de al lado). */
const ZONE = 24;
const zone = (x: number, z: number) => Math.floor(x / ZONE) * 4096 + Math.floor(z / ZONE);
let cache: { of: RockPlace[]; bodies: RockBody[]; zones: Map<number, RockBody[]> } | null = null;

export function rockBodies(): RockBody[] {
  const of = terrain().rocks;
  if (!of) return [];
  if (cache?.of !== of) {
    cache = { of, bodies: of.map(rockBody), zones: new Map() };
    for (const b of cache.bodies) {
      if (!b.prints.length) continue;
      const k = zone(b.x, b.z), list = cache.zones.get(k);
      if (list) list.push(b);
      else cache.zones.set(k, [b]);
    }
  }
  return cache.bodies;
}

export function rockBody(place: RockPlace): RockBody {
  const [x, z, id, s, yaw, sink] = place;
  const R = BEACH_ROCKS[id];
  const [sx, sy, sz] = R.size.map((v) => v * s);
  // Girada sobre sí, y después acostada hacia donde baja la ladera.
  const g = groundSlope(x, z, Math.max(sx, sz) * 0.4);
  const half = (Math.min(g.deg, 40) * LEAN * Math.PI) / 360;
  const cy = Math.cos(yaw / 2), wy = Math.sin(yaw / 2), ct = Math.cos(half), st = Math.sin(half);
  // Eje del volcado: horizontal, arriba × abajo de la ladera.
  const ax = g.downZ * st, az = -g.downX * st;
  const q = { x: ax * cy - az * wy, y: ct * wy, z: az * cy + ax * wy, w: ct * cy };
  const turn = (px: number, py: number, pz: number): [number, number, number] => {
    const tx = 2 * (q.y * pz - q.z * py), ty = 2 * (q.z * px - q.x * pz), tz = 2 * (q.x * py - q.y * px);
    return [px + q.w * tx + q.y * tz - q.z * ty, py + q.w * ty + q.z * tx - q.x * tz, pz + q.w * tz + q.x * ty - q.y * tx];
  };
  // Hundida hasta que no quede nada del pie en el aire.
  let y = heightAt(x, z) - sink * sy;
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const [dx, dy, dz] = turn(Math.cos(a) * sx * 0.36, sink * sy, Math.sin(a) * sz * 0.36);
    y = Math.min(y, heightAt(x + dx, z + dz) - dy);
  }
  let r = 0, top = 0;
  const hulls: Float32Array[] = [], prints: [number, number][][] = [];
  for (const h of R.hulls) {
    const out: number[] = [], flat: [number, number][] = [];
    for (let i = 0; i < h.length; i += 3) {
      const [dx, dy, dz] = turn(h[i] * s, h[i + 1] * s, h[i + 2] * s);
      // Y lo mismo bien abajo: que la piedra no encuentre un hueco en el pie.
      out.push(x + dx, y + dy, z + dz, x + dx, y + dy - sy * 0.6 - 0.5, z + dz);
      flat.push([x + dx, z + dz]);
      r = Math.max(r, Math.hypot(dx, dz));
      top = Math.max(top, y + dy - heightAt(x + dx, z + dz));
    }
    hulls.push(new Float32Array(out));
    prints.push(outline(flat));
  }
  if (top < SOLID) hulls.length = prints.length = 0;
  return { place, x, y, z, q, hulls, prints, r, top };
}

/** La envolvente convexa de unos puntos, en ronda. */
function outline(pts: [number, number][]): [number, number][] {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const side = (list: [number, number][]) => {
    const o: [number, number][] = [];
    for (const c of list) {
      while (o.length > 1) {
        const a = o[o.length - 2], b = o[o.length - 1];
        if ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0) break;
        o.pop();
      }
      o.push(c);
    }
    o.pop();
    return o;
  };
  return [...side(p), ...side(p.reverse())];
}

/** Distancia (m) a un polígono convexo, negativa adentro, y hacia dónde se sale. */
export function fromPrint(poly: [number, number][], x: number, z: number): { d: number; nx: number; nz: number } {
  let inside = true, best = Infinity, bx = 0, bz = 0, ex = 1, ez = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const ux = b[0] - a[0], uz = b[1] - a[1], l2 = ux * ux + uz * uz;
    if (l2 < 1e-9) continue;
    const px = x - a[0], pz = z - a[1];
    if (ux * pz - uz * px < 0) inside = false;
    const t = Math.min(1, Math.max(0, (px * ux + pz * uz) / l2));
    const dx = px - ux * t, dz = pz - uz * t, d = Math.hypot(dx, dz);
    if (d < best) {
      best = d;
      bx = dx;
      bz = dz;
      const l = Math.sqrt(l2);
      ex = uz / l;
      ez = -ux / l;
    }
  }
  if (best < 1e-6) return { d: 0, nx: ex, nz: ez };
  const k = (inside ? -1 : 1) / best;
  return { d: inside ? -best : best, nx: bx * k, nz: bz * k };
}

/** El cuerpo no las atraviesa: (x, z) llevado afuera, a `r` m. */
export function outOfRocks(x: number, z: number, r: number): [number, number] {
  if (!rockBodies().length) return [x, z];
  const x0 = x, z0 = z;
  for (let i = -1; i <= 1; i++)
    for (let j = -1; j <= 1; j++)
      for (const b of cache!.zones.get(zone(x0 + i * ZONE, z0 + j * ZONE)) ?? []) {
        if (Math.abs(b.x - x) > b.r + r || Math.abs(b.z - z) > b.r + r) continue;
        // (Dos pasadas: salir de una tajada puede meterlo en la de al lado.)
        for (let pass = 0; pass < 2; pass++)
          for (const p of b.prints) {
            const o = fromPrint(p, x, z);
            if (o.d >= r) continue;
            x += o.nx * (r - o.d);
            z += o.nz * (r - o.d);
          }
      }
  return [x, z];
}
