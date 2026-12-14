// Los pasillos del recinto, metro a metro (docs/recinto.md): cuánto falta para
// la salida, altura del piso, pendiente, qué tan hundido va (lo más bajo de las
// dos paredes, a 8 m del eje, sobre el piso) y cuánto del cartel se ve.
// Uso: node tools/pasillos.ts [cada-m]
import { readFileSync } from 'node:fs';
(globalThis as { location?: unknown }).location ??= { search: '' };
const { FOURTH_BARE } = await import('../src/world/montana2.ts');
const { useGameMountain } = await import('../test/montanaBot.ts');
const { heightAt } = await import('../src/world/terrain.ts');
await useGameMountain(new Uint16Array(readFileSync('public/prueba/montana4limpia.bin').buffer.slice(0)));
const every = Number(process.argv[2] ?? 4);
const g = FOURTH_BARE.signAt!;
// El cartel: cada letra, a media altura (como recinto-check, más corto).
const S = 0.5 * g.size, w = 10 * S, total = 5 * w + 4 * 1.6 * g.size, c = Math.cos(g.yaw), sn = Math.sin(g.yaw);
const base = heightAt(g.x, g.z) - 0.3 * g.size + 0.3 + 1.2 * g.size;
const pts = [0, 1, 2, 3, 4].flatMap((i) => [0.2, 0.8].map((fy) => {
  const lx = -total / 2 + i * (w + 1.6 * g.size) + w / 2;
  return { x: g.x + lx * c, y: base + fy * 14 * S, z: g.z - lx * sn };
}));
const sees = (ex: number, ez: number) => {
  const ey = heightAt(ex, ez) + 1.6;
  let n = 0;
  for (const p of pts) {
    const d = Math.hypot(p.x - ex, p.z - ez), k = Math.ceil(d / 0.5);
    let ok = true;
    for (let i = 1; i < k - 1 && ok; i++) { const t = i / k; if (heightAt(ex + (p.x - ex) * t, ez + (p.z - ez) * t) > ey + (p.y - ey) * t + 0.05) ok = false; }
    if (ok) n++;
  }
  return n / pts.length;
};
for (const [name, cut] of [['norte', FOURTH_BARE.cuts![1]], ['sur', FOURTH_BARE.cuts![2]]] as const) {
  const P = cut.path;
  const seg: { x: number; z: number; dx: number; dz: number }[] = [];
  for (let i = 1; i < P.length; i++) {
    const a = P[i - 1], b = P[i], l = Math.hypot(b.x - a.x, b.z - a.z);
    for (let t = 0; t < l; t += 0.5) seg.push({ x: a.x + ((b.x - a.x) * t) / l, z: a.z + ((b.z - a.z) * t) / l, dx: (b.x - a.x) / l, dz: (b.z - a.z) / l });
  }
  seg.push({ ...P[P.length - 1], dx: seg[seg.length - 1].dx, dz: seg[seg.length - 1].dz });
  const len = (seg.length - 1) * 0.5;
  console.log(`\npasillo ${name} (${len.toFixed(0)} m)\n  falta   piso  pend  hondo  cartel`);
  let maxSlope = 0, first = -1;
  for (let i = 0; i < seg.length; i++) {
    const p = seg[i], y = heightAt(p.x, p.z);
    if (i > 2) maxSlope = Math.max(maxSlope, Math.atan(Math.abs(y - heightAt(seg[i - 3].x, seg[i - 3].z)) / 1.5) * 57.3);
    const f = sees(p.x, p.z);
    if (f > 0.1 && first < 0) first = len - i * 0.5;
    if (i % (every * 2) && i !== seg.length - 1) continue;
    const l = heightAt(p.x - p.dz * 8, p.z + p.dx * 8), r = heightAt(p.x + p.dz * 8, p.z - p.dx * 8);
    const sl = i > 2 ? Math.atan(Math.abs(y - heightAt(seg[i - 3].x, seg[i - 3].z)) / 1.5) * 57.3 : 0;
    console.log(`  ${(len - i * 0.5).toFixed(0).padStart(5)} ${y.toFixed(1).padStart(6)} ${sl.toFixed(0).padStart(4)}° ${(Math.min(l, r) - y).toFixed(1).padStart(5)}  ${(f * 100).toFixed(0).padStart(4)} %`);
  }
  console.log(`  pendiente máxima ${maxSlope.toFixed(0)}°; el cartel asoma a ${first.toFixed(0)} m de la salida`);
}
