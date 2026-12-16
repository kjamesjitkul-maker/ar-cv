// Pinch to zoom on the AR view: two fingers moving apart or together, and on a computer the mouse
// wheel or a trackpad pinch. Reports each change as a factor (above 1: bigger), so the owner
// multiplies its own scale and keeps it within its limits. A second finger also cancels a tap in
// TapDetector, so a pinch is never read as a tap.

/** Fingers closer together than this (px) are counted as this far apart, so a tiny spread cannot jump the scale. */
const MIN_SPREAD = 24;
/** Mouse wheel: scale change per pixel scrolled. A trackpad pinch arrives as the wheel with ctrlKey, in smaller steps. */
const WHEEL_RATE = 0.0015;
const TRACKPAD_PINCH_RATE = 0.01;

export class PinchZoom {
  private readonly element: HTMLElement;
  private readonly onZoom: (factor: number) => void;
  private readonly touches = new Map<number, { x: number; y: number }>();
  /** The spread between the two fingers at the last move, or 0 when fewer or more than two are down. */
  private spread = 0;

  constructor(element: HTMLElement, onZoom: (factor: number) => void) {
    this.element = element;
    this.onZoom = onZoom;
    element.addEventListener('pointerdown', this.handleDown);
    element.addEventListener('pointermove', this.handleMove);
    element.addEventListener('pointerup', this.handleUp);
    element.addEventListener('pointercancel', this.handleUp);
    element.addEventListener('wheel', this.handleWheel, { passive: false });
    // iOS Safari: the stage's touch-action: none should already stop the page itself from zooming; this makes sure.
    element.addEventListener('gesturestart', this.preventDefault);
    element.addEventListener('gesturechange', this.preventDefault);
  }

  dispose(): void {
    this.element.removeEventListener('pointerdown', this.handleDown);
    this.element.removeEventListener('pointermove', this.handleMove);
    this.element.removeEventListener('pointerup', this.handleUp);
    this.element.removeEventListener('pointercancel', this.handleUp);
    this.element.removeEventListener('wheel', this.handleWheel);
    this.element.removeEventListener('gesturestart', this.preventDefault);
    this.element.removeEventListener('gesturechange', this.preventDefault);
    this.touches.clear();
  }

  private readonly handleDown = (event: PointerEvent): void => {
    if (event.pointerType === 'mouse') return;
    this.touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
    this.spread = this.measure();
  };

  private readonly handleMove = (event: PointerEvent): void => {
    const touch = this.touches.get(event.pointerId);
    if (!touch) return;
    touch.x = event.clientX;
    touch.y = event.clientY;
    const spread = this.measure();
    if (this.spread > 0 && spread > 0 && spread !== this.spread) this.onZoom(spread / this.spread);
    this.spread = spread;
  };

  private readonly handleUp = (event: PointerEvent): void => {
    this.touches.delete(event.pointerId);
    this.spread = this.measure();
  };

  private readonly handleWheel = (event: WheelEvent): void => {
    event.preventDefault(); // the page itself must not scroll or zoom
    const pixels = event.deltaY * (event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? 400 : 1);
    if (pixels !== 0) this.onZoom(Math.exp(-pixels * (event.ctrlKey ? TRACKPAD_PINCH_RATE : WHEEL_RATE)));
  };

  private readonly preventDefault = (event: Event): void => {
    event.preventDefault();
  };

  /** The distance between the two fingers, or 0 unless exactly two are down. */
  private measure(): number {
    if (this.touches.size !== 2) return 0;
    const [a, b] = [...this.touches.values()];
    return Math.max(MIN_SPREAD, Math.hypot(a.x - b.x, a.y - b.y));
  }
}
