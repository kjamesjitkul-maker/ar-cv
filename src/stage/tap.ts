// Tells a tap from a drag: a tap moves less than config.tap.maxMove px and lifts
// within config.tap.maxMs. A second finger makes it a pinch, never a tap. Reports
// the tap in normalised device coordinates, ready for Raycaster.setFromCamera.

import { Vector2 } from 'three';
import { config } from '../config';

export class TapDetector {
  private readonly element: HTMLElement;
  private readonly onTap: (ndc: Vector2) => void;
  private down: { id: number; x: number; y: number; time: number } | null = null;

  constructor(element: HTMLElement, onTap: (ndc: Vector2) => void) {
    this.element = element;
    this.onTap = onTap;
    element.addEventListener('pointerdown', this.handleDown);
    element.addEventListener('pointerup', this.handleUp);
    element.addEventListener('pointercancel', this.handleCancel);
  }

  dispose(): void {
    this.element.removeEventListener('pointerdown', this.handleDown);
    this.element.removeEventListener('pointerup', this.handleUp);
    this.element.removeEventListener('pointercancel', this.handleCancel);
  }

  private readonly handleDown = (event: PointerEvent): void => {
    if (!event.isPrimary) {
      this.down = null; // a second finger: a pinch
      return;
    }
    this.down = { id: event.pointerId, x: event.clientX, y: event.clientY, time: performance.now() };
  };

  private readonly handleCancel = (): void => {
    this.down = null;
  };

  private readonly handleUp = (event: PointerEvent): void => {
    const down = this.down;
    this.down = null;
    if (!down || down.id !== event.pointerId) return;
    const moved = Math.hypot(event.clientX - down.x, event.clientY - down.y);
    if (moved > config.tap.maxMove || performance.now() - down.time > config.tap.maxMs) return;
    const rect = this.element.getBoundingClientRect();
    this.onTap(
      new Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1),
    );
  };
}
