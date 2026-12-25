import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  buildBuildingSpatialGrid,
  CAR_HALF_WIDTH,
  createInitialCarState,
  enforceElevatedGuardrails,
  enforceTunnelWallCollisions,
  findNearestRoad,
  findSpawnTransform,
  getVehicleCollisionRadius,
  getVehicleHalfWidth,
  isPointInsideAnyBuilding,
  resetCarToNearestRoad,
  resolveTunnelWallCollision,
  SCOOTER_HALF_WIDTH,
  speedToKmh,
  stepCarPhysics,
  teleportCarToPreset,
  WALL_COLLISION_SAFETY_GAP,
} from './carPhysics';
import {
  buildTrafficRoutes,
  computeSignalStopFactor,
  isRouteAllowedForArchetype,
} from './aiTraffic';
import {
  clampCameraInsideTunnel,
  closestPointOnSeg2D,
  isPointInsideTunnel,
  pointInWater,
  TUNNEL_CAMERA_LOS_CLEARANCE,
  TUNNEL_CAMERA_MIN_DIST,
  TUNNEL_CAMERA_WALL_MARGIN,
} from './geoHelpers';
import { parseAndNormalizeMapData } from './mapLoader';
import {
  BRIDGE_BOX_GIRDER_BOTTOM_OFFSET,
  BRIDGE_BOX_GIRDER_TOP_OFFSET,
  BRIDGE_BOX_GIRDER_WIDTH_RATIO,
  BRIDGE_PIER_BOTTOM_Y,
  BRIDGE_PIER_SPACING,
  BRIDGE_PIER_TOP_OFFSET,
  BRIDGE_SIDE_CAP_TOP_Y,
  BRIDGE_TOWER_CAP_BOTTOM_Y,
  BRIDGE_TOWER_CAP_TOP_Y,
  BRIDGE_TOWER_LEG_BOTTOM_Y,
  BRIDGE_WATERLINE_BAND_BOTTOM_Y,
  BRIDGE_WATERLINE_BAND_TOP_Y,
  collectBridgePierSpecs,
  collectElevatedJointCaps,
  collectElevatedSegments,
  findIconicBridgeTowerAnchor,
  getMapVisualGuardrailSegments,
  isPointInsideJointCap,
  isPointInsideOtherElevatedDeck,
  placeVertical,
  WATER_SURFACE_Y,
  WATER_Y,
} from './elevatedGeometry';
import { querySurfaceHeight } from './surfaceHeight';
import {
  applyBuildingTunnelClearance,
  buildTunnelChains,
  getMapTunnelGuidancePlan,
  getMapTunnelNetwork,
  getMapTunnelPortalPillars,
  getMapTunnelWallSegments,
  getTunnelInnerHalfWidth,
  TUNNEL_BUILDING_BASE_Y,
  TUNNEL_CONNECT_EPS,
  TUNNEL_INNER_HEIGHT,
  TUNNEL_WALL_VERTEX_OVERLAP,
} from './tunnelChains';
import { CarInput, getSignalLightState } from './types';

const IDLE_INPUT: CarInput = {
  throttle: false,
  brake: false,
  left: false,
  right: false,
  drift: false,
  boost: false,
};

function makeSimpleMap() {
  return parseAndNormalizeMapData({
    meta: { halfSize: 500 },
    roads: [
      { t: 'trunk', p: [[0, -200], [0, 200]], n: '解放碑大道', l: 4 },
      { t: 'trunk', p: [[120, -200], [120, 200]], n: '黃花園大橋', l: 4, b: 1 },
      { t: 'residential', p: [[-200, 0], [-40, 0]] },
    ],
    buildings: [
      { p: [[16, -25], [46, -25], [46, 25], [16, 25]], h: 45 },
    ],
    signals: [[10, 10]],
  });
}

test('spawn transform places car on main road midpoint clear of buildings', () => {
  const diskRaw = JSON.parse(fs.readFileSync('public/map_data.json', 'utf8'));
  const map = parseAndNormalizeMapData(diskRaw);
  const grid = buildBuildingSpatialGrid(map.buildings);
  const spawn = findSpawnTransform(map, grid);

  assert.equal(isPointInsideAnyBuilding(grid, spawn.x, spawn.z, 1.5), false);
  const nearest = findNearestRoad(map, spawn.x, spawn.z, true);
  assert.ok(nearest.dist < 1.0, `expected car near main road center, got dist=${nearest.dist}`);
});

test('acceleration moves car forward along heading and brake/reverse slows it down', () => {
  const map = makeSimpleMap();
  const grid = buildBuildingSpatialGrid(map.buildings);
  const state = createInitialCarState({ x: 0, y: 0.25, z: 0, yaw: 0 }); // facing -Z

  const accelInput: CarInput = { ...IDLE_INPUT, throttle: true };
  for (let i = 0; i < 60; i++) {
    stepCarPhysics(state, accelInput, 1 / 60, map, grid);
  }
  assert.ok(state.z < -5, `expected car to move toward -Z, z=${state.z}`);
  assert.ok(speedToKmh(state.signedSpeed) > 50, `expected speed > 50 km/h, got ${speedToKmh(state.signedSpeed)}`);

  const brakeInput: CarInput = { ...IDLE_INPUT, brake: true };
  for (let i = 0; i < 60; i++) {
    stepCarPhysics(state, brakeInput, 1 / 60, map, grid);
  }
  assert.ok(state.signedSpeed < 5, `expected braking to reduce speed, got ${state.signedSpeed}`);
});

test('steering left increases yaw and drift triggers active drift state', () => {
  const map = makeSimpleMap();
  const grid = buildBuildingSpatialGrid(map.buildings);
  const state = createInitialCarState({ x: 0, y: 0.25, z: 0, yaw: 0 });

  for (let i = 0; i < 80; i++) {
    stepCarPhysics(state, { ...IDLE_INPUT, throttle: true }, 1 / 60, map, grid);
  }
  const startYaw = state.yaw;
  for (let i = 0; i < 35; i++) {
    stepCarPhysics(
      state,
      { ...IDLE_INPUT, throttle: true, left: true, drift: true },
      1 / 60,
      map,
      grid
    );
  }
  assert.ok(state.yaw > startYaw + 0.15, `expected left turn to increase yaw`);
  assert.equal(state.isDrifting, true);
});

test('building collision prevents clipping inside footprint and slides smoothly', () => {
  const map = makeSimpleMap();
  const grid = buildBuildingSpatialGrid(map.buildings);
  // Car pointed East (+X -> yaw = -PI/2) straight at building [16..46, -25..25]
  const state = createInitialCarState({ x: 6, y: 0.25, z: 0, yaw: -Math.PI / 2 });

  for (let i = 0; i < 120; i++) {
    stepCarPhysics(state, { ...IDLE_INPUT, throttle: true }, 1 / 60, map, grid);
  }
  assert.equal(
    isPointInsideAnyBuilding(grid, state.x, state.z, 0),
    false,
    `car penetrated building at (${state.x}, ${state.z})`
  );
  assert.ok(state.x < 16, `expected car pushed back west of wall x=16, got ${state.x}`);
});

test('map boundary clamp prevents leaving playable world extent', () => {
  const map = makeSimpleMap();
  const grid = buildBuildingSpatialGrid(map.buildings);
  const state = createInitialCarState({ x: 480, y: 0.25, z: 0, yaw: -Math.PI / 2 });

  for (let i = 0; i < 60; i++) {
    stepCarPhysics(state, { ...IDLE_INPUT, throttle: true }, 1 / 60, map, grid);
  }
  assert.ok(state.x <= map.halfSize - 17.5, `expected car clamped inside boundary, x=${state.x}`);
});

test('bridge layer stays elevated while reset snaps back to nearest road', () => {
  const map = makeSimpleMap();
  const grid = buildBuildingSpatialGrid(map.buildings);
  const state = createInitialCarState({ x: 120, y: 3.3, z: 0, yaw: 0, onBridge: true });
  for (let i = 0; i < 40; i++) {
    stepCarPhysics(state, IDLE_INPUT, 1 / 60, map, grid);
  }
  assert.equal(state.onBridge, true);
  assert.ok(state.y > 3.0, `expected car elevated on bridge deck, y=${state.y}`);

  // Move off-road and reset
  state.x = -120;
  state.z = 5;
  state.y = 0.24;
  state.onBridge = false;
  state.vx = 20;
  const match = resetCarToNearestRoad(state, map, grid);
  assert.equal(state.speed, 0);
  assert.equal(match.road.n, ''); // unnamed residential street
});

test('driving along a sloped bridge ramp transitions Y smoothly with no sudden drop', () => {
  const map = parseAndNormalizeMapData({
    meta: { halfSize: 1000 },
    roads: [
      { t: 'trunk', p: [[0, -120], [0, 0]], n: '嘉陵江滨江路', l: 3, b: 1 },
      { t: 'secondary', p: [[-60, 14], [60, 14]], n: '朝千路', l: 2 },
    ],
    buildings: [],
  });
  const grid = buildBuildingSpatialGrid(map.buildings);
  // Start on elevated bridge deck facing South (+Z -> yaw = Math.PI)
  const state = createInitialCarState({ x: 0, y: 3.3, z: -60, yaw: Math.PI, onBridge: true });

  let prevY = state.y;
  let maxDeltaY = 0;
  for (let i = 0; i < 160; i++) {
    stepCarPhysics(state, { ...IDLE_INPUT, throttle: true }, 1 / 60, map, grid);
    const dy = Math.abs(state.y - prevY);
    if (dy > maxDeltaY) maxDeltaY = dy;
    prevY = state.y;
  }

  assert.ok(state.z > 10, `expected car to descend ramp past z=10, got z=${state.z}`);
  assert.ok(state.y < 0.6, `expected car near ground road height at bottom of ramp, got y=${state.y}`);
  assert.ok(maxDeltaY < 0.25, `expected smooth descent with no abrupt jump, maxDeltaY=${maxDeltaY}`);
});

