// Where the copy goes in the room view, when there is no printed CV for it to come out of (James, 19 Dec
// 2026: a recruiter without the CV can still place it in their room). session-xr.ts runs this in its room
// mode; it is plain code with no engine, page or settings file behind it, so tools/room-place.test.ts can
// run it on its own with made-up phone paths.
//
// wait: the room is not tracked yet. aim: a faint page sits where the phone points, on a wall if tracked
// points show one 0.4 to 4 m ahead, otherwise floating about 1.2 m ahead, always upright and facing the
// reader; it follows the phone, smoothed by WorldHold in follow mode. It places itself once the phone has
// been held still for a moment, or at once on "Place here" or a tap (placed: fixed in the room, as the
// printed-CV view fixes the CV). drag: picked up with a long press, it follows the finger, onto a wall
// under the finger when there is one, otherwise at the same distance, and stays where it is let go.
//
// Units are room units (about a metre, see config.room.eyeHeight). Every number comes from RoomSettings.

import * as THREE from 'three';
import { WorldHold, type AnchorSettings } from './world-hold.ts';

export interface RoomSettings {
  /** The phone's height above the floor as the room view starts (room units); it fixes the room's units. */
  eyeHeight: number;
  /** With no wall in view, the page floats this far ahead of the phone (room units)... */
  floatDistance: number;
  /** ...but never behind a tracked point seen lately: at most this share of that point's distance. */
  nearShare: number;
  /** A tracked point counts only this far ahead of the phone, at least and at most (room units). */
  hitMin: number;
  hitMax: number;
  /** On a wall, the page sits this far off it (room units). */
  offWall: number;
  /** Walls are looked for only while the phone points within this many degrees of level. */
  wallPitch: number;
  /** A floating page sits at the height the phone points, but between these angles from level (degrees). */
  aimPitchMin: number;
  aimPitchMax: number;
  /** Tracked points are looked up this often (s)... */
  hitInterval: number;
  /** ...at the screen's centre and this far from it (a share of the screen) left, right, above and below. */
  hitSpread: number;
  /** Points whose distances ahead differ by no more than this agree (room units). */
  hitAgree: number;
  /** Each new wall sample moves the wall's distance this share of the way. */
  wallBlend: number;
  /** This many wall samples in a row make it a wall... */
  wallOn: number;
  /** ...and this long without a point on it makes it open space again (s). */
  wallOff: number;
  /** A tracked point seen this recently (s) keeps a floating page in front of it. */
  nearestHold: number;
  /** The page's width: this share of its distance from the phone, between minWidth and maxWidth (room units). */
  widthPerDistance: number;
  minWidth: number;
  maxWidth: number;
  /** It places itself no sooner than this long after the faint page appeared (s)... */
  minAim: number;
  /** ...and once the phone has been still this long (s)... */
  stillTime: number;
  /** ...moving slower than this (room units per second)... */
  stillSpeed: number;
  /** ...and turning slower than this (degrees per second), both measured over motionTau (s). */
  stillTurn: number;
  motionTau: number;
  /** The faint page fades in and out at this rate (per second)... */
  ghostRate: number;
  /** ...stays this long once the copy is placed (s)... */
  ghostDelay: number;
  /** ...and then fades to this opacity (0: gone). */
  ghostPlaced: number;
  /** Picked up to move, the copy grows by this factor. */
  grabPop: number;
  /** How the page's pose is smoothed while it follows the phone (world-hold.ts, follow mode). */
  anchor: AnchorSettings;
}

export type PlaceState = 'wait' | 'aim' | 'placed' | 'drag';
export type Surface = 'wall' | 'air';

/** A tracked point the engine's hit test found, in the scene's space. */
export interface HitPoint {
  position: { x: number; y: number; z: number };
  distance: number;
}

/** Looks up tracked points under a screen position (x and y from 0 to 1, from the top left), nearest first. */
export type HitFn = (x: number, y: number) => readonly HitPoint[];

