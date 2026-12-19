// A floating website panel: a rounded window onto one part of the digital CV (the page, or one project's
// sheet), with its bar pinned at the top and the rest scrolling under it like a real page. Pictures load
// only near the part of the page in view, and those far from it are freed again.
//
// Spaces: `group` is in panel units (1 wide, `aspect` tall, centred, +z its front). Its child `frame`
// is in CSS px of the part, origin at the window's top-left corner, y down (a piece at frame (x, y)
// sits at local (x, -y)).
//
// A link is in one of three zones: the browser-style strip at the top (the map's own buttons, such as a
// project window's X), the part's pinned bar, or the page that scrolls.

import * as THREE from 'three';
import { Spring } from '../motion';
import { loadPicture, type Link, type Part } from './data';
import { frameGeometry, panelMaterial, uniformsOf, type PanelUniforms } from './material';

export type Zone = 'chrome' | 'bar' | 'page';

export interface PanelOptions {
  part: Part;
  /** The window's height, in the part's CSS px, the chrome strip and the bar included. */
  windowHeight: number;
  /** Height of a browser-style strip above the bar (the website panel), in CSS px; 0 for none. */
  chrome?: number;
  chromeTexture?: THREE.Texture;
  /** Buttons drawn on that strip, as boxes in the window's CSS px (from its top-left corner). */
  chromeLinks?: Link[];
  /** true: the content starts under the bar (the page's sticky top bar); false: below it (a project's bar). */
  barOverlaps: boolean;
  /** CSS px. */
  radius: number;
  paper: THREE.Color;
}

/** Layers, back to front, and the gap between two layers in CSS px (a few hundredths of a millimetre in AR). */
const LAYER = { shadow: 0, paper: 1, tile: 2, overlay: 3, highlight: 4, bar: 5, chrome: 6, scroll: 7 };
const LAYER_GAP = 0.4;
/** Pull for a drag past either end, and how a fling slows down (per second). */
const RUBBER = 0.35;
const FRICTION = 4.2;
const SCROLLBAR = { width: 5, inset: 4, min: 36, showFor: 0.9 };
const INK = new THREE.Color(0.11, 0.1, 0.09);
const LIGHT = new THREE.Color(1, 1, 1);

interface TileMesh {
  mesh: THREE.Mesh;
  u: PanelUniforms;
  file: string;
  y: number;
  h: number;
  /** 0 not asked for, 1 loading, 2 shown, 3 failed. */
  state: number;
  texture: THREE.Texture | null;
}

export class Panel {
  readonly group = new THREE.Group();
  readonly part: Part;
  /** Height ÷ width of the window. */
  readonly aspect: number;
  /** CSS px of the window. */
  readonly width: number;
  readonly height: number;
  /** The tiles currently shown are all loaded (the window is not blank anywhere). */
  ready = false;

  private readonly frame = new THREE.Group();
  private readonly chrome: number;
  private readonly chromeLinks: Link[];
  private readonly barHeight: number;
  /** Where the content's top sits in the frame at scroll 0, and the top of the part of the window it scrolls in. */
  private readonly contentTop: number;
  private readonly viewTop: number;
  private readonly maxScroll: number;
  private readonly tiles: TileMesh[] = [];
  private readonly materials: THREE.ShaderMaterial[] = [];
  private readonly hitMesh: THREE.Mesh;
  private readonly hitMaterial = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  private readonly shadowU: PanelUniforms;
  private readonly barU: PanelUniforms | null = null;
  private readonly highlight: THREE.Mesh;
  private readonly highlightU: PanelUniforms;
  private readonly overlay: THREE.Mesh | null = null;
  private readonly overlayU: PanelUniforms | null = null;
  private readonly scrollbar: THREE.Mesh;
  private readonly scrollbarU: PanelUniforms;
  private readonly owned: THREE.Texture[] = [];

  private opacity = 1;
  private scroll = 0;
  private velocity = 0;
  private dragging = false;
  private pending = 0;
  private lastDragAt = -1;
  private time = 0;
  private target: number | null = null;
  private readonly glide = new Spring(0);
  private scrollShownUntil = -1;
  private readonly scrollFade = new Spring(0);
  private hovered: Link | null = null;
  private hoveredZone: Zone = 'page';
  private flashLink: Link | null = null;
  private flashZone: Zone = 'page';
  private flashAt = -10;
  private readonly hoverFade = new Spring(0);
  private galleryWant = 0;
  private released = false;

