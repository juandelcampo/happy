// La sombra del personaje (player/shadowBody.ts): su propio mapa nítido,
// combinado con el del sol; los pies fuera de cuadro al mirar abajo; y la
// silueta (sin el brazo detrás de la espalda que de perfil parecía un culo).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { before, test } from 'node:test';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { BODY_LAYER, ShadowBody } from '../src/player/shadowBody.ts';
import { createPlayerState, type PlayerState } from '../src/player/state.ts';
import { setTerrain } from '../src/world/terrain.ts';

setTerrain({ heightAt: () => 0 } as never); // suelo plano en y = 0

let gltf: { scene: THREE.Object3D; animations: THREE.AnimationClip[] };
before(async () => {
  const buf = fs.readFileSync('public/models/character.glb');
  gltf = await new GLTFLoader().parseAsync(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '');
});

const EYE = 1.6;

/** Cuerpo armado con un sol en la escena (agregado antes, como en el juego). */
function setup(model = gltf) {
  const scene = new THREE.Scene();
  const sun = new THREE.DirectionalLight(0xffffff, 2);
  sun.castShadow = true;
  sun.position.set(-20, 30, 10);
  scene.add(sun, sun.target);
  const sb = new ShadowBody(false);
  sb.useModel(model);
  scene.add(sb.group);
  const cam = new THREE.PerspectiveCamera(68, 16 / 9, 0.04, 100);
  const rock = new THREE.Mesh(new THREE.SphereGeometry(1));
  rock.position.set(50, 0, 50);
  rock.updateMatrixWorld();
  return { scene, sun, sb, cam, rock };
}

/** Unos cuadros caminando-quieto con la vista en `pitch`. */
function run(w: ReturnType<typeof setup>, s: PlayerState, frames = 90) {
  for (let i = 0; i < frames; i++) {
    w.cam.position.set(s.pos.x, EYE, s.pos.z);
    w.cam.rotation.set(s.pitch, s.lookYaw, 0, 'YXZ');
    w.cam.updateMatrixWorld();
    w.sb.update(s, w.cam, w.rock, 1 / 60);
  }
  w.sb.group.updateMatrixWorld(true);
}

function standing(fatigue = 0.5, pitch = -0.3): PlayerState {
  const s = createPlayerState();
  s.phase = 'walking';
  s.pos.x = s.pos.z = 0;
  s.lookYaw = 0; // mira a -Z
  s.pitch = pitch;
  s.fatigue = fatigue;
  return s;
}

/** Todos los puntos que hacen sombra del cuerpo, con su hueso (o volumen). */
function points(sb: ShadowBody): { p: THREE.Vector3; who: string }[] {
  const out: { p: THREE.Vector3; who: string }[] = [];
  sb.group.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || !m.castShadow) return;
    const sm = m as THREE.SkinnedMesh;
    const g = m.geometry;
    for (let i = 0; i < g.attributes.position.count; i++) {
      const v = new THREE.Vector3();
      let who = `vol:${m.parent?.name}`;
      if (sm.isSkinnedMesh) {
        sm.getVertexPosition(i, v);
        const si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
        let bw = 0, bj = 0;
        for (let k = 0; k < 4; k++) if (sw.getComponent(i, k) > bw) (bw = sw.getComponent(i, k)), (bj = si.getComponent(i, k));
        who = sm.skeleton.bones[bj].name;
      } else v.fromBufferAttribute(g.attributes.position, i);
      out.push({ p: m.localToWorld(v), who });
    }
  });
  return out;
}

test('el shader combina la sombra del cuerpo con la del sol (si three cambia el chunk, avisa acá)', () => {
  assert.ok(THREE.ShaderChunk.shadowmap_pars_fragment.includes('float bodyShadow('), 'falta bodyShadow en shadowmap_pars_fragment');
  const chunk = THREE.ShaderChunk.lights_fragment_begin;
  assert.ok(chunk.includes('min( bodyShadow( directionalShadowMap[ 1 ]'), 'la luz 0 no se oscurece con la sombra del cuerpo');
  assert.equal(chunk.split('bodyShadow(').length - 1, 1, 'parche aplicado más de una vez');
  // El borde usa la distancia real hasta lo que recibe (la piedra pegada al
  // pecho no se ve borrosa como el suelo lejano).
  assert.ok(THREE.ShaderChunk.shadowmap_pars_fragment.includes('depth + up * tanE'));
  assert.ok(THREE.ShaderChunk.shadowmap_pars_fragment.includes('shadowCoord.z += shadowBias'), 'sin corrección, los brazos visibles se manchan solos');
});

