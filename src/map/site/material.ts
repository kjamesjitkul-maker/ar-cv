// One shader for everything a website panel draws: its paper, its picture tiles, the gallery picture, the
// highlight on a link, the scroll bar and its soft shadow. Each piece is a flat rectangle in the panel's
// "frame": CSS px of the panel, origin at its top-left corner, y down. The shader cuts every piece to the
// panel's rounded window (and, for scrolling content, to the part of the window it scrolls in), so tiles
// can slide past the window's edge and simply disappear.
//
// Pictures are drawn with their stored sRGB values as they are (no colour conversion), like the 3D CV.

import * as THREE from 'three';

const VERTEX = /* glsl */ `
  uniform vec2 uOffset;
  uniform vec2 uScale;
  varying vec2 vUv;
  varying vec2 vFrame;
  void main() {
    vUv = uv;
    // Geometry spans x 0..w, y 0..-h from the piece's top-left corner, stretched by the mesh's scale (uScale);
    // uOffset is that corner in the frame.
    vFrame = vec2(position.x * uScale.x + uOffset.x, -position.y * uScale.y + uOffset.y);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FRAGMENT = /* glsl */ `
  uniform sampler2D uMap;
  uniform float uUseMap;
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform vec4 uClip;      // left, top, right, bottom: a hard cut, in the frame
  uniform vec4 uWindow;    // the rounded window, in the frame
  uniform float uRadius;
  uniform vec4 uShape;     // the piece's own rounded box (for a highlight or the scroll bar), in the frame
  uniform float uShapeRadius;
  uniform float uSoft;     // > 0: a soft shadow of uShape this blurry, instead of a solid fill
  varying vec2 vUv;
  varying vec2 vFrame;

  float roundBox(vec2 p, vec4 box, float radius) {
    vec2 centre = 0.5 * (box.xy + box.zw);
    vec2 halfSize = 0.5 * (box.zw - box.xy);
    vec2 q = abs(p - centre) - halfSize + radius;
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - radius;
  }

  void main() {
    vec2 p = vFrame;
    float alpha = uOpacity;
    if (uSoft > 0.0) {
      float d = roundBox(p, uShape, uShapeRadius);
      alpha *= 1.0 - smoothstep(-uSoft, uSoft, d);
      if (alpha < 0.002) discard;
      gl_FragColor = vec4(uColor, alpha);
      return;
    }
    if (p.x < uClip.x || p.y < uClip.y || p.x > uClip.z || p.y > uClip.w) discard;
    float edge = roundBox(p, uWindow, uRadius);
    float aa = max(fwidth(edge), 1e-4);
    alpha *= clamp(0.5 - edge / aa, 0.0, 1.0);
    if (uShapeRadius >= 0.0) {
      float own = roundBox(p, uShape, uShapeRadius);
      alpha *= clamp(0.5 - own / max(fwidth(own), 1e-4), 0.0, 1.0);
    }
    if (alpha < 0.004) discard;
    vec3 colour = uUseMap > 0.5 ? texture2D(uMap, vUv).rgb : uColor;
    gl_FragColor = vec4(colour, alpha);
  }
`;

export interface PanelUniforms {
  uMap: { value: THREE.Texture | null };
  uUseMap: { value: number };
  uColor: { value: THREE.Color };
  uOpacity: { value: number };
  uOffset: { value: THREE.Vector2 };
  uScale: { value: THREE.Vector2 };
  uClip: { value: THREE.Vector4 };
  uWindow: { value: THREE.Vector4 };
  uRadius: { value: number };
  uShape: { value: THREE.Vector4 };
  uShapeRadius: { value: number };
  uSoft: { value: number };
}

/**
 * A piece of a panel. Panels stack their pieces a fraction of a px apart (Panel.piece): polygon offset
 * would do it without the gap, but its slope term pulls a panel seen at a slant far forward, in front of a
 * project's page that is really nearer.
 */
export function panelMaterial(options: { soft?: boolean } = {}): THREE.ShaderMaterial {
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: null },
      uUseMap: { value: 0 },
      uColor: { value: new THREE.Color(1, 1, 1) },
      uOpacity: { value: 1 },
      uOffset: { value: new THREE.Vector2() },
      uScale: { value: new THREE.Vector2(1, 1) },
      uClip: { value: new THREE.Vector4(-1e5, -1e5, 1e5, 1e5) },
      uWindow: { value: new THREE.Vector4(-1e5, -1e5, 1e5, 1e5) },
      uRadius: { value: 0 },
      uShape: { value: new THREE.Vector4(-1e5, -1e5, 1e5, 1e5) },
      uShapeRadius: { value: -1 },
      uSoft: { value: 0 },
    } satisfies PanelUniforms,
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    depthWrite: !options.soft,
    side: THREE.DoubleSide,
  });
  material.extensions.derivatives = true; // fwidth() for smooth rounded corners on WebGL 1
  return material;
}

export const uniformsOf = (material: THREE.ShaderMaterial): PanelUniforms => material.uniforms as unknown as PanelUniforms;

/** A flat rectangle w x h in the frame, its top-left corner at the geometry's origin. */
export function frameGeometry(w: number, h: number): THREE.PlaneGeometry {
  const geometry = new THREE.PlaneGeometry(w, h);
  geometry.translate(w / 2, -h / 2, 0);
  return geometry;
}