  private readonly v1 = new THREE.Vector3();
  private readonly v2 = new THREE.Vector3();

  constructor(options: PanelOptions) {
    const { part } = options;
    this.part = part;
    this.width = part.width;
    this.height = options.windowHeight;
    this.aspect = this.height / this.width;
    this.chrome = options.chrome ?? 0;
    this.chromeLinks = options.chromeLinks ?? [];
    this.barHeight = part.bar.file ? part.bar.height : 0;
    this.contentTop = this.chrome + (options.barOverlaps ? 0 : this.barHeight);
    this.viewTop = options.barOverlaps ? this.chrome : this.chrome + this.barHeight;
    this.maxScroll = Math.max(0, part.height - (this.height - this.contentTop));

    this.frame.scale.setScalar(1 / this.width);
    this.frame.position.set(-0.5, this.aspect / 2, 0);
    this.group.add(this.frame);

    const W = this.width;
    const H = this.height;
    const windowBox = new THREE.Vector4(0, 0, W, H);
    const viewClip = new THREE.Vector4(0, this.viewTop, W, H);

    // The soft shadow under the window, a little lower, so the panel reads over any background.
    const margin = 70;
    const shadow = this.piece(LAYER.shadow, W + 2 * margin, H + 2 * margin, -margin, -margin + 14, { soft: true });
    this.shadowU = shadow.u;
    shadow.u.uColor.value.setRGB(0.05, 0.04, 0.03);
    shadow.u.uShape.value.set(6, 18, W - 6, H + 6);
    shadow.u.uShapeRadius.value = options.radius;
    shadow.u.uSoft.value = 34;
    shadow.mesh.renderOrder = -1;

    // The paper: the site's own background, shown wherever a picture is still loading.
    const paper = this.piece(LAYER.paper, W, H, 0, 0);
    paper.u.uColor.value.copy(options.paper);
    this.round(paper.u, windowBox, options.radius);

    for (const tile of part.tiles) {
      const { mesh, u } = this.piece(LAYER.tile, W, tile.h, 0, 0);
      u.uClip.value.copy(viewClip);
      this.round(u, windowBox, options.radius);
      mesh.visible = false;
      this.tiles.push({ mesh, u, file: tile.file, y: tile.y, h: tile.h, state: 0, texture: null });
    }

    if (part.gallery) {
      const [gx, gy, gw, gh] = part.gallery.r;
      const { mesh, u } = this.piece(LAYER.overlay, gw, gh, gx, 0);
      u.uClip.value.copy(viewClip);
      this.round(u, windowBox, options.radius);
      mesh.visible = false;
      this.overlay = mesh;
      this.overlayU = u;
      mesh.userData.x = gx;
      mesh.userData.y = gy;
    }

    const highlight = this.piece(LAYER.highlight, 1, 1, 0, 0);
    this.highlight = highlight.mesh;
    this.highlightU = highlight.u;
    highlight.u.uColor.value.copy(INK);
    this.round(highlight.u, windowBox, options.radius);
    highlight.mesh.visible = false;

    if (this.barHeight > 0) {
      const bar = this.piece(LAYER.bar, W, this.barHeight, 0, this.chrome);
      this.barU = bar.u;
      this.round(bar.u, windowBox, options.radius);
      bar.mesh.visible = false;
      this.load(part.bar.file).then((texture) => {
        if (this.released) return;
        bar.u.uMap.value = texture;
        bar.u.uUseMap.value = 1;
        bar.mesh.visible = true;
      });
    }

    if (this.chrome > 0 && options.chromeTexture) {
      const strip = this.piece(LAYER.chrome, W, this.chrome, 0, 0);
      strip.u.uMap.value = options.chromeTexture;
      strip.u.uUseMap.value = 1;
      this.round(strip.u, windowBox, options.radius);
    }

    const scrollbar = this.piece(LAYER.scroll, 1, 1, 0, 0);
    this.scrollbar = scrollbar.mesh;
    this.scrollbarU = scrollbar.u;
    scrollbar.u.uColor.value.copy(INK);
    this.round(scrollbar.u, windowBox, options.radius);
    scrollbar.mesh.visible = false;

    this.hitMesh = new THREE.Mesh(frameGeometry(W, H), this.hitMaterial);
    this.hitMesh.visible = false; // never drawn; rays still find it
    this.frame.add(this.hitMesh);
  }

