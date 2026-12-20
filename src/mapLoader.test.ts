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
});

test('parseAndNormalizeMapData rejects invalid or empty payloads cleanly', () => {
  assert.throws(() => parseAndNormalizeMapData(null));
  assert.throws(() => parseAndNormalizeMapData({ roads: [], buildings: [] }));
  assert.throws(() => parseAndNormalizeMapData({ roads: [{ t: 'primary', p: [[0, 0]] }], buildings: [] }));
  assert.throws(() => parseAndNormalizeMapData({ roads: [{ t: 'primary', p: [[0, 0], [10, 0]] }] }));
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
  const diskData = parseAndNormalizeMapData(diskRaw, '/map_data.json');
  assert.ok(diskData.roads.length >= 40);
  assert.ok(diskData.buildings.length >= 100);
  assert.ok(diskData.signals.length >= 8);
});