test('elevated guardrail anti-fall clamps car to bridge deck and slides along tangent without stopping dead', () => {
  const map = parseAndNormalizeMapData({
    meta: { halfSize: 1000 },
    roads: [
      { t: 'trunk', p: [[0, -200], [0, 200]], n: '黃花園大橋', l: 3, b: 1 },
    ],
    buildings: [],
  });
  const grid = buildBuildingSpatialGrid(map.buildings);
  // Start on bridge deck moving diagonally NE toward the +X guardrail
  const state = createInitialCarState({ x: 3.5, y: 3.4, z: 0, yaw: -0.6, onBridge: true });
  state.vx = 18;
  state.vz = -24;
  state.speed = Math.hypot(state.vx, state.vz);

  let hitCount = 0;
  for (let i = 0; i < 40; i++) {
    stepCarPhysics(state, { ...IDLE_INPUT, throttle: true }, 1 / 60, map, grid);
    if (state.guardrailHit) hitCount++;
  }

  assert.ok(hitCount > 0, 'expected guardrail collision to trigger');
  assert.ok(state.x <= 5.4 + 0.65, `expected car kept strictly inside union capsule boundary (<= 6.05m), x=${state.x}`);
  assert.ok(state.y > 2.8, `expected car to remain elevated on bridge, y=${state.y}`);
  assert.ok(state.speed > 18, `expected car to keep sliding smoothly along guardrail, speed=${state.speed}`);
});

test('scooter mode is narrower, turns sharper, and leans naturally', () => {
  const map = makeSimpleMap();
  const grid = buildBuildingSpatialGrid(map.buildings);
  const car = createInitialCarState({ x: 0, y: 0.25, z: 0, yaw: 0 }, 'car');
  const scooter = createInitialCarState({ x: 0, y: 0.25, z: 0, yaw: 0 }, 'scooter');

  assert.ok(getVehicleCollisionRadius('scooter') < getVehicleCollisionRadius('car'));

  for (let i = 0; i < 50; i++) {
    stepCarPhysics(car, { ...IDLE_INPUT, throttle: true, left: true }, 1 / 60, map, grid);
    stepCarPhysics(scooter, { ...IDLE_INPUT, throttle: true, left: true }, 1 / 60, map, grid);
  }
  assert.ok(scooter.yaw > car.yaw, `expected scooter to turn sharper than sports car`);
  assert.ok(Math.abs(scooter.leanAngle) > 0.1, `expected scooter to lean during turns, lean=${scooter.leanAngle}`);
});

test('nitro boost drains energy, pushes past base top speed, and recharges while driving', () => {
  const map = makeSimpleMap();
  const grid = buildBuildingSpatialGrid(map.buildings);
  const state = createInitialCarState({ x: 0, y: 0.25, z: 0, yaw: 0 }, 'car');

  for (let i = 0; i < 160; i++) {
    stepCarPhysics(state, { ...IDLE_INPUT, throttle: true, boost: true }, 1 / 60, map, grid);
  }
  assert.ok(state.nitro < 95, `expected nitro to drain while boosting, nitro=${state.nitro}`);
  assert.ok(state.speed > 48, `expected boost speed above base 48 m/s max, speed=${state.speed}`);

  const drainedNitro = state.nitro;
  for (let i = 0; i < 60; i++) {
    stepCarPhysics(state, { ...IDLE_INPUT, throttle: true, boost: false }, 1 / 60, map, grid);
  }
  assert.ok(state.nitro > drainedNitro, `expected nitro to recharge automatically while driving`);
});

test('traffic signal helper cycles green-yellow-red and AI slows before red light ahead', () => {
  assert.equal(getSignalLightState(1.0, 0), 'green');
  assert.equal(getSignalLightState(5.5, 0), 'yellow');
  assert.equal(getSignalLightState(8.0, 0), 'red');

  // Vehicle at (0, 20) heading -Z toward signal at (0, 0) while light is red (t=8.0)
  const stopFactor = computeSignalStopFactor(0, 12, 0, -1, [[0, 0]], 8.0);
  assert.equal(stopFactor, 0, 'expected full stop ~12m before red signal');

  const greenFactor = computeSignalStopFactor(0, 12, 0, -1, [[0, 0]], 1.0);
  assert.equal(greenFactor, 1.0, 'expected full cruise speed on green signal');
});

test('overlapping elevated bridge guardrails are culled inside adjacent decks while outer rails remain', () => {
  const map = parseAndNormalizeMapData({
    meta: { halfSize: 1000 },
    roads: [
      // Main elevated bridge running north-south along x=0, width 13 (half=6.5)
      { t: 'trunk', p: [[0, -120], [0, 120]], n: '主高架', l: 4, b: 1 },
      // Merging branch ramp entering from east (+X) across x=0
      { t: 'trunk_link', p: [[0, 0], [80, 40]], n: '', l: 2, b: 1 },
    ],
    buildings: [],
  });
  const elevatedSegs = collectElevatedSegments(map.roads);
  // Point on branch's edge that lies inside main bridge deck (x=0, z=0) MUST be culled
  assert.equal(
    isPointInsideOtherElevatedDeck(0, 3.3, 4.5, 1, elevatedSegs),
    true,
    'expected interior rail overlapping main bridge deck to be culled'
  );
  // Point on main bridge outer west edge (x=-6.8, z=-80) far from branch MUST remain
  assert.equal(
    isPointInsideOtherElevatedDeck(-6.8, 3.3, -80, 0, elevatedSegs),
    false,
    'expected outer bridge guardrail far from fork to stay intact'
  );
});

test('real Chongqing named elevated bridges allow unobstructed >= 30m scooter acceleration after R reset', () => {
  const diskRaw = JSON.parse(fs.readFileSync('public/map_data.json', 'utf8'));
  const map = parseAndNormalizeMapData(diskRaw);
  const grid = buildBuildingSpatialGrid(map.buildings);
  const targetNames = ['魁星桥', '嘉陵江滨江路', '千厮门大桥', '黄花园大桥'];

  for (const name of targetNames) {
    const road = map.roads.find((r) => r.isBridge && r.n === name && r.p.length >= 2);
    assert.ok(road, `expected bridge named ${name}`);
    const mx = (road.p[0][0] + road.p[1][0]) * 0.5;
    const mz = (road.p[0][1] + road.p[1][1]) * 0.5;
    const state = createInitialCarState({ x: mx, y: road.yOffset, z: mz, yaw: 0, onBridge: true }, 'scooter');
    resetCarToNearestRoad(state, map, grid);
    const startX = state.x;
    const startZ = state.z;

    let hitObstacle = false;
    for (let f = 0; f < 100; f++) {
      stepCarPhysics(state, { ...IDLE_INPUT, throttle: true }, 1 / 60, map, grid);
      if (state.collided) hitObstacle = true;
    }
    const dist = Math.hypot(state.x - startX, state.z - startZ);
    assert.equal(hitObstacle, false, `unexpected collision after R reset on ${name}`);
    assert.ok(dist >= 30, `expected >= 30m clear ahead on ${name}, got ${dist.toFixed(1)}m`);
  }
});

test('V-notch elevated ramp merge generates seamless DeckJointCap covering gap and keeping guardrail clear', () => {
  const map = parseAndNormalizeMapData({
    meta: { halfSize: 1000 },
    roads: [
      { t: 'primary', p: [[0, -100], [0, 100]], n: '嘉陵江滨江路', l: 3, b: 1 },
      { t: 'primary_link', p: [[6, -8], [70, -60]], n: '', l: 2, b: 1 },
      { t: 'primary_link', p: [[6, -8], [65, 30]], n: '', l: 2, b: 1 },
    ],
    buildings: [],
  });
  const segs = collectElevatedSegments(map.roads);
  const caps = collectElevatedJointCaps(map.roads, segs);
  assert.ok(caps.length >= 1, 'expected at least one joint cap at ramp merge');
  // Point in the V-notch corner right between main deck edge and angled ramp tip
  assert.equal(
    isPointInsideJointCap(3.5, 3.25, -4, caps, 0.2),
    true,
    'expected V-notch corner to be sealed by joint cap'
  );

  // Verify real Chongqing map has joint caps across 嘉陵江滨江路 ramps
  const diskRaw = JSON.parse(fs.readFileSync('public/map_data.json', 'utf8'));
  const diskMap = parseAndNormalizeMapData(diskRaw);
  const realCaps = collectElevatedJointCaps(diskMap.roads);
  assert.ok(realCaps.length >= 40, `expected >= 40 real elevated joint caps, got ${realCaps.length}`);
});

test('brake key (S) stops at 0 km/h first and delays ~0.45s before reversing (or reverses immediately on re-press)', () => {
  const map = makeSimpleMap();
  const grid = buildBuildingSpatialGrid(map.buildings);
  const state = createInitialCarState({ x: 0, y: 0.25, z: 0, yaw: 0 }, 'car');

  // Accelerate forward first
  for (let i = 0; i < 40; i++) {
    stepCarPhysics(state, { ...IDLE_INPUT, throttle: true }, 1 / 60, map, grid);
  }
  assert.ok(state.signedSpeed > 10);

  // Hold S until stopped + 0.2s extra (< 0.45s pause) -> MUST NOT reverse yet
  let stopFrame = -1;
  for (let i = 0; i < 120; i++) {
    stepCarPhysics(state, { ...IDLE_INPUT, brake: true }, 1 / 60, map, grid);
    if (stopFrame < 0 && state.signedSpeed === 0) stopFrame = i;
    if (stopFrame >= 0 && i === stopFrame + 12) {
      assert.equal(state.isReversing, false, 'should still be pausing before reverse at ~0.2s');
      assert.equal(state.signedSpeed, 0, 'should stay at 0 km/h during brake pause');
    }
  }
  // After holding S > 0.45s past standstill -> now smoothly reversing
  assert.equal(state.isReversing, true, 'expected reverse after holding S >= 0.45s at standstill');
  assert.ok(state.signedSpeed < -1, `expected negative reverse speed, got ${state.signedSpeed}`);

  // Test fresh re-press from standstill: stop, release S, press S again -> immediate reverse
  const state2 = createInitialCarState({ x: 0, y: 0.25, z: 0, yaw: 0 }, 'car');
  stepCarPhysics(state2, IDLE_INPUT, 1 / 60, map, grid); // release arms reverse at 0
  stepCarPhysics(state2, { ...IDLE_INPUT, brake: true }, 1 / 60, map, grid);
  assert.ok(state2.signedSpeed < 0, 'expected re-press of S from standstill to reverse right away');
});

