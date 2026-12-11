// La otra montaña de prueba (?montana3): «Red sand desert Canyon» de tbr27
// (CC BY 4.0), del modelo a una grilla de alturas: public/prueba/montana3.bin,
// 701 × 701 números de 16 bits (65535 = TOP metros), de norte a sur y de oeste a
// este.
//
// Como viene, la piedra no pasa de los 110 m: la frenan escalones. Acá se
// suavizan dos subidas y nada más: en el paso, la pendiente tiene un máximo; para
// abajo cae como arena amontonada y contra la pared queda el corte. El pico se
// baja a una loma sobre la meseta alta.
//
// Uso: node tools/montana3-grid.mjs [red_sand_desert_canyon.glb]
import fs from 'node:fs';
import { climbPath } from './climb-path.ts';
import { fbm, setTerrain, smoothstep } from '../src/world/terrain.ts';

const SRC = process.argv[2] ?? '/home/juan/Escritorio/ASSETS PARA HAPPY/compressed/red_sand_desert_canyon (1).glb';
const N = 701, CELL = 2, HALF = 700;
const TOP = 280;
/** Alto del modelo, con el pico entero (m). */
const HEIGHT = 260;
/** El pico: dónde está, hasta dónde llega, y de qué altura para arriba se aplasta. */
const PEAK = { x: -272, z: -151, r: 150, over: 0.12 };
const START = { x: -85, z: -662 };
/** Lo más empinado del paso, y cómo cae la arena a los lados y sube el corte. */
const GRADE = Math.tan((17 * Math.PI) / 180);
/** Cuánto puede caer el paso de costado: de 4 a 13°, según el lugar. */
const tilt = (x, z) => Math.tan(((4 + 9 * smoothstep(0.3, 0.6, fbm(x / 40 + 11, z / 40 + 5, 2))) * Math.PI) / 180);
/** Cuánto baja la arena a `o` metros del paso: un talud y después roca. */
const fall = (o, n) => 0.62 * Math.min(o, 5 + 12 * n) + 1.7 * Math.max(0, o - 5 - 12 * n);

const b = fs.readFileSync(SRC);
const len = b.readUInt32LE(12), j = JSON.parse(b.subarray(20, 20 + len).toString()), bin = 28 + len;
let H = new Float32Array(N * N).fill(-1);
for (const mesh of j.meshes)
  for (const p of mesh.primitives) {
    const at = (i) => {
      const a = j.accessors[i], v = j.bufferViews[a.bufferView];
      return { a, o: bin + (v.byteOffset ?? 0) + (a.byteOffset ?? 0), st: v.byteStride };
    };
    const P = at(p.attributes.POSITION), I = at(p.indices);
    const vert = (t) => {
      const o = P.o + b.readUInt32LE(I.o + t * 4) * (P.st ?? 12);
      // El modelo va de −0,99875 a 0,99875, con la altura en z.
      const g = (v) => (v / 1.9975 + 0.5) * (N - 1);
      return [g(b.readFloatLE(o)), b.readFloatLE(o + 8), g(-b.readFloatLE(o + 4))];
    };
    for (let t = 0; t < I.a.count; t += 3) {
      const [A, B, C] = [vert(t), vert(t + 1), vert(t + 2)];
      const det = (B[2] - C[2]) * (A[0] - C[0]) + (C[0] - B[0]) * (A[2] - C[2]);
      if (Math.abs(det) < 1e-9) continue;
      for (let z = Math.max(0, Math.ceil(Math.min(A[2], B[2], C[2]))); z <= Math.min(N - 1, Math.max(A[2], B[2], C[2])); z++)
        for (let x = Math.max(0, Math.ceil(Math.min(A[0], B[0], C[0]))); x <= Math.min(N - 1, Math.max(A[0], B[0], C[0])); x++) {
          const l1 = ((B[2] - C[2]) * (x - C[0]) + (C[0] - B[0]) * (z - C[2])) / det;
          const l2 = ((C[2] - A[2]) * (x - C[0]) + (A[0] - C[0]) * (z - C[2])) / det;
          const l3 = 1 - l1 - l2;
          if (Math.min(l1, l2, l3) < -1e-6) continue;
          H[z * N + x] = Math.max(H[z * N + x], l1 * A[1] + l2 * B[1] + l3 * C[1]);
        }
    }
  }
