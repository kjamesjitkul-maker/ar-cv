// One finger dragging across the AR view turns the map (James, 16 Dec 2026). A finger that moves less
// than a tap's limit is still a tap (TapDetector), and a second finger makes it a pinch (PinchZoom):
// the drag then ends and does not start again until every finger has lifted. A mouse drag counts too,
// so the simulated camera can be tested on a computer.

import { Vector2 } from 'three';
import { config } from '../config';

export class DragTurn {
  private readonly element: HTMLElement;
  /** dx and dy since the last call, as fractions of the element's height; done when the drag ends. */
  private readonly onDrag: (dx: number, dy: number, done: boolean) => void;
  /** A drag starts: where the finger went down, in normalised device coordinates (before the first onDrag). */
  private readonly onStart: ((start: Vector2) => void) | null;
  private readonly down = new Set<number>();
  private finger: { id: number; startX: number; startY: number; x: number; y: number } | null = null;
  private dragging = false;
  /** A second finger came down: no drag until every finger has lifted. */
  private blocked = false;

  constructor(
    element: HTMLElement,
    onDrag: (dx: number, dy: number, done: boolean) => void,
    onStart?: (start: Vector2) => void,
  ) {
    this.element = element;
    this.onDrag = onDrag;
    this.onStart = onStart ?? null;
    element.addEventListener('pointerdown', this.handleDown);
    element.addEventListener('pointermove', this.handleMove);
    element.addEventListener('pointerup', this.handleUp);
    element.addEventListener('pointercancel', this.handleUp);
  }

  dispose(): void {
    this.element.removeEventListener('pointerdown', this.handleDown);
    this.element.removeEventListener('pointermove', this.handleMove);
    this.element.removeEventListener('pointerup', this.handleUp);
    this.element.removeEventListener('pointercancel', this.handleUp);
    this.end();
  }

  private readonly handleDown = (event: PointerEvent): void => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    this.down.add(event.pointerId);
    if (this.down.size > 1) {
      this.blocked = true;
      this.end();
      return;
    }
    this.finger = { id: event.pointerId, startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY };
  };

  private readonly handleMove = (event: PointerEvent): void => {
    const finger = this.finger;
    if (!finger || finger.id !== event.pointerId || this.blocked) return;
    if (!this.dragging) {
      if (Math.hypot(event.clientX - finger.startX, event.clientY - finger.startY) <= config.tap.maxMove) return;
      this.dragging = true;
      if (this.onStart) {
        const rect = this.element.getBoundingClientRect();
        this.onStart(
          new Vector2(((finger.startX - rect.left) / rect.width) * 2 - 1, -((finger.startY - rect.top) / rect.height) * 2 + 1),
        );
      }
    }
    const height = this.element.clientHeight || window.innerHeight;
    this.onDrag((event.clientX - finger.x) / height, (event.clientY - finger.y) / height, false);
    finger.x = event.clientX;
    finger.y = event.clientY;
  };

  private readonly handleUp = (event: PointerEvent): void => {
    this.down.delete(event.pointerId);
    if (this.finger?.id === event.pointerId) this.end();
    if (this.down.size === 0) this.blocked = false;
  };

  private end(): void {
    if (this.dragging) this.onDrag(0, 0, true);
    this.dragging = false;
    this.finger = null;
  }
}
