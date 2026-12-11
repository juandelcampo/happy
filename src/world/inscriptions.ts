// Inscripciones a lo largo de la subida: lo que dejaron otros que subieron
// antes. Todas como la primera: grabadas en griego (proyectadas sobre la
// superficie) en una roca del modelo de laja, y gastadas: de cerca se leen,
// de lejos casi no se ven. Cómo se ve lo tallado (letras a mano,
// desconchados, grietas, desgaste) es igual para todas y está en carving.ts:
// acá solo va el texto y cuánto está gastada cada una. Mirando una de cerca, abajo aparece lo que dice.
//
// - Al comienzo, en la roca grande junto a la partida.
// - En los rellanos: frases sueltas (PHRASES), cada roca puesta de otra
//   manera (parada, enterrada, dada vuelta, volcada, inclinada...).
// - Sobre las nubes: la firma de uno que llegó alto.
// - Junto al cartel: un grafiti de hoy, en aerosol. PROVISORIO: el texto está
//   por decidir.

import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { DecalGeometry } from 'three/examples/jsm/geometries/DecalGeometry.js';
import type { Physics } from '../physics.ts';
import { accelerateRaycast } from './fastRaycast.ts';
import { boulderCenterY, heightAt, terrain } from './terrain.ts';
import { slabModel } from './scene.ts';
import { L, t, type Text } from '../i18n.ts';
import { carvedText } from './carvedTexture.ts';

/** Piedras paradas agregadas acá: al caminar no se atraviesan (walk.ts). */
export const BLOCKERS: { x: number; z: number; r: number }[] = [];

interface Inscription {
  at: THREE.Vector3; // centro de lo grabado (mundo)
  normal: THREE.Vector3; // hacia dónde mira
  subtitle: Text | string;
}

// ---------------------------------------------------------------------------
// Texturas de lo grabado

/** Gasta lo dibujado: le saca tinta con ruido (más en los bordes). */
function erode(ctx: CanvasRenderingContext2D, w: number, h: number, amount: number): void {
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4 + 3;
      if (d[i] === 0) continue;
      const n = Math.sin(x * 0.11 + Math.sin(y * 0.07) * 3) * Math.sin(y * 0.13 + x * 0.02) * 0.5 + 0.5;
      const grain = Math.random();
      d[i] = Math.max(0, d[i] * (1 - amount * (0.6 * n + 0.4 * grain)));
    }
  ctx.putImageData(img, 0, 0);
}

/** La del comienzo. Lo que se lee abajo al mirarla: la frase del meme. */
const GREEK_SUBTITLE = L(
  'Ah, mierda. Acá vamos de nuevo. El peor lugar del mundo: la tierra de las piedras de Loma Rodante.',
  'Ah shit, here we go again. Worst place in the world. Rolling heights, boulder country.',
);

const GREEK = ['ΕΣ ΚΟΡΑΚΑΣ · ΑΥΘΙΣ ΑΥ ΠΑΛΙΝ', 'ΚΑΚΙΣΤΟΣ ΤΩΝ ΤΟΠΩΝ', 'ΚΥΛΙΝΔΟΜΕΝΑ ΥΨΗ · ΧΩΡΑ ΛΑΩΝ'];

/** Mayúsculas griegas talladas a mano y gastadas (el estilo, en carving.ts). */
function greekTexture(lines: string[], wear: number): THREE.CanvasTexture {
  return carvedText(lines, wear);
}

/**
 * Cómo quedó puesta cada roca:
 * - `upright`: parada, como una estela.
 * - `leaning`: parada pero echada para atrás.
 * - `inverted`: dada vuelta (la tallaron y alguien la dio vuelta): el texto
 *   queda cabeza abajo.
 * - `fallen`: volcada de costado: el texto corre de arriba abajo.
 * - `buried`: enterrada acostada, se lee la cara de arriba.
 * - `sunk`: parada pero hundida: el último renglón queda bajo tierra.
 */
type Pose = 'upright' | 'leaning' | 'inverted' | 'fallen' | 'buried' | 'sunk';

/**
 * Frases sueltas en los rellanos, de los que pasaron antes. `at`: índice de la
 * ruta (el medio de un rellano, que es plano y donde uno se para). `greek`: lo
 * grabado. `sub`: lo que dice (abajo, al mirarla). `size`: tamaño de la roca.
 */
