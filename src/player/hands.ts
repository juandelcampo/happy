// Las manos. Un rayo por mano busca la superficie real de la piedra y ahí
// se ubica una palma guía (invisible una vez cargado el modelo). Los brazos
// con esqueleto (armRig.ts) llevan la muñeca hasta esa palma.
// Mientras el modelo carga, se ven las manos simples de geometría básica.

import * as THREE from 'three';
import { ArmRig, type HandTarget } from './armRig.ts';
import { type PlayerState, clamp, lerp, smoothstep } from './state.ts';

/** Punto medio entre los hombros, respecto de los ojos (m). */
const SHOULDERS = new THREE.Vector3(0, -0.27, 0.03);

interface Hand {
  root: THREE.Group;
  palm: THREE.Group;
  forearm: THREE.Mesh;
  fingers: THREE.Mesh[];
  side: number; // -1 izquierda, 1 derecha
  depth: number; // distancia actual a la piedra
  /** Normal de la superficie donde apoya, en espacio de cámara (suavizada). */
  normal: THREE.Vector3;
  offX: number;
  offY: number;
}

export class Hands {
  readonly group = new THREE.Group();
  private hands: Hand[] = [];
  private ray = new THREE.Raycaster();
  private open = 0; // 0 apoyadas, 1 abiertas de golpe
  private lowered = 0; // 0 a la vista, 1 abajo fuera de cuadro
  private skin: THREE.MeshStandardMaterial;
  private tmpQ = new THREE.Quaternion();
  private tmpN = new THREE.Vector3();
  private tmpF = new THREE.Vector3();
  private rig: ArmRig | null = null;
  private targets: HandTarget[] = [0, 1].map(() => ({
    palm: new THREE.Vector3(),
    fingers: new THREE.Vector3(),
    facing: new THREE.Vector3(),
    pole: new THREE.Vector3(),
    curl: 0,
  }));

  constructor() {
    this.skin = new THREE.MeshStandardMaterial({ color: 0x9a6a4c, roughness: 0.75, metalness: 0 });
    for (const side of [-1, 1]) this.hands.push(this.buildHand(side));
    this.ray.far = 2.5;
    ArmRig.load(`${import.meta.env.BASE_URL}models/arms.glb`)
      .then((rig) => {
        this.rig = rig;
        rig.placeShoulders(SHOULDERS);
        this.group.add(rig.root);
        for (const h of this.hands) for (const c of h.palm.children) c.visible = false;
      })
      .catch((e) => console.warn('No se pudieron cargar los brazos; quedan las manos simples.', e));
  }

