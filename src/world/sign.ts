// El cartel HAPPY (provisorio): cinco letras de bloques blancos de ~6 m
// sobre andamios oxidados, con hileras de lamparitas. Nadie lo prende:
// reacciona a la llegada de la piedra. Se enciende entero un segundo, las
// letras PPY chisporrotean y se apagan, queda HA.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const FONT: Record<string, string[]> = {
  H: ['X.X', 'X.X', 'XXX', 'X.X', 'X.X'],
  A: ['.X.', 'X.X', 'XXX', 'X.X', 'X.X'],
  P: ['XX.', 'X.X', 'XX.', 'X..', 'X..'],
  Y: ['X.X', 'X.X', '.X.', '.X.', '.X.'],
};
const U = 1.25; // tamaño de cada celda (m): letras de 3,75 × 6,25 m

interface Letter {
  mat: THREE.MeshStandardMaterial;
  bulbs: THREE.MeshBasicMaterial;
  level: number; // 0..1, encendido actual
  target: number;
  flicker: number; // 0..1 chisporroteo
}

export class Sign {
  readonly group = new THREE.Group();
  private letters: Letter[] = [];
  private light: THREE.PointLight;
  private t = 0;
  private phase: 'off' | 'buzz' | 'full' | 'dying' | 'ha' = 'off';
  private phaseT = 0;
  /** Para el sonido: zumbido 0..1, y eventos de clic y chispa. */
  hum = 0;
  onClick: () => void = () => {};
  onSpark: () => void = () => {};

  constructor(x: number, y: number, z: number, facingYaw: number) {
    const rust = new THREE.MeshStandardMaterial({ color: 0x6a4a36, roughness: 0.9, metalness: 0.3 });
    const word = 'HAPPY';
    const spacing = 4 * U + 0.8;
    const total = spacing * word.length - 0.8;
    for (let li = 0; li < word.length; li++) {
      const rows = FONT[word[li]];
      const blocks: THREE.BufferGeometry[] = [];
      const bulbGeos: THREE.BufferGeometry[] = [];
      for (let r = 0; r < rows.length; r++)
        for (let c = 0; c < 3; c++) {
          if (rows[r][c] !== 'X') continue;
          const bx = -total / 2 + li * spacing + c * U + U / 2;
          const by = (rows.length - 1 - r) * U + U / 2 + 1.5;
          const g = new THREE.BoxGeometry(U * 0.98, U * 0.98, 0.35);
          g.translate(bx, by, 0);
          blocks.push(g);
          // Lamparitas al frente
          for (const [ox, oy] of [[-0.3, -0.3], [0.3, -0.3], [-0.3, 0.3], [0.3, 0.3]]) {
            const bg = new THREE.SphereGeometry(0.09, 6, 4);
            bg.translate(bx + ox * U, by + oy * U, 0.22);
            bulbGeos.push(bg);
          }
        }
      const mat = new THREE.MeshStandardMaterial({ color: 0xeeeae2, roughness: 0.7, emissive: 0xffc070, emissiveIntensity: 0 });
      const mesh = new THREE.Mesh(mergeGeometries(blocks), mat);
      mesh.castShadow = true;
      const bulbs = new THREE.MeshBasicMaterial({ color: 0x3a3428 });
      const bulbMesh = new THREE.Mesh(mergeGeometries(bulbGeos), bulbs);
      this.group.add(mesh, bulbMesh);
      this.letters.push({ mat, bulbs, level: 0, target: 0, flicker: 0 });
    }
    // Andamios detrás
    const scaffold: THREE.BufferGeometry[] = [];
    for (let i = 0; i <= word.length * 2; i++) {
      const px = -total / 2 + (i * total) / (word.length * 2);
      const pole = new THREE.BoxGeometry(0.12, 8.5, 0.12);
      pole.translate(px, 4.25, -1.2);
      scaffold.push(pole);
      const brace = new THREE.BoxGeometry(0.08, 0.08, 1.2);
      brace.translate(px, 6, -0.6);
      scaffold.push(brace);
    }
    for (const hy of [1.2, 4.5, 7.8]) {
      const bar = new THREE.BoxGeometry(total, 0.1, 0.1);
      bar.translate(0, hy, -1.2);
      scaffold.push(bar);
    }
    const sc = new THREE.Mesh(mergeGeometries(scaffold), rust);
    sc.castShadow = true;
    this.group.add(sc);
    // Tablero eléctrico al pie
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.8, 1.2, 0.4), new THREE.MeshStandardMaterial({ color: 0x8a8f86, roughness: 0.6, metalness: 0.4 }));
    box.position.set(total / 2 + 1.5, 0.6, -0.4);
    this.group.add(box);

    this.light = new THREE.PointLight(0xffb060, 0, 40, 1.6);
    this.light.position.set(0, 5, 6);
    this.group.add(this.light);

    this.group.position.set(x, y, z);
    this.group.rotation.y = facingYaw;
  }

  /** Empieza la secuencia (al llegar la piedra). */
  ignite(): void {
    if (this.phase !== 'off') return;
    this.phase = 'buzz';
    this.phaseT = 0;
  }

  get done(): boolean {
    return this.phase === 'ha' && this.phaseT > 1;
  }

  update(dt: number): void {
    this.t += dt;
    this.phaseT += dt;
    const L = this.letters;
    switch (this.phase) {
      case 'off':
        L.forEach((l) => (l.target = 0));
        this.hum = 0;
        break;
      case 'buzz':
        // Zumbido creciente, relés que hacen clic, algún parpadeo.
        this.hum = Math.min(1, this.phaseT / 1.6);
        L.forEach((l) => (l.target = Math.random() < 0.08 ? 0.4 : 0));
        if (Math.random() < dt * 3) this.onClick();
        if (this.phaseT > 1.8) {
          this.phase = 'full';
          this.phaseT = 0;
          this.onClick();
        }
        break;
      case 'full':
        L.forEach((l) => (l.target = 1));
        this.hum = 1;
        if (this.phaseT > 1) {
          this.phase = 'dying';
          this.phaseT = 0;
        }
        break;
      case 'dying':
        // PPY chisporrotea y se apaga.
        for (let i = 2; i < 5; i++) {
          const l = L[i];
          const alive = this.phaseT < 0.4 + i * 0.25;
          l.target = alive ? (Math.random() < 0.5 ? 1 : 0.1) : 0;
          if (alive && Math.random() < dt * 8) this.onSpark();
        }
        L[0].target = L[1].target = 1;
        if (this.phaseT > 2) {
          this.phase = 'ha';
          this.phaseT = 0;
        }
        break;
      case 'ha':
        // HA queda encendido, parpadeando apenas.
        L[0].target = L[1].target = 0.92 + (Math.random() < 0.03 ? -0.4 : 0);
        for (let i = 2; i < 5; i++) L[i].target = 0;
        this.hum = 0.7;
        break;
    }
    let lit = 0;
    for (const l of L) {
      l.level += (l.target - l.level) * Math.min(1, dt * 25);
      l.mat.emissiveIntensity = l.level * 1.6;
      l.bulbs.color.setRGB(0.23 + l.level * 1.8, 0.2 + l.level * 1.4, 0.16 + l.level * 0.7);
      lit += l.level;
    }
    this.light.intensity = lit * 35;
  }
}
