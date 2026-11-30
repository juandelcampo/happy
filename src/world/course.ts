// La rampa gris del hito 1: un recorrido de ~215 m que junta todos los
// tipos de terreno. Sigue disponible para ajustar el empuje (?rampa).
// Módulo puro (sin Three ni Rapier).

import {
  type Landing,
  type Obstacle,
  type Pebble,
  type Surface,
  type TerrainDef,
  hash2,
  smoothstep,
  valueNoise,
} from './terrain.ts';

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
export const OBSTACLES: Obstacle[] = [
  { kind: 'boulder', x: -3.5, z: 58, size: 1.1 },
  { kind: 'wall', x: -5, z: 101.5, size: 3.5 },
  { kind: 'boulder', x: 4, z: 152, size: 1.3 },
  { kind: 'boulder', x: -6, z: 205, size: 1.0 },
];

export const COURSE_LENGTH = SEGMENTS.reduce((a, s) => a + s.length, 0);

const GRID = { cell: 0.5, xMin: -20, xMax: 20, zMin: -10, zMax: COURSE_LENGTH + 10 };
const NX = Math.round((GRID.xMax - GRID.xMin) / GRID.cell);
const NZ = Math.round((GRID.zMax - GRID.zMin) / GRID.cell);
const CHANNEL_HALF = 9;

// ---------------------------------------------------------------------------
// Perfil longitudinal: pendientes suavizadas en las transiciones e integradas.

const PROFILE_STEP = 0.1;
const profileZ0 = GRID.zMin;
const profileN = Math.ceil((GRID.zMax - GRID.zMin) / PROFILE_STEP) + 2;
const profile = new Float32Array(profileN);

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
  const slope = new Float32Array(profileN);
  const half = Math.round(1.5 / PROFILE_STEP);
  for (let i = 0; i < profileN; i++) {
    let sum = 0, n = 0;
    for (let k = -half; k <= half; k++) {
      sum += raw[Math.min(profileN - 1, Math.max(0, i + k))];
      n++;
    }
    slope[i] = sum / n;
  }
  let h = 0;
  for (let i = 0; i < profileN; i++) {
    profile[i] = h;
    h += Math.tan((slope[i] * Math.PI) / 180) * PROFILE_STEP;
  }
  const off = profile[Math.round((0 - profileZ0) / PROFILE_STEP)];
  for (let i = 0; i < profileN; i++) profile[i] -= off;
})();

