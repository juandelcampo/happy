// Cómo se ven los desprendimientos (la lógica está en rockfall.ts): las
// piedras, del color de la pared de la que salen, y el polvo que levantan.

import * as THREE from 'three';
import { Puffs } from '../render/puffs.ts';
import type { Rockfall } from './rockfall.ts';
import { craggyGeometry } from './scene.ts';
import { groundSlope, terrain } from './terrain.ts';

const GEOS = [3, 7, 11, 17].map((seed) => craggyGeometry(1, seed, false));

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
    for (const r of rf.rocks) {
      if (r.delay > 0) continue;
      seen.add(r.id);
      let m = this.meshes.get(r.id);
      if (!m) {
        // Del color de la pared de donde se soltó, apenas más claro (cara recién partida).
        const s = r.site;
        const sx = s.x + s.ix * s.src, sz = s.z + s.iz * s.src;
        terrain().colorAt(sx, sz, groundSlope(sx, sz).deg, this.color);
        const c = new THREE.Color().setRGB(this.color[0], this.color[1], this.color[2], THREE.LinearSRGBColorSpace).multiplyScalar(1.12);
        const mat = new THREE.MeshStandardMaterial({ color: c, roughness: 0.95, flatShading: true });
        m = new THREE.Mesh(GEOS[r.id % GEOS.length], mat);
        // Un poco achatada y despareja, dentro de su bola.
        m.scale.set(r.r * 0.98, r.r * (0.78 + 0.15 * ((r.id * 0.37) % 1)), r.r * 0.92);
        m.castShadow = r.r > 0.2;
        m.receiveShadow = true;
        this.group.add(m);
        this.meshes.set(r.id, m);
      }
      m.position.set(r.x, r.y, r.z);
      m.quaternion.set(r.q[0], r.q[1], r.q[2], r.q[3]);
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
            alpha: 0.55 * d.amount, drag: 0.8, r: 0.95, g: 0.88, b: 0.76,
          });
      } else {
        const n = 3 + Math.round(d.amount * 7);
        for (let i = 0; i < n; i++) {
          const a = Math.random() * Math.PI * 2, v = 0.6 + Math.random() * 1.6 * d.amount;
          this.dust.add({
            x: d.x, y: d.y + 0.2, z: d.z, vx: Math.cos(a) * v, vy: 0.3 + Math.random() * 0.9, vz: Math.sin(a) * v,
            life: 3 + Math.random() * 2.5, size0: 0.5 + d.amount, size1: 2.5 + 3 * d.amount,
            alpha: 0.5 * (0.4 + 0.6 * d.amount), drag: 1.2, r: 0.93, g: 0.86, b: 0.74,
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
