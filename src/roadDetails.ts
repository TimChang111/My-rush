import {
  closestPointOnSeg2D,
  isPointInsideTunnel,
  pointInRing2D,
  pointInWater,
} from './geoHelpers';
import { sampleRoadSegmentY } from './surfaceHeight';
import { getMapTunnelNetwork, getTunnelInnerHalfWidth } from './tunnelChains';
import {
  CityMapData,
  NormalizedBuilding,
  NormalizedRoad,
  Vec2Tuple,
} from './types';

// ---------------------------------------------------------------------------
// Traditional Chinese normalization for Chongqing road & landmark names
// ---------------------------------------------------------------------------
const S2T_CHAR_MAP: Record<string, string> = {
  门: '門',
  桥: '橋',
  滨: '濱',
  东: '東',
  临: '臨',
  环: '環',
  场: '場',
  纵: '縱',
  线: '線',
  华: '華',
  峡: '峽',
  庆: '慶',
  长: '長',
  广: '廣',
  园: '園',
  邹: '鄒',
  号: '號',
  万: '萬',
  凤: '鳳',
  龙: '龍',
  滩: '灘',
  坝: '壩',
  观: '觀',
  阁: '閣',
  义: '義',
  储: '儲',
  较: '較',
  统: '統',
  兴: '興',
  国: '國',
  际: '際',
  会: '會',
  剧: '劇',
  区: '區',
  权: '權',
  陕: '陝',
  顺: '順',
  烟: '煙',
  来: '來',
  连: '連',
  厮: '廝',
  头: '頭',
  湾: '灣',
  两: '兩',
  开: '開',
  关: '關',
  电: '電',
  车: '車',
  阳: '陽',
  阴: '陰',
  云: '雲',
  风: '風',
  飞: '飛',
  马: '馬',
  鱼: '魚',
  鸟: '鳥',
  鸣: '鳴',
  丽: '麗',
  丰: '豐',
  宝: '寶',
  乐: '樂',
  进: '進',
  达: '達',
  运: '運',
  过: '過',
  双: '雙',
  单: '單',
  层: '層',
  楼: '樓',
  馆: '館',
  铁: '鐵',
  轨: '軌',
  轻: '輕',
  沧: '滄',
};

export function toTraditionalName(input: string): string {
  if (!input) return '';
  let out = '';
  for (const ch of input) {
    out += S2T_CHAR_MAP[ch] ?? ch;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Core Data Structures
// ---------------------------------------------------------------------------
export interface RoadIntersection {
  id: number;
  x: number;
  y: number;
  z: number;
  /** Approximate carriageway overlap half-size (m) */
  radius: number;
  /** Distance from center (7m..10m) where all road lane markings automatically truncate */
  stopRadius: number;
  roadIndices: number[];
  armCount: number;
  maxPriority: number;
  isElevated: boolean;
  isTunnel: boolean;
}

export interface RoadMarkingStrip {
  kind: 'yellow_solid' | 'white_solid' | 'white_dash';
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  halfWidth: number;
  ux: number;
  uz: number;
  fromTunnelRoad?: boolean;
}

export interface CrosswalkStripeSpec {
  x: number;
  y: number;
  z: number;
  yaw: number;
  length: number;
  width: number;
}

export interface StopLineSpec {
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** Span across the carriageway (m) */
  width: number;
  /** Thickness along the driving direction (m) */
  depth: number;
}

export interface CrosswalkGroupSpec {
  roadIdx: number;
  x: number;
  y: number;
  z: number;
  /** Unit tangent along road */
  ux: number;
  uz: number;
  /** Driving-direction yaw = atan2(ux, uz) */
  yaw: number;
  roadWidth: number;
  source: 'osm_crossing' | 'signal' | 'intersection';
  intersectionId: number | null;
  stripes: CrosswalkStripeSpec[];
  stopLines: StopLineSpec[];
  /** Approach direction(s) for downstream lane arrow placement */
  approaches: Array<{
    dirX: number;
    dirZ: number;
    stopDistFromCross: number;
    /** Lateral center offset(s) for approaching lanes (+right of dir) */
    laneOffsets: number[];
    intersectionId: number | null;
  }>;
}

export type LaneArrowKind =
  | 'straight'
  | 'left'
  | 'right'
  | 'straight_left'
  | 'straight_right';

export interface LaneArrowSpec {
  roadIdx: number;
  x: number;
  y: number;
  z: number;
  /** Heading direction unit vector (direction the arrow points) */
  dirX: number;
  dirZ: number;
  /** Three.js Y rotation aligning local -Z (arrow tip) toward (dirX, dirZ) */
  yaw: number;
  kind: LaneArrowKind;
}

export interface CurbSidewalkSegment {
  roadIdx: number;
  side: -1 | 1;
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  ux: number;
  uz: number;
  /** Outward unit normal away from road center */
  outNx: number;
  outNz: number;
  includeSidewalk: boolean;
}

export interface DestinationSignLine {
  arrow: '↑' | '↗' | '↖' | '←' | '→';
  label: string;
}

export interface DestinationGantrySpec {
  id: string;
  roadIdx: number;
  /** Road centerline anchor point */
  x: number;
  y: number;
  z: number;
  /** Forward driving unit vector (sign faces -fwd toward oncoming drivers) */
  fwdX: number;
  fwdZ: number;
  /** Three.js Y rotation where local +Z points back toward oncoming drivers (-fwd) */
  yaw: number;
  roadWidth: number;
  /** 'gantry' = twin-pillar overhead bridge; 'cantilever' = single-pillar L-arm */
  structure: 'gantry' | 'cantilever';
  /** Which side the cantilever pillar stands on (-1 = left of fwd, +1 = right of fwd) */
  cantileverSide: -1 | 1;
  /** World-space pillar positions (strictly >= 1.25m outside ALL road edges, grounded at baseY=0) */
  pillars: Array<{ x: number; z: number; baseY: number }>;
  /** Clear height (m) from road deck to lowest part of sign/crossbeam (>= 6.5m) */
  clearHeight: number;
  /** Green for expressway / cross-river bridge; Blue for urban arterial */
  theme: 'blue' | 'green';
  lines: DestinationSignLine[];
  subtitle?: string;
  /** Optional opposite-direction blue/green Chinese destination sign on the rear (-Z) face of the 0.14m solid box */
  rearSign?: {
    theme: 'blue' | 'green';
    lines: DestinationSignLine[];
    subtitle?: string;
  };
}

export interface SpeedLimitSignSpec {
  roadIdx: number;
  x: number;
  y: number;
  z: number;
  /** Optional world-Y center of the circular sign face (defaults to y + 3.05m; elevated on bridgeheads) */
  signY?: number;
  /** Facing back toward approaching drivers */
  yaw: number;
  limit: 60 | 50 | 40;
}

export interface StreetNameSignSpec {
  roadIdx: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  streetName: string;
  arrow: '←' | '→' | '↔';
  district: '渝中區' | '江北區' | '南岸區';
}

export interface TrafficSignalPoleSpec {
  signalIdx: number;
  x: number;
  y: number;
  z: number;
  /** Three.js Y rotation aligning local -X cantilever arm INWARD over the road carriageway */
  yaw: number;
}

export interface RiverbankSegmentSpec {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  ux: number;
  uz: number;
  /** Unit normal pointing OUTWARD into the river water (verified via pointInWater(mid + n * 2.5m)) */
  waterNx: number;
  waterNz: number;
  /** Unit normal pointing INLAND toward dry ground (-waterNx, -waterNz) */
  inNx: number;
  inNz: number;
  length: number;
  /** True when the raised riverside guardrail/parapet near the floodwall rim is clear of roads/buildings */
  hasGuardrail: boolean;
  /** Source water polygon index (0..N-1) and whether this edge came from an island hole */
  waterPolyIdx?: number;
  isHole?: boolean;
}

export interface RoadDetailsPlan {
  intersections: RoadIntersection[];
  markings: RoadMarkingStrip[];
  crosswalkGroups: CrosswalkGroupSpec[];
  laneArrows: LaneArrowSpec[];
  curbSegments: CurbSidewalkSegment[];
  gantries: DestinationGantrySpec[];
  speedSigns: SpeedLimitSignSpec[];
  streetNameSigns: StreetNameSignSpec[];
  trafficSignalPoles: TrafficSignalPoleSpec[];
  riverbankSegments: RiverbankSegmentSpec[];
  stats: {
    intersectionCount: number;
    gantryCount: number;
    crosswalkGroupCount: number;
    stopLineCount: number;
    laneArrowCount: number;
    speedSignCount: number;
    streetNameSignCount: number;
    curbSegmentCount: number;
    rawSignalCount: number;
    trafficSignalPoleCount: number;
    skippedSignalCount: number;
    tunnelFilteredCrosswalkCount: number;
    bridgeFilteredCrosswalkCount: number;
    tunnelFilteredMarkingCount: number;
    tunnelFilteredCurbCount: number;
    doubleYellowRoadCount: number;
    doubleYellowStripCount: number;
    bridgeheadGantryCount: number;
    bridgeheadSpeedSignCount: number;
  };
}

// ---------------------------------------------------------------------------
// Fast Spatial Indexes
// ---------------------------------------------------------------------------
interface RoadSegEntry {
  id: number;
  roadIdx: number;
  segIdx: number;
  ax: number;
  az: number;
  bx: number;
  bz: number;
  ya: number;
  yb: number;
  ux: number;
  uz: number;
  len: number;
  halfWidth: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

const CELL_SIZE = 32;

function cellKey(cx: number, cz: number): number {
  return (cx + 1024) * 2048 + (cz + 1024);
}

class RoadSpatialIndex {
  readonly segs: RoadSegEntry[] = [];
  private readonly cells = new Map<number, RoadSegEntry[]>();
  private stamp = 0;
  private stamps: Int32Array;

  constructor(roads: NormalizedRoad[]) {
    let nextId = 0;
    for (let rIdx = 0; rIdx < roads.length; rIdx++) {
      const road = roads[rIdx];
      const hw = road.width * 0.5;
      for (let i = 0; i < road.p.length - 1; i++) {
        const [ax, az] = road.p[i];
        const [bx, bz] = road.p[i + 1];
        const dx = bx - ax;
        const dz = bz - az;
        const len = Math.hypot(dx, dz);
        if (len < 0.25) continue;
        const ya = sampleRoadSegmentY(road, i, 0);
        const yb = sampleRoadSegmentY(road, i, 1);
        const entry: RoadSegEntry = {
          id: nextId++,
          roadIdx: rIdx,
          segIdx: i,
          ax,
          az,
          bx,
          bz,
          ya,
          yb,
          ux: dx / len,
          uz: dz / len,
          len,
          halfWidth: hw,
          minX: Math.min(ax, bx) - hw,
          maxX: Math.max(ax, bx) + hw,
          minZ: Math.min(az, bz) - hw,
          maxZ: Math.max(az, bz) + hw,
        };
        this.segs.push(entry);
        const cMinX = Math.floor(entry.minX / CELL_SIZE);
        const cMaxX = Math.floor(entry.maxX / CELL_SIZE);
        const cMinZ = Math.floor(entry.minZ / CELL_SIZE);
        const cMaxZ = Math.floor(entry.maxZ / CELL_SIZE);
        for (let cx = cMinX; cx <= cMaxX; cx++) {
          for (let cz = cMinZ; cz <= cMaxZ; cz++) {
            const k = cellKey(cx, cz);
            let arr = this.cells.get(k);
            if (!arr) {
              arr = [];
              this.cells.set(k, arr);
            }
            arr.push(entry);
          }
        }
      }
    }
    this.stamps = new Int32Array(this.segs.length);
  }

  queryBox(minX: number, maxX: number, minZ: number, maxZ: number): RoadSegEntry[] {
    const st = ++this.stamp;
    const cMinX = Math.floor(minX / CELL_SIZE);
    const cMaxX = Math.floor(maxX / CELL_SIZE);
    const cMinZ = Math.floor(minZ / CELL_SIZE);
    const cMaxZ = Math.floor(maxZ / CELL_SIZE);
    const out: RoadSegEntry[] = [];
    for (let cx = cMinX; cx <= cMaxX; cx++) {
      for (let cz = cMinZ; cz <= cMaxZ; cz++) {
        const bucket = this.cells.get(cellKey(cx, cz));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const e = bucket[i];
          if (this.stamps[e.id] === st) continue;
          this.stamps[e.id] = st;
          if (maxX < e.minX || minX > e.maxX || maxZ < e.minZ || minZ > e.maxZ) {
            continue;
          }
          out.push(e);
        }
      }
    }
    return out;
  }

  query(x: number, z: number, pad: number): RoadSegEntry[] {
    return this.queryBox(x - pad, x + pad, z - pad, z + pad);
  }
}

class BuildingSpatialIndex {
  private readonly cells = new Map<number, NormalizedBuilding[]>();

  constructor(buildings: NormalizedBuilding[]) {
    for (const b of buildings) {
      if (b.isFloatingSkybridge || b.tunnelClearance === 'portal_removed') continue;
      const cMinX = Math.floor((b.minX - 2) / CELL_SIZE);
      const cMaxX = Math.floor((b.maxX + 2) / CELL_SIZE);
      const cMinZ = Math.floor((b.minZ - 2) / CELL_SIZE);
      const cMaxZ = Math.floor((b.maxZ + 2) / CELL_SIZE);
      for (let cx = cMinX; cx <= cMaxX; cx++) {
        for (let cz = cMinZ; cz <= cMaxZ; cz++) {
          const k = cellKey(cx, cz);
          let arr = this.cells.get(k);
          if (!arr) {
            arr = [];
            this.cells.set(k, arr);
          }
          arr.push(b);
        }
      }
    }
  }

  queryBox(minX: number, maxX: number, minZ: number, maxZ: number): NormalizedBuilding[] {
    const cMinX = Math.floor(minX / CELL_SIZE);
    const cMaxX = Math.floor(maxX / CELL_SIZE);
    const cMinZ = Math.floor(minZ / CELL_SIZE);
    const cMaxZ = Math.floor(maxZ / CELL_SIZE);
    const seen = new Set<NormalizedBuilding>();
    const out: NormalizedBuilding[] = [];
    for (let cx = cMinX; cx <= cMaxX; cx++) {
      for (let cz = cMinZ; cz <= cMaxZ; cz++) {
        const bucket = this.cells.get(cellKey(cx, cz));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const b = bucket[i];
          if (seen.has(b)) continue;
          seen.add(b);
          if (maxX < b.minX || minX > b.maxX || maxZ < b.minZ || minZ > b.maxZ) {
            continue;
          }
          out.push(b);
        }
      }
    }
    return out;
  }

  isInsideOrNear(x: number, z: number, pad = 0.6, subset?: NormalizedBuilding[]): boolean {
    if (subset) {
      return isPointNearBuildings(x, z, pad, subset);
    }
    const cMinX = Math.floor((x - pad) / CELL_SIZE);
    const cMaxX = Math.floor((x + pad) / CELL_SIZE);
    const cMinZ = Math.floor((z - pad) / CELL_SIZE);
    const cMaxZ = Math.floor((z + pad) / CELL_SIZE);
    for (let cx = cMinX; cx <= cMaxX; cx++) {
      for (let cz = cMinZ; cz <= cMaxZ; cz++) {
        const bucket = this.cells.get(cellKey(cx, cz));
        if (bucket && isPointNearBuildings(x, z, pad, bucket)) return true;
      }
    }
    return false;
  }
}

function isPointNearBuildings(
  x: number,
  z: number,
  pad: number,
  list: NormalizedBuilding[]
): boolean {
  const padSq = pad * pad;
  for (let bi = 0; bi < list.length; bi++) {
    const b = list[bi];
    if (
      x < b.minX - pad ||
      x > b.maxX + pad ||
      z < b.minZ - pad ||
      z > b.maxZ + pad
    ) {
      continue;
    }
    if (pointInRing2D(x, z, b.p)) return true;
    if (pad > 0.05) {
      for (let i = 0; i < b.p.length; i++) {
        const [ax, az] = b.p[i];
        const [bx, bz] = b.p[(i + 1) % b.p.length];
        if (closestPointOnSeg2D(x, z, ax, az, bx, bz).distSq <= padSq) {
          return true;
        }
      }
    }
  }
  return false;
}

interface ExclusionSeg2D {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  radius: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/**
 * Fast spatial index covering EVERY `tu === 1` tunnel bore (`radius >= roadHalfWidth + 2.0m`)
 * plus connected <=16m tunnel chain connectors so ZERO surface signals, curbs, sidewalks,
 * crosswalks, lane arrows, streetlamps, walkways, or floating road markings ever intrude
 * inside any underground tunnel.
 */
class TunnelExclusionIndex {
  private readonly cells = new Map<number, ExclusionSeg2D[]>();

  constructor(map: Pick<CityMapData, 'roads'>) {
    const tunnelNet = getMapTunnelNetwork(map);
    const addSeg = (ax: number, az: number, bx: number, bz: number, radius: number) => {
      const seg: ExclusionSeg2D = {
        ax,
        az,
        bx,
        bz,
        radius,
        minX: Math.min(ax, bx) - radius,
        maxX: Math.max(ax, bx) + radius,
        minZ: Math.min(az, bz) - radius,
        maxZ: Math.max(az, bz) + radius,
      };
      const cMinX = Math.floor(seg.minX / CELL_SIZE);
      const cMaxX = Math.floor(seg.maxX / CELL_SIZE);
      const cMinZ = Math.floor(seg.minZ / CELL_SIZE);
      const cMaxZ = Math.floor(seg.maxZ / CELL_SIZE);
      for (let cx = cMinX; cx <= cMaxX; cx++) {
        for (let cz = cMinZ; cz <= cMaxZ; cz++) {
          const k = cellKey(cx, cz);
          let arr = this.cells.get(k);
          if (!arr) {
            arr = [];
            this.cells.set(k, arr);
          }
          arr.push(seg);
        }
      }
    };

    for (let rIdx = 0; rIdx < map.roads.length; rIdx++) {
      const road = map.roads[rIdx];
      if (!road.isTunnel || road.isBridge || road.p.length < 2) continue;
      const vhw = tunnelNet.roadVertexHalfWidths.get(rIdx);
      const baseExcl = Math.max(road.width * 0.5 + 2.5, getTunnelInnerHalfWidth(road) + 1.5);
      for (let i = 0; i < road.p.length - 1; i++) {
        const [ax, az] = road.p[i];
        const [bx, bz] = road.p[i + 1];
        if (Math.hypot(bx - ax, bz - az) < 0.2) continue;
        const localHw = vhw ? Math.max(vhw[i], vhw[i + 1]) : getTunnelInnerHalfWidth(road);
        const radius = Math.max(baseExcl, localHw + 1.5);
        addSeg(ax, az, bx, bz, radius);
      }
    }

    for (const conn of tunnelNet.connectors) {
      const radius = Math.max(conn.hwA, conn.hwB) + 2.5;
      addSeg(conn.ax, conn.az, conn.bx, conn.bz, radius);
    }

    for (const chain of tunnelNet.chains) {
      for (const cap of chain.junctionCaps) {
        addSeg(cap.x, cap.z, cap.x + 0.01, cap.z + 0.01, cap.radius + 1.5);
      }
    }
  }

  contains(x: number, z: number, extraPad = 0): boolean {
    const cMinX = extraPad > 0 ? Math.floor((x - extraPad) / CELL_SIZE) : Math.floor(x / CELL_SIZE);
    const cMaxX = extraPad > 0 ? Math.floor((x + extraPad) / CELL_SIZE) : cMinX;
    const cMinZ = extraPad > 0 ? Math.floor((z - extraPad) / CELL_SIZE) : Math.floor(z / CELL_SIZE);
    const cMaxZ = extraPad > 0 ? Math.floor((z + extraPad) / CELL_SIZE) : cMinZ;

    for (let cx = cMinX; cx <= cMaxX; cx++) {
      for (let cz = cMinZ; cz <= cMaxZ; cz++) {
        const bucket = this.cells.get(cellKey(cx, cz));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const s = bucket[i];
          const lim = s.radius + extraPad;
          if (
            x < s.minX - extraPad ||
            x > s.maxX + extraPad ||
            z < s.minZ - extraPad ||
            z > s.maxZ + extraPad
          ) {
            continue;
          }
          if (closestPointOnSeg2D(x, z, s.ax, s.az, s.bx, s.bz).distSq < lim * lim) {
            return true;
          }
        }
      }
    }
    return false;
  }
}

/**
 * Spatial index of elevated `b:1` bridge decks and elevated ramps (`y > 0.75m`)
 * used to prevent crosswalk fragments from spawning on or underneath viaducts/ramps.
 */
class BridgeProjectionIndex {
  private readonly cells = new Map<number, ExclusionSeg2D[]>();

  constructor(roads: NormalizedRoad[]) {
    for (const road of roads) {
      if (!road.isBridge && !road.isRamp) continue;
      if (road.p.length < 2) continue;
      const radius = road.width * 0.5 + 3.2;
      for (let i = 0; i < road.p.length - 1; i++) {
        const ya = sampleRoadSegmentY(road, i, 0);
        const yb = sampleRoadSegmentY(road, i, 1);
        if (Math.max(ya, yb) < 0.75) continue;
        const [ax, az] = road.p[i];
        const [bx, bz] = road.p[i + 1];
        if (Math.hypot(bx - ax, bz - az) < 0.25) continue;
        const seg: ExclusionSeg2D = {
          ax,
          az,
          bx,
          bz,
          radius,
          minX: Math.min(ax, bx) - radius,
          maxX: Math.max(ax, bx) + radius,
          minZ: Math.min(az, bz) - radius,
          maxZ: Math.max(az, bz) + radius,
        };
        const cMinX = Math.floor(seg.minX / CELL_SIZE);
        const cMaxX = Math.floor(seg.maxX / CELL_SIZE);
        const cMinZ = Math.floor(seg.minZ / CELL_SIZE);
        const cMaxZ = Math.floor(seg.maxZ / CELL_SIZE);
        for (let cx = cMinX; cx <= cMaxX; cx++) {
          for (let cz = cMinZ; cz <= cMaxZ; cz++) {
            const k = cellKey(cx, cz);
            let arr = this.cells.get(k);
            if (!arr) {
              arr = [];
              this.cells.set(k, arr);
            }
            arr.push(seg);
          }
        }
      }
    }
  }

  contains(x: number, z: number): boolean {
    const bucket = this.cells.get(cellKey(Math.floor(x / CELL_SIZE), Math.floor(z / CELL_SIZE)));
    if (!bucket) return false;
    for (let i = 0; i < bucket.length; i++) {
      const s = bucket[i];
      if (x < s.minX || x > s.maxX || z < s.minZ || z > s.maxZ) continue;
      if (closestPointOnSeg2D(x, z, s.ax, s.az, s.bx, s.bz).distSq < s.radius * s.radius) {
        return true;
      }
    }
    return false;
  }
}

const tunnelExclCache = new WeakMap<Pick<CityMapData, 'roads'>, TunnelExclusionIndex>();

function getTunnelExclusionIndex(map: Pick<CityMapData, 'roads'>): TunnelExclusionIndex {
  let cached = tunnelExclCache.get(map);
  if (!cached) {
    cached = new TunnelExclusionIndex(map);
    tunnelExclCache.set(map, cached);
  }
  return cached;
}

/**
 * Shared single-source check: returns true if (x, z) lies inside ANY `tu === 1` tunnel
 * exclusion corridor (`distance < roadHalfWidth + 2.0m`).
 */
export function isPointInTunnelExclusionZone(
  map: Pick<CityMapData, 'roads'>,
  x: number,
  z: number,
  extraPad = 0
): boolean {
  return getTunnelExclusionIndex(map).contains(x, z, extraPad);
}

function getPolylineLength(p: Vec2Tuple[]): number {
  let s = 0;
  for (let i = 0; i < p.length - 1; i++) {
    s += Math.hypot(p[i + 1][0] - p[i][0], p[i + 1][1] - p[i][1]);
  }
  return s;
}

function projectPointAlongPolyline(
  road: NormalizedRoad,
  qx: number,
  qz: number
): { distAlong: number; distSq: number } {
  let accum = 0;
  let bestDistSq = Infinity;
  let bestDistAlong = 0;
  for (let i = 0; i < road.p.length - 1; i++) {
    const [ax, az] = road.p[i];
    const [bx, bz] = road.p[i + 1];
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 1e-4) continue;
    const cp = closestPointOnSeg2D(qx, qz, ax, az, bx, bz);
    if (cp.distSq < bestDistSq) {
      bestDistSq = cp.distSq;
      bestDistAlong = accum + cp.t * len;
    }
    accum += len;
  }
  return { distAlong: bestDistAlong, distSq: bestDistSq };
}

