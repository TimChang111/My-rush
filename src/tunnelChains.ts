import { closestPointOnSeg2D } from './geoHelpers';
import { CityMapData, NormalizedRoad, Vec2Tuple } from './types';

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
  /** Net inner clear half-width (>= roadHalfWidth + 1.2m) */
  halfWidth: number;
  name: string;
}

export interface TunnelChain {
  id: number;
  roads: NormalizedRoad[];
  roadIndices: number[];
  portals: TunnelPortal[];
}

export interface TunnelNetwork {
  roads: NormalizedRoad[];
  chains: TunnelChain[];
  portals: TunnelPortal[];
}

export const TUNNEL_CONNECT_EPS = 6.0; // m: group connected tu===1 roads within 6m into continuous chains
export const TUNNEL_INNER_CLEAR_PAD = 1.2; // m: added to each side of roadHalfWidth
export const TUNNEL_INNER_HEIGHT = 7.8; // m: >= 7.2m clear height for buses & chase camera
export const TUNNEL_WALL_THICK = 0.72; // m: structural concrete tunnel side wall thickness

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

export function getTunnelInnerHalfWidth(road: Pick<NormalizedRoad, 'width'>): number {
  return Math.max(5.2, road.width * 0.5 + TUNNEL_INNER_CLEAR_PAD);
}

