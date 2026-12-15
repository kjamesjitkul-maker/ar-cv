// What every concept map (?map=...) shares: the photo and the items as camera-facing sprites, the
// lost-and-found fades, the grow-in clock, focus, hover, the depth cue, keeping everything inside
// the allowed space, tapping, the early shader compile and dispose(). A concept (concepts/*.ts)
// only adds its look: how the items are drawn, where they sit, and what is drawn around them.
// A concept that shows the CV's parts (MapContent.parts) also gets a sprite per part, handles the
// taps on them (tap()) and may give the photo a second label for the way back.

import * as THREE from 'three';
import {
  CENTRE_ID,
  type MapContext,
  type MapFrame,
  type MapModule,
  type MapNodeContent,
  type MapPart,
} from '../stage/map-contract';
import { CENTRE, DEPTH, FOCUS, HIT, HOVER, MOTION, PREVIEW_IMAGE_WAIT_MS, SPACE } from './config';
import { freeArt, loadImage, makePhotoArt, type GlassArt, type PhotoArt } from './glass';
import { Spring, clamp01, easeInOutSine, lerp, smoothstep } from './motion';

export interface Item {
  readonly id: string;
  /** The photo, a node (an item of the CV) or one of the CV's parts. */
  readonly kind: 'centre' | 'node' | 'part';
  /** CV order among its kind (map.nodes[index], map.parts[index]); -1 for the centre. */
  readonly index: number;
  readonly node: MapNodeContent | null;
  readonly part: MapPart | null;
  readonly art: GlassArt;
  readonly sprite: THREE.Sprite;
  readonly material: THREE.SpriteMaterial;
  /** Radius of its tap sphere at scale 1, before the spare. */
  readonly reach: number;
  /** Where it rests this frame, in map space: set by the concept every frame. */
  readonly home: THREE.Vector3;
  /** Where it is drawn this frame, in map space, after focus and the allowed space. */
  readonly position: THREE.Vector3;
  readonly focus: Spring;
  readonly dim: Spring;
  readonly hover: Spring;
  /** Set by the concept every frame: visibility (0 to 1), a scale for its grow-in, extra brightness. */
  appear: number;
  grow: number;
  glow: number;
  /** This frame's depth cue (0 near, 1 far behind), scale and opacity. */
  far: number;
  scale: number;
  opacity: number;
}

type Writable<T> = { -readonly [K in keyof T]: T[K] };

/** What a concept gets each frame. */
export interface Tick {
  readonly dt: number;
  readonly time: number;
  /** Seconds into the first appearance; growLength once it is over (and from the start with reduced motion). */
  readonly grow: number;
  /** Shown: 0 to 1, eased. Multiply the decoration's opacity by it. */
  readonly fade: number;
  readonly reduced: boolean;
  readonly focused: string | null;
  /** 0 to 1, eased: a card is open. */
  readonly focusing: number;
  /** The whole map's scale about the pivot (a little smaller while a card is open or while fading). */
  readonly zoom: number;
}

export interface Concept {
  /** Seconds the first appearance takes. */
  readonly growLength: number;
  /** Depth cue strength: 1 as in the crown, 0 for none. */
  readonly depth?: number;
  /** Art for one item. */
  nodeArt(node: MapNodeContent, index: number, count: number): GlassArt;
  /** Optional: art for one of the CV's parts. Only a concept with it shows parts. */
  partArt?(part: MapPart, index: number, count: number): GlassArt;
  /** Optional: a second label for the photo (the way back out of a part), shown with map.showBack(). */
  readonly backLabel?: string;
  /** Optional: a tap the concept handles itself (MapModule.tap). */
  tap?(map: ConceptMap, id: string): boolean;
  /** Once, after the items exist: build the decoration and add it to map.stage. */
  build(map: ConceptMap): void;
  /** Each frame, before the items are placed: set every item's home, appear, grow and glow. */
  update(map: ConceptMap, tick: Tick): void;
  /** Each frame, after the items are placed (item.position is final): lines, pulses. */
  after(map: ConceptMap, tick: Tick): void;
  dispose(): void;
}

