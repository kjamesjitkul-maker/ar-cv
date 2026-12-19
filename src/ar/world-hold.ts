// Where the CV is in the room, as shown. With room tracking on (session-xr.ts) the poses here are in the
// room's own space, which does not move when the phone does: the engine moves the camera instead, from
// the camera picture and the motion sensors together. A laptop screen or a printed page stays put, so its
// place in the room is one fixed pose, and every sighting of it is that pose plus a little noise.
//
// So, once the CV is found, the sightings are averaged while the copy comes out (settle), and then the
// place is fixed (still): sightings keep coming, but the copy moves only if their average stays clearly
// somewhere else for a while, as when someone moves the laptop or the room tracking corrects itself, and
// then it glides there (glide) and is fixed again. A trembling hand moves the camera, not the CV, so it
// never moves the copy; walking closer makes it bigger, as with a real object.
//
// Without room tracking (follow) the poses are relative to the camera, and the copy simply eases after
// the average every frame, like the old MindAR view's plain smoothing.

import * as THREE from 'three';

export interface AnchorSettings {
  /** After the CV is first found, its place is averaged over this long (s), while the copy comes out... */
  settleTime: number;
  /** ...the sightings averaged with this time constant (s)... */
  settleWindow: number;
  /** ...and the shown place catching up at this rate, per second. */
  settleRate: number;
  /** Once fixed: new sightings are averaged with this time constant (s)... */
  window: number;
  /** ...and if the average stays farther than this from the fixed place (a share of the CV's width)... */
  move: number;
  /** ...or turned by more than this (degrees)... */
  turn: number;
  /** ...for this long (s), the copy glides to it... */
  moveAfter: number;
  /** ...at this rate, per second, easing in over rampTime (s). */
  glideRate: number;
  rampTime: number;
  /** Without room tracking: how quickly the shown pose follows the average, per second. */
  followRate: number;
}

export type HoldState = 'none' | 'settle' | 'still' | 'glide' | 'follow';

const scratch = new THREE.Quaternion();

/** The angle between two turns, in degrees. */
function angleBetween(a: THREE.Quaternion, b: THREE.Quaternion): number {
  return THREE.MathUtils.radToDeg(a.angleTo(b));
}

export class WorldHold {
  /** The shown pose: the CV's centre, its turn, and its width in scene units. */
  readonly position = new THREE.Vector3();
  readonly quaternion = new THREE.Quaternion();
  width = 1;
  state: HoldState = 'none';

  private readonly settings: AnchorSettings;
  private readonly follow: boolean;
  private readonly average = new THREE.Vector3();
  private readonly averageTurn = new THREE.Quaternion();
  private averageWidth = 1;
  private lastSighting = 0;
  private settleLeft = 0;
  private over = 0;
  private calm = 0;
  private ramp = 0;

  /** follow: no room tracking, so poses are relative to the camera and are followed, never fixed. */
  constructor(settings: AnchorSettings, follow: boolean) {
    this.settings = settings;
    this.follow = follow;
  }

  /** Has the CV been seen at least once? */
  get ready(): boolean {
    return this.state !== 'none';
  }

  /** A sighting of the CV at time (s). */
  sighting(position: THREE.Vector3, quaternion: THREE.Quaternion, width: number, time: number): void {
    if (this.state === 'none') {
      this.average.copy(position);
      this.averageTurn.copy(quaternion);
      this.averageWidth = width;
      this.position.copy(position);
      this.quaternion.copy(quaternion);
      this.width = width;
      this.state = this.follow ? 'follow' : 'settle';
      this.settleLeft = this.settings.settleTime;
      this.lastSighting = time;
      return;
    }
    const gap = Math.min(0.5, Math.max(0, time - this.lastSighting));
    this.lastSighting = time;
    const window = this.state === 'settle' ? this.settings.settleWindow : this.settings.window;
    const k = 1 - Math.exp(-gap / window);
    this.average.lerp(position, k);
    // Keep both turns in the same half of the quaternion sphere, so the blend takes the short way round.
    scratch.copy(quaternion);
    if (scratch.dot(this.averageTurn) < 0) scratch.set(-scratch.x, -scratch.y, -scratch.z, -scratch.w);
    this.averageTurn.slerp(scratch, k);
    this.averageWidth += (width - this.averageWidth) * k;
  }

  /** Without room tracking, the CV was found again after being lost: jump straight to it. */
  restart(): void {
    if (this.follow) this.state = 'none';
  }

  /**
   * The room view (room-place.ts) placed the copy: the shown pose becomes the average, so the follow
   * ease never moves it again until the next sighting. The CV views never call it.
   */
  freeze(): void {
    this.average.copy(this.position);
    this.averageTurn.copy(this.quaternion);
    this.averageWidth = this.width;
  }

  /**
   * The room view placed the copy by hand ("Place here" or a tap): the shown pose glides to this pose at
   * the follow rate, as no sightings come while it is placed, and room-place.ts freezes it once it gets
   * there. The CV views never call it.
   */
  settleAt(position: THREE.Vector3, quaternion: THREE.Quaternion, width: number): void {
    this.average.copy(position);
    this.averageTurn.copy(quaternion);
    this.averageWidth = width;
  }

  /** Moves the shown pose for one frame. */
  step(dt: number): void {
    const s = this.settings;
    switch (this.state) {
      case 'none':
        return;
      case 'follow':
        this.ease(1 - Math.exp(-s.followRate * dt));
        return;
      case 'settle':
        this.ease(1 - Math.exp(-s.settleRate * dt));
        this.settleLeft -= dt;
        if (this.settleLeft <= 0) {
          this.state = 'still';
          this.over = 0;
        }
        return;
      case 'still': {
        const far = this.error() > 1;
        this.over = far ? this.over + dt : 0;
        if (this.over >= s.moveAfter) {
          this.state = 'glide';
          this.ramp = 0;
          this.calm = 0;
        }
        return;
      }
      case 'glide': {
        this.ramp = Math.min(1, this.ramp + dt / s.rampTime);
        const ease = this.ramp * this.ramp * (3 - 2 * this.ramp);
        this.ease(ease * (1 - Math.exp(-s.glideRate * dt)));
        this.calm = this.error() < 0.15 ? this.calm + dt : 0;
        if (this.calm >= 0.3) {
          this.state = 'still';
          this.over = 0;
        }
        return;
      }
    }
  }

  /** How far the average is from the shown pose, as a share of the thresholds (above 1: too far). */
  private error(): number {
    const s = this.settings;
    const moved = this.average.distanceTo(this.position) / Math.max(1e-6, this.width) / s.move;
    const turned = angleBetween(this.averageTurn, this.quaternion) / s.turn;
    return Math.max(moved, turned);
  }

  private ease(k: number): void {
    this.position.lerp(this.average, k);
    this.quaternion.slerp(this.averageTurn, k);
    this.width += (this.averageWidth - this.width) * k;
  }
}
