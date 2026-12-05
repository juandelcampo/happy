// Dónde están las cosas del camino (los modelos, en props.ts). Nada está
// puesto para el jugador: alguien dejó una silla mirando el paisaje, un auto
// quedó enterrado, una cabeza de piedra asoma en la niebla. Los tiempos se
// mezclan: abajo más de lo nuestro, arriba más de lo antiguo, pero no del
// todo. Los juguetes (camello, león, dragón) y la plaza de juegos en lo
// alto son las tres metamorfosis; nunca se explica.
//
// Sin dependencias de dibujo: la física y el cuerpo los esquivan igual.

import type { PropKey } from './propCredits.gen.ts';
import { heightAt, terrain } from './terrain.ts';

/** Dónde: a lo largo de la ruta (s en m, off: + hacia la pared, − hacia afuera), en un rellano (a: hacia donde sigue la subida, c: + hacia la pared), en la cima, en la cueva (cave: m desde la boca hacia adentro, u: de costado), o en x/z del mundo (F8/F9 en desarrollo; adelante = hacia donde arranca el camino). */
type Anchor = { s: number; off: number } | { landing: number; a: number; c: number } | { summit: number; r: number } | { cave: number; u: number } | { x: number; z: number };

export interface Place {
  /** Un modelo, o 'lake': un laguito (se arma en props.ts). */
  key: PropKey | 'lake';
  at: Anchor;
  /** m: tamaño del lado más largo (o de la altura, con `byHeight`). */
  size: number;
  byHeight?: boolean;
  /** rad respecto de la ruta: 0 mira a lo largo de la subida; π/2 hacia la pared; −π/2 hacia afuera. */
  yaw?: number;
  /** Volcado: giro (rad) alrededor del eje de adelante (x) y del costado (z) del objeto. */
  tilt?: [number, number];
  /** m que se entierra. */
  sink?: number;
  /** Otro color de base (hex), en vez del del modelo. */
  color?: number;
  /** Sucio (0..1): manchas oscuras y tierra que sube desde el piso. */
  dirt?: number;
  /** Más claro (× el color): algunas texturas son tan oscuras que a contraluz quedan negras. */
  bright?: number;
  /** Plástico liso de este color en vez de la textura (quedan los pliegues del mapa de normales): la bolsa negra de la textura no se lee de noche. */
  plastic?: number;
  /** Radio (m) del piso que se aplana debajo (solo con x/z: el terreno se arma antes que esto). */
  pad?: number;
  /** Radio (m) con que estorba al cuerpo y a la piedra; nada si no estorba. */
  block?: number;
}

const OUT = -Math.PI / 2;

