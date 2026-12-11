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
  /** Cuál de los cuatro bollos de la textura es (0..3). */
  kind: number;
  /** m/s²: cuánto lo revuelve el aire (remolinos que no van todos juntos). */
  swirl: number;
}

const VERT = /* glsl */ `
attribute float size;
attribute float alpha;
attribute float heat;
attribute vec3 tint;
attribute float rot;
attribute vec2 look; // cuál de los cuatro bollos, y cuánto vivió (0..1)
uniform float uScale;
uniform float uMaxSize;
uniform vec2 uNear;
varying float vAlpha;
varying float vHeat;
varying vec3 vColor;
varying vec2 vRot;
varying vec2 vCell;
varying float vAge;
varying float vViewZ;
varying float vSize;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  float px = size * uScale / max(0.1, -mv.z);
  // Tope de tamaño en pantalla (lo que pasa pegado a la cámara llenaría la
  // imagen muchas veces: carísimo); lo que se pasa se desvanece en lugar de
  // cortarse.
  gl_PointSize = min(px, uMaxSize);
  // Los muy chicos no desaparecen: se achican hasta un punto y se apagan.
  vAlpha = alpha * clamp(gl_PointSize / 2.0, 0.0, 1.0) * clamp(uMaxSize * 1.6 / max(px, 1.0) - 0.6, 0.0, 1.0);
  // Ni a quemarropa (dentro de la nube no se ve un disco).
  vAlpha *= smoothstep(uNear.x, uNear.y, -mv.z - size * 0.3);
  gl_PointSize = max(gl_PointSize, 2.0);
  vHeat = heat;
  vColor = tint;
  vRot = vec2(cos(rot), sin(rot));
  vCell = vec2(mod(look.x, 2.0), floor(look.x * 0.5)) * 0.5;
  vAge = look.y;
  vViewZ = -mv.z;
  vSize = size;
}`;

const FRAG = /* glsl */ `
uniform vec3 uLight;
uniform float uAdd;
uniform sampler2D uTex;
uniform vec3 uSun;   // hacia el sol, visto desde la cámara
uniform float uSunK; // cuánto llega
varying float vAlpha;
varying float vHeat;
varying vec3 vColor;
varying vec2 vRot;
varying vec2 vCell;
varying float vAge;
varying float vViewZ;
varying float vSize;
uniform sampler2D uDepth; // lo que ya está dibujado (suelo, rocas), sin el humo
uniform vec2 uRes;
uniform vec2 uNF;
uniform float uSoft;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float d = dot(p, p);
  if (d > 1.0) discard;
  // La textura (bollos de humo), girada por partícula.
  vec2 q = vec2(p.x * vRot.x - p.y * vRot.y, p.x * vRot.y + p.y * vRot.x);
  vec4 t = texture2D(uTex, vCell + (q * 0.49 + 0.5) * 0.5);
  float tex = t.a;
  // Con el tiempo se deshace: primero lo fino (los bordes, los surcos), y
  // quedan jirones; no un disco que se borra parejo.
  float er = mix(-0.35, 0.62, vAge);
  tex *= mix(smoothstep(er, er + 0.35, t.b), 1.0, uAdd);
  float a = vAlpha * mix(pow(1.0 - d, 1.6), tex, 0.94 - 0.54 * uAdd);
  // Contra el suelo no se corta en una línea recta: se va apagando a medida
  // que se acerca, como si fuera un bollo (más grueso en el medio). La placa
  // no compara profundidades (depthTest apagado: cortaba justo en el plano del
  // sprite); lo tapado y el fundido salen de acá, y llegan a cero juntos.
  if (uSoft > 0.5) {
    float zb = texture2D(uDepth, gl_FragCoord.xy / uRes).x * 2.0 - 1.0;
    float scene = 2.0 * uNF.x * uNF.y / (uNF.y + uNF.x - zb * (uNF.y - uNF.x));
    float front = vViewZ - 0.5 * vSize * sqrt(1.0 - d) * (0.4 + 0.6 * tex);
    float k = clamp((scene - front) / max(0.05, 0.6 * vSize), 0.0, 1.0);
    a *= k * k * (3.0 - 2.0 * k);
  }
  if (a < 0.004) discard;
  // Luz de arriba: la panza del humo, más oscura (gl_PointCoord.y crece hacia abajo).
  float shade = mix(1.18, 0.62, gl_PointCoord.y) * (0.75 + 0.35 * tex);
  // Y el sol, de su lado: el bulto entero y cada bollo.
  vec2 g = t.rg * 2.0 - 1.0;
  g = vec2(g.x * vRot.x + g.y * vRot.y, -g.x * vRot.y + g.y * vRot.x);
  vec3 n = normalize(vec3(p.x * 0.6 + g.x, -(p.y * 0.6 + g.y), 0.35 + 0.6 * sqrt(1.0 - d)));
  float lit = 0.5 + 0.5 * dot(n, uSun);
  // A contraluz, lo fino se enciende.
  float back = pow(max(0.0, -uSun.z), 3.0) * (1.0 - tex);
  shade *= mix(1.0, 0.62 + 0.76 * lit + 0.5 * back, uSunK);
  vec3 c = mix(vColor * uLight * shade, vColor, uAdd) + vec3(1.0, 0.42, 0.12) * vHeat * (0.6 + 0.6 * tex);
  gl_FragColor = vec4(c, a);
}`;