test('el cuerpo solo está en su capa: ni se ve ni entra al mapa del sol', () => {
  const { sb } = setup();
  let n = 0, tris = 0;
  sb.group.traverse((o) => {
    if (!(o as THREE.Mesh).isMesh) return;
    n++;
    const g = (o as THREE.Mesh).geometry;
    tris += (g.index ? g.index.count : g.attributes.position.count) / 3;
    assert.equal(o.layers.mask, 1 << BODY_LAYER, `${o.name || o.type} en otra capa`);
  });
  // La barba va en una sola malla de muchas hebras: se cuenta lo
  // que dibujan, no cuántas mallas son.
  assert.ok(sb.group.getObjectByName('barba'), 'falta la barba');
  assert.ok(n > 10 && tris > 5000, `poca silueta (${n} mallas, ${tris} triángulos): falta la barba o los volúmenes`);
  assert.equal(sb.light.shadow.camera.layers.mask, 1 << BODY_LAYER);
});

test('la luz del cuerpo sigue al sol: dirección, y sombra solo si el sol la tiene', () => {
  const w = setup();
  const s = standing();
  run(w, s, 2);
  assert.equal(w.sb.light.castShadow, true);
  const want = w.sun.position.clone().sub(w.sun.target.position).normalize();
  const got = w.sb.light.position.clone().sub(w.sb.light.target.position).normalize();
  assert.ok(got.distanceTo(want) < 1e-6, 'no apunta como el sol');
  assert.ok(w.sb.light.target.position.distanceTo(new THREE.Vector3(0, 0, 0)) < 0.01, 'el mapa no se centra en los pies');
  // Sin sombra del sol, tampoco la del cuerpo (si no, pasaría a ser la sombra 0).
  w.sun.castShadow = false;
  run(w, s, 1);
  assert.equal(w.sb.light.castShadow, false);
});

test('mirando abajo, los pies quedan fuera de cuadro (la sombra entra desde el borde)', () => {
  for (const pitch of [-0.9, -1.1, -1.3]) {
    const w = setup();
    const s = standing(0.5, pitch);
    run(w, s);
    const root = w.sb.group.children.find((c) => !(c as THREE.Light).isLight && c.type !== 'Object3D')!;
    const feet = root.getWorldPosition(new THREE.Vector3());
    const ndc = feet.clone().project(w.cam);
    assert.ok(ndc.y < -1, `pitch ${pitch}: los pies se ven (y en pantalla ${ndc.y.toFixed(2)})`);
    assert.ok(feet.distanceTo(new THREE.Vector3()) < 1.6, `pitch ${pitch}: el cuerpo se fue demasiado lejos`);
  }
  // Bajando una duna empinada (35°) y mirando atrás y abajo, a la cara que
  // sube: detrás de la cámara el suelo está más bajo. Con el suelo supuesto
  // plano los pies llegaban al borde de abajo (y en pantalla −0,94).
  const tan = Math.tan(THREE.MathUtils.degToRad(35));
  setTerrain({ heightAt: (_x: number, z: number) => -z * tan } as never); // sube hacia -Z, adonde se mira
  try {
    const w = setup();
    w.sun.position.set(0, 15, -25);
    run(w, standing(0.5, -1.45));
    const root = w.sb.group.children.find((c) => !(c as THREE.Light).isLight && c.type !== 'Object3D')!;
    const ndc = root.getWorldPosition(new THREE.Vector3()).project(w.cam);
    assert.ok(ndc.y < -1.05, `duna: los pies llegan al borde (y en pantalla ${ndc.y.toFixed(2)})`);
  } finally {
    setTerrain({ heightAt: () => 0 } as never);
  }
  // Mirando al frente el cuerpo no se corre.
  const w = setup();
  run(w, standing(0.5, -0.2));
  const root = w.sb.group.children.find((c) => !(c as THREE.Light).isLight && c.type !== 'Object3D')!;
  assert.ok(root.getWorldPosition(new THREE.Vector3()).length() < 1e-6);
});

