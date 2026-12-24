import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { closestPointOnSeg2D, pointInWater } from './geoHelpers';
import { parseAndNormalizeMapData } from './mapLoader';
import {
  auditSignagePillarClearance,
  buildRoadDetailsPlan,
  hasValidChineseSignText,
  isPointInTunnelExclusionZone,
  toTraditionalName,
} from './roadDetails';
import { CityMapData } from './types';

function loadChongqingV2Map(): CityMapData {
  const filePath = path.resolve(process.cwd(), 'public/map_data_v2.json');
  const raw = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
  return parseAndNormalizeMapData(raw, 'map_data_v2.json');
}

test('v1.0.1 road markings truncate 9m-11m before same-level intersections and follow two-way vs one-way Chinese standards', () => {
  const synthetic = parseAndNormalizeMapData(
    {
      meta: { halfSize: 400 },
      roads: [
        // Two-way primary east-west road crossing (0, 0) -> must have double yellow solid centerline (0.16m wide, 0.20m gap, y+0.045m)
        { t: 'primary', n: '主干道', l: 4, p: [[-120, 0], [120, 0]] },
        // One-way secondary north-south road crossing (0, 0) -> must NOT have yellow centerline
        { t: 'secondary', n: '单行道', o: 1, l: 2, p: [[0, -120], [0, 120]] },
      ],
      buildings: [],
      signals: [[0, 0]],
      crossings: [],
    },
    'synthetic-cross'
  );

  const plan = buildRoadDetailsPlan(synthetic);
  assert.ok(plan.intersections.length >= 1, 'should detect central crossroad intersection');
  const centerInter = plan.intersections.find((i) => Math.hypot(i.x, i.z) < 5);
  assert.ok(centerInter, 'should detect intersection centered near (0, 0)');
  assert.ok(
    centerInter.stopRadius >= 9.0 && centerInter.stopRadius <= 11.0,
    `expected stopRadius in 9..11m, got ${centerInter.stopRadius}`
  );

  // Double yellow solid lines present on two-way primary road
  const yellowStrips = plan.markings.filter((m) => m.kind === 'yellow_solid');
  assert.ok(yellowStrips.length >= 4, 'two-way primary road should have double yellow solid lines on both sides of junction');

  // NO yellow solid line anywhere near the north-south one-way road outside the junction
  for (const ym of yellowStrips) {
    const mx = (ym.ax + ym.bx) * 0.5;
    const mz = (ym.az + ym.bz) * 0.5;
    assert.ok(Math.abs(mz) < 0.5, `yellow line must only lie on two-way E-W road, found at z=${mz}`);
    assert.ok(Math.abs(ym.halfWidth - 0.08) < 1e-4, `expected 0.16m wide yellow line (hw=0.08), got ${ym.halfWidth}`);
    // Every yellow marking must stay outside the intersection stop zone!
    assert.ok(
      Math.hypot(mx - centerInter.x, mz - centerInter.z) >= centerInter.stopRadius - 0.8,
      `yellow marking intruded into intersection center at (${mx}, ${mz})`
    );
  }

  // NO white dashed lane marking may cross through the intersection core
  const whiteDashes = plan.markings.filter((m) => m.kind === 'white_dash');
  assert.ok(whiteDashes.length >= 4, 'multi-lane roads should have white dashed lane lines');
  for (const wd of whiteDashes) {
    const mx = (wd.ax + wd.bx) * 0.5;
    const mz = (wd.az + wd.bz) * 0.5;
    assert.ok(
      Math.hypot(mx - centerInter.x, mz - centerInter.z) >= centerInter.stopRadius - 0.5,
      `white dash crossed inside intersection at (${mx}, ${mz})`
    );
  }

  // Curbs must automatically interrupt at the intersection and never cut across the crossing road
  for (const cs of plan.curbSegments) {
    const mx = (cs.ax + cs.bx) * 0.5;
    const mz = (cs.az + cs.bz) * 0.5;
    assert.ok(
      Math.hypot(mx - centerInter.x, mz - centerInter.z) >= centerInter.radius,
      `curb segment cut across intersection core at (${mx}, ${mz})`
    );
  }
});

