// Los brazos no se cruzan: ni cuando la piedra se corre de costado y se lleva
// las manos, ni cuando se le va.
import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';
import * as THREE from 'three';
import { ArmRig } from '../src/player/armRig.ts';
import { placeCamera } from '../src/player/body.ts';
import { Hands } from '../src/player/hands.ts';
import { placeAtRock } from '../src/player/push.ts';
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
