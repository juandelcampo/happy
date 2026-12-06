// Recorrido (solo en desarrollo): caminar la montaña sin la piedra, para ver
// el camino entero: dónde está cada cosa, el clima que cambia por sector y la
// hora que avanza con la altura. Se camina como siempre (WASD, Shift corre).
//
// Teclas: + / − más o menos rápido · RePág / AvPág al rellano siguiente /
// anterior.

import { P } from '../config.ts';
import { terrain } from '../world/terrain.ts';

/** Cuánto más rápido se camina (y se corre). */
const GEARS = [1, 2, 4, 8];

export class Tour {
  on = false;
  /** El último rellano por el que pasó (−1 antes del primero). */
  landing = -1;
  private gear = 0;
  private base = { walk: P.walkSpeed, run: P.runSpeed };

  begin(): boolean {
    if (!terrain().landings.length) return false;
    this.base = { walk: P.walkSpeed, run: P.runSpeed };
    this.on = true;
    this.landing = -1;
    this.gear = 0;
    return true;
  }

  faster(dir: number): void {
    this.gear = Math.max(0, Math.min(GEARS.length - 1, this.gear + dir));
    const k = GEARS[this.gear];
    P.walkSpeed = this.base.walk * k;
    P.runSpeed = this.base.run * k;
  }

  /** El rellano al que saltar: el siguiente (dir 1) o el anterior (−1) al último que pasó. */
  target(dir: number): number {
    const n = terrain().landings.length;
    return Math.max(0, Math.min(n - 1, this.landing + dir));
  }

  /** Anota el rellano si está parado en uno (a menos de 9 m de su centro). */
  update(x: number, z: number): void {
    terrain().landings.forEach((l, i) => {
      if ((l.x - x) ** 2 + (l.z - z) ** 2 < 81) this.landing = i;
    });
  }

  label(): string {
    const where = this.landing < 0 ? 'la base' : `rellano ${this.landing + 1}`;
    return `recorrido sin la piedra · ×${GEARS[this.gear]} · último: ${where}`;
  }
}
