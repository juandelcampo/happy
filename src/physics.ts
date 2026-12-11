// Física: una sola piedra como cuerpo rígido, contra un pedazo de terreno
// alrededor de ella (heightfield de 128 m) que se rearma cuando la piedra se
// aleja. Las piedritas solo existen cerca de la piedra. Los frenos (rocas,
// árboles, resaltes) son pocos y están siempre.

import RAPIER from '@dimforge/rapier3d-compat';
import { P } from './config.ts';
import { ROCK_AXES, ROCK_COM, buildRockHullPoints } from './world/rockShape.ts';
import { rockBodies } from './world/rocks.ts';
import { boulderCenterY, heightAt, terrain } from './world/terrain.ts';

export const PHYSICS_DT = 1 / 60;

const PATCH_SIZE = 128; // m
const PATCH_CELL = 0.5; // m
const PATCH_SNAP = 8; // el centro se ajusta a esta grilla
const PATCH_REBUILD = 30; // m desde el centro para rearmar
const PEBBLE_RADIUS = 26; // m alrededor de la piedra con piedritas físicas

export interface Physics {
  R: typeof RAPIER;
  world: RAPIER.World;
  terrain: RAPIER.Collider;
  rock: RAPIER.RigidBody;
  rockCollider: RAPIER.Collider;
  /** Asentada: no se mueve (lockRock). */
  locked?: boolean;
  /** Vértices del casco en coordenadas locales de la piedra. */
  hull: Float32Array;
  patch: { cx: number; cz: number; bare: boolean };
  /** Las rocas (rocks.ts), con su lugar: prendidas solo cerca de la piedra. */
  rocks: { x: number; z: number; r: number; c: RAPIER.Collider }[];
  pebbles: RAPIER.Collider[];
  /** Handles de las piedritas, para reconocerlas en los contactos. */
  pebbleHandles: Set<number>;
  pebbleCenter: { x: number; z: number };
  /** Fuerzas de contacto del último stepPhysics (las lee rockContacts). */
  events: RAPIER.EventQueue;
}

let ready: Promise<void> | null = null;
export function initRapier(): Promise<void> {
  if (!ready) ready = RAPIER.init();
  return ready;
}

function buildPatch(world: RAPIER.World, cx: number, cz: number, bare: boolean): RAPIER.Collider {
  const n = Math.round(PATCH_SIZE / PATCH_CELL);
  const T = terrain();
  const hf = new Float32Array((n + 1) * (n + 1));
  const x0 = cx - PATCH_SIZE / 2, z0 = cz - PATCH_SIZE / 2;
  const sampler = bare && T.bareHeightAt ? T.bareHeightAt : T.heightAt;
  // Rapier: filas sobre Z, índice i + j * (filas + 1), j = columna (X).
  for (let j = 0; j <= n; j++) {
    const x = x0 + j * PATCH_CELL;
    for (let i = 0; i <= n; i++) hf[i + j * (n + 1)] = sampler(x, z0 + i * PATCH_CELL);
  }
  const desc = RAPIER.ColliderDesc.heightfield(n, n, hf, { x: PATCH_SIZE, y: 1, z: PATCH_SIZE }, RAPIER.HeightFieldFlags.FIX_INTERNAL_EDGES)
    .setTranslation(cx, 0, cz)
    .setFriction(0.9)
    .setRestitution(0.05);
  return world.createCollider(desc);
}

function rebuildPebbles(ph: Physics, x: number, z: number): void {
  for (const c of ph.pebbles) ph.world.removeCollider(c, false);
  ph.pebbles = [];
  ph.pebbleHandles = new Set();
  ph.pebbleCenter = { x, z };
  if (ph.patch.bare) return;
  const r = PEBBLE_RADIUS;
  for (const p of terrain().pebblesIn(x - r, z - r, x + r, z + r)) {
    const c = ph.world.createCollider(RAPIER.ColliderDesc.ball(p.r).setTranslation(p.x, p.y, p.z).setFriction(1).setRestitution(0.05));
    ph.pebbles.push(c);
    ph.pebbleHandles.add(c.handle);
  }
}

/** Prende las rocas que entran en el pedazo de terreno y apaga las demás. */
function nearRocks(ph: Physics): void {
  for (const k of ph.rocks) {
    const on = Math.max(Math.abs(k.x - ph.patch.cx), Math.abs(k.z - ph.patch.cz)) < PATCH_SIZE / 2 + k.r;
    if (k.c.isEnabled() !== on) k.c.setEnabled(on);
  }
}