export class ConceptMap implements MapModule {
  readonly root = new THREE.Group();
  /** Everything drawn, in map space. Hidden once faded out. */
  readonly stage = new THREE.Group();
  readonly items: Item[] = [];
  readonly centre: Item;
  readonly nodes: Item[] = [];
  /** The CV's parts, when the content has them and the concept shows them. */
  readonly parts: Item[] = [];
  readonly renderer: THREE.WebGLRenderer;
  readonly reduced: boolean;
  /** The point the whole map shrinks towards. */
  readonly pivot = new THREE.Vector3(0, CENTRE.y, 0);
  /** Textures to upload before the first frame (the items' are added already). */
  readonly textures: THREE.Texture[] = [];

  // The camera this frame, in map space: its position, right and up; screen pixels per map unit
  // seen from one unit away (CSS pixels), and half the drawing buffer's height (device pixels).
  readonly camera = new THREE.Vector3();
  readonly right = new THREE.Vector3();
  readonly up = new THREE.Vector3();
  pixelsAtOne = 1000;
  halfHeight = 500;

  private readonly concept: Concept;
  private readonly imagesLoaded: Promise<unknown>;
  /** The photo with the concept's back label, the same size as the photo's own art. */
  private readonly backArt: PhotoArt | null;
  private fade = 0;
  private fadeTarget = 0;
  private growTime = -1;
  private readonly focusing = new Spring(0);
  private readonly zoom = new Spring(1);
  private focusedId: string | null = null;
  private hoveredId: string | null = null;
  private warmedUp = false;
  private disposed = false;
  private readonly tick: Writable<Tick> = { dt: 0, time: 0, grow: 0, fade: 0, reduced: false, focused: null, focusing: 0, zoom: 1 };

  // Scratch
  private readonly quaternion = new THREE.Quaternion();
  private readonly rootQuaternion = new THREE.Quaternion();
  private readonly size = new THREE.Vector2();
  private readonly sphere = new THREE.Sphere();
  private readonly a = new THREE.Vector3();
  private readonly b = new THREE.Vector3();
  private readonly c = new THREE.Vector3();
  private readonly d = new THREE.Vector3();
  private readonly e = new THREE.Vector3();

  constructor(context: MapContext, concept: Concept) {
    this.renderer = context.renderer;
    this.reduced = context.reducedMotion;
    this.concept = concept;
    this.root.name = 'cv-map';
    this.stage.visible = false;
    this.root.add(this.stage);

    const loads: Promise<void>[] = [];
    const { centre, nodes } = context.content;
    const back = concept.backLabel;
    const photo = makePhotoArt(centre.label, back);
    this.backArt = back === undefined ? null : makePhotoArt(back, centre.label);
    if (this.backArt) this.textures.push(this.backArt.texture);
    this.centre = this.makeItem('centre', CENTRE_ID, -1, null, null, photo, photo.radius);
    this.centre.home.copy(this.pivot);
    if (centre.photo) loads.push(this.loadInto(centre.photo, photo, this.backArt));
    nodes.forEach((node, index) => {
      const art = concept.nodeArt(node, index, nodes.length);
      const item = this.makeItem('node', node.id, index, node, null, art, reachOf(art));
      this.nodes.push(item);
      if (node.thumb) loads.push(this.loadInto(node.thumb, art, null));
    });
    const parts = context.content.parts ?? [];
    if (concept.partArt) {
      parts.forEach((part, index) => {
        const art = concept.partArt?.(part, index, parts.length);
        if (art) this.parts.push(this.makeItem('part', part.id, index, null, part, art, reachOf(art)));
      });
    }
    this.imagesLoaded = Promise.all(loads);
    concept.build(this);
  }

  waitForImages(ms: number): Promise<unknown> {
    return Promise.race([this.imagesLoaded, new Promise((resolve) => window.setTimeout(resolve, ms))]);
  }

  /** Scales an object about the pivot, for decoration that should shrink with the map. */
  zoomAbout(object: THREE.Object3D, zoom: number): void {
    object.scale.setScalar(zoom);
    object.position.copy(this.pivot).multiplyScalar(1 - zoom);
  }

  // --- the interface ---

  show(first: boolean): void {
    if (this.disposed) return;
    this.stage.visible = true;
    this.fadeTarget = 1;
    if (first && this.growTime < 0 && !this.reduced) {
      this.growTime = 0;
      this.fade = 1; // the grow-in brings each part in by itself
    } else if (this.growTime < 0) {
      this.growTime = this.concept.growLength;
    }
  }

