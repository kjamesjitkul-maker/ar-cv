// Keeps the shown sheet still in a trembling hand. James, 17 Dec 2026: "Me holding a phone is always
// shaky ... when it comes out, just let it be there and just leave it like that", and, about a hold that
// still followed the phone's bigger moves: "Can't you just make it so that it comes out and stay still?"
//
// The poses are the sheet's in camera space (MindAR's camera sits at the origin), so holding still keeps
// the copy still on the screen: a trembling hand moves the camera picture a little under it, not the copy.
//
// By default (stillAfter) the shown pose settles in for a moment after the sheet is found, gliding to the
// averages below, then stays exactly where it is until the sheet is next found after being lost: nothing
// the tracker reports moves it any more. Without stillAfter (?hold=follow) it holds still through
// trembling but glides after real moves, part by part, as follows.
//
// MindAR's pose has three parts that are noisy in very different ways (measured on 17 Dec 2026 with the
// simulated camera held still in a trembling hand; src/map/NOTES.md has the numbers):
// - where the sheet is: steady across the view (within 1 % of its distance), rougher in depth (up to 11 %);
// - how the sheet is turned in its own plane (its roll in the picture): steady, within 2 degrees;
// - which way the sheet faces (its tilt): very noisy, up to 28 degrees from one frame to the next, as the
//   tracker cannot tell a sheet seen nearly straight on tilted one way from one tilted the other way.
// The copy floats a third of the way from the sheet to the phone, so the tilt noise swings it about the
// most. Each part therefore has its own average and its own threshold, and holds or glides on its own:
// position and roll from a short average with small thresholds, the tilt from a long average that leaves
// out the outliers, with a large threshold.
//
// The tilt is also kept relative to the line of sight from the phone to the sheet, not to the phone's
// axes. When the phone turns, the commonest movement of a hand, the line of sight turns with the sheet, so
// the copy stays on the sheet the way real AR would show it without needing the noisy tilt at all; only
// walking round the sheet changes the tilt itself.

import * as THREE from 'three';

export interface SteadySettings {
  /**
   * After the sheet is found (or found again), the shown pose settles in for this long (s), then stays
   * exactly where it is until the next time. null: it never stops, and follows real moves instead.
   */
  stillAfter: number | null;
  /** Positions and rolls are averaged over this long (s). */
  positionWindow: number;
  /** Tilts are averaged over this long (s)... */
  tiltWindow: number;
  /** ...leaving out this share of them, the ones farthest from the average. */
  tiltTrim: number;
  /** Follow once the sheet has moved across the view by this share of its distance... */
  move: number;
  /** ...or towards or away from the phone by this share... */
  depth: number;
  /** ...or turned in its own plane by this many degrees... */
  roll: number;
  /** ...or tilted by this many degrees, */
  tilt: number;
  /** ...for this long (s), so a short tracking glitch is ignored. */
  startTime: number;
  /** While gliding: how quickly the shown position and roll catch up, per second. */
  followRate: number;
  /** ...and the shown tilt. */
  tiltRate: number;
  /** A glide eases in over this long (s), so the copy never jerks into motion. */
  rampTime: number;
  /** A glide stops once the shown part stays within this share of its threshold... */
  settle: number;
  /** ...for this long (s). */
  settleTime: number;
}

/** One part of the pose: holds still, or glides while its error is too big. */
class Hold {
  moving = false;
  private over = 0;
  private ramp = 0;
  private settled = 0;

  start(): void {
    this.moving = true;
    this.over = 0;
    this.ramp = 0;
    this.settled = 0;
  }

  /** How much of the glide rate to use this frame: 0 while holding, easing up to 1 when gliding. */
  step(error: number, dt: number, s: SteadySettings): number {
    if (!this.moving) {
      this.over = error > 1 ? this.over + dt : 0;
      if (this.over < s.startTime) return 0;
      this.start();
    }
    this.ramp = Math.min(1, this.ramp + dt / s.rampTime);
    return this.ramp * this.ramp * (3 - 2 * this.ramp);
  }

  /** After a glide step: stop once the error has stayed small for a while. */
  settle(error: number, dt: number, s: SteadySettings): void {
    if (!this.moving) return;
    this.settled = error < s.settle ? this.settled + dt : 0;
    if (this.settled >= s.settleTime) {
      this.moving = false;
      this.over = 0;
    }
  }
}

