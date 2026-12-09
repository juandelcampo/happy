// Cielo, sol, estrellas, niebla y luz según la hora del mundo. La hora va de
// 0 (amanecer en la base) a 1 (noche cerrada en la cima).
//
// La referencia es el Sísifo de Franz von Stuck: un cielo rojo en franjas
// horizontales, con vetas oscuras, sobre una tierra casi negra. El rojo
// llega al amanecer y al atardecer; al mediodía el cielo es una luz blanca
// y polvorienta; la noche es negra verdosa. La luz, en cambio, es la de los
// grabados de Doré del Infierno: rasante, con poco relleno, para que las
// paredes se hundan en sombra y se ilumine el suelo (ver doreTone en post.ts).

import * as THREE from 'three';
import { P } from '../config.ts';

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
  /** Vetas de nubes: color oscuro, color de los bordes iluminados, cantidad. */
  cloudDark: number;
  cloudLit: number;
  clouds: number;
  /** Resplandor del lado del sol, pegado al horizonte (amanecer). */
  band?: number;
}

// El sol sale por el este (+X) y se pone por el oeste (-X). La ruta sube por
// la cara que mira a +Z.
const KEYS: Key[] = [
  // Antes del alba: cielo índigo, estrellas, apenas una franja ámbar oscuro
  // del lado por donde va a salir (ver dawnAz). Sin rojo: ámbar y oro.
  { t: 0.0, sunElev: -3, sunAz: 15, sun: 0xa05a24, sunI: 0.8, zenith: 0x0c0e1e, horizon: 0x34223e, fog: 0x2a2030, fogNear: 30, fogFar: 260, hemiSky: 0x6a5e7e, hemiGround: 0x44363a, hemiI: 1.3, stars: 0.55, exposure: 1.4, cloudDark: 0x120e1a, cloudLit: 0x6a4018, clouds: 0.8, band: 0.6 },
  // Asoma: el momento más encendido. El cielo pasa de violeta a ámbar.
  { t: 0.022, sunElev: 0, sunAz: 15, sun: 0xff8a2a, sunI: 1.3, zenith: 0x262030, horizon: 0xa0642a, fog: 0x6a4a2c, fogNear: 30, fogFar: 260, hemiSky: 0xa88a60, hemiGround: 0x4e4234, hemiI: 1.2, stars: 0.12, exposure: 1.2, cloudDark: 0x2a1a12, cloudLit: 0xffa040, clouds: 0.85, band: 1 },
  // Afuera (¾ del primer tramo): oro, el cielo se entibia.
  { t: 0.05, sunElev: 12, sunAz: 20, sun: 0xffb060, sunI: 2.0, zenith: 0x3a3a48, horizon: 0xd0904a, fog: 0xa07c48, fogNear: 30, fogFar: 270, hemiSky: 0xc09c70, hemiGround: 0x584a30, hemiI: 1.08, stars: 0, exposure: 1.0, cloudDark: 0x4a3428, cloudLit: 0xffb868, clouds: 0.8, band: 0.6 },
  // Mañana: cielo de tormenta gris azulado, luz dorada sobre el ocre.
  { t: 0.18, sunElev: 30, sunAz: 40, sun: 0xffdcaa, sunI: 2.6, zenith: 0x4a5a70, horizon: 0xcdb89a, fog: 0xb8a68c, fogNear: 40, fogFar: 300, hemiSky: 0xb4b0a6, hemiGround: 0x7a6040, hemiI: 1.0, stars: 0, exposure: 0.9, cloudDark: 0x5a5e6c, cloudLit: 0xf0d2a8, clouds: 0.7 },
  // Mediodía: blanco, polvoriento, sin piedad. El sol no sube del todo: la
  // luz llega rasante y las paredes tienen relieve (como en Doré).
  { t: 0.42, sunElev: 45, sunAz: 90, sun: 0xfff2dc, sunI: 3.0, zenith: 0x6a7a8a, horizon: 0xe4d8c0, fog: 0xd6cab0, fogNear: 20, fogFar: 230, hemiSky: 0xd4cebe, hemiGround: 0x8a7050, hemiI: 1.05, stars: 0, exposure: 0.75, cloudDark: 0x8e9098, cloudLit: 0xf6f0e2, clouds: 0.4 },
  // Tarde: ámbar sucio, vuelven las vetas.
  { t: 0.62, sunElev: 16, sunAz: 150, sun: 0xffa060, sunI: 2.5, zenith: 0x4a3c48, horizon: 0xd88048, fog: 0xb07450, fogNear: 30, fogFar: 280, hemiSky: 0xb8947c, hemiGround: 0x6a4a30, hemiI: 1.0, stars: 0, exposure: 0.9, cloudDark: 0x4a2620, cloudLit: 0xffa868, clouds: 0.8 },
  // Atardecer (dentro del banco de nubes: la niebla se vuelve roja).
  { t: 0.72, sunElev: 2, sunAz: 165, sun: 0xff5a2a, sunI: 1.7, zenith: 0x3a1418, horizon: 0xd83a1e, fog: 0xa83a22, fogNear: 25, fogFar: 240, hemiSky: 0xa86050, hemiGround: 0x4a3024, hemiI: 0.95, stars: 0.03, exposure: 1.0, cloudDark: 0x340c08, cloudLit: 0xff6a30, clouds: 0.9 },
  // Sobre las nubes: una franja roja que muere bajo un cielo oscuro.
  { t: 0.8, sunElev: -6, sunAz: 175, sun: 0xb07060, sunI: 0.6, zenith: 0x161018, horizon: 0x9a2a18, fog: 0x5a2a20, fogNear: 25, fogFar: 260, hemiSky: 0x8a6a6a, hemiGround: 0x3a2e26, hemiI: 1.0, stars: 0.4, exposure: 1.4, cloudDark: 0x1a0806, cloudLit: 0xc03a1c, clouds: 0.8 },
  // Noche: verde oscuro y luna, como el fondo del cuadro (pero se ve).
  { t: 0.9, sunElev: 40, sunAz: 250, sun: 0xb4c8c0, sunI: 0.8, zenith: 0x080c10, horizon: 0x243430, fog: 0x1c2824, fogNear: 40, fogFar: 520, hemiSky: 0x5a7068, hemiGround: 0x2a2a24, hemiI: 0.75, stars: 1, exposure: 1.5, cloudDark: 0x050806, cloudLit: 0x2a3a34, clouds: 0.4 },
  { t: 1.0, sunElev: 50, sunAz: 260, sun: 0xa8bcb4, sunI: 0.7, zenith: 0x06090c, horizon: 0x1e2c28, fog: 0x18221e, fogNear: 40, fogFar: 520, hemiSky: 0x50645c, hemiGround: 0x242420, hemiI: 0.7, stars: 1, exposure: 1.55, cloudDark: 0x040605, cloudLit: 0x24322c, clouds: 0.35 },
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
  /** La hora (0..1) de este cuadro. */
  t: number;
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
uniform float band;
uniform vec3 fogColor;
uniform float fogMix;
uniform vec3 hazeSun;  // el resplandor del aire hacia el sol (render/haze.ts)
uniform float sunSize; // radianes: el sol que se ve en el polvo (grande, blando)
uniform float sunBlur; // 0..1: con lluvia y nubes, el disco se deshace en una mancha de luz
uniform float sunDisc; // cuánto se ve
uniform float hazePow;
uniform vec3 cloudDark;
uniform vec3 cloudLit;
uniform float clouds;
uniform float time;
uniform float night;
uniform float aurora;
uniform float moon;
uniform float moonHalo; // 0..1: en la tormenta, la luna es una mancha de luz en el aire
uniform sampler2D moonMap;
uniform vec3 moonRight;
uniform vec3 moonUp;
varying vec3 vDir;

float h3(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float n3(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(h3(i), h3(i + vec3(1, 0, 0)), f.x), mix(h3(i + vec3(0, 1, 0)), h3(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(h3(i + vec3(0, 0, 1)), h3(i + vec3(1, 0, 1)), f.x), mix(h3(i + vec3(0, 1, 1)), h3(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}
float fbm3(vec3 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { s += n3(p) * a; p = p * 2.03 + vec3(1.7, 9.2, 4.1); a *= 0.5; }
  return s / 0.94;
}

// Plano de la galaxia (normal) y su centro, que cae sobre ese plano.
const vec3 GAL_N = vec3(0.42, 0.52, -0.74);
const vec3 GAL_C = vec3(0.88, 0.37, 0.30);
const float MOON_R = 0.04; // radio aparente (rad): ~5 veces la real, como se la recuerda

vec3 milkyWay(vec3 d) {
  float b = dot(d, GAL_N); // seno de la latitud galáctica
  float band = exp(-b * b / 0.022);
  float cen = max(0.0, dot(d, GAL_C));
  float bulge = pow(cen, 6.0) * exp(-b * b / 0.05);
  if (band + bulge < 0.004) return vec3(0.0);
  // Nubes de estrellas grumosas, cortadas por polvo oscuro sobre el ecuador.
  float clump = fbm3(d * 9.0 + 2.0) * 0.6 + n3(d * 26.0) * 0.4;
  float dust = b * b < 0.02 ? smoothstep(0.42, 0.68, fbm3(d * 7.0 + vec3(4.0, 1.0, 7.0))) * exp(-b * b / 0.004) : 0.0;
  float lum = (band * (0.25 + 0.75 * smoothstep(0.3, 0.75, clump)) + bulge * 1.4) * (1.0 - 0.8 * dust);
  vec3 col = mix(vec3(0.62, 0.66, 0.82), vec3(1.0, 0.86, 0.68), smoothstep(0.0, 1.0, bulge * 2.0));
  return col * lum;
}

// Aurora: cortinas sobre el lado +Z (la luna sale del otro), unos planos a
// distintas alturas con un pliegue que ondula despacio y rayos verticales.
vec3 auroraAt(vec3 d) {
  if (d.y < 0.015) return vec3(0.0);
  // Fuera de la franja de las cortinas no hay nada que calcular.
  vec2 p0 = d.xz / d.y;
  if (p0.y < 0.3 || p0.y > 8.5) return vec3(0.0);
  vec3 acc = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    float fi = float(i) / 8.0;
    vec2 p = d.xz / d.y * (0.9 + fi * 1.1);
    float fold = sin(p.x * 0.45 + time * 0.03) * 0.9 + (n3(vec3(p.x * 0.35, fi, time * 0.015)) - 0.5) * 2.6;
    float dist = p.y - 2.6 - fold;
    float sheet = exp(-dist * dist * 3.5);
    float rays = 0.35 + 0.65 * n3(vec3(p.x * 7.0 + fold * 3.0, fi * 2.0, time * 0.08));
    vec3 col = mix(vec3(0.12, 0.95, 0.42), vec3(0.55, 0.12, 0.6), smoothstep(0.35, 1.0, fi));
    acc += col * sheet * rays * (1.0 - fi * 0.7);
  }
  return acc / 8.0 * smoothstep(0.015, 0.25, d.y) * smoothstep(0.3, 1.2, p0.y) * (1.0 - smoothstep(6.0, 8.5, p0.y));
}

// La luna: una esfera con el mapa de LRO (NASA), gibosa, con luz cenicienta.
vec4 moonDisc(vec3 d) {
  vec3 md = sunDir;
  if (dot(d, md) < 0.995) return vec4(0.0);
  vec2 q = vec2(dot(d, moonRight), dot(d, moonUp)) / MOON_R;
  float r2 = dot(q, q);
  if (r2 > 1.0) return vec4(0.0);
  vec3 n = vec3(q, sqrt(1.0 - r2));
  vec2 uv = vec2(0.5 + atan(n.x, n.z) / 6.2831853, 0.5 + asin(n.y) / 3.1415927);
  vec3 alb = texture2D(moonMap, uv).rgb;
  vec3 L = normalize(vec3(-0.55, 0.2, 0.8));
  float lit = smoothstep(-0.05, 0.25, dot(n, L));
  vec3 col = alb * (lit * 1.25 + 0.035) * vec3(1.0, 0.98, 0.92);
  float edge = 1.0 - smoothstep(0.92, 1.0, r2);
  return vec4(col, edge);
}

void main() {
  vec3 d = normalize(vDir);
  float e = d.y;
  vec3 c = e > 0.0 ? mix(horizon, zenith, pow(min(1.0, e * 1.6), 0.7)) : mix(horizon, ground, min(1.0, -e * 4.0));
  float s = max(0.0, dot(d, sunDir));

  // Vetas: ruido muy estirado en lo horizontal, con bandas que ondulan.
  float w = smoothstep(-0.02, 0.05, e) * (1.0 - smoothstep(0.3, 0.8, e)) * clouds;
  if (w > 0.001) {
    vec3 q = vec3(d.x * 1.2 + time * 0.004, e * 30.0, d.z * 1.2);
    q.y += (n3(d * 1.5 + 3.0) - 0.5) * 1.6;
    float dark = fbm3(q);
    float lit = fbm3(q * vec3(1.3, 0.8, 1.3) + vec3(5.2, 1.3, 8.8));
    // Cerca del sol las vetas se encienden; lejos, son sombra.
    float glow = 0.35 + 0.65 * pow(s, 3.0);
    c = mix(c, cloudDark, smoothstep(0.42, 0.72, dark) * w);
    c = mix(c, cloudLit, smoothstep(0.58, 0.85, lit) * w * glow * 0.85);
  }

  // Noche: Vía Láctea y aurora, apagadas donde el cielo se funde con la niebla.
  if (night > 0.01 && e > -0.02) c += milkyWay(d) * 0.16 * night * night * smoothstep(0.0, 0.25, e);
  if (aurora > 0.01) c += auroraAt(d) * 0.4 * aurora;

  c += sunColor * pow(s, 12.0) * 0.35 * sunGlow * (1.0 - 0.8 * moon);
  // Hacia el horizonte el cielo se funde con la niebla (no se ve dónde termina el terreno).
  c = mix(fogColor, c, smoothstep(-0.05, 0.22, e));
  // Amanecer: del lado del sol el horizonte arde; del otro sigue frío. Después
  // de la niebla, para que no lo apague.
  float hz = 1.0 - smoothstep(-0.04, 0.3, e);
  vec3 flat2 = normalize(vec3(d.x, 0.0, d.z) + 1e-5);
  vec3 sflat = normalize(vec3(sunDir.x, 0.0, sunDir.z) + 1e-5);
  float side = max(0.0, dot(flat2, sflat));
  c += sunColor * band * hz * (pow(side, 3.0) * 0.45 + pow(side, 24.0) * 0.5);
  // El disco, también sobre la niebla: se lo tiene que ver asomar.
  c += sunColor * pow(s, 600.0) * 6.0 * (1.0 - moon);
  if (moon > 0.001) {
    c += vec3(0.75, 0.8, 0.78) * (pow(s, 1500.0) * 0.18 + pow(s, 80.0) * 0.05) * moon; // halo
    vec4 m = moonDisc(d);
    c = mix(c, m.rgb, m.a * moon);
  }
  // El velo del aire: tapa los detalles (vetas, estrellas, disco) y deja
  // un color apenas más claro hacia arriba y el resplandor del sol, el
  // mismo que el aire sobre el terreno (sin borde entre los dos).
  vec3 veil = fogColor * (1.0 + 0.22 * smoothstep(0.0, 0.7, e)) + hazeSun * pow(s, hazePow);
  c = mix(c, veil, fogMix);
  c += vec3(0.62, 0.74, 0.92) * (pow(s, 60.0) * 0.1 + pow(s, 8.0) * 0.06) * moon * moonHalo;
  // El sol en el polvo: un disco enorme y blando, sobre el velo (el terreno
  // lo tapa: al amanecer asoma detrás de la cima).
  // Con lluvia y adentro de las nubes, sin forma de disco: una mancha de
  // luz ancha y blanda, más apagada.
  float big = smoothstep(cos(sunSize * (1.3 + 5.0 * sunBlur)), cos(sunSize * (1.0 - 0.9 * sunBlur)), s);
  big = mix(big, big * big, sunBlur);
  c += sunColor * big * sunDisc * (1.0 - 0.75 * sunBlur) * (1.0 - moon);
  gl_FragColor = vec4(c, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

function smoothstep(a: number, b: number, x: number): number {
  const k = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return k * k * (3 - 2 * k);
}

export class Sky {
  readonly group = new THREE.Group();
  private mat: THREE.ShaderMaterial;
  private stars: THREE.Points;
  private starMat: THREE.PointsMaterial;
  private faintMat: THREE.PointsMaterial;
  private tmp = new THREE.Color();
  /** Azimut (grados) por donde sale el sol: hacia donde mira el jugador al
   *  arrancar. La mañana lo va llevando a su recorrido de siempre. */
  dawnAz: number | null = null;
  /** Altura (grados) del pico visto desde la salida: el sol sale por detrás, primero el resplandor y después el disco. */
  dawnElev: number | null = null;
  private auroraBase = 0;
  readonly state: SkyState = { sunDir: new THREE.Vector3(0, 1, 0), fogNear: 30, fogFar: 300, exposure: 0.85, night: 0, t: 0 };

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
        band: { value: 0 },
        fogColor: { value: new THREE.Color() },
        fogMix: { value: 0 },
        hazeSun: { value: new THREE.Color(0, 0, 0) },
        hazePow: { value: 8 },
        sunSize: { value: 0.04 },
        sunBlur: { value: 0 },
        sunDisc: { value: 0 },
        cloudDark: { value: new THREE.Color() },
        cloudLit: { value: new THREE.Color() },
        clouds: { value: 0 },
        time: { value: 0 },
        night: { value: 0 },
        aurora: { value: 0 },
        moon: { value: 0 },
        moonHalo: { value: 0 },
        moonMap: { value: moonTexture() },
        moonRight: { value: new THREE.Vector3(1, 0, 0) },
        moonUp: { value: new THREE.Vector3(0, 1, 0) },
      },
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(1000, 32, 16), this.mat);
    dome.frustumCulled = false;
    dome.renderOrder = -10;
    this.group.add(dome);

    // Estrellas: brillantes (de a una, con algo de color) y, más chicas, un
    // polvo que se junta sobre la Vía Láctea.
    let seed = 3;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const galN = new THREE.Vector3(0.42, 0.52, -0.74).normalize();
    const v = new THREE.Vector3();
    const starField = (n: number, onBand: number, dim: number) => {
      const pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
      for (let i = 0; i < n; ) {
        const u = rnd() * 2 - 1, th = rnd() * Math.PI * 2;
        const y = Math.abs(u) * 0.98 + 0.02;
        const r = Math.sqrt(1 - y * y);
        v.set(Math.cos(th) * r, y, Math.sin(th) * r);
        // Sobre la banda se aceptan todas; lejos, solo algunas.
        const b = v.dot(galN);
        if (rnd() > (1 - onBand) + onBand * Math.exp((-b * b) / 0.02)) continue;
        pos.set([v.x * 900, v.y * 900, v.z * 900], i * 3);
        const k = dim * (0.35 + 0.65 * rnd() ** 2.5);
        const tint = rnd();
        col.set(tint < 0.15 ? [k, k * 0.85, k * 0.7] : tint > 0.85 ? [k * 0.8, k * 0.88, k] : [k, k, k], i * 3);
        i++;
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      return g;
    };
    this.starMat = new THREE.PointsMaterial({ size: 1.7, sizeAttenuation: false, vertexColors: true, transparent: true, opacity: 0, depthWrite: false, fog: false });
    this.stars = new THREE.Points(starField(1100, 0, 1.3), this.starMat);
    this.stars.frustumCulled = false;
    this.group.add(this.stars);
    this.faintMat = this.starMat.clone();
    this.faintMat.size = 1.1;
    const faint = new THREE.Points(starField(4000, 0.97, 0.55), this.faintMat);
    faint.frustumCulled = false;
    this.group.add(faint);
  }

  horizonColor(): THREE.Color {
    return this.mat.uniforms.horizon.value as THREE.Color;
  }

  /** Después de calcular la niebla final (con nubes): fundir el cielo. */
  /** El resplandor del aire hacia el sol (el mismo que en haze.ts). */
  setHaze(sun: THREE.Color, pow: number): void {
    (this.mat.uniforms.hazeSun.value as THREE.Color).copy(sun);
    this.mat.uniforms.hazePow.value = pow;
  }

  /** 0..1: cuánto se deshace el disco del sol (lluvia, nubes). */
  setSunBlur(k: number): void {
    this.mat.uniforms.sunBlur.value = k;
  }

  /** 0..1: el halo difuminado de la luna detrás de la nieve que vuela. */
  setMoonHalo(k: number): void {
    this.mat.uniforms.moonHalo.value = k;
  }

  setFog(color: THREE.Color, mix: number): void {
    (this.mat.uniforms.fogColor.value as THREE.Color).copy(color);
    this.mat.uniforms.fogMix.value = mix;
    this.starMat.opacity = this.state.night * (1 - mix);
    // El polvo de estrellas de la galaxia, recién con la noche cerrada (como su brillo).
    this.faintMat.opacity = this.state.night ** 2 * (1 - mix);
    // La Vía Láctea, la aurora y la luna se tapan igual que las estrellas.
    const u = this.mat.uniforms;
    u.night.value = this.state.night * (1 - mix);
    u.aurora.value = this.auroraBase * (1 - mix);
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
    let az = swap ? b.sunAz : L(a.sunAz, b.sunAz);
    if (this.dawnAz !== null && t < 0.42) {
      // Del amanecer de frente al recorrido normal, por el camino corto.
      // Quieto mientras sale (hasta 0.11: detrás de la cima); después se va soltando.
      const q = Math.min(1, Math.max(0, (t - 0.11) / 0.31));
      const w = 1 - q * q * (3 - 2 * q);
      const d = ((this.dawnAz - az + 540) % 360) - 180;
      az += d * w;
    }
    // Detrás de la cima: mientras amanece, el sol está justo atrás del pico
    // (de 5° abajo a 6° arriba de su borde) y asoma recién cuando se empieza
    // a caminar; después vuelve a su recorrido. La luz y el color siguen la
    // hora (el sol "de verdad" está saliendo): solo cambia de dónde viene.
    let dirElev = elev;
    if (this.dawnElev !== null && t < 0.42) {
      const rise = this.dawnElev - 5 + 11 * smoothstep(0.05, 0.11, t);
      const inW = smoothstep(0.012, 0.03, t);
      const q = Math.min(1, Math.max(0, (t - 0.11) / 0.31));
      const outW = 1 - q * q * (3 - 2 * q);
      dirElev = elev + (rise - elev) * inW * outW;
    }
    this.state.t = t;
    const er = (dirElev * Math.PI) / 180, ar = (az * Math.PI) / 180;
    this.state.sunDir.set(Math.cos(er) * Math.cos(ar), Math.sin(er), Math.cos(er) * Math.sin(ar)).normalize();

    const u = this.mat.uniforms;
    lerpHex(a.zenith, b.zenith, k, u.zenith.value);
    lerpHex(a.horizon, b.horizon, k, u.horizon.value);
    (u.ground.value as THREE.Color).copy(u.horizon.value).multiplyScalar(0.55);
    u.sunDir.value.copy(this.state.sunDir);
    lerpHex(a.sun, b.sun, k, u.sunColor.value);
    // El resplandor empieza antes de que asome el sol (el rojo del amanecer).
    u.sunGlow.value = Math.max(0, Math.min(1, (elev + 6) / 8)) * (t < 0.85 ? 1 : 0.15);
    u.band.value = L(a.band ?? 0, b.band ?? 0);
    u.sunSize.value = (P.sunSize * Math.PI) / 180;
    u.sunDisc.value = 1.6 * Math.max(0, Math.min(1, (elev + 3) / 5)) * (t < 0.85 ? 1 : 0);
    lerpHex(a.cloudDark, b.cloudDark, k, u.cloudDark.value);
    lerpHex(a.cloudLit, b.cloudLit, k, u.cloudLit.value);
    u.clouds.value = L(a.clouds, b.clouds) * P.skyClouds;
    u.time.value = performance.now() / 1000;

    lerpHex(a.sun, b.sun, k, sun.color);
    sun.intensity = L(a.sunI, b.sunI) * Math.min(1, Math.max(0.15, (elev + 6) / 8));
    lerpHex(a.hemiSky, b.hemiSky, k, hemi.color);
    lerpHex(a.hemiGround, b.hemiGround, k, hemi.groundColor);
    // Menos relleno: lo que no ve el sol cae a oscuro (Doré).
    hemi.intensity = L(a.hemiI, b.hemiI) * P.doreFill;
    lerpHex(a.fog, b.fog, k, fog.color);
    this.state.fogNear = L(a.fogNear, b.fogNear);
    this.state.fogFar = L(a.fogFar, b.fogFar);
    this.state.exposure = L(a.exposure, b.exposure);
    this.state.night = L(a.stars, b.stars);
    this.starMat.opacity = this.state.night;
    this.faintMat.opacity = this.state.night ** 2;
    u.night.value = this.state.night;
    // Ya de noche cerrada, sobre las nubes: la aurora y la luna (que ocupa
    // el lugar del sol desde 0.8; ver la interpolación de arriba).
    this.auroraBase = Math.min(1, Math.max(0, (t - 0.84) / 0.08));
    u.aurora.value = this.auroraBase;
    u.moon.value = Math.min(1, Math.max(0, (t - 0.8) / 0.04)) * Math.min(1, Math.max(0, this.state.sunDir.y / 0.05));
    const md = this.state.sunDir;
    const right = u.moonRight.value as THREE.Vector3;
    right.set(0, 1, 0).cross(md).normalize();
    (u.moonUp.value as THREE.Vector3).crossVectors(md, right);
    this.group.position.copy(cam.position);
    void this.tmp;
  }
}

/** Mapa de la Luna del LRO (NASA, CGI Moon Kit; dominio público). */
function moonTexture(): THREE.Texture {
  const t = new THREE.TextureLoader().load(`${import.meta.env.BASE_URL}textures/moon_lroc_1k.jpg`);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}
