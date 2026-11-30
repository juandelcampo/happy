// ¿Con qué frecuencia queda anclada al soltar? Empuja 3 s, suelta y mira
// qué pasa a los 6 s, en muchos puntos de cada pendiente.
// Uso: node tools/anchor-stats.ts  (OVR='{"anchorMaxDeg":25}' para probar)
import { P } from '../src/config.ts';
import { createPhysics, initRapier, placeRock } from '../src/physics.ts';
import { updateFatigue } from '../src/player/body.ts';
import { applyRockForces, updateContact, updateDerived } from '../src/player/push.ts';
import { type Intent, createPlayerState } from '../src/player/state.ts';
import { segmentStarts, rampTerrain } from '../src/world/course.ts';
import { heightAt, setTerrain } from '../src/world/terrain.ts';

setTerrain(rampTerrain());
await initRapier();
Object.assign(P, process.env.OVR ? JSON.parse(process.env.OVR) : {});
const starts = segmentStarts();
const tests = [
  { name: 'Pendiente suave 8°', seg: 1 },
  { name: 'Pedregal 14°', seg: 3 },
  { name: 'Resalte 20°', seg: 5 },
  { name: 'Fuerte 28°', seg: 7 },
];
const ph = createPhysics();
for (const tcase of tests) {
  const seg = starts[tcase.seg];
  let anchored = 0, escaped = 0, held = 0, n = 0;
  for (let z = seg.z + 5; z < starts[tcase.seg + 1].z - 8; z += 2.5) {
    for (const x of [-1.5, 0, 1.5]) {
      placeRock(ph, x, z);
      const s = createPlayerState();
      s.pos = { x, y: heightAt(x, z - 1.2), z: z - 1.2 };
      const intent: Intent = { push: true, leave: false, fwd: 0, strafe: 0, run: false };
      const dt = 1 / 30;
      let wasAnchored = false;
      for (let f = 0; f < 9 / dt; f++) {
        intent.push = f * dt < 3;
        updateDerived(s, ph);
        if (s.phase === 'contact' || s.phase === 'engaging') updateContact(s, ph, intent, dt, []);
        updateFatigue(s, dt);
        for (let k = 0; k < 2; k++) { applyRockForces(s, ph); ph.world.step(); }
        if (s.anchored) wasAnchored = true;
        if (s.phase === 'slipping') break;
      }
      n++;
      if (s.phase === 'slipping') escaped++;
      else if (s.anchored || wasAnchored) anchored++;
      else held++;
    }
  }
  console.log(`${tcase.name.padEnd(20)} ancló ${anchored}/${n}  se escapó ${escaped}/${n}  otra ${held}/${n}`);
}
