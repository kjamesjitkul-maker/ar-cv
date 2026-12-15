// orbits: the photo sits in the middle like a sun. Each category is a tilted orbit ring, and its
// items move slowly along it like planets, the inner ones faster. A tap stops them all and brings
// the tapped one forward.

import * as THREE from 'three';
import type { MapNodeContent } from '../../stage/map-contract';
import type { Concept, ConceptMap, Tick } from '../core';
import { Ribbons, makeGlow } from '../fx';
import type { GlassArt } from '../glass';
import { easeOutBack, easeOutCubic, lerp, progress, smoothstep } from '../motion';
import { makeTagArt } from '../tags';
import { Spin, TAU, groupByCategory, tintOf, turnY, type Rgb } from './shared';

const SUN_Y = 0.4;
/** Orbit c: radius, tilt (radians) and the direction it tilts towards. */
const ORBIT = { first: 0.23, step: 0.05, tilts: [0.14, -0.24, 0.3, -0.18, 0.28], nodes: [0, 1.2, 2.5, 3.7, 5.1] };
const POINTS = 97;
const TRAIL = 0.7; // radians: how long the bright trail behind a planet is

interface Orbit {
  readonly radius: number;
  readonly tilt: number;
  readonly node: number;
  /** Speed relative to the innermost orbit (inner planets move faster). */
  readonly speed: number;
  readonly colour: Rgb;
  readonly planets: number[]; // node indexes
  readonly start: number; // grow-in
}

export function orbits(): Concept {
  return new Orbits();
}

class Orbits implements Concept {
  readonly growLength = 1.5;
  /** The inner orbit takes this long; the clock stops while a card is open. */
  private readonly clock = new Spin(50);
  private readonly orbits: Orbit[] = [];
  private readonly orbitOf: number[] = [];
  private readonly phaseOf: number[] = []; // per node: its starting angle on its orbit
  private readonly angleNow: number[] = []; // per node: this frame
  private lines!: Ribbons;
  private glow!: ReturnType<typeof makeGlow>;
  private readonly v = new THREE.Vector3();

  nodeArt(node: MapNodeContent): GlassArt {
    return makeTagArt(node.label, node.category, 'planet', 0.075);
  }

  build(map: ConceptMap): void {
    const groups = groupByCategory(map.nodes);
    groups.forEach((group, c) => {
      const radius = ORBIT.first + ORBIT.step * c;
      const orbit: Orbit = {
        radius,
        tilt: ORBIT.tilts[c % ORBIT.tilts.length],
        node: ORBIT.nodes[c % ORBIT.nodes.length],
        speed: (ORBIT.first / radius) ** 1.5,
        colour: tintOf(group[0].node?.category, 0.05),
        planets: group.map((item) => item.index),
        start: 0.25 + c * 0.08,
      };
      this.orbits.push(orbit);
      group.forEach((item, j) => {
        this.orbitOf[item.index] = c;
        this.phaseOf[item.index] = c * 1.1 + (TAU * j) / group.length;
        this.angleNow[item.index] = 0;
      });
    });
    this.lines = new Ribbons(new Array<number>(this.orbits.length).fill(POINTS));
    this.lines.mesh.renderOrder = -1;
    map.stage.add(this.lines.mesh);
    this.glow = makeGlow(0xffb85c);
    this.glow.sprite.renderOrder = -0.5;
    map.stage.add(this.glow.sprite);
    map.textures.push((this.glow.sprite.material as THREE.SpriteMaterial).map as THREE.Texture);
  }

  update(map: ConceptMap, tick: Tick): void {
    const time = this.clock.step(tick.dt, tick.focusing, tick.reduced);
    const centre = map.centre;
    centre.home.set(0, SUN_Y, 0);
    const p = progress(tick.grow, 0, 0.35);
    centre.appear = smoothstep(0, 0.4, p);
    centre.grow = lerp(0.3, 1, easeOutBack(p, 1.4));
    for (const item of map.nodes) {
      const i = item.index;
      const orbit = this.orbits[this.orbitOf[i]];
      const angle = this.phaseOf[i] + time * orbit.speed;
      this.angleNow[i] = angle;
      // Flying out from the sun to its orbit in the grow-in.
      const q = progress(tick.grow, orbit.start + 0.25 + 0.05 * orbit.planets.indexOf(i), 0.45);
      this.at(orbit, angle, orbit.radius * easeOutBack(q, 1.2), item.home);
      item.appear = smoothstep(0, 0.35, q);
      item.grow = lerp(0.3, 1, easeOutCubic(q));
      item.glow = 0;
    }
  }

  after(map: ConceptMap, tick: Tick): void {
    const zoom = tick.zoom;
    const pivotY = map.pivot.y;
    for (let c = 0; c < this.orbits.length; c += 1) {
      const orbit = this.orbits[c];
      const drawn = easeOutCubic(progress(tick.grow, orbit.start, 0.5));
      let dim = 0;
      for (const i of orbit.planets) dim = Math.max(dim, map.nodes[i].dim.value);
      let lit = 0;
      for (const i of orbit.planets) lit = Math.max(lit, map.nodes[i].focus.value);
      const alpha = 0.8 * tick.fade * drawn * lerp(1, 0.4, dim * (1 - lit));
      if (alpha < 0.003) {
        this.lines.hide(c);
        continue;
      }
      const col = orbit.colour;
      for (let k = 0; k < POINTS; k += 1) {
        // The ring draws round from the first planet's side in the grow-in.
        const f = k / (POINTS - 1);
        const angle = this.phaseOf[orbit.planets[0]] + f * TAU * drawn;
        this.at(orbit, angle, orbit.radius, this.v);
        this.v.y = pivotY + (this.v.y - pivotY) * zoom;
        this.v.x *= zoom;
        this.v.z *= zoom;
        // A brighter, wider trail behind each planet.
        let trail = 0;
        for (const i of orbit.planets) {
          const behind = (((angle - this.angleNow[i]) % TAU) + TAU) % TAU;
          trail = Math.max(trail, Math.exp(-behind / (TRAIL * 0.35)) * (behind < TRAIL ? 1 : 0));
        }
        trail *= smoothstep(1, 1.3, tick.grow);
        this.lines.point(c, k, this.v.x, this.v.y, this.v.z, 1.5 + 2.5 * trail, col[0], col[1], col[2], alpha * (0.5 + 0.5 * trail));
      }
    }
    // The sun's glow, behind the photo.
    const centre = map.centre;
    const pulse = tick.reduced ? 1 : 0.95 + 0.05 * Math.sin(tick.time * 1.1);
    const sprite = this.glow.sprite;
    sprite.position.copy(centre.position);
    sprite.scale.setScalar(0.58 * pulse * zoom * Math.max(0.3, centre.grow));
    (sprite.material as THREE.SpriteMaterial).opacity = 0.85 * tick.fade * centre.appear * lerp(1, 0.6, tick.focusing);
    this.lines.commit(map.camera, map.pixelsAtOne);
  }

  dispose(): void {
    this.lines.dispose();
    this.glow.dispose();
  }

  /** The point at `angle` on an orbit of the given radius, in map space (before the map's zoom). */
  private at(orbit: Orbit, angle: number, radius: number, out: THREE.Vector3): THREE.Vector3 {
    const x = Math.sin(angle) * radius;
    const z = Math.cos(angle) * radius;
    // Tilt the orbit's plane about the X axis, then turn the tilt towards its own direction.
    out.set(x, -z * Math.sin(orbit.tilt), z * Math.cos(orbit.tilt));
    turnY(out, orbit.node, out);
    out.y += SUN_Y;
    return out;
  }
}