const UP = new THREE.Vector3(0, 1, 0);
const DEG = Math.PI / 180;
const EPS = 1e-6;
/** Placed by hand, the page counts as arrived once this close to where it was aimed (room units, radians). */
const ARRIVED = 1e-4;
/** The five sample points while aiming: centre, left, right, above, below. */
const CENTRE = 0;
const ABOVE = 3;
const BELOW = 4;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** The angle between two unit vectors (radians), accurate for small angles too. */
function angleBetween(a: THREE.Vector3, b: THREE.Vector3): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return 2 * Math.asin(Math.min(1, Math.sqrt(dx * dx + dy * dy + dz * dz) / 2));
}

export class RoomPlacer {
  /** The page's pose: its centre, its turn (page in local x-y, +z towards the reader) and its width. */
  readonly hold: WorldHold;
  state: PlaceState = 'wait';
  /** While aiming or dragging: on a wall or floating. */
  surface: Surface = 'air';
  /** How near aiming is to placing itself, from 0 to 1. */
  progress = 0;
  /** The page's distance from the phone at the last sighting (room units). */
  distance = 0;
  /** When the state last changed (s, on the clock passed to update and dragTo). */
  since = 0;

  private readonly s: RoomSettings;
  private tracked = false;
  private time = 0;
  private aimTime = 0;
  private stillFor = 0;

  // How the phone moves: its position and aim, smoothed over motionTau, and their speeds.
  private motionStarted = false;
  private readonly smoothPosition = new THREE.Vector3();
  private readonly lastPosition = new THREE.Vector3();
  private readonly smoothForward = new THREE.Vector3();
  private readonly lastForward = new THREE.Vector3();
  private speed = 0;
  private turnRate = 0;

  // Walls and points while aiming.
  private lastSample = -Infinity;
  private wallRun = 0;
  private lastSupport = -Infinity;
  private wallDepth = 0;
  private nearest = Infinity;
  private nearestAt = -Infinity;
  /** The first aim frame from wait: one wall sample is enough, so the page appears straight on the wall. */
  private quickWall = false;
  /** The first aim frame after "Move" with the copy on a wall: the wall starts at the copy's depth... */
  private reseat = false;
  /** ...and the first wall sample after it replaces that guess outright instead of blending into it. */
  private reseed = false;
  /** aim() has worked out a place since aiming began, so place() has somewhere to put the copy. */
  private aimed = false;
  /** The page's width at the last sighting while aiming. */
  private aimWidth = 1;

  // Placed by hand: where it was aimed at that moment, which the shown page glides to.
  private gliding = false;
  private readonly lockPoint = new THREE.Vector3();
  private readonly lockTurn = new THREE.Quaternion();
  private lockWidth = 1;

  // Dragging.
  private grabDistance = 1;
  private grabWidth = 1;
  private dragRun = 0;
  private lastDragSupport = -Infinity;
  private lastDragSample = -Infinity;
  private dragDepth = 0;

  // Scratch objects, so a frame allocates nothing.
  private readonly forward = new THREE.Vector3();
  private readonly phoneUp = new THREE.Vector3();
  private readonly heading = new THREE.Vector3(0, 0, -1);
  private readonly lastHeading = new THREE.Vector3(0, 0, -1);
  private readonly direction = new THREE.Vector3();
  private readonly point = new THREE.Vector3();
  private readonly toReader = new THREE.Vector3();
  private readonly side = new THREE.Vector3();
  private readonly basis = new THREE.Matrix4();
  private readonly turn = new THREE.Quaternion();
  private readonly hitPoint = new THREE.Vector3();
  private readonly gap = new THREE.Vector3();
  private readonly kept: boolean[] = [false, false, false, false, false];
  private readonly depths: number[] = [0, 0, 0, 0, 0];
  private readonly points: THREE.Vector3[] = [0, 1, 2, 3, 4].map(() => new THREE.Vector3());
  private readonly sorted: number[] = [0, 0, 0, 0, 0];
  private readonly offsets: [number, number][];
  private readonly dragOffsets: number[];

  constructor(settings: RoomSettings) {
    this.s = settings;
    this.hold = new WorldHold(settings.anchor, true);
    const d = settings.hitSpread;
    this.offsets = [
      [0, 0],
      [-d, 0],
      [d, 0],
      [0, -d],
      [0, d],
    ];
    this.dragOffsets = [0, -d / 2, d / 2];
  }

