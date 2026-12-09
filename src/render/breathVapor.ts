// El vaho: en el frío, al exhalar sale delante de la cara una nube tenue que
// se abre, la lleva el viento y se deshace en un segundo. Pocas
// figuras planas (siempre de frente) con una textura de nube blanda.

import * as THREE from 'three';
import { P } from '../config.ts';

interface Wisp {
  sprite: THREE.Sprite;
  mat: THREE.SpriteMaterial;
  vel: THREE.Vector3;
  age: number;
  life: number;
  size0: number;
  size1: number;
  alpha: number;
}

const N = 28;

function cloudTexture(): THREE.Texture {
  const S = 128;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  // Muchas manchas chicas, más juntas al centro: un borde deshilachado, con
  // claros adentro; no un disco.
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 70; i++) {
    const a = rnd() * Math.PI * 2;
    const r = S * 0.3 * Math.pow(rnd(), 0.8);
    const x = S / 2 + Math.cos(a) * r * 1.15, y = S / 2 + Math.sin(a) * r * 0.85;
    const rad = S * (0.05 + 0.1 * rnd()) * (1 - (0.6 * r) / (S * 0.3));
    const gr = g.createRadialGradient(x, y, 0, x, y, rad);
    gr.addColorStop(0, `rgba(255,255,255,${0.12 + 0.12 * rnd()})`);
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, S, S);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const _f = new THREE.Vector3();
const _p = new THREE.Vector3();

export class BreathVapor {
  readonly group = new THREE.Group();
  private wisps: Wisp[] = [];
  private next = 0;
  private emit = 0;
  private clock = 0;

  constructor() {
    const tex = cloudTexture();
    for (let i = 0; i < N; i++) {
      const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 0, fog: false, depthTest: false });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      sprite.renderOrder = 2;
      this.group.add(sprite);
      this.wisps.push({ sprite, mat, vel: new THREE.Vector3(), age: 1, life: 1, size0: 0.1, size1: 0.5, alpha: 0 });
    }
  }

  /**
   * `cold`: 0..1 (con la nieve). `exhale`: cuánto aire suelta ahora (0..1,
   * del audio; < 0 sin audio). `effort`: agitado, más vaho. `wind`: m/s en x, z.
   * `tint`: el color del aire del lugar (para que no brille de noche).
   */
  update(cam: THREE.Camera, dt: number, cold: number, exhale: number, effort: number, windX: number, windZ: number, tint: THREE.Color): void {
    this.clock += dt;
    // Sin audio, un ritmo propio.
    const out = exhale >= 0 ? exhale : Math.max(0, Math.sin(this.clock * Math.PI * 2 * (0.25 + 0.4 * effort)));
    if (cold > 0.01 && out > 0.05) {
      this.emit -= dt;
      if (this.emit <= 0) {
        this.emit = 0.04;
        this.spawn(cam, cold * out * (0.7 + 0.5 * effort));
      }
    }
    for (const w of this.wisps) {
      if (!w.sprite.visible) continue;
      // Al dejar de soltar aire se deshace antes: entre una y otra, el aire limpio.
      w.age += dt * (out > 0.05 ? 1 : 1.6);
      const u = w.age / w.life;
      if (u >= 1) {
        w.sprite.visible = false;
        continue;
      }
      w.vel.multiplyScalar(Math.exp(-dt * 1.8));
      w.vel.y += dt * 0.06; // tibio: sube apenas
      w.sprite.position.addScaledVector(w.vel, dt);
      w.sprite.position.x += windX * 0.12 * dt;
      w.sprite.position.z += windZ * 0.12 * dt;
      const sz = w.size0 + (w.size1 - w.size0) * Math.sqrt(u);
      w.sprite.scale.set(sz, sz, 1);
      w.mat.opacity = w.alpha * Math.min(1, u * 6) * (1 - u) * (1 - u);
      w.mat.color.copy(tint);
      w.mat.rotation += dt * 0.3;
    }
  }

  private spawn(cam: THREE.Camera, k: number): void {
    const w = this.wisps[this.next];
    this.next = (this.next + 1) % N;
    cam.getWorldDirection(_f);
    // De la boca: un poco abajo y adelante de los ojos.
    _p.set((Math.random() - 0.5) * 0.04, -0.1 + (Math.random() - 0.5) * 0.02, -0.16).applyMatrix4(cam.matrixWorld);
    w.sprite.position.copy(_p);
    w.vel.copy(_f).multiplyScalar(0.3 + Math.random() * 0.15);
    w.vel.y -= 0.05;
    w.vel.x += (Math.random() - 0.5) * 0.12;
    w.vel.y += (Math.random() - 0.5) * 0.06;
    w.vel.z += (Math.random() - 0.5) * 0.12;
    w.age = 0;
    w.life = 1 + Math.random() * 0.5;
    w.size0 = 0.05;
    w.size1 = 0.2 + Math.random() * 0.25;
    w.alpha = Math.min(0.8, 0.55 * k * P.breathVapor);
    w.mat.rotation = Math.random() * Math.PI * 2;
    w.sprite.visible = true;
  }
}
