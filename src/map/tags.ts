// Item art for the concepts (?map=...): a marker (a neuron, a cell body, a star, a planet, a bud)
// with a small glass label under it, or a hologram card; and the art for the CV's parts, a glowing
// orb with a larger label. Drawn once at load, like the crown's pills.

import type * as THREE from 'three';
import type { MapCategory } from '../stage/map-contract';
import { TEXTURE, TINT } from './config';
import {
  WHITE,
  capsulePath,
  circlePath,
  drawCover,
  drawGlass,
  drawGlint,
  drawIcon,
  drawShadow,
  drawText,
  fitText,
  makeCanvas,
  mix,
  px,
  rgba,
  roundRectPath,
  textureOf,
  type BubbleArt,
  type Rgb,
  type Shape,
} from './glass';

export type Marker = 'neuron' | 'soma' | 'star' | 'planet' | 'bud';

/** Sizes in map units. */
// Label text as in the crown's bubbles (font 0.03, down to 0.025), so it reads as well.
const LABEL = { height: 0.054, pad: 0.022, gap: 0.008, font: 0.03, minFont: 0.025, maxWidth: 0.2 };
const CARD = { height: 0.07, pad: 0.016, icon: 0.02, gap: 0.01, font: 0.029, minFont: 0.025, maxWidth: 0.16 };
/** A part's art: the orb's diameter, and a label a size up from the items' (bold, one line). */
const PART = { marker: 0.085, height: 0.064, pad: 0.026, gap: 0.009, font: 0.037, minFont: 0.03, maxWidth: 0.27 };
const TAU = Math.PI * 2;

/**
 * A marker with the item's label in a small glass pill under it. The anchor (the item's position)
 * is the marker's centre, so lines and pulses meet the marker. tint: the category's, unless given.
 */
export function makeTagArt(label: string, category: MapCategory, marker: Marker, size: number, tint: Rgb = TINT[category]): BubbleArt {
  const [canvas, g] = makeCanvas(8, 8);
  const text = fitText(g, label, 600, px(LABEL.font), px(LABEL.minFont), px(LABEL.maxWidth), 2);
  const pad = px(TEXTURE.pad);
  const m = px(size);
  const lines = text.lines.length;
  const pillH = px(LABEL.height) + (lines - 1) * text.lineStep;
  const pillW = Math.max(pillH * 1.6, text.width + px(LABEL.pad) * 2);
  const w = Math.max(m, pillW);
  canvas.width = Math.ceil(w + pad * 2);
  canvas.height = Math.ceil(m + px(LABEL.gap) + pillH + pad * 2);
  const cx = canvas.width / 2;
  const cy = pad + m / 2;
  const box = { x: cx - pillW / 2, y: pad + m + px(LABEL.gap), w: pillW, h: pillH };
  const pill: Shape = (c) => (lines > 1 ? roundedBox(c, box, px(0.018)) : capsulePath(c, box.x, box.y, box.w, box.h));

  const texture = textureOf(canvas);
  const paint = (image: CanvasImageSource | null): void => {
    g.clearRect(0, 0, canvas.width, canvas.height);
    drawShadow(g, pill);
    drawGlass(g, pill, box, tint);
    drawEdge(g, pill, tint);
    drawText(g, text, cx, box.y + box.h / 2, 'center');
    drawMarker(g, marker, cx, cy, m / 2, tint, category, image);
    texture.needsUpdate = true;
  };
  paint(null);
  return artOf(canvas, texture, paint, cx, cy, w / 2, m / 2, m / 2 + px(LABEL.gap) + pillH);
}

/**
 * One of the CV's parts: a glowing orb in the part's colour, with the part's name in a glass pill
 * under it, a size up from the items' labels. The anchor is the orb's centre.
 */
