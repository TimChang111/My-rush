import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import * as THREE from 'three';
import {
  addStaticObstaclesToGrid,
  buildBuildingSpatialGrid,
  createInitialCarState,
  findSpawnTransform,
  isPointInsideAnyBuilding,
  stepCarPhysics,
  teleportCarToPreset,
} from './carPhysics';
import {
  buildCityDetailsPlan,
  buildParkedCarCollisionPolygons,
  COM_MECH_FLOOR_INTERVAL_METERS,
  ensureClockwiseXZ,
  FACADE_FLOOR_HEIGHT,
  FACADE_TILE_METERS,
  findJiefangbeiMonumentAnchor,
  PARKING_BAY_LENGTH,
  PARKING_BAY_WIDTH,
  RETAIL_GROUND_FLOOR_HEIGHT,
  SHOP_SIGN_H_SLOTS,
  SHOP_SIGN_V_SLOTS,
} from './cityDetails';
import { closestPointOnSeg2D, pointInRing2D, pointInWater } from './geoHelpers';
import { parseAndNormalizeMapData } from './mapLoader';
import {
  buildRoadDetailsPlan,
  hasValidChineseSignText,
  isPointInTunnelExclusionZone,
} from './roadDetails';
import { applyBuildingTunnelClearance, TUNNEL_BUILDING_BASE_Y } from './tunnelChains';
import { CityMapData, NormalizedBuilding } from './types';
import {
  buildCategorizedBuildingGeometries,
  buildJiefangbeiMonument,
  JIEFANGBEI_MONUMENT_SPEC,
} from './worldBuilder';

let cachedChongqingV2: CityMapData | null = null;
function loadChongqingV2Map(): CityMapData {
  if (cachedChongqingV2) return cachedChongqingV2;
  const filePath = path.resolve(process.cwd(), 'public', 'map_data_v2.json');
  const raw = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
  const map = parseAndNormalizeMapData(raw);
  applyBuildingTunnelClearance(map.buildings, map.roads);
  cachedChongqingV2 = map;
  return map;
}

function makeSyntheticBoxBuilding(
  cx: number,
  cz: number,
  width: number,
  depth: number,
  height: number,
  category: NormalizedBuilding['category'],
  angleRad = 0,
  overrides: Partial<NormalizedBuilding> = {}
): NormalizedBuilding {
  const hw = width * 0.5;
  const hd = depth * 0.5;
  const cos = Math.cos(angleRad);
  const sin = Math.sin(angleRad);
  const local: Array<[number, number]> = [
    [-hw, -hd],
    [hw, -hd],
    [hw, hd],
    [-hw, hd],
  ];
  const p: Array<[number, number]> = local.map(([lx, lz]) => [
    cx + lx * cos - lz * sin,
    cz + lx * sin + lz * cos,
  ]);
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const [x, z] of p) {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
  }
  return {
    p,
    height,
    category,
    tunnelClearance: 'none',
    baseY: 0,
    minX,
    maxX,
    minZ,
    maxZ,
    cx,
    cz,
    area: width * depth,
    ...overrides,
  };
}

test('v1.1.0 architectural facade UVs strictly enforce 16m x 16m (3.2m/floor) real-world scale on axis-aligned, diagonal, short, and 250m towers', () => {
  assert.equal(FACADE_TILE_METERS, 16.0);
  assert.equal(FACADE_FLOOR_HEIGHT, 3.2);
  assert.equal(RETAIL_GROUND_FLOOR_HEIGHT, 4.2);
  assert.ok(Math.abs(COM_MECH_FLOOR_INTERVAL_METERS - 38.4) < 1e-9);

  // Diagonal 45-deg residential building (24m x 12m, h=32m -> 10 floors -> V span = 2.0, U span = 1.5 & 0.75)
  const diagRes = makeSyntheticBoxBuilding(0, 0, 24, 12, 32, 'res', Math.PI / 4);
  // 250m skyscraper commercial tower (32m x 20m -> mechanical louver bands every 38.4m)
  const tallCom = makeSyntheticBoxBuilding(100, 0, 32, 20, 250, 'com', 0.35);
  // Ground-anchored retail building (h=24m -> 0..4.2m retGround + 4.2..24m upper ret)
  const groundRet = makeSyntheticBoxBuilding(200, 0, 20, 16, 24, 'ret', 0);
  // Elevated tunnel-through retail building (baseY=7.6m -> MUST NOT emit retGround!)
  const elevatedRet = makeSyntheticBoxBuilding(300, 0, 20, 16, 28, 'ret', 0, {
    tunnelClearance: 'elevated',
    baseY: TUNNEL_BUILDING_BASE_Y,
  });

  const bundle = buildCategorizedBuildingGeometries([diagRes, tallCom, groundRet, elevatedRet]);
  assert.equal(bundle.stats.elevatedTunnelBuildingCount, 1);
  assert.equal(bundle.stats.elevatedWithRetGroundCount, 0);

  // Verify exact real-world meter UV scaling on every quad of the diagonal residential building
  const resGeo = bundle.wallBuckets.res;
  assert.ok(resGeo, 'res wall bucket should be generated');
  const pos = resGeo.attributes.position;
  const uv = resGeo.attributes.uv;
  assert.equal(pos.count, 4 * 6, '4 walls * 6 vertices');
  for (let q = 0; q < 4; q++) {
    const base = q * 6;
    const x0 = pos.getX(base);
    const y0 = pos.getY(base);
    const z0 = pos.getZ(base);
    const yTop = pos.getY(base + 1);
    const x1 = pos.getX(base + 2);
    const z1 = pos.getZ(base + 2);

    const edgeLen = Math.hypot(x1 - x0, z1 - z0);
    const wallH = yTop - y0;
    const uSpan = Math.abs(uv.getX(base + 2) - uv.getX(base));
    const vSpan = Math.abs(uv.getY(base + 1) - uv.getY(base));

    assert.ok(
      Math.abs(uSpan - edgeLen / 16.0) < 1e-4,
      `Diagonal wall U span ${uSpan} must strictly equal edgeLen/16 (${edgeLen / 16.0})`
    );
    assert.ok(
      Math.abs(vSpan - wallH / 16.0) < 1e-4,
      `Wall V span ${vSpan} must strictly equal height/16 (${wallH / 16.0})`
    );
  }

  // Tall 250m com tower MUST emit dark mechanical refuge louver bands every 12 floors (38.4m)
  const comMechGeo = bundle.wallBuckets.comMech;
  assert.ok(comMechGeo && comMechGeo.attributes.position.count >= 4 * 6 * 5, '250m tower should emit multiple 12-floor mechanical louver bands');

  // retGround MUST ONLY belong to groundRet (x ~ 200) and strictly span y in [0, 4.2]
  const retGroundGeo = bundle.wallBuckets.retGround;
  assert.ok(retGroundGeo, 'ground-level retail building should emit retGround storefront');
  const rgPos = retGroundGeo.attributes.position;
  for (let i = 0; i < rgPos.count; i++) {
    const x = rgPos.getX(i);
    const y = rgPos.getY(i);
    assert.ok(x < 240, `elevated tunnel-through building at x=300 must NEVER emit retGround (found x=${x})`);
    assert.ok(y >= -1e-4 && y <= RETAIL_GROUND_FLOOR_HEIGHT + 1e-4, `retGround y=${y} must stay in [0, 4.2]`);
  }

  // Parapets and rooftop props must be generated
  assert.ok(bundle.parapetsGeo && bundle.parapetsGeo.attributes.position.count > 0, 'roof parapets generated');
  assert.ok(bundle.rooftopPenthouses.length > 0, 'rooftop penthouses generated');
});

