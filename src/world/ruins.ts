// Ruinas: un kit chico de piezas dóricas (fuste partido, muñón, tambor,
// capitel, sillar, dintel, estilóbato) armadas una vez, gastadas y partidas
// a mano, y dibujadas con una InstancedMesh por pieza: todas las ruinas de la
// montaña cuestan siete draw calls (más siete de sombra).
//
// Dónde va cada pieza lo decide la montaña (RUINS en mountain.ts); acá solo
// la forma y el color.
//
// Lo que hace que se vean derruidas y no nuevas:
// - fuste estriado con juntas entre tambores (sin base: dórico griego);
// - roturas: planos irregulares que cortan la pieza (la cima del fuste, la
//   punta del dintel) y esquinas saltadas;
// - superficie gastada con ruido (mismo desplazamiento para la misma
//   posición: las caras no se separan);
// - color por vértice: manchas, líquen en lo que mira arriba, tierra al pie,
//   la rotura un poco más clara.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RUIN_DIM, type RuinKind, type RuinPiece } from './terrain.ts';

const KINDS: RuinKind[] = ['shaft', 'stump', 'drum', 'capital', 'block', 'lintel', 'step'];

export function buildRuins(list: RuinPiece[]): THREE.Group {
  const group = new THREE.Group();
  if (!list.length) return group;
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96, metalness: 0, flatShading: true });
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion(), qa = new THREE.Quaternion();
  const e = new THREE.Euler();
  const p = new THREE.Vector3(), s = new THREE.Vector3();
  const col = new THREE.Color();
  const Y = new THREE.Vector3(0, 1, 0), X = new THREE.Vector3(1, 0, 0);
  for (const kind of KINDS) {
    const mine = list.filter((r) => r.kind === kind);
    if (!mine.length) continue;
    const mesh = new THREE.InstancedMesh(kitGeometry(kind), mat, mine.length);
    mine.forEach((r, i) => {
      // yaw · inclinación · acostar · giro propio (ver RuinPiece).
      q.setFromAxisAngle(Y, r.yaw);
      q.multiply(qa.setFromEuler(e.set(r.tiltX, 0, r.tiltZ, 'XZY')));
      if (r.lay) q.multiply(qa.setFromAxisAngle(X, Math.PI / 2));
      q.multiply(qa.setFromAxisAngle(Y, r.spin));
      m4.compose(p.set(r.x, r.y, r.z), q, s.set(r.s, r.s * r.sy, r.s));
      mesh.setMatrixAt(i, m4);
      // Un poco más fría o más cálida, no todas del mismo tono.
      const warm = ((r.x * 0.37 + r.z * 0.71) % 1 + 1) % 1;
      mesh.setColorAt(i, col.setRGB(r.tone * (0.98 + warm * 0.04), r.tone, r.tone * (1.02 - warm * 0.05)));
    });
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    mesh.name = `ruinas:${kind}`;
    group.add(mesh);
  }
  return group;
}

/** Triángulos por pieza (para medir el costo). */
export function ruinTriangles(): Record<RuinKind, number> {
  const out = {} as Record<RuinKind, number>;
  for (const k of KINDS) out[k] = kitGeometry(k).attributes.position.count / 3;
  return out;
}

// ---------------------------------------------------------------------------
// El kit

const cache = new Map<RuinKind, THREE.BufferGeometry>();

function kitGeometry(kind: RuinKind): THREE.BufferGeometry {
  let g = cache.get(kind);
  if (!g) {
    g = buildKit(kind);
    cache.set(kind, g);
  }
  return g;
}

const D = RUIN_DIM;

