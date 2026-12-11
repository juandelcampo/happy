// Lluvia, salpicaduras y nieve. Todo se mueve en la placa de video: un lote
// fijo de partículas en una caja que envuelve a la cámara, sin física.
//
// - Nada sale de adentro de la montaña: una imagen chica de alturas del
//   terreno alrededor de la cámara (se rehace de a poco al moverse) le dice
//   a cada partícula dónde está el suelo; lo que queda debajo no se dibuja.
// - Gotas: tiras transparentes que solo brillan (suman la luz del aire, el
//   color de la niebla), la punta más que la cola; cada una
//   con su largo, grosor y brillo. Cerca de la cámara se desvanecen.
// - Salpicaduras: donde pega la lluvia saltan apenas unas gotitas, muy
//   tenues, fijas en el mundo (no se arrastran con la cámara). También
//   sobre la piedra y los brazos.
// - Gotas de cerca: una segunda capa chica pegada a la cámara, con gotas
//   finas y cortas que pasan entre los ojos y la piedra.
// - Copos: de tamaños variados y con tope (uno pegado a la cámara no se
//   vuelve una bola), con un remolino irregular; se apagan al tocar el suelo.
//   Al tocar el suelo o la piedra se posan: quedan quietos donde cayeron y
//   se derriten de a poco (en la piedra, más rápido).
//   Una segunda capa, chica y densa, pegada a la cámara: copos que pasan
//   entre los ojos y la piedra (la piedra y los brazos los tapan).

import * as THREE from 'three';
import { heightAt } from './terrain.ts';
import { ROCK_AXES } from './rockShape.ts';
import { drawWithPuffs, puffDepth } from '../render/puffs.ts';

const DROPS = 9000;
const SPLASHES = 1600;
const SPLASH_PARTS = 3; // gotitas por salpicadura
const SURF_SPLASHES = 40; // sobre la piedra y los brazos
const NEAR_DROPS = 40; // gotas de cerca (la misma densidad que las de lejos, un poco más)
const FLAKES = 12000; // la tormenta (nieve 1); una nevada usa la mitad
const DUST = 2600;
const DUST_BOX = new THREE.Vector3(48, 12, 48);
const NEAR_FLAKES = 1000; // copos de cerca: entre los ojos y la piedra
const NEAR_BOX = new THREE.Vector3(4, 4.4, 4);
const NEAR_DROP = 0.8; // m que baja la caja de cerca: que sus copos lleguen al suelo
const BOX = new THREE.Vector3(36, 24, 36); // caja alrededor de la cámara (m)
const HMAP = 64; // celdas de la imagen de alturas
const HSIZE = 44; // m que cubre

/**
 * Techos: lo que tapa la lluvia y la nieve aunque no sea el suelo (la roca
 * que cuelga sobre la cornisa). Cada uno da la altura de su techo en (x, z),
 * o null fuera: ahí no cae nada por debajo.
 */
export const PRECIP_ROOFS: ((x: number, z: number) => number | null)[] = [];

/** Funciones comunes de los shaders: azar y altura del suelo. */
const common = /* glsl */ `
uniform sampler2D hmap;
uniform vec2 hOrigin;   // centro de la imagen de alturas (mundo, xz)
uniform float hSize;
float hash1(float n) { return fract(sin(n) * 43758.5453); }
float ground(vec2 xz) {
  vec2 uv = (xz - hOrigin) / hSize + 0.5;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return -1e5;
  // Interpolada a mano (las texturas de float no siempre se filtran): los
  // copos posados quedan sobre la ladera, no en escalones.
  vec2 t = uv * ${HMAP}.0 - 0.5;
  vec2 f = fract(t);
  vec2 c = (floor(t) + 0.5) / ${HMAP}.0;
  float d = 1.0 / ${HMAP}.0;
  float a = texture2D(hmap, c).r, b = texture2D(hmap, c + vec2(d, 0.0)).r;
  float e = texture2D(hmap, c + vec2(0.0, d)).r, g = texture2D(hmap, c + vec2(d, d)).r;
  return mix(mix(a, b, f.x), mix(e, g, f.x), f.y);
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
uniform vec2 windOff; // lo que el viento lleva corrido (m): la suma, no viento × tiempo
uniform float fall;
uniform float len;
uniform float width;
uniform vec2 nearFade;   // m: desde dónde hasta dónde aparece al alejarse de la cámara
varying vec2 vUv;
varying float vAlpha;
${common}
void main() {
  float id = dot(seed, vec3(12.9898, 78.233, 37.719));
  float h1 = hash1(id), h2 = hash1(id + 1.3), h3 = hash1(id + 2.7), h4 = hash1(id + 4.1);
  vec3 vel = vec3(wind.x, -fall * (0.85 + 0.3 * h1), wind.y);
  vec3 head = wrap(seed * box + vec3(windOff.x, vel.y * time, windOff.y), center, box);
  vec3 dir = normalize(vel);
  float L = len * (0.6 + 0.8 * h2);
  vec3 pos = head - dir * L * (1.0 - corner.y);
  vec3 toCam = normalize(cameraPosition - pos);
  vec3 side = normalize(cross(dir, toCam));
  pos += side * corner.x * width * (0.6 + 0.9 * h3);
  float dCam = distance(pos, cameraPosition);
  float near = smoothstep(nearFade.x, nearFade.y, dCam); // pegada a la cámara: no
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
  // Transparente: solo se ve el reflejo, un filo fino en el medio, más
  // fuerte en la punta; la cola y los bordes no se ven.
  float a = pow(vUv.y, 1.6) * pow(1.0 - abs(vUv.x), 3.0);
  gl_FragColor = vec4(color, opacity * vAlpha * a);
}`;