test('v0.8.0 real-world speed scale: 180 km/h (50 m/s) travels ~500m in 10.0s wall-clock steps', () => {
  const map = parseAndNormalizeMapData({
    meta: { halfSize: 1500 },
    roads: [{ t: 'trunk', p: [[0, -1000], [0, 1000]], l: 4 }],
    buildings: [],
  });
  const grid = buildBuildingSpatialGrid(map.buildings);
  const state = createInitialCarState({ x: 0, y: 0.25, z: 500, yaw: 0 }, 'car');
  state.vx = 0;
  state.vz = -50; // exact 180 km/h
  state.speed = 50;
  assert.equal(speedToKmh(state.speed), 180);

  for (let i = 0; i < 600; i++) {
    stepCarPhysics(state, { ...IDLE_INPUT, throttle: true }, 1 / 60, map, grid);
  }
  const dist = Math.abs(state.z - 500);
  assert.ok(dist >= 485 && dist <= 530, `expected ~500m in 10s at ~180 km/h, got ${dist.toFixed(1)}m`);
});

test('v0.8.0 multi-layer surfaceHeight strictly isolates elevated decks from ground roads below', () => {
  const map = parseAndNormalizeMapData({
    meta: { halfSize: 1000 },
    roads: [
      { t: 'primary', p: [[-100, 0], [100, 0]], n: '地面主幹道', l: 3 },
      { t: 'trunk', p: [[0, -100], [0, 100]], n: '上層高架', l: 3, b: 1 },
    ],
    buildings: [],
  });
  const upper = querySurfaceHeight(map, 0, 0, 3.3, 2.5);
  assert.equal(upper.onBridge, true);
  assert.ok(upper.y > 3.0, `expected vehicle on elevated bridge to stay > 3.0m, got ${upper.y}`);

  const lower = querySurfaceHeight(map, 0, 0, 0.24, 2.5);
  assert.equal(lower.onBridge, false);
  assert.ok(lower.y < 0.6, `expected vehicle underneath bridge to stay on ground road, got ${lower.y}`);
});

test('v0.8.0 hard riverbank blocks ground cars at >= 1.5m margin while bridges cross freely', () => {
  const map = parseAndNormalizeMapData({
    meta: { halfSize: 1000 },
    roads: [
      { t: 'primary', p: [[-100, 0], [100, 0]], n: '濱江路', l: 3 },
      { t: 'trunk', p: [[0, -200], [0, 200]], n: '跨江大橋', l: 3, b: 1 },
    ],
    buildings: [],
    water: [
      { p: [[-300, 20], [300, 20], [300, 160], [-300, 160]], n: '嘉陵江' },
    ],
  });
  const grid = buildBuildingSpatialGrid(map.buildings);

  // Ground car driving south (+Z -> yaw=PI) toward riverbank at z=20
  const groundCar = createInitialCarState({ x: 30, y: 0.24, z: 5, yaw: Math.PI }, 'car');
  for (let i = 0; i < 120; i++) {
    stepCarPhysics(groundCar, { ...IDLE_INPUT, throttle: true }, 1 / 60, map, grid);
  }
  assert.ok(
    groundCar.z <= 20 - 1.5,
    `expected ground car blocked >= 1.5m inland from z=20 river edge, got z=${groundCar.z}`
  );

  // Elevated bridge car crosses freely over z=20..160 river!
  const bridgeCar = createInitialCarState({ x: 0, y: 3.3, z: -10, yaw: Math.PI, onBridge: true }, 'car');
  for (let i = 0; i < 140; i++) {
    stepCarPhysics(bridgeCar, { ...IDLE_INPUT, throttle: true }, 1 / 60, map, grid);
  }
  assert.ok(bridgeCar.z > 40, `expected bridge car to cross freely over water, got z=${bridgeCar.z}`);
});

test('v0.8.0 boundary notice flags nearBoundary and R reset zeros velocity & aligns o === -1', () => {
  const map = parseAndNormalizeMapData({
    meta: { halfSize: 1500 },
    roads: [
      { t: 'trunk', p: [[0, -100], [0, 100]], o: -1, l: 3 },
    ],
    buildings: [],
  });
  const grid = buildBuildingSpatialGrid(map.buildings);

  const edgeCar = createInitialCarState({ x: 1475, y: 0.24, z: 0, yaw: -Math.PI / 2 }, 'car');
  for (let i = 0; i < 30; i++) {
    stepCarPhysics(edgeCar, { ...IDLE_INPUT, throttle: true }, 1 / 60, map, grid);
  }
  assert.ok(edgeCar.x <= 1480.01, `expected hard boundary clamp at 1480m, got ${edgeCar.x}`);
  assert.equal(edgeCar.nearBoundary, true);

  // Trigger R reset on one-way o === -1 road (segments point +Z -> flipped to -Z -> yaw === 0)
  edgeCar.x = 2;
  edgeCar.z = 0;
  edgeCar.vx = 25;
  edgeCar.vz = 15;
  edgeCar.brakeStopTimer = 0.35;
  edgeCar.isDrifting = true;
  edgeCar.isBoosting = true;
  resetCarToNearestRoad(edgeCar, map, grid);
  assert.equal(edgeCar.vx, 0);
  assert.equal(edgeCar.vz, 0);
  assert.equal(edgeCar.speed, 0);
  assert.equal(edgeCar.brakeStopTimer, 0);
  assert.equal(edgeCar.isDrifting, false);
  assert.equal(edgeCar.isBoosting, false);
  assert.equal(edgeCar.nearBoundary, false);
  assert.ok(Math.abs(edgeCar.yaw) < 0.01, `expected o===-1 road reset to face -Z (yaw=0), got ${edgeCar.yaw}`);
});

test('v0.8.1 union capsule guardrail passes freely inside overlapping forks and clamps outer edge retaining ~85% speed', () => {
  const map = parseAndNormalizeMapData({
    meta: { halfSize: 1000 },
    roads: [
      { t: 'primary', p: [[0, -100], [0, 100]], n: '主線', l: 3, b: 1 },
      { t: 'primary', p: [[0, 0], [35, 90]], n: '分流支線', l: 3, b: 1 },
    ],
    buildings: [],
  });
  // Inside deck edge (x=3.8m, within halfWidth 5.4 - carHalfWidth 1.0 - 0.15 = 4.25m) -> ZERO collision
  const forkState = createInitialCarState({ x: 3.8, y: 3.3, z: 10, yaw: Math.PI, onBridge: true }, 'car');
  forkState.vx = 10;
  forkState.vz = 30;
  const passRes = enforceElevatedGuardrails(forkState, map, 1.65);
  assert.equal(passRes.hit, false, 'expected free passage inside overlapping fork capsule');

  // Outside outer capsule boundary (x=-6.8m) moving outward at angle -> clamps to -(5.4 - 1.0 - 0.15) = -4.25m
  const outState = createInitialCarState({ x: -6.8, y: 3.3, z: -20, yaw: 0.4, onBridge: true }, 'car');
  outState.vx = -12;
  outState.vz = -32;
  const hitRes = enforceElevatedGuardrails(outState, map, 1.65);
  assert.equal(hitRes.hit, true, 'expected outer edge clamp to trigger');
  assert.ok(Math.abs(outState.x + 4.25) < 0.06, `expected clamp onto -4.25m half-width boundary, got x=${outState.x}`);
  const afterSpeed = Math.hypot(outState.vx, outState.vz);
  assert.ok(afterSpeed >= 25 && afterSpeed <= 30, `expected ~85% retained tangent slide speed, got ${afterSpeed.toFixed(1)}`);
});

test('v0.8.1 Qiansimen east fork nose (R182 -> R259/R87) has zero invisible wall stalling speed', () => {
  const diskRaw = JSON.parse(fs.readFileSync('public/map_data_v2.json', 'utf8'));
  const map = parseAndNormalizeMapData(diskRaw);
  const grid = buildBuildingSpatialGrid(map.buildings);

  const approaches = [
    { name: 'R259_main', tx: 381.8, tz: -667.1, boost: false },
    { name: 'Mid_island_nose_nitro', tx: 367.0, tz: -655.0, boost: true },
    { name: 'R87_fork', tx: 353.1, tz: -643.1, boost: false },
  ];
  for (const app of approaches) {
    const s = createInitialCarState({ x: 220, y: 3.28, z: -605, yaw: 0, onBridge: true }, 'car');
    const dx = app.tx - 220;
    const dz = app.tz - (-605);
    s.yaw = Math.atan2(-dx, -dz);
    s.vx = (dx / Math.hypot(dx, dz)) * 30;
    s.vz = (dz / Math.hypot(dx, dz)) * 30;
    s.speed = 30;

    let minKph = Infinity;
    for (let f = 0; f < 200; f++) {
      stepCarPhysics(s, { ...IDLE_INPUT, throttle: true, boost: app.boost }, 1 / 60, map, grid);
      if (f > 5) minKph = Math.min(minKph, s.speed * 3.6);
    }
    assert.ok(minKph > 60, `${app.name}: expected no invisible wall stall, minKph=${minKph.toFixed(1)}`);
    assert.ok(s.y > 2.5, `${app.name}: expected car to stay elevated across fork, y=${s.y.toFixed(2)}`);
  }
});

test('v0.8.1 Xinyi Street elevated curve blocks nearby low ramp from disabling guardrails', () => {
  const diskRaw = JSON.parse(fs.readFileSync('public/map_data_v2.json', 'utf8'));
  const map = parseAndNormalizeMapData(diskRaw);
  const grid = buildBuildingSpatialGrid(map.buildings);

  // Car on actual R220 信义街 curve (725.6, -818.5, y=3.26) sliding hard outward toward R515/R206
  const s = createInitialCarState({ x: 725.6, y: 3.26, z: -818.5, yaw: 1.5, onBridge: true }, 'car');
  s.vx = -16;
  s.vz = -12;
  s.speed = Math.hypot(s.vx, s.vz);

  let hitRail = false;
  for (let f = 0; f < 60; f++) {
    stepCarPhysics(s, { ...IDLE_INPUT, throttle: true }, 1 / 60, map, grid);
    if (s.guardrailHit) hitRail = true;
  }
  assert.ok(hitRail, 'expected outer guardrail on Xinyi curve to catch the sliding car');
  assert.ok(s.y > 2.8, `expected car on Xinyi curve to remain on upper deck (y>2.8), y=${s.y.toFixed(2)}`);
});

