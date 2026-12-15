// Placeholder 3D map. It proves the AR pipeline end to end: a stem rising from
// the paper, a centre disc, twelve nodes, lines, and the grow-in, fade, idle,
// focus and tap behaviour the app expects.
//
// The real map is designed in a separate session (docs/map-design-brief.md) and
// replaces this whole folder (docs/map-export.md). Like the real one, this file
// imports only three and ../stage/map-contract.

import * as THREE from 'three';
import {
  CENTRE_ID,
  type CreateMap,
  type MapCategory,
  type MapContext,
  type MapFrame,
  type MapModule,
} from '../stage/map-contract';

// Sizes in sheet widths (1 = the printed sheet's width).
const CENTRE_Y = 0.4; // the centre floats this high above the paper
const SPREAD_XZ = 0.42; // radius of the flattened sphere the nodes sit on
const SPREAD_Y = 0.17; // its half-height, so the lowest node is about 0.25 above the paper
const CENTRE_RADIUS = 0.11; // the centre disc is 0.22 across
const NODE_RADIUS = 0.04;
const HIT_RADIUS = 0.075; // invisible tap target around each node

const TURN_SECONDS = 90; // idle spin: one turn per 90 s
const BOB = 0.008; // idle bob height

const TINTS: Record<MapCategory, number> = {
  work: 0x7fb2ff,
  research: 0x9be7c4,
  founder: 0xffc46b,
  education: 0xc6a8ff,
  extra: 0xff9fb3,
};

const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));
const easeOutCubic = (t: number): number => 1 - (1 - t) ** 3;
const easeOutBack = (t: number): number => {
  const c = 1.70158;
  return 1 + (c + 1) * (t - 1) ** 3 + c * (t - 1) ** 2;
};
/** Progress from 0 to 1 of a step that starts at `start` and lasts `length` seconds. */
const step = (time: number, start: number, length: number): number => clamp01((time - start) / length);

function makeCanvas(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('2D canvas is not available');
  return [canvas, context];
}