  // --- what the map calls ---

  setOpacity(value: number): void {
    this.opacity = value;
    this.group.visible = value > 0.002;
  }

  /** Where the ray meets the window: out is set to that point in frame px; returns its distance, or -1 on a miss. */
  hitPoint(raycaster: THREE.Raycaster, out: THREE.Vector2): number {
    if (!this.group.visible) return -1;
    const hit = raycaster.intersectObject(this.hitMesh, false)[0];
    if (!hit) return -1;
    this.frame.updateWorldMatrix(true, false);
    const local = this.frame.worldToLocal(this.v1.copy(hit.point));
    out.set(local.x, -local.y);
    return hit.distance;
  }

  /** The link at a point of the window (frame px), or null. */
  linkAt(point: THREE.Vector2): { link: Link; zone: Zone } | null {
    const { x, y } = point;
    if (y < this.chrome) {
      const link = this.find(this.chromeLinks, x, y);
      return link ? { link, zone: 'chrome' } : null;
    }
    if (y < this.chrome + this.barHeight) {
      const by = y - this.chrome;
      const link = this.find(this.part.bar.links, x, by);
      return link ? { link, zone: 'bar' } : null;
    }
    if (y < this.viewTop) return null;
    const link = this.find(this.part.links, x, y - this.contentTop + this.scroll);
    return link ? { link, zone: 'page' } : null;
  }

  /** The window's height on screen, as a share of the view's height (for turning a drag into px). */
  screenShare(camera: THREE.Camera): number {
    this.frame.updateWorldMatrix(true, false);
    const top = this.v1.set(this.width / 2, 0, 0).applyMatrix4(this.frame.matrixWorld).project(camera);
    const bottom = this.v2.set(this.width / 2, -this.height, 0).applyMatrix4(this.frame.matrixWorld).project(camera);
    const share = Math.abs(top.y - bottom.y) / 2;
    return Number.isFinite(share) ? Math.min(Math.max(share, 0.05), 4) : 1;
  }

  /** A finger moved the page by px (down positive, as the finger moves). */
  dragBy(px: number): void {
    this.dragging = true;
    this.target = null;
    const outside = this.scroll < 0 || this.scroll > this.maxScroll;
    const step = -px * (outside ? RUBBER : 1);
    this.scroll += step;
    this.pending += step;
    this.lastDragAt = this.time;
    this.scrollShownUntil = this.time + SCROLLBAR.showFor;
  }

  /** The finger lifted: carry on at its speed, slowing down. */
  release(): void {
    this.dragging = false;
    if (this.time - this.lastDragAt > 0.12) this.velocity = 0;
    this.velocity = THREE.MathUtils.clamp(this.velocity, -6000, 6000);
  }

  /** Glide to a place on the page (a link to one of its sections), in CSS px. */
  scrollTo(y: number): void {
    this.target = THREE.MathUtils.clamp(y, 0, this.maxScroll);
    this.glide.set(this.scroll);
    this.velocity = 0;
    this.scrollShownUntil = this.time + SCROLLBAR.showFor + 0.6;
  }

  get scrolled(): number {
    return this.scroll;
  }

  /** Light up a link (the mouse is over it), or nothing. */
  hover(link: Link | null, zone: Zone = 'page'): void {
    this.hovered = link;
    this.hoveredZone = zone;
  }

  /** A short flash on a tapped link, so a tap is seen to land. */
  flash(link: Link, zone: Zone): void {
    this.flashLink = link;
    this.flashZone = zone;
    this.flashAt = this.time;
  }

  /** Show one of the gallery's screenshots (0 is the one the page was captured with). */
  showScreenshot(index: number): void {
    const gallery = this.part.gallery;
    if (!gallery || !this.overlay || !this.overlayU || index < 0 || index >= gallery.files.length) return;
    this.galleryWant = index;
    const file = gallery.files[index];
    if (!file) {
      this.overlay.visible = false;
      return;
    }
    const u = this.overlayU;
    const overlay = this.overlay;
    this.load(file).then((texture) => {
      if (this.released || this.galleryWant !== index) return;
      u.uMap.value = texture;
      u.uUseMap.value = 1;
      overlay.visible = true;
    });
  }