function buildKit(kind: RuinKind): THREE.BufferGeometry {
  const R = D.colR;
  switch (kind) {
    case 'shaft': {
      const h = D.shaftH;
      const g = fluted(R, R * 0.83, h, 12, D.drumH);
      const w = new Worn(g, 11);
      // Partido arriba: un plano inclinado y desparejo.
      w.breakAbove((x, z) => h - 0.25 - x * 0.35 - z * 0.12 - w.n2(x * 3, z * 3) * 0.45 - w.n2(x * 9, z * 9) * 0.12);
      w.chip(5, 0.05, 0.14, 'edges');
      w.erode(0.02, 3.5);
      return w.finish({ base: 0.75 });
    }
    case 'stump': {
      const h = D.stumpH;
      const g = fluted(R, R * 0.95, h, 5, D.drumH);
      const w = new Worn(g, 23);
      w.breakAbove((x, z) => h - 0.15 + x * 0.25 - z * 0.3 - w.n2(x * 3 + 5, z * 3) * 0.4 - w.n2(x * 10, z * 10) * 0.12);
      w.chip(5, 0.05, 0.15, 'edges');
      w.erode(0.022, 3.5);
      return w.finish({ base: 0.6 });
    }
    case 'drum': {
      const h = D.drumH;
      const g = fluted(R, R * 0.96, h, 3, 0);
      g.translate(0, -h / 2, 0);
      const w = new Worn(g, 37);
      w.chip(8, 0.05, 0.2, 'edges');
      w.erode(0.025, 3.5);
      return w.finish({});
    }
    case 'capital': {
      // Cuello estriado, tres anillos, equino y ábaco.
      const r0 = R * 0.83;
      const parts: THREE.BufferGeometry[] = [];
      const neck = fluted(r0, r0, 0.14, 1, 0);
      parts.push(neck);
      for (let i = 0; i < 3; i++) {
        const a = new THREE.CylinderGeometry(r0 * 1.04, r0 * 1.04, 0.025, 40, 1);
        a.translate(0, 0.14 + 0.0125 + i * 0.03, 0);
        parts.push(a);
      }
      const eh = 0.24;
      const pts: THREE.Vector2[] = [new THREE.Vector2(0, 0)];
      for (let i = 0; i <= 6; i++) {
        const t = i / 6;
        // Perfil del equino: sale casi recto y se curva bajo el ábaco.
        pts.push(new THREE.Vector2(r0 * (1.02 + 0.55 * Math.sin((t * Math.PI) / 2) ** 1.6), t * eh));
      }
      pts.push(new THREE.Vector2(0, eh));
      const ech = new THREE.LatheGeometry(pts, 32);
      ech.translate(0, 0.23, 0);
      parts.push(ech);
      const ab = 0.15;
      const abacus = new THREE.BoxGeometry(r0 * 3.3, ab, r0 * 3.3, 6, 2, 6);
      abacus.translate(0, 0.23 + eh + ab / 2, 0);
      parts.push(abacus);
      const g = mergeGeometries(parts.map(plain))!;
      g.translate(0, -D.capitalH / 2, 0);
      const w = new Worn(g, 53);
      // Esquinas del ábaco saltadas, un borde del equino roto.
      w.chip(7, 0.06, 0.22, 'corners');
      w.chip(2, 0.08, 0.2, 'edges');
      w.erode(0.02, 4);
      return w.finish({});
    }
    case 'block': {
      const [x, y, z] = D.block;
      const w = new Worn(new THREE.BoxGeometry(x, y, z, 6, 3, 3), 71);
      w.chip(7, 0.03, 0.14, 'edges');
      w.chip(2, 0.05, 0.16, 'corners');
      w.erode(0.02, 3);
      return w.finish({});
    }
    case 'lintel': {
      const [x, y, z] = D.lintel;
      const w = new Worn(new THREE.BoxGeometry(x, y, z, 12, 3, 3), 89);
      // Partido en una punta, en diagonal y desparejo.
      w.breakAlongX((yy, zz) => x / 2 - 0.3 - yy * 0.5 + zz * 0.4 - w.n2(yy * 3, zz * 3 + 2) * 0.5);
      w.chip(6, 0.04, 0.14, 'edges');
      w.erode(0.022, 3);
      return w.finish({});
    }
    case 'step': {
      const [x, y, z] = D.step;
      const w = new Worn(new THREE.BoxGeometry(x, y, z, 8, 2, 5), 97);
      w.chip(8, 0.03, 0.12, 'edges');
      w.chip(3, 0.05, 0.2, 'corners');
      w.erode(0.02, 2.5);
      return w.finish({});
    }
  }
}

/** Fuste estriado (20 estrías de arista viva), con el pie en y = 0, éntasis
 * y una junta cada `joint` metros. */
