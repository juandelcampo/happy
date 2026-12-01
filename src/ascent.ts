// La subida: la hora según la altura máxima, el último rellano visitado, la
// piedra que vuelve si cae donde no se puede llegar, y el final.
//
// climb → summit (la piedra queda quieta junto al cartel) → sign (HAPPY → HA)
// → finalRoll (la piedra cae sola; la correa se apaga para siempre)
// → silence (unos 10 s) → end (fundido a negro).

import type { LeashState } from './player/leash.ts';
import { type Physics, placeRock, useBareTerrain } from './physics.ts';
import type { PlayerState } from './player/state.ts';
import { heightAt, terrain } from './world/terrain.ts';
import type { Sign } from './world/sign.ts';

export type AscentPhase = 'climb' | 'summit' | 'sign' | 'finalRoll' | 'silence' | 'end';

export class Ascent {
  phase: AscentPhase = 'climb';
  phaseT = 0;
  maxHeight = 0; // alturaMax: sobre la base
  drift = 0; // la hora avanza apenas mientras se descansa
  lastLanding = -1;
  black = 0;
  private stillT = 0;
  private baseY: number;
  private rollDir = { x: 1, z: 0 };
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
    return this.phase === 'summit' || this.phase === 'sign' || this.phase === 'end';
  }

  timeOfDay(): number {
    if (this.forcedTime >= 0) return this.forcedTime;
    const T = terrain();
    if (T.fixedTime !== null) return T.fixedTime;
    const p = T.progressAt(this.maxHeight);
    const keys = T.timeKeys ?? [[0, 0], [1, 1]];
    let tau = keys[keys.length - 1][1];
    for (let i = 1; i < keys.length; i++) {
      if (p <= keys[i][0]) {
        const [p0, t0] = keys[i - 1], [p1, t1] = keys[i];
        tau = t0 + ((t1 - t0) * (p - p0)) / Math.max(1e-6, p1 - p0);
        break;
      }
    }
    return Math.min(1, tau + this.drift);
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
        // Hacia dónde caerá: perpendicular a la llegada, para seguirla con la mirada.
        const ax = r.x - sm.x, az = r.z - sm.z, al = Math.hypot(ax, az) || 1;
        this.rollDir = { x: -az / al, z: ax / al };
      }
      return;
    }

    if (this.phase === 'summit') {
      // La piedra queda quieta junto al cartel.
      const v = ph.rock.linvel();
      ph.rock.setLinvel({ x: v.x * 0.9, y: v.y, z: v.z * 0.9 }, true);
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
      if (!sign || sign.done) {
        // La caída final: sin que el jugador haga nada.
        this.go('finalRoll');
        leash.enabled = false;
        s.phase = 'walking';
        s.pushing = false;
        useBareTerrain(ph, true);
        const m = ph.rock.mass();
        ph.rock.applyImpulse({ x: this.rollDir.x * m * 1.6, y: m * 0.6, z: this.rollDir.z * m * 1.6 }, true);
        ph.rock.applyTorqueImpulse({ x: this.rollDir.z * m * 1.2, y: 0, z: -this.rollDir.x * m * 1.2 }, true);
      }
      return;
    }

    if (this.phase === 'finalRoll') {
      // Que no se frene en la ladera: siempre un poco hacia abajo, hasta perderse.
      const sm = T.summit!;
      const d = Math.hypot(r.x - sm.x, r.z - sm.z);
      const v = ph.rock.linvel();
      if (Math.hypot(v.x, v.z) < 3) {
        const m = ph.rock.mass();
        const ox = (r.x - sm.x) / (d || 1), oz = (r.z - sm.z) / (d || 1);
        ph.rock.applyImpulse({ x: ox * m * 0.08, y: 0, z: oz * m * 0.08 }, true);
      }
      if (d > 260 || this.phaseT > 40) this.go('silence');
      return;
    }

    if (this.phase === 'silence') {
      if (this.phaseT > 10) this.go('end');
      return;
    }

    if (this.phase === 'end') {
      this.black = Math.min(1, this.phaseT / 4);
    }
  }

  private go(p: AscentPhase): void {
    this.phase = p;
    this.phaseT = 0;
  }
}
