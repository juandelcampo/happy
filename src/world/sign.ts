// El cartel HAPPY, a la manera del de Hollywood: cinco letras sueltas de
// chapa blanca, de 7 m, paradas sobre caños en el cerro, cada una algo
// torcida. Nadie lo prende: reacciona a la llegada de la piedra. Se enciende
// entero un segundo, PPY chisporrotea y se muere, queda HA. Lo que se murió
// casi no se ve; lo encendido brilla cálido, iluminado desde abajo.

import * as THREE from 'three';

// La risa del HA: a los LAUGH_FROM s de quedar solo, golpes de LAUGH_BEAT s;
// cada número es la parte del golpe que pasa apagado (ja-ja-ja-ja… ja-ja).
const LAUGH_FROM = 0.8;
const LAUGH_BEAT = 0.26;
const LAUGH = [0.45, 0.45, 0.45, 0.45, 0, 0, 0.4, 0.5];

type Pt = [number, number];

/** Contornos de las letras en una grilla de 10 × 14 (y huecos). */
function letterShape(ch: string): THREE.Shape {
  const poly = (pts: Pt[]) => {
    const s = new THREE.Shape();
    s.moveTo(pts[0][0], pts[0][1]);
    for (const [x, y] of pts.slice(1)) s.lineTo(x, y);
    s.closePath();
    return s;
  };
  const hole = (pts: Pt[]) => {
    const h = new THREE.Path();
    h.moveTo(pts[0][0], pts[0][1]);
    for (const [x, y] of pts.slice(1)) h.lineTo(x, y);
    h.closePath();
    return h;
  };
  switch (ch) {
    case 'H':
      return poly([[0, 0], [2.8, 0], [2.8, 5.6], [7.2, 5.6], [7.2, 0], [10, 0], [10, 14], [7.2, 14], [7.2, 8.4], [2.8, 8.4], [2.8, 14], [0, 14]]);
    case 'A': {
      const s = poly([[0, 0], [2.7, 0], [3.3, 2.6], [6.7, 2.6], [7.3, 0], [10, 0], [6.5, 14], [3.5, 14]]);
      s.holes.push(hole([[3.9, 4.6], [6.1, 4.6], [5, 9.4]]));
      return s;
    }
    case 'P': {
      const s = new THREE.Shape();
      s.moveTo(0, 0);
      s.lineTo(2.8, 0);
      s.lineTo(2.8, 5);
      s.lineTo(5.6, 5);
      s.absarc(5.6, 9.5, 4.5, -Math.PI / 2, Math.PI / 2, false);
      s.lineTo(0, 14);
      s.closePath();
      const h = new THREE.Path();
      h.moveTo(2.8, 7.6);
      h.lineTo(5.4, 7.6);
      h.absarc(5.4, 9.5, 1.9, -Math.PI / 2, Math.PI / 2, false);
      h.lineTo(2.8, 11.4);
      h.closePath();
      s.holes.push(h);
      return s;
    }
    default: // Y
      return poly([[0, 14], [3, 14], [5, 9.2], [7, 14], [10, 14], [6.4, 6.6], [6.4, 0], [3.6, 0], [3.6, 6.6]]);
  }
}

const SCALE = 0.5; // grilla → m: letras de 5 × 7 m
const GAP = 1.6; // entre letras (m)

interface Letter {
  mat: THREE.MeshStandardMaterial;
  level: number; // 0..1, encendido actual
  target: number;
  presence: number; // 1 se ve; ~0 muerta (casi no se ve)
  presenceTarget: number;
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
  private dipped = false;
  onClick: () => void = () => {};
  onSpark: () => void = () => {};

