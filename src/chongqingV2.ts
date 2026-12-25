import * as THREE from 'three';
import {
  BRIDGE_TOWER_CAP_BOTTOM_Y,
  BRIDGE_TOWER_CAP_TOP_Y,
  BRIDGE_TOWER_LEG_BOTTOM_Y,
  BRIDGE_WATERLINE_BAND_BOTTOM_Y,
  BRIDGE_WATERLINE_BAND_TOP_Y,
  findIconicBridgeTowerAnchor,
  placeVertical,
  WATER_Y,
} from './elevatedGeometry';
import {
  buildCityDetailsPlan,
  LandmarkPlaqueSpec,
} from './cityDetails';
import {
  createBusStopSignTexture,
  createCoreLandmarkPlaqueTexture,
  createHazardStripeTexture,
  createRiverbankFloodwallTextures,
  createStreetLampGlowPoolTexture,
  createTunnelDaylightSpillTexture,
  createTunnelExitSignTexture,
  createTunnelFloorExitArrowTexture,
  createTunnelSignTexture,
  createTunnelWallTexture,
  createWaterTextures,
  createZoneTextures,
} from './envTextures';
import {
  pointInRing2D,
  pointInWater,
} from './geoHelpers';
import {
  buildRoadDetailsPlan,
  isPointInTunnelExclusionZone,
  RiverbankSegmentSpec,
} from './roadDetails';
import {
  getMapTunnelGuidancePlan,
  getMapTunnelNetwork,
  getMapTunnelWallSegments,
  getTunnelInnerHalfWidth,
  TUNNEL_INNER_HEIGHT,
  TUNNEL_WALL_THICK,
  TUNNEL_WALL_VERTEX_OVERLAP,
  TunnelExitArrow,
} from './tunnelChains';
import {
  CityMapData,
  LightingMode,
  Vec2Tuple,
  WaterPolygon,
} from './types';

function signedAreaShapeXY(pts: Vec2Tuple[]): number {
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    sum += x1 * y2 - x2 * y1;
  }
  return sum * 0.5;
}

/**
 * Converts world (x, z) polygon into Shape XY (x, -z) with guaranteed winding:
 * ccw = true for outer shapes, ccw = false for Path holes.
 */
function toShapePoints(worldPoly: Vec2Tuple[], ccw: boolean): Vec2Tuple[] {
  const pts: Vec2Tuple[] = worldPoly.map(([x, z]) => [x, -z]);
  const area = signedAreaShapeXY(pts);
  if ((ccw && area < 0) || (!ccw && area > 0)) {
    pts.reverse();
  }
  return pts;
}

function makeShapeFromPoly(worldPoly: Vec2Tuple[]): THREE.Shape {
  const pts = toShapePoints(worldPoly, true);
  const shape = new THREE.Shape();
  shape.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) {
    shape.lineTo(pts[i][0], pts[i][1]);
  }
  shape.closePath();
  return shape;
}

function makeHolePathFromPoly(worldPoly: Vec2Tuple[]): THREE.Path {
  const pts = toShapePoints(worldPoly, false);
  const path = new THREE.Path();
  path.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) {
    path.lineTo(pts[i][0], pts[i][1]);
  }
  path.closePath();
  return path;
}

function applyWorldPlanarUVs(geo: THREE.BufferGeometry, tileSize: number): void {
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const uvs = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    uvs[i * 2] = pos.getX(i) / tileSize;
    uvs[i * 2 + 1] = pos.getZ(i) / tileSize;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
}

/**
 * Clips a horizontal zone ShapeGeometry against all river water polygons (+ an inland
 * retreat margin) via adaptive triangle subdivision so flat park/plaza slabs never
 * overhang or bury the top rim of the two-tier vertical floodwalls.
 */
function clipFlatZoneGeometryOutsideWater(
  rawGeo: THREE.BufferGeometry,
  waterPolys: WaterPolygon[],
  tileSize: number,
  retreatMargin = 1.45
): THREE.BufferGeometry | null {
  if (waterPolys.length === 0) {
    applyWorldPlanarUVs(rawGeo, tileSize);
    return rawGeo;
  }

  const posAttr = rawGeo.attributes.position as THREE.BufferAttribute;
  const indexAttr = rawGeo.index;
  const triCount = indexAttr ? Math.floor(indexAttr.count / 3) : Math.floor(posAttr.count / 3);
  if (triCount <= 0) {
    rawGeo.dispose();
    return null;
  }

  // Fast AABB reject against all water polygons
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const z = posAttr.getZ(i);
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }

  const overlappingWater: WaterPolygon[] = [];
  for (const w of waterPolys) {
    if (w.p.length < 3) continue;
    let wMinX = Infinity;
    let wMaxX = -Infinity;
    let wMinZ = Infinity;
    let wMaxZ = -Infinity;
    for (const [wx, wz] of w.p) {
      if (wx < wMinX) wMinX = wx;
      if (wx > wMaxX) wMaxX = wx;
      if (wz < wMinZ) wMinZ = wz;
      if (wz > wMaxZ) wMaxZ = wz;
    }
    if (
      maxX + retreatMargin >= wMinX &&
      minX - retreatMargin <= wMaxX &&
      maxZ + retreatMargin >= wMinZ &&
      minZ - retreatMargin <= wMaxZ
    ) {
      overlappingWater.push(w);
    }
  }

  if (overlappingWater.length === 0) {
    applyWorldPlanarUVs(rawGeo, tileSize);
    return rawGeo;
  }

  const diag = retreatMargin * 0.70710678;
  const isClipped = (x: number, z: number): boolean => {
    if (pointInWater(x, z, overlappingWater)) return true;
    if (retreatMargin > 0) {
      if (
        pointInWater(x + retreatMargin, z, overlappingWater) ||
        pointInWater(x - retreatMargin, z, overlappingWater) ||
        pointInWater(x, z + retreatMargin, overlappingWater) ||
        pointInWater(x, z - retreatMargin, overlappingWater) ||
        pointInWater(x + diag, z + diag, overlappingWater) ||
        pointInWater(x - diag, z + diag, overlappingWater) ||
        pointInWater(x + diag, z - diag, overlappingWater) ||
        pointInWater(x - diag, z - diag, overlappingWater)
      ) {
        return true;
      }
    }
    return false;
  };

  // Check if any vertex/midpoint/centroid of the zone is actually clipped before rebuilding
  let anyClipped = false;
  for (let t = 0; t < triCount && !anyClipped; t++) {
    const i0 = indexAttr ? indexAttr.getX(t * 3) : t * 3;
    const i1 = indexAttr ? indexAttr.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = indexAttr ? indexAttr.getX(t * 3 + 2) : t * 3 + 2;
    const ax = posAttr.getX(i0);
    const az = posAttr.getZ(i0);
    const bx = posAttr.getX(i1);
    const bz = posAttr.getZ(i1);
    const cx = posAttr.getX(i2);
    const cz = posAttr.getZ(i2);
    if (
      isClipped(ax, az) ||
      isClipped(bx, bz) ||
      isClipped(cx, cz) ||
      isClipped((ax + bx) * 0.5, (az + bz) * 0.5) ||
      isClipped((bx + cx) * 0.5, (bz + cz) * 0.5) ||
      isClipped((cx + ax) * 0.5, (cz + az) * 0.5) ||
      isClipped((ax + bx + cx) / 3, (az + bz + cz) / 3)
    ) {
      anyClipped = true;
    }
  }

  if (!anyClipped) {
    applyWorldPlanarUVs(rawGeo, tileSize);
    return rawGeo;
  }

  const outPos: number[] = [];
  const outNorm: number[] = [];
  const outUv: number[] = [];

  const emitTri = (
    ax: number,
    az: number,
    bx: number,
    bz: number,
    cx: number,
    cz: number
  ) => {
    // Guarantee +Y upward winding in Three.js right-handed XZ plane
    const crossY = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
    if (crossY < 0) {
      outPos.push(ax, 0, az, bx, 0, bz, cx, 0, cz);
      outUv.push(ax / tileSize, az / tileSize, bx / tileSize, bz / tileSize, cx / tileSize, cz / tileSize);
    } else {
      outPos.push(ax, 0, az, cx, 0, cz, bx, 0, bz);
      outUv.push(ax / tileSize, az / tileSize, cx / tileSize, cz / tileSize, bx / tileSize, bz / tileSize);
    }
    outNorm.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
  };

  const clipTri = (
    ax: number,
    az: number,
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    depth: number
  ) => {
    const abx = (ax + bx) * 0.5;
    const abz = (az + bz) * 0.5;
    const bcx = (bx + cx) * 0.5;
    const bcz = (bz + cz) * 0.5;
    const cax = (cx + ax) * 0.5;
    const caz = (cz + az) * 0.5;
    const mx = (ax + bx + cx) / 3;
    const mz = (az + bz + cz) / 3;

    const c0 = isClipped(ax, az);
    const c1 = isClipped(bx, bz);
    const c2 = isClipped(cx, cz);
    const c3 = isClipped(abx, abz);
    const c4 = isClipped(bcx, bcz);
    const c5 = isClipped(cax, caz);
    const c6 = isClipped(mx, mz);

    const clippedCount =
      (c0 ? 1 : 0) +
      (c1 ? 1 : 0) +
      (c2 ? 1 : 0) +
      (c3 ? 1 : 0) +
      (c4 ? 1 : 0) +
      (c5 ? 1 : 0) +
      (c6 ? 1 : 0);

    if (clippedCount === 7) return;
    if (clippedCount === 0) {
      const maxEdgeSq = Math.max(
        (bx - ax) * (bx - ax) + (bz - az) * (bz - az),
        (cx - bx) * (cx - bx) + (cz - bz) * (cz - bz),
        (ax - cx) * (ax - cx) + (az - cz) * (az - cz)
      );
      if (maxEdgeSq <= 12 * 12 || depth >= 4) {
        emitTri(ax, az, bx, bz, cx, cz);
        return;
      }
    }
    if (depth >= 6) {
      if (!c6 && clippedCount <= 2) {
        emitTri(ax, az, bx, bz, cx, cz);
      }
      return;
    }

    clipTri(ax, az, abx, abz, cax, caz, depth + 1);
    clipTri(abx, abz, bx, bz, bcx, bcz, depth + 1);
    clipTri(cax, caz, bcx, bcz, cx, cz, depth + 1);
    clipTri(abx, abz, bcx, bcz, cax, caz, depth + 1);
  };

  for (let t = 0; t < triCount; t++) {
    const i0 = indexAttr ? indexAttr.getX(t * 3) : t * 3;
    const i1 = indexAttr ? indexAttr.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = indexAttr ? indexAttr.getX(t * 3 + 2) : t * 3 + 2;
    clipTri(
      posAttr.getX(i0),
      posAttr.getZ(i0),
      posAttr.getX(i1),
      posAttr.getZ(i1),
      posAttr.getX(i2),
      posAttr.getZ(i2),
      0
    );
  }

  rawGeo.dispose();
  if (outPos.length === 0) return null;
  const clippedGeo = new THREE.BufferGeometry();
  clippedGeo.setAttribute('position', new THREE.Float32BufferAttribute(outPos, 3));
  clippedGeo.setAttribute('normal', new THREE.Float32BufferAttribute(outNorm, 3));
  clippedGeo.setAttribute('uv', new THREE.Float32BufferAttribute(outUv, 2));
  return clippedGeo;
}

function pushQuadBothSides(
  pos: number[],
  norm: number[],
  uv: number[],
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number,
  dx: number,
  dy: number,
  dz: number,
  uScale: number
) {
  const ux = bx - ax;
  const uz = bz - az;
  const len = Math.hypot(ux, uz) || 1;
  // Normal perpendicular to vertical wall
  const nx = -uz / len;
  const nz = ux / len;

  // Front
  pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
  pos.push(ax, ay, az, cx, cy, cz, dx, dy, dz);
  for (let i = 0; i < 6; i++) norm.push(nx, 0, nz);
  uv.push(0, 0, uScale, 0, uScale, 1, 0, 0, uScale, 1, 0, 1);

  // Back (guarantees embankments & tunnel interiors are visible from either side)
  pos.push(ax, ay, az, cx, cy, cz, bx, by, bz);
  pos.push(ax, ay, az, dx, dy, dz, cx, cy, cz);
  for (let i = 0; i < 6; i++) norm.push(-nx, 0, -nz);
  uv.push(0, 0, uScale, 1, uScale, 0, 0, 0, 0, 1, uScale, 1);
}

/**
 * Emits a double-sided 3D quad with exact cross-product normals (used for 45-deg
 * chamfered concrete tunnel corner haunches sealing the wall-ceiling seam).
 */
function pushBevelQuadBothSides(
  pos: number[],
  norm: number[],
  uv: number[],
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number,
  dx: number,
  dy: number,
  dz: number,
  uScale: number
) {
  const ux = bx - ax, uy = by - ay, uz = bz - az;
  const vx = cx - ax, vy = cy - ay, vz = cz - az;
  let nx = uy * vz - uz * vy;
  let ny = uz * vx - ux * vz;
  let nz = ux * vy - uy * vx;
  const len = Math.hypot(nx, ny, nz) || 1;
  nx /= len;
  ny /= len;
  nz /= len;

  // Front
  pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
  pos.push(ax, ay, az, cx, cy, cz, dx, dy, dz);
  for (let i = 0; i < 6; i++) norm.push(nx, ny, nz);
  uv.push(0, 0, uScale, 0, uScale, 1, 0, 0, uScale, 1, 0, 1);

  // Back
  pos.push(ax, ay, az, cx, cy, cz, bx, by, bz);
  pos.push(ax, ay, az, dx, dy, dz, cx, cy, cz);
  for (let i = 0; i < 6; i++) norm.push(-nx, -ny, -nz);
  uv.push(0, 0, uScale, 1, uScale, 0, 0, 0, 0, 1, uScale, 1);
}

/**
 * Emits a horizontal top quad with GUARANTEED +Y upward normal (auto-flips winding if ny < 0)
 * so mid-level promenade terraces and coping caps are NEVER backface-culled from above.
 */
function pushRiverTopQuad(
  pos: number[],
  norm: number[],
  uv: number[],
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number,
  dx: number,
  dy: number,
  dz: number,
  u0: number,
  v0: number,
  u1: number,
  v1: number
) {
  const ux = bx - ax, uy = by - ay, uz = bz - az;
  const vx = cx - ax, vy = cy - ay, vz = cz - az;
  const ny = uz * vx - ux * vz;
  if (ny >= 0) {
    pos.push(ax, ay, az, bx, by, bz, cx, cy, cz, ax, ay, az, cx, cy, cz, dx, dy, dz);
    for (let i = 0; i < 6; i++) norm.push(0, 1, 0);
    uv.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1);
  } else {
    pos.push(ax, ay, az, dx, dy, dz, cx, cy, cz, ax, ay, az, cx, cy, cz, bx, by, bz);
    for (let i = 0; i < 6; i++) norm.push(0, 1, 0);
    uv.push(u0, v0, u0, v1, u1, v1, u0, v0, u1, v1, u1, v0);
  }
}

function pushRiverBoxPrism(
  pos: number[],
  norm: number[],
  uv: number[],
  ax: number,
  az: number,
  bx: number,
  bz: number,
  yBot: number,
  yTop: number,
  halfThick: number,
  waterNx: number,
  waterNz: number,
  uLen: number
) {
  const ox = waterNx * halfThick;
  const oz = waterNz * halfThick;
  const aFB: [number, number, number] = [ax + ox, yBot, az + oz];
  const bFB: [number, number, number] = [bx + ox, yBot, bz + oz];
  const aFT: [number, number, number] = [ax + ox, yTop, az + oz];
  const bFT: [number, number, number] = [bx + ox, yTop, bz + oz];
  const aBB: [number, number, number] = [ax - ox, yBot, az - oz];
  const bBB: [number, number, number] = [bx - ox, yBot, bz - oz];
  const aBT: [number, number, number] = [ax - ox, yTop, az - oz];
  const bBT: [number, number, number] = [bx - ox, yTop, bz - oz];

  // Top (+Y strictly guaranteed via pushRiverTopQuad)
  pushRiverTopQuad(pos, norm, uv, ...aFT, ...bFT, ...bBT, ...aBT, 0, 0, uLen, 1);
  // River-facing & inland-facing vertical sides (double-sided for guaranteed sharp rendering)
  pushQuadBothSides(pos, norm, uv, ...aFB, ...bFB, ...bFT, ...aFT, uLen);
  pushQuadBothSides(pos, norm, uv, ...aBB, ...bBB, ...bBT, ...aBT, uLen);
}

/**
 * Builds authentic Chongqing Binjiang TWO-TIER stone-masonry vertical stepped floodwalls
 * along ALL four shorelines (Jialing N/S & Yangtze Yuzhong/Nanbin + all island holes),
 * oriented strictly along pointInWater-verified `waterNx/waterNz` and merged into 6 BufferGeometries:
 * - Top rim (y = 0.0..+1.05m): crisp light-granite coping cap (-1.20m..+0.14m) + rim-mounted
 *   continuous riverside balustrade/guardrail (y = +0.14..+1.05m, granite pillars every 4.5m +
 *   dark-slate twin handrails & balusters — clearly visible even across grass banks!).
 * - Tier 1 vertical ashlar stone-masonry floodwall (y = +0.14m -> -2.20m): near-vertical batter + pilasters.
 * - Mid-level waterfront promenade terrace (y = -2.20m, exact 3.00m wide riverward): dedicated bright
 *   light-gray tiled paving deck (`midTerraceGeo`) + crisp outer fascia + dark-slate waterside safety railing.
 * - Tier 2 foundation stone-masonry floodwall (y = -2.20m -> -6.00m): heavy wet stone base plunging
 *   1.80m straight beneath the opaque y = -4.2m river surface down to y = -6.00m with zero gap.
 */
