// Las manos apoyadas no se meten en la piedra: ni la palma, ni los dedos, ni
// el pulgar. Se arma el brazo con esqueleto y la piedra de verdad (los GLB),
// se apoyan las manos en muchos lugares de la piedra (girada al azar) y en
// una cara plana, con la palma abierta, con las yemas haciendo fuerza y con
// un dedo despegándose, y se mide cuánto queda la piel de cada mano adentro
// de la piedra. Y que la toquen: no vale arreglarlo despegando las manos.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { ArmRig, SKIN, type HandTarget } from '../../src/player/armRig.ts';
import { ROCK_MODEL } from '../../src/world/rockModel.ts';

/** Lo más que se acepta que la piel quede adentro de la piedra (m). */
const MAX_DEPTH = 0.004;
/** Lo más que puede quedar cada mano separada de la piedra (m): tiene que apoyarse. */
const MAX_GAP = 0.006;

/** Lee un GLB sin sus texturas (en Node no hay con qué decodificar imágenes). */
async function loadGlb(path: string): Promise<THREE.Object3D> {
  const b = fs.readFileSync(path);
  const jsonLen = b.readUInt32LE(12);
  const j = JSON.parse(b.subarray(20, 20 + jsonLen).toString());
  delete j.images;
  delete j.textures;
  delete j.samplers;
  for (const m of j.materials ?? []) {
    const pbr = m.pbrMetallicRoughness ?? {};
    delete pbr.baseColorTexture;
    delete pbr.metallicRoughnessTexture;
    delete m.normalTexture;
    delete m.occlusionTexture;
    delete m.emissiveTexture;
  }
  let json = Buffer.from(JSON.stringify(j));
  json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
  const rest = b.subarray(20 + jsonLen);
  const head = Buffer.alloc(20);
  head.writeUInt32LE(0x46546c67, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(20 + json.length + rest.length, 8);
  head.writeUInt32LE(json.length, 12);
  head.writeUInt32LE(0x4e4f534a, 16);
  const glb = Buffer.concat([head, json, rest]);
  const ab = glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength);
  const gltf = await new GLTFLoader().parseAsync(ab, '');
  return gltf.scene;
}

/** La piedra como en scene.ts: la malla del GLB centrada y escalada. */
async function loadRock(): Promise<THREE.Mesh> {
  const scene = await loadGlb('public/models/rock.glb');
  scene.updateMatrixWorld(true);
  let src: THREE.Mesh | null = null;
  scene.traverse((o) => {
    if (!src && (o as THREE.Mesh).isMesh) src = o as THREE.Mesh;
  });
  const mesh = src as unknown as THREE.Mesh;
  const [cx, cy, cz] = ROCK_MODEL.center;
  const g = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
  g.translate(-cx, -cy, -cz);
  g.applyMatrix4(new THREE.Matrix4().makeScale(...ROCK_MODEL.scale));
  g.computeBoundingSphere();
  g.computeBoundingBox();
  return new THREE.Mesh(g, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
}

/** Generador al azar con semilla: siempre los mismos lugares. */
function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

/** Los triángulos de la piedra cerca de un punto (mundo), ya en el mundo. */
function nearTris(rock: THREE.Mesh, at: THREE.Vector3, r: number): THREE.Triangle[] {
  const pos = rock.geometry.getAttribute('position');
  const idx = rock.geometry.getIndex()!;
  const out: THREE.Triangle[] = [];
  const v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let i = 0; i < idx.count; i += 3) {
    for (let k = 0; k < 3; k++) v[k].fromBufferAttribute(pos, idx.getX(i + k)).applyMatrix4(rock.matrixWorld);
    if (v.every((p) => p.distanceTo(at) > r)) continue;
    out.push(new THREE.Triangle(v[0].clone(), v[1].clone(), v[2].clone()));
  }
  return out;
}

/**
 * Cuánto está adentro de la piedra un punto (m; 0 si está afuera): un rayo
 * desde el punto hacia afuera (`out`) cruza la superficie una cantidad impar
 * de veces si arranca adentro; la profundidad, la distancia a la superficie.
 */
