// Happy · hito 2: la subida completa.

import * as THREE from 'three';
import './style.css';
import { Ascent } from './ascent.ts';
import { ProtoAudio } from './audio/proto.ts';
import { P } from './config.ts';
import { DebugPanel } from './debug/panel.ts';
import { Input } from './input.ts';
import { Screens } from './intro.ts';
import { PHYSICS_DT, type Physics, createPhysics, initRapier, placeRock, updatePatch } from './physics.ts';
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
import { type Intent, type PlayerState, type SimEvent, createPlayerState } from './player/state.ts';
import { updateWalk } from './player/walk.ts';
import { Post } from './render/post.ts';
import { rampTerrain } from './world/course.ts';
import { ROCK_AXES } from './world/rockShape.ts';
import { buildWorld } from './world/scene.ts';
import { heightAt, setTerrain, terrain } from './world/terrain.ts';

const NO_INPUT: Intent = { push: false, brace: false, leave: false, fwd: 0, strafe: 0, run: false };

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

  // Que el título se vea antes de generar la montaña (tarda un momento).
  await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 30)));
  const useRamp = new URLSearchParams(location.search).has('rampa');
  if (useRamp) setTerrain(rampTerrain());
  else setTerrain((await import('./world/mountain.ts')).mountainTerrain());
  const T = terrain();

  await initRapier();
  const ph: Physics = createPhysics();
  const world = buildWorld();

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'low-power' });
  renderer.setPixelRatio(1);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.85;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const camera = new THREE.PerspectiveCamera(68, 1, 0.04, 1200);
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
  let ascent = new Ascent();
  const placeAt = (x: number, z: number, freshAscent = false) => {
    placeRock(ph, x, z);
    for (let i = 0; i < 20; i++) ph.world.step(); // que se asiente
    s = createPlayerState();
    leash = createLeash();
    if (freshAscent) ascent = new Ascent();
    updateDerived(s, ph);
    placeAtRock(s, ph);
  };
  placeAt(T.start.x, T.start.z, true);

  const input = new Input(canvas);
  let audio: ProtoAudio | null = null;
  let started = false;
  let paused = false;
  let fps = 30;

  if (world.sign) {
    world.sign.onClick = () => audio?.relay();
    world.sign.onSpark = () => audio?.spark();
  }

  const teleport = (i: number) => {
    const l = T.landings[i];
    placeAt(l.x, l.z);
    // La hora acompaña: como si se hubiera llegado hasta ahí.
    ascent.maxHeight = Math.max(ascent.maxHeight, heightAt(l.x, l.z) - heightAt(T.start.x, T.start.z));
    ascent.lastLanding = i;
  };
  const toSummit = T.summit
    ? () => {
        const l = T.landings[T.landings.length - 1];
        const sm = T.summit!;
        const k = (sm.r - 7) / Math.hypot(l.x - sm.x, l.z - sm.z);
        placeAt(sm.x + (l.x - sm.x) * k, sm.z + (l.z - sm.z) * k);
        ascent.maxHeight = sm.y - heightAt(T.start.x, T.start.z);
      }
    : null;

  const debug = new DebugPanel({
    state: () => s,
    leash: () => leash,
    ascent: () => ascent,
    landings: () => T.landings.map((l) => l.name),
    teleport,
    toStart: () => placeAt(T.start.x, T.start.z, true),
    toSummit,
    terrainName: T.name,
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
    else if (!debug.visible && ascent.phase !== 'end') setPaused(true);
  };
  canvas.addEventListener('click', () => {
    if (started && !input.locked) input.requestLock();
  });

  screens.ready();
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
      placeAt(T.start.x, T.start.z, true);
    }

    const W = input.isDown('KeyW') || input.isDown('ArrowUp');
    const S = input.isDown('KeyS') || input.isDown('ArrowDown');
    const A = input.isDown('KeyA') || input.isDown('ArrowLeft');
    const D = input.isDown('KeyD') || input.isDown('ArrowRight');
    const locked = leashLocked(leash) || ascent.inputLocked;
    const intent: Intent = locked
      ? { ...NO_INPUT }
      : {
          push: W,
          brace: input.wasPressed('Space'),
          leave: ['KeyS', 'ArrowDown'].some((c) => input.wasPressed(c)),
          fwd: (W ? 1 : 0) - (S ? 1 : 0),
          strafe: (D ? 1 : 0) - (A ? 1 : 0),
          run: input.isDown('ShiftLeft') || input.isDown('ShiftRight'),
          gripL: input.isDown('Mouse0'),
          gripR: input.isDown('Mouse2'),
        };

    if (!leashLocked(leash) && ascent.phase !== 'end') applyMouseLook(s, input.mouseDX, input.mouseDY);
    updateDerived(s, ph);

    const events: SimEvent[] = [];
    const before = { ...s.pos };
    switch (s.phase) {
      case 'contact':
      case 'engaging':
        updateContact(s, ph, ascent.pushLocked ? { ...intent, push: false, brace: false, leave: false } : intent, dt, events);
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
        if (!ascent.pushLocked && intent.push && canEngage(s, ph)) startEngage(s, ph, events);
        else if (!ascent.pushLocked && intent.push && canCatch(s, ph)) catchRock(s, ph, events);
        else updateWalk(s, ph, intent, dt, events);
        if (s.phase === 'walking') dodgeRock(s, ph, events);
        break;
    }
    updateFatigue(s, dt);

    // La correa: si se pasa del límite, vuelve a la piedra en mitad del blanco.
    if (updateLeash(leash, s, ph, dt)) placeAtRock(s, ph);
    s.leash = leash.intensity;

    // Física a paso fijo, con el pedazo de terreno alrededor de la piedra.
    updatePatch(ph);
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

    ascent.update(dt, s, ph, leash, world.sign);

    for (const e of events) {
      if (!audio) break;
      if (e.type === 'brace') audio.brace();
      else if (e.type === 'edge') audio.edge();
      else if (e.type === 'saved') audio.saved();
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
        rockGrounded: t.y - heightAt(t.x, t.z) < 1.2,
        rockDistance: Math.hypot(t.x - s.pos.x, t.z - s.pos.z),
        lean: s.phase === 'contact' ? s.lean : 0,
        fatigue: s.fatigue,
        steady: Math.min(1, s.steadyTime / 60),
        pushing: s.pushing,
        surface: s.surface,
        leash: leash.intensity,
      },
      dt,
    );
    audio?.setLeash(leash.intensity, leash.white);
    audio?.setCloud(world.inCloud);
    audio?.setHum(world.sign?.hum ?? 0);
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
      else {
        updateDerived(s, ph);
        updateContact(s, ph, NO_INPUT, dt, []);
        applyRockForces(s, ph);
        ph.world.step();
      }
    }

    // Piedra visible
    const rt = ph.rock.translation();
    const rq = ph.rock.rotation();
    world.rock.position.set(rt.x, rt.y, rt.z);
    world.rock.quaternion.set(rq.x, rq.y, rq.z, rq.w);
    showLean(world.rock, s);
    world.rock.updateMatrixWorld();

    placeCamera(camera, s, time, paused ? 0 : dt);
    hands.update(camera, s, world.rock, paused ? 0 : dt, time);
    world.update(camera, ascent.timeOfDay(), paused ? 0 : dt);
    renderer.toneMappingExposure = world.exposure;
    post.desat = 0.9 * leash.intensity;
    post.vignette = 0.65 * leash.intensity;
    post.white = leash.white;
    post.black = ascent.black;
    post.render(world.scene, camera);
    debug.update();
    input.endFrame();
  };
  requestAnimationFrame(frame);

  // Solo en desarrollo: acceso al estado para las pruebas automáticas.
  if (import.meta.env.DEV)
    (window as unknown as Record<string, unknown>).__happy = {
      state: () => s,
      leash: () => leash,
      ascent: () => ascent,
      rock: () => ph.rock.translation(),
      teleport,
      toSummit,
    };
}

void main();

// La inclinación de la piedra se ve: la malla se ladea sobre su base,
// alrededor del eje del empuje. La física la sigue por el torque en push.ts.
const leanAxis = new THREE.Vector3();
const leanQ = new THREE.Quaternion();
const leanUp = new THREE.Vector3();
function showLean(rock: THREE.Object3D, s: PlayerState): void {
  const a = s.lean * P.leanVisualDeg * (Math.PI / 180);
  if (Math.abs(a) < 1e-4) return;
  // Eje: hacia adelante (en el sentido del empuje); positivo ladea a la derecha.
  leanAxis.set(-Math.sin(s.pushYaw), 0, -Math.cos(s.pushYaw));
  leanQ.setFromAxisAngle(leanAxis, a);
  // Pivote en la base: subir el centro lo que gira alrededor del suelo.
  const r = ROCK_AXES.y;
  leanUp.set(0, r, 0).applyQuaternion(leanQ);
  rock.position.x += leanUp.x;
  rock.position.y += leanUp.y - r;
  rock.position.z += leanUp.z;
  rock.quaternion.premultiply(leanQ);
}

