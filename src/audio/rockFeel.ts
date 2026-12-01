// Traduce los contactos físicos de la piedra (Rapier) en lo que el audio
// necesita: si está apoyada, cuánto peso carga, si rueda o patina, y los
// golpes (aterrizajes después de un salto, o picos de carga al pasar por
// encima de una arista o una piedrita).

import type { RockContact } from '../physics.ts';

const G = 9.81;

export interface RockHit {
  /** Pico de carga en pesos de la piedra (1 = su propio peso). */
  strength: number;
  /** true si cae después de estar en el aire. */
  landing: boolean;
  /** Segundos en el aire antes de caer (0 si no es un aterrizaje). */
  air: number;
}

export class RockFeel {
  /** 1 apoyada (o con saltitos), baja a 0 en un salto de verdad. */
  contact = 0;
  /** Carga media en los pasos que toca, en pesos de la piedra (la última conocida). */
  load = 0;
  /** Velocidad de deslizamiento del punto de apoyo (m/s). */
  slip = 0;
  /** Distancia del centro de masa al apoyo (m). */
  lever = 0.8;

  /** Piedritas que empezó a pisar en este paso. */
  newPebbles = 0;

  private prevTouching = new Set<number>();
  private avgLoad = 1;
  private air = 0;
  private cooldown = 0;
  private steps = 0;
  private touchSteps = 0;
  private loadSum = 0;
  private slipSum = 0;

  /** Por paso de física. Devuelve un golpe si lo hubo. */
  step(c: RockContact, mass: number, dt: number, pebbles: Set<number>): RockHit | null {
    this.cooldown -= dt;
    this.newPebbles = 0;
    for (const h of c.touching) if (pebbles.has(h) && !this.prevTouching.has(h)) this.newPebbles++;
    this.prevTouching = c.touching;
    this.steps++;
    const load = c.impulse / dt / (mass * G);
    let hit: RockHit | null = null;
    if (c.touching.size > 0 && load > 0.02) {
      this.touchSteps++;
      this.loadSum += load;
      this.slipSum += c.slip;
      this.lever = c.lever;
      if (this.air > 0.06 && load > 0.8) {
        hit = { strength: load, landing: true, air: this.air };
      } else if (load - this.avgLoad > 1 && this.cooldown <= 0) {
        // Umbral alto: la carga contra el terreno es ruidosa (el casco rueda
        // de arista en arista); solo los picos claros son un golpe.
        hit = { strength: load - this.avgLoad, landing: false, air: 0 };
      }
      this.avgLoad += (load - this.avgLoad) * (dt / 0.2);
      this.air = 0;
    } else {
      this.air += dt;
    }
    if (hit) this.cooldown = 0.06;
    return hit;
  }

  /** Por cuadro, después de los pasos de física: cierra los promedios. */
  frame(): void {
    if (this.steps > 0) {
      // Rodando, la piedra da saltitos de centímetros sobre sus aristas: no
      // es "estar en el aire". Cuenta como apoyada si tocó hace poco, y se
      // apaga recién en un salto de verdad.
      this.contact = this.air < 0.3 ? 1 : Math.max(0, 1 - (this.air - 0.3) / 0.2);
      if (this.touchSteps) {
        this.load = this.loadSum / this.touchSteps;
        this.slip = this.slipSum / this.touchSteps;
      }
    }
    this.steps = this.touchSteps = 0;
    this.loadSum = this.slipSum = 0;
  }
}
