import * as THREE from 'three';
import {
  createHazardStripeTexture,
  createPoiSignTexture,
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
  TUNNEL_INNER_HEIGHT,
  buildTunnelChains,
  getTunnelInnerHalfWidth,
} from './tunnelChains';
import {
  CityMapData,
  LightingMode,
  NormalizedRoad,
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

function buildWaterEmbankments(waterPolys: WaterPolygon[]): THREE.BufferGeometry | null {
  const pos: number[] = [];
  const norm: number[] = [];
  const uv: number[] = [];
  const yBottom = -2.35;
  const yTop = 0.04;

  const addRing = (ring: Vec2Tuple[]) => {
    for (let i = 0; i < ring.length; i++) {
      const [ax, az] = ring[i];
      const [bx, bz] = ring[(i + 1) % ring.length];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 0.25) continue;
      // Outer clip edges near +-1745 are far from bank — still safe to skip ultra-long outer clip? No, fine to include for watertight look.
      pushQuadBothSides(
        pos, norm, uv,
        ax, yBottom, az,
        bx, yBottom, bz,
        bx, yTop, bz,
        ax, yTop, az,
        len / 12
      );
    }
  };

  for (const w of waterPolys) {
    addRing(w.p);
    for (const hole of w.h) {
      addRing(hole);
    }
  }

  if (pos.length === 0) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return geo;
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
 * - Two real rivers (water cutouts + islands + embankments + scrolling animated ripples)
 * - Zone grounds (park grass, granite plaza, commercial brick) & pedestrian walkways
 * - InstancedMesh trees (parks + avenues) & streetlamps
 * - Zebra crossings (54) & bus shelters (73)
 * - Iconic red-orange cable-stayed bridges (千厮门大桥, 东水门大桥)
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

  // 1. LAND + RIVERS (with real island holes!) + EMBANKMENTS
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

    // Dark riverbed plane at y = -2.5 so zero void ever shows under water edges
    const bedGeo = new THREE.PlaneGeometry(groundSize, groundSize);
    bedGeo.rotateX(-Math.PI / 2);
    const bedMat = new THREE.MeshBasicMaterial({ color: 0x101822 });
    const bedMesh = new THREE.Mesh(bedGeo, bedMat);
    bedMesh.position.y = -2.5;
    group.add(bedMesh);
    disposables.push(bedGeo, bedMat);

    // Animated scrolling water polygons at y = -1.6m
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
      wm.position.y = -1.6;
      group.add(wm);
      disposables.push(wg);
    }

    // Retaining concrete embankment walls along rivers & islands (y = -2.35 to 0.04)
    const embGeo = buildWaterEmbankments(map.water);
    if (embGeo) {
      const embMat = new THREE.MeshStandardMaterial({
        color: 0x3b4048,
        roughness: 0.92,
        metalness: 0.08,
      });
      const embMesh = new THREE.Mesh(embGeo, embMat);
      group.add(embMesh);
      disposables.push(embGeo, embMat);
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

  // Real pedestrian walkways (十八梯, 解放碑广场, 邹容路, 民族路, etc.)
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

  // Raw OSM tree points
  for (const [tx, tz] of map.trees) {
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
          !nearAnyBuilding(lx, lz, 1.2)
        ) {
          lampPositions.push({ x: lx, z: lz, yaw: yaw + (side === 1 ? Math.PI * 0.5 : -Math.PI * 0.5) });
        }
        // Avenue tree on opposite curb offset further out
        if (treePositions.length < 540 && rng() < 0.42) {
          const tx = cx + uz * (offset + 1.0) * side;
          const tz = cz - ux * (offset + 1.0) * side;
          if (
            !pointInWater(tx, tz, map.water) &&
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

  // 4. ZEBRA CROSSINGS (54) & BUS SHELTERS (73) via InstancedMesh
  if (map.crossings.length > 0) {
    const stripeCountPerCross = 5;
    const total = map.crossings.length * stripeCountPerCross;
    const stripeGeo = new THREE.PlaneGeometry(0.55, 3.2);
    stripeGeo.rotateX(-Math.PI / 2);
    const stripeMat = new THREE.MeshBasicMaterial({
      color: 0xf4f6f8,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    const stripes = new THREE.InstancedMesh(stripeGeo, stripeMat, total);
    const dummy = new THREE.Object3D();
    let idx = 0;
    for (const [cx, cz] of map.crossings) {
      const h = findNearestRoadHeading(map.roads, cx, cz, true);
      const yaw = h ? h.yaw : 0;
      const roadW = h ? Math.min(11, Math.max(5.5, h.width * 0.85)) : 7.0;
      const y = (h ? h.yOffset : 0.16) + 0.055;
      const nx = Math.cos(yaw);
      const nz = -Math.sin(yaw);
      for (let s = 0; s < stripeCountPerCross; s++) {
        const frac = (s / (stripeCountPerCross - 1) - 0.5) * roadW;
        dummy.position.set(cx + nx * frac, y, cz + nz * frac);
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        stripes.setMatrixAt(idx++, dummy.matrix);
      }
    }
    stripes.instanceMatrix.needsUpdate = true;
    group.add(stripes);
    disposables.push(stripeGeo, stripeMat);
  }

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
    const cableMat = new THREE.LineBasicMaterial({
      color: 0xe6eaf0,
      transparent: true,
      opacity: 0.72,
    });
    disposables.push(towerMat, cableMat);

    const cablePts: number[] = [];

    for (const tgt of targets) {
      const bridgeSegs = map.roads.filter((r) => r.isBridge && r.n.includes(tgt.name.slice(0, 3)));
      if (bridgeSegs.length === 0) continue;

      // Pick longest water-crossing span midpoint to anchor the signature diamond/shuttle tower
      let bestMid: { x: number; z: number; y: number; ux: number; uz: number; width: number; len: number } | null = null;
      for (const br of bridgeSegs) {
        for (let i = 0; i < br.p.length - 1; i++) {
          const [ax, az] = br.p[i];
          const [bx, bz] = br.p[i + 1];
          const mx = (ax + bx) * 0.5;
          const mz = (az + bz) * 0.5;
          const len = Math.hypot(bx - ax, bz - az);
          const overWater = map.water.length > 0 && pointInWater(mx, mz, map.water);
          const score = len + (overWater ? 400 : 0);
          if (!bestMid || score > bestMid.len) {
            const ux = (bx - ax) / Math.max(0.01, len);
            const uz = (bz - az) / Math.max(0.01, len);
            const my = br.py ? (br.py[i] + br.py[i + 1]) * 0.5 : br.yOffset;
            bestMid = { x: mx, z: mz, y: my, ux, uz, width: br.width, len: score };
          }
        }
      }

      if (!bestMid) continue;
      const tower = new THREE.Group();
      tower.position.set(bestMid.x, 0, bestMid.z);
      tower.rotation.y = Math.atan2(bestMid.ux, bestMid.uz);

      const H = tgt.towerHeight;
      const spread = bestMid.width * 0.62 + 2.2;
      // Diamond/shuttle Chongqing twin-leg cable-stayed pylon
      const makeLeg = (side: number, lower: boolean) => {
        const y0 = lower ? -2.5 : H * 0.48;
        const y1 = lower ? H * 0.48 : H;
        const x0 = lower ? spread * 0.65 * side : spread * side;
        const x1 = lower ? spread * side : 0.7 * side;
        const segLen = Math.hypot(x1 - x0, y1 - y0);
        const geo = new THREE.BoxGeometry(2.4, segLen, 2.8);
        const mesh = new THREE.Mesh(geo, towerMat);
        mesh.position.set((x0 + x1) * 0.5, (y0 + y1) * 0.5, 0);
        mesh.rotation.z = Math.atan2(-(x1 - x0), y1 - y0);
        disposables.push(geo);
        return mesh;
      };
      tower.add(makeLeg(-1, true), makeLeg(1, true), makeLeg(-1, false), makeLeg(1, false));

      // Crossbeams
      for (const cy of [bestMid.y - 0.6, H * 0.48, H * 0.86]) {
        const bw = cy < H * 0.6 ? spread * 2.1 : spread * 0.8;
        const cbGeo = new THREE.BoxGeometry(bw, 2.2, 2.6);
        const cb = new THREE.Mesh(cbGeo, towerMat);
        cb.position.set(0, cy, 0);
        tower.add(cb);
        disposables.push(cbGeo);
      }

      // Red aviation beacon tip
      const beaconGeo = new THREE.SphereGeometry(0.95, 8, 6);
      const beaconMat = new THREE.MeshBasicMaterial({ color: 0xff2b20 });
      const beacon = new THREE.Mesh(beaconGeo, beaconMat);
      beacon.position.set(0, H + 1.5, 0);
      tower.add(beacon);
      disposables.push(beaconGeo, beaconMat);

      group.add(tower);

      // Fan of stay cables descending smoothly down both sides of deck
      const anchorYs = [H * 0.9, H * 0.82, H * 0.74, H * 0.66, H * 0.58];
      for (const dir of [-1, 1]) {
        for (let ci = 0; ci < anchorYs.length; ci++) {
          const ay = anchorYs[ci];
          const reach = 26 + ci * 22;
          for (const side of [-1, 1]) {
            const sideOff = bestMid.width * 0.52 * side;
            const deckX = bestMid.x + bestMid.ux * reach * dir - bestMid.uz * sideOff;
            const deckZ = bestMid.z + bestMid.uz * reach * dir + bestMid.ux * sideOff;
            cablePts.push(bestMid.x, ay, bestMid.z, deckX, bestMid.y + 0.5, deckZ);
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

    return towerMat;
  };
  const bridgeTowerMat = buildIconicBridgeTowers();

  // 6. 57 REAL TUNNELS -> Hollow U-profile Tunnel Chains (connectDist < 6m) + Open Portals
  const tunnelCeilingLightMat = new THREE.MeshBasicMaterial({ color: 0xffa642 });
  disposables.push(tunnelCeilingLightMat);
  const buildTunnels = () => {
    const tunnelNetwork = buildTunnelChains(map.roads, 6.0);
    if (tunnelNetwork.roads.length === 0) return;

    const wallPos: number[] = [];
    const wallNorm: number[] = [];
    const wallUv: number[] = [];
    const roofPos: number[] = [];
    const roofNorm: number[] = [];
    const roofUv: number[] = [];
    const amberStripPos: number[] = [];
    const amberStripNorm: number[] = [];
    const amberStripUv: number[] = [];
    const lightPositions: Array<{ x: number; y: number; z: number; yaw: number; len: number }> = [];

    const y0 = 0.0;
    const y1 = TUNNEL_INNER_HEIGHT; // 7.8m (>= 7.2m clear height for buses & chase camera)
    const wallThick = 0.72;
    const roofThick = 0.75;

    for (const tr of tunnelNetwork.roads) {
      const hw = getTunnelInnerHalfWidth(tr); // >= roadHalfWidth + 1.2m
      const outerHw = hw + wallThick;

      for (let i = 0; i < tr.p.length - 1; i++) {
        const [ax, az] = tr.p[i];
        const [bx, bz] = tr.p[i + 1];
        const dx = bx - ax;
        const dz = bz - az;
        const len = Math.hypot(dx, dz);
        if (len < 1.2) continue;
        const ux = dx / len;
        const uz = dz / len;
        const pxIn = -uz * hw;
        const pzIn = ux * hw;
        const pxOut = -uz * outerHw;
        const pzOut = ux * outerHw;
        const yaw = Math.atan2(ux, uz);
        const uScale = Math.max(0.4, len / 12);

        // Inner Left Wall + Outer Left Wall (solid hollow thickness, never flat black box)
        pushQuadBothSides(
          wallPos, wallNorm, wallUv,
          ax - pxIn, y0, az - pzIn,
          bx - pxIn, y0, bz - pzIn,
          bx - pxIn, y1, bz - pzIn,
          ax - pxIn, y1, az - pzIn,
          uScale
        );
        pushQuadBothSides(
          wallPos, wallNorm, wallUv,
          ax - pxOut, y0, az - pzOut,
          bx - pxOut, y0, bz - pzOut,
          bx - pxOut, y1 + roofThick, bz - pzOut,
          ax - pxOut, y1 + roofThick, az - pzOut,
          uScale
        );

        // Inner Right Wall + Outer Right Wall
        pushQuadBothSides(
          wallPos, wallNorm, wallUv,
          ax + pxIn, y0, az + pzIn,
          bx + pxIn, y0, bz + pzIn,
          bx + pxIn, y1, bz + pzIn,
          ax + pxIn, y1, az + pzIn,
          uScale
        );
        pushQuadBothSides(
          wallPos, wallNorm, wallUv,
          ax + pxOut, y0, az + pzOut,
          bx + pxOut, y0, bz + pzOut,
          bx + pxOut, y1 + roofThick, bz + pzOut,
          ax + pxOut, y1 + roofThick, az + pzOut,
          uScale
        );

        // Amber-yellow reflective crash guide strips near floor (y = 0.24..0.46m)
        const sOff = hw - 0.04;
        const spx = -uz * sOff;
        const spz = ux * sOff;
        for (const side of [-1, 1]) {
          pushQuadBothSides(
            amberStripPos, amberStripNorm, amberStripUv,
            ax + spx * side, 0.24, az + spz * side,
            bx + spx * side, 0.24, bz + spz * side,
            bx + spx * side, 0.46, bz + spz * side,
            ax + spx * side, 0.46, az + spz * side,
            uScale
          );
        }

        // Hollow Ceiling Slab (bottom at y1 facing down inside, top at y1 + roofThick facing up)
        const yRoofTop = y1 + roofThick;
        roofPos.push(
          // Outer top facing +Y
          ax - pxOut, yRoofTop, az - pzOut,
          ax + pxOut, yRoofTop, az + pzOut,
          bx + pxOut, yRoofTop, bz + pzOut,
          ax - pxOut, yRoofTop, az - pzOut,
          bx + pxOut, yRoofTop, bz + pzOut,
          bx - pxOut, yRoofTop, bz - pzOut,
          // Inner ceiling facing -Y inside tunnel
          ax - pxIn, y1, az - pzIn,
          bx + pxIn, y1, bz + pzIn,
          ax + pxIn, y1, az + pzIn,
          ax - pxIn, y1, az - pzIn,
          bx - pxIn, y1, bz - pzIn,
          bx + pxIn, y1, bz + pzIn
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
            x: ax + dx * t,
            y: y1 - 0.12,
            z: az + dz * t,
            yaw,
            len: Math.min(6.5, (len / steps) * 0.52),
          });
        }
      }
    }

    // Hollow Portal Frames STRICTLY at exposed chain ends (NO transverse blocking walls!)
    const wallTex = createTunnelWallTexture(maxAniso);
    const hazardTex = createHazardStripeTexture(maxAniso);
    const portalConcreteMat = new THREE.MeshStandardMaterial({
      color: 0xa4acb8,
      roughness: 0.85,
      metalness: 0.08,
    });
    const pillarBaseHazardMat = new THREE.MeshStandardMaterial({
      map: hazardTex,
      roughness: 0.72,
      metalness: 0.05,
    });
    const pillarUpperGeo = new THREE.BoxGeometry(1.18, 7.1, 1.6);
    const pillarBaseGeo = new THREE.BoxGeometry(1.22, 2.4, 1.62);
    const signTexCache = new Map<string, THREE.CanvasTexture>();
    const placedSignCoords: Vec2Tuple[] = [];
    disposables.push(wallTex, hazardTex, portalConcreteMat, pillarBaseHazardMat, pillarUpperGeo, pillarBaseGeo);

    for (const portal of tunnelNetwork.portals) {
      const hw = portal.halfWidth;
      const portalGroup = new THREE.Group();
      portalGroup.position.set(portal.x, 0, portal.z);
      portalGroup.rotation.y = portal.yaw;

      // Left & Right hollow portal pillars (center 100% open & unobstructed!)
      const pillarOffset = hw + 0.58;
      for (const side of [-1, 1]) {
        const baseMesh = new THREE.Mesh(pillarBaseGeo, pillarBaseHazardMat);
        baseMesh.position.set(side * pillarOffset, 1.2, 0);
        portalGroup.add(baseMesh);

        const upperMesh = new THREE.Mesh(pillarUpperGeo, portalConcreteMat);
        upperMesh.position.set(side * pillarOffset, 2.4 + 3.55, 0);
        portalGroup.add(upperMesh);
      }

      // Upper portal crossbeam spanning y=6.9m..9.4m (leaves >= 6.9..7.8m completely open below!)
      const beamW = hw * 2 + 2.35;
      const beamGeo = new THREE.BoxGeometry(beamW, 2.5, 1.65);
      const beamMesh = new THREE.Mesh(beamGeo, portalConcreteMat);
      beamMesh.position.set(0, 8.15, 0);
      portalGroup.add(beamMesh);
      disposables.push(beamGeo);

      // High-contrast green/blue nameplate sign ("隧道名" + "限高 4.5m") on every exposed bore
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
        signMesh.position.set(0, 8.2, 0.88);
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
    if (bridgeTowerMat) {
      bridgeTowerMat.emissiveIntensity = mode === 'night' ? 0.52 : mode === 'dusk' ? 0.28 : 0.04;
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
