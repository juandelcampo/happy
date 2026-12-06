// Desprendimientos a lo largo del camino. La montaña no apunta: le es
// indiferente.
//
// - Pocos (5 o 6 por subida) y en lugares al azar, cada subida otros: donde
//   la cornisa pasa al pie de una pared de corte alta, lejos de los
//   rellanos y lejos uno de otro. Cada uno, una sola vez.
// - Siempre avisan: un crujido seco (la piedra que se raja con el sol),
//   piedritas que caen y un hilo de polvo, unos segundos antes.
// - Nunca pegan: las piedras que caen no chocan ni con el cuerpo ni con la
//   piedra, y solo caen si los dos están lejos de donde pegan.
// - Algunos se ven desde el rellano, descansando: caen en el tramo que sigue.
// - Nada aparece de la nada: todas las piedras, también las piedritas,
//   vienen rodando de más arriba de la barranca, de atrás de la cresta,
//   donde no se ven (ni desde la cornisa ni desde donde está el jugador),
//   pasan por el borde y caen. Espaciadas: de a una, separadas a lo ancho.
// - En los tramos empinados solo pasan (cruzan y siguen): una que quedara
//   ahí rodaría cuesta abajo por el camino.
// - Lo que queda en el camino se queda: las grandes no se mueven; las
//   medianas se pueden correr empujándolas con la piedra (pesan y frenan).
//
// La caída es una simulación propia contra la altura del terreno (la física
// de Rapier solo tiene suelo cerca de la piedra); al frenar, las que quedan
// pasan a ser cuerpos de Rapier. Sin dependencias de dibujo (rockfallView.ts).

import type RAPIER from '@dimforge/rapier3d-compat';
import { P } from '../config.ts';
import type { Physics } from '../physics.ts';
import { heightAt, terrain } from './terrain.ts';
import { nearArch, nearBridge, nearCut, nearOverhang, nearStair, nearTunnel } from './massif.ts';

type Role = 'big' | 'move' | 'pass' | 'grit';
type Trigger = 'landing' | 'approach' | 'behind';

interface Plan {
  /** Distancia a lo largo de la ruta (m). */
  s: number;
  trigger: Trigger;
  /** Rellano (índice) desde el que se ve, para 'landing'. */
  landing?: number;
  rocks: Role[];
}

/** Lo que cae, según la pendiente del tramo. */
const GENTLE: Role[][] = [['big', 'pass'], ['move', 'pass'], ['move'], ['move', 'pass', 'pass'], ['pass', 'grit']];
const STEEP: Role[][] = [['pass'], ['pass', 'pass'], ['pass', 'grit']];
const GENTLE_GRADE = Math.tan((12.5 * Math.PI) / 180);
const COUNT: [number, number] = [5, 6]; // por subida
const GAP = 110; // m de ruta entre uno y otro
const OFF_LANDING = 18; // m de ruta lejos del centro de un rellano

const SIZE: Record<Role, [number, number]> = {
  big: [1.05, 1.3],
  move: [0.6, 0.72],
  pass: [0.35, 0.55],
  grit: [0.1, 0.22],
};
const MOVE_MASS = 700; // kg: correrla con la piedra cuesta
const WARN = 3.2; // s de aviso
const SAFE = 9; // m: ni el cuerpo ni la piedra más cerca de donde pega
const ROLL_IN = 2.2; // m/s rodando hacia el borde desde atrás de la cresta
const BEHIND = 6; // m detrás de la cresta, si no se encuentra un lugar mejor (Site.back)
const G = 9.81;

export interface Site {
  plan: Plan;
  /** Punto de la ruta, hacia adentro (la pared) y a lo largo. */
  x: number;
  z: number;
  h: number;
  ix: number;
  iz: number;
  tx: number;
  tz: number;
  foot: number; // m hacia adentro donde empieza la pared
  src: number; // m hacia adentro de donde se desprende
  fired: boolean;
}

export interface FallingRock {
  id: number;
  role: Role;
  r: number;
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  q: [number, number, number, number]; // giro (x, y, z, w)
  delay: number; // s hasta soltarse
  site: Site;
  bounced: boolean;
  /** Ya pasó el borde de la barranca (de ahí cae con la velocidad de siempre). */
  lipped: boolean;
  stopAt: number; // 'big'/'move': a cuántos m hacia adentro del centro frena
  decel: number;
  still: number; // s casi quieta
  settled: boolean;
  body: RAPIER.RigidBody | null;
  /** Su lugar en FALLEN (para que el cuerpo la esquive). */
  obst: { x: number; z: number; r: number } | null;
  age: number;
  lastHit: number; // age del último golpe que sonó
}

