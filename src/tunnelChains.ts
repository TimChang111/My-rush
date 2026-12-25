import { closestPointOnSeg2D, pointInRing2D } from './geoHelpers';
import { CityMapData, NormalizedBuilding, NormalizedRoad, Vec2Tuple } from './types';

export interface TunnelPortal {
  chainId: number;
  roadIdx: number;
  end: 0 | 1;
  x: number;
  z: number;
  /** Unit vector pointing outward from the tunnel into open air */
  outX: number;
  outZ: number;
  /** Unit vector pointing inward into the tunnel */
  inX: number;
  inZ: number;
  /** Three.js Y rotation aligning portal +Z outward toward open air */
  yaw: number;
  /** Net inner clear half-width (>= roadHalfWidth + 1.2m, consistent across connected chain junctions) */
  halfWidth: number;
  name: string;
  /** Omit left (-1) or right (+1) pillar if it would intrude into a closely parallel adjacent bore */
  omitLeftPillar?: boolean;
  omitRightPillar?: boolean;
}

export interface TunnelConnectorSegment {
  chainId: number;
  ax: number;
  az: number;
  bx: number;
  bz: number;
  hwA: number;
  hwB: number;
  roadIdxA: number;
  roadIdxB: number;
}

export interface TunnelJunctionCap {
  chainId: number;
  x: number;
  z: number;
  radius: number;
}

export interface TunnelChain {
  id: number;
  roads: NormalizedRoad[];
  roadIndices: number[];
  portals: TunnelPortal[];
  connectors: TunnelConnectorSegment[];
  junctionCaps: TunnelJunctionCap[];
}

export interface TunnelNetwork {
  roads: NormalizedRoad[];
  chains: TunnelChain[];
  portals: TunnelPortal[];
  connectors: TunnelConnectorSegment[];
  junctionCaps: TunnelJunctionCap[];
  /** Consistent smooth inner half-width per vertex for each tunnel road index in allRoads */
  roadVertexHalfWidths: Map<number, number[]>;
  /** Shared miter offset vector (unit*scale) at 2-way road-to-road joints keyed by `${roadIdx}:${end}` */
  jointMiters: Map<string, { mx: number; mz: number }>;
}

/** Merge continuous tu===1 tunnels ignoring road-name differences whenever endpoints are <= 16m */
export const TUNNEL_CONNECT_EPS = 16.0;
export const TUNNEL_INNER_CLEAR_PAD = 1.2; // m: added to each side of roadHalfWidth
export const TUNNEL_INNER_HEIGHT = 7.8; // m: >= 7.2m clear height for buses & chase camera
export const TUNNEL_WALL_THICK = 0.72; // m: structural concrete tunnel side wall thickness
/** Interior turn-vertex & road-joint longitudinal wall overlap to eliminate 1-frame white vertical slits */
export const TUNNEL_WALL_VERTEX_OVERLAP = 0.42;
/** Raised base height floor (m) for buildings straddling a tunnel body ("tunnel-through-building") */
export const TUNNEL_BUILDING_BASE_Y = 7.6;
/** Ground-level vehicle height cutoff (m) below which elevated tunnel-overpass buildings disable collision */
export const TUNNEL_BUILDING_COLLISION_CUTOFF_Y = 7.2;
/** Outward open-air clearance corridor length (m) in front of every exposed tunnel portal */
export const TUNNEL_PORTAL_CLEAR_LEN = 22.0;