function buildChongqingRiverbankGeometries(
  riverbankSegs: RiverbankSegmentSpec[]
): {
  wallGeo: THREE.BufferGeometry | null;
  lowerWallGeo: THREE.BufferGeometry | null;
  copingGeo: THREE.BufferGeometry | null;
  midTerraceGeo: THREE.BufferGeometry | null;
  railGeo: THREE.BufferGeometry | null;
  lowerRailGeo: THREE.BufferGeometry | null;
} {
  const wPos: number[] = [];
  const wNorm: number[] = [];
  const wUv: number[] = [];

  const lwPos: number[] = [];
  const lwNorm: number[] = [];
  const lwUv: number[] = [];

  const cPos: number[] = [];
  const cNorm: number[] = [];
  const cUv: number[] = [];

  const mPos: number[] = [];
  const mNorm: number[] = [];
  const mUv: number[] = [];

  const rPos: number[] = [];
  const rNorm: number[] = [];
  const rUv: number[] = [];

  const lrPos: number[] = [];
  const lrNorm: number[] = [];
  const lrUv: number[] = [];

  const Y_WALL_TOP = 0.14;
  const Y_MID_TERRACE = -2.2;
  const Y_FOUNDATION_BOT = -6.0;

  // Offsets measured along verified `waterN` (+ = riverward into water, - = inland onto land)
  const COPING_WATER_LIP = 0.14; // crisp 14cm granite coping overhang over Tier-1 masonry
  const COPING_INLAND_OFF = -1.20; // architectural stone coping rim cap behind cliff edge
  const TOP_RAIL_WATER_OFF = -0.18; // mounted right at the cliff rim so sightlines & distant views read clearly

  const TIER1_BOT_WATER_OFF = 0.16; // atan(0.16 / 2.34) ≈ 3.9° crisp vertical Chongqing stone floodwall
  const MID_TERRACE_OUT_WATER_OFF = 3.16; // exact 3.00m wide mid-level waterfront promenade (0.16 -> 3.16)
  const MID_TERRACE_LIP_WATER_OFF = 3.24; // 8cm outer stone fascia lip
  const MID_RAIL_WATER_OFF = 3.00; // dark-slate safety railing along outer riverward rim of 3.0m terrace
  const TIER2_BOT_WATER_OFF = 3.42; // atan(0.26 / 3.80) ≈ 3.9° vertical foundation plunging to y = -6.0m

  for (const seg of riverbankSegs) {
    const wNx = seg.waterNx ?? -seg.inNx;
    const wNz = seg.waterNz ?? -seg.inNz;
    const uWall = Math.max(0.3, seg.length / 8.0); // crisp 8m stone-masonry repeat visible across river
    const uCoping = Math.max(0.25, seg.length / 4.0);
    const uTerrace = Math.max(0.3, seg.length / 3.0); // 3.0m x 3.0m square tiled promenade repeat
    // Tiny 10cm end extension along shoreline tangent seals convex polygonal bend seams cleanly
    const ext = Math.min(0.10, seg.length * 0.15);
    const eAx = seg.ax - seg.ux * ext;
    const eAz = seg.az - seg.uz * ext;
    const eBx = seg.bx + seg.ux * ext;
    const eBz = seg.bz + seg.uz * ext;

    // -----------------------------------------------------------------------
    // 1. TIER 1 VERTICAL STONE-MASONRY FLOODWALL (y = +0.14m -> -2.20m)
    // -----------------------------------------------------------------------
    const t1BotAx = eAx + wNx * TIER1_BOT_WATER_OFF;
    const t1BotAz = eAz + wNz * TIER1_BOT_WATER_OFF;
    const t1BotBx = eBx + wNx * TIER1_BOT_WATER_OFF;
    const t1BotBz = eBz + wNz * TIER1_BOT_WATER_OFF;
    pushBevelQuadBothSides(
      wPos, wNorm, wUv,
      t1BotAx, Y_MID_TERRACE, t1BotAz,
      t1BotBx, Y_MID_TERRACE, t1BotBz,
      eBx, Y_WALL_TOP, eBz,
      eAx, Y_WALL_TOP, eAz,
      uWall
    );

    // Periodic vertical stone pilaster buttresses on Tier 1 every ~18m
    if (seg.length >= 12) {
      const buttressCount = Math.max(1, Math.floor(seg.length / 18));
      for (let bi = 0; bi < buttressCount; bi++) {
        const t = (bi + 0.5) / buttressCount;
        const px = seg.ax + (seg.bx - seg.ax) * t;
        const pz = seg.az + (seg.bz - seg.az) * t;
        const halfW = 0.30;
        const pilOff = TIER1_BOT_WATER_OFF * 0.7;
        pushRiverBoxPrism(
          wPos, wNorm, wUv,
          px - seg.ux * halfW + wNx * pilOff,
          pz - seg.uz * halfW + wNz * pilOff,
          px + seg.ux * halfW + wNx * pilOff,
          pz + seg.uz * halfW + wNz * pilOff,
          Y_MID_TERRACE, Y_WALL_TOP - 0.04, 0.24,
          wNx, wNz, 0.28
        );
      }
    }

    // -----------------------------------------------------------------------
    // 2. WIDE 3.0m MID-LEVEL WATERFRONT PROMENADE (y = -2.20m, light-gray tiles)
    // -----------------------------------------------------------------------
    const midInAx = eAx + wNx * TIER1_BOT_WATER_OFF;
    const midInAz = eAz + wNz * TIER1_BOT_WATER_OFF;
    const midInBx = eBx + wNx * TIER1_BOT_WATER_OFF;
    const midInBz = eBz + wNz * TIER1_BOT_WATER_OFF;
    const midOutAx = eAx + wNx * MID_TERRACE_LIP_WATER_OFF;
    const midOutAz = eAz + wNz * MID_TERRACE_LIP_WATER_OFF;
    const midOutBx = eBx + wNx * MID_TERRACE_LIP_WATER_OFF;
    const midOutBz = eBz + wNz * MID_TERRACE_LIP_WATER_OFF;

    // Guaranteed +Y upward bright light-gray tiled terrace surface (3.00m wide!)
    pushRiverTopQuad(
      mPos, mNorm, mUv,
      midInAx, Y_MID_TERRACE, midInAz,
      midInBx, Y_MID_TERRACE, midInBz,
      midOutBx, Y_MID_TERRACE, midOutBz,
      midOutAx, Y_MID_TERRACE, midOutAz,
      0, 0, uTerrace, 1.0
    );
    // Crisp 24cm light-gray stone outer fascia lip so the mid-level platform reads sharply from across the river
    pushQuadBothSides(
      mPos, mNorm, mUv,
      midOutAx, Y_MID_TERRACE - 0.24, midOutAz,
      midOutBx, Y_MID_TERRACE - 0.24, midOutBz,
      midOutBx, Y_MID_TERRACE, midOutBz,
      midOutAx, Y_MID_TERRACE, midOutAz,
      uTerrace
    );

    // Mid-level outer waterside safety railing (y = -2.20..-1.10m along outer edge of 3.0m promenade)
    const mrAx = seg.ax + wNx * MID_RAIL_WATER_OFF;
    const mrAz = seg.az + wNz * MID_RAIL_WATER_OFF;
    const mrBx = seg.bx + wNx * MID_RAIL_WATER_OFF;
    const mrBz = seg.bz + wNz * MID_RAIL_WATER_OFF;
    // Low stone toe-curb under mid-level railing
    pushRiverBoxPrism(
      mPos, mNorm, mUv,
      mrAx, mrAz, mrBx, mrBz,
      Y_MID_TERRACE, Y_MID_TERRACE + 0.16, 0.11,
      wNx, wNz, uCoping
    );
    // Dark-slate top & mid horizontal safety rails
    pushRiverBoxPrism(
      lrPos, lrNorm, lrUv,
      mrAx, mrAz, mrBx, mrBz,
      Y_MID_TERRACE + 1.00, Y_MID_TERRACE + 1.10, 0.065,
      wNx, wNz, uCoping
    );
    pushRiverBoxPrism(
      lrPos, lrNorm, lrUv,
      mrAx, mrAz, mrBx, mrBz,
      Y_MID_TERRACE + 0.56, Y_MID_TERRACE + 0.64, 0.048,
      wNx, wNz, uCoping
    );
    // Mid-level railing vertical posts every ~3.5m
    const midPostCount = Math.max(1, Math.floor(seg.length / 3.5));
    for (let pi = 0; pi <= midPostCount; pi++) {
      const t = midPostCount > 0 ? pi / midPostCount : 0.5;
      const px = mrAx + (mrBx - mrAx) * t;
      const pz = mrAz + (mrBz - mrAz) * t;
      pushRiverBoxPrism(
        lrPos, lrNorm, lrUv,
        px - seg.ux * 0.068, pz - seg.uz * 0.068,
        px + seg.ux * 0.068, pz + seg.uz * 0.068,
        Y_MID_TERRACE + 0.14, Y_MID_TERRACE + 1.10, 0.068,
        wNx, wNz, 0.2
      );
    }

    // -----------------------------------------------------------------------
    // 3. TIER 2 FOUNDATION STONE FLOODWALL (y = -2.20m -> -6.00m, plunges 1.8m below -4.2m water!)
    // -----------------------------------------------------------------------
    const t2TopAx = eAx + wNx * MID_TERRACE_OUT_WATER_OFF;
    const t2TopAz = eAz + wNz * MID_TERRACE_OUT_WATER_OFF;
    const t2TopBx = eBx + wNx * MID_TERRACE_OUT_WATER_OFF;
    const t2TopBz = eBz + wNz * MID_TERRACE_OUT_WATER_OFF;
    const t2BotAx = eAx + wNx * TIER2_BOT_WATER_OFF;
    const t2BotAz = eAz + wNz * TIER2_BOT_WATER_OFF;
    const t2BotBx = eBx + wNx * TIER2_BOT_WATER_OFF;
    const t2BotBz = eBz + wNz * TIER2_BOT_WATER_OFF;

    pushBevelQuadBothSides(
      lwPos, lwNorm, lwUv,
      t2BotAx, Y_FOUNDATION_BOT, t2BotAz,
      t2BotBx, Y_FOUNDATION_BOT, t2BotBz,
      t2TopBx, Y_MID_TERRACE, t2TopBz,
      t2TopAx, Y_MID_TERRACE, t2TopAz,
      uWall
    );

    // Submerged stone foundation buttress piers on Tier 2 every ~18m
    if (seg.length >= 12) {
      const buttressCount = Math.max(1, Math.floor(seg.length / 18));
      for (let bi = 0; bi < buttressCount; bi++) {
        const t = (bi + 0.5) / buttressCount;
        const px = seg.ax + (seg.bx - seg.ax) * t;
        const pz = seg.az + (seg.bz - seg.az) * t;
        const halfW = 0.36;
        const midOff = (MID_TERRACE_OUT_WATER_OFF + TIER2_BOT_WATER_OFF) * 0.5;
        pushRiverBoxPrism(
          lwPos, lwNorm, lwUv,
          px - seg.ux * halfW + wNx * midOff,
          pz - seg.uz * halfW + wNz * midOff,
          px + seg.ux * halfW + wNx * midOff,
          pz + seg.uz * halfW + wNz * midOff,
          Y_FOUNDATION_BOT, Y_MID_TERRACE - 0.06, 0.30,
          wNx, wNz, 0.28
        );
      }
    }

    // -----------------------------------------------------------------------
    // 4. TOP RIM STONE COPING CAP (y = 0..+0.14m) & CONTINUOUS WALL-TOP GUARDRAIL (y = +0.14..+1.05m)
    // -----------------------------------------------------------------------
    const cOutAx = eAx + wNx * COPING_WATER_LIP;
    const cOutAz = eAz + wNz * COPING_WATER_LIP;
    const cOutBx = eBx + wNx * COPING_WATER_LIP;
    const cOutBz = eBz + wNz * COPING_WATER_LIP;
    const cInAx = eAx + wNx * COPING_INLAND_OFF;
    const cInAz = eAz + wNz * COPING_INLAND_OFF;
    const cInBx = eBx + wNx * COPING_INLAND_OFF;
    const cInBz = eBz + wNz * COPING_INLAND_OFF;
    pushRiverTopQuad(
      cPos, cNorm, cUv,
      cInAx, Y_WALL_TOP, cInAz,
      cInBx, Y_WALL_TOP, cInBz,
      cOutBx, Y_WALL_TOP, cOutBz,
      cOutAx, Y_WALL_TOP, cOutAz,
      0, 0, uCoping, 0.65
    );
    // Crisp granite coping front fascia lip (0.18m tall) & inland step down to y = 0
    pushQuadBothSides(
      cPos, cNorm, cUv,
      cOutAx, Y_WALL_TOP - 0.18, cOutAz,
      cOutBx, Y_WALL_TOP - 0.18, cOutBz,
      cOutBx, Y_WALL_TOP, cOutBz,
      cOutAx, Y_WALL_TOP, cOutAz,
      uCoping
    );
    pushQuadBothSides(
      cPos, cNorm, cUv,
      cInAx, 0, cInAz,
      cInBx, 0, cInBz,
      cInBx, Y_WALL_TOP, cInBz,
      cInAx, Y_WALL_TOP, cInAz,
      uCoping
    );

    // Continuous Binjiang riverside guardrail mounted right on the floodwall rim (y = 0.14..+1.05m)
    if (seg.hasGuardrail) {
      const gAx = seg.ax + wNx * TOP_RAIL_WATER_OFF;
      const gAz = seg.az + wNz * TOP_RAIL_WATER_OFF;
      const gBx = seg.bx + wNx * TOP_RAIL_WATER_OFF;
      const gBz = seg.bz + wNz * TOP_RAIL_WATER_OFF;

      // Crisp granite toe-curb base (y = 0.14..0.34m)
      pushRiverBoxPrism(
        cPos, cNorm, cUv,
        gAx, gAz, gBx, gBz,
        Y_WALL_TOP, 0.34, 0.14,
        wNx, wNz, uCoping
      );

      // Bold architectural top & mid handrails (y = 0.96..1.05m and y = 0.62..0.69m)
      pushRiverBoxPrism(
        rPos, rNorm, rUv,
        gAx, gAz, gBx, gBz,
        0.96, 1.05, 0.075,
        wNx, wNz, uCoping
      );
      pushRiverBoxPrism(
        rPos, rNorm, rUv,
        gAx, gAz, gBx, gBz,
        0.62, 0.69, 0.052,
        wNx, wNz, uCoping
      );

      // Architectural granite balustrade pillars every ~4.5m (clearly legible across river & grass lawns!)
      const pillarCount = Math.max(1, Math.floor(seg.length / 4.5));
      for (let pi = 0; pi <= pillarCount; pi++) {
        const t = pillarCount > 0 ? pi / pillarCount : 0.5;
        const px = gAx + (gBx - gAx) * t;
        const pz = gAz + (gBz - gAz) * t;
        pushRiverBoxPrism(
          cPos, cNorm, cUv,
          px - seg.ux * 0.12, pz - seg.uz * 0.12,
          px + seg.ux * 0.12, pz + seg.uz * 0.12,
          Y_WALL_TOP, 1.05, 0.13,
          wNx, wNz, 0.3
        );
      }

      // Intermediate dark-slate steel balusters every ~1.5m between granite pillars
      const balusterCount = Math.max(1, Math.floor(seg.length / 1.5));
      for (let bi = 1; bi < balusterCount; bi++) {
        const t = bi / balusterCount;
        // Skip balusters that overlap a granite pillar
        const pillarPos = t * pillarCount;
        if (Math.abs(pillarPos - Math.round(pillarPos)) < 0.14) continue;
        const px = gAx + (gBx - gAx) * t;
        const pz = gAz + (gBz - gAz) * t;
        pushRiverBoxPrism(
          rPos, rNorm, rUv,
          px - seg.ux * 0.035, pz - seg.uz * 0.035,
          px + seg.ux * 0.035, pz + seg.uz * 0.035,
          0.32, 0.98, 0.038,
          wNx, wNz, 0.15
        );
      }
    }
  }

  const makeGeo = (pos: number[], norm: number[], uv: number[]) => {
    if (pos.length === 0) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    return g;
  };

  return {
    wallGeo: makeGeo(wPos, wNorm, wUv),
    lowerWallGeo: makeGeo(lwPos, lwNorm, lwUv),
    copingGeo: makeGeo(cPos, cNorm, cUv),
    midTerraceGeo: makeGeo(mPos, mNorm, mUv),
    railGeo: makeGeo(rPos, rNorm, rUv),
    lowerRailGeo: makeGeo(lrPos, lrNorm, lrUv),
  };
}

