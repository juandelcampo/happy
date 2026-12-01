// ¿Qué oye el audio de la piedra? Simula una piedra que cae y una empujada
// despacio, y lista los golpes que lee de los contactos. Uso: node tools/rock-sound-probe.ts
import { PHYSICS_DT, createPhysics, initRapier, placeRock, rockContacts, stepPhysics, updatePatch } from '../src/physics.ts';
import { RockFeel } from '../src/audio/rockFeel.ts';
import { setTerrain } from '../src/world/terrain.ts';
const M = await import('../src/world/mountain.ts');
const T = M.mountainTerrain();
setTerrain(T);
await initRapier();
const route = M.routePolyline();
const ph = createPhysics();
const m = ph.rock.mass();
for (const [name, i, push] of [['cae', 500, 0], ['empujada en rellano', 0, 1]] as const) {
  const p = i ? route[i] : T.start;
  placeRock(ph, p.x, p.z);
  for (let k = 0; k < 30; k++) ph.world.step();
  if (!push) { const b = route[i - 2]; ph.rock.applyImpulse({ x: (b.x - p.x) * m * 0.4, y: 0, z: (b.z - p.z) * m * 0.4 }, true); }
  const f = new RockFeel();
  const hits: string[] = [];
  let cont = 0, slip = 0, n = 0, sp = 0, peb = 0;
  for (let k = 0; k < 60 * 6; k++) {
    if (push) { const v = ph.rock.linvel(); if (Math.hypot(v.x, v.z) < 0.5) ph.rock.applyImpulse({ x: m * 1.2 * PHYSICS_DT, y: 0, z: 0 }, true); }
    stepPhysics(ph); if (k % 6 === 0) updatePatch(ph);
    const h = f.step(rockContacts(ph), m, PHYSICS_DT, ph.pebbleHandles);
    peb += f.newPebbles;
    if (h) hits.push(`${(k/60).toFixed(2)}:${h.strength.toFixed(2)}${h.landing ? 'L' : ''}`);
    f.frame(); cont += f.contact; slip += f.slip; n++;
    const v = ph.rock.linvel(); sp += Math.hypot(v.x, v.y, v.z);
  }
  console.log(`${name}: v media ${(sp/n).toFixed(2)} contacto ${(cont/n).toFixed(2)} slip medio ${(slip/n).toFixed(2)} golpes ${hits.length}/6s piedritas ${peb}/6s\n  ${hits.join(' ')}`);
}