export interface TunnelWallSegment {
  chainId: number;
  roadIdx: number;
  side: -1 | 1;
  /** Inner concrete wall start point */
  ax: number;
  az: number;
  /** Inner concrete wall end point */
  bx: number;
  bz: number;
  /** Corresponding road centerline endpoints */
  roadAx: number;
  roadAz: number;
  roadBx: number;
  roadBz: number;
  /** Matching outer wall start/end points */
  outerAx: number;
  outerAz: number;
  outerBx: number;
  outerBz: number;
  innerHalfWidth: number;
  /** Unit tangent along inner wall from A to B */
  ux: number;
  uz: number;
  /** Unit normal pointing INWARD toward the owning tunnel driving lane */
  inNx: number;
  inNz: number;
  length: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface TunnelPortalPillarSegment {
  portalRoadIdx: number;
  side: -1 | 1;
  ax: number;
  az: number;
  bx: number;
  bz: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface TunnelPortalPillar {
  portalRoadIdx: number;
  portalEnd: 0 | 1;
  side: -1 | 1;
  cx: number;
  cz: number;
  corners: [Vec2Tuple, Vec2Tuple, Vec2Tuple, Vec2Tuple];
  edges: TunnelPortalPillarSegment[];
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface BuildingTunnelClearanceStats {
  elevatedCount: number;
  portalRemovedCount: number;
  totalAffected: number;
  elevatedIndices: number[];
  portalRemovedIndices: number[];
}

export function getTunnelInnerHalfWidth(road: Pick<NormalizedRoad, 'width'>): number {
  return Math.max(5.2, road.width * 0.5 + TUNNEL_INNER_CLEAR_PAD);
}

/**
 * Computes exact 2D squared distance between segment AB and segment CD (0 if intersecting).
 */
export function segmentToSegmentDistSq2D(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  cx: number,
  cz: number,
  dx: number,
  dz: number
): number {
  const rx = bx - ax;
  const rz = bz - az;
  const sx = dx - cx;
  const sz = dz - cz;
  const denom = rx * sz - rz * sx;
  if (Math.abs(denom) > 1e-9) {
    const qpx = cx - ax;
    const qpz = cz - az;
    const t = (qpx * sz - qpz * sx) / denom;
    const u = (qpx * rz - qpz * rx) / denom;
    if (t >= 0 && t <= 1 && u >= 0 && u <= 1) {
      return 0;
    }
  }
  const d1 = closestPointOnSeg2D(ax, az, cx, cz, dx, dz).distSq;
  const d2 = closestPointOnSeg2D(bx, bz, cx, cz, dx, dz).distSq;
  const d3 = closestPointOnSeg2D(cx, cz, ax, az, bx, bz).distSq;
  const d4 = closestPointOnSeg2D(dx, dz, ax, az, bx, bz).distSq;
  return Math.min(d1, d2, d3, d4);
}

function polygonSegmentDistSq2D(
  poly: Vec2Tuple[],
  ax: number,
  az: number,
  bx: number,
  bz: number
): number {
  if (pointInRing2D(ax, az, poly) || pointInRing2D(bx, bz, poly)) {
    return 0;
  }
  let bestSq = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const [cx, cz] = poly[i];
    const [dx, dz] = poly[(i + 1) % poly.length];
    const dSq = segmentToSegmentDistSq2D(ax, az, bx, bz, cx, cz, dx, dz);
    if (dSq === 0) return 0;
    if (dSq < bestSq) bestSq = dSq;
  }
  return bestSq;
}

/**
 * Determines whether two tunnel endpoints within `connectDist` (default 16m) represent a real
 * sequential/branch connection (ignoring road name differences) rather than side-by-side
 * parallel twin-bore external portals opening outward in the same direction.
 */
function shouldConnectTunnelEndpoints(
  aPt: Vec2Tuple,
  aOutX: number,
  aOutZ: number,
  bPt: Vec2Tuple,
  bOutX: number,
  bOutZ: number,
  connectDist: number
): { connect: boolean; dist: number } {
  const dx = bPt[0] - aPt[0];
  const dz = bPt[1] - aPt[1];
  const distSq = dx * dx + dz * dz;
  if (distSq > connectDist * connectDist) {
    return { connect: false, dist: Math.sqrt(distSq) };
  }
  const dist = Math.sqrt(distSq);

  // Directly touching or nearly touching endpoints (<= 2.5m): always connect
  if (dist <= 2.5) {
    return { connect: true, dist };
  }

  const ux = dx / dist;
  const uz = dz / dist;
  const outDot = aOutX * bOutX + aOutZ * bOutZ;
  // Positive when B lies ahead of A's open end (leaving tunnel A toward B)
  const aFacesB = ux * aOutX + uz * aOutZ;
  // Positive when A lies ahead of B's open end (leaving tunnel B toward A)
  const bFacesA = -ux * bOutX - uz * bOutZ;

  // Reject parallel side-by-side twin portals pointing outward in the same direction
  // (e.g. dual-bore highway tunnels separated laterally by 5m-14m with outDot > 0.72)
  if (outDot > 0.72 && (aFacesB <= 0.25 || bFacesA <= 0.25)) {
    return { connect: false, dist };
  }

  // Genuine head-to-tail continuation across a <= 16m gap (both openings face each other)
  if (aFacesB > 0.2 && bFacesA > 0.2) {
    return { connect: true, dist };
  }

  // Angled L-corner / Y-merge where one opening aims into the other non-parallel tunnel
  if (
    outDot < 0.55 &&
    ((aFacesB > 0.4 && bFacesA > -0.2) || (bFacesA > 0.4 && aFacesB > -0.2))
  ) {
    return { connect: true, dist };
  }

  return { connect: false, dist };
}

/**
 * Groups `isTunnel && !isBridge` roads whose endpoints connect within `connectDist` (default 16m,
 * ignoring road name differences) OR meet via interior T-junctions on another tunnel's bore into
 * continuous Tunnel Chains. Exposed portals are generated STRICTLY at genuine open-air external
 * openings — NEVER between two linked underground segments (e.g. 临江门地下道 → 石灰市地下道 →
 * 解放碑地下环道 → 凤凰门地下道).
 */
export function buildTunnelChains(
  allRoads: NormalizedRoad[],
  connectDist = TUNNEL_CONNECT_EPS
): TunnelNetwork {
  const tunnelEntries: Array<{ road: NormalizedRoad; roadIdx: number }> = [];
  for (let i = 0; i < allRoads.length; i++) {
    const r = allRoads[i];
    if (r.isTunnel && !r.isBridge && r.p.length >= 2) {
      tunnelEntries.push({ road: r, roadIdx: i });
    }
  }

  const n = tunnelEntries.length;
  if (n === 0) {
    return {
      roads: [],
      chains: [],
      portals: [],
      connectors: [],
      junctionCaps: [],
      roadVertexHalfWidths: new Map(),
      jointMiters: new Map(),
    };
  }

  const parent = new Int32Array(n);
  for (let i = 0; i < n; i++) parent[i] = i;

  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  interface EndpointRec {
    epIdx: number;
    entryIdx: number;
    roadIdx: number;
    end: 0 | 1;
    pt: Vec2Tuple;
    innerPt: Vec2Tuple;
    outX: number;
    outZ: number;
    connected: boolean;
    neighbors: number[]; // connected endpoint indices
  }

  const endpoints: EndpointRec[] = [];

  for (let i = 0; i < n; i++) {
    const entry = tunnelEntries[i];
    const p = entry.road.p;
    for (const end of [0, 1] as const) {
      const pt = end === 0 ? p[0] : p[p.length - 1];
      const innerPt = end === 0 ? p[1] : p[p.length - 2];
      const dx = pt[0] - innerPt[0];
      const dz = pt[1] - innerPt[1];
      const len = Math.hypot(dx, dz) || 1;
      endpoints.push({
        epIdx: endpoints.length,
        entryIdx: i,
        roadIdx: entry.roadIdx,
        end,
        pt,
        innerPt,
        outX: dx / len,
        outZ: dz / len,
        connected: false,
        neighbors: [],
      });
    }
  }

  const pendingConnectors: Array<{
    entryA: number;
    entryB: number;
    roadIdxA: number;
    roadIdxB: number;
    ax: number;
    az: number;
    bx: number;
    bz: number;
  }> = [];

  const junctionGroups: Array<{
    entryIndices: number[];
    endpoints: EndpointRec[];
    x: number;
    z: number;
    isTJunction: boolean;
  }> = [];

  // 1. Endpoint-to-endpoint connections within connectDist (<= 16m, ignoring road name differences)
  for (let i = 0; i < endpoints.length; i++) {
    const a = endpoints[i];
    for (let j = i + 1; j < endpoints.length; j++) {
      const b = endpoints[j];
      if (a.entryIdx === b.entryIdx) continue;
      const check = shouldConnectTunnelEndpoints(
        a.pt,
        a.outX,
        a.outZ,
        b.pt,
        b.outX,
        b.outZ,
        connectDist
      );
      if (check.connect) {
        a.connected = true;
        b.connected = true;
        a.neighbors.push(b.epIdx);
        b.neighbors.push(a.epIdx);
        union(a.entryIdx, b.entryIdx);
        if (check.dist > 0.25) {
          pendingConnectors.push({
            entryA: a.entryIdx,
            entryB: b.entryIdx,
            roadIdxA: a.roadIdx,
            roadIdxB: b.roadIdx,
            ax: a.pt[0],
            az: a.pt[1],
            bx: b.pt[0],
            bz: b.pt[1],
          });
        }
      }
    }
  }

  // 2. Interior T-junctions: endpoint of tunnel A terminating directly on the interior bore of tunnel B
  // (e.g. 凤凰门地下道 R426:e0, 储奇门地下道 R169:e1, 太平门地下道 R167:e0 -> 解放碑地下环道 R170)
  for (const ep of endpoints) {
    if (ep.connected) continue;
    let bestTarget: {
      entryIdx: number;
      roadIdx: number;
      cx: number;
      cz: number;
      dist: number;
    } | null = null;

    for (let bEntry = 0; bEntry < n; bEntry++) {
      if (bEntry === ep.entryIdx) continue;
      const rb = tunnelEntries[bEntry].road;
      const bHw = getTunnelInnerHalfWidth(rb);
      const tThresh = Math.max(4.0, bHw * 0.85);

      // Avoid fusing parallel twin-bore portals sitting beside another bore's external portal
      const bEnd0 = endpoints[bEntry * 2];
      const bEnd1 = endpoints[bEntry * 2 + 1];
      const dToEnd0 = Math.hypot(ep.pt[0] - bEnd0.pt[0], ep.pt[1] - bEnd0.pt[1]);
      const dToEnd1 = Math.hypot(ep.pt[0] - bEnd1.pt[0], ep.pt[1] - bEnd1.pt[1]);
      if (
        (dToEnd0 <= bHw + 3.0 &&
          dToEnd0 > 2.5 &&
          ep.outX * bEnd0.outX + ep.outZ * bEnd0.outZ > 0.72) ||
        (dToEnd1 <= bHw + 3.0 &&
          dToEnd1 > 2.5 &&
          ep.outX * bEnd1.outX + ep.outZ * bEnd1.outZ > 0.72)
      ) {
        continue;
      }

      for (let k = 0; k < rb.p.length - 1; k++) {
        const [ax, az] = rb.p[k];
        const [bx, bz] = rb.p[k + 1];
        if (
          ep.pt[0] < Math.min(ax, bx) - tThresh ||
          ep.pt[0] > Math.max(ax, bx) + tThresh ||
          ep.pt[1] < Math.min(az, bz) - tThresh ||
          ep.pt[1] > Math.max(az, bz) + tThresh
        ) {
          continue;
        }
        const cp = closestPointOnSeg2D(ep.pt[0], ep.pt[1], ax, az, bx, bz);
        const dist = Math.sqrt(cp.distSq);
        if (dist <= tThresh && (!bestTarget || dist < bestTarget.dist)) {
          bestTarget = {
            entryIdx: bEntry,
            roadIdx: tunnelEntries[bEntry].roadIdx,
            cx: cp.x,
            cz: cp.z,
            dist,
          };
        }
      }
    }

    if (bestTarget) {
      ep.connected = true;
      union(ep.entryIdx, bestTarget.entryIdx);
      junctionGroups.push({
        entryIndices: [ep.entryIdx, bestTarget.entryIdx],
        endpoints: [ep],
        x: (ep.pt[0] + bestTarget.cx) * 0.5,
        z: (ep.pt[1] + bestTarget.cz) * 0.5,
        isTJunction: true,
      });
      if (bestTarget.dist > 0.35) {
        pendingConnectors.push({
          entryA: ep.entryIdx,
          entryB: bestTarget.entryIdx,
          roadIdxA: ep.roadIdx,
          roadIdxB: bestTarget.roadIdx,
          ax: ep.pt[0],
          az: ep.pt[1],
          bx: bestTarget.cx,
          bz: bestTarget.cz,
        });
      }
    }
  }

  // 3. Collect endpoint-to-endpoint connected components (junction clusters)
  const epVisited = new Uint8Array(endpoints.length);
  for (let i = 0; i < endpoints.length; i++) {
    if (epVisited[i] || endpoints[i].neighbors.length === 0) continue;
    const queue = [i];
    epVisited[i] = 1;
    const groupEps: EndpointRec[] = [];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      const rec = endpoints[cur];
      groupEps.push(rec);
      for (const nb of rec.neighbors) {
        if (!epVisited[nb]) {
          epVisited[nb] = 1;
          queue.push(nb);
        }
      }
    }
    let sx = 0;
    let sz = 0;
    for (const e of groupEps) {
      sx += e.pt[0];
      sz += e.pt[1];
    }
    junctionGroups.push({
      entryIndices: Array.from(new Set(groupEps.map((e) => e.entryIdx))),
      endpoints: groupEps,
      x: sx / groupEps.length,
      z: sz / groupEps.length,
      isTJunction: false,
    });
  }

  // 4. Compute consistent per-vertex inner half-widths so NO connected tunnel joint ever has
  // a sudden inward choke step (e.g. 临江门 5.70 -> 石灰市 R441 6.60 -> R440 5.20 smoothly blends!)
  const roadVertexHalfWidths = new Map<number, number[]>();
  const roadBaseHw = new Map<number, number>();
  for (const { road, roadIdx } of tunnelEntries) {
    const baseHw = getTunnelInnerHalfWidth(road);
    roadBaseHw.set(roadIdx, baseHw);
    roadVertexHalfWidths.set(
      roadIdx,
      new Array<number>(road.p.length).fill(baseHw)
    );
  }

  // First assign every junction's unified half-width to its meeting endpoints
  const endpointTargetHw = new Map<string, number>();
  for (const jg of junctionGroups) {
    let jHw = 5.2;
    for (const eIdx of jg.entryIndices) {
      const hw = getTunnelInnerHalfWidth(tunnelEntries[eIdx].road);
      if (hw > jHw) jHw = hw;
    }
    for (const ep of jg.endpoints) {
      const key = `${ep.roadIdx}:${ep.end}`;
      const prev = endpointTargetHw.get(key) ?? 0;
      if (jHw > prev) endpointTargetHw.set(key, jHw);
    }
  }

  const WIDTH_BLEND_DIST = 36.0;
  for (const { road, roadIdx } of tunnelEntries) {
    const baseHw = roadBaseHw.get(roadIdx)!;
    const vhw = roadVertexHalfWidths.get(roadIdx)!;
    const startHw = Math.max(baseHw, endpointTargetHw.get(`${roadIdx}:0`) ?? baseHw);
    const endHw = Math.max(baseHw, endpointTargetHw.get(`${roadIdx}:1`) ?? baseHw);

    // Compute cumulative arc length
    const arc = new Float64Array(road.p.length);
    for (let i = 1; i < road.p.length; i++) {
      arc[i] =
        arc[i - 1] +
        Math.hypot(road.p[i][0] - road.p[i - 1][0], road.p[i][1] - road.p[i - 1][1]);
    }
    const totalLen = arc[road.p.length - 1];

    if (totalLen <= 45 && Math.abs(startHw - endHw) < 0.05 && startHw > baseHw) {
      // Short interior bridge road between two wide segments stays uniformly wide (zero pinch)
      for (let i = 0; i < vhw.length; i++) vhw[i] = startHw;
    } else {
      vhw[0] = startHw;
      vhw[vhw.length - 1] = endHw;
      for (let i = 1; i < vhw.length - 1; i++) {
        let hw = baseHw;
        if (startHw > baseHw && arc[i] < WIDTH_BLEND_DIST) {
          const t = 1 - arc[i] / WIDTH_BLEND_DIST;
          const s = t * t * (3 - 2 * t);
          hw = Math.max(hw, baseHw + (startHw - baseHw) * s);
        }
        const rem = totalLen - arc[i];
        if (endHw > baseHw && rem < WIDTH_BLEND_DIST) {
          const t = 1 - rem / WIDTH_BLEND_DIST;
          const s = t * t * (3 - 2 * t);
          hw = Math.max(hw, baseHw + (endHw - baseHw) * s);
        }
        vhw[i] = hw;
      }
    }
  }

  // 5. Compute exact shared miters for every clean 2-way road-to-road continuation joint
  const jointMiters = new Map<string, { mx: number; mz: number }>();
  for (const jg of junctionGroups) {
    if (jg.isTJunction || jg.endpoints.length !== 2) continue;
    const [epA, epB] = jg.endpoints;
    if (Math.hypot(epA.pt[0] - epB.pt[0], epA.pt[1] - epB.pt[1]) > 2.5) continue;
    // Direction vectors leaving the junction are (-outX, -outZ); straight continuation has outDot ~ -1
    const outDot = epA.outX * epB.outX + epA.outZ * epB.outZ;
    if (outDot > -0.78) continue; // Sharp bend (> ~38 deg) handled as branch junction

    // Tangent along road A at epA in A's own polyline order (p[i] -> p[i+1])
    const dirAx = epA.end === 1 ? epA.outX : -epA.outX;
    const dirAz = epA.end === 1 ? epA.outZ : -epA.outZ;
    // Tangent along road B aligned to flow in the same direction as A
    const rawDirBx = epB.end === 0 ? -epB.outX : epB.outX;
    const rawDirBz = epB.end === 0 ? -epB.outZ : epB.outZ;
    const sameFlow = dirAx * rawDirBx + dirAz * rawDirBz >= 0;
    const flowBx = sameFlow ? rawDirBx : -rawDirBx;
    const flowBz = sameFlow ? rawDirBz : -rawDirBz;

    const pAx = -dirAz;
    const pAz = dirAx;
    const pBx = -flowBz;
    const pBz = flowBx;
    const sumX = pAx + pBx;
    const sumZ = pAz + pBz;
    const sLen = Math.hypot(sumX, sumZ);
    if (sLen > 1e-4) {
      const uxM = sumX / sLen;
      const uzM = sumZ / sLen;
      const cosHalf = Math.max(0.74, uxM * pAx + uzM * pAz);
      const scale = Math.min(1.35, 1 / cosHalf);
      const mx = uxM * scale;
      const mz = uzM * scale;
      jointMiters.set(`${epA.roadIdx}:${epA.end}`, { mx, mz });
      // For B: if sameFlow, B's side=+1 matches A's side=+1; otherwise flip sign
      const bSign = sameFlow ? 1 : -1;
      jointMiters.set(`${epB.roadIdx}:${epB.end}`, { mx: mx * bSign, mz: mz * bSign });
    }
  }

  // 6. Collect grouped chains in deterministic order
  const chainMap = new Map<number, TunnelChain>();
  const chains: TunnelChain[] = [];
  for (let i = 0; i < n; i++) {
    const root = find(i);
    let chain = chainMap.get(root);
    if (!chain) {
      chain = {
        id: chains.length,
        roads: [],
        roadIndices: [],
        portals: [],
        connectors: [],
        junctionCaps: [],
      };
      chainMap.set(root, chain);
      chains.push(chain);
    }
    chain.roads.push(tunnelEntries[i].road);
    chain.roadIndices.push(tunnelEntries[i].roadIdx);
  }

  // Attach gap connectors to their owning chain
  const connectors: TunnelConnectorSegment[] = [];
  for (const pc of pendingConnectors) {
    const root = find(pc.entryA);
    const chain = chainMap.get(root)!;
    const hwArrA = roadVertexHalfWidths.get(pc.roadIdxA)!;
    const hwArrB = roadVertexHalfWidths.get(pc.roadIdxB)!;
    const rA = allRoads[pc.roadIdxA];
    const rB = allRoads[pc.roadIdxB];
    const dA0 = Math.hypot(pc.ax - rA.p[0][0], pc.az - rA.p[0][1]);
    const dA1 = Math.hypot(pc.ax - rA.p[rA.p.length - 1][0], pc.az - rA.p[rA.p.length - 1][1]);
    const hwA = dA0 <= dA1 ? hwArrA[0] : hwArrA[hwArrA.length - 1];
    const dB0 = Math.hypot(pc.bx - rB.p[0][0], pc.bz - rB.p[0][1]);
    const dB1 = Math.hypot(pc.bx - rB.p[rB.p.length - 1][0], pc.bz - rB.p[rB.p.length - 1][1]);
    const hwB = dB0 <= dB1 ? hwArrB[0] : hwArrB[hwArrB.length - 1];
    const conn: TunnelConnectorSegment = {
      chainId: chain.id,
      ax: pc.ax,
      az: pc.az,
      bx: pc.bx,
      bz: pc.bz,
      hwA,
      hwB,
      roadIdxA: pc.roadIdxA,
      roadIdxB: pc.roadIdxB,
    };
    chain.connectors.push(conn);
    connectors.push(conn);
  }

  // Attach ceiling junction caps at multi-road underground forks & T-junctions
  const junctionCaps: TunnelJunctionCap[] = [];
  for (const jg of junctionGroups) {
    const distinctCount = new Set(jg.entryIndices).size;
    let needsCap = jg.isTJunction || distinctCount >= 3;
    if (!needsCap && jg.endpoints.length === 2) {
      const [epA, epB] = jg.endpoints;
      const outDot = epA.outX * epB.outX + epA.outZ * epB.outZ;
      if (outDot > -0.78) needsCap = true;
    }
    if (!needsCap) continue;

    const root = find(jg.entryIndices[0]);
    const chain = chainMap.get(root)!;
    let maxHw = 5.2;
    for (const eIdx of jg.entryIndices) {
      const rIdx = tunnelEntries[eIdx].roadIdx;
      const hwArr = roadVertexHalfWidths.get(rIdx)!;
      for (const h of hwArr) if (h > maxHw) maxHw = h;
    }
    const cap: TunnelJunctionCap = {
      chainId: chain.id,
      x: jg.x,
      z: jg.z,
      radius: maxHw + TUNNEL_WALL_THICK + 0.5,
    };
    chain.junctionCaps.push(cap);
    junctionCaps.push(cap);
  }

  // 7. Generate exposed portals STRICTLY at unconnected genuine open-air chain openings
  const portals: TunnelPortal[] = [];
  for (const ep of endpoints) {
    if (ep.connected) continue;
    const entry = tunnelEntries[ep.entryIdx];
    const root = find(ep.entryIdx);
    const chain = chainMap.get(root)!;
    const yaw = Math.atan2(ep.outX, ep.outZ);
    const vhw = roadVertexHalfWidths.get(entry.roadIdx)!;
    const halfWidth = ep.end === 0 ? vhw[0] : vhw[vhw.length - 1];

    // Check whether either portal pillar would fall inside an adjacent closely-parallel bore
    const pillarOffset = halfWidth + 0.58;
    const rightX = Math.cos(yaw);
    const rightZ = -Math.sin(yaw);
    const checkPillarIntrudesOtherBore = (side: -1 | 1): boolean => {
      const px = ep.pt[0] + rightX * pillarOffset * side;
      const pz = ep.pt[1] + rightZ * pillarOffset * side;
      for (const other of tunnelEntries) {
        if (other.roadIdx === entry.roadIdx) continue;
        const oHw = getTunnelInnerHalfWidth(other.road);
        const limSq = (oHw - 0.1) * (oHw - 0.1);
        for (let k = 0; k < other.road.p.length - 1; k++) {
          const [ax, az] = other.road.p[k];
          const [bx, bz] = other.road.p[k + 1];
          if (closestPointOnSeg2D(px, pz, ax, az, bx, bz).distSq < limSq) {
            return true;
          }
        }
      }
      return false;
    };

    const portal: TunnelPortal = {
      chainId: chain.id,
      roadIdx: entry.roadIdx,
      end: ep.end,
      x: ep.pt[0],
      z: ep.pt[1],
      outX: ep.outX,
      outZ: ep.outZ,
      inX: -ep.outX,
      inZ: -ep.outZ,
      yaw,
      halfWidth,
      name: entry.road.n || '隧道',
      omitLeftPillar: checkPillarIntrudesOtherBore(-1),
      omitRightPillar: checkPillarIntrudesOtherBore(1),
    };
    chain.portals.push(portal);
    portals.push(portal);
  }

  return {
    roads: tunnelEntries.map((e) => e.road),
    chains,
    portals,
    connectors,
    junctionCaps,
    roadVertexHalfWidths,
    jointMiters,
  };
}

interface TunnelBranchLink {
  otherRoadIdx: number;
  jx: number;
  jz: number;
}

/**
 * Detects genuine underground Y-forks (3+ tunnels meeting at a node or sharp >35 deg
 * bend junction) and interior T-junctions so internal dividing curtains are cleanly trimmed
 * flush to the branch bore while EVERY outer tunnel wall stays 100% sealed.
 */
function collectTunnelBranchLinks(
  allRoads: NormalizedRoad[],
  tunnelRoadIndices: number[],
  connectDist = TUNNEL_CONNECT_EPS
): Map<number, TunnelBranchLink[]> {
  const links = new Map<number, TunnelBranchLink[]>();
  const addLink = (a: number, b: number, jx: number, jz: number) => {
    let listA = links.get(a);
    if (!listA) {
      listA = [];
      links.set(a, listA);
    }
    listA.push({ otherRoadIdx: b, jx, jz });

    let listB = links.get(b);
    if (!listB) {
      listB = [];
      links.set(b, listB);
    }
    listB.push({ otherRoadIdx: a, jx, jz });
  };

  interface EndNode {
    roadIdx: number;
    x: number;
    z: number;
    /** Unit direction pointing AWAY from this endpoint along the road (inward) */
    dirX: number;
    dirZ: number;
  }

  const endNodes: EndNode[] = [];
  for (const rIdx of tunnelRoadIndices) {
    const r = allRoads[rIdx];
    const p0 = r.p[0];
    const p1 = r.p[1];
    const d0x = p1[0] - p0[0];
    const d0z = p1[1] - p0[1];
    const l0 = Math.hypot(d0x, d0z) || 1;
    endNodes.push({ roadIdx: rIdx, x: p0[0], z: p0[1], dirX: d0x / l0, dirZ: d0z / l0 });

    const pN = r.p[r.p.length - 1];
    const pPrev = r.p[r.p.length - 2];
    const d1x = pPrev[0] - pN[0];
    const d1z = pPrev[1] - pN[1];
    const l1 = Math.hypot(d1x, d1z) || 1;
    endNodes.push({ roadIdx: rIdx, x: pN[0], z: pN[1], dirX: d1x / l1, dirZ: d1z / l1 });
  }

  // 1. Cluster genuinely connected endpoints: >= 3 distinct tunnel roads (Y-fork)
  // or 2 roads meeting at a sharp angle (> 35 deg from straight continuation)
  const visited = new Uint8Array(endNodes.length);
  for (let i = 0; i < endNodes.length; i++) {
    if (visited[i]) continue;
    const cluster: EndNode[] = [endNodes[i]];
    visited[i] = 1;
    for (let j = i + 1; j < endNodes.length; j++) {
      if (visited[j]) continue;
      for (const c of cluster) {
        const check = shouldConnectTunnelEndpoints(
          [c.x, c.z],
          -c.dirX,
          -c.dirZ,
          [endNodes[j].x, endNodes[j].z],
          -endNodes[j].dirX,
          -endNodes[j].dirZ,
          connectDist
        );
        if (check.connect) {
          cluster.push(endNodes[j]);
          visited[j] = 1;
          break;
        }
      }
    }
    const distinctRoads = new Set(cluster.map((n) => n.roadIdx));
    if (distinctRoads.size < 2) continue;

    let cx = 0;
    let cz = 0;
    for (const c of cluster) {
      cx += c.x;
      cz += c.z;
    }
    cx /= cluster.length;
    cz /= cluster.length;

    let isBranch = distinctRoads.size >= 3;
    if (!isBranch && cluster.length === 2) {
      const dot = cluster[0].dirX * cluster[1].dirX + cluster[0].dirZ * cluster[1].dirZ;
      if (dot > -0.82) isBranch = true;
    }

    if (isBranch) {
      for (let a = 0; a < cluster.length; a++) {
        for (let b = a + 1; b < cluster.length; b++) {
          if (cluster[a].roadIdx !== cluster[b].roadIdx) {
            addLink(cluster[a].roadIdx, cluster[b].roadIdx, cx, cz);
          }
        }
      }
    }
  }

  // 2. Interior T-junctions: endpoint of tunnel A terminating directly on the body of tunnel B
  for (const en of endNodes) {
    for (const bIdx of tunnelRoadIndices) {
      if (bIdx === en.roadIdx) continue;
      const rb = allRoads[bIdx];
      const dStart = Math.hypot(en.x - rb.p[0][0], en.z - rb.p[0][1]);
      const dEnd = Math.hypot(
        en.x - rb.p[rb.p.length - 1][0],
        en.z - rb.p[rb.p.length - 1][1]
      );
      if (dStart <= 2.5 || dEnd <= 2.5) continue;

      const tLim = Math.max(4.0, getTunnelInnerHalfWidth(rb) * 0.85);
      const tLimSq = tLim * tLim;
      for (let i = 0; i < rb.p.length - 1; i++) {
        const [ax, az] = rb.p[i];
        const [bx, bz] = rb.p[i + 1];
        if (
          en.x < Math.min(ax, bx) - tLim ||
          en.x > Math.max(ax, bx) + tLim ||
          en.z < Math.min(az, bz) - tLim ||
          en.z > Math.max(az, bz) + tLim
        ) {
          continue;
        }
        const cp = closestPointOnSeg2D(en.x, en.z, ax, az, bx, bz);
        if (cp.distSq <= tLimSq) {
          addLink(en.roadIdx, bIdx, (en.x + cp.x) * 0.5, (en.z + cp.z) * 0.5);
          break;
        }
      }
    }
  }

  return links;
}

function isPointInsideRoadBore(
  px: number,
  pz: number,
  road: NormalizedRoad,
  vhw: number[] | undefined,
  inset = 0.04
): boolean {
  const fallbackHw = getTunnelInnerHalfWidth(road);
  for (let i = 0; i < road.p.length - 1; i++) {
    const [ax, az] = road.p[i];
    const [bx, bz] = road.p[i + 1];
    const hwA = vhw ? vhw[i] : fallbackHw;
    const hwB = vhw ? vhw[i + 1] : fallbackHw;
    const maxLim = Math.max(1.0, Math.max(hwA, hwB) - inset);
    if (
      px < Math.min(ax, bx) - maxLim ||
      px > Math.max(ax, bx) + maxLim ||
      pz < Math.min(az, bz) - maxLim ||
      pz > Math.max(az, bz) + maxLim
    ) {
      continue;
    }
    const cp = closestPointOnSeg2D(px, pz, ax, az, bx, bz);
    const localHw = hwA + (hwB - hwA) * cp.t;
    const lim = Math.max(1.0, localHw - inset);
    if (cp.distSq < lim * lim) {
      return true;
    }
  }
  return false;
}

/**
 * Single Source of Truth for ALL tunnel left & right inner walls (`tu === 1 && !isBridge`).
 * Consumed identically by:
 * 1. 3D tunnel wall rendering (`chongqingV2.ts`)
 * 2. Physical car/scooter tunnel wall collision (`carPhysics.ts`)
 * 3. 3-point chase camera anti-occlusion checks (`geoHelpers.ts` / `GameCanvas.tsx`)
 *
 * Features:
 * - Consistent smooth per-vertex inner wall widths across every connected tunnel chain
 * - Exact shared miters across 2-way road-to-road joints + 0.42m longitudinal overlap at every
 *   interior turn vertex so zero 1-frame white vertical seam can ever appear
 * - Sub-centimeter binary-searched flush trimming at Y-forks/T-junctions with zero gaps and
 *   zero protruding wall stubs
 * - Seamless wall segments across <= 16m gap connectors
 */
export function collectTunnelWallSegments(
  allRoads: NormalizedRoad[],
  existingNetwork?: TunnelNetwork,
  connectDist = TUNNEL_CONNECT_EPS
): TunnelWallSegment[] {
  const net = existingNetwork ?? buildTunnelChains(allRoads, connectDist);
  if (net.roads.length === 0) return [];

  const exposedPortalKeys = new Set<string>();
  for (const portal of net.portals) {
    exposedPortalKeys.add(`${portal.roadIdx}:${portal.end}`);
  }

  const allTunnelRoadIndices: number[] = [];
  for (const chain of net.chains) {
    for (const rIdx of chain.roadIndices) allTunnelRoadIndices.push(rIdx);
  }
  const branchLinks = collectTunnelBranchLinks(allRoads, allTunnelRoadIndices, connectDist);
  const BRANCH_CHECK_RADIUS_SQ = 26 * 26;

  const isInsideConnectedBranch = (
    px: number,
    pz: number,
    selfRoadIdx: number
  ): boolean => {
    const bl = branchLinks.get(selfRoadIdx);
    if (!bl) return false;
    for (const link of bl) {
      const dx = px - link.jx;
      const dz = pz - link.jz;
      if (dx * dx + dz * dz > BRANCH_CHECK_RADIUS_SQ) continue;
      if (
        isPointInsideRoadBore(
          px,
          pz,
          allRoads[link.otherRoadIdx],
          net.roadVertexHalfWidths.get(link.otherRoadIdx),
          0.02
        )
      ) {
        return true;
      }
    }
    return false;
  };

  const segments: TunnelWallSegment[] = [];

  const pushWallPiece = (
    chainId: number,
    roadIdx: number,
    side: -1 | 1,
    sax: number,
    saz: number,
    sbx: number,
    sbz: number,
    soAx: number,
    soAz: number,
    soBx: number,
    soBz: number,
    srAx: number,
    srAz: number,
    srBx: number,
    srBz: number,
    innerHw: number
  ) => {
    const wdx = sbx - sax;
    const wdz = sbz - saz;
    const subLen = Math.hypot(wdx, wdz);
    if (subLen < 0.15) return;
    const wUx = wdx / subLen;
    const wUz = wdz / subLen;
    const inNx = wUz * side;
    const inNz = -wUx * side;
    segments.push({
      chainId,
      roadIdx,
      side,
      ax: sax,
      az: saz,
      bx: sbx,
      bz: sbz,
      roadAx: srAx,
      roadAz: srAz,
      roadBx: srBx,
      roadBz: srBz,
      outerAx: soAx,
      outerAz: soAz,
      outerBx: soBx,
      outerBz: soBz,
      innerHalfWidth: innerHw,
      ux: wUx,
      uz: wUz,
      inNx,
      inNz,
      length: subLen,
      minX: Math.min(sax, sbx),
      maxX: Math.max(sax, sbx),
      minZ: Math.min(saz, sbz),
      maxZ: Math.max(saz, sbz),
    });
  };

  for (const chain of net.chains) {
    for (let rLocal = 0; rLocal < chain.roads.length; rLocal++) {
      const tr = chain.roads[rLocal];
      const roadIdx = chain.roadIndices[rLocal];
      const vhw = net.roadVertexHalfWidths.get(roadIdx)!;
      const vCount = tr.p.length;
      const roadBranchLinks = branchLinks.get(roadIdx);

      const startIsExposed = exposedPortalKeys.has(`${roadIdx}:0`);
      const endIsExposed = exposedPortalKeys.has(`${roadIdx}:1`);

      // Compute mitered vertex perpendiculars (including shared 2-way road-to-road miters!)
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
          const jm = net.jointMiters.get(`${roadIdx}:0`);
          if (jm) {
            miterX[v] = jm.mx;
            miterZ[v] = jm.mz;
            continue;
          }
        } else if (v === vCount - 1) {
          const jm = net.jointMiters.get(`${roadIdx}:1`);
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
        const rawLen = Math.hypot(dxRaw, dzRaw);
        if (rawLen < 0.25) continue;

        const hwA = vhw[i];
        const hwB = vhw[i + 1];
        const outerHwA = hwA + TUNNEL_WALL_THICK;
        const outerHwB = hwB + TUNNEL_WALL_THICK;
        const avgHw = (hwA + hwB) * 0.5;

        const maX = miterX[i];
        const maZ = miterZ[i];
        const mbX = miterX[i + 1];
        const mbZ = miterZ[i + 1];

        const canOverlapStart = i > 0 || !startIsExposed;
        const canOverlapEnd = i < vCount - 2 || !endIsExposed;

        for (const side of [-1, 1] as const) {
          const baseWAx = rawAx + maX * hwA * side;
          const baseWAz = rawAz + maZ * hwA * side;
          const baseWBx = rawBx + mbX * hwB * side;
          const baseWBz = rawBz + mbZ * hwB * side;

          const baseOAx = rawAx + maX * outerHwA * side;
          const baseOAz = rawAz + maZ * outerHwA * side;
          const baseOBx = rawBx + mbX * outerHwB * side;
          const baseOBz = rawBz + mbZ * outerHwB * side;

          const wdxBase = baseWBx - baseWAx;
          const wdzBase = baseWBz - baseWAz;
          const wLenBase = Math.hypot(wdxBase, wdzBase);
          if (wLenBase < 0.2) continue;
          const wUx = wdxBase / wLenBase;
          const wUz = wdzBase / wLenBase;

          // Check whether this wall lies near a genuine underground Y-fork or T-junction
          let nearBranch = false;
          if (roadBranchLinks) {
            for (const link of roadBranchLinks) {
              const cp = closestPointOnSeg2D(
                link.jx,
                link.jz,
                baseWAx,
                baseWAz,
                baseWBx,
                baseWBz
              );
              if (cp.distSq <= BRANCH_CHECK_RADIUS_SQ) {
                nearBranch = true;
                break;
              }
            }
          }

          if (!nearBranch) {
            // Extend interior turn vertices & 2-way joints by 0.42m on both ends (seals 1-frame white slits)
            const extA = canOverlapStart ? TUNNEL_WALL_VERTEX_OVERLAP : 0;
            const extB = canOverlapEnd ? TUNNEL_WALL_VERTEX_OVERLAP : 0;
            const oDx = baseOBx - baseOAx;
            const oDz = baseOBz - baseOAz;
            const oLen = Math.hypot(oDx, oDz) || 1;
            const oUx = oDx / oLen;
            const oUz = oDz / oLen;
            const rUx = dxRaw / rawLen;
            const rUz = dzRaw / rawLen;

            pushWallPiece(
              chain.id,
              roadIdx,
              side,
              baseWAx - wUx * extA,
              baseWAz - wUz * extA,
              baseWBx + wUx * extB,
              baseWBz + wUz * extB,
              baseOAx - oUx * extA,
              baseOAz - oUz * extA,
              baseOBx + oUx * extB,
              baseOBz + oUz * extB,
              rawAx - rUx * extA,
              rawAz - rUz * extA,
              rawBx + rUx * extB,
              rawBz + rUz * extB,
              avgHw
            );
            continue;
          }

          // Fine sampling + exact binary-searched cut boundaries near branch junctions,
          // merging contiguous kept intervals so there are ZERO gaps AND ZERO protruding stubs!
          const sampleSteps = Math.max(4, Math.ceil(wLenBase / 0.4));
          const evalInside = (t: number) =>
            isInsideConnectedBranch(
              baseWAx + wdxBase * t,
              baseWAz + wdzBase * t,
              roadIdx
            );

          const refineCut = (tKeep: number, tCut: number): number => {
            let lo = tKeep;
            let hi = tCut;
            for (let iter = 0; iter < 7; iter++) {
              const mid = (lo + hi) * 0.5;
              if (evalInside(mid)) {
                hi = mid;
              } else {
                lo = mid;
              }
            }
            return lo;
          };

          const keptIntervals: Array<[number, number, boolean, boolean]> = [];
          let inRun = false;
          let runStartT = 0;
          let runStartCut = false;

          let prevInside = evalInside(0);
          if (!prevInside) {
            inRun = true;
            runStartT = 0;
            runStartCut = false;
          }

          for (let s = 1; s <= sampleSteps; s++) {
            const t = s / sampleSteps;
            const curInside = evalInside(t);
            if (!prevInside && curInside) {
              // Transition from kept -> cut
              const cutT = refineCut((s - 1) / sampleSteps, t);
              keptIntervals.push([runStartT, cutT, runStartCut, true]);
              inRun = false;
            } else if (prevInside && !curInside) {
              // Transition from cut -> kept
              runStartT = refineCut(t, (s - 1) / sampleSteps);
              runStartCut = true;
              inRun = true;
            }
            prevInside = curInside;
          }
          if (inRun) {
            keptIntervals.push([runStartT, 1, runStartCut, false]);
          }

          const oDx = baseOBx - baseOAx;
          const oDz = baseOBz - baseOAz;
          const oLen = Math.hypot(oDx, oDz) || 1;
          const oUx = oDx / oLen;
          const oUz = oDz / oLen;
          const rUx = dxRaw / rawLen;
          const rUz = dzRaw / rawLen;

          for (const [t0, t1, startWasCut, endWasCut] of keptIntervals) {
            const spanLen = (t1 - t0) * wLenBase;
            if (spanLen < 0.25) continue;

            // At non-cut interior vertices overlap by 0.42m; at branch cuts add tiny 0.08m corner seal
            // so mating outer walls meet flush with zero slit and zero inward stub protrusion
            const extA = startWasCut
              ? 0.08
              : t0 <= 1e-4 && canOverlapStart
              ? TUNNEL_WALL_VERTEX_OVERLAP
              : 0;
            const extB = endWasCut
              ? 0.08
              : t1 >= 1 - 1e-4 && canOverlapEnd
              ? TUNNEL_WALL_VERTEX_OVERLAP
              : 0;

            const sax = baseWAx + wdxBase * t0 - wUx * extA;
            const saz = baseWAz + wdzBase * t0 - wUz * extA;
            const sbx = baseWAx + wdxBase * t1 + wUx * extB;
            const sbz = baseWAz + wdzBase * t1 + wUz * extB;

            const soAx = baseOAx + oDx * t0 - oUx * extA;
            const soAz = baseOAz + oDz * t0 - oUz * extA;
            const soBx = baseOAx + oDx * t1 + oUx * extB;
            const soBz = baseOAz + oDz * t1 + oUz * extB;

            const srAx = rawAx + dxRaw * t0 - rUx * extA;
            const srAz = rawAz + dzRaw * t0 - rUz * extA;
            const srBx = rawAx + dxRaw * t1 + rUx * extB;
            const srBz = rawAz + dzRaw * t1 + rUz * extB;

            const segHw = hwA + (hwB - hwA) * ((t0 + t1) * 0.5);
            pushWallPiece(
              chain.id,
              roadIdx,
              side,
              sax,
              saz,
              sbx,
              sbz,
              soAx,
              soAz,
              soBx,
              soBz,
              srAx,
              srAz,
              srBx,
              srBz,
              segHw
            );
          }
        }
      }
    }

    // Emit smooth continuous side walls for any <= 16m gap connectors in this chain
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
      const cAx = conn.ax - ux * ext;
      const cAz = conn.az - uz * ext;
      const cBx = conn.bx + ux * ext;
      const cBz = conn.bz + uz * ext;
      const avgHw = (conn.hwA + conn.hwB) * 0.5;
      for (const side of [-1, 1] as const) {
        const sax = cAx + px * conn.hwA * side;
        const saz = cAz + pz * conn.hwA * side;
        const sbx = cBx + px * conn.hwB * side;
        const sbz = cBz + pz * conn.hwB * side;
        const soAx = cAx + px * (conn.hwA + TUNNEL_WALL_THICK) * side;
        const soAz = cAz + pz * (conn.hwA + TUNNEL_WALL_THICK) * side;
        const soBx = cBx + px * (conn.hwB + TUNNEL_WALL_THICK) * side;
        const soBz = cBz + pz * (conn.hwB + TUNNEL_WALL_THICK) * side;
        pushWallPiece(
          chain.id,
          conn.roadIdxA,
          side,
          sax,
          saz,
          sbx,
          sbz,
          soAx,
          soAz,
          soBx,
          soBz,
          cAx,
          cAz,
          cBx,
          cBz,
          avgHw
        );
      }
    }
  }

  return segments;
}

