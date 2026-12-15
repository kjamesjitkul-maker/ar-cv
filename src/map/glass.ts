// The faked liquid glass (brief: "Faked in 3D"). Bubbles, the photo with its ring and the soft shapes
// on the paper are drawn once on canvases at load, at two to three canvas pixels per screen point
// (TEXTURE.pxPerUnit), and used as textures. No real-time blur, no refraction. Text uses the system font.

import * as THREE from 'three';
import type { MapCategory } from '../stage/map-contract';
import { BUBBLE, CENTRE, GLASS, TEXTURE, TINT } from './config';

export type Rgb = readonly [number, number, number];
type Rgba = readonly [number, number, number, number];
export type Shape = (g: CanvasRenderingContext2D) => void;

export const FONT_STACK = 'system-ui, -apple-system, "Segoe UI", sans-serif';
const TAU = Math.PI * 2;
export const WHITE: Rgb = [255, 255, 255];

/** Map units to canvas pixels. */
export const px = (units: number): number => units * TEXTURE.pxPerUnit;

/** A shape drawn on a canvas and shown by a sprite. Sizes in map units, at scale 1. */
export interface GlassArt {
  readonly canvas: HTMLCanvasElement;
  readonly texture: THREE.CanvasTexture;
  /** The whole canvas, soft shadow included: the sprite's size at scale 1. */
  readonly quadWidth: number;
  readonly quadHeight: number;
  /** The sprite's anchor (Sprite.center), as a fraction of the canvas from its bottom-left corner. */
  readonly anchorX: number;
  readonly anchorY: number;
  /** The glass itself, measured from the anchor: to its left and right edges, and below and above it. */
  readonly left: number;
  readonly right: number;
  readonly below: number;
  readonly above: number;
  /** Draws it again, with the image once it has loaded (null: the placeholder). */
  paint(image: CanvasImageSource | null): void;
}

export interface BubbleArt extends GlassArt {
  /** Half the pill's width and height. */
  readonly halfWidth: number;
  readonly halfHeight: number;
}

export interface PhotoArt extends GlassArt {
  /** Outer radius of the glass ring. */
  readonly radius: number;
  /** The name label under the ring: its top and bottom (distance below the anchor) and half its width. */
  readonly labelTop: number;
  readonly labelBottom: number;
  readonly labelHalfWidth: number;
}

// --- bubbles ---

/** A glass pill with a round thumbnail (or the category's icon) and a label of up to two lines. */
export function makeBubbleArt(label: string, category: MapCategory): BubbleArt {
  const [canvas, g] = makeCanvas(8, 8);
  const tint = TINT[category];
  const text = fitText(g, label, 600, px(BUBBLE.font), px(BUBBLE.minFont), px(BUBBLE.maxTextWidth), 2);

  const pad = px(TEXTURE.pad);
  const h = px(BUBBLE.height);
  const thumbRadius = h / 2 - px(BUBBLE.thumbInset);
  const textX = px(BUBBLE.thumbInset) + thumbRadius * 2 + px(BUBBLE.textGap);
  const w = Math.max(h * 2, textX + text.width + px(BUBBLE.padEnd));
  canvas.width = Math.ceil(w + pad * 2);
  canvas.height = Math.ceil(h + pad * 2);
  const box = { x: (canvas.width - w) / 2, y: (canvas.height - h) / 2, w, h };
  const pill: Shape = (c) => capsulePath(c, box.x, box.y, box.w, box.h);

  const texture = textureOf(canvas);
  const paint = (thumb: CanvasImageSource | null): void => {
    g.clearRect(0, 0, canvas.width, canvas.height);
    drawShadow(g, pill);
    drawGlass(g, pill, box, tint);
    drawGlint(g, box.x + h / 2, box.y + h / 2, h / 2);
    drawThumb(g, box.x + px(BUBBLE.thumbInset) + thumbRadius, box.y + h / 2, thumbRadius, tint, category, thumb);
    drawText(g, text, box.x + textX, box.y + h / 2, 'left');
    texture.needsUpdate = true;
  };
  paint(null);

  const halfWidth = w / 2 / TEXTURE.pxPerUnit;
  const halfHeight = h / 2 / TEXTURE.pxPerUnit;
  return {
    canvas,
    texture,
    quadWidth: canvas.width / TEXTURE.pxPerUnit,
    quadHeight: canvas.height / TEXTURE.pxPerUnit,
    anchorX: 0.5,
    anchorY: 0.5,
    left: halfWidth,
    right: halfWidth,
    below: halfHeight,
    above: halfHeight,
    halfWidth,
    halfHeight,
    paint,
  };
}