function profileAt(z: number): number {
  const f = (z - profileZ0) / PROFILE_STEP;
  const i = Math.min(profileN - 2, Math.max(0, Math.floor(f)));
  const t = Math.min(1, Math.max(0, f - i));
  return profile[i] * (1 - t) + profile[i + 1] * t;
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

function rampSurface(z: number): Surface {
  return segmentAt(z).surface;
}

function analyticHeight(x: number, z: number): number {
  let h = profileAt(z);
  h += LEDGE.height * smoothstep(LEDGE.z - LEDGE.width / 2, LEDGE.z + LEDGE.width / 2, z);
  const w = Math.max(0, Math.abs(x) - CHANNEL_HALF);
  h += w * w * 0.45 + w * 0.8;
  if (z < -2) h += (-2 - z) * (-2 - z) * 0.6;
  if (z > COURSE_LENGTH + 2) h += (z - COURSE_LENGTH - 2) ** 2 * 0.6;
  const s = rampSurface(z);
  const amp = s === 'gravel' ? 0.1 : s === 'rock' ? 0.08 : s === 'dirt' ? 0.07 : 0.05;
  h += (valueNoise(x * 0.9, z * 0.9) - 0.5) * amp * 2;
  h += (valueNoise(x * 3.1 + 17, z * 3.1) - 0.5) * amp;
  return h;
}

const heights = new Float32Array((NX + 1) * (NZ + 1));
for (let iz = 0; iz <= NZ; iz++) {
  const z = GRID.zMin + iz * GRID.cell;
  for (let ix = 0; ix <= NX; ix++) heights[iz * (NX + 1) + ix] = analyticHeight(GRID.xMin + ix * GRID.cell, z);
}

function rampHeight(x: number, z: number): number {
  const fx = (x - GRID.xMin) / GRID.cell;
  const fz = (z - GRID.zMin) / GRID.cell;
  const ix = Math.min(NX - 1, Math.max(0, Math.floor(fx)));
  const iz = Math.min(NZ - 1, Math.max(0, Math.floor(fz)));
  const tx = Math.min(1, Math.max(0, fx - ix));
  const tz = Math.min(1, Math.max(0, fz - iz));
  const r = NX + 1;
  const a = heights[iz * r + ix], b = heights[iz * r + ix + 1];
  const c = heights[(iz + 1) * r + ix], d = heights[(iz + 1) * r + ix + 1];
  return (a * (1 - tx) + b * tx) * (1 - tz) + (c * (1 - tx) + d * tx) * tz;
}

// ---------------------------------------------------------------------------
// Piedritas

const PEBBLE_DENSITY: Record<Surface, number> = { landing: 0.6, dirt: 1.3, gravel: 0.4, rock: 0.8 };

const PEBBLES: Pebble[] = (() => {
  const out: Pebble[] = [];
  const cell = 0.7;
  for (let z = 0; z < COURSE_LENGTH; z += cell) {
    const dens = PEBBLE_DENSITY[rampSurface(z)];
    for (let x = -8.5; x < 8.5; x += cell) {
      const ix = Math.round(x * 10), iz = Math.round(z * 10);
      const roll = hash2(ix * 7 + 1, iz * 13 + 5);
      const big = hash2(ix * 3 + 11, iz * 5 + 17) < 0.007;
      if (roll > dens && !big) continue;
      const px = x + hash2(ix + 101, iz + 7) * cell;
      const pz = z + hash2(ix + 33, iz + 211) * cell;
      const t = hash2(ix + 59, iz + 61);
      const r = big ? 0.1 + t * 0.04 : 0.03 + t * t * 0.055;
      out.push({ x: px, z: pz, r, y: rampHeight(px, pz) + r * 0.3 });
    }
  }
  return out;
})();
const pebbleRows: Pebble[][] = [];
for (const p of PEBBLES) (pebbleRows[Math.floor(p.z)] ??= []).push(p);

/** z inicial de cada tramo. */
export function segmentStarts(): { name: string; z: number }[] {
  const out: { name: string; z: number }[] = [];
  let acc = 0;
  for (const s of SEGMENTS) {
    out.push({ name: s.name, z: acc });
    acc += s.length;
  }
  return out;
}

export function rampTerrain(): TerrainDef {
  const landings: Landing[] = segmentStarts().map((s) => ({ name: s.name, x: 0, z: s.z + 3, yaw: Math.PI }));
  const top = profileAt(COURSE_LENGTH);
  return {
    name: 'rampa',
    bounds: { xMin: GRID.xMin, xMax: GRID.xMax, zMin: GRID.zMin, zMax: GRID.zMax },
    heightAt: rampHeight,
    surfaceAt: (_x, z) => rampSurface(z),
    colorAt(x, z, _slope, out) {
      const surf = rampSurface(z);
      let g = surf === 'landing' ? 0.66 : surf === 'gravel' ? 0.5 : surf === 'rock' ? 0.58 : 0.6;
      g -= Math.min(0.12, Math.max(0, Math.abs(x) - 9) * 0.02);
      const n = Math.sin(x * 1.7 + z * 0.9) * Math.sin(z * 1.3 - x * 0.4) * 0.02;
      out[0] = g + n;
      out[1] = g + n;
      out[2] = g * 1.01 + n;
    },
    obstacles: OBSTACLES,
    pebblesIn(x0, z0, x1, z1) {
      const out: Pebble[] = [];
      for (let row = Math.floor(z0); row <= Math.floor(z1); row++) {
        for (const p of pebbleRows[row] ?? []) if (p.x >= x0 && p.x <= x1 && p.z >= z0 && p.z <= z1) out.push(p);
      }
      return out;
    },
    start: { x: 0, z: 4, yaw: Math.PI },
    landings,
    progressAt: (h) => Math.min(1, Math.max(0, h / top)),
    fixedTime: 0.4,
    summit: null,
    reachable: (x, z) => Math.abs(x) < 12 && z > -4 && z < COURSE_LENGTH + 4,
  };
}
