// A long press on a part of the map picks it up to move it by hand (the website view's windows; James,
// 20 Dec 2026: "user can also long press and drag the screen around"). HoldDrag tells a long press from a
// tap or a drag; this asks the map whether there is something under the finger (MapModule.lift), then
// moves it with the finger every frame (carry), so it also follows a phone that turns while the finger
// holds still, and lets it go when the finger lifts (drop). Used by both AR views and the no-camera view.

import { Raycaster, Vector2, type Camera } from 'three';
import type { MapModule } from './map-contract';

export class MapCarry {
  private readonly element: HTMLElement;
  private readonly raycaster = new Raycaster();
  private readonly finger = new Vector2();
  private held = false;

  constructor(element: HTMLElement) {
    this.element = element;
  }

  /** The map is holding something right now. */
  get active(): boolean {
    return this.held;
  }

  /** A long press at (x, y) in client px: true if the map picked something up there. */
  hold(map: MapModule | null, camera: Camera | null, x: number, y: number): boolean {
    if (!map?.lift || !camera) return false;
    this.toNdc(x, y);
    camera.updateMatrixWorld();
    this.raycaster.setFromCamera(this.finger, camera);
    this.held = map.lift(this.raycaster);
    if (this.held) navigator.vibrate?.(12); // Android: a short buzz (iPhones have no vibration for web pages)
    return this.held;
  }

  /** The finger moved to (x, y) in client px. */
  move(x: number, y: number): void {
    if (this.held) this.toNdc(x, y);
  }

  /** Every frame, before the map's update: what is held follows the finger. */
  step(map: MapModule | null, camera: Camera | null): void {
    if (!this.held || !map?.carry || !camera) return;
    camera.updateMatrixWorld();
    this.raycaster.setFromCamera(this.finger, camera);
    map.carry(this.raycaster);
  }

  /** The finger lifted, the touch was cancelled or a second finger came down. */
  drop(map: MapModule | null): void {
    if (!this.held) return;
    this.held = false;
    map?.drop?.();
  }

  private toNdc(x: number, y: number): void {
    const rect = this.element.getBoundingClientRect();
    this.finger.set(((x - rect.left) / rect.width) * 2 - 1, -((y - rect.top) / rect.height) * 2 + 1);
  }
}