test('v1.1.0 full Chongqing map preserves all 67 elevated tunnel-through buildings without floating storefronts or shop signs', () => {
  const map = loadChongqingV2Map();
  const roadDetails = buildRoadDetailsPlan(map);
  const cityDetails = buildCityDetailsPlan(map, roadDetails);
  const elevatedBuildings = map.buildings.filter((b) => b.tunnelClearance === 'elevated');
  assert.equal(elevatedBuildings.length, 67, 'All 67 elevated tunnel-through buildings must be preserved');

  for (const eb of elevatedBuildings) {
    assert.ok((eb.baseY ?? 0) >= TUNNEL_BUILDING_BASE_Y - 1e-6, `Elevated building baseY=${eb.baseY} must be >= 7.6m`);
  }

  const bundle = buildCategorizedBuildingGeometries(map.buildings);
  assert.equal(bundle.stats.elevatedWithRetGroundCount, 0, 'ZERO elevated buildings may receive ground-floor retail storefronts');
  assert.equal(
    cityDetails.stats.elevatedTunnelBuildingsSkipped,
    67,
    'Shop sign planner must skip all 67 elevated tunnel-through buildings'
  );

  // Verify ZERO shop signs reference any elevated or portal-removed building
  const elevatedIdxSet = new Set<number>();
  map.buildings.forEach((b, idx) => {
    if (b.tunnelClearance !== 'none') elevatedIdxSet.add(idx);
  });
  for (const sign of cityDetails.shopSigns) {
    assert.ok(
      !elevatedIdxSet.has(sign.buildingIdx),
      `Shop sign on buildingIdx=${sign.buildingIdx} must NEVER attach to elevated/portal_removed building`
    );
  }
});

