import {
  collectElevatedJointCaps,
  DeckJointCap,
} from './elevatedGeometry';
import {
  closestPointOnSeg2D,
  pointInWater,
} from './geoHelpers';
import { querySurfaceHeight } from './surfaceHeight';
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

export function getVehicleCollisionRadius(type: VehicleType): number {
  return type === 'scooter' ? SCOOTER_RADIUS : CAR_RADIUS;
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
    if (b.isFloatingSkybridge) continue;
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
  padding = 0
): boolean {
  const cx = Math.floor(x / grid.cellSize);
  const cz = Math.floor(z / grid.cellSize);
  const candidates = grid.cells.get(cellKey(cx, cz));
  if (!candidates) return false;

  for (const b of candidates) {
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
  radius: number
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
            const push = dist + radius + 0.05;
            state.x += nx * push;
            state.z += nz * push;
          } else {
            const push = radius - dist + 0.02;
            state.x += nx * push;
            state.z += nz * push;
          }

          // Slide smoothly along wall tangent with moderate damping
          const vn = state.vx * nx + state.vz * nz;
          if (vn < 0) {
            state.vx -= nx * vn * 1.18;
            state.vz -= nz * vn * 1.18;
            state.vx *= 0.86;
            state.vz *= 0.86;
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

  state.x = bestEx + nx * (bankMargin + 0.05);
  state.z = bestEz + nz * (bankMargin + 0.05);

  // Tangent slide + damped bounce away from river embankment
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
 * Physical guardrail anti-fall containment for elevated bridge decks & ramps.
 * Solid unbreakable containment: strictly clamps vehicle within
 * (halfWidth - carHalfWidth) against the union of all elevated decks & high joint caps.
 * Projects velocity along the guardrail tangent retaining ~80% speed on impact.
 */
export function enforceElevatedGuardrails(
  state: CarState,
  map: CityMapData,
  radius: number
): { hit: boolean; intensity: number } {
  // Only enforce when meaningfully above ground (not at grounded ramp tips)
  if (state.y <= 0.65) {
    return { hit: false, intensity: 0 };
  }

  let bestGap = Infinity;
  let bestClampedX = state.x;
  let bestClampedZ = state.z;
  let bestUx = 0;
  let bestUz = -1;
  let bestOutNx = 0;
  let bestOutNz = 0;

  let insideAny = false;
  let nearGroundedExit = false;

  // Treat high V-notch junction caps between merging elevated bridges/ramps as connected
  const jointCaps = getMapJointCaps(map);
  for (const cap of jointCaps) {
    if (cap.y < 2.2 || Math.abs(cap.y - state.y) > 2.4) continue;
    const dx = state.x - cap.x;
    const dz = state.z - cap.z;
    const lim = Math.max(2.0, cap.radius - radius * 0.45);
    if (dx * dx + dz * dz <= lim * lim) {
      insideAny = true;
      break;
    }
  }

  if (!insideAny) {
    for (const road of map.roads) {
      if (!road.isBridge && !road.isRamp) continue;
      // Solid unbreakable edge strictly inside the rendered guardrail
      const effHalfW = Math.max(3.1, road.width * 0.5 - radius * 0.65);

      for (let i = 0; i < road.p.length - 1; i++) {
        const [ax, az] = road.p[i];
        const [bx, bz] = road.p[i + 1];
        const dx = bx - ax;
        const dz = bz - az;
        const lenSq = dx * dx + dz * dz;
        if (lenSq < 1e-6) continue;
        const len = Math.sqrt(lenSq);
        const ux = dx / len;
        const uz = dz / len;

        let t = ((state.x - ax) * dx + (state.z - az) * dz) / lenSq;
        if (t < 0) t = 0;
        else if (t > 1) t = 1;

        const cx = ax + dx * t;
        const cz = az + dz * t;
        const yA = road.py ? road.py[i] : road.yOffset;
        const yB = road.py ? road.py[i + 1] : road.yOffset;
        const segY = yA + (yB - yA) * t;

        // Ignore decks at wildly different vertical levels (e.g. stacked viaducts)
        if (Math.abs(segY - state.y) > 2.4) continue;

        const ox = state.x - cx;
        const oz = state.z - cz;
        const dist = Math.hypot(ox, oz);

        if (dist <= effHalfW + 0.02) {
          insideAny = true;
          break;
        }

        // If near the grounded end of a ramp, allow smooth exit onto ground street
        if (segY <= 0.9 && dist <= effHalfW + 3.5) {
          nearGroundedExit = true;
        }

        const gap = dist - effHalfW;
        if (gap < bestGap) {
          bestGap = gap;
          const nx = dist > 1e-5 ? ox / dist : -uz;
          const nz = dist > 1e-5 ? oz / dist : ux;
          bestOutNx = nx;
          bestOutNz = nz;
          bestClampedX = cx + nx * (effHalfW - 0.04);
          bestClampedZ = cz + nz * (effHalfW - 0.04);
          bestUx = ux;
          bestUz = uz;
        }
      }
      if (insideAny) break;
    }
  }

  if (insideAny || nearGroundedExit || !Number.isFinite(bestGap)) {
    return { hit: false, intensity: 0 };
  }

  // Only clamp if within reasonable proximity of a bridge/ramp edge
  if (bestGap > 24) {
    return { hit: false, intensity: 0 };
  }

  state.x = bestClampedX;
  state.z = bestClampedZ;

  // Project velocity onto guardrail tangent, retaining ~80% speed on impact
  const outSpeed = state.vx * bestOutNx + state.vz * bestOutNz;
  const tangentDot = state.vx * bestUx + state.vz * bestUz;

  if (outSpeed > 0.05) {
    const origSpeed = Math.hypot(state.vx, state.vz);
    const tangentSign = tangentDot >= 0 ? 1 : -1;
    const isHardImpact = outSpeed > 2.5;
    const retainedFactor = isHardImpact ? 0.80 : 0.985;
    const slideSpeed = Math.max(
      Math.abs(tangentDot) * retainedFactor,
      origSpeed * (isHardImpact ? 0.78 : 0.96)
    );
    state.vx = bestUx * tangentSign * slideSpeed;
    state.vz = bestUz * tangentSign * slideSpeed;

    // Gently nudge nose yaw toward the guardrail tangent so player never digs in
    const tFx = bestUx * tangentSign;
    const tFz = bestUz * tangentSign;
    const tangentYaw = Math.atan2(-tFx, -tFz);
    let dyaw = tangentYaw - state.yaw;
    while (dyaw > Math.PI) dyaw -= Math.PI * 2;
    while (dyaw < -Math.PI) dyaw += Math.PI * 2;
    if (Math.abs(dyaw) < Math.PI * 0.45) {
      state.yaw += dyaw * 0.16;
    }

    const intensity = Math.min(1, outSpeed / 12 + 0.18);
    return { hit: true, intensity };
  }

  return { hit: false, intensity: 0 };
}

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

  // Integrate position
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
  const buildingHit = resolveBuildingCollisions(state, grid, radius);

  // Hard riverbank anti-water collision (ground level y < 1.0 only; bridges cross above)
  const waterHit = enforceWaterBankCollision(state, map, radius);

  // Elevated bridge/ramp solid physical guardrail containment & tangent slide
  const guardResult = enforceElevatedGuardrails(state, map, radius);

  // Single-source-of-truth elevation tracking along sloped bridge decks and ramps
  const elev = querySurfaceHeight(map, state.x, state.z, state.y, 2.5);
  if (elev.y > state.y && elev.y - state.y <= 0.4) {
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
  state.guardrailHit = guardResult.hit;
  state.guardrailHitIntensity = guardResult.intensity;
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

export function speedToKmh(speedMs: number): number {
  return Math.round(Math.abs(speedMs) * 3.6);
}