/** Rearma el pedazo de terreno y las piedritas si la piedra se alejó. */
export function updatePatch(ph: Physics, force = false): void {
  const t = ph.rock.translation();
  const dx = t.x - ph.patch.cx, dz = t.z - ph.patch.cz;
  if (force || Math.abs(dx) > PATCH_REBUILD || Math.abs(dz) > PATCH_REBUILD) {
    const cx = Math.round(t.x / PATCH_SNAP) * PATCH_SNAP;
    const cz = Math.round(t.z / PATCH_SNAP) * PATCH_SNAP;
    const old = ph.terrain;
    ph.terrain = buildPatch(ph.world, cx, cz, ph.patch.bare);
    ph.world.removeCollider(old, false);
    ph.patch.cx = cx;
    ph.patch.cz = cz;
    nearRocks(ph);
    rebuildPebbles(ph, t.x, t.z);
    return;
  }
  if (Math.hypot(t.x - ph.pebbleCenter.x, t.z - ph.pebbleCenter.z) > PEBBLE_RADIUS * 0.5) rebuildPebbles(ph, t.x, t.z);
}

/** Para la caída final: la ladera sin la ruta tallada, sin piedritas. */
export function useBareTerrain(ph: Physics, bare: boolean): void {
  if (ph.patch.bare === bare) return;
  ph.patch.bare = bare;
  updatePatch(ph, true);
}

export function createPhysics(): Physics {
  const R = RAPIER;
  const world = new R.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = PHYSICS_DT;
  const T = terrain();

  // Frenos naturales
  for (const o of T.obstacles) {
    const y = heightAt(o.x, o.z);
    let desc: RAPIER.ColliderDesc;
    if (o.kind === 'boulder') {
      desc = R.ColliderDesc.ball(o.size).setTranslation(o.x, boulderCenterY(o), o.z);
    } else if (o.kind === 'relic') {
      // Como la piedra del jugador, apenas hundida: una bola alcanza.
      desc = R.ColliderDesc.ball(o.size * 0.92).setTranslation(o.x, y + o.size * 0.72, o.z);
    } else if (o.kind === 'wall') {
      desc = R.ColliderDesc.cuboid(o.size, 0.45, 0.35).setTranslation(o.x, y + 0.3, o.z);
    } else if (o.kind === 'ledge') {
      const yaw = o.yaw ?? 0;
      // Asoma 18 cm: hay que sostener el empuje para pasarlo.
      desc = R.ColliderDesc.cuboid(o.size, 0.3, 0.6)
        .setTranslation(o.x, y - 0.12, o.z)
        .setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) });
    } else {
      // Árbol: tronco
      desc = R.ColliderDesc.cylinder(1.6, o.size).setTranslation(o.x, y + 1.5, o.z);
    }
    world.createCollider(desc.setFriction(0.8));
  }

  // Las rocas (rocks.ts): cada una, en tajadas convexas con su forma.
  // Solo las de cerca de la piedra están prendidas (nearRocks).
  const rocks: Physics['rocks'] = [];
  for (const b of rockBodies())
    for (const h of b.hulls) {
      const d = R.ColliderDesc.convexHull(h);
      if (d) rocks.push({ x: b.x, z: b.z, r: b.r, c: world.createCollider(d.setFriction(0.8).setEnabled(false)) });
    }

  // La piedra
  const hull = buildRockHullPoints();
  const start = T.start;
  const rockDesc = R.RigidBodyDesc.dynamic()
    .setTranslation(start.x, heightAt(start.x, start.z) + ROCK_AXES.y + 0.05, start.z)
    .setLinearDamping(P.rockLinearDamping)
    .setAngularDamping(P.rockAngularDamping)
    .setCcdEnabled(true)
    .setCanSleep(false);
  const rock = world.createRigidBody(rockDesc);
  const m = P.rockMass;
  const a = ROCK_AXES;
  const inertia = {
    x: (m / 5) * (a.y * a.y + a.z * a.z),
    y: (m / 5) * (a.x * a.x + a.z * a.z),
    z: (m / 5) * (a.x * a.x + a.y * a.y),
  };
  const colDesc = R.ColliderDesc.convexHull(hull)!
    .setMassProperties(m, ROCK_COM, inertia, { x: 0, y: 0, z: 0, w: 1 })
    .setFriction(P.rockFriction)
    .setFrictionCombineRule(R.CoefficientCombineRule.Min)
    .setRestitution(0.1)
    .setActiveEvents(R.ActiveEvents.CONTACT_FORCE_EVENTS)
    .setContactForceEventThreshold(0);
  const rockCollider = world.createCollider(colDesc, rock);

  const cx = Math.round(start.x / PATCH_SNAP) * PATCH_SNAP;
  const cz = Math.round(start.z / PATCH_SNAP) * PATCH_SNAP;
  const ph: Physics = {
    R,
    world,
    terrain: buildPatch(world, cx, cz, false),
    rock,
    rockCollider,
    hull,
    patch: { cx, cz, bare: false },
    rocks,
    pebbles: [],
    pebbleHandles: new Set(),
    pebbleCenter: { x: 1e9, z: 1e9 },
    events: new R.EventQueue(true),
  };
  nearRocks(ph);
  updatePatch(ph);
  return ph;
}