test('v1.1.2 real Chinese 1F commercial lintel shop signs enforce y in [3.05, 4.15]m, width <= wallLength - 0.8m (zero overhang), exclude pure residential alleys (b29), and fill Youth/Bayi/Wusi/Beiqu blanks', () => {
  const map = loadChongqingV2Map();
  const roadDetails = buildRoadDetailsPlan(map);
  const cityDetails = buildCityDetailsPlan(map, roadDetails);

  // Every single atlas slot must carry real, legible Chinese text (ZERO blank color blocks)
  assert.equal(SHOP_SIGN_H_SLOTS.length, 20);
  assert.equal(SHOP_SIGN_V_SLOTS.length, 24);
  for (const slot of [...SHOP_SIGN_H_SLOTS, ...SHOP_SIGN_V_SLOTS]) {
    assert.ok(hasValidChineseSignText(slot.text), `Atlas slot ${slot.id} must have valid Chinese text, got "${slot.text}"`);
  }

  // Must mount abundant real wall-attached 1F commercial lintel Chinese shop signs across Chongqing streets
  assert.ok(cityDetails.shopSigns.length >= 1000, `Expected >= 1000 real Chinese shop signs, got ${cityDetails.shopSigns.length}`);
  assert.ok(cityDetails.stats.horizontalShopSigns >= 900, `Expected >= 900 1F horizontal shop signs, got ${cityDetails.stats.horizontalShopSigns}`);
  assert.ok(cityDetails.stats.verticalShopSigns >= 50);

  // Pure residential alley tower on 江家巷 (bIdx=29) must have ZERO shop signs over its residential windows
  assert.equal(
    cityDetails.shopSigns.filter((s) => s.buildingIdx === 29).length,
    0,
    'Pure residential alley building b29 on 江家巷 must receive ZERO commercial shop signs'
  );

  // Key commercial blank corridors must now be vividly populated (Youth Rd b9/b22, Bayi Rd b12, Wusi Rd b19, Beiqu Rd b196)
  assert.ok(cityDetails.shopSigns.filter((s) => s.buildingIdx === 9).length >= 12, '重庆时代广场 (Youth Rd right side) must be richly populated');
  assert.ok(cityDetails.shopSigns.filter((s) => s.buildingIdx === 12).length >= 14, '重庆大都会广场 (Bayi Rd) must be richly populated');
  assert.ok(cityDetails.shopSigns.filter((s) => s.buildingIdx === 22).length >= 10, '英利国际购物中心 (Youth/Minquan Rd) must be populated');
  assert.ok(cityDetails.shopSigns.filter((s) => s.buildingIdx === 19).length >= 4, '五四路 commercial building b19 must be populated');
  assert.ok(cityDetails.shopSigns.filter((s) => s.buildingIdx === 196).length >= 2, '北区路 commercial building b196 must be populated');

  const groundRoads = map.roads.filter((r) => !r.isBridge && !r.isRamp);
  const bridgeRoads = map.roads.filter((r) => r.isBridge || r.isRamp);

  for (const s of cityDetails.shopSigns) {
    const slot = s.kind === 'horizontal' ? SHOP_SIGN_H_SLOTS[s.slotIndex] : SHOP_SIGN_V_SLOTS[s.slotIndex];
    assert.ok(slot && hasValidChineseSignText(slot.text), `Sign slotIndex=${s.slotIndex} must map to valid Chinese slot`);
    if (s.kind === 'horizontal') {
      assert.ok(
        s.bottomY >= 3.05 - 1e-4 && s.topY <= 4.15 + 1e-4,
        `1F lintel horizontal sign Y [${s.bottomY.toFixed(3)}, ${s.topY.toFixed(3)}] must stay strictly in [3.05, 4.15]m`
      );
      assert.ok(
        s.width >= 4.8 - 1e-3 && s.width <= 8.5 + 1e-3,
        `1F lintel sign width ${s.width.toFixed(2)}m must stay in [4.8, 8.5]m`
      );
      assert.ok(
        s.height >= 1.0 - 1e-3 && s.height <= 1.12 + 1e-3,
        `1F lintel sign height ${s.height.toFixed(2)}m must stay in [1.00, 1.12]m`
      );

      // STRICT ZERO OVERHANG: verify sign width <= wallLength - 0.80m and >= 0.40m inset on BOTH ends
      const b = map.buildings[s.buildingIdx];
      const poly = ensureClockwiseXZ(b.p);
      let bestE = -1;
      let bestDistSq = Infinity;
      for (let ei = 0; ei < poly.length; ei++) {
        const [ax, az] = poly[ei];
        const [bx, bz] = poly[(ei + 1) % poly.length];
        const dSq = closestPointOnSeg2D(s.x, s.z, ax, az, bx, bz).distSq;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestE = ei;
        }
      }
      const [eax, eaz] = poly[bestE];
      const [ebx, ebz] = poly[(bestE + 1) % poly.length];
      const edgeLen = Math.hypot(ebx - eax, ebz - eaz);
      const wx = s.x - s.outNx * 0.08;
      const wz = s.z - s.outNz * 0.08;
      const along = ((wx - eax) * (ebx - eax) + (wz - eaz) * (ebz - eaz)) / edgeLen;
      assert.ok(
        s.width <= edgeLen - 0.8 + 1e-3,
        `Horizontal sign "${s.text}" on b${s.buildingIdx} width=${s.width.toFixed(2)}m exceeds edgeLen-0.8 (${(edgeLen - 0.8).toFixed(2)}m)`
      );
      assert.ok(
        along - s.width * 0.5 >= 0.4 - 1e-3 && along + s.width * 0.5 <= edgeLen - 0.4 + 1e-3,
        `Horizontal sign "${s.text}" on b${s.buildingIdx} encroaches within 0.40m of wall corner`
      );
    } else {
      assert.ok(s.bottomY >= 3.05 && s.topY <= 5.65, `Vertical blade sign Y [${s.bottomY}, ${s.topY}] must stay strictly in [3.05, 5.65]m`);
    }
    assert.ok(!pointInWater(s.x, s.z, map.water), 'Shop sign must never sit over river water');
    assert.ok(!isPointInTunnelExclusionZone(map, s.x, s.z), 'Shop sign must never appear inside tu:1 tunnels');

    // Outer tip must never protrude into any ground road lane
    const tipDist = s.kind === 'vertical' ? s.width + 0.16 : 0.22;
    const tipX = s.x + s.outNx * tipDist;
    const tipZ = s.z + s.outNz * tipDist;
    for (const r of groundRoads) {
      const hw = r.width * 0.5;
      const hwSq = hw * hw;
      for (let i = 0; i < r.p.length - 1; i++) {
        const [ax, az] = r.p[i];
        const [bx, bz] = r.p[i + 1];
        if (
          tipX < Math.min(ax, bx) - hw ||
          tipX > Math.max(ax, bx) + hw ||
          tipZ < Math.min(az, bz) - hw ||
          tipZ > Math.max(az, bz) + hw
        ) continue;
        assert.ok(
          closestPointOnSeg2D(tipX, tipZ, ax, az, bx, bz).distSq >= hwSq - 1e-3,
          `Shop sign tip (${tipX.toFixed(1)}, ${tipZ.toFixed(1)}) must never protrude into carriageway of road "${r.n}"`
        );
      }
    }

    // Must never sit inside elevated b:1 bridge deck envelope
    for (const br of bridgeRoads) {
      const hw = br.width * 0.5 + 0.8;
      const hwSq = hw * hw;
      for (let i = 0; i < br.p.length - 1; i++) {
        const [ax, az] = br.p[i];
        const [bx, bz] = br.p[i + 1];
        if (
          s.x < Math.min(ax, bx) - hw ||
          s.x > Math.max(ax, bx) + hw ||
          s.z < Math.min(az, bz) - hw ||
          s.z > Math.max(az, bz) + hw
        ) continue;
        assert.ok(
          closestPointOnSeg2D(s.x, s.z, ax, az, bx, bz).distSq >= hwSq - 1e-3,
          `Shop sign must never sit inside elevated bridge "${br.n}"`
        );
      }
    }
  }

  // Verify >= 75% coverage across qualifying ground-level COMMERCIAL street-facing building walls (<22m, edge >= 5.65m)
  const openGroundRoads = map.roads.filter((r) => !r.isBridge && !r.isTunnel && !r.isRamp);
  const horizByB = new Map<number, typeof cityDetails.shopSigns>();
  for (const s of cityDetails.shopSigns) {
    if (s.kind !== 'horizontal') continue;
    const arr = horizByB.get(s.buildingIdx) ?? [];
    arr.push(s);
    horizByB.set(s.buildingIdx, arr);
  }
  let qualComEdges = 0;
  let coveredComEdges = 0;
  for (let bi = 0; bi < map.buildings.length; bi++) {
    const b = map.buildings[bi];
    if (
      b.p.length < 3 ||
      b.tunnelClearance !== 'none' ||
      (b.baseY ?? 0) > 0.5 ||
      b.isFloatingSkybridge ||
      b.isRafflesTower ||
      b.isGrandTheatre ||
      b.height < 4.6 ||
      b.category === 'res'
    ) {
      continue;
    }
    const poly = ensureClockwiseXZ(b.p);
    const bSigns = horizByB.get(bi) ?? [];
    for (let i = 0; i < poly.length; i++) {
      const [ax, az] = poly[i];
      const [bx, bz] = poly[(i + 1) % poly.length];
      const elen = Math.hypot(bx - ax, bz - az);
      if (elen < 5.65) continue;
      const mx = (ax + bx) * 0.5;
      const mz = (az + bz) * 0.5;
      const nx = (bz - az) / elen;
      const nz = -(bx - ax) / elen;
      let bestD = Infinity;
      let bestRx = 0;
      let bestRz = 0;
      for (const r of openGroundRoads) {
        for (let j = 0; j < r.p.length - 1; j++) {
          const cp = closestPointOnSeg2D(mx, mz, r.p[j][0], r.p[j][1], r.p[j + 1][0], r.p[j + 1][1]);
          if (cp.distSq < bestD * bestD) {
            bestD = Math.sqrt(cp.distSq);
            bestRx = cp.x;
            bestRz = cp.z;
          }
        }
      }
      if (bestD < 22 && ((bestRx - mx) * nx + (bestRz - mz) * nz) / Math.max(0.01, bestD) > 0.42) {
        qualComEdges++;
        if (bSigns.some((s) => Math.sqrt(closestPointOnSeg2D(s.x, s.z, ax, az, bx, bz).distSq) < 1.2)) {
          coveredComEdges++;
        }
      }
    }
  }
  const comCoverageRatio = coveredComEdges / Math.max(1, qualComEdges);
  assert.ok(
    comCoverageRatio >= 0.75,
    `Expected >= 75% 1F shop sign coverage on ground commercial street-facing walls, got ${(comCoverageRatio * 100).toFixed(1)}% (${coveredComEdges}/${qualComEdges})`
  );

  // Curated core landmark plaques: no ghost floating plaque over portal_removed building 752
  assert.ok(
    cityDetails.landmarkPlaques.length >= 5 && cityDetails.landmarkPlaques.length <= 10,
    `Expected 5..10 curated core landmark plaques (converged from 216), got ${cityDetails.landmarkPlaques.length}`
  );
  assert.equal(
    cityDetails.landmarkPlaques.some((p) => p.id === 'lm-hongyadong'),
    false,
    'Floating ghost plaque lm-hongyadong over portal_removed building must be removed'
  );
  const plaqueLabels = cityDetails.landmarkPlaques.map((p) => p.label);
  assert.ok(plaqueLabels.some((l) => l.includes('解放碑')), 'Core plaques must include 解放碑');
  assert.ok(plaqueLabels.some((l) => l.includes('來福士')), 'Core plaques must include 來福士');
  assert.ok(plaqueLabels.some((l) => l.includes('大劇院')), 'Core plaques must include 大劇院');
});

