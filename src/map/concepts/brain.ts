// brain: a see-through brain of a few thousand small glowing dots over the QR code, seen from the
// side: two halves with folds and a cerebellum, its front towards the reader's right. It turns
// slowly to face the reader and sways a little. In the grow-in the dots rise from the paper.
//
// With the CV's parts (MapContent.parts; James, 15 Dec 2026) the brain is the menu. Each part is a
// lobe in its own colour, from the back of the brain over the top to the front (Background, where I
// come from; Obsessions; What's next), so it reads from left to right, past to future, each with a
// label joined to the photo by a line with pulses of light. Tapping a part dives into it: its dots
// spread into a field of stars round the photo and its items come out onto a ring round it, while
// the other parts gather into small balls of dots low down in front, which take the reader straight
// there. The photo's label turns into "‹ Back": tapping it puts the brain together again. Browsing
// the cards carries on into the next part by itself (focus() dives into the item's part).
//
// Without parts, every item sits on the ring and the brain stays whole.

import * as THREE from 'three';
import { CENTRE_ID, type MapNodeContent, type MapPart } from '../../stage/map-contract';
import type { Concept, ConceptMap, Item, Tick } from '../core';
import { POINT_FRAGMENT, POINT_SIZE, Ribbons, Sparks, hash } from '../fx';
import type { GlassArt } from '../glass';
import { clamp01, easeOutBack, lerp, progress, smoothstep } from '../motion';
import { makePartArt, makeTagArt } from '../tags';
import { Spin, TAU, linearOf, tintOf, turnY, type Rgb } from './shared';

/** The brain, in its own frame before it is turned to show its side: +z is its front. */
const CENTRE = new THREE.Vector3(0, 0.44, 0);
/** Each half: its centre's distance from the middle, and its radii. Fills most of the allowed space. */
const HALF = { offset: 0.135, rx: 0.19, ry: 0.24, rz: 0.44 };
const CEREBELLUM = { y: 0.29, z: -0.32, rx: 0.16, ry: 0.085, rz: 0.1 };
const DOTS = 4200;
const FLIGHT = 0.7; // seconds a dot takes to rise from the paper
const PULSES = 2; // per line
const FLASHES = 14; // dots that light up for a moment
const LABELS_AT = 0.95; // grow-in: when the first label lights up

/** A colour per part (sRGB), in CV order. The brain shows up to four parts as lobes. */
const PART_COLOURS: readonly (readonly [number, number, number])[] = [
  [61, 139, 255], // blue
  [154, 108, 255], // violet
  [255, 120, 73], // coral
  [37, 194, 154], // teal
];
const MAX_PARTS = PART_COLOURS.length;
/** Without parts: the earlier brain's two colours, one per half. */
const HALF_COLOURS = [0x4f9dff, 0xa77bff];

/**
 * The parts' labels, as angles round the brain's middle seen from the side (0° below it, 90° behind,
 * 180° above, 270° in front), kept between these two; how far out from the surface they float; and
 * how far back from the reader (the top one more, so it never covers the photo, even seen from above).
 */
const LABEL = { from: 100, to: 260, out: 0.07, back: 0.08, topBack: 0.22 };
/** The brain turns to face the reader at this rate (1/s), and sways this far (radians) every so many seconds. */
const FACE_RATE = 1.6;
const SWAY = { angle: 0.22, seconds: 14 };
/** Diving into a part, or back out: seconds (and with reduced motion, a fade instead). */
const DIVE = { seconds: 0.9, reduced: 0.4 };
/**
 * The field of stars a part becomes: an ellipsoid round the photo (centre height, radius across and
 * up), empty in the middle (hollow, as a share of the radius); one turn in turnSeconds.
 */
const STARS = { y: 0.42, across: 0.56, up: 0.35, hollow: 0.3, turnSeconds: 150 };
/**
 * Inside a part, its items go round the photo on a ring tilted towards the reader (the back higher,
 * the front lower), so none ever covers the photo. They use the clock from 7:30 round the top to
 * 4:30 as the reader sees it (from + span, in degrees), leaving the front free for the other parts.
 */
