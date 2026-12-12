// El cuerpo: cansancio y cómo se traduce en la cámara. Nunca en números.

import { difficulty, handForceBase } from '../settings.ts';
import * as THREE from 'three';
import { P } from '../config.ts';
import { heightAt, terrainOrNull } from '../world/terrain.ts';
import { weather } from '../world/weather.ts';
import { climbEye, slopeFrame } from './climb.ts';
import { type PlayerState, type SimEvent, clamp, smoothstep, tiredness } from './state.ts';

/**
 * Cansancio: lo que cansa es la fuerza. Empujar por encima de lo que se
 * aguanta (P.aerobic) cansa, más cuanto más fuerte; por debajo, se recupera.
 * Agotado no se puede empujar (push.ts), pero las manos siguen sosteniendo.
 * El corazón lo anuncia: late más rápido con el cansancio y con la fuerza.
 */
/** Lo que se aguanta sin cansarse ahora (× la fuerza máxima): menos al sol y donde el terreno lo pide. */
export function aerobicNow(heat = weather().heat): number {
  return P.aerobic * difficulty().aerobic * (terrainOrNull()?.aerobicScale ?? 1) * (1 - P.heatAerobic * heat);
}

export function updateFatigue(s: PlayerState, dt: number): void {
  if (s.phase !== 'walking') s.running = s.coastX = s.coastZ = 0;
  // En bajada se la retiene con el peso atrás: sin W, del todo; con W, cada vez
  // más a medida que se embala y tira de los brazos.
  const pull = s.pushing ? 0.3 + 0.7 * smoothstep(0.9, P.downhillLose, s.rockSpeedAlong) : 1;
  const brake = s.phase === 'contact' ? smoothstep(4, 10, -s.slopeDeg) * pull : 0;
  s.brake += (brake - s.brake) * (1 - Math.exp(-dt * 5));
  const effort = s.phase === 'contact' ? s.effort : 0;
  let rate = 0;
  // El sol del desierto: se aguanta menos sin cansarse, y se recupera peor.
  const heat = weather().heat;
  if (s.phase === 'contact' && s.pushing) {
    const a = aerobicNow(heat);
    rate = effort > a ? ((effort - a) / (1 - a) / P.fatigueSeconds) * (terrainOrNull()?.fatigueRate ?? 1) : -(a - effort) / a / P.recoverPushSeconds;
  } else if (s.phase === 'contact' || s.phase === 'engaging') {
    // Sosteniendo en pendiente se recupera despacio; quieta, más rápido.
    const resting = s.onLanding || s.anchored || (s.rockSpeed < 0.02 && s.forceL + s.forceR < 1);
    rate = -1 / (resting ? P.recoverRestSeconds * (terrainOrNull()?.restSlow ?? 1) : P.recoverHoldSeconds);
  } else if (s.phase === 'walking') {
    // Escalar: tirar cansa como empujar fuerte, colgado de una mano también;
    // colgado de las dos, casi nada. Correr, algo; caminar descansa.
    const climbing = s.climb[0].planted || s.climb[1].planted;
    const a = aerobicNow(heat);
    rate = climbing
      ? s.effort > a
        ? (s.effort - a) / (1 - a) / P.fatigueSeconds
        : -(a - s.effort) / a / P.recoverHoldSeconds
      : s.running > 0.5
        ? P.runFatigue * s.running
        : -1 / (P.recoverRestSeconds * (terrainOrNull()?.restSlow ?? 1));
  }
  s.footSlip = Math.max(0, s.footSlip - dt / 0.6);
  s.stumble = Math.max(0, s.stumble - dt / 0.8);
  // Recién llegado al límite, recuperarse cuesta más que si se paró antes.
  if (rate < 0) rate *= (1 - P.spentRecover * s.spent) * (1 - P.heatRecover * heat);
  s.fatigue = clamp(s.fatigue + rate * dt, 0, 1);
  if (s.exhausted || s.fatigue >= 0.999) s.spent = 1;
  else s.spent = Math.max(0, s.spent - dt / P.spentSeconds);
  if (!P.fatigueEnabled) {
    s.fatigue = 0;
    s.exhausted = false;
    s.spent = 0;
  }
  if (s.exhausted && s.fatigue < P.exhaustedUntil) s.exhausted = false;

  // Flojeras: cansado, la fuerza cae a ratos, sin ritmo fijo (suma de ondas
  // lentas, de las que solo cuentan los picos). Más seguidas y hondas
  // cuanto más cansado.
  s.bodyClock += dt;
  const t = s.bodyClock;
  const wave = (Math.sin(t * 1.3) + Math.sin(t * 2.17 + 1.1) + Math.sin(t * 0.53 + 2.3)) / 3; // −1..1
  const dip = smoothstep(0.55 - 0.45 * s.fatigue, 1 - 0.4 * s.fatigue, wave * 0.5 + 0.5);
  s.weak = P.fatigueEnabled ? Math.pow(s.fatigue, 1.2) * dip : 0;

  // De rodillas: cae rápido, se levanta despacio.
  s.kneel += ((s.collapsed ? 1 : 0) - s.kneel) * (1 - Math.exp(-dt * (s.collapsed ? 6 : 0.9)));

  // Corazón: sube rápido con el esfuerzo y baja despacio (unos 10 s), así
  // al soltar se oye cómo se va espaciando.
  const want = P.heartRest + (P.heartMax - P.heartRest) * Math.pow(s.fatigue, 1.3) + 40 * (s.pushing ? effort : s.climbPull ? s.strain : 0);
  s.heartRate += (want - s.heartRate) * (1 - Math.exp(-dt * (want > s.heartRate ? 0.8 : 0.1)));
  s.heartPhase = (s.heartPhase + (dt * s.heartRate) / 60) % 1;
}

