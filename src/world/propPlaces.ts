// Dónde están las cosas del camino (los modelos, en props.ts). Nada está
// puesto para el jugador: alguien dejó una silla mirando el paisaje, un auto
// quedó enterrado, una cabeza de piedra asoma en la niebla. Los tiempos se
// mezclan: abajo más de lo nuestro, arriba más de lo antiguo, pero no del
// todo. Los juguetes (camello, león, dragón) y el tobogán en lo
// alto son las tres metamorfosis; nunca se explica.
//
// Sin dependencias de dibujo: la física y el cuerpo los esquivan igual.

import type { PropKey } from './propCredits.gen.ts';
import { BRIDGE, PUEBLO_HOUSES, STAIR, STREET_EDGE } from './massif.ts';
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
  /** Radio (m) del pie, para apoyarlo (si no, la huella: la copa de un árbol junto al agua lo hundiría hasta el fondo). */
  foot?: number;
  /** Radio (m) del piso que se aplana debajo (solo con x/z: el terreno se arma antes que esto). */
  pad?: number;
  /** La poza del oasis: el terreno la cava (pool.ts) y el agua es la de props.ts (poolWater). */
  pool?: boolean;
  /** Radio (m) con que estorba al cuerpo y a la piedra; nada si no estorba. */
  block?: number;
  /** Lo grande no entra en un círculo: varios, en el mundo (en vez de `block`). */
  blocks?: { x: number; z: number; r: number }[];
  /** m: no se ve hasta estar a esta distancia; ahí sale de la bruma de a poco (y alejándose bastante más, se vuelve a perder). Sólo con `relief`. */
  reveal?: number;
  /** Puesto a mano (el puente: lo que se pisa lo arma el terreno): la altura de su base, hacia dónde mira en el mundo (0 = −Z), y la escala por eje sobre `size`. */
  y?: number;
  worldYaw?: number;
  scale3?: [number, number, number];
  /** El puente: se le aplana el pretil de los costados al nivel del tablero. */
  noParapet?: boolean;
  /** Tallado en la montaña: la roca de las paredes (la misma textura, proyectada en el mundo, del color de la pared de al lado). */
  carved?: boolean;
  /** Con `carved`: conserva lo que su textura trae pintado (grietas, huecos), como claro y oscuro y como relieve de tantos m; su color, no. */
  relief?: number;
  /** Sólo una de las piezas del modelo (la i-ésima malla): las columnas vienen cuatro en un archivo. */
  part?: number;
  /** Una frase tallada en el objeto (la clave, en CARVED de inscriptions.ts), en la cara que mira hacia `from` (x, z: donde se para el que lee). */
  carve?: { phrase: string; from: { x: number; z: number } };
}

const OUT = -Math.PI / 2;

/** La meseta, del rellano (-150, -105) hacia (-182, -62): t m a lo largo, off m al costado. */
const COLUMNS: Place[] = (() => {
  const ax = -150, az = -105, dx = -182 - ax, dz = -62 - az, L = Math.hypot(dx, dz);
  const ux = dx / L, uz = dz / L;
  // [t, off, alto, pieza, hundido, giro, volcado]
  const G: [number, number, number, number, number, number, number][] = [
    [14, 6.5, 8.2, 0, 0.4, 0.3, 0],
    [17, -5.5, 7.1, 1, 0.9, 1.9, 0],
    [19.5, 9.8, 8.8, 2, 0.3, 4.1, 0.03],
    [22, -9.0, 6.0, 3, 1.4, 2.6, 0],
    [24.5, 3.9, 7.6, 1, 0.6, 5.2, 0],
    [27, -3.6, 8.5, 0, 0.5, 0.9, -0.04],
    [29, 12.5, 5.2, 3, 1.1, 3.3, 0],
    [31.5, -7.2, 7.9, 2, 0.4, 1.2, 0],
    [33, 6.8, 6.6, 1, 1.0, 4.6, 0.06],
    [36, -12.0, 8.4, 0, 0.7, 2.2, 0],
    [38.5, 2.4, 4.6, 3, 1.6, 0.4, 0],
    [41, 9.5, 7.3, 2, 0.5, 5.8, 0],
  ];
  return G.map(([t, off, h, part, sink, yaw, tilt]) => ({
    key: 'columns' as const,
    at: { x: ax + ux * t + uz * off, z: az + uz * t - ux * off },
    size: h,
    byHeight: true,
    part,
    sink,
    yaw,
    tilt: [tilt, 0] as [number, number],
    scale3: [0.62, 1, 0.62] as [number, number, number],
    color: 0xe2d4bc,
    bright: 2.2,
    dirt: 0.4,
    block: 0.7,
  }));
})();

