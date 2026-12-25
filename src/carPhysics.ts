import { findJiefangbeiMonumentAnchor } from './cityDetails';
import {
  collectElevatedJointCaps,
  DeckJointCap,
  getMapVisualGuardrailSegments,
  VisualGuardrailSegment,
} from './elevatedGeometry';
import {
  closestPointOnSeg2D,
  isPointInsideTunnel,
  pointInWater,
} from './geoHelpers';
import { querySurfaceHeight } from './surfaceHeight';
import {
  buildTunnelChains,
  getMapTunnelNetwork,
  getMapTunnelWallSegments,
  getTunnelInnerHalfWidth,
  TUNNEL_BUILDING_COLLISION_CUTOFF_Y,
  TunnelWallSegment,
} from './tunnelChains';
import {
  CarInput,
  CarState,
  CityMapData,
  NormalizedBuilding,
  NormalizedRoad,
  Vec2Tuple,
  VehicleType,
} from './types';

const jointCapsCache = new WeakMap<CityMapData, DeckJointCap[]>();

export function getMapJointCaps(map: CityMapData): DeckJointCap[] {
  let cached = jointCapsCache.get(map);
  if (!cached) {
    cached = collectElevatedJointCaps(map.roads);
    jointCapsCache.set(map, cached);
  }
  return cached;
}

export const CAR_RADIUS = 1.65;
export const SCOOTER_RADIUS = 0.9;
export const CAR_HALF_WIDTH = 1.0;
export const SCOOTER_HALF_WIDTH = 0.55;
/** Extra push-out separation clearance (m) on all wall / guardrail collisions to prevent 0 km/h reverse lock */
export const WALL_COLLISION_SAFETY_GAP = 0.12;

export function getVehicleCollisionRadius(type: VehicleType): number {
  return type === 'scooter' ? SCOOTER_RADIUS : CAR_RADIUS;
}

export function getVehicleHalfWidth(type: VehicleType): number {
  return type === 'scooter' ? SCOOTER_HALF_WIDTH : CAR_HALF_WIDTH;
}

interface GuardrailSpatialGrid {
  cellSize: number;
  cells: Map<string, VisualGuardrailSegment[]>;
}

const guardrailGridCache = new WeakMap<CityMapData, GuardrailSpatialGrid>();
const GUARDRAIL_CELL_SIZE = 40;

function getMapGuardrailGrid(map: CityMapData): GuardrailSpatialGrid {
  let grid = guardrailGridCache.get(map);
  if (!grid) {
    const segs = getMapVisualGuardrailSegments(map);
    const cells = new Map<string, VisualGuardrailSegment[]>();
    const pad = 2.0;
    for (const seg of segs) {
      const x0 = Math.floor((seg.minX - pad) / GUARDRAIL_CELL_SIZE);
      const x1 = Math.floor((seg.maxX + pad) / GUARDRAIL_CELL_SIZE);
      const z0 = Math.floor((seg.minZ - pad) / GUARDRAIL_CELL_SIZE);
      const z1 = Math.floor((seg.maxZ + pad) / GUARDRAIL_CELL_SIZE);
      for (let cx = x0; cx <= x1; cx++) {
        for (let cz = z0; cz <= z1; cz++) {
          const key = `${cx},${cz}`;
          let bucket = cells.get(key);
          if (!bucket) {
            bucket = [];
            cells.set(key, bucket);
          }
          bucket.push(seg);
        }
      }
    }
    grid = { cellSize: GUARDRAIL_CELL_SIZE, cells };
    guardrailGridCache.set(map, grid);
  }
  return grid;
}

interface TunnelWallSpatialGrid {
  cellSize: number;
  cells: Map<string, TunnelWallSegment[]>;
}

const tunnelWallGridCache = new WeakMap<CityMapData, TunnelWallSpatialGrid>();
const TUNNEL_WALL_CELL_SIZE = 40;

function getMapTunnelWallGrid(map: CityMapData): TunnelWallSpatialGrid {
  let grid = tunnelWallGridCache.get(map);
  if (!grid) {
    const segs = getMapTunnelWallSegments(map);
    const cells = new Map<string, TunnelWallSegment[]>();
    const pad = 2.5;
    for (const seg of segs) {
      const x0 = Math.floor((seg.minX - pad) / TUNNEL_WALL_CELL_SIZE);
      const x1 = Math.floor((seg.maxX + pad) / TUNNEL_WALL_CELL_SIZE);
      const z0 = Math.floor((seg.minZ - pad) / TUNNEL_WALL_CELL_SIZE);
      const z1 = Math.floor((seg.maxZ + pad) / TUNNEL_WALL_CELL_SIZE);
      for (let cx = x0; cx <= x1; cx++) {
        for (let cz = z0; cz <= z1; cz++) {
          const key = `${cx},${cz}`;
          let bucket = cells.get(key);
          if (!bucket) {
            bucket = [];
            cells.set(key, bucket);
          }
          bucket.push(seg);
        }
      }
    }
    grid = { cellSize: TUNNEL_WALL_CELL_SIZE, cells };
    tunnelWallGridCache.set(map, grid);
  }
  return grid;
}

function segmentsCross2D(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  cx: number,
  cz: number,
  dx: number,
  dz: number
): boolean {
  const rx = bx - ax;
  const rz = bz - az;
  const sx = dx - cx;
  const sz = dz - cz;
  const denom = rx * sz - rz * sx;
  if (Math.abs(denom) < 1e-8) return false;
  const qpx = cx - ax;
  const qpz = cz - az;
  const t = (qpx * sz - qpz * sx) / denom;
  const u = (qpx * rz - qpz * rx) / denom;
  return t >= 0 && t <= 1 && u >= -0.02 && u <= 1.02;
}

const CELL_SIZE = 100;

export interface BuildingSpatialGrid {
  cellSize: number;
  cells: Map<string, NormalizedBuilding[]>;
}

function cellKey(cx: number, cz: number): string {
  return `${cx},${cz}`;
}

export function buildBuildingSpatialGrid(
  buildings: NormalizedBuilding[],
  cellSize = CELL_SIZE
): BuildingSpatialGrid {
  const cells = new Map<string, NormalizedBuilding[]>();
  for (const b of buildings) {
    if (b.isFloatingSkybridge || b.tunnelClearance === 'portal_removed') continue;
    const x0 = Math.floor((b.minX - CAR_RADIUS) / cellSize);
    const x1 = Math.floor((b.maxX + CAR_RADIUS) / cellSize);
    const z0 = Math.floor((b.minZ - CAR_RADIUS) / cellSize);
    const z1 = Math.floor((b.maxZ + CAR_RADIUS) / cellSize);
    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const key = cellKey(cx, cz);
        let bucket = cells.get(key);
        if (!bucket) {
          bucket = [];
          cells.set(key, bucket);
        }
        bucket.push(b);
      }
    }
  }
  return { cellSize, cells };
}

/**
 * Inserts low-height static street obstacles (such as curbside parked vehicles) into the
 * building spatial grid without modifying map.buildings or vehicle driving physics.
 */
export function addStaticObstaclesToGrid(
  grid: BuildingSpatialGrid,
  obstacles: NormalizedBuilding[]
): void {
  const { cellSize, cells } = grid;
  for (const b of obstacles) {
    const x0 = Math.floor((b.minX - CAR_RADIUS) / cellSize);
    const x1 = Math.floor((b.maxX + CAR_RADIUS) / cellSize);
    const z0 = Math.floor((b.minZ - CAR_RADIUS) / cellSize);
    const z1 = Math.floor((b.maxZ + CAR_RADIUS) / cellSize);
    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const key = cellKey(cx, cz);
        let bucket = cells.get(key);
        if (!bucket) {
          bucket = [];
          cells.set(key, bucket);
        }
        bucket.push(b);
      }
    }
  }
}

