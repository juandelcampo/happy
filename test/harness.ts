// Un cuadro del juego sin navegador, igual que el loop de main.ts: contacto,
// resbalón o caminata; cansancio, manos, correa y física a paso fijo.
import { RockFeel, type RockHit } from '../src/audio/rockFeel.ts';
import { PHYSICS_DT, type Physics, createPhysics, initRapier, placeRock, rockContacts, stepPhysics, updatePatch } from '../src/physics.ts';
import { updateFatigue } from '../src/player/body.ts';
import { type LeashState, createLeash, updateLeash } from '../src/player/leash.ts';
import {
  applyRockForces, canCatch, canEngage, catchRock, dodgeRock, placeAtRock, startEngage, updateContact, updateDerived,
} from '../src/player/push.ts';
import { type Intent, type PlayerState, type SimEvent, createPlayerState } from '../src/player/state.ts';
import { updateVoid } from '../src/player/void.ts';
import { updateWalk } from '../src/player/walk.ts';
import { updateWear } from '../src/player/wear.ts';
import { settings } from '../src/settings.ts';
import { rampTerrain } from '../src/world/course.ts';
import { type TerrainDef, heightAt, setTerrain } from '../src/world/terrain.ts';

// Las medidas de las pruebas se tomaron con estos multiplicadores (la normal
// hasta el 2026-12-09, hoy la difícil).
settings.difficulty = 'dificil';

export const DT = 1 / 30; // el juego corre a 30 cuadros

export interface Sim {
  ph: Physics;
  s: PlayerState;
  leash: LeashState | null;
  acc: number;
  t: number;
  /** Veces que volvió a la piedra (leash.ts, returnToRock). */
  leashReturns: number;
  /** Lo que el audio lee de los contactos de la piedra, como en main.ts. */
  feel: RockFeel;
  /** Golpes leídos (tiempo de la simulación y golpe). */
  hits: { t: number; hit: RockHit }[];
}

let ready: Promise<void> | null = null;

/** Elige el terreno (rampa o montaña) e inicia Rapier una sola vez. */
export async function useTerrain(kind: 'ramp' | 'mountain'): Promise<TerrainDef> {
  const t = kind === 'ramp' ? rampTerrain() : (await import('../src/world/mountain.ts')).mountainTerrain();
  setTerrain(t);
  ready ??= initRapier();
  await ready;
  return t;
}

export function idle(over: Partial<Intent> = {}): Intent {
  return { push: false, leave: false, fwd: 0, strafe: 0, run: false, ...over };
}

/** Piedra quieta en (x, z) y el jugador 1,2 m abajo, ya apoyándose. */
export function simAtRock(x: number, z: number, opts: { leash?: boolean; ph?: Physics } = {}): Sim {
  const ph = opts.ph ?? createPhysics();
  placeRock(ph, x, z);
  const s = createPlayerState();
  s.pos = { x, y: heightAt(x, z - 1.2), z: z - 1.2 };
  return { ph, s, leash: opts.leash ? createLeash() : null, acc: 0, t: 0, leashReturns: 0, feel: new RockFeel(), hits: [] };
}

/** Piedra asentada en (rx, rz) y el jugador caminando en (x, z), mirando a `yaw`. */
export function simWalking(rx: number, rz: number, x: number, z: number, yaw: number, opts: { leash?: boolean; settle?: number } = {}): Sim {
  const sim = simAtRock(rx, rz, opts);
  for (let i = 0; i < (opts.settle ?? 20); i++) sim.ph.world.step();
  sim.s.phase = 'walking';
  sim.s.pos = { x, y: heightAt(x, z), z };
  sim.s.lookYaw = yaw;
  return sim;
}

export function frame(sim: Sim, intent: Intent): SimEvent[] {
  const { ph, s } = sim;
  const dt = DT;
  sim.t += dt;
  updateDerived(s, ph);
  const ev: SimEvent[] = [];
  switch (s.phase) {
    case 'contact':
    case 'engaging':
      updateContact(s, ph, intent, dt, ev);
      break;
    case 'slipping':
      s.slipT += dt;
      if (s.slipT > 1.1) s.phase = 'walking';
      dodgeRock(s, ph, ev);
      break;
    case 'walking':
      if (sim.leash?.lost) updateVoid(sim.leash, s, ph, intent, dt, ev);
      else if (intent.push && canEngage(s, ph)) startEngage(s, ph, ev);
      else if (intent.push && canCatch(s, ph)) catchRock(s, ph, ev);
      else updateWalk(s, ph, intent, dt, ev);
      if (s.phase === 'walking' && !sim.leash?.lost) dodgeRock(s, ph, ev);
      break;
  }
  updateFatigue(s, dt);
  updateWear(s, ev, dt);
  if (sim.leash && updateLeash(sim.leash, s, ph, dt)) { placeAtRock(s, ph); sim.leashReturns++; }
  updatePatch(ph);
  sim.acc = Math.min(sim.acc + dt, PHYSICS_DT * 4);
  while (sim.acc >= PHYSICS_DT) {
    applyRockForces(s, ph);
    stepPhysics(ph);
    sim.acc -= PHYSICS_DT;
    const hit = sim.feel.step(rockContacts(ph), ph.rock.mass(), PHYSICS_DT, ph.pebbleHandles);
    if (hit) sim.hits.push({ t: sim.t, hit });
  }
  sim.feel.frame();
  return ev;
}

/** Corre `seconds` llamando a `control` antes de cada cuadro; corta si devuelve null. */
export function run(sim: Sim, seconds: number, control: (sim: Sim) => Intent | null): SimEvent[] {
  const all: SimEvent[] = [];
  for (let f = 0; f < seconds / DT; f++) {
    const intent = control(sim);
    if (!intent) break;
    for (const e of frame(sim, intent)) if (e.type !== 'step') all.push(e);
  }
  return all;
}