test('v1.1.0 three iconic Chongqing landmarks (Raffles Crystal, Grand Theatre, Jiefangbei Monument) resolve cleanly', () => {
  const map = loadChongqingV2Map();
  const rafflesTowers = map.buildings.filter((b) => b.isRafflesTower);
  const crystalBridge = map.buildings.find((b) => b.isFloatingSkybridge);
  const grandTheatre = map.buildings.find((b) => b.isGrandTheatre);
  const jiefangbei = findJiefangbeiMonumentAnchor(map);

  assert.ok(rafflesTowers.length >= 8, `Expected >= 8 Raffles towers/podium, got ${rafflesTowers.length}`);
  assert.ok(crystalBridge && crystalBridge.p.length >= 20, 'Raffles curved Crystal Skybridge polygon must exist');
  assert.ok(rafflesTowers.some((b) => b.name?.startsWith('T3N')), 'Raffles T3N tower present for sky-connector');
  assert.ok(rafflesTowers.some((b) => b.name?.startsWith('T3S')), 'Raffles T3S tower present for sky-connector');
  assert.ok(rafflesTowers.some((b) => b.name?.startsWith('T4N')), 'Raffles T4N tower present for sky-connector');
  assert.ok(rafflesTowers.some((b) => b.name?.startsWith('T4S')), 'Raffles T4S tower present for sky-connector');
  assert.ok(grandTheatre, 'Chongqing Grand Theatre building must exist at Jiangbeizui');
  assert.ok(jiefangbei && Math.hypot(jiefangbei.x, jiefangbei.z) < 20, 'Jiefangbei Monument anchor must resolve at center square');

  const bundle = buildCategorizedBuildingGeometries(map.buildings);
  assert.ok(bundle.wallBuckets.raffles, 'Raffles silver-blue glass tower bucket built');
  assert.ok(bundle.wallBuckets.theatre, 'Grand Theatre faceted cyan-gray glass bucket built');
  // Rooftop props must stay inside the map & non-zero across Chongqing skyline
  assert.ok(bundle.rooftopPenthouses.length >= 200);
  assert.ok(bundle.rooftopWaterTanks.length >= 100);
  assert.ok(bundle.rooftopHvacUnits.length >= 200);
});

