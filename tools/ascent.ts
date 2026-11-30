// Un jugador "perfecto" sube todo el recorrido: reacomoda en el punto ideal,
// mira hacia el centro del canal y retoma tras cada caída. Registra cada
// escape con su causa. Uso: node tools/ascent.ts [minutos]
import { PHYSICS_DT, createPhysics, initRapier, placeRock } from '../src/physics.ts';
import { updateFatigue } from '../src/player/body.ts';
import { applyRockForces, canEngage, startEngage, updateContact, updateDerived } from '../src/player/push.ts';
import { type Intent, type SimEvent, createPlayerState, wrapAngle } from '../src/player/state.ts';
import { updateWalk } from '../src/player/walk.ts';
import { COURSE_LENGTH, segmentAt, rampTerrain } from '../src/world/course.ts';
import { heightAt, setTerrain } from '../src/world/terrain.ts';

setTerrain(rampTerrain());
await initRapier();
const minutes = Number(process.argv[2] ?? 12);
const ph = createPhysics();
placeRock(ph, 0, 4);
const s = createPlayerState();
s.pos = { x: 0, y: heightAt(0, 2.8), z: 2.8 };
s.phase = 'engaging';
const dt = 1 / 30;
let acc = 0;
let t = 0;
const escapes: string[] = [];
let maxZ = 0;
let resting = false;
for (let f = 0; f < (minutes * 60) / dt; f++) {
  t += dt;
  updateDerived(s, ph);
  const r = ph.rock.translation();
  maxZ = Math.max(maxZ, r.z);
  if (r.z > COURSE_LENGTH - 6) { console.log(`llegó arriba a los ${(t / 60).toFixed(1)} min`); break; }
  const intent: Intent = { push: false, leave: false, fwd: 0, strafe: 0, run: false };
  if (s.phase === 'contact' || s.phase === 'engaging') {
    // Descansar en rellanos si está cansado
    if (s.onLanding && s.fatigue > 0.45) resting = true;
    if (resting && s.fatigue < 0.08) resting = false;
    intent.push = !resting && !s.exhausted;
    // Mirar hacia arriba del canal, corrigiendo hacia x = 0
    const tx = r.z > 92 && r.z < 104 ? 3 : 0; // esquivar el muro del rellano 2
    const aimYaw = Math.atan2(-(tx - r.x) * 0.6, -(6));
    s.lookYaw = s.bodyYaw + Math.max(-0.5, Math.min(0.5, wrapAngle(aimYaw - s.bodyYaw)));
  } else if (s.phase === 'walking') {
    const below = { x: r.x + (r.z > 100 && r.z < 104 && r.x < -1 ? 2 : 0), z: r.z - 1.9 };
    const far = Math.hypot(below.x - s.pos.x, below.z - s.pos.z) > 0.3;
    const aim = far ? below : r;
    s.lookYaw = Math.atan2(-(aim.x - s.pos.x), -(aim.z - s.pos.z));
    intent.fwd = far ? 1 : 0;
    intent.run = s.fatigue < 0.6;
    intent.push = !far;
  }
  if (f % (30 * 30) === 0) console.log(`${(t / 60).toFixed(1)} min  piedra x=${r.x.toFixed(1)} z=${r.z.toFixed(1)}  fase=${s.phase} empuja=${s.pushing} cansancio=${s.fatigue.toFixed(2)} agotado=${s.exhausted} vel=${s.rockSpeedAlong.toFixed(2)} fuerza=${(s.strain*100).toFixed(0)}% pend=${s.slopeDeg.toFixed(1)}`);
  const ev: SimEvent[] = [];
  if (s.phase === 'contact' || s.phase === 'engaging') updateContact(s, ph, intent, dt, ev);
  else if (s.phase === 'slipping') { s.slipT += dt; if (s.slipT > 1.1) s.phase = 'walking'; }
  else if (intent.push && canEngage(s, ph)) startEngage(s, ph, ev);
  else updateWalk(s, ph, intent, dt, ev);
  updateFatigue(s, dt);
  acc += dt;
  while (acc >= PHYSICS_DT) { applyRockForces(s, ph); ph.world.step(); acc -= PHYSICS_DT; }
  for (const e of ev) if (e.type === 'escape') {
    escapes.push(`${(t / 60).toFixed(1)} min  z=${r.z.toFixed(1)} (${segmentAt(r.z).name})  causa=${e.cause}  vel=${s.rockSpeedAlong.toFixed(2)} cansancio=${s.fatigue.toFixed(2)} pend=${s.slopeDeg.toFixed(1)}`);
  }
}
console.log(`altura máxima z=${maxZ.toFixed(1)} de ${COURSE_LENGTH}`);
console.log(escapes.join('\n') || 'sin escapes');
