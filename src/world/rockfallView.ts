// Cómo se ven los desprendimientos (la lógica está en rockfall.ts): las
// piedras (roca partida escaneada, la misma de las lajas, teñida con el
// color de la pared de la que salen) y el polvo que levantan.

import * as THREE from 'three';
import { Puffs } from '../render/puffs.ts';
import type { Rockfall } from './rockfall.ts';
import { craggyGeometry, slabModel } from './scene.ts';
import { groundSlope, terrain } from './terrain.ts';

// Mientras carga la roca escaneada (o si falla), una forma procedural.
const GEOS = [3, 7, 11, 17].map((seed) => craggyGeometry(1, seed, false));
let slab: { geometry: THREE.BufferGeometry; material: THREE.MeshStandardMaterial } | null = null;
// La laja se baja con la primera roca que cae (donde no hay desprendimientos, nunca).
let slabAsked = false;
const askSlab = () => {
  if (slabAsked) return;
  slabAsked = true;
  slabModel()
    .then((m) => (slab = m as typeof slab))
    .catch(() => {});
};

export class RockfallView {
  readonly group = new THREE.Group();
  private meshes = new Map<number, THREE.Mesh>();
  private dust = new Puffs(260, false);
  private color: [number, number, number] = [0, 0, 0];

  constructor() {
    this.group.add(this.dust.points);
  }

  /** Por cuadro, después de rockfall.update. */
  sync(rf: Rockfall, dt: number, cam: THREE.PerspectiveCamera, viewHeight: number, light: THREE.Color): void {
    const seen = new Set<number>();
    if (rf.rocks.length) askSlab();
    for (const r of rf.rocks) {
      if (r.delay > 0) continue;
      seen.add(r.id);
      let m = this.meshes.get(r.id);
      // Si la roca escaneada llegó después, se rehace.
      if (m && slab && m.geometry !== slab.geometry) {
        this.group.remove(m);
        (m.material as THREE.Material).dispose();
        this.meshes.delete(r.id);
        m = undefined;
      }
      if (!m) {
        // Del color de la pared de donde se soltó, apenas más claro (cara recién partida).
        const s = r.site;
        const sx = s.x + s.ix * s.src, sz = s.z + s.iz * s.src;
        terrain().colorAt(sx, sz, groundSlope(sx, sz).deg, this.color);
        const c = new THREE.Color().setRGB(this.color[0], this.color[1], this.color[2], THREE.LinearSRGBColorSpace).multiplyScalar(1.12);
        const h = (k: number) => (Math.sin(r.id * 91.7 + k * 13.1) * 43758.5) % 1;
        if (slab) {
          const mat = slab.material.clone();
          // El gris de la roca, hacia el color de la pared (con su mismo brillo).
          const lum = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b || 1;
          mat.color.setRGB(c.r / lum, c.g / lum, c.b / lum, THREE.LinearSRGBColorSpace).multiplyScalar(0.95);
          m = new THREE.Mesh(slab.geometry, mat);
          // Cada una con otras proporciones y girada: no se repiten. De alto,
          // lo que la simulación apoya (0,85 del radio): ni flota ni se hunde.
          m.scale.set(r.r * (0.95 + 0.25 * Math.abs(h(1))), r.r * 0.85, r.r * (0.8 + 0.25 * Math.abs(h(3))));
          m.userData.turn = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, h(5) * Math.PI, 0));
        } else {
          const mat = new THREE.MeshStandardMaterial({ color: c, roughness: 0.95, flatShading: true });
          m = new THREE.Mesh(GEOS[r.id % GEOS.length], mat);
          // Un poco achatada y despareja, dentro de su bola.
          m.scale.set(r.r * 0.98, r.r * (0.78 + 0.15 * ((r.id * 0.37) % 1)), r.r * 0.92);
        }
        m.castShadow = r.r > 0.2;
        m.receiveShadow = true;
        this.group.add(m);
        this.meshes.set(r.id, m);
      }
      m.position.set(r.x, r.y, r.z);
      m.quaternion.set(r.q[0], r.q[1], r.q[2], r.q[3]);
      if (m.userData.turn) m.quaternion.multiply(m.userData.turn as THREE.Quaternion);
    }
    for (const [id, m] of this.meshes) {
      if (seen.has(id)) continue;
      this.group.remove(m);
      (m.material as THREE.Material).dispose();
      this.meshes.delete(id);
    }

    // Polvo: un hilo que baja por la pared al avisar; nubes al golpear.
    for (const d of rf.dust) {
      if (d.stream) {
        for (let i = 0; i < 2; i++)
          this.dust.add({
            x: d.x + (Math.random() - 0.5) * 0.6, y: d.y - Math.random() * 1.5, z: d.z + (Math.random() - 0.5) * 0.6,
            vy: -0.6 - Math.random() * 0.8, life: 3 + Math.random(), size0: 0.6, size1: 2.4 + 1.5 * d.amount,
            alpha: 0.55 * d.amount, drag: 0.8, swirl: 0.6, r: 0.95, g: 0.88, b: 0.76,
          });
      } else {
        const n = 3 + Math.round(d.amount * 7);
        for (let i = 0; i < n; i++) {
          const a = Math.random() * Math.PI * 2, v = 0.6 + Math.random() * 1.6 * d.amount;
          this.dust.add({
            x: d.x, y: d.y + 0.2, z: d.z, vx: Math.cos(a) * v, vy: 0.3 + Math.random() * 0.9, vz: Math.sin(a) * v,
            life: 3 + Math.random() * 2.5, size0: 0.5 + d.amount, size1: 2.5 + 3 * d.amount,
            alpha: 0.5 * (0.4 + 0.6 * d.amount), drag: 1.2, swirl: 0.8, r: 0.93, g: 0.86, b: 0.74,
          });
        }
      }
    }
    this.dust.setLight(light);
    this.dust.update(dt, cam, viewHeight, { x: 0, z: 0 });
  }

  clear(): void {
    for (const m of this.meshes.values()) {
      this.group.remove(m);
      (m.material as THREE.Material).dispose();
    }
    this.meshes.clear();
    this.dust.clear();
  }
}
