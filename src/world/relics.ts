// Las piedras de los que subieron antes: en la cima y alrededor (mountain.ts
// las ubica como obstáculos 'relic'). Son la misma piedra escaneada, pero
// cada una deformada a su manera: otras proporciones, bultos y caras
// hundidas donde la nuestra no los tiene, otro tono, más o menos enterrada.
// Que se note que son otras.

import * as THREE from 'three';
import { onRockModel } from './scene.ts';
import { heightAt, terrain } from './terrain.ts';

/** Cuántas formas distintas (cada una con muchas piedras, giradas y escaladas). */
const SHAPES = 7;
/** Radio medio de la piedra del jugador (m): las variantes se escalan a partir de él. */
const BASE_RADIUS = 0.81;

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Otra piedra a partir de la escaneada: proporciones distintas y una
 * deformación suave (suma de ondas en 3D, así los vértices duplicados en las
 * costuras se mueven igual y no se abre nada). Las normales siguen a la
 * deformación.
 */
export function rockVariant(base: THREE.BufferGeometry, seed: number, amount = 1): THREE.BufferGeometry {
  const r = rng(seed);
  const g = base.clone();
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const nor = g.getAttribute('normal') as THREE.BufferAttribute | undefined;
  const waves = Array.from({ length: 5 }, (_, i) => {
    const d = new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize();
    const f = 1.6 + r() * 2.6 + i * 0.6;
    return { d, f, ph: r() * Math.PI * 2, a: (0.05 + r() * 0.05) * amount * (i < 2 ? 1.4 : 0.8) };
  });
  // Una cara chata (cortada) en algunas: como si se hubiera partido.
  const cut = r() < 0.6 ? { n: new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize(), at: 0.45 + r() * 0.15 } : null;
  const p = new THREE.Vector3(), n = new THREE.Vector3(), grad = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    const len = p.length() || 1;
    n.copy(p).divideScalar(len); // hacia afuera (la piedra es casi convexa)
    let d = 0;
    grad.set(0, 0, 0);
    for (const w of waves) {
      const x = w.d.dot(p) * w.f + w.ph;
      d += Math.sin(x) * w.a;
      grad.addScaledVector(w.d, Math.cos(x) * w.a * w.f);
    }
    p.addScaledVector(n, d);
    if (cut) {
      const over = p.dot(cut.n) - cut.at;
      if (over > 0) p.addScaledVector(cut.n, -over * 0.85);
    }
    pos.setXYZ(i, p.x, p.y, p.z);
    if (nor) {
      const nn = n.fromBufferAttribute(nor, i);
      // n' ≈ n − (∇d − (∇d·n) n): inclina la normal según la pendiente del bulto.
      grad.addScaledVector(nn, -grad.dot(nn));
      nn.sub(grad).normalize();
      if (cut && p.dot(cut.n) - cut.at > -0.02) nn.lerp(cut.n, 0.5).normalize();
      nor.setXYZ(i, nn.x, nn.y, nn.z);
    }
  }
  // Proporciones: más larga, más chata, más redonda.
  g.scale(0.82 + r() * 0.36, 0.78 + r() * 0.34, 0.85 + r() * 0.3);
  pos.needsUpdate = true;
  if (nor) nor.needsUpdate = true;
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

/** Las piedras de la cima, dibujadas por forma (una InstancedMesh cada una). */
export class Relics {
  readonly group = new THREE.Group();

  constructor() {
    const list = terrain().obstacles.filter((o) => o.kind === 'relic');
    if (!list.length) return;
    onRockModel(({ geometry, material }) => {
      const shapes = Array.from({ length: SHAPES }, (_, i) => rockVariant(geometry, 9100 + i * 131));
      // Más gastadas que la nuestra: un poco más claras y polvorientas.
      const mat = material.clone();
      const byShape: (typeof list)[] = shapes.map(() => []);
      for (const o of list) byShape[(o.variant ?? 0) % SHAPES].push(o);
      const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s3 = new THREE.Vector3(), v3 = new THREE.Vector3();
      const col = new THREE.Color();
      shapes.forEach((geo, si) => {
        const items = byShape[si];
        if (!items.length) return;
        const mesh = new THREE.InstancedMesh(geo, mat, items.length);
        mesh.castShadow = mesh.receiveShadow = true;
        const pts = geo.getAttribute('position') as THREE.BufferAttribute;
        items.forEach((o, k) => {
          const r = rng((o.variant ?? 0) * 7 + 3);
          const s = o.size / BASE_RADIUS;
          // Apoyada de cualquier lado, y a veces medio enterrada o ladeada.
          e.set(r() * Math.PI * 2, o.yaw ?? 0, r() * Math.PI * 2, 'YXZ');
          q.setFromEuler(e);
          s3.set(s * (0.92 + r() * 0.16), s * (0.92 + r() * 0.16), s * (0.92 + r() * 0.16));
          // Lo más bajo de la piedra girada, para apoyarla en el suelo.
          m4.compose(v3.set(0, 0, 0), q, s3);
          let low = Infinity;
          for (let i = 0; i < pts.count; i += 7) low = Math.min(low, v3.fromBufferAttribute(pts, i).applyMatrix4(m4).y);
          const sink = (0.06 + r() * r() * 0.3) * o.size;
          m4.compose(v3.set(o.x, heightAt(o.x, o.z) - low - sink, o.z), q, s3);
          mesh.setMatrixAt(k, m4);
          const g = 0.88 + r() * 0.3;
          col.setRGB(g * (0.97 + r() * 0.06), g, g * (0.92 + r() * 0.08));
          mesh.setColorAt(k, col);
        });
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        mesh.computeBoundingSphere();
        this.group.add(mesh);
      });
    });
  }
}
