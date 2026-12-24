import { closestPointOnSeg2D, pointInRing2D, pointInWater } from './geoHelpers';
import {
  CityMapData,
  NormalizedRoad,
  WalkwayItem,
  WaterPolygon,
  ZonePolygon,
} from './types';

export const GUARDRAIL_WIDTH = 0.38;
export const GUARDRAIL_HALF_THICK = GUARDRAIL_WIDTH * 0.5; // 0.19m
export const GUARDRAIL_INNER_INSET = 0.15; // Inner face sits at halfWidth - 0.15m
export const GUARDRAIL_CENTER_OFFSET_DELTA =
  GUARDRAIL_HALF_THICK - GUARDRAIL_INNER_INSET; // +0.04m from halfWidth

// Explicit vertical bounds for thick bridge box girders, grounded/submerged piers, and A-frame pylons
export const WATER_Y = -4.2;
export const WATER_SURFACE_Y = WATER_Y;
export const BRIDGE_BOX_GIRDER_TOP_OFFSET = 0.05; // topY = deckY - 0.05
export const BRIDGE_BOX_GIRDER_BOTTOM_OFFSET = 1.8; // bottomY = deckY - 1.8 (1.75m solid thickness)
export const BRIDGE_BOX_GIRDER_WIDTH_RATIO = 0.96; // width = roadWidth * 0.96

export const BRIDGE_PIER_SPACING = 36.0; // m along b:1 bridge polylines
export const BRIDGE_PIER_TOP_OFFSET = 1.4; // topY = deckY - 1.4 (overlaps 0.4m inside box girder)
export const BRIDGE_PIER_BOTTOM_Y = WATER_Y - 6.0; // -10.2m: buried 6.0m below water (-4.2m) & 10.2m below land (0)
export const BRIDGE_SIDE_CAP_TOP_Y = -1.6; // Monolithic solid concrete side pier pedestal (-1.6m .. -10.2m)

export const BRIDGE_TOWER_LEG_BOTTOM_Y = 0.2; // Red A-frame legs insert into concrete pile cap (topY=0.8)
export const BRIDGE_TOWER_CAP_TOP_Y = 0.8; // Solid concrete pile cap rises 5.0m above water (-4.2m)
export const BRIDGE_TOWER_CAP_BOTTOM_Y = WATER_Y - 6.0; // -10.2m: total height 11.0m, centerY = -4.7m (6.0m below water)

// River-wetted dark immersion waterline collar spanning WATER_Y - 0.3m (-4.5m) .. WATER_Y + 0.55m (-3.65m)
export const BRIDGE_WATERLINE_BAND_BOTTOM_Y = WATER_Y - 0.3; // -4.5m
export const BRIDGE_WATERLINE_BAND_TOP_Y = WATER_Y + 0.55; // -3.65m

export interface VerticalSpan {
  topY: number;
  bottomY: number;
  height: number;
  centerY: number;
}

/**
 * Unified explicit top/bottom vertical placement helper (`height = topY - bottomY`,
 * `centerY = (topY + bottomY) * 0.5`) so BoxGeometry / CylinderGeometry columns,
 * pile caps, and box girders never suffer center-offset floating errors.
 */
export function placeVertical(topY: number, bottomY: number): VerticalSpan {
  return {
    topY,
    bottomY,
    height: topY - bottomY,
    centerY: (topY + bottomY) * 0.5,
  };
}

export interface BridgeTowerAnchor {
  name: string;
  centerX: number;
  centerZ: number;
  deckY: number;
  ux: number;
  uz: number;
  perpX: number;
  perpZ: number;
  deckOuterHalf: number;
}

/**
 * Resolves the exact deterministic anchor pose of an iconic cable-stayed bridge tower
 * (e.g. 千厮门大桥, 东水门大桥), centered across parallel twin carriageways over water.
 * Shared by both 3D tower construction (`chongqingV2.ts`) and the `[6]` river inspect camera.
 */
export function findIconicBridgeTowerAnchor(
  roads: NormalizedRoad[],
  waterPolys: WaterPolygon[],
  keywordPrefix: string
): BridgeTowerAnchor | null {
  const bridgeSegs = roads.filter((r) => r.isBridge && r.n.includes(keywordPrefix));
  if (bridgeSegs.length === 0) return null;

  let bestMid: {
    road: NormalizedRoad;
    x: number;
    z: number;
    y: number;
    ux: number;
    uz: number;
    width: number;
    score: number;
  } | null = null;

  for (const br of bridgeSegs) {
    for (let i = 0; i < br.p.length - 1; i++) {
      const [ax, az] = br.p[i];
      const [bx, bz] = br.p[i + 1];
      const mx = (ax + bx) * 0.5;
      const mz = (az + bz) * 0.5;
      const len = Math.hypot(bx - ax, bz - az);
      const overWater = waterPolys.length > 0 && pointInWater(mx, mz, waterPolys);
      const score = len + (overWater ? 400 : 0);
      if (!bestMid || score > bestMid.score) {
        const ux = (bx - ax) / Math.max(0.01, len);
        const uz = (bz - az) / Math.max(0.01, len);
        const my = br.py ? (br.py[i] + br.py[i + 1]) * 0.5 : br.yOffset;
        bestMid = { road: br, x: mx, z: mz, y: my, ux, uz, width: br.width, score };
      }
    }
  }

  if (!bestMid) return null;

  const perpX = -bestMid.uz;
  const perpZ = bestMid.ux;
  let twinLat = 0;
  let twinHalfW = bestMid.width * 0.5;
  for (const br of bridgeSegs) {
    if (br === bestMid.road) continue;
    for (let i = 0; i < br.p.length - 1; i++) {
      const cp = closestPointOnSeg2D(
        bestMid.x,
        bestMid.z,
        br.p[i][0],
        br.p[i][1],
        br.p[i + 1][0],
        br.p[i + 1][1]
      );
      const d = Math.sqrt(cp.distSq);
      if (d > 2.5 && d < 22) {
        const lat = (cp.x - bestMid.x) * perpX + (cp.z - bestMid.z) * perpZ;
        if (Math.abs(lat) > Math.abs(twinLat)) {
          twinLat = lat;
          twinHalfW = Math.max(twinHalfW, br.width * 0.5);
        }
      }
    }
  }

  return {
    name: bestMid.road.n,
    centerX: bestMid.x + perpX * (twinLat * 0.5),
    centerZ: bestMid.z + perpZ * (twinLat * 0.5),
    deckY: bestMid.y,
    ux: bestMid.ux,
    uz: bestMid.uz,
    perpX,
    perpZ,
    deckOuterHalf: Math.abs(twinLat) * 0.5 + twinHalfW,
  };
}

