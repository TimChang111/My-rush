import {
  collectElevatedJointCaps,
  DeckJointCap,
} from './elevatedGeometry';
import {
  CarInput,
  CarState,
  CityMapData,
  NormalizedBuilding,
  NormalizedRoad,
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
  let hasMatch = false;
  let bestDistDiff = Infinity;
  let bestY = 0.24;
  let bestOnBridge = false;

  let fallbackGroundY = 0.24;
  let foundGround = false;
  let highestElevatedY = -Infinity;
  let foundElevated = false;

  for (const road of map.roads) {
    const isElev = Boolean(road.isBridge || road.isRamp);
    const halfW = isElev ? road.width * 0.5 + 2.2 : road.width * 0.65;
    const halfWSq = halfW * halfW;
    for (let i = 0; i < road.p.length - 1; i++) {
      const [ax, az] = road.p[i];
      const [bx, bz] = road.p[i + 1];
      const minX = Math.min(ax, bx) - halfW;
      const maxX = Math.max(ax, bx) + halfW;
      const minZ = Math.min(az, bz) - halfW;
      const maxZ = Math.max(az, bz) + halfW;
      if (x < minX || x > maxX || z < minZ || z > maxZ) continue;

      const dx = bx - ax;
      const dz = bz - az;
      const lenSq = dx * dx + dz * dz;
      let t = 0;
      if (lenSq > 1e-9) {
        t = ((x - ax) * dx + (z - az) * dz) / lenSq;
        if (t < 0) t = 0;
        else if (t > 1) t = 1;
      }
      const cx = ax + dx * t;
      const cz = az + dz * t;
      const ox = x - cx;
      const oz = z - cz;
      const distSq = ox * ox + oz * oz;

      if (distSq <= halfWSq) {
        const yA = road.py ? road.py[i] : road.yOffset;
        const yB = road.py ? road.py[i + 1] : road.yOffset;
        const segY = yA + (yB - yA) * t;
        const elevated = Boolean(road.isBridge || road.isRamp);

        if (currentY !== undefined) {
          const diff = Math.abs(segY - currentY);
          if (!hasMatch || diff < bestDistDiff - 0.01 || (Math.abs(diff - bestDistDiff) <= 0.01 && segY > bestY)) {
            hasMatch = true;
            bestDistDiff = diff;
            bestY = segY;
            bestOnBridge = road.isBridge && segY > 1.2;
          }
        }

        if (elevated) {
          foundElevated = true;
          if (segY > highestElevatedY) highestElevatedY = segY;
        } else {
          foundGround = true;
          if (segY > fallbackGroundY) fallbackGroundY = segY;
        }
      }
    }
  }

  // Treat V-notch deck joint caps between adjacent elevated ramps/bridges as smooth flat deck
  // without overriding closer real road segments (keeps ramp descents flush to ground)
  const jointCaps = getMapJointCaps(map);
  for (const cap of jointCaps) {
    if (cap.y < 0.9) continue;
    const dx = x - cap.x;
    const dz = z - cap.z;
    const lim = cap.radius + 0.6;
    if (dx * dx + dz * dz <= lim * lim) {
      if (currentY !== undefined) {
        if (currentY < 0.9) continue;
        const diff = Math.abs(cap.y - currentY);
        if (diff <= 2.4 && (!hasMatch || diff < bestDistDiff - 0.05)) {
          hasMatch = true;
          bestDistDiff = diff;
          bestY = cap.y;
          bestOnBridge = cap.y > 1.2;
        }
      } else if (!foundElevated) {
        foundElevated = true;
        highestElevatedY = cap.y;
      }
    }
  }

  if (currentY !== undefined && hasMatch) {
    return { y: bestY, onBridge: bestOnBridge };
  }
  if (foundElevated) {
    return { y: highestElevatedY, onBridge: highestElevatedY > 1.2 };
  }
  return { y: foundGround ? fallbackGroundY : 0.24, onBridge: false };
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
 * Physical guardrail anti-fall containment for elevated bridge decks & ramps.
 * Tests against the UNION of all elevated (isBridge || isRamp) road segments with
 * generous link/fork clearance so interchanges like 魁星桥 / *_link stay open
 * and wedge dividers never trap the vehicle.
 * If the next position leaves all elevated segments, clamps back inside the
 * closest valid deck edge and projects velocity along the guardrail tangent
 * retaining ~87% tangential speed (13% scrape loss).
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

  // Treat V-notch junction caps between merging elevated bridges/ramps as fully connected
  const jointCaps = getMapJointCaps(map);
  for (const cap of jointCaps) {
    if (Math.abs(cap.y - state.y) > 2.6) continue;
    const dx = state.x - cap.x;
    const dz = state.z - cap.z;
    const lim = cap.radius + 0.8;
    if (dx * dx + dz * dz <= lim * lim) {
      insideAny = true;
      break;
    }
  }

  if (!insideAny) {
    for (const road of map.roads) {
      if (!road.isBridge && !road.isRamp) continue;
      const isLink = road.t.endsWith('_link');
      // Smooth widened union margin (+1.8m bridges, +2.5m ramps/links) so V-notches never push back
      const effHalfW = Math.max(
        3.5,
        road.width * 0.5 - radius * 0.2 + (isLink ? 2.5 : 1.8)
      );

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

      if (dist <= effHalfW + 0.05) {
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
        bestClampedX = cx + nx * (effHalfW - 0.08);
        bestClampedZ = cz + nz * (effHalfW - 0.08);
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

  // Only clamp if we're within reasonable proximity of a bridge/ramp edge
  // (avoids pulling cars unexpectedly if teleported far away)
  if (bestGap > 18) {
    return { hit: false, intensity: 0 };
  }

  state.x = bestClampedX;
  state.z = bestClampedZ;

  // Project velocity onto guardrail tangent with smooth arcade scrape physics:
  // Apply ~13% speed loss only on genuine angled impact (outSpeed > 2.5),
  // and tiny rubbing drag during continuous scraping so speed never collapses.
  const outSpeed = state.vx * bestOutNx + state.vz * bestOutNz;
  const tangentDot = state.vx * bestUx + state.vz * bestUz;

  if (outSpeed > 0.05) {
    const origSpeed = Math.hypot(state.vx, state.vz);
    const tangentSign = tangentDot >= 0 ? 1 : -1;
    const isHardImpact = outSpeed > 3.5;
    const retainedFactor = isHardImpact ? 0.87 : 0.992;
    const slideSpeed = Math.max(
      Math.abs(tangentDot) * retainedFactor,
      origSpeed * (isHardImpact ? 0.82 : 0.97)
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
      state.yaw += dyaw * 0.14;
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

  // Distinct handling profiles: Sports Car (fast, wide drift) vs Scooter (nimble, leans, narrow)
  const BASE_MAX_FORWARD = isScooter ? 38 : 48;
  const BOOST_MAX_FORWARD = isScooter ? 53 : 64;
  const MAX_REVERSE = isScooter ? 12 : 16;
  const BASE_ACCEL = isScooter ? 34 : 30;
  const BOOST_ACCEL = isScooter ? 24 : 26;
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
    } else {
      const speedRatio = Math.min(1, Math.abs(forwardVel) / activeMaxForward);
      const accelCurve = 1 - speedRatio * 0.4;
      forwardVel += (BASE_ACCEL * accelCurve + (isBoosting ? BOOST_ACCEL : 0)) * dt;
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

  // Map boundary soft bounce
  const limit = Math.max(100, map.halfSize - 18);
  let boundaryHit = false;
  if (state.x > limit) {
    state.x = limit;
    if (state.vx > 0) state.vx *= -0.35;
    boundaryHit = true;
  } else if (state.x < -limit) {
    state.x = -limit;
    if (state.vx < 0) state.vx *= -0.35;
    boundaryHit = true;
  }
  if (state.z > limit) {
    state.z = limit;
    if (state.vz > 0) state.vz *= -0.35;
    boundaryHit = true;
  } else if (state.z < -limit) {
    state.z = -limit;
    if (state.vz < 0) state.vz *= -0.35;
    boundaryHit = true;
  }

  // Building collision push-out & slide (narrower radius for scooter)
  const buildingHit = resolveBuildingCollisions(state, grid, radius);

  // Elevated bridge/ramp physical guardrail containment & tangent slide
  const guardResult = enforceElevatedGuardrails(state, map, radius);

  // Smooth elevation tracking along sloped bridge decks and ramps
  const elev = queryRoadElevation(map, state.x, state.z, state.y);
  state.y += (elev.y - state.y) * (1 - Math.exp(-16 * dt));
  state.onBridge = elev.onBridge;

  // Update derived readouts
  state.signedSpeed = state.vx * nfx + state.vz * nfz;
  state.speed = Math.hypot(state.vx, state.vz);
  state.wheelSpin += (state.signedSpeed / (isScooter ? 0.28 : 0.36)) * dt;
  state.isBraking = isBraking;
  state.isReversing = isReversing && state.signedSpeed < -0.5;
  state.isBoosting = isBoosting;
  state.collided = boundaryHit || buildingHit;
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
  const match = findNearestRoad(map, state.x, state.z, false);
  let rx = match.x;
  let rz = match.z;
  let ryaw = match.yaw;
  const radius = getVehicleCollisionRadius(state.vehicleType);

  // If snapping onto an elevated road near a V-notch/ramp fork seam, gently shift to
  // the midpoint of a straight segment away from joint caps so launch stays unobstructed.
  if (match.road.isBridge || match.road.isRamp) {
    const caps = getMapJointCaps(map);
    const isNearCap = (px: number, pz: number, pad = 12) =>
      caps.some((c) => Math.hypot(px - c.x, pz - c.z) < c.radius + pad);

    if (isNearCap(rx, rz, 10) && match.road.p.length >= 2) {
      let bestScore = Infinity;
      for (let i = 0; i < match.road.p.length - 1; i++) {
        const [ax, az] = match.road.p[i];
        const [bx, bz] = match.road.p[i + 1];
        const segLen = Math.hypot(bx - ax, bz - az);
        if (segLen < 8) continue;
        // Try midpoint and 30%/70% along long straight spans
        const fracs = segLen >= 40 ? [0.5, 0.3, 0.7] : [0.5];
        for (const t of fracs) {
          const cx = ax + (bx - ax) * t;
          const cz = az + (bz - az) * t;
          if (isNearCap(cx, cz, 8)) continue;
          const d = Math.hypot(cx - match.x, cz - match.z);
          if (d < bestScore) {
            bestScore = d;
            rx = cx;
            rz = cz;
            ryaw = Math.atan2(-(bx - ax), -(bz - az));
          }
        }
      }
    }
  }

  if (isPointInsideAnyBuilding(grid, rx, rz, radius)) {
    const safeSpawn = findSpawnTransform(map, grid);
    rx = safeSpawn.x;
    rz = safeSpawn.z;
    ryaw = safeSpawn.yaw;
  }
  const limit = Math.max(100, map.halfSize - 19);
  rx = Math.max(-limit, Math.min(limit, rx));
  rz = Math.max(-limit, Math.min(limit, rz));
  const resetElev = queryRoadElevation(map, rx, rz);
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
  state.isDrifting = false;
  state.isBraking = false;
  state.isReversing = false;
  state.isBoosting = false;
  state.onBridge = match.onBridge;
  state.collided = false;
  state.guardrailHit = false;
  state.guardrailHitIntensity = 0;
  state.aiHit = false;
  state.driftIntensity = 0;
  state.brakeStopTimer = 0;
  state.reverseArmed = false;
  return match;
}

export function speedToKmh(speedMs: number): number {
  return Math.round(Math.abs(speedMs) * 3.6);
}
