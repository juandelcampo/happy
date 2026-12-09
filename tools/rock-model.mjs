// Prepara la piedra a partir del modelo: centra y escala la malla de
// public/models/rock.glb y genera src/world/rockModel.ts con la escala, los
// semiejes y el casco convexo para la física (que también corre en Node, sin
// cargar el GLB). Correr de nuevo si se cambia el modelo o el tamaño.
// Uso: node tools/rock-model.mjs [semieje-medio-en-m] [emparejar 0..1]
// "emparejar" acerca los tres semiejes entre sí (0: forma original, 1: los
// tres iguales). Una piedra muy ovalada no rueda: se arrastra.

import fs from 'node:fs';
import * as THREE from 'three';

const SRC = 'public/models/rock.glb';
const OUT = 'src/world/rockModel.ts';
const MEAN_RADIUS = Number(process.argv[2] ?? 0.81); // la piedra procedural medía ~1,6 m
const EVEN = Number(process.argv[3] ?? 0.65);

const b = fs.readFileSync(SRC);
const jsonLen = b.readUInt32LE(12);
const j = JSON.parse(b.subarray(20, 20 + jsonLen).toString());
const bin = 20 + jsonLen + 8;

function accessor(i) {
  const a = j.accessors[i];
  const bv = j.bufferViews[a.bufferView];
  const n = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type];
  const stride = bv.byteStride || n * 4;
  const off = bin + (bv.byteOffset || 0) + (a.byteOffset || 0);
  const out = [];
  for (let k = 0; k < a.count; k++) {
    const v = [];
    for (let c = 0; c < n; c++) v.push(b.readFloatLE(off + k * stride + c * 4));
    out.push(v);
  }
  return out;
}

// Jerarquía de nodos para llevar los vértices al espacio de la escena.
const objs = j.nodes.map((n) => {
  const o = new THREE.Object3D();
  if (n.matrix) new THREE.Matrix4().fromArray(n.matrix).decompose(o.position, o.quaternion, o.scale);
  if (n.translation) o.position.fromArray(n.translation);
  if (n.rotation) o.quaternion.fromArray(n.rotation);
  if (n.scale) o.scale.fromArray(n.scale);
  o.userData.mesh = n.mesh;
  return o;
});
j.nodes.forEach((n, i) => (n.children || []).forEach((c) => objs[i].add(objs[c])));
for (const r of j.scenes[j.scene || 0].nodes) objs[r].updateMatrixWorld(true);

const pts = [];
for (const o of objs) {
  if (o.userData.mesh == null) continue;
  for (const p of j.meshes[o.userData.mesh].primitives) {
    for (const v of accessor(p.attributes.POSITION)) pts.push(new THREE.Vector3(...v).applyMatrix4(o.matrixWorld));
  }
}

// Centro: el de la caja; escala: semieje medio pedido.
const box = new THREE.Box3().setFromPoints(pts);
const center = box.getCenter(new THREE.Vector3());
const half = box.getSize(new THREE.Vector3()).multiplyScalar(0.5);
const mean = (half.x + half.y + half.z) / 3;
// Escala por eje: lleva cada semieje hacia el medio según EVEN.
const scale = new THREE.Vector3(
  (MEAN_RADIUS / mean) * Math.pow(mean / half.x, EVEN),
  (MEAN_RADIUS / mean) * Math.pow(mean / half.y, EVEN),
  (MEAN_RADIUS / mean) * Math.pow(mean / half.z, EVEN),
);
for (const p of pts) p.sub(center).multiply(scale);

// Casco: el vértice más lejano en cada una de muchas direcciones (puntos de
// apoyo). Conserva las caras planas y deja pocos puntos.
const dirs = new THREE.IcosahedronGeometry(1, 3).getAttribute('position');
const chosen = new Set();
const d = new THREE.Vector3();
for (let i = 0; i < dirs.count; i++) {
  d.fromBufferAttribute(dirs, i);
  let best = 0, bestDot = -Infinity;
  for (let k = 0; k < pts.length; k++) {
    const t = pts[k].dot(d);
    if (t > bestDot) { bestDot = t; best = k; }
  }
  chosen.add(best);
}
const hull = [...chosen].map((k) => pts[k]);
const axes = half.clone().multiply(scale);

const r = (x) => +x.toFixed(4);
const src = `// Generado por tools/rock-model.mjs desde ${SRC}. No editar a mano.
// Modelo: "${j.asset?.extras?.title ?? '?'}" de ${j.asset?.extras?.author ?? '?'}, ${j.asset?.extras?.license ?? 'licencia desconocida'}.

/** Transformación de la malla del GLB (en el espacio de su escena) a la piedra. */
export const ROCK_MODEL = {
  center: [${r(center.x)}, ${r(center.y)}, ${r(center.z)}] as const,
  scale: [${scale.x.toPrecision(6)}, ${scale.y.toPrecision(6)}, ${scale.z.toPrecision(6)}] as const,
};

/** Semiejes de la caja de la piedra (m). */
export const ROCK_MODEL_AXES = { x: ${r(axes.x)}, y: ${r(axes.y)}, z: ${r(axes.z)} };

/** Puntos del casco convexo para la física (${hull.length}). */
export const ROCK_MODEL_HULL = new Float32Array([
${hull.map((p) => `  ${r(p.x)}, ${r(p.y)}, ${r(p.z)},`).join('\n')}
]);
`;
fs.writeFileSync(OUT, src);
console.log(`${OUT}: ${pts.length} vértices → casco de ${hull.length} puntos; semiejes ${r(axes.x)} × ${r(axes.y)} × ${r(axes.z)} m (emparejar ${EVEN})`);