test('quieto, de perfil: nada sobresale detrás de la espalda (ni brazo ni glúteos)', () => {
  for (const fatigue of [0, 0.5, 1]) {
    const w = setup();
    run(w, standing(fatigue));
    const pts = points(w.sb);
    const behind = (y0: number, y1: number, keep: (who: string) => boolean = () => true) =>
      Math.max(...pts.filter((q) => q.p.y >= y0 && q.p.y < y1 && keep(q.who)).map((q) => q.p.z)); // atrás = +Z
    const back = behind(1.0, 1.35, (who) => who.startsWith('spine'));
    const arms = behind(0.8, 1.4, (who) => /arm|hand/.test(who));
    const hips = behind(0.65, 0.95);
    assert.ok(arms <= back + 0.02, `fatiga ${fatigue}: un brazo queda ${((arms - back) * 100).toFixed(0)} cm detrás de la espalda`);
    assert.ok(hips <= back + 0.04, `fatiga ${fatigue}: los glúteos salen ${((hips - back) * 100).toFixed(0)} cm más que la espalda`);
    // Brazos parejos: las dos manos a la misma distancia adelante/atrás.
    const B = (w.sb as unknown as { rig: { bones: Record<string, THREE.Bone> } }).rig.bones;
    const zl = B.hand_l.getWorldPosition(new THREE.Vector3()).z, zr = B.hand_r.getWorldPosition(new THREE.Vector3()).z;
    assert.ok(Math.abs(zl - zr) < 0.1, `fatiga ${fatigue}: manos desparejas (${(Math.abs(zl - zr) * 100).toFixed(0)} cm)`);
  }
});

test('extremidades afinadas: el antebrazo es más delgado que el del maniquí', async () => {
  const buf = fs.readFileSync('public/models/character.glb');
  const raw = await new GLTFLoader().parseAsync(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '');
  const radius = (root: THREE.Object3D) => {
    let mesh: THREE.SkinnedMesh | null = null;
    root.traverse((o) => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) mesh = o as THREE.SkinnedMesh; });
    const m = mesh!;
    const j = m.skeleton.bones.findIndex((b) => b.name === 'lowerarm_l');
    const toBone = m.skeleton.boneInverses[j].clone().multiply(m.bindMatrix);
    const g = m.geometry, si = g.attributes.skinIndex, sw = g.attributes.skinWeight, v = new THREE.Vector3();
    let r = 0;
    for (let i = 0; i < g.attributes.position.count; i++) {
      let only = false;
      for (let k = 0; k < 4; k++) if (si.getComponent(i, k) === j && sw.getComponent(i, k) > 0.8) only = true;
      if (!only) continue;
      v.fromBufferAttribute(g.attributes.position, i).applyMatrix4(toBone);
      r = Math.max(r, Math.hypot(v.x, v.z));
    }
    return r;
  };
  const before = radius(raw.scene);
  const { sb } = setup(raw); // afina la malla del modelo que recibe
  const after = radius(sb.group);
  assert.ok(after < before * 0.85, `antebrazo ${(after * 100).toFixed(1)} cm vs maniquí ${(before * 100).toFixed(1)} cm`);
});

test('empujando, el brazo del cuerpo llega a la muñeca visible y la mano de la sombra es la que se ve', () => {
  // Brazos de primera persona falsos, con nombres como los de su modelo.
  const arms = new THREE.Group();
  const bone = (name: string, x: number, y: number, z: number) => {
    const b = new THREE.Bone();
    b.name = name;
    b.position.set(x, y, z);
    arms.add(b);
    return b;
  };
  const skin = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1));
  skin.castShadow = true;
  arms.add(skin);
  for (const [side, x] of [['l', -1], ['r', 1]] as const) {
    bone(`upperarm_${side}_012`, x * 0.19, 1.25, -0.35);
    bone(`lowerarm_${side}_023`, x * 0.21, 1.15, -0.6);
    bone(`hand_${side}_034`, x * 0.22, 1.2, -0.85);
    bone(`middle_01_${side}_056`, x * 0.22, 1.25, -0.95);
  }
  arms.updateMatrixWorld(true);
  const w = setup();
  const s = standing();
  s.phase = 'contact';
  s.bodyYaw = 0;
  for (let i = 0; i < 90; i++) {
    w.cam.position.set(0, 1.45, -0.3);
    w.cam.updateMatrixWorld();
    w.sb.update(s, w.cam, w.rock, 1 / 60, arms);
  }
  w.sb.group.updateMatrixWorld(true);
  const B = (w.sb as unknown as { rig: { bones: Record<string, THREE.Bone> } }).rig.bones;
  const at = (o: THREE.Object3D) => o.getWorldPosition(new THREE.Vector3());
  for (const side of ['l', 'r']) {
    const fp = (n: string) => at(arms.children.find((c) => c.name.startsWith(`${n}_${side}_`))!);
    const gap = at(B[`hand_${side}`]).distanceTo(fp('hand'));
    assert.ok(gap < 0.02, `mano ${side}: la sombra no llega a la mano (${(gap * 100).toFixed(1)} cm)`);
    assert.ok(B[`upperarm_${side}`].getWorldScale(new THREE.Vector3()).x > 0.5, `brazo ${side} oculto`);
    assert.ok(B[`hand_${side}`].scale.x < 0.05, `la mano ${side} del maniquí sigue haciendo sombra`);
  }
  // Los brazos visibles: en el mapa del cuerpo (sin dejar de verse) y fuera
  // del del sol (se aplastan solo para ese).
  assert.ok(skin.layers.isEnabled(BODY_LAYER) && skin.layers.isEnabled(0));
  const hook = (cam: THREE.Camera) => {
    skin.modelViewMatrix.identity();
    skin.onBeforeShadow(null as never, skin, w.cam, cam, skin.geometry, null as never, null as never);
    return skin.modelViewMatrix.determinant();
  };
  assert.equal(hook(w.sun.shadow.camera), 0, 'la mano entra también al mapa del sol');
  assert.notEqual(hook(w.sb.light.shadow.camera), 0, 'la mano no entra al mapa del cuerpo');
  // Los hombros del cuerpo, donde nacen los brazos de primera persona (de costado).
  const mid = at(B.upperarm_l).add(at(B.upperarm_r)).multiplyScalar(0.5);
  assert.ok(Math.hypot(mid.x, mid.z + 0.35) < 0.05, `hombros a ${(Math.hypot(mid.x, mid.z + 0.35) * 100).toFixed(0)} cm de los brazos`);
  // Soltando, la mano del maniquí vuelve.
  s.phase = 'walking';
  for (let i = 0; i < 60; i++) w.sb.update(s, w.cam, w.rock, 1 / 60, null);
  assert.ok(B.hand_l.scale.x > 0.99);
});

