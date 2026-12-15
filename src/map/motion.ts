// Tiny motion helpers: easing curves and a damped spring. No animation library (brief: Performance).
// Everything is driven by elapsed time, so a slow or paused frame never changes where things end up.

export const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** 0 below edge0, 1 above edge1, a smooth S-curve between. */
export const smoothstep = (edge0: number, edge1: number, x: number): number => {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
};

/** Progress from 0 to 1 of a step that starts at `start` and lasts `length`. */
export const progress = (time: number, start: number, length: number): number => clamp01((time - start) / length);

export const easeOutCubic = (t: number): number => 1 - (1 - t) ** 3;

export const easeInOutSine = (t: number): number => 0.5 - 0.5 * Math.cos(Math.PI * t);

/** Overshoots a little, then settles: the soft spring feel for one-off moves. 1.25 overshoots by about 6 %. */
export const easeOutBack = (t: number, strength: number): number => {
  const u = t - 1;
  return 1 + (strength + 1) * u * u * u + strength * u * u;
};

/** How far easeOutBack(t, strength) goes past 1 at its peak. */
export const backOvershoot = (strength: number): number => (4 * strength ** 3) / (27 * (strength + 1) ** 2);

/**
 * A damped spring moving towards a target. The step is solved exactly, so it is stable for any frame
 * time and needs no sub-steps; a new target part-way through carries on smoothly from the current
 * value and speed (browsing from card to card, a quick hover).
 */
export class Spring {
  value: number;
  velocity = 0;

  constructor(value: number) {
    this.value = value;
  }

  /** omega: natural frequency (rad/s), higher is quicker. damping: 1 never overshoots, lower is bouncier. */
  step(target: number, dt: number, omega: number, damping: number): number {
    const x0 = this.value - target;
    const v0 = this.velocity;
    if (dt <= 0) return this.value;
    if (Math.abs(x0) < 1e-5 && Math.abs(v0) < 1e-4) {
      this.value = target;
      this.velocity = 0;
      return target;
    }
    let x: number;
    let v: number;
    if (damping < 1) {
      const wd = omega * Math.sqrt(1 - damping * damping);
      const decay = Math.exp(-damping * omega * dt);
      const cos = Math.cos(wd * dt);
      const sin = Math.sin(wd * dt);
      const b = (v0 + damping * omega * x0) / wd;
      x = decay * (x0 * cos + b * sin);
      v = decay * ((b * wd - damping * omega * x0) * cos - (x0 * wd + damping * omega * b) * sin);
    } else {
      const decay = Math.exp(-omega * dt);
      const b = v0 + omega * x0;
      x = decay * (x0 + b * dt);
      v = decay * (b - omega * (x0 + b * dt));
    }
    this.value = target + x;
    this.velocity = v;
    return this.value;
  }

  /** Jumps to a value and stops. */
  set(value: number): void {
    this.value = value;
    this.velocity = 0;
  }
}
