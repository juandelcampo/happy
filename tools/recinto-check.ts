// El recinto de la cima contra lo acordado (docs/recinto.md): desde la salida de
// cada pasillo, el cartel entero, de frente y a 40–90 m; desde afuera, nada.
// Uso: node tools/recinto-check.ts            el cartel como está
//      node tools/recinto-check.ts buscar     dónde ponerlo contra la pared oeste
//      node tools/recinto-check.ts en x z yaw [size]   probar un lugar
import { readFileSync } from 'node:fs';
import { useGameMountain } from '../test/montanaBot.ts';
import { heightAt } from '../src/world/terrain.ts';

await useGameMountain(new Uint16Array(readFileSync('public/prueba/montana4limpia.bin').buffer.slice(0)));
const { FOURTH_BARE } = await import('../src/world/montana2.ts');
const poly = FOURTH_BARE.basins![0].poly as [number, number][];
// Las entradas: la boca (afuera) y la salida al piso (el último punto del pasillo).
// Los cortes: 0 el callejón, 1 y 2 las entradas norte y sur; después, el escalón, la explanada y el ensanche.
const entries = FOURTH_BARE.cuts!.slice(1, 3).map((c, i) => ({ name: ['norte', 'sur'][i] ?? `entrada ${i}`, mouth: c.path[0], exit: c.path[c.path.length - 1] }));
const EYE = 1.6;

type Sign = { x: number; z: number; yaw: number; size: number };
/** Puntos del cartel (mundo): cada letra, abajo, al medio y arriba. Como sign.ts (letras de 5 × 7 m por size). */
function signPoints(g: Sign) {
  const S = 0.5 * g.size, w = 10 * S, total = 5 * w + 4 * 1.6 * g.size;
  const c = Math.cos(g.yaw), sn = Math.sin(g.yaw);
  const y0 = heightAt(g.x, g.z) - 0.3 * g.size;
  const gl = (lx: number) => heightAt(g.x + lx * c, g.z - lx * sn) - y0;
  const cxs = [0, 1, 2, 3, 4].map((i) => -total / 2 + i * (w + 1.6 * g.size) + w / 2);
  const gs = cxs.map((cx) => Math.max(gl(cx - w / 2), gl(cx + w / 2), gl(cx)));
  const base = Math.max(...gs) + 1.2 * g.size; // derecho: como el más alto (sign.ts, level)
  const pts: { x: number; y: number; z: number }[] = [];
  for (const cx of cxs) for (const fx of [-0.3, 0, 0.3]) for (const fy of [0.15, 0.5, 0.85]) {
    const lx = cx + fx * w;
    pts.push({ x: g.x + lx * c + 0.3 * sn, y: y0 + base + fy * 14 * S, z: g.z - lx * sn + 0.3 * c });
  }
  // Lo que queda entre el suelo y las letras: si pasa de ~2 m, se ven los caños colgando.
  const under = Math.max(...gs) - Math.min(...cxs.flatMap((cx) => [gl(cx - w / 2), gl(cx), gl(cx + w / 2)]));
  return { pts, total, under, top: y0 + base + 14 * S };
}
// Lo que hay encima (cosas y piedras de otros), como cilindros: radio y alto.
const lumps = [
  ...(FOURTH_BARE.things ?? []).map((t) => ({ x: t.at.x, z: t.at.z, r: t.block ?? (t.byHeight ? t.size * 0.4 : t.size / 2), h: t.byHeight ? t.size : t.size * 0.6 })),
  ...(FOURTH_BARE.relics ?? []).map((r) => ({ x: r.x, z: r.z, r: r.size * 0.6, h: r.size })),
];
const lumpAt = (x: number, z: number) => {
  let h = 0;
  for (const l of lumps) if ((x - l.x) ** 2 + (z - l.z) ** 2 < l.r * l.r) h = Math.max(h, l.h);
  return h;
};
/** ¿Se ve el punto desde el ojo? El terreno y lo que hay encima, cada medio metro. */
function sees(ex: number, ey: number, ez: number, p: { x: number; y: number; z: number }) {
  const d = Math.hypot(p.x - ex, p.z - ez), n = Math.ceil(d / 0.5);
  for (let i = 1; i < n - 1; i++) {
    const t = i / n;
    const x = ex + (p.x - ex) * t, z = ez + (p.z - ez) * t;
    if (heightAt(x, z) + lumpAt(x, z) > ey + (p.y - ey) * t + 0.05) return false;
  }
  return true;
}
const seenFrac = (x: number, z: number, g: Sign) => {
  const { pts } = signPoints(g), ey = heightAt(x, z) + EYE;
  return pts.filter((p) => sees(x, ey, z, p)).length / pts.length;
};
/** Cuántos grados del frente del cartel está uno (0 = de frente). */
const offFront = (x: number, z: number, g: Sign) => {
  const a = Math.atan2(x - g.x, z - g.z) - g.yaw;
  return Math.abs(((((a + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) - Math.PI) * (180 / Math.PI);
};
function inPoly(x: number, z: number) {
  let ins = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, az] = poly[j], [bx, bz] = poly[i];
    if (bz > z !== az > z && x < ((ax - bx) * (z - bz)) / (az - bz) + bx) ins = !ins;
  }
  return ins;
}
const edgeDist = (x: number, z: number) => {
  let d = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, az] = poly[j], [bx, bz] = poly[i], dx = bx - ax, dz = bz - az;
    const k = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
    d = Math.min(d, Math.hypot(x - ax - dx * k, z - az - dz * k));
  }
  return d;
};
// Afuera: una grilla alrededor, a más de 10 m del borde, más las bocas.
const outside: { x: number; z: number }[] = [];
// Los pasillos no cuentan como afuera: van aparte (desde dónde asoma).
const cuts = FOURTH_BARE.cuts!.slice(1, 3);
const inCut = (x: number, z: number) => cuts.some((c) => c.path.some((p, i) => {
  if (!i) return false;
  const a = c.path[i - 1], dx = p.x - a.x, dz = p.z - a.z, k = Math.min(1, Math.max(0, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz)));
  return Math.hypot(x - a.x - dx * k, z - a.z - dz * k) < c.half + c.bank + 2;
}));
for (let x = -260; x <= 160; x += 6) for (let z = -40; z <= 340; z += 6) if (!inPoly(x, z) && edgeDist(x, z) > 10 && !inCut(x, z)) outside.push({ x, z });
/** Recorriendo el pasillo desde la boca: a cuántos metros antes de la salida asoma el cartel. */
function firstSeen(c: (typeof cuts)[number], g: Sign) {
  const pts: { x: number; z: number; left: number }[] = [];
  let len = 0;
  for (let i = 1; i < c.path.length; i++) len += Math.hypot(c.path[i].x - c.path[i - 1].x, c.path[i].z - c.path[i - 1].z);
  let run = 0;
  for (let i = 1; i < c.path.length; i++) {
    const a = c.path[i - 1], b = c.path[i], l = Math.hypot(b.x - a.x, b.z - a.z);
    for (let t = 0; t < l; t += 2) pts.push({ x: a.x + ((b.x - a.x) * t) / l, z: a.z + ((b.z - a.z) * t) / l, left: len - run - t });
    run += l;
  }
  for (const p of pts) if (seenFrac(p.x, p.z, g) > 0.1) return p.left;
  return 0;
}

