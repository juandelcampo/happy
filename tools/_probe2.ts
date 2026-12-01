import * as THREE from 'three';
import { Finale, planFinale } from '../src/finale.ts';
import { mountainTerrain } from '../src/world/mountain.ts';
import { heightAt, setTerrain, terrain } from '../src/world/terrain.ts';
setTerrain(mountainTerrain());
const T = terrain(); const sm = T.summit!;
const land = T.landings[T.landings.length - 1];
const ax = land.x - sm.x, az = land.z - sm.z, al = Math.hypot(ax, az);
for (const seed of [8]) {
const px = sm.x + (ax / al) * 9 + (seed - 4) * 0.5, pz = sm.z + (az / al) * 9;
const p0 = { x: px, y: heightAt(px, pz) + 0.9, z: pz };
const f = new Finale(p0, new THREE.Quaternion(), planFinale(p0, new THREE.Quaternion(), seed));
const prev = f.pos.clone();
while (!f.done) { f.update(1 / 30); const j = f.pos.distanceTo(prev); if (j > 3) { const i = (f as any).segI; const sg = f.plan.segs[i]; console.log(seed, j.toFixed(2), i, sg.kind, 'dur', (sg.t1-sg.t0).toFixed(2), 'len', sg.len.toFixed(1), 'dy', (sg.b.y-sg.a.y).toFixed(1), 'v0', sg.v0.toFixed(1)); } prev.copy(f.pos); }
}