function textureFrom(canvas: HTMLCanvasElement): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/** The centre disc: a frosted circle with a simple person glyph, until the real photo arrives. */
function drawCentre(): THREE.CanvasTexture {
  const size = 512;
  const [canvas, g] = makeCanvas(size, size);
  const c = size / 2;
  const fill = g.createRadialGradient(c * 0.7, c * 0.6, 10, c, c, c);
  fill.addColorStop(0, 'rgba(255,255,255,0.95)');
  fill.addColorStop(1, 'rgba(214,222,236,0.92)');
  g.fillStyle = fill;
  g.beginPath();
  g.arc(c, c, c - 6, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = 'rgba(70,82,104,0.85)';
  g.beginPath();
  g.arc(c, c * 0.78, c * 0.26, 0, Math.PI * 2); // head
  g.fill();
  g.beginPath();
  g.ellipse(c, c * 1.52, c * 0.48, c * 0.42, 0, Math.PI, 0); // shoulders
  g.fill();
  g.lineWidth = 10;
  g.strokeStyle = 'rgba(255,255,255,0.9)';
  g.beginPath();
  g.arc(c, c, c - 8, 0, Math.PI * 2);
  g.stroke();
  return textureFrom(canvas);
}

/** A label pill, drawn once at double resolution. Returns the texture and its width ÷ height. */
function drawLabel(text: string, bold: boolean): [THREE.CanvasTexture, number] {
  const fontSize = 44;
  const font = `${bold ? 600 : 500} ${fontSize}px system-ui, -apple-system, "Segoe UI", sans-serif`;
  const [, probe] = makeCanvas(8, 8);
  probe.font = font;
  const textWidth = Math.ceil(probe.measureText(text).width);
  const height = 76;
  const width = textWidth + 56;
  const [canvas, g] = makeCanvas(width, height);
  g.fillStyle = 'rgba(24,28,36,0.62)';
  g.beginPath();
  g.roundRect(2, 2, width - 4, height - 4, (height - 4) / 2);
  g.fill();
  g.strokeStyle = 'rgba(255,255,255,0.5)';
  g.lineWidth = 2;
  g.stroke();
  g.font = font;
  g.fillStyle = '#ffffff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, width / 2, height / 2 + 2);
  return [textureFrom(canvas), width / height];
}

/**
 * Hangs a label sprite under its parent on screen, whatever the viewing angle: the
 * sprite stays at the parent's centre and its anchor moves to above its top edge.
 * An offset in 3D (lower y) would slide behind the parent when seen from above.
 */
function hangBelow(label: THREE.Sprite, gap: number, height: number): void {
  label.center.set(0.5, 1 + gap / height);
  label.frustumCulled = false; // its culling sphere no longer covers where it is drawn
}

interface FadeEntry {
  material: THREE.Material;
  base: number;
}

interface NodePart {
  id: string;
  home: THREE.Vector3; // resting position, before the bob
  group: THREE.Group; // moved and scaled by the animations
  ball: THREE.Mesh;
  label: THREE.Sprite;
  hit: THREE.Mesh;
  phase: number; // bob phase
  focus: number; // eased 0..1 towards "focused"
  hover: number; // eased 0..1 towards "under the mouse"
  dim: number; // eased 0..1 towards "dimmed"
}

class PlaceholderMap implements MapModule {
  readonly root = new THREE.Group();

  private readonly reducedMotion: boolean;
  private readonly cloud = new THREE.Group(); // spins slowly; holds the centre, nodes and lines
  private readonly stem: THREE.Mesh;
  private readonly footRing: THREE.Mesh;
  private readonly ripple: THREE.Mesh;
  private readonly centre = new THREE.Group();
  private readonly centreDisc: THREE.Mesh;
  private readonly centreHit: THREE.Mesh;
  private readonly lines: THREE.LineSegments;
  private readonly linePositions: Float32Array;
  private readonly nodes: NodePart[] = [];
  private readonly hits: THREE.Object3D[] = [];
  private readonly fades: FadeEntry[] = [];
  private readonly lineMaterial: THREE.LineBasicMaterial;
  private readonly rippleMaterial: THREE.MeshBasicMaterial;

  // Animation state
  private mode: 'hidden' | 'growing' | 'shown' | 'fading-in' | 'fading-out' = 'hidden';
  private modeTime = 0; // seconds in the current mode
  private opacity = 0; // overall fade, 0..1
  private focusedId: string | null = null;
  private hoveredId: string | null = null;
  private spin = 0;

  // Scratch objects, so update() allocates nothing
  private readonly cameraPosition = new THREE.Vector3();
  private readonly hitList: THREE.Intersection[] = [];

  constructor(context: MapContext) {
    this.reducedMotion = context.reducedMotion;
    this.root.name = 'placeholder-map';
    this.root.add(this.cloud);

    // Stem: a thin glowing rod from the paper up to the centre, so the map reads as growing out of the sheet.
    const stemMaterial = this.fadeable(
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, depthWrite: false }),
    );
    const stemGeometry = new THREE.CylinderGeometry(0.004, 0.008, 1, 12, 1, true);
    stemGeometry.translate(0, 0.5, 0); // base at y = 0, so scaling y grows it upwards
    this.stem = new THREE.Mesh(stemGeometry, stemMaterial);
    this.stem.scale.y = CENTRE_Y - CENTRE_RADIUS;
    this.root.add(this.stem);

    // A small ring on the paper where the stem meets the sheet.
    this.footRing = new THREE.Mesh(
      new THREE.RingGeometry(0.035, 0.045, 48),
      this.fadeable(
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.7, depthWrite: false, side: THREE.DoubleSide }),
      ),
    );
    this.footRing.rotation.x = -Math.PI / 2;
    this.footRing.position.y = 0.003;
    this.root.add(this.footRing);

    // A ripple that runs across the paper during the first grow-in.
    this.rippleMaterial = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.ripple = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 64), this.rippleMaterial);
    this.ripple.rotation.x = -Math.PI / 2;
    this.ripple.position.y = 0.002;
    this.ripple.visible = false;
    this.root.add(this.ripple);

    // Centre: a disc that always faces the camera, with a label under it.
    this.centre.position.y = CENTRE_Y;
    this.cloud.add(this.centre);
    this.centreDisc = new THREE.Mesh(
      new THREE.CircleGeometry(CENTRE_RADIUS, 64),
      this.fadeable(new THREE.MeshBasicMaterial({ map: drawCentre(), transparent: true, depthWrite: false })),
    );
    this.centre.add(this.centreDisc);
    const [centreLabelTexture, centreAspect] = drawLabel(context.content.centre.label, true);
    const centreLabel = new THREE.Sprite(
      this.fadeable(new THREE.SpriteMaterial({ map: centreLabelTexture, transparent: true, depthWrite: false })),
    );
    centreLabel.scale.set(0.05 * centreAspect, 0.05, 1);
    hangBelow(centreLabel, CENTRE_RADIUS + 0.012, 0.05);
    this.centre.add(centreLabel);
    this.centreHit = this.makeHit(CENTRE_RADIUS * 1.15, CENTRE_ID);
    this.centre.add(this.centreHit);

    // Nodes on a flattened sphere around the centre. Fixed positions, the same every time.
    const count = context.content.nodes.length;
    const golden = Math.PI * (3 - Math.sqrt(5));
    context.content.nodes.forEach((content, i) => {
      const t = (i + 0.5) / count;
      const yUnit = (1 - 2 * t) * 0.75; // stay away from the poles, so no node hides behind the centre
      const ring = Math.sqrt(1 - yUnit * yUnit);
      const angle = i * golden;
      const home = new THREE.Vector3(
        Math.cos(angle) * ring * SPREAD_XZ,
        CENTRE_Y + yUnit * SPREAD_Y,
        Math.sin(angle) * ring * SPREAD_XZ,
      );

      const group = new THREE.Group();
      group.position.copy(home);
      const ball = new THREE.Mesh(
        new THREE.SphereGeometry(NODE_RADIUS, 32, 16),
        this.fadeable(
          new THREE.MeshStandardMaterial({
            color: TINTS[content.category],
            roughness: 0.25,
            metalness: 0.05,
            transparent: true,
            opacity: 0.92,
          }),
        ),
      );
      const [labelTexture, aspect] = drawLabel(content.label, false);
      const label = new THREE.Sprite(
        this.fadeable(new THREE.SpriteMaterial({ map: labelTexture, transparent: true, depthWrite: false })),
      );
      label.scale.set(0.036 * aspect, 0.036, 1);
      hangBelow(label, NODE_RADIUS + 0.008, 0.036);
      const hit = this.makeHit(HIT_RADIUS, content.id);
      group.add(ball, label, hit);
      this.cloud.add(group);
      this.nodes.push({ id: content.id, home, group, ball, label, hit, phase: i * 1.7, focus: 0, hover: 0, dim: 0 });
    });

    // Lines from the centre to each node, rewritten every frame as the nodes move.
    this.linePositions = new Float32Array(count * 6);
    const lineGeometry = new THREE.BufferGeometry();
    lineGeometry.setAttribute('position', new THREE.BufferAttribute(this.linePositions, 3).setUsage(THREE.DynamicDrawUsage));
    this.lineMaterial = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false });
    this.lines = new THREE.LineSegments(lineGeometry, this.lineMaterial);
    this.lines.frustumCulled = false;
    this.cloud.add(this.lines);

    this.applyFade(0);
    this.root.visible = false;
  }

  show(first: boolean): void {
    this.root.visible = true;
    if (first && !this.reducedMotion) {
      this.mode = 'growing';
    } else {
      this.settle();
      this.mode = 'fading-in';
    }
    this.modeTime = 0;
  }

  hide(): void {
    if (this.mode === 'hidden') return;
    this.mode = 'fading-out';
    this.modeTime = 0;
  }

  focus(id: string | null): void {
    this.focusedId = id;
  }

  hover(id: string | null): void {
    this.hoveredId = id;
  }

  pick(raycaster: THREE.Raycaster): string | null {
    if (!this.root.visible || this.opacity < 0.5) return null;
    this.hitList.length = 0;
    raycaster.intersectObjects(this.hits, false, this.hitList);
    const first = this.hitList[0];
    return first ? (first.object.userData.id as string) : null;
  }

  update(frame: MapFrame): void {
    const { dt, camera } = frame;
    if (this.mode === 'hidden') return;
    this.modeTime += dt;

    // Overall fade, and the grow-in timeline.
    let grow = 1; // 1 = everything in place
    if (this.mode === 'growing') {
      grow = 0;
      this.animateGrowIn(this.modeTime);
      if (this.modeTime >= 1.2) this.enterShown();
    } else if (this.mode === 'fading-in') {
      // From wherever the fade is, so a quick lost-and-found does not flash.
      this.opacity = Math.min(1, this.opacity + dt / 0.25);
      if (this.opacity >= 1) this.enterShown();
    } else if (this.mode === 'fading-out') {
      this.opacity = Math.max(0, this.opacity - dt / 0.3);
      if (this.opacity <= 0) {
        this.mode = 'hidden';
        this.root.visible = false;
        this.ripple.visible = false;
        return;
      }
    }

    // Idle motion: a slow spin of the whole cloud and a gentle bob per node.
    if (!this.reducedMotion) {
      this.spin = (this.spin + (dt * Math.PI * 2) / TURN_SECONDS) % (Math.PI * 2);
      this.cloud.rotation.y = this.spin;
    }

    // Focus: the focused node grows, the rest shrink a little and dim.
    const ease = 1 - Math.exp(-dt * (this.reducedMotion ? 30 : 10));
    const anyFocus = this.focusedId !== null;
    for (const node of this.nodes) {
      const focused = node.id === this.focusedId;
      node.focus += ((focused ? 1 : 0) - node.focus) * ease;
      node.hover += ((node.id === this.hoveredId && !anyFocus ? 1 : 0) - node.hover) * ease;
      node.dim += ((anyFocus && !focused ? 1 : 0) - node.dim) * ease;
      if (grow === 1) {
        const bob = this.reducedMotion ? 0 : Math.sin(frame.time * 1.3 + node.phase) * BOB;
        node.group.position.set(node.home.x, node.home.y + bob, node.home.z);
        node.group.scale.setScalar(1 + 0.6 * node.focus + 0.12 * node.hover - 0.15 * node.dim);
      }
    }
    const centreFocus = this.focusedId === CENTRE_ID ? 1 : 0;
    if (grow === 1) this.centre.scale.setScalar(1 + 0.15 * centreFocus);

    // Fade, with dimmed nodes at 40 %.
    this.applyFade(this.opacity);
    if (this.mode !== 'growing') this.lineMaterial.opacity = 0.45 * this.opacity;
    for (const node of this.nodes) {
      const dimFactor = 1 - 0.6 * node.dim;
      (node.ball.material as THREE.Material).opacity = 0.92 * this.opacity * dimFactor;
      (node.label.material as THREE.Material).opacity = this.opacity * dimFactor;
    }

    // Billboards: the centre disc turns to face the camera. Labels are sprites and do this on their own.
    camera.getWorldPosition(this.cameraPosition);
    this.centreDisc.lookAt(this.cameraPosition);

    this.updateLines();
  }

  dispose(): void {
    this.root.removeFromParent();
    this.root.traverse((child) => {
      const mesh = child as THREE.Mesh;
      mesh.geometry?.dispose();
      const materials = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
      for (const material of materials) {
        for (const value of Object.values(material)) {
          if (value instanceof THREE.Texture) value.dispose();
        }
        material.dispose();
      }
    });
  }

  // --- helpers ---

  private enterShown(): void {
    this.mode = 'shown';
    this.opacity = 1;
    this.settle();
  }

  /** Puts the parts the grow-in animates at their resting state. */
  private settle(): void {
    this.ripple.visible = false;
    this.stem.scale.y = CENTRE_Y - CENTRE_RADIUS;
  }

  /** The first appearance: stem, ripple, then the centre, then the nodes one by one, then the lines. */
  private animateGrowIn(time: number): void {
    this.opacity = 1;
    const stemProgress = easeOutCubic(step(time, 0, 0.3));
    this.stem.scale.y = Math.max(0.0001, (CENTRE_Y - CENTRE_RADIUS) * stemProgress);

    const rippleProgress = step(time, 0, 0.9);
    this.ripple.visible = rippleProgress < 1;
    this.ripple.scale.setScalar(0.05 + 0.4 * easeOutCubic(rippleProgress));
    this.rippleMaterial.opacity = 0.6 * (1 - rippleProgress);

    const centreProgress = step(time, 0.12, 0.35);
    this.centre.scale.setScalar(Math.max(0.0001, easeOutBack(centreProgress)));

    this.nodes.forEach((node, i) => {
      const p = step(time, 0.25 + i * 0.04, 0.4);
      const e = easeOutCubic(p);
      // Fly from the stem's foot along a gentle arc to the resting position.
      node.group.position.set(node.home.x * e, node.home.y * e + Math.sin(Math.PI * e) * 0.06, node.home.z * e);
      node.group.scale.setScalar(Math.max(0.0001, easeOutBack(p)));
    });

    this.lineMaterial.opacity = 0.45 * step(time, 0.55, 0.3);
  }

  private updateLines(): void {
    const p = this.linePositions;
    const c = this.centre.position;
    this.nodes.forEach((node, i) => {
      const o = i * 6;
      p[o] = c.x;
      p[o + 1] = c.y;
      p[o + 2] = c.z;
      p[o + 3] = node.group.position.x;
      p[o + 4] = node.group.position.y;
      p[o + 5] = node.group.position.z;
    });
    (this.lines.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
  }

  private applyFade(opacity: number): void {
    for (const entry of this.fades) entry.material.opacity = entry.base * opacity;
  }

  private fadeable<M extends THREE.Material>(material: M): M {
    this.fades.push({ material, base: material.opacity });
    return material;
  }

  private makeHit(radius: number, id: string): THREE.Mesh {
    const hit = new THREE.Mesh(new THREE.SphereGeometry(radius, 12, 8), new THREE.MeshBasicMaterial({ visible: false }));
    hit.userData.id = id;
    this.hits.push(hit);
    return hit;
  }
}

export const createMap: CreateMap = (context) => new PlaceholderMap(context);