function samplePolylineAtDistance(
  road: NormalizedRoad,
  distFromStart: number
): {
  x: number;
  y: number;
  z: number;
  ux: number;
  uz: number;
  segIdx: number;
} | null {
  if (road.p.length < 2) return null;
  let accum = 0;
  for (let i = 0; i < road.p.length - 1; i++) {
    const [ax, az] = road.p[i];
    const [bx, bz] = road.p[i + 1];
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz);
    if (len < 1e-4) continue;
    if (distFromStart <= accum + len || i === road.p.length - 2) {
      const localD = Math.max(0, Math.min(len, distFromStart - accum));
      const t = localD / len;
      return {
        x: ax + dx * t,
        y: sampleRoadSegmentY(road, i, t),
        z: az + dz * t,
        ux: dx / len,
        uz: dz / len,
        segIdx: i,
      };
    }
    accum += len;
  }
  return null;
}

function getLaneCount(road: NormalizedRoad): number {
  if (typeof road.lanes === 'number' && road.lanes >= 1) {
    return Math.min(4, Math.max(1, Math.round(road.lanes)));
  }
  if (road.width >= 13.0) return 4;
  if (road.width >= 9.8) return 3;
  if (road.width >= 6.4) return 2;
  return 1;
}

/**
 * Any undivided two-way surface road (`!o && !isTunnel && !isBridge && !isRamp && width >= 7.0m`)
 * receives standard Chinese GB 5768 double yellow solid centerlines (#f2b705).
 */
function isTwoWayDoubleYellowGroundRoad(road: NormalizedRoad): boolean {
  const isTwoWay = road.o !== 1 && road.o !== -1;
  return isTwoWay && !road.isTunnel && !road.isBridge && !road.isRamp && road.width >= 7.0;
}

// ---------------------------------------------------------------------------
// 1. Same-Level Intersection Detection
// ---------------------------------------------------------------------------
export function detectSameLevelIntersections(
  roads: NormalizedRoad[],
  roadIdx?: RoadSpatialIndex
): RoadIntersection[] {
  const index = roadIdx ?? new RoadSpatialIndex(roads);
  const VERT_TOL = 0.85;

  interface RawHit {
    x: number;
    y: number;
    z: number;
    roads: number[];
    maxHw: number;
    isElevated: boolean;
    isTunnel: boolean;
  }
  const rawHits: RawHit[] = [];

  interface EndpointInfo {
    roadIdx: number;
    end: 0 | 1;
    x: number;
    y: number;
    z: number;
    outX: number;
    outZ: number;
    hw: number;
  }
  const endpoints: EndpointInfo[] = [];
  for (let rIdx = 0; rIdx < roads.length; rIdx++) {
    const r = roads[rIdx];
    if (r.p.length < 2) continue;
    const [x0, z0] = r.p[0];
    const [x1, z1] = r.p[1];
    const l0 = Math.hypot(x1 - x0, z1 - z0) || 1;
    endpoints.push({
      roadIdx: rIdx,
      end: 0,
      x: x0,
      y: sampleRoadSegmentY(r, 0, 0),
      z: z0,
      outX: (x0 - x1) / l0,
      outZ: (z0 - z1) / l0,
      hw: r.width * 0.5,
    });
    const last = r.p.length - 1;
    const [xn, zn] = r.p[last];
    const [xp, zp] = r.p[last - 1];
    const ln = Math.hypot(xn - xp, zn - zp) || 1;
    endpoints.push({
      roadIdx: rIdx,
      end: 1,
      x: xn,
      y: sampleRoadSegmentY(r, last - 1, 1),
      z: zn,
      outX: (xn - xp) / ln,
      outZ: (zn - zp) / ln,
      hw: r.width * 0.5,
    });
  }

  const usedEp = new Uint8Array(endpoints.length);
  for (let i = 0; i < endpoints.length; i++) {
    if (usedEp[i]) continue;
    const seed = endpoints[i];
    const cluster: EndpointInfo[] = [seed];
    usedEp[i] = 1;
    for (let j = i + 1; j < endpoints.length; j++) {
      if (usedEp[j]) continue;
      const cand = endpoints[j];
      if (Math.abs(cand.y - seed.y) > VERT_TOL) continue;
      if (Math.hypot(cand.x - seed.x, cand.z - seed.z) <= 4.5) {
        cluster.push(cand);
        usedEp[j] = 1;
      }
    }
    const distinctRoads = Array.from(new Set(cluster.map((e) => e.roadIdx)));
    if (distinctRoads.length >= 2) {
      let isRealJunction = distinctRoads.length >= 3;
      if (!isRealJunction && distinctRoads.length === 2) {
        const ra = roads[distinctRoads[0]];
        const rb = roads[distinctRoads[1]];
        const ea = cluster.find((e) => e.roadIdx === distinctRoads[0])!;
        const eb = cluster.find((e) => e.roadIdx === distinctRoads[1])!;
        const outDot = ea.outX * eb.outX + ea.outZ * eb.outZ;
        const sameName = Boolean(ra.n && rb.n && ra.n === rb.n);
        const sharpAngle = outDot > -0.92;
        const differentTypes = ra.t !== rb.t && !sameName;
        if (sharpAngle || (!sameName && (Boolean(ra.n) || Boolean(rb.n))) || differentTypes) {
          isRealJunction = true;
        }
      }
      if (isRealJunction) {
        let sx = 0, sy = 0, sz = 0, maxHw = 0;
        let anyElev = false, allTunnel = true;
        for (const e of cluster) {
          sx += e.x;
          sy += e.y;
          sz += e.z;
          if (e.hw > maxHw) maxHw = e.hw;
          const rr = roads[e.roadIdx];
          if (rr.isBridge || e.y > 1.5) anyElev = true;
          if (!rr.isTunnel) allTunnel = false;
        }
        rawHits.push({
          x: sx / cluster.length,
          y: sy / cluster.length,
          z: sz / cluster.length,
          roads: distinctRoads,
          maxHw,
          isElevated: anyElev,
          isTunnel: allTunnel,
        });
      }
    }

    const nearSegs = index.query(seed.x, seed.z, seed.hw + 4.0);
    for (const seg of nearSegs) {
      if (seg.roadIdx === seed.roadIdx) continue;
      const cp = closestPointOnSeg2D(seed.x, seed.z, seg.ax, seg.az, seg.bx, seg.bz);
      const segY = seg.ya + (seg.yb - seg.ya) * cp.t;
      if (Math.abs(segY - seed.y) > VERT_TOL) continue;
      const lim = seg.halfWidth + 2.8;
      if (cp.distSq <= lim * lim) {
        const ra = roads[seed.roadIdx];
        const rb = roads[seg.roadIdx];
        const dot = Math.abs(seed.outX * seg.ux + seed.outZ * seg.uz);
        const nearSegEnd = cp.t < 0.06 || cp.t > 0.94;
        if (nearSegEnd && dot > 0.90 && ra.n && rb.n && ra.n === rb.n) continue;
        rawHits.push({
          x: (seed.x + cp.x) * 0.5,
          y: Math.max(seed.y, segY),
          z: (seed.z + cp.z) * 0.5,
          roads: [seed.roadIdx, seg.roadIdx],
          maxHw: Math.max(seed.hw, seg.halfWidth),
          isElevated: ra.isBridge || rb.isBridge || seed.y > 1.5,
          isTunnel: Boolean(ra.isTunnel && rb.isTunnel),
        });
      }
    }
  }

  for (let i = 0; i < index.segs.length; i++) {
    const s1 = index.segs[i];
    const r1 = roads[s1.roadIdx];
    const near = index.queryBox(s1.minX - 1, s1.maxX + 1, s1.minZ - 1, s1.maxZ + 1);
    for (const s2 of near) {
      if (s2.roadIdx <= s1.roadIdx) continue;
      const rx = s1.bx - s1.ax;
      const rz = s1.bz - s1.az;
      const sx = s2.bx - s2.ax;
      const sz = s2.bz - s2.az;
      const denom = rx * sz - rz * sx;
      // Catch genuine crossings AND oblique merges/forks (>= ~8 degrees)
      if (Math.abs(denom) / (s1.len * s2.len) < 0.14) continue;
      const t = ((s2.ax - s1.ax) * sz - (s2.az - s1.az) * sx) / denom;
      const u = ((s2.ax - s1.ax) * rz - (s2.az - s1.az) * rx) / denom;
      if (t < -0.02 || t > 1.02 || u < -0.02 || u > 1.02) continue;
      const ct = Math.max(0, Math.min(1, t));
      const cu = Math.max(0, Math.min(1, u));
      const y1 = s1.ya + (s1.yb - s1.ya) * ct;
      const y2 = s2.ya + (s2.yb - s2.ya) * cu;
      if (Math.abs(y1 - y2) > VERT_TOL) continue;
      const r2 = roads[s2.roadIdx];
      rawHits.push({
        x: s1.ax + rx * ct,
        y: Math.max(y1, y2),
        z: s1.az + rz * ct,
        roads: [s1.roadIdx, s2.roadIdx],
        maxHw: Math.max(s1.halfWidth, s2.halfWidth),
        isElevated: r1.isBridge || r2.isBridge || Math.max(y1, y2) > 1.5,
        isTunnel: Boolean(r1.isTunnel && r2.isTunnel),
      });
    }
  }

  const merged: Array<{
    sumX: number;
    sumZ: number;
    count: number;
    x: number;
    y: number;
    z: number;
    maxHw: number;
    roadSet: Set<number>;
    isElevated: boolean;
    isTunnel: boolean;
  }> = [];

  for (const h of rawHits) {
    let target = null;
    for (const m of merged) {
      if (Math.abs(m.y - h.y) <= VERT_TOL && Math.hypot(m.x - h.x, m.z - h.z) <= 8.5) {
        target = m;
        break;
      }
    }
    if (target) {
      target.sumX += h.x;
      target.sumZ += h.z;
      target.count++;
      target.x = target.sumX / target.count;
      target.z = target.sumZ / target.count;
      target.y = Math.max(target.y, h.y);
      target.maxHw = Math.max(target.maxHw, h.maxHw);
      for (const ri of h.roads) target.roadSet.add(ri);
      target.isElevated = target.isElevated || h.isElevated;
      target.isTunnel = target.isTunnel && h.isTunnel;
    } else {
      merged.push({
        sumX: h.x,
        sumZ: h.z,
        count: 1,
        x: h.x,
        y: h.y,
        z: h.z,
        maxHw: h.maxHw,
        roadSet: new Set(h.roads),
        isElevated: h.isElevated,
        isTunnel: h.isTunnel,
      });
    }
  }

  return merged.map((m, idx) => {
    const roadIndices = Array.from(m.roadSet);
    let maxPriority = 0;
    for (const ri of roadIndices) {
      if (roads[ri].priority > maxPriority) maxPriority = roads[ri].priority;
    }
    const radius = Math.max(4.5, Math.min(8.2, m.maxHw + 1.2));
    // Strictly truncate all lane markings 9.0m..11.0m before every same-level intersection/merge center
    const stopRadius = Math.max(9.0, Math.min(11.0, m.maxHw + 4.4));
    return {
      id: idx,
      x: m.x,
      y: m.y,
      z: m.z,
      radius,
      stopRadius,
      roadIndices,
      armCount: roadIndices.length,
      maxPriority,
      isElevated: m.isElevated,
      isTunnel: m.isTunnel,
    };
  });
}

// ---------------------------------------------------------------------------
// 2. Crosswalks + Stop Lines (open-air straight surface segments, 16m same-road dedup)
// ---------------------------------------------------------------------------
export const CROSSWALK_STRIPE_WIDTH = 0.45;
export const CROSSWALK_STRIPE_LENGTH = 3.6;
export const STOP_LINE_OFFSET_BEHIND_CROSSWALK = 2.5; // m clear asphalt gap behind zebra outer edge
export const STOP_LINE_DEPTH = 0.65; // m bold solid pure-white bar along driving axis
export const STOP_LINE_Y_OFFSET = 0.08; // m strictly above roadY so asphalt never eats/Z-fights stop lines
export const DASH_STOP_CLEARANCE_BEFORE_STOP_LINE = 1.6; // m clean asphalt gap between last dash & stop line
export const CROSSWALK_STOP_EXCLUSION_RADIUS = CROSSWALK_STRIPE_LENGTH * 0.5 + 3.8; // 5.6m shared exclusion radius around crosswalk center
export const CROSSWALK_MIN_SPACING = 16.0; // m spatial deduplication along same carriageway

function getApproachingLaneOffsets(road: NormalizedRoad): number[] {
  const hw = road.width * 0.5;
  const lanes = getLaneCount(road);
  if (road.o === 1 || road.o === -1) {
    const out: number[] = [];
    const n = Math.max(1, lanes);
    for (let k = 0; k < n; k++) {
      out.push(-hw + ((k + 0.5) / n) * road.width);
    }
    return out;
  }
  const halfLanes = Math.max(1, Math.floor(lanes / 2));
  const out: number[] = [];
  for (let k = 0; k < halfLanes; k++) {
    out.push(((k + 0.5) / halfLanes) * hw);
  }
  return out;
}

function buildCrosswalkGroup(
  roadIdx: number,
  road: NormalizedRoad,
  cx: number,
  cy: number,
  cz: number,
  ux: number,
  uz: number,
  source: CrosswalkGroupSpec['source'],
  intersectionId: number | null,
  approachDir?: [number, number],
  resolveRoadY?: (px: number, pz: number, fallbackY: number) => number
): CrosswalkGroupSpec {
  const yaw = Math.atan2(ux, uz);
  const hw = road.width * 0.5;
  const rightX = -uz;
  const rightZ = ux;

  const usableSpan = Math.max(2.6, road.width - 0.9);
  const stripeW = CROSSWALK_STRIPE_WIDTH; // 0.45m realistic GB 5768 width
  const stripeLen = CROSSWALK_STRIPE_LENGTH; // 3.6m realistic crossing length
  const stripePitch = 0.9; // clean 1:1 white/asphalt rhythm
  const stripeCount = Math.max(3, Math.min(14, Math.floor(usableSpan / stripePitch) + 1));
  const baseRoadY = resolveRoadY ? resolveRoadY(cx, cz, cy) : cy;
  const markY = baseRoadY + 0.055;

  const stripes: CrosswalkStripeSpec[] = [];
  for (let s = 0; s < stripeCount; s++) {
    const frac = stripeCount > 1 ? (s / (stripeCount - 1) - 0.5) * usableSpan : 0;
    stripes.push({
      x: cx + rightX * frac,
      y: markY,
      z: cz + rightZ * frac,
      yaw,
      length: stripeLen,
      width: stripeW,
    });
  }

  // Bold 0.65m pure-white (#ffffff) stop line strictly 2.5m behind zebra crossing outer edge
  // (center at 1.8 + 2.5 + 0.325 = 4.625m from crosswalk center), y = roadY + 0.08m!
  const stopDepth = STOP_LINE_DEPTH;
  const stopDist = stripeLen * 0.5 + STOP_LINE_OFFSET_BEHIND_CROSSWALK + stopDepth * 0.5;
  const stopLines: StopLineSpec[] = [];
  const approaches: CrosswalkGroupSpec['approaches'] = [];

  const isOneWay = road.o === 1 || road.o === -1;
  const oneWayDirX = road.o === -1 ? -ux : ux;
  const oneWayDirZ = road.o === -1 ? -uz : uz;

  if (isOneWay) {
    const dirDot = approachDir
      ? oneWayDirX * approachDir[0] + oneWayDirZ * approachDir[1]
      : 1;
    if (dirDot > -0.25) {
      const sx = cx - oneWayDirX * stopDist;
      const sz = cz - oneWayDirZ * stopDist;
      const stopRoadY = resolveRoadY ? resolveRoadY(sx, sz, baseRoadY) : baseRoadY;
      const lineSpan = Math.max(2.8, road.width - 0.24);
      stopLines.push({
        x: sx,
        y: stopRoadY + STOP_LINE_Y_OFFSET,
        z: sz,
        yaw: Math.atan2(oneWayDirX, oneWayDirZ),
        width: lineSpan,
        depth: stopDepth,
      });
      approaches.push({
        dirX: oneWayDirX,
        dirZ: oneWayDirZ,
        stopDistFromCross: stopDist,
        laneOffsets: getApproachingLaneOffsets(road),
        intersectionId,
      });
    }
  } else {
    const dirs: Array<[number, number]> = approachDir
      ? [approachDir]
      : [
          [ux, uz],
          [-ux, -uz],
        ];
    const halfSpan = Math.max(2.2, hw - 0.16);
    const halfCenterOff = 0.12 + halfSpan * 0.5;
    for (const [dx, dz] of dirs) {
      const rX = -dz;
      const rZ = dx;
      const sx = cx - dx * stopDist + rX * halfCenterOff;
      const sz = cz - dz * stopDist + rZ * halfCenterOff;
      const stopRoadY = resolveRoadY ? resolveRoadY(sx, sz, baseRoadY) : baseRoadY;
      stopLines.push({
        x: sx,
        y: stopRoadY + STOP_LINE_Y_OFFSET,
        z: sz,
        yaw: Math.atan2(dx, dz),
        width: halfSpan,
        depth: stopDepth,
      });
      approaches.push({
        dirX: dx,
        dirZ: dz,
        stopDistFromCross: stopDist,
        laneOffsets: getApproachingLaneOffsets(road),
        intersectionId,
      });
    }
  }

  return {
    roadIdx,
    x: cx,
    y: markY,
    z: cz,
    ux,
    uz,
    yaw,
    roadWidth: road.width,
    source,
    intersectionId,
    stripes,
    stopLines,
    approaches,
  };
}