// Cada salpicadura son SPLASH_PARTS gotitas que saltan apenas desde donde
// pegó la gota, sobre la tierra (no hay anillo: eso sería un charco). Las
// salpicaduras están fijas en el mundo, en una baldosa de lado 2·radius que
// envuelve a la cámara: al caminar no se arrastran con ella.
const splashVert = /* glsl */ `
attribute vec3 seed;
attribute float part;    // qué gotita de la salpicadura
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
  float sp = rate * (0.7 + 0.6 * hash1(id));
  float t = time * sp + hash1(id + 9.1);
  float cycle = floor(t);
  vLife = fract(t);
  float D = radius * 2.0;
  vec2 cell = seed.xz * D + vec2(hash1(id + cycle * 1.7), hash1(id + cycle * 3.1)) * D;
  vec2 xz = mod(cell - center.xz + radius, D) - radius + center.xz;
  float r = distance(xz, center.xz);
  vec3 p = vec3(xz.x, ground(xz) + 0.005, xz.y);
  float secs = vLife / sp; // s desde que pegó
  // Gotita: sale para un costado y un poco arriba (1 a 3 cm), y cae.
  float k = hash1(id + cycle * 5.3 + part * 7.7);
  float ang = hash1(id + cycle * 2.9) * 6.2832 + part * 2.4 + k;
  float vh = 0.2 + 0.3 * hash1(id + cycle * 2.3 + part * 3.9);
  float vu = 0.45 + 0.35 * k;
  p += vec3(cos(ang) * vh * secs, vu * secs - 4.9 * secs * secs, sin(ang) * vh * secs);
  if (p.y < ground(xz)) vLife = 1.0; // ya cayó
  float dCam = distance(p, cameraPosition);
  vAlpha = (1.0 - smoothstep(radius * 0.5, radius, r)) * step(-1e4, p.y) * smoothstep(0.5, 1.5, dCam);
  vec4 mv = viewMatrix * vec4(p, 1.0);
  gl_PointSize = clamp(1500.0 * (0.006 + 0.004 * k) / max(0.5, -mv.z), 1.0, 6.0);
  gl_Position = projectionMatrix * mv;
}`;
const splashFrag = /* glsl */ `
uniform float opacity;
uniform vec3 color;
varying float vLife;
varying float vAlpha;
void main() {
  if (vLife > 0.4) discard; // dura un instante
  float k = vLife / 0.4;
  float a = smoothstep(0.5, 0.0, length(gl_PointCoord - 0.5)) * (1.0 - k * k);
  gl_FragColor = vec4(color, opacity * vAlpha * a);
}`;

