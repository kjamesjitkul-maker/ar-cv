// A short message at the top of the screen, for example why the camera did not open.

export class Toast {
  private readonly element: HTMLElement;
  private timer = 0;
  private fade: Animation | null = null;

  constructor(element: HTMLElement) {
    this.element = element;
  }

  show(message: string, durationMs = 6000): void {
    window.clearTimeout(this.timer);
    this.fade?.cancel(); // a fade-out still running must not hide the new message
    this.element.textContent = message;
    if (this.element.hidden) {
      this.element.hidden = false;
      this.element.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' });
    }
    this.timer = window.setTimeout(() => this.hide(), durationMs);
  }

  hide(): void {
    window.clearTimeout(this.timer);
    if (this.element.hidden) return;
    this.fade = this.element.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 250, easing: 'ease-in' });
    this.fade.onfinish = () => {
      this.element.hidden = true;
      this.fade = null;
    };
  }
}
