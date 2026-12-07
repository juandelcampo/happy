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
  /** Ángulo de la textura y cuánto gira (rad/s): que no se vean iguales. */
  rot: number;
  spin: number;
  /** Cuánto la lleva el viento (cada una distinto: la estela se deshace en vez de viajar entera). */
  wk?: number;
}

const VERT = /* glsl */ `
attribute float size;
attribute float alpha;
attribute float heat;
attribute vec3 tint;
attribute float rot;
uniform float uScale;
uniform float uMaxSize;
varying float vAlpha;
varying float vHeat;
varying vec3 vColor;
varying vec2 vRot;
varying float vDist;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vDist = -mv.z;
  gl_Position = projectionMatrix * mv;
  float px = size * uScale / max(0.1, -mv.z);
  // Tope de tamaño en pantalla (lo que pasa pegado a la cámara llenaría la
  // imagen muchas veces: carísimo); lo que se pasa se desvanece en lugar de
  // cortarse.
  gl_PointSize = min(px, uMaxSize);
  // Los muy chicos no desaparecen: se achican hasta un punto y se apagan.
  vAlpha = alpha * clamp(gl_PointSize / 2.0, 0.0, 1.0) * clamp(uMaxSize * 1.6 / max(px, 1.0) - 0.6, 0.0, 1.0);
  // Ni a quemarropa (dentro de la nube no se ve un disco).
  vAlpha *= smoothstep(0.4, 2.5, -mv.z - size * 0.3);
  gl_PointSize = max(gl_PointSize, 2.0);
  vHeat = heat;
  vColor = tint;
  vRot = vec2(cos(rot), sin(rot));
}`;

const FRAG = /* glsl */ `
uniform vec3 uLight;
uniform float uAdd;
uniform sampler2D uTex;
uniform vec3 uFog;   // el aire del lugar (el color de la niebla)
uniform float uFogK; // 1/m: cuánto aire hay
uniform float uTone; // cuánto toma el humo el color del aire (la tormenta lo tiñe todo)
varying float vDist;
varying float vAlpha;
varying float vHeat;
varying vec3 vColor;
varying vec2 vRot;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float d = dot(p, p);
  if (d > 1.0) discard;
  // La textura (bollos de humo), girada por partícula.
  vec2 q = vec2(p.x * vRot.x - p.y * vRot.y, p.x * vRot.y + p.y * vRot.x);
  float tex = texture2D(uTex, q * 0.5 + 0.5).a;
  float a = vAlpha * mix(pow(1.0 - d, 1.6), tex, 0.85 - 0.45 * uAdd);
  if (a < 0.004) discard;
  // Luz de arriba: la panza del humo, más oscura (gl_PointCoord.y crece hacia abajo).
  float shade = mix(1.18, 0.62, gl_PointCoord.y) * (0.75 + 0.35 * tex);
  // El humo es del aire en que está: toma su color (con su sombra y su luz).
  vec3 base = mix(vColor * uLight, uFog * (0.85 + 0.35 * dot(vColor, vec3(0.33))), uTone) * shade;
  vec3 c = mix(base, vColor, uAdd) + vec3(1.0, 0.42, 0.12) * vHeat * (0.6 + 0.6 * tex);
  // Y se pierde en él con la distancia (el fuego, sumado, se apaga).
  float f = 1.0 - exp(-vDist * uFogK);
  c = uAdd > 0.5 ? c * (1.0 - f) : mix(c, uFog, f);
  gl_FragColor = vec4(c, a);
}`;

/** Un bollo de humo: varias manchas blandas y un ruido fino, en el alfa. */
let puffTex: THREE.Texture | null = null;
function puffTexture(): THREE.Texture {
  if (puffTex) return puffTex;
  const N = 128;
  const c = document.createElement('canvas');
  c.width = c.height = N;
  const g = c.getContext('2d')!;
  let seed = 9;
  const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  g.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 22; i++) {
    const a = r() * Math.PI * 2, d = Math.sqrt(r()) * N * 0.24;
    const x = N / 2 + Math.cos(a) * d, y = N / 2 + Math.sin(a) * d;
    const rad = N * (0.12 + r() * 0.16);
    const gr = g.createRadialGradient(x, y, 0, x, y, rad);
    gr.addColorStop(0, 'rgba(255,255,255,0.32)');
    gr.addColorStop(0.6, 'rgba(255,255,255,0.12)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, N, N);
  }
  // Ruido fino y caída hacia el borde.
  const img = g.getImageData(0, 0, N, N);
  const v = (x: number, y: number) => {
    const h = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
    return h - Math.floor(h);
  };
  const noise = (x: number, y: number) => {
    const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
    const sx = xf * xf * (3 - 2 * xf), sy = yf * yf * (3 - 2 * yf);
    const a = v(xi, yi), b = v(xi + 1, yi), cc = v(xi, yi + 1), dd = v(xi + 1, yi + 1);
    return a + (b - a) * sx + (cc - a) * sy + (a - b - cc + dd) * sx * sy;
  };
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const i = (y * N + x) * 4;
      const dx = (x + 0.5) / N * 2 - 1, dy = (y + 0.5) / N * 2 - 1;
      const edge = Math.max(0, 1 - Math.hypot(dx, dy));
      const n = 0.55 * noise(x / 9, y / 9) + 0.3 * noise(x / 4.5 + 7, y / 4.5) + 0.15 * noise(x / 2.2, y / 2.2 + 3);
      const base = Math.min(1, img.data[i] / 255 * 1.25);
      const a = Math.min(1, base * (0.55 + 0.75 * n)) * Math.min(1, edge * 2.2);
      img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
      img.data[i + 3] = Math.round(a * 255);
    }
  g.putImageData(img, 0, 0);
  puffTex = new THREE.CanvasTexture(c);
  return puffTex;
}

