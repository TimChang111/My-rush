import {
  classifyBuildingCategory,
  isFloatingSkybridgeBuilding,
  isGrandTheatreBuilding,
  isRafflesCityBuilding,
} from './geoHelpers';
import { applyBuildingTunnelClearance } from './tunnelChains';
import {
  BRIDGE_DECK_Y,
  BusStopItem,
  CityMapData,
  NormalizedBuilding,
  NormalizedRoad,
  PoiItem,
  RawBuilding,
  RawMapData,
  RawRoad,
  ROAD_PRIORITY,
  Vec2Tuple,
  WalkwayItem,
  WaterLine,
  WaterPolygon,
  ZonePolygon,
} from './types';

export function getRoadPriority(type: string): number {
  return ROAD_PRIORITY[type] ?? 1;
}

export function getRoadWidth(road: Pick<RawRoad, 't' | 'l' | 'b'>): number {
  const isElevatedOrLink =
    road.b === 1 || (typeof road.t === 'string' && road.t.endsWith('_link'));
  const minElevatedWidth = isElevatedOrLink ? 9.0 : 4.5;

  if (typeof road.l === 'number' && Number.isFinite(road.l) && road.l > 0) {
    return Math.max(minElevatedWidth, Math.min(28, road.l * 3.6));
  }
  switch (road.t) {
    case 'motorway':
    case 'trunk':
      return 13;
    case 'primary':
      return 11;
    case 'secondary':
      return Math.max(minElevatedWidth, 9);
    case 'tertiary':
      return Math.max(minElevatedWidth, 7);
    default:
      return isElevatedOrLink ? 9.0 : 5.5;
  }
}

export function polygonAreaAbs(points: Vec2Tuple[]): number {
  if (points.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const [x1, z1] = points[i];
    const [x2, z2] = points[(i + 1) % points.length];
    sum += x1 * z2 - x2 * z1;
  }
  return Math.abs(sum) * 0.5;
}

function deterministicHash(x: number, z: number): number {
  const n = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453123;
  return n - Math.floor(n);
}

export function computeBuildingHeight(
  raw: RawBuilding,
  cx: number,
  cz: number,
  area: number,
  halfSize: number
): number {
  if (typeof raw.h === 'number' && Number.isFinite(raw.h) && raw.h > 0) {
    return Math.max(4, Math.min(380, raw.h));
  }
  const distNorm = Math.min(1, Math.hypot(cx, cz) / Math.max(400, halfSize * 0.9));
  const centerBias = (1 - distNorm) * (1 - distNorm);
  const areaNorm = Math.min(1, area / 2400);
  const hash = deterministicHash(Math.round(cx), Math.round(cz));
  const height = 10 + centerBias * 32 + areaNorm * 11 + hash * 12;
  return Math.max(10, Math.min(65, Math.round(height * 10) / 10));
}

function isValidVec2(v: unknown): v is Vec2Tuple {
  return (
    Array.isArray(v) &&
    v.length >= 2 &&
    typeof v[0] === 'number' &&
    typeof v[1] === 'number' &&
    Number.isFinite(v[0]) &&
    Number.isFinite(v[1])
  );
}

function stripClosingDuplicate(pts: Vec2Tuple[]): Vec2Tuple[] {
  if (pts.length > 2) {
    const first = pts[0];
    const last = pts[pts.length - 1];
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) < 0.01) {
      return pts.slice(0, -1);
    }
  }
  return pts;
}

const BRIDGE_CONNECT_EPS = 8; // m: bridge endpoints closer than this to another b:1 endpoint count as connected
const BRIDGE_GROUND_LINK_DIST = 20; // m: max gap to generate a sloped connector ramp to a normal road
const BRIDGE_TAPER_LEN = 30; // m: smooth descent distance when tapering a bridge end down to ground

function closestPointOnSeg2D(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number
): { x: number; z: number; dist: number } {
  const dx = bx - ax;
  const dz = bz - az;
  const lenSq = dx * dx + dz * dz;
  let t = 0;
  if (lenSq > 1e-9) {
    t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / lenSq));
  }
  const cx = ax + dx * t;
  const cz = az + dz * t;
  return { x: cx, z: cz, dist: Math.hypot(px - cx, pz - cz) };
}

function polylineLength(pts: Vec2Tuple[]): number {
  let total = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    total += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
  }
  return total;
}

function smoothstep01(t: number): number {
  const c = t < 0 ? 0 : t > 1 ? 1 : t;
  return c * c * (3 - 2 * c);
}