  update(dt: number, time: number): void {
    this.time = time;
    this.moveScroll(dt);

    // Pieces that scroll.
    const top = this.contentTop - this.scroll;
    const viewHeight = this.height - this.viewTop;
    let ready = true;
    for (const tile of this.tiles) {
      const y = top + tile.y;
      this.place(tile.mesh, tile.u, 0, y);
      const onScreen = y < this.height && y + tile.h > this.viewTop;
      const near = y < this.height + viewHeight && y + tile.h > this.viewTop - viewHeight;
      const far = y > this.height + 2.5 * viewHeight || y + tile.h < this.viewTop - 2.5 * viewHeight;
      if (near && tile.state === 0) this.loadTile(tile);
      if (onScreen && tile.state !== 2 && tile.state !== 3) ready = false;
      if (far && tile.state === 2 && tile.texture) {
        tile.texture.dispose(); // frees this renderer's copy; it uploads again when needed
        tile.mesh.visible = false;
        tile.state = 4;
      } else if (!far && tile.state === 4) {
        tile.mesh.visible = true;
        tile.state = 2;
      }
    }
    this.ready = ready;
    if (this.overlay && this.overlayU) {
      this.place(this.overlay, this.overlayU, this.overlay.userData.x as number, top + (this.overlay.userData.y as number));
    }

    // The link under the mouse, or a tapped one flashing.
    const flash = Math.max(0, 1 - (time - this.flashAt) / 0.45);
    const hover = this.hoverFade.step(this.hovered ? 1 : 0, dt, 16, 1);
    const shown = flash > 0 ? this.flashLink : this.hovered;
    const zone = flash > 0 ? this.flashZone : this.hoveredZone;
    // Dark ink on the page, light on the dark strip at the top.
    const alpha = zone === 'chrome' ? Math.max(0.16 * hover, 0.32 * flash) : Math.max(0.07 * hover, 0.16 * flash);
    if (shown && alpha > 0.003) {
      const [x, y, w, h] = shown.r;
      const fy = zone === 'chrome' ? y : zone === 'bar' ? this.chrome + y : top + y;
      this.highlightU.uColor.value.copy(zone === 'chrome' ? LIGHT : INK);
      this.highlight.visible = true;
      this.highlight.scale.set(w, h, 1);
      this.highlightU.uScale.value.set(w, h);
      this.place(this.highlight, this.highlightU, x, fy);
      this.highlightU.uShape.value.set(x, fy, x + w, fy + h);
      this.highlightU.uShapeRadius.value = zone === 'chrome' ? Math.min(w, h) / 2 : Math.min(16, h / 2);
      if (zone === 'chrome') this.highlightU.uClip.value.set(0, 0, this.width, this.chrome);
      else this.highlightU.uClip.value.set(0, zone === 'bar' ? this.chrome : this.viewTop, this.width, this.height);
      this.highlightU.uOpacity.value = alpha * this.opacity;
    } else {
      this.highlight.visible = false;
    }

    // The scroll bar, while the page moves.
    const moving = this.dragging || Math.abs(this.velocity) > 30 || this.target !== null;
    if (moving) this.scrollShownUntil = Math.max(this.scrollShownUntil, time + 0.25);
    const fade = this.scrollFade.step(time < this.scrollShownUntil && this.maxScroll > 0 ? 1 : 0, dt, 10, 1);
    this.scrollbar.visible = fade > 0.01;
    if (this.scrollbar.visible) {
      const track = viewHeight - 2 * SCROLLBAR.inset;
      const length = Math.max(SCROLLBAR.min, (track * viewHeight) / this.part.height);
      const at = THREE.MathUtils.clamp(this.scroll / this.maxScroll, 0, 1);
      const x = this.width - SCROLLBAR.inset - SCROLLBAR.width;
      const y = this.viewTop + SCROLLBAR.inset + at * (track - length);
      this.scrollbar.scale.set(SCROLLBAR.width, length, 1);
      this.scrollbarU.uScale.value.set(SCROLLBAR.width, length);
      this.place(this.scrollbar, this.scrollbarU, x, y);
      this.scrollbarU.uShape.value.set(x, y, x + SCROLLBAR.width, y + length);
      this.scrollbarU.uShapeRadius.value = SCROLLBAR.width / 2;
      this.scrollbarU.uOpacity.value = 0.38 * fade * this.opacity;
    }

    for (const material of this.materials) {
      const u = uniformsOf(material);
      if (u === this.highlightU || u === this.scrollbarU) continue;
      u.uOpacity.value = u === this.shadowU ? 0.42 * this.opacity : this.opacity;
    }
  }