/**
 * El anillo del cráter: columnas altas en ronda, alrededor de donde cae la
 * piedra. Por los dos huecos (hacia la montaña y hacia el llano) pasa el
 * camino. Unas en pie, otras partidas o caídas hace mucho, medio enterradas.
 * Una la rompe la piedra al caer (STRUCK): de ella queda el muñón y, tirada
 * hacia el cráter, la parte de arriba.
 */
export const STRUCK = {
  x: 35.0,
  z: 474.0,
  /** Lo que queda en pie (m) y lo que se partió (m). */
  stump: 6.8,
  top: 5.2,
  /** Hacia dónde cae lo de arriba (horizontal, unitario): con la piedra, que lo empuja de refilón. */
  dx: 0.35,
  dz: 0.937,
  part: 0,
};

const RING: Place[] = (() => {
  const col = { key: 'columns' as const, byHeight: true, scale3: [0.8, 1, 0.8] as [number, number, number], color: 0xe2d4bc, bright: 5.5, dirt: 0.35 };
  // Acostada a lo largo de (dx, dz) (lo de arriba de la columna hacia ese lado).
  const lying = (dx: number, dz: number) => Math.atan2(dx, dz) - Math.PI;
  const tan = (deg: number) => {
    const t = (deg * Math.PI) / 180;
    return lying(-Math.sin(t), Math.cos(t));
  };
  const S = STRUCK;
  return [
    // La que rompe la piedra: el muñón, y lo de arriba tirado hacia el cráter
    // (la misma pieza del set, la misma piedra). La cuarta pieza, la marrón con
    // franjas, no va en el anillo (Juan, 2026-12-09). Más fina que las otras:
    // del mismo grosor que lo que se le partió.
    { ...col, at: { x: S.x, z: S.z }, size: S.stump, part: 2, scale3: [0.62, 1, 0.62], sink: 0.3, worldYaw: 0.4, block: 1.0 },
    { ...col, at: { x: S.x + S.dx * (S.top / 2 + 1.2), z: S.z + S.dz * (S.top / 2 + 1.2) }, size: S.top, part: 2, sink: 0.35, tilt: [Math.PI / 2, 0.06], worldYaw: lying(S.dx, S.dz), block: 1.1 },
    // Del otro lado del hueco de la montaña, en pie.
    { ...col, at: { x: 48.2, z: 474.5 }, size: 11.2, part: 0, sink: 0.4, worldYaw: 1.3, block: 1.0 },
    { ...col, at: { x: 53.6, z: 479.3 }, size: 9.6, part: 2, sink: 0.5, worldYaw: 2.9, tilt: [0.04, -0.03], block: 1.0 },
    // Un muñón bajo, casi tapado.
    { ...col, at: { x: 53.1, z: 487.3 }, size: 3.1, part: 1, sink: 0.7, worldYaw: 5.1, block: 0.9 },
    // Caída hace mucho: acostada en la ronda, medio enterrada.
    { ...col, at: { x: 50.2, z: 493.7 }, size: 9.1, part: 0, sink: 0.55, tilt: [Math.PI / 2, 0], worldYaw: tan(50), block: 1.2 },
    // Del otro lado del hueco del llano.
    { ...col, at: { x: 36.1, z: 493.7 }, size: 10.4, part: 1, sink: 0.4, worldYaw: 0.8, block: 1.0 },
    { ...col, at: { x: 30.8, z: 488.7 }, size: 9.0, part: 0, sink: 0.5, worldYaw: 3.7, tilt: [0, 0.06], block: 1.0 },
    { ...col, at: { x: 31.3, z: 481.5 }, size: 7.8, part: 2, sink: 0.6, tilt: [Math.PI / 2, 0], worldYaw: tan(195), block: 1.2 },
  ];
})();

/** Donde cae la piedra en la montaña (ROUTE_START) y hacia dónde sale el camino (yaw): el anillo está armado alrededor. */
const RING_AT = { x: 43.716, z: 486.01, yaw: 0.0714 };