/**
 * Groups `isTunnel && !isBridge` roads whose endpoints are within `connectDist` (default 6m)
 * into continuous Tunnel Chains via union-find. Exposed portals are generated strictly at
 * unconnected chain openings so NO transverse wall ever blocks linked interior tunnel segments.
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
    return { roads: [], chains: [], portals: [] };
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

  const epsSq = connectDist * connectDist;
  const endpoints: Array<{
    entryIdx: number;
    end: 0 | 1;
    pt: Vec2Tuple;
    innerPt: Vec2Tuple;
    connected: boolean;
  }> = [];

  for (let i = 0; i < n; i++) {
    const p = tunnelEntries[i].road.p;
    endpoints.push({
      entryIdx: i,
      end: 0,
      pt: p[0],
      innerPt: p[1],
      connected: false,
    });
    endpoints.push({
      entryIdx: i,
      end: 1,
      pt: p[p.length - 1],
      innerPt: p[p.length - 2],
      connected: false,
    });
  }

  // Link endpoints within connectDist to form continuous chains and mark interior junctions
  for (let i = 0; i < endpoints.length; i++) {
    const a = endpoints[i];
    for (let j = i + 1; j < endpoints.length; j++) {
      const b = endpoints[j];
      if (a.entryIdx === b.entryIdx) continue;
      const dx = a.pt[0] - b.pt[0];
      const dz = a.pt[1] - b.pt[1];
      if (dx * dx + dz * dz < epsSq) {
        a.connected = true;
        b.connected = true;
        union(a.entryIdx, b.entryIdx);
      }
    }
  }

  // Collect grouped chains in deterministic order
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
      };
      chainMap.set(root, chain);
      chains.push(chain);
    }
    chain.roads.push(tunnelEntries[i].road);
    chain.roadIndices.push(tunnelEntries[i].roadIdx);
  }

  // Generate exposed portals strictly at unconnected chain openings
  const portals: TunnelPortal[] = [];
  for (const ep of endpoints) {
    if (ep.connected) continue;
    const entry = tunnelEntries[ep.entryIdx];
    const root = find(ep.entryIdx);
    const chain = chainMap.get(root)!;

    const ddx = ep.pt[0] - ep.innerPt[0];
    const ddz = ep.pt[1] - ep.innerPt[1];
    const dlen = Math.hypot(ddx, ddz) || 1;
    const outX = ddx / dlen;
    const outZ = ddz / dlen;
    const inX = -outX;
    const inZ = -outZ;
    const yaw = Math.atan2(outX, outZ);

    const portal: TunnelPortal = {
      chainId: chain.id,
      roadIdx: entry.roadIdx,
      end: ep.end,
      x: ep.pt[0],
      z: ep.pt[1],
      outX,
      outZ,
      inX,
      inZ,
      yaw,
      halfWidth: getTunnelInnerHalfWidth(entry.road),
      name: entry.road.n || '隧道',
    };
    chain.portals.push(portal);
    portals.push(portal);
  }

  return {
    roads: tunnelEntries.map((e) => e.road),
    chains,
    portals,
  };
}

interface TunnelBranchLink {
  otherRoadIdx: number;
  jx: number;
  jz: number;
}

/**
 * Detects genuine underground Y-forks (3+ tunnels meeting at a node or sharp >35 deg
 * bend junction), interior T-junctions (one tunnel endpoint terminating inside another
 * tunnel's bore), and non-parallel crossings so internal dividing curtains are opened
 * strictly at real underground branches while EVERY outer tunnel wall stays 100% sealed.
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
    /** Unit direction pointing AWAY from this endpoint along the road */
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

  // 1. Cluster endpoints within connectDist: any cluster with >= 3 distinct tunnel roads (Y-fork)
  // or 2 roads meeting at a sharp angle (> 35 deg from straight continuation) is a real branch
  const epsSq = connectDist * connectDist;
  const visited = new Uint8Array(endNodes.length);
  for (let i = 0; i < endNodes.length; i++) {
    if (visited[i]) continue;
    const cluster: EndNode[] = [endNodes[i]];
    visited[i] = 1;
    for (let j = i + 1; j < endNodes.length; j++) {
      if (visited[j]) continue;
      for (const c of cluster) {
        const dx = endNodes[j].x - c.x;
        const dz = endNodes[j].z - c.z;
        if (dx * dx + dz * dz <= epsSq) {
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
      // Collinear continuation has opposite dir vectors -> dot ~ -1; sharp angle (> 35 deg) -> dot > -0.82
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
      // Skip if en already meets rb at rb's endpoints (handled above)
      const dStart = Math.hypot(en.x - rb.p[0][0], en.z - rb.p[0][1]);
      const dEnd = Math.hypot(
        en.x - rb.p[rb.p.length - 1][0],
        en.z - rb.p[rb.p.length - 1][1]
      );
      if (dStart <= connectDist || dEnd <= connectDist) continue;

      const tLim = getTunnelInnerHalfWidth(rb) + 2.2;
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
  inset = 0.35
): boolean {
  const lim = Math.max(1.0, getTunnelInnerHalfWidth(road) - inset);
  const limSq = lim * lim;
  for (let i = 0; i < road.p.length - 1; i++) {
    const [ax, az] = road.p[i];
    const [bx, bz] = road.p[i + 1];
    if (
      px < Math.min(ax, bx) - lim ||
      px > Math.max(ax, bx) + lim ||
      pz < Math.min(az, bz) - lim ||
      pz > Math.max(az, bz) + lim
    ) {
      continue;
    }
    if (closestPointOnSeg2D(px, pz, ax, az, bx, bz).distSq < limSq) {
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
 * 3. Chase camera anti-wall-clip line-of-sight checks (`geoHelpers.ts` / `GameCanvas.tsx`)
 *
 * Open chain portals never receive transverse blocking walls, while EVERY longitudinal
 * side wall is 100% sealed (with mitered corners and interior road-joint overlap).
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
  const BRANCH_CHECK_RADIUS_SQ = 24 * 24;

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
      if (isPointInsideRoadBore(px, pz, allRoads[link.otherRoadIdx], 0.35)) {
        return true;
      }
    }
    return false;
  };

  const segments: TunnelWallSegment[] = [];

  for (const chain of net.chains) {
    for (let rLocal = 0; rLocal < chain.roads.length; rLocal++) {
      const tr = chain.roads[rLocal];
      const roadIdx = chain.roadIndices[rLocal];
      const hw = getTunnelInnerHalfWidth(tr);
      const outerHw = hw + TUNNEL_WALL_THICK;
      const vCount = tr.p.length;
      const roadBranchLinks = branchLinks.get(roadIdx);

      const startIsExposed = exposedPortalKeys.has(`${roadIdx}:0`);
      const endIsExposed = exposedPortalKeys.has(`${roadIdx}:1`);

      // Compute mitered vertex perpendiculars so curved tunnel bends have zero corner gaps
      const segDirs: Array<[number, number]> = [];
      for (let i = 0; i < vCount - 1; i++) {
        const dx = tr.p[i + 1][0] - tr.p[i][0];
        const dz = tr.p[i + 1][1] - tr.p[i][1];
        const len = Math.hypot(dx, dz);
        segDirs.push(len >= 0.25 ? [dx / len, dz / len] : [0, 0]);
      }

      const miterUnitX = new Float64Array(vCount);
      const miterUnitZ = new Float64Array(vCount);
      const miterScale = new Float64Array(vCount);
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
            const cosHalf = Math.max(0.74, uxM * p1x + uzM * p1z);
            miterUnitX[v] = uxM;
            miterUnitZ[v] = uzM;
            miterScale[v] = Math.min(1.35, 1 / cosHalf);
          } else {
            miterUnitX[v] = p1x;
            miterUnitZ[v] = p1z;
            miterScale[v] = 1;
          }
        } else if (hasNext) {
          miterUnitX[v] = -nextDir![1];
          miterUnitZ[v] = nextDir![0];
          miterScale[v] = 1;
        } else if (hasPrev) {
          miterUnitX[v] = -prevDir![1];
          miterUnitZ[v] = prevDir![0];
          miterScale[v] = 1;
        }
      }

      for (let i = 0; i < vCount - 1; i++) {
        const [rawAx, rawAz] = tr.p[i];
        const [rawBx, rawBz] = tr.p[i + 1];
        const dxRaw = rawBx - rawAx;
        const dzRaw = rawBz - rawAz;
        const rawLen = Math.hypot(dxRaw, dzRaw);
        if (rawLen < 1.2) continue;
        const rUx = dxRaw / rawLen;
        const rUz = dzRaw / rawLen;

        // Overlap interior road-to-road joints by 0.55m for airtight sealing; never extend past exposed portals
        const extStart = i === 0 && !startIsExposed ? 0.55 : 0;
        const extEnd = i === vCount - 2 && !endIsExposed ? 0.55 : 0;
        const cAx = rawAx - rUx * extStart;
        const cAz = rawAz - rUz * extStart;
        const cBx = rawBx + rUx * extEnd;
        const cBz = rawBz + rUz * extEnd;

        const maX = miterUnitX[i] * miterScale[i];
        const maZ = miterUnitZ[i] * miterScale[i];
        const mbX = miterUnitX[i + 1] * miterScale[i + 1];
        const mbZ = miterUnitZ[i + 1] * miterScale[i + 1];

        for (const side of [-1, 1] as const) {
          const wAx = cAx + maX * hw * side;
          const wAz = cAz + maZ * hw * side;
          const wBx = cBx + mbX * hw * side;
          const wBz = cBz + mbZ * hw * side;

          const oAx = cAx + maX * outerHw * side;
          const oAz = cAz + maZ * outerHw * side;
          const oBx = cBx + mbX * outerHw * side;
          const oBz = cBz + mbZ * outerHw * side;

          const wdx = wBx - wAx;
          const wdz = wBz - wAz;
          const wLen = Math.hypot(wdx, wdz);
          if (wLen < 0.25) continue;
          const wUx = wdx / wLen;
          const wUz = wdz / wLen;
          // Unit normal pointing INWARD back toward owning tunnel centerline
          const inNx = wUz * side;
          const inNz = -wUx * side;

          // Only subdivide segments near a genuine branching Y-fork or T-junction
          let nearBranch = false;
          if (roadBranchLinks) {
            for (const link of roadBranchLinks) {
              const cp = closestPointOnSeg2D(link.jx, link.jz, wAx, wAz, wBx, wBz);
              if (cp.distSq <= BRANCH_CHECK_RADIUS_SQ) {
                nearBranch = true;
                break;
              }
            }
          }

          const steps = nearBranch ? Math.max(1, Math.ceil(wLen / 3.0)) : 1;
          for (let s = 0; s < steps; s++) {
            const t0 = s / steps;
            const t1 = (s + 1) / steps;
            const tm = (t0 + t1) * 0.5;

            const sax = wAx + wdx * t0;
            const saz = wAz + wdz * t0;
            const sbx = wAx + wdx * t1;
            const sbz = wAz + wdz * t1;
            const smx = wAx + wdx * tm;
            const smz = wAz + wdz * tm;

            if (nearBranch && isInsideConnectedBranch(smx, smz, roadIdx)) {
              continue;
            }

            const soAx = oAx + (oBx - oAx) * t0;
            const soAz = oAz + (oBz - oAz) * t0;
            const soBx = oAx + (oBx - oAx) * t1;
            const soBz = oAz + (oBz - oAz) * t1;

            const srAx = cAx + (cBx - cAx) * t0;
            const srAz = cAz + (cBz - cAz) * t0;
            const srBx = cAx + (cBx - cAx) * t1;
            const srBz = cAz + (cBz - cAz) * t1;

            const subLen = Math.hypot(sbx - sax, sbz - saz);
            if (subLen < 0.15) continue;

            segments.push({
              chainId: chain.id,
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
              innerHalfWidth: hw,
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
          }
        }
      }
    }
  }

  return segments;
}

const tunnelNetworkCache = new WeakMap<Pick<CityMapData, 'roads'>, TunnelNetwork>();
const tunnelWallSegmentsCache = new WeakMap<
  Pick<CityMapData, 'roads'>,
  TunnelWallSegment[]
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