function depth(p: THREE.Vector3, out: THREE.Vector3, tris: THREE.Triangle[], ray: THREE.Ray, hit: THREE.Vector3): number {
  ray.origin.copy(p);
  ray.direction.copy(out);
  let n = 0;
  let near = Infinity;
  for (const t of tris) {
    if (!ray.intersectTriangle(t.a, t.b, t.c, false, hit)) continue;
    const d = hit.distanceTo(p);
    if (d > 0.3) continue;
    n++;
    near = Math.min(near, d);
  }
  if (n % 2 === 0) return 0;
  // Adentro: lo que mide es la distancia a la superficie más cercana.
  let d = near;
  for (const t of tris) d = Math.min(d, t.closestPointToPoint(p, hit).distanceTo(p));
  return d;
}

/** Los brazos, la cámara como en hands.ts y qué vértices son de cada mano. */
async function setup() {
  const arms = await loadGlb('public/models/arms.glb');
  const rig = ArmRig.fromModel(arms);
  // Como en hands.ts: la cámara en el origen mirando a −Z, los hombros abajo.
  const cam = new THREE.Group();
  cam.add(rig.root);
  rig.placeShoulders(new THREE.Vector3(0, -0.28, 0.07));
  const handVerts: { mesh: THREE.SkinnedMesh; i: number; side: number }[] = [];
  rig.root.traverse((o) => {
    const mesh = o as THREE.SkinnedMesh;
    if (!mesh.isSkinnedMesh) return;
    const bones = mesh.skeleton.bones;
    const si = mesh.geometry.getAttribute('skinIndex');
    const sw = mesh.geometry.getAttribute('skinWeight');
    for (let i = 0; i < si.count; i++) {
      let w = 0;
      let side = 0;
      for (let k = 0; k < 4; k++) {
        const name = bones[si.getComponent(i, k)].name.replace(/_\d+$/, '');
        if (!/^(hand|thumb|index|middle|ring|pinky)_/.test(name)) continue;
        w += sw.getComponent(i, k);
        side = /_r(_end)?$/.test(name) ? 1 : -1;
      }
      if (w > 0.5) handVerts.push({ mesh, i, side });
    }
  });
  assert.ok(handVerts.length > 200, `vértices de las manos: ${handVerts.length}`);
  return { rig, cam, handVerts };
}

const POSES = [
  { name: 'palma abierta', flat: 1, press: 1, lift: [0, 0, 0, 0] },
  { name: 'yemas, con fuerza', flat: 0, press: 1, lift: [0, 0, 0, 0] },
  { name: 'yemas, flojas', flat: 0, press: 0, lift: [0, 0, 0, 0] },
  { name: 'un dedo despegándose', flat: 1, press: 0.5, lift: [0, 1, 0, 0] },
];

/**
 * Apoya las manos sobre `stone` en `places` ubicaciones (`place` la mueve
 * y dice la normal en cada punto), en cada pose, y devuelve lo peor: cuánto
 * se metió la piel y cuánto se separó una mano.
 */
