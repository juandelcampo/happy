// Lluvia, salpicaduras y nieve. Todo se mueve en la placa de video: un lote
// fijo de partículas en una caja que envuelve a la cámara, sin física.
//
// - Nada sale de adentro de la montaña: una imagen chica de alturas del
//   terreno alrededor de la cámara (se rehace de a poco al moverse) le dice
//   a cada partícula dónde está el suelo; lo que queda debajo no se dibuja.
// - Gotas: tiras con grosor, la punta clara y la cola transparente; cada una
//   con su largo, grosor y brillo. Cerca de la cámara se desvanecen.
// - Salpicaduras: destellos cortos sobre el suelo, donde pega la lluvia.
// - Copos: de tamaños variados y con tope (uno pegado a la cámara no se
//   vuelve una bola), con un remolino irregular; se apagan al tocar el suelo.

import * as THREE from 'three';
import { heightAt } from './terrain.ts';

const DROPS = 9000;
const SPLASHES = 1600;
const FLAKES = 6000;
const BOX = new THREE.Vector3(36, 24, 36); // caja alrededor de la cámara (m)
const HMAP = 64; // celdas de la imagen de alturas
const HSIZE = 44; // m que cubre

/** Funciones comunes de los shaders: azar y altura del suelo. */
const common = /* glsl */ `
uniform sampler2D hmap;
uniform vec2 hOrigin;   // centro de la imagen de alturas (mundo, xz)
uniform float hSize;
float hash1(float n) { return fract(sin(n) * 43758.5453); }
float ground(vec2 xz) {
  vec2 uv = (xz - hOrigin) / hSize + 0.5;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return -1e5;
  return texture2D(hmap, uv).r;
}
// En loop dentro de la caja, siempre alrededor de la cámara.
vec3 wrap(vec3 p, vec3 center, vec3 box) {
  return mod(p - center + box * 0.5, box) - box * 0.5 + center;
}
// Se desvanece hacia los bordes de la caja (no hay corte).
float edgeFade(vec3 p, vec3 center, vec3 box) {
  vec3 d = (p - center) / (box * 0.5);
  return 1.0 - smoothstep(0.65, 1.0, max(length(d.xz), abs(d.y)));
}`;

const rainVert = /* glsl */ `
attribute vec3 seed;     // posición dentro de la caja (0..1)
attribute vec2 corner;   // x: costado (−1, 1); y: 0 cola, 1 punta
uniform float time;
uniform vec3 box;
uniform vec3 center;
uniform vec2 wind;
uniform float fall;
uniform float len;
uniform float width;
varying vec2 vUv;
varying float vAlpha;
${common}
void main() {
  float id = dot(seed, vec3(12.9898, 78.233, 37.719));
  float h1 = hash1(id), h2 = hash1(id + 1.3), h3 = hash1(id + 2.7), h4 = hash1(id + 4.1);
  vec3 vel = vec3(wind.x, -fall * (0.85 + 0.3 * h1), wind.y);
  vec3 head = wrap(seed * box + vel * time, center, box);
  vec3 dir = normalize(vel);
  float L = len * (0.6 + 0.8 * h2);
  vec3 pos = head - dir * L * (1.0 - corner.y);
  vec3 toCam = normalize(cameraPosition - pos);
  vec3 side = normalize(cross(dir, toCam));
  pos += side * corner.x * width * (0.6 + 0.9 * h3);
  float dCam = distance(pos, cameraPosition);
  float near = smoothstep(0.8, 2.5, dCam);           // pegada a la cámara: no
  float under = smoothstep(-0.05, 0.08, pos.y - ground(pos.xz)); // bajo el suelo: no
  vAlpha = edgeFade(head, center, box) * near * under * (0.45 + 0.55 * h4);
  vUv = corner;
  gl_Position = projectionMatrix * viewMatrix * vec4(pos, 1.0);
}`;
const rainFrag = /* glsl */ `
uniform float opacity;
uniform vec3 color;
varying vec2 vUv;
varying float vAlpha;
void main() {
  float a = pow(vUv.y, 1.6) * (1.0 - abs(vUv.x)); // punta clara, cola y bordes transparentes
  gl_FragColor = vec4(color, opacity * vAlpha * a);
}`;