/**
 * El humo va en su propia capa: post.ts dibuja primero todo lo demás, copia
 * esa profundidad y recién ahí el humo, que la lee para no cortarse contra
 * el suelo.
 */
export const PUFF_LAYER = 4;
/** Lo que comparten todos los humos (lo pone post.ts cada cuadro). */
export const puffDepth = {
  uDepth: { value: null as THREE.Texture | null },
  uRes: { value: new THREE.Vector2(1, 1) },
  uNF: { value: new THREE.Vector2(0.1, 1000) },
  uSoft: { value: 0 },
};
const alive = new Set<Puffs>();
/** ¿Hay humo para dibujar? (si no, post.ts no hace la segunda pasada). */
export function anyPuffs(): boolean {
  for (const p of alive) if (p.count > 0) return true;
  for (const o of alsoSoft) {
    let v: THREE.Object3D | null = o;
    while (v && v.visible) v = v.parent;
    if (!v) return true;
  }
  return false;
}
const alsoSoft = new Set<THREE.Object3D>();
/**
 * Otra cosa que va con el humo, en su pasada (las bocanadas de polvo del
 * viento, world/precip.ts): su material lleva `puffDepth` y depthTest apagado,
 * y decide en el shader qué le tapa el suelo.
 */
export function drawWithPuffs(o: THREE.Object3D): void {
  o.layers.set(PUFF_LAYER);
  alsoSoft.add(o);
}

/** El sol sobre el humo, igual para todos (world/weatherFx.ts): hacia dónde está (mundo) y cuánto llega (0..1). */
export const puffSun = { dir: new THREE.Vector3(0, 1, 0), k: 0 };

/**
 * Cuatro bollos de humo distintos (2 × 2). En rojo y verde, el relieve (para
 * que el sol le marque los bollos); en azul, por dónde se deshace primero; en
 * el alfa, cuánto tapa.
 */