export interface CrosswalkAuditCounters {
  tunnelFiltered: number;
  bridgeFiltered: number;
}

export function collectCrosswalkAndStopLines(
  map: CityMapData,
  intersections: RoadIntersection[],
  roadIdx: RoadSpatialIndex,
  tunnelExcl?: TunnelExclusionIndex,
  bridgeProj?: BridgeProjectionIndex,
  counters?: CrosswalkAuditCounters
): CrosswalkGroupSpec[] {
  const groups: CrosswalkGroupSpec[] = [];
  const roads = map.roads;
  const tunExcl = tunnelExcl ?? getTunnelExclusionIndex(map);
  const brProj = bridgeProj ?? new BridgeProjectionIndex(roads);

  const resolveSurfaceRoadY = (px: number, pz: number, fallbackY: number): number => {
    let bestY = fallbackY;
    const cands = roadIdx.query(px, pz, 8.0);
    for (let i = 0; i < cands.length; i++) {
      const seg = cands[i];
      const r = roads[seg.roadIdx];
      if (r.isBridge || r.isTunnel || r.isRamp) continue;
      const lim = seg.halfWidth + 0.45;
      if (
        px < seg.minX - lim ||
        px > seg.maxX + lim ||
        pz < seg.minZ - lim ||
        pz > seg.maxZ + lim
      ) {
        continue;
      }
      const cp = closestPointOnSeg2D(px, pz, seg.ax, seg.az, seg.bx, seg.bz);
      if (cp.distSq > lim * lim) continue;
      const ry = seg.ya + (seg.yb - seg.ya) * cp.t;
      if (ry <= 1.0 && Math.abs(ry - fallbackY) <= 0.6 && ry > bestY) {
        bestY = ry;
      }
    }
    return bestY;
  };

  const tooCloseToExisting = (
    x: number,
    z: number,
    candRoadIdx: number,
    candUx: number,
    candUz: number,
    minDist = CROSSWALK_MIN_SPACING
  ): boolean => {
    const minSq = minDist * minDist;
    const candRoad = roads[candRoadIdx];
    const candFwdX = candRoad.o === -1 ? -candUx : candUx;
    const candFwdZ = candRoad.o === -1 ? -candUz : candUz;
    for (const g of groups) {
      const dx = g.x - x;
      const dz = g.z - z;
      const dSq = dx * dx + dz * dz;
      if (dSq >= minSq) continue;
      // Allow paired crosswalks across a divided boulevard median on opposite-direction carriageways
      // (e.g. Nanbin Rd, Beiqu Rd, Qiansimen north end) if laterally separated >= 7.0m on distinct roads
      if (g.roadIdx !== candRoadIdx && dSq >= 7.0 * 7.0) {
        const gRoad = roads[g.roadIdx];
        if (candRoad.o && gRoad.o) {
          const gFwdX = gRoad.o === -1 ? -g.ux : g.ux;
          const gFwdZ = gRoad.o === -1 ? -g.uz : g.uz;
          const headingDot = candFwdX * gFwdX + candFwdZ * gFwdZ;
          const lateralDist = Math.abs(-dx * candUz + dz * candUx);
          if (headingDot < -0.65 && lateralDist >= 6.2) {
            continue;
          }
        }
      }
      return true;
    }
    return false;
  };

  const isInsideIntersectionCore = (x: number, z: number, y: number): RoadIntersection | null => {
    for (const inter of intersections) {
      if (Math.abs(inter.y - y) > 0.9) continue;
      if (Math.hypot(x - inter.x, z - inter.z) < inter.radius + 0.8) {
        return inter;
      }
    }
    return null;
  };

  /** Verifies road segment is straight (not a sharp curve or short curved link vertex). */
  const isSegmentStraightAt = (road: NormalizedRoad, segIdx: number, t: number, segLen: number): boolean => {
    if (segLen < 6.5) return false;
    const distStart = t * segLen;
    const distEnd = (1 - t) * segLen;
    const [ax, az] = road.p[segIdx];
    const [bx, bz] = road.p[segIdx + 1];
    const ux = (bx - ax) / segLen;
    const uz = (bz - az) / segLen;

    if (distStart < 3.5 && segIdx > 0) {
      const [px, pz] = road.p[segIdx - 1];
      const pl = Math.hypot(ax - px, az - pz);
      if (pl > 0.5) {
        const dot = ((ax - px) / pl) * ux + ((az - pz) / pl) * uz;
        if (dot < 0.9) return false;
      }
    }
    if (distEnd < 3.5 && segIdx + 2 < road.p.length) {
      const [nx, nz] = road.p[segIdx + 2];
      const nl = Math.hypot(nx - bx, nz - bz);
      if (nl > 0.5) {
        const dot = ((nx - bx) / nl) * ux + ((nz - bz) / nl) * uz;
        if (dot < 0.9) return false;
      }
    }
    return true;
  };

  /**
   * Strict open-air, straight-segment, tunnel-free, bridge-free & non-overlapping validator
   * eliminating tunnel white blocks, under-bridge fragments, and diagonal crossing overlaps.
   */
  const validateCrosswalkGroup = (grp: CrosswalkGroupSpec, seg: RoadSegEntry, t: number): boolean => {
    const r = roads[grp.roadIdx];
    if (r.isBridge || r.isTunnel || r.isRamp || r.t.endsWith('_link')) return false;
    if (grp.y > 0.85 || grp.stopLines.length === 0) return false;
    if (!isSegmentStraightAt(r, seg.segIdx, t, seg.len)) return false;

    const hw = r.width * 0.5;
    const rightX = -grp.uz;
    const rightZ = grp.ux;
    const samplePts: Array<[number, number]> = [
      [grp.x, grp.z],
      [grp.x + rightX * (hw - 0.3), grp.z + rightZ * (hw - 0.3)],
      [grp.x - rightX * (hw - 0.3), grp.z - rightZ * (hw - 0.3)],
      [grp.x + grp.ux * 1.8, grp.z + grp.uz * 1.8],
      [grp.x - grp.ux * 1.8, grp.z - grp.uz * 1.8],
    ];
    for (const sl of grp.stopLines) {
      samplePts.push([sl.x, sl.z]);
    }

    for (const [px, pz] of samplePts) {
      if (tunExcl.contains(px, pz)) {
        if (counters) counters.tunnelFiltered++;
        return false;
      }
    }
    for (const [px, pz] of samplePts) {
      if (brProj.contains(px, pz)) {
        if (counters) counters.bridgeFiltered++;
        return false;
      }
    }
    for (const [px, pz] of samplePts) {
      if (pointInWater(px, pz, map.water)) return false;
    }

    // Reject if stripes cut obliquely into a crossing non-parallel carriageway
    const nearOther = roadIdx.query(grp.x, grp.z, hw + 6.0);
    for (const other of nearOther) {
      if (other.roadIdx === grp.roadIdx) continue;
      const or = roads[other.roadIdx];
      if (or.isBridge || or.isTunnel || or.isRamp) continue;
      const dot = Math.abs(grp.ux * other.ux + grp.uz * other.uz);
      if (dot > 0.86) continue; // parallel lane of same divided boulevard is fine
      for (let pi = 0; pi < 3; pi++) {
        const [px, pz] = samplePts[pi];
        const cp = closestPointOnSeg2D(px, pz, other.ax, other.az, other.bx, other.bz);
        const oY = other.ya + (other.yb - other.ya) * cp.t;
        if (Math.abs(oY - (grp.y - 0.042)) <= 0.85 && cp.distSq < (other.halfWidth + 0.6) ** 2) {
          return false;
        }
      }
    }

    return true;
  };

  const snapSurfaceRoad = (
    px: number,
    pz: number,
    maxDist: number
  ): {
    roadIdx: number;
    seg: RoadSegEntry;
    x: number;
    y: number;
    z: number;
    t: number;
    dist: number;
  } | null => {
    const cands = roadIdx.query(px, pz, maxDist + 6);
    let best: {
      roadIdx: number;
      seg: RoadSegEntry;
      x: number;
      y: number;
      z: number;
      t: number;
      dist: number;
    } | null = null;
    for (const seg of cands) {
      const r = roads[seg.roadIdx];
      if (r.isBridge || r.isTunnel || r.isRamp || r.t.endsWith('_link')) continue;
      const cp = closestPointOnSeg2D(px, pz, seg.ax, seg.az, seg.bx, seg.bz);
      const d = Math.sqrt(cp.distSq);
      if (d <= maxDist && (!best || d < best.dist)) {
        best = {
          roadIdx: seg.roadIdx,
          seg,
          x: cp.x,
          y: seg.ya + (seg.yb - seg.ya) * cp.t,
          z: cp.z,
          t: cp.t,
          dist: d,
        };
      }
    }
    return best;
  };

  // 1. Real OSM crossings (filtered strictly for open-air straight surface roads + 16m dedup)
  for (const [cx, cz] of map.crossings) {
    if (tunExcl.contains(cx, cz)) {
      if (counters) counters.tunnelFiltered++;
      continue;
    }
    if (brProj.contains(cx, cz)) {
      if (counters) counters.bridgeFiltered++;
      continue;
    }
    const snap = snapSurfaceRoad(cx, cz, 16);
    if (!snap) continue;
    let px = snap.x;
    let pz = snap.z;
    let py = snap.y;
    let useSeg = snap.seg;
    let useT = snap.t;
    const r = roads[snap.roadIdx];
    const hitInter = isInsideIntersectionCore(px, pz, py);
    let approachDir: [number, number] | undefined;
    let interId: number | null = null;
    if (hitInter) {
      interId = hitInter.id;
      const toCenterDot = (hitInter.x - px) * snap.seg.ux + (hitInter.z - pz) * snap.seg.uz;
      const awaySign = toCenterDot >= 0 ? -1 : 1;
      const targetDist = Math.max(7.2, hitInter.radius + 2.2);
      const slidX = hitInter.x + snap.seg.ux * awaySign * targetDist;
      const slidZ = hitInter.z + snap.seg.uz * awaySign * targetDist;
      const resnap = snapSurfaceRoad(slidX, slidZ, 6.0);
      if (resnap && resnap.roadIdx === snap.roadIdx) {
        px = resnap.x;
        py = resnap.y;
        pz = resnap.z;
        useSeg = resnap.seg;
        useT = resnap.t;
        approachDir = [-useSeg.ux * awaySign, -useSeg.uz * awaySign];
      } else {
        continue;
      }
    }
    if (isInsideIntersectionCore(px, pz, py)) continue;
    if (tooCloseToExisting(px, pz, snap.roadIdx, useSeg.ux, useSeg.uz, CROSSWALK_MIN_SPACING)) continue;

    const grp = buildCrosswalkGroup(
      snap.roadIdx,
      r,
      px,
      py,
      pz,
      useSeg.ux,
      useSeg.uz,
      'osm_crossing',
      interId,
      approachDir,
      resolveSurfaceRoadY
    );
    if (!validateCrosswalkGroup(grp, useSeg, useT)) continue;
    groups.push(grp);
  }

  const placeHubArmCrosswalks = (
    hubX: number,
    hubY: number,
    hubZ: number,
    hubRadius: number,
    source: 'signal' | 'intersection',
    interId: number | null,
    maxArms: number
  ) => {
    if (tunExcl.contains(hubX, hubZ)) {
      if (counters) counters.tunnelFiltered++;
      return;
    }
    if (brProj.contains(hubX, hubZ)) {
      if (counters) counters.bridgeFiltered++;
      return;
    }
    const nearSegs = roadIdx.query(hubX, hubZ, hubRadius + 16);
    const armAngles: number[] = [];
    let added = 0;

    const ordered = nearSegs
      .filter((s) => {
        const r = roads[s.roadIdx];
        return (
          !r.isBridge &&
          !r.isTunnel &&
          !r.isRamp &&
          !r.t.endsWith('_link') &&
          r.width >= 6.0 &&
          s.len >= 6.5
        );
      })
      .sort((a, b) => roads[b.roadIdx].priority - roads[a.roadIdx].priority);

    for (const seg of ordered) {
      if (added >= maxArms) break;
      const r = roads[seg.roadIdx];
      const cp = closestPointOnSeg2D(hubX, hubZ, seg.ax, seg.az, seg.bx, seg.bz);
      if (Math.sqrt(cp.distSq) > hubRadius + 5.0) continue;
      const segY = seg.ya + (seg.yb - seg.ya) * cp.t;
      if (Math.abs(segY - hubY) > 0.9) continue;

      const offsetDist = Math.max(7.4, Math.min(10.0, hubRadius + 2.4));
      for (const dirSign of [1, -1] as const) {
        if (added >= maxArms) break;
        const outX = seg.ux * dirSign;
        const outZ = seg.uz * dirSign;
        const ang = Math.atan2(outZ, outX);
        if (
          armAngles.some((a) => {
            let diff = Math.abs(a - ang);
            if (diff > Math.PI) diff = Math.PI * 2 - diff;
            return diff < 0.72;
          })
        ) {
          continue;
        }
        const candX = cp.x + outX * offsetDist;
        const candZ = cp.z + outZ * offsetDist;
        const check = closestPointOnSeg2D(candX, candZ, seg.ax, seg.az, seg.bx, seg.bz);
        if (check.distSq > 1.8 * 1.8) continue;
        const distToSegEnd = dirSign === 1 ? (1 - check.t) * seg.len : check.t * seg.len;
        if (distToSegEnd < 5.0 && r.p.length <= 2) continue;
        if (isInsideIntersectionCore(check.x, check.z, segY)) continue;
        if (tooCloseToExisting(check.x, check.z, seg.roadIdx, seg.ux, seg.uz, CROSSWALK_MIN_SPACING)) continue;

        const grp = buildCrosswalkGroup(
          seg.roadIdx,
          r,
          check.x,
          seg.ya + (seg.yb - seg.ya) * check.t,
          check.z,
          seg.ux,
          seg.uz,
          source,
          interId,
          [-outX, -outZ],
          resolveSurfaceRoadY
        );
        if (!validateCrosswalkGroup(grp, seg, check.t)) continue;
        groups.push(grp);
        armAngles.push(ang);
        added++;
      }
    }
  };

  // 2. Open-air OSM traffic signal intersections (tunnel signals strictly excluded)
  for (const [sx, sz] of map.signals) {
    if (tunExcl.contains(sx, sz)) {
      if (counters) counters.tunnelFiltered++;
      continue;
    }
    let matchedInter: RoadIntersection | null = null;
    for (const inter of intersections) {
      if (!inter.isElevated && !inter.isTunnel && Math.hypot(inter.x - sx, inter.z - sz) < 16) {
        matchedInter = inter;
        break;
      }
    }
    const hubX = matchedInter ? matchedInter.x : sx;
    const hubY = matchedInter ? matchedInter.y : 0.18;
    const hubZ = matchedInter ? matchedInter.z : sz;
    const hubR = matchedInter ? matchedInter.radius : 6.0;
    placeHubArmCrosswalks(hubX, hubY, hubZ, hubR, 'signal', matchedInter?.id ?? null, 4);
  }

  // 3. Major arterial open-air surface intersections (secondary / primary / trunk with >= 3 arms)
  for (const inter of intersections) {
    if (inter.isElevated || inter.isTunnel) continue;
    if (inter.maxPriority < 3 || inter.armCount < 3) continue;
    placeHubArmCrosswalks(inter.x, inter.y, inter.z, inter.radius, 'intersection', inter.id, 3);
  }

  return groups;
}

// ---------------------------------------------------------------------------
// 3. Chinese Standard Road Markings (y+0.04m / double-yellow y+0.045m,
//    9-11m intersection truncation, 0.6m pre-stop-line dash stop, tunnel-clean)
// ---------------------------------------------------------------------------
export interface MarkingAuditCounters {
  tunnelFiltered: number;
  doubleYellowRoadCount: number;
  doubleYellowStripCount: number;
}