let raw = 0;
for (const h of H) raw = Math.max(raw, h);
H = H.map((h) => (Math.max(0, h) / raw) * HEIGHT);

const X = (i) => (i % N) * CELL - HALF, Z = (i) => Math.floor(i / N) * CELL - HALF;
const sample = (G, x, z) => {
  const fx = Math.min(N - 1.001, Math.max(0, (x + HALF) / CELL)), fz = Math.min(N - 1.001, Math.max(0, (z + HALF) / CELL));
  const i = Math.floor(fz) * N + Math.floor(fx), a = fx % 1, c = fz % 1;
  return (G[i] * (1 - a) + G[i + 1] * a) * (1 - c) + (G[i + N] * (1 - a) + G[i + N + 1] * a) * c;
};

// La meseta: la altura más repetida, en lo chato alrededor del pico.
const flat = [];
for (let i = N; i < N * N - N; i++) {
  const d = Math.hypot(X(i) - PEAK.x, Z(i) - PEAK.z);
  if (d < 60 || d > PEAK.r || H[i] < HEIGHT * 0.5) continue;
  if (Math.hypot(H[i + 1] - H[i - 1], H[i + N] - H[i - N]) / (2 * CELL) < Math.tan(0.2)) flat.push(H[i]);
}
flat.sort((p, q) => p - q);
const mesa = flat[Math.floor(flat.length / 2)];
console.log(`meseta: ${mesa.toFixed(0)} m (${flat[Math.floor(flat.length * 0.1)].toFixed(0)} a ${flat[Math.floor(flat.length * 0.9)].toFixed(0)}), ${(flat.length * CELL * CELL / 1e4).toFixed(1)} ha`);
for (let i = 0; i < N * N; i++) {
  const k = 1 - smoothstep(PEAK.r * 0.75, PEAK.r, Math.hypot(X(i) - PEAK.x, Z(i) - PEAK.z)), from = mesa + 4;
  if (k > 0 && H[i] > from) H[i] += (from + (H[i] - from) * PEAK.over - H[i]) * k;
}

// Las dos subidas: la más fácil, y la más fácil que no pase por la primera.
setTerrain({ heightAt: (x, z) => sample(H, x, z) });
const SUMMIT = { x: PEAK.x, z: PEAK.z };
const A = climbPath(START, SUMMIT, undefined, 4);
const far = (p, q, r) => Math.hypot(p.x - q.x, p.z - q.z) > r;
const B = climbPath(START, SUMMIT, (x, z) => far({ x, z }, START, 165) && far({ x, z }, SUMMIT, 110) && A.some((p, i) => i % 5 === 0 && !far(p, { x, z }, 55)), 4);
const before = H.slice();
const routes = [A, B].filter(Boolean).map((path) => {
  const h = path.map((p) => sample(before, p.x, p.z)), n = h.length;
  // La altura más parecida a la del terreno que no pasa de GRADE: el medio entre
  // la que lo tapa todo y la que lo corta todo.
  const up = h.slice(), lo = h.slice();
  for (let i = 1; i < n; i++) { up[i] = Math.max(up[i], up[i - 1] - GRADE); lo[i] = Math.min(lo[i], lo[i - 1] + GRADE); }
  for (let i = n - 2; i >= 0; i--) { up[i] = Math.max(up[i], up[i + 1] - GRADE); lo[i] = Math.min(lo[i], lo[i + 1] + GRADE); }
  let y = h.map((_, i) => (up[i] + lo[i]) / 2);
  for (let r = 0; r < 12; r++) y = y.map((v, i) => (i && i < n - 1 ? (y[i - 1] + 2 * v + y[i + 1]) / 4 : v));
  return { path, h, y };
});
const pile = new Float32Array(N * N).fill(-Infinity), cut = new Float32Array(N * N).fill(Infinity);
const near = new Float32Array(N * N).fill(Infinity), level = new Float32Array(N * N), wide = new Float32Array(N * N), was = new Float32Array(N * N);
const R = 90;
for (const { path, h, y } of routes)
  path.forEach((p, s) => {
    for (let iz = Math.ceil((p.z - R + HALF) / CELL); iz <= (p.z + R + HALF) / CELL; iz++)
      for (let ix = Math.ceil((p.x - R + HALF) / CELL); ix <= (p.x + R + HALF) / CELL; ix++) {
        if (ix < 0 || iz < 0 || ix >= N || iz >= N) continue;
        const i = iz * N + ix, x = X(i), z = Z(i), d = Math.hypot(x - p.x, z - p.z);
        if (d > R) continue;
        // El ancho del paso y los taludes cambian, para que no sea un camino.
        const r = (wide[i] ||= 3 + 9 * fbm(x / 22 + 3, z / 22 - 8, 3)), o = Math.max(0, d - r);
        const n = fbm(x / 17 - 6, z / 17 + 2, 3), t = tilt(p.x, p.z) * Math.min(d, r);
        pile[i] = Math.max(pile[i], y[s] - t - fall(o, n));
        cut[i] = Math.min(cut[i], y[s] + t + o * (0.8 + 2 * n));
        if (d < near[i]) { near[i] = d; level[i] = y[s]; was[i] = h[s]; }
      }
  });