export type FallSound =
  | { type: 'crack'; x: number; y: number; z: number }
  | { type: 'trickle'; x: number; y: number; z: number; n: number }
  | {
      type: 'hit';
      x: number;
      y: number;
      z: number;
      strength: number;
      size: number;
    };

export interface Dust {
  x: number; y: number; z: number;
  amount: number; // 0..1
  stream: boolean; // hilo de polvo que cae (aviso)
}

/** Lo que quedó en el camino, para que el cuerpo no lo atraviese (walk.ts). */
export const FALLEN: { x: number; z: number; r: number }[] = [];

export interface SavedFall {
  /** Los lugares de esta subida (sin esto, una partida vieja: se empieza de nuevo). */
  plans?: Plan[];
  fired: number[];
  rocks: {
    site: number;
    role: Role;
    r: number;
    x: number;
    y: number;
    z: number;
    q: [number, number, number, number];
  }[];
}

/** Un lugar de atrás de la cresta de donde puede venir una piedra sin que se vea. */
interface Spot {
  lateral: number;
  back: number;
}

interface Event {
  site: Site;
  t: number;
  /** Los escondites encontrados; se buscan de a poco durante el aviso. */
  spots: Spot[];
  search: Generator<void> | null;
}

/** ms por cuadro para buscar escondites. */
const SEARCH_MS = 2;
/** Hasta dónde detrás de la cresta (m). */
const SEARCH_BACK = 30;