interface Sample {
  time: number;
  position: THREE.Vector3;
  scale: THREE.Vector3;
  /** The turn in the sheet's own plane, in radians. */
  roll: number;
  /** Which way the sheet faces, relative to the line of sight: (0, 0, 1) faces the phone straight on. */
  tilt: THREE.Vector3;
}

const FORWARD = new THREE.Vector3(0, 0, -1); // the camera looks down -z
const NORMAL = new THREE.Vector3(0, 0, 1); // the sheet faces +z
const sight = new THREE.Quaternion();
const swing = new THREE.Quaternion();
const twist = new THREE.Quaternion();
const direction = new THREE.Vector3();

/** The turn that points the camera's forward axis at position: the line of sight to the sheet. */
function lineOfSight(position: THREE.Vector3, out: THREE.Quaternion): THREE.Quaternion {
  return out.setFromUnitVectors(FORWARD, direction.copy(position).normalize());
}

/** An angle brought into -π to π. */
function wrap(angle: number): number {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

export class SteadyPose {
  readonly position = new THREE.Vector3();
  readonly quaternion = new THREE.Quaternion();
  readonly scale = new THREE.Vector3(1, 1, 1);

  private readonly settings: SteadySettings;
  private roll = 0;
  private readonly tilt = new THREE.Vector3(0, 0, 1);
  private readonly holdPosition = new Hold();
  private readonly holdRoll = new Hold();
  private readonly holdTilt = new Hold();
  /** After a snap, every part glides until the tilt average has filled (s). */
  private warmUp = 0;
  /** Time since the last snap (s). */
  private sinceSnap = 0;
  private time = 0;
  /** Recent samples, oldest first; old ones are reused. */
  private readonly samples: Sample[] = [];
  private readonly spare: Sample[] = [];
  private readonly kept: Sample[] = [];
  private readonly meanPosition = new THREE.Vector3();
  private readonly meanScale = new THREE.Vector3();
  private meanRoll = 0;
  private readonly meanTilt = new THREE.Vector3();
  private readonly offset = new THREE.Vector3();

  constructor(settings: SteadySettings) {
    this.settings = settings;
  }

  /** Has the shown pose settled in for good (stillAfter)? Then nothing moves it until the next snap. */
  get still(): boolean {
    return this.settings.stillAfter !== null && this.sinceSnap >= this.settings.stillAfter;
  }

  /** Is any part of the shown pose gliding after the tracked one? Otherwise it holds still. */
  get moving(): boolean {
    return !this.still && (this.holdPosition.moving || this.holdRoll.moving || this.holdTilt.moving);
  }

  /** Jumps straight to a pose: when the sheet is first found, or found again after fading out. */
  snap(position: THREE.Vector3, quaternion: THREE.Quaternion, scale: THREE.Vector3): void {
    this.spare.push(...this.samples);
    this.samples.length = 0;
    const sample = this.add(position, quaternion, scale);
    this.position.copy(sample.position);
    this.scale.copy(sample.scale);
    this.roll = sample.roll;
    this.tilt.copy(sample.tilt);
    this.quaternion.copy(quaternion);
    // A single pose is rough (MindAR's first ones especially), so glide freely until the averages fill.
    this.warmUp = Math.max(this.settings.positionWindow, this.settings.tiltWindow);
    this.sinceSnap = 0;
    this.holdPosition.start();
    this.holdRoll.start();
    this.holdTilt.start();
  }

  /** One frame: each part holds still, or glides towards its average. */
  update(position: THREE.Vector3, quaternion: THREE.Quaternion, scale: THREE.Vector3, dt: number): void {
    const s = this.settings;
    if (this.still) return; // it has come out: it stays exactly where it is
    this.sinceSnap += dt;
    this.time += dt;
    this.add(position, quaternion, scale);
    this.average();
    const warm = this.warmUp > 0;
    this.warmUp = Math.max(0, this.warmUp - dt);

    // Where the sheet is, and its size.
    let ease = this.holdPosition.step(this.positionError(), dt, s);
    if (ease > 0) {
      const k = 1 - Math.exp(-s.followRate * ease * dt);
      this.position.lerp(this.meanPosition, k);
      this.scale.lerp(this.meanScale, k);
      if (!warm) this.holdPosition.settle(this.positionError(), dt, s);
    }

    // Its turn in its own plane.
    ease = this.holdRoll.step(this.rollError(), dt, s);
    if (ease > 0) {
      this.roll = wrap(this.roll + wrap(this.meanRoll - this.roll) * (1 - Math.exp(-s.followRate * ease * dt)));
      if (!warm) this.holdRoll.settle(this.rollError(), dt, s);
    }

    // Which way it faces.
    ease = this.holdTilt.step(this.tiltError(), dt, s);
    if (ease > 0) {
      this.tilt.lerp(this.meanTilt, 1 - Math.exp(-s.tiltRate * ease * dt)).normalize();
      if (!warm) this.holdTilt.settle(this.tiltError(), dt, s);
    }

    // The shown pose: line of sight × tilt × roll.
    lineOfSight(this.position, this.quaternion);
    this.quaternion.multiply(swing.setFromUnitVectors(NORMAL, this.tilt));
    this.quaternion.multiply(twist.setFromAxisAngle(NORMAL, this.roll));
  }


  /** Splits a tracked pose into its three parts and remembers it. */
  private add(position: THREE.Vector3, quaternion: THREE.Quaternion, scale: THREE.Vector3): Sample {
    const sample = this.spare.pop() ?? {
      time: 0,
      position: new THREE.Vector3(),
      scale: new THREE.Vector3(),
      roll: 0,
      tilt: new THREE.Vector3(),
    };
    sample.time = this.time;
    sample.position.copy(position);
    sample.scale.copy(scale);
    // The sheet's turn as seen along the line of sight = a tilt (swing) followed by a roll (twist).
    lineOfSight(position, sight).invert().multiply(quaternion);
    sample.tilt.copy(NORMAL).applyQuaternion(sight);
    swing.setFromUnitVectors(NORMAL, sample.tilt).invert();
    twist.multiplyQuaternions(swing, sight);
    sample.roll = wrap(2 * Math.atan2(twist.z, twist.w));
    this.samples.push(sample);
    const oldest = this.time - Math.max(this.settings.positionWindow, this.settings.tiltWindow);
    while (this.samples.length > 1 && this.samples[0].time < oldest) this.spare.push(this.samples.shift()!);
    return sample;
  }

  /** The averages: position, size and roll over the short window, the tilt over the long one. */
  private average(): void {
    const s = this.settings;
    const recent = this.time - s.positionWindow;
    this.meanPosition.set(0, 0, 0);
    this.meanScale.set(0, 0, 0);
    let sin = 0;
    let cos = 0;
    let count = 0;
    for (let i = this.samples.length - 1; i >= 0; i--) {
      const sample = this.samples[i];
      if (count > 0 && sample.time < recent) break;
      this.meanPosition.add(sample.position);
      this.meanScale.add(sample.scale);
      sin += Math.sin(sample.roll);
      cos += Math.cos(sample.roll);
      count++;
    }
    this.meanPosition.divideScalar(count);
    this.meanScale.divideScalar(count);
    this.meanRoll = Math.atan2(sin, cos);

    // The tilt: the average direction, then again without the share farthest from it.
    const since = this.time - s.tiltWindow;
    this.kept.length = 0;
    for (const sample of this.samples) if (sample.time >= since) this.kept.push(sample);
    if (this.kept.length === 0) this.kept.push(this.samples[this.samples.length - 1]);
    this.meanTilt.set(0, 0, 0);
    for (const sample of this.kept) this.meanTilt.add(sample.tilt);
    this.meanTilt.normalize();
    const keep = Math.max(2, Math.round(this.kept.length * (1 - s.tiltTrim)));
    if (this.kept.length > keep) {
      const mean = this.meanTilt;
      this.kept.sort((a, b) => b.tilt.dot(mean) - a.tilt.dot(mean));
      this.kept.length = keep;
      this.meanTilt.set(0, 0, 0);
      for (const sample of this.kept) this.meanTilt.add(sample.tilt);
      this.meanTilt.normalize();
    }
  }

  /** How far the average position is from the shown one; 1 is where following starts. */
  private positionError(): number {
    const s = this.settings;
    const distance = Math.max(this.meanPosition.length(), 1e-6);
    direction.copy(this.meanPosition).divideScalar(distance);
    this.offset.subVectors(this.meanPosition, this.position);
    const along = this.offset.dot(direction);
    const across = Math.sqrt(Math.max(0, this.offset.lengthSq() - along * along));
    return Math.max(across / (distance * s.move), Math.abs(along) / (distance * s.depth));
  }

  private rollError(): number {
    return Math.abs(wrap(this.meanRoll - this.roll)) / THREE.MathUtils.degToRad(this.settings.roll);
  }

  private tiltError(): number {
    return this.tilt.angleTo(this.meanTilt) / THREE.MathUtils.degToRad(this.settings.tilt);
  }
}
