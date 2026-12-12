// Las manos. Un rayo por mano busca la superficie real de la piedra y ahí
// se ubica una palma guía (invisible una vez cargado el modelo). Los brazos
// con esqueleto (armRig.ts) llevan la muñeca hasta esa palma.
// Mientras el modelo carga, se ven las manos simples de geometría básica.

import * as THREE from 'three';
import { P } from '../config.ts';
import { handForceBase } from '../settings.ts';
import { heightAt } from '../world/terrain.ts';
import { weather } from '../world/weather.ts';
import { meshHeightAt } from '../world/terrainMesh.ts';
import { ArmRig, SKIN, type HandTarget } from './armRig.ts';
import { slopeFrame, viewSide } from './climb.ts';
import { HEAVE_BACK, shiver } from './body.ts';
import { type PlayerState, clamp, lerp, smoothstep, tiredness } from './state.ts';

/** Normal del terreno en un punto (para apoyar la mano escalando). */
function groundNormal(x: number, z: number, out: THREE.Vector3): THREE.Vector3 {
  const e = 0.3;
  return out.set(heightAt(x - e, z) - heightAt(x + e, z), 2 * e, heightAt(x, z - e) - heightAt(x, z + e)).normalize();
}

/**
 * Lo más que se aparta la palma de la dirección del brazo (rad). Empujando,
 * la muñeca se dobla hacia atrás bastante (como en una flexión de brazos):
 * con menos, en lo muy empinado (manos altas, cara de la piedra de frente)
 * la palma no se acuesta y apoya de canto.
 */
const WRIST_MAX = (65 * Math.PI) / 180;
/**
 * Hacia atrás, la muñeca se dobla como mucho ~65° (90° − esto): la palma no
 * queda del todo pegada si la piedra pide más; se levanta apenas el talón de
 * la mano y apoyan los dedos y la parte alta de la palma.
 */
const WRIST_MIN = (25 * Math.PI) / 180;
/** De costado, la muñeca se aparta como mucho esto de la línea del antebrazo. */
const WRIST_SIDE = (25 * Math.PI) / 180;

/** Del centro de la palma a la punta de los dedos (m). */
const FINGER_REACH = 0.09;

/** Punto medio entre los hombros, respecto de los ojos (m). */
const SHOULDERS = new THREE.Vector3(0, -0.28, 0.07);

/** Cada hombro, al costado de ese punto (m), y hasta dónde llega desde ahí el corte del modelo, con algo de margen. */
const SHOULDER_X = 0.217;
const SHOULDER_R = 0.145;

interface Hand {
  root: THREE.Group;
  palm: THREE.Group;
  forearm: THREE.Mesh;
  fingers: THREE.Mesh[];
  side: number; // -1 izquierda, 1 derecha
  /** Dónde está la palma ahora, en espacio de cámara (suavizado). */
  at: THREE.Vector3;
  touching: boolean; // apoyada sobre la piedra este cuadro
  contact: number; // 0..1, suavizado: cuánto se acuestan los dedos sobre la piedra
  press: number; // 0..1, suavizado: fuerza de esa mano
  shake: number; // cuánto tiembla esa mano ahora
  shakeX: number; // el temblor de ahora (m, en la vista): con la mano apoyada, lo lleva el codo
  shakeY: number;
  bend: number; // curvatura de la piedra bajo los dedos (1/m), suavizada
  /** Cómo empuja: 0 con las yemas, 1 con la palma abierta (suavizado), y hacia dónde va. */
  flat: number;
  flatTo: number;
  /** Escalando: cuánto se aferra a la piedra (0..1). */
  grip: number;
  /** Segundos hasta que se reacomoda sin mover la mano (cambia de agarre). */
  restyle: number;
  wasTouching: boolean;
  /** Un dedo que se despega y vuelve a apoyarse: cuál, desde cuándo y cuánto. */
  fidgetIn: number;
  fidgetFinger: number;
  fidgetT: number;
  fidgetAmp: number;
  /** Normal de la superficie donde apoya, en espacio de cámara (suavizada). */
  normal: THREE.Vector3;
  offX: number;
  offY: number;
  /**
   * Un gesto, solo del dibujo (la física no cambia): 0 ninguno, 1 resbala en
   * la piedra mojada, 2 se abre y se cierra (desentumecerse), 3 se corre a
   * otro lugar de la piedra, 4 las dos juntas frente a la cara (calentarlas).
   */
  anim: 0 | 1 | 2 | 3 | 4;
  /** 0..1: por dónde va el gesto. */
  animT: number;
  /** El resbalón termina secándose la mano en la ropa (abajo, fuera de cuadro). */
  wipe: boolean;
  /** Corrida sobre la piedra (m, en la vista): de dónde viene, a dónde va y dónde está. */
  shiftFrom: THREE.Vector2;
  shiftTo: THREE.Vector2;
  shift: THREE.Vector2;
  wasPlanted: boolean;
  /** Dónde la tenía agarrada cuando se le fue (en la piedra), y cuánto tarda esa mano en soltarse (s; infinito: no la tenía). */
  lossAt: THREE.Vector3;
  lossWait: number;
  /** 0..1: con la piedra corrida de costado, de su lado ya no tiene dónde apoyar (place). */
  astray: number;
  /** Desde dónde sale hacia la piedra (espacio de cámara). */
  reachFrom: THREE.Vector3;
  /**
   * Dónde está apoyada, tal como se la ve: hacia dónde desde el centro de la
   * piedra (en la piedra: rueda con ella). Queda pegada ahí hasta que da un paso.
   */
  stick: THREE.Vector3;
  /** Cuánto tuvo que resbalar porque el brazo no le daba (m): si es mucho, da un paso. */
  drag: number;
  /** La física la soltó: le toca dar un paso. */
  stepDue: boolean;
  /** 0..1: por dónde va el paso. */
  flyT: number;
  shiftWas: THREE.Vector2;
  /** Cambiando de apoyo: de dónde salió (en la vista), y si está en eso. */
  liftFrom: THREE.Vector3;
  flying: boolean;
  /** El desentumecerse de esta vez: cuántos cierres, cuánto se despega, cuánto cierra y cuánto dura (s). */
  flexN: number;
  flexOut: number;
  flexFist: number;
  flexDur: number;
}

/** s de abajo a la piedra al ir a apoyarse; y si ya estaban a la vista (atajarla). */
const REACH_S = 0.45;
const REACH_FAST_S = 0.2;
/** Lo más rápido que va una mano en la vista (m/s): por más que la piedra pegue un salto, la mano no. */
const HAND_SPEED = 1.6;
/** Resbaló esto sobre la piedra (m): que se suelte y dé un paso; y si el lugar nuevo está a menos de esto, no vale la pena. */
const DRAG_MAX = 0.05;
const STEP_MIN = 0.1;
/** Apoyada donde empuja la física, cuánto más allá del alcance del brazo se la deja (m): el cuerpo se echa hacia ella. */
const PLANT_STRETCH = 0.08;
/** Con cuánto margen apoya: lejos del límite del brazo y del medio del cuerpo (m). */
const STEP_SPARE = 0.09;
/** Cambiando de apoyo, cuánto se despega de la piedra en el medio del camino (m). */
const HAND_ARCH = 0.06;
/** Cuánto dura cada gesto (s): el resbalón y desentumecerse. */
const SLIP_S = 1.0;
const WIPE_S = 2.6;
const FLEX_S = 2.8;
const SHIFT_S = 1.3;
const WARM_S = 3.4;
/** Se le fue la piedra: cuánto quedan los brazos tendidos hacia ella antes de caer (s). */
const LOSS_S = 0.85;
/** Con las manos en la piedra, cuánto se inclina el torso (rad): como mirándola derecho. */
const BODY_PITCH = -0.12;
/** Los ojos, como mínimo a esto de la piedra; la cara (esto más adelante), a esto otro (m). */
const HEAD_CLEAR = 0.15;
const FACE_AHEAD = 0.09;
const FACE_CLEAR = 0.04;
/** Siguiendo a la piedra que se corrió al otro lado: lo más que pasa del medio, y lo menos que queda de la otra mano (m). */
const FOLLOW_CROSS = 0.025;
const HANDS_APART = 0.13;
/** Ninguna mano pasa de acá hacia el otro lado (m desde el medio de la vista). */
const OWN_SIDE = 0.07;

/** El suelo como se dibuja (con los cantos pulidos): lo que se apoya, se apoya acá. */
function drawnGround(x: number, z: number): number {
  return meshHeightAt(x, z);
}