/**
 * Single Source of Truth 2D footprints for every rendered tunnel portal pillar
 * (matches `pillarBaseGeo = BoxGeometry(1.22, ..., 1.62)` at `side * (hw + 0.58)` in chongqingV2.ts).
 * Consumed by 3-point tunnel camera anti-occlusion checks so portal pillars never slice off the car.
 */
export function collectTunnelPortalPillars(
  allRoads: NormalizedRoad[],
  existingNetwork?: TunnelNetwork,
  connectDist = TUNNEL_CONNECT_EPS
): TunnelPortalPillar[] {
  const net = existingNetwork ?? buildTunnelChains(allRoads, connectDist);
  const pillars: TunnelPortalPillar[] = [];

  const halfW = 0.61; // 1.22 / 2
  const halfD = 0.81; // 1.62 / 2

  for (const portal of net.portals) {
    const pillarOffset = portal.halfWidth + 0.58;
    const cos = Math.cos(portal.yaw);
    const sin = Math.sin(portal.yaw);

    // Three.js rotation.y: wx = x + lx * cos + lz * sin, wz = z - lx * sin + lz * cos
    const toWorld = (lx: number, lz: number): Vec2Tuple => [
      portal.x + lx * cos + lz * sin,
      portal.z - lx * sin + lz * cos,
    ];

    for (const side of [-1, 1] as const) {
      if (side === -1 && portal.omitLeftPillar) continue;
      if (side === 1 && portal.omitRightPillar) continue;

      const lxCenter = side * pillarOffset;
      const [cx, cz] = toWorld(lxCenter, 0);
      const c0 = toWorld(lxCenter - halfW, -halfD);
      const c1 = toWorld(lxCenter + halfW, -halfD);
      const c2 = toWorld(lxCenter + halfW, halfD);
      const c3 = toWorld(lxCenter - halfW, halfD);
      const corners: [Vec2Tuple, Vec2Tuple, Vec2Tuple, Vec2Tuple] = [c0, c1, c2, c3];

      const edges: TunnelPortalPillarSegment[] = [];
      for (let i = 0; i < 4; i++) {
        const a = corners[i];
        const b = corners[(i + 1) % 4];
        edges.push({
          portalRoadIdx: portal.roadIdx,
          side,
          ax: a[0],
          az: a[1],
          bx: b[0],
          bz: b[1],
          minX: Math.min(a[0], b[0]),
          maxX: Math.max(a[0], b[0]),
          minZ: Math.min(a[1], b[1]),
          maxZ: Math.max(a[1], b[1]),
        });
      }

      pillars.push({
        portalRoadIdx: portal.roadIdx,
        portalEnd: portal.end,
        side,
        cx,
        cz,
        corners,
        edges,
        minX: Math.min(c0[0], c1[0], c2[0], c3[0]),
        maxX: Math.max(c0[0], c1[0], c2[0], c3[0]),
        minZ: Math.min(c0[1], c1[1], c2[1], c3[1]),
        maxZ: Math.max(c0[1], c1[1], c2[1], c3[1]),
      });
    }
  }

  return pillars;
}

