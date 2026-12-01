// Inscripciones a lo largo de la subida: lo que dejaron otros que subieron
// antes, cada uno en su idioma. Grabadas (proyectadas sobre la superficie de
// la piedra) y gastadas: de cerca se leen, de lejos casi no se ven. Mirando
// una de cerca, abajo aparece su traducción.
//
// - Al comienzo, en la roca grande junto a la partida: en griego.
// - Sobre las nubes, en una piedra parada: un grafiti rúnico real de Maeshowe
//   (Orcadas, ~1153). Texto en futhark joven, aproximado: verificar con
//   M. P. Barnes, «The Runic Inscriptions of Maeshowe» (1994).
// - En los rellanos: frases sueltas (PHRASES), cada una con su letra.
// - Junto al cartel: un grafiti de hoy, en aerosol. PROVISORIO: el texto está
//   por decidir.

import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { DecalGeometry } from 'three/examples/jsm/geometries/DecalGeometry.js';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Physics } from '../physics.ts';
import { heightAt, terrain } from './terrain.ts';

/** Piedras paradas agregadas acá: al caminar no se atraviesan (walk.ts). */
export const BLOCKERS: { x: number; z: number; r: number }[] = [];

interface Inscription {
  at: THREE.Vector3; // centro de lo grabado (mundo)
  normal: THREE.Vector3; // hacia dónde mira
  subtitle: string;
}

// ---------------------------------------------------------------------------
// Texturas de lo grabado

/** Gasta lo dibujado: le saca tinta con ruido (más en los bordes). */
function erode(ctx: CanvasRenderingContext2D, w: number, h: number, amount: number): void {
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4 + 3;
      if (d[i] === 0) continue;
      const n = Math.sin(x * 0.11 + Math.sin(y * 0.07) * 3) * Math.sin(y * 0.13 + x * 0.02) * 0.5 + 0.5;
      const grain = Math.random();
      d[i] = Math.max(0, d[i] * (1 - amount * (0.6 * n + 0.4 * grain)));
    }
  ctx.putImageData(img, 0, 0);
}

