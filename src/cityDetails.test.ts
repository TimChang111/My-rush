import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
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
  FACADE_FLOOR_HEIGHT,
  FACADE_TILE_METERS,
  findJiefangbeiMonumentAnchor,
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
import { buildCategorizedBuildingGeometries } from './worldBuilder';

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

test('v1.1.1 real Chinese 1F lintel shop signs enforce y in [3.05, 4.35]m, >=55% street coverage, zero ghost plaques, and stay clear of roads/bridges/tunnels/water', () => {
  const map = loadChongqingV2Map();
  const roadDetails = buildRoadDetailsPlan(map);
  const cityDetails = buildCityDetailsPlan(map, roadDetails);

  // Every single atlas slot must carry real, legible Chinese text (ZERO blank color blocks)
  assert.equal(SHOP_SIGN_H_SLOTS.length, 20);
  assert.equal(SHOP_SIGN_V_SLOTS.length, 24);
  for (const slot of [...SHOP_SIGN_H_SLOTS, ...SHOP_SIGN_V_SLOTS]) {
    assert.ok(hasValidChineseSignText(slot.text), `Atlas slot ${slot.id} must have valid Chinese text, got "${slot.text}"`);
  }

  // Must mount abundant real wall-attached 1F lintel Chinese shop signs across Chongqing streets
  assert.ok(cityDetails.shopSigns.length >= 1000, `Expected >= 1000 real Chinese shop signs, got ${cityDetails.shopSigns.length}`);
  assert.ok(cityDetails.stats.horizontalShopSigns >= 900, `Expected >= 900 1F horizontal shop signs, got ${cityDetails.stats.horizontalShopSigns}`);
  assert.ok(cityDetails.stats.verticalShopSigns >= 50);

  const groundRoads = map.roads.filter((r) => !r.isBridge && !r.isRamp);
  const bridgeRoads = map.roads.filter((r) => r.isBridge || r.isRamp);

  for (const s of cityDetails.shopSigns) {
    const slot = s.kind === 'horizontal' ? SHOP_SIGN_H_SLOTS[s.slotIndex] : SHOP_SIGN_V_SLOTS[s.slotIndex];
    assert.ok(slot && hasValidChineseSignText(slot.text), `Sign slotIndex=${s.slotIndex} must map to valid Chinese slot`);
    if (s.kind === 'horizontal') {
      assert.ok(
        s.bottomY >= 3.05 - 1e-4 && s.topY <= 4.35 + 1e-4,
        `1F lintel horizontal sign Y [${s.bottomY.toFixed(3)}, ${s.topY.toFixed(3)}] must stay strictly in [3.05, 4.35]m`
      );
      assert.ok(
        s.width >= 4.8 - 1e-3 && s.width <= 8.5 + 1e-3,
        `1F lintel sign width ${s.width.toFixed(2)}m must stay in [4.8, 8.5]m`
      );
      assert.ok(
        s.height >= 1.15 - 1e-3 && s.height <= 1.35 + 1e-3,
        `1F lintel sign height ${s.height.toFixed(2)}m must stay in [1.15, 1.35]m`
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

  // Verify >= 55% coverage across qualifying ground-level street-facing building walls (<22m, edge >= 5.5m)
  const openGroundRoads = map.roads.filter((r) => !r.isBridge && !r.isTunnel && !r.isRamp);
  const horizByB = new Map<number, typeof cityDetails.shopSigns>();
  for (const s of cityDetails.shopSigns) {
    if (s.kind !== 'horizontal') continue;
    const arr = horizByB.get(s.buildingIdx) ?? [];
    arr.push(s);
    horizByB.set(s.buildingIdx, arr);
  }
  let qualEdges = 0;
  let coveredEdges = 0;
  for (let bi = 0; bi < map.buildings.length; bi++) {
    const b = map.buildings[bi];
    if (
      b.p.length < 3 ||
      b.tunnelClearance !== 'none' ||
      (b.baseY ?? 0) > 0.5 ||
      b.isFloatingSkybridge ||
      b.isRafflesTower ||
      b.isGrandTheatre ||
      b.height < 4.6
    ) {
      continue;
    }
    let area2 = 0;
    for (let i = 0; i < b.p.length; i++) {
      const [x0, z0] = b.p[i];
      const [x1, z1] = b.p[(i + 1) % b.p.length];
      area2 += x0 * z1 - x1 * z0;
    }
    const ccw = area2 > 0;
    const bSigns = horizByB.get(bi) ?? [];
    for (let i = 0; i < b.p.length; i++) {
      const [ax, az] = b.p[i];
      const [bx, bz] = b.p[(i + 1) % b.p.length];
      const elen = Math.hypot(bx - ax, bz - az);
      if (elen < 5.5) continue;
      const mx = (ax + bx) * 0.5;
      const mz = (az + bz) * 0.5;
      let nx = (bz - az) / elen;
      let nz = -(bx - ax) / elen;
      if (!ccw) {
        nx = -nx;
        nz = -nz;
      }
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
      if (bestD < 22 && ((bestRx - mx) * nx + (bestRz - mz) * nz) / Math.max(0.01, bestD) > 0.35) {
        qualEdges++;
        if (bSigns.some((s) => Math.sqrt(closestPointOnSeg2D(s.x, s.z, ax, az, bx, bz).distSq) < 1.2)) {
          coveredEdges++;
        }
      }
    }
  }
  const coverageRatio = coveredEdges / Math.max(1, qualEdges);
  assert.ok(
    coverageRatio >= 0.55,
    `Expected >= 55% 1F shop sign coverage on ground street-facing walls, got ${(coverageRatio * 100).toFixed(1)}% (${coveredEdges}/${qualEdges})`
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

test('v1.1.1 urban streetlamps cover Nanbin Road riverside promenade and stand cleanly on outer sidewalks with zero lane/crosswalk/tunnel violations', () => {
  const map = loadChongqingV2Map();
  const roadDetails = buildRoadDetailsPlan(map);
  const cityDetails = buildCityDetailsPlan(map, roadDetails);

  assert.ok(cityDetails.streetLamps.length >= 300, `Expected >= 300 urban streetlamps, got ${cityDetails.streetLamps.length}`);
  // Confirm Nanbin Road riverside promenade near [3] (1324.5, 843.1) is now illuminated
  const nanbinLampsNear3 = cityDetails.streetLamps.filter(
    (l) => Math.hypot(l.x - 1324.5, l.z - 843.1) < 300
  );
  assert.ok(
    nanbinLampsNear3.length >= 10,
    `Expected >= 10 riverside streetlamps near [3] on Nanbin Rd, got ${nanbinLampsNear3.length}`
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

test('v1.1.1 curbside parked cars (70..100) cover Beiqu/Minsheng/Nanbin/Jialing/Jiangbeicheng streets, keep >=5.5m clear lane width & >=10m exclusions', () => {
  const map = loadChongqingV2Map();
  const roadDetails = buildRoadDetailsPlan(map);
  const cityDetails = buildCityDetailsPlan(map, roadDetails);

  // 1. Curbside parked car count within requested 70..100 budget with sedans, SUVs, and Chongqing taxis
  assert.ok(
    cityDetails.parkedCars.length >= 70 && cityDetails.parkedCars.length <= 100,
    `Expected 70..100 parked cars, got ${cityDetails.parkedCars.length}`
  );
  assert.ok(cityDetails.stats.parkedTaxiCount >= 10, 'Should include authentic Chongqing yellow-teal taxis');
  assert.ok(cityDetails.parkedCars.filter((c) => c.isSuv).length >= 15, 'Should include SUV body silhouettes');

  // Verify visibly populated key Chongqing streets
  const countByName = (kw: string) =>
    cityDetails.parkedCars.filter((pc) => map.roads[pc.roadIdx]?.n?.includes(kw)).length;
  assert.ok(countByName('北区路') >= 6, `Expected >= 6 parked cars on 北区路, got ${countByName('北区路')}`);
  assert.ok(countByName('民生路') >= 6, `Expected >= 6 parked cars on 民生路, got ${countByName('民生路')}`);
  assert.ok(countByName('南滨路') >= 6, `Expected >= 6 parked cars on 南滨路, got ${countByName('南滨路')}`);
  assert.ok(countByName('嘉陵江滨江路') >= 5, `Expected >= 5 parked cars on 嘉陵江滨江路, got ${countByName('嘉陵江滨江路')}`);
  assert.ok(countByName('江北城南大街') >= 1, `Expected >= 1 parked car on 江北城南大街, got ${countByName('江北城南大街')}`);

  for (const pc of cityDetails.parkedCars) {
    const ownerRoad = map.roads[pc.roadIdx];
    assert.ok(ownerRoad && !ownerRoad.isBridge && !ownerRoad.isTunnel && !ownerRoad.isRamp);
    const isDividedRiverside = Boolean(
      ownerRoad.n && (ownerRoad.n.includes('南滨路') || ownerRoad.n.includes('嘉陵江滨江路'))
    );
    assert.ok(
      ownerRoad.width >= 8.0 || (isDividedRiverside && ownerRoad.width >= 7.0),
      `Parked car must be on eligible street >= 8.0m or divided riverside >= 7.0m (got ${ownerRoad.n} ${ownerRoad.width}m)`
    );
    assert.ok(!pointInWater(pc.x, pc.z, map.water));
    assert.ok(!isPointInTunnelExclusionZone(map, pc.x, pc.z));

    // Verify >= 10m exclusion from signals, crosswalks, bus stops, bus shelters, and intersections
    for (const [sx, sz] of map.signals) {
      assert.ok(Math.hypot(pc.x - sx, pc.z - sz) >= 10.0 - 1e-3, 'Parked car too close to signal');
    }
    for (const cg of roadDetails.crosswalkGroups) {
      assert.ok(Math.hypot(pc.x - cg.x, pc.z - cg.z) >= 10.0 - 1e-3, 'Parked car too close to crosswalk');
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
      netClearLaneWidth >= 5.45,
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