/**
 * Building-avoidance clearance pass for `tu === 1` tunnels and open portal exit corridors:
 * 1. Buildings blocking any open external portal's 22m outward clearance corridor ->
 *    tagged `tunnelClearance = 'portal_removed'` (skipped from both 3D rendering and collision).
 * 2. Buildings straddling a `tu === 1` tunnel body (2D polygon distance < max(roadHalfWidth + 2.5m,
 *    innerHalfWidth + 1.2m)) -> tagged `tunnelClearance = 'elevated'`, `baseY = 7.6m`
 *    (3D model lifted above tunnel roof preserving Chongqing's "tunnel-through-building" look,
 *    and ground-level collision disabled whenever vehicle y < 7.2m).
 */
export function applyBuildingTunnelClearance(
  buildings: NormalizedBuilding[],
  roads: NormalizedRoad[],
  existingNetwork?: TunnelNetwork
): BuildingTunnelClearanceStats {
  const net = existingNetwork ?? buildTunnelChains(roads, TUNNEL_CONNECT_EPS);
  const elevatedIndices: number[] = [];
  const portalRemovedIndices: number[] = [];

  if (net.roads.length === 0) {
    for (const b of buildings) {
      b.tunnelClearance = 'none';
      b.baseY = undefined;
    }
    return {
      elevatedCount: 0,
      portalRemovedCount: 0,
      totalAffected: 0,
      elevatedIndices,
      portalRemovedIndices,
    };
  }

  // Build flat segment list for fast portal-corridor and tunnel-body 2D checks
  interface CheckSeg {
    ax: number;
    az: number;
    bx: number;
    bz: number;
    thresh: number;
    threshSq: number;
    minX: number;
    maxX: number;
    minZ: number;
    maxZ: number;
  }

  const portalCorridors: CheckSeg[] = net.portals.map((p) => {
    const ax = p.x;
    const az = p.z;
    const bx = p.x + p.outX * TUNNEL_PORTAL_CLEAR_LEN;
    const bz = p.z + p.outZ * TUNNEL_PORTAL_CLEAR_LEN;
    const thresh = p.halfWidth + 2.0;
    return {
      ax,
      az,
      bx,
      bz,
      thresh,
      threshSq: thresh * thresh,
      minX: Math.min(ax, bx) - thresh,
      maxX: Math.max(ax, bx) + thresh,
      minZ: Math.min(az, bz) - thresh,
      maxZ: Math.max(az, bz) + thresh,
    };
  });

  const tunnelBodySegs: CheckSeg[] = [];
  for (const chain of net.chains) {
    for (let rLocal = 0; rLocal < chain.roads.length; rLocal++) {
      const road = chain.roads[rLocal];
      const rIdx = chain.roadIndices[rLocal];
      const vhw = net.roadVertexHalfWidths.get(rIdx);
      for (let i = 0; i < road.p.length - 1; i++) {
        const [ax, az] = road.p[i];
        const [bx, bz] = road.p[i + 1];
        const segInnerHw = vhw
          ? Math.max(vhw[i], vhw[i + 1])
          : getTunnelInnerHalfWidth(road);
        // Satisfies both roadHalfWidth + 2.5m AND keeps walls clear of CAR_RADIUS + wall thickness
        const thresh = Math.max(road.width * 0.5 + 2.5, segInnerHw + 1.2);
        tunnelBodySegs.push({
          ax,
          az,
          bx,
          bz,
          thresh,
          threshSq: thresh * thresh,
          minX: Math.min(ax, bx) - thresh,
          maxX: Math.max(ax, bx) + thresh,
          minZ: Math.min(az, bz) - thresh,
          maxZ: Math.max(az, bz) + thresh,
        });
      }
    }
    for (const conn of chain.connectors) {
      const thresh = Math.max(conn.hwA, conn.hwB) + 2.5;
      tunnelBodySegs.push({
        ax: conn.ax,
        az: conn.az,
        bx: conn.bx,
        bz: conn.bz,
        thresh,
        threshSq: thresh * thresh,
        minX: Math.min(conn.ax, conn.bx) - thresh,
        maxX: Math.max(conn.ax, conn.bx) + thresh,
        minZ: Math.min(conn.az, conn.bz) - thresh,
        maxZ: Math.max(conn.az, conn.bz) + thresh,
      });
    }
  }

  for (let bi = 0; bi < buildings.length; bi++) {
    const b = buildings[bi];
    if (b.isFloatingSkybridge) {
      b.tunnelClearance = 'none';
      b.baseY = undefined;
      continue;
    }

    let blocksPortal = false;
    for (const corr of portalCorridors) {
      if (
        b.maxX < corr.minX ||
        b.minX > corr.maxX ||
        b.maxZ < corr.minZ ||
        b.minZ > corr.maxZ
      ) {
        continue;
      }
      if (polygonSegmentDistSq2D(b.p, corr.ax, corr.az, corr.bx, corr.bz) < corr.threshSq) {
        blocksPortal = true;
        break;
      }
    }

    if (blocksPortal) {
      b.tunnelClearance = 'portal_removed';
      b.baseY = undefined;
      portalRemovedIndices.push(bi);
      continue;
    }

    let overBody = false;
    for (const seg of tunnelBodySegs) {
      if (
        b.maxX < seg.minX ||
        b.minX > seg.maxX ||
        b.maxZ < seg.minZ ||
        b.minZ > seg.maxZ
      ) {
        continue;
      }
      if (polygonSegmentDistSq2D(b.p, seg.ax, seg.az, seg.bx, seg.bz) < seg.threshSq) {
        overBody = true;
        break;
      }
    }

    if (overBody) {
      b.tunnelClearance = 'elevated';
      b.baseY = TUNNEL_BUILDING_BASE_Y;
      elevatedIndices.push(bi);
    } else {
      b.tunnelClearance = 'none';
      b.baseY = undefined;
    }
  }

  return {
    elevatedCount: elevatedIndices.length,
    portalRemovedCount: portalRemovedIndices.length,
    totalAffected: elevatedIndices.length + portalRemovedIndices.length,
    elevatedIndices,
    portalRemovedIndices,
  };
}