export function collectRoadMarkings(
  map: CityMapData,
  intersections: RoadIntersection[],
  crosswalkGroups: CrosswalkGroupSpec[],
  roadIdx: RoadSpatialIndex,
  tunnelExcl?: TunnelExclusionIndex,
  counters?: MarkingAuditCounters
): RoadMarkingStrip[] {
  const strips: RoadMarkingStrip[] = [];
  const roads = map.roads;
  const tunExcl = tunnelExcl ?? getTunnelExclusionIndex(map);
  const MARK_Y_OFFSET = 0.04;
  const YELLOW_Y_OFFSET = 0.045;
  const YELLOW_HALF_W = 0.08; // 0.16m width per solid yellow line
  const YELLOW_PAIR_OFFSET = 0.18; // center-to-center 0.36m => exact 0.20m clear inner gap!

  // Spatial buckets for intersections & crosswalks
  const interBuckets = new Map<number, RoadIntersection[]>();
  for (const inter of intersections) {
    const pad = inter.stopRadius + 2;
    const cMinX = Math.floor((inter.x - pad) / CELL_SIZE);
    const cMaxX = Math.floor((inter.x + pad) / CELL_SIZE);
    const cMinZ = Math.floor((inter.z - pad) / CELL_SIZE);
    const cMaxZ = Math.floor((inter.z + pad) / CELL_SIZE);
    for (let cx = cMinX; cx <= cMaxX; cx++) {
      for (let cz = cMinZ; cz <= cMaxZ; cz++) {
        const k = cellKey(cx, cz);
        let arr = interBuckets.get(k);
        if (!arr) {
          arr = [];
          interBuckets.set(k, arr);
        }
        arr.push(inter);
      }
    }
  }

  const cwBuckets = new Map<number, CrosswalkGroupSpec[]>();
  for (const cw of crosswalkGroups) {
    const pad = 16; // covers 9m double-yellow truncation + 6.1m stop-line & pre-stop dash clearance
    const cMinX = Math.floor((cw.x - pad) / CELL_SIZE);
    const cMaxX = Math.floor((cw.x + pad) / CELL_SIZE);
    const cMinZ = Math.floor((cw.z - pad) / CELL_SIZE);
    const cMaxZ = Math.floor((cw.z + pad) / CELL_SIZE);
    for (let cx = cMinX; cx <= cMaxX; cx++) {
      for (let cz = cMinZ; cz <= cMaxZ; cz++) {
        const k = cellKey(cx, cz);
        let arr = cwBuckets.get(k);
        if (!arr) {
          arr = [];
          cwBuckets.set(k, arr);
        }
        arr.push(cw);
      }
    }
  }

  interface LineTrack {
    kind: RoadMarkingStrip['kind'];
    offset: number;
    halfWidth: number;
    yOffset: number;
    dashed: boolean;
    dashLen: number;
    gapLen: number;
    isEdge: boolean;
    isPairedMedianYellow?: boolean;
  }

  const yellowRoadSet = new Set<number>();

  for (let rIdx = 0; rIdx < roads.length; rIdx++) {
    const road = roads[rIdx];
    if (road.p.length < 2) continue;
    const hw = road.width * 0.5;
    const baseTracks: LineTrack[] = [];

    const isTwoWayYellow = isTwoWayDoubleYellowGroundRoad(road);
    const isOneWay = road.o === 1 || road.o === -1;
    const laneCount = getLaneCount(road);

    // A. Center / lane dividers
    if (road.isTunnel) {
      // Underground tunnel floors strictly keep clean white floor lane lines (never yellow!)
      if (laneCount >= 2 && road.width >= 6.2) {
        for (let k = 1; k < laneCount; k++) {
          const off = -hw + (k / laneCount) * road.width;
          baseTracks.push({
            kind: 'white_dash',
            offset: off,
            halfWidth: 0.068,
            yOffset: MARK_Y_OFFSET,
            dashed: true,
            dashLen: 4.0,
            gapLen: 6.0,
            isEdge: false,
          });
        }
      }
    } else if (isTwoWayYellow) {
      // Standard GB 5768 double yellow solid centerline (#f2b705, 0.16m wide each, 0.20m gap, y + 0.045m)
      yellowRoadSet.add(rIdx);
      baseTracks.push(
        {
          kind: 'yellow_solid',
          offset: -YELLOW_PAIR_OFFSET,
          halfWidth: YELLOW_HALF_W,
          yOffset: YELLOW_Y_OFFSET,
          dashed: false,
          dashLen: 0,
          gapLen: 0,
          isEdge: false,
        },
        {
          kind: 'yellow_solid',
          offset: +YELLOW_PAIR_OFFSET,
          halfWidth: YELLOW_HALF_W,
          yOffset: YELLOW_Y_OFFSET,
          dashed: false,
          dashLen: 0,
          gapLen: 0,
          isEdge: false,
        }
      );
      if (road.width >= 11.2 || laneCount >= 4) {
        baseTracks.push(
          {
            kind: 'white_dash',
            offset: -hw * 0.5,
            halfWidth: 0.065,
            yOffset: MARK_Y_OFFSET,
            dashed: true,
            dashLen: 4.0,
            gapLen: 6.0,
            isEdge: false,
          },
          {
            kind: 'white_dash',
            offset: +hw * 0.5,
            halfWidth: 0.065,
            yOffset: MARK_Y_OFFSET,
            dashed: true,
            dashLen: 4.0,
            gapLen: 6.0,
            isEdge: false,
          }
        );
      }
    } else if (isOneWay) {
      if (laneCount >= 2 && road.width >= 6.2) {
        for (let k = 1; k < laneCount; k++) {
          const off = -hw + (k / laneCount) * road.width;
          baseTracks.push({
            kind: 'white_dash',
            offset: off,
            halfWidth: 0.068,
            yOffset: MARK_Y_OFFSET,
            dashed: true,
            dashLen: 4.0,
            gapLen: 6.0,
            isEdge: false,
          });
        }
      }
    } else if (road.width >= 6.8) {
      baseTracks.push({
        kind: 'white_dash',
        offset: 0,
        halfWidth: 0.06,
        yOffset: MARK_Y_OFFSET,
        dashed: true,
        dashLen: 3.5,
        gapLen: 5.5,
        isEdge: false,
      });
    }

    // B. Outer white solid edge lines
    const hasEdgeLines = road.width >= 5.2 && !road.isRamp;
    const edgeOff = hw - 0.28;
    const isPairedDualCandidate =
      isOneWay && !road.isTunnel && !road.isBridge && !road.isRamp && road.width >= 7.0 && Boolean(road.n);

    let distAccum = 0;
    for (let i = 0; i < road.p.length - 1; i++) {
      const [ax, az] = road.p[i];
      const [bx, bz] = road.p[i + 1];
      const dx = bx - ax;
      const dz = bz - az;
      const segLen = Math.hypot(dx, dz);
      if (segLen < 0.4) continue;
      const ux = dx / segLen;
      const uz = dz / segLen;
      const rightX = -uz;
      const rightZ = ux;
      const yA = sampleRoadSegmentY(road, i, 0);
      const yB = sampleRoadSegmentY(road, i, 1);

      // Query candidate crossing/adjacent road segments ONCE per segment
      const segPad = hw + 6.5;
      const localOtherSegs = roadIdx
        .queryBox(
          Math.min(ax, bx) - segPad,
          Math.max(ax, bx) + segPad,
          Math.min(az, bz) - segPad,
          Math.max(az, bz) + segPad
        )
        .filter((o) => {
          if (o.roadIdx === rIdx) return false;
          const minY = Math.min(yA, yB) - 0.9;
          const maxY = Math.max(yA, yB) + 0.9;
          return Math.max(o.ya, o.yb) >= minY && Math.min(o.ya, o.yb) <= maxY;
        });

      // Check whether this one-way surface arterial segment runs directly beside an opposite-direction
      // same-name carriageway on its LEFT (e.g. 南濱路, 北濱一路, 嘉陵江濱江路, 長江濱江路) -> double yellow divider!
      let leftPartnerRoadIdx = -1;
      let leftPartnerGap = Infinity;
      let leftPartnerCenterDist = Infinity;
      const leftSign = road.o === -1 ? 1 : -1; // left side relative to actual driving direction
      if (isPairedDualCandidate) {
        const fwdX = road.o === -1 ? -ux : ux;
        const fwdZ = road.o === -1 ? -uz : uz;
        const drvRightX = -fwdZ;
        const drvRightZ = fwdX;
        const mx = (ax + bx) * 0.5;
        const mz = (az + bz) * 0.5;
        for (const o of localOtherSegs) {
          const or = roads[o.roadIdx];
          if (or.isTunnel || or.isBridge || or.isRamp || !or.o || or.n !== road.n) continue;
          const oFwdX = or.o === -1 ? -o.ux : o.ux;
          const oFwdZ = or.o === -1 ? -o.uz : o.uz;
          if (fwdX * oFwdX + fwdZ * oFwdZ > -0.75) continue; // must be opposite direction
          const cp = closestPointOnSeg2D(mx, mz, o.ax, o.az, o.bx, o.bz);
          const centerDist = Math.sqrt(cp.distSq);
          const gap = centerDist - (hw + o.halfWidth);
          if (gap > 2.4) continue;
          // Must lie strictly to the LEFT of our driving direction
          const lat = (cp.x - mx) * drvRightX + (cp.z - mz) * drvRightZ;
          if (lat < -1.0 && centerDist < leftPartnerCenterDist) {
            leftPartnerRoadIdx = o.roadIdx;
            leftPartnerGap = gap;
            leftPartnerCenterDist = centerDist;
          }
        }
      }

      // Assemble segment-specific tracks
      const tracks: LineTrack[] = [...baseTracks];
      if (leftPartnerRoadIdx >= 0) {
        yellowRoadSet.add(rIdx);
        // Right outer edge stays crisp white solid
        if (hasEdgeLines) {
          tracks.push({
            kind: 'white_solid',
            offset: -leftSign * edgeOff,
            halfWidth: 0.072,
            yOffset: MARK_Y_OFFSET,
            dashed: false,
            dashLen: 0,
            gapLen: 0,
            isEdge: true,
          });
        }
        if (leftPartnerGap <= 0.45) {
          // Touching/overlapping opposite carriageways: each side paints its own 0.16m half at mid + 0.18m
          // forming ONE seamless 0.16m + 0.20m gap + 0.16m double yellow solid centerline!
          const halfSeamOff = Math.max(0.25, Math.min(hw - 0.16, leftPartnerCenterDist * 0.5 - YELLOW_PAIR_OFFSET));
          tracks.push({
            kind: 'yellow_solid',
            offset: leftSign * halfSeamOff,
            halfWidth: YELLOW_HALF_W,
            yOffset: YELLOW_Y_OFFSET,
            dashed: false,
            dashLen: 0,
            gapLen: 0,
            isEdge: false,
            isPairedMedianYellow: true,
          });
        } else {
          // Narrow undivided strip (0.45m..2.4m, e.g. 南濱路 / 北濱一路): bold double yellow pair on inner left edge
          const outerYOff = Math.max(0.5, hw - 0.16);
          const innerYOff = Math.max(0.5, hw - 0.52); // 0.36m center spacing -> exact 0.20m clear gap!
          tracks.push(
            {
              kind: 'yellow_solid',
              offset: leftSign * outerYOff,
              halfWidth: YELLOW_HALF_W,
              yOffset: YELLOW_Y_OFFSET,
              dashed: false,
              dashLen: 0,
              gapLen: 0,
              isEdge: false,
              isPairedMedianYellow: true,
            },
            {
              kind: 'yellow_solid',
              offset: leftSign * innerYOff,
              halfWidth: YELLOW_HALF_W,
              yOffset: YELLOW_Y_OFFSET,
              dashed: false,
              dashLen: 0,
              gapLen: 0,
              isEdge: false,
              isPairedMedianYellow: true,
            }
          );
        }
      } else if (hasEdgeLines) {
        tracks.push(
          {
            kind: 'white_solid',
            offset: -edgeOff,
            halfWidth: 0.072,
            yOffset: MARK_Y_OFFSET,
            dashed: false,
            dashLen: 0,
            gapLen: 0,
            isEdge: true,
          },
          {
            kind: 'white_solid',
            offset: +edgeOff,
            halfWidth: 0.072,
            yOffset: MARK_Y_OFFSET,
            dashed: false,
            dashLen: 0,
            gapLen: 0,
            isEdge: true,
          }
        );
      }

      if (tracks.length === 0) {
        distAccum += segLen;
        continue;
      }

      const isClippedLocal = (
        px: number,
        py: number,
        pz: number,
        tr: LineTrack
      ): boolean => {
        const markY = py + tr.yOffset;

        // 0. Strict tunnel clearance (v1.0.2): clip ANY non-tunnel road yellow/white marking
        //    whose 2D position lies inside ANY tu===1 tunnel footprint (< roadHalfWidth + 2.5m)
        //    and height lies in 0.2m ~ 8.5m (and clip all non-tunnel yellow lines <= 8.5m).
        if (
          !road.isTunnel &&
          ((markY >= 0.2 && markY <= 8.5) ||
            (tr.kind === 'yellow_solid' && markY > 0 && markY <= 8.5)) &&
          tunExcl.contains(px, pz)
        ) {
          if (counters) counters.tunnelFiltered++;
          return true;
        }

        const k = cellKey(Math.floor(px / CELL_SIZE), Math.floor(pz / CELL_SIZE));

        // 1. Truncate ALL lane markings (dashed & solid) 9.0m..11.0m before every same-level intersection/merge
        const inters = interBuckets.get(k);
        if (inters) {
          for (let ii = 0; ii < inters.length; ii++) {
            const inter = inters[ii];
            if (Math.abs(inter.y - py) > 0.9) continue;
            const rLim = inter.stopRadius;
            const ddx = px - inter.x;
            const ddz = pz - inter.z;
            if (ddx * ddx + ddz * ddz < rLim * rLim) return true;
          }
        }

        // 2. Shared Crosswalk & Stop-Line Exclusion List:
        //    - Every crosswalk & its stop line defines an exclusion zone of radius >= halfDepth + 3.8m (5.6m)
        //      plus oriented upstream pre-stop clearance (>= 1.6m before the 0.65m thick stop line).
        //    - yellow_solid: truncate 9.0m before crosswalks
        //    - white_dash: strictly clip any dash falling within 5.6m radius of crosswalk center OR
        //      within the stop line + 1.6m pre-stop buffer!
        //    - white_solid: do not cross through zebra stripes or stop lines
        const cws = cwBuckets.get(k);
        if (cws) {
          const exclRadSq = CROSSWALK_STOP_EXCLUSION_RADIUS * CROSSWALK_STOP_EXCLUSION_RADIUS;
          for (let ci = 0; ci < cws.length; ci++) {
            const cw = cws[ci];
            if (Math.abs(cw.y - markY) > 0.9) continue;
            const ddx = px - cw.x;
            const ddz = pz - cw.z;
            const distSq = ddx * ddx + ddz * ddz;
            const along = Math.abs(ddx * cw.ux + ddz * cw.uz);
            const across = Math.abs(-ddx * cw.uz + ddz * cw.ux);
            const halfSpan = cw.roadWidth * 0.5 + 0.9;

            if (tr.kind === 'yellow_solid') {
              if (along < 9.0 && across < halfSpan + 1.2) return true;
              if (distSq < 9.0 * 9.0) return true;
            } else if (tr.kind === 'white_dash') {
              // Shared circular exclusion around crosswalk center (radius = halfDepth + 3.8m = 5.6m)
              if (across < halfSpan + 1.0 && distSq < exclRadSq) {
                return true;
              }
              if (along < CROSSWALK_STOP_EXCLUSION_RADIUS && across < halfSpan + 0.8) {
                return true;
              }
              // Explicit stop-line upstream/downstream exclusion buffer around every StopLineSpec
              for (let si = 0; si < cw.stopLines.length; si++) {
                const sl = cw.stopLines[si];
                const sdx = px - sl.x;
                const sdz = pz - sl.z;
                const sFwdX = Math.sin(sl.yaw);
                const sFwdZ = Math.cos(sl.yaw);
                const sAlong = Math.abs(sdx * sFwdX + sdz * sFwdZ);
                const sAcross = Math.abs(-sdx * sFwdZ + sdz * sFwdX);
                if (
                  sAcross < sl.width * 0.5 + 0.95 &&
                  sAlong < STOP_LINE_DEPTH * 0.5 + DASH_STOP_CLEARANCE_BEFORE_STOP_LINE + 0.25
                ) {
                  return true;
                }
              }
              for (let ai = 0; ai < cw.approaches.length; ai++) {
                const app = cw.approaches[ai];
                const proj = ddx * app.dirX + ddz * app.dirZ;
                const lat = Math.abs(-ddx * app.dirZ + ddz * app.dirX);
                const stopCutDist =
                  app.stopDistFromCross +
                  STOP_LINE_DEPTH * 0.5 +
                  DASH_STOP_CLEARANCE_BEFORE_STOP_LINE +
                  0.25;
                if (
                  lat < halfSpan + 0.9 &&
                  proj > -stopCutDist &&
                  proj < CROSSWALK_STOP_EXCLUSION_RADIUS
                ) {
                  return true;
                }
              }
            } else {
              if (along < CROSSWALK_STRIPE_LENGTH * 0.5 + 0.55 && across < halfSpan) return true;
            }
          }
        }

        // 3. Do not overlap inside ANY other same-level crossing carriageway
        for (let oi = 0; oi < localOtherSegs.length; oi++) {
          const other = localOtherSegs[oi];
          const otherRoad = roads[other.roadIdx];
          const dot = Math.abs(ux * other.ux + uz * other.uz);

          // Exempt the paired parallel same-name opposite carriageway for shared median yellow lines
          if (
            tr.isPairedMedianYellow &&
            other.roadIdx === leftPartnerRoadIdx &&
            dot > 0.75
          ) {
            continue;
          }

          const isObliqueOrCross = dot < 0.9 || !road.n || !otherRoad.n || road.n !== otherRoad.n;
          const lim = other.halfWidth + (tr.isEdge ? (isObliqueOrCross ? 0.85 : 0.35) : (isObliqueOrCross ? 2.2 : 0.75));
          if (
            px < other.minX - lim ||
            px > other.maxX + lim ||
            pz < other.minZ - lim ||
            pz > other.maxZ + lim
          ) {
            continue;
          }
          const cp = closestPointOnSeg2D(px, pz, other.ax, other.az, other.bx, other.bz);
          if (cp.distSq >= lim * lim) continue;
          const otherY = other.ya + (other.yb - other.ya) * cp.t;
          if (Math.abs(otherY - py) > 0.85) continue;
          if (
            dot > 0.92 &&
            road.n &&
            otherRoad.n &&
            road.n === otherRoad.n &&
            (cp.t < 0.03 || cp.t > 0.97)
          ) {
            continue;
          }
          return true;
        }
        return false;
      };

      const stripVerticesHitTunnel = (
        ax0: number,
        ay0: number,
        az0: number,
        bx0: number,
        by0: number,
        bz0: number,
        kind: RoadMarkingStrip['kind']
      ): boolean => {
        if (road.isTunnel) return false;
        const minY = Math.min(ay0, by0);
        const maxY = Math.max(ay0, by0);
        const inBand =
          kind === 'yellow_solid'
            ? maxY > 0 && minY <= 8.5
            : maxY >= 0.2 && minY <= 8.5;
        if (!inBand) return false;
        for (const f of [0, 0.25, 0.5, 0.75, 1]) {
          if (tunExcl.contains(ax0 + (bx0 - ax0) * f, az0 + (bz0 - az0) * f)) {
            if (counters) counters.tunnelFiltered++;
            return true;
          }
        }
        return false;
      };

      for (const tr of tracks) {
        if (road.isTunnel && tr.kind === 'yellow_solid') continue;
        const ox = rightX * tr.offset;
        const oz = rightZ * tr.offset;

        if (!tr.dashed) {
          const steps = Math.max(2, Math.ceil(segLen / 1.2));
          let runStart = -1;
          for (let s = 0; s <= steps; s++) {
            const t = s / steps;
            const px = ax + dx * t + ox;
            const py = yA + (yB - yA) * t;
            const pz = az + dz * t + oz;
            const blocked = s === steps ? true : isClippedLocal(px, py, pz, tr);

            if (!blocked && runStart < 0) {
              runStart = t;
            } else if (blocked && runStart >= 0) {
              const tEnd = s === steps ? 1 : Math.max(runStart, (s - 1) / steps);
              if ((tEnd - runStart) * segLen >= 0.9) {
                const sax = ax + dx * runStart + ox;
                const say = yA + (yB - yA) * runStart + tr.yOffset;
                const saz = az + dz * runStart + oz;
                const sbx = ax + dx * tEnd + ox;
                const sby = yA + (yB - yA) * tEnd + tr.yOffset;
                const sbz = az + dz * tEnd + oz;
                if (!stripVerticesHitTunnel(sax, say, saz, sbx, sby, sbz, tr.kind)) {
                  strips.push({
                    kind: tr.kind,
                    ax: sax,
                    ay: say,
                    az: saz,
                    bx: sbx,
                    by: sby,
                    bz: sbz,
                    halfWidth: tr.halfWidth,
                    ux,
                    uz,
                    fromTunnelRoad: road.isTunnel,
                  });
                  if (tr.kind === 'yellow_solid' && counters) {
                    counters.doubleYellowStripCount++;
                  }
                }
              }
              runStart = -1;
            }
          }
        } else {
          const cycle = tr.dashLen + tr.gapLen;
          const firstCycleStart = Math.floor(distAccum / cycle) * cycle;
          for (
            let cStart = firstCycleStart;
            cStart < distAccum + segLen;
            cStart += cycle
          ) {
            const d0 = Math.max(0, cStart - distAccum);
            const d1 = Math.min(segLen, cStart + tr.dashLen - distAccum);
            if (d1 - d0 < 1.2) continue;
            const t0 = d0 / segLen;
            const t1 = d1 / segLen;
            let dashBlocked = false;
            // Dense 9-point sampling along each dash so NO dash edge can intrude into any stop-line/crosswalk exclusion zone
            for (const frac of [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1]) {
              const ts = t0 + (t1 - t0) * frac;
              if (
                isClippedLocal(
                  ax + dx * ts + ox,
                  yA + (yB - yA) * ts,
                  az + dz * ts + oz,
                  tr
                )
              ) {
                dashBlocked = true;
                break;
              }
            }
            if (dashBlocked) continue;
            const sax = ax + dx * t0 + ox;
            const say = yA + (yB - yA) * t0 + tr.yOffset;
            const saz = az + dz * t0 + oz;
            const sbx = ax + dx * t1 + ox;
            const sby = yA + (yB - yA) * t1 + tr.yOffset;
            const sbz = az + dz * t1 + oz;
            if (stripVerticesHitTunnel(sax, say, saz, sbx, sby, sbz, tr.kind)) continue;
            strips.push({
              kind: tr.kind,
              ax: sax,
              ay: say,
              az: saz,
              bx: sbx,
              by: sby,
              bz: sbz,
              halfWidth: tr.halfWidth,
              ux,
              uz,
              fromTunnelRoad: road.isTunnel,
            });
          }
        }
      }

      distAccum += segLen;
    }
  }

  if (counters) {
    counters.doubleYellowRoadCount = yellowRoadSet.size;
  }

  return strips;
}

