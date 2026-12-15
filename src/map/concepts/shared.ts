// Small helpers the concepts share.

import * as THREE from 'three';
import type { MapCategory } from '../../stage/map-contract';
import { TINT } from '../config';
import type { Item } from '../core';

export const TAU = Math.PI * 2;
export type Rgb = [number, number, number];

/** The items grouped by category, groups in the order their first item appears in the CV. */
export function groupByCategory(items: readonly Item[]): Item[][] {
  const groups = new Map<MapCategory, Item[]>();
  for (const item of items) {
    const category = item.node?.category;
    if (!category) continue;
    const group = groups.get(category);
    if (group) group.push(item);
    else groups.set(category, [item]);
  }
  return [...groups.values()];
}

/** A category's tint in linear RGB (0 to 1), for vertex colours and shaders. */
export function tintOf(category: MapCategory | undefined, lighten = 0): Rgb {
  return linearOf(category ? TINT[category] : [200, 220, 255], lighten);
}

/** An sRGB colour (0 to 255) in linear RGB (0 to 1), lightened towards white by `lighten`. */
export function linearOf(t: readonly [number, number, number], lighten = 0): Rgb {
  const c = new THREE.Color().setRGB(
    (t[0] + (255 - t[0]) * lighten) / 255,
    (t[1] + (255 - t[1]) * lighten) / 255,
    (t[2] + (255 - t[2]) * lighten) / 255,
    THREE.SRGBColorSpace,
  );
  return [c.r, c.g, c.b];
}

/** A colour in linear RGB from an sRGB hex. */
export function linear(hex: number): Rgb {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
}

/** Point t of a quadratic Bézier curve a, c, b. */
export function quadratic(a: THREE.Vector3, c: THREE.Vector3, b: THREE.Vector3, t: number, out: THREE.Vector3): THREE.Vector3 {
  const u = 1 - t;
  return out.set(
    u * u * a.x + 2 * u * t * c.x + t * t * b.x,
    u * u * a.y + 2 * u * t * c.y + t * t * b.y,
    u * u * a.z + 2 * u * t * c.z + t * t * b.z,
  );
}

/** Point t of a cubic Bézier curve a, c1, c2, b. */
export function cubic(
  a: THREE.Vector3,
  c1: THREE.Vector3,
  c2: THREE.Vector3,
  b: THREE.Vector3,
  t: number,
  out: THREE.Vector3,
): THREE.Vector3 {
  const u = 1 - t;
  const w0 = u * u * u;
  const w1 = 3 * u * u * t;
  const w2 = 3 * u * t * t;
  const w3 = t * t * t;
  return out.set(
    w0 * a.x + w1 * c1.x + w2 * c2.x + w3 * b.x,
    w0 * a.y + w1 * c1.y + w2 * c2.y + w3 * b.y,
    w0 * a.z + w1 * c1.z + w2 * c2.z + w3 * b.z,
  );
}

/** Turns v about the vertical axis through the sheet's centre. */
export function turnY(v: THREE.Vector3, angle: number, out: THREE.Vector3): THREE.Vector3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return out.set(v.x * c + v.z * s, v.y, -v.x * s + v.z * c);
}

/** Keeps a point within `radius` of the vertical axis. */
export function clampRadius(v: THREE.Vector3, radius: number): THREE.Vector3 {
  const r = Math.hypot(v.x, v.z);
  if (r > radius) {
    v.x *= radius / r;
    v.z *= radius / r;
  }
  return v;
}

/** The idle spin shared by the concepts that turn: a slow turn that eases to a stop while a card is open. */
export class Spin {
  angle = 0;
  private speed = 1;
  private readonly seconds: number;

  constructor(seconds: number) {
    this.seconds = seconds;
  }

  step(dt: number, focusing: number, reduced: boolean): number {
    if (reduced) return this.angle;
    this.speed += ((1 - focusing) - this.speed) * Math.min(1, dt * 4);
    this.angle = (this.angle - (this.speed * dt * TAU) / this.seconds) % TAU;
    return this.angle;
  }
}
