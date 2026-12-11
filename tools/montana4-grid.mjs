// La cuarta montaña de prueba (?montana4): «Rugged_terrain» de Kubocarte (CC BY
// 4.0), del modelo (90 MB) a una grilla de alturas: public/prueba/montana4.bin,
// 1001 × 1001 números de 16 bits, uno cada 2 m (65535 la cima), de norte a sur y
// de oeste a este.
//
// La forma no se toca. En lo tendido se alisan un poco las arrugas chicas, que
// trabarían la piedra; las paredes quedan como vienen. Y como el modelo es un
// cuadrado de 1400 m recortado, que por tres lados termina a 100 o 200 m de alto,
// alrededor sigue, espejado, y baja de a poco al desierto.
//
// Con --limpia (montana4limpia.bin), sin estirar ni alisar, y lo agregado empieza
// recién afuera. Solo se gastan las puntas, con un radio de ROUND metros y sin bajar
// nada más de WEAR_MAX: con 9 m y sin tope se iban rocas y filos enteros, y a Juan
// no le gustó. Las grietas y los huecos, como vienen (--puntas: tampoco eso).
//
// Uso: node tools/montana4-grid.mjs [--limpia [--puntas]] [rugged_terrain.glb]
import fs from 'node:fs';
import { fbm, smoothstep } from '../src/world/terrain.ts';

const CLEAN = process.argv.includes('--limpia');
const SRC = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? '/home/juan/Escritorio/ASSETS PARA HAPPY/compressed/rugged_terrain.glb';
const N = 701, M = 1001, CELL = 2;
const b = fs.readFileSync(SRC);
const len = b.readUInt32LE(12), j = JSON.parse(b.subarray(20, 20 + len).toString()), bin = 28 + len;
const H = new Float32Array(N * N).fill(-1);
for (const mesh of j.meshes)
  for (const p of mesh.primitives) {
    const at = (i) => {
      const a = j.accessors[i], v = j.bufferViews[a.bufferView];
      return { a, o: bin + (v.byteOffset ?? 0) + (a.byteOffset ?? 0), st: v.byteStride };
    };
    const P = at(p.attributes.POSITION), I = at(p.indices);
    const vert = (t) => {
      const o = P.o + b.readUInt32LE(I.o + t * 4) * (P.st ?? 12);
      // El modelo va de −0,998 a 0,998, con la altura en z.
      const g = (v) => (v / 1.996 + 0.5) * (N - 1);
      return [g(b.readFloatLE(o)), b.readFloatLE(o + 8), g(-b.readFloatLE(o + 4))];
    };
    for (let t = 0; t < I.a.count; t += 3) {
      const [A, B, C] = [vert(t), vert(t + 1), vert(t + 2)];
      const det = (B[2] - C[2]) * (A[0] - C[0]) + (C[0] - B[0]) * (A[2] - C[2]);
      if (Math.abs(det) < 1e-9) continue;
      for (let z = Math.max(0, Math.ceil(Math.min(A[2], B[2], C[2]) - 1e-3)); z <= Math.min(N - 1, Math.max(A[2], B[2], C[2]) + 1e-3); z++)
        for (let x = Math.max(0, Math.ceil(Math.min(A[0], B[0], C[0]) - 1e-3)); x <= Math.min(N - 1, Math.max(A[0], B[0], C[0]) + 1e-3); x++) {
          const l1 = ((B[2] - C[2]) * (x - C[0]) + (C[0] - B[0]) * (z - C[2])) / det;
          const l2 = ((C[2] - A[2]) * (x - C[0]) + (A[0] - C[0]) * (z - C[2])) / det;
          const l3 = 1 - l1 - l2;
          if (Math.min(l1, l2, l3) < -2e-3) continue;
          H[z * N + x] = Math.max(H[z * N + x], l1 * A[1] + l2 * B[1] + l3 * C[1]);
        }
    }
  }
