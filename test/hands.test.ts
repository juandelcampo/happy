// Los brazos no se cruzan: ni cuando la piedra se corre de costado y se lleva
// las manos, ni cuando se le va.
import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';
import * as THREE from 'three';
import { ArmRig } from '../src/player/armRig.ts';
import { placeCamera } from '../src/player/body.ts';
import { Hands } from '../src/player/hands.ts';
import { placeAtRock } from '../src/player/push.ts';
import { accelerateRaycast } from '../src/world/fastRaycast.ts';
import type { TerrainDef } from '../src/world/terrain.ts';
import { loadGlb, loadRock } from './glb.ts';
import { DT, frame, idle, simAtRock, useTerrain } from './harness.ts';
import { P } from '../src/config.ts';

describe('los brazos no se cruzan', () => {
  let T: TerrainDef, rig: ArmRig, rock: THREE.Object3D;
  before(async () => {
    T = await useTerrain('ramp');
    rock = await loadRock();
    rig = ArmRig.fromModel(await loadGlb('public/models/arms.glb'));
  });

  /** Empuja hasta que se le va (y 2 s más): lo más que pasó cada muñeca al otro lado (m). */
  function crossing(z: number, yaw: number, strafe: number): { cross: number; cause: string | null } {
    const hands = new Hands(rig), cam = new THREE.PerspectiveCamera(70, 16 / 9, 0.05, 500);
    new THREE.Scene().add(cam, hands.group, rock);
    const sim = simAtRock(0, z), { s, ph } = sim;
    for (let k = 0; k < 20; k++) ph.world.step();
    placeAtRock(s, ph, yaw);
    s.lookYaw += 0.25 * strafe;
    const pts = [new THREE.Vector3(), new THREE.Vector3()];
    const palms = (hands as unknown as { hands: { at: THREE.Vector3 }[] }).hands;
    let cross = -1, lost = -1;
    for (let f = 0; f < 900 && (lost < 0 || f < lost + 60); f++) {
      const ev = frame(sim, idle({ push: lost < 0 && f > 15, strafe: f > 15 && f < 60 ? strafe : 0 }));
      if (lost < 0 && ev.some((e) => e.type === 'escape')) lost = f;
      const t = ph.rock.translation(), q = ph.rock.rotation();
      rock.position.set(t.x, t.y, t.z);
      rock.quaternion.set(q.x, q.y, q.z, q.w);
      rock.updateMatrixWorld();
      placeCamera(cam, s, f * DT, DT, hands.lean, hands.dip, hands.climbLean, hands.rise);
      cam.updateMatrixWorld();
      hands.update(cam, s, rock, DT, f * DT);
      if (f > 20) pts.forEach((p, i) => (cross = Math.max(cross, p.copy(palms[i].at).x * (i ? -1 : 1))));
    }
    return { cross, cause: s.lastEscape };
  }

  it('cuando se embala en una bajada', () => {
    const r = crossing(140, 0, 0);
    assert.equal(r.cause, 'downhill');
    assert.ok(r.cross < 0.03, `cruzó ${(r.cross * 100).toFixed(0)} cm`);
  });

  it('cuando se corre de costado y se le va', () => {
    const was = T.veerAt;
    T.veerAt = () => 1;
    P.veer = 1; // (en el juego está apagada)
    try {
      const r = crossing(119, Math.PI, 1);
      assert.equal(r.cause, 'side');
      assert.ok(r.cross < 0.03, `cruzó ${(r.cross * 100).toFixed(0)} cm`);
    } finally {
      T.veerAt = was;
      P.veer = 0;
    }
  });
});

