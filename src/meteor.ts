// La piedra que cae del cielo: al empezar (arrival.ts) y en el final
// (finale.ts), siempre en el mismo lugar, el comienzo del camino.
//
// Meteor: el vuelo (recta del cielo al suelo, girando) y todo lo que se ve:
// la piedra al rojo (la cara de adelante, y después vetas que se enfrían),
// el resplandor que la hace visible de lejos, la estela de fuego y humo, el
// destello del impacto, el polvo, los cascotes encendidos y el humo que
// queda saliendo de la piedra.
//
// No es física: la piedra la mueve esto, y al llegar se apoya donde la física
// la dejaría (el comienzo, en el cráter).

import * as THREE from 'three';
import { Puffs } from './render/puffs.ts';
import { heightAt } from './world/terrain.ts';

// ---------------------------------------------------------------------------
// El calor en el material de la piedra

export interface Heat {
  /** Al rojo entera (vuelo), con la cara de adelante más. 0..3 */
  glow: { value: number };
  /** Vetas encendidas que se van apagando (después del golpe). 0..2 */
  veins: { value: number };
  /** Hacia dónde va (mundo): la cara de adelante es la más caliente. */
  lead: { value: THREE.Vector3 };
}

const heated = new WeakMap<THREE.Material, Heat>();

/** Grietas de una costra que se enfría: los bordes de celdas de Voronoi
 *  (unos 20 cm), cortados a tramos por un ruido grande. 0..1 sobre la línea. */
const CRACKS_GLSL = /* glsl */ `
uniform float uGlow;
uniform float uVeins;
uniform vec3 uLead;
varying vec3 vHeatPos;
varying vec3 vHeatN;
vec3 heatHash(vec3 p) {
  p = vec3(dot(p, vec3(127.1, 311.7, 74.7)), dot(p, vec3(269.5, 183.3, 246.1)), dot(p, vec3(113.5, 271.9, 124.6)));
  return fract(sin(p) * 43758.5453);
}
float heatEdge(vec3 p) {
  vec3 b = floor(p), f = fract(p);
  float d1 = 8.0, d2 = 8.0;
  for (int i = -1; i <= 1; i++)
    for (int j = -1; j <= 1; j++)
      for (int k = -1; k <= 1; k++) {
        vec3 g = vec3(float(i), float(j), float(k));
        vec3 r = g + heatHash(b + g) - f;
        float d = dot(r, r);
        if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
      }
  return sqrt(d2) - sqrt(d1);
}
float heatCracks(vec3 p) {
  float e = heatEdge(p * 4.6 + 3.1);
  float fine = heatEdge(p * 11.0 - 7.3);
  // Tramos: no todas las grietas están abiertas.
  float open = smoothstep(0.25, 0.6, heatHash(floor(p * 2.3 + 0.5)).x * 0.6 + 0.4 * (0.5 + 0.5 * sin(p.x * 5.0 + p.y * 3.0 - p.z * 4.0)));
  float c = (1.0 - smoothstep(0.02, 0.16, e)) * open;
  c = max(c, (1.0 - smoothstep(0.0, 0.08, fine)) * open * 0.4);
  return c;
}
`;

