// crown (the default, ?map=crown): the photo in the middle, the CV's items around it as liquid-glass
// bubbles, thin lines between them, all grown out of the printed sheet. Design: docs/map-design-brief.md.
// Interface: src/stage/map-contract.ts. Design notes: ../NOTES.md. Every tunable number: ../config.ts.
//
// Parts (draw calls): one sprite per bubble and one for the photo with its name label (1 + n), the
// lines and the stem (1), the shadows and glow on the paper (1), and the ripple during the grow-in
// only (1). 15 with 12 nodes. Tap targets are invisible spheres worked out in pick(), never drawn.

import * as THREE from 'three';
import { CENTRE_ID, type CreateMap, type MapContext, type MapFrame, type MapModule } from '../../stage/map-contract';
import { CENTRE, DEPTH, FOCUS, GROUND, GROW, HIT, HOVER, LINES, MOTION, PREVIEW_IMAGE_WAIT_MS, SPACE } from '../config';
import {
  freeArt,
  loadImage,
  makeBlobTexture,
  makeBubbleArt,
  makePhotoArt,
  makeRingTexture,
  type BubbleArt,
  type GlassArt,
  type PhotoArt,
} from '../glass';
import { Ground } from '../ground';
import { homePosition } from '../layout';
import { Spring, clamp01, easeInOutSine, easeOutBack, easeOutCubic, lerp, progress, smoothstep } from '../motion';
import { Threads } from '../threads';

/** What the photo and the bubbles share: a sprite showing drawn glass, and its animation state. */
interface Item {
  readonly id: string;
  readonly art: GlassArt;
  readonly sprite: THREE.Sprite;
  readonly material: THREE.SpriteMaterial;
  /** Resting position, in cloud space (the cloud's origin is the photo's resting centre). */
  readonly home: THREE.Vector3;
  /** This frame's position, in cloud space and in map space. */
  readonly position: THREE.Vector3;
  readonly mapPosition: THREE.Vector3;
  /** Radius of its invisible tap sphere at scale 1, before the spare. */
  readonly reach: number;
  /** Eased 0 to 1: tapped (card open), dimmed (another card open), under the mouse. */
  readonly focus: Spring;
  readonly dim: Spring;
  readonly hover: Spring;
  /** 0 until the grow-in brings it in, then 1. */
  appear: number;
  /** This frame's scale and opacity. */
  scale: number;
  opacity: number;
}

interface Photo extends Item {
  readonly art: PhotoArt;
}

interface Bubble extends Item {
  readonly art: BubbleArt;
  /** Its place in CV order. */
  readonly index: number;
  readonly bobPhase: number;
  readonly bobRate: number;
  /** This frame's depth cue: 0 level with the photo or nearer the camera, 1 furthest behind. */
  far: number;
}

const TAU = Math.PI * 2;

class GlassMap implements MapModule {
  readonly root = new THREE.Group();

  private readonly renderer: THREE.WebGLRenderer;
  private readonly reducedMotion: boolean;
  /** Everything the map draws. Hidden once faded out, so it costs nothing then. */
  private readonly stage = new THREE.Group();
  /** The photo and the bubbles, centred on the photo: it spins, and shrinks a little while a card is open. */
  private readonly cloud = new THREE.Group();
  private readonly photo: Photo;
  private readonly bubbles: Bubble[] = [];
  /** The photo, then the bubbles. */
  private readonly items: Item[] = [];
  private readonly threads: Threads;
  private readonly ground: Ground;
  private readonly ripple: THREE.Mesh;
  private readonly rippleMaterial: THREE.MeshBasicMaterial;
  private readonly blobTexture: THREE.CanvasTexture;
  private readonly ringTexture: THREE.CanvasTexture;
  private readonly imagesLoaded: Promise<unknown>;
  /** Seconds the full grow-in takes with this many nodes. */
  private readonly growLength: number;
  private readonly stagger: number;

  // Animation state
  private fade = 0; // 0 faded out, 1 shown: moves linearly in time and is eased where used
  private fadeTarget = 0;
  private growTime = -1; // seconds into the first appearance, -1 before it
  private spin = 0;
  private readonly spinSpeed = new Spring(1);
  private readonly zoom = new Spring(1);
  private focusedId: string | null = null;
  private hoveredId: string | null = null;
  private warmedUp = false;
  private disposed = false;

