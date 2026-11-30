// Compara la pendiente real del terreno a lo largo de la ruta con la diseñada.
// Uso: node tools/route-check.ts [umbral-grados]
import { setTerrain } from '../src/world/terrain.ts';
const M = await import('../src/world/mountain.ts');
const T = M.mountainTerrain();
setTerrain(T);
const route = M.routePolyline();
const thr = Number(process.argv[2] ?? 6);
let bad = 0, worst = 0;
const runs: string[] = [];
let cur: { from: number; to: number; max: number } | null = null;
for (let i = 1; i < route.length - 1; i++) {
  const a = route[i - 1], b = route[i + 1];
  const d = Math.hypot(b.x - a.x, b.z - a.z) || 1;
  const design = (Math.atan((b.h - a.h) / d) * 180) / Math.PI;
  const real = (Math.atan((T.heightAt(b.x, b.z) - T.heightAt(a.x, a.z)) / d) * 180) / Math.PI;
  const diff = real - design;
  worst = Math.max(worst, Math.abs(diff));
  if (Math.abs(diff) > thr) {
    bad++;
    if (cur && i - cur.to <= 2) { cur.to = i; cur.max = Math.max(cur.max, real); }
    else { if (cur) runs.push(`  puntos ${cur.from}–${cur.to}: hasta ${cur.max.toFixed(0)}°`); cur = { from: i, to: i, max: real }; }
  }
}
if (cur) runs.push(`  puntos ${cur.from}–${cur.to}: hasta ${cur.max.toFixed(0)}°`);
console.log(`${bad} de ${route.length} puntos se apartan más de ${thr}° de lo diseñado (peor: ${worst.toFixed(0)}°)`);
console.log(runs.join('\n'));
// Altura real vs diseñada en esos puntos