const PHRASES: { at: number; greek: string[]; sub: Text; pose: Pose; size: number; wear: number; seed: number }[] = [
  {
    at: 17,
    greek: ['ΑΦΕΣ ΠΑΣΑΝ ΕΛΠΙΔΑ', 'Ω ΣΥ Ο ΩΘΩΝ'],
    sub: L('Abandona toda esperanza, tú que empujas.', 'Abandon all hope, ye who push.'),
    pose: 'upright',
    size: 1,
    wear: 0.42,
    seed: 11,
  },
  {
    at: 159,
    greek: ['ΜΑΚΡΑ Η ΟΔΟΣ ΠΡΟΣ ΤΗΝ ΚΟΡΥΦΗΝ', 'ΕΙ ΒΟΥΛΕΙ ΚΥΛΙΕΙΝ ΤΟΝ ΛΙΘΟΝ'],
    sub: L('Es un largo camino a la cima si querés rock and roll.', "It's a long way to the top if you wanna rock and roll."),
    pose: 'buried',
    size: 1.1,
    wear: 0.3,
    seed: 13,
  },
  {
    at: 206,
    greek: ['ΟΥΤΟΣ Ο ΛΙΘΟΣ', 'ΟΥ ΣΟΣ ΕΣΤΙΝ'],
    sub: L('Esta no es tu piedra.', 'This is not your stone.'),
    pose: 'upright',
    size: 1,
    wear: 0.36,
    seed: 37,
  },
  {
    at: 273, // el pueblo
    greek: ['ΒΟΥΛΟΙΜΗΝ ΑΝ', 'ΜΗ ΩΘΕΙΝ'],
    sub: L('Preferiría no empujar.', 'I would prefer not to push.'),
    pose: 'inverted',
    size: 0.95,
    wear: 0.35,
    seed: 17,
  },
  {
    at: 364, // la escalera
    greek: ['ΠΩΣ ΕΧΕΙΣ', 'ΜΟΝΟΣ ΩΝ;'],
    sub: L('¿Qué se siente estar solo?', 'What does it feel like being on your own?'),
    pose: 'fallen',
    size: 1,
    wear: 0.38,
    seed: 19,
  },
  {
    // Odisea XI, 599-600: Sísifo, en el original.
    at: 731, // el gran muro
    greek: ['ΚΑΤΑ Δ’ ΙΔΡΩΣ ΕΡΡΕΕΝ ΕΚ ΜΕΛΕΩΝ', 'ΚΟΝΙΗ Δ’ ΕΚ ΚΡΑΤΟΣ ΟΡΩΡΕΙ'],
    sub: L(
      'El sudor le corría de los miembros y el polvo se levantaba sobre su cabeza.',
      'The sweat poured from his limbs, and the dust rose above his head.',
    ),
    pose: 'leaning',
    size: 1.2,
    wear: 0.45,
    seed: 23,
  },
  {
    at: 831, // la meseta
    greek: ['ΟΙ ΛΙΘΟΙ ΧΩΡΑ ΕΙΣΙΝ', 'Η ΔΕ ΧΩΡΑ ΑΠΑΤΗ'],
    sub: L('Las piedras son espacio, y el espacio es ilusión.', 'Rocks are space, and space is illusion.'),
    pose: 'sunk',
    size: 1.1,
    wear: 0.4,
    seed: 29,
  },
  {
    at: 993, // la salida
    greek: ['ΟΥ ΠΟΙ ΒΑΔΙΖΕΙΣ', 'ΑΛΛΑ ΤΙ ΠΡΑΤΤΕΙΣ'],
    sub: L('No vas a ningún lado. Estás haciendo algo.', 'You are not going somewhere. You are doing something.'),
    pose: 'buried',
    size: 1,
    wear: 0.33,
    seed: 31,
  },
];

/**
 * Las frases talladas en las columnas de la montaña del juego (Juan,
 * 2026-12-07): la clave es la de `carve` en propPlaces.ts.
 * `verse`: texto largo, en una cara cuadrada y con arena en los surcos.
 */
