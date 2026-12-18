// The no-camera view follows the phone (James, 18 Dec 2026: "make it so that I am able to project it
// out still and then I can move my phone to view it"). Without the camera the phone knows only how it is
// turned, not where it is, so the view treats the phone as always aimed at the copy: turning or tilting it
// moves the viewpoint round the copy by the same angle, as if the reader walked round it holding the phone
// on it. Turning the phone left shows the copy's right side, tilting it to look further down shows it from
// above. Rolling the phone changes nothing.
//
// Steadiness (James, the same day: "is it possible to make the jitters even less?"): a hand that means to
// hold still still sways by a degree or so, slowly, which smoothing alone cannot hide without making every
// real move sluggish. So the view ignores the phone while it stays within a small dead zone round where the
// view points (DEAD_ZONE), follows it once it leaves, and eases after it on a spring that starts and stops
// gently and filters out the fast tremor (SPRING).
//
// Reads the deviceorientation event, which iPhones send only after the reader allows motion access
// (askMotion in the tap that opens the view). Computers send none, so the view then stays as it is.

import { MathUtils } from 'three';

/** Movements within this of where the view points are ignored (radians, about 2 degrees): a hand holding still. */
const DEAD_ZONE = MathUtils.degToRad(2);
/** How briskly the view eases after the phone (per second): a spring with no overshoot. */
const SPRING = 18;
/** The heading counts fully while the aim's up part is under this... */
const FLAT_START = 0.85;
/** ...less and less above it, and not at all from here: near straight down or up the heading is too unsure. */
const FLAT = 0.97;

/** One step of a critically damped spring towards target: the new value and speed. */
function spring(value: number, speed: number, target: number, dt: number): [number, number] {
  const fade = Math.exp(-SPRING * dt);
  const offset = value - target;
  const push = (speed + SPRING * offset) * dt;
  return [target + (offset + push) * fade, (speed - SPRING * push) * fade];
}

export class PhoneLook {
  /** The view's turn round the vertical since the start, in radians, smoothed (positive: phone turned left). */
  yaw = 0;
  /** The change in the view's angle from straight above, in radians, smoothed (negative: phone looks further down). */
  pitch = 0;
  private yawSpeed = 0;
  private pitchSpeed = 0;
  /** Where the phone points, as turned since the start (radians). */
  private phoneYaw = 0;
  private phonePitch = 0;
  /** Where the view heads: follows the phone only once it leaves the dead zone. */
  private aimYaw = 0;
  private aimPitch = 0;
  private lastHeading: number | null = null;
  private lastPolar: number | null = null;
  private active = false;
  private readonly onActive: () => void;

  /** onActive: called once, when the first reading arrives. */
  constructor(onActive: () => void) {
    this.onActive = onActive;
    window.addEventListener('deviceorientation', this.handleOrientation);
  }

  /** True once the phone has sent a reading. */
  get following(): boolean {
    return this.active;
  }

  /**
   * Moves the smoothed values towards the phone. minPitch and maxPitch: how far pitch may go now; turning
   * past a limit moves the reference instead, so the view answers at once when the phone comes back.
   */
  step(dt: number, minPitch: number, maxPitch: number): void {
    const low = Math.min(minPitch, 0);
    const high = Math.max(maxPitch, 0);
    this.phonePitch = MathUtils.clamp(this.phonePitch, low, high);

    // The dead zone: the aim moves only by as much as the phone has gone past its edge.
    const yawOff = this.phoneYaw - this.aimYaw;
    const pitchOff = this.phonePitch - this.aimPitch;
    const off = Math.hypot(yawOff, pitchOff);
    if (off > DEAD_ZONE) {
      const share = (off - DEAD_ZONE) / off;
      this.aimYaw += yawOff * share;
      this.aimPitch += pitchOff * share;
    }
    this.aimPitch = MathUtils.clamp(this.aimPitch, low, high);

    if (dt <= 0) return;
    [this.yaw, this.yawSpeed] = spring(this.yaw, this.yawSpeed, this.aimYaw, dt);
    [this.pitch, this.pitchSpeed] = spring(this.pitch, this.pitchSpeed, this.aimPitch, dt);
  }

  dispose(): void {
    window.removeEventListener('deviceorientation', this.handleOrientation);
  }

  private readonly handleOrientation = (event: DeviceOrientationEvent): void => {
    if (event.alpha === null || event.beta === null || event.gamma === null) return;
    const a = MathUtils.degToRad(event.alpha);
    const b = MathUtils.degToRad(event.beta);
    const g = MathUtils.degToRad(event.gamma);
    // Where the back of the phone points, in east, north and up (the event's angles turn the phone's
    // frame by alpha round up, then beta round its x, then gamma round its y; the back is its -z).
    const east = -Math.sin(g) * Math.cos(a) - Math.cos(g) * Math.sin(b) * Math.sin(a);
    const north = -Math.sin(g) * Math.sin(a) + Math.cos(g) * Math.sin(b) * Math.cos(a);
    const up = -Math.cos(g) * Math.cos(b);
    // The viewpoint sits opposite the aim: its heading round the vertical and its angle from straight above.
    const heading = Math.atan2(-east, north);
    const polar = Math.acos(MathUtils.clamp(-up, -1, 1));

    if (this.lastPolar !== null) this.phonePitch += polar - this.lastPolar;
    if (Math.abs(up) < FLAT) {
      if (this.lastHeading !== null) {
        let turn = heading - this.lastHeading;
        if (turn > Math.PI) turn -= 2 * Math.PI;
        else if (turn < -Math.PI) turn += 2 * Math.PI;
        // Near flat a tiny tilt swings the heading a lot, so it counts for less there.
        this.phoneYaw += turn * (1 - MathUtils.smoothstep(Math.abs(up), FLAT_START, FLAT));
      }
      this.lastHeading = heading;
    } else {
      this.lastHeading = null; // pick the heading up again once the phone is no longer flat
    }
    this.lastPolar = polar;

    if (!this.active) {
      this.active = true;
      this.onActive();
    }
  };
}
