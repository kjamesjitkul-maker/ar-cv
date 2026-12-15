// tree: a trunk of light grows out of the QR code and splits into five branches, one per category.
// The items open like buds at the branch tips. Thin roots spread over the paper towards the printed
// dots. The photo sits where the trunk splits; light runs up the trunk and out to the buds.

import * as THREE from 'three';
import type { MapNodeContent } from '../../stage/map-contract';
import type { Concept, ConceptMap, Tick } from '../core';
import { Ribbons, Sparks, hash } from '../fx';
import type { GlassArt } from '../glass';
import { easeOutBack, easeOutCubic, lerp, progress, smoothstep } from '../motion';
import { makeTagArt } from '../tags';
import { Spin, TAU, cubic, groupByCategory, linear, tintOf, turnY, type Rgb } from './shared';

const BASE = new THREE.Vector3(0, 0.004, 0);
/** Where the trunk splits, and the photo over it. */
const FORK = new THREE.Vector3(0, 0.33, 0);
const PHOTO_Y = 0.4;
/** Where each branch divides into twigs, and where the buds sit. */
const HUB = { radius: 0.2, y: 0.47 };
/** Buds: the middle one of a branch low, the outer ones higher, so the branch facing the reader stays
 * clear of the photo. */
const BUD = { radius: 0.4, spread: 0.44, high: 0.6, low: 0.43 };
const ROOTS = 9;
const POINTS = { trunk: 16, branch: 14, twig: 10, root: 12 };
const AMBER = linear(0xffad3a);
const SAP = linear(0xffe9b0);

export function tree(): Concept {
  return new Tree();
}

class Tree implements Concept {
  readonly growLength = 1.7;
  private readonly spin = new Spin(120);
  private readonly hubs: THREE.Vector3[] = []; // per category, before the spin
  private readonly hubNow: THREE.Vector3[] = [];
  private readonly tints: Rgb[] = []; // per category
  private readonly rest: THREE.Vector3[] = []; // per node, before the spin
  private readonly hubOf: number[] = []; // per node
  private readonly delayOf: number[] = []; // per node
  private readonly roots: Float32Array[] = []; // per root: x, z per point
  private lines!: Ribbons;
  private sparks!: Sparks;
  private twigs = 0; // first twig line
  private rootLines = 0; // first root line
  private readonly fork = new THREE.Vector3();
  private readonly c1 = new THREE.Vector3();
  private readonly c2 = new THREE.Vector3();
  private readonly p = new THREE.Vector3();
  private readonly q = new THREE.Vector3();

  nodeArt(node: MapNodeContent): GlassArt {
    return makeTagArt(node.label, node.category, 'bud', 0.07);
  }

  build(map: ConceptMap): void {
    const groups = groupByCategory(map.nodes);
    groups.forEach((group, c) => {
      const a = (c / groups.length) * TAU;
      this.hubs.push(new THREE.Vector3(Math.sin(a) * HUB.radius, HUB.y + (c % 2) * 0.03, Math.cos(a) * HUB.radius));
      this.hubNow.push(new THREE.Vector3());
      this.tints.push(tintOf(group[0].node?.category, 0.1));
      group.forEach((item, j) => {
        const n = group.length;
        const spread = n > 1 ? (j / (n - 1) - 0.5) * BUD.spread * Math.min(2, n - 1) * (n === 2 ? 0.75 : 1) : 0;
        const middle = n > 2 && j === (n - 1) / 2;
        const radius = BUD.radius + (middle ? 0.03 : 0);
        const y = middle || (n === 2 && j === 1) ? BUD.low : n === 1 ? (BUD.low + BUD.high) / 2 : BUD.high - (j > 2 ? 0.08 : 0);
        this.rest[item.index] = new THREE.Vector3(Math.sin(a + spread) * radius, y, Math.cos(a + spread) * radius);
        this.hubOf[item.index] = c;
        this.delayOf[item.index] = c * 0.05 + j * 0.04;
      });
    });

    // Roots: wandering out over the paper from the foot of the trunk, towards the printed dots.
    for (let r = 0; r < ROOTS; r += 1) {
      const angle = (r / ROOTS) * TAU + (hash(r * 3.3) - 0.5) * 0.5;
      const length = 0.3 + 0.2 * hash(r * 7.1);
      const points = new Float32Array(POINTS.root * 2);
      for (let k = 0; k < POINTS.root; k += 1) {
        const f = k / (POINTS.root - 1);
        const bend = angle + 0.35 * Math.sin(f * 4 + r * 2.1) * f;
        let x = Math.sin(bend) * length * f;
        let z = Math.cos(bend) * length * f;
        x = Math.max(-0.45, Math.min(0.45, x)); // stay on the sheet
        z = Math.max(-0.6, Math.min(0.6, z));
        points[k * 2] = x;
        points[k * 2 + 1] = z;
      }
      this.roots.push(points);
    }

    // Lines: the trunk, the branches and the twigs as a faint wide glow plus a bright core; the roots.
    const lengths: number[] = [POINTS.trunk, POINTS.trunk];
    for (let c = 0; c < groups.length; c += 1) lengths.push(POINTS.branch, POINTS.branch);
    this.twigs = lengths.length;
    for (let i = 0; i < map.nodes.length; i += 1) lengths.push(POINTS.twig, POINTS.twig);
    this.rootLines = lengths.length;
    for (let r = 0; r < ROOTS; r += 1) lengths.push(POINTS.root);
    this.lines = new Ribbons(lengths);
    for (let r = 0; r < ROOTS; r += 1) this.lines.lieFlat(this.rootLines + r);
    this.lines.mesh.renderOrder = -1;
    map.stage.add(this.lines.mesh);
    this.sparks = new Sparks(2 + map.nodes.length + ROOTS, THREE.NormalBlending);
    this.sparks.points.renderOrder = -0.5;
    map.stage.add(this.sparks.points);
  }

