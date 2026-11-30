// Un jugador simulado sube la montaña siguiendo la ruta viable: empuja,
// reacomoda en el punto justo, descansa en los rellanos y, si la piedra se
// escapa, baja a buscarla. Mide el tiempo y registra cada escape.
// Uso: node tools/climb-bot.ts [minutos]
// HUMAN=1: equilibra como una persona: ve la piedra con DELAY segundos de
// retraso, corrige con un error de ±SLOP, se afirma (espacio) cuando se le
// va con probabilidad REACT, y cada tanto suelta W unos segundos en plena
// pendiente.
// CLICKS=1: equilibra con clics (cada mano aprieta), no corriendo las manos.
// FIRM=1 (con CLICKS): mantiene las dos apretadas y afloja una para corregir.

import { Ascent } from '../src/ascent.ts';
import { PHYSICS_DT, createPhysics, initRapier, placeRock, updatePatch } from '../src/physics.ts';
import { updateFatigue } from '../src/player/body.ts';
import { createLeash, updateLeash } from '../src/player/leash.ts';
import { applyRockForces, canEngage, placeAtRock, startEngage, autoBalance, autoGrip, updateContact, updateDerived } from '../src/player/push.ts';
import { P } from '../src/config.ts';
import { type Intent, type SimEvent, createPlayerState, wrapAngle } from '../src/player/state.ts';
import { updateWalk } from '../src/player/walk.ts';
import { setTerrain } from '../src/world/terrain.ts';

const M = await import('../src/world/mountain.ts');
const T = M.mountainTerrain();
setTerrain(T);
await initRapier();
const route = M.routePolyline();
const CLICKS = process.env.CLICKS === '1';
if (CLICKS) P.handMode = 'clicks';
const held = { l: false, r: false };
const FIRM = process.env.FIRM === '1';
const minutes = Number(process.argv[2] ?? 60);

const ph = createPhysics();
placeRock(ph, T.start.x, T.start.z);
const s = createPlayerState();
updateDerived(s, ph);
placeAtRock(s, ph);
const leash = createLeash();
const ascent = new Ascent();

