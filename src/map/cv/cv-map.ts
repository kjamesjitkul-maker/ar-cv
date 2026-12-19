// The 3D CV (James, 16 Dec 2026). The reader points the phone at James's CV, printed or open on a
// laptop, and an exact copy of the page peels off it, grows, turns to face them and comes apart in
// layers towards them, like a 3D film: "the exact copy of what's in there but outside". Tapping a
// section brings it close enough to read, and it stays there even if the page leaves the camera; a tap
// anywhere puts it back. One finger turns the copy to show its layers from the side; it eases back.
//
// Spaces: root is in map space (map-contract.ts); the app places and sizes it. Everything else hangs
// from `copy`, in page units: the page is 1 wide and PAGE_ASPECT tall, centred on copy's origin, +x
// towards its right edge, +y towards its top edge, +z out of its printed side. copy starts lying
// exactly on the real page and moves to its rest pose in front of the reader.

import * as THREE from 'three';
import type { MapContext, MapFrame, MapModule } from '../../stage/map-contract';
import { clamp01, easeOutBack, lerp, progress, smoothstep, Spring } from '../motion';
import { loadPage, PAGE_ASPECT, PIECES, type PieceDef } from './assets';
import { LOOKS, type Look, type LookId } from './looks';
import {
  pieceMaterial,
  shadowMaterial,
  sheetMaterial,
  type PieceUniforms,
  type ShadowUniforms,
  type SheetUniforms,
} from './shaders';

/** The first show, in seconds: a light sweeps down the page, the copy lifts off, then its layers come apart. */
const SWEEP = { start: 0.1, length: 0.6 };
const LIFT = { start: 0.45, length: 1.45 };
const SPLIT = { start: 0.95, length: 1.2, stagger: 0.06 };
/** Fading in when the page is found again, and out when it is lost, in seconds. */
const FADE_IN = 0.35;
const FADE_OUT = 0.3;

/**
 * The copy's rest pose follows the reader, smoothed at this rate (per second), until it is mostly out of
 * the page: the first pose the tracker reports is rough, and aiming at it put the copy off to one side.
 * After being lost and found again it follows for SETTLE_AGAIN seconds while it fades in. The app holds the
 * page's pose still from 0.5 s after each find (config.steady), so both times stay longer than that: the
 * rest pose is then worked out against the pose that stays, and nothing moves once it is fixed.
 */
const SETTLE_RATE = 6;
const SETTLE_AGAIN = 0.6;
/** The copy never faces the page more flatly than this: the up (y) part of its facing direction. */
const MIN_RISE = 0.3;
/** Its lowest corner stays this far above the page, in sheet widths. */
const FLOOR = 0.03;
/** Within 35° of the page's own up, the copy keeps the page's up, so it peels off straight. */
const SNAP_UP = Math.cos(THREE.MathUtils.degToRad(35));
/** The no-camera view starts on the sheet's bottom-edge side, looking down at about 33°. */
const PREVIEW_READER = new THREE.Vector3(0, 0.55, 0.835).normalize();
/** How far the copy comes out of the virtual sheet there, in map units. */
const PREVIEW_LIFT = 0.3;

/** A lifted piece's shadow falls down and to the right by this much per unit of height. */
const SHADOW_FALL = new THREE.Vector2(0.28, -0.42);
/** Shadow quads reach this far past their piece, in page units, for the blur and the fall. */
const SHADOW_MARGIN = 0.07;
/** Dragging turns the copy: radians per view height moved, and the most it turns each way. */
const TURN = { perView: 3.2, yaw: 1.15, pitch: 0.6 };
/**
 * A section brought close to read: the most of the view it fills, how far from the camera it sits (a
 * share of the way to the copy), how far above the view's centre (a share of the view's height), and the
 * paper margin round it (page units).
 */
