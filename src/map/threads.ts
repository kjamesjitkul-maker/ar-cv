// The lines from the photo to each bubble (Decided: thin, semi-transparent, white) and the stem.
// WebGL draws plain lines one device pixel wide, which vanish over a camera picture, so each line
// is a thin ribbon turned towards the camera, its width set in screen pixels and tapering towards
// the bubble. All of them are one mesh, one draw call. set() rewrites vertices without allocating.

import * as THREE from 'three';
import { lerp } from './motion';

/** Where the cross-sections sit along each line, and the alpha at each: soft at both ends. */
const SECTIONS = [0, 0.12, 0.86, 1] as const;
const SECTION_ALPHA = [0.35, 1, 1, 0.5] as const;
const VERTICES_PER_LINE = SECTIONS.length * 2;

export class Threads {
  readonly mesh: THREE.Mesh;
  private readonly positions: Float32Array;
  private readonly colours: Float32Array;
  private readonly positionAttribute: THREE.BufferAttribute;
  private readonly colourAttribute: THREE.BufferAttribute;

  // Scratch
  private readonly along = new THREE.Vector3();
  private readonly point = new THREE.Vector3();
  private readonly toCamera = new THREE.Vector3();
  private readonly side = new THREE.Vector3();

  constructor(count: number) {
    this.positions = new Float32Array(count * VERTICES_PER_LINE * 3);
    this.colours = new Float32Array(count * VERTICES_PER_LINE * 4);
    const index: number[] = [];
    for (let line = 0; line < count; line += 1) {
      for (let s = 0; s < SECTIONS.length - 1; s += 1) {
        const a = line * VERTICES_PER_LINE + s * 2;
        index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    const geometry = new THREE.BufferGeometry();
    this.positionAttribute = new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage);
    this.colourAttribute = new THREE.BufferAttribute(this.colours, 4).setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('position', this.positionAttribute);
    geometry.setAttribute('color', this.colourAttribute);
    geometry.setIndex(index);
    const material = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      forceSinglePass: true, // one pass, one draw call, whichever way the ribbon faces
    });
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.frustumCulled = false; // the vertices move every frame
    this.mesh.renderOrder = -1; // behind the photo and the bubbles, so lines seem to start behind the glass
  }

  /**
   * Line `i` from a to b (map space), white at `alpha`, `widthA` and `widthB` screen pixels wide at
   * each end. `camera`: the camera's position in map space. `pixelsAtOne`: screen pixels covered by
   * one map unit seen from one map unit away.
   */
  set(
    i: number,
    a: THREE.Vector3,
    b: THREE.Vector3,
    alpha: number,
    widthA: number,
    widthB: number,
    camera: THREE.Vector3,
    pixelsAtOne: number,
  ): void {
    this.along.subVectors(b, a);
    for (let s = 0; s < SECTIONS.length; s += 1) {
      const t = SECTIONS[s];
      this.point.copy(a).addScaledVector(this.along, t);
      this.toCamera.subVectors(camera, this.point);
      const halfWidth = (0.5 * lerp(widthA, widthB, t) * this.toCamera.length()) / pixelsAtOne;
      this.side.crossVectors(this.along, this.toCamera);
      const length = this.side.length();
      if (length > 1e-12) this.side.multiplyScalar(halfWidth / length);
      else this.side.set(0, 0, 0);
      const v = i * VERTICES_PER_LINE + s * 2;
      this.write(v, this.point.x + this.side.x, this.point.y + this.side.y, this.point.z + this.side.z);
      this.write(v + 1, this.point.x - this.side.x, this.point.y - this.side.y, this.point.z - this.side.z);
      const a4 = alpha * SECTION_ALPHA[s];
      this.colours.fill(1, v * 4, v * 4 + 3);
      this.colours[v * 4 + 3] = a4;
      this.colours.fill(1, v * 4 + 4, v * 4 + 7);
      this.colours[v * 4 + 7] = a4;
    }
  }

  /** Hides line `i`. */
  hide(i: number): void {
    for (let v = i * VERTICES_PER_LINE; v < (i + 1) * VERTICES_PER_LINE; v += 1) this.colours[v * 4 + 3] = 0;
  }

  /** Sends this frame's lines to the GPU. */
  commit(): void {
    this.positionAttribute.needsUpdate = true;
    this.colourAttribute.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }

  private write(v: number, x: number, y: number, z: number): void {
    this.positions[v * 3] = x;
    this.positions[v * 3 + 1] = y;
    this.positions[v * 3 + 2] = z;
  }
}