/**
 * Splits a bridge polyline at ~2.5m intervals along `taperLen` meters and smoothly
 * eases elevation `py` down to `targetY` with zero jagged steps.
 */
function taperBridgeEnd(
  pts: Vec2Tuple[],
  py: number[],
  fromStart: boolean,
  taperLen: number,
  targetY: number
): { p: Vec2Tuple[]; py: number[] } {
  if (pts.length < 2 || taperLen <= 0.5) return { p: pts, py };

  const workP = fromStart ? [...pts] : [...pts].reverse();
  const workY = fromStart ? [...py] : [...py].reverse();

  // Subdivide the first `taperLen` meters roughly every 2.5m for continuous smooth slope
  const stepDist = 2.5;
  const subP: Vec2Tuple[] = [workP[0]];
  const subY: number[] = [workY[0]];
  let accum = 0;

  for (let i = 0; i < workP.length - 1; i++) {
    const [ax, az] = workP[i];
    const [bx, bz] = workP[i + 1];
    const ya = workY[i];
    const yb = workY[i + 1];
    const segLen = Math.hypot(bx - ax, bz - az);

    if (accum < taperLen && segLen > 0.05) {
      const startD = accum;
      const endD = accum + segLen;
      const limitD = Math.min(endD, taperLen);
      for (let d = Math.floor(startD / stepDist + 1) * stepDist; d < limitD - 0.1; d += stepDist) {
        const t = (d - startD) / segLen;
        subP.push([ax + (bx - ax) * t, az + (bz - az) * t]);
        subY.push(ya + (yb - ya) * t);
      }
      if (endD > taperLen + 0.1) {
        const tCut = (taperLen - startD) / segLen;
        subP.push([ax + (bx - ax) * tCut, az + (bz - az) * tCut]);
        subY.push(ya + (yb - ya) * tCut);
      }
    }
    subP.push([bx, bz]);
    subY.push(yb);
    accum += segLen;
  }

  // Apply smoothstep slope from targetY at index 0 up to bridge deck height at taperLen
  const totalLen = Math.max(taperLen, 0.001);
  const startBaseY = subY[0];
  let d = 0;
  subY[0] = Math.min(subY[0], targetY);
  for (let i = 0; i < subP.length - 1; i++) {
    const segLen = Math.hypot(subP[i + 1][0] - subP[i][0], subP[i + 1][1] - subP[i][1]);
    d += segLen;
    if (d <= taperLen + 0.05) {
      const ratio = smoothstep01(d / totalLen);
      const slopeY = targetY + (startBaseY - targetY) * ratio;
      subY[i + 1] = Math.min(subY[i + 1], slopeY);
    } else {
      break;
    }
  }

  if (!fromStart) {
    subP.reverse();
    subY.reverse();
  }
  return { p: subP, py: subY };
}

/**
 * Generates a subdivided (~2.5m spacing) sloped connector ramp between a bridge tip
 * and a ground road point so mesh and physics match vertex-for-vertex.
 */
function buildSubdividedRamp(
  startPt: Vec2Tuple,
  endPt: Vec2Tuple,
  startY: number,
  endY: number
): { p: Vec2Tuple[]; py: number[] } {
  const len = Math.hypot(endPt[0] - startPt[0], endPt[1] - startPt[1]);
  const segs = Math.max(1, Math.ceil(len / 2.5));
  const p: Vec2Tuple[] = [];
  const py: number[] = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    p.push([
      startPt[0] + (endPt[0] - startPt[0]) * t,
      startPt[1] + (endPt[1] - startPt[1]) * t,
    ]);
    py.push(startY + (endY - startY) * smoothstep01(t));
  }
  return { p, py };
}

/**
 * Detects isolated b:1 bridge endpoints (> 8m from any other b:1 endpoint).
 * - Boundary-clipped endpoints (|x| or |z| >= halfSize - 5): keep FULL elevated bridge
 *   deck height right up to the map edge so cross-river bridges never plunge into water!
 * - Within 20m of a non-bridge road: adds a smooth subdivided connector ramp.
 * - Otherwise: smoothly tapers the final 30m of the bridge down to ground level.
 */
