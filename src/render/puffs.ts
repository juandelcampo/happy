// Partículas blandas: fuego, humo, polvo y brasas (meteor.ts). Puntos del
// tamaño que tienen en el mundo, discos difusos, actualizados en la CPU
// (son pocos cientos). Dos mezclas: sumada (fuego, que ilumina) y normal
// (humo y polvo, que tapan).

import * as THREE from 'three';

export interface Puff {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  age: number;
  life: number;
  size0: number;
  size1: number;
  alpha: number;
  /** Color propio (lineal), multiplicado por la luz del lugar (humo) o tal cual (fuego). */
  r: number; g: number; b: number;
  /** Brillo propio (brasa, humo recién salido del fuego): se apaga en `heatLife` s. */
  heat: number;
  heatLife: number;
  /** Frenado del aire (1/s) y cuánto lo tira la gravedad (1 = caída libre). */
  drag: number;
  grav: number;
  /** Se apoya en el suelo (no lo atraviesa). */
  ground?: (x: number, z: number) => number;
}

const VERT = /* glsl */ `
attribute float size;
attribute float alpha;
attribute float heat;
attribute vec3 tint;
uniform float uScale;
varying float vAlpha;
varying float vHeat;
varying vec3 vColor;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp(size * uScale / max(0.1, -mv.z), 0.0, 1024.0);
  // Los muy chicos no desaparecen: se achican hasta un punto y se apagan.
  vAlpha = alpha * clamp(gl_PointSize / 2.0, 0.0, 1.0);
  gl_PointSize = max(gl_PointSize, 2.0);
  vHeat = heat;
  vColor = tint;
}`;

const FRAG = /* glsl */ `
uniform vec3 uLight;
uniform float uAdd;
varying float vAlpha;
varying float vHeat;
varying vec3 vColor;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float d = dot(p, p);
  if (d > 1.0) discard;
  float a = vAlpha * pow(1.0 - d, 1.6);
  vec3 c = mix(vColor * uLight, vColor, uAdd) + vec3(1.0, 0.42, 0.12) * vHeat;
  gl_FragColor = vec4(c, a);
}`;

export class Puffs {
  readonly points: THREE.Points;
  private list: Puff[] = [];
  private geo = new THREE.BufferGeometry();
  private pos: Float32Array;
  private size: Float32Array;
  private alpha: Float32Array;
  private heat: Float32Array;
  private tint: Float32Array;
  private mat: THREE.ShaderMaterial;

  constructor(readonly max: number, additive: boolean) {
    this.pos = new Float32Array(max * 3);
    this.size = new Float32Array(max);
    this.alpha = new Float32Array(max);
    this.heat = new Float32Array(max);
    this.tint = new Float32Array(max * 3);
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('size', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('alpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('heat', new THREE.BufferAttribute(this.heat, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('tint', new THREE.BufferAttribute(this.tint, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setDrawRange(0, 0);
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: { uScale: { value: 500 }, uLight: { value: new THREE.Color(1, 1, 1) }, uAdd: { value: additive ? 1 : 0 } },
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      fog: false,
    });
    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 3 : 2;
  }

  get count(): number {
    return this.list.length;
  }

  add(p: Partial<Puff> & { x: number; y: number; z: number; life: number; size0: number }): void {
    if (this.list.length >= this.max) this.list.shift();
    this.list.push({
      vx: 0, vy: 0, vz: 0, age: 0, size1: p.size0, alpha: 1, r: 1, g: 1, b: 1, heat: 0, heatLife: 1, drag: 0, grav: 0, ...p,
    });
  }

  /** Luz del lugar para el humo (el color de la niebla, más o menos). */
  setLight(c: THREE.Color): void {
    (this.mat.uniforms.uLight.value as THREE.Color).copy(c);
  }

  update(dt: number, cam: THREE.PerspectiveCamera, viewHeight: number, wind: { x: number; z: number }): void {
    this.mat.uniforms.uScale.value = viewHeight / (2 * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2));
    let n = 0;
    const keep: Puff[] = [];
    for (const p of this.list) {
      p.age += dt;
      if (p.age >= p.life) continue;
      const k = Math.exp(-p.drag * dt);
      p.vx = wind.x + (p.vx - wind.x) * k;
      p.vz = wind.z + (p.vz - wind.z) * k;
      p.vy = p.vy * k - 9.81 * p.grav * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.ground) {
        const gy = p.ground(p.x, p.z) + p.size0 * 0.3;
        if (p.y < gy) {
          p.y = gy;
          p.vy = Math.abs(p.vy) * 0.2;
          p.vx *= 0.5;
          p.vz *= 0.5;
        }
      }
      keep.push(p);
      const f = p.age / p.life;
      this.pos[n * 3] = p.x;
      this.pos[n * 3 + 1] = p.y;
      this.pos[n * 3 + 2] = p.z;
      this.size[n] = p.size0 + (p.size1 - p.size0) * Math.sqrt(f);
      // Aparece rápido, se va despacio.
      this.alpha[n] = p.alpha * Math.min(1, f * 12) * (1 - f) ** 1.3;
      this.heat[n] = p.heat * Math.max(0, 1 - p.age / p.heatLife) ** 2;
      this.tint[n * 3] = p.r;
      this.tint[n * 3 + 1] = p.g;
      this.tint[n * 3 + 2] = p.b;
      n++;
    }
    this.list = keep;
    this.geo.setDrawRange(0, n);
    for (const name of ['position', 'size', 'alpha', 'heat', 'tint']) this.geo.getAttribute(name).needsUpdate = true;
  }

  clear(): void {
    this.list = [];
    this.geo.setDrawRange(0, 0);
  }

  dispose(): void {
    this.geo.dispose();
    this.mat.dispose();
  }
}
