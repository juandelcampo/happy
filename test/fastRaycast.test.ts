// Los rayos rápidos contra la piedra dan exactamente lo mismo que los de three.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { accelerateRaycast } from '../src/world/fastRaycast.ts';
import { buildRockGeometry } from '../src/world/rockShape.ts';

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function meshes(side: THREE.Side, indexed: boolean) {
  let geo = buildRockGeometry(5);
  if (!indexed && geo.index) geo = geo.toNonIndexed();
  const mat = new THREE.MeshStandardMaterial({ side });
  const a = new THREE.Mesh(geo, mat), b = new THREE.Mesh(geo, mat);
  // Girada, corrida y estirada distinto por eje (como puede estar la piedra).
  for (const m of [a, b]) {
    m.position.set(3, 1.2, -2);
    m.rotation.set(0.4, 1.1, -0.3);
    m.scale.set(0.9, 1.1, 1.0);
    m.updateMatrixWorld(true);
  }
  accelerateRaycast(b);
  return [a, b];
}

for (const [label, side, indexed] of [
  ['de frente, con índice', THREE.FrontSide, true],
  ['de los dos lados, sin índice', THREE.DoubleSide, false],
] as const) {
  test(`mismo resultado que three (${label})`, () => {
    const [plain, fast] = meshes(side, indexed);
    const rand = rng(7);
    const ray = new THREE.Raycaster();
    let hits = 0;
    for (let i = 0; i < 3000; i++) {
      // Rayos cortos desde cerca de la superficie hacia adentro (como las
      // manos) y largos desde lejos, con y sin límite.
      const dir = new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize();
      const r = i % 3 === 0 ? 4 : 0.8 + rand() * 0.6;
      const origin = new THREE.Vector3(3, 1.2, -2).addScaledVector(dir, -r);
      const aim = new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).multiplyScalar(0.4).add(dir).normalize();
      ray.set(origin, aim);
      ray.near = 0;
      ray.far = i % 3 === 0 ? Infinity : 0.2 + rand() * 0.6;
      const a = ray.intersectObject(plain, false);
      const b = ray.intersectObject(fast, false);
      assert.equal(b.length, a.length, `rayo ${i}: cantidad de impactos`);
      for (let k = 0; k < a.length; k++) {
        assert.ok(a[k].point.distanceTo(b[k].point) < 1e-9, `rayo ${i}: punto`);
        assert.ok(Math.abs(a[k].distance - b[k].distance) < 1e-9, `rayo ${i}: distancia`);
        assert.equal(b[k].faceIndex, a[k].faceIndex, `rayo ${i}: cara`);
        assert.ok(a[k].face!.normal.distanceTo(b[k].face!.normal) < 1e-9, `rayo ${i}: normal`);
      }
      if (a.length) hits++;
    }
    // Que la prueba de verdad pegue en la piedra (no todo vacío).
    assert.ok(hits > 1000, `impactos: ${hits}`);
  });
}
