// The no-camera view: the same map on a virtual copy of the printed sheet, turned
// by dragging or by moving the phone (phone-look.ts), and zoomed by pinching (or the mouse wheel). Used when the reader taps
// "View without camera", when AR cannot start, and with ?preview while designing
// the map. It never loads MindAR. The map has the AR view's size over the sheet
// (config.mapScale); a pinch here moves the camera instead of resizing the map.
// A map can take a drag itself (MapModule.press, the website view's scrolling page): a drag that starts on
// it, and the mouse wheel over it, go to the map instead of turning or zooming the view. A long press (or
// a held mouse button) on a part the map picks up (MapModule.lift, a website window) moves that part.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import paperUrl from '../assets/sheet/paper.png?url';
import { config, debug } from '../config';
import type { MapModule } from '../stage/map-contract';
import { MapCarry } from '../stage/carry';
import { DragTurn } from '../stage/drag';
import { HoldDrag } from '../stage/hold-drag';
import { addDebugHelpers, addLights } from '../stage/space';
import { TapDetector } from '../stage/tap';
import { PhoneLook } from './phone-look';

export interface PreviewEvents {
  /** A tap on the view: the id of the node it hit, or null. */
  onTap(id: string | null): void;
  /** The reader started turning the view (the first time only). */
  onFirstDrag(): void;
  /** The phone has started sending how it is turned, so moving it now turns the view (the first time only). */
  onPhoneLook(): void;
}

/** The map's size over the sheet, as in the AR view; the framing below is in map units and scales with it. */
const SCALE = config.mapScale;
/** The mind maps' framing, for maps that do not give their own (MapModule.view): a little below the map's centre, so the sheet stays in view. */
const DEFAULT_VIEW = { target: [0, 0.3, 0] as [number, number, number], radius: 0.75 };
const NEAREST = 1.2; // pinching in stops at this many times the fitted radius, just outside the map
const FARTHEST = 1.6; // pinching out stops at this many times the distance that fits the map
const IDLE_RESUME_MS = 4000; // the slow spin resumes this long after the last drag

/** A soft shadow under the sheet, drawn once. */
function shadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const g = canvas.getContext('2d');
  if (g) {
    const gradient = g.createRadialGradient(32, 32, 8, 32, 32, 32);
    gradient.addColorStop(0, 'rgba(0,0,0,0.55)');
    gradient.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gradient;
    g.fillRect(0, 0, 64, 64);
  }
  return new THREE.CanvasTexture(canvas);
}

/**
 * The desk under a lamp, as the page's backdrop draws it (app.css, --desk-lamp), drawn once. The view
 * paints it itself, so its canvas is solid like the camera view's: a see-through canvas over the page's
 * layers flickered on an iPhone (James, 18 Dec 2026). Drawn in shares of the width and height and then
 * stretched to the screen, as the CSS gradients are.
 */
function deskTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const g = canvas.getContext('2d');
  if (g) {
    g.fillStyle = '#121110';
    g.fillRect(0, 0, size, size);
    // Ellipse at (x, y) with radii (rx, ry), all shares of the side; colour fading out at `end` of the way.
    const glow = (x: number, y: number, rx: number, ry: number, rgb: string, alpha: number, end: number): void => {
      g.save();
      g.translate(x * size, y * size);
      g.scale(rx * size, ry * size);
      const gradient = g.createRadialGradient(0, 0, 0, 0, 0, 1);
      gradient.addColorStop(0, `rgba(${rgb}, ${alpha})`);
      gradient.addColorStop(end, `rgba(${rgb}, 0)`);
      g.fillStyle = gradient;
      g.fillRect(-4, -4, 8, 8);
      g.restore();
    };
    glow(0.5, 1.2, 1.2, 0.8, '0, 0, 0', 0.55, 0.6);
    glow(0.3, 0.18, 0.9, 0.6, '244, 228, 204', 0.09, 0.7);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export class PreviewViewer {
  private readonly container: HTMLElement;
  private readonly events: PreviewEvents;
  /** The renderer the map is drawn with. */
  readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  /** The viewpoint that dragging and pinching move (OrbitControls)... */
  private readonly base = new THREE.PerspectiveCamera(40, 1, 0.05 * SCALE, 40 * SCALE);
  /** ...and the one drawn: the base, moved further round the copy as the phone turns (look). */
  private readonly camera = new THREE.PerspectiveCamera(40, 1, 0.05 * SCALE, 40 * SCALE);
  private readonly look: PhoneLook;
  private readonly spherical = new THREE.Spherical();
  private readonly offset = new THREE.Vector3();
  /** Sizes the map over the virtual sheet (config.mapScale), about the sheet's centre. */
  private readonly sizer = new THREE.Group();
  private readonly controls: OrbitControls;
  private readonly tap: TapDetector;
  /** Drags that started on something the map scrolls go to the map (mapDrag), not to the controls. */
  private readonly drag: DragTurn;
  private mapDrag = false;
  private wheelTimer = 0;
  /** A long press on a part the map moves itself. */
  private readonly holdDrag: HoldDrag;
  private readonly carry: MapCarry;
  private readonly raycaster = new THREE.Raycaster();
  private readonly resizeObserver: ResizeObserver;
  private readonly reducedMotion: boolean;
  /** Where the camera turns round, and the radius of the sphere round it that fits on screen (in the scene's units). */
  private readonly lookAt = new THREE.Vector3().fromArray(DEFAULT_VIEW.target).multiplyScalar(SCALE);
  private fitRadius = DEFAULT_VIEW.radius * SCALE;
  /** Or the box (width, height) round it that fits on screen, when the map gives one. */
  private fitBox: [number, number] | null = null;
  /**
   * How far the view looks below that point: a box with room to spare above and below (a tall phone) keeps
   * its top edge at the screen's top, and the room shows under it, where the paper is.
   */
  private readonly fitShift = new THREE.Vector3();
  private map: MapModule | null = null;
  private dragged = false;
  private hovered: string | null = null;
  private readonly pointer = new THREE.Vector2();
  private pointerMoved = false;
  private idleTimer = 0;
  private lastFrame: number | null = null;
  private time = 0;
  private stopped = false;

  constructor(container: HTMLElement, events: PreviewEvents, reducedMotion: boolean) {
    this.container = container;
    this.events = events;
    this.reducedMotion = reducedMotion;

    // A solid canvas, with the desk drawn in it (deskTexture). The context is made here because three.js
    // always asks for a see-through one, even with alpha: false.
    const canvas = document.createElement('canvas');
    const attributes: WebGLContextAttributes = { alpha: false, antialias: true, depth: true, stencil: true };
    const context = canvas.getContext('webgl2', attributes) ?? canvas.getContext('webgl', attributes);
    if (!context) throw new Error('WebGL is not available');
    this.renderer = new THREE.WebGLRenderer({ canvas, context });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, config.maxPixelRatio));
    this.renderer.domElement.className = 'stage-canvas';
    container.append(this.renderer.domElement);
    this.scene.background = deskTexture();

    // The virtual sheet, lying flat in map space: 1 unit wide, origin at its centre.
    const paperTexture = new THREE.TextureLoader().load(paperUrl);
    paperTexture.colorSpace = THREE.SRGBColorSpace;
    paperTexture.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    const paper = new THREE.Mesh(
      new THREE.PlaneGeometry(1, config.sheetAspect),
      new THREE.MeshBasicMaterial({ map: paperTexture, color: 0xf2f2f2 }),
    );
    paper.rotation.x = -Math.PI / 2;
    const shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(1.5, config.sheetAspect * 1.35),
      new THREE.MeshBasicMaterial({ map: shadowTexture(), transparent: true, depthWrite: false }),
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = -0.002;
    this.sizer.scale.setScalar(SCALE);
    this.scene.add(shadow, paper, this.sizer);
    addLights(this.scene);
    if (debug) addDebugHelpers(this.scene, this.sizer);

    // Start from the reader's side of the sheet (its bottom edge), looking down at about 35 degrees.
    this.controls = new OrbitControls(this.base, this.renderer.domElement);
    this.controls.target.copy(this.lookAt);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.enablePan = false; // two fingers only zoom
    this.controls.rotateSpeed = 0.8;
    this.controls.zoomSpeed = 1.2;
    this.controls.minPolarAngle = 0.12 * Math.PI;
    this.controls.maxPolarAngle = 0.46 * Math.PI; // never under the paper
    this.controls.autoRotate = !reducedMotion;
    this.controls.autoRotateSpeed = 0; // the map turns itself; turning the view too cancelled that out
    this.controls.addEventListener('start', this.handleDragStart);
    this.controls.addEventListener('end', this.handleDragEnd);
    this.look = new PhoneLook(() => this.events.onPhoneLook());
    // npm run dev only: lets a test script read the view's state (window.__preview).
    if (import.meta.env.DEV) (window as unknown as { __preview?: PreviewViewer }).__preview = this;

    this.tap = new TapDetector(this.renderer.domElement, this.handleTap);
    this.drag = new DragTurn(this.renderer.domElement, this.handleMapDrag);
    this.carry = new MapCarry(this.renderer.domElement);
    this.holdDrag = new HoldDrag(
      this.renderer.domElement,
      {
        onHold: (x, y) => {
          if (!this.carry.hold(this.map, this.camera, x, y)) return false;
          this.controls.enabled = false;
          this.renderer.domElement.style.cursor = 'grabbing';
          return true;
        },
        onMove: (x, y) => this.carry.move(x, y),
        onDrop: () => {
          this.carry.drop(this.map);
          this.renderer.domElement.style.cursor = '';
        },
      },
      config.tap,
    );
    // Capture phase on the container: decided before OrbitControls sees the pointer on the canvas.
    container.addEventListener('pointerdown', this.handlePress, true);
    container.addEventListener('pointerup', this.handleRelease, true);
    container.addEventListener('pointercancel', this.handleRelease, true);
    container.addEventListener('wheel', this.handleWheel, { capture: true, passive: false });
    this.renderer.domElement.addEventListener('pointermove', this.handlePointerMove);
    this.renderer.domElement.addEventListener('pointerleave', this.handlePointerLeave);
    this.resizeObserver = new ResizeObserver(() => this.fit(false));
    this.resizeObserver.observe(container);
    this.fit(true);
  }

  /** Hands the map to the viewer, which shows it at once and disposes of it in stop(). */
  attach(map: MapModule): void {
    this.map = map;
    this.sizer.add(map.root);
    if (map.view) {
      this.lookAt.fromArray(map.view.target).multiplyScalar(SCALE);
      this.fitRadius = map.view.radius * SCALE;
      this.fitBox = map.view.box ? [map.view.box[0] * SCALE, map.view.box[1] * SCALE] : null;
      this.controls.target.copy(this.lookAt);
      this.fit(true);
    }
  }

  start(): void {
    this.map?.show(true);
    this.renderer.setAnimationLoop(this.frame);
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    window.clearTimeout(this.idleTimer);
    this.renderer.setAnimationLoop(null);
    this.resizeObserver.disconnect();
    this.tap.dispose();
    this.drag.dispose();
    this.holdDrag.dispose();
    window.clearTimeout(this.wheelTimer);
    this.container.removeEventListener('pointerdown', this.handlePress, true);
    this.container.removeEventListener('pointerup', this.handleRelease, true);
    this.container.removeEventListener('pointercancel', this.handleRelease, true);
    this.container.removeEventListener('wheel', this.handleWheel, true);
    this.renderer.domElement.removeEventListener('pointermove', this.handlePointerMove);
    this.renderer.domElement.removeEventListener('pointerleave', this.handlePointerLeave);
    this.controls.dispose();
    this.look.dispose();
    this.map?.dispose();
    this.map = null;
    this.scene.traverse((child) => {
      const mesh = child as THREE.Mesh;
      mesh.geometry?.dispose();
      const material = mesh.material as THREE.MeshBasicMaterial | undefined;
      material?.map?.dispose();
      material?.dispose();
    });
    (this.scene.background as THREE.Texture | null)?.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }

  // --- internals ---

  /** Sizes the canvas to the container; on first use, also sets the distance so the whole map fits. */
  private fit(initial: boolean): void {
    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;
    this.renderer.setSize(width, height, false);
    for (const camera of [this.base, this.camera]) {
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    }

    const vertical = THREE.MathUtils.degToRad(this.camera.fov);
    const horizontal = 2 * Math.atan(Math.tan(vertical / 2) * this.camera.aspect);
    const distance = this.fitBox
      ? Math.max(this.fitBox[0] / 2 / Math.tan(horizontal / 2), this.fitBox[1] / 2 / Math.tan(vertical / 2))
      : this.fitRadius / Math.sin(Math.min(vertical, horizontal) / 2);
    this.controls.minDistance = Math.min(this.fitRadius * NEAREST, distance);
    this.controls.maxDistance = distance * FARTHEST;
    const polar = THREE.MathUtils.degToRad(55);
    const spare = this.fitBox ? Math.max(0, distance * Math.tan(vertical / 2) - this.fitBox[1] / 2) : 0;
    const shift = new THREE.Vector3(0, -Math.sin(polar), Math.cos(polar)).multiplyScalar(spare); // down the screen
    if (initial) {
      this.fitShift.copy(shift);
      this.controls.target.copy(this.lookAt).add(shift);
      this.base.position.set(0, Math.cos(polar) * distance, Math.sin(polar) * distance).add(this.controls.target);
      this.controls.update();
      this.placeCamera(0);
    } else if (!shift.equals(this.fitShift)) {
      const moved = shift.clone().sub(this.fitShift);
      this.fitShift.copy(shift);
      this.controls.target.add(moved);
      this.base.position.add(moved);
    }
  }

  /**
   * The drawn viewpoint: the one dragging and pinching left, moved further round the copy by as much as
   * the phone has turned since the view opened (none on a computer), never under the paper.
   */
  private placeCamera(dt: number): void {
    const target = this.controls.target;
    this.spherical.setFromVector3(this.offset.copy(this.base.position).sub(target));
    const { minPolarAngle, maxPolarAngle } = this.controls; // from straight above: the top and bottom limits
    this.look.step(dt, minPolarAngle - this.spherical.phi, maxPolarAngle - this.spherical.phi);
    this.spherical.theta += this.look.yaw;
    this.spherical.phi = THREE.MathUtils.clamp(this.spherical.phi + this.look.pitch, minPolarAngle, maxPolarAngle);
    this.camera.position.setFromSpherical(this.spherical).add(target);
    this.camera.lookAt(target);
  }

  private readonly handleDragStart = (): void => {
    window.clearTimeout(this.idleTimer);
    this.controls.autoRotate = false;
    if (!this.dragged) {
      this.dragged = true;
      this.events.onFirstDrag();
    }
  };

  private readonly handleDragEnd = (): void => {
    if (this.reducedMotion) return;
    window.clearTimeout(this.idleTimer);
    this.idleTimer = window.setTimeout(() => {
      this.controls.autoRotate = true;
    }, IDLE_RESUME_MS);
  };

  /** Desktop only: remember where the mouse is; the frame loop asks the map what is under it. */
  private readonly handlePointerMove = (event: PointerEvent): void => {
    if (event.pointerType !== 'mouse' || event.buttons !== 0) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    this.pointerMoved = true;
  };

  private readonly handlePointerLeave = (): void => {
    this.pointerMoved = false;
    this.setHovered(null);
  };

  private setHovered(id: string | null): void {
    if (id === this.hovered) return;
    this.hovered = id;
    this.map?.hover?.(id);
    this.renderer.domElement.style.cursor = id ? 'pointer' : '';
  }

  private toNdc(event: { clientX: number; clientY: number }, out: THREE.Vector2): THREE.Vector2 {
    const rect = this.renderer.domElement.getBoundingClientRect();
    return out.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
  }

  /** A first finger (or the mouse) goes down: on something the map scrolls, the drag is the map's. */
  private readonly handlePress = (event: PointerEvent): void => {
    if (!event.isPrimary || (event.pointerType === 'mouse' && event.button !== 0) || !this.map?.press) return;
    this.raycaster.setFromCamera(this.toNdc(event, this.pointer), this.camera);
    this.mapDrag = this.map.press(this.raycaster);
    this.controls.enabled = !this.mapDrag;
  };

  private readonly handleRelease = (event: PointerEvent): void => {
    if (!event.isPrimary) return;
    // The map's drag (if any) still gets its end from DragTurn, which listens on the canvas after this.
    this.controls.enabled = true;
  };

  private readonly handleMapDrag = (dx: number, dy: number, done: boolean): void => {
    if (this.carry.active) {
      if (done) this.mapDrag = false;
      return; // a window is being moved, not scrolled
    }
    if (!this.mapDrag || !this.map?.drag) return;
    this.map.drag(dx, dy, done);
    if (done) this.mapDrag = false;
  };

  /** The mouse wheel over something the map scrolls scrolls it, instead of zooming. */
  private readonly handleWheel = (event: WheelEvent): void => {
    if (!this.map?.press || !this.map.drag) return;
    this.raycaster.setFromCamera(this.toNdc(event, this.pointer), this.camera);
    if (!this.map.press(this.raycaster)) return;
    event.preventDefault();
    event.stopPropagation();
    const lines = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? window.innerHeight : 1;
    const height = this.renderer.domElement.clientHeight || window.innerHeight;
    this.map.drag(0, (-event.deltaY * lines) / height, false);
    this.map.drag(0, 0, true); // no extra glide: wheels and trackpads bring their own
    this.pointerMoved = true; // the link under the mouse has changed
  };

  private readonly handleTap = (ndc: THREE.Vector2): void => {
    if (!this.map) return;
    this.raycaster.setFromCamera(ndc, this.camera);
    this.events.onTap(this.map.pick(this.raycaster));
  };

  private readonly frame = (now: number): void => {
    const seconds = now / 1000;
    const dt = this.lastFrame === null ? 0 : Math.min(0.1, Math.max(0, seconds - this.lastFrame));
    this.lastFrame = seconds;
    this.time += dt;
    this.controls.update(dt);
    this.placeCamera(dt);
    if (this.pointerMoved && this.map) {
      this.pointerMoved = false; // at most one hover test per frame
      this.raycaster.setFromCamera(this.pointer, this.camera);
      this.setHovered(this.map.pick(this.raycaster));
    }
    this.carry.step(this.map, this.camera);
    this.map?.update({ dt, time: this.time, camera: this.camera, scale: SCALE });
    this.renderer.render(this.scene, this.camera);
  };
}
