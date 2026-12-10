// La presentación: la piedra cae del cielo en el comienzo del camino, con
// el jugador ya en el juego.
//
// Se empieza a unos metros del lugar, de noche, sin piedra, y se puede
// caminar. Al rato la noche se enciende: aparece un punto en el cielo sobre
// la montaña, crece, ruge y cae con su estela. Destello, el polvo sale
// rasante, aparece el cráter y la piedra queda humeando. Recién ahí se prende
// la correa (con holgura desde donde esté el jugador): lo único cómodo es ir
// hacia la piedra.
//
// No toca la cámara: es la del jugador. Lo que cambia en el mundo lo hace
// main.ts con los ganchos.

import * as THREE from 'three';
import type { ProtoAudio } from './audio/proto.ts';
import { Meteor, SKID_TIME, type SkyFire, entryPoint } from './meteor.ts';

/** Cuándo aparece en el cielo (desde que se empieza a jugar) y cuánto vuela (s). */
const APPEAR = 14;
const FLIGHT = 12;
/** Después del golpe: cuándo aparece el cráter, cuándo la piedra pasa a la física (después de
 *  seguir de largo unos metros), y cuándo se termina. */
const CRATER_AT = 0.2;
const ROCK_AT = SKID_TIME + 0.1;
const DONE_AT = 12;

export interface ArrivalHooks {
  /** El golpe: cerca, sacudón (y apartar al jugador si estaba justo ahí). */
  onImpact(): void;
  /** Bajo el polvo: prender el cráter (el suelo que se ve). */
  onCrater(): void;
  /** La piedra pasa a la física, apoyada en el cráter; desde ahí, alejarse apaga el mundo (leash.ts). */
  onRock(): void;
}

export class Arrival {
  t = 0;
  readonly meteor: Meteor;
  private impactT = APPEAR + FLIGHT;
  private veil: HTMLDivElement;
  private impactDone = false;
  private craterDone = false;
  private rockDone = false;
  private boomDone = false;
  private site: THREE.Vector3;

  constructor(
    root: HTMLElement,
    fx: SkyFire,
    rock: THREE.Object3D,
    /** Dónde queda la piedra (centro), ya calculado por la física. */
    rest: THREE.Vector3,
    restQuat: THREE.Quaternion,
    /** Hacia dónde va (horizontal): viene del lado opuesto, de la montaña. */
    u: THREE.Vector3,
    private hooks: ArrivalHooks,
  ) {
    this.site = rest.clone();
    // Desde muy alto (~1,3 km) y empinada: entra por arriba de la imagen.
    const entry = entryPoint(rest, u.clone().negate(), 900, 1.4);
    this.meteor = new Meteor({ from: entry, to: rest, flight: FLIGHT, rock, fx, flashWhite: 0.35, restQuat, seed: 7, skid: 3.4 });
    // Cerca, el polvo tapa la vista un rato.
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

  /** ¿Ya está la piedra en el suelo, en la física? (se puede empujar). */
  get rockReady(): boolean {
    return this.rockDone;
  }

  get done(): boolean {
    return this.since > DONE_AT;
  }

  /** Segundos desde el golpe (negativo antes). */
  get since(): number {
    return this.t - this.impactT;
  }

  /** Dónde cae. */
  get at(): THREE.Vector3 {
    return this.site;
  }

  update(dt: number, cam: THREE.PerspectiveCamera, audio: ProtoAudio | null): void {
    this.t += dt;
    const m = this.meteor;
    const since = this.since;
    if (this.t >= APPEAR) m.update(dt, cam);
    else {
      // Todavía no: la piedra no está.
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
        const near = Math.max(0, 1 - cam.position.distanceTo(this.site) / 30);
        audio.skyFire(0, 0, Math.max(0, 1 - since / 4), near * m.hot);
      }
    }

    // Un gancho por cuadro: que el trabajo del golpe no caiga todo junto.
    if (!this.impactDone && m.landed) {
      this.impactDone = true;
      this.hooks.onImpact();
    } else if (!this.craterDone && since >= CRATER_AT) {
      this.craterDone = true;
      this.hooks.onCrater();
    } else if (this.craterDone && !this.rockDone && since >= ROCK_AT) {
      // (Hasta acá la mueve el meteoro: golpe, rebote, y frena arando.)
      this.rockDone = true;
      m.release();
      this.hooks.onRock();
    }

    // El polvo tapa la vista solo si se está cerca.
    const near = THREE.MathUtils.clamp(1.25 - cam.position.distanceTo(this.site) / 28, 0, 0.92);
    const veil = since < 0.5 ? 0 : since < 1.6 ? THREE.MathUtils.smootherstep(since, 0.5, 1.6) : 1 - THREE.MathUtils.smootherstep(since, 2.5, 8);
    this.veil.style.opacity = String(veil * near);
  }

  dispose(): void {
    this.veil.remove();
  }
}