export interface ElevatedSegmentInfo {
  roadIdx: number;
  ax: number;
  az: number;
  bx: number;
  bz: number;
  ya: number;
  yb: number;
  halfWidth: number;
}

export interface DeckJointCap {
  x: number;
  y: number;
  z: number;
  radius: number;
  roadIndices?: number[];
}

export interface VisualGuardrailSegment {
  roadIdx: number;
  side: -1 | 1;
  ax: number;
  az: number;
  bx: number;
  bz: number;
  ya: number;
  yb: number;
  railH: number;
  halfThick: number;
  /** Unit direction along guardrail from A to B */
  ux: number;
  uz: number;
  /** Unit normal pointing INWARD toward the owning road centerline */
  inNx: number;
  inNz: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  minY: number;
  maxY: number;
}

export interface BridgePierSpec {
  roadIdx: number;
  roadName: string;
  x: number;
  z: number;
  deckY: number;
  topY: number;
  bottomY: number;
  width: number;
  yaw: number;
  ux: number;
  uz: number;
  overWater: boolean;
}

export interface ElevatedJunctionPoint {
  x: number;
  y: number;
  z: number;
}

export function collectElevatedSegments(
  roads: NormalizedRoad[]
): ElevatedSegmentInfo[] {
  const segs: ElevatedSegmentInfo[] = [];
  for (let roadIdx = 0; roadIdx < roads.length; roadIdx++) {
    const road = roads[roadIdx];
    if (!road.isBridge && !road.isRamp) continue;
    const halfWidth = road.width * 0.5;
    for (let i = 0; i < road.p.length - 1; i++) {
      const [ax, az] = road.p[i];
      const [bx, bz] = road.p[i + 1];
      if (Math.hypot(bx - ax, bz - az) < 0.25) continue;
      const ya = road.py ? road.py[i] : road.yOffset;
      const yb = road.py ? road.py[i + 1] : road.yOffset;
      segs.push({ roadIdx, ax, az, bx, bz, ya, yb, halfWidth });
    }
  }
  return segs;
}

/**
 * Returns true when a world point (px, py, pz) lies inside the effective carriageway
 * width of ANY OTHER elevated bridge or ramp segment at a compatible vertical level.
 */
export function isPointInsideOtherElevatedDeck(
  px: number,
  py: number,
  pz: number,
  selfRoadIdx: number,
  elevatedSegs: ElevatedSegmentInfo[],
  padding = 0.55,
  verticalTol = 2.6
): boolean {
  for (const s of elevatedSegs) {
    if (s.roadIdx === selfRoadIdx) continue;
    const dx = s.bx - s.ax;
    const dz = s.bz - s.az;
    const lenSq = dx * dx + dz * dz;
    if (lenSq < 1e-6) continue;
    const lim = s.halfWidth + padding;
    if (
      px < Math.min(s.ax, s.bx) - lim ||
      px > Math.max(s.ax, s.bx) + lim ||
      pz < Math.min(s.az, s.bz) - lim ||
      pz > Math.max(s.az, s.bz) + lim
    ) {
      continue;
    }
    let t = ((px - s.ax) * dx + (pz - s.az) * dz) / lenSq;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
    const segY = s.ya + (s.yb - s.ya) * t;
    if (Math.abs(segY - py) > verticalTol) continue;
    const ox = px - (s.ax + dx * t);
    const oz = pz - (s.az + dz * t);
    if (ox * ox + oz * oz <= lim * lim) {
      return true;
    }
  }
  return false;
}

function segmentIntersection2D(
  s1: ElevatedSegmentInfo,
  s2: ElevatedSegmentInfo
): { x: number; z: number; y: number } | null {
  const ux = s1.bx - s1.ax;
  const uz = s1.bz - s1.az;
  const vx = s2.bx - s2.ax;
  const vz = s2.bz - s2.az;
  const uLen = Math.hypot(ux, uz);
  const vLen = Math.hypot(vx, vz);
  if (uLen < 1e-4 || vLen < 1e-4) return null;
  const denom = ux * vz - uz * vx;
  // Require genuine non-parallel crossing (angle > ~14 deg) so side-by-side viaducts never merge
  if (Math.abs(denom) / (uLen * vLen) < 0.24) return null;
  const t = ((s2.ax - s1.ax) * vz - (s2.az - s1.az) * vx) / denom;
  const u = ((s2.ax - s1.ax) * uz - (s2.az - s1.az) * ux) / denom;
  if (t < -0.05 || t > 1.05 || u < -0.05 || u > 1.05) return null;
  const ct = Math.max(0, Math.min(1, t));
  const cu = Math.max(0, Math.min(1, u));
  const y1 = s1.ya + (s1.yb - s1.ya) * ct;
  const y2 = s2.ya + (s2.yb - s2.ya) * cu;
  if (Math.abs(y1 - y2) > 0.85) return null;
  return {
    x: s1.ax + ux * ct,
    z: s1.az + uz * ct,
    y: Math.max(y1, y2),
  };
}