export function pointInPolygon(
  px: number,
  pz: number,
  poly: [number, number][]
): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0];
    const zi = poly[i][1];
    const xj = poly[j][0];
    const zj = poly[j][1];
    const intersect =
      zi > pz !== zj > pz &&
      px < ((xj - xi) * (pz - zi)) / (zj - zi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function closestPointOnSegment(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number
): { x: number; z: number; distSq: number } {
  const dx = bx - ax;
  const dz = bz - az;
  const lenSq = dx * dx + dz * dz;
  let t = 0;
  if (lenSq > 1e-9) {
    t = ((px - ax) * dx + (pz - az) * dz) / lenSq;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
  }
  const cx = ax + dx * t;
  const cz = az + dz * t;
  const ox = px - cx;
  const oz = pz - cz;
  return { x: cx, z: cz, distSq: ox * ox + oz * oz };
}

export interface RoadMatch {
  road: NormalizedRoad;
  x: number;
  z: number;
  yaw: number;
  dist: number;
  onBridge: boolean;
}

/**
 * Finds the nearest point and heading along the road network.
 * When `preferMainRoads` is true, restricts search to motorway/trunk/primary/secondary first.
 */
export function findNearestRoad(
  map: CityMapData,
  px: number,
  pz: number,
  preferMainRoads = false
): RoadMatch {
  const search = (minPriority: number): RoadMatch | null => {
    let bestDistSq = Infinity;
    let best: RoadMatch | null = null;

    for (const road of map.roads) {
      if (road.priority < minPriority) continue;
      for (let i = 0; i < road.p.length - 1; i++) {
        const [ax, az] = road.p[i];
        const [bx, bz] = road.p[i + 1];
        const cp = closestPointOnSegment(px, pz, ax, az, bx, bz);
        if (cp.distSq < bestDistSq) {
          bestDistSq = cp.distSq;
          const dx = bx - ax;
          const dz = bz - az;
          // Three.js car faces -Z at yaw=0 -> forward = (-sin(yaw), -cos(yaw))
          const yaw = Math.atan2(-dx, -dz);
          best = {
            road,
            x: cp.x,
            z: cp.z,
            yaw,
            dist: Math.sqrt(cp.distSq),
            onBridge: road.isBridge && cp.distSq <= (road.width * 0.65) ** 2,
          };
        }
      }
    }
    return best;
  };

  if (preferMainRoads) {
    return search(4) ?? search(3) ?? search(0)!;
  }
  return search(0)!;
}

export function isPointInsideAnyBuilding(
  grid: BuildingSpatialGrid,
  x: number,
  z: number,
  padding = 0,
  queryY = 0.24
): boolean {
  const cx = Math.floor(x / grid.cellSize);
  const cz = Math.floor(z / grid.cellSize);
  const candidates = grid.cells.get(cellKey(cx, cz));
  if (!candidates) return false;

  for (const b of candidates) {
    if (b.tunnelClearance === 'portal_removed') continue;
    if (b.height < 2.2 && queryY > b.height + 0.4) continue;
    if (
      (b.tunnelClearance === 'elevated' ||
        (b.baseY ?? 0) >= TUNNEL_BUILDING_COLLISION_CUTOFF_Y) &&
      queryY < TUNNEL_BUILDING_COLLISION_CUTOFF_Y
    ) {
      continue;
    }
    if (
      x < b.minX - padding ||
      x > b.maxX + padding ||
      z < b.minZ - padding ||
      z > b.maxZ + padding
    ) {
      continue;
    }
    if (pointInPolygon(x, z, b.p)) return true;
    if (padding > 0) {
      const pSq = padding * padding;
      for (let i = 0; i < b.p.length; i++) {
        const [ax, az] = b.p[i];
        const [bx, bz] = b.p[(i + 1) % b.p.length];
        if (closestPointOnSegment(x, z, ax, az, bx, bz).distSq < pSq) {
          return true;
        }
      }
    }
  }
  return false;
}

export function findSpawnTransform(
  map: CityMapData,
  grid: BuildingSpatialGrid
): { x: number; y: number; z: number; yaw: number; onBridge: boolean } {
  // Search main road segment midpoints closest to origin (0, 0) that aren't inside buildings
  const candidates: Array<{
    x: number;
    z: number;
    yaw: number;
    distSq: number;
    priority: number;
    isBridge: boolean;
  }> = [];

  for (const road of map.roads) {
    for (let i = 0; i < road.p.length - 1; i++) {
      const [ax, az] = road.p[i];
      const [bx, bz] = road.p[i + 1];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 6) continue;
      const mx = (ax + bx) * 0.5;
      const mz = (az + bz) * 0.5;
      const yaw = Math.atan2(-(bx - ax), -(bz - az));
      candidates.push({
        x: mx,
        z: mz,
        yaw,
        distSq: mx * mx + mz * mz,
        priority: road.priority,
        isBridge: road.isBridge,
      });
    }
  }

  candidates.sort((a, b) => {
    const aMain = a.priority >= 4 ? 0 : a.priority >= 3 ? 1 : 2;
    const bMain = b.priority >= 4 ? 0 : b.priority >= 3 ? 1 : 2;
    if (aMain !== bMain) return aMain - bMain;
    return a.distSq - b.distSq;
  });

  for (const c of candidates) {
    if (!isPointInsideAnyBuilding(grid, c.x, c.z, CAR_RADIUS + 0.5)) {
      const elev = queryRoadElevation(map, c.x, c.z);
      return {
        x: c.x,
        y: elev.y,
        z: c.z,
        yaw: c.yaw,
        onBridge: elev.onBridge,
      };
    }
  }

  const fallback = candidates[0] ?? {
    x: 0,
    z: 0,
    yaw: 0,
    isBridge: false,
  };
  const fallbackElev = queryRoadElevation(map, fallback.x, fallback.z);
  return {
    x: fallback.x,
    y: fallbackElev.y,
    z: fallback.z,
    yaw: fallback.yaw,
    onBridge: fallbackElev.onBridge,
  };
}

export function createInitialCarState(
  spawn: { x: number; y: number; z: number; yaw: number; onBridge?: boolean },
  vehicleType: VehicleType = 'car'
): CarState {
  return {
    x: spawn.x,
    y: spawn.y,
    z: spawn.z,
    vx: 0,
    vz: 0,
    yaw: spawn.yaw,
    speed: 0,
    signedSpeed: 0,
    steerAngle: 0,
    wheelSpin: 0,
    leanAngle: 0,
    isDrifting: false,
    isBraking: false,
    isReversing: false,
    isBoosting: false,
    nitro: 100,
    onBridge: Boolean(spawn.onBridge),
    collided: false,
    guardrailHit: false,
    guardrailHitIntensity: 0,
    aiHit: false,
    driftIntensity: 0,
    brakeStopTimer: 0,
    reverseArmed: false,
    nearBoundary: false,
    vehicleType,
  };
}

export function queryRoadElevation(
  map: CityMapData,
  x: number,
  z: number,
  currentY?: number
): {
  y: number;
  onBridge: boolean;
} {
  const res = querySurfaceHeight(map, x, z, currentY, 2.5);
  return { y: res.y, onBridge: res.onBridge };
}

function resolveBuildingCollisions(
  state: CarState,
  grid: BuildingSpatialGrid,
  radius: number,
  isReversing = false
): boolean {
  let hit = false;
  const radiusSq = radius * radius;
  const seen = new Set<NormalizedBuilding>();

  // Run 2 relaxation passes for clean corner sliding
  for (let pass = 0; pass < 2; pass++) {
    const minCx = Math.floor((state.x - radius) / grid.cellSize);
    const maxCx = Math.floor((state.x + radius) / grid.cellSize);
    const minCz = Math.floor((state.z - radius) / grid.cellSize);
    const maxCz = Math.floor((state.z + radius) / grid.cellSize);
    seen.clear();

    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        const bucket = grid.cells.get(cellKey(cx, cz));
        if (!bucket) continue;
        for (const b of bucket) {
          if (seen.has(b)) continue;
          seen.add(b);
          if (b.tunnelClearance === 'portal_removed') continue;
          if (b.height < 2.2 && state.y > b.height + 0.4) continue;
          if (
            (b.tunnelClearance === 'elevated' ||
              (b.baseY ?? 0) >= TUNNEL_BUILDING_COLLISION_CUTOFF_Y) &&
            state.y < TUNNEL_BUILDING_COLLISION_CUTOFF_Y
          ) {
            continue;
          }
          if (
            state.x < b.minX - radius ||
            state.x > b.maxX + radius ||
            state.z < b.minZ - radius ||
            state.z > b.maxZ + radius
          ) {
            continue;
          }

          let bestDistSq = Infinity;
          let bestX = 0;
          let bestZ = 0;
          for (let i = 0; i < b.p.length; i++) {
            const [ax, az] = b.p[i];
            const [bx, bz] = b.p[(i + 1) % b.p.length];
            const cp = closestPointOnSegment(state.x, state.z, ax, az, bx, bz);
            if (cp.distSq < bestDistSq) {
              bestDistSq = cp.distSq;
              bestX = cp.x;
              bestZ = cp.z;
            }
          }

          const inside = pointInPolygon(state.x, state.z, b.p);
          if (!inside && bestDistSq >= radiusSq) continue;

          hit = true;
          const dist = Math.sqrt(bestDistSq);
          let nx = state.x - bestX;
          let nz = state.z - bestZ;

          if (dist > 1e-5) {
            nx /= dist;
            nz /= dist;
          } else {
            nx = state.x - b.cx;
            nz = state.z - b.cz;
            const cl = Math.hypot(nx, nz) || 1;
            nx /= cl;
            nz /= cl;
          }

          if (inside) {
            nx = -nx;
            nz = -nz;
            const push = dist + radius + WALL_COLLISION_SAFETY_GAP;
            state.x += nx * push;
            state.z += nz * push;
          } else {
            const push = radius - dist + WALL_COLLISION_SAFETY_GAP;
            state.x += nx * push;
            state.z += nz * push;
          }

          // Strictly eliminate ONLY the inward normal component (dot(vel, wallNormal) < 0);
          // NEVER cancel or damp velocity moving away from the wall (dot(vel, wallNormal) >= 0)!
          const vn = state.vx * nx + state.vz * nz;
          if (vn < 0) {
            if (isReversing) {
              state.vx -= nx * vn;
              state.vz -= nz * vn;
            } else {
              state.vx -= nx * vn * 1.18;
              state.vz -= nz * vn * 1.18;
              state.vx *= 0.86;
              state.vz *= 0.86;
            }
          }
        }
      }
    }
  }
  return hit;
}

/**
 * Hard riverbank anti-water collision for ground-level vehicles (y < 1.0).
 * Elevated bridges (y >= 1.0) pass freely above water.
 * Keeps vehicles at least `radius + 1.5m` inland from every river/island shoreline
 * with tangent slide + damped bounce; if deeply trapped inside water, auto-rescues
 * to the nearest valid ground road outside water.
 */
export function enforceWaterBankCollision(
  state: CarState,
  map: CityMapData,
  radius: number
): boolean {
  if (!map.water || map.water.length === 0 || state.y >= 1.0) {
    return false;
  }

  const bankMargin = radius + 1.5;
  const insideWater = pointInWater(state.x, state.z, map.water);

  let bestDistSq = Infinity;
  let bestEx = state.x;
  let bestEz = state.z;

  const checkRing = (ring: Vec2Tuple[]) => {
    for (let i = 0; i < ring.length; i++) {
      const [ax, az] = ring[i];
      const [bx, bz] = ring[(i + 1) % ring.length];
      const cp = closestPointOnSeg2D(state.x, state.z, ax, az, bx, bz);
      if (cp.distSq < bestDistSq) {
        bestDistSq = cp.distSq;
        bestEx = cp.x;
        bestEz = cp.z;
      }
    }
  };

  // Only scan water polygons whose expanded bbox overlaps our query point (fast reject)
  const scanPad = insideWater ? 1500 : bankMargin + 2.0;
  for (const w of map.water) {
    if (
      state.x < w.minX - scanPad ||
      state.x > w.maxX + scanPad ||
      state.z < w.minZ - scanPad ||
      state.z > w.maxZ + scanPad
    ) {
      continue;
    }
    checkRing(w.p);
    for (const hole of w.h) {
      checkRing(hole);
    }
  }

  const dist = Math.sqrt(bestDistSq);
  if (!insideWater && dist >= bankMargin) {
    return false;
  }

  // Deep inside water (e.g. teleported or rare corner): rescue to nearest dry ground road
  if (insideWater && dist > 4.0) {
    let bestRoadDistSq = Infinity;
    let rescueX = state.x;
    let rescueZ = state.z;
    let rescueYaw = state.yaw;
    for (const r of map.roads) {
      if (r.isBridge || r.isRamp) continue;
      for (let i = 0; i < r.p.length - 1; i++) {
        const [ax, az] = r.p[i];
        const [bx, bz] = r.p[i + 1];
        const mx = (ax + bx) * 0.5;
        const mz = (az + bz) * 0.5;
        if (pointInWater(mx, mz, map.water)) continue;
        const dSq = (mx - state.x) ** 2 + (mz - state.z) ** 2;
        if (dSq < bestRoadDistSq) {
          bestRoadDistSq = dSq;
          rescueX = mx;
          rescueZ = mz;
          const dx = r.o === -1 ? ax - bx : bx - ax;
          const dz = r.o === -1 ? az - bz : bz - az;
          rescueYaw = Math.atan2(-dx, -dz);
        }
      }
    }
    state.x = rescueX;
    state.z = rescueZ;
    state.yaw = rescueYaw;
    state.vx = 0;
    state.vz = 0;
    state.speed = 0;
    state.signedSpeed = 0;
    return true;
  }

  // Normal pointing from shoreline edge back toward dry land
  let nx = state.x - bestEx;
  let nz = state.z - bestEz;
  const nLen = Math.hypot(nx, nz);
  if (nLen > 1e-5) {
    nx /= nLen;
    nz /= nLen;
  } else {
    nx = 0;
    nz = 1;
  }
  if (insideWater) {
    nx = -nx;
    nz = -nz;
  }

  state.x = bestEx + nx * (bankMargin + WALL_COLLISION_SAFETY_GAP);
  state.z = bestEz + nz * (bankMargin + WALL_COLLISION_SAFETY_GAP);

  // Tangent slide + damped bounce ONLY when heading into water (vn < 0); never cancel away-from-bank motion
  const vn = state.vx * nx + state.vz * nz;
  if (vn < 0) {
    const tx = -nz;
    const tz = nx;
    const vt = state.vx * tx + state.vz * tz;
    const bounceVn = -vn * 0.25;
    const slideVt = vt * 0.82;
    state.vx = nx * bounceVn + tx * slideVt;
    state.vz = nz * bounceVn + tz * slideVt;
  }

  return true;
}