// ---------------------------------------------------------------------------
// 4. Road Surface Directional Lane Arrows (~5.5m behind stop lines & one-way forks)
// ---------------------------------------------------------------------------
export function collectLaneArrows(
  map: CityMapData,
  intersections: RoadIntersection[],
  crosswalkGroups: CrosswalkGroupSpec[],
  roadIdx: RoadSpatialIndex,
  tunnelExcl?: TunnelExclusionIndex
): LaneArrowSpec[] {
  const arrows: LaneArrowSpec[] = [];
  const roads = map.roads;
  const tunExcl = tunnelExcl ?? getTunnelExclusionIndex(map);
  const interById = new Map<number, RoadIntersection>();
  for (const inter of intersections) interById.set(inter.id, inter);

  const tooClose = (x: number, z: number, minDist = 18.0): boolean => {
    const minSq = minDist * minDist;
    for (const a of arrows) {
      const dx = a.x - x;
      const dz = a.z - z;
      if (dx * dx + dz * dz < minSq) return true;
    }
    return false;
  };

  const analyzeTurnBranches = (
    inter: RoadIntersection | null,
    selfRoadIdx: number,
    fwdX: number,
    fwdZ: number
  ): { hasStraight: boolean; hasLeft: boolean; hasRight: boolean } => {
    if (!inter) return { hasStraight: true, hasLeft: false, hasRight: false };
    let hasStraight = false;
    let hasLeft = false;
    let hasRight = false;
    const rightX = -fwdZ;
    const rightZ = fwdX;

    for (const otherIdx of inter.roadIndices) {
      const r = roads[otherIdx];
      if (r.isBridge || r.isTunnel) continue;
      for (let i = 0; i < r.p.length - 1; i++) {
        const [ax, az] = r.p[i];
        const [bx, bz] = r.p[i + 1];
        const cp = closestPointOnSeg2D(inter.x, inter.z, ax, az, bx, bz);
        if (cp.distSq > (inter.radius + 5.0) ** 2) continue;
        const len = Math.hypot(bx - ax, bz - az);
        if (len < 0.5) continue;
        const ux = (bx - ax) / len;
        const uz = (bz - az) / len;

        const outDirs: Array<[number, number]> = [];
        if (r.o === 1) {
          if (cp.t < 0.85) outDirs.push([ux, uz]);
        } else if (r.o === -1) {
          if (cp.t > 0.15) outDirs.push([-ux, -uz]);
        } else {
          if (cp.t < 0.85) outDirs.push([ux, uz]);
          if (cp.t > 0.15) outDirs.push([-ux, -uz]);
        }
        for (const [ox, oz] of outDirs) {
          const dot = ox * fwdX + oz * fwdZ;
          const side = ox * rightX + oz * rightZ;
          if (dot > 0.65) {
            hasStraight = true;
          } else if (dot > -0.35 && otherIdx !== selfRoadIdx) {
            if (side < -0.35) hasLeft = true;
            if (side > 0.35) hasRight = true;
          }
        }
      }
    }
    if (!hasStraight && !hasLeft && !hasRight) hasStraight = true;
    return { hasStraight, hasLeft, hasRight };
  };

  const assignKinds = (
    laneCount: number,
    branches: { hasStraight: boolean; hasLeft: boolean; hasRight: boolean }
  ): LaneArrowKind[] => {
    const { hasStraight, hasLeft, hasRight } = branches;
    if (laneCount <= 1) {
      if (hasStraight && hasLeft && !hasRight) return ['straight_left'];
      if (hasStraight && hasRight && !hasLeft) return ['straight_right'];
      if (!hasStraight && hasLeft && !hasRight) return ['left'];
      if (!hasStraight && hasRight && !hasLeft) return ['right'];
      return ['straight'];
    }
    if (laneCount === 2) {
      const leftLane: LaneArrowKind = hasLeft
        ? hasStraight
          ? 'straight_left'
          : 'left'
        : 'straight';
      const rightLane: LaneArrowKind = hasRight
        ? hasStraight
          ? 'straight_right'
          : 'right'
        : 'straight';
      return [leftLane, rightLane];
    }
    const res: LaneArrowKind[] = [];
    for (let k = 0; k < laneCount; k++) {
      if (k === 0) {
        res.push(hasLeft ? (hasStraight ? 'straight_left' : 'left') : 'straight');
      } else if (k === laneCount - 1) {
        res.push(hasRight ? (hasStraight ? 'straight_right' : 'right') : 'straight');
      } else {
        res.push('straight');
      }
    }
    return res;
  };

  const tryPlaceArrowCluster = (
    rIdx: number,
    cx: number,
    cz: number,
    dirX: number,
    dirZ: number,
    laneOffsets: number[],
    inter: RoadIntersection | null
  ) => {
    const road = roads[rIdx];
    let bestY = road.yOffset;
    let bestDistSq = Infinity;
    let snappedX = cx;
    let snappedZ = cz;
    let snappedUx = dirX;
    let snappedUz = dirZ;
    for (let i = 0; i < road.p.length - 1; i++) {
      const [ax, az] = road.p[i];
      const [bx, bz] = road.p[i + 1];
      const cp = closestPointOnSeg2D(cx, cz, ax, az, bx, bz);
      if (cp.distSq < bestDistSq) {
        bestDistSq = cp.distSq;
        snappedX = cp.x;
        snappedZ = cp.z;
        bestY = sampleRoadSegmentY(road, i, cp.t);
        const len = Math.hypot(bx - ax, bz - az) || 1;
        const u0x = (bx - ax) / len;
        const u0z = (bz - az) / len;
        if (u0x * dirX + u0z * dirZ >= 0) {
          snappedUx = u0x;
          snappedUz = u0z;
        } else {
          snappedUx = -u0x;
          snappedUz = -u0z;
        }
      }
    }
    if (bestDistSq > 3.0 * 3.0) return;
    if (bestY < 7.2 && tunExcl.contains(snappedX, snappedZ)) return;

    for (const it of intersections) {
      if (Math.abs(it.y - bestY) > 0.9) continue;
      if (Math.hypot(snappedX - it.x, snappedZ - it.z) < it.stopRadius - 0.5) return;
    }
    for (const cw of crosswalkGroups) {
      if (Math.abs(cw.y - (bestY + 0.042)) > 0.9) continue;
      if (Math.hypot(snappedX - cw.x, snappedZ - cw.z) < 6.5) return;
    }
    if (tooClose(snappedX, snappedZ, 20.0)) return;
    if (pointInWater(snappedX, snappedZ, map.water)) return;

    const branches = analyzeTurnBranches(inter, rIdx, snappedUx, snappedUz);
    const kinds = assignKinds(laneOffsets.length, branches);
    const rightX = -snappedUz;
    const rightZ = snappedUx;
    const yaw = Math.atan2(-snappedUx, -snappedUz);

    for (let k = 0; k < laneOffsets.length; k++) {
      const off = laneOffsets[k];
      const ax = snappedX + rightX * off;
      const az = snappedZ + rightZ * off;
      if (bestY < 7.2 && tunExcl.contains(ax, az)) continue;
      const others = roadIdx.query(ax, az, 2.0);
      let overlapOther = false;
      for (const o of others) {
        if (o.roadIdx === rIdx) continue;
        const cp = closestPointOnSeg2D(ax, az, o.ax, o.az, o.bx, o.bz);
        const oY = o.ya + (o.yb - o.ya) * cp.t;
        if (Math.abs(oY - bestY) <= 0.85 && cp.distSq < (o.halfWidth + 0.5) ** 2) {
          overlapOther = true;
          break;
        }
      }
      if (overlapOther) continue;

      arrows.push({
        roadIdx: rIdx,
        x: ax,
        y: bestY + 0.044,
        z: az,
        dirX: snappedUx,
        dirZ: snappedUz,
        yaw,
        kind: kinds[k],
      });
    }
  };

  // A. ~5.5m upstream behind every crosswalk stop line
  for (const cw of crosswalkGroups) {
    for (const app of cw.approaches) {
      const backDist = app.stopDistFromCross + 5.5;
      const ax = cw.x - app.dirX * backDist;
      const az = cw.z - app.dirZ * backDist;
      const inter = app.intersectionId !== null ? interById.get(app.intersectionId) ?? null : null;
      tryPlaceArrowCluster(
        cw.roadIdx,
        ax,
        az,
        app.dirX,
        app.dirZ,
        app.laneOffsets,
        inter
      );
    }
  }

  // B. Mid-corridor one-way arterial arrows every ~125m for instant direction recognition
  for (let rIdx = 0; rIdx < roads.length; rIdx++) {
    const r = roads[rIdx];
    if (r.isTunnel || r.isRamp) continue;
    if (r.o !== 1 && r.o !== -1) continue;
    if (r.priority < 3 || r.width < 6.4) continue;
    const totalLen = getPolylineLength(r.p);
    if (totalLen < 95) continue;

    const offsets = getApproachingLaneOffsets(r);
    for (let d = 55; d < totalLen - 35; d += 125) {
      const s = samplePolylineAtDistance(r, d);
      if (!s) continue;
      const dirX = r.o === -1 ? -s.ux : s.ux;
      const dirZ = r.o === -1 ? -s.uz : s.uz;
      tryPlaceArrowCluster(rIdx, s.x, s.z, dirX, dirZ, offsets, null);
    }
  }

  return arrows;
}

// ---------------------------------------------------------------------------
// 5. Road Curbs (0.16m high, 0.42m wide granite edge) + Narrow Sidewalk Strips
//    Strictly excluded from tu===1 tunnel corridors!
// ---------------------------------------------------------------------------
export interface CurbAuditCounters {
  tunnelFiltered: number;
}

export function collectCurbAndSidewalkSegments(
  map: CityMapData,
  intersections: RoadIntersection[],
  roadIdx: RoadSpatialIndex,
  bldgIdx: BuildingSpatialIndex,
  tunnelExcl?: TunnelExclusionIndex,
  counters?: CurbAuditCounters
): CurbSidewalkSegment[] {
  const out: CurbSidewalkSegment[] = [];
  const roads = map.roads;
  const tunExcl = tunnelExcl ?? getTunnelExclusionIndex(map);

  const interMap = new Map<number, RoadIntersection[]>();
  for (const inter of intersections) {
    if (inter.isElevated || inter.isTunnel) continue;
    const pad = inter.radius + 3.5;
    const cMinX = Math.floor((inter.x - pad) / CELL_SIZE);
    const cMaxX = Math.floor((inter.x + pad) / CELL_SIZE);
    const cMinZ = Math.floor((inter.z - pad) / CELL_SIZE);
    const cMaxZ = Math.floor((inter.z + pad) / CELL_SIZE);
    for (let cx = cMinX; cx <= cMaxX; cx++) {
      for (let cz = cMinZ; cz <= cMaxZ; cz++) {
        const k = cellKey(cx, cz);
        let arr = interMap.get(k);
        if (!arr) {
          arr = [];
          interMap.set(k, arr);
        }
        arr.push(inter);
      }
    }
  }

  for (let rIdx = 0; rIdx < roads.length; rIdx++) {
    const r = roads[rIdx];
    if (r.isBridge || r.isTunnel || r.isRamp) continue;
    const hw = r.width * 0.5;
    const curbCenterDist = hw + 0.21; // aligns 0.42m granite curb flush with road edge

    for (let i = 0; i < r.p.length - 1; i++) {
      const [ax, az] = r.p[i];
      const [bx, bz] = r.p[i + 1];
      const dx = bx - ax;
      const dz = bz - az;
      const segLen = Math.hypot(dx, dz);
      if (segLen < 1.2) continue;
      const ux = dx / segLen;
      const uz = dz / segLen;
      const yA = sampleRoadSegmentY(r, i, 0);
      const yB = sampleRoadSegmentY(r, i, 1);

      const boxPad = hw + 3.2;
      const minX = Math.min(ax, bx) - boxPad;
      const maxX = Math.max(ax, bx) + boxPad;
      const minZ = Math.min(az, bz) - boxPad;
      const maxZ = Math.max(az, bz) + boxPad;
      const localRoads = roadIdx
        .queryBox(minX, maxX, minZ, maxZ)
        .filter((o) => {
          if (o.roadIdx === rIdx) return false;
          const or = roads[o.roadIdx];
          return !or.isBridge && !or.isTunnel;
        });
      const localBldgs = bldgIdx.queryBox(minX, maxX, minZ, maxZ);

      const isBlockedLocal = (px: number, py: number, pz: number): boolean => {
        if (pointInWater(px, pz, map.water)) return true;

        // Strictly forbid curbs or sidewalks from entering ANY tu===1 tunnel interior!
        if (tunExcl.contains(px, pz)) {
          if (counters) counters.tunnelFiltered++;
          return true;
        }

        const k = cellKey(Math.floor(px / CELL_SIZE), Math.floor(pz / CELL_SIZE));
        const inters = interMap.get(k);
        if (inters) {
          for (let ii = 0; ii < inters.length; ii++) {
            const inter = inters[ii];
            if (Math.abs(inter.y - py) > 0.9) continue;
            const lim = inter.radius + 1.4;
            if ((px - inter.x) ** 2 + (pz - inter.z) ** 2 < lim * lim) return true;
          }
        }

        for (let oi = 0; oi < localRoads.length; oi++) {
          const other = localRoads[oi];
          const lim = other.halfWidth + 0.55;
          if (
            px < other.minX - lim ||
            px > other.maxX + lim ||
            pz < other.minZ - lim ||
            pz > other.maxZ + lim
          ) {
            continue;
          }
          const cp = closestPointOnSeg2D(px, pz, other.ax, other.az, other.bx, other.bz);
          if (cp.distSq >= lim * lim) continue;
          const oY = other.ya + (other.yb - other.ya) * cp.t;
          if (Math.abs(oY - py) <= 0.9) return true;
        }

        if (localBldgs.length > 0 && isPointNearBuildings(px, pz, 0.25, localBldgs)) {
          return true;
        }
        return false;
      };

      const steps = Math.max(2, Math.ceil(segLen / 2.0));
      for (const side of [-1, 1] as const) {
        const outNx = -uz * side;
        const outNz = ux * side;
        let runStart = -1;

        for (let s = 0; s <= steps; s++) {
          const t = s / steps;
          const cx = ax + dx * t + outNx * curbCenterDist;
          const cy = yA + (yB - yA) * t;
          const cz = az + dz * t + outNz * curbCenterDist;
          const blocked = s === steps ? true : isBlockedLocal(cx, cy, cz);

          if (!blocked && runStart < 0) {
            runStart = t;
          } else if (blocked && runStart >= 0) {
            const tEnd = s === steps ? 1 : Math.max(runStart, (s - 0.5) / steps);
            if ((tEnd - runStart) * segLen >= 1.4) {
              const tMid = (runStart + tEnd) * 0.5;
              const checkSwAt = (tSample: number, extra: number) =>
                !isBlockedLocal(
                  ax + dx * tSample + outNx * (hw + extra),
                  yA + (yB - yA) * tSample,
                  az + dz * tSample + outNz * (hw + extra)
                );
              const swClear =
                checkSwAt(runStart, 0.7) &&
                checkSwAt(tMid, 0.7) &&
                checkSwAt(tEnd, 0.7) &&
                checkSwAt(runStart, 1.3) &&
                checkSwAt(tMid, 1.3) &&
                checkSwAt(tEnd, 1.3) &&
                checkSwAt(runStart, 1.95) &&
                checkSwAt(tMid, 1.95) &&
                checkSwAt(tEnd, 1.95);
              out.push({
                roadIdx: rIdx,
                side,
                ax: ax + dx * runStart + outNx * curbCenterDist,
                ay: yA + (yB - yA) * runStart,
                az: az + dz * runStart + outNz * curbCenterDist,
                bx: ax + dx * tEnd + outNx * curbCenterDist,
                by: yA + (yB - yA) * tEnd,
                bz: az + dz * tEnd + outNz * curbCenterDist,
                ux,
                uz,
                outNx,
                outNz,
                includeSidewalk: swClear,
              });
            }
            runStart = -1;
          }
        }
      }
    }
  }

  return out;
}

// ---------------------------------------------------------------------------
// 5B. Safe Sidewalk Traffic Signal Poles (NEVER inside lanes or tu===1 tunnels!)
// ---------------------------------------------------------------------------
export function collectTrafficSignalPoles(
  map: CityMapData,
  roadIdx: RoadSpatialIndex,
  bldgIdx: BuildingSpatialIndex,
  tunnelExcl?: TunnelExclusionIndex
): TrafficSignalPoleSpec[] {
  const poles: TrafficSignalPoleSpec[] = [];
  const roads = map.roads;
  const tunExcl = tunnelExcl ?? getTunnelExclusionIndex(map);

  const isSignalSpotValid = (px: number, pz: number, armTipX: number, armTipZ: number): boolean => {
    if (pointInWater(px, pz, map.water)) return false;
    if (bldgIdx.isInsideOrNear(px, pz, 0.55)) return false;
    if (tunExcl.contains(px, pz) || tunExcl.contains(armTipX, armTipZ)) return false;

    const near = roadIdx.query(px, pz, 4.5);
    for (const seg of near) {
      const cp = closestPointOnSeg2D(px, pz, seg.ax, seg.az, seg.bx, seg.bz);
      const segY = seg.ya + (seg.yb - seg.ya) * cp.t;
      if (segY > 7.0) continue;
      const req = seg.halfWidth + 1.25;
      if (cp.distSq < req * req) return false;
    }
    return true;
  };

  for (let signalIdx = 0; signalIdx < map.signals.length; signalIdx++) {
    const [sx, sz] = map.signals[signalIdx];

    // Never place signal poles inside or over any tu===1 tunnel corridor!
    if (tunExcl.contains(sx, sz)) continue;

    // Locate closest open-air surface road so we push pole strictly onto its outer sidewalk (>= hw + 1.8m)
    const nearSegs = roadIdx.query(sx, sz, 20);
    let bestSeg: RoadSegEntry | null = null;
    let bestCp: { x: number; z: number; t: number; distSq: number } | null = null;
    for (const seg of nearSegs) {
      const r = roads[seg.roadIdx];
      if (r.isBridge || r.isTunnel || r.isRamp) continue;
      const cp = closestPointOnSeg2D(sx, sz, seg.ax, seg.az, seg.bx, seg.bz);
      if (!bestCp || cp.distSq < bestCp.distSq) {
        bestSeg = seg;
        bestCp = cp;
      }
    }
    if (!bestSeg || !bestCp || bestCp.distSq > 20 * 20) continue;

    const r = roads[bestSeg.roadIdx];
    const fwdX = r.o === -1 ? -bestSeg.ux : bestSeg.ux;
    const fwdZ = r.o === -1 ? -bestSeg.uz : bestSeg.uz;
    const rightX = -fwdZ;
    const rightZ = fwdX;

    let placed = false;
    for (const side of [1, -1] as const) {
      if (placed) break;
      const outNx = rightX * side;
      const outNz = rightZ * side;
      for (const extra of [1.8, 2.2, 2.65]) {
        const dist = bestSeg.halfWidth + extra;
        const px = bestCp.x + outNx * dist;
        const pz = bestCp.z + outNz * dist;
        const armTipX = px - outNx * 3.0;
        const armTipZ = pz - outNz * 3.0;
        if (isSignalSpotValid(px, pz, armTipX, armTipZ)) {
          // Local -X cantilever arm rotates to (-cos(yaw), sin(yaw)) -> align with (-outNx, -outNz) inward!
          const yaw = Math.atan2(-outNz, outNx);
          poles.push({
            signalIdx,
            x: px,
            y: 0,
            z: pz,
            yaw,
          });
          placed = true;
          break;
        }
      }
    }
  }

  return poles;
}