const tunnelNetworkCache = new WeakMap<Pick<CityMapData, 'roads'>, TunnelNetwork>();
const tunnelWallSegmentsCache = new WeakMap<
  Pick<CityMapData, 'roads'>,
  TunnelWallSegment[]
>();
const tunnelPortalPillarsCache = new WeakMap<
  Pick<CityMapData, 'roads'>,
  TunnelPortalPillar[]
>();

export function getMapTunnelNetwork(
  map: Pick<CityMapData, 'roads'>
): TunnelNetwork {
  let cached = tunnelNetworkCache.get(map);
  if (!cached) {
    cached = buildTunnelChains(map.roads, TUNNEL_CONNECT_EPS);
    tunnelNetworkCache.set(map, cached);
  }
  return cached;
}

export function getMapTunnelWallSegments(
  map: Pick<CityMapData, 'roads'>
): TunnelWallSegment[] {
  let cached = tunnelWallSegmentsCache.get(map);
  if (!cached) {
    cached = collectTunnelWallSegments(map.roads, getMapTunnelNetwork(map));
    tunnelWallSegmentsCache.set(map, cached);
  }
  return cached;
}

export function getMapTunnelPortalPillars(
  map: Pick<CityMapData, 'roads'>
): TunnelPortalPillar[] {
  let cached = tunnelPortalPillarsCache.get(map);
  if (!cached) {
    cached = collectTunnelPortalPillars(map.roads, getMapTunnelNetwork(map));
    tunnelPortalPillarsCache.set(map, cached);
  }
  return cached;
}

