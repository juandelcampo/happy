// El dibujo de las rocas del camino (dónde y con qué chocan: rocks.ts). Cada
// forma se dibuja de una vez para todas sus copias, y solo las de cerca.
//
// Son escaneos de playa, de colores distintos: de su textura queda el dibujo
// (grietas, manchas) y un resto de su color; el tono lo pone la roca de la
// montaña en ese lugar. Al pie se funden con el suelo, arriba juntan nieve y
// con la lluvia se oscurecen.

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { BEACH_ROCKS } from './beachRocks.gen.ts';
import { cliffTextures } from './props.ts';
import { type RockBody, rockBodies } from './rocks.ts';
import { groundSlope, heightAt, terrain } from './terrain.ts';

/** m: más lejos, la niebla ya las tapó. */
const FAR = 230;
/** m que camina la cámara antes de volver a elegir cuáles se dibujan. */
const MOVE = 10;
/** Cuánto queda del color del escaneo (0: solo el de la montaña). */
const OWN = 0.45;
/** m que abarca una repetición de la roca de las paredes: el grano fino, que el escaneo agrandado no tiene. */
const GRAIN = 3.2;

interface Kind {
  mesh: THREE.InstancedMesh;
  list: { b: RockBody; m: THREE.Matrix4; tone: number[]; base: number[]; plane: number[] }[];
}

export class RocksView {
  readonly group = new THREE.Group();
  private kinds: Kind[] = [];
  private last = new THREE.Vector3(Infinity, 0, 0);
  private wet = { value: 0 };

  constructor() {
    const bodies = rockBodies();
    if (!bodies.length) return;
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    for (const pack of new Set(bodies.map((b) => BEACH_ROCKS[b.place[2]].pack)))
      loader.loadAsync(`${import.meta.env.BASE_URL}models/props/beachRocks${pack}.glb`)
        .then((g) => this.add(pack, g.scene, bodies))
        .catch((e) => console.warn(`rocas ${pack}:`, e));
  }

  private add(pack: number, scene: THREE.Group, bodies: RockBody[]): void {
    scene.updateMatrixWorld(true);
    let mat: THREE.MeshStandardMaterial | null = null;
    scene.traverse((o) => {
      const src = o as THREE.Mesh;
      if (!src.isMesh) return;
      const part = Number(/roca(\d+)/.exec(`${src.name} ${src.parent?.name ?? ''}`)?.[1]);
      const id = BEACH_ROCKS.findIndex((r) => r.pack === pack && r.part === part);
      const mine = bodies.filter((b) => b.place[2] === id);
      if (!mine.length) return;
      mat ??= this.material(src.material as THREE.MeshStandardMaterial);
      const geo = plain(src);
      const mesh = new THREE.InstancedMesh(geo, mat, mine.length);
      for (const [k, n] of [['aTone', 4], ['aBase', 3], ['aPlane', 4], ['aAvg', 3]] as const)
        geo.setAttribute(k, new THREE.InstancedBufferAttribute(new Float32Array(mine.length * n), n));
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.frustumCulled = false; // repartidas por toda la montaña
      mesh.visible = false;
      this.group.add(mesh);
      this.kinds.push({ mesh, list: mine.map((b) => look(b, id)) });
    });
    this.last.set(Infinity, 0, 0);
  }