/** El golpe de un latido (0..1): "lub" al empezar y "dub" un poco después. */
export function heartPulse(phase: number): number {
  const lub = Math.exp(-((phase - 0.02) ** 2) / 0.002);
  const dub = 0.6 * Math.exp(-((phase - 0.2) ** 2) / 0.002);
  return Math.max(lub, dub);
}

/** Avanza el ciclo de pasos según la distancia recorrida y emite pasos. */
export function advanceSteps(s: PlayerState, moved: number, events: SimEvent[]): void {
  const before = Math.floor(s.stepPhase / Math.PI);
  const base = s.phase === 'walking' ? P.walkStepLength : P.stepLength;
  const stepLen = (base + (P.runStepLength - base) * s.running);
  s.stepPhase += (moved / stepLen) * Math.PI;
  if (Math.floor(s.stepPhase / Math.PI) !== before) {
    events.push({ type: 'step', surface: s.surface, pushing: s.pushing, running: s.running });
    // Empujando a fondo sobre suelo mojado y en pendiente, a veces el pie
    // se va para atrás: un instante sin fuerza. Más, cansado.
    if (s.phase === 'contact' && s.pushing && s.footSlip < 0.2) {
      const p = P.footSlip * weather().wet * smoothstep(0.5, 0.95, s.strain) * smoothstep(8, 22, s.slopeDeg) * (1 + tiredness(s));
      if (Math.random() < p) {
        s.footSlip = 1;
        s.shake = Math.max(s.shake, 0.3);
        events.push({ type: 'footSlip', surface: s.surface });
      }
    }
  }
}

/** m que la cabeza retrocede de más al tomar envión para el hombro (Espacio). */
export const HEAVE_BACK = 0.07;
let heaveLow = 0; // 0..1 suavizado: cuánto va agachado en ese gesto

const tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');

/**
 * El bamboleo al andar, para un momento del paso. En 0, 2π… apoya el pie
 * izquierdo y en π, 3π… el derecho: ahí el cuerpo está abajo (cede un poco
 * después de pisar); entre pisada y pisada sube y se carga sobre la pierna
 * apoyada. `run`: 0 caminando, 1 corriendo. En m y rad; `side`, + a la derecha.
 */