function pushMergedCap(caps: DeckJointCap[], candidate: DeckJointCap): void {
  for (const c of caps) {
    if (
      Math.hypot(c.x - candidate.x, c.z - candidate.z) < 4.0 &&
      Math.abs(c.y - candidate.y) < 0.85
    ) {
      // Blend toward center of cluster and keep generous covering radius + top flush height
      c.x = (c.x + candidate.x) * 0.5;
      c.z = (c.z + candidate.z) * 0.5;
      c.y = Math.max(c.y, candidate.y);
      c.radius = Math.max(c.radius, candidate.radius);
      if (candidate.roadIndices) {
        const set = new Set(c.roadIndices ?? []);
        for (const rIdx of candidate.roadIndices) set.add(rIdx);
        c.roadIndices = Array.from(set);
      }
      return;
    }
  }
  caps.push(candidate);
}

/**
 * Generates circular asphalt joint caps covering V-shaped notch gaps at all
 * genuine same-level elevated bridge/ramp forks, merges, and crossings so decks
 * merge seamlessly without bridging separate parallel viaducts or stacked levels.
 */
export function collectElevatedJointCaps(
  roads: NormalizedRoad[],
  elevatedSegs?: ElevatedSegmentInfo[]
): DeckJointCap[] {
  const segs = elevatedSegs ?? collectElevatedSegments(roads);
  const caps: DeckJointCap[] = [];

  // 1. Nearby endpoints between connected elevated bridges (<= 8.5m, same level |dy| <= 0.85m)
  for (let i = 0; i < roads.length; i++) {
    const ra = roads[i];
    if (!ra.isBridge) continue;
    if (ra.p.length < 2) continue;
    const endsA: Array<[number, number, number]> = [
      [ra.p[0][0], ra.p[0][1], ra.py ? ra.py[0] : ra.yOffset],
      [
        ra.p[ra.p.length - 1][0],
        ra.p[ra.p.length - 1][1],
        ra.py ? ra.py[ra.py.length - 1] : ra.yOffset,
      ],
    ];
    for (let j = i + 1; j < roads.length; j++) {
      const rb = roads[j];
      if (!rb.isBridge) continue;
      if (rb.p.length < 2) continue;
      const endsB: Array<[number, number, number]> = [
        [rb.p[0][0], rb.p[0][1], rb.py ? rb.py[0] : rb.yOffset],
        [
          rb.p[rb.p.length - 1][0],
          rb.p[rb.p.length - 1][1],
          rb.py ? rb.py[rb.py.length - 1] : rb.yOffset,
        ],
      ];
      for (const ea of endsA) {
        for (const eb of endsB) {
          const d = Math.hypot(ea[0] - eb[0], ea[1] - eb[1]);
          const dy = Math.abs(ea[2] - eb[2]);
          const minY = Math.min(ea[2], eb[2]);
          if (minY < 2.2) continue;
          if (d <= 8.5 && dy <= 0.85) {
            const radius = Math.min(
              10.5,
              Math.max(ra.width, rb.width) * 0.48 + d * 0.25 + 1.0
            );
            pushMergedCap(caps, {
              x: (ea[0] + eb[0]) * 0.5,
              y: Math.max(ea[2], eb[2]),
              z: (ea[1] + eb[1]) * 0.5,
              radius,
              roadIndices: [i, j],
            });
          }
        }
      }
    }
  }

  // 2. Non-parallel intersecting elevated segments at same vertical level (|dy| <= 0.85m)
  for (let i = 0; i < segs.length; i++) {
    const s1 = segs[i];
    for (let j = i + 1; j < segs.length; j++) {
      const s2 = segs[j];
      if (s1.roadIdx === s2.roadIdx) continue;
      const minX1 = Math.min(s1.ax, s1.bx) - 1;
      const maxX1 = Math.max(s1.ax, s1.bx) + 1;
      const minZ1 = Math.min(s1.az, s1.bz) - 1;
      const maxZ1 = Math.max(s1.az, s1.bz) + 1;
      const minX2 = Math.min(s2.ax, s2.bx) - 1;
      const maxX2 = Math.max(s2.ax, s2.bx) + 1;
      const minZ2 = Math.min(s2.az, s2.bz) - 1;
      const maxZ2 = Math.max(s2.az, s2.bz) + 1;
      if (maxX1 < minX2 || maxX2 < minX1 || maxZ1 < minZ2 || maxZ2 < minZ1) {
        continue;
      }
      const hit = segmentIntersection2D(s1, s2);
      if (hit && hit.y >= 2.2) {
        const radius = Math.min(
          10.5,
          Math.max(s1.halfWidth, s2.halfWidth) + 1.8
        );
        pushMergedCap(caps, {
          x: hit.x,
          y: hit.y,
          z: hit.z,
          radius,
          roadIndices: [s1.roadIdx, s2.roadIdx],
        });
      }
    }
  }

  // 3. Elevated bridge endpoints terminating directly into another elevated bridge body (T-merge)
  for (let i = 0; i < roads.length; i++) {
    const r = roads[i];
    if (!r.isBridge) continue;
    if (r.p.length < 2) continue;
    const endpoints: Array<[number, number, number]> = [
      [r.p[0][0], r.p[0][1], r.py ? r.py[0] : r.yOffset],
      [
        r.p[r.p.length - 1][0],
        r.p[r.p.length - 1][1],
        r.py ? r.py[r.p.length - 1] : r.yOffset,
      ],
    ];
    for (const [ex, ez, ey] of endpoints) {
      if (ey < 2.2) continue;
      for (const s of segs) {
        if (s.roadIdx === i) continue;
        if (!roads[s.roadIdx].isBridge) continue;
        const dx = s.bx - s.ax;
        const dz = s.bz - s.az;
        const lenSq = dx * dx + dz * dz;
        if (lenSq < 1e-6) continue;
        const mergeMaxDist = s.halfWidth + 3.2;
        if (
          ex < Math.min(s.ax, s.bx) - mergeMaxDist ||
          ex > Math.max(s.ax, s.bx) + mergeMaxDist ||
          ez < Math.min(s.az, s.bz) - mergeMaxDist ||
          ez > Math.max(s.az, s.bz) + mergeMaxDist
        ) {
          continue;
        }
        const t = Math.max(0, Math.min(1, ((ex - s.ax) * dx + (ez - s.az) * dz) / lenSq));
        const cx = s.ax + dx * t;
        const cz = s.az + dz * t;
        const cy = s.ya + (s.yb - s.ya) * t;
        const d = Math.hypot(ex - cx, ez - cz);
        if (d <= mergeMaxDist && cy >= 2.2 && Math.abs(ey - cy) <= 0.85) {
          const radius = Math.min(
            10.5,
            Math.max(r.width * 0.5, s.halfWidth) + d * 0.25 + 1.2
          );
          pushMergedCap(caps, {
            x: (ex + cx) * 0.5,
            y: Math.max(ey, cy),
            z: (ez + cz) * 0.5,
            radius,
            roadIndices: [i, s.roadIdx],
          });
        }
      }
    }
  }

  return caps;
}

