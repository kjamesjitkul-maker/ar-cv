// The faint page of the room view (session-xr.ts): where the copy will be placed while the reader aims,
// and where it will land while they drag it. A see-through copy of the CV page with four light corner
// marks, like the camera view's viewfinder corners. The copy then peels off it exactly as it peels off
// the printed CV.
//
// It hangs from the room view's anchor (the page's place, scaled to the page's width), not from the map's
// space, so a pinch that resizes the copy does not resize it. Its frame is the anchor's: the page in x-y,
// 1 wide, +y towards its top, +z towards the reader. It never hides anything: it draws first, without the
// depth test, so the copy that starts on the same plane draws over it.

import * as THREE from 'three';
import paperUrl from '../assets/sheet/paper.png?url';
import { config } from '../config';

/** The paper's and the corners' opacity when fully shown. */
const FILL_OPACITY = 0.3;
const CORNER_OPACITY = 0.9;
/** Each corner mark: two arms this thick and this long, this far outside the page (page widths). */
const CORNER = { thickness: 0.012, length: 0.12, margin: 0.02 };
const ORDER = -10;

export class GhostPage {
  /** Add this to the anchor. */
  readonly group = new THREE.Group();
  private readonly texture: THREE.Texture;
  private readonly fill: THREE.MeshBasicMaterial;
  private readonly corners: THREE.MeshBasicMaterial;
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly rate: number;
  private shown = 0;

  /** rate: how quickly it fades in and out, per second. */
  constructor(rate: number) {
    this.rate = rate;
    const height = config.sheetAspect;
    this.texture = new THREE.TextureLoader().load(paperUrl); // the public CV picture, phone and email blanked
    this.texture.colorSpace = THREE.SRGBColorSpace;
    const common = { transparent: true, opacity: 0, depthWrite: false, depthTest: false, side: THREE.DoubleSide };
    this.fill = new THREE.MeshBasicMaterial({ ...common, map: this.texture, color: 0xf2f2f2 });
    this.corners = new THREE.MeshBasicMaterial({ ...common, color: 0xf4f1ea });

    const page = new THREE.PlaneGeometry(1, height);
    const across = new THREE.PlaneGeometry(CORNER.length, CORNER.thickness);
    const down = new THREE.PlaneGeometry(CORNER.thickness, CORNER.length);
    this.geometries.push(page, across, down);
    const fill = new THREE.Mesh(page, this.fill);
    fill.renderOrder = ORDER;
    this.group.add(fill);

    // The outer edge of each corner mark sits CORNER.margin outside the page.
    const edgeX = 0.5 + CORNER.margin;
    const edgeY = height / 2 + CORNER.margin;
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        const arm1 = new THREE.Mesh(across, this.corners);
        arm1.position.set(sx * (edgeX - CORNER.length / 2), sy * (edgeY - CORNER.thickness / 2), 0);
        const arm2 = new THREE.Mesh(down, this.corners);
        arm2.position.set(sx * (edgeX - CORNER.thickness / 2), sy * (edgeY - CORNER.length / 2), 0);
        arm1.renderOrder = arm2.renderOrder = ORDER + 1;
        this.group.add(arm1, arm2);
      }
    }
    this.group.visible = false;
  }

  /** Eases towards target (0 hidden, 1 fully shown) for one frame. */
  update(target: number, dt: number): void {
    this.shown += (target - this.shown) * (1 - Math.exp(-this.rate * dt));
    if (Math.abs(target - this.shown) < 1e-3) this.shown = target;
    this.fill.opacity = FILL_OPACITY * this.shown;
    this.corners.opacity = CORNER_OPACITY * this.shown;
    this.group.visible = this.shown > 0.002;
  }

  dispose(): void {
    for (const geometry of this.geometries) geometry.dispose();
    this.fill.dispose();
    this.corners.dispose();
    this.texture.dispose();
    this.group.removeFromParent();
  }
}
