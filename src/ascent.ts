// La subida: la hora según la altura máxima, el último rellano visitado, la
// piedra que vuelve si cae donde no se puede llegar, y el final.
//
// climb → summit (la piedra queda quieta junto al cartel) → sign (HAPPY → HA)
// → credits (la piedra se desequilibra y cae hasta el comienzo, con música y
// créditos; la correa se apaga para siempre; ver finale.ts) → end (fundido a
// negro con el final del tema).

import * as THREE from 'three';
import { SONG_SECONDS } from './credits.ts';
import { Finale, FinalePlanner } from './finale.ts';
import type { LeashState } from './player/leash.ts';
import { type Physics, placeRock } from './physics.ts';
import type { PlayerState } from './player/state.ts';
import { heightAt, terrain } from './world/terrain.ts';
import type { Sign } from './world/sign.ts';

export type AscentPhase = 'climb' | 'summit' | 'sign' | 'credits' | 'end';

/** Segundos del fundido a negro, que termina con el tema. */
const FADE_SECONDS = 4;
/** La hora más temprana de la caída: la llegada al comienzo, de mañana. */
const FINALE_MORNING = 0.12;

export class Ascent {
  phase: AscentPhase = 'climb';
  phaseT = 0;
  maxHeight = 0; // alturaMax: sobre la base
  drift = 0; // la hora avanza apenas mientras se descansa
  lastLanding = -1;
  black = 0;
  private stillT = 0;
  private baseY: number;
  /** La caída final, mientras dura (y quieta en el comienzo, después). */
  finale: Finale | null = null;
  private planner = new FinalePlanner();
  private q = new THREE.Quaternion();
  /** Forzar la hora desde el panel (-1 = automática). */
  forcedTime = -1;

  constructor() {
    const T = terrain();
    this.baseY = heightAt(T.start.x, T.start.z);
  }

  /** ¿El jugador puede empujar? (no después de llegar). */
  get pushLocked(): boolean {
    return this.phase !== 'climb';
  }

  /** ¿Sin ningún control (salvo mirar)? */
  get inputLocked(): boolean {
    return this.phase !== 'climb';
  }

  /** ¿Se está viendo la cinemática del final? */
  get cinematic(): boolean {
    return this.finale !== null;
  }

  timeOfDay(): number {
    if (this.forcedTime >= 0) return this.forcedTime;
    const T = terrain();
    if (T.fixedTime !== null) return T.fixedTime;
    // Cayendo, el día se deshace con la altura de la piedra: llega al
    // comienzo de mañana, con luz para verla quedarse quieta.
    if (this.finale) return Math.max(FINALE_MORNING, this.tauAt(T.progressAt(this.finale.pos.y - 0.8 - this.baseY), 0));
    return this.tauAt(T.progressAt(this.maxHeight), this.drift);
  }

  /** La hora según el avance (0..1), por las claves del terreno. */
  private tauAt(p: number, drift: number): number {
    const T = terrain();
    const keys = T.timeKeys ?? [[0, 0], [1, 1]];
    let tau = keys[keys.length - 1][1];
    for (let i = 1; i < keys.length; i++) {
      if (p <= keys[i][0]) {
        const [p0, t0] = keys[i - 1], [p1, t1] = keys[i];
        tau = t0 + ((t1 - t0) * (p - p0)) / Math.max(1e-6, p1 - p0);
        break;
      }
    }
    return Math.min(1, tau + drift);
  }