  update(map: ConceptMap, tick: Tick): void {
    const angle = this.spin.step(tick.dt, tick.focusing, tick.reduced);
    const t = tick.time;
    const sway = tick.reduced ? 0 : 0.008;
    const centre = map.centre;
    centre.home.set(0, PHOTO_Y, 0);
    const p = progress(tick.grow, 0.38, 0.35);
    centre.appear = smoothstep(0, 0.5, p);
    centre.grow = lerp(0.3, 1, easeOutBack(p, 1.4));
    for (const item of map.nodes) {
      const i = item.index;
      turnY(this.rest[i], angle, item.home);
      item.home.x += Math.sin(t * 0.8 + i * 1.7) * sway;
      item.home.z += Math.cos(t * 0.7 + i * 1.3) * sway;
      const q = progress(tick.grow, 0.95 + this.delayOf[i], 0.4);
      item.appear = smoothstep(0, 0.4, q);
      item.grow = lerp(0.15, 1, easeOutBack(q, 1.7));
      item.glow = tick.reduced ? 0 : 0.35 * smoothstep(0.86, 1, this.sap(t, i));
    }
    // The fork and the hubs shrink towards the pivot with the map, like the items.
    const zoom = tick.zoom;
    const pivot = map.pivot;
    this.fork.copy(FORK).sub(pivot).multiplyScalar(zoom).add(pivot);
    for (let c = 0; c < this.hubs.length; c += 1) {
      const h = turnY(this.hubs[c], angle, this.hubNow[c]);
      h.x += Math.sin(t * 0.6 + c) * sway * 0.5;
      h.sub(pivot).multiplyScalar(zoom).add(pivot);
    }
  }

