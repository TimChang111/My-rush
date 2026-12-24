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

export interface TunnelCameraClampResult {
  x: number;
  z: number;
  clamped: boolean;
  lateralOffset: number;
  maxAllowedOffset: number;
}

/**
 * When the vehicle is inside a `tu === 1` tunnel, horizontally clamps the chase camera
 * `(camX, camZ)` so it stays at least `wallMargin` (default 1.3m) inside the tunnel's
 * inner concrete walls — shifting the camera smoothly toward lane center when hugging
 * a tunnel wall so the camera never clips into the wall and hides the vehicle.
 */
export function clampCameraInsideTunnel(
  roads: NormalizedRoad[],
  camX: number,
  camZ: number,
  carX: number,
  carZ: number,
  wallMargin = 1.3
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
    };
  }

  // 2. Include carRoad + directly endpoint-connected tunnel roads (within 6m) so the trailing
  // camera smoothly tracks across road joints without jumping into separate parallel bores
  const candidates: NormalizedRoad[] = [carRoad];
  const carEnds: Vec2Tuple[] = [carRoad.p[0], carRoad.p[carRoad.p.length - 1]];
  for (const road of roads) {
    if (road === carRoad || !road.isTunnel || road.isBridge || road.p.length < 2) continue;
    const rEnds: Vec2Tuple[] = [road.p[0], road.p[road.p.length - 1]];
    let linked = false;
    for (const ce of carEnds) {
      for (const re of rEnds) {
        if ((ce[0] - re[0]) ** 2 + (ce[1] - re[1]) ** 2 <= 36) {
          linked = true;
          break;
        }
      }
      if (linked) break;
    }
    if (linked) candidates.push(road);
  }

  // 3. Project camera onto the closest segment of the active tunnel bore
  let bestCamDistSq = Infinity;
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
      const cp = closestPointOnSeg2D(camX, camZ, ax, az, bx, bz);
      if (cp.distSq < bestCamDistSq) {
        bestCamDistSq = cp.distSq;
        bestAx = ax;
        bestAz = az;
        bestUx = dx / len;
        bestUz = dz / len;
        bestInnerHw = innerHw;
      }
    }
  }

  if (!Number.isFinite(bestCamDistSq)) {
    return {
      x: camX,
      z: camZ,
      clamped: false,
      lateralOffset: 0,
      maxAllowedOffset: 0,
    };
  }

  const rx = camX - bestAx;
  const rz = camZ - bestAz;
  const along = rx * bestUx + rz * bestUz;
  const perpX = -bestUz;
  const perpZ = bestUx;
  const lat = rx * perpX + rz * perpZ;
  const maxAllowed = Math.max(0.5, bestInnerHw - wallMargin);

  if (Math.abs(lat) <= maxAllowed) {
    return {
      x: camX,
      z: camZ,
      clamped: false,
      lateralOffset: lat,
      maxAllowedOffset: maxAllowed,
    };
  }

  const clampedLat = lat >= 0 ? maxAllowed : -maxAllowed;
  return {
    x: bestAx + bestUx * along + perpX * clampedLat,
    z: bestAz + bestUz * along + perpZ * clampedLat,
    clamped: true,
    lateralOffset: clampedLat,
    maxAllowedOffset: maxAllowed,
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