let puffTex: THREE.Texture | null = null;
function puffTexture(): THREE.Texture {
  if (puffTex) return puffTex;
  const N = 128, S = N * 2;
  const v = (x: number, y: number) => {
    const h = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
    return h - Math.floor(h);
  };
  const noise = (x: number, y: number) => {
    const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
    const sx = xf * xf * (3 - 2 * xf), sy = yf * yf * (3 - 2 * yf);
    const a = v(xi, yi), b = v(xi + 1, yi), c = v(xi, yi + 1), d = v(xi + 1, yi + 1);
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  };
  const fbm = (x: number, y: number) => 0.5 * noise(x, y) + 0.27 * noise(x * 2.1 + 5, y * 2.1) + 0.15 * noise(x * 4.3, y * 4.3 + 9) + 0.08 * noise(x * 8.7 + 2, y * 8.7);
  // Bollos: ruido plegado (panzas redondas, surcos finos entre una y otra).
  const billow = (x: number, y: number) =>
    1 - (0.6 * Math.abs(2 * noise(x, y) - 1) + 0.28 * Math.abs(2 * noise(x * 2.2 + 3, y * 2.2) - 1) + 0.12 * Math.abs(2 * noise(x * 4.6, y * 4.6 + 8) - 1));
  const data = new Uint8Array(S * S * 4);
  const h = new Float32Array(N * N);
  for (let k = 0; k < 4; k++) {
    const ox = 17 + k * 31.7, oy = 5 + k * 53.3;
    const at = (x: number, y: number) => ((k >> 1) * N + y) * S * 4 + ((k & 1) * N + x) * 4;
    for (let y = 0; y < N; y++)
      for (let x = 0; x < N; x++) {
        const u = ((x + 0.5) / N) * 2 - 1, w = ((y + 0.5) / N) * 2 - 1;
        // El ruido, corrido por otro ruido: volutas en vez de manchas.
        const wx = fbm(u * 1.7 + ox, w * 1.7 + oy) - 0.5, wy = fbm(u * 1.7 + oy, w * 1.7 + ox + 4) - 0.5;
        const puff = billow(u * 2.1 + ox + wx * 1.6, w * 2.1 + oy + wy * 1.6);
        // El borde, mordido por el mismo ruido: nunca un círculo.
        const r = Math.hypot(u + wx * 0.45, w + wy * 0.45);
        const body = 1 - THREE.MathUtils.smoothstep(r + (0.6 - puff) * 0.5, 0.12, 0.86);
        const rim = Math.min(1, Math.max(0, 1 - Math.hypot(u, w)) * 4);
        const a = Math.min(1, body * (0.6 + 0.6 * puff)) * rim;
        h[y * N + x] = puff * 0.55 + body * 0.75;
        const i = at(x, y);
        data[i + 2] = Math.round(255 * Math.min(1, Math.max(0, 0.6 * puff + 0.55 * body - 0.1)));
        data[i + 3] = Math.round(255 * a);
      }
    for (let y = 0; y < N; y++)
      for (let x = 0; x < N; x++) {
        const H = (a: number, b: number) => h[Math.min(N - 1, Math.max(0, b)) * N + Math.min(N - 1, Math.max(0, a))];
        const gx = (H(x - 2, y) - H(x + 2, y)) * 3.2, gy = (H(x, y - 2) - H(x, y + 2)) * 3.2;
        const i = at(x, y);
        data[i] = Math.round(127.5 + 127.5 * Math.min(1, Math.max(-1, gx)));
        data[i + 1] = Math.round(127.5 + 127.5 * Math.min(1, Math.max(-1, gy)));
      }
  }
  puffTex = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
  puffTex.magFilter = THREE.LinearFilter;
  puffTex.minFilter = THREE.LinearMipmapLinearFilter;
  puffTex.generateMipmaps = true;
  puffTex.needsUpdate = true;
  return puffTex;
}