let top = 0, holes = 0;
for (const h of H) {
  top = Math.max(top, h);
  if (h < 0) holes++;
}
// Metros del modelo, ya con el alto del juego (Spec.height en montana2.ts).
const HEIGHT = CLEAN ? (top * 1400) / 1.996 : 330;
const raw = H.map((h) => (Math.max(0, h) / top) * HEIGHT);
/** El promedio de `r` nodos alrededor, dos veces. */
const blur = (g, r) => {
  for (let k = 0; k < 2; k++)
    for (const step of [1, N]) {
      const from = g;
      g = from.map((_, i) => {
        const p = step === 1 ? i % N : Math.floor(i / N);
        let t = 0, n = 0;
        for (let d = -r; d <= r; d++) if (p + d >= 0 && p + d < N) { t += from[i + d * step]; n++; }
        return t / n;
      });
    }
  return g;
};
// Qué es pared lo dice la forma grande (unos 25 m), no cada escalón.
const soft = blur(raw, 3), big = blur(raw, 6);
const F = CLEAN ? raw : raw.map((h, i) => {
  const x = i % N, z = Math.floor(i / N);
  const gx = big[z * N + Math.min(N - 1, x + 1)] - big[z * N + Math.max(0, x - 1)], gz = big[Math.min(N - 1, z + 1) * N + x] - big[Math.max(0, z - 1) * N + x];
  const deg = (Math.atan(Math.hypot(gx, gz) / (2 * CELL)) * 180) / Math.PI;
  return h + (soft[i] - h) * 0.85 * (1 - smoothstep(24, 34, deg));
});
const ROUND = CLEAN && !process.argv.includes('--puntas') ? 2 : 0, WEAR_MAX = 1.5;
const out = new Uint16Array(M * M), all = new Float32Array(M * M), off = (M - N) / 2;
const fold = (i) => (i < 0 ? -i : i > N - 1 ? 2 * (N - 1) - i : i);
for (let iz = 0; iz < M; iz++)
  for (let ix = 0; ix < M; ix++) {
    const mx = ix - off, mz = iz - off;
    // Metros afuera (o adentro, negativo) del modelo.
    const dx = Math.max(-mx, mx - N + 1), dz = Math.max(-mz, mz - N + 1);
    const d = (dx > 0 && dz > 0 ? Math.hypot(dx, dz) : Math.max(dx, dz)) * CELL;
    const x = ix * CELL, z = iz * CELL;
    const wild = smoothstep(-70, 200 + 60 * (fbm(x / 150 + 3, z / 150 + 8, 3) - 0.5), d + 260 * (fbm(x / 210 + 1, z / 210 + 4, 2) - 0.5) * smoothstep(-90, 60, d) + 70 * (fbm(x / 45, z / 45, 3) - 0.5));
    const down = CLEAN ? wild * smoothstep(0, 120, d) : wild;
    // Corrido de costado cuanto más afuera, para que no se note el espejo.
    const slip = Math.max(0, d) * 0.35;
    const sx = Math.round(dx > dz ? mx : Math.min(N - 1, Math.max(0, mx + slip))), sz = Math.round(dx > dz ? Math.min(N - 1, Math.max(0, mz + slip)) : mz);
    all[iz * M + ix] = F[fold(sz) * N + fold(sx)] * (1 - down);
  }
/**
 * Por abajo de `g` pasa rodando un cuenco de radio `r`: queda lo que toca. Donde
 * el terreno es más ancho que el cuenco no cambia nada; una punta o un filo
 * quedan con su curva. (Una parábola: se puede hacer primero en x y después en z.)
 */
function wear(g, r) {
  const W = 14;
  for (const sign of [-1, 1])
    for (const step of [1, M]) {
      const from = g;
      g = from.map((_, i) => {
        const p = step === 1 ? i % M : Math.floor(i / M);
        let v = sign * -Infinity;
        for (let d = -W; d <= W; d++) {
          if (p + d < 0 || p + d >= M) continue;
          const q = from[i + d * step] - (sign * (d * CELL) ** 2) / (2 * r);
          if (sign * q > sign * v) v = q;
        }
        return v;
      });
    }
  return g;
}
const worn = ROUND ? wear(all, ROUND).map((h, i) => Math.max(h, all[i] - WEAR_MAX)) : all;
for (let i = 0; i < out.length; i++) out[i] = Math.round((Math.min(HEIGHT, Math.max(0, worn[i])) / HEIGHT) * 65535);
const name = CLEAN ? 'montana4limpia' : 'montana4';
fs.writeFileSync(`public/prueba/${name}.bin`, Buffer.from(out.buffer));
console.log(`✓ ${name}.bin (${HEIGHT.toFixed(1)} m): ${(out.byteLength / 1024).toFixed(0)} KB, ${holes} puntos sin malla`);
