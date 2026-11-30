// El cuerpo: cansancio y cómo se traduce en la cámara. Nunca en números.

import * as THREE from 'three';
import { P } from '../config.ts';
import { slopeT } from './push.ts';
import { type PlayerState, type SimEvent, clamp, smoothstep } from './state.ts';

export function updateFatigue(s: PlayerState, dt: number): void {
  if (s.phase !== 'walking') s.running = 0;
  let rate = 0;
  if (s.phase === 'contact') {
    if (s.pushing) {
      rate = (P.fatigueFlat + (P.fatigueSteep - P.fatigueFlat) * slopeT(s.slopeDeg)) * (1 + Math.min(1, s.strain) * P.strainFatigue);
    } else if (s.anchored) {
      rate = -P.recoverWalk;
    } else if (!s.onLanding) {
      rate = (P.fatigueFlat + (P.fatigueSteep - P.fatigueFlat) * slopeT(s.slopeDeg)) * P.fatigueHoldMul;
    } else {
      rate = s.onLanding ? -P.recoverRest : -P.recoverWalk;
    }
  } else if (s.phase === 'walking') {
    rate = -P.recoverWalk + (P.recoverWalk + P.runFatigue) * s.running;
  }
  s.fatigue = clamp(s.fatigue + rate * dt, 0, 1);
  if (!P.fatigueEnabled) {
    s.fatigue = 0;
    s.exhausted = false;
    return;
  }
  if (s.exhausted && s.fatigue < P.exhaustedUntil) s.exhausted = false;
}

/** Avanza el ciclo de pasos según la distancia recorrida y emite pasos. */
export function advanceSteps(s: PlayerState, moved: number, events: SimEvent[]): void {
  const before = Math.floor(s.stepPhase / Math.PI);
  const stepLen = (P.stepLength + (P.runStepLength - P.stepLength) * s.running) * (1 + 0.6 * s.leash);
  s.stepPhase += (moved / stepLen) * Math.PI;
  if (Math.floor(s.stepPhase / Math.PI) !== before) {
    events.push({ type: 'step', surface: s.surface, pushing: s.pushing });
  }
}

const tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');

/** Coloca la cámara: ojos, paso, respiración, temblor, desequilibrio, sacudida. */
/**
 * `lean`: cuánto se mete el cuerpo hacia la piedra (m) para que los brazos
 * lleguen doblados (lo calcula hands.ts).
 */
export function placeCamera(cam: THREE.PerspectiveCamera, s: PlayerState, time: number, dt: number, lean = 0): void {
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

  // Respiración: más rápida y profunda con el cansancio.
  const breathRate = 0.25 + s.fatigue * 0.6;
  const breath = Math.sin(time * Math.PI * 2 * breathRate) * (0.004 + s.fatigue * 0.012);

  // Temblor de la vista con cansancio alto.
  // Temblor de la vista: cansancio alto, la correa, o empujar con toda la fuerza.
  const fullForce = s.phase === 'contact' ? smoothstep(0.85, 1.05, s.strain) * 0.5 : 0;
  const tremorAmt = Math.max(smoothstep(0.65, 1, s.fatigue), smoothstep(0.75, 1, s.leash) * 0.6, fullForce) * 0.006;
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

  const eyeTarget = s.phase === 'contact' || s.phase === 'engaging' ? P.eyeHeightPushing - push * 0.04 : P.eyeHeight;
  s.eye += (eyeTarget - s.eye) * (1 - Math.exp(-dt * 3));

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
  tmpEuler.set(s.pitch + tremY + shY + breath * 0.5, s.lookYaw + tremX + shX, roll + shX * 0.5, 'YXZ');
  cam.quaternion.setFromEuler(tmpEuler);
}
