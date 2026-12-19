// What the app and its two AR views share, whichever tracking engine is behind them: the 8th Wall engine
// (session-xr.ts, the default) or MindAR (session.ts, ?engine=mindar). Nothing here imports an engine, so
// importing it never pulls one into a bundle.

import type { WebGLRenderer } from 'three';
import type { MapModule } from '../stage/map-contract';

/**
 * Why AR could not start: the app picks its message and sends the reader to the no-camera view. 'no-room':
 * the room view was asked for, but this device cannot track the room.
 */
export type ArProblem = 'denied' | 'no-camera' | 'unsupported' | 'engine' | 'no-room';

/**
 * The room view's state, as the app shows it (room-place.ts): the room is not tracked yet (wait), the faint
 * page follows the phone (aim), the copy is placed (placed) or being moved by hand (drag), or it is placed
 * but hidden while the room is tracked poorly (lost).
 */
export type PlaceUi = 'wait' | 'aim' | 'placed' | 'drag' | 'lost';

export class ArStartError extends Error {
  readonly problem: ArProblem;

  constructor(problem: ArProblem, message: string) {
    super(message);
    this.name = 'ArStartError';
    this.problem = problem;
  }
}

export interface ArEvents {
  /** The reader allowed the camera and it is open; the tracking engine is warming up. */
  onCameraOpen(): void;
  /** The camera stopped on its own (another app took it, or the system ended it). */
  onCameraEnded(): void;
  /** The CV was found and the copy is showing. */
  onFound(): void;
  /** The copy is fading out (the CV is lost and the view cannot keep the copy in place without it). */
  onLost(): void;
  /** A tap on the view: the id of the node it hit, or null. */
  onTap(id: string | null): void;
  /** The reader pinched (or used the mouse wheel) to resize the map. */
  onZoom(): void;
  /** The reader dragged one finger across the view to turn the map. */
  onDrag(): void;
  /** The room view only: its state changed. */
  onPlace(state: PlaceUi): void;
  /** The room view only, while aiming: how near it is to placing itself, 0 to 1 (at most 10 times a second). */
  onPlaceProgress(share: number): void;
}

/** An AR view, as the app uses it. */
export interface ArView {
  /** The renderer the map is drawn with; null until start() has resolved in a view that makes it then. */
  readonly renderer: WebGLRenderer | null;
  /** Is the CV in the camera's view right now? */
  readonly tracking: boolean;
  /** Is the copy showing (the scanning hint is hidden)? */
  readonly showing: boolean;
  /** For ?debug: how the shown pose is being held. */
  readonly steadyState: string;
  /** The map's scale this frame: map units per sheet width. */
  readonly mapScale: number;
  /** The camera picture's size, for ?debug, or ''. */
  readonly cameraSize: string;
  /** Opens the camera and starts tracking. Call from a tap. Rejects with an ArStartError. */
  start(): Promise<void>;
  /** Hands the map over: the view places it, shows it once the CV is found and disposes of it in stop(). */
  attach(map: MapModule): void;
  /** Stops the camera and tracking and frees everything, the map included. Safe to call at any time. */
  stop(): void;
  /** The room view only: its state now. */
  readonly placeState?: PlaceUi;
  /** The room view only: place the copy where the faint page is ("Place here"). */
  place?(): void;
  /** The room view only: pick the copy up again and aim anew ("Move"). */
  move?(): void;
}
