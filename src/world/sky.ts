// Cielo, sol, estrellas, niebla y luz según la hora del mundo. La hora va de
// 0 (amanecer en la base) a 1 (noche cerrada en la cima). Provisorio para el
// hito 2: degradés calculados, sin panorámicas (eso es el hito 3).

import * as THREE from 'three';

interface Key {
  t: number;
  sunElev: number; // grados
  sunAz: number; // grados (0 = +X, 90 = +Z)
  sun: number; // hex
  sunI: number;
  zenith: number;
  horizon: number;
  fog: number;
  fogNear: number;
  fogFar: number;
  hemiSky: number;
  hemiGround: number;
  hemiI: number;
  stars: number;
  exposure: number;
}

// El sol sale por el este (+X) y se pone por el oeste (-X). La ruta sube por
// la cara que mira a +Z.
const KEYS: Key[] = [
  { t: 0.0, sunElev: 3, sunAz: 15, sun: 0xffa47a, sunI: 1.2, zenith: 0x3a4f7a, horizon: 0xe8a98f, fog: 0xc9a59a, fogNear: 30, fogFar: 260, hemiSky: 0x9aa8c4, hemiGround: 0x5a4a44, hemiI: 0.8, stars: 0.12, exposure: 0.95 },
  { t: 0.18, sunElev: 32, sunAz: 40, sun: 0xfff0dc, sunI: 2.3, zenith: 0x2f6db5, horizon: 0xbfd6e8, fog: 0xc8d6e0, fogNear: 40, fogFar: 300, hemiSky: 0xc4d4e8, hemiGround: 0x7a6a58, hemiI: 1.0, stars: 0, exposure: 0.85 },
  { t: 0.42, sunElev: 72, sunAz: 90, sun: 0xfffaf2, sunI: 2.9, zenith: 0x3a78bd, horizon: 0xe4ebee, fog: 0xe2e6e6, fogNear: 20, fogFar: 230, hemiSky: 0xd8e2ec, hemiGround: 0x8a7a64, hemiI: 1.1, stars: 0, exposure: 0.78 },
  { t: 0.62, sunElev: 16, sunAz: 150, sun: 0xffc27a, sunI: 2.4, zenith: 0x3a6aa8, horizon: 0xf0c890, fog: 0xe6c9a0, fogNear: 30, fogFar: 280, hemiSky: 0xc8c0b0, hemiGround: 0x7a5a40, hemiI: 0.95, stars: 0, exposure: 0.88 },
  { t: 0.72, sunElev: 2, sunAz: 165, sun: 0xff7a48, sunI: 1.4, zenith: 0x4a4f7a, horizon: 0xf08a5a, fog: 0xd08a6a, fogNear: 25, fogFar: 240, hemiSky: 0x9a8aa0, hemiGround: 0x5a4038, hemiI: 0.75, stars: 0.05, exposure: 1.0 },
  { t: 0.8, sunElev: -6, sunAz: 175, sun: 0x8a9ac8, sunI: 0.25, zenith: 0x1a2440, horizon: 0x5a5a80, fog: 0x5a5a72, fogNear: 25, fogFar: 260, hemiSky: 0x5a6688, hemiGround: 0x2a2630, hemiI: 0.55, stars: 0.5, exposure: 1.15 },
  { t: 0.9, sunElev: 40, sunAz: 250, sun: 0x9fb2e0, sunI: 0.45, zenith: 0x070b1a, horizon: 0x1c2440, fog: 0x141a2c, fogNear: 40, fogFar: 520, hemiSky: 0x3a4870, hemiGround: 0x141218, hemiI: 0.45, stars: 1, exposure: 1.35 },
  { t: 1.0, sunElev: 50, sunAz: 260, sun: 0x8a9cd0, sunI: 0.35, zenith: 0x04060f, horizon: 0x121830, fog: 0x0c1020, fogNear: 40, fogFar: 520, hemiSky: 0x2e3a5c, hemiGround: 0x0e0c12, hemiI: 0.38, stars: 1, exposure: 1.45 },
];

const ca = new THREE.Color(), cb = new THREE.Color();
function lerpHex(a: number, b: number, t: number, out: THREE.Color): THREE.Color {
  ca.setHex(a);
  cb.setHex(b);
  return out.copy(ca).lerp(cb, t);
}

export interface SkyState {
  sunDir: THREE.Vector3;
  fogNear: number;
  fogFar: number;
  exposure: number;
  night: number;
}