  hide(): void {
    this.fadeTarget = 0;
  }

  focus(id: string | null): void {
    this.focusedId = id !== null && this.items.some((item) => item.id === id) ? id : null;
  }

  hover(id: string | null): void {
    this.hoveredId = id;
  }

  tap(id: string): boolean {
    return this.concept.tap?.(this, id) ?? false;
  }

  /** Shows the photo with the concept's back label (true) or with its own label (false). */
  showBack(back: boolean): void {
    const art = back && this.backArt ? this.backArt : this.centre.art;
    if (this.centre.material.map !== art.texture) this.centre.material.map = art.texture;
  }

  pick(raycaster: THREE.Raycaster): string | null {
    if (!this.stage.visible || this.fadeTarget < 1 || this.fade < 0.5) return null;
    const ray = raycaster.ray;
    const camera = raycaster.camera as THREE.Camera | null | undefined;
    const right = this.a;
    const up = this.b;
    const forward = this.c;
    if (camera) {
      right.setFromMatrixColumn(camera.matrixWorld, 0).normalize();
      up.setFromMatrixColumn(camera.matrixWorld, 1).normalize();
      forward.setFromMatrixColumn(camera.matrixWorld, 2).normalize().negate();
    }
    const worldScale = this.d.setFromMatrixScale(this.root.matrixWorld).x;
    const perPixel = camera ? 1 / this.screenPixelsAtOne(camera) : 0;
    let glassId: string | null = null;
    let glassDistance = Infinity;
    let sphereId: string | null = null;
    let sphereDistance = Infinity;
    for (const item of this.items) {
      if (item.appear < 0.5 || item.opacity < 0.05) continue;
      const k = item.scale * worldScale;
      this.sphere.center.setFromMatrixPosition(item.sprite.matrixWorld);
      // Its sphere (Decided): bigger than the item, never under the 44 px minimum; the nearest wins.
      const smallest = camera ? HIT.minPixels * perPixel * this.sphere.center.distanceTo(ray.origin) : HIT.minRadius * worldScale;
      this.sphere.radius = Math.max(smallest, item.reach * HIT.spare * k);
      if (ray.intersectSphere(this.sphere, this.e)) {
        const distance = this.e.distanceTo(ray.origin);
        if (distance < sphereDistance) {
          sphereDistance = distance;
          sphereId = item.id;
        }
      }
      // A tap right on the item's art picks it, even inside a nearer sphere (HIT.preferGlass).
      if (camera && HIT.preferGlass) {
        const facing = ray.direction.dot(forward);
        if (facing <= 1e-6) continue;
        const distance = this.e.subVectors(this.sphere.center, ray.origin).dot(forward) / facing;
        if (distance <= 0 || distance >= glassDistance) continue;
        this.e.copy(ray.direction).multiplyScalar(distance).add(ray.origin).sub(this.sphere.center);
        const x = this.e.dot(right) / k;
        const y = this.e.dot(up) / k;
        const art = item.art;
        const margin = 0.008;
        if (x > -art.left - margin && x < art.right + margin && y > -art.below - margin && y < art.above + margin) {
          glassDistance = distance;
          glassId = item.id;
        }
      }
    }
    return glassId ?? sphereId;
  }

