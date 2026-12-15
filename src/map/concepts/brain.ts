// brain: a see-through brain of a few thousand small glowing dots over the QR code, two halves with
// folds and a cerebellum. The items are brighter neurons on its surface, joined to the photo by thin
// lines with small pulses of light. In the grow-in the dots rise from the paper and gather.

import * as THREE from 'three';
import type { MapNodeContent } from '../../stage/map-contract';
import type { Concept, ConceptMap, Tick } from '../core';
import { POINT_FRAGMENT, POINT_SIZE, Ribbons, Sparks, hash } from '../fx';
import type { GlassArt } from '../glass';
import { easeOutBack, lerp, progress, smoothstep } from '../motion';
import { makeTagArt } from '../tags';
import { Spin, TAU, linear, tintOf, turnY } from './shared';

const CENTRE = new THREE.Vector3(0, 0.44, 0);
/** Each half: its centre's distance from the middle, and its radii. Fills most of the allowed space. */
const HALF = { offset: 0.135, rx: 0.19, ry: 0.24, rz: 0.44 };
const CEREBELLUM = { y: 0.29, z: -0.32, rx: 0.16, ry: 0.085, rz: 0.1 };
const DOTS = 4200;
/** The neurons sit round the brain's widest part, alternately a little low and level: from the reader's
 * side that keeps them clear of the photo in the middle. */
const NEURON_ELEVATIONS = [0.02, -0.3];
const FLIGHT = 0.7; // seconds a dot takes to rise from the paper
const PULSES = 2; // per line
const FLASHES = 14; // dots that light up for a moment
const NEURONS_AT = 0.95; // grow-in: when the first neuron lights up

export function brain(): Concept {
  return new Brain();
}

class Brain implements Concept {
  readonly growLength = 1.7;
  private readonly spin = new Spin(90);
  private readonly group = new THREE.Group();
  private readonly targets = new Float32Array(DOTS * 3);
  private readonly surface: THREE.Vector3[] = [];
  private material!: THREE.ShaderMaterial;
  private points!: THREE.Points;
  private lines!: Ribbons;
  private sparks!: Sparks;
  private tints: [number, number, number][] = [];
  private readonly v = new THREE.Vector3();
  private readonly w = new THREE.Vector3();

  nodeArt(node: MapNodeContent): GlassArt {
    return makeTagArt(node.label, node.category, 'neuron', 0.06);
  }