export type TunnelExitArrow = '↖' | '↑' | '↗';

export interface TunnelExitSignSpec {
  id: string;
  chainId: number;
  roadIdx: number;
  x: number;
  /** Bottom clearance height (m) — strictly >= 5.40m so cars & camera pass underneath unobstructed */
  bottomY: number;
  /** Center Y of the sign box */
  y: number;
  z: number;
  /** Three.js Y rotation aligning front luminous face (+Z) toward oncoming drivers */
  yaw: number;
  /** Driving approach unit vector pointing toward the fork / portal */
  dirX: number;
  dirZ: number;
  /** Box width (m), clamped strictly inside tunnel bore */
  width: number;
  /** Box height (m) */
  height: number;
  arrow: TunnelExitArrow;
  /** Primary bold exit title, e.g. "鳳凰門出口 EXIT" */
  title: string;
  /** Street subtitle, e.g. "長江濱江路" */
  subtitle: string;
  /** Optional secondary direction line at major T-forks (e.g. Linjiangmen entry fork) */
  secondaryLine?: string;
  /** Shortest graph distance (m) from this sign to the open-air exit portal */
  distanceMeters: number;
  /** Target portal name */
  portalName: string;
  /** Whether this sign sits approaching a fork or directly approaching an open-air exit portal */
  kind: 'fork' | 'portal_approach';
}

export interface TunnelFloorArrowSpec {
  id: string;
  chainId: number;
  roadIdx: number;
  x: number;
  y: number;
  z: number;
  /** Three.js Y rotation aligning local -Z (arrow forward tip) along driving direction (dirX, dirZ) */
  yaw: number;
  dirX: number;
  dirZ: number;
  arrow: TunnelExitArrow;
  portalName: string;
}

export interface TunnelPortalDaylightSpec {
  chainId: number;
  roadIdx: number;
  end: 0 | 1;
  x: number;
  z: number;
  outX: number;
  outZ: number;
  yaw: number;
  halfWidth: number;
  exitName: string;
  streetName: string;
}

export interface TunnelGuidancePlan {
  exitSigns: TunnelExitSignSpec[];
  floorArrows: TunnelFloorArrowSpec[];
  portalDaylights: TunnelPortalDaylightSpec[];
  /** Distinct named exits reachable from the Jiefangbei / Linjiangmen underground ring */
  namedExits: string[];
}

interface PortalExitMeta {
  exitName: string;
  streetName: string;
  priority: number;
}

function resolvePortalExitMeta(
  portal: TunnelPortal,
  allRoads: NormalizedRoad[]
): PortalExitMeta {
  const probeX = portal.x + portal.outX * 24;
  const probeZ = portal.z + portal.outZ * 24;
  let nearestStreet = '';
  let bestDistSq = 65 * 65;
  for (const r of allRoads) {
    if (r.isTunnel || r.isBridge || !r.n) continue;
    for (let i = 0; i < r.p.length - 1; i++) {
      const cp = closestPointOnSeg2D(
        probeX,
        probeZ,
        r.p[i][0],
        r.p[i][1],
        r.p[i + 1][0],
        r.p[i + 1][1]
      );
      if (cp.distSq < bestDistSq) {
        bestDistSq = cp.distSq;
        nearestStreet = r.n;
      }
    }
  }

  const pName = portal.name || '';
  if (pName.includes('凤凰门') || nearestStreet.includes('凤凰门')) {
    return { exitName: '鳳凰門出口', streetName: '長江濱江路', priority: 1 };
  }
  if (pName.includes('洪崖洞') || nearestStreet.includes('洪崖洞')) {
    return { exitName: '洪崖洞出口', streetName: '嘉陵江濱江路', priority: 1 };
  }
  if (pName.includes('太平门') || nearestStreet.includes('西大街') || nearestStreet.includes('西四街')) {
    return { exitName: '太平門出口', streetName: '解放東路', priority: 1 };
  }
  if (pName.includes('临江门') || nearestStreet.includes('北区路')) {
    return { exitName: '臨江門出口', streetName: '北區路', priority: 1 };
  }
  if (pName.includes('储奇门') || nearestStreet.includes('储奇门')) {
    return { exitName: '儲奇門出口', streetName: '長江濱江路', priority: 2 };
  }
  if (pName.includes('千厮门')) {
    if (portal.x > 600 || nearestStreet.includes('陕西路')) {
      return { exitName: '朝天門出口', streetName: '陝西路 / 來福士', priority: 2 };
    }
    return { exitName: '千廝門出口', streetName: '滄白路 / 千廝門大橋', priority: 2 };
  }
  if (nearestStreet.includes('解放东路')) {
    return { exitName: '東水門出口', streetName: '解放東路', priority: 2 };
  }
  if (nearestStreet.includes('沧白路')) {
    return { exitName: '滄白路出口', streetName: '滄白路', priority: 3 };
  }

  const cleanStreet = nearestStreet
    .replace(/入口|出口/g, '')
    .replace(/长江滨江路/g, '長江濱江路')
    .replace(/嘉陵江滨江路/g, '嘉陵江濱江路')
    .replace(/北区路/g, '北區路')
    .replace(/和平路/g, '和平路')
    .replace(/陕西路/g, '陝西路')
    .replace(/北滨二路/g, '北濱二路')
    .replace(/解放东路/g, '解放東路')
    .trim();

  const cleanPortal = pName
    .replace(/地下道|隧道/g, '')
    .replace(/朝天门/g, '朝天門')
    .replace(/石黄/g, '石黃')
    .replace(/东水门/g, '東水門')
    .trim();

  return {
    exitName: cleanPortal.length > 0 ? `${cleanPortal}出口` : '前方出口',
    streetName: cleanStreet.length > 0 ? cleanStreet : '露天街道',
    priority: 3,
  };
}

function samplePolylineAtDist(
  pts: Vec2Tuple[],
  targetDistFromStart: number,
  fromEnd: boolean
): { x: number; z: number; ux: number; uz: number; totalLen: number } | null {
  if (pts.length < 2) return null;
  let totalLen = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    totalLen += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
  }
  if (totalLen < 1.0) return null;

  const target = fromEnd
    ? Math.max(0, Math.min(totalLen, totalLen - targetDistFromStart))
    : Math.max(0, Math.min(totalLen, targetDistFromStart));

  let acc = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[i + 1];
    const segLen = Math.hypot(bx - ax, bz - az);
    if (segLen < 1e-4) continue;
    if (acc + segLen >= target - 1e-4 || i === pts.length - 2) {
      const t = Math.max(0, Math.min(1, (target - acc) / segLen));
      const ux = (bx - ax) / segLen;
      const uz = (bz - az) / segLen;
      return {
        x: ax + (bx - ax) * t,
        z: az + (bz - az) * t,
        ux: fromEnd ? ux : -ux,
        uz: fromEnd ? uz : -uz,
        totalLen,
      };
    }
    acc += segLen;
  }
  return null;
}

/**
 * Computes the complete underground tunnel exit guidance plan (v1.1.2) directly from the
 * `tu === 1` tunnel network topology via reverse shortest-path Dijkstra from all open-air
 * exit portals:
 * - Hanging high-contrast glowing green exit signs (`bottomY = 5.40m`, zero vehicle/camera
 *   occlusion) placed ~35m and ~12m before every exit fork and along exit ramps.
 * - Matching luminous green/yellow road-surface exit arrows (`出口 ↗ / ↖ / ↑`).
 * - Bright open-air daylight transition markers at every exposed tunnel exit portal.
 */