const CARVED: Record<string, { greek: string[]; sub: Text; wear: number; verse?: boolean }> = {
  // La invocación del anillo del principio, un verso por columna (el texto es
  // de Juan). Con arena clara en
  // los surcos: en hueco oscuro no se veían sobre estas columnas casi negras.
  call1: {
    greek: ['Ω ΣΥ Ο ΕΙΚΗ', 'ΠΛΑΝΩΜΕΝΟΣ ΔΙΑ', 'ΝΥΚΤΟΣ ΑΙΩΝΙΑΣ', 'ΑΛΗΤΑ ΑΡΡΗΤΕ', 'ΚΛΥΘΙ ΗΜΩΝ', 'ΚΑΛΟΥΝΤΩΝ'],
    sub: L(
      '¡Tú, que vagas sin rumbo por la noche eterna,\nerrante, innombrable, escucha nuestro llamado!',
      'You who drift without course through the eternal night,\nwanderer, unnameable, hear our call!',
    ),
    wear: 0.2,
    verse: true,
  },
  call2: {
    greek: ['ΣΧΙΣΟΝ ΤΟ ΤΟΥ', 'ΟΥΡΑΝΟΥ ΚΑΛΥΜΜΑ', 'ΚΑΙ ΡΙΨΟΝ ΤΟΝ', 'ΣΟΝ ΣΙΔΗΡΟΝ ΕΠΙ', 'ΤΟΝΔΕ ΤΟΝ', 'ΠΕΡΙΒΟΛΟΝ'],
    sub: L(
      'Desgarra el velo del cielo y arroja tu hierro sobre este recinto.',
      'Tear the veil of the sky and hurl your iron upon this enclosure.',
    ),
    wear: 0.2,
    verse: true,
  },
  call3: {
    greek: ['ΜΗΔΕΙΣ ΣΕ ΑΣΤΗΡ', 'ΚΑΤΕΧΕΤΩ ΜΗΔΕ', 'ΝΕΦΟΣ ΚΡΥΠΤΕΤΩ', 'ΖΗΤΕΙ ΤΟΝ', 'ΟΦΘΑΛΜΟΝ ΤΩΝΔΕ', 'ΤΩΝ ΕΡΕΙΠΙΩΝ ΚΑΙ', 'ΤΕΛΟΣ ΠΟΙΟΥ ΤΟΥ', 'ΔΡΟΜΟΥ'],
    sub: L(
      'Que ninguna estrella te retenga y ninguna nube te oculte;\nbusca el ojo de estas ruinas y hazlo el fin de tu órbita.',
      'Let no star hold you and no cloud hide you;\nseek the eye of these ruins and make it the end of your orbit.',
    ),
    wear: 0.2,
    verse: true,
  },
  call4: {
    greek: ['ΟΡΚΙΖΩ ΣΕ ΚΑΤΑ', 'ΝΟΜΟΥ ΚΟΝΕΩΣ', 'ΠΑΝΤΑ ΕΣΘΙΟΥΣΗΣ', 'ΚΑΙ ΚΑΤΑ ΣΙΓΗΣ', 'ΕΡΗΜΟΥ ΜΕΝΟΥΣΗΣ', 'ΤΟ ΣΟΝ ΤΡΑΥΜΑ', 'ΚΑΤΑΒΗΘΙ'],
    sub: L(
      'Por la ley del polvo que todo lo devora,\npor el silencio del desierto que aguarda tu herida: ¡desciende!',
      'By the law of the dust that devours all things,\nby the silence of the desert that awaits your wound: descend!',
    ),
    wear: 0.2,
    verse: true,
  },
  call5: {
    greek: ['ΡΗΞΟΝ ΤΗΝ ΤΟΥ', 'ΚΟΣΜΟΥ ΣΤΕΓΗΝ', 'ΠΑΤΑΓΩΙ ΠΥΡΟΣ', 'ΕΓΕΙΡΕ ΤΟΥΣ', 'ΝΕΚΡΟΥΣ ΤΗΚΕ ΤΗΝ', 'ΑΜΜΟΝ ΕΞΑΛΕΙΦΕ', 'ΤΑ ΟΝΟΜΑΤΑ ΗΜΩΝ'],
    sub: L(
      '¡Rompe el techo del mundo con tu estrépito de fuego!\nDespierta a los muertos, funde la arena, borra nuestros nombres.',
      'Break the roof of the world with your crash of fire!\nWake the dead, melt the sand, erase our names.',
    ),
    wear: 0.2,
    verse: true,
  },
  call6: {
    greek: ['ΚΑΤΑΡΑΤΟΙ ΟΙ', 'ΝΑΟΙ ΟΙ ΣΚΙΑΝ', 'ΚΑΙ ΑΝΑΠΑΥΣΙΝ', 'ΥΠΙΣΧΝΟΥΜΕΝΟΙ', 'ΗΜΕΙΣ ΔΕ ΤΟ', 'ΒΑΡΟΣ ΚΑΛΟΥΜΕΝ', 'ΤΟ ΤΟΥΣ ΕΥΔΟΝΤΑΣ', 'ΕΓΕΙΡΟΝ'],
    sub: L(
      'Malditos sean los templos que prometen sombra y descanso;\nnosotros invocamos el peso que despierta a los dormidos.',
      'Cursed be the temples that promise shade and rest;\nwe invoke the weight that wakes the sleeping.',
    ),
    wear: 0.2,
    verse: true,
  },
  call7: {
    greek: ['ΟΥΚ ΑΝΕΣΙΝ ΟΥΔΕ', 'ΕΛΕΟΝ ΑΙΤΟΥΜΕΝ', 'ΤΩΙ ΗΞΟΝΤΙ Ο', 'ΡΥΘΜΟΣ ΤΟΥ', 'ΒΗΜΑΤΟΣ ΜΟΝΟΣ', 'ΝΟΜΟΣ ΕΣΤΩ ΑΥΤΩΙ'],
    sub: L(
      'No pedimos tregua ni clemencia para el que venga:\nque sea el ritmo de su paso su única ley.',
      'We ask neither truce nor mercy for the one who comes:\nlet the rhythm of his step be his only law.',
    ),
    wear: 0.2,
    verse: true,
  },
  call8: {
    greek: ['ΑΝΔΡΑ ΑΘΕΟΝ ΚΑΙ', 'ΕΡΗΜΟΝ ΑΒΙΟΝ ΣΟΙ', 'ΑΝΑΤΙΘΕΜΕΝ ΛΑΒΕ', 'ΤΑΣ ΧΕΙΡΑΣ', 'ΚΑΜΨΟΝ ΤΟ ΝΩΤΟΝ', 'ΚΑΙ ΠΟΙΕΙ ΑΥΤΟΝ', 'ΑΙΩΝΙΟΝ ΕΝ ΤΩΙ', 'ΩΘΕΙΝ'],
    sub: L(
      'Aquí te ofrendamos un hombre sin dioses y un desierto sin vida;\ntoma sus manos, curva su espalda y hazlo eterno en tu empuje.',
      'Here we offer you a man without gods and a desert without life;\ntake his hands, bend his back and make him eternal in your push.',
    ),
    wear: 0.2,
    verse: true,
  },
  alone: { greek: ['ΠΩΣ ΕΧΕΙΣ', 'ΜΟΝΟΣ ΩΝ;'], sub: L('¿Qué se siente estar solo?', 'What does it feel like being on your own?'), wear: 0.38 },
  notYours: { greek: ['ΟΥΤΟΣ Ο ΛΙΘΟΣ', 'ΟΥ ΣΟΣ ΕΣΤΙΝ'], sub: L('Esta no es tu piedra.', 'This is not your stone.'), wear: 0.36 },
  doing: {
    greek: ['ΟΥ ΠΟΙ ΒΑΔΙΖΕΙΣ', 'ΑΛΛΑ ΤΙ ΠΡΑΤΤΕΙΣ'],
    sub: L('No vas a ningún lado. Estás haciendo algo.', 'You are not going somewhere. You are doing something.'),
    wear: 0.33,
  },
  space: {
    greek: ['ΟΙ ΛΙΘΟΙ ΧΩΡΑ ΕΙΣΙΝ', 'Η ΔΕ ΧΩΡΑ ΑΠΑΤΗ'],
    sub: L('Las piedras son espacio, y el espacio es ilusión.', 'Rocks are space, and space is illusion.'),
    wear: 0.4,
  },
};