// ---------------------------------------------------------------------------
// 6. Riverbank Floodwall + Guardrail Segments (ALL water polygons + holes,
//    water-facing normal strictly determined via pointInWater(mid + n * 2.5m))
// ---------------------------------------------------------------------------
export function collectRiverbankSegments(
  map: CityMapData,
  roadIdx: RoadSpatialIndex,
  bldgIdx: BuildingSpatialIndex
): RiverbankSegmentSpec[] {
  const out: RiverbankSegmentSpec[] = [];
  if (map.water.length === 0) return out;
  // Only skip segments hugging the ±1750m outer map clip boundary
  const CLIP_LIM = Math.max(1735, map.envHalfSize - 15);

  const processRing = (ring: Vec2Tuple[], waterPolyIdx: number, isHole: boolean) => {
    for (let i = 0; i < ring.length; i++) {
      const [ax, az] = ring[i];
      const [bx, bz] = ring[(i + 1) % ring.length];
      if (
        (Math.abs(ax) >= CLIP_LIM && Math.abs(bx) >= CLIP_LIM) ||
        (Math.abs(az) >= CLIP_LIM && Math.abs(bz) >= CLIP_LIM)
      ) {
        continue;
      }
      const dx = bx - ax;
      const dz = bz - az;
      const len = Math.hypot(dx, dz);
      if (len < 0.35) continue;
      const ux = dx / len;
      const uz = dz / len;
      const mx = (ax + bx) * 0.5;
      const mz = (az + bz) * 0.5;

      // Never guess CW/CCW: explicitly test pointInWater(mid + n * 2.5m)!
      let waterNx = -uz;
      let waterNz = ux;
      let posInWater = pointInWater(mx + waterNx * 2.5, mz + waterNz * 2.5, map.water);
      let negInWater = pointInWater(mx - waterNx * 2.5, mz - waterNz * 2.5, map.water);

      // Fallback for narrow ponds (< 5m across) where 2.5m overshoots the far edge
      if (!posInWater && !negInWater) {
        posInWater = pointInWater(mx + waterNx * 0.75, mz + waterNz * 0.75, map.water);
        negInWater = pointInWater(mx - waterNx * 0.75, mz - waterNz * 0.75, map.water);
      }

      if (posInWater && negInWater) {
        // Internal shared seam between adjacent water polygons (e.g. Jialing/Yangtze confluence)
        continue;
      }
      if (!posInWater && negInWater) {
        // Flip normal so (waterNx, waterNz) strictly points OUTWARD into river water!
        waterNx = -waterNx;
        waterNz = -waterNz;
      } else if (!posInWater && !negInWater) {
        // Degenerate zero-area sliver
        continue;
      }

      const inNx = -waterNx;
      const inNz = -waterNz;

      const gx = mx + inNx * 0.35;
      const gz = mz + inNz * 0.35;
      let blocked = bldgIdx.isInsideOrNear(gx, gz, 0.35);
      if (!blocked) {
        const nearRoads = roadIdx.query(gx, gz, 1.4);
        for (const s of nearRoads) {
          const cp = closestPointOnSeg2D(gx, gz, s.ax, s.az, s.bx, s.bz);
          const sY = s.ya + (s.yb - s.ya) * cp.t;
          if (sY < 1.3 && cp.distSq < (s.halfWidth + 0.45) ** 2) {
            blocked = true;
            break;
          }
        }
      }

      out.push({
        ax,
        az,
        bx,
        bz,
        ux,
        uz,
        waterNx,
        waterNz,
        inNx,
        inNz,
        length: len,
        hasGuardrail: !blocked,
        waterPolyIdx,
        isHole,
      });
    }
  };

  for (let wi = 0; wi < map.water.length; wi++) {
    const w = map.water[wi];
    processRing(w.p, wi, false);
    for (const hole of w.h) {
      if (hole.length >= 3) processRing(hole, wi, true);
    }
  }

  return out;
}

// ---------------------------------------------------------------------------
// 7. Signage Planner: Destination Gantries, Speed Limit Signs, Street Name Signs
// ---------------------------------------------------------------------------
export const MIN_PILLAR_CURB_CLEARANCE = 1.25; // strictly >= 1.2m outside EVERY road edge
export const MIN_GANTRY_CLEAR_HEIGHT = 6.75; // strictly >= 6.5m vertical clearance

/** Every signboard (gantry or street sign) MUST contain >= 1 real non-empty Chinese character. */
export function hasValidChineseSignText(text: string | undefined | null): boolean {
  return Boolean(text && /[\u4e00-\u9fff]/.test(text.trim()));
}

function inferChongqingDistrict(x: number, z: number): '渝中區' | '江北區' | '南岸區' {
  if (z < -980 && x < 700) return '江北區';
  if (x > 950 && z > 150) return '南岸區';
  return '渝中區';
}

function createPoleSafetyChecker(
  map: CityMapData,
  roadIdx: RoadSpatialIndex,
  bldgIdx: BuildingSpatialIndex,
  tunnelExcl?: TunnelExclusionIndex
) {
  const tunnelNet = getMapTunnelNetwork(map);
  const tunExcl = tunnelExcl ?? getTunnelExclusionIndex(map);
  const mapBound = Math.max(200, map.halfSize - 18);

  return (
    px: number,
    pz: number,
    baseY: number,
    poleHeight: number,
    minClearance = MIN_PILLAR_CURB_CLEARANCE
  ): boolean => {
    if (Math.abs(px) > mapBound || Math.abs(pz) > mapBound) return false;
    if (pointInWater(px, pz, map.water)) return false;
    if (bldgIdx.isInsideOrNear(px, pz, 0.55)) return false;
    if (isPointInsideTunnel(map.roads, px, pz, 0.24, tunnelNet)) return false;
    if (baseY < 8.5 && tunExcl.contains(px, pz)) return false;

    const nearSegs = roadIdx.query(px, pz, minClearance + 2.5);
    for (const seg of nearSegs) {
      const road = map.roads[seg.roadIdx];
      const cp = closestPointOnSeg2D(px, pz, seg.ax, seg.az, seg.bx, seg.bz);
      const segY = seg.ya + (seg.yb - seg.ya) * cp.t;

      if (road.isTunnel && baseY < 8.5) {
        const tHw = getTunnelInnerHalfWidth(road) + 1.1;
        if (cp.distSq < tHw * tHw) return false;
      }

      if (segY > baseY - 2.0 && segY < baseY + poleHeight + 1.0) {
        const reqDist = seg.halfWidth + minClearance;
        if (cp.distSq < reqDist * reqDist) return false;
      }
    }
    return true;
  };
}

export function auditSignagePillarClearance(
  map: CityMapData,
  signage: Pick<RoadDetailsPlan, 'gantries' | 'speedSigns' | 'streetNameSigns'>
): {
  totalPillarsChecked: number;
  violations: Array<{ kind: string; x: number; z: number; minEdgeClearance: number; roadName: string }>;
  minObservedEdgeClearance: number;
  minGantryClearHeight: number;
} {
  const roadIdx = new RoadSpatialIndex(map.roads);
  const violations: Array<{
    kind: string;
    x: number;
    z: number;
    minEdgeClearance: number;
    roadName: string;
  }> = [];
  let totalPillarsChecked = 0;
  let minObservedEdgeClearance = Infinity;
  let minGantryClearHeight = Infinity;

  const checkPole = (
    kind: string,
    px: number,
    pz: number,
    baseY: number,
    poleHeight: number
  ) => {
    totalPillarsChecked++;
    let bestClear = Infinity;
    let closestRoadName = '';
    const near = roadIdx.query(px, pz, 8.0);
    for (const seg of near) {
      const cp = closestPointOnSeg2D(px, pz, seg.ax, seg.az, seg.bx, seg.bz);
      const segY = seg.ya + (seg.yb - seg.ya) * cp.t;
      if (segY <= baseY - 2.0 || segY >= baseY + poleHeight + 1.0) continue;
      const edgeClear = Math.sqrt(cp.distSq) - seg.halfWidth;
      if (edgeClear < bestClear) {
        bestClear = edgeClear;
        closestRoadName = map.roads[seg.roadIdx].n || `#${seg.roadIdx}`;
      }
    }
    if (bestClear < minObservedEdgeClearance) minObservedEdgeClearance = bestClear;
    if (bestClear < 1.2) {
      violations.push({
        kind,
        x: px,
        z: pz,
        minEdgeClearance: bestClear,
        roadName: closestRoadName,
      });
    }
  };

  for (const g of signage.gantries) {
    if (g.clearHeight < minGantryClearHeight) minGantryClearHeight = g.clearHeight;
    for (const p of g.pillars) {
      const topHeight = g.y + g.clearHeight + 2.5 - p.baseY;
      checkPole(`gantry:${g.id}`, p.x, p.z, p.baseY, topHeight);
    }
  }
  for (const s of signage.speedSigns) {
    const topY = (s.signY ?? s.y + 3.05) + 0.75;
    checkPole(`speed:${s.limit}`, s.x, s.z, s.y, Math.max(3.8, topY - s.y));
  }
  for (const n of signage.streetNameSigns) {
    checkPole(`street:${n.streetName}`, n.x, n.z, n.y, 3.3);
  }

  return {
    totalPillarsChecked,
    violations,
    minObservedEdgeClearance,
    minGantryClearHeight,
  };
}

export interface SignageAuditCounters {
  bridgeheadGantryCount: number;
  bridgeheadSpeedSignCount: number;
}

