// hologram: a faint cone of light rises from the QR code like a projector beam. Inside it, thin
// glowing rings float at different heights, one per category, carrying the items as small glass
// cards. Faint scanlines run up the beam and it flickers now and then. The photo sits at the top.

import * as THREE from 'three';
import type { MapNodeContent } from '../../stage/map-contract';
import type { Concept, ConceptMap, Tick } from '../core';
import { Ribbons, Sparks, hash } from '../fx';
import type { GlassArt } from '../glass';
import { easeOutBack, lerp, progress } from '../motion';
import { makeCardArt } from '../tags';
import { Spin, TAU, groupByCategory, linear, tintOf, type Rgb } from './shared';

/** The beam: from just above the paper up to y0 + height; its radius at the bottom and at the top. */
const BEAM = { y0: 0.004, height: 0.76, bottom: 0.09, top: 0.5 };
/** The rings: the lowest one's height, the gap between them, how far inside the beam they float. */
const RING = { lowest: 0.2, step: 0.09, inset: 0.86, points: 73 };
/** The photo at the top of the beam, a little smaller than in the crown. */
const PHOTO = { y: 0.68, scale: 0.8 };
const MOTES = 40;
const CYAN = linear(0x62e4ff);

const beamRadius = (y: number): number => BEAM.bottom + ((BEAM.top - BEAM.bottom) * (y - BEAM.y0)) / BEAM.height;

/** A hard little flicker: 1 most of the time, `low` for a moment now and then. */
function flick(time: number, seed: number, low: number): number {
  const n = Math.sin(time * 17.3 + seed * 4.1) * Math.sin(time * 7.9 + seed * 1.3) * Math.sin(time * 2.3 + seed);
  return n > 0.55 ? low : 1;
}

/** Switching on like a projected image: flickering up to full over p = 0 to 1. */
function materialise(p: number): number {
  if (p <= 0) return 0;
  if (p >= 1) return 1;
  return p * ((p * 5) % 1 > 0.3 ? 1 : 0.4);
}

/** The smaller angle between two directions. */
function angleGap(a: number, b: number): number {
  const d = (((a - b) % TAU) + TAU) % TAU;
  return Math.min(d, TAU - d);
}

interface Ring {
  readonly y: number;
  readonly radius: number;
  readonly colour: Rgb;
  /** Which way its light runs round. */
  readonly direction: number;
  /** Grow-in: when it opens out. */
  readonly start: number;
}

export function hologram(): Concept {
  return new Hologram();
}

class Hologram implements Concept {
  readonly growLength = 1.7;
  /** Cards at the back of the beam fade more than in the other concepts: less clutter, more depth. */
  readonly depth = 1.35;
  private readonly spin = new Spin(80);
  private readonly rings: Ring[] = [];
  private readonly ringOf: number[] = []; // per node
  private readonly angleOf: number[] = []; // per node: its place on its ring
  private readonly delayOf: number[] = []; // per node: grow-in
  private readonly material: THREE.ShaderMaterial;
  private readonly cone: THREE.Mesh;
  private lines!: Ribbons;
  private sparks!: Sparks;
  private glitch = 1;

