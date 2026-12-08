// La piedra que cae del cielo: al empezar (arrival.ts) y en el final
// (finale.ts), siempre en el mismo lugar, el comienzo del camino.
//
// Meteor: el vuelo (recta del cielo al suelo, girando) y todo lo que se ve:
// el resplandor que la hace visible de lejos y que enciende la noche, la
// estela de fuego y humo, el destello del impacto, el polvo, los cascotes
// encendidos y el humo que queda saliendo de la piedra. La piedra en sí no
// cambia (es la del juego, tal cual).
//
// No es física: la piedra la mueve esto, y al llegar se apoya donde la física
// la dejaría (el comienzo, en el cráter).

import * as THREE from 'three';
import { Puffs } from './render/puffs.ts';
import { heightAt } from './world/terrain.ts';

/** Segundos que tarda la estela de humo en tomar todo su cuerpo, desde que aparece. */
const IGNITE = 3.5;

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
  readonly fire = new Puffs(600, true);
  // La estela de 1,5 km sola son ~1800 bollos; si se llena, se borra la punta de arriba.
  readonly smoke = new Puffs(3000, false);
  /** El cielo encendido por la piedra que baja (y por el golpe). */
  readonly skyLight = new THREE.HemisphereLight(0xffa868, 0x5a2a10, 0);
  /** 0..1 cuánto se enciende el cielo ahora, y la luz que trae la piedra
   *  (los pone el vuelo, cada cuadro). */
  skyK = 0;
  flightLight = 0;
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
    this.group.add(this.fire.points, this.smoke.points, this.glow, this.bloom, this.skyLight);
    // Las luces quedan siempre prendidas (a intensidad 0): prenderlas o
    // apagarlas cambia la cuenta de luces y recompila todos los materiales
    // de la escena (era el tirón del golpe).
    this.flashLight.visible = true;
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
    this.flashLight.intensity = Math.max(this.flightLight, 2.5e4 * this.flashK ** 2);
    this.flightLight = 0;
    // El cielo: sube con la piedra, salta con el destello y vuelve despacio.
    const sky = Math.max(this.skyK, this.flashK * 1.6);
    this.skyLight.intensity += (sky * 1.4 - this.skyLight.intensity) * Math.min(1, dt * (sky * 1.4 > this.skyLight.intensity ? 6 : 0.8));
    this.skyK = 0;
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
    this.flashK = this.bloomK = this.white = this.skyK = this.flightLight = 0;
    this.flashLight.intensity = 0;
    this.skyLight.intensity = 0;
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
  fx: SkyFire;
  /** Cuánto tapa la vista el destello (lejos: poco). */
  flashWhite?: number;
  /** Cómo queda apoyada (si no, como venía girando). */
  restQuat?: THREE.Quaternion;
  /** Debajo de esta altura va dentro de las nubes: sin estela, el resplandor apagado. */
  hideBelow?: number;
  seed?: number;
  /** m que sigue de largo después del golpe (arando y rebotando) hasta `to`. */
  skid?: number;
}

/** Cuánto dura lo que sigue de largo después del golpe (s). */
export const SKID_TIME = 1.0;

