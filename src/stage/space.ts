// Map space and what the AR view and the no-camera view share: lights and debug helpers.
// Map space: origin at the centre of the sheet, +Y up out of the paper, +Z towards
// the sheet's bottom edge, 1 unit = sheet width (see map-contract.ts).

import * as THREE from 'three';
import { config } from '../config';

/** The space a map is allowed to use, in map space. Bubbles stay at y >= 0.15. */
export const SAFE_SPACE = new THREE.Box3(new THREE.Vector3(-0.6, 0, -0.6), new THREE.Vector3(0.6, 0.8, 0.6));

/**
 * MindAR's anchor puts the sheet in its XY plane: +Y towards the top edge, +Z out of
 * the paper, 1 unit = sheet width. Turning by 90° about X gives map space.
 */
export function mapSpaceForAnchor(): THREE.Group {
  const space = new THREE.Group();
  space.rotation.x = Math.PI / 2;
  return space;
}

/** Neutral lights fixed to the paper, so a map looks the same in AR and in the no-camera view. */
export function addLights(space: THREE.Object3D): void {
  const sky = new THREE.HemisphereLight(0xffffff, 0x8d8d96, 2.2);
  const key = new THREE.DirectionalLight(0xffffff, 1.8);
  key.position.set(0.5, 1.6, 1.1);
  space.add(sky, key, key.target); // the target sits at the sheet's centre
}

/**
 * ?debug: the sheet's outline and a faint fill on the paper, the axes, the safe space and a 0.1 reference cube.
 * sized: where the safe space goes when the map is scaled (config.mapScale), so the box stays round the map.
 */
export function addDebugHelpers(space: THREE.Object3D, sized: THREE.Object3D = space): void {
  const halfW = 0.5;
  const halfH = config.sheetAspect / 2;
  const fill = new THREE.Mesh(
    new THREE.PlaneGeometry(1, config.sheetAspect),
    new THREE.MeshBasicMaterial({ color: 0x00a0ff, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide }),
  );
  fill.rotation.x = -Math.PI / 2;
  fill.position.y = 0.002;
  const outline = new THREE.LineLoop(
    new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-halfW, 0.003, -halfH),
      new THREE.Vector3(halfW, 0.003, -halfH),
      new THREE.Vector3(halfW, 0.003, halfH),
      new THREE.Vector3(-halfW, 0.003, halfH),
    ]),
    new THREE.LineBasicMaterial({ color: 0x00a0ff }),
  );
  const axes = new THREE.AxesHelper(0.3); // red +X (right edge), green +Y (up), blue +Z (bottom edge)
  const safe = new THREE.Box3Helper(SAFE_SPACE, 0xff2d78);
  const cube = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), new THREE.MeshNormalMaterial());
  cube.position.set(0.35, 0.05, 0.55); // sits on the paper near the bottom-right corner
  space.add(fill, outline, axes, cube);
  sized.add(safe);
}

/** Frees the geometries, materials and textures under an object. */
export function disposeTree(object: THREE.Object3D): void {
  object.traverse((child) => {
    const mesh = child as THREE.Mesh;
    mesh.geometry?.dispose();
    const materials = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
    for (const material of materials) {
      for (const value of Object.values(material)) {
        if (value instanceof THREE.Texture) value.dispose();
      }
      material.dispose();
    }
  });
}
