// La cinemática final: otra piedra cae del cielo en el comienzo del camino.
//
// La nuestra queda arriba, con las de todos los que subieron antes
// (relics.ts). Dos tomas, con los créditos y el tema:
//
// 1. La cima, de noche. La cámara deja los ojos del jugador y se para en el
//    borde de la explanada, mirando el mar de nubes hacia el comienzo. Por
//    el cielo, de costado, cruza una piedra encendida, baja, se mete en las
//    nubes y abajo, lejos, las nubes se encienden. El trueno llega tarde.
// 2. El comienzo, al amanecer (la misma hora en que empezó todo). El polvo
//    se asienta en el cráter, la piedra nueva humea y se apaga; la cámara se
//    aleja despacio y sube. Fundido a negro con el final del tema.

import * as THREE from 'three';
import type { ProtoAudio } from './audio/proto.ts';
import { type Heat, Meteor, REST_LIFT, type SkyFire, heatOf } from './meteor.ts';
import { craterSite } from './world/crater.ts';
import { rockVariant } from './world/relics.ts';
import { heightAt, terrain } from './world/terrain.ts';

/** Cuando aparece la piedra en el cielo, cuánto vuela, y cuándo se corta a la base (s). */
const APPEAR = 4;
const FLIGHT = 13;
const CUT = 22;
const CUT_FADE = 0.9;
/** La hora de la segunda toma: el amanecer, como al empezar. */
const DAWN = 0.06;

export interface FinaleStage {
  scene: THREE.Scene;
  fx: SkyFire;
  /** La piedra del jugador (su forma y material son la base de la nueva). */
  rock: THREE.Mesh;
}

let stage: FinaleStage | null = null;