export class Hands {
  readonly group = new THREE.Group();
  private hands: Hand[] = [];
  private ray = new THREE.Raycaster();
  /** Se le fue la piedra: cuánto mandan los brazos que la siguen (0..1) y desde cuándo (s). */
  private lossK = 0;
  private lossT = 0;
  private wasLost = false;
  /** Cuánto baja la vista para mirarse las palmas (rad); lo aplica la cámara. */
  dip = 0;
  /** Segundos sin tocar nada (lo lleva main.ts). */
  idle = 0;
  /** Una mano resbaló en la piedra mojada (para el sonido): cuál (0 izquierda). */
  onSlip: (side: number) => void = () => {};
  /** Quieto sosteniéndola: desde cuándo (s), cuánto falta para el próximo gesto y qué mano le toca. */
  private restT = 0;
  private flexIn = 0;
  private flexSide = 0;
  /** Con nieve, quieto: cuánto falta para calentarse las manos. */
  private warmIn = 8;
  /** Entre un resbalón y otro, por lo menos esto (s). */
  private slipCool = 40;
  /** La piedra se trabó: el tirón hacia adelante (m, lo aplica la cámara) y la velocidad de antes. */
  jolt = 0;
  private prevSpeed = 0;
  private lookOn = false;
  private lookForce = false;
  private lookT = 0;
  private lookDur = 0;
  private lookCool = 20; // al empezar, no enseguida
  private lookAmt = [0, 0];
  private lookP = new THREE.Vector3();
  private lookF = new THREE.Vector3();
  private lookN = new THREE.Vector3();
  /** Cuánto se adelanta el cuerpo hacia la piedra (m); lo aplica la cámara. */
  lean = 0;
  /** Cuánto se endereza y sube el cuerpo para que lleguen las manos altas (m); lo aplica la cámara. */
  rise = 0;
  /** 0..1: cuánto acompañan los codos el ritmo de los pasos (empujando y avanzando). */
  private strideFlex = 0;
  /** Escalando: cuánto se estira el cuerpo ladera arriba para que lleguen las manos (m); lo aplica la cámara. */
  climbLean = 0;
  /** Ángulo de cada codo (°, 180 = estirado), para depurar. */
  elbows = [180, 180];
  /** Para depurar: cuánto se corrigió la muñeca (°) de cada mano. */
  wristClamp = [0, 0];
  /** 0..1: cuánto se dobla cada muñeca hacia atrás (apoyada). */
  private wristBend = [0, 0];
  private wristPuff = [0, 0];
  /** Lo que se corrige (rad, suavizado) el giro de costado de cada muñeca. */
  private sideFix = [0, 0];
  private tmpP = new THREE.Vector3();
  private tmpP2 = new THREE.Vector3();
  private tmpD = new THREE.Vector3();
  private tmpW = new THREE.Vector3();
  private qId = new THREE.Quaternion();
  /** 0..1: cuánto van los brazos con el cuerpo y no con la vista (con las manos en la piedra). */
  private bodyK = 0;
  /** La derecha del cuerpo (mundo). */
  private bodyRight = new THREE.Vector3(1, 0, 0);
  private hQ = new THREE.Quaternion();
  private hFrom = new THREE.Quaternion();
  private hC = new THREE.Vector3();
  private hF = new THREE.Vector3();
  private hS = new THREE.Vector3();
  private tmpE = new THREE.Euler();
  // (De surface, surfaceNormal, place y outside: nadie más los usa.)
  private rayFrom = new THREE.Vector3();
  private rayDir = new THREE.Vector3();
  private sU = new THREE.Vector3();
  private sV = new THREE.Vector3();
  private sD = new THREE.Vector3();
  private sA = new THREE.Vector3();
  private sB = new THREE.Vector3();
  private sC = new THREE.Vector3();
  private pFrom = new THREE.Vector3();
  private pTo = new THREE.Vector3();
  private pSh = new THREE.Vector3();
  private pD = new THREE.Vector3();
  private pP = new THREE.Vector3();
  private pQ = new THREE.Quaternion();
  private pQ2 = new THREE.Quaternion();
  private handDir = new THREE.Vector3();
  // Empieza abajo: al arrancar no aparecen en el aire, suben desde abajo a la piedra.
  private lowered = 1; // 0 a la vista, 1 abajo fuera de cuadro
  /** Cuánto cuelgan las manos sueltas: muñeca floja, dedos hacia abajo, palma hacia el cuerpo (0..1). */
  private drop = 1;
  /**
   * Si la sombra de los brazos la hacen estos (apoyados en la piedra o en la
   * ladera, donde caen justo bajo las manos) o los del cuerpo invisible
   * (caminando: estos van bajados fuera de cuadro, en una pose que no es la
   * del cuerpo, y su sombra saldría cortada).
   */
  ownShadow = false;
  /** El cuerpo de la sombra lleva sus brazos a donde van estos (también llegando a la piedra y al soltarla). */
  leading = false;
  /** 0..1: cuánto se está mirando las palmas (la sombra sube los brazos con ellas). */
  looking = 0;
  /** Llegada de las manos a la piedra: 0 abajo, 1 apoyadas. */
  private reach = 0;
  private reachS = REACH_S;
  /** Con la piedra agarrada, dejó de mirarla: la sombra la sigue sosteniendo hasta que vuelvan. Mirándose las palmas, en cambio, la sombra también las sube. */
  private away = false;
  private skin: THREE.MeshStandardMaterial;
  private tmpQ = new THREE.Quaternion();
  private tmpN = new THREE.Vector3();
  private tmpF = new THREE.Vector3();
  private rig: ArmRig | null = null;
  private targets: HandTarget[] = [0, 1].map(() => ({
    palm: new THREE.Vector3(),
    fingers: new THREE.Vector3(),
    facing: new THREE.Vector3(),
    pole: new THREE.Vector3(),
    curl: 0,
    contact: 0,
    press: 0,
    bend: 0,
    flat: 0,
    lift: [0, 0, 0, 0],
  }));

  /** `rig`: los brazos ya cargados (en las pruebas, sin navegador); si no, se cargan. */
  constructor(rig?: ArmRig) {
    this.skin = new THREE.MeshStandardMaterial({ color: 0x9a6a4c, roughness: 0.75, metalness: 0 });
    for (const side of [-1, 1]) this.hands.push(this.buildHand(side));
    this.ray.far = 2.5;
    if (rig) this.useRig(rig);
    else
      ArmRig.load(`${import.meta.env.BASE_URL}models/arms.glb`)
        .then((r) => this.useRig(r))
        .catch((e) => console.warn('No se pudieron cargar los brazos; quedan las manos simples.', e));
  }

  private useRig(rig: ArmRig): void {
    this.rig = rig;
    rig.placeShoulders(SHOULDERS);
    this.group.add(rig.root);
    for (const h of this.hands) for (const c of h.palm.children) c.visible = false;
  }

