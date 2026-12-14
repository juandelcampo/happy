// El terreno activo (la rampa de prueba o la montaña) y las consultas
// genéricas que usa el resto del código: altura, pendiente, superficie,
// piedritas. Cada terreno implementa TerrainDef.

export type Surface = 'landing' | 'dirt' | 'gravel' | 'rock';

export interface Obstacle {
  /** relic: la piedra de alguien que subió antes (en la cima; relics.ts) */
  kind: 'boulder' | 'wall' | 'olive' | 'cypress' | 'ledge' | 'relic';
  x: number;
  z: number;
  /** boulder: radio; wall y ledge: medio largo; árboles: radio del tronco */
  size: number;
  /** ledge: orientación a lo largo de la ruta; relic: giro */
  yaw?: number;
  /** relic: semilla de su forma */
  variant?: number;
}

export interface Pebble {
  x: number;
  y: number; // centro
  z: number;
  r: number;
}

/** Peñasco solo visual (no choca). */
export interface Outcrop {
  x: number;
  y: number;
  z: number;
  size: number;
  yaw: number;
  variant: number;
}

/** Piezas del kit de ruinas (ver ruins.ts para sus medidas). */
export type RuinKind = 'shaft' | 'stump' | 'drum' | 'capital' | 'block' | 'lintel' | 'step';

/**
 * Una pieza de ruina, solo visual (no choca). `shaft` y `stump` tienen el
 * origen al pie; el resto, en el centro. La orientación se arma así: girar
 * `spin` sobre su eje, acostar (si `lay`, el eje queda hacia adelante),
 * inclinar (`tiltX` baja el frente, `tiltZ` levanta la derecha) y por último
 * `yaw`, como el resto del juego (adelante = (sin yaw, cos yaw)).
 */
export interface RuinPiece {
  kind: RuinKind;
  x: number;
  y: number;
  z: number;
  yaw: number;
  tiltX: number;
  tiltZ: number;
  lay: boolean;
  spin: number;
  /** escala general y estiramiento vertical extra (fustes partidos) */
  s: number;
  sy: number;
  /** tono (1 = el de la piedra) */
  tone: number;
}

/** Medidas del kit (m), compartidas por la ubicación y la geometría. */
export const RUIN_DIM = {
  colR: 0.45, // radio del fuste abajo
  shaftH: 3.6,
  stumpH: 1.3,
  drumH: 0.9,
  capitalH: 0.62,
  block: [1.2, 0.6, 0.6],
  lintel: [2.6, 0.75, 0.6],
  step: [2.4, 0.35, 1.4],
} as const;

export interface Landing {
  name: string;
  x: number;
  z: number;
  /** hacia dónde sigue la subida (yaw) */
  yaw: number;
}

/** El clima de una altura, antes de suavizarlo en el tiempo (weather.ts). */
export interface WeatherMix {
  cloud: number;
  rain: number;
  snow: number;
  storm: number;
  wind: number;
  heat: number;
  shade: number;
  dust: number;
  sand: number;
  clear: number;
  sandstorm: number;
}

