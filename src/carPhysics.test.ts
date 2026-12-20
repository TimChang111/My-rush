import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  buildBuildingSpatialGrid,
  createInitialCarState,
  findNearestRoad,
  findSpawnTransform,
  isPointInsideAnyBuilding,
  resetCarToNearestRoad,
  speedToKmh,
  stepCarPhysics,
} from './carPhysics';
import { parseAndNormalizeMapData } from './mapLoader';
import { CarInput } from './types';

const IDLE_INPUT: CarInput = {
  throttle: false,
  brake: false,
  left: false,
  right: false,
  drift: false,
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

test('bridge detection raises car smoothly and reset snaps back to nearest road', () => {
  const map = makeSimpleMap();
  const grid = buildBuildingSpatialGrid(map.buildings);
  const state = createInitialCarState({ x: 120, y: 0.25, z: 0, yaw: 0 });
  for (let i = 0; i < 40; i++) {
    stepCarPhysics(state, IDLE_INPUT, 1 / 60, map, grid);
  }
  assert.equal(state.onBridge, true);
  assert.ok(state.y > 2.5, `expected car elevated on bridge deck, y=${state.y}`);

  // Move off-road and reset
  state.x = -120;
  state.z = 5;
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
