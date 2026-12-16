// The 3D CV's materials. The page picture is sampled as stored (sRGB values, not decoded) and the result
// is written out as it is, so the copy has exactly the page's colours and blends like a web page does.
//
// Every quad works in page units (the page is 1 wide, centred on 0, +y to its top edge): uCentre is the
// quad's centre on the page, so a vertex's place on the page, and with it its spot in the picture, is
// uCentre + position.xy. Shadow quads are larger than their piece and are trimmed in the shader.

import * as THREE from 'three';
import { PAGE_ASPECT, type PieceKind } from './assets';

/** paper: the CV as printed. holo: glowing cyan ink on dark glass. */
export type Style = 'paper' | 'holo';

/** How each kind of piece is drawn: 0 a paper card, 1 ink only (floating type), 2 the round photo. */
const MODE: Record<PieceKind, number> = { block: 0, name: 1, title: 1, heading: 1, photo: 2 };
const CARD = 0;

const PAPER = new THREE.Color(0.975, 0.975, 0.97); // a touch below white, so the copy sits in a camera picture
const HOLO_INK = new THREE.Color(0.55, 0.95, 1.0);
const HOLO_PANEL = new THREE.Color(0.02, 0.08, 0.13);

/** Corner radius of the paper cards, page units (about 2 mm on A4). */
const CORNER = 0.01;

const COMMON = /* glsl */ `
  float roundBox(vec2 p, vec2 halfSize, float radius) {
    vec2 q = abs(p) - halfSize + radius;
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - radius;
  }
  // How far a colour is from white, and the ink that would give it over white paper.
  float inkAmount(vec3 c) { return 1.0 - min(min(c.r, c.g), c.b); }
  vec3 inkColour(vec3 c, float a) { return a > 0.004 ? clamp((c - (1.0 - a)) / a, 0.0, 1.0) : vec3(0.0); }
`;

const VERTEX = /* glsl */ `
  uniform vec2 uCentre;
  uniform float uAspect;
  varying vec2 vLocal;
  varying vec2 vUv;
  varying float vShade;
  void main() {
    vLocal = position.xy;
    vec2 page = uCentre + position.xy;
    vUv = vec2(0.5 + page.x, 0.5 + page.y / uAspect);
    // Pieces turned away from a light above the viewer's left shoulder are a little darker.
    vec3 normal = normalize(normalMatrix * vec3(0.0, 0.0, 1.0));
    vShade = 0.86 + 0.14 * max(dot(normal, normalize(vec3(-0.35, 0.45, 1.0))), 0.0);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const PIECE_FRAGMENT = /* glsl */ `
  uniform sampler2D uMap;
  uniform float uMode;
  uniform vec2 uHalf;
  uniform float uOpacity;
  uniform float uGlow;
  uniform float uHolo;
  uniform float uTime;
  uniform vec3 uPaper;
  uniform vec3 uHoloInk;
  uniform vec3 uHoloPanel;
  varying vec2 vLocal;
  varying vec2 vUv;
  varying float vShade;
  ${COMMON}
  void main() {
    vec3 tex = texture2D(uMap, vUv).rgb;
    float ink = inkAmount(tex);
    vec3 colour;
    float alpha;
    if (uMode < 0.5) {
      // A paper card: the page as printed, with rounded corners and a fine darker edge.
      float d = roundBox(vLocal, uHalf, ${CORNER.toFixed(4)});
      float w = max(fwidth(d), 1e-5);
      alpha = 1.0 - smoothstep(-w, w, d);
      float edge = 1.0 - smoothstep(0.0, 1.6 * w, abs(d + 1.2 * w));
      colour = tex * uPaper;
      colour = mix(colour, colour * 0.8, edge * 0.6);
      if (uHolo > 0.5) {
        colour = mix(uHoloPanel, uHoloInk, clamp(ink * 1.25, 0.0, 1.0)) + uHoloInk * edge * 0.9;
        alpha *= mix(0.8, 1.0, clamp(ink * 1.5, 0.0, 1.0)); // dark enough that the real page behind hardly shows
      }
    } else if (uMode < 1.5) {
      // Floating type: only the ink, lifted off the paper.
      alpha = clamp(ink * 1.12, 0.0, 1.0) * smoothstep(0.015, 0.05, ink);
      colour = uHolo > 0.5 ? uHoloInk : inkColour(tex, ink);
    } else {
      // The round photo, with a thin paper rim.
      float radius = min(uHalf.x, uHalf.y) - 0.0045;
      float d = length(vLocal) - radius;
      float w = max(fwidth(d), 1e-5);
      alpha = 1.0 - smoothstep(-w, w, d);
      float rim = smoothstep(-0.0065 - w, -0.0065 + w, d);
      colour = mix(tex, uPaper, rim);
      if (uHolo > 0.5) {
        float light = dot(tex, vec3(0.299, 0.587, 0.114));
        colour = mix(uHoloInk * (0.15 + 0.95 * light), uHoloInk, rim);
        alpha *= mix(0.8, 1.0, rim);
      }
    }
    colour *= vShade;
    if (uHolo > 0.5) {
      // Scan lines drifting up the page, and a faint flicker.
      float lines = 0.84 + 0.16 * sin(vUv.y * 1100.0 - uTime * 5.0);
      alpha *= lines * (0.96 + 0.04 * sin(uTime * 37.0 + vUv.y * 9.0));
    }
    colour += uGlow * (uHolo > 0.5 ? uHoloInk * 0.35 : vec3(0.1, 0.16, 0.22));
    gl_FragColor = vec4(colour, alpha * uOpacity);
  }