/**
 * Single-Source-of-Truth physical guardrail containment for elevated bridge decks & ramps:
 * 1. Primary wall: lightweight 2D circle (center = car, radius = carHalfWidth + seg.halfThick)
 *    plus swept-crossing check against the EXACT shared `visualGuardrailSegments` list used to
 *    render 3D guardrails. Wherever a guardrail is visible, 100% of crossings are blocked with
 *    smooth tangent sliding (~15% impact speed loss, never snagging or tunneling).
 * 2. Outer union capsule safety clamp: accounts for vehicle half-width (`carHalfWidth = 1.0m`
 *    car / `0.55m` scooter) with legal center bound `Math.max(2.2, halfWidth - carHalfWidth - 0.15)`
 *    so doors/bumpers glide flush along the inner guardrail face with zero overhang over water.
 */
export function enforceElevatedGuardrails(
  state: CarState,
  map: CityMapData,
  _radius: number,
  prevX?: number,
  prevZ?: number,
  isReversing = false
): { hit: boolean; intensity: number } {
  // Only enforce when meaningfully above ground (not at grounded ramp tips)
  if (state.y <= 0.65) {
    return { hit: false, intensity: 0 };
  }

  const carHalfWidth = getVehicleHalfWidth(state.vehicleType);
  const pX = prevX !== undefined ? prevX : state.x - state.vx * (1 / 60);
  const pZ = prevZ !== undefined ? prevZ : state.z - state.vz * (1 / 60);

  let anyHit = false;
  let maxIntensity = 0;

  // --- Phase 1: Single-Source-of-Truth `visualGuardrailSegments` 2D circle-vs-segment collision ---
  const railGrid = getMapGuardrailGrid(map);
  const seenSegs = new Set<VisualGuardrailSegment>();
  const queryPad = carHalfWidth + 0.55;

  for (let pass = 0; pass < 2; pass++) {
    seenSegs.clear();
    const minX = Math.min(pX, state.x) - queryPad;
    const maxX = Math.max(pX, state.x) + queryPad;
    const minZ = Math.min(pZ, state.z) - queryPad;
    const maxZ = Math.max(pZ, state.z) + queryPad;

    const cx0 = Math.floor(minX / railGrid.cellSize);
    const cx1 = Math.floor(maxX / railGrid.cellSize);
    const cz0 = Math.floor(minZ / railGrid.cellSize);
    const cz1 = Math.floor(maxZ / railGrid.cellSize);

    let passMoved = false;

    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cz = cz0; cz <= cz1; cz++) {
        const bucket = railGrid.cells.get(`${cx},${cz}`);
        if (!bucket) continue;

        for (const seg of bucket) {
          if (seenSegs.has(seg)) continue;
          seenSegs.add(seg);

          // Ignore rails on completely different stacked vertical levels
          if (state.y < seg.minY - 1.1 || state.y > seg.maxY + 1.35) continue;

          const hitRadius = carHalfWidth + seg.halfThick;
          if (
            maxX < seg.minX - hitRadius ||
            minX > seg.maxX + hitRadius ||
            maxZ < seg.minZ - hitRadius ||
            minZ > seg.maxZ + hitRadius
          ) {
            continue;
          }

          const cp = closestPointOnSeg2D(
            state.x,
            state.z,
            seg.ax,
            seg.az,
            seg.bx,
            seg.bz
          );
          const crossed = segmentsCross2D(
            pX,
            pZ,
            state.x,
            state.z,
            seg.ax,
            seg.az,
            seg.bx,
            seg.bz
          );

          if (!crossed && cp.distSq >= hitRadius * hitRadius) continue;

          // Keep vehicle strictly on the side it approached from (prevents tunneling across rail)
          const prevSide =
            (pX - seg.ax) * seg.inNx + (pZ - seg.az) * seg.inNz;
          const sideSign = prevSide >= -0.05 ? 1 : -1;

          let nx = seg.inNx * sideSign;
          let nz = seg.inNz * sideSign;
          const baseX = cp.x;
          const baseZ = cp.z;

          if (!crossed && (cp.t <= 0.001 || cp.t >= 0.999)) {
            const ox = state.x - cp.x;
            const oz = state.z - cp.z;
            const oLen = Math.hypot(ox, oz);
            if (oLen > 1e-5 && ox * nx + oz * nz > 0) {
              nx = ox / oLen;
              nz = oz / oLen;
            }
          }

          // Velocity tangent slide: nx,nz points AWAY from rail back into lane (wallNormal),
          // so strictly eliminate ONLY dot(vel, wallNormal) < 0; NEVER cancel dot(vel, wallNormal) >= 0!
          const vn = state.vx * nx + state.vz * nz;
          const outSpeed = -vn;
          const origSpeedPre = Math.hypot(state.vx, state.vz);
          const pushGap =
            origSpeedPre < 6.0 || isReversing || outSpeed > origSpeedPre * 0.45
              ? WALL_COLLISION_SAFETY_GAP
              : 0.006;

          state.x = baseX + nx * (hitRadius + pushGap);
          state.z = baseZ + nz * (hitRadius + pushGap);
          passMoved = true;

          if (vn < 0) {
            if (isReversing || outSpeed <= 0.05) {
              state.vx -= nx * vn;
              state.vz -= nz * vn;
            } else {
              const tx = -nz;
              const tz = nx;
              const tangentVel = state.vx * tx + state.vz * tz;
              const origSpeed = Math.hypot(state.vx, state.vz);
              const tangentSign = tangentVel >= 0 ? 1 : -1;
              const isHardImpact = outSpeed > 2.5;
              const retainedFactor = isHardImpact ? 0.85 : 0.985;
              const slideSpeed = Math.max(
                Math.abs(tangentVel) * retainedFactor,
                origSpeed * (isHardImpact ? 0.82 : 0.96)
              );
              state.vx = tx * tangentSign * slideSpeed;
              state.vz = tz * tangentSign * slideSpeed;

              const tFx = tx * tangentSign;
              const tFz = tz * tangentSign;
              const tangentYaw = Math.atan2(-tFx, -tFz);
              let dyaw = tangentYaw - state.yaw;
              while (dyaw > Math.PI) dyaw -= Math.PI * 2;
              while (dyaw < -Math.PI) dyaw += Math.PI * 2;
              if (Math.abs(dyaw) < Math.PI * 0.45) {
                state.yaw += dyaw * 0.14;
              }

              anyHit = true;
              maxIntensity = Math.max(maxIntensity, Math.min(1, outSpeed / 12 + 0.18));
            }
          }
        }
      }
    }

    if (!passMoved) break;
  }

  // --- Phase 2: Outer union-capsule containment accounting for vehicle half-width ---
  const VERTICAL_TOL = 1.15;

  let minOverflow = Infinity;
  let bestCx = state.x;
  let bestCz = state.z;
  let bestBoundaryDist = 0;
  let bestNx = 0;
  let bestNz = 0;
  let bestSegY = state.y;

  // 1. Check high V-notch junction caps between merging elevated bridges/ramps
  const jointCaps = getMapJointCaps(map);
  for (const cap of jointCaps) {
    if (cap.y < 2.2 || Math.abs(cap.y - state.y) >= VERTICAL_TOL) continue;
    const ox = state.x - cap.x;
    const oz = state.z - cap.z;
    const dist = Math.hypot(ox, oz);
    const lim = Math.max(2.2, cap.radius - carHalfWidth - 0.15);
    const overflow = dist - lim;
    if (overflow <= 0) {
      return { hit: anyHit, intensity: maxIntensity };
    }
    if (overflow < minOverflow) {
      minOverflow = overflow;
      bestCx = cap.x;
      bestCz = cap.z;
      bestBoundaryDist = lim;
      bestNx = dist > 1e-5 ? ox / dist : 0;
      bestNz = dist > 1e-5 ? oz / dist : 1;
      bestSegY = cap.y;
    }
  }

  // 2. Check every elevated bridge & ramp segment as a union of smooth capsules
  for (const road of map.roads) {
    if (!road.isBridge && !road.isRamp) continue;
    const lim = Math.max(2.2, road.width * 0.5 - carHalfWidth - 0.15);

    for (let i = 0; i < road.p.length - 1; i++) {
      const [ax, az] = road.p[i];
      const [bx, bz] = road.p[i + 1];
      const dx = bx - ax;
      const dz = bz - az;
      const lenSq = dx * dx + dz * dz;
      if (lenSq < 1e-6) continue;

      let t = ((state.x - ax) * dx + (state.z - az) * dz) / lenSq;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;

      const cx = ax + dx * t;
      const cz = az + dz * t;
      const yA = road.py ? road.py[i] : road.yOffset;
      const yB = road.py ? road.py[i + 1] : road.yOffset;
      const segY = yA + (yB - yA) * t;

      // Ignore decks at wildly different vertical levels (stacked viaducts / ground passes)
      if (Math.abs(segY - state.y) >= VERTICAL_TOL) continue;

      const ox = state.x - cx;
      const oz = state.z - cz;
      const dist = Math.hypot(ox, oz);
      const overflow = dist - lim;

      // Inside ANY elevated capsule -> no outer capsule overflow
      if (overflow <= 0) {
        return { hit: anyHit, intensity: maxIntensity };
      }

      if (overflow < minOverflow) {
        minOverflow = overflow;
        bestCx = cx;
        bestCz = cz;
        bestBoundaryDist = lim;
        if (dist > 1e-5) {
          bestNx = ox / dist;
          bestNz = oz / dist;
        } else {
          const len = Math.sqrt(lenSq);
          bestNx = -dz / len;
          bestNz = dx / len;
        }
        bestSegY = segY;
      }
    }
  }

  if (!Number.isFinite(minOverflow) || minOverflow <= 0 || minOverflow > 24) {
    return { hit: anyHit, intensity: maxIntensity };
  }

  // Only permit leaving the elevated union when the car itself has genuinely descended
  // to the grounded end of a ramp (never allow nearby low ramps to disable curve guardrails!)
  if (state.y <= 1.05 && bestSegY <= 0.85) {
    return { hit: anyHit, intensity: maxIntensity };
  }

  // Inward wall normal is (-bestNx, -bestNz), so outSpeed > 0 <=> dot(vel, wallNormal) < 0
  const tx = -bestNz;
  const tz = bestNx;
  const outSpeed = state.vx * bestNx + state.vz * bestNz;
  const origSpeedPre = Math.hypot(state.vx, state.vz);
  const extraGap = origSpeedPre < 6.0 || isReversing ? WALL_COLLISION_SAFETY_GAP : 0.0;

  // Clamp strictly inside the capsule boundary (adding 0.12m safety gap when slow/reversing to prevent wall sticking)
  const safeDist = Math.max(0.5, bestBoundaryDist - extraGap);
  state.x = bestCx + bestNx * safeDist;
  state.z = bestCz + bestNz * safeDist;

  if (outSpeed > 0) {
    if (isReversing || outSpeed <= 0.05) {
      state.vx -= bestNx * outSpeed;
      state.vz -= bestNz * outSpeed;
    } else {
      const tangentVel = state.vx * tx + state.vz * tz;
      const origSpeed = Math.hypot(state.vx, state.vz);
      const tangentSign = tangentVel >= 0 ? 1 : -1;
      // Retain ~85% speed (-15% scrape loss) while sliding cleanly along boundary tangent
      const isHardImpact = outSpeed > 2.5;
      const retainedFactor = isHardImpact ? 0.85 : 0.985;
      const slideSpeed = Math.max(
        Math.abs(tangentVel) * retainedFactor,
        origSpeed * (isHardImpact ? 0.82 : 0.96)
      );
      state.vx = tx * tangentSign * slideSpeed;
      state.vz = tz * tangentSign * slideSpeed;

      // Gently nudge nose yaw toward the slide tangent so player never digs into rail
      const tFx = tx * tangentSign;
      const tFz = tz * tangentSign;
      const tangentYaw = Math.atan2(-tFx, -tFz);
      let dyaw = tangentYaw - state.yaw;
      while (dyaw > Math.PI) dyaw -= Math.PI * 2;
      while (dyaw < -Math.PI) dyaw += Math.PI * 2;
      if (Math.abs(dyaw) < Math.PI * 0.45) {
        state.yaw += dyaw * 0.14;
      }

      const intensity = Math.min(1, outSpeed / 12 + 0.18);
      return { hit: true, intensity: Math.max(maxIntensity, intensity) };
    }
  }

  return { hit: anyHit, intensity: maxIntensity };
}

