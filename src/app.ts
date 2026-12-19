// The app: the landing card, then the AR view or the no-camera view, and the cards.
//
// Views: landing → starting (camera permission, engine warm-up) → ar, room or preview.
// ar: the copy comes out of the printed CV. room: no CV, the reader places the copy in the room
// (phones that can track the room only; src/ar/room-place.ts). preview: the 3D view without the camera.
// Each view gets one browser history entry, and an open card one more, so the
// phone's back button closes the card first, then the view, without leaving the site.

import { askMotion } from './ar/motion';
import { roomLikely } from './ar/room-support';
import type { ArEvents, ArProblem, ArView, PlaceUi } from './ar/types';
import { config, debug } from './config';
import { loadLocalContent } from './content/local';
import { categoryNames, placeholderContent } from './content/placeholder';
import type { PreviewViewer } from './fallback/viewer';
import { CENTRE_ID, type MapContent, type MapModule } from './stage/map-contract';
import { chosenConcept } from './map/choice';
import { CardLayer, type CardItem } from './ui/card';
import { Toast } from './ui/toast';

type View = 'landing' | 'starting' | 'ar' | 'room' | 'preview';

interface NavState {
  view: 'ar' | 'room' | 'preview';
  card?: string;
}

const SCAN_HELP_AFTER_MS = 15_000; // offer the no-camera view if the sheet is not found by then
const ZOOM_HINT_MS = 5000; // the gestures hint shows this long after the sheet is first found, or until the first gesture
const ROOM_HELP_AFTER_MS = 12_000; // the room view offers the 3D view if the room is not tracked by then
const ROOM_HINT_MS = 6000; // the room view's gestures hint shows this long after the copy is first placed, or until the first gesture

const fallbackMessages: Record<ArProblem, string> = {
  denied: 'Camera access is off, so here it is without the camera. To use AR, allow the camera for this site, then tap Use camera.',
  'no-camera': 'No camera could be opened, so here it is without one.',
  unsupported: 'This browser cannot use the camera here, so here it is without the camera.',
  engine: 'AR could not start on this device, so here it is without the camera.',
  'no-room': 'This device cannot track the room, so here it is without the camera.',
};

/** Why the room view could not open, as the reader lands in the 3D view instead. */
const roomMessages: Record<ArProblem | 'motion', string> = {
  motion: 'Placing it in your room needs motion access, so here it is in 3D instead.',
  'no-room': 'This device cannot track the room, so here it is in 3D instead.',
  denied: 'Camera access is off, so here it is in 3D instead. To place it in your room, allow the camera for this site, then close this view and try again.',
  'no-camera': 'No camera could be opened, so here it is in 3D instead.',
  unsupported: 'This browser cannot use the camera here, so here it is in 3D instead.',
  engine: 'AR could not start on this device, so here it is in 3D instead.',
};

/** The website view (the default look): its project cards open, and a finger scrolls its page. */
const SITE_VIEW = chosenConcept() === 'site';

/** The room view's hint, for each of its states. */
const ROOM_HINTS: Record<PlaceUi, string> = {
  wait: 'Move your phone slowly to scan the room',
  aim: 'Aim at a wall or open space, then hold still',
  placed: SITE_VIEW ? 'Tap a project · drag to scroll · hold a screen to move it' : 'Tap to read · hold to move · pinch to resize',
  drag: 'Drag to move it, let go to drop it',
  lost: 'Move your phone slowly to find the room again',
};

/** The hints over the camera view and the no-camera view. */
const HINTS = SITE_VIEW
  ? {
      ar: 'Tap a project · drag to scroll · hold a screen to move it',
      touch: 'Tap a project · drag to scroll · hold a screen to move it',
      mouse: 'Click a project · scroll the page · hold a screen to move it',
      phone: 'Move your phone to look around · tap a project',
    }
  : {
      ar: 'Tap to read · drag to turn · pinch to zoom',
      touch: 'Tap to read · drag to turn · pinch to zoom',
      mouse: 'Click to read · drag to turn · scroll to zoom',
      phone: 'Move your phone to look around · tap to read',
    };

function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`#${id} is missing from index.html`);
  return element as T;
}

