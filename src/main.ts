// Happy · hito 2: la subida completa.

import * as THREE from 'three';
import './style.css';
import { Ascent } from './ascent.ts';
import { ProtoAudio } from './audio/proto.ts';
import { RockFeel } from './audio/rockFeel.ts';
import { P } from './config.ts';
import { DebugPanel } from './debug/panel.ts';
import { Input } from './input.ts';
import { Screens } from './intro.ts';
import { PHYSICS_DT, type Physics, createPhysics, initRapier, placeRock, rockContacts, updatePatch } from './physics.ts';
import { advanceSteps, heartPulse, placeCamera, updateFatigue } from './player/body.ts';
import { Hands } from './player/hands.ts';
import { ShadowBody } from './player/shadowBody.ts';
import { updateWear } from './player/wear.ts';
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
import { type Intent, type SimEvent, createPlayerState, smoothstep } from './player/state.ts';
import { updateWalk } from './player/walk.ts';
import { Post } from './render/post.ts';
import { rampTerrain } from './world/course.ts';
import { buildWorld } from './world/scene.ts';
import { heightAt, setTerrain, surfaceAt, terrain } from './world/terrain.ts';

const NO_INPUT: Intent = { push: false, leave: false, fwd: 0, strafe: 0, run: false };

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
  // El cuerpo no se ve, pero proyecta sombra.
  const shadowBody = new ShadowBody();
  world.scene.add(shadowBody.group);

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
    elbows: () => hands.elbows,
    lookNow: () => hands.lookNow(),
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
  let faint = 0;
  const rockFeel = new RockFeel();
  const rockLift = { h: 0, rise: 0 };
  const handWas: [boolean, boolean] = [false, false];
  const earPos = new THREE.Vector3();
  const earFwd = new THREE.Vector3();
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
          leave: ['KeyS', 'ArrowDown'].some((c) => input.wasPressed(c)),
          fwd: (W ? 1 : 0) - (S ? 1 : 0),
          strafe: (D ? 1 : 0) - (A ? 1 : 0),
          run: input.isDown('ShiftLeft') || input.isDown('ShiftRight'),
          handL: input.isDown('Mouse0'),
          handR: input.isDown('Mouse2'),
        };

    if (!leashLocked(leash) && ascent.phase !== 'end') applyMouseLook(s, input.mouseDX, input.mouseDY);
    updateDerived(s, ph);

    const events: SimEvent[] = [];
    const before = { ...s.pos };
    switch (s.phase) {
      case 'contact':
      case 'engaging':
        updateContact(s, ph, ascent.pushLocked ? { ...intent, push: false, handL: false, handR: false, leave: false } : intent, dt, events);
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
    updateWear(s, events, dt);

    // La correa: si se pasa del límite, vuelve a la piedra en mitad del blanco.
    if (updateLeash(leash, s, ph, dt)) placeAtRock(s, ph);
    s.leash = leash.intensity;

    // Física a paso fijo, con el pedazo de terreno alrededor de la piedra.
    updatePatch(ph);
    acc = Math.min(acc + dt, PHYSICS_DT * 4);
    while (acc >= PHYSICS_DT) {
      applyRockForces(s, ph);
      ph.world.step();
      acc -= PHYSICS_DT;
      // Golpes de la piedra, leídos de los contactos reales.
      const hit = rockFeel.step(rockContacts(ph), P.rockMass, PHYSICS_DT, ph.pebbleHandles);
      if (audio && (hit || rockFeel.newPebbles)) {
        const t = ph.rock.translation();
        const d = Math.hypot(t.x - s.pos.x, t.y - s.pos.y, t.z - s.pos.z);
        if (hit) audio.rockHit(hit.strength, hit.air, d, surfaceAt(t.x, t.z));
        if (rockFeel.newPebbles) audio.pebbleCrack(s.rockSpeed, d);
      }
    }
    rockFeel.frame();

    ascent.update(dt, s, ph, leash, world.sign);

    for (const e of events) {
      if (!audio) break;
      if (e.type === 'escape') audio.escape();
      else if (e.type === 'step') audio.step(e.surface, e.pushing, e.running);
      else if (e.type === 'exhausted') audio.exhausted();
      else if (e.type === 'catch') audio.catchRock(e.strength);
      else if (e.type === 'knocked') audio.knocked();
    }

    const t = ph.rock.translation();
    const rw = ph.rock.angvel();
    // Altura del centro sobre el suelo y cuánto sube: si al empujar sube, se
    // la está levantando sobre una arista (parada, más difícil de rodar).
    const rh = t.y - heightAt(t.x, t.z);
    if (dt > 0) rockLift.rise += ((rh - rockLift.h) / dt - rockLift.rise) * Math.min(1, dt / 0.15);
    rockLift.h = rh;
    audio?.update(
      {
        rockSpeed: s.rockSpeed,
        rockSpin: Math.hypot(rw.x, rw.y, rw.z),
        rockRadius: rockFeel.lever,
        rockSlip: rockFeel.slip,
        rockContact: rockFeel.contact,
        rockLoad: rockFeel.load,
        rockHeight: rh,
        rockRise: rockLift.rise,
        rockSurface: surfaceAt(t.x, t.z),
        rockGrounded: rockFeel.contact > 0,
        rockDistance: Math.hypot(t.x - s.pos.x, t.z - s.pos.z),
        strain: s.phase === 'contact' ? s.strain : 0,
        fatigue: s.fatigue,
        heartPhase: s.heartPhase,
        exhausted: s.exhausted,
        pushing: s.pushing,
        surface: s.surface,
        leash: leash.intensity,
      },
      dt,
    );
    audio?.setLeash(leash.intensity, leash.white);
    // Manos: cada vez que una palma se apoya o se despega de la piedra.
    for (let i = 0; i < 2; i++) {
      const planted = s.grips[i].planted;
      if (audio && planted !== handWas[i]) {
        if (planted) audio.handPlant(i, s.dirt[i], s.wound[i], s.rockSpeedAlong < -0.1 ? 1 : 0);
        else audio.handLift(i, s.dirt[i]);
      }
      handWas[i] = planted;
    }
    // Ambiente según la hora y lo alto que está.
    audio?.setWorld(ascent.timeOfDay(), terrain().progressAt(heightAt(s.pos.x, s.pos.z) - heightAt(T.start.x, T.start.z)));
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
    world.rock.updateMatrixWorld();

    placeCamera(camera, s, time, paused ? 0 : dt, hands.lean, hands.dip);
    if (audio) {
      // Oído en la cámara, la piedra donde está: sonido en el espacio.
      camera.getWorldPosition(earPos);
      camera.getWorldDirection(earFwd);
      const rp = ph.rock.translation();
      audio.setSpace(earPos, earFwd, rp);
    }
    if (!paused) hands.idle = input.active() ? 0 : hands.idle + dt;
    hands.update(camera, s, world.rock, paused ? 0 : dt, time);
    shadowBody.update(s, camera, world.rock, paused ? 0 : dt);
    world.update(camera, ascent.timeOfDay(), paused ? 0 : dt);
    renderer.toneMappingExposure = world.exposure;
    post.desat = 0.9 * leash.intensity;
    // Cansado, cada latido oscurece un poco los bordes.
    const beat = P.fatigueEnabled ? heartPulse(s.heartPhase) * smoothstep(0.5, 1, s.fatigue) * (s.exhausted ? 0.35 : 0.2) : 0;
    post.vignette = Math.max(0.65 * leash.intensity, beat);
    // Cansado, la vista se nubla como cuando baja la presión: en las
    // flojeras, más con el cansancio alto, y del todo agotado; late con el
    // corazón. Vuelve despacio.
    const faintWant = P.fatigueEnabled
      ? Math.min(0.75, smoothstep(0.7, 1, s.fatigue) * 0.3 + s.weak * 0.3 + (s.exhausted ? 0.3 : 0)) *
        (0.85 + 0.3 * heartPulse(s.heartPhase))
      : 0;
    const fdt = paused ? 0 : dt;
    faint += (faintWant - faint) * (1 - Math.exp(-fdt * (faintWant > faint ? 1.5 : 0.5)));
    post.faint = faint;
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
      elbows: () => hands.elbows,
      lookNow: () => hands.lookNow(),
      lookInfo: () => hands.lookInfo(),
    };
}

void main();