async function tryPlaces(
  stone: THREE.Mesh,
  places: number,
  place: (n: number, rand: () => number) => void,
  normalAt: (hit: THREE.Intersection) => THREE.Vector3,
) {
  const { rig, cam, handVerts } = await setup();
  const scene = new THREE.Scene();
  scene.add(cam, stone);
  const rand = rng(7);
  const rayc = new THREE.Raycaster();
  const ray = new THREE.Ray();
  const hit = new THREE.Vector3();
  const v = new THREE.Vector3();
  const worst = { depth: 0, depthAt: '', gap: 0, gapAt: '' };
  for (let n = 0; n < places; n++) {
    place(n, rand);
    cam.position.set(0, 0, 0);
    scene.updateMatrixWorld(true);
    const targets: HandTarget[] = [];
    const tris: THREE.Triangle[][] = [];
    for (const side of [-1, 1]) {
      // Donde apoya la mano: hacia adelante desde el hombro, con algo de azar.
      const from = new THREE.Vector3(side * (0.15 + rand() * 0.08), -0.12 - rand() * 0.12, 0);
      rayc.set(from, new THREE.Vector3(0, 0, -1));
      const h = rayc.intersectObject(stone, false)[0];
      assert.ok(h?.face, 'la mano no encontró la piedra');
      const normal = normalAt(h);
      const facing = normal.clone().negate();
      const up = new THREE.Vector3(side * 0.25, 1, 0);
      targets.push({
        palm: h.point.clone().addScaledVector(normal, SKIN),
        fingers: up.addScaledVector(facing, -up.dot(facing)).normalize(),
        facing,
        pole: new THREE.Vector3(side * 0.8, -1, 0.2),
        curl: -0.03,
        contact: 1,
        press: 0,
        bend: 0,
        flat: 0,
        lift: [0, 0, 0, 0],
      });
      tris.push(nearTris(stone, h.point, 0.4));
    }
    const base = targets.map((t) => t.palm.clone());
    for (const pose of POSES) {
      for (const t of targets) Object.assign(t, { flat: pose.flat, press: pose.press, lift: pose.lift });
      // Algunos cuadros: el pulgar y la palma se acomodan de a poco, y el
      // cuerpo se adelanta lo justo para llegar (como en hands.ts).
      let lean = 0;
      for (let f = 0; f < 8; f++) {
        for (let i = 0; i < 2; i++) targets[i].palm.copy(base[i]);
        lean = Math.min(0.22, Math.max(-0.1, lean + rig.leanFor(targets, 0.95)));
        cam.position.set(0, 0, -lean);
        cam.updateMatrixWorld(true);
        rig.solve(targets, stone);
      }
      scene.updateMatrixWorld(true);
      const closest = [Infinity, Infinity];
      for (let k = 0; k < handVerts.length; k++) {
        const hv = handVerts[k];
        const i = hv.side < 0 ? 0 : 1;
        hv.mesh.getVertexPosition(hv.i, v);
        hv.mesh.localToWorld(v);
        if (v.distanceTo(base[i]) > 0.3) continue; // del antebrazo
        const out = targets[i].facing.clone().negate();
        const d = depth(v, out, tris[i], ray, hit);
        const where = `${pose.name}, mano ${i ? 'derecha' : 'izquierda'}, lugar ${n}`;
        if (d > worst.depth) Object.assign(worst, { depth: d, depthAt: where });
        // ¿Toca? La altura sobre la piedra de una muestra de la piel.
        if (d === 0 && k % 4 === 0) {
          ray.origin.copy(v);
          ray.direction.copy(out).negate();
          for (const t of tris[i]) {
            if (ray.intersectTriangle(t.a, t.b, t.c, false, hit)) closest[i] = Math.min(closest[i], hit.distanceTo(v));
          }
        }
      }
      for (let i = 0; i < 2; i++) {
        if (closest[i] > worst.gap) Object.assign(worst, { gap: closest[i], gapAt: `${pose.name}, mano ${i ? 'derecha' : 'izquierda'}, lugar ${n}` });
      }
    }
  }
  return worst;
}

function check(worst: Awaited<ReturnType<typeof tryPlaces>>) {
  assert.ok(worst.depth <= MAX_DEPTH, `la piel se mete ${(worst.depth * 1000).toFixed(1)} mm en la piedra (${worst.depthAt})`);
  assert.ok(worst.gap <= MAX_GAP, `una mano queda a ${(worst.gap * 1000).toFixed(1)} mm de la piedra (${worst.gapAt})`);
}

test('las manos apoyadas no se meten en la piedra', async () => {
  const rock = await loadRock();
  const center = new THREE.Vector3(0, -0.3, -1.1);
  const worst = await tryPlaces(
    rock,
    10,
    (_, rand) => {
      rock.position.copy(center);
      rock.quaternion.setFromEuler(new THREE.Euler(rand() * 6.3, rand() * 6.3, rand() * 6.3));
    },
    // Como en hands.ts: la normal de la física (redonda) mezclada con la de la cara.
    (h) => {
      const face = h.face!.normal.clone().transformDirection(rock.matrixWorld);
      return h.point.clone().sub(center).normalize().lerp(face, 0.5).normalize();
    },
  );
  check(worst);
});

test('ni sobre una cara plana', async () => {
  const box = new THREE.Mesh(new THREE.BoxGeometry(3, 3, 3, 60, 60, 60), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  const worst = await tryPlaces(
    box,
    4,
    (_, rand) => {
      box.position.set(0, -0.3, -2.0);
      box.quaternion.setFromEuler(new THREE.Euler((rand() - 0.5) * 0.8, (rand() - 0.5) * 0.8, 0));
    },
    (h) => h.face!.normal.clone().transformDirection(box.matrixWorld),
  );
  check(worst);
});