test('v0.8.1 Kuixing Bridge westbound ramp maintains continuous height with zero deck sinking', () => {
  const diskRaw = JSON.parse(fs.readFileSync('public/map_data_v2.json', 'utf8'));
  const map = parseAndNormalizeMapData(diskRaw);
  const grid = buildBuildingSpatialGrid(map.buildings);

  // Drive west along Kuixing Bridge (R187) starting from (-450, -487) toward (-700, -454) at ~80 km/h
  const s = createInitialCarState({ x: -580, y: 3.26, z: -483.5, yaw: Math.PI / 2, onBridge: true }, 'car');
  const dx = -700.9 - (-580);
  const dz = -454.2 - (-483.5);
  s.yaw = Math.atan2(-dx, -dz);
  s.vx = (dx / Math.hypot(dx, dz)) * 22;
  s.vz = (dz / Math.hypot(dx, dz)) * 22;
  s.speed = 22;

  let prevY = s.y;
  let maxDrop = 0;
  for (let f = 0; f < 340; f++) {
    stepCarPhysics(s, { ...IDLE_INPUT, throttle: true }, 1 / 60, map, grid);
    const drop = prevY - s.y;
    if (drop > maxDrop) maxDrop = drop;
    prevY = s.y;
  }
  assert.ok(maxDrop < 0.35, `expected smooth continuous Kuixing westbound descent, maxDrop=${maxDrop.toFixed(3)}`);
});

test('v0.8.1 teleport presets 1/2/3 zero velocity and place cleanly on bridges & dry Yangtze bank', () => {
  const diskRaw = JSON.parse(fs.readFileSync('public/map_data_v2.json', 'utf8'));
  const map = parseAndNormalizeMapData(diskRaw);
  const grid = buildBuildingSpatialGrid(map.buildings);

  const s = createInitialCarState({ x: 0, y: 0.24, z: 0, yaw: 0 }, 'car');

  // Preset 1: Qiansimen Bridge
  s.vx = 30; s.isBoosting = true;
  const p1 = teleportCarToPreset(s, map, grid, 1);
  assert.equal(s.speed, 0);
  assert.equal(s.isBoosting, false);
  assert.equal(p1.onBridge, true);
  assert.ok(s.y > 2.5, `expected Qiansimen teleport elevated, y=${s.y}`);
  assert.ok(p1.road.n.includes('千厮门'), `expected Qiansimen road name, got ${p1.road.n}`);

  // Preset 2: Huanghuayuan Bridge
  s.vx = 25; s.isDrifting = true;
  const p2 = teleportCarToPreset(s, map, grid, 2);
  assert.equal(s.speed, 0);
  assert.equal(s.isDrifting, false);
  assert.equal(p2.onBridge, true);
  assert.ok(s.y > 2.5, `expected Huanghuayuan teleport elevated, y=${s.y}`);
  assert.ok(p2.road.n.includes('黄花园'), `expected Huanghuayuan road name, got ${p2.road.n}`);
  assert.ok(Math.abs(s.x) <= map.halfSize - 55 && Math.abs(s.z) <= map.halfSize - 55);

  // Preset 3: Dry Yangtze riverbank road
  const p3 = teleportCarToPreset(s, map, grid, 3);
  assert.equal(s.speed, 0);
  assert.equal(p3.onBridge, false);
  assert.equal(pointInWater(s.x, s.z, map.water), false, 'Yangtze teleport must NOT start inside water');
  assert.equal(isPointInsideAnyBuilding(grid, s.x, s.z, 1.5), false, 'Yangtze teleport must NOT overlap building');
  assert.ok(Math.abs(s.x) <= map.halfSize - 100 && Math.abs(s.z) <= map.halfSize - 100);
});

test('v0.9.0 hollow tunnel chains merge connected tu===1 segments and expose portals only at open ends', () => {
  const diskRaw = JSON.parse(fs.readFileSync('public/map_data_v2.json', 'utf8'));
  const map = parseAndNormalizeMapData(diskRaw);
  const net = buildTunnelChains(map.roads, TUNNEL_CONNECT_EPS);

  const tunnelRoadCount = map.roads.filter((r) => r.isTunnel && !r.isBridge).length;
  assert.equal(tunnelRoadCount, 57, `expected 57 tunnel road segments, got ${tunnelRoadCount}`);
  assert.equal(net.chains.length, 21, `expected 21 merged continuous tunnel chains (incl. T-junctions), got ${net.chains.length}`);
  assert.equal(net.portals.length, 52, `expected 52 genuine external open-air tunnel portals, got ${net.portals.length}`);
  assert.ok(TUNNEL_INNER_HEIGHT >= 7.2, `expected tunnel inner height >= 7.2m, got ${TUNNEL_INNER_HEIGHT}`);

  for (const road of map.roads) {
    if (!road.isTunnel || road.isBridge) continue;
    const innerHw = getTunnelInnerHalfWidth(road);
    assert.ok(
      innerHw >= road.width * 0.5 + 1.2 - 1e-6,
      `expected inner half-width >= roadHalfWidth + 1.2m for ${road.n}`
    );
  }

  for (const portal of net.portals) {
    const len = Math.hypot(portal.outX, portal.outZ);
    assert.ok(Math.abs(len - 1) < 1e-3, 'expected normalized outward portal vector');
  }
});

test('v0.9.0 teleport presets 4 (Xinyi ramp) and 5 (tunnel portal) zero velocity and aim accurately', () => {
  const diskRaw = JSON.parse(fs.readFileSync('public/map_data_v2.json', 'utf8'));
  const map = parseAndNormalizeMapData(diskRaw);
  const grid = buildBuildingSpatialGrid(map.buildings);
  const net = buildTunnelChains(map.roads, 6.0);

  const s = createInitialCarState({ x: 0, y: 0.24, z: 0, yaw: 0 }, 'car');

  // Preset 4: Xinyi Street ramp straight approach
  s.vx = 22;
  s.isBoosting = true;
  const p4 = teleportCarToPreset(s, map, grid, 4);
  assert.equal(s.speed, 0);
  assert.equal(s.vx, 0);
  assert.equal(s.vz, 0);
  assert.equal(s.isBoosting, false);
  assert.ok(p4.road.n.includes('信义街'), `expected Xinyi Street ramp, got ${p4.road.n}`);
  assert.ok(p4.road.isBridge || p4.road.isRamp, 'expected preset 4 on elevated ramp');

  // Preset 5: Outside exposed tunnel portal facing strictly INWARD in open daylight
  s.vx = 18;
  s.isDrifting = true;
  const p5 = teleportCarToPreset(s, map, grid, 5);
  assert.equal(s.speed, 0);
  assert.equal(s.vx, 0);
  assert.equal(s.vz, 0);
  assert.equal(s.isDrifting, false);
  assert.equal(pointInWater(s.x, s.z, map.water), false, 'tunnel portal teleport must be dry');
  assert.equal(isPointInsideAnyBuilding(grid, s.x, s.z, 1.5), false, 'tunnel portal teleport must clear buildings');
  assert.ok(
    p5.road.n.includes('临江门') ||
      p5.road.n.includes('朝天门') ||
      p5.road.n.includes('千厮门') ||
      p5.road.n.includes('东水门'),
    `expected named Chongqing tunnel portal, got ${p5.road.n}`
  );
  const spawnSurf = querySurfaceHeight(map, s.x, s.z, 0.24, 3.0);
  assert.equal(spawnSurf.onBridge, false, 'tunnel portal teleport must not sit on an elevated bridge hump');
  assert.equal(Boolean(spawnSurf.road?.isTunnel), false, 'tunnel portal teleport must start in open daylight outside tunnel');

  let bestDist = Infinity;
  let bestPortal = net.portals[0];
  for (const portal of net.portals) {
    const d = Math.hypot(s.x - portal.x, s.z - portal.z);
    if (d < bestDist) {
      bestDist = d;
      bestPortal = portal;
    }
  }
  assert.ok(bestDist >= 25 && bestDist <= 42, `expected ~32-35m from portal opening, got ${bestDist.toFixed(1)}m`);
  const fwdX = -Math.sin(s.yaw);
  const fwdZ = -Math.cos(s.yaw);
  const inwardDot = fwdX * -bestPortal.outX + fwdZ * -bestPortal.outZ;
  assert.ok(inwardDot > 0.95, `expected car facing directly INTO tunnel portal, dot=${inwardDot.toFixed(3)}`);
});

test('v0.9.1 guardrail collision accounts for vehicle half-width on Qiansimen & Huanghuayuan bridges (zero water overhang)', () => {
  const diskRaw = JSON.parse(fs.readFileSync('public/map_data_v2.json', 'utf8'));
  const map = parseAndNormalizeMapData(diskRaw);
  const grid = buildBuildingSpatialGrid(map.buildings);

  assert.equal(CAR_HALF_WIDTH, 1.0);
  assert.equal(SCOOTER_HALF_WIDTH, 0.55);

  const distToRoad = (road: (typeof map.roads)[number], x: number, z: number) => {
    let best = Infinity;
    for (let i = 0; i < road.p.length - 1; i++) {
      const d = Math.sqrt(
        closestPointOnSeg2D(x, z, road.p[i][0], road.p[i][1], road.p[i + 1][0], road.p[i + 1][1]).distSq
      );
      if (d < best) best = d;
    }
    return best;
  };

  for (const preset of [1, 2] as const) {
    for (const vt of ['car', 'scooter'] as const) {
      for (const dir of ['left', 'right'] as const) {
        const s = createInitialCarState({ x: 0, y: 0.24, z: 0, yaw: 0 }, vt);
        const m = teleportCarToPreset(s, map, grid, preset);
        const hw = m.road.width * 0.5;
        const maxCenterAllowed = Math.max(2.2, hw - getVehicleHalfWidth(vt) - 0.15);

        let maxDist = 0;
        let railHits = 0;
        for (let f = 0; f < 160; f++) {
          stepCarPhysics(
            s,
            {
              ...IDLE_INPUT,
              throttle: true,
              boost: true,
              left: dir === 'left' && f > 20 && f < 95,
              right: dir === 'right' && f > 20 && f < 95,
            },
            1 / 60,
            map,
            grid
          );
          if (s.guardrailHit) railHits++;
          maxDist = Math.max(maxDist, distToRoad(m.road, s.x, s.z));
        }

        assert.ok(railHits > 0, `preset ${preset} ${vt} ${dir}: expected guardrail scrape contact`);
        assert.ok(
          maxDist <= maxCenterAllowed + 0.03,
          `preset ${preset} ${vt} ${dir}: car center exceeded ${maxCenterAllowed.toFixed(2)}m (got ${maxDist.toFixed(3)}m)`
        );
        assert.ok(s.y > 2.8, `preset ${preset} ${vt} ${dir}: expected vehicle to remain elevated, y=${s.y}`);
      }
    }
  }
});

