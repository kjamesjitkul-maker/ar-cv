// ?fakecam (npm run dev only): replaces the camera with a simulated phone filming
// the printed sheet on a desk, so the whole AR flow can be tested on a computer.
// The 16 s loop starts off the sheet, pans onto it (found, grow-in), circles it
// slowly with a little hand shake, pans away (lost, fade-out) and comes back
// (found again). ?fakecam=screen films the CV open on a laptop screen instead,
// standing upright, from about 40 cm in front of it.
// ?fakecam=denied and ?fakecam=none simulate a refused or missing camera.
// Like a phone, it films at the size the app asks for (config.camera, 1280 x 720 by default), upright
// when the page is upright, as iOS does, and sees about 65 degrees along the picture's long side.
// Never part of the production build: main.ts loads it only when import.meta.env.DEV.

import * as THREE from 'three';
import sheetUrl from '../assets/sheet/sheet.png?url';

/** The picture's size when the app asks for none (MindAR alone asks for none). */
const DEFAULT_SIZE = { width: 640, height: 480 };
/** A phone's main camera sees about this much along the long side of a 16:9 picture, in degrees. */
const LONG_SIDE_FOV = 65;
const FPS = 30;
const LOOP_SECONDS = 16;
const SHEET_WIDTH = 0.21; // metres
const SHEET_HEIGHT = 0.297;

const ON_SHEET = new THREE.Vector3(0, 0, 0);
const OFF_SHEET = new THREE.Vector3(0.5, 0, 0.08);

/** ?fakecam=screen: a PDF viewer showing the whole page on a 14-inch laptop, its middle this high above the desk. */
const SCREEN_PAGE_HEIGHT = 0.19;
const SCREEN_MIDDLE = 0.2;
const ON_SCREEN = new THREE.Vector3(0, SCREEN_MIDDLE, 0);
const OFF_SCREEN = new THREE.Vector3(0.42, SCREEN_MIDDLE - 0.05, 0.05);

const smoothstep = (x: number): number => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};

/** How far the camera's aim is towards the sheet (1) or the empty desk (0) at loop time t. */
function onSheet(t: number): number {
  if (t < 2) return 0;
  if (t < 3.5) return smoothstep((t - 2) / 1.5);
  if (t < 10) return 1;
  if (t < 10.8) return 1 - smoothstep((t - 10) / 0.8); // a quick pan away
  if (t < 12.6) return 0;
  if (t < 13.5) return smoothstep((t - 12.6) / 0.9);
  if (t < 15.2) return 1;
  return 1 - smoothstep((t - 15.2) / 0.8);
}

function deskTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const g = canvas.getContext('2d');
  if (g) {
    g.fillStyle = '#6b4a32';
    g.fillRect(0, 0, 512, 512);
    let seed = 7;
    const random = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 260; i += 1) {
      const y = random() * 512;
      g.strokeStyle = `rgba(${random() < 0.5 ? '40,24,14' : '150,110,80'},${0.08 + random() * 0.18})`;
      g.lineWidth = 1 + random() * 3;
      g.beginPath();
      g.moveTo(0, y);
      g.bezierCurveTo(170, y + (random() - 0.5) * 30, 340, y + (random() - 0.5) * 30, 512, y + (random() - 0.5) * 20);
      g.stroke();
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(3, 3);
  return texture;
}

class Studio {
  private readonly canvas = document.createElement('canvas');
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly tracks: MediaStreamTrack[] = [];
  private readonly aim = new THREE.Vector3();
  private timer = 0;
  private readonly startedAt = performance.now();
  private readonly screen: boolean;

  constructor(screen: boolean, width: number, height: number) {
    this.screen = screen;
    // The vertical field of view that gives LONG_SIDE_FOV along the long side.
    const long = Math.tan(THREE.MathUtils.degToRad(LONG_SIDE_FOV / 2));
    const vertical = height >= width ? long : (long * height) / width;
    this.camera = new THREE.PerspectiveCamera(THREE.MathUtils.radToDeg(2 * Math.atan(vertical)), width / height, 0.01, 10);
    this.canvas.width = width;
    this.canvas.height = height;
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(width, height, false);
    this.scene.background = new THREE.Color(0x2a2420);

    const desk = new THREE.Mesh(new THREE.PlaneGeometry(3, 3), new THREE.MeshBasicMaterial({ map: deskTexture() }));
    desk.rotation.x = -Math.PI / 2;
    desk.position.y = -0.0005;
    const sheetTexture = new THREE.TextureLoader().load(sheetUrl);
    sheetTexture.colorSpace = THREE.SRGBColorSpace;
    sheetTexture.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    if (screen) {
      // The page fills the screen's height; the viewer's grey shows either side, in a black bezel.
      const height = SCREEN_PAGE_HEIGHT;
      const page = new THREE.Mesh(
        new THREE.PlaneGeometry((height * SHEET_WIDTH) / SHEET_HEIGHT, height),
        new THREE.MeshBasicMaterial({ map: sheetTexture, color: 0xf6f6f6 }),
      );
      const viewer = new THREE.Mesh(new THREE.PlaneGeometry(0.3, height + 0.006), new THREE.MeshBasicMaterial({ color: 0x404044 }));
      const bezel = new THREE.Mesh(new THREE.PlaneGeometry(0.318, height + 0.024), new THREE.MeshBasicMaterial({ color: 0x0b0b0d }));
      page.position.set(0, SCREEN_MIDDLE, 0);
      viewer.position.set(0, SCREEN_MIDDLE, -0.0008);
      bezel.position.set(0, SCREEN_MIDDLE, -0.0016);
      this.scene.add(desk, bezel, viewer, page);
      return;
    }
    const sheet = new THREE.Mesh(
      new THREE.PlaneGeometry(SHEET_WIDTH, SHEET_HEIGHT),
      new THREE.MeshBasicMaterial({ map: sheetTexture, color: 0xe8e8e8 }),
    );
    sheet.rotation.x = -Math.PI / 2; // lying flat, its top edge away from the reader (-Z)
    this.scene.add(desk, sheet);
  }