function makeRng(seedStart: number) {
  let seed = seedStart >>> 0;
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

interface LandmarkPlaqueRuntimeEntry {
  spec: LandmarkPlaqueSpec;
  sprite: THREE.Sprite | null;
  tex: THREE.CanvasTexture | null;
  mat: THREE.SpriteMaterial | null;
  builtMode: boolean | null; // isNightLike used when texture built
  aspect: number;
}

export interface ChongqingV2Handles {
  group: THREE.Group;
  groundMat: THREE.MeshStandardMaterial;
  waterMat: THREE.MeshStandardMaterial | null;
  applyLighting: (mode: LightingMode) => void;
  update: (elapsed: number, playerX: number, playerZ: number) => void;
  dispose: () => void;
}

/**
 * Builds Chongqing V2 environment layers:
 * - Two real rivers (water cutouts + islands + two-tier vertical stepped floodwalls + scrolling ripples at y = -4.2m)
 * - Zone grounds (park grass, granite plaza, commercial brick) & tunnel-safe pedestrian walkways
 * - InstancedMesh trees (parks + avenues) & curved-arm metallic streetlamps (curb + 0.85..1.15m)
 * - 4-corner-audited bus shelters with legible Chinese "重慶公交" signs
 * - Legal curbside static parked vehicles (InstancedMesh sedans + Chongqing yellow-teal taxis)
 * - Iconic red-orange cable-stayed bridges (千厮门大桥, 东水门大桥) with deep -10.2m foundations
 * - 57 real tunnels with portal arches, Chinese nameplates, ceiling lights (>= 8.2m clearance)
 * - Curated core landmark & metro plaques (replacing 216 cluttered floating bubbles)
 */
export function buildChongqingV2Environment(
  map: CityMapData,
  maxAniso: number,
  initialMode: LightingMode,
  groundTex: THREE.CanvasTexture
): ChongqingV2Handles {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];
  const cityDetails = buildCityDetailsPlan(map);

  const groundSize = Math.max(8500, map.envHalfSize * 5.0);
  const groundMat = new THREE.MeshStandardMaterial({
    color: 0x3a3742,
    map: groundTex,
    roughness: 0.96,
    metalness: 0.0,
    envMapIntensity: 0.1,
  });
  disposables.push(groundMat);

  let waterMat: THREE.MeshStandardMaterial | null = null;
  let waterTextures: ReturnType<typeof createWaterTextures> | null = null;
  let riverbankMats: {
    wallMat: THREE.MeshStandardMaterial;
    lowerWallMat: THREE.MeshStandardMaterial;
    copingMat: THREE.MeshStandardMaterial;
    midTerraceMat: THREE.MeshStandardMaterial;
    railMat: THREE.MeshStandardMaterial;
    lowerRailMat: THREE.MeshStandardMaterial;
  } | null = null;

  // 1. LAND + RIVERS (with real island holes!) + TWO-TIER VERTICAL FLOODWALLS
  if (map.water.length > 0) {
    const halfG = groundSize * 0.5;
    const landShape = new THREE.Shape();
    landShape.moveTo(-halfG, -halfG);
    landShape.lineTo(halfG, -halfG);
    landShape.lineTo(halfG, halfG);
    landShape.lineTo(-halfG, halfG);
    landShape.closePath();

    // Cut out every river polygon as a hole in the land plane
    for (const w of map.water) {
      landShape.holes.push(makeHolePathFromPoly(w.p));
    }

    const landGeo = new THREE.ShapeGeometry(landShape, 1);
    landGeo.rotateX(-Math.PI / 2);
    applyWorldPlanarUVs(landGeo, 38);
    const landMesh = new THREE.Mesh(landGeo, groundMat);
    landMesh.position.y = 0;
    group.add(landMesh);
    disposables.push(landGeo);

    // Restore island land caps (water.h) back to y = 0
    for (const w of map.water) {
      for (const hole of w.h) {
        if (hole.length < 3) continue;
        const islGeo = new THREE.ShapeGeometry(makeShapeFromPoly(hole), 1);
        islGeo.rotateX(-Math.PI / 2);
        applyWorldPlanarUVs(islGeo, 38);
        const islMesh = new THREE.Mesh(islGeo, groundMat);
        islMesh.position.y = 0;
        group.add(islMesh);
        disposables.push(islGeo);
      }
    }

    // Deep dark riverbed plane at y = WATER_Y - 8.0 (-12.2m), safely below -10.2m bridge foundations & -6.0m floodwalls
    const bedGeo = new THREE.PlaneGeometry(groundSize, groundSize);
    bedGeo.rotateX(-Math.PI / 2);
    const bedMat = new THREE.MeshBasicMaterial({ color: 0x0a131c });
    const bedMesh = new THREE.Mesh(bedGeo, bedMat);
    bedMesh.position.y = WATER_Y - 8.0;
    group.add(bedMesh);
    disposables.push(bedGeo, bedMat);

    // Single unified opaque river surface at y = WATER_Y (-4.2m): authentic Chongqing opaque jade-blue river
    // Forced transparent: false, depthWrite: true, depthTest: true so underwater piers/caps NEVER show through!
    waterTextures = createWaterTextures(maxAniso);
    disposables.push(waterTextures);
    waterMat = new THREE.MeshStandardMaterial({
      color: 0x1b5c73,
      map: waterTextures.map,
      bumpMap: waterTextures.bumpMap,
      bumpScale: 0.3,
      roughness: 0.24,
      metalness: 0.24,
      envMapIntensity: 0.42,
      emissive: new THREE.Color(0x071a26),
      emissiveIntensity: 0.16,
      transparent: false,
      depthWrite: true,
      depthTest: true,
    });
    disposables.push(waterMat);

    for (const w of map.water) {
      const ws = makeShapeFromPoly(w.p);
      for (const hole of w.h) {
        if (hole.length >= 3) ws.holes.push(makeHolePathFromPoly(hole));
      }
      const wg = new THREE.ShapeGeometry(ws, 1);
      wg.rotateX(-Math.PI / 2);
      applyWorldPlanarUVs(wg, 140);
      const wm = new THREE.Mesh(wg, waterMat);
      wm.position.y = WATER_Y;
      group.add(wm);
      disposables.push(wg);
    }

    // Authentic Chongqing two-tier vertical stepped stone-masonry floodwalls across ALL 4 riverbanks + island holes
    const riverbankTex = createRiverbankFloodwallTextures(maxAniso);
    disposables.push(riverbankTex);
    const roadDetails = buildRoadDetailsPlan(map);
    const riverGeos = buildChongqingRiverbankGeometries(roadDetails.riverbankSegments);

    const wallMat = new THREE.MeshStandardMaterial({
      color: 0xbac4d0,
      map: riverbankTex.wall,
      bumpMap: riverbankTex.wallBump,
      bumpScale: 0.24,
      emissive: new THREE.Color(0x202730),
      emissiveIntensity: initialMode === 'day' ? 0.2 : initialMode === 'dusk' ? 0.14 : 0.1,
      roughness: 0.92,
      metalness: 0.05,
      envMapIntensity: 0.12,
    });
    const lowerWallMat = new THREE.MeshStandardMaterial({
      color: 0x9aa6b4,
      map: riverbankTex.lowerWall,
      bumpMap: riverbankTex.lowerWallBump,
      bumpScale: 0.26,
      emissive: new THREE.Color(0x1b232c),
      emissiveIntensity: initialMode === 'day' ? 0.18 : initialMode === 'dusk' ? 0.12 : 0.08,
      roughness: 0.94,
      metalness: 0.06,
      envMapIntensity: 0.1,
    });
    const copingMat = new THREE.MeshStandardMaterial({
      color: 0xd4dce6,
      map: riverbankTex.coping,
      emissive: new THREE.Color(0x1c222a),
      emissiveIntensity: initialMode === 'day' ? 0.12 : 0.08,
      roughness: 0.84,
      metalness: 0.04,
      envMapIntensity: 0.14,
    });
    const midTerraceMat = new THREE.MeshStandardMaterial({
      color: 0xe6ecf4,
      map: riverbankTex.midTerrace,
      emissive: new THREE.Color(0x28303a),
      emissiveIntensity: initialMode === 'day' ? 0.16 : 0.1,
      roughness: 0.82,
      metalness: 0.04,
      envMapIntensity: 0.16,
    });
    const railMat = new THREE.MeshStandardMaterial({
      color: 0x3a4656,
      roughness: 0.48,
      metalness: 0.44,
      envMapIntensity: 0.24,
    });
    const lowerRailMat = new THREE.MeshStandardMaterial({
      color: 0x26303d,
      roughness: 0.5,
      metalness: 0.46,
      envMapIntensity: 0.22,
    });
    riverbankMats = { wallMat, lowerWallMat, copingMat, midTerraceMat, railMat, lowerRailMat };
    disposables.push(wallMat, lowerWallMat, copingMat, midTerraceMat, railMat, lowerRailMat);

    if (riverGeos.wallGeo) {
      group.add(new THREE.Mesh(riverGeos.wallGeo, wallMat));
      disposables.push(riverGeos.wallGeo);
    }
    if (riverGeos.lowerWallGeo) {
      group.add(new THREE.Mesh(riverGeos.lowerWallGeo, lowerWallMat));
      disposables.push(riverGeos.lowerWallGeo);
    }
    if (riverGeos.copingGeo) {
      group.add(new THREE.Mesh(riverGeos.copingGeo, copingMat));
      disposables.push(riverGeos.copingGeo);
    }
    if (riverGeos.midTerraceGeo) {
      group.add(new THREE.Mesh(riverGeos.midTerraceGeo, midTerraceMat));
      disposables.push(riverGeos.midTerraceGeo);
    }
    if (riverGeos.railGeo) {
      group.add(new THREE.Mesh(riverGeos.railGeo, railMat));
      disposables.push(riverGeos.railGeo);
    }
    if (riverGeos.lowerRailGeo) {
      group.add(new THREE.Mesh(riverGeos.lowerRailGeo, lowerRailMat));
      disposables.push(riverGeos.lowerRailGeo);
    }
  } else {
    // Legacy v1 fallback: flat ground plane
    const groundGeo = new THREE.PlaneGeometry(groundSize, groundSize);
    groundGeo.rotateX(-Math.PI / 2);
    const groundMesh = new THREE.Mesh(groundGeo, groundMat);
    groundMesh.position.y = 0;
    group.add(groundMesh);
    disposables.push(groundGeo);
  }

  // 2. ZONES (g park grass, p granite plaza, c commercial stone) & WALKWAYS
  const zoneTex = createZoneTextures(maxAniso);
  disposables.push(zoneTex);

  const grassMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: zoneTex.grass,
    roughness: 0.96,
    metalness: 0.0,
    envMapIntensity: 0.06,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  const plazaMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: zoneTex.plaza,
    roughness: 0.9,
    metalness: 0.02,
    envMapIntensity: 0.08,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  const commMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: zoneTex.commercial,
    roughness: 0.92,
    metalness: 0.04,
    envMapIntensity: 0.08,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  const walkMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: zoneTex.walkway,
    roughness: 0.88,
    metalness: 0.02,
    envMapIntensity: 0.08,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  disposables.push(grassMat, plazaMat, commMat, walkMat);

  for (const z of map.zones) {
    if (z.p.length < 3) continue;
    const rawZg = new THREE.ShapeGeometry(makeShapeFromPoly(z.p), 1);
    rawZg.rotateX(-Math.PI / 2);
    const tile = z.k === 'g' ? 28 : z.k === 'p' ? 18 : 22;
    const zg = clipFlatZoneGeometryOutsideWater(rawZg, map.water, tile, 1.45);
    if (!zg) continue;
    const mat = z.k === 'g' ? grassMat : z.k === 'p' ? plazaMat : commMat;
    const y = z.k === 'p' ? 0.036 : z.k === 'g' ? 0.026 : 0.018;
    const zm = new THREE.Mesh(zg, mat);
    zm.position.y = y;
    group.add(zm);
    disposables.push(zg);
  }

  // Real pedestrian walkways (十八梯, 解放碑广场, 邹容路, 民族路, etc.) — excluded from tu===1 tunnels!
  if (map.walkways.length > 0) {
    const wPos: number[] = [];
    const wNorm: number[] = [];
    const wUv: number[] = [];
    const y = 0.048;
    const hw = 3.2;
    for (const wk of map.walkways) {
      for (let i = 0; i < wk.p.length - 1; i++) {
        const [ax, az] = wk.p[i];
        const [bx, bz] = wk.p[i + 1];
        const dx = bx - ax;
        const dz = bz - az;
        const len = Math.hypot(dx, dz);
        if (len < 0.3) continue;
        // Skip walkway segments that cut into any tu===1 tunnel interior!
        const mx = (ax + bx) * 0.5;
        const mz = (az + bz) * 0.5;
        if (
          isPointInTunnelExclusionZone(map, ax, az) ||
          isPointInTunnelExclusionZone(map, mx, mz) ||
          isPointInTunnelExclusionZone(map, bx, bz)
        ) {
          continue;
        }
        const ux = dx / len;
        const uz = dz / len;
        const px = -uz * hw;
        const pz = ux * hw;
        const vMax = len / 8;
        wPos.push(
          ax - px, y, az - pz,
          ax + px, y, az + pz,
          bx + px, y, bz + pz,
          ax - px, y, az - pz,
          bx + px, y, bz + pz,
          bx - px, y, bz - pz
        );
        for (let k = 0; k < 6; k++) wNorm.push(0, 1, 0);
        wUv.push(0, 0, 1, 0, 1, vMax, 0, 0, 1, vMax, 0, vMax);
      }
    }
    if (wPos.length > 0) {
      const wkGeo = new THREE.BufferGeometry();
      wkGeo.setAttribute('position', new THREE.Float32BufferAttribute(wPos, 3));
      wkGeo.setAttribute('normal', new THREE.Float32BufferAttribute(wNorm, 3));
      wkGeo.setAttribute('uv', new THREE.Float32BufferAttribute(wUv, 2));
      const wkMesh = new THREE.Mesh(wkGeo, walkMat);
      group.add(wkMesh);
      disposables.push(wkGeo);
    }
  }

  // 3. PROCEDURAL TREES (Parks + raw trees + Avenue Trees) & STREETLAMPS (InstancedMesh)
  const rng = makeRng(771122);
  const treePositions: Array<{ x: number; z: number; scale: number; tint: number }> = [];

  // Raw OSM tree points (exclude tu===1 tunnel corridors)
  for (const [tx, tz] of map.trees) {
    if (isPointInTunnelExclusionZone(map, tx, tz)) continue;
    treePositions.push({ x: tx, z: tz, scale: 1.05, tint: 0.92 });
  }

  // Helper to check if a point is inside any building bbox (fast safety reject)
  const nearAnyBuilding = (x: number, z: number, pad = 2.0): boolean => {
    for (const b of map.buildings) {
      if (b.isFloatingSkybridge) continue;
      if (
        x >= b.minX - pad &&
        x <= b.maxX + pad &&
        z >= b.minZ - pad &&
        z <= b.maxZ + pad
      ) {
        if (pointInRing2D(x, z, b.p)) return true;
      }
    }
    return false;
  };

  // Helper to check if a point sits on top of a road carriageway
  const onAnyRoadSurface = (x: number, z: number, pad = 1.2): boolean => {
    for (const r of map.roads) {
      if (r.isBridge) continue;
      const hw = r.width * 0.5 + pad;
      const hwSq = hw * hw;
      for (let i = 0; i < r.p.length - 1; i++) {
        const [ax, az] = r.p[i];
        const [bx, bz] = r.p[i + 1];
        if (
          x < Math.min(ax, bx) - hw ||
          x > Math.max(ax, bx) + hw ||
          z < Math.min(az, bz) - hw ||
          z > Math.max(az, bz) + hw
        ) continue;
        const dx = bx - ax;
        const dz = bz - az;
        const lsq = dx * dx + dz * dz;
        const t = lsq > 1e-6 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / lsq)) : 0;
        const ox = x - (ax + dx * t);
        const oz = z - (az + dz * t);
        if (ox * ox + oz * oz <= hwSq) return true;
      }
    }
    return false;
  };

  // Park grass zones (target ~360-480 park + raw trees)
  const grassZones = map.zones.filter((z) => z.k === 'g');
  for (const gz of grassZones) {
    if (treePositions.length >= 430) break;
    const areaApprox = (gz.maxX - gz.minX) * (gz.maxZ - gz.minZ);
    const tries = Math.min(48, Math.max(4, Math.floor(areaApprox / 1600)));
    let placed = 0;
    for (let t = 0; t < tries && placed < 18 && treePositions.length < 430; t++) {
      const tx = gz.minX + rng() * (gz.maxX - gz.minX);
      const tz = gz.minZ + rng() * (gz.maxZ - gz.minZ);
      if (!pointInRing2D(tx, tz, gz.p)) continue;
      if (pointInWater(tx, tz, map.water)) continue;
      if (isPointInTunnelExclusionZone(map, tx, tz)) continue;
      if (nearAnyBuilding(tx, tz, 2.2) || onAnyRoadSurface(tx, tz, 1.5)) continue;
      treePositions.push({
        x: tx,
        z: tz,
        scale: 0.8 + rng() * 0.65,
        tint: 0.72 + rng() * 0.45,
      });
      placed++;
    }
  }

  // Roadside avenue trees along main surface arterials (streetlamps use deterministic cityDetails.streetLamps)
  for (const r of map.roads) {
    if (r.isBridge || r.isTunnel || r.priority < 3) continue;
    const offset = r.width * 0.5 + 2.2;
    for (let i = 0; i < r.p.length - 1; i++) {
      const [ax, az] = r.p[i];
      const [bx, bz] = r.p[i + 1];
      const dx = bx - ax;
      const dz = bz - az;
      const len = Math.hypot(dx, dz);
      if (len < 18) continue;
      const ux = dx / len;
      const uz = dz / len;
      const step = r.priority >= 4 ? 38 : 48;
      for (let d = 12; d < len - 10; d += step) {
        const cx = ax + ux * d;
        const cz = az + uz * d;
        const side = ((Math.floor(d / step) + i) % 2 === 0) ? 1 : -1;
        // Avenue tree on outer sidewalk curb
        if (treePositions.length < 540 && rng() < 0.42) {
          const tx = cx + uz * (offset + 1.0) * side;
          const tz = cz - ux * (offset + 1.0) * side;
          if (
            !pointInWater(tx, tz, map.water) &&
            !isPointInTunnelExclusionZone(map, tx, tz) &&
            !nearAnyBuilding(tx, tz, 1.8) &&
            !onAnyRoadSurface(tx, tz, 1.0)
          ) {
            treePositions.push({
              x: tx,
              z: tz,
              scale: 0.72 + rng() * 0.42,
              tint: 0.78 + rng() * 0.35,
            });
          }
        }
      }
    }
  }

  // Build InstancedMesh trees (trunk + 2-tier foliage)
  const leafMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.92,
    metalness: 0.0,
    envMapIntensity: 0.05,
  });
  disposables.push(leafMat);
  if (treePositions.length > 0) {
    const count = treePositions.length;
    const trunkGeo = new THREE.CylinderGeometry(0.24, 0.38, 3.2, 6);
    trunkGeo.translate(0, 1.6, 0);
    const crownLowGeo = new THREE.DodecahedronGeometry(2.35, 0);
    crownLowGeo.scale(1, 0.85, 1);
    crownLowGeo.translate(0, 4.1, 0);
    const crownTopGeo = new THREE.DodecahedronGeometry(1.65, 0);
    crownTopGeo.scale(1, 0.9, 1);
    crownTopGeo.translate(0, 5.7, 0);

    const trunkMat = new THREE.MeshStandardMaterial({
      color: 0x4c3726,
      roughness: 0.96,
      envMapIntensity: 0.05,
    });

    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, count);
    const crownsLow = new THREE.InstancedMesh(crownLowGeo, leafMat, count);
    const crownsTop = new THREE.InstancedMesh(crownTopGeo, leafMat, count);

    const dummy = new THREE.Object3D();
    const col = new THREE.Color();
    for (let i = 0; i < count; i++) {
      const tp = treePositions[i];
      dummy.position.set(tp.x, 0, tp.z);
      dummy.rotation.set(0, (i * 1.7) % (Math.PI * 2), 0);
      dummy.scale.setScalar(tp.scale);
      dummy.updateMatrix();
      trunks.setMatrixAt(i, dummy.matrix);
      crownsLow.setMatrixAt(i, dummy.matrix);
      crownsTop.setMatrixAt(i, dummy.matrix);

      col.setRGB(0.14 * tp.tint, 0.34 * tp.tint, 0.14 * tp.tint);
      crownsLow.setColorAt(i, col);
      col.setRGB(0.20 * tp.tint, 0.44 * tp.tint, 0.18 * tp.tint);
      crownsTop.setColorAt(i, col);
    }
    trunks.instanceMatrix.needsUpdate = true;
    crownsLow.instanceMatrix.needsUpdate = true;
    crownsTop.instanceMatrix.needsUpdate = true;
    if (crownsLow.instanceColor) crownsLow.instanceColor.needsUpdate = true;
    if (crownsTop.instanceColor) crownsTop.instanceColor.needsUpdate = true;

    group.add(trunks, crownsLow, crownsTop);
    disposables.push(trunkGeo, crownLowGeo, crownTopGeo, trunkMat);
  }

  // 3B. URBAN CURVED-ARM METALLIC STREETLAMPS (InstancedMesh, ~38m spacing on outer sidewalk curb + 0.85..1.15m)
  const lampBulbMat = new THREE.MeshBasicMaterial({
    color: 0xe6ecf4,
    transparent: true,
    opacity: 0.95,
  });
  const lampHaloMat = new THREE.MeshBasicMaterial({
    color: 0xffcf70,
    transparent: true,
    opacity: 0.38,
    depthWrite: false,
  });
  let lampBulbsMesh: THREE.InstancedMesh | null = null;
  let lampHaloMesh: THREE.InstancedMesh | null = null;
  let lampGlowPoolMesh: THREE.InstancedMesh | null = null;
  let lampGlowPoolMat: THREE.MeshBasicMaterial | null = null;
  let lampPoleMat: THREE.MeshStandardMaterial | null = null;
  if (cityDetails.streetLamps.length > 0) {
    const count = cityDetails.streetLamps.length;
    // Sleek silver-gray metallic tapered mast + bolted base collar + curved gooseneck arm + cobra luminaire housing
    const poleGeo = new THREE.CylinderGeometry(0.075, 0.14, 6.4, 8);
    poleGeo.translate(0, 3.2, 0);
    const baseGeo = new THREE.CylinderGeometry(0.17, 0.23, 0.62, 8);
    baseGeo.translate(0, 0.31, 0);

    const armCurve = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(0, 6.18, 0),
      new THREE.Vector3(0, 7.26, 0.48),
      new THREE.Vector3(0, 7.12, 1.82)
    );
    const armGeo = new THREE.TubeGeometry(armCurve, 9, 0.052, 6, false);

    const headGeo = new THREE.BoxGeometry(0.32, 0.11, 0.68);
    headGeo.translate(0, 7.13, 1.86);

    const bulbGeo = new THREE.BoxGeometry(0.24, 0.07, 0.50);
    bulbGeo.translate(0, 7.05, 1.86);

    const haloGeo = new THREE.SphereGeometry(0.42, 8, 6);
    haloGeo.scale(1.0, 0.62, 1.3);
    haloGeo.translate(0, 6.96, 1.86);

    // Lightweight additive radial-gradient road glow pool directly beneath each luminaire (zero dynamic lights!)
    const lampGlowTex = createStreetLampGlowPoolTexture(maxAniso);
    const glowPoolGeo = new THREE.PlaneGeometry(12.2, 12.2);
    glowPoolGeo.rotateX(-Math.PI / 2);
    lampGlowPoolMat = new THREE.MeshBasicMaterial({
      map: lampGlowTex,
      color: 0xffd278,
      transparent: true,
      opacity: initialMode === 'night' ? 0.78 : initialMode === 'dusk' ? 0.30 : 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });

    lampPoleMat = new THREE.MeshStandardMaterial({
      color: 0xbcc6d2,
      roughness: 0.34,
      metalness: 0.72,
      envMapIntensity: 0.55,
    });
    const baseMat = new THREE.MeshStandardMaterial({
      color: 0x6c7785,
      roughness: 0.46,
      metalness: 0.62,
    });

    const poles = new THREE.InstancedMesh(poleGeo, lampPoleMat, count);
    const bases = new THREE.InstancedMesh(baseGeo, baseMat, count);
    const arms = new THREE.InstancedMesh(armGeo, lampPoleMat, count);
    const heads = new THREE.InstancedMesh(headGeo, lampPoleMat, count);
    lampBulbsMesh = new THREE.InstancedMesh(bulbGeo, lampBulbMat, count);
    lampHaloMesh = new THREE.InstancedMesh(haloGeo, lampHaloMat, count);
    lampGlowPoolMesh = new THREE.InstancedMesh(glowPoolGeo, lampGlowPoolMat, count);
    lampGlowPoolMesh.visible = initialMode !== 'day';

    const dummy = new THREE.Object3D();
    for (let i = 0; i < count; i++) {
      const lp = cityDetails.streetLamps[i];
      dummy.position.set(lp.x, 0, lp.z);
      dummy.rotation.set(0, lp.yaw, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      poles.setMatrixAt(i, dummy.matrix);
      bases.setMatrixAt(i, dummy.matrix);
      arms.setMatrixAt(i, dummy.matrix);
      heads.setMatrixAt(i, dummy.matrix);
      lampBulbsMesh.setMatrixAt(i, dummy.matrix);
      lampHaloMesh.setMatrixAt(i, dummy.matrix);

      // Center warm road glow pool directly beneath the cobra luminaire head (y = roadY + 0.035m)
      const roadY = map.roads[lp.roadIdx]?.yOffset ?? 0.24;
      const headX = lp.x + Math.sin(lp.yaw) * 1.86;
      const headZ = lp.z + Math.cos(lp.yaw) * 1.86;
      dummy.position.set(headX, roadY + 0.035, headZ);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      lampGlowPoolMesh.setMatrixAt(i, dummy.matrix);
    }
    poles.instanceMatrix.needsUpdate = true;
    bases.instanceMatrix.needsUpdate = true;
    arms.instanceMatrix.needsUpdate = true;
    heads.instanceMatrix.needsUpdate = true;
    lampBulbsMesh.instanceMatrix.needsUpdate = true;
    lampHaloMesh.instanceMatrix.needsUpdate = true;
    lampGlowPoolMesh.instanceMatrix.needsUpdate = true;
    group.add(poles, bases, arms, heads, lampBulbsMesh, lampHaloMesh, lampGlowPoolMesh);
    disposables.push(
      poleGeo,
      baseGeo,
      armGeo,
      headGeo,
      bulbGeo,
      haloGeo,
      glowPoolGeo,
      lampGlowTex,
      lampGlowPoolMat,
      lampPoleMat,
      baseMat,
      lampBulbMat,
      lampHaloMat
    );
  } else {
    disposables.push(lampBulbMat, lampHaloMat);
  }

  // 4. AUDITED BUS SHELTERS via InstancedMesh (ALL 4 corners verified off carriageways, crisp Chinese "重慶公交" sign)
  let busSignFaceMat: THREE.MeshStandardMaterial | null = null;
  if (cityDetails.busShelters.length > 0) {
    const validBusStops = cityDetails.busShelters;
    const count = validBusStops.length;
    const roofGeo = new THREE.BoxGeometry(1.6, 0.12, 4.2);
    roofGeo.translate(0, 2.55, 0);
    const postGeo = new THREE.BoxGeometry(0.14, 2.55, 0.14);
    const backGeo = new THREE.BoxGeometry(0.1, 1.9, 3.8);
    backGeo.translate(-0.68, 1.45, 0);
    const signGeo = new THREE.BoxGeometry(0.14, 0.85, 0.52);
    signGeo.translate(0.55, 2.15, 2.35);

    const frameMat = new THREE.MeshStandardMaterial({ color: 0x3b4856, roughness: 0.45, metalness: 0.7 });
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0x9cd8f5,
      transparent: true,
      opacity: 0.48,
      roughness: 0.12,
      metalness: 0.25,
    });
    const busStopTex = createBusStopSignTexture(maxAniso);
    busSignFaceMat = new THREE.MeshStandardMaterial({
      map: busStopTex,
      emissive: new THREE.Color(0xffffff),
      emissiveMap: busStopTex,
      emissiveIntensity: initialMode === 'night' ? 0.62 : initialMode === 'dusk' ? 0.34 : 0.08,
      roughness: 0.38,
      metalness: 0.12,
    });
    const busSignEdgeMat = new THREE.MeshStandardMaterial({
      color: 0x263140,
      roughness: 0.48,
      metalness: 0.65,
    });
    const busSignMaterials = [
      busSignFaceMat,
      busSignFaceMat,
      busSignEdgeMat,
      busSignEdgeMat,
      busSignEdgeMat,
      busSignEdgeMat,
    ];

    const roofs = new THREE.InstancedMesh(roofGeo, frameMat, count);
    const backs = new THREE.InstancedMesh(backGeo, glassMat, count);
    const posts = new THREE.InstancedMesh(postGeo, frameMat, count * 2);
    const signs = new THREE.InstancedMesh(signGeo, busSignMaterials, count);

    const dummy = new THREE.Object3D();
    for (let i = 0; i < count; i++) {
      const bs = validBusStops[i];
      dummy.position.set(bs.x, 0, bs.z);
      dummy.rotation.set(0, bs.yaw, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      roofs.setMatrixAt(i, dummy.matrix);
      backs.setMatrixAt(i, dummy.matrix);
      signs.setMatrixAt(i, dummy.matrix);

      for (let p = 0; p < 2; p++) {
        const zOff = p === 0 ? -1.8 : 1.8;
        dummy.position.set(
          bs.x - Math.cos(bs.yaw) * 0.65 + Math.sin(bs.yaw) * zOff,
          1.275,
          bs.z + Math.sin(bs.yaw) * 0.65 + Math.cos(bs.yaw) * zOff
        );
        dummy.rotation.set(0, bs.yaw, 0);
        dummy.updateMatrix();
        posts.setMatrixAt(i * 2 + p, dummy.matrix);
      }
    }
    roofs.instanceMatrix.needsUpdate = true;
    backs.instanceMatrix.needsUpdate = true;
    posts.instanceMatrix.needsUpdate = true;
    signs.instanceMatrix.needsUpdate = true;
    group.add(roofs, backs, posts, signs);
    disposables.push(
      roofGeo,
      postGeo,
      backGeo,
      signGeo,
      frameMat,
      glassMat,
      busStopTex,
      busSignFaceMat,
      busSignEdgeMat
    );
  }

  // 4B. WHITE CURBSIDE PARKING BAYS (2.1m x 5.2m) & STATIC PARKED VEHICLES (InstancedMesh, rows of 2..4 cars)
  let parkingBayLineMat: THREE.MeshStandardMaterial | null = null;
  let parkingBayPadMat: THREE.MeshStandardMaterial | null = null;
  if (cityDetails.parkingBays.length > 0) {
    const linePos: number[] = [];
    const lineNorm: number[] = [];
    const padPos: number[] = [];
    const padNorm: number[] = [];
    const lineW = 0.12;

    const pushLocalRect = (
      posArr: number[],
      normArr: number[],
      cx: number,
      cy: number,
      cz: number,
      rx: number,
      rz: number,
      fx: number,
      fz: number,
      lx0: number,
      lx1: number,
      lz0: number,
      lz1: number
    ) => {
      const x00 = cx + rx * lx0 + fx * lz0;
      const z00 = cz + rz * lx0 + fz * lz0;
      const x10 = cx + rx * lx1 + fx * lz0;
      const z10 = cz + rz * lx1 + fz * lz0;
      const x11 = cx + rx * lx1 + fx * lz1;
      const z11 = cz + rz * lx1 + fz * lz1;
      const x01 = cx + rx * lx0 + fx * lz1;
      const z01 = cz + rz * lx0 + fz * lz1;
      posArr.push(
        x00, cy, z00,
        x10, cy, z10,
        x11, cy, z11,
        x00, cy, z00,
        x11, cy, z11,
        x01, cy, z01
      );
      for (let k = 0; k < 6; k++) normArr.push(0, 1, 0);
    };

    for (const bay of cityDetails.parkingBays) {
      const fx = -Math.sin(bay.yaw);
      const fz = -Math.cos(bay.yaw);
      const rx = Math.cos(bay.yaw);
      const rz = -Math.sin(bay.yaw);
      const hw = bay.width * 0.5;
      const hl = bay.length * 0.5;
      const lineY = bay.y + 0.042;

      // Crisp 2.1m x 5.2m white painted curbside parking bay outline (4 strips)
      pushLocalRect(linePos, lineNorm, bay.x, lineY, bay.z, rx, rz, fx, fz, -hw, -hw + lineW, -hl, hl);
      pushLocalRect(linePos, lineNorm, bay.x, lineY, bay.z, rx, rz, fx, fz, hw - lineW, hw, -hl, hl);
      pushLocalRect(
        linePos,
        lineNorm,
        bay.x,
        lineY,
        bay.z,
        rx,
        rz,
        fx,
        fz,
        -hw + lineW,
        hw - lineW,
        hl - lineW,
        hl
      );
      pushLocalRect(
        linePos,
        lineNorm,
        bay.x,
        lineY,
        bay.z,
        rx,
        rz,
        fx,
        fz,
        -hw + lineW,
        hw - lineW,
        -hl,
        -hl + lineW
      );

      // Subtle dark asphalt lay-by pocket pad on < 9m curb-pocket streets so white bays sit cleanly on asphalt
      const ownerRoad = map.roads[bay.roadIdx];
      if (ownerRoad && ownerRoad.width < 9.0) {
        pushLocalRect(
          padPos,
          padNorm,
          bay.x,
          bay.y + 0.008,
          bay.z,
          rx,
          rz,
          fx,
          fz,
          -hw - 0.08,
          hw + 0.08,
          -hl - 0.12,
          hl + 0.12
        );
      }
    }

    if (padPos.length > 0) {
      const padGeo = new THREE.BufferGeometry();
      padGeo.setAttribute('position', new THREE.Float32BufferAttribute(padPos, 3));
      padGeo.setAttribute('normal', new THREE.Float32BufferAttribute(padNorm, 3));
      parkingBayPadMat = new THREE.MeshStandardMaterial({
        color: initialMode === 'day' ? 0x3b4048 : initialMode === 'dusk' ? 0x2a2e36 : 0x1e222b,
        roughness: 0.92,
        metalness: 0.04,
        polygonOffset: true,
        polygonOffsetFactor: -1,
      });
      group.add(new THREE.Mesh(padGeo, parkingBayPadMat));
      disposables.push(padGeo, parkingBayPadMat);
    }

    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(linePos, 3));
    lineGeo.setAttribute('normal', new THREE.Float32BufferAttribute(lineNorm, 3));
    parkingBayLineMat = new THREE.MeshStandardMaterial({
      color: initialMode === 'day' ? 0xf2f5f8 : initialMode === 'dusk' ? 0xcfd4dc : 0x9fa8b6,
      emissive: new THREE.Color(0x525c6e),
      emissiveIntensity: initialMode === 'night' ? 0.34 : initialMode === 'dusk' ? 0.16 : 0.04,
      roughness: 0.72,
      metalness: 0.02,
      polygonOffset: true,
      polygonOffsetFactor: -3,
    });
    group.add(new THREE.Mesh(lineGeo, parkingBayLineMat));
    disposables.push(lineGeo, parkingBayLineMat);
  }

  let parkedTailMat: THREE.MeshStandardMaterial | null = null;
  let parkedTaxiTopMat: THREE.MeshStandardMaterial | null = null;
  if (cityDetails.parkedCars.length > 0) {
    const parked = cityDetails.parkedCars;
    const count = parked.length;

    const lowerBodyGeo = new THREE.BoxGeometry(1.74, 0.34, 4.18);
    lowerBodyGeo.translate(0, 0.42, 0);
    const upperBodyGeo = new THREE.BoxGeometry(1.70, 0.34, 4.04);
    upperBodyGeo.translate(0, 0.72, 0.02);
    const cabinGeo = new THREE.BoxGeometry(1.48, 0.46, 2.02);
    cabinGeo.translate(0, 1.09, 0.22);
    const roofGeo = new THREE.BoxGeometry(1.40, 0.08, 1.72);
    roofGeo.translate(0, 1.35, 0.24);
    const wheelGeo = new THREE.CylinderGeometry(0.29, 0.29, 0.22, 10);
    wheelGeo.rotateZ(Math.PI / 2);
    const headLampGeo = new THREE.BoxGeometry(1.42, 0.11, 0.06);
    headLampGeo.translate(0, 0.70, -2.04);
    const tailLampGeo = new THREE.BoxGeometry(1.46, 0.11, 0.06);
    tailLampGeo.translate(0, 0.73, 2.05);

    const paintMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.32,
      metalness: 0.48,
      envMapIntensity: 0.65,
    });
    const lowerMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.45,
      metalness: 0.35,
      envMapIntensity: 0.45,
    });
    const cabinGlassMat = new THREE.MeshStandardMaterial({
      color: 0x1a2433,
      roughness: 0.15,
      metalness: 0.62,
      envMapIntensity: 0.85,
    });
    const wheelMat = new THREE.MeshStandardMaterial({
      color: 0x1d2026,
      roughness: 0.88,
      metalness: 0.1,
    });
    const headLampMat = new THREE.MeshStandardMaterial({
      color: 0xd8e2ec,
      roughness: 0.18,
      metalness: 0.25,
    });
    parkedTailMat = new THREE.MeshStandardMaterial({
      color: 0x99181c,
      emissive: new THREE.Color(0xc81e22),
      emissiveIntensity: initialMode === 'night' ? 0.55 : initialMode === 'dusk' ? 0.32 : 0.04,
      roughness: 0.28,
      metalness: 0.15,
    });

    const lowerMesh = new THREE.InstancedMesh(lowerBodyGeo, lowerMat, count);
    const upperMesh = new THREE.InstancedMesh(upperBodyGeo, paintMat, count);
    const cabinMesh = new THREE.InstancedMesh(cabinGeo, cabinGlassMat, count);
    const roofMesh = new THREE.InstancedMesh(roofGeo, paintMat, count);
    const wheelMesh = new THREE.InstancedMesh(wheelGeo, wheelMat, count * 4);
    const headMesh = new THREE.InstancedMesh(headLampGeo, headLampMat, count);
    const tailMesh = new THREE.InstancedMesh(tailLampGeo, parkedTailMat, count);

    const dummy = new THREE.Object3D();
    const col = new THREE.Color();
    const skirtCol = new THREE.Color();
    const wheelOffsets: Array<[number, number]> = [
      [-0.81, -1.28],
      [0.81, -1.28],
      [-0.81, 1.28],
      [0.81, 1.28],
    ];
    const taxiIndices: number[] = [];

    for (let i = 0; i < count; i++) {
      const pc = parked[i];
      const suv = Boolean(pc.isSuv && !pc.isTaxi);
      const cosY = Math.cos(pc.yaw);
      const sinY = Math.sin(pc.yaw);

      dummy.position.set(pc.x, pc.y + (suv ? 0.03 : 0), pc.z);
      dummy.rotation.set(0, pc.yaw, 0);
      dummy.scale.set(suv ? 1.03 : 1, suv ? 1.15 : 1, suv ? 1.03 : 1);
      dummy.updateMatrix();
      lowerMesh.setMatrixAt(i, dummy.matrix);

      dummy.position.set(pc.x, pc.y + (suv ? 0.08 : 0), pc.z);
      dummy.scale.set(suv ? 1.03 : 1, suv ? 1.24 : 1, suv ? 1.03 : 1);
      dummy.updateMatrix();
      upperMesh.setMatrixAt(i, dummy.matrix);

      // SUV greenhouse stretches farther back over the cargo bay and stands taller
      const cabBackOff = suv ? 0.28 : 0;
      dummy.position.set(
        pc.x + cabBackOff * sinY,
        pc.y + (suv ? 0.14 : 0),
        pc.z + cabBackOff * cosY
      );
      dummy.scale.set(suv ? 1.04 : 1, suv ? 1.20 : 1, suv ? 1.32 : 1);
      dummy.updateMatrix();
      cabinMesh.setMatrixAt(i, dummy.matrix);

      const roofBackOff = suv ? 0.30 : 0;
      dummy.position.set(
        pc.x + roofBackOff * sinY,
        pc.y + (suv ? 0.25 : 0),
        pc.z + roofBackOff * cosY
      );
      dummy.scale.set(suv ? 1.04 : 1, suv ? 1.25 : 1, suv ? 1.44 : 1);
      dummy.updateMatrix();
      roofMesh.setMatrixAt(i, dummy.matrix);

      dummy.position.set(pc.x, pc.y + (suv ? 0.12 : 0), pc.z);
      dummy.scale.set(suv ? 1.03 : 1, suv ? 1.15 : 1, suv ? 1.03 : 1);
      dummy.updateMatrix();
      headMesh.setMatrixAt(i, dummy.matrix);
      tailMesh.setMatrixAt(i, dummy.matrix);

      col.setHex(pc.bodyColorHex);
      upperMesh.setColorAt(i, col);
      roofMesh.setColorAt(i, col);

      if (pc.isTaxi) {
        // Chongqing signature yellow-top + teal-green lower rocker taxi livery
        skirtCol.setHex(0x137a6c);
        taxiIndices.push(i);
      } else {
        skirtCol.copy(col).multiplyScalar(0.74);
      }
      lowerMesh.setColorAt(i, skirtCol);

      const wheelScale = suv ? 1.12 : 1;
      const wheelY = pc.y + (suv ? 0.32 : 0.29);
      for (let w = 0; w < 4; w++) {
        const [lx, lz] = wheelOffsets[w];
        const lzS = suv ? lz * 1.04 : lz;
        dummy.position.set(
          pc.x + lx * cosY + lzS * sinY,
          wheelY,
          pc.z - lx * sinY + lzS * cosY
        );
        dummy.rotation.set(0, pc.yaw, 0);
        dummy.scale.set(1, wheelScale, wheelScale);
        dummy.updateMatrix();
        wheelMesh.setMatrixAt(i * 4 + w, dummy.matrix);
      }
    }

    lowerMesh.instanceMatrix.needsUpdate = true;
    upperMesh.instanceMatrix.needsUpdate = true;
    cabinMesh.instanceMatrix.needsUpdate = true;
    roofMesh.instanceMatrix.needsUpdate = true;
    wheelMesh.instanceMatrix.needsUpdate = true;
    headMesh.instanceMatrix.needsUpdate = true;
    tailMesh.instanceMatrix.needsUpdate = true;
    if (lowerMesh.instanceColor) lowerMesh.instanceColor.needsUpdate = true;
    if (upperMesh.instanceColor) upperMesh.instanceColor.needsUpdate = true;
    if (roofMesh.instanceColor) roofMesh.instanceColor.needsUpdate = true;

    group.add(lowerMesh, upperMesh, cabinMesh, roofMesh, wheelMesh, headMesh, tailMesh);
    disposables.push(
      lowerBodyGeo,
      upperBodyGeo,
      cabinGeo,
      roofGeo,
      wheelGeo,
      headLampGeo,
      tailLampGeo,
      paintMat,
      lowerMat,
      cabinGlassMat,
      wheelMat,
      headLampMat,
      parkedTailMat
    );

    if (taxiIndices.length > 0) {
      const taxiTopGeo = new THREE.BoxGeometry(0.46, 0.16, 0.20);
      taxiTopGeo.translate(0, 1.47, 0.06);
      parkedTaxiTopMat = new THREE.MeshStandardMaterial({
        color: 0xfff0b8,
        emissive: new THREE.Color(0xffcc44),
        emissiveIntensity: initialMode === 'night' ? 0.9 : initialMode === 'dusk' ? 0.5 : 0.06,
        roughness: 0.3,
        metalness: 0.1,
      });
      const taxiTopMesh = new THREE.InstancedMesh(taxiTopGeo, parkedTaxiTopMat, taxiIndices.length);
      for (let ti = 0; ti < taxiIndices.length; ti++) {
        const pc = parked[taxiIndices[ti]];
        dummy.position.set(pc.x, pc.y, pc.z);
        dummy.rotation.set(0, pc.yaw, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        taxiTopMesh.setMatrixAt(ti, dummy.matrix);
      }
      taxiTopMesh.instanceMatrix.needsUpdate = true;
      group.add(taxiTopMesh);
      disposables.push(taxiTopGeo, parkedTaxiTopMat);
    }
  }

  // 5. ICONIC CABLE-STAYED BRIDGE TOWERS (千厮门大桥 & 东水门大桥)
  const buildIconicBridgeTowers = () => {
    const targets: Array<{ name: string; towerHeight: number }> = [
      { name: '千厮门大桥', towerHeight: 84 },
      { name: '东水门大桥', towerHeight: 78 },
    ];
    const towerMat = new THREE.MeshStandardMaterial({
      color: 0xc93326, // Iconic Chongqing vermilion red-orange steel
      roughness: 0.42,
      metalness: 0.35,
      emissive: new THREE.Color(0x52120a),
      emissiveIntensity: 0.25,
    });
    const towerBaseConcreteMat = new THREE.MeshStandardMaterial({
      color: 0x8d95a2, // Monolithic gray concrete pile cap plunging continuously to y = -10.2m
      roughness: 0.86,
      metalness: 0.08,
      emissive: new THREE.Color(0x1a202c),
      emissiveIntensity: 0.22,
    });
    const towerBaseDarkMat = new THREE.MeshStandardMaterial({
      color: 0x323b46, // Dark river-wetted waterline immersion band (y = -4.5m .. -3.65m around WATER_Y = -4.2m)
      roughness: 0.44,
      metalness: 0.12,
      emissive: new THREE.Color(0x0b1118),
      emissiveIntensity: 0.12,
    });
    const cableMat = new THREE.LineBasicMaterial({
      color: 0xe6eaf0,
      transparent: true,
      opacity: 0.72,
    });
    disposables.push(towerMat, towerBaseConcreteMat, towerBaseDarkMat, cableMat);

    const cablePts: number[] = [];

    for (const tgt of targets) {
      const anchor = findIconicBridgeTowerAnchor(
        map.roads,
        map.water,
        tgt.name.slice(0, 3)
      );
      if (!anchor) continue;

      const { centerX, centerZ, deckY, ux, uz, perpX, perpZ, deckOuterHalf } = anchor;

      const tower = new THREE.Group();
      tower.position.set(centerX, 0, centerZ);
      tower.rotation.y = Math.atan2(ux, uz);

      const H = tgt.towerHeight;
      const waistY = H * 0.44;
      const baseSpread = deckOuterHalf + 2.8;
      const waistSpread = deckOuterHalf + 2.1;

      // Continuous red-orange A-frame twin-leg steel pylon plunging strictly down to bottomY = 0.2m
      // (embedded 0.6m into the topY = 0.8m concrete pile cap with zero gap)
      const makeLeg = (side: number, lower: boolean) => {
        const y0 = lower ? BRIDGE_TOWER_LEG_BOTTOM_Y : waistY;
        const y1 = lower ? waistY + 0.35 : H;
        const vSpan = placeVertical(y1, y0);
        const x0 = lower ? baseSpread * side : waistSpread * side;
        const x1 = lower ? waistSpread * side : 0.85 * side;
        const segLen = Math.hypot(x1 - x0, vSpan.height);
        const geo = new THREE.BoxGeometry(lower ? 3.2 : 2.8, segLen, lower ? 4.0 : 3.4);
        const mesh = new THREE.Mesh(geo, towerMat);
        mesh.position.set((x0 + x1) * 0.5, vSpan.centerY, 0);
        mesh.rotation.z = Math.atan2(-(x1 - x0), vSpan.height);
        disposables.push(geo);
        return mesh;
      };
      tower.add(makeLeg(-1, true), makeLeg(1, true), makeLeg(-1, false), makeLeg(1, false));

      // Lower steel crossbeam tightly cradling the 1.75m box girder soffit (deckY - 1.8)
      const lowerBeamSpan = placeVertical(deckY - 1.65, Math.max(0.55, deckY - 2.65));
      const lowerBeamGeo = new THREE.BoxGeometry(baseSpread * 2.08, lowerBeamSpan.height, 3.2);
      const lowerBeam = new THREE.Mesh(lowerBeamGeo, towerMat);
      lowerBeam.position.set(0, lowerBeamSpan.centerY, 0);
      tower.add(lowerBeam);
      disposables.push(lowerBeamGeo);

      // Upper architectural crossbeams above traffic clearance
      for (const [cy, bw] of [
        [waistY, waistSpread * 2.04],
        [H * 0.72, waistSpread * 1.15],
        [H * 0.88, waistSpread * 0.55],
      ] as Array<[number, number]>) {
        const cbGeo = new THREE.BoxGeometry(bw, 2.3, 3.1);
        const cb = new THREE.Mesh(cbGeo, towerMat);
        cb.position.set(0, cy, 0);
        tower.add(cb);
        disposables.push(cbGeo);
      }

      // Monolithic solid concrete pile cap plunging continuously from topY = +0.8m to bottomY = -10.2m
      // (height = 11.0m, centerY = -4.7m -> deeply buried 6.0m beneath opaque WATER_Y = -4.2m river!)
      const capSpan = placeVertical(BRIDGE_TOWER_CAP_TOP_Y, BRIDGE_TOWER_CAP_BOTTOM_Y);
      const capWidth = (baseSpread + 3.8) * 2;
      const capDepth = 11.2;
      const pileCapGeo = new THREE.BoxGeometry(capWidth, capSpan.height, capDepth);
      const pileCap = new THREE.Mesh(pileCapGeo, towerBaseConcreteMat);
      pileCap.position.set(0, capSpan.centerY, 0);
      tower.add(pileCap);
      disposables.push(pileCapGeo);

      // Continuous rounded upstream & downstream cutwater noses spanning full y = -10.2m .. +0.8m
      const cutwaterRadius = capDepth * 0.5;
      const cutwaterGeo = new THREE.CylinderGeometry(
        cutwaterRadius,
        cutwaterRadius,
        capSpan.height,
        16
      );
      for (const side of [-1, 1]) {
        const cw = new THREE.Mesh(cutwaterGeo, towerBaseConcreteMat);
        cw.position.set(side * (capWidth * 0.5), capSpan.centerY, 0);
        tower.add(cw);
      }
      disposables.push(cutwaterGeo);

      // Heavy concrete pedestal collars wrapping each red tower leg (bottomY=0.2) down to -10.2m
      const collarSpan = placeVertical(1.05, BRIDGE_TOWER_CAP_BOTTOM_Y);
      const collarGeo = new THREE.BoxGeometry(6.8, collarSpan.height, 8.6);
      for (const side of [-1, 1]) {
        const collar = new THREE.Mesh(collarGeo, towerBaseConcreteMat);
        collar.position.set(side * (baseSpread - 0.1), collarSpan.centerY, 0);
        tower.add(collar);
      }
      disposables.push(collarGeo);

      // Full-perimeter river-wetted dark waterline immersion band (y = WATER_Y - 0.3 = -4.5m .. WATER_Y + 0.55 = -3.65m)
      // Hugging flush (+0.08m proud) around BOTH the rectangular pile cap AND BOTH rounded cutwater noses
      // so the entry into the opaque -4.2m river is crisp, seamless, and never exposes a white bottom edge!
      const wetBandSpan = placeVertical(BRIDGE_WATERLINE_BAND_TOP_Y, BRIDGE_WATERLINE_BAND_BOTTOM_Y);
      const wetBandBoxGeo = new THREE.BoxGeometry(capWidth, wetBandSpan.height, capDepth + 0.16);
      const wetBandBox = new THREE.Mesh(wetBandBoxGeo, towerBaseDarkMat);
      wetBandBox.position.set(0, wetBandSpan.centerY, 0);
      tower.add(wetBandBox);
      disposables.push(wetBandBoxGeo);

      const wetBandNoseGeo = new THREE.CylinderGeometry(
        cutwaterRadius + 0.08,
        cutwaterRadius + 0.08,
        wetBandSpan.height,
        16
      );
      for (const side of [-1, 1]) {
        const wetNose = new THREE.Mesh(wetBandNoseGeo, towerBaseDarkMat);
        wetNose.position.set(side * (capWidth * 0.5), wetBandSpan.centerY, 0);
        tower.add(wetNose);
      }
      disposables.push(wetBandNoseGeo);

      // Red aviation beacon tip
      const beaconGeo = new THREE.SphereGeometry(0.95, 8, 6);
      const beaconMat = new THREE.MeshBasicMaterial({ color: 0xff2b20 });
      const beacon = new THREE.Mesh(beaconGeo, beaconMat);
      beacon.position.set(0, H + 1.5, 0);
      tower.add(beacon);
      disposables.push(beaconGeo, beaconMat);

      group.add(tower);

      // Fan of stay cables descending symmetrically from upper pylon to both outer deck edges
      const anchorYs = [H * 0.9, H * 0.82, H * 0.74, H * 0.66, H * 0.58];
      for (const dir of [-1, 1]) {
        for (let ci = 0; ci < anchorYs.length; ci++) {
          const ay = anchorYs[ci];
          const reach = 26 + ci * 22;
          for (const side of [-1, 1]) {
            const sideOff = (deckOuterHalf + 0.25) * side;
            const deckX = centerX + ux * reach * dir + perpX * sideOff;
            const deckZ = centerZ + uz * reach * dir + perpZ * sideOff;
            cablePts.push(centerX, ay, centerZ, deckX, deckY + 0.5, deckZ);
          }
        }
      }
    }

    if (cablePts.length > 0) {
      const cGeo = new THREE.BufferGeometry();
      cGeo.setAttribute('position', new THREE.Float32BufferAttribute(cablePts, 3));
      const cLines = new THREE.LineSegments(cGeo, cableMat);
      group.add(cLines);
      disposables.push(cGeo);
    }

    return { towerMat, towerBaseConcreteMat, towerBaseDarkMat };
  };
  const bridgeTowerMats = buildIconicBridgeTowers();

  // 6. 57 REAL TUNNELS -> Single-Source-of-Truth `tunnelWallSegments` + Airtight Ceiling + Chamfered Arched Portals
  const tunnelCeilingLightMat = new THREE.MeshBasicMaterial({ color: 0xffa642 });
  let tunnelDaylightMat: THREE.MeshBasicMaterial | null = null;
  disposables.push(tunnelCeilingLightMat);
  const buildTunnels = () => {
    const tunnelNetwork = getMapTunnelNetwork(map);
    if (tunnelNetwork.roads.length === 0) return;
    const tunnelWallSegments = getMapTunnelWallSegments(map);

    const wallPos: number[] = [];
    const wallNorm: number[] = [];
    const wallUv: number[] = [];
    const roofPos: number[] = [];
    const roofNorm: number[] = [];
    const roofUv: number[] = [];
    const chamferPos: number[] = [];
    const chamferNorm: number[] = [];
    const chamferUv: number[] = [];
    const amberStripPos: number[] = [];
    const amberStripNorm: number[] = [];
    const amberStripUv: number[] = [];
    const lightPositions: Array<{
      x: number;
      y: number;
      z: number;
      yaw: number;
      len: number;
      roadIdx: number;
    }> = [];

    const y0 = -0.15; // Slightly below road deck to eliminate floor seams
    const y1 = TUNNEL_INNER_HEIGHT; // 7.8m (>= 7.2m clear height for buses & chase camera)
    const yInnerWallTop = y1 + 0.5; // +0.5m upward overlap solidly into roof slab (zero light leak!)
    const wallThick = TUNNEL_WALL_THICK;
    const roofThick = 0.75;
    const chamferSize = 0.34; // Tight 45-deg concrete corner haunch flush along surviving tunnel walls

    // 1-to-1 Single-Source-of-Truth tunnel side walls (inner wall, outer wall, flush chamfer haunch & floor amber strips)
    for (const seg of tunnelWallSegments) {
      const uScale = Math.max(0.25, seg.length / 12);
      // Inner concrete wall (exact physical collision plane)
      pushQuadBothSides(
        wallPos, wallNorm, wallUv,
        seg.ax, y0, seg.az,
        seg.bx, y0, seg.bz,
        seg.bx, yInnerWallTop, seg.bz,
        seg.ax, yInnerWallTop, seg.az,
        uScale
      );
      // Matching exterior concrete shell
      pushQuadBothSides(
        wallPos, wallNorm, wallUv,
        seg.outerAx, y0, seg.outerAz,
        seg.outerBx, y0, seg.outerBz,
        seg.outerBx, y1 + roofThick, seg.outerBz,
        seg.outerAx, y1 + roofThick, seg.outerAz,
        uScale
      );
      // Amber-yellow reflective crash guide strip flush along inner wall (4cm inward),
      // recessed cleanly behind exposed portal hazard pillars (-0.81..+0.81m) so ends never protrude
      const inOff = 0.04;
      let stripTrimA = 0;
      let stripTrimB = 0;
      for (const portal of tunnelNetwork.portals) {
        const checkPortalEnd = (px: number, pz: number): number => {
          const dxP = px - portal.x;
          const dzP = pz - portal.z;
          const outD = dxP * portal.outX + dzP * portal.outZ;
          if (outD < -0.92 || outD > 1.35) return 0;
          const latD = Math.abs(-dxP * portal.outZ + dzP * portal.outX);
          if (latD > portal.halfWidth + 1.45) return 0;
          // Target at least 0.92m inward from portal plane (strictly behind -0.81m pillar back edge)
          return Math.max(0, outD + 0.92);
        };
        const tA = checkPortalEnd(seg.ax, seg.az);
        if (tA > stripTrimA) stripTrimA = tA;
        const tB = checkPortalEnd(seg.bx, seg.bz);
        if (tB > stripTrimB) stripTrimB = tB;
      }
      if (seg.length > stripTrimA + stripTrimB + 0.12) {
        const sAx = seg.ax + seg.ux * stripTrimA + seg.inNx * inOff;
        const sAz = seg.az + seg.uz * stripTrimA + seg.inNz * inOff;
        const sBx = seg.bx - seg.ux * stripTrimB + seg.inNx * inOff;
        const sBz = seg.bz - seg.uz * stripTrimB + seg.inNz * inOff;
        const stripUScale = Math.max(0.2, (seg.length - stripTrimA - stripTrimB) / 12);
        pushQuadBothSides(
          amberStripPos, amberStripNorm, amberStripUv,
          sAx, 0.24, sAz,
          sBx, 0.24, sBz,
          sBx, 0.46, sBz,
          sAx, 0.46, sAz,
          stripUScale
        );
      }
      // Flush ceiling corner chamfer strictly bound to surviving walls (ends recessed by overlap so
      // no oblique thin white plate ever protrudes past tunnel bends or Y-fork junctions!)
      if (seg.length > 0.95) {
        const endTrim = Math.min(TUNNEL_WALL_VERTEX_OVERLAP, seg.length * 0.24);
        const cAx = seg.ax + seg.ux * endTrim;
        const cAz = seg.az + seg.uz * endTrim;
        const cBx = seg.bx - seg.ux * endTrim;
        const cBz = seg.bz - seg.uz * endTrim;
        const chBotY = y1 - chamferSize;
        const chTopY = y1 - 0.008;
        const wallInset = 0.015;
        pushBevelQuadBothSides(
          chamferPos, chamferNorm, chamferUv,
          cAx + seg.inNx * wallInset, chBotY, cAz + seg.inNz * wallInset,
          cBx + seg.inNx * wallInset, chBotY, cBz + seg.inNz * wallInset,
          cBx + seg.inNx * chamferSize, chTopY, cBz + seg.inNz * chamferSize,
          cAx + seg.inNx * chamferSize, chTopY, cAz + seg.inNz * chamferSize,
          uScale
        );
      }
    }

    // Track exposed portal endpoints so interior connected road joints overlap cleanly without protruding past portals
    const exposedPortalKeys = new Set<string>();
    for (const portal of tunnelNetwork.portals) {
      exposedPortalKeys.add(`${portal.roadIdx}:${portal.end}`);
    }

    // Airtight ceiling slabs, 45-deg upper wall-ceiling haunches, gap connectors, junction caps & ceiling lights
    const pushRoofDisc = (cx: number, cz: number, radius: number, segs = 16) => {
      const yRoofTop = y1 + roofThick;
      for (let s = 0; s < segs; s++) {
        const a0 = (s / segs) * Math.PI * 2;
        const a1 = ((s + 1) / segs) * Math.PI * 2;
        const x0 = cx + Math.cos(a0) * radius;
        const z0 = cz + Math.sin(a0) * radius;
        const x1 = cx + Math.cos(a1) * radius;
        const z1 = cz + Math.sin(a1) * radius;
        // Top exterior roof (+Y)
        roofPos.push(cx, yRoofTop, cz, x1, yRoofTop, z1, x0, yRoofTop, z0);
        for (let k = 0; k < 3; k++) roofNorm.push(0, 1, 0);
        roofUv.push(0.5, 0.5, 1, 0.5, 0.5, 1);
        // Bottom interior ceiling (-Y)
        roofPos.push(cx, y1, cz, x0, y1, z0, x1, y1, z1);
        for (let k = 0; k < 3; k++) roofNorm.push(0, -1, 0);
        roofUv.push(0.5, 0.5, 0.5, 1, 1, 0.5);
      }
    };

    for (const chain of tunnelNetwork.chains) {
      for (let rLocal = 0; rLocal < chain.roads.length; rLocal++) {
        const tr = chain.roads[rLocal];
        const roadIdx = chain.roadIndices[rLocal];
        const vhw =
          tunnelNetwork.roadVertexHalfWidths.get(roadIdx) ??
          new Array<number>(tr.p.length).fill(getTunnelInnerHalfWidth(tr));
        const vCount = tr.p.length;

        const startIsExposed = exposedPortalKeys.has(`${roadIdx}:0`);
        const endIsExposed = exposedPortalKeys.has(`${roadIdx}:1`);

        // Compute mitered vertex perpendiculars matching tunnelWallSegments 1-to-1 (including 2-way road joints!)
        const segDirs: Array<[number, number]> = [];
        for (let i = 0; i < vCount - 1; i++) {
          const dx = tr.p[i + 1][0] - tr.p[i][0];
          const dz = tr.p[i + 1][1] - tr.p[i][1];
          const len = Math.hypot(dx, dz);
          segDirs.push(len >= 0.25 ? [dx / len, dz / len] : [0, 0]);
        }

        const miterX = new Float64Array(vCount);
        const miterZ = new Float64Array(vCount);
        for (let v = 0; v < vCount; v++) {
          if (v === 0) {
            const jm = tunnelNetwork.jointMiters.get(`${roadIdx}:0`);
            if (jm) {
              miterX[v] = jm.mx;
              miterZ[v] = jm.mz;
              continue;
            }
          } else if (v === vCount - 1) {
            const jm = tunnelNetwork.jointMiters.get(`${roadIdx}:1`);
            if (jm) {
              miterX[v] = jm.mx;
              miterZ[v] = jm.mz;
              continue;
            }
          }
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
              const cosHalf = Math.max(0.74, uxM * p1x + uzM * p1z);
              const sc = Math.min(1.35, 1 / cosHalf);
              miterX[v] = uxM * sc;
              miterZ[v] = uzM * sc;
            } else {
              miterX[v] = p1x;
              miterZ[v] = p1z;
            }
          } else if (hasNext) {
            miterX[v] = -nextDir![1];
            miterZ[v] = nextDir![0];
          } else if (hasPrev) {
            miterX[v] = -prevDir![1];
            miterZ[v] = prevDir![0];
          }
        }

        for (let i = 0; i < vCount - 1; i++) {
          const [rawAx, rawAz] = tr.p[i];
          const [rawBx, rawBz] = tr.p[i + 1];
          const dxRaw = rawBx - rawAx;
          const dzRaw = rawBz - rawAz;
          const len = Math.hypot(dxRaw, dzRaw);
          if (len < 0.25) continue;
          const ux = dxRaw / len;
          const uz = dzRaw / len;

          const hwA = vhw[i];
          const hwB = vhw[i + 1];
          const outerHwA = hwA + wallThick;
          const outerHwB = hwB + wallThick;
          const ceilInnerHwA = hwA + 0.35;
          const ceilInnerHwB = hwB + 0.35;

          const extStart = i > 0 || !startIsExposed ? TUNNEL_WALL_VERTEX_OVERLAP : 0;
          const extEnd = i < vCount - 2 || !endIsExposed ? TUNNEL_WALL_VERTEX_OVERLAP : 0;
          const ax = rawAx - ux * extStart;
          const az = rawAz - uz * extStart;
          const bx = rawBx + ux * extEnd;
          const bz = rawBz + uz * extEnd;

          const maX = miterX[i];
          const maZ = miterZ[i];
          const mbX = miterX[i + 1];
          const mbZ = miterZ[i + 1];

          const aOutX = maX * outerHwA, aOutZ = maZ * outerHwA;
          const bOutX = mbX * outerHwB, bOutZ = mbZ * outerHwB;
          const aCeilX = maX * ceilInnerHwA, aCeilZ = maZ * ceilInnerHwA;
          const bCeilX = mbX * ceilInnerHwB, bCeilZ = mbZ * ceilInnerHwB;

          const yaw = Math.atan2(ux, uz);
          const uScale = Math.max(0.4, (len + extStart + extEnd) / 12);

          // Airtight Hollow Ceiling Slab (outer top at y1 + roofThick, inner ceiling widened +0.35m into walls)
          const yRoofTop = y1 + roofThick;
          roofPos.push(
            ax - aOutX, yRoofTop, az - aOutZ,
            ax + aOutX, yRoofTop, az + aOutZ,
            bx + bOutX, yRoofTop, bz + bOutZ,
            ax - aOutX, yRoofTop, az - aOutZ,
            bx + bOutX, yRoofTop, bz + bOutZ,
            bx - bOutX, yRoofTop, bz - bOutZ,
            ax - aCeilX, y1, az - aCeilZ,
            bx + bCeilX, y1, bz + bCeilZ,
            ax + aCeilX, y1, az + aCeilZ,
            ax - aCeilX, y1, az - aCeilZ,
            bx - bCeilX, y1, bz - bCeilZ,
            bx + bCeilX, y1, bz + bCeilZ
          );
          for (let k = 0; k < 6; k++) roofNorm.push(0, 1, 0);
          for (let k = 0; k < 6; k++) roofNorm.push(0, -1, 0);
          roofUv.push(0, 0, 1, 0, 1, uScale, 0, 0, 1, uScale, 0, uScale);
          roofUv.push(0, 0, 1, uScale, 1, 0, 0, 0, 0, uScale, 1, uScale);

          // Twin-row flush ceiling-mounted warm-orange tunnel LED luminaire bars every ~20m:
          // strictly horizontal, parallel to segment tangent, flush against y1 = 7.80m ceiling slab,
          // clear of exposed portals (>= 8m) & multi-road junction caps, and deduplicated across crossing bores!
          if (len >= 10.0) {
            const steps = Math.max(1, Math.floor(len / 20));
            const laneLightOff = Math.min(1.95, ((hwA + hwB) * 0.5) * 0.40);
            const fixLen = Math.min(2.2, Math.max(1.3, (len / steps) * 0.18));
            const pxL = -uz * laneLightOff;
            const pzL = ux * laneLightOff;
            for (let s = 0; s < steps; s++) {
              const t = (s + 0.5) / steps;
              // Keep clear of sharp segment bend vertices (>= 3.5m from segment endpoints)
              if (t * len < 3.5 || (1 - t) * len < 3.5) continue;
              const cx = rawAx + dxRaw * t;
              const cz = rawAz + dzRaw * t;

              // Skip inside or immediately adjacent to exposed portal archways (< 8.5m)
              let nearPortalOrCap = false;
              for (const portal of tunnelNetwork.portals) {
                if ((cx - portal.x) ** 2 + (cz - portal.z) ** 2 < 8.5 * 8.5) {
                  nearPortalOrCap = true;
                  break;
                }
              }
              if (nearPortalOrCap) continue;

              // Skip inside circular multi-road junction caps so crossing bores never show oblique lights
              for (const cap of chain.junctionCaps) {
                const capClear = cap.radius + 1.8;
                if ((cx - cap.x) ** 2 + (cz - cap.z) ** 2 < capClear * capClear) {
                  nearPortalOrCap = true;
                  break;
                }
              }
              if (nearPortalOrCap) continue;

              for (const side of [-1, 1]) {
                const lx = cx + pxL * side;
                const lz = cz + pzL * side;
                // Deduplicate against lights already placed by overlapping/crossing tunnel roads
                let overlapsOtherRoad = false;
                for (const prev of lightPositions) {
                  if (prev.roadIdx === roadIdx) continue;
                  if ((lx - prev.x) ** 2 + (lz - prev.z) ** 2 < 6.5 * 6.5) {
                    overlapsOtherRoad = true;
                    break;
                  }
                }
                if (overlapsOtherRoad) continue;
                lightPositions.push({
                  x: lx,
                  y: y1 - 0.025,
                  z: lz,
                  yaw,
                  len: fixLen,
                  roadIdx,
                });
              }
            }
          }
        }
      }

      // Smooth ceiling & chamfer bridge across any <= 16m connected gap
      for (const conn of chain.connectors) {
        const dx = conn.bx - conn.ax;
        const dz = conn.bz - conn.az;
        const len = Math.hypot(dx, dz);
        if (len < 0.2) continue;
        const ux = dx / len;
        const uz = dz / len;
        const px = -uz;
        const pz = ux;
        const ext = TUNNEL_WALL_VERTEX_OVERLAP;
        const ax = conn.ax - ux * ext;
        const az = conn.az - uz * ext;
        const bx = conn.bx + ux * ext;
        const bz = conn.bz + uz * ext;
        const yRoofTop = y1 + roofThick;
        const uScale = Math.max(0.4, (len + ext * 2) / 12);
        const aOutX = px * (conn.hwA + wallThick), aOutZ = pz * (conn.hwA + wallThick);
        const bOutX = px * (conn.hwB + wallThick), bOutZ = pz * (conn.hwB + wallThick);
        const aCeilX = px * (conn.hwA + 0.35), aCeilZ = pz * (conn.hwA + 0.35);
        const bCeilX = px * (conn.hwB + 0.35), bCeilZ = pz * (conn.hwB + 0.35);

        roofPos.push(
          ax - aOutX, yRoofTop, az - aOutZ,
          ax + aOutX, yRoofTop, az + aOutZ,
          bx + bOutX, yRoofTop, bz + bOutZ,
          ax - aOutX, yRoofTop, az - aOutZ,
          bx + bOutX, yRoofTop, bz + bOutZ,
          bx - bOutX, yRoofTop, bz - bOutZ,
          ax - aCeilX, y1, az - aCeilZ,
          bx + bCeilX, y1, bz + bCeilZ,
          ax + aCeilX, y1, az + aCeilZ,
          ax - aCeilX, y1, az - aCeilZ,
          bx - bCeilX, y1, bz - bCeilZ,
          bx + bCeilX, y1, bz + bCeilZ
        );
        for (let k = 0; k < 6; k++) roofNorm.push(0, 1, 0);
        for (let k = 0; k < 6; k++) roofNorm.push(0, -1, 0);
        roofUv.push(0, 0, 1, 0, 1, uScale, 0, 0, 1, uScale, 0, uScale);
        roofUv.push(0, 0, 1, uScale, 1, 0, 0, 0, 0, uScale, 1, uScale);
      }

      // Airtight circular roof/ceiling junction caps sealing multi-road underground fork corners
      for (const cap of chain.junctionCaps) {
        pushRoofDisc(cap.x, cap.z, cap.radius, 16);
      }
    }

    // Hollow Arched Portal Frames STRICTLY at exposed chain ends (NO transverse blocking walls!)
    const wallTex = createTunnelWallTexture(maxAniso);
    const hazardTex = createHazardStripeTexture(maxAniso);
    const portalConcreteMat = new THREE.MeshStandardMaterial({
      color: 0xa4acb8,
      roughness: 0.85,
      metalness: 0.08,
    });
    const portalArchRingMat = new THREE.MeshStandardMaterial({
      color: 0xc8d0dc, // Lighter decorative arch crown & beveled cornice molding catching portal light
      emissive: new THREE.Color(0x222936),
      emissiveIntensity: 0.28,
      roughness: 0.76,
      metalness: 0.1,
    });
    const pillarBaseHazardMat = new THREE.MeshStandardMaterial({
      map: hazardTex,
      roughness: 0.72,
      metalness: 0.05,
    });
    // Shorten upper pillars so their top meets the 45-deg chamfered facade cleanly (y = 2.4..8.55m)
    const pillarUpperSpan = placeVertical(8.55, 2.4);
    const pillarUpperGeo = new THREE.BoxGeometry(1.18, pillarUpperSpan.height, 1.6);
    const pillarBaseSpan = placeVertical(2.4, 0.0);
    const pillarBaseGeo = new THREE.BoxGeometry(1.22, pillarBaseSpan.height, 1.62);
    const signTexCache = new Map<string, THREE.CanvasTexture>();
    const placedSignCoords: Vec2Tuple[] = [];
    disposables.push(
      wallTex,
      hazardTex,
      portalConcreteMat,
      portalArchRingMat,
      pillarBaseHazardMat,
      pillarUpperGeo,
      pillarBaseGeo
    );

    // Helper: creates (1) gentle inner arched spandrel & white/light concrete arch ring,
    // plus (2) beveled-corner upper exterior facade & decorative architrave cornice molding
    // replacing the flat rectangular slab while keeping the blue Chinese sign 100% crisp.
    const buildPortalArchMeshes = (hw: number) => {
      const archSegs = 12;
      const ySpring = 5.05;
      const yCrown = 6.85;
      const yArchAt = (u: number) => yCrown - (yCrown - ySpring) * (u * u);

      // 1. Curved upper spandrel haunches filling corners between portal frame & arch curve
      const spandrelShape = new THREE.Shape();
      spandrelShape.moveTo(-hw - 0.12, 6.96);
      spandrelShape.lineTo(hw + 0.12, 6.96);
      spandrelShape.lineTo(hw + 0.12, ySpring);
      for (let i = archSegs; i >= 0; i--) {
        const u = -1 + (2 * i) / archSegs;
        spandrelShape.lineTo(u * hw, yArchAt(u));
      }
      spandrelShape.lineTo(-hw - 0.12, ySpring);
      spandrelShape.closePath();

      const spandrelGeo = new THREE.ExtrudeGeometry(spandrelShape, {
        depth: 1.56,
        bevelEnabled: false,
        steps: 1,
      });
      spandrelGeo.translate(0, 0, -0.78);
      disposables.push(spandrelGeo);

      // 2. Decorative inner white/light-gray concrete arch crown trim ring (z <= 0.84 < sign 0.90)
      const ringThickness = 0.34;
      const ringShape = new THREE.Shape();
      for (let i = 0; i <= archSegs; i++) {
        const u = -1 + (2 * i) / archSegs;
        const x = u * (hw + 0.08);
        const y = yArchAt(u);
        if (i === 0) ringShape.moveTo(x, y);
        else ringShape.lineTo(x, y);
      }
      for (let i = archSegs; i >= 0; i--) {
        const u = -1 + (2 * i) / archSegs;
        const x = u * (hw + 0.24);
        const y = Math.min(7.16, yArchAt(u) + ringThickness);
        ringShape.lineTo(x, y);
      }
      ringShape.closePath();

      const ringGeo = new THREE.ExtrudeGeometry(ringShape, {
        depth: 1.66,
        bevelEnabled: false,
        steps: 1,
      });
      ringGeo.translate(0, 0, -0.82);
      disposables.push(ringGeo);

      // 3. Chamfered-corner exterior architrave facade (softens blunt rectangular top slab)
      const halfOut = hw + 1.18;
      const cornerBevel = 0.88;
      const yBeamBot = 6.9;
      const ySideTop = 8.55;
      const yTopShoulder = 9.42;
      const yCenterCrown = 9.72;
      const crownHalfW = Math.min(halfOut - cornerBevel - 0.5, hw * 0.65);

      const facadeShape = new THREE.Shape();
      facadeShape.moveTo(-halfOut, yBeamBot);
      facadeShape.lineTo(halfOut, yBeamBot);
      facadeShape.lineTo(halfOut, ySideTop);
      facadeShape.lineTo(halfOut - cornerBevel, yTopShoulder);
      facadeShape.lineTo(crownHalfW, yCenterCrown);
      facadeShape.lineTo(-crownHalfW, yCenterCrown);
      facadeShape.lineTo(-(halfOut - cornerBevel), yTopShoulder);
      facadeShape.lineTo(-halfOut, ySideTop);
      facadeShape.closePath();

      const facadeGeo = new THREE.ExtrudeGeometry(facadeShape, {
        depth: 1.64,
        bevelEnabled: false,
        steps: 1,
      });
      facadeGeo.translate(0, 0, -0.82);
      disposables.push(facadeGeo);

      // 4. Decorative concrete coping / architrave top molding cornice tracing the chamfered top profile
      const cThick = 0.26;
      const corniceShape = new THREE.Shape();
      corniceShape.moveTo(-halfOut - 0.14, ySideTop - 0.08);
      corniceShape.lineTo(-(halfOut - cornerBevel), yTopShoulder);
      corniceShape.lineTo(-crownHalfW, yCenterCrown);
      corniceShape.lineTo(crownHalfW, yCenterCrown);
      corniceShape.lineTo(halfOut - cornerBevel, yTopShoulder);
      corniceShape.lineTo(halfOut + 0.14, ySideTop - 0.08);
      corniceShape.lineTo(halfOut + 0.14, ySideTop + cThick - 0.06);
      corniceShape.lineTo(halfOut - cornerBevel + 0.06, yTopShoulder + cThick);
      corniceShape.lineTo(crownHalfW, yCenterCrown + cThick);
      corniceShape.lineTo(-crownHalfW, yCenterCrown + cThick);
      corniceShape.lineTo(-(halfOut - cornerBevel + 0.06), yTopShoulder + cThick);
      corniceShape.lineTo(-halfOut - 0.14, ySideTop + cThick - 0.06);
      corniceShape.closePath();

      const corniceGeo = new THREE.ExtrudeGeometry(corniceShape, {
        depth: 1.72,
        bevelEnabled: false,
        steps: 1,
      });
      corniceGeo.translate(0, 0, -0.86); // Front face sits at z = +0.86m (strictly behind sign at z = +0.90m)
      disposables.push(corniceGeo);

      return {
        spandrelMesh: new THREE.Mesh(spandrelGeo, portalConcreteMat),
        ringMesh: new THREE.Mesh(ringGeo, portalArchRingMat),
        facadeMesh: new THREE.Mesh(facadeGeo, portalConcreteMat),
        corniceMesh: new THREE.Mesh(corniceGeo, portalArchRingMat),
      };
    };

    for (const portal of tunnelNetwork.portals) {
      const hw = portal.halfWidth;
      const portalGroup = new THREE.Group();
      portalGroup.position.set(portal.x, 0, portal.z);
      portalGroup.rotation.y = portal.yaw;

      // Left & Right hollow portal pillars (center 100% open & unobstructed; omit inner pillar if parallel bore overlaps)
      const pillarOffset = hw + 0.58;
      for (const side of [-1, 1] as const) {
        if (side === -1 && portal.omitLeftPillar) continue;
        if (side === 1 && portal.omitRightPillar) continue;

        const baseMesh = new THREE.Mesh(pillarBaseGeo, pillarBaseHazardMat);
        baseMesh.position.set(side * pillarOffset, pillarBaseSpan.centerY, 0);
        portalGroup.add(baseMesh);

        const upperMesh = new THREE.Mesh(pillarUpperGeo, portalConcreteMat);
        upperMesh.position.set(side * pillarOffset, pillarUpperSpan.centerY, 0);
        portalGroup.add(upperMesh);
      }

      // Beveled-corner exterior architrave facade + decorative coping cornice + inner arched spandrel & white arch ring
      const { spandrelMesh, ringMesh, facadeMesh, corniceMesh } = buildPortalArchMeshes(hw);
      portalGroup.add(facadeMesh, corniceMesh, spandrelMesh, ringMesh);

      // High-contrast blue nameplate sign ("臨江門地下道" + "限高 4.5m") cleanly mounted proud of architrave
      const tooClose = placedSignCoords.some((c) => Math.hypot(c[0] - portal.x, c[1] - portal.z) < 3.0);
      if (!tooClose) {
        placedSignCoords.push([portal.x, portal.z]);
        let signTex = signTexCache.get(portal.name);
        if (!signTex) {
          signTex = createTunnelSignTexture(portal.name);
          signTexCache.set(portal.name, signTex);
          disposables.push(signTex);
        }
        const signW = Math.min(9.2, hw * 1.72);
        const signH = signW * (148 / 512);
        const signGeo = new THREE.PlaneGeometry(signW, Math.max(1.9, signH));
        const signMat = new THREE.MeshBasicMaterial({ map: signTex, side: THREE.DoubleSide });
        const signMesh = new THREE.Mesh(signGeo, signMat);
        signMesh.position.set(0, 8.24, 0.9);
        portalGroup.add(signMesh);
        disposables.push(signGeo, signMat);
      }

      group.add(portalGroup);
    }

    if (wallPos.length > 0) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(wallPos, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(wallNorm, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(wallUv, 2));
      const mat = new THREE.MeshStandardMaterial({
        map: wallTex,
        color: 0xd8dde5,
        emissive: new THREE.Color(0x28303b),
        emissiveIntensity: 0.42,
        roughness: 0.88,
        metalness: 0.06,
      });
      const mesh = new THREE.Mesh(geo, mat);
      group.add(mesh);
      disposables.push(geo, mat);
    }

    if (roofPos.length > 0) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(roofPos, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(roofNorm, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(roofUv, 2));
      const mat = new THREE.MeshStandardMaterial({
        color: 0x6f7785,
        emissive: new THREE.Color(0x1e242e),
        emissiveIntensity: 0.25,
        roughness: 0.9,
        metalness: 0.08,
      });
      const mesh = new THREE.Mesh(geo, mat);
      group.add(mesh);
      disposables.push(geo, mat);
    }

    if (chamferPos.length > 0) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(chamferPos, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(chamferNorm, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(chamferUv, 2));
      const mat = new THREE.MeshStandardMaterial({
        color: 0x767f8c,
        emissive: new THREE.Color(0x1f2530),
        emissiveIntensity: 0.28,
        roughness: 0.9,
        metalness: 0.06,
      });
      const mesh = new THREE.Mesh(geo, mat);
      group.add(mesh);
      disposables.push(geo, mat);
    }

    if (amberStripPos.length > 0) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(amberStripPos, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(amberStripNorm, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(amberStripUv, 2));
      const mat = new THREE.MeshBasicMaterial({ color: 0xf4b93a });
      const mesh = new THREE.Mesh(geo, mat);
      group.add(mesh);
      disposables.push(geo, mat);
    }

    if (lightPositions.length > 0) {
      // Strictly horizontal, flush ceiling-mounted luminaire housing (top flush at y1 = 7.80m, diffuser recessed flush)
      const housingGeo = new THREE.BoxGeometry(0.54, 0.05, 1);
      const housingMat = new THREE.MeshStandardMaterial({
        color: 0x2e3540,
        roughness: 0.6,
        metalness: 0.45,
      });
      const lgGeo = new THREE.BoxGeometry(0.34, 0.014, 0.88);
      const housingMesh = new THREE.InstancedMesh(housingGeo, housingMat, lightPositions.length);
      const lgMesh = new THREE.InstancedMesh(lgGeo, tunnelCeilingLightMat, lightPositions.length);
      const dummy = new THREE.Object3D();
      for (let i = 0; i < lightPositions.length; i++) {
        const lp = lightPositions[i];
        dummy.position.set(lp.x, lp.y, lp.z);
        dummy.rotation.set(0, lp.yaw, 0);
        dummy.scale.set(1, 1, lp.len);
        dummy.updateMatrix();
        housingMesh.setMatrixAt(i, dummy.matrix);

        dummy.position.set(lp.x, lp.y - 0.026, lp.z);
        dummy.updateMatrix();
        lgMesh.setMatrixAt(i, dummy.matrix);
      }
      housingMesh.instanceMatrix.needsUpdate = true;
      lgMesh.instanceMatrix.needsUpdate = true;
      group.add(housingMesh, lgMesh);
      disposables.push(housingGeo, housingMat, lgGeo);
    }

    // 6B. UNDERGROUND TUNNEL EXIT GUIDANCE SYSTEM (v1.1.2):
    // - Overhead hanging glowing green exit lightboxes (`emissiveMap`, `emissiveIntensity = 1.25`, bottomY = 5.40m)
    // - Luminous road-surface exit guidance arrows ("出口 ↗ / ↖ / ↑")
    // - Daylight spill transition glow pouring into open-air exit portals
    const tunnelGuidance = getMapTunnelGuidancePlan(map);

    if (tunnelGuidance.exitSigns.length > 0) {
      const exitFrameMat = new THREE.MeshStandardMaterial({
        color: 0x1c252d,
        roughness: 0.52,
        metalness: 0.55,
      });
      const hangerRodMat = new THREE.MeshStandardMaterial({
        color: 0x3b444f,
        roughness: 0.45,
        metalness: 0.65,
      });
      const hangerUnitGeo = new THREE.CylinderGeometry(0.032, 0.032, 1.0, 6);
      const exitFaceMatCache = new Map<string, THREE.MeshStandardMaterial>();
      disposables.push(exitFrameMat, hangerRodMat, hangerUnitGeo);

      const totalRods = tunnelGuidance.exitSigns.length * 2;
      const hangerInst = new THREE.InstancedMesh(hangerUnitGeo, hangerRodMat, totalRods);
      const rodDummy = new THREE.Object3D();
      let rodIdx = 0;

      for (const es of tunnelGuidance.exitSigns) {
        const texKey = `${es.arrow}|${es.title}|${es.subtitle}|${es.secondaryLine ?? ''}`;
        let faceMat = exitFaceMatCache.get(texKey);
        if (!faceMat) {
          const exitTex = createTunnelExitSignTexture(
            es.arrow,
            es.title,
            es.subtitle,
            es.secondaryLine,
            maxAniso
          );
          faceMat = new THREE.MeshStandardMaterial({
            map: exitTex,
            emissive: new THREE.Color(0xffffff),
            emissiveMap: exitTex,
            emissiveIntensity: 1.25,
            roughness: 0.34,
            metalness: 0.06,
          });
          exitFaceMatCache.set(texKey, faceMat);
          disposables.push(exitTex, faceMat);
        }

        // Solid aluminum lightbox: +Z (index 4) faces oncoming drivers with glowing green exit legend
        const boxGeo = new THREE.BoxGeometry(es.width, es.height, 0.16);
        const boxMats = [
          exitFrameMat,
          exitFrameMat,
          exitFrameMat,
          exitFrameMat,
          faceMat,
          exitFrameMat,
        ];
        const signBox = new THREE.Mesh(boxGeo, boxMats);
        signBox.position.set(es.x, es.y, es.z);
        signBox.rotation.y = es.yaw;
        group.add(signBox);
        disposables.push(boxGeo);

        // Twin vertical steel hanger rods anchoring box top flush to tunnel ceiling slab (y1 = 7.80m)
        const boxTopY = es.y + es.height * 0.5;
        const rodH = Math.max(0.15, y1 - boxTopY);
        const rodCenterY = boxTopY + rodH * 0.5;
        const cosY = Math.cos(es.yaw);
        const sinY = Math.sin(es.yaw);
        const lateralOff = es.width * 0.34;
        for (const side of [-1, 1]) {
          const lx = lateralOff * side;
          rodDummy.position.set(es.x + lx * cosY, rodCenterY, es.z - lx * sinY);
          rodDummy.rotation.set(0, 0, 0);
          rodDummy.scale.set(1, rodH, 1);
          rodDummy.updateMatrix();
          hangerInst.setMatrixAt(rodIdx++, rodDummy.matrix);
        }
      }
      hangerInst.instanceMatrix.needsUpdate = true;
      group.add(hangerInst);
    }

    if (tunnelGuidance.floorArrows.length > 0) {
      const byArrow: Record<TunnelExitArrow, typeof tunnelGuidance.floorArrows> = {
        '↖': [],
        '↑': [],
        '↗': [],
      };
      for (const fa of tunnelGuidance.floorArrows) {
        byArrow[fa.arrow].push(fa);
      }

      const floorArrowGeo = new THREE.PlaneGeometry(2.65, 5.2);
      floorArrowGeo.rotateX(-Math.PI / 2);
      disposables.push(floorArrowGeo);

      const dummy = new THREE.Object3D();
      for (const arrowKey of ['↖', '↑', '↗'] as const) {
        const list = byArrow[arrowKey];
        if (list.length === 0) continue;
        const arrowTex = createTunnelFloorExitArrowTexture(arrowKey, maxAniso);
        const arrowMat = new THREE.MeshStandardMaterial({
          map: arrowTex,
          emissive: new THREE.Color(0xffffff),
          emissiveMap: arrowTex,
          emissiveIntensity: 0.95,
          transparent: true,
          opacity: 0.96,
          roughness: 0.45,
          metalness: 0.04,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -3,
        });
        const inst = new THREE.InstancedMesh(floorArrowGeo, arrowMat, list.length);
        for (let i = 0; i < list.length; i++) {
          const fa = list[i];
          dummy.position.set(fa.x, fa.y, fa.z);
          dummy.rotation.set(0, fa.yaw, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          inst.setMatrixAt(i, dummy.matrix);
        }
        inst.instanceMatrix.needsUpdate = true;
        group.add(inst);
        disposables.push(arrowTex, arrowMat);
      }
    }

    if (tunnelGuidance.portalDaylights.length > 0) {
      const daylightTex = createTunnelDaylightSpillTexture(maxAniso);
      tunnelDaylightMat = new THREE.MeshBasicMaterial({
        map: daylightTex,
        color: initialMode === 'day' ? 0xfff8e6 : initialMode === 'dusk' ? 0xffcb8c : 0x7aa8dc,
        transparent: true,
        opacity: initialMode === 'day' ? 0.68 : initialMode === 'dusk' ? 0.34 : 0.14,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      });
      disposables.push(daylightTex, tunnelDaylightMat);

      const spillLen = 18.0;
      const floorSpillGeo = new THREE.PlaneGeometry(1.0, spillLen);
      floorSpillGeo.rotateX(-Math.PI / 2);
      disposables.push(floorSpillGeo);

      const spillInst = new THREE.InstancedMesh(
        floorSpillGeo,
        tunnelDaylightMat,
        tunnelGuidance.portalDaylights.length
      );
      const dummy = new THREE.Object3D();
      for (let i = 0; i < tunnelGuidance.portalDaylights.length; i++) {
        const pd = tunnelGuidance.portalDaylights[i];
        // Extend 18m inward from the portal mouth: top of canvas (bright) sits at portal mouth (+out),
        // fading smoothly inward (-out) onto the tunnel road deck.
        const roadY = map.roads[pd.roadIdx]?.yOffset ?? 0.24;
        const cx = pd.x - pd.outX * (spillLen * 0.5 - 1.0);
        const cz = pd.z - pd.outZ * (spillLen * 0.5 - 1.0);
        // PlaneGeometry rotated -PI/2 has canvas top (v=1) at local -Z; rotateY(atan2(-outX, -outZ)) maps -Z -> +out!
        const spillYaw = Math.atan2(-pd.outX, -pd.outZ);
        dummy.position.set(cx, roadY + 0.04, cz);
        dummy.rotation.set(0, spillYaw, 0);
        dummy.scale.set(pd.halfWidth * 1.9, 1, 1);
        dummy.updateMatrix();
        spillInst.setMatrixAt(i, dummy.matrix);
      }
      spillInst.instanceMatrix.needsUpdate = true;
      group.add(spillInst);
    }
  };
  buildTunnels();

  // 7. CURATED CORE LANDMARK & METRO PLAQUES (~7 restrained entries replacing 216 cluttered floating bubbles)
  const plaqueEntries: LandmarkPlaqueRuntimeEntry[] = cityDetails.landmarkPlaques.map((spec) => ({
    spec,
    sprite: null,
    tex: null,
    mat: null,
    builtMode: null,
    aspect: 3.88,
  }));

  let currentMode: LightingMode = initialMode;

  const ensureLandmarkPlaque = (entry: LandmarkPlaqueRuntimeEntry, isNightLike: boolean) => {
    if (!entry.sprite || entry.builtMode !== isNightLike) {
      if (entry.tex) entry.tex.dispose();
      const built = createCoreLandmarkPlaqueTexture(
        entry.spec.label,
        entry.spec.subtitle,
        entry.spec.kind,
        isNightLike,
        maxAniso
      );
      entry.tex = built.tex;
      entry.aspect = built.aspect;
      entry.builtMode = isNightLike;
      if (!entry.mat) {
        entry.mat = new THREE.SpriteMaterial({
          map: entry.tex,
          transparent: true,
          opacity: 0,
          depthTest: true,
          depthWrite: false,
        });
        entry.sprite = new THREE.Sprite(entry.mat);
        entry.sprite.position.set(entry.spec.x, entry.spec.y, entry.spec.z);
        const h =
          entry.spec.kind === 'metro'
            ? 3.6
            : entry.spec.y > 120
              ? 18.0
              : entry.spec.maxDist >= 700
                ? 9.2
                : 6.2;
        entry.sprite.scale.set(h * entry.aspect, h, 1);
        group.add(entry.sprite);
      } else {
        entry.mat.map = entry.tex;
        entry.mat.needsUpdate = true;
      }
    }
  };

  let lastPlaqueCheckTime = -1;
  const update = (elapsed: number, playerX: number, playerZ: number) => {
    // Scroll river ripples gently
    if (waterTextures) {
      waterTextures.map.offset.x = (elapsed * 0.018) % 1;
      waterTextures.map.offset.y = (elapsed * 0.008) % 1;
      waterTextures.bumpMap.offset.x = (elapsed * 0.024) % 1;
      waterTextures.bumpMap.offset.y = (-elapsed * 0.011) % 1;
    }

    // Distance-cull & smoothly fade the ~7 core landmark/metro plaques (~10Hz update)
    if (plaqueEntries.length > 0 && (elapsed - lastPlaqueCheckTime > 0.1 || lastPlaqueCheckTime < 0)) {
      lastPlaqueCheckTime = elapsed;
      const isNightLike = currentMode !== 'day';
      for (const entry of plaqueEntries) {
        const dx = entry.spec.x - playerX;
        const dz = entry.spec.z - playerZ;
        const distSq = dx * dx + dz * dz;
        const maxDist = entry.spec.maxDist;
        if (distSq <= maxDist * maxDist) {
          ensureLandmarkPlaque(entry, isNightLike);
          if (entry.sprite && entry.mat) {
            entry.sprite.visible = true;
            const dist = Math.sqrt(distSq);
            const fadeStart = maxDist * 0.72;
            const fadeSpan = Math.max(40, maxDist - fadeStart);
            const fade = dist < fadeStart ? 1.0 : Math.max(0, 1 - (dist - fadeStart) / fadeSpan);
            entry.mat.opacity = fade * (isNightLike ? 0.92 : 0.88);
          }
        } else if (entry.sprite) {
          entry.sprite.visible = false;
        }
      }
    }
  };

  const applyLighting = (mode: LightingMode) => {
    currentMode = mode;
    lastPlaqueCheckTime = -1; // Refresh plaque palette on lighting switch
    if (mode === 'day') {
      grassMat.color.setHex(0xd0e2c6);
      plazaMat.color.setHex(0xd8d0c4);
      commMat.color.setHex(0xb8bec8);
      walkMat.color.setHex(0xdfd8c8);
      leafMat.color.setHex(0xeaf5e2);
    } else if (mode === 'dusk') {
      grassMat.color.setHex(0x6e7868);
      plazaMat.color.setHex(0x7c706a);
      commMat.color.setHex(0x5a5662);
      walkMat.color.setHex(0x887c72);
      leafMat.color.setHex(0x9a8f7a);
    } else {
      grassMat.color.setHex(0x1f332c);
      plazaMat.color.setHex(0x283044);
      commMat.color.setHex(0x1b2130);
      walkMat.color.setHex(0x2c3448);
      leafMat.color.setHex(0x3a5244);
    }
    if (waterMat) {
      waterMat.transparent = false;
      waterMat.depthWrite = true;
      waterMat.depthTest = true;
      if (mode === 'day') {
        waterMat.color.setHex(0x1a6a82);
        waterMat.roughness = 0.26;
        waterMat.metalness = 0.22;
        waterMat.envMapIntensity = 0.48;
        waterMat.emissive.setHex(0x06212e);
        waterMat.emissiveIntensity = 0.12;
      } else if (mode === 'dusk') {
        waterMat.color.setHex(0x363b5a);
        waterMat.roughness = 0.22;
        waterMat.metalness = 0.34;
        waterMat.envMapIntensity = 0.28;
        waterMat.emissive.setHex(0x5e3424);
        waterMat.emissiveIntensity = 0.28;
      } else {
        waterMat.color.setHex(0x071226);
        waterMat.roughness = 0.18;
        waterMat.metalness = 0.22;
        waterMat.envMapIntensity = 0.12;
        waterMat.emissive.setHex(0x0c2142);
        waterMat.emissiveIntensity = 0.52;
      }
    }
    if (lampPoleMat) {
      lampPoleMat.color.setHex(mode === 'day' ? 0xbcc6d2 : mode === 'dusk' ? 0x8d97a6 : 0x5c6678);
    }
    if (lampBulbsMesh) {
      lampBulbsMesh.visible = true;
      lampBulbMat.color.setHex(
        mode === 'night' ? 0xffd578 : mode === 'dusk' ? 0xffbe5c : 0xe4ebf2
      );
      lampBulbMat.opacity = mode === 'day' ? 0.92 : 1.0;
    }
    if (lampHaloMesh) {
      lampHaloMesh.visible = mode !== 'day';
      lampHaloMat.color.setHex(mode === 'night' ? 0xffcc62 : 0xffb14a);
      lampHaloMat.opacity = mode === 'night' ? 0.42 : 0.26;
    }
    if (lampGlowPoolMesh && lampGlowPoolMat) {
      lampGlowPoolMesh.visible = mode !== 'day';
      lampGlowPoolMat.color.setHex(mode === 'night' ? 0xffd278 : 0xffbc5e);
      lampGlowPoolMat.opacity = mode === 'night' ? 0.78 : mode === 'dusk' ? 0.30 : 0.0;
    }
    if (parkingBayLineMat) {
      parkingBayLineMat.color.setHex(mode === 'day' ? 0xf2f5f8 : mode === 'dusk' ? 0xcfd4dc : 0x9fa8b6);
      parkingBayLineMat.emissiveIntensity = mode === 'night' ? 0.34 : mode === 'dusk' ? 0.16 : 0.04;
    }
    if (parkingBayPadMat) {
      parkingBayPadMat.color.setHex(mode === 'day' ? 0x3b4048 : mode === 'dusk' ? 0x2a2e36 : 0x1e222b);
    }
    if (tunnelDaylightMat) {
      tunnelDaylightMat.color.setHex(mode === 'day' ? 0xfff8e6 : mode === 'dusk' ? 0xffcb8c : 0x7aa8dc);
      tunnelDaylightMat.opacity = mode === 'day' ? 0.68 : mode === 'dusk' ? 0.34 : 0.14;
    }
    if (busSignFaceMat) {
      busSignFaceMat.emissiveIntensity = mode === 'night' ? 0.65 : mode === 'dusk' ? 0.35 : 0.08;
    }
    if (parkedTailMat) {
      parkedTailMat.emissiveIntensity = mode === 'night' ? 0.58 : mode === 'dusk' ? 0.32 : 0.04;
    }
    if (parkedTaxiTopMat) {
      parkedTaxiTopMat.emissiveIntensity = mode === 'night' ? 0.95 : mode === 'dusk' ? 0.52 : 0.06;
    }
    if (bridgeTowerMats) {
      bridgeTowerMats.towerMat.emissiveIntensity = mode === 'night' ? 0.52 : mode === 'dusk' ? 0.28 : 0.04;
      bridgeTowerMats.towerBaseConcreteMat.emissiveIntensity = mode === 'night' ? 0.24 : mode === 'dusk' ? 0.14 : 0.0;
      bridgeTowerMats.towerBaseDarkMat.emissiveIntensity = mode === 'night' ? 0.18 : mode === 'dusk' ? 0.1 : 0.0;
    }
    if (riverbankMats) {
      if (mode === 'day') {
        riverbankMats.wallMat.color.setHex(0xbac4d0);
        riverbankMats.wallMat.emissiveIntensity = 0.2;
        riverbankMats.lowerWallMat.color.setHex(0x9aa6b4);
        riverbankMats.lowerWallMat.emissiveIntensity = 0.18;
        riverbankMats.copingMat.color.setHex(0xd4dce6);
        riverbankMats.copingMat.emissiveIntensity = 0.12;
        riverbankMats.midTerraceMat.color.setHex(0xe6ecf4);
        riverbankMats.midTerraceMat.emissiveIntensity = 0.16;
        riverbankMats.railMat.color.setHex(0x3a4656);
        riverbankMats.lowerRailMat.color.setHex(0x26303d);
      } else if (mode === 'dusk') {
        riverbankMats.wallMat.color.setHex(0x828898);
        riverbankMats.wallMat.emissiveIntensity = 0.14;
        riverbankMats.lowerWallMat.color.setHex(0x666d7e);
        riverbankMats.lowerWallMat.emissiveIntensity = 0.12;
        riverbankMats.copingMat.color.setHex(0x969aa8);
        riverbankMats.copingMat.emissiveIntensity = 0.1;
        riverbankMats.midTerraceMat.color.setHex(0xa6abb8);
        riverbankMats.midTerraceMat.emissiveIntensity = 0.12;
        riverbankMats.railMat.color.setHex(0x343d4c);
        riverbankMats.lowerRailMat.color.setHex(0x222a36);
      } else {
        riverbankMats.wallMat.color.setHex(0x4a556a);
        riverbankMats.wallMat.emissiveIntensity = 0.1;
        riverbankMats.lowerWallMat.color.setHex(0x364156);
        riverbankMats.lowerWallMat.emissiveIntensity = 0.08;
        riverbankMats.copingMat.color.setHex(0x5c687e);
        riverbankMats.copingMat.emissiveIntensity = 0.08;
        riverbankMats.midTerraceMat.color.setHex(0x68748a);
        riverbankMats.midTerraceMat.emissiveIntensity = 0.1;
        riverbankMats.railMat.color.setHex(0x2e394c);
        riverbankMats.lowerRailMat.color.setHex(0x1c2534);
      }
    }
  };

  applyLighting(initialMode);

  return {
    group,
    groundMat,
    waterMat,
    applyLighting,
    update,
    dispose: () => {
      for (const d of disposables) d.dispose();
      for (const entry of plaqueEntries) {
        if (entry.tex) entry.tex.dispose();
        if (entry.mat) entry.mat.dispose();
      }
    },
  };
}