const DOCK = { width: 0.9, height: 0.62, distance: 0.5, up: 0.04, margin: 0.025 };
const HINT_TEXT = 'Tap anywhere to put it back';
/** How the hint sits: its width as a share of the view's width (and at most of its height), and its centre below the view's centre (share of its height). */
const HINT = { width: 0.7, widthOfHeight: 0.34, down: 0.33 };
/**
 * Draw order. The page first, then the shadows on it, then the paper cards (they hide what is behind
 * them), then the floating type (it hides nothing, so it must come after anything it is in front of).
 * A section brought close draws over everything, its paper backdrop first; the hint last of all.
 */
const ORDER = { sheet: -2, shadow: -1, solid: 0, ink: 1, top: 10, hint: 13 };

/** copy's axes as they lie on the paper, in map space: +x to the right edge, page top towards −Z, front up. */
const ON_PAGE = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);

interface Piece {
  def: PieceDef;
  mesh: THREE.Mesh;
  u: PieceUniforms;
  shadow: THREE.Mesh | null;
  shadowU: ShadowUniforms | null;
  /** Centre on the page and half size, in page units. */
  centre: THREE.Vector2;
  half: THREE.Vector2;
  /** Centre relative to its section's centre, and how far it stands out at rest, in page units. */
  offset: THREE.Vector2;
  depth: number;
  /** Where the found sweep is when it passes this piece (picture v, 1 at the top). */
  sweepAt: number;
  /** How dark its shadow is: type casts a lighter one, so it never reads as a second copy of the words. */
  shadowWeight: number;
}

interface Section {
  id: string;
  group: THREE.Group;
  pieces: Piece[];
  centre: THREE.Vector2;
  half: THREE.Vector2;
  /** Its place in the copy at rest. */
  restPosition: THREE.Vector3;
  restQuaternion: THREE.Quaternion;
  /** When its layers start to come apart, in seconds after the first show. */
  splitAt: number;
  /** The invisible tap area, or null for a section that cannot be brought close (a lone heading). */
  hit: THREE.Mesh | null;
  backdrop: THREE.Mesh | null;
  backdropU: PieceUniforms | null;
  /** 0 in its place in the copy, 1 up close in front of the camera. */
  dock: Spring;
  hover: Spring;
  onTop: boolean;
}

/** The section a piece belongs to, with the union of its pieces' boxes. */
function boxOf(defs: PieceDef[]): { centre: THREE.Vector2; half: THREE.Vector2 } {
  let left = Infinity;
  let right = -Infinity;
  let top = Infinity;
  let bottom = -Infinity;
  for (const def of defs) {
    left = Math.min(left, def.rect[0]);
    top = Math.min(top, def.rect[1]);
    right = Math.max(right, def.rect[2]);
    bottom = Math.max(bottom, def.rect[3]);
  }
  return {
    centre: new THREE.Vector2((left + right) / 2 - 0.5, (0.5 - (top + bottom) / 2) * PAGE_ASPECT),
    half: new THREE.Vector2((right - left) / 2, ((bottom - top) / 2) * PAGE_ASPECT),
  };
}

function hintTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 768;
  canvas.height = 112;
  const g = canvas.getContext('2d');
  if (g) {
    g.font = '600 42px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    const width = Math.min(canvas.width - 8, g.measureText(HINT_TEXT).width + 80);
    const x = (canvas.width - width) / 2;
    g.fillStyle = 'rgba(12, 14, 19, 0.72)';
    g.beginPath();
    g.roundRect(x, 8, width, 96, 48);
    g.fill();
    g.fillStyle = '#ffffff';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(HINT_TEXT, canvas.width / 2, 58);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

class CvMap implements MapModule {
  readonly root = new THREE.Group();
  readonly view?: { target: [number, number, number]; radius: number };

  private readonly renderer: THREE.WebGLRenderer;
  private readonly mode: 'ar' | 'preview';
  private readonly reduced: boolean;
  private readonly look: Look;
  private readonly texture: THREE.Texture;
  private readonly copy = new THREE.Group();
  private readonly sheet: THREE.Mesh;
  private readonly sheetU: SheetUniforms;
  private readonly sections: Section[] = [];
  private readonly byId = new Map<string, Section>();
  private readonly hits: THREE.Mesh[] = [];
  private readonly hint: THREE.Mesh;
  private readonly hintMaterial: THREE.MeshBasicMaterial;
  private readonly hitMaterial = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });

  private shown = false;
  private fade = 0;
  /** The first show's choreography is playing (or has played): times count from shownAt. */
  private playing = false;
  private shownAt = 0;
  /** The next rest pose is set outright; until settleUntil it keeps following the reader, smoothed. */
  private restFresh = false;
  private settleUntil = -1;
  private warmed = false;
  private time = 0;
  private focusId: string | null = null;
  private hoverId: string | null = null;
  private dragging = false;
  private readonly yaw = new Spring(0);
  private readonly pitch = new Spring(0);

  /** The rest pose: the direction the copy faces (map space), its up, and how far it comes out (sheet widths, or map units in preview). */
  private readonly facing = new THREE.Vector3(0, 1, 0);
  private readonly up = new THREE.Vector3(0, 0, -1);
  private readonly right = new THREE.Vector3(1, 0, 0);
  private readonly restQuaternion = new THREE.Quaternion().copy(ON_PAGE);
  private restLift = 0;

  // Scratch objects, so a frame allocates nothing
  private readonly basis = new THREE.Matrix4();
  private readonly toMap = new THREE.Matrix4();
  private readonly inverse = new THREE.Matrix4();
  private readonly dockMatrix = new THREE.Matrix4();
  private readonly restPosition = new THREE.Vector3();
  private readonly turned = new THREE.Quaternion();
  private readonly finalQuaternion = new THREE.Quaternion();
  private readonly euler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly v1 = new THREE.Vector3();
  private readonly v2 = new THREE.Vector3();
  private readonly v3 = new THREE.Vector3();
  private readonly v4 = new THREE.Vector3();
  private readonly v5 = new THREE.Vector3();
  private readonly q1 = new THREE.Quaternion();
  private readonly s1 = new THREE.Vector3();
  private readonly splitPosition = new THREE.Vector3();
  private readonly splitQuaternion = new THREE.Quaternion();
  private readonly identity = new THREE.Quaternion();
  private readonly one = new THREE.Vector3(1, 1, 1);

  constructor(context: MapContext, look: Look, texture: THREE.Texture) {
    this.renderer = context.renderer;
    this.mode = context.mode;
    this.reduced = context.reducedMotion;
    this.look = look;
    this.texture = texture;
    texture.anisotropy = Math.max(texture.anisotropy, context.renderer.capabilities.getMaxAnisotropy());

    // Group the pieces by section, keeping the layout's order.
    const groups = new Map<string, PieceDef[]>();
    for (const def of PIECES) {
      const list = groups.get(def.section);
      if (list) list.push(def);
      else groups.set(def.section, [def]);
    }

    const slots: THREE.Vector4[] = [];
    const order = [...groups.entries()]
      .map(([id, defs]) => ({ id, defs, box: boxOf(defs) }))
      .sort((a, b) => b.box.centre.y - a.box.centre.y || a.box.centre.x - b.box.centre.x);
    order.forEach(({ id, defs, box }, rank) => {
      const place = look.place(id, box.centre.x, box.centre.y);
      const group = new THREE.Group();
      group.position.set(box.centre.x, box.centre.y, 0);
      const pickable = defs.some((def) => def.kind === 'block' || def.kind === 'photo');
      const section: Section = {
        id,
        group,
        pieces: [],
        centre: box.centre,
        half: box.half,
        restPosition: new THREE.Vector3(place.x, place.y, place.z),
        restQuaternion: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), place.turn),
        splitAt: SPLIT.start + rank * SPLIT.stagger,
        hit: null,
        backdrop: null,
        backdropU: null,
        dock: new Spring(0),
        hover: new Spring(0),
        onTop: false,
      };

      for (const def of defs) {
        const [u0, v0, u1, v1] = def.rect;
        slots.push(new THREE.Vector4(u0, 1 - v1, u1, 1 - v0));
        const centre = new THREE.Vector2((u0 + u1) / 2 - 0.5, (0.5 - (v0 + v1) / 2) * PAGE_ASPECT);
        const half = new THREE.Vector2((u1 - u0) / 2, ((v1 - v0) / 2) * PAGE_ASPECT);
        const material = pieceMaterial(texture, look.style, def.kind, centre, half);
        const mesh = new THREE.Mesh(new THREE.PlaneGeometry(half.x * 2, half.y * 2), material);
        mesh.renderOrder = mesh.userData.order = def.kind === 'block' || def.kind === 'photo' ? ORDER.solid : ORDER.ink;
        const offset = new THREE.Vector2().subVectors(centre, box.centre);
        mesh.position.set(offset.x, offset.y, 0);
        group.add(mesh);

        let shadow: THREE.Mesh | null = null;
        let shadowU: ShadowUniforms | null = null;
        if (look.shadows) {
          const shadowMat = shadowMaterial(texture, def.kind, centre, half);
          shadow = new THREE.Mesh(
            new THREE.PlaneGeometry((half.x + SHADOW_MARGIN) * 2, (half.y + SHADOW_MARGIN) * 2),
            shadowMat,
          );
          shadow.position.set(centre.x, centre.y, 0.0008);
          shadow.renderOrder = ORDER.shadow;
          shadowU = shadowMat.uniforms as unknown as ShadowUniforms;
          this.copy.add(shadow);
        }

        section.pieces.push({
          def,
          mesh,
          u: material.uniforms as unknown as PieceUniforms,
          shadow,
          shadowU,
          centre,
          half,
          offset,
          depth: look.depth(def.kind),
          sweepAt: 0.5 + centre.y / PAGE_ASPECT,
          shadowWeight: def.kind === 'block' || def.kind === 'photo' ? 1 : 0.45,
        });
      }

      if (pickable) {
        const hit = new THREE.Mesh(
          new THREE.PlaneGeometry(box.half.x * 2 + 0.03, box.half.y * 2 + 0.03),
          this.hitMaterial,
        );
        hit.visible = false; // never drawn; rays still find it
        hit.position.z = 0.5 * Math.max(...section.pieces.map((piece) => piece.depth));
        hit.userData.section = id;
        group.add(hit);
        section.hit = hit;
        this.hits.push(hit);
      }
      if (pickable || look.panels) {
        // The paper behind a section brought close (and behind every section in a look with panels), so
        // its floating headings read over any background.
        const half = new THREE.Vector2(box.half.x + DOCK.margin, box.half.y + DOCK.margin);
        const backdropMat = pieceMaterial(texture, look.style, 'card', new THREE.Vector2(-10, -10), half);
        const backdrop = new THREE.Mesh(new THREE.PlaneGeometry(half.x * 2, half.y * 2), backdropMat);
        backdrop.position.z = -0.006;
        backdrop.renderOrder = backdrop.userData.order = ORDER.solid - 1; // under its own pieces when close
        backdrop.visible = false;
        group.add(backdrop);
        section.backdrop = backdrop;
        section.backdropU = backdropMat.uniforms as unknown as PieceUniforms;
      }

      this.copy.add(group);
      this.sections.push(section);
      this.byId.set(id, section);
    });

    const sheetMat = sheetMaterial(texture, look.style, slots);
    this.sheet = new THREE.Mesh(new THREE.PlaneGeometry(1, PAGE_ASPECT), sheetMat);
    this.sheetU = sheetMat.uniforms as unknown as SheetUniforms;
    this.sheet.renderOrder = ORDER.sheet;
    this.copy.add(this.sheet);

    this.hintMaterial = new THREE.MeshBasicMaterial({
      map: hintTexture(),
      transparent: true,
      depthTest: false,
      depthWrite: false,
      opacity: 0,
    });
    this.hint = new THREE.Mesh(new THREE.PlaneGeometry(1, 112 / 768), this.hintMaterial);
    this.hint.renderOrder = ORDER.hint;
    this.hint.visible = false;
    this.copy.add(this.hint);

    this.copy.visible = false;
    this.root.add(this.copy);

    if (this.mode === 'preview') {
      this.orient(this.v1.copy(PREVIEW_READER), this.v2.set(0, 0, -1), this.restQuaternion);
      this.axesFromRest();
      this.restLift = PREVIEW_LIFT;
      this.restPoint(this.v2, 1);
      const middle = this.v2.addScaledVector(this.facing, 0.08 * look.width);
      this.view = { target: [middle.x, middle.y, middle.z], radius: look.reach * look.width };
    }
  }

  /** In AR: true while a section brought close stays on screen after the page was lost, so taps still reach it. */
  get holding(): boolean {
    return this.focusId !== null;
  }

  show(first: boolean): void {
    this.shown = true;
    if (first) {
      this.playing = true;
      this.shownAt = this.time;
      this.fade = 0;
      this.restFresh = true;
      this.settleUntil = this.time + LIFT.start + 0.6 * LIFT.length;
    } else if (this.fade < 0.05 && !this.inFirstShow()) {
      this.restFresh = true; // turn to face the reader from wherever they are now
      this.settleUntil = this.time + SETTLE_AGAIN;
    }
  }

  hide(): void {
    this.shown = false;
  }

  pick(raycaster: THREE.Raycaster): string | null {
    if (this.focusId) return this.focusId; // a section is up close: a tap anywhere puts it back
    if (this.fade < 0.3) return null;
    const hit = raycaster.intersectObjects(this.hits, false)[0];
    return hit ? (hit.object.userData.section as string) : null;
  }

  tap(id: string): boolean {
    if (this.focusId) this.setFocus(null);
    else if (this.byId.get(id)?.hit) this.setFocus(id);
    return true; // the copy is the content: the app opens no cards
  }

  focus(id: string | null): void {
    this.setFocus(id && this.byId.get(id)?.hit ? id : null);
  }

  hover(id: string | null): void {
    this.hoverId = id;
  }

  drag(dx: number, dy: number, done: boolean): void {
    if (done || this.focusId) {
      this.dragging = false;
      return;
    }
    this.dragging = true;
    this.yaw.set(THREE.MathUtils.clamp(this.yaw.value + dx * TURN.perView, -TURN.yaw, TURN.yaw));
    this.pitch.set(THREE.MathUtils.clamp(this.pitch.value + dy * TURN.perView, -TURN.pitch, TURN.pitch));
  }

  /** The room view: does this ray hit the copy (its page or a section), so a long press can pick it up? */
  grab(raycaster: THREE.Raycaster): boolean {
    if (this.focusId || this.fade < 0.3) return false;
    // Rays find the page and the hit areas even when they are not drawn (the wall look hides the page).
    return raycaster.intersectObject(this.sheet, false).length > 0 || raycaster.intersectObjects(this.hits, false).length > 0;
  }

  /** The room view: the copy was moved, so it turns to face the reader again, as after being found again. */
  reaim(): void {
    if (this.mode === 'preview') return;
    this.settleUntil = Math.max(this.settleUntil, this.time + SETTLE_AGAIN);
  }

  update(frame: MapFrame): void {
    const { dt, camera } = frame;
    const scale = frame.scale;
    this.time = frame.time;
    if (!this.warmed) this.warmUp(camera);

    const rate = dt / (this.shown ? FADE_IN : FADE_OUT);
    this.fade = this.shown ? Math.min(1, this.fade + rate) : Math.max(0, this.fade - rate);
    if (this.restFresh || this.time < this.settleUntil) {
      this.placeRest(camera, scale, this.restFresh ? 1 : 1 - Math.exp(-SETTLE_RATE * dt));
      this.restFresh = false;
    }

    const t = this.time - this.shownAt;
    const motion = this.playing && !this.reduced;
    const lift = motion ? easeOutBack(progress(t, LIFT.start, LIFT.length), 0.9) : 1;
    const sweep = motion && t < SWEEP.start + SWEEP.length ? 1.04 - 1.08 * progress(t, SWEEP.start, SWEEP.length) : -1;

    // The copy: from lying on the page to its rest pose, turned by the reader's finger. Once out it stays
    // completely still: no sway, bob or breathing (James, 17 Dec 2026: "Can't you just make it so that it
    // comes out and stay still?").
    if (!this.dragging) {
      this.yaw.step(0, dt, 5, 0.6);
      this.pitch.step(0, dt, 5, 0.6);
    }
    this.euler.set(this.pitch.value, this.yaw.value, 0);
    this.turned.setFromEuler(this.euler);
    this.finalQuaternion.copy(this.restQuaternion).multiply(this.turned);
    this.restPoint(this.restPosition, scale);
    this.copy.position.copy(this.restPosition).multiplyScalar(lift);
    this.copy.position.y += (1 - lift) * (0.002 / scale); // just above the paper, never in it
    this.copy.quaternion.slerpQuaternions(ON_PAGE, this.finalQuaternion, lift);
    this.copy.scale.setScalar(lerp(1 / scale, this.look.width, lift));
    this.copy.updateWorldMatrix(true, false);
    this.inverse.copy(this.copy.matrixWorld).invert();

    // The camera-locked frame used by a section brought close and by the hint.
    camera.updateMatrixWorld();
    const lens = camera as THREE.PerspectiveCamera;
    const fov = lens.isPerspectiveCamera ? THREE.MathUtils.degToRad(lens.fov) : Math.PI / 4;
    const aspect = lens.isPerspectiveCamera ? lens.aspect : 1;
    const eye = this.v1.setFromMatrixPosition(camera.matrixWorld);
    const distance = eye.distanceTo(this.v2.setFromMatrixPosition(this.copy.matrixWorld)) * DOCK.distance;
    const viewHeight = 2 * distance * Math.tan(fov / 2);
    const viewWidth = viewHeight * aspect;

    let closest = 0;
    let closestId: string | null = null;
    for (const section of this.sections) {
      const docked = section.dock.step(section.id === this.focusId ? 1 : 0, dt, this.reduced ? 14 : 9, 1);
      if (docked > closest) {
        closest = docked;
        closestId = section.id;
      }
    }
    let firstSplit = 0;
    const dim = closest;

    for (const section of this.sections) {
      const split = motion ? easeOutBack(progress(t, section.splitAt, SPLIT.length), 1.5) : 1;
      firstSplit = Math.max(firstSplit, split);
      const docked = section.dock.value;
      const hover = section.hover.step(section.id === this.hoverId && !this.focusId ? 1 : 0, dt, 14, 1);
      // With reduced motion a section fades out of its place and into the close view, instead of flying.
      const travel = this.reduced ? (docked < 0.5 ? 0 : 1) : docked;
      const crossFade = this.reduced ? Math.abs(1 - 2 * docked) : 1;

      // Its place in the copy as the layers come apart...
      this.splitPosition.set(section.centre.x, section.centre.y, 0).lerp(section.restPosition, split);
      this.splitQuaternion.slerpQuaternions(this.identity, section.restQuaternion, split);
      // ...and, while brought close, the camera-locked pose, expressed in the copy.
      if (travel > 0.0005) {
        const fit = Math.min(
          (DOCK.width * viewWidth) / (2 * (section.half.x + DOCK.margin)),
          (DOCK.height * viewHeight) / (2 * (section.half.y + DOCK.margin)),
        );
        this.dockMatrix
          .compose(this.v3.set(0, DOCK.up * viewHeight, -distance), this.identity, this.s1.set(fit, fit, fit))
          .premultiply(camera.matrixWorld)
          .premultiply(this.inverse);
        this.dockMatrix.decompose(this.v3, this.q1, this.s1);
        section.group.position.lerpVectors(this.splitPosition, this.v3, travel);
        section.group.quaternion.slerpQuaternions(this.splitQuaternion, this.q1, travel);
        section.group.scale.lerpVectors(this.one, this.s1, travel);
      } else {
        section.group.position.copy(this.splitPosition);
        section.group.quaternion.copy(this.splitQuaternion);
        section.group.scale.copy(this.one);
      }
      this.setOnTop(section, docked > 0.002);

      const others = section.id === closestId ? 0 : dim;
      const opacity = Math.max(this.fade, docked) * (1 - 0.8 * others) * crossFade;
      section.group.visible = opacity > 0.002;
      for (const piece of section.pieces) {
        piece.mesh.position.z = lerp(piece.depth * split, 0.002, travel);
        piece.u.uOpacity.value = opacity;
        piece.u.uTime.value = this.time;
        const swept = sweep < -0.5 ? 0 : 0.8 * Math.exp(-(((piece.sweepAt - sweep) * 9) ** 2));
        piece.u.uGlow.value = Math.max(swept, 0.35 * hover);
        if (piece.shadow && piece.shadowU) {
          const height = this.splitPosition.z + piece.mesh.position.z;
          piece.shadow.position.set(
            this.splitPosition.x + piece.offset.x + SHADOW_FALL.x * height,
            this.splitPosition.y + piece.offset.y + SHADOW_FALL.y * height,
            0.0008,
          );
          const soft = 0.004 + 0.12 * height;
          piece.shadowU.uSoft.value = soft;
          piece.shadowU.uBias.value = 1 + Math.log2(1 + soft * 1400);
          piece.shadowU.uStrength.value =
            this.fade * 0.3 * piece.shadowWeight * smoothstep(0, 0.02, height) * (1 - docked) * (1 - 0.6 * others);
          piece.shadow.visible = piece.shadowU.uStrength.value > 0.002;
        }
      }
      if (section.backdrop && section.backdropU) {
        const panel = this.look.panels ? opacity * clamp01(split) : 0;
        const value = Math.max(panel, clamp01(travel * 1.5) * crossFade);
        section.backdrop.visible = value > 0.002;
        section.backdropU.uOpacity.value = value;
        section.backdropU.uTime.value = this.time;
      }
    }

    // The page the pieces lift off.
    const sheetOpacity = this.fade * lerp(1, this.look.sheetOpacity, clamp01(firstSplit)) * (1 - 0.6 * dim);
    this.sheet.visible = sheetOpacity > 0.002;
    this.sheetU.uOpacity.value = sheetOpacity;
    this.sheetU.uEmptied.value = motion ? smoothstep(0, 0.25, firstSplit) : 1;
    this.sheetU.uScan.value = sweep;
    this.sheetU.uTime.value = this.time;

    // The hint under a section brought close.
    this.hint.visible = closest > 0.002;
    if (this.hint.visible) {
      const width = Math.min(HINT.width * viewWidth, HINT.widthOfHeight * viewHeight);
      this.dockMatrix
        .compose(this.v3.set(0, -HINT.down * viewHeight, -distance * 0.99), this.identity, this.s1.set(width, width, width))
        .premultiply(camera.matrixWorld)
        .premultiply(this.inverse);
      this.dockMatrix.decompose(this.hint.position, this.hint.quaternion, this.hint.scale);
      this.hintMaterial.opacity = smoothstep(0.6, 1, closest);
    }

    this.copy.visible = this.fade > 0 || closest > 0;
  }

  dispose(): void {
    this.root.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    });
    this.hintMaterial.map?.dispose();
    this.hitMaterial.dispose();
    this.texture.dispose(); // frees this renderer's copy; the next view uploads its own
    this.root.removeFromParent();
  }

  // --- internals ---

  private inFirstShow(): boolean {
    return this.playing && this.time - this.shownAt < SPLIT.start + SPLIT.stagger * this.sections.length + SPLIT.length;
  }

  private setFocus(id: string | null): void {
    this.focusId = id;
    if (id) {
      this.dragging = false;
      this.hoverId = null;
    }
  }

  /** Draws a section over everything while it is brought close (and on its way back). */
  private setOnTop(section: Section, onTop: boolean): void {
    if (section.onTop === onTop) return;
    section.onTop = onTop;
    section.group.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh || mesh === section.hit) return;
      const order = mesh.userData.order as number;
      mesh.renderOrder = onTop ? ORDER.top + 1 + order : order;
      (mesh.material as THREE.Material).depthTest = !onTop;
    });
  }

  /**
   * The rest pose, from where the reader is: the copy faces them, comes part of the way towards them,
   * and keeps the phone's up (or the page's, when they are close), so it reads upright whether the CV
   * lies on a desk or stands on a laptop screen.
   */
  private placeRest(camera: THREE.Camera, scale: number, blend: number): void {
    if (this.mode === 'preview') return; // fixed in the constructor
    this.root.updateWorldMatrix(true, false);
    const toMap = this.toMap.copy(this.root.matrixWorld).invert();
    const eye = this.v1.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(toMap); // map units
    const distance = Math.max(eye.length(), 1e-6);
    const facing = eye.divideScalar(distance);
    if (facing.y < MIN_RISE) {
      const flat = Math.hypot(facing.x, facing.z) || 1;
      const across = Math.sqrt(1 - MIN_RISE * MIN_RISE) / flat;
      facing.set(facing.x * across, MIN_RISE, facing.z * across);
    }
    const lift = THREE.MathUtils.clamp(this.look.lift * distance * scale, 0.25, 2.4); // sheet widths
    const phoneUp = this.v2.set(0, 1, 0).transformDirection(camera.matrixWorld).transformDirection(toMap);
    this.orient(facing, phoneUp, this.q1);
    if (blend >= 1) {
      this.restQuaternion.copy(this.q1);
      this.restLift = lift;
    } else {
      this.restQuaternion.slerp(this.q1, blend);
      this.restLift = lerp(this.restLift, lift, blend);
    }
    this.axesFromRest();
  }

  /**
   * The orientation that faces along `facing` (a unit vector) with `wanted` as its up, or the page's top
   * when the two are close. wanted is changed in place.
   */
  private orient(facing: THREE.Vector3, wanted: THREE.Vector3, out: THREE.Quaternion): void {
    const pageUp = this.v3.set(0, 0, -1);
    pageUp.addScaledVector(facing, -pageUp.dot(facing));
    wanted.addScaledVector(facing, -wanted.dot(facing));
    const pageOk = pageUp.lengthSq() > 1e-4;
    const wantedOk = wanted.lengthSq() > 1e-4;
    if (pageOk) pageUp.normalize();
    if (wantedOk) wanted.normalize();
    const up = this.v4;
    if (wantedOk && !(pageOk && wanted.dot(pageUp) > SNAP_UP)) up.copy(wanted);
    else if (pageOk) up.copy(pageUp);
    else up.set(0, 1, 0).addScaledVector(facing, -facing.y).normalize();
    const right = this.v5.crossVectors(up, facing).normalize();
    up.crossVectors(facing, right);
    this.basis.makeBasis(right, up, facing);
    out.setFromRotationMatrix(this.basis);
  }

  /** right, up and facing: the rest orientation's axes in map space. */
  private axesFromRest(): void {
    this.right.set(1, 0, 0).applyQuaternion(this.restQuaternion);
    this.up.set(0, 1, 0).applyQuaternion(this.restQuaternion);
    this.facing.set(0, 0, 1).applyQuaternion(this.restQuaternion);
  }

  /** The copy's centre at rest, in map units, kept above the page. */
  private restPoint(target: THREE.Vector3, scale: number): THREE.Vector3 {
    const preview = this.mode === 'preview';
    target.copy(this.facing).multiplyScalar(preview ? this.restLift : this.restLift / scale);
    const halfWidth = this.look.width / 2;
    const halfHeight = (this.look.width * PAGE_ASPECT) / 2;
    const lowest = target.y - Math.abs(this.right.y) * halfWidth - Math.abs(this.up.y) * halfHeight;
    const floor = preview ? 0.01 : FLOOR / scale;
    if (lowest < floor) target.y += floor - lowest;
    return target;
  }

  /** Uploads the picture and compiles the shaders before anything shows, so the first frames do not stall. */
  private warmUp(camera: THREE.Camera): void {
    this.warmed = true;
    try {
      this.renderer.initTexture(this.texture);
      let top: THREE.Object3D = this.root;
      while (top.parent) top = top.parent;
      this.renderer.compile(this.root, camera, top as THREE.Scene);
    } catch (error) {
      console.warn('[map] warm-up skipped', error);
    }
  }
}

export async function createCvMap(context: MapContext, id: LookId): Promise<MapModule> {
  const texture = await loadPage();
  return new CvMap(context, LOOKS[id], texture);
}