  after(map: ConceptMap, tick: Tick): void {
    const t = tick.time;
    const fade = tick.fade;
    const dimAll = lerp(1, 0.55, tick.focusing);

    // Trunk
    const trunk = easeOutCubic(progress(tick.grow, 0.1, 0.4));
    this.c1.set(0.025, 0.12, 0.01);
    this.c2.set(-0.025, 0.24, -0.01).add(this.fork).sub(FORK);
    this.limb(0, BASE, this.c1, this.c2, this.fork, trunk, 10, 5, AMBER, 0.9 * fade * dimAll);

    // Branches: out and up from the fork to each hub.
    for (let c = 0; c < this.hubNow.length; c += 1) {
      const hub = this.hubNow[c];
      const drawn = easeOutCubic(progress(tick.grow, 0.5 + c * 0.05, 0.3));
      this.c1.copy(this.fork).y += 0.07;
      this.c2.set(hub.x * 0.55, hub.y - 0.03, hub.z * 0.55);
      this.limb(2 + c * 2, this.fork, this.c1, this.c2, hub, drawn, 5, 2.6, this.tints[c], 0.85 * fade * dimAll);
    }

    // Twigs: from the hub to each bud, bending upwards.
    for (const item of map.nodes) {
      const i = item.index;
      const hub = this.hubNow[this.hubOf[i]];
      const end = item.position;
      const drawn = easeOutCubic(progress(tick.grow, 0.75 + this.delayOf[i], 0.25));
      this.c1.lerpVectors(hub, end, 0.45);
      this.c1.y = lerp(hub.y, end.y, 0.1);
      this.c2.copy(this.c1);
      const alpha = 0.8 * fade * lerp(1, 0.35, item.dim.value) * lerp(1, 0.55, item.far);
      this.limb(this.twigs + i * 2, hub, this.c1, this.c2, end, drawn, 2.6, 1.4, this.tints[this.hubOf[i]], alpha);
    }

    // Roots, flat on the paper, drawn outwards from the trunk.
    for (let r = 0; r < ROOTS; r += 1) {
      const line = this.rootLines + r;
      const points = this.roots[r];
      const drawn = progress(tick.grow, r * 0.03, 0.55);
      const alpha = 0.85 * fade * dimAll;
      for (let k = 0; k < POINTS.root; k += 1) {
        const f = k / (POINTS.root - 1);
        const on = alpha * smoothstep(drawn + 0.001, drawn - 0.12, f);
        this.lines.point(line, k, points[k * 2], 0.002, points[k * 2 + 1], lerp(3.4, 0.8, f), AMBER[0], AMBER[1], AMBER[2], on);
      }
      // A small glow where each root ends, echoing the printed dots.
      const tip = (POINTS.root - 1) * 2;
      const shine = tick.reduced ? 0.8 : 0.65 + 0.35 * Math.sin(t * 1.3 + r * 2.4);
      this.sparks.set(2 + map.nodes.length + r, points[tip], 0.003, points[tip + 1], 0.028, AMBER[0], AMBER[1], AMBER[2], 0.7 * shine * fade * smoothstep(0.85, 1, drawn));
    }

    // Light running up the trunk and out along each branch to its bud.
    const settled = smoothstep(1.2, 1.6, tick.grow) * fade;
    for (let k = 0; k < 2; k += 1) {
      if (tick.reduced) {
        this.sparks.hide(k);
        continue;
      }
      const phase = (t * 0.35 + k / 2) % 1;
      this.c1.set(0.025, 0.12, 0.01);
      this.c2.set(-0.025, 0.24, -0.01).add(this.fork).sub(FORK);
      cubic(BASE, this.c1, this.c2, this.fork, phase, this.p);
      this.sparks.set(k, this.p.x, this.p.y, this.p.z, 0.03, SAP[0], SAP[1], SAP[2], Math.sin(Math.PI * phase) * settled * dimAll);
    }
    for (const item of map.nodes) {
      const i = item.index;
      if (tick.reduced) {
        this.sparks.hide(2 + i);
        continue;
      }
      const phase = this.sap(t, i);
      const c = this.hubOf[i];
      const hub = this.hubNow[c];
      if (phase < 0.5) {
        this.c1.copy(this.fork).y += 0.07;
        this.c2.set(hub.x * 0.55, hub.y - 0.03, hub.z * 0.55);
        cubic(this.fork, this.c1, this.c2, hub, phase * 2, this.p);
      } else {
        this.c1.lerpVectors(hub, item.position, 0.45);
        this.c1.y = lerp(hub.y, item.position.y, 0.1);
        cubic(hub, this.c1, this.c1, item.position, (phase - 0.5) * 2, this.p);
      }
      const tint = this.tints[c];
      const alpha = Math.sin(Math.PI * phase) * settled * lerp(1, 0.3, item.dim.value);
      this.sparks.set(2 + i, this.p.x, this.p.y, this.p.z, 0.024, lerp(tint[0], 1, 0.5), lerp(tint[1], 1, 0.5), lerp(tint[2], 1, 0.5), alpha);
    }

    this.lines.commit(map.camera, map.pixelsAtOne);
    this.sparks.commit(map.halfHeight);
  }

  dispose(): void {
    this.lines.dispose();
    this.sparks.dispose();
  }

  /** A limb as a cubic curve, drawn out to `drawn`: a wide faint glow (line) and a bright core (line + 1). */
  private limb(
    line: number,
    from: THREE.Vector3,
    c1: THREE.Vector3,
    c2: THREE.Vector3,
    to: THREE.Vector3,
    drawn: number,
    w0: number,
    w1: number,
    colour: Rgb,
    alpha: number,
  ): void {
    if (alpha < 0.003 || drawn <= 0) {
      this.lines.hide(line);
      this.lines.hide(line + 1);
      return;
    }
    const n = this.lines.count(line);
    for (let k = 0; k < n; k += 1) {
      const f = (k / (n - 1)) * drawn;
      cubic(from, c1, c2, to, f, this.q);
      const w = lerp(w0, w1, f);
      const end = k === n - 1 ? 0.5 : 1;
      this.lines.point(line, k, this.q.x, this.q.y, this.q.z, w * 3.2, colour[0], colour[1], colour[2], alpha * 0.16 * end);
      this.lines.point(line + 1, k, this.q.x, this.q.y, this.q.z, w, colour[0], colour[1], colour[2], alpha * end);
    }
  }

  /** Where the light on its way to bud i is: 0 at the fork, 0.5 at the hub, 1 at the bud. */
  private sap(time: number, i: number): number {
    const x = time * 0.3 + i * 0.21;
    return x - Math.floor(x);
  }
}
