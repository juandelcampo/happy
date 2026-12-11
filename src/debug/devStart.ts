// Arranque para construir (solo en desarrollo): selector de tramo al empezar,
// retomar donde se estaba al recargar, momentos guardados y escenarios por
// URL. El público nunca pasa por acá: en producción `devOptions()` devuelve
// todo apagado.
//
// URL (se combinan; con alguno de los cuatro primeros no aparece el selector):
//   ?nuevo              arranca de cero (no retoma)
//   ?tramo=3            en el rellano 3 (1 = el primero)
//   ?cima               junto a la cima (dispara el final)
//   ?seguir             retoma directo, sin selector
//   ?cansancio=0.8      cansancio inicial
//   ?manos=limpias | media | destrozadas
//   ?hora=0.7           hora forzada (0..1)
//   ?sincansancio       sin cansancio
//   ?sincorrea          sin correa
//   ?intro              con título, fundido y pista, como el público
//   ?llegada            la presentación: la piedra cae del cielo (sin título)

import type { Ascent, SavedDawn } from '../ascent.ts';
import { P } from '../config.ts';
import { type Physics, updatePatch } from '../physics.ts';
import { type LeashState, armLeash, createLeash } from '../player/leash.ts';
import { type PlayerState, createPlayerState } from '../player/state.ts';

/** Lo que es solo de esta partida (el panel no lo guarda). */
export const devSession = { noFatigue: false };

export type HandsPreset = 'limpias' | 'media' | 'destrozadas';

/** Ajustes que se aplican encima de cualquier punto de partida. */
export interface DevTweaks {
  fatigue: number | null;
  hands: HandsPreset | null;
  hour: number | null;
  noFatigue: boolean;
  noLeash: boolean;
}

export interface DevOptions extends DevTweaks {
  /** Mostrar el selector de tramo (no se pidió nada por URL). */
  menu: boolean;
  /** Retomar la foto guardada (si no se pidió otro punto de partida). */
  resume: boolean;
  intro: boolean;
  landing: number | null; // índice 0-based
  summit: boolean;
  /** Directo a la cinemática del final (con el primer clic, que prende el audio). */
  credits: boolean;
  /** La piedra que cae del cielo al empezar, sin pasar por el título. */
  arrival: boolean;
}

export function devOptions(): DevOptions {
  const off: DevOptions = {
    menu: false, resume: false, intro: true, landing: null, summit: false, credits: false, arrival: false, fatigue: null,
    hands: null, hour: null, noFatigue: false, noLeash: false,
  };
  if (!import.meta.env.DEV) return off;
  const q = new URLSearchParams(location.search);
  const num = (k: string) => {
    const v = q.get(k);
    if (v === null || v === '') return null;
    const n = Number(v.replace(',', '.'));
    return Number.isFinite(n) ? n : null;
  };
  const tramo = num('tramo');
  const manos = q.get('manos');
  const o: DevOptions = {
    menu: false,
    // Con la presentación, desde la base como el público (salvo ?seguir).
    resume: !q.has('nuevo') && !(q.has('intro') && !q.has('seguir')),
    intro: q.has('intro'),
    landing: tramo !== null ? Math.max(0, Math.round(tramo) - 1) : null,
    summit: q.has('cima'),
    credits: q.has('creditos'),
    arrival: q.has('llegada'),
    fatigue: num('cansancio'),
    hands: manos === 'limpias' || manos === 'media' || manos === 'destrozadas' ? manos : null,
    hour: num('hora'),
    noFatigue: q.has('sincansancio'),
    noLeash: q.has('sincorrea'),
  };
  // Pedir un lugar explícito gana sobre retomar.
  if (o.landing !== null || o.summit || o.credits || o.arrival) o.resume = false;
  o.menu = !o.intro && !['nuevo', 'tramo', 'cima', 'creditos', 'seguir', 'llegada'].some((k) => q.has(k));
  // Los puntos de partida se usan una vez: se sacan de la URL para que la
  // próxima recarga (por ejemplo, al guardar código) retome lo jugado. Los
  // modos (hora, sincansancio, sincorrea, intro, rampa) quedan.
  const once = ['nuevo', 'tramo', 'cima', 'creditos', 'llegada', 'cansancio', 'manos'];
  if (once.some((k) => q.has(k))) {
    for (const k of once) q.delete(k);
    // Sin selector en la próxima recarga tampoco: se sigue jugando.
    q.set('seguir', '');
    const rest = q.toString().replace(/=(?=&|$)/g, '');
    history.replaceState(null, '', location.pathname + (rest ? '?' + rest : '') + location.hash);
  }
  return o;
}

/** Ajustes sobre el estado ya ubicado. */
export function applyTweaks(o: DevTweaks, s: PlayerState, ascent: Ascent): void {
  if (o.fatigue !== null) s.fatigue = Math.min(1, Math.max(0, o.fatigue));
  if (o.hands) {
    const [d, w] = o.hands === 'limpias' ? [0, 0] : o.hands === 'media' ? [0.6, 0.3] : [1, 0.8];
    s.dirt = [d, d];
    s.wound = [w, w];
    s.scar = [w * P.woundScar, w * P.woundScar];
    // Las vueltas, de acuerdo: si no, la marca de las vueltas pisa lo elegido.
    s.turns = o.hands === 'limpias' ? 0 : o.hands === 'media' ? P.turnsToRuin * 0.45 : P.turnsToRuin;
  }
  if (o.hour !== null) ascent.forcedTime = Math.min(1, Math.max(0, o.hour));
  if (o.noFatigue) {
    P.fatigueEnabled = false;
    devSession.noFatigue = true;
  }
}

