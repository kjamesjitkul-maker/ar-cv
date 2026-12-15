// galaxy: the items are stars in a slowly turning spiral disc above the paper. The photo is the
// bright core and each category is one arm. Fine dust drifts around it; tapping a star draws its
// category's constellation (tapping the photo draws them all).

import * as THREE from 'three';
import type { MapNodeContent } from '../../stage/map-contract';
import type { Concept, ConceptMap, Tick } from '../core';
import { POINT_FRAGMENT, POINT_SIZE, Ribbons, hash, makeGlow } from '../fx';
import type { GlassArt } from '../glass';
import { easeOutBack, lerp, progress, smoothstep } from '../motion';
import { makeTagArt } from '../tags';
import { Spin, TAU, groupByCategory, linear, tintOf, type Rgb } from './shared';

const CENTRE_Y = 0.4;
/** The disc leans towards the reader's side of the sheet, so it reads better from there. */
const TILT = 0.26;
/** The arms: log spirals from r0 outwards, turning `wind` radians per e-fold of radius. */
const ARM = { r0: 0.06, edge: 0.56, wind: 1.25 };
/** Where the stars sit along their arm, by how many there are. */
const STAR_RADII: Record<number, number[]> = { 1: [0.33], 2: [0.27, 0.41], 3: [0.24, 0.34, 0.44], 4: [0.22, 0.3, 0.38, 0.46] };
const DUST = { arms: 3000, halo: 350, bulge: 350 };
/** No dust further out than this (it drifts 0.006 more), inside the allowed radius of 0.6. */
const DUST_RADIUS = 0.57;
const WARM = linear(0xffd59a);

const armAngle = (start: number, r: number): number => start + ARM.wind * Math.log(Math.max(r, ARM.r0) / ARM.r0);

/** A rough bell curve, from two seeds. */
const gauss = (a: number, b: number): number => Math.sqrt(-2 * Math.log(Math.max(1e-6, a))) * Math.cos(TAU * b);

export function galaxy(): Concept {
  return new Galaxy();
}

class Galaxy implements Concept {
  readonly growLength = 1.6;
  private readonly spin = new Spin(150);
  private readonly disc = new THREE.Group();
  private readonly rest: THREE.Vector3[] = []; // per node, in the disc (before the spin and the tilt)
  private readonly delayOf: number[] = [];
  private readonly groups: number[][] = []; // node indexes per category, inner to outer
  private readonly tints: Rgb[] = []; // per category
  private readonly groupOf: number[] = [];
  private material!: THREE.ShaderMaterial;
  private points!: THREE.Points;
  private lines!: Ribbons;
  private glow!: ReturnType<typeof makeGlow>;
  private constellation: number[] = []; // per category: how much of it shows (eased)

  nodeArt(node: MapNodeContent): GlassArt {
    return makeTagArt(node.label, node.category, 'star', 0.07);
  }

