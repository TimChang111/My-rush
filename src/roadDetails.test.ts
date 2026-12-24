import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { closestPointOnSeg2D, pointInWater } from './geoHelpers';
import { parseAndNormalizeMapData } from './mapLoader';
import {
  auditSignagePillarClearance,
  buildRoadDetailsPlan,
  CROSSWALK_STOP_EXCLUSION_RADIUS,
  hasValidChineseSignText,
  isPointInTunnelExclusionZone,
  STOP_LINE_DEPTH,
  STOP_LINE_OFFSET_BEHIND_CROSSWALK,
  STOP_LINE_Y_OFFSET,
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

  // 5. Verify riverbank segments cover ALL 5 water polygons + island holes with water-facing normals verified via 2.5m pointInWater
  assert.ok(plan.riverbankSegments.length >= 250, 'should extract real Chongqing river shorelines across all water polygons & holes');
  const seenPolys = new Set<number>();
  let holeSegCount = 0;
  for (const seg of plan.riverbankSegments) {
    if (seg.waterPolyIdx !== undefined) seenPolys.add(seg.waterPolyIdx);
    if (seg.isHole) holeSegCount++;
    const midX = (seg.ax + seg.bx) * 0.5;
    const midZ = (seg.az + seg.bz) * 0.5;
    const inX = midX + seg.inNx * 0.6;
    const inZ = midZ + seg.inNz * 0.6;
    assert.equal(
      pointInWater(inX, inZ, map.water),
      false,
      `riverbank inland normal pointed into water at (${inX.toFixed(1)}, ${inZ.toFixed(1)})`
    );
    const w25 = pointInWater(midX + seg.waterNx * 2.5, midZ + seg.waterNz * 2.5, map.water);
    const w075 = pointInWater(midX + seg.waterNx * 0.75, midZ + seg.waterNz * 0.75, map.water);
    assert.ok(
      w25 || w075,
      `riverbank water-facing normal failed pointInWater probe at (${midX.toFixed(1)}, ${midZ.toFixed(1)})`
    );
  }
  assert.equal(seenPolys.size, map.water.length, `expected all ${map.water.length} water polygons to generate floodwalls`);
  assert.ok(holeSegCount >= 20, `expected island hole shorelines to generate floodwalls, got ${holeSegCount}`);

  // Verify all 4 major riverbanks (Jialing N/S on poly 0 & Yangtze Yuzhong/Nanbin on poly 2) have verified floodwall segments
  const jialingNorth = plan.riverbankSegments.filter(
    (s) => s.waterPolyIdx === 0 && (s.az + s.bz) * 0.5 < -650 && s.waterNz > 0.2
  );
  const jialingSouth = plan.riverbankSegments.filter(
    (s) => s.waterPolyIdx === 0 && (s.az + s.bz) * 0.5 < -150 && s.waterNz < -0.2
  );
  const yangtzeYuzhong = plan.riverbankSegments.filter(
    (s) =>
      s.waterPolyIdx === 2 &&
      !s.isHole &&
      (s.waterNz > 0.15 || (s.waterNx > 0.35 && (s.az + s.bz) * 0.5 > -500))
  );
  const yangtzeNanbin = plan.riverbankSegments.filter(
    (s) => s.waterPolyIdx === 2 && !s.isHole && (s.waterNz < -0.15 || s.waterNx < -0.35)
  );
  assert.ok(jialingNorth.length >= 20, `expected >=20 Jialing North bank segments, got ${jialingNorth.length}`);
  assert.ok(jialingSouth.length >= 20, `expected >=20 Jialing South bank segments, got ${jialingSouth.length}`);
  assert.ok(yangtzeYuzhong.length >= 20, `expected >=20 Yangtze Yuzhong bank segments, got ${yangtzeYuzhong.length}`);
  assert.ok(yangtzeNanbin.length >= 20, `expected >=20 Yangtze South (Nanbin) bank segments, got ${yangtzeNanbin.length}`);

  // 6. Sanity check simplified -> traditional road name helper
  assert.equal(toTraditionalName('千厮门大桥'), '千廝門大橋');
  assert.equal(toTraditionalName('临江门地下道'), '臨江門地下道');
  assert.equal(toTraditionalName('嘉陵江滨江路'), '嘉陵江濱江路');
});

