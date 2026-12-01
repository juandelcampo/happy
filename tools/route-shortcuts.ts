import { mountainTerrain } from '../src/world/mountain.ts';
const T = mountainTerrain();
const r = [...T.route!].reverse();
const h = r.map((p) => T.heightAt(p.x, p.z));
const cum = [0]; for (let i = 1; i < r.length; i++) cum.push(cum[i-1] + Math.hypot(r[i].x-r[i-1].x, r[i].z-r[i-1].z));
console.log('route len', cum.at(-1)!.toFixed(0), 'pts', r.length);
for (const [F, R, D] of [[30, 40, 12], [50, 40, 12], [40, 60, 15], [80, 50, 15]]) {
  let i = 0, len = 0, follow = 0, cuts = 0;
  while (i < r.length - 1) {
    let k = i; while (k < r.length - 1 && cum[k] - cum[i] < F) k++;
    follow += cum[k] - cum[i]; len += cum[k] - cum[i]; i = k;
    let best = -1;
    for (let j = i + 5; j < r.length; j++) if (Math.hypot(r[j].x - r[i].x, r[j].z - r[i].z) < R && h[i] - h[j] > D) best = j;
    if (best > 0) { len += Math.hypot(r[best].x - r[i].x, r[best].z - r[i].z); cuts++; i = best; }
  }
  console.log({ F, R, D, len: len.toFixed(0), follow: follow.toFixed(0), cuts });
}
