// ¿Se puede subir cada tramo? El jugador simulado arranca en cada rellano y
// empuja hasta el siguiente. Uso: node tools/legs-bot.ts [desde] [hasta]
import { PHYSICS_DT, createPhysics, initRapier, placeRock, updatePatch } from '../src/physics.ts';
import { updateFatigue } from '../src/player/body.ts';
import { rockToWorld, applyRockForces, canEngage, placeAtRock, startEngage, updateContact, updateDerived } from '../src/player/push.ts';
import { type Intent, type SimEvent, createPlayerState, wrapAngle } from '../src/player/state.ts';
import { updateWalk } from '../src/player/walk.ts';
import { setTerrain } from '../src/world/terrain.ts';
import { updateWeather, weather } from '../src/world/weather.ts';

const M = await import('../src/world/mountain.ts');
const T = M.mountainTerrain();
setTerrain(T);
await initRapier();
const { P } = await import('../src/config.ts');
Object.assign(P, process.env.OVR ? JSON.parse(process.env.OVR) : {});
const route = M.routePolyline();
const ph = createPhysics();
const goals = [T.start, ...T.landings, T.summit!];
const from = Number(process.argv[2] ?? 0), to = Number(process.argv[3] ?? goals.length - 1);

function nearest(x: number, z: number): number {
  let b = 0, bd = Infinity;
  route.forEach((p, i) => { const d = (p.x - x) ** 2 + (p.z - z) ** 2; if (d < bd) { bd = d; b = i; } });
  return b;
}

