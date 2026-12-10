// Lejos de la piedra (Juan, 2026-12-10): se puede ir a donde quiera, sin freno
// ni límite, pero sin ella el mundo se apaga de a poco (luz, color, viento)
// hasta quedar todo negro, y solo se la ve a ella, latiendo (render/post.ts) y
// respirando: lo llama (audio/stoneBreath.ts). Así no se sube sin ella: no está
// prohibido, es a ciegas. Al volver, vuelve todo. No se anuncia ni se explica.
//
// (Antes era una correa: frenaba desde los 30 m y a los 45 fundía a blanco y lo
// devolvía a la piedra.)
//
// Cuando terminó de apagarse (`lost`), la montaña tampoco está: se camina por
// la nada (void.ts) hasta llegar a la piedra, y recién ahí vuelve todo. Abajo
// de ella la altura cuenta más: el que se cae a un barranco llega antes a lo
// negro, que es por donde puede volver.
//
// Si la que se va es ella (se escapó y rodó), no es él el que se aleja: la
// bajada a buscarla es con el mundo prendido (Juan). Lo que ella se fue no
// cuenta, hasta que la alcance.
//
// Al empezar el jugador está lejos (la piedra cae del cielo): se arma con
// holgura desde donde está, y la holgura solo se achica al acercarse.
//
// Para el que se pierde de verdad, en la pausa hay «volver a la piedra»: un
// fundido a negro y aparece con ella.

import { P } from '../config.ts';
import type { Physics } from '../physics.ts';
import { type PlayerState, smoothstep } from './state.ts';
import type { Spot } from './void.ts';

export type ReturnPhase = 'none' | 'out' | 'hold' | 'in';

export interface LeashState {
  enabled: boolean; // se apaga para siempre en el final (hito 2)
  distance: number; // m a la piedra (0 con las manos en ella)
  intensity: number; // 0..1: cuánto se apagó el mundo
  black: number; // 0..1, fundido a negro (volviendo a la piedra)
  phase: ReturnPhase;
  phaseT: number;
  /** m de más sin efectos (se achica al acercarse; 0 = lo de siempre). */
  slack: number;
  /** m que se fue ella sola, rodando: tampoco cuentan, hasta alcanzarla. (Aparte de `slack`, la del comienzo.) */
  ran: number;
  /** Dónde estaba la piedra el cuadro anterior. */
  rock: { x: number; y: number; z: number } | null;
  /**
   * 0..1: cuánto late con el mundo prendido. Sube apenas uno se separa unos
   * metros (o desde que cae del cielo) y, aunque vuelva, no baja hasta que la
   * toca (Juan).
   */
  lit: number;
  /** La tocó: se está apagando. */
  calmed: boolean;
  /** En lo negro: no hay montaña (void.ts), hasta llegar a la piedra. */
  lost: boolean;
  /** Dónde va a aparecer el jugador al llegar (void.ts). */
  spot: Spot | null;
}

/** m del centro de la piedra al suelo. */
export const STONE_BASE = 0.8;
/** Desde cuántos metros empieza a latir, y a cuántos late del todo. */
const LIT = [4, 12];
/** A cuántos metros ya la alcanzó (se termina la holgura). */
const REACHED = 12;
/** Cuánto cuenta cada metro que se está por debajo de ella. */
const BELOW = 3;

/** s del fundido: ida, negro y vuelta. */
const FADE = { out: 0.8, hold: 0.5, in: 1.5 };

export function createLeash(): LeashState {
  return { enabled: true, distance: 0, intensity: 0, black: 0, phase: 'none', phaseT: 0, slack: 0, ran: 0, rock: null, lit: 0, calmed: false, lost: false, spot: null };
}

/** La prende desde donde está el jugador (lejos de la piedra). */
export function armLeash(l: LeashState, s: PlayerState, ph: Physics): void {
  l.enabled = true;
  l.distance = rockDistance(s, ph);
  l.slack = Math.max(0, l.distance - P.leashFree);
}

/** Distancia jugador–piedra, con la altura (por debajo de ella, cuenta más). */
export function rockDistance(s: PlayerState, ph: Physics): number {
  return distanceTo(s, ph.rock.translation());
}

function distanceTo(s: PlayerState, r: { x: number; y: number; z: number }): number {
  const dy = s.pos.y - (r.y - STONE_BASE);
  return Math.hypot(s.pos.x - r.x, dy < 0 ? dy * BELOW : dy, s.pos.z - r.z);
}