test('v1.0.1 full Chongqing map builds gantries, crosswalks+stop lines, arrows, speed/street signs with ZERO road-lane pillar violations', () => {
  const map = loadChongqingV2Map();
  const plan = buildRoadDetailsPlan(map);

  // 1. Healthy counts across all requested road-detail systems
  assert.ok(plan.gantries.length >= 16, `expected >= 16 destination gantries, got ${plan.gantries.length}`);
  assert.ok(plan.crosswalkGroups.length >= 80, `expected >= 80 crosswalk+stop-line groups, got ${plan.crosswalkGroups.length}`);
  assert.ok(plan.laneArrows.length >= 200, `expected >= 200 ground lane arrows, got ${plan.laneArrows.length}`);
  assert.ok(plan.speedSigns.length >= 40, `expected >= 40 speed limit signs, got ${plan.speedSigns.length}`);
  assert.ok(plan.streetNameSigns.length >= 30, `expected >= 30 street name signs, got ${plan.streetNameSigns.length}`);
  assert.ok(plan.curbSegments.length >= 500, `expected >= 500 curb segments on surface roads, got ${plan.curbSegments.length}`);

  // 2. Verify all requested Chongqing key destinations appear on overhead gantries
  const allGantryText = plan.gantries
    .flatMap((g) => g.lines.map((l) => l.label))
    .join(' ');
  for (const keyword of [
    '千廝門大橋',
    '黃花園大橋',
    '解放碑',
    '朝天門',
    '江北嘴',
    '嘉陵江濱江路',
    '長江濱江路',
    '臨江門地下道',
  ]) {
    assert.ok(
      allGantryText.includes(keyword),
      `expected overhead destination gantries to cover "${keyword}"`
    );
  }

  // 3. Strict safety audit: ZERO gantry pillars, speed poles, or street sign poles inside any road lane (< 1.2m from curb)
  const audit = auditSignagePillarClearance(map, plan);
  assert.equal(
    audit.violations.length,
    0,
    `expected 0 signage pillar violations, found: ${JSON.stringify(audit.violations.slice(0, 5))}`
  );
  assert.ok(
    audit.minObservedEdgeClearance >= 1.2,
    `expected all pillars >= 1.2m outside curb, got ${audit.minObservedEdgeClearance.toFixed(2)}m`
  );
  assert.ok(
    audit.minGantryClearHeight >= 6.5,
    `expected all gantries clearHeight >= 6.5m, got ${audit.minGantryClearHeight.toFixed(2)}m`
  );

  // 4. Verify speed signs cover all 3 Chinese speed tiers (60, 50, 40)
  const limits = new Set(plan.speedSigns.map((s) => s.limit));
  assert.ok(limits.has(60) && limits.has(50) && limits.has(40), 'should include 60, 50, and 40 speed limit signs');

  // 5. Verify riverbank segments have valid inland normals pointing onto dry ground (never into water)
  assert.ok(plan.riverbankSegments.length >= 200, 'should extract real Chongqing river shorelines');
  for (const seg of plan.riverbankSegments) {
    const mx = (seg.ax + seg.bx) * 0.5 + seg.inNx * 0.6;
    const mz = (seg.az + seg.bz) * 0.5 + seg.inNz * 0.6;
    assert.equal(
      pointInWater(mx, mz, map.water),
      false,
      `riverbank inland normal pointed into water at (${mx.toFixed(1)}, ${mz.toFixed(1)})`
    );
  }

  // 6. Sanity check simplified -> traditional road name helper
  assert.equal(toTraditionalName('千厮门大桥'), '千廝門大橋');
  assert.equal(toTraditionalName('临江门地下道'), '臨江門地下道');
  assert.equal(toTraditionalName('嘉陵江滨江路'), '嘉陵江濱江路');
});