export function gaitBob(phase: number, run: number): { y: number; side: number; roll: number; pitch: number } {
  const L = (a: number, b: number) => a + (b - a) * run;
  const low = 0.5 + 0.5 * Math.cos(2 * (phase - L(0.3, 0.5)));
  const over = Math.sin(phase - 0.2); // + sobre la izquierda
  // Ningún paso igual al otro.
  const odd = 1 + 0.14 * Math.sin(phase * 0.37) + 0.1 * Math.sin(phase * 0.83 + 1.7);
  return {
    y: -L(0.036, 0.075) * low * odd,
    side: -L(0.021, 0.03) * over * odd,
    roll: L(0.0075, 0.014) * over * odd,
    pitch: -L(0.004, 0.011) * (low - 0.5) * odd,
  };
}

// Cuánto se bambolea ahora: entra al arrancar y se va al frenar, sin saltos.
let gait = 0;
let gaitPhase = 0;

/**
 * Frío: en la nieve el cuerpo tirita, a ratos (tandas de unos segundos), no
 * todo el tiempo; haciendo fuerza se calienta y tirita menos. 0..1.
 */
export function shiver(s: PlayerState, time: number): number {
  const cold = smoothstep(0.1, 0.45, weather().snow);
  if (cold <= 0) return 0;
  const warm = s.phase === 'contact' && s.pushing ? 0.7 * Math.min(1, s.effort) : s.running > 0.5 ? 0.5 : 0;
  const bout = smoothstep(0.35, 0.8, 0.5 + 0.25 * (Math.sin(time * 0.21) + Math.sin(time * 0.37 + 1.3)));
  return cold * bout * (1 - warm);
}

// Las piernas fallan: muy cansado, a veces una rodilla cede en un paso.
let falter = 0;
let falterSide = 1;
let lastStep = 0;

/** Coloca la cámara: ojos, paso, respiración, temblor, desequilibrio, sacudida. */
/**
 * `lean`: cuánto se mete el cuerpo hacia la piedra (m) para que los brazos
 * lleguen doblados (lo calcula hands.ts).
 */
