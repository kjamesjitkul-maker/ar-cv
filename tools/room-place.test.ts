// Tests for the room view's placement logic (src/ar/room-place.ts), run with `npm test` (Node's own test
// runner; Node 24 runs TypeScript as it is). A simulated phone moves along scripted paths at 60 frames a
// second, with made-up hit tests: a wall at some distance, a floor, a wall at an angle, or nothing. The
// letters match the test plan of 19 Dec 2026.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as THREE from 'three';
import { RoomPlacer, type HitFn, type HitPoint, type RoomSettings } from '../src/ar/room-place.ts';

/** The same numbers as roomSettings() in src/config.ts (the last test checks they still match). */
const SETTINGS: RoomSettings = {
  eyeHeight: 1.4,
  floatDistance: 1.2,
  nearShare: 0.9,
  hitMin: 0.4,
  hitMax: 4,
  offWall: 0.03,
  wallPitch: 40,
  aimPitchMin: -35,
  aimPitchMax: 25,
  hitInterval: 0.1,
  hitSpread: 0.06,
  hitAgree: 0.15,
  wallBlend: 0.2,
  wallOn: 2,
  wallOff: 0.4,
  nearestHold: 0.5,
  widthPerDistance: 0.28,
  minWidth: 0.15,
  maxWidth: 1.2,
  minAim: 1.5,
  stillTime: 1.2,
  stillSpeed: 0.08,
  stillTurn: 8,
  motionTau: 0.15,
  ghostRate: 8,
  ghostDelay: 0.45,
  ghostPlaced: 0,
  grabPop: 1.06,
  // Only window and followRate matter in follow mode; the rest are config.anchor's.
  anchor: {
    settleTime: 1.2,
    settleWindow: 0.35,
    settleRate: 6,
    window: 0.2,
    move: 0.06,
    turn: 6,
    moveAfter: 0.6,
    glideRate: 4,
    rampTime: 0.3,
    followRate: 10,
  },
};

const DT = 1 / 60;
const DEG = Math.PI / 180;
/** The simulated phone's view: 63 degrees tall, 0.46 as wide as tall (an iPhone held upright). */
const FOV = 63;
const ASPECT = 0.46;
const TAN = Math.tan((FOV / 2) * DEG);

// --- the simulated phone ---

const cam = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() };
const euler = new THREE.Euler(0, 0, 0, 'YXZ');

function setPose(x: number, y: number, z: number, yawDeg = 0, pitchDeg = 0): void {
  cam.position.set(x, y, z);
  cam.quaternion.setFromEuler(euler.set(pitchDeg * DEG, yawDeg * DEG, 0, 'YXZ'));
}

function forward(): THREE.Vector3 {
  return new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
}

/** The ray from the phone through a screen point (0 to 1 from the top left). */
function rayThrough(x: number, y: number, ray: THREE.Ray): THREE.Ray {
  ray.origin.copy(cam.position);
  ray.direction.set((2 * x - 1) * TAN * ASPECT, (1 - 2 * y) * TAN, -1).normalize().applyQuaternion(cam.quaternion);
  return ray;
}

/** Where a direction from the phone shows on the screen (0 to 1 from the top left). */
function screenOf(direction: THREE.Vector3): { x: number; y: number } {
  const local = direction.clone().applyQuaternion(cam.quaternion.clone().invert());
  const ndcX = local.x / -local.z / (TAN * ASPECT);
  const ndcY = local.y / -local.z / TAN;
  return { x: (ndcX + 1) / 2, y: (1 - ndcY) / 2 };
}

/** A repeatable random number generator, 0 to 1. */
function seeded(seed: number): () => number {
  let state = seed;
  return () => (state = (state * 16807) % 2147483647) / 2147483647;
}

function gaussian(random: () => number): number {
  return Math.sqrt(-2 * Math.log(random() || 1e-12)) * Math.cos(2 * Math.PI * random());
}

interface HitOptions {
  /** The share of points the tracker does not find. */
  dropout?: number;
  /** Each point is off by this much on each axis (standard deviation, room units). */
  noise?: number;
  seed?: number;
}

