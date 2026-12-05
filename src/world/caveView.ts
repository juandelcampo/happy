// La gruta (dónde: mountain.ts CAVE). Un modelo de cueva metido en la pared
// del rellano: la montaña la tapa (el terreno que cae adentro no se dibuja,
// terrainMesh.ts) y solo asoma la boca, como una abertura natural. La piedra
// del modelo toma el color de la pared donde está.

import * as THREE from 'three';
import { loadProp } from './props.ts';
import { slabModel } from './scene.ts';
import { groundSlope, terrain } from './terrain.ts';

/** Escala del modelo (viene de 4,6 × 3,5 × 11,8 m). */
const SCALE = 1.5;
/** Medidas del modelo sin escalar (centrado en x/z, apoyado en y = 0): dónde está la boca y a qué altura el piso de adentro. */
const MOUTH_Z = -5.88;
const FLOOR_Y = 0.116;

export function buildCave(): THREE.Group | null {
  const c = terrain().cave;
  if (!c || !c.len) return null;
  const group = new THREE.Group();
  group.name = 'cueva';
  // Plano: el labio delgado de la boca del modelo no se dibuja (lo tapan las lajas).
  const cut = new THREE.Plane(new THREE.Vector3(c.nx, 0, c.nz), -(c.nx * c.x + c.nz * c.z) - 0.6);
  void loadProp('cave').then((model) => {
    const obj = model.clone(true);
    // El gris del modelo, teñido con el color de la pared (con su mismo brillo).
    const rgb: [number, number, number] = [0, 0, 0];
    const sx = c.x + c.nx * 2, sz = c.z + c.nz * 2;
    terrain().colorAt(sx, sz, Math.max(35, groundSlope(sx, sz).deg), rgb);
    const lum = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2] || 1;
    const tint = new THREE.Color().setRGB(rgb[0] / lum, rgb[1] / lum, rgb[2] / lum, THREE.LinearSRGBColorSpace).multiplyScalar(0.9);
    obj.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const mat = (m.material as THREE.MeshStandardMaterial).clone();
      mat.color.multiply(tint);
      // Lo de adelante de la boca no se dibuja: el borde lo hace la montaña.
      mat.clippingPlanes = [cut];
      mat.clipShadows = true;
      m.material = mat;
      m.castShadow = m.receiveShadow = true;
    });
    obj.scale.setScalar(SCALE);
    // +Z del modelo hacia adentro de la montaña; la boca en (c.x, c.z).
    obj.rotation.y = Math.atan2(c.nx, c.nz);
    obj.position.set(c.x - c.nx * MOUTH_Z * SCALE, c.y - FLOOR_Y * SCALE, c.z - c.nz * MOUTH_Z * SCALE);
    obj.updateMatrixWorld(true);
    group.add(obj);
  });
  // Lajas que enmarcan la boca (las mismas de la ruta): tapan el canto del
  // modelo y el escalón del terreno, como la roca partida de una entrada.
  // [u (de costado), v (hacia adentro), y, escala x/y/z, giro y, giro z]
  const FRAME: [number, number, number, number, number, number, number, number][] = [
    [0.5, 1.9, 5.0, 3.9, 1.5, 2.3, 0.35, 0.16], // la roca de arriba, metida en la pared
    [-1.6, 1.5, 5.6, 1.7, 1.2, 1.6, -0.6, -0.3],
    [-3.7, 0.5, 1.9, 1.5, 2.7, 1.9, 0.3, -0.12], // jamba izquierda
    [3.6, 0.7, 1.6, 1.35, 2.3, 1.7, -0.25, 0.1], // jamba derecha
    [-2.4, 1.2, 3.9, 1.5, 1.1, 1.4, 0.9, 0.5], // esquina de arriba
    [2.9, -2.1, 0.25, 0.9, 0.45, 0.75, 0.6, 0], // un pedazo caído
  ];
  void slabModel().then(({ geometry, material }) => {
    for (const [u, v, y, sx, sy, sz, ry, rz] of FRAME) {
      const m = new THREE.Mesh(geometry, material);
      m.scale.set(sx, sy, sz);
      m.position.set(c.x + c.tx * u + c.nx * v, c.y + y, c.z + c.tz * u + c.nz * v);
      m.rotation.set(0, Math.atan2(c.nx, c.nz) + ry, rz, 'YXZ');
      m.castShadow = m.receiveShadow = true;
      group.add(m);
    }
  });
  return group;
}