/**
 * Single-Source-of-Truth physical tunnel inner wall containment (`tu === 1 && !isBridge`):
 * 1. Phase 1: 2D circle-vs-segment + swept crossing collision against the EXACT shared
 *    `tunnelWallSegments` array used by 3D rendering (`chongqingV2.ts`), clamping vehicle
 *    center inside `innerHalfWidth - carHalfWidth - 0.15` and sliding smoothly along the
 *    wall tangent with 12% speed deduction.
 * 2. Phase 2: Airtight union-capsule safety containment across all connected tunnel bores
 *    so repeated corner/wall scraping can NEVER leak a vehicle out through a side wall onto
 *    narrow exterior streets, while leaving every open chain portal 100% free to enter/exit.
 */
export function enforceTunnelWallCollisions(
  state: CarState,
  map: CityMapData,
  prevX?: number,
  prevZ?: number,
  isReversing = false
): { hit: boolean; intensity: number } {
  // Never affect elevated bridges/viaducts passing overhead above tunnels
  if (state.y > 1.5) {
    return { hit: false, intensity: 0 };
  }

  const net = getMapTunnelNetwork(map);
  if (net.roads.length === 0) {
    return { hit: false, intensity: 0 };
  }

  const pX = prevX !== undefined ? prevX : state.x - state.vx * (1 / 60);
  const pZ = prevZ !== undefined ? prevZ : state.z - state.vz * (1 / 60);

  const wasInTunnel = isPointInsideTunnel(map.roads, pX, pZ, state.y, net);
  const nowInTunnel = isPointInsideTunnel(map.roads, state.x, state.z, state.y, net);
  if (!wasInTunnel && !nowInTunnel) {
    return { hit: false, intensity: 0 };
  }

  const carHalfWidth = getVehicleHalfWidth(state.vehicleType);
  // Inner wall face sits at `innerHalfWidth`, so clearance `carHalfWidth + 0.15` clamps
  // vehicle center strictly to `innerHalfWidth - carHalfWidth - 0.15`
  const wallHitRadius = carHalfWidth + 0.15;

  let anyHit = false;
  let maxIntensity = 0;

  // --- Phase 1: Single-Source-of-Truth `tunnelWallSegments` circle + swept crossing collision ---
  const wallGrid = getMapTunnelWallGrid(map);
  const seenSegs = new Set<TunnelWallSegment>();
  const queryPad = wallHitRadius + 0.6;
  const phase1Hits: Array<{ nx: number; nz: number; seg: TunnelWallSegment }> = [];

  for (let pass = 0; pass < 2; pass++) {
    seenSegs.clear();
    const minX = Math.min(pX, state.x) - queryPad;
    const maxX = Math.max(pX, state.x) + queryPad;
    const minZ = Math.min(pZ, state.z) - queryPad;
    const maxZ = Math.max(pZ, state.z) + queryPad;

    const cx0 = Math.floor(minX / wallGrid.cellSize);
    const cx1 = Math.floor(maxX / wallGrid.cellSize);
    const cz0 = Math.floor(minZ / wallGrid.cellSize);
    const cz1 = Math.floor(maxZ / wallGrid.cellSize);

    let passMoved = false;

    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cz = cz0; cz <= cz1; cz++) {
        const bucket = wallGrid.cells.get(`${cx},${cz}`);
        if (!bucket) continue;

        for (const seg of bucket) {
          if (seenSegs.has(seg)) continue;
          seenSegs.add(seg);

          if (
            maxX < seg.minX - wallHitRadius ||
            minX > seg.maxX + wallHitRadius ||
            maxZ < seg.minZ - wallHitRadius ||
            minZ > seg.maxZ + wallHitRadius
          ) {
            continue;
          }

          const prevSide =
            (pX - seg.ax) * seg.inNx + (pZ - seg.az) * seg.inNz;
          // When already inside a tunnel, enforce walls belonging to the active bore from inside
          if (wasInTunnel) {
            if (prevSide < -0.25) continue;
            const roadCp = closestPointOnSeg2D(
              pX,
              pZ,
              seg.roadAx,
              seg.roadAz,
              seg.roadBx,
              seg.roadBz
            );
            const maxReach = seg.innerHalfWidth + 3.2;
            if (roadCp.distSq > maxReach * maxReach) continue;
          } else {
            // Entering a tunnel through an open portal: enforce interior face when inside portal width
            if (prevSide < -0.15) continue;
          }

          const cp = closestPointOnSeg2D(
            state.x,
            state.z,
            seg.ax,
            seg.az,
            seg.bx,
            seg.bz
          );
          const crossed = segmentsCross2D(
            pX,
            pZ,
            state.x,
            state.z,
            seg.ax,
            seg.az,
            seg.bx,
            seg.bz
          );

          if (!crossed && cp.distSq >= wallHitRadius * wallHitRadius) continue;

          let nx = seg.inNx;
          let nz = seg.inNz;

          if (!crossed && (cp.t <= 0.001 || cp.t >= 0.999)) {
            const ox = state.x - cp.x;
            const oz = state.z - cp.z;
            const oLen = Math.hypot(ox, oz);
            if (oLen > 1e-5 && ox * nx + oz * nz > 0) {
              nx = ox / oLen;
              nz = oz / oLen;
            }
          }

          // Strictly eliminate ONLY the velocity component heading INTO the wall (dot(vel, wallNormal) < 0);
          // NEVER cancel or damp velocity moving AWAY from the wall (dot(vel, wallNormal) >= 0)!
          const vn = state.vx * nx + state.vz * nz;
          const intoWallSpeed = -vn;
          const origSpeedPre = Math.hypot(state.vx, state.vz);
          // Push out with full 0.12m safety gap on steep >45° impacts or slow/reverse recovery
          // so the car can NEVER stay wedged at 0 km/h; keep gentle 0.008m rail glide on sweeping high-speed bends.
          const pushGap =
            origSpeedPre < 6.0 || isReversing || intoWallSpeed > origSpeedPre * 0.7
              ? WALL_COLLISION_SAFETY_GAP
              : 0.008;

          state.x = cp.x + nx * (wallHitRadius + pushGap);
          state.z = cp.z + nz * (wallHitRadius + pushGap);
          passMoved = true;
          phase1Hits.push({ nx, nz, seg });

          if (vn < 0) {
            if (isReversing || intoWallSpeed <= 0.05) {
              state.vx -= nx * vn;
              state.vz -= nz * vn;
            } else {
              const tx = -nz;
              const tz = nx;
              const tangentVel = state.vx * tx + state.vz * tz;
              const origSpeed = Math.hypot(state.vx, state.vz);
              const tangentSign = tangentVel >= 0 ? 1 : -1;
              const isHardImpact = intoWallSpeed > 1.8;
              const retainedFactor = isHardImpact ? 0.88 : 0.985;
              const slideSpeed = Math.max(
                Math.abs(tangentVel) * retainedFactor,
                origSpeed * (isHardImpact ? 0.85 : 0.96)
              );
              state.vx = tx * tangentSign * slideSpeed;
              state.vz = tz * tangentSign * slideSpeed;

              const tFx = tx * tangentSign;
              const tFz = tz * tangentSign;
              const tangentYaw = Math.atan2(-tFx, -tFz);
              let dyaw = tangentYaw - state.yaw;
              while (dyaw > Math.PI) dyaw -= Math.PI * 2;
              while (dyaw < -Math.PI) dyaw += Math.PI * 2;
              if (Math.abs(dyaw) < Math.PI * 0.45) {
                state.yaw += dyaw * 0.16;
              }

              anyHit = true;
              maxIntensity = Math.max(
                maxIntensity,
                Math.min(1, intoWallSpeed / 12 + 0.18)
              );
            }
          }
        }
      }
    }

    if (!passMoved) break;
  }

  // Acute V-corner rounded-fillet anti-wedge glide (e.g. narrow Daijiaxiang / Hongyadong branch V-tips):
  // Only triggers when two colliding tunnel wall normals oppose each other (dot < -0.15) AND the
  // vehicle is actively driving forward into the V-corner — NEVER overrides reversing or moving away!
  if (phase1Hits.length >= 2) {
    let worstDot = 1;
    let pairA: { nx: number; nz: number; seg: TunnelWallSegment } | null = null;
    let pairB: { nx: number; nz: number; seg: TunnelWallSegment } | null = null;
    for (let i = 0; i < phase1Hits.length; i++) {
      for (let j = i + 1; j < phase1Hits.length; j++) {
        const a = phase1Hits[i];
        const b = phase1Hits[j];
        if (a.seg === b.seg) continue;
        const d = a.nx * b.nx + a.nz * b.nz;
        if (d < worstDot) {
          worstDot = d;
          pairA = a;
          pairB = b;
        }
      }
    }
    if (pairA && pairB && worstDot < -0.15 && !isReversing) {
      // Compute open-bisector vector pointing cleanly out of the narrow V-tip into the wider bore:
      // for each wall, pick the direction toward the endpoint farther from the opposing wall.
      const sA = pairA.seg;
      const sB = pairB.seg;
      const dA0 = closestPointOnSeg2D(sA.ax, sA.az, sB.ax, sB.az, sB.bx, sB.bz).distSq;
      const dA1 = closestPointOnSeg2D(sA.bx, sA.bz, sB.ax, sB.az, sB.bx, sB.bz).distSq;
      const outAx = dA1 >= dA0 ? sA.ux : -sA.ux;
      const outAz = dA1 >= dA0 ? sA.uz : -sA.uz;

      const dB0 = closestPointOnSeg2D(sB.ax, sB.az, sA.ax, sA.az, sA.bx, sA.bz).distSq;
      const dB1 = closestPointOnSeg2D(sB.bx, sB.bz, sA.ax, sA.az, sA.bx, sA.bz).distSq;
      const outBx = dB1 >= dB0 ? sB.ux : -sB.ux;
      const outBz = dB1 >= dB0 ? sB.uz : -sB.uz;

      let gx = outAx + outBx;
      let gz = outAz + outBz;
      let gLen = Math.hypot(gx, gz);
      if (gLen < 0.2) {
        // Fallback to inward normal bisector
        gx = pairA.nx + pairB.nx;
        gz = pairA.nz + pairB.nz;
        gLen = Math.hypot(gx, gz);
      }
      if (gLen > 1e-4) {
        gx /= gLen;
        gz /= gLen;
        // Gentle rounded-corner glide offset out of the V-tip
        state.x += gx * 0.16;
        state.z += gz * 0.16;

        const curSpeed = Math.hypot(state.vx, state.vz);
        const glideSpeed = Math.max(curSpeed * 0.82, 2.4);
        const alongGlide = state.vx * gx + state.vz * gz;
        if (alongGlide < glideSpeed * 0.65) {
          state.vx = gx * glideSpeed;
          state.vz = gz * glideSpeed;
        }
        const glideYaw = Math.atan2(-gx, -gz);
        let dyaw = glideYaw - state.yaw;
        while (dyaw > Math.PI) dyaw -= Math.PI * 2;
        while (dyaw < -Math.PI) dyaw += Math.PI * 2;
        if (Math.abs(dyaw) < Math.PI * 0.72) {
          state.yaw += dyaw * 0.24;
        }
        anyHit = true;
        maxIntensity = Math.max(maxIntensity, 0.24);
      }
    }
  }

  // --- Phase 2: Airtight union-capsule containment inside tunnels (open portals stay 100% passable) ---
  if (!wasInTunnel) {
    return { hit: anyHit, intensity: maxIntensity };
  }

  // Allow free exit strictly through exposed open tunnel chain portals
  for (const portal of net.portals) {
    const dxP = state.x - portal.x;
    const dzP = state.z - portal.z;
    const outDist = dxP * portal.outX + dzP * portal.outZ;
    const latDist = Math.abs(-dxP * portal.outZ + dzP * portal.outX);
    const openHalfW = Math.max(0.8, portal.halfWidth - carHalfWidth - 0.15);
    if (outDist >= -2.5 && outDist <= 10.0 && latDist <= openHalfW + 0.35) {
      return { hit: anyHit, intensity: maxIntensity };
    }
  }

  let minOverflow = Infinity;
  let bestCx = state.x;
  let bestCz = state.z;
  let bestBoundaryDist = 0;
  let bestNx = 0;
  let bestNz = 0;

  const checkCapsuleSeg = (
    ax: number,
    az: number,
    bx: number,
    bz: number,
    hwA: number,
    hwB: number
  ): boolean => {
    const dx = bx - ax;
    const dz = bz - az;
    const lenSq = dx * dx + dz * dz;
    if (lenSq < 1e-6) return false;

    let t = ((state.x - ax) * dx + (state.z - az) * dz) / lenSq;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;

    const cx = ax + dx * t;
    const cz = az + dz * t;
    const ox = state.x - cx;
    const oz = state.z - cz;
    const dist = Math.hypot(ox, oz);
    const innerHw = hwA + (hwB - hwA) * t;
    const lim = Math.max(1.2, innerHw - carHalfWidth - 0.15);
    const overflow = dist - lim;

    if (overflow <= 0) {
      return true;
    }

    if (overflow < minOverflow) {
      minOverflow = overflow;
      bestCx = cx;
      bestCz = cz;
      bestBoundaryDist = lim;
      if (dist > 1e-5) {
        bestNx = ox / dist;
        bestNz = oz / dist;
      } else {
        const len = Math.sqrt(lenSq);
        bestNx = -dz / len;
        bestNz = dx / len;
      }
    }
    return false;
  };

  for (const chain of net.chains) {
    for (let rLocal = 0; rLocal < chain.roads.length; rLocal++) {
      const road = chain.roads[rLocal];
      const rIdx = chain.roadIndices[rLocal];
      const vhw = net.roadVertexHalfWidths.get(rIdx);
      const baseHw = getTunnelInnerHalfWidth(road);

      for (let i = 0; i < road.p.length - 1; i++) {
        const [ax, az] = road.p[i];
        const [bx, bz] = road.p[i + 1];
        const hwA = vhw ? vhw[i] : baseHw;
        const hwB = vhw ? vhw[i + 1] : baseHw;
        if (checkCapsuleSeg(ax, az, bx, bz, hwA, hwB)) {
          return { hit: anyHit, intensity: maxIntensity };
        }
      }
    }
    for (const conn of chain.connectors) {
      if (checkCapsuleSeg(conn.ax, conn.az, conn.bx, conn.bz, conn.hwA, conn.hwB)) {
        return { hit: anyHit, intensity: maxIntensity };
      }
    }
  }

  if (!Number.isFinite(minOverflow) || minOverflow <= 0 || minOverflow > 18) {
    return { hit: anyHit, intensity: maxIntensity };
  }

  // Inward wall normal is (-bestNx, -bestNz), so outSpeed > 0 <=> dot(vel, wallNormal) < 0;
  // NEVER cancel away-from-wall velocity (outSpeed <= 0)!
  const tx = -bestNz;
  const tz = bestNx;
  const outSpeed = state.vx * bestNx + state.vz * bestNz;
  const origSpeedPre = Math.hypot(state.vx, state.vz);
  const extraGap =
    origSpeedPre < 6.0 || isReversing || outSpeed > origSpeedPre * 0.7
      ? WALL_COLLISION_SAFETY_GAP
      : 0.0;

  // Clamp strictly inside `innerHalfWidth - carHalfWidth - 0.15` (+ 0.12m extra inward separation on impacts/slow/reverse)
  const safeDist = Math.max(0.5, bestBoundaryDist - extraGap);
  state.x = bestCx + bestNx * safeDist;
  state.z = bestCz + bestNz * safeDist;

  if (outSpeed > 0) {
    if (isReversing || outSpeed <= 0.05) {
      state.vx -= bestNx * outSpeed;
      state.vz -= bestNz * outSpeed;
    } else {
      const tangentVel = state.vx * tx + state.vz * tz;
      const origSpeed = Math.hypot(state.vx, state.vz);
      const tangentSign = tangentVel >= 0 ? 1 : -1;
      const isHardImpact = outSpeed > 1.8;
      const retainedFactor = isHardImpact ? 0.88 : 0.985;
      const slideSpeed = Math.max(
        Math.abs(tangentVel) * retainedFactor,
        origSpeed * (isHardImpact ? 0.85 : 0.96)
      );
      state.vx = tx * tangentSign * slideSpeed;
      state.vz = tz * tangentSign * slideSpeed;

      const tFx = tx * tangentSign;
      const tFz = tz * tangentSign;
      const tangentYaw = Math.atan2(-tFx, -tFz);
      let dyaw = tangentYaw - state.yaw;
      while (dyaw > Math.PI) dyaw -= Math.PI * 2;
      while (dyaw < -Math.PI) dyaw += Math.PI * 2;
      if (Math.abs(dyaw) < Math.PI * 0.45) {
        state.yaw += dyaw * 0.16;
      }

      const intensity = Math.min(1, outSpeed / 12 + 0.18);
      return { hit: true, intensity: Math.max(maxIntensity, intensity) };
    }
  }

  return { hit: anyHit, intensity: maxIntensity };
}