test('rodando o tirado, la sombra del cuerpo se esconde (sin apagar la luz) y vuelve al levantarse', () => {
  const w = setup();
  const s = standing();
  const root = w.sb.group.children.find((c) => !(c as THREE.Light).isLight && c.type !== 'Object3D')!;
  for (const [field, value] of [['tumble', 1], ['lying', 1]] as const) {
    s[field] = value;
    run(w, s, 5);
    assert.equal(root.visible, false, `${field}: el cuerpo sigue haciendo sombra`);
    assert.equal(w.sb.light.castShadow, true, `${field}: apagar la luz recompila todos los shaders`);
    s[field] = 0;
    run(w, s, 5);
    assert.equal(root.visible, true, `${field}: no vuelve`);
  }
});

test('escalando, el cuerpo se inclina contra la ladera', () => {
  const w = setup();
  const s = standing(0.5, 0);
  // Ladera de frente (mira a -Z): la normal sale hacia arriba y hacia el jugador (+Z).
  s.climbN = { x: 0, y: Math.cos(0.8), z: Math.sin(0.8) };
  s.climbT = 1;
  run(w, s);
  const B = (w.sb as unknown as { rig: { bones: Record<string, THREE.Bone> } }).rig.bones;
  const head = B.Head.getWorldPosition(new THREE.Vector3());
  const pelvis = B.pelvis.getWorldPosition(new THREE.Vector3());
  // Inclinado hacia la ladera: la cabeza queda por delante de la cadera (−Z),
  // bastante más que parado.
  const lean = pelvis.z - head.z;
  s.climbT = 0;
  run(w, s);
  const head0 = B.Head.getWorldPosition(new THREE.Vector3()), pelvis0 = B.pelvis.getWorldPosition(new THREE.Vector3());
  assert.ok(lean > pelvis0.z - head0.z + 0.2, `inclinación ${(lean * 100).toFixed(0)} cm vs parado ${((pelvis0.z - head0.z) * 100).toFixed(0)} cm`);
});

test('en pausa (dt = 0) la pose queda quieta: las correcciones no se acumulan', () => {
  const w = setup();
  const s = standing(0.8, -0.6);
  s.lookYaw = 0.5; // cabeza girada respecto del cuerpo: correcciones en cuello y cabeza
  run(w, s);
  const snap = () => {
    w.sb.group.updateMatrixWorld(true);
    const out: THREE.Quaternion[] = [];
    w.sb.group.traverse((o) => {
      if ((o as THREE.Bone).isBone) out.push(o.getWorldQuaternion(new THREE.Quaternion()));
    });
    return out;
  };
  const before = snap();
  for (let i = 0; i < 60; i++) w.sb.update(s, w.cam, w.rock, 0);
  const after = snap();
  const worst = Math.max(...before.map((q, i) => q.angleTo(after[i])));
  assert.ok(worst < 1e-3, `un hueso giró ${THREE.MathUtils.radToDeg(worst).toFixed(1)}° en pausa`);
});

