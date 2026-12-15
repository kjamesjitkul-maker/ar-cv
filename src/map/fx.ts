// Drawing helpers for the concepts, each one draw call however much it holds:
// - Ribbons: polylines (straight, curved, closed rings) as thin camera-facing ribbons, widths in
//   screen pixels, colour and alpha per point. WebGL lines are one device pixel wide, too thin.
//   Lines drawn on the paper can lie flat on it instead (lieFlat), so they never dip below it.
// - Sparks: soft round points set from the CPU each frame (pulses, small glows), sized in map units.
// - POINT_* shader pieces for clouds of points animated on the GPU (the brain, the galaxy's dust).
// - makeGlow: a soft glow as a sprite (the sun, the galaxy's core): points are capped in size by the
//   GPU (often 511 px on iPhones), too small for a glow round the photo when the phone is close.

import * as THREE from 'three';

export class Ribbons {
  readonly mesh: THREE.Mesh;
  private readonly starts: number[] = [];
  private readonly counts: number[] = [];
  private readonly flat: boolean[] = [];
  private readonly centre: Float32Array;
  private readonly width: Float32Array;
  private readonly rgba: Float32Array;
  private readonly positions: Float32Array;
  private readonly colours: Float32Array;
  private readonly positionAttribute: THREE.BufferAttribute;
  private readonly colourAttribute: THREE.BufferAttribute;