/** Le agrega el calor a un material de la piedra (una vez por material). */
export function heatOf(mat: THREE.MeshStandardMaterial): Heat {
  const had = heated.get(mat);
  if (had) return had;
  const h: Heat = { glow: { value: 0 }, veins: { value: 0 }, lead: { value: new THREE.Vector3(0, -1, 0) } };
  heated.set(mat, h);
  // (Sin encadenar: un material clonado de uno ya calentado puede traer su
  // onBeforeCompile, y declarar todo dos veces no compila.)
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uGlow = h.glow;
    sh.uniforms.uVeins = h.veins;
    sh.uniforms.uLead = h.lead;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vHeatPos;\nvarying vec3 vHeatN;')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvHeatPos = position;\nvHeatN = normalize(mat3(modelMatrix) * objectNormal);',
      );
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + CRACKS_GLSL)
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
        {
          vec3 p = vHeatPos;
          float lead = max(0.0, dot(normalize(vHeatN), uLead));
          float vein = heatCracks(p);
          vec3 hot = mix(vec3(1.0, 0.22, 0.03), vec3(1.0, 0.72, 0.38), clamp(uGlow - 1.2, 0.0, 1.0));
          totalEmissiveRadiance += hot * uGlow * (0.15 + 0.85 * pow(lead, 1.5) + vein * 0.5);
          // Al enfriarse: de naranja a rojo oscuro, y las grietas finas se apagan primero.
          vec3 ember = mix(vec3(0.5, 0.03, 0.0), vec3(1.0, 0.32, 0.04), clamp(uVeins, 0.0, 1.0));
          totalEmissiveRadiance += ember * uVeins * vein * smoothstep(0.0, 0.6, vein + uVeins * 0.5 - 0.3);
        }`,
      );
  };
  mat.customProgramCacheKey = () => 'heated-rock';
  mat.needsUpdate = true;
  return h;
}

// ---------------------------------------------------------------------------
// Lo que se ve alrededor (partículas, resplandor, destello)

function glowTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,250,235,1)');
  grad.addColorStop(0.12, 'rgba(255,215,150,0.85)');
  grad.addColorStop(0.35, 'rgba(255,120,40,0.28)');
  grad.addColorStop(1, 'rgba(255,60,10,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** El cielo y el suelo de alrededor: fuego, humo, polvo, resplandor y destello. */
export class SkyFire {
  readonly group = new THREE.Group();
  readonly fire = new Puffs(700, true);
  readonly smoke = new Puffs(1600, false);
  /** El resplandor de la piedra (se ve de lejos). */
  readonly glow: THREE.Sprite;
  /** Un destello grande (el golpe visto de lejos, bajo las nubes). */
  readonly bloom: THREE.Sprite;
  private bloomK = 0;
  private bloomSize = 200;
  private flashK = 0;
  /** 0..1: cuánto blanquea la imagen el destello (para el posprocesado). */
  white = 0;
  wind = { x: 0.6, z: 0.3 };
  private light = new THREE.Color();

  constructor(readonly flashLight: THREE.PointLight) {
    const tex = glowTexture();
    const mk = () =>
      new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false }));
    this.glow = mk();
    this.glow.visible = false;
    this.glow.renderOrder = 4;
    this.bloom = mk();
    this.bloom.visible = false;
    this.bloom.renderOrder = 4;
    (this.bloom.material as THREE.SpriteMaterial).depthTest = false;
    this.group.add(this.fire.points, this.smoke.points, this.glow, this.bloom);
  }

  /** El destello del golpe: la luz en el lugar, y cuánto blanquea la vista. */
  flash(at: THREE.Vector3, white: number): void {
    this.flashLight.position.set(at.x, at.y + 2, at.z);
    this.flashK = 1;
    this.white = Math.max(this.white, white);
  }

  /** Un resplandor enorme y breve en `at` (visto de lejos, a través de las nubes). */
  bloomAt(at: THREE.Vector3, size: number): void {
    this.bloom.position.copy(at);
    this.bloomSize = size;
    this.bloomK = 1;
  }

  /** Luz del lugar (para el humo y el polvo): la de la niebla, algo más clara. */
  setAmbient(fog: THREE.Color, k = 1): void {
    // El suelo está bastante más iluminado que la niebla (luz del cielo):
    // el polvo, que es del suelo, también.
    this.light.copy(fog).multiplyScalar(1.8 * k).addScalar(0.16 * k);
    this.smoke.setLight(this.light);
  }

  update(dt: number, cam: THREE.PerspectiveCamera, viewHeight: number): void {
    this.fire.update(dt, cam, viewHeight, this.wind);
    this.smoke.update(dt, cam, viewHeight, this.wind);
    this.flashK = Math.max(0, this.flashK - dt / 0.9);
    this.flashLight.intensity = 2.5e4 * this.flashK ** 2;
    this.flashLight.visible = this.flashK > 0;
    this.white = Math.max(0, this.white - dt / 0.5);
    if (this.bloomK > 0) {
      this.bloomK = Math.max(0, this.bloomK - dt / 2.6);
      const k = this.bloomK;
      this.bloom.visible = k > 0;
      this.bloom.material.opacity = Math.min(1, k * 1.6) * k;
      this.bloom.scale.setScalar(this.bloomSize * (1.2 - 0.4 * k));
    }
  }

  clear(): void {
    this.fire.clear();
    this.smoke.clear();
    this.glow.visible = false;
    this.bloom.visible = false;
    this.flashK = this.bloomK = this.white = 0;
    this.flashLight.intensity = 0;
  }
}

// ---------------------------------------------------------------------------
// El vuelo

/** El centro de la piedra quieta sobre el suelo (la del jugador: ~0,7 m). */
export const REST_LIFT = 0.7;

export interface MeteorOpts {
  /** Dónde aparece (centro de la piedra) y dónde queda (centro, apoyada). */
  from: THREE.Vector3;
  to: THREE.Vector3;
  /** Segundos de vuelo. */
  flight: number;
  /** La piedra que se mueve (la del jugador, o una nueva). */
  rock: THREE.Object3D;
  heat: Heat | null;
  fx: SkyFire;
  /** Cuánto tapa la vista el destello (lejos: poco). */
  flashWhite?: number;
  /** Cómo queda apoyada (si no, como venía girando). */
  restQuat?: THREE.Quaternion;
  /** Debajo de esta altura va dentro de las nubes: sin estela, el resplandor apagado. */
  hideBelow?: number;
  seed?: number;
}

export class Meteor {
  t = 0;
  readonly pos = new THREE.Vector3();
  readonly vel = new THREE.Vector3();
  readonly quat = new THREE.Quaternion();
  landed = false;
  /** Segundos desde el golpe (-1 antes). */
  since = -1;
  /** Se apagan las vetas y el humo de la piedra (s). */
  cool = 1;
  private spin = new THREE.Vector3();
  private prev = new THREE.Vector3();
  private rnd: () => number;
  private emitAcc = 0;
  private hitDir = new THREE.Vector3();
  private holding = true;

  constructor(readonly o: MeteorOpts) {
    let a = (o.seed ?? 12345) >>> 0;
    this.rnd = () => {
      a = (a * 1664525 + 1013904223) >>> 0;
      return a / 4294967296;
    };
    this.pos.copy(o.from);
    this.prev.copy(o.from);
    this.spin.set(this.rnd() - 0.5, this.rnd() - 0.5, this.rnd() - 0.5).normalize().multiplyScalar(2.2 + this.rnd() * 1.5);
    this.quat.setFromEuler(new THREE.Euler(this.rnd() * 6, this.rnd() * 6, this.rnd() * 6));
    this.hitDir.subVectors(o.to, o.from).normalize();
  }

  /** Dónde estaría a los `t` s de vuelo (para que la cámara mire adelante). */
  at(t: number, out = new THREE.Vector3()): THREE.Vector3 {
    const u = Math.min(1, Math.max(0, t / this.o.flight));
    // Frena un poco al entrar en el aire espeso.
    const s = u * (1.18 - 0.18 * u);
    return out.lerpVectors(this.o.from, this.o.to, s);
  }

  get flying(): boolean {
    return !this.landed;
  }

  /** Deja de mover la piedra (ya la mueve la física); el humo sigue. */
  release(): void {
    this.holding = false;
  }

  update(dt: number, cam: THREE.Camera): void {
    const o = this.o;
    this.t += dt;
    const fx = o.fx;
    if (!this.landed) {
      this.prev.copy(this.pos);
      this.at(this.t, this.pos);
      if (dt > 0) this.vel.subVectors(this.pos, this.prev).divideScalar(dt);
      const w = this.spin.length();
      if (w > 0) this.quat.premultiply(new THREE.Quaternion().setFromAxisAngle(this.spin.clone().divideScalar(w), w * dt)).normalize();
      const u = Math.min(1, this.t / o.flight);
      // Se enciende al entrar, y cada vez más abajo.
      const heat = THREE.MathUtils.smoothstep(this.t, 0, 1.2) * (1.6 + 1.4 * u);
      if (o.heat) {
        o.heat.glow.value = heat;
        o.heat.lead.value.copy(this.hitDir);
        o.heat.veins.value = 0;
      }
      const hidden = o.hideBelow !== undefined && this.pos.y < o.hideBelow;
      if (!hidden) this.trail(this.prev, this.pos, heat, dt, cam.position.distanceTo(this.pos));
      // El resplandor: de lejos, un punto brillante; de cerca, un halo.
      const d = cam.position.distanceTo(this.pos);
      fx.glow.visible = true;
      fx.glow.position.copy(this.pos);
      fx.glow.scale.setScalar(Math.max(9 * heat / 3, d * 0.075) * (0.9 + 0.2 * this.rnd()) * (hidden ? 2.5 : 1));
      fx.glow.material.opacity = Math.min(1, heat / 2) * (hidden ? 0.3 : 1);
      if (this.t >= o.flight) this.land();
    } else {
      this.since += dt;
      this.afterglow(dt);
    }
    if (!this.holding) return;
    o.rock.position.copy(this.pos);
    o.rock.quaternion.copy(this.quat);
    o.rock.updateMatrixWorld();
  }

  /** Fuego y humo a lo largo de lo recorrido en este cuadro. */
  private trail(a: THREE.Vector3, b: THREE.Vector3, heat: number, dt: number, camDist: number): void {
    const fx = this.o.fx, r = this.rnd;
    // De lejos, más grande de lo que es: si no, no se lee.
    const big = Math.min(5, Math.max(1, camDist / 140));
    const len = a.distanceTo(b);
    this.emitAcc += len;
    const step = 2.2;
    const back = new THREE.Vector3().subVectors(a, b).normalize();
    for (; this.emitAcc >= step; this.emitAcc -= step) {
      const f = 1 - this.emitAcc / Math.max(len, 1e-3);
      const x = THREE.MathUtils.lerp(a.x, b.x, f), y = THREE.MathUtils.lerp(a.y, b.y, f), z = THREE.MathUtils.lerp(a.z, b.z, f);
      const k = heat / 3;
      // Fuego: blanco en la cabeza, naranja y rojo al quedarse atrás.
      fx.fire.add({
        x: x + (r() - 0.5) * 0.6, y: y + (r() - 0.5) * 0.6, z: z + (r() - 0.5) * 0.6,
        vx: back.x * 6 + (r() - 0.5) * 3, vy: back.y * 6 + (r() - 0.5) * 3, vz: back.z * 6 + (r() - 0.5) * 3,
        life: 0.35 + r() * 0.5, size0: (2.6 + 2.4 * k) * big, size1: 0.8 * big, alpha: 0.55 + 0.4 * k,
        r: 1, g: 0.55 + 0.35 * r(), b: 0.25, drag: 2,
      });
      // Humo que queda colgado en el cielo, tibio al principio.
      if (r() < 0.75)
        fx.smoke.add({
          x, y, z,
          vx: (r() - 0.5) * 2, vy: (r() - 0.5) * 2, vz: (r() - 0.5) * 2,
          life: 7 + r() * 6, size0: 1.6 * big, size1: (9 + r() * 6) * Math.sqrt(big), alpha: 0.42,
          r: 0.32, g: 0.3, b: 0.29, heat: 0.9 * k, heatLife: 0.8, drag: 0.5,
        });
    }
    // Chispas sueltas.
    if (r() < dt * 30)
      fx.fire.add({
        x: b.x, y: b.y, z: b.z,
        vx: (r() - 0.5) * 18, vy: (r() - 0.5) * 18, vz: (r() - 0.5) * 18,
        life: 0.5 + r() * 0.6, size0: 0.7, size1: 0.2, r: 1, g: 0.7, b: 0.35, drag: 1.5, grav: 0.4,
      });
  }

  /** El golpe: se apoya en el suelo, destello, polvo, cascotes. */
  private land(): void {
    const o = this.o, fx = o.fx, r = this.rnd;
    this.landed = true;
    this.since = 0;
    this.pos.copy(o.to);
    this.vel.set(0, 0, 0);
    if (o.restQuat) this.quat.copy(o.restQuat);
    fx.glow.visible = false;
    fx.flash(o.to, o.flashWhite ?? 0.85);
    if (o.heat) {
      o.heat.glow.value = 0;
      o.heat.veins.value = 1.2;
    }
    const at = o.to;
    const ground = (x: number, z: number) => heightAt(x, z);
    const gy = heightAt(at.x, at.z);
    // La bola de fuego, un instante.
    for (let i = 0; i < 60; i++) {
      const th = r() * Math.PI * 2, up = r();
      const sp = 6 + r() * 16;
      fx.fire.add({
        x: at.x, y: gy + 0.6, z: at.z,
        vx: Math.cos(th) * sp * (1 - up * 0.6), vy: up * sp * 0.8 + 2, vz: Math.sin(th) * sp * (1 - up * 0.6),
        life: 0.4 + r() * 0.5, size0: 3 + r() * 3, size1: 6, alpha: 0.8, r: 1, g: 0.6 + 0.3 * r(), b: 0.3, drag: 4,
      });
    }
    // El polvo: un anillo que sale rasante, y una columna que sube.
    const fwd = new THREE.Vector3(this.hitDir.x, 0, this.hitDir.z).normalize();
    for (let i = 0; i < 260; i++) {
      const th = r() * Math.PI * 2;
      const dir = new THREE.Vector3(Math.cos(th), 0, Math.sin(th));
      // Más hacia adelante (para donde iba).
      const ahead = 1 + 0.8 * Math.max(0, dir.dot(fwd));
      const ring = i < 170;
      const sp = ring ? (7 + r() * 16) * ahead : 1 + r() * 4;
      fx.smoke.add({
        x: at.x + dir.x * r() * 1.5, y: gy + 0.4 + r() * 0.8, z: at.z + dir.z * r() * 1.5,
        vx: dir.x * sp, vy: ring ? 0.6 + r() * 2.5 : 4 + r() * 9, vz: dir.z * sp,
        life: 9 + r() * 9, size0: 2 + r() * 1.5, size1: 9 + r() * 8, alpha: ring ? 0.75 : 0.6,
        r: 0.62, g: 0.5, b: 0.38, heat: ring ? 0.7 : 0.9, heatLife: 1.1, drag: ring ? 1.1 : 0.9, grav: -0.01, ground,
      });
    }
    // Cascotes encendidos que vuelan y caen.
    for (let i = 0; i < 45; i++) {
      const th = r() * Math.PI * 2, sp = 5 + r() * 12;
      fx.smoke.add({
        x: at.x, y: gy + 0.6, z: at.z,
        vx: Math.cos(th) * sp, vy: 5 + r() * 11, vz: Math.sin(th) * sp,
        life: 2.5 + r() * 2, size0: 0.22 + r() * 0.25, size1: 0.2, alpha: 1,
        r: 0.12, g: 0.1, b: 0.09, heat: 1.6, heatLife: 1.8 + r(), drag: 0.15, grav: 1, ground,
      });
    }
  }

  /** Después del golpe: la piedra humea y se apaga de a poco. */
  private afterglow(dt: number): void {
    const o = this.o, fx = o.fx, r = this.rnd;
    const k = Math.max(0, 1 - this.since / (30 * this.cool));
    if (o.heat) o.heat.veins.value = 1.2 * k ** 2.2;
    // Humo de la piedra caliente: un hilo que sube y se lo lleva el viento.
    if (k > 0 && r() < dt * 9 * k + dt * 1.5) {
      const p = this.o.to;
      fx.smoke.add({
        x: p.x + (r() - 0.5) * 0.9, y: p.y + 0.4, z: p.z + (r() - 0.5) * 0.9,
        vx: (r() - 0.5) * 0.3, vy: 0.9 + r() * 0.8, vz: (r() - 0.5) * 0.3,
        life: 6 + r() * 4, size0: 0.45, size1: 3.2 + r() * 2, alpha: 0.32 * (0.4 + 0.6 * k),
        r: 0.55, g: 0.53, b: 0.5, heat: 0.3 * k, heatLife: 0.6, drag: 0.4,
      });
    }
  }
}

/**
 * De dónde viene: un punto alto en el cielo, del lado de la montaña, que
 * llega a `to` sin rozar la ladera. `back`: hacia dónde queda, visto desde
 * `to` (horizontal); `dist`: a cuántos m (horizontal); la altura se sube
 * hasta que la recta pase por arriba de todo.
 */
export function entryPoint(to: THREE.Vector3, back: THREE.Vector3, dist: number, slope: number): THREE.Vector3 {
  const e = new THREE.Vector3();
  for (let s = slope; s < 4; s *= 1.08) {
    e.set(to.x + back.x * dist, to.y + dist * s, to.z + back.z * dist);
    let clear = true;
    for (let i = 1; i < 80 && clear; i++) {
      const f = i / 80;
      const x = THREE.MathUtils.lerp(to.x, e.x, f), z = THREE.MathUtils.lerp(to.z, e.z, f);
      // Los últimos metros sí van rasantes: llega al suelo.
      const margin = Math.min(30, f * dist * 0.5);
      if (THREE.MathUtils.lerp(to.y, e.y, f) < heightAt(x, z) + margin) clear = false;
    }
    if (clear) return e;
  }
  return e;
}
