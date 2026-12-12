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
import { loadCubeTexture, loadTexture } from '../render/bitmapTexture.ts';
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
  { t: 0.9, sunElev: 32, sunAz: 250, sun: 0xb4c8c0, sunI: 0.8, zenith: 0x080c10, horizon: 0x243430, fog: 0x1c2824, fogNear: 40, fogFar: 520, hemiSky: 0x5a7068, hemiGround: 0x2a2a24, hemiI: 0.75, stars: 1, exposure: 1.5, cloudDark: 0x050806, cloudLit: 0x2a3a34, clouds: 0.4 },
  { t: 1.0, sunElev: 34, sunAz: 260, sun: 0xa8bcb4, sunI: 0.7, zenith: 0x06090c, horizon: 0x1e2c28, fog: 0x18221e, fogNear: 40, fogFar: 520, hemiSky: 0x50645c, hemiGround: 0x242420, hemiI: 0.7, stars: 1, exposure: 1.55, cloudDark: 0x040605, cloudLit: 0x24322c, clouds: 0.35 },
];

// El arco del sol, de día (de la primera clave a la que lo esconde, t 0.8):
// una curva suave que pasa por las claves, sin quiebres en cada una. Cúbica
// monótona (Fritsch–Carlson): no se pasa de las claves, así que no sube de
// 45° al mediodía ni baja del horizonte antes de tiempo.
const DAY = KEYS.findIndex((k) => k.t >= 0.8) + 1;
function slopes(get: (k: Key) => number): number[] {
  const n = DAY, d: number[] = [], m: number[] = [];
  for (let i = 0; i < n - 1; i++) d.push((get(KEYS[i + 1]) - get(KEYS[i])) / (KEYS[i + 1].t - KEYS[i].t));
  m.push(d[0]);
  for (let i = 1; i < n - 1; i++) {
    if (d[i - 1] * d[i] <= 0) m.push(0);
    else {
      const h0 = KEYS[i].t - KEYS[i - 1].t, h1 = KEYS[i + 1].t - KEYS[i].t;
      const w0 = 2 * h1 + h0, w1 = h1 + 2 * h0;
      m.push((w0 + w1) / (w0 / d[i - 1] + w1 / d[i]));
    }
  }
  m.push(d[n - 2]);
  return m;
}
const ELEV_M = slopes((k) => k.sunElev), AZ_M = slopes((k) => k.sunAz);
/** El valor de la curva en el tramo `i` (de KEYS[i] a KEYS[i + 1]), a `k` (0..1) de él. */
function arc(i: number, k: number, get: (k: Key) => number, m: number[]): number {
  const a = KEYS[i], b = KEYS[i + 1], h = b.t - a.t;
  const k2 = k * k, k3 = k2 * k;
  return (2 * k3 - 3 * k2 + 1) * get(a) + (k3 - 2 * k2 + k) * h * m[i] + (-2 * k3 + 3 * k2) * get(b) + (k3 - k2) * h * m[i + 1];
}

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
uniform float overcast; // 0..1: con el cielo tapado, cuánto relieve tiene el techo de nubes
uniform vec2 cloudFlow;
uniform float time;
uniform float roofFlow;
uniform float night;
uniform sampler2D galMap; // la galaxia de la llegada (setupNight); si no, la dibujada (milkyWay)
uniform mat3 galMat; // del mundo a la imagen
uniform float galOn;
uniform samplerCube galCube; // el cielo de la foto (tools/night-sky-eso.mjs)
uniform float nightSky; // 0..1: la noche despejada de la llegada (nightClear)
uniform float galRaw; // 1: la foto; 0: galMap
#define STAR_SOFT 1.2 // 1: nítidas; más: más suaves y quietas al moverse
uniform vec3 galTint; // aclarando, se va al violeta
uniform float aurora;
uniform float moon;
uniform float moonHalo; // 0..1: en la tormenta, la luna es una mancha de luz en el aire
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

