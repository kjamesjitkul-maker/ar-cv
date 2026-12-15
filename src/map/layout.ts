// Fixed bubble positions (Decided: on an invisible flattened sphere around the photo, calculated
// once, no physics, the same every time). See LAYOUT in config.ts for the shape.

import { Vector3 } from 'three';
import { GROW, HOVER, LAYOUT, SPACE } from './config';
import { backOvershoot } from './motion';

/** The largest a bubble gets at rest, growing in or hovered; its home leaves room for that. */
const RESTING_SCALE_MAX = Math.max(1 + (1 - GROW.bubbleFromScale) * backOvershoot(GROW.overshoot), HOVER.scale);

/**
 * Home of bubble `index` of `count`, in map space. Bubbles go round the sphere in CV order from the
 * front (+Z) towards the reader's right (+X), alternating between a lower and an upper latitude.
 * With an odd count the last bubble, which would otherwise sit at the same height as the first,
 * goes on the equator. `reach` is the bubble's half-diagonal: a wide pill moves in a little, so
 * that its edge stays inside the allowed space whichever way it is turned.
 */
export function homePosition(index: number, count: number, reach: number, target: Vector3): Vector3 {
  const angle = (index / count) * Math.PI * 2;
  const onEquator = count % 2 === 1 && index === count - 1;
  const height = onEquator ? 0 : index % 2 === 0 ? -LAYOUT.tierOffset : LAYOUT.tierOffset;
  const ring = LAYOUT.radius * Math.sqrt(1 - (height / LAYOUT.halfHeight) ** 2);
  const room = SPACE.radius - SPACE.margin - reach * RESTING_SCALE_MAX;
  const radius = Math.min(ring, room);
  return target.set(Math.sin(angle) * radius, LAYOUT.centreY + height, Math.cos(angle) * radius);
}
