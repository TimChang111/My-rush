import * as THREE from 'three';
import {
  BRIDGE_TOWER_CAP_BOTTOM_Y,
  BRIDGE_TOWER_CAP_TOP_Y,
  BRIDGE_TOWER_LEG_BOTTOM_Y,
  findIconicBridgeTowerAnchor,
  placeVertical,
  WATER_SURFACE_Y,
} from './elevatedGeometry';
import {
  createHazardStripeTexture,
  createPoiSignTexture,
  createRiverbankFloodwallTextures,
  createTunnelSignTexture,
  createTunnelWallTexture,
  createWaterTextures,
  createZoneTextures,
} from './envTextures';
import {
  findNearestRoadHeading,
  pointInRing2D,
  pointInWater,
} from './geoHelpers';
import {
  buildRoadDetailsPlan,
  isPointInTunnelExclusionZone,
  RiverbankSegmentSpec,
} from './roadDetails';
import {
  getMapTunnelNetwork,
  getMapTunnelWallSegments,
  getTunnelInnerHalfWidth,
  TUNNEL_INNER_HEIGHT,
  TUNNEL_WALL_THICK,
  TUNNEL_WALL_VERTEX_OVERLAP,
} from './tunnelChains';
import {
  CityMapData,
  LightingMode,
  Vec2Tuple,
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

function pushRiverQuad(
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
  let nx = uy * vz - uz * vy;
  let ny = uz * vx - ux * vz;
  let nz = ux * vy - uy * vx;
  const len = Math.hypot(nx, ny, nz) || 1;
  nx /= len;
  ny /= len;
  nz /= len;
  pos.push(ax, ay, az, bx, by, bz, cx, cy, cz, ax, ay, az, cx, cy, cz, dx, dy, dz);
  for (let i = 0; i < 6; i++) norm.push(nx, ny, nz);
  uv.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1);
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
  inNx: number,
  inNz: number,
  uLen: number
) {
  const ox = inNx * halfThick;
  const oz = inNz * halfThick;
  const aFB: [number, number, number] = [ax - ox, yBot, az - oz];
  const bFB: [number, number, number] = [bx - ox, yBot, bz - oz];
  const aFT: [number, number, number] = [ax - ox, yTop, az - oz];
  const bFT: [number, number, number] = [bx - ox, yTop, bz - oz];
  const aBB: [number, number, number] = [ax + ox, yBot, az + oz];
  const bBB: [number, number, number] = [bx + ox, yBot, bz + oz];
  const aBT: [number, number, number] = [ax + ox, yTop, az + oz];
  const bBT: [number, number, number] = [bx + ox, yTop, bz + oz];

  // Top (+Y guaranteed)
  const topCross = (bx - ax) * inNz - (bz - az) * inNx;
  if (topCross >= 0) {
    pushRiverQuad(pos, norm, uv, ...aFT, ...bFT, ...bBT, ...aBT, 0, 0, uLen, 1);
  } else {
    pushRiverQuad(pos, norm, uv, ...aBT, ...bBT, ...bFT, ...aFT, 0, 0, uLen, 1);
  }
  // River-facing & inland-facing vertical sides (double-sided for guaranteed sharp rendering)
  pushQuadBothSides(pos, norm, uv, ...aFB, ...bFB, ...bFT, ...aFT, uLen);
  pushQuadBothSides(pos, norm, uv, ...aBB, ...bBB, ...bBT, ...aBT, uLen);
}

/**
 * Builds authentic Chongqing Binjiang TWO-TIER vertical stepped floodwall along every shoreline:
 * - Top tier (y = 0.0..+1.05m): light-gray granite promenade coping deck (0..1.56m inland)
 *   + metal/stone Binjiang guardrail strictly aligned at 1.50m inland (matches enforceWaterBankCollision).
 * - Tier 1 vertical retaining floodwall (y = +0.18m -> -2.2m): ~6.5° battered dark-gray ashlar
 *   masonry / layered concrete wall with drainage weep-holes + vertical pilaster buttresses.
 * - Mid-level waterfront promenade terrace (y = -2.2m, width 2.6m riverward): granite stepped
 *   walkway + outer fascia + dark charcoal steel safety railing (y = -2.2..-1.18m).
 * - Tier 2 foundation floodwall (y = -2.2m -> -5.2m): darker water-soaked poured concrete
 *   foundation (~6.3° batter) plunging 1.0m directly below the y = -4.2m river surface.
 */
