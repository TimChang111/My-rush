import { NormalizedRoad, Vec2Tuple } from './types';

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