  /** `groundAt`: altura del terreno (mundo), para que los caños lleguen al suelo. */
  constructor(x: number, y: number, z: number, facingYaw: number, groundAt: (x: number, z: number) => number) {
    this.group.position.set(x, y, z);
    this.group.rotation.y = facingYaw;
    const c = Math.cos(facingYaw), sn = Math.sin(facingYaw);
    // De local (del cartel) a la altura del suelo ahí, en local.
    const groundLocal = (lx: number, lz: number) => groundAt(x + lx * c + lz * sn, z - lx * sn + lz * c) - y;

    const rust = new THREE.MeshStandardMaterial({ color: 0x5e4636, roughness: 0.85, metalness: 0.35 });
    const word = 'HAPPY';
    const w = 10 * SCALE;
    const total = word.length * w + (word.length - 1) * GAP;
    const poles: THREE.Mesh[] = [];
    const pole = (ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number) => {
      const a = new THREE.Vector3(ax, ay, az), b = new THREE.Vector3(bx, by, bz);
      const len = a.distanceTo(b);
      const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 6), rust);
      m.position.copy(a).add(b).multiplyScalar(0.5);
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.sub(a).normalize());
      m.castShadow = true;
      poles.push(m);
    };

    for (let li = 0; li < word.length; li++) {
      const geo = new THREE.ExtrudeGeometry(letterShape(word[li]), { depth: 0.5, bevelEnabled: false });
      geo.scale(SCALE, SCALE, 1);
      geo.translate(-w / 2, 0, -0.25);
      const mat = new THREE.MeshStandardMaterial({ color: 0xf2efe8, roughness: 0.75, emissive: 0xffc27a, emissiveIntensity: 0 });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      // Cada letra se asentó distinto: un poco torcida, inclinada hacia atrás.
      const cx = -total / 2 + li * (w + GAP) + w / 2;
      const base = Math.max(groundLocal(cx - w / 2, 0), groundLocal(cx + w / 2, 0), groundLocal(cx, 0)) + 1.2;
      const jitter = Math.sin(li * 12.9898) * 0.5;
      mesh.position.set(cx, base + jitter * 0.4, 0);
      mesh.rotation.set(-0.07 + jitter * 0.03, jitter * 0.05, jitter * 0.035);
      this.group.add(mesh);
      this.letters.push({ mat, level: 0, target: 0, presence: 1, presenceTarget: 1 });
      // Caños detrás de la letra, hasta el suelo, con riostras.
      for (const fx of [-0.35, 0.35]) {
        const px = cx + fx * w;
        const top = base + 7 * 0.92;
        const gb = groundLocal(px, -1.2);
        pole(px, gb - 0.3, -1.2, px, top, -0.6, 0.07);
        pole(px, gb - 0.3, -2.6, px, base + 3.5, -0.9, 0.05); // riostra
      }
    }
    for (const p of poles) this.group.add(p);

    // Tablero eléctrico: apoyado en el suelo, con su poste y el cable al cartel.
    const bx = total / 2 + 2.2, bz = -1.5;
    const by = groundLocal(bx, bz);
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.8, 1.2, 0.45), new THREE.MeshStandardMaterial({ color: 0x8a8f86, roughness: 0.6, metalness: 0.4 }));
    box.position.set(bx, by + 0.6, bz);
    box.castShadow = true;
    this.group.add(box);
    pole(bx + 0.6, by - 0.2, bz, bx + 0.6, by + 3.2, bz, 0.06);
    const cable = new THREE.Mesh(
      new THREE.TubeGeometry(
        new THREE.QuadraticBezierCurve3(
          new THREE.Vector3(bx + 0.6, by + 3.1, bz),
          new THREE.Vector3(bx - 1.5, by + 1.5, bz + 0.3),
          new THREE.Vector3(total / 2 - 0.5, groundLocal(total / 2 - 0.5, -1.2) + 2.5, -1.2),
        ),
        16,
        0.025,
        4,
      ),
      new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.8 }),
    );
    this.group.add(cable);

    // Luz cálida desde abajo, al frente.
    this.light = new THREE.PointLight(0xffb468, 0, 45, 1.5);
    this.light.position.set(0, 2.5, 7);
    this.group.add(this.light);
  }

  /** Empieza la secuencia (al llegar la piedra). */
  ignite(): void {
    if (this.phase !== 'off') return;
    this.phase = 'buzz';
    this.phaseT = 0;
  }

  /** Terminó de reírse: la piedra ya se puede ir. */
  get done(): boolean {
    return this.phase === 'ha' && this.phaseT > LAUGH_FROM + LAUGH.length * LAUGH_BEAT + 0.4;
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
        // PPY chisporrotea y se muere: deja de verse.
        for (let i = 2; i < 5; i++) {
          const l = L[i];
          const alive = this.phaseT < 0.4 + i * 0.25;
          l.target = alive ? (Math.random() < 0.5 ? 1 : 0.1) : 0;
          if (!alive) l.presenceTarget = 0.06;
          if (alive && Math.random() < dt * 8) this.onSpark();
        }
        L[0].target = L[1].target = 1;
        if (this.phaseT > 2) {
          this.phase = 'ha';
          this.phaseT = 0;
        }
        break;
      case 'ha': {
        // HA queda encendido, parpadeando apenas; PPY, una sombra. Al rato
        // se ríe: se apaga y prende al ritmo de una carcajada, con el clic
        // del relé en cada golpe.
        const beat = (this.phaseT - LAUGH_FROM) / LAUGH_BEAT;
        const bi = Math.floor(beat);
        const off = beat >= 0 && bi < LAUGH.length && beat - bi < LAUGH[bi];
        if (off && !this.dipped) this.onClick();
        this.dipped = off;
        L[0].target = L[1].target = off ? 0.04 : 0.92 + (Math.random() < 0.03 ? -0.4 : 0);
        for (let i = 2; i < 5; i++) {
          L[i].target = 0;
          L[i].presenceTarget = 0.06;
        }
        this.hum = off ? 0.25 : 0.7;
        break;
      }
    }
    let lit = 0;
    for (const l of L) {
      l.level += (l.target - l.level) * Math.min(1, dt * 25);
      l.presence += (l.presenceTarget - l.presence) * Math.min(1, dt * 1.2);
      // Apagada, la chapa es una silueta tenue; muerta, casi no se ve.
      const v = (0.25 + 0.75 * l.level) * l.presence;
      l.mat.color.setRGB(0.95 * v, 0.94 * v, 0.91 * v);
      l.mat.emissiveIntensity = l.level * 1.4;
      lit += l.level;
    }
    this.light.intensity = lit * 40;
  }
}
