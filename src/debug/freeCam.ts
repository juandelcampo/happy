// Cámara libre (F3, solo en desarrollo): se separa del cuerpo para mirar la
// montaña, las sombras o la piedra desde afuera. El mundo sigue andando,
// pero el jugador no recibe controles.
//
// Mouse mira · WASD se mueve hacia donde mira · Espacio / Q sube y baja ·
// Shift rápido · Alt lento.

import * as THREE from 'three';
import type { Input } from '../input.ts';

export class FreeCam {
  on = false;
  private pos = new THREE.Vector3();
  private yaw = 0;
  private pitch = 0;
  private euler = new THREE.Euler(0, 0, 0, 'YXZ');
  private v = new THREE.Vector3();

  toggle(camera: THREE.Camera): void {
    this.on = !this.on;
    if (!this.on) return;
    // Arranca exactamente donde estaba la vista.
    camera.getWorldPosition(this.pos);
    this.euler.setFromQuaternion(camera.getWorldQuaternion(new THREE.Quaternion()), 'YXZ');
    this.yaw = this.euler.y;
    this.pitch = this.euler.x;
  }

  /** Para las pruebas: prende la cámara libre en `pos` mirando a `target`. */
  place(pos: THREE.Vector3, target: THREE.Vector3): void {
    this.on = true;
    this.pos.copy(pos);
    const d = this.v.subVectors(target, pos);
    this.yaw = Math.atan2(-d.x, -d.z);
    this.pitch = Math.atan2(d.y, Math.hypot(d.x, d.z));
  }

  /** Después de ubicar la cámara del jugador: la pisa. dt real, sin escala. */
  update(camera: THREE.Camera, input: Input, dt: number): void {
    if (!this.on) return;
    this.yaw -= input.mouseDX * 0.0025;
    this.pitch = Math.max(-1.55, Math.min(1.55, this.pitch - input.mouseDY * 0.0025));
    this.euler.set(this.pitch, this.yaw, 0, 'YXZ');

    const k = (c: string) => (input.isDown(c) ? 1 : 0);
    const fwd = k('KeyW') + k('ArrowUp') - k('KeyS') - k('ArrowDown');
    const side = k('KeyD') + k('ArrowRight') - k('KeyA') - k('ArrowLeft');
    const up = k('Space') - k('KeyQ');
    const fast = input.isDown('ShiftLeft') || input.isDown('ShiftRight');
    const slow = input.isDown('AltLeft') || input.isDown('AltRight');
    const speed = fast ? 40 : slow ? 1.5 : 8; // m/s

    this.v.set(side, 0, -fwd).applyEuler(this.euler);
    this.v.y += up;
    if (this.v.lengthSq() > 0) this.pos.addScaledVector(this.v.normalize(), speed * dt);

    camera.position.copy(this.pos);
    camera.quaternion.setFromEuler(this.euler);
    camera.updateMatrixWorld();
  }
}
