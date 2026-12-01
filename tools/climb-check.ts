// Escalar y rodar sin navegador: subir, bajar, caer rodando y frenar con una mano.
// Uso: node tools/climb-check.ts
import { createPhysics, initRapier } from '../src/physics.ts';
import { createPlayerState, type Intent, type SimEvent } from '../src/player/state.ts';
import { updateWalk } from '../src/player/walk.ts';
import { updateFatigue } from '../src/player/body.ts';
import { groundSlope, heightAt, setTerrain } from '../src/world/terrain.ts';
const M = await import('../src/world/mountain.ts');
setTerrain(M.mountainTerrain());
await initRapier();
const ph = createPhysics();
// Buscar un lugar de ~55°.
let spot: { x: number; z: number; deg: number } | null = null;
outer: for (let x = -400; x < 400; x += 3) for (let z = -400; z < 400; z += 3) {
  const g = groundSlope(x, z, 0.6);
  if (g.deg > 50 && g.deg < 62 && groundSlope(x + 2, z, 0.6).deg > 45) { spot = { x, z, deg: g.deg }; break outer; }
}
console.log('lugar', spot);
const s = createPlayerState();
s.phase = 'walking';
s.pos = { x: spot!.x, y: heightAt(spot!.x, spot!.z), z: spot!.z };
const g = groundSlope(s.pos.x, s.pos.z, 0.6);
s.lookYaw = Math.atan2(g.downX, g.downZ); // mira cuesta arriba
s.pitch = 0.5;
const dt = 1 / 60;
const ev: SimEvent[] = [];
const step = (it: Partial<Intent>) => { updateWalk(s, ph, { push: false, leave: false, fwd: 0, strafe: 0, run: false, ...it }, dt, ev); updateFatigue(s, dt); };
// Agarrarse primero (sin dejarlo resbalar mientras tanto).
s.pitch = 0.1;
for (const k of [0, 1]) { step(k ? { handR: true } : { handL: true }); for (let f = 0; f < 40; f++) { s.slide = { x: 0, z: 0 }; s.pos.x = spot!.x; s.pos.z = spot!.z; step({}); } }
console.log('ev', ev.map((e) => e.type + ('side' in e ? e.side : '')).join(','), s.climb.map(h=>[h.planted,h.shown,h.move.toFixed(2)]));
console.log('agarrado', s.climb.map((h) => h.planted));
const y0 = s.pos.y;
let hand = 0;
// Subir: clic mirando arriba, esperar, W un rato; 8 ciclos.
for (let c = 0; c < 8; c++) {
  s.pitch = 0.6;
  for (const k of [0, 1]) { step(k ? { handR: true } : { handL: true }); for (let f = 0; f < 40; f++) step({}); }
  const rel = () => s.climb.map((h) => { const dx = h.at.x - s.pos.x, dz = h.at.z - s.pos.z; return `${Math.hypot(dx, dz).toFixed(2)}/${(h.at.y - s.pos.y).toFixed(2)}`; }).join(' ');
  console.log('  antes de tirar', rel());
  let mx = 0;
  for (let f = 0; f < 240; f++) { step({ fwd: 1 }); mx = Math.max(mx, s.effort); }
  console.log('  después', rel(), 'effort max', mx.toFixed(2), 'fat', s.fatigue.toFixed(3));
  console.log(`subida ${c}: dy=${(s.pos.y - y0).toFixed(2)} deg=${groundSlope(s.pos.x, s.pos.z, 0.6).deg.toFixed(0)} manos=${s.climb.map((h) => h.planted)} fatiga=${s.fatigue.toFixed(2)} slide=${Math.hypot(s.slide.x, s.slide.z).toFixed(2)} tumble=${s.tumble}`);
  hand++;
}
const yTop = s.pos.y;
for (let c = 0; c < 6; c++) {
  for (let f = 0; f < 240; f++) step({ fwd: -1 });
  console.log('  colgado', s.climb.map((h) => (h.at.y - s.pos.y).toFixed(2)).join(' '));
  s.pitch = -1.2;
  for (const k of [0, 1]) { step(k ? { handR: true } : { handL: true }); for (let f = 0; f < 40; f++) step({}); }
  console.log('  rel', s.climb.map((h) => (h.at.y - s.pos.y).toFixed(2)).join(' '));
  console.log(`bajada ${c}: dy=${(s.pos.y - yTop).toFixed(2)} manos=${s.climb.map((h) => h.planted)}`);
}
// Soltar todo: forzar sin manos y ver si rueda y termina.
let t = 0;
s.climb.forEach((h) => { h.planted = false; h.shown = false; });
s.pos = { x: spot!.x, y: heightAt(spot!.x, spot!.z), z: spot!.z };
s.slide = { x: 0, z: 0 };
let maxW = 0, maxHop = 0, startT = -1, prevQ = { ...s.tq }, maxJump = 0;
const origStep = step;
const step2 = (it: Partial<Intent>) => {
  origStep(it);
  if (s.tumble > 0 && startT < 0) startT = t;
  maxW = Math.max(maxW, Math.hypot(s.tw.x, s.tw.y, s.tw.z));
  maxHop = Math.max(maxHop, s.hop);
  const dot = Math.abs(prevQ.x * s.tq.x + prevQ.y * s.tq.y + prevQ.z * s.tq.z + prevQ.w * s.tq.w);
  if (startT >= 0 && t > startT) maxJump = Math.max(maxJump, 2 * Math.acos(Math.min(1, dot)));
  prevQ = { ...s.tq };
};
for (; t < 60 * 40; t++) { step2({}); if (startT >= 0 && s.tumble === 0 && s.lying < 0.31) break; }
console.log(`rodó desde ${(startT / 60).toFixed(1)} s · giro máx ${maxW.toFixed(1)} rad/s · salto máx ${maxHop.toFixed(2)} m · mayor salto de vista por cuadro ${(maxJump * 57.3).toFixed(1)}°`);
console.log(`caída: ${(t / 60).toFixed(1)} s, dy=${(s.pos.y - yTop).toFixed(1)}, tumble=${s.tumble} lying=${s.lying.toFixed(2)} tq=${JSON.stringify(s.tq)}`);
console.log('eventos', ev.reduce((m: Record<string, number>, e) => ((m[e.type] = (m[e.type] ?? 0) + 1), m), {}));
// Frenar rodando: soltar de nuevo arriba y clicar en cuanto va despacio.
s.pos = { x: spot!.x, y: heightAt(spot!.x, spot!.z), z: spot!.z };
s.tumble = 0; s.lying = 0; s.slide = { x: 0, z: 0 };
s.climb.forEach((h) => { h.planted = false; h.shown = false; });
let tumbled = false, arrested = -1;
for (let f = 0; f < 60 * 30; f++) {
  const sv = Math.hypot(s.slide.x, s.slide.z);
  if (s.tumble > 0) tumbled = true;
  const click = tumbled && sv < 3.4 && f % 20 === 0;
  step(click ? (f % 40 === 0 ? { handL: true } : { handR: true }) : {});
  if (tumbled && s.climb.some((h) => h.planted) && Math.hypot(s.slide.x, s.slide.z) < 0.1) { arrested = f; break; }
}
console.log(`frenar rodando: ${arrested >= 0 ? `se agarró a los ${(arrested / 60).toFixed(1)} s` : 'no se agarró'}, tumble=${s.tumble}`);