// Salpicaduras sobre la piedra (arriba de su elipsoide, un poco hacia
// adentro: lo que queda metido en la piedra real no se ve) y sobre los
// brazos (encima de hombro–codo y codo–muñeca). Van pegadas a lo que mojan.
const surfSplashVert = /* glsl */ `
attribute vec3 seed;
attribute float part;
uniform float time;
uniform float rate;
uniform vec3 arm[6];     // hombro, codo, muñeca; los dos brazos
uniform float armOn;
uniform mat4 rockMat;
uniform mat4 rockInv;
uniform vec3 rockAxes;
varying float vLife;
varying float vAlpha;
${common}
void main() {
  float id = dot(seed, vec3(12.9898, 78.233, 37.719));
  float sp = rate * (0.7 + 0.6 * hash1(id));
  float t = time * sp + hash1(id + 9.1);
  float cycle = floor(t);
  vLife = fract(t);
  float h1 = hash1(id + cycle * 6.1), h2 = hash1(id + cycle * 8.3), h3 = hash1(id + cycle * 2.9);
  vec3 p;
  float ok = 1.0;
  if (hash1(id + cycle * 4.7) < 0.5) {
    float seg = floor(h1 * 4.0);
    vec3 A = seg < 1.0 ? arm[0] : seg < 2.0 ? arm[1] : seg < 3.0 ? arm[3] : arm[4];
    vec3 B = seg < 1.0 ? arm[1] : seg < 2.0 ? arm[2] : seg < 3.0 ? arm[4] : arm[5];
    float rad = mod(seg, 2.0) < 1.0 ? 0.04 : 0.03;
    vec3 side = normalize(cross(B - A, vec3(0.0, 1.0, 0.0)) + vec3(1e-4));
    p = mix(A, B, 0.1 + 0.85 * h2) + vec3(0.0, rad, 0.0) + side * (h3 - 0.5) * rad * 1.2;
    ok = armOn;
  } else {
    // Arriba de la piedra: una dirección del mundo hacia arriba, llevada a la piedra.
    float c = sqrt(h2);
    float az = h1 * 6.2832;
    vec3 d = vec3(cos(az) * sqrt(1.0 - c * c), c, sin(az) * sqrt(1.0 - c * c));
    vec3 q = normalize(mat3(rockInv) * d);
    p = (rockMat * vec4(q * rockAxes, 1.0)).xyz;
  }
  float secs = vLife / sp;
  float k = hash1(id + cycle * 5.3 + part * 7.7);
  float ang = h3 * 6.2832 + part * 2.4 + k;
  float vh = 0.15 + 0.25 * hash1(id + cycle * 2.3 + part * 3.9);
  float vu = 0.4 + 0.35 * k;
  float rise = vu * secs - 4.9 * secs * secs;
  if (rise < 0.0) vLife = 1.0; // ya cayó
  p += vec3(cos(ang) * vh * secs, rise, sin(ang) * vh * secs);
  float dCam = distance(p, cameraPosition);
  vAlpha = ok * smoothstep(0.15, 0.35, dCam);
  vec4 mv = viewMatrix * vec4(p, 1.0);
  gl_PointSize = clamp(1500.0 * (0.0025 + 0.0015 * k) / max(0.1, -mv.z), 1.0, 4.0);
  gl_Position = projectionMatrix * mv;
  if (vAlpha < 0.003) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;

const snowVert = /* glsl */ `
attribute vec3 seed;
uniform float time;
uniform vec3 box;
uniform vec3 center;
uniform vec2 wind;
uniform vec2 windOff; // lo que el viento lleva corrido (m): la suma, no viento × tiempo
uniform vec3 size;       // x: base, y: variación (px a 1 m); z: tope en px
uniform vec2 nearFade;   // m: desde dónde hasta dónde aparece al alejarse de la cámara
uniform mat4 rockInv;    // mundo → piedra (la piedra como elipsoide de semiejes rockAxes)
uniform vec3 rockAxes;
uniform vec2 melt;       // s que dura un copo posado: x en el suelo, y sobre la piedra
uniform vec2 focus;      // m: más cerca que x, del todo fuera de foco; desde y, nítido
varying float vAlpha;
varying float vBlur;
varying float vPosed;
${common}
float h1, h2, h3;
// Remolino irregular: cada copo con su ritmo.
vec3 swirl(float t) {
  return vec3(
    sin(t * (0.6 + h2) + h3 * 40.0) * 0.5 + sin(t * 1.7 + h1 * 17.0) * 0.15,
    sin(t * 0.9 + h2 * 30.0) * 0.12,
    cos(t * (0.5 + h3) + h1 * 40.0) * 0.5 + cos(t * 2.1 + h2 * 13.0) * 0.15);
}
void main() {
  float id = dot(seed, vec3(12.9898, 78.233, 37.719));
  h1 = hash1(id); h2 = hash1(id + 1.3); h3 = hash1(id + 2.7);
  float h4 = hash1(id + 4.1);
  vec3 vel = vec3(wind.x * (0.6 + 0.4 * h2), -(0.7 + 0.7 * h1), wind.y * (0.6 + 0.4 * h2));
  // Dónde estaría si nada lo frenara (en la caja que sigue a la cámara).
  vec3 base = wrap(seed * box + vec3(windOff.x, 0.0, windOff.y) * (0.6 + 0.4 * h2) + vec3(0.0, vel.y * time, 0.0), center, box);
  vec3 p = base + swirl(time);
  float since = -1.0;  // s desde que se posó (−1: todavía en el aire)
  float melting = 1.0;
  // ¿Le pegó a la piedra? Se mira hacia atrás en su camino: el primer
  // punto donde entró al elipsoide.
  vec3 q = (rockInv * vec4(p, 1.0)).xyz / rockAxes;
  vec3 v = (rockInv * vec4(vel, 0.0)).xyz / rockAxes;
  float vv = dot(v, v), qv = dot(q, v);
  float disc = qv * qv - vv * (dot(q, q) - 1.0);
  if (disc > 0.0) {
    float tHit = (qv + sqrt(disc)) / vv;
    if (tHit > 0.0) {
      since = tHit;
      melting = melt.y * (0.6 + 0.8 * h4);
      // Queda donde tocó (con el remolino de ese momento).
      p = base - vel * tHit + swirl(time - tHit);
    }
  }
  // ¿Llegó al suelo? Se queda donde cayó, quieto, hasta derretirse.
  if (since < 0.0) {
    float g = ground(p.xz);
    if (p.y < g) {
      float tLand = (g - p.y) / -vel.y;
      vec3 l = base - vel * tLand + swirl(time - tLand);
      since = tLand;
      melting = melt.x * (0.6 + 0.8 * h4);
      p = vec3(l.x, ground(l.xz) + 0.015, l.z);
    }
  }
  float dCam = distance(p, cameraPosition);
  float life = since < 0.0 ? 1.0 : 1.0 - smoothstep(0.0, melting, since);
  // Muy cerca de los ojos, fuera de foco: un disco más grande, difuso y
  // tenue (la misma luz repartida en más lugar). Los posados, en foco.
  float blur = since < 0.0 ? 1.0 - smoothstep(focus.x, focus.y, dCam) : 0.0;
  float spread = 1.0 + 3.0 * blur;
  vBlur = blur;
  vPosed = since < 0.0 ? 0.0 : 1.0;
  vAlpha = edgeFade(p, center, box) * smoothstep(nearFade.x, nearFade.y, dCam) * (0.55 + 0.45 * h3) * life
    / pow(spread, 1.4);
  vec4 mv = viewMatrix * vec4(p, 1.0);
  // Tamaño según la distancia, con tope; al derretirse se achica.
  float k = since < 0.0 ? 1.0 : mix(0.45, 1.0, life);
  gl_PointSize = clamp((size.x + size.y * h2) * k * spread / max(0.1, -mv.z), 1.0, size.z * spread);
  gl_Position = projectionMatrix * mv;
  if (vAlpha < 0.003) gl_Position = vec4(2.0, 2.0, 2.0, 1.0); // fuera de la pantalla
}`;
const snowFrag = /* glsl */ `
uniform float opacity;
uniform vec3 tint;       // la luz del aire (el color de la niebla)
uniform float tintMix;   // cuánto la toma (0: blanco puro)
varying float vAlpha;
varying float vBlur;
varying float vPosed;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c);
  float sharp = smoothstep(0.5, 0.15, d);
  float soft = exp(-d * d * 14.0) * smoothstep(0.5, 0.4, d);
  float a = mix(sharp, soft, vBlur);
  // No brillan solos: toman la luz que hay (posados, todavía más).
  vec3 col = mix(vec3(0.96, 0.97, 1.0), tint, clamp(tintMix + 0.3 * vPosed, 0.0, 1.0));
  gl_FragColor = vec4(col, opacity * vAlpha * a);
}`;

// Polvo (la ladera): el viento seco lo arrastra pegado al suelo. Llega en
// cortinas (frentes que corren con el viento) y con las ráfagas: entre una y
// otra, casi nada. Granos de arena que pasan rápido (se ven como rayitas
// cortas, corridas por el viento) y bocanadas tenues, deshilachadas.
const dustVert = /* glsl */ `
attribute vec3 seed;
uniform float time;
uniform vec3 box;
uniform vec3 center;
uniform vec2 wind;
uniform vec2 windOff;
uniform float gust;     // 0..1: cuánto sopla ahora
varying float vAlpha;
varying float vSoft;
varying vec2 vDir;      // grano: hacia dónde corre, en la pantalla
varying float vThin;    // grano: medio grosor (en el cuadradito del punto)
varying float vSeed;
varying vec2 vFoot;     // bocanada: a qué altura del suelo está (m) y cuánto mide
varying float vViewZ;   // a qué distancia de la cámara (m, en la vista)
${common}
void main() {
  float id = dot(seed, vec3(12.9898, 78.233, 37.719));
  float h1 = hash1(id), h2 = hash1(id + 1.3), h3 = hash1(id + 2.7);
  bool puff = h2 > 0.8;
  vSeed = h3 * 91.0 + h1 * 17.0;
  // Corre con el viento, más rápido que la lluvia (y los granos más que las bocanadas).
  float sp = puff ? 1.1 + 0.3 * h3 : 1.6 + 0.6 * h3;
  vec3 p = wrap(seed * box + vec3(windOff.x, 0.0, windOff.y) * sp, center, box);
  float g = ground(p.xz);
  float lift = puff ? 0.3 + h1 * 2.0 : 0.04 + h1 * h1 * 1.4;
  p.y = g + lift + sin(time * (1.3 + h3) + h2 * 30.0) * (puff ? 0.25 : 0.1);
  // Las cortinas: frentes de través al viento, ondulados, que corren con él.
  vec2 wd = normalize(wind + vec2(1e-4, 0.0));
  vec2 q = p.xz - windOff * 1.35;
  float along = dot(q, wd), across = dot(q, vec2(-wd.y, wd.x));
  float front = 0.5 + 0.5 * sin(along / 7.0 + 1.8 * sin(across / 19.0) + 0.7 * sin(across / 7.3 + 2.0));
  float curtain = smoothstep(0.35, 0.95, front) * (0.35 + 0.65 * gust);
  float dCam = distance(p, cameraPosition);
  vSoft = puff ? 1.0 : 0.0;
  vAlpha = (g < -1e4 ? 0.0 : 1.0) * curtain * edgeFade(vec3(p.x, center.y, p.z), center, box)
    * smoothstep(puff ? 2.0 : 0.3, puff ? 5.0 : 0.9, dCam) * (puff ? 0.16 : 0.7) * (0.4 + 0.6 * h3)
    * (1.0 - 0.5 * h1);
  vec4 mv = viewMatrix * vec4(p, 1.0);
  vec4 clip = projectionMatrix * mv;
  gl_Position = clip;
  vViewZ = -mv.z;
  vFoot = vec2(1.0, 0.0);
  float px = 900.0 / max(0.1, -mv.z); // px por metro a esa distancia
  if (puff) {
    gl_PointSize = clamp((0.6 + 1.0 * h1) * px, 2.0, 260.0);
    // Se estira hacia donde corre.
    vec4 c2 = projectionMatrix * viewMatrix * vec4(p + vec3(wind.x, 0.0, wind.y) * 0.03, 1.0);
    vec2 sd = c2.xy / c2.w - clip.xy / clip.w;
    sd.y = -sd.y;
    vDir = length(sd) > 1e-5 ? normalize(sd) : vec2(1.0, 0.0);
    vThin = 0.5;
    vFoot = vec2(p.y - g, gl_PointSize / px);
  } else {
    // Un grano: lo que corre en un cuadro (la rayita), de grosor un pixel.
    vec3 v = vec3(wind.x, 0.0, wind.y) * sp;
    vec4 c2 = projectionMatrix * viewMatrix * vec4(p + v * 0.03, 1.0);
    vec2 sd = (c2.xy / c2.w - clip.xy / clip.w);
    sd.y = -sd.y; // gl_PointCoord va hacia abajo
    float len = clamp(length(sd) * 400.0 + (0.008 + 0.01 * h3) * px, 1.5, 22.0);
    gl_PointSize = len;
    vDir = length(sd) > 1e-6 ? normalize(sd) : vec2(1.0, 0.0);
    vThin = clamp(0.6 / len, 0.03, 0.5);
    vAlpha *= clamp(1.6 / len + 0.35, 0.0, 1.0);
  }
}`;

const dustFrag = /* glsl */ `
uniform float opacity;
uniform vec3 tint;   // la luz del aire (el color de la niebla)
uniform vec3 sand;
varying float vAlpha;
varying float vSoft;
varying vec2 vDir;
varying float vThin;
varying float vSeed;
varying vec2 vFoot;
varying float vViewZ;
uniform float time;
uniform sampler2D uDepth; // el suelo y las rocas ya dibujados (post.ts)
uniform vec2 uRes;
uniform vec2 uNF;
uniform float uSoft;
float hh(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vn(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hh(i), hh(i + vec2(1, 0)), f.x), mix(hh(i + vec2(0, 1)), hh(i + vec2(1, 1)), f.x), f.y);
}
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float a;
  if (vSoft > 0.5) {
    // Bocanada: una voluta estirada por el viento, que se revuelve mientras
    // corre y se deshace en jirones por la cola.
    vec2 w = vec2(dot(c, vDir), dot(c, vec2(-vDir.y, vDir.x)));
    float d = length(w * vec2(1.0, 1.45));
    vec2 q = w * vec2(3.0, 5.5) + vSeed;
    vec2 curl = vec2(vn(q * 0.8 + time * 0.35), vn(q * 0.8 + 19.0 - time * 0.3)) - 0.5;
    float n = vn(q + curl * 2.2) * 0.55 + vn(q * 2.3 + curl * 3.0 - time * 0.4) * 0.3 + vn(q * 5.1 - vSeed) * 0.15;
    a = smoothstep(0.5, 0.05, d) * smoothstep(0.32, 0.8, n + 0.35 - d + 0.25 * w.x);
    // Contra el suelo se esfuma (cortada, dejaba una línea recta). Con la
    // profundidad de lo dibujado, como el humo (puffs.ts): vale también en
    // pendiente; sin ella, solo la altura sobre el suelo bajo el centro.
    if (uSoft > 0.5) {
      float zb = texture2D(uDepth, gl_FragCoord.xy / uRes).x * 2.0 - 1.0;
      float scene = 2.0 * uNF.x * uNF.y / (uNF.y + uNF.x - zb * (uNF.y - uNF.x));
      float front = vViewZ - 0.5 * vFoot.y * sqrt(max(0.0, 1.0 - 4.0 * dot(c, c)));
      float k = clamp((scene - front) / max(0.05, 0.6 * vFoot.y), 0.0, 1.0);
      a *= k * k * (3.0 - 2.0 * k);
    } else {
      a *= smoothstep(0.0, 0.35, vFoot.x - c.y * vFoot.y);
    }
  } else {
    // Grano: una rayita en la dirección en que corre.
    float along = dot(c, vDir), side = dot(c, vec2(-vDir.y, vDir.x));
    a = smoothstep(vThin, vThin * 0.3, abs(side)) * smoothstep(0.5, 0.3, abs(along));
    // Detrás de una roca o del suelo, no se ve (la placa no compara profundidades).
    if (uSoft > 0.5) {
      float zb = texture2D(uDepth, gl_FragCoord.xy / uRes).x * 2.0 - 1.0;
      float scene = 2.0 * uNF.x * uNF.y / (uNF.y + uNF.x - zb * (uNF.y - uNF.x));
      a *= clamp((scene - vViewZ) / 0.08 + 0.5, 0.0, 1.0);
    }
  }
  gl_FragColor = vec4(tint * sand, opacity * vAlpha * a);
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
  private rainNear: THREE.Mesh;
  private splash: THREE.Points;
  private surfSplash: THREE.Points;
  private rockMat = new THREE.Matrix4();
  private arm = Array.from({ length: 6 }, () => new THREE.Vector3());
  private snow: THREE.Points;
  private snowNear: THREE.Points;
  private dust: THREE.Points;
  private dustAmount = 0;
  private dustGust = 0;
  private mats: THREE.ShaderMaterial[] = [];
  private rockInv = new THREE.Matrix4();
  private tint = new THREE.Color(0xffffff);
  // Imagen de alturas: se rehace de a poco (unas filas por cuadro) al moverse.
  private hdata = new Float32Array(HMAP * HMAP);
  private hback = new Float32Array(HMAP * HMAP);
  private htex: THREE.DataTexture;
  private hOrigin = new THREE.Vector2(1e9, 1e9);
  private building: { x: number; z: number; row: number } | null = null;
  private windOff = new THREE.Vector2();
  private lastTime = -1;

  constructor() {
    this.htex = new THREE.DataTexture(this.hdata, HMAP, HMAP, THREE.RedFormat, THREE.FloatType);
    this.htex.magFilter = this.htex.minFilter = THREE.NearestFilter;
    this.htex.needsUpdate = true;
    const shared = () => ({
      time: { value: 0 },
      box: { value: BOX.clone() },
      center: { value: new THREE.Vector3() },
      wind: { value: new THREE.Vector2() },
      windOff: { value: new THREE.Vector2() },
      opacity: { value: 0 },
      hmap: { value: this.htex },
      hOrigin: { value: new THREE.Vector2(1e9, 1e9) },
      hSize: { value: HSIZE },
    });
    const mat = (vertexShader: string, fragmentShader: string, extra: Record<string, THREE.IUniform>, blending: THREE.Blending = THREE.NormalBlending) => {
      const m = new THREE.ShaderMaterial({
        vertexShader,
        fragmentShader,
        uniforms: { ...shared(), ...extra },
        transparent: true,
        depthWrite: false,
        blending,
      });
      this.mats.push(m);
      return m;
    };

    // Gotas: un rectángulo (dos triángulos) por gota.
    const rainGeo = (n: number) => {
      const rg = new THREE.BufferGeometry();
      rg.setAttribute('seed', new THREE.BufferAttribute(seeds(n, 4), 3));
      const corner = new Float32Array(n * 8);
      const idx = new Uint32Array(n * 6);
      for (let i = 0; i < n; i++) {
        corner.set([-1, 0, 1, 0, 1, 1, -1, 1], i * 8);
        const v = i * 4;
        idx.set([v, v + 1, v + 2, v, v + 2, v + 3], i * 6);
      }
      rg.setAttribute('corner', new THREE.BufferAttribute(corner, 2));
      rg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 12), 3));
      rg.setIndex(new THREE.BufferAttribute(idx, 1));
      return rg;
    };
    this.rain = new THREE.Mesh(
      rainGeo(DROPS),
      mat(rainVert, rainFrag, {
        fall: { value: 15 },
        len: { value: 0.75 },
        width: { value: 0.011 },
        nearFade: { value: new THREE.Vector2(0.9, 1.8) },
        // El agua no tiene color: brilla con la luz del aire (la niebla).
        color: { value: this.tint },
      }, THREE.AdditiveBlending),
    );
    // De cerca: finas (una gota mide milímetros) y cortas (a medio metro,
    // en un cuadro, baja unos centímetros). La piedra y los brazos las tapan.
    const rn = mat(rainVert, rainFrag, {
      fall: { value: 15 },
      len: { value: 0.22 },
      width: { value: 0.0016 },
      nearFade: { value: new THREE.Vector2(0.22, 0.5) },
      color: { value: this.tint },
    }, THREE.AdditiveBlending);
    rn.uniforms.box.value.copy(NEAR_BOX);
    this.rainNear = new THREE.Mesh(rainGeo(NEAR_DROPS), rn);

    const sp = new THREE.BufferGeometry();
    sp.setAttribute('seed', new THREE.BufferAttribute(seeds(SPLASHES, SPLASH_PARTS), 3));
    const part = new Float32Array(SPLASHES * SPLASH_PARTS);
    for (let i = 0; i < part.length; i++) part[i] = i % SPLASH_PARTS;
    sp.setAttribute('part', new THREE.BufferAttribute(part, 1));
    sp.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SPLASHES * SPLASH_PARTS * 3), 3));
    this.splash = new THREE.Points(
      sp,
      mat(splashVert, splashFrag, { radius: { value: 14 }, rate: { value: 2.2 }, color: { value: this.tint } }, THREE.AdditiveBlending),
    );

    const ss = new THREE.BufferGeometry();
    ss.setAttribute('seed', new THREE.BufferAttribute(seeds(SURF_SPLASHES, SPLASH_PARTS), 3));
    const spart = new Float32Array(SURF_SPLASHES * SPLASH_PARTS);
    for (let i = 0; i < spart.length; i++) spart[i] = i % SPLASH_PARTS;
    ss.setAttribute('part', new THREE.BufferAttribute(spart, 1));
    ss.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SURF_SPLASHES * SPLASH_PARTS * 3), 3));
    this.surfSplash = new THREE.Points(
      ss,
      mat(surfSplashVert, splashFrag, {
        rate: { value: 3 },
        color: { value: this.tint },
        arm: { value: this.arm },
        armOn: { value: 0 },
        rockMat: { value: this.rockMat },
        rockInv: { value: this.rockInv },
        rockAxes: { value: new THREE.Vector3(ROCK_AXES.x, ROCK_AXES.y, ROCK_AXES.z).multiplyScalar(0.97) },
      }, THREE.AdditiveBlending),
    );

    const sg = new THREE.BufferGeometry();
    sg.setAttribute('seed', new THREE.BufferAttribute(seeds(FLAKES, 1), 3));
    sg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(FLAKES * 3), 3));
    this.snow = new THREE.Points(
      sg,
      mat(snowVert, snowFrag, { ...this.snowUniforms(), size: { value: new THREE.Vector3(9, 13, 5) }, nearFade: { value: new THREE.Vector2(0.9, 1.8) } }),
    );

    const ng = new THREE.BufferGeometry();
    ng.setAttribute('seed', new THREE.BufferAttribute(seeds(NEAR_FLAKES, 1), 3));
    ng.setAttribute('position', new THREE.BufferAttribute(new Float32Array(NEAR_FLAKES * 3), 3));
    const nm = mat(snowVert, snowFrag, { ...this.snowUniforms(), size: { value: new THREE.Vector3(3, 4, 6) }, nearFade: { value: new THREE.Vector2(0.15, 0.4) } });
    nm.uniforms.focus.value.set(0.35, 1.8);
    nm.uniforms.tintMix.value = 0.45;
    nm.uniforms.box.value.copy(NEAR_BOX);
    this.snowNear = new THREE.Points(ng, nm);

    const dg = new THREE.BufferGeometry();
    dg.setAttribute('seed', new THREE.BufferAttribute(seeds(DUST, 1), 3));
    dg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(DUST * 3), 3));
    const dm = mat(dustVert, dustFrag, { gust: { value: 0 }, tint: { value: this.tint }, sand: { value: new THREE.Color(1.12, 0.94, 0.72) }, ...puffDepth });
    dm.uniforms.box.value.copy(DUST_BOX);
    // Va en la pasada del humo (post.ts), que le da la profundidad del suelo:
    // la placa no compara (cortaba las bocanadas en una línea recta).
    dm.depthTest = false;
    this.dust = new THREE.Points(dg, dm);
    drawWithPuffs(this.dust);

    for (const o of [this.rain, this.rainNear, this.splash, this.surfSplash, this.snow, this.snowNear, this.dust]) {
      o.frustumCulled = false;
      o.visible = false;
      this.group.add(o);
    }
  }

  /** La piedra (para que los copos se posen) y cuánto tardan en derretirse. */
  private snowUniforms(): Record<string, THREE.IUniform> {
    return {
      focus: { value: new THREE.Vector2(-2, -1) }, // los de lejos, siempre en foco
      tint: { value: this.tint },
      tintMix: { value: 0 },
      rockInv: { value: this.rockInv },
      rockAxes: { value: new THREE.Vector3(ROCK_AXES.x, ROCK_AXES.y, ROCK_AXES.z).multiplyScalar(0.98) },
      melt: { value: new THREE.Vector2(2.5, 1.2) },
    };
  }

  /**
   * Por cuadro: cuánto llueve y nieva, el viento, la cámara, la piedra (null:
   * no está) y los brazos (hombro, codo, muñeca de cada uno; null: no se ven).
   */
  update(rain: number, snow: number, wind: THREE.Vector2, time: number, cam: THREE.Vector3, rock: THREE.Object3D | null, arms: THREE.Vector3[] | null = null): void {
    // El viento corrido: se suma cuadro a cuadro (si cambia, nada salta).
    const dt = this.lastTime < 0 ? 0 : Math.min(0.25, Math.max(0, time - this.lastTime));
    this.lastTime = time;
    this.windOff.x += wind.x * dt;
    this.windOff.y += wind.y * dt;
    // Sin piedra, el elipsoide queda lejísimos.
    if (rock && rock.visible) {
      this.rockMat.copy(rock.matrixWorld);
      this.rockInv.copy(rock.matrixWorld).invert();
    } else {
      this.rockInv.makeTranslation(0, -1e6, 0);
      this.rockMat.makeTranslation(0, -1e6, 0);
    }
    if (arms) arms.forEach((a, i) => this.arm[i].copy(a));
    (this.surfSplash.material as THREE.ShaderMaterial).uniforms.armOn.value = arms ? 1 : 0;
    this.updateHeights(cam, rain > 0.01 || snow > 0.01 || this.dustAmount > 0.01);
    for (const m of this.mats) {
      const u = m.uniforms;
      u.time.value = time;
      u.center.value.copy(cam);
      if (m === this.snowNear.material || m === this.rainNear.material) u.center.value.y -= NEAR_DROP;
      u.wind.value.copy(wind);
      u.windOff.value.copy(this.windOff);
      u.hOrigin.value.copy(this.hOrigin);
    }
    const show = (o: THREE.Mesh | THREE.Points, amount: number, count: number, per: number, opacity: number) => {
      o.visible = amount > 0.01;
      if (!o.visible) return;
      (o.material as THREE.ShaderMaterial).uniforms.opacity.value = opacity;
      o.geometry.setDrawRange(0, Math.ceil(count * Math.min(1, amount * 1.15)) * per);
    };
    show(this.rain, rain, DROPS, 6, 0.45 + 0.45 * rain);
    show(this.rainNear, rain, NEAR_DROPS, 6, 0.35 + 0.35 * rain);
    show(this.splash, rain, SPLASHES, SPLASH_PARTS, 0.12 + 0.1 * rain);
    show(this.surfSplash, rain, SURF_SPLASHES, SPLASH_PARTS, 0.2 + 0.15 * rain);
    show(this.snow, snow, FLAKES, 1, 0.75);
    show(this.snowNear, snow, NEAR_FLAKES, 1, 0.65);
    // Más de 1: tormenta de arena (más espesa).
    show(this.dust, this.dustAmount, DUST, 1, 0.55 * Math.min(1, this.dustAmount * 1.3) + 0.35 * Math.max(0, this.dustAmount - 1));
    (this.dust.material as THREE.ShaderMaterial).uniforms.gust.value = this.dustGust;
  }

  /** El polvo de la ladera: cuánto hay (0..1) y cuánto sopla ahora (0..1). Antes de update. */
  setDust(amount: number, gust: number): void {
    this.dustAmount = amount;
    this.dustGust = gust;
  }

  /** La luz del aire que toman los copos (el color de la niebla, con relámpagos y todo). */
  setTint(c: THREE.Color): void {
    this.tint.copy(c);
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
      for (let c = 0; c < HMAP; c++) {
        const x = b.x - HSIZE / 2 + (c + 0.5) * cell;
        let h = heightAt(x, z);
        for (const roof of PRECIP_ROOFS) h = Math.max(h, roof(x, z) ?? -Infinity);
        this.hback[b.row * HMAP + c] = h;
      }
    }
    if (b.row >= HMAP) {
      this.hdata.set(this.hback);
      this.htex.needsUpdate = true;
      this.hOrigin.set(b.x, b.z);
      this.building = null;
    }
  }
}