`;

const SHADOW_FRAGMENT = /* glsl */ `
  uniform sampler2D uMap;
  uniform float uMode;
  uniform vec2 uHalf;
  uniform float uSoft;
  uniform float uBias;
  uniform float uStrength;
  varying vec2 vLocal;
  varying vec2 vUv;
  ${COMMON}
  void main() {
    float alpha;
    if (uMode < 0.5) {
      alpha = 1.0 - smoothstep(-uSoft, uSoft, roundBox(vLocal, uHalf, ${CORNER.toFixed(4)}));
    } else if (uMode < 1.5) {
      // The type's own shape, blurred by reading a smaller copy of the picture.
      float ink = inkAmount(texture2D(uMap, vUv, uBias).rgb);
      float inside = 1.0 - smoothstep(-0.25 * uSoft, uSoft, roundBox(vLocal, uHalf, 0.0));
      alpha = clamp(ink * 1.7, 0.0, 1.0) * inside;
    } else {
      float radius = min(uHalf.x, uHalf.y) - 0.0045;
      alpha = 1.0 - smoothstep(radius - uSoft, radius + uSoft, length(vLocal));
    }
    gl_FragColor = vec4(0.05, 0.06, 0.09, alpha * uStrength);
  }
`;

const SHEET_FRAGMENT = /* glsl */ `
  uniform sampler2D uMap;
  uniform vec4 uSlots[SLOTS];
  uniform float uEmptied;
  uniform float uOpacity;
  uniform float uScan;
  uniform float uHolo;
  uniform float uTime;
  uniform vec3 uPaper;
  uniform vec3 uHoloInk;
  uniform vec3 uHoloPanel;
  varying vec2 vLocal;
  varying vec2 vUv;
  ${COMMON}
  void main() {
    vec3 tex = texture2D(uMap, vUv).rgb;
    // Is this point in the box of a piece that has lifted off? Then only a faint imprint stays.
    float slot = 0.0;
    for (int i = 0; i < SLOTS; i++) {
      vec2 outside = max(uSlots[i].xy - vUv, vUv - uSlots[i].zw);
      slot = max(slot, step(max(outside.x, outside.y), 0.0));
    }
    float emptied = slot * uEmptied;
    vec3 colour = mix(tex * uPaper, mix(uPaper * 0.95, tex * uPaper, 0.1), emptied);
    float alpha = 1.0;
    if (uHolo > 0.5) {
      float ink = inkAmount(tex) * mix(0.55, 0.14, emptied);
      vec2 cell = abs(fract(vUv * vec2(24.0, 34.0)) - 0.5);
      float grid = smoothstep(0.47, 0.5, max(cell.x, cell.y)) * 0.12;
      vec2 edge = min(vUv, 1.0 - vUv);
      float border = 1.0 - smoothstep(0.0, 0.006, min(edge.x, edge.y * ${PAGE_ASPECT.toFixed(4)}));
      colour = uHoloPanel + uHoloInk * (ink + grid + border * 0.9);
      alpha = 0.7 + 0.3 * border;
    }
    if (!gl_FrontFacing) colour = uHolo > 0.5 ? uHoloPanel : uPaper * 0.86;
    // The light that sweeps down the page when it is found.
    float sweep = exp(-pow((vUv.y - uScan) * 45.0, 2.0));
    colour = mix(colour, vec3(0.42, 0.8, 1.0), sweep * 0.75);
    gl_FragColor = vec4(colour, alpha * uOpacity);
  }