export const resolveTunnelWallCollision = enforceTunnelWallCollisions;

export function stepCarPhysics(
  state: CarState,
  input: CarInput,
  dtRaw: number,
  map: CityMapData,
  grid: BuildingSpatialGrid
): CarState {
  const dt = Math.min(Math.max(dtRaw, 0), 0.05);
  if (dt <= 0) return state;

  const isScooter = state.vehicleType === 'scooter';
  const radius = getVehicleCollisionRadius(state.vehicleType);

  // Distinct real-world handling profiles (1 unit = 1m, speed = m/s -> km/h = m/s * 3.6)
  // Sports Car: 52 m/s (187 km/h) base, 58.3 m/s (210 km/h) boost
  // Scooter:    34 m/s (122 km/h) base, 38.9 m/s (140 km/h) boost
  const BASE_MAX_FORWARD = isScooter ? 34 : 52;
  const BOOST_MAX_FORWARD = isScooter ? 38.9 : 58.3;
  const MAX_REVERSE = isScooter ? 12 : 16;
  const BASE_ACCEL = isScooter ? 28 : 34;
  const BOOST_ACCEL = isScooter ? 18 : 22;
  const BRAKE_DECEL = isScooter ? 46 : 42;
  const REVERSE_ACCEL = isScooter ? 16 : 18;
  const MAX_STEER = isScooter ? 0.72 : 0.62;
  const TURN_RATE_BASE = isScooter ? 3.55 : 2.55;
  const NORMAL_GRIP = isScooter ? 10.5 : 8.2;
  const DRIFT_GRIP = isScooter ? 2.8 : 1.65;

  // Forward & Right basis vectors matching Three.js -Z nose at yaw = 0
  const fx = -Math.sin(state.yaw);
  const fz = -Math.cos(state.yaw);
  const rx = Math.cos(state.yaw);
  const rz = -Math.sin(state.yaw);

  // Decompose velocity into local car frame
  let forwardVel = state.vx * fx + state.vz * fz;
  let lateralVel = state.vx * rx + state.vz * rz;

  // Nitro boost state & energy economy (drains while active, recharges driving & faster drifting)
  const isBoosting = input.boost && state.nitro > 1 && (input.throttle || forwardVel > 2);
  const activeMaxForward = isBoosting ? BOOST_MAX_FORWARD : BASE_MAX_FORWARD;

  if (isBoosting) {
    state.nitro = Math.max(0, state.nitro - 32 * dt);
  }

  let isBraking = false;
  let isReversing = false;

  if (input.throttle || isBoosting) {
    state.brakeStopTimer = 0;
    state.reverseArmed = false;
    if (forwardVel < -1) {
      forwardVel += BRAKE_DECEL * dt;
      isBraking = true;
    } else if (forwardVel < activeMaxForward) {
      const speedRatio = Math.min(1, Math.abs(forwardVel) / activeMaxForward);
      const accelCurve = 1 - speedRatio * 0.4;
      forwardVel = Math.min(
        activeMaxForward,
        forwardVel + (BASE_ACCEL * accelCurve + (isBoosting ? BOOST_ACCEL : 0)) * dt
      );
    }
  } else if (input.brake) {
    if (forwardVel > 0.35) {
      // Pure arcade braking down to 0 km/h first — never reverse prematurely
      forwardVel = Math.max(0, forwardVel - BRAKE_DECEL * dt);
      isBraking = true;
      state.brakeStopTimer = 0;
      state.reverseArmed = false;
    } else if (!state.reverseArmed) {
      // Require holding S paused at standstill for ~0.45s (or releasing & pressing again) before reversing
      forwardVel = 0;
      isBraking = true;
      state.brakeStopTimer += dt;
      if (state.brakeStopTimer >= 0.45) {
        state.reverseArmed = true;
      }
    } else {
      forwardVel -= REVERSE_ACCEL * dt;
      isReversing = true;
    }
  } else {
    // Releasing S while stopped arms reverse so a fresh tap starts backing up right away
    state.brakeStopTimer = 0;
    if (Math.abs(forwardVel) < 0.8) {
      state.reverseArmed = true;
    } else {
      state.reverseArmed = false;
    }
    // Natural rolling friction
    const coast = Math.exp(-0.72 * dt);
    forwardVel *= coast;
    if (Math.abs(forwardVel) < 0.08) forwardVel = 0;
  }

  // Handbrake drift deceleration slightly reduces forward speed
  const handbrakeActive = input.drift && Math.abs(forwardVel) > 5;
  if (input.drift) {
    forwardVel *= Math.exp((handbrakeActive ? -0.42 : -2.2) * dt);
    if (Math.abs(forwardVel) > 2) isBraking = true;
  }

  // Clamp speed smoothly (don't snap harshly when boost ends)
  if (forwardVel > activeMaxForward) {
    if (isBoosting) {
      forwardVel = activeMaxForward;
    } else {
      forwardVel += (activeMaxForward - forwardVel) * (1 - Math.exp(-2.8 * dt));
    }
  }
  if (forwardVel < -MAX_REVERSE) forwardVel = -MAX_REVERSE;

  // Steering input (smoothed)
  const steerInput = (input.left ? 1 : 0) - (input.right ? 1 : 0);
  const targetSteer = steerInput * MAX_STEER;
  state.steerAngle += (targetSteer - state.steerAngle) * (1 - Math.exp((isScooter ? -16 : -12) * dt));

  const speedAbs = Math.abs(forwardVel);
  if (speedAbs > 0.25) {
    const dirSign = forwardVel >= 0 ? 1 : -1;
    const lowSpeedRamp = Math.min(1, speedAbs / (isScooter ? 4.8 : 6.5));
    const highSpeedTrim = 1 / (1 + speedAbs * (isScooter ? 0.018 : 0.024));
    const driftTurnBoost = handbrakeActive ? (isScooter ? 1.32 : 1.48) : 1.0;
    const turnRate =
      steerInput * TURN_RATE_BASE * lowSpeedRamp * highSpeedTrim * driftTurnBoost * dirSign;
    state.yaw += turnRate * dt;
  }

  // Smooth scooter lean into corners
  const leanTarget = isScooter
    ? steerInput * Math.min(1, speedAbs / 18) * 0.42
    : 0;
  state.leanAngle += (leanTarget - state.leanAngle) * (1 - Math.exp(-10 * dt));

  // Recompute basis after yaw update
  const nfx = -Math.sin(state.yaw);
  const nfz = -Math.cos(state.yaw);
  const nrx = Math.cos(state.yaw);
  const nrz = -Math.sin(state.yaw);

  // Lateral grip: tight normally, loose & fun when handbrake drifting
  const lateralGrip = handbrakeActive ? DRIFT_GRIP : input.drift ? 3.5 : NORMAL_GRIP;
  lateralVel *= Math.exp(-lateralGrip * dt);

  // Slight slip kick during sharp drift turns
  if (handbrakeActive && steerInput !== 0 && speedAbs > 8) {
    lateralVel += -steerInput * Math.min(10, speedAbs * (isScooter ? 0.2 : 0.28)) * dt * 2.4;
  }

  state.vx = nfx * forwardVel + nrx * lateralVel;
  state.vz = nfz * forwardVel + nrz * lateralVel;

  // Aerodynamic drag
  const aero = Math.exp(-0.08 * dt);
  state.vx *= aero;
  state.vz *= aero;

  // Integrate position (save previous position for swept guardrail crossing check)
  const prevX = state.x;
  const prevZ = state.z;
  state.x += state.vx * dt;
  state.z += state.vz * dt;

  // Hard map boundary clamp at ±(halfSize - 20) -> 1480m on 1500m city map
  const limit = Math.max(100, map.halfSize - 20);
  let boundaryHit = false;
  if (state.x > limit) {
    state.x = limit;
    if (state.vx > 0) state.vx *= -0.35;
    state.vz *= 0.85;
    boundaryHit = true;
  } else if (state.x < -limit) {
    state.x = -limit;
    if (state.vx < 0) state.vx *= -0.35;
    state.vz *= 0.85;
    boundaryHit = true;
  }
  if (state.z > limit) {
    state.z = limit;
    if (state.vz > 0) state.vz *= -0.35;
    state.vx *= 0.85;
    boundaryHit = true;
  } else if (state.z < -limit) {
    state.z = -limit;
    if (state.vz < 0) state.vz *= -0.35;
    state.vx *= 0.85;
    boundaryHit = true;
  }
  state.nearBoundary =
    boundaryHit ||
    Math.abs(state.x) >= limit - 10 ||
    Math.abs(state.z) >= limit - 10;

  // Building collision push-out & slide (narrower radius for scooter)
  const buildingHit = resolveBuildingCollisions(state, grid, radius, isReversing);

  // Hard riverbank anti-water collision (ground level y < 1.0 only; bridges cross above)
  const waterHit = enforceWaterBankCollision(state, map, radius);

  // Elevated bridge/ramp solid physical guardrail containment & tangent slide
  const guardResult = enforceElevatedGuardrails(state, map, radius, prevX, prevZ, isReversing);

  // Tunnel inner wall solid physical containment & tangent slide (Single Source of Truth)
  const tunnelWallResult = enforceTunnelWallCollisions(state, map, prevX, prevZ, isReversing);

  // Single-source-of-truth elevation tracking along sloped bridge decks and ramps
  const elev = querySurfaceHeight(map, state.x, state.z, state.y, 3.0);
  if (elev.y > state.y && elev.y - state.y <= 0.55) {
    // Prevent tires/bumper from sinking underneath ascending bridge ramps
    state.y = elev.y;
  } else {
    state.y += (elev.y - state.y) * (1 - Math.exp(-28 * dt));
  }
  state.onBridge = elev.onBridge;

  // Update derived readouts
  state.signedSpeed = state.vx * nfx + state.vz * nfz;
  state.speed = Math.hypot(state.vx, state.vz);
  state.wheelSpin += (state.signedSpeed / (isScooter ? 0.28 : 0.36)) * dt;
  state.isBraking = isBraking;
  state.isReversing = isReversing && state.signedSpeed < -0.5;
  state.isBoosting = isBoosting;
  state.collided = boundaryHit || buildingHit || waterHit;
  state.guardrailHit = guardResult.hit || tunnelWallResult.hit;
  state.guardrailHitIntensity = Math.max(
    guardResult.intensity,
    tunnelWallResult.intensity
  );
  state.aiHit = false;

  const slip = Math.abs(lateralVel);
  state.isDrifting = handbrakeActive || (slip > 4.2 && state.speed > 10);
  state.driftIntensity = state.isDrifting
    ? Math.min(1, slip / 9 + (handbrakeActive ? 0.35 : 0))
    : 0;

  // Recharge nitro automatically while driving, faster while drifting
  if (!isBoosting) {
    if (state.isDrifting && state.speed > 7) {
      state.nitro = Math.min(100, state.nitro + 22 * dt);
    } else if (state.speed > 4) {
      state.nitro = Math.min(100, state.nitro + 8 * dt);
    }
  }

  return state;
}

