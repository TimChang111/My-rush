import {
  BRIDGE_DECK_Y,
  CityMapData,
  NormalizedBuilding,
  NormalizedRoad,
  RawBuilding,
  RawMapData,
  RawRoad,
  ROAD_PRIORITY,
  Vec2Tuple,
} from './types';

export function getRoadPriority(type: string): number {
  return ROAD_PRIORITY[type] ?? 1;
}

export function getRoadWidth(road: Pick<RawRoad, 't' | 'l'>): number {
  if (typeof road.l === 'number' && Number.isFinite(road.l) && road.l > 0) {
    return Math.max(4.5, Math.min(28, road.l * 3.6));
  }
  switch (road.t) {
    case 'motorway':
    case 'trunk':
      return 13;
    case 'primary':
      return 11;
    case 'secondary':
      return 9;
    case 'tertiary':
      return 7;
    default:
      return 5.5;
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
    return Math.max(4, Math.min(350, raw.h));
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
    const width = getRoadWidth({ t: type, l: r.l });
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

    buildings.push({
      p: cleanPts,
      height: computeBuildingHeight(b, cx, cz, area, halfSize),
      name: typeof b.n === 'string' && b.n.trim() ? b.n.trim() : undefined,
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

  const center: Vec2Tuple = isValidVec2(raw.meta?.center)
    ? [raw.meta.center[0], raw.meta.center[1]]
    : [106.577, 29.558];

  return {
    halfSize,
    center,
    roads,
    buildings,
    signals,
    sourceLabel,
  };
}

export async function fetchDefaultMapData(
  url = '/map_data.json'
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

export async function readMapDataFile(file: File): Promise<CityMapData> {
  const text = await file.text();
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error('選取的檔案不是有效的 JSON 格式');
  }
  return parseAndNormalizeMapData(json, file.name);
}