/** Texto grabado: el surco oscuro y un borde claro abajo (la luz en el filo). */
function carvedTexture(draw: (ctx: CanvasRenderingContext2D, color: string, dx: number, dy: number) => void, wear: number): THREE.CanvasTexture {
  const w = 1024, h = 512;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  draw(ctx, 'rgba(235,225,205,0.55)', 2, 3); // filo iluminado
  draw(ctx, 'rgba(28,20,14,0.95)', 0, 0); // surco
  erode(ctx, w, h, wear);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/**
 * Lo que se lee abajo al mirarla: la frase del meme, en inglés (así se
 * reconoce el chiste). PENDIENTE: decidir la versión en castellano.
 */
const GREEK_SUBTITLE = 'Ah shit, here we go again. Worst place in the world. Rolling heights, boulder country.';

const GREEK = ['ΕΣ ΚΟΡΑΚΑΣ · ΑΥΘΙΣ ΑΥ ΠΑΛΙΝ', 'ΚΑΚΙΣΤΟΣ ΤΩΝ ΤΟΠΩΝ', 'ΚΥΛΙΝΔΟΜΕΝΑ ΥΨΗ · ΧΩΡΑ ΛΑΩΝ'];

function greekTexture(): THREE.CanvasTexture {
  return carvedTexture((ctx, color, dx, dy) => {
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.font = '600 70px "Times New Roman", "DejaVu Serif", Georgia, serif';
    GREEK.forEach((line, i) => {
      // Letras un poco desparejas, como talladas a mano.
      ctx.save();
      ctx.translate(512 + dx, 150 + i * 120 + dy);
      ctx.rotate((i - 1) * 0.012);
      ctx.fillText(line, 0, 0);
      ctx.restore();
    });
  }, 0.38);
}

// Runas del futhark joven (rama larga), trazo por trazo: muchas computadoras
// no tienen una fuente rúnica. Coordenadas en una celda de 1 de alto; x
// alrededor del palo (0).
const RUNES: Record<string, [number, number, number, number][]> = {
  f: [[0, 0, 0, 1], [0, 0.75, 0.45, 1], [0, 0.5, 0.45, 0.75]],
  u: [[0, 0, 0, 1], [0, 1, 0.45, 0.7], [0.45, 0.7, 0.45, 0]],
  þ: [[0, 0, 0, 1], [0, 0.75, 0.4, 0.55], [0.4, 0.55, 0, 0.35]],
  r: [[0, 0, 0, 1], [0, 1, 0.4, 0.82], [0.4, 0.82, 0, 0.6], [0, 0.6, 0.4, 0]],
  k: [[0, 0, 0, 1], [0, 0.75, 0.4, 1]],
  h: [[0, 0, 0, 1], [-0.32, 0.72, 0.32, 0.32], [0.32, 0.72, -0.32, 0.32]],
  n: [[0, 0, 0, 1], [-0.3, 0.68, 0.3, 0.38]],
  i: [[0, 0, 0, 1]],
  a: [[0, 0, 0, 1], [-0.3, 0.38, 0.3, 0.68]],
  s: [[0, 1, -0.25, 0.62], [-0.25, 0.62, 0.25, 0.38], [0.25, 0.38, 0, 0]],
  t: [[0, 0, 0, 1], [0, 1, -0.35, 0.72], [0, 1, 0.35, 0.72]],
  b: [[0, 0, 0, 1], [0, 1, 0.4, 0.78], [0.4, 0.78, 0, 0.52], [0, 0.52, 0.4, 0.26], [0.4, 0.26, 0, 0]],
  l: [[0, 0, 0, 1], [0, 1, 0.4, 0.7]],
  m: [[0, 0, 0, 1], [0, 0.6, -0.35, 1], [0, 0.6, 0.35, 1]],
};
/** «Þórfiðr Kolbeinsson reist rúnar þessar hátt» (aproximado, ver arriba). */
const RUNE_TEXT = ['þurfiþr kulbainsun', 'raist runar þisar hat'];

function runeTexture(): THREE.CanvasTexture {
  return carvedTexture((ctx, color, dx, dy) => {
    ctx.strokeStyle = color;
    ctx.lineCap = 'round';
    ctx.lineWidth = 11;
    const H = 130, W = 62;
    RUNE_TEXT.forEach((line, row) => {
      let x = 512 - (line.length * W) / 2 + dx;
      const base = 220 + row * 190 + dy;
      for (const ch of line) {
        if (ch === ' ') {
          // Separador: dos puntos tallados.
          ctx.beginPath();
          ctx.arc(x + W / 2, base - H * 0.65, 6, 0, Math.PI * 2);
          ctx.arc(x + W / 2, base - H * 0.35, 6, 0, Math.PI * 2);
          ctx.fillStyle = color;
          ctx.fill();
          x += W;
          continue;
        }
        const segs = RUNES[ch] ?? RUNES.i;
        const cx = x + W / 2;
        ctx.beginPath();
        for (const [x1, y1, x2, y2] of segs) {
          ctx.moveTo(cx + x1 * H, base - y1 * H);
          ctx.lineTo(cx + x2 * H, base - y2 * H);
        }
        ctx.stroke();
        x += W;
      }
    });
  }, 0.4);
}

/**
 * Frases sueltas en los rellanos, de los que pasaron antes. `at`: índice de la
 * ruta (el medio de un rellano, que es plano y donde uno se para). `sub`: lo
 * que se lee abajo; las que ya están en castellano no llevan.
 */
type Hand = 'serif' | 'caps' | 'scratch';
const PHRASES: { at: number; text: string; sub?: string; hand: Hand; wear: number; w: number; h: number; seed: number }[] = [
  { at: 84, text: 'Abandona toda esperanza, tú que empujas', hand: 'serif', wear: 0.42, w: 1.5, h: 1.8, seed: 11 },
  { at: 176, text: "It's a long way to the top if you wanna rock and roll.", sub: 'Es un largo camino a la cima si querés rock and roll.', hand: 'scratch', wear: 0.3, w: 1.45, h: 1.5, seed: 13 },
  { at: 266, text: 'I would prefer not to push.', sub: 'Preferiría no empujar.', hand: 'caps', wear: 0.35, w: 1.3, h: 1.7, seed: 17 },
  { at: 345, text: 'What does it feel being on your own', sub: '¿Qué se siente estar solo?', hand: 'scratch', wear: 0.38, w: 1.4, h: 1.6, seed: 19 },
  { at: 418, text: 'El sudor le corría de los miembros y el polvo se levantaba sobre su cabeza.', hand: 'serif', wear: 0.45, w: 1.7, h: 2.0, seed: 23 },
  { at: 487, text: 'Rocks are space, and space is illusion.', sub: 'Las piedras son espacio, y el espacio es ilusión.', hand: 'caps', wear: 0.4, w: 1.4, h: 1.6, seed: 29 },
  { at: 550, text: 'You are not going somewhere. You are doing something.', sub: 'No vas a ningún lado. Estás haciendo algo.', hand: 'scratch', wear: 0.33, w: 1.5, h: 1.75, seed: 31 },
];

/** Corta `text` en renglones que entren en `max` px con la fuente actual. */
function wrap(ctx: CanvasRenderingContext2D, text: string, max: number): string[] {
  const lines: string[] = [];
  let cur = '';
  for (const word of text.split(' ')) {
    const next = cur ? cur + ' ' + word : word;
    if (cur && ctx.measureText(next).width > max) {
      lines.push(cur);
      cur = word;
    } else cur = next;
  }
  if (cur) lines.push(cur);
  return lines;
}

/**
 * Una frase grabada a mano: `serif` tallada con cuidado, `caps` en mayúsculas
 * de palo, `scratch` raspada apurado con otra piedra. La letra se achica
 * hasta que la frase entra.
 */
function phraseTexture(text: string, hand: Hand, wear: number): THREE.CanvasTexture {
  const shown = hand === 'caps' ? text.toUpperCase() : text;
  const family =
    hand === 'serif'
      ? '"Times New Roman", "DejaVu Serif", Georgia, serif'
      : hand === 'caps'
        ? '"Arial Narrow", "DejaVu Sans Condensed", Arial, sans-serif'
        : '"Comic Neue", "Segoe Print", "DejaVu Sans", sans-serif';
  const weight = hand === 'scratch' ? '400' : '600';
  return carvedTexture((ctx, color, dx, dy) => {
    let size = 84, lines: string[] = [];
    for (; size > 34; size -= 4) {
      ctx.font = `${hand === 'serif' ? 'italic ' : ''}${weight} ${size}px ${family}`;
      lines = wrap(ctx, shown, 900);
      if (lines.length * size * 1.25 <= 440) break;
    }
    ctx.fillStyle = color;
    ctx.strokeStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const lh = size * 1.25, top = 256 - ((lines.length - 1) * lh) / 2;
    lines.forEach((line, i) => {
      ctx.save();
      // Renglones que se tuercen: nadie talla derecho de pie en una ladera.
      const tilt = hand === 'scratch' ? (i % 2 ? 0.025 : -0.02) : (i - (lines.length - 1) / 2) * 0.008;
      ctx.translate(512 + dx + (hand === 'scratch' ? (i % 2) * 14 - 7 : 0), top + i * lh + dy);
      ctx.rotate(tilt);
      if (hand === 'scratch') {
        // Raspado: el trazo hueco, repasado dos veces un poco corrido.
        ctx.lineWidth = Math.max(2, size * 0.06);
        ctx.strokeText(line, 0, 0);
        ctx.strokeText(line, 1.5, -1);
      } else ctx.fillText(line, 0, 0);
      ctx.restore();
    });
  }, wear);
}

/** PROVISORIO: grafiti en aerosol, texto por decidir. */
const GRAFFITI_TEXT = ['ACÁ VA', 'EL GRAFITI'];

function graffitiTexture(): THREE.CanvasTexture {
  const w = 1024, h = 512;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.textAlign = 'center';
  ctx.font = 'bold 120px Impact, "Arial Black", sans-serif';
  // Aerosol: bordes difusos y chorreaduras.
  ctx.shadowColor = 'rgba(230,40,30,0.85)';
  ctx.shadowBlur = 10;
  ctx.fillStyle = 'rgba(235,45,35,0.97)';
  GRAFFITI_TEXT.forEach((line, i) => ctx.fillText(line, 512, 200 + i * 140));
  ctx.shadowBlur = 0;
  ctx.strokeStyle = 'rgba(225,40,30,0.75)';
  ctx.lineWidth = 4;
  for (let k = 0; k < 14; k++) {
    const x = 220 + Math.random() * 580, y = 210 + (k % 2) * 140;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (Math.random() - 0.5) * 3, y + 20 + Math.random() * 60);
    ctx.stroke();
  }
  erode(ctx, w, h, 0.25);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ---------------------------------------------------------------------------
// Piedras y grabado

/** Una piedra parada, áspera, con una cara más plana hacia `facing`. */
function standingStone(w: number, h: number, d: number, seed: number): THREE.BufferGeometry {
  const g = mergeVertices(new THREE.BoxGeometry(w, h, d, 6, 8, 3));
  const p = g.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    // Esquinas bien redondeadas, bultos grandes y relieve fino (menos en la
    // cara del frente, donde está lo grabado).
    const front = v.z > d * 0.45 ? 0.35 : 1;
    const t = v.y / h + 0.5; // 0 abajo, 1 arriba
    v.x *= 1 - 0.3 * t * t; // se afina hacia arriba
    v.z *= 1 - 0.25 * t * t;
    const ax = Math.abs(v.x) / (w / 2), az = Math.abs(v.z) / (d / 2), ay = Math.abs(v.y) / (h / 2);
    const corner = Math.max(0, ax + az + ay - 1.9) * 0.25; // esquinas comidas
    const lump =
      Math.sin(v.x * 3.1 + seed) * Math.sin(v.y * 2.3 + seed * 2) * 0.12 +
      Math.sin(v.y * 6.7 + v.z * 5.3 + seed) * 0.05 +
      Math.sin(v.y * 13 + v.x * 9) * 0.015;
    v.addScaledVector(v.clone().normalize(), (lump - corner) * front);
    // Un poco inclinada: no la puso nadie a escuadra.
    p.setXYZ(i, v.x + v.y * 0.06 * Math.sin(seed), v.y + h / 2, v.z + v.y * 0.05 * Math.cos(seed));
  }
  g.computeVertexNormals();
  return g;
}