  build(map: ConceptMap): void {
    const start = new Float32Array(DOTS * 3);
    const info = new Float32Array(DOTS * 4); // delay, seed, tone, size
    let n = 0;
    for (let s = 1; n < DOTS && s < DOTS * 60; s += 1) {
      const u = hash(s * 3.1) * 2 - 1;
      const phi = hash(s * 5.7 + 1) * TAU;
      const pick = hash(s * 9.3 + 2);
      const extra = hash(s * 13.9 + 3);
      const ring = Math.sqrt(1 - u * u);
      const dx = ring * Math.cos(phi);
      const dz = ring * Math.sin(phi);
      let x: number;
      let y: number;
      let z: number;
      let tone: number;
      let size: number;
      if (pick < 0.13) {
        // The cerebellum, with fine level folds.
        if (Math.abs(Math.sin(u * 34)) > 0.45) continue;
        x = dx * CEREBELLUM.rx;
        y = CEREBELLUM.y + u * CEREBELLUM.ry;
        z = CEREBELLUM.z + dz * CEREBELLUM.rz;
        tone = 0.9;
        size = 0.0075;
      } else {
        // A half: dots along the meandering lines of a fold pattern, raised a little on the ridges.
        const side = pick < 0.565 ? -1 : 1;
        const fold = Math.sin(9 * phi + 3.2 * Math.sin(5 * u + 2 * phi + side)) + 0.8 * Math.sin(11 * u + 2.5 * Math.sin(4 * phi));
        const inner = extra < 0.07;
        if (!inner && Math.abs(fold) > 0.38) continue;
        const lift = inner ? 0.85 * hash(s * 17.3) : 1 + 0.035 * (1 - Math.abs(fold) / 0.38);
        x = side * HALF.offset + dx * HALF.rx * lift;
        y = CENTRE.y + u * HALF.ry * lift * (u < 0 ? 0.8 : 1);
        z = dz * HALF.rz * lift;
        if (side * x < 0.012) continue; // the gap between the halves
        tone = side < 0 ? 0.25 * extra : 0.45 + 0.3 * extra;
        size = inner ? 0.006 : 0.009;
      }
      this.targets.set([x, y, z], n * 3);
      // It starts on the paper below where it ends up, spread out a little.
      let sx = x * (1.1 + 0.25 * hash(s * 23.1)) + (hash(s * 29.7) - 0.5) * 0.12;
      let sz = z * (1.1 + 0.25 * hash(s * 23.1)) + (hash(s * 31.3) - 0.5) * 0.12;
      const r = Math.hypot(sx, sz);
      if (r > 0.55) {
        sx *= 0.55 / r;
        sz *= 0.55 / r;
      }
      start.set([sx, 0.003, sz], n * 3);
      info.set([0.5 * hash(s * 37.9) + 0.25 * ((y - 0.2) / 0.45), hash(s * 41.3), tone, size], n * 4);
      n += 1;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(this.targets, 3));
    geometry.setAttribute('start', new THREE.BufferAttribute(start, 3));
    geometry.setAttribute('info', new THREE.BufferAttribute(info, 4));
    geometry.setDrawRange(0, n);
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        time: { value: 0 },
        grow: { value: 0 },
        fade: { value: 0 },
        twinkle: { value: 1 },
        halfHeight: { value: 500 },
        colourA: { value: new THREE.Vector3(...linear(0x4f9dff)) },
        colourB: { value: new THREE.Vector3(...linear(0xa77bff)) },
      },
      vertexShader: /* glsl */ `
        attribute vec3 start;
        attribute vec4 info;
        uniform float time;
        uniform float grow;
        uniform float fade;
        uniform float twinkle;
        uniform vec3 colourA;
        uniform vec3 colourB;
        varying vec4 vColour;
        ${POINT_SIZE}
        void main() {
          float t = clamp((grow - info.x) / ${FLIGHT.toFixed(2)}, 0.0, 1.0);
          float e = 1.0 - pow(1.0 - t, 3.0);
          vec3 p = mix(start, position, e);
          p.y += sin(t * 3.14159) * 0.05;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_PointSize = pointSize(info.w, mv);
          gl_Position = projectionMatrix * mv;
          float tw = 1.0 - twinkle * 0.35 * (0.5 + 0.5 * sin(time * (0.7 + info.y * 1.9) + info.y * 50.0));
          vColour = vec4(mix(colourA, colourB, info.z), fade * smoothstep(0.0, 0.2, t) * tw);
        }`,
      fragmentShader: POINT_FRAGMENT,
      transparent: true,
      depthWrite: false,
    });
    this.points = new THREE.Points(geometry, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = -2;
    this.group.add(this.points);
    map.stage.add(this.group);

    // The neurons: on the brain's surface, round it in CV order, alternately low and high.
    const count = map.nodes.length;
    for (let i = 0; i < count; i += 1) {
      const theta = (i / count) * TAU;
      const elevation = NEURON_ELEVATIONS[i % 2];
      const d = new THREE.Vector3(Math.sin(theta) * Math.cos(elevation), Math.sin(elevation), Math.cos(theta) * Math.cos(elevation));
      const side = d.x < -0.05 ? -1 : 1;
      // Where a ray from the middle leaves that half (an ellipsoid).
      const q = new THREE.Vector3((-side * HALF.offset) / HALF.rx, 0, 0);
      const v = new THREE.Vector3(d.x / HALF.rx, d.y / (HALF.ry * (d.y < 0 ? 0.8 : 1)), d.z / HALF.rz);
      const a = v.dot(v);
      const b = 2 * q.dot(v);
      const c = q.dot(q) - 1;
      const t = (-b + Math.sqrt(Math.max(0, b * b - 4 * a * c))) / (2 * a);
      this.surface.push(d.multiplyScalar(t + 0.025).add(CENTRE));
      this.tints.push(tintOf(map.nodes[i].node?.category, 0.2));
    }

    this.lines = new Ribbons(new Array<number>(count).fill(2));
    this.lines.mesh.renderOrder = -1;
    map.stage.add(this.lines.mesh);
    this.sparks = new Sparks(count * PULSES + FLASHES);
    this.sparks.points.renderOrder = -0.5;
    map.stage.add(this.sparks.points);
  }

  update(map: ConceptMap, tick: Tick): void {
    const angle = this.spin.step(tick.dt, tick.focusing, tick.reduced);
    this.group.rotation.y = angle;
    map.zoomAbout(this.group, tick.zoom);
    this.group.updateMatrix();
    const u = this.material.uniforms;
    u.time.value = tick.time;
    u.grow.value = tick.grow;
    u.fade.value = tick.fade;
    u.twinkle.value = tick.reduced ? 0 : 1;
    u.halfHeight.value = map.halfHeight;

    const centre = map.centre;
    centre.home.copy(CENTRE);
    centre.appear = progress(tick.grow, 0.1, 0.25);
    centre.grow = lerp(0.4, 1, easeOutBack(progress(tick.grow, 0.1, 0.45), 1.4));
    for (let i = 0; i < map.nodes.length; i += 1) {
      const item = map.nodes[i];
      turnY(this.surface[i], angle, item.home);
      const at = NEURONS_AT + i * 0.04;
      item.appear = progress(tick.grow, at, 0.15);
      item.grow = lerp(0.3, 1, easeOutBack(progress(tick.grow, at, 0.3), 1.6));
      // A neuron brightens as a pulse reaches it.
      let glow = 0;
      if (!tick.reduced) for (let j = 0; j < PULSES; j += 1) glow = Math.max(glow, smoothstep(0.82, 1, this.phase(tick.time, i, j)));
      item.glow = 0.4 * glow;
    }
  }

  after(map: ConceptMap, tick: Tick): void {
    const centre = map.centre;
    for (let i = 0; i < map.nodes.length; i += 1) {
      const item = map.nodes[i];
      const drawn = progress(tick.grow, NEURONS_AT + 0.1 + i * 0.04, 0.3);
      const alpha = 0.7 * tick.fade * drawn * Math.min(centre.appear, item.appear) * lerp(1, 0.35, item.dim.value) * lerp(1, 0.5, item.far);
      const tint = this.tints[i];
      const r = tint[0];
      const g = tint[1];
      const b = tint[2];
      if (alpha < 0.003) {
        this.lines.hide(i);
        for (let j = 0; j < PULSES; j += 1) this.sparks.hide(i * PULSES + j);
        continue;
      }
      const a = centre.position;
      this.v.lerpVectors(a, item.position, drawn);
      this.lines.point(i, 0, a.x, a.y, a.z, 1.8, 0.45, 0.7, 1, alpha);
      this.lines.point(i, 1, this.v.x, this.v.y, this.v.z, 1.3, r, g, b, alpha * 0.8);
      for (let j = 0; j < PULSES; j += 1) {
        const phase = this.phase(tick.time, i, j);
        this.w.lerpVectors(a, item.position, phase);
        const on = tick.reduced ? 0 : Math.sin(Math.PI * phase) * drawn;
        this.sparks.set(i * PULSES + j, this.w.x, this.w.y, this.w.z, 0.02, r, g, b, 0.9 * on * alpha * 2);
      }
    }
    // A few dots flash for a moment, here and there.
    const base = map.nodes.length * PULSES;
    for (let k = 0; k < FLASHES; k += 1) {
      const clock = tick.time * 0.9 + k * 0.371;
      const slot = Math.floor(clock);
      const index = Math.floor(hash(slot * 7.7 + k * 13.1) * DOTS) % DOTS;
      const on = tick.reduced ? 0 : Math.sin(Math.PI * (clock - slot)) ** 2 * tick.fade * smoothstep(1.2, 1.6, tick.grow);
      this.v.fromArray(this.targets, index * 3).applyMatrix4(this.group.matrix);
      this.sparks.set(base + k, this.v.x, this.v.y, this.v.z, 0.035, 0.75, 0.85, 1, 0.8 * on);
    }
    this.lines.commit(map.camera, map.pixelsAtOne);
    this.sparks.commit(map.halfHeight);
  }

  dispose(): void {
    this.points.geometry.dispose();
    this.material.dispose();
    this.lines.dispose();
    this.sparks.dispose();
  }

  /** Where pulse j on line i is: 0 at the photo, 1 at the neuron. */
  private phase(time: number, i: number, j: number): number {
    const x = time * 0.45 + i * 0.173 + j / PULSES;
    return x - Math.floor(x);
  }
}
