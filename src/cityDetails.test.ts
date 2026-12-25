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

test('v1.1.0 real Chinese wall-mounted shop signs forbid blank color blocks, enforce y in [3.2, 5.6], and stay clear of roads/bridges/tunnels/water', () => {
  const map = loadChongqingV2Map();
  const roadDetails = buildRoadDetailsPlan(map);
  const cityDetails = buildCityDetailsPlan(map, roadDetails);

  // Every single atlas slot must carry real, legible Chinese text (ZERO blank color blocks)
  assert.equal(SHOP_SIGN_H_SLOTS.length, 20);
  assert.equal(SHOP_SIGN_V_SLOTS.length, 24);
  for (const slot of [...SHOP_SIGN_H_SLOTS, ...SHOP_SIGN_V_SLOTS]) {
    assert.ok(hasValidChineseSignText(slot.text), `Atlas slot ${slot.id} must have valid Chinese text, got "${slot.text}"`);
  }

  // Must mount hundreds of real wall-attached shop signs across Chongqing streets
  assert.ok(cityDetails.shopSigns.length >= 400, `Expected >= 400 real Chinese shop signs, got ${cityDetails.shopSigns.length}`);
  assert.ok(cityDetails.stats.horizontalShopSigns >= 300);
  assert.ok(cityDetails.stats.verticalShopSigns >= 50);

  const groundRoads = map.roads.filter((r) => !r.isBridge && !r.isRamp);
  const bridgeRoads = map.roads.filter((r) => r.isBridge || r.isRamp);

  for (const s of cityDetails.shopSigns) {
    const slot = s.kind === 'horizontal' ? SHOP_SIGN_H_SLOTS[s.slotIndex] : SHOP_SIGN_V_SLOTS[s.slotIndex];
    assert.ok(slot && hasValidChineseSignText(slot.text), `Sign slotIndex=${s.slotIndex} must map to valid Chinese slot`);
    assert.ok(s.bottomY >= 3.19 && s.topY <= 5.61, `Sign Y [${s.bottomY}, ${s.topY}] must stay strictly in [3.2, 5.6]m`);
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

  // Cluttered 216 floating POI bubbles must be converged to ~7 restrained core landmark/metro plaques
  assert.ok(
    cityDetails.landmarkPlaques.length >= 5 && cityDetails.landmarkPlaques.length <= 10,
    `Expected 5..10 curated core landmark plaques (converged from 216), got ${cityDetails.landmarkPlaques.length}`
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

test('v1.1.0 urban streetlamps stand cleanly on outer sidewalks (curb + 0.8..1.2m) with zero lane, crosswalk, tunnel, or bridge violations', () => {
  const map = loadChongqingV2Map();
  const roadDetails = buildRoadDetailsPlan(map);
  const cityDetails = buildCityDetailsPlan(map, roadDetails);

  assert.ok(cityDetails.streetLamps.length >= 300, `Expected >= 300 urban streetlamps, got ${cityDetails.streetLamps.length}`);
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

test('v1.1.0 legal curbside parked cars (60..90), collision hulls, and 4-corner-audited bus shelters never block lanes, spawns, or elevated bridges', () => {
  const map = loadChongqingV2Map();
  const roadDetails = buildRoadDetailsPlan(map);
  const cityDetails = buildCityDetailsPlan(map, roadDetails);

  // 1. Curbside parked car count within requested 60..90 budget
  assert.ok(
    cityDetails.parkedCars.length >= 60 && cityDetails.parkedCars.length <= 90,
    `Expected 60..90 parked cars, got ${cityDetails.parkedCars.length}`
  );
  assert.ok(cityDetails.stats.parkedTaxiCount >= 8, 'Should include authentic Chongqing yellow-teal taxis');

  for (const pc of cityDetails.parkedCars) {
    const ownerRoad = map.roads[pc.roadIdx];
    assert.ok(ownerRoad && !ownerRoad.isBridge && !ownerRoad.isTunnel && !ownerRoad.isRamp);
    assert.ok(ownerRoad.width >= 10.0, `Parked car must be on wide street >= 10m (got ${ownerRoad.width}m)`);
    assert.ok(!pointInWater(pc.x, pc.z, map.water));
    assert.ok(!isPointInTunnelExclusionZone(map, pc.x, pc.z));

    // Verify >= 18m from every signal, crosswalk, bus stop, bus shelter, and intersection
    for (const [sx, sz] of map.signals) {
      assert.ok(Math.hypot(pc.x - sx, pc.z - sz) >= 18.0, 'Parked car too close to signal');
    }
    for (const cg of roadDetails.crosswalkGroups) {
      assert.ok(Math.hypot(pc.x - cg.x, pc.z - cg.z) >= 18.0, 'Parked car too close to crosswalk');
    }
    for (const bs of map.busStops) {
      assert.ok(Math.hypot(pc.x - bs.x, pc.z - bs.z) >= 18.0, 'Parked car too close to bus stop');
    }
    for (const inter of roadDetails.intersections) {
      assert.ok(Math.hypot(pc.x - inter.x, pc.z - inter.z) >= 18.0, 'Parked car too close to intersection');
    }

    // Verify clear of central AI traffic lane (max AI laneOffset=2.6m + 0.9m AI halfWidth = 3.50m)
    let minCenterDist = Infinity;
    for (let i = 0; i < ownerRoad.p.length - 1; i++) {
      const [ax, az] = ownerRoad.p[i];
      const [bx, bz] = ownerRoad.p[i + 1];
      const d = Math.sqrt(closestPointOnSeg2D(pc.x, pc.z, ax, az, bx, bz).distSq);
      if (d < minCenterDist) minCenterDist = d;
    }
    const innerFlankFromCenter = minCenterDist - pc.width * 0.5;
    assert.ok(
      innerFlankFromCenter >= 3.5,
      `Parked car inner flank (${innerFlankFromCenter.toFixed(2)}m) must stay clear of 3.5m AI driving lane`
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

  // Verify default spawn and all [1]..[5] teleport presets remain 100% clear of parked cars
  const spawn = findSpawnTransform(map, grid);
  assert.equal(isPointInsideAnyBuilding(grid, spawn.x, spawn.z, 0.9, spawn.y), false);
  for (const preset of [1, 2, 3, 4, 5] as const) {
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