// Aurora: cortinas altas sobre el lado +Z (la luna sale del otro). Cada una es
// una cinta que cruza el cielo: el borde de abajo, ondulado; de ahí
// para arriba, rayos que se van apagando, de verde a violeta.
vec3 auroraAt(vec3 d) {
  if (d.y < 0.01) return vec3(0.0);
  float a = atan(d.x, d.z);
  float wide = 1.0 - smoothstep(1.15, 1.75, abs(a));
  if (wide <= 0.0) return vec3(0.0);
  float el = atan(d.y, length(d.xz));
  vec3 acc = vec3(0.0);
  for (int i = 0; i < 3; i++) {
    float k = float(i);
    // Los pliegues: la cinta va y viene, y donde dobla se ve más junta.
    float fold = 0.16 * sin(a * 4.3 + k * 2.1 + time * 0.035) + 0.07 * sin(a * 11.0 - k * 1.3 - time * 0.06);
    float low = 0.2 + 0.17 * k + 0.1 * sin(a * 1.9 + k * 1.7 + time * 0.015) + 0.16 * (n3(vec3(a * 3.2 + k * 5.0, k, time * 0.02)) - 0.5) + 0.12 * fold;
    float h = el - low;
    if (h < -0.07 || h > 1.1) continue;
    float x = a + fold;
    float tall = 0.07 + 0.2 * n3(vec3(x * 7.0, k + 4.0, time * 0.05));
    float prof = smoothstep(-0.07, 0.05, h) * exp(-max(h, 0.0) / tall);
    float ray = n3(vec3(x * 34.0, k * 3.0, time * 0.1)) * 0.6 + n3(vec3(x * 95.0, k * 3.0 + 9.0, time * 0.16)) * 0.4;
    ray = mix(0.5, 0.15 + 1.5 * ray * ray, smoothstep(0.0, 0.12, h) * 0.6 + 0.4);
    float patchy = smoothstep(0.36, 0.78, n3(vec3(a * 2.1 + k * 7.0, k, time * 0.018)));
    vec3 col = mix(vec3(0.10, 0.95, 0.42), vec3(0.08, 0.55, 0.62), smoothstep(0.04, 0.22, h));
    col = mix(col, vec3(0.42, 0.16, 0.72), smoothstep(0.16, 0.5, h));
    acc += col * prof * ray * (0.03 + 0.97 * patchy) * (1.0 - 0.25 * k);
  }
  return acc * wide * smoothstep(0.01, 0.12, d.y);
}

