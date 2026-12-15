// Soft shapes lying on the paper: a faint glow on the QR card under the photo, and a soft shadow
// under the photo and under each bubble, so the map reads as floating above this sheet rather than
// stuck on the screen. One texture (a soft blob, no hard edge: flat things show tracking wobble
// most), tinted per quad by vertex colours: one mesh, one draw call, rewritten every frame.

import * as THREE from 'three';
import { GROUND } from './config';

const VERTICES_PER_QUAD = 4;

export class Ground {
  readonly mesh: THREE.Mesh;
  private readonly positions: Float32Array;
  private readonly colours: Float32Array;
  private readonly positionAttribute: THREE.BufferAttribute;
  private readonly colourAttribute: THREE.BufferAttribute;

  constructor(count: number, blob: THREE.Texture) {
    this.positions = new Float32Array(count * VERTICES_PER_QUAD * 3);
    this.colours = new Float32Array(count * VERTICES_PER_QUAD * 4);
    const uvs = new Float32Array(count * VERTICES_PER_QUAD * 2);
    const index: number[] = [];
    for (let q = 0; q < count; q += 1) {
      uvs.set([0, 0, 1, 0, 1, 1, 0, 1], q * VERTICES_PER_QUAD * 2);
      const a = q * VERTICES_PER_QUAD;
      index.push(a, a + 1, a + 2, a, a + 2, a + 3); // facing up, out of the paper
    }
    const geometry = new THREE.BufferGeometry();
    this.positionAttribute = new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage);
    this.colourAttribute = new THREE.BufferAttribute(this.colours, 4).setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('position', this.positionAttribute);
    geometry.setAttribute('color', this.colourAttribute);
    geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geometry.setIndex(index);
    const material = new THREE.MeshBasicMaterial({ map: blob, vertexColors: true, transparent: true, depthWrite: false });
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.frustumCulled = false; // the quads move every frame
    this.mesh.renderOrder = -3; // first: under the lines and the glass
  }

  /** Quad `q`: a soft round blob centred at (x, z) on the paper, `radius` wide, in a colour (linear RGB) and alpha. */
  set(q: number, x: number, z: number, radius: number, r: number, g: number, b: number, alpha: number): void {
    const v = q * VERTICES_PER_QUAD;
    const y = GROUND.y;
    this.write(v, x - radius, y, z + radius);
    this.write(v + 1, x + radius, y, z + radius);
    this.write(v + 2, x + radius, y, z - radius);
    this.write(v + 3, x - radius, y, z - radius);
    for (let k = v; k < v + VERTICES_PER_QUAD; k += 1) {
      this.colours[k * 4] = r;
      this.colours[k * 4 + 1] = g;
      this.colours[k * 4 + 2] = b;
      this.colours[k * 4 + 3] = alpha;
    }
  }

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