const stoneMat = new THREE.MeshStandardMaterial({ color: 0xc2b096, roughness: 0.95 });

/**
 * Proyecta una textura sobre la superficie de `mesh`, centrada en `at`,
 * mirando hacia `normal`, de `w` × `h` m.
 */
function engrave(mesh: THREE.Mesh, at: THREE.Vector3, normal: THREE.Vector3, w: number, h: number, map: THREE.Texture, paint = false): THREE.Mesh {
  mesh.updateMatrixWorld(true);
  const helper = new THREE.Object3D();
  helper.position.copy(at);
  helper.lookAt(at.clone().add(normal));
  // Poca profundidad: que no se meta en la cara de atrás ni en los bordes.
  const geo = new DecalGeometry(mesh, at, helper.rotation, new THREE.Vector3(w, h, 0.35));
  const mat = new THREE.MeshStandardMaterial({
    map,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    roughness: paint ? 0.6 : 1,
  });
  const m = new THREE.Mesh(geo, mat);
  m.receiveShadow = true;
  return m;
}

/** Un punto sobre la superficie de `mesh` mirando desde `from` hacia `to`. */
function surfacePoint(mesh: THREE.Mesh, from: THREE.Vector3, to: THREE.Vector3): { at: THREE.Vector3; normal: THREE.Vector3 } | null {
  mesh.updateMatrixWorld(true);
  const ray = new THREE.Raycaster(from, to.clone().sub(from).normalize());
  const hit = ray.intersectObject(mesh, false)[0];
  if (!hit?.face) return null;
  return { at: hit.point, normal: hit.face.normal.clone().transformDirection(mesh.matrixWorld) };
}