// --- the photo ---

/**
 * The round photo (or a neutral silhouette) in a thin glass ring, with the name label under it.
 * pairLabel: another label the same photo is shown with at times (made with its own call); the
 * canvas then fits both, so the two arts line up exactly and can be swapped.
 */
export function makePhotoArt(label: string, pairLabel?: string): PhotoArt {
  const [canvas, g] = makeCanvas(8, 8);
  const pad = px(TEXTURE.pad);
  const inner = px(CENTRE.photo / 2);
  const outer = inner + px(CENTRE.ring);
  const gap = px(CENTRE.labelGap);
  const labelPad = px(CENTRE.labelPad);
  const fit = (text: string): FittedText =>
    fitText(g, text, 700, px(CENTRE.labelFont), px(CENTRE.labelFont * 0.8), px(CENTRE.labelMaxWidth), 1);
  const text = fit(label);
  const labelH = px(CENTRE.labelHeight);
  const pillWidth = (fitted: FittedText): number => Math.max(labelH * 1.6, fitted.width + labelPad * 2);
  const labelW = pillWidth(text);
  const glassW = Math.max(outer * 2, labelW, pairLabel === undefined ? 0 : pillWidth(fit(pairLabel)));
  canvas.width = Math.ceil(glassW + pad * 2);
  canvas.height = Math.ceil(outer * 2 + gap + labelH + pad * 2);
  const cx = canvas.width / 2;
  const cy = pad + outer;
  const labelBox = { x: cx - labelW / 2, y: cy + outer + gap, w: labelW, h: labelH };
  const disc: Shape = (c) => circlePath(c, cx, cy, outer);
  const labelPill: Shape = (c) => capsulePath(c, labelBox.x, labelBox.y, labelBox.w, labelBox.h);

  const texture = textureOf(canvas);
  const paint = (photo: CanvasImageSource | null): void => {
    g.clearRect(0, 0, canvas.width, canvas.height);
    drawShadow(g, disc);
    drawShadow(g, labelPill);
    g.save();
    circlePath(g, cx, cy, inner + 1);
    g.clip();
    if (photo) drawCover(g, photo, cx - inner, cy - inner, inner * 2, inner * 2);
    else drawAvatar(g, cx, cy, inner);
    g.restore();
    drawRing(g, cx, cy, inner, outer);
    drawGlass(g, labelPill, labelBox, null);
    drawGlint(g, labelBox.x + labelH / 2, labelBox.y + labelH / 2, labelH / 2);
    drawText(g, text, cx, labelBox.y + labelH / 2, 'center');
    texture.needsUpdate = true;
  };
  paint(null);

  const u = TEXTURE.pxPerUnit;
  return {
    canvas,
    texture,
    quadWidth: canvas.width / u,
    quadHeight: canvas.height / u,
    anchorX: 0.5,
    anchorY: 1 - cy / canvas.height,
    left: glassW / 2 / u,
    right: glassW / 2 / u,
    below: (outer + gap + labelH) / u,
    above: outer / u,
    radius: outer / u,
    labelTop: (outer + gap) / u,
    labelBottom: (outer + gap + labelH) / u,
    labelHalfWidth: labelW / 2 / u,
    paint,
  };
}

// --- soft shapes for the paper ---