test('v0.9.1 single-source visualGuardrailSegments blocks Xinyi Street R220 from crossing onto adjacent viaducts', () => {
  const diskRaw = JSON.parse(fs.readFileSync('public/map_data_v2.json', 'utf8'));
  const map = parseAndNormalizeMapData(diskRaw);
  const grid = buildBuildingSpatialGrid(map.buildings);

  const sharedA = getMapVisualGuardrailSegments(map);
  const sharedB = getMapVisualGuardrailSegments(map);
  assert.strictEqual(sharedA, sharedB, 'expected single cached visualGuardrailSegments reference');
  assert.ok(sharedA.length > 5000, `expected comprehensive guardrail segment list, got ${sharedA.length}`);

  const r220 = map.roads[220];
  assert.ok(r220 && r220.n.includes('信义街'));
  const r87 = map.roads[87];

  const distToRoad = (road: (typeof map.roads)[number], x: number, z: number) => {
    let best = Infinity;
    for (let i = 0; i < road.p.length - 1; i++) {
      const d = Math.sqrt(
        closestPointOnSeg2D(x, z, road.p[i][0], road.p[i][1], road.p[i + 1][0], road.p[i + 1][1]).distSq
      );
      if (d < best) best = d;
    }
    return best;
  };

  const s = createInitialCarState({ x: 0, y: 0.24, z: 0, yaw: 0 }, 'car');
  teleportCarToPreset(s, map, grid, 4);

  let maxD220 = 0;
  let minSlideKmh = Infinity;
  for (let f = 1; f <= 410; f++) {
    stepCarPhysics(s, { ...IDLE_INPUT, throttle: true }, 1 / 60, map, grid);
    const d220 = distToRoad(r220, s.x, s.z);
    const d87 = distToRoad(r87, s.x, s.z);
    if (d87 > 10) {
      maxD220 = Math.max(maxD220, d220);
      if (f > 60) minSlideKmh = Math.min(minSlideKmh, s.speed * 3.6);
    }
  }

  assert.ok(
    maxD220 <= 3.4,
    `expected car to stay strictly inside R220 outer guardrail (<= 3.35m), got ${maxD220.toFixed(3)}m`
  );
  assert.ok(
    minSlideKmh >= 45,
    `expected smooth tangent sliding along R220 curve without snagging, minSlideKmh=${minSlideKmh.toFixed(1)}`
  );
  assert.ok(s.y > 2.8, `expected car to remain elevated on R220, y=${s.y.toFixed(2)}`);
});

test('v1.0.3 36m grounded & underwater bridge piers, thick 1.75m box girders, and tower/side pier caps extend uniformly to y = -10.2m beneath y = -4.2m water with waterline bands', () => {
  const diskRaw = JSON.parse(fs.readFileSync('public/map_data_v2.json', 'utf8'));
  const map = parseAndNormalizeMapData(diskRaw);
  const piers = collectBridgePierSpecs(map.roads, map.water);

  assert.equal(WATER_Y, -4.2);
  assert.equal(WATER_SURFACE_Y, WATER_Y);
  assert.equal(BRIDGE_PIER_SPACING, 36.0);
  assert.equal(BRIDGE_PIER_TOP_OFFSET, 1.4);
  assert.ok(Math.abs(BRIDGE_PIER_BOTTOM_Y - (WATER_Y - 6.0)) < 1e-6);
  assert.ok(Math.abs(BRIDGE_TOWER_CAP_BOTTOM_Y - (WATER_Y - 6.0)) < 1e-6);
  assert.equal(BRIDGE_SIDE_CAP_TOP_Y, -1.6);
  assert.ok(Math.abs(BRIDGE_WATERLINE_BAND_BOTTOM_Y - (WATER_Y - 0.3)) < 1e-6);
  assert.ok(Math.abs(BRIDGE_WATERLINE_BAND_TOP_Y - (WATER_Y + 0.55)) < 1e-6);
  assert.equal(BRIDGE_BOX_GIRDER_TOP_OFFSET, 0.05);
  assert.equal(BRIDGE_BOX_GIRDER_BOTTOM_OFFSET, 1.8);
  assert.equal(BRIDGE_BOX_GIRDER_WIDTH_RATIO, 0.96);
  assert.equal(BRIDGE_TOWER_LEG_BOTTOM_Y, 0.2);

  // Explicit placeVertical verification for main tower concrete pile cap (topY=0.8, bottomY=-10.2)
  const capSpan = placeVertical(BRIDGE_TOWER_CAP_TOP_Y, BRIDGE_TOWER_CAP_BOTTOM_Y);
  assert.equal(capSpan.topY, 0.8);
  assert.ok(Math.abs(capSpan.bottomY - -10.2) < 1e-6);
  assert.ok(Math.abs(capSpan.height - 11.0) < 1e-6);
  assert.ok(Math.abs(capSpan.centerY - -4.7) < 1e-6);

  // Explicit placeVertical verification for monolithic side pier pedestal (topY=-1.6, bottomY=-10.2)
  const sideCapSpan = placeVertical(BRIDGE_SIDE_CAP_TOP_Y, BRIDGE_PIER_BOTTOM_Y);
  assert.ok(Math.abs(sideCapSpan.bottomY - -10.2) < 1e-6);
  assert.ok(Math.abs(sideCapSpan.height - 8.6) < 1e-6);
  assert.ok(Math.abs(sideCapSpan.centerY - -5.9) < 1e-6);

  // Explicit placeVertical verification for wet waterline immersion band (-4.5m .. -3.65m)
  const wlSpan = placeVertical(BRIDGE_WATERLINE_BAND_TOP_Y, BRIDGE_WATERLINE_BAND_BOTTOM_Y);
  assert.ok(Math.abs(wlSpan.height - 0.85) < 1e-6);

  // Explicit placeVertical verification for Qiansimen main span box girder (deckY = 3.28m)
  const qsmAnchor = findIconicBridgeTowerAnchor(map.roads, map.water, '千厮门');
  assert.ok(qsmAnchor, 'expected Qiansimen bridge tower anchor');
  const girderSpan = placeVertical(
    qsmAnchor!.deckY - BRIDGE_BOX_GIRDER_TOP_OFFSET,
    qsmAnchor!.deckY - BRIDGE_BOX_GIRDER_BOTTOM_OFFSET
  );
  assert.ok(Math.abs(girderSpan.height - 1.75) < 1e-6, `expected 1.75m thick box girder, got ${girderSpan.height}`);
  assert.ok(girderSpan.topY > 3.1 && girderSpan.bottomY < 1.6);

  const qsmWater = piers.filter((p) => p.roadName.includes('千厮门') && p.overWater);
  const hhyWater = piers.filter((p) => p.roadName.includes('黄花园') && p.overWater);

  assert.ok(qsmWater.length >= 20, `expected >= 20 Qiansimen water piers at 36m spacing, got ${qsmWater.length}`);
  assert.ok(hhyWater.length >= 25, `expected >= 25 Huanghuayuan water piers at 36m spacing, got ${hhyWater.length}`);
  for (const pier of piers) {
    assert.ok(
      Math.abs(pier.bottomY - -10.2) < 1e-6,
      'every pier & side cap must plunge continuously to y = -10.2m (6.0m below -4.2m river surface)'
    );
    assert.ok(
      Math.abs(pier.topY - (pier.deckY - 1.4)) < 1e-6,
      'every pier top must meet box girder underside at deckY - 1.4m'
    );
    // Ensure no side pier pokes out of Qiansimen main tower concrete pile cap
    const towerDist = Math.hypot(pier.x - qsmAnchor!.centerX, pier.z - qsmAnchor!.centerZ);
    assert.ok(
      towerDist >= 11.4,
      `redundant side pier fell inside Qiansimen main tower cap at dist=${towerDist.toFixed(2)}m`
    );
  }
});