// --- La foto: dónde estaba todo ---

const VERSION = 1;
const store = {
  get<T>(k: string): T | null {
    try {
      const raw = localStorage.getItem(k);
      return raw ? (JSON.parse(raw) as T) : null;
    } catch {
      return null;
    }
  },
  set(k: string, v: unknown): void {
    try {
      localStorage.setItem(k, JSON.stringify(v));
    } catch {
      /* sin almacenamiento: no pasa nada */
    }
  },
  del(k: string): void {
    try {
      localStorage.removeItem(k);
    } catch {
      /* ignorar */
    }
  },
};
const snapKey = (terrainName: string) => `happy.dev.snapshot.${terrainName}`;
const momentsKey = (terrainName: string) => `happy.dev.moments.${terrainName}`;

type V3 = { x: number; y: number; z: number };
export interface Snapshot {
  v: number;
  state: PlayerState;
  leash: LeashState;
  ascent: { maxHeight: number; drift: number; lastLanding: number; dawn?: SavedDawn };
  rock: { t: V3; q: V3 & { w: number }; lv: V3; av: V3 };
}

/** La foto de ahora; null en el final o volviendo a la piedra. */
export function takeSnapshot(s: PlayerState, leash: LeashState, ascent: Ascent, ph: Physics): Snapshot | null {
  if (ascent.phase !== 'climb' || leash.phase !== 'none') return null;
  const r = ph.rock;
  return structuredClone({
    v: VERSION,
    state: s,
    leash,
    ascent: { maxHeight: ascent.maxHeight, drift: ascent.drift, lastLanding: ascent.lastLanding, dawn: ascent.saveDawn() },
    rock: { t: r.translation(), q: r.rotation(), lv: r.linvel(), av: r.angvel() },
  });
}

function valid(snap: Snapshot | null): snap is Snapshot {
  const t = snap?.rock?.t;
  return snap?.v === VERSION && !!t && [t.x, t.y, t.z].every(Number.isFinite);
}

/** Pone la piedra y la subida como en la foto; devuelve jugador y correa. */
export function restoreSnapshot(snap: Snapshot, ph: Physics, ascent: Ascent): { state: PlayerState; leash: LeashState } {
  const r = ph.rock;
  r.setTranslation(snap.rock.t, true);
  r.setRotation(snap.rock.q, true);
  r.setLinvel(snap.rock.lv, true);
  r.setAngvel(snap.rock.av, true);
  updatePatch(ph, true);
  ascent.maxHeight = snap.ascent.maxHeight;
  ascent.drift = snap.ascent.drift;
  ascent.lastLanding = snap.ascent.lastLanding;
  ascent.restoreDawn(snap.ascent.dawn);
  // Sobre los valores de fábrica: si el estado ganó campos nuevos, arrancan bien.
  const c = structuredClone(snap);
  const state = Object.assign(createPlayerState(), c.state), leash = Object.assign(createLeash(), c.leash);
  // Subiendo, alejarse siempre apaga el mundo: una foto con esto apagado (sacada
  // mientras caía la piedra) lo dejaba así para siempre.
  if (!leash.enabled) armLeash(leash, state, ph);
  return { state, leash };
}

// La foto automática (se pisa cada 2 s).
export function saveSnapshot(terrainName: string, snap: Snapshot | null): void {
  if (snap) store.set(snapKey(terrainName), snap);
}
export function readSnapshot(terrainName: string): Snapshot | null {
  const snap = store.get<Snapshot>(snapKey(terrainName));
  return valid(snap) ? snap : null;
}
export function forgetSnapshot(terrainName: string): void {
  store.del(snapKey(terrainName));
}

// Momentos con nombre (se guardan a mano y quedan).
export interface Moment {
  name: string;
  at: number; // Date.now()
  snap: Snapshot;
}
export function listMoments(terrainName: string): Moment[] {
  const list = store.get<Moment[]>(momentsKey(terrainName));
  return Array.isArray(list) ? list.filter((m) => valid(m.snap)) : [];
}
export function addMoment(terrainName: string, name: string, snap: Snapshot): void {
  const list = listMoments(terrainName).filter((m) => m.name !== name);
  list.push({ name, at: Date.now(), snap });
  store.set(momentsKey(terrainName), list);
}
export function removeMoment(terrainName: string, name: string): void {
  store.set(momentsKey(terrainName), listMoments(terrainName).filter((m) => m.name !== name));
}

// Lo que se eligió por última vez en el selector.
const tweaksKey = 'happy.dev.tweaks';
export function savedTweaks(): DevTweaks {
  const t = store.get<Partial<DevTweaks>>(tweaksKey) ?? {};
  return { fatigue: t.fatigue ?? null, hands: t.hands ?? null, hour: t.hour ?? null, noFatigue: !!t.noFatigue, noLeash: !!t.noLeash };
}
export function saveTweaks(t: DevTweaks): void {
  store.set(tweaksKey, t);
}