export interface TerrainDef {
  name: 'rampa' | 'montaña' | 'prueba' | 'montana2' | 'montana3' | 'montana4' | 'montana4limpia';
  bounds: { xMin: number; xMax: number; zMin: number; zMax: number };
  /** Afuera de `bounds` sigue el desierto, sin fin (desert.ts): heightAt y colorAt valen en cualquier lado. */
  endless?: boolean;
  heightAt(x: number, z: number): number;
  surfaceAt(x: number, z: number): Surface;
  /** Freno del suelo suelto a una piedra que cae (1/s); 0 si no hay. */
  screeAt?(x: number, z: number): number;
  /** 0..1: dónde la piedra se va de lado (P.veer). */
  veerAt?(x: number, z: number): number;
  /** 0..1: dónde la piedra se va para donde cae el suelo de costado, según cuánto cae (P.sideHill). */
  sideHillAt?(x: number, z: number): number;
  /** Rocas grandes en el camino y alrededor: hay que rodearlas (rocks.ts). */
  rocks?: import('./rocks.ts').RockPlace[];
  /** Un escalón donde la piedra se traba y se la saca con vaivén (push.ts, updateSway). */
  swayAt?(x: number, z: number): boolean;
  /** Al pie de cada escalón, para ir a probarlos (F2). */
  steps?: { x: number; z: number }[];
  /** Cuánta nieve hay (0..1), para la malla. */
  snowAt?(x: number, z: number, slopeDeg: number): number;
  /**
   * Arenisca en capas (0..1): en lo empinado, el color lo pone la altura de
   * cada punto (en el shader; el color de los vértices de una pared alta se
   * estiraría). El color del vértice ahí es neutro (STRATA_AVG).
   */
  strataAt?(x: number, z: number): number;
  /** Preparar de a poco lo caro alrededor de (x, z), sin pasarse de `ms` (por cuadro). */
  warm?(x: number, z: number, ms: number): void;
  /** Luz que rebota (0..1): adentro de una grieta honda, las paredes al sol iluminan el fondo. */
  glowAt?(x: number, z: number, y: number): number;
  /** Color base del suelo (lineal), para la malla. */
  /** `y`: la altura del punto que se pinta (en una pared, varía sin que cambie x/z). */
  colorAt(x: number, z: number, slopeDeg: number, out: [number, number, number], y?: number): void;
  obstacles: Obstacle[];
  /** Piedritas en un rectángulo (deterministas). */
  pebblesIn(x0: number, z0: number, x1: number, z1: number): Pebble[];
  /** Peñascos por la ladera (solo se ven). */
  outcrops?: Outcrop[];
  /** Ruinas por la ladera (solo se ven). */
  ruins?: RuinPiece[];
  start: { x: number; z: number; yaw: number };
  /** Al arrancar ahí con la piedra, se mira a `start.yaw` (si no, cuesta arriba). */
  faceStart?: boolean;
  landings: Landing[];
  /** La ruta viable, de la base a la cima (para la caída del final). */
  route?: { x: number; z: number }[];
  /** 0 en la base, 1 en la cima: para la hora del día. */
  progressAt(height: number): number;
  /** Progreso (0..1 por altura) → hora (0..1): pares ordenados. */
  timeKeys?: [number, number][];
  /** Hora fija (rampa) o null (montaña: según la altura). */
  fixedTime: number | null;
  /** La cima; `entry`: un punto del camino justo antes de llegar (por ahí se entra). */
  summit: { x: number; z: number; y: number; r: number; entry?: { x: number; z: number } } | null;
  /** Altura sin la ruta tallada: para la caída final. */
  bareHeightAt?(x: number, z: number): number;
  /** Banco de nubes (zona 4): alturas de abajo y arriba. */
  clouds?: { bottom: number; top: number };
  /** false: sin el mar de nubes arriba del banco. */
  cloudSea?: boolean;
  /** Retoca el clima de la altura `h` (weather.ts) después de calcularlo. */
  weatherTune?(h: number, w: WeatherMix, x: number, z: number): void;
  /** Muy cerca, un vértice cada medio metro en vez de uno por metro. */
  fineMesh?: boolean;
  /** Bruma baja parado ahí: cuánta al ras de la salida (1/m) y cada cuántos metros de alto se afina (por e). */
  lowMistAt?(x: number, z: number): { density: number; height: number; /** Un banco cerrado: a cuántos m empieza, y cuánto (0..1) se está adentro. */ bank?: { start: number; k: number } };
  /** Sin rellanos: se guarda siempre donde se está (main.ts), y la piedra perdida vuelve a donde se quedó quieta por última vez. */
  saveAnywhere?: boolean;
  /**
   * El amanecer lo trae la piedra (Juan, 2026-12-10): antes de que caiga, de
   * noche y con la montaña perdida en el aire; con el golpe aclara detrás de
   * ella, aparece su silueta y el sol asoma, sin esperar a que se empuje.
   */
  dawnByStone?: boolean;
  /** Hacia dónde mira el jugador al empezar la llegada (yaw); sin esto, hacia la piedra y la montaña. */
  arrivalYaw?: number;
  /** El cartel en otro lugar que la cima (x, z: su centro; yaw: el frente mira hacia (sin yaw, cos yaw), como Sign; size: × el de siempre; r: m alrededor donde la piedra quieta termina la subida). */
  signAt?: { x: number; z: number; yaw: number; size: number; r: number };
  /** El cartel de la cima, perdido en la bruma: a estos metros empieza a asomar y a estos ya se ve entero. */
  signMist?: [number, number];
  /** El fulgor del cartel detrás de la cumbre, visto de lejos, para saber adónde ir (main.ts, post.ts). */
  summitLight?: boolean;
  /** Dónde está esa luz (y: el vidrio del panel; yaw: hacia dónde mira el vidrio, 0 = −Z); si no, sobre el cartel. */
  summitLightAt?: { x: number; z: number; y: number; yaw?: number };
  /** La caja que tira chispas, al lado del panel (y: a la altura de la caja). */
  summitSparkAt?: { x: number; z: number; y: number };
  /** Hasta dónde dibuja la cámara (m); si no, 1200. */
  viewFar?: number;
  /** Cuánto del aire de siempre hay parado ahí (0..1): menos, se ve más lejos. */
  airAt?(x: number, z: number): number;
  /** 0..1: cuánto se va al gris el tono general con las nubes y la lluvia. */
  rainGrey?: number;
  /** 0..1: la tormenta de nieve oscura, gris azulada, con siluetas (0: la de siempre, blanco cerrado). */
  stormDark?: number;
  /** Objetos propios de este terreno, puestos en x/z (en vez de los de la montaña). */
  places?: import('./propPlaces.ts').Place[];
  /** × lo que se aguanta sin cansarse (P.aerobic): en una montaña de pendientes suaves, menos. */
  aerobicScale?: number;
  /** × lo rápido que cansa empujar por encima de eso. */
  fatigueRate?: number;
  /** × lo que tarda en recuperarse descansando (la piedra quieta, o caminando). */
  restSlow?: number;
  /** 0..1: la piedra brilla apenas, cálida, y respira (sube y baja despacio). */
  rockGlow?: number;
  /** El brillo desde adentro (lo hundido, alumbra alrededor, se apaga al moverla); si no, parejo. */
  rockGlowInner?: boolean;
  /** Sin escalar (las manos no se agarran de la ladera). */
  noClimb?: boolean;
  /** Donde aparece el personaje cuando cae la piedra (si no, cerca de ella). */
  arrivalSpawn?: { x: number; z: number };
  /** De dónde cantan las chicharras (x, z, m); sin esto, de todos lados. */
  cicadas?: { x: number; z: number }[];
  /** La cueva (mountain.ts CAVE): boca en el piso, t a lo largo, n hacia adentro; len 0 = no hay. */
  cave?: { landing: number; halfW: number; height: number; len: number; lip: number; cut: number; x: number; z: number; y: number; tx: number; tz: number; nx: number; nz: number };
  /** 0..1: cara cortada a plomo por alguien (lisa, sin relieve); los cortes de massif.ts. */
  carveAt?(x: number, z: number): number;
  /** 0..1: bajo techo (los túneles): la luz del cielo no llega. */
  shelterAt?(x: number, z: number, y: number): number;
  /** La altura que se dibuja, si no es la que se pisa (la cueva: la montaña se ve entera). */
  renderHeightAt?(x: number, z: number): number;
  /** Cuánto se pueden pulir los cantos en el dibujo (terrainMesh.ts): [bajar, llenar], 0..1. Cerca de la ruta, nada (ahí se pisa). */
  polishAt?(x: number, z: number, out: [number, number]): void;
  /** ¿Puede llegar el jugador ahí? (para devolver la piedra si no). */
  reachable(x: number, z: number): boolean;
}