function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function navState(): NavState | null {
  const state: unknown = history.state;
  return state && typeof state === 'object' && 'view' in state ? (state as NavState) : null;
}

export class App {
  private readonly stage = byId<HTMLDivElement>('stage');
  private readonly status = byId<HTMLParagraphElement>('status');
  private readonly landingNote = byId<HTMLParagraphElement>('landing-note');
  private readonly dragHint = byId<HTMLParagraphElement>('drag-hint');
  private readonly roomHint = byId<HTMLParagraphElement>('room-hint');
  private readonly placeHere = byId<HTMLButtonElement>('place-here');
  /** This device can probably track the room, so the landing offers the room view (room-support.ts). */
  private readonly room = roomLikely();
  /** The gestures hint as the page starts; the no-camera view changes it while the phone turns the view. */
  private dragHintText = '';
  private content: MapContent = placeholderContent;
  /** Card text by id; empty until there is approved text (or, on the dev server, private drafts). */
  private cardText: Partial<Record<string, string>> = {};
  /** Resolves once the content is known: at once in production, after private/content.ts on the dev server. */
  private readonly contentReady: Promise<void>;
  private readonly cards: CardLayer;
  private readonly toast = new Toast(byId('toast'));

  private view: View = 'landing';
  /** Goes up whenever the view changes, so late results from an abandoned start are ignored. */
  private generation = 0;
  private session: ArView | null = null;
  private viewer: PreviewViewer | null = null;
  private map: MapModule | null = null;
  private pointer: { x: number; y: number } | null = null;
  private scanHelpTimer = 0;
  private zoomHintTimer = 0;
  /** The pinch hint has been shown in this AR view. */
  private zoomHinted = false;
  private roomHelpTimer = 0;
  private roomHintTimer = 0;
  /** In this room view: the 12 s help timer has started, and the gestures hint has been shown. */
  private roomHelpStarted = false;
  private roomHinted = false;

  constructor() {
    this.contentReady = loadLocalContent().then((local) => {
      if (!local) return;
      this.content = local.map;
      this.cardText = local.cards;
    });
    this.cards = new CardLayer(
      { onRequestClose: () => this.requestCloseCard(), onBrowse: (step) => this.browse(step) },
      prefersReducedMotion(),
    );
    byId('start-ar').addEventListener('click', () => void this.openAr());
    // The no-camera view turns as the phone moves; iPhones ask for that only from inside a tap.
    const openPreview = (): void => {
      void askMotion();
      void this.openPreview();
    };
    // The room view needs the motion sensors too, asked for inside the tap before anything waits.
    const openRoom = (): void => void this.openRoom(askMotion());
    if (this.room) {
      // A phone that can track the room: "Start AR" for the printed CV, the room view for everyone else,
      // and the 3D view as a quiet link. Computers keep "Start AR" and "View without camera".
      byId('open-room').hidden = false;
      byId('open-3d').hidden = false;
      byId('open-preview').hidden = true;
      byId('scan-preview').textContent = "Can't find it? Place it in your room";
    }
    byId('open-preview').addEventListener('click', openPreview);
    byId('open-room').addEventListener('click', openRoom);
    byId('open-3d').addEventListener('click', openPreview);
    byId('room-3d').addEventListener('click', openPreview);
    byId('use-camera').addEventListener('click', () => void this.openAr());
    byId('scan-preview').addEventListener('click', () => (this.room ? openRoom() : openPreview()));
    this.placeHere.addEventListener('click', () => this.session?.place?.());
    byId('move-it').addEventListener('click', () => this.session?.move?.());
    byId('close-view').addEventListener('click', () => this.requestLanding());
    // The no-camera view zooms with a pinch on a touch screen, and with the wheel or a trackpad pinch on a computer.
    byId('zoom-hint').textContent = HINTS.ar;
    this.dragHint.textContent = window.matchMedia('(pointer: coarse)').matches ? HINTS.touch : HINTS.mouse;
    this.dragHintText = this.dragHint.textContent ?? '';
    // Remember where taps start, so a card can grow out of the tapped point.
    this.stage.addEventListener('pointerdown', (event) => (this.pointer = { x: event.clientX, y: event.clientY }), {
      capture: true,
    });
    window.addEventListener('popstate', this.handlePopState);
    if (debug) this.startDebugPanel();
  }