export function resetCarToNearestRoad(
  state: CarState,
  map: CityMapData,
  grid: BuildingSpatialGrid
): RoadMatch {
  const radius = getVehicleCollisionRadius(state.vehicleType);
  const caps = getMapJointCaps(map);
  const isNearCap = (px: number, pz: number, pad = 15) =>
    caps.some((c) => Math.hypot(px - c.x, pz - c.z) < c.radius + pad);

  const wasElevated = state.onBridge || state.y > 1.2;
  let match = findNearestRoad(map, state.x, state.z, false);
  let chosenRoad = match.road;
  let rx = match.x;
  let rz = match.z;
  let segAx = match.x;
  let segAz = match.z;
  let segBx = match.x - Math.sin(match.yaw);
  let segBz = match.z - Math.cos(match.yaw);
  let targetYHint: number | undefined = match.road.isBridge ? match.road.yOffset : 0.24;

  // Locate exact closest segment tangent on match.road (or prefer highest straight elevated bridge when near one)
  if (wasElevated) {
    let bestScore = Infinity;
    let foundElev = false;
    for (const r of map.roads) {
      if (!r.isBridge) continue;
      for (let i = 0; i < r.p.length - 1; i++) {
        const [ax, az] = r.p[i];
        const [bx, bz] = r.p[i + 1];
        const segLen = Math.hypot(bx - ax, bz - az);
        if (segLen < 12) continue;
        const cp = closestPointOnSeg2D(state.x, state.z, ax, az, bx, bz);
        const dist = Math.sqrt(cp.distSq);
        if (dist > 50) continue;
        // Prefer straight segment with >= 15m clearance ahead & behind from caps
        const fracs = segLen >= 40 ? [0.5, 0.35, 0.65] : [0.5];
        for (const t of fracs) {
          const cx = ax + (bx - ax) * t;
          const cz = az + (bz - az) * t;
          const clearAhead = segLen * (1 - t);
          const clearBehind = segLen * t;
          const capPenalty = isNearCap(cx, cz, 12) ? 65 : 0;
          const shortPenalty = (clearAhead < 15 || clearBehind < 15) ? 40 : 0;
          const segY = r.py ? r.py[i] + (r.py[i + 1] - r.py[i]) * t : r.yOffset;
          const dCar = Math.hypot(cx - state.x, cz - state.z);
          const score = dCar + capPenalty + shortPenalty - segY * 4.0;
          if (score < bestScore) {
            bestScore = score;
            foundElev = true;
            chosenRoad = r;
            rx = cx;
            rz = cz;
            segAx = ax;
            segAz = az;
            segBx = bx;
            segBz = bz;
            targetYHint = segY;
          }
        }
      }
    }
    if (foundElev) {
      match = {
        road: chosenRoad,
        x: rx,
        z: rz,
        yaw: match.yaw,
        dist: Math.hypot(rx - state.x, rz - state.z),
        onBridge: true,
      };
    }
  } else {
    // Ground reset: grab exact segment endpoints so o === -1 direction flip is 100% accurate
    let bestDSq = Infinity;
    for (let i = 0; i < chosenRoad.p.length - 1; i++) {
      const [ax, az] = chosenRoad.p[i];
      const [bx, bz] = chosenRoad.p[i + 1];
      const cp = closestPointOnSeg2D(rx, rz, ax, az, bx, bz);
      if (cp.distSq < bestDSq) {
        bestDSq = cp.distSq;
        segAx = ax;
        segAz = az;
        segBx = bx;
        segBz = bz;
      }
    }
  }

  // Strictly align heading yaw with segment tangent; flip when one-way o === -1
  let tdx = segBx - segAx;
  let tdz = segBz - segAz;
  if (Math.hypot(tdx, tdz) < 1e-4) {
    tdx = -Math.sin(match.yaw);
    tdz = -Math.cos(match.yaw);
  }
  if (chosenRoad.o === -1) {
    tdx = -tdx;
    tdz = -tdz;
  }
  let ryaw = Math.atan2(-tdx, -tdz);

  // Two-way road: shift gently to right-hand lane if clear of buildings & water
  if (chosenRoad.o === undefined) {
    const laneOff = Math.min(1.6, chosenRoad.width * 0.18);
    const lx = rx + Math.cos(ryaw) * laneOff;
    const lz = rz - Math.sin(ryaw) * laneOff;
    const inWater = !chosenRoad.isBridge && map.water.length > 0 && pointInWater(lx, lz, map.water);
    if (!inWater && !isPointInsideAnyBuilding(grid, lx, lz, radius + 0.2)) {
      rx = lx;
      rz = lz;
    }
  }

  const badGroundWater = !chosenRoad.isBridge && map.water.length > 0 && pointInWater(rx, rz, map.water);
  if (isPointInsideAnyBuilding(grid, rx, rz, radius) || badGroundWater) {
    const safeSpawn = findSpawnTransform(map, grid);
    rx = safeSpawn.x;
    rz = safeSpawn.z;
    ryaw = safeSpawn.yaw;
    targetYHint = safeSpawn.onBridge ? safeSpawn.y : 0.24;
  }

  const limit = Math.max(100, map.halfSize - 21);
  rx = Math.max(-limit, Math.min(limit, rx));
  rz = Math.max(-limit, Math.min(limit, rz));

  const resetElev = querySurfaceHeight(map, rx, rz, targetYHint, 2.5);
  state.x = rx;
  state.y = resetElev.y;
  state.z = rz;
  state.yaw = ryaw;
  state.vx = 0;
  state.vz = 0;
  state.speed = 0;
  state.signedSpeed = 0;
  state.steerAngle = 0;
  state.leanAngle = 0;
  state.wheelSpin = 0;
  state.isDrifting = false;
  state.isBraking = false;
  state.isReversing = false;
  state.isBoosting = false;
  state.onBridge = resetElev.onBridge;
  state.collided = false;
  state.guardrailHit = false;
  state.guardrailHitIntensity = 0;
  state.aiHit = false;
  state.driftIntensity = 0;
  state.brakeStopTimer = 0;
  state.reverseArmed = false;
  state.nearBoundary = false;
  return { ...match, x: rx, z: rz, yaw: ryaw, onBridge: resetElev.onBridge };
}