  // Scratch objects, so update() and pick() allocate nothing
  private readonly camera = new THREE.Vector3(); // camera position, map space
  private readonly cameraInCloud = new THREE.Vector3();
  private readonly right = new THREE.Vector3(); // the camera's right and up directions, map space
  private readonly up = new THREE.Vector3();
  private readonly quaternion = new THREE.Quaternion();
  private readonly rootQuaternion = new THREE.Quaternion();
  private readonly cloudInverse = new THREE.Matrix4();
  private readonly screen = new THREE.Vector2();
  private readonly sphere = new THREE.Sphere();
  private readonly a = new THREE.Vector3();
  private readonly b = new THREE.Vector3();
  private readonly c = new THREE.Vector3();
  private readonly d = new THREE.Vector3();
  private readonly e = new THREE.Vector3();
  private screenX = 0;
  private screenY = 0;

  constructor(context: MapContext) {
    this.renderer = context.renderer;
    this.reducedMotion = context.reducedMotion;
    this.root.name = 'cv-map';
    this.stage.visible = false;
    this.root.add(this.stage);
    this.cloud.position.y = CENTRE.y;
    this.cloud.matrixAutoUpdate = false; // set in update()
    this.stage.add(this.cloud);

    const { centre, nodes } = context.content;
    const loads: Promise<void>[] = [];

    // The photo, with its name label under it.
    const photoArt = makePhotoArt(centre.label);
    this.photo = this.makeItem(CENTRE_ID, photoArt, photoArt.radius) as Photo;
    this.photo.sprite.frustumCulled = false; // three 0.161 culls sprites as if their anchor were central
    if (centre.photo) loads.push(this.loadInto(centre.photo, photoArt));

    // The bubbles, in CV order.
    nodes.forEach((node, index) => {
      const art = makeBubbleArt(node.label, node.category);
      const item = this.makeItem(node.id, art, Math.hypot(art.halfWidth, art.halfHeight));
      homePosition(index, nodes.length, item.reach, item.home);
      item.home.y -= CENTRE.y;
      const bubble: Bubble = Object.assign(item, {
        art,
        index,
        bobPhase: index * 2.4,
        bobRate: 0.85 + 0.3 * ((index * 0.618) % 1),
        far: 0,
      });
      this.bubbles.push(bubble);
      if (node.thumb) loads.push(this.loadInto(node.thumb, art));
    });
    this.imagesLoaded = Promise.all(loads);

    const count = nodes.length;
    this.stagger = count > 1 ? Math.min(GROW.stagger, GROW.staggerTotal / (count - 1)) : 0;
    this.growLength = Math.max(
      GROW.photoLength,
      GROW.rippleLength,
      GROW.bubbleStart + (count - 1) * this.stagger + Math.max(GROW.bubbleLength, GROW.lineDelay + GROW.lineLength),
    );

    // Lines (and the stem), shadows and glow, the grow-in ripple.
    this.threads = new Threads(count + 1);
    this.stage.add(this.threads.mesh);
    this.blobTexture = makeBlobTexture();
    this.ground = new Ground(count + 2, this.blobTexture);
    this.stage.add(this.ground.mesh);
    this.ringTexture = makeRingTexture();
    this.rippleMaterial = new THREE.MeshBasicMaterial({
      map: this.ringTexture,
      color: new THREE.Color().setRGB(...GROUND.rippleColor),
      transparent: true,
      depthWrite: false,
      opacity: 0,
    });
    const rippleGeometry = new THREE.PlaneGeometry(2, 2);
    rippleGeometry.rotateX(-Math.PI / 2); // lying on the paper, facing up
    this.ripple = new THREE.Mesh(rippleGeometry, this.rippleMaterial);
    this.ripple.position.y = GROUND.y * 1.5;
    this.ripple.renderOrder = -2;
    this.ripple.visible = false;
    this.stage.add(this.ripple);
  }

  /** Resolves when the photo and thumbnails have loaded (or failed), or after `ms`. */
  waitForImages(ms: number): Promise<unknown> {
    return Promise.race([this.imagesLoaded, new Promise((resolve) => window.setTimeout(resolve, ms))]);
  }

  // --- the interface ---