let T: TerrainDef | null = null;

export function setTerrain(t: TerrainDef): void {
  T = t;
}

export function terrain(): TerrainDef {
  if (!T) throw new Error('terreno no inicializado');
  return T;
}

/** El terreno, o null si todavía no hay (los tests del cuerpo corren sin terreno). */
export function terrainOrNull(): TerrainDef | null {
  return T;
}

export function heightAt(x: number, z: number): number {
  return T!.heightAt(x, z);
}

export function surfaceAt(x: number, z: number): Surface {
  return T!.surfaceAt(x, z);
}

/** Pendiente (grados, positiva cuesta arriba) en la dirección horizontal (dx, dz). */
export function slopeAlong(x: number, z: number, dx: number, dz: number, span = 0.8): number {
  const len = Math.hypot(dx, dz) || 1;
  const ux = dx / len;
  const uz = dz / len;
  const h1 = heightAt(x + ux * span, z + uz * span);
  const h0 = heightAt(x - ux * span, z - uz * span);
  return (Math.atan2(h1 - h0, 2 * span) * 180) / Math.PI;
}

/** Pendiente máxima del suelo en un punto (grados) y su dirección cuesta abajo. */
export function groundSlope(x: number, z: number, span = 0.8): { deg: number; downX: number; downZ: number } {
  const gx = (heightAt(x + span, z) - heightAt(x - span, z)) / (2 * span);
  const gz = (heightAt(x, z + span) - heightAt(x, z - span)) / (2 * span);
  const g = Math.hypot(gx, gz);
  return {
    deg: (Math.atan(g) * 180) / Math.PI,
    downX: g > 1e-6 ? -gx / g : 0,
    downZ: g > 1e-6 ? -gz / g : 0,
  };
}

