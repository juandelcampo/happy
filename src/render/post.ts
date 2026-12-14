// Un único pase de posprocesado: desaturación (salvo la piedra), viñeta,
// la vista que se nubla por el cansancio (como cuando baja la presión) y
// fundido a blanco. Acá también irán el grano fílmico y la viñeta suave
// permanente del hito 3.
//
// La piedra se excluye comparando profundidades: la escena completa y la
// piedra sola. Donde coinciden, el píxel es de la piedra y se ve. El render
// de la piedra sola se hace solo cuando hace falta (lejos de la piedra).

import * as THREE from 'three';
import { haze } from './haze.ts';
import type { CloudSea } from '../world/cloudSea.ts';
import type { Profiler } from '../debug/profiler.ts';
import { PUFF_LAYER, anyPuffs, puffDepth } from './puffs.ts';

export const ROCK_LAYER = 1;

const vert = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const frag = /* glsl */ `
uniform sampler2D tColor;
uniform sampler2D tSceneDepth;
uniform sampler2D tRockDepth;
uniform float desat;
uniform float hush;   // 0..1: el mundo se va a negro; la piedra no
uniform float through; // 0..1: ya en lo negro, la piedra se ve aunque haya algo delante
uniform sampler2D tRock; // la piedra sola: su fulgor, sin luces ni niebla
uniform vec3 call;    // su fulgor con el mundo prendido: cuánto, si se la ve (0: hay una loma delante), y cuánto lo tomó ya lo negro
uniform vec4 stone;   // dónde está en la pantalla, su radio (en altos de pantalla) y cuánto brilla
uniform float vignette;
uniform float white;
uniform float black;
uniform float useMask;
uniform float faint;
uniform float lens;   // 0..1: gotas sobre la vista (lluvia)
uniform float heat;   // 0..1: el aire tiembla sobre la piedra caliente (lejos)
uniform vec2 nearFar; // de la cámara, para pasar la profundidad a metros
uniform float unfocus; // 0..1: la mirada se desenfoca (al límite del cansancio)
uniform float time;
uniform float aspect;
uniform float iris;   // radio del círculo (en altos de pantalla); afuera, negro
// Mar de nubes (ver cloudSea.ts)
uniform float cloudOn;
uniform sampler2D tCloud;
uniform mat4 invProj;
uniform mat4 camWorld;
uniform vec3 camPos;
uniform float cBot;
uniform float cTop;
uniform float cScale;
uniform vec2 cDrift;
uniform vec3 cTint;
uniform vec3 cHaze;
uniform float pixAng; // radianes por píxel (para elegir el nivel de la textura)
// Grabado (como las láminas de Doré): tinta en líneas sobre papel.
uniform float engrave; // 0..1
uniform float gradeSat; // 0..1: cuánto color tiene el tono general (0: gris)
uniform float ePitch;  // px entre líneas
uniform float eDark;   // curva de tono: más alto, más oscuro y dramático
uniform float eLines;  // 0..1: cuánto se ven las líneas sobre la imagen
uniform vec2 eD0;      // rumbo (x, z) de los planos que cortan las líneas
uniform vec2 eD1;      // ... el rumbo vecino, al girar
uniform float eMix;    // 0..1: cuánto del rumbo vecino
uniform vec2 eTexel;   // 1 / tamaño del render
// Luz de Doré, a color (ver doreTone).
uniform float dore;     // 0..1
uniform vec3 grade;     // tono (0..1 de la vuelta de color), cuánto (0..1) y cuánto van las sombras al color de enfrente
uniform vec4 doreK;     // contraste abajo, contraste arriba, sombra fría, medios sin color
uniform float expo;     // exposición del tone mapping (para saber qué es "medio")
// El sol a la vista: encandila (un resplandor que desborda los bordes).
uniform vec2 sunUv;     // dónde está en la pantalla
uniform float sunOn;    // 0..1: cuánto (el día, las nubes, si está en cuadro)
uniform vec3 sunCol;
uniform vec2 glare;     // el núcleo y el halo ancho
uniform vec4 peak;      // la luz de la cima: dónde está en la pantalla, su radio (en altos de pantalla) y cuánto
uniform float peakZ;    // m: lo que está más cerca que esto la tapa
uniform vec3 peakTint;  // su color: el sol en el vidrio, cálido; las chispas, azuladas
uniform vec2 peakRay;   // sus haces: altos de pantalla por metro allá, y desde qué lado se la mira
varying vec2 vUv;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }


// Gotas de lluvia sobre la vista: cada celda de una grilla puede tener una
// gota que aparece, se desliza hacia abajo y se seca. Devuelve cuánto se
// corre lo que se ve detrás (la gota hace de lente) y, en z, cuánto brilla
// (abajo, donde junta la luz del cielo; negativo: el borde, más oscuro).
vec3 drops(vec2 uv, float cells, float seed, float density) {
  vec2 g = vec2(uv.x * aspect, uv.y) * cells;
  vec2 id = floor(g);
  float h = hash(id + seed);
  // Cuántas celdas tienen gota: más cuanto más llueve.
  if (hash(id + seed + 13.1) > lens * density) return vec3(0.0);
  float life = fract(time * (0.05 + 0.08 * h) + h * 7.0);
  vec2 c = vec2(0.25 + 0.5 * hash(id + seed + 1.7), 0.85 - life * 0.7);
  vec2 d = fract(g) - c;
  d.y *= 0.8; // un poco alargadas hacia abajo
  // Ninguna redonda: más finas arriba y con el contorno torcido, cada una a su modo.
  d.x *= 1.0 + 1.6 * max(0.0, d.y) * cells / 7.0;
  float an = atan(d.y, d.x);
  d *= 1.0 + 0.1 * sin(an * 2.0 + h * 40.0) + 0.06 * sin(an * 3.0 + h * 90.0);
  float r = (0.12 + 0.14 * hash(id + seed + 5.3)) * (1.0 - life * 0.6);
  float k = smoothstep(r, r * 0.45, length(d));
  float edge = smoothstep(r * 0.6, r * 0.95, length(d)) * k;
  float glint = smoothstep(0.2, 0.9, d.y / r * -1.0) * k * (1.0 - edge);
  float fade = 1.0 - smoothstep(0.75, 1.0, life);
  return vec3(-d * k * (1.8 / cells) * fade, (k * 0.05 + glint * 0.16 - edge * 0.07) * fade);
}

// La escena, con los bordes suavizados (FXAA): se dibuja a menos resolución
// que la ventana y sin antialias, y las crestas contra el cielo salían en
// escalones. El contraste se mide con la luz comprimida (la escena es HDR).
vec3 aaGet(vec2 uv) { vec3 c = texture2D(tColor, uv).rgb * expo; return c / (1.0 + max(c.r, max(c.g, c.b))); }
float aaLum(vec3 c) { return sqrt(dot(c, vec3(0.2126, 0.7152, 0.0722))); }
vec3 sceneAA(vec2 uv) {
  vec2 px = 1.0 / vec2(textureSize(tColor, 0));
  float m = aaLum(aaGet(uv));
  // Las cuatro vecinas enteras (entre píxeles, un punto suelto las teñía a todas).
  float n = aaLum(aaGet(uv + vec2(0.0, px.y))), s = aaLum(aaGet(uv - vec2(0.0, px.y)));
  float e = aaLum(aaGet(uv + vec2(px.x, 0.0))), w = aaLum(aaGet(uv - vec2(px.x, 0.0)));
  float lo = min(m, min(min(n, s), min(e, w))), hi = max(m, max(max(n, s), max(e, w)));
  // Solo en los bordes: la trama del suelo queda como está. Y un punto solo
  // (un copo, una chispa) no es un borde: es más claro que todo lo de al lado.
  if (hi - lo < max(0.05, hi * 0.16) || (m >= hi && max(max(n, s), max(e, w)) < mix(lo, hi, 0.5))) return texture2D(tColor, uv).rgb;
  float nw = aaLum(aaGet(uv + px * vec2(-1.0, 1.0))), ne = aaLum(aaGet(uv + px));
  float sw = aaLum(aaGet(uv - px)), se = aaLum(aaGet(uv + px * vec2(1.0, -1.0)));
  // ¿Borde acostado o parado? Y de qué lado está el salto.
  float eh = abs(nw + sw - 2.0 * w) + 2.0 * abs(n + s - 2.0 * m) + abs(ne + se - 2.0 * e);
  float ev = abs(nw + ne - 2.0 * n) + 2.0 * abs(w + e - 2.0 * m) + abs(sw + se - 2.0 * s);
  bool flat_ = eh >= ev;
  float a = flat_ ? s : w, b = flat_ ? n : e;
  vec2 across = flat_ ? vec2(0.0, px.y) : vec2(px.x, 0.0), along = flat_ ? vec2(px.x, 0.0) : vec2(0.0, px.y);
  if (abs(a - m) > abs(b - m)) across = -across;
  float side = abs(a - m) > abs(b - m) ? a : b;
  // Hasta dónde sigue el escalón a cada lado: cerca de su punta, el píxel
  // toma más del vecino de enfrente (FXAA 3.11).
  float mid = 0.5 * (m + side), grad = 0.25 * abs(side - m);
  vec2 p = uv + across * 0.5;
  float d0 = 0.0, d1 = 0.0, v0 = 0.0, v1 = 0.0;
  bool on0 = true, on1 = true;
  for (int i = 1; i <= 7; i++) {
    float k = i < 4 ? float(i) : float(i - 3) * 2.0 + 2.0;
    if (on0) { v0 = aaLum(aaGet(p - along * k)) - mid; d0 = k; on0 = abs(v0) < grad; }
    if (on1) { v1 = aaLum(aaGet(p + along * k)) - mid; d1 = k; on1 = abs(v1) < grad; }
    if (!on0 && !on1) break;
  }
  bool left = d0 < d1;
  float shift = ((left ? v0 : v1) < 0.0) != (m - mid < 0.0) ? 0.5 - min(d0, d1) / (d0 + d1) : 0.0;
  // Y lo que es más fino que un píxel, apenas.
  float sub = clamp(abs((2.0 * (n + s + e + w) + nw + ne + sw + se) / 12.0 - m) / (hi - lo), 0.0, 1.0);
  sub = sub * sub * (3.0 - 2.0 * sub);
  shift = max(shift, sub * sub * 0.5);
  vec3 c = mix(aaGet(uv), aaGet(uv + across), shift);
  return c / max(1.0 - max(c.r, max(c.g, c.b)), 1e-3) / expo;
}

// Profundidad en metros; el cielo, bien lejos.
float linZ(vec2 p) {
  float z = texture2D(tSceneDepth, p).x;
  if (z >= 0.999999) return nearFar.y * 3.0;
  float zn = z * 2.0 - 1.0;
  return 2.0 * nearFar.x * nearFar.y / (nearFar.y + nearFar.x - zn * (nearFar.y - nearFar.x));
}

// Ruido de valor 3D. Las celdas se envuelven cada 289: con coordenadas de
// miles, el hash (un seno) pierde precisión y se ven patrones.
float h3(vec3 c) {
  c = mod(c, 289.0);
  return hash(c.xy + c.z * vec2(17.13, 31.71));
}
float vnoise3(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  vec2 e = vec2(1.0, 0.0);
  float a = mix(mix(h3(i), h3(i + e.xyy), f.x), mix(h3(i + e.yxy), h3(i + e.xxy), f.x), f.y);
  float b = mix(mix(h3(i + e.yyx), h3(i + e.xyx), f.x), mix(h3(i + e.yxx), h3(i + e.xxx), f.x), f.y);
  return mix(a, b, f.z);
}

// Las líneas de un paso fijo del mundo: x es la coordenada que las corta
// (ya dividida por el paso), q el lugar en el mundo (también dividido), aa
// cuánto cambia x por píxel. Como el buril: la línea engorda y adelgaza, y
// en las luces se corta en trazos largos y puntos.
float engLines(float x, vec3 q, float th, float aa, float brk) {
  float swell = vnoise3(q * 0.35);
  float br = vnoise3(q * 0.9 + 7.3);
  float light = (1.0 - smoothstep(0.08, 0.4, th)) * brk;
  float w = th * (0.75 + 0.5 * swell) * mix(1.0, br * 1.9 - 0.3, light);
  float v = abs(fract(x) * 2.0 - 1.0); // 1 en el centro de la línea
  aa = clamp(aa * 2.0, 0.02, 0.6);
  return smoothstep(1.0 - w - aa, 1.0 - w + aa, v) * smoothstep(0.02, 0.07, w);
}

// Una familia de líneas pegadas al mundo (las superficies donde F es entero,
// cortadas con lo que se ve). El paso se elige para que en pantalla queden a
// ePitch px: de a dobles, y al cambiar de paso las líneas intermedias
// aparecen o se van de a poco (las del paso doble son la mitad de éstas).
float engFamily(float F, float fw, vec3 P, float th, float brk, float pitch) {
  float level = log2(max(fw * pitch, 1e-5));
  float s0 = exp2(floor(level));
  float t = smoothstep(0.15, 0.85, fract(level));
  float a = engLines(F / s0, P / s0, th, fw / s0, brk);
  float b = engLines(F / (2.0 * s0), P / (2.0 * s0), th, fw / (2.0 * s0), brk);
  return mix(a, b, t);
}

float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

// El grabado: la imagen en blanco y negro dramático sobre papel, y encima
// líneas finas, más presentes en los medios tonos. Las líneas se pegan al
// mundo: son cortes con planos verticales que miran a la cámara (8 rumbos
// fijos del mundo; al girar se pasa de uno al otro). Así se ven casi
// horizontales, se doblan con el relieve y no quiebran en cada triángulo.
vec3 engraveFx(vec3 col, vec2 uv) {
  // Claroscuro: lo que es más claro que su alrededor se aclara, lo más
  // oscuro se hunde.
  float L = lum(col);
  vec2 r = eTexel * 7.0;
  float lc = lum(texture2D(tColor, uv).rgb);
  float la = 0.25 * (lum(texture2D(tColor, uv + vec2(r.x, 0.0)).rgb) + lum(texture2D(tColor, uv - vec2(r.x, 0.0)).rgb)
                   + lum(texture2D(tColor, uv + vec2(0.0, r.y)).rgb) + lum(texture2D(tColor, uv - vec2(0.0, r.y)).rgb));
  L = clamp(L + 0.1 * log2((lc + 0.01) / (la + 0.01)), 0.0, 1.0);
  L = pow(L, eDark);
  // Más contraste: sombras hondas, luces abiertas.
  float Ld = smoothstep(0.02, 0.9, L);
  Ld = mix(Ld, Ld * Ld * (3.0 - 2.0 * Ld), 0.5);

  float depth = texture2D(tSceneDepth, uv).x;
  vec4 vp = invProj * vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
  vp.xyz /= vp.w;
  vec3 P = (camWorld * vec4(vp.xyz, 1.0)).xyz;
  vec3 dir = normalize((camWorld * vec4(vp.xyz, 0.0)).xyz);
  float isSky = step(0.999999, depth);
  float zc = linZ(uv);
  P = mix(P, dir * 300.0, isSky);
  // El cielo: rectas, por la altura de la mirada sobre el horizonte. Un poco
  // de altura en el terreno, para que las paredes de frente tengan líneas.
  float Fs = asin(clamp(dir.y, -1.0, 1.0)) * 300.0;
  float F0 = mix(dot(P.xz, eD0) + 0.25 * P.y, Fs, isSky);
  float F1 = mix(dot(P.xz, eD1) + 0.25 * P.y, Fs, isSky);
  float fw0 = fwidth(F0), fw1 = fwidth(F1);
  // Cerca, líneas finas y juntas; lejos, más abiertas.
  float pitch = ePitch * mix(0.85, 1.4, smoothstep(4.0, 250.0, zc) * (1.0 - isSky));
  float th = clamp((1.0 - Ld) * 0.95, 0.0, 0.9);
  float ink = engFamily(F0, fw0, P, th, 1.0 - isSky, pitch);
  if (eMix > 0.001) ink = mix(ink, engFamily(F1, fw1, P, th, 1.0 - isSky, pitch), eMix);

  // Contornos, apenas: saltos grandes de profundidad, cerca.
  vec2 e = eTexel * 1.5;
  float jump = max(max(abs(linZ(uv + vec2(e.x, 0.0)) - zc), abs(linZ(uv - vec2(e.x, 0.0)) - zc)),
                   max(abs(linZ(uv + vec2(0.0, e.y)) - zc), abs(linZ(uv - vec2(0.0, e.y)) - zc))) / max(zc, 1e-3);
  float edge = smoothstep(0.15, 0.5, jump) * (1.0 - isSky) * (1.0 - smoothstep(30.0, 150.0, zc));

  // Papel algo cálido con fibra; tinta que no es negro puro.
  float grain = hash(floor(gl_FragCoord.xy * 0.5)) * 0.035;
  vec3 paper = vec3(0.93, 0.905, 0.85) - grain;
  vec3 inkC = vec3(0.045, 0.04, 0.035);
  vec3 base = mix(inkC, paper, Ld);
  vec3 lined = mix(paper, inkC, ink);
  // Las líneas pesan más en los medios tonos; en lo muy claro y lo muy
  // oscuro manda la imagen.
  float k = eLines * (0.3 + 0.7 * 4.0 * Ld * (1.0 - Ld));
  vec3 res = mix(base, lined, k);
  return res * (1.0 - 0.5 * edge);
}

// La luz de Doré, a color: un tono medio que no se mueve, y todo lo que está
// debajo se hunde (las paredes en sombra casi negras) mientras lo que está
// arriba se abre (el charco de luz). Las sombras van hacia una tinta fría y
// los medios pierden color: el color queda para la luz. Sobre la imagen en
// lineal, antes del tone mapping. far: 0 a un par de metros (la piedra, las
// manos), 1 más allá: lo de adelante no se hunde, como las figuras en la luz.
vec3 doreTone(vec3 c, float far) {
  float L = max(lum(c) * expo, 1e-5);
  const float MID = 0.18;
  float k = mix(1.0, L < MID ? doreK.x : doreK.y, far);
  float Ln = MID * pow(L / MID, k);
  c *= Ln / L;
  float sh = 1.0 - smoothstep(0.0, MID, Ln);
  vec3 ink = vec3(0.78, 0.86, 1.18);
  c = mix(c, vec3(lum(c)) * ink, sh * doreK.z * far);
  float mid = smoothstep(0.01, 0.12, Ln) * (1.0 - smoothstep(0.35, 1.2, Ln));
  c = mix(vec3(lum(c)), c, 1.0 - doreK.w * mid);
  return c;
}

float cloudNoise(vec2 xz, float h, float lod) {
  // Lo de arriba deriva más rápido: los jirones se corren sobre la base.
  vec2 d = cDrift * (1.0 + 0.8 * h) + h * vec2(0.11, 0.07);
  vec2 uv = xz / cScale + d;
  return textureLod(tCloud, uv, lod).r * 0.65
       + textureLod(tCloud, uv * 0.31 + vec2(0.17, 0.53) - d * 0.4, max(0.0, lod - 1.69)).r * 0.35;
}

// Recorre la franja de nubes desde la cámara hasta lo que haya en el píxel.
// Devuelve el color que suma la nube (rgb) y cuánto se sigue viendo detrás (a).
// La densidad varía de forma continua con la altura: no hay capas ni bordes.
vec4 cloudSea(vec2 uv, float depth) {
  vec4 vp = invProj * vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
  vp.xyz /= vp.w;
  float sceneT = depth >= 0.999999 ? 1e6 : length(vp.xyz);
  vec3 dir = normalize((camWorld * vec4(vp.xyz, 0.0)).xyz);
  float tMax = min(sceneT, 2600.0);
  vec3 acc = vec3(0.0);
  float T = 1.0;
  // Arriba del banco se ve; adentro y abajo manda la niebla de la escena.
  float camShow = smoothstep(cBot - 1.0, cBot + 5.0, camPos.y);
  float dy = abs(dir.y) < 1e-5 ? 1e-5 : dir.y;
  float ta = (cBot - camPos.y) / dy, tb = (cTop - camPos.y) / dy;
  float t0 = max(min(ta, tb), 0.0), t1 = min(max(ta, tb), tMax);
  if (t1 > t0) {
    const int N = 28;
    float dt = (t1 - t0) / float(N);
    // Cada píxel empieza en otro punto del paso: sin bandas, apenas grano.
    float j = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    float texel = cScale / 256.0;
    for (int i = 0; i < N; i++) {
      float t = t0 + (float(i) + j) * dt;
      vec3 p = camPos + dir * t;
      float h = clamp((p.y - cBot) / (cTop - cBot), 0.0, 1.0);
      float lod = log2(max(1.0, t * pixAng / (texel * max(abs(dir.y), 0.15))));
      float n = cloudNoise(p.xz, h, lod);
      // Abajo cubre todo; al subir hace falta más ruido para que haya nube.
      float th = mix(-1.0, 0.25, smoothstep(0.0, 0.25, h)) + 0.3 * smoothstep(0.25, 1.0, h);
      float sig = smoothstep(th, th + 0.28, n) * mix(1.0, 0.3, smoothstep(0.0, 0.4, h));
      // Cerca de la cámara se abre, y solo cuenta lo que está por debajo de ella.
      sig *= smoothstep(3.0, 30.0, t) * smoothstep(p.y - 1.0, p.y + 5.0, camPos.y);
      float a = 1.0 - exp(-sig * dt);
      vec3 col = cTint * (0.86 + 0.22 * n) * (0.92 + 0.12 * h);
      col = mix(col, cHaze, smoothstep(250.0, 2200.0, t));
      acc += T * a * col;
      T *= 1.0 - a;
      if (T < 0.004) break;
    }
  }
  // Debajo de la franja: nube cerrada y pareja (cuenta exacta, sin pasos).
  if (dir.y < 0.0 && T > 0.004) {
    float s0 = max((cBot - camPos.y) / dir.y, 0.0);
    if (tMax > s0) {
      // Se cierra en unos 20 m de recorrido: si se cerraba en 1 o 2, el borde
      // copiaba las facetas del terreno que asoma (escalones).
      float a = (1.0 - exp(-(tMax - s0) * 0.15)) * smoothstep(3.0, 30.0, s0);
      vec3 col = mix(cTint * 0.9, cHaze, smoothstep(250.0, 2200.0, s0));
      acc += T * a * col;
      T *= 1.0 - a;
    }
  }
  return vec4(acc, T) * camShow + vec4(0.0, 0.0, 0.0, 1.0 - camShow);
}

void main() {
  vec2 uv = vUv;
  float rim = 0.0;
  if (lens > 0.001) {
    vec3 a = drops(vUv, 7.0, 0.0, 0.4);
    vec3 b = drops(vUv, 14.0, 31.0, 0.18);
    uv += a.xy + b.xy * 0.7;
    rim = a.z + b.z * 0.7;
  }
  if (heat > 0.001) {
    // Aire caliente: lo lejano tiembla, más cerca del horizonte de lo que se
    // ve (abajo en la pantalla, lo cercano, casi nada). El cielo no.
    float dz = texture2D(tSceneDepth, uv).x;
    float zn = dz * 2.0 - 1.0;
    float m = 2.0 * nearFar.x * nearFar.y / (nearFar.y + nearFar.x - zn * (nearFar.y - nearFar.x));
    float amp = heat * 0.0022 * smoothstep(25.0, 180.0, m) * step(dz, 0.99999);
    float t = time;
    uv += amp * vec2(
      sin(uv.y * 260.0 + t * 7.0 + 3.0 * sin(uv.x * 31.0 + t * 1.3)),
      0.6 * sin(uv.y * 190.0 - t * 9.0 + 2.0 * sin(uv.x * 23.0 - t)));
  }
  vec3 c = sceneAA(uv);
  if (cloudOn > 0.5) {
    vec4 cl = cloudSea(uv, texture2D(tSceneDepth, uv).x);
    c = c * cl.a + cl.rgb;
  }
  if (sunOn > 0.001) {
    // ¿Se ve el cielo justo ahí? (cinco puntos alrededor del disco: si una
    // roca lo tapa, el resplandor se corta; si lo tapa a medias, a medias).
    float vis = 0.0;
    for (int i = 0; i < 5; i++) {
      vec2 o = vec2(i == 1 ? 1.0 : i == 2 ? -1.0 : 0.0, i == 3 ? 1.0 : i == 4 ? -1.0 : 0.0) * 0.008;
      vis += step(0.999999, texture2D(tSceneDepth, clamp(sunUv + o, 0.001, 0.999)).x);
    }
    vis *= 0.2;
    float r = length((vUv - sunUv) * vec2(aspect, 1.0));
    c += sunCol * sunOn * vis * (glare.x * exp(-r * 16.0) + glare.y * exp(-r * 6.5));
  }
  if (dore > 0.001) c = mix(c, doreTone(c, smoothstep(3.0, 9.0, linZ(uv))), dore);
  c *= 1.0 + rim; // brillo abajo de la gota, borde un poco más oscuro
  float d = distance(vUv, vec2(0.5)) * 1.41;
  // Al límite: la mirada no sostiene el foco. Se desenfoca toda (no solo
  // los bordes), va y viene despacio, y se desdobla apenas hacia un costado,
  // como los ojos que dejan de converger.
  if (unfocus > 0.001) {
    float wob = 0.5 + 0.5 * sin(time * 0.83) * sin(time * 0.31 + 1.3);
    float r = unfocus * (0.0025 + 0.0065 * wob);
    vec3 acc = vec3(0.0);
    for (int i = 0; i < 12; i++) {
      float a = float(i) * 0.5235988 + 0.26;
      float rr = r * (mod(float(i), 2.0) < 0.5 ? 1.0 : 0.5);
      acc += texture2D(tColor, uv + vec2(cos(a) / aspect, sin(a)) * rr).rgb;
    }
    vec3 soft = acc / 12.0;
    float split = unfocus * (0.004 + 0.007 * wob) / aspect;
    vec3 ghost = 0.5 * (texture2D(tColor, uv + vec2(split, 0.0)).rgb + texture2D(tColor, uv + vec2(split, 0.0) + vec2(r / aspect, r * 0.5)).rgb);
    c = mix(c, mix(soft, 0.5 * (soft + ghost), 0.6 * wob), smoothstep(0.0, 0.35, unfocus));
  }
  // Desmayo: desenfoque, más hacia los bordes.
  if (faint > 0.001) {
    float r = faint * (0.002 + 0.012 * d);
    vec3 acc = c;
    for (int i = 0; i < 8; i++) {
      float a = float(i) * 0.785398;
      acc += texture2D(tColor, uv + vec2(cos(a), sin(a) * 1.4) * r).rgb;
    }
    c = mix(c, acc / 9.0, clamp(faint * 1.3, 0.0, 1.0));
  }
  float isRock = 0.0;
  if (useMask > 0.5) {
    float rd = texture2D(tRockDepth, vUv).x;
    float sd = texture2D(tSceneDepth, vUv).x;
    isRock = (rd < 1.0 && rd <= sd + 0.00002) ? 1.0 : 0.0;
  }
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(c, vec3(l), desat * (1.0 - isRock));
  // Lejos de la piedra, todo a negro menos ella: su fulgor, sin aire en el
  // medio, y un halo que lo hace visible de muy lejos, cuando ella mide unos
  // pocos píxeles. Mientras se vea algo de terreno, lo que hay delante la tapa
  // (si no, las lomas parecían de vidrio); ya en lo negro (through), no.
  float alone = smoothstep(0.45, 1.0, hush);
  if (hush > 0.001) {
    c *= mix(pow(1.0 - hush, 1.8), 1.0, isRock * (1.0 - alone));
    if (texture2D(tRockDepth, vUv).x < 1.0) c += texture2D(tRock, vUv).rgb * alone * max(isRock, through);
    float hr = length((vUv - stone.xy) * vec2(aspect, 1.0));
    float size = max(stone.z, 0.004);
    c += vec3(1.0, 0.33, 0.08) * stone.w * alone * (0.5 * exp(-pow(hr / (size * 1.4), 2.0)) * (1.0 - smoothstep(0.012, 0.028, stone.z)) + 0.1 * exp(-hr / (0.02 + size * 1.5)));
  }
  c *= 1.0 - smoothstep(0.45, 1.05, d) * vignette;
  // Desmayo: pierde el color, se apaga y se cierra en túnel.
  float lf = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(c, vec3(lf) * 0.92, faint * 0.75);
  c *= 1.0 - smoothstep(0.1, 0.95, d) * faint * 0.92;
  c *= 1.0 - 0.3 * faint;
  gl_FragColor = vec4(c, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  // El tono general: toda la imagen hacia un solo color (el ámbar del
  // polvo, por ejemplo), con la misma luz; lo oscuro, apenas hacia el
  // color de enfrente, para que no quede plano.
  if (grade.y > 0.001) {
    vec3 hue = clamp(abs(fract(grade.x + vec3(0.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0) - 1.0, 0.0, 1.0);
    // El gris (gradeSat < 1) en todo: el suelo del color de la niebla.
    float sat = gradeSat * (1.0 - max(desat, 0.8 * hush) * (1.0 - isRock));
    vec3 tint = mix(vec3(1.0), hue, 0.8 * sat);
    vec3 cold = mix(vec3(1.0), vec3(1.0) - hue, grade.z * sat);
    vec3 lw = vec3(0.2126, 0.7152, 0.0722);
    float gl = dot(gl_FragColor.rgb, lw);
    vec3 mono = mix(cold / dot(cold, lw), tint / dot(tint, lw), smoothstep(0.05, 0.5, gl)) * gl;
    gl_FragColor.rgb = mix(gl_FragColor.rgb, clamp(mono, 0.0, 1.0), grade.y * (1.0 - max(alone, min(1.0, 1.4 * hush) * isRock))); // la piedra, con su propio color
  }
  // La luz de la cima: el fulgor del cartel HAPPY, detrás de la cumbre.
  // Va después del tono general (que no lo tiña), y cada cresta lo tapa.
  if (peak.w > 0.001) {
    float pr = length((uv - peak.xy) * vec2(aspect, 1.0)) / peak.z;
    float g = peak.w * (0.5 * exp(-pr * pr * 2.5) + 0.5 * exp(-pr * 1.8)) * (1.0 - smoothstep(2.5, 4.5, pr));
    // El destello del espejo: un centro chico y blanco.
    g += peak.w * 0.8 * exp(-pr * pr * 14.0);
    // El reflejo del sol en un espejo (Juan, 2026-12-11), no luz que cae del
    // cielo: haces verticales cortos que salen del destello, para arriba y más
    // largos para abajo, como el sol en una foto. Uno siempre, por el medio;
    // los otros, pegados, aparecen y se corren según desde dónde se la mire.
    // Medidos en metros allá, con un mínimo de un píxel de ancho.
    vec2 pd = (uv - peak.xy) * vec2(aspect, 1.0);
    float up = pd.y / peakRay.x;
    if (abs(up) < 200.0) {
      float px1 = 1.0 / float(textureSize(tSceneDepth, 0).y);
      float beams = 0.0;
      for (int i = 0; i < 3; i++) {
        float fi = float(i);
        float lit = i == 0 ? 1.0 : pow(0.5 + 0.5 * sin(peakRay.y * (1.6 + 0.55 * fi) + fi * 2.3), 2.5);
        float off = i == 0 ? 0.0 : (fi - 1.5) * 1.6 + 0.6 * sin(peakRay.y * (1.1 + 0.3 * fi) + fi * 1.3);
        float w = max((i == 0 ? 0.6 : 0.35) * peakRay.x, px1);
        float len = (i == 0 ? 1.0 : 0.5) * (up > 0.0 ? 14.0 : 32.0);
        beams += lit * (i == 0 ? 0.5 : 0.25) * exp(-abs(pd.x - off * peakRay.x) / w) * exp(-abs(up) / len);
      }
      g += peak.w * beams;
    }
    if (g > 0.001) {
      vec2 px = 0.5 / vec2(textureSize(tSceneDepth, 0));
      float open = 0.25 * (step(peakZ, linZ(uv + px)) + step(peakZ, linZ(uv - px)) + step(peakZ, linZ(uv + vec2(px.x, -px.y))) + step(peakZ, linZ(uv + vec2(-px.x, px.y))));
      g *= open * pow(1.0 - hush, 1.8) * (1.0 - faint);
      gl_FragColor.rgb = 1.0 - (1.0 - clamp(gl_FragColor.rgb, 0.0, 1.0)) * (1.0 - g * peakTint);
    }
  }
  // La piedra late y se la ve desde donde sea (Juan, 2026-12-11), también con
  // el mundo prendido. Encima de todo, para que no la borren ni la bruma ni el
  // sol; detrás de una loma no se la ve a ella: solo el resplandor, más abierto.
  if (call.x > 0.001) {
    float hr = length((vUv - stone.xy) * vec2(aspect, 1.0));
    float size = max(stone.z, 0.01);
    float core = exp(-pow(hr / (size * 1.5), 2.0)) * call.y;
    float wide = exp(-hr / mix(0.085, 0.045 + size * 1.5, call.y));
    float g = call.x * (0.75 * core + mix(0.6, 0.4, call.y) * wide) * (1.0 - call.z);
    g *= smoothstep(1.5, 3.0, linZ(uv)) * (1.0 - faint); // las manos quedan delante
    gl_FragColor.rgb = mix(gl_FragColor.rgb, mix(vec3(1.0, 0.4, 0.1), vec3(1.0, 0.68, 0.36), core * call.x), clamp(g, 0.0, 1.0));
  }
  if (engrave > 0.001) gl_FragColor.rgb = mix(gl_FragColor.rgb, engraveFx(gl_FragColor.rgb, vUv), engrave);
  // Un grano mínimo: sin él, el cielo y la bruma se ven en franjas (en lo negro, nada).
  gl_FragColor.rgb += (hash(gl_FragCoord.xy) + hash(gl_FragCoord.xy + 37.3) - 1.0) / 255.0 * smoothstep(0.004, 0.03, dot(gl_FragColor.rgb, vec3(0.34)));
  gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(1.0), white);
  gl_FragColor.rgb *= 1.0 - black;
  // El iris (como al final de las películas mudas): negro fuera del círculo.
  float id = length((vUv - 0.5) * vec2(aspect, 1.0));
  gl_FragColor.rgb *= 1.0 - smoothstep(iris - 0.0015, iris + 0.0015, id);
}`;