/** Recoloca la piedra quieta en un punto. */
/** Clavada donde está (asentada) o libre. */
export function lockRock(ph: Physics, on: boolean): void {
  if (ph.locked === on) return;
  ph.locked = on;
  if (on) {
    ph.rock.setLinvel({ x: 0, y: 0, z: 0 }, true);
    ph.rock.setAngvel({ x: 0, y: 0, z: 0 }, true);
  }
  ph.rock.lockTranslations(on, true);
  ph.rock.lockRotations(on, true);
}

export function placeRock(ph: Physics, x: number, z: number): void {
  lockRock(ph, false);
  ph.rock.setTranslation({ x, y: heightAt(x, z) + ROCK_AXES.y + 0.05, z }, true);
  ph.rock.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
  ph.rock.setLinvel({ x: 0, y: 0, z: 0 }, true);
  ph.rock.setAngvel({ x: 0, y: 0, z: 0 }, true);
  updatePatch(ph, true);
}

export interface RockContact {
  /** Impulso normal total del paso (N·s), contra suelo, piedritas y frenos. */
  impulse: number;
  /** Velocidad de deslizamiento del punto de apoyo (m/s), ponderada por impulso. */
  slip: number;
  /** Distancia del centro de masa al punto de apoyo (m): el radio que rueda. */
  lever: number;
  /** Colisionadores tocados en este paso. */
  touching: Set<number>;
}

/** Un paso de física que registra las fuerzas de contacto (para rockContacts). */
export function stepPhysics(ph: Physics): void {
  ph.world.step(ph.events);
}

/** Lee los contactos de la piedra después de un paso dado con stepPhysics.
 *
 *  La carga sale de los eventos de fuerza de contacto, no de
 *  contactImpulse(): contra el heightfield del terreno Rapier devuelve
 *  impulso 0 en todos los puntos (solo las piedritas y los frenos daban
 *  algo), y sin piedritas debajo la piedra parecía estar en el aire: el
 *  crujido se apagaba aunque siguiera rodando. */
export function rockContacts(ph: Physics): RockContact {
  const rc = ph.rockCollider;
  const force = new Map<number, number>();
  ph.events.drainContactForceEvents((e) => {
    const other = e.collider1() === rc.handle ? e.collider2() : e.collider1();
    force.set(other, (force.get(other) ?? 0) + e.totalForceMagnitude());
  });
  const v = ph.rock.linvel();
  const w = ph.rock.angvel();
  const c = ph.rock.worldCom();
  let impulse = 0, slip = 0, lever = 0, weighed = 0;
  const touching = new Set<number>();
  const o = rc.translation();
  const q = rc.rotation();
  for (const [h, f] of force) {
    if (!(f > 0)) continue;
    const imp = f * PHYSICS_DT;
    touching.add(h);
    impulse += imp;
    const other = ph.world.getCollider(h);
    if (!other) continue;
    // Puntos de apoyo: los que tocan de verdad (no los predichos a unos
    // centímetros), todos con el mismo peso dentro del par.
    let s = 0, l = 0, k = 0;
    ph.world.contactPair(rc, other, (m, flipped) => {
      const n = m.numContacts();
      for (let i = 0; i < n; i++) {
        if (m.contactDist(i) > 0.01) continue;
        // El punto en coordenadas de la piedra, llevado al mundo.
        const lp = flipped ? m.localContactPoint2(i) : m.localContactPoint1(i);
        if (!lp) continue;
        const p = rotate(q, lp);
        const rx = p.x + o.x - c.x, ry = p.y + o.y - c.y, rz = p.z + o.z - c.z;
        // Velocidad del punto de la piedra que toca: v + ω × r.
        const px = v.x + w.y * rz - w.z * ry;
        const py = v.y + w.z * rx - w.x * rz;
        const pz = v.z + w.x * ry - w.y * rx;
        s += Math.hypot(px, py, pz);
        l += Math.hypot(rx, ry, rz);
        k++;
      }
    });
    if (!k) continue;
    slip += (s / k) * imp;
    lever += (l / k) * imp;
    weighed += imp;
  }
  if (weighed > 0) {
    slip /= weighed;
    lever /= weighed;
  }
  return { impulse, slip, lever, touching };
}

/** Rota un vector por un cuaternión unitario. */
function rotate(q: { x: number; y: number; z: number; w: number }, v: { x: number; y: number; z: number }) {
  const tx = 2 * (q.y * v.z - q.z * v.y), ty = 2 * (q.z * v.x - q.x * v.z), tz = 2 * (q.x * v.y - q.y * v.x);
  return {
    x: v.x + q.w * tx + (q.y * tz - q.z * ty),
    y: v.y + q.w * ty + (q.z * tx - q.x * tz),
    z: v.z + q.w * tz + (q.x * ty - q.y * tx),
  };
}