export function makePartArt(label: string, tint: Rgb): BubbleArt {
  const [canvas, g] = makeCanvas(8, 8);
  const text = fitText(g, label, 700, px(PART.font), px(PART.minFont), px(PART.maxWidth), 1);
  const pad = px(TEXTURE.pad);
  const m = px(PART.marker);
  const pillH = px(PART.height);
  const pillW = Math.max(pillH * 1.8, text.width + px(PART.pad) * 2);
  const w = Math.max(m, pillW);
  canvas.width = Math.ceil(w + pad * 2);
  canvas.height = Math.ceil(m + px(PART.gap) + pillH + pad * 2);
  const cx = canvas.width / 2;
  const cy = pad + m / 2;
  const box = { x: cx - pillW / 2, y: pad + m + px(PART.gap), w: pillW, h: pillH };
  const pill: Shape = (c) => capsulePath(c, box.x, box.y, box.w, box.h);

  const texture = textureOf(canvas);
  const paint = (): void => {
    g.clearRect(0, 0, canvas.width, canvas.height);
    drawShadow(g, pill);
    drawGlass(g, pill, box, tint);
    drawEdge(g, pill, tint);
    drawGlint(g, box.x + pillH / 2, box.y + pillH / 2, pillH / 2);
    drawText(g, text, cx, box.y + box.h / 2, 'center');
    drawOrb(g, cx, cy, m / 2, tint);
    texture.needsUpdate = true;
  };
  paint();
  return artOf(canvas, texture, paint, cx, cy, w / 2, m / 2, m / 2 + px(PART.gap) + pillH);
}

/** A hologram card: a see-through cyan glass card with scanlines, the category's icon and the label. */
export function makeCardArt(label: string, category: MapCategory): BubbleArt {
  const [canvas, g] = makeCanvas(8, 8);
  const tint = TINT[category];
  const text = fitText(g, label, 600, px(CARD.font), px(CARD.minFont), px(CARD.maxWidth), 2);
  const pad = px(TEXTURE.pad);
  const h = px(CARD.height) + (text.lines.length - 1) * text.lineStep;
  const iconBox = px(CARD.icon) * 2;
  const w = px(CARD.pad) * 2 + iconBox + px(CARD.gap) + text.width;
  canvas.width = Math.ceil(w + pad * 2);
  canvas.height = Math.ceil(h + pad * 2);
  const box = { x: pad, y: pad, w, h };
  const card: Shape = (c) => roundedBox(c, box, px(0.012));
  const holo: Rgb = [120, 235, 255];

  const texture = textureOf(canvas);
  const paint = (image: CanvasImageSource | null): void => {
    g.clearRect(0, 0, canvas.width, canvas.height);
    drawShadow(g, card);
    g.save();
    card(g);
    g.clip();
    const fill = g.createLinearGradient(0, box.y, 0, box.y + box.h);
    fill.addColorStop(0, rgba(mix([10, 40, 60], tint, 0.12), 0.72));
    fill.addColorStop(1, rgba([6, 20, 34], 0.78));
    g.fillStyle = fill;
    g.fillRect(box.x, box.y, box.w, box.h);
    // Scanlines: faint bright rows every 3 px.
    g.fillStyle = rgba(holo, 0.07);
    for (let y = box.y; y < box.y + box.h; y += 3) g.fillRect(box.x, y, box.w, 1);
    // A bright band along the top, as if the projector light grazes it.
    const top = g.createLinearGradient(0, box.y, 0, box.y + box.h * 0.45);
    top.addColorStop(0, rgba(holo, 0.22));
    top.addColorStop(1, rgba(holo, 0));
    g.fillStyle = top;
    g.fillRect(box.x, box.y, box.w, box.h);
    g.restore();
    card(g);
    g.strokeStyle = rgba(holo, 0.85);
    g.lineWidth = px(0.0022);
    g.stroke();
    // Corner ticks, a little HUD-like.
    g.strokeStyle = rgba(mix(holo, WHITE, 0.4), 0.95);
    g.lineWidth = px(0.003);
    const t = px(0.014);
    for (const [x, y, dx, dy] of [
      [box.x, box.y, 1, 1],
      [box.x + box.w, box.y, -1, 1],
      [box.x, box.y + box.h, 1, -1],
      [box.x + box.w, box.y + box.h, -1, -1],
    ] as const) {
      g.beginPath();
      g.moveTo(x + dx * t, y);
      g.lineTo(x, y);
      g.lineTo(x, y + dy * t);
      g.stroke();
    }
    const ix = box.x + px(CARD.pad) + iconBox / 2;
    const iy = box.y + box.h / 2;
    if (image) {
      g.save();
      circlePath(g, ix, iy, iconBox / 2);
      g.clip();
      drawCover(g, image, ix - iconBox / 2, iy - iconBox / 2, iconBox, iconBox);
      g.restore();
    } else {
      drawIcon(g, category, ix, iy, iconBox * 0.42, rgba(mix(tint, holo, 0.35), 1));
    }
    drawText(g, text, ix + iconBox / 2 + px(CARD.gap), iy, 'left');
    texture.needsUpdate = true;
  };
  paint(null);
  return artOf(canvas, texture, paint, canvas.width / 2, canvas.height / 2, w / 2, h / 2, h / 2);
}