describe('las manos, siempre por afuera de la piedra', () => {
  it('empujando y girándola: ni adentro, ni de un salto', async () => {
    await useTerrain('ramp');
    const rock = await loadRock();
    accelerateRaycast(rock);
    const rig = ArmRig.fromModel(await loadGlb('public/models/arms.glb'));
    const hands = new Hands(rig), cam = new THREE.PerspectiveCamera(70, 16 / 9, 0.05, 500);
    new THREE.Scene().add(cam, hands.group, rock);
    const sim = simAtRock(0, 64), { s, ph } = sim;
    for (let k = 0; k < 20; k++) ph.world.step();
    placeAtRock(s, ph);
    const palms = (hands as unknown as { hands: { at: THREE.Vector3 }[] }).hands;
    const was = [new THREE.Vector3(), new THREE.Vector3()], w = new THREE.Vector3(), d = new THREE.Vector3();
    const ray = new THREE.Raycaster();
    let inside = 0, jump = 0;
    for (let f = 0; f < 360; f++) {
      // (Girándola a los dos lados: la piedra se lleva las manos de costado.)
      const turn = Math.floor(f / 60) % 3;
      frame(sim, idle({ push: true, handL: turn === 1, handR: turn === 2 }));
      const t = ph.rock.translation(), q = ph.rock.rotation();
      rock.position.set(t.x, t.y, t.z);
      rock.quaternion.set(q.x, q.y, q.z, q.w);
      rock.updateMatrixWorld();
      placeCamera(cam, s, f * DT, DT, hands.lean, hands.dip, hands.climbLean, hands.rise);
      cam.updateMatrixWorld();
      hands.update(cam, s, rock, DT, f * DT);
      palms.forEach((h, i) => {
        if (f > 40 && s.phase === 'contact') {
          d.copy(hands.group.localToWorld(w.copy(h.at))).sub(rock.position);
          const r = d.length();
          d.normalize();
          ray.set(w.copy(rock.position).addScaledVector(d, 1.2), d.clone().negate());
          const hit = ray.intersectObject(rock, false)[0];
          inside = Math.max(inside, 1.2 - hit.distance - r);
          jump = Math.max(jump, h.at.distanceTo(was[i]));
        }
        was[i].copy(h.at);
      });
    }
    assert.ok(inside < 0.005, `entró ${(inside * 100).toFixed(1)} cm`);
    assert.ok(jump < 0.2, `saltó ${(jump * 100).toFixed(0)} cm en un cuadro`);
  });

  it('mirar para otro lado no las mueve', async () => {
    await useTerrain('ramp');
    const rock = await loadRock();
    accelerateRaycast(rock);
    const rig = ArmRig.fromModel(await loadGlb('public/models/arms.glb'));
    const hands = new Hands(rig), cam = new THREE.PerspectiveCamera(70, 16 / 9, 0.05, 500);
    new THREE.Scene().add(cam, hands.group, rock);
    const sim = simAtRock(0, 5), { s, ph } = sim;
    for (let k = 0; k < 20; k++) ph.world.step();
    placeAtRock(s, ph);
    const palms = (hands as unknown as { hands: { at: THREE.Vector3; anim: number }[] }).hands;
    const was = [new THREE.Vector3(), new THREE.Vector3()], w = new THREE.Vector3();
    let moved = 0;
    for (let f = 0; f < 180; f++) {
      if (f > 60) {
        s.lookYaw = s.bodyYaw + 0.6 * Math.sin((f - 60) * 0.08);
        s.pitch = -0.05 + 0.28 * Math.sin((f - 60) * 0.11);
      }
      frame(sim, idle());
      const t = ph.rock.translation(), q = ph.rock.rotation();
      rock.position.set(t.x, t.y, t.z);
      rock.quaternion.set(q.x, q.y, q.z, q.w);
      rock.updateMatrixWorld();
      placeCamera(cam, s, f * DT, DT, hands.lean, hands.dip, hands.climbLean, hands.rise);
      cam.updateMatrixWorld();
      hands.update(cam, s, rock, DT, f * DT);
      palms.forEach((h, i) => {
        rock.worldToLocal(hands.group.localToWorld(w.copy(h.at)));
        if (f > 61 && !h.anim) moved = Math.max(moved, w.distanceTo(was[i]));
        was[i].copy(w);
      });
    }
    assert.ok(moved < 0.01, `se corrió ${(moved * 100).toFixed(1)} cm en un cuadro`);
  });

  it('empujando cuesta arriba con envión: la cabeza no entra en la piedra', async () => {
    await useTerrain('ramp');
    const rock = await loadRock();
    accelerateRaycast(rock);
    const rig = ArmRig.fromModel(await loadGlb('public/models/arms.glb'));
    const hands = new Hands(rig), cam = new THREE.PerspectiveCamera(70, 16 / 9, 0.05, 500);
    new THREE.Scene().add(cam, hands.group, rock);
    const sim = simAtRock(0, 64), { s, ph } = sim;
    for (let k = 0; k < 20; k++) ph.world.step();
    placeAtRock(s, ph);
    const [b, d] = [new THREE.Vector3(), new THREE.Vector3()];
    let head = 1;
    const ray = new THREE.Raycaster();
    for (let f = 0; f < 300; f++) {
      frame(sim, idle({ push: true, body: f % 75 === 0 }));
      const t = ph.rock.translation(), q = ph.rock.rotation();
      rock.position.set(t.x, t.y, t.z);
      rock.quaternion.set(q.x, q.y, q.z, q.w);
      rock.updateMatrixWorld();
      placeCamera(cam, s, f * DT, DT, hands.lean + hands.jolt, hands.dip, hands.climbLean, hands.rise);
      hands.keepHeadOut(cam, rock);
      cam.updateMatrixWorld();
      hands.update(cam, s, rock, DT, f * DT);
      if (f < 40 || s.phase !== 'contact') continue;
      d.copy(cam.position).sub(rock.position);
      const r = d.length();
      d.normalize();
      ray.set(b.copy(rock.position).addScaledVector(d, 1.2), d.clone().negate());
      const hit = ray.intersectObject(rock, false)[0];
      head = Math.min(head, r - (1.2 - hit.distance));
    }
    assert.ok(head > 0.12, `los ojos, a ${(head * 100).toFixed(0)} cm de la piedra`);
  });
});

