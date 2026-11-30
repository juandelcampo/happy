// La rampa gris del hito 1: un recorrido de ~215 m que junta todos los
// tipos de terreno. Módulo puro (sin Three ni Rapier) para poder usarlo
// también en las simulaciones de tools/.

export type Surface = 'landing' | 'dirt' | 'gravel' | 'rock';

export interface Segment {
  name: string;
  length: number; // m sobre el eje Z
  slopeDeg: number;
  surface: Surface;
}

export const SEGMENTS: Segment[] = [
  { name: 'Rellano inicial', length: 15, slopeDeg: 0, surface: 'landing' },
  { name: 'Pendiente suave', length: 40, slopeDeg: 8, surface: 'dirt' },
  { name: 'Rellano 1', length: 13, slopeDeg: 0, surface: 'landing' },
  { name: 'Pedregal', length: 32, slopeDeg: 14, surface: 'gravel' },
  { name: 'Rellano 2', length: 12, slopeDeg: 0, surface: 'landing' },
  { name: 'Pendiente con resalte', length: 38, slopeDeg: 20, surface: 'rock' },
  { name: 'Rellano 3', length: 10, slopeDeg: 0, surface: 'landing' },
  { name: 'Pendiente fuerte', length: 40, slopeDeg: 28, surface: 'dirt' },
  { name: 'Rellano final', length: 15, slopeDeg: 0, surface: 'landing' },
];

/** Escalón de roca: hay que sostener el empuje al pasarlo. */
export const LEDGE = { z: 130, height: 0.35, width: 0.5 };

/** Frenos naturales: rocas fijas y un muro bajo. */
export interface Obstacle {
  kind: 'boulder' | 'wall';
  x: number;
  z: number;
  /** boulder: radio; wall: medio largo en X */
  size: number;
}
export const OBSTACLES: Obstacle[] = [
  { kind: 'boulder', x: -3.5, z: 58, size: 1.1 },
  { kind: 'wall', x: -5, z: 101.5, size: 3.5 },
  { kind: 'boulder', x: 4, z: 152, size: 1.3 },
  { kind: 'boulder', x: -6, z: 205, size: 1.0 },
];

export const COURSE_LENGTH = SEGMENTS.reduce((a, s) => a + s.length, 0);

// Grilla del terreno
export const GRID = {
  cell: 0.5,
  xMin: -20,
  xMax: 20,
  zMin: -10,
  zMax: COURSE_LENGTH + 10,
};
export const NX = Math.round((GRID.xMax - GRID.xMin) / GRID.cell); // subdivisiones en X
export const NZ = Math.round((GRID.zMax - GRID.zMin) / GRID.cell); // subdivisiones en Z

const CHANNEL_HALF = 9; // ancho útil a cada lado del centro

// ---------------------------------------------------------------------------
// Perfil longitudinal: pendientes suavizadas en las transiciones e integradas.

const PROFILE_STEP = 0.1;
const profileZ0 = GRID.zMin;
const profileN = Math.ceil((GRID.zMax - GRID.zMin) / PROFILE_STEP) + 2;
const profile = new Float32Array(profileN); // altura base por z
const profileSlope = new Float32Array(profileN); // pendiente nominal (grados)

function rawSlopeAt(z: number): number {
  if (z < 0) return 0;
  let acc = 0;
  for (const s of SEGMENTS) {
    if (z < acc + s.length) return s.slopeDeg;
    acc += s.length;
  }
  return 0;
}

(function buildProfile() {
  const raw = new Float32Array(profileN);
  for (let i = 0; i < profileN; i++) raw[i] = rawSlopeAt(profileZ0 + i * PROFILE_STEP);
  // Suavizado: media móvil de 3 m para que las transiciones sean curvas.
  const half = Math.round(1.5 / PROFILE_STEP);
  for (let i = 0; i < profileN; i++) {
    let sum = 0;
    let n = 0;
    for (let k = -half; k <= half; k++) {
      const j = Math.min(profileN - 1, Math.max(0, i + k));
      sum += raw[j];
      n++;
    }
    profileSlope[i] = sum / n;
  }
  let h = 0;
  for (let i = 0; i < profileN; i++) {
    profile[i] = h;
    h += Math.tan((profileSlope[i] * Math.PI) / 180) * PROFILE_STEP;
  }
  // Que la base (z = 0) quede a altura 0.
  const off = profile[Math.round((0 - profileZ0) / PROFILE_STEP)];
  for (let i = 0; i < profileN; i++) profile[i] -= off;
})();

function profileAt(z: number): number {
  const f = (z - profileZ0) / PROFILE_STEP;
  const i = Math.min(profileN - 2, Math.max(0, Math.floor(f)));
  const t = Math.min(1, Math.max(0, f - i));
  return profile[i] * (1 - t) + profile[i + 1] * t;
}

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