function buildChongqingRiverbankGeometries(
  riverbankSegs: RiverbankSegmentSpec[]
): {
  wallGeo: THREE.BufferGeometry | null;
  lowerWallGeo: THREE.BufferGeometry | null;
  copingGeo: THREE.BufferGeometry | null;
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

  const rPos: number[] = [];
  const rNorm: number[] = [];
  const rUv: number[] = [];

  const lrPos: number[] = [];
  const lrNorm: number[] = [];
  const lrUv: number[] = [];

  const Y_WALL_TOP = 0.18;
  const Y_MID_TERRACE = -2.2;
  const Y_FOUNDATION_BOT = -5.2;

  const COPING_OVERHANG = -0.10; // 10cm architectural coping lip over Tier-1 floodwall
  const COPING_INLAND = 1.56;
  const PARAPET_CENTER_INLAND = 1.34; // halfThick 0.16 -> inland face strictly at 1.50m!
  const PARAPET_HALF_THICK = 0.16;

  // Riverward offsets (negative along inNx/inNz = outward into the river!)
  const TIER1_BOT_OFF = -0.27; // atan(0.27 / 2.38) ≈ 6.5° near-vertical batter
  const MID_TERRACE_OUT_OFF = -2.87; // exact 2.60m wide mid-level waterfront promenade (-0.27 -> -2.87)
  const MID_TERRACE_LIP_OFF = -2.93;
  const MID_RAIL_OFF = -2.72;
  const TIER2_BOT_OFF = -3.20; // atan(0.33 / 3.0) ≈ 6.3° foundation batter into -4.2m river

  for (const seg of riverbankSegs) {
    const uWall = Math.max(0.25, seg.length / 10.0);
    const uCoping = Math.max(0.25, seg.length / 4.0);
    const ledgeCross = (seg.bx - seg.ax) * seg.inNz - (seg.bz - seg.az) * seg.inNx;
    // Tiny 10cm end extension along shoreline tangent seals convex polygonal bend seams cleanly
    const ext = Math.min(0.10, seg.length * 0.15);
    const eAx = seg.ax - seg.ux * ext;
    const eAz = seg.az - seg.uz * ext;
    const eBx = seg.bx + seg.ux * ext;
    const eBz = seg.bz + seg.uz * ext;

    // -----------------------------------------------------------------------
    // 1. TIER 1 VERTICAL RETAINING FLOODWALL (y = +0.18m -> -2.20m, ~6.5° batter)
    // -----------------------------------------------------------------------
    const t1BotAx = eAx + seg.inNx * TIER1_BOT_OFF;
    const t1BotAz = eAz + seg.inNz * TIER1_BOT_OFF;
    const t1BotBx = eBx + seg.inNx * TIER1_BOT_OFF;
    const t1BotBz = eBz + seg.inNz * TIER1_BOT_OFF;
    pushBevelQuadBothSides(
      wPos, wNorm, wUv,
      t1BotAx, Y_MID_TERRACE, t1BotAz,
      t1BotBx, Y_MID_TERRACE, t1BotBz,
      eBx, Y_WALL_TOP, eBz,
      eAx, Y_WALL_TOP, eAz,
      uWall
    );

    // Periodic vertical concrete floodwall pilaster buttresses on Tier 1 every ~18m
    if (seg.length >= 12) {
      const buttressCount = Math.max(1, Math.floor(seg.length / 18));
      for (let bi = 0; bi < buttressCount; bi++) {
        const t = (bi + 0.5) / buttressCount;
        const px = seg.ax + (seg.bx - seg.ax) * t;
        const pz = seg.az + (seg.bz - seg.az) * t;
        const halfW = 0.28;
        pushRiverBoxPrism(
          wPos, wNorm, wUv,
          px - seg.ux * halfW + seg.inNx * (TIER1_BOT_OFF * 0.55),
          pz - seg.uz * halfW + seg.inNz * (TIER1_BOT_OFF * 0.55),
          px + seg.ux * halfW + seg.inNx * (TIER1_BOT_OFF * 0.55),
          pz + seg.uz * halfW + seg.inNz * (TIER1_BOT_OFF * 0.55),
          Y_MID_TERRACE, Y_WALL_TOP - 0.04, 0.22,
          seg.inNx, seg.inNz, 0.25
        );
      }
    }

    // -----------------------------------------------------------------------
    // 2. MID-LEVEL WATERFRONT PROMENADE TERRACE (y = -2.20m, width 2.60m)
    // -----------------------------------------------------------------------
    const midInAx = eAx + seg.inNx * TIER1_BOT_OFF;
    const midInAz = eAz + seg.inNz * TIER1_BOT_OFF;
    const midInBx = eBx + seg.inNx * TIER1_BOT_OFF;
    const midInBz = eBz + seg.inNz * TIER1_BOT_OFF;
    const midOutAx = eAx + seg.inNx * MID_TERRACE_LIP_OFF;
    const midOutAz = eAz + seg.inNz * MID_TERRACE_LIP_OFF;
    const midOutBx = eBx + seg.inNx * MID_TERRACE_LIP_OFF;
    const midOutBz = eBz + seg.inNz * MID_TERRACE_LIP_OFF;

    if (ledgeCross >= 0) {
      pushRiverQuad(
        cPos, cNorm, cUv,
        midOutAx, Y_MID_TERRACE, midOutAz,
        midOutBx, Y_MID_TERRACE, midOutBz,
        midInBx, Y_MID_TERRACE, midInBz,
        midInAx, Y_MID_TERRACE, midInAz,
        0, 0, uCoping, 1.3
      );
    } else {
      pushRiverQuad(
        cPos, cNorm, cUv,
        midInAx, Y_MID_TERRACE, midInAz,
        midInBx, Y_MID_TERRACE, midInBz,
        midOutBx, Y_MID_TERRACE, midOutBz,
        midOutAx, Y_MID_TERRACE, midOutAz,
        0, 0, uCoping, 1.3
      );
    }
    // Crisp granite fascia lip along outer edge of mid-level terrace
    pushQuadBothSides(
      cPos, cNorm, cUv,
      midOutAx, Y_MID_TERRACE - 0.16, midOutAz,
      midOutBx, Y_MID_TERRACE - 0.16, midOutBz,
      midOutBx, Y_MID_TERRACE, midOutBz,
      midOutAx, Y_MID_TERRACE, midOutAz,
      uCoping
    );

    // Mid-level dark charcoal steel safety railing (y = -2.20..-1.18m)
    const mrAx = seg.ax + seg.inNx * MID_RAIL_OFF;
    const mrAz = seg.az + seg.inNz * MID_RAIL_OFF;
    const mrBx = seg.bx + seg.inNx * MID_RAIL_OFF;
    const mrBz = seg.bz + seg.inNz * MID_RAIL_OFF;
    // Low granite toe-curb under mid-level railing
    pushRiverBoxPrism(
      cPos, cNorm, cUv,
      mrAx, mrAz, mrBx, mrBz,
      Y_MID_TERRACE, Y_MID_TERRACE + 0.18, 0.10,
      seg.inNx, seg.inNz, uCoping
    );
    // Dark steel top & mid horizontal safety rails
    pushRiverBoxPrism(
      lrPos, lrNorm, lrUv,
      mrAx, mrAz, mrBx, mrBz,
      Y_MID_TERRACE + 0.96, Y_MID_TERRACE + 1.03, 0.045,
      seg.inNx, seg.inNz, uCoping
    );
    pushRiverBoxPrism(
      lrPos, lrNorm, lrUv,
      mrAx, mrAz, mrBx, mrBz,
      Y_MID_TERRACE + 0.58, Y_MID_TERRACE + 0.64, 0.036,
      seg.inNx, seg.inNz, uCoping
    );
    // Mid-level railing vertical posts every ~4.5m
    const midPostCount = Math.max(1, Math.floor(seg.length / 4.5));
    for (let pi = 0; pi <= midPostCount; pi++) {
      const t = midPostCount > 0 ? pi / midPostCount : 0.5;
      const px = mrAx + (mrBx - mrAx) * t;
      const pz = mrAz + (mrBz - mrAz) * t;
      pushRiverBoxPrism(
        lrPos, lrNorm, lrUv,
        px - seg.ux * 0.055, pz - seg.uz * 0.055,
        px + seg.ux * 0.055, pz + seg.uz * 0.055,
        Y_MID_TERRACE + 0.16, Y_MID_TERRACE + 1.02, 0.055,
        seg.inNx, seg.inNz, 0.2
      );
    }

    // -----------------------------------------------------------------------
    // 3. TIER 2 FOUNDATION FLOODWALL (y = -2.20m -> -5.20m, plunges into y = -4.2m river!)
    // -----------------------------------------------------------------------
    const t2TopAx = eAx + seg.inNx * MID_TERRACE_OUT_OFF;
    const t2TopAz = eAz + seg.inNz * MID_TERRACE_OUT_OFF;
    const t2TopBx = eBx + seg.inNx * MID_TERRACE_OUT_OFF;
    const t2TopBz = eBz + seg.inNz * MID_TERRACE_OUT_OFF;
    const t2BotAx = eAx + seg.inNx * TIER2_BOT_OFF;
    const t2BotAz = eAz + seg.inNz * TIER2_BOT_OFF;
    const t2BotBx = eBx + seg.inNx * TIER2_BOT_OFF;
    const t2BotBz = eBz + seg.inNz * TIER2_BOT_OFF;

    pushBevelQuadBothSides(
      lwPos, lwNorm, lwUv,
      t2BotAx, Y_FOUNDATION_BOT, t2BotAz,
      t2BotBx, Y_FOUNDATION_BOT, t2BotBz,
      t2TopBx, Y_MID_TERRACE, t2TopBz,
      t2TopAx, Y_MID_TERRACE, t2TopAz,
      uWall
    );

    // Submerged foundation buttress piers on Tier 2 every ~18m
    if (seg.length >= 12) {
      const buttressCount = Math.max(1, Math.floor(seg.length / 18));
      for (let bi = 0; bi < buttressCount; bi++) {
        const t = (bi + 0.5) / buttressCount;
        const px = seg.ax + (seg.bx - seg.ax) * t;
        const pz = seg.az + (seg.bz - seg.az) * t;
        const halfW = 0.34;
        const midOff = (MID_TERRACE_OUT_OFF + TIER2_BOT_OFF) * 0.5;
        pushRiverBoxPrism(
          lwPos, lwNorm, lwUv,
          px - seg.ux * halfW + seg.inNx * midOff,
          pz - seg.uz * halfW + seg.inNz * midOff,
          px + seg.ux * halfW + seg.inNx * midOff,
          pz + seg.uz * halfW + seg.inNz * midOff,
          Y_FOUNDATION_BOT, Y_MID_TERRACE - 0.06, 0.28,
          seg.inNx, seg.inNz, 0.25
        );
      }
    }

    // -----------------------------------------------------------------------
    // 4. TOP TIER PROMENADE COPING (y = 0..+0.18m) & BINJIANG RAILING (y = +0.18..+1.05m)
    // -----------------------------------------------------------------------
    const cOutAx = eAx + seg.inNx * COPING_OVERHANG;
    const cOutAz = eAz + seg.inNz * COPING_OVERHANG;
    const cOutBx = eBx + seg.inNx * COPING_OVERHANG;
    const cOutBz = eBz + seg.inNz * COPING_OVERHANG;
    const cInAx = eAx + seg.inNx * COPING_INLAND;
    const cInAz = eAz + seg.inNz * COPING_INLAND;
    const cInBx = eBx + seg.inNx * COPING_INLAND;
    const cInBz = eBz + seg.inNz * COPING_INLAND;
    if (ledgeCross >= 0) {
      pushRiverQuad(
        cPos, cNorm, cUv,
        cOutAx, Y_WALL_TOP, cOutAz,
        cOutBx, Y_WALL_TOP, cOutBz,
        cInBx, Y_WALL_TOP, cInBz,
        cInAx, Y_WALL_TOP, cInAz,
        0, 0, uCoping, 1
      );
    } else {
      pushRiverQuad(
        cPos, cNorm, cUv,
        cInAx, Y_WALL_TOP, cInAz,
        cInBx, Y_WALL_TOP, cInBz,
        cOutBx, Y_WALL_TOP, cOutBz,
        cOutAx, Y_WALL_TOP, cOutAz,
        0, 0, uCoping, 1
      );
    }
    // Crisp granite coping front fascia lip (0.14m tall) & inland step riser down to y = 0
    pushQuadBothSides(
      cPos, cNorm, cUv,
      cOutAx, Y_WALL_TOP - 0.14, cOutAz,
      cOutBx, Y_WALL_TOP - 0.14, cOutBz,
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

    // Top Binjiang riverside parapet + metal/stone guardrail strictly aligned at 1.50m inland!
    if (seg.hasGuardrail) {
      const gAx = seg.ax + seg.inNx * PARAPET_CENTER_INLAND;
      const gAz = seg.az + seg.inNz * PARAPET_CENTER_INLAND;
      const gBx = seg.bx + seg.inNx * PARAPET_CENTER_INLAND;
      const gBz = seg.bz + seg.inNz * PARAPET_CENTER_INLAND;

      // Solid chamfered granite low parapet plinth (y = 0.18 .. 0.48m, inland face @ 1.50m)
      pushRiverBoxPrism(
        cPos, cNorm, cUv,
        gAx, gAz, gBx, gBz,
        Y_WALL_TOP, 0.48, PARAPET_HALF_THICK,
        seg.inNx, seg.inNz, uCoping
      );

      // Upper & mid light-gray metal/stone handrails (y = 0.76..0.82m and y = 0.98..1.05m)
      pushRiverBoxPrism(
        rPos, rNorm, rUv,
        gAx, gAz, gBx, gBz,
        0.98, 1.05, 0.055,
        seg.inNx, seg.inNz, uCoping
      );
      pushRiverBoxPrism(
        rPos, rNorm, rUv,
        gAx, gAz, gBx, gBz,
        0.74, 0.80, 0.042,
        seg.inNx, seg.inNz, uCoping
      );

      // Guardrail vertical stanchion posts every ~4.5m along the parapet
      const postCount = Math.max(1, Math.floor(seg.length / 4.5));
      for (let pi = 0; pi <= postCount; pi++) {
        const t = postCount > 0 ? pi / postCount : 0.5;
        const px = gAx + (gBx - gAx) * t;
        const pz = gAz + (gBz - gAz) * t;
        pushRiverBoxPrism(
          rPos, rNorm, rUv,
          px - seg.ux * 0.075, pz - seg.uz * 0.075,
          px + seg.ux * 0.075, pz + seg.uz * 0.075,
          0.46, 1.05, 0.075,
          seg.inNx, seg.inNz, 0.2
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

interface PoiRuntimeEntry {
  x: number;
  y: number;
  z: number;
  category: string;
  name: string;
  sprite: THREE.Sprite | null;
  tex: THREE.CanvasTexture | null;
  mat: THREE.SpriteMaterial | null;
  builtMode: boolean | null; // isNightLike used when texture built
  aspect: number;
  isVertical: boolean;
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
 * - InstancedMesh trees (parks + avenues) & tunnel-safe streetlamps
 * - Tunnel-safe bus shelters (73)
 * - Iconic red-orange cable-stayed bridges (千厮门大桥, 东水门大桥) with deep -7.8m foundations
 * - 57 real tunnels with portal arches, Chinese nameplates, ceiling lights (>= 8.2m clearance)
 * - Distance-culled (<= 220m) Chinese POI neon/metro/tourist signs (216 entries)
 */
export function buildChongqingV2Environment(
  map: CityMapData,
  maxAniso: number,
  initialMode: LightingMode,
  groundTex: THREE.CanvasTexture
): ChongqingV2Handles {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];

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

    // Deep dark riverbed plane at y = -5.6m (below -4.2m river surface & -5.2m Tier-2 floodwall footing)
    const bedGeo = new THREE.PlaneGeometry(groundSize, groundSize);
    bedGeo.rotateX(-Math.PI / 2);
    const bedMat = new THREE.MeshBasicMaterial({ color: 0x0c141e });
    const bedMesh = new THREE.Mesh(bedGeo, bedMat);
    bedMesh.position.y = -5.6;
    group.add(bedMesh);
    disposables.push(bedGeo, bedMat);

    // Animated scrolling water polygons at y = WATER_SURFACE_Y (-4.2m) for authentic Chongqing river drop
    waterTextures = createWaterTextures(maxAniso);
    disposables.push(waterTextures);
    waterMat = new THREE.MeshStandardMaterial({
      color: 0x1f5f78,
      map: waterTextures.map,
      bumpMap: waterTextures.bumpMap,
      bumpScale: 0.28,
      roughness: 0.22,
      metalness: 0.28,
      envMapIntensity: 0.45,
      emissive: new THREE.Color(0x091a2e),
      emissiveIntensity: 0.25,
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
      wm.position.y = WATER_SURFACE_Y;
      group.add(wm);
      disposables.push(wg);
    }

    // Authentic Chongqing two-tier vertical stepped floodwall + granite coping + 1.50m-aligned riverside guardrail
    const riverbankTex = createRiverbankFloodwallTextures(maxAniso);
    disposables.push(riverbankTex);
    const roadDetails = buildRoadDetailsPlan(map);
    const riverGeos = buildChongqingRiverbankGeometries(roadDetails.riverbankSegments);

    const wallMat = new THREE.MeshStandardMaterial({
      color: 0xd0d7e0,
      map: riverbankTex.wall,
      roughness: 0.9,
      metalness: 0.06,
      envMapIntensity: 0.14,
    });
    const lowerWallMat = new THREE.MeshStandardMaterial({
      color: 0xb6bec8,
      map: riverbankTex.lowerWall,
      roughness: 0.92,
      metalness: 0.08,
      envMapIntensity: 0.12,
    });
    const copingMat = new THREE.MeshStandardMaterial({
      color: 0xdce2ea,
      map: riverbankTex.coping,
      roughness: 0.82,
      metalness: 0.05,
      envMapIntensity: 0.16,
    });
    const railMat = new THREE.MeshStandardMaterial({
      color: 0xbcc4cf,
      roughness: 0.56,
      metalness: 0.36,
      envMapIntensity: 0.25,
    });
    const lowerRailMat = new THREE.MeshStandardMaterial({
      color: 0x36404e,
      roughness: 0.54,
      metalness: 0.44,
      envMapIntensity: 0.22,
    });
    riverbankMats = { wallMat, lowerWallMat, copingMat, railMat, lowerRailMat };
    disposables.push(wallMat, lowerWallMat, copingMat, railMat, lowerRailMat);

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
    const zg = new THREE.ShapeGeometry(makeShapeFromPoly(z.p), 1);
    zg.rotateX(-Math.PI / 2);
    const tile = z.k === 'g' ? 28 : z.k === 'p' ? 18 : 22;
    applyWorldPlanarUVs(zg, tile);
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

  // Roadside avenue trees + streetlamp positions along main surface arterials
  const lampPositions: Array<{ x: number; z: number; yaw: number }> = [];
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
      const yaw = Math.atan2(ux, uz);
      const step = r.priority >= 4 ? 38 : 48;
      for (let d = 12; d < len - 10; d += step) {
        const cx = ax + ux * d;
        const cz = az + uz * d;
        const side = ((Math.floor(d / step) + i) % 2 === 0) ? 1 : -1;
        const lx = cx - uz * offset * side;
        const lz = cz + ux * offset * side;
        if (
          lampPositions.length < 340 &&
          !pointInWater(lx, lz, map.water) &&
          !isPointInTunnelExclusionZone(map, lx, lz) &&
          !nearAnyBuilding(lx, lz, 1.2) &&
          !onAnyRoadSurface(lx, lz, 0.9)
        ) {
          lampPositions.push({ x: lx, z: lz, yaw: yaw + (side === 1 ? Math.PI * 0.5 : -Math.PI * 0.5) });
        }
        // Avenue tree on opposite curb offset further out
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

  // Build InstancedMesh streetlamp poles + warm glowing bulbs
  const lampBulbMat = new THREE.MeshBasicMaterial({
    color: 0xffd27d,
    transparent: true,
    opacity: 0.95,
  });
  let lampBulbsMesh: THREE.InstancedMesh | null = null;
  if (lampPositions.length > 0) {
    const count = lampPositions.length;
    const poleGeo = new THREE.CylinderGeometry(0.09, 0.13, 6.2, 6);
    poleGeo.translate(0, 3.1, 0);
    const armGeo = new THREE.BoxGeometry(0.12, 0.12, 1.8);
    armGeo.translate(0, 6.15, 0.85);
    const bulbGeo = new THREE.SphereGeometry(0.24, 6, 6);
    bulbGeo.translate(0, 5.95, 1.65);

    const poleMat = new THREE.MeshStandardMaterial({
      color: 0x3a414c,
      roughness: 0.5,
      metalness: 0.65,
    });
    const poles = new THREE.InstancedMesh(poleGeo, poleMat, count);
    const arms = new THREE.InstancedMesh(armGeo, poleMat, count);
    lampBulbsMesh = new THREE.InstancedMesh(bulbGeo, lampBulbMat, count);

    const dummy = new THREE.Object3D();
    for (let i = 0; i < count; i++) {
      const lp = lampPositions[i];
      dummy.position.set(lp.x, 0, lp.z);
      dummy.rotation.set(0, lp.yaw, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      poles.setMatrixAt(i, dummy.matrix);
      arms.setMatrixAt(i, dummy.matrix);
      lampBulbsMesh.setMatrixAt(i, dummy.matrix);
    }
    poles.instanceMatrix.needsUpdate = true;
    arms.instanceMatrix.needsUpdate = true;
    lampBulbsMesh.instanceMatrix.needsUpdate = true;
    group.add(poles, arms, lampBulbsMesh);
    disposables.push(poleGeo, armGeo, bulbGeo, poleMat, lampBulbMat);
  } else {
    disposables.push(lampBulbMat);
  }

  // 4. BUS SHELTERS (73) via InstancedMesh (zebra crossings & stop lines rendered unified in worldBuilder.ts)
  if (map.busStops.length > 0) {
    const insideAnyRoadOrBridge = (x: number, z: number): boolean => {
      for (const r of map.roads) {
        const hw = r.width * 0.5 + (r.isBridge ? 1.5 : 1.0);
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

    const validBusStops: Array<{ x: number; z: number; yaw: number }> = [];
    for (const bs of map.busStops) {
      const h = findNearestRoadHeading(map.roads, bs.x, bs.z, true);
      if (!h) continue;
      const nx = Math.cos(h.yaw);
      const nz = -Math.sin(h.yaw);
      const offsetDist = h.width * 0.5 + 2.5;
      const sideDot = (bs.x - h.x) * nx + (bs.z - h.z) * nz;
      const sideOrder = sideDot >= 0 ? [1, -1] : [-1, 1];
      for (const side of sideOrder) {
        const sx = h.x + nx * offsetDist * side;
        const sz = h.z + nz * offsetDist * side;
        if (
          !pointInWater(sx, sz, map.water) &&
          !isPointInTunnelExclusionZone(map, sx, sz) &&
          !insideAnyRoadOrBridge(sx, sz) &&
          !nearAnyBuilding(sx, sz, 0.9)
        ) {
          validBusStops.push({ x: sx, z: sz, yaw: h.yaw + (side === 1 ? 0 : Math.PI) });
          break;
        }
      }
    }

    if (validBusStops.length > 0) {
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
      const signMat = new THREE.MeshBasicMaterial({ color: 0x2082d9 });

      const roofs = new THREE.InstancedMesh(roofGeo, frameMat, count);
      const backs = new THREE.InstancedMesh(backGeo, glassMat, count);
      const posts = new THREE.InstancedMesh(postGeo, frameMat, count * 2);
      const signs = new THREE.InstancedMesh(signGeo, signMat, count);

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
      disposables.push(roofGeo, postGeo, backGeo, signGeo, frameMat, glassMat, signMat);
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
      color: 0x8e96a3, // Wide gray concrete pile cap / anti-collision pier base at waterline
      roughness: 0.86,
      metalness: 0.08,
      emissive: new THREE.Color(0x1a202c),
      emissiveIntensity: 0.22,
    });
    const towerBaseDarkMat = new THREE.MeshStandardMaterial({
      color: 0x565e6b, // Wet lower concrete caisson & anti-collision fender trim
      roughness: 0.9,
      metalness: 0.08,
      emissive: new THREE.Color(0x10141c),
      emissiveIntensity: 0.16,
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
      // (embedded 0.6m into the topY = 0.8m gray concrete pile cap with zero gap)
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

      // Monolithic gray concrete pile cap / anti-collision pier base using explicit placeVertical:
      // topY = 0.8m, bottomY = -7.8m -> height = 8.6m, centerY = -3.5m (plunges 3.6m below -4.2m river surface!)
      const capSpan = placeVertical(BRIDGE_TOWER_CAP_TOP_Y, BRIDGE_TOWER_CAP_BOTTOM_Y);
      const capWidth = (baseSpread + 3.8) * 2;
      const capDepth = 11.2;
      const pileCapGeo = new THREE.BoxGeometry(capWidth, capSpan.height, capDepth);
      const pileCap = new THREE.Mesh(pileCapGeo, towerBaseConcreteMat);
      pileCap.position.set(0, capSpan.centerY, 0);
      tower.add(pileCap);
      disposables.push(pileCapGeo);

      // Chamfered upstream & downstream cutwater fender noses spanning the full y = -7.8m .. +0.8m depth
      const cutwaterGeo = new THREE.CylinderGeometry(
        capDepth * 0.5,
        capDepth * 0.56,
        capSpan.height,
        8
      );
      for (const side of [-1, 1]) {
        const cw = new THREE.Mesh(cutwaterGeo, towerBaseConcreteMat);
        cw.position.set(side * (capWidth * 0.5), capSpan.centerY, 0);
        tower.add(cw);
      }
      disposables.push(cutwaterGeo);

      // Heavy concrete pedestal collars wrapping each red tower leg (bottomY=0.2) down to -7.8m
      const collarSpan = placeVertical(1.05, BRIDGE_TOWER_CAP_BOTTOM_Y);
      const collarGeo = new THREE.BoxGeometry(6.8, collarSpan.height, 8.6);
      for (const side of [-1, 1]) {
        const collar = new THREE.Mesh(collarGeo, towerBaseConcreteMat);
        collar.position.set(side * (baseSpread - 0.1), collarSpan.centerY, 0);
        tower.add(collar);
      }
      disposables.push(collarGeo);

      // Wet waterline concrete anti-collision footing skirt breaking the -4.2m river surface (y = -7.8m .. -3.4m)
      const footingSpan = placeVertical(-3.4, BRIDGE_TOWER_CAP_BOTTOM_Y);
      const caissonGeo = new THREE.BoxGeometry(capWidth + 2.6, footingSpan.height, capDepth + 2.2);
      const caisson = new THREE.Mesh(caissonGeo, towerBaseDarkMat);
      caisson.position.set(0, footingSpan.centerY, 0);
      tower.add(caisson);
      disposables.push(caissonGeo);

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
    const lightPositions: Array<{ x: number; y: number; z: number; yaw: number; len: number }> = [];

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
      // Amber-yellow reflective crash guide strip flush along inner wall (4cm inward)
      const inOff = 0.04;
      pushQuadBothSides(
        amberStripPos, amberStripNorm, amberStripUv,
        seg.ax + seg.inNx * inOff, 0.24, seg.az + seg.inNz * inOff,
        seg.bx + seg.inNx * inOff, 0.24, seg.bz + seg.inNz * inOff,
        seg.bx + seg.inNx * inOff, 0.46, seg.bz + seg.inNz * inOff,
        seg.ax + seg.inNx * inOff, 0.46, seg.az + seg.inNz * inOff,
        uScale
      );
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

          // Warm orange ceiling light strips every ~18m along tunnel center
          const steps = Math.max(1, Math.floor(len / 18));
          for (let s = 0; s < steps; s++) {
            const t = (s + 0.5) / steps;
            lightPositions.push({
              x: rawAx + dxRaw * t,
              y: y1 - 0.12,
              z: rawAz + dzRaw * t,
              yaw,
              len: Math.min(6.5, (len / steps) * 0.52),
            });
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
      const lgGeo = new THREE.BoxGeometry(0.42, 0.14, 1);
      const lgMesh = new THREE.InstancedMesh(lgGeo, tunnelCeilingLightMat, lightPositions.length);
      const dummy = new THREE.Object3D();
      for (let i = 0; i < lightPositions.length; i++) {
        const lp = lightPositions[i];
        dummy.position.set(lp.x, lp.y, lp.z);
        dummy.rotation.set(0, lp.yaw, 0);
        dummy.scale.set(1, 1, lp.len);
        dummy.updateMatrix();
        lgMesh.setMatrixAt(i, dummy.matrix);
      }
      lgMesh.instanceMatrix.needsUpdate = true;
      group.add(lgMesh);
      disposables.push(lgGeo);
    }
  };
  buildTunnels();

  // 7. NEARBY CHINESE POI SIGNS (216 real entries, strictly distance-culled <= 220m)
  const poiEntries: PoiRuntimeEntry[] = map.pois.map((p, idx) => ({
    x: p.x,
    y: p.category === 'metro' ? 11.5 : p.category === 'tour' || p.category === 'hist' ? 14.5 : 8.5 + (idx % 4) * 2.2,
    z: p.z,
    category: p.category,
    name: p.name,
    sprite: null,
    tex: null,
    mat: null,
    builtMode: null,
    aspect: 1,
    isVertical: false,
  }));

  const POI_RADIUS = 220;
  const POI_RADIUS_SQ = POI_RADIUS * POI_RADIUS;
  let currentMode: LightingMode = initialMode;

  const ensurePoiSprite = (entry: PoiRuntimeEntry, isNightLike: boolean) => {
    if (!entry.sprite || entry.builtMode !== isNightLike) {
      if (entry.tex) entry.tex.dispose();
      const built = createPoiSignTexture(entry.category, entry.name, isNightLike);
      entry.tex = built.tex;
      entry.aspect = built.aspect;
      entry.isVertical = built.isVertical;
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
        entry.sprite.position.set(entry.x, entry.y, entry.z);
        const h = entry.isVertical ? 8.2 : entry.category === 'metro' ? 3.8 : 4.2;
        entry.sprite.scale.set(h * entry.aspect, h, 1);
        group.add(entry.sprite);
      } else {
        entry.mat.map = entry.tex;
        entry.mat.needsUpdate = true;
      }
    }
  };

  let lastPoiCheckTime = -1;
  const update = (elapsed: number, playerX: number, playerZ: number) => {
    // Scroll river ripples gently
    if (waterTextures) {
      waterTextures.map.offset.x = (elapsed * 0.018) % 1;
      waterTextures.map.offset.y = (elapsed * 0.008) % 1;
      waterTextures.bumpMap.offset.x = (elapsed * 0.024) % 1;
      waterTextures.bumpMap.offset.y = (-elapsed * 0.011) % 1;
    }

    // Distance-cull & smoothly fade POI signs (~10Hz update for near-zero CPU cost)
    if (poiEntries.length > 0 && (elapsed - lastPoiCheckTime > 0.1 || lastPoiCheckTime < 0)) {
      lastPoiCheckTime = elapsed;
      const isNightLike = currentMode !== 'day';
      for (const entry of poiEntries) {
        const dx = entry.x - playerX;
        const dz = entry.z - playerZ;
        const distSq = dx * dx + dz * dz;
        if (distSq <= POI_RADIUS_SQ) {
          ensurePoiSprite(entry, isNightLike);
          if (entry.sprite && entry.mat) {
            entry.sprite.visible = true;
            const dist = Math.sqrt(distSq);
            // Smooth fade-out between 150m and 220m
            const fade = dist < 150 ? 1.0 : Math.max(0, 1 - (dist - 150) / 70);
            entry.mat.opacity = fade * (isNightLike ? 0.96 : 0.92);
          }
        } else if (entry.sprite) {
          entry.sprite.visible = false;
        }
      }
    }
  };

  const applyLighting = (mode: LightingMode) => {
    currentMode = mode;
    lastPoiCheckTime = -1; // Force POI sign style refresh on lighting switch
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
      if (mode === 'day') {
        waterMat.color.setHex(0x207b96);
        waterMat.roughness = 0.28;
        waterMat.metalness = 0.22;
        waterMat.envMapIntensity = 0.48;
        waterMat.emissive.setHex(0x0a2e3c);
        waterMat.emissiveIntensity = 0.14;
      } else if (mode === 'dusk') {
        waterMat.color.setHex(0x3a3d5c);
        waterMat.roughness = 0.22;
        waterMat.metalness = 0.36;
        waterMat.envMapIntensity = 0.28;
        waterMat.emissive.setHex(0x6a3b2a);
        waterMat.emissiveIntensity = 0.32;
      } else {
        waterMat.color.setHex(0x071226);
        waterMat.roughness = 0.18;
        waterMat.metalness = 0.22;
        waterMat.envMapIntensity = 0.12;
        waterMat.emissive.setHex(0x0c2142);
        waterMat.emissiveIntensity = 0.55;
      }
    }
    if (lampBulbsMesh) {
      lampBulbsMesh.visible = mode !== 'day';
      lampBulbMat.color.setHex(mode === 'night' ? 0xffcb66 : 0xffb347);
      lampBulbMat.opacity = mode === 'night' ? 1.0 : 0.7;
    }
    if (bridgeTowerMats) {
      bridgeTowerMats.towerMat.emissiveIntensity = mode === 'night' ? 0.52 : mode === 'dusk' ? 0.28 : 0.04;
      bridgeTowerMats.towerBaseConcreteMat.emissiveIntensity = mode === 'night' ? 0.24 : mode === 'dusk' ? 0.14 : 0.0;
      bridgeTowerMats.towerBaseDarkMat.emissiveIntensity = mode === 'night' ? 0.18 : mode === 'dusk' ? 0.1 : 0.0;
    }
    if (riverbankMats) {
      if (mode === 'day') {
        riverbankMats.wallMat.color.setHex(0xd0d7e0);
        riverbankMats.lowerWallMat.color.setHex(0xb4bcc8);
        riverbankMats.copingMat.color.setHex(0xe2e7ee);
        riverbankMats.railMat.color.setHex(0xc4ccd6);
        riverbankMats.lowerRailMat.color.setHex(0x3a4452);
      } else if (mode === 'dusk') {
        riverbankMats.wallMat.color.setHex(0x888998);
        riverbankMats.lowerWallMat.color.setHex(0x6c7080);
        riverbankMats.copingMat.color.setHex(0x9a99a8);
        riverbankMats.railMat.color.setHex(0x8b90a0);
        riverbankMats.lowerRailMat.color.setHex(0x2c3442);
      } else {
        riverbankMats.wallMat.color.setHex(0x4a5468);
        riverbankMats.lowerWallMat.color.setHex(0x364054);
        riverbankMats.copingMat.color.setHex(0x5a657c);
        riverbankMats.railMat.color.setHex(0x5d6a82);
        riverbankMats.lowerRailMat.color.setHex(0x222c3c);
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
      for (const entry of poiEntries) {
        if (entry.tex) entry.tex.dispose();
        if (entry.mat) entry.mat.dispose();
      }
    },
  };
}
