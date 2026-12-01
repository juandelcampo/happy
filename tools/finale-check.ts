// La caída del final (finale.ts) sin navegador: para varias semillas, cuánto
// dura el plan, cuánto se estira para durar FALL_SECONDS, saltos, golpes
// contra piedras, si llega al comienzo y si en algún cuadro atraviesa el suelo.
// Uso: node tools/finale-check.ts [semillas]
import * as THREE from 'three';
import { FALL_SECONDS, Finale, planFinale } from '../src/finale.ts';
import { mountainTerrain } from '../src/world/mountain.ts';
import { heightAt, setTerrain, terrain } from '../src/world/terrain.ts';

setTerrain(mountainTerrain());
const T = terrain();
const sm = T.summit!;
// La piedra llega por el lado del último rellano, a 9 m del centro.
const land = T.landings[T.landings.length - 1];
const ax = land.x - sm.x, az = land.z - sm.z, al = Math.hypot(ax, az);
const seeds = Number(process.argv[2] ?? 8);

for (let seed = 1; seed <= seeds; seed++) {
  const px = sm.x + (ax / al) * 9 + (seed - 4) * 0.5, pz = sm.z + (az / al) * 9;
  const p0 = { x: px, y: heightAt(px, pz) + 0.9, z: pz };
  const t0 = performance.now();
  const plan = planFinale(p0, new THREE.Quaternion(), seed);
  const ms = performance.now() - t0;
  const f = new Finale(p0, new THREE.Quaternion(), plan);
  let minClear = Infinity, maxSpeed = 0, maxJump = 0;
  const prev = f.pos.clone();
  while (!f.done) {
    f.update(1 / 30);
    minClear = Math.min(minClear, f.pos.y - heightAt(f.pos.x, f.pos.z));
    maxSpeed = Math.max(maxSpeed, Math.hypot(f.vel.x, f.vel.z));
    maxJump = Math.max(maxJump, f.pos.distanceTo(prev));
    prev.copy(f.pos);
  }
  const miss = Math.hypot(f.pos.x - T.start.x, f.pos.z - T.start.z);
  console.log(
    `semilla ${seed}: plan ${(FALL_SECONDS / plan.stretch).toFixed(1)} s → ×${plan.stretch.toFixed(2)}, ` +
      `${plan.hops} saltos, ${plan.hits} contra piedras, holgura mín ${minClear.toFixed(2)} m, ` +
      `máx ${maxSpeed.toFixed(1)} m/s, salto máx por cuadro ${maxJump.toFixed(2)} m, ` +
      `queda a ${miss.toFixed(2)} m del comienzo (${ms.toFixed(0)} ms)`,
  );
}