export function connectBridgeEndpointsAndRamps(
  roads: NormalizedRoad[],
  halfSize = 1500
): NormalizedRoad[] {
  const bridgeIndices: number[] = [];
  const groundRoads: NormalizedRoad[] = [];

  for (let i = 0; i < roads.length; i++) {
    if (roads[i].isBridge) {
      bridgeIndices.push(i);
    } else {
      groundRoads.push(roads[i]);
    }
  }

  if (bridgeIndices.length === 0) return roads;

  const isBoundaryClipped = (ex: number, ez: number): boolean =>
    Math.abs(ex) >= halfSize - 5 || Math.abs(ez) >= halfSize - 5;

  const isEndpointConnected = (
    selfIdx: number,
    ex: number,
    ez: number
  ): boolean => {
    const selfRoad = roads[selfIdx];
    const pFirst = selfRoad.p[0];
    const pLast = selfRoad.p[selfRoad.p.length - 1];
    // Self-loop check
    if (
      Math.hypot(pFirst[0] - pLast[0], pFirst[1] - pLast[1]) <= BRIDGE_CONNECT_EPS &&
      (Math.hypot(ex - pFirst[0], ez - pFirst[1]) < 0.01 ||
        Math.hypot(ex - pLast[0], ez - pLast[1]) < 0.01)
    ) {
      return true;
    }

    for (const otherIdx of bridgeIndices) {
      if (otherIdx === selfIdx) continue;
      const other = roads[otherIdx];
      const o0 = other.p[0];
      const o1 = other.p[other.p.length - 1];
      if (
        Math.hypot(ex - o0[0], ez - o0[1]) <= BRIDGE_CONNECT_EPS ||
        Math.hypot(ex - o1[0], ez - o1[1]) <= BRIDGE_CONNECT_EPS
      ) {
        return true;
      }
    }
    return false;
  };

  const findNearestGroundRoad = (
    ex: number,
    ez: number
  ): { x: number; z: number; dist: number; road: NormalizedRoad } | null => {
    let best: { x: number; z: number; dist: number; road: NormalizedRoad } | null = null;
    for (const gr of groundRoads) {
      for (let i = 0; i < gr.p.length - 1; i++) {
        const cp = closestPointOnSeg2D(
          ex,
          ez,
          gr.p[i][0],
          gr.p[i][1],
          gr.p[i + 1][0],
          gr.p[i + 1][1]
        );
        if (!best || cp.dist < best.dist) {
          best = { x: cp.x, z: cp.z, dist: cp.dist, road: gr };
        }
      }
    }
    return best;
  };

  const generatedRamps: NormalizedRoad[] = [];

  for (const bIdx of bridgeIndices) {
    const road = roads[bIdx];
    const baseY = road.yOffset;
    let pts = road.p;
    let py = road.p.map(() => baseY);

    const startPt0 = pts[0];
    const endPt0 = pts[pts.length - 1];
    const startIsolated =
      !isBoundaryClipped(startPt0[0], startPt0[1]) &&
      !isEndpointConnected(bIdx, startPt0[0], startPt0[1]);
    const endIsolated =
      !isBoundaryClipped(endPt0[0], endPt0[1]) &&
      !isEndpointConnected(bIdx, endPt0[0], endPt0[1]);

    const totalLen = polylineLength(pts);
    const maxPerEnd =
      startIsolated && endIsolated
        ? Math.min(BRIDGE_TAPER_LEN, totalLen * 0.45)
        : Math.min(BRIDGE_TAPER_LEN, totalLen * 0.9);

    const handleEnd = (fromStart: boolean) => {
      const endPt = fromStart ? pts[0] : pts[pts.length - 1];
      const [ex, ez] = endPt;
      const near = findNearestGroundRoad(ex, ez);

      if (near && near.dist <= BRIDGE_GROUND_LINK_DIST) {
        const targetY = near.road.yOffset;
        const gap = near.dist;
        let rampStartY = baseY;

        if (gap <= 1.2) {
          const tapered = taperBridgeEnd(pts, py, fromStart, maxPerEnd, targetY);
          pts = tapered.p;
          py = tapered.py;
        } else {
          const bridgeShareLen = Math.min(maxPerEnd, Math.max(0, BRIDGE_TAPER_LEN - gap));
          if (bridgeShareLen > 0.5) {
            const totalRun = gap + bridgeShareLen;
            rampStartY = targetY + (baseY - targetY) * (gap / totalRun);
            const tapered = taperBridgeEnd(pts, py, fromStart, bridgeShareLen, rampStartY);
            pts = tapered.p;
            py = tapered.py;
          }

          const rampGeom = buildSubdividedRamp([ex, ez], [near.x, near.z], rampStartY, targetY);
          generatedRamps.push({
            t: road.t,
            p: rampGeom.p,
            py: rampGeom.py,
            n: road.n || near.road.n,
            width: Math.max(8.8, Math.min(road.width, Math.max(road.width * 0.94, near.road.width))),
            isBridge: false,
            isRamp: true,
            priority: Math.max(road.priority, near.road.priority),
            yOffset: targetY,
          });
        }
      } else {
        const tapered = taperBridgeEnd(pts, py, fromStart, maxPerEnd, 0.08);
        pts = tapered.p;
        py = tapered.py;
      }
    };

    if (startIsolated) handleEnd(true);
    if (endIsolated) handleEnd(false);

    road.p = pts;
    road.py = py;
  }

  return generatedRamps.length > 0 ? [...roads, ...generatedRamps] : roads;
}