export function collectRoadSignage(
  map: CityMapData,
  intersections: RoadIntersection[],
  roadIdx: RoadSpatialIndex,
  bldgIdx: BuildingSpatialIndex,
  tunnelExcl?: TunnelExclusionIndex,
  counters?: SignageAuditCounters
): {
  gantries: DestinationGantrySpec[];
  speedSigns: SpeedLimitSignSpec[];
  streetNameSigns: StreetNameSignSpec[];
} {
  const roads = map.roads;
  const tunExcl = tunnelExcl ?? getTunnelExclusionIndex(map);
  const isPoleSafe = createPoleSafetyChecker(map, roadIdx, bldgIdx, tunExcl);
  const tunnelNet = getMapTunnelNetwork(map);

  const gantries: DestinationGantrySpec[] = [];
  const speedSigns: SpeedLimitSignSpec[] = [];
  const streetNameSigns: StreetNameSignSpec[] = [];

  /**
   * Returns true if a candidate pillar at (px, pz) lies inside a narrow median strip
   * between selfRoad and another roughly parallel carriageway on the same vertical level.
   * Forbids placing signboard poles in narrow central dividers (南濱路, 北濱一路, bridge medians, etc.).
   */
  const isInNarrowMedian = (
    px: number,
    pz: number,
    fwdX: number,
    fwdZ: number,
    selfRoadIdx: number,
    roadY: number,
    pillarHeight: number
  ): boolean => {
    const near = roadIdx.query(px, pz, 9.5);
    for (const seg of near) {
      if (seg.roadIdx === selfRoadIdx) continue;
      const otherRoad = roads[seg.roadIdx];
      if (otherRoad.isTunnel) continue;
      const cp = closestPointOnSeg2D(px, pz, seg.ax, seg.az, seg.bx, seg.bz);
      const segY = seg.ya + (seg.yb - seg.ya) * cp.t;
      if (segY < roadY - 2.2 || segY > roadY + pillarHeight) continue;
      const parallelDot = Math.abs(seg.ux * fwdX + seg.uz * fwdZ);
      if (parallelDot < 0.65) continue;
      const edgeDist = Math.sqrt(cp.distSq) - seg.halfWidth;
      // Within 6.5m of another parallel carriageway edge => sandwiched in a narrow median!
      if (edgeDist < 6.5) return true;
    }
    return false;
  };

  const tryPlaceGantryOnRoad = (
    id: string,
    rIdx: number,
    targetDistAlong: number,
    theme: 'blue' | 'green',
    lines: DestinationSignLine[],
    subtitle?: string,
    reverseTravelDir = false,
    opts?: {
      minSpacing?: number;
      allowLeftFallback?: boolean;
      allowNearXinyiRamp?: boolean;
      rearSign?: {
        theme: 'blue' | 'green';
        lines: DestinationSignLine[];
        subtitle?: string;
      };
    }
  ): boolean => {
    // Strictly forbid blank signboards: require >= 1 line with real non-empty Chinese text!
    const validLines = lines.filter((l) => hasValidChineseSignText(l.label));
    if (validLines.length === 0) return false;
    const validRearLines = opts?.rearSign?.lines.filter((l) => hasValidChineseSignText(l.label)) ?? [];
    const rearSign =
      opts?.rearSign && validRearLines.length > 0
        ? {
            theme: opts.rearSign.theme,
            lines: validRearLines,
            subtitle: opts.rearSign.subtitle,
          }
        : undefined;

    const road = roads[rIdx];
    if (!road || road.isTunnel || road.p.length < 2) return false;
    const totalLen = getPolylineLength(road.p);
    if (totalLen < 22) return false;

    const hw = road.width * 0.5;
    const clearHeight = MIN_GANTRY_CLEAR_HEIGHT;
    const minSpacing = opts?.minSpacing ?? 48;
    const allowLeftFallback = opts?.allowLeftFallback ?? true;

    const shiftOffsets = [0, -6, 6, -13, 13, -21, 21, -30, 30];
    for (const shift of shiftOffsets) {
      const d = Math.max(8, Math.min(totalLen - 8, targetDistAlong + shift));
      const s = samplePolylineAtDistance(road, d);
      if (!s) continue;
      if (pointInWater(s.x, s.z, map.water)) continue;
      if (tunExcl.contains(s.x, s.z)) continue;
      // Keep Preset [4] 信義匝道 sightline clear of unrelated back-facing frames
      if (
        !opts?.allowNearXinyiRamp &&
        s.x > 685 &&
        s.x < 840 &&
        s.z > -895 &&
        s.z < -745
      ) {
        continue;
      }
      if (gantries.some((g) => Math.hypot(g.x - s.x, g.z - s.z) < minSpacing)) continue;
      if (
        intersections.some(
          (it) =>
            Math.abs(it.y - s.y) < 1.0 &&
            Math.hypot(it.x - s.x, it.z - s.z) < it.radius + 7
        )
      ) {
        continue;
      }

      const fwdX = reverseTravelDir || road.o === -1 ? -s.ux : s.ux;
      const fwdZ = reverseTravelDir || road.o === -1 ? -s.uz : s.uz;
      const rightX = -fwdZ;
      const rightZ = fwdX;
      const yaw = Math.atan2(-fwdX, -fwdZ);
      // Pillars ALWAYS anchor firmly at ground level y = 0 up to s.y + clearHeight + 2.4
      const pillarTotalH = s.y + clearHeight + 2.4;

      const findSafeOuterSideOffset = (side: -1 | 1): { x: number; z: number } | null => {
        const extras = road.isBridge
          ? [1.6, 2.1, 2.7, 3.4, 4.3, 5.2]
          : [1.6, 2.05, 2.6, 3.25, 4.0];
        for (const extra of extras) {
          const dist = hw + extra;
          const px = s.x + rightX * dist * side;
          const pz = s.z + rightZ * dist * side;
          if (!isPoleSafe(px, pz, 0, pillarTotalH, MIN_PILLAR_CURB_CLEARANCE)) continue;
          if (isInNarrowMedian(px, pz, fwdX, fwdZ, rIdx, s.y, pillarTotalH)) continue;
          return { x: px, z: pz };
        }
        return null;
      };

      // ALWAYS prioritize right-side outer sidewalk single-pillar L-cantilever!
      // Never place pillars inside narrow central dividers.
      const rightPillar = findSafeOuterSideOffset(1);
      if (rightPillar) {
        gantries.push({
          id,
          roadIdx: rIdx,
          x: s.x,
          y: s.y,
          z: s.z,
          fwdX,
          fwdZ,
          yaw,
          roadWidth: road.width,
          structure: 'cantilever',
          cantileverSide: 1,
          pillars: [{ x: rightPillar.x, z: rightPillar.z, baseY: 0 }],
          clearHeight,
          theme,
          lines: validLines,
          subtitle,
          rearSign,
        });
        return true;
      }

      if (allowLeftFallback) {
        const leftPillar = findSafeOuterSideOffset(-1);
        if (leftPillar) {
          gantries.push({
            id,
            roadIdx: rIdx,
            x: s.x,
            y: s.y,
            z: s.z,
            fwdX,
            fwdZ,
            yaw,
            roadWidth: road.width,
            structure: 'cantilever',
            cantileverSide: -1,
            pillars: [{ x: leftPillar.x, z: leftPillar.z, baseY: 0 }],
            clearHeight,
            theme,
            lines: validLines,
            subtitle,
            rearSign,
          });
          return true;
        }
      }
    }
    return false;
  };

  /**
   * Place a red-ring speed limit sign (e.g. 60) on dry land beside a bridgehead or elevated
   * bridge approach (s.y up to 4.5m). Grounded at baseY = 0 with sign face raised to s.y + 3.05m.
   */
  const tryPlaceBridgeheadSpeedSign = (
    rIdx: number,
    targetDistAlong: number,
    limit: 60 | 50 | 40 = 60,
    reverseTravelDir = false
  ): boolean => {
    const road = roads[rIdx];
    if (!road || road.isTunnel || road.p.length < 2) return false;
    const totalLen = getPolylineLength(road.p);
    if (totalLen < 20) return false;

    const hw = road.width * 0.5;
    for (const shift of [0, -6, 6, -12, 12, -20, 20, -28, 28]) {
      const d = Math.max(6, Math.min(totalLen - 6, targetDistAlong + shift));
      const s = samplePolylineAtDistance(road, d);
      if (!s || s.y > 4.6) continue;
      if (pointInWater(s.x, s.z, map.water)) continue;
      if (speedSigns.some((p) => Math.hypot(p.x - s.x, p.z - s.z) < 20)) continue;

      const fwdX = reverseTravelDir || road.o === -1 ? -s.ux : s.ux;
      const fwdZ = reverseTravelDir || road.o === -1 ? -s.uz : s.uz;
      const rightX = -fwdZ;
      const rightZ = fwdX;
      const yaw = Math.atan2(-fwdX, -fwdZ);
      const signY = s.y + 3.05;
      const poleHeight = signY + 0.75;

      for (const side of [1, -1] as const) {
        for (const extra of [1.5, 2.0, 2.6, 3.4, 4.4, 5.2]) {
          const px = s.x + rightX * (hw + extra) * side;
          const pz = s.z + rightZ * (hw + extra) * side;
          if (!isPoleSafe(px, pz, 0, poleHeight, MIN_PILLAR_CURB_CLEARANCE)) continue;
          if (isInNarrowMedian(px, pz, fwdX, fwdZ, rIdx, s.y, poleHeight)) continue;
          // Avoid colliding directly with a gantry pillar
          if (
            gantries.some((g) =>
              g.pillars.some((gp) => Math.hypot(gp.x - px, gp.z - pz) < 2.2)
            )
          ) {
            continue;
          }
          speedSigns.push({
            roadIdx: rIdx,
            x: px,
            y: 0,
            z: pz,
            signY,
            yaw,
            limit,
          });
          return true;
        }
      }
    }
    return false;
  };

  const findRoadMatches = (
    keyword: string,
    opts?: {
      preferSurface?: boolean;
      preferBridge?: boolean;
      minLen?: number;
      dirFilter?: (ux: number, uz: number, p0: Vec2Tuple, pEnd: Vec2Tuple) => boolean;
    }
  ): Array<{ idx: number; road: NormalizedRoad; len: number }> => {
    const out: Array<{ idx: number; road: NormalizedRoad; len: number }> = [];
    for (let i = 0; i < roads.length; i++) {
      const r = roads[i];
      if (r.isTunnel || !r.n.includes(keyword)) continue;
      if (opts?.preferSurface && r.isBridge) continue;
      if (opts?.preferBridge && !r.isBridge) continue;
      const len = getPolylineLength(r.p);
      if (len < (opts?.minLen ?? 40)) continue;
      const p0 = r.p[0];
      const pEnd = r.p[r.p.length - 1];
      const dx = pEnd[0] - p0[0];
      const dz = pEnd[1] - p0[1];
      const d = Math.hypot(dx, dz) || 1;
      if (opts?.dirFilter && !opts.dirFilter(dx / d, dz / d, p0, pEnd)) continue;
      out.push({ idx: i, road: r, len });
    }
    out.sort((a, b) => b.len - a.len);
    return out;
  };

  // --- A0. Explicit Bridgehead Signage for [1] 千廝門大橋 & [2] 黃花園大橋 (South & North Ends + 60 Speed) ---
  let bridgeheadGantryCount = 0;
  let bridgeheadSpeedSignCount = 0;

  // [1] 千廝門大橋 Northbound (R210: south bridgehead approach & north bridgehead exit in 江北嘴)
  const qsmNorthbound = findRoadMatches('千厮门大桥', {
    preferBridge: true,
    minLen: 200,
    dirFilter: (_ux, uz) => uz < -0.3,
  });
  if (qsmNorthbound[0]) {
    const m = qsmNorthbound[0];
    // South bridgehead right before crossing Jialing River (dry land d≈75) -> green destination + 60
    if (
      tryPlaceGantryOnRoad(
        'gantry-qiansimen-bridgehead-south',
        m.idx,
        75,
        'green',
        [
          { arrow: '↑', label: '千廝門大橋 / 江北嘴' },
          { arrow: '↗', label: '重慶大劇院 / 北濱一路' },
        ],
        '跨江大橋 · 限速60',
        false,
        { minSpacing: 34, allowLeftFallback: false }
      )
    ) {
      bridgeheadGantryCount++;
    }
    if (tryPlaceBridgeheadSpeedSign(m.idx, 72, 60)) {
      bridgeheadSpeedSignCount++;
    }
    // North bank bridgehead (ahead of Preset [1] northbound drivers landing in 江北嘴) -> clear blue destination + 60
    if (
      tryPlaceGantryOnRoad(
        'gantry-qiansimen-bridgehead-north-exit',
        m.idx,
        Math.min(m.len - 25, 845),
        'blue',
        [
          { arrow: '↑', label: '江北嘴 / 重慶大劇院' },
          { arrow: '↗', label: '北濱一路 / 金沙門路' },
        ],
        '千廝門大橋北端',
        false,
        { minSpacing: 24, allowLeftFallback: false }
      )
    ) {
      bridgeheadGantryCount++;
    }
    if (tryPlaceBridgeheadSpeedSign(m.idx, Math.min(m.len - 25, 860), 60)) {
      bridgeheadSpeedSignCount++;
    }
  }

  // [1] 千廝門大橋 Southbound (R131: north bridgehead heading south into 渝中 / 解放碑 + south exit)
  const qsmSouthbound = findRoadMatches('千厮门大桥', {
    preferBridge: true,
    minLen: 200,
    dirFilter: (_ux, uz) => uz > 0.3,
  });
  if (qsmSouthbound[0]) {
    const m = qsmSouthbound[0];
    if (
      tryPlaceGantryOnRoad(
        'gantry-qiansimen-bridgehead-north',
        m.idx,
        60,
        'green',
        [
          { arrow: '↑', label: '千廝門大橋 / 解放碑' },
          { arrow: '↗', label: '渝中 / 洪崖洞' },
        ],
        '跨江大橋 · 渝中方向',
        false,
        {
          minSpacing: 24,
          allowLeftFallback: false,
          rearSign: {
            theme: 'blue',
            lines: [
              { arrow: '↑', label: '江北嘴 / 重慶大劇院' },
              { arrow: '↗', label: '北濱一路 / 金沙門路' },
            ],
            subtitle: '江北嘴方向',
          },
        }
      )
    ) {
      bridgeheadGantryCount++;
    }
    if (tryPlaceBridgeheadSpeedSign(m.idx, 48, 60)) {
      bridgeheadSpeedSignCount++;
    }
    if (tryPlaceBridgeheadSpeedSign(m.idx, Math.min(m.len - 12, 820), 60)) {
      bridgeheadSpeedSignCount++;
    }
  }

  // [2] 黃花園大橋 South Bridgehead Approach (R477 northbound dry approach)
  const hhySouthApproach = findRoadMatches('黄花园大桥', {
    preferBridge: true,
    minLen: 100,
    dirFilter: (_ux, uz, p0) => uz < -0.3 && p0[1] > -550,
  });
  if (hhySouthApproach[0]) {
    const m = hhySouthApproach[0];
    if (
      tryPlaceGantryOnRoad(
        'gantry-huanghuayuan-bridgehead-south',
        m.idx,
        32,
        'green',
        [
          { arrow: '↑', label: '黃花園大橋 / 江北' },
          { arrow: '↗', label: '北濱一路 / 江北嘴' },
        ],
        '跨江大橋 · 限速60',
        false,
        {
          minSpacing: 34,
          allowLeftFallback: false,
          rearSign: {
            theme: 'blue',
            lines: [
              { arrow: '↑', label: '北區路 / 大溪溝' },
              { arrow: '↗', label: '臨江門 / 解放碑' },
            ],
            subtitle: '渝中方向',
          },
        }
      )
    ) {
      bridgeheadGantryCount++;
    }
    if (tryPlaceBridgeheadSpeedSign(m.idx, 18, 60)) {
      bridgeheadSpeedSignCount++;
    }
  }

  // [2] 黃花園大橋 Northbound Main Bridge North Bank (R2: visible directly ahead from Preset [2]!)
  const hhyNorthboundMain = findRoadMatches('黄花园大桥', {
    preferBridge: true,
    minLen: 400,
    dirFilter: (_ux, uz) => uz < -0.3,
  });
  if (hhyNorthboundMain[0]) {
    const m = hhyNorthboundMain[0];
    if (
      tryPlaceGantryOnRoad(
        'gantry-huanghuayuan-bridgehead-north-exit',
        m.idx,
        Math.min(m.len - 40, 650),
        'blue',
        [
          { arrow: '↑', label: '江北 / 北濱一路' },
          { arrow: '↗', label: '五簡路 / 江北嘴' },
        ],
        '黃花園大橋北端',
        false,
        {
          minSpacing: 36,
          rearSign: {
            theme: 'blue',
            lines: [
              { arrow: '↑', label: '黃花園大橋 / 大溪溝' },
              { arrow: '↗', label: '渝中 / 解放碑' },
            ],
            subtitle: '跨江大橋 · 渝中方向',
          },
        }
      )
    ) {
      bridgeheadGantryCount++;
    }
    if (tryPlaceBridgeheadSpeedSign(m.idx, Math.min(m.len - 30, 625), 60)) {
      bridgeheadSpeedSignCount++;
    }
  }

  // [2] 黃花園大橋 Southbound North Bridgehead (R0: dry north bank approaching bridge toward 渝中 / 大溪溝)
  const hhySouthboundMain = findRoadMatches('黄花园大桥', {
    preferBridge: true,
    minLen: 400,
    dirFilter: (_ux, uz) => uz > 0.3,
  });
  if (hhySouthboundMain[0]) {
    const m = hhySouthboundMain[0];
    if (
      tryPlaceGantryOnRoad(
        'gantry-huanghuayuan-bridgehead-north',
        m.idx,
        215,
        'green',
        [
          { arrow: '↑', label: '黃花園大橋 / 大溪溝' },
          { arrow: '↗', label: '渝中 / 解放碑' },
        ],
        '跨江大橋 · 渝中方向',
        false,
        {
          minSpacing: 36,
          rearSign: {
            theme: 'blue',
            lines: [
              { arrow: '↑', label: '江北 / 五里店' },
              { arrow: '↗', label: '北濱一路 / 江北嘴' },
            ],
            subtitle: '黃花園大橋北端',
          },
        }
      )
    ) {
      bridgeheadGantryCount++;
    }
    if (tryPlaceBridgeheadSpeedSign(m.idx, 190, 60)) {
      bridgeheadSpeedSignCount++;
    }
  }

  // [2] 黃花園大橋 Southbound South Exit (R478: dry south bank)
  const hhySouthExit = findRoadMatches('黄花园大桥', {
    preferBridge: true,
    minLen: 120,
    dirFilter: (_ux, uz, _p0, pEnd) => uz > 0.3 && pEnd[1] > -550,
  });
  if (hhySouthExit[0]) {
    const m = hhySouthExit[0];
    if (tryPlaceBridgeheadSpeedSign(m.idx, Math.min(m.len - 30, 120), 60)) {
      bridgeheadSpeedSignCount++;
    }
  }

  // --- A. Priority Signature Chongqing Destination Gantries ---

  // 1. 嘉陵江濱江路 eastbound (including right ahead of default spawn!) -> 千廝門大橋 / 江北嘴 & 朝天門
  const jlEast = findRoadMatches('嘉陵江滨江路', {
    preferSurface: true,
    minLen: 80,
    dirFilter: (ux) => ux > 0.3,
  });
  for (const m of jlEast) {
    const pEnd = m.road.p[m.road.p.length - 1];
    if (pEnd[0] > -200) {
      // Right ahead of default spawn (-98, -506) heading east!
      tryPlaceGantryOnRoad(
        `gantry-jl-east-spawn-${m.idx}`,
        m.idx,
        Math.max(40, m.len - 45),
        'blue',
        [
          { arrow: '↑', label: '朝天門 / 嘉陵江濱江路' },
          { arrow: '↗', label: '千廝門大橋 / 江北嘴' },
        ],
        '前方 45m 分流',
        false,
        {
          rearSign: {
            theme: 'blue',
            lines: [
              { arrow: '↑', label: '嘉陵江濱江路 / 黃花園大橋' },
              { arrow: '↖', label: '洪崖洞 / 臨江門' },
            ],
            subtitle: '渝中濱江幹道',
          },
        }
      );
    } else {
      tryPlaceGantryOnRoad(
        `gantry-jl-west-${m.idx}`,
        m.idx,
        m.len * 0.45,
        'green',
        [
          { arrow: '↑', label: '嘉陵江濱江路 / 洪崖洞' },
          { arrow: '↖', label: '黃花園大橋 / 江北嘴' },
        ],
        '渝中濱江幹道',
        false,
        {
          rearSign: {
            theme: 'blue',
            lines: [
              { arrow: '↑', label: '黃花園大橋 / 大溪溝' },
              { arrow: '↗', label: '北濱一路 / 江北' },
            ],
            subtitle: '嘉陵江濱江路',
          },
        }
      );
      tryPlaceGantryOnRoad(
        `gantry-jl-mid-${m.idx}`,
        m.idx,
        Math.max(50, m.len - 48),
        'blue',
        [
          { arrow: '↑', label: '洪崖洞 / 千廝門大橋' },
          { arrow: '↗', label: '解放碑 / 臨江門' },
        ],
        '前方 45m',
        false,
        {
          rearSign: {
            theme: 'blue',
            lines: [
              { arrow: '↑', label: '嘉陵江濱江路 / 黃花園大橋' },
              { arrow: '↖', label: '北區路 / 大溪溝' },
            ],
            subtitle: '渝中濱江幹道',
          },
        }
      );
    }
  }

  // 2. 嘉陵江濱江路 westbound -> 黃花園大橋 / 江北嘴
  const jlWest = findRoadMatches('嘉陵江滨江路', {
    preferSurface: true,
    minLen: 120,
    dirFilter: (ux) => ux < -0.3,
  });
  if (jlWest[0]) {
    tryPlaceGantryOnRoad(
      'gantry-jl-westbound',
      jlWest[0].idx,
      Math.min(jlWest[0].len - 45, 280),
      'green',
      [
        { arrow: '↑', label: '嘉陵江濱江路 / 黃花園大橋' },
        { arrow: '↗', label: '江北嘴 / 北濱一路' },
      ],
      '跨江橋引道',
      false,
      {
        rearSign: {
          theme: 'blue',
          lines: [
            { arrow: '↑', label: '洪崖洞 / 朝天門' },
            { arrow: '↗', label: '千廝門大橋 / 江北嘴' },
          ],
          subtitle: '嘉陵江濱江路',
        },
      }
    );
  }

  // 3. Surface approach feeding directly into 千廝門大橋 northbound (around (350, -540))
  const qsmFeedCands = roadIdx
    .query(360, -505, 85)
    .filter((s) => {
      const r = roads[s.roadIdx];
      return !r.isBridge && !r.isTunnel && s.uz < -0.35 && r.width >= 7.0;
    });
  for (const seg of qsmFeedCands) {
    const r = roads[seg.roadIdx];
    const len = getPolylineLength(r.p);
    if (len < 60) continue;
    if (
      tryPlaceGantryOnRoad(
        `gantry-qiansimen-approach-${seg.roadIdx}`,
        seg.roadIdx,
        Math.max(30, len - 45),
        'green',
        [
          { arrow: '↑', label: '千廝門大橋 / 江北嘴' },
          { arrow: '↗', label: '朝天門 / 嘉陵江濱江路' },
        ],
        '前方 45m 上橋',
        false,
        {
          rearSign: {
            theme: 'blue',
            lines: [
              { arrow: '↑', label: '滄白路 / 解放碑' },
              { arrow: '↖', label: '洪崖洞 / 臨江門' },
            ],
            subtitle: '渝中核心區',
          },
        }
      )
    ) {
      break;
    }
  }

  // 4. 黃花園大橋 surface approaches (五縱線 / 北區路 feeding straight onto 黃花園大橋!)
  const wuzongNearHhy = findRoadMatches('五纵线', {
    preferSurface: true,
    minLen: 45,
    dirFilter: (_ux, uz, p0) => uz < -0.3 && p0[1] < -200,
  });
  if (wuzongNearHhy[0]) {
    tryPlaceGantryOnRoad(
      'gantry-huanghuayuan-wuzong',
      wuzongNearHhy[0].idx,
      Math.max(18, wuzongNearHhy[0].len - 38),
      'green',
      [
        { arrow: '↑', label: '黃花園大橋 / 江北' },
        { arrow: '↗', label: '嘉陵江濱江路 / 洪崖洞' },
      ],
      '前方 40m 上橋',
      false,
      {
        rearSign: {
          theme: 'blue',
          lines: [
            { arrow: '↑', label: '五縱線 / 臨江門' },
            { arrow: '↖', label: '北區路 / 解放碑' },
          ],
          subtitle: '渝中方向',
        },
      }
    );
  }
  const beiquNearHhy = findRoadMatches('北区路', {
    preferSurface: true,
    minLen: 120,
    dirFilter: (ux, _uz, _p0, pEnd) => ux > 0.3 && pEnd[0] < -950,
  });
  if (beiquNearHhy[0]) {
    tryPlaceGantryOnRoad(
      'gantry-huanghuayuan-beiqu',
      beiquNearHhy[0].idx,
      Math.max(40, beiquNearHhy[0].len - 42),
      'green',
      [
        { arrow: '↑', label: '黃花園大橋 / 江北' },
        { arrow: '↗', label: '臨江門 / 解放碑' },
      ],
      '黃花園立交',
      false,
      {
        rearSign: {
          theme: 'blue',
          lines: [
            { arrow: '↑', label: '北區路 / 臨江門地下道' },
            { arrow: '↖', label: '大溪溝 / 解放碑' },
          ],
          subtitle: '北區路主幹道',
        },
      }
    );
  }

  // 5. 臨江門地下道 portal approach on 北區路 (dual-sided blue Chinese signboard: NEVER hollow slatted frame!)
  const ljmPortal = tunnelNet.portals.find((p) => p.name.includes('临江门地下道'));
  if (ljmPortal) {
    const approachX = ljmPortal.x + ljmPortal.outX * 36;
    const approachZ = ljmPortal.z + ljmPortal.outZ * 36;
    const nearSegs = roadIdx.query(approachX, approachZ, 30);
    let bestFeedIdx = -1;
    let bestFeedDist = Infinity;
    for (const seg of nearSegs) {
      const r = roads[seg.roadIdx];
      if (r.isTunnel || r.isBridge || r.width < 6.5) continue;
      const cp = closestPointOnSeg2D(approachX, approachZ, seg.ax, seg.az, seg.bx, seg.bz);
      if (cp.distSq < bestFeedDist) {
        bestFeedDist = cp.distSq;
        bestFeedIdx = seg.roadIdx;
      }
    }
    if (bestFeedIdx >= 0) {
      const feedRoad = roads[bestFeedIdx];
      const proj = projectPointAlongPolyline(feedRoad, approachX, approachZ);
      const targetD = Math.max(20, proj.distAlong - 12);
      tryPlaceGantryOnRoad(
        'gantry-linjiangmen-tunnel',
        bestFeedIdx,
        targetD,
        'blue',
        [
          { arrow: '↑', label: '臨江門地下道 / 解放碑環道' },
          { arrow: '↖', label: '臨江路 / 解放碑' },
        ],
        '隧道前方 40m',
        false,
        {
          rearSign: {
            theme: 'blue',
            lines: [
              { arrow: '↑', label: '北區路 / 黃花園大橋' },
              { arrow: '↗', label: '嘉陵江濱江路 / 洪崖洞' },
            ],
            subtitle: '北區路主幹道',
          },
        }
      );
    }
  }

  // 6. 解放碑 & 朝天門 core arterials (skip placing back-facing frame right beside 信義匝道!)
  const jfbApproaches: Array<{
    kw: string;
    id: string;
    lines: DestinationSignLine[];
    sub: string;
    rearLines: DestinationSignLine[];
    rearSub: string;
    dirFilter?: (ux: number, uz: number) => boolean;
  }> = [
    {
      kw: '临江路',
      id: 'gantry-jfb-linjiang',
      lines: [
        { arrow: '↑', label: '解放碑 / 洪崖洞' },
        { arrow: '↗', label: '千廝門大橋 / 江北嘴' },
      ],
      sub: '渝中核心區',
      rearLines: [
        { arrow: '↑', label: '臨江門 / 臨江路' },
        { arrow: '↖', label: '北區路 / 黃花園大橋' },
      ],
      rearSub: '臨江路主幹道',
      dirFilter: (ux) => ux > 0.2,
    },
    {
      kw: '新华路',
      id: 'gantry-jfb-xinhua-ne',
      lines: [
        { arrow: '↑', label: '朝天門 / 陝西路' },
        { arrow: '↖', label: '解放碑 / 民族路' },
      ],
      sub: '前方 45m 路口',
      rearLines: [
        { arrow: '↑', label: '新華路 / 解放碑' },
        { arrow: '↗', label: '較場口 / 長江濱江路' },
      ],
      rearSub: '新華路方向',
      dirFilter: (ux) => ux > 0.2,
    },
    {
      kw: '新华路',
      id: 'gantry-jfb-xinhua-sw',
      lines: [
        { arrow: '↑', label: '解放碑 / 較場口' },
        { arrow: '↖', label: '長江濱江路' },
      ],
      sub: '解放碑方向',
      rearLines: [
        { arrow: '↑', label: '新華路 / 朝天門' },
        { arrow: '↗', label: '東水門大橋 / 南濱路' },
      ],
      rearSub: '朝天門方向',
      dirFilter: (ux) => ux < -0.2,
    },
    {
      kw: '中华路',
      id: 'gantry-jfb-zhonghua',
      lines: [
        { arrow: '↑', label: '解放碑 / 臨江門' },
        { arrow: '↗', label: '臨江門地下道' },
      ],
      sub: '市中心環道',
      rearLines: [
        { arrow: '↑', label: '中華路 / 較場口' },
        { arrow: '↖', label: '民生路 / 解放碑' },
      ],
      rearSub: '中華路主幹道',
    },
    {
      kw: '民生路',
      id: 'gantry-jfb-minsheng',
      lines: [
        { arrow: '↑', label: '臨江門 / 解放碑' },
        { arrow: '↗', label: '臨江門地下道' },
      ],
      sub: '前方 40m',
      rearLines: [
        { arrow: '↑', label: '民生路 / 北區路' },
        { arrow: '↖', label: '七星崗 / 黃花園大橋' },
      ],
      rearSub: '民生路方向',
      dirFilter: (ux) => ux > 0.2,
    },
    {
      kw: '民族路',
      id: 'gantry-jfb-minzu',
      lines: [
        { arrow: '↑', label: '朝天門 / 朝千路' },
        { arrow: '↗', label: '東水門大橋 / 南濱路' },
      ],
      sub: '前方 45m',
      rearLines: [
        { arrow: '↑', label: '民族路 / 解放碑' },
        { arrow: '↖', label: '洪崖洞 / 千廝門大橋' },
      ],
      rearSub: '解放碑核心區',
      dirFilter: (ux) => ux > 0.2,
    },
    {
      kw: '陕西路',
      id: 'gantry-chaotianmen-shaanxi',
      lines: [
        { arrow: '↑', label: '朝天門 / 來福士廣場' },
        { arrow: '↗', label: '嘉陵江濱江路' },
      ],
      sub: '朝天門核心區',
      rearLines: [
        { arrow: '↑', label: '陝西路 / 新華路' },
        { arrow: '↖', label: '解放碑 / 長江濱江路' },
      ],
      rearSub: '陝西路方向',
      dirFilter: (_ux, uz) => uz < -0.2,
    },
  ];

  for (const cfg of jfbApproaches) {
    const ms = findRoadMatches(cfg.kw, {
      preferSurface: true,
      minLen: 90,
      dirFilter: cfg.dirFilter ? (ux, uz) => cfg.dirFilter!(ux, uz) : undefined,
    });
    if (ms[0]) {
      tryPlaceGantryOnRoad(
        cfg.id,
        ms[0].idx,
        Math.max(40, ms[0].len - 46),
        'blue',
        cfg.lines,
        cfg.sub,
        false,
        {
          rearSign: {
            theme: 'blue',
            lines: cfg.rearLines,
            subtitle: cfg.rearSub,
          },
        }
      );
    }
  }

  // 7. 長江濱江路 (both directions, outer-sidewalk right L-cantilever + dual-sided blue rear faces)
  const cjEast = findRoadMatches('长江滨江路', {
    preferSurface: true,
    minLen: 300,
    dirFilter: (ux) => ux > 0.2,
  });
  if (cjEast[0]) {
    tryPlaceGantryOnRoad(
      'gantry-changjiang-east-1',
      cjEast[0].idx,
      cjEast[0].len * 0.52,
      'blue',
      [
        { arrow: '↑', label: '長江濱江路 / 朝天門' },
        { arrow: '↖', label: '解放碑 / 較場口' },
      ],
      '長江濱江幹道',
      false,
      {
        rearSign: {
          theme: 'blue',
          lines: [
            { arrow: '↑', label: '長江濱江路 / 儲奇門' },
            { arrow: '↗', label: '長江大橋 / 菜園壩' },
          ],
          subtitle: '長江濱江幹道',
        },
      }
    );
    tryPlaceGantryOnRoad(
      'gantry-changjiang-east-2',
      cjEast[0].idx,
      cjEast[0].len - 55,
      'green',
      [
        { arrow: '↑', label: '朝天門隧道 / 來福士' },
        { arrow: '↗', label: '東水門大橋 / 南濱路' },
      ],
      '前方 50m 分流',
      false,
      {
        rearSign: {
          theme: 'blue',
          lines: [
            { arrow: '↑', label: '長江濱江路 / 儲奇門' },
            { arrow: '↗', label: '解放碑 / 新華路' },
          ],
          subtitle: '長江濱江幹道',
        },
      }
    );
  }
  const cjWest = findRoadMatches('长江滨江路', {
    preferSurface: true,
    minLen: 300,
    dirFilter: (ux) => ux < -0.2,
  });
  if (cjWest[0]) {
    tryPlaceGantryOnRoad(
      'gantry-changjiang-west',
      cjWest[0].idx,
      cjWest[0].len * 0.48,
      'blue',
      [
        { arrow: '↑', label: '長江濱江路 / 儲奇門' },
        { arrow: '↗', label: '解放碑 / 新華路' },
      ],
      '沿江主幹道',
      false,
      {
        rearSign: {
          theme: 'blue',
          lines: [
            { arrow: '↑', label: '朝天門 / 東水門大橋' },
            { arrow: '↖', label: '來福士廣場 / 陝西路' },
          ],
          subtitle: '長江濱江幹道',
        },
      }
    );
  }

  // 8. 南濱路 & 北濱一路: strictly outer right-side L-cantilever + dual-sided Chinese destination boards
  const nanbinNorth = findRoadMatches('南滨路', {
    preferSurface: true,
    minLen: 200,
    dirFilter: (_ux, uz) => uz < -0.2,
  });
  if (nanbinNorth[0]) {
    tryPlaceGantryOnRoad(
      'gantry-nanbin-northbound',
      nanbinNorth[0].idx,
      nanbinNorth[0].len * 0.34,
      'green',
      [
        { arrow: '↑', label: '東水門大橋 / 朝天門' },
        { arrow: '↗', label: '南濱路 / 煙雨路' },
      ],
      '長江南岸濱江路',
      false,
      {
        allowLeftFallback: false,
        rearSign: {
          theme: 'blue',
          lines: [
            { arrow: '↑', label: '南濱路 / 長江大橋' },
            { arrow: '↖', label: '南坪 / 煙雨路' },
          ],
          subtitle: '南濱路主幹道',
        },
      }
    );
  }
  const nanbinSouth = findRoadMatches('南滨路', {
    preferSurface: true,
    minLen: 200,
    dirFilter: (_ux, uz) => uz > 0.2,
  });
  if (nanbinSouth[0]) {
    tryPlaceGantryOnRoad(
      'gantry-nanbin-southbound',
      nanbinSouth[0].idx,
      nanbinSouth[0].len * 0.72,
      'blue',
      [
        { arrow: '↑', label: '南濱路 / 長江大橋' },
        { arrow: '↖', label: '南坪 / 煙雨路' },
      ],
      '南岸濱江幹道',
      false,
      {
        allowLeftFallback: false,
        rearSign: {
          theme: 'blue',
          lines: [
            { arrow: '↑', label: '東水門大橋 / 朝天門' },
            { arrow: '↗', label: '彈子石 / 南濱路' },
          ],
          subtitle: '長江南岸濱江路',
        },
      }
    );
  }
  const beibinEast = findRoadMatches('北滨一路', {
    preferSurface: true,
    minLen: 200,
    dirFilter: (ux) => ux > 0.2,
  });
  if (beibinEast[0]) {
    tryPlaceGantryOnRoad(
      'gantry-beibin-jiangbeizui',
      beibinEast[0].idx,
      beibinEast[0].len * 0.54,
      'green',
      [
        { arrow: '↑', label: '江北嘴 / 重慶大劇院' },
        { arrow: '↗', label: '千廝門大橋 / 解放碑' },
      ],
      '江北嘴中央商務區',
      false,
      {
        allowLeftFallback: false,
        rearSign: {
          theme: 'blue',
          lines: [
            { arrow: '↑', label: '北濱一路 / 黃花園大橋' },
            { arrow: '↖', label: '江北 / 五簡路' },
          ],
          subtitle: '嘉陵江北岸幹道',
        },
      }
    );
  }
  const beibinWest = findRoadMatches('北滨一路', {
    preferSurface: true,
    minLen: 200,
    dirFilter: (ux) => ux < -0.2,
  });
  if (beibinWest[0]) {
    tryPlaceGantryOnRoad(
      'gantry-beibin-west',
      beibinWest[0].idx,
      beibinWest[0].len * 0.56,
      'green',
      [
        { arrow: '↑', label: '北濱一路 / 黃花園大橋' },
        { arrow: '↖', label: '千廝門大橋 / 渝中區' },
      ],
      '嘉陵江北岸',
      false,
      {
        allowLeftFallback: false,
        rearSign: {
          theme: 'blue',
          lines: [
            { arrow: '↑', label: '江北嘴 / 重慶大劇院' },
            { arrow: '↗', label: '千廝門大橋 / 解放碑' },
          ],
          subtitle: '北濱一路主幹道',
        },
      }
    );
  }

  // --- B. Speed Limit Signs (balanced across 60 / 50 / 40 tiers) ---
  const tryPlaceRoadsidePole = (
    rIdx: number,
    dAlong: number,
    reverseDir: boolean,
    minSpacingList: Array<{ x: number; z: number }>,
    minSpacing: number
  ): { x: number; y: number; z: number; yaw: number } | null => {
    const road = roads[rIdx];
    const s = samplePolylineAtDistance(road, dAlong);
    if (!s || s.y > 1.2) return null;
    if (minSpacingList.some((p) => Math.hypot(p.x - s.x, p.z - s.z) < minSpacing)) {
      return null;
    }
    const fwdX = reverseDir || road.o === -1 ? -s.ux : s.ux;
    const fwdZ = reverseDir || road.o === -1 ? -s.uz : s.uz;
    const rightX = -fwdZ;
    const rightZ = fwdX;
    const hw = road.width * 0.5;
    const yaw = Math.atan2(-fwdX, -fwdZ);

    for (const side of [1, -1] as const) {
      for (const extra of [1.45, 1.85, 2.35]) {
        const px = s.x + rightX * (hw + extra) * side;
        const pz = s.z + rightZ * (hw + extra) * side;
        if (!isPoleSafe(px, pz, 0, 3.8, MIN_PILLAR_CURB_CLEARANCE)) continue;
        if (isInNarrowMedian(px, pz, fwdX, fwdZ, rIdx, s.y, 3.8)) continue;
        return { x: px, y: 0, z: pz, yaw };
      }
    }
    return null;
  };

  // B1. Speed 60 on trunk / primary surface arterials & bridge approaches (up to 30 additional signs)
  const priority60Keywords = [
    '嘉陵江滨江路',
    '长江滨江路',
    '南滨路',
    '北滨一路',
    '千厮门',
    '黄花园',
    '东水门',
  ];
  const speed60RoadIndices: Array<{ rIdx: number; prio: number; len: number }> = [];
  for (let rIdx = 0; rIdx < roads.length; rIdx++) {
    const r = roads[rIdx];
    if (r.isTunnel || r.isBridge) continue;
    if (r.t !== 'trunk' && r.t !== 'motorway' && r.t !== 'primary') continue;
    const len = getPolylineLength(r.p);
    if (len < 65) continue;
    const kwIdx = priority60Keywords.findIndex((kw) => r.n.includes(kw));
    speed60RoadIndices.push({ rIdx, prio: kwIdx >= 0 ? kwIdx : 99, len });
  }
  speed60RoadIndices.sort((a, b) => a.prio - b.prio || b.len - a.len);

  let count60 = 0;
  for (const cand of speed60RoadIndices) {
    if (count60 >= 30) break;
    for (let d = 30; d < cand.len - 28 && count60 < 30; d += 190) {
      const pole = tryPlaceRoadsidePole(cand.rIdx, d, false, speedSigns, 75);
      if (pole) {
        speedSigns.push({ roadIdx: cand.rIdx, ...pole, limit: 60 });
        count60++;
      }
    }
  }

  // B2. Speed 50 on secondary arterials (up to 26 signs)
  let count50 = 0;
  for (let rIdx = 0; rIdx < roads.length && count50 < 26; rIdx++) {
    const r = roads[rIdx];
    if (r.isTunnel || r.isBridge) continue;
    if (r.t !== 'secondary') continue;
    const len = getPolylineLength(r.p);
    if (len < 75) continue;
    for (let d = 32; d < len - 28 && count50 < 26; d += 185) {
      const pole = tryPlaceRoadsidePole(rIdx, d, false, speedSigns, 75);
      if (pole) {
        speedSigns.push({ roadIdx: rIdx, ...pole, limit: 50 });
        count50++;
      }
    }
  }

  // B3. Speed 40 before exposed tunnel portals & on link ramps (up to 26 signs)
  const priorityPortalKeywords = [
    '临江门地下道',
    '临江门',
    '朝天门隧道',
    '千厮门隧道',
    '洪崖洞',
    '解放碑地下环道',
    '石灰市',
  ];
  const sortedPortals = [...tunnelNet.portals].sort((a, b) => {
    const na = roads[a.roadIdx]?.n ?? '';
    const nb = roads[b.roadIdx]?.n ?? '';
    const pa = priorityPortalKeywords.findIndex((kw) => na.includes(kw));
    const pb = priorityPortalKeywords.findIndex((kw) => nb.includes(kw));
    const ra = pa >= 0 ? pa : 99;
    const rb = pb >= 0 ? pb : 99;
    return ra - rb || a.roadIdx - b.roadIdx;
  });

  let count40 = 0;
  for (const portal of sortedPortals) {
    if (count40 >= 20) break;
    const pxBase = portal.x + portal.outX * 16;
    const pzBase = portal.z + portal.outZ * 16;
    const rightX = -portal.inZ;
    const rightZ = portal.inX;
    if (speedSigns.some((s) => Math.hypot(s.x - pxBase, s.z - pzBase) < 28)) continue;
    const yaw = Math.atan2(portal.outX, portal.outZ);
    const roadW = roads[portal.roadIdx]?.width ?? 9;
    let placed = false;
    for (const distOut of [14, 21, 28]) {
      if (placed) break;
      const cx = portal.x + portal.outX * distOut;
      const cz = portal.z + portal.outZ * distOut;
      for (const side of [1, -1] as const) {
        for (const extra of [1.5, 2.0, 2.6]) {
          const px = cx + rightX * (roadW * 0.5 + extra) * side;
          const pz = cz + rightZ * (roadW * 0.5 + extra) * side;
          if (isPoleSafe(px, pz, 0, 3.8, MIN_PILLAR_CURB_CLEARANCE)) {
            speedSigns.push({
              roadIdx: portal.roadIdx,
              x: px,
              y: 0,
              z: pz,
              yaw,
              limit: 40,
            });
            count40++;
            placed = true;
            break;
          }
        }
        if (placed) break;
      }
    }
  }
  for (let rIdx = 0; rIdx < roads.length && count40 < 26; rIdx++) {
    const r = roads[rIdx];
    if (r.isTunnel || r.isBridge) continue;
    if (!r.t.endsWith('_link') && !r.isRamp) continue;
    const len = getPolylineLength(r.p);
    if (len < 55) continue;
    const pole = tryPlaceRoadsidePole(rIdx, len * 0.45, false, speedSigns, 65);
    if (pole) {
      speedSigns.push({ roadIdx: rIdx, ...pole, limit: 40 });
      count40++;
    }
  }

  // --- C. Small Intersection Blue-White Street Name Signs (路口藍白路名立牌) ---
  for (const inter of intersections) {
    if (streetNameSigns.length >= 64) break;
    if (inter.isElevated || inter.isTunnel) continue;
    if (inter.armCount < 2) continue;
    if (streetNameSigns.some((s) => Math.hypot(s.x - inter.x, s.z - inter.z) < 42)) {
      continue;
    }

    const namedRoads = inter.roadIndices
      .map((idx) => ({ idx, r: roads[idx] }))
      .filter((x) => !x.r.isBridge && !x.r.isTunnel && hasValidChineseSignText(x.r.n));
    if (namedRoads.length === 0) continue;

    namedRoads.sort((a, b) => a.r.priority - b.r.priority);
    const labeled = namedRoads[0];
    const mainRoad = namedRoads[namedRoads.length - 1];
    const streetName = toTraditionalName(labeled.r.n).slice(0, 7);
    if (!hasValidChineseSignText(streetName)) continue;

    let placed = false;
    for (let a = 0; a < 8 && !placed; a++) {
      const ang = (a / 8) * Math.PI * 2 + 0.35;
      for (const rOff of [inter.radius + 2.4, inter.radius + 3.6, inter.radius + 5.0]) {
        const px = inter.x + Math.cos(ang) * rOff;
        const pz = inter.z + Math.sin(ang) * rOff;
        if (!isPoleSafe(px, pz, 0, 3.3, MIN_PILLAR_CURB_CLEARANCE)) continue;
        if (speedSigns.some((s) => Math.hypot(s.x - px, s.z - pz) < 4.5)) continue;

        const mainSegs = roadIdx.query(inter.x, inter.z, inter.radius + 5);
        const refSeg = mainSegs.find((s) => s.roadIdx === mainRoad.idx) ?? mainSegs[0];
        const yaw = refSeg ? Math.atan2(-refSeg.ux, -refSeg.uz) : ang;
        const arrow: '←' | '→' | '↔' =
          namedRoads.length >= 2 ? (a % 2 === 0 ? '→' : '←') : '↔';

        streetNameSigns.push({
          roadIdx: labeled.idx,
          x: px,
          y: 0,
          z: pz,
          yaw,
          streetName,
          arrow,
          district: inferChongqingDistrict(px, pz),
        });
        placed = true;
        break;
      }
    }
  }

  if (counters) {
    counters.bridgeheadGantryCount = bridgeheadGantryCount;
    counters.bridgeheadSpeedSignCount = bridgeheadSpeedSignCount;
  }

  return { gantries, speedSigns, streetNameSigns };
}