function report(g: Sign, verbose: boolean, quick = false) {
  const sp = signPoints(g);
  const res = { ok: true, lines: [] as string[], score: 0 };
  const fail = (m: string) => { res.ok = false; res.lines.push('  ✗ ' + m); };
  const pass = (m: string) => res.lines.push('  ✓ ' + m);
  for (const e of entries) {
    const f = seenFrac(e.exit.x, e.exit.z, g), a = offFront(e.exit.x, e.exit.z, g), d = Math.hypot(e.exit.x - g.x, e.exit.z - g.z);
    const m = `salida ${e.name}: se ve ${(f * 100).toFixed(0)} %, a ${a.toFixed(0)}° del frente, a ${d.toFixed(0)} m`;
    (f >= 0.95 && a <= 35 && d >= 40 && d <= 90 ? pass : fail)(m);
    res.score += f * 3 - Math.max(0, a - 35) / 10 - Math.max(0, 40 - d, d - 90) / 10;
    const fm = seenFrac(e.mouth.x, e.mouth.z, g);
    (fm === 0 ? pass : fail)(`boca ${e.name}: se ve ${(fm * 100).toFixed(0)} %`);
    if (verbose) res.lines.push(`    por el pasillo ${e.name}, asoma a ${firstSeen(cuts[entries.indexOf(e)], g).toFixed(0)} m de la salida`);
  }
  let worst = 0, at = '';
  for (const o of quick ? [] : outside) {
    if (Math.hypot(o.x - g.x, o.z - g.z) > 400) continue;
    const f = seenFrac(o.x, o.z, g);
    if (f > worst) { worst = f; at = `${o.x}/${o.z}`; }
  }
  (worst === 0 ? pass : fail)(`desde afuera (>10 m del borde): ${worst ? `se ve ${(worst * 100).toFixed(0)} % desde ${at}` : 'no se ve'}`);
  res.score -= worst * 5;
  (sp.under <= 2 ? pass : fail)(`suelo bajo las letras: desparejo ${sp.under.toFixed(1)} m (caños a la vista)`);
  res.score -= Math.max(0, sp.under - 1);
  if (verbose) console.log(`cartel en ${g.x.toFixed(1)} / ${g.z.toFixed(1)}, yaw ${g.yaw.toFixed(2)}, size ${g.size} (${sp.total.toFixed(0)} m de ancho, suelo ${heightAt(g.x, g.z).toFixed(1)})\n${res.lines.join('\n')}`);
  return res;
}

if (process.argv[2] === 'buscar') {
  const size = Number(process.argv[3] ?? FOURTH_BARE.signAt!.size);
  const out: { g: Sign; r: ReturnType<typeof report> }[] = [];
  for (let x = -90; x <= -50; x += 3) for (let z = 126; z <= 182; z += 3) {
    if (!inPoly(x, z)) continue;
    // De frente a la mitad entre las dos salidas.
    const yaw = Math.atan2(entries.reduce((s, e) => s + (e.exit.x - x) / Math.hypot(e.exit.x - x, e.exit.z - z), 0), entries.reduce((s, e) => s + (e.exit.z - z) / Math.hypot(e.exit.x - x, e.exit.z - z), 0));
    const g = { x, z, yaw, size };
    out.push({ g, r: report(g, false, true) });
  }
  out.sort((a, b) => b.r.score - a.r.score);
  for (const o of out.slice(0, 8)) report(o.g, true);
  console.log(`${out.filter((o) => o.r.ok).length} de ${out.length} lugares cumplen todo`);
} else if (process.argv[2] === 'en') {
  // node tools/recinto-check.ts en x z yaw [size]
  const [x, z, yaw, size] = process.argv.slice(3).map(Number);
  report({ x, z, yaw, size: size || FOURTH_BARE.signAt!.size }, true);
} else report(FOURTH_BARE.signAt!, true);
