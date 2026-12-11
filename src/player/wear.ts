// Las manos se gastan. Tierra por tocar la piedra; heridas por cada vuelta
// que la piedra da bajo las manos, por la fuerza que hace cada mano, por
// reacomodarla raspando y por atajar la piedra que viene. Lo que se ve lo
// pinta armRig.ts; acá solo se lleva la cuenta.
//
// Las vueltas mandan: una subida son unas 250 (1255 m de ruta, la piedra mide
// ~5 m de contorno). Lo que dejan no cierra descansando, así que a la cima se
// llega con las manos destrozadas, se haya parado mucho o poco.

import { P } from '../config.ts';
import { handForceBase } from '../settings.ts';
import { type PlayerState, type SimEvent, clamp, smoothstep, tiredness } from './state.ts';

/** La marca que dejan las vueltas hechas: por debajo de esto ya no cierra. */
export function turnScar(turns: number): number {
  const t = clamp(turns / P.turnsToRuin, 0, 1);
  // Las primeras vueltas casi no dejan nada; arriba (más empinado) marcan más.
  return P.turnScarMax * Math.pow(t, P.turnScarCurve);
}

/** Vueltas que se calculan para quien aparece en el rellano i de n (sin haber subido). */
export function turnsAtLanding(i: number, n: number): number {
  return (P.turnsToRuin * (i + 1)) / (n + 1);
}

/** Pone las cicatrices al día con las vueltas (al saltar de rellano o retomar). */
export function settleWear(s: PlayerState): void {
  const base = turnScar(s.turns);
  for (let i = 0; i < 2; i++) {
    s.scar[i] = Math.max(s.scar[i], base);
    s.wound[i] = Math.max(s.wound[i], s.scar[i]);
    s.dirt[i] = Math.max(s.dirt[i], Math.min(1, P.dirtBase + base));
  }
}

/** `spin`: rad/s que gira la piedra ahora. */
export function updateWear(s: PlayerState, events: SimEvent[], dt: number, spin = 0): void {
  const contact = s.phase === 'contact' || s.phase === 'engaging';
  const fMax = Math.max(1, handForceBase());
  // Vueltas bajo las manos: para arriba o dejándola bajar, la piedra raspa igual.
  const held = contact && (s.grips[0].planted || s.grips[1].planted);
  const dTurns = held ? (Math.abs(spin) * dt) / (2 * Math.PI) : 0;
  s.turns += dTurns;
  const base = turnScar(s.turns);
  // Muy cansado, las manos no acompañan: cada cosa lastima más.
  const frail = 1 + P.tiredWound * tiredness(s);
  for (let i = 0; i < 2; i++) {
    const g = s.grips[i];
    const force = clamp((i === 0 ? s.forceL : s.forceR) / fMax, 0, 1.5);
    let hurt = 0;
    if (contact && g.planted) {
      // Tierra: con solo apoyar. Heridas: lo que pasa de cierta fuerza, y
      // mucho más cerca del máximo; y cada vuelta abre un poco, más cuanto
      // más fuerza hace esa mano.
      s.dirt[i] = Math.min(1, s.dirt[i] + dt / P.dirtSeconds);
      const over = Math.max(0, force - P.woundFrom) / (1 - P.woundFrom);
      hurt += (over * over * dt) / P.woundSeconds;
      hurt += dTurns * P.turnWound * force;
    }
    // Se soltó para reacomodarse: los dedos raspan la piedra.
    if (contact && s.wasPlanted[i] && !g.planted) hurt += P.regripScrape;
    s.wasPlanted[i] = contact && g.planted;
    // Atajar una piedra que rueda: las palmas se la llevan de frente.
    for (const e of events) if (e.type === 'catch') hurt += P.catchScrape * clamp(e.strength, 0, 1.5);

    // Primero se ensucian; recién con la piel gastada empieza a lastimar, y
    // de a poco (la herida entra suave a medida que la tierra pasa el umbral).
    hurt *= frail * smoothstep(P.woundAfterDirt, Math.min(1, P.woundAfterDirt + 0.25), s.dirt[i]);
    // Lo que dejaron las vueltas no se va.
    s.scar[i] = Math.max(s.scar[i], base);
    if (hurt > 0) {
      s.wound[i] = Math.min(1, Math.max(s.wound[i], s.scar[i]) + hurt);
      s.scar[i] = Math.max(s.scar[i], s.wound[i] * P.woundScar);
    } else if (!(contact && g.planted)) {
      // Lejos de la piedra cierra un poco, pero nunca del todo: queda la marca.
      s.wound[i] = Math.max(s.scar[i], s.wound[i] - dt / P.healSeconds);
    } else {
      s.wound[i] = Math.max(s.wound[i], s.scar[i]);
    }
  }
}
