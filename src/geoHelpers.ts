import type {
  TunnelNetwork,
  TunnelPortalPillar,
  TunnelWallSegment,
} from './tunnelChains';
import {
  BuildingCategory,
  CityMapData,
  NormalizedRoad,
  Vec2Tuple,
  WaterPolygon,
} from './types';

export function pointInRing2D(px: number, pz: number, poly: Vec2Tuple[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0];
    const zi = poly[i][1];
    const xj = poly[j][0];
    const zj = poly[j][1];
    const intersect =
      zi > pz !== zj > pz &&
      px < ((xj - xi) * (pz - zi)) / (zj - zi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Returns true if (x, z) lies inside any water polygon and NOT inside any of its island holes.
 */
export function pointInWater(
  x: number,
  z: number,
  waterPolys: WaterPolygon[]
): boolean {
  for (const w of waterPolys) {
    if (x < w.minX || x > w.maxX || z < w.minZ || z > w.maxZ) continue;
    if (!pointInRing2D(x, z, w.p)) continue;
    let inHole = false;
    for (const hole of w.h) {
      if (pointInRing2D(x, z, hole)) {
        inHole = true;
        break;
      }
    }
    if (!inHole) return true;
  }
  return false;
}

export function closestPointOnSeg2D(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number
): { x: number; z: number; t: number; distSq: number } {
  const dx = bx - ax;
  const dz = bz - az;
  const lenSq = dx * dx + dz * dz;
  let t = 0;
  if (lenSq > 1e-9) {
    t = ((px - ax) * dx + (pz - az) * dz) / lenSq;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
  }
  const cx = ax + dx * t;
  const cz = az + dz * t;
  const ox = px - cx;
  const oz = pz - cz;
  return { x: cx, z: cz, t, distSq: ox * ox + oz * oz };
}

/**
 * Returns true if a ground-level point (x, z) is inside any tunnel segment (`tu === 1`)
 * or connected `<= 16m` gap connector.
 */
export function isPointInsideTunnel(
  roads: NormalizedRoad[],
  x: number,
  z: number,
  currentY = 0.24,
  tunnelNetwork?: TunnelNetwork
): boolean {
  // Don't trigger tunnel camera pull-in while cruising on an elevated viaduct above a tunnel
  if (currentY > 1.8) return false;
  for (let rIdx = 0; rIdx < roads.length; rIdx++) {
    const road = roads[rIdx];
    if (!road.isTunnel || road.isBridge) continue;
    const vhw = tunnelNetwork?.roadVertexHalfWidths.get(rIdx);
    const baseHw = Math.max(5.2, road.width * 0.5 + 1.2);
    for (let i = 0; i < road.p.length - 1; i++) {
      const [ax, az] = road.p[i];
      const [bx, bz] = road.p[i + 1];
      const hwA = vhw ? vhw[i] : baseHw;
      const hwB = vhw ? vhw[i + 1] : baseHw;
      const maxHw = Math.max(hwA, hwB);
      if (
        x < Math.min(ax, bx) - maxHw ||
        x > Math.max(ax, bx) + maxHw ||
        z < Math.min(az, bz) - maxHw ||
        z > Math.max(az, bz) + maxHw
      ) {
        continue;
      }
      const cp = closestPointOnSeg2D(x, z, ax, az, bx, bz);
      const localHw = hwA + (hwB - hwA) * cp.t;
      if (cp.distSq <= localHw * localHw) {
        return true;
      }
    }
  }
  if (tunnelNetwork) {
    for (const conn of tunnelNetwork.connectors) {
      const maxHw = Math.max(conn.hwA, conn.hwB);
      if (
        x < Math.min(conn.ax, conn.bx) - maxHw ||
        x > Math.max(conn.ax, conn.bx) + maxHw ||
        z < Math.min(conn.az, conn.bz) - maxHw ||
        z > Math.max(conn.az, conn.bz) + maxHw
      ) {
        continue;
      }
      const cp = closestPointOnSeg2D(x, z, conn.ax, conn.az, conn.bx, conn.bz);
      const localHw = conn.hwA + (conn.hwB - conn.hwA) * cp.t;
      if (cp.distSq <= localHw * localHw) {
        return true;
      }
    }
  }
  return false;
}

export const TUNNEL_CAMERA_WALL_MARGIN = 1.9; // m: lateral clamp ±Math.max(0.4, innerHalfWidth - 1.9)
export const TUNNEL_CAMERA_LOS_CLEARANCE = 0.75; // m: 3-point sightline minimum clearance from walls & pillars
export const TUNNEL_CAMERA_MIN_DIST = 3.8; // m: closest camera pull-in distance on sharp tunnel corners

export interface TunnelCameraClampOptions {
  carYaw?: number;
  carHalfWidth?: number;
  carRearLength?: number;
  portalPillars?: TunnelPortalPillar[];
  tunnelNetwork?: TunnelNetwork;
  clearance?: number;
  minDist?: number;
}

export interface TunnelCameraClampResult {
  x: number;
  z: number;
  clamped: boolean;
  lateralOffset: number;
  maxAllowedOffset: number;
  losBlocked: boolean;
  minSightlineClearance: number;
}

function segmentsIntersectStrict2D(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  cx: number,
  cz: number,
  dx: number,
  dz: number,
  endPad = 0.02
): boolean {
  const rx = bx - ax;
  const rz = bz - az;
  const sx = dx - cx;
  const sz = dz - cz;
  const denom = rx * sz - rz * sx;
  if (Math.abs(denom) < 1e-8) return false;
  const qpx = cx - ax;
  const qpz = cz - az;
  const t = (qpx * sz - qpz * sx) / denom;
  const u = (qpx * rz - qpz * rx) / denom;
  return t > 0.015 && t <= 1.0 && u >= -endPad && u <= 1.0 + endPad;
}

function segSegMinDist2D(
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
  return Math.sqrt(Math.min(d1, d2, d3, d4));
}

interface ObstacleSeg2D {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  isWall: boolean;
  inNx: number;
  inNz: number;
}

/**
 * 3-point tunnel camera anti-occlusion & centerline containment:
 * 1. Horizontally clamps chase camera `(camX, camZ)` within `±Math.max(0.4, innerHalfWidth - wallMargin)`
 *    relative to the continuous tunnel chain centerline.
 * 2. Every frame checks 2D line-of-sight from THREE vehicle anchor points
 *    (`center`, `rearLeft`, `rearRight`) toward the camera against ALL nearby
 *    `tunnelWallSegments` AND `portalPillars`.
 * 3. Whenever ANY of the 3 sightlines crosses a wall/pillar or passes `< 0.75m` from one,
 *    smoothly pulls the camera inward toward the tunnel centerline and closer (down to `3.8m`)
 *    so 100% of the car body stays completely visible even while scraping dead-tight along the right wall.
 */
export function clampCameraInsideTunnel(
  roads: NormalizedRoad[],
  camX: number,
  camZ: number,
  carX: number,
  carZ: number,
  wallMargin = TUNNEL_CAMERA_WALL_MARGIN,
  wallSegments?: TunnelWallSegment[],
  options?: TunnelCameraClampOptions
): TunnelCameraClampResult {
  const tunnelNet = options?.tunnelNetwork;
  const clearance = options?.clearance ?? TUNNEL_CAMERA_LOS_CLEARANCE;
  const minDist = options?.minDist ?? TUNNEL_CAMERA_MIN_DIST;

  // 1. Identify the exact tunnel road bore containing the vehicle (or camera while exiting portal)
  const findNearestTunnelRoad = (qx: number, qz: number): number => {
    let bestIdx = -1;
    let bestDistSq = Infinity;
    for (let rIdx = 0; rIdx < roads.length; rIdx++) {
      const road = roads[rIdx];
      if (!road.isTunnel || road.isBridge || road.p.length < 2) continue;
      const hw = Math.max(5.2, road.width * 0.5 + 1.2);
      const bound = hw + 3.5;
      for (let i = 0; i < road.p.length - 1; i++) {
        const [ax, az] = road.p[i];
        const [bx, bz] = road.p[i + 1];
        if (
          qx < Math.min(ax, bx) - bound ||
          qx > Math.max(ax, bx) + bound ||
          qz < Math.min(az, bz) - bound ||
          qz > Math.max(az, bz) + bound
        ) {
          continue;
        }
        const cp = closestPointOnSeg2D(qx, qz, ax, az, bx, bz);
        if (cp.distSq <= bound * bound && cp.distSq < bestDistSq) {
          bestDistSq = cp.distSq;
          bestIdx = rIdx;
        }
      }
    }
    return bestIdx;
  };

  let anchorRoadIdx = findNearestTunnelRoad(carX, carZ);
  if (anchorRoadIdx < 0) {
    anchorRoadIdx = findNearestTunnelRoad(camX, camZ);
  }
  if (anchorRoadIdx < 0) {
    return {
      x: camX,
      z: camZ,
      clamped: false,
      lateralOffset: 0,
      maxAllowedOffset: 0,
      losBlocked: false,
      minSightlineClearance: Infinity,
    };
  }

  // 2. Collect connected tunnel chain candidates (via precomputed TunnelNetwork chain or 16m BFS)
  const candidateIndices: number[] = [];
  if (tunnelNet) {
    const ownerChain = tunnelNet.chains.find((c) =>
      c.roadIndices.includes(anchorRoadIdx)
    );
    if (ownerChain) {
      for (const idx of ownerChain.roadIndices) candidateIndices.push(idx);
    } else {
      candidateIndices.push(anchorRoadIdx);
    }
  } else {
    const candidateSet = new Set<number>([anchorRoadIdx]);
    const frontier: number[] = [anchorRoadIdx];
    const LINK_EPS_SQ = 16 * 16;
    for (let hop = 0; hop < 2 && frontier.length > 0; hop++) {
      const nextFrontier: number[] = [];
      for (const curIdx of frontier) {
        const cur = roads[curIdx];
        const curEnds: Vec2Tuple[] = [cur.p[0], cur.p[cur.p.length - 1]];
        for (let rIdx = 0; rIdx < roads.length; rIdx++) {
          const road = roads[rIdx];
          if (candidateSet.has(rIdx) || !road.isTunnel || road.isBridge || road.p.length < 2) {
            continue;
          }
          const rEnds: Vec2Tuple[] = [road.p[0], road.p[road.p.length - 1]];
          let linked = false;
          for (const ce of curEnds) {
            for (const re of rEnds) {
              if ((ce[0] - re[0]) ** 2 + (ce[1] - re[1]) ** 2 <= LINK_EPS_SQ) {
                linked = true;
                break;
              }
            }
            if (linked) break;
          }
          if (linked) {
            candidateSet.add(rIdx);
            nextFrontier.push(rIdx);
          }
        }
      }
      frontier.length = 0;
      frontier.push(...nextFrontier);
    }
    for (const idx of candidateSet) candidateIndices.push(idx);
  }

  const projectToCenterline = (px: number, pz: number) => {
    let bestDistSq = Infinity;
    let bestAx = 0;
    let bestAz = 0;
    let bestUx = 1;
    let bestUz = 0;
    let bestInnerHw = 5.2;

    for (const rIdx of candidateIndices) {
      const road = roads[rIdx];
      const vhw = tunnelNet?.roadVertexHalfWidths.get(rIdx);
      const baseHw = Math.max(5.2, road.width * 0.5 + 1.2);
      for (let i = 0; i < road.p.length - 1; i++) {
        const [ax, az] = road.p[i];
        const [bx, bz] = road.p[i + 1];
        const dx = bx - ax;
        const dz = bz - az;
        const len = Math.hypot(dx, dz);
        if (len < 0.25) continue;
        const cp = closestPointOnSeg2D(px, pz, ax, az, bx, bz);
        if (cp.distSq < bestDistSq) {
          bestDistSq = cp.distSq;
          bestAx = ax;
          bestAz = az;
          bestUx = dx / len;
          bestUz = dz / len;
          bestInnerHw = vhw
            ? vhw[i] + (vhw[i + 1] - vhw[i]) * cp.t
            : baseHw;
        }
      }
    }

    if (tunnelNet) {
      for (const conn of tunnelNet.connectors) {
        const dx = conn.bx - conn.ax;
        const dz = conn.bz - conn.az;
        const len = Math.hypot(dx, dz);
        if (len < 0.2) continue;
        const cp = closestPointOnSeg2D(px, pz, conn.ax, conn.az, conn.bx, conn.bz);
        if (cp.distSq < bestDistSq) {
          bestDistSq = cp.distSq;
          bestAx = conn.ax;
          bestAz = conn.az;
          bestUx = dx / len;
          bestUz = dz / len;
          bestInnerHw = conn.hwA + (conn.hwB - conn.hwA) * cp.t;
        }
      }
    }

    if (!Number.isFinite(bestDistSq)) return null;
    const rx = px - bestAx;
    const rz = pz - bestAz;
    const along = rx * bestUx + rz * bestUz;
    const perpX = -bestUz;
    const perpZ = bestUx;
    const lat = rx * perpX + rz * perpZ;
    const maxAllowed = Math.max(0.4, bestInnerHw - wallMargin);
    return {
      bestAx,
      bestAz,
      bestUx,
      bestUz,
      perpX,
      perpZ,
      along,
      lat,
      maxAllowed,
      bestInnerHw,
    };
  };

  // 3. Enforce lateral offset strictly within ±Math.max(0.4, innerHalfWidth - wallMargin)
  const proj = projectToCenterline(camX, camZ);
  if (!proj) {
    return {
      x: camX,
      z: camZ,
      clamped: false,
      lateralOffset: 0,
      maxAllowedOffset: 0,
      losBlocked: false,
      minSightlineClearance: Infinity,
    };
  }

  let outX = camX;
  let outZ = camZ;
  let clamped = false;
  let finalLat = proj.lat;
  let finalMaxAllowed = proj.maxAllowed;
  let losBlocked = false;
  let minSightlineClearance = Infinity;

  if (Math.abs(proj.lat) > proj.maxAllowed) {
    const clampedLat = proj.lat >= 0 ? proj.maxAllowed : -proj.maxAllowed;
    outX = proj.bestAx + proj.bestUx * proj.along + proj.perpX * clampedLat;
    outZ = proj.bestAz + proj.bestUz * proj.along + proj.perpZ * clampedLat;
    clamped = true;
    finalLat = clampedLat;
  }

  // 4. 3-Point Sightline Anti-Occlusion (Center, Rear-Left, Rear-Right) against ALL
  //    nearby tunnelWallSegments + portalPillars (never skips around-the-corner walls!)
  const hasWalls = Boolean(wallSegments && wallSegments.length > 0);
  const portalPillars = options?.portalPillars;
  const hasPillars = Boolean(portalPillars && portalPillars.length > 0);

  if (hasWalls || hasPillars) {
    // Vehicle forward/right basis (Three.js -Z forward at yaw = 0)
    let fx: number;
    let fz: number;
    let rx: number;
    let rz: number;
    if (options?.carYaw !== undefined) {
      fx = -Math.sin(options.carYaw);
      fz = -Math.cos(options.carYaw);
      rx = Math.cos(options.carYaw);
      rz = -Math.sin(options.carYaw);
    } else {
      const vdx = carX - camX;
      const vdz = carZ - camZ;
      const vlen = Math.hypot(vdx, vdz) || 1;
      fx = vdx / vlen;
      fz = vdz / vlen;
      rx = -fz;
      rz = fx;
    }

    const carHalfW = options?.carHalfWidth ?? 1.0;
    const carRearL = options?.carRearLength ?? 2.2;

    const anchorPts: Array<{ x: number; z: number; isCenter: boolean }> = [
      { x: carX, z: carZ, isCenter: true },
      {
        x: carX - rx * carHalfW - fx * carRearL,
        z: carZ - rz * carHalfW - fz * carRearL,
        isCenter: false,
      },
      {
        x: carX + rx * carHalfW - fx * carRearL,
        z: carZ + rz * carHalfW - fz * carRearL,
        isCenter: false,
      },
    ];

    const pad = 10.0;
    const qMinX = Math.min(carX, camX, outX, anchorPts[1].x, anchorPts[2].x) - pad;
    const qMaxX = Math.max(carX, camX, outX, anchorPts[1].x, anchorPts[2].x) + pad;
    const qMinZ = Math.min(carZ, camZ, outZ, anchorPts[1].z, anchorPts[2].z) - pad;
    const qMaxZ = Math.max(carZ, camZ, outZ, anchorPts[1].z, anchorPts[2].z) + pad;

    const obstacles: ObstacleSeg2D[] = [];
    if (wallSegments) {
      for (const seg of wallSegments) {
        if (
          seg.maxX < qMinX ||
          seg.minX > qMaxX ||
          seg.maxZ < qMinZ ||
          seg.minZ > qMaxZ
        ) {
          continue;
        }
        obstacles.push({
          ax: seg.ax,
          az: seg.az,
          bx: seg.bx,
          bz: seg.bz,
          minX: seg.minX,
          maxX: seg.maxX,
          minZ: seg.minZ,
          maxZ: seg.maxZ,
          isWall: true,
          inNx: seg.inNx,
          inNz: seg.inNz,
        });
      }
    }
    if (portalPillars) {
      for (const pillar of portalPillars) {
        if (
          pillar.maxX < qMinX ||
          pillar.minX > qMaxX ||
          pillar.maxZ < qMinZ ||
          pillar.minZ > qMaxZ
        ) {
          continue;
        }
        for (const edge of pillar.edges) {
          obstacles.push({
            ax: edge.ax,
            az: edge.az,
            bx: edge.bx,
            bz: edge.bz,
            minX: edge.minX,
            maxX: edge.maxX,
            minZ: edge.minZ,
            maxZ: edge.maxZ,
            isWall: false,
            inNx: 0,
            inNz: 0,
          });
        }
      }
    }

    const evaluateCandidate = (cx: number, cz: number) => {
      let blocked = false;
      let minClr = Infinity;

      for (let aIdx = 0; aIdx < anchorPts.length; aIdx++) {
        const pt = anchorPts[aIdx];
        const rdx = cx - pt.x;
        const rdz = cz - pt.z;
        const rLen = Math.hypot(rdx, rdz);
        if (rLen < 1e-4) continue;

        const sMinX = Math.min(pt.x, cx) - clearance - 0.5;
        const sMaxX = Math.max(pt.x, cx) + clearance + 0.5;
        const sMinZ = Math.min(pt.z, cz) - clearance - 0.5;
        const sMaxZ = Math.max(pt.z, cz) + clearance + 0.5;

        for (let oi = 0; oi < obstacles.length; oi++) {
          const obs = obstacles[oi];
          if (
            obs.maxX < sMinX ||
            obs.minX > sMaxX ||
            obs.maxZ < sMinZ ||
            obs.minZ > sMaxZ
          ) {
            continue;
          }

          // 1. Hard crossing check along the FULL sightline from anchor point to camera
          if (
            segmentsIntersectStrict2D(
              pt.x,
              pt.z,
              cx,
              cz,
              obs.ax,
              obs.az,
              obs.bx,
              obs.bz
            )
          ) {
            blocked = true;
            minClr = 0;
            return { ok: false, blocked: true, minClearance: 0 };
          }

          // 2. Clearance check (>= 0.75m)
          let d: number;
          if (pt.isCenter) {
            d = segSegMinDist2D(pt.x, pt.z, cx, cz, obs.ax, obs.az, obs.bx, obs.bz);
          } else {
            const startD = Math.sqrt(
              closestPointOnSeg2D(pt.x, pt.z, obs.ax, obs.az, obs.bx, obs.bz).distSq
            );
            if (startD >= clearance) {
              d = segSegMinDist2D(pt.x, pt.z, cx, cz, obs.ax, obs.az, obs.bx, obs.bz);
            } else {
              // Rear corner itself is physically scraping this wall: verify sightline pulls
              // cleanly away from the wall immediately past the corner (past first ~0.95m)
              const tSkip = Math.min(0.42, 0.95 / rLen);
              const sx = pt.x + rdx * tSkip;
              const sz = pt.z + rdz * tSkip;
              d = segSegMinDist2D(sx, sz, cx, cz, obs.ax, obs.az, obs.bx, obs.bz);
              const camD = Math.sqrt(
                closestPointOnSeg2D(cx, cz, obs.ax, obs.az, obs.bx, obs.bz).distSq
              );
              if (camD <= startD + 0.35) {
                d = Math.min(d, startD);
              }
            }
          }

          if (d < minClr) minClr = d;
        }
      }

      // Also keep camera body itself clear of every wall/pillar (>= max(clearance, 1.05m))
      const camPad = Math.max(clearance, 1.05);
      for (let oi = 0; oi < obstacles.length; oi++) {
        const obs = obstacles[oi];
        if (
          cx < obs.minX - camPad ||
          cx > obs.maxX + camPad ||
          cz < obs.minZ - camPad ||
          cz > obs.maxZ + camPad
        ) {
          continue;
        }
        const camD = Math.sqrt(
          closestPointOnSeg2D(cx, cz, obs.ax, obs.az, obs.bx, obs.bz).distSq
        );
        if (camD < minClr) minClr = camD;
      }

      return {
        ok: !blocked && minClr >= clearance,
        blocked,
        minClearance: minClr,
      };
    };

    const initialEval = evaluateCandidate(outX, outZ);
    minSightlineClearance = initialEval.minClearance;

    if (!initialEval.ok) {
      losBlocked = true;
      clamped = true;

      let bestSafeX = outX;
      let bestSafeZ = outZ;
      let bestSafeClr = initialEval.blocked ? -1 : initialEval.minClearance;
      let foundOk = false;

      const tryCandidate = (cx: number, cz: number): boolean => {
        const ev = evaluateCandidate(cx, cz);
        if (ev.ok) {
          outX = cx;
          outZ = cz;
          minSightlineClearance = ev.minClearance;
          foundOk = true;
          return true;
        }
        if (!ev.blocked && ev.minClearance > bestSafeClr) {
          bestSafeClr = ev.minClearance;
          bestSafeX = cx;
          bestSafeZ = cz;
        }
        return false;
      };

      // Stage 1: Smooth lateral inward pull toward tunnel centerline (and slight opposite-side peek)
      // Preserves longitudinal follow distance on straight & gently curved tunnels!
      const latSign = finalLat >= 0 ? 1 : -1;
      const stage1Lats = [
        finalLat * 0.8,
        finalLat * 0.6,
        finalLat * 0.4,
        finalLat * 0.2,
        0,
        -latSign * proj.maxAllowed * 0.28,
        -latSign * proj.maxAllowed * 0.56,
        -latSign * proj.maxAllowed * 0.85,
      ];
      for (const candLat of stage1Lats) {
        const cx = proj.bestAx + proj.bestUx * proj.along + proj.perpX * candLat;
        const cz = proj.bestAz + proj.bestUz * proj.along + proj.perpZ * candLat;
        if (tryCandidate(cx, cz)) break;
      }

      // Stage 2: Combined inward centerline pull + closer zoom (down to minDist = 3.8m)
      // Handles tight 90-degree underground turns (e.g. 临江门 -> 石灰市) & exit portal pillars!
      if (!foundOk) {
        const carProj = projectToCenterline(carX, carZ);
        const curDist = Math.hypot(outX - carX, outZ - carZ);
        const maxSearchDist = Math.max(minDist, curDist);
        const distSteps: number[] = [];
        for (const frac of [0.9, 0.78, 0.66, 0.54]) {
          const d = Math.max(minDist, maxSearchDist * frac);
          if (distSteps.length === 0 || Math.abs(d - distSteps[distSteps.length - 1]) > 0.2) {
            distSteps.push(d);
          }
        }
        if (distSteps.length === 0 || distSteps[distSteps.length - 1] > minDist + 0.05) {
          distSteps.push(minDist);
        }

        const carLatSign = carProj && carProj.lat !== 0 ? (carProj.lat >= 0 ? 1 : -1) : latSign;
        const centerX = proj.bestAx + proj.bestUx * proj.along;
        const centerZ = proj.bestAz + proj.bestUz * proj.along;
        const toCenterDx = centerX - carX;
        const toCenterDz = centerZ - carZ;
        const toCenterLen = Math.hypot(toCenterDx, toCenterDz) || 1;
        const tcUx = toCenterDx / toCenterLen;
        const tcUz = toCenterDz / toCenterLen;

        for (const d of distSteps) {
          if (foundOk) break;

          // Candidate A: pull along car -> centerline at distance d, then test lateral offsets inside bore
          const baseX = carX + tcUx * d;
          const baseZ = carZ + tcUz * d;
          const bp = projectToCenterline(baseX, baseZ);
          if (bp) {
            const offsets = [
              0,
              -carLatSign * bp.maxAllowed * 0.35,
              -carLatSign * bp.maxAllowed * 0.7,
              -carLatSign * bp.maxAllowed,
              carLatSign * bp.maxAllowed * 0.35,
            ];
            for (const off of offsets) {
              const cx = bp.bestAx + bp.bestUx * bp.along + bp.perpX * off;
              const cz = bp.bestAz + bp.bestUz * bp.along + bp.perpZ * off;
              if (Math.hypot(cx - carX, cz - carZ) < minDist - 0.15) continue;
              if (tryCandidate(cx, cz)) break;
            }
          }
          if (foundOk) break;

          // Candidate B: pull straight behind vehicle tail (-fwd * d) snapped inward to centerline
          const tailX = carX - fx * d;
          const tailZ = carZ - fz * d;
          const tp = projectToCenterline(tailX, tailZ);
          if (tp) {
            const offsets = [
              0,
              -carLatSign * tp.maxAllowed * 0.4,
              -carLatSign * tp.maxAllowed * 0.8,
              Math.max(-tp.maxAllowed, Math.min(tp.maxAllowed, tp.lat)),
            ];
            for (const off of offsets) {
              const cx = tp.bestAx + tp.bestUx * tp.along + tp.perpX * off;
              const cz = tp.bestAz + tp.bestUz * tp.along + tp.perpZ * off;
              if (Math.hypot(cx - carX, cz - carZ) < minDist - 0.15) continue;
              if (tryCandidate(cx, cz)) break;
            }
          }
          if (foundOk) break;

          // Candidate C: directly along car's own tunnel road centerline behind the car
          if (carProj) {
            const backSign =
              (camX - carX) * carProj.bestUx + (camZ - carZ) * carProj.bestUz >= 0
                ? 1
                : -1;
            const alongBack = carProj.along + backSign * d;
            for (const off of [
              0,
              -carLatSign * carProj.maxAllowed * 0.45,
              -carLatSign * carProj.maxAllowed * 0.85,
            ]) {
              const cx =
                carProj.bestAx +
                carProj.bestUx * alongBack +
                carProj.perpX * off;
              const cz =
                carProj.bestAz +
                carProj.bestUz * alongBack +
                carProj.perpZ * off;
              if (Math.hypot(cx - carX, cz - carZ) < minDist - 0.15) continue;
              if (tryCandidate(cx, cz)) break;
            }
          }
        }
      }

      if (!foundOk && bestSafeClr >= 0) {
        outX = bestSafeX;
        outZ = bestSafeZ;
        minSightlineClearance = bestSafeClr;
      }
    }

    // Re-verify lateral offset relative to tunnel centerline stays strictly within ±maxAllowed
    const finalProj = projectToCenterline(outX, outZ);
    if (finalProj) {
      finalMaxAllowed = finalProj.maxAllowed;
      if (Math.abs(finalProj.lat) > finalProj.maxAllowed) {
        const clampedLat =
          finalProj.lat >= 0 ? finalProj.maxAllowed : -finalProj.maxAllowed;
        outX =
          finalProj.bestAx +
          finalProj.bestUx * finalProj.along +
          finalProj.perpX * clampedLat;
        outZ =
          finalProj.bestAz +
          finalProj.bestUz * finalProj.along +
          finalProj.perpZ * clampedLat;
        finalLat = clampedLat;
        clamped = true;
      } else {
        finalLat = finalProj.lat;
      }
    }
  }

  return {
    x: outX,
    z: outZ,
    clamped,
    lateralOffset: finalLat,
    maxAllowedOffset: finalMaxAllowed,
    losBlocked,
    minSightlineClearance,
  };
}

export function isPointInMapWater(
  map: Pick<CityMapData, 'water'>,
  x: number,
  z: number
): boolean {
  return pointInWater(x, z, map.water);
}

export function isRafflesCityBuilding(
  name: string | undefined,
  cx: number,
  cz: number
): boolean {
  if (!name) return false;
  // Raffles City Chongqing sits near Chaotianmen (x > 740, z < -680)
  if (cx < 720 || cz > -650) return false;
  return (
    name.includes('连廊') ||
    name.includes('來福士') ||
    name.includes('来福士') ||
    /^T[1-6](N|S)?塔楼/.test(name)
  );
}

export function isFloatingSkybridgeBuilding(
  name: string | undefined,
  cx: number,
  cz: number
): boolean {
  if (!name) return false;
  return name.includes('水晶连廊') && cx > 720 && cz < -650;
}

export function isGrandTheatreBuilding(name: string | undefined): boolean {
  if (!name) return false;
  return name.includes('大剧院') || name.includes('大劇院');
}

export function classifyBuildingCategory(
  rawK: string | undefined,
  name: string | undefined,
  height: number,
  area: number,
  cx: number,
  cz: number
): BuildingCategory {
  if (
    rawK === 'com' ||
    rawK === 'ret' ||
    rawK === 'hot' ||
    rawK === 'res' ||
    rawK === 'pub' ||
    rawK === 'ind'
  ) {
    return rawK;
  }
  if (name) {
    if (name.includes('大剧院') || name.includes('学校') || name.includes('中学') || name.includes('医院') || name.includes('馆')) {
      return 'pub';
    }
    if (name.includes('购物') || name.includes('广场') || name.includes('中心') || name.includes('商场') || name.includes('百货') || name.includes('时代')) {
      return height >= 70 ? 'com' : 'ret';
    }
    if (name.includes('酒店') || name.includes('宾馆')) {
      return 'hot';
    }
    if (name.includes('塔楼') || name.includes('大厦') || name.includes('金融') || name.includes('环球') || name.includes('国际')) {
      return 'com';
    }
    if (name.includes('幢') || name.includes('号楼') || name.includes('公寓') || name.includes('苑') || name.includes('小区')) {
      return 'res';
    }
  }
  const hash = Math.abs(Math.sin(cx * 12.9898 + cz * 78.233) * 43758.5453) % 1;
  if (height >= 90) return 'com';
  if (height >= 55) return hash < 0.58 ? 'com' : 'res';
  if (height <= 22 && area >= 220 && area <= 2600 && hash < 0.48) return 'ret';
  if (height <= 18 && hash < 0.25) return 'ret';
  if (hash < 0.14) return 'ind';
  if (hash < 0.22) return 'pub';
  return 'res';
}

/**
 * Finds nearest road segment yaw (Three.js angle around Y) and snapped position
 * so zebra crossings and bus shelters align smoothly with the street direction.
 */
export function findNearestRoadHeading(
  roads: NormalizedRoad[],
  px: number,
  pz: number,
  skipBridges = true
): { x: number; z: number; yaw: number; width: number; dist: number; yOffset: number } | null {
  let bestDistSq = Infinity;
  let best: { x: number; z: number; yaw: number; width: number; dist: number; yOffset: number } | null = null;
  for (const r of roads) {
    if (skipBridges && r.isBridge) continue;
    for (let i = 0; i < r.p.length - 1; i++) {
      const [ax, az] = r.p[i];
      const [bx, bz] = r.p[i + 1];
      const cp = closestPointOnSeg2D(px, pz, ax, az, bx, bz);
      if (cp.distSq < bestDistSq) {
        bestDistSq = cp.distSq;
        const dx = bx - ax;
        const dz = bz - az;
        best = {
          x: cp.x,
          z: cp.z,
          yaw: Math.atan2(dx, dz),
          width: r.width,
          dist: Math.sqrt(cp.distSq),
          yOffset: r.py ? r.py[i] + (r.py[i + 1] - r.py[i]) * cp.t : r.yOffset,
        };
      }
    }
  }
  return best;
}