  constructor() {
    const geometry = new THREE.CylinderGeometry(BEAM.top, BEAM.bottom, BEAM.height, 64, 1, true);
    geometry.translate(0, BEAM.y0 + BEAM.height / 2, 0);
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        time: { value: 0 },
        fade: { value: 0 },
        reveal: { value: 0 },
        flicker: { value: 1 },
        scan: { value: 1 },
        colour: { value: new THREE.Vector3(...CYAN) },
      },
      vertexShader: /* glsl */ `
        varying float vY;
        varying vec3 vNormal;
        varying vec3 vView;
        void main() {
          vY = (position.y - ${BEAM.y0.toFixed(4)}) / ${BEAM.height.toFixed(4)};
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vNormal = normalize(normalMatrix * normal);
          vView = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform float time;
        uniform float fade;
        uniform float reveal;
        uniform float flicker;
        uniform float scan;
        uniform vec3 colour;
        varying float vY;
        varying vec3 vNormal;
        varying vec3 vView;
        void main() {
          float facing = abs(dot(normalize(vNormal), normalize(vView)));
          float a = 0.04 + 0.34 * pow(1.0 - facing, 1.6);           // brighter where the beam is seen edge-on
          a *= mix(1.0, 0.4, vY) * smoothstep(1.0, 0.78, vY);       // strongest at the projector, soft top
          a *= 0.7 + 0.3 * step(0.5, fract(vY * 70.0 - time * scan * 0.5)); // scanlines
          a *= 1.0 + 1.3 * exp(-pow((fract(vY * 0.7 - time * scan * 0.16) - 0.5) * 9.0, 2.0)); // a band rising
          a *= smoothstep(reveal, reveal - 0.06, vY);                // the grow-in, bottom to top
          gl_FragColor = vec4(colour, a * fade * flicker);
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      forceSinglePass: true,
    });
    this.cone = new THREE.Mesh(geometry, this.material);
    this.cone.renderOrder = -3;
  }

  nodeArt(node: MapNodeContent): GlassArt {
    return makeCardArt(node.label, node.category);
  }

  build(map: ConceptMap): void {
    const groups = groupByCategory(map.nodes);
    const count = groups.length;
    let above: number[] = [];
    groups.forEach((group, i) => {
      const level = count - 1 - i; // CV order from the top down; the first groups are the biggest
      const y = RING.lowest + level * RING.step;
      this.rings.push({
        y,
        radius: beamRadius(y) * RING.inset,
        colour: tintOf(group[0].node?.category, 0.2),
        direction: i % 2 === 0 ? 1 : -1,
        start: 0.3 + level * 0.07,
      });
      // Turn the ring so that its cards sit between those of the ring above: fewer cards in line.
      const n = group.length;
      let best = 0;
      let bestGap = -1;
      for (let s = 0; s < 36; s += 1) {
        const offset = (s / 36) * TAU;
        let gap = Math.PI;
        for (let j = 0; j < n; j += 1) for (const a of above) gap = Math.min(gap, angleGap(offset + (TAU * j) / n, a));
        if (gap > bestGap + 1e-6) {
          bestGap = gap;
          best = offset;
        }
      }
      above = group.map((item, j) => {
        const angle = best + (TAU * j) / n;
        this.ringOf[item.index] = i;
        this.angleOf[item.index] = angle;
        this.delayOf[item.index] = 0.3 + level * 0.07 + 0.2 + j * 0.06;
        return angle;
      });
    });

    map.stage.add(this.cone);
    // The rings, then two on the paper: the projector's lens and a ripple running out from it.
    this.lines = new Ribbons(new Array<number>(this.rings.length + 2).fill(RING.points));
    this.lines.lieFlat(this.rings.length);
    this.lines.lieFlat(this.rings.length + 1);
    this.lines.mesh.renderOrder = -1;
    map.stage.add(this.lines.mesh);
    this.sparks = new Sparks(MOTES + 2, THREE.NormalBlending);
    this.sparks.points.renderOrder = -0.5;
    map.stage.add(this.sparks.points);
  }

  update(map: ConceptMap, tick: Tick): void {
    const angle = this.spin.step(tick.dt, tick.focusing, tick.reduced);
    const t = tick.time;
    this.glitch = tick.reduced ? 1 : flick(t, 0.3, 0.78) * (0.97 + 0.03 * Math.sin(t * 43));
    const u = this.material.uniforms;
    u.time.value = t;
    u.fade.value = tick.fade;
    u.reveal.value = lerp(-0.05, 1.1, progress(tick.grow, 0.05, 0.55));
    u.flicker.value = this.glitch;
    u.scan.value = tick.reduced ? 0 : 1;

    const centre = map.centre;
    centre.home.set(0, PHOTO.y, 0);
    const p = progress(tick.grow, 1.1, 0.45);
    centre.appear = materialise(p) * (tick.reduced ? 1 : flick(t, 9.7, 0.85));
    centre.grow = PHOTO.scale * lerp(0.85, 1, easeOutBack(p, 1.3));
    for (const item of map.nodes) {
      const ring = this.rings[this.ringOf[item.index]];
      const r = ring.radius * this.open(ring, tick.grow);
      const theta = this.angleOf[item.index] + angle;
      item.home.set(Math.sin(theta) * r, ring.y, Math.cos(theta) * r);
      const q = progress(tick.grow, this.delayOf[item.index], 0.3);
      item.appear = materialise(q) * (tick.reduced ? 1 : flick(t, item.index + 1, 0.82));
      item.grow = lerp(0.7, 1, easeOutBack(q, 1.4));
      item.glow = 0;
    }
  }

  after(map: ConceptMap, tick: Tick): void {
    const t = tick.time;
    const zoom = tick.zoom;
    const pivotY = map.pivot.y;
    const n = RING.points;
    for (let i = 0; i < this.rings.length; i += 1) {
      const ring = this.rings[i];
      const open = this.open(ring, tick.grow);
      const alpha = 0.75 * tick.fade * this.glitch * Math.min(1, open * 1.5) * lerp(1, 0.45, tick.focusing);
      if (alpha < 0.003) {
        this.lines.hide(i);
        continue;
      }
      const r = ring.radius * open * zoom;
      const y = pivotY + (ring.y - pivotY) * zoom;
      const c = ring.colour;
      for (let k = 0; k < n; k += 1) {
        const phi = (k / (n - 1)) * TAU;
        const dash = tick.reduced ? 0.6 : 0.5 + 0.5 * Math.sin(phi * 6 + ring.direction * t * 1.1);
        this.lines.point(i, k, Math.sin(phi) * r, y, Math.cos(phi) * r, 1.7, c[0], c[1], c[2], alpha * (0.3 + 0.7 * dash * dash));
      }
    }

    // On the paper: the projector's lens and a ripple running out from it.
    const on = tick.fade * progress(tick.grow, 0, 0.25) * this.glitch;
    const lens = this.rings.length;
    const ripple = tick.reduced ? 0.4 : (t * 0.45) % 1;
    for (let k = 0; k < n; k += 1) {
      const phi = (k / (n - 1)) * TAU;
      const s = Math.sin(phi);
      const c = Math.cos(phi);
      this.lines.point(lens, k, s * BEAM.bottom, 0.003, c * BEAM.bottom, 2.6, CYAN[0], CYAN[1], CYAN[2], 0.9 * on);
      const rr = BEAM.bottom + 0.14 * ripple;
      this.lines.point(lens + 1, k, s * rr, 0.003, c * rr, 1.2, CYAN[0], CYAN[1], CYAN[2], 0.6 * (1 - ripple) * on);
    }

    // Motes of light rising through the beam, a soft spot on the lens and a glow behind the photo.
    for (let m = 0; m < MOTES; m += 1) {
      if (tick.reduced) {
        this.sparks.hide(m);
        continue;
      }
      const phase = (t * (0.08 + 0.05 * hash(m * 2.9)) + hash(m * 1.7)) % 1;
      const y = BEAM.y0 + 0.02 + phase * 0.68;
      const r = beamRadius(y) * 0.8 * Math.sqrt(hash(m * 3.7));
      const a = hash(m * 5.3) * TAU + t * 0.25;
      const alpha = Math.sin(Math.PI * phase) * 0.7 * on * progress(tick.grow, 0.4 + 0.5 * phase, 0.3);
      this.sparks.set(m, Math.sin(a) * r, y, Math.cos(a) * r, 0.009, CYAN[0], CYAN[1], CYAN[2], alpha);
    }
    this.sparks.set(MOTES, 0, 0.006, 0, 0.16, CYAN[0], CYAN[1], CYAN[2], 0.45 * on);
    const photo = map.centre;
    this.sparks.set(MOTES + 1, photo.position.x, photo.position.y, photo.position.z, 0.32 * photo.scale, CYAN[0], CYAN[1], CYAN[2], 0.4 * photo.opacity);

    this.lines.commit(map.camera, map.pixelsAtOne);
    this.sparks.commit(map.halfHeight);
  }

  dispose(): void {
    this.cone.geometry.dispose();
    this.material.dispose();
    this.lines.dispose();
    this.sparks.dispose();
  }

  /** How far a ring has opened out in the grow-in (overshoots a little). */
  private open(ring: Ring, grow: number): number {
    return easeOutBack(progress(grow, ring.start, 0.4), 1.2);
  }
}