void main() {
  vec3 d = normalize(vDir);
  vec3 ddx = dFdx(d), ddy = dFdy(d); // (afuera de los if: adentro no valen)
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

  vec3 stars = vec3(0.0); // la foto del cielo: va después de la niebla del horizonte
  // Noche: Vía Láctea y aurora, apagadas donde el cielo se funde con la niebla.
  if (night > 0.01 && e > -0.12) {
    if (galRaw > 0.5) {
      if (galOn > 0.5) {
        // Las derivadas, un poco más de lo justo: las estrellas más finas que
        // un píxel titilaban al moverse, como ruido.
        vec3 m = galMat * d;
        vec3 g = textureGrad(galCube, m, galMat * ddx * STAR_SOFT, galMat * ddy * STAR_SOFT).rgb;
        // Noche despejada: solo cerca del suelo hay aire de por medio. Las nubes
        // de la galaxia se deshacen en los últimos grados; los puntos llegan
        // hasta el horizonte. (Más alto o con manchas parecía nublado.)
        vec3 soft = min(g, textureLod(galCube, m, 4.0).rgb);
        vec3 warm = mix(vec3(1.0, 0.8, 0.62), vec3(1.0), smoothstep(0.0, 0.2, e));
        stars = (soft * smoothstep(-0.03, 0.26, e) + (g - soft) * smoothstep(-0.03, 0.15, e)) * warm * galTint * night * night;
      }
    } else {
      vec3 g;
      if (galOn > 0.5) {
        vec3 m = galMat * d;
        g = texture2D(galMap, vec2(atan(m.z, m.x) / 6.2831853, 0.5 + asin(clamp(m.y, -1.0, 1.0)) / 3.14159265)).rgb;
        // Viene toda azul: un poco más cerca del blanco.
        g = mix(vec3(dot(g, vec3(0.2126, 0.7152, 0.0722))) * vec3(1.15, 1.0, 0.9), g, 0.8) * 1.15;
      } else g = milkyWay(d) * 0.16;
      c += g * night * night * smoothstep(0.0, 0.25, max(e, 0.0));
    }
  }
  if (aurora > 0.01) c += auroraAt(d) * 0.3 * aurora;

  c += sunColor * pow(s, 12.0) * 0.35 * sunGlow * (1.0 - 0.8 * moon);
  // Hacia el horizonte el cielo se funde con la niebla (no se ve dónde termina el terreno).
  c = mix(fogColor, c, smoothstep(-0.05, mix(0.22, 0.13, nightSky), e));
  c += stars;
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
    // El halo; la luna es una esfera aparte (buildMoon).
    c += vec3(0.66, 0.76, 0.9) * (pow(s, 420.0) * 0.12 + pow(s, 45.0) * 0.045) * moon;
  }
  // El velo del aire: tapa los detalles (vetas, estrellas, disco) y deja
  // un color apenas más claro hacia arriba y el resplandor del sol, el
  // mismo que el aire sobre el terreno (sin borde entre los dos).
  vec3 veil = fogColor * (1.0 + 0.22 * smoothstep(0.0, 0.7, e)) + hazeSun * pow(s, hazePow);
  // Tapado, no es un color liso: un techo de nubes con panzas y claros, que el
  // viento arrastra. En el horizonte se pierde en el aire (sin borde).
  float oc = overcast * smoothstep(0.03, 0.3, e);
  if (oc > 0.003) {
    vec2 cp = d.xz / (e + 0.22) * 1.15 + cloudFlow;
    vec3 wq = vec3(cp * 0.6, time * 0.018 * roofFlow);
    vec2 warp = vec2(n3(wq), n3(wq + vec3(7.3, 2.1, 4.0))) - 0.5;
    float cn = fbm3(vec3(cp + warp * 1.9, time * 0.03 * roofFlow));
    // Las panzas, oscuras y anchas; los claros, finos, y más luminosos hacia el sol.
    float belly = smoothstep(0.42, 0.72, cn);
    float gap = 1.0 - smoothstep(0.26, 0.46, cn);
    veil *= 1.0 + oc * (0.1 - 0.42 * belly + gap * (0.2 + 0.35 * pow(s, 4.0)));
  }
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

/** Azar repetible (siempre el mismo cielo). */
function random(seed: number): () => number {
  return () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
}

/**
 * Prueba (Juan, 2026-12-11): el cielo es la foto de ESO (tools/night-sky-eso.mjs) tal cual, con sus estrellas y
 * su color, sin las dibujadas. En false: la galaxia sola (galaxia.webp) y las nuestras.
 */
const SKY_ASSET_ONLY: boolean = true;

/** `onBand`: 0..1, cuántas se juntan sobre la galaxia (el plano de normal `galN`). */
function starField(n: number, onBand: number, dim: number, galN: THREE.Vector3, rnd: () => number): THREE.BufferGeometry {
  const v = new THREE.Vector3();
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
}