// --- helpers ---

function artOf(
  canvas: HTMLCanvasElement,
  texture: THREE.CanvasTexture,
  paint: (image: CanvasImageSource | null) => void,
  anchorPxX: number,
  anchorPxY: number,
  halfWidthPx: number,
  abovePx: number,
  belowPx: number,
): BubbleArt {
  const u = TEXTURE.pxPerUnit;
  const halfWidth = halfWidthPx / u;
  return {
    canvas,
    texture,
    quadWidth: canvas.width / u,
    quadHeight: canvas.height / u,
    anchorX: anchorPxX / canvas.width,
    anchorY: 1 - anchorPxY / canvas.height,
    left: halfWidth,
    right: halfWidth,
    below: belowPx / u,
    above: abovePx / u,
    halfWidth,
    halfHeight: (abovePx + belowPx) / 2 / u,
    paint,
  };
}

function roundedBox(g: CanvasRenderingContext2D, box: { x: number; y: number; w: number; h: number }, r: number): void {
  g.beginPath();
  roundRectPath(g, box.x, box.y, box.w, box.h, r);
}

/** The bright edge of a label pill: strongest along the top, in the category tint. */
function drawEdge(g: CanvasRenderingContext2D, shape: Shape, tint: Rgb): void {
  shape(g);
  const box = g.canvas.height;
  const edge = g.createLinearGradient(0, 0, 0, box);
  edge.addColorStop(0, rgba(mix(tint, WHITE, 0.6), 0.75));
  edge.addColorStop(1, rgba(mix(tint, WHITE, 0.3), 0.35));
  g.strokeStyle = edge;
  g.lineWidth = px(0.002);
  g.stroke();
}

/** A soft round glow. */
function glow(g: CanvasRenderingContext2D, cx: number, cy: number, r: number, colour: Rgb, alpha: number): void {
  const fill = g.createRadialGradient(cx, cy, 0, cx, cy, r);
  fill.addColorStop(0, rgba(colour, alpha));
  fill.addColorStop(0.35, rgba(colour, alpha * 0.45));
  fill.addColorStop(1, rgba(colour, 0));
  g.fillStyle = fill;
  g.fillRect(cx - r, cy - r, r * 2, r * 2);
}