export class Inscriptions {
  readonly group = new THREE.Group();
  private list: Inscription[] = [];
  private el: HTMLDivElement;
  private shown = -1;

  /**
   * `scene`: para encontrar la roca del comienzo. `route`: puntos de la ruta
   * (para ubicar las piedras); sin ruta (la rampa) no hay inscripciones.
   */
  constructor(scene: THREE.Scene, route: { x: number; z: number; h: number }[] | null) {
    this.el = document.createElement('div');
    Object.assign(this.el.style, {
      position: 'absolute',
      left: '0',
      right: '0',
      bottom: '15%',
      textAlign: 'center',
      fontSize: '19px',
      fontStyle: 'italic',
      color: '#f4f1ea',
      textShadow: '0 0 8px rgba(0,0,0,0.8)',
      opacity: '0',
      transition: 'opacity 1.2s ease',
      pointerEvents: 'none',
      zIndex: '6',
      padding: '0 10%',
    });
    document.body.appendChild(this.el);
    const T = terrain();
    if (!route || !T.summit) return;

    // 1. Al comienzo: la roca grande junto a la partida, del lado de la partida.
    const start = new THREE.Vector3(T.start.x, heightAt(T.start.x, T.start.z), T.start.z);
    const near = T.obstacles
      .filter((o) => o.kind === 'boulder')
      .map((o) => ({ o, d: Math.hypot(o.x - start.x, o.z - start.z) }))
      .sort((a, b) => a.d - b.d)[0];
    if (near && near.d < 15) {
      const o = near.o;
      const center = new THREE.Vector3(o.x, heightAt(o.x, o.z) + o.size * 0.45, o.z);
      let rockMesh: THREE.Mesh | null = null;
      scene.traverse((m) => {
        if (!rockMesh && (m as THREE.Mesh).isMesh && m.position.distanceTo(center) < 0.3) rockMesh = m as THREE.Mesh;
      });
      if (rockMesh) {
        // La roca cambia de forma cuando carga su modelo (scene.ts): se
        // graba ahora y se vuelve a grabar si cambia (ver update).
        this.startRock = {
          mesh: rockMesh,
          geometry: (rockMesh as THREE.Mesh).geometry,
          from: center.clone().add(new THREE.Vector3(start.x - center.x, 0.2, start.z - center.z).normalize().multiplyScalar(o.size * 3)),
          center,
          map: greekTexture(),
          decal: null,
          entry: { at: new THREE.Vector3(), normal: new THREE.Vector3(), subtitle: GREEK_SUBTITLE },
        };
        this.list.push(this.startRock.entry);
        this.engraveStart();
      }
    }

    // 2. En los rellanos de la subida: frases sueltas.
    for (const p of PHRASES)
      if (p.at < route.length - 10) this.placeStone(route, p.at, p.w, p.h, 0.5, p.seed, phraseTexture(p.text, p.hand, p.wear), false, p.sub);

    // 3. Sobre las nubes: una piedra parada al costado del último tramo.
    const runeIdx = Math.floor(route.length * 0.9);
    this.placeStone(route, runeIdx, 1.25, 1.9, 0.55, 3, runeTexture(), false, 'Tholfir Kolbeinsson talló estas runas en lo alto.');

    // 4. Junto al cartel: grafiti de hoy (PROVISORIO, texto por decidir).
    this.placeStone(route, route.length - 6, 1.6, 1.3, 0.8, 7, graffitiTexture(), true, '(grafiti por decidir)');
  }