export class Sky {
  readonly group = new THREE.Group();
  private mat: THREE.ShaderMaterial;
  private stars: THREE.Points;
  private starMat: THREE.PointsMaterial;
  private faint: THREE.Points;
  private faintMat: THREE.PointsMaterial;
  private tmp = new THREE.Color();
  /** Azimut (grados) por donde sale el sol: hacia donde mira el jugador al
   *  arrancar. La mañana lo va llevando a su recorrido de siempre. */
  dawnAz: number | null = null;
  /** Altura (grados) del pico visto desde la salida: el sol sale por detrás, primero el resplandor y después el disco. */
  dawnElev: number | null = null;
  /** Amanecer lento (terrain().dawnByStone): el disco, enorme, sale entero de atrás de la cima, y la luz directa llega recién con él. */
  dawnSlow = false;
  /** 0..1: la noche limpia de la llegada, con dawnSlow: estrellas, Vía Láctea, azul. Se va con el amanecer. */
  nightClear = 0;
  /** 0..1: con dawnSlow, el violeta entre la noche y el sol (de noche queda debajo del negro). */
  violet = 0;
  private starK = 0;
  private bright: THREE.Points | null = null;
  private moon: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  /** A qué distancia van las estrellas y la luna (m). */
  private starDist = 900;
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
        overcast: { value: 0 },
        roofFlow: { value: 1 },
        cloudFlow: { value: new THREE.Vector2() },
        time: { value: 0 },
        night: { value: 0 },
        galMap: { value: null },
        galCube: { value: null },
        nightSky: { value: 0 },
        galMat: { value: new THREE.Matrix3() },
        galOn: { value: 0 },
        galRaw: { value: SKY_ASSET_ONLY ? 1 : 0 },
        galTint: { value: new THREE.Color(1, 1, 1) },
        aurora: { value: 0 },
        moon: { value: 0 },
        moonHalo: { value: 0 },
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
    const rnd = random(3);
    const galN = new THREE.Vector3(0.42, 0.52, -0.74).normalize();
    this.starMat = new THREE.PointsMaterial({ size: 1.7, sizeAttenuation: false, vertexColors: true, transparent: true, opacity: 0, depthWrite: false, fog: false });
    this.stars = new THREE.Points(starField(1100, 0, 1.3, galN, rnd), this.starMat);
    this.stars.frustumCulled = false;
    this.group.add(this.stars);
    this.faintMat = this.starMat.clone();
    this.faintMat.size = 1.1;
    this.faint = new THREE.Points(starField(4000, 0.97, 0.55, galN, rnd), this.faintMat);
    this.faint.frustumCulled = false;
    this.group.add(this.faint);
    // La luna, después de las estrellas (las tapa) y antes que todo lo demás (la nieve que vuela).
    this.stars.renderOrder = this.faint.renderOrder = -9;
    this.moon = buildMoon();
    this.moon.renderOrder = -8;
    this.group.add(this.moon);
  }

  /**
   * La noche de la llegada (Juan: más linda antes del sol): una galaxia de
   * verdad (la que eligió él, tools/night-sky.mjs), con el núcleo bajo sobre
   * el desierto, hacia donde se mira al empezar, y la banda subiendo a la
   * derecha; y unas pocas estrellas grandes que titilan. `far`: hasta dónde
   * dibuja la cámara (más acá de la montaña, las estrellas le quedaban adelante).
   */
  setupNight(yaw: number, far: number): void {
    const u = this.mat.uniforms;
    // En la imagen: el núcleo y hacia dónde sigue la banda. En el mundo: dónde van.
    const frame = (c: THREE.Vector3, t: THREE.Vector3) => {
      c.normalize();
      t.addScaledVector(c, -t.dot(c)).normalize();
      return new THREE.Matrix4().makeBasis(c, t, new THREE.Vector3().crossVectors(c, t));
    };
    const onMap = (px: number, py: number) => {
      const lon = (px / 1024) * 2 * Math.PI, lat = (0.5 - py / 512) * Math.PI;
      return new THREE.Vector3(Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon));
    };
    const az = yaw + 0.14, el = SKY_ASSET_ONLY ? 0.46 : 0.27, lean = 0.9;
    const core = new THREE.Vector3(-Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
    const up = new THREE.Vector3(Math.cos(az) * Math.cos(lean), Math.sin(lean), -Math.sin(az) * Math.cos(lean));
    const map = SKY_ASSET_ONLY ? frame(onMap(512, 260), onMap(640, 256)) : frame(onMap(250, 180), onMap(380, 385)), world = frame(core, up);
    const galN = new THREE.Vector3().setFromMatrixColumn(world, 2);
    (u.galMat.value as THREE.Matrix3).setFromMatrix4(map.multiply(world.clone().transpose()));
    if (SKY_ASSET_ONLY) {
      const faces = ['px', 'nx', 'py', 'ny', 'pz', 'nz'].map((f) => `${f}.webp`);
      loadCubeTexture(faces.map((f) => `${import.meta.env.BASE_URL}textures/cielo/${f}`), (tex) => {
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.generateMipmaps = true;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        u.galCube.value = tex;
        u.galOn.value = 1;
      });
    } else loadTexture(`${import.meta.env.BASE_URL}textures/galaxia.webp`, (tex) => {
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.wrapS = THREE.RepeatWrapping;
      tex.generateMipmaps = false;
      tex.minFilter = THREE.LinearFilter;
      u.galMap.value = tex;
      u.galOn.value = 1;
    });

    const k = (far * 0.95) / 900;
    this.starDist = 900 * k;
    if (SKY_ASSET_ONLY) {
      this.stars.visible = this.faint.visible = false;
      return;
    }

    const rnd = random(11);
    this.faint.geometry.dispose();
    this.faint.geometry = starField(4000, 0.9, 0.3, galN, rnd);
    // Suman luz: apagadas cerca del horizonte, tapaban (puntos negros).
    this.starMat.blending = this.faintMat.blending = THREE.AdditiveBlending;
    for (const p of [this.stars, this.faint]) {
      p.scale.setScalar(k);
      // Cerca del horizonte las apaga el aire.
      const pos = p.geometry.getAttribute('position'), col = p.geometry.getAttribute('color');
      for (let i = 0; i < pos.count; i++) {
        const a = smoothstep(0.02, 0.22, pos.getY(i) / 900);
        const b = p === this.stars ? 0.6 * a : a;
        col.setXYZ(i, col.getX(i) * b, col.getY(i) * b, col.getZ(i) * b);
      }
    }
    const N = 130;
    const pos = new Float32Array(N * 3), col = new Float32Array(N * 3), ph = new Float32Array(N * 2);
    for (let i = 0; i < N; i++) {
      const y = 0.06 + 0.92 * rnd(), th = rnd() * Math.PI * 2, r = Math.sqrt(1 - y * y);
      pos.set([Math.cos(th) * r * 900, y * 900, Math.sin(th) * r * 900], i * 3);
      const b = (0.35 + 0.65 * rnd() ** 3) * smoothstep(0.04, 0.25, y), warm = rnd();
      col.set(warm < 0.25 ? [b, b * 0.82, b * 0.62] : warm > 0.6 ? [b * 0.75, b * 0.87, b] : [b, b, b * 0.97], i * 3);
      ph.set([rnd() * 6.28, 2.2 + 1.8 * rnd()], i * 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('ph', new THREE.BufferAttribute(ph, 2));
    const m = new THREE.ShaderMaterial({
      uniforms: { time: this.mat.uniforms.time, k: { value: 0 } },
      vertexShader: `attribute vec3 color; attribute vec2 ph; uniform float time; varying vec3 vC;
void main() {
  vC = color * (0.8 + 0.2 * sin(time * ph.y + ph.x) * sin(time * ph.y * 0.37 + ph.x * 2.0));
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = 1.6 + ph.y;
}`,
      fragmentShader: `uniform float k; varying vec3 vC;
void main() {
  float r = length(gl_PointCoord - 0.5) * 2.0;
  gl_FragColor = vec4(vC * k * exp(-r * r * 3.0) * (1.0 - smoothstep(0.8, 1.0, r)) * 1.5, 1.0);
}`,
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    });
    this.bright = new THREE.Points(g, m);
    this.bright.frustumCulled = false;
    this.bright.renderOrder = -9;
    this.bright.scale.setScalar(k);
    this.group.add(this.bright);
  }

  private setStars(mix: number): void {
    const k = this.starK;
    const op = this.mat.uniforms.moon.value * (1 - mix);
    this.moon.material.uniforms.op.value = op;
    this.moon.visible = op > 0.001;
    this.starMat.opacity = k * (1 - mix);
    this.faintMat.opacity = k ** 2 * (1 - mix);
    this.mat.uniforms.night.value = k * (1 + 0.25 * this.nightClear) * (1 - mix);
    if (this.bright) {
      (this.bright.material as THREE.ShaderMaterial).uniforms.k.value = this.nightClear * (1 - mix);
      this.bright.visible = this.nightClear > 0.001;
    }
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

  /** El techo de nubes cuando está tapado: cuánto relieve (0..1) y cuánto lo corre el viento en este cuadro. */
  setOvercast(k: number, dx: number, dz: number): void {
    this.mat.uniforms.overcast.value = k;
    this.mat.uniforms.roofFlow.value = P.skyRoofFlow;
    const f = this.mat.uniforms.cloudFlow.value as THREE.Vector2;
    f.set(f.x - dx, f.y - dz);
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
    // La Vía Láctea, la aurora y la luna se tapan igual que las estrellas.
    const u = this.mat.uniforms;
    this.setStars(mix);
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
    const day = i + 1 < DAY;
    const elev = swap ? b.sunElev : day ? arc(i, k, (q) => q.sunElev, ELEV_M) : L(a.sunElev, b.sunElev);
    let az = swap ? b.sunAz : day ? arc(i, k, (q) => q.sunAz, AZ_M) : L(a.sunAz, b.sunAz);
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
    let direct = 1;
    if (this.dawnElev !== null && t < 0.42) {
      // Lento: arranca con el disco entero abajo del borde (con su halo).
      const hide = 1.3 * P.sunSize + 0.6;
      const over = this.dawnSlow ? -hide + (hide + 6) * smoothstep(0, 0.11, t) : -5 + 11 * smoothstep(0.05, 0.11, t);
      const rise = this.dawnElev + over;
      if (this.dawnSlow) {
        // De noche, la de siempre; aclarando no sube (el sol sigue tapado).
        const hid = 1 - 0.7 * smoothstep(0, 0.022, t);
        direct = hid + (1 - hid) * smoothstep(-P.sunSize, 0.6 * P.sunSize, over);
      }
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
    sun.intensity = direct * L(a.sunI, b.sunI) * Math.min(1, Math.max(0.15, (elev + 6) / 8));
    lerpHex(a.hemiSky, b.hemiSky, k, hemi.color);
    lerpHex(a.hemiGround, b.hemiGround, k, hemi.groundColor);
    // Menos relleno: lo que no ve el sol cae a oscuro (Doré).
    hemi.intensity = L(a.hemiI, b.hemiI) * P.doreFill;
    lerpHex(a.fog, b.fog, k, fog.color);
    this.state.fogNear = L(a.fogNear, b.fogNear);
    this.state.fogFar = L(a.fogFar, b.fogFar);
    this.state.exposure = L(a.exposure, b.exposure);
    this.state.night = L(a.stars, b.stars);
    this.nightClear = this.dawnSlow ? 1 - smoothstep(0, 0.024, t) : 0;
    this.starK = Math.max(this.state.night, this.nightClear);
    this.violet = smoothstep(0, 0.45, this.nightClear);
    u.nightSky.value = this.nightClear;
    (u.galTint.value as THREE.Color).setRGB(1, 1, 1);
    if (this.nightClear > 0) {
      // Estrellada y negra como la foto (Juan, 2026-12-11; la probó nublada y
      // volvió a esta). Aclarando pasa por el violeta, y el ámbar queda para el sol.
      const n = this.nightClear, c = this.tmp, v = 0.85 * this.violet, black = 0.96 * smoothstep(0.5, 1, n);
      const mixTo = (col: THREE.Color, violet: number, night: number) => col.lerp(c.set(violet), v).lerp(c.set(night), black);
      mixTo(u.zenith.value as THREE.Color, 0x1e1440, 0x030408);
      mixTo(u.horizon.value as THREE.Color, 0x4c2e66, 0x2b2a31);
      mixTo(fog.color, 0x3c2654, 0x2b2a31);
      hemi.color.lerp(c.set(0x5c6c9c), 0.5 * n);
      (u.galTint.value as THREE.Color).lerp(c.setRGB(0.85, 0.6, 1.2), 1 - smoothstep(0.4, 1, n));
    }
    this.setStars(0);
    // Ya de noche cerrada, sobre las nubes: la aurora y la luna (que ocupa
    // el lugar del sol desde 0.8; ver la interpolación de arriba).
    this.auroraBase = Math.min(1, Math.max(0, (t - 0.84) / 0.08));
    u.aurora.value = this.auroraBase;
    u.moon.value = Math.min(1, Math.max(0, (t - 0.8) / 0.04)) * Math.min(1, Math.max(0, this.state.sunDir.y / 0.05));
    this.group.position.copy(cam.position);
    this.moon.position.copy(this.state.sunDir).multiplyScalar(this.starDist);
    this.moon.scale.setScalar(this.starDist * MOON_R);
    this.moon.lookAt(cam.position);
  }
}

/** Radio aparente de la luna (rad): ~13 veces la real, para que se lean los cráteres. */
const MOON_R = 0.06;

/**
 * La luna: una esfera con el color y el relieve de «The Moon» de
 * SebastianSosnowski (Sketchfab, CC BY 4.0), casi llena. La luz le pega de
 * costado, así los cráteres se marcan junto a la sombra. Mira siempre hacia
 * acá con la cara de siempre (+Z); las imágenes vienen con el norte abajo.
 */
function buildMoon(): THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial> {
  const load = (name: string, srgb: boolean) => {
    const t = loadTexture(`${import.meta.env.BASE_URL}textures/${name}`);
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = THREE.RepeatWrapping;
    t.anisotropy = 4;
    return t;
  };
  const mat = new THREE.ShaderMaterial({
    uniforms: { map: { value: load('luna.webp', true) }, relief: { value: load('luna_relieve.webp', false) }, op: { value: 0 } },
    vertexShader: `varying vec3 vN;
void main() {
  vN = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`,
    fragmentShader: `uniform sampler2D map;
uniform sampler2D relief;
uniform float op;
varying vec3 vN;
void main() {
  vec3 n = normalize(vN);
  float lon = atan(n.x, n.z), lat = asin(clamp(n.y, -1.0, 1.0));
  vec2 uv = vec2(0.5 + lon / 6.2831853, 0.5 - lat / 3.14159265);
  vec3 alb = texture2D(map, uv).rgb;
  vec3 b = texture2D(relief, uv).xyz * 2.0 - 1.0;
  vec3 east = vec3(cos(lon), 0.0, -sin(lon));
  vec3 south = vec3(sin(lat) * sin(lon), -cos(lat), sin(lat) * cos(lon));
  vec3 nb = normalize(n + (east * b.x + south * b.y) * 1.1);
  vec3 L = normalize(vec3(-0.62, 0.3, 0.72));
  float lit = smoothstep(0.0, 0.55, dot(nb, L)) * smoothstep(-0.12, 0.12, dot(n, L));
  // Los mares, bien oscuros; las tierras altas, plata.
  float v = dot(alb, vec3(0.2126, 0.7152, 0.0722));
  vec3 c = pow(v * 1.9, 1.35) * vec3(0.98, 0.97, 0.93) * lit * 0.95 + vec3(0.010, 0.014, 0.022);
  gl_FragColor = vec4(c, op * smoothstep(0.0, 0.18, n.z));
}`,
    transparent: true, depthWrite: false, fog: false,
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), mat);
  m.name = 'luna';
  m.frustumCulled = false;
  return m;
}