  private buildHand(side: number): Hand {
    const root = new THREE.Group();
    const palm = new THREE.Group();
    root.add(palm);
    // Palma: caja achatada, mirando hacia adelante (-Z).
    const palmMesh = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.1, 0.03), this.skin);
    palm.add(palmMesh);
    // Dedos
    const fingers: THREE.Mesh[] = [];
    const fGeo = new THREE.BoxGeometry(0.017, 0.075, 0.02);
    for (let i = 0; i < 4; i++) {
      const f = new THREE.Mesh(fGeo, this.skin);
      f.position.set((i - 1.5) * 0.021, 0.085, -0.004);
      palm.add(f);
      fingers.push(f);
    }
    const thumb = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.06, 0.022), this.skin);
    thumb.position.set(-side * 0.052, 0.0, -0.004);
    thumb.rotation.z = side * 0.9;
    palm.add(thumb);
    // Antebrazo: cilindro que va desde la muñeca hacia atrás y abajo.
    const forearm = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.045, 0.42, 8), this.skin);
    // Del puño hacia atrás y abajo, hacia el codo.
    forearm.rotation.x = Math.PI / 2 + 0.55;
    forearm.position.set(side * 0.015, -0.11, 0.17);
    palm.add(forearm);
    for (const m of [palmMesh, forearm, thumb, ...fingers]) {
      m.castShadow = false;
      m.receiveShadow = false;
    }
    root.scale.setScalar(1.25);
    this.group.add(root);
    return { root, palm, forearm, fingers, side, depth: 0.45, normal: new THREE.Vector3(0, 0, 1), offX: 0, offY: 0 };
  }

  /**
   * Coloca las manos en espacio de cámara. `rock` es la malla de la piedra,
   * para apoyar las palmas sobre su superficie.
   */
  update(cam: THREE.Camera, s: PlayerState, rock: THREE.Object3D, dt: number, time: number): void {
    const contact = s.phase === 'contact' || s.phase === 'engaging';
    const targetOpen = s.phase === 'slipping' ? 1 : 0;
    this.open += (targetOpen - this.open) * (1 - Math.exp(-dt * (targetOpen ? 14 : 3)));
    const targetLow = contact && !s.freeLook ? 0 : s.phase === 'slipping' ? 0.2 : 1;
    this.lowered += (targetLow - this.lowered) * (1 - Math.exp(-dt * (targetLow > this.lowered ? 2.5 : 4)));

    const tension = s.pushing ? 1 : 0.3;
    const ra = s.braceAnim;
    // Afirmarse: las manos se hunden en la piedra.
    const braceIn = ra > 0 ? -Math.sin((1 - ra) * Math.PI) * 0.04 : 0;
    const coldShake = smoothstep(0.7, 1, s.fatigue) * 0.004;

    this.group.position.copy(cam.position);
    this.group.quaternion.copy(cam.quaternion);
    this.group.updateMatrixWorld();

    for (const h of this.hands) {
      // Posición base en espacio de cámara
      let x = h.side * lerp(0.19, 0.15, tension);
      let y = lerp(-0.17, -0.12, tension);
      // Las manos van donde las pone el mouse; la del lado que cae, más baja.
      if (contact) {
        x += s.hands * 0.07;
        y -= h.side * s.lean * 0.04 + Math.abs(s.lean) * 0.02;
      }
      // Abrirse de golpe
      x += h.side * this.open * 0.28;
      y -= this.open * 0.05;
      // Bajadas fuera de cuadro al caminar
      y -= this.lowered * 0.5;
      // Temblor (cansancio general y, con clics, la carga de ese brazo)
      const grip = h.side < 0 ? s.gripL : s.gripR;
      const armShake = smoothstep(0.45, 1, h.side < 0 ? s.strainL : s.strainR) * 0.006 * (0.3 + grip);
      x += Math.sin(time * 33 + h.side) * coldShake + Math.sin(time * 41 + h.side * 2) * armShake;
      y += Math.sin(time * 27 - h.side) * coldShake + Math.sin(time * 37 - h.side) * armShake;

      // Profundidad: hasta la superficie de la piedra si está a la vista.
      let depth = 0.5;
      this.tmpN.set(0, 0, 1);
      if (contact && this.lowered < 0.5) {
        const origin = cam.position;
        const dir = new THREE.Vector3(x * 1.1, y * 1.1, -1).normalize().applyQuaternion(cam.quaternion);
        this.ray.set(origin, dir);
        const hit = this.ray.intersectObject(rock, false)[0];
        if (hit) {
          depth = clamp(hit.distance - 0.02, 0.3, 0.75);
          // Normal de la cara tocada, llevada a espacio de cámara.
          if (hit.face) {
            this.tmpN.copy(hit.face.normal).transformDirection(rock.matrixWorld);
            this.tmpN.applyQuaternion(this.tmpQ.copy(cam.quaternion).invert());
            if (this.tmpN.z < 0.2) this.tmpN.set(0, 0, 1); // cara de canto: no apoyar ahí
          }
        }
      }
      // La piedra es facetada: suavizar para que la mano no salte de cara en cara.
      h.normal.lerp(this.tmpN, 1 - Math.exp(-dt * 8)).normalize();
      // La mano que aprieta se hunde en la piedra.
      depth += braceIn + this.open * 0.15 - grip * 0.035;
      h.depth += (depth - h.depth) * (1 - Math.exp(-dt * 18));

      h.root.position.set(x, y, -h.depth);
      // Palmas apoyadas: dedos hacia arriba, un poco hacia afuera.
      h.palm.rotation.set(-0.25 - tension * 0.1 + this.open * 0.6, 0, -h.side * (0.25 + this.open * 0.5));
      // Dedos: abiertos al empujar, flojos al descansar.
      for (let i = 0; i < h.fingers.length; i++) {
        const f = h.fingers[i];
        f.rotation.z = (i - 1.5) * 0.08 * (0.5 + tension);
        f.rotation.x = lerp(-0.35, 0.05, tension) - this.open * 0.3;
      }
    }

    // Enrojecimiento con el cansancio (efecto de material, sin animar).
    const red = smoothstep(0.5, 1, s.fatigue);
    this.skin.color.setRGB(lerp(0.6, 0.72, red), lerp(0.42, 0.36, red), lerp(0.3, 0.28, red));

    if (this.rig) {
      this.group.updateMatrixWorld(true);
      const q = this.group.quaternion;
      // Dedos: casi rectos apoyados al empujar, flojos al descansar,
      // estirados de golpe cuando se escapa.
      const curl = lerp(0.4, -0.03, tension) - this.open * 0.1;
      for (let i = 0; i < 2; i++) {
        const h = this.hands[i];
        const t = this.targets[i];
        h.palm.getWorldPosition(t.palm);
        h.palm.getWorldQuaternion(this.tmpQ);
        t.fingers.set(0, 1, 0).applyQuaternion(this.tmpQ);
        t.facing.set(0, 0, -1).applyQuaternion(this.tmpQ);
        // Apoyadas, la palma copia la superficie de la piedra: mira hacia
        // adentro de ella y los dedos siguen el plano tangente, sin hundirse.
        const press = (1 - this.open) * (1 - this.lowered);
        this.tmpF.copy(h.normal).negate().applyQuaternion(q);
        t.facing.lerp(this.tmpF, press).normalize();
        t.fingers.addScaledVector(t.facing, -t.fingers.dot(t.facing)).normalize();
        // El codo, abajo y hacia afuera.
        t.pole.set(h.side * 0.8, -1, 0.2).applyQuaternion(q);
        t.curl = curl;
      }
      this.rig.solve(this.targets);
      this.rig.setTint(1, lerp(1, 0.86, red), lerp(1, 0.84, red));
    }
    this.group.visible = this.lowered < 0.98;
  }
}
