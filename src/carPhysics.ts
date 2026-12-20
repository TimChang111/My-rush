import {
  CarInput,
  CarState,
  CityMapData,
  NormalizedBuilding,
  NormalizedRoad,
} from './types';

export const CAR_RADIUS = 1.65;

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
  spawn: { x: number; y: number; z: number; yaw: number; onBridge?: boolean }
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
    isDrifting: false,
    isBraking: false,
    isReversing: false,
    onBridge: Boolean(spawn.onBridge),
    collided: false,
    driftIntensity: 0,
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
    const halfW = road.width * 0.65;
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
  grid: BuildingSpatialGrid
): boolean {
  let hit = false;
  const radius = CAR_RADIUS;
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

export function stepCarPhysics(
  state: CarState,
  input: CarInput,
  dtRaw: number,
  map: CityMapData,
  grid: BuildingSpatialGrid
): CarState {
  const dt = Math.min(Math.max(dtRaw, 0), 0.05);
  if (dt <= 0) return state;

  const MAX_FORWARD = 46; // ~165 km/h arcade feel
  const MAX_REVERSE = 16;
  const ACCEL = 29;
  const BRAKE_DECEL = 42;
  const REVERSE_ACCEL = 18;
  const MAX_STEER = 0.62;

  // Forward & Right basis vectors matching Three.js -Z nose at yaw = 0
  const fx = -Math.sin(state.yaw);
  const fz = -Math.cos(state.yaw);
  const rx = Math.cos(state.yaw);
  const rz = -Math.sin(state.yaw);

  // Decompose velocity into local car frame
  let forwardVel = state.vx * fx + state.vz * fz;
  let lateralVel = state.vx * rx + state.vz * rz;

  let isBraking = false;
  let isReversing = false;

  if (input.throttle) {
    if (forwardVel < -1) {
      forwardVel += BRAKE_DECEL * dt;
      isBraking = true;
    } else {
      const speedRatio = Math.min(1, Math.abs(forwardVel) / MAX_FORWARD);
      const accelCurve = 1 - speedRatio * 0.42;
      forwardVel += ACCEL * accelCurve * dt;
    }
  } else if (input.brake) {
    if (forwardVel > 1.2) {
      forwardVel -= BRAKE_DECEL * dt;
      isBraking = true;
    } else {
      forwardVel -= REVERSE_ACCEL * dt;
      isReversing = true;
    }
  } else {
    // Natural rolling friction
    const coast = Math.exp(-0.72 * dt);
    forwardVel *= coast;
    if (Math.abs(forwardVel) < 0.08) forwardVel = 0;
  }

  // Handbrake drift deceleration slightly reduces forward speed
  const handbrakeActive = input.drift && Math.abs(forwardVel) > 5;
  if (input.drift) {
    forwardVel *= Math.exp((handbrakeActive ? -0.45 : -2.2) * dt);
    if (Math.abs(forwardVel) > 2) isBraking = true;
  }

  // Clamp speed
  if (forwardVel > MAX_FORWARD) forwardVel = MAX_FORWARD;
  if (forwardVel < -MAX_REVERSE) forwardVel = -MAX_REVERSE;

  // Steering input (smoothed)
  const steerInput = (input.left ? 1 : 0) - (input.right ? 1 : 0);
  const targetSteer = steerInput * MAX_STEER;
  state.steerAngle += (targetSteer - state.steerAngle) * (1 - Math.exp(-12 * dt));

  const speedAbs = Math.abs(forwardVel);
  if (speedAbs > 0.25) {
    const dirSign = forwardVel >= 0 ? 1 : -1;
    // Speed-sensitive steering response so high-speed driving stays planted yet nimble
    const lowSpeedRamp = Math.min(1, speedAbs / 6.5);
    const highSpeedTrim = 1 / (1 + speedAbs * 0.024);
    const driftTurnBoost = handbrakeActive ? 1.48 : 1.0;
    const turnRate =
      steerInput * 2.55 * lowSpeedRamp * highSpeedTrim * driftTurnBoost * dirSign;
    state.yaw += turnRate * dt;
  }

  // Recompute basis after yaw update
  const nfx = -Math.sin(state.yaw);
  const nfz = -Math.cos(state.yaw);
  const nrx = Math.cos(state.yaw);
  const nrz = -Math.sin(state.yaw);

  // Lateral grip: tight normally, loose & fun when handbrake drifting
  const lateralGrip = handbrakeActive ? 1.65 : input.drift ? 3.5 : 8.2;
  lateralVel *= Math.exp(-lateralGrip * dt);

  // Slight slip kick during sharp drift turns
  if (handbrakeActive && steerInput !== 0 && speedAbs > 8) {
    lateralVel += -steerInput * Math.min(10, speedAbs * 0.28) * dt * 2.4;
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

  // Building collision push-out & slide
  const buildingHit = resolveBuildingCollisions(state, grid);

  // Smooth elevation tracking along sloped bridge decks and ramps
  const elev = queryRoadElevation(map, state.x, state.z, state.y);
  state.y += (elev.y - state.y) * (1 - Math.exp(-22 * dt));
  state.onBridge = elev.onBridge;

  // Update derived readouts
  state.signedSpeed = state.vx * nfx + state.vz * nfz;
  state.speed = Math.hypot(state.vx, state.vz);
  state.wheelSpin += (state.signedSpeed / 0.36) * dt;
  state.isBraking = isBraking;
  state.isReversing = isReversing && state.signedSpeed < -0.5;
  state.collided = boundaryHit || buildingHit;

  const slip = Math.abs(lateralVel);
  state.isDrifting = handbrakeActive || (slip > 4.2 && state.speed > 10);
  state.driftIntensity = state.isDrifting
    ? Math.min(1, slip / 9 + (handbrakeActive ? 0.35 : 0))
    : 0;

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
  if (isPointInsideAnyBuilding(grid, rx, rz, CAR_RADIUS)) {
    const safeSpawn = findSpawnTransform(map, grid);
    rx = safeSpawn.x;
    rz = safeSpawn.z;
  }
  const resetElev = queryRoadElevation(map, rx, rz);
  state.x = rx;
  state.y = resetElev.y;
  state.z = rz;
  state.yaw = match.yaw;
  state.vx = 0;
  state.vz = 0;
  state.speed = 0;
  state.signedSpeed = 0;
  state.steerAngle = 0;
  state.isDrifting = false;
  state.isBraking = false;
  state.isReversing = false;
  state.onBridge = match.onBridge;
  state.collided = false;
  state.driftIntensity = 0;
  return match;
}

export function speedToKmh(speedMs: number): number {
  return Math.round(Math.abs(speedMs) * 3.6);
}