export class Puffs {
  readonly points: THREE.Points;
  private list: Puff[] = [];
  private geo = new THREE.BufferGeometry();
  private pos: Float32Array;
  private size: Float32Array;
  private alpha: Float32Array;
  private heat: Float32Array;
  private tint: Float32Array;
  private rot: Float32Array;
  private mat: THREE.ShaderMaterial;

  constructor(readonly max: number, additive: boolean) {
    this.pos = new Float32Array(max * 3);
    this.size = new Float32Array(max);
    this.alpha = new Float32Array(max);
    this.heat = new Float32Array(max);
    this.tint = new Float32Array(max * 3);
    this.rot = new Float32Array(max);
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('size', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('alpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('heat', new THREE.BufferAttribute(this.heat, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('tint', new THREE.BufferAttribute(this.tint, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('rot', new THREE.BufferAttribute(this.rot, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setDrawRange(0, 0);
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        uScale: { value: 500 },
        uMaxSize: { value: 400 },
        uLight: { value: new THREE.Color(1, 1, 1) },
        uAdd: { value: additive ? 1 : 0 },
        uTex: { value: puffTexture() },
        uFog: { value: new THREE.Color(0.5, 0.5, 0.5) },
        uFogK: { value: 0 },
        uTone: { value: 0 },
      },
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
    // Lleno: se reemplaza la más vieja (sin correr toda la lista).
    const q: Puff = {
      vx: 0, vy: 0, vz: 0, age: 0, size1: p.size0, alpha: 1, r: 1, g: 1, b: 1, heat: 0, heatLife: 1, drag: 0, grav: 0,
      rot: Math.random() * Math.PI * 2, spin: (Math.random() - 0.5) * 0.5, wk: 0.45 + 1.1 * Math.random(), ...p,
    };
    if (this.list.length >= this.max) {
      let old = 0;
      for (let i = 1; i < this.list.length; i++) if (this.list[i].age / this.list[i].life > this.list[old].age / this.list[old].life) old = i;
      this.list[old] = q;
    } else this.list.push(q);
  }

  /** El aire en que está: su color, cuánto hay (1/m) y cuánto tiñe al humo (0..1). */
  setAir(fog: THREE.Color, k: number, tone: number): void {
    (this.mat.uniforms.uFog.value as THREE.Color).copy(fog);
    this.mat.uniforms.uFogK.value = k;
    this.mat.uniforms.uTone.value = tone;
  }

  /** Luz del lugar para el humo (el color de la niebla, más o menos). */
  setLight(c: THREE.Color): void {
    (this.mat.uniforms.uLight.value as THREE.Color).copy(c);
  }

  update(dt: number, cam: THREE.PerspectiveCamera, viewHeight: number, wind: { x: number; z: number }): void {
    this.mat.uniforms.uScale.value = viewHeight / (2 * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2));
    this.mat.uniforms.uMaxSize.value = viewHeight * 0.45;
    let n = 0;
    const list = this.list;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      p.age += dt;
      if (p.age >= p.life) continue;
      p.rot += p.spin * dt;
      const k = Math.exp(-p.drag * dt);
      // Cada una a su viento, y más arriba sopla más (la estela se tuerce y
      // se deshilacha); un poco de remolino.
      const wk = (p.wk ?? 1) * (1 + Math.max(0, p.y) / 300);
      p.vx = wind.x * wk + (p.vx - wind.x * wk) * k + (Math.random() - 0.5) * 3 * dt * Math.hypot(wind.x, wind.z);
      p.vz = wind.z * wk + (p.vz - wind.z * wk) * k + (Math.random() - 0.5) * 3 * dt * Math.hypot(wind.x, wind.z);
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
      list[n] = p;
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
      this.rot[n] = p.rot;
      n++;
    }
    list.length = n;
    this.geo.setDrawRange(0, n);
    for (const name of ['position', 'size', 'alpha', 'heat', 'tint', 'rot']) this.geo.getAttribute(name).needsUpdate = true;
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