export function parseAndNormalizeMapData(
  input: unknown,
  sourceLabel = 'map_data.json'
): CityMapData {
  if (!input || typeof input !== 'object') {
    throw new Error('地圖資料格式無效：必須是 JSON 物件');
  }

  const raw = input as Partial<RawMapData>;
  if (!Array.isArray(raw.roads) || raw.roads.length === 0) {
    throw new Error('地圖資料缺少有效的 roads 陣列');
  }
  if (!Array.isArray(raw.buildings)) {
    throw new Error('地圖資料缺少有效的 buildings 陣列');
  }

  let halfSize =
    typeof raw.meta?.halfSize === 'number' &&
    Number.isFinite(raw.meta.halfSize) &&
    raw.meta.halfSize >= 200
      ? raw.meta.halfSize
      : 0;

  const roads: NormalizedRoad[] = [];
  for (const r of raw.roads) {
    if (!r || !Array.isArray(r.p)) continue;
    const pts: Vec2Tuple[] = [];
    for (const pt of r.p) {
      if (isValidVec2(pt)) {
        pts.push([pt[0], pt[1]]);
        if (halfSize === 0) {
          // Track max extent below
        }
      }
    }
    if (pts.length < 2) continue;
    const type = typeof r.t === 'string' && r.t.trim() ? r.t.trim() : 'unclassified';
    const isBridge = r.b === 1;
    const priority = getRoadPriority(type);
    const width = getRoadWidth({ t: type, l: r.l, b: r.b });
    // Layer roads delicately on Y so intersections never Z-fight
    const baseY = 0.08 + priority * 0.035;
    const yOffset = isBridge ? BRIDGE_DECK_Y + priority * 0.02 : baseY;

    roads.push({
      t: type,
      p: pts,
      n: typeof r.n === 'string' ? r.n.trim() : '',
      o: r.o === 1 || r.o === -1 ? r.o : undefined,
      lanes: typeof r.l === 'number' && r.l > 0 ? r.l : undefined,
      width,
      isBridge,
      isTunnel: r.tu === 1,
      layer: typeof r.ly === 'number' && Number.isFinite(r.ly) ? r.ly : undefined,
      priority,
      yOffset,
    });
  }

  if (roads.length === 0) {
    throw new Error('roads 中沒有包含有效線段的道路');
  }

  if (halfSize === 0) {
    let maxCoord = 500;
    for (const r of roads) {
      for (const [x, z] of r.p) {
        maxCoord = Math.max(maxCoord, Math.abs(x), Math.abs(z));
      }
    }
    halfSize = Math.ceil(maxCoord / 100) * 100;
  }

  const buildings: NormalizedBuilding[] = [];
  for (const b of raw.buildings) {
    if (!b || !Array.isArray(b.p)) continue;
    const validPts: Vec2Tuple[] = [];
    for (const pt of b.p) {
      if (isValidVec2(pt)) validPts.push([pt[0], pt[1]]);
    }
    const cleanPts = stripClosingDuplicate(validPts);
    if (cleanPts.length < 3) continue;

    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    let sumX = 0;
    let sumZ = 0;
    for (const [x, z] of cleanPts) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
      sumX += x;
      sumZ += z;
    }
    const cx = sumX / cleanPts.length;
    const cz = sumZ / cleanPts.length;
    const area = polygonAreaAbs(cleanPts);
    if (area < 4) continue;

    const bName = typeof b.n === 'string' && b.n.trim() ? b.n.trim() : undefined;
    const bHeight = computeBuildingHeight(b, cx, cz, area, halfSize);
    const category = classifyBuildingCategory(b.k, bName, bHeight, area, cx, cz);

    buildings.push({
      p: cleanPts,
      height: bHeight,
      name: bName,
      category,
      isFloatingSkybridge: isFloatingSkybridgeBuilding(bName, cx, cz),
      isRafflesTower: isRafflesCityBuilding(bName, cx, cz) && !isFloatingSkybridgeBuilding(bName, cx, cz),
      isGrandTheatre: isGrandTheatreBuilding(bName),
      minX,
      maxX,
      minZ,
      maxZ,
      cx,
      cz,
      area,
    });
  }

  const signals: Vec2Tuple[] = [];
  if (Array.isArray(raw.signals)) {
    for (const s of raw.signals) {
      if (isValidVec2(s)) {
        signals.push([s[0], s[1]]);
      }
    }
  }

  const computeBounds = (pts: Vec2Tuple[]) => {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const [x, z] of pts) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    return { minX, maxX, minZ, maxZ };
  };

  const water: WaterPolygon[] = [];
  if (Array.isArray(raw.water)) {
    for (const w of raw.water) {
      if (!w || !Array.isArray(w.p)) continue;
      const outer = stripClosingDuplicate(w.p.filter(isValidVec2).map(([x, z]) => [x, z] as Vec2Tuple));
      if (outer.length < 3) continue;
      const holes: Vec2Tuple[][] = [];
      if (Array.isArray(w.h)) {
        for (const hr of w.h) {
          if (!Array.isArray(hr)) continue;
          const cleanHole = stripClosingDuplicate(hr.filter(isValidVec2).map(([x, z]) => [x, z] as Vec2Tuple));
          if (cleanHole.length >= 3) holes.push(cleanHole);
        }
      }
      const bb = computeBounds(outer);
      water.push({
        p: outer,
        h: holes,
        n: typeof w.n === 'string' && w.n.trim() ? w.n.trim() : undefined,
        ...bb,
      });
    }
  }

  const waterLines: WaterLine[] = [];
  if (Array.isArray(raw.waterLines)) {
    for (const wl of raw.waterLines) {
      if (!wl || !Array.isArray(wl.p)) continue;
      const pts = wl.p.filter(isValidVec2).map(([x, z]) => [x, z] as Vec2Tuple);
      if (pts.length < 2) continue;
      waterLines.push({
        p: pts,
        t: typeof wl.t === 'string' && wl.t.trim() ? wl.t.trim() : 'river',
        n: typeof wl.n === 'string' && wl.n.trim() ? wl.n.trim() : undefined,
      });
    }
  }

  const zones: ZonePolygon[] = [];
  if (Array.isArray(raw.zones)) {
    for (const zItem of raw.zones) {
      if (!zItem || !Array.isArray(zItem.p)) continue;
      const pts = stripClosingDuplicate(zItem.p.filter(isValidVec2).map(([x, z]) => [x, z] as Vec2Tuple));
      if (pts.length < 3) continue;
      const k = zItem.k === 'g' || zItem.k === 'p' || zItem.k === 'c' ? zItem.k : 'c';
      zones.push({
        k,
        p: pts,
        n: typeof zItem.n === 'string' && zItem.n.trim() ? zItem.n.trim() : undefined,
        ...computeBounds(pts),
      });
    }
  }

  const pois: PoiItem[] = [];
  if (Array.isArray(raw.pois)) {
    for (const item of raw.pois) {
      if (
        Array.isArray(item) &&
        item.length >= 4 &&
        typeof item[0] === 'number' &&
        typeof item[1] === 'number' &&
        Number.isFinite(item[0]) &&
        Number.isFinite(item[1])
      ) {
        const name = typeof item[3] === 'string' ? item[3].trim() : '';
        if (!name) continue;
        pois.push({
          x: item[0],
          z: item[1],
          category: typeof item[2] === 'string' ? item[2].trim() : 'shop',
          name,
        });
      }
    }
  }

  const trees: Vec2Tuple[] = [];
  if (Array.isArray(raw.trees)) {
    for (const t of raw.trees) {
      if (isValidVec2(t)) trees.push([t[0], t[1]]);
    }
  }

  const crossings: Vec2Tuple[] = [];
  if (Array.isArray(raw.crossings)) {
    for (const c of raw.crossings) {
      if (isValidVec2(c)) crossings.push([c[0], c[1]]);
    }
  }

  const busStops: BusStopItem[] = [];
  if (Array.isArray(raw.busStops)) {
    for (const bs of raw.busStops) {
      if (
        Array.isArray(bs) &&
        bs.length >= 2 &&
        typeof bs[0] === 'number' &&
        typeof bs[1] === 'number' &&
        Number.isFinite(bs[0]) &&
        Number.isFinite(bs[1])
      ) {
        busStops.push({
          x: bs[0],
          z: bs[1],
          name: typeof bs[2] === 'string' && bs[2].trim() ? bs[2].trim() : undefined,
        });
      }
    }
  }

  const walkways: WalkwayItem[] = [];
  if (Array.isArray(raw.walkways)) {
    for (const wk of raw.walkways) {
      if (!wk || !Array.isArray(wk.p)) continue;
      const pts = wk.p.filter(isValidVec2).map(([x, z]) => [x, z] as Vec2Tuple);
      if (pts.length < 2) continue;
      walkways.push({
        p: pts,
        n: typeof wk.n === 'string' && wk.n.trim() ? wk.n.trim() : undefined,
      });
    }
  }

  const center: Vec2Tuple = isValidVec2(raw.meta?.center)
    ? [raw.meta.center[0], raw.meta.center[1]]
    : [106.577, 29.558];

  const envHalfSize =
    typeof raw.meta?.envHalfSize === 'number' &&
    Number.isFinite(raw.meta.envHalfSize) &&
    raw.meta.envHalfSize >= halfSize
      ? raw.meta.envHalfSize
      : halfSize;

  const version = typeof raw.meta?.version === 'number' ? raw.meta.version : 1;

  const connectedRoads = connectBridgeEndpointsAndRamps(roads, halfSize);
  applyBuildingTunnelClearance(buildings, connectedRoads);

  return {
    version,
    halfSize,
    envHalfSize,
    center,
    roads: connectedRoads,
    buildings,
    signals,
    water,
    waterLines,
    zones,
    pois,
    trees,
    crossings,
    busStops,
    walkways,
    sourceLabel,
  };
}