  /** The room tracking's status changed: normal is NORMAL, anything else is poor. */
  setTracked(normal: boolean): void {
    this.tracked = normal;
    if (!normal) {
      this.stillFor = 0;
      if (this.state === 'aim') this.setState('wait');
    } else if (this.state === 'wait') {
      this.enterAim(true);
    }
  }

  /**
   * One frame while waiting, aiming or placed: camera is the phone as the engine reports it now. Returns
   * 'placed' on the frame the copy places itself.
   */
  update(time: number, dt: number, cameraPosition: THREE.Vector3, cameraQuaternion: THREE.Quaternion, hit: HitFn | null): 'placed' | null {
    this.time = time;
    this.forward.set(0, 0, -1).applyQuaternion(cameraQuaternion);
    this.measureMotion(dt, cameraPosition);
    if (this.state !== 'aim') {
      this.progress = 0;
      if (this.gliding) this.arrive();
      return null;
    }
    this.aimTime += dt;
    const switched = this.aim(time, cameraPosition, cameraQuaternion, hit);
    const still = this.tracked && this.speed < this.s.stillSpeed && this.turnRate < this.s.stillTurn;
    this.stillFor = still && !switched ? this.stillFor + dt : 0;
    this.aimWidth = this.widthAt(cameraPosition);
    this.aimed = true;
    this.hold.sighting(this.point, this.turn, this.aimWidth, time);
    this.progress = clamp(Math.min(this.aimTime / this.s.minAim, this.stillFor / this.s.stillTime), 0, 1);
    if (this.aimTime >= this.s.minAim - EPS && this.stillFor >= this.s.stillTime - EPS) {
      this.lock();
      return 'placed';
    }
    return null;
  }

  /**
   * "Place here" or a tap while aiming: places the copy where the phone is aimed right now. The faint page
   * may still be on its way there (just after "Move", or as it swaps between open space and a wall), so it
   * glides the rest of the way and is then fixed, rather than stopping short in mid-air. False if it
   * cannot yet.
   */
  place(): boolean {
    if (this.state !== 'aim' || !this.tracked || !this.hold.ready || !this.aimed) return false;
    this.lockPoint.copy(this.point);
    this.lockTurn.copy(this.turn);
    this.lockWidth = this.aimWidth;
    this.hold.settleAt(this.lockPoint, this.lockTurn, this.lockWidth);
    this.gliding = true;
    this.setState('placed');
    this.progress = 0;
    return true;
  }

  /** "Move": back to aiming. The page then flies to where the phone points. */
  move(): void {
    if (this.state !== 'placed') return;
    // The hold has had no sighting since the copy was placed, so the first new one counts almost fully
    // (WorldHold caps the gap at 0.5 s) and the page eases there at the follow rate, in about 0.3 s.
    if (this.tracked) this.enterAim(false);
    else this.setState('wait');
  }

  /** A long press picked the copy up. cameraPosition: the phone now. */
  grab(cameraPosition: THREE.Vector3): boolean {
    if (this.state !== 'placed' || !this.hold.ready) return false;
    this.gliding = false;
    this.grabDistance = Math.max(this.s.hitMin, this.hold.position.distanceTo(cameraPosition));
    this.grabWidth = this.hold.width;
    this.surface = 'air';
    this.dragRun = 0;
    this.lastDragSupport = -Infinity;
    this.lastDragSample = -Infinity;
    this.setState('drag');
    return true;
  }

