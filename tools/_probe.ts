import * as THREE from 'three';
import { planFinale } from '../src/finale.ts';
import { mountainTerrain } from '../src/world/mountain.ts';
import { heightAt, setTerrain, terrain } from '../src/world/terrain.ts';
setTerrain(mountainTerrain());
const T = terrain(); const sm = T.summit!;
const land = T.landings[T.landings.length - 1];
const ax = land.x - sm.x, az = land.z - sm.z, al = Math.hypot(ax, az);
for (const seed of [1, 2, 3]) {
  const px = sm.x + (ax / al) * 9, pz = sm.z + (az / al) * 9;
  const plan = planFinale({ x: px, y: heightAt(px, pz) + 0.9, z: pz }, new THREE.Quaternion(), seed);
  const agg: Record<string, [number, number]> = {};
  for (const sg of plan.segs) { const k = sg.kind; agg[k] ??= [0, 0]; agg[k][0] += sg.t1 - sg.t0; agg[k][1] += Math.hypot(sg.b.x - sg.a.x, sg.b.z - sg.a.z); }
  console.log(seed, Object.entries(agg).map(([k, [t, l]]) => `${k} ${t.toFixed(1)}s ${l.toFixed(0)}m`).join(' · '));
}
{
  const px = sm.x + (ax / al) * 9, pz = sm.z + (az / al) * 9;
  const plan = planFinale({ x: px, y: heightAt(px, pz) + 0.9, z: pz }, new THREE.Quaternion(), 1);
  for (const sg of plan.segs.filter((s) => s.kind === 'hop').slice(0, 25)) {
    const d = sg.t1 - sg.t0;
    console.log('len', sg.len.toFixed(1), 'dur', d.toFixed(2), 'v', (sg.len / d).toFixed(1), 'dy', (sg.b.y - sg.a.y).toFixed(1), 'vy0', sg.vy0.toFixed(1));
  }
}