function drawMarker(
  g: CanvasRenderingContext2D,
  marker: Marker,
  cx: number,
  cy: number,
  r: number,
  tint: Rgb,
  category: MapCategory,
  image: CanvasImageSource | null,
): void {
  const light = mix(tint, WHITE, 0.55);
  g.save();
  switch (marker) {
    case 'neuron': {
      glow(g, cx, cy, r, tint, 0.9);
      glow(g, cx, cy, r * 0.45, light, 1);
      circlePath(g, cx, cy, r * 0.16);
      g.fillStyle = '#ffffff';
      g.fill();
      break;
    }
    case 'soma': {
      glow(g, cx, cy, r, tint, 0.55);
      // Dendrites: short tapered strokes around the cell body.
      g.strokeStyle = rgba(light, 0.85);
      g.lineCap = 'round';
      for (let i = 0; i < 7; i += 1) {
        const a = (i / 7) * TAU + 0.4 * Math.sin(i * 2.3);
        const reach = r * (0.72 + 0.2 * Math.sin(i * 1.7));
        g.lineWidth = r * 0.1;
        g.beginPath();
        g.moveTo(cx + Math.cos(a) * r * 0.3, cy + Math.sin(a) * r * 0.3);
        g.quadraticCurveTo(
          cx + Math.cos(a + 0.25) * reach * 0.7,
          cy + Math.sin(a + 0.25) * reach * 0.7,
          cx + Math.cos(a + 0.1) * reach,
          cy + Math.sin(a + 0.1) * reach,
        );
        g.stroke();
      }
      const body = g.createRadialGradient(cx - r * 0.12, cy - r * 0.12, 0, cx, cy, r * 0.42);
      body.addColorStop(0, rgba(WHITE, 1));
      body.addColorStop(0.45, rgba(light, 1));
      body.addColorStop(1, rgba(tint, 0.9));
      circlePath(g, cx, cy, r * 0.4);
      g.fillStyle = body;
      g.fill();
      if (image) drawRoundImage(g, image, cx, cy, r * 0.36);
      break;
    }
    case 'star': {
      glow(g, cx, cy, r * 0.8, tint, 0.8);
      g.fillStyle = rgba(light, 0.95);
      for (const [dx, dy, len] of [
        [1, 0, 1],
        [0, 1, 1],
        [0.7, 0.7, 0.45],
        [0.7, -0.7, 0.45],
      ] as const) {
        const ex = dx * r * len;
        const ey = dy * r * len;
        const nx = -dy * r * 0.07;
        const ny = dx * r * 0.07;
        g.beginPath();
        g.moveTo(cx - ex, cy - ey);
        g.lineTo(cx + nx, cy + ny);
        g.lineTo(cx + ex, cy + ey);
        g.lineTo(cx - nx, cy - ny);
        g.closePath();
        g.fill();
      }
      glow(g, cx, cy, r * 0.3, WHITE, 1);
      if (image) drawRoundImage(g, image, cx, cy, r * 0.32);
      break;
    }
    case 'planet': {
      glow(g, cx, cy, r, tint, 0.4);
      const sphere = g.createRadialGradient(cx - r * 0.25, cy - r * 0.28, r * 0.05, cx, cy, r * 0.62);
      sphere.addColorStop(0, rgba(mix(tint, WHITE, 0.75), 1));
      sphere.addColorStop(0.55, rgba(tint, 1));
      sphere.addColorStop(1, rgba(mix(tint, [10, 12, 20], 0.7), 1));
      circlePath(g, cx, cy, r * 0.6);
      g.fillStyle = sphere;
      g.fill();
      if (image) drawRoundImage(g, image, cx, cy, r * 0.56);
      else drawIcon(g, category, cx, cy, r * 0.26, 'rgba(255,255,255,0.85)');
      circlePath(g, cx, cy, r * 0.6);
      g.strokeStyle = rgba(mix(tint, WHITE, 0.7), 0.6);
      g.lineWidth = r * 0.05;
      g.stroke();
      break;
    }
    case 'bud': {
      glow(g, cx, cy, r, tint, 0.6);
      for (let i = 0; i < 5; i += 1) {
        const a = (i / 5) * TAU - Math.PI / 2;
        g.save();
        g.translate(cx + Math.cos(a) * r * 0.3, cy + Math.sin(a) * r * 0.3);
        g.rotate(a + Math.PI / 2);
        const petal = g.createLinearGradient(0, r * 0.3, 0, -r * 0.3);
        petal.addColorStop(0, rgba(tint, 0.95));
        petal.addColorStop(1, rgba(mix(tint, WHITE, 0.65), 0.95));
        g.fillStyle = petal;
        g.beginPath();
        g.ellipse(0, 0, r * 0.2, r * 0.33, 0, 0, TAU);
        g.fill();
        g.restore();
      }
      circlePath(g, cx, cy, r * 0.2);
      g.fillStyle = rgba(mix(tint, WHITE, 0.85), 1);
      g.fill();
      if (image) drawRoundImage(g, image, cx, cy, r * 0.2);
      break;
    }
  }
  g.restore();
}

/** A glowing sphere of light: a soft halo, a lit body with a bright spot, a thin ring of light round it. */
function drawOrb(g: CanvasRenderingContext2D, cx: number, cy: number, r: number, tint: Rgb): void {
  g.save();
  glow(g, cx, cy, r, tint, 0.75);
  const body = g.createRadialGradient(cx - r * 0.16, cy - r * 0.18, r * 0.02, cx, cy, r * 0.5);
  body.addColorStop(0, rgba(WHITE, 1));
  body.addColorStop(0.35, rgba(mix(tint, WHITE, 0.55), 1));
  body.addColorStop(1, rgba(tint, 0.95));
  circlePath(g, cx, cy, r * 0.48);
  g.fillStyle = body;
  g.fill();
  circlePath(g, cx, cy, r * 0.48);
  g.strokeStyle = rgba(mix(tint, WHITE, 0.75), 0.9);
  g.lineWidth = r * 0.06;
  g.stroke();
  g.restore();
}

function drawRoundImage(g: CanvasRenderingContext2D, image: CanvasImageSource, cx: number, cy: number, r: number): void {
  g.save();
  circlePath(g, cx, cy, r);
  g.clip();
  drawCover(g, image, cx - r, cy - r, r * 2, r * 2);
  g.restore();
}