  start(): void {
    // A reload inside a view comes back to the landing card; the camera always needs a fresh tap.
    if (navState()) history.replaceState(null, '');
    if (new URLSearchParams(location.search).has('preview')) {
      void this.openPreview();
      return;
    }
    // Once the landing card has painted, fetch three.js, the tracking engine, the map and the tracking
    // file, so Start AR feels instant.
    requestAnimationFrame(() => {
      window.setTimeout(() => {
        const engine =
          config.engine === 'mindar'
            ? import('./ar/session').then((module) => module.loadTarget())
            : import('./ar/session-xr').then((module) => module.loadEngine());
        engine.catch((error: unknown) => console.warn('[preload]', error));
        import('./map').catch((error: unknown) => console.warn('[preload]', error));
      }, 0);
    });
  }

  // --- views ---

  private async openAr(): Promise<void> {
    if (this.view === 'starting' || this.view === 'ar') return;
    // iPhones ask for the motion sensors only from inside a tap, so this comes before anything waits.
    const motion = config.engine === 'xr8' && config.worldTracking ? askMotion() : Promise.resolve(false);
    const generation = this.enterView('starting');
    this.status.textContent = 'Opening the camera…';
    try {
      await this.startAr(generation, config.engine, motion, 'cv');
    } catch (error) {
      if (generation !== this.generation) return;
      let problem = (error as { problem?: ArProblem } | null)?.problem ?? 'engine';
      console.error('[AR]', error);
      if (config.engine === 'xr8' && problem === 'engine') {
        // The 8th Wall engine would not start on this phone: the MindAR view is better than none.
        this.session?.stop();
        this.session = null;
        this.map = null;
        this.stage.replaceChildren();
        try {
          await this.startAr(generation, 'mindar', motion, 'cv');
          return;
        } catch (second) {
          if (generation !== this.generation) return;
          console.error('[AR] MindAR', second);
          problem = (second as { problem?: ArProblem } | null)?.problem ?? 'engine';
        }
      }
      void this.openPreview(fallbackMessages[problem]);
    }
  }

  /**
   * The room view: the reader places the copy in the room, no printed CV needed. Whatever stops it, the
   * reader lands in the 3D view with a short note why; it never tries MindAR, which needs the printed CV.
   * motion: askMotion(), asked for inside the tap.
   */
  private async openRoom(motion: Promise<boolean>): Promise<void> {
    if (this.view === 'starting' || this.view === 'room') return; // from the CV view is fine (its "Can't find it?" link)
    const generation = this.enterView('starting', 'room');
    this.status.textContent = 'Opening the camera…';
    const allowed = await motion;
    if (generation !== this.generation) return;
    if (!allowed) {
      void this.openPreview(roomMessages.motion);
      return;
    }
    try {
      await this.startAr(generation, 'xr8', Promise.resolve(true), 'room');
    } catch (error) {
      if (generation !== this.generation) return;
      console.error('[room]', error);
      const problem = (error as { problem?: ArProblem } | null)?.problem ?? 'engine';
      void this.openPreview(roomMessages[problem]);
    }
  }

  /** Makes and starts the AR view on one engine, with its map. Rejects with an ArStartError. */
  private async startAr(generation: number, engine: 'xr8' | 'mindar', motion: Promise<boolean>, mode: 'cv' | 'room'): Promise<void> {
    const session = engine === 'mindar' ? await this.makeMindAr(generation) : await this.makeXr(generation, motion, mode);
    if (!session || generation !== this.generation) return;
    this.session = session;
    await session.start();
    if (generation !== this.generation) return;
    if (!this.map) {
      // The 8th Wall engine makes its renderer as it starts, so its map comes now.
      const { createMap } = await import('./map');
      const renderer = session.renderer;
      if (!renderer) throw new Error('The AR view has no renderer.');
      const map = await createMap({ mode: 'ar', renderer, content: this.content, reducedMotion: prefersReducedMotion() });
      if (generation !== this.generation) {
        map.dispose();
        return;
      }
      session.attach(map);
      this.map = map;
    }
    if (mode === 'room') {
      this.setView('room');
      this.setPlace(session.placeState ?? 'wait');
    } else {
      this.setView('ar');
      this.setTracking(session.showing);
    }
  }

