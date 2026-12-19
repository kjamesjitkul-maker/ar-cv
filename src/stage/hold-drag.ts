// Press and hold to pick something up, then drag it (the room view moves the copy this way, session-xr.ts).
// A press counts once one finger has stayed down for holdMs without moving more than maxMove px; the owner
// then says whether there is anything under it to pick up. A tap lifts sooner (TapDetector), a quick drag
// moves further sooner (DragTurn), and a second finger makes a pinch (PinchZoom): none of those becomes a
// hold. While something is held, every move goes to onMove, and lifting the finger, a cancelled touch or a
// second finger drops it. A mouse works too (left button), so the simulated room can be tried on a computer.

export interface HoldDragHandlers {
  /** The press became a hold at (x, y) in client pixels. Return true if something was picked up. */
  onHold(x: number, y: number): boolean;
  /** The held finger moved to (x, y). */
  onMove(x: number, y: number): void;
  /** The finger lifted, the touch was cancelled or a second finger came down: drop what is held. */
  onDrop(): void;
}

export interface HoldDragSettings {
  /** How long a press must stay down to become a hold (ms)... */
  holdMs: number;
  /** ...moving no more than this (px). */
  maxMove: number;
}

export class HoldDrag {
  private readonly element: HTMLElement;
  private readonly handlers: HoldDragHandlers;
  private readonly settings: HoldDragSettings;
  private readonly down = new Set<number>();
  private press: { id: number; startX: number; startY: number; x: number; y: number } | null = null;
  private timer = 0;
  private grabbed = false;

  constructor(element: HTMLElement, handlers: HoldDragHandlers, settings: HoldDragSettings) {
    this.element = element;
    this.handlers = handlers;
    this.settings = settings;
    element.addEventListener('pointerdown', this.handleDown);
    element.addEventListener('pointermove', this.handleMove);
    element.addEventListener('pointerup', this.handleUp);
    element.addEventListener('pointercancel', this.handleUp);
    element.addEventListener('contextmenu', this.preventDefault); // Android's long-press menu
  }

  /** Something is held right now. */
  get active(): boolean {
    return this.grabbed;
  }

  dispose(): void {
    this.element.removeEventListener('pointerdown', this.handleDown);
    this.element.removeEventListener('pointermove', this.handleMove);
    this.element.removeEventListener('pointerup', this.handleUp);
    this.element.removeEventListener('pointercancel', this.handleUp);
    this.element.removeEventListener('contextmenu', this.preventDefault);
    this.end();
    this.down.clear();
  }

  private readonly handleDown = (event: PointerEvent): void => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    this.down.add(event.pointerId);
    if (this.down.size > 1) {
      this.end(); // a second finger: a pinch, never a hold
      return;
    }
    this.press = { id: event.pointerId, startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY };
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(this.fire, this.settings.holdMs);
  };

  private readonly handleMove = (event: PointerEvent): void => {
    const press = this.press;
    if (!press || press.id !== event.pointerId) return;
    press.x = event.clientX;
    press.y = event.clientY;
    if (this.grabbed) {
      this.handlers.onMove(press.x, press.y);
    } else if (Math.hypot(press.x - press.startX, press.y - press.startY) > this.settings.maxMove) {
      window.clearTimeout(this.timer); // moved too far: a drag, not a hold
      this.timer = 0;
      this.press = null;
    }
  };

  private readonly handleUp = (event: PointerEvent): void => {
    this.down.delete(event.pointerId);
    if (this.press?.id === event.pointerId) this.end();
  };

  private readonly fire = (): void => {
    this.timer = 0;
    const press = this.press;
    if (!press || this.down.size !== 1) return;
    if (!this.handlers.onHold(press.x, press.y)) {
      this.press = null;
      return;
    }
    this.grabbed = true;
    try {
      this.element.setPointerCapture(press.id); // keep the moves coming even over the buttons
    } catch {
      // the pointer is already gone; its up or cancel ends the hold
    }
  };

  /**
   * Ends the press: drops what is held, if anything. The pointer capture is left alone: the browser ends it
   * when the finger lifts. Releasing it while the finger is still down (a second finger ended the hold)
   * would send that finger's lift to whatever is under it, such as a button, and the gesture detectors on
   * the view would never hear it.
   */
  private end(): void {
    window.clearTimeout(this.timer);
    this.timer = 0;
    this.press = null;
    if (!this.grabbed) return;
    this.grabbed = false;
    this.handlers.onDrop();
  }

  private readonly preventDefault = (event: Event): void => {
    event.preventDefault();
  };
}