test('v1.0.2 tunnel exclusion strictly clears signal poles, curbs, crosswalks, yellow lines, and 0.2..8.5m overhead markings from tu===1 tunnels', () => {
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

  // 3. ZERO crosswalks inside tu===1 tunnels, 16m same-road dedup (paired opposite carriageways >= 7.0m allowed),
  //    realistic 0.45x3.6m stripes, EVERY crosswalk has >=1 bold 0.65m stop line placed 2.5m behind crosswalk outer edge
  //    at y >= roadY + 0.08m, and ZERO white_dash strips intrude into the shared exclusion zone or before any stop line!
  assert.equal(STOP_LINE_DEPTH, 0.65);
  assert.equal(STOP_LINE_OFFSET_BEHIND_CROSSWALK, 2.5);
  assert.equal(STOP_LINE_Y_OFFSET, 0.08);
  assert.ok(Math.abs(CROSSWALK_STOP_EXCLUSION_RADIUS - 5.6) < 1e-6);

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
      assert.ok(Math.abs(sl.depth - 0.65) < 1e-4, `expected 0.65m stop line depth, got ${sl.depth}`);
      assert.ok(sl.y >= 0.079, `expected stop line y >= 0.08m above asphalt, got ${sl.y}`);
      // Distance from crosswalk outer edge (1.8m) to stop line front edge (slDist - 0.325m) must be 2.5m
      const along = Math.abs((sl.x - cg.x) * cg.ux + (sl.z - cg.z) * cg.uz);
      const gapFromCrosswalkOuterEdge = along - 1.8 - sl.depth * 0.5;
      assert.ok(
        Math.abs(gapFromCrosswalkOuterEdge - 2.5) < 0.05,
        `expected stop line 2.5m behind crosswalk outer edge, got ${gapFromCrosswalkOuterEdge.toFixed(3)}m`
      );
    }
    for (let j = i + 1; j < plan.crosswalkGroups.length; j++) {
      const other = plan.crosswalkGroups[j];
      const dist = Math.hypot(cg.x - other.x, cg.z - other.z);
      const sameRoad = cg.roadIdx === other.roadIdx;
      const minAllowed = sameRoad ? 15.9 : 6.9;
      assert.ok(
        dist >= minAllowed,
        `crosswalks at (${cg.x.toFixed(1)},${cg.z.toFixed(1)}) and (${other.x.toFixed(1)},${other.z.toFixed(1)}) closer than ${minAllowed}m (${dist.toFixed(2)}m)`
      );
    }
  }

  // Verify Nanbin Rd, Beiqu Rd, and Qiansimen North End ALL have crosswalks with bold stop lines
  const nanbinCws = plan.crosswalkGroups.filter((g) => map.roads[g.roadIdx].n.includes('南滨路'));
  const beiquCws = plan.crosswalkGroups.filter((g) => map.roads[g.roadIdx].n.includes('北区路'));
  const qsmNorthCws = plan.crosswalkGroups.filter(
    (g) => Math.hypot(g.x - -28, g.z - -1389) < 180
  );
  assert.ok(nanbinCws.length >= 2, `expected >= 2 Nanbin Rd crosswalks with stop lines, got ${nanbinCws.length}`);
  assert.ok(beiquCws.length >= 2, `expected >= 2 Beiqu Rd crosswalks with stop lines, got ${beiquCws.length}`);
  assert.ok(qsmNorthCws.length >= 1, `expected >= 1 Qiansimen north-end crosswalk with stop line, got ${qsmNorthCws.length}`);

  // Verify every white_dash strip stays strictly outside every stop line & crosswalk exclusion zone
  const whiteDashes = plan.markings.filter((m) => m.kind === 'white_dash');
  for (const wd of whiteDashes) {
    const mx = (wd.ax + wd.bx) * 0.5;
    const my = (wd.ay + wd.by) * 0.5;
    const mz = (wd.az + wd.bz) * 0.5;
    if (my > 0.6) continue;
    const dLen = Math.hypot(wd.bx - wd.ax, wd.bz - wd.az) || 1;
    const dux = (wd.bx - wd.ax) / dLen;
    const duz = (wd.bz - wd.az) / dLen;
    for (const cg of plan.crosswalkGroups) {
      if (Math.abs(mx - cg.x) > 12 || Math.abs(mz - cg.z) > 12) continue;
      if (Math.abs(dux * cg.ux + duz * cg.uz) < 0.82) continue;
      for (const app of cg.approaches) {
        const lat = Math.abs(-(mx - cg.x) * app.dirZ + (mz - cg.z) * app.dirX);
        if (lat > cg.roadWidth * 0.55) continue;
        const requiredUpstream = app.stopDistFromCross + STOP_LINE_DEPTH * 0.5 + 1.5; // >= 1.5m before stop line
        for (const [px, pz] of [[wd.ax, wd.az], [mx, mz], [wd.bx, wd.bz]] as Array<[number, number]>) {
          const proj = (px - cg.x) * app.dirX + (pz - cg.z) * app.dirZ;
          assert.ok(
            !(proj > -requiredUpstream && proj < 1.8 + 1.1),
            `white_dash intruded before stop line / into crosswalk at (${px.toFixed(1)}, ${pz.toFixed(1)}), proj=${proj.toFixed(2)}m`
          );
        }
      }
    }
  }

  // 4. ZERO yellow markings in tu===1 tunnels (floor or air) AND ZERO non-tunnel 0.2m..8.5m markings over any tu===1 tunnel!
  const yellowMarkings = plan.markings.filter((m) => m.kind === 'yellow_solid');
  assert.ok(
    yellowMarkings.length >= 500,
    `expected comprehensive double yellow solid lines on two-way ground arterials, got ${yellowMarkings.length}`
  );
  for (const m of plan.markings) {
    if (m.fromTunnelRoad) {
      assert.notEqual(
        m.kind,
        'yellow_solid',
        `tu===1 tunnel road must NEVER emit yellow markings`
      );
      continue;
    }
    for (const t of [0, 0.25, 0.5, 0.75, 1]) {
      const px = m.ax + (m.bx - m.ax) * t;
      const py = m.ay + (m.by - m.ay) * t;
      const pz = m.az + (m.bz - m.az) * t;
      if (m.kind === 'yellow_solid' && py <= 8.5) {
        assert.equal(
          isPointInTunnelExclusionZone(map, px, pz),
          false,
          `yellow marking intruded into tu===1 tunnel at (${px.toFixed(1)}, y=${py.toFixed(2)}, ${pz.toFixed(1)})`
        );
      }
      if (py >= 0.2 && py <= 8.5) {
        assert.equal(
          isPointInTunnelExclusionZone(map, px, pz),
          false,
          `elevated non-tunnel ${m.kind} marking floated in tu===1 tunnel ceiling zone at (${px.toFixed(1)}, y=${py.toFixed(2)}, ${pz.toFixed(1)})`
        );
      }
    }
  }
});

