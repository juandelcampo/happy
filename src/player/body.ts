// El cuerpo: cansancio y cómo se traduce en la cámara. Nunca en números.

import * as THREE from 'three';
import { P } from '../config.ts';
import { type PlayerState, type SimEvent, clamp, smoothstep } from './state.ts';

/**
 * Cansancio: lo que cansa es la fuerza. Empujar por encima de lo que se
 * aguanta (P.aerobic) cansa, más cuanto más fuerte; por debajo, se recupera.
 * Agotado no se puede empujar (push.ts), pero las manos siguen sosteniendo.
 * El corazón lo anuncia: late más rápido con el cansancio y con la fuerza.
 */
export function updateFatigue(s: PlayerState, dt: number): void {
  if (s.phase !== 'walking') s.running = 0;
  const effort = s.phase === 'contact' ? s.effort : 0;
  let rate = 0;
  if (s.phase === 'contact' && s.pushing) {
    const a = P.aerobic;
    rate = effort > a ? (effort - a) / (1 - a) / P.fatigueSeconds : -(a - effort) / a / P.recoverPushSeconds;
  } else if (s.phase === 'contact' || s.phase === 'engaging') {
    // Sosteniendo en pendiente se recupera despacio; quieta, más rápido.
    const resting = s.onLanding || s.anchored || (s.rockSpeed < 0.02 && s.forceL + s.forceR < 1);
    rate = -1 / (resting ? P.recoverRestSeconds : P.recoverHoldSeconds);
  } else if (s.phase === 'walking') {
    // Escalar cansa como empujar fuerte; correr, algo; caminar descansa.
    const climbing = s.climb[0].planted || s.climb[1].planted;
    rate = climbing
      ? (0.75 - P.aerobic) / (1 - P.aerobic) / P.fatigueSeconds
      : s.running > 0.5
        ? P.runFatigue * s.running
        : -1 / P.recoverRestSeconds;
  }
  s.fatigue = clamp(s.fatigue + rate * dt, 0, 1);
  if (!P.fatigueEnabled) {
    s.fatigue = 0;
    s.exhausted = false;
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
  const want = P.heartRest + (P.heartMax - P.heartRest) * Math.pow(s.fatigue, 1.3) + 40 * effort * (s.pushing ? 1 : 0);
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
  const stepLen = (base + (P.runStepLength - base) * s.running) * (1 + 0.6 * s.leash);
  s.stepPhase += (moved / stepLen) * Math.PI;
  if (Math.floor(s.stepPhase / Math.PI) !== before) {
    events.push({ type: 'step', surface: s.surface, pushing: s.pushing, running: s.running });
  }
}

const tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');

/** Coloca la cámara: ojos, paso, respiración, temblor, desequilibrio, sacudida. */
/**
 * `lean`: cuánto se mete el cuerpo hacia la piedra (m) para que los brazos
 * lleguen doblados (lo calcula hands.ts).
 */
/** `dip`: cuánto baja la vista para mirarse las manos (rad; hands.ts). */
export function placeCamera(cam: THREE.PerspectiveCamera, s: PlayerState, time: number, dt: number, lean = 0, dip = 0): void {
  s.shake = Math.max(0, s.shake - dt * 0.9);
  const b = P.bobAmount;
  const push = s.phase === 'contact' && s.pushing ? 1 : 0;
  const walking = s.phase === 'walking' ? 1 + s.running * 1.2 : 0;

  // Paso: más corto y con un empujón hacia adelante si se empuja.
  const stepS = Math.sin(s.stepPhase);
  const heavy = 1 + 0.8 * s.leash; // la correa: cada paso pesa más
  const bobY = -Math.abs(stepS) * 0.028 * b * (push + walking * 0.8) * heavy;
  const bobSide = Math.sin(s.stepPhase * 0.5) * 0.012 * b * (push + walking);
  const lunge = Math.abs(stepS) * 0.03 * b * push;

  // Respiración: el pecho sube al inhalar y baja al exhalar, al ritmo de lo
  // que se oye (audio). Sin audio todavía, una onda más rápida y profunda
  // con el cansancio.
  const breathRate = 0.25 + s.fatigue * 0.6;
  const breath = s.breathLift >= 0
    ? (s.breathLift - 0.3) * 0.03
    : Math.sin(time * Math.PI * 2 * breathRate) * (0.004 + s.fatigue * 0.012);

  // Temblor de la vista con cansancio alto.
  // Temblor de la vista: cansancio alto, la correa, o empujar con toda la fuerza.
  // El cansancio y la fuerza tiemblan en las manos (hands.ts), no en la vista:
  // acá solo queda el temblor de la correa.
  const tremorAmt = smoothstep(0.75, 1, s.leash) * 0.6 * 0.006;
  const tremX = (Math.sin(time * 37.1) + Math.sin(time * 23.7)) * tremorAmt;
  const tremY = (Math.sin(time * 31.3) + Math.sin(time * 19.1)) * tremorAmt;

  // Sacudida de la caída.
  const sh = s.shake * s.shake;
  const shX = (Math.sin(time * 41) + Math.sin(time * 67)) * 0.02 * sh;
  const shY = (Math.sin(time * 53) + Math.sin(time * 29)) * 0.02 * sh;

  // El cuerpo carga hacia la mano que empuja más, y se agacha con la fuerza.
  const inContact = s.phase === 'contact' ? 1 : 0;
  const fMax = Math.max(1, P.handForce);
  const side = ((s.forceR - s.forceL) / fMax) * inContact;
  const shift = side * 0.06;
  const roll = -side * 0.025;
  const strainDip = Math.min(1, s.strain) * 0.05 * inContact;

  // Escalando, agachado contra la ladera; cayendo o tirado, a ras del suelo.
  const climbing = s.climb[0].planted || s.climb[1].planted ? 1 : 0;
  const down = Math.max(s.lying * 1.25, s.tumble * 1.1, climbing * 0.55);
  const eyeTarget =
    (s.phase === 'contact' || s.phase === 'engaging' ? P.eyeHeightPushing - push * 0.04 : P.eyeHeight) - s.kneel * P.kneelDrop - down;
  s.eye += (eyeTarget - s.eye) * (1 - Math.exp(-dt * (s.tumble > 0 ? 10 : 3)));

  // Cada latido se siente en la vista cuando el cansancio es alto.

  const fx = -Math.sin(s.lookYaw);
  const fz = -Math.cos(s.lookYaw);
  const rx = Math.cos(s.lookYaw);
  const rz = -Math.sin(s.lookYaw);
  const inLean = s.phase === 'contact' || s.phase === 'engaging' ? lean : 0;
  const fwd = lunge + inLean;
  cam.position.set(
    s.pos.x + fx * fwd + rx * (bobSide + shift),
    s.pos.y + s.eye + bobY + breath - strainDip,
    s.pos.z + fz * fwd + rz * (bobSide + shift),
  );
  // Rodando: la vista da vueltas (cada vez menos al frenar) y se tuerce.
  const spin = s.tumble > 0 ? s.tumbleSpin : 0;
  const tumbleRoll = s.tumble > 0 ? Math.sin(s.tumbleSpin * 0.7) * 0.9 : s.lying * 0.35;
  tmpEuler.set(s.pitch - dip + tremY + shY + breath * 0.5 + spin, s.lookYaw + tremX + shX, roll + shX * 0.5 + tumbleRoll, 'YXZ');
  cam.quaternion.setFromEuler(tmpEuler);
}
