// Lo que queda en el suelo: las pisadas y el surco de la piedra. Se borran
// de a poco (más rápido con viento de arena), más marcadas en el barro y en
// la nieve, apenas en el ripio y nada sobre la roca. Dos mallas instanciadas
// (una para cada cosa), cada marca con su transparencia: un dibujo por tipo.

import * as THREE from 'three';
import { type Surface, heightAt, surfaceAt, terrain } from './terrain.ts';
import { meshHeightAt } from './terrainMesh.ts';
import { weather } from './weather.ts';

/** Segundos que dura una marca (sin viento); se apaga en la última parte. */
const LIFE = 150;
const PRINTS = 400;
const GROOVES = 360;

/** Cuánto se marca cada suelo (0..1). */
const SURFACE_MARK: Record<Surface, number> = { dirt: 1, landing: 0.7, gravel: 0.3, rock: 0 };

function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

/** La pisada: la planta y el talón, de bordes blandos (blanco = marca). */
function printTexture(): THREE.Texture {
  return canvasTexture(64, 128, (g) => {
    g.filter = 'blur(3px)';
    g.fillStyle = '#fff';
    g.beginPath();
    g.ellipse(32, 42, 20, 32, 0, 0, Math.PI * 2); // planta
    g.fill();
    g.beginPath();
    g.ellipse(32, 100, 15, 19, 0, 0, Math.PI * 2); // talón
    g.fill();
  });
}

/** El surco: una banda blanda a lo largo, más honda en el medio, despareja. */
function grooveTexture(): THREE.Texture {
  return canvasTexture(64, 64, (g) => {
    const grad = g.createLinearGradient(0, 0, 64, 0);
    grad.addColorStop(0, 'rgba(255,255,255,0)');
    grad.addColorStop(0.25, 'rgba(255,255,255,0.7)');
    grad.addColorStop(0.5, 'rgba(255,255,255,1)');
    grad.addColorStop(0.75, 'rgba(255,255,255,0.7)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    // Grumos: la tierra corrida.
    g.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < 40; i++) {
      g.fillStyle = `rgba(0,0,0,${0.15 + Math.random() * 0.3})`;
      g.beginPath();
      g.arc(Math.random() * 64, Math.random() * 64, 1 + Math.random() * 3, 0, Math.PI * 2);
      g.fill();
    }
  });
}

class MarkSet {
  readonly mesh: THREE.InstancedMesh;
  private alpha: THREE.InstancedBufferAttribute;
  private born: Float32Array;
  private strength: Float32Array;
  private next = 0;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private q2 = new THREE.Quaternion();
  private n = new THREE.Vector3();
  private up = new THREE.Vector3(0, 1, 0);
  private zero = new THREE.Matrix4().makeScale(0, 0, 0);

  constructor(count: number, map: THREE.Texture, color: number, name: string) {
    const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.alpha = new THREE.InstancedBufferAttribute(new Float32Array(count), 1);
    this.alpha.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aMark', this.alpha);
    const mat = new THREE.MeshBasicMaterial({
      color,
      alphaMap: map,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    mat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aMark;\nvarying float vMark;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMark = aMark;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vMark;')
        .replace('#include <alphamap_fragment>', '#include <alphamap_fragment>\ndiffuseColor.a *= vMark;');
    };
    mat.customProgramCacheKey = () => 'ground-mark';
    this.mesh = new THREE.InstancedMesh(geo, mat, count);
    this.mesh.name = name;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < count; i++) this.mesh.setMatrixAt(i, this.zero);
    this.born = new Float32Array(count).fill(-1e9);
    this.strength = new Float32Array(count);
  }

  /** Una marca en (x, z), girada `yaw` (adelante: −z), de `w` × `l` m, con fuerza `k` (0..1). */
  add(x: number, z: number, yaw: number, w: number, l: number, k: number, now: number): void {
    if (k <= 0.01) return;
    const i = this.next;
    this.next = (this.next + 1) % this.born.length;
    // Apoyada sobre el suelo como se dibuja, siguiendo su inclinación.
    const e = 0.3;
    const hx = meshHeightAt(x + e, z) - meshHeightAt(x - e, z);
    const hz = meshHeightAt(x, z + e) - meshHeightAt(x, z - e);
    this.n.set(-hx, 2 * e, -hz).normalize();
    this.q.setFromUnitVectors(this.up, this.n).multiply(this.q2.setFromAxisAngle(this.up, yaw));
    this.m.compose(new THREE.Vector3(x, meshHeightAt(x, z) + 0.015, z), this.q, new THREE.Vector3(w, 1, l));
    this.mesh.setMatrixAt(i, this.m);
    this.mesh.instanceMatrix.needsUpdate = true;
    this.born[i] = now;
    this.strength[i] = k;
  }