  update(dt: number, s: PlayerState, ph: Physics, leash: LeashState, sign: Sign | null): void {
    const T = terrain();
    const r = ph.rock.translation();
    this.phaseT += dt;

    if (this.phase === 'climb') {
      this.maxHeight = Math.max(this.maxHeight, r.y - 0.8 - this.baseY);
      // Descansando: el cielo nunca está quieto del todo.
      if (s.phase === 'contact' && !s.pushing) this.drift = Math.min(0.012, this.drift + dt / 4000);

      // Último rellano visitado
      if (s.rockSpeed < 0.3) {
        T.landings.forEach((l, i) => {
          if ((l.x - r.x) ** 2 + (l.z - r.z) ** 2 < 81 && i > this.lastLanding - 3) this.lastLanding = i;
        });
      }

      // Si la piedra quedó donde no se puede llegar, aparece en el último
      // rellano. Sin explicación: algo la devuelve. Nunca con las manos en
      // ella: si el jugador la toca, la alcanza.
      const holding = s.phase === 'contact' || s.phase === 'engaging';
      this.stillT = s.rockSpeed < 0.15 && !holding ? this.stillT + dt : 0;
      const lost = r.y < -60 || !Number.isFinite(r.y);
      if (lost || (this.stillT > 2.5 && !T.reachable(r.x, r.z))) {
        const l = this.lastLanding >= 0 ? T.landings[this.lastLanding] : null;
        if (l) placeRock(ph, l.x, l.z);
        else placeRock(ph, T.start.x, T.start.z);
        this.stillT = 0;
      }

      // La cima
      const sm = T.summit;
      if (sm && Math.hypot(r.x - sm.x, r.z - sm.z) < sm.r - 5 && s.rockSpeed < 0.6 && s.phase === 'contact') {
        this.go('summit');
      }
      return;
    }

    if (this.phase === 'summit') {
      // La piedra queda quieta junto al cartel (se frena de a poco, también
      // el giro: frenarla de golpe cada cuadro la hacía saltar).
      settle(ph, dt);
      s.pushing = false;
      if (this.phaseT > 2) {
        sign?.ignite();
        this.go('sign');
      }
      return;
    }

    if (this.phase === 'sign') {
      const v = ph.rock.linvel();
      ph.rock.setLinvel({ x: v.x * 0.9, y: v.y, z: v.z * 0.9 }, true);
      // Mientras el cartel chisporrotea, se van calculando caídas posibles.
      const q = ph.rock.rotation();
      this.planner.step(r, this.q.set(q.x, q.y, q.z, q.w));
      if (!sign || sign.done) this.startCredits(ph, leash, s);
      return;
    }

    if (this.phase === 'credits' || this.phase === 'end') {
      // La piedra la mueve la cinemática, no la física.
      const f = this.finale!;
      f.update(dt);
      ph.rock.setTranslation(f.pos, false);
      ph.rock.setRotation(f.quat, false);
      ph.rock.setLinvel(f.vel, false);
      ph.rock.setAngvel({ x: 0, y: 0, z: 0 }, false);
      if (this.phase === 'credits' && f.t > SONG_SECONDS - FADE_SECONDS) this.go('end');
      if (this.phase === 'end') this.black = Math.min(1, this.phaseT / FADE_SECONDS);
    }
  }

  /** La caída final: sin que el jugador haga nada. */
  startCredits(ph: Physics, leash: LeashState, s: PlayerState): void {
    leash.enabled = false;
    s.phase = 'walking';
    s.pushing = false;
    const r = ph.rock.translation(), q = ph.rock.rotation();
    const p0 = { x: r.x, y: r.y, z: r.z };
    this.q.set(q.x, q.y, q.z, q.w);
    this.finale = new Finale(p0, this.q, this.planner.best(p0, this.q));
    this.go('credits');
  }

  private go(p: AscentPhase): void {
    this.phase = p;
    this.phaseT = 0;
  }
}

/** Frena la piedra de a poco (desplazamiento y giro), sin pisar la caída. */
function settle(ph: Physics, dt: number): void {
  const k = Math.exp(-dt * 3);
  const v = ph.rock.linvel();
  ph.rock.setLinvel({ x: v.x * k, y: Math.min(v.y, v.y * k), z: v.z * k }, true);
  const w = ph.rock.angvel();
  ph.rock.setAngvel({ x: w.x * k, y: w.y * k, z: w.z * k }, true);
}