// Ruido de valor determinista, para que el suelo no sea perfectamente liso.
function hash2(x: number, z: number): number {
  let h = (x * 374761393 + z * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
function valueNoise(x: number, z: number): number {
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

/** Altura analítica del terreno (la grilla la muestrea). */
export function analyticHeight(x: number, z: number): number {
  let h = profileAt(z);
  // Escalón de roca
  h += LEDGE.height * smoothstep(LEDGE.z - LEDGE.width / 2, LEDGE.z + LEDGE.width / 2, z);
  // Paredes del canal: suben fuerte fuera del ancho útil.
  const w = Math.max(0, Math.abs(x) - CHANNEL_HALF);
  h += w * w * 0.45 + w * 0.8;
  // Paredes de las puntas
  if (z < -2) h += (-2 - z) * (-2 - z) * 0.6;
  if (z > COURSE_LENGTH + 2) h += (z - COURSE_LENGTH - 2) ** 2 * 0.6;
  // Irregularidad leve; más fuerte en el pedregal.
  const s = surfaceAt(z);
  const amp = s === 'gravel' ? 0.1 : s === 'rock' ? 0.08 : s === 'dirt' ? 0.07 : 0.05;
  h += (valueNoise(x * 0.9, z * 0.9) - 0.5) * amp * 2;
  h += (valueNoise(x * 3.1 + 17, z * 3.1) - 0.5) * amp;
  return h;
}

// ---------------------------------------------------------------------------
// Grilla de alturas: la misma para el render, la física y las consultas.

export const heights = new Float32Array((NX + 1) * (NZ + 1)); // [iz * (NX+1) + ix]
(function buildGrid() {
  for (let iz = 0; iz <= NZ; iz++) {
    const z = GRID.zMin + iz * GRID.cell;
    for (let ix = 0; ix <= NX; ix++) {
      const x = GRID.xMin + ix * GRID.cell;
      heights[iz * (NX + 1) + ix] = analyticHeight(x, z);
    }
  }
})();

/** Altura del suelo (interpolación bilineal de la grilla). */
export function heightAt(x: number, z: number): number {
  const fx = (x - GRID.xMin) / GRID.cell;
  const fz = (z - GRID.zMin) / GRID.cell;
  const ix = Math.min(NX - 1, Math.max(0, Math.floor(fx)));
  const iz = Math.min(NZ - 1, Math.max(0, Math.floor(fz)));
  const tx = Math.min(1, Math.max(0, fx - ix));
  const tz = Math.min(1, Math.max(0, fz - iz));
  const r = NX + 1;
  const a = heights[iz * r + ix];
  const b = heights[iz * r + ix + 1];
  const c = heights[(iz + 1) * r + ix];
  const d = heights[(iz + 1) * r + ix + 1];
  return (a * (1 - tx) + b * tx) * (1 - tz) + (c * (1 - tx) + d * tx) * tz;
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

export function segmentAt(z: number): Segment {
  if (z < 0) return SEGMENTS[0];
  let acc = 0;
  for (const s of SEGMENTS) {
    if (z < acc + s.length) return s;
    acc += s.length;
  }
  return SEGMENTS[SEGMENTS.length - 1];
}

export function surfaceAt(z: number): Surface {
  return segmentAt(z).surface;
}

/** Fricción del terreno según superficie. */
export const SURFACE_FRICTION: Record<Surface, number> = {
  landing: 0.95,
  dirt: 0.9,
  gravel: 0.45,
  rock: 0.8,
};

/** Velocidad relativa del empuje según superficie. */
export const SURFACE_SPEED: Record<Surface, number> = {
  landing: 1,
  dirt: 1,
  gravel: 0.85,
  rock: 0.95,
};

/** z inicial de cada tramo (para el panel de depuración). */
export function segmentStarts(): { name: string; z: number }[] {
  const out: { name: string; z: number }[] = [];
  let acc = 0;
  for (const s of SEGMENTS) {
    out.push({ name: s.name, z: acc });
    acc += s.length;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Piedritas: pequeñas, semienterradas. La piedra cabecea al pasarlas y, al
// soltarla, puede quedar anclada en una. Deterministas: siempre las mismas.

export interface Pebble {
  x: number;
  y: number; // centro
  z: number;
  r: number;
}

const PEBBLE_DENSITY: Record<Surface, number> = {
  landing: 0.6,
  dirt: 1.3,
  gravel: 0.4,
  rock: 0.8,
};

export const PEBBLES: Pebble[] = (() => {
  const out: Pebble[] = [];
  const cell = 0.7; // una tirada por celda
  for (let z = 0; z < COURSE_LENGTH; z += cell) {
    const dens = PEBBLE_DENSITY[surfaceAt(z)];
    for (let x = -8.5; x < 8.5; x += cell) {
      const ix = Math.round(x * 10), iz = Math.round(z * 10);
      const roll = hash2(ix * 7 + 1, iz * 13 + 5);
      const big = hash2(ix * 3 + 11, iz * 5 + 17) < 0.007;
      if (roll > dens && !big) continue;
      const px = x + hash2(ix + 101, iz + 7) * cell;
      const pz = z + hash2(ix + 33, iz + 211) * cell;
      const t = hash2(ix + 59, iz + 61);
      const r = big ? 0.1 + t * 0.04 : 0.03 + t * t * 0.055;
      out.push({ x: px, z: pz, r, y: heightAt(px, pz) + r * 0.3 });
    }
  }
  return out;
})();

// Índice espacial simple por fila de 1 m en Z, para consultas rápidas.
const pebbleRows: Pebble[][] = [];
for (const p of PEBBLES) (pebbleRows[Math.floor(p.z)] ??= []).push(p);

/**
 * ¿Hay una piedrita donde la piedra se puede calzar? Busca cuesta abajo del
 * centro de la piedra, en la franja donde apoyaría al retroceder.
 */
export function pebbleToWedge(x: number, z: number, downX: number, downZ: number, minR = 0.04): Pebble | null {
  let best: Pebble | null = null;
  for (let row = Math.floor(z) - 2; row <= Math.floor(z) + 2; row++) {
    for (const p of pebbleRows[row] ?? []) {
      if (p.r < minR) continue;
      const dx = p.x - x, dz = p.z - z;
      const along = dx * downX + dz * downZ;
      const lateral = Math.abs(-dx * downZ + dz * downX);
      if (along > 0.3 && along < 1.4 && lateral < 0.6 && (!best || p.r > best.r)) best = p;
    }
  }
  return best;
}