export function isPointInsideJointCap(
  px: number,
  py: number,
  pz: number,
  jointCaps: DeckJointCap[],
  padding = 0.4,
  verticalTol = 2.6,
  requiredRoadIdx?: number
): boolean {
  for (const c of jointCaps) {
    if (
      requiredRoadIdx !== undefined &&
      c.roadIndices &&
      !c.roadIndices.includes(requiredRoadIdx)
    ) {
      continue;
    }
    if (Math.abs(c.y - py) > verticalTol) continue;
    const lim = c.radius + padding;
    const dx = px - c.x;
    const dz = pz - c.z;
    if (dx * dx + dz * dz <= lim * lim) {
      return true;
    }
  }
  return false;
}

/**
 * Finds genuine same-level fork, merge, and crossing junctions between pairs of
 * elevated roads (|dy| <= 0.85m). Parallel side-by-side viaducts that do NOT connect
 * at an endpoint or cross at a real angle are intentionally excluded.
 */
export function collectElevatedJunctionMap(
  roads: NormalizedRoad[]
): Map<string, ElevatedJunctionPoint[]> {
  const elevIndices: number[] = [];
  for (let i = 0; i < roads.length; i++) {
    if ((roads[i].isBridge || roads[i].isRamp) && roads[i].p.length >= 2) {
      elevIndices.push(i);
    }
  }

  const VERT_TOL = 0.85;
  const pairJunctions = new Map<string, ElevatedJunctionPoint[]>();
  const addJunc = (a: number, b: number, x: number, y: number, z: number) => {
    const key = a < b ? `${a},${b}` : `${b},${a}`;
    let arr = pairJunctions.get(key);
    if (!arr) {
      arr = [];
      pairJunctions.set(key, arr);
    }
    arr.push({ x, y, z });
  };

  for (let ai = 0; ai < elevIndices.length; ai++) {
    const aIdx = elevIndices[ai];
    const ra = roads[aIdx];
    const endsA: Array<[number, number, number]> = [
      [ra.p[0][0], ra.p[0][1], ra.py ? ra.py[0] : ra.yOffset],
      [
        ra.p[ra.p.length - 1][0],
        ra.p[ra.p.length - 1][1],
        ra.py ? ra.py[ra.p.length - 1] : ra.yOffset,
      ],
    ];

    for (let bi = ai + 1; bi < elevIndices.length; bi++) {
      const bIdx = elevIndices[bi];
      const rb = roads[bIdx];
      const endsB: Array<[number, number, number]> = [
        [rb.p[0][0], rb.p[0][1], rb.py ? rb.py[0] : rb.yOffset],
        [
          rb.p[rb.p.length - 1][0],
          rb.p[rb.p.length - 1][1],
          rb.py ? rb.py[rb.p.length - 1] : rb.yOffset,
        ],
      ];

      // 1. Endpoint-to-endpoint fork/merge within 8.5m & same vertical level
      for (const ea of endsA) {
        for (const eb of endsB) {
          if (
            Math.hypot(ea[0] - eb[0], ea[1] - eb[1]) <= 8.5 &&
            Math.abs(ea[2] - eb[2]) <= VERT_TOL
          ) {
            addJunc(
              aIdx,
              bIdx,
              (ea[0] + eb[0]) * 0.5,
              Math.max(ea[2], eb[2]),
              (ea[1] + eb[1]) * 0.5
            );
          }
        }
      }

      // 2. Endpoint-to-body T-merge within other.halfWidth + 2.2m & same vertical level
      const checkEndToBody = (
        ends: Array<[number, number, number]>,
        other: NormalizedRoad
      ) => {
        const lim = other.width * 0.5 + 2.2;
        const limSq = lim * lim;
        for (const [ex, ez, ey] of ends) {
          for (let i = 0; i < other.p.length - 1; i++) {
            const [ox0, oz0] = other.p[i];
            const [ox1, oz1] = other.p[i + 1];
            if (
              ex < Math.min(ox0, ox1) - lim ||
              ex > Math.max(ox0, ox1) + lim ||
              ez < Math.min(oz0, oz1) - lim ||
              ez > Math.max(oz0, oz1) + lim
            ) {
              continue;
            }
            const cp = closestPointOnSeg2D(ex, ez, ox0, oz0, ox1, oz1);
            if (cp.distSq <= limSq) {
              const y0 = other.py ? other.py[i] : other.yOffset;
              const y1 = other.py ? other.py[i + 1] : other.yOffset;
              const by = y0 + (y1 - y0) * cp.t;
              if (Math.abs(ey - by) <= VERT_TOL) {
                addJunc(
                  aIdx,
                  bIdx,
                  (ex + cp.x) * 0.5,
                  Math.max(ey, by),
                  (ez + cp.z) * 0.5
                );
              }
            }
          }
        }
      };
      checkEndToBody(endsA, rb);
      checkEndToBody(endsB, ra);

      // 3. Genuine non-parallel crossing intersection at same vertical level
      for (let i = 0; i < ra.p.length - 1; i++) {
        const [ax, az] = ra.p[i];
        const [bx, bz] = ra.p[i + 1];
        const ux = bx - ax;
        const uz = bz - az;
        const uLen = Math.hypot(ux, uz);
        if (uLen < 0.25) continue;
        const minX1 = Math.min(ax, bx) - 1;
        const maxX1 = Math.max(ax, bx) + 1;
        const minZ1 = Math.min(az, bz) - 1;
        const maxZ1 = Math.max(az, bz) + 1;

        for (let j = 0; j < rb.p.length - 1; j++) {
          const [cx, cz] = rb.p[j];
          const [dx, dz] = rb.p[j + 1];
          if (
            maxX1 < Math.min(cx, dx) - 1 ||
            minX1 > Math.max(cx, dx) + 1 ||
            maxZ1 < Math.min(cz, dz) - 1 ||
            minZ1 > Math.max(cz, dz) + 1
          ) {
            continue;
          }
          const vx = dx - cx;
          const vz = dz - cz;
          const vLen = Math.hypot(vx, vz);
          if (vLen < 0.25) continue;
          const denom = ux * vz - uz * vx;
          if (Math.abs(denom) / (uLen * vLen) < 0.24) continue;
          const t = ((cx - ax) * vz - (cz - az) * vx) / denom;
          const u = ((cx - ax) * uz - (cz - az) * ux) / denom;
          if (t >= 0 && t <= 1 && u >= 0 && u <= 1) {
            const ya0 = ra.py ? ra.py[i] : ra.yOffset;
            const ya1 = ra.py ? ra.py[i + 1] : ra.yOffset;
            const yb0 = rb.py ? rb.py[j] : rb.yOffset;
            const yb1 = rb.py ? rb.py[j + 1] : rb.yOffset;
            const y1 = ya0 + (ya1 - ya0) * t;
            const y2 = yb0 + (yb1 - yb0) * u;
            if (Math.abs(y1 - y2) <= VERT_TOL) {
              addJunc(aIdx, bIdx, ax + ux * t, Math.max(y1, y2), az + uz * t);
            }
          }
        }
      }
    }
  }

  return pairJunctions;
}

