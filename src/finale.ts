// La cinemática final: en el espacio, otra piedra va hacia la Tierra.
//
// Después de que el cartel se ríe (HA), corte al espacio: estrellas, el sol
// fuera de cuadro (como en el título). Una piedra pasa junto a la cámara y la
// cámara la sigue con un paneo, sin moverse de su lugar: va hacia la Tierra,
// que aparece abajo a la derecha, de noche, con el borde encendido por el
// sol. La cámara se queda mirándola lo que dura el tema, con los créditos,
// mientras la piedra se achica, llega a la atmósfera y se enciende. Fundido a
// negro con el final del tema, y de vuelta al título (main.ts).
//
// Todo depende solo del tiempo (salvo las chispas de la estela): se puede
// saltar a cualquier momento.

import * as THREE from 'three';
import { loadTexture } from './render/bitmapTexture.ts';
import type { ProtoAudio } from './audio/proto.ts';
import type { Post } from './render/post.ts';
import { Puffs } from './render/puffs.ts';
import { glow as sunGlow, mulberry, stars } from './titleScene.ts';
import { rockVariant } from './world/relics.ts';
import { onRockModel } from './world/scene.ts';

/** El paso al espacio, como al final de las películas mudas: la cima se
 *  cierra despacio en un círculo (s, desde que termina el HA) hasta el
 *  tamaño de la Luna; en la segunda mitad del cierre la Luna va apareciendo
 *  encima con un fundido (la cima se ve a través hasta que se va). Corte al
 *  espacio (la misma imagen), se queda un momento así y se abre (s, desde
 *  el corte). */
const PRE = 6.8;
/** Cuándo termina de cerrarse el círculo (s antes del corte). */
const IRIS_END = 0.3;
/** El fundido de la Luna: desde cuándo (s antes del corte). */
const CROSS = 3.6;
const IRIS_HOLD = 1.1;
const IRIS_OPEN = 2.8;
/** La Luna: radio y distancia (u). */
const MOON_R = 80;
const MOON_D = 1500;
/** Cuándo pasa la piedra junto a la cámara, y a qué velocidad (u/s). */
const PASS_T = 5.5;
const PASS_V = 7;
/** Cuándo llega a la atmósfera (s). */
const ENTER_T = 36;
/** La Tierra: radio y la cáscara de la atmósfera (×radio). */
const EARTH_R = 520;
const ATM = 1.028;

export interface FinaleStage {
  /** La piedra del jugador (su forma es la base de la nueva). */
  rock: THREE.Mesh;
}

let stage: FinaleStage | null = null;
let baseMat: THREE.MeshStandardMaterial | null = null;

/** main.ts: de dónde sale la piedra nueva. */
export function setFinaleStage(s: FinaleStage): void {
  stage = s;
  // El material como llega (seco: el del juego se moja con la lluvia).
  onRockModel((m) => (baseMat = m.material.clone()));
}

export interface FinaleHit {
  strength: number;
  air: number;
  surface: string;
}

interface V3 {
  x: number;
  y: number;
  z: number;
}

// ---------------------------------------------------------------------------
// La Tierra

const NOISE_GLSL = /* glsl */ `
float h31(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float n3(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h31(i), h31(i + vec3(1, 0, 0)), f.x), mix(h31(i + vec3(0, 1, 0)), h31(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(h31(i + vec3(0, 0, 1)), h31(i + vec3(1, 0, 1)), f.x), mix(h31(i + vec3(0, 1, 1)), h31(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
float fbm(vec3 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 6; i++) { s += a * n3(p); p = p * 2.03 + 3.1; a *= 0.5; }
  return s;
}`;

