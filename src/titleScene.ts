// La escena del título: sobre el mar de nubes, en el rellano 14, al
// atardecer. Una piedra igual a la del juego (solo para mirar: la de verdad
// sigue en la base) recortada contra el sol, y la cámara de espaldas a la
// montaña: la cima no se ve, es para el final.
//
// main.ts la usa mientras está el título: pisa la cámara, la hora y esconde
// los brazos y el cuerpo de la sombra.

import * as THREE from 'three';
import type { TerrainDef } from './world/terrain.ts';
import { heightAt } from './world/terrain.ts';

/** Hora del título (sky.ts): el sol a un par de grados sobre las nubes. */
export const TITLE_TIME = 0.7;
/** Rellano (0-based) sobre las nubes. */
const LANDING = 13;

export class TitleScene {
  /** false si la montaña no tiene ese rellano (la rampa de pruebas). */
  readonly ok: boolean;
  private rock: THREE.Mesh;
  private at = new THREE.Vector3();
  /** Hacia afuera de la montaña (xz), girado hacia el sol. */
  private out = new THREE.Vector2();
  private look = new THREE.Vector3();

  constructor(
    scene: THREE.Scene,
    private realRock: THREE.Mesh,
    T: TerrainDef,
    rockLift: number,
  ) {
    const l = T.landings[LANDING];
    this.ok = !!l && !!T.summit;
    this.rock = new THREE.Mesh(realRock.geometry, realRock.material);
    this.rock.castShadow = this.rock.receiveShadow = true;
    this.rock.visible = false;
    scene.add(this.rock);
    if (!this.ok) return;
    const ox = l.x - T.summit!.x, oz = l.z - T.summit!.z;
    const len = Math.hypot(ox, oz);
    // Girado 0,8 rad: así el sol del atardecer queda en cuadro y la ladera
    // no tapa.
    const a = Math.atan2(oz / len, ox / len) + 0.8;
    this.out.set(Math.cos(a), Math.sin(a));
    this.at.set(l.x, heightAt(l.x, l.z) + rockLift, l.z);
    this.rock.position.copy(this.at);
    // Una cara cualquiera pero siempre la misma, apenas hundida.
    this.rock.rotation.set(0.3, 1.1, -0.2);
  }

  /** Por cuadro mientras está el título. `t` en segundos. */
  update(camera: THREE.PerspectiveCamera, t: number): void {
    if (!this.ok) return;
    // El modelo escaneado llega después: usar el mismo.
    if (this.rock.geometry !== this.realRock.geometry) this.rock.geometry = this.realRock.geometry;
    this.rock.visible = true;
    const R = this.at, o = this.out;
    // Se acerca muy despacio y se mece un poco de costado.
    const back = 9.5 - 1.5 * (0.5 - 0.5 * Math.cos(t * 0.04));
    const side = 0.12 * Math.sin(t * 0.027);
    const sx = o.x * Math.cos(side) - o.y * Math.sin(side);
    const sz = o.x * Math.sin(side) + o.y * Math.cos(side);
    const x = R.x - sx * back, z = R.z - sz * back;
    camera.position.set(x, Math.max(heightAt(x, z) + 0.8, R.y + 0.9 + 0.15 * Math.sin(t * 0.05)), z);
    this.look.set(R.x + o.x * 60, R.y - 6, R.z + o.y * 60);
    camera.lookAt(this.look);
  }

  /** Se deja el título. */
  hide(): void {
    this.rock.visible = false;
  }
}