const RING = { radius: 0.4, y: 0.44, tilt: 0.12, from: 225, span: 270, jitter: 0.02, bob: 0.006 };
/**
 * The other parts, while inside one: small balls of dots low down in front, this far apart (degrees),
 * their labels at this scale. The ball's radius, and the share of the part's dots that make it.
 */
const DOCK = { radius: 0.5, y: 0.24, spread: 32, scale: 0.62, ball: 0.055, ballShare: 0.3 };

// Where a part's dots are: in the brain, in the field of stars, or in a small ball.
const IN_BRAIN = 0;
const IN_STARS = 1;
const IN_BALL = 2;

const ease = (t: number): number => t * t * (3 - 2 * t);

export function brain(parts: readonly MapPart[] = []): Concept {
  return new Brain(parts);
}

class Brain implements Concept {
  readonly growLength = 1.7;
  readonly backLabel: string | undefined;
  private readonly partIds: string[];
  private readonly stars = new Spin(STARS.turnSeconds);
  private readonly group = new THREE.Group();
  private readonly targets = new Float32Array(DOTS * 3);
  private readonly skies = new Float32Array(DOTS * 3);
  /** The dots of each part, for the flashes. */
  private readonly dotsOf: number[][] = [];
  private dotCount = 0;
  /** Each part's label in the menu, in the brain's frame once turned to show its side. */
  private readonly lobes: THREE.Vector3[] = [];
  /** Each node's part (-1: no parts), its place among its part's items and how many those are. */
  private readonly nodePart: number[] = [];
  private readonly slot: number[] = [];
  private readonly slots: number[] = [];
  private readonly nodeTint: Rgb[] = [];
  private readonly partTint: Rgb[] = [];
  private material!: THREE.ShaderMaterial;
  private points!: THREE.Points;
  private lines!: Ribbons;
  private sparks!: Sparks;
  private readonly orbs = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];

  // The view: -1 is the whole brain (the menu), otherwise the part the reader is inside. The map
  // moves from `from` to `to` (k from 0 to 1); a request that arrives on the way waits in `queued`.
  private from = -1;
  private to = -1;
  private k = 1;
  private queued: number | null = null;
  private lastFocused: string | null = null;
  private facing = 0;
  private faced = false;
  private angle = 0;
  /** How much each part shows as a label in the menu this frame (for its line). */
  private readonly menuShare: number[] = [];

  // Scratch
  private readonly toward = new THREE.Vector3(0, 0, 1);
  private readonly side = new THREE.Vector3(1, 0, 0);
  private readonly inverse = new THREE.Matrix4();
  private readonly a = new THREE.Vector3();
  private readonly b = new THREE.Vector3();
  private readonly v = new THREE.Vector3();
  private readonly w = new THREE.Vector3();

  constructor(parts: readonly MapPart[]) {
    this.partIds = parts.map((part) => part.id);
    this.backLabel = parts.length > 0 ? '‹ Back' : undefined;
    for (let i = 0; i < parts.length; i += 1) this.partTint.push(linearOf(colourOf(i), 0.2));
  }

  nodeArt(node: MapNodeContent): GlassArt {
    const part = this.partOfNode(node);
    return part < 0
      ? makeTagArt(node.label, node.category, 'neuron', 0.06)
      : makeTagArt(node.label, node.category, 'neuron', 0.06, colourOf(part));
  }

  partArt(part: MapPart, index: number): GlassArt {
    return makePartArt(part.label, colourOf(index));
  }

  tap(map: ConceptMap, id: string): boolean {
    const part = map.parts.findIndex((item) => item.id === id);
    if (part >= 0) {
      this.go(part);
      return true;
    }
    if (id === CENTRE_ID && this.target() >= 0) {
      this.go(-1);
      return true;
    }
    return false;
  }

  build(map: ConceptMap): void {
    const parts = map.parts.length;
    const lobes = Math.min(parts, MAX_PARTS);
    const start = new Float32Array(DOTS * 3);
    const info = new Float32Array(DOTS * 4); // delay, seed, tone, size
    const partOf = new Float32Array(DOTS);
    for (let i = 0; i < Math.max(lobes, 2); i += 1) this.dotsOf.push([]);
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
      let half = 0;
      const cerebellum = pick < 0.13;
      if (cerebellum) {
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
        half = side < 0 ? 0 : 1;
      }
      // Its part: seen from the side, the brain is cut into equal angles, from below it round the
      // back, over the top and down the front. The cerebellum goes with the back.
      let part = half;
      if (lobes > 0) {
        part = 0;
        if (!cerebellum) {
          const up = (y - CENTRE.y) / HALF.ry;
          const ahead = z / HALF.rz;
          const angle = (Math.atan2(-ahead, -up) / TAU) * 360;
          part = Math.min(lobes - 1, Math.floor((angle < 0 ? angle + 360 : angle) / (360 / lobes)));
        }
      }
      // The brain shows its side: its front (+z) turns to +x, the reader's right.
      const tx = z;
      const tz = -x;
      this.targets.set([tx, y, tz], n * 3);
      // It starts on the paper below where it ends up, spread out a little.
      let sx = tx * (1.1 + 0.25 * hash(s * 23.1)) + (hash(s * 29.7) - 0.5) * 0.12;
      let sz = tz * (1.1 + 0.25 * hash(s * 23.1)) + (hash(s * 31.3) - 0.5) * 0.12;
      const r = Math.hypot(sx, sz);
      if (r > 0.55) {
        sx *= 0.55 / r;
        sz *= 0.55 / r;
      }
      start.set([sx, 0.003, sz], n * 3);
      // Its star: anywhere in the field, more of them further out, none close round the photo.
      const su = hash(s * 43.7) * 2 - 1;
      const sphi = hash(s * 47.3) * TAU;
      const sr = Math.sqrt(1 - su * su);
      const reach = STARS.hollow + (1 - STARS.hollow) * Math.cbrt(hash(s * 53.9));
      this.skies.set(
        [sr * Math.cos(sphi) * reach * STARS.across, STARS.y + su * reach * STARS.up, sr * Math.sin(sphi) * reach * STARS.across],
        n * 3,
      );
      info.set([0.5 * hash(s * 37.9) + 0.25 * ((y - 0.2) / 0.45), hash(s * 41.3), tone, size], n * 4);
      partOf[n] = part;
      this.dotsOf[part].push(n);
      n += 1;
    }
    this.dotCount = n;

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(this.targets, 3));
    geometry.setAttribute('start', new THREE.BufferAttribute(start, 3));
    geometry.setAttribute('sky', new THREE.BufferAttribute(this.skies, 3));
    geometry.setAttribute('info', new THREE.BufferAttribute(info, 4));
    geometry.setAttribute('part', new THREE.BufferAttribute(partOf, 1));
    geometry.setDrawRange(0, n);
    const colour = (i: number): THREE.Vector3 =>
      new THREE.Vector3(...(lobes > 0 ? linearOf(colourOf(i)) : linearOf(srgbOf(HALF_COLOURS[i % 2]))));
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        time: { value: 0 },
        grow: { value: 0 },
        fade: { value: 0 },
        twinkle: { value: 1 },
        reduced: { value: 0 },
        halfHeight: { value: 500 },
        starSpin: { value: 0 },
        progress: { value: 1 },
        fromState: { value: new THREE.Vector4() },
        toState: { value: new THREE.Vector4() },
        orb0: { value: this.orbs[0] },
        orb1: { value: this.orbs[1] },
        orb2: { value: this.orbs[2] },
        orb3: { value: this.orbs[3] },
        colour0: { value: colour(0) },
        colour1: { value: colour(1) },
        colour2: { value: colour(2) },
        colour3: { value: colour(3) },
      },
      vertexShader: /* glsl */ `
        attribute vec3 start;
        attribute vec3 sky;
        attribute vec4 info;
        attribute float part;
        uniform float time;
        uniform float grow;
        uniform float fade;
        uniform float twinkle;
        uniform float reduced;
        uniform float starSpin;
        uniform float progress;
        uniform vec4 fromState;
        uniform vec4 toState;
        uniform vec3 orb0;
        uniform vec3 orb1;
        uniform vec3 orb2;
        uniform vec3 orb3;
        uniform vec3 colour0;
        uniform vec3 colour1;
        uniform vec3 colour2;
        uniform vec3 colour3;
        varying vec4 vColour;
        ${POINT_SIZE}
        vec3 anchorIn(float state, vec3 brain, vec3 star, vec3 ball) {
          return state < 0.5 ? brain : (state < 1.5 ? star : ball);
        }
        // Stars vary in size; in a ball the dots are smaller, and most of them fade away.
        float sizeIn(float state, float seed) {
          return state < 0.5 ? 1.0 : (state < 1.5 ? 0.85 + 1.1 * seed * seed : 0.6);
        }
        float shownIn(float state, float seed) {
          return state > 1.5 && seed > ${DOCK.ballShare.toFixed(2)} ? 0.0 : 1.0;
        }
        void main() {
          float t = clamp((grow - info.x) / ${FLIGHT.toFixed(2)}, 0.0, 1.0);
          float e = 1.0 - pow(1.0 - t, 3.0);
          vec3 brain = mix(start, position, e);
          brain.y += sin(t * 3.14159) * 0.05;

          float a;
          float b;
          vec3 orb;
          vec3 tint;
          if (part < 0.5) { a = fromState.x; b = toState.x; orb = orb0; tint = colour0; }
          else if (part < 1.5) { a = fromState.y; b = toState.y; orb = orb1; tint = colour1; }
          else if (part < 2.5) { a = fromState.z; b = toState.z; orb = orb2; tint = colour2; }
          else { a = fromState.w; b = toState.w; orb = orb3; tint = colour3; }

          float seed = info.y;
          float c = cos(starSpin);
          float s = sin(starSpin);
          vec3 star = vec3(sky.x * c + sky.z * s, sky.y, -sky.x * s + sky.z * c);
          vec3 outward = sky - vec3(0.0, ${STARS.y.toFixed(2)}, 0.0) + vec3(0.0, 1e-4, 0.0);
          vec3 ball = orb + normalize(outward) * ${DOCK.ball.toFixed(3)} * (0.82 + 0.18 * seed);

          // Each dot sets off a little after the one before, so the change ripples through.
          float moving = abs(a - b) > 0.5 ? 1.0 : 0.0;
          float k = smoothstep(seed * 0.4, seed * 0.4 + 0.6, progress);
          vec3 pa = anchorIn(a, brain, star, ball);
          vec3 pb = anchorIn(b, brain, star, ball);
          vec3 p = mix(pa, pb, k);
          p.y += sin(k * 3.14159) * 0.03 * moving;
          float shown = mix(shownIn(a, seed), shownIn(b, seed), k);
          if (reduced > 0.5) {
            // No flight: they fade out where they were and in where they go.
            k = step(0.5, progress);
            p = mix(pa, pb, k);
            shown = mix(shownIn(a, seed), shownIn(b, seed), k) * mix(1.0, abs(1.0 - 2.0 * progress), moving);
          }
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_PointSize = pointSize(info.w * mix(sizeIn(a, seed), sizeIn(b, seed), k), mv);
          gl_Position = projectionMatrix * mv;

          float starry = mix(a > 0.5 && a < 1.5 ? 1.0 : 0.0, b > 0.5 && b < 1.5 ? 1.0 : 0.0, k);
          float tw = 1.0 - twinkle * (0.35 + 0.3 * starry) * (0.5 + 0.5 * sin(time * (0.7 + seed * 1.9) + seed * 50.0));
          vec3 colour = mix(tint, vec3(1.0), info.z * 0.35 + starry * 0.35 * seed);
          vColour = vec4(colour, fade * smoothstep(0.0, 0.2, t) * tw * shown);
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

    // Each part's label floats just outside its lobe, seen from the side.
    for (let i = 0; i < parts; i += 1) {
      const middle = ((i + 0.5) / Math.max(1, lobes)) * 360;
      const angle = (Math.min(LABEL.to, Math.max(LABEL.from, middle)) / 360) * TAU;
      const ahead = -Math.sin(angle);
      const up = -Math.cos(angle);
      const along = ahead * HALF.rz;
      const height = up * HALF.ry * (up < 0 ? 0.8 : 1);
      const length = Math.hypot(along, height) || 1;
      this.lobes.push(
        new THREE.Vector3(
          along + (along / length) * LABEL.out,
          CENTRE.y + height + (height / length) * LABEL.out,
          -(Math.abs(ahead) < 0.5 ? LABEL.topBack : LABEL.back),
        ),
      );
      this.menuShare.push(1);
    }

    // The items: each one's part, and its place among its part's items.
    const count = new Array<number>(Math.max(parts, 1)).fill(0);
    for (const item of map.nodes) {
      const part = parts > 0 ? Math.max(0, this.partOfNode(item.node)) : -1;
      this.nodePart.push(part);
      this.slot.push(count[Math.max(part, 0)]);
      count[Math.max(part, 0)] += 1;
      this.nodeTint.push(part >= 0 ? this.partTint[part] : tintOf(item.node?.category, 0.2));
    }
    for (const part of this.nodePart) this.slots.push(count[Math.max(part, 0)]);

    const lines = map.nodes.length + parts;
    this.lines = new Ribbons(new Array<number>(lines).fill(2));
    this.lines.mesh.renderOrder = -1;
    map.stage.add(this.lines.mesh);
    this.sparks = new Sparks(lines * PULSES + FLASHES);
    this.sparks.points.renderOrder = -0.5;
    map.stage.add(this.sparks.points);
  }

  update(map: ConceptMap, tick: Tick): void {
    const dt = tick.dt;
    // Turn, lazily, to face the reader.
    const cx = map.camera.x;
    const cz = map.camera.z;
    if (cx * cx + cz * cz > 0.0025) {
      const want = Math.atan2(cx, cz);
      if (!this.faced) this.facing = want;
      const d = Math.atan2(Math.sin(want - this.facing), Math.cos(want - this.facing));
      this.facing += d * (1 - Math.exp(-dt * FACE_RATE));
      this.faced = true;
    }
    this.toward.set(Math.sin(this.facing), 0, Math.cos(this.facing));
    this.side.set(Math.cos(this.facing), 0, -Math.sin(this.facing));
    const sway = tick.reduced ? 0 : SWAY.angle * Math.sin((tick.time * TAU) / SWAY.seconds);
    this.angle = this.facing + sway;
    this.group.rotation.y = this.angle;
    map.zoomAbout(this.group, tick.zoom);
    this.group.updateMatrix();

    // A card for an item in another part (browsing) dives into that part.
    if (tick.focused !== this.lastFocused) {
      this.lastFocused = tick.focused;
      const part = this.partOfId(map, tick.focused);
      if (part >= 0) this.go(part);
    }
    if (this.k < 1) this.k = Math.min(1, this.k + dt / (tick.reduced ? DIVE.reduced : DIVE.seconds));
    if (this.k >= 1 && this.queued !== null) {
      this.from = this.to;
      this.to = this.queued;
      this.queued = null;
      this.k = 0;
    }
    const { from, to, k } = this;
    const flying = !tick.reduced;
    const e = flying ? ease(k) : k < 0.5 ? 0 : 1;

    const u = this.material.uniforms;
    u.time.value = tick.time;
    u.grow.value = tick.grow;
    u.fade.value = tick.fade;
    u.twinkle.value = tick.reduced ? 0 : 1;
    u.reduced.value = tick.reduced ? 1 : 0;
    u.halfHeight.value = map.halfHeight;
    u.starSpin.value = this.stars.step(dt, tick.focusing, tick.reduced);
    u.progress.value = k;
    const fromState = u.fromState.value as THREE.Vector4;
    const toState = u.toState.value as THREE.Vector4;
    for (let i = 0; i < MAX_PARTS; i += 1) {
      fromState.setComponent(i, stateOf(i, from, map.parts.length));
      toState.setComponent(i, stateOf(i, to, map.parts.length));
    }

    // The photo: its label turns into the way back half-way into a part, dipping as it changes.
    const centre = map.centre;
    centre.home.copy(CENTRE);
    map.showBack((k < 0.5 ? from : to) >= 0);
    const dip = (from >= 0) !== (to >= 0) ? 1 - smoothstep(0, 0.22, Math.abs(k - 0.5)) : 0;
    centre.appear = progress(tick.grow, 0.1, 0.25) * (1 - 0.7 * dip);
    centre.grow = lerp(0.4, 1, easeOutBack(progress(tick.grow, 0.1, 0.45), 1.4));

    // The parts: a label on each lobe in the menu; inside a part, the others go down to the dock.
    for (const item of map.parts) {
      const i = item.index;
      const a = this.partPlace(i, from, this.a);
      const b = this.partPlace(i, to, this.b);
      item.home.lerpVectors(a, b, e);
      const shownA = from === i ? 0 : 1;
      const shownB = to === i ? 0 : 1;
      let show = shownA === shownB ? shownA : shownB > shownA ? smoothstep(0.55, 1, k) : 1 - smoothstep(0, 0.45, k);
      if (!flying && a.distanceToSquared(b) > 1e-6) show *= Math.abs(1 - 2 * k); // a fade, not a move
      const at = LABELS_AT + i * 0.12;
      item.appear = show * progress(tick.grow, at, 0.15);
      const scaleA = from === -1 ? 1 : from === i ? 0.7 : DOCK.scale;
      const scaleB = to === -1 ? 1 : to === i ? 0.7 : DOCK.scale;
      item.grow = lerp(scaleA, scaleB, e) * lerp(0.3, 1, easeOutBack(progress(tick.grow, at, 0.3), 1.6));
      this.menuShare[i] = lerp(from === -1 ? 1 : 0, to === -1 ? 1 : 0, e);
      item.glow = 0.4 * this.menuShare[i] * this.pulseGlow(tick, map.nodes.length + i);
    }

    // The items: on the ring while inside their part, else gathered into their part's label.
    for (const item of map.nodes) {
      const j = item.index;
      const part = this.nodePart[j];
      const inA = part < 0 || from === part;
      const inB = part < 0 || to === part;
      let kj = 1;
      if (inA !== inB) kj = clamp01((k - (inB ? 0.1 + this.slot[j] * 0.05 : this.slot[j] * 0.03)) / 0.55);
      const a = inA ? this.ringPlace(j, tick, this.a) : this.partPlace(part, from, this.a);
      const b = inB ? this.ringPlace(j, tick, this.b) : this.partPlace(part, to, this.b);
      item.home.lerpVectors(a, b, flying ? ease(kj) : kj < 0.5 ? 0 : 1);
      let show: number;
      if (inA === inB) show = inA ? 1 : 0;
      else if (inB) show = flying ? smoothstep(0, 0.4, kj) : smoothstep(0.5, 1, kj);
      else show = flying ? 1 - smoothstep(0.6, 1, kj) : 1 - smoothstep(0, 0.5, kj);
      const at = LABELS_AT + j * 0.04;
      item.appear = show * (part < 0 ? progress(tick.grow, at, 0.15) : 1);
      const out = inB ? kj : 1 - kj;
      item.grow =
        (inA === inB || !flying ? 1 : lerp(0.35, 1, easeOutBack(out, 1.4))) *
        (part < 0 ? lerp(0.3, 1, easeOutBack(progress(tick.grow, at, 0.3), 1.6)) : 1);
      item.glow = 0.4 * this.pulseGlow(tick, j);
    }
  }

  after(map: ConceptMap, tick: Tick): void {
    // The balls of dots follow their parts' labels down to the dock and back.
    this.inverse.copy(this.group.matrix).invert();
    for (let i = 0; i < Math.min(map.parts.length, MAX_PARTS); i += 1) {
      this.orbs[i].copy(map.parts[i].position).applyMatrix4(this.inverse);
    }

    // A line with pulses from the photo to each item on the ring and to each label in the menu.
    const centre = map.centre;
    const nodes = map.nodes.length;
    for (let line = 0; line < nodes + map.parts.length; line += 1) {
      const isNode = line < nodes;
      const item = isNode ? map.nodes[line] : map.parts[line - nodes];
      const at = isNode ? (this.nodePart[line] < 0 ? LABELS_AT + line * 0.04 : 0) : LABELS_AT + (line - nodes) * 0.12;
      const drawn = progress(tick.grow, at + 0.1, 0.3);
      const share = isNode ? 1 : this.menuShare[line - nodes];
      const alpha =
        0.7 * tick.fade * drawn * share * Math.min(centre.appear, item.appear) * lerp(1, 0.35, item.dim.value) * lerp(1, 0.5, item.far);
      if (alpha < 0.003) {
        this.lines.hide(line);
        for (let j = 0; j < PULSES; j += 1) this.sparks.hide(line * PULSES + j);
        continue;
      }
      const tint = isNode ? this.nodeTint[line] : this.partTint[line - nodes];
      const a = centre.position;
      this.v.lerpVectors(a, item.position, drawn);
      this.lines.point(line, 0, a.x, a.y, a.z, 1.8, 0.45, 0.7, 1, alpha);
      this.lines.point(line, 1, this.v.x, this.v.y, this.v.z, 1.3, tint[0], tint[1], tint[2], alpha * 0.8);
      for (let j = 0; j < PULSES; j += 1) {
        const phase = this.phase(tick.time, line, j);
        this.w.lerpVectors(a, item.position, phase);
        const on = tick.reduced ? 0 : Math.sin(Math.PI * phase) * drawn;
        this.sparks.set(line * PULSES + j, this.w.x, this.w.y, this.w.z, 0.02, tint[0], tint[1], tint[2], 1.8 * on * alpha);
      }
    }

    // A few dots flash for a moment, here and there: in the brain, or among the stars inside a part.
    const base = (nodes + map.parts.length) * PULSES;
    const settled = this.k >= 1 && this.queued === null;
    const view = this.to;
    const pool = view >= 0 && view < this.dotsOf.length ? this.dotsOf[view] : null;
    const spin = this.material.uniforms.starSpin.value as number;
    for (let f = 0; f < FLASHES; f += 1) {
      const clock = tick.time * 0.9 + f * 0.371;
      const slot = Math.floor(clock);
      const pick = hash(slot * 7.7 + f * 13.1);
      const off = tick.reduced || !settled || (view >= 0 && (pool === null || pool.length === 0));
      const on = off ? 0 : Math.sin(Math.PI * (clock - slot)) ** 2 * tick.fade * smoothstep(1.2, 1.6, tick.grow);
      if (pool !== null && pool.length > 0) {
        turnY(this.v.fromArray(this.skies, pool[Math.floor(pick * pool.length) % pool.length] * 3), spin, this.v);
      } else {
        this.v.fromArray(this.targets, (Math.floor(pick * this.dotCount) % Math.max(1, this.dotCount)) * 3);
      }
      this.v.applyMatrix4(this.group.matrix);
      this.sparks.set(base + f, this.v.x, this.v.y, this.v.z, 0.035, 0.75, 0.85, 1, 0.8 * on);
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

  // --- the views ---

  /** Where the map is going: -1 for the whole brain, else a part. */
  private target(): number {
    return this.queued ?? this.to;
  }

  /** Moves to a view: at once when still, back the way it came when asked to, else next. */
  private go(view: number): void {
    if (view === this.target()) return;
    if (this.k >= 1) {
      this.from = this.to;
      this.to = view;
      this.k = 0;
    } else if (view === this.from && this.queued === null) {
      this.from = this.to;
      this.to = view;
      this.k = 1 - this.k;
    } else {
      this.queued = view;
    }
  }

  /** Where part i's label sits in a view: on its lobe in the menu (and while it is open), else in the dock. */
  private partPlace(i: number, view: number, out: THREE.Vector3): THREE.Vector3 {
    if (view === -1 || view === i) return turnY(this.lobes[i], this.angle, out);
    const docked = this.lobes.length - 1;
    const place = i < view ? i : i - 1;
    return this.around(180 - (place - (docked - 1) / 2) * DOCK.spread, DOCK.radius, DOCK.y, out);
  }

  /** Where item j sits on the ring round the photo, for the reader's view. */
  private ringPlace(j: number, tick: Tick, out: THREE.Vector3): THREE.Vector3 {
    const clock = RING.from + ((this.slot[j] + 0.5) * RING.span) / this.slots[j];
    const radius = RING.radius + (hash(j * 3.7 + 1) - 0.5) * 2 * RING.jitter;
    const bob = tick.reduced ? 0 : Math.sin(tick.time * 1.43 + j * 1.9) * RING.bob;
    const y = RING.y + RING.tilt * Math.cos((clock / 360) * TAU) + (hash(j * 5.3 + 2) - 0.5) * 2 * RING.jitter + bob;
    return this.around(clock, radius, y, out);
  }

  /** A point round the photo by the clock as the reader sees it (12 at the back, 3 on the right). */
  private around(clock: number, radius: number, y: number, out: THREE.Vector3): THREE.Vector3 {
    const angle = (clock / 360) * TAU;
    const across = Math.sin(angle) * radius;
    const back = Math.cos(angle) * radius;
    return out.set(this.side.x * across - this.toward.x * back, y, this.side.z * across - this.toward.z * back);
  }

  private partOfNode(node: MapNodeContent | null): number {
    return node?.part === undefined ? -1 : this.partIds.indexOf(node.part);
  }

  private partOfId(map: ConceptMap, id: string | null): number {
    if (id === null || map.parts.length === 0) return -1;
    const node = map.nodes.find((item: Item) => item.id === id);
    return node ? this.nodePart[node.index] : -1;
  }

  /** How bright the end of a line is: a pulse has just reached it. */
  private pulseGlow(tick: Tick, line: number): number {
    if (tick.reduced) return 0;
    let glow = 0;
    for (let j = 0; j < PULSES; j += 1) glow = Math.max(glow, smoothstep(0.82, 1, this.phase(tick.time, line, j)));
    return glow;
  }

  /** Where pulse j on a line is: 0 at the photo, 1 at its end. */
  private phase(time: number, line: number, j: number): number {
    const x = time * 0.45 + line * 0.173 + j / PULSES;
    return x - Math.floor(x);
  }
}

/** Where part i's dots are in a view. */
function stateOf(i: number, view: number, parts: number): number {
  if (parts === 0 || view === -1) return IN_BRAIN;
  return view === i ? IN_STARS : IN_BALL;
}

function colourOf(part: number): readonly [number, number, number] {
  return PART_COLOURS[Math.min(part, MAX_PARTS - 1)];
}

function srgbOf(hex: number): [number, number, number] {
  return [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
}
