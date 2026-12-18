// Steadies the camera of the AR view with room tracking (session-xr.ts). James, 18 Dec 2026, after the
// copy was fixed in the room: "is it possible to make the jitters even less? For both of the modes".
//
// With room tracking the copy's place in the room is fixed (world-hold.ts), so what still shakes it is the
// engine's estimate of where the phone is: every frame it is a millimetre or two off, and the copy floats
// close to the phone, so that small error moves it a few pixels on the screen, back and forth. This
// smooths the camera the scene is drawn from, adaptively (the "1 euro filter", Casiez et al., CHI 2012):
// while the phone is nearly still it averages hard, so the copy stands still; as the phone moves faster it
// averages less and less, so the copy keeps up with the room instead of trailing behind it. Position and
// turn are smoothed on their own: the engine's turn comes from the phone's gyroscope and is already clean,
// and the copy lagging a turn would make it slide over the room, so the turn is smoothed only lightly.
//
// The engine sets the camera from its own estimate every frame before this runs (its three.js part comes
// first in the pipeline), so this never feeds back into the tracking: it changes only what is drawn.

import * as THREE from 'three';

export interface CameraSteadySettings {
  /** The position's smoothing while the phone is still, as a cut-off frequency (Hz): lower is steadier... */
  moveCutoff: number;
  /** ...raised by this much for each CV width per second the phone moves, so real moves are followed. */
  moveSpeedUp: number;
  /** The turn's smoothing while still (Hz)... */
  turnCutoff: number;
  /** ...raised by this much for each radian per second the phone turns. */
  turnSpeedUp: number;
  /** How quickly the speeds above are measured (Hz): lower ignores the shake itself. */
  speedCutoff: number;
  /** A jump farther than this (CV widths) or turned more than this (degrees) is taken at once. */
  jump: number;
  jumpTurn: number;
}

/** The share of the way to go this frame for a smoothing at cutoff (Hz). */
function blend(cutoff: number, dt: number): number {
  const tau = 1 / (2 * Math.PI * cutoff);
  return 1 / (1 + tau / dt);
}

export class CameraSteady {
  /** The camera to draw from. */
  readonly position = new THREE.Vector3();
  readonly quaternion = new THREE.Quaternion();

  private readonly settings: CameraSteadySettings;
  private started = false;
  /** The smoothed velocity (CV widths per second) and turn rate (radians per second). */
  private readonly velocity = new THREE.Vector3();
  private turnRate = 0;
  private readonly step = new THREE.Vector3();

  constructor(settings: CameraSteadySettings) {
    this.settings = settings;
  }

  /** Starts again from the next reported pose (the CV was found again, or the view restarted). */
  reset(): void {
    this.started = false;
  }

  /**
   * One frame: position and quaternion are the camera as the engine reports it now, width the CV's width
   * in scene units (the unit for distances).
   */
  update(position: THREE.Vector3, quaternion: THREE.Quaternion, width: number, dt: number): void {
    const s = this.settings;
    const size = Math.max(width, 1e-6);
    this.step.subVectors(position, this.position).divideScalar(size);
    const turn = this.quaternion.angleTo(quaternion);
    if (!this.started || this.step.length() > s.jump || THREE.MathUtils.radToDeg(turn) > s.jumpTurn) {
      this.snap(position, quaternion);
      return;
    }
    if (dt <= 0) return;

    // How fast the phone is going, measured gently so the shake itself barely counts.
    const k = blend(s.speedCutoff, dt);
    this.velocity.lerp(this.step.divideScalar(dt), k);
    this.turnRate += (turn / dt - this.turnRate) * k;

    // Smooth hard while still, less and less as it moves.
    const move = blend(s.moveCutoff + s.moveSpeedUp * this.velocity.length(), dt);
    this.position.lerp(position, move);
    const spin = blend(s.turnCutoff + s.turnSpeedUp * this.turnRate, dt);
    this.quaternion.slerp(quaternion, spin);
  }

  private snap(position: THREE.Vector3, quaternion: THREE.Quaternion): void {
    this.position.copy(position);
    this.quaternion.copy(quaternion);
    this.velocity.set(0, 0, 0);
    this.turnRate = 0;
    this.started = true;
  }
}