const EARTH_VERT = /* glsl */ `
varying vec3 vObj;
varying vec3 vN;
varying vec3 vPos;
varying vec2 vUv;
void main() {
  vUv = uv;
  vObj = normalize(position);
  vN = normalize(mat3(modelMatrix) * normal);
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const EARTH_FRAG = /* glsl */ `
uniform vec3 uSun;
uniform float uTime;
uniform sampler2D uMap;
varying vec3 vObj;
varying vec3 vN;
varying vec3 vPos;
varying vec2 vUv;
${NOISE_GLSL}
void main() {
  vec3 N = normalize(vN);
  vec3 V = normalize(cameraPosition - vPos);
  vec3 o = vObj;
  // La tierra, del mapa de la NASA (Blue Marble 2002); el mar del mapa es un
  // azul plano: se pinta acá, profundo, más claro sobre la plataforma.
  vec3 m = texture2D(uMap, vUv).rgb;
  float water = smoothstep(0.04, 0.16, m.b - max(m.r, m.g));
  vec3 land = pow(m, vec3(2.2));
  float lum = dot(land, vec3(0.3, 0.6, 0.1));
  land = mix(vec3(lum), land, 0.8) * vec3(0.95, 0.95, 0.9);
  float shelf = (1.0 - smoothstep(0.08, 0.25, m.b - max(m.r, m.g))) * water;
  vec3 sea = mix(vec3(0.004, 0.016, 0.04), vec3(0.01, 0.045, 0.07), shelf);
  vec3 surf = mix(land, sea, water);
  // Nubes: bandas por latitud, torcidas, que avanzan y cambian despacio.
  float lat = o.y;
  vec3 co = o * 2.6;
  float drift = uTime * 0.012 * (1.0 + 0.6 * sin(lat * 6.0));
  float ca = cos(drift), sa = sin(drift);
  co.xz = mat2(ca, -sa, sa, ca) * co.xz;
  vec3 wq = vec3(fbm(co * 1.7 + uTime * 0.01), fbm(co * 1.7 - 5.0 - uTime * 0.008), fbm(co * 1.7 + 9.0));
  float cf = fbm(co + wq * 0.9 + vec3(0.0, lat * 2.0, 0.0));
  float cl = smoothstep(0.5, 0.72, cf + (fbm(co * 9.0 + wq) - 0.5) * 0.18);
  cl *= 0.75 * (0.75 + 0.25 * abs(sin(lat * 4.5)));
  float ndl = dot(N, uSun);
  float day = smoothstep(-0.08, 0.3, ndl);
  // La sombra de las nubes, corrida hacia el lado contrario al sol.
  vec3 cs = co - uSun * 0.015;
  float shadow = smoothstep(0.5, 0.72, fbm(cs + wq * 0.9 + vec3(0.0, lat * 2.0, 0.0))) * 0.6;
  vec3 col = surf * (0.012 + 1.75 * max(ndl, 0.0)) * (1.0 - 0.4 * shadow);
  // El sol en el mar.
  vec3 H = normalize(uSun + V);
  col += vec3(1.0, 0.92, 0.82) * pow(max(dot(N, H), 0.0), 80.0) * water * (1.0 - cl) * day * 0.5;
  col = mix(col, vec3(0.92, 0.93, 0.96) * (0.015 + 1.55 * max(ndl, 0.0)), cl);
  // El borde del aire: azul, solo del lado del día.
  float rim = pow(1.0 - max(dot(N, V), 0.0), 4.0);
  col += vec3(0.3, 0.55, 1.0) * rim * smoothstep(-0.15, 0.35, ndl) * 0.9;
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const ATM_FRAG = /* glsl */ `
uniform vec3 uSun;
varying vec3 vObj;
varying vec3 vN;
varying vec3 vPos;
void main() {
  vec3 N = normalize(vN);
  vec3 V = normalize(cameraPosition - vPos);
  float ndv = max(dot(N, V), 0.0);
  // Solo el anillo de afuera del disco: fino y brillante.
  float a = pow(1.0 - ndv, 5.0) * smoothstep(0.0, 0.2, ndv);
  float ndl = dot(N, uSun);
  // Azul; apenas tibio en la línea del amanecer.
  vec3 air = mix(vec3(0.9, 0.55, 0.35), vec3(0.35, 0.6, 1.0), smoothstep(-0.1, 0.12, ndl));
  gl_FragColor = vec4(air * a * smoothstep(-0.2, 0.2, ndl) * 2.0, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** Dónde cae: Grecia (grados). */
const LAT = 38.3;
const LON = 22.6;

/** La normal (en la esfera de three, sin girar) de un punto de la Tierra. */
function latLon(lat: number, lon: number): THREE.Vector3 {
  const phi = ((lon + 180) / 360) * Math.PI * 2;
  const th = THREE.MathUtils.degToRad(90 - lat);
  return new THREE.Vector3(-Math.cos(phi) * Math.sin(th), Math.cos(th), Math.sin(phi) * Math.sin(th));
}

function earth(sun: THREE.Vector3): { group: THREE.Group; ball: THREE.Mesh; uni: { uTime: { value: number } } } {
  const g = new THREE.Group();
  const map = loadTexture(`${import.meta.env.BASE_URL}textures/earth_nasa_4k.jpg`);
  map.anisotropy = 8;
  const uni = { uSun: { value: sun }, uTime: { value: 0 }, uMap: { value: map } };
  const ball = new THREE.Mesh(
    new THREE.SphereGeometry(EARTH_R, 160, 120),
    new THREE.ShaderMaterial({ vertexShader: EARTH_VERT, fragmentShader: EARTH_FRAG, uniforms: uni }),
  );
  const atm = new THREE.Mesh(
    new THREE.SphereGeometry(EARTH_R * ATM, 160, 120),
    new THREE.ShaderMaterial({
      vertexShader: EARTH_VERT,
      fragmentShader: ATM_FRAG,
      uniforms: uni,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  g.add(ball, atm);
  return { group: g, ball, uni };
}

function sparkTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.08, 'rgba(255,240,220,0.9)');
  gr.addColorStop(0.25, 'rgba(255,190,130,0.25)');
  gr.addColorStop(1, 'rgba(255,140,60,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ---------------------------------------------------------------------------

export class Finale {
  /** s desde el corte al espacio (negativo: la cima yéndose a negro). */
  t = -PRE;
  /** Dónde está el jugador (para el clima y el oído del mundo, que no se oye). */
  readonly pos = new THREE.Vector3();
  readonly vel = new THREE.Vector3();
  readonly grounded = true;
  /** 0..1: negro del corte. */
  black = 0;
  readonly scene = new THREE.Scene();
  readonly cam = new THREE.PerspectiveCamera(34, 16 / 9, 0.1, 6000);
  private rock: THREE.Mesh | null = null;
  private earthUni: { uTime: { value: number } };
  private earthC = new THREE.Vector3();
  // El sol de costado y un poco desde atrás de la cámara: la Tierra queda mitad
  // de día y mitad de noche, y la Luna casi llena.
  private sun = new THREE.Vector3(0.55, 0.4, 0.35).normalize();
  private passP = new THREE.Vector3();
  private dir = new THREE.Vector3();
  /** Aceleración a lo largo del camino (u/s²), para llegar a la atmósfera a tiempo. */
  private acc = 0;
  /** Hasta dónde llega (se consume en el aire), y cuándo. */
  private maxAlong = Infinity;
  private tEnd = Infinity;
  private spin = new THREE.Vector3();
  private q0 = new THREE.Quaternion();
  private look0 = new THREE.Vector3();
  private look1 = new THREE.Vector3();
  private look = new THREE.Vector3();
  private lookReady = false;
  private spark: THREE.Sprite;
  private fire = new Puffs(500, true);
  private smoke = new Puffs(300, false);
  private emit = 0;
  private prevP = new THREE.Vector3();
  private rnd = mulberry(77);
  private mp = new THREE.Vector3();
  private shake = 0;
  private overlay = new THREE.Scene();
  private moonOver: THREE.Mesh;

  constructor(p0: V3) {
    this.pos.set(p0.x, p0.y, p0.z);
    const s = this.scene;
    s.background = new THREE.Color(0x020203);
    // Las estrellas, detrás de todo (si no, quedan por delante de la Tierra).
    const st = stars();
    st.scale.setScalar(6);
    s.add(st);
    const sg = sunGlow();
    sg.position.set(1500, 1000, -1300);
    sg.scale.setScalar(2200);
    s.add(sg);

    // Luz: el sol (cálido, como en el título), y el reflejo frío de la Tierra.
    const key = new THREE.DirectionalLight(0xffc89a, 4);
    key.position.copy(this.sun);
    const fill = new THREE.DirectionalLight(0x6f8fc8, 0.35);
    fill.position.set(0.4, -1, -0.6);
    s.add(key, fill, new THREE.HemisphereLight(0x1a2030, 0x0a0605, 0.2));

    // La Tierra abajo a la derecha; la cámara termina mirándola de costado.
    // La toma final: la Tierra ocupa la mitad derecha (los créditos van a la
    // izquierda), cortada por el borde derecho y el de abajo.
    this.look1.set(0.12, -0.1, -1).normalize();
    const right = new THREE.Vector3().crossVectors(this.look1, new THREE.Vector3(0, 1, 0)).normalize();
    const up = new THREE.Vector3().crossVectors(right, this.look1);
    const toEarth = this.look1.clone().addScaledVector(right, Math.tan(0.42)).addScaledVector(up, -Math.tan(0.14)).normalize();
    this.earthC.copy(toEarth).multiplyScalar(EARTH_R / Math.sin(0.46));
    const e = earth(this.sun);
    e.group.position.copy(this.earthC);
    this.earthUni = e.uni;
    s.add(e.group);

    // El camino: pasa por delante de la cámara y baja hacia la cara de noche
    // de la Tierra, cerca del borde (entra en ángulo: se ve la estela).
    const toC = this.earthC.clone().normalize();
    const aimN = toC.clone().negate().addScaledVector(right, -0.75).addScaledVector(up, 0.45).normalize();
    // Se gira la Tierra para que ahí esté Grecia, con el norte hacia arriba (un poco ladeado).
    {
      const n0 = latLon(LAT, LON);
      const north0 = new THREE.Vector3(0, 1, 0).addScaledVector(n0, -n0.y).normalize();
      const east0 = new THREE.Vector3().crossVectors(north0, n0);
      const tilt = up.clone().applyAxisAngle(aimN, -0.35);
      const north1 = tilt.addScaledVector(aimN, -tilt.dot(aimN)).normalize();
      const east1 = new THREE.Vector3().crossVectors(north1, aimN);
      const m0 = new THREE.Matrix4().makeBasis(n0, north0, east0);
      const m1 = new THREE.Matrix4().makeBasis(aimN, north1, east1);
      e.ball.quaternion.setFromRotationMatrix(m1.multiply(m0.transpose()));
    }
    // Apunta al suelo: se consume en el aire justo encima.
    const aim = this.earthC.clone().addScaledVector(aimN, EARTH_R * 1.002);
    // Al principio se mira la Luna, a la izquierda; la piedra pasa por
    // delante de ella, cerca.
    this.look0.set(-0.55, 0.16, -1).normalize();
    const moon = new THREE.Mesh(
      new THREE.SphereGeometry(MOON_R, 64, 48),
      new THREE.MeshStandardMaterial({
        map: loadTexture(`${import.meta.env.BASE_URL}textures/moon_lroc_1k.jpg`, (tx) => (tx.colorSpace = THREE.SRGBColorSpace)),
        roughness: 1,
      }),
    );
    moon.position.copy(this.look0).multiplyScalar(MOON_D);
    moon.rotation.y = 2.4;
    s.add(moon);
    // La misma Luna para el fundido encima de la cima (antes del corte).
    const mm = (moon.material as THREE.MeshStandardMaterial).clone();
    mm.transparent = true;
    mm.depthWrite = false;
    this.moonOver = new THREE.Mesh(moon.geometry, mm);
    this.moonOver.position.copy(moon.position);
    this.moonOver.rotation.copy(moon.rotation);
    this.overlay.add(this.moonOver, key.clone(), fill.clone(), new THREE.HemisphereLight(0x1a2030, 0x0a0605, 0.2));
    this.passP.copy(this.look0).multiplyScalar(7.5).add(new THREE.Vector3(0.3, -0.25, 0));
    this.dir.subVectors(aim, this.passP).normalize();
    // Dónde entra a la atmósfera (rayo contra la esfera).
    const oc = this.passP.clone().sub(this.earthC);
    const b = oc.dot(this.dir), c = oc.lengthSq() - (EARTH_R * ATM) ** 2;
    const sEnter = -b - Math.sqrt(Math.max(0, b * b - c));
    // Se quema en el aire: no llega al suelo (no hay impacto).
    const ocb = b, ocC = oc.lengthSq() - (EARTH_R * 1.014) ** 2;
    this.maxAlong = -ocb - Math.sqrt(Math.max(0, ocb * ocb - ocC));
    if (!Number.isFinite(this.maxAlong)) this.maxAlong = Infinity;
    const T = ENTER_T - PASS_T;
    this.acc = (2 * (sEnter - PASS_V * T)) / (T * T);
    if (Number.isFinite(this.maxAlong) && this.acc > 0)
      this.tEnd = PASS_T + (-PASS_V + Math.sqrt(PASS_V * PASS_V + 2 * this.acc * this.maxAlong)) / this.acc;


    this.spin.set(0.3, 0.8, -0.2);
    this.q0.setFromEuler(new THREE.Euler(0.4, 1.3, -0.6));
    this.spark = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: sparkTexture(), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false }),
    );
    this.spark.renderOrder = 4;
    s.add(this.spark, this.smoke.points, this.fire.points);
    this.smoke.setLight(new THREE.Color(0.12, 0.12, 0.14));

    if (stage) {
      const mat = baseMat ? baseMat.clone() : (stage.rock.material as THREE.MeshStandardMaterial).clone();
      mat.emissive.setHex(0x000000); // sin el brillo de la piedra del juego (rockGlow)
      this.rock = new THREE.Mesh(rockVariant(stage.rock.geometry, 4242, 0.8), mat);
      // Más grande que la nuestra: que se lea al pasar y al alejarse.
      this.rock.scale.setScalar(1.5);
      // (Transparente desde el principio: se desvanece al consumirse.)
      mat.transparent = true;
      s.add(this.rock);
    }
    this.at(0, this.prevP);
  }

  /** ¿Ya en el espacio? (se dibuja esta escena en lugar del mundo). */
  get inSpace(): boolean {
    return this.t >= 0;
  }

  /** s desde que empezó (con el tema). */
  get clock(): number {
    return this.t + PRE;
  }

  /** La hora del cielo del mundo (no se ve): la de la subida. */
  get timeOfDay(): number | null {
    return null;
  }

  /** Recorrido desde el paso junto a la cámara (u), a los `t` s. */
  private along(t: number): number {
    return Math.min(this.maxAlong, this.rawAlong(t));
  }

  private rawAlong(t: number): number {
    const k = t - PASS_T;
    return PASS_V * k + (k > 0 ? 0.5 * this.acc * k * k : 0);
  }


  /** Dónde está la piedra a los `t` s. */
  at(t: number, out = new THREE.Vector3()): THREE.Vector3 {
    return out.copy(this.passP).addScaledVector(this.dir, this.along(t));
  }

  /** 0..1: cuánto está entrando en el aire (se enciende). */
  private burn(p: THREE.Vector3): number {
    const h = p.distanceTo(this.earthC) / EARTH_R - 1;
    return THREE.MathUtils.clamp(1 - (h - 0.004) / (ATM - 1 - 0.004), 0, 1);
  }

  dispose(): void {
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
      else mat?.dispose();
    });
  }

  takeHits(): FinaleHit[] {
    return [];
  }

  /** Saltar a un momento (desarrollo y capturas). */
  seek(t: number): void {
    this.t = t - PRE;
    this.lookReady = false;
    this.fire.clear();
    this.smoke.clear();
    this.at(t, this.prevP);
  }

  update(dt: number): void {
    this.t += dt;
    const t = this.t;
    this.earthUni.uTime.value = t;
    // Dentro del iris: la cima se oscurece, corte, y la Luna aparece de a poco.
    // Mientras la Luna aparece, la cima se va a negro (al mismo ritmo).
    this.black = t < 0 ? THREE.MathUtils.smoothstep(t, -CROSS, -0.15) : 0;
    const p = this.at(t, this.mp);
    if (this.rock) {
      this.rock.position.copy(p);
      const w = this.spin.length();
      this.rock.quaternion.setFromAxisAngle(this.spin.clone().divideScalar(w), w * t).multiply(this.q0);
    }
    // El brillo: un punto de sol que la hace visible de lejos; al entrar en
    // el aire, fuego que crece y se estira.
    const d = p.length();
    // Al final se apaga de a poco: menos fuego, más chico, hasta nada.
    const fade = 1 - THREE.MathUtils.smootherstep(t, this.tEnd - 5, this.tEnd + 0.3);
    const k = this.burn(p) * fade;
    const flick = 0.9 + 0.2 * this.rnd();
    const sm = this.spark.material;
    this.spark.position.copy(p);
    // De cerca no hace falta (se ve la piedra); de lejos, unos píxeles.
    const far = THREE.MathUtils.smoothstep(d, 25, 200);
    this.spark.scale.setScalar(d * (0.022 + 0.04 * k * flick) * (0.4 + 0.6 * fade));
    sm.opacity = Math.min(1, far * 0.95 + k * 1.2) * fade;
    // Consumida: no queda nada (ni la piedra, ni el punto de luz).
    this.spark.visible = fade > 0.002;
    if (this.rock) {
      // La piedra se va con el fuego, no de golpe.
      const rm = this.rock.material as THREE.MeshStandardMaterial;
      rm.opacity = fade;
      this.rock.visible = fade > 0.002;
    }
    sm.color.setRGB(1, 1 - 0.35 * k, 1 - 0.65 * k);
    // La estela (en el aire).
    if (k > 0.01 && dt > 0 && t > 0) {
      const back = this.dir.clone().negate();
      // Tamaños según la distancia: que la cola se lea aunque esté lejísimos.
      const sz = d * 0.009;
      this.emit += dt * (40 + 90 * k) * fade;
      for (; this.emit >= 1; this.emit -= 1) {
        const f = this.rnd();
        const x = THREE.MathUtils.lerp(this.prevP.x, p.x, f), y = THREE.MathUtils.lerp(this.prevP.y, p.y, f), z = THREE.MathUtils.lerp(this.prevP.z, p.z, f);
        const r = this.rnd;
        this.fire.add({
          x, y, z,
          vx: back.x * 8 + (r() - 0.5) * 3, vy: back.y * 8 + (r() - 0.5) * 3, vz: back.z * 8 + (r() - 0.5) * 3,
          life: (1 + r() * 1.8 * (0.4 + k)) * (0.4 + 0.6 * fade), size0: sz * (1.4 + 1.2 * k) * (0.7 + 0.6 * r()), size1: sz * 0.3, alpha: (0.65 + 0.2 * k) * fade,
          r: 1, g: 0.5 + 0.35 * r(), b: 0.2, drag: 0.6,
        });
        // Un hilo de humo que queda en el aire (sin brillo propio: si no, al
        // verse de frente se juntaba en una bola encendida).
        if (r() < 0.35 * k)
          this.smoke.add({
            x, y, z, vx: (r() - 0.5) * 2, vy: (r() - 0.5) * 2, vz: (r() - 0.5) * 2,
            life: 5 + r() * 3, size0: sz * 0.8, size1: sz * 1.8, alpha: 0.18 * fade, r: 0.5, g: 0.5, b: 0.55, drag: 0.3,
          });
      }
    }
    this.prevP.copy(p);
    this.shake = Math.max(0, this.shake - dt);
  }

  /** En el espacio no se oye nada: solo el tema. */
  sound(_audio: ProtoAudio | null, _cam: THREE.Camera): void {}

  /** La cámara del mundo no se toca (no se ve). */
  camera(_cam: THREE.PerspectiveCamera, _dt: number): void {}

  /** Se acerca despacio a la Luna; cuando pasa la piedra, se abre para seguirla. */
  private fovAt(t: number): number {
    return 34 - 9 * THREE.MathUtils.smootherstep(t, 0, PASS_T - 0.3) * (1 - THREE.MathUtils.smootherstep(t, PASS_T - 0.6, PASS_T + 2.5));
  }

  /** El radio de la Luna en pantalla (en altos de pantalla), a los `t` s. */
  private moonOnScreen(t: number): number {
    return Math.tan(Math.asin(MOON_R / MOON_D)) / (2 * Math.tan(THREE.MathUtils.degToRad(this.fovAt(t)) / 2));
  }

  /** El iris para el posprocesado (radio en altos de pantalla; grande = sin iris). */
  irisAt(aspect: number): number {
    const t = this.t;
    const full = Math.hypot(aspect, 1) / 2 + 0.01;
    // (Se achica y se agranda parejo a la vista: en escala logarítmica.)
    const between = (a: number, b: number, u: number) => a * Math.pow(b / a, u);
    // (Parejo, sin apurarse en el medio: al ritmo del fundido de la Luna.)
    if (t < 0) return between(full, this.moonOnScreen(0) * 1.02, THREE.MathUtils.smoothstep(t, -PRE, -IRIS_END));
    const moon = this.moonOnScreen(t) * 1.02;
    if (t < IRIS_HOLD) return moon;
    if (t < IRIS_HOLD + IRIS_OPEN) return between(moon, full, THREE.MathUtils.smootherstep(t, IRIS_HOLD, IRIS_HOLD + IRIS_OPEN));
    return 9;
  }

  /** Antes del corte, la Luna sobre la cima (con su fundido). Después del mundo. */
  renderOverlay(renderer: THREE.WebGLRenderer, w: number, h: number): void {
    const t = this.t;
    if (t >= 0 || t < -CROSS) return;
    const a = THREE.MathUtils.smoothstep(t, -CROSS, -0.15);
    (this.moonOver.material as THREE.MeshStandardMaterial).opacity = a;
    const cam = this.cam;
    cam.aspect = w / Math.max(1, h);
    // La Luna es el círculo: del mismo tamaño, y se achica con él (se la
    // mira más o menos de cerca); al cerrarse, queda como en la toma.
    const r = this.irisAt(cam.aspect) / 1.02;
    cam.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(Math.asin(MOON_R / MOON_D)) / (2 * r)));
    cam.updateProjectionMatrix();
    cam.position.set(0, 0, 0);
    cam.up.set(0, 1, 0);
    cam.lookAt(this.look0.clone().multiplyScalar(100));
    cam.updateMatrixWorld();
    const auto = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(null);
    renderer.clearDepth();
    renderer.render(this.overlay, cam);
    renderer.autoClear = auto;
  }

  /** Dibuja la toma. */
  render(post: Post, w: number, h: number, dt: number): void {
    const cam = this.cam;
    cam.aspect = w / Math.max(1, h);
    // Se acerca despacio a la Luna; cuando pasa la piedra, se abre para seguirla.
    cam.fov = this.fovAt(this.t);
    cam.updateProjectionMatrix();
    const t = this.t;
    const p = this.at(t, this.mp);
    // Paneo: sigue a la piedra desde que aparece (con retraso, como a mano), y
    // de a poco se acomoda a la toma con la Tierra.
    const toRock = p.clone().normalize();
    const seen = THREE.MathUtils.smoothstep(t, PASS_T - 1.1, PASS_T - 0.2);
    const want = this.look0.clone().lerp(toRock, seen);
    want.lerp(this.look1, THREE.MathUtils.smoothstep(t, PASS_T + 2, PASS_T + 14)).normalize();
    if (!this.lookReady) {
      this.look.copy(want);
      this.lookReady = true;
    } else this.look.lerp(want, 1 - Math.exp(-dt * (t < PASS_T + 3 ? 3.2 : 1.2))).normalize();
    // Un respiro: la cámara flota apenas.
    cam.position.set(Math.sin(t * 0.13) * 0.08, Math.sin(t * 0.09) * 0.05, 0);
    cam.up.set(Math.sin(t * 0.05) * 0.03, 1, 0);
    cam.lookAt(this.mp.copy(cam.position).addScaledVector(this.look, 100));
    cam.updateMatrixWorld();
    this.fire.update(dt, cam, h, { x: 0, z: 0 });
    this.smoke.update(dt, cam, h, { x: 0, z: 0 });
    post.render(this.scene, cam);
  }
}
