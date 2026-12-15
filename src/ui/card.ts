// The HTML card shown when a node is tapped. A plain DOM layer on top of the
// 3D view, so its text stays sharp and its blur is real. It grows out of the
// tapped point, browses with arrows or a sideways swipe, and closes with X,
// a tap outside, a swipe down or Escape. The app handles the back button.

export interface CardItem {
  id: string;
  eyebrow: string;
  title: string;
  body: string;
}

export interface CardHandlers {
  /** The reader asked to close the card (X, tap outside, swipe down, Escape). */
  onRequestClose(): void;
  /** The reader asked for the previous (-1) or next (+1) card. */
  onBrowse(step: -1 | 1): void;
}

const SWIPE_MIN = 50; // px

function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`#${id} is missing from index.html`);
  return element as T;
}

export class CardLayer {
  private readonly layer = byId<HTMLDivElement>('card-layer');
  private readonly card = byId<HTMLElement>('card');
  private readonly eyebrow = byId<HTMLParagraphElement>('card-eyebrow');
  private readonly title = byId<HTMLHeadingElement>('card-title');
  private readonly body = byId<HTMLParagraphElement>('card-body');
  private readonly count = byId<HTMLSpanElement>('card-count');
  private readonly prev = byId<HTMLButtonElement>('card-prev');
  private readonly next = byId<HTMLButtonElement>('card-next');
  private readonly closeButton = byId<HTMLButtonElement>('card-close');
  private readonly handlers: CardHandlers;
  private readonly reducedMotion: boolean;
  private origin: { x: number; y: number } | null = null;
  private animation: Animation | null = null;
  private backdropAnimation: Animation | null = null;
  private swipe: { id: number; x: number; y: number } | null = null;
  private returnFocus: HTMLElement | null = null;
  private openId: string | null = null;

  constructor(handlers: CardHandlers, reducedMotion: boolean) {
    this.handlers = handlers;
    this.reducedMotion = reducedMotion;
    this.closeButton.addEventListener('click', () => handlers.onRequestClose());
    this.layer.querySelector('.card-backdrop')?.addEventListener('click', () => handlers.onRequestClose());
    this.prev.addEventListener('click', () => handlers.onBrowse(-1));
    this.next.addEventListener('click', () => handlers.onBrowse(1));
    this.card.addEventListener('pointerdown', this.handleSwipeStart);
    this.card.addEventListener('pointerup', this.handleSwipeEnd);
    this.card.addEventListener('pointercancel', () => (this.swipe = null));
    document.addEventListener('keydown', this.handleKey);
  }

  get current(): string | null {
    return this.openId;
  }

  /**
   * Shows the card. from: the screen point it grows out of (the tap), or null to fade in.
   * position: its place in the browsing order, or null when it is not part of it.
   */
  open(item: CardItem, from: { x: number; y: number } | null, position: { index: number; total: number } | null): void {
    const wasOpen = this.openId !== null;
    this.fill(item, position);
    if (wasOpen) return;
    this.returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.origin = from;
    this.layer.hidden = false;
    this.play(true);
    this.closeButton.focus({ preventScroll: true });
  }

  /** Swaps the content while open (browsing), with a quick cross-fade. */
  show(item: CardItem, position: { index: number; total: number } | null): void {
    this.fill(item, position);
    if (!this.reducedMotion) {
      this.card.animate([{ opacity: 0.4 }, { opacity: 1 }], { duration: 180, easing: 'ease-out' });
    }
  }

  /** Hides the card, shrinking back towards where it came from. */
  close(): void {
    if (this.openId === null) return;
    this.openId = null;
    this.swipe = null;
    const finished = this.play(false);
    const hide = (): void => {
      if (this.openId === null) this.layer.hidden = true;
    };
    if (finished) void finished.then(hide, hide);
    else hide();
    this.returnFocus?.focus({ preventScroll: true });
    this.returnFocus = null;
  }

  /** Hides the card at once, without animating (when the view closes). */
  closeNow(): void {
    this.openId = null;
    this.animation?.cancel();
    this.backdropAnimation?.cancel();
    this.layer.hidden = true;
  }

  private fill(item: CardItem, position: { index: number; total: number } | null): void {
    this.openId = item.id;
    this.eyebrow.textContent = item.eyebrow;
    this.title.textContent = item.title;
    this.body.textContent = item.body;
    const nav = this.prev.parentElement;
    if (nav) nav.hidden = position === null;
    if (position) {
      this.count.textContent = `${position.index + 1} of ${position.total}`;
      this.prev.disabled = position.index === 0;
      this.next.disabled = position.index === position.total - 1;
    }
    this.card.scrollTop = 0;
  }

  /** Grows the card out of (or back into) the tapped point. Only transform and opacity animate. */
  private play(opening: boolean): Promise<Animation> | null {
    this.animation?.cancel();
    this.backdropAnimation?.cancel();
    let frames: Keyframe[];
    let options: KeyframeAnimationOptions;
    if (this.reducedMotion || !this.origin) {
      frames = [{ opacity: 0 }, { opacity: 1 }];
      options = { duration: 200, easing: 'ease-out' };
    } else {
      const rect = this.card.getBoundingClientRect();
      const dx = this.origin.x - (rect.left + rect.width / 2);
      const dy = this.origin.y - (rect.top + rect.height / 2);
      frames = [
        { transform: `translate(${dx}px, ${dy}px) scale(0.12)`, opacity: 0 },
        { transform: 'translate(0, 0) scale(1)', opacity: 1 },
      ];
      options = opening
        ? { duration: 420, easing: 'cubic-bezier(0.34, 1.36, 0.64, 1)' }
        : { duration: 260, easing: 'cubic-bezier(0.4, 0, 0.9, 0.6)' };
    }
    if (!opening) frames.reverse();
    const backdrop = this.layer.querySelector<HTMLElement>('.card-backdrop');
    this.backdropAnimation =
      backdrop?.animate([{ opacity: opening ? 0 : 1 }, { opacity: opening ? 1 : 0 }], {
        duration: options.duration,
        fill: 'forwards',
      }) ?? null;
    this.animation = this.card.animate(frames, { ...options, fill: 'forwards' });
    return this.animation.finished;
  }

  private readonly handleKey = (event: KeyboardEvent): void => {
    if (this.openId === null) return;
    if (event.key === 'Escape') this.handlers.onRequestClose();
    else if (event.key === 'ArrowLeft') this.handlers.onBrowse(-1);
    else if (event.key === 'ArrowRight') this.handlers.onBrowse(1);
  };

  private readonly handleSwipeStart = (event: PointerEvent): void => {
    if (!event.isPrimary) return;
    this.swipe = { id: event.pointerId, x: event.clientX, y: event.clientY };
  };

  private readonly handleSwipeEnd = (event: PointerEvent): void => {
    const start = this.swipe;
    this.swipe = null;
    if (!start || start.id !== event.pointerId) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (Math.abs(dx) > SWIPE_MIN && Math.abs(dx) > Math.abs(dy) * 1.5) {
      if (!this.prev.parentElement?.hidden) this.handlers.onBrowse(dx < 0 ? 1 : -1);
    } else if (dy > SWIPE_MIN * 1.4 && dy > Math.abs(dx) * 1.5 && this.card.scrollTop <= 0) {
      this.handlers.onRequestClose();
    }
  };
}