function isPointInPlazaOrWalkwayHelper(
  px: number,
  pz: number,
  plazas: ZonePolygon[],
  walkways: WalkwayItem[]
): boolean {
  for (const z of plazas) {
    if (px < z.minX - 1 || px > z.maxX + 1 || pz < z.minZ - 1 || pz > z.maxZ + 1) continue;
    if (pointInRing2D(px, pz, z.p)) return true;
  }
  for (const wk of walkways) {
    for (let i = 0; i < wk.p.length - 1; i++) {
      const [ax, az] = wk.p[i];
      const [bx, bz] = wk.p[i + 1];
      if (
        px < Math.min(ax, bx) - 4.5 ||
        px > Math.max(ax, bx) + 4.5 ||
        pz < Math.min(az, bz) - 4.5 ||
        pz > Math.max(az, bz) + 4.5
      ) {
        continue;
      }
      if (closestPointOnSeg2D(px, pz, ax, az, bx, bz).distSq <= 4.0 * 4.0) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Single Source of Truth for elevated bridge & ramp guardrails.
 * Both 3D visual guardrail Mesh construction (`worldBuilder.ts`) and per-frame physical
 * guardrail circle-vs-segment collision (`carPhysics.ts`) MUST consume this exact array.
 *
 * Guardrails are skipped ONLY at genuine same-level fork/merge/crossing junctions
 * (never along parallel side-by-side elevated viaducts like Xinyi St R220 vs Chaoqian Rd R206/R261).
 */
export function collectVisualGuardrailSegments(
  map: Pick<CityMapData, 'roads' | 'zones' | 'walkways'>,
  elevatedSegs?: ElevatedSegmentInfo[],
  jointCaps?: DeckJointCap[]
): VisualGuardrailSegment[] {
  const roads = map.roads;
  const segs = elevatedSegs ?? collectElevatedSegments(roads);
  const caps = jointCaps ?? collectElevatedJointCaps(roads, segs);
  const junctionMap = collectElevatedJunctionMap(roads);
  const plazas = (map.zones ?? []).filter((z) => z.k === 'p');
  const walkways = map.walkways ?? [];

  // Index elevated segments by roadIdx for fast connected-road overlap checks
  const segsByRoad = new Map<number, ElevatedSegmentInfo[]>();
  for (const s of segs) {
    let arr = segsByRoad.get(s.roadIdx);
    if (!arr) {
      arr = [];
      segsByRoad.set(s.roadIdx, arr);
    }
    arr.push(s);
  }

  // Build adjacency list: roadIdx -> list of { otherIdx, points }
  const adj = new Map<
    number,
    Array<{ otherIdx: number; points: ElevatedJunctionPoint[] }>
  >();
  for (const [key, points] of junctionMap) {
    const [aStr, bStr] = key.split(',');
    const a = Number(aStr);
    const b = Number(bStr);
    let listA = adj.get(a);
    if (!listA) {
      listA = [];
      adj.set(a, listA);
    }
    listA.push({ otherIdx: b, points });

    let listB = adj.get(b);
    if (!listB) {
      listB = [];
      adj.set(b, listB);
    }
    listB.push({ otherIdx: a, points });
  }

  const FORK_CLEAR_DIST_SQ = 65 * 65;

  // Prevents an unnamed / lower-priority overlapping link (e.g. R261 y=3.22) from slicing
  // a guardrail straight through the interior driving lanes of a higher/named bridge deck
  // (e.g. Xinyi St R220 y=3.26), while NEVER removing guardrails between parallel side-by-side viaducts.
  const cutsThroughHigherDeckLane = (
    px: number,
    py: number,
    pz: number,
    selfRoadIdx: number
  ): boolean => {
    const selfRoad = roads[selfRoadIdx];
    for (const s of segs) {
      if (s.roadIdx === selfRoadIdx) continue;
      const interiorLim = s.halfWidth + 0.12;
      if (
        px < Math.min(s.ax, s.bx) - interiorLim ||
        px > Math.max(s.ax, s.bx) + interiorLim ||
        pz < Math.min(s.az, s.bz) - interiorLim ||
        pz > Math.max(s.az, s.bz) + interiorLim
      ) {
        continue;
      }
      const cp = closestPointOnSeg2D(px, pz, s.ax, s.az, s.bx, s.bz);
      if (cp.distSq > interiorLim * interiorLim) continue;
      const otherY = s.ya + (s.yb - s.ya) * cp.t;
      if (Math.abs(otherY - py) > 0.55) continue;

      const otherRoad = roads[s.roadIdx];
      const otherHigher =
        otherY > py + 0.01 ||
        (Math.abs(otherY - py) <= 0.01 &&
          ((Boolean(otherRoad.n) && !selfRoad.n) ||
            otherRoad.priority > selfRoad.priority));
      if (otherHigher) {
        return true;
      }
    }
    return false;
  };

  const isInsideConnectedForkOrMerge = (
    px: number,
    py: number,
    pz: number,
    selfRoadIdx: number
  ): boolean => {
    const neighbors = adj.get(selfRoadIdx);
    if (!neighbors) return false;
    for (const nb of neighbors) {
      let nearJunction = false;
      for (const jp of nb.points) {
        const dx = px - jp.x;
        const dz = pz - jp.z;
        if (dx * dx + dz * dz <= FORK_CLEAR_DIST_SQ) {
          nearJunction = true;
          break;
        }
      }
      if (!nearJunction) continue;
      const otherSegs = segsByRoad.get(nb.otherIdx);
      if (!otherSegs) continue;
      for (const s of otherSegs) {
        const lim = s.halfWidth + 0.35;
        if (
          px < Math.min(s.ax, s.bx) - lim ||
          px > Math.max(s.ax, s.bx) + lim ||
          pz < Math.min(s.az, s.bz) - lim ||
          pz > Math.max(s.az, s.bz) + lim
        ) {
          continue;
        }
        const cp = closestPointOnSeg2D(px, pz, s.ax, s.az, s.bx, s.bz);
        if (cp.distSq <= lim * lim) {
          const segY = s.ya + (s.yb - s.ya) * cp.t;
          if (Math.abs(segY - py) <= 0.85) {
            return true;
          }
        }
      }
    }
    return false;
  };

  const result: VisualGuardrailSegment[] = [];

  for (let roadIdx = 0; roadIdx < roads.length; roadIdx++) {
    const road = roads[roadIdx];
    if (!road.isBridge && !road.isRamp) continue;
    const hw = road.width * 0.5;
    const railH = road.isRamp ? 0.78 : 1.08;
    // Inner face at (hw - 0.15m), centerline at (hw + 0.04m), outer face at (hw + 0.23m)
    const rOff = hw + GUARDRAIL_CENTER_OFFSET_DELTA;

    // Precompute mitered guardrail offset vectors at each polyline vertex so curved
    // ramps have zero outer-corner notch gaps in both visual mesh and physical collision
    const vCount = road.p.length;
    const segDirs: Array<[number, number]> = [];
    for (let i = 0; i < vCount - 1; i++) {
      const dx = road.p[i + 1][0] - road.p[i][0];
      const dz = road.p[i + 1][1] - road.p[i][1];
      const len = Math.hypot(dx, dz);
      segDirs.push(len >= 0.25 ? [dx / len, dz / len] : [0, 0]);
    }

    const vertexPerpX = new Float64Array(vCount);
    const vertexPerpZ = new Float64Array(vCount);
    for (let v = 0; v < vCount; v++) {
      const prevDir = v > 0 ? segDirs[v - 1] : null;
      const nextDir = v < vCount - 1 ? segDirs[v] : null;
      const hasPrev = prevDir !== null && (prevDir[0] !== 0 || prevDir[1] !== 0);
      const hasNext = nextDir !== null && (nextDir[0] !== 0 || nextDir[1] !== 0);
      if (hasPrev && hasNext) {
        const p0x = -prevDir![1];
        const p0z = prevDir![0];
        const p1x = -nextDir![1];
        const p1z = nextDir![0];
        const mx = p0x + p1x;
        const mz = p0z + p1z;
        const mLen = Math.hypot(mx, mz);
        if (mLen > 1e-4) {
          const uxM = mx / mLen;
          const uzM = mz / mLen;
          const cosHalf = Math.max(0.76, uxM * p1x + uzM * p1z);
          const scale = Math.min(1.25, 1 / cosHalf);
          vertexPerpX[v] = uxM * rOff * scale;
          vertexPerpZ[v] = uzM * rOff * scale;
        } else {
          vertexPerpX[v] = p1x * rOff;
          vertexPerpZ[v] = p1z * rOff;
        }
      } else if (hasNext) {
        vertexPerpX[v] = -nextDir![1] * rOff;
        vertexPerpZ[v] = nextDir![0] * rOff;
      } else if (hasPrev) {
        vertexPerpX[v] = -prevDir![1] * rOff;
        vertexPerpZ[v] = prevDir![0] * rOff;
      }
    }

    for (let i = 0; i < vCount - 1; i++) {
      const [ax, az] = road.p[i];
      const [bx, bz] = road.p[i + 1];
      const yA = road.py ? road.py[i] : road.yOffset;
      const yB = road.py ? road.py[i + 1] : road.yOffset;
      const baseLen = Math.hypot(bx - ax, bz - az);
      if (baseLen < 0.25) continue;

      const railSteps = Math.max(1, Math.ceil(baseLen / 4.5));

      for (const side of [-1, 1] as const) {
        const rax = ax + vertexPerpX[i] * side;
        const raz = az + vertexPerpZ[i] * side;
        const rbx = bx + vertexPerpX[i + 1] * side;
        const rbz = bz + vertexPerpZ[i + 1] * side;
        const rdx = rbx - rax;
        const rdz = rbz - raz;
        const rLen = Math.hypot(rdx, rdz);
        if (rLen < 0.15) continue;

        const ux = rdx / rLen;
        const uz = rdz / rLen;
        // Unit normal pointing INWARD from this guardrail back toward road centerline
        const inNx = uz * side;
        const inNz = -ux * side;

        for (let rs = 0; rs < railSteps; rs++) {
          const t0 = rs / railSteps;
          const t1 = (rs + 1) / railSteps;
          const tm = (t0 + t1) * 0.5;

          const sx = rax + rdx * t0;
          const sz = raz + rdz * t0;
          const sy = yA + (yB - yA) * t0;

          const mx = rax + rdx * tm;
          const mz = raz + rdz * tm;
          const my = yA + (yB - yA) * tm;

          const ex = rax + rdx * t1;
          const ez = raz + rdz * t1;
          const ey = yA + (yB - yA) * t1;

          // Keep grounded ramp tips (< 0.55m) free so ground-level intersections stay open
          if (my < 0.55 && Math.max(sy, ey) < 0.65) {
            continue;
          }

          const groundedGuard = my < 1.3;
          if (
            groundedGuard &&
            isPointInPlazaOrWalkwayHelper(mx, mz, plazas, walkways)
          ) {
            continue;
          }

          // Skip ONLY at genuine connected same-level fork / merge / crossing junctions,
          // or when a lower/unnamed link's guardrail would slice inside a higher bridge's interior lanes
          if (
            isInsideConnectedForkOrMerge(mx, my, mz, roadIdx) ||
            isInsideConnectedForkOrMerge(sx, sy, sz, roadIdx) ||
            isInsideConnectedForkOrMerge(ex, ey, ez, roadIdx) ||
            cutsThroughHigherDeckLane(mx, my, mz, roadIdx) ||
            cutsThroughHigherDeckLane(sx, sy, sz, roadIdx) ||
            cutsThroughHigherDeckLane(ex, ey, ez, roadIdx) ||
            isPointInsideJointCap(mx, my, mz, caps, 0.35, 0.85, roadIdx) ||
            isPointInsideJointCap(sx, sy, sz, caps, 0.35, 0.85, roadIdx) ||
            isPointInsideJointCap(ex, ey, ez, caps, 0.35, 0.85, roadIdx)
          ) {
            continue;
          }

          result.push({
            roadIdx,
            side,
            ax: sx,
            az: sz,
            bx: ex,
            bz: ez,
            ya: sy,
            yb: ey,
            railH,
            halfThick: GUARDRAIL_HALF_THICK,
            ux,
            uz,
            inNx,
            inNz,
            minX: Math.min(sx, ex),
            maxX: Math.max(sx, ex),
            minZ: Math.min(sz, ez),
            maxZ: Math.max(sz, ez),
            minY: Math.min(sy, ey),
            maxY: Math.max(sy, ey),
          });
        }
      }
    }
  }

  return result;
}

const visualGuardrailsCache = new WeakMap<
  Pick<CityMapData, 'roads' | 'zones' | 'walkways'>,
  VisualGuardrailSegment[]
>();

export function getMapVisualGuardrailSegments(
  map: Pick<CityMapData, 'roads' | 'zones' | 'walkways'>
): VisualGuardrailSegment[] {
  let cached = visualGuardrailsCache.get(map);
  if (!cached) {
    cached = collectVisualGuardrailSegments(map);
    visualGuardrailsCache.set(map, cached);
  }
  return cached;
}

/**
 * Generates deterministic bridge pier specifications spaced every ~36m along every
 * `b:1` bridge polyline (including Qiansimen, Huanghuayuan, and all >30m spans).
 * Every pier runs vertically from `topY = deckY - 1.4m` down to `bottomY = -8.5m`
 * so both land (y=0) and river (y=-4.2m) spans are deeply embedded with zero air gaps.
 */
export function collectBridgePierSpecs(
  roads: NormalizedRoad[],
  waterPolys: WaterPolygon[] = [],
  spacing = BRIDGE_PIER_SPACING
): BridgePierSpec[] {
  const piers: BridgePierSpec[] = [];
  const groundRoads = roads.filter((r) => !r.isBridge && !r.isRamp && r.p.length >= 2);
  const iconicTowerAnchors = ['千厮门', '东水门']
    .map((kw) => findIconicBridgeTowerAnchor(roads, waterPolys, kw))
    .filter((a): a is BridgeTowerAnchor => a !== null);

  const isInsideGroundRoad = (px: number, pz: number): boolean => {
    for (const gr of groundRoads) {
      const lim = gr.width * 0.42;
      const limSq = lim * lim;
      for (let i = 0; i < gr.p.length - 1; i++) {
        const [ax, az] = gr.p[i];
        const [bx, bz] = gr.p[i + 1];
        if (
          px < Math.min(ax, bx) - lim ||
          px > Math.max(ax, bx) + lim ||
          pz < Math.min(az, bz) - lim ||
          pz > Math.max(az, bz) + lim
        ) {
          continue;
        }
        if (closestPointOnSeg2D(px, pz, ax, az, bx, bz).distSq <= limSq) {
          return true;
        }
      }
    }
    return false;
  };

  for (let roadIdx = 0; roadIdx < roads.length; roadIdx++) {
    const road = roads[roadIdx];
    if (!road.isBridge || road.p.length < 2) continue;

    // Precompute polyline segment lengths
    const segLens: number[] = [];
    let totalLen = 0;
    for (let i = 0; i < road.p.length - 1; i++) {
      const len = Math.hypot(
        road.p[i + 1][0] - road.p[i][0],
        road.p[i + 1][1] - road.p[i][1]
      );
      segLens.push(len);
      totalLen += len;
    }
    if (totalLen < 8) continue;

    const firstOffset = Math.min(spacing * 0.5, totalLen * 0.5);
    const sampleDists: number[] = [];
    for (let d = firstOffset; d <= totalLen - 4; d += spacing) {
      sampleDists.push(d);
    }
    if (sampleDists.length === 0) {
      sampleDists.push(totalLen * 0.5);
    }

    for (const targetD of sampleDists) {
      let accum = 0;
      for (let i = 0; i < segLens.length; i++) {
        const segLen = segLens[i];
        if (segLen < 0.1) continue;
        if (targetD <= accum + segLen + 1e-4 || i === segLens.length - 1) {
          const t = Math.max(0, Math.min(1, (targetD - accum) / segLen));
          const [ax, az] = road.p[i];
          const [bx, bz] = road.p[i + 1];
          const yA = road.py ? road.py[i] : road.yOffset;
          const yB = road.py ? road.py[i + 1] : road.yOffset;
          const deckY = yA + (yB - yA) * t;
          if (deckY < 1.85) break;

          const ppx = ax + (bx - ax) * t;
          const ppz = az + (bz - az) * t;
          const ux = (bx - ax) / segLen;
          const uz = (bz - az) / segLen;
          const hw = road.width * 0.5;
          const colOff = Math.max(1.85, hw * 0.56);
          const lx = -uz * colOff;
          const lz = ux * colOff;

          // Treat a pier as overWater if its center OR either side shaft enters the river polygon
          const overWater =
            waterPolys.length > 0 &&
            (pointInWater(ppx, ppz, waterPolys) ||
              pointInWater(ppx + lx, ppz + lz, waterPolys) ||
              pointInWater(ppx - lx, ppz - lz, waterPolys));

          // Skip redundant side piers that fall directly inside an iconic main tower's monolithic pile cap
          if (
            iconicTowerAnchors.some((ta) => {
              const dx = ppx - ta.centerX;
              const dz = ppz - ta.centerZ;
              return dx * dx + dz * dz < 11.5 * 11.5;
            })
          ) {
            break;
          }

          // Avoid planting a land pier shaft dead-center in a ground street lane
          if (!overWater && isInsideGroundRoad(ppx, ppz)) {
            break;
          }

          // Deduplicate stacked piers at exact intersection crossings (< 4.5m)
          let tooClose = false;
          for (const existing of piers) {
            const dx = existing.x - ppx;
            const dz = existing.z - ppz;
            if (dx * dx + dz * dz < 4.5 * 4.5) {
              tooClose = true;
              break;
            }
          }
          if (tooClose) break;

          const yaw = Math.atan2(ux, uz);

          const pierVert = placeVertical(
            deckY - BRIDGE_PIER_TOP_OFFSET,
            BRIDGE_PIER_BOTTOM_Y
          );

          piers.push({
            roadIdx,
            roadName: road.n,
            x: ppx,
            z: ppz,
            deckY,
            topY: pierVert.topY,
            bottomY: pierVert.bottomY,
            width: road.width,
            yaw,
            ux,
            uz,
            overWater,
          });
          break;
        }
        accum += segLen;
      }
    }
  }

  return piers;
}