test('v1.1.2 urban streetlamps cover full Nanbin Road riverside promenade (~38m spacing) and stand cleanly on outer sidewalks with zero lane/crosswalk/tunnel violations', () => {
  const map = loadChongqingV2Map();
  const roadDetails = buildRoadDetailsPlan(map);
  const cityDetails = buildCityDetailsPlan(map, roadDetails);

  assert.ok(cityDetails.streetLamps.length >= 600, `Expected >= 600 urban streetlamps, got ${cityDetails.streetLamps.length}`);
  // Confirm Nanbin Road riverfront promenade (R313) & inland curb (R159/R512) are continuously illuminated
  const nanbinLamps = cityDetails.streetLamps.filter((l) => map.roads[l.roadIdx]?.n?.includes('南滨路'));
  const nanbinRiverPromenadeLamps = nanbinLamps.filter((l) => l.roadIdx === 313);
  assert.ok(
    nanbinRiverPromenadeLamps.length >= 28,
    `Expected >= 28 continuous riverside promenade lamps along R313 Nanbin Rd, got ${nanbinRiverPromenadeLamps.length}`
  );
  assert.ok(
    nanbinLamps.length >= 55,
    `Expected >= 55 total Nanbin Rd streetlamps (riverside + inland), got ${nanbinLamps.length}`
  );
  const nanbinLampsNear3 = cityDetails.streetLamps.filter(
    (l) => Math.hypot(l.x - 1324.5, l.z - 843.1) < 300
  );
  assert.ok(
    nanbinLampsNear3.length >= 15,
    `Expected >= 15 riverside streetlamps near [3] on Nanbin Rd, got ${nanbinLampsNear3.length}`
  );

  const groundRoads = map.roads.filter((r) => !r.isBridge && !r.isRamp);

  for (const lamp of cityDetails.streetLamps) {
    assert.ok(lamp.curbOffset >= 0.8 && lamp.curbOffset <= 1.2, `Lamp curbOffset=${lamp.curbOffset} must lie in [0.8, 1.2]m`);
    assert.ok(!pointInWater(lamp.x, lamp.z, map.water), 'Streetlamp must never stand in river water');
    assert.ok(!isPointInTunnelExclusionZone(map, lamp.x, lamp.z), 'Streetlamp must never stand inside a tunnel');

    // Never inside any crosswalk or stop-line group
    for (const cg of roadDetails.crosswalkGroups) {
      assert.ok(
        Math.hypot(lamp.x - cg.x, lamp.z - cg.z) >= 7.0,
        `Streetlamp at (${lamp.x.toFixed(1)}, ${lamp.z.toFixed(1)}) poked into crosswalk zone`
      );
    }
    // Never inside any road carriageway
    for (const r of groundRoads) {
      const hw = r.width * 0.5 + 0.65;
      const hwSq = hw * hw;
      for (let i = 0; i < r.p.length - 1; i++) {
        const [ax, az] = r.p[i];
        const [bx, bz] = r.p[i + 1];
        if (
          lamp.x < Math.min(ax, bx) - hw ||
          lamp.x > Math.max(ax, bx) + hw ||
          lamp.z < Math.min(az, bz) - hw ||
          lamp.z > Math.max(az, bz) + hw
        ) continue;
        assert.ok(
          closestPointOnSeg2D(lamp.x, lamp.z, ax, az, bx, bz).distSq >= hwSq - 1e-3,
          `Streetlamp stood inside carriageway of road "${r.n}"`
        );
      }
    }
  }
});