/** `dip`: cuánto baja la vista para mirarse las manos (rad; hands.ts). */
/** `climbLean`: cuánto se estira el cuerpo ladera arriba escalando para que lleguen las manos (m; hands.ts). */
/** `rise`: cuánto se endereza y sube empujando para llegar a manos altas (m; hands.ts). */
export function placeCamera(cam: THREE.PerspectiveCamera, s: PlayerState, time: number, dt: number, lean = 0, dip = 0, climbLean = 0, rise = 0): void {
  s.shake = Math.max(0, s.shake - dt * 0.9);
  const b = P.bobAmount;
  const push = s.phase === 'contact' && s.pushing ? 1 : 0;

  // Paso: más corto y con un empujón hacia adelante si se empuja.
  const stepS = Math.sin(s.stepPhase);
  const tread = Math.max(push, s.brake);
  if (dt > 0) {
    const rate = Math.abs(s.stepPhase - gaitPhase) / dt; // rad/s; caminando, ~6
    gaitPhase = s.stepPhase;
    const want = s.phase === 'walking' && s.tumble <= 0 ? smoothstep(0.5, 4.5, rate) : 0;
    gait += (want - gait) * (1 - Math.exp(-dt * 7));
  }
  // Cansado, se bambolea más.
  const gk = b * gait * (1 + 0.3 * s.fatigue);
  const gb = gaitBob(s.stepPhase, s.running);
  const bobY = -Math.abs(stepS) * 0.028 * b * tread + gb.y * gk;
  const bobSide = Math.sin(s.stepPhase * 0.5) * 0.012 * b * tread + gb.side * gk;
  const lunge = Math.abs(stepS) * 0.03 * b * push * (1 - s.brake);

  // Respiración: el pecho sube al inhalar y baja al exhalar, al ritmo de lo
  // que se oye (audio). Sin audio todavía, una onda más rápida y profunda
  // con el cansancio.
  const breathRate = 0.25 + s.fatigue * 0.6;
  // Agitado, el pecho se llena más: sube más y va un poco hacia adelante
  // (con las manos en la piedra, los brazos lo acompañan).
  const breath = s.breathLift >= 0
    ? (s.breathLift - 0.3) * (0.022 + 0.03 * s.fatigue)
    : Math.sin(time * Math.PI * 2 * breathRate) * (0.004 + s.fatigue * 0.016);
  const breathFwd = breath * 0.45;

  // El cansancio y la fuerza tiemblan en las manos (hands.ts), no en la vista.
  // Tiritando: rápido e irregular, más en el rolido (los hombros).
  const shiv = shiver(s, time) * 0.0028;
  const tremX = (Math.sin(time * 61.3) + 0.7 * Math.sin(time * 47.9)) * shiv * 0.6;
  const tremY = (Math.sin(time * 53.1) + 0.7 * Math.sin(time * 71.7)) * shiv;
  const shivRoll = (Math.sin(time * 43.3) + 0.6 * Math.sin(time * 67.1)) * shiv;

  // Una rodilla cede: baja de golpe, el cuerpo se ladea hacia esa pierna y
  // vuelve despacio. Solo andando o empujando, y muy cansado.
  const stepIdx = Math.floor(s.stepPhase / Math.PI);
  if (stepIdx !== lastStep) {
    lastStep = stepIdx;
    const moving = s.phase === 'walking' || (s.phase === 'contact' && s.pushing);
    const p = moving && falter <= 0 && P.fatigueEnabled ? 0.1 * smoothstep(0.65, 1, s.fatigue) + (s.weak > 0.5 ? 0.12 : 0) : 0;
    if (Math.random() < p) {
      falter = 1;
      falterSide = stepIdx % 2 ? 1 : -1;
    }
  }
  falter = Math.max(0, falter - dt / 0.8);
  const ft = 1 - falter;
  const give = falter > 0 ? (ft < 0.12 ? ft / 0.12 : 1 - smoothstep(0.12, 1, ft)) : 0;

  // Ráfagas: el cuerpo se corre y se inclina con el viento, y lo sacude.
  const w = weather();
  const gust = s.tumble > 0 ? 0 : w.gust;
  const gSide = (w.windX * Math.cos(s.lookYaw) - w.windZ * Math.sin(s.lookYaw)) * gust; // + hacia la derecha de la vista
  const buffet = (Math.sin(time * 7.3) + Math.sin(time * 11.9 + 1)) * 0.004 * gust;
  // Resbaló un pie: el cuerpo cae un poco y vuelve.
  const slipDrop = s.footSlip * s.footSlip * 0.08;
  // Caminando, se le fue un pie: de golpe adelante y abajo (en ~0,12 s) y se
  // ataja despacio. `lurch` 0..1.
  const sp = 1 - s.stumble;
  const lurch = s.stumble > 0 ? (sp < 0.15 ? Math.sin((sp / 0.15) * Math.PI * 0.5) : 1 - smoothstep(0.15, 1, sp)) : 0;

  // Sacudida de la caída.
  const sh = s.shake * s.shake;
  const shX = (Math.sin(time * 41) + Math.sin(time * 67)) * 0.02 * sh;
  const shY = (Math.sin(time * 53) + Math.sin(time * 29)) * 0.02 * sh;

  // El cuerpo carga hacia la mano que empuja más, y se agacha con la fuerza.
  const inContact = s.phase === 'contact' ? 1 : 0;
  const fMax = Math.max(1, handForceBase());
  const side = ((s.forceR - s.forceL) / fMax) * inContact;
  // El hombro (Espacio): cargando, la cabeza baja entre los brazos; al soltar,
  // entra un hombro y la vista se ladea con él. Cuánto va para atrás o se
  // mete el cuerpo lo dan los codos (hands.ts).
  const heaveBack = inContact * Math.max(0, -s.heaveLean);
  const heaveIn = inContact * Math.max(0, s.heaveLean);
  // Reteniéndola en bajada, las rodillas dobladas: la cadera baja.
  // Agachado al tomar envión, entra agachado: no se endereza en el medio.
  const low = Math.max(heaveBack, heaveIn * 0.6);
  heaveLow += (low - heaveLow) * (1 - Math.exp(-dt * (low > heaveLow ? 20 : 5)));
  const heaveDown = heaveLow * 0.08 + s.brake * 0.08;
  // Girándola, el torso rota con el esfuerzo: el hombro que empuja entra,
  // el que tira sale; la vista gira un poco con ellos y carga hacia el lado
  // que empuja.
  const torso = s.twistLoad * inContact;
  const shift = heaveIn * s.heaveSide * 0.06 + side * 0.06 + torso * 0.05 + gSide * 0.05 + buffet;
  const roll = -heaveIn * s.heaveSide * 0.075 - side * 0.025 - torso * 0.02 - gSide * 0.03;
  const torsoYaw = torso * 0.06 + heaveIn * s.heaveSide * 0.05;
  const strainDip = Math.min(1, s.strain) * 0.05 * inContact;

  // Cayendo o tirado, a ras del suelo (la posición rodando la pone `tumbleCam`).
  const down = s.lying * 1.3;
  const eyeTarget =
    (s.phase === 'contact' || s.phase === 'engaging' ? P.eyeHeightPushing - push * 0.04 : P.eyeHeight) - s.kneel * P.kneelDrop - down;
  s.eye += (eyeTarget - s.eye) * (1 - Math.exp(-dt * (s.lying > 0.5 ? 8 : 2.2)));

  const fx = -Math.sin(s.lookYaw);
  const fz = -Math.cos(s.lookYaw);
  const rx = Math.cos(s.lookYaw);
  const rz = -Math.sin(s.lookYaw);
  // (Recién perdida, se deshace de a poco: hands.ts.)
  const inLean = s.phase !== 'walking' ? lean : 0;
  const inRise = s.phase !== 'walking' ? rise : 0;
  const ct = smoothstep(0, 1, s.climbT);
  // Contra lo que no se sube caminando, el cuerpo se agacha hacia la ladera.
  // Tomando envión, la cabeza se va un poco más atrás que los hombros (que
  // quedan estirados hacia la piedra: hands.ts) y al entrar va con ellos.
  // Con las manos en la piedra, el cuerpo se echa hacia ella, mire a donde mire.
  const toStone = lunge + inLean - heaveBack * HEAVE_BACK + heaveIn * 0.06;
  const bx = s.phase === 'walking' ? fx : -Math.sin(s.bodyYaw);
  const bz = s.phase === 'walking' ? fz : -Math.cos(s.bodyYaw);
  const fwd = s.balk * 0.1 + breathFwd + lurch * 0.14;
  const walkBob = 1 - ct; // escalando, los pasos no mueven la vista: la mueven los brazos
  cam.position.set(
    s.pos.x + fx * fwd + bx * toStone + rx * (bobSide * walkBob + shift),
    s.pos.y + s.eye + inRise + bobY * walkBob + breath - strainDip - heaveDown - slipDrop - s.balk * 0.12 - give * 0.055 - lurch * 0.11,
    s.pos.z + fz * fwd + bz * toStone + rz * (bobSide * walkBob + shift),
  );

  let climbRoll = 0;
  if (ct > 0.001) {
    // Escalando: los ojos pegados a la ladera, el cuerpo contra ella. Cada
    // envión mete la cabeza hacia la pared y la sube; el cuerpo carga hacia
    // la mano que sostiene mientras la otra va a su agarre.
    const f = slopeFrame(s.climbN, s.lookYaw);
    const surge = s.climbPull ? 0.5 - 0.5 * Math.cos(2 * Math.PI * s.climbHeave) : 0;
    climbEye(s, _eye, climbLean);
    const [hl, hr] = s.climb;
    const loneL = hl.planted && !hr.planted ? 1 : 0;
    const loneR = hr.planted && !hl.planted ? 1 : 0;
    s.climbSway += (loneR - loneL - s.climbSway) * (1 - Math.exp(-dt * 4));
    const sway = s.climbSway * 0.07;
    const into = -0.05 * surge * (s.exhausted ? 0.3 : 1);
    // Respirar contra la ladera: el pecho empuja hacia afuera.
    const br = breath * 1.4;
    _eye.x += f.n.x * (into + br) + f.r.x * sway;
    _eye.y += f.n.y * (into + br) + 0.015 * surge;
    _eye.z += f.n.z * (into + br) + f.r.z * sway;
    cam.position.lerp(_eye, ct);
    climbRoll = (-s.climbSway * 0.06 + Math.sin(s.climbHeave * Math.PI * 2) * 0.012 * (s.climbPull ? 1 : 0)) * ct;
  }

  tmpEuler.set(s.pitch - dip - heaveLow * 0.07 + tremY + shY + breath * 0.5 - give * 0.02 + gb.pitch * gk * walkBob - lurch * 0.2, s.lookYaw + torsoYaw + tremX + shX, roll + shX * 0.5 + climbRoll + shivRoll + give * 0.03 * falterSide + gb.roll * gk * walkBob + lurch * 0.05 * s.stumbleSide, 'YXZ');
  cam.quaternion.setFromEuler(tmpEuler);

  // Rodando: la vista es la del cuerpo que rueda; tirado, se acomoda y al
  // levantarse vuelve de a poco a la mirada normal (sin saltos).
  const tw = s.tumble > 0 ? 1 : smoothstep(0, 0.85, s.lying);
  if (tw > 0.001) {
    _tq.set(s.tq.x, s.tq.y, s.tq.z, s.tq.w);
    // Sacudida de los golpes encima de la vista del cuerpo.
    _sq.setFromEuler(tmpEuler.set(shY, shX, shX * 0.5, 'YXZ'));
    _tq.multiply(_sq);
    cam.quaternion.slerp(_tq, tw);
    // El centro del cuerpo, a ras del suelo, más lo que salta; los ojos,
    // un poco corridos del centro, giran con él.
    // De canto el cuerpo está más alto que tirado plano: al volcarse, la
    // vista sube y se aplasta contra el suelo. La cabeza va en una punta
    // del cuerpo, no en el centro: al girar, la vista hace arcos.
    const lift = s.tumble > 0 ? 0.22 + 0.24 * (1 - s.tumbleFlat) : 0.34;
    // Rodando sigue al cuerpo enseguida; tirado, se acomoda despacio.
    const ease = 1 - Math.exp(-dt * (s.tumble > 0 ? 12 : 2));
    tumbleLift += (lift - tumbleLift) * ease;
    tumbleHead += ((s.tumble > 0 ? 0.26 : 0.14) - tumbleHead) * ease;
    const ground = heightAt(s.pos.x, s.pos.z);
    _eye.set(0, tumbleHead, 0).applyQuaternion(_tq);
    _eye.x += s.pos.x;
    _eye.y += ground + tumbleLift + s.hop;
    _eye.z += s.pos.z;
    _eye.y = Math.max(_eye.y, heightAt(_eye.x, _eye.z) + 0.2);
    if (s.tumble > 0) cam.position.copy(_eye);
    else cam.position.lerp(_eye, tw);
  }
}

let tumbleLift = 0.34;
let tumbleHead = 0.14;
const _eye = new THREE.Vector3();
const _tq = new THREE.Quaternion();
const _sq = new THREE.Quaternion();