// ---------------------------------------------------------------------------
// Unified Builder + Per-Map WeakMap Cache
// ---------------------------------------------------------------------------
const planCache = new WeakMap<CityMapData, RoadDetailsPlan>();

export function buildRoadDetailsPlan(map: CityMapData): RoadDetailsPlan {
  const cached = planCache.get(map);
  if (cached) return cached;

  const roadIdx = new RoadSpatialIndex(map.roads);
  const bldgIdx = new BuildingSpatialIndex(map.buildings);
  const tunnelExcl = getTunnelExclusionIndex(map);
  const bridgeProj = new BridgeProjectionIndex(map.roads);

  const cwCounters: CrosswalkAuditCounters = { tunnelFiltered: 0, bridgeFiltered: 0 };
  const mkCounters: MarkingAuditCounters = {
    tunnelFiltered: 0,
    doubleYellowRoadCount: 0,
    doubleYellowStripCount: 0,
  };
  const curbCounters: CurbAuditCounters = { tunnelFiltered: 0 };
  const signCounters: SignageAuditCounters = {
    bridgeheadGantryCount: 0,
    bridgeheadSpeedSignCount: 0,
  };

  const intersections = detectSameLevelIntersections(map.roads, roadIdx);
  const crosswalkGroups = collectCrosswalkAndStopLines(
    map,
    intersections,
    roadIdx,
    tunnelExcl,
    bridgeProj,
    cwCounters
  );
  const markings = collectRoadMarkings(
    map,
    intersections,
    crosswalkGroups,
    roadIdx,
    tunnelExcl,
    mkCounters
  );
  const laneArrows = collectLaneArrows(
    map,
    intersections,
    crosswalkGroups,
    roadIdx,
    tunnelExcl
  );
  const curbSegments = collectCurbAndSidewalkSegments(
    map,
    intersections,
    roadIdx,
    bldgIdx,
    tunnelExcl,
    curbCounters
  );
  const trafficSignalPoles = collectTrafficSignalPoles(map, roadIdx, bldgIdx, tunnelExcl);
  const riverbankSegments = collectRiverbankSegments(map, roadIdx, bldgIdx);
  const { gantries, speedSigns, streetNameSigns } = collectRoadSignage(
    map,
    intersections,
    roadIdx,
    bldgIdx,
    tunnelExcl,
    signCounters
  );

  const stopLineCount = crosswalkGroups.reduce((acc, g) => acc + g.stopLines.length, 0);

  const plan: RoadDetailsPlan = {
    intersections,
    markings,
    crosswalkGroups,
    laneArrows,
    curbSegments,
    gantries,
    speedSigns,
    streetNameSigns,
    trafficSignalPoles,
    riverbankSegments,
    stats: {
      intersectionCount: intersections.length,
      gantryCount: gantries.length,
      crosswalkGroupCount: crosswalkGroups.length,
      stopLineCount,
      laneArrowCount: laneArrows.length,
      speedSignCount: speedSigns.length,
      streetNameSignCount: streetNameSigns.length,
      curbSegmentCount: curbSegments.length,
      rawSignalCount: map.signals.length,
      trafficSignalPoleCount: trafficSignalPoles.length,
      skippedSignalCount: Math.max(0, map.signals.length - trafficSignalPoles.length),
      tunnelFilteredCrosswalkCount: cwCounters.tunnelFiltered,
      bridgeFilteredCrosswalkCount: cwCounters.bridgeFiltered,
      tunnelFilteredMarkingCount: mkCounters.tunnelFiltered,
      tunnelFilteredCurbCount: curbCounters.tunnelFiltered,
      doubleYellowRoadCount: mkCounters.doubleYellowRoadCount,
      doubleYellowStripCount: mkCounters.doubleYellowStripCount,
      bridgeheadGantryCount: signCounters.bridgeheadGantryCount,
      bridgeheadSpeedSignCount: signCounters.bridgeheadSpeedSignCount,
    },
  };

  planCache.set(map, plan);
  return plan;
}