function nearestRouteIndex(x: number, z: number, from = 0): number {
  let best = from, bd = Infinity;
  for (let i = Math.max(0, from - 40); i < Math.min(route.length, from + 120); i++) {
    const d = (route[i].x - x) ** 2 + (route[i].z - z) ** 2;
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}

const dt = 1 / 30;
let acc = 0, t = 0, ri = 0, resting = false;
let walkTarget: { x: number; z: number } | null = null;
let aroundCooldown = 0;
const log: string[] = [];
let lastPhase = '';
const HUMAN = process.env.HUMAN === '1';
const SLOP = Number(process.env.SLOP ?? 0.3); // error relativo de cada corrección
const DELAY = Number(process.env.DELAY ?? 0.2); // tiempo de reacción (s)
const REACT = Number(process.env.REACT ?? 0.7); // probabilidad de afirmarse cuando se le va
const seenHist: { lean: number; leanVel: number }[] = [];
let braceArmed = true;
let pauseIn = 30 + Math.random() * 30, pauseFor = 0;
const counts: Record<string, number> = {};
let pushTime = 0, maxH = 0, vSum = 0, tSum = 0, wSum = 0, effSum = 0;
for (let f = 0; f < (minutes * 60) / dt; f++) {
  t += dt;
  updateDerived(s, ph);
  const r = ph.rock.translation();
  aroundCooldown -= dt;
  // Avance sobre la ruta: no retroceder por error en las curvas (sí si la piedra cayó lejos).
  const near = nearestRouteIndex(r.x, r.z, ri);
  ri = near >= ri - 2 || (route[ri].x - r.x) ** 2 + (route[ri].z - r.z) ** 2 > 400 ? near : ri;
  const intent: Intent = { push: false, brace: false, leave: false, fwd: 0, strafe: 0, run: false };
  if (s.phase === 'contact' || s.phase === 'engaging') {
    if (s.onLanding && s.fatigue > 0.45) resting = true;
    if (resting && s.fatigue < 0.08) resting = false;
    intent.push = !resting && !s.exhausted;
    seenHist.push({ lean: s.lean, leanVel: s.leanVel });
    if (seenHist.length > 60) seenHist.shift();
    if (HUMAN) {
      const seen = seenHist[Math.max(0, seenHist.length - 1 - Math.round(DELAY / dt))];
      if (CLICKS) autoGrip(s, intent, held, SLOP, seen, FIRM);
      else autoBalance(s, dt, SLOP, seen);
      if (Math.abs(seen.lean) > 0.75 && braceArmed) { braceArmed = false; intent.brace = Math.random() < REACT; }
      if (Math.abs(seen.lean) < 0.5) braceArmed = true;
      if (!s.onLanding && s.pushing) pauseIn -= dt;
      if (pauseIn <= 0) { pauseIn = 30 + Math.random() * 30; pauseFor = 3 + Math.random() * 5; }
      if (pauseFor > 0) { pauseFor -= dt; intent.push = false; }
    } else if (CLICKS) autoGrip(s, intent, held, 0, undefined, FIRM);
    else autoBalance(s, dt);
    const aim = route[Math.min(route.length - 1, ri + 5)];
    const want = Math.atan2(-(aim.x - r.x), -(aim.z - r.z));
    // Curva cerrada en un rellano: soltar y rodearla.
    if (aroundCooldown <= 0 && s.phase === 'contact' && s.onLanding && Math.abs(wrapAngle(want - s.bodyYaw)) > 1.1 && s.rockSpeed < 0.2) {
      aroundCooldown = 8;
      intent.leave = true;
      intent.push = false;
      walkTarget = { x: r.x - Math.sin(want) * -2.1, z: r.z - Math.cos(want) * -2.1 };
    }
    s.lookYaw = s.bodyYaw + Math.max(-0.6, Math.min(0.6, wrapAngle(want - s.bodyYaw)));
  } else if (s.phase === 'walking') {
    // Ir al lado de abajo de la piedra (opuesto a hacia dónde sigue la ruta) y agarrarla.
    const ahead = route[Math.min(route.length - 1, ri + 5)];
    const ux = ahead.x - r.x, uz = ahead.z - r.z, ul = Math.hypot(ux, uz) || 1;
    const below = walkTarget ?? { x: r.x - (ux / ul) * 2.1, z: r.z - (uz / ul) * 2.1 };
    if (walkTarget && Math.hypot(walkTarget.x - s.pos.x, walkTarget.z - s.pos.z) < 0.5) walkTarget = null;
    const far = Math.hypot(below.x - s.pos.x, below.z - s.pos.z) > 0.4;
    const aim = far ? below : r;
    s.lookYaw = Math.atan2(-(aim.x - s.pos.x), -(aim.z - s.pos.z));
    intent.fwd = far ? 1 : 0;
    intent.run = s.fatigue < 0.6;
    intent.push = !far || canEngage(s, ph);
  }
  const ev: SimEvent[] = [];
  if (s.phase === 'contact' || s.phase === 'engaging') updateContact(s, ph, ascent.pushLocked ? { ...intent, push: false } : intent, dt, ev);
  else if (s.phase === 'slipping') { s.slipT += dt; if (s.slipT > 1.1) s.phase = 'walking'; }
  else if (!ascent.pushLocked && intent.push && canEngage(s, ph)) startEngage(s, ph, ev);
  else updateWalk(s, ph, intent, dt, ev);
  updateFatigue(s, dt);
  if (s.pushing) { pushTime += dt; vSum += s.rockSpeedAlong * dt; tSum += s.targetSpeed * dt; effSum += s.effort * dt; const w = ph.rock.angvel(); wSum += Math.hypot(w.x, w.y, w.z) * dt; }
  maxH = Math.max(maxH, ph.rock.translation().y);
  if (updateLeash(leash, s, ph, dt)) { placeAtRock(s, ph); log.push(`${(t / 60).toFixed(1)} min  la correa lo devolvió a la piedra`); }
  s.leash = leash.intensity;
  updatePatch(ph);
  acc += dt;
  while (acc >= PHYSICS_DT) { applyRockForces(s, ph); ph.world.step(); acc -= PHYSICS_DT; }
  ascent.update(dt, s, ph, leash, null);
  for (const e of ev) if (e.type !== 'step') counts[e.type] = (counts[e.type] ?? 0) + 1;
  for (const e of ev) if (e.type === 'escape') {
    log.push(`${(t / 60).toFixed(1)} min  escape (${e.cause}) en h=${(r.y).toFixed(0)} m, tramo ${ri}/${route.length}, pend ${s.slopeDeg.toFixed(0)}°, cansancio ${s.fatigue.toFixed(2)}`);
  }
  if (ascent.phase !== lastPhase) { log.push(`${(t / 60).toFixed(1)} min  fase de la subida: ${ascent.phase}`); lastPhase = ascent.phase; }
  if (f % (60 * 30) === 0) console.log(`${(t / 60).toFixed(0).padStart(3)} min  h=${r.y.toFixed(0).padStart(4)} m  ruta ${String(ri).padStart(3)}/${route.length}  hora ${ascent.timeOfDay().toFixed(2)}  fase ${s.phase}  cansancio ${s.fatigue.toFixed(2)}`);
  if (ascent.phase === 'end') break;
}
console.log(log.join('\n'));
console.log('eventos:', JSON.stringify(counts));
console.log(`empujando: velocidad media ${(vSum / pushTime).toFixed(3)} m/s de ${(tSum / pushTime).toFixed(3)} deseada · esfuerzo medio ${(effSum / pushTime).toFixed(2)} · giro medio ${(wSum / pushTime).toFixed(2)} rad/s`);
console.log(`empujando ${(pushTime / 60).toFixed(1)} min · escapes/min empujando ${((counts.escape ?? 0) / (pushTime / 60)).toFixed(2)} · altura máx ${maxH.toFixed(0)} m`);
if (CLICKS) console.log(`carga de brazos al final: izq ${s.strainL.toFixed(2)} der ${s.strainR.toFixed(2)}`);
console.log(`terminó a los ${(t / 60).toFixed(1)} min, fase de la subida: ${ascent.phase}`);