  /** One polyline per entry, with that many points. */
  constructor(lengths: readonly number[], blending: THREE.Blending = THREE.NormalBlending) {
    let total = 0;
    const index: number[] = [];
    for (const n of lengths) {
      this.starts.push(total);
      this.counts.push(n);
      this.flat.push(false);
      for (let k = 0; k < n - 1; k += 1) {
        const a = (total + k) * 2;
        index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
      total += n;
    }
    this.centre = new Float32Array(total * 3);
    this.width = new Float32Array(total);
    this.rgba = new Float32Array(total * 4);
    this.positions = new Float32Array(total * 6);
    this.colours = new Float32Array(total * 8);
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
      forceSinglePass: true,
      blending,
    });
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.frustumCulled = false;
  }

  count(line: number): number {
    return this.counts[line];
  }

  /** The line lies flat on the paper (widened sideways, not towards the camera). */
  lieFlat(line: number): void {
    this.flat[line] = true;
  }

  /** Point k of a line, in map space; width in screen pixels; colour in linear RGB and alpha. */
  point(line: number, k: number, x: number, y: number, z: number, width: number, r: number, g: number, b: number, a: number): void {
    const i = this.starts[line] + k;
    this.centre[i * 3] = x;
    this.centre[i * 3 + 1] = y;
    this.centre[i * 3 + 2] = z;
    this.width[i] = width;
    this.rgba[i * 4] = r;
    this.rgba[i * 4 + 1] = g;
    this.rgba[i * 4 + 2] = b;
    this.rgba[i * 4 + 3] = a;
  }

  hide(line: number): void {
    const s = this.starts[line];
    for (let i = s; i < s + this.counts[line]; i += 1) this.rgba[i * 4 + 3] = 0;
  }

  /** Turns every ribbon towards the camera (map space) and sends the frame's ribbons to the GPU. */
  commit(camera: THREE.Vector3, pixelsAtOne: number): void {
    const c = this.centre;
    for (let line = 0; line < this.counts.length; line += 1) {
      const s = this.starts[line];
      const n = this.counts[line];
      const flat = this.flat[line];
      for (let k = 0; k < n; k += 1) {
        const i = s + k;
        const prev = (k > 0 ? i - 1 : i) * 3;
        const next = (k < n - 1 ? i + 1 : i) * 3;
        const tx = c[next] - c[prev];
        const ty = c[next + 1] - c[prev + 1];
        const tz = c[next + 2] - c[prev + 2];
        const vx = camera.x - c[i * 3];
        const vy = camera.y - c[i * 3 + 1];
        const vz = camera.z - c[i * 3 + 2];
        // Sideways: across the line and the view, or across the line on the paper.
        let sx = flat ? -tz : ty * vz - tz * vy;
        let sy = flat ? 0 : tz * vx - tx * vz;
        let sz = flat ? tx : tx * vy - ty * vx;
        const length = Math.sqrt(sx * sx + sy * sy + sz * sz);
        const half = (0.5 * this.width[i] * Math.sqrt(vx * vx + vy * vy + vz * vz)) / pixelsAtOne;
        const k2 = length > 1e-12 ? half / length : 0;
        sx *= k2;
        sy *= k2;
        sz *= k2;
        const o = i * 6;
        // Never below the paper (a wide ribbon near it, seen from low down, could dip under).
        this.positions[o] = c[i * 3] + sx;
        this.positions[o + 1] = Math.max(0, c[i * 3 + 1] + sy);
        this.positions[o + 2] = c[i * 3 + 2] + sz;
        this.positions[o + 3] = c[i * 3] - sx;
        this.positions[o + 4] = Math.max(0, c[i * 3 + 1] - sy);
        this.positions[o + 5] = c[i * 3 + 2] - sz;
        for (let j = 0; j < 4; j += 1) {
          this.colours[i * 8 + j] = this.rgba[i * 4 + j];
          this.colours[i * 8 + 4 + j] = this.rgba[i * 4 + j];
        }
      }
    }
    this.positionAttribute.needsUpdate = true;
    this.colourAttribute.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

/** Vertex shader piece: point size from a size in map units, so points shrink with distance like everything else. */
export const POINT_SIZE = /* glsl */ `
uniform float halfHeight; // half the drawing buffer's height, in device pixels
float pointSize(float size, vec4 mv) {
  float unit = length((modelViewMatrix * vec4(1.0, 0.0, 0.0, 0.0)).xyz); // view units per map unit
  return clamp(size * unit * projectionMatrix[1][1] * halfHeight / max(-mv.z, 1e-5), 0.0, 256.0);
}
`;

/** Fragment shader for a soft round point in vColour. */
export const POINT_FRAGMENT = /* glsl */ `
varying vec4 vColour;
void main() {
  vec2 d = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(d, d);
  if (r2 > 1.0) discard;
  gl_FragColor = vec4(vColour.rgb, vColour.a * exp(-r2 * 3.0) * (1.0 - r2));
  #include <colorspace_fragment>
}
`;

export class Sparks {
  readonly points: THREE.Points;
  readonly material: THREE.ShaderMaterial;
  private readonly positions: Float32Array;
  private readonly sizes: Float32Array;
  private readonly colours: Float32Array;
  private readonly attributes: THREE.BufferAttribute[];

  constructor(capacity: number, blending: THREE.Blending = THREE.AdditiveBlending) {
    this.positions = new Float32Array(capacity * 3);
    this.sizes = new Float32Array(capacity);
    this.colours = new Float32Array(capacity * 4);
    const geometry = new THREE.BufferGeometry();
    this.attributes = [
      new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage),
      new THREE.BufferAttribute(this.sizes, 1).setUsage(THREE.DynamicDrawUsage),
      new THREE.BufferAttribute(this.colours, 4).setUsage(THREE.DynamicDrawUsage),
    ];
    geometry.setAttribute('position', this.attributes[0]);
    geometry.setAttribute('size', this.attributes[1]);
    geometry.setAttribute('rgba', this.attributes[2]);
    this.material = new THREE.ShaderMaterial({
      uniforms: { halfHeight: { value: 500 } },
      vertexShader: /* glsl */ `
        attribute float size;
        attribute vec4 rgba;
        varying vec4 vColour;
        ${POINT_SIZE}
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = pointSize(size, mv);
          gl_Position = projectionMatrix * mv;
          vColour = rgba;
        }`,
      fragmentShader: POINT_FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending,
    });
    this.points = new THREE.Points(geometry, this.material);
    this.points.frustumCulled = false;
  }

  /** Point i at (x, y, z) in map space, `size` map units across, in a linear RGB colour and alpha. */
  set(i: number, x: number, y: number, z: number, size: number, r: number, g: number, b: number, a: number): void {
    this.positions[i * 3] = x;
    this.positions[i * 3 + 1] = y;
    this.positions[i * 3 + 2] = z;
    this.sizes[i] = size;
    this.colours[i * 4] = r;
    this.colours[i * 4 + 1] = g;
    this.colours[i * 4 + 2] = b;
    this.colours[i * 4 + 3] = a;
  }

  hide(i: number): void {
    this.colours[i * 4 + 3] = 0;
  }

  commit(halfHeight: number): void {
    this.material.uniforms.halfHeight.value = halfHeight;
    for (const attribute of this.attributes) attribute.needsUpdate = true;
  }

  dispose(): void {
    this.points.geometry.dispose();
    this.material.dispose();
  }
}

/**
 * A soft glow, as a sprite (camera-facing). Size it with sprite.scale. Normal blending by default, so
 * it also shows (faintly) over the white paper; additive glows vanish there.
 */
export function makeGlow(
  colour: THREE.ColorRepresentation,
  blending: THREE.Blending = THREE.NormalBlending,
): { sprite: THREE.Sprite; dispose: () => void } {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const g = canvas.getContext('2d');
  if (g) {
    const fill = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    fill.addColorStop(0, 'rgba(255,255,255,1)');
    fill.addColorStop(0.25, 'rgba(255,255,255,0.6)');
    fill.addColorStop(0.55, 'rgba(255,255,255,0.2)');
    fill.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = fill;
    g.fillRect(0, 0, 128, 128);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.SpriteMaterial({
    map: texture,
    color: colour,
    transparent: true,
    depthWrite: false,
    blending,
  });
  const sprite = new THREE.Sprite(material);
  sprite.frustumCulled = false;
  return {
    sprite,
    dispose: () => {
      material.dispose();
      texture.dispose();
      canvas.width = 0;
    },
  };
}

/** A smooth pseudo-random number in [0, 1) from an integer seed: the same layout every time. */
export function hash(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}