test('v0.9.2 single-source tunnelWallSegments blocks repeated wall scraping inside 临江门地下道 without escaping outside', () => {
  const diskRaw = JSON.parse(fs.readFileSync('public/map_data_v2.json', 'utf8'));
  const map = parseAndNormalizeMapData(diskRaw);
  const grid = buildBuildingSpatialGrid(map.buildings);

  const wallsA = getMapTunnelWallSegments(map);
  const wallsB = getMapTunnelWallSegments(map);
  assert.strictEqual(wallsA, wallsB, 'expected cached single-source tunnelWallSegments reference');
  assert.ok(wallsA.length > 800, `expected comprehensive tunnel wall segments, got ${wallsA.length}`);

  const distToAnyTunnelCenter = (x: number, z: number) => {
    let bestOverflow = Infinity;
    for (const r of map.roads) {
      if (!r.isTunnel || r.isBridge) continue;
      const innerHw = getTunnelInnerHalfWidth(r);
      for (let i = 0; i < r.p.length - 1; i++) {
        const d = Math.sqrt(
          closestPointOnSeg2D(x, z, r.p[i][0], r.p[i][1], r.p[i + 1][0], r.p[i + 1][1]).distSq
        );
        const overflow = d - innerHw;
        if (overflow < bestOverflow) bestOverflow = overflow;
      }
    }
    return bestOverflow;
  };

  for (const vt of ['car', 'scooter'] as const) {
    for (const scrapeDir of ['right', 'left'] as const) {
      const s = createInitialCarState({ x: 0, y: 0.24, z: 0, yaw: 0 }, vt);
      teleportCarToPreset(s, map, grid, 5);
      const carHalfW = getVehicleHalfWidth(vt);

      // Drive cleanly from open portal approach straight into 临江门地下道
      let enteredFrame = -1;
      for (let f = 0; f < 100; f++) {
        stepCarPhysics(s, { ...IDLE_INPUT, throttle: true }, 1 / 60, map, grid);
        if (enteredFrame < 0 && isPointInsideTunnel(map.roads, s.x, s.z, s.y)) {
          enteredFrame = f;
        }
      }
      assert.ok(enteredFrame >= 0, `${vt}: expected unobstructed entry through open 临江门地下道 portal`);
      assert.equal(isPointInsideTunnel(map.roads, s.x, s.z, s.y), true, `${vt}: expected car well inside tunnel`);

      // Multi-round aggressive wall scraping: steer hard into wall with throttle + nitro for 300 frames
      let wallHits = 0;
      let maxCenterLimitViolation = -Infinity;
      for (let f = 0; f < 300; f++) {
        const steerPhase = f % 40 < 28;
        stepCarPhysics(
          s,
          {
            ...IDLE_INPUT,
            throttle: true,
            boost: true,
            right: scrapeDir === 'right' && steerPhase,
            left: scrapeDir === 'left' && steerPhase,
          },
          1 / 60,
          map,
          grid
        );
        if (s.guardrailHit) wallHits++;
        // Vehicle center must stay strictly <= innerHalfWidth - carHalfWidth - 0.15 (never escape outside!)
        const overflowFromInnerWall = distToAnyTunnelCenter(s.x, s.z);
        const limitViolation = overflowFromInnerWall + carHalfW + 0.15;
        if (limitViolation > maxCenterLimitViolation) {
          maxCenterLimitViolation = limitViolation;
        }
        assert.equal(
          isPointInsideTunnel(map.roads, s.x, s.z, s.y),
          true,
          `${vt} ${scrapeDir} f=${f}: car escaped tunnel wall at (${s.x.toFixed(1)}, ${s.z.toFixed(1)})`
        );
      }

      assert.ok(wallHits > 10, `${vt} ${scrapeDir}: expected repeated tunnel wall scrape contacts, got ${wallHits}`);
      assert.ok(
        maxCenterLimitViolation <= 0.05,
        `${vt} ${scrapeDir}: car center exceeded innerHalfWidth - carHalfWidth - 0.15 by ${maxCenterLimitViolation.toFixed(3)}m`
      );
      assert.ok(s.speed > 10, `${vt} ${scrapeDir}: expected smooth tangent sliding along tunnel wall, speed=${s.speed.toFixed(1)}`);
    }
  }

  // Verify direct enforceTunnelWallCollisions deducts ~12% speed on hard angled wall contact
  const r424 = map.roads.find((r) => r.isTunnel && r.n.includes('临江门地下道') && r.p.length >= 2)!;
  const [ax, az] = r424.p[0];
  const [bx, bz] = r424.p[1];
  const dx = bx - ax;
  const dz = bz - az;
  const len = Math.hypot(dx, dz);
  const ux = dx / len;
  const uz = dz / len;
  const perpX = -uz;
  const perpZ = ux;
  const innerHw = getTunnelInnerHalfWidth(r424);
  const testState = createInitialCarState(
    {
      x: ax + ux * 20 + perpX * (innerHw - 0.4),
      y: 0.24,
      z: az + uz * 20 + perpZ * (innerHw - 0.4),
      yaw: Math.atan2(-ux, -uz),
    },
    'car'
  );
  testState.vx = ux * 28 + perpX * 8;
  testState.vz = uz * 28 + perpZ * 8;
  const prevX = ax + ux * 19.5 + perpX * (innerHw - 1.3);
  const prevZ = az + uz * 19.5 + perpZ * (innerHw - 1.3);
  const res = enforceTunnelWallCollisions(testState, map, prevX, prevZ);
  assert.equal(res.hit, true);
  const afterSpeed = Math.hypot(testState.vx, testState.vz);
  assert.ok(afterSpeed >= 23 && afterSpeed <= 27, `expected ~88% tangent slide speed (-12% loss), got ${afterSpeed.toFixed(2)}`);
});

test('v0.9.2 tunnel chase camera clamps within ±(innerHalfWidth - 1.9) and keeps player->camera LOS clear of tunnelWallSegments', () => {
  const diskRaw = JSON.parse(fs.readFileSync('public/map_data_v2.json', 'utf8'));
  const map = parseAndNormalizeMapData(diskRaw);
  const wallSegs = getMapTunnelWallSegments(map);

  assert.equal(TUNNEL_CAMERA_WALL_MARGIN, 1.9);

  // Use first segment of 临江门地下道 (R424, width = 9 -> innerHw = 5.70m -> maxAllowed = 3.80m)
  const r424 = map.roads.find((r) => r.isTunnel && r.n.includes('临江门地下道') && r.p.length >= 2)!;
  assert.ok(r424, 'expected 临江门地下道 tunnel road');
  const [ax, az] = r424.p[0];
  const [bx, bz] = r424.p[1];
  const dx = bx - ax;
  const dz = bz - az;
  const len = Math.hypot(dx, dz);
  const ux = dx / len;
  const uz = dz / len;
  const perpX = -uz;
  const perpZ = ux;

  const innerHw = Math.max(5.2, r424.width * 0.5 + 1.2);
  const carX = ax + ux * (len * 0.5) + perpX * (innerHw - 1.15);
  const carZ = az + uz * (len * 0.5) + perpZ * (innerHw - 1.15);

  // Camera swinging right into/past the right tunnel wall (lat = innerHw + 0.8)
  const rawCamX = ax + ux * (len * 0.35) + perpX * (innerHw + 0.8);
  const rawCamZ = az + uz * (len * 0.35) + perpZ * (innerHw + 0.8);

  const clamped = clampCameraInsideTunnel(
    map.roads,
    rawCamX,
    rawCamZ,
    carX,
    carZ,
    TUNNEL_CAMERA_WALL_MARGIN,
    wallSegs
  );
  assert.equal(clamped.clamped, true, 'expected wall-clipping tunnel camera to be clamped inward');
  const expectedMax = Math.max(0.4, innerHw - 1.9);
  assert.ok(
    Math.abs(clamped.lateralOffset) <= expectedMax + 1e-4,
    `expected clamped lateral offset <= ${expectedMax.toFixed(2)}m, got ${clamped.lateralOffset.toFixed(3)}m`
  );
  // Longitudinal position along the straight tunnel must be preserved (no forward snap!)
  const origAlong = (rawCamX - ax) * ux + (rawCamZ - az) * uz;
  const newAlong = (clamped.x - ax) * ux + (clamped.z - az) * uz;
  assert.ok(Math.abs(newAlong - origAlong) < 0.01, 'expected longitudinal camera distance preserved');

  // Verify player -> camera sightline crosses ZERO tunnelWallSegments even when raw camera is outside wall!
  const crossCheck = (p1x: number, p1z: number, p2x: number, p2z: number, s: (typeof wallSegs)[number]) => {
    const rx = p2x - p1x;
    const rz = p2z - p1z;
    const sx = s.bx - s.ax;
    const sz = s.bz - s.az;
    const denom = rx * sz - rz * sx;
    if (Math.abs(denom) < 1e-8) return false;
    const t = ((s.ax - p1x) * sz - (s.az - p1z) * sx) / denom;
    const u = ((s.ax - p1x) * rz - (s.az - p1z) * rx) / denom;
    return t > 0.02 && t <= 1.0 && u >= 0 && u <= 1;
  };
  for (const w of wallSegs) {
    assert.equal(
      crossCheck(carX, carZ, clamped.x, clamped.z, w),
      false,
      'expected player -> camera sightline to cross zero tunnelWallSegments'
    );
  }
});

test('v0.9.3 merges <=16m tunnels ignoring road name differences with consistent widths and zero interior portals', () => {
  assert.equal(TUNNEL_CONNECT_EPS, 16.0);
  assert.ok(TUNNEL_WALL_VERTEX_OVERLAP >= 0.4, `expected >= 0.4m vertex overlap, got ${TUNNEL_WALL_VERTEX_OVERLAP}`);

  // Synthetic test: two differently named tu===1 tunnels separated by 14m (<= 16m) and different widths
  const synMap = parseAndNormalizeMapData({
    meta: { halfSize: 600 },
    roads: [
      { t: 'secondary_link', p: [[-120, 0], [-7, 0]], n: '臨江門地下道', l: 2, tu: 1 },
      { t: 'secondary', p: [[7, 0], [120, 0]], n: '石灰市地下道', l: 3, tu: 1 },
    ],
    buildings: [],
  });
  const synNet = getMapTunnelNetwork(synMap);
  assert.equal(synNet.chains.length, 1, 'expected <=16m tunnels with different names to merge into 1 chain');
  assert.equal(synNet.portals.length, 2, 'expected strictly 2 external portals and ZERO interior portal between linked tunnels');
  assert.equal(synNet.connectors.length, 1, 'expected 1 smooth gap connector segment bridging the 14m gap');
  const hw0 = synNet.roadVertexHalfWidths.get(0)!;
  const hw1 = synNet.roadVertexHalfWidths.get(1)!;
  assert.ok(
    Math.abs(hw0[hw0.length - 1] - hw1[0]) < 1e-6,
    `expected seamless consistent inner half-width across merged junction (${hw0[hw0.length - 1]} vs ${hw1[0]})`
  );

  // Real Chongqing map: 临江门地下道 + 石灰市地下道 + 解放碑地下环道 + 凤凰门地下道 + 太平门 + 储奇门 all merge with ZERO interior portals
  const diskRaw = JSON.parse(fs.readFileSync('public/map_data_v2.json', 'utf8'));
  const map = parseAndNormalizeMapData(diskRaw);
  const net = getMapTunnelNetwork(map);
  const walls = getMapTunnelWallSegments(map);

  const ringChain = net.chains.find((c) => c.roadIndices.includes(424))!;
  assert.ok(ringChain, 'expected 临江门地下道 chain');
  for (const idx of [424, 422, 423, 166, 441, 440, 439, 442, 425, 170, 426, 326, 167, 169]) {
    assert.ok(
      ringChain.roadIndices.includes(idx),
      `expected road R${idx} (${map.roads[idx].n}) merged into continuous 临江门-石灰市-解放碑 tunnel chain`
    );
  }

  // Zero portals at any interior junction between 临江门, 石灰市, 解放碑, 凤凰门, 太平门, 储奇门
  const badInteriorPortals = net.portals.filter(
    (p) =>
      (p.roadIdx === 166 && p.end === 1) ||
      p.roadIdx === 441 ||
      p.roadIdx === 440 ||
      p.roadIdx === 439 ||
      p.roadIdx === 442 ||
      (p.roadIdx === 426 && p.end === 0) ||
      (p.roadIdx === 167 && p.end === 0) ||
      (p.roadIdx === 169 && p.end === 1)
  );
  assert.equal(badInteriorPortals.length, 0, 'expected zero interior portals/arches between connected underground roads');

  // Verify flush consistent inner half-width at R166 -> R441 -> R440 transitions
  const r166Hw = net.roadVertexHalfWidths.get(166)!;
  const r441Hw = net.roadVertexHalfWidths.get(441)!;
  const r440Hw = net.roadVertexHalfWidths.get(440)!;
  assert.ok(Math.abs(r166Hw[r166Hw.length - 1] - r441Hw[0]) < 1e-6, 'expected zero width step at R166->R441');
  assert.ok(Math.abs(r441Hw[r441Hw.length - 1] - r440Hw[0]) < 1e-6, 'expected zero width step at R441->R440');

  // Verify wall corners at R166->R441 (-327.8, -104.3) and R441->R440 (-326.8, -47.1) meet tightly (<= 0.25m)
  const r166Right = walls.filter((w) => w.roadIdx === 166 && w.side === 1);
  const r441Right = walls.filter((w) => w.roadIdx === 441 && w.side === 1);
  const end166 = r166Right[r166Right.length - 1];
  const start441 = r441Right[0];
  const cornerGap = Math.hypot(end166.bx - start441.ax, end166.bz - start441.az);
  assert.ok(cornerGap <= 0.25, `expected airtight corner join at 临江门->石灰市 right wall (<= 0.25m), got ${cornerGap.toFixed(3)}m`);
});