function fluted(rBottom: number, rTop: number, h: number, hSeg: number, joint: number): THREE.BufferGeometry {
  const FLUTES = 20;
  const g = new THREE.CylinderGeometry(rTop, rBottom, h, FLUTES * 2, hSeg);
  g.translate(0, h / 2, 0);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const r = Math.hypot(x, z);
    if (r < 1e-4) continue;
    const th = Math.atan2(z, x);
    // Los vértices caen en aristas (0) y en el fondo de la estría (1).
    const groove = 0.5 - 0.5 * Math.cos(FLUTES * th);
    let k = 1 - 0.07 * groove;
    k *= 1 + 0.025 * Math.sin((Math.PI * y) / Math.max(h, 2.5)); // éntasis
    if (joint > 0) {
      const j = y / joint;
      if (y > 0.01 && y < h - 0.01 && Math.abs(j - Math.round(j)) < 0.02) k *= 0.975;
    }
    pos.setXYZ(i, x * k, y, z * k);
  }
  return g;
}

/** Solo posición y sin índice: así todas las piezas se pueden fusionar. */
function plain(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const n = g.index ? g.toNonIndexed() : g;
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', n.attributes.position);
  return out;
}

/**
 * Herramientas para gastar una pieza. Trabaja sin índice; todo depende solo
 * de la posición, así los vértices repetidos se mueven juntos.
 */
class Worn {
  g: THREE.BufferGeometry;
  pos: THREE.BufferAttribute;
  /** cuánto de cada vértice es rotura (más clara) */
  fresh: Float32Array;
  private rnd: () => number;
  private seed: number;
  constructor(src: THREE.BufferGeometry, seed: number) {
    this.seed = seed;
    this.g = plain(src);
    this.pos = this.g.attributes.position as THREE.BufferAttribute;
    this.fresh = new Float32Array(this.pos.count);
    let t = seed * 9301 + 49297;
    this.rnd = () => {
      t = (t * 16807) % 2147483647;
      return t / 2147483647;
    };
  }

  n2(x: number, z: number): number {
    return noise3(x, 0.5, z, this.seed);
  }