  /** Una piedra parada al costado de la ruta, del lado de la montaña, mirando a la ruta. */
  private placeStone(
    route: { x: number; z: number }[],
    i: number,
    w: number,
    h: number,
    d: number,
    seed: number,
    map: THREE.Texture,
    paint: boolean,
    subtitle?: string,
  ): void {
    const a = route[Math.max(0, i - 2)], b = route[Math.min(route.length - 1, i + 2)], p = route[i];
    const tx = b.x - a.x, tz = b.z - a.z, tl = Math.hypot(tx, tz) || 1;
    // Del lado de adentro (hacia el centro de la montaña).
    let nx = -tz / tl, nz = tx / tl;
    if (nx * -p.x + nz * -p.z < 0) {
      nx = -nx;
      nz = -nz;
    }
    const off = 4.2;
    const x = p.x + nx * off, z = p.z + nz * off;
    const y = Math.min(heightAt(x - 0.4, z), heightAt(x + 0.4, z), heightAt(x, z - 0.4), heightAt(x, z + 0.4)) - 0.15;
    const mesh = new THREE.Mesh(standingStone(w, h, d, seed), stoneMat);
    mesh.position.set(x, y, z);
    mesh.rotation.y = Math.atan2(-nx, -nz); // su frente (+z) mira hacia la ruta
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.group.add(mesh);
    mesh.updateMatrixWorld(true);
    const facing = new THREE.Vector3(-nx, 0, -nz);
    const center = new THREE.Vector3(x, y + h * 0.58, z);
    const sp = surfacePoint(mesh, center.clone().addScaledVector(facing, 2), center);
    if (!sp) return;
    this.group.add(engrave(mesh, sp.at, sp.normal, w * 0.92, w * 0.46, map, paint));
    if (subtitle) this.list.push({ at: sp.at, normal: sp.normal, subtitle });
    this.stones.push({ x, y, z, w, h, d, yaw: mesh.rotation.y });
    BLOCKERS.push({ x, z, r: Math.max(w, d) / 2 + 0.35 });
  }

