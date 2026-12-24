import type { TunnelWallSegment } from './tunnelChains';
import {
  BuildingCategory,
  CityMapData,
  NormalizedRoad,
  Vec2Tuple,
  WaterPolygon,
} from './types';

export function pointInRing2D(px: number, pz: number, poly: Vec2Tuple[]): boolean {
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

/**
 * Returns true if (x, z) lies inside any water polygon and NOT inside any of its island holes.
 */
export function pointInWater(
  x: number,
  z: number,
  waterPolys: WaterPolygon[]
): boolean {
  for (const w of waterPolys) {
    if (x < w.minX || x > w.maxX || z < w.minZ || z > w.maxZ) continue;
    if (!pointInRing2D(x, z, w.p)) continue;
    let inHole = false;
    for (const hole of w.h) {
      if (pointInRing2D(x, z, hole)) {
        inHole = true;
        break;
      }
    }
    if (!inHole) return true;
  }
  return false;
}

export function closestPointOnSeg2D(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number
): { x: number; z: number; t: number; distSq: number } {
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
  return { x: cx, z: cz, t, distSq: ox * ox + oz * oz };
}

/**
 * Returns true if a ground-level point (x, z) is inside any tunnel segment (`tu === 1`).
 */
export function isPointInsideTunnel(
  roads: NormalizedRoad[],
  x: number,
  z: number,
  currentY = 0.24
): boolean {
  // Don't trigger tunnel camera pull-in while cruising on an elevated viaduct above a tunnel
  if (currentY > 1.8) return false;
  for (const road of roads) {
    if (!road.isTunnel || road.isBridge) continue;
    const hw = Math.max(5.2, road.width * 0.5 + 1.2);
    const hwSq = hw * hw;
    for (let i = 0; i < road.p.length - 1; i++) {
      const [ax, az] = road.p[i];
      const [bx, bz] = road.p[i + 1];
      if (
        x < Math.min(ax, bx) - hw ||
        x > Math.max(ax, bx) + hw ||
        z < Math.min(az, bz) - hw ||
        z > Math.max(az, bz) + hw
      ) {
        continue;
      }
      if (closestPointOnSeg2D(x, z, ax, az, bx, bz).distSq <= hwSq) {
        return true;
      }
    }
  }
  return false;
}

export const TUNNEL_CAMERA_WALL_MARGIN = 1.9; // m: lateral clamp ±Math.max(0.4, innerHalfWidth - 1.9)

export interface TunnelCameraClampResult {
  x: number;
  z: number;
  clamped: boolean;
  lateralOffset: number;
  maxAllowedOffset: number;
  losBlocked: boolean;
}

function raySegmentIntersectT(
  ox: number,
  oz: number,
  dx: number,
  dz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
  endPad = 0.03
): number | null {
  const sx = bx - ax;
  const sz = bz - az;
  const denom = dx * sz - dz * sx;
  if (Math.abs(denom) < 1e-8) return null;
  const qpx = ax - ox;
  const qpz = az - oz;
  const t = (qpx * sz - qpz * sx) / denom;
  const u = (qpx * dz - qpz * dx) / denom;
  if (t > 0.02 && t <= 1.0 && u >= -endPad && u <= 1.0 + endPad) {
    return t;
  }
  return null;
}

/**
 * When the vehicle is inside a `tu === 1` tunnel, horizontally clamps the chase camera
 * `(camX, camZ)` relative to the current tunnel centerline within
 * `±Math.max(0.4, innerHalfWidth - wallMargin)` (default `wallMargin = 1.9m`), AND verifies
 * that the sightline from `(carX, carZ)` to the camera never crosses any `tunnelWallSegments`
 * (shifting toward lane center or pulling closer if blocked on a tight bend/wall scrape).
 */
export function clampCameraInsideTunnel(
  roads: NormalizedRoad[],
  camX: number,
  camZ: number,
  carX: number,
  carZ: number,
  wallMargin = TUNNEL_CAMERA_WALL_MARGIN,
  wallSegments?: TunnelWallSegment[]
): TunnelCameraClampResult {
  // 1. Identify the exact tunnel road bore containing the vehicle
  let carRoad: NormalizedRoad | null = null;
  let bestCarDistSq = Infinity;
  for (const road of roads) {
    if (!road.isTunnel || road.isBridge || road.p.length < 2) continue;
    const hw = Math.max(5.2, road.width * 0.5 + 1.2);
    const bound = hw + 2.5;
    for (let i = 0; i < road.p.length - 1; i++) {
      const [ax, az] = road.p[i];
      const [bx, bz] = road.p[i + 1];
      if (
        carX < Math.min(ax, bx) - bound ||
        carX > Math.max(ax, bx) + bound ||
        carZ < Math.min(az, bz) - bound ||
        carZ > Math.max(az, bz) + bound
      ) {
        continue;
      }
      const cp = closestPointOnSeg2D(carX, carZ, ax, az, bx, bz);
      if (cp.distSq <= bound * bound && cp.distSq < bestCarDistSq) {
        bestCarDistSq = cp.distSq;
        carRoad = road;
      }
    }
  }

  if (!carRoad) {
    return {
      x: camX,
      z: camZ,
      clamped: false,
      lateralOffset: 0,
      maxAllowedOffset: 0,
      losBlocked: false,
    };
  }

  // 2. Include carRoad + endpoint-connected tunnel chain neighbors (2 hops within 6m)
  // so multi-road curved tunnels (e.g. 临江门地下道 R424->R422->R423->R166) track continuously
  const candidateSet = new Set<NormalizedRoad>([carRoad]);
  const frontier: NormalizedRoad[] = [carRoad];
  for (let hop = 0; hop < 2 && frontier.length > 0; hop++) {
    const nextFrontier: NormalizedRoad[] = [];
    for (const cur of frontier) {
      const curEnds: Vec2Tuple[] = [cur.p[0], cur.p[cur.p.length - 1]];
      for (const road of roads) {
        if (candidateSet.has(road) || !road.isTunnel || road.isBridge || road.p.length < 2) {
          continue;
        }
        const rEnds: Vec2Tuple[] = [road.p[0], road.p[road.p.length - 1]];
        let linked = false;
        for (const ce of curEnds) {
          for (const re of rEnds) {
            if ((ce[0] - re[0]) ** 2 + (ce[1] - re[1]) ** 2 <= 36) {
              linked = true;
              break;
            }
          }
          if (linked) break;
        }
        if (linked) {
          candidateSet.add(road);
          nextFrontier.push(road);
        }
      }
    }
    frontier.length = 0;
    frontier.push(...nextFrontier);
  }
  const candidates = Array.from(candidateSet);

  const projectToCenterline = (px: number, pz: number) => {
    let bestDistSq = Infinity;
    let bestAx = 0;
    let bestAz = 0;
    let bestUx = 1;
    let bestUz = 0;
    let bestInnerHw = 5.2;

    for (const road of candidates) {
      const innerHw = Math.max(5.2, road.width * 0.5 + 1.2);
      for (let i = 0; i < road.p.length - 1; i++) {
        const [ax, az] = road.p[i];
        const [bx, bz] = road.p[i + 1];
        const dx = bx - ax;
        const dz = bz - az;
        const len = Math.hypot(dx, dz);
        if (len < 0.25) continue;
        const cp = closestPointOnSeg2D(px, pz, ax, az, bx, bz);
        if (cp.distSq < bestDistSq) {
          bestDistSq = cp.distSq;
          bestAx = ax;
          bestAz = az;
          bestUx = dx / len;
          bestUz = dz / len;
          bestInnerHw = innerHw;
        }
      }
    }

    if (!Number.isFinite(bestDistSq)) return null;
    const rx = px - bestAx;
    const rz = pz - bestAz;
    const along = rx * bestUx + rz * bestUz;
    const perpX = -bestUz;
    const perpZ = bestUx;
    const lat = rx * perpX + rz * perpZ;
    const maxAllowed = Math.max(0.4, bestInnerHw - wallMargin);
    return { bestAx, bestAz, bestUx, bestUz, perpX, perpZ, along, lat, maxAllowed, bestInnerHw };
  };

  // 3. Enforce lateral offset strictly within ±Math.max(0.4, innerHalfWidth - wallMargin)
  const proj = projectToCenterline(camX, camZ);
  if (!proj) {
    return {
      x: camX,
      z: camZ,
      clamped: false,
      lateralOffset: 0,
      maxAllowedOffset: 0,
      losBlocked: false,
    };
  }

  let outX = camX;
  let outZ = camZ;
  let clamped = false;
  let finalLat = proj.lat;
  let finalMaxAllowed = proj.maxAllowed;
  let losBlocked = false;

  if (Math.abs(proj.lat) > proj.maxAllowed) {
    const clampedLat = proj.lat >= 0 ? proj.maxAllowed : -proj.maxAllowed;
    outX = proj.bestAx + proj.bestUx * proj.along + proj.perpX * clampedLat;
    outZ = proj.bestAz + proj.bestUz * proj.along + proj.perpZ * clampedLat;
    clamped = true;
    finalLat = clampedLat;
  }

  // 4. Line-of-Sight & wall proximity guard against single-source `tunnelWallSegments`
  if (wallSegments && wallSegments.length > 0) {
    const pad = 3.0;
    const qMinX = Math.min(carX, outX) - pad;
    const qMaxX = Math.max(carX, outX) + pad;
    const qMinZ = Math.min(carZ, outZ) - pad;
    const qMaxZ = Math.max(carZ, outZ) + pad;

    const nearbyWalls: TunnelWallSegment[] = [];
    for (const seg of wallSegments) {
      if (
        seg.maxX < qMinX ||
        seg.minX > qMaxX ||
        seg.maxZ < qMinZ ||
        seg.minZ > qMaxZ
      ) {
        continue;
      }
      // Only consider walls whose interior side contains the player (belongs to active bore)
      const carSide = (carX - seg.ax) * seg.inNx + (carZ - seg.az) * seg.inNz;
      if (carSide < -0.35) continue;
      nearbyWalls.push(seg);
    }

    const findFirstWallHit = (tx: number, tz: number) => {
      const dx = tx - carX;
      const dz = tz - carZ;
      let bestT = Infinity;
      let hitSeg: TunnelWallSegment | null = null;
      for (const seg of nearbyWalls) {
        const t = raySegmentIntersectT(carX, carZ, dx, dz, seg.ax, seg.az, seg.bx, seg.bz);
        if (t !== null && t < bestT) {
          bestT = t;
          hitSeg = seg;
        }
      }
      return hitSeg ? { t: bestT, seg: hitSeg } : null;
    };

    // 4a. Keep camera body clear of nearby inner walls even on curved transitions
    const minCamWallDist = Math.max(1.2, Math.min(wallMargin - 0.15, 1.75));
    const minCamWallDistSq = minCamWallDist * minCamWallDist;
    for (const seg of nearbyWalls) {
      const cp = closestPointOnSeg2D(outX, outZ, seg.ax, seg.az, seg.bx, seg.bz);
      const camSide = (outX - seg.ax) * seg.inNx + (outZ - seg.az) * seg.inNz;
      if (camSide < minCamWallDist && cp.distSq < minCamWallDistSq) {
        const push = minCamWallDist - camSide + 0.05;
        outX += seg.inNx * push;
        outZ += seg.inNz * push;
        clamped = true;
      }
    }

    // 4b. Guarantee unobstructed player -> camera sightline (zero wall segments crossed)
    const firstHit = findFirstWallHit(outX, outZ);
    if (firstHit) {
      losBlocked = true;
      clamped = true;

      // Strategy 1: Shift camera cleanly toward tunnel centerline first (keeps full view of car & road)
      const centerX = proj.bestAx + proj.bestUx * proj.along;
      const centerZ = proj.bestAz + proj.bestUz * proj.along;
      const centerHit = findFirstWallHit(centerX, centerZ);
      if (!centerHit) {
        outX = centerX;
        outZ = centerZ;
      } else {
        // Strategy 2: Pull camera closer along unobstructed portion of player -> centerline ray
        const safeT = Math.max(0.28, centerHit.t - 0.16);
        outX = carX + (centerX - carX) * safeT + centerHit.seg.inNx * 0.45;
        outZ = carZ + (centerZ - carZ) * safeT + centerHit.seg.inNz * 0.45;
        // Final safety fallback if an extreme hairpin still blocks
        const finalCheck = findFirstWallHit(outX, outZ);
        if (finalCheck) {
          const pullT = Math.max(0.22, finalCheck.t - 0.12);
          outX = carX + (outX - carX) * pullT;
          outZ = carZ + (outZ - carZ) * pullT;
        }
      }
    }

    // Re-verify lateral offset relative to tunnel centerline stays strictly within ±maxAllowed
    const finalProj = projectToCenterline(outX, outZ);
    if (finalProj) {
      finalMaxAllowed = finalProj.maxAllowed;
      if (Math.abs(finalProj.lat) > finalProj.maxAllowed) {
        const clampedLat =
          finalProj.lat >= 0 ? finalProj.maxAllowed : -finalProj.maxAllowed;
        outX =
          finalProj.bestAx +
          finalProj.bestUx * finalProj.along +
          finalProj.perpX * clampedLat;
        outZ =
          finalProj.bestAz +
          finalProj.bestUz * finalProj.along +
          finalProj.perpZ * clampedLat;
        finalLat = clampedLat;
        clamped = true;
      } else {
        finalLat = finalProj.lat;
      }
    }
  }

  return {
    x: outX,
    z: outZ,
    clamped,
    lateralOffset: finalLat,
    maxAllowedOffset: finalMaxAllowed,
    losBlocked,
  };
}

export function isPointInMapWater(
  map: Pick<CityMapData, 'water'>,
  x: number,
  z: number
): boolean {
  return pointInWater(x, z, map.water);
}

export function isRafflesCityBuilding(
  name: string | undefined,
  cx: number,
  cz: number
): boolean {
  if (!name) return false;
  // Raffles City Chongqing sits near Chaotianmen (x > 740, z < -680)
  if (cx < 720 || cz > -650) return false;
  return (
    name.includes('连廊') ||
    name.includes('來福士') ||
    name.includes('来福士') ||
    /^T[1-6](N|S)?塔楼/.test(name)
  );
}

export function isFloatingSkybridgeBuilding(
  name: string | undefined,
  cx: number,
  cz: number
): boolean {
  if (!name) return false;
  return name.includes('水晶连廊') && cx > 720 && cz < -650;
}

export function isGrandTheatreBuilding(name: string | undefined): boolean {
  if (!name) return false;
  return name.includes('大剧院') || name.includes('大劇院');
}

export function classifyBuildingCategory(
  rawK: string | undefined,
  name: string | undefined,
  height: number,
  area: number,
  cx: number,
  cz: number
): BuildingCategory {
  if (
    rawK === 'com' ||
    rawK === 'ret' ||
    rawK === 'hot' ||
    rawK === 'res' ||
    rawK === 'pub' ||
    rawK === 'ind'
  ) {
    return rawK;
  }
  if (name) {
    if (name.includes('大剧院') || name.includes('学校') || name.includes('中学') || name.includes('医院') || name.includes('馆')) {
      return 'pub';
    }
    if (name.includes('购物') || name.includes('广场') || name.includes('中心') || name.includes('商场') || name.includes('百货') || name.includes('时代')) {
      return height >= 70 ? 'com' : 'ret';
    }
    if (name.includes('酒店') || name.includes('宾馆')) {
      return 'hot';
    }
    if (name.includes('塔楼') || name.includes('大厦') || name.includes('金融') || name.includes('环球') || name.includes('国际')) {
      return 'com';
    }
    if (name.includes('幢') || name.includes('号楼') || name.includes('公寓') || name.includes('苑') || name.includes('小区')) {
      return 'res';
    }
  }
  const hash = Math.abs(Math.sin(cx * 12.9898 + cz * 78.233) * 43758.5453) % 1;
  if (height >= 90) return 'com';
  if (height >= 55) return hash < 0.58 ? 'com' : 'res';
  if (height <= 22 && area >= 220 && area <= 2600 && hash < 0.48) return 'ret';
  if (height <= 18 && hash < 0.25) return 'ret';
  if (hash < 0.14) return 'ind';
  if (hash < 0.22) return 'pub';
  return 'res';
}

/**
 * Finds nearest road segment yaw (Three.js angle around Y) and snapped position
 * so zebra crossings and bus shelters align smoothly with the street direction.
 */
export function findNearestRoadHeading(
  roads: NormalizedRoad[],
  px: number,
  pz: number,
  skipBridges = true
): { x: number; z: number; yaw: number; width: number; dist: number; yOffset: number } | null {
  let bestDistSq = Infinity;
  let best: { x: number; z: number; yaw: number; width: number; dist: number; yOffset: number } | null = null;
  for (const r of roads) {
    if (skipBridges && r.isBridge) continue;
    for (let i = 0; i < r.p.length - 1; i++) {
      const [ax, az] = r.p[i];
      const [bx, bz] = r.p[i + 1];
      const cp = closestPointOnSeg2D(px, pz, ax, az, bx, bz);
      if (cp.distSq < bestDistSq) {
        bestDistSq = cp.distSq;
        const dx = bx - ax;
        const dz = bz - az;
        best = {
          x: cp.x,
          z: cp.z,
          yaw: Math.atan2(dx, dz),
          width: r.width,
          dist: Math.sqrt(cp.distSq),
          yOffset: r.py ? r.py[i] + (r.py[i + 1] - r.py[i]) * cp.t : r.yOffset,
        };
      }
    }
  }
  return best;
}