test('la piedra cerca hace su sombra en el mapa nítido (y no en el del sol); lejos, en el del sol', () => {
  const w = setup();
  const s = standing();
  const here = () => (w.sb as unknown as { rockHere: boolean }).rockHere;
  w.rock.position.set(0, 0.9, -1.6); // delante, como empujando
  w.rock.updateMatrixWorld();
  run(w, s, 5);
  assert.ok(here(), 'cerca debería ir al mapa del cuerpo');
  assert.ok(w.rock.layers.isEnabled(BODY_LAYER));
  // En el pase del sol se aplasta; en el del cuerpo no.
  const sunCam = w.sun.shadow.camera, bodyCam = w.sb.light.shadow.camera;
  w.rock.modelViewMatrix.identity();
  w.rock.onBeforeShadow(null as never, null as never, null as never, sunCam, null as never, null as never, null as never);
  assert.equal(w.rock.modelViewMatrix.elements[0], 0);
  w.rock.modelViewMatrix.identity();
  w.rock.onBeforeShadow(null as never, null as never, null as never, bodyCam, null as never, null as never, null as never);
  assert.equal(w.rock.modelViewMatrix.elements[0], 1);
  w.rock.position.set(0, 0.9, -8); // la soltó y rodó
  w.rock.updateMatrixWorld();
  run(w, s, 2);
  assert.ok(!here(), 'lejos la hace el mapa del sol');
});

test('caminando y corriendo, el pie apoya cuando el juego da el paso (suena la pisada)', () => {
  const B = () => (w.sb as unknown as { rig: { bones: Record<string, THREE.Bone> } }).rig.bones;
  const w = setup();
  for (const [speed, running, stepLen] of [[1.4, 0, 0.7], [3.5, 1, 1.2], [2.6, 1, 1.2]] as const) {
    const s = standing(0, 0);
    s.running = running;
    let checked = 0;
    const hist: [number, number][] = [];
    for (let i = 0; i < 400; i++) {
      const dt = 1 / 60;
      const before = Math.floor(s.stepPhase / Math.PI);
      s.pos.z -= speed * dt; // mira a -Z
      s.stepPhase += ((speed * dt) / stepLen) * Math.PI;
      w.cam.position.set(s.pos.x, EYE, s.pos.z);
      w.cam.rotation.set(s.pitch, s.lookYaw, 0, 'YXZ');
      w.cam.updateMatrixWorld();
      w.sb.update(s, w.cam, w.rock, dt);
      w.sb.group.updateMatrixWorld(true);
      hist.push([B().foot_l.getWorldPosition(new THREE.Vector3()).y, B().foot_r.getWorldPosition(new THREE.Vector3()).y]);
      const step = Math.floor(s.stepPhase / Math.PI);
      if (i < 90 || step === before) continue; // que arranque la mezcla
      // El pie que pisa (izquierdo en los pares) está abajo, y un momento
      // antes (~1/5 de paso) venía en el aire.
      const f = step % 2 === 0 ? 0 : 1;
      const now = hist[hist.length - 1][f], earlier = hist[hist.length - 5][f];
      assert.ok(now < 0.16, `${speed} m/s: el pie que pisa está a ${(now * 100).toFixed(0)} cm`);
      assert.ok(earlier > now + 0.02, `${speed} m/s: el pie que pisa no venía del aire (${(earlier * 100).toFixed(0)} → ${(now * 100).toFixed(0)} cm)`);
      checked++;
    }
    assert.ok(checked > 4);
  }
});

test('de costado el cuerpo se gira hacia donde va; de espaldas camina al revés, al paso', () => {
  const w = setup();
  const rig = () => (w.sb as unknown as { rig: { root: THREE.Object3D; bones: Record<string, THREE.Bone> } }).rig;
  // Mira a -Z; derecha es +X, atrás es +Z. De espaldas hacia atrás a la
  // izquierda, la espalda va hacia allá: el frente, adelante a la derecha.
  for (const [dx, dz, want] of [[1, 0, 70], [0, 1, 0], [-0.7, 0.7, 45]] as const) {
    const s = standing(0, 0);
    const hist: number[][] = [];
    let checked = 0;
    for (let i = 0; i < 300; i++) {
      const dt = 1 / 60, moved = 1.4 * dt;
      const before = Math.floor(s.stepPhase / Math.PI);
      s.pos.x += dx * moved;
      s.pos.z += dz * moved;
      s.stepPhase += (moved / 0.7) * Math.PI;
      w.cam.position.set(s.pos.x, EYE, s.pos.z);
      w.cam.rotation.set(s.pitch, s.lookYaw, 0, 'YXZ');
      w.cam.updateMatrixWorld();
      w.sb.update(s, w.cam, w.rock, dt);
      w.sb.group.updateMatrixWorld(true);
      const B = rig().bones;
      hist.push([B.foot_l.getWorldPosition(new THREE.Vector3()).y, B.foot_r.getWorldPosition(new THREE.Vector3()).y]);
      const step = Math.floor(s.stepPhase / Math.PI);
      if (i < 90 || step === before) continue;
      const f = step % 2 === 0 ? 0 : 1;
      const now = hist[hist.length - 1][f], earlier = hist[hist.length - 5][f];
      // De espaldas apoya de punta: el tobillo, algo más alto.
      assert.ok(now < (dz > 0.5 ? 0.2 : 0.16) && earlier > now + (dz > 0.5 ? 0.01 : 0.02), `(${dx}, ${dz}): el pie no apoya en la pisada (${(earlier * 100).toFixed(0)} → ${(now * 100).toFixed(0)} cm)`);
      checked++;
    }
    assert.ok(checked > 4);
    // El modelo mira a +Z local; girado a la derecha, su frente va hacia +X.
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(rig().root.quaternion);
    const deg = (Math.atan2(fwd.x, -fwd.z) * 180) / Math.PI;
    assert.ok(Math.abs(deg - want) < 8, `(${dx}, ${dz}): el cuerpo mira a ${deg.toFixed(0)}°, se esperaba ${want}°`);
  }
});