  /**
   * One frame while dragging. ray: from the phone through the finger (plus where on the copy it was picked
   * up), direction normalised. x, y: the same point on the screen, 0 to 1 from the top left.
   */
  dragTo(time: number, ray: THREE.Ray, x: number, y: number, hit: HitFn | null): void {
    if (this.state !== 'drag') return;
    this.time = time;
    const s = this.s;
    const origin = ray.origin;
    const direction = ray.direction;
    if (hit && time - this.lastDragSample >= s.hitInterval - EPS) {
      this.lastDragSample = time;
      let count = 0;
      if (Math.abs(Math.asin(clamp(direction.y, -1, 1))) <= s.wallPitch * DEG) {
        for (let i = 0; i < this.dragOffsets.length; i += 1) {
          const found = hit(x + this.dragOffsets[i], y)[0];
          if (!found) continue;
          this.hitPoint.set(found.position.x, found.position.y, found.position.z);
          const depth = this.gap.subVectors(this.hitPoint, origin).dot(direction);
          if (depth >= s.hitMin && depth <= s.hitMax) this.sorted[count++] = depth;
        }
      }
      if (count > 0) {
        const depth = this.median(count);
        if (this.surface === 'air' && this.dragRun === 0) this.dragDepth = depth;
        else this.dragDepth += (depth - this.dragDepth) * s.wallBlend;
        this.dragRun += 1;
        this.lastDragSupport = time;
      } else {
        this.dragRun = 0;
      }
    }
    if (this.surface === 'air' && this.dragRun >= s.wallOn) this.surface = 'wall';
    else if (this.surface === 'wall' && time - this.lastDragSupport > s.wallOff) {
      this.surface = 'air';
      this.dragRun = 0;
    }

    this.point.copy(origin).addScaledVector(direction, this.surface === 'wall' ? this.dragDepth : this.grabDistance);
    if (this.surface === 'wall') this.offWall(origin);
    this.heading.set(direction.x, 0, direction.z);
    if (this.heading.lengthSq() < 1e-8) this.heading.copy(this.lastHeading);
    else this.heading.normalize();
    this.face(origin);
    this.distance = this.point.distanceTo(origin);
    this.hold.sighting(this.point, this.turn, this.grabWidth, time);
  }

  /** The finger lifted: the copy stays where it is. */
  drop(): void {
    if (this.state !== 'drag') return;
    this.hold.freeze();
    this.setState('placed');
  }

  // --- internals ---

  private setState(state: PlaceState): void {
    this.state = state;
    this.since = this.time;
  }

  private enterAim(fromWait: boolean): void {
    this.setState('aim');
    this.aimTime = 0;
    this.stillFor = 0;
    this.progress = 0;
    this.gliding = false;
    this.aimed = false;
    this.lastSample = -Infinity; // the first frame samples at once
    this.nearest = Infinity;
    this.nearestAt = -Infinity;
    this.reseed = false;
    // From wait, the page appears straight at the first place it is aimed at, and the first sample alone
    // may put it on a wall. After "Move" it flies from the copy to where the phone points; if the copy was
    // on a wall, the wall is kept, starting at the copy's depth (worked out on the first frame, which has
    // the phone's pose), so a phone still aimed at it does not pull the page off the wall while the first
    // samples come in. With no points on it the page leaves it after wallOff, as anywhere else.
    if (fromWait) this.hold.restart();
    this.quickWall = fromWait;
    this.reseat = !fromWait && this.surface === 'wall';
    if (!this.reseat) {
      this.surface = 'air';
      this.wallRun = 0;
      this.lastSupport = -Infinity;
    }
  }

  private lock(): void {
    this.hold.freeze();
    this.gliding = false;
    this.setState('placed');
    this.progress = 0;
  }

  /** Placed by hand: once the shown page has reached where it was aimed, it is fixed exactly there. */
  private arrive(): void {
    const h = this.hold;
    if (this.state !== 'placed') {
      this.gliding = false;
      return;
    }
    if (h.position.distanceTo(this.lockPoint) > ARRIVED || Math.abs(h.width - this.lockWidth) > ARRIVED) return;
    if (h.quaternion.angleTo(this.lockTurn) > ARRIVED) return;
    h.freeze();
    this.gliding = false;
  }