  /** The MindAR view (?engine=mindar), with its map attached before it starts. */
  private async makeMindAr(generation: number): Promise<ArView | null> {
    const [{ ArSession, loadTarget }, { createMap }] = await Promise.all([
      import('./ar/session'),
      import('./map'),
      this.contentReady,
    ]);
    const targetSrc = await loadTarget();
    if (generation !== this.generation) return null;
    const session = new ArSession(this.stage, targetSrc, this.arEvents(generation, 'cv'));
    this.session = session;
    const map = await createMap({
      mode: 'ar',
      renderer: session.renderer,
      content: this.content,
      reducedMotion: prefersReducedMotion(),
    });
    if (generation !== this.generation) {
      map.dispose();
      return null;
    }
    session.attach(map);
    this.map = map;
    return session;
  }

  /** The 8th Wall view: its map is made once it has started (startAr). */
  private async makeXr(generation: number, motion: Promise<boolean>, mode: 'cv' | 'room'): Promise<ArView | null> {
    const [{ XrSession }, , motionAllowed] = await Promise.all([
      import('./ar/session-xr'),
      this.contentReady,
      motion,
      import('./map'), // fetched alongside, used once the view has started
    ]);
    if (generation !== this.generation) return null;
    return new XrSession(this.stage, this.arEvents(generation, mode), { motion: motionAllowed, mode });
  }

  private async openPreview(message?: string): Promise<void> {
    if (this.view === 'preview') return;
    const generation = this.enterView('preview');
    if (message) this.toast.show(message, 9000);
    try {
      const [{ PreviewViewer }, { createMap }] = await Promise.all([
        import('./fallback/viewer'),
        import('./map'),
        this.contentReady,
      ]);
      if (generation !== this.generation) return;
      const viewer = new PreviewViewer(
        this.stage,
        {
          onTap: (id) => {
            if (generation === this.generation && id) this.handleTap(id);
          },
          onFirstDrag: () => {
            document.body.dataset.dragged = 'yes';
          },
          onPhoneLook: () => {
            if (generation === this.generation) this.dragHint.textContent = HINTS.phone;
          },
        },
        prefersReducedMotion(),
      );
      this.viewer = viewer;
      const map = await createMap({
        mode: 'preview',
        renderer: viewer.renderer,
        content: this.content,
        reducedMotion: prefersReducedMotion(),
      });
      if (generation !== this.generation) {
        map.dispose();
        return;
      }
      viewer.attach(map);
      this.map = map;
      viewer.start();
    } catch (error) {
      if (generation !== this.generation) return;
      console.error('[preview]', error);
      this.goLanding();
      history.replaceState(null, '');
      this.landingNote.textContent = 'This device cannot show 3D graphics, so the 3D view cannot open here.';
      this.landingNote.hidden = false;
    }
  }

  /** Leaves the current view and enters a new one. Returns the new generation. nav: the view its history entry names. */
  private enterView(view: 'starting' | 'preview', nav: NavState['view'] = view === 'preview' ? 'preview' : 'ar'): number {
    const fromLanding = this.view === 'landing';
    this.teardown();
    this.generation += 1;
    this.setView(view);
    this.landingNote.hidden = true;
    const state: NavState = { view: nav };
    if (fromLanding) history.pushState(state, '');
    else history.replaceState(state, '');
    return this.generation;
  }

  /** The X button: back to the landing card, through the history entry the view added. */
  private requestLanding(): void {
    if (navState()) history.back(); // handlePopState does the rest
    else this.goLanding();
  }

  private goLanding(): void {
    this.teardown();
    this.generation += 1;
    this.setView('landing');
  }

