// Física: un terreno (heightfield), unos pocos frenos fijos y una sola
// piedra como cuerpo rígido. Nada más.

import RAPIER from '@dimforge/rapier3d-compat';
import { P } from './config.ts';
import { GRID, NX, NZ, OBSTACLES, PEBBLES, heightAt, heights } from './world/course.ts';
import { ROCK_AXES, ROCK_COM, buildRockHullPoints } from './world/rockShape.ts';

export const PHYSICS_DT = 1 / 60;

export interface Physics {
  R: typeof RAPIER;
  world: RAPIER.World;
  terrain: RAPIER.Collider;
  rock: RAPIER.RigidBody;
  rockCollider: RAPIER.Collider;
  /** Vértices del casco en coordenadas locales de la piedra. */
  hull: Float32Array;
}

let ready: Promise<void> | null = null;
export function initRapier(): Promise<void> {
  if (!ready) ready = RAPIER.init();
  return ready;
}

export function createPhysics(): Physics {
  const R = RAPIER;
  const world = new R.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = PHYSICS_DT;

  // Heightfield: Rapier quiere las filas sobre Z y el índice en orden de
  // columnas: i + j * (filas + 1). Nuestra grilla está en [iz * (NX+1) + ix].
  const hf = new Float32Array((NX + 1) * (NZ + 1));
  for (let iz = 0; iz <= NZ; iz++)
    for (let ix = 0; ix <= NX; ix++) hf[iz + ix * (NZ + 1)] = heights[iz * (NX + 1) + ix];
  const sizeX = GRID.xMax - GRID.xMin;
  const sizeZ = GRID.zMax - GRID.zMin;
  const terrainDesc = R.ColliderDesc.heightfield(
    NZ,
    NX,
    hf,
    { x: sizeX, y: 1, z: sizeZ },
    R.HeightFieldFlags.FIX_INTERNAL_EDGES,
  )
    .setTranslation((GRID.xMin + GRID.xMax) / 2, 0, (GRID.zMin + GRID.zMax) / 2)
    .setFriction(0.9)
    .setRestitution(0.05);
  const terrain = world.createCollider(terrainDesc);

  // Frenos naturales
  for (const o of OBSTACLES) {
    const y = heightAt(o.x, o.z);
    if (o.kind === 'boulder') {
      world.createCollider(
        R.ColliderDesc.ball(o.size).setTranslation(o.x, y + o.size * 0.45, o.z).setFriction(0.8),
      );
    } else {
      world.createCollider(
        R.ColliderDesc.cuboid(o.size, 0.45, 0.35).setTranslation(o.x, y + 0.3, o.z).setFriction(0.8),
      );
    }
  }

  // Piedritas
  for (const p of PEBBLES) {
    world.createCollider(R.ColliderDesc.ball(p.r).setTranslation(p.x, p.y, p.z).setFriction(1).setRestitution(0.05));
  }

  // La piedra
  const hull = buildRockHullPoints();
  const rockDesc = R.RigidBodyDesc.dynamic()
    .setTranslation(0, heightAt(0, 4) + ROCK_AXES.y + 0.05, 4)
    .setLinearDamping(P.rockLinearDamping)
    .setAngularDamping(P.rockAngularDamping)
    .setCcdEnabled(true)
    .setCanSleep(false);
  const rock = world.createRigidBody(rockDesc);
  const m = P.rockMass;
  const a = ROCK_AXES;
  // Inercia aproximada de un elipsoide sólido.
  const inertia = {
    x: (m / 5) * (a.y * a.y + a.z * a.z),
    y: (m / 5) * (a.x * a.x + a.z * a.z),
    z: (m / 5) * (a.x * a.x + a.y * a.y),
  };
  const colDesc = R.ColliderDesc.convexHull(hull)!
    .setMassProperties(m, ROCK_COM, inertia, { x: 0, y: 0, z: 0, w: 1 })
    .setFriction(P.rockFriction)
    .setFrictionCombineRule(R.CoefficientCombineRule.Min)
    .setRestitution(0.1);
  const rockCollider = world.createCollider(colDesc, rock);

  return { R, world, terrain, rock, rockCollider, hull };
}

/** Recoloca la piedra quieta en un punto del recorrido. */
export function placeRock(ph: Physics, x: number, z: number): void {
  ph.rock.setTranslation({ x, y: heightAt(x, z) + ROCK_AXES.y + 0.05, z }, true);
  ph.rock.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
  ph.rock.setLinvel({ x: 0, y: 0, z: 0 }, true);
  ph.rock.setAngvel({ x: 0, y: 0, z: 0 }, true);
}