  /**
   * How fast the phone moves and turns. Both are smoothed before they are measured, so the small fast
   * shake of a hand held still barely counts, while a slow, steady move or turn does.
   */
  private measureMotion(dt: number, position: THREE.Vector3): void {
    if (!this.motionStarted) {
      this.motionStarted = true;
      this.smoothPosition.copy(position);
      this.smoothForward.copy(this.forward);
      return;
    }
    if (dt <= 0) return;
    const k = 1 - Math.exp(-dt / this.s.motionTau);
    this.lastPosition.copy(this.smoothPosition);
    this.smoothPosition.lerp(position, k);
    this.speed += (this.smoothPosition.distanceTo(this.lastPosition) / dt - this.speed) * k;
    this.lastForward.copy(this.smoothForward);
    this.smoothForward.lerp(this.forward, k).normalize();
    this.turnRate += (angleBetween(this.lastForward, this.smoothForward) / DEG / dt - this.turnRate) * k;
  }

  /** Works out the page's place for this frame into point and turn. Returns true if wall and air swapped. */
  private aim(time: number, camera: THREE.Vector3, cameraQuaternion: THREE.Quaternion, hit: HitFn | null): boolean {
    const s = this.s;
    const f = this.forward;
    const pitch = Math.asin(clamp(f.y, -1, 1));

    // The way the phone points, level. Pointing straight down or up, the phone's top edge tells it.
    this.heading.set(f.x, 0, f.z);
    if (this.heading.lengthSq() < 0.05 * 0.05) {
      this.phoneUp.set(0, 1, 0).applyQuaternion(cameraQuaternion);
      const sign = f.y < 0 ? 1 : -1;
      this.heading.set(sign * this.phoneUp.x, 0, sign * this.phoneUp.z);
    }
    if (this.heading.lengthSq() < 1e-8) this.heading.copy(this.lastHeading);
    else this.heading.normalize();
    this.lastHeading.copy(this.heading);

    if (this.reseat) {
      // Just after "Move", with the copy on a wall: the wall starts at the copy's depth ahead of the phone
      // (it sits offWall in front of the wall), if that is a depth a wall could be found at.
      this.reseat = false;
      const depth = this.gap.subVectors(this.hold.position, camera).dot(f) + s.offWall;
      if (Math.abs(pitch) <= s.wallPitch * DEG && depth >= s.hitMin && depth <= s.hitMax) {
        this.wallDepth = depth;
        this.lastSupport = time;
        this.reseed = true;
      } else {
        this.surface = 'air';
        this.wallRun = 0;
        this.lastSupport = -Infinity;
      }
    }

    let wallOn = s.wallOn;
    if (hit && time - this.lastSample >= s.hitInterval - EPS) {
      this.lastSample = time;
      if (Math.abs(pitch) <= s.wallPitch * DEG) this.sample(time, camera, hit);
      if (this.quickWall) wallOn = 1;
    }
    this.quickWall = false;

    let switched = false;
    if (this.surface === 'air' && this.wallRun >= wallOn) {
      this.surface = 'wall';
      switched = true;
    } else if (this.surface === 'wall' && time - this.lastSupport > s.wallOff) {
      this.surface = 'air';
      this.wallRun = 0;
      switched = true;
    }

    if (this.surface === 'wall') {
      this.point.copy(camera).addScaledVector(f, this.wallDepth);
      this.offWall(camera);
    } else {
      const elevation = clamp(pitch, s.aimPitchMin * DEG, s.aimPitchMax * DEG);
      this.direction.copy(this.heading).multiplyScalar(Math.cos(elevation)).addScaledVector(UP, Math.sin(elevation));
      const near = time - this.nearestAt <= s.nearestHold ? this.nearest : Infinity;
      const distance = clamp(Math.min(s.floatDistance, s.nearShare * near), s.hitMin, s.floatDistance);
      this.point.copy(camera).addScaledVector(this.direction, distance);
    }
    this.face(camera);
    this.distance = this.point.distanceTo(camera);
    return switched;
  }