  private teardown(): void {
    this.cards.closeNow();
    window.clearTimeout(this.scanHelpTimer);
    this.endZoomHint();
    this.zoomHinted = false;
    window.clearTimeout(this.roomHelpTimer);
    window.clearTimeout(this.roomHintTimer);
    this.roomHelpTimer = 0;
    this.roomHelpStarted = false;
    this.roomHinted = false;
    this.session?.stop(); // also disposes the map
    this.session = null;
    this.viewer?.stop();
    this.viewer = null;
    this.map = null;
    this.stage.replaceChildren();
    delete document.body.dataset.tracking;
    delete document.body.dataset.scanHelp;
    delete document.body.dataset.dragged;
    delete document.body.dataset.place;
    delete document.body.dataset.roomHelp;
    delete document.body.dataset.roomHint;
    this.placeHere.style.removeProperty('--progress');
    this.dragHint.textContent = this.dragHintText;
  }

  private setView(view: View): void {
    this.view = view;
    document.body.dataset.mode = view;
  }

  private arEvents(generation: number, mode: 'cv' | 'room'): ArEvents {
    const live = (): boolean => generation === this.generation;
    const cv = mode === 'cv';
    return {
      onCameraOpen: () => {
        if (live()) this.status.textContent = 'Getting ready…';
      },
      onCameraEnded: () => {
        if (!live()) return;
        this.goLanding();
        history.replaceState(null, '');
        this.toast.show(cv ? 'The camera stopped. Tap Start AR to try again.' : 'The camera stopped. Tap Place it in your room to try again.');
      },
      onFound: () => {
        if (live() && cv) this.setTracking(true);
      },
      onLost: () => {
        if (live() && cv) this.setTracking(false);
      },
      onTap: (id) => {
        if (!live()) return;
        this.endRoomHint();
        if (id) this.handleTap(id);
      },
      onZoom: () => {
        if (!live()) return;
        this.endZoomHint();
        this.endRoomHint();
      },
      onDrag: () => {
        if (!live()) return;
        this.endZoomHint();
        this.endRoomHint();
      },
      onPlace: (state) => {
        if (live()) this.setPlace(state);
      },
      onPlaceProgress: (share) => {
        if (live()) this.placeHere.style.setProperty('--progress', share.toFixed(3));
      },
    };
  }

  /**
   * The room view's state: its hint, its buttons (by data-place in app.css), the link to the 3D view if the
   * room is still not tracked after 12 s, and the gestures hint for 6 s after the copy is first placed.
   */
  private setPlace(state: PlaceUi): void {
    document.body.dataset.place = state;
    this.roomHint.textContent = ROOM_HINTS[state];
    if (state === 'wait' && !this.roomHelpStarted) {
      this.roomHelpStarted = true;
      this.roomHelpTimer = window.setTimeout(() => (document.body.dataset.roomHelp = 'yes'), ROOM_HELP_AFTER_MS);
    } else if (state !== 'wait') {
      window.clearTimeout(this.roomHelpTimer); // tracked in time: the link never shows in this view
    }
    if (state === 'placed' && !this.roomHinted) {
      this.roomHinted = true;
      this.roomHintTimer = window.setTimeout(() => this.endRoomHint(), ROOM_HINT_MS);
    }
  }

  /** The room view's gestures hint has been read: it stays away for later placings in this view. */
  private endRoomHint(): void {
    if (!this.roomHinted) return;
    window.clearTimeout(this.roomHintTimer);
    document.body.dataset.roomHint = 'off';
  }

  /** Shows or hides the scanning hint; the first time the sheet is found, shows the pinch hint for a moment. */
  private setTracking(found: boolean): void {
    document.body.dataset.tracking = found ? 'yes' : 'no';
    window.clearTimeout(this.scanHelpTimer);
    document.body.dataset.scanHelp = 'no';
    if (!found) {
      this.scanHelpTimer = window.setTimeout(() => (document.body.dataset.scanHelp = 'yes'), SCAN_HELP_AFTER_MS);
    } else if (!this.zoomHinted) {
      this.zoomHinted = true;
      document.body.dataset.zoomHint = 'yes';
      this.zoomHintTimer = window.setTimeout(() => this.endZoomHint(), ZOOM_HINT_MS);
    }
  }

  private endZoomHint(): void {
    window.clearTimeout(this.zoomHintTimer);
    delete document.body.dataset.zoomHint;
  }

  // --- cards ---