  update(frame: MapFrame): void {
    if (!this.warmedUp) this.warmUp(frame.camera);
    if (!this.stage.visible) return;
    const dt = frame.dt;
    const reduced = this.reduced;

    if (this.fade !== this.fadeTarget) {
      const rising = this.fadeTarget > this.fade;
      const length = reduced ? MOTION.reducedFade : rising ? MOTION.fadeIn : MOTION.fadeOut;
      this.fade = rising ? Math.min(this.fadeTarget, this.fade + dt / length) : Math.max(this.fadeTarget, this.fade - dt / length);
    }
    if (this.fade <= 0 && this.fadeTarget <= 0) {
      this.stage.visible = false;
      if (this.growTime >= 0) this.growTime = this.concept.growLength;
      return;
    }
    const fade = easeInOutSine(this.fade);
    const growLength = this.concept.growLength;
    if (this.growTime >= 0 && this.growTime < growLength) this.growTime = Math.min(growLength, this.growTime + dt);

    // The camera in map space.
    this.root.updateWorldMatrix(true, false);
    frame.camera.getWorldPosition(this.camera);
    this.root.worldToLocal(this.camera);
    frame.camera.getWorldQuaternion(this.quaternion);
    this.root.getWorldQuaternion(this.rootQuaternion).invert();
    this.right.set(1, 0, 0).applyQuaternion(this.quaternion).applyQuaternion(this.rootQuaternion);
    this.up.set(0, 1, 0).applyQuaternion(this.quaternion).applyQuaternion(this.rootQuaternion);
    this.pixelsAtOne = this.screenPixelsAtOne(frame.camera);
    this.renderer.getDrawingBufferSize(this.size);
    this.halfHeight = this.size.y / 2;

    const anyFocus = this.focusedId !== null;
    this.focusing.step(anyFocus ? 1 : 0, dt, reduced ? 30 : MOTION.springOmega, 1);
    this.zoom.step(anyFocus && !reduced ? FOCUS.mapScale : 1, dt, MOTION.springOmega, MOTION.springDamping);
    const breathe = reduced ? 1 : 1 - MOTION.fadeShrink * (1 - fade);
    for (const item of this.items) this.stepSprings(item, anyFocus, dt);

    const tick = this.tick; // reused: update() allocates nothing
    tick.dt = dt;
    tick.time = frame.time;
    tick.grow = Math.max(0, this.growTime);
    tick.fade = fade;
    tick.reduced = reduced;
    tick.focused = this.focusedId;
    tick.focusing = clamp01(this.focusing.value);
    tick.zoom = Math.min(1, this.zoom.value * breathe);
    this.concept.update(this, tick);
    for (const item of this.items) this.place(item, tick);
    this.concept.after(this, tick);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.root.removeFromParent();
    for (const item of this.items) {
      item.material.dispose();
      freeArt(item.art);
    }
    if (this.backArt) freeArt(this.backArt);
    this.centre.sprite.geometry.dispose(); // three's sprites share one geometry
    this.concept.dispose();
  }

  // --- internals ---

  private makeItem(
    kind: Item['kind'],
    id: string,
    index: number,
    node: MapNodeContent | null,
    part: MapPart | null,
    art: GlassArt,
    reach: number,
  ): Item {
    const material = new THREE.SpriteMaterial({ map: art.texture, transparent: true, depthWrite: false, opacity: 0 });
    const sprite = new THREE.Sprite(material);
    sprite.center.set(art.anchorX, art.anchorY);
    sprite.visible = false;
    sprite.frustumCulled = false; // three 0.161 culls sprites as if their anchor were central
    this.stage.add(sprite);
    const item: Item = {
      id,
      kind,
      index,
      node,
      part,
      art,
      sprite,
      material,
      reach,
      home: new THREE.Vector3(),
      position: new THREE.Vector3(),
      focus: new Spring(0),
      dim: new Spring(0),
      hover: new Spring(0),
      appear: 0,
      grow: 1,
      glow: 0,
      far: 0,
      scale: 1,
      opacity: 0,
    };
    this.items.push(item);
    return item;
  }

  private loadInto(url: string, art: GlassArt, also: GlassArt | null): Promise<void> {
    return loadImage(url).then((image) => {
      if (!image || this.disposed) return;
      art.paint(image);
      also?.paint(image);
    });
  }

  private stepSprings(item: Item, anyFocus: boolean, dt: number): void {
    const focused = item.id === this.focusedId;
    const omega = this.reduced ? 30 : MOTION.springOmega;
    const damping = this.reduced ? 1 : MOTION.springDamping;
    item.focus.step(focused ? 1 : 0, dt, omega, damping);
    item.dim.step(anyFocus && !focused ? 1 : 0, dt, omega, 1);
    item.hover.step(item.id === this.hoveredId && !anyFocus ? 1 : 0, dt, omega, 1);
  }

