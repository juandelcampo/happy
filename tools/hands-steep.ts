// Manos sobre la piedra en lo empinado, sin navegador: la física de verdad,
// los brazos y la piedra de los GLB, la cámara como en el juego. Empuja en
// lugares de la ruta de suave a muy empinado y mide, por pendiente, cuánto
// le falta a cada brazo para llegar, cuánto se levanta la palma, cuánto se
// corrige la muñeca y cuánto tiempo cada mano no toca.
// Uso: node tools/hands-steep.ts
import * as THREE from 'three';
import { ArmRig } from '../src/player/armRig.ts';
import { placeCamera } from '../src/player/body.ts';
import { Hands } from '../src/player/hands.ts';
import { placeAtRock } from '../src/player/push.ts';
import { DT, frame, idle, simAtRock, useTerrain } from '../test/harness.ts';
import { loadGlb, loadRock } from '../test/glb.ts';

await useTerrain('mountain');
const M = await import('../src/world/mountain.ts');
const route = M.routePolyline();
const rock = await loadRock();
const rig = ArmRig.fromModel(await loadGlb('public/models/arms.glb'));
const hands = new Hands(rig);
const cam = new THREE.PerspectiveCamera(70, 16 / 9, 0.05, 500);
const scene = new THREE.Scene();
scene.add(cam, hands.group, rock);
const ray = new THREE.Raycaster();
const DIRS = [-1, 0, 1].flatMap((x) => [-1, 0, 1].flatMap((y) => [-1, 0, 1].map((z) => new THREE.Vector3(x, y, z)))).filter((d) => d.lengthSq() > 0).map((d) => d.normalize());
const bins: Record<number, { n: number; miss: number; lift: number; wrist: number; off: number; lean: number; rise: number; el: number; eye: number }> = {};
for (let i = 4; i < route.length - 4; i += Number(process.env.STEP ?? 6)) {
  const p = route[i];
  const sim = simAtRock(p.x, p.z);
  for (let k = 0; k < 20; k++) sim.ph.world.step();
  placeAtRock(sim.s, sim.ph);
  let t = 0;
  for (let f = 0; f < 4 / DT; f++) {
    frame(sim, idle({ push: f > 15 }));
    t += DT;
    const rt = sim.ph.rock.translation(), rq = sim.ph.rock.rotation();
    rock.position.set(rt.x, rt.y, rt.z);
    rock.quaternion.set(rq.x, rq.y, rq.z, rq.w);
    rock.updateMatrixWorld();
    placeCamera(cam, sim.s, t, DT, hands.lean, hands.dip, hands.climbLean, hands.rise);
    cam.updateMatrixWorld();
    hands.update(cam, sim.s, rock, DT, t);
    if (f < 30 || sim.s.phase !== 'contact') continue;
    const r = hands.reachInfo();
    const b = Math.max(0, Math.floor(sim.s.slopeDeg / 5) * 5);
    const o = (bins[b] ??= { n: 0, miss: 0, lift: 0, wrist: 0, off: 0, lean: 0, rise: 0, el: 0, eye: Infinity });
    o.n++;
    o.miss += Math.max(...r.arms.map((a) => a.miss));
    o.lift += Math.max(...r.arms.map((a) => a.lift));
    o.wrist += Math.max(...r.wrist);
    o.off += r.touching.filter((x) => !x).length / 2;
    o.lean += r.lean;
    o.rise += r.rise;
    o.el += Math.min(...hands.elbows);
    // Lo más cerca que quedan los ojos de la piedra (no tienen que meterse).
    for (const d of DIRS) {
      ray.set(cam.position, d);
      const hit = ray.intersectObject(rock, false)[0];
      if (hit) o.eye = Math.min(o.eye, hit.distance);
    }
  }
}
for (const [b, o] of Object.entries(bins)) {
  const a = (v: number) => v / o.n;
  console.log(`${b.padStart(2)}-${+b + 5}°  n=${String(o.n).padStart(4)}  faltan ${(a(o.miss) * 100).toFixed(1)}cm  palma arriba ${(a(o.lift) * 100).toFixed(1)}cm  muñeca +${a(o.wrist).toFixed(0)}°  sin tocar ${(a(o.off) * 100).toFixed(0)}%  lean ${a(o.lean).toFixed(2)}  sube ${a(o.rise).toFixed(2)}  codo ${a(o.el).toFixed(0)}°  ojos ≥${(o.eye * 100).toFixed(0)}cm`);
}