test('empujando, el pie apoya en la pisada; si la piedra lo lleva para atrás, al revés', () => {
  const w = setup();
  const B = () => (w.sb as unknown as { rig: { bones: Record<string, THREE.Bone> } }).rig.bones;
  for (const dz of [-1, 1]) { // mira a -Z: -1 avanza, +1 retrocede
    const s = standing(0, 0);
    s.phase = 'contact';
    s.pushing = true;
    s.bodyYaw = 0;
    const hist: number[][] = [];
    let checked = 0;
    for (let i = 0; i < 600; i++) {
      const dt = 1 / 60, moved = 0.35 * dt;
      const before = Math.floor(s.stepPhase / Math.PI);
      s.pos.z += dz * moved;
      s.stepPhase += (moved / 0.32) * Math.PI;
      w.cam.position.set(s.pos.x, EYE, s.pos.z);
      w.cam.updateMatrixWorld();
      w.sb.update(s, w.cam, w.rock, dt);
      w.sb.group.updateMatrixWorld(true);
      hist.push([B().foot_l.getWorldPosition(new THREE.Vector3()).y, B().foot_r.getWorldPosition(new THREE.Vector3()).y]);
      const step = Math.floor(s.stepPhase / Math.PI);
      if (i < 90 || step === before) continue;
      const f = step % 2 === 0 ? 0 : 1;
      const now = hist[hist.length - 1][f], earlier = hist[hist.length - 8][f];
      // Para atrás apoya de punta: el talón levantado, el tobillo más alto, y
      // baja apenas (que no esté subiendo).
      assert.ok(now < (dz > 0 ? 0.22 : 0.16) && earlier > now + (dz > 0 ? -0.002 : 0.01), `${dz < 0 ? 'avanzando' : 'retrocediendo'}: el pie no apoya en la pisada (${(earlier * 100).toFixed(0)} → ${(now * 100).toFixed(0)} cm)`);
      checked++;
    }
    assert.ok(checked > 4);
  }
});

test('erguido: corriendo no se tira adelante; en pendiente se inclina (subiendo adelante, bajando atrás)', () => {
  /** Inclinación del torso hacia adelante (°), de la cadera al cuello, y rebote de la cadera (cm). */
  function gait(speed: number, running: number, grade: number) {
    setTerrain({ heightAt: (_x: number, z: number) => -z * grade } as never); // mira a -Z: sube si grade > 0
    const w = setup();
    const s = standing(0, 0);
    s.running = running;
    const lean: number[] = [], hip: number[] = [];
    for (let i = 0; i < 240; i++) {
      const dt = 1 / 60;
      s.pos.z -= speed * dt;
      s.pos.y = -s.pos.z * grade;
      s.stepPhase += ((speed * dt) / (running ? 1.2 : 0.7)) * Math.PI;
      w.cam.position.set(s.pos.x, s.pos.y + EYE, s.pos.z);
      w.cam.updateMatrixWorld();
      w.sb.update(s, w.cam, w.rock, dt);
      if (i < 120) continue;
      w.sb.group.updateMatrixWorld(true);
      const B = (w.sb as unknown as { rig: { bones: Record<string, THREE.Bone> } }).rig.bones;
      const p = B.pelvis.getWorldPosition(new THREE.Vector3()), n = B.neck_01.getWorldPosition(new THREE.Vector3());
      lean.push((Math.atan2(p.z - n.z, n.y - p.y) * 180) / Math.PI); // adelante es -Z
      hip.push((p.y - s.pos.y) * 100);
    }
    setTerrain({ heightAt: () => 0 } as never);
    const avg = lean.reduce((a, b) => a + b) / lean.length;
    return { lean: avg, bounce: Math.max(...hip) - Math.min(...hip) };
  }
  const walk = gait(1.4, 0, 0), run = gait(3.5, 1, 0), up = gait(1.2, 0, 0.35), down = gait(1.4, 0, -0.35);
  assert.ok(Math.abs(walk.lean - 12) < 3, `caminando: ${walk.lean.toFixed(0)}°`);
  assert.ok(run.lean < 22, `corriendo se tira ${run.lean.toFixed(0)}° adelante`);
  assert.ok(run.bounce < 16, `corriendo la cadera rebota ${run.bounce.toFixed(0)} cm`);
  assert.ok(up.lean > walk.lean + 4, `subiendo: ${up.lean.toFixed(0)}° (en llano ${walk.lean.toFixed(0)}°)`);
  assert.ok(down.lean < walk.lean - 2, `bajando: ${down.lean.toFixed(0)}° (en llano ${walk.lean.toFixed(0)}°)`);
});