test('v1.1.2 curbside white parking bays (2.1m x 5.2m) & neat 2..4-car rows (80..120 cars) strictly avoid ALL ground lane arrows, stop lines, crosswalks, bus shelters & intersections', () => {
  const map = loadChongqingV2Map();
  const roadDetails = buildRoadDetailsPlan(map);
  const cityDetails = buildCityDetailsPlan(map, roadDetails);

  // 1. Curbside parked car count within requested 80..120 budget, matching 1:1 with white 2.1m x 5.2m bays
  assert.ok(
    cityDetails.parkedCars.length >= 80 && cityDetails.parkedCars.length <= 120,
    `Expected 80..120 parked cars, got ${cityDetails.parkedCars.length}`
  );
  assert.equal(cityDetails.parkingBays.length, cityDetails.parkedCars.length);
  assert.ok(cityDetails.stats.parkingGroupCount >= 25, `Expected >= 25 grouped parking rows, got ${cityDetails.stats.parkingGroupCount}`);
  assert.ok(cityDetails.stats.parkedTaxiCount >= 12, 'Should include authentic Chongqing yellow-teal taxis');
  assert.ok(cityDetails.parkedCars.filter((c) => c.isSuv).length >= 15, 'Should include SUV body silhouettes');

  // Verify every single bay group has strictly 2..4 consecutive cars (zero lonely 1-car stubs!)
  const byGroup = new Map<number, number>();
  for (const bay of cityDetails.parkingBays) {
    assert.equal(bay.width, PARKING_BAY_WIDTH);
    assert.equal(bay.length, PARKING_BAY_LENGTH);
    byGroup.set(bay.groupId, (byGroup.get(bay.groupId) ?? 0) + 1);
  }
  for (const [gid, count] of byGroup) {
    assert.ok(count >= 2 && count <= 4, `Parking bay group #${gid} has ${count} cars, expected 2..4`);
  }

  // Verify visibly populated requested Chongqing corridors
  const countByName = (kw: string) =>
    cityDetails.parkedCars.filter((pc) => map.roads[pc.roadIdx]?.n?.includes(kw)).length;
  assert.ok(countByName('青年路') >= 4, `Expected >= 4 parked cars on 青年路, got ${countByName('青年路')}`);
  assert.ok(countByName('五四路') >= 4, `Expected >= 4 parked cars on 五四路, got ${countByName('五四路')}`);
  assert.ok(countByName('八一路') >= 4, `Expected >= 4 parked cars on 八一路, got ${countByName('八一路')}`);
  assert.ok(countByName('北区路') >= 6, `Expected >= 6 parked cars on 北区路, got ${countByName('北区路')}`);
  assert.ok(countByName('南滨路') >= 6, `Expected >= 6 parked cars on 南滨路, got ${countByName('南滨路')}`);
  assert.ok(countByName('嘉陵江滨江路') >= 5, `Expected >= 5 parked cars on 嘉陵江滨江路, got ${countByName('嘉陵江滨江路')}`);
  assert.ok(countByName('江北城南大街') >= 2, `Expected >= 2 parked cars on 江北城南大街, got ${countByName('江北城南大街')}`);

  for (let idx = 0; idx < cityDetails.parkedCars.length; idx++) {
    const pc = cityDetails.parkedCars[idx];
    const bay = cityDetails.parkingBays[idx];
    // Vehicle must be completely centered inside its 2.1m x 5.2m white bay
    assert.ok(Math.hypot(pc.x - bay.x, pc.z - bay.z) < 1e-4);
    assert.ok(pc.width < bay.width && pc.length < bay.length);

    const ownerRoad = map.roads[pc.roadIdx];
    assert.ok(ownerRoad && !ownerRoad.isBridge && !ownerRoad.isTunnel && !ownerRoad.isRamp);
    const isCurbPocket = Boolean(
      ownerRoad.n &&
        ['南滨路', '嘉陵江滨江路', '北区路', '青年路', '五四路', '八一路', '邹容路'].some((k) =>
          ownerRoad.n.includes(k)
        )
    );
    assert.ok(
      ownerRoad.width >= 9.0 || (isCurbPocket && ownerRoad.width >= 7.0),
      `Parked car must be on eligible street >= 9.0m or curb-pocket corridor >= 7.0m (got ${ownerRoad.n} ${ownerRoad.width}m)`
    );
    assert.ok(!pointInWater(pc.x, pc.z, map.water));
    assert.ok(!isPointInTunnelExclusionZone(map, pc.x, pc.z));

    // STRICT ZERO OVERLAP WITH ANY GROUND WHITE LANE ARROW (↑/↰/↱)
    for (const arrow of roadDetails.laneArrows) {
      const dx = pc.x - arrow.x;
      const dz = pc.z - arrow.z;
      const d = Math.hypot(dx, dz);
      assert.ok(d >= 4.9, `Parked bay/car on "${ownerRoad.n}" came within ${d.toFixed(2)}m of ground lane arrow`);
      const along = Math.abs(dx * arrow.dirX + dz * arrow.dirZ);
      const lat = Math.abs(dx * -arrow.dirZ + dz * arrow.dirX);
      assert.ok(
        !(along < 6.8 && lat < 2.9),
        `Parked bay/car on "${ownerRoad.n}" overlapped lane arrow envelope (along=${along.toFixed(2)}, lat=${lat.toFixed(2)})`
      );
    }

    // Verify >= 10m exclusion from signals, crosswalks, stop lines, bus stops/shelters, and intersections
    for (const [sx, sz] of map.signals) {
      assert.ok(Math.hypot(pc.x - sx, pc.z - sz) >= 10.0 - 1e-3, 'Parked car too close to signal');
    }
    for (const cg of roadDetails.crosswalkGroups) {
      assert.ok(Math.hypot(pc.x - cg.x, pc.z - cg.z) >= 10.0 - 1e-3, 'Parked car too close to crosswalk');
      for (const sl of cg.stopLines) {
        assert.ok(Math.hypot(pc.x - sl.x, pc.z - sl.z) >= 8.0 - 1e-3, 'Parked car too close to stop line');
      }
    }
    for (const bs of map.busStops) {
      assert.ok(Math.hypot(pc.x - bs.x, pc.z - bs.z) >= 10.0 - 1e-3, 'Parked car too close to bus stop');
    }
    for (const inter of roadDetails.intersections) {
      assert.ok(Math.hypot(pc.x - inter.x, pc.z - inter.z) >= 10.0 - 1e-3, 'Parked car too close to intersection');
    }

    // Verify remaining net drivable lane width >= 5.5m (never blocking main carriageway)
    let minCenterDist = Infinity;
    for (let i = 0; i < ownerRoad.p.length - 1; i++) {
      const [ax, az] = ownerRoad.p[i];
      const [bx, bz] = ownerRoad.p[i + 1];
      const d = Math.sqrt(closestPointOnSeg2D(pc.x, pc.z, ax, az, bx, bz).distSq);
      if (d < minCenterDist) minCenterDist = d;
    }
    const innerFlankFromCenter = minCenterDist - pc.width * 0.5;
    const netClearLaneWidth = ownerRoad.width * 0.5 + innerFlankFromCenter;
    assert.ok(
      netClearLaneWidth >= 5.5,
      `Parked car on "${ownerRoad.n}" left only ${netClearLaneWidth.toFixed(2)}m clear carriageway (< 5.5m)`
    );
  }

  // 2. Wire parked car collision hulls into spatial grid & verify ground collision + bridge overhead exemption + clean spawns
  const grid = buildBuildingSpatialGrid(map.buildings);
  const parkedObstacles = buildParkedCarCollisionPolygons(cityDetails.parkedCars);
  assert.equal(parkedObstacles.length, cityDetails.parkedCars.length);
  addStaticObstaclesToGrid(grid, parkedObstacles);

  const sampleCar = cityDetails.parkedCars[0];
  assert.equal(
    isPointInsideAnyBuilding(grid, sampleCar.x, sampleCar.z, 0.2, 0.24),
    true,
    'Ground-level query inside parked car must register collision'
  );
  assert.equal(
    isPointInsideAnyBuilding(grid, sampleCar.x, sampleCar.z, 0.2, 3.2),
    false,
    'Elevated bridge query (y=3.2m) above parked car must pass freely without collision'
  );

  // Driving directly into a parked car on ground level triggers collision without clipping through
  const testState = createInitialCarState({
    x: sampleCar.x,
    y: 0.24,
    z: sampleCar.z,
    yaw: sampleCar.yaw,
    onBridge: false,
  });
  stepCarPhysics(
    testState,
    { throttle: false, brake: false, left: false, right: false, drift: false, boost: false },
    0.016,
    map,
    grid
  );
  assert.equal(testState.collided, true, 'Ground car overlapping static parked car must collide and separate');

  // Verify default spawn and all [1]..[5] + [7] teleport presets remain 100% clear of parked cars
  const spawn = findSpawnTransform(map, grid);
  assert.equal(isPointInsideAnyBuilding(grid, spawn.x, spawn.z, 0.9, spawn.y), false);
  for (const preset of [1, 2, 3, 4, 5, 7] as const) {
    const s = createInitialCarState(spawn);
    teleportCarToPreset(s, map, grid, preset);
    assert.equal(
      isPointInsideAnyBuilding(grid, s.x, s.z, 0.6, s.y),
      false,
      `Teleport preset [${preset}] must remain clear of static parked cars`
    );
  }

  // 3. Audit ALL 4 corners + center of every bus shelter against every surface road carriageway
  assert.ok(cityDetails.busShelters.length >= 60, `Expected >= 60 audited bus shelters, got ${cityDetails.busShelters.length}`);
  const surfaceRoads = map.roads.filter((r) => !r.isBridge && !r.isRamp);
  const shelterSamples: Array<[number, number]> = [
    [0, 0],
    [-0.8, -2.1],
    [0.8, -2.1],
    [-0.8, 2.1],
    [0.8, 2.1],
  ];
  for (const bs of cityDetails.busShelters) {
    const cos = Math.cos(bs.yaw);
    const sin = Math.sin(bs.yaw);
    for (const [lx, lz] of shelterSamples) {
      const wx = bs.x + lx * cos + lz * sin;
      const wz = bs.z - lx * sin + lz * cos;
      assert.ok(!pointInWater(wx, wz, map.water), 'Bus shelter corner must not enter water');
      assert.ok(!isPointInTunnelExclusionZone(map, wx, wz), 'Bus shelter corner must not enter tunnel');
      for (const r of surfaceRoads) {
        const hw = r.width * 0.5 + 0.45;
        const hwSq = hw * hw;
        for (let i = 0; i < r.p.length - 1; i++) {
          const [ax, az] = r.p[i];
          const [bx, bz] = r.p[i + 1];
          if (
            wx < Math.min(ax, bx) - hw ||
            wx > Math.max(ax, bx) + hw ||
            wz < Math.min(az, bz) - hw ||
            wz > Math.max(az, bz) + hw
          ) continue;
          assert.ok(
            closestPointOnSeg2D(wx, wz, ax, az, bx, bz).distSq >= hwSq - 1e-3,
            `Bus shelter corner (${wx.toFixed(1)}, ${wz.toFixed(1)}) encroached on carriageway of "${r.n}"`
          );
        }
      }
    }
  }

  // Sanity check that pointInRing2D import stays exercised on first parked car hull
  assert.equal(pointInRing2D(sampleCar.x, sampleCar.z, parkedObstacles[0].p), true);
});

