// La presentación: la piedra cae del cielo en el comienzo del camino.
//
// Una sola toma desde el llano, a unos 37 m, mirando la montaña al
// amanecer: aparece un punto en el cielo, crece, ruge y cae. Destello, el
// polvo sale rasante y tapa la vista. Bajo el polvo aparece el cráter y la
// cámara pasa a los ojos del jugador, que está con las manos en la piedra;
// el polvo se asienta y la piedra humea.

import * as THREE from 'three';
import type { ProtoAudio } from './audio/proto.ts';
import { type Heat, Meteor, type SkyFire, entryPoint } from './meteor.ts';
import { craterSite } from './world/crater.ts';
import { heightAt } from './world/terrain.ts';

/** Cuándo aparece en el cielo y cuánto vuela (s). */
const APPEAR = 1.6;
const FLIGHT = 8.5;
/** Después del golpe: cuándo aparece el cráter, cuándo el polvo tapa todo, y cuánto tarda en asentarse. */
const CRATER_AT = 0.25;
const COVER_AT = 2.1;
const SETTLE = 5.5;

export interface ArrivalHooks {
  /** En el polvo: prender el cráter y apoyar la piedra (física) en él. */
  onCrater(): void;
  /** El polvo tapa todo: la cámara vuelve al jugador. */
  onCover(): void;
}

export class Arrival {
  t = 0;
  readonly meteor: Meteor;
  private impactT = APPEAR + FLIGHT;
  private camPos = new THREE.Vector3();
  private look = new THREE.Vector3();
  private lookWant = new THREE.Vector3();
  private shake = 0;
  private veil: HTMLDivElement;
  private craterDone = false;
  private coverDone = false;
  private boomDone = false;
  private site: THREE.Vector3;
  private entry: THREE.Vector3;
  private q = new THREE.Quaternion();

  constructor(
    root: HTMLElement,
    fx: SkyFire,
    rock: THREE.Object3D,
    heat: Heat | null,
    /** Dónde queda la piedra (centro), ya calculado por la física. */
    rest: THREE.Vector3,
    restQuat: THREE.Quaternion,
    private hooks: ArrivalHooks,
  ) {
    const c = craterSite();
    const u = c ? new THREE.Vector3(c.ux, 0, c.uz) : new THREE.Vector3(0, 0, 1);
    this.site = rest.clone();
    // Viene del lado de la montaña, bajando.
    this.entry = entryPoint(rest, u.clone().negate(), 640, 0.95);
    this.meteor = new Meteor({ from: this.entry, to: rest, flight: FLIGHT, rock, heat, fx, flashWhite: 0.9, restQuat, seed: 7 });
    // Desde el llano, un poco de costado: la montaña detrás de la caída.
    const side = new THREE.Vector3(-u.z, 0, u.x);
    this.camPos.copy(rest).addScaledVector(u, 33).addScaledVector(side, -16);
    this.camPos.y = heightAt(this.camPos.x, this.camPos.z) + 1.65;
    this.look.copy(this.entry);
    // El polvo que tapa la vista.
    this.veil = document.createElement('div');
    Object.assign(this.veil.style, {
      position: 'absolute',
      inset: '0',
      pointerEvents: 'none',
      zIndex: '5',
      opacity: '0',
      background: 'radial-gradient(ellipse at 50% 60%, rgb(104,82,66) 0%, rgb(74,58,48) 70%, rgb(52,40,34) 100%)',
    });
    root.appendChild(this.veil);
  }

  /** ¿La cámara es de la toma? (hasta que el polvo tapa todo). */
  get holdsCamera(): boolean {
    return !this.coverDone;
  }

  /** ¿Terminó todo (polvo asentado)? El humo de la piedra sigue en el meteoro. */
  get done(): boolean {
    return this.t > this.impactT + COVER_AT + SETTLE;
  }

  /** Segundos desde el golpe (negativo antes). */
  get since(): number {
    return this.t - this.impactT;
  }

  update(dt: number, cam: THREE.PerspectiveCamera, audio: ProtoAudio | null): void {
    this.t += dt;
    const m = this.meteor;
    const since = this.since;
    if (this.t >= APPEAR) m.update(dt, cam);
    else {
      // Todavía no: la piedra (de la física) no se ve.
      m.o.rock.position.set(0, -1000, 0);
      m.o.rock.updateMatrixWorld();
    }

    // Sonido: crece al acercarse; el golpe llega con el retraso del aire.
    if (audio) {
      if (!m.landed && this.t >= APPEAR) {
        const d = cam.position.distanceTo(m.pos);
        const k = Math.min(1, (this.t - APPEAR) / 2);
        audio.skyFire(k * Math.min(1, Math.max(0.08, 1 - d / 900)) ** 1.2, Math.max(0, 1 - d / 500));
      } else if (m.landed) {
        if (!this.boomDone) {
          this.boomDone = true;
          audio.skyImpact(cam.position.distanceTo(this.site));
        }
        audio.skyFire(0, 0, Math.max(0, 1 - since / 4), Math.min(1, m.o.heat ? m.o.heat.veins.value : 0));
      }
    }
    if (since >= 0 && this.shake === 0 && !this.craterDone) this.shake = 1;

    // El cráter aparece bajo el polvo; el polvo tapa todo y la cámara vuelve al jugador.
    if (!this.craterDone && since >= CRATER_AT) {
      this.craterDone = true;
      this.hooks.onCrater();
    }
    if (!this.coverDone && since >= COVER_AT) {
      this.coverDone = true;
      m.release();
      this.hooks.onCover();
    }
    const veil = since < 0.8 ? 0 : since < COVER_AT ? THREE.MathUtils.smootherstep(since, 0.8, COVER_AT) : 1 - THREE.MathUtils.smootherstep(since, COVER_AT + 0.3, COVER_AT + SETTLE);
    this.veil.style.opacity = String(veil);

    if (this.coverDone) return;
    // La toma: mira el cielo sobre la montaña; cuando aparece, la sigue, y
    // al acercarse se queda con el lugar del golpe en cuadro.
    const u = Math.min(1, Math.max(0, (this.t - APPEAR) / FLIGHT));
    const ahead = m.at(m.t + 0.25);
    const ground = this.site.clone().add(new THREE.Vector3(0, 1.5, 0));
    if (this.t < APPEAR) this.lookWant.copy(this.entry);
    else if (!m.landed) this.lookWant.lerpVectors(ahead, ground, THREE.MathUtils.smoothstep(u, 0.55, 1) * 0.6);
    else this.lookWant.copy(ground);
    this.look.lerp(this.lookWant, 1 - Math.exp(-dt * (m.landed ? 3 : 2.2)));
    // Se acerca apenas, como quien da un paso.
    cam.position.copy(this.camPos).addScaledVector(new THREE.Vector3().subVectors(this.site, this.camPos).setY(0).normalize(), 2.5 * THREE.MathUtils.smoothstep(this.t, 0, this.impactT));
    cam.lookAt(this.look);
    if (this.shake > 0) {
      const s = this.shake ** 2 * 0.05;
      this.q.setFromEuler(new THREE.Euler((Math.random() - 0.5) * s, (Math.random() - 0.5) * s, (Math.random() - 0.5) * s * 0.5));
      cam.quaternion.multiply(this.q);
      this.shake = Math.max(0, this.shake - dt / 1.6);
    }
    cam.updateMatrixWorld();
  }

  dispose(): void {
    this.veil.remove();
  }
}
