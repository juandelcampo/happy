// La escena del título: la piedra sola en el espacio, como un meteorito.
// Gira despacio en primer plano, con luz de borde de un sol fuera de cuadro,
// estrellas y unos fragmentos que flotan alrededor. Es una escena aparte del
// mundo (no muestra la montaña) y se dibuja a resolución completa: es solo una
// piedra.
//
// main.ts la dibuja en lugar del juego mientras está el título.

import * as THREE from 'three';

const UP = new THREE.Vector3(0, 1, 0);

export class TitleScene {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(32, 1, 0.1, 2000);
  private pivot = new THREE.Group();
  private rock: THREE.Mesh | null = null;
  private r = 1;
  private debris: THREE.InstancedMesh;
  private bits: { radius: number; speed: number; phase: number; y: number; spin: THREE.Vector3; size: THREE.Vector3 }[] = [];
  private tilt = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.35, 0, -0.3));
  private q = new THREE.Quaternion();
  private m4 = new THREE.Matrix4();
  private v = new THREE.Vector3();
  private sc = new THREE.Vector3();
  private e = new THREE.Euler();
  private look = new THREE.Vector3();

  constructor(private realRock: THREE.Mesh) {
    const s = this.scene;
    s.background = new THREE.Color(0x020203);
    s.add(this.pivot);

    // Sol fuera de cuadro, atrás a la derecha: un borde cálido y fuerte.
    const key = new THREE.DirectionalLight(0xffb27a, 4.2);
    key.position.set(6, 2.5, -5);
    // Relleno frío y bajo desde la izquierda: la cara que mira a la cámara no es negra.
    const fill = new THREE.DirectionalLight(0x7d93c4, 0.8);
    fill.position.set(-5, -1, 4);
    // Un toque arriba, para la forma.
    const top = new THREE.DirectionalLight(0xffe2c4, 0.6);
    top.position.set(-1, 6, 2);
    s.add(key, fill, top, new THREE.HemisphereLight(0x1a2030, 0x0a0605, 0.25));

    s.add(stars());
    s.add(glow());

    // Fragmentos: astillas de piedra que flotan y giran alrededor.
    const N = 46;
    // El material se cambia por el de la piedra cuando carga (ensureRock).
    const mat = new THREE.MeshStandardMaterial({ color: 0x4a3e36, roughness: 0.95 });
    this.debris = new THREE.InstancedMesh(chipGeometry(), mat, N);
    this.debris.frustumCulled = false;
    const rand = mulberry(3);
    for (let i = 0; i < N; i++) {
      this.bits.push({
        radius: 1.35 + rand() * 2.4,
        speed: (0.02 + rand() * 0.05) * (rand() < 0.5 ? 1 : -1),
        phase: rand() * Math.PI * 2,
        y: (rand() - 0.5) * 1.8,
        spin: new THREE.Vector3(rand(), rand(), rand()).multiplyScalar(0.6),
        size: new THREE.Vector3(0.6 + rand() * 0.6, 0.4 + rand() * 0.5, 0.6 + rand() * 0.6).multiplyScalar(0.006 + rand() * rand() * rand() * 0.04),
      });
    }
    s.add(this.debris);
  }

  /** La piedra del juego, ya con el modelo escaneado (material propio: el del juego se moja). */
  private ensureRock(): void {
    const g = this.realRock.geometry;
    if (this.rock && this.rock.geometry === g) return;
    if (this.rock) this.pivot.remove(this.rock);
    const mat = (this.realRock.material as THREE.MeshStandardMaterial).clone();
    // Sin el brillo de la piedra del juego (main.ts, rockGlow): el clon se lo
    // llevaba parejo en toda la piedra, que quedaba anaranjada.
    mat.emissive.setHex(0x000000);
    mat.emissiveIntensity = 1;
    this.rock = new THREE.Mesh(g, mat);
    if (!g.boundingSphere) g.computeBoundingSphere();
    const bs = g.boundingSphere!;
    this.r = bs.radius;
    this.rock.position.copy(bs.center).multiplyScalar(-1);
    this.pivot.add(this.rock);
    // Los fragmentos, de la misma piedra.
    const chip = mat.clone();
    chip.color.multiplyScalar(0.85);
    this.debris.material = chip;
  }

  /** Dibuja un cuadro. `t` en segundos. */
  render(renderer: THREE.WebGLRenderer, t: number): void {
    this.ensureRock();
    const r = this.r;
    const w = renderer.domElement.width, h = renderer.domElement.height;
    this.camera.aspect = w / Math.max(1, h);

    // Gira sobre un eje inclinado, y el eje cabecea apenas: no se repite.
    this.q.setFromAxisAngle(UP, t * 0.11);
    this.e.set(Math.sin(t * 0.031) * 0.25, 0, Math.cos(t * 0.023) * 0.2);
    this.pivot.quaternion.setFromEuler(this.e).multiply(this.tilt).multiply(this.q);

    // La piedra a la derecha (el menú va a la izquierda); en pantallas
    // angostas, más al centro.
    const shift = r * (this.camera.aspect > 1.2 ? 1.05 : 0.2);
    const dist = r * (5.2 + 0.35 * Math.sin(t * 0.045));
    const a = 0.18 * Math.sin(t * 0.037);
    this.camera.position.set(-shift + Math.sin(a) * dist, r * 0.25 * Math.sin(t * 0.029), Math.cos(a) * dist);
    this.look.set(-shift, 0, 0);
    this.camera.lookAt(this.look);
    this.camera.updateProjectionMatrix();

    // Fragmentos en órbitas lentas.
    this.bits.forEach((b, i) => {
      const ang = b.phase + t * b.speed;
      this.v.set(Math.cos(ang) * b.radius * r, b.y * r, Math.sin(ang) * b.radius * r);
      this.e.set(t * b.spin.x + i, t * b.spin.y, t * b.spin.z);
      this.q.setFromEuler(this.e);
      this.m4.compose(this.v, this.q, this.sc.copy(b.size).multiplyScalar(r * 4));
      this.debris.setMatrixAt(i, this.m4);
    });
    this.debris.instanceMatrix.needsUpdate = true;

    renderer.setRenderTarget(null);
    renderer.render(this.scene, this.camera);
  }
}

