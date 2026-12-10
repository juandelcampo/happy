// Prueba de atajar la piedra (alejarse de ella: test/ramp.test.ts). Uso: node tools/catch-leash.ts
import { PHYSICS_DT, createPhysics, initRapier, placeRock } from '../src/physics.ts';
import { updateFatigue } from '../src/player/body.ts';
import { applyRockForces, canCatch, canEngage, catchRock, dodgeRock, placeAtRock, startEngage, updateContact, updateDerived } from '../src/player/push.ts';
import { type Intent, type SimEvent, createPlayerState } from '../src/player/state.ts';
import { updateWalk } from '../src/player/walk.ts';
import { rampTerrain } from '../src/world/course.ts';
import { heightAt, setTerrain } from '../src/world/terrain.ts';

setTerrain(rampTerrain());
await initRapier();
const ph = createPhysics();

function step(s: ReturnType<typeof createPlayerState>, intent: Intent, ev: SimEvent[], dt: number) {
  updateDerived(s, ph);
  if (s.phase === 'contact' || s.phase === 'engaging') updateContact(s, ph, intent, dt, ev);
  else if (s.phase === 'walking') {
    if (intent.push && canEngage(s, ph)) startEngage(s, ph, ev);
    else if (intent.push && canCatch(s, ph)) catchRock(s, ph, ev);
    else updateWalk(s, ph, intent, dt, ev);
    if (s.phase === 'walking') dodgeRock(s, ph, ev);
  }
  updateFatigue(s, dt);
  for (let k = 0; k < 2; k++) { applyRockForces(s, ph); ph.world.step(); }
}

// 1) Atajar: piedra en la pendiente suave bajando a v0, jugador 2,5 m abajo mirándola.
for (const v0 of [0.8, 1.5, 3.5]) {
  placeRock(ph, 0, 35);
  for (let i = 0; i < 20; i++) ph.world.step();
  ph.rock.setLinvel({ x: 0, y: -v0 * Math.sin(0.14), z: -v0 }, true);
  const s = createPlayerState();
  s.phase = 'walking';
  s.pos = { x: 0, y: heightAt(0, 32.3), z: 32.3 };
  s.lookYaw = Math.PI; // mirando cuesta arriba, hacia la piedra
  const intent: Intent = { push: true, leave: false, fwd: 0, strafe: 0, run: false };
  const ev: SimEvent[] = [];
  for (let f = 0; f < 90; f++) step(s, intent, ev, 1 / 30);
  const kinds = ev.filter((e) => e.type !== 'step').map((e) => e.type);
  console.log(`atajar a ${v0} m/s → eventos: ${kinds.join(', ') || 'ninguno'} · fase final ${s.phase} · vel piedra ${s.rockSpeed.toFixed(2)} · cansancio ${s.fatigue.toFixed(2)}`);
}