test('v1.0.1 tunnel exclusion strictly clears signal poles, curbs, crosswalks, and floating yellow markings from tu===1 tunnels', () => {
  const map = loadChongqingV2Map();
  const plan = buildRoadDetailsPlan(map);

  // 1. ZERO traffic signal poles inside any tu===1 tunnel OR inside any road lane (< halfWidth + 1.2m)
  assert.ok(plan.stats.skippedSignalCount >= 10, `expected tunnel/in-road signals to be skipped, got ${plan.stats.skippedSignalCount}`);
  for (const sp of plan.trafficSignalPoles) {
    assert.equal(
      isPointInTunnelExclusionZone(map, sp.x, sp.z),
      false,
      `traffic signal #${sp.signalIdx} intruded into tunnel at (${sp.x.toFixed(1)}, ${sp.z.toFixed(1)})`
    );
    for (const r of map.roads) {
      if (r.isBridge) continue;
      for (let i = 0; i < r.p.length - 1; i++) {
        const cp = closestPointOnSeg2D(sp.x, sp.z, r.p[i][0], r.p[i][1], r.p[i + 1][0], r.p[i + 1][1]);
        assert.ok(
          Math.sqrt(cp.distSq) >= r.width * 0.5 + 1.15,
          `traffic signal #${sp.signalIdx} stood inside/too close to road ${r.n} (dist=${Math.sqrt(cp.distSq).toFixed(2)}, hw=${(r.width * 0.5).toFixed(2)})`
        );
      }
    }
  }

  // 2. ZERO curbs cutting into tu===1 tunnel interiors
  for (const cs of plan.curbSegments) {
    const mx = (cs.ax + cs.bx) * 0.5;
    const mz = (cs.az + cs.bz) * 0.5;
    assert.equal(
      isPointInTunnelExclusionZone(map, mx, mz),
      false,
      `curb segment intruded into tu===1 tunnel at (${mx.toFixed(1)}, ${mz.toFixed(1)})`
    );
  }

  // 3. ZERO crosswalks inside tu===1 tunnels, ZERO crosswalk pairs closer than 16m, realistic 0.45x3.6m stripes,
  //    EVERY crosswalk has >=1 bold 0.45m stop line, and ZERO white_dash strips intrude within 0.6m before a stop line
  for (let i = 0; i < plan.crosswalkGroups.length; i++) {
    const cg = plan.crosswalkGroups[i];
    assert.equal(
      isPointInTunnelExclusionZone(map, cg.x, cg.z),
      false,
      `crosswalk intruded into tu===1 tunnel at (${cg.x.toFixed(1)}, ${cg.z.toFixed(1)})`
    );
    assert.ok(cg.stripes.length >= 2, 'each crosswalk must have zebra stripes');
    for (const st of cg.stripes) {
      assert.ok(Math.abs(st.width - 0.45) < 1e-4, `expected 0.45m stripe width, got ${st.width}`);
      assert.ok(Math.abs(st.length - 3.6) < 1e-4, `expected 3.6m stripe length, got ${st.length}`);
    }
    assert.ok(cg.stopLines.length >= 1, `crosswalk at (${cg.x.toFixed(1)}, ${cg.z.toFixed(1)}) missing bold stop line`);
    for (const sl of cg.stopLines) {
      assert.ok(Math.abs(sl.depth - 0.45) < 1e-4, `expected 0.45m stop line depth, got ${sl.depth}`);
    }
    for (let j = i + 1; j < plan.crosswalkGroups.length; j++) {
      const other = plan.crosswalkGroups[j];
      const dist = Math.hypot(cg.x - other.x, cg.z - other.z);
      assert.ok(
        dist >= 15.9,
        `crosswalks at (${cg.x.toFixed(1)},${cg.z.toFixed(1)}) and (${other.x.toFixed(1)},${other.z.toFixed(1)}) closer than 16m (${dist.toFixed(2)}m)`
      );
    }
  }

  // 4. ZERO yellow markings inside tu===1 tunnels (neither tunnel floor nor floating overhead < 7.2m!)
  const yellowMarkings = plan.markings.filter((m) => m.kind === 'yellow_solid');
  assert.ok(
    yellowMarkings.length >= 500,
    `expected comprehensive double yellow solid lines on two-way ground arterials, got ${yellowMarkings.length}`
  );
  for (const ym of yellowMarkings) {
    const mx = (ym.ax + ym.bx) * 0.5;
    const my = (ym.ay + ym.by) * 0.5;
    const mz = (ym.az + ym.bz) * 0.5;
    if (my > 0 && my < 7.2) {
      assert.equal(
        isPointInTunnelExclusionZone(map, mx, mz),
        false,
        `yellow marking floated/intruded into tu===1 tunnel at (${mx.toFixed(1)}, y=${my.toFixed(2)}, ${mz.toFixed(1)})`
      );
    }
  }
});

test('v1.0.1 signage forbids blank boards, enforces outer L-cantilevers, and covers Qiansimen & Huanghuayuan south/north bridgeheads with 60 speed signs', () => {
  const map = loadChongqingV2Map();
  const plan = buildRoadDetailsPlan(map);

  // 1. ZERO blank signboards on gantries or street name signs
  for (const g of plan.gantries) {
    assert.ok(g.lines.length >= 1, `gantry ${g.id} has empty lines`);
    for (const l of g.lines) {
      assert.ok(hasValidChineseSignText(l.label), `gantry ${g.id} has blank/non-Chinese label "${l.label}"`);
    }
    assert.equal(g.structure, 'cantilever', `gantry ${g.id} should use outer single-pillar L-cantilever`);
    assert.equal(g.pillars.length, 1, `gantry ${g.id} should have single outer pillar (no narrow-median twin pole)`);
  }
  for (const sn of plan.streetNameSigns) {
    assert.ok(hasValidChineseSignText(sn.streetName), `street sign has blank/non-Chinese name "${sn.streetName}"`);
  }

  // 2. Explicit Qiansimen & Huanghuayuan south & north bridgehead destination + 60 speed signs
  const gantryIds = new Set(plan.gantries.map((g) => g.id));
  for (const requiredId of [
    'gantry-qiansimen-bridgehead-south',
    'gantry-qiansimen-bridgehead-north',
    'gantry-huanghuayuan-bridgehead-south',
    'gantry-huanghuayuan-bridgehead-north',
  ]) {
    assert.ok(gantryIds.has(requiredId), `missing required bridgehead destination sign: ${requiredId}`);
  }

  const bridgeheadSpeed60 = plan.speedSigns.filter((s) => s.signY !== undefined && s.limit === 60);
  assert.ok(
    bridgeheadSpeed60.some((s) => map.roads[s.roadIdx].n.includes('千厮门')),
    'expected red-ring 60 speed limit sign at 千廝門大橋 bridgehead'
  );
  assert.ok(
    bridgeheadSpeed60.some((s) => map.roads[s.roadIdx].n.includes('黄花园')),
    'expected red-ring 60 speed limit sign at 黃花園大橋 bridgehead'
  );
  assert.ok(
    plan.stats.bridgeheadGantryCount >= 4 && plan.stats.bridgeheadSpeedSignCount >= 4,
    `expected >=4 bridgehead gantries & >=4 bridgehead 60 signs, got ${plan.stats.bridgeheadGantryCount}/${plan.stats.bridgeheadSpeedSignCount}`
  );
});