/** Una astilla irregular: un icosaedro abollado (el mismo bollo para el mismo vértice: cerrado). */
function chipGeometry(): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, 1);
  const p = g.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const h = Math.sin(v.x * 12.9898 + v.y * 78.233 + v.z * 37.719) * 43758.5453;
    v.multiplyScalar(0.72 + 0.45 * (h - Math.floor(h)));
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}

/** Estrellas: puntos de distinto brillo y algún tono, lejos. */
export function stars(): THREE.Points {
  const N = 2600;
  const rand = mulberry(11);
  const pos = new Float32Array(N * 3);
  const col = new Float32Array(N * 3);
  const c = new THREE.Color();
  for (let i = 0; i < N; i++) {
    const u = rand() * 2 - 1, th = rand() * Math.PI * 2, s = Math.sqrt(1 - u * u);
    pos.set([s * Math.cos(th) * 800, u * 800, s * Math.sin(th) * 800], i * 3);
    const b = Math.pow(rand(), 3) * 0.9 + 0.08;
    c.setHSL(rand() < 0.3 ? 0.08 : 0.6, rand() * 0.4, b);
    col.set([c.r, c.g, c.b], i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return new THREE.Points(g, new THREE.PointsMaterial({ size: 1.6, sizeAttenuation: false, vertexColors: true, toneMapped: false }));
}

/** El resplandor del sol que no se ve: entra por el borde de arriba a la derecha. */
export function glow(): THREE.Sprite {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 256;
  const ctx = cv.getContext('2d')!;
  const g = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
  g.addColorStop(0, 'rgba(255,190,130,0.55)');
  g.addColorStop(0.25, 'rgba(255,120,60,0.18)');
  g.addColorStop(1, 'rgba(255,90,40,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
  sp.position.set(600, 260, -500);
  sp.scale.setScalar(900);
  return sp;
}

export function mulberry(seed: number): () => number {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