  private stones: { x: number; y: number; z: number; w: number; h: number; d: number; yaw: number }[] = [];

  /** Las piedras paradas también frenan a la piedra (y no se atraviesan). */
  addColliders(ph: Physics): void {
    for (const st of this.stones) {
      const desc = RAPIER.ColliderDesc.cuboid(st.w / 2, st.h / 2, st.d / 2)
        .setTranslation(st.x, st.y + st.h / 2, st.z)
        .setRotation({ x: 0, y: Math.sin(st.yaw / 2), z: 0, w: Math.cos(st.yaw / 2) })
        .setFriction(0.8);
      ph.world.createCollider(desc);
    }
  }

  private startRock: {
    mesh: THREE.Mesh;
    geometry: THREE.BufferGeometry;
    from: THREE.Vector3;
    center: THREE.Vector3;
    map: THREE.Texture;
    decal: THREE.Mesh | null;
    entry: Inscription;
  } | null = null;

  /**
   * Graba el griego en la cara de la roca que mira a la partida, del tamaño
   * de esa cara: se mide hasta dónde sigue plana hacia los costados y arriba.
   */
  private engraveStart(): void {
    const r = this.startRock!;
    if (r.decal) {
      this.group.remove(r.decal);
      r.decal.geometry.dispose();
      r.decal = null;
    }
    r.geometry = r.mesh.geometry;
    const sp = surfacePoint(r.mesh, r.from, r.center);
    if (!sp) return;
    const n = sp.normal;
    const side = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), n).normalize();
    const up = new THREE.Vector3().crossVectors(n, side).normalize();
    // Hasta dónde sigue la cara: rayos paralelos a la normal, corriéndose.
    const reach = (dir: THREE.Vector3) => {
      let d = 0;
      for (let k = 1; k <= 30; k++) {
        const t = k * 0.04;
        const o = sp.at.clone().addScaledVector(dir, t).addScaledVector(n, 0.5);
        const hit = new THREE.Raycaster(o, n.clone().negate(), 0, 0.8).intersectObject(r.mesh, false)[0];
        // La laja es rugosa: se acepta más relieve cuanto más lejos del centro.
        if (!hit || Math.abs(hit.distance - 0.5) > 0.15 + 0.25 * t) break;
        d = t;
      }
      return d;
    };
    const wl = reach(side.clone().negate()), wr = reach(side), hd = reach(up.clone().negate()), hu = reach(up);
    // Centrado en la cara, con un margen; el texto es el doble de ancho que de alto.
    const at = sp.at.clone().addScaledVector(side, (wr - wl) / 2).addScaledVector(up, (hu - hd) / 2);
    const w = Math.max(0.5, Math.min((wl + wr) * 0.85, (hd + hu) * 0.85 * 2));
    r.decal = engrave(r.mesh, at, n, w, w / 2, r.map);
    this.group.add(r.decal);
    r.entry.at.copy(at);
    r.entry.normal.copy(n);
  }

  /** Por cuadro: si se mira una de cerca, su traducción abajo. */
  update(cam: THREE.Camera): void {
    // La roca del comienzo cambió de forma (cargó su modelo): regrabar.
    if (this.startRock && this.startRock.mesh.geometry !== this.startRock.geometry) this.engraveStart();
    const dir = cam.getWorldDirection(new THREE.Vector3());
    let best = -1;
    this.list.forEach((ins, i) => {
      const to = ins.at.clone().sub(cam.position);
      const d = to.length();
      if (d > 3.5) return;
      // Mirándola, y de frente (no de atrás de la piedra).
      if (to.normalize().dot(dir) > 0.8 && ins.normal.dot(to) < -0.2) best = i;
    });
    if (best !== this.shown) {
      this.shown = best;
      if (best >= 0) this.el.textContent = this.list[best].subtitle;
      this.el.style.opacity = best >= 0 ? '0.85' : '0';
    }
  }
}