  /**
   * Five hit tests round the screen's centre. A wall sample: at least two points agree on the distance
   * ahead, and two points one above the other are one above the other in the room too (a floor or a desk
   * is not a wall). Too few points is no evidence either way.
   */
  private sample(time: number, camera: THREE.Vector3, hit: HitFn): void {
    const s = this.s;
    const f = this.forward;
    let count = 0;
    let nearest = Infinity;
    for (let i = 0; i < 5; i += 1) {
      const [dx, dy] = this.offsets[i];
      const found = hit(0.5 + dx, 0.5 + dy)[0];
      this.kept[i] = false;
      if (!found) continue;
      const position = this.points[i].set(found.position.x, found.position.y, found.position.z);
      const depth = this.gap.subVectors(position, camera).dot(f);
      if (depth < s.hitMin || depth > s.hitMax) continue;
      this.kept[i] = true;
      this.depths[i] = depth;
      this.sorted[count++] = depth;
      nearest = Math.min(nearest, depth);
    }
    if (count === 0) return;
    if (nearest <= this.nearest || time - this.nearestAt > s.nearestHold) {
      this.nearest = nearest;
      this.nearestAt = time;
    }
    const median = this.median(count);
    const onWall = this.surface === 'wall' && Math.abs(median - this.wallDepth) <= 2 * s.hitAgree;
    if (count < 2) {
      if (onWall) this.lastSupport = time;
      return;
    }
    // The points that agree with the median, and their mean: steadier than the median alone.
    let agree = 0;
    let sum = 0;
    for (let i = 0; i < 5; i += 1) {
      if (!this.kept[i] || Math.abs(this.depths[i] - median) > s.hitAgree) continue;
      agree += 1;
      sum += this.depths[i];
    }
    const depth = agree > 0 ? sum / agree : median;

    // The pair farthest apart up the screen: above and below, else one of them and a point on the middle row.
    const middle = this.kept[CENTRE] ? CENTRE : this.kept[1] ? 1 : this.kept[2] ? 2 : -1;
    let a = -1;
    let b = -1;
    if (this.kept[ABOVE] && this.kept[BELOW]) {
      a = ABOVE;
      b = BELOW;
    } else if (this.kept[ABOVE] && middle >= 0) {
      a = ABOVE;
      b = middle;
    } else if (this.kept[BELOW] && middle >= 0) {
      a = middle;
      b = BELOW;
    }
    let upright: boolean | null = null;
    if (a >= 0) {
      const v = this.gap.subVectors(this.points[a], this.points[b]);
      upright = Math.abs(v.y) >= Math.hypot(v.x, v.z);
    }

    if (agree >= 2 && upright === true) {
      if ((this.surface === 'air' && this.wallRun === 0) || this.reseed) this.wallDepth = depth;
      else this.wallDepth += (depth - this.wallDepth) * s.wallBlend;
      this.reseed = false;
      this.wallRun += 1;
      this.lastSupport = time;
    } else if (agree < 2 || upright === false) {
      this.wallRun = 0; // not a wall: points that disagree, or a floor or desk
    } else if (onWall) {
      this.lastSupport = time;
    }
  }

  /** Moves point off the wall towards the reader, level. */
  private offWall(camera: THREE.Vector3): void {
    this.toReader.set(camera.x - this.point.x, 0, camera.z - this.point.z);
    if (this.toReader.lengthSq() < 1e-8) return;
    this.point.addScaledVector(this.toReader.normalize(), this.s.offWall);
  }

  /** The page's turn: upright, facing the reader round the vertical axis only. */
  private face(camera: THREE.Vector3): void {
    this.toReader.set(camera.x - this.point.x, 0, camera.z - this.point.z);
    if (this.toReader.lengthSq() < 1e-8) this.toReader.copy(this.heading).negate();
    this.toReader.normalize();
    this.side.crossVectors(UP, this.toReader);
    this.basis.makeBasis(this.side, UP, this.toReader);
    this.turn.setFromRotationMatrix(this.basis);
  }

  private widthAt(camera: THREE.Vector3): number {
    const s = this.s;
    return clamp(s.widthPerDistance * this.point.distanceTo(camera), s.minWidth, s.maxWidth);
  }

  /** The median of the first count entries of sorted (sorts them in place). */
  private median(count: number): number {
    const values = this.sorted;
    for (let i = 1; i < count; i += 1) {
      const value = values[i];
      let j = i - 1;
      while (j >= 0 && values[j] > value) {
        values[j + 1] = values[j];
        j -= 1;
      }
      values[j + 1] = value;
    }
    const half = count >> 1;
    return count % 2 ? values[half] : (values[half - 1] + values[half]) / 2;
  }
}