  /** Focus, hover, the depth cue and the allowed space, then the sprite. */
  private place(item: Item, tick: Tick): void {
    const isCentre = item.kind === 'centre';
    const zooms = this.reduced ? 0 : 1; // with reduced motion, zooms become fades
    const focus = item.focus.value * zooms;
    const hover = item.hover.value * zooms;
    const dim = item.dim.value;
    const p = item.position.copy(item.home).sub(this.pivot).multiplyScalar(tick.zoom).add(this.pivot);

    const behind = (p.distanceTo(this.camera) - this.pivot.distanceTo(this.camera)) / DEPTH.range;
    const depth = isCentre ? 0 : smoothstep(-0.2, 1, behind) * (this.concept.depth ?? 1);
    item.far = depth * (1 - clamp01(item.focus.value));

    if (focus > 0.0005) {
      this.e.subVectors(this.camera, p);
      const length = this.e.length();
      const pull = (isCentre ? FOCUS.photoPull : FOCUS.pull) * focus;
      if (length > 1e-6) p.addScaledVector(this.e, Math.min(pull, length * 0.5) / length);
    }
    item.scale =
      item.grow *
      tick.zoom *
      lerp(1, DEPTH.farScale, depth * (1 - clamp01(focus))) *
      (1 + ((isCentre ? FOCUS.photoScale : FOCUS.scale) - 1) * focus) *
      (1 + (HOVER.scale - 1) * hover) *
      (isCentre ? 1 : 1 - (1 - FOCUS.othersScale) * dim * zooms);
    this.keepInside(item, isCentre ? 0 : SPACE.bubbleFloor);
    item.opacity =
      tick.fade *
      clamp01(item.appear) *
      lerp(1, DEPTH.farOpacity, item.far) *
      lerp(1, isCentre ? FOCUS.photoOpacity : FOCUS.othersOpacity, dim);

    const sprite = item.sprite;
    sprite.visible = item.opacity > 0.002 && item.scale > 1e-4;
    sprite.position.copy(item.position);
    sprite.scale.set(item.art.quadWidth * item.scale, item.art.quadHeight * item.scale, 1);
    item.material.opacity = item.opacity;
    item.material.color.setScalar(1 + item.glow + (FOCUS.brighten - 1) * item.focus.value + (HOVER.brighten - 1) * item.hover.value);
  }

  /** Keeps an item's art inside the allowed space, whatever its scale and however the camera turns it. */
  private keepInside(item: Item, floor: number): void {
    const art = item.art;
    const s = item.scale;
    const p = item.position;
    const rx = this.right.y;
    const uy = this.up.y;
    const lowest = (Math.min(-art.left * rx, art.right * rx) + Math.min(-art.below * uy, art.above * uy)) * s;
    const highest = (Math.max(-art.left * rx, art.right * rx) + Math.max(-art.below * uy, art.above * uy)) * s;
    p.y = Math.min(SPACE.top - SPACE.margin - highest, Math.max(floor + SPACE.margin - lowest, p.y));
    const across = Math.max(art.left, art.right);
    const tall = Math.max(art.below, art.above);
    const room = Math.max(0, SPACE.radius - SPACE.margin - Math.sqrt(across * across + tall * tall) * s);
    const radius = Math.sqrt(p.x * p.x + p.z * p.z);
    if (radius > room) {
      p.x *= room / radius;
      p.z *= room / radius;
    }
  }

  private screenPixelsAtOne(camera: THREE.Camera): number {
    this.renderer.getSize(this.size);
    return Math.max(1, (this.size.y / 2) * Math.abs(camera.projectionMatrix.elements[5]));
  }

  /** Uploads the textures and compiles the shaders while the map is still hidden, with the scene's lights. */
  private warmUp(camera: THREE.Camera): void {
    this.warmedUp = true;
    try {
      for (const item of this.items) this.renderer.initTexture(item.art.texture);
      for (const texture of this.textures) this.renderer.initTexture(texture);
      let lights: THREE.Object3D = this.root;
      for (let node = this.root.parent; node; node = node.parent) {
        lights = node;
        if (node.children.some((child) => (child as THREE.Light).isLight === true)) break;
      }
      this.renderer.compile(this.stage, camera, lights as THREE.Scene);
    } catch (error) {
      console.warn('[map] warm-up skipped', error);
    }
  }
}

/** Radius of an item's tap sphere at scale 1: round its whole art, measured from the anchor. */
function reachOf(art: GlassArt): number {
  return Math.hypot(Math.max(art.left, art.right), Math.max(art.below, art.above));
}

export async function createConceptMap(context: MapContext, concept: Concept): Promise<MapModule> {
  const map = new ConceptMap(context, concept);
  if (context.mode === 'preview') await map.waitForImages(PREVIEW_IMAGE_WAIT_MS);
  return map;
}