  build(map: ConceptMap): void {
    const groups = groupByCategory(map.nodes);
    const arms = groups.length;
    const starts = groups.map((_, c) => (c / arms) * TAU);
    groups.forEach((group, c) => {
      this.tints.push(tintOf(group[0].node?.category, 0.1));
      const radii = STAR_RADII[Math.min(4, group.length)] ?? STAR_RADII[4];
      this.groups.push(group.map((item) => item.index));
      group.forEach((item, j) => {
        const r = radii[Math.min(j, radii.length - 1)] + (j >= radii.length ? 0.03 * (j - radii.length + 1) : 0);
        const a = armAngle(starts[c], r);
        this.rest[item.index] = new THREE.Vector3(Math.sin(a) * r, (j % 2 === 0 ? 1 : -1) * 0.012, Math.cos(a) * r);
        this.delayOf[item.index] = 0.45 + r * 1.3;
        this.groupOf[item.index] = c;
      });
    });
    this.constellation = groups.map(() => 0);

    // The dust: along the arms, a soft halo, and a dense warm bulge round the core.
    const total = DUST.arms + DUST.halo + DUST.bulge;
    const position = new Float32Array(total * 3);
    const colour = new Float32Array(total * 3);
    const info = new Float32Array(total * 4); // seed, delay, size, alpha
    for (let i = 0; i < total; i += 1) {
      const h1 = hash(i * 1.31 + 0.5);
      const h2 = hash(i * 2.17 + 1.5);
      const h3 = hash(i * 3.73 + 2.5);
      const h4 = hash(i * 5.19 + 3.5);
      let x: number;
      let y: number;
      let z: number;
      let tint: Rgb;
      let size: number;
      let alpha: number;
      if (i < DUST.arms) {
        const c = i % arms;
        const r = ARM.r0 + (ARM.edge - ARM.r0) * h1 ** 0.8;
        const a = armAngle(starts[c], r) + gauss(h2, h3) * (0.07 + 0.14 * r);
        const rr = r * (1 + 0.05 * gauss(h3, h4));
        x = Math.sin(a) * rr;
        z = Math.cos(a) * rr;
        y = gauss(h4, h2) * 0.012 * (1.2 - r);
        const arm = this.tints[c];
        const white = 0.1 + 0.35 * h4;
        tint = [lerp(arm[0], 0.85, white), lerp(arm[1], 0.9, white), lerp(arm[2], 1, white)];
        size = 0.007 + 0.007 * h2 * h2;
        alpha = (0.65 + 0.35 * h3) * (1.1 - 0.5 * (r / ARM.edge));
      } else if (i < DUST.arms + DUST.halo) {
        const r = 0.12 + 0.44 * Math.sqrt(h1);
        const a = h2 * TAU;
        x = Math.sin(a) * r;
        z = Math.cos(a) * r;
        y = (h3 - 0.5) * 0.3 * (1 - r);
        tint = [0.45, 0.6, 1];
        size = 0.0045 + 0.004 * h4;
        alpha = 0.35 + 0.3 * h4;
      } else {
        const r = Math.abs(gauss(h1, h2)) * 0.06;
        const a = h3 * TAU;
        x = Math.sin(a) * r;
        z = Math.cos(a) * r;
        y = gauss(h2, h4) * 0.03;
        tint = WARM;
        size = 0.008 + 0.006 * h4;
        alpha = 0.8;
      }
      const out = Math.hypot(x, z);
      if (out > DUST_RADIUS) {
        x *= DUST_RADIUS / out;
        z *= DUST_RADIUS / out;
      }
      position.set([x, y, z], i * 3);
      colour.set(tint, i * 3);
      info.set([h4, 0.05 + 0.75 * Math.min(1, Math.hypot(x, z) / ARM.edge), size, alpha], i * 4);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
    geometry.setAttribute('tint', new THREE.BufferAttribute(colour, 3));
    geometry.setAttribute('info', new THREE.BufferAttribute(info, 4));
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        time: { value: 0 },
        grow: { value: 0 },
        fade: { value: 0 },
        drift: { value: 1 },
        halfHeight: { value: 500 },
      },
      vertexShader: /* glsl */ `
        attribute vec3 tint;
        attribute vec4 info;
        uniform float time;
        uniform float grow;
        uniform float fade;
        uniform float drift;
        varying vec4 vColour;
        ${POINT_SIZE}
        void main() {
          float t = clamp((grow - info.y) / 0.7, 0.0, 1.0);
          float e = 1.0 - pow(1.0 - t, 3.0);
          float s = info.x * 60.0;
          vec3 p = position * e; // the big bang: everything flies out from the core
          p.x += drift * 0.006 * sin(time * (0.25 + 0.3 * info.x) + s);
          p.z += drift * 0.006 * cos(time * (0.2 + 0.35 * info.x) + s * 1.7);
          p.y += drift * 0.004 * sin(time * 0.4 + s * 1.3);
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_PointSize = pointSize(info.z, mv);
          gl_Position = projectionMatrix * mv;
          float twinkle = 1.0 - drift * 0.35 * (0.5 + 0.5 * sin(time * (0.8 + 2.0 * info.x) + s));
          vColour = vec4(tint, fade * info.w * twinkle * smoothstep(0.0, 0.25, t));
        }`,
      fragmentShader: POINT_FRAGMENT,
      transparent: true,
      depthWrite: false,
    });
    this.points = new THREE.Points(geometry, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = -2;
    this.disc.add(this.points);
    this.disc.rotation.order = 'XYZ'; // turn in the disc, then lean it
    map.stage.add(this.disc);

    // The constellations: the photo, then each star of a category from the inside out.
    this.lines = new Ribbons(groups.map((group) => group.length + 1));
    this.lines.mesh.renderOrder = -1;
    map.stage.add(this.lines.mesh);
    this.glow = makeGlow(0xffd59a);
    this.glow.sprite.renderOrder = -0.5;
    map.stage.add(this.glow.sprite);
    map.textures.push((this.glow.sprite.material as THREE.SpriteMaterial).map as THREE.Texture);
  }

  update(map: ConceptMap, tick: Tick): void {
    const angle = this.spin.step(tick.dt, tick.focusing, tick.reduced);
    const zoom = tick.zoom;
    this.disc.rotation.set(TILT, angle, 0);
    this.disc.scale.setScalar(zoom);
    this.disc.position.set(0, map.pivot.y + (CENTRE_Y - map.pivot.y) * zoom, 0);
    this.disc.updateMatrix();
    const u = this.material.uniforms;
    u.time.value = tick.time;
    u.grow.value = tick.grow;
    u.fade.value = tick.fade;
    u.drift.value = tick.reduced ? 0 : 1;
    u.halfHeight.value = map.halfHeight;

    const centre = map.centre;
    centre.home.set(0, CENTRE_Y, 0);
    const p = progress(tick.grow, 0, 0.35);
    centre.appear = smoothstep(0, 0.4, p);
    centre.grow = lerp(0.2, 1, easeOutBack(p, 1.5));
    // The stars: in the disc, turned and leaned with it (the map's zoom is applied by the core).
    const cs = Math.cos(TILT);
    const sn = Math.sin(TILT);
    const ca = Math.cos(angle);
    const sa = Math.sin(angle);
    for (const item of map.nodes) {
      const r = this.rest[item.index];
      const x = r.x * ca + r.z * sa;
      const z = -r.x * sa + r.z * ca;
      item.home.set(x, CENTRE_Y + r.y * cs - z * sn, r.y * sn + z * cs);
      const q = progress(tick.grow, this.delayOf[item.index], 0.3);
      item.appear = smoothstep(0, 0.5, q);
      item.grow = lerp(0.2, 1, easeOutBack(q, 1.6));
      item.glow = tick.reduced ? 0 : 0.12 * Math.sin(tick.time * 1.7 + item.index * 2.1);
    }
    // Which constellations show: the focused star's category, or all of them for the photo.
    const focused = tick.focused;
    for (let c = 0; c < this.constellation.length; c += 1) {
      let on = 0;
      if (focused !== null) {
        if (focused === map.centre.id) on = 1;
        else for (const i of this.groups[c]) if (map.nodes[i].id === focused) on = 1;
      }
      const k = tick.reduced ? 1 : Math.min(1, tick.dt * 5);
      this.constellation[c] += (on - this.constellation[c]) * k;
    }
  }

  after(map: ConceptMap, tick: Tick): void {
    const centre = map.centre;
    for (let c = 0; c < this.groups.length; c += 1) {
      const show = this.constellation[c] * tick.fade;
      if (show < 0.003) {
        this.lines.hide(c);
        continue;
      }
      const tint = this.tints[c];
      const group = this.groups[c];
      const n = group.length + 1;
      for (let k = 0; k < n; k += 1) {
        const p = k === 0 ? centre.position : map.nodes[group[k - 1]].position;
        // Drawn out from the core, star by star.
        const a = 0.85 * show * smoothstep((k - 1) / n, k / n, show);
        this.lines.point(c, k, p.x, p.y, p.z, k === 0 ? 0.8 : 1.6, lerp(tint[0], 1, 0.3), lerp(tint[1], 1, 0.3), lerp(tint[2], 1, 0.3), a);
      }
    }
    // The core's glow, behind the photo.
    const pulse = tick.reduced ? 1 : 0.94 + 0.06 * Math.sin(tick.time * 1.3);
    const sprite = this.glow.sprite;
    sprite.position.copy(centre.position);
    sprite.scale.setScalar(0.62 * pulse * tick.zoom * Math.max(0.3, centre.grow));
    (sprite.material as THREE.SpriteMaterial).opacity = 0.75 * tick.fade * centre.appear * lerp(1, 0.6, tick.focusing);
    this.lines.commit(map.camera, map.pixelsAtOne);
  }

  dispose(): void {
    this.points.geometry.dispose();
    this.material.dispose();
    this.lines.dispose();
    this.glow.dispose();
  }
}
