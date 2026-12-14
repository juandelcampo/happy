// Happy · hito 2: la subida completa.

import * as THREE from 'three';
import './style.css';
import './render/darkLights.ts';
import './render/haze.ts';
import { Ascent } from './ascent.ts';
import { ProtoAudio } from './audio/proto.ts';
import { RockFeel } from './audio/rockFeel.ts';
import { P } from './config.ts';
import { type DevChoice, showDevMenu } from './debug/devMenu.ts';
import {
  type Snapshot,
  addMoment,
  applyTweaks,
  devOptions,
  forgetSnapshot,
  listMoments,
  readSnapshot,
  removeMoment,
  restoreSnapshot,
  saveSnapshot,
  takeSnapshot,
} from './debug/devStart.ts';
import { FreeCam } from './debug/freeCam.ts';
import { Tour } from './debug/tour.ts';
import { DebugPanel } from './debug/panel.ts';
import { Profiler } from './debug/profiler.ts';
import { PERF_FLAGS } from './debug/perfFlags.ts';
import { MixerPanel } from './debug/mixerPanel.ts';
import * as mixer from './audio/mixer.ts';
import { Input } from './input.ts';
import { Arrival } from './arrival.ts';
import { Credits } from './credits.ts';
import { setFinaleStage } from './finale.ts';
import { SkyFire } from './meteor.ts';
import { Screens } from './intro.ts';
import { IntroMusic } from './introMusic.ts';
import { endPrefetch, prefetch } from './prefetch.ts';
import { ZoneMusic } from './zoneMusic.ts';
import { TitleScene } from './titleScene.ts';
import { HERE_LABEL, type Midway, clearCheckpoint, landingLabel, midwayLabel, readCheckpoint, readMidway, saveCheckpoint, saveMidway } from './progress.ts';
import { SHADOW_SIZES, onSettings, settings } from './settings.ts';
import { PHYSICS_DT, type Physics, createPhysics, initRapier, placeRock, rockContacts, stepPhysics, updatePatch } from './physics.ts';
import { advanceSteps, heartPulse, placeCamera, updateFatigue } from './player/body.ts';
import { Hands } from './player/hands.ts';
import { ShadowBody } from './player/shadowBody.ts';
import { BreathVapor } from './render/breathVapor.ts';
import { WeatherAudio } from './audio/weatherAudio.ts';
import { resetWeather, settleWeather, updateWeather, weather } from './world/weather.ts';
import { WeatherFx } from './world/weatherFx.ts';
import { Inscriptions } from './world/inscriptions.ts';
import { settleWear, turnsAtLanding, updateWear } from './player/wear.ts';
import { Rockfall } from './world/rockfall.ts';
import { RockfallView } from './world/rockfallView.ts';
import { TumbleFx } from './render/tumbleFx.ts';
import { Props } from './world/props.ts';
import { RocksView } from './world/rocksView.ts';
import { locate } from './world/propPlaces.ts';
import { buildCave } from './world/caveView.ts';
import { armLeash, canReturn, createLeash, leashLocked, returnToRock, updateLeash } from './player/leash.ts';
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
  updateDerived, updateSlipping,
} from './player/push.ts';
import { type Intent, type SimEvent, createPlayerState, smoothstep, tiredness } from './player/state.ts';
import { updateVoid } from './player/void.ts';
import { startTumble, updateWalk } from './player/walk.ts';
import { Post } from './render/post.ts';
import { rampTerrain } from './world/course.ts';
import { craterSite, setCrater } from './world/crater.ts';
import { Relics } from './world/relics.ts';
import { buildWorld, onRockModel, setOutcropCulling } from './world/scene.ts';
import { groundSlope, heightAt, setTerrain, surfaceAt, terrain } from './world/terrain.ts';

const NO_INPUT: Intent = { push: false, leave: false, fwd: 0, strafe: 0, run: false };

