// Los golpes al caer rodando (la caída está en player/walk.ts): la cabeza
// que sale despedida hacia donde pega y vuelve, la mirada que pierde el foco
// y se cierra un momento, y la tierra o la nieve que salta.

import * as THREE from 'three';
import { P } from '../config.ts';
import { type PlayerState, type SimEvent, clamp, smoothstep } from '../player/state.ts';
import { weather } from '../world/weather.ts';
import { groundSlope, heightAt, terrain } from '../world/terrain.ts';
import { Puffs } from './puffs.ts';

type Hit = Extract<SimEvent, { type: 'hit' }>;

/** El cuello: un resorte que se pasa y vuelve (rad/s, amortiguación). */
const NECK = 21;
const NECK_DAMP = 0.38;
/** m: la vista no baja de esto sobre el suelo. */
const FLOOR = 0.15;

const _q = new THREE.Quaternion();
const _axis = new THREE.Vector3();

export class TumbleFx {
  readonly group = new THREE.Group();
  /** 0..1: la mirada sin foco, y la vista que se cierra (post.ts). */
  blur = 0;
  daze = 0;
  private blurWant = 0;
  private dazeWant = 0;
  private pos = new THREE.Vector3();
  private vel = new THREE.Vector3();
  private rot = new THREE.Vector3(); // eje × ángulo, en el mundo
  private rotVel = new THREE.Vector3();
  private dust = new Puffs(90, false, [0.3, 1.6]);
  private clods = new Puffs(260, false, [0.25, 0.7]);
  private rgb: [number, number, number] = [0, 0, 0];

  constructor() {
    this.group.name = 'caida';
    this.group.add(this.dust.points, this.clods.points);
  }

  /** Un golpe: `e.x`, `e.z`, hacia dónde iba el cuerpo (largo 1). */
  hit(e: Hit, s: PlayerState): void {
    const k = clamp(e.strength, 0, 1) * P.fallViolence;
    const dx = e.x ?? 0, dz = e.z ?? 0;
    // El cuerpo frena y la cabeza sigue: hacia adelante y abajo.
    this.vel.x += dx * 1.9 * k;
    this.vel.z += dz * 1.9 * k;
    this.vel.y -= 2.4 * k;
    // Y cabecea hacia ese lado (el eje, de costado), nunca igual.
    const side = (Math.random() - 0.5) * 5 * k;
    this.rotVel.x += dz * 8.5 * k + dx * side;
    this.rotVel.y += (Math.random() - 0.5) * 4 * k;
    this.rotVel.z += -dx * 8.5 * k + dz * side;
    this.blurWant = Math.max(this.blurWant, smoothstep(0.2, 0.9, k));
    this.dazeWant = Math.max(this.dazeWant, 0.6 * smoothstep(0.6, 1, k));
    this.spray(s, dx, dz, k);
  }

  /** Un talón que patina cuesta abajo: un poco de polvo y piedritas, delante del pie. */
  skid(s: PlayerState, k: number): void {
    this.spray(s, -Math.sin(s.bodyYaw), -Math.cos(s.bodyYaw), 0.16 * k);
  }