  /** A tap on the map: the map may handle it itself (a part, or back to the parts), else it opens a card. */
  private handleTap(id: string): void {
    if (this.map?.tap?.(id)) {
      if (this.cards.current !== null) this.requestCloseCard();
      return;
    }
    this.openCard(id);
  }

  private openCard(id: string): void {
    const item = this.cardItem(id);
    const view = this.view === 'preview' ? 'preview' : this.view === 'room' ? 'room' : 'ar';
    if (!item) return;
    const wasOpen = this.cards.current !== null;
    this.cards.open(item, this.pointer, this.positionOf(id));
    this.map?.focus(id);
    const state: NavState = { view, card: id };
    if (wasOpen) history.replaceState(state, '');
    else history.pushState(state, '');
  }

  private requestCloseCard(): void {
    if (navState()?.card) history.back(); // handlePopState closes it
    else this.closeCard();
  }

  private closeCard(): void {
    this.cards.close();
    this.map?.focus(null);
  }

  private browse(step: -1 | 1): void {
    const current = this.cards.current;
    const index = this.content.nodes.findIndex((node) => node.id === current);
    const next = index >= 0 ? this.content.nodes[index + step] : undefined;
    const item = next ? this.cardItem(next.id) : null;
    if (!next || !item) return;
    this.cards.show(item, this.positionOf(next.id));
    this.map?.focus(next.id);
    const state = navState();
    if (state) history.replaceState({ ...state, card: next.id } satisfies NavState, '');
  }

  /** The card for a node or the photo. Placeholder text until the real content is written. */
  private cardItem(id: string): CardItem | null {
    if (id === CENTRE_ID) {
      const body = this.cardText[id] ?? 'A short introduction comes later.';
      return { id, eyebrow: 'About me', title: this.content.centre.label, body };
    }
    const node = this.content.nodes.find((candidate) => candidate.id === id);
    if (!node) return null;
    const part = node.part ? this.content.parts?.find((candidate) => candidate.id === node.part) : undefined;
    const body = this.cardText[id] ?? 'Details for this item come later.';
    return { id, eyebrow: part?.label ?? categoryNames[node.category], title: node.label, body };
  }

  private positionOf(id: string): { index: number; total: number } | null {
    const index = this.content.nodes.findIndex((node) => node.id === id);
    return index < 0 ? null : { index, total: this.content.nodes.length };
  }

  private readonly handlePopState = (): void => {
    const state = navState();
    if (this.cards.current !== null && !state?.card) this.closeCard();
    if (this.view !== 'landing' && !state) this.goLanding();
  };

  // --- ?debug ---

  private startDebugPanel(): void {
    const panel = byId<HTMLParagraphElement>('debug-panel');
    panel.hidden = false;
    const settings =
      config.engine === 'mindar'
        ? `mindar · mincf ${config.tracking.filterMinCF} · beta ${config.tracking.filterBeta} · ` +
          `hold ${config.steady ? (config.steady.stillAfter !== null ? 'still' : `follow ${(config.steady.move / 0.05).toFixed(1)}`) : `off, smooth ${config.followRate}`} · ` +
          `face ${config.followStrength}`
        : `8th wall · room tracking ${config.worldTracking ? 'on' : 'off'} · anchor ${(config.anchor.move / 0.06).toFixed(1)}`;
    let frames = 0;
    let since = performance.now();
    const tick = (now: number): void => {
      frames += 1;
      if (now - since >= 500) {
        const fps = Math.round((frames * 1000) / (now - since));
        frames = 0;
        since = now;
        const renderer = this.session?.renderer ?? this.viewer?.renderer ?? null;
        const calls = renderer ? renderer.info.render.calls : 0;
        const tracking = this.session ? (this.session.tracking ? `yes, ${this.session.steadyState}` : 'no') : '-';
        const scale = (this.session?.mapScale ?? config.mapScale).toFixed(2);
        const camera = this.session?.cameraSize ? ` · camera ${this.session.cameraSize}` : '';
        const room = this.view === 'room' ? ' · room' : '';
        panel.textContent = `${this.view} · ${fps} fps · ${calls} draw calls · tracking ${tracking} · size ${scale}${camera}\n${settings}${room}`;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
}