export class Post {
  desat = 0;
  /** 0..1: el mundo se va a negro, menos la piedra (player/leash.ts). */
  hush = 0;
  /** La piedra: dónde está (mundo) y cuánto brilla (0..1). */
  stonePos = new THREE.Vector3();
  stoneGlow = 0;
  /** 0..1: cuánto de su fulgor se ve con el mundo prendido. */
  stoneCall = 0;
  /** 0..1: cuánto se ve el halo (0: hay una loma delante). */
  stoneSeen = 1;
  /** 0..1: ya en lo negro, se la ve aunque haya algo delante. */
  through = 0;
  vignette = 0;
  white = 0;
  black = 0;
  /** Radio del iris en altos de pantalla (grande = sin iris). */
  iris = 9;
  /** 0..1: la vista se nubla (cansancio). */
  faint = 0;
  /** 0..1: gotas de lluvia sobre la vista. */
  lens = 0;
  /** 0..1: el aire tiembla a lo lejos (calor). */
  heat = 0;
  /** 0..1: la mirada se desenfoca (muy cansado). */
  unfocus = 0;
  /** 0..1: grabado (tinta y papel). */
  engrave = 0;
  /** px entre líneas del grabado. */
  engravePitch = 2.5;
  /** 0..1: cuánto se ven las líneas del grabado sobre la imagen. */
  engraveLines = 0.6;
  /** Curva de tono del grabado (más alto, más oscuro). */
  engraveDark = 1.15;
  /** 0..1: la luz de Doré a color (doreTone). */
  dore = 0;
  /** El tono general: hacia qué color (0..1, la vuelta) y cuánto (0..1). */
  gradeHue = 0.09;
  gradeAmount = 0;
  /** Cuánto va lo oscuro hacia el color de enfrente (0: las sombras, del mismo tono). */
  gradeCold = 0.35;
  /** Cuánto color tiene el tono general (1: todo; 0: gris). */
  gradeSat = 1;
  doreContrast = 1.35;
  doreLift = 1.1;
  doreCool = 0.35;
  doreMid = 0.3;
  /** El sol: hacia dónde, su color, y cuánto encandila (0 = nada; main.ts). */
  sunDir = new THREE.Vector3(0, 1, 0);
  sunColor = new THREE.Color(1, 1, 1);
  sunGlare = 0;
  glareCore = 1;
  glareWide = 0.35;
  /** La luz de la cima: dónde está (mundo) y cuánto se ve (0..1; main.ts). */
  peakPos = new THREE.Vector3();
  peakLight = 0;
  peakTint = new THREE.Color(1, 0.87, 0.64);
  private sunNdc = new THREE.Vector3();
  private camFwd = new THREE.Vector3();

