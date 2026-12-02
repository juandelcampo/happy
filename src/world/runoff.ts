// Por dónde corre el agua cuando llueve: un mapa de escurrimiento de toda la
// montaña. Cada celda recibe la lluvia que cae sobre ella y la pasa a la
// vecina más baja (de las ocho); lo que llega a cada celda es toda la ladera
// que drena por ahí. Donde se junta mucha, en las canaletas, se forma un
// arroyito (lo dibuja el suelo, terrainMesh.ts).
//
// Usa la altura fina del terreno (sus crestas y canaletas guían el agua).
// Cuesta ~0,5 s en total, así que se arma de a poco, unos milisegundos por
// cuadro (runoffStep): la lluvia llega minutos después de empezar. Solo se ve.

import { terrain } from './terrain.ts';

/** Lado de la celda (m). */
const CELL = 2;
/** Área drenada (m²) desde la que empieza a verse un hilo de agua, y la de un arroyito lleno. */
const MIN_AREA = 140;
const FULL_AREA = 2200;
const DX = [-1, 0, 1, -1, 1, -1, 0, 1];
const DZ = [-1, -1, -1, 0, 0, 1, 1, 1];

interface Grid {
  x0: number;
  z0: number;
  nx: number;
  nz: number;
  v: Float32Array;
}

let grid: Grid | null = null;
let job: Generator<void, Grid> | null = null;
/** Tiempo de cálculo acumulado (ms), para medir. */
export let RUNOFF_MS = 0;

function* build(): Generator<void, Grid> {
  const T = terrain();
  const b = T.bounds;
  const nx = Math.floor((b.xMax - b.xMin) / CELL) + 1;
  const nz = Math.floor((b.zMax - b.zMin) / CELL) + 1;
  const n = nx * nz;
  const h = new Float32Array(n);
  for (let iz = 0; iz < nz; iz++) {
    for (let ix = 0; ix < nx; ix++) h[iz * nx + ix] = T.heightAt(b.xMin + ix * CELL, b.zMin + iz * CELL);
    if (iz % 2 === 1) yield;
  }

  // A dónde va el agua de cada celda (-1: un pozo, se queda) y cuántas le
  // mandan la suya.
  const to = new Int32Array(n).fill(-1);
  const donors = new Uint8Array(n);
  const DL = DX.map((dx, k) => Math.hypot(dx, DZ[k]) * CELL);
  for (let iz = 0; iz < nz; iz++) {
    for (let ix = 0; ix < nx; ix++) {
      const i = iz * nx + ix;
      let drop = 0;
      for (let k = 0; k < 8; k++) {
        const jx = ix + DX[k], jz = iz + DZ[k];
        if (jx < 0 || jz < 0 || jx >= nx || jz >= nz) continue;
        const j = jz * nx + jx;
        const s = (h[i] - h[j]) / DL[k];
        if (s > drop) {
          drop = s;
          to[i] = j;
        }
      }
      if (to[i] >= 0) donors[to[i]]++;
    }
    if (iz % 8 === 7) yield;
  }

  // De las cumbres hacia abajo: una celda pasa su agua cuando ya le llegó
  // toda la de arriba (orden topológico, sin ordenar por altura).
  yield;
  const acc = new Float32Array(n).fill(CELL * CELL);
  const queue = new Int32Array(n);
  let qh = 0, qt = 0;
  for (let i = 0; i < n; i++) {
    if (donors[i] === 0) queue[qt++] = i;
    if (i % 60000 === 59999) yield;
  }
  while (qh < qt) {
    const i = queue[qh++];
    const j = to[i];
    if (j >= 0) {
      acc[j] += acc[i];
      if (--donors[j] === 0) queue[qt++] = j;
    }
    if (qh % 20000 === 0) yield;
  }

  // Intensidad 0..1 (logarítmica: un arroyo que junta el doble no es el doble
  // de ancho).
  const lo = Math.log(MIN_AREA), hi = Math.log(FULL_AREA);
  const raw = h; // ya no hace falta la altura
  for (let i = 0; i < n; i++) {
    raw[i] = Math.min(1, Math.max(0, (Math.log(acc[i]) - lo) / (hi - lo)));
    if (i % 30000 === 29999) yield;
  }
  // Dos pasadas de suavizado: el agua pasa de celda en celda en ocho
  // direcciones y, sin esto, el arroyo baja en escalones de 45°.
  const v = acc;
  for (let pass = 0; pass < 2; pass++) {
    const src = pass === 0 ? raw : v, dst = pass === 0 ? v : raw;
    for (let iz = 0; iz < nz; iz++) {
      for (let ix = 0; ix < nx; ix++) {
        let s = 0, w = 0;
        for (let dz = -1; dz <= 1; dz++)
          for (let dx = -1; dx <= 1; dx++) {
            const jx = ix + dx, jz = iz + dz;
            if (jx < 0 || jz < 0 || jx >= nx || jz >= nz) continue;
            const k = (dx === 0 ? 2 : 1) * (dz === 0 ? 2 : 1);
            s += src[jz * nx + jx] * k;
            w += k;
          }
        // El suavizado baja los picos de los hilos finos: se compensa.
        dst[iz * nx + ix] = Math.min(1, (s / w) * (pass === 1 ? 1.8 : 1));
      }
      if (iz % 8 === 7) yield;
    }
  }
  return { x0: b.xMin, z0: b.zMin, nx, nz, v: raw };
}

/**
 * Avanza el cálculo hasta `budgetMs` milisegundos. Devuelve true cuando el
 * mapa está listo (y sigue devolviendo true).
 */
export function runoffStep(budgetMs: number): boolean {
  if (grid) return true;
  job ??= build();
  const t0 = performance.now();
  while (performance.now() - t0 < budgetMs) {
    const r = job.next();
    if (r.done) {
      grid = r.value;
      job = null;
      break;
    }
  }
  RUNOFF_MS += performance.now() - t0;
  return grid !== null;
}

export function runoffReady(): boolean {
  return grid !== null;
}

/** Cuánta agua corre por (x, z) cuando llueve fuerte: 0 nada, 1 un arroyito. 0 si el mapa no está listo. */
export function runoffAt(x: number, z: number): number {
  const g = grid;
  if (!g) return 0;
  const fx = Math.min(g.nx - 1.001, Math.max(0, (x - g.x0) / CELL));
  const fz = Math.min(g.nz - 1.001, Math.max(0, (z - g.z0) / CELL));
  const ix = Math.floor(fx), iz = Math.floor(fz);
  const tx = fx - ix, tz = fz - iz;
  const i = iz * g.nx + ix;
  const a = g.v[i] + (g.v[i + 1] - g.v[i]) * tx;
  const c = g.v[i + g.nx] + (g.v[i + g.nx + 1] - g.v[i + g.nx]) * tx;
  return a + (c - a) * tz;
}

/**
 * Como runoffAt, pero con el cauce corrido de costado unos metros, con curvas
 * suaves: en una ladera pareja el agua del mapa baja en línea recta, y un
 * arroyo de verdad serpentea. Para dibujar, no para saber dónde hay agua.
 */
export function runoffMeanderAt(x: number, z: number): number {
  const mx =
    1.4 * Math.sin(z * 0.31 + 1.7 * Math.sin(x * 0.07)) +
    0.7 * Math.sin(z * 0.73 + x * 0.21 + 2.1);
  const mz =
    1.4 * Math.sin(x * 0.29 + 1.7 * Math.sin(z * 0.06 + 0.8)) +
    0.7 * Math.sin(x * 0.67 - z * 0.19 + 0.4);
  return runoffAt(x + mx, z + mz);
}