export type TeleportPreset = 1 | 2 | 3 | 4 | 5 | 7;

function clearCarMotionState(state: CarState): void {
  state.vx = 0;
  state.vz = 0;
  state.speed = 0;
  state.signedSpeed = 0;
  state.steerAngle = 0;
  state.leanAngle = 0;
  state.wheelSpin = 0;
  state.isDrifting = false;
  state.isBraking = false;
  state.isReversing = false;
  state.isBoosting = false;
  state.collided = false;
  state.guardrailHit = false;
  state.guardrailHitIntensity = 0;
  state.aiHit = false;
  state.driftIntensity = 0;
  state.brakeStopTimer = 0;
  state.reverseArmed = false;
  state.nearBoundary = false;
}

/**
 * Clean test teleport presets (same full state zeroing as R reset):
 * - 1: Straight wide span start of Qiansimen Bridge (千厮门大桥) facing across river
 * - 2: Huanghuayuan Bridge (黄花园大桥) elevated deck facing along bridge
 * - 3: Closest dry ground riverside road on the Yangtze River side facing toward water edge
 * - 4: Xinyi Street ramp (信义街) straight approach
 * - 5: ~32-35m straight in open air outside Linjiangmen tunnel portal facing inward
 * - 7: ~45m open ground approach at Jiefangbei Square (解放碑步行街·民权路) facing monument tower
 */
