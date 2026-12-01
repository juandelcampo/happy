// La sombra del personaje (player/shadowBody.ts): su propio mapa nítido,
// combinado con el del sol; los pies fuera de cuadro al mirar abajo; y la
// silueta (sin el brazo detrás de la espalda que de perfil parecía un culo).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { before, test } from 'node:test';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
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
});

test('el cuerpo solo está en su capa: ni se ve ni entra al mapa del sol', () => {
  const { sb } = setup();
  let n = 0;
  sb.group.traverse((o) => {
    if (!(o as THREE.Mesh).isMesh) return;
    n++;
    assert.equal(o.layers.mask, 1 << BODY_LAYER, `${o.name || o.type} en otra capa`);
  });
  assert.ok(n > 40, `pocas mallas (${n}): falta la silueta (pelo, barba, volúmenes)`);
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