  /** Corta todo lo que pasa de la superficie y = f(x, z). */
  breakAbove(f: (x: number, z: number) => number): void {
    const p = this.pos;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), z = p.getZ(i);
      const lim = f(x, z);
      if (p.getY(i) >= lim - 0.01) {
        p.setY(i, Math.min(p.getY(i), lim));
        this.fresh[i] = 1;
      }
    }
  }

  /** Corta todo lo que pasa de x = f(y, z). */
  breakAlongX(f: (y: number, z: number) => number): void {
    const p = this.pos;
    for (let i = 0; i < p.count; i++) {
      const lim = f(p.getY(i), p.getZ(i));
      if (p.getX(i) >= lim - 0.01) {
        p.setX(i, Math.min(p.getX(i), lim));
        this.fresh[i] = 1;
      }
    }
  }

  /**
   * Saca `n` lascas: planos que aplanan lo que sobresale hacia una dirección
   * (una arista o una esquina), con profundidad entre `d0` y `d1` m.
   */
  chip(n: number, d0: number, d1: number, where: 'edges' | 'corners'): void {
    const p = this.pos;
    const dir = new THREE.Vector3();
    for (let k = 0; k < n; k++) {
      const sign = () => (this.rnd() < 0.5 ? -1 : 1);
      const sy = sign();
      if (where === 'corners') dir.set(sign() * (0.5 + this.rnd()), sy * (0.5 + this.rnd()), sign() * (0.5 + this.rnd()));
      else {
        // Arista: dos componentes, la tercera casi nada.
        const a = this.rnd() * Math.PI * 2;
        const drop = Math.floor(this.rnd() * 3);
        dir.set(Math.cos(a), sy * (0.6 + this.rnd() * 0.6), Math.sin(a));
        if (drop === 1) dir.y *= 0.15;
      }
      dir.normalize();
      let max = -Infinity;
      for (let i = 0; i < p.count; i++) max = Math.max(max, p.getX(i) * dir.x + p.getY(i) * dir.y + p.getZ(i) * dir.z);
      const cut = max - (d0 + this.rnd() * (d1 - d0));
      for (let i = 0; i < p.count; i++) {
        const d = p.getX(i) * dir.x + p.getY(i) * dir.y + p.getZ(i) * dir.z;
        if (d > cut) {
          // Al plano, pero no perfecto: la lasca es cóncava y áspera.
          const back = (d - cut) * (0.92 + noise3(p.getX(i) * 7, p.getY(i) * 7, p.getZ(i) * 7, this.seed + k) * 0.25);
          p.setXYZ(i, p.getX(i) - dir.x * back, p.getY(i) - dir.y * back, p.getZ(i) - dir.z * back);
          this.fresh[i] = Math.max(this.fresh[i], 0.6);
        }
      }
    }
  }

  /** Superficie gastada: ruido en las tres direcciones. */
  erode(amp: number, freq: number): void {
    const p = this.pos;
    const s = this.seed;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const fx = x * freq, fy = y * freq, fz = z * freq;
      p.setXYZ(
        i,
        x + (noise3(fx, fy, fz, s + 1) - 0.5) * 2 * amp,
        y + (noise3(fx, fy, fz, s + 2) - 0.5) * 2 * amp,
        z + (noise3(fx, fy, fz, s + 3) - 0.5) * 2 * amp,
      );
    }
  }

  /** Normales planas y color. `base`: altura (m) hasta donde llega la tierra
   * (solo las piezas en pie). */
  finish(o: { base?: number }): THREE.BufferGeometry {
    const g = this.g;
    g.computeVertexNormals();
    const p = this.pos;
    const nrm = g.attributes.normal;
    const colors = new Float32Array(p.count * 3);
    // Caliza vieja: más oscura y cálida que la piedra nueva, cerca del ocre
    // del suelo (si no, se despega del paisaje).
    const stone = new THREE.Color(0xbfae90);
    const dark = new THREE.Color(0x6f6152);
    const lichen = new THREE.Color(0x8f8d6e);
    const lichenO = new THREE.Color(0xb59a62);
    const freshC = new THREE.Color(0xe6dccb);
    const earth = new THREE.Color(0x7d6a55);
    const c = new THREE.Color();
    const s = this.seed;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      // Manchas grandes y chicas.
      const m = noise3(x * 1.3, y * 1.3, z * 1.3, s + 7) * 0.6 + noise3(x * 6, y * 6, z * 6, s + 8) * 0.4;
      c.copy(stone).lerp(dark, Math.min(1, Math.max(0, m - 0.35) * 1.4));
      // Líquen: lo que mira arriba, en manchas.
      const up = Math.max(0, nrm.getY(i));
      const l = noise3(x * 3.5, y * 3.5, z * 3.5, s + 9);
      if (l > 0.58) c.lerp(l > 0.7 ? lichenO : lichen, Math.min(1, (l - 0.58) * 4) * (0.35 + up * 0.45));
      // La rotura, más clara (menos tiempo a la intemperie).
      if (this.fresh[i] > 0) c.lerp(freshC, this.fresh[i] * 0.35);
      // Tierra salpicada al pie.
      if (o.base) c.lerp(earth, Math.max(0, 1 - y / o.base) ** 1.5 * 0.55);
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }
}

// Ruido de valor 3D, determinista.
function h3(x: number, y: number, z: number, s: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7 + z * 74.7 + s * 19.19) * 43758.5453;
  return n - Math.floor(n);
}
function noise3(x: number, y: number, z: number, s: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const fx = x - xi, fy = y - yi, fz = z - zi;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy), w = fz * fz * (3 - 2 * fz);
  const L = (a: number, b: number, t: number) => a + (b - a) * t;
  const c = (dx: number, dy: number, dz: number) => h3(xi + dx, yi + dy, zi + dz, s);
  return L(
    L(L(c(0, 0, 0), c(1, 0, 0), u), L(c(0, 1, 0), c(1, 1, 0), u), v),
    L(L(c(0, 0, 1), c(1, 0, 1), u), L(c(0, 1, 1), c(1, 1, 1), u), v),
    w,
  );
}