  /** Frees this renderer's copies of the pictures (they stay cached for the next time). */
  releasePictures(): void {
    for (const tile of this.tiles) {
      if (tile.texture) tile.texture.dispose();
      if (tile.state === 2) tile.state = 4;
      tile.mesh.visible = false;
    }
    for (const texture of this.owned) texture.dispose();
    this.barU?.uMap.value?.dispose();
    if (this.overlay) this.overlay.visible = false;
    this.galleryWant = 0;
  }

  dispose(): void {
    this.released = true;
    this.releasePictures();
    this.frame.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (mesh.isMesh) mesh.geometry.dispose();
    });
    for (const material of this.materials) material.dispose();
    this.hitMaterial.dispose();
    this.group.removeFromParent();
  }

  // --- internals ---

  private piece(
    layer: number,
    w: number,
    h: number,
    x: number,
    y: number,
    options: { soft?: boolean } = {},
  ): { mesh: THREE.Mesh; u: PanelUniforms } {
    const material = panelMaterial(options);
    this.materials.push(material);
    const mesh = new THREE.Mesh(frameGeometry(w, h), material);
    mesh.renderOrder = layer;
    mesh.userData.z = layer * LAYER_GAP;
    const u = uniformsOf(material);
    this.place(mesh, u, x, y);
    this.frame.add(mesh);
    return { mesh, u };
  }

  private place(mesh: THREE.Mesh, u: PanelUniforms, x: number, y: number): void {
    mesh.position.set(x, -y, mesh.userData.z as number);
    u.uOffset.value.set(x, y);
  }

  private round(u: PanelUniforms, box: THREE.Vector4, radius: number): void {
    u.uWindow.value.copy(box);
    u.uRadius.value = radius;
  }

  private find(links: Link[], x: number, y: number): Link | null {
    let best: Link | null = null;
    let bestArea = Infinity;
    const slack = 6; // a little more than the box, for a finger
    for (const link of links) {
      const [lx, ly, lw, lh] = link.r;
      if (x < lx - slack || x > lx + lw + slack || y < ly - slack || y > ly + lh + slack) continue;
      const area = lw * lh;
      if (area < bestArea) {
        best = link;
        bestArea = area;
      }
    }
    return best;
  }

  private load(file: string): Promise<THREE.Texture> {
    const request = loadPicture(file);
    request.then((texture) => {
      if (!this.owned.includes(texture)) this.owned.push(texture);
    }, () => {});
    return request;
  }

  private loadTile(tile: TileMesh): void {
    tile.state = 1;
    this.load(tile.file).then(
      (texture) => {
        if (this.released) return;
        tile.texture = texture;
        tile.u.uMap.value = texture;
        tile.u.uUseMap.value = 1;
        tile.mesh.visible = true;
        tile.state = 2;
      },
      (error: unknown) => {
        console.warn('[site] picture failed', tile.file, error);
        tile.state = 3;
      },
    );
  }

  private moveScroll(dt: number): void {
    if (dt <= 0) return;
    if (this.dragging) {
      // The finger's speed, smoothed over the last few frames.
      const speed = this.pending / dt;
      this.velocity += (speed - this.velocity) * Math.min(1, dt * 18);
      this.pending = 0;
      return;
    }
    this.pending = 0;
    if (this.target !== null) {
      this.scroll = this.glide.step(this.target, dt, 9, 1);
      if (Math.abs(this.scroll - this.target) < 0.5) {
        this.scroll = this.target;
        this.target = null;
      }
      return;
    }
    if (this.scroll < 0 || this.scroll > this.maxScroll) {
      const edge = this.scroll < 0 ? 0 : this.maxScroll;
      this.velocity *= Math.exp(-18 * dt);
      this.scroll = edge + (this.scroll - edge) * Math.exp(-11 * dt) + this.velocity * dt * 0.2;
      if (Math.abs(this.scroll - edge) < 0.3) {
        this.scroll = edge;
        this.velocity = 0;
      }
      return;
    }
    if (Math.abs(this.velocity) > 1) {
      this.scroll += this.velocity * dt;
      this.velocity *= Math.exp(-FRICTION * dt);
    } else {
      this.velocity = 0;
    }
  }
}