test('v0.9.3 building tunnel clearance elevates tunnel-overpass buildings, removes 22m portal blockers, and clears full [5] right-wall run', () => {
  const diskRaw = JSON.parse(fs.readFileSync('public/map_data_v2.json', 'utf8'));
  const map = parseAndNormalizeMapData(diskRaw);
  const net = getMapTunnelNetwork(map);
  const stats = applyBuildingTunnelClearance(map.buildings, map.roads, net);
  const grid = buildBuildingSpatialGrid(map.buildings);

  assert.ok(stats.elevatedCount >= 60, `expected >= 60 elevated tunnel-overpass buildings, got ${stats.elevatedCount}`);
  assert.ok(stats.portalRemovedCount >= 4, `expected >= 4 portal-corridor cleared buildings, got ${stats.portalRemovedCount}`);

  // Confirm the buildings that previously blocked 石灰市地下道 (#906, #905, #907, #201) are elevated with ground collision disabled
  for (const bi of [906, 905, 907, 201]) {
    const b = map.buildings[bi];
    assert.equal(b.tunnelClearance, 'elevated', `expected building #${bi} to be elevated above 石灰市地下道`);
    assert.equal(b.baseY, TUNNEL_BUILDING_BASE_Y);
    assert.equal(
      isPointInsideAnyBuilding(grid, b.cx, b.cz, 0, 0.24),
      false,
      `expected ground-height collision (y=0.24 < 7.2m) disabled for elevated building #${bi}`
    );
  }

  // Confirm building #97 blocking 凤凰门地下道 exit portal (R326:e1) is removed from spatial grid
  assert.equal(map.buildings[97].tunnelClearance, 'portal_removed');

  // Drive straight down 石灰市地下道 (R441 -> R440 -> R439 -> R442 -> R170 -> 凤凰门地下道) -> must never stall at 0 km/h!
  const sStraight = createInitialCarState({ x: -327.8, y: 0.24, z: -100, yaw: Math.PI }, 'car');
  let straightExited = false;
  let straightExitRoad = '';
  let straightBuildingHits = 0;
  for (let f = 0; f < 2600; f++) {
    const right = sStraight.z > 375 && f % 3 === 0;
    stepCarPhysics(sStraight, { ...IDLE_INPUT, throttle: true, right }, 1 / 60, map, grid);
    if (sStraight.collided) straightBuildingHits++;
    if (!isPointInsideTunnel(map.roads, sStraight.x, sStraight.z, sStraight.y, net)) {
      straightExited = true;
      straightExitRoad = findNearestRoad(map, sStraight.x, sStraight.z).road.n;
      break;
    }
  }
  assert.equal(straightExited, true, 'expected unobstructed exit down 石灰市地下道 -> 解放碑地下环道 -> 凤凰门地下道');
  assert.equal(straightBuildingHits, 0, 'expected zero building collisions along 石灰市地下道');
  assert.equal(straightExitRoad, '凤凰门出口', `expected exit onto 凤凰门出口, got ${straightExitRoad}`);

  // Drive from Preset [5] (临江门地下道) hugging the right wall continuously until exiting into open air!
  const sHug = createInitialCarState({ x: 0, y: 0.24, z: 0, yaw: 0 }, 'car');
  teleportCarToPreset(sHug, map, grid, 5);
  let entered = false;
  let exited = false;
  let minKmh = Infinity;
  let exitStreet = '';
  for (let f = 0; f < 4000; f++) {
    stepCarPhysics(sHug, { ...IDLE_INPUT, throttle: true, right: f >= 90 && f % 3 === 0 }, 1 / 60, map, grid);
    const inTun = isPointInsideTunnel(map.roads, sHug.x, sHug.z, sHug.y, net);
    if (inTun && !entered) entered = true;
    if (entered && !exited) {
      if (!inTun) {
        exited = true;
        exitStreet = findNearestRoad(map, sHug.x, sHug.z).road.n;
        break;
      }
      minKmh = Math.min(minKmh, sHug.speed * 3.6);
    }
  }
  assert.equal(entered, true, 'expected entry into 临江门地下道 from preset [5]');
  assert.equal(exited, true, 'expected full unobstructed right-wall run to exit tunnel into open air');
  assert.ok(minKmh >= 35, `expected smooth driving without stalling (minKmh >= 35), got ${minKmh.toFixed(1)}`);
  assert.equal(exitStreet, '凤凰门出口', `expected exit street 凤凰门出口, got ${exitStreet}`);
});

test('v0.9.3 3-point tunnel camera anti-occlusion keeps center/rearLeft/rearRight >= 0.75m clear of walls and portal pillars (>= 3.8m)', () => {
  const diskRaw = JSON.parse(fs.readFileSync('public/map_data_v2.json', 'utf8'));
  const map = parseAndNormalizeMapData(diskRaw);
  const net = getMapTunnelNetwork(map);
  const walls = getMapTunnelWallSegments(map);
  const pillars = getMapTunnelPortalPillars(map);

  assert.equal(TUNNEL_CAMERA_LOS_CLEARANCE, 0.75);
  assert.equal(TUNNEL_CAMERA_MIN_DIST, 3.8);
  assert.ok(pillars.length > 60, `expected portal pillar collision footprints, got ${pillars.length}`);

  // Case 1: Sharp 90-deg right turn at 临江门 (R166) -> 石灰市 (R441) hugging the right corner wall (-334.2, -97.9)
  const cornerCarX = -333.1;
  const cornerCarZ = -94.0;
  const cornerCarYaw = Math.PI; // heading South (+Z) along R441 right wall
  // Raw camera lags behind around the right-wall corner at (-335.6, -99.5)
  const cornerCam = clampCameraInsideTunnel(
    map.roads,
    -335.6,
    -99.5,
    cornerCarX,
    cornerCarZ,
    TUNNEL_CAMERA_WALL_MARGIN,
    walls,
    {
      carYaw: cornerCarYaw,
      carHalfWidth: getVehicleHalfWidth('car'),
      carRearLength: 2.2,
      portalPillars: pillars,
      tunnelNetwork: net,
      clearance: TUNNEL_CAMERA_LOS_CLEARANCE,
      minDist: TUNNEL_CAMERA_MIN_DIST,
    }
  );
  assert.equal(cornerCam.clamped, true, 'expected camera around right corner to pull inward');
  assert.ok(
    cornerCam.minSightlineClearance >= TUNNEL_CAMERA_LOS_CLEARANCE - 1e-3,
    `expected >= 0.75m 3-point sightline clearance around R166->R441 corner, got ${cornerCam.minSightlineClearance.toFixed(3)}m`
  );
  const cornerCamDist = Math.hypot(cornerCam.x - cornerCarX, cornerCam.z - cornerCarZ);
  assert.ok(
    cornerCamDist >= TUNNEL_CAMERA_MIN_DIST - 0.15,
    `expected camera distance >= 3.8m, got ${cornerCamDist.toFixed(2)}m`
  );

  // Case 2: Scraping right past 凤凰门地下道 exit portal (R326:e1) right pillar
  const exitPortal = net.portals.find((p) => p.roadIdx === 326 && p.end === 1)!;
  assert.ok(exitPortal, 'expected 凤凰门地下道 external exit portal');
  const rightX = -exitPortal.outZ;
  const rightZ = exitPortal.outX;
  const exitCarX = exitPortal.x - exitPortal.outX * 1.5 + rightX * (exitPortal.halfWidth - 1.15);
  const exitCarZ = exitPortal.z - exitPortal.outZ * 1.5 + rightZ * (exitPortal.halfWidth - 1.15);
  const exitCarYaw = Math.atan2(-exitPortal.outX, -exitPortal.outZ);
  const rawExitCamX = exitCarX - exitPortal.outX * 5.5 + rightX * 1.2;
  const rawExitCamZ = exitCarZ - exitPortal.outZ * 5.5 + rightZ * 1.2;

  const exitCam = clampCameraInsideTunnel(
    map.roads,
    rawExitCamX,
    rawExitCamZ,
    exitCarX,
    exitCarZ,
    TUNNEL_CAMERA_WALL_MARGIN,
    walls,
    {
      carYaw: exitCarYaw,
      carHalfWidth: getVehicleHalfWidth('car'),
      carRearLength: 2.2,
      portalPillars: pillars,
      tunnelNetwork: net,
      clearance: TUNNEL_CAMERA_LOS_CLEARANCE,
      minDist: TUNNEL_CAMERA_MIN_DIST,
    }
  );
  assert.ok(
    exitCam.minSightlineClearance >= TUNNEL_CAMERA_LOS_CLEARANCE - 1e-3,
    `expected >= 0.75m clearance past exit portal pillar, got ${exitCam.minSightlineClearance.toFixed(3)}m`
  );
});