const MAP_CACHE_DB = 'chongqing-rush-db';
const MAP_CACHE_STORE = 'maps';
const MAP_CACHE_KEY = 'custom-map';

interface CachedMapRecord {
  rawJson: unknown;
  sourceLabel: string;
  savedAt: number;
}

function openMapCacheDB(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(MAP_CACHE_DB, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(MAP_CACHE_STORE)) {
          db.createObjectStore(MAP_CACHE_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveCustomMapToCache(
  rawJson: unknown,
  sourceLabel: string
): Promise<void> {
  const db = await openMapCacheDB();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(MAP_CACHE_STORE, 'readwrite');
      const store = tx.objectStore(MAP_CACHE_STORE);
      const record: CachedMapRecord = {
        rawJson,
        sourceLabel,
        savedAt: Date.now(),
      };
      store.put(record, MAP_CACHE_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export async function loadCachedMap(): Promise<CityMapData | null> {
  const db = await openMapCacheDB();
  if (!db) return null;
  const record = await new Promise<CachedMapRecord | null>((resolve) => {
    try {
      const tx = db.transaction(MAP_CACHE_STORE, 'readonly');
      const store = tx.objectStore(MAP_CACHE_STORE);
      const req = store.get(MAP_CACHE_KEY);
      req.onsuccess = () => {
        db.close();
        resolve((req.result as CachedMapRecord | undefined) ?? null);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
  if (!record || !record.rawJson) return null;
  try {
    return parseAndNormalizeMapData(
      record.rawJson,
      `${record.sourceLabel}（本機快取）`
    );
  } catch {
    return null;
  }
}

export async function fetchDefaultMapData(
  url = '/map_data_v2.json'
): Promise<CityMapData> {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}: 無法載入 ${url}`);
  }
  const text = await res.text();
  if (!text.trim() || text.trim().startsWith('<')) {
    throw new Error(`找不到有效的 JSON 地圖檔 (${url})`);
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`${url} 不是合法的 JSON 格式`);
  }
  return parseAndNormalizeMapData(json, url);
}

export async function fetchBestMapData(): Promise<CityMapData> {
  const candidates = ['/map_data_v2.json', '/map_data.json'];
  let lastError: unknown = null;
  for (const url of candidates) {
    try {
      return await fetchDefaultMapData(url);
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error('無法載入 /map_data_v2.json 或 /map_data.json');
}

export async function readMapDataFile(file: File): Promise<CityMapData> {
  const text = await file.text();
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error('選取的檔案不是有效的 JSON 格式');
  }
  const parsed = parseAndNormalizeMapData(json, file.name);
  await saveCustomMapToCache(json, file.name);
  return parsed;
}
