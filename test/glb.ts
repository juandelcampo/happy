// Los modelos (GLB) sin navegador, para las pruebas.
import fs from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { ROCK_MODEL } from '../src/world/rockModel.ts';

/** Lee un GLB sin sus texturas (en Node no hay con qué decodificar imágenes). */
export async function loadGlb(path: string): Promise<THREE.Object3D> {
  const b = fs.readFileSync(path);
  const jsonLen = b.readUInt32LE(12);
  const j = JSON.parse(b.subarray(20, 20 + jsonLen).toString());
  delete j.images;
  delete j.textures;
  delete j.samplers;
  for (const m of j.materials ?? []) {
    const pbr = m.pbrMetallicRoughness ?? {};
    delete pbr.baseColorTexture;
    delete pbr.metallicRoughnessTexture;
    delete m.normalTexture;
    delete m.occlusionTexture;
    delete m.emissiveTexture;
  }
  let json = Buffer.from(JSON.stringify(j));
  json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
  const rest = b.subarray(20 + jsonLen);
  const head = Buffer.alloc(20);
  head.writeUInt32LE(0x46546c67, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(20 + json.length + rest.length, 8);
  head.writeUInt32LE(json.length, 12);
  head.writeUInt32LE(0x4e4f534a, 16);
  const glb = Buffer.concat([head, json, rest]);
  const ab = glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength);
  const gltf = await new GLTFLoader().parseAsync(ab, '');
  return gltf.scene;
}

/** La piedra como en scene.ts: la malla del GLB centrada y escalada. */
export async function loadRock(): Promise<THREE.Mesh> {
  const scene = await loadGlb('public/models/rock.glb');
  scene.updateMatrixWorld(true);
  let src: THREE.Mesh | null = null;
  scene.traverse((o) => {
    if (!src && (o as THREE.Mesh).isMesh) src = o as THREE.Mesh;
  });
  const mesh = src as unknown as THREE.Mesh;
  const [cx, cy, cz] = ROCK_MODEL.center;
  const g = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
  g.translate(-cx, -cy, -cz);
  g.applyMatrix4(new THREE.Matrix4().makeScale(...ROCK_MODEL.scale));
  g.computeBoundingSphere();
  g.computeBoundingBox();
  return new THREE.Mesh(g, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
}