export class Meteor {
  t = 0;
  readonly pos = new THREE.Vector3();
  readonly vel = new THREE.Vector3();
  readonly quat = new THREE.Quaternion();
  landed = false;
  /** Segundos desde el golpe (-1 antes). */
  since = -1;
  /** Cuánto dura el humo de la piedra (×30 s). */
  cool = 1;
  /** 0..1: lo caliente que sigue la piedra (para el siseo). */
  hot = 0;
  private spin = new THREE.Vector3();
  private prev = new THREE.Vector3();
  private rnd: () => number;
  private emitAcc = 0;
  private hitDir = new THREE.Vector3();
  private holding = true;
  /** Donde toca el suelo (antes de `to`, si sigue de largo). */
  private hit = new THREE.Vector3();
  private fwd = new THREE.Vector3();
  private landQ = new THREE.Quaternion();
  private skidAcc = 0;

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
    this.fwd.set(o.to.x - o.from.x, 0, o.to.z - o.from.z).normalize();
    const sk = o.skid ?? 0;
    this.hit.copy(o.to).addScaledVector(this.fwd, -sk);
    this.hit.y = heightAt(this.hit.x, this.hit.z) + (o.to.y - heightAt(o.to.x, o.to.z));
    this.hitDir.subVectors(this.hit, o.from).normalize();
  }

  /** Dónde estaría a los `t` s de vuelo (para que la cámara mire adelante). */
  at(t: number, out = new THREE.Vector3()): THREE.Vector3 {
    const u = Math.min(1, Math.max(0, t / this.o.flight));
    // Frena un poco al entrar en el aire espeso.
    const s = u * (1.18 - 0.18 * u);
    return out.lerpVectors(this.o.from, this.hit, s);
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
      const hidden = o.hideBelow !== undefined && this.pos.y < o.hideBelow;
      if (!hidden) this.trail(this.prev, this.pos, heat, dt, cam.position.distanceTo(this.pos));
      // El resplandor: de lejos, un punto brillante; de cerca, un halo.
      const d = cam.position.distanceTo(this.pos);
      fx.glow.visible = true;
      fx.glow.position.copy(this.pos);
      fx.glow.scale.setScalar(Math.max(9 * heat / 3, d * 0.075) * (0.9 + 0.2 * this.rnd()) * (hidden ? 2.5 : 1));
      fx.glow.material.opacity = Math.min(1, heat / 2) * (hidden ? 0.3 : 1);
      // La noche se enciende: el cielo y el suelo, cada vez más a medida que baja.
      fx.skyK = Math.max(fx.skyK, THREE.MathUtils.smoothstep(u, 0.15, 1) ** 1.5 * (hidden ? 0.3 : 1));
      const ds = this.pos.distanceTo(o.to);
      fx.flashLight.position.copy(this.pos);
      fx.flightLight = ds * ds * 7 * THREE.MathUtils.smoothstep(u, 0.2, 1) ** 2 * (hidden ? 0 : 1);
      if (this.t >= o.flight) this.land();
    } else {
      this.since += dt;
      this.skidOn(dt);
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
    // Humo cada 1,2 m (más bollos y más tenues: si no, se ven las bolitas);
    // el fuego, cada 2,2 m en promedio.
    const step = 1.2;
    const back = new THREE.Vector3().subVectors(a, b).normalize();
    for (; this.emitAcc >= step; this.emitAcc -= step) {
      const f = 1 - this.emitAcc / Math.max(len, 1e-3);
      const x = THREE.MathUtils.lerp(a.x, b.x, f), y = THREE.MathUtils.lerp(a.y, b.y, f), z = THREE.MathUtils.lerp(a.z, b.z, f);
      const k = heat / 3;
      // Fuego: blanco en la cabeza, naranja y rojo al quedarse atrás.
      if (r() < step / 2.2)
        fx.fire.add({
          x: x + (r() - 0.5) * 0.6, y: y + (r() - 0.5) * 0.6, z: z + (r() - 0.5) * 0.6,
          vx: back.x * 6 + (r() - 0.5) * 3, vy: back.y * 6 + (r() - 0.5) * 3, vz: back.z * 6 + (r() - 0.5) * 3,
          life: 0.35 + r() * 0.5, size0: (2.6 + 2.4 * k) * big, size1: 0.8 * big, alpha: 0.55 + 0.4 * k,
          r: 1, g: 0.55 + 0.35 * r(), b: 0.25, drag: 2,
        });
      // Humo que queda colgado en el cielo: un núcleo oscuro y tibio que se
      // abre en bollos, y una envoltura más clara y ancha que dura más (la
      // estela que se queda y se la lleva el viento). Dura bastante más que
      // el vuelo: si no, al llegar abajo la estela ya se borró arriba y se
      // ve una columna que termina en el aire. Del tamaño que es (no
      // agrandado de lejos, como el fuego): si no, arriba queda gorda y
      // oscura y abajo, fina y transparente.
      // Se va encendiendo al entrar en el aire: los primeros segundos la
      // estela es fina y transparente, y se engrosa hacia abajo (si no,
      // arranca con una punta roma, como cortada).
      const ign = THREE.MathUtils.smoothstep(this.t - (1 - f) * dt, 0, IGNITE);
      const w = 0.35 + 0.65 * ign;
      fx.smoke.add({
        x: x + (r() - 0.5) * 1.2, y: y + (r() - 0.5) * 1.2, z: z + (r() - 0.5) * 1.2,
        vx: back.x * 3 + (r() - 0.5) * 3.5, vy: back.y * 3 + (r() - 0.5) * 3.5, vz: back.z * 3 + (r() - 0.5) * 3.5,
        life: 30 + r() * 15, size0: (1.6 + r() * 1.6) * (0.4 + 0.6 * ign), size1: (9 + r() * 10) * w, alpha: 0.42 * ign ** 1.6,
        r: 0.2, g: 0.18, b: 0.17, heat: 1.1 * k, heatLife: 1.2, drag: 0.9,
      });
      if (r() < 0.45 * ign)
        fx.smoke.add({
          x: x + (r() - 0.5) * 3, y: y + (r() - 0.5) * 3, z: z + (r() - 0.5) * 3,
          vx: (r() - 0.5) * 4, vy: (r() - 0.2) * 2.5, vz: (r() - 0.5) * 4,
          life: 45 + r() * 20, size0: 3 + r() * 2, size1: (18 + r() * 16) * w, alpha: 0.2 * ign,
          r: 0.42, g: 0.4, b: 0.38, heat: 0.35 * k, heatLife: 0.8, drag: 0.35,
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
    this.pos.copy(this.hit);
    this.vel.set(0, 0, 0);
    this.landQ.copy(this.quat);
    if (!o.skid && o.restQuat) this.quat.copy(o.restQuat);
    fx.glow.visible = false;
    fx.flash(this.hit, o.flashWhite ?? 0.85);
    this.hot = 1;
    const at = this.hit;
    const ground = (x: number, z: number) => heightAt(x, z);
    const gy = heightAt(at.x, at.z);
    // La bola de fuego, un instante.
    for (let i = 0; i < 40; i++) {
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
    // (Pocas y grandes: cada una tapa mucho, y muchas encimadas cuestan.)
    const dir = new THREE.Vector3();
    for (let i = 0; i < 150; i++) {
      const th = r() * Math.PI * 2;
      dir.set(Math.cos(th), 0, Math.sin(th));
      // Más hacia adelante (para donde iba).
      const ahead = 1 + 0.8 * Math.max(0, dir.dot(fwd));
      const ring = i < 100;
      const sp = ring ? (7 + r() * 16) * ahead : 1 + r() * 4;
      fx.smoke.add({
        x: at.x + dir.x * r() * 1.5, y: gy + 0.4 + r() * 0.8, z: at.z + dir.z * r() * 1.5,
        vx: dir.x * sp, vy: ring ? 0.6 + r() * 2.5 : 4 + r() * 9, vz: dir.z * sp,
        life: 9 + r() * 9, size0: 2.4 + r() * 1.5, size1: 11 + r() * 8, alpha: ring ? 0.8 : 0.65,
        r: 0.62, g: 0.5, b: 0.38, heat: ring ? 0.7 : 0.9, heatLife: 1.1, drag: ring ? 1.1 : 0.9, grav: -0.01, ground,
      });
    }
    // Cascotes encendidos que vuelan y caen.
    for (let i = 0; i < 30; i++) {
      const th = r() * Math.PI * 2, sp = 5 + r() * 12;
      fx.smoke.add({
        x: at.x, y: gy + 0.6, z: at.z,
        vx: Math.cos(th) * sp, vy: 5 + r() * 11, vz: Math.sin(th) * sp,
        life: 2.5 + r() * 2, size0: 0.22 + r() * 0.25, size1: 0.2, alpha: 1,
        r: 0.12, g: 0.1, b: 0.09, heat: 1.6, heatLife: 1.8 + r(), drag: 0.15, grav: 1, ground,
      });
    }
  }

  /** Después del golpe sigue de largo: un rebote, ara el suelo rodando,
   *  frena y se acomoda como la deja la física. */
  private skidOn(dt: number): void {
    const o = this.o, sk = o.skid ?? 0;
    if (!sk || this.since > SKID_TIME + dt) return;
    const u = Math.min(1, this.since / SKID_TIME);
    // Frena fuerte (mucho al principio, nada al final).
    const e = 1 - (1 - u) ** 2.4;
    this.prev.copy(this.pos);
    this.pos.lerpVectors(this.hit, o.to, e);
    // Un rebote corto al principio.
    const b = Math.min(1, u * 2.2);
    this.pos.y += 0.75 * Math.sin(Math.PI * b) * (b < 1 ? 1 : 0);
    // Rueda hacia adelante y se acomoda.
    const axis = new THREE.Vector3(this.fwd.z, 0, -this.fwd.x);
    const roll = new THREE.Quaternion().setFromAxisAngle(axis, (e * sk) / 0.8).multiply(this.landQ);
    this.quat.copy(roll);
    if (o.restQuat) this.quat.slerp(o.restQuat, THREE.MathUtils.smoothstep(u, 0.35, 1));
    // Tierra que levanta al arar.
    const fx = o.fx, r = this.rnd;
    const sp = this.prev.distanceTo(this.pos) / Math.max(dt, 1e-3);
    this.skidAcc += dt * 40 * (1 - u);
    for (; this.skidAcc >= 1; this.skidAcc -= 1) {
      const gy = heightAt(this.pos.x, this.pos.z);
      const side = (r() - 0.5) * 2;
      fx.smoke.add({
        x: this.pos.x + this.fwd.z * side * 0.6, y: gy + 0.3, z: this.pos.z - this.fwd.x * side * 0.6,
        vx: this.fwd.x * sp * 0.4 + this.fwd.z * side * 3, vy: 1 + r() * 3, vz: this.fwd.z * sp * 0.4 - this.fwd.x * side * 3,
        life: 6 + r() * 5, size0: 1.2, size1: 5 + r() * 4, alpha: 0.6,
        r: 0.6, g: 0.48, b: 0.37, heat: 0.4, heatLife: 0.8, drag: 1.2, ground: heightAt,
      });
    }
    if (u >= 1) {
      this.pos.copy(o.to);
      if (o.restQuat) this.quat.copy(o.restQuat);
    }
  }

  /** Después del golpe: la piedra humea y se apaga de a poco. */
  private afterglow(dt: number): void {
    const o = this.o, fx = o.fx, r = this.rnd;
    const k = Math.max(0, 1 - this.since / (30 * this.cool));
    this.hot = k ** 2.2;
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