export function teleportCarToPreset(
  state: CarState,
  map: CityMapData,
  grid: BuildingSpatialGrid,
  preset: TeleportPreset
): RoadMatch {
  const limit = Math.max(100, map.halfSize - 60);
  const radius = getVehicleCollisionRadius(state.vehicleType);

  let chosenRoad: NormalizedRoad | null = null;
  let rx = state.x;
  let rz = state.z;
  let ryaw = state.yaw;
  let targetYHint: number | undefined = 0.24;

  if (preset === 1 || preset === 2) {
    const keyword = preset === 1 ? '千厮门' : '黄花园';
    let bestSpanLen = -1;
    let bestAx = 0;
    let bestAz = 0;
    let bestBx = 0;
    let bestBz = 0;
    let bestY = 3.28;
    for (const r of map.roads) {
      if (!r.isBridge || !r.n || !r.n.includes(keyword)) continue;
      for (let i = 0; i < r.p.length - 1; i++) {
        const [ax, az] = r.p[i];
        const [bx, bz] = r.p[i + 1];
        const y0 = r.py ? r.py[i] : r.yOffset;
        const y1 = r.py ? r.py[i + 1] : r.yOffset;
        if (y0 < 2.2 || y1 < 2.2) continue;
        const len = Math.hypot(bx - ax, bz - az);
        if (len > bestSpanLen) {
          bestSpanLen = len;
          chosenRoad = r;
          bestAx = ax;
          bestAz = az;
          bestBx = bx;
          bestBz = bz;
          bestY = Math.max(y0, y1);
        }
      }
    }

    if (chosenRoad && bestSpanLen > 0) {
      // Place cleanly on the wide straight span safely inside map boundaries
      const tStart = preset === 1 ? 0.18 : 0.56;
      let px = bestAx + (bestBx - bestAx) * tStart;
      let pz = bestAz + (bestBz - bestAz) * tStart;
      if (Math.abs(px) > limit || Math.abs(pz) > limit) {
        // Slide along segment until well inside safe boundary
        for (const t of [0.65, 0.5, 0.4, 0.75, 0.3, 0.82]) {
          const cx = bestAx + (bestBx - bestAx) * t;
          const cz = bestAz + (bestBz - bestAz) * t;
          if (Math.abs(cx) <= limit && Math.abs(cz) <= limit) {
            px = cx;
            pz = cz;
            break;
          }
        }
      }
      rx = px;
      rz = pz;
      const dx = chosenRoad.o === -1 ? bestAx - bestBx : bestBx - bestAx;
      const dz = chosenRoad.o === -1 ? bestAz - bestBz : bestBz - bestAz;
      ryaw = Math.atan2(-dx, -dz);
      targetYHint = bestY;
    }
  } else if (preset === 3) {
    // Preset 3: Ground riverside road closest to the Yangtze River edge, strictly dry & clear of buildings
    const waterPolys = map.water || [];
    let bestWaterDist = Infinity;
    let bestWaterX = 0;
    let bestWaterZ = 0;

    for (const r of map.roads) {
      if (r.isBridge || r.isRamp) continue;
      const isYangtzeNamed =
        r.n &&
        (r.n.includes('长江滨江') ||
          r.n.includes('长滨路') ||
          r.n.includes('南滨路'));
      if (!isYangtzeNamed) continue;

      for (let i = 0; i < r.p.length - 1; i++) {
        const mx = (r.p[i][0] + r.p[i + 1][0]) * 0.5;
        const mz = (r.p[i][1] + r.p[i + 1][1]) * 0.5;
        if (Math.abs(mx) > limit - 60 || Math.abs(mz) > limit - 60) continue;
        if (waterPolys.length > 0 && pointInWater(mx, mz, waterPolys)) continue;
        if (isPointInsideAnyBuilding(grid, mx, mz, radius + 0.6)) continue;

        let localBest = Infinity;
        let wxBest = mx;
        let wzBest = mz;
        for (const wp of waterPolys) {
          for (const [wx, wz] of wp.p) {
            const d = Math.hypot(wx - mx, wz - mz);
            if (d < localBest) {
              localBest = d;
              wxBest = wx;
              wzBest = wz;
            }
          }
        }
        if (localBest < bestWaterDist) {
          bestWaterDist = localBest;
          chosenRoad = r;
          rx = mx;
          rz = mz;
          bestWaterX = wxBest;
          bestWaterZ = wzBest;
          targetYHint = 0.24;
        }
      }
    }

    if (chosenRoad) {
      // Face directly toward the nearest Yangtze riverbank edge so W tests water blocking immediately
      const dx = bestWaterX - rx;
      const dz = bestWaterZ - rz;
      if (Math.hypot(dx, dz) > 0.5) {
        ryaw = Math.atan2(-dx, -dz);
      }
    }
  } else if (preset === 4) {
    // Preset 4: Xinyi Street ramp (信义街) straight approach ~40m before curve apex
    const xinyi = map.roads.find((r) => r.isBridge && r.n && r.n.includes('信义') && r.p.length >= 4);
    if (xinyi) {
      chosenRoad = xinyi;
      const startIdx = Math.min(2, xinyi.p.length - 3);
      const lookIdx = Math.min(startIdx + 4, xinyi.p.length - 1);
      rx = xinyi.p[startIdx][0];
      rz = xinyi.p[startIdx][1];
      const dx = xinyi.p[lookIdx][0] - rx;
      const dz = xinyi.p[lookIdx][1] - rz;
      ryaw = Math.atan2(-dx, -dz);
      targetYHint = xinyi.py ? xinyi.py[startIdx] : xinyi.yOffset;
    }
  } else if (preset === 7) {
    // Preset 7: Open ground approach ~45m from Jiefangbei Monument Tower facing dead-ahead at the tower
    const anchor = findJiefangbeiMonumentAnchor(map);
    if (anchor) {
      const walkways = map.walkways || [];
      let bestScore = -Infinity;
      let bestX = anchor.x;
      let bestZ = anchor.z + 45;
      let foundSpot = false;

      for (let deg = 0; deg < 360; deg += 5) {
        const rad = (deg * Math.PI) / 180;
        const sSin = Math.sin(rad);
        const sCos = Math.cos(rad);
        // ~45m from Jiefangbei Monument Square terrace edge (pedestalRadius ~11.8m => ~56-58m from center)
        // frames the ENTIRE octagonal tower + 4 illuminated clock dials cleanly below the top HUD bar!
        for (const dist of [56, 58, 54, 52, 48, 45]) {
          const px = anchor.x + sSin * dist;
          const pz = anchor.z + sCos * dist;
          const camX = anchor.x + sSin * (dist + 13.5);
          const camZ = anchor.z + sCos * (dist + 13.5);
          if (Math.abs(px) > limit || Math.abs(pz) > limit) continue;
          if (map.water.length > 0 && pointInWater(px, pz, map.water)) continue;
          if (isPointInsideAnyBuilding(grid, px, pz, radius + 1.15)) continue;
          if (isPointInsideAnyBuilding(grid, camX, camZ, 2.3)) continue;

          const surf = querySurfaceHeight(map, px, pz, 0.24, 3.0);
          if (surf.onBridge || surf.road?.isTunnel) continue;

          // Clear sightline from car all the way to monument pedestal
          let losOk = true;
          const clearMin = Math.max(15.5, anchor.pedestalRadius + 3.8);
          for (let d = clearMin; d < dist; d += 2.0) {
            const lx = anchor.x + sSin * d;
            const lz = anchor.z + sCos * d;
            if (isPointInsideAnyBuilding(grid, lx, lz, 1.8)) {
              losOk = false;
              break;
            }
          }
          if (!losOk) continue;

          // Prefer south/southwest Minquan Rd corridor facing the front (+Z) inscribed plaque & clock dials
          let walkBonus = 0;
          for (const w of walkways) {
            for (let wi = 0; wi < w.p.length - 1; wi++) {
              const dSq = closestPointOnSeg2D(
                px,
                pz,
                w.p[wi][0],
                w.p[wi][1],
                w.p[wi + 1][0],
                w.p[wi + 1][1]
              ).distSq;
              if (dSq < 16) {
                walkBonus = Math.max(walkBonus, w.n?.includes('民权') ? 10 : 5);
              }
            }
          }
          const score =
            sCos * 25 +
            walkBonus -
            Math.abs(dist - 56) * 4;
          if (score > bestScore) {
            bestScore = score;
            bestX = px;
            bestZ = pz;
            foundSpot = true;
          }
          break;
        }
      }

      if (foundSpot) {
        rx = bestX;
        rz = bestZ;
        ryaw = Math.atan2(-(anchor.x - rx), -(anchor.z - rz));
        targetYHint = 0.24;
        // Associate nearest ground road for RoadMatch metadata
        let nearestRoadDistSq = Infinity;
        for (const r of map.roads) {
          if (r.isBridge || r.isTunnel) continue;
          for (let i = 0; i < r.p.length - 1; i++) {
            const dSq = closestPointOnSeg2D(
              rx,
              rz,
              r.p[i][0],
              r.p[i][1],
              r.p[i + 1][0],
              r.p[i + 1][1]
            ).distSq;
            if (dSq < nearestRoadDistSq) {
              nearestRoadDistSq = dSq;
              chosenRoad = r;
            }
          }
        }
      }
    }
  } else {
    // Preset 5: ~32-35m straight in open air outside an exposed tunnel portal facing directly inward
    const net = buildTunnelChains(map.roads, 6.0);
    const preferredOrder = ['临江门地下道', '朝天门隧道', '千厮门隧道', '东水门地下道'];
    const scored = net.portals
      .map((p) => {
        const prefIdx = preferredOrder.findIndex((kw) => p.name.includes(kw));
        const distOut = 32;
        const px = p.x + p.outX * distOut;
        const pz = p.z + p.outZ * distOut;
        const blocked =
          Math.abs(px) > limit ||
          Math.abs(pz) > limit ||
          (map.water.length > 0 && pointInWater(px, pz, map.water)) ||
          isPointInsideAnyBuilding(grid, px, pz, radius + 0.6);

        // Verify open-air sightline & flat approach so car neither hides behind a bridge hump
        // nor lands inside an intersecting underground tunnel spur.
        let maxY = -Infinity;
        let minY = Infinity;
        let hitsBridge = false;
        let hitsTunnel = false;
        for (let d = 6; d <= distOut; d += 6) {
          const sx = p.x + p.outX * d;
          const sz = p.z + p.outZ * d;
          const surf = querySurfaceHeight(map, sx, sz, 0.24, 3.0);
          if (surf.y > maxY) maxY = surf.y;
          if (surf.y < minY) minY = surf.y;
          if (surf.onBridge) hitsBridge = true;
          if (surf.road?.isTunnel) hitsTunnel = true;
        }
        const spawnSurf = querySurfaceHeight(map, px, pz, 0.24, 3.0);
        const hasHump = maxY - minY > 0.9 || hitsBridge;
        const inTunnel = hitsTunnel || Boolean(spawnSurf.road?.isTunnel);
        const offRoad = !spawnSurf.road;

        const score =
          (prefIdx >= 0 ? prefIdx * 10 : 100) +
          (blocked ? 500 : 0) +
          (hasHump ? 200 : 0) +
          (inTunnel ? 300 : 0) +
          (offRoad ? 80 : 0);
        return { portal: p, px, pz, blocked, hasHump, score };
      })
      .sort((a, b) => a.score - b.score);

    const best = scored[0];
    if (best) {
      chosenRoad = map.roads[best.portal.roadIdx];
      rx = best.px;
      rz = best.pz;
      // Face strictly INTO the tunnel portal opening!
      ryaw = Math.atan2(-best.portal.inX, -best.portal.inZ);
      targetYHint = 0.24;
    }
  }

  if (!chosenRoad) {
    return resetCarToNearestRoad(state, map, grid);
  }

  const elev = querySurfaceHeight(map, rx, rz, targetYHint, 3.0);
  state.x = rx;
  state.y = elev.y;
  state.z = rz;
  state.yaw = ryaw;
  clearCarMotionState(state);
  state.onBridge = elev.onBridge;
  return {
    road: chosenRoad,
    x: rx,
    z: rz,
    yaw: ryaw,
    dist: 0,
    onBridge: elev.onBridge,
  };
}

export function speedToKmh(speedMs: number): number {
  return Math.round(Math.abs(speedMs) * 3.6);
}
