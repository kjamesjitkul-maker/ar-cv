// synapse: no outline. The items are glowing neuron bodies; each category is a cluster of them, like
// a region of the brain. Curved fibres branch out from the photo to each cluster and join the items
// of a category, and pulses of light keep travelling along them.

import * as THREE from 'three';
import type { MapNodeContent } from '../../stage/map-contract';
import type { Concept, ConceptMap, Item, Tick } from '../core';
import { Ribbons, Sparks } from '../fx';
import type { GlassArt } from '../glass';
import { easeOutBack, lerp, progress, smoothstep } from '../motion';
import { makeTagArt } from '../tags';
import { Spin, TAU, groupByCategory, quadratic, tintOf, turnY, type Rgb } from './shared';

const CENTRE = new THREE.Vector3(0, 0.42, 0);
/** Where the fibre to a cluster branches. */
const HUB = { radius: 0.18, y: 0.38 };
/**
 * A cluster: its items spread sideways round the circle and alternate between two heights, the
 * middle one lowest. Kept low enough that, seen from the reader's side, the front cluster stays
 * clear of the photo.
 */
const CLUSTER = { radius: 0.42, high: 0.44, low: 0.3, gap: 0.125 };
const POINTS = 14; // per fibre
const PULSES = 2; // per fibre, at most

/** A fibre: a quadratic curve between two moving ends, with a bend. */
interface Fibre {
  from: () => THREE.Vector3;
  to: () => THREE.Vector3;
  bend: THREE.Vector3; // added to the middle of the straight line, turned with the map
  colour: Rgb;
  width: number;
  pulses: number;
  speed: number;
  /** Grow-in: when it starts to draw out. */
  start: number;
  owner: Item | null; // dims with this item
}

export function synapse(): Concept {
  return new Synapse();
}

class Synapse implements Concept {
  readonly growLength = 1.4;
  private readonly spin = new Spin(110);
  private readonly fibres: Fibre[] = [];
  private readonly rest: THREE.Vector3[] = []; // each node's place, before the spin
  private readonly hubs: THREE.Vector3[] = []; // per cluster, before the spin
  private readonly hubNow: THREE.Vector3[] = []; // this frame
  private readonly clusterOf: number[] = [];
  private lines!: Ribbons;
  private sparks!: Sparks;
  private readonly a = new THREE.Vector3();
  private readonly c = new THREE.Vector3();
  private readonly p = new THREE.Vector3();

  nodeArt(node: MapNodeContent): GlassArt {
    return makeTagArt(node.label, node.category, 'soma', 0.085);
  }

  build(map: ConceptMap): void {
    const groups = groupByCategory(map.nodes);
    groups.forEach((group, c) => {
      const angle = (c / groups.length) * TAU;
      const out = new THREE.Vector3(Math.sin(angle), 0, Math.cos(angle));
      const across = new THREE.Vector3(Math.cos(angle), 0, -Math.sin(angle));
      const hub = out.clone().multiplyScalar(HUB.radius).add(CENTRE);
      hub.y = HUB.y + (c % 2 === 0 ? -0.03 : 0.03);
      this.hubs.push(hub);
      this.hubNow.push(hub.clone());
      const colour = tintOf(group[0].node?.category, 0.12);
      const clusterStart = 0.15 + c * 0.08;
      // Trunk: photo to hub.
      this.fibres.push({
        from: () => map.centre.position,
        to: () => this.hubNow[c],
        bend: new THREE.Vector3(0, c % 2 === 0 ? -0.05 : 0.05, 0),
        colour,
        width: 3,
        pulses: 1,
        speed: 0.4,
        start: clusterStart,
        owner: null,
      });
      const n = group.length;
      group.forEach((item, j) => {
        const side = n > 1 ? (j - (n - 1) / 2) * CLUSTER.gap * (n > 2 ? 1 : 1.4) : 0;
        const middle = n > 2 && j === (n - 1) / 2;
        const y = middle || (n === 2 && j === 1) ? CLUSTER.low : n === 1 ? (CLUSTER.low + CLUSTER.high) / 2 : CLUSTER.high;
        const rest = out
          .clone()
          .multiplyScalar(CLUSTER.radius + (middle ? 0.035 : 0))
          .addScaledVector(across, side)
          .add(CENTRE);
        rest.y = y + (j > 2 ? 0.06 : 0);
        this.rest[item.index] = rest;
        this.clusterOf[item.index] = c;
        // Branch: hub to the item.
        this.fibres.push({
          from: () => this.hubNow[c],
          to: () => item.position,
          bend: across.clone().multiplyScalar(0.04 * (j % 2 === 0 ? 1 : -1)).add(new THREE.Vector3(0, 0.03, 0)),
          colour,
          width: 2.2,
          pulses: 2,
          speed: 0.55,
          start: clusterStart + 0.18 + j * 0.06,
          owner: item,
        });
        // Link to the next item of the category, bowed outwards.
        const next = group[j + 1];
        if (next) {
          this.fibres.push({
            from: () => item.position,
            to: () => next.position,
            bend: out.clone().multiplyScalar(0.08),
            colour,
            width: 1.5,
            pulses: 1,
            speed: 0.35,
            start: clusterStart + 0.45 + j * 0.06,
            owner: item,
          });
        }
      });
    });

    // Each fibre twice: a wide faint glow (2f) and a bright core (2f + 1).
    this.lines = new Ribbons(new Array<number>(this.fibres.length * 2).fill(POINTS));
    this.lines.mesh.renderOrder = -1;
    map.stage.add(this.lines.mesh);
    this.sparks = new Sparks(this.fibres.length * PULSES + groups.length, THREE.NormalBlending);
    this.sparks.points.renderOrder = -0.5;
    map.stage.add(this.sparks.points);
  }

