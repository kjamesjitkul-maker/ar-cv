// The website view's material: pictures of James's digital CV (https://kjamesjitkul-maker.github.io/) and
// where every card, link and button sits on them. All of it comes from tools/site/capture.mjs
// (npm run site), which opens the real site in a hidden Chrome. Pictures load only when they are needed.

import * as THREE from 'three';
import site from '../../assets/site/site.json';

/** [x, y, width, height] in the part's CSS px, from its top-left corner. */
export type Rect = [number, number, number, number];

/**
 * What a link does. "p:<project>" opens a project, "y:<px>" scrolls the page there, "url:<address>" opens
 * another site, "thumb:<n>" shows that screenshot in the project's gallery, "x" closes the window it is on
 * (the X in a project window's top strip, drawn by the map, not captured).
 */
export interface Link {
  r: Rect;
  go: string;
}

export interface Tile {
  file: string;
  /** Top and height in the part's CSS px. */
  y: number;
  h: number;
}

export interface Part {
  /** CSS px. */
  width: number;
  height: number;
  /** Picture px per CSS px. */
  scale: number;
  /** The bar pinned at the top (the page's sticky top bar); height 0 and no file for none (a project). */
  bar: { file: string; height: number; links: Link[] };
  tiles: Tile[];
  links: Link[];
  /** The gallery's box and one picture per screenshot (null for the first: the tiles already show it). */
  gallery?: { r: Rect; files: (string | null)[] } | null;
}

export interface Project extends Part {
  title: string;
}

export const PAGE = site.page as Part;
export const ORDER = site.order as string[];
export const PROJECTS = site.projects as unknown as Record<string, Project>;
/** Relative links on the site resolve against this. */
export const SITE_URL = site.base;

const urls = import.meta.glob('../../assets/site/*.jpg', { query: '?url', import: 'default', eager: true }) as Record<
  string,
  string
>;

function urlOf(file: string): string {
  const url = urls[`../../assets/site/${file}`];
  if (!url) throw new Error(`[site] missing picture ${file}`);
  return url;
}

// One texture object per picture for the page's lifetime: each view's renderer uploads its own copy, and
// Panel.release() frees only that copy, so going back to a picture needs no new download.
const textures = new Map<string, Promise<THREE.Texture>>();

/** Loads a picture once, as a texture whose stored sRGB values the panel shader draws as they are. */
export function loadPicture(file: string): Promise<THREE.Texture> {
  let request = textures.get(file);
  if (!request) {
    const attempt = new THREE.TextureLoader().loadAsync(urlOf(file)).then((texture) => {
      texture.colorSpace = THREE.NoColorSpace;
      texture.minFilter = THREE.LinearMipmapLinearFilter;
      texture.magFilter = THREE.LinearFilter;
      texture.generateMipmaps = true;
      texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
      return texture;
    });
    attempt.catch(() => {
      if (textures.get(file) === attempt) textures.delete(file); // let a later try load it again
    });
    textures.set(file, attempt);
    request = attempt;
  }
  return request;
}

/** The website's address bar text. */
export const SITE_HOST = new URL(SITE_URL).host;