/** main.ts: dónde se arma la cinemática. */
export function setFinaleStage(s: FinaleStage): void {
  stage = s;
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

export class Finale {
  t = 0;
  /** Dónde está la cámara (para el clima y el oído). */
  readonly pos = new THREE.Vector3();
  readonly vel = new THREE.Vector3();
  readonly grounded = true;
  /** 0..1: negro del corte entre tomas. */
  black = 0;
  private meteor: Meteor | null = null;
  private rock: THREE.Mesh | null = null;
  private heat: Heat | null = null;
  private camFrom = new THREE.Vector3();
  private camFromQ = new THREE.Quaternion();
  private camStarted = false;
  private look = new THREE.Vector3();
  private lookWant = new THREE.Vector3();
  private vantage = new THREE.Vector3();
  private baseLook = new THREE.Vector3();
  private site = new THREE.Vector3();
  private entry = new THREE.Vector3();
  private u = new THREE.Vector3(0, 0, 1);
  private boomDone = false;
  private cutDone = false;

  constructor(p0: V3) {
    const T = terrain();
    const c = craterSite();
    this.u.set(c?.ux ?? 0, 0, c?.uz ?? 1);
    this.pos.set(p0.x, p0.y, p0.z);
    const S = T.start;
    this.site.set(S.x, heightAt(S.x, S.z) + REST_LIFT, S.z);
    // El mirador: el borde de la explanada que da al comienzo, un poco alto,
    // lejos del cartel y de las piedras (que no tapen la toma).
    const sm = T.summit ?? { x: 0, z: 0, y: heightAt(0, 0), r: 10 };
    const land = T.landings[T.landings.length - 1];
    const al = Math.hypot(land.x - sm.x, land.z - sm.z) || 1;
    const sign = { x: sm.x - ((land.x - sm.x) / al) * (sm.r - 3), z: sm.z - ((land.z - sm.z) / al) * (sm.r - 3) };
    const relics = T.obstacles.filter((o) => o.kind === 'relic');
    const th0 = Math.atan2(this.u.z, this.u.x);
    let best = { x: sm.x + this.u.x * (sm.r - 2), z: sm.z + this.u.z * (sm.r - 2) }, bestScore = -Infinity;
    for (let a = -1.6; a <= 1.6; a += 0.1) {
      for (const r of [sm.r - 1.5, sm.r - 3.5]) {
        const x = sm.x + Math.cos(th0 + a) * r, z = sm.z + Math.sin(th0 + a) * r;
        const dSign = Math.hypot(x - sign.x, z - sign.z);
        const dRelic = Math.min(99, ...relics.map((o) => Math.hypot(x - o.x, z - o.z) - o.size));
        // Lejos del cartel y de las piedras; entre los que sirven, el más de frente al comienzo.
        const score = Math.min(dSign, 9) + Math.min(dRelic, 3) * 2 - Math.abs(a) * 1.5;
        if (score > bestScore) {
          bestScore = score;
          best = { x, z };
        }
      }
    }
    this.vantage.set(best.x, heightAt(best.x, best.z) + 3.2, best.z);
    // Mira hacia el comienzo, corrido a la izquierda (por donde viene) y algo arriba.
    const ahead = this.u.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), 0.45);
    this.baseLook.copy(this.vantage).addScaledVector(ahead, 100).add(new THREE.Vector3(0, -8, 0));
    // Entra por la izquierda, alto, y cruza el cielo hacia el comienzo.
    const left = this.u.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), 1.35);
    this.entry.copy(this.vantage).addScaledVector(left, 620).add(new THREE.Vector3(0, 560, 0));
    this.raiseEntry();
    if (stage) {
      const mat = (stage.rock.material as THREE.MeshStandardMaterial).clone();
      this.heat = heatOf(mat);
      this.rock = new THREE.Mesh(rockVariant(stage.rock.geometry, 4242, 0.8), mat);
      this.rock.castShadow = this.rock.receiveShadow = true;
      this.rock.position.set(0, -1000, 0);
      stage.scene.add(this.rock);
      stage.fx.clear();
    }
  }

  /** Que la recta del cielo al comienzo no atraviese la montaña. */
  private raiseEntry(): void {
    for (let tries = 0; tries < 40; tries++) {
      let clear = true;
      for (let i = 1; i < 100 && clear; i++) {
        const f = i / 100;
        const x = THREE.MathUtils.lerp(this.site.x, this.entry.x, f), z = THREE.MathUtils.lerp(this.site.z, this.entry.z, f);
        if (THREE.MathUtils.lerp(this.site.y, this.entry.y, f) < heightAt(x, z) + Math.min(40, f * 300)) clear = false;
      }
      if (clear) return;
      this.entry.y += 40;
    }
  }

  /** La hora del cielo, o null (la de la subida: de noche). */
  get timeOfDay(): number | null {
    return this.cutDone ? DAWN : null;
  }

  /** Se saca la piedra nueva y el humo (reinicio). */
  dispose(): void {
    if (this.rock) {
      this.rock.removeFromParent();
      this.rock.geometry.dispose();
      (this.rock.material as THREE.Material).dispose();
      this.rock = null;
    }
    stage?.fx.clear();
  }

  takeHits(): FinaleHit[] {
    return [];
  }

  update(dt: number): void {
    this.t += dt;
    if (!stage || !this.rock) return;
    if (!this.meteor && this.t >= APPEAR) {
      this.meteor = new Meteor({
        from: this.entry,
        to: this.site,
        flight: FLIGHT,
        rock: this.rock,
        heat: this.heat,
        fx: stage.fx,
        flashWhite: 0,
        seed: 99,
        // Visto desde arriba, se mete en las nubes.
        hideBelow: terrain().clouds ? terrain().clouds!.top - 10 : undefined,
      });
    }
    if (this.meteor) this.meteor.update(dt, { position: this.pos } as THREE.Camera);
    if (this.meteor?.landed && this.meteor.since <= dt) stage.fx.bloomAt(this.site.clone().add(new THREE.Vector3(0, 25, 0)), 340);
    // El corte: negro un momento, y la base.
    const k = this.t - CUT;
    this.black = k < -CUT_FADE ? 0 : k < 0 ? 1 + k / CUT_FADE : Math.max(0, 1 - k / 1.6);
    if (!this.cutDone && k >= 0) this.cutDone = true;
  }

  /** El sonido de la piedra (rugido, trueno, siseo), oído desde la cámara. */
  sound(audio: ProtoAudio | null, cam: THREE.Camera): void {
    const m = this.meteor;
    if (!audio || !m) return;
    if (!m.landed) {
      const d = cam.position.distanceTo(m.pos);
      const k = Math.min(1, m.t / 2.5);
      audio.skyFire(k * Math.min(1, Math.max(0.1, 1 - d / 1000)), Math.max(0, 1 - d / 450));
      return;
    }
    if (!this.boomDone) {
      this.boomDone = true;
      audio.skyImpact(cam.position.distanceTo(this.site));
    }
    // Cerca de la piedra caliente (la segunda toma), se la oye sisear.
    const near = Math.max(0, 1 - cam.position.distanceTo(this.site) / 40);
    audio.skyFire(0, 0, Math.max(0, 1 - m.since / 6) * 0.6, near * Math.min(1, this.heat?.veins.value ?? 0));
  }

  camera(cam: THREE.PerspectiveCamera, dt: number): void {
    if (!this.camStarted) {
      this.camStarted = true;
      this.camFrom.copy(cam.position);
      this.camFromQ.copy(cam.quaternion);
      this.look.copy(this.baseLook);
    }
    const t = this.t;
    if (!this.cutDone) {
      // 1. La cima: del jugador al mirador, y seguir a la piedra.
      const m = this.meteor;
      if (!m) this.lookWant.copy(this.baseLook);
      else if (!m.landed) {
        const ahead = m.at(m.t + 0.4);
        // Al principio mira la piedra; al bajar, el lugar donde va a caer entra en cuadro.
        const u = m.t / FLIGHT;
        this.lookWant.lerpVectors(ahead, this.baseLook, THREE.MathUtils.smoothstep(u, 0.35, 1) * 0.55);
      } else this.lookWant.copy(this.site).add(new THREE.Vector3(0, 60, 0));
      this.look.lerp(this.lookWant, 1 - Math.exp(-dt * 1.8));
      const blend = THREE.MathUtils.smootherstep(t, 0.4, 4.5);
      const want = new THREE.Matrix4().lookAt(this.vantage, this.look, new THREE.Vector3(0, 1, 0));
      const q = new THREE.Quaternion().setFromRotationMatrix(want);
      cam.position.lerpVectors(this.camFrom, this.vantage, blend);
      cam.quaternion.slerpQuaternions(this.camFromQ, q, blend);
    } else {
      // 2. La base: cerca del cráter, y alejándose y subiendo despacio.
      const k = THREE.MathUtils.smoothstep(t, CUT, CUT + 30);
      const side = new THREE.Vector3(-this.u.z, 0, this.u.x);
      const p = this.site.clone()
        .addScaledVector(this.u, THREE.MathUtils.lerp(7, 30, k))
        .addScaledVector(side, THREE.MathUtils.lerp(4, 13, k));
      p.y = heightAt(p.x, p.z) + THREE.MathUtils.lerp(1.1, 9, k);
      cam.position.copy(p);
      // De la piedra a la piedra con la montaña detrás.
      const look = this.site.clone().add(new THREE.Vector3(0, THREE.MathUtils.lerp(0.2, 6, k * k), 0));
      cam.lookAt(look);
    }
    cam.updateMatrixWorld();
    this.pos.copy(cam.position);
  }
}
