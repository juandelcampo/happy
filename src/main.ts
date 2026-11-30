// Happy · hito 1: prototipo de empuje.

import * as THREE from 'three';
import './style.css';
import { ProtoAudio } from './audio/proto.ts';
import { P } from './config.ts';
import { DebugPanel } from './debug/panel.ts';
import { Input } from './input.ts';
import { Screens } from './intro.ts';
import { PHYSICS_DT, createPhysics, initRapier, placeRock } from './physics.ts';
import { advanceSteps, placeCamera, updateFatigue } from './player/body.ts';
import { Hands } from './player/hands.ts';
import { createLeash, leashLocked, updateLeash } from './player/leash.ts';
import {
  applyMouseLook,
  applyRockForces,
  canCatch,
  canEngage,
  catchRock,
  dodgeRock,
  placeAtRock,
  startEngage,
  updateContact,
  updateDerived,
} from './player/push.ts';
import { Post } from './render/post.ts';
import { type Intent, type SimEvent, createPlayerState } from './player/state.ts';
import { updateWalk } from './player/walk.ts';
import { heightAt } from './world/course.ts';
import { buildWorld } from './world/scene.ts';

async function main(): Promise<void> {
  const root = document.getElementById('app')!;
  const canvas = document.createElement('canvas');
  root.appendChild(canvas);
  const screens = new Screens(root);

  const touchOnly = matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches;
  if (touchOnly) {
    screens.showTouchWarning();
    return;
  }

  await initRapier();
  const ph = createPhysics();
  const world = buildWorld();

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'low-power' });
  renderer.setPixelRatio(1);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.85;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const camera = new THREE.PerspectiveCamera(68, 1, 0.04, 400);
  const post = new Post(renderer);
  const resize = () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const rw = Math.max(1, Math.floor(w * P.renderScale));
    const rh = Math.max(1, Math.floor(h * P.renderScale));
    renderer.setSize(rw, rh, false);
    post.setSize(rw, rh);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  window.addEventListener('resize', resize);
  resize();

  const hands = new Hands();
  world.scene.add(hands.group);

  // Estado inicial: en la base, con las manos sobre la piedra.
  let s = createPlayerState();
  let leash = createLeash();
  const resetToStart = (z = 4) => {
    placeRock(ph, 0, z);
    s = createPlayerState();
    leash = createLeash();
    s.pos = { x: 0, y: heightAt(0, z - 1.2), z: z - 1.2 };
    s.phase = 'engaging';
    s.engageT = 0;
  };
  resetToStart();

  const input = new Input(canvas);
  let audio: ProtoAudio | null = null;
  let started = false;
  let paused = false;
  let fps = 30;

  const debug = new DebugPanel({
    state: () => s,
    leash: () => leash,
    teleport: (z) => resetToStart(z),
    setRenderScale: () => resize(),
    fps: () => fps,
  });

  const setPaused = (p: boolean) => {
    paused = p;
    screens.showPause(p, () => input.requestLock());
    audio?.setPaused(p);
  };
  input.onLockChange = (locked) => {
    if (!started) return;
    if (locked) setPaused(false);
    else if (!debug.visible) setPaused(true);
  };
  canvas.addEventListener('click', () => {
    if (started && !input.locked) input.requestLock();
  });

  // Primer clic: audio y puntero.
  screens.waitForStart().then(() => {
    audio = new ProtoAudio();
    void audio.resume();
    input.requestLock();
    screens.fadeIn(4);
    screens.showHint();
    started = true;
  });

  let resetHold = 0;
  let impactCooldown = 0;
  let prevVel = { x: 0, y: 0, z: 0 };
  let acc = 0;
  let renderAcc = 0;
  let last = performance.now();
  let time = 0;

  const update = (dt: number) => {
    // Reinicio oculto: Shift + Retroceso mantenido 5 s.
    resetHold = input.isDown('Backspace') && (input.isDown('ShiftLeft') || input.isDown('ShiftRight')) ? resetHold + dt : 0;
    if (resetHold > 5) {
      resetHold = 0;
      resetToStart();
    }

    const W = input.isDown('KeyW') || input.isDown('ArrowUp');
    const S = input.isDown('KeyS') || input.isDown('ArrowDown');
    const A = input.isDown('KeyA') || input.isDown('ArrowLeft');
    const D = input.isDown('KeyD') || input.isDown('ArrowRight');
    const locked = leashLocked(leash); // en pleno fundido a blanco: sin control
    const intent: Intent = locked
      ? { push: false, resettle: false, leave: false, fwd: 0, strafe: 0, run: false }
      : {
      push: W,
      resettle: input.wasPressed('Space'),
      leave: ['KeyS', 'KeyA', 'KeyD', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].some((c) => input.wasPressed(c)),
      fwd: (W ? 1 : 0) - (S ? 1 : 0),
      strafe: (D ? 1 : 0) - (A ? 1 : 0),
      run: input.isDown('ShiftLeft') || input.isDown('ShiftRight'),
    };

    if (!locked) applyMouseLook(s, input.mouseDX, input.mouseDY);
    updateDerived(s, ph);

    const events: SimEvent[] = [];
    const before = { ...s.pos };
    switch (s.phase) {
      case 'contact':
      case 'engaging':
        updateContact(s, ph, intent, dt, events);
        if (s.phase === 'contact' && s.pushing) {
          advanceSteps(s, Math.hypot(s.pos.x - before.x, s.pos.z - before.z), events);
        }
        break;
      case 'slipping':
        s.slipT += dt;
        if (s.slipT > 1.1) s.phase = 'walking';
        dodgeRock(s, ph, events);
        break;
      case 'walking':
        if (intent.push && canEngage(s, ph)) startEngage(s, ph, events);
        else if (intent.push && canCatch(s, ph)) catchRock(s, ph, events);
        else updateWalk(s, ph, intent, dt, events);
        if (s.phase === 'walking') dodgeRock(s, ph, events);
        break;
    }
    updateFatigue(s, dt);

    // La correa: si se pasa del límite, vuelve a la piedra en mitad del blanco.
    if (updateLeash(leash, s, ph, dt)) placeAtRock(s, ph);
    s.leash = leash.intensity;

    // Física a paso fijo
    acc = Math.min(acc + dt, PHYSICS_DT * 4);
    impactCooldown -= dt;
    while (acc >= PHYSICS_DT) {
      applyRockForces(s, ph);
      ph.world.step();
      acc -= PHYSICS_DT;
      const v = ph.rock.linvel();
      const dv = Math.hypot(v.x - prevVel.x, v.y - prevVel.y, v.z - prevVel.z);
      prevVel = { x: v.x, y: v.y, z: v.z };
      if (dv > 0.6 && impactCooldown <= 0 && s.phase !== 'contact') {
        impactCooldown = 0.12;
        const t = ph.rock.translation();
        audio?.impact(dv * 3, Math.hypot(t.x - s.pos.x, t.y - s.pos.y, t.z - s.pos.z));
      }
    }

    // Por si algo la saca del mundo.
    const rt = ph.rock.translation();
    if (rt.y < heightAt(rt.x, rt.z) - 3 || !Number.isFinite(rt.y)) placeRock(ph, 0, 4);

    for (const e of events) {
      if (!audio) break;
      if (e.type === 'resettle') audio.resettle(e.quality, e.early);
      else if (e.type === 'escape') audio.escape();
      else if (e.type === 'step') audio.step(e.surface, e.pushing);
      else if (e.type === 'release' || e.type === 'exhausted') audio.handsOff();
      else if (e.type === 'engage') audio.handsOn();
      else if (e.type === 'catch') audio.catchRock(e.strength);
      else if (e.type === 'knocked') audio.knocked();
    }

    const t = ph.rock.translation();
    audio?.update(
      {
        rockSpeed: s.rockSpeed,
        rockGrounded: t.y - heightAt(t.x, t.z) < 1.0,
        rockDistance: Math.hypot(t.x - s.pos.x, t.z - s.pos.z),
        imbalance: s.phase === 'contact' ? s.imbalance : 0,
        fatigue: s.fatigue,
        rhythmGood: Math.min(1, s.goodRhythmTime / 60),
        pushing: s.pushing,
        surface: s.surface,
        leash: leash.intensity,
      },
      dt,
    );
    audio?.setLeash(leash.intensity, leash.white);
    screens.updateHint(s.pushedDistance);
  };

  const frame = (now: number) => {
    requestAnimationFrame(frame);
    const real = Math.min(0.1, (now - last) / 1000);
    last = now;
    renderAcc += real;
    if (renderAcc < 1 / P.fpsCap - 0.004) return;
    const dt = Math.min(renderAcc, 0.1);
    renderAcc = 0;
    fps = fps * 0.9 + (1 / dt) * 0.1;

    // F2: panel de depuración (libera el puntero para poder usarlo).
    if (started && input.wasPressed('F2')) {
      debug.toggle();
      if (debug.visible) {
        setPaused(false);
        document.exitPointerLock();
      } else if (!input.locked) setPaused(true);
    }

    if (!paused) {
      time += dt;
      if (started) update(dt);
      else updateDerived(s, ph);
    }

    // Piedra visible
    const rt = ph.rock.translation();
    const rq = ph.rock.rotation();
    world.rock.position.set(rt.x, rt.y, rt.z);
    world.rock.quaternion.set(rq.x, rq.y, rq.z, rq.w);
    world.rock.updateMatrixWorld();

    if (!started) {
      // Antes del clic, que la piedra se asiente sin nadie.
      if (s.phase === 'engaging') updateContact(s, ph, { push: false, resettle: false, leave: false, fwd: 0, strafe: 0, run: false }, dt, []);
      ph.world.step();
    }

    placeCamera(camera, s, time, paused ? 0 : dt);
    hands.update(camera, s, world.rock, paused ? 0 : dt, time);
    world.follow(s.pos.x, s.pos.y, s.pos.z);
    post.desat = 0.9 * leash.intensity;
    post.vignette = 0.65 * leash.intensity;
    post.white = leash.white;
    post.render(world.scene, camera);
    debug.update();
    input.endFrame();
  };
  requestAnimationFrame(frame);

  // Solo en desarrollo: acceso al estado para las pruebas automáticas.
  if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__happy = { state: () => s, leash: () => leash, rock: () => ph.rock.translation() };
}

void main();