/** ¿Se puede pedir volver a la piedra? (lejos, y ella quieta). */
export function canReturn(l: LeashState, s: PlayerState): boolean {
  return l.enabled && l.phase === 'none' && s.phase === 'walking' && s.rockSpeed < 0.3 && l.distance > P.leashFree;
}

/** Volver a la piedra (pausa): empieza el fundido. */
export function returnToRock(l: LeashState): void {
  l.phase = 'out';
  l.phaseT = 0;
}

/**
 * Por cuadro. Devuelve true el cuadro en que hay que llevar al jugador a la
 * piedra (en mitad del negro).
 */
export function updateLeash(l: LeashState, s: PlayerState, ph: Physics, dt: number): boolean {
  let back = false;
  if (l.phase !== 'none') {
    l.phaseT += dt;
    if (l.phase === 'out') {
      l.black = Math.min(1, l.phaseT / FADE.out);
      if (l.phaseT >= FADE.out) {
        l.phase = 'hold';
        l.phaseT = 0;
        back = true;
      }
    } else if (l.phase === 'hold') {
      l.black = 1;
      if (l.phaseT >= FADE.hold) {
        l.phase = 'in';
        l.phaseT = 0;
      }
    } else {
      l.black = Math.max(0, 1 - l.phaseT / FADE.in);
      if (l.phaseT >= FADE.in) l.phase = 'none';
    }
  }

  const inContact = back || s.phase === 'contact' || s.phase === 'engaging';
  const d = inContact ? 0 : rockDistance(s, ph);
  l.distance = d;
  // Si es ella la que se va rodando, el mundo espera a que se detenga.
  const rolling = s.rockSpeed >= 0.3 || s.phase === 'slipping';
  const r = ph.rock.translation();
  if (rolling && !inContact && !l.lost && l.rock) {
    const went = d - distanceTo(s, l.rock);
    // (Un salto grande de golpe es que la llevaron, no que rodó.)
    if (went > 0 && Math.hypot(r.x - l.rock.x, r.y - l.rock.y, r.z - l.rock.z) < 5) {
      l.ran += went;
    }
  }
  l.rock = { x: r.x, y: r.y, z: r.z };
  if (d <= Math.max(P.leashFree, REACHED)) {
    l.slack = 0;
    l.ran = 0;
  } else l.slack = Math.min(l.slack, d - P.leashFree); // solo se achica (acercarse la gasta)
  // Si bajando a buscarla se cayó más abajo que ella, ya no vale: lo negro es
  // por donde puede volver.
  const under = Math.min(1, Math.max(0, (r.y - STONE_BASE - s.pos.y - 3) / 10));
  const t = Math.min(1, Math.max(0, (d - P.leashFree - l.slack - l.ran * (1 - under)) / Math.max(1, P.leashFull - P.leashFree)));
  if (inContact || !l.enabled) l.lost = false;
  const want = !l.enabled ? 0 : l.lost ? 1 : t * t * (3 - 2 * t);
  if (want > l.intensity) {
    if (!rolling) l.intensity = Math.min(want, l.intensity + dt / P.leashRise);
  } else l.intensity = Math.max(want, l.intensity - (2 * dt) / P.leashRise);
  // Todo negro (y ya en pie, si venía cayendo): la montaña no está más.
  if (!l.lost && l.enabled && l.intensity > 0.995 && s.phase === 'walking' && s.tumble <= 0 && s.lying <= 0) {
    l.lost = true;
    l.spot = null;
  }
  updateLit(l, inContact, d, dt);
  return back;
}

function updateLit(l: LeashState, inContact: boolean, d: number, dt: number): void {
  if (inContact) l.calmed = true;
  const want = l.enabled && !inContact ? smoothstep(LIT[0], LIT[1], d) : 0;
  if (want > l.lit) {
    l.calmed = false;
    l.lit = Math.min(want, l.lit + dt / 1.5);
  } else if (l.calmed || !l.enabled) l.lit = Math.max(want, l.lit - dt / 2.5);
}

/** ¿Está el jugador fuera de control (yendo al negro, o en él)? */
export function leashLocked(l: LeashState): boolean {
  return l.phase === 'out' || l.phase === 'hold';
}