/** Fricción del terreno según superficie. */
export const SURFACE_FRICTION: Record<Surface, number> = {
  landing: 0.95,
  dirt: 0.9,
  gravel: 0.45,
  rock: 0.8,
};

/** Agarre de los pies al empujar, según superficie (× la fuerza de las manos). */
export const SURFACE_FOOTING: Record<Surface, number> = {
  landing: 1,
  dirt: 1,
  gravel: 0.85,
  rock: 0.95,
};

/**
 * ¿Hay una piedrita donde la piedra se puede calzar? Busca cuesta abajo del
 * centro de la piedra, en la franja donde apoyaría al retroceder.
 */
export function pebbleToWedge(x: number, z: number, downX: number, downZ: number, minR = 0.04): Pebble | null {
  let best: Pebble | null = null;
  for (const p of T!.pebblesIn(x - 2, z - 2, x + 2, z + 2)) {
    if (p.r < minR) continue;
    const dx = p.x - x, dz = p.z - z;
    const along = dx * downX + dz * downZ;
    const lateral = Math.abs(-dx * downZ + dz * downX);
    if (along > 0.3 && along < 1.4 && lateral < 0.6 && (!best || p.r > best.r)) best = p;
  }
  return best;
}

// ---------------------------------------------------------------------------
// Ruido determinista compartido

export function hash2(x: number, z: number): number {
  let h = (x * 374761393 + z * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

export function valueNoise(x: number, z: number): number {
  const xi = Math.floor(x);
  const zi = Math.floor(z);
  const tx = x - xi;
  const tz = z - zi;
  const sx = tx * tx * (3 - 2 * tx);
  const sz = tz * tz * (3 - 2 * tz);
  const a = hash2(xi, zi);
  const b = hash2(xi + 1, zi);
  const c = hash2(xi, zi + 1);
  const d = hash2(xi + 1, zi + 1);
  return (a * (1 - sx) + b * sx) * (1 - sz) + (c * (1 - sx) + d * sx) * sz;
}

/** Ruido fractal 0..1 aprox. */
export function fbm(x: number, z: number, octaves = 4): number {
  let sum = 0, amp = 0.5, f = 1, norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += valueNoise(x * f + i * 17.3, z * f - i * 9.1) * amp;
    norm += amp;
    amp *= 0.5;
    f *= 2.03;
  }
  return sum / norm;
}

export function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/**
 * El centro de una roca suelta (la bola de su choque y el dibujo): en lo más
 * bajo de su huella. Al pie de una pared el suelo del centro ya sube, y
 * apoyada ahí quedaba colgada.
 */
export function boulderCenterY(o: { x: number; z: number; size: number }): number {
  const e = o.size * 0.7;
  const low = Math.min(heightAt(o.x, o.z), heightAt(o.x + e, o.z), heightAt(o.x - e, o.z), heightAt(o.x, o.z + e), heightAt(o.x, o.z - e));
  return low + o.size * 0.45;
}