// Los rellanos están en s = 64, 164, 250 (la base), 338, 428, 510 (la
// ladera), 592, 660, 732 (los escalones), 797, 863, 927, 991 (las nubes),
// 1045, 1093, 1147 (sobre las nubes). Los desprendimientos, del lado de la
// pared en s = 84, 116, 140, 184, 222 y 268: ahí, nada de ese lado.
export const PLACES: Place[] = [
  // --- La base: lo nuestro, tirado en el desierto.
  // Su casa, a unos 40 m de donde arranca el camino: acaba de salir. Al
  // lado, el auto que lo dejó acá hace mucho.
  { key: 'houseViking', at: { x: 60.8, z: 475.1 }, size: 9, yaw: Math.PI, pad: 5.5 }, // la puerta, hacia el camino
  { key: 'car', at: { x: 62.5, z: 466.5 }, size: 4.6, yaw: 2.2, block: 2.2, bright: 1.7, pad: 3 },
  // Un basural en el primer rellano: un tacho grande y bolsas alrededor.
  { key: 'trashCan', at: { landing: 0, a: -2, c: -4.6 }, size: 1.25, byHeight: true, yaw: 0.4, block: 0.55, bright: 1.6 },
  { key: 'trashBag', at: { landing: 0, a: -3.1, c: -4.9 }, size: 0.85, byHeight: true, yaw: 1.1, block: 0.4, plastic: 0x5e6066 },
  { key: 'trashBag', at: { landing: 0, a: -1.0, c: -5.1 }, size: 0.75, byHeight: true, yaw: -0.6, block: 0.35, plastic: 0x5e6066 },
  { key: 'trashBag', at: { landing: 0, a: -2.6, c: -3.6 }, size: 0.8, byHeight: true, yaw: 2.6, block: 0.4, plastic: 0x5e6066 },
  { key: 'trashBag', at: { landing: 0, a: -4.0, c: -4.1 }, size: 0.7, byHeight: true, yaw: 0.2, block: 0.35, plastic: 0x5e6066 },
  { key: 'trashBag', at: { landing: 0, a: -1.3, c: -3.9 }, size: 0.65, byHeight: true, yaw: 1.9, block: 0.3, plastic: 0x5e6066 },
  // El camello, parado arriba de la piedra grabada de la partida (main.ts: props.perch).
  { key: 'camelToy', at: { x: 23, z: 459 }, size: 0.5, yaw: 1.2, bright: 1.5 },

  // Un rellano con agua: un laguito contra la pared, un árbol con hojas, y la cabeza de Esquilo mirándolo.
  { key: 'lake', at: { landing: 8, a: -1.5, c: 3.6 }, size: 5.2, block: 2 },
  { key: 'tree', at: { landing: 8, a: 2.6, c: 5.4 }, size: 5, byHeight: true, block: 0.4 },
  { key: 'aeschylus', at: { landing: 8, a: -5.6, c: 2.2 }, size: 1.8, byHeight: true, yaw: 0.6, block: 0.8 },

  // La silla de plástico mirando el paisaje, con el vino al lado: el rellano
  // de la mejor vista, recién salido de las nubes.
  { key: 'chair', at: { landing: 12, a: 0, c: -4.4 }, size: 0.85, byHeight: true, yaw: OUT, block: 0.45, color: 0xe8e4da, dirt: 0.5 },
  { key: 'flask', at: { landing: 12, a: 0.75, c: -4.75 }, size: 0.32, byHeight: true, bright: 2.5 },

  // --- Sobre las nubes. El equipo de donde sale la música (zoneMusic.ts: arranca
  // al salir de las nubes, justo debajo de este rellano).
  { key: 'radio', at: { landing: 13, a: -1.5, c: 4.6 }, size: 0.5, yaw: OUT + 0.25 },
  // La cueva (mountain.ts: CAVE; caveView.ts): al fondo el trono helado, a un
  // costado el esqueleto, y cerca de él las monedas.
  { key: 'throneFrozen', at: { cave: 13.5, u: 0 }, size: 2.2, byHeight: true, yaw: OUT, block: 0.8 },
  { key: 'skeleton', at: { cave: 9.5, u: -1.9 }, size: 1.1, yaw: OUT + 0.9, block: 0.5 },
  { key: 'coins', at: { cave: 8.6, u: -1.1 }, size: 0.5, yaw: 0.4, sink: -0.005, bright: 2.2 },
  { key: 'playground', at: { landing: 15, a: -1, c: 2.5 }, size: 5.4, yaw: 0.3, block: 2.2 },
  { key: 'slide', at: { summit: 0.9, r: 10.5 }, size: 2.1, byHeight: true, yaw: 0, block: 0.9 },
  // La caja que alimenta el cartel (está del lado opuesto a la llegada, a r − 3).
  { key: 'electricBox', at: { summit: Math.PI + 0.28, r: 9.4 }, size: 2.1, byHeight: true, yaw: 0, block: 0.7 },
];

export interface Resolved {
  place: Place;
  x: number;
  z: number;
  /** Hacia dónde mira el objeto (rad, como lookYaw: 0 hacia −Z). */
  yaw: number;
}

/** El recorrido, con la distancia acumulada (solo en la montaña). */
function routeData() {
  const T = terrain();
  if (!T.route || T.name !== 'montaña') return null;
  const route = T.route;
  const cum = [0];
  for (let i = 1; i < route.length; i++) cum.push(cum[i - 1] + Math.hypot(route[i].x - route[i - 1].x, route[i].z - route[i - 1].z));
  return { route, cum, summit: T.summit! };
}

/** Un marco en (x, z): adelante (t) y hacia la pared (n, hacia el eje de la montaña). */
function frame(x: number, z: number, tx: number, tz: number, cx: number, cz: number) {
  let nx = cx - x, nz = cz - z;
  const along = nx * tx + nz * tz;
  nx -= tx * along;
  nz -= tz * along;
  const l = Math.hypot(nx, nz) || 1;
  return { tx, tz, nx: nx / l, nz: nz / l };
}

