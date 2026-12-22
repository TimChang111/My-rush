import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  computeBuildingHeight,
  getRoadWidth,
  parseAndNormalizeMapData,
} from './mapLoader';

test('getRoadWidth prefers lanes * 3.6 and falls back to road type defaults', () => {
  assert.equal(getRoadWidth({ t: 'trunk', l: 4 }), 14.4);
  assert.equal(getRoadWidth({ t: 'motorway' }), 13);
  assert.equal(getRoadWidth({ t: 'trunk' }), 13);
  assert.equal(getRoadWidth({ t: 'primary' }), 11);
  assert.equal(getRoadWidth({ t: 'secondary' }), 9);
  assert.equal(getRoadWidth({ t: 'tertiary' }), 7);
  assert.equal(getRoadWidth({ t: 'residential' }), 5.5);
  assert.ok(getRoadWidth({ t: 'trunk_link', l: 1 }) >= 9.0);
  assert.ok(getRoadWidth({ t: 'residential', l: 1, b: 1 }) >= 9.0);
});

test('computeBuildingHeight is deterministic and clamps missing heights to 10-65m with center bias', () => {
  const centerH1 = computeBuildingHeight({ p: [] }, 20, 20, 1200, 1500);
  const centerH2 = computeBuildingHeight({ p: [] }, 20, 20, 1200, 1500);
  const edgeH = computeBuildingHeight({ p: [] }, 1350, 1350, 1200, 1500);

  assert.equal(centerH1, centerH2);
  assert.ok(centerH1 >= 10 && centerH1 <= 65);
  assert.ok(edgeH >= 10 && edgeH <= 65);
  assert.ok(centerH1 > edgeH, `expected center height ${centerH1} > edge height ${edgeH}`);
  assert.equal(computeBuildingHeight({ p: [], h: 120 }, 0, 0, 100, 1500), 120);
  assert.equal(computeBuildingHeight({ p: [], h: 285 }, 0, 0, 100, 1500), 285);
  assert.equal(computeBuildingHeight({ p: [], h: 358 }, 0, 0, 100, 1500), 358);
  assert.equal(computeBuildingHeight({ p: [], h: 520 }, 0, 0, 100, 1500), 380);
});

test('parseAndNormalizeMapData rejects invalid or empty payloads cleanly', () => {
  assert.throws(() => parseAndNormalizeMapData(null));
  assert.throws(() => parseAndNormalizeMapData({ roads: [], buildings: [] }));
  assert.throws(() => parseAndNormalizeMapData({ roads: [{ t: 'primary', p: [[0, 0]] }], buildings: [] }));
  assert.throws(() => parseAndNormalizeMapData({ roads: [{ t: 'primary', p: [[0, 0], [10, 0]] }] }));
});

test('parseAndNormalizeMapData connects isolated bridge endpoints via sloped ramp or 30m taper', () => {
  const map = parseAndNormalizeMapData({
    meta: { halfSize: 1500 },
    roads: [
      // Two connected b:1 bridges (join within 4m at (100, 0))
      { t: 'trunk', p: [[0, 0], [100, 0]], n: '黃花園大橋北', l: 4, b: 1 },
      { t: 'trunk', p: [[103, 0], [240, 0]], n: '黃花園大橋南', l: 4, b: 1 },
      // Normal surface street 12m past (240, 0) -> should generate sloped connector ramp
      { t: 'primary', p: [[252, -80], [252, 80]], n: '朝千路', l: 3 },
      // Bridge ending at (707.6, -761.0) just 1.5m from a normal road -> shared taper + ramp
      { t: 'trunk', p: [[707.6, -880.0], [707.6, -761.0]], n: '嘉陵江滨江路', l: 3, b: 1 },
      { t: 'secondary', p: [[660, -759.5], [760, -759.5]], n: '朝千路', l: 2 },
      // Completely isolated bridge end at (0, 0) with no nearby ground road -> 30m taper to 0.08
    ],
    buildings: [],
  });

  const bridgeA = map.roads.find((r) => r.n === '黃花園大橋北')!;
  const bridgeB = map.roads.find((r) => r.n === '黃花園大橋南')!;
  const ramps = map.roads.filter((r) => r.isRamp);

  // Connected interior joint at x=100 / x=103 remains flat at full bridge height (> 3.2m)
  assert.ok(bridgeA.py![bridgeA.py!.length - 1] > 3.2);
  assert.ok(bridgeB.py![0] > 3.2);

  // Isolated end at (0, 0) with no nearby ground road tapers to ~0.08m over 30m
  assert.ok(bridgeA.py![0] <= 0.1, `expected isolated tip tapered to ground, got ${bridgeA.py![0]}`);
  // Flat section 40m inward stays at full height
  assert.ok(bridgeA.py![bridgeA.py!.length - 2] > 3.2);

  // Two connector ramps generated (one for (240,0)->(252,0), one for (707.6,-761)->(707.6,-759.5))
  assert.equal(ramps.length, 2);
  for (const ramp of ramps) {
    assert.ok(ramp.py!.length >= 2);
    assert.ok(ramp.py![0] > ramp.py![ramp.py!.length - 1], 'ramp should slope down from bridge toward ground road');
    assert.ok(ramp.py![ramp.py!.length - 1] < 0.4, `ramp bottom should match ground road height, got ${ramp.py![ramp.py!.length - 1]}`);
  }
});

