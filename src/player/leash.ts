// La correa: una restricción invisible que no deja que el jugador se aleje
// de la piedra. No se anuncia: se siente en el cuerpo, se ve en el mundo
// (pierde el color, salvo la piedra) y se oye (el mundo se apaga).
//
// Distancia efectiva = √(horizontal² + (2 × altura por encima de la piedra)²).
// Acercarse nunca se castiga: la intensidad solo crece si la distancia
// efectiva aumenta; si no, baja al doble de velocidad.
//
// Al empezar el jugador está lejos (la piedra cae del cielo a unos metros):
// la correa se arma con holgura desde donde está, y la holgura solo se
// achica. Lo único cómodo es ir hacia la piedra.

import { P } from '../config.ts';
import type { Physics } from '../physics.ts';
import { heightAt } from '../world/terrain.ts';
import type { PlayerState } from './state.ts';

export type WhiteoutPhase = 'none' | 'out' | 'hold' | 'in';

export interface LeashState {
  enabled: boolean; // se apaga para siempre en el final (hito 2)
  distance: number; // efectiva, suavizada
  intensity: number; // 0..1
  atMaxT: number; // segundos al máximo intentando alejarse
  white: number; // 0..1, fundido a blanco
  phase: WhiteoutPhase;
  phaseT: number;
  rockStill: boolean;
  /** m de más sin efectos (se achica al acercarse; 0 = la correa de siempre). */
  slack: number;
}

export function createLeash(): LeashState {
  return { enabled: true, distance: 0, intensity: 0, atMaxT: 0, white: 0, phase: 'none', phaseT: 0, rockStill: true, slack: 0 };
}

/** Prende la correa desde donde está el jugador (lejos de la piedra). */
export function armLeash(l: LeashState, s: PlayerState, ph: Physics): void {
  l.enabled = true;
  l.distance = effectiveDistance(s, ph);
  l.slack = Math.max(0, l.distance - P.leashFree);
}

/** Con holgura, el margen hasta el blanco es corto: alejarse se siente enseguida. */
const SLACK_BAND = 9;

/** Distancia efectiva jugador–piedra. */
export function effectiveDistance(s: PlayerState, ph: Physics): number {
  const r = ph.rock.translation();
  const h = Math.hypot(s.pos.x - r.x, s.pos.z - r.z);
  const above = Math.max(0, s.pos.y - heightAt(r.x, r.z));
  return Math.hypot(h, 2 * above);
}

/**
 * Por cuadro. Devuelve true el cuadro en que hay que devolver al jugador a
 * la piedra (en mitad del blanco).
 */
export function updateLeash(l: LeashState, s: PlayerState, ph: Physics, dt: number): boolean {
  // Fundido a blanco en curso
  if (l.phase !== 'none') {
    l.phaseT += dt;
    if (l.phase === 'out') {
      l.white = Math.min(1, l.phaseT / 1.5);
      if (l.phaseT >= 1.5) {
        l.phase = 'hold';
        l.phaseT = 0;
        return true; // devolverlo ahora, a escondidas
      }
    } else if (l.phase === 'hold') {
      l.white = 1;
      if (l.phaseT >= 1) {
        l.phase = 'in';
        l.phaseT = 0;
      }
    } else {
      l.white = Math.max(0, 1 - l.phaseT / 2);
      l.intensity = Math.max(0, l.intensity - dt / 2);
      if (l.phaseT >= 2) {
        l.phase = 'none';
        l.white = 0;
      }
    }
    return false;
  }

  // Con las manos en la piedra, la distancia es cero. Mientras rueda, la
  // correa no actúa: se mide desde donde la piedra se detenga.
  const inContact = s.phase === 'contact' || s.phase === 'engaging';
  l.rockStill = s.rockSpeed < 0.3 && s.phase !== 'slipping';
  const d = inContact ? 0 : effectiveDistance(s, ph);
  const growing = d > l.distance + 0.002;
  l.distance = d;

  if (!l.enabled || inContact || !l.rockStill) {
    l.intensity = Math.max(0, l.intensity - (2 * dt) / P.leashRise);
    l.atMaxT = 0;
    return false;
  }

  // La holgura solo se achica (acercarse la gasta).
  if (l.slack > 0) l.slack = Math.min(l.slack, Math.max(0, d - P.leashFree));
  const free = P.leashFree + l.slack;
  const limit = l.slack > 0 ? free + SLACK_BAND : P.leashLimit;
  const target = Math.min(1, Math.max(0, (d - free) / (limit - free)));
  if (growing) l.intensity = Math.min(target, l.intensity + dt / P.leashRise);
  else l.intensity = Math.max(0, l.intensity - (2 * dt) / P.leashRise);

  l.atMaxT = l.intensity > 0.98 && growing ? l.atMaxT + dt : Math.max(0, l.atMaxT - dt);
  if (d > limit || l.atMaxT > 4) {
    l.phase = 'out';
    l.phaseT = 0;
    l.atMaxT = 0;
  }
  return false;
}

/** ¿Está el jugador fuera de control (en pleno fundido)? */
export function leashLocked(l: LeashState): boolean {
  return l.phase === 'out' || l.phase === 'hold';
}