const splashVert = /* glsl */ `
attribute vec3 seed;
uniform float time;
uniform vec3 center;
uniform float radius;
uniform float rate;
varying float vLife;
varying float vAlpha;
${common}
void main() {
  float id = dot(seed, vec3(12.9898, 78.233, 37.719));
  // Cada salpicadura vuelve a aparecer en otro lugar cada ciclo.
  float t = time * rate * (0.7 + 0.6 * hash1(id)) + hash1(id + 9.1);
  float cycle = floor(t);
  vLife = fract(t);
  float a = hash1(id + cycle * 1.7) * 6.2832;
  float r = sqrt(hash1(id + cycle * 3.1)) * radius;
  vec2 xz = center.xz + vec2(cos(a), sin(a)) * r;
  vec3 p = vec3(xz.x, ground(xz) + 0.03, xz.y);
  float dCam = distance(p, cameraPosition);
  vAlpha = (1.0 - smoothstep(radius * 0.6, radius, r)) * step(-1e4, p.y) * smoothstep(0.5, 1.5, dCam);
  vec4 mv = viewMatrix * vec4(p, 1.0);
  gl_PointSize = clamp(55.0 * (0.5 + vLife) / max(0.5, -mv.z), 1.0, 9.0);
  gl_Position = projectionMatrix * mv;
}`;
const splashFrag = /* glsl */ `
uniform float opacity;
uniform vec3 color;
varying float vLife;
varying float vAlpha;
void main() {
  if (vLife > 0.3) discard; // dura un instante
  // Una gotita que salta: mancha chica y blanda, más alta que ancha al
  // principio y aplastada al final.
  vec2 c = gl_PointCoord - 0.5;
  float k = vLife / 0.3;
  c.y = (c.y + 0.15 * (1.0 - k)) * mix(0.8, 2.0, k);
  c.x *= mix(1.6, 1.0, k);
  float a = smoothstep(0.45, 0.05, length(c));
  gl_FragColor = vec4(color, opacity * vAlpha * a * (1.0 - k));
}`;

const snowVert = /* glsl */ `
attribute vec3 seed;
uniform float time;
uniform vec3 box;
uniform vec3 center;
uniform vec2 wind;
varying float vAlpha;
${common}
void main() {
  float id = dot(seed, vec3(12.9898, 78.233, 37.719));
  float h1 = hash1(id), h2 = hash1(id + 1.3), h3 = hash1(id + 2.7);
  float fallV = 0.7 + 0.7 * h1;
  vec3 p = seed * box + vec3(wind.x * (0.6 + 0.4 * h2), -fallV, wind.y * (0.6 + 0.4 * h2)) * time;
  // Remolino irregular: cada copo con su ritmo.
  p.x += sin(time * (0.6 + h2) + h3 * 40.0) * 0.5 + sin(time * 1.7 + h1 * 17.0) * 0.15;
  p.z += cos(time * (0.5 + h3) + h1 * 40.0) * 0.5 + cos(time * 2.1 + h2 * 13.0) * 0.15;
  p.y += sin(time * 0.9 + h2 * 30.0) * 0.12;
  p = wrap(p, center, box);
  float dCam = distance(p, cameraPosition);
  float under = smoothstep(0.0, 0.25, p.y - ground(p.xz));
  vAlpha = edgeFade(p, center, box) * smoothstep(0.4, 1.6, dCam) * under * (0.55 + 0.45 * h3);
  vec4 mv = viewMatrix * vec4(p, 1.0);
  // Tamaño según la distancia, con tope: de 2 a 9 px.
  gl_PointSize = clamp((14.0 + 22.0 * h2) / max(0.5, -mv.z), 1.5, 9.0);
  gl_Position = projectionMatrix * mv;
}`;
const snowFrag = /* glsl */ `
uniform float opacity;
varying float vAlpha;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c);
  float a = smoothstep(0.5, 0.15, d);
  gl_FragColor = vec4(vec3(0.96, 0.97, 1.0), opacity * vAlpha * a);
}`;

function seeds(n: number, perVertex: number): Float32Array {
  const a = new Float32Array(n * perVertex * 3);
  for (let i = 0; i < n; i++) {
    const x = Math.random(), y = Math.random(), z = Math.random();
    for (let v = 0; v < perVertex; v++) a.set([x, y, z], (i * perVertex + v) * 3);
  }
  return a;
}

export class Precipitation {
  readonly group = new THREE.Group();
  private rain: THREE.Mesh;
  private splash: THREE.Points;
  private snow: THREE.Points;
  private mats: THREE.ShaderMaterial[] = [];
  // Imagen de alturas: se rehace de a poco (unas filas por cuadro) al moverse.
  private hdata = new Float32Array(HMAP * HMAP);
  private hback = new Float32Array(HMAP * HMAP);
  private htex: THREE.DataTexture;
  private hOrigin = new THREE.Vector2(1e9, 1e9);
  private building: { x: number; z: number; row: number } | null = null;

