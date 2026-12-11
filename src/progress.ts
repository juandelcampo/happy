// El progreso: los rellanos son puntos de control. Al llegar a uno se guarda
// en el navegador cuál fue, la altura máxima (de ella sale la hora) y cómo
// están las manos. "Continuar" en el título arranca ahí, descansado. Al llegar
// a la cima y caer la piedra, se borra: se vuelve a empezar desde abajo.

import { L, type Text } from './i18n.ts';
import type { SavedDawn } from './ascent.ts';
import type { Snapshot } from './debug/devStart.ts';
import type { SavedFall } from './world/rockfall.ts';
import { SECTORS as MASSIF_SECTORS } from './world/massif.ts';

export interface Checkpoint {
  v: 1;
  terrain: string;
  landing: number; // 0-based
  maxHeight: number;
  drift: number;
  dawn?: SavedDawn; // por dónde iba el amanecer (los guardados viejos no lo tienen)
  dirt: [number, number];
  wound: [number, number];
  scar: [number, number];
  turns?: number; // vueltas de la piedra hasta acá (los guardados viejos no lo tienen)
  fallen?: SavedFall; // desprendimientos que ya cayeron, y dónde quedaron las piedras
  at: number; // Date.now()
}

/** Antes había uno solo para todas las montañas (una pisaba a la otra). */
const OLD_KEY = 'happy.progress';
const keyOf = (terrain: string) => `happy.progress.${terrain}`;

export function readCheckpoint(terrain: string): Checkpoint | null {
  try {
    let raw = localStorage.getItem(keyOf(terrain));
    if (!raw) {
      // El de antes, si era de esta montaña: pasa a su lugar.
      const old = localStorage.getItem(OLD_KEY);
      if (old && (JSON.parse(old) as Checkpoint).terrain === terrain) {
        localStorage.setItem(keyOf(terrain), old);
        localStorage.removeItem(OLD_KEY);
        raw = old;
      }
    }
    if (!raw) return null;
    const c = JSON.parse(raw) as Checkpoint;
    const pair = (p: unknown) => Array.isArray(p) && p.length === 2 && p.every((x) => Number.isFinite(x));
    if (c.v !== 1 || c.terrain !== terrain || !Number.isInteger(c.landing) || c.landing < 0) return null;
    if (!Number.isFinite(c.maxHeight) || !pair(c.dirt) || !pair(c.wound) || !pair(c.scar)) return null;
    if (c.turns !== undefined && !Number.isFinite(c.turns)) return null;
    if (c.fallen !== undefined && !(Array.isArray(c.fallen?.fired) && Array.isArray(c.fallen?.rocks))) c.fallen = undefined;
    return c;
  } catch {
    return null;
  }
}

export function saveCheckpoint(c: Omit<Checkpoint, 'v' | 'at'>): void {
  try {
    localStorage.setItem(keyOf(c.terrain), JSON.stringify({ v: 1, at: Date.now(), ...c }));
  } catch {
    /* sin almacenamiento: no se guarda */
  }
}

/** Borra lo guardado de esa montaña: el rellano y la foto de en medio. */
export function clearCheckpoint(terrain: string): void {
  try {
    localStorage.removeItem(keyOf(terrain));
    localStorage.removeItem(midKey(terrain));
  } catch {
    /* nada */
  }
}

// --- A mitad de tramo ---
// Además del rellano, cada tanto (y al cerrar) se guarda en silencio dónde
// está todo: si se cierra entre dos rellanos no se pierde el tramo. Al
// volver, ahí, con la piedra quieta, y el cansancio y las manos como estaban.

export interface Midway {
  v: 1;
  at: number; // Date.now()
  snap: Snapshot;
  fallen?: SavedFall;
}

const midKey = (terrain: string) => `happy.progress.${terrain}.midway`;

export function saveMidway(terrain: string, snap: Snapshot, fallen: SavedFall | undefined): void {
  try {
    localStorage.setItem(midKey(terrain), JSON.stringify({ v: 1, at: Date.now(), snap, fallen }));
  } catch {
    /* sin almacenamiento: no se guarda */
  }
}

/** La foto de en medio, si es más nueva que el rellano guardado (`after`, su `at`). */
export function readMidway(terrain: string, after: number): Midway | null {
  try {
    const raw = localStorage.getItem(midKey(terrain));
    if (!raw) return null;
    const m = JSON.parse(raw) as Midway;
    const t = m?.snap?.rock?.t;
    if (m.v !== 1 || !t || ![t.x, t.y, t.z].every(Number.isFinite) || !(m.at > after)) return null;
    return m;
  } catch {
    return null;
  }
}

/** Para el título, en las montañas sin rellanos. */
export const HERE_LABEL: Text = L('donde quedó la piedra', 'where the stone was left');

/** Para el título: «camino al rellano n» (el próximo, 0-based), o a la cima si ya pasó el último. */
export function midwayLabel(next: number, landings: number): Text {
  if (next >= landings) return L('camino a la cima', 'on the way to the summit');
  return L(`camino al rellano ${next + 1}`, `on the way to landing ${next + 1}`);
}

// Los sectores de la montaña (mountain.ts ZONES), para nombrar el rellano.
const SECTORS: Record<string, string> = {
  'La base': 'The foot',
  'La ladera': 'The slope',
  'Los escalones': 'The steps',
  'Las nubes': 'The clouds',
  'Sobre las nubes': 'Above the clouds',
};
for (const sp of Object.values(MASSIF_SECTORS)) SECTORS[sp.name] = sp.en;
SECTORS['La escalera'] = 'The stair';
SECTORS['La salida'] = 'The way out';

/** «rellano 9 · los escalones» / «landing 9 · the steps», a partir del nombre del rellano. */
export function landingLabel(name: string, i: number): Text {
  const sector = name.split(' · ')[1] ?? '';
  const es = sector ? `rellano ${i + 1} · ${sector.toLowerCase()}` : `rellano ${i + 1}`;
  const en = sector ? `landing ${i + 1} · ${(SECTORS[sector] ?? sector).toLowerCase()}` : `landing ${i + 1}`;
  return L(es, en);
}