/** Tracked points on a plane, as the engine's hit test would give them. */
function planeHits(plane: THREE.Plane, { dropout = 0.35, noise = 0.01, seed = 7 }: HitOptions = {}): HitFn {
  const random = seeded(seed);
  const ray = new THREE.Ray();
  const point = new THREE.Vector3();
  return (x, y) => {
    rayThrough(x, y, ray);
    if (!ray.intersectPlane(plane, point)) return [];
    if (random() < dropout) return [];
    const position = {
      x: point.x + noise * gaussian(random),
      y: point.y + noise * gaussian(random),
      z: point.z + noise * gaussian(random),
    };
    return [{ position, distance: point.distanceTo(cam.position) }];
  };
}

/** A wall facing the phone at z (the phone starts at z = 0 looking towards -z). */
const wallAt = (z: number, options?: HitOptions): HitFn => planeHits(new THREE.Plane(new THREE.Vector3(0, 0, 1), -z), options);
const floor = (options?: HitOptions): HitFn => planeHits(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), options);
/** A wall through (0, 0, -distance), turned by degrees round the vertical. */
function obliqueWall(degrees: number, distance: number, options?: HitOptions): HitFn {
  const normal = new THREE.Vector3(Math.sin(degrees * DEG), 0, Math.cos(degrees * DEG));
  return planeHits(new THREE.Plane().setFromNormalAndCoplanarPoint(normal, new THREE.Vector3(0, 0, -distance)), options);
}
const none = (): HitFn => () => [];

// --- running the placer ---

class Sim {
  readonly placer: RoomPlacer;
  hit: HitFn | null;
  time = 0;
  lockedAt: number | null = null;
  /** Wall and air swaps seen while aiming. */
  switches = 0;
  wallSeen = false;
  private lastSurface = 'air';

  constructor(hit: HitFn | null, settings: RoomSettings = SETTINGS) {
    this.placer = new RoomPlacer(settings);
    this.hit = hit;
  }

  /** n frames; path moves the phone at each frame's time. */
  step(n = 1, path?: (t: number) => void): void {
    for (let i = 0; i < n; i += 1) {
      this.time += DT;
      path?.(this.time);
      const result = this.placer.update(this.time, DT, cam.position, cam.quaternion, this.hit);
      this.placer.hold.step(DT);
      if (result === 'placed' && this.lockedAt === null) this.lockedAt = this.time;
      if (this.placer.state === 'aim') {
        if (this.placer.surface !== this.lastSurface) this.switches += 1;
        if (this.placer.surface === 'wall') this.wallSeen = true;
      }
      this.lastSurface = this.placer.surface;
    }
  }

  run(seconds: number, path?: (t: number) => void): void {
    this.step(Math.round(seconds / DT), path);
  }

  /** n frames of dragging along ray, the screen point worked out from the ray. */
  drag(seconds: number, ray: THREE.Ray): void {
    const { x, y } = screenOf(ray.direction);
    for (let i = 0; i < Math.round(seconds / DT); i += 1) {
      this.time += DT;
      ray.origin.copy(cam.position);
      this.placer.dragTo(this.time, ray, x, y, this.hit);
      this.placer.hold.step(DT);
    }
  }
}