  /** Tierra y cascotes (o nieve) que saltan del golpe. */
  private spray(s: PlayerState, dx: number, dz: number, k: number): void {
    const { x, z } = s.pos;
    const deg = groundSlope(x, z, 0.6).deg;
    const snow = clamp(terrain().snowAt?.(x, z, deg) ?? 0, 0, 1);
    const dry = 1 - 0.85 * weather().wet * (1 - snow);
    terrain().colorAt(x, z, deg, this.rgb);
    const top = Math.max(0.05, ...this.rgb);
    const tint = (i: number, dark: number) => (0.45 + (0.5 * this.rgb[i]) / top) * dark * (1 - snow) + (i === 2 ? 1 : 0.95) * snow;
    const y = s.pos.y;
    const dust = Math.round((3 + 8 * k) * dry);
    for (let i = 0; i < dust; i++) {
      const a = Math.random() * Math.PI * 2, v = 0.4 + 1.8 * k * Math.random();
      this.dust.add({
        x: x + dx * 0.5 + Math.cos(a) * 0.4, y: y + 0.1, z: z + dz * 0.5 + Math.sin(a) * 0.4,
        vx: Math.cos(a) * v + dx * 1.6 * k, vy: 0.3 + 1.3 * k * Math.random(), vz: Math.sin(a) * v + dz * 1.6 * k,
        life: 0.9 + 1.3 * Math.random(), size0: 0.7 + 0.4 * k, size1: 1.8 + 1.8 * k, alpha: 0.1 + 0.16 * k, drag: 2.2, grav: 0.02, swirl: 0.9,
        // Del claro del aire: más oscuro, contra el cielo eran bolitas.
        r: tint(0, 1.3), g: tint(1, 1.3), b: tint(2, 1.3),
      });
    }
    const clods = Math.round(10 + 45 * k);
    for (let i = 0; i < clods; i++) {
      const a = Math.random() * Math.PI * 2, v = (0.5 + 2.4 * Math.random()) * (0.4 + k);
      const size = 0.005 + 0.014 * Math.random() ** 3;
      this.clods.add({
        x: x + dx * 0.3 + Math.cos(a) * 0.25, y: y + 0.06, z: z + dz * 0.3 + Math.sin(a) * 0.25,
        vx: Math.cos(a) * v + dx * 2.5 * k, vy: 0.8 + 3 * k * Math.random(), vz: Math.sin(a) * v + dz * 2.5 * k,
        life: 0.7 + 0.8 * Math.random(), size0: size, alpha: 1, drag: 0.3, grav: 1, ground: heightAt,
        r: tint(0, 0.6), g: tint(1, 0.6), b: tint(2, 0.6),
      });
    }
  }

  /** Por cuadro, con la cámara ya puesta por el cuerpo (body.ts). */
  update(s: PlayerState, dt: number, cam: THREE.PerspectiveCamera, viewHeight: number, light: THREE.Color): void {
    // En pasos cortos: el resorte es rápido para un cuadro largo.
    const n = Math.ceil(dt / 0.01);
    for (let i = 0; i < n; i++) {
      const h = dt / n;
      for (const [p, v] of [[this.pos, this.vel], [this.rot, this.rotVel]] as const) {
        v.addScaledVector(p, -NECK * NECK * h).multiplyScalar(Math.exp(-2 * NECK_DAMP * NECK * h));
        p.addScaledVector(v, h);
      }
    }
    this.pos.clampLength(0, 0.3);
    this.rot.clampLength(0, 0.6);
    const ang = this.rot.length();
    if (ang > 1e-4 || this.pos.lengthSq() > 1e-8) {
      cam.position.add(this.pos);
      cam.position.y = Math.max(cam.position.y, heightAt(cam.position.x, cam.position.z) + FLOOR);
      if (ang > 1e-4) cam.quaternion.premultiply(_q.setFromAxisAngle(_axis.copy(this.rot).divideScalar(ang), ang));
    }
    // Entra con el golpe y se va despacio: golpes seguidos no parpadean.
    const rise = 1 - Math.exp(-dt * 16);
    const down = s.tumble > 0 ? 0.6 : 0.9;
    this.blurWant *= Math.exp(-dt * down * 1.6);
    this.dazeWant *= Math.exp(-dt * down);
    this.blur += (this.blurWant - this.blur) * rise;
    this.daze += (this.dazeWant - this.daze) * rise;
    if (this.blurWant < 0.005) this.blurWant = this.blur = 0;
    if (this.dazeWant < 0.005) this.dazeWant = this.daze = 0;

    const w = weather();
    const wind = { x: w.windX * w.wind * 2, z: w.windZ * w.wind * 2 };
    for (const p of [this.dust, this.clods]) {
      p.setLight(light);
      p.update(dt, cam, viewHeight, p === this.dust ? wind : { x: 0, z: 0 });
    }
  }

  clear(): void {
    for (const v of [this.pos, this.vel, this.rot, this.rotVel]) v.set(0, 0, 0);
    this.blur = this.daze = this.blurWant = this.dazeWant = 0;
    this.dust.clear();
    this.clods.clear();
  }
}
