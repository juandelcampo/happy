// ¿Por dónde llega la gente al recinto de la cima? Muchos jugadores salen de un
// punto y cada uno elige su camino (más corto o más tendido, con gustos
// distintos: ruido en el costo). Más empinado que TOPE (lo que sube la piedra)
// no se pasa. NATURAL=1: la cima sin el recinto ni sus entradas.
// SRC=x,z: desde ahí (por defecto, la salida). N: jugadores por gusto.
// Uso: node tools/approach.ts <salida.png>   (docs/recinto.md)
import { readFileSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const ROOT = '..'; // imports relativos a tools/
(globalThis as { location?: unknown }).location ??= { search: '' };
const M2 = await import(ROOT + '/src/world/montana2.ts');
const { setTerrain, heightAt } = await import(ROOT + '/src/world/terrain.ts');
const { PRUEBA_LOOK } = await import(ROOT + '/src/world/assetMountain.ts');
const { P } = await import(ROOT + '/src/config.ts');
if (P) Object.assign(P, PRUEBA_LOOK);
const spec = M2.FOURTH_BARE;
const poly = spec.basins![0].poly as [number, number][];
if (process.env.NATURAL) { spec.basins = []; spec.cuts = spec.cuts!.slice(0, 1); }
const grid = new Uint16Array(readFileSync('public/prueba/montana4limpia.bin').buffer.slice(0));
setTerrain(await M2.montana4BareTerrain(grid));

const TOPE = Number(process.env.TOPE ?? 44);
const C = 3, X0 = -820, X1 = 320, Z0 = -320, Z1 = 720;
const W = Math.ceil((X1 - X0) / C), H = Math.ceil((Z1 - Z0) / C);
const h = new Float32Array(W * H), deg = new Float32Array(W * H);
for (let i = 0; i < W * H; i++) h[i] = heightAt(X0 + (i % W) * C, Z0 + Math.floor(i / W) * C);
for (let i = 0; i < W * H; i++) {
  const x = i % W, z = Math.floor(i / W);
  const gx = (h[z * W + Math.min(W - 1, x + 1)] - h[z * W + Math.max(0, x - 1)]) / (2 * C);
  const gz = (h[Math.min(H - 1, z + 1) * W + x] - h[Math.max(0, z - 1) * W + x]) / (2 * C);
  deg[i] = (Math.atan(Math.hypot(gx, gz)) * 180) / Math.PI;
}
const inPoly = (x: number, z: number) => {
  let ins = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, az] = poly[j], [bx, bz] = poly[i];
    if (bz > z !== az > z && x < ((ax - bx) * (z - bz)) / (az - bz) + bx) ins = !ins;
  }
  return ins;
};
const target = new Uint8Array(W * H);
for (let i = 0; i < W * H; i++) target[i] = inPoly(X0 + (i % W) * C, Z0 + Math.floor(i / W) * C) ? 1 : 0;

// Ruido suave por jugador: a cada uno le gustan otras laderas.
function noiseField(seed: number, scale: number) {
  const g = 24, n = Math.ceil(W / g) + 2, m = Math.ceil(H / g) + 2, v = new Float32Array(n * m);
  let s = seed * 9973 + 1;
  for (let i = 0; i < v.length; i++) { s = (s * 16807) % 2147483647; v[i] = s / 2147483647; }
  const f = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) {
    const x = (i % W) / g, z = Math.floor(i / W) / g, ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz;
    const a = v[iz * n + ix], b = v[iz * n + ix + 1], c = v[(iz + 1) * n + ix], d = v[(iz + 1) * n + ix + 1];
    f[i] = 1 + scale * (a * (1 - fx) * (1 - fz) + b * fx * (1 - fz) + c * (1 - fx) * fz + d * fx * fz - 0.5) * 2;
  }
  return f;
}

const SRC = process.env.SRC ? process.env.SRC.split(',').map(Number) : null;
const start = SRC ? { x: SRC[0], z: SRC[1] } : spec.start!;
const at = (x: number, z: number) => Math.round((z - Z0) / C) * W + Math.round((x - X0) / C);
const s0 = at(start.x, start.z);
const D8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

function run(k: number, noise: Float32Array | null) {
  const d = new Float64Array(W * H).fill(Infinity), from = new Int32Array(W * H).fill(-1);
  const q: number[] = []; const qd: number[] = [];
  const push = (i: number, v: number) => {
    let n = q.push(i) - 1; qd.push(v);
    while (n) { const p = (n - 1) >> 1; if (qd[p] <= qd[n]) break; [q[p], q[n]] = [q[n], q[p]]; [qd[p], qd[n]] = [qd[n], qd[p]]; n = p; }
  };
  const pop = () => {
    const top = q[0], tv = qd[0], li = q.pop()!, lv = qd.pop()!;
    if (q.length) {
      q[0] = li; qd[0] = lv; let n = 0;
      for (;;) { const l = 2 * n + 1, r = l + 1; let m = n; if (l < q.length && qd[l] < qd[m]) m = l; if (r < q.length && qd[r] < qd[m]) m = r; if (m === n) break; [q[m], q[n]] = [q[n], q[m]]; [qd[m], qd[n]] = [qd[n], qd[m]]; n = m; }
    }
    return [top, tv];
  };
  d[s0] = 0; push(s0, 0);
  while (q.length) {
    const [i, v] = pop();
    if (v > d[i]) continue;
    if (target[i]) { const path: number[] = []; for (let j = i; j >= 0; j = from[j]) path.push(j); return path.reverse(); }
    const x = i % W, z = Math.floor(i / W);
    for (const [dx, dz] of D8) {
      const nx = x + dx, nz = z + dz;
      if (nx < 0 || nz < 0 || nx >= W || nz >= H) continue;
      const j = nz * W + nx;
      if (deg[j] > TOPE) continue;
      const step = Math.hypot(dx, dz) * C;
      const slope = (Math.atan(Math.abs(h[j] - h[i]) / step) * 180) / Math.PI;
      const c = step * (1 + (Math.max(deg[j], slope) / k) ** 3) * (noise ? noise[j] : 1);
      if (v + c < d[j]) { d[j] = v + c; from[j] = i; push(j, v + c); }
    }
  }
  return null;
}