test('v1.0.3 signage forbids blank boards, mounts dual-sided Chinese faces on Beiqu/Nanbin arterials, and covers Qiansimen & Huanghuayuan bridgeheads', () => {
  const map = loadChongqingV2Map();
  const plan = buildRoadDetailsPlan(map);

  // 1. ZERO blank signboards on gantries (both front and optional rear faces) or street name signs
  for (const g of plan.gantries) {
    assert.ok(g.lines.length >= 1, `gantry ${g.id} has empty lines`);
    for (const l of g.lines) {
      assert.ok(hasValidChineseSignText(l.label), `gantry ${g.id} has blank/non-Chinese label "${l.label}"`);
    }
    if (g.rearSign) {
      assert.ok(g.rearSign.lines.length >= 1, `gantry ${g.id} has empty rearSign lines`);
      for (const l of g.rearSign.lines) {
        assert.ok(hasValidChineseSignText(l.label), `gantry ${g.id} has blank/non-Chinese rear label "${l.label}"`);
      }
    }
    assert.equal(g.structure, 'cantilever', `gantry ${g.id} should use outer single-pillar L-cantilever`);
    assert.equal(g.pillars.length, 1, `gantry ${g.id} should have single outer pillar (no narrow-median twin pole)`);
  }
  for (const sn of plan.streetNameSigns) {
    assert.ok(hasValidChineseSignText(sn.streetName), `street sign has blank/non-Chinese name "${sn.streetName}"`);
  }

  // Verify Beiqu Rd tunnel-exit gantry & Nanbin Rd gantries have valid dual-sided Chinese destination rear faces
  const beiquGantry = plan.gantries.find((g) => g.id === 'gantry-linjiangmen-tunnel');
  assert.ok(beiquGantry, 'expected Beiqu Rd tunnel-exit gantry-linjiangmen-tunnel');
  assert.ok(beiquGantry!.rearSign, 'Beiqu Rd tunnel-exit gantry MUST have a solid blue Chinese rearSign');
  assert.equal(beiquGantry!.rearSign!.theme, 'blue');
  assert.ok(beiquGantry!.rearSign!.lines.some((l) => l.label.includes('北區路')));

  const nanbinGantries = plan.gantries.filter((g) => g.id.startsWith('gantry-nanbin-'));
  assert.ok(nanbinGantries.length >= 2, 'expected both northbound & southbound Nanbin Rd gantries');
  for (const ng of nanbinGantries) {
    assert.ok(ng.rearSign && ng.rearSign.lines.length >= 1, `${ng.id} must have solid dual-sided Chinese rearSign`);
  }

  // 2. Explicit Qiansimen (south, north, & northbound exit) & Huanghuayuan south & north bridgehead destination + 60 speed signs
  const gantryIds = new Set(plan.gantries.map((g) => g.id));
  for (const requiredId of [
    'gantry-qiansimen-bridgehead-south',
    'gantry-qiansimen-bridgehead-north',
    'gantry-qiansimen-bridgehead-north-exit',
    'gantry-huanghuayuan-bridgehead-south',
    'gantry-huanghuayuan-bridgehead-north',
  ]) {
    assert.ok(gantryIds.has(requiredId), `missing required bridgehead destination sign: ${requiredId}`);
  }
  const qsmNorthExit = plan.gantries.find((g) => g.id === 'gantry-qiansimen-bridgehead-north-exit')!;
  assert.equal(qsmNorthExit.theme, 'blue', 'Qiansimen north exit sign must use blue municipal theme');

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
    plan.stats.bridgeheadGantryCount >= 5 && plan.stats.bridgeheadSpeedSignCount >= 4,
    `expected >=5 bridgehead gantries & >=4 bridgehead 60 signs, got ${plan.stats.bridgeheadGantryCount}/${plan.stats.bridgeheadSpeedSignCount}`
  );
});