/** A soft round blob, white with alpha: tinted by vertex colours for shadows and the glow. */
export function makeBlobTexture(): THREE.CanvasTexture {
  const size = 64;
  const [canvas, g] = makeCanvas(size, size);
  const gradient = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  // Close to a Gaussian, so the edge never shows (flat things show tracking wobble most).
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(0.25, 'rgba(255,255,255,0.8)');
  gradient.addColorStop(0.5, 'rgba(255,255,255,0.42)');
  gradient.addColorStop(0.75, 'rgba(255,255,255,0.12)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gradient;
  g.fillRect(0, 0, size, size);
  return textureOf(canvas);
}

/** A thin soft ring, for the ripple that runs across the paper during the grow-in. */
export function makeRingTexture(): THREE.CanvasTexture {
  const size = 256;
  const [canvas, g] = makeCanvas(size, size);
  const gradient = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gradient.addColorStop(0, 'rgba(255,255,255,0)');
  gradient.addColorStop(0.62, 'rgba(255,255,255,0.05)');
  gradient.addColorStop(0.86, 'rgba(255,255,255,0.35)');
  gradient.addColorStop(0.93, 'rgba(255,255,255,1)');
  gradient.addColorStop(0.97, 'rgba(255,255,255,0.35)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gradient;
  g.fillRect(0, 0, size, size);
  return textureOf(canvas);
}

// --- images ---

/** Loads and decodes an image. Resolves null if it fails, so the placeholder stays. */
export function loadImage(url: string): Promise<HTMLImageElement | null> {
  const image = new Image();
  image.crossOrigin = 'anonymous'; // a cross-origin image without CORS would taint the canvas
  image.decoding = 'async';
  image.src = url;
  return image.decode().then(
    () => image,
    () => null,
  );
}

/** Frees a texture and its canvas at once (iOS counts canvas memory until garbage collection). */
export function freeArt(art: GlassArt): void {
  art.texture.dispose();
  art.canvas.width = 0;
  art.canvas.height = 0;
}

// --- drawing helpers ---

export function makeCanvas(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('2D canvas is not available');
  return [canvas, context];
}

export function textureOf(canvas: HTMLCanvasElement): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export const rgba = (c: Rgb, a: number): string => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

export const mix = (a: Rgb, b: Rgb | null, amount: number): Rgb =>
  b ? [a[0] + (b[0] - a[0]) * amount, a[1] + (b[1] - a[1]) * amount, a[2] + (b[2] - a[2]) * amount] : a;

const fillColour = (base: Rgba, tint: Rgb | null): string =>
  rgba(mix([base[0], base[1], base[2]], tint, GLASS.tint), base[3]);

export function capsulePath(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  const r = h / 2;
  g.beginPath();
  g.moveTo(x + r, y);
  g.lineTo(x + w - r, y);
  g.arc(x + w - r, y + r, r, -Math.PI / 2, Math.PI / 2);
  g.lineTo(x + r, y + h);
  g.arc(x + r, y + r, r, Math.PI / 2, Math.PI * 1.5);
  g.closePath();
}

export function circlePath(g: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
  g.beginPath();
  g.arc(cx, cy, r, 0, TAU);
}

/** The soft shadow under a glass shape. It is cast by a copy drawn off the canvas, so only the shadow lands here. */
export function drawShadow(g: CanvasRenderingContext2D, shape: Shape): void {
  const away = g.canvas.width * 2 + 100;
  g.save();
  g.shadowColor = `rgba(0,0,0,${GLASS.shadowAlpha})`;
  g.shadowBlur = px(GLASS.shadowBlur);
  g.shadowOffsetX = away;
  g.shadowOffsetY = px(GLASS.shadowDrop);
  g.translate(-away, 0);
  shape(g);
  g.fillStyle = '#000';
  g.fill();
  g.restore();
}

/** The glass: dark see-through fill with a faint tint, a sheen across the top-left and a bright edge. */
export function drawGlass(
  g: CanvasRenderingContext2D,
  shape: Shape,
  box: { x: number; y: number; w: number; h: number },
  tint: Rgb | null,
): void {
  g.save();
  shape(g);
  g.clip();
  const fill = g.createLinearGradient(0, box.y, 0, box.y + box.h);
  fill.addColorStop(0, fillColour(GLASS.fillTop, tint));
  fill.addColorStop(1, fillColour(GLASS.fillBottom, tint));
  g.fillStyle = fill;
  g.fillRect(box.x, box.y, box.w, box.h);
  // The sheen, like the card's highlight: light from the top-left, gone by about 40 % across.
  const reach = (box.w + box.h) * 0.21;
  const sheen = g.createLinearGradient(box.x, box.y, box.x + reach, box.y + reach);
  sheen.addColorStop(0, `rgba(255,255,255,${GLASS.sheen})`);
  sheen.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = sheen;
  g.fillRect(box.x, box.y, box.w, box.h);
  if (tint) {
    // Light coming through the tinted glass, along its bottom edge.
    const glow = g.createLinearGradient(0, box.y + box.h, 0, box.y + box.h * 0.45);
    glow.addColorStop(0, rgba(tint, GLASS.tintGlow));
    glow.addColorStop(1, rgba(tint, 0));
    g.fillStyle = glow;
    g.fillRect(box.x, box.y, box.w, box.h);
  }
  // The bright edge, inside the shape: strongest along the top, faint at the sides, softer along the bottom.
  const edgeColour = mix(WHITE, tint, 0.25);
  const edge = g.createLinearGradient(0, box.y, 0, box.y + box.h);
  edge.addColorStop(0, rgba(edgeColour, GLASS.edgeTop));
  edge.addColorStop(0.45, rgba(edgeColour, GLASS.edgeSide));
  edge.addColorStop(1, rgba(edgeColour, GLASS.edgeBottom));
  g.strokeStyle = edge;
  g.lineWidth = px(GLASS.edgeWidth) * 2; // half of it is clipped away
  shape(g);
  g.stroke();
  g.restore();
}

/** A short bright highlight on the top-left of a rounded end: where light catches the glass. */
export function drawGlint(g: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
  const width = px(GLASS.edgeWidth) * 1.4;
  g.save();
  g.beginPath();
  g.arc(cx, cy, r - width * 0.6, Math.PI * 1.1, Math.PI * 1.42);
  g.strokeStyle = 'rgba(255,255,255,0.9)';
  g.lineWidth = width;
  g.lineCap = 'round';
  g.stroke();
  g.restore();
}

/** The thin glass ring around the photo. */
function drawRing(g: CanvasRenderingContext2D, cx: number, cy: number, inner: number, outer: number): void {
  g.save();
  g.beginPath();
  g.arc(cx, cy, outer, 0, TAU);
  g.arc(cx, cy, inner, 0, TAU, true); // opposite direction: a hole
  g.clip();
  g.fillStyle = 'rgba(16,18,24,0.4)';
  g.fillRect(cx - outer, cy - outer, outer * 2, outer * 2);
  const light = g.createLinearGradient(cx - outer, cy - outer, cx + outer, cy + outer);
  light.addColorStop(0, 'rgba(255,255,255,0.55)');
  light.addColorStop(0.5, 'rgba(255,255,255,0.16)');
  light.addColorStop(1, 'rgba(255,255,255,0.3)');
  g.fillStyle = light;
  g.fillRect(cx - outer, cy - outer, outer * 2, outer * 2);
  g.restore();

  // Bright outer edge, strongest on top.
  const edgeWidth = px(GLASS.edgeWidth);
  g.save();
  circlePath(g, cx, cy, outer);
  g.clip();
  const edge = g.createLinearGradient(0, cy - outer, 0, cy + outer);
  edge.addColorStop(0, 'rgba(255,255,255,0.95)');
  edge.addColorStop(0.5, 'rgba(255,255,255,0.3)');
  edge.addColorStop(1, 'rgba(255,255,255,0.5)');
  g.strokeStyle = edge;
  g.lineWidth = edgeWidth * 2;
  circlePath(g, cx, cy, outer);
  g.stroke();
  g.restore();

  // A fine dark line where the ring meets the photo, so the two stay apart.
  circlePath(g, cx, cy, inner);
  g.strokeStyle = 'rgba(0,0,0,0.35)';
  g.lineWidth = edgeWidth * 0.8;
  g.stroke();

  // Glints: a strong one top-left, a soft one bottom-right.
  const mid = (inner + outer) / 2;
  g.save();
  g.lineCap = 'round';
  g.lineWidth = (outer - inner) * 0.42;
  g.beginPath();
  g.arc(cx, cy, mid, Math.PI * 1.08, Math.PI * 1.4);
  g.strokeStyle = 'rgba(255,255,255,0.85)';
  g.stroke();
  g.beginPath();
  g.arc(cx, cy, mid, Math.PI * 0.12, Math.PI * 0.36);
  g.strokeStyle = 'rgba(255,255,255,0.3)';
  g.stroke();
  g.restore();
}

/** The round thumbnail in a bubble: the image, or the category's icon on tinted glass, in a tinted ring. */
function drawThumb(
  g: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  tint: Rgb,
  category: MapCategory,
  image: CanvasImageSource | null,
): void {
  g.save();
  circlePath(g, cx, cy, r);
  g.clip();
  if (image) {
    drawCover(g, image, cx - r, cy - r, r * 2, r * 2);
  } else {
    g.fillStyle = 'rgba(8,10,14,0.3)';
    g.fillRect(cx - r, cy - r, r * 2, r * 2);
    const base = g.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
    base.addColorStop(0, rgba(tint, 0.38));
    base.addColorStop(1, rgba(tint, 0.1));
    g.fillStyle = base;
    g.fillRect(cx - r, cy - r, r * 2, r * 2);
    drawIcon(g, category, cx, cy, r * 0.5, rgba(mix(tint, WHITE, 0.45), 0.98));
  }
  g.restore();
  const ring = px(GLASS.thumbRing);
  circlePath(g, cx, cy, r - ring / 2);
  g.strokeStyle = rgba(mix(tint, WHITE, 0.2), 0.95);
  g.lineWidth = ring;
  g.stroke();
}

/** A neutral silhouette for a missing photo. */
function drawAvatar(g: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
  const base = g.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
  base.addColorStop(0, '#a3aec0');
  base.addColorStop(1, '#646f82');
  g.fillStyle = base;
  g.fillRect(cx - r, cy - r, r * 2, r * 2);
  g.fillStyle = 'rgba(255,255,255,0.88)';
  g.beginPath();
  g.arc(cx, cy - r * 0.2, r * 0.34, 0, TAU);
  g.fill();
  g.beginPath();
  g.ellipse(cx, cy + r * 0.86, r * 0.66, r * 0.56, 0, 0, TAU);
  g.fill();
}

/** Draws an image to fill a box, cropping the overflow (like CSS object-fit: cover). */
export function drawCover(g: CanvasRenderingContext2D, image: CanvasImageSource, x: number, y: number, w: number, h: number): void {
  const source = image as HTMLImageElement;
  const iw = source.naturalWidth || (source.width as number) || w;
  const ih = source.naturalHeight || (source.height as number) || h;
  const scale = Math.max(w / iw, h / ih);
  const sw = w / scale;
  const sh = h / scale;
  g.drawImage(image, (iw - sw) / 2, (ih - sh) / 2, sw, sh, x, y, w, h);
}

/** Simple line icons for the five categories, drawn in a box from -1 to 1 scaled by `size`. */
export function drawIcon(g: CanvasRenderingContext2D, category: MapCategory, cx: number, cy: number, size: number, colour: string): void {
  g.save();
  g.translate(cx, cy);
  g.scale(size, size);
  g.lineWidth = 0.17;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.strokeStyle = colour;
  g.fillStyle = colour;
  g.beginPath();
  if (category === 'work') {
    // Briefcase
    roundRectPath(g, -0.84, -0.36, 1.68, 1.12, 0.2);
    g.moveTo(-0.3, -0.36);
    g.lineTo(-0.3, -0.62);
    g.quadraticCurveTo(-0.3, -0.74, -0.18, -0.74);
    g.lineTo(0.18, -0.74);
    g.quadraticCurveTo(0.3, -0.74, 0.3, -0.62);
    g.lineTo(0.3, -0.36);
    g.moveTo(-0.84, 0.12);
    g.lineTo(0.84, 0.12);
    g.stroke();
  } else if (category === 'research') {
    // Flask
    g.moveTo(-0.26, -0.8);
    g.lineTo(-0.26, -0.24);
    g.lineTo(-0.74, 0.56);
    g.quadraticCurveTo(-0.86, 0.82, -0.58, 0.82);
    g.lineTo(0.58, 0.82);
    g.quadraticCurveTo(0.86, 0.82, 0.74, 0.56);
    g.lineTo(0.26, -0.24);
    g.lineTo(0.26, -0.8);
    g.moveTo(-0.42, -0.8);
    g.lineTo(0.42, -0.8);
    g.moveTo(-0.5, 0.26);
    g.lineTo(0.5, 0.26);
    g.stroke();
  } else if (category === 'founder') {
    // Rocket
    g.moveTo(0, -0.9);
    g.bezierCurveTo(0.44, -0.62, 0.44, -0.08, 0.34, 0.44);
    g.lineTo(-0.34, 0.44);
    g.bezierCurveTo(-0.44, -0.08, -0.44, -0.62, 0, -0.9);
    g.closePath();
    g.moveTo(-0.36, 0.04);
    g.lineTo(-0.68, 0.5);
    g.lineTo(-0.34, 0.44);
    g.moveTo(0.36, 0.04);
    g.lineTo(0.68, 0.5);
    g.lineTo(0.34, 0.44);
    g.moveTo(-0.14, 0.64);
    g.lineTo(0, 0.88);
    g.lineTo(0.14, 0.64);
    g.stroke();
    g.beginPath();
    g.arc(0, -0.24, 0.13, 0, TAU);
    g.fill();
  } else if (category === 'education') {
    // Graduation cap
    g.moveTo(-0.92, -0.2);
    g.lineTo(0, -0.6);
    g.lineTo(0.92, -0.2);
    g.lineTo(0, 0.2);
    g.closePath();
    g.moveTo(-0.52, 0);
    g.lineTo(-0.52, 0.42);
    g.quadraticCurveTo(0, 0.74, 0.52, 0.42);
    g.lineTo(0.52, 0);
    g.moveTo(0.92, -0.2);
    g.lineTo(0.92, 0.44);
    g.stroke();
  } else {
    // Sparkles
    sparklePath(g, -0.1, 0.1, 0.8);
    sparklePath(g, 0.56, -0.58, 0.28);
    g.fill();
  }
  g.restore();
}

export function roundRectPath(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

function sparklePath(g: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  const k = r * 0.16;
  g.moveTo(x, y - r);
  g.quadraticCurveTo(x + k, y - k, x + r, y);
  g.quadraticCurveTo(x + k, y + k, x, y + r);
  g.quadraticCurveTo(x - k, y + k, x - r, y);
  g.quadraticCurveTo(x - k, y - k, x, y - r);
  g.closePath();
}

// --- text ---

export interface FittedText {
  lines: string[];
  font: string;
  /** Widest line, in canvas pixels. */
  width: number;
  /** Distance between the baselines of two lines, and the height of a capital letter. */
  lineStep: number;
  capHeight: number;
}

const fontOf = (weight: number, size: number): string => `${weight} ${size.toFixed(1)}px ${FONT_STACK}`;

/**
 * Fits a label in `maxWidth`: on one line if it fits, else on two balanced lines, else a little
 * smaller, down to `minSize`, and at last cut with an ellipsis. Sizes in canvas pixels.
 */
export function fitText(
  g: CanvasRenderingContext2D,
  label: string,
  weight: number,
  size: number,
  minSize: number,
  maxWidth: number,
  maxLines: 1 | 2,
): FittedText {
  const text = label.trim().replace(/\s+/g, ' ') || ' ';
  const done = (lines: string[], s: number, width: number): FittedText => {
    g.font = fontOf(weight, s);
    const capHeight = g.measureText('H').actualBoundingBoxAscent || s * 0.7;
    return { lines, font: g.font, width, lineStep: s * BUBBLE.lineHeight, capHeight };
  };
  for (let s = size; s >= minSize - 0.01; s -= 1) {
    g.font = fontOf(weight, s);
    const single = g.measureText(text).width;
    if (single <= maxWidth) return done([text], s, single);
    if (maxLines === 2) {
      const split = bestSplit(g, text);
      if (split && split.width <= maxWidth) return done(split.lines, s, split.width);
    }
  }
  g.font = fontOf(weight, minSize);
  const split = maxLines === 2 ? bestSplit(g, text) : null;
  const lines = (split ? split.lines : [text]).map((line) => ellipsize(g, line, maxWidth));
  return done(lines, minSize, Math.max(...lines.map((line) => g.measureText(line).width)));
}

/** The break between words that gives the most even two lines. */
function bestSplit(g: CanvasRenderingContext2D, text: string): { lines: string[]; width: number } | null {
  const words = text.split(' ');
  let best: { lines: string[]; width: number } | null = null;
  for (let i = 1; i < words.length; i += 1) {
    const lines = [words.slice(0, i).join(' '), words.slice(i).join(' ')];
    const width = Math.max(g.measureText(lines[0]).width, g.measureText(lines[1]).width);
    if (!best || width < best.width) best = { lines, width };
  }
  return best;
}

function ellipsize(g: CanvasRenderingContext2D, line: string, maxWidth: number): string {
  if (g.measureText(line).width <= maxWidth) return line;
  let cut = line;
  while (cut.length > 1 && g.measureText(`${cut}…`).width > maxWidth) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
}

/** Draws fitted text, its lines centred as a block on y (optically, on the capital height). */
export function drawText(g: CanvasRenderingContext2D, text: FittedText, x: number, y: number, align: CanvasTextAlign): void {
  g.save();
  g.font = text.font;
  g.textAlign = align;
  g.textBaseline = 'alphabetic';
  g.fillStyle = GLASS.text;
  g.shadowColor = GLASS.textShadow;
  g.shadowBlur = px(0.004);
  g.shadowOffsetY = px(0.001);
  const first = y + text.capHeight / 2 - ((text.lines.length - 1) * text.lineStep) / 2;
  text.lines.forEach((line, i) => g.fillText(line, x, first + i * text.lineStep));
  g.restore();
}
