// Las manos se gastan. Tierra por tocar la piedra; heridas por la fuerza
// que hace cada mano, por reacomodarla raspando y por atajar la piedra que
// viene. Lo que se ve lo pinta armRig.ts; acá solo se lleva la cuenta.

import { P } from '../config.ts';
import { type PlayerState, type SimEvent, clamp, smoothstep } from './state.ts';

export function updateWear(s: PlayerState, events: SimEvent[], dt: number): void {
  const contact = s.phase === 'contact' || s.phase === 'engaging';
  const fMax = Math.max(1, P.handForce);
  for (let i = 0; i < 2; i++) {
    const g = s.grips[i];
    const force = clamp((i === 0 ? s.forceL : s.forceR) / fMax, 0, 1.5);
    let hurt = 0;
    if (contact && g.planted) {
      // Tierra: con solo apoyar. Heridas: lo que pasa de cierta fuerza, y
      // mucho más cerca del máximo.
      s.dirt[i] = Math.min(1, s.dirt[i] + dt / P.dirtSeconds);
      const over = Math.max(0, force - P.woundFrom) / (1 - P.woundFrom);
      hurt += (over * over * dt) / P.woundSeconds;
    }
    // Se soltó para reacomodarse: los dedos raspan la piedra.
    if (contact && s.wasPlanted[i] && !g.planted) hurt += P.regripScrape;
    s.wasPlanted[i] = contact && g.planted;
    // Atajar una piedra que rueda: las palmas se la llevan de frente.
    for (const e of events) if (e.type === 'catch') hurt += P.catchScrape * clamp(e.strength, 0, 1.5);

    // Primero se ensucian; recién con la piel gastada empieza a lastimar, y
    // de a poco (la herida entra suave a medida que la tierra pasa el umbral).
    hurt *= smoothstep(P.woundAfterDirt, Math.min(1, P.woundAfterDirt + 0.25), s.dirt[i]);
    if (hurt > 0) {
      s.wound[i] = Math.min(1, s.wound[i] + hurt);
      s.scar[i] = Math.max(s.scar[i], s.wound[i] * P.woundScar);
    } else if (!(contact && g.planted)) {
      // Lejos de la piedra cierra un poco, pero nunca del todo: queda la marca.
      s.wound[i] = Math.max(s.scar[i], s.wound[i] - dt / P.healSeconds);
    }
  }
}
