import { collectElevatedJointCaps, DeckJointCap } from './elevatedGeometry';
import { closestPointOnSeg2D } from './geoHelpers';
import { CityMapData, NormalizedRoad } from './types';

export const DEFAULT_GROUND_SURFACE_Y = 0.0;

const surfaceJointCapsCache = new WeakMap<Pick<CityMapData, 'roads'>, DeckJointCap[]>();

function getSurfaceJointCaps(map: Pick<CityMapData, 'roads'>): DeckJointCap[] {
  let cached = surfaceJointCapsCache.get(map);
  if (!cached) {
    cached = collectElevatedJointCaps(map.roads);
    surfaceJointCapsCache.set(map, cached);
  }
  return cached;
}

/**
 * Single source of truth: returns the exact surface Y coordinate at parameter t (0..1)
 * along segment `segIdx` of a NormalizedRoad. Both 3D road/bridge mesh builders and
 * physics/camera elevation queries MUST use this helper.
 */
export function sampleRoadSegmentY(
  road: NormalizedRoad,
  segIdx: number,
  t: number
): number {
  const ct = t < 0 ? 0 : t > 1 ? 1 : t;
  const yA = road.py ? road.py[segIdx] : road.yOffset;
  const yB = road.py ? road.py[segIdx + 1] : road.yOffset;
  return yA + (yB - yA) * ct;
}

export interface SurfaceHeightResult {
  y: number;
  onBridge: boolean;
  onRamp: boolean;
  road: NormalizedRoad | null;
}

/**
 * Single-source-of-truth surface height query at world (x, z).
 * When `currentY` is provided, strictly prefers continuous layers within ±2.5m
 * so vehicles driving on elevated decks NEVER snap down to y=0 roads below.
 */
export function querySurfaceHeight(
  map: Pick<CityMapData, 'roads'>,
  x: number,
  z: number,
  currentY?: number,
  layerTolerance = 2.5
): SurfaceHeightResult {
  let matchedY = DEFAULT_GROUND_SURFACE_Y;
  let matchedDist = Infinity;
  let matchedRoad: NormalizedRoad | null = null;
  let matchedIsBridge = false;
  let matchedIsRamp = false;
  let hasMatch = false;

  // Also track fallback (when currentY isn't given or nothing within ±layerTolerance)
  let highestElevY = -Infinity;
  let highestElevRoad: NormalizedRoad | null = null;
  let highestGroundY = -Infinity;
  let highestGroundRoad: NormalizedRoad | null = null;

  for (const road of map.roads) {
    const isElev = Boolean(road.isBridge || road.isRamp);
    const halfW = isElev ? road.width * 0.5 + 1.15 : road.width * 0.58;
    const halfWSq = halfW * halfW;

    for (let i = 0; i < road.p.length - 1; i++) {
      const [ax, az] = road.p[i];
      const [bx, bz] = road.p[i + 1];
      if (
        x < Math.min(ax, bx) - halfW ||
        x > Math.max(ax, bx) + halfW ||
        z < Math.min(az, bz) - halfW ||
        z > Math.max(az, bz) + halfW
      ) {
        continue;
      }

      const cp = closestPointOnSeg2D(x, z, ax, az, bx, bz);
      if (cp.distSq > halfWSq) continue;

      const segY = sampleRoadSegmentY(road, i, cp.t);

      if (currentY !== undefined) {
        const dy = Math.abs(segY - currentY);
        if (dy <= layerTolerance) {
          // Prefer exact height continuity; break ties in favor of higher deck / closer centerline
          const score = dy * 2.2 + Math.sqrt(cp.distSq) * 0.08 - (isElev ? 0.15 : 0);
          if (!hasMatch || score < matchedDist) {
            hasMatch = true;
            matchedDist = score;
            matchedY = segY;
            matchedRoad = road;
            matchedIsBridge = road.isBridge && segY > 1.0;
            matchedIsRamp = Boolean(road.isRamp);
          }
        }
      }

      if (isElev && segY > 0.45) {
        if (segY > highestElevY) {
          highestElevY = segY;
          highestElevRoad = road;
        }
      } else {
        if (segY > highestGroundY) {
          highestGroundY = segY;
          highestGroundRoad = road;
        }
      }
    }
  }

  // Only treat elevated joint caps (>= 2.2m) as smooth deck surfaces when vehicle is already elevated
  // or no road segment was hit directly
  if (currentY === undefined || currentY >= 1.6) {
    const caps = getSurfaceJointCaps(map);
    for (const cap of caps) {
      if (cap.y < 2.2) continue;
      const dx = x - cap.x;
      const dz = z - cap.z;
      const lim = cap.radius + 0.35;
      if (dx * dx + dz * dz <= lim * lim) {
        if (currentY !== undefined) {
          const dy = Math.abs(cap.y - currentY);
          if (dy <= layerTolerance) {
            const score = dy * 2.2 + Math.hypot(dx, dz) * 0.08;
            if (!hasMatch || score < matchedDist - 0.05) {
              hasMatch = true;
              matchedDist = score;
              matchedY = cap.y;
              matchedIsBridge = true;
              matchedIsRamp = false;
            }
          }
        } else if (cap.y > highestElevY) {
          highestElevY = cap.y;
          matchedIsBridge = true;
        }
      }
    }
  }

  if (currentY !== undefined && hasMatch) {
    return {
      y: matchedY,
      onBridge: matchedIsBridge,
      onRamp: matchedIsRamp,
      road: matchedRoad,
    };
  }

  if (currentY !== undefined) {
    // If vehicle is currently on elevated layer and near a bridge edge (never drop suddenly inside tolerance)
    if (currentY > 1.6 && highestElevRoad) {
      return {
        y: highestElevY,
        onBridge: highestElevY > 1.0,
        onRamp: Boolean(highestElevRoad.isRamp),
        road: highestElevRoad,
      };
    }
    return {
      y: highestGroundRoad ? highestGroundY : DEFAULT_GROUND_SURFACE_Y,
      onBridge: false,
      onRamp: false,
      road: highestGroundRoad,
    };
  }

  if (highestElevY > -Infinity) {
    return {
      y: highestElevY,
      onBridge: highestElevY > 1.0,
      onRamp: Boolean(highestElevRoad?.isRamp),
      road: highestElevRoad,
    };
  }
  return {
    y: highestGroundRoad ? highestGroundY : DEFAULT_GROUND_SURFACE_Y,
    onBridge: false,
    onRamp: false,
    road: highestGroundRoad,
  };
}