let moved = 0;
for (let i = 0; i < N * N; i++) {
  if (near[i] === Infinity) continue;
  let v = Math.min(Math.max(H[i], pile[i]), Math.max(cut[i], pile[i]));
  // En el paso manda el tramo más cercano (en las curvas cerradas hay dos), y el
  // suelo cae de costado para donde caía la montaña.
  const t = tilt(X(i), Z(i)) * near[i], own = level[i] + Math.min(t, Math.max(-t, H[i] - was[i]));
  v += (own - v) * (1 - smoothstep(wide[i] - 1, wide[i] + 3, near[i]));
  if (Math.abs(v - H[i]) > 1) moved++;
  H[i] = v;
}
routes.forEach(({ path, h, y }, k) => {
  const dif = y.map((v, i) => v - h[i]), g = path.map((p, i) => { const q = path[Math.min(path.length - 1, i + 4)], m = path[Math.max(0, i - 4)]; return (Math.atan((sample(H, q.x, q.z) - sample(H, m.x, m.z)) / (Math.hypot(q.x - m.x, q.z - m.z) || 1)) * 180) / Math.PI; }).sort((p, q) => p - q);
  path.forEach((p, i) => { const q = path[Math.min(path.length - 1, i + 4)], m = sample(H, p.x, p.z), u = (Math.atan((sample(H, q.x, q.z) - m) / 4) * 180) / Math.PI; if (u > 24 && i % 4 === 0) console.log(`  ${u.toFixed(0)}° a ${i} m (${p.x.toFixed(0)}, ${p.z.toFixed(0)})`); });
  console.log(`subida ${k + 1}: ${path.length} m, sube p50 ${g[g.length >> 1].toFixed(0)}° p90 ${g[Math.floor(g.length * 0.9)].toFixed(0)}° máx ${g[g.length - 1].toFixed(0)}° | relleno máx ${Math.max(...dif).toFixed(0)} m, corte máx ${(-Math.min(...dif)).toFixed(0)} m, sin tocar (<1 m) ${((100 * dif.filter((v) => Math.abs(v) < 1).length) / dif.length).toFixed(0)}%`);
});
console.log(`terreno movido: ${((moved * CELL * CELL) / 1e4).toFixed(1)} ha de ${((H.filter((h) => h > 12).length * CELL * CELL) / 1e4).toFixed(0)}`);
const out = new Uint16Array(N * N);
for (let i = 0; i < out.length; i++) out[i] = Math.round((Math.min(TOP, Math.max(0, H[i])) / TOP) * 65535);
fs.writeFileSync('public/prueba/montana3.bin', Buffer.from(out.buffer));
if (process.env.OUT) fs.writeFileSync(process.env.OUT, JSON.stringify({ N, h: [...H].map((v) => +v.toFixed(1)), b: [...before].map((v) => +v.toFixed(1)), r: routes.map((r) => r.path.map((p, i) => [p.x, p.z, +r.y[i].toFixed(1), +r.h[i].toFixed(1)])) }));
console.log(`✓ montana3.bin: ${(out.byteLength / 1024).toFixed(0)} KB`);
