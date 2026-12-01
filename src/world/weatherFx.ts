// Lo que se ve del clima (world/weather.ts): lluvia y nieve alrededor de la
// cámara, el cielo que se apaga con las nubes, la niebla que se cierra con la
// lluvia, y el suelo y la piedra más oscuros y brillosos cuando están mojados.
//
// La lluvia y la nieve son partículas que se mueven en la placa de video: un
// lote fijo en una caja que envuelve a la cámara, sin colisiones ni física.

import * as THREE from 'three';
import type { World3D } from './scene.ts';
import type { WeatherState } from './weather.ts';

const RAIN_DROPS = 7000;
const SNOW_FLAKES = 5000;
const BOX = new THREE.Vector3(36, 22, 36); // caja alrededor de la cámara (m)

const rainVert = /* glsl */ `
attribute vec3 seed;   // posición dentro de la caja (0..1)
attribute float tip;   // 0 = cola de la gota, 1 = punta
uniform float time;
uniform vec3 box;
uniform vec3 center;
uniform vec2 wind;     // m/s de costado
uniform float fall;    // m/s hacia abajo
uniform float len;     // largo de la gota (m)
varying float vFade;
void main() {
  vec3 vel = vec3(wind.x, -fall, wind.y);
  // Cada gota cae en loop dentro de la caja, siempre alrededor de la cámara.
  vec3 p = seed * box + vel * time;
  p = mod(p - center + box * 0.5, box) - box * 0.5 + center;
  p -= normalize(vel) * len * (1.0 - tip);
  // Se desvanecen hacia los bordes de la caja (no hay corte).
  vec3 d = (p - center) / (box * 0.5);
  vFade = 1.0 - smoothstep(0.6, 1.0, max(length(d.xz), abs(d.y)));
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;
const rainFrag = /* glsl */ `
uniform float opacity;
uniform vec3 color;
varying float vFade;
void main() { gl_FragColor = vec4(color, opacity * vFade); }`;

const snowVert = /* glsl */ `
attribute vec3 seed;
uniform float time;
uniform vec3 box;
uniform vec3 center;
uniform vec2 wind;
uniform float size;
varying float vFade;
void main() {
  // Copos que caen despacio y van y vienen con el viento.
  vec3 p = seed * box + vec3(wind.x, -1.1, wind.y) * time;
  p.x += sin(time * 0.9 + seed.y * 40.0) * 0.4;
  p.z += cos(time * 0.7 + seed.x * 40.0) * 0.4;
  p = mod(p - center + box * 0.5, box) - box * 0.5 + center;
  vec3 d = (p - center) / (box * 0.5);
  vFade = 1.0 - smoothstep(0.6, 1.0, max(length(d.xz), abs(d.y)));
  vec4 mv = viewMatrix * vec4(p, 1.0);
  gl_PointSize = size / max(0.5, -mv.z);
  gl_Position = projectionMatrix * mv;
}`;
const snowFrag = /* glsl */ `
uniform float opacity;
varying float vFade;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float a = 1.0 - smoothstep(0.2, 0.5, length(c));
  gl_FragColor = vec4(vec3(0.95), opacity * a * vFade);
}`;

function seeds(n: number, perVertex: number): Float32Array {
  const a = new Float32Array(n * perVertex * 3);
  for (let i = 0; i < n; i++) {
    const x = Math.random(), y = Math.random(), z = Math.random();
    for (let v = 0; v < perVertex; v++) a.set([x, y, z], (i * perVertex + v) * 3);
  }
  return a;
}

/** Material que se oscurece y brilla mojado; se guarda cómo era seco. */
interface Wettable {
  mat: THREE.MeshStandardMaterial;
  color: THREE.Color;
  roughness: number;
}

export class WeatherFx {
  private rain: THREE.LineSegments;
  private snow: THREE.Points;
  private rainMat: THREE.ShaderMaterial;
  private snowMat: THREE.ShaderMaterial;
  private wettable = new Map<THREE.MeshStandardMaterial, Wettable>();
  private scanT = 0;
  private hemi: THREE.HemisphereLight | null = null;
  private grey = new THREE.Color(0x8b9196);
  private flashColor = new THREE.Color(0xdfe6ff);

  /** `dry`: objetos que no se mojan (los brazos, el cuerpo de la sombra). */
  constructor(private scene: THREE.Scene, private dry: THREE.Object3D[]) {
    const common = {
      time: { value: 0 },
      box: { value: BOX.clone() },
      center: { value: new THREE.Vector3() },
      wind: { value: new THREE.Vector2() },
      opacity: { value: 0 },
    };
    const rg = new THREE.BufferGeometry();
    rg.setAttribute('seed', new THREE.BufferAttribute(seeds(RAIN_DROPS, 2), 3));
    const tip = new Float32Array(RAIN_DROPS * 2);
    for (let i = 0; i < RAIN_DROPS; i++) tip[i * 2 + 1] = 1;
    rg.setAttribute('tip', new THREE.BufferAttribute(tip, 1));
    // Posición ficticia (la calcula el shader); solo para que three dibuje.
    rg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(RAIN_DROPS * 2 * 3), 3));
    this.rainMat = new THREE.ShaderMaterial({
      vertexShader: rainVert,
      fragmentShader: rainFrag,
      uniforms: { ...THREE.UniformsUtils.clone(common), fall: { value: 15 }, len: { value: 0.85 }, color: { value: new THREE.Color(0xc4ccd4) } },
      transparent: true,
      depthWrite: false,
    });
    this.rain = new THREE.LineSegments(rg, this.rainMat);
    this.rain.frustumCulled = false;
    this.rain.visible = false;
    scene.add(this.rain);

    const sg = new THREE.BufferGeometry();
    sg.setAttribute('seed', new THREE.BufferAttribute(seeds(SNOW_FLAKES, 1), 3));
    sg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SNOW_FLAKES * 3), 3));
    this.snowMat = new THREE.ShaderMaterial({
      vertexShader: snowVert,
      fragmentShader: snowFrag,
      uniforms: { ...THREE.UniformsUtils.clone(common), size: { value: 60 } },
      transparent: true,
      depthWrite: false,
    });
    this.snow = new THREE.Points(sg, this.snowMat);
    this.snow.frustumCulled = false;
    this.snow.visible = false;
    scene.add(this.snow);
  }

  /** Por cuadro, después de world.update (retoca las luces y la niebla que pone el cielo). */
  apply(w: WeatherState, cam: THREE.Camera, world: World3D, dt: number): void {
    const sun = world.sun;
    // Viento de costado: gira despacio.
    const ang = w.time * 0.02;
    const wx = Math.cos(ang) * w.wind * 6, wz = Math.sin(ang) * w.wind * 6;

    // Lluvia: cuántas gotas y qué tan visibles, según cuánto llueve.
    for (const [mesh, mat, amount, count, per] of [
      [this.rain, this.rainMat, w.rain, RAIN_DROPS, 2],
      [this.snow, this.snowMat, w.snow, SNOW_FLAKES, 1],
    ] as const) {
      mesh.visible = amount > 0.01;
      if (!mesh.visible) continue;
      const u = mat.uniforms;
      u.time.value = w.time;
      u.center.value.copy(cam.position);
      u.wind.value.set(wx, wz);
      u.opacity.value = 0.3 + 0.35 * amount;
      mesh.geometry.setDrawRange(0, Math.ceil(count * Math.min(1, amount * 1.2)) * per);
    }

    // Nubes: el sol se apaga y sus sombras también; la luz del cielo se pone
    // gris. Con lluvia, la niebla se cierra.
    if (!this.hemi) this.scene.traverse((o) => { if ((o as THREE.HemisphereLight).isHemisphereLight) this.hemi = o as THREE.HemisphereLight; });
    sun.intensity *= 1 - 0.7 * w.cloud;
    sun.shadow.intensity *= 1 - 0.85 * w.cloud;
    if (this.hemi) {
      this.hemi.intensity *= 1 - 0.2 * w.cloud;
      this.hemi.color.lerp(this.grey, 0.5 * w.cloud);
    }
    const fog = this.scene.fog as THREE.Fog | null;
    if (fog) {
      fog.color.lerp(this.grey, 0.5 * w.cloud);
      fog.far *= 1 - 0.55 * w.rain;
      fog.near *= 1 - 0.6 * w.rain;
      if (this.scene.background instanceof THREE.Color) this.scene.background.lerp(this.grey, 0.4 * w.cloud);
      // Relámpago: el cielo y la niebla se encienden de golpe.
      if (w.flash > 0.001) {
        fog.color.lerp(this.flashColor, Math.min(1, w.flash * 0.75));
        if (this.scene.background instanceof THREE.Color) this.scene.background.lerp(this.flashColor, Math.min(1, w.flash * 0.75));
      }
      // El cielo de fondo también se cubre (la misma mezcla que usa la capa de nubes).
      world.sky.setFog(fog.color, Math.max(world.inCloud, 0.75 * w.cloud, Math.min(1, w.flash)));
    }
    // ... y el paisaje se ilumina un instante, sin dirección (luz de todo el cielo).
    if (w.flash > 0.001) {
      if (this.hemi) {
        this.hemi.intensity += 4 * w.flash;
        this.hemi.color.lerp(this.flashColor, Math.min(1, w.flash));
      }
      world.exposure *= 1 + 0.6 * w.flash;
    }

    // Mojado: el suelo y las piedras más oscuros y brillosos. Los materiales
    // se buscan cada tanto (el terreno arma bloques nuevos al moverse).
    this.scanT -= dt;
    if (this.scanT <= 0) {
      this.scanT = 2;
      this.scan();
    }
    for (const it of this.wettable.values()) {
      it.mat.color.copy(it.color).multiplyScalar(1 - 0.3 * w.wet);
      it.mat.roughness = it.roughness * (1 - 0.5 * w.wet);
    }
  }

  private scan(): void {
    const skip = new Set<THREE.Object3D>();
    for (const d of this.dry) d.traverse((o) => skip.add(o));
    this.scene.traverse((o) => {
      if (skip.has(o)) return;
      const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      if (!m) return;
      for (const mat of Array.isArray(m) ? m : [m]) {
        const sm = mat as THREE.MeshStandardMaterial;
        if (!sm.isMeshStandardMaterial || this.wettable.has(sm)) continue;
        this.wettable.set(sm, { mat: sm, color: sm.color.clone(), roughness: sm.roughness });
      }
    });
  }
}