function near(actual: number, expected: number, tolerance: number, what: string): void {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${what}: ${actual.toFixed(4)}, expected ${expected} ± ${tolerance}`);
}

function poseOf(placer: RoomPlacer): { position: THREE.Vector3; quaternion: THREE.Quaternion; width: number } {
  return { position: placer.hold.position.clone(), quaternion: placer.hold.quaternion.clone(), width: placer.hold.width };
}

function assertUnchanged(before: ReturnType<typeof poseOf>, placer: RoomPlacer): void {
  assert.ok(before.position.distanceTo(placer.hold.position) < 1e-9, 'position moved');
  const q = placer.hold.quaternion;
  const dq = Math.abs(before.quaternion.x - q.x) + Math.abs(before.quaternion.y - q.y) + Math.abs(before.quaternion.z - q.z) + Math.abs(before.quaternion.w - q.w);
  assert.ok(dq < 1e-9, 'turn changed');
  assert.ok(Math.abs(before.width - placer.hold.width) < 1e-9, 'width changed');
}

/** The page is upright and faces the phone round the vertical axis. */
function assertFacesPhone(placer: RoomPlacer): void {
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(placer.hold.quaternion);
  const out = new THREE.Vector3(0, 0, 1).applyQuaternion(placer.hold.quaternion);
  const toPhone = cam.position.clone().sub(placer.hold.position).setY(0).normalize();
  assert.ok(up.y > 0.9999, `page not upright (up ${up.toArray().map((v) => v.toFixed(3))})`);
  assert.ok(out.dot(toPhone) > 0.999, `page does not face the phone (${out.dot(toPhone).toFixed(4)})`);
}

/** The angle above level of the direction from the phone to the page, in degrees. */
function elevationOfPage(placer: RoomPlacer): number {
  const direction = placer.hold.position.clone().sub(cam.position).normalize();
  return Math.asin(direction.y) / DEG;
}

// --- the cases ---

test('a) floating, level, no points: 1.2 ahead, 0.336 wide, upright and facing the phone', () => {
  setPose(0, 1.4, 0);
  const sim = new Sim(none());
  sim.placer.setTracked(true);
  sim.run(1);
  assert.equal(sim.placer.state, 'aim');
  assert.ok(sim.placer.hold.position.distanceTo(new THREE.Vector3(0, 1.4, -1.2)) < 0.01, 'not 1.2 ahead');
  near(sim.placer.hold.width, 0.336, 0.005, 'width');
  assert.equal(sim.placer.surface, 'air');
  assertFacesPhone(sim.placer);
});

test('b) pointing far down or up: the floating page stays between 35 degrees below and 25 above level', () => {
  for (const [pitch, expected] of [
    [-60, -35],
    [50, 25],
    [-20, -20],
  ] as const) {
    setPose(0, 1.4, 0, 30, pitch);
    const sim = new Sim(none());
    sim.placer.setTracked(true);
    sim.run(1);
    near(elevationOfPage(sim.placer), expected, 0.5, `elevation at pitch ${pitch}`);
    near(sim.placer.hold.position.distanceTo(cam.position), 1.2, 0.01, `distance at pitch ${pitch}`);
    assertFacesPhone(sim.placer);
  }
  // Straight down: the phone's top edge says which way is ahead.
  setPose(0, 1.4, 0, 0, -89.99);
  const sim = new Sim(none());
  sim.placer.setTracked(true);
  sim.run(1);
  assert.ok(sim.placer.hold.position.z < -0.9, `straight down: page not ahead (z ${sim.placer.hold.position.z.toFixed(2)})`);
});

test('c) a wall 2 m ahead: it becomes a wall within 0.3 s, the page 3 cm off it and 0.28 x 1.97 wide', () => {
  setPose(0, 1.4, 0);
  const sim = new Sim(wallAt(-2));
  sim.placer.setTracked(true);
  let wallAfter = Infinity;
  for (let i = 0; i < 90 && sim.placer.state === 'aim'; i += 1) {
    sim.step();
    if (sim.placer.surface === 'wall' && wallAfter === Infinity) wallAfter = sim.time;
  }
  assert.ok(wallAfter <= 0.3 + 1e-9, `wall only after ${wallAfter.toFixed(3)} s`);
  sim.step(Math.round(1.4 / DT) - Math.round(sim.time / DT));
  near(sim.placer.hold.position.z, -1.97, 0.02, 'z');
  near(sim.placer.hold.width, 0.28 * 1.97, 0.01, 'width');
  assertFacesPhone(sim.placer);
  console.log(`  c) wall after ${wallAfter.toFixed(3)} s, page z ${sim.placer.hold.position.z.toFixed(4)}, width ${sim.placer.hold.width.toFixed(4)}`);

  // A wall seen at 45 degrees is still a wall.
  setPose(0, 1.4, 0);
  const oblique = new Sim(obliqueWall(45, 2));
  oblique.placer.setTracked(true);
  oblique.run(0.5);
  assert.equal(oblique.placer.surface, 'wall', 'wall at 45 degrees not found');
});

test('d) a wall 5 m away, or a floor in view: it stays floating', () => {
  setPose(0, 1.4, 0);
  const far = new Sim(wallAt(-5));
  far.placer.setTracked(true);
  far.run(1.4);
  assert.equal(far.wallSeen, false, 'a wall 5 m away counted');

  setPose(0, 1.4, 0, 0, -30); // the floor about 2.8 m ahead along the view
  const down = new Sim(floor());
  down.placer.setTracked(true);
  down.run(1.4);
  assert.equal(down.wallSeen, false, 'the floor counted as a wall');
  near(elevationOfPage(down.placer), -30, 0.5, 'elevation over the floor');
});

test('e) 70 % of points missing: no more than 2 wall/air swaps in 5 s', () => {
  setPose(0, 1.4, 0);
  const sim = new Sim(wallAt(-2, { dropout: 0.7, seed: 11 }));
  sim.placer.setTracked(true);
  // Walking slowly sideways along the wall, so it does not place itself.
  sim.run(5, (t) => setPose(0.2 * Math.sin(t), 1.4, 0));
  assert.equal(sim.placer.state, 'aim');
  assert.ok(sim.switches <= 2, `${sim.switches} swaps`);
  console.log(`  e) ${sim.switches} swap(s) in 5 s with 70 % of points missing, ending on ${sim.placer.surface}`);
});

test('f) points 0.9 m ahead that never agree: the page floats no farther than 0.81', () => {
  setPose(0, 1.4, 0);
  const ray = new THREE.Ray();
  let calls = 0;
  /** At the depth ahead (along the view) d, on the ray through (x, y). */
  const at = (x: number, y: number, d: number): HitPoint[] => {
    rayThrough(x, y, ray);
    const along = d / ray.direction.dot(forward());
    const p = ray.at(along, new THREE.Vector3());
    return [{ position: { x: p.x, y: p.y, z: p.z }, distance: along }];
  };
  const sparse: HitFn = (x, y) => {
    calls += 1;
    if (x === 0.5 && y === 0.5) return Math.floor(calls / 5) % 2 === 0 ? at(x, y, 0.9) : [];
    if (x < 0.5) return at(x, y, 2.5);
    return [];
  };
  const sim = new Sim(sparse);
  sim.placer.setTracked(true);
  sim.run(1.4);
  const distance = sim.placer.hold.position.distanceTo(cam.position);
  assert.equal(sim.wallSeen, false);
  assert.ok(distance <= 0.81 + 1e-3, `floats at ${distance.toFixed(4)}`);
  console.log(`  f) floats at ${distance.toFixed(4)} in front of a point 0.9 ahead`);
});

test('g) held still from the start: places itself at 1.5 s', () => {
  setPose(0, 1.4, 0);
  const sim = new Sim(none());
  sim.placer.setTracked(true);
  sim.run(3);
  assert.ok(sim.lockedAt !== null, 'never placed');
  near(sim.lockedAt, 1.5, DT + 1e-9, 'placed at');
  assert.equal(sim.placer.state, 'placed');
});

test('h) walking at 0.3 m/s for 3 s, then still: places itself 1.2 to 1.7 s after stopping', () => {
  setPose(0, 1.4, 0);
  const sim = new Sim(none());
  sim.placer.setTracked(true);
  sim.run(8, (t) => setPose(0.3 * Math.min(t, 3), 1.4, 0));
  assert.ok(sim.lockedAt !== null, 'never placed');
  const after = sim.lockedAt - 3;
  assert.ok(after >= 1.2 && after <= 1.7, `placed ${after.toFixed(3)} s after stopping`);
  console.log(`  h) placed ${after.toFixed(3)} s after stopping`);
});

test('i) a trembling hand (1.5 mm and 0.4 degrees at 8 Hz): still places itself', () => {
  const sim = new Sim(none());
  const wave = (t: number, phase: number): number => Math.sin(2 * Math.PI * 8 * t + phase);
  setPose(0, 1.4, 0);
  sim.placer.setTracked(true);
  sim.run(4, (t) => setPose(0.0015 * wave(t, 0), 1.4 + 0.0015 * wave(t, 1), 0.0015 * wave(t, 2), 0.4 * wave(t, 3), 0.4 * wave(t, 4)));
  assert.ok(sim.lockedAt !== null, 'never placed');
  console.log(`  i) placed at ${sim.lockedAt.toFixed(3)} s while trembling`);
});

test('j) panning at 15 degrees/s, or walking at 0.5 m/s: never places itself within 10 s', () => {
  setPose(0, 1.4, 0);
  const pan = new Sim(none());
  pan.placer.setTracked(true);
  pan.run(10, (t) => setPose(0, 1.4, 0, 15 * t));
  assert.equal(pan.lockedAt, null, 'placed while panning');

  setPose(0, 1.4, 0);
  const walk = new Sim(none());
  walk.placer.setTracked(true);
  walk.run(10, (t) => setPose(0.5 * t, 1.4, 0));
  assert.equal(walk.lockedAt, null, 'placed while walking');
});

test('k) room not tracked: it waits and never places itself', () => {
  setPose(0, 1.4, 0);
  const sim = new Sim(wallAt(-2));
  sim.run(3);
  assert.equal(sim.placer.state, 'wait');
  assert.equal(sim.lockedAt, null);
  assert.equal(sim.placer.hold.ready, false);
  assert.equal(sim.placer.place(), false);

  sim.placer.setTracked(true);
  sim.run(0.5);
  assert.equal(sim.placer.state, 'aim');
  sim.placer.setTracked(false);
  sim.run(3);
  assert.equal(sim.placer.state, 'wait');
  assert.equal(sim.lockedAt, null);
});

test('l) place(): placed at once where the phone points, the page glides there, then fixed while the phone moves', () => {
  setPose(0, 1.4, 0);
  const sim = new Sim(none());
  sim.placer.setTracked(true);
  sim.run(0.3, (t) => setPose(0.3 * t, 1.4, 0, 10 * t));
  // Where the phone points at the tap; the faint page trails a little behind it while the phone moves.
  const target = cam.position.clone().addScaledVector(forward(), 1.2);
  const behind = sim.placer.hold.position.distanceTo(target);
  assert.equal(sim.placer.place(), true);
  assert.equal(sim.placer.state, 'placed');
  const moving = (t: number): void =>
    setPose(0.4 * Math.sin(t), 1.4 + 0.1 * Math.sin(2 * t), -0.3 * t, 25 * Math.sin(t), 10 * Math.cos(t));
  sim.run(0.5, moving);
  const left = sim.placer.hold.position.distanceTo(target);
  assert.ok(left <= 0.05 * behind, `after 0.5 s still ${(left * 1000).toFixed(1)} mm from the target (from ${(behind * 1000).toFixed(1)} mm)`);
  sim.run(1, moving);
  assert.ok(sim.placer.hold.position.distanceTo(target) < 1e-3, 'did not arrive');
  const before = poseOf(sim.placer);
  sim.run(2, moving);
  assert.equal(sim.placer.state, 'placed');
  assertUnchanged(before, sim.placer);
  console.log(`  l) the page trailed ${(behind * 1000).toFixed(1)} mm behind the aim at the tap; ${(left * 1000).toFixed(2)} mm left after 0.5 s`);
});

test('m) move(): back to aiming, 95 % of the way to the new aim within 0.5 s', () => {
  setPose(0, 1.4, 0);
  const sim = new Sim(none());
  sim.placer.setTracked(true);
  sim.run(0.5);
  assert.equal(sim.placer.place(), true);
  sim.run(1);
  setPose(0, 1.4, 0, 40); // turned 40 degrees to the left
  const target = cam.position.clone().addScaledVector(forward(), 1.2);
  const start = sim.placer.hold.position.distanceTo(target);
  sim.placer.move();
  assert.equal(sim.placer.state, 'aim');
  sim.run(0.5);
  const share = 1 - sim.placer.hold.position.distanceTo(target) / start;
  assert.ok(share >= 0.95, `only ${(share * 100).toFixed(1)} % of the way`);
  assertFacesPhone(sim.placer);
  console.log(`  m) ${(share * 100).toFixed(1)} % of the way after 0.5 s`);
});

test('n) dragging: at the same distance along each ray, onto a wall under the finger, fixed after the drop', () => {
  setPose(0, 1.4, 0);
  const sim = new Sim(none());
  sim.placer.setTracked(true);
  sim.run(0.5);
  assert.equal(sim.placer.place(), true);
  const width = sim.placer.hold.width;
  const grabDistance = sim.placer.hold.position.distanceTo(cam.position);
  assert.equal(sim.placer.grab(cam.position), true);
  assert.equal(sim.placer.state, 'drag');

  for (const [yaw, pitch] of [
    [20, 0],
    [-15, 8],
    [10, -12],
  ]) {
    const direction = new THREE.Vector3(0, 0, -1).applyEuler(new THREE.Euler(pitch * DEG, yaw * DEG, 0, 'YXZ'));
    const ray = new THREE.Ray(cam.position.clone(), direction);
    sim.drag(1, ray);
    const expected = cam.position.clone().addScaledVector(direction, grabDistance);
    assert.ok(sim.placer.hold.position.distanceTo(expected) < 0.01, `not at the grab distance along yaw ${yaw}, pitch ${pitch}`);
    assertFacesPhone(sim.placer);
    assert.ok(Math.abs(sim.placer.hold.width - width) < 1e-9, 'width changed while dragging');
  }

  sim.hit = wallAt(-1.5);
  sim.drag(1, new THREE.Ray(cam.position.clone(), new THREE.Vector3(0, 0, -1)));
  assert.equal(sim.placer.surface, 'wall');
  assert.ok(sim.placer.hold.position.distanceTo(new THREE.Vector3(0, 1.4, -1.47)) < 0.02, `not on the wall (${sim.placer.hold.position.toArray().map((v) => v.toFixed(3))})`);

  sim.placer.drop();
  assert.equal(sim.placer.state, 'placed');
  const before = poseOf(sim.placer);
  sim.run(1, (t) => setPose(0.3 * Math.sin(t), 1.4, 0, 20 * Math.sin(t)));
  assertUnchanged(before, sim.placer);
});

test('o) jitter while aiming at a wall 2 m away and holding still, with 3 cm of noise on each point', () => {
  /** The shown page's spread over 2 s (standard deviation per axis, room units), with points made from seed. */
  const jitter = (seed: number): { across: number; up: number; along: number; total: number; z: number } => {
    setPose(0, 1.4, 0);
    const sim = new Sim(wallAt(-2, { noise: 0.03, seed }), { ...SETTINGS, minAim: 1e9 }); // never places itself
    sim.placer.setTracked(true);
    sim.run(1.5);
    assert.equal(sim.placer.surface, 'wall');
    const samples: THREE.Vector3[] = [];
    for (let i = 0; i < 120; i += 1) {
      sim.step();
      samples.push(sim.placer.hold.position.clone());
    }
    const mean = samples.reduce((sum, p) => sum.add(p), new THREE.Vector3()).divideScalar(samples.length);
    const sd = (axis: 'x' | 'y' | 'z'): number => Math.sqrt(samples.reduce((sum, p) => sum + (p[axis] - mean[axis]) ** 2, 0) / samples.length);
    const [across, up, along] = [sd('x'), sd('y'), sd('z')];
    return { across, up, along, total: Math.hypot(across, up, along), z: mean.z };
  };
  const mm = (value: number): string => (value * 1000).toFixed(2);
  const main = jitter(5);
  console.log(
    `  o) jitter over 2 s: ${mm(main.total)} mm in all (across ${mm(main.across)}, up ${mm(main.up)}, ` +
      `towards the phone ${mm(main.along)} mm); the page at z ${main.z.toFixed(3)}`,
  );
  // The same with nine other sets of random points, as 2 s is short and the spread varies from run to run.
  const others = [1, 2, 3, 9, 13, 21, 34, 55, 89].map((seed) => jitter(seed).total);
  const all = [main.total, ...others];
  const average = all.reduce((sum, value) => sum + value, 0) / all.length;
  console.log(`  o) over 10 runs: ${all.map(mm).join(', ')} mm; average ${mm(average)} mm, largest ${mm(Math.max(...all))} mm`);
  assert.ok(main.total < 0.005, `jitter ${mm(main.total)} mm`);
  assert.ok(average < 0.005, `average jitter ${mm(average)} mm`);
});

test('p) "Move" while still aimed at the same wall, then "Place here" soon after: it stays on the wall', () => {
  for (const delay of [DT, 0.1, 0.25, 0.5]) {
    setPose(0, 1.4, 0);
    const sim = new Sim(wallAt(-2));
    sim.placer.setTracked(true);
    sim.run(3); // places itself on the wall
    assert.equal(sim.placer.state, 'placed');
    near(sim.placer.hold.position.z, -1.97, 0.02, 'placed z');
    let closest = -Infinity; // the page's largest z, nearest the phone
    sim.placer.move();
    assert.equal(sim.placer.state, 'aim');
    for (let i = 0; i < Math.round(delay / DT); i += 1) {
      sim.step();
      closest = Math.max(closest, sim.placer.hold.position.z);
      assert.equal(sim.placer.surface, 'wall', `off the wall ${(sim.time - 3).toFixed(3)} s after Move`);
    }
    assert.equal(sim.placer.place(), true);
    for (let i = 0; i < 60; i += 1) {
      sim.step();
      closest = Math.max(closest, sim.placer.hold.position.z);
    }
    near(sim.placer.hold.position.z, -1.97, 0.03, `z with Place here ${delay.toFixed(3)} s after Move`);
    assert.ok(closest <= -1.94, `the page came off the wall to z ${closest.toFixed(3)}`);
    console.log(`  p) Place here ${(delay * 1000).toFixed(0)} ms after Move: z ${sim.placer.hold.position.z.toFixed(4)}, nearest ${closest.toFixed(4)}`);
  }
});

test('q) "Place here" 0.25 s after the faint page appears in front of a wall: the copy lands on the wall', () => {
  setPose(0, 1.4, 0);
  const sim = new Sim(wallAt(-2));
  sim.placer.setTracked(true);
  let wallAfter = Infinity;
  for (let i = 0; i < 15; i += 1) {
    sim.step();
    if (sim.placer.surface === 'wall' && wallAfter === Infinity) wallAfter = sim.time;
  }
  assert.equal(sim.placer.place(), true);
  sim.run(1.5);
  near(sim.placer.hold.position.z, -1.97, 0.03, 'z');
  near(sim.placer.hold.width, 0.28 * 1.97, 0.01, 'width');
  assertFacesPhone(sim.placer);
  console.log(`  q) on the wall ${(wallAfter * 1000).toFixed(0)} ms after the page appeared; placed at z ${sim.placer.hold.position.z.toFixed(4)}`);
});

test('r) "Move" after turning to another wall goes to that wall; turning to open space leaves the wall', () => {
  setPose(0, 1.4, 0);
  const sim = new Sim(wallAt(-2));
  sim.placer.setTracked(true);
  sim.run(3);
  assert.equal(sim.placer.state, 'placed');
  // Turned 30 degrees to the left, at a wall 1.3 ahead: the copy's own depth along the new view is 1.74.
  const yaw = 30 * DEG;
  setPose(0, 1.4, 0, 30);
  sim.hit = planeHits(new THREE.Plane(new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw)), 1.3));
  sim.placer.move();
  sim.run(1);
  assert.equal(sim.placer.state, 'aim');
  assert.equal(sim.placer.surface, 'wall');
  const onWall = cam.position.clone().addScaledVector(forward(), 1.3 - 0.03);
  const off = sim.placer.hold.position.distanceTo(onWall);
  assert.ok(off < 0.03, `${(off * 1000).toFixed(1)} mm from the new wall`);
  assertFacesPhone(sim.placer);

  // Then turned to open space: no point holds the wall up, so it floats 1.2 ahead again.
  setPose(0, 1.4, 0, -60);
  sim.hit = none();
  sim.run(1);
  assert.equal(sim.placer.surface, 'air');
  near(sim.placer.hold.position.distanceTo(cam.position), 1.2, 0.05, 'floating distance');
});

test('the settings above are still the ones in src/config.ts', () => {
  const source = readFileSync(new URL('../src/config.ts', import.meta.url), 'utf8');
  const body = source.slice(source.indexOf('function roomSettings'), source.indexOf('function roomSettings') + 3000);
  for (const [key, value] of Object.entries(SETTINGS)) {
    if (typeof value !== 'number') continue;
    if (key === 'eyeHeight') assert.match(body, /eyeHeight: numberParam\('roomheight', 1\.4,/);
    else if (key === 'ghostPlaced') assert.match(body, /ghostPlaced: numberParam\('ghost', 0,/);
    else assert.ok(body.includes(`${key}: ${value},`), `${key}: ${value} is not in roomSettings()`);
  }
  assert.match(body, /anchor: \{ \.\.\.anchorSettings\(1\), window: 0\.2, followRate: 10 \}/);
});