function hash(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

export class Rockfall {
  readonly sites: Site[] = [];
  readonly rocks: FallingRock[] = [];
  sounds: FallSound[] = [];
  dust: Dust[] = [];
  private events: Event[] = [];
  /** Sonidos de lo que se disparó entre cuadros (salen en el próximo). */
  private queued: FallSound[] = [];
  private cum: number[] = [];
  private route: { x: number; z: number }[] = [];
  private nextId = 1;
  private playerS = 0;
  private findT = 0;
  private nearLanding = -1;
  private landingT = 0;
  /** Dónde está los ojos del jugador: lo que nace, nace donde él no ve. */
  private viewer: { x: number; y: number; z: number } | null = null;
  private landingS: number[] = [];

  /** `seed`: qué lugares elige (al azar si no se dice; las pruebas lo fijan). */
  constructor(seed = Math.random()) {
    const T = terrain();
    if (!T.route || !T.summit || T.name !== 'montaña') return;
    this.route = T.route;
    let s = 0;
    this.cum = [0];
    for (let i = 1; i < this.route.length; i++) {
      s += Math.hypot(this.route[i].x - this.route[i - 1].x, this.route[i].z - this.route[i - 1].z);
      this.cum.push(s);
    }
    this.landingS = T.landings.map((l) => this.cum[this.nearestIndex(l.x, l.z)]);
    this.pick(seed);
  }

  private nearestIndex(x: number, z: number): number {
    let bi = 0,
      bd = Infinity;
    for (let i = 0; i < this.route.length; i++) {
      const d = (this.route[i].x - x) ** 2 + (this.route[i].z - z) ** 2;
      if (d < bd) {
        bd = d;
        bi = i;
      }
    }
    return bi;
  }

  /** La pendiente de la ruta en `s` (subida por metro). */
  private gradeAt(s: number): number {
    const at = (q: number) => {
      const i = Math.max(
        0,
        Math.min(
          this.route.length - 1,
          this.cum.findIndex((c) => c >= q),
        ),
      );
      return heightAt(this.route[i].x, this.route[i].z);
    };
    return Math.abs(at(s + 5) - at(s - 5)) / 10;
  }

  /** Elige los lugares de esta subida. */
  private pick(seed: number): void {
    this.sites.length = 0;
    const T = terrain();
    if (!this.route.length || !T.summit) return;
    let k = 0;
    const rnd = () => hash(seed * 917.3 + ++k * 1.618);
    const total = this.cum[this.cum.length - 1];
    const want = COUNT[0] + Math.floor(rnd() * (COUNT[1] - COUNT[0] + 1));
    // Al azar y de a uno: a veces los primeros quedan mal repartidos y no
    // entran los que faltan; entonces, otra tirada (y se queda la mejor).
    let best: Site[] = [];
    for (let attempt = 0; attempt < 8 && best.length < COUNT[0]; attempt++) {
      this.sites.length = 0;
      for (let tries = 0; tries < 600 && this.sites.length < want; tries++) {
        const s = 50 + rnd() * (total - 90);
        if (this.sites.some((o) => Math.abs(o.plan.s - s) < GAP)) continue;
        if (this.landingS.some((ls) => Math.abs(ls - s) < OFF_LANDING)) continue;
        // El rellano de antes, si está cerca: desde ahí se ve caer.
        let landing = -1;
        this.landingS.forEach((ls, i) => {
          if (s - ls > OFF_LANDING && s - ls < 45) landing = i;
        });
        const sets = this.gradeAt(s) < GENTLE_GRADE ? GENTLE : STEEP;
        const rocks = sets[Math.floor(rnd() * sets.length)];
        // Siempre hay alguno que cae al acercarse.
        const approach = !this.sites.some((o) => o.plan.trigger === 'approach');
        const trigger: Trigger = landing >= 0 && !approach && rnd() < 0.7 ? 'landing' : !approach && rnd() < 0.3 ? 'behind' : 'approach';
        const plan: Plan = {
          s,
          trigger,
          rocks,
          ...(trigger === 'landing' ? { landing } : {}),
        };
        const site = this.buildSite(plan, T.summit.x, T.summit.z);
        if (!site || !this.hiddenBack(site, 0, 1).found) continue;
        this.sites.push(site);
      }
      if (this.sites.length > best.length) best = this.sites.slice();
    }
    this.sites.length = 0;
    this.sites.push(...best);
    this.sites.sort((a, b) => a.plan.s - b.plan.s);
  }

  /** Los lugares de antes (al recuperar una partida). */
  private usePlans(plans: Plan[]): void {
    const T = terrain();
    this.sites.length = 0;
    if (!T.summit) return;
    for (const plan of plans) {
      const site = this.buildSite(plan, T.summit.x, T.summit.z);
      if (site) this.sites.push(site);
    }
  }

  private buildSite(plan: Plan, cx: number, cz: number): Site | null {
    const i = this.cum.findIndex((c) => c >= plan.s);
    if (i < 1 || i >= this.route.length - 1) return null;
    const p = this.route[i];
    // Ni en el puente (la pared queda lejos), la escalera, bajo la roca que cuelga ni en un corte.
    if (nearBridge(p.x, p.z, 12) || nearStair(p.x, p.z, 10) || nearOverhang(p.x, p.z, 12) || nearArch(p.x, p.z, 10) || nearTunnel(p.x, p.z, 10) || nearCut(p.x, p.z)) return null;
    const a = this.route[i - 1], b = this.route[i + 1];
    let tx = b.x - a.x, tz = b.z - a.z;
    const tl = Math.hypot(tx, tz) || 1;
    tx /= tl;
    tz /= tl;
    // Hacia adentro: hacia el eje de la montaña, sin lo que va a lo largo.
    let ix = cx - p.x, iz = cz - p.z;
    const along = ix * tx + iz * tz;
    ix -= tx * along;
    iz -= tz * along;
    const il = Math.hypot(ix, iz) || 1;
    ix /= il;
    iz /= il;
    const h = heightAt(p.x, p.z);
    let foot = -1, src = -1;
    for (let d = 2; d <= 24; d += 0.25) {
      const dh = heightAt(p.x + ix * d, p.z + iz * d) - h;
      if (foot < 0 && dh > 1.2) foot = d;
      if (foot > 0 && dh > 11) {
        src = d;
        break;
      }
    }
    // La pared, ni pegada al camino (no queda lugar para lo que cae) ni lejos.
    if (foot <= 4 || src < 0 || src - foot > 10) return null;
    // Ni en un zigzag (el gran muro): desde el tramo de arriba se ve nacer la
    // piedra y nunca encuentra de dónde caer.
    for (let j = 0; j < this.route.length; j++)
      if (Math.abs(this.cum[j] - this.cum[i]) > 60 && Math.hypot(this.route[j].x - p.x, this.route[j].z - p.z) < 30) return null;
    // Del otro lado, abierto (una cornisa): en un corredor entre dos paredes
    // no hay afuera adonde dejar libre.
    // Y que siga bajando: lo que cruza tiene que poder irse (en los cañones
    // del macizo, a unos metros, sube la otra pared).
    for (const d of [1, 4, 8, 12]) if (heightAt(p.x - ix * (foot + d), p.z - iz * (foot + d)) - h > (d === 12 ? -0.5 : 2)) return null;
    return { plan, x: p.x, z: p.z, h, ix, iz, tx, tz, foot, src, fired: false };
  }

  /** Vuelve a empezar (subida nueva): saca todo lo que cayó y elige otros lugares. */
  reset(ph: Physics, seed = Math.random()): void {
    this.clear(ph);
    this.pick(seed);
  }

  private clear(ph: Physics): void {
    for (const r of this.rocks) if (r.body) ph.world.removeRigidBody(r.body);
    this.rocks.length = 0;
    this.events.length = 0;
    FALLEN.length = 0;
    for (const s of this.sites) s.fired = false;
    this.landingT = 0;
    this.nearLanding = -1;
  }

  save(): SavedFall {
    return {
      plans: this.sites.map((s) => s.plan),
      fired: this.sites.flatMap((s, i) => (s.fired ? [i] : [])),
      rocks: this.rocks
        .filter((r) => r.settled && r.role !== 'grit')
        .map((r) => {
          const t = r.body?.translation() ?? r;
          return {
            site: this.sites.indexOf(r.site),
            role: r.role,
            r: r.r,
            x: t.x,
            y: t.y,
            z: t.z,
            q: r.q,
          };
        }),
    };
  }

  restore(saved: SavedFall | undefined, ph: Physics): void {
    this.clear(ph);
    if (!saved?.plans) {
      this.pick(Math.random());
      return;
    }
    this.usePlans(saved.plans);
    for (const i of saved.fired) if (this.sites[i]) this.sites[i].fired = true;
    for (const o of saved.rocks) {
      const site = this.sites[o.site];
      if (!site) continue;
      const r = this.makeRock(site, o.role, o.r, 0);
      Object.assign(r, {
        x: o.x,
        y: o.y,
        z: o.z,
        q: [...o.q] as FallingRock['q'],
        vx: 0,
        vy: 0,
        vz: 0,
        bounced: true,
      });
      this.settle(r, ph);
    }
  }

  /** Desarrollo: el desprendimiento más cercano, ahora (aunque ya haya caído). */
  fireNearest(x: number, z: number): void {
    let best: Site | null = null, bd = Infinity;
    for (const s of this.sites) {
      const d = Math.hypot(s.x - x, s.z - z);
      if (d < bd) { bd = d; best = s; }
    }
    if (best) this.fire(best);
  }

  private fire(site: Site): void {
    site.fired = true;
    const spots: Spot[] = [];
    const tall = Math.max(...site.plan.rocks.map((r) => SIZE[r][1])) * 1.85 + 0.4;
    this.events.push({
      site,
      t: 0,
      spots,
      search: this.searchSpots(site, tall, spots),
    });
    const top = this.srcPoint(site, 0);
    this.queued.push({ type: 'crack', ...top });
  }

  /** Los ojos que no tienen que ver nacer una piedra: la cornisa y el jugador. */
  private eyesFor(site: Site): { x: number; y: number; z: number }[] {
    const eyes = [-15, 0, 15].map((L) => {
      const ex = site.x - site.ix * 3 + site.tx * L,
        ez = site.z - site.iz * 3 + site.tz * L;
      return { x: ex, y: heightAt(ex, ez) + 1.7, z: ez };
    });
    const v = this.viewer;
    if (v && Math.hypot(v.x - site.x, v.z - site.z) < 150) eyes.push(v);
    return eyes;
  }

  /** ¿Ninguno de los ojos ve el punto? (Se mira desde el punto hacia el ojo: lo que tapa suele estar cerca.) */
  private unseen(eyes: { x: number; y: number; z: number }[], x: number, y: number, z: number): boolean {
    return eyes.every((e) => {
      const n = Math.max(24, Math.ceil(Math.hypot(x - e.x, z - e.z) / 1.2));
      for (let i = n - 1; i > 0; i--) {
        const f = i / n;
        if (heightAt(e.x + (x - e.x) * f, e.z + (z - e.z) * f) > e.y + (y - e.y) * f) return true;
      }
      return false;
    });
  }

  /** Busca escondites a lo ancho, lo más cerca de la cresta que se pueda; de a uno por paso. */
  private *searchSpots(site: Site, top: number, out: Spot[]): Generator<void> {
    const eyes = this.eyesFor(site);
    for (const l of [0, 2.5, -2.5, 4.5, -4.5, 1.2, -1.2, 3.5, -3.5]) {
      const crest = this.srcPoint(site, l).y;
      for (let b = 2; b <= SEARCH_BACK; b += 1) {
        yield;
        const p = this.srcPoint(site, l, b);
        if (p.y >= crest - 3 && this.unseen(eyes, p.x, p.y + top, p.z)) {
          out.push({ lateral: l, back: b });
          break;
        }
      }
    }
  }

  /**
   * De dónde viene rodando una piedra (m detrás de la cresta): lo más cerca
   * que no se vea desde la cornisa (a la altura de los ojos, de un lado, del
   * medio y del otro; con lo alta que es la piedra) y que no esté más bajo
   * que la cresta (si no, rodaría para atrás).
   */
  private hiddenBack(site: Site, lateral: number, top: number): { back: number; climb: number; found: boolean } {
    const crest = this.srcPoint(site, lateral).y;
    const eyes = this.eyesFor(site);
    const unseen = (x: number, y: number, z: number) => this.unseen(eyes, x, y, z);
    for (let b = 2; b <= 12; b += 0.5) {
      const p = this.srcPoint(site, lateral, b);
      if (p.y >= crest - 0.3 && unseen(p.x, p.y + top, p.z)) return { back: b, climb: 0, found: true };
    }
    // Detrás hay una loma (baja): de atrás de ella, con el envión para subirla.
    for (let b = 2; b <= 12; b += 0.5) {
      const p = this.srcPoint(site, lateral, b);
      if (unseen(p.x, p.y + top, p.z)) return { back: b, climb: crest - p.y, found: true };
    }
    return { back: BEHIND, climb: 0, found: false };
  }

  private srcPoint(site: Site, lateral: number, back = 0): { x: number; y: number; z: number } {
    const x = site.x + site.ix * (site.src + back) + site.tx * lateral;
    const z = site.z + site.iz * (site.src + back) + site.tz * lateral;
    return { x, y: heightAt(x, z), z };
  }

  private makeRock(site: Site, role: Role, r: number, delay: number): FallingRock {
    const id = this.nextId++;
    const rock: FallingRock = {
      id, role, r, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, q: [0, 0, 0, 1], delay, site,
      bounced: false, lipped: false, stopAt: 0, decel: 0, still: 0, settled: false, body: null, obst: null, age: 0, lastHit: -1,
    };
    this.rocks.push(rock);
    return rock;
  }

  private launch(site: Site, role: Role, k: number, delay: number, spots: Spot[]): void {
    // Sin escondite (todavía, o ninguno: el jugador ve todo), no cae.
    if (!spots.length) return;
    const [r0, r1] = SIZE[role];
    const r = r0 + (r1 - r0) * hash(this.nextId * 3.1 + k);
    const rock = this.makeRock(site, role, r, delay);
    // De un escondite de atrás de la cresta (cada una del suyo, si hay; a lo
    // sumo ±4,5 m a lo ancho, lejos del jugador: SAFE), apenas corrida.
    const spot = spots[Math.floor(hash(this.nextId * 7.7 + k) * spots.length)];
    const lateral = spot.lateral + (hash(this.nextId * 3.9 + k) - 0.5) * 0.6;
    const p = this.srcPoint(site, lateral, spot.back);
    rock.x = p.x;
    rock.z = p.z;
    rock.y = heightAt(rock.x, rock.z) + r * 0.85;
    const out = role === 'grit' ? 0.6 + hash(rock.id) : 1 + 0.8 * hash(rock.id + 0.5);
    rock.vx = -site.ix * out + site.tx * (hash(rock.id + 2) - 0.5) * 0.6;
    rock.vz = -site.iz * out + site.tz * (hash(rock.id + 2) - 0.5) * 0.6;
    rock.vy = 0.4;
    // Las que quedan frenan entre el centro de la cornisa y la pared.
    rock.stopAt = site.foot - 2.2 - r - hash(rock.id + 4) * 1.2;
    const yaw = hash(rock.id + 9) * Math.PI * 2;
    rock.q = [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)];
  }

  /**
   * Por cuadro. `player`: los pies; `rock`: la piedra del jugador; `still`:
   * s que lleva quieto (descansando).
   */
  update(dt: number, ph: Physics, player: { x: number; z: number }, rock: { x: number; z: number }, landing: number): void {
    this.sounds = this.queued;
    this.queued = [];
    this.dust = [];
    if (!this.sites.length) return;
    this.viewer = {
      x: player.x,
      y: heightAt(player.x, player.z) + 1.7,
      z: player.z,
    };
    if (P.rockfall) this.triggers(dt, player, rock, landing);

    for (const e of this.events) {
      // Los escondites, de a poco.
      if (e.search) {
        const t0 = performance.now();
        while (performance.now() - t0 < SEARCH_MS) {
          if (e.search.next().done) {
            e.search = null;
            break;
          }
        }
      }
      const before = e.t;
      e.t += dt;
      const site = e.site;
      // Aviso: piedritas que se escurren y un hilo de polvo por la pared.
      if (e.t < WARN) {
        if (Math.floor(before / 0.45) !== Math.floor(e.t / 0.45)) {
          const lat = (hash(e.t * 13.3) - 0.5) * 3;
          const p = this.srcPoint(site, lat);
          this.dust.push({ ...p, amount: 0.3 + e.t / WARN * 0.5, stream: true });
          this.sounds.push({ type: 'trickle', ...p, n: 2 + Math.floor(e.t * 1.5) });
          if (e.t > 0.8) this.launch(site, 'grit', e.t, 0, e.spots);
        }
      } else if (before < WARN) {
        // Se suelta: lo que estaba previsto, de a una.
        // De a una, con aire entre una y otra.
        site.plan.rocks.forEach((role, k) => this.launch(site, role, k, k * (1.4 + 1.2 * hash(k + site.plan.s)), e.spots));
        for (let k = 0; k < 2; k++) this.launch(site, 'grit', k + 10, 0.3 * k, e.spots);
      }
    }
    this.events = this.events.filter((e) => e.t < WARN + 1);

    for (const r of this.rocks) {
      if (r.settled) continue;
      if (r.delay > 0) {
        r.delay -= dt;
        continue;
      }
      r.age += dt;
      const n = Math.max(1, Math.ceil(dt / (1 / 120)));
      for (let i = 0; i < n; i++) this.step(r, dt / n);
      if (r.still > 0.4 || r.age > 25) this.settle(r, ph);
    }
    // Las que se fueron por el borde de afuera, ya debajo de la cornisa, no
    // se ven más: se sacan (si no, siguen saltando montaña abajo).
    for (let i = this.rocks.length - 1; i >= 0; i--) {
      const r = this.rocks[i];
      if (r.body || r.delay > 0) continue;
      const s = r.site;
      const inward = (r.x - s.x) * s.ix + (r.z - s.z) * s.iz;
      if (inward < -9 && r.y < s.h - 2.5) this.rocks.splice(i, 1);
    }
    // Las piedritas del aviso no quedan para siempre.
    for (let i = this.rocks.length - 1; i >= 0; i--) {
      const r = this.rocks[i];
      if (r.role === 'grit' && r.settled && r.age > 40) this.rocks.splice(i, 1);
      else if (r.settled) r.age += dt;
    }
    this.keepBodies(ph);
  }

  private triggers(dt: number, player: { x: number; z: number }, rock: { x: number; z: number }, landing: number): void {
    // Dónde va el jugador a lo largo de la ruta (cada tanto alcanza).
    this.findT -= dt;
    if (this.findT <= 0) {
      this.findT = 0.25;
      let bi = 0, bd = Infinity;
      for (let i = 0; i < this.route.length; i++) {
        const d = (this.route[i].x - player.x) ** 2 + (this.route[i].z - player.z) ** 2;
        if (d < bd) { bd = d; bi = i; }
      }
      this.playerS = Math.sqrt(bd) < 20 ? this.cum[bi] : -1e9;
    }
    // Descansando en un rellano (cerca de su centro, un rato).
    const T = terrain();
    const L = landing >= 0 ? T.landings[landing] : null;
    const onIt = !!L && Math.hypot(L.x - player.x, L.z - player.z) < 10;
    if (onIt && this.nearLanding === landing) this.landingT += dt;
    else this.landingT = 0;
    this.nearLanding = onIt ? landing : -1;

    for (const site of this.sites) {
      if (site.fired) continue;
      const ahead = site.plan.s - this.playerS;
      // Lejos a lo largo de la cornisa: lo que cae la cruza de lado a lado.
      const close = (q: { x: number; z: number }) =>
        Math.abs((q.x - site.x) * site.tx + (q.z - site.z) * site.tz) < SAFE && Math.hypot(q.x - site.x, q.z - site.z) < 30;
      if (close(player) || close(rock)) continue;
      const p = site.plan;
      const fromLanding = p.trigger === 'landing' && p.landing === landing && this.landingT > 4;
      // Desde el rellano o, si no se paró ahí, al acercarse.
      const near = (p.trigger === 'approach' || p.trigger === 'landing') && ahead > 10 && ahead < (p.trigger === 'landing' ? 18 : 26);
      const behind = p.trigger === 'behind' && ahead < -12 && ahead > -24;
      if (fromLanding || near || behind) this.fire(site);
    }
  }

  private step(r: FallingRock, dt: number): void {
    const site = r.site;
    // Desde atrás de la cresta viene rodando pegada al suelo hacia el borde
    // (sin que una loma o un pozo la frenen); al pasarlo, cae como lo que se
    // desprende de ahí.
    if (!r.lipped) {
      const inward = (r.x - site.x) * site.ix + (r.z - site.z) * site.iz;
      if (inward >= site.src) {
        // Lejos detrás de la cresta (no se ve) viene más rápido; cerca del borde, a su paso.
        const v = (r.role === 'grit' ? 1.6 : ROLL_IN) + 0.6 * hash(r.id + 3.3) + Math.max(0, inward - site.src - 3) * 0.8;
        r.vx = -site.ix * v;
        r.vz = -site.iz * v;
        r.x += r.vx * dt;
        r.z += r.vz * dt;
        r.y = heightAt(r.x, r.z) + r.r * 0.85;
        r.vy = 0;
        r.still = 0;
        this.spin(r, dt);
        return;
      }
      r.lipped = true;
      {
        const out = r.role === 'grit' ? 0.6 + hash(r.id) : 1 + 0.8 * hash(r.id + 0.5);
        r.vx = -site.ix * out + site.tx * (hash(r.id + 2) - 0.5) * 0.6;
        r.vz = -site.iz * out + site.tz * (hash(r.id + 2) - 0.5) * 0.6;
        r.vy = 0.4;
      }
    }
    // Las que quedan, ya en la cornisa: ruedan hacia afuera frenando, pegadas
    // al suelo, sin que la pendiente de la ruta se las lleve.
    if (r.bounced && (r.role === 'big' || r.role === 'move') && r.vy <= 0) {
      const g0 = heightAt(r.x, r.z) + r.r * 0.85;
      if (r.y - g0 < 0.05) {
        const hv = Math.hypot(r.vx, r.vz);
        const k = hv > 1e-6 ? Math.max(0, hv - r.decel * dt) / hv : 0;
        r.vx *= k;
        r.vz *= k;
        r.x += r.vx * dt;
        r.z += r.vz * dt;
        r.y = heightAt(r.x, r.z) + r.r * 0.85;
        r.vy = 0;
        r.still = hv < 0.12 ? r.still + dt : 0;
        this.spin(r, dt);
        return;
      }
    }
    r.vy -= G * dt;
    r.x += r.vx * dt;
    r.y += r.vy * dt;
    r.z += r.vz * dt;
    const g = heightAt(r.x, r.z);
    const pen = g + r.r * 0.85 - r.y;
    const inward = (r.x - site.x) * site.ix + (r.z - site.z) * site.iz;
    const onLedge = inward < site.foot + 0.5;
    if (pen > 0) {
      r.y += pen;
      // Normal del suelo.
      const e = 0.35;
      const nx = heightAt(r.x - e, r.z) - heightAt(r.x + e, r.z);
      const nz = heightAt(r.x, r.z - e) - heightAt(r.x, r.z + e);
      const nl = Math.hypot(nx, 2 * e, nz);
      const n = [nx / nl, (2 * e) / nl, nz / nl];
      const vn = r.vx * n[0] + r.vy * n[1] + r.vz * n[2];
      if (vn < 0) {
        const hard = -vn;
        const bounce = hard > 2.2 ? (r.role === 'big' ? 0.18 : 0.3) : 0;
        r.vx -= (1 + bounce) * vn * n[0];
        r.vy -= (1 + bounce) * vn * n[1];
        r.vz -= (1 + bounce) * vn * n[2];
        if (hard > 1.6 && r.age - r.lastHit > 0.15) {
          r.lastHit = r.age;
          this.sounds.push({
            type: 'hit',
            x: r.x,
            y: g,
            z: r.z,
            strength: Math.min(1, hard / 9),
            size: r.r,
          });
          if (r.role !== 'grit')
            this.dust.push({
              x: r.x,
              y: g,
              z: r.z,
              amount: Math.min(1, hard / 8) * Math.min(1, r.r),
              stream: false,
            });
        }
      }
      // Al pie de la pared: lo que cayó sale hacia la cornisa.
      if (!r.bounced && onLedge) {
        r.bounced = true;
        const outV = r.role === 'pass' ? 5.5 + hash(r.id) * 1.5 : r.role === 'grit' ? 0.6 + hash(r.id) : 0;
        if (r.role === 'big' || r.role === 'move') {
          // Frenan donde se eligió: rodando, cada vez más despacio.
          const dist = Math.max(0.5, inward - r.stopAt);
          r.decel = 2.6;
          const v = Math.sqrt(2 * r.decel * dist);
          r.vx = -site.ix * v + site.tx * (hash(r.id + 6) - 0.5) * 0.4;
          r.vz = -site.iz * v + site.tz * (hash(r.id + 6) - 0.5) * 0.4;
        } else {
          r.vx = -site.ix * outV + site.tx * (hash(r.id + 6) - 0.5);
          r.vz = -site.iz * outV + site.tz * (hash(r.id + 6) - 0.5);
        }
      }
      // Rodando: roce. Las que quedan frenan a propósito; las demás siguen.
      const hv = Math.hypot(r.vx, r.vz);
      const dec = r.bounced && (r.role === 'big' || r.role === 'move') ? r.decel : r.role === 'grit' ? 3.5 : 0.7;
      if (hv > 1e-6) {
        const k = Math.max(0, hv - dec * dt) / hv;
        r.vx *= k;
        r.vz *= k;
      }
      if (r.vy < 0 && hv < 0.12) r.vy = 0;
      r.still = hv < 0.12 && Math.abs(r.vy) < 0.3 ? r.still + dt : 0;
    } else {
      r.still = 0;
    }
    this.spin(r, dt);
  }

  /** Gira con lo que rueda. */
  private spin(r: FallingRock, dt: number): void {
    const hv = Math.hypot(r.vx, r.vz);
    if (hv > 1e-4) {
      const ang = (hv / r.r) * dt;
      // Eje: horizontal, perpendicular a la marcha.
      const ax = r.vz / hv, az = -r.vx / hv;
      const s = Math.sin(ang / 2), c = Math.cos(ang / 2);
      const [x, y, z, w] = r.q;
      const qa = [ax * s, 0, az * s, c];
      r.q = [
        qa[3] * x + qa[0] * w + qa[1] * z - qa[2] * y,
        qa[3] * y - qa[0] * z + qa[1] * w + qa[2] * x,
        qa[3] * z + qa[0] * y - qa[1] * x + qa[2] * w,
        qa[3] * w - qa[0] * x - qa[1] * y - qa[2] * z,
      ];
    }
  }

  /** Frenó: las que quedan en el camino pasan a ser cuerpos de la física. */
  private settle(r: FallingRock, ph: Physics): void {
    r.settled = true;
    r.age = 0;
    r.vx = r.vy = r.vz = 0;
    r.y = heightAt(r.x, r.z) + r.r * 0.8;
    if (r.role === 'grit') return;
    // Solo estorba lo que quedó en la cornisa; lo que se fue ladera abajo se ve y nada más.
    const site = r.site;
    const inward = (r.x - site.x) * site.ix + (r.z - site.z) * site.iz;
    const along = (r.x - site.x) * site.tx + (r.z - site.z) * site.tz;
    if (inward < -8 || inward > site.foot + 1 || Math.abs(along) > 30 || Math.abs(r.y - r.r * 0.8 - site.h) > 4) return;
    // Sobre la piedra del jugador no: quedaría adentro (nunca debería pasar).
    const t = ph.rock.translation();
    if (Math.hypot(t.x - r.x, t.z - r.z) < r.r + 1.4) return;
    const R = ph.R;
    if (r.role === 'big') {
      r.body = ph.world.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(r.x, r.y, r.z));
      ph.world.createCollider(R.ColliderDesc.ball(r.r).setFriction(0.8).setRestitution(0.05), r.body);
    } else {
      // Se corre arrastrándola, no rodando: sin giro, con roce.
      r.body = ph.world.createRigidBody(
        R.RigidBodyDesc.dynamic().setTranslation(r.x, r.y, r.z).lockRotations().setLinearDamping(0.8).setCanSleep(true),
      );
      ph.world.createCollider(R.ColliderDesc.ball(r.r).setMass(r.role === 'move' ? MOVE_MASS : 2600 * r.r ** 3).setFriction(0.9).setRestitution(0.02), r.body);
    }
    r.obst = { x: r.x, z: r.z, r: r.r };
    FALLEN.push(r.obst);
  }

  /**
   * Las que se pueden correr solo son cuerpos libres cerca de la piedra (donde
   * hay suelo en la física); lejos, quedan fijas donde están.
   */
  private keepBodies(ph: Physics): void {
    const R = ph.R;
    for (const r of this.rocks) {
      if (!r.body) continue;
      const t = r.body.translation();
      if (r.role !== 'big') {
        const inPatch = Math.abs(t.x - ph.patch.cx) < 56 && Math.abs(t.z - ph.patch.cz) < 56;
        const fixed = r.body.bodyType() === R.RigidBodyType.Fixed;
        if (inPatch === fixed) r.body.setBodyType(inPatch ? R.RigidBodyType.Dynamic : R.RigidBodyType.Fixed, true);
        // Si se cayó del suelo (no debería), vuelve arriba.
        if (t.y < heightAt(t.x, t.z) - 1) r.body.setTranslation({ x: t.x, y: heightAt(t.x, t.z) + r.r, z: t.z }, true);
      }
      r.x = t.x;
      r.y = t.y;
      r.z = t.z;
      if (r.obst) {
        r.obst.x = t.x;
        r.obst.z = t.z;
      }
    }
  }
}
