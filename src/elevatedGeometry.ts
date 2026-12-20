import { NormalizedRoad } from './types';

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
  const denom = ux * vz - uz * vx;
  if (Math.abs(denom) < 1e-6) return null;
  const t = ((s2.ax - s1.ax) * vz - (s2.az - s1.az) * vx) / denom;
  const u = ((s2.ax - s1.ax) * uz - (s2.az - s1.az) * ux) / denom;
  if (t < -0.05 || t > 1.05 || u < -0.05 || u > 1.05) return null;
  const ct = Math.max(0, Math.min(1, t));
  const cu = Math.max(0, Math.min(1, u));
  const y1 = s1.ya + (s1.yb - s1.ya) * ct;
  const y2 = s2.ya + (s2.yb - s2.ya) * cu;
  if (Math.abs(y1 - y2) > 2.4) return null;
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
      return;
    }
  }
  caps.push(candidate);
}

/**
 * Generates circular asphalt joint caps covering V-shaped notch gaps at all
 * adjacent elevated bridge/ramp endpoints (distance < 18m) and intersecting
 * elevated segments so decks merge seamlessly with zero exposed ground steps.
 */
export function collectElevatedJointCaps(
  roads: NormalizedRoad[],
  elevatedSegs?: ElevatedSegmentInfo[]
): DeckJointCap[] {
  const segs = elevatedSegs ?? collectElevatedSegments(roads);
  const caps: DeckJointCap[] = [];

  // 1. Nearby endpoints between different elevated roads (< 18m)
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
          // Keep sloped ramp ends clear of flat caps when dropping toward ground
          const minY = Math.min(ea[2], eb[2]);
          const maxDy = minY < 0.8 ? 0.9 : 2.2;
          if (d < 18 && dy < maxDy) {
            const radius = Math.min(
              18,
              Math.max(ra.width, rb.width) * 0.58 + d * 0.52 + 2.2
            );
            pushMergedCap(caps, {
              x: (ea[0] + eb[0]) * 0.5,
              y: Math.max(ea[2], eb[2]),
              z: (ea[1] + eb[1]) * 0.5,
              radius,
            });
          }
        }
      }
    }
  }

  // 2. Intersecting / nearly intersecting elevated segments (ramp merges)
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
      if (hit) {
        const radius = Math.min(
          18,
          Math.max(s1.halfWidth, s2.halfWidth) + 3.4
        );
        pushMergedCap(caps, {
          x: hit.x,
          y: hit.y,
          z: hit.z,
          radius,
        });
      }
    }
  }

  // 3. Elevated bridge endpoints terminating within 18m of another elevated bridge body
  // (catches Y/T-shaped ramp merges like 嘉陵江滨江路 *_link forks without flattening sloped ramps)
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
      if (ey < 1.0) continue; // Skip grounded bridge tips
      for (const s of segs) {
        if (s.roadIdx === i) continue;
        if (!roads[s.roadIdx].isBridge) continue;
        const dx = s.bx - s.ax;
        const dz = s.bz - s.az;
        const lenSq = dx * dx + dz * dz;
        if (lenSq < 1e-6) continue;
        const lim = s.halfWidth + 14;
        if (
          ex < Math.min(s.ax, s.bx) - lim ||
          ex > Math.max(s.ax, s.bx) + lim ||
          ez < Math.min(s.az, s.bz) - lim ||
          ez > Math.max(s.az, s.bz) + lim
        ) {
          continue;
        }
        const t = Math.max(0, Math.min(1, ((ex - s.ax) * dx + (ez - s.az) * dz) / lenSq));
        const cx = s.ax + dx * t;
        const cz = s.az + dz * t;
        const cy = s.ya + (s.yb - s.ya) * t;
        const d = Math.hypot(ex - cx, ez - cz);
        if (d < 18 && cy > 1.2 && Math.abs(ey - cy) < 1.0) {
          const radius = Math.min(
            18,
            Math.max(r.width * 0.5, s.halfWidth) + d * 0.5 + 2.4
          );
          pushMergedCap(caps, {
            x: (ex + cx) * 0.5,
            y: Math.max(ey, cy),
            z: (ez + cz) * 0.5,
            radius,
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
  verticalTol = 2.6
): boolean {
  for (const c of jointCaps) {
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
