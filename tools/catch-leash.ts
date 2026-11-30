// Prueba de atajar la piedra y de la correa. Uso: node tools/catch-leash.ts
import { P } from '../src/config.ts';
import { PHYSICS_DT, createPhysics, initRapier, placeRock } from '../src/physics.ts';
import { updateFatigue } from '../src/player/body.ts';
import { createLeash, updateLeash } from '../src/player/leash.ts';
import { applyRockForces, canCatch, canEngage, catchRock, dodgeRock, placeAtRock, startEngage, updateContact, updateDerived } from '../src/player/push.ts';
import { type Intent, type SimEvent, createPlayerState } from '../src/player/state.ts';
import { updateWalk } from '../src/player/walk.ts';
import { rampTerrain } from '../src/world/course.ts';
import { heightAt, setTerrain } from '../src/world/terrain.ts';

setTerrain(rampTerrain());
await initRapier();
const ph = createPhysics();

function step(s: ReturnType<typeof createPlayerState>, intent: Intent, ev: SimEvent[], dt: number, leash?: ReturnType<typeof createLeash>) {
  updateDerived(s, ph);
  if (s.phase === 'contact' || s.phase === 'engaging') updateContact(s, ph, intent, dt, ev);
  else if (s.phase === 'walking') {
    if (intent.push && canEngage(s, ph)) startEngage(s, ph, ev);
    else if (intent.push && canCatch(s, ph)) catchRock(s, ph, ev);
    else updateWalk(s, ph, intent, dt, ev);
    if (s.phase === 'walking') dodgeRock(s, ph, ev);
  }
  updateFatigue(s, dt);
  if (leash) { if (updateLeash(leash, s, ph, dt)) { placeAtRock(s, ph); ev.push({ type: 'engage' }); } s.leash = leash.intensity; }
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

// 2) Correa: piedra quieta en la base, el jugador camina cuesta arriba sin parar.
placeRock(ph, 0, 6);
for (let i = 0; i < 60; i++) ph.world.step();
const s = createPlayerState();
s.phase = 'walking';
s.pos = { x: 0, y: heightAt(0, 8), z: 8 };
s.lookYaw = Math.PI;
const leash = createLeash();
const intent: Intent = { push: false, leave: false, fwd: 1, strafe: 0, run: false };
let t = 0;
let back = -1;
for (let f = 0; f < 120 * 30; f++) {
  const ev: SimEvent[] = [];
  if (leash.phase === 'out' || leash.phase === 'hold') intent.fwd = 0; else intent.fwd = back < 0 ? 1 : 0;
  step(s, intent, ev, 1 / 30, leash);
  t += 1 / 30;
  if (ev.some((e) => e.type === 'engage') && back < 0) back = t;
  if (f % 150 === 0 || (back > 0 && t - back < 1 / 30 + 1e-6)) {
    console.log(`  ${t.toFixed(0).padStart(3)} s  dist=${leash.distance.toFixed(1)} m  intensidad=${leash.intensity.toFixed(2)}  blanco=${leash.white.toFixed(2)} ${leash.phase}  vel=${(P.walkSpeed * (1 - 0.8 * s.leash)).toFixed(2)} m/s  fase=${s.phase}`);
  }
  if (back > 0 && t - back > 3.2) break;
}
console.log(back > 0 ? `devuelto a la piedra a los ${back.toFixed(1)} s; fase ${s.phase}, blanco ${leash.white.toFixed(2)}` : 'nunca volvió');

// 3) Acercarse nunca se castiga: jugador lejos y arriba, camina hacia la piedra.
const s3 = createPlayerState();
s3.phase = 'walking';
s3.pos = { x: 0, y: heightAt(0, 50), z: 50 };
s3.lookYaw = 0; // mirando cuesta abajo, hacia la piedra
const l3 = createLeash();
l3.intensity = 0.8; l3.distance = 60;
let maxI = 0;
for (let f = 0; f < 20 * 30; f++) {
  step(s3, { push: false, leave: false, fwd: 1, strafe: 0, run: false }, [], 1 / 30, l3);
  if (f > 0) maxI = Math.max(maxI, l3.intensity);
}
console.log(`bajando hacia la piedra desde 44 m: intensidad máx ${maxI.toFixed(2)} (venía de 0,8), final ${l3.intensity.toFixed(2)}, fundido ${l3.phase}`);