  private material(src: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
    const mat = new THREE.MeshStandardMaterial({ map: src.map, normalMap: src.normalMap, roughness: 0.95, metalness: 0 });
    for (const t of [mat.map, mat.normalMap]) if (t) t.anisotropy = 8;
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.rockWet = this.wet;
      sh.uniforms.cliffMap = { value: cliffTextures().map };
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>
          attribute vec4 aTone; attribute vec3 aBase; attribute vec4 aPlane; attribute vec3 aAvg;
          varying vec4 vTone; varying vec3 vBase; varying vec3 vAvg; varying vec3 vRockP; varying float vOff; varying float vUpN; varying vec3 vRockN;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          vTone = aTone; vBase = aBase; vAvg = aAvg;
          vRockP = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
          vOff = dot(aPlane.xyz, vRockP) - aPlane.w;
          vRockN = normalize(mat3(instanceMatrix) * objectNormal);
          vUpN = vRockN.y;`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
          uniform float rockWet;
          uniform sampler2D cliffMap;
          varying vec3 vRockN;
          float rkGrain = 0.0;
          varying vec4 vTone; varying vec3 vBase; varying vec3 vAvg; varying vec3 vRockP; varying float vOff; varying float vUpN;
          float rkHash(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
          float rkNoise(vec3 p) {
            vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
            return mix(mix(mix(rkHash(i), rkHash(i + vec3(1, 0, 0)), f.x), mix(rkHash(i + vec3(0, 1, 0)), rkHash(i + vec3(1, 1, 0)), f.x), f.y),
                       mix(mix(rkHash(i + vec3(0, 0, 1)), rkHash(i + vec3(1, 0, 1)), f.x), mix(rkHash(i + vec3(0, 1, 1)), rkHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
          }`)
        .replace('#include <map_fragment>', `
          {
            const vec3 W = vec3(0.2126, 0.7152, 0.0722);
            vec3 own = texture2D(map, vMapUv).rgb;
            float lum = dot(own, W) / max(0.01, dot(vAvg, W));
            float toneL = dot(vTone.rgb, W);
            // Su claro y oscuro, en el tono de acá, con un resto de su color.
            vec3 tint = mix(vTone.rgb * lum, own / max(0.01, dot(vAvg, W)) * toneL, ${OWN.toFixed(2)});
            // El grano, proyectado de los tres lados; de lejos se apaga solo (mipmaps).
            vec3 gw = pow(abs(vRockN) + 1e-3, vec3(4.0));
            gw /= gw.x + gw.y + gw.z;
            vec3 gp = vRockP / ${GRAIN.toFixed(1)};
            float gr = dot(texture2D(cliffMap, gp.zy).rgb * gw.x + texture2D(cliffMap, gp.xz).rgb * gw.y + texture2D(cliffMap, gp.xy).rgb * gw.z, W) / 0.235;
            rkGrain = clamp(gr, 0.3, 1.8);
            tint *= mix(1.0, rkGrain, 0.75);
            float n = rkNoise(vRockP * 2.3) * 0.6 + rkNoise(vRockP * 7.1) * 0.4;
            tint *= 1.0 - 0.38 * rockWet;
            // El pie: la tierra que se le junta.
            tint = mix(vBase * (1.0 - 0.38 * rockWet) * (0.75 + 0.25 * lum), tint, smoothstep(0.02, 0.42, vOff + (n - 0.5) * 0.35));
            // La arena que se les junta en lo plano (menos donde ya hay nieve).
            tint = mix(tint, vBase * (1.0 - 0.38 * rockWet) * (0.7 + 0.3 * rkGrain), 0.7 * (1.0 - vTone.a) * smoothstep(0.62, 0.95, vUpN + (n - 0.5) * 0.45));
            // Arriba, la nieve posada.
            tint = mix(tint, vec3(0.74, 0.78, 0.84), vTone.a * smoothstep(0.5, 0.78, vUpN + (n - 0.5) * 0.5));
            diffuseColor.rgb *= tint;
          }`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          {
            // El relieve del grano.
            vec3 px = dFdx(-vViewPosition), py = dFdy(-vViewPosition);
            vec3 r1 = cross(py, normal), r2 = cross(normal, px);
            float det = dot(px, r1);
            vec3 gg = sign(det) * (dFdx(rkGrain) * r1 + dFdy(rkGrain) * r2) * 0.035;
            normal = normalize(abs(det) * normal - gg);
          }`)
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor *= 1.0 - 0.45 * rockWet;');
    };
    return mat;
  }

  /** Por cuadro. `wet`: 0..1, mojado. */
  update(cam: THREE.Vector3, wet: number): void {
    this.wet.value = wet;
    if (this.last.distanceToSquared(cam) < MOVE * MOVE) return;
    this.last.copy(cam);
    for (const { mesh, list } of this.kinds) {
      const g = mesh.geometry;
      let n = 0;
      for (const it of list) {
        // Las chicas, solo de cerca: de lejos son un punto.
        if (Math.hypot(it.b.x - cam.x, it.b.z - cam.z) > Math.min(FAR, 35 + it.b.r * 75)) continue;
        mesh.setMatrixAt(n, it.m);
        (g.attributes.aTone as THREE.BufferAttribute).set(it.tone, n * 4);
        (g.attributes.aBase as THREE.BufferAttribute).set(it.base, n * 3);
        (g.attributes.aPlane as THREE.BufferAttribute).set(it.plane, n * 4);
        (g.attributes.aAvg as THREE.BufferAttribute).set(BEACH_ROCKS[it.b.place[2]].avg, n * 3);
        n++;
      }
      mesh.count = n;
      mesh.visible = n > 0;
      mesh.instanceMatrix.needsUpdate = true;
      for (const k of ['aTone', 'aBase', 'aPlane', 'aAvg']) g.attributes[k].needsUpdate = true;
    }
  }
}

/** La malla en metros y en números comunes (viene comprimida, con la escala en el nodo). */
function plain(src: THREE.Mesh): THREE.BufferGeometry {
  const out = new THREE.BufferGeometry(), v = new THREE.Vector3(), N = new THREE.Matrix3().getNormalMatrix(src.matrixWorld);
  const { position, normal, uv } = src.geometry.attributes;
  const P = new Float32Array(position.count * 3), Q = new Float32Array(position.count * 3), U = new Float32Array(position.count * 2);
  for (let i = 0; i < position.count; i++) {
    v.fromBufferAttribute(position, i).applyMatrix4(src.matrixWorld).toArray(P, i * 3);
    v.fromBufferAttribute(normal, i).applyMatrix3(N).normalize().toArray(Q, i * 3);
    U[i * 2] = uv.getX(i);
    U[i * 2 + 1] = uv.getY(i);
  }
  out.setAttribute('position', new THREE.BufferAttribute(P, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(Q, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(U, 2));
  out.setIndex(src.geometry.index);
  return out;
}

/** Dónde va una, y los colores de ese lugar. */
function look(b: RockBody, id: number): Kind['list'][number] {
  const T = terrain(), s = b.place[3];
  const m = new THREE.Matrix4().compose(new THREE.Vector3(b.x, b.y, b.z), new THREE.Quaternion(b.q.x, b.q.y, b.q.z, b.q.w), new THREE.Vector3(s, s, s));
  const g = groundSlope(b.x, b.z, Math.max(1, b.r * 0.6));
  const rock: [number, number, number] = [0, 0, 0], base: [number, number, number] = [0, 0, 0];
  T.colorAt(b.x, b.z, 70, rock, b.y);
  T.colorAt(b.x, b.z, g.deg, base, b.y);
  // No todas iguales: unas más claras, otras más oscuras.
  // Entre la roca de las paredes y el suelo: solas, quedaban negras contra la arena.
  for (let j = 0; j < 3; j++) rock[j] += (base[j] - rock[j]) * 0.35;
  const k = 1.05 + 0.3 * Math.abs(Math.sin(b.x * 12.9898 + b.z * 78.233 + id));
  const t = (g.deg * Math.PI) / 180, n = [g.downX * Math.sin(t), Math.cos(t), g.downZ * Math.sin(t)];
  return {
    b, m,
    tone: [rock[0] * k, rock[1] * k, rock[2] * k, T.snowAt?.(b.x, b.z, 0) ?? 0],
    base,
    plane: [...n, n[0] * b.x + n[1] * heightAt(b.x, b.z) + n[2] * b.z],
  };
}