`;

/** The values a piece's material reads every frame. */
export interface PieceUniforms {
  uOpacity: { value: number };
  uGlow: { value: number };
  uTime: { value: number };
}

export interface ShadowUniforms {
  uSoft: { value: number };
  uBias: { value: number };
  uStrength: { value: number };
}

export interface SheetUniforms {
  uEmptied: { value: number };
  uOpacity: { value: number };
  uScan: { value: number };
  uTime: { value: number };
}

function shared(texture: THREE.Texture, style: Style) {
  return {
    uMap: { value: texture },
    uAspect: { value: PAGE_ASPECT },
    uHolo: { value: style === 'holo' ? 1 : 0 },
    uPaper: { value: PAPER },
    uHoloInk: { value: HOLO_INK },
    uHoloPanel: { value: HOLO_PANEL },
    uTime: { value: 0 },
  };
}

function finish(material: THREE.ShaderMaterial): THREE.ShaderMaterial {
  material.extensions.derivatives = true; // fwidth() on WebGL 1; built in on WebGL 2
  return material;
}

/**
 * One piece of the page. kind decides how it is drawn (see MODE); card forces the paper-card look, for
 * the panel behind a section brought close to read. centre and half: the quad's place and half size.
 */
export function pieceMaterial(
  texture: THREE.Texture,
  style: Style,
  kind: PieceKind | 'card',
  centre: THREE.Vector2,
  half: THREE.Vector2,
): THREE.ShaderMaterial {
  const solid = kind === 'block' || kind === 'photo' || kind === 'card';
  return finish(
    new THREE.ShaderMaterial({
      uniforms: {
        ...shared(texture, style),
        uMode: { value: kind === 'card' ? CARD : MODE[kind] },
        uCentre: { value: centre },
        uHalf: { value: half },
        uOpacity: { value: 0 },
        uGlow: { value: 0 },
      },
      vertexShader: VERTEX,
      fragmentShader: PIECE_FRAGMENT,
      transparent: true,
      depthWrite: solid && style === 'paper',
    }),
  );
}

/** The soft shadow a lifted piece casts on the page behind it. */
export function shadowMaterial(texture: THREE.Texture, kind: PieceKind, centre: THREE.Vector2, half: THREE.Vector2): THREE.ShaderMaterial {
  return finish(
    new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: texture },
        uAspect: { value: PAGE_ASPECT },
        uMode: { value: MODE[kind] },
        uCentre: { value: centre },
        uHalf: { value: half },
        uSoft: { value: 0.004 },
        uBias: { value: 1 },
        uStrength: { value: 0 },
      },
      vertexShader: VERTEX,
      fragmentShader: SHADOW_FRAGMENT,
      transparent: true,
      depthWrite: false,
    }),
  );
}

/**
 * The page the pieces lift off. slots: each piece's box in picture coordinates (left, bottom, right,
 * top); as uEmptied goes to 1 those boxes keep only a faint imprint. Pushed back in depth, so a piece
 * lying exactly on it still wins.
 */
export function sheetMaterial(texture: THREE.Texture, style: Style, slots: THREE.Vector4[]): THREE.ShaderMaterial {
  const material = finish(
    new THREE.ShaderMaterial({
      uniforms: {
        ...shared(texture, style),
        uCentre: { value: new THREE.Vector2(0, 0) },
        uSlots: { value: slots },
        uEmptied: { value: 0 },
        uOpacity: { value: 0 },
        uScan: { value: -1 },
      },
      defines: { SLOTS: slots.length },
      vertexShader: VERTEX,
      fragmentShader: SHEET_FRAGMENT,
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: style === 'paper',
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 4,
    }),
  );
  return material;
}
