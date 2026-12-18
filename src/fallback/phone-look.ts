// The no-camera view follows the phone (James, 18 Dec 2026: "make it so that I am able to project it
// out still and then I can move my phone to view it"). Without the camera the phone knows only how it is
// turned, not where it is, so the view treats the phone as always aimed at the copy: turning or tilting it
// moves the viewpoint round the copy by the same angle, as if the reader walked round it holding the phone
// on it. Turning the phone left shows the copy's right side, tilting it to look further down shows it from
// above. Rolling the phone changes nothing.
//
// Reads the deviceorientation event, which iPhones send only after the reader allows motion access
// (askMotion in the tap that opens the view). Computers send none, so the view then stays as it is.

import { MathUtils } from 'three';

/** How fast the view catches up with the phone, per second: smooths out a trembling hand. */
const FOLLOW_RATE = 9;
/** Within this of straight down or up (the up part of the aim), the phone's heading is too unsure to use. */
const FLAT = 0.97;

export class PhoneLook {
  /** The view's turn round the vertical since the start, in radians, smoothed (positive: phone turned left). */
  yaw = 0;
  /** The change in the view's angle from straight above, in radians, smoothed (negative: phone looks further down). */
  pitch = 0;
  private targetYaw = 0;
  private targetPitch = 0;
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
    this.targetPitch = MathUtils.clamp(this.targetPitch, Math.min(minPitch, 0), Math.max(maxPitch, 0));
    const k = 1 - Math.exp(-FOLLOW_RATE * dt);
    this.yaw += (this.targetYaw - this.yaw) * k;
    this.pitch += (this.targetPitch - this.pitch) * k;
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

    if (this.lastPolar !== null) this.targetPitch += polar - this.lastPolar;
    if (Math.abs(up) < FLAT) {
      if (this.lastHeading !== null) {
        let turn = heading - this.lastHeading;
        if (turn > Math.PI) turn -= 2 * Math.PI;
        else if (turn < -Math.PI) turn += 2 * Math.PI;
        this.targetYaw += turn;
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