/** Sobre las nubes: la firma de uno que llegó alto. */
const SUMMIT = {
  greek: ['ΘΟΡΦΙΝΝΟΣ Ο ΚΟΛΒΕΙΝΟΥ', 'ΕΓΛΥΨΕ ΤΑΥΤΑ ΕΝ ΥΨΕΙ'],
  sub: L('Thorfinn Kolbeinsson talló esto en lo alto.', 'Thorfinn Kolbeinsson carved this up high.'),
};

/** PROVISORIO: grafiti en aerosol, texto por decidir. */
const GRAFFITI_TEXT = ['ACÁ VA', 'EL GRAFITI'];

function graffitiTexture(): THREE.CanvasTexture {
  const w = 1024, h = 512;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.textAlign = 'center';
  ctx.font = 'bold 120px Impact, "Arial Black", sans-serif';
  // Aerosol: bordes difusos y chorreaduras.
  ctx.shadowColor = 'rgba(230,40,30,0.85)';
  ctx.shadowBlur = 10;
  ctx.fillStyle = 'rgba(235,45,35,0.97)';
  GRAFFITI_TEXT.forEach((line, i) => ctx.fillText(line, 512, 200 + i * 140));
  ctx.shadowBlur = 0;
  ctx.strokeStyle = 'rgba(225,40,30,0.75)';
  ctx.lineWidth = 4;
  for (let k = 0; k < 14; k++) {
    const x = 220 + Math.random() * 580, y = 210 + (k % 2) * 140;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (Math.random() - 0.5) * 3, y + 20 + Math.random() * 60);
    ctx.stroke();
  }
  erode(ctx, w, h, 0.25);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ---------------------------------------------------------------------------
// Rocas y grabado

const WORLD_UP = new THREE.Vector3(0, 1, 0);

/** Mientras carga el modelo de la laja (o si falla). */
const fallbackGeo = new THREE.IcosahedronGeometry(1, 2);
const fallbackMat = new THREE.MeshStandardMaterial({ color: 0xa08c70, roughness: 0.95, flatShading: true });

/**
 * Proyecta una textura sobre la superficie de `mesh`, centrada en `at`, con
 * la orientación `rot` (x: a lo ancho del texto, y: hacia arriba del texto,
 * z: saliendo de la piedra), de `w` × `h` m.
 */
function engrave(mesh: THREE.Mesh, at: THREE.Vector3, rot: THREE.Euler, w: number, h: number, map: THREE.Texture, paint = false, depth = 0.35): THREE.Mesh {
  mesh.updateMatrixWorld(true);
  // Poca profundidad: que no se meta en la cara de atrás ni en los bordes.
  const geo = new DecalGeometry(mesh, at, rot, new THREE.Vector3(w, h, depth));
  const mat = new THREE.MeshStandardMaterial({
    map,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    roughness: paint ? 0.6 : 1,
  });
  const m = new THREE.Mesh(geo, mat);
  m.receiveShadow = true;
  return m;
}