  private main: THREE.WebGLRenderTarget;
  private rockOnly: THREE.WebGLRenderTarget;
  /** La profundidad de la escena sin el humo, para que el humo la lea (puffs.ts). */
  private puffZ: THREE.WebGLRenderTarget;
  private puffBox = new THREE.Box2(new THREE.Vector2(), new THREE.Vector2(1, 1));
  private quadScene = new THREE.Scene();
  private quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private mat: THREE.ShaderMaterial;
  // Sin propiedades de parámetro (`private renderer` en el constructor):
  // Node no las entiende, y las pruebas sin navegador llegan a este archivo.
  private renderer: THREE.WebGLRenderer;
  /** Medición de desarrollo (debug/profiler.ts). */
  profiler: Profiler | null = null;

  constructor(renderer: THREE.WebGLRenderer) {
    this.renderer = renderer;
    this.main = this.makeTarget(true);
    this.rockOnly = this.makeTarget(false);
    this.puffZ = this.makeTarget(false);
    this.mat = new THREE.ShaderMaterial({
      vertexShader: vert,
      fragmentShader: frag,
      uniforms: {
        tColor: { value: this.main.texture },
        sunUv: { value: new THREE.Vector2(0.5, 0.5) },
        sunOn: { value: 0 },
        sunCol: { value: new THREE.Color(1, 1, 1) },
        glare: { value: new THREE.Vector2(1, 0.35) },
        peak: { value: new THREE.Vector4(0, 0, 1, 0) },
        peakZ: { value: 0 },
        peakRay: { value: new THREE.Vector2(1, 0) },
        peakTint: { value: new THREE.Vector3(1, 0.87, 0.64) },
        tSceneDepth: { value: this.main.depthTexture },
        tRockDepth: { value: this.rockOnly.depthTexture },
        desat: { value: 0 },
        hush: { value: 0 },
        through: { value: 0 },
        tRock: { value: this.rockOnly.texture },
        stone: { value: new THREE.Vector4(0, 0, 0, 0) },
        call: { value: new THREE.Vector3() },
        vignette: { value: 0 },
        white: { value: 0 },
        black: { value: 0 },
        iris: { value: 9 },
        useMask: { value: 0 },
        faint: { value: 0 },
        lens: { value: 0 },
        heat: { value: 0 },
        nearFar: { value: new THREE.Vector2(0.1, 1000) },
        unfocus: { value: 0 },
        time: { value: 0 },
        aspect: { value: 1 },
        cloudOn: { value: 0 },
        tCloud: { value: null },
        invProj: { value: new THREE.Matrix4() },
        camWorld: { value: new THREE.Matrix4() },
        camPos: { value: new THREE.Vector3() },
        cBot: { value: 0 },
        cTop: { value: 1 },
        cScale: { value: 80 },
        cDrift: { value: new THREE.Vector2() },
        cTint: { value: new THREE.Color() },
        cHaze: { value: new THREE.Color() },
        pixAng: { value: 0.001 },
        engrave: { value: 0 },
        gradeSat: { value: 1 },
        ePitch: { value: 3 },
        eDark: { value: 1 },
        eTexel: { value: new THREE.Vector2(1, 1) },
        eLines: { value: 0.6 },
        eD0: { value: new THREE.Vector2(0, 1) },
        eD1: { value: new THREE.Vector2(0, 1) },
        eMix: { value: 0 },
        dore: { value: 0 },
        grade: { value: new THREE.Vector3() },
        doreK: { value: new THREE.Vector4(1, 1, 0, 0) },
        expo: { value: 1 },
      },
      depthTest: false,
      depthWrite: false,
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat);
    quad.frustumCulled = false;
    this.quadScene.add(quad);
  }

  private makeTarget(hdr: boolean): THREE.WebGLRenderTarget {
    const rt = new THREE.WebGLRenderTarget(1, 1, {
      type: hdr ? THREE.HalfFloatType : THREE.UnsignedByteType,
      depthBuffer: true,
    });
    rt.depthTexture = new THREE.DepthTexture(1, 1);
    return rt;
  }

  setSize(w: number, h: number): void {
    this.main.setSize(w, h);
    this.rockOnly.setSize(w, h);
    this.puffZ.setSize(w, h);
    this.puffBox.max.set(w, h);
    puffDepth.uRes.value.set(w, h);
  }

  /** `clouds`: el mar de nubes que se suma sobre la escena (o ninguno). */
  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera, clouds: CloudSea | null = null): void {
    const r = this.renderer;
    const prof = this.profiler;
    r.setRenderTarget(this.main);
    prof?.gpuBegin('scene');
    r.render(scene, camera);
    prof?.gpuEnd();
    if (anyPuffs()) {
      // El humo, aparte: lee la profundidad de lo ya dibujado (una copia: la
      // del cuadro no se puede leer mientras se dibuja en él) y se apaga al
      // llegar al suelo, en lugar de cortarse en una línea recta.
      r.initRenderTarget(this.puffZ);
      r.copyTextureToTexture(this.main.depthTexture!, this.puffZ.depthTexture!, this.puffBox);
      r.setRenderTarget(this.main);
      puffDepth.uDepth.value = this.puffZ.depthTexture;
      puffDepth.uNF.value.set(camera.near, camera.far);
      puffDepth.uSoft.value = 1;
      const layers = camera.layers.mask;
      const bg = scene.background;
      const autoShadow = r.shadowMap.autoUpdate;
      const autoClear = r.autoClear;
      r.shadowMap.autoUpdate = false;
      r.autoClear = false;
      scene.background = null;
      camera.layers.set(PUFF_LAYER);
      prof?.gpuBegin('puffs');
      r.render(scene, camera);
      prof?.gpuEnd();
      camera.layers.mask = layers;
      scene.background = bg;
      r.autoClear = autoClear;
      r.shadowMap.autoUpdate = autoShadow;
    }

    const useMask = this.desat > 0.005 || this.hush > 0.001;
    if (useMask) {
      // Solo la piedra, para la máscara. Sin recalcular sombras.
      const layers = camera.layers.mask;
      const bg = scene.background;
      const autoShadow = r.shadowMap.autoUpdate;
      r.shadowMap.autoUpdate = false;
      scene.background = null;
      camera.layers.set(ROCK_LAYER);
      r.setRenderTarget(this.rockOnly);
      // Sin aire en el medio (de lejos, si no, quedaba del color de la niebla).
      const airFrom = haze.start;
      haze.start = 1e6;
      prof?.gpuBegin('rockMask');
      r.clear();
      r.render(scene, camera);
      prof?.gpuEnd();
      haze.start = airFrom;
      camera.layers.mask = layers;
      scene.background = bg;
      r.shadowMap.autoUpdate = autoShadow;
    }

    const u = this.mat.uniforms;
    u.desat.value = this.desat;
    u.hush.value = this.hush;
    u.through.value = this.through;
    const call = u.call.value as THREE.Vector3;
    call.set(0, 0, 0);
    if (this.hush > 0.001 || this.stoneCall > 0.001) {
      camera.getWorldDirection(this.camFwd);
      const p = this.sunNdc.copy(this.stonePos).sub(camera.position);
      const ahead = p.dot(this.camFwd), dist = Math.max(0.1, p.length());
      p.copy(this.stonePos).project(camera);
      (u.stone.value as THREE.Vector4).set(
        p.x * 0.5 + 0.5,
        p.y * 0.5 + 0.5,
        0.8 / (dist * 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)),
        ahead > 0.1 ? this.stoneGlow * Math.max(this.stoneSeen, this.through) : 0,
      );
      // (A medida que todo se va a negro, sigue el halo de lo negro.)
      const seen = Math.max(this.stoneSeen, this.through);
      // (La raíz: de día, entre latido y latido, si no se perdía.)
      if (ahead > 0.1) call.set(Math.sqrt(Math.min(1, this.stoneGlow / 2)) * this.stoneCall, seen, THREE.MathUtils.smoothstep(this.hush, 0.45, 1) * seen);
    }
    u.vignette.value = this.vignette;
    u.white.value = this.white;
    u.black.value = this.black;
    u.iris.value = this.iris;
    u.useMask.value = useMask ? 1 : 0;
    u.faint.value = this.faint;
    u.lens.value = this.lens;
    u.heat.value = this.heat;
    (u.nearFar.value as THREE.Vector2).set(camera.near, camera.far);
    u.unfocus.value = this.unfocus;
    u.engrave.value = this.engrave;
    u.gradeSat.value = this.gradeSat;
    u.dore.value = this.dore;
    (u.grade.value as THREE.Vector3).set(this.gradeHue, this.gradeAmount, this.gradeCold);
    (u.doreK.value as THREE.Vector4).set(this.doreContrast, this.doreLift, this.doreCool, this.doreMid);
    u.expo.value = r.toneMappingExposure;
    // El sol en la pantalla (si está adelante); afuera del cuadro se apaga de a poco.
    camera.getWorldDirection(this.camFwd);
    let sunOn = 0;
    if (this.sunGlare > 0.001 && this.camFwd.dot(this.sunDir) > 0.05) {
      this.sunNdc.copy(camera.position).addScaledVector(this.sunDir, 1000).project(camera);
      const sx = this.sunNdc.x * 0.5 + 0.5, sy = this.sunNdc.y * 0.5 + 0.5;
      const off = Math.max(0, Math.abs(sx - 0.5) - 0.5, Math.abs(sy - 0.5) - 0.5);
      sunOn = this.sunGlare * (1 - THREE.MathUtils.smoothstep(off, 0, 0.3));
      (u.sunUv.value as THREE.Vector2).set(sx, sy);
    }
    u.sunOn.value = sunOn;
    {
      const p = this.sunNdc.copy(this.peakPos).sub(camera.position);
      const ahead = p.dot(this.camFwd), dist = Math.max(1, p.length());
      const on = this.peakLight > 0.001 && ahead > 0.15 * dist;
      if (on) {
        p.copy(this.peakPos).project(camera);
        // De lejos, un punto de claridad; al acercarse crece, pero menos que la montaña.
        const size = (8 + 0.012 * dist) / (ahead * 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
        (u.peak.value as THREE.Vector4).set(p.x * 0.5 + 0.5, p.y * 0.5 + 0.5, size, this.peakLight);
        (u.peakTint.value as THREE.Vector3).set(this.peakTint.r, this.peakTint.g, this.peakTint.b);
        // Está sobre el pico, delante de su cumbre (tapa un pelito la punta, Juan):
        // lo que está bastante más cerca que ella la tapa.
        u.peakZ.value = Math.min(ahead - 20, camera.far * 0.97);
        // Por metro allá; y de qué lado se la mira (al rodearla cambian los haces).
        const az = Math.atan2(camera.position.x - this.peakPos.x, camera.position.z - this.peakPos.z);
        (u.peakRay.value as THREE.Vector2).set(1 / (ahead * 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)), az * 4);
      } else (u.peak.value as THREE.Vector4).w = 0;
    }
    (u.sunCol.value as THREE.Color).copy(this.sunColor);
    (u.glare.value as THREE.Vector2).set(this.glareCore, this.glareWide);
    if (this.engrave > 0.001) {
      u.ePitch.value = this.engravePitch;
      u.eDark.value = this.engraveDark;
      (u.eTexel.value as THREE.Vector2).set(1 / Math.max(1, this.main.width), 1 / Math.max(1, this.main.height));
      u.eLines.value = this.engraveLines;
      // Los planos de las líneas miran a la cámara: de 8 rumbos fijos del
      // mundo (cada 22.5°), el más cercano a donde se mira; cerca de la mitad
      // entre dos, un fundido corto.
      const m = camera.matrixWorld.elements;
      const yaw = Math.atan2(-m[8], -m[10]);
      const STEP = Math.PI / 8;
      const q = ((yaw % Math.PI) + Math.PI) % Math.PI / STEP;
      const i0 = Math.floor(q);
      (u.eD0.value as THREE.Vector2).set(Math.sin(i0 * STEP), Math.cos(i0 * STEP));
      (u.eD1.value as THREE.Vector2).set(Math.sin((i0 + 1) * STEP), Math.cos((i0 + 1) * STEP));
      const f = q - i0;
      u.eMix.value = f < 0.4 ? 0 : f > 0.6 ? 1 : (f - 0.4) / 0.2;
      // Para pegar las líneas al mundo (sin el mar de nubes no se cargan).
      (u.invProj.value as THREE.Matrix4).copy(camera.projectionMatrixInverse);
      (u.camWorld.value as THREE.Matrix4).copy(camera.matrixWorld);
    }
    u.time.value = performance.now() / 1000;
    u.aspect.value = r.domElement.width / Math.max(1, r.domElement.height);
    const cloudOn = !!clouds && camera.position.y > clouds.bottom - 1;
    u.cloudOn.value = cloudOn ? 1 : 0;
    if (cloudOn) {
      u.tCloud.value = clouds.tex;
      (u.invProj.value as THREE.Matrix4).copy(camera.projectionMatrixInverse);
      (u.camWorld.value as THREE.Matrix4).copy(camera.matrixWorld);
      (u.camPos.value as THREE.Vector3).setFromMatrixPosition(camera.matrixWorld);
      u.cBot.value = clouds.bottom;
      u.cTop.value = clouds.top;
      u.cScale.value = clouds.scale;
      (u.cDrift.value as THREE.Vector2).copy(clouds.drift);
      (u.cTint.value as THREE.Color).copy(clouds.tint);
      (u.cHaze.value as THREE.Color).copy(clouds.haze);
      u.pixAng.value = (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)) / Math.max(1, this.main.height) / camera.zoom;
    }
    r.setRenderTarget(null);
    prof?.gpuBegin('post');
    r.render(this.quadScene, this.quadCam);
    prof?.gpuEnd();
  }
}
