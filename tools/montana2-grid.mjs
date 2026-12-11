// La montaña de prueba (?montana2): «A Mountain» de hirnlaich (CC BY 4.0), del
// modelo (71 MB) a una grilla de alturas: public/prueba/montana2.bin, 701 × 701
// números de 16 bits (0 el pie, 65535 la cima), de norte a sur y de oeste a este.
//
// Uso: node tools/montana2-grid.mjs [a_mountain.glb]
import fs from 'node:fs';

const SRC = process.argv[2] ?? '/home/juan/Escritorio/ASSETS PARA HAPPY/compressed/a_mountain.glb';
const N = 701;
const b = fs.readFileSync(SRC);
const len = b.readUInt32LE(12), j = JSON.parse(b.subarray(20, 20 + len).toString()), bin = 28 + len;
const H = new Float32Array(N * N).fill(-1);
for (const mesh of j.meshes)
  for (const p of mesh.primitives) {
    const at = (i) => {
      const a = j.accessors[i], v = j.bufferViews[a.bufferView];
      return { a, o: bin + (v.byteOffset ?? 0) + (a.byteOffset ?? 0), st: v.byteStride };
    };
    const P = at(p.attributes.POSITION), I = at(p.indices), wide = I.a.componentType === 5125;
    const vert = (t) => {
      const i = wide ? b.readUInt32LE(I.o + t * 4) : b.readUInt16LE(I.o + t * 2), o = P.o + i * (P.st ?? 12);
      // El modelo va de −0,5 a 0,5.
      return [(b.readFloatLE(o) + 0.5) * (N - 1), b.readFloatLE(o + 4), (b.readFloatLE(o + 8) + 0.5) * (N - 1)];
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
let top = 0, holes = 0;
for (const h of H) {
  top = Math.max(top, h);
  if (h < 0) holes++;
}
const out = new Uint16Array(N * N);
for (let i = 0; i < out.length; i++) out[i] = Math.round((Math.max(0, H[i]) / top) * 65535);
fs.writeFileSync('public/prueba/montana2.bin', Buffer.from(out.buffer));
console.log(`✓ montana2.bin: ${(out.byteLength / 1024).toFixed(0)} KB, ${holes} puntos sin malla`);