/** Un punto sobre la superficie de `mesh` mirando desde `from` hacia `to`. */
function surfacePoint(mesh: THREE.Mesh, from: THREE.Vector3, to: THREE.Vector3): { at: THREE.Vector3; normal: THREE.Vector3 } | null {
  mesh.updateMatrixWorld(true);
  const ray = new THREE.Raycaster(from, to.clone().sub(from).normalize());
  const hit = ray.intersectObject(mesh, false)[0];
  if (!hit?.face) return null;
  return { at: hit.point, normal: hit.face.normal.clone().transformDirection(mesh.matrixWorld) };
}

/** Una cara grabada de una roca. Se vuelve a grabar si la roca cambia de forma. */
interface Face {
  mesh: THREE.Mesh;
  /** La geometría con la que se grabó (null: todavía no). */
  geometry: THREE.BufferGeometry | null;
  from: THREE.Vector3;
  center: THREE.Vector3;
  /** Horizontal, de quien lee hacia la roca: el arriba del texto en una cara que mira al cielo. */
  away: THREE.Vector3;
  /** Giro del texto sobre la cara (rad). */
  roll: number;
  /** Ancho del texto (m): lo que da la cara plana, entre estos dos. */
  minW: number;
  maxW: number;
  map: THREE.Texture;
  paint: boolean;
  /** Hondo de la proyección (m): en una columna, que alcance la curva de los costados. */
  depth?: number;
  /** El arriba del texto, si es otro (una columna: hacia su punta, aunque esté acostada). */
  up?: THREE.Vector3;
  /** Ancho sobre alto de lo grabado (2 si no se dice). */
  ratio?: number;
  /** Cuánto se aclara (las columnas van aclaradas: propPlaces.ts, `bright`). */
  bright?: number;
  decal: THREE.Mesh | null;
  entry: Inscription | null;
}

export class Inscriptions {
  readonly group = new THREE.Group();
  private list: Inscription[] = [];
  private faces: Face[] = [];
  private el: HTMLDivElement;
  private shown = -1;
  private stones: { pos: THREE.Vector3; quat: THREE.Quaternion; half: THREE.Vector3 }[] = [];

  /**
   * Lo más alto de cada roca grabada, empezando por la de la partida (para
   * apoyar algo encima: props.ts perch). Cuando cargó la forma de las rocas.
   */
  tops(): Promise<{ x: number; y: number; z: number }[]> {
    // Sin rocas grabadas (la montaña del asset), sin bajar la laja.
    if (!this.faces.length) return Promise.resolve([]);
    return slabModel()
      .then(() => new Promise<void>((r) => setTimeout(r, 0)))
      .then(() => {
        const rc = new THREE.Raycaster();
        const out: { x: number; y: number; z: number }[] = [];
        for (const f of this.faces) {
          const m = f.mesh;
          m.updateMatrixWorld(true);
          const c = new THREE.Box3().setFromObject(m).getCenter(new THREE.Vector3());
          rc.set(new THREE.Vector3(c.x, c.y + 20, c.z), new THREE.Vector3(0, -1, 0));
          const hit = rc.intersectObject(m, false)[0];
          if (hit) out.push({ x: hit.point.x, y: hit.point.y, z: hit.point.z });
        }
        return out;
      });
  }


  /**
   * `scene`: para encontrar la roca del comienzo. `route`: puntos de la ruta
   * (para ubicar las piedras); sin ruta (la rampa) no hay inscripciones.
   */
  constructor(scene: THREE.Scene, route: { x: number; z: number; h: number }[] | null) {
    this.el = document.createElement('div');
    Object.assign(this.el.style, {
      position: 'absolute',
      left: '0',
      right: '0',
      bottom: '15%',
      textAlign: 'center',
      fontSize: '19px',
      fontStyle: 'italic',
      color: '#f4f1ea',
      textShadow: '0 0 8px rgba(0,0,0,0.8)',
      opacity: '0',
      transition: 'opacity 1.2s ease',
      pointerEvents: 'none',
      zIndex: '6',
      padding: '0 10%',
      // Los versos largos van en dos renglones (\n en el texto).
      whiteSpace: 'pre-line',
      lineHeight: '1.45',
    });
    document.body.appendChild(this.el);
    const T = terrain();
    if (!route || !T.summit) return;

    // 1. Al comienzo: la roca grande junto a la partida, del lado de la partida.
    const start = new THREE.Vector3(T.start.x, heightAt(T.start.x, T.start.z), T.start.z);
    const near = T.obstacles
      .filter((o) => o.kind === 'boulder')
      .map((o) => ({ o, d: Math.hypot(o.x - start.x, o.z - start.z) }))
      .sort((a, b) => a.d - b.d)[0];
    if (near && near.d < 15) {
      const o = near.o;
      const center = new THREE.Vector3(o.x, boulderCenterY(o), o.z);
      let rockMesh: THREE.Mesh | null = null;
      scene.traverse((m) => {
        if (!rockMesh && (m as THREE.Mesh).isMesh && m.position.distanceTo(center) < 0.3) rockMesh = m as THREE.Mesh;
      });
      if (rockMesh) {
        // La roca cambia de forma cuando carga su modelo (scene.ts): se
        // graba en update y se vuelve a grabar si cambia.
        const toStart = new THREE.Vector3(start.x - center.x, 0, start.z - center.z).normalize();
        this.faces.push({
          mesh: rockMesh,
          geometry: null,
          from: center.clone().addScaledVector(toStart, o.size * 3).add(new THREE.Vector3(0, o.size * 0.6, 0)),
          center,
          away: toStart.clone().negate(),
          roll: 0,
          minW: 0.5,
          maxW: 2.4,
          map: greekTexture(GREEK, 0.38),
          paint: false,
          decal: null,
          entry: this.entry(GREEK_SUBTITLE),
        });
      }
    }

    // 2. En los rellanos de la subida: frases sueltas.
    for (const p of PHRASES)
      if (p.at < route.length - 10) this.placeRock(route, p.at, p.pose, p.size, p.seed, greekTexture(p.greek, p.wear), false, p.sub);

    // 3. Sobre las nubes: una roca parada al costado del último tramo.
    this.placeRock(route, Math.floor(route.length * 0.9), 'upright', 1.15, 3, greekTexture(SUMMIT.greek, 0.4), false, SUMMIT.sub);

    // 4. Junto al cartel: grafiti de hoy (PROVISORIO, texto por decidir).
    this.placeRock(route, route.length - 6, 'leaning', 1.1, 7, graffitiTexture(), true, L('(grafiti por decidir)', '(graffiti to be decided)'));

    // Todas las rocas son la laja (la misma que las de la ruta).
    slabModel()
      .then(({ geometry, material }) => {
        for (const f of this.faces)
          if (f.mesh.parent === this.group) {
            f.mesh.geometry = geometry;
            f.mesh.material = material;
          }
      })
      .catch((e) => console.warn('No se pudo cargar la laja de las inscripciones.', e));
  }