  /** A new stream for each getUserMedia call; the scene renders while any of them is live. */
  stream(): MediaStream {
    const stream = this.canvas.captureStream(FPS);
    this.tracks.push(...stream.getVideoTracks());
    if (!this.timer) this.timer = window.setInterval(this.frame, 1000 / FPS);
    this.frame();
    return stream;
  }

  private readonly frame = (): void => {
    if (!this.tracks.some((track) => track.readyState === 'live')) {
      window.clearInterval(this.timer);
      this.timer = 0;
      this.tracks.length = 0;
      return;
    }
    const seconds = (performance.now() - this.startedAt) / 1000;
    const t = seconds % LOOP_SECONDS;
    const k = onSheet(t);
    if (this.screen) {
      // Held about 40 cm in front of the screen, near its height, swaying a little.
      this.aim.lerpVectors(OFF_SCREEN, ON_SCREEN, k);
      const azimuth = THREE.MathUtils.degToRad(20) * Math.sin((seconds * Math.PI * 2) / 13) * k;
      const elevation = THREE.MathUtils.degToRad(6 + 4 * Math.sin(seconds * 0.7));
      const distance = 0.4 + 0.04 * Math.sin(seconds * 0.5);
      this.camera.position.set(
        this.aim.x + distance * Math.cos(elevation) * Math.sin(azimuth) + 0.002 * Math.sin(seconds * 11.3),
        this.aim.y + distance * Math.sin(elevation) + 0.002 * Math.sin(seconds * 9.1),
        this.aim.z + distance * Math.cos(elevation) * Math.cos(azimuth),
      );
      this.camera.lookAt(this.aim);
      this.renderer.render(this.scene, this.camera);
      return;
    }
    this.aim.lerpVectors(OFF_SHEET, ON_SHEET, k);
    // A slow half-circle around the sheet while on it, plus a little hand shake.
    const azimuth = THREE.MathUtils.degToRad(28) * Math.sin((seconds * Math.PI * 2) / 13) * k;
    const elevation = THREE.MathUtils.degToRad(58 + 6 * Math.sin(seconds * 0.7));
    const distance = 0.4 + 0.04 * Math.sin(seconds * 0.5);
    const shake = 0.002;
    this.camera.position.set(
      this.aim.x + distance * Math.cos(elevation) * Math.sin(azimuth) + shake * Math.sin(seconds * 11.3),
      this.aim.y + distance * Math.sin(elevation) + shake * Math.sin(seconds * 9.1),
      this.aim.z + distance * Math.cos(elevation) * Math.cos(azimuth) + shake * Math.sin(seconds * 13.7),
    );
    this.camera.lookAt(this.aim);
    this.renderer.render(this.scene, this.camera);
  };
}

/** The size a phone would film at: the ideal size asked for, turned upright when the page is upright. */
function pictureSize(video: boolean | MediaTrackConstraints): [number, number] {
  const ideal = (value: ConstrainULong | undefined, fallback: number): number =>
    typeof value === 'number' ? value : (value?.ideal ?? value?.exact ?? fallback);
  const asked = typeof video === 'object' ? video : {};
  const width = ideal(asked.width, DEFAULT_SIZE.width);
  const height = ideal(asked.height, DEFAULT_SIZE.height);
  const upright = window.innerHeight > window.innerWidth;
  return upright === height > width ? [width, height] : [height, width];
}

export function installFakeCamera(mode: string): void {
  const media = navigator.mediaDevices as MediaDevices | undefined;
  if (!media) {
    console.warn('[fakecam] navigator.mediaDevices is missing (is the page served over HTTPS or localhost?)');
    return;
  }
  let studio: Studio | null = null;
  media.getUserMedia = async (constraints?: MediaStreamConstraints): Promise<MediaStream> => {
    await new Promise((resolve) => window.setTimeout(resolve, 400)); // a real camera takes a moment too
    if (mode === 'denied') throw new DOMException('Permission denied (simulated)', 'NotAllowedError');
    if (mode === 'none') throw new DOMException('Requested device not found (simulated)', 'NotFoundError');
    if (!constraints?.video) throw new DOMException('Only video is simulated', 'NotSupportedError');
    studio ??= new Studio(mode === 'screen', ...pictureSize(constraints.video));
    return studio.stream();
  };
  console.info(`[fakecam] simulated camera installed${mode ? ` (${mode})` : ''}`);
}
