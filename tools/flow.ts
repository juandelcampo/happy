// Ciclo completo sin navegador: empujar sin reacomodar en pendiente hasta
// que la piedra se escape, caminar hasta ella, retomar. Uso: node tools/flow.ts

import { PHYSICS_DT, createPhysics, initRapier, placeRock } from '../src/physics.ts';
import { updateFatigue } from '../src/player/body.ts';
import { applyRockForces, canEngage, startEngage, updateContact, updateDerived } from '../src/player/push.ts';
import { type Intent, type SimEvent, createPlayerState } from '../src/player/state.ts';
import { updateWalk } from '../src/player/walk.ts';
import { heightAt, segmentStarts } from '../src/world/course.ts';

await initRapier();
const ph = createPhysics();
const z0 = segmentStarts()[5].z + 8; // pendiente con resalte
placeRock(ph, 0, z0);
const s = createPlayerState();
s.pos = { x: 0, y: heightAt(0, z0 - 1.2), z: z0 - 1.2 };
s.phase = 'engaging';

const dt = 1 / 30;
let t = 0;
let acc = 0;
const log = (msg: string) => console.log(`${t.toFixed(1).padStart(5)} s  ${msg}`);
let lastPhase = '';
let escapedAt = -1;
let fallStart = 0;

for (let f = 0; f < 60 * 30; f++) {
  t += dt;
  updateDerived(s, ph);
  const intent: Intent = { push: false, resettle: false, leave: false, fwd: 0, strafe: 0, run: false };
  const rock = ph.rock.translation();
  if (escapedAt < 0) {
    intent.push = true; // sin reacomodar nunca
  } else if (s.phase === 'walking') {
    // Rodearla y llegar desde abajo, mirándola.
    const below = { x: rock.x, z: rock.z - 1.6 };
    const far = Math.hypot(below.x - s.pos.x, below.z - s.pos.z) > 0.3;
    const aim = far ? below : rock;
    s.lookYaw = Math.atan2(-(aim.x - s.pos.x), -(aim.z - s.pos.z));
    intent.fwd = far ? 1 : 0;
    intent.run = process.env.RUN === '1';
    intent.push = !far;
  } else if (s.phase === 'contact') {
    intent.push = true;
    intent.resettle = s.imbalance > 0.7;
  }
  const ev: SimEvent[] = [];
  if (s.phase === 'contact' || s.phase === 'engaging') updateContact(s, ph, intent, dt, ev);
  else if (s.phase === 'slipping') {
    s.slipT += dt;
    if (s.slipT > 1.1) s.phase = 'walking';
  } else if (s.phase === 'walking') {
    if (intent.push && canEngage(s, ph)) startEngage(s, ph, ev);
    else updateWalk(s, ph, intent, dt, ev);
  }
  updateFatigue(s, dt);
  acc += dt;
  while (acc >= PHYSICS_DT) {
    applyRockForces(s, ph);
    ph.world.step();
    acc -= PHYSICS_DT;
  }
  for (const e of ev) {
    if (e.type === 'escape') {
      escapedAt = t;
      fallStart = rock.z;
      log(`la piedra se escapa (desequilibrio ${s.imbalance.toFixed(2)}, z=${rock.z.toFixed(1)})`);
    } else if (e.type !== 'step') log(`evento: ${e.type}`);
  }
  if (s.phase !== lastPhase) {
    log(`fase ${lastPhase || '-'} → ${s.phase}  (piedra z=${rock.z.toFixed(1)}, jugador z=${s.pos.z.toFixed(1)}, vel=${s.rockSpeed.toFixed(2)})`);
    lastPhase = s.phase;
  }
  if (escapedAt > 0 && s.phase === 'contact' && t - escapedAt > 3 && s.pushedDistance > 0) {
    const r = ph.rock.translation();
    if (f % 90 === 0) log(`empujando de nuevo: piedra z=${r.z.toFixed(1)}, cayó ${(fallStart - r.z).toFixed(1)} m, cansancio ${s.fatigue.toFixed(2)}`);
  }
}