  /** Una entrada para el subtítulo; vale cuando se graba (hasta entonces, lejos). */
  private entry(subtitle: Text | string): Inscription {
    const e = { at: new THREE.Vector3(1e9, 1e9, 1e9), normal: new THREE.Vector3(0, 1, 0), subtitle };
    this.list.push(e);
    return e;
  }

  /** Una roca al costado de la ruta, del lado de la montaña, con la cara grabada hacia la ruta. */
  private placeRock(
    route: { x: number; z: number }[],
    i: number,
    pose: Pose,
    size: number,
    seed: number,
    map: THREE.Texture,
    paint: boolean,
    subtitle: Text | string,
  ): void {
    const a = route[Math.max(0, i - 2)], b = route[Math.min(route.length - 1, i + 2)], p = route[i];
    const tx = b.x - a.x, tz = b.z - a.z, tl = Math.hypot(tx, tz) || 1;
    // Del lado de adentro (hacia el centro de la montaña).
    let nx = -tz / tl, nz = tx / tl;
    if (nx * -p.x + nz * -p.z < 0) {
      nx = -nx;
      nz = -nz;
    }
    const off = 4.2;
    const x = p.x + nx * off, z = p.z + nz * off;
    const ground = Math.min(heightAt(x - 0.5, z), heightAt(x + 0.5, z), heightAt(x, z - 0.5), heightAt(x, z + 0.5));
    const jit = (k: number) => Math.sin(seed * k) * 0.5; // -0,5..0,5, fijo por roca

    // Semiejes del modelo (≈1 por eje), giro sobre sus ejes (ya mirando a la
    // ruta), cuánto asoma, qué cara se graba y cómo queda el texto.
    let half: [number, number, number], tilt: [number, number], y: number, face: 'y' | 'z', roll: number, aimUp: number;
    switch (pose) {
      case 'upright':
      case 'inverted':
        half = [0.8 * size, 1.0 * size, 0.38 * size];
        tilt = [jit(3.1) * 0.12, pose === 'inverted' ? Math.PI + jit(5.3) * 0.1 : jit(5.3) * 0.1];
        y = ground + half[1] - 0.3;
        face = 'z';
        roll = pose === 'inverted' ? Math.PI + jit(7.7) * 0.15 : jit(7.7) * 0.06;
        aimUp = half[1] * 0.15;
        break;
      case 'leaning':
        half = [0.85 * size, 1.05 * size, 0.38 * size];
        tilt = [-0.32 + jit(3.1) * 0.08, jit(5.3) * 0.15];
        y = ground + half[1] * 0.9 - 0.35;
        face = 'z';
        roll = jit(7.7) * 0.1;
        aimUp = half[1] * 0.1;
        break;
      case 'fallen':
        // Era una estela; se cayó de costado y quedó apoyada contra la ladera.
        half = [1.0 * size, 0.85 * size, 0.38 * size];
        tilt = [-0.55, Math.PI / 2 + jit(5.3) * 0.12];
        y = ground + 0.45 * size;
        face = 'z';
        roll = Math.PI / 2 + jit(7.7) * 0.1;
        aimUp = 0;
        break;
      case 'buried':
        half = [0.95 * size, 0.45 * size, 0.75 * size];
        tilt = [0.32 + jit(3.1) * 0.1, jit(5.3) * 0.12];
        y = ground + 0.05;
        face = 'y';
        roll = jit(7.7) * 0.35;
        aimUp = 0;
        break;
      case 'sunk':
        half = [0.85 * size, 1.0 * size, 0.38 * size];
        tilt = [-0.12, jit(5.3) * 0.3];
        y = ground + half[1] * 0.45;
        face = 'z';
        roll = jit(7.7) * 0.25;
        aimUp = -0.1;
        break;
    }

    const mesh = new THREE.Mesh(fallbackGeo, fallbackMat);
    mesh.position.set(x, y, z);
    mesh.scale.set(...half);
    // Su frente (+z) mira hacia la ruta; los giros, sobre sus propios ejes.
    mesh.rotation.set(tilt[0], Math.atan2(-nx, -nz), tilt[1], 'YXZ');
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.group.add(mesh);
    mesh.updateMatrixWorld(true);

    const faceDir = (face === 'z' ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0)).applyQuaternion(mesh.quaternion);
    const center = mesh.position.clone().addScaledVector(WORLD_UP, aimUp);
    this.faces.push({
      mesh,
      geometry: null,
      from: center.clone().addScaledVector(faceDir, 3),
      center,
      away: new THREE.Vector3(nx, 0, nz),
      roll,
      // La laja es rugosa: aunque la cara plana sea chica, que se lea.
      minW: 1.15 * size,
      maxW: 1.6 * size,
      map,
      paint,
      decal: null,
      entry: this.entry(subtitle),
    });
    this.stones.push({ pos: mesh.position.clone(), quat: mesh.quaternion.clone(), half: new THREE.Vector3(...half).multiplyScalar(0.8) });
    BLOCKERS.push({ x, z, r: Math.max(half[0], half[2], face === 'z' && pose !== 'fallen' ? 0 : half[1]) * 0.8 + 0.35 });
  }

  /**
   * Una frase tallada en un objeto ya puesto (las columnas de la montaña del
   * juego): en la cara que mira hacia `from` (donde se para el que lee), a la
   * altura de los ojos si está en pie y en el medio si está acostada. Siempre
   * como si estuviera en pie: los renglones dan la vuelta al fuste y las
   * letras miran hacia la punta.
   */
  carveOn(obj: THREE.Object3D, phrase: string, from: { x: number; z: number }): void {
    const ph = CARVED[phrase];
    let mesh: THREE.Mesh | null = null;
    obj.traverse((o) => {
      // La primera malla es la columna (la sombra de contacto, un círculo, va después).
      if (!mesh && (o as THREE.Mesh).isMesh && (o as THREE.Mesh).geometry.type !== 'CircleGeometry') mesh = o as THREE.Mesh;
    });
    if (!ph || !mesh) return;
    const m: THREE.Mesh = mesh;
    obj.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(m, true);
    const size = box.getSize(new THREE.Vector3());
    const c = box.getCenter(new THREE.Vector3());
    const standing = size.y > Math.max(size.x, size.z);
    // Radio del fuste: la mitad de lo más angosto.
    let radius = Math.min(size.x, size.y, size.z) / 2;
    if (!standing) {
      // Acostada en pendiente, la caja derecha es mucho más grande que ella:
      // se mide a lo largo de la columna.
      const inv = (obj.children[0] ?? obj).matrixWorld.clone().invert().multiply(m.matrixWorld);
      const pos = m.geometry.attributes.position, own = new THREE.Box3(), v = new THREE.Vector3();
      for (let i = 0; i < pos.count; i++) own.expandByPoint(v.fromBufferAttribute(pos, i).applyMatrix4(inv));
      own.getSize(v);
      radius = Math.min(v.x, v.z) / 2;
    }
    const center = new THREE.Vector3(c.x, standing ? Math.min(box.max.y - 0.5, heightAt(c.x, c.z) + 1.7) : c.y + radius * 0.4, c.z);
    const toReader = new THREE.Vector3(from.x - c.x, 0, from.z - c.z).normalize();
    // Hacia la punta de la columna (lo de adentro del volcado está en pie).
    const axis = new THREE.Vector3(0, 1, 0).transformDirection((obj.children[0] ?? obj).matrixWorld);
    // Que no se doble demasiado sobre la curva: el texto da la vuelta al fuste.
    const maxW = Math.min(1.6, radius * 1.5);
    this.faces.push({
      mesh: m,
      geometry: null,
      from: center.clone().addScaledVector(toReader, radius * 3 + 2),
      center,
      away: toReader.clone().negate(),
      roll: 0,
      minW: maxW,
      maxW,
      map: carvedText(ph.greek, ph.wear, ph.verse, ph.verse),
      ratio: ph.verse ? 1 : 2,
      bright: ph.verse ? 3.2 : 1,
      paint: false,
      depth: radius * 1.2,
      up: axis,
      decal: null,
      entry: this.entry(ph.sub),
    });
  }

  /** Las rocas también frenan a la piedra (y no se atraviesan). */
  addColliders(ph: Physics): void {
    for (const st of this.stones) {
      const desc = RAPIER.ColliderDesc.cuboid(st.half.x, st.half.y, st.half.z)
        .setTranslation(st.pos.x, st.pos.y, st.pos.z)
        .setRotation({ x: st.quat.x, y: st.quat.y, z: st.quat.z, w: st.quat.w })
        .setFriction(0.8);
      ph.world.createCollider(desc);
    }
  }

  /**
   * Graba la cara de la roca que mira a quien lee, del tamaño de esa cara: se
   * mide hasta dónde sigue plana hacia los costados y arriba.
   */
  private engraveFace(f: Face): void {
    if (f.decal) {
      this.group.remove(f.decal);
      f.decal.geometry.dispose();
      (f.decal.material as THREE.Material).dispose();
      f.decal = null;
    }
    f.geometry = f.mesh.geometry;
    const sp = surfacePoint(f.mesh, f.from, f.center);
    if (!sp) return;
    const n = sp.normal;
    // Arriba del texto: hacia el cielo; en una cara que mira al cielo, lejos de quien lee.
    const want = f.up ?? (Math.abs(n.y) < 0.75 ? WORLD_UP : f.away);
    const up = want.clone().addScaledVector(n, -want.dot(n)).normalize();
    const side = new THREE.Vector3().crossVectors(up, n).normalize();
    side.applyAxisAngle(n, f.roll);
    up.applyAxisAngle(n, f.roll);
    // Hasta dónde sigue la cara: rayos paralelos a la normal, corriéndose.
    // Son decenas contra la misma malla: con la grilla de fastRaycast.ts, en
    // celdas a la medida de la malla (las columnas vienen en cualquier escala).
    const probe = new THREE.Mesh(f.mesh.geometry, f.mesh.material);
    probe.matrixWorld.copy(f.mesh.matrixWorld);
    if (!probe.geometry.boundingBox) probe.geometry.computeBoundingBox();
    const ext = probe.geometry.boundingBox!.getSize(new THREE.Vector3());
    accelerateRaycast(probe, Math.max(ext.x, ext.y, ext.z) / 48);
    const reach = (dir: THREE.Vector3) => {
      let d = 0;
      for (let k = 1; k <= 30; k++) {
        const t = k * 0.04;
        const o = sp.at.clone().addScaledVector(dir, t).addScaledVector(n, 0.5);
        const hit = new THREE.Raycaster(o, n.clone().negate(), 0, 0.8).intersectObject(probe, false)[0];
        // La laja es rugosa: se acepta más relieve cuanto más lejos del centro.
        if (!hit || Math.abs(hit.distance - 0.5) > 0.15 + 0.25 * t) break;
        d = t;
      }
      return d;
    };
    const wl = reach(side.clone().negate()), wr = reach(side), hd = reach(up.clone().negate()), hu = reach(up);
    // Centrado en la cara, con un margen; el texto es el doble de ancho que de alto.
    const at = sp.at.clone().addScaledVector(side, (wr - wl) / 2).addScaledVector(up, (hu - hd) / 2);
    const w = Math.min(f.maxW, Math.max(f.minW, Math.min((wl + wr) * 0.85, (hd + hu) * 0.85 * 2)));
    const rot = new THREE.Euler().setFromRotationMatrix(new THREE.Matrix4().makeBasis(side, up, n));
    f.decal = engrave(f.mesh, at, rot, w, w / (f.ratio ?? 2), f.map, f.paint, f.depth);
    if (f.bright) (f.decal.material as THREE.MeshStandardMaterial).color.setScalar(f.bright);
    this.group.add(f.decal);
    if (f.entry) {
      f.entry.at.copy(at);
      f.entry.normal.copy(n);
    }
  }

  /** Dónde está cada una y hacia dónde mira (desarrollo y capturas). */
  spots(): { at: THREE.Vector3; normal: THREE.Vector3 }[] {
    return this.list.map((e) => ({ at: e.at.clone(), normal: e.normal.clone() }));
  }

  /** Por cuadro: si se mira una de cerca, lo que dice abajo (`dark`: todo negro, no se ven). */
  update(cam: THREE.Camera, dark = false): void {
    // Rocas sin grabar o que cambiaron de forma (cargó su modelo): grabar.
    for (const f of this.faces) if (f.mesh.geometry !== f.geometry) this.engraveFace(f);
    const dir = cam.getWorldDirection(new THREE.Vector3());
    let best = -1;
    if (!dark) this.list.forEach((ins, i) => {
      const to = ins.at.clone().sub(cam.position);
      const d = to.length();
      if (d > 3.5) return;
      // Mirándola, y de frente (no de atrás de la piedra).
      if (to.normalize().dot(dir) > 0.8 && ins.normal.dot(to) < -0.2) best = i;
    });
    if (best !== this.shown) {
      this.shown = best;
      if (best >= 0) this.el.textContent = t(this.list[best].subtitle);
      this.el.style.opacity = best >= 0 ? '0.85' : '0';
    }
  }
}