describe('mirándose las palmas, la sombra también las sube', () => {
  it('caminando y en la piedra, las manos de la sombra van con las que se ven', async () => {
    const fs = await import('node:fs');
    const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
    const { ShadowBody } = await import('../src/player/shadowBody.ts');
    const { simWalking } = await import('./harness.ts');
    const { heightAt } = await import('../src/world/terrain.ts');
    await useTerrain('ramp');
    const rock = await loadRock();
    const rig = ArmRig.fromModel(await loadGlb('public/models/arms.glb'));
    const cb = fs.readFileSync('public/models/character.glb');
    const character = await new GLTFLoader().parseAsync(cb.buffer.slice(cb.byteOffset, cb.byteOffset + cb.byteLength), '');
    for (const atRock of [false, true]) {
      const hands = new Hands(rig), cam = new THREE.PerspectiveCamera(70, 16 / 9, 0.05, 500);
      const scene = new THREE.Scene();
      const sun = new THREE.DirectionalLight();
      sun.castShadow = true;
      sun.position.set(-20, 30, 10);
      scene.add(cam, hands.group, rock, sun, sun.target);
      const sb = new ShadowBody(false);
      sb.useModel(character);
      scene.add(sb.group);
      const sim = atRock ? simAtRock(0, 30) : simWalking(0, 6, 0, 80, 0);
      const { s, ph } = sim;
      if (atRock) {
        for (let k = 0; k < 20; k++) ph.world.step();
        placeAtRock(s, ph, s.lookYaw);
      }
      const B = (sb as unknown as { rig: { bones: Record<string, THREE.Bone> } }).rig.bones;
      const before = [0, 0], top = [0, 0];
      for (let f = 0; f < 30 * 27; f++) {
        frame(sim, idle());
        const t = ph.rock.translation(), q = ph.rock.rotation();
        rock.position.set(t.x, t.y, t.z);
        rock.quaternion.set(q.x, q.y, q.z, q.w);
        rock.updateMatrixWorld();
        placeCamera(cam, s, f * DT, DT, hands.lean, hands.dip, hands.climbLean, hands.rise);
        cam.updateMatrixWorld();
        hands.idle += DT; // sin tocar nada (main.ts)
        hands.update(cam, s, rock, DT, f * DT);
        hands.group.updateMatrixWorld(true);
        sb.update(s, cam, rock, DT, hands.leading ? hands.group : null, hands.ownShadow, hands.ownShadow || hands.looking >= 0.01);
        sb.group.updateMatrixWorld(true);
        const g = heightAt(s.pos.x, s.pos.z);
        const y = [B.hand_l, B.hand_r].map((h) => h.getWorldPosition(new THREE.Vector3()).y - g);
        if (hands.looking < 0.01 && top[0] === 0) y.forEach((v, i) => (before[i] = v));
        if (hands.looking > 0.9) y.forEach((v, i) => (top[i] = Math.max(top[i], v)));
      }
      const where = atRock ? 'en la piedra' : 'caminando';
      assert.ok(top[0] > 0, `${where}: no se miró las palmas`);
      for (const i of [0, 1]) assert.ok(top[i] > before[i] + 0.25, `${where}: la mano ${i ? 'derecha' : 'izquierda'} de la sombra no sube (${before[i].toFixed(2)} → ${top[i].toFixed(2)} m)`);
    }
  });
});