const center = { x: -40, z: 148 };
const paths: number[][] = [];
const ends: { x: number; z: number; ang: number; k: number }[] = [];
const ks = [10, 14, 20, 30];
const N = Number(process.env.N ?? 10);
for (const k of ks)
  for (let r = 0; r < N; r++) {
    const p = run(k, r ? noiseField(r * 31 + k, 0.6) : null);
    if (!p) { console.log(`k${k} r${r}: no llega`); continue; }
    paths.push(p);
    const e = p[p.length - 1], x = X0 + (e % W) * C, z = Z0 + Math.floor(e / W) * C;
    const ang = (Math.atan2(x - center.x, z - center.z) * 180) / Math.PI; // 0 = norte(+z), 90 = este(+x)
    ends.push({ x, z, ang, k });
  }
// Agrupar por lado
const bins = new Map<number, typeof ends>();
for (const e of ends) { const b = Math.round(e.ang / 30) * 30; (bins.get(b) ?? bins.set(b, []).get(b)!).push(e); }
console.log(`${ends.length} jugadores, tope ${TOPE}°, ${process.env.NATURAL ? 'cima natural' : 'recinto actual'}`);
for (const [b, es] of [...bins].sort((a, b) => b[1].length - a[1].length)) {
  const mx = es.reduce((s, e) => s + e.x, 0) / es.length, mz = es.reduce((s, e) => s + e.z, 0) / es.length;
  console.log(`  lado ${String(b).padStart(4)}°: ${String(es.length).padStart(3)}  (llegan cerca de ${mx.toFixed(0)} / ${mz.toFixed(0)}; gustos k ${[...new Set(es.map((e) => e.k))].join(',')})`);
}

// Mapa
const out = process.argv[2] ?? 'approach.png';
const S = 1000, img = Buffer.alloc(S * (S * 3 + 1));
const vx0 = Number(process.env.VX ?? -330), vz0 = Number(process.env.VZ ?? 170), vr = Number(process.env.VR ?? 480);
const px = (x: number) => Math.round(((x - vx0 + vr) / (2 * vr)) * S), pz = (z: number) => Math.round(((z - vz0 + vr) / (2 * vr)) * S);
for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
  const wx = vx0 - vr + (x / S) * 2 * vr, wz = vz0 - vr + (y / S) * 2 * vr;
  const hh = heightAt(wx, wz), hx = heightAt(wx + 2, wz) - hh, hz = heightAt(wx, wz + 2) - hh;
  let v = Math.max(0.12, Math.min(1, 0.6 + (-hx * 0.5 - hz * 0.3) * 0.25));
  if (Math.abs((hh % 20) - 10) > 9.4) v *= 0.7;
  const sl = (Math.atan(Math.hypot(hx, hz) / 2) * 180) / Math.PI;
  const o = y * (S * 3 + 1) + 1 + x * 3;
  img[o] = v * (sl > TOPE ? 120 : 220); img[o + 1] = v * (sl > TOPE ? 90 : 190); img[o + 2] = v * (sl > TOPE ? 90 : 150);
}
const dot = (x: number, y: number, c: number[], r = 1) => { for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) { const X = x + a, Y = y + b; if (X < 0 || Y < 0 || X >= S || Y >= S) continue; const o = Y * (S * 3 + 1) + 1 + X * 3; img[o] = c[0]; img[o + 1] = c[1]; img[o + 2] = c[2]; } };
const kc: Record<number, number[]> = { 10: [40, 90, 255], 14: [0, 200, 220], 20: [60, 220, 60], 30: [255, 230, 0] };
paths.forEach((p, n) => { const c = kc[ks[Math.floor(n / N)]] ?? [255, 255, 255]; for (const i of p) dot(px(X0 + (i % W) * C), pz(Z0 + Math.floor(i / W) * C), c, 0); });
for (let i = 0; i < poly.length; i++) { const [ax, az] = poly[i], [bx, bz] = poly[(i + 1) % poly.length]; for (let t = 0; t <= 1; t += 0.01) dot(px(ax + (bx - ax) * t), pz(az + (bz - az) * t), [255, 60, 60], 0); }
for (const e of ends) dot(px(e.x), pz(e.z), [255, 0, 255], 3);
dot(px(start.x), pz(start.z), [255, 255, 255], 5);
const chunk = (type: string, data: Buffer) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td) >>> 0); return Buffer.concat([len, td, crc]); };
function crc32(buf: Buffer) { let c = ~0; for (const b of buf) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c; }
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(S, 0); ihdr.writeUInt32BE(S, 4); ihdr[8] = 8; ihdr[9] = 2;
writeFileSync(out, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(img)), chunk('IEND', Buffer.alloc(0))]));
console.log('mapa:', out);
