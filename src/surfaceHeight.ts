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
  layerTolerance = 3.0
): SurfaceHeightResult {
  const wasElevated = currentY !== undefined && currentY >= 0.75;
  const effLayerTol = wasElevated ? Math.max(layerTolerance, 3.0) : layerTolerance;

  let matchedY = DEFAULT_GROUND_SURFACE_Y;
  let matchedScore = Infinity;
  let matchedRoad: NormalizedRoad | null = null;
  let matchedIsBridge = false;
  let matchedIsRamp = false;
  let hasMatch = false;

  // Seam fallback: track nearest elevated segment within 8.0m horizontally when already elevated
  let seamElevY = 0;
  let seamElevDist = Infinity;
  let seamElevRoad: NormalizedRoad | null = null;

  // Fallback trackers when currentY is undefined or ground-level
  let highestElevY = -Infinity;
  let highestElevRoad: NormalizedRoad | null = null;
  let highestGroundY = -Infinity;
  let highestGroundRoad: NormalizedRoad | null = null;

  const seamMaxDist = 8.0;

  for (const road of map.roads) {
    const isElev = Boolean(road.isBridge || road.isRamp);
    const halfW = isElev
      ? road.width * 0.5 + (wasElevated ? 2.5 : 1.15)
      : road.width * 0.58;
    const halfWSq = halfW * halfW;
    const searchBound = isElev && wasElevated ? Math.max(halfW, seamMaxDist) : halfW;

    for (let i = 0; i < road.p.length - 1; i++) {
      const [ax, az] = road.p[i];
      const [bx, bz] = road.p[i + 1];
      if (
        x < Math.min(ax, bx) - searchBound ||
        x > Math.max(ax, bx) + searchBound ||
        z < Math.min(az, bz) - searchBound ||
        z > Math.max(az, bz) + searchBound
      ) {
        continue;
      }

      const cp = closestPointOnSeg2D(x, z, ax, az, bx, bz);
      const dist = Math.sqrt(cp.distSq);
      const segY = sampleRoadSegmentY(road, i, cp.t);

      // Track nearby elevated seam candidate strictly within 8m horizontal & ±3.0m vertical
      if (wasElevated && isElev && currentY !== undefined) {
        const edgeDist = Math.max(0, dist - road.width * 0.5);
        if (edgeDist <= seamMaxDist && Math.abs(segY - currentY) <= effLayerTol) {
          if (edgeDist < seamElevDist) {
            seamElevDist = edgeDist;
            seamElevY = segY;
            seamElevRoad = road;
          }
        }
      }

      if (cp.distSq > halfWSq) continue;

      if (currentY !== undefined) {
        const dy = Math.abs(segY - currentY);
        if (dy <= effLayerTol) {
          // When already elevated, strongly prefer elevated decks/ramps over ground streets underneath
          if (wasElevated && !isElev && segY < 0.75) {
            // Only consider ground road if we're genuinely near ramp touchdown
            if (currentY > 1.05) {
              continue;
            }
          }
          const elevBonus = wasElevated && isElev ? 0.55 : isElev ? 0.15 : 0;
          // Strongly penalize snapping onto a different stacked viaduct/ramp (> 1.45m away vertically)
          const layerJumpPenalty = wasElevated && dy > 1.45 ? 10.0 : 0;
          const score = dy * 2.0 + dist * 0.08 - elevBonus + layerJumpPenalty;
          if (!hasMatch || score < matchedScore) {
            hasMatch = true;
            matchedScore = score;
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

  // Treat high elevated joint caps (>= 2.2m) as continuous deck surfaces
  if (currentY === undefined || currentY >= 1.2) {
    const caps = getSurfaceJointCaps(map);
    for (const cap of caps) {
      if (cap.y < 2.2) continue;
      const dx = x - cap.x;
      const dz = z - cap.z;
      const lim = cap.radius + (wasElevated ? 1.2 : 0.35);
      if (dx * dx + dz * dz <= lim * lim) {
        if (currentY !== undefined) {
          const dy = Math.abs(cap.y - currentY);
          if (dy <= effLayerTol) {
            const score = dy * 2.0 + Math.hypot(dx, dz) * 0.08 - 0.5;
            if (!hasMatch || score < matchedScore - 0.05) {
              hasMatch = true;
              matchedScore = score;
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
    // Wait until a grounded ramp actually descends below 0.75m before clearing elevated state
    return {
      y: matchedY,
      onBridge: matchedIsBridge || (wasElevated && matchedY >= 0.75 && !matchedIsRamp),
      onRamp: matchedIsRamp,
      road: matchedRoad,
    };
  }

  if (currentY !== undefined) {
    if (wasElevated) {
      // Short seam bridge fallback: keep riding nearest elevated segment within 8m horizontal
      if (seamElevRoad && Number.isFinite(seamElevDist)) {
        return {
          y: seamElevY,
          onBridge: seamElevY >= 0.75,
          onRamp: Boolean(seamElevRoad.isRamp),
          road: seamElevRoad,
        };
      }
      // Never snap straight to y=0 while still meaningfully above ground
      return {
        y: currentY,
        onBridge: currentY >= 0.75,
        onRamp: false,
        road: null,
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