for (let g = from; g < to; g++) {
  const a = goals[g], b = goals[g + 1];
  placeRock(ph, a.x, a.z);
  for (let i = 0; i < 20; i++) ph.world.step();
  const s = createPlayerState();
  updateDerived(s, ph);
  placeAtRock(s, ph);
  const goalIdx = nearest(b.x, b.z);
  let ri = nearest(a.x, a.z);
  let exhaustions = 0, exhaustedTime = 0, collapses = 0, kneelTime = 0;
  let t = 0, acc = 0, escapes = 0, resting = false, aroundCd = 0, maxFall = 0;
  let walkTarget: { x: number; z: number } | null = null;
  const dt = 1 / 30;
  let ok = false;
  let peak = -Infinity;
  while (t < 8 * 60) {
    t += dt; aroundCd -= dt;
    updateDerived(s, ph);
    const r = ph.rock.translation();
    peak = Math.max(peak, r.y);
    maxFall = Math.max(maxFall, peak - r.y);
    const nr = nearest(r.x, r.z);
    if (Math.abs(nr - ri) < 25) ri = Math.max(ri - 2, nr); else ri = nr;
    if ((r.x - b.x) ** 2 + (r.z - b.z) ** 2 < 64 || ri >= goalIdx) { ok = true; break; }
    const intent: Intent = { push: false, leave: false, fwd: 0, strafe: 0, run: false };
    const aim = route[Math.min(route.length - 1, ri + 5)];
    const want = Math.atan2(-(aim.x - r.x), -(aim.z - r.z));
    if (s.phase === 'contact' || s.phase === 'engaging') {
      if (s.onLanding && s.fatigue > 0.45) resting = true;
      if (resting && s.fatigue < 0.08) resting = false;
      intent.push = !resting && !s.exhausted;
      if (aroundCd <= 0 && s.phase === 'contact' && s.onLanding && Math.abs(wrapAngle(want - s.bodyYaw)) > 1.1 && s.rockSpeed < 0.2) {
        aroundCd = 8; intent.leave = true; intent.push = false;
        walkTarget = { x: r.x + Math.sin(want) * 2.1, z: r.z + Math.cos(want) * 2.1 };
      }
      s.lookYaw = s.bodyYaw + Math.max(-0.6, Math.min(0.6, wrapAngle(want - s.bodyYaw)));
    } else if (s.phase === 'walking') {
      const below = walkTarget ?? { x: r.x + Math.sin(want) * 2.1, z: r.z + Math.cos(want) * 2.1 };
      if (walkTarget && Math.hypot(walkTarget.x - s.pos.x, walkTarget.z - s.pos.z) < 0.5) walkTarget = null;
      const far = Math.hypot(below.x - s.pos.x, below.z - s.pos.z) > 0.4;
      const tgt = far ? below : r;
      s.lookYaw = Math.atan2(-(tgt.x - s.pos.x), -(tgt.z - s.pos.z));
      intent.fwd = far ? 1 : 0;
      intent.run = s.fatigue < 0.6;
      intent.push = !far;
    }
    const ev: SimEvent[] = [];
    // Las manos antes de este cuadro (para explicar un escape).
    const before = `manos ${s.grips.map((g) => (g.planted ? 'apoyada' : `reacomodando ${g.move.toFixed(2)}`)).join(' / ')} · fuerza ${(s.forceL / 1000).toFixed(1)}/${(s.forceR / 1000).toFixed(1)} kN · vel ${s.rockSpeedAlong.toFixed(2)} · altura de las manos sobre el centro ${s.grips.map((g) => (g.planted ? (rockToWorld(ph, g.local, { x: 0, y: 0, z: 0 }).y - ph.rock.worldCom().y).toFixed(2) : '-')).join('/')} m`;
    if (s.phase === 'contact' || s.phase === 'engaging') updateContact(s, ph, intent, dt, ev);
    else if (s.phase === 'slipping') { s.slipT += dt; if (s.slipT > 1.1) s.phase = 'walking'; }
    else if (intent.push && canEngage(s, ph)) startEngage(s, ph, ev);
    else updateWalk(s, ph, intent, dt, ev);
    updateFatigue(s, dt);
    // El clima según la altura; WET=1 deja el suelo empapado todo el tiempo.
    updateWeather(s.pos.y, dt);
    if (process.env.WET) weather().wet = Number(process.env.WET);
    updatePatch(ph);
    acc += dt;
    while (acc >= PHYSICS_DT) { applyRockForces(s, ph); ph.world.step(); acc -= PHYSICS_DT; }
    for (const e of ev) if (e.type === 'exhausted') exhaustions++;
    for (const e of ev) if (e.type === 'collapse') collapses++;
    if (s.kneel > 0.5) kneelTime += dt;
    if (s.exhausted) exhaustedTime += dt;
    for (const e of ev) if (e.type === 'escape') { escapes++; if (process.env.TRACE) console.log(`  ESCAPE causa=${e.cause} t=${t.toFixed(0)}s h=${r.y.toFixed(1)} pend=${s.slopeDeg.toFixed(0)} cansancio=${s.fatigue.toFixed(2)} vel=${s.rockSpeedAlong.toFixed(2)} fase=${s.phase} rellano=${s.onLanding} · antes: ${before}`); }
    if (process.env.TRACE && Math.round(t / dt) % 300 === 0) {
      const led = T.obstacles.filter((o) => o.kind === 'ledge').map((o) => Math.hypot(o.x - r.x, o.z - r.z)).sort((x, y) => x - y)[0];
      const bo = T.obstacles.filter((o) => o.kind === 'boulder').map((o) => Math.hypot(o.x - r.x, o.z - r.z) - o.size).sort((x, y) => x - y)[0];
      const touching: string[] = [];
      ph.world.contactPairsWith(ph.rockCollider, (other) => {
        const sh = other.shape.type;
        const c = other.translation();
        touching.push(`${other === ph.terrain ? 'terreno' : ph.pebbles.includes(other) ? 'piedrita' : 'obstáculo'}(tipo ${sh}, y=${c.y.toFixed(2)})`);
      });
      console.log(`  toca: ${touching.join(', ') || 'nada'}  piedra y=${r.y.toFixed(2)} suelo=${T.heightAt(r.x, r.z).toFixed(2)}`);
      console.log(`  ${t.toFixed(0)}s h=${r.y.toFixed(1)} ri=${ri}/${goalIdx} fase=${s.phase} empuja=${s.pushing} vel=${s.rockSpeedAlong.toFixed(2)} fuerza=${(s.strain*100).toFixed(0)}% esfuerzo=${(s.effort*100).toFixed(0)}% pend=${s.slopeDeg.toFixed(0)} cansancio=${s.fatigue.toFixed(2)} losa a ${led?.toFixed(1)} m roca a ${bo?.toFixed(1)} m desvío=${wrapAngle(want - s.bodyYaw).toFixed(2)}`);
    }
  }
  const r = ph.rock.translation();
  console.log(`${g === 0 ? 'base' : 'rellano ' + g} → ${g + 1 === goals.length - 1 ? 'cima' : 'rellano ' + (g + 1)}: ${ok ? 'llegó' : 'NO llegó'} en ${(t / 60).toFixed(1)} min · escapes ${escapes} · peor caída ${maxFall.toFixed(0)} m · agotado ${exhaustions} veces (${exhaustedTime.toFixed(0)} s) · de rodillas ${collapses} veces (${kneelTime.toFixed(0)} s) · cansancio al final ${s.fatigue.toFixed(2)} · suelo mojado ${weather().wet.toFixed(2)}${ok ? '' : ` · quedó en h=${r.y.toFixed(0)} (meta ${heightOf(b)})`}`);
}
function heightOf(p: { x: number; z: number }) { return T.heightAt(p.x, p.z).toFixed(0); }