const _sun = new THREE.Vector3();
const _camQ = new THREE.Quaternion();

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
  private look: Float32Array;
  private mat: THREE.ShaderMaterial;
  private fade: number;
  readonly max: number;

  /** `near`: m de la cámara entre los que se desvanece (a quemarropa no se ve un disco). */
  constructor(max: number, additive: boolean, near: [number, number] = [0.4, 2.5]) {
    this.max = max;
    this.fade = additive ? 1.3 : 0.95;
    this.pos = new Float32Array(max * 3);
    this.size = new Float32Array(max);
    this.alpha = new Float32Array(max);
    this.heat = new Float32Array(max);
    this.tint = new Float32Array(max * 3);
    this.rot = new Float32Array(max);
    this.look = new Float32Array(max * 2);
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('size', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('alpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('heat', new THREE.BufferAttribute(this.heat, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('tint', new THREE.BufferAttribute(this.tint, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('rot', new THREE.BufferAttribute(this.rot, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('look', new THREE.BufferAttribute(this.look, 2).setUsage(THREE.DynamicDrawUsage));
    this.geo.setDrawRange(0, 0);
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        uScale: { value: 500 },
        uMaxSize: { value: 400 },
        uNear: { value: new THREE.Vector2(...near) },
        uLight: { value: new THREE.Color(1, 1, 1) },
        uAdd: { value: additive ? 1 : 0 },
        uTex: { value: puffTexture() },
        uSun: { value: new THREE.Vector3(0, 1, 0) },
        uSunK: { value: 0 },
        ...puffDepth,
      },
      transparent: true,
      depthWrite: false,
      // Solo se dibuja en la pasada aparte de post.ts, que le pasa la
      // profundidad (uSoft = 1): ahí el shader decide qué tapa el suelo.
      depthTest: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      fog: false,
    });
    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 3 : 2;
    this.points.layers.set(PUFF_LAYER);
    alive.add(this);
  }

  get count(): number {
    return this.list.length;
  }

  add(p: Partial<Puff> & { x: number; y: number; z: number; life: number; size0: number }): void {
    // Lleno: se reemplaza la más vieja (sin correr toda la lista).
    const q: Puff = {
      vx: 0, vy: 0, vz: 0, age: 0, size1: p.size0, alpha: 1, r: 1, g: 1, b: 1, heat: 0, heatLife: 1, drag: 0, grav: 0,
      rot: Math.random() * Math.PI * 2, spin: (Math.random() - 0.5) * 0.5, kind: Math.floor(Math.random() * 4), swirl: 0, ...p,
    };
    if (this.list.length >= this.max) {
      let old = 0;
      for (let i = 1; i < this.list.length; i++) if (this.list[i].age / this.list[i].life > this.list[old].age / this.list[old].life) old = i;
      this.list[old] = q;
    } else this.list.push(q);
  }

  /** Luz del lugar para el humo (el color de la niebla, más o menos). */
  setLight(c: THREE.Color): void {
    (this.mat.uniforms.uLight.value as THREE.Color).copy(c);
  }

  update(dt: number, cam: THREE.PerspectiveCamera, viewHeight: number, wind: { x: number; z: number }): void {
    this.mat.uniforms.uScale.value = viewHeight / (2 * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2));
    this.mat.uniforms.uMaxSize.value = viewHeight * 0.45;
    // (La cámara todavía puede no tener puesta su matriz de este cuadro.)
    (this.mat.uniforms.uSun.value as THREE.Vector3).copy(_sun.copy(puffSun.dir).applyQuaternion(_camQ.copy(cam.quaternion).invert()));
    this.mat.uniforms.uSunK.value = puffSun.k;
    let n = 0;
    const list = this.list;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      p.age += dt;
      if (p.age >= p.life) continue;
      p.rot += p.spin * dt;
      const k = Math.exp(-p.drag * dt);
      p.vx = wind.x + (p.vx - wind.x) * k;
      p.vz = wind.z + (p.vz - wind.z) * k;
      p.vy = p.vy * k - 9.81 * p.grav * dt;
      if (p.swirl > 0) {
        const a = p.x * 0.9 + p.kind * 1.7 + p.age * 1.3, c = p.z * 0.9 - p.kind * 2.3 + p.age * 1.1;
        p.vx += Math.sin(c + p.y) * p.swirl * dt;
        p.vy += Math.sin(a + c) * 0.5 * p.swirl * dt;
        p.vz += Math.cos(a - p.y) * p.swirl * dt;
      }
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
      // Aparece rápido, se va despacio (el humo además se deshace en jirones: ver FRAG).
      this.alpha[n] = p.alpha * Math.min(1, f * 12) * (1 - f) ** this.fade;
      this.heat[n] = p.heat * Math.max(0, 1 - p.age / p.heatLife) ** 2;
      this.tint[n * 3] = p.r;
      this.tint[n * 3 + 1] = p.g;
      this.tint[n * 3 + 2] = p.b;
      this.rot[n] = p.rot;
      this.look[n * 2] = p.kind;
      this.look[n * 2 + 1] = f;
      n++;
    }
    list.length = n;
    this.geo.setDrawRange(0, n);
    for (const name of ['position', 'size', 'alpha', 'heat', 'tint', 'rot', 'look']) this.geo.getAttribute(name).needsUpdate = true;
  }

  clear(): void {
    this.list = [];
    this.geo.setDrawRange(0, 0);
  }

  dispose(): void {
    alive.delete(this);
    this.geo.dispose();
    this.mat.dispose();
  }
}