/** Dónde queda cada cosa (los rellanos y la ruta de la montaña). */
export function resolvePlaces(): Resolved[] {
  const d = routeData();
  if (!d) return [];
  const { route, cum, summit } = d;
  const T = terrain();
  const yawOf = (dx: number, dz: number) => Math.atan2(-dx, -dz);
  const out: Resolved[] = [];
  for (const place of PLACES) {
    const at = place.at;
    let x: number, z: number, f: ReturnType<typeof frame>;
    if ('s' in at) {
      const i = Math.max(1, Math.min(route.length - 2, cum.findIndex((c) => c >= at.s)));
      const a = route[i - 1], b = route[i + 1];
      const tl = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      f = frame(route[i].x, route[i].z, (b.x - a.x) / tl, (b.z - a.z) / tl, summit.x, summit.z);
      x = route[i].x + f.nx * at.off;
      z = route[i].z + f.nz * at.off;
    } else if ('landing' in at) {
      const L = T.landings[at.landing];
      if (!L) continue;
      // yaw del rellano: hacia donde sigue la subida (0 = −Z).
      f = frame(L.x, L.z, -Math.sin(L.yaw), -Math.cos(L.yaw), summit.x, summit.z);
      x = L.x + f.tx * at.a + f.nx * at.c;
      z = L.z + f.tz * at.a + f.nz * at.c;
    } else if ('x' in at) {
      // Adelante: hacia el arranque del camino.
      x = at.x;
      z = at.z;
      const dx = T.start.x - x, dz = T.start.z - z, l = Math.hypot(dx, dz) || 1;
      f = { tx: dx / l, tz: dz / l, nx: -dz / l, nz: dx / l };
    } else if ('cave' in at) {
      const cv = T.cave;
      if (!cv || !cv.len) continue;
      f = { tx: cv.tx, tz: cv.tz, nx: cv.nx, nz: cv.nz };
      x = cv.x + cv.nx * at.cave + cv.tx * at.u;
      z = cv.z + cv.nz * at.cave + cv.tz * at.u;
    } else {
      // En la cima: hacia el último rellano, girado `summit` rad.
      const L = T.landings[T.landings.length - 1];
      const base = Math.atan2(L.z - summit.z, L.x - summit.x) + at.summit;
      x = summit.x + Math.cos(base) * at.r;
      z = summit.z + Math.sin(base) * at.r;
      // Mira hacia el centro.
      f = { tx: (summit.x - x) / at.r, tz: (summit.z - z) / at.r, nx: 0, nz: 0 };
    }
    // Girado `yaw` desde "a lo largo" hacia la pared.
    const k = place.yaw ?? 0;
    const dx = f.tx * Math.cos(k) + f.nx * Math.sin(k);
    const dz = f.tz * Math.cos(k) + f.nz * Math.sin(k);
    out.push({ place, x, z, yaw: yawOf(dx, dz) });
  }
  return out;
}

/**
 * Al revés que resolvePlaces: dónde está un punto, en los mismos términos
 * que PLACES (para ubicar cosas parándose en el lugar: F8 en desarrollo).
 */
export function locate(x: number, z: number): { landing: number; a: number; c: number; dLanding: number; s: number; off: number } | null {
  const d = routeData();
  if (!d) return null;
  const { route, cum, summit } = d;
  const T = terrain();
  // El rellano más cercano, en su marco.
  let li = 0;
  for (let i = 1; i < T.landings.length; i++)
    if (Math.hypot(T.landings[i].x - x, T.landings[i].z - z) < Math.hypot(T.landings[li].x - x, T.landings[li].z - z)) li = i;
  const L = T.landings[li];
  const f = frame(L.x, L.z, -Math.sin(L.yaw), -Math.cos(L.yaw), summit.x, summit.z);
  const a = (x - L.x) * f.tx + (z - L.z) * f.tz, c = (x - L.x) * f.nx + (z - L.z) * f.nz;
  // El punto de la ruta más cercano.
  let bi = 1, bd = Infinity;
  for (let i = 1; i < route.length - 1; i++) {
    const dd = Math.hypot(route[i].x - x, route[i].z - z);
    if (dd < bd) {
      bd = dd;
      bi = i;
    }
  }
  const p = route[bi - 1], q = route[bi + 1];
  const tl = Math.hypot(q.x - p.x, q.z - p.z) || 1;
  const g = frame(route[bi].x, route[bi].z, (q.x - p.x) / tl, (q.z - p.z) / tl, summit.x, summit.z);
  const along = (x - route[bi].x) * g.tx + (z - route[bi].z) * g.tz;
  const off = (x - route[bi].x) * g.nx + (z - route[bi].z) * g.nz;
  return { landing: li, a, c, dLanding: Math.hypot(a, c), s: cum[bi] + along, off };
}

/** Dónde aplanar el piso (mountain.ts lo hace al armar el terreno). */
export function groundPads(): { x: number; z: number; r: number }[] {
  const out: { x: number; z: number; r: number }[] = [];
  for (const p of PLACES) if (p.pad && 'x' in p.at) out.push({ x: p.at.x, z: p.at.z, r: p.pad });
  return out;
}

/** Lo que estorba, para el cuerpo (walk.ts) y la piedra (props.ts arma los cuerpos). */
export const PROP_BLOCKERS: { x: number; z: number; r: number }[] = [];

export function computeBlockers(list: Resolved[]): void {
  PROP_BLOCKERS.length = 0;
  for (const r of list) if (r.place.block) PROP_BLOCKERS.push({ x: r.x, z: r.z, r: r.place.block });
}

/** Altura donde apoyar algo de este ancho (lo más bajo de su huella: no flota). */
export function groundUnder(x: number, z: number, radius: number): number {
  let h = heightAt(x, z);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    h = Math.min(h, heightAt(x + Math.cos(a) * radius, z + Math.sin(a) * radius));
  }
  return h;
}