test('la cabeza mira con la cámara, derecha y estable: baja menos que la vista y no se bambolea', () => {
  for (const [pitch, look] of [[0, 0], [-0.9, 0], [0, 0.8]]) {
    for (const speed of [0, 1.4]) {
      const w = setup();
      const s = standing(0, pitch);
      s.lookYaw = look;
      const B = (w.sb as unknown as { rig: { bones: Record<string, THREE.Bone> } }).rig.bones;
      const rolls: number[] = [], pitches: number[] = [], faces: number[] = [];
      for (let i = 0; i < 200; i++) {
        const dt = 1 / 60;
        s.pos.z -= speed * dt; // camina a -Z aunque mire de costado (el cuerpo se gira)
        s.stepPhase += ((speed * dt) / 0.7) * Math.PI;
        w.cam.position.set(s.pos.x, EYE, s.pos.z);
        w.cam.updateMatrixWorld();
        w.sb.update(s, w.cam, w.rock, dt);
        if (i < 120) continue;
        w.sb.group.updateMatrixWorld(true);
        // Ejes de la cabeza: x izquierda, y arriba, z la cara.
        const q = B.Head.getWorldQuaternion(new THREE.Quaternion());
        const f = new THREE.Vector3(0, 0, 1).applyQuaternion(q), l = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
        rolls.push((Math.asin(-l.y) * 180) / Math.PI);
        pitches.push((Math.asin(f.y) * 180) / Math.PI);
        faces.push((Math.atan2(-f.x, -f.z) * 180) / Math.PI);
      }
      const tag = `mirando ${pitch}/${look}, a ${speed} m/s`;
      assert.ok(Math.max(...rolls.map(Math.abs)) < 2, `${tag}: la cabeza se ladea ${Math.max(...rolls.map(Math.abs)).toFixed(0)}°`);
      assert.ok(Math.abs(faces[0] - (look * 180) / Math.PI) < 4, `${tag}: la cara mira a ${faces[0].toFixed(0)}°`);
      const down = (-pitch * 180) / Math.PI;
      assert.ok(-pitches[0] < down * 0.7 + 5, `${tag}: la cabeza baja ${(-pitches[0]).toFixed(0)}° (la vista ${down.toFixed(0)}°)`);
    }
  }
});

test('parado y caminando, el cuerpo real: brazos al costado, espalda derecha', async () => {
  await MeshoptDecoder.ready;
  const load = async (f: string, meshopt = false) => {
    const b = fs.readFileSync(f);
    const l = new GLTFLoader();
    if (meshopt) l.setMeshoptDecoder(MeshoptDecoder);
    return l.parseAsync(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, '');
  };
  const w = setup(await load('public/models/character.glb'));
  const body = await load('public/models/body.glb', true);
  assert.ok(body.animations[0], 'body.glb trae su caminata');
  w.sb.useBody(body.scene, body.animations[0]);
  const at = (n: string) => {
    let r: THREE.Object3D | undefined;
    body.scene.traverse((o) => { if (o.name.replace(/_\d+$/, '') === n) r ??= o; });
    return r!.getWorldPosition(new THREE.Vector3());
  };
  const s = standing();
  const check = (what: string) => {
    const hip = at('pelvis'), neck = at('neck_01');
    // Mira a -Z: su izquierda es -X.
    assert.ok(hip.x - at('hand_l').x > 0.18 && at('hand_r').x - hip.x > 0.18, `${what}: las manos, al costado`);
    assert.ok(Math.atan2(Math.abs(neck.z - hip.z), neck.y - hip.y) < 0.2, `${what}: la espalda, derecha`);
  };
  run(w, s);
  check('parado');
  for (let i = 0; i < 12; i++) {
    for (let k = 0; k < 5; k++) {
      s.pos.z -= 1.4 / 60;
      s.stepPhase += (1.4 / 60 / 0.7) * Math.PI;
      run(w, s, 1);
    }
    if (i > 5) check('caminando');
  }
});