test('v1.1.1 [7] Jiefangbei teleport places car ~45m away directly facing the monument with zero velocity & unobstructed sightline', () => {
  const map = loadChongqingV2Map();
  const cityDetails = buildCityDetailsPlan(map);
  const anchor = findJiefangbeiMonumentAnchor(map);
  assert.ok(anchor, 'Jiefangbei Monument anchor must exist');

  const grid = buildBuildingSpatialGrid(map.buildings);
  addStaticObstaclesToGrid(grid, buildParkedCarCollisionPolygons(cityDetails.parkedCars));
  const s = createInitialCarState(findSpawnTransform(map, grid));
  s.vx = 25;
  s.vz = -18;
  s.speed = 30.8;

  teleportCarToPreset(s, map, grid, 7);

  // Full motion zeroing
  assert.equal(s.vx, 0);
  assert.equal(s.vz, 0);
  assert.equal(s.speed, 0);
  assert.equal(s.onBridge, false);
  assert.ok(!pointInWater(s.x, s.z, map.water));
  assert.equal(isPointInsideAnyBuilding(grid, s.x, s.z, 1.8, s.y), false);

  // Distance ~44m from Monument Square terrace (~56m from center) so all 4 illuminated clock dials frame cleanly
  const dist = Math.hypot(anchor.x - s.x, anchor.z - s.z);
  const distFromSquareEdge = dist - anchor.pedestalRadius;
  assert.ok(
    dist >= 42 && dist <= 60 && distFromSquareEdge >= 32 && distFromSquareEdge <= 50,
    `Expected [7] teleport ~45m from Jiefangbei Square (center=${dist.toFixed(2)}m, edge=${distFromSquareEdge.toFixed(2)}m)`
  );

  // Nose heading (-sin(yaw), -cos(yaw)) points directly at monument anchor
  const noseX = -Math.sin(s.yaw);
  const noseZ = -Math.cos(s.yaw);
  const toMonX = (anchor.x - s.x) / dist;
  const toMonZ = (anchor.z - s.z) / dist;
  const aimDot = noseX * toMonX + noseZ * toMonZ;
  assert.ok(aimDot > 0.995, `Expected [7] nose aimed straight at Jiefangbei Monument, got dot=${aimDot.toFixed(4)}`);
});

test('v1.1.1 Hongyadong / Daijiaxiang tunnel acute V-corner glide prevents car nose from wedging dead-still', () => {
  const map = loadChongqingV2Map();
  const grid = buildBuildingSpatialGrid(map.buildings);

  // Place car inside Hongyadong underground branch approaching the narrow V-corner around (-190.3, -377.7)
  const branchRoad = map.roads.find((r) => r.isTunnel && r.n?.includes('洪崖洞'));
  assert.ok(branchRoad, 'Hongyadong underground tunnel branch must exist');

  // Drive straight toward the acute V-corner (-190.3, -377.7) from 8m inside the bore
  const vCornerX = -190.3;
  const vCornerZ = -377.7;
  // Find nearest point on Hongyadong tunnel road ~8m away from the V-corner
  let startX = vCornerX;
  let startZ = vCornerZ - 8;
  for (const r of map.roads) {
    if (!r.isTunnel || !r.n?.includes('洪崖洞')) continue;
    for (let i = 0; i < r.p.length - 1; i++) {
      const [ax, az] = r.p[i];
      const [bx, bz] = r.p[i + 1];
      const mx = (ax + bx) * 0.5;
      const mz = (az + bz) * 0.5;
      const d = Math.hypot(mx - vCornerX, mz - vCornerZ);
      if (d >= 5 && d <= 22) {
        startX = mx;
        startZ = mz;
        break;
      }
    }
  }
  const toVx = vCornerX - startX;
  const toVz = vCornerZ - startZ;
  const yawToV = Math.atan2(-toVx, -toVz);
  const state = createInitialCarState({
    x: startX,
    y: 0.24,
    z: startZ,
    yaw: yawToV,
    onBridge: false,
  });

  // Hold full throttle + slight left/right steer through the narrow V-corner for 180 frames (3.0s)
  let totalTravel = 0;
  let prevX = state.x;
  let prevZ = state.z;
  for (let frame = 0; frame < 180; frame++) {
    stepCarPhysics(
      state,
      { throttle: true, brake: false, left: frame > 60 && frame < 120, right: false, drift: false, boost: false },
      1 / 60,
      map,
      grid
    );
    totalTravel += Math.hypot(state.x - prevX, state.z - prevZ);
    prevX = state.x;
    prevZ = state.z;
  }
  assert.ok(Number.isFinite(state.x) && Number.isFinite(state.z), 'Car coordinates remain finite in tunnel V-corner');
  assert.ok(totalTravel > 12, `Car must glide cleanly past tunnel V-corner without wedging (traveled ${totalTravel.toFixed(1)}m)`);
});

