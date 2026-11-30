// Rastreo cuadro a cuadro de un tramo. Uso: node tools/trace.ts <z> <push|release> [segundos]
import { createPhysics, initRapier, placeRock } from '../src/physics.ts';
import { updateFatigue } from '../src/player/body.ts';
import { applyRockForces, updateContact, updateDerived } from '../src/player/push.ts';
import { type Intent, createPlayerState } from '../src/player/state.ts';
import { PEBBLES, groundSlope, pebbleToWedge, rampTerrain } from '../src/world/course.ts';
import { heightAt, setTerrain } from '../src/world/terrain.ts';

setTerrain(rampTerrain());
await initRapier();
const z0 = Number(process.argv[2] ?? 59);
const mode = process.argv[3] ?? 'push';
const secs = Number(process.argv[4] ?? 6);
const ph = createPhysics();
console.log('piedritas en física:', ph.world.colliders.len(), 'en lista:', PEBBLES.length);
placeRock(ph, 0, z0);
const s = createPlayerState();
s.pos = { x: 0, y: heightAt(0, z0 - 1.2), z: z0 - 1.2 };
const intent: Intent = { push: mode !== 'release', leave: false, fwd: 0, strafe: 0, run: false };
const pushFor = mode === 'push3' ? 3 : Infinity;
const dt = 1 / 30;
for (let f = 0; f < secs / dt; f++) {
  updateDerived(s, ph);
  if (f * dt >= pushFor) intent.push = false;
  updateContact(s, ph, intent, dt, []);
  updateFatigue(s, dt);
  for (let k = 0; k < 2; k++) { applyRockForces(s, ph); ph.world.step(); }
  if (f % 6 === 0) {
    const t = ph.rock.translation();
    const g = groundSlope(t.x, t.z);
    const w = pebbleToWedge(t.x, t.z, g.downX, g.downZ);
    console.log(`${(f * dt).toFixed(1)}s z=${t.z.toFixed(2)} y-suelo=${(t.y - heightAt(t.x, t.z)).toFixed(2)} v=${s.rockSpeedAlong.toFixed(2)} vel=${s.rockSpeed.toFixed(2)} fase=${s.phase} empuja=${s.pushing} hold=${s.holdT.toFixed(2)} anclada=${s.anchored} piedrita=${w ? w.r.toFixed(2) : '-'} pend=${g.deg.toFixed(1)}`);
  }
}