/** Cuánto va el torso hacia adelante (rad; mirando a -Z). */
function torso(w: ReturnType<typeof setup>): number {
  const bone = (n: string) => w.sb.group.getObjectByName(n)!.getWorldPosition(new THREE.Vector3());
  const d = bone('neck_01').sub(bone('pelvis'));
  return Math.atan2(-d.z, d.y);
}

test('reteniéndola en bajada, la sombra va con el peso atrás, no echada encima de la piedra', () => {
  const lean = (brake: number) => {
    const w = setup(), s = standing();
    s.phase = 'contact';
    s.bodyYaw = 0;
    s.brake = brake;
    run(w, s);
    return torso(w);
  };
  const push = lean(0), hold = lean(1);
  assert.ok(push > 0.1, `empujando, hacia adelante: ${push.toFixed(2)}`);
  assert.ok(hold < -0.05, `reteniendo, hacia atrás: ${hold.toFixed(2)}`);
});

test('al írsele la piedra con envión, la sombra da los pasos (quieta, patinaba)', () => {
  const w = setup(), s = standing();
  s.phase = 'slipping';
  let apart = 0;
  for (let i = 0; i < 60; i++) {
    s.pos.z -= 1 / 60;
    s.stepPhase += (1 / 60 / 0.7) * Math.PI;
    run(w, s, 1);
    const f = (n: string) => w.sb.group.getObjectByName(n)!.getWorldPosition(new THREE.Vector3()).z;
    apart = Math.max(apart, Math.abs(f('foot_l') - f('foot_r')));
  }
  assert.ok(apart > 0.3, `los pies se abren: ${apart.toFixed(2)} m`);
});

test('la carrera entra de a poco (la sacada, con todo el braceo, después de 5 s), y trabado no corre en el lugar', () => {
  const w = setup();
  const s = standing(0, 0);
  const sb = w.sb as unknown as { weights: Record<string, number>; runFull: number };
  const dt = 1 / 60;
  const at: (Record<string, number> & { full: number })[] = [];
  for (let i = 0; i < 60 * 10; i++) {
    const t = i * dt;
    if (t >= 1) s.running += (1 - s.running) * (1 - Math.exp(-dt * 3)); // como walk.ts
    const v = t >= 9 ? 0.15 : 1.4 + 2.1 * s.running;
    s.pos.z -= v * dt;
    s.stepPhase += ((v * dt) / (0.7 + 0.5 * s.running)) * Math.PI;
    w.cam.position.set(s.pos.x, EYE, s.pos.z);
    w.cam.updateMatrixWorld();
    w.sb.update(s, w.cam, w.rock, dt);
    at[i] = { ...sb.weights, full: sb.runFull };
  }
  const run = (i: number) => at[i].jog + at[i].sprint;
  const sec = (t: number) => Math.round((1 + t) * 60); // t s después de apretar
  // Medio segundo después de apretar, todavía camina (ya va a 3 m/s).
  assert.ok(run(sec(0.5)) < 0.1, `a 0,5 s ya corre: ${run(sec(0.5)).toFixed(2)}`);
  // Al segundo, trote; a los tres, trote con los brazos tranquilos, sin sprint.
  assert.ok(run(sec(1)) > 0.1 && at[sec(1)].sprint < 0.05, `al segundo: trote ${at[sec(1)].jog.toFixed(2)}, sprint ${at[sec(1)].sprint.toFixed(2)}`);
  assert.ok(at[sec(3)].sprint < 0.05 && at[sec(3)].full < 0.05, `a los 3 s: sprint ${at[sec(3)].sprint.toFixed(2)}, braceo ${at[sec(3)].full.toFixed(2)}`);
  // Pasados los 5 s sin parar, la carrera sacada.
  assert.ok(at[sec(7)].sprint > 0.3 && at[sec(7)].full > 0.95, `a los 7 s: sprint ${at[sec(7)].sprint.toFixed(2)}, braceo ${at[sec(7)].full.toFixed(2)}`);
  // Trabado, en menos de un segundo ya no corre.
  assert.ok(run(sec(8.75)) < 0.05, `trabado sigue corriendo: ${run(sec(8.75)).toFixed(2)}`);
});