const vert = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww;
}`;
const frag = /* glsl */ `
uniform vec3 zenith;
uniform vec3 horizon;
uniform vec3 ground;
uniform vec3 sunDir;
uniform vec3 sunColor;
uniform float sunGlow;
uniform vec3 fogColor;
uniform float fogMix;
varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  float e = d.y;
  vec3 c = e > 0.0 ? mix(horizon, zenith, pow(min(1.0, e * 1.6), 0.7)) : mix(horizon, ground, min(1.0, -e * 4.0));
  float s = max(0.0, dot(d, sunDir));
  c += sunColor * (pow(s, 600.0) * 6.0 + pow(s, 12.0) * 0.35 * sunGlow);
  // Hacia el horizonte el cielo se funde con la niebla (no se ve dónde termina el terreno).
  c = mix(fogColor, c, smoothstep(-0.05, 0.22, e));
  c = mix(c, fogColor, fogMix);
  gl_FragColor = vec4(c, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class Sky {
  readonly group = new THREE.Group();
  private mat: THREE.ShaderMaterial;
  private stars: THREE.Points;
  private starMat: THREE.PointsMaterial;
  private tmp = new THREE.Color();
  readonly state: SkyState = { sunDir: new THREE.Vector3(0, 1, 0), fogNear: 30, fogFar: 300, exposure: 0.85, night: 0 };

  constructor() {
    this.mat = new THREE.ShaderMaterial({
      vertexShader: vert,
      fragmentShader: frag,
      uniforms: {
        zenith: { value: new THREE.Color() },
        horizon: { value: new THREE.Color() },
        ground: { value: new THREE.Color() },
        sunDir: { value: new THREE.Vector3(0, 1, 0) },
        sunColor: { value: new THREE.Color() },
        sunGlow: { value: 1 },
        fogColor: { value: new THREE.Color() },
        fogMix: { value: 0 },
      },
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(1000, 32, 16), this.mat);
    dome.frustumCulled = false;
    dome.renderOrder = -10;
    this.group.add(dome);

    // Estrellas
    const n = 1800;
    const pos = new Float32Array(n * 3);
    let seed = 3;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < n; i++) {
      const u = rnd() * 2 - 1, th = rnd() * Math.PI * 2;
      const y = Math.abs(u) * 0.98 + 0.02;
      const r = Math.sqrt(1 - y * y);
      pos.set([Math.cos(th) * r * 900, y * 900, Math.sin(th) * r * 900], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.starMat = new THREE.PointsMaterial({ color: 0xffffff, size: 1.6, sizeAttenuation: false, transparent: true, opacity: 0, depthWrite: false, fog: false });
    this.stars = new THREE.Points(g, this.starMat);
    this.stars.frustumCulled = false;
    this.group.add(this.stars);
  }

  horizonColor(): THREE.Color {
    return this.mat.uniforms.horizon.value as THREE.Color;
  }

  /** Después de calcular la niebla final (con nubes): fundir el cielo. */
  setFog(color: THREE.Color, mix: number): void {
    (this.mat.uniforms.fogColor.value as THREE.Color).copy(color);
    this.mat.uniforms.fogMix.value = mix;
    this.starMat.opacity = this.state.night * (1 - mix);
  }

  /** Aplica la hora a la escena y las luces. */
  apply(t: number, sun: THREE.DirectionalLight, hemi: THREE.HemisphereLight, fog: THREE.Fog, cam: THREE.Camera): void {
    t = Math.min(1, Math.max(0, t));
    let i = 0;
    while (i < KEYS.length - 2 && t > KEYS[i + 1].t) i++;
    const a = KEYS[i], b = KEYS[i + 1];
    const k = Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t)));
    const L = (x: number, y: number) => x + (y - x) * k;

    // Del sol a la luna: si cambia de lado, no interpolar la dirección.
    const swap = a.sunElev < 0 !== b.sunElev < 0 && b.t >= 0.9;
    const elev = swap ? b.sunElev : L(a.sunElev, b.sunElev);
    const az = swap ? b.sunAz : L(a.sunAz, b.sunAz);
    const er = (elev * Math.PI) / 180, ar = (az * Math.PI) / 180;
    this.state.sunDir.set(Math.cos(er) * Math.cos(ar), Math.sin(er), Math.cos(er) * Math.sin(ar)).normalize();

    const u = this.mat.uniforms;
    lerpHex(a.zenith, b.zenith, k, u.zenith.value);
    lerpHex(a.horizon, b.horizon, k, u.horizon.value);
    (u.ground.value as THREE.Color).copy(u.horizon.value).multiplyScalar(0.55);
    u.sunDir.value.copy(this.state.sunDir);
    lerpHex(a.sun, b.sun, k, u.sunColor.value);
    u.sunGlow.value = Math.max(0, Math.min(1, (elev + 4) / 10)) * (t < 0.85 ? 1 : 0.15);

    lerpHex(a.sun, b.sun, k, sun.color);
    sun.intensity = L(a.sunI, b.sunI) * Math.min(1, Math.max(0.15, (elev + 6) / 8));
    lerpHex(a.hemiSky, b.hemiSky, k, hemi.color);
    lerpHex(a.hemiGround, b.hemiGround, k, hemi.groundColor);
    hemi.intensity = L(a.hemiI, b.hemiI);
    lerpHex(a.fog, b.fog, k, fog.color);
    this.state.fogNear = L(a.fogNear, b.fogNear);
    this.state.fogFar = L(a.fogFar, b.fogFar);
    this.state.exposure = L(a.exposure, b.exposure);
    this.state.night = L(a.stars, b.stars);
    this.starMat.opacity = this.state.night;
    this.group.position.copy(cam.position);
    void this.tmp;
  }
}