test('v1.1.2 Jiefangbei Monument uses crisp 8-sided flatShading octagon with 8 corner ribs, 3 belt courses, and warm-gold night wall-wash', () => {
  assert.equal(JIEFANGBEI_MONUMENT_SPEC.radialSegments, 8);
  assert.equal(JIEFANGBEI_MONUMENT_SPEC.flatShading, true);
  assert.equal(JIEFANGBEI_MONUMENT_SPEC.cornerRibCount, 8);
  assert.equal(JIEFANGBEI_MONUMENT_SPEC.beltCourseCount, 3);

  const map = loadChongqingV2Map();
  const anchor = findJiefangbeiMonumentAnchor(map);
  assert.ok(anchor, 'Expected Jiefangbei Monument anchor on Chongqing V2 map');

  // Provide a minimal Node 2D canvas stub so CanvasTexture builders run cleanly outside browser DOM
  const prevDoc = (globalThis as { document?: unknown }).document;
  const noopGrad = { addColorStop: () => {} };
  const mockCtx = new Proxy<Record<string, unknown>>(
    {
      createLinearGradient: () => noopGrad,
      createRadialGradient: () => noopGrad,
      measureText: () => ({ width: 24 }),
    },
    {
      get(target, prop) {
        if (prop in target) return target[prop as string];
        return () => {};
      },
      set(target, prop, value) {
        target[prop as string] = value;
        return true;
      },
    }
  );
  (globalThis as { document?: unknown }).document = {
    createElement: (tag: string) => {
      if (tag === 'canvas') {
        return {
          width: 256,
          height: 256,
          getContext: () => mockCtx,
        };
      }
      return {};
    },
  };

  try {
    const rig = buildJiefangbeiMonument(anchor, 4, 'night');
    assert.equal(rig.built, true, 'Jiefangbei Monument rig must build cleanly');

    const shaft = rig.group.getObjectByName('jiefangbei-octagonal-shaft') as THREE.Mesh | undefined;
    const clockChamber = rig.group.getObjectByName('jiefangbei-clock-chamber') as THREE.Mesh | undefined;
    assert.ok(shaft && shaft.isMesh, 'Expected named octagonal tower shaft mesh');
    assert.ok(clockChamber && clockChamber.isMesh, 'Expected named octagonal clock chamber mesh');

    const shaftGeo = shaft.geometry as THREE.CylinderGeometry;
    const clockGeo = clockChamber.geometry as THREE.CylinderGeometry;
    assert.equal(shaftGeo.parameters.radialSegments, 8, 'Tower shaft must be a true 8-sided regular octagon');
    assert.equal(clockGeo.parameters.radialSegments, 8, 'Clock chamber must be a true 8-sided regular octagon');

    const shaftMat = shaft.material as THREE.MeshStandardMaterial;
    const clockChamberMat = clockChamber.material as THREE.MeshStandardMaterial;
    assert.equal(shaftMat.flatShading, true, 'Tower shaft material must enable flatShading for crisp octagonal ridges');
    assert.equal(clockChamberMat.flatShading, true, 'Clock chamber material must enable flatShading');
    assert.ok(shaftMat.emissiveMap !== null, 'Tower shaft must use vertical gradient emissiveMap for warm-gold wash');
    assert.ok(
      shaftMat.emissiveIntensity >= 1.0,
      `Night tower shaft emissiveIntensity must glow warmly (>= 1.0), got ${shaftMat.emissiveIntensity}`
    );
    assert.ok(
      shaftMat.emissive.r > shaftMat.emissive.g && shaftMat.emissive.g > shaftMat.emissive.b,
      `Night wash emissive must be warm gold (r > g > b), got rgb(${shaftMat.emissive.r.toFixed(2)}, ${shaftMat.emissive.g.toFixed(2)}, ${shaftMat.emissive.b.toFixed(2)})`
    );

    // Count octagonal stone tiers, vertical corner ribs, and belt-course bands
    let octagonalFlatCount = 0;
    let verticalRibCount = 0;
    rig.group.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      if (obj.geometry instanceof THREE.CylinderGeometry && obj.geometry.parameters.radialSegments === 8) {
        const mat = obj.material as THREE.MeshStandardMaterial;
        if (mat.flatShading) octagonalFlatCount++;
      }
      if (
        obj.geometry instanceof THREE.BoxGeometry &&
        obj.geometry.parameters.width <= 0.15 &&
        obj.geometry.parameters.height >= 3.0
      ) {
        verticalRibCount++;
      }
    });
    assert.ok(
      octagonalFlatCount >= 14,
      `Expected >= 14 flat-shaded octagonal stone/belt tiers, got ${octagonalFlatCount}`
    );
    assert.equal(
      verticalRibCount,
      16,
      `Expected 8 shaft corner ribs + 8 clock chamber corner ribs = 16 vertical edge ribs, got ${verticalRibCount}`
    );

    // Lighting transitions: daylight removes emissive wash & restores bright stone; night restores warm gold
    rig.applyLighting('day');
    assert.equal(shaftMat.emissiveIntensity, 0, 'Daylight tower shaft must disable emissive wall wash');
    assert.ok(shaftMat.color.getHex() === 0xdad5ca, 'Daylight tower shaft must restore sunlit limestone albedo');

    rig.applyLighting('night');
    assert.ok(shaftMat.emissiveIntensity >= 1.0, 'Switching back to night must restore warm-gold wash');

    for (const d of rig.disposables) d.dispose();
  } finally {
    if (prevDoc === undefined) {
      delete (globalThis as { document?: unknown }).document;
    } else {
      (globalThis as { document?: unknown }).document = prevDoc;
    }
  }
});

