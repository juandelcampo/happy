// ¿Dónde termina una piedra que se escapa? Suelta la piedra en puntos de la
// ruta (con un empujoncito cuesta abajo) y mide cuánto cae.
// Uso: node tools/fall-test.ts [desdePunto] [hastaPunto] [paso]
import { PHYSICS_DT, createPhysics, initRapier, placeRock, updatePatch } from '../src/physics.ts';
import { applyRockForces, updateDerived } from '../src/player/push.ts';
import { createPlayerState } from '../src/player/state.ts';
import { setTerrain } from '../src/world/terrain.ts';
const M = await import('../src/world/mountain.ts');
const T = M.mountainTerrain();
setTerrain(T);
await initRapier();
const route = M.routePolyline();
const ph = createPhysics();
const a = Number(process.argv[2] ?? 420), b = Number(process.argv[3] ?? route.length - 2), st = Number(process.argv[4] ?? 12);
const falls: number[] = [];
for (let i = a; i < b; i += st) {
  const p = route[i];
  if (p.kind !== 'leg') continue;
  placeRock(ph, p.x, p.z);
  const s = createPlayerState();
  s.phase = 'walking';
  const back = route[i - 2];
  const m = ph.rock.mass();
  ph.rock.applyImpulse({ x: (back.x - p.x) * m * 0.4, y: 0, z: (back.z - p.z) * m * 0.4 }, true);
  const y0 = ph.rock.translation().y;
  let still = 0;
  for (let f = 0; f < 60 * 40; f++) {
    updateDerived(s, ph);
    applyRockForces(s, ph);
    ph.world.step();
    if (f % 6 === 0) updatePatch(ph);
    still = s.rockSpeed < 0.1 ? still + 1 : 0;
    if (still > 120) break;
  }
  const drop = y0 - ph.rock.translation().y;
  falls.push(drop);
  console.log(`punto ${i} (h=${p.h.toFixed(0)}): cae ${drop.toFixed(0)} m`);
}
falls.sort((x, y) => x - y);
console.log(`mediana ${falls[Math.floor(falls.length / 2)].toFixed(0)} m · peor ${falls[falls.length - 1].toFixed(0)} m · más de 60 m: ${falls.filter((f) => f > 60).length}/${falls.length}`);