/**
 * El mismo anillo en otro lugar: alrededor de (x, z), con el hueco de la
 * montaña hacia donde sale el camino (yaw, como lookYaw: 0 hacia −Z) y el
 * del llano del lado de enfrente.
 */
export function ringAround(x: number, z: number, yaw: number): Place[] {
  const phi = RING_AT.yaw - yaw;
  const c = Math.cos(phi), sn = Math.sin(phi);
  return RING.map((p) => {
    const at = p.at as { x: number; z: number };
    const dx = at.x - RING_AT.x, dz = at.z - RING_AT.z;
    return { ...p, at: { x: x + dx * c - dz * sn, z: z + dx * sn + dz * c }, worldYaw: (p.worldYaw ?? 0) - phi };
  });
}

// Los rellanos: 1-3 en la base, 4 y 5 (el oasis) en la ladera; desde ahí,
// los del macizo (massif.ts): el pueblo, las agujas, la escalera (tres), la
// cornisa, la hondonada, los túneles, el agua quieta, el gran muro (tres),
// la meseta (dos), el arco, la salida (dos), los planos y la cima (dos) (6 a 25).
// `landing` cuenta desde 0: el oasis es el 4, los planos el 22.
export const PLACES: Place[] = [
  // --- La base: lo nuestro, tirado en el desierto.
  // Su casa, en el llano, a unos 40 m de donde arranca el camino: acaba de
  // salir. Al lado, el auto que lo dejó acá hace mucho. Delante, el muro.
  // Un basural al costado del primer rellano, al pie del muro, contra el
  // bloque grande que se cayó: un contenedor oxidado, una heladera vieja y
  // bolsas tiradas como cayeron, paradas, volcadas, desparramadas.
  { key: 'container', at: { x: 80.6, z: 458.0 }, size: 4.2, yaw: -1.45, block: 2, pad: 3, bright: 2.4 },
  // La pila, contra el frente y las puntas del contenedor; se tocan.
  { key: 'trashBag', at: { x: 82.4, z: 457.0 }, size: 0.9, byHeight: true, yaw: 0.4, block: 0.45, plastic: 0x5e6066 },
  { key: 'trashBag', at: { x: 82.9, z: 456.6 }, size: 0.75, byHeight: true, yaw: 2.1, tilt: [1.5, 0], plastic: 0x5e6066 },
  { key: 'trashBag', at: { x: 82.5, z: 457.8 }, size: 0.85, byHeight: true, yaw: -0.8, block: 0.4, plastic: 0x5e6066 },
  { key: 'trashBag', at: { x: 83.1, z: 457.4 }, size: 0.65, byHeight: true, yaw: 0.9, tilt: [0, 1.4], plastic: 0x5e6066 },
  { key: 'trashBag', at: { x: 82.3, z: 456.0 }, size: 0.7, byHeight: true, yaw: -2.6, tilt: [-1.4, 0.3], plastic: 0x5e6066 },
  { key: 'trashBag', at: { x: 82.6, z: 458.7 }, size: 0.6, byHeight: true, yaw: 1.7, plastic: 0x5e6066 },
  { key: 'trashBag', at: { x: 82.4, z: 459.5 }, size: 0.8, byHeight: true, yaw: 0.3, block: 0.4, plastic: 0x5e6066 },
  { key: 'trashBag', at: { x: 83.0, z: 459.1 }, size: 0.7, byHeight: true, yaw: -1.9, tilt: [1.4, 0.2], plastic: 0x5e6066 },
  { key: 'trashBag', at: { x: 83.4, z: 458.2 }, size: 0.55, byHeight: true, yaw: 2.4, plastic: 0x5e6066 },
  { key: 'trashBag', at: { x: 81.9, z: 455.3 }, size: 0.75, byHeight: true, yaw: 1.1, block: 0.4, plastic: 0x5e6066 },
  { key: 'trashBag', at: { x: 81.1, z: 455.1 }, size: 0.65, byHeight: true, yaw: -0.5, tilt: [1.5, 0], plastic: 0x5e6066 },
  // Las que rodaron o tiraron de lejos.
  { key: 'trashBag', at: { x: 84.2, z: 458.3 }, size: 0.55, byHeight: true, yaw: -2.2, tilt: [1.3, 0.3], plastic: 0x5e6066 },
  { key: 'trashBag', at: { x: 83.7, z: 455.8 }, size: 0.6, byHeight: true, yaw: 2.8, plastic: 0x5e6066 },
  { key: 'trashBag', at: { x: 80.7, z: 460.8 }, size: 0.7, byHeight: true, yaw: -1.2, tilt: [1.45, 0], plastic: 0x5e6066 },
  { key: 'trashBag', at: { x: 84.9, z: 456.9 }, size: 0.45, byHeight: true, yaw: 0.7, tilt: [0.4, -1.3], plastic: 0x5e6066 },
  { key: 'trashBag', at: { x: 81.7, z: 461.3 }, size: 0.6, byHeight: true, yaw: 0.2, plastic: 0x5e6066 },
  { key: 'trashBag', at: { x: 85.2, z: 459.0 }, size: 0.5, byHeight: true, yaw: 1.4, tilt: [1.5, 0], plastic: 0x5e6066 },
  { key: 'trashBag', at: { x: 84.0, z: 460.3 }, size: 0.65, byHeight: true, yaw: -2.9, plastic: 0x5e6066 },
  // La heladera, parada al lado del contenedor, apenas volcada contra él.
  { key: 'fridge', at: { x: 77.6, z: 460.9 }, size: 1.75, byHeight: true, yaw: 0.6, tilt: [0, -0.12], block: 0.6, dirt: 0.55, pad: 1.6 },
  // La botella de agua, tirada en la arena a la entrada de la ranura.
  { key: 'bottle', at: { x: 47.5, z: 470 }, size: 0.3, yaw: 0.7, tilt: [1.52, 0.1], sink: -0.02 },
  // Unos guantes, adentro de la ranura, al pie de la pared: alguien pasó antes.
  { key: 'glove', at: { x: 28.5, z: 432 }, size: 0.26, yaw: 2.1, dirt: 0.4 },
  // El camello, parado arriba de la piedra grabada de la partida (main.ts: props.perch).
  { key: 'camelToy', at: { x: 49.2, z: 487.4 }, size: 0.5, yaw: 1.2, bright: 1.5 },

  // Rellano 5: el oasis. La poza al pie de la pared del fondo, en la esquina
  // de afuera, fuera del paso (la piedra grabada de este rellano queda más allá, del otro lado del paso):
  // agua quieta casi al ras, orilla baja de arena mojada (pool.ts). De acá
  // sale la calle del pueblo.
  // (La cabeza de Esquilo, sacada por ahora: quizás más grande, más arriba.)
  { key: 'lake', at: { landing: 4, a: -5.2, c: -6.3 }, size: 11.6, pool: true, block: 3.8 },
  // Los dos árboles juntos, en el rincón de las dos paredes, sobre la tierra
  // del pie de la roca, inclinados sobre el agua (como las palmeras de las
  // fotos): el grande atrás, contra la pared; el chico adelante, más vencido,
  // de un verde más claro.
  { key: 'tree', at: { landing: 4, a: -6.5, c: -9.5 }, size: 5, byHeight: true, yaw: 1.3, tilt: [0.1, 0], foot: 0.3, block: 0.4 },
  { key: 'tree', at: { landing: 4, a: -5.5, c: -10.2 }, size: 3.8, byHeight: true, yaw: 0.9, tilt: [0.24, 0.04], foot: 0.3, color: 0xe4edc0, block: 0.35 },

  // El pueblo: la calle que sube desde el oasis entre dos paredes. Las casas
  // son la misma piedra, talladas en la pared (frente a la calle, el resto
  // metido en la roca: massif.ts PUEBLO_HOUSES, el nicho lo corta mountain.ts),
  // de un lado y del otro; en el rellano, las torres. Nadie.
  ...PUEBLO_HOUSES.map((hs): Place => {
    const deep = hs.size * hs.d;
    return {
      key: hs.key,
      at: { s: hs.s, off: hs.side * (STREET_EDGE + deep / 2 + 0.2) },
      size: hs.size,
      byHeight: true,
      yaw: hs.side > 0 ? OUT : -OUT,
      foot: deep / 2,
      // La losa de abajo del modelo, bajo la calle (asomaba como un cajón).
      sink: hs.key === 'massing22' ? 0.3 : hs.size * 0.12,
      block: deep / 2 - 0.5,
      carved: true,
    };
  }),

  // En los planos, sobre las nubes, mirando al horizonte (hacia el llano):
  // la silla de plástico, el vino al lado y, del otro lado, el equipo de donde
  // sale la música (zoneMusic.ts: arranca al salir de las nubes; main.ts la
  // pone en el equipo). Adelante = hacia el arranque: (0.191, 0.982); al
  // costado (−0.982, 0.191).
  // --- La cornisa: el puente sobre el tajo (massif.ts: BRIDGE). Hay que cruzarlo.
  { key: 'bridge', at: { x: BRIDGE.cx, z: BRIDGE.cz }, size: 71.82, y: BRIDGE.baseY, worldYaw: BRIDGE.yaw, scale3: [BRIDGE.sx, BRIDGE.sy, BRIDGE.sz], color: 0xd9c2a0, bright: 2.3, dirt: 0.35, noParapet: true },
  // --- El gran muro: la escalera redonda (massif.ts: STAIR) entre dos filas. Hay que subirla.
  { key: 'stairsRound', at: { x: STAIR.bx, z: STAIR.bz }, size: 14.63, y: STAIR.base, worldYaw: 0, scale3: [STAIR.s, STAIR.sy, STAIR.s], carved: true },
  // --- La meseta: el bebé de piedra, sentado, de 45 m. Mira hacia el sur, por
  // donde se llega: se lo ve primero en la bruma, con los brazos estirados;
  // el camino pasa al costado, debajo de su brazo.
  { key: 'stoneBaby', at: { x: -203, z: 2 }, size: 45, byHeight: true, worldYaw: -Math.PI / 2, carved: true, sink: 0.6, block: 15 },
  // Las columnas: un bosquecito de fustes finos, sueltos, unos más hundidos
  // en la arena que otros, alguno apenas torcido; el camino pasa entre ellos.
  // De qué templo eran, no se sabe.
  ...COLUMNS,
  ...RING,
  { key: 'chair', at: { x: -37.4, z: 69.4 }, size: 1.02, byHeight: true, block: 0.5, color: 0xe8e4da, dirt: 0.5, pad: 2.4 },
  { key: 'flask', at: { x: -37.92, z: 69.58 }, size: 0.32, byHeight: true, bright: 2.5 },
  { key: 'radio', at: { x: -36.5, z: 69.0 }, size: 0.5, yaw: 0.4 },
  // En el mismo llano, lejos (unos 50 m, del otro lado del camino), la casita
  // de adobe, con las ventanas hacia la silla. (Su frente es +X: +π/2.)
  { key: 'adobeHouse', at: { x: -66, z: 27 }, size: 4.2, byHeight: true, yaw: -0.36 + Math.PI / 2, pad: 5.5, block: 3 },
  // La cueva (mountain.ts: CAVE; caveView.ts): al fondo el trono helado, a un
  // costado el esqueleto, y cerca de él las monedas.
  { key: 'throneFrozen', at: { cave: 13.5, u: 0 }, size: 2.2, byHeight: true, yaw: OUT, block: 0.8 },
  { key: 'skeleton', at: { cave: 9.5, u: -1.9 }, size: 1.1, yaw: OUT + 0.9, block: 0.5 },
  { key: 'coins', at: { cave: 8.6, u: -1.1 }, size: 0.5, yaw: 0.4, sink: -0.005, bright: 2.2 },
  { key: 'slide', at: { summit: 0.9, r: 10.5 }, size: 2.1, byHeight: true, yaw: 0, block: 0.9 },
  // La caja que alimenta el cartel: detrás de las letras (el cartel está del
  // lado opuesto a la entrada, a r − 3), lejos de por donde se llega.
  { key: 'electricBox', at: { summit: Math.PI + 0.3, r: 17 }, size: 2.1, byHeight: true, yaw: Math.PI, block: 0.7 },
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
  const own = terrain().places;
  if (own) return own.flatMap((place) => ('x' in place.at ? [{ place, x: place.at.x, z: place.at.z, yaw: place.worldYaw ?? 0 }] : []));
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
      // En la cima: hacia por donde entra el camino, girado `summit` rad.
      const L = summit.entry ?? T.landings[T.landings.length - 1];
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
    out.push({ place, x, z, yaw: place.worldYaw ?? yawOf(dx, dz) });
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
  for (const r of list) {
    if (r.place.block) PROP_BLOCKERS.push({ x: r.x, z: r.z, r: r.place.block });
    if (r.place.blocks) PROP_BLOCKERS.push(...r.place.blocks);
  }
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