  constructor() {
    this.htex = new THREE.DataTexture(this.hdata, HMAP, HMAP, THREE.RedFormat, THREE.FloatType);
    this.htex.magFilter = this.htex.minFilter = THREE.NearestFilter;
    this.htex.needsUpdate = true;
    const shared = () => ({
      time: { value: 0 },
      box: { value: BOX.clone() },
      center: { value: new THREE.Vector3() },
      wind: { value: new THREE.Vector2() },
      opacity: { value: 0 },
      hmap: { value: this.htex },
      hOrigin: { value: new THREE.Vector2(1e9, 1e9) },
      hSize: { value: HSIZE },
    });
    const mat = (vertexShader: string, fragmentShader: string, extra: Record<string, THREE.IUniform>) => {
      const m = new THREE.ShaderMaterial({
        vertexShader,
        fragmentShader,
        uniforms: { ...shared(), ...extra },
        transparent: true,
        depthWrite: false,
      });
      this.mats.push(m);
      return m;
    };

    // Gotas: un rectángulo (dos triángulos) por gota.
    const rg = new THREE.BufferGeometry();
    rg.setAttribute('seed', new THREE.BufferAttribute(seeds(DROPS, 4), 3));
    const corner = new Float32Array(DROPS * 8);
    const idx = new Uint32Array(DROPS * 6);
    for (let i = 0; i < DROPS; i++) {
      corner.set([-1, 0, 1, 0, 1, 1, -1, 1], i * 8);
      const v = i * 4;
      idx.set([v, v + 1, v + 2, v, v + 2, v + 3], i * 6);
    }
    rg.setAttribute('corner', new THREE.BufferAttribute(corner, 2));
    rg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(DROPS * 12), 3));
    rg.setIndex(new THREE.BufferAttribute(idx, 1));
    this.rain = new THREE.Mesh(
      rg,
      mat(rainVert, rainFrag, {
        fall: { value: 15 },
        len: { value: 0.75 },
        width: { value: 0.011 },
        color: { value: new THREE.Color(0xd2dae2) },
      }),
    );

    const sp = new THREE.BufferGeometry();
    sp.setAttribute('seed', new THREE.BufferAttribute(seeds(SPLASHES, 1), 3));
    sp.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SPLASHES * 3), 3));
    this.splash = new THREE.Points(
      sp,
      mat(splashVert, splashFrag, { radius: { value: 14 }, rate: { value: 2.2 }, color: { value: new THREE.Color(0xdde4ea) } }),
    );

    const sg = new THREE.BufferGeometry();
    sg.setAttribute('seed', new THREE.BufferAttribute(seeds(FLAKES, 1), 3));
    sg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(FLAKES * 3), 3));
    this.snow = new THREE.Points(sg, mat(snowVert, snowFrag, {}));

    for (const o of [this.rain, this.splash, this.snow]) {
      o.frustumCulled = false;
      o.visible = false;
      this.group.add(o);
    }
  }

  /** Por cuadro: cuánto llueve y nieva, el viento y la cámara. */
  update(rain: number, snow: number, wind: THREE.Vector2, time: number, cam: THREE.Vector3): void {
    this.updateHeights(cam, rain > 0.01 || snow > 0.01);
    for (const m of this.mats) {
      const u = m.uniforms;
      u.time.value = time;
      u.center.value.copy(cam);
      u.wind.value.copy(wind);
      u.hOrigin.value.copy(this.hOrigin);
    }
    const show = (o: THREE.Mesh | THREE.Points, amount: number, count: number, per: number, opacity: number) => {
      o.visible = amount > 0.01;
      if (!o.visible) return;
      (o.material as THREE.ShaderMaterial).uniforms.opacity.value = opacity;
      o.geometry.setDrawRange(0, Math.ceil(count * Math.min(1, amount * 1.15)) * per);
    };
    show(this.rain, rain, DROPS, 6, 0.32 + 0.3 * rain);
    show(this.splash, rain, SPLASHES, 1, 0.12 + 0.13 * rain);
    show(this.snow, snow, FLAKES, 1, 0.75);
  }

  /** Rehace la imagen de alturas al moverse, unas filas por cuadro. */
  private updateHeights(cam: THREE.Vector3, needed: boolean): void {
    if (!needed) return;
    const cx = Math.round(cam.x / 4) * 4, cz = Math.round(cam.z / 4) * 4;
    if (!this.building && (Math.abs(cx - this.hOrigin.x) > 6 || Math.abs(cz - this.hOrigin.y) > 6)) {
      this.building = { x: cx, z: cz, row: 0 };
    }
    const b = this.building;
    if (!b) return;
    const first = this.hOrigin.x > 1e8; // la primera vez, de una
    const rows = first ? HMAP : 8;
    const cell = HSIZE / HMAP;
    for (let r = 0; r < rows && b.row < HMAP; r++, b.row++) {
      const z = b.z - HSIZE / 2 + (b.row + 0.5) * cell;
      for (let c = 0; c < HMAP; c++) this.hback[b.row * HMAP + c] = heightAt(b.x - HSIZE / 2 + (c + 0.5) * cell, z);
    }
    if (b.row >= HMAP) {
      this.hdata.set(this.hback);
      this.htex.needsUpdate = true;
      this.hOrigin.set(b.x, b.z);
      this.building = null;
    }
  }
}