  show(first: boolean): void {
    if (this.disposed) return;
    this.stage.visible = true;
    this.fadeTarget = 1;
    if (first && this.growTime < 0 && !this.reducedMotion) {
      this.growTime = 0;
      this.fade = 1; // the grow-in brings each part in by itself
    } else if (this.growTime < 0) {
      this.growTime = this.growLength; // reduced motion: a short fade of the finished map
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
    const worldScale = this.d.setFromMatrixScale(this.cloud.matrixWorld).x;
    // World units per CSS pixel at one world unit from the camera, for the smallest sphere on screen.
    const perPixel = camera ? 1 / this.pixelsAtOne(camera) : 0;
    let glassId: string | null = null;
    let glassDistance = Infinity;
    let sphereId: string | null = null;
    let sphereDistance = Infinity;
    for (const item of this.items) {
      if (item.appear < 0.5) continue;
      const k = item.scale * worldScale; // world units per unit of the item's art
      this.sphere.center.setFromMatrixPosition(item.sprite.matrixWorld);
      // Its sphere (Decided): bigger than the glass, never under the 44 px minimum; the nearest wins.
      const smallest = camera ? HIT.minPixels * perPixel * this.sphere.center.distanceTo(ray.origin) : HIT.minRadius * worldScale;
      this.sphere.radius = Math.max(smallest, item.reach * HIT.spare * k);
      if (ray.intersectSphere(this.sphere, this.e)) {
        const distance = this.e.distanceTo(ray.origin);
        if (distance < sphereDistance) {
          sphereDistance = distance;
          sphereId = item.id;
        }
      }
      // A tap right on the glass picks that glass, even inside a nearer sphere (HIT.preferGlass).
      if (camera && HIT.preferGlass) {
        const facing = ray.direction.dot(forward);
        if (facing <= 1e-6) continue;
        const distance = this.e.subVectors(this.sphere.center, ray.origin).dot(forward) / facing;
        if (distance <= 0 || distance >= glassDistance) continue;
        this.e.copy(ray.direction).multiplyScalar(distance).add(ray.origin).sub(this.sphere.center);
        const x = this.e.dot(right) / k;
        const y = this.e.dot(up) / k;
        const margin = 0.008;
        const art = item.art;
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
    const reduced = this.reducedMotion;

    // Fade in and out, carrying on from wherever it is, so a quick lost-and-found never flashes.
    if (this.fade !== this.fadeTarget) {
      const rising = this.fadeTarget > this.fade;
      const length = reduced ? MOTION.reducedFade : rising ? MOTION.fadeIn : MOTION.fadeOut;
      this.fade = rising ? Math.min(this.fadeTarget, this.fade + dt / length) : Math.max(this.fadeTarget, this.fade - dt / length);
    }
    if (this.fade <= 0 && this.fadeTarget <= 0) {
      this.stage.visible = false; // invisible: stop drawing it
      if (this.growTime >= 0) this.growTime = this.growLength; // found again later: fade in the finished map
      return;
    }
    const fade = easeInOutSine(this.fade);
    if (this.growTime >= 0 && this.growTime < this.growLength) this.growTime = Math.min(this.growLength, this.growTime + dt);
    const time = this.growTime;
    const anyFocus = this.focusedId !== null;

    // Idle spin (Decided: about one turn per 90 s), easing to a stop while a card is open. The whole
    // map shrinks a little towards the photo while a card is open, and as it fades out.
    if (!reduced) {
      this.spinSpeed.step(anyFocus ? 0 : 1, dt, 4, 1);
      this.spin = (this.spin - (this.spinSpeed.value * dt * TAU) / MOTION.turnSeconds) % TAU;
    }
    this.zoom.step(anyFocus && !reduced ? FOCUS.mapScale : 1, dt, MOTION.springOmega, MOTION.springDamping);
    const breathe = reduced ? 1 : 1 - MOTION.fadeShrink * (1 - fade);
    this.cloud.position.set(0, CENTRE.y, 0);
    this.cloud.rotation.set(0, this.spin, 0);
    this.cloud.scale.setScalar(Math.min(1, this.zoom.value * breathe));
    this.cloud.updateMatrix();
    this.cloudInverse.copy(this.cloud.matrix).invert();

    // The camera: its position in map space and in cloud space, its right and up directions in map space.
    this.root.updateWorldMatrix(true, false);
    frame.camera.getWorldPosition(this.camera);
    this.root.worldToLocal(this.camera);
    this.cameraInCloud.copy(this.camera).applyMatrix4(this.cloudInverse);
    frame.camera.getWorldQuaternion(this.quaternion);
    this.root.getWorldQuaternion(this.rootQuaternion).invert();
    this.right.set(1, 0, 0).applyQuaternion(this.quaternion).applyQuaternion(this.rootQuaternion);
    this.up.set(0, 1, 0).applyQuaternion(this.quaternion).applyQuaternion(this.rootQuaternion);

    this.updatePhoto(time, fade, anyFocus, dt);
    for (const bubble of this.bubbles) this.updateBubble(bubble, time, fade, anyFocus, frame);
    this.updateLines(time, fade, frame.camera);
    this.updateGround(time, fade);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.root.removeFromParent();
    for (const item of this.items) {
      item.material.dispose();
      freeArt(item.art);
    }
    // three's sprites share one geometry; disposing it lets each closed view's renderer let go of it.
    this.photo.sprite.geometry.dispose();
    this.threads.dispose();
    this.ground.dispose();
    this.ripple.geometry.dispose();
    this.rippleMaterial.dispose();
    for (const texture of [this.blobTexture, this.ringTexture]) {
      texture.dispose();
      (texture.image as HTMLCanvasElement).width = 0;
    }
  }

  // --- each frame ---

  private updatePhoto(time: number, fade: number, anyFocus: boolean, dt: number): void {
    const photo = this.photo;
    this.stepSprings(photo, anyFocus, dt);
    // Grow-in: it rises out of the paper, growing as it comes.
    const p = progress(time, 0, GROW.photoLength);
    photo.appear = progress(time, 0, 0.1);
    const grow = lerp(GROW.photoFromScale, 1, easeOutBack(p, GROW.overshoot));
    const rise = (GROW.photoFromY - CENTRE.y) * (1 - easeOutCubic(p));
    const zooms = this.reducedMotion ? 0 : 1; // with reduced motion, zooms become fades
    const focus = photo.focus.value * zooms;
    const hover = photo.hover.value * zooms;
    photo.scale = grow * (1 + (FOCUS.photoScale - 1) * focus) * (1 + (HOVER.scale - 1) * hover);
    photo.position.set(0, rise, 0);
    if (focus > 0.0005) this.pullTowardsCamera(photo, FOCUS.photoPull * focus);
    this.keepInside(photo, 0);
    photo.opacity = fade * photo.appear * lerp(1, FOCUS.photoOpacity, photo.dim.value);
    this.applySprite(photo, 1 + (FOCUS.brighten - 1) * photo.focus.value + (HOVER.brighten - 1) * photo.hover.value);
  }

  private updateBubble(bubble: Bubble, time: number, fade: number, anyFocus: boolean, frame: MapFrame): void {
    this.stepSprings(bubble, anyFocus, frame.dt);
    // Grow-in: one by one, each flies out of the photo to its place, growing as it goes.
    const start = GROW.bubbleStart + bubble.index * this.stagger;
    const p = progress(time, start, GROW.bubbleLength);
    bubble.appear = progress(time, start, 0.1);
    const travel = easeOutCubic(p);
    const grow = lerp(GROW.bubbleFromScale, 1, easeOutBack(p, GROW.overshoot));
    const zooms = this.reducedMotion ? 0 : 1;
    const focus = bubble.focus.value * zooms;
    const hover = bubble.hover.value * zooms;
    const dim = bubble.dim.value;

    // Idle bob (Decided), still while its card is open.
    const bob = this.reducedMotion
      ? 0
      : Math.sin((frame.time / MOTION.bobSeconds) * bubble.bobRate * TAU + bubble.bobPhase) * MOTION.bobHeight * (1 - clamp01(focus));
    bubble.position.copy(bubble.home).multiplyScalar(travel);
    bubble.position.y += bob;

    // Depth (Decided): further from the camera than the photo means a little smaller and dimmer. The
    // tapped bubble drops the cue; with reduced motion only its dimming, so that its size never changes.
    const behind = (bubble.position.distanceTo(this.cameraInCloud) - this.cameraInCloud.length()) / DEPTH.range;
    const depth = smoothstep(-0.2, 1, behind);
    bubble.far = depth * (1 - clamp01(bubble.focus.value));

    if (focus > 0.0005) this.pullTowardsCamera(bubble, FOCUS.pull * focus);
    bubble.scale =
      grow *
      lerp(1, DEPTH.farScale, depth * (1 - clamp01(focus))) *
      (1 + (FOCUS.scale - 1) * focus) *
      (1 + (HOVER.scale - 1) * hover) *
      (1 - (1 - FOCUS.othersScale) * dim * zooms);
    this.keepInside(bubble, SPACE.bubbleFloor);
    bubble.opacity = fade * bubble.appear * lerp(1, DEPTH.farOpacity, bubble.far) * lerp(1, FOCUS.othersOpacity, dim);
    this.applySprite(bubble, 1 + (FOCUS.brighten - 1) * bubble.focus.value + (HOVER.brighten - 1) * bubble.hover.value);
  }

  /** The lines from the photo to each bubble, and the stem from the paper up to the photo. */
  private updateLines(time: number, fade: number, camera: THREE.Camera): void {
    const photo = this.photo;
    const pixelsAtOne = this.pixelsAtOne(camera);
    const start = this.a;
    const end = this.b;
    for (const bubble of this.bubbles) {
      const i = bubble.index;
      // Each line draws out from the photo once its bubble is on its way.
      const drawn = easeOutCubic(progress(time, GROW.bubbleStart + i * this.stagger + GROW.lineDelay, GROW.lineLength));
      const alpha =
        LINES.opacity *
        fade *
        drawn *
        Math.min(photo.appear, bubble.appear) *
        lerp(1, DEPTH.farOpacity, bubble.far * 0.8) *
        lerp(1, FOCUS.linesOpacity, bubble.dim.value);
      // From the edge of the photo to the edge of the bubble's glass, as seen from the camera.
      const fromPhoto = this.exitPhoto(bubble.mapPosition);
      const fromBubble = this.exitBubble(bubble, photo.mapPosition);
      if (alpha < 0.002 || fromPhoto + fromBubble >= 0.98) {
        this.threads.hide(i);
        continue;
      }
      start.lerpVectors(photo.mapPosition, bubble.mapPosition, fromPhoto);
      end.lerpVectors(bubble.mapPosition, photo.mapPosition, fromBubble);
      end.lerpVectors(start, end, drawn);
      this.threads.set(i, start, end, alpha, LINES.widthPx, LINES.endWidthPx, this.camera, pixelsAtOne);
    }

    // The stem: planted in the paper at the sheet's centre, up to the photo's glass.
    const stem = this.bubbles.length;
    const stemAlpha = LINES.stem ? LINES.stemOpacity * fade * photo.appear * lerp(1, FOCUS.linesOpacity, photo.dim.value) : 0;
    start.set(0, GROUND.y, 0);
    const fromTop = this.exitPhoto(start);
    if (stemAlpha < 0.002 || fromTop >= 0.98) {
      this.threads.hide(stem);
    } else {
      end.lerpVectors(photo.mapPosition, start, fromTop);
      this.threads.set(stem, start, end, stemAlpha, LINES.stemWidthPx * 0.6, LINES.stemWidthPx, this.camera, pixelsAtOne);
    }
    this.threads.commit();
  }

  /** Shadows on the paper under the photo and each bubble, the glow on the QR card, and the grow-in ripple. */
  private updateGround(time: number, fade: number): void {
    const photo = this.photo;
    const size = this.cloud.scale.x;
    const glow = GROUND.glowColor;
    const glowAlpha = GROUND.glowAlpha * fade * photo.appear * lerp(1, 0.6, photo.dim.value);
    this.ground.set(0, 0, 0, GROUND.glowRadius, glow[0], glow[1], glow[2], glowAlpha);
    // Higher up, a shadow spreads wider and grows fainter.
    const photoHeight = photo.mapPosition.y;
    const photoShadow = photo.art.radius * photo.scale * size * (0.7 + photoHeight * 0.8);
    this.setShadow(1, photo.mapPosition, photoShadow, GROUND.photoShadow * photo.opacity * (1 - photoHeight * 0.6));
    for (const bubble of this.bubbles) {
      const height = bubble.mapPosition.y;
      const radius = GROUND.shadowSize * bubble.art.halfWidth * bubble.scale * size * (0.75 + height * 0.6);
      this.setShadow(2 + bubble.index, bubble.mapPosition, radius, GROUND.bubbleShadow * bubble.opacity * (1 - height * 0.6));
    }
    this.ground.commit();

    const ripple = progress(time, 0, GROW.rippleLength);
    this.ripple.visible = !this.reducedMotion && ripple > 0 && ripple < 1;
    if (this.ripple.visible) {
      this.ripple.scale.setScalar(0.06 + (GROW.rippleRadius - 0.06) * easeOutCubic(ripple));
      this.rippleMaterial.opacity = GROUND.rippleAlpha * fade * (1 - ripple) ** 1.5 * progress(time, 0, 0.08);
    }
  }

  // --- helpers ---

  private makeItem(id: string, art: GlassArt, reach: number): Item {
    const material = new THREE.SpriteMaterial({ map: art.texture, transparent: true, depthWrite: false, opacity: 0 });
    const sprite = new THREE.Sprite(material);
    sprite.center.set(art.anchorX, art.anchorY);
    sprite.scale.set(art.quadWidth, art.quadHeight, 1);
    sprite.visible = false;
    this.cloud.add(sprite);
    const item: Item = {
      id,
      art,
      sprite,
      material,
      home: new THREE.Vector3(),
      position: new THREE.Vector3(),
      mapPosition: new THREE.Vector3(0, CENTRE.y, 0),
      reach,
      focus: new Spring(0),
      dim: new Spring(0),
      hover: new Spring(0),
      appear: 0,
      scale: 1,
      opacity: 0,
    };
    this.items.push(item);
    return item;
  }

  private loadInto(url: string, art: GlassArt): Promise<void> {
    return loadImage(url).then((image) => {
      if (image && !this.disposed) art.paint(image);
    });
  }

  private stepSprings(item: Item, anyFocus: boolean, dt: number): void {
    const focused = item.id === this.focusedId;
    // Reduced motion: quick fades without overshoot instead of springs.
    const omega = this.reducedMotion ? 30 : MOTION.springOmega;
    const damping = this.reducedMotion ? 1 : MOTION.springDamping;
    item.focus.step(focused ? 1 : 0, dt, omega, damping);
    item.dim.step(anyFocus && !focused ? 1 : 0, dt, omega, 1);
    item.hover.step(item.id === this.hoveredId && !anyFocus ? 1 : 0, dt, omega, 1);
  }

  /** Moves an item from its place towards the camera (the tapped bubble coming forward), at most halfway. */
  private pullTowardsCamera(item: Item, distance: number): void {
    this.e.subVectors(this.cameraInCloud, item.home);
    const length = this.e.length();
    if (length > 1e-6) item.position.addScaledVector(this.e, Math.min(distance, length * 0.5) / length);
  }

  /**
   * Keeps an item's glass inside the allowed space, whatever its scale and however the camera turns
   * it, by moving it in or up. Works in cloud space: the cloud only ever spins about the vertical and
   * shrinks towards the photo, so anything inside there stays inside in map space.
   */
  private keepInside(item: Item, floor: number): void {
    const art = item.art;
    const s = item.scale;
    const p = item.position;
    const rx = this.right.y;
    const uy = this.up.y;
    const lowest = (Math.min(-art.left * rx, art.right * rx) + Math.min(-art.below * uy, art.above * uy)) * s;
    const highest = (Math.max(-art.left * rx, art.right * rx) + Math.max(-art.below * uy, art.above * uy)) * s;
    const minY = floor + SPACE.margin - CENTRE.y - lowest;
    const maxY = SPACE.top - SPACE.margin - CENTRE.y - highest;
    p.y = Math.min(maxY, Math.max(minY, p.y));
    const across = Math.max(art.left, art.right);
    const tall = Math.max(art.below, art.above);
    const room = Math.max(0, SPACE.radius - SPACE.margin - Math.sqrt(across * across + tall * tall) * s);
    const radius = Math.sqrt(p.x * p.x + p.z * p.z);
    if (radius > room) {
      p.x *= room / radius;
      p.z *= room / radius;
    }
  }

  /** A soft shadow on the paper under `above` (map space), kept inside the allowed space. */
  private setShadow(quad: number, above: THREE.Vector3, radius: number, alpha: number): void {
    const room = SPACE.radius - SPACE.margin - Math.sqrt(above.x * above.x + above.z * above.z);
    this.ground.set(quad, above.x, above.z, Math.max(0, Math.min(radius, room)), 0, 0, 0, alpha);
  }

  private applySprite(item: Item, brightness: number): void {
    item.sprite.visible = item.opacity > 0.002;
    item.sprite.position.copy(item.position);
    item.sprite.scale.set(item.art.quadWidth * item.scale, item.art.quadHeight * item.scale, 1);
    item.material.opacity = item.opacity;
    item.material.color.setScalar(brightness);
    item.mapPosition.copy(item.position).applyMatrix4(this.cloud.matrix);
  }

  /**
   * How far along a line from the photo towards `target` (map space) it leaves the photo's glass,
   * the ring or the name label under it, as seen from the camera: a fraction of the line's length.
   */
  private exitPhoto(target: THREE.Vector3): number {
    const photo = this.photo;
    const art = photo.art;
    const length = this.onScreen(photo.mapPosition, target);
    if (length <= 0) return 1;
    const ux = this.screenX;
    const uy = this.screenY;
    let exit = art.radius;
    if (uy < 0) {
      // Through the name label under the ring?
      const enter = art.labelTop / -uy;
      const across = Math.abs(ux) > 1e-6 ? art.labelHalfWidth / Math.abs(ux) : Infinity;
      if (enter <= across) exit = Math.max(exit, Math.min(art.labelBottom / -uy, across));
    }
    return (exit * photo.scale * this.cloud.scale.x) / length;
  }

  /** The same for a bubble's pill (a capsule), along a line from it towards `target`. */
  private exitBubble(bubble: Bubble, target: THREE.Vector3): number {
    const length = this.onScreen(bubble.mapPosition, target);
    if (length <= 0) return 1;
    const hw = bubble.art.halfWidth;
    const hh = bubble.art.halfHeight;
    const flat = hw - hh;
    const ax = Math.abs(this.screenX);
    const ay = Math.abs(this.screenY);
    const exit = hh * ax <= flat * ay ? hh / ay : ax * flat + Math.sqrt(Math.max(0, hh * hh - ay * ay * flat * flat));
    return (exit * bubble.scale * this.cloud.scale.x) / length;
  }

  /**
   * The distance from `from` to `to` across the screen (along the camera's right and up), in map
   * units. Leaves the direction in screenX and screenY.
   */
  private onScreen(from: THREE.Vector3, to: THREE.Vector3): number {
    this.e.subVectors(to, from);
    const x = this.e.dot(this.right);
    const y = this.e.dot(this.up);
    const length = Math.sqrt(x * x + y * y);
    this.screenX = length > 1e-6 ? x / length : 0;
    this.screenY = length > 1e-6 ? y / length : 0;
    return length > 1e-6 ? length : 0;
  }

  /** Screen pixels covered by one map unit seen from one map unit away (map units cancel out). */
  private pixelsAtOne(camera: THREE.Camera): number {
    this.renderer.getSize(this.screen);
    const focal = camera.projectionMatrix.elements[5]; // 1 / tan(vertical fov / 2) for a perspective camera
    return Math.max(1, (this.screen.y / 2) * Math.abs(focal));
  }

  /**
   * Uploads the textures and compiles the shaders while the map is still hidden, with the lights the
   * real scene has, so the first frame of the grow-in does not stall. The AR view keeps the map hidden
   * until the sheet is found, so this happens while the reader is still pointing the phone.
   */
  private warmUp(camera: THREE.Camera): void {
    this.warmedUp = true;
    try {
      for (const item of this.items) this.renderer.initTexture(item.art.texture);
      this.renderer.initTexture(this.blobTexture);
      this.renderer.initTexture(this.ringTexture);
      // The nearest group above the map that holds the app's lights. Shader programs depend on the
      // number of lights, so compiling with them gives the very programs the first frame will use.
      // three 0.161 accepts any object here (it only reads lights from it); the type asks for a Scene.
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

export const createCrownMap: CreateMap = async (context) => {
  const map = new GlassMap(context);
  // The no-camera view shows the map at once, so give the photo and thumbnails a moment to arrive.
  // AR does not wait: the camera opens after this resolves, and the sheet takes a while to find.
  if (context.mode === 'preview') await map.waitForImages(PREVIEW_IMAGE_WAIT_MS);
  return map;
};