async function main(): Promise<void> {
  const dev = devOptions();
  const root = document.getElementById('app')!;
  const canvas = document.createElement('canvas');
  root.appendChild(canvas);
  const screens = new Screens(root);
  /** El título en pantalla: se dibuja su escena (la piedra en el espacio) en lugar del juego. */
  let titleShown = false;
  /** El final en el espacio: se dibuja su escena en lugar del juego. */
  let spaceShown = false;
  /** El mundo no se oye (en el espacio y de vuelta en el título). */
  let worldMuted = false;
  const credits = new Credits(root);
  // El tema de la subida: al salir de las nubes.
  const zoneMusic = new ZoneMusic();

  const touchOnly = matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches;
  if (touchOnly) {
    screens.showTouchWarning();
    return;
  }

  // La música del título (suena desde el clic de la pre-pantalla).
  let introMusic = dev.intro && !dev.menu ? new IntroMusic() : null;
  introMusic?.setVolume(settings.volume * settings.music);

  // Lo que se baja (modelos, texturas): para la línea de progreso y para
  // abrir el título recién cuando está todo.
  const assets = { loaded: 0, total: 0, lastChange: performance.now() };
  THREE.DefaultLoadingManager.onStart = THREE.DefaultLoadingManager.onProgress = (_u, loaded, total) => {
    assets.loaded = loaded;
    assets.total = total;
    assets.lastChange = performance.now();
  };
  const nextFrame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

  // Que la pre-pantalla se vea antes de generar la montaña (tarda un momento).
  screens.bootProgress(0.03);
  // (Lo pedido de antemano, prefetch.ts: sin pantalla de carga, en desarrollo, se suelta igual al rato.)
  setTimeout(endPrefetch, 90000);
  await nextFrame();
  // La montaña del juego (Juan, 2026-12-11): ?montana4limpia, en montana2.ts.
  // Las de antes: ?prueba, la del asset nevado (assetMountain.ts; la pública del
  // 2026-12-07 al 2026-12-11); ?legacy, la procedural (mountain.ts); y ?rampa,
  // la rampa de pruebas (course.ts).
  // (Todas estas, solo en desarrollo: sus archivos no se publican, tools/publish-filter.mjs.)
  const useRamp = import.meta.env.DEV && new URLSearchParams(location.search).has('rampa');
  const useLegacy = import.meta.env.DEV && new URLSearchParams(location.search).has('legacy');
  // ?grabado: arranca con el filtro de grabado (prueba).
  if (new URLSearchParams(location.search).has('grabado')) P.engrave = 1;
  const useAsset = !useRamp && !useLegacy;
  let pruebaLook: Partial<typeof P> | undefined;
  if (useRamp) setTerrain(rampTerrain());
  else if (useAsset) {
    const am = await import('./world/assetMountain.ts');
    pruebaLook = am.PRUEBA_LOOK;
    const q = new URLSearchParams(import.meta.env.DEV ? location.search : '');
    if (q.has('prueba')) setTerrain(await am.assetTerrain());
    else {
      // ?montana2, ?montana3 y ?montana4: otras, de prueba, con los mismos valores.
      const m = await import('./world/montana2.ts');
      if (q.has('montana2') || q.has('montana3') || q.has('montana4')) setTerrain(await (q.has('montana2') ? m.montana2Terrain() : q.has('montana3') ? m.montana3Terrain() : m.montana4Terrain()));
      else {
        // La del juego: primero sus alturas (sin nada más bajando: es lo que
        // falta para empezar); mientras se arma (~5 s de cálculo), baja lo
        // demás (prefetch.ts).
        const r = await fetch(`${import.meta.env.BASE_URL}prueba/montana4limpia.bin`);
        if (!r.ok) throw new Error(`montana4limpia.bin: ${r.status}`);
        const grid = new Uint16Array(await r.arrayBuffer());
        prefetch();
        await nextFrame();
        setTerrain(await m.montana4BareTerrain(grid));
      }
    }
  }
  else setTerrain((await import('./world/mountain.ts')).mountainTerrain());
  const T = terrain();
  screens.bootProgress(0.3);
  await nextFrame();

  await initRapier();
  const ph: Physics = createPhysics();
  // Desprendimientos en el desierto (rockfall.ts), con su dibujo.
  const rockfall = new Rockfall();
  const rockfallView = new RockfallView();
  const tumbleFx = new TumbleFx();
  // Las cosas del camino (propPlaces.ts).
  const props = new Props();
  props.addColliders(ph);
  const rocksView = new RocksView();
  const world = buildWorld();
  // La piedra que respira (si el terreno lo pide). Dos maneras: pareja, toda
  // la piedra cálida; o desde adentro (rockGlowInner): brilla en lo hundido y
  // las grietas, alumbra un poco alrededor, baja al acercarse y se apaga
  // cuando se la empieza a mover (vuelve a estar viva cuando cae del cielo).
  const rockGlow = T.rockGlow ?? 0;
  const rockInner = { value: T.rockGlowInner ? 1 : 0 };
  const rockGlowLight = rockGlow > 0 && T.rockGlowInner ? new THREE.PointLight(0xff8a3d, 0, 16, 2) : null;
  if (rockGlowLight) world.scene.add(rockGlowLight);
  let rockGlowLevel = 1;
  let rockGlowSpent = false;
  let peakK = 0; // la luz de la cima, suavizada
  // Las chispas de la caja del pico: cuándo la próxima, cuántas quedan en la
  // ráfaga y el fogonazo de la última. Y cuánto sol le da al panel.
  let sparkNext = 6, sparkLeft = 0, sparkFlash = 0, panelSun = 0, panelSunT = 0;
  let stoneGlow = 0; // su brillo cuando llama de lejos (audio/stoneBreath.ts), suavizado
  if (rockGlow > 0)
    onRockModel(({ material }) => {
      const prev = material.onBeforeCompile;
      material.onBeforeCompile = (sh, r) => {
        prev.call(material, sh, r);
        sh.uniforms.rockInner = rockInner;
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <common>', '#include <common>\nuniform float rockInner;')
          .replace(
            '#include <emissivemap_fragment>',
            `#include <emissivemap_fragment>
            // Desde adentro: solo en lo más oscuro de la textura (lo hundido, las
            // grietas). El meteorito es casi todo oscuro: con un umbral más alto
            // brillaba entero y se aplanaba. Sin contar el tinte (mojada se oscurece).
            const vec3 RL = vec3(0.2126, 0.7152, 0.0722);
            float rl = dot(diffuseColor.rgb, RL) / max(dot(diffuse, RL), 1e-3);
            float deep = 1.0 - smoothstep(0.0, 0.085, rl);
            totalEmissiveRadiance *= mix(1.0, 5.0 * deep * deep, rockInner);`,
          );
      };
      material.needsUpdate = true;
    });
  // Inscripciones de otros que subieron antes (con su traducción al mirarlas).
  const inscriptions = new Inscriptions(world.scene, useRamp || useAsset ? null : (await import('./world/mountain.ts')).routePolyline());
  // El camello va parado arriba de la piedra grabada más cercana.
  void inscriptions.tops().then((tops) => props.perch('camelToy', tops));
  inscriptions.group.name = 'inscripciones';
  world.scene.add(inscriptions.group);
  inscriptions.addColliders(ph);
  // Las frases talladas en las columnas (la montaña del juego).
  props.onCarved((r, obj) => inscriptions.carveOn(obj, r.place.carve!.phrase, r.place.carve!.from));
  // Las piedras de los que subieron antes, en la cima.
  world.scene.add(Object.assign(new Relics().group, { name: 'cima:piedras' }));
  // La piedra que cae del cielo (al empezar y en el final): fuego, humo,
  // polvo y el destello (la luz está siempre, apagada: agregarla después
  // recompilaría todos los materiales).
  const flashLight = new THREE.PointLight(0xffb070, 0, 0, 2);
  world.scene.add(flashLight);
  const skyFire = new SkyFire(flashLight);
  world.scene.add(skyFire.group);
  setFinaleStage({ rock: world.rock });
  screens.bootProgress(0.4);

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  // Planos de recorte por material (la boca de la cueva, caveView.ts).
  renderer.localClippingEnabled = true;
  renderer.setPixelRatio(1);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.85;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const camera = new THREE.PerspectiveCamera(68, 1, 0.04, T.viewFar ?? 1200);
  const post = new Post(renderer);
  // Medición del rendimiento (desarrollo: tools/perf-bench.mjs la prende).
  const profiler = new Profiler(renderer);
  if (import.meta.env.DEV) {
    post.profiler = profiler;
    profiler.wrapShadows();
  }
  let engraveFull = false;
  let sceneH = 1; // alto de la escena en px (el lienzo puede ser más grande)
  const resize = () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    // El título es solo una piedra (y el final, el espacio): a resolución completa.
    const k = titleShown || spaceShown ? Math.min(devicePixelRatio || 1, 2) : P.renderScale;
    const rw = Math.max(1, Math.floor(w * k));
    const rh = Math.max(1, Math.floor(h * k));
    // Con el grabado, la escena sigue a su escala pero el posprocesado va a
    // resolución completa: las líneas finas, si no, se ven borrosas.
    engraveFull = P.engrave > 0.001 && !titleShown && !spaceShown;
    const kc = engraveFull ? Math.min(devicePixelRatio || 1, 2) : k;
    renderer.setSize(Math.max(1, Math.floor(w * kc)), Math.max(1, Math.floor(h * kc)), false);
    post.setSize(rw, rh);
    sceneH = rh;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  window.addEventListener('resize', resize);
  resize();

  const hands = new Hands();
  world.scene.add(hands.group);
  world.scene.add(rockfallView.group, tumbleFx.group);
  world.scene.add(props.group, rocksView.group);
  const cave = buildCave();
  if (cave) world.scene.add(cave);
  // El cuerpo no se ve, pero proyecta sombra.
  const shadowBody = new ShadowBody();
  world.scene.add(shadowBody.group);
  const vapor = new BreathVapor();
  world.scene.add(vapor.group);
  const vaporTint = new THREE.Color();
  // El clima: lluvia, nieve, nubes y el suelo mojado. Los brazos y el cuerpo
  // de la sombra no se mojan (sus colores los maneja cada uno).
  // La piedra se moja aparte (abajo): le llueve encima, se moja antes que el suelo y tarda en secarse.
  const weatherFx = new WeatherFx(world.scene, [hands.group, shadowBody.group, world.rock]);
  let rockMat: THREE.MeshStandardMaterial | null = null;
  const rockDry = { color: new THREE.Color(), roughness: 1 };
  let rockWet = 0;
  const wetSky = { value: new THREE.Color(0) }; // el cielo que refleja, ya por lo mojada
  onRockModel(({ material }) => {
    rockMat = material;
    rockDry.color.copy(material.color);
    rockDry.roughness = material.roughness;
    // Mojada refleja el cielo (más de refilón y en lo que mira para arriba):
    // sin eso, con el sol tapado quedaba un hueco negro con las manos flotando.
    const prev = material.onBeforeCompile;
    material.onBeforeCompile = (sh, r) => {
      prev.call(material, sh, r);
      sh.uniforms.wetSky = wetSky;
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform vec3 wetSky;')
        .replace(
          '#include <lights_physical_fragment>',
          `{
            vec3 V = normalize(vViewPosition);
            float f = 0.05 + 0.6 * pow(1.0 - clamp(dot(normal, V), 0.0, 1.0), 3.0);
            float up = (vec4(reflect(-V, normal), 0.0) * viewMatrix).y;
            totalEmissiveRadiance += wetSky * f * smoothstep(-0.35, 0.6, up);
          }
          #include <lights_physical_fragment>`,
        );
    };
    material.needsUpdate = true;
  });

  weatherFx.armPoints = (out) => hands.armPoints(out);
  weatherFx.wetArms = (k) => hands.setWet(k);
  let weatherAudio: WeatherAudio | null = null;

  // Estado inicial: en la base, con las manos sobre la piedra.
  let s = createPlayerState();
  let leash = createLeash();
  let ascent = new Ascent();
  const placeAt = (x: number, z: number, freshAscent = false) => {
    placeRock(ph, x, z);
    for (let i = 0; i < 20; i++) ph.world.step(); // que se asiente
    s = createPlayerState();
    leash = createLeash();
    if (dev.noLeash) leash.enabled = false;
    if (freshAscent) {
      rockfall.reset(ph);
      ascent.finale?.dispose();
      ascent = new Ascent();
      credits.stop();
      zoneMusic.reset();
      world.sign?.reset();
      resetWeather();
    }
    updateDerived(s, ph);
    placeAtRock(s, ph, T.faceStart && x === T.start.x && z === T.start.z ? T.start.yaw : undefined);
    tumbleFx.clear();
    // El clima de ahí, ya en pleno (la tormenta de arena, desde el principio).
    if (freshAscent) settleWeather(s.pos.y, s.pos.x, s.pos.z);
  };
  placeAt(T.start.x, T.start.z, true);

  // La presentación: la piedra cae del cielo (arrival.ts), con el jugador
  // ya caminando a unos metros. Hasta que cae, la piedra está apagada (sin
  // física, sin chocar) y no se la puede empujar; la correa, tampoco.
  let arrival: Arrival | null = null;
  const beginArrival = () => {
    arrival?.dispose();
    skyFire.clear();
    // Dónde y cómo queda la piedra, con el cráter (como la deja la física).
    setCrater(1);
    placeAt(T.start.x, T.start.z, true);
    const r = ph.rock.translation(), q = ph.rock.rotation();
    const rest = new THREE.Vector3(r.x, r.y, r.z);
    const restQ = new THREE.Quaternion(q.x, q.y, q.z, q.w);
    // El suelo con cráter, listo para ponerlo en un cuadro; mientras, sin.
    const showCrater = world.ground.bakeNear(T.start.x, T.start.z, 20);
    setCrater(0);
    world.ground.rebuildNear(T.start.x, T.start.z, 20);
    placeAt(T.start.x, T.start.z, true);
    ph.rock.setEnabled(false);
    leash.enabled = false;
    // El jugador, a unos metros, de costado.
    const c = craterSite();
    const u = c ? new THREE.Vector3(c.ux, 0, c.uz) : new THREE.Vector3(0, 0, 1);
    // (De ese lado se llega a la piedra caminando, sin los bordes empinados
    // de la meseta: 75° del eje, a 34 m.)
    const th = Math.atan2(u.z, u.x) - (75 * Math.PI) / 180;
    // En la montaña, un lugar elegido: en la arena, sin piedras abajo (en el
    // de antes podía quedar parado sobre un bloque y arrancar rodando).
    const spawn = T.arrivalSpawn
      ? new THREE.Vector3(T.arrivalSpawn.x, 0, T.arrivalSpawn.z)
      : T.name === 'montaña'
      ? new THREE.Vector3(22.2, 0, 524.7)
      : rest.clone().add(new THREE.Vector3(Math.cos(th), 0, Math.sin(th)).multiplyScalar(T.name === 'prueba' || T.name === 'montana2' || T.name === 'montana3' || T.name === 'montana4' || T.name === 'montana4limpia' ? 12 : 34));
    s.phase = 'walking';
    s.pos = { x: spawn.x, y: heightAt(spawn.x, spawn.z), z: spawn.z };
    // Mirando entre la piedra y la montaña (de ahí va a venir).
    const toSite = new THREE.Vector3(rest.x - spawn.x, 0, rest.z - spawn.z).normalize();
    const look = toSite.add(u.clone().multiplyScalar(-0.6)).normalize();
    s.lookYaw = s.bodyYaw = s.pushYaw = T.arrivalYaw ?? Math.atan2(-look.x, -look.z);
    s.pitch = 0.12;
    arrival = new Arrival(root, skyFire, world.rock, rest, restQ, u, {
      onImpact: () => {
        // Cerca, sacude; si estaba justo ahí, lo tira a un costado.
        const d = Math.hypot(s.pos.x - rest.x, s.pos.z - rest.z);
        s.shake = Math.max(s.shake, THREE.MathUtils.clamp(1.4 - d / 45, 0.15, 1));
        if (d < 4.5) {
          const k = 4.5 / Math.max(d, 0.01);
          s.pos.x = rest.x + (s.pos.x - rest.x) * k + (d < 0.01 ? 4.5 : 0);
          s.pos.z = rest.z + (s.pos.z - rest.z) * k;
          s.pos.y = heightAt(s.pos.x, s.pos.z);
          audio?.knocked();
        }
      },
      onCrater: () => {
        setCrater(1);
        showCrater();
      },
      onRock: () => {
        rockGlowSpent = false;
        // La física con el suelo nuevo, y la piedra apoyada como se calculó.
        ph.rock.setEnabled(true);
        ph.rock.setTranslation(rest, true);
        ph.rock.setRotation(restQ, true);
        ph.rock.setLinvel({ x: 0, y: 0, z: 0 }, true);
        ph.rock.setAngvel({ x: 0, y: 0, z: 0 }, true);
        updatePatch(ph, true);
        if (!dev.noLeash) armLeash(leash, s, ph);
        screens.showHint();
      },
    });
  };

  const input = new Input(canvas);
  let audio: ProtoAudio | null = null;
  // La mano que resbala en la piedra mojada (el gesto lo hace hands.ts): su sonido.
  hands.onSlip = (side) => audio?.handSlip(side);
  let started = false;
  let paused = false;
  let fps = 30;

  if (world.sign) {
    world.sign.onClick = () => audio?.relay();
    world.sign.onSpark = () => audio?.spark();
  }

  // El clima no se guarda: sale de dónde se está. Al aparecer en otro lado
  // (retomar, saltar a un rellano), se pone de una el de ahí; si no, durante
  // unos segundos quedaba el del desierto (arena, calor, suelo seco).
  const settleHere = () => settleWeather(s.pos.y, s.pos.x, s.pos.z);
  const teleport = (i: number) => {
    const l = T.landings[i];
    placeAt(l.x, l.z);
    // La hora acompaña: la de haber llegado hasta ahí subiendo (también si se
    // salta hacia abajo: si no, quedaba la hora de más arriba).
    ascent.maxHeight = heightAt(l.x, l.z) - heightAt(T.start.x, T.start.z);
    ascent.drift = 0;
    ascent.lastLanding = i;
    // Las manos, como si hubiera subido hasta acá.
    s.turns = turnsAtLanding(i, T.landings.length);
    settleWear(s);
    settleHere();
  };
  const toSummit = T.summit
    ? () => {
        const l = T.landings[T.landings.length - 1];
        const sm = T.summit!;
        const g = T.signAt;
        // Con el cartel en el recinto: delante de él, pasando las piedras.
        if (g) placeAt(g.x + Math.sin(g.yaw) * 11, g.z + Math.cos(g.yaw) * 11);
        else {
          const k = (sm.r - 7) / Math.hypot(l.x - sm.x, l.z - sm.z);
          placeAt(sm.x + (l.x - sm.x) * k, sm.z + (l.z - sm.z) * k);
        }
        ascent.maxHeight = sm.y - heightAt(T.start.x, T.start.z);
        s.turns = P.turnsToRuin;
        settleWear(s);
        settleHere();
      }
    : null;

  // Desarrollo: la cinemática del final, sin subir (?creditos o __happy.credits()).
  const jumpToCredits = toSummit
    ? () => {
        toSummit();
        ascent.startCredits(ph, leash, s);
      }
    : null;

  // Desarrollo: arrancar donde hace falta probar.
  const restore = (snap: Snapshot) => {
    const back = restoreSnapshot(snap, ph, ascent);
    s = back.state;
    leash = back.leash;
    if (dev.noLeash) leash.enabled = false;
    updateDerived(s, ph);
    settleHere();
  };
  // Desarrollo: el recorrido sin la piedra (debug/tour.ts).
  const tour = new Tour();
  const startTour = () => {
    placeAt(T.start.x, T.start.z, true);
    if (!tour.begin()) return;
    // Sin piedra: apagada y lejos (que no choque ni suene), y sin correa.
    ph.rock.setEnabled(false);
    ph.rock.setTranslation({ x: T.bounds.xMax + 500, y: -500, z: T.bounds.zMax + 500 }, true);
    world.rock.visible = false;
    leash.enabled = false;
    // Donde estaba la piedra, mirando hacia donde sale la subida.
    s.phase = 'walking';
    s.lookYaw = s.bodyYaw = s.pushYaw = T.start.yaw;
  };
  const goTo = (c: DevChoice) => {
    if (c.kind === 'tour') startTour();
    else if (c.kind === 'start') {
      forgetSnapshot(T.name);
      placeAt(T.start.x, T.start.z, true);
    } else if (c.kind === 'landing' && T.landings.length) teleport(Math.min(c.i, T.landings.length - 1));
    else if (c.kind === 'summit') toSummit?.();
    else {
      const snap = c.kind === 'moment' ? listMoments(T.name).find((m) => m.name === c.name)?.snap : readSnapshot(T.name);
      if (snap) restore(snap);
    }
  };
  if (dev.landing !== null) goTo({ kind: 'landing', i: dev.landing });
  else if (dev.summit || dev.credits) goTo({ kind: 'summit' });
  else if (dev.resume) goTo({ kind: 'resume' });
  if (!dev.menu) applyTweaks(dev, s, ascent);
  if (import.meta.env.DEV) {
    const snap = () => {
      if (tour.on || (arrival && !arrival.rockReady)) return; // (sin la piedra en el suelo no hay qué retomar)
      saveSnapshot(T.name, takeSnapshot(s, leash, ascent, ph));
    };
    setInterval(snap, 2000);
    addEventListener('pagehide', snap);
  }

  // Desarrollo: velocidad del tiempo (F4) y cámara libre (F3).
  const SPEEDS = [1, 4, 0.25, 0];
  let timeScale = 1;
  const freeCam = new FreeCam();
  /** El ojo encandilado (0..1), y hacia dónde mira. */
  let glareEye = 0;
  const glareFwd = new THREE.Vector3();
  const badge = document.createElement('div');
  badge.style.cssText =
    'position:absolute;top:10px;left:12px;z-index:15;font:12px ui-monospace,Menlo,Consolas,monospace;color:#e8e2d4;' +
    'background:rgba(0,0,0,.5);padding:3px 8px;border-radius:3px;pointer-events:none;display:none';
  root.appendChild(badge);
  const updateBadge = () => {
    const parts: string[] = [];
    if (timeScale !== 1) parts.push(timeScale === 0 ? 'tiempo congelado' : `tiempo ×${String(timeScale).replace('.', ',')}`);
    if (freeCam.on) parts.push('cámara libre (F3)');
    if (tour.on) parts.push(tour.label());
    badge.textContent = parts.join(' · ');
    badge.style.display = parts.length ? '' : 'none';
  };
  // Desarrollo: dónde estoy (F8), en los términos de propPlaces.ts; F9 lo copia.
  const coords = document.createElement('div');
  coords.style.cssText =
    'position:absolute;bottom:12px;left:12px;z-index:15;font:13px ui-monospace,Menlo,Consolas,monospace;color:#e8e2d4;white-space:pre;' +
    'background:rgba(0,0,0,.55);padding:6px 10px;border-radius:3px;pointer-events:none;display:none';
  root.appendChild(coords);
  const n1 = (v: number) => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(1).replace('.', ',');
  const coordsText = (): string => {
    const p = camera.position;
    const g = heightAt(p.x, p.z);
    const L = locate(p.x, p.z);
    const lines: string[] = [];
    if (L) {
      lines.push(`rellano ${L.landing + 1}  adelante ${n1(L.a)}  pared ${n1(L.c)}   (a ${L.dLanding.toFixed(0)} m)`);
      lines.push(`ruta ${L.s.toFixed(0)} m  lado ${n1(L.off)}  (+ pared, − afuera)`);
    }
    const dir = camera.getWorldDirection(new THREE.Vector3());
    const look = Math.round((Math.atan2(-dir.x, -dir.z) * 180) / Math.PI);
    lines.push(`x ${p.x.toFixed(1)}  z ${p.z.toFixed(1)}  mira ${look}°  suelo ${g.toFixed(1)} m${freeCam.on ? `  (cámara a ${(p.y - g).toFixed(1)} m)` : ''}`);
    return lines.join('\n');
  };
  const setTimeScale = (v: number) => {
    timeScale = v;
    updateBadge();
  };
  const toggleFreeCam = () => {
    freeCam.toggle(camera);
    updateBadge();
  };

  // Desarrollo: suelta la piedra y sale rodando cuesta abajo.
  const tumbleNow = () => {
    const g = groundSlope(s.pos.x, s.pos.z, 0.6);
    s.phase = 'walking';
    startTumble(s, []);
    s.slide = { x: g.downX * 6, z: g.downZ * 6 };
  };
  const roundBuilt = P.terrainRound; // con qué pulido se armó el suelo
  const debug = new DebugPanel({
    preset: pruebaLook,
    state: () => s,
    leash: () => leash,
    ascent: () => ascent,
    landings: () => T.landings.map((l) => l.name),
    teleport,
    steps: T.steps?.length ?? 0,
    toStep: (i) => placeAt(T.steps![i].x, T.steps![i].z),
    toStart: () => goTo({ kind: 'start' }),
    toSummit,
    terrainName: T.name,
    setRenderScale: () => resize(),
    fps: () => fps,
    elbows: () => hands.elbows,
    lookNow: () => hands.lookNow(),
    tumbleNow,
    rockfallNow: () => rockfall.fireNearest(s.pos.x, s.pos.z),
    moments: {
      list: () => listMoments(T.name).map((m) => m.name),
      save: (name: string) => {
        const snap = takeSnapshot(s, leash, ascent, ph);
        if (snap) addMoment(T.name, name, snap);
        return !!snap;
      },
      load: (name: string) => goTo({ kind: 'moment', name }),
      remove: (name: string) => removeMoment(T.name, name),
    },
    timeScale: () => timeScale,
    setTimeScale,
    toggleFreeCam,
    rebuildGround: () => {
      world.ground.rebuildNear(s.pos.x, s.pos.z, 5000);
    },
  });
  // Los valores guardados de F2 se cargan recién ahora: si el pulido guardado
  // es otro, se rearma el suelo (es el único valor del que dependen sus
  // alturas; rearmarlo siempre costaba más de un segundo de carga).
  if (P.terrainRound !== roundBuilt) world.ground.rebuildNear(s.pos.x, s.pos.z, 5000);

  // El mixer (F2, junto al panel): niveles por canal y en qué sector suena cada uno.
  const mixerPanel = new MixerPanel(root);
  // El sector: el de el rellano más alto que quedó debajo del jugador.
  const landingY = T.landings.map((l) => heightAt(l.x, l.z));
  const sectorName = (): string => {
    if (titleShown) return 'título';
    if (ascent.finale) return 'final';
    let best = 0;
    for (let i = 0; i < landingY.length; i++) if (landingY[i] <= s.pos.y + 1.5 && landingY[i] >= landingY[best]) best = i;
    const name = T.landings[best]?.name ?? T.name;
    return name.includes(' · ') ? name.split(' · ').slice(1).join(' · ') : name;
  };
  let mixT = 0;

  // Opciones del jugador: se aplican ya y cada vez que cambian. Después del
  // panel de depuración, que carga sus parámetros guardados (resolución y fps
  // también se tocan desde ahí).
  const applyVolumes = (tau = 0.05) => {
    const heard = worldMuted ? 0 : 1;
    audio?.setVolume(settings.volume * settings.sfx * heard, tau);
    weatherAudio?.setVolume(settings.volume * settings.sfx * heard, tau);
    credits.setVolume(settings.volume * settings.music);
    zoneMusic.setVolume(settings.volume * settings.music);
    introMusic?.setVolume(settings.volume * settings.music);
  };
  let shadowSize = 0;
  onSettings((o) => {
    P.renderScale = o.renderScale;
    P.fpsCap = o.fpsCap;
    camera.fov = o.fov;
    resize();
    const n = SHADOW_SIZES[o.shadows];
    if (n !== shadowSize) {
      shadowSize = n;
      world.sun.shadow.mapSize.set(n, n);
      world.sun.shadow.map?.dispose();
      world.sun.shadow.map = null;
    }
    applyVolumes();
  });

  const setPaused = (p: boolean) => {
    paused = p;
    screens.showPause(p, () => input.requestLock(), started && ascent.phase === 'climb' && !arrival && canReturn(leash, s) ? () => returnToRock(leash) : null);
    audio?.setPaused(p);
    weatherAudio?.setPaused(p);
    credits.setPaused(p);
    zoneMusic.setPaused(p);
  };
  input.onLockChange = (locked) => {
    if (!started) return;
    if (locked) setPaused(false);
    else if (!debug.visible && ascent.phase !== 'end') setPaused(true);
  };
  const startAudio = () => {
    if (audio) return;
    audio = new ProtoAudio();
    void audio.resume();
    audio.setCicadaSpots(terrain().cicadas ?? []);
    weatherAudio = new WeatherAudio();
    void weatherAudio.resume();
    // La música de la noche sale del equipo del rellano.
    const radio = props.list().find((p) => p.key === 'radio');
    if (radio) audio.placeMusic(zoneMusic.nightElement, { x: radio.x, y: heightAt(radio.x, radio.z) + 0.3, z: radio.z });
    applyVolumes();
  };
  let pendingCredits = dev.credits;
  canvas.addEventListener('click', () => {
    if (!started) return;
    startAudio(); // sin presentación, el audio arranca con el primer clic
    if (pendingCredits) {
      pendingCredits = false;
      jumpToCredits?.();
    }
    if (!input.locked) input.requestLock();
  });

  // El título: la piedra girando en el espacio (titleScene.ts).
  const titleScene = new TitleScene(world.rock);

  // Puntos de control: los rellanos (progress.ts). Solo en el recorrido del
  // público: en desarrollo, saltar de tramo no pisa lo guardado.
  const saveProgress = dev.intro && !dev.menu;
  let savedLanding = -1;
  let checkpoint = saveProgress ? readCheckpoint(T.name) : null;
  const resumeCheckpoint = () => {
    if (!checkpoint || !T.landings[checkpoint.landing]) return;
    teleport(checkpoint.landing);
    ascent.maxHeight = Math.max(ascent.maxHeight, checkpoint.maxHeight);
    ascent.drift = checkpoint.drift;
    ascent.restoreDawn(checkpoint.dawn);
    s.dirt = [...checkpoint.dirt];
    s.wound = [...checkpoint.wound];
    s.scar = [...checkpoint.scar];
    if (checkpoint.turns !== undefined) s.turns = checkpoint.turns;
    settleWear(s);
    rockfall.restore(checkpoint.fallen, ph);
    savedLanding = checkpoint.landing;
  };
  // Y a mitad de tramo (progress.ts, Midway): si es más nueva que el rellano,
  // se sigue de ahí, con la piedra quieta.
  let midway: Midway | null = null;
  const resumeMidway = () => {
    if (!midway) return;
    restore(midway.snap);
    // Quieta: que no arranque rodando (en la foto podía venir moviéndose).
    ph.rock.setLinvel({ x: 0, y: 0, z: 0 }, true);
    ph.rock.setAngvel({ x: 0, y: 0, z: 0 }, true);
    settleWear(s);
    rockfall.restore(midway.fallen, ph);
    savedLanding = midway.snap.ascent.lastLanding;
  };
  /** Guarda dónde está todo (cada 5 s, al cerrar y al salir al título). */
  let keepNow: (() => void) | null = null;
  if (saveProgress) {
    const keep = () => {
      if (!started || titleShown || arrival || tour.on || ascent.phase !== 'climb') return;
      const snap = takeSnapshot(s, leash, ascent, ph);
      if (snap) saveMidway(T.name, snap, rockfall.save());
    };
    keepNow = keep;
    setInterval(keep, 5000);
    addEventListener('pagehide', keep);
  }
  let framesDrawn = 0;

  /** El título: elegir, y al juego (de cero o desde el rellano guardado). */
  const runTitle = async () => {
    checkpoint = saveProgress ? readCheckpoint(T.name) : null;
    midway = saveProgress ? readMidway(T.name, checkpoint?.at ?? 0) : null;
    titleShown = true;
    resize();
    screens.setContinue(
      T.saveAnywhere
        ? midway || checkpoint ? HERE_LABEL : null
        : midway
        ? midwayLabel(midway.snap.ascent.lastLanding + 1, T.landings.length)
        : checkpoint && T.landings[checkpoint.landing]
          ? landingLabel(T.landings[checkpoint.landing].name, checkpoint.landing)
          : null,
    );
    screens.ready();
    // "Empezar" es el clic que prende el audio y toma el puntero; después,
    // negro, y vuelve la imagen desde los ojos.
    const choice = await screens.waitForStart();
    startAudio();
    input.requestLock();
    introMusic?.fadeOut(7);
    await screens.leaveTitle();
    // De cero, antes de la imagen: la cita de Heráclito sobre el negro.
    if (choice === 'new') await screens.showQuote();
    worldMuted = false;
    applyVolumes();
    // En el negro: al rellano guardado, o de cero.
    if (choice === 'continue') {
      if (midway) resumeMidway();
      else resumeCheckpoint();
    }
    else if (checkpoint || midway) clearCheckpoint(T.name);
    titleShown = false;
    resize();
    if (choice === 'new') {
      // De cero: se camina de noche y al rato la piedra cae del cielo; la
      // pista de controles aparece cuando está en el suelo.
      beginArrival();
      started = true;
      screens.fadeIn(3);
      return;
    }
    screens.fadeIn(4);
    screens.skipHint();
    started = true;
  };

  /** Terminó el final (negro): de vuelta al título, todo de cero. */
  const backToTitle = () => {
    started = false;
    credits.stop();
    if (document.pointerLockElement) document.exitPointerLock();
    screens.backToTitle();
    arrival?.dispose();
    arrival = null;
    placeAt(T.start.x, T.start.z, true);
    savedLanding = -1;
    spaceShown = false;
    worldMuted = true;
    applyVolumes();
    // El título vuelve con su música (también si se llegó sin pasar por él).
    if (!introMusic) {
      introMusic = new IntroMusic();
      introMusic.setVolume(settings.volume * settings.music);
      introMusic.start();
    } else introMusic.restart();
    void runTitle();
  };

  /** Desde la pausa: a negro y al título. "Continuar" retoma donde se estaba. */
  let quitting = false;
  screens.onQuit = async () => {
    if (!started || quitting) return;
    quitting = true;
    keepNow?.();
    started = false; // que un clic no retome el juego mientras se va a negro
    screens.showPause(false);
    await screens.fadeOut(1.2);
    // Primero se reinicia todo (y el mundo se calla); recién ahí se despausa.
    backToTitle();
    setPaused(false);
    quitting = false;
  };

  if (dev.menu) {
    // Desarrollo: elegir dónde arrancar; el clic de elegir prende audio y mouse.
    screens.skip();
    void showDevMenu(root, {
      canResume: !!readSnapshot(T.name),
      landings: T.landings.map((l) => l.name),
      summit: !!toSummit,
      moments: listMoments(T.name),
      onRemoveMoment: (name) => removeMoment(T.name, name),
    }).then(({ choice, tweaks }) => {
      // Lo que vino por URL (hora, sincansancio, sincorrea) gana.
      dev.hour ??= tweaks.hour;
      dev.fatigue = tweaks.fatigue;
      dev.hands = tweaks.hands;
      dev.noFatigue ||= tweaks.noFatigue;
      dev.noLeash ||= tweaks.noLeash;
      goTo(choice);
      if (dev.noLeash) leash.enabled = false;
      applyTweaks(dev, s, ascent);
      // El recorrido es para ver pasar la hora: sin la forzada del selector.
      if (tour.on) ascent.forcedTime = -1;
      startAudio();
      input.requestLock();
      started = true;
    });
  } else if (dev.intro) {
    void (async () => {
      // Detrás del negro: que baje todo y se dibujen unos cuadros del juego
      // (compila los materiales y arma el suelo cercano para cuando se empiece).
      const t0 = performance.now();
      while (performance.now() - t0 < 60000) {
        const k = assets.total ? assets.loaded / assets.total : 0;
        screens.bootProgress(0.4 + 0.45 * k);
        if (assets.loaded === assets.total && performance.now() - assets.lastChange > 120) break;
        await nextFrame();
      }
      endPrefetch();
      // Recién ahora la música del título: antes le sacaba conexión a lo demás.
      introMusic?.preload();
      // 20 cuadros, o 8 s en una máquina lenta (no quedarse en la barra).
      const f0 = framesDrawn, w0 = performance.now();
      while (framesDrawn - f0 < 20 && performance.now() - w0 < 8000) {
        screens.bootProgress(0.85 + 0.15 * Math.max((framesDrawn - f0) / 20, (performance.now() - w0) / 8000));
        await nextFrame();
      }
      // Que la canción ya pueda sonar al hacer clic (si no, tardaba en arrancar).
      await introMusic?.whenReady();
      // Un cuadro de la escena del título (compila sus materiales).
      titleScene.render(renderer, 0);
      await screens.bootReady(() => introMusic?.start());
      await runTitle();
    })();
  } else if (dev.arrival) {
    // Desarrollo: la presentación sin título (un clic prende audio y mouse).
    screens.skip();
    beginArrival();
    started = true;
    canvas.addEventListener('click', () => {
      startAudio();
      if (!input.locked) input.requestLock();
    }, { once: true });
  } else {
    // Desarrollo: directo al juego; un clic toma el mouse y prende el audio.
    screens.skip();
    started = true;
  }


  let resetHold = 0;
  let faint = 0;
  let spots = 0;
  let lens = 0;
  const rockFeel = new RockFeel();
  const rockLift = { h: 0, rise: 0 };
  /** 0..1: cuánta nieve pisa. */
  const snowHere = () => terrain().snowAt?.(s.pos.x, s.pos.z, groundSlope(s.pos.x, s.pos.z, 0.6).deg) ?? 0;
  const handWas: [boolean, boolean] = [false, false];
  const earPos = new THREE.Vector3();
  const earFwd = new THREE.Vector3();
  let acc = 0;
  let renderAcc = 0;
  let last = performance.now();
  let time = 0;

  /** `first`: el primer paso del cuadro (con ×4 hay varios); solo ese lee
   *  el mouse y las teclas de un toque. */
  let fakeClick = -1; // pruebas automáticas: un clic de mano sin mouse tomado
  const update = (dt: number, first = true) => {
    // Reinicio: Shift + Retroceso mantenido 5 s. Solo en desarrollo (borra lo guardado sin preguntar).
    resetHold = import.meta.env.DEV && input.isDown('Backspace') && (input.isDown('ShiftLeft') || input.isDown('ShiftRight')) ? resetHold + dt : 0;
    if (resetHold > 5) {
      resetHold = 0;
      placeAt(T.start.x, T.start.z, true);
      if (saveProgress) clearCheckpoint(T.name);
      savedLanding = -1;
    }

    const W = input.isDown('KeyW') || input.isDown('ArrowUp');
    const S = input.isDown('KeyS') || input.isDown('ArrowDown');
    const A = input.isDown('KeyA') || input.isDown('ArrowLeft');
    const D = input.isDown('KeyD') || input.isDown('ArrowRight');
    const locked = leashLocked(leash) || ascent.inputLocked || freeCam.on;
    const intent: Intent = locked
      ? { ...NO_INPUT }
      : {
          push: W,
          leave: first && ['KeyS', 'ArrowDown'].some((c) => input.wasPressed(c)),
          fwd: (W ? 1 : 0) - (S ? 1 : 0),
          strafe: (D ? 1 : 0) - (A ? 1 : 0),
          run: input.isDown('ShiftLeft') || input.isDown('ShiftRight'),
          handL: input.isDown('Mouse0') || fakeClick === 0,
          handR: input.isDown('Mouse2') || fakeClick === 1,
          body: input.isDown('Space') || (first && input.wasPressed('Space')),
        };
    if (first) fakeClick = -1;
    // Antes de que caiga la piedra no hay nada que empujar.
    if (arrival && !arrival.rockReady) intent.push = intent.handL = intent.handR = intent.leave = intent.body = false;

    if (first && !freeCam.on && !leashLocked(leash) && ascent.phase !== 'end') {
      const k = settings.sensitivity;
      applyMouseLook(s, input.mouseDX * k, input.mouseDY * k * (settings.invertY ? -1 : 1));
    }
    updateDerived(s, ph);

    const events: SimEvent[] = [];
    const before = { ...s.pos };
    if (tour.on && first) {
      // Recorrido: más rápido o más lento, y saltar de rellano en rellano.
      if (input.wasPressed('Equal') || input.wasPressed('NumpadAdd')) tour.faster(1);
      if (input.wasPressed('Minus') || input.wasPressed('NumpadSubtract')) tour.faster(-1);
      const jump = input.wasPressed('PageUp') ? 1 : input.wasPressed('PageDown') ? -1 : 0;
      if (jump) {
        const i = tour.target(jump);
        const l = T.landings[i];
        s.pos = { x: l.x, y: heightAt(l.x, l.z), z: l.z };
        s.lookYaw = s.bodyYaw = s.pushYaw = l.yaw;
        s.pitch = 0;
        tour.landing = i;
      }
    }
    if (tour.on) tour.update(s.pos.x, s.pos.z);
    switch (s.phase) {
      case 'contact':
      case 'engaging':
        updateContact(s, ph, ascent.pushLocked ? { ...intent, push: false, handL: false, handR: false, leave: false, body: undefined } : intent, dt, events);
        if (s.phase === 'contact' && (s.pushing || s.brake > 0.2)) {
          advanceSteps(s, Math.hypot(s.pos.x - before.x, s.pos.z - before.z), events);
        }
        break;
      case 'slipping':
        updateSlipping(s, ph, dt, events);
        break;
      case 'walking':
        if (leash.lost) updateVoid(leash, s, ph, intent, dt, events); // en lo negro no hay montaña
        else if (!ascent.pushLocked && intent.push && canEngage(s, ph)) startEngage(s, ph, events);
        else if (!ascent.pushLocked && intent.push && canCatch(s, ph)) catchRock(s, ph, events);
        else updateWalk(s, ph, intent, dt, events);
        if (s.phase === 'walking' && !leash.lost) dodgeRock(s, ph, events);
        break;
    }
    updateFatigue(s, dt);
    const av = ph.rock.angvel();
    updateWear(s, events, dt, Math.hypot(av.x, av.y, av.z));
    // En la cinemática, el clima es el de donde va cayendo la piedra.
    const cine = ascent.finale;
    // En el final el cielo se abre (deja de nevar) para ver pasar la piedra.
    const clearSky = T.clouds ? T.clouds.top + 25 : Infinity;
    updateWeather(cine ? Math.min(cine.pos.y, clearSky) : s.pos.y, dt, cine ? cine.pos.x : s.pos.x, cine ? cine.pos.z : s.pos.z);

    // Lejos de la piedra el mundo se apaga (y, si lo pidió en la pausa, vuelve a ella en el negro).
    if (updateLeash(leash, s, ph, dt)) placeAtRock(s, ph);

    // Física a paso fijo, con el pedazo de terreno alrededor de la piedra.
    // En la cinemática la piedra la mueve finale.ts: sin física.
    if (!cine) updatePatch(ph);
    acc = Math.min(acc + dt, PHYSICS_DT * 4);
    while (!cine && acc >= PHYSICS_DT) {
      applyRockForces(s, ph);
      stepPhysics(ph);
      acc -= PHYSICS_DT;
      // Golpes de la piedra, leídos de los contactos reales.
      const hit = rockFeel.step(rockContacts(ph), P.rockMass, PHYSICS_DT, ph.pebbleHandles);
      if (audio && hit) {
        const t = ph.rock.translation();
        const d = Math.hypot(t.x - s.pos.x, t.y - s.pos.y, t.z - s.pos.z);
        audio.rockHit(hit.strength, hit.air, d, surfaceAt(t.x, t.z));
      }
    }
    rockFeel.frame();

    // Desprendimientos: avisan, caen lejos del cuerpo y de la piedra, y lo
    // que queda en el camino se queda.
    if (!cine) {
      const rp = ph.rock.translation();
      rockfall.update(dt, ph, s.pos, rp, ascent.lastLanding);
      if (audio)
        for (const f of rockfall.sounds) {
          const d = Math.hypot(f.x - s.pos.x, f.y - s.pos.y - 1.5, f.z - s.pos.z);
          if (f.type === 'hit') audio.rockfall('hit', f, d, f.strength, f.size);
          else audio.rockfall(f.type, f, d, f.type === 'trickle' ? f.n : 1);
        }
    }

    if (tour.on) {
      // Sin piedra, la hora la marca la altura del jugador.
      ascent.maxHeight = s.pos.y - heightAt(T.start.x, T.start.z);
      ascent.skipDawn();
      ascent.lastLanding = tour.landing;
      // Recorriendo para mirar: no se cansa (corre lo que quiera).
      s.fatigue = s.spent = s.weak = 0;
      s.exhausted = false;
    } else ascent.update(dt, s, ph, leash, world.sign);
    // Punto de control: la piedra llegó a otro rellano.
    if (saveProgress && !T.saveAnywhere && !tour.on && ascent.phase === 'climb' && ascent.lastLanding >= 0 && ascent.lastLanding !== savedLanding) {
      savedLanding = ascent.lastLanding;
      saveCheckpoint({
        terrain: T.name,
        landing: ascent.lastLanding,
        maxHeight: ascent.maxHeight,
        drift: ascent.drift,
        dawn: ascent.saveDawn(),
        dirt: [...s.dirt],
        wound: [...s.wound],
        scar: [...s.scar],
        turns: s.turns,
        fallen: rockfall.save(),
      });
      screens.flashSaved();
    }
    // Llegó arriba y la piedra cae hasta el comienzo: se vuelve a empezar.
    if (saveProgress && ascent.finale && savedLanding !== -2) {
      clearCheckpoint(T.name);
      savedLanding = -2;
    }
    // El tema de los créditos se baja llegando arriba (no al arrancar).
    if (terrain().progressAt(ascent.maxHeight) > 0.8) credits.preload();
    // El corte al espacio: arranca el tema con los créditos, y el mundo se calla.
    if (ascent.finale) {
      credits.start();
      if (!worldMuted) {
        // Se apaga con el fundido a negro de la cima.
        worldMuted = true;
        applyVolumes(0.5);
      }
    }
    // En la cinemática no se oye el cuerpo del jugador.
    if (audio) audio.quietBody = !!ascent.finale;
    // Los golpes de la caída, oídos desde la cámara.
    const fin = ascent.finale;
    if (fin && audio)
      for (const h of fin.takeHits()) audio.rockHit(h.strength, h.air, fin.pos.distanceTo(camera.position), h.surface);

    for (const e of events) {
      if (e.type === 'hit') tumbleFx.hit(e, s);
      // En bajada, reteniéndola (o con el envión de cuando se fue): los talones se clavan y patinan.
      const heel = e.type === 'step' ? Math.max(s.phase === 'contact' && !s.pushing ? s.brake : 0, s.phase === 'slipping' ? 1 : 0) : 0;
      if (heel > 0.3) tumbleFx.skid(s, heel);
      if (!audio) continue;
      if (e.type === 'escape') audio.escape(e.cause === 'downhill', surfaceAt(s.pos.x, s.pos.z), s.dirt);
      else if (heel > 0.3 && e.type === 'step') audio.skid(heel, e.surface);
      else if (e.type === 'step') audio.step(e.surface, e.pushing, e.running);
      else if (e.type === 'exhausted') audio.exhausted();
      else if (e.type === 'seat') audio.seat(surfaceAt(ph.rock.translation().x, ph.rock.translation().z));
      else if (e.type === 'catch') audio.catchRock(e.strength);
      else if (e.type === 'heaveLoad') audio.heaveLoad();
      else if (e.type === 'heave') audio.heave(e.strength);
      else if (e.type === 'sway') audio.heave(0.15 + 0.35 * e.strength);
      else if (e.type === 'knocked') audio.knocked();
      else if (e.type === 'hit') {
        // Cayendo: golpes contra el suelo y las rocas.
        audio.fallHit(e.strength, e.rock ? 'rock' : surfaceAt(s.pos.x, s.pos.z), snowHere(), weather().wet);
      } else if (e.type === 'fall') audio.fallOff();
      else if (e.type === 'trip') audio.trip();
      else if (e.type === 'getUp') audio.getUp(e.surface);
      else if (e.type === 'handScrape') audio.handScrape(e.side, surfaceAt(s.pos.x, s.pos.z));
      else if (e.type === 'climbGrip') audio.handPlant(e.side, s.dirt[e.side], s.wound[e.side], 0);
      else if (e.type === 'footSlip') audio.footSlip(e.surface, e.walking);
      else if (e.type === 'handSlip') audio.handSlip(e.side);
      else if (e.type === 'collapse') {
        audio.knocked();
        audio.exhausted();
      }
    }

    {
      // Cayendo o resbalando: el roce contra el suelo y el aire en los oídos.
      const sv = Math.hypot(s.slide.x, s.slide.z);
      const down = s.phase === 'walking' && !fin;
      audio?.fallRun(down ? sv : 0, down && s.tumble > 0 ? Math.hypot(sv, s.hopV) : 0, s.tumble > 0, s.hop > 0.02, surfaceAt(s.pos.x, s.pos.z), sv > 0.3 ? snowHere() : 0, dt);
    }
    if (s.heaveLoad > 0) audio?.holdBreath();
    audio?.rockSide(s.side, s.rockSpeed, s.fatigue, s.phase === 'contact', s.heaveLoad > 0 || s.exhausted, surfaceAt(ph.rock.translation().x, ph.rock.translation().z), dt);

    const t = ph.rock.translation();
    const rw = ph.rock.angvel();
    // Altura del centro sobre el suelo y cuánto sube: si al empujar sube, se
    // la está levantando sobre una arista (parada, más difícil de rodar).
    const rh = t.y - heightAt(t.x, t.z);
    if (dt > 0) rockLift.rise += ((rh - rockLift.h) / dt - rockLift.rise) * Math.min(1, dt / 0.15);
    rockLift.h = rh;
    // En la cinemática: rodando o en el aire, según el plan.
    const finSpeed = fin ? fin.vel.length() : 0;
    const finGround = fin && fin.grounded ? 1 : 0;
    audio?.update(
      {
        rockSpeed: fin ? finSpeed : s.rockSpeed,
        rockSpin: fin ? finSpeed / 0.8 : Math.hypot(rw.x, rw.y, rw.z),
        rockRadius: fin ? 0.8 : rockFeel.lever,
        rockSlip: fin ? 0 : rockFeel.slip,
        rockContact: fin ? finGround : rockFeel.contact,
        rockLoad: fin ? finGround : rockFeel.load,
        rockHeight: rh,
        rockRise: rockLift.rise,
        rockSurface: surfaceAt(t.x, t.z),
        rockWet: weather().wet,
        rockSnow: terrain().snowAt?.(t.x, t.z, 0) ?? 0,
        rockGrounded: fin ? finGround > 0 : rockFeel.contact > 0,
        rockDistance: fin ? fin.pos.distanceTo(camera.position) : Math.hypot(t.x - s.pos.x, t.z - s.pos.z),
        // Escalando, tirar es hacer fuerza como empujando.
        strain: s.phase === 'contact' || s.climbT > 0.5 ? s.strain : 0,
        fatigue: s.fatigue,
        heartPhase: s.heartPhase,
        heartAbove: s.heartRate - P.heartRest,
        exhausted: s.exhausted,
        pushing: s.pushing || s.climbPull,
        surface: s.surface,
      },
      dt,
    );
    audio?.setLeash(leash.intensity, leash.black);
    {
      // Hacia dónde mira respecto de ella: de frente se la oye clara.
      const dx = t.x - s.pos.x, dz = t.z - s.pos.z;
      audio?.stoneCall(leash.intensity, (-Math.sin(s.lookYaw) * dx - Math.cos(s.lookYaw) * dz) / Math.max(0.1, Math.hypot(dx, dz)), leash.lit, Math.hypot(dx, dz));
    }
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
    const earY = fin ? fin.pos.y - 0.8 : heightAt(s.pos.x, s.pos.z);
    audio?.setWorld(ascent.timeOfDay(), terrain().progressAt(earY - heightAt(T.start.x, T.start.z)), weather().rain);
    audio?.setCloud(world.inCloud);
    audio?.setListener(s.pos.x, s.pos.z, s.lookYaw, weather().windX, weather().windZ, weather().wind);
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
    profiler.beginFrame();
    if (import.meta.env.DEV) {
      setOutcropCulling(PERF_FLAGS.outcropCulling);
      world.ground.setLast(PERF_FLAGS.groundLast);
    }

    // F2: panel de depuración (libera el puntero para poder usarlo). Solo en
    // desarrollo, como las demás teclas de abajo (Juan, 2026-12-10).
    if (import.meta.env.DEV && started && input.wasPressed('F2')) {
      debug.toggle();
      mixerPanel.setVisible(debug.visible);
      if (debug.visible) {
        setPaused(false);
        document.exitPointerLock();
      } else if (!input.locked) setPaused(true);
    }

    // Solo en desarrollo por tecla (el público no tiene que encontrarlas).
    if (import.meta.env.DEV && started && input.wasPressed('F3')) toggleFreeCam();
    if (tour.on) updateBadge();
    if (import.meta.env.DEV && started && input.wasPressed('F8')) coords.style.display = coords.style.display === 'none' ? '' : 'none';
    if (import.meta.env.DEV && started && coords.style.display !== 'none') {
      coords.textContent = coordsText();
      if (input.wasPressed('F9')) {
        void navigator.clipboard?.writeText(coordsText().replace(/\s+\(\+ pared.*\)/, ''));
        coords.style.outline = '1px solid #e8e2d4';
        setTimeout(() => (coords.style.outline = ''), 400);
      }
    }
    if (import.meta.env.DEV && started && input.wasPressed('F4')) setTimeScale(SPEEDS[(SPEEDS.indexOf(timeScale) + 1) % SPEEDS.length]);

    // Tiempo del juego (con la velocidad de desarrollo); en pasos de hasta 0,1 s.
    const sdt = dt * timeScale;
    if (!paused) {
      time += sdt;
      if (started) {
        profiler.cpu('update', true);
        const n = Math.ceil(sdt / 0.1 - 1e-9);
        for (let i = 0; i < n; i++) update(sdt / n, i === 0);
        profiler.cpu('update', false);
      } else {
        updateDerived(s, ph);
        updateContact(s, ph, NO_INPUT, dt, []);
        applyRockForces(s, ph);
        ph.world.step();
        // En la presentación ya se oye el lugar.
        if (arrival) audio?.setWorld(ascent.timeOfDay(), 0, weather().rain);
      }
    }

    // Piedra visible
    const rt = ph.rock.translation();
    const rq = ph.rock.rotation();
    world.rock.position.set(rt.x, rt.y, rt.z);
    world.rock.quaternion.set(rq.x, rq.y, rq.z, rq.w);
    world.rock.updateMatrixWorld();

    profiler.cpu('scene', true);
    // El pecho sigue a las respiraciones que se oyen.
    s.breathLift = audio ? audio.breathLift() : -1;
    profiler.cpu('s:camera', true);
    placeCamera(camera, s, time, paused ? 0 : sdt, hands.lean + hands.jolt, hands.dip, hands.climbLean, hands.rise);
    if (!(ascent.finale && ascent.finale.t > 1)) hands.keepHeadOut(camera, world.rock);
    tumbleFx.update(s, paused ? 0 : sdt, camera, sceneH, world.scene.fog!.color);
    profiler.cpu('s:camera', false);
    {
      // El vaho, en el frío: del color del aire del lugar, un poco más claro.
      const w = weather();
      const fog = world.scene.fog as THREE.Fog | null;
      if (fog) {
        // Gris claro con la luz del lugar (el vaho es blanco): del aire, el brillo; del color, un poco.
        const lum = 0.2126 * fog.color.r + 0.7152 * fog.color.g + 0.0722 * fog.color.b;
        vaporTint.setScalar(Math.min(1, lum * 1.25)).lerp(fog.color, 0.25);
      }
      camera.updateMatrixWorld();
      vapor.update(camera, paused ? 0 : sdt, smoothstep(0.05, 0.35, w.snow) * (s.tumble > 0 ? 0 : 1), audio ? audio.exhale() : -1, Math.max(s.fatigue, s.pushing ? s.effort : 0), w.windX * w.wind * 6, w.windZ * w.wind * 6, vaporTint);
    }
    if (audio) {
      // Oído en la cámara, la piedra donde está: sonido en el espacio.
      camera.getWorldPosition(earPos);
      camera.getWorldDirection(earFwd);
      const rp = ph.rock.translation();
      audio.setSpace(earPos, earFwd, rp);
    }
    if (!paused) hands.idle = input.active() ? 0 : hands.idle + sdt;
    profiler.cpu('s:hands', true);
    hands.update(camera, s, world.rock, paused ? 0 : sdt, time);
    profiler.cpu('s:hands', false);
    profiler.cpu('s:shadowBody', true);
    shadowBody.update(s, camera, world.rock, paused ? 0 : sdt, hands.leading ? hands.group : null, hands.ownShadow, hands.ownShadow || hands.looking >= 0.01);
    profiler.cpu('s:shadowBody', false);
    profiler.cpu('s:inscriptions', true);
    inscriptions.update(camera, leash.intensity > 0.9);
    profiler.cpu('s:inscriptions', false);
    // La cinemática del final: la cámara deja al jugador y sigue a la piedra.
    const finale = ascent.finale;
    // Los brazos se van cuando la cámara deja los ojos (la sombra queda arriba).
    if (finale && finale.t > 1) hands.group.visible = false;
    if (finale && !freeCam.on) finale.camera(camera, paused ? 0 : sdt);
    finale?.sound(audio, camera);
    // Cae y empieza a amanecer (sin presentación, ya está caída).
    if (!arrival || arrival.since > 0) ascent.fallen = true;
    // La presentación: la piedra que cae, el polvo y el humo.
    if (arrival) {
      if (!paused) arrival.update(sdt, camera, audio);
      if (arrival.done) {
        arrival.dispose();
        arrival = null;
      }
    }
    if (!paused) skyFire.update(sdt, camera, sceneH);
    if (!paused) credits.update(sdt);
    if (started && !paused)
      zoneMusic.update(sdt, Math.min(s.pos.y, world.rock.position.y), // subiendo sin la piedra, no
         terrain().clouds?.top ?? null, world.inCloud, !!finale);
    // Cámara libre: pisa la del jugador después de ubicar cuerpo y manos.
    freeCam.update(camera, input, paused ? 0 : dt);
    profiler.cpu('s:world', true);
    world.update(camera, ascent.timeOfDay(), paused ? 0 : sdt);
    profiler.cpu('s:world', false);
    profiler.cpu('s:weatherFx', true);
    weatherFx.apply(weather(), camera, world, paused ? 0 : sdt);
    if (!paused) {
      // La piedra mojada: oscura y brillante. Con lluvia se moja en
      // segundos; cuando para, tarda un par de minutos en secarse.
      const wr = weather().rain;
      if (wr > 0.05) rockWet += (1 - rockWet) * (1 - Math.exp(-sdt * 0.5 * wr));
      else rockWet = Math.max(0, rockWet - sdt / 120);
      if (rockMat) {
        rockMat.color.copy(rockDry.color).multiplyScalar(1 - 0.3 * rockWet);
        wetSky.value.copy(world.scene.fog!.color).multiplyScalar(rockWet);
        rockMat.roughness = rockDry.roughness * (1 - 0.6 * rockWet);
      }
    }
    props.update(camera.position, world.scene.fog?.color);
    rocksView.update(camera.position, weather().wet);
    rockfallView.sync(rockfall, paused ? 0 : sdt, camera, sceneH, world.scene.fog!.color);
    profiler.cpu('s:weatherFx', false);
    skyFire.setAmbient(world.scene.fog!.color);
    weatherAudio?.update(weather(), s.lookYaw, audio?.quiet ?? 0, audio?.stoneHush ?? 0);
    // El sol a la vista encandila: el resplandor (post.ts) y el ojo que se
    // cierra (baja la exposición: lo que está a contraluz queda en silueta).
    {
      const sd = world.sky.state.sunDir, w = weather();
      const day = smoothstep(-0.02, 0.06, sd.y) * (1 - smoothstep(0.2, 0.5, world.sky.state.night)) * (1 - 0.85 * w.cloud) * (1 - w.storm) * (1 - world.inCloud);
      let vis = 0;
      if (day > 0.001) {
        // ¿Algo del terreno (o una roca) entre el ojo y el sol?
        vis = 1;
        const p = camera.position;
        if (T.dawnByStone) {
          // El sol sale de a poco de atrás de la cima, que está lejos: cuánto
          // del disco pasa el borde del terreno, no sí o no.
          const flat = Math.max(0.01, Math.hypot(sd.x, sd.z)), ux = sd.x / flat, uz = sd.z / flat;
          let edge = -1;
          for (let d = 3; d < (T.viewFar ?? 700); d += Math.max(1, Math.min(12, d * 0.12)))
            edge = Math.max(edge, (heightAt(p.x + ux * d, p.z + uz * d) - p.y) / d);
          const r = P.sunSize, up = ((Math.atan2(sd.y, flat) - Math.atan(edge)) * 180) / Math.PI;
          vis = smoothstep(-r, r * 0.6, up);
        } else for (let d = 3; d < 700; d *= 1.22) {
          if (heightAt(p.x + sd.x * d, p.z + sd.z * d) > p.y + sd.y * d) {
            vis = 0;
            break;
          }
        }
      }
      camera.getWorldDirection(glareFwd);
      const facing = smoothstep(0.55, 0.97, glareFwd.dot(sd));
      const want = day * vis * facing;
      // El ojo se adapta en ~1 s: un instante encandilado, después contraste.
      glareEye += (want - glareEye) * Math.min(1, (paused ? 0 : dt) * (want > glareEye ? 1.2 : 0.8));
      post.sunDir.copy(sd);
      post.sunColor.copy(world.sun.color).multiplyScalar(world.sun.intensity * 0.5);
      post.sunGlare = P.sunGlare * day * vis;
      post.glareWide = 0.18 * P.sunGlare;
      renderer.toneMappingExposure = world.exposure * settings.brightness * (1 - P.glareDim * glareEye);
    }
    if (T.summitLight && world.sign) {
      // La luz de la cima (Juan, 2026-12-11): adónde ir, sin marcar por dónde.
      // Con panel (Juan, 2026-12-12): no era nada mágico. Es el sol en el
      // vidrio de un panel solar viejo, y la caja que carga tirando chispas;
      // ya no tiene que ver con el cartel. El pico agarra el sol antes que el
      // que sube, así que se prende antes de que a uno le asome. Las chispas,
      // desde el amanecer, con sol o sin él: azuladas, de a ráfagas cortas.
      // Al reflejo lo tapan las nubes y las ráfagas; en las calmas vuelve.
      // Cerca baja a un halo: ahí se ven el panel y la caja de verdad.
      const w = weather();
      const at = T.summitLightAt, spk = T.summitSparkAt;
      const fdt = paused ? 0 : sdt;
      const lit = smoothstep(0.006, 0.02, world.sky.state.t);
      if (at && spk) {
        // ¿Le da el sol al panel? El borde del terreno hacia el sol, visto desde ahí.
        panelSunT -= fdt;
        if (panelSunT <= 0) {
          panelSunT = 0.5;
          const sd = world.sky.state.sunDir, flat = Math.max(0.01, Math.hypot(sd.x, sd.z)), ux = sd.x / flat, uz = sd.z / flat;
          let edge = -1;
          for (let d = 4; d < 1200; d += Math.max(2, Math.min(16, d * 0.12)))
            edge = Math.max(edge, (heightAt(at.x + ux * d, at.z + uz * d) - at.y) / d);
          const up = ((Math.atan2(sd.y, flat) - Math.atan(edge)) * 180) / Math.PI;
          panelSun = smoothstep(-0.4, 0.5, up) * (1 - smoothstep(0.2, 0.5, world.sky.state.night));
        }
        sparkNext -= fdt;
        if (sparkNext <= 0 && lit > 0.5 && !finale) {
          if (sparkLeft === 0) sparkLeft = 2 + Math.floor(Math.random() * 4);
          sparkLeft--;
          sparkFlash = 0.55 + 0.45 * Math.random();
          sparkNext = sparkLeft > 0 ? 0.05 + Math.random() * 0.2 : 5 + Math.random() * 11;
          if (camera.position.distanceTo(post.peakPos) < 45) audio?.spark();
        }
        sparkFlash *= Math.exp(-fdt * 26);
      } else panelSun = lit; // sin panel (las otras montañas): el fulgor del cartel
      const peakAt = at ?? world.sign.group.position;
      const dist = camera.position.distanceTo(peakAt);
      const far = (0.3 + 0.7 * smoothstep(35, 130, dist)) * (1 - world.inCloud);
      const calm = 1 - smoothstep(0.45, 0.8, w.gustShape);
      const cover = Math.min(1, Math.max(w.sandstorm, w.storm, w.rain, 0.7 * w.cloud, 0.8 * w.snow));
      // El vidrio titila apenas con el aire caliente.
      const now = performance.now() / 1000;
      const shimmer = 0.88 + 0.12 * Math.sin(now * 2.3) * Math.sin(now * 0.71 + 1.3);
      // De cerca el brillo es el del panel (Juan): solo del lado del vidrio,
      // y las chispas se quedan en la caja (de lejos son un punto con el reflejo).
      const near = 1 - smoothstep(40, 120, dist);
      let glassSide = 1;
      if (at?.yaw !== undefined) {
        const tx = camera.position.x - at.x, tz = camera.position.z - at.z, tl = Math.hypot(tx, tz) || 1;
        glassSide = smoothstep(-0.1, 0.35, (-Math.sin(at.yaw) * tx - Math.cos(at.yaw) * tz) / tl);
      }
      const want = finale ? 0 : panelSun * (1 - cover * (1 - 0.6 * calm)) * far * (at ? shimmer : 1) * (1 - near * (1 - glassSide));
      peakK += (want - peakK) * (1 - Math.exp(-fdt / 1.5));
      // Las chispas no las suaviza nada; las tapa menos el clima (están más cerca del ojo que el sol).
      const spark = finale ? 0 : sparkFlash * lit * far * (1 - 0.6 * cover) * (1 - near);
      const glint = peakK * (at ? 1 : world.sign.glow);
      const k = spark / Math.max(1e-4, spark + glint);
      if (at && spk) post.peakPos.set(at.x + (spk.x - at.x) * k, at.y + (spk.y - at.y) * k, at.z + (spk.z - at.z) * k);
      else post.peakPos.copy(world.sign.group.position).setY(world.sign.group.position.y + 12);
      post.peakTint.setRGB(1 - 0.3 * k, 0.87 - 0.02 * k, 0.64 + 0.36 * k);
      post.peakLight = P.summitLight * (glint + 1.4 * spark);
    }
    post.desat = finale ? 0 : P.stoneGrey * leash.intensity;
    // Cansado, cada latido oscurece un poco los bordes.
    const beat = P.fatigueEnabled ? heartPulse(s.heartPhase) * smoothstep(0.5, 1, s.fatigue) * (s.exhausted ? 0.35 : 0.2) : 0;
    post.vignette = finale ? 0 : Math.max(0.35 * leash.intensity, beat);
    // Cansado, la vista se nubla como cuando baja la presión: en las
    // flojeras, más con el cansancio alto, y del todo agotado; late con el
    // corazón. Vuelve despacio.
    const faintWant = P.fatigueEnabled && !finale
      ? Math.min(0.75, smoothstep(0.7, 1, s.fatigue) * 0.3 + s.weak * 0.3 + (s.exhausted ? 0.3 : 0)) *
        (0.85 + 0.3 * heartPulse(s.heartPhase))
      : 0;
    const fdt = paused ? 0 : sdt;
    faint += (faintWant - faint) * (1 - Math.exp(-fdt * (faintWant > faint ? 1.5 : 0.5)));
    post.faint = settings.visionFx ? Math.max(faint, tumbleFx.daze) : 0;
    // Al límite, la mirada se desenfoca: sube despacio y tarda en irse.
    const spotsWant = finale ? 0 : P.tiredBlur * smoothstep(0.35, 1, tiredness(s)) * (s.exhausted || s.collapsed ? 1 : 0.6);
    spots += (spotsWant - spots) * (1 - Math.exp(-fdt * (spotsWant > spots ? 0.6 : 0.25)));
    post.unfocus = settings.visionFx ? Math.max(spots, tumbleFx.blur) : 0;
    // Gotas sobre la vista: aparecen con la lluvia (más mirando hacia arriba)
    // y tardan en secarse cuando para.
    const lensWant = finale ? 0 : weather().rain * (0.7 + 0.3 * smoothstep(-0.2, 0.4, s.pitch));
    lens += (lensWant - lens) * (1 - Math.exp(-fdt * (lensWant > lens ? 0.8 : 0.12)));
    post.lens = settings.visionFx ? lens : 0;
    // El aire que tiembla con el calor: apagado (a Juan no le gustó, 2026-12-05).
    post.heat = 0;
    post.engrave = P.engrave;
    post.engravePitch = P.engravePitch;
    post.engraveDark = P.engraveDark;
    post.engraveLines = P.engraveLines;
    post.dore = P.dore;
    post.gradeHue = P.gradeHue / 360;
    // En la tormenta de nieve oscura, sin el ámbar: gris azulado.
    post.gradeAmount = P.gradeAmount * (1 - 0.85 * Math.max(world.sky.nightClear, smoothstep(0.84, 0.92, world.sky.state.t))) * (1 - 0.9 * smoothstep(0, 0.7, weather().storm) * (terrain().stormDark ?? 0));
    post.gradeCold = P.gradeCold;
    // Con la lluvia el tono se apaga hacia el gris (si el terreno lo pide).
    {
      const w = weather();
      post.gradeSat = 1 - (terrain().rainGrey ?? 0) * Math.max(w.cloud, w.rain, w.storm);
    }
    // Lejos de la piedra el mundo se va a negro; ella no.
    post.hush = finale ? 0 : P.stoneDim * leash.intensity;
    post.stonePos.copy(world.rock.position);
    {
      // Con el mundo prendido también se ve su fulgor, desde donde sea (Juan,
      // 2026-12-11). Cerca, no: ahí late solo en las grietas. Si la tapa una
      // loma, antes.
      const d = camera.position.distanceTo(world.rock.position);
      const k = smoothstep(5 + 7 * post.stoneSeen, 14 + 21 * post.stoneSeen, d);
      post.stoneCall = finale || !world.rock.visible ? 0 : k;
    }
    if (post.hush > 0.001 || post.stoneCall > 0 || leash.lit > 0.01) {
      // ¿Hay una loma entre el ojo y ella? Mientras se vea el terreno, la
      // tapa; se la ve a través recién cuando del terreno no queda nada, pero
      // sin demora: apenas está todo negro, ella ya está (Juan).
      const a = camera.position, b = world.rock.position;
      const far = a.distanceTo(b), n = Math.min(60, Math.ceil(far / 2));
      let seen = 1;
      for (let i = 1; i < n && seen; i++) {
        const u = i / n;
        if (heightAt(a.x + (b.x - a.x) * u, a.z + (b.z - a.z) * u) > a.y + (b.y + 0.5 - a.y) * u) seen = 0;
      }
      const h = paused ? 0 : sdt;
      post.stoneSeen += (seen - post.stoneSeen) * (1 - Math.exp(-h / 0.2));
      post.through = smoothstep(0.86, 0.96, post.hush);
    } else post.through = 0;
    {
      // Hasta 2, sin tope seco: si no, el halo quedaba prendido parejo media
      // respiración en vez de seguirla.
      const g = P.stoneGlow * stoneGlow;
      post.stoneGlow = g / Math.hypot(1, g / 2);
    }
    stoneGlow += ((finale ? 0 : (audio?.stoneGlow ?? 0)) - stoneGlow) * (1 - Math.exp(-(paused ? 0 : sdt) / 0.15));
    if (rockGlow > 0) {
      // Respira: sube y baja cada ~5 s, más rato abajo que arriba.
      const b = 0.5 + 0.5 * Math.sin((performance.now() / 1000) * ((2 * Math.PI) / 5));
      let k = rockGlow * (0.04 + 0.18 * b * b);
      if (rockGlowLight) {
        // Al acercarse baja (de 30 a 6 m); al moverla se apaga y no vuelve.
        const rp = world.rock.position;
        const d = Math.hypot(s.pos.x - rp.x, s.pos.z - rp.z);
        if (s.phase === 'contact' && s.pushing && s.rockSpeed > 0.05) rockGlowSpent = true;
        // Salvo en la tormenta de nieve: si uno se aleja, vuelve a brillar
        // (para encontrarla); con las manos en ella, no.
        const lost = weather().storm * (T.stormDark ?? 0) * smoothstep(4, 14, d);
        const want = Math.max(rockGlowSpent ? 0 : 0.25 + 0.75 * smoothstep(6, 30, d), lost);
        rockGlowLevel += (want - rockGlowLevel) * (1 - Math.exp(-sdt / (rockGlowSpent && lost < 0.01 ? 3 : 1.5)));
        // Lejos, el brillo es el de la respiración que se oye, siempre solo en
        // las grietas (Juan: no toda iluminada; de muy lejos la muestra el halo).
        const away = leash.intensity;
        const beat = 0.48 * P.stoneGlow * stoneGlow;
        k *= rockGlowLevel * (1 - Math.max(away, leash.lit));
        rockGlowLight.intensity = 60 * (k + beat * P.stoneFloor); // el latido, casi sin alumbrar el piso
        k += beat;
        rockGlowLight.position.copy(rp);
        // (Siempre prendida, a intensidad 0 si no brilla: apagarla recompila todos
        // los materiales, y el juego se congelaba un segundo al empujarla por primera vez.)
        if (!world.rock.visible) rockGlowLight.intensity = 0;
      }
      const m = world.rock.material as THREE.MeshStandardMaterial;
      if (m.isMeshStandardMaterial) {
        m.emissive.setHex(0xff8a3d);
        m.emissiveIntensity = k;
      }
    }
    post.doreContrast = P.doreContrast;
    post.doreLift = P.doreLift;
    post.doreCool = P.doreCool;
    post.doreMid = P.doreMid;
    if ((P.engrave > 0.001) !== engraveFull && !titleShown && !spaceShown) resize();
    post.white = skyFire.white;
    post.black = Math.max(ascent.black, leash.black);
    post.iris = finale ? finale.irisAt(renderer.domElement.width / Math.max(1, renderer.domElement.height)) : 9;
    const inSpace = !!finale && finale.inSpace;
    if (inSpace !== spaceShown) {
      spaceShown = inSpace;
      resize();
    }
    profiler.cpu('scene', false);
    profiler.cpu('render', true);
    if (titleShown) titleScene.render(renderer, now / 1000);
    else if (finale && inSpace) finale.render(post, renderer.domElement.width, renderer.domElement.height, paused ? 0 : sdt);
    else {
      post.render(world.scene, camera, world.cloudSea);
      // El paso al espacio: la Luna aparece sobre la cima, dentro del círculo.
      finale?.renderOverlay(renderer, renderer.domElement.width, renderer.domElement.height);
      framesDrawn++;
    }
    profiler.cpu('render', false);
    profiler.endFrame();
    // Terminó el final: al título.
    if (started && ascent.finished) backToTitle();
    debug.update();
    // Medir la mezcla unas veces por segundo (anota qué suena en cada sector).
    mixT += dt;
    if (mixT > 0.2) {
      mixer.setSector(sectorName());
      mixer.poll(mixT);
      mixT = 0;
    }
    mixerPanel.update();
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
      /** La piedra (y el jugador detrás, mirando cuesta arriba) en (x, z). */
      placeAt: (x: number, z: number) => placeAt(x, z),
      /** Para capturas: la piedra no se dibuja (sigue estando). */
      hideRock: () => { world.rock.visible = false; },
      toSummit,
      /** Directo a la cinemática del final (desde la cima). */
      credits: () => jumpToCredits?.(),
      /** Saltar a un momento del final (s desde el corte). */
      finaleSeek: (t: number) => {
        ascent.finale?.seek(t);
        credits.seek(t);
      },
      /** La presentación: la piedra cae del cielo. */
      arrival: () => beginArrival(),
      arrivalInfo: () => (arrival ? { t: arrival.t, since: arrival.since, ready: arrival.rockReady } : null),
      /** Velocidad del tiempo (como F4), para las capturas sin GPU. */
      timeScale: (v: number) => setTimeScale(v),
      elbows: () => hands.elbows,
      reach: () => hands.reachInfo(),
      lookNow: () => hands.lookNow(),
      lookInfo: () => hands.lookInfo(),
      weather: () => weather(),
      rockfall: () => rockfall,
      /** La escena (para inspeccionar desde la consola). */
      scene: () => world.scene,
      props: () => props.list(),
      cave: () => terrain().cave,
      params: P,
      /** Cámara libre en (x, y, z) mirando a (tx, ty, tz). */
      look: (x: number, y: number, z: number, tx: number, ty: number, tz: number) => {
        freeCam.place(new THREE.Vector3(x, y, z), new THREE.Vector3(tx, ty, tz));
        updateBadge();
      },
      ruins: () => T.ruins ?? [],
      inscriptions: () => inscriptions.spots(),
      landings: () => T.landings.map((l) => ({ name: l.name, x: l.x, z: l.z })),
      /** Rendimiento: prender la medición, leerla y empezar de nuevo. */
      perf: {
        on: (v = true) => (profiler.enabled = v),
        reset: () => profiler.reset(),
        stats: () => profiler.stats(),
        flags: PERF_FLAGS,
        /** Ocultar (o mostrar) lo que cuelga de la escena con ese nombre, para medir cuánto cuesta. */
        hide: (name: string, hidden = true) => {
          for (const o of world.scene.children) if (o.name === name) o.visible = !hidden;
        },
        names: () => world.scene.children.map((o) => o.name || o.type),
        /** Todo con un material plano (para separar lo que cuesta la geometría de lo que cuesta pintar). */
        flat: (on = true, name?: string) => {
          const flat = (world.scene.userData.flat ??= new THREE.MeshBasicMaterial({ color: 0x808080 })) as THREE.Material;
          if (!name) {
            world.scene.overrideMaterial = on ? flat : null;
            return;
          }
          for (const g of world.scene.children)
            if (g.name === name)
              g.traverse((o) => {
                const m = o as THREE.Mesh;
                if (!m.isMesh) return;
                if (on && m.material !== flat) {
                  m.userData.realMaterial = m.material;
                  m.material = flat;
                } else if (!on && m.userData.realMaterial) {
                  m.material = m.userData.realMaterial;
                  delete m.userData.realMaterial;
                }
              });
        },
        /** Qué se dibuja: por objeto visible, triángulos (× instancias), en el cuadro de la cámara. */
        census: () => {
          const frustum = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
          const rows: { name: string; type: string; tris: number; inst: number; inView: boolean; shadow: boolean; mat: string; dist: number }[] = [];
          world.scene.traverseVisible((o) => {
            const m = o as THREE.Mesh;
            if (!m.isMesh && !(o as THREE.Points).isPoints && !(o as THREE.Line).isLine) return;
            const g = m.geometry as THREE.BufferGeometry;
            const n = g.index ? g.index.count : g.getAttribute('position')?.count ?? 0;
            const inst = (m as unknown as THREE.InstancedMesh).isInstancedMesh ? (m as unknown as THREE.InstancedMesh).count : 1;
            if (!g.boundingSphere) g.computeBoundingSphere();
            const sph = g.boundingSphere!.clone().applyMatrix4(m.matrixWorld);
            const im = m as unknown as THREE.InstancedMesh;
            if (im.isInstancedMesh && !im.boundingSphere) im.computeBoundingSphere();
            const inView = !m.frustumCulled || frustum.intersectsSphere(im.isInstancedMesh ? im.boundingSphere!.clone().applyMatrix4(m.matrixWorld) : sph);
            let path = o.name || o.type;
            for (let p = o.parent; p && p !== world.scene; p = p.parent) path = (p.name || p.type) + '/' + path;
            const mat = Array.isArray(m.material) ? 'multi' : (m.material as THREE.Material).type;
            rows.push({ name: path, type: o.type, tris: (n / 3) * inst, inst, inView, shadow: m.castShadow, mat, dist: sph.center.distanceTo(camera.position) });
          });
          return rows;
        },
        gpu: () => (renderer.getContext().getExtension('WEBGL_debug_renderer_info') ? renderer.getContext().getParameter(renderer.getContext().getExtension('WEBGL_debug_renderer_info')!.UNMASKED_RENDERER_WEBGL) : '?'),
      },
      /** Apaga la cámara libre (vuelve a los ojos). */
      freeCamOff: () => {
        if (freeCam.on) toggleFreeCam();
      },
      tumbleNow,
      /** El clima ya asentado para donde está el jugador (capturas comparables). */
      settleWeather: () => updateWeather(s.pos.y, 600, s.pos.x, s.pos.z),
      height: (x: number, z: number) => heightAt(x, z),
      /** Un clic de esa mano (0 izquierda, 1 derecha), sin mouse tomado. */
      climbClick: (i: number) => {
        fakeClick = i;
      },
    };
}

void main();