  /** Por cuadro: se apagan con el tiempo; `erode` (≥ 1) las borra más rápido. */
  update(now: number, erode: number): void {
    const a = this.alpha.array as Float32Array;
    for (let i = 0; i < a.length; i++) {
      const age = (now - this.born[i]) * erode;
      a[i] = age > LIFE ? 0 : this.strength[i] * (1 - THREE.MathUtils.smoothstep(age, LIFE * 0.4, LIFE));
    }
    this.alpha.needsUpdate = true;
  }

  clear(): void {
    this.born.fill(-1e9);
    for (let i = 0; i < this.born.length; i++) this.mesh.setMatrixAt(i, this.zero);
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

/**
 * El surco: una cinta continua detrás de la piedra (un punto cada ~0,3 m),
 * sin tramos superpuestos (se notaban las uniones). Se corta si la piedra se
 * levanta o salta. Cada punto con su edad y su fuerza.
 */
class Ribbon {
  readonly mesh: THREE.Mesh;
  private pos: Float32Array;
  private mark: Float32Array;
  private posAttr: THREE.BufferAttribute;
  private markAttr: THREE.BufferAttribute;
  private born: Float32Array;
  private strength: Float32Array;
  /** 1: este punto sigue al anterior (si no, ahí empieza otro surco). */
  private joined: Uint8Array;
  private n = 0; // puntos escritos (en anillo)
  private geo: THREE.BufferGeometry;

  constructor(private count: number, map: THREE.Texture, color: number) {
    this.pos = new Float32Array(count * 2 * 3);
    this.mark = new Float32Array(count * 2);
    this.born = new Float32Array(count).fill(-1e9);
    this.strength = new Float32Array(count);
    this.joined = new Uint8Array(count);
    const uv = new Float32Array(count * 2 * 2);
    for (let i = 0; i < count; i++) {
      uv.set([0, i * 0.35, 1, i * 0.35], i * 4);
    }
    this.geo = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.markAttr = new THREE.BufferAttribute(this.mark, 1).setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('position', this.posAttr);
    this.geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    this.geo.setAttribute('aMark', this.markAttr);
    this.geo.setIndex(new THREE.BufferAttribute(new Uint32Array(count * 6), 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setDrawRange(0, 0);
    const mat = markMaterial(map, color);
    mat.side = THREE.DoubleSide; // los triángulos van para un lado o el otro según hacia dónde rodó
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.name = 'surco';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
  }

  /** Un punto del surco en (x, z), de ancho `w`, yendo hacia (dx, dz). */
  add(x: number, z: number, dx: number, dz: number, w: number, k: number, joined: boolean, now: number): void {
    const i = this.n % this.count;
    this.n++;
    const l = Math.hypot(dx, dz) || 1;
    const sx = (-dz / l) * w * 0.5, sz = (dx / l) * w * 0.5;
    for (const [j, sgn] of [[0, -1], [1, 1]] as const) {
      const px = x + sx * sgn, pz = z + sz * sgn;
      this.pos.set([px, meshHeightAt(px, pz) + 0.015, pz], (i * 2 + j) * 3);
    }
    this.born[i] = now;
    this.strength[i] = k;
    this.joined[i] = joined ? 1 : 0;
    this.posAttr.needsUpdate = true;
    this.rebuild();
  }

  /** Los triángulos: entre cada punto y el anterior, si siguen juntos. */
  private rebuild(): void {
    const idx = this.geo.index!.array as Uint32Array;
    let c = 0;
    const first = Math.max(0, this.n - this.count);
    for (let k = first + 1; k < this.n; k++) {
      const i = k % this.count, p = (k - 1) % this.count;
      if (!this.joined[i]) continue;
      const a = p * 2, b = p * 2 + 1, d = i * 2, e = i * 2 + 1;
      idx.set([a, d, b, b, d, e], c);
      c += 6;
    }
    this.geo.index!.needsUpdate = true;
    this.geo.setDrawRange(0, c);
  }

  update(now: number): void {
    for (let i = 0; i < this.count; i++) {
      const age = now - this.born[i];
      const a = age > LIFE ? 0 : this.strength[i] * (1 - THREE.MathUtils.smoothstep(age, LIFE * 0.4, LIFE));
      this.mark[i * 2] = this.mark[i * 2 + 1] = a;
    }
    this.markAttr.needsUpdate = true;
  }

  clear(): void {
    this.n = 0;
    this.geo.setDrawRange(0, 0);
  }
}

function markMaterial(map: THREE.Texture, color: number): THREE.MeshBasicMaterial {
  const mat = new THREE.MeshBasicMaterial({
    color,
    alphaMap: map,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aMark;\nvarying float vMark;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMark = aMark;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vMark;')
      .replace('#include <alphamap_fragment>', '#include <alphamap_fragment>\ndiffuseColor.a *= vMark;');
  };
  mat.customProgramCacheKey = () => 'ground-mark';
  return mat;
}

export class GroundMarks {
  readonly group = new THREE.Group();
  private prints = new MarkSet(PRINTS, printTexture(), 0x1a120c, 'pisadas');
  private grooves = new Ribbon(GROOVES, grooveTexture(), 0x160f0a);
  private foot = 0;
  private joined = false;
  private dir = new THREE.Vector2(0, 1);
  private lastRock = new THREE.Vector2(NaN, NaN);
  private time = 0;

  constructor() {
    this.group.add(this.prints.mesh, this.grooves.mesh);
  }

  /** Cuánto se marca el suelo ahí: el tipo de suelo, el barro y la nieve. */
  private markAt(x: number, z: number): number {
    const T = terrain();
    const w = weather();
    const snow = T.snowAt ? T.snowAt(x, z, 0) : 0;
    const base = SURFACE_MARK[surfaceAt(x, z)] ?? 0;
    // Mojado: barro, más hondo; con nieve, siempre se marca.
    return Math.max(base * (0.4 + 0.35 * w.wet), 0.6 * snow);
  }

  /** Un paso: la pisada de un pie y otro, a cada lado. `yaw`: hacia dónde va el cuerpo. */
  step(x: number, z: number, yaw: number): void {
    this.foot = 1 - this.foot;
    const side = this.foot ? 1 : -1;
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);
    const px = x + rx * side * 0.12, pz = z + rz * side * 0.12;
    this.prints.add(px, pz, yaw, 0.12, 0.28, this.markAt(px, pz), this.time);
  }

  /** La piedra: si está apoyada y anduvo ~0,3 m desde la última marca, deja un tramo de surco. */
  rock(x: number, y: number, z: number, radius: number): void {
    const ground = heightAt(x, z);
    if (y - ground > radius + 0.25) {
      this.lastRock.set(NaN, NaN); // en el aire: no marca
      return;
    }
    if (Number.isNaN(this.lastRock.x)) {
      this.lastRock.set(x, z);
      this.joined = false;
      return;
    }
    const dx = x - this.lastRock.x, dz = z - this.lastRock.y;
    const d = Math.hypot(dx, dz);
    if (d < 0.3) return;
    // Saltó (la volvió a poner algo, o cayó): ahí empieza otro surco.
    const joined = this.joined && d < 3;
    // La dirección, promediada con la anterior: en las curvas cerradas la cinta no se retuerce.
    let ux = dx / d, uz = dz / d;
    if (joined) {
      ux += this.dir.x;
      uz += this.dir.y;
    }
    this.dir.set(dx / d, dz / d);
    this.grooves.add(x, z, ux, uz, radius * 0.9, this.markAt(x, z) * 0.8, joined, this.time);
    this.joined = true;
    this.lastRock.set(x, z);
  }

  update(dt: number): void {
    const w = weather();
    // El viento con arena y la lluvia fuerte las borran antes: el tiempo de
    // las marcas corre más rápido.
    const erode = 1 + 4 * w.sandstorm + 1.5 * w.dust + 1.2 * w.rain * (1 - w.wet);
    this.time += dt * erode;
    this.prints.update(this.time, 1);
    this.grooves.update(this.time);
  }

  clear(): void {
    this.prints.clear();
    this.grooves.clear();
    this.lastRock.set(NaN, NaN);
  }
}