  update(map: ConceptMap, tick: Tick): void {
    const angle = this.spin.step(tick.dt, tick.focusing, tick.reduced);
    const sway = tick.reduced ? 0 : 0.012;
    const centre = map.centre;
    centre.home.copy(CENTRE);
    centre.appear = progress(tick.grow, 0, 0.2);
    centre.grow = lerp(0.4, 1, easeOutBack(progress(tick.grow, 0, 0.4), 1.4));
    for (let c = 0; c < this.hubs.length; c += 1) {
      turnY(this.hubs[c], angle, this.hubNow[c]);
      // The hub follows the map's zoom about the pivot, like the items.
      this.hubNow[c].sub(map.pivot).multiplyScalar(tick.zoom).add(map.pivot);
    }
    for (const item of map.nodes) {
      turnY(this.rest[item.index], angle, item.home);
      item.home.y += Math.sin(tick.time * 0.7 + item.index * 1.9) * sway;
      const at = 0.4 + this.clusterOf[item.index] * 0.08 + 0.1;
      item.appear = progress(tick.grow, at, 0.15);
      item.grow = lerp(0.2, 1, easeOutBack(progress(tick.grow, at, 0.35), 1.7));
      item.glow = 0;
    }
  }

  after(map: ConceptMap, tick: Tick): void {
    const angle = this.spin.angle;
    const settled = smoothstep(0.9, 1.3, tick.grow);
    for (let f = 0; f < this.fibres.length; f += 1) {
      const fibre = this.fibres[f];
      const drawn = progress(tick.grow, fibre.start, 0.35);
      const owner = fibre.owner;
      const dim = owner ? owner.dim.value : 0;
      const alpha = 0.8 * tick.fade * drawn * lerp(1, 0.3, dim) * (owner ? lerp(1, 0.55, owner.far) : 1) * map.centre.appear;
      if (alpha < 0.003) {
        this.lines.hide(f * 2);
        this.lines.hide(f * 2 + 1);
        for (let k = 0; k < PULSES; k += 1) this.sparks.hide(f * PULSES + k);
        continue;
      }
      const from = fibre.from();
      const to = fibre.to();
      turnY(fibre.bend, angle, this.c);
      this.c.multiplyScalar(tick.zoom).add(this.a.lerpVectors(from, to, 0.5));
      const r = fibre.colour[0];
      const g = fibre.colour[1];
      const b = fibre.colour[2];
      for (let k = 0; k < POINTS; k += 1) {
        const t = (k / (POINTS - 1)) * drawn;
        quadratic(from, this.c, to, t, this.p);
        const end = k === POINTS - 1 ? 0.4 : 1;
        const w = lerp(fibre.width, fibre.width * 0.6, t);
        this.lines.point(f * 2, k, this.p.x, this.p.y, this.p.z, w * 3.5, r, g, b, alpha * 0.16 * end);
        this.lines.point(f * 2 + 1, k, this.p.x, this.p.y, this.p.z, w, r, g, b, alpha * end);
      }
      for (let k = 0; k < PULSES; k += 1) {
        if (k >= fibre.pulses || tick.reduced) {
          this.sparks.hide(f * PULSES + k);
          continue;
        }
        const x = tick.time * fibre.speed + f * 0.29 + k / fibre.pulses;
        const phase = x - Math.floor(x);
        quadratic(from, this.c, to, phase * drawn, this.p);
        const on = Math.sin(Math.PI * phase) * settled;
        this.sparks.set(f * PULSES + k, this.p.x, this.p.y, this.p.z, 0.026, lerp(r, 1, 0.45), lerp(g, 1, 0.45), lerp(b, 1, 0.45), on * Math.min(1, alpha * 1.4));
      }
    }
    // A soft glow at each branching point.
    const base = this.fibres.length * PULSES;
    for (let c = 0; c < this.hubNow.length; c += 1) {
      const h = this.hubNow[c];
      const on = tick.fade * progress(tick.grow, 0.3 + c * 0.08, 0.3) * lerp(1, 0.5, tick.focusing);
      this.sparks.set(base + c, h.x, h.y, h.z, 0.045, 0.6, 0.75, 1, 0.55 * on);
    }
    this.lines.commit(map.camera, map.pixelsAtOne);
    this.sparks.commit(map.halfHeight);
  }

  dispose(): void {
    this.lines.dispose();
    this.sparks.dispose();
  }
}