export function buildTunnelGuidancePlan(
  map: Pick<CityMapData, 'roads'>,
  existingNetwork?: TunnelNetwork
): TunnelGuidancePlan {
  const net = existingNetwork ?? getMapTunnelNetwork(map);
  const exitSigns: TunnelExitSignSpec[] = [];
  const floorArrows: TunnelFloorArrowSpec[] = [];
  const portalDaylights: TunnelPortalDaylightSpec[] = [];

  if (net.roads.length === 0) {
    return { exitSigns, floorArrows, portalDaylights, namedExits: [] };
  }

  const allRoads = map.roads;
  const portalMetaMap = new Map<TunnelPortal, PortalExitMeta>();
  for (const p of net.portals) {
    const meta = resolvePortalExitMeta(p, allRoads);
    portalMetaMap.set(p, meta);
    portalDaylights.push({
      chainId: p.chainId,
      roadIdx: p.roadIdx,
      end: p.end,
      x: p.x,
      z: p.z,
      outX: p.outX,
      outZ: p.outZ,
      yaw: p.yaw,
      halfWidth: p.halfWidth,
      exitName: meta.exitName,
      streetName: meta.streetName,
    });
  }

  const signDedup: Array<{ roadIdx: number; x: number; z: number; dirX: number; dirZ: number }> = [];
  const arrowDedup: Array<{ roadIdx: number; x: number; z: number; dirX: number; dirZ: number }> = [];
  let signSeq = 0;
  let arrowSeq = 0;

  const isTooCloseToSameDir = (
    list: Array<{ roadIdx: number; x: number; z: number; dirX: number; dirZ: number }>,
    roadIdx: number,
    x: number,
    z: number,
    dirX: number,
    dirZ: number,
    sameRoadDist = 14.0
  ): boolean => {
    for (const o of list) {
      const minDist = o.roadIdx === roadIdx ? sameRoadDist : 4.0;
      const dx = o.x - x;
      const dz = o.z - z;
      if (dx * dx + dz * dz < minDist * minDist && o.dirX * dirX + o.dirZ * dirZ > 0.55) {
        return true;
      }
    }
    return false;
  };

  const getLocalHalfWidth = (roadIdx: number, x: number, z: number): number => {
    const r = allRoads[roadIdx];
    const vhw = net.roadVertexHalfWidths.get(roadIdx);
    const fallback = getTunnelInnerHalfWidth(r);
    if (!vhw) return fallback;
    let bestD = Infinity;
    let bestHw = fallback;
    for (let i = 0; i < r.p.length - 1; i++) {
      const cp = closestPointOnSeg2D(x, z, r.p[i][0], r.p[i][1], r.p[i + 1][0], r.p[i + 1][1]);
      if (cp.distSq < bestD) {
        bestD = cp.distSq;
        bestHw = vhw[i] + (vhw[i + 1] - vhw[i]) * cp.t;
      }
    }
    return bestHw;
  };

  const emitGuidancePair = (params: {
    chainId: number;
    roadIdx: number;
    x: number;
    z: number;
    dirX: number;
    dirZ: number;
    arrow: TunnelExitArrow;
    title: string;
    subtitle: string;
    secondaryLine?: string;
    distanceMeters: number;
    portalName: string;
    kind: 'fork' | 'portal_approach';
  }) => {
    const {
      chainId,
      roadIdx,
      x,
      z,
      dirX,
      dirZ,
      arrow,
      title,
      subtitle,
      secondaryLine,
      distanceMeters,
      portalName,
      kind,
    } = params;

    if (!isTooCloseToSameDir(signDedup, roadIdx, x, z, dirX, dirZ, 13.5)) {
      const hw = getLocalHalfWidth(roadIdx, x, z);
      const signW = Math.min(5.6, Math.max(4.4, hw * 0.92));
      const signH = secondaryLine ? 1.48 : 1.18;
      const bottomY = 5.4; // Strictly >= 5.4m clear height above ground road (y=0.24)
      // Front face (+Z) points opposite driving direction (-dirX, -dirZ) toward oncoming drivers
      const signYaw = Math.atan2(-dirX, -dirZ);
      exitSigns.push({
        id: `tun-exit-sign-${signSeq++}`,
        chainId,
        roadIdx,
        x,
        bottomY,
        y: bottomY + signH * 0.5,
        z,
        yaw: signYaw,
        dirX,
        dirZ,
        width: signW,
        height: signH,
        arrow,
        title,
        subtitle,
        secondaryLine,
        distanceMeters: Math.max(10, Math.round(distanceMeters / 10) * 10),
        portalName,
        kind,
      });
      signDedup.push({ roadIdx, x, z, dirX, dirZ });
    }

    if (!isTooCloseToSameDir(arrowDedup, roadIdx, x, z, dirX, dirZ, 13.5)) {
      const roadY = allRoads[roadIdx]?.yOffset ?? 0.24;
      // Local -Z arrow tip aligns along driving direction (dirX, dirZ)
      const arrowYaw = Math.atan2(-dirX, -dirZ);
      floorArrows.push({
        id: `tun-exit-arrow-${arrowSeq++}`,
        chainId,
        roadIdx,
        x,
        y: roadY + 0.046,
        z,
        yaw: arrowYaw,
        dirX,
        dirZ,
        arrow,
        portalName,
      });
      arrowDedup.push({ roadIdx, x, z, dirX, dirZ });
    }
  };

  // --- Per-chain tunnel graph + reverse Dijkstra from all open-air exit portals ---
  interface GraphEdge {
    to: number;
    weight: number;
    roadIdx: number;
    /** Unit vector leaving the source node along this edge */
    dirX: number;
    dirZ: number;
  }
  interface GraphNode {
    id: number;
    x: number;
    z: number;
    edges: GraphEdge[];
    portal?: { portal: TunnelPortal; meta: PortalExitMeta };
  }

  for (const chain of net.chains) {
    if (chain.portals.length === 0) continue;

    // 1. Build split polylines per road so interior T-junction endpoints attach at exact split points
    const splitTsByRoad = new Map<number, number[]>();
    for (const rIdx of chain.roadIndices) splitTsByRoad.set(rIdx, []);

    const roadArcLens = new Map<number, Float64Array>();
    for (const rIdx of chain.roadIndices) {
      const r = allRoads[rIdx];
      const arc = new Float64Array(r.p.length);
      for (let i = 1; i < r.p.length; i++) {
        arc[i] = arc[i - 1] + Math.hypot(r.p[i][0] - r.p[i - 1][0], r.p[i][1] - r.p[i - 1][1]);
      }
      roadArcLens.set(rIdx, arc);
    }

    // Detect interior T-junction projections onto each road
    for (const rIdxA of chain.roadIndices) {
      const rA = allRoads[rIdxA];
      for (const endA of [0, 1] as const) {
        const ptA = endA === 0 ? rA.p[0] : rA.p[rA.p.length - 1];
        for (const rIdxB of chain.roadIndices) {
          if (rIdxB === rIdxA) continue;
          const rB = allRoads[rIdxB];
          const dStart = Math.hypot(ptA[0] - rB.p[0][0], ptA[1] - rB.p[0][1]);
          const dEnd = Math.hypot(
            ptA[0] - rB.p[rB.p.length - 1][0],
            ptA[1] - rB.p[rB.p.length - 1][1]
          );
          if (dStart <= 4.5 || dEnd <= 4.5) continue;
          const thresh = Math.max(4.0, getTunnelInnerHalfWidth(rB) * 0.85);
          const arcB = roadArcLens.get(rIdxB)!;
          let bestD = thresh;
          let bestS = -1;
          for (let i = 0; i < rB.p.length - 1; i++) {
            const cp = closestPointOnSeg2D(
              ptA[0],
              ptA[1],
              rB.p[i][0],
              rB.p[i][1],
              rB.p[i + 1][0],
              rB.p[i + 1][1]
            );
            const d = Math.sqrt(cp.distSq);
            if (d <= bestD) {
              bestD = d;
              bestS = arcB[i] + cp.t * (arcB[i + 1] - arcB[i]);
            }
          }
          if (bestS > 3.0 && bestS < arcB[arcB.length - 1] - 3.0) {
            splitTsByRoad.get(rIdxB)!.push(bestS);
          }
        }
      }
    }

    // 2. Construct merged spatial graph nodes & polyline sub-segments
    const nodes: GraphNode[] = [];
    const findOrCreateNode = (x: number, z: number, snapDist = 3.0): number => {
      let bestId = -1;
      let bestSq = snapDist * snapDist;
      for (const nd of nodes) {
        const dx = nd.x - x;
        const dz = nd.z - z;
        const dSq = dx * dx + dz * dz;
        if (dSq < bestSq) {
          bestSq = dSq;
          bestId = nd.id;
        }
      }
      if (bestId >= 0) return bestId;
      const id = nodes.length;
      nodes.push({ id, x, z, edges: [] });
      return id;
    };

    interface SubRoadPoly {
      roadIdx: number;
      startNode: number;
      endNode: number;
      pts: Vec2Tuple[];
      length: number;
    }
    const subPolys: SubRoadPoly[] = [];

    for (const rIdx of chain.roadIndices) {
      const r = allRoads[rIdx];
      const arc = roadArcLens.get(rIdx)!;
      const totalLen = arc[arc.length - 1];
      if (totalLen < 0.5) continue;

      const rawSplits = splitTsByRoad.get(rIdx)!.sort((a, b) => a - b);
      const splits: number[] = [0];
      for (const s of rawSplits) {
        if (s - splits[splits.length - 1] > 4.0 && totalLen - s > 4.0) {
          splits.push(s);
        }
      }
      splits.push(totalLen);

      const sampleAtArc = (sVal: number): Vec2Tuple => {
        if (sVal <= 0) return [r.p[0][0], r.p[0][1]];
        if (sVal >= totalLen) return [r.p[r.p.length - 1][0], r.p[r.p.length - 1][1]];
        for (let i = 0; i < r.p.length - 1; i++) {
          if (arc[i + 1] >= sVal - 1e-4) {
            const span = Math.max(1e-5, arc[i + 1] - arc[i]);
            const t = Math.max(0, Math.min(1, (sVal - arc[i]) / span));
            return [
              r.p[i][0] + (r.p[i + 1][0] - r.p[i][0]) * t,
              r.p[i][1] + (r.p[i + 1][1] - r.p[i][1]) * t,
            ];
          }
        }
        return [r.p[r.p.length - 1][0], r.p[r.p.length - 1][1]];
      };

      for (let si = 0; si < splits.length - 1; si++) {
        const s0 = splits[si];
        const s1 = splits[si + 1];
        const pts: Vec2Tuple[] = [sampleAtArc(s0)];
        for (let vi = 1; vi < r.p.length - 1; vi++) {
          if (arc[vi] > s0 + 0.3 && arc[vi] < s1 - 0.3) {
            pts.push([r.p[vi][0], r.p[vi][1]]);
          }
        }
        pts.push(sampleAtArc(s1));

        const startNode = findOrCreateNode(pts[0][0], pts[0][1]);
        const endNode = findOrCreateNode(pts[pts.length - 1][0], pts[pts.length - 1][1]);
        if (startNode === endNode) continue;

        const segLen = s1 - s0;
        const d0x = pts[1][0] - pts[0][0];
        const d0z = pts[1][1] - pts[0][1];
        const l0 = Math.hypot(d0x, d0z) || 1;
        const d1x = pts[pts.length - 2][0] - pts[pts.length - 1][0];
        const d1z = pts[pts.length - 2][1] - pts[pts.length - 1][1];
        const l1 = Math.hypot(d1x, d1z) || 1;

        nodes[startNode].edges.push({
          to: endNode,
          weight: segLen,
          roadIdx: rIdx,
          dirX: d0x / l0,
          dirZ: d0z / l0,
        });
        nodes[endNode].edges.push({
          to: startNode,
          weight: segLen,
          roadIdx: rIdx,
          dirX: d1x / l1,
          dirZ: d1z / l1,
        });

        subPolys.push({ roadIdx: rIdx, startNode, endNode, pts, length: segLen });
      }
    }

    // Link gap connectors if any
    for (const conn of chain.connectors) {
      const nA = findOrCreateNode(conn.ax, conn.az);
      const nB = findOrCreateNode(conn.bx, conn.bz);
      if (nA !== nB) {
        const dx = conn.bx - conn.ax;
        const dz = conn.bz - conn.az;
        const len = Math.hypot(dx, dz) || 1;
        nodes[nA].edges.push({ to: nB, weight: len, roadIdx: conn.roadIdxA, dirX: dx / len, dirZ: dz / len });
        nodes[nB].edges.push({ to: nA, weight: len, roadIdx: conn.roadIdxB, dirX: -dx / len, dirZ: -dz / len });
      }
    }

    // Attach open-air portals to their exact graph nodes (3.0m snap preserves parallel twin-bore portals like R230/R431!)
    const portalNodeIds: number[] = [];
    for (const portal of chain.portals) {
      const nid = findOrCreateNode(portal.x, portal.z, 3.0);
      const meta = portalMetaMap.get(portal)!;
      if (!nodes[nid].portal || meta.priority < nodes[nid].portal!.meta.priority) {
        nodes[nid].portal = { portal, meta };
      }
      if (!portalNodeIds.includes(nid)) portalNodeIds.push(nid);
    }

    // Helper: shortest path from `startNode` to ANY open-air portal without immediately returning to `forbidFirstNode`
    const shortestExitFromBranch = (
      startNode: number,
      forbidFirstNode: number,
      initialWeight: number
    ): { dist: number; portal: TunnelPortal; meta: PortalExitMeta } | null => {
      const dist = new Float64Array(nodes.length).fill(Infinity);
      const visited = new Uint8Array(nodes.length);
      dist[startNode] = initialWeight;

      for (let iter = 0; iter < nodes.length; iter++) {
        let u = -1;
        let best = Infinity;
        for (let i = 0; i < nodes.length; i++) {
          if (!visited[i] && dist[i] < best) {
            best = dist[i];
            u = i;
          }
        }
        if (u < 0 || !Number.isFinite(best)) break;
        visited[u] = 1;
        if (nodes[u].portal) {
          return {
            dist: best,
            portal: nodes[u].portal!.portal,
            meta: nodes[u].portal!.meta,
          };
        }
        for (const e of nodes[u].edges) {
          if (u === startNode && e.to === forbidFirstNode) continue;
          const nd = best + e.weight;
          if (nd < dist[e.to]) {
            dist[e.to] = nd;
          }
        }
      }
      return null;
    };

    // 3. Place hanging glowing green exit signs & ground arrows BEFORE every underground fork (degree >= 3)
    for (const jNode of nodes) {
      if (jNode.edges.length < 3) continue;

      // For each sub-polyline incident to this fork, generate guidance for drivers approaching jNode
      for (const sp of subPolys) {
        const arrivesAtEnd = sp.endNode === jNode.id;
        const arrivesAtStart = sp.startNode === jNode.id;
        if (!arrivesAtEnd && !arrivesAtStart) continue;
        if (sp.length < 16.0) continue;

        // Direction pointing INTO jNode along this approaching sub-polyline
        const pLast = arrivesAtEnd ? sp.pts[sp.pts.length - 1] : sp.pts[0];
        const pPrev = arrivesAtEnd ? sp.pts[sp.pts.length - 2] : sp.pts[1];
        const appRawX = pLast[0] - pPrev[0];
        const appRawZ = pLast[1] - pPrev[1];
        const appLen = Math.hypot(appRawX, appRawZ) || 1;
        const appX = appRawX / appLen;
        const appZ = appRawZ / appLen;

        // Evaluate EVERY forward/side outgoing branch leaving jNode (excluding going straight back down incoming arm)
        const otherNodeId = arrivesAtEnd ? sp.startNode : sp.endNode;
        interface BranchOption {
          edge: GraphEdge;
          arrow: TunnelExitArrow;
          sideDot: number;
          exitDist: number;
          portal: TunnelPortal;
          meta: PortalExitMeta;
          isDirectExitBranch: boolean;
        }
        const options: BranchOption[] = [];
        const rightX = -appZ;
        const rightZ = appX;

        for (const outEdge of jNode.edges) {
          if (outEdge.to === otherNodeId && outEdge.roadIdx === sp.roadIdx) continue;
          const fwdDot = outEdge.dirX * appX + outEdge.dirZ * appZ;
          if (fwdDot < -0.58) continue; // Ignore near-180 U-turn back the way we came

          const res = shortestExitFromBranch(outEdge.to, jNode.id, outEdge.weight);
          if (!res) continue;

          const sideDot = outEdge.dirX * rightX + outEdge.dirZ * rightZ;
          const arrow: TunnelExitArrow =
            sideDot > 0.22 ? '↗' : sideDot < -0.22 ? '↖' : '↑';
          const outRoadName = allRoads[outEdge.roadIdx]?.n || '';
          const isDirectExitBranch =
            outRoadName.includes('凤凰门') ||
            outRoadName.includes('洪崖洞') ||
            outRoadName.includes('太平门') ||
            outRoadName.includes('临江门') ||
            outRoadName.includes('储奇门') ||
            outRoadName.includes('千厮门') ||
            outRoadName.includes('东水门') ||
            res.dist < 520;

          options.push({
            edge: outEdge,
            arrow,
            sideDot,
            exitDist: res.dist,
            portal: res.portal,
            meta: res.meta,
            isDirectExitBranch,
          });
        }

        if (options.length === 0) continue;

        // Sort: prefer shortest distance to open-air exit, with slight preference for direct named exits
        options.sort((a, b) => {
          const scoreA = a.exitDist + (a.meta.priority - 1) * 45 - (a.isDirectExitBranch ? 60 : 0);
          const scoreB = b.exitDist + (b.meta.priority - 1) * 45 - (b.isDirectExitBranch ? 60 : 0);
          return scoreA - scoreB;
        });

        const best = options[0];
        // Optional second distinct named exit at major T-junctions (e.g. Linjiangmen entry T-fork!)
        const alt = options.find(
          (o) => o.meta.exitName !== best.meta.exitName && o.arrow !== best.arrow
        );
        const secondaryLine =
          alt && allRoads[sp.roadIdx]?.n?.includes('临江门')
            ? `${alt.arrow} ${alt.meta.exitName} · ${alt.meta.streetName}`
            : undefined;

        // Place overhead green exit lightbox + floor exit arrow at 35m and 12m before the fork!
        const offsets = sp.length >= 44 ? [35.0, 12.0] : sp.length >= 26 ? [24.0, 11.0] : [12.0];
        for (const distBefore of offsets) {
          if (distBefore >= sp.length - 4.0) continue;
          // Walk backward from jNode along sp.pts
          const sample = samplePolylineAtDist(sp.pts, distBefore, arrivesAtEnd);
          if (!sample) continue;
          // samplePolylineAtDist returns tangent pointing TOWARD jNode when fromEnd=arrivesAtEnd?
          // Verify: if arrivesAtEnd=true, fromEnd=true -> returns +ux (toward end = jNode).
          // If arrivesAtEnd=false, fromEnd=false -> returns -ux (toward start = jNode).
          emitGuidancePair({
            chainId: chain.id,
            roadIdx: sp.roadIdx,
            x: sample.x,
            z: sample.z,
            dirX: sample.ux,
            dirZ: sample.uz,
            arrow: best.arrow,
            title: `${best.meta.exitName} EXIT`,
            subtitle: best.meta.streetName,
            secondaryLine,
            distanceMeters: best.exitDist + distBefore,
            portalName: best.meta.exitName,
            kind: 'fork',
          });
        }
      }
    }

    // 4. Place direct portal-approach signs (`↑ <ExitName> EXIT 80m / 35m / 12m`) along every exit bore
    for (const portal of chain.portals) {
      const meta = portalMetaMap.get(portal)!;
      const pNodeId = findOrCreateNode(portal.x, portal.z, 3.0);
      // Find sub-polyline touching this portal node
      for (const sp of subPolys) {
        const exitsAtEnd = sp.endNode === pNodeId;
        const exitsAtStart = sp.startNode === pNodeId;
        if (!exitsAtEnd && !exitsAtStart) continue;
        if (sp.length < 22.0) continue;

        const offsets: number[] = [];
        if (sp.length >= 105.0) offsets.push(80.0);
        if (sp.length >= 46.0) offsets.push(35.0);
        offsets.push(12.0);

        for (const distBefore of offsets) {
          if (distBefore >= sp.length - 6.0) continue;
          const sample = samplePolylineAtDist(sp.pts, distBefore, exitsAtEnd);
          if (!sample) continue;
          const title =
            distBefore >= 70
              ? `前方出口 EXIT ${Math.round(distBefore)}m`
              : `${meta.exitName} EXIT`;
          const subtitle =
            distBefore >= 70
              ? `${meta.exitName} · ${meta.streetName}`
              : `${meta.streetName} · ${Math.round(distBefore)}m`;
          emitGuidancePair({
            chainId: chain.id,
            roadIdx: sp.roadIdx,
            x: sample.x,
            z: sample.z,
            dirX: sample.ux,
            dirZ: sample.uz,
            arrow: '↑',
            title,
            subtitle,
            distanceMeters: distBefore,
            portalName: meta.exitName,
            kind: 'portal_approach',
          });
        }
      }
    }
  }

  // Collect distinct named exits across the main Jiefangbei / Linjiangmen underground ring chain
  const mainRingChain = net.chains.find((c) => c.roads.length >= 15);
  const namedExitSet = new Set<string>();
  if (mainRingChain) {
    for (const p of mainRingChain.portals) {
      const meta = portalMetaMap.get(p);
      if (meta) namedExitSet.add(`${meta.exitName}（${meta.streetName}）`);
    }
  }

  return {
    exitSigns,
    floorArrows,
    portalDaylights,
    namedExits: Array.from(namedExitSet),
  };
}

const tunnelGuidanceCache = new WeakMap<Pick<CityMapData, 'roads'>, TunnelGuidancePlan>();

export function getMapTunnelGuidancePlan(
  map: Pick<CityMapData, 'roads'>
): TunnelGuidancePlan {
  let cached = tunnelGuidanceCache.get(map);
  if (!cached) {
    cached = buildTunnelGuidancePlan(map, getMapTunnelNetwork(map));
    tunnelGuidanceCache.set(map, cached);
  }
  return cached;
}