test('parseAndNormalizeMapData strips closing duplicate vertices and parses starter public/map_data.json', () => {
  const sample = parseAndNormalizeMapData({
    meta: { halfSize: 800 },
    roads: [{ t: 'trunk', p: [[-100, 0], [100, 0]], n: '黃花園大橋', l: 3, b: 1 }],
    buildings: [
      {
        p: [
          [10, 10],
          [30, 10],
          [30, 30],
          [10, 30],
          [10, 10],
        ],
      },
    ],
    signals: [[0, 0]],
  });
  assert.equal(sample.buildings[0].p.length, 4);
  assert.equal(sample.roads[0].isBridge, true);
  assert.equal(sample.roads[0].width, 10.8);

  const diskRaw = JSON.parse(fs.readFileSync('public/map_data.json', 'utf8'));
  assert.equal(diskRaw.roads.length, 514);
  assert.equal(diskRaw.buildings.length, 909);
  assert.equal(diskRaw.signals.length, 16);

  const diskData = parseAndNormalizeMapData(diskRaw, '/map_data.json');
  const rampCount = diskData.roads.filter((r) => r.isRamp).length;
  // Boundary-clipped bridge ends (e.g. 黄花园大桥 at ±1500) no longer spawn folded back-ramps
  assert.equal(rampCount, 6);
  assert.equal(diskData.roads.length, 520);
  assert.equal(diskData.buildings.length, 909);
  assert.equal(diskData.signals.length, 16);
});

import { isPointInsideTunnel, pointInWater } from './geoHelpers';

test('parseAndNormalizeMapData parses public/map_data_v2.json with water holes, zones, tunnels, landmarks, and POIs', () => {
  const raw = JSON.parse(fs.readFileSync('public/map_data_v2.json', 'utf8'));
  const data = parseAndNormalizeMapData(raw, '/map_data_v2.json');

  assert.equal(data.version, 2);
  assert.equal(data.envHalfSize, 1750);
  assert.equal(data.roads.length, 520);
  assert.equal(data.buildings.length, 909);
  assert.equal(data.signals.length, 16);
  assert.equal(data.water.length, 5);
  assert.equal(data.water[2].h.length, 3);
  assert.equal(data.zones.length, 98);
  assert.equal(data.pois.length, 216);
  assert.equal(data.crossings.length, 54);
  assert.equal(data.busStops.length, 73);
  assert.equal(data.walkways.length, 8);
  assert.equal(data.trees.length, 1);

  // Confirm boundary-clipped Huanghuayuan Bridge ends remain at full deck height (> 3.2m)
  const hhy = data.roads.filter((r) => r.isBridge && r.n.includes('黄花园大桥'));
  assert.ok(hhy.length >= 2);
  for (const seg of hhy) {
    for (let i = 0; i < seg.p.length; i++) {
      if (Math.abs(seg.p[i][1]) >= 1495) {
        const y = seg.py ? seg.py[i] : seg.yOffset;
        assert.ok(y >= 3.2, `expected Huanghuayuan Bridge boundary vertex elevated >= 3.2m, got ${y}`);
      }
    }
  }

  const tunnels = data.roads.filter((r) => r.isTunnel);
  assert.equal(tunnels.length, 57);

  const skybridge = data.buildings.filter((b) => b.isFloatingSkybridge);
  assert.equal(skybridge.length, 1);
  assert.equal(skybridge[0].name, '水晶连廊');

  const raffles = data.buildings.filter((b) => b.isRafflesTower);
  assert.ok(raffles.length >= 6, `expected >= 6 Raffles towers, got ${raffles.length}`);

  const theatre = data.buildings.filter((b) => b.isGrandTheatre);
  assert.ok(theatre.length >= 1, 'expected 重庆大剧院 to be tagged');

  // Verify pointInWater respects island holes
  const polyWithHole = {
    p: [[0, 0], [100, 0], [100, 100], [0, 100]] as [number, number][],
    h: [[[30, 30], [70, 30], [70, 70], [30, 70]] as [number, number][]],
    minX: 0,
    maxX: 100,
    minZ: 0,
    maxZ: 100,
  };
  assert.equal(pointInWater(10, 10, [polyWithHole]), true);
  assert.equal(pointInWater(50, 50, [polyWithHole]), false);

  // Verify tunnel camera pull-in detection triggers on ground road inside tunnel, not on viaduct above
  const sampleTunnel = tunnels.find((t) => !t.isBridge)!;
  const mx = (sampleTunnel.p[0][0] + sampleTunnel.p[1][0]) * 0.5;
  const mz = (sampleTunnel.p[0][1] + sampleTunnel.p[1][1]) * 0.5;
  assert.equal(isPointInsideTunnel(data.roads, mx, mz, 0.24), true);
  assert.equal(isPointInsideTunnel(data.roads, mx, mz, 3.2), false);
});

