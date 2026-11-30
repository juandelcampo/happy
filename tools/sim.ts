// Simulación sin navegador del empuje. Uso: node tools/sim.ts
// Coloca la piedra al inicio de cada tramo y empuja con un jugador
// "perfecto" (reacomoda en el punto ideal), para medir velocidades,
// y prueba qué pasa al soltar en pendiente y en rellano.

import { P } from '../src/config.ts';
import { PHYSICS_DT, createPhysics, initRapier, placeRock } from '../src/physics.ts';
import { updateFatigue } from '../src/player/body.ts';
import { applyRockForces, updateContact, updateDerived } from '../src/player/push.ts';
import { type Intent, type SimEvent, createPlayerState } from '../src/player/state.ts';
import { heightAt, segmentStarts } from '../src/world/course.ts';

await initRapier();
const over = process.env.OVR ? JSON.parse(process.env.OVR) : {};
Object.assign(P, over);
const only = process.env.ONLY ?? 'both';

function run(label: string, z0: number, seconds: number, mode: 'push' | 'release', resettleAt = P.idealImbalance) {
  const ph = createPhysics();
  placeRock(ph, 0, z0);
  const s = createPlayerState();
  s.pos = { x: 0, y: heightAt(0, z0 - 1.2), z: z0 - 1.2 };
  const intent: Intent = { push: mode === 'push', resettle: false, leave: false, fwd: 0, strafe: 0, run: false };
  const startZ = ph.rock.translation().z;
  let escapes = 0, resettles = 0, angSum = 0, n = 0, escapeAt = -1;
  const frameDt = 1 / 30;
  for (let f = 0; f < seconds / frameDt; f++) {
    updateDerived(s, ph);
    intent.resettle = mode === 'push' && s.imbalance >= resettleAt;
    const ev: SimEvent[] = [];
    if (s.phase === 'contact' || s.phase === 'engaging') updateContact(s, ph, intent, frameDt, ev);
    updateFatigue(s, frameDt);
    for (const e of ev) {
      if (e.type === 'escape') { escapes++; if (escapeAt < 0) escapeAt = f * frameDt; }
      if (e.type === 'resettle') resettles++;
    }
    if (s.phase === 'slipping' && mode === 'push') break;
    for (let k = 0; k < 2; k++) { applyRockForces(s, ph); ph.world.step(); }
    const w = ph.rock.angvel();
    angSum += Math.hypot(w.x, w.y, w.z); n++;
  }
  const t = ph.rock.translation();
  const dz = t.z - startZ;
  const elapsed = n * frameDt;
  console.log(
    `${label.padEnd(26)} ${mode.padEnd(7)} pend=${s.slopeDeg.toFixed(1).padStart(5)}°  ` +
      `avance=${dz.toFixed(2).padStart(6)} m en ${elapsed.toFixed(1)} s  v=${(dz / elapsed).toFixed(2)} m/s  ` +
      `objetivo=${s.targetSpeed.toFixed(2)}  reacom=${resettles}  cansancio=${s.fatigue.toFixed(2)}  ` +
      `giro=${(angSum / n).toFixed(2)} rad/s  escape=${escapes ? escapeAt.toFixed(1) + 's' : 'no'}  fase=${s.phase}${s.anchored ? ' (anclada)' : ''}  x=${t.x.toFixed(2)}`,
  );
}

const starts = segmentStarts();
if (only !== 'release') for (const { name, z } of starts.slice(0, 8)) {
  run(name, z + 4, 15, 'push');
}
console.log('---');
if (only !== 'push') for (const { name, z } of starts.slice(0, 8)) {
  run(name, z + 6, 12, 'release');
}