test('v0.9.3 AI traffic forbids buses from tu===1 tunnels while keeping tunnel small cars centered', () => {
  const diskRaw = JSON.parse(fs.readFileSync('public/map_data_v2.json', 'utf8'));
  const map = parseAndNormalizeMapData(diskRaw);
  const routes = buildTrafficRoutes(map);

  const tunnelRoutes = routes.filter((r) => r.isTunnel);
  const openAirRoutes = routes.filter((r) => !r.isTunnel);
  assert.ok(tunnelRoutes.length > 0, 'expected tunnel traffic routes to exist');
  assert.ok(openAirRoutes.length > 0, 'expected open-air traffic routes to exist');

  for (const r of tunnelRoutes) {
    assert.equal(
      isRouteAllowedForArchetype(r, 'bus'),
      false,
      `AI bus must NEVER be allowed on tunnel route ${r.road.n}`
    );
    assert.equal(isRouteAllowedForArchetype(r, 'sedan'), true);
    assert.equal(isRouteAllowedForArchetype(r, 'taxi'), true);
    assert.equal(r.laneOffset, 0, 'tunnel small cars should stay centered rather than hugging right wall');
  }
  for (const r of openAirRoutes) {
    assert.equal(isRouteAllowedForArchetype(r, 'bus'), true);
  }
});

test('v1.1.2 tunnel exit guidance installs luminous green overhead signs, floor arrows, and portal daylights for Linjiangmen ring exits', () => {
  const diskRaw = JSON.parse(fs.readFileSync('public/map_data_v2.json', 'utf8'));
  const map = parseAndNormalizeMapData(diskRaw);
  const plan = getMapTunnelGuidancePlan(map);

  assert.ok(plan.exitSigns.length >= 150, `Expected >= 150 tunnel exit signs, got ${plan.exitSigns.length}`);
  assert.equal(
    plan.floorArrows.length,
    plan.exitSigns.length,
    'Every overhead exit sign must have a matching luminous floor arrow'
  );
  assert.ok(
    plan.portalDaylights.length >= 40,
    `Expected >= 40 open-air portal daylight spills, got ${plan.portalDaylights.length}`
  );

  for (const s of plan.exitSigns) {
    assert.ok(s.bottomY >= 5.4 - 1e-6, `Sign ${s.id} bottom clearance ${s.bottomY}m must be >= 5.40m`);
    assert.ok(Number.isFinite(s.x) && Number.isFinite(s.y) && Number.isFinite(s.z), `Sign ${s.id} must have finite coordinates`);
    assert.ok(s.title.length > 0 && s.subtitle.length > 0, `Sign ${s.id} must have non-empty title & subtitle`);
  }

  // Verify the main Jiefangbei/Linjiangmen ring (largest chain) has explicit signs and daylight portals
  // for all 4 requested named exits: 鳳凰門出口, 洪崖洞出口, 太平門出口, 臨江門出口
  const net = getMapTunnelNetwork(map);
  const mainChain = [...net.chains].sort((a, b) => b.roadIndices.length - a.roadIndices.length)[0];
  assert.ok(mainChain, 'Expected main Jiefangbei/Linjiangmen underground ring chain');

  const ringSigns = plan.exitSigns.filter((s) => s.chainId === mainChain.id);
  const ringPortals = plan.portalDaylights.filter((p) => p.chainId === mainChain.id);
  assert.ok(ringSigns.length >= 60, `Expected >= 60 exit signs inside main underground ring, got ${ringSigns.length}`);

  const requiredExits = ['鳳凰門出口', '洪崖洞出口', '太平門出口', '臨江門出口'];
  for (const exitLabel of requiredExits) {
    const hasSign = ringSigns.some(
      (s) => s.portalName.includes(exitLabel) || s.title.includes(exitLabel) || (s.secondaryLine?.includes(exitLabel) ?? false)
    );
    const hasPortal = ringPortals.some((p) => p.exitName.includes(exitLabel));
    assert.ok(hasSign, `Main underground ring must have glowing green exit signs guiding to ${exitLabel}`);
    assert.ok(hasPortal, `Main underground ring must have an open-air daylight exit portal for ${exitLabel}`);
  }
});

test('v1.1.2 resolveTunnelWallCollision preserves away-from-wall reverse velocity with 0.12m gap and never stalls at 0 km/h after 84 km/h curved wall crashes', () => {
  assert.equal(WALL_COLLISION_SAFETY_GAP, 0.12);

  const diskRaw = JSON.parse(fs.readFileSync('public/map_data_v2.json', 'utf8'));
  const map = parseAndNormalizeMapData(diskRaw);
  const grid = buildBuildingSpatialGrid(map.buildings);
  const net = getMapTunnelNetwork(map);
  const walls = getMapTunnelWallSegments(map);

  // 1. Direct unit check: a car overlapping a tunnel wall while moving AWAY from the wall
  // must retain 100% of its outward normal speed and receive the 0.12m safety clearance gap.
  const mainChain = [...net.chains].sort((a, b) => b.roadIndices.length - a.roadIndices.length)[0];
  assert.ok(mainChain, 'Expected main tunnel chain');
  const sampleWall = walls.find(
    (w) =>
      mainChain.roadIndices.includes(w.roadIdx) &&
      Math.hypot(w.bx - w.ax, w.bz - w.az) >= 12
  );
  assert.ok(sampleWall, 'Expected >= 12m wall segment inside main tunnel ring');

  const midX = (sampleWall.ax + sampleWall.bx) * 0.5;
  const midZ = (sampleWall.az + sampleWall.bz) * 0.5;
  const wallHitRadius = getVehicleHalfWidth('car') + 0.15;
  // Place car slightly penetrating the wall (0.05m inside tunnel wallHitRadius), moving outward along wall normal
  const startDist = wallHitRadius - 0.05;
  const carX = midX + sampleWall.inNx * startDist;
  const carZ = midZ + sampleWall.inNz * startDist;
  const outwardSpeed = 4.2;
  const directState = createInitialCarState({
    x: carX,
    y: 0.24,
    z: carZ,
    yaw: Math.atan2(sampleWall.inNx, sampleWall.inNz), // nose faces into wall so reversing moves along +inNormal
    onBridge: false,
  });
  directState.vx = sampleWall.inNx * outwardSpeed;
  directState.vz = sampleWall.inNz * outwardSpeed;
  directState.speed = -outwardSpeed;

  const prevX = midX + sampleWall.inNx * (wallHitRadius + 0.5);
  const prevZ = midZ + sampleWall.inNz * (wallHitRadius + 0.5);
  resolveTunnelWallCollision(directState, map, prevX, prevZ, true);

  const dotOutAfter = directState.vx * sampleWall.inNx + directState.vz * sampleWall.inNz;
  assert.ok(
    dotOutAfter >= outwardSpeed - 1e-4,
    `Away-from-wall velocity must NEVER be damped or canceled (expected >= ${outwardSpeed}, got ${dotOutAfter.toFixed(4)})`
  );
  const distFromWallAfter =
    (directState.x - midX) * sampleWall.inNx + (directState.z - midZ) * sampleWall.inNz;
  assert.ok(
    distFromWallAfter >= wallHitRadius + WALL_COLLISION_SAFETY_GAP - 0.02,
    `Expected >= ${(wallHitRadius + WALL_COLLISION_SAFETY_GAP).toFixed(3)}m separation from wall, got ${distFromWallAfter.toFixed(3)}m`
  );

  // 2. End-to-end 84 km/h (23.33 m/s) angled wall crash + S-key reverse recovery across main underground ring curves
  const ringRoadIndices = mainChain.roadIndices.slice(0, 14);
  let testedCrashes = 0;
  let stalls = 0;

  for (const rIdx of ringRoadIndices) {
    const road = map.roads[rIdx];
    if (!road || road.p.length < 3) continue;
    const midIdx = Math.floor(road.p.length / 2);
    const [ax, az] = road.p[midIdx - 1];
    const [bx, bz] = road.p[midIdx];
    const segLen = Math.hypot(bx - ax, bz - az);
    if (segLen < 6) continue;
    const tx = (bx - ax) / segLen;
    const tz = (bz - az) / segLen;
    const baseYaw = Math.atan2(-tx, -tz);

    // Crash steeply (~55 deg) into both left and right walls at 84 km/h, then hold S (reverse)
    for (const sideSign of [-1, 1]) {
      const crashYaw = baseYaw + sideSign * (55 * Math.PI) / 180;
      const fwdX = -Math.sin(crashYaw);
      const fwdZ = -Math.cos(crashYaw);
      const impactSpeed = 84 / 3.6; // 23.33 m/s
      const st = createInitialCarState({
        x: (ax + bx) * 0.5,
        y: 0.24,
        z: (az + bz) * 0.5,
        yaw: crashYaw,
        onBridge: false,
      });
      st.vx = fwdX * impactSpeed;
      st.vz = fwdZ * impactSpeed;
      st.speed = impactSpeed;

      // Drive into the wall for 25 frames
      for (let f = 0; f < 25; f++) {
        stepCarPhysics(
          st,
          { throttle: true, brake: false, left: sideSign > 0, right: sideSign < 0, drift: false, boost: false },
          1 / 60,
          map,
          grid
        );
      }

      // Now hold S (brake/reverse) for 120 frames (2.0s) and verify smooth reverse escape
      const crashX = st.x;
      const crashZ = st.z;
      let maxReverseSpeed = 0;
      for (let f = 0; f < 120; f++) {
        stepCarPhysics(
          st,
          { throttle: false, brake: true, left: false, right: false, drift: false, boost: false },
          1 / 60,
          map,
          grid
        );
        maxReverseSpeed = Math.max(maxReverseSpeed, Math.hypot(st.vx, st.vz));
      }
      const reverseDist = Math.hypot(st.x - crashX, st.z - crashZ);
      testedCrashes++;
      if (reverseDist < 2.0 || maxReverseSpeed < 2.0) {
        stalls++;
      }
    }
  }

  assert.ok(testedCrashes >= 10, `Expected >= 10 curved tunnel crash trials, got ${testedCrashes}`);
  assert.equal(stalls, 0, `Expected 0 reverse stalls after 84 km/h tunnel wall crashes, got ${stalls}/${testedCrashes}`);
});