  private buildHand(side: number): Hand {
    const root = new THREE.Group();
    const palm = new THREE.Group();
    root.add(palm);
    // Palma: caja achatada, mirando hacia adelante (-Z).
    const palmMesh = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.1, 0.03), this.skin);
    palm.add(palmMesh);
    // Dedos
    const fingers: THREE.Mesh[] = [];
    const fGeo = new THREE.BoxGeometry(0.017, 0.075, 0.02);
    for (let i = 0; i < 4; i++) {
      const f = new THREE.Mesh(fGeo, this.skin);
      f.position.set((i - 1.5) * 0.021, 0.085, -0.004);
      palm.add(f);
      fingers.push(f);
    }
    const thumb = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.06, 0.022), this.skin);
    thumb.position.set(-side * 0.052, 0.0, -0.004);
    thumb.rotation.z = side * 0.9;
    palm.add(thumb);
    // Antebrazo: cilindro que va desde la muñeca hacia atrás y abajo.
    const forearm = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.045, 0.42, 8), this.skin);
    // Del puño hacia atrás y abajo, hacia el codo.
    forearm.rotation.x = Math.PI / 2 + 0.55;
    forearm.position.set(side * 0.015, -0.11, 0.17);
    palm.add(forearm);
    for (const m of [palmMesh, forearm, thumb, ...fingers]) {
      m.castShadow = true;
      m.receiveShadow = true;
    }
    root.scale.setScalar(1.25);
    this.group.add(root);
    return { root, palm, forearm, fingers, side, at: new THREE.Vector3(side * 0.17, -0.15, -0.45), touching: false, contact: 0, press: 0, shake: 0, shakeX: 0, shakeY: 0, bend: 0, flat: side < 0 ? 0.45 : 0.1, flatTo: side < 0 ? 0.45 : 0.1, grip: 0, restyle: 6 + Math.random() * 6, wasTouching: false, fidgetIn: 3 + Math.random() * 5, fidgetFinger: 0, fidgetT: 1, fidgetAmp: 0, normal: new THREE.Vector3(0, 0, 1), offX: 0, offY: 0, anim: 0, animT: 0, wipe: false, shiftFrom: new THREE.Vector2(), shiftTo: new THREE.Vector2(), shift: new THREE.Vector2(), wasPlanted: false, lossAt: new THREE.Vector3(),
        lossWait: Infinity, astray: 0,
        reachFrom: new THREE.Vector3(), stick: new THREE.Vector3(0, 0, 1), drag: 0, stepDue: false, flyT: 0, shiftWas: new THREE.Vector2(), liftFrom: new THREE.Vector3(), flying: false, flexN: 3, flexOut: 0.08, flexFist: 1, flexDur: FLEX_S };
  }

  /**
   * La superficie que se ve de la piedra en la dirección `d` (mundo, desde su
   * centro). Se busca siempre desde afuera: sirve igual si la mano quedó adentro.
   */
  private surface(rock: THREE.Object3D, d: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
    // (Justo lo que mide: de 0,45 a 0,96 m del centro. Cuanto más largo el
    // rayo, más triángulos prueba, y son varios por mano.)
    this.ray.set(this.rayFrom.copy(rock.position).addScaledVector(d, 1), this.rayDir.copy(d).negate());
    this.ray.far = 0.6;
    const hit = this.ray.intersectObject(rock, false)[0];
    this.ray.far = 2.5;
    return hit ? out.copy(hit.point) : out.copy(rock.position).addScaledVector(d, 0.8);
  }

  /** Hacia dónde mira la piedra en la dirección `d`, en lo que ocupa una palma (no un solo triángulo: la mano no baila con cada arista). */
  private surfaceNormal(rock: THREE.Object3D, d: THREE.Vector3, out: THREE.Vector3): void {
    const u = this.sU.set(0, 1, 0);
    if (Math.abs(d.y) > 0.9) u.set(1, 0, 0);
    u.addScaledVector(d, -u.dot(d)).normalize();
    const v = this.sV.crossVectors(d, u);
    const E = 0.06;
    const at = (a: THREE.Vector3, k: number, o: THREE.Vector3) => this.surface(rock, this.sD.copy(d).addScaledVector(a, k).normalize(), o);
    const du = at(u, E, this.sA).sub(at(u, -E, this.sB));
    const dv = at(v, E, this.sC).sub(at(v, -E, this.sB));
    out.crossVectors(dv, du).normalize();
    if (out.dot(d) < 0) out.negate();
    if (out.dot(d) < 0.3 || !Number.isFinite(out.x)) out.copy(d);
    // Con algo de la forma general: en los cantos, si no, la palma giraba de golpe.
    else out.lerp(d, 0.2).normalize();
  }

  /**
   * Hacia dónde (`dir`, desde el centro de la piedra) se apoya la mano `i` si
   * quiere apoyar en `anchor`: ahí, si el brazo llega y no cruza por delante del
   * cuerpo; si no, lo justo más cerca del hombro. Solo se ve: la fuerza sigue
   * donde la tiene la física. Devuelve false si de ese lado ya no hay piedra;
   * `placeMoved`: si hubo que correrla. `spare`: con cuánto margen (m): la que
   * recién apoya, lejos del límite, para que la piedra la lleve un rato.
   */
  private placeMoved = false;
  private place(i: number, rock: THREE.Object3D, anchor: THREE.Vector3, dir: THREE.Vector3, spare = 0, stretch = 0): boolean {
    const h = this.hands[i];
    const from = this.pFrom.copy(anchor).sub(rock.position).normalize();
    const sh = this.pSh.set(h.side * 0.18, SHOULDERS.y, SHOULDERS.z);
    this.group.localToWorld(sh);
    if (this.rig) this.rig.shoulder(i, sh);
    const max = this.rig ? this.rig.armLength(i) * 0.96 + 0.04 : 0.62;
    const q = this.pQ.setFromUnitVectors(from, this.pTo.copy(sh).sub(rock.position).normalize());
    let side = 0;
    const ok = (u: number): boolean => {
      const p = this.surface(rock, this.pD.copy(from).applyQuaternion(this.pQ2.identity().slerp(q, u)), this.pP);
      const far = p.distanceTo(sh);
      side = p.sub(this.group.position).dot(this.bodyRight) * h.side; // del cuerpo: mirar no cuenta
      return side >= OWN_SIDE + spare * 0.4 && far <= max - spare + stretch;
    };
    let need = 0;
    if (!ok(0)) {
      need = 1;
      for (let k = 1; k <= 8; k++) {
        if (!ok(k / 8)) continue;
        need = k / 8;
        let lo = need - 1 / 8;
        for (let n = 0; n < 3; n++) {
          const m = (lo + need) / 2;
          if (ok(m)) need = m;
          else lo = m;
        }
        break;
      }
    }
    this.placeMoved = need > 0;
    ok(need);
    dir.copy(this.pD);
    if (side > 0.01) return true;
    // La piedra se corrió al otro lado: la mano la sigue por su borde, aunque
    // pase un poco del medio del cuerpo (Juan, 2026-12-11), mientras quede
    // de su lado de la otra mano y no se vaya del todo.
    const o = this.group.localToWorld(this.pTo.copy(this.hands[1 - i].at)).sub(this.group.position);
    const apart = side - o.dot(this.bodyRight) * h.side;
    return side > -FOLLOW_CROSS && apart > HANDS_APART;
  }

  /**
   * Los brazos son solo brazos: terminan en el hombro, y ese corte no se tiene
   * que ver nunca (Juan, 2026-12-11). Si mirando para otro lado va a quedar en
   * cuadro, el torso gira hacia la vista lo justo para que no. Con el campo de
   * visión y la pantalla de cada uno (opciones).
   */
  private hideShoulders(cam: THREE.Camera): void {
    const m = cam.projectionMatrix.elements;
    const tx = 1 / m[0], ty = 1 / m[5]; // la mitad de lo que se ve, a 1 m
    const cx = 1 / Math.hypot(1, tx), cy = 1 / Math.hypot(1, ty);
    const inv = this.hQ.copy(cam.quaternion).invert();
    const hidden = (): boolean => {
      for (const side of [-1, 1]) {
        const p = this.pP.set(side * SHOULDER_X, SHOULDERS.y, SHOULDERS.z).applyQuaternion(this.group.quaternion);
        p.add(this.group.position).sub(cam.position).applyQuaternion(inv);
        // Cuánto queda por afuera del borde de abajo y del costado (m).
        const below = (-p.y + p.z * ty) * cy, beside = (Math.abs(p.x) + p.z * tx) * cx;
        if (Math.max(below, beside, p.z) < SHOULDER_R) return false;
      }
      return true;
    };
    if (hidden()) return;
    this.hFrom.copy(this.group.quaternion);
    let lo = 0, hi = 1;
    for (let k = 0; k < 7; k++) {
      const mid = (lo + hi) / 2;
      this.group.quaternion.slerpQuaternions(this.hFrom, cam.quaternion, mid);
      if (hidden()) hi = mid;
      else lo = mid;
    }
    this.group.quaternion.slerpQuaternions(this.hFrom, cam.quaternion, hi);
  }

  /**
   * La cabeza nunca entra en la piedra (Juan, 2026-12-11: empujando desde
   * abajo, con el envión, se metía). Si los ojos, o la cara un poco más
   * adelante, quedan más cerca que esto de su superficie, la vista se corre
   * hacia afuera lo justo.
   */
  keepHeadOut(cam: THREE.Camera, rock: THREE.Object3D): void {
    for (let it = 0; it < 2; it++) {
      const c = this.hC.copy(cam.position).sub(rock.position);
      const r = c.length();
      if (r > 1.4 || r < 1e-3) return;
      c.divideScalar(r);
      let need = this.surface(rock, c, this.hS).distanceTo(rock.position) + HEAD_CLEAR - r;
      // La cara: un poco adelante de los ojos.
      const f = this.hF.set(0, 0, -FACE_AHEAD).applyQuaternion(cam.quaternion).add(cam.position).sub(rock.position);
      const rf = f.length();
      if (rf > 1e-3) need = Math.max(need, this.surface(rock, f.divideScalar(rf), this.hS).distanceTo(rock.position) + FACE_CLEAR - rf);
      if (need <= 1e-4) return;
      cam.position.addScaledVector(c, need);
    }
  }

  /** Dónde apoyaría una mano nueva (mundo): donde dice la física; si no encontró, frente al hombro. */
  private homeOf(i: number, g: PlayerState['grips'][number], out: THREE.Vector3): THREE.Vector3 {
    if (g.homeOk) return out.set(g.home.x, g.home.y, g.home.z);
    out.set(this.hands[i].side * 0.18, SHOULDERS.y, SHOULDERS.z);
    return this.group.localToWorld(out);
  }

  /** Si `p` (en la vista) quedó adentro de la piedra, lo saca. */
  private outside(rock: THREE.Object3D, p: THREE.Vector3): void {
    const w = this.group.localToWorld(this.pP.copy(p)).sub(rock.position);
    const r = w.length();
    if (r > 1.1 || r < 1e-3) return;
    const d = this.pD.copy(w).divideScalar(r);
    const s = this.surface(rock, d, this.pTo).distanceTo(rock.position) + SKIN;
    if (r < s) p.copy(this.group.worldToLocal(this.pTo.copy(rock.position).addScaledVector(d, s)));
  }

  /**
   * Coloca las manos en espacio de cámara. `rock` es la malla de la piedra,
   * para apoyar las palmas sobre su superficie.
   */
  /**
   * Mirarse las palmas: un rato sin tocar nada, con la piedra quieta (en un
   * rellano, calzada o lejos de ella), las manos suben a la cara, primero
   * una y después la otra. Cualquier tecla o el mouse lo corta. No vuelve a
   * pasar hasta un buen rato después.
   */
  private updateLook(s: PlayerState, dt: number): number {
    // Cayendo o tirado, no: las manos se van enseguida.
    const down = s.tumble > 0 || s.lying > 0.3;
    const still = s.rockSpeed < 0.05 && !s.pushing && !s.freeLook && !down;
    const quiet = (this.lookForce && !down) || (still && (s.phase === 'walking' || (s.phase === 'contact' && (s.onLanding || s.anchored))));
    const idle = this.lookForce ? Infinity : this.idle;
    this.lookCool -= dt;
    if (!this.lookOn && quiet && idle > P.lookAfter && this.lookCool <= 0) {
      this.lookOn = true;
      this.lookT = 0;
      // Cuanto peor están, más se las queda mirando.
      this.lookDur = P.lookSeconds * (0.7 + 1.3 * Math.max(s.wound[0], s.wound[1]));
    }
    if (this.lookOn) {
      this.lookT += dt;
      if (this.lookT > this.lookDur || idle < P.lookAfter || !quiet || (this.lookForce && this.idle < 0.05 && this.lookT > 0.5)) {
        this.lookOn = false;
        this.lookForce = false;
        this.lookCool = P.lookCooldown;
      }
    }
    let most = 0;
    for (let i = 0; i < 2; i++) {
      // La izquierda primero; la derecha llega un poco después y se va antes.
      const lag = i * 0.9;
      const want = this.lookOn && this.lookT > lag && this.lookT < this.lookDur - lag * 0.5 ? 1 : 0;
      const rate = want ? 1.1 : down ? 14 : this.idle < 0.1 ? 6 : 1.6;
      this.lookAmt[i] += (want - this.lookAmt[i]) * (1 - Math.exp(-dt * rate));
      most = Math.max(most, this.lookAmt[i]);
    }
    return most;
  }

  /** Para depurar: mirarse las palmas ya, sin esperar nada (lo corta cualquier input). */
  lookNow(): void {
    this.lookCool = 0;
    this.lookForce = true;
  }

  /** Para depurar: cómo llega cada mano a la piedra. */
  reachInfo() {
    const r = this.rig?.reachInfo() ?? [];
    return { lean: this.lean, rise: this.rise, wrist: this.wristClamp.slice(), arms: r, touching: this.hands.map((h) => h.touching) };
  }

  /** Para depurar. */
  lookInfo() {
    return { on: this.lookOn, t: this.lookT, dur: this.lookDur, cool: this.lookCool, idle: this.idle, amt: this.lookAmt.slice(), dip: this.dip, rig: !!this.rig };
  }

  /** Lleva el objetivo de la mano `i` hacia la pose de mirarse la palma. */
  /** Se le fue: dónde la tenía cada mano, y cuál se suelta primero. */
  private startLoss(rock: THREE.Object3D): void {
    const [l, r] = this.hands;
    for (const h of this.hands) {
      h.lossAt.copy(h.at);
      this.group.localToWorld(h.lossAt);
      rock.worldToLocal(h.lossAt);
      // La que quedó cruzada delante del cuerpo se suelta ya y vuelve a su lado.
      h.lossWait = h.touching && h.at.x * h.side > 0.1 ? 0 : Infinity;
    }
    // Nunca las dos juntas: la que está mejor puesta aguanta un poco más.
    const late = l.at.x * l.side > r.at.x * r.side ? l : r;
    if (Number.isFinite(late.lossWait)) late.lossWait = 0.1;
  }

  /** Cuánto la sigue tocando esa mano (1 agarrada, 0 ya se soltó). */
  private lossHold(h: Hand): number {
    if (h.astray > 0) return 0;
    return Number.isFinite(h.lossWait) ? 1 - smoothstep(0.04, 0.24, this.lossT - h.lossWait) : 0;
  }

  /**
   * Dónde va la mano cuando se le va la piedra (espacio de cámara): un
   * instante queda pegada a ella y el brazo se estira; se suelta, sigue
   * tendida hacia donde se va, y baja de a poco. Cada brazo de su lado: no
   * cruza por delante del cuerpo. Devuelve cuánto la sigue tocando.
   */
  private lossTarget(h: Hand, rock: THREE.Object3D, out: THREE.Vector3): number {
    const t = h.astray > 0 ? 0 : this.lossT, hold = this.lossHold(h);
    const sh = this.tmpF.set(h.side * 0.18, -0.29, 0.06);
    const dir = this.group.worldToLocal(this.tmpD.copy(rock.position)).sub(sh).normalize();
    dir.x = h.side * clamp(h.side * dir.x, -0.1, 0.45);
    dir.y = clamp(dir.y, -0.02, 0.2); // a la altura del pecho, aunque ella ya esté abajo: si no, salen de cuadro
    dir.z = Math.min(dir.z, -0.75);
    dir.normalize();
    out.copy(sh).addScaledVector(dir, lerp(0.6, 0.45, smoothstep(0.3, 0.95, t)));
    out.y -= 0.09 * smoothstep(0.35, 1, t);
    out.x = h.side * Math.max(0.12, h.side * out.x);
    if (hold > 0) out.lerp(this.group.worldToLocal(rock.localToWorld(this.tmpN.copy(h.lossAt))), hold);
    // Hasta donde da el brazo, y sin meterse en la piedra si todavía está cerca.
    const v = this.tmpN.copy(out).sub(sh);
    let len = Math.min(v.length(), 0.64);
    v.normalize();
    if (hold < 1) {
      this.ray.set(this.group.localToWorld(this.tmpP2.copy(sh)), this.tmpD.copy(v).transformDirection(this.group.matrixWorld));
      const hit = this.ray.intersectObject(rock, false)[0];
      if (hit) len = Math.min(len, Math.max(0.25, hit.distance - SKIN - 0.01));
    }
    out.copy(sh).addScaledVector(v, len);
    return hold;
  }

  /** La mano que la sigue: la palma hacia abajo y adelante, los dedos tendidos en la línea del brazo; después se aflojan. */
  private lossPose(t: HandTarget, h: Hand, q: THREE.Quaternion): void {
    const a = Math.max(h.astray, this.lossK * (1 - this.lossHold(h)));
    if (a <= 0.001) return;
    const limp = h.astray > 0 ? 0 : smoothstep(0.35, 0.95, this.lossT);
    t.facing.lerp(this.tmpN.set(-h.side * 0.25, -0.85, lerp(-0.6, -0.1, limp)).normalize().applyQuaternion(q), a).normalize();
    t.fingers.lerp(this.tmpF.set(-h.side * 0.05, lerp(0.3, -0.45, limp), -1).normalize().applyQuaternion(q), a);
    t.fingers.addScaledVector(t.facing, -t.fingers.dot(t.facing)).normalize();
    t.pole.lerp(this.tmpN.set(h.side * 0.5, -1, 0.3).applyQuaternion(q), a).normalize();
    t.curl = lerp(t.curl, lerp(0.03, 0.42, limp), a);
    t.contact *= 1 - a;
    t.press *= 1 - a;
  }

  /**
   * Manos sueltas (al soltar la piedra, al arrancar): cuelgan como las de
   * alguien cansado. La palma mira al cuerpo, los dedos apuntan abajo y
   * flojos, el codo atrás. Sin esto quedaban derechas, palmas adelante,
   * como quien levanta las manos.
   */
  private dropPose(t: HandTarget, side: number, q: THREE.Quaternion): void {
    const a = smoothstep(0, 1, this.drop);
    if (a <= 0.001) return;
    t.facing.lerp(this.tmpN.set(-side, -0.1, 0.25).normalize().applyQuaternion(q), a).normalize();
    t.fingers.lerp(this.tmpF.set(side * 0.1, -1, -0.2).normalize().applyQuaternion(q), a);
    t.fingers.addScaledVector(t.facing, -t.fingers.dot(t.facing)).normalize();
    t.pole.lerp(this.tmpN.set(side * 0.45, -1, 0.35).applyQuaternion(q), a).normalize();
    t.curl = lerp(t.curl, 0.5, a);
    t.contact *= 1 - a;
    t.press *= 1 - a;
  }

  private lookPose(t: HandTarget, i: number, side: number, q: THREE.Quaternion, time: number): void {
    const a = smoothstep(0, 1, this.lookAmt[i]);
    if (a <= 0.001) return;
    // Palma delante de la cara, abajo; un vaivén lento como quien la da vuelta.
    const sway = Math.sin(time * 0.5 + i * 2.1);
    // A una distancia que el brazo alcanza doblado (si no, el IK la deja corta y abajo).
    this.lookP.set(side * (0.075 - 0.015 * sway), -0.12 + 0.01 * sway, -0.23);
    this.group.localToWorld(this.tmpW.copy(this.lookP));
    t.palm.lerp(this.tmpW, a);
    // La palma mira a los ojos; los dedos, arriba y un poco afuera.
    this.lookN.copy(this.lookP).negate().normalize();
    this.lookF.set(side * (0.35 + 0.25 * sway), 1, -0.3);
    this.lookF.addScaledVector(this.lookN, -this.lookF.dot(this.lookN)).normalize();
    t.facing.lerp(this.lookN.applyQuaternion(q), a).normalize();
    t.fingers.lerp(this.lookF.applyQuaternion(q), a);
    t.fingers.addScaledVector(t.facing, -t.fingers.dot(t.facing)).normalize();
    t.pole.lerp(this.tmpN.set(side * 0.9, -1, 0.4).applyQuaternion(q), a);
    // Flojos, y de vez en cuando los dedos se cierran un poco: ¿duele?
    const flex = Math.pow(Math.max(0, Math.sin(time * 0.9 + i * 1.7)), 6) * 0.35;
    t.curl = lerp(t.curl, 0.22 + flex, a);
    t.contact *= 1 - a;
    t.press *= 1 - a;
  }

  /**
   * Cómo apoya cada mano. Cada vez que se apoya elige: la palma abierta,
   * dedos estirados y separados (lo más común), o las yemas, con los dedos
   * algo doblados. Cada tanto se reacomoda sin mover la mano, y algún dedo
   * se despega y vuelve a apoyarse: las manos sobre la piedra son lo que más
   * se ve, no pueden quedar congeladas.
   */
  /**
   * El gesto de esa mano ahora: cuánto se despega (out, m), cuánto baja a lo
   * largo de la piedra (down, m), los dedos (curl, flat y cuánto pesan: k) y
   * cuánto deja de apoyar (lift, 0..1).
   */
  private gesture(h: Hand): { out: number; down: number; curl: number; flat: number; k: number; lift: number; fist: number; dy: number; cup: number } {
    const u = h.animT;
    const none = { out: 0, down: 0, curl: 0, flat: 0, k: 0, lift: 0, fist: 0, dy: 0, cup: 0 };
    if (h.anim === 1) {
      // Resbala: se va de golpe unos centímetros para abajo, los dedos se
      // abren y arrastran, y vuelve a subir a su lugar. A veces, antes de
      // volver, baja a secarse en la ropa (fuera de cuadro).
      // Cae de golpe (un décimo de segundo), los dedos se aferran, y la
      // mano se despega y vuelve a su lugar por el aire (no deslizándose
      // de vuelta: eso parecía una caricia).
      const v = h.wipe ? Math.min(1, u * (WIPE_S / SLIP_S)) : u;
      const drop = smoothstep(0, 0.1, v);
      const off = smoothstep(0.45, 0.62, v) * (1 - smoothstep(0.82, 1, v));
      const back = smoothstep(0.5, 0.85, v);
      const wp = h.wipe ? smoothstep(0.3, 0.48, u) * (1 - smoothstep(0.8, 1, u)) : 0;
      const grab = smoothstep(0.08, 0.2, v) * (1 - smoothstep(0.45, 0.6, v));
      return {
        ...none,
        out: 0.035 * off + 0.06 * wp,
        down: 0.08 * drop * (1 - back),
        curl: lerp(lerp(-0.12, 0.45, grab), 0.3, wp),
        flat: (1 - grab) * (1 - wp),
        k: Math.max(Math.max(drop * (1 - back), off, grab), wp),
        lift: Math.max(off, wp),
        dy: -0.55 * wp,
      };
    }
    if (h.anim === 3) {
      // Se corre: se despega, va unos centímetros a otro lugar de la piedra
      // y se vuelve a apoyar (queda ahí).
      // Se levanta de verdad mientras se mueve (despegándose apenas, de
      // costado, parecía que la acariciaba) y apoya firme.
      const e = Math.sin(Math.PI * u);
      return { ...none, out: 0.05 * e, curl: 0.25, flat: 0.4, k: 0.6 * e, lift: e };
    }
    if (h.anim === 4) {
      // Las dos juntas frente a la boca, ahuecadas, y vuelven.
      const c = smoothstep(0, 0.22, u) * (1 - smoothstep(0.8, 1, u));
      return { ...none, curl: 0.45, flat: 0.35, k: c, lift: c, cup: c };
    }
    if (h.anim === 2) {
      // Se despega, cierra el puño entero (el pulgar encima), lo aprieta un
      // momento y lo abre bien, estirando los dedos; tres veces, sin apuro, y
      // vuelve a apoyarse.
      // Cada vez distinta: cuántos cierres, cuánto se despega y cuánto cierra.
      const e = smoothstep(0, 0.12, u) * (1 - smoothstep(0.86, 1, u));
      const v = clamp((u - 0.08) / 0.8, 0, 1) * h.flexN;
      const f = v - Math.floor(v);
      const c = (v >= h.flexN ? 0 : smoothstep(0, 0.3, f) * (1 - smoothstep(0.55, 0.85, f))) * h.flexFist;
      // Abierto, los dedos bien estirados (un poco para atrás).
      return { ...none, out: h.flexOut * e, down: 0.03 * e, curl: -0.2 * (1 - c), flat: 1 - c, k: e, lift: e, fist: c * e };
    }
    return none;
  }

  private gripStyle(h: Hand, t: HandTarget, dt: number): void {
    // El agarre de cada momento: más o menos abierto, pero nunca la mano
    // plana (abierta del todo parecía que la acariciaba). Cuánto se
    // flexiona lo decide la fuerza (abajo).
    const pick = () => (Math.random() < 0.5 ? 0.15 + Math.random() * 0.2 : 0.45 + Math.random() * 0.25);
    if (h.touching && !h.wasTouching) {
      h.flatTo = pick();
      h.restyle = 5 + Math.random() * 7;
    }
    h.wasTouching = h.touching;
    if (h.touching) {
      h.restyle -= dt;
      if (h.restyle <= 0) {
        // Cambia de agarre (si lo que sale es lo mismo, se queda como está).
        h.flatTo = pick();
        h.restyle = 5 + Math.random() * 7;
      }
    }
    h.flat += (h.flatTo - h.flat) * (1 - Math.exp(-dt * 3.5));
    // Flexiona cuando hace falta: empujando a fondo, los dedos se arquean y
    // apoyan las yemas; sosteniendo sin fuerza, la mano se afloja.
    t.flat = h.flat * (1 - 0.8 * smoothstep(0.35, 0.95, h.press));

    // Un dedo que se levanta un poco y se vuelve a apoyar (menos haciendo fuerza).
    t.lift.fill(0);
    if (h.fidgetT < 1) {
      h.fidgetT += dt / 0.6;
      const e = Math.sin(Math.PI * Math.min(1, h.fidgetT));
      t.lift[h.fidgetFinger] = e * e * h.fidgetAmp;
    } else if (h.touching) {
      h.fidgetIn -= dt;
      if (h.fidgetIn <= 0) {
        h.fidgetIn = 2.5 + Math.random() * 6;
        h.fidgetFinger = Math.floor(Math.random() * 4);
        h.fidgetAmp = (0.5 + Math.random() * 0.5) * (1 - 0.6 * h.press);
        h.fidgetT = 0;
      }
    }
  }

  /** Mojados por la lluvia (0..1): la piel brilla un poco. */
  setWet(k: number): void {
    this.rig?.setWet(k);
    this.skin.roughness = 0.75 - 0.3 * k;
  }

  /** Hombro, codo y muñeca de los dos brazos (ver ArmRig.armPoints); false si no se ven. */
  armPoints(out: THREE.Vector3[]): boolean {
    if (!this.rig || !this.group.visible) return false;
    this.rig.armPoints(out);
    return true;
  }

  update(cam: THREE.Camera, s: PlayerState, rock: THREE.Object3D, dt: number, time: number): void {
    const contact = s.phase === 'contact' || s.phase === 'engaging';
    const looking = this.updateLook(s, dt);
    this.looking = looking;
    this.dip = smoothstep(0, 1, looking) * 0.19;
    // Recién perdida, los brazos la siguen (lossTarget) y después caen.
    const lost = s.phase === 'slipping';
    this.lossT = lost && !this.wasLost ? 0 : this.lossT + dt;
    const chasing = lost && this.lossT < LOSS_S;
    // Escalando la ladera, las manos se ven agarradas al suelo.
    const climbing = s.phase === 'walking' && s.tumble <= 0 && (s.climb[0].shown || s.climb[1].shown);
    const frame = slopeFrame(s.climbN, s.lookYaw);
    const targetLow = (contact || climbing) && !s.freeLook ? 0 : chasing ? 0 : 1;
    // Al soltar caen como brazos cansados: rápido, y más pesadas cuanto más cansado.
    const fall = lerp(4.5, 6.5, tiredness(s));
    // La muñeca se afloja primero (antes de que la mano baje) y se vuelve a armar al subir.
    const wantDrop = (contact || climbing) && !s.freeLook ? 0 : chasing ? 0 : 1;
    this.drop += (wantDrop - this.drop) * (1 - Math.exp(-dt * (wantDrop > this.drop ? 12 : 9)));
    // Al subir, la mano se arma abajo, fuera de cuadro: recién después entra
    // (si no, al arrancar se veían un instante dadas vuelta).
    const low = targetLow < this.lowered && this.drop > 0.25 ? this.lowered : targetLow;
    this.lowered += (low - this.lowered) * (1 - Math.exp(-dt * (low > this.lowered ? fall : 4)));

    // Van a la piedra en un solo movimiento, desde donde estén (abajo, fuera
    // de cuadro; o ya a la vista, si la atajan: más rápido).
    if (!contact || s.freeLook) this.reach = 0;
    else if (this.reach > 0 || this.drop <= 0.25) {
      if (this.reach === 0) {
        this.reachS = lerp(REACH_FAST_S, REACH_S, this.lowered);
        for (const h of this.hands) h.reachFrom.copy(h.at);
      }
      this.reach = Math.min(1, this.reach + dt / this.reachS);
    }
    if (!contact) this.away = false;
    else if (s.freeLook || looking >= 0.01) this.away = true;
    else if (this.reach >= 1) this.away = false;

    const heaving = s.heaveLoad > 0 || s.heaveT > 0;
    const tension = s.pushing || heaving ? 1 : 0.3;
    // Temblor del cansancio: crece con él y se dispara en las flojeras.
    // Llegado al límite, tiemblan más y por más tiempo.
    const tiredShake = (smoothstep(0.25, 1, s.fatigue) * 0.5 + s.weak + 0.6 * tiredness(s)) * P.fatigueTremor;

    this.group.position.copy(cam.position);
    // Con las manos en la piedra, los hombros son del cuerpo, no de la vista:
    // mirar para otro lado no mueve los brazos (Juan, 2026-12-11: las manos
    // cambiaban de lugar con el mouse, sobre todo con la piedra más abajo).
    // Sueltas, o mirándose las palmas, van con la vista.
    const own = contact && !s.freeLook ? 1 : 0;
    this.bodyK += (own - this.bodyK) * (1 - Math.exp(-dt * 8));
    this.group.quaternion.copy(cam.quaternion);
    const bk = smoothstep(0.02, 0.98, this.bodyK) * (1 - looking);
    if (bk > 0) {
      const e = this.tmpE.setFromQuaternion(cam.quaternion, 'YXZ');
      // (El torso que gira y se ladea con el esfuerzo, sí: body.ts lo suma a la vista.)
      e.y = s.bodyYaw + (e.y - s.lookYaw);
      e.x += BODY_PITCH - s.pitch;
      this.group.quaternion.slerp(this.tmpQ.setFromEuler(e), bk);
    }
    this.bodyRight.set(Math.cos(s.bodyYaw), 0, -Math.sin(s.bodyYaw));
    // Tomando envión (Espacio), los hombros no retroceden tanto como la cabeza.
    if (contact && s.heaveLean < 0) {
      this.group.position.x += Math.sin(s.bodyYaw) * s.heaveLean * HEAVE_BACK;
      this.group.position.z += Math.cos(s.bodyYaw) * s.heaveLean * HEAVE_BACK;
    }
    if (bk > 0) this.hideShoulders(cam);
    this.group.updateMatrixWorld();
    if (lost && !this.wasLost) this.startLoss(rock);
    this.wasLost = lost;
    if (contact || climbing) this.lossK = 0;
    else if (chasing) this.lossK = 1;
    else this.lossK *= Math.exp(-dt * 5);

    // Gestos de las manos (solo se ven: la fuerza no cambia). Uno por vez y
    // con las dos apoyadas.
    const both = contact && s.grips[0].planted && s.grips[1].planted && this.lowered < 0.3 && this.reach >= 1 && !s.freeLook;
    const busy = this.hands[0].anim !== 0 || this.hands[1].anim !== 0;
    // Con la piedra mojada, empujando, a veces una mano se resbala y se vuelve a acomodar.
    const wet = weather().wet;
    this.slipCool = Math.max(0, this.slipCool - dt);
    // (Raro: seguido ponía nervioso, como si no la pudiera agarrar.)
    if (both && !busy && s.pushing && wet > 0.4 && this.slipCool <= 0 && Math.random() < P.handSlip * wet * dt) {
      this.slipCool = 60 + Math.random() * 60;
      const i = Math.random() < 0.5 ? 0 : 1;
      this.hands[i].anim = 1;
      this.hands[i].animT = 0;
      // Muy mojada, la mitad de las veces se la seca en la ropa antes de volver.
      this.hands[i].wipe = wet > 0.5 && Math.random() < 0.5;
      this.onSlip(i);
    }
    // Quieto sosteniéndola, para recuperarse: cada tanto una mano (una y
    // otra) se despega, se abre y se cierra, entumecida, y vuelve.
    const resting = both && !s.pushing && !heaving && s.rockSpeed < 0.05;
    this.restT = resting ? this.restT + dt : 0;
    // El primero tarda (4 a 10 s quieto), y después cada tanto, sin ritmo fijo.
    if (!resting) this.flexIn = 1.5 + Math.random() * 7.5;
    else if (this.restT > 2.5 && !busy) {
      this.flexIn -= dt;
      if (this.flexIn <= 0) {
        // Desentumecerse o correrse a otro lugar de la piedra (buscando dónde
        // apoyar mejor); a veces, nada. Casi siempre le toca a la otra mano,
        // pero no siempre.
        const h = this.hands[this.flexSide];
        const r = Math.random();
        if (r < 0.3) {
          h.anim = 3;
          h.animT = 0;
          h.shiftFrom.copy(h.shift);
          h.shiftTo.set(h.side * (0.01 + Math.random() * 0.04), (Math.random() - 0.4) * 0.07);
        } else if (r < 0.85) {
          h.anim = 2;
          h.animT = 0;
          const n = Math.random();
          h.flexN = n < 0.3 ? 1 : n < 0.75 ? 2 : 3;
          h.flexOut = 0.04 + Math.random() * 0.06;
          h.flexFist = 0.7 + Math.random() * 0.3;
          h.flexDur = h.flexN * (0.75 + Math.random() * 0.45) + 0.5;
        }
        if (Math.random() < 0.75) this.flexSide = 1 - this.flexSide;
        this.flexIn = 6 + Math.random() * 14;
      }
    }
    // Con nieve, quieto un rato: las dos juntas frente a la cara, a calentarlas.
    const snowy = weather().snow;
    if (resting && snowy > 0.35 && this.restT > 4 && !busy) {
      this.warmIn -= dt;
      if (this.warmIn <= 0) {
        for (const h of this.hands) {
          h.anim = 4;
          h.animT = 0;
        }
        this.warmIn = 22 + Math.random() * 25;
      }
    }
    for (const h of this.hands) {
      if (!h.anim) continue;
      // Si se suelta o empieza a empujar, el gesto se corta (desentumecerse, calentarlas).
      if (!both || ((h.anim === 2 || h.anim === 4) && s.pushing)) h.animT = Math.max(h.animT, 0.85);
      h.animT += dt / (h.anim === 1 ? (h.wipe ? WIPE_S : SLIP_S) : h.anim === 3 ? SHIFT_S : h.anim === 4 ? WARM_S : h.flexDur);
      if (h.anim === 3) h.shift.lerpVectors(h.shiftFrom, h.shiftTo, smoothstep(0.2, 0.8, h.animT));
      if (h.animT >= 1) {
        h.anim = 0;
        h.animT = 0;
        h.wipe = false;
      }
    }
    // La piedra se trabó empujando (frenó de golpe): un tirón que llega a los brazos y a la vista.
    const decel = (this.prevSpeed - s.rockSpeed) / Math.max(dt, 1e-3);
    if (contact && s.pushing && this.prevSpeed > 0.2 && decel > 2.5) {
      const k = clamp((decel - 2.5) / 6, 0.2, 1);
      this.jolt = Math.max(this.jolt, 0.045 * k);
      s.shake = Math.max(s.shake, 0.35 * k);
    }
    this.prevSpeed = s.rockSpeed;
    this.jolt *= Math.exp(-dt * 7);

    for (let i = 0; i < 2; i++) {
      const h = this.hands[i];
      const g = s.grips[i];
      // Sin la piedra: posición de reposo en espacio de cámara.
      let x = h.side * lerp(0.19, 0.15, tension);
      let y = lerp(-0.17, -0.12, tension);
      y -= this.lowered * 0.5; // bajadas fuera de cuadro al caminar
      x += h.side * this.drop * 0.04; // colgando, al costado del cuerpo
      // Escalando, la mano que no está en la ladera queda abajo, fuera de cuadro.
      if (climbing && !s.climb[i].shown) y -= 0.5;
      // Temblor: cansancio general y, en cada brazo, empujar con toda su fuerza.
      const force = contact
        ? (h.side < 0 ? s.forceL : s.forceR) / Math.max(1, handForceBase())
        : climbing && s.climb[i].planted
          ? s.strain
          : 0;
      // Temblor de cada mano: el de un músculo cansado o al límite, de 8 a
      // 12 temblores por segundo, irregular y distinto en cada mano.
      // Con el cuerpo cargado del todo, los brazos tiemblan: es la señal de «ya está».
      const loaded = contact ? 0.6 * smoothstep(0.85, 1, s.heaveLoad) : 0;
      const shake = (tiredShake + loaded + smoothstep(0.8, 1.1, force) * 0.4) * (contact || climbing ? 1 : 0.4) + shiver(s, time) * 0.5;
      h.shake = shake;
      const ph = h.side * 1.7;
      const amp = shake * 0.005;
      const sx = (Math.sin(time * 61 + ph) + 0.6 * Math.sin(time * 83 + ph * 2.3) + 0.4 * Math.sin(time * 9.3 + ph)) * amp;
      const sy = (Math.sin(time * 57 - ph) + 0.6 * Math.sin(time * 77 + ph * 1.1) + 0.4 * Math.sin(time * 7.1 - ph)) * amp;
      h.shakeX = sx;
      h.shakeY = sy;

      // Sobre la piedra, la mano está donde la física la tiene agarrada (y
      // ahí empuja): acompaña a la piedra cuando rueda. Reacomodándose, va
      // por el aire, separándose un poco, hasta donde se va a apoyar.
      h.touching = false;
      let placed = false;
      // De su lado ya no hay piedra.
      let astray = false;
      const ch = s.climb[i];
      if (climbing && ch.shown && this.lowered < 0.6) {
        // Escalando: la mano va (por el aire, en arco, despegándose de la
        // ladera) a su agarre, y ahí apoya sobre el suelo.
        const e = smoothstep(0, 1, ch.move);
        this.tmpW.set(ch.from.x, ch.from.y, ch.from.z).lerp(this.tmpD.set(ch.at.x, ch.at.y, ch.at.z), e);
        // Nunca por debajo del terreno en el camino, ni del que se ve: la malla
        // va recta entre vértices y en lo cóncavo queda por encima.
        this.tmpW.y = Math.max(this.tmpW.y, drawnGround(this.tmpW.x, this.tmpW.z));
        groundNormal(this.tmpW.x, this.tmpW.z, this.tmpN);
        this.tmpW.addScaledVector(this.tmpN, SKIN + 0.02 + Math.sin(Math.PI * e) * 0.16);
        h.touching = ch.planted;
        placed = true;
      } else if (contact && this.reach > 0) {
        // Siempre por afuera de la piedra. Apoyada, queda pegada a ella y
        // rueda con ella; cuando la física la suelta, o el brazo ya no le da,
        // da un paso: se despega y la rodea hasta un lugar cómodo. (Antes
        // resbalaba por encima, siguiendo al hombro.)
        const dir = this.handDir;
        const o = this.hands[1 - i];
        const toRock = this.tmpQ.copy(rock.quaternion).invert();
        if (h.wasPlanted && !g.planted) h.stepDue = true;
        h.wasPlanted = g.planted;
        let up = 0;
        if (this.reach < 1) {
          // Llegando: derecho a donde va a apoyar.
          astray = !this.place(i, rock, this.homeOf(i, g, this.tmpD), dir, STEP_SPARE);
          h.stick.copy(dir).applyQuaternion(toRock);
          h.flying = h.stepDue = false;
          h.drag = 0;
          h.shift.set(0, 0);
          h.shiftWas.set(0, 0);
        } else {
          if (!h.flying && g.planted) {
            // Apoyada de verdad: la mano está donde empuja la física (Juan,
            // 2026-12-11: quedaban en lugares donde no hacían la fuerza).
            // El punto de la física está en coordenadas de la piedra.
            this.tmpD.set(g.local.x, g.local.y, g.local.z).normalize().applyQuaternion(rock.quaternion);
            this.surface(rock, this.tmpD, this.tmpW);
            // Corriéndose a otro lugar (un gesto, quieto): lo que lleve corrido.
            if (h.shift.x || h.shift.y) this.tmpW.add(this.tmpD.set(h.shift.x, h.shift.y, 0).applyQuaternion(this.group.quaternion));
            h.shiftWas.copy(h.shift);
            // Si el brazo no llega, el cuerpo se echa hacia ella (más abajo,
            // leanFor): la mano no se corre de donde empuja.
            astray = !this.place(i, rock, this.tmpW, dir, 0, PLANT_STRETCH);
            h.stick.copy(dir).applyQuaternion(toRock);
            h.drag = 0;
            // Cuando la física la suelte, da el paso (abajo, con stepDue).
          } else if (!h.flying) {
            this.surface(rock, this.tmpD.copy(h.stick).applyQuaternion(rock.quaternion), this.tmpW);
            // Corriéndose a otro lugar (un gesto, quieto).
            const mx = h.shift.x - h.shiftWas.x, my = h.shift.y - h.shiftWas.y;
            if (mx || my) this.tmpW.add(this.tmpD.set(mx, my, 0).applyQuaternion(this.group.quaternion));
            h.shiftWas.copy(h.shift);
            astray = !this.place(i, rock, this.tmpW, dir);
            if (this.placeMoved) h.drag += this.surface(rock, dir, this.tmpP2).distanceTo(this.tmpW);
            if (this.placeMoved || mx || my) h.stick.copy(dir).applyQuaternion(toRock);
            // ¿Da un paso? De a una, siempre: nunca sueltan la piedra las dos
            // a la vez (Juan, 2026-12-11). La otra tiene que estar apoyada.
            if ((h.stepDue || h.drag > DRAG_MAX) && !o.flying && o.touching) {
              this.surface(rock, dir, this.tmpW);
              const to = this.tmpN;
              this.place(i, rock, this.homeOf(i, g, this.tmpD), to, 0, PLANT_STRETCH);
              if (this.surface(rock, to, this.tmpP2).distanceTo(this.tmpW) > STEP_MIN) {
                h.flying = true;
                h.flyT = 0;
                h.liftFrom.copy(h.at); // de donde se la ve, no de donde la tenía la física
              }
              h.stepDue = false;
              h.drag = 0;
            }
          }
          if (h.flying) {
            // Si la piedra se viene, vuelve de golpe (como en push.ts).
            // Va a donde la va a apoyar la física, y llega cuando ella (push.ts).
            h.flyT = Math.min(1, h.flyT + (dt * (s.rockSpeedAlong < -0.1 ? 3 : 1)) / P.regripTime);
            astray = !this.place(i, rock, this.homeOf(i, g, this.tmpD), dir, 0, PLANT_STRETCH);
            const e = smoothstep(0, 1, h.flyT);
            const a = this.group.localToWorld(this.tmpP2.copy(h.liftFrom)).sub(rock.position);
            const r = a.length();
            a.divideScalar(Math.max(r, 1e-3));
            const over = Math.max(0, r - this.surface(rock, a, this.tmpW).distanceTo(rock.position) - SKIN);
            up = Math.min(over, 0.3) * (1 - e) + Math.sin(Math.PI * e) * HAND_ARCH;
            this.pQ.setFromUnitVectors(a, dir);
            dir.copy(a).applyQuaternion(this.pQ2.identity().slerp(this.pQ, e));
            if (h.flyT >= 1) {
              h.flying = false;
              h.stick.copy(dir).applyQuaternion(toRock);
              h.drag = 0;
              h.shift.set(0, 0);
              h.shiftWas.set(0, 0);
            }
          }
          h.touching = !h.flying && !astray;
        }
        this.surface(rock, dir, this.tmpW);
        this.surfaceNormal(rock, dir, this.tmpN);
        this.tmpW.addScaledVector(this.tmpN, SKIN + up);
        placed = true;
      }
      if (!contact) h.flying = h.stepDue = h.wasPlanted = false;
      h.astray = contact ? h.astray + ((astray ? 1 : 0) - h.astray) * (1 - Math.exp(-dt * 10)) : 0;
      if (astray) {
        this.lossTarget(h, rock, this.tmpW);
        this.group.localToWorld(this.tmpW);
      }
      if (placed) {
        this.tmpP.copy(this.group.worldToLocal(this.tmpW));
        // Apoyada, la palma no se mueve del lugar: tiembla el brazo (el codo,
        // más abajo) y la presión de los dedos. En el aire, toda la mano.
        const loose = h.touching ? 0.08 : 1;
        this.tmpP.x += sx * loose;
        this.tmpP.y += sy * loose;
        this.tmpN.applyQuaternion(this.tmpQ.copy(this.group.quaternion).invert());
        // La muñeca no se dobla más de lo que da: la palma se aparta como
        // mucho WRIST_MAX de la dirección del brazo (de la mano al hombro),
        // aunque la cara de la piedra esté más torcida.
        this.tmpD.set(-this.tmpP.x * 0.5, -0.28 - this.tmpP.y, -this.tmpP.z).normalize();
        const tilt = this.tmpN.angleTo(this.tmpD);
        this.wristClamp[i] = Math.max(0, tilt - WRIST_MAX) * THREE.MathUtils.RAD2DEG;
        // Escalando, la mano apoya plana en la ladera: la muñeca va derecha
        // con el brazo a lo largo del suelo (no es una pared de frente).
        if (tilt > WRIST_MAX && !(climbing && s.climb[i].shown)) {
          this.tmpQ.setFromUnitVectors(this.tmpD, this.tmpN);
          this.tmpN.copy(this.tmpD).applyQuaternion(this.qId.identity().slerp(this.tmpQ, WRIST_MAX / tilt));
        } else if (tilt < WRIST_MIN && !(climbing && s.climb[i].shown)) {
          // Siempre hacia abajo (sube el talón): es lo único que endereza la
          // muñeca. Hacia donde ya se apartaba, la palma quedaba de canto y
          // cambiaba de lado de un cuadro a otro.
          this.tmpF.set(0, -1, 0).addScaledVector(this.tmpD, this.tmpD.y).normalize();
          this.tmpN.addScaledVector(this.tmpF, Math.sin(WRIST_MIN) - this.tmpN.dot(this.tmpF) * 0.5).normalize();
        }
        // Cuánto se dobla hacia atrás (para rellenar el pliegue: armRig).
        this.wristBend[i] = smoothstep(15, 55, 90 - Math.max(WRIST_MIN, Math.min(tilt, WRIST_MAX)) * THREE.MathUtils.RAD2DEG);
        h.normal.lerp(this.tmpN, 1 - Math.exp(-dt * (contact ? 22 : 14))).normalize();
        const gp = this.gesture(h);
        if (gp.out || gp.down || gp.dy) {
          // Afuera, despegándose de la piedra; y abajo, a lo largo de ella.
          this.tmpD.set(0, -1, 0).addScaledVector(h.normal, h.normal.y).normalize();
          this.tmpP.addScaledVector(h.normal, gp.out).addScaledVector(this.tmpD, gp.down);
          this.tmpP.y += gp.dy;
          this.tmpP.x += h.side * 0.12 * (gp.dy / -0.55);
        }
        if (gp.cup > 0) {
          // Frente a la boca, ahuecadas, las palmas hacia adentro.
          this.tmpP.lerp(this.tmpD.set(h.side * 0.04, -0.12, -0.26), gp.cup);
          h.normal.lerp(this.tmpD.set(h.side * 0.75, -0.15, -0.6).normalize(), gp.cup).normalize();
        }
        if (gp.lift > 0.3) h.touching = false;
        // Apoyada sigue a la piedra sin demora (si no, se metería en ella).
        if (contact && this.reach < 1) {
          // Llegando: desde abajo hasta el apoyo, en arco, algo separada de la piedra.
          const e = smoothstep(0, 1, this.reach);
          h.at.lerpVectors(h.reachFrom, this.tmpP, e).addScaledVector(h.normal, Math.sin(Math.PI * e) * 0.05);
          this.outside(rock, h.at);
        } else if (contact) {
          // Lo que se mueva de golpe (la piedra que se corre, otro apoyo), la
          // mano lo alcanza enseguida pero no salta; y nunca por adentro.
          const far = h.at.distanceTo(this.tmpP), step = HAND_SPEED * dt;
          if (far <= step) h.at.copy(this.tmpP);
          else h.at.lerp(this.tmpP, step / far);
          if (far > step + 0.02) h.touching = false;
          if (!gp.dy && !gp.cup) this.outside(rock, h.at);
        } else if (h.touching) h.at.copy(this.tmpP);
        else h.at.lerp(this.tmpP, 1 - Math.exp(-dt * 30));
      } else {
        this.tmpP.set(x + sx, y + sy, -0.5);
        let follow = 18;
        if (this.lossK > 0.001) {
          const held = this.lossTarget(h, rock, this.tmpW);
          this.tmpW.x += sx;
          this.tmpW.y += sy;
          this.tmpP.lerp(this.tmpW, this.lossK);
          follow = lerp(18, lerp(12, 30, held), this.lossK);
        }
        h.normal.lerp(this.tmpN.set(0, 0, 1), 1 - Math.exp(-dt * 8)).normalize();
        h.at.lerp(this.tmpP, 1 - Math.exp(-dt * follow));
      }

      h.root.position.copy(h.at);
      // Palmas apoyadas: dedos hacia arriba, un poco hacia afuera.
      h.palm.rotation.set(-0.25 - tension * 0.1 - this.drop * 2.6, h.side * this.drop * 1.2, -h.side * 0.25);
      // Dedos: abiertos al empujar, flojos al descansar.
      for (let i = 0; i < h.fingers.length; i++) {
        const f = h.fingers[i];
        f.rotation.z = (i - 1.5) * 0.08 * (0.5 + tension);
        f.rotation.x = lerp(-0.35, 0.05, tension);
      }
    }

    // Enrojecimiento con el cansancio (efecto de material, sin animar).
    const red = smoothstep(0.5, 1, s.fatigue);
    this.skin.color.setRGB(lerp(0.6, 0.72, red), lerp(0.42, 0.36, red), lerp(0.3, 0.28, red));
    // Empujando al límite, las yemas se ponen blancas (la sangre se va de la punta).
    this.rig?.setPress(this.hands[0].press, this.hands[1].press);
    this.rig?.setHair(P.armHair);
    this.rig?.setRelief(P.skinRelief);
    // El pliegue de la muñeca, relleno según cuánto se dobla (apoyada); suave.
    for (let i = 0; i < 2; i++) {
      const want = this.hands[i].touching ? this.wristBend[i] : 0;
      this.wristPuff[i] += (want - this.wristPuff[i]) * (1 - Math.exp(-dt * 8));
    }
    this.rig?.setWristBend(this.wristPuff[0], this.wristPuff[1]);

    if (this.rig) {
      this.group.updateMatrixWorld(true);
      const q = this.group.quaternion;
      // Dedos: casi rectos apoyados al empujar, flojos al descansar.
      const curl = lerp(0.4, -0.03, tension);
      for (let i = 0; i < 2; i++) {
        const h = this.hands[i];
        const t = this.targets[i];
        h.palm.getWorldPosition(t.palm);
        h.palm.getWorldQuaternion(this.tmpQ);
        t.fingers.set(0, 1, 0).applyQuaternion(this.tmpQ);
        t.facing.set(0, 0, -1).applyQuaternion(this.tmpQ);
        // Apoyadas, la palma copia la superficie de la piedra: mira hacia
        // adentro de ella y los dedos siguen el plano tangente, sin hundirse.
        const press = 1 - this.lowered;
        this.tmpF.copy(h.normal).negate().applyQuaternion(q);
        t.facing.lerp(this.tmpF, press).normalize();
        t.fingers.addScaledVector(t.facing, -t.fingers.dot(t.facing)).normalize();
        // De costado, la muñeca se tuerce poco (~25°): los dedos no se apartan
        // más que eso de la línea del brazo (del hombro a la palma: fijo a la
        // vista, no depende de cómo quedó el codo), vista sobre el plano de la
        // palma. La corrección entra y sale suave (si no, la mano saltaba).
        let want = 0;
        const a = this.tmpW.set(h.side * 0.2, -0.3, 0.05).applyMatrix4(this.group.matrixWorld);
        a.subVectors(t.palm, a);
        const armLen = a.length();
        a.addScaledVector(t.facing, -a.dot(t.facing));
        if (a.lengthSq() > 1e-6) {
          // Si el brazo baja casi derecho contra la piedra (apoyada encima,
          // con la piedra baja y cerca), lo poco que queda de él sobre la
          // cara es sobre todo de costado: seguirlo giraba los dedos hacia
          // afuera, como alas. Ahí la mano queda con los dedos adelante.
          const along = smoothstep(0.35, 0.7, a.length() / Math.max(armLen, 1e-6));
          a.normalize();
          const ang = Math.atan2(this.tmpD.crossVectors(a, t.fingers).dot(t.facing), a.dot(t.fingers));
          const lim = WRIST_SIDE;
          if (Math.abs(ang) > lim) want = (Math.sign(ang) * lim - ang) * press * along;
        }
        this.sideFix[i] += (want - this.sideFix[i]) * (1 - Math.exp(-dt * 6));
        if (Math.abs(this.sideFix[i]) > 1e-4) t.fingers.applyQuaternion(this.tmpQ.setFromAxisAngle(t.facing, this.sideFix[i]));
        // Cuánto se curva la piedra bajo los dedos: un rayo bajo la punta
        // mide cuánto baja (o sube) la superficie respecto del plano de la
        // palma. Con eso cada falange se acuesta sobre ella.
        let bend = 0;
        if (h.touching && press > 0.5) {
          this.tmpW.copy(t.palm).addScaledVector(t.fingers, FINGER_REACH).addScaledVector(t.facing, -0.12);
          this.ray.set(this.tmpW, t.facing);
          this.ray.far = 0.3;
          const tip = this.ray.intersectObject(rock, false)[0];
          this.ray.far = 2.5;
          if (tip) {
            // Altura de la superficie bajo la punta, sobre el plano de la palma.
            const drop = this.tmpW.copy(tip.point).sub(t.palm).dot(t.facing) - SKIN;
            bend = clamp((2 * drop) / (FINGER_REACH * FINGER_REACH), -8, 25);
          }
        }
        h.bend += (bend - h.bend) * (1 - Math.exp(-dt * 12));
        t.bend = h.bend;
        // Apoyada, los dedos se acuestan en la piedra; reacomodándose, van
        // en el aire, flojos y doblados.
        h.contact += ((h.touching ? press : 0) - h.contact) * (1 - Math.exp(-dt * 16));
        t.contact = h.contact;
        const handForce = climbing ? (s.climb[i].planted ? s.strain : 0) : (i === 0 ? s.forceL : s.forceR) / Math.max(1, handForceBase());
        h.press += (clamp(handForce, 0, 1) - h.press) * (1 - Math.exp(-dt * 8));
        // Los dedos tiemblan también: la presión salta de a poco.
        t.press = clamp(h.press + h.shake * 0.25 * Math.sin(time * 71 + h.side * 3) * Math.sin(time * 13.7 + h.side), 0, 1);
        // El codo, abajo y hacia afuera.
        // Con la mano apoyada, el temblor sube por el brazo: el codo va y viene.
        const ek = h.touching ? 5 : 0;
        t.pole.set(h.side * 0.8 + h.shakeX * ek, -1 + h.shakeY * ek, 0.2).applyQuaternion(q);
        if (climbing) {
          // Escalando: el codo, hacia el costado y ladera abajo, casi pegado a
          // ella (si sale hacia afuera, viene a la cara y tapa la vista).
          const f = frame;
          const vs = h.side * viewSide(s, f);
          t.pole.set(f.r.x * vs * 0.9 + f.n.x * 0.15 - f.t.x * 0.6, f.r.y * vs * 0.9 + f.n.y * 0.15 - f.t.y * 0.6, f.r.z * vs * 0.9 + f.n.z * 0.15 - f.t.z * 0.6).normalize();
        }
        t.curl = h.touching ? curl : Math.max(curl, 0.35);
        this.gripStyle(h, t, dt);
        if (h.anim) {
          const gp = this.gesture(h);
          t.curl = lerp(t.curl, gp.curl, gp.k);
          t.flat = lerp(t.flat, gp.flat, gp.k);
          t.contact *= 1 - gp.lift;
          t.press *= 1 - gp.lift;
          t.fist = gp.fist;
        } else t.fist = 0;
        if (climbing) {
          // Agarrada a la piedra: los dedos se cierran y clavan la punta, con
          // la muñeca algo levantada; más cerrados cuanto más tira.
          h.grip += ((s.climb[i].planted && h.touching ? 1 : 0) - h.grip) * (1 - Math.exp(-dt * 10));
          t.curl = lerp(t.curl, 0.62 + 0.18 * h.press, h.grip);
          t.flat = lerp(t.flat, 0.05, h.grip);
          t.contact *= 1 - 0.5 * h.grip;
        }
        // También en el aire: ni los dedos ni la palma se meten en la piedra.
        t.guard = contact ? smoothstep(0.5, 1, this.reach) * (1 - looking) : 0;
        this.lossPose(t, h, q);
        this.dropPose(t, h.side, q);
        this.lookPose(t, i, h.side, q, time);
      }
      // Codos: el cuerpo se mete o se aleja para que el brazo quede doblado
      // lo justo (el resto lo hace la piedra, que se lleva las manos al
      // rodar). Empujando, algo doblado; con toda la fuerza y la piedra
      // trabada, el cuerpo se mete y los codos se doblan más.
      // Girándola (clics) los brazos también trabajan: el cuerpo se mete igual.
      const pushing = contact ? Math.max(s.pushing ? 1 : 0, Math.abs(s.twistLoad)) : 0;
      const load = pushing * smoothstep(0.4, 1, s.strain) * (1 - clamp(s.rockSpeed / 0.25, 0, 1));
      // Y con cada paso, un empujón: el pie apoya, el cuerpo entra hacia la
      // piedra y los codos se doblan; la piedra rueda y se vuelven a
      // estirar. Solo si avanza de verdad (quieto, el paso no corre).
      const striding = pushing * smoothstep(0.03, 0.15, s.rockSpeed);
      this.strideFlex += (striding - this.strideFlex) * (1 - Math.exp(-dt * 4));
      const beat = Math.sin(s.stepPhase) ** 2;
      // En lo empinado, el cuerpo se mete debajo de las manos (más pegado a
      // la piedra, ver contactGap en push.ts): los codos van más doblados.
      const steep = contact ? smoothstep(P.contactGapFromDeg, P.contactGapFullDeg, s.slopeDeg) : 0;
      const ext = (contact ? lerp(0.95, 0.88, pushing) : 0.97) - 0.14 * load - 0.09 * this.strideFlex * beat - 0.12 * steep;
      // El hombro (Espacio): cargando, los brazos se estiran y el cuerpo queda
      // atrás; al soltar, los codos se doblan de golpe y entra.
      // Igual en bajada: la retiene con los brazos estirados y el peso atrás.
      const back = contact ? Math.max(0, -s.heaveLean, s.brake) : 0;
      const into = contact ? Math.max(0, s.heaveLean) : 0;
      const extH = lerp(ext, 0.985, back) - 0.24 * into;
      // El cuerpo va hacia las manos: adelante y, si están por encima de los
      // hombros (en lo muy empinado se apoyan arriba, sobre el centro de la
      // piedra), también arriba: se endereza y sube en puntas de pie. Solo
      // adelante, el brazo no llega y la mano queda corta, sin tocar.
      let wantLean = 0;
      let wantRise = 0;
      if (contact && this.reach > 0.6) {
        const mid = this.rig.shoulderMid(this.tmpW);
        this.tmpD.copy(this.targets[0].palm).add(this.targets[1].palm).multiplyScalar(0.5).sub(mid);
        const up = Math.max(0, this.tmpD.y);
        this.tmpF.set(-Math.sin(s.bodyYaw), 0, -Math.cos(s.bodyYaw)); // hacia donde se echa el cuerpo (body.ts)
        this.tmpF.y = 0;
        this.tmpF.normalize();
        const flat = Math.max(0.2, this.tmpD.x * this.tmpF.x + this.tmpD.z * this.tmpF.z);
        this.tmpF.y = up / flat;
        this.tmpF.normalize();
        const move = this.rig.leanFor(this.targets, extH, undefined, this.tmpF);
        const h = Math.hypot(this.tmpF.x, this.tmpF.z);
        wantLean = clamp(this.lean + move * h, -0.1 - 0.12 * back, 0.26 + 0.04 * into) * (1 - looking);
        wantRise = clamp(this.rise + move * this.tmpF.y, 0, P.reachRise) * (1 - looking);
      }
      // Más rápido empujando, para que el vaivén del paso no se borre.
      const k = 1 - Math.exp(-dt * Math.max(lerp(6, 10, this.strideFlex), 24 * into, heaving ? 16 : 0));
      this.lean += (wantLean - this.lean) * k;
      this.rise += (wantRise - this.rise) * k;
      // Escalando: el cuerpo se estira (o se encoge) ladera arriba para que
      // las manos en la ladera lleguen con el brazo apenas doblado.
      const use = [0, 1].map((k) => climbing && s.climb[k].shown);
      const wantC = climbing && this.lowered < 0.6 ? clamp(this.climbLean + this.rig.leanFor(this.targets, 0.93, use), -0.25, 0.4) : 0;
      this.climbLean += (wantC - this.climbLean) * (1 - Math.exp(-dt * 5));
      this.rig.solve(this.targets, rock, climbing ? drawnGround : null);
      this.elbows = this.rig.elbowDeg();
      this.rig.setTint(1, lerp(1, 0.86, red), lerp(1, 0.84, red));
      // Ya arranca con algo de tierra: no es la primera vez que sube.
      const dirt = s.dirt.map((d) => P.dirtBase + (1 - P.dirtBase) * d);
      this.rig.setWear(dirt, s.wound, P.skinPale, P.armDirtBase);
    }
    this.group.visible = this.lowered < 0.98 || (this.rig !== null && looking > 0.01);
    // La sombra de la mano la hace esta recién cuando el brazo del cuerpo ya
    // llegó a ella (hasta ahí, la del cuerpo): si no, se veían separadas.
    const there = contact ? this.reach > 0.6 && !this.away : climbing && this.lowered < 0.5;
    this.ownShadow = this.group.visible && there && looking < 0.01;
    // Mirándose las palmas, la sombra también: sube los brazos a la cara con
    // ellas (antes seguía con los brazos colgando, o sosteniendo la piedra).
    this.leading = (looking >= 0.01 || !this.away) && (contact || this.group.visible);
    this.rig?.setCastShadow(this.ownShadow);
    for (const h of this.hands) for (const c of h.palm.children) c.castShadow = this.ownShadow;
  }
}
