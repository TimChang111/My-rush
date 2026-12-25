import * as THREE from 'three';
import {
  SHOP_SIGN_ATLAS_H_COLS,
  SHOP_SIGN_ATLAS_H_ROWS,
  SHOP_SIGN_ATLAS_V_COLS,
  SHOP_SIGN_ATLAS_V_ROWS,
  SHOP_SIGN_H_SLOTS,
  SHOP_SIGN_V_SLOTS,
} from './cityDetails';
import type { DestinationSignLine, LaneArrowKind } from './roadDetails';
import { BuildingCategory } from './types';

export interface FacadeTextureSet {
  map: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  dispose: () => void;
}

function makeRng(seedStart: number) {
  let seed = seedStart >>> 0;
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function setupRepeatTex(
  canvas: HTMLCanvasElement,
  maxAniso: number,
  isColor: boolean,
  rx = 1,
  ry = 1
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(rx, ry);
  if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

/**
 * Tileable scrolling river ripple texture + bump map for Jialing & Yangtze rivers.
 */
export function createWaterTextures(maxAniso: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  dispose: () => void;
} {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;

  const b = document.createElement('canvas');
  b.width = size;
  b.height = size;
  const bCtx = b.getContext('2d')!;

  ctx.fillStyle = '#d4e2ea';
  ctx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  const rnd = makeRng(884422);
  // Tileable soft river flow streaks along X/Z (wrapping seamlessly)
  for (let i = 0; i < 160; i++) {
    const y = rnd() * size;
    const x = rnd() * size;
    const w = 24 + rnd() * 56;
    const h = 2 + rnd() * 4;
    const alpha = 0.08 + rnd() * 0.14;
    const bright = rnd() < 0.55;
    ctx.fillStyle = bright
      ? `rgba(255,255,255,${alpha.toFixed(2)})`
      : `rgba(110,145,168,${alpha.toFixed(2)})`;
    bCtx.fillStyle = bright
      ? `rgba(220,220,220,${(alpha * 1.4).toFixed(2)})`
      : `rgba(50,50,50,${(alpha * 1.4).toFixed(2)})`;

    for (const ox of [-size, 0, size]) {
      ctx.beginPath();
      ctx.ellipse(x + ox, y, w * 0.5, h * 0.5, 0, 0, Math.PI * 2);
      ctx.fill();
      bCtx.beginPath();
      bCtx.ellipse(x + ox, y, w * 0.5, h * 0.5, 0, 0, Math.PI * 2);
      bCtx.fill();
    }
  }

  // Subtle horizontal shimmer bands
  for (let i = 0; i < 18; i++) {
    const y = (i / 18) * size + rnd() * 6;
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(0, y);
    for (let x = 0; x <= size; x += 16) {
      ctx.lineTo(x, y + Math.sin((x / size) * Math.PI * 2 * 2 + i) * 3.5);
    }
    ctx.stroke();
  }

  const map = setupRepeatTex(c, maxAniso, true, 1, 1);
  const bumpMap = setupRepeatTex(b, maxAniso, false, 1, 1);
  return {
    map,
    bumpMap,
    dispose: () => {
      map.dispose();
      bumpMap.dispose();
    },
  };
}

/**
 * Zone ground textures: park grass (g), warm granite plaza (p), urban stone (c), walkways.
 */
export function createZoneTextures(maxAniso: number): {
  grass: THREE.CanvasTexture;
  plaza: THREE.CanvasTexture;
  commercial: THREE.CanvasTexture;
  walkway: THREE.CanvasTexture;
  dispose: () => void;
} {
  // 1. Natural Chongqing park grass (mottled lush green)
  const makeGrass = () => {
    const s = 256;
    const c = document.createElement('canvas');
    c.width = s;
    c.height = s;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#4f7a44';
    ctx.fillRect(0, 0, s, s);
    const rnd = makeRng(112233);
    for (let i = 0; i < 1800; i++) {
      const x = rnd() * s;
      const y = rnd() * s;
      const r = 1.5 + rnd() * 4;
      const pick = rnd();
      ctx.fillStyle =
        pick < 0.4
          ? 'rgba(64,104,52,0.45)'
          : pick < 0.8
          ? 'rgba(104,142,76,0.36)'
          : 'rgba(128,158,88,0.24)';
      ctx.fillRect(x, y, r, r);
    }
    return setupRepeatTex(c, maxAniso, true, 1, 1);
  };

  // 2. Warm granite plaza paving
  const makePlaza = () => {
    const s = 256;
    const c = document.createElement('canvas');
    c.width = s;
    c.height = s;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#c8bfb0';
    ctx.fillRect(0, 0, s, s);
    const rnd = makeRng(223344);
    const step = 32;
    for (let y = 0; y < s; y += step) {
      for (let x = 0; x < s; x += step) {
        const d = Math.floor((rnd() - 0.5) * 18);
        ctx.fillStyle = `rgb(${200 + d}, ${190 + d}, ${174 + d})`;
        ctx.fillRect(x + 1, y + 1, step - 2, step - 2);
      }
    }
    ctx.strokeStyle = 'rgba(110, 98, 84, 0.25)';
    ctx.lineWidth = 1.5;
    for (let i = 0; i <= s; i += step) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, s);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(s, i);
      ctx.stroke();
    }
    return setupRepeatTex(c, maxAniso, true, 1, 1);
  };

  // 3. Darker urban commercial brick/stone paving
  const makeCommercial = () => {
    const s = 256;
    const c = document.createElement('canvas');
    c.width = s;
    c.height = s;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#757985';
    ctx.fillRect(0, 0, s, s);
    const rnd = makeRng(334455);
    const rowH = 24;
    const colW = 48;
    for (let row = 0; row < s / rowH; row++) {
      const off = (row % 2) * (colW * 0.5);
      for (let x = -colW; x < s + colW; x += colW) {
        const v = Math.floor(108 + rnd() * 26);
        ctx.fillStyle = `rgb(${v}, ${v + 2}, ${v + 8})`;
        ctx.fillRect(x + off + 1, row * rowH + 1, colW - 2, rowH - 2);
      }
    }
    return setupRepeatTex(c, maxAniso, true, 1, 1);
  };

  // 4. Clean light pedestrian stone-slab walkway
  const makeWalkway = () => {
    const s = 128;
    const c = document.createElement('canvas');
    c.width = s;
    c.height = s;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#d4ccb8';
    ctx.fillRect(0, 0, s, s);
    ctx.strokeStyle = 'rgba(115, 106, 90, 0.34)';
    ctx.lineWidth = 2;
    for (let i = 0; i <= s; i += 32) {
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(s, i);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(150, 128, 96, 0.45)';
    ctx.lineWidth = 6;
    ctx.strokeRect(3, 0, s - 6, s);
    return setupRepeatTex(c, maxAniso, true, 1, 1);
  };

  const grass = makeGrass();
  const plaza = makePlaza();
  const commercial = makeCommercial();
  const walkway = makeWalkway();

  return {
    grass,
    plaza,
    commercial,
    walkway,
    dispose: () => {
      grass.dispose();
      plaza.dispose();
      commercial.dispose();
      walkway.dispose();
    },
  };
}

/**
 * Generates strict real-world scale (16m x 16m = 5 floors x 3.2m, 6-7 window bays)
 * procedural Chongqing architectural facade texture sets:
 * - res: residential tile wall + recessed balcony shadows + gray-white AC outdoor units & louvers
 * - com (shared with hot): fine aluminum-mullion glass curtain wall + comMech 12th-floor refuge louvers
 * - ret: upper department-store wall + independent retGround (16m x 4.2m) realistic glass storefronts (ZERO blank sign blocks)
 * - pub: crisp light-gray stone piers & clean architectural glass divisions
 * - ind: weathered urban concrete/ceramic tile facade with subtle seams
 * - raffles & rafflesCrystal: silver-blue horizontal curved-feel sail curtain wall + Crystal Skybridge diagrid
 * - theatre: Chongqing Grand Theatre faceted pale cyan-gray semi-reflective sculptural glass
 */
export function createFacadeTextureLibrary(maxAniso: number): {
  byCategory: Record<Exclude<BuildingCategory, 'hot'>, FacadeTextureSet>;
  retGround: FacadeTextureSet;
  comMech: FacadeTextureSet;
  raffles: FacadeTextureSet;
  rafflesCrystal: FacadeTextureSet;
  theatre: FacadeTextureSet;
  dispose: () => void;
} {
  const buildSet = (
    seed: number,
    width: number,
    height: number,
    drawFn: (
      cCtx: CanvasRenderingContext2D,
      eCtx: CanvasRenderingContext2D,
      rCtx: CanvasRenderingContext2D,
      w: number,
      h: number,
      rnd: () => number
    ) => void
  ): FacadeTextureSet => {
    const cc = document.createElement('canvas');
    cc.width = width;
    cc.height = height;
    const ec = document.createElement('canvas');
    ec.width = width;
    ec.height = height;
    const rc = document.createElement('canvas');
    rc.width = width;
    rc.height = height;

    const cCtx = cc.getContext('2d')!;
    const eCtx = ec.getContext('2d')!;
    const rCtx = rc.getContext('2d')!;
    eCtx.fillStyle = '#000000';
    eCtx.fillRect(0, 0, width, height);

    drawFn(cCtx, eCtx, rCtx, width, height, makeRng(seed));

    const map = setupRepeatTex(cc, maxAniso, true);
    const emissiveMap = setupRepeatTex(ec, maxAniso, true);
    const roughnessMap = setupRepeatTex(rc, maxAniso, false);
    return {
      map,
      emissiveMap,
      roughnessMap,
      dispose: () => {
        map.dispose();
        emissiveMap.dispose();
        roughnessMap.dispose();
      },
    };
  };

  // Helper: draw fine vertical glass sky/horizon reflection gradient inside a window pane
  const fillGlassPane = (
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    topCol: string,
    midCol: string,
    botCol: string
  ) => {
    const g = ctx.createLinearGradient(x, y, x, y + h);
    g.addColorStop(0.0, topCol);
    g.addColorStop(0.55, midCol);
    g.addColorStop(1.0, botCol);
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);
  };

  // ---------------------------------------------------------------------------
  // 1. Commercial / Hotel (512x512 = 16m x 16m -> 5 floors x 3.2m, 7 window bays)
  //    Fine aluminum-framed reflective glass curtain wall with layered office light bands.
  // ---------------------------------------------------------------------------
  const com = buildSet(10101, 512, 512, (c, e, r, w, h, rnd) => {
    // Structural dark-silver aluminum curtain-wall backing
    c.fillStyle = '#2c3645';
    c.fillRect(0, 0, w, h);
    r.fillStyle = '#9c9c9c';
    r.fillRect(0, 0, w, h);

    const rows = 5; // exact 3.2m per floor
    const cols = 7; // 2.29m per fine curtain-wall bay

    for (let row = 0; row < rows; row++) {
      const y0 = Math.round((row * h) / rows);
      const y1 = Math.round(((row + 1) * h) / rows);
      const rh = y1 - y0; // ~102px = 3.2m

      // Spandrel opaque glass / structural floor slab band (top 26px = ~0.82m)
      const spandrelH = 26;
      const sg = c.createLinearGradient(0, y0, 0, y0 + spandrelH);
      sg.addColorStop(0.0, '#5a687c');
      sg.addColorStop(0.18, '#364252');
      sg.addColorStop(0.86, '#293444');
      sg.addColorStop(1.0, '#728298');
      c.fillStyle = sg;
      c.fillRect(0, y0, w, spandrelH);
      r.fillStyle = '#565656';
      r.fillRect(0, y0, w, spandrelH);

      // Subtle silver aluminum transom lines framing the vision glass
      c.fillStyle = '#8b99ad';
      c.fillRect(0, y0, w, 2);
      c.fillRect(0, y0 + spandrelH - 2, w, 2);

      // Floor office lighting cluster (natural partial occupancy — never solid dead blocks)
      const floorActive = row === 1 || row === 3 || rnd() < 0.36;
      const warmTone = rnd() < 0.45;

      for (let col = 0; col < cols; col++) {
        const x0 = Math.round((col * w) / cols);
        const x1 = Math.round(((col + 1) * w) / cols);
        const cw = x1 - x0; // ~73px = 2.29m

        // Vertical silver-anodized aluminum primary mullion
        c.fillStyle = '#7c8a9e';
        c.fillRect(x0, y0, 3, rh);
        c.fillStyle = '#202834';
        c.fillRect(x0 + 3, y0, 2, rh);

        const gx = x0 + 5;
        const gy = y0 + spandrelH;
        const gw = cw - 6;
        const gh = rh - spandrelH - 2;

        // Multi-pane curtain vision glass with sky sheen variation
        const vShift = Math.floor((rnd() - 0.5) * 18);
        fillGlassPane(
          c,
          gx,
          gy,
          gw,
          gh,
          `rgb(${112 + vShift}, ${136 + vShift}, ${164 + vShift})`,
          `rgb(${72 + vShift}, ${94 + vShift}, ${122 + vShift})`,
          `rgb(${52 + vShift}, ${68 + vShift}, ${92 + vShift})`
        );
        // Glossy reflective glass roughness
        r.fillStyle = '#202020';
        r.fillRect(gx, gy, gw, gh);

        // Fine secondary sub-mullion splitting each 2.29m bay into 2 crisp vertical panes
        const midX = gx + Math.floor(gw * 0.5);
        c.fillStyle = '#5b687b';
        c.fillRect(midX, gy, 2, gh);
        r.fillStyle = '#8e8e8e';
        r.fillRect(midX, gy, 2, gh);
        // Subtle horizontal transom bar at upper 28% of vision glass
        c.fillStyle = 'rgba(130, 146, 168, 0.55)';
        c.fillRect(gx, gy + Math.floor(gh * 0.28), gw, 2);

        // Subtle interior ceiling & blinds depth in daytime
        c.fillStyle = 'rgba(210, 224, 240, 0.10)';
        c.fillRect(gx + 1, gy + 2, gw - 2, 10);

        // Refined night office light strips (partial bays + ceiling strip shading)
        const isLit = floorActive ? rnd() < 0.62 : rnd() < 0.14;
        if (isLit) {
          const lum = 0.68 + rnd() * 0.32;
          const eg = e.createLinearGradient(gx, gy, gx, gy + gh);
          if (warmTone) {
            eg.addColorStop(0.0, `rgb(${Math.round(252 * lum)}, ${Math.round(220 * lum)}, ${Math.round(156 * lum)})`);
            eg.addColorStop(0.5, `rgb(${Math.round(224 * lum)}, ${Math.round(182 * lum)}, ${Math.round(118 * lum)})`);
            eg.addColorStop(1.0, `rgb(${Math.round(112 * lum)}, ${Math.round(90 * lum)}, ${Math.round(62 * lum)})`);
          } else {
            eg.addColorStop(0.0, `rgb(${Math.round(212 * lum)}, ${Math.round(234 * lum)}, ${Math.round(255 * lum)})`);
            eg.addColorStop(0.55, `rgb(${Math.round(168 * lum)}, ${Math.round(202 * lum)}, ${Math.round(236 * lum)})`);
            eg.addColorStop(1.0, `rgb(${Math.round(86 * lum)}, ${Math.round(112 * lum)}, ${Math.round(140 * lum)})`);
          }
          e.fillStyle = eg;
          e.fillRect(gx + 2, gy + 3, gw - 4, gh - 6);
          // Keep sub-mullion crisp black over glowing glass at night
          e.fillStyle = '#000000';
          e.fillRect(midX, gy, 2, gh);
          // Occasional half-drawn office Venetian blinds
          if (rnd() < 0.32) {
            e.fillStyle = 'rgba(0,0,0,0.68)';
            e.fillRect(gx + 2, gy + 3, gw - 4, Math.floor(gh * (0.28 + rnd() * 0.32)));
          }
        }
      }
    }
  });

  // 1b. Mechanical / Refuge Louver Floor (512x128 = 16m x 3.2m, placed every 12 floors on tall com/hot towers)
  const comMech = buildSet(10199, 512, 128, (c, _e, r, w, h) => {
    c.fillStyle = '#222a34';
    c.fillRect(0, 0, w, h);
    r.fillStyle = '#b8b8b8';
    r.fillRect(0, 0, w, h);
    // Horizontal dark metallic ventilation louver blades
    for (let y = 6; y < h - 6; y += 8) {
      c.fillStyle = '#384352';
      c.fillRect(0, y, w, 3);
      c.fillStyle = '#151b22';
      c.fillRect(0, y + 3, w, 5);
    }
    // Structural steel vertical piers matching the 7-bay curtain grid
    const cols = 7;
    for (let col = 0; col < cols; col++) {
      const x0 = Math.round((col * w) / cols);
      c.fillStyle = '#475466';
      c.fillRect(x0, 0, 7, h);
      c.fillStyle = '#68778c';
      c.fillRect(x0 + 1, 0, 2, h);
    }
    // Heavy upper & lower cornice belt framing the refuge floor
    c.fillStyle = '#5c697a';
    c.fillRect(0, 0, w, 8);
    c.fillRect(0, h - 8, w, 8);
  });

  // ---------------------------------------------------------------------------
  // 2a. Retail Upper Facade (512x512 = 16m x 16m -> 5 floors x 3.2m, 6 bays)
  //     Clean modern Chongqing department store / shopping mall exterior (ZERO blank sign blocks!).
  // ---------------------------------------------------------------------------
  const ret = buildSet(20202, 512, 512, (c, e, r, w, h, rnd) => {
    c.fillStyle = '#cbc3b7';
    c.fillRect(0, 0, w, h);
    r.fillStyle = '#c4c4c4';
    r.fillRect(0, 0, w, h);

    const rows = 5;
    const cols = 6;
    for (let row = 0; row < rows; row++) {
      const y0 = Math.round((row * h) / rows);
      const y1 = Math.round(((row + 1) * h) / rows);
      const rh = y1 - y0;

      // Stone cladding horizontal expansion reveal & subtle cornice
      c.fillStyle = '#b1a89b';
      c.fillRect(0, y0, w, 10);
      c.fillStyle = 'rgba(42, 38, 34, 0.22)';
      c.fillRect(0, y0 + 10, w, 3);

      for (let col = 0; col < cols; col++) {
        const x0 = Math.round((col * w) / cols);
        const x1 = Math.round(((col + 1) * w) / cols);
        const cw = x1 - x0;

        // Dressed architectural stone pier variation
        const d = Math.floor((rnd() - 0.5) * 14);
        c.fillStyle = `rgb(${202 + d}, ${194 + d}, ${182 + d})`;
        c.fillRect(x0 + 1, y0 + 12, cw - 2, rh - 14);
        c.fillStyle = 'rgba(72, 66, 60, 0.25)';
        c.fillRect(x0, y0, 2, rh);

        // Tall clean mall display window (width ~1.95m, height ~2.05m)
        const wx = x0 + 9;
        const wy = y0 + 18;
        const ww = cw - 18;
        const wh = rh - 34;

        c.fillStyle = '#38414d';
        c.fillRect(wx - 2, wy - 2, ww + 4, wh + 4);
        fillGlassPane(c, wx, wy, ww, wh, '#6b8098', '#46586d', '#313e4e');
        r.fillStyle = '#262626';
        r.fillRect(wx, wy, ww, wh);

        // Fine vertical aluminum window mullion
        c.fillStyle = '#7e8a96';
        c.fillRect(wx + Math.floor(ww * 0.5), wy, 2, wh);

        // Warm welcoming mall interior glow at night
        if (rnd() < 0.54) {
          const eg = e.createLinearGradient(wx, wy, wx, wy + wh);
          eg.addColorStop(0.0, '#ffe2a6');
          eg.addColorStop(0.65, '#eab96e');
          eg.addColorStop(1.0, '#9e7440');
          e.fillStyle = eg;
          e.fillRect(wx + 2, wy + 2, ww - 4, wh - 4);
          e.fillStyle = '#000000';
          e.fillRect(wx + Math.floor(ww * 0.5), wy, 2, wh);
        }
      }
    }
  });

  // ---------------------------------------------------------------------------
  // 2b. Retail Ground-Floor Storefronts (512x256 = 16m wide x 4.2m tall, NON-elevated ret only!)
  //     Realistic 4m storefront bays: dark granite piers, display glass windows, entrance doors,
  //     and a clean dark stone signboard lintel frieze at top (3.15..4.2m). ZERO blank color blocks!
  // ---------------------------------------------------------------------------
  const retGround = buildSet(20288, 512, 256, (c, e, r, w, h, rnd) => {
    // Dark honed granite architectural base facade
    c.fillStyle = '#3c414a';
    c.fillRect(0, 0, w, h);
    r.fillStyle = '#b4b4b4';
    r.fillRect(0, 0, w, h);

    // Top lintel fascia band (y = 0..64 -> world 3.15m..4.2m): sleek dark charcoal granite for wall-mounted signs
    const friezeH = 64;
    const fg = c.createLinearGradient(0, 0, 0, friezeH);
    fg.addColorStop(0.0, '#4d535e');
    fg.addColorStop(0.85, '#353a44');
    fg.addColorStop(1.0, '#22262e');
    c.fillStyle = fg;
    c.fillRect(0, 0, w, friezeH);
    c.fillStyle = '#7c8490';
    c.fillRect(0, 0, w, 4);
    c.fillStyle = '#626a78';
    c.fillRect(0, friezeH - 4, w, 4);

    // Ground stone kick-plate plinth (bottom 20px -> world 0..0.33m)
    const plinthY = h - 20;
    c.fillStyle = '#484e57';
    c.fillRect(0, plinthY, w, 20);
    c.fillStyle = '#2d323a';
    c.fillRect(0, plinthY, w, 3);

    // 4 realistic 4.0m shopfront bays across 16m
    const bays = 4;
    const bw = w / bays; // 128px = 4.0m
    for (let i = 0; i < bays; i++) {
      const x0 = Math.round(i * bw);
      const pierW = 18; // ~0.56m dark dressed granite column pier

      // Dressed stone column pier
      const pg = c.createLinearGradient(x0, friezeH, x0 + pierW, friezeH);
      pg.addColorStop(0.0, '#5a606b');
      pg.addColorStop(0.5, '#474d57');
      pg.addColorStop(1.0, '#323740');
      c.fillStyle = pg;
      c.fillRect(x0, friezeH, pierW, h - friezeH);
      // Horizontal granite course seams on column pier
      c.fillStyle = 'rgba(18, 22, 28, 0.45)';
      for (let sy = friezeH + 36; sy < plinthY; sy += 36) {
        c.fillRect(x0, sy, pierW, 2);
      }

      // Storefront opening between piers
      const sx = x0 + pierW + 3;
      const sy = friezeH + 6;
      const sw = bw - pierW - 6;
      const sh = plinthY - sy;

      // Dark anodized aluminum storefront frame
      c.fillStyle = '#222730';
      c.fillRect(sx - 3, sy - 3, sw + 6, sh + 6);

      // Warm lit interior shopfront display window (warm daytime reflection + inviting interior)
      const interiorWarm = i % 2 === 0;
      const wg = c.createLinearGradient(sx, sy, sx, sy + sh);
      wg.addColorStop(0.0, interiorWarm ? '#6e7b88' : '#65788a');
      wg.addColorStop(0.35, interiorWarm ? '#5c5548' : '#4e5864');
      wg.addColorStop(1.0, '#2e2c2a');
      c.fillStyle = wg;
      c.fillRect(sx, sy, sw, sh);
      r.fillStyle = '#181818';
      r.fillRect(sx, sy, sw, sh);

      // Subtle diagonal glass highlight streak (realistic plate glass)
      c.fillStyle = 'rgba(215, 232, 248, 0.16)';
      c.beginPath();
      c.moveTo(sx + 8, sy);
      c.lineTo(sx + 26, sy);
      c.lineTo(sx + 8, sy + sh);
      c.lineTo(sx, sy + sh);
      c.closePath();
      c.fill();

      // Subtle interior display shelf/counter silhouettes
      c.fillStyle = 'rgba(30, 26, 24, 0.45)';
      c.fillRect(sx + 8, sy + sh - 46, sw * 0.56, 46);

      // Glass shop door on right side of bay with stainless push handle
      const doorX = sx + Math.floor(sw * 0.64);
      const doorW = sw - Math.floor(sw * 0.64);
      c.fillStyle = '#252a33';
      c.fillRect(doorX, sy, 3, sh);
      c.fillRect(doorX, sy + 24, doorW, 3); // transom bar above door
      c.fillStyle = '#c8d0da';
      c.fillRect(doorX + 8, sy + Math.floor(sh * 0.52), 3, 24); // stainless pull handle

      // Warm shopfront night illumination (ceiling recessed downlights + warm window interior)
      const eg = e.createLinearGradient(sx, sy, sx, sy + sh);
      if (interiorWarm) {
        eg.addColorStop(0.0, '#fff0c4');
        eg.addColorStop(0.45, '#f2c174');
        eg.addColorStop(1.0, '#855c2e');
      } else {
        eg.addColorStop(0.0, '#eef7ff');
        eg.addColorStop(0.5, '#c8dff2');
        eg.addColorStop(1.0, '#5a6e82');
      }
      e.fillStyle = eg;
      e.fillRect(sx + 2, sy + 2, sw - 4, sh - 4);
      // Keep aluminum door mullion & display counter silhouettes crisp at night
      e.fillStyle = '#000000';
      e.fillRect(doorX, sy, 3, sh);
      e.fillRect(doorX, sy + 24, doorW, 3);
      e.fillStyle = 'rgba(0, 0, 0, 0.42)';
      e.fillRect(sx + 8, sy + sh - 42, sw * 0.54, 42);
      // Subtle soffit downlight dots
      for (let d = 0; d < 3; d++) {
        e.fillStyle = '#ffffff';
        e.fillRect(sx + 14 + d * 28, sy + 4, 10, 4);
      }
      void rnd;
    }
  });

  // ---------------------------------------------------------------------------
  // 3. Residential (512x512 = 16m x 16m -> 5 floors x 3.2m, 6 bays)
  //    Chongqing high-rise apartment ceramic tile wall + finely proportioned windows +
  //    DEEP RECESSED BALCONY SHADOW BANDS + compact gray-white AC OUTDOOR UNITS with louvers!
  //    Random warm lived-in night lights (~26% lit, NEVER uniform solid glowing boxes).
  // ---------------------------------------------------------------------------
  const res = buildSet(30303, 512, 512, (c, e, r, w, h, rnd) => {
    // Neutral cream-stone exterior ceramic tile base (tinted cleanly per-building via vertex colors)
    c.fillStyle = '#d6cfc5';
    c.fillRect(0, 0, w, h);
    r.fillStyle = '#d8d8d8';
    r.fillRect(0, 0, w, h);

    // Subtle Chongqing exterior ceramic tile micro-grid texture
    c.fillStyle = 'rgba(92, 84, 76, 0.08)';
    for (let ty = 0; ty < h; ty += 16) c.fillRect(0, ty, w, 1);
    for (let tx = 0; tx < w; tx += 32) c.fillRect(tx, 0, 1, h);

    const rows = 5; // exact 3.2m floor height
    const cols = 6; // 2.67m per bay (~85px)

    const drawAcUnit = (ax: number, ay: number) => {
      // Compact real-scale AC outdoor unit: ~0.78m x 0.56m = 25px x 18px
      const uw = 24;
      const uh = 17;
      // Drop shadow cast on tile wall
      c.fillStyle = 'rgba(28, 30, 36, 0.42)';
      c.fillRect(ax + 2, ay + 3, uw, uh);
      // Steel wall bracket underneath
      c.fillStyle = '#5c636e';
      c.fillRect(ax + 3, ay + uh, 2, 5);
      c.fillRect(ax + uw - 5, ay + uh, 2, 5);
      // Off-white / light-gray metal casing
      c.fillStyle = '#dfe4ea';
      c.fillRect(ax, ay, uw, uh);
      c.strokeStyle = '#9aa3ae';
      c.lineWidth = 1;
      c.strokeRect(ax + 0.5, ay + 0.5, uw - 1, uh - 1);
      // Top bevel highlight
      c.fillStyle = '#f4f7fa';
      c.fillRect(ax + 1, ay + 1, uw - 2, 2);
      // Circular dark fan louver grille on left side
      c.fillStyle = '#333a44';
      c.beginPath();
      c.arc(ax + 8, ay + 9, 5.5, 0, Math.PI * 2);
      c.fill();
      c.strokeStyle = '#7e8896';
      c.lineWidth = 1;
      for (let ly = ay + 5; ly <= ay + 13; ly += 2.5) {
        c.beginPath();
        c.moveTo(ax + 3, ly);
        c.lineTo(ax + 13, ly);
        c.stroke();
      }
      // Right-side horizontal intake vents
      c.fillStyle = '#5c6470';
      for (let vy = ay + 4; vy <= ay + 12; vy += 3) {
        c.fillRect(ax + 16, vy, 6, 1.5);
      }
      r.fillStyle = '#909090';
      r.fillRect(ax, ay, uw, uh);
    };

    for (let row = 0; row < rows; row++) {
      const y0 = Math.round((row * h) / rows);
      const y1 = Math.round(((row + 1) * h) / rows);
      const rh = y1 - y0; // ~102px = 3.2m

      // Concrete floor slab ledge & soft overhang shadow strip
      c.fillStyle = '#beb6aa';
      c.fillRect(0, y0, w, 6);
      c.fillStyle = 'rgba(46, 42, 38, 0.24)';
      c.fillRect(0, y0 + 6, w, 4);

      for (let col = 0; col < cols; col++) {
        const x0 = Math.round((col * w) / cols);
        const x1 = Math.round(((col + 1) * w) / cols);
        const cw = x1 - x0; // ~85px = 2.67m

        // Alternate realistic recessed balconies (cols 0, 2, 3, 5 pattern) vs room windows with AC cages
        const isBalcony = col === 1 || col === 2 || col === 4;

        if (isBalcony) {
          // RECESSED BALCONY BAY with deep dark shadow ceiling band + railing + inner sliding glass door
          const bx = x0 + 4;
          const by = y0 + 8;
          const bw = cw - 8;
          const bh = rh - 12;

          // Deep recessed dark balcony cavity & upper ceiling shadow band
          const bg = c.createLinearGradient(bx, by, bx, by + bh);
          bg.addColorStop(0.0, '#232830'); // deep slab shadow directly under upper balcony
          bg.addColorStop(0.24, '#363c46');
          bg.addColorStop(0.65, '#4c525c');
          bg.addColorStop(1.0, '#626872');
          c.fillStyle = bg;
          c.fillRect(bx, by, bw, bh);

          // Inner recessed sliding balcony glass door
          const dx = bx + 8;
          const dy = by + 12;
          const dw = bw - 16;
          const dh = bh - 20;
          fillGlassPane(c, dx, dy, dw, dh, '#3a4a5c', '#2c3846', '#222b36');
          r.fillStyle = '#383838';
          r.fillRect(dx, dy, dw, dh);
          c.fillStyle = '#7e8690';
          c.fillRect(dx + Math.floor(dw * 0.5), dy, 2, dh);

          // Subtle night warm apartment glow behind balcony door (~26% lit)
          if (rnd() < 0.26) {
            const warm = rnd() < 0.84;
            const lum = 0.62 + rnd() * 0.36;
            e.fillStyle = warm
              ? `rgb(${Math.round(255 * lum)}, ${Math.round(198 * lum)}, ${Math.round(115 * lum)})`
              : `rgb(${Math.round(196 * lum)}, ${Math.round(220 * lum)}, ${Math.round(248 * lum)})`;
            e.fillRect(dx + 2, dy + 4, dw - 4, dh - 26);
            e.fillStyle = '#000000';
            e.fillRect(dx + Math.floor(dw * 0.5), dy, 2, dh);
          }

          // Balcony front parapet / glass & dark metal guardrail (lower ~1.08m = 35px)
          const railY = by + bh - 34;
          c.fillStyle = 'rgba(138, 162, 182, 0.42)';
          c.fillRect(bx, railY + 4, bw, 22);
          c.fillStyle = '#2d333c';
          c.fillRect(bx, railY, bw, 3); // top handrail
          c.fillRect(bx, railY + 26, bw, 8); // concrete balcony toe curb
          // Vertical metal balusters
          c.fillStyle = 'rgba(42, 48, 56, 0.72)';
          for (let rx = bx + 6; rx < bx + bw - 4; rx += 11) {
            c.fillRect(rx, railY + 3, 2, 23);
          }
          // Concrete floor slab lip beneath balcony
          c.fillStyle = '#c8c0b4';
          c.fillRect(bx - 2, by + bh - 4, bw + 4, 5);

          // Compact AC unit tucked cleanly in corner of every other balcony
          if ((row + col) % 2 === 0) {
            drawAcUnit(bx + bw - 26, railY + 6);
          }
        } else {
          // STANDARD APARTMENT BEDROOM/LIVING WINDOW + EXTERIOR AC OUTDOOR UNIT
          // Realistic window size: ~1.45m wide x 1.48m tall (46px x 47px)
          const wx = x0 + 10;
          const wy = y0 + 20;
          const ww = Math.max(38, cw - 34);
          const wh = 46;

          // Recessed stone reveal shadow
          c.fillStyle = '#5c5852';
          c.fillRect(wx - 2, wy - 2, ww + 4, wh + 4);
          // Crisp light aluminum window frame
          c.fillStyle = '#c4cbd4';
          c.fillRect(wx - 1, wy - 1, ww + 2, wh + 2);
          // Dark reflective window glass
          fillGlassPane(c, wx + 2, wy + 2, ww - 4, wh - 4, '#4c5f74', '#364556', '#283340');
          r.fillStyle = '#2c2c2c';
          r.fillRect(wx + 2, wy + 2, ww - 4, wh - 4);
          // Sliding casement center mullion + upper vent bar
          c.fillStyle = '#b4bcc6';
          c.fillRect(wx + Math.floor(ww * 0.5), wy + 1, 2, wh - 2);
          c.fillRect(wx + 1, wy + 12, ww - 2, 2);
          // Projecting light stone sill + shadow under sill
          c.fillStyle = '#e0d9ce';
          c.fillRect(wx - 3, wy + wh + 1, ww + 6, 4);
          c.fillStyle = 'rgba(42, 38, 34, 0.30)';
          c.fillRect(wx - 2, wy + wh + 5, ww + 4, 3);

          // Compact gray-white AC outdoor unit mounted right beside/below window
          if ((row * 3 + col) % 3 !== 2) {
            const acX = Math.min(x1 - 26, wx + ww + 2);
            const acY = wy + wh - 14;
            drawAcUnit(acX, acY);
          }

          // Random warm residential night illumination (~24% lit)
          if (rnd() < 0.24) {
            const warm = rnd() < 0.85;
            const lum = 0.6 + rnd() * 0.4;
            const eg = e.createLinearGradient(wx, wy, wx, wy + wh);
            if (warm) {
              eg.addColorStop(0.0, `rgb(${Math.round(255 * lum)}, ${Math.round(212 * lum)}, ${Math.round(132 * lum)})`);
              eg.addColorStop(1.0, `rgb(${Math.round(212 * lum)}, ${Math.round(152 * lum)}, ${Math.round(82 * lum)})`);
            } else {
              eg.addColorStop(0.0, `rgb(${Math.round(196 * lum)}, ${Math.round(224 * lum)}, ${Math.round(252 * lum)})`);
              eg.addColorStop(1.0, `rgb(${Math.round(140 * lum)}, ${Math.round(176 * lum)}, ${Math.round(218 * lum)})`);
            }
            e.fillStyle = eg;
            e.fillRect(wx + 3, wy + 3, ww - 6, wh - 6);
            e.fillStyle = '#000000';
            e.fillRect(wx + Math.floor(ww * 0.5), wy + 1, 2, wh - 2);
            e.fillRect(wx + 1, wy + 12, ww - 2, 2);
          }
        }
      }
    }
  });

  // ---------------------------------------------------------------------------
  // 4. Public / Civic Buildings (512x512 = 16m x 16m -> 5 floors x 3.2m, 6 bays)
  //    Clean crisp light-gray dressed stone pilasters + generous subdivided glass bays.
  // ---------------------------------------------------------------------------
  const pub = buildSet(40404, 512, 512, (c, e, r, w, h, rnd) => {
    c.fillStyle = '#d2d5da';
    c.fillRect(0, 0, w, h);
    r.fillStyle = '#cbcbcb';
    r.fillRect(0, 0, w, h);

    const rows = 5;
    const cols = 6;
    for (let row = 0; row < rows; row++) {
      const y0 = Math.round((row * h) / rows);
      const y1 = Math.round(((row + 1) * h) / rows);
      const rh = y1 - y0;

      // Crisp horizontal limestone stringcourse band
      c.fillStyle = '#bfc4cc';
      c.fillRect(0, y0, w, 14);
      c.fillStyle = 'rgba(38, 44, 54, 0.24)';
      c.fillRect(0, y0 + 14, w, 3);

      for (let col = 0; col < cols; col++) {
        const x0 = Math.round((col * w) / cols);
        const x1 = Math.round(((col + 1) * w) / cols);
        const cw = x1 - x0;

        // Clean light-gray vertical stone pier joints
        c.fillStyle = 'rgba(72, 78, 88, 0.24)';
        c.fillRect(x0, y0, 2, rh);

        const wx = x0 + 8;
        const wy = y0 + 19;
        const ww = cw - 16;
        const wh = rh - 28;

        c.fillStyle = '#485464';
        c.fillRect(wx - 2, wy - 2, ww + 4, wh + 4);
        fillGlassPane(c, wx, wy, ww, wh, '#7c96b2', '#526b85', '#3b5066');
        r.fillStyle = '#222222';
        r.fillRect(wx, wy, ww, wh);

        // Crisp silver architectural glass subdivisions
        c.fillStyle = '#a8b5c4';
        c.fillRect(wx + Math.floor(ww * 0.5), wy, 2, wh);
        c.fillRect(wx, wy + Math.floor(wh * 0.34), ww, 2);

        if (rnd() < 0.34) {
          e.fillStyle = '#ffe9bd';
          e.fillRect(wx + 2, wy + 2, ww - 4, wh - 4);
          e.fillStyle = '#000000';
          e.fillRect(wx + Math.floor(ww * 0.5), wy, 2, wh);
          e.fillRect(wx, wy + Math.floor(wh * 0.34), ww, 2);
        }
      }
    }
  });

  // ---------------------------------------------------------------------------
  // 5. Industrial / Older Low-Rise Urban Concrete & Ceramic Tile (512x512 = 16m x 16m, 5 floors x 6 bays)
  // ---------------------------------------------------------------------------
  const ind = buildSet(50505, 512, 512, (c, e, r, w, h, rnd) => {
    c.fillStyle = '#9a968f';
    c.fillRect(0, 0, w, h);
    r.fillStyle = '#e6e6e6';
    r.fillRect(0, 0, w, h);

    // Subtle weathered concrete tonal variation & rainwater drip streaks
    for (let i = 0; i < 420; i++) {
      const x = rnd() * w;
      const y = rnd() * h;
      const v = 128 + Math.floor(rnd() * 40);
      c.fillStyle = `rgba(${v},${v - 2},${v - 6},0.22)`;
      c.fillRect(x, y, 4 + rnd() * 14, 2 + rnd() * 8);
    }

    const rows = 5;
    const cols = 6;
    for (let row = 0; row < rows; row++) {
      const y0 = Math.round((row * h) / rows);
      const y1 = Math.round(((row + 1) * h) / rows);
      const rh = y1 - y0;

      // Subtle weathered concrete expansion seam
      c.fillStyle = 'rgba(48, 46, 44, 0.34)';
      c.fillRect(0, y0, w, 3);
      c.fillStyle = 'rgba(218, 214, 206, 0.20)';
      c.fillRect(0, y0 + 3, w, 2);

      for (let col = 0; col < cols; col++) {
        const x0 = Math.round((col * w) / cols);
        const x1 = Math.round(((col + 1) * w) / cols);
        const cw = x1 - x0;

        c.fillStyle = 'rgba(54, 52, 50, 0.20)';
        c.fillRect(x0, y0, 2, rh);

        const wx = x0 + 14;
        const wy = y0 + 24;
        const ww = cw - 28;
        const wh = 42;

        c.fillStyle = '#585652';
        c.fillRect(wx - 2, wy - 2, ww + 4, wh + 4);
        fillGlassPane(c, wx, wy, ww, wh, '#4a5562', '#353e49', '#293038');
        r.fillStyle = '#424242';
        r.fillRect(wx, wy, ww, wh);
        c.fillStyle = '#8b8e92';
        c.fillRect(wx + Math.floor(ww * 0.5), wy, 2, wh);
        // Subtle weathered sill drip stain
        c.fillStyle = 'rgba(50, 48, 46, 0.24)';
        c.fillRect(wx, wy + wh + 2, ww, 10);

        if (rnd() < 0.14) {
          e.fillStyle = '#ffc97a';
          e.fillRect(wx + 2, wy + 2, ww - 4, wh - 4);
          e.fillStyle = '#000000';
          e.fillRect(wx + Math.floor(ww * 0.5), wy, 2, wh);
        }
      }
    }
  });

  // ---------------------------------------------------------------------------
  // Landmark 1a: Raffles City Chongqing (T1~T6 / T3N / T3S / T4N / T4S)
  // 512x512 = 16m x 16m (5 floors x 3.2m, 7 bays): bright silver-blue horizontal curved-feel sail curtain wall
  // with dense, luminous warm-white & ice-blue tech horizontal light bands + crisp window grids at night.
  // ---------------------------------------------------------------------------
  const raffles = buildSet(60606, 512, 512, (c, e, r, w, h, rnd) => {
    c.fillStyle = '#537ea3';
    c.fillRect(0, 0, w, h);
    r.fillStyle = '#1a1a1a';
    r.fillRect(0, 0, w, h);

    const rows = 5;
    const cols = 7;
    for (let row = 0; row < rows; row++) {
      const y0 = Math.round((row * h) / rows);
      const y1 = Math.round(((row + 1) * h) / rows);
      const rh = y1 - y0;

      // Iconic gleaming brushed-silver curved-sail horizontal aluminum ribbon band (daytime)
      const rb = c.createLinearGradient(0, y0, 0, y0 + 22);
      rb.addColorStop(0.0, '#f0f7ff');
      rb.addColorStop(0.35, '#c6ddf2');
      rb.addColorStop(0.75, '#89accb');
      rb.addColorStop(1.0, '#dcebfa');
      c.fillStyle = rb;
      c.fillRect(0, y0, w, 22);
      r.fillStyle = '#3c3c3c';
      r.fillRect(0, y0, w, 22);

      // Bold horizontal tech LED light strip on alternating sail floors (high contrast against dark glass, never mipmaps to gray!)
      if (row === 0 || row === 3) {
        const isIceRibbon = row === 0;
        const eb = e.createLinearGradient(0, y0 + 2, 0, y0 + 20);
        if (isIceRibbon) {
          eb.addColorStop(0.0, '#00c8ff');
          eb.addColorStop(0.5, '#6cf0ff');
          eb.addColorStop(1.0, '#00a8f0');
        } else {
          eb.addColorStop(0.0, '#ff9d14');
          eb.addColorStop(0.5, '#ffda66');
          eb.addColorStop(1.0, '#f08c08');
        }
        e.fillStyle = eb;
        e.fillRect(0, y0 + 2, w, 18);
      }

      for (let col = 0; col < cols; col++) {
        const x0 = Math.round((col * w) / cols);
        const x1 = Math.round(((col + 1) * w) / cols);
        const cw = x1 - x0;

        // Curved-feel bright silver-blue specular glass modulation across columns
        const curveSheen = Math.sin(((col + 0.5) / cols) * Math.PI) * 26;
        const gx = x0 + 2;
        const gy = y0 + 22;
        const gw = cw - 4;
        const gh = rh - 24;

        fillGlassPane(
          c,
          gx,
          gy,
          gw,
          gh,
          `rgb(${Math.round(138 + curveSheen)}, ${Math.round(184 + curveSheen)}, ${Math.round(224 + curveSheen * 0.7)})`,
          `rgb(${Math.round(86 + curveSheen)}, ${Math.round(136 + curveSheen)}, ${Math.round(182 + curveSheen * 0.8)})`,
          `rgb(${Math.round(62 + curveSheen * 0.7)}, ${Math.round(104 + curveSheen * 0.7)}, ${Math.round(148 + curveSheen * 0.7)})`
        );
        // Fine silver vertical sail fin mullion
        c.fillStyle = '#d4e8fa';
        c.fillRect(x0, y0 + 22, 2, gh);

        // Selective high-contrast warm-gold & electric ice-blue office windows (~42% lit) against dark midnight glass
        if (rnd() < 0.42) {
          const warm = row === 2 || row === 3 ? rnd() < 0.82 : rnd() < 0.35;
          const wg = e.createLinearGradient(gx, gy, gx, gy + gh);
          if (warm) {
            wg.addColorStop(0.0, '#ffd866');
            wg.addColorStop(0.55, '#ffb426');
            wg.addColorStop(1.0, '#e0840c');
          } else {
            wg.addColorStop(0.0, '#6ceeff');
            wg.addColorStop(0.55, '#18c8ff');
            wg.addColorStop(1.0, '#0888e0');
          }
          e.fillStyle = wg;
          e.fillRect(gx + 3, gy + 5, gw - 6, gh - 10);
        } else {
          // Deep midnight glass on unlit panes so bright tech ribbons & lit windows pop cleanly
          e.fillStyle = '#030a18';
          e.fillRect(gx + 2, gy + 2, gw - 4, gh - 4);
        }
        // Dark vertical mullions preserve architectural rhythm at night
        e.fillStyle = '#02060e';
        e.fillRect(x0, y0 + 20, 4, gh + 4);
      }
    }
  });

  // ---------------------------------------------------------------------------
  // Landmark 1b: Raffles City "The Crystal" Skybridge (水晶連廊)
  // 512x512 = 16m x 16m: silver structural diagrid glass conservatory in daytime,
  // pure rich saturated warm champagne-gold conservatory glow at night (never cancels to gray!)
  // ---------------------------------------------------------------------------
  const rafflesCrystal = buildSet(60688, 512, 512, (c, e, r, w, h) => {
    const bg = c.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0.0, '#c8e9ff');
    bg.addColorStop(0.28, '#8ec8ee');
    bg.addColorStop(0.62, '#6ca9d6');
    bg.addColorStop(1.0, '#b8dcf5');
    c.fillStyle = bg;
    c.fillRect(0, 0, w, h);

    r.fillStyle = '#161616';
    r.fillRect(0, 0, w, h);

    // Rich saturated warm champagne-gold conservatory glow (no cyan mixing inside tile -> zero gray washout!)
    const eg = e.createLinearGradient(0, 0, 0, h);
    eg.addColorStop(0.0, '#ffcf52');
    eg.addColorStop(0.28, '#ffb624');
    eg.addColorStop(0.58, '#ffa010');
    eg.addColorStop(0.84, '#ffc842');
    eg.addColorStop(1.0, '#ffae1a');
    e.fillStyle = eg;
    e.fillRect(0, 0, w, h);

    // Sleek silver-white horizontal floor & cornice ribs
    for (const ry of [14, 128, 256, 384, 496]) {
      c.fillStyle = '#eef6ff';
      c.fillRect(0, ry - 5, w, 10);
      r.fillStyle = '#525252';
      r.fillRect(0, ry - 5, w, 10);
      e.fillStyle = ry === 14 || ry === 496 ? '#ffe27a' : '#5c3c0e';
      e.fillRect(0, ry - 4, w, 8);
    }

    // Crisp structural silver diagonal diagrid glazing ribs (signature Crystal facade!)
    const step = 64;
    c.strokeStyle = '#e2effa';
    c.lineWidth = 4;
    e.strokeStyle = 'rgba(36, 20, 4, 0.72)';
    e.lineWidth = 5;
    for (let x = -h; x <= w + h; x += step) {
      c.beginPath();
      c.moveTo(x, 0);
      c.lineTo(x + h, h);
      c.stroke();
      c.beginPath();
      c.moveTo(x + h, 0);
      c.lineTo(x, h);
      c.stroke();

      e.beginPath();
      e.moveTo(x, 0);
      e.lineTo(x + h, h);
      e.stroke();
      e.beginPath();
      e.moveTo(x + h, 0);
      e.lineTo(x, h);
      e.stroke();
    }
  });

  // ---------------------------------------------------------------------------
  // Landmark 2: Chongqing Grand Theatre (重慶大劇院)
  // 512x512 = 16m x 16m: pale cyan-gray faceted semi-reflective sculptural glass panels,
  // luminous cyan-blue gradient architectural glow at night.
  // ---------------------------------------------------------------------------
  const theatre = buildSet(70707, 512, 512, (c, e, r, w, h, rnd) => {
    c.fillStyle = '#8ebec0';
    c.fillRect(0, 0, w, h);
    r.fillStyle = '#1a1a1a';
    r.fillRect(0, 0, w, h);

    // Night gradient: soft cyan-blue architectural glow fading subtly upward
    const neg = e.createLinearGradient(0, h, 0, 0);
    neg.addColorStop(0.0, '#2ec8d6');
    neg.addColorStop(0.45, '#5ce6df');
    neg.addColorStop(1.0, '#1c6d82');
    e.fillStyle = neg;
    e.fillRect(0, 0, w, h);

    const step = 64; // 2m x 2m crisp faceted glass modules
    for (let y = 0; y < h; y += step) {
      const vFrac = 1 - y / h;
      for (let x = 0; x < w; x += step) {
        const flip = ((x / step) + (y / step)) % 2 === 0;
        const lum1 = 158 + Math.floor(rnd() * 34 + vFrac * 24);
        const lum2 = 128 + Math.floor(rnd() * 32 + vFrac * 20);

        // Facet triangle 1 (pale cyan-silver semi-reflective glass)
        c.fillStyle = `rgb(${Math.round(lum1 * 0.72)}, ${Math.round(lum1 * 0.96)}, ${Math.round(lum1 * 0.98)})`;
        c.beginPath();
        if (flip) {
          c.moveTo(x, y);
          c.lineTo(x + step, y);
          c.lineTo(x, y + step);
        } else {
          c.moveTo(x, y);
          c.lineTo(x + step, y);
          c.lineTo(x + step, y + step);
        }
        c.closePath();
        c.fill();

        // Facet triangle 2 (cool slate-aqua shadow plane for sharp sculpted chisel contrast)
        c.fillStyle = `rgb(${Math.round(lum2 * 0.66)}, ${Math.round(lum2 * 0.9)}, ${Math.round(lum2 * 0.94)})`;
        c.beginPath();
        if (flip) {
          c.moveTo(x + step, y);
          c.lineTo(x + step, y + step);
          c.lineTo(x, y + step);
        } else {
          c.moveTo(x, y);
          c.lineTo(x + step, y + step);
          c.lineTo(x, y + step);
        }
        c.closePath();
        c.fill();

        // Crisp silver-aluminum faceted bevel frame + glowing cyan seam at night
        c.strokeStyle = '#d6f0f2';
        c.lineWidth = 2.2;
        c.strokeRect(x, y, step, step);
        c.beginPath();
        if (flip) {
          c.moveTo(x + step, y);
          c.lineTo(x, y + step);
        } else {
          c.moveTo(x, y);
          c.lineTo(x + step, y + step);
        }
        c.stroke();

        // Modulate facet luminosity at night so the sculptural facets pop vividly
        e.fillStyle = rnd() < 0.5 ? 'rgba(18, 52, 68, 0.32)' : 'rgba(148, 255, 245, 0.22)';
        e.fillRect(x + 2, y + 2, step - 4, step - 4);
        e.strokeStyle = 'rgba(165, 255, 248, 0.85)';
        e.lineWidth = 2.5;
        e.strokeRect(x + 1, y + 1, step - 2, step - 2);
      }
    }
  });

  const byCategory: Record<Exclude<BuildingCategory, 'hot'>, FacadeTextureSet> = {
    com,
    ret,
    res,
    pub,
    ind,
  };

  return {
    byCategory,
    retGround,
    comMech,
    raffles,
    rafflesCrystal,
    theatre,
    dispose: () => {
      com.dispose();
      comMech.dispose();
      ret.dispose();
      retGround.dispose();
      res.dispose();
      pub.dispose();
      ind.dispose();
      raffles.dispose();
      rafflesCrystal.dispose();
      theatre.dispose();
    },
  };
}

/**
 * Generates crisp green/blue highway nameplate texture for tunnel portals
 * (e.g. 千厮门隧道 / 东水门地下道) with bold name and "限高 4.5m".
 */
export function createTunnelSignTexture(name: string): THREE.CanvasTexture {
  const w = 512;
  const h = 148;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  const label = name && name.trim().length > 0 ? name.trim().slice(0, 10) : '隧道';
  const isUnderpass = label.includes('地下道') || label.includes('环道');
  ctx.fillStyle = isUnderpass ? '#1452a8' : '#0c7546';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 7;
  ctx.strokeRect(8, 8, w - 16, h - 16);

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 54px "Noto Sans TC", "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, w / 2, 56);

  ctx.fillStyle = '#ffe066';
  ctx.font = 'bold 28px "Noto Sans TC", "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText('限高 4.5m', w / 2, 110);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Light/mid-gray striped tiled concrete interior wall texture for hollow Chongqing tunnels
 * (never pure black) with subtle panel joints and lower dado band.
 */
export function createTunnelWallTexture(maxAniso: number): THREE.CanvasTexture {
  const w = 256;
  const h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  // Base light-mid gray concrete gradient (darker lower dado, lighter upper wall)
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0.0, '#777f8b');
  grad.addColorStop(0.55, '#98a0ac');
  grad.addColorStop(0.84, '#8d95a1');
  grad.addColorStop(1.0, '#626a75');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Horizontal concrete ribbing / reflective tile bands for strong speed perception
  for (let y = 0; y < h; y += 32) {
    ctx.fillStyle = y % 64 === 0 ? 'rgba(255,255,255,0.08)' : 'rgba(30,36,46,0.09)';
    ctx.fillRect(0, y, w, 12);
    ctx.fillStyle = 'rgba(40,46,56,0.22)';
    ctx.fillRect(0, y + 30, w, 2);
  }

  // Vertical concrete panel seams
  ctx.fillStyle = 'rgba(38,44,54,0.28)';
  for (let x = 0; x < w; x += 64) {
    ctx.fillRect(x, 0, 3, h);
  }

  // Subtle amber-yellow reflective crash guide band near floor (matches 3D amber strip)
  ctx.fillStyle = '#d99a26';
  ctx.fillRect(0, h - 22, w, 9);
  ctx.fillStyle = '#ffe082';
  for (let x = 8; x < w; x += 64) {
    ctx.fillRect(x, h - 20, 22, 5);
  }

  return setupRepeatTex(c, maxAniso, true, 1, 1);
}

/**
 * Crisp yellow-and-black diagonal hazard stripe texture for tunnel portal lower pillars.
 */
export function createHazardStripeTexture(maxAniso: number): THREE.CanvasTexture {
  const s = 128;
  const c = document.createElement('canvas');
  c.width = s;
  c.height = s;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = '#f2bf24';
  ctx.fillRect(0, 0, s, s);
  ctx.fillStyle = '#1b1d22';
  const step = 32;
  for (let i = -s; i < s * 2; i += step) {
    ctx.beginPath();
    ctx.moveTo(i, s);
    ctx.lineTo(i + step * 0.5, s);
    ctx.lineTo(i + s + step * 0.5, 0);
    ctx.lineTo(i + s, 0);
    ctx.closePath();
    ctx.fill();
  }

  return setupRepeatTex(c, maxAniso, true, 1, 1);
}

/**
 * Generates a lightweight Chinese POI sign CanvasTexture based on category:
 * - metro: Chongqing CRT rail roundel + station name
 * - tour / hist: Prominent gold/vermilion landmark plaque
 * - shop / restaurant / cafe / fast_food / bar: Vertical Chongqing neon signboard
 */
export function createPoiSignTexture(
  category: string,
  name: string,
  isNightLike: boolean
): { tex: THREE.CanvasTexture; aspect: number; isVertical: boolean } {
  const shortName = name.length > 8 ? name.slice(0, 8) : name;

  if (category === 'metro') {
    const w = 320;
    const h = 96;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d')!;

    // Pill-free chamfered crisp transit plaque
    ctx.fillStyle = isNightLike ? 'rgba(14, 24, 52, 0.94)' : 'rgba(20, 42, 86, 0.95)';
    ctx.fillRect(4, 10, w - 8, h - 20);
    ctx.strokeStyle = '#2cd46b';
    ctx.lineWidth = 4;
    ctx.strokeRect(6, 12, w - 12, h - 24);

    // CRT green-yellow rail roundel badge
    ctx.fillStyle = '#18a852';
    ctx.beginPath();
    ctx.arc(48, h / 2, 26, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 26px "Chakra Petch", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('M', 48, h / 2 + 1);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 34px "Noto Sans TC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(shortName, 88, h / 2 + 2);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return { tex, aspect: w / h, isVertical: false };
  }

  if (category === 'tour' || category === 'hist') {
    const w = 360;
    const h = 92;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d')!;

    const isHist = category === 'hist';
    ctx.fillStyle = isHist ? 'rgba(128, 32, 24, 0.94)' : 'rgba(182, 92, 20, 0.94)';
    ctx.fillRect(4, 8, w - 8, h - 16);
    ctx.strokeStyle = '#ffdf85';
    ctx.lineWidth = 4;
    ctx.strokeRect(8, 12, w - 16, h - 24);

    ctx.fillStyle = '#fff5d4';
    ctx.font = 'bold 34px "Noto Sans TC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(shortName, w / 2, h / 2 + 2);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return { tex, aspect: w / h, isVertical: false };
  }

  // Commercial / dining / neon vertical Chongqing signboard
  const chars = [...shortName.slice(0, 5)];
  const w = 88;
  const h = Math.max(180, chars.length * 44 + 34);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  let bg = '#9e1c20';
  let border = '#ffd262';
  let fg = '#fff3c4';
  if (category === 'cafe' || category === 'bar') {
    bg = '#0d364d';
    border = '#42ebff';
    fg = '#dffaff';
  } else if (category === 'fast_food' || category === 'restaurant') {
    bg = '#b84214';
    border = '#ffb84d';
    fg = '#fff6df';
  } else if (category === 'bank' || category === 'hospital' || category === 'school') {
    bg = '#1b3e6e';
    border = '#a8d1ff';
    fg = '#ffffff';
  }

  ctx.fillStyle = isNightLike ? bg : bg;
  ctx.fillRect(4, 4, w - 8, h - 8);
  ctx.strokeStyle = border;
  ctx.lineWidth = 5;
  ctx.strokeRect(6, 6, w - 12, h - 12);

  ctx.fillStyle = fg;
  ctx.font = 'bold 36px "Noto Sans TC", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const startY = (h - (chars.length - 1) * 42) / 2;
  chars.forEach((ch, idx) => {
    ctx.fillText(ch, w / 2, startY + idx * 42);
  });

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return { tex, aspect: w / h, isVertical: true };
}

/**
 * High-detail 512x512 seamless worn dark-gray asphalt texture set (represents 8m x 8m):
 * fine mineral aggregate speckle, soft weathered tonal patches, and subtle wheel-track sheen.
 */
export function createWornAsphaltTextures(maxAniso: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  dispose: () => void;
} {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;

  const b = document.createElement('canvas');
  b.width = size;
  b.height = size;
  const bCtx = b.getContext('2d')!;

  const r = document.createElement('canvas');
  r.width = size;
  r.height = size;
  const rCtx = r.getContext('2d')!;

  // Base worn dark-gray Chongqing asphalt (deep weathered charcoal, balanced for day/dusk/night tints)
  ctx.fillStyle = '#484d55';
  ctx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#dcdcdc';
  rCtx.fillRect(0, 0, size, size);

  const rnd = makeRng(904217);

  // 1. Seamless low-frequency weathering patches (wrapped across all 9 tile neighbors)
  for (let i = 0; i < 64; i++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const rx = 22 + rnd() * 58;
    const ry = 26 + rnd() * 72;
    const darker = rnd() < 0.55;
    const alpha = 0.04 + rnd() * 0.055;
    ctx.fillStyle = darker
      ? `rgba(34, 38, 44, ${alpha.toFixed(3)})`
      : `rgba(104, 110, 120, ${alpha.toFixed(3)})`;
    rCtx.fillStyle = darker ? 'rgba(186, 186, 186, 0.14)' : 'rgba(235, 235, 235, 0.12)';
    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        ctx.beginPath();
        ctx.ellipse(x + ox, y + oy, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();
        rCtx.beginPath();
        rCtx.ellipse(x + ox, y + oy, rx, ry, 0, 0, Math.PI * 2);
        rCtx.fill();
      }
    }
  }

  // 2. Subtle longitudinal tire wear bands (very faint dark polished wheel-track streaks along V)
  const trackPositions = [0.16, 0.34, 0.66, 0.84];
  for (const frac of trackPositions) {
    const cx = frac * size;
    const halfBand = size * 0.068;
    const grad = ctx.createLinearGradient(cx - halfBand, 0, cx + halfBand, 0);
    grad.addColorStop(0.0, 'rgba(26, 29, 36, 0.0)');
    grad.addColorStop(0.5, 'rgba(26, 29, 36, 0.13)');
    grad.addColorStop(1.0, 'rgba(26, 29, 36, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(cx - halfBand, 0, halfBand * 2, size);

    const rGrad = rCtx.createLinearGradient(cx - halfBand, 0, cx + halfBand, 0);
    rGrad.addColorStop(0.0, 'rgba(165, 165, 165, 0.0)');
    rGrad.addColorStop(0.5, 'rgba(165, 165, 165, 0.24)');
    rGrad.addColorStop(1.0, 'rgba(165, 165, 165, 0.0)');
    rCtx.fillStyle = rGrad;
    rCtx.fillRect(cx - halfBand, 0, halfBand * 2, size);
  }

  // 3. Multi-scale crushed basalt & quartz mineral aggregate grain (tactile real asphalt look)
  for (let i = 0; i < 24000; i++) {
    const x = Math.floor(rnd() * size);
    const y = Math.floor(rnd() * size);
    const sz = rnd() < 0.78 ? 1 : rnd() < 0.95 ? 2 : 3;
    const pick = rnd();
    let v: number;
    let bv: number;
    if (pick < 0.45) {
      v = 50 + Math.floor(rnd() * 16); // dark basalt grain
      bv = 82 + Math.floor(rnd() * 34);
    } else if (pick < 0.86) {
      v = 72 + Math.floor(rnd() * 16); // mid aggregate
      bv = 122 + Math.floor(rnd() * 32);
    } else {
      v = 94 + Math.floor(rnd() * 20); // fine pale mineral grit (subtle, realistic)
      bv = 158 + Math.floor(rnd() * 40);
    }
    ctx.fillStyle = `rgb(${v},${v + 2},${v + 4})`;
    ctx.fillRect(x, y, sz, sz);
    bCtx.fillStyle = `rgb(${bv},${bv},${bv})`;
    bCtx.fillRect(x, y, sz, sz);
  }

  // 4. Delicate weathered bitumen hairline tar seams (very subtle, seamless)
  ctx.strokeStyle = 'rgba(34, 37, 44, 0.22)';
  ctx.lineWidth = 1.2;
  for (let i = 0; i < 6; i++) {
    let px = rnd() * size;
    let py = rnd() * size;
    ctx.beginPath();
    ctx.moveTo(px, py);
    for (let st = 0; st < 7; st++) {
      px += (rnd() - 0.5) * 28;
      py += 10 + rnd() * 22;
      ctx.lineTo(px, py);
    }
    ctx.stroke();
  }

  const map = setupRepeatTex(c, maxAniso, true, 1, 1);
  const bumpMap = setupRepeatTex(b, maxAniso, false, 1, 1);
  const roughnessMap = setupRepeatTex(r, maxAniso, false, 1, 1);
  return {
    map,
    bumpMap,
    roughnessMap,
    dispose: () => {
      map.dispose();
      bumpMap.dispose();
      roughnessMap.dispose();
    },
  };
}

/**
 * Light-gray Chongqing granite curbstone block texture + urban sidewalk slab paving texture.
 */
export function createGraniteCurbAndSidewalkTextures(maxAniso: number): {
  curb: THREE.CanvasTexture;
  sidewalk: THREE.CanvasTexture;
  dispose: () => void;
} {
  // 1. High-definition light-gray granite curbstone blocks (4m repeat along length)
  const cc = document.createElement('canvas');
  cc.width = 256;
  cc.height = 128;
  const cCtx = cc.getContext('2d')!;
  cCtx.fillStyle = '#cdd4de';
  cCtx.fillRect(0, 0, 256, 128);

  const rnd1 = makeRng(441188);
  // 4 granite curb block modules per tile with crisp mortar joints & top bevel highlight
  for (let blk = 0; blk < 4; blk++) {
    const x0 = blk * 64;
    const tone = 198 + Math.floor((rnd1() - 0.5) * 16);
    cCtx.fillStyle = `rgb(${tone}, ${tone + 3}, ${tone + 8})`;
    cCtx.fillRect(x0 + 2, 0, 60, 128);
    // Bright top bevel edge & subtle gutter shadow base so 0.16m curb step pops cleanly
    cCtx.fillStyle = 'rgba(246, 250, 255, 0.32)';
    cCtx.fillRect(x0 + 2, 0, 60, 14);
    cCtx.fillStyle = 'rgba(42, 48, 58, 0.34)';
    cCtx.fillRect(x0 + 2, 112, 60, 16);
    // Crisp dark joint mortar between granite blocks
    cCtx.fillStyle = 'rgba(42, 48, 58, 0.72)';
    cCtx.fillRect(x0, 0, 2, 128);
    cCtx.fillRect(x0 + 62, 0, 2, 128);
  }
  // Fine granite mica speckle
  for (let i = 0; i < 2600; i++) {
    const x = Math.floor(rnd1() * 256);
    const y = Math.floor(rnd1() * 128);
    const v = rnd1() < 0.5 ? 148 + Math.floor(rnd1() * 25) : 218 + Math.floor(rnd1() * 32);
    cCtx.fillStyle = `rgba(${v},${v},${v + 4},0.48)`;
    cCtx.fillRect(x, y, 2, 2);
  }

  // 2. Narrow sidewalk paving slabs (4m x 4m tile)
  const sc = document.createElement('canvas');
  sc.width = 256;
  sc.height = 256;
  const sCtx = sc.getContext('2d')!;
  sCtx.fillStyle = '#b4b8bf';
  sCtx.fillRect(0, 0, 256, 256);

  const rnd2 = makeRng(552299);
  const step = 32;
  for (let row = 0; row < 8; row++) {
    const off = (row % 2) * 16;
    for (let col = -1; col < 9; col++) {
      const v = 172 + Math.floor((rnd2() - 0.5) * 20);
      sCtx.fillStyle = `rgb(${v}, ${v + 1}, ${v + 4})`;
      sCtx.fillRect(col * step + off + 1, row * step + 1, step - 2, step - 2);
    }
  }
  sCtx.strokeStyle = 'rgba(72, 76, 86, 0.42)';
  sCtx.lineWidth = 1.5;
  for (let y = 0; y <= 256; y += step) {
    sCtx.beginPath();
    sCtx.moveTo(0, y);
    sCtx.lineTo(256, y);
    sCtx.stroke();
  }
  for (let i = 0; i < 2800; i++) {
    const x = Math.floor(rnd2() * 256);
    const y = Math.floor(rnd2() * 256);
    const v = rnd2() < 0.5 ? 136 : 212;
    sCtx.fillStyle = `rgba(${v},${v},${v},0.28)`;
    sCtx.fillRect(x, y, 2, 2);
  }

  const curb = setupRepeatTex(cc, maxAniso, true, 1, 1);
  const sidewalk = setupRepeatTex(sc, maxAniso, true, 1, 1);
  return {
    curb,
    sidewalk,
    dispose: () => {
      curb.dispose();
      sidewalk.dispose();
    },
  };
}

/**
 * Chongqing Binjiang two-tier stone-masonry floodwall textures (v1.0.3):
 * - wall + wallBump: Tier-1 bold dark-gray Chongqing ashlar stone blocks, deep mortar seams,
 *   horizontal tier joint, recessed drainage weep-holes & vertical rainwater runoff stains.
 * - lowerWall + lowerWallBump: Tier-2 heavy dark stone-masonry foundation blocks with
 *   pronounced river high-water tide mark, moss/silt stain & darkened submerged footing (-6.0m).
 * - coping: Crisp light-granite wall-top coping cap & balustrade pillar stone.
 * - midTerrace: Bright light-gray square tiled paving for the 3.0m wide mid-level waterfront promenade.
 */
export function createRiverbankFloodwallTextures(maxAniso: number): {
  wall: THREE.CanvasTexture;
  wallBump: THREE.CanvasTexture;
  lowerWall: THREE.CanvasTexture;
  lowerWallBump: THREE.CanvasTexture;
  coping: THREE.CanvasTexture;
  midTerrace: THREE.CanvasTexture;
  dispose: () => void;
} {
  const w = 512;
  const h = 512;

  // -------------------------------------------------------------------------
  // 1. Tier-1 Chongqing Dark-Gray Dressed Ashlar Stone Masonry (color + bump)
  // -------------------------------------------------------------------------
  const wc = document.createElement('canvas');
  wc.width = w;
  wc.height = h;
  const ctx = wc.getContext('2d')!;

  const wbc = document.createElement('canvas');
  wbc.width = w;
  wbc.height = h;
  const bCtx = wbc.getContext('2d')!;

  // Deep recessed mortar base
  ctx.fillStyle = '#20262f';
  ctx.fillRect(0, 0, w, h);
  bCtx.fillStyle = '#282828';
  bCtx.fillRect(0, 0, w, h);

  const rnd = makeRng(663311);

  // Upper concrete coping overhang shadow band (top 30px)
  ctx.fillStyle = '#7c8490';
  ctx.fillRect(0, 0, w, 24);
  ctx.fillStyle = 'rgba(14, 18, 24, 0.72)';
  ctx.fillRect(0, 24, w, 12);
  bCtx.fillStyle = '#d8d8d8';
  bCtx.fillRect(0, 0, w, 24);
  bCtx.fillStyle = '#1c1c1c';
  bCtx.fillRect(0, 24, w, 10);

  // 8 bold staggered courses of heavy dark-gray Chongqing ashlar stone blocks
  const courseTop = 34;
  const courseCount = 8;
  const courseH = Math.floor((h - courseTop) / courseCount); // ~59px per course
  const blockW = 128; // 4 prominent dressed stones across 8m repeat (~2m x 0.3m each)
  for (let row = 0; row < courseCount; row++) {
    const y0 = courseTop + row * courseH;
    const stagger = (row % 2) * (blockW * 0.5);
    const depthShade = 1.0 - row * 0.032; // subtle darkening toward mid-terrace splash zone

    for (let x = -blockW; x < w + blockW; x += blockW) {
      const bx = x + stagger;
      // Rich individual block tone variation so every stone clearly separates at bridge distance
      const toneShift = (rnd() - 0.5) * 44;
      const base = Math.max(46, Math.min(138, Math.floor((88 + toneShift) * depthShade)));
      const warmTint = rnd() < 0.35 ? 4 : -2;
      const r = Math.max(36, Math.min(150, base + warmTint));
      const g = Math.max(38, Math.min(154, base + 3));
      const b = Math.max(42, Math.min(162, base + 9 - warmTint));

      const mortar = 5;
      const bw = blockW - mortar;
      const bh = courseH - mortar;

      // Stone face gradient (slightly brighter top chisel edge, darker bottom face)
      const sg = ctx.createLinearGradient(bx, y0 + 2, bx, y0 + 2 + bh);
      sg.addColorStop(0.0, `rgb(${Math.min(255, r + 14)}, ${Math.min(255, g + 14)}, ${Math.min(255, b + 15)})`);
      sg.addColorStop(0.55, `rgb(${r}, ${g}, ${b})`);
      sg.addColorStop(1.0, `rgb(${Math.max(18, r - 18)}, ${Math.max(18, g - 18)}, ${Math.max(20, b - 17)})`);
      ctx.fillStyle = sg;
      ctx.fillRect(bx + 2, y0 + 2, bw, bh);

      // Chiseled top highlight bevel & bottom recessed ledge shadow
      ctx.fillStyle = 'rgba(218, 226, 238, 0.24)';
      ctx.fillRect(bx + 2, y0 + 2, bw, 4);
      ctx.fillStyle = 'rgba(12, 16, 22, 0.55)';
      ctx.fillRect(bx + 2, y0 + bh - 2, bw, 4);
      ctx.fillStyle = 'rgba(12, 16, 22, 0.42)';
      ctx.fillRect(bx + bw - 1, y0 + 2, 3, bh);

      // Matching bump block relief (bright raised stone face, dark recessed mortar grooves)
      const bumpVal = 178 + Math.floor((rnd() - 0.5) * 34);
      bCtx.fillStyle = `rgb(${bumpVal},${bumpVal},${bumpVal})`;
      bCtx.fillRect(bx + 3, y0 + 3, bw - 2, bh - 2);
      bCtx.fillStyle = '#dcdcdc';
      bCtx.fillRect(bx + 3, y0 + 3, bw - 2, 3);
      bCtx.fillStyle = '#505050';
      bCtx.fillRect(bx + 3, y0 + bh - 2, bw - 2, 3);
    }

    // Crisp dark horizontal bedding mortar line
    ctx.fillStyle = 'rgba(14, 18, 24, 0.85)';
    ctx.fillRect(0, y0, w, 4);
    bCtx.fillStyle = '#181818';
    bCtx.fillRect(0, y0, w, 4);
  }

  // Prominent mid-wall horizontal architectural stone belt seam
  const beltY = courseTop + 4 * courseH;
  ctx.fillStyle = '#242b34';
  ctx.fillRect(0, beltY - 3, w, 9);
  ctx.fillStyle = 'rgba(210, 220, 234, 0.24)';
  ctx.fillRect(0, beltY + 6, w, 4);

  // Vertical structural expansion joints + recessed dark drainage weep-holes with water runoff streaks
  for (let x = 0; x < w; x += 256) {
    ctx.fillStyle = 'rgba(12, 16, 22, 0.82)';
    ctx.fillRect(x, 24, 6, h - 24);
    bCtx.fillStyle = '#101010';
    bCtx.fillRect(x, 24, 6, h - 24);

    // Recessed square storm-drain weep hole + dark mineral runoff streak below
    const hx = x + 114;
    const hy = 278;
    ctx.fillStyle = '#0d1117';
    ctx.fillRect(hx, hy, 26, 26);
    ctx.strokeStyle = 'rgba(195, 206, 220, 0.34)';
    ctx.lineWidth = 3;
    ctx.strokeRect(hx, hy, 26, 26);
    bCtx.fillStyle = '#080808';
    bCtx.fillRect(hx, hy, 26, 26);

    const stainGrad = ctx.createLinearGradient(hx, hy + 26, hx, h);
    stainGrad.addColorStop(0.0, 'rgba(14, 20, 26, 0.62)');
    stainGrad.addColorStop(0.65, 'rgba(18, 26, 30, 0.36)');
    stainGrad.addColorStop(1.0, 'rgba(16, 24, 28, 0.14)');
    ctx.fillStyle = stainGrad;
    ctx.fillRect(hx + 3, hy + 26, 20, h - (hy + 26));
  }

  // Subtle vertical rainwater weathering streaks & coarse stone aggregate speckle
  for (let s = 0; s < 18; s++) {
    const sx = Math.floor(rnd() * w);
    const sw = 6 + Math.floor(rnd() * 14);
    const sg = ctx.createLinearGradient(sx, 24, sx, h);
    sg.addColorStop(0.0, 'rgba(18, 24, 30, 0.24)');
    sg.addColorStop(0.6, 'rgba(18, 24, 30, 0.10)');
    sg.addColorStop(1.0, 'rgba(18, 24, 30, 0.0)');
    ctx.fillStyle = sg;
    ctx.fillRect(sx, 24, sw, h - 24);
  }
  for (let i = 0; i < 9000; i++) {
    const x = Math.floor(rnd() * w);
    const y = Math.floor(rnd() * h);
    const v = rnd() < 0.5 ? 28 + Math.floor(rnd() * 34) : 118 + Math.floor(rnd() * 52);
    ctx.fillStyle = `rgba(${v},${v + 2},${v + 5},0.22)`;
    ctx.fillRect(x, y, 2, 2);
    const bv = rnd() < 0.5 ? 85 : 195;
    bCtx.fillStyle = `rgba(${bv},${bv},${bv},0.20)`;
    bCtx.fillRect(x, y, 2, 2);
  }

  // -------------------------------------------------------------------------
  // 2. Tier-2 Heavy Wet Stone-Masonry Foundation (y = -2.2m .. -6.0m, water @ -4.2m)
  // -------------------------------------------------------------------------
  const lwc = document.createElement('canvas');
  lwc.width = w;
  lwc.height = h;
  const lCtx = lwc.getContext('2d')!;

  const lwbc = document.createElement('canvas');
  lwbc.width = w;
  lwbc.height = h;
  const lbCtx = lwbc.getContext('2d')!;

  lCtx.fillStyle = '#181e26';
  lCtx.fillRect(0, 0, w, h);
  lbCtx.fillStyle = '#202020';
  lbCtx.fillRect(0, 0, w, h);

  const rndL = makeRng(884411);
  const lowCourses = 8;
  const lowCourseH = Math.floor(h / lowCourses);
  const lowBlockW = 128;

  for (let row = 0; row < lowCourses; row++) {
    const y0 = row * lowCourseH;
    const stagger = (row % 2) * (lowBlockW * 0.5);
    // Waterline sits at (-4.2 - -2.2) / (-6.0 - -2.2) = 52.6% height (row ~4.2) -> dark wet stone band right at water entry!
    const wetFactor = row >= 4 ? 0.5 : row === 3 ? 0.7 : 0.96;

    for (let x = -lowBlockW; x < w + lowBlockW; x += lowBlockW) {
      const bx = x + stagger;
      const base = Math.max(24, Math.min(115, Math.floor((76 + (rndL() - 0.5) * 34) * wetFactor)));
      const mortar = 6;
      const bw = lowBlockW - mortar;
      const bh = lowCourseH - mortar;

      lCtx.fillStyle = `rgb(${base}, ${base + 4}, ${base + 8})`;
      lCtx.fillRect(bx + 3, y0 + 3, bw, bh);
      lCtx.fillStyle = `rgba(195, 208, 222, ${(0.18 * wetFactor).toFixed(2)})`;
      lCtx.fillRect(bx + 3, y0 + 3, bw, 4);
      lCtx.fillStyle = 'rgba(8, 12, 16, 0.62)';
      lCtx.fillRect(bx + 3, y0 + bh - 2, bw, 4);

      const bv = 165 + Math.floor((rndL() - 0.5) * 36);
      lbCtx.fillStyle = `rgb(${bv},${bv},${bv})`;
      lbCtx.fillRect(bx + 4, y0 + 4, bw - 2, bh - 2);
    }

    lCtx.fillStyle = 'rgba(10, 14, 18, 0.88)';
    lCtx.fillRect(0, y0, w, 5);
    lbCtx.fillStyle = '#141414';
    lbCtx.fillRect(0, y0, w, 5);
  }

  // Prominent Chongqing river wet splash / moss tide band aligned with WATER_Y = -4.2m (y ≈ 269px on 512px canvas)
  const tideGrad = lCtx.createLinearGradient(0, 185, 0, 345);
  tideGrad.addColorStop(0.0, 'rgba(26, 38, 36, 0.0)');
  tideGrad.addColorStop(0.28, 'rgba(28, 48, 44, 0.52)');
  tideGrad.addColorStop(0.54, 'rgba(16, 32, 30, 0.72)');
  tideGrad.addColorStop(0.84, 'rgba(10, 20, 24, 0.60)');
  tideGrad.addColorStop(1.0, 'rgba(10, 16, 22, 0.45)');
  lCtx.fillStyle = tideGrad;
  lCtx.fillRect(0, 185, w, 160);

  // Subtle horizontal mineral high-water silt mark right above -4.2m waterline
  lCtx.fillStyle = 'rgba(176, 186, 192, 0.18)';
  lCtx.fillRect(0, 212, w, 6);

  for (let x = 0; x < w; x += 256) {
    lCtx.fillStyle = 'rgba(10, 14, 18, 0.78)';
    lCtx.fillRect(x, 0, 6, h);
    // Lower flood discharge sluice port above waterline
    lCtx.fillStyle = '#090d12';
    lCtx.fillRect(x + 108, 108, 34, 34);
    lCtx.fillStyle = 'rgba(10, 16, 22, 0.56)';
    lCtx.fillRect(x + 114, 142, 22, 220);
  }

  for (let i = 0; i < 8000; i++) {
    const x = Math.floor(rndL() * w);
    const y = Math.floor(rndL() * h);
    const v = rndL() < 0.55 ? 18 + Math.floor(rndL() * 24) : 78 + Math.floor(rndL() * 38);
    lCtx.fillStyle = `rgba(${v},${v + 3},${v + 6},0.24)`;
    lCtx.fillRect(x, y, 2, 2);
    const bv = rndL() < 0.5 ? 70 : 190;
    lbCtx.fillStyle = `rgba(${bv},${bv},${bv},0.22)`;
    lbCtx.fillRect(x, y, 2, 2);
  }

  // -------------------------------------------------------------------------
  // 3. Crisp Light-Granite Floodwall Coping Cap & Balustrade Pillars
  // -------------------------------------------------------------------------
  const cc = document.createElement('canvas');
  cc.width = 256;
  cc.height = 128;
  const cCtx = cc.getContext('2d')!;
  cCtx.fillStyle = '#b4beca';
  cCtx.fillRect(0, 0, 256, 128);
  const rnd2 = makeRng(774422);
  for (let col = 0; col < 4; col++) {
    const v = 180 + Math.floor((rnd2() - 0.5) * 18);
    cCtx.fillStyle = `rgb(${v}, ${v + 4}, ${v + 8})`;
    cCtx.fillRect(col * 64 + 2, 2, 60, 124);
    cCtx.fillStyle = 'rgba(42, 50, 60, 0.62)';
    cCtx.fillRect(col * 64, 0, 3, 128);
  }
  cCtx.fillStyle = 'rgba(242, 248, 255, 0.34)';
  cCtx.fillRect(0, 0, 256, 8);
  cCtx.fillStyle = 'rgba(32, 38, 48, 0.44)';
  cCtx.fillRect(0, 120, 256, 8);
  for (let i = 0; i < 1400; i++) {
    const x = Math.floor(rnd2() * 256);
    const y = Math.floor(rnd2() * 128);
    const v = rnd2() < 0.5 ? 110 : 216;
    cCtx.fillStyle = `rgba(${v},${v + 2},${v + 4},0.16)`;
    cCtx.fillRect(x, y, 2, 2);
  }

  // -------------------------------------------------------------------------
  // 4. Bright Light-Gray Tiled Mid-Level Waterfront Promenade Paving (3.0m wide)
  // -------------------------------------------------------------------------
  const mtc = document.createElement('canvas');
  mtc.width = 256;
  mtc.height = 256;
  const mCtx = mtc.getContext('2d')!;
  mCtx.fillStyle = '#cfd7e2';
  mCtx.fillRect(0, 0, 256, 256);
  const rnd3 = makeRng(552288);
  const tileN = 4;
  const tileS = 256 / tileN;
  for (let row = 0; row < tileN; row++) {
    for (let col = 0; col < tileN; col++) {
      const v = 208 + Math.floor((rnd3() - 0.5) * 16);
      mCtx.fillStyle = `rgb(${v}, ${v + 3}, ${v + 7})`;
      mCtx.fillRect(col * tileS + 2, row * tileS + 2, tileS - 4, tileS - 4);
      // Crisp grout lines & subtle bevel so tiled promenade reads clearly from bridges & banks
      mCtx.strokeStyle = 'rgba(72, 82, 96, 0.55)';
      mCtx.lineWidth = 3;
      mCtx.strokeRect(col * tileS + 1.5, row * tileS + 1.5, tileS - 3, tileS - 3);
      mCtx.fillStyle = 'rgba(255, 255, 255, 0.20)';
      mCtx.fillRect(col * tileS + 3, row * tileS + 3, tileS - 6, 3);
    }
  }
  // Distinct lighter stone safety edge curb strip along outer waterside rim (v -> 1)
  mCtx.fillStyle = '#e5ebf2';
  mCtx.fillRect(0, 0, 256, 24);
  mCtx.fillStyle = 'rgba(54, 64, 78, 0.58)';
  mCtx.fillRect(0, 24, 256, 4);
  for (let i = 0; i < 2200; i++) {
    const x = Math.floor(rnd3() * 256);
    const y = Math.floor(rnd3() * 256);
    const v = rnd3() < 0.5 ? 148 : 234;
    mCtx.fillStyle = `rgba(${v},${v + 2},${v + 4},0.14)`;
    mCtx.fillRect(x, y, 2, 2);
  }

  const wall = setupRepeatTex(wc, maxAniso, true, 1, 1);
  const wallBump = setupRepeatTex(wbc, maxAniso, false, 1, 1);
  const lowerWall = setupRepeatTex(lwc, maxAniso, true, 1, 1);
  const lowerWallBump = setupRepeatTex(lwbc, maxAniso, false, 1, 1);
  const coping = setupRepeatTex(cc, maxAniso, true, 1, 1);
  const midTerrace = setupRepeatTex(mtc, maxAniso, true, 1, 1);
  return {
    wall,
    wallBump,
    lowerWall,
    lowerWallBump,
    coping,
    midTerrace,
    dispose: () => {
      wall.dispose();
      wallBump.dispose();
      lowerWall.dispose();
      lowerWallBump.dispose();
      coping.dispose();
      midTerrace.dispose();
    },
  };
}

/**
 * Crisp transparent Chinese GB 5768 road-surface directional lane arrow textures.
 * Canvas UP (y -> 0) maps to local -Z (driving forward direction).
 */
export function createLaneArrowTextures(maxAniso: number): {
  byKind: Record<LaneArrowKind, THREE.CanvasTexture>;
  dispose: () => void;
} {
  const makeArrow = (kind: LaneArrowKind): THREE.CanvasTexture => {
    const w = 256;
    const h = 512;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, w, h);

    ctx.fillStyle = '#f3f5f8';
    ctx.strokeStyle = '#f3f5f8';
    ctx.lineJoin = 'miter';
    ctx.lineCap = 'butt';

    const drawStraight = (cx: number) => {
      // Main vertical shaft
      ctx.fillRect(cx - 18, 132, 36, 356);
      // Elongated triangular tip pointing UP (y = 22)
      ctx.beginPath();
      ctx.moveTo(cx, 22);
      ctx.lineTo(cx - 58, 152);
      ctx.lineTo(cx + 58, 152);
      ctx.closePath();
      ctx.fill();
    };

    const drawTurnBranch = (cx: number, side: -1 | 1, withStem: boolean) => {
      if (withStem) {
        ctx.fillRect(cx - 18, 228, 36, 260);
      }
      // Smooth bent horizontal branch + crisp arrowhead pointing left (-1) or right (+1)
      ctx.beginPath();
      ctx.moveTo(cx, 276);
      ctx.quadraticCurveTo(cx, 198, cx + side * 66, 198);
      ctx.lineWidth = 34;
      ctx.stroke();

      const tipX = cx + side * 116;
      const baseX = cx + side * 52;
      ctx.beginPath();
      ctx.moveTo(tipX, 198);
      ctx.lineTo(baseX, 136);
      ctx.lineTo(baseX, 260);
      ctx.closePath();
      ctx.fill();
    };

    if (kind === 'straight') {
      drawStraight(128);
    } else if (kind === 'left') {
      drawTurnBranch(152, -1, true);
    } else if (kind === 'right') {
      drawTurnBranch(104, 1, true);
    } else if (kind === 'straight_left') {
      drawStraight(156);
      drawTurnBranch(156, -1, false);
    } else {
      drawStraight(100);
      drawTurnBranch(100, 1, false);
    }

    // Subtle weathered asphalt micro-speckle cutout so arrows feel genuinely painted on asphalt
    const rnd = makeRng(kind.length * 1337 + 991);
    ctx.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < 420; i++) {
      const px = Math.floor(rnd() * w);
      const py = Math.floor(rnd() * h);
      ctx.fillStyle = `rgba(0,0,0,${(0.15 + rnd() * 0.25).toFixed(2)})`;
      ctx.fillRect(px, py, 3, 3);
    }
    ctx.globalCompositeOperation = 'source-over';

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = maxAniso;
    return tex;
  };

  const byKind: Record<LaneArrowKind, THREE.CanvasTexture> = {
    straight: makeArrow('straight'),
    left: makeArrow('left'),
    right: makeArrow('right'),
    straight_left: makeArrow('straight_left'),
    straight_right: makeArrow('straight_right'),
  };

  return {
    byKind,
    dispose: () => {
      for (const tex of Object.values(byKind)) tex.dispose();
    },
  };
}

/**
 * High-contrast 1024x384 Chinese overhead gantry / cantilever destination signboard.
 * Blue (#0f4d9e) for urban arterials, Green (#0b6e42) for expressways / cross-river bridges.
 */
export function createDestinationSignTexture(
  theme: 'blue' | 'green',
  lines: DestinationSignLine[],
  subtitle: string | undefined,
  maxAniso: number
): THREE.CanvasTexture {
  const w = 1024;
  const h = 384;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 0, h);
  if (theme === 'green') {
    grad.addColorStop(0, '#0d7e4b');
    grad.addColorStop(1, '#095c37');
  } else {
    grad.addColorStop(0, '#1359b5');
    grad.addColorStop(1, '#0d428a');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Crisp double white reflective border (Chinese GB 5768 overhead gantry style)
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 12;
  ctx.strokeRect(16, 16, w - 32, h - 32);

  const fontFamily = '"Noto Sans TC", "PingFang SC", "Microsoft YaHei", sans-serif';
  const rowCount = Math.min(2, lines.length);
  const contentTop = 34;
  const contentBot = subtitle ? h - 78 : h - 34;
  const contentH = contentBot - contentTop;

  for (let i = 0; i < rowCount; i++) {
    const line = lines[i];
    const cy =
      rowCount === 1
        ? contentTop + contentH * 0.5
        : contentTop + (i === 0 ? contentH * 0.27 : contentH * 0.74);

    if (i === 1) {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(46, contentTop + contentH * 0.5);
      ctx.lineTo(w - 46, contentTop + contentH * 0.5);
      ctx.stroke();
    }

    // Large crisp white directional arrow
    ctx.fillStyle = '#ffffff';
    ctx.font = `900 84px ${fontFamily}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(line.arrow, 102, cy + 2);

    // Bold readable Chinese destination text (auto-fitted cleanly within board width)
    const maxTextW = w - 210;
    let fontSize = rowCount === 1 ? 82 : 68;
    ctx.font = `900 ${fontSize}px ${fontFamily}`;
    while (fontSize > 44 && ctx.measureText(line.label).width > maxTextW) {
      fontSize -= 4;
      ctx.font = `900 ${fontSize}px ${fontFamily}`;
    }
    ctx.textAlign = 'left';
    ctx.fillText(line.label, 162, cy + 3);
  }

  if (subtitle) {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.fillRect(28, h - 72, w - 56, 44);
    ctx.fillStyle = '#ffe27a';
    ctx.font = `bold 30px ${fontFamily}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(subtitle, w / 2, h - 50);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

/**
 * Standard Chinese GB 5768 circular speed limit sign (red border, white disc, bold black number).
 */
export function createSpeedLimitSignTexture(
  limit: 60 | 50 | 40,
  maxAniso: number
): THREE.CanvasTexture {
  const s = 256;
  const c = document.createElement('canvas');
  c.width = s;
  c.height = s;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, s, s);

  const cx = s / 2;
  const cy = s / 2;

  // Crisp outer thin white rim
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(cx, cy, 122, 0, Math.PI * 2);
  ctx.fill();

  // Vivid GB 5768 red ring
  ctx.fillStyle = '#d92222';
  ctx.beginPath();
  ctx.arc(cx, cy, 116, 0, Math.PI * 2);
  ctx.fill();

  // Inner white face
  ctx.fillStyle = '#fcfcfd';
  ctx.beginPath();
  ctx.arc(cx, cy, 88, 0, Math.PI * 2);
  ctx.fill();

  // Bold high-contrast black numerals
  ctx.fillStyle = '#14171c';
  ctx.font = '900 106px "Chakra Petch", "Arial Narrow", "Noto Sans TC", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(limit), cx, cy + 5);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

/**
 * Standard Chinese urban intersection blue-and-white street-name blade sign.
 */
export function createStreetNameSignTexture(
  streetName: string,
  arrow: '←' | '→' | '↔',
  district: '渝中區' | '江北區' | '南岸區',
  maxAniso: number
): THREE.CanvasTexture {
  const w = 512;
  const h = 160;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  // Upper classic Chinese blue street-name band
  ctx.fillStyle = '#1054ad';
  ctx.fillRect(0, 0, w, 108);
  // Lower crisp white district band
  ctx.fillStyle = '#f3f6fa';
  ctx.fillRect(0, 108, w, 52);

  // Outer clean frame border
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 6;
  ctx.strokeRect(4, 4, w - 8, h - 8);

  const fontFamily = '"Noto Sans TC", "PingFang SC", "Microsoft YaHei", sans-serif';
  const label = `${arrow === '←' ? '← ' : ''}${streetName}${arrow === '→' ? ' →' : arrow === '↔' ? ' ↔' : ''}`;
  let fontSize = 54;
  ctx.font = `900 ${fontSize}px ${fontFamily}`;
  while (fontSize > 34 && ctx.measureText(label).width > w - 44) {
    fontSize -= 3;
    ctx.font = `900 ${fontSize}px ${fontFamily}`;
  }
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, w / 2, 56);

  ctx.fillStyle = '#123e7a';
  ctx.font = `bold 26px ${fontFamily}`;
  ctx.fillText(`重慶 · ${district}`, w / 2, 134);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

/**
 * Solid matte dark galvanized aluminum-gray rear sign panel texture (zero horizontal slats or gaps).
 */
export function createSignBackplateTexture(maxAniso: number): THREE.CanvasTexture {
  const w = 512;
  const h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  // Solid matte brushed dark aluminum-gray plate
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0.0, '#444d58');
  grad.addColorStop(0.5, '#3a424d');
  grad.addColorStop(1.0, '#313842');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Fine brushed aluminum grain & subtle panel seam
  const rnd = makeRng(992244);
  for (let i = 0; i < 200; i++) {
    const y = Math.floor(rnd() * h);
    const bright = rnd() < 0.5;
    ctx.fillStyle = bright ? 'rgba(210, 220, 232, 0.035)' : 'rgba(18, 22, 28, 0.05)';
    ctx.fillRect(0, y, w, 1 + Math.floor(rnd() * 2));
  }
  ctx.fillStyle = 'rgba(20, 24, 30, 0.28)';
  ctx.fillRect(255, 12, 2, h - 24);

  // Clean folded aluminum perimeter rim flange
  ctx.strokeStyle = '#252b34';
  ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, w - 10, h - 10);
  ctx.strokeStyle = 'rgba(195, 205, 218, 0.20)';
  ctx.lineWidth = 2;
  ctx.strokeRect(11, 11, w - 22, h - 22);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

export interface ShopSignAtlasBundle {
  horizontalMap: THREE.CanvasTexture;
  horizontalEmissive: THREE.CanvasTexture;
  verticalMap: THREE.CanvasTexture;
  verticalEmissive: THREE.CanvasTexture;
  dispose: () => void;
}

/**
 * Creates 2 high-resolution (1024x1024) Chongqing street shopfront text Texture Atlases:
 * - Atlas 1: 2x10 = 20 crisp horizontal fascia shop signs (512x102px each)
 * - Atlas 2: 8x3 = 24 crisp Chongqing vertical hanging neon blade signs (128x341px each)
 * Every single cell has bold, high-contrast, legible Chinese typography (ZERO blank color blocks!).
 */
export function createShopSignAtlases(maxAniso: number): ShopSignAtlasBundle {
  const fontFamily = '"Noto Sans TC", "PingFang SC", "Microsoft YaHei", sans-serif';
  const size = 1024;

  // ---------------------------------------------------------------------------
  // Atlas 1: Horizontal Fascia Shop Signs (2 cols x 10 rows = 20 cells, 512x102.4px)
  // ---------------------------------------------------------------------------
  const hMapCanvas = document.createElement('canvas');
  hMapCanvas.width = size;
  hMapCanvas.height = size;
  const hc = hMapCanvas.getContext('2d')!;

  const hEmCanvas = document.createElement('canvas');
  hEmCanvas.width = size;
  hEmCanvas.height = size;
  const he = hEmCanvas.getContext('2d')!;

  hc.fillStyle = '#14171e';
  hc.fillRect(0, 0, size, size);
  he.fillStyle = '#000000';
  he.fillRect(0, 0, size, size);

  const hCellW = size / SHOP_SIGN_ATLAS_H_COLS;
  const hCellH = size / SHOP_SIGN_ATLAS_H_ROWS;

  for (let idx = 0; idx < SHOP_SIGN_H_SLOTS.length; idx++) {
    const slot = SHOP_SIGN_H_SLOTS[idx];
    const col = idx % SHOP_SIGN_ATLAS_H_COLS;
    const row = Math.floor(idx / SHOP_SIGN_ATLAS_H_COLS);
    const x0 = col * hCellW;
    const y0 = row * hCellH;
    const pad = 4;
    const ix = x0 + pad;
    const iy = y0 + pad;
    const iw = hCellW - pad * 2;
    const ih = hCellH - pad * 2;

    // Vibrant acrylic lightbox signboard panel (used both as map and as emissiveMap at night!)
    hc.fillStyle = slot.bg;
    hc.fillRect(ix, iy, iw, ih);
    const sg = hc.createLinearGradient(ix, iy, ix, iy + ih);
    sg.addColorStop(0.0, 'rgba(255,255,255,0.16)');
    sg.addColorStop(0.45, 'rgba(255,255,255,0.02)');
    sg.addColorStop(1.0, 'rgba(0,0,0,0.14)');
    hc.fillStyle = sg;
    hc.fillRect(ix, iy, iw, ih);

    // Crisp illuminated acrylic frame border
    hc.strokeStyle = slot.border;
    hc.lineWidth = 5;
    hc.strokeRect(ix + 4, iy + 4, iw - 8, ih - 8);

    // Keep emissive atlas equally vibrant in case any caller inspects horizontalEmissive
    he.fillStyle = slot.bg;
    he.fillRect(ix, iy, iw, ih);
    he.strokeStyle = slot.border;
    he.lineWidth = 5;
    he.strokeRect(ix + 4, iy + 4, iw - 8, ih - 8);

    if (slot.isParking) {
      // Standard bold Chinese blue-and-white P badge on right/left
      const bx = ix + 16;
      const by = iy + 12;
      const bs = ih - 24;
      hc.fillStyle = '#ffffff';
      hc.fillRect(bx, by, bs, bs);
      hc.fillStyle = '#1261c7';
      hc.fillRect(bx + 4, by + 4, bs - 8, bs - 8);
      hc.fillStyle = '#ffffff';
      hc.font = `900 ${Math.round(bs * 0.8)}px "Chakra Petch", sans-serif`;
      hc.textAlign = 'center';
      hc.textBaseline = 'middle';
      hc.fillText('P', bx + bs * 0.5, by + bs * 0.54);

      he.fillStyle = '#ffffff';
      he.fillRect(bx, by, bs, bs);
      he.fillStyle = '#1261c7';
      he.fillRect(bx + 4, by + 4, bs - 8, bs - 8);
      he.fillStyle = '#ffffff';
      he.font = hc.font;
      he.textAlign = 'center';
      he.textBaseline = 'middle';
      he.fillText('P', bx + bs * 0.5, by + bs * 0.54);
    } else {
      // Bold luminous side accent bars framing the single-row Chinese title
      hc.fillStyle = slot.accent;
      hc.fillRect(ix + 12, iy + 13, 8, ih - 26);
      hc.fillRect(ix + iw - 20, iy + 13, 8, ih - 26);
      he.fillStyle = slot.accent;
      he.fillRect(ix + 12, iy + 13, 8, ih - 26);
      he.fillRect(ix + iw - 20, iy + 13, 8, ih - 26);
    }

    // Oversized high-contrast single-row bold Chinese signboard lettering (readable while driving & at night!)
    const textCenterX = slot.isParking ? ix + iw * 0.58 : ix + iw * 0.5;
    const textCenterY = iy + ih * 0.52;
    const maxTextW = slot.isParking ? iw - 116 : iw - 54;
    let fontSize = 68;
    hc.font = `900 ${fontSize}px ${fontFamily}`;
    while (fontSize > 40 && hc.measureText(slot.text).width > maxTextW) {
      fontSize -= 2;
      hc.font = `900 ${fontSize}px ${fontFamily}`;
    }

    hc.textAlign = 'center';
    hc.textBaseline = 'middle';
    // Crisp dark contour stroke + subtle drop shadow for razor-sharp contrast
    hc.lineJoin = 'round';
    hc.lineWidth = 4;
    hc.strokeStyle = 'rgba(0,0,0,0.42)';
    hc.strokeText(slot.text, textCenterX, textCenterY);
    hc.fillStyle = slot.fg;
    hc.fillText(slot.text, textCenterX, textCenterY);

    he.font = hc.font;
    he.textAlign = 'center';
    he.textBaseline = 'middle';
    he.lineJoin = 'round';
    he.lineWidth = 4;
    he.strokeStyle = 'rgba(0,0,0,0.38)';
    he.strokeText(slot.text, textCenterX, textCenterY);
    he.fillStyle = slot.fg;
    he.fillText(slot.text, textCenterX, textCenterY);
  }

  // ---------------------------------------------------------------------------
  // Atlas 2: Vertical Hanging Chongqing Neon Blade Signs (8 cols x 3 rows = 24 cells, 128x341px)
  // ---------------------------------------------------------------------------
  const vMapCanvas = document.createElement('canvas');
  vMapCanvas.width = size;
  vMapCanvas.height = size;
  const vc = vMapCanvas.getContext('2d')!;

  const vEmCanvas = document.createElement('canvas');
  vEmCanvas.width = size;
  vEmCanvas.height = size;
  const ve = vEmCanvas.getContext('2d')!;

  vc.fillStyle = '#14171e';
  vc.fillRect(0, 0, size, size);
  ve.fillStyle = '#000000';
  ve.fillRect(0, 0, size, size);

  const vCellW = size / SHOP_SIGN_ATLAS_V_COLS;
  const vCellH = size / SHOP_SIGN_ATLAS_V_ROWS;

  for (let idx = 0; idx < SHOP_SIGN_V_SLOTS.length; idx++) {
    const slot = SHOP_SIGN_V_SLOTS[idx];
    const col = idx % SHOP_SIGN_ATLAS_V_COLS;
    const row = Math.floor(idx / SHOP_SIGN_ATLAS_V_COLS);
    const x0 = col * vCellW;
    const y0 = row * vCellH;
    const pad = 4;
    const ix = x0 + pad;
    const iy = y0 + pad;
    const iw = vCellW - pad * 2;
    const ih = vCellH - pad * 2;

    vc.fillStyle = slot.bg;
    vc.fillRect(ix, iy, iw, ih);
    vc.strokeStyle = slot.border;
    vc.lineWidth = 5;
    vc.strokeRect(ix + 4, iy + 4, iw - 8, ih - 8);

    // Top & bottom neon accent bars
    vc.fillStyle = slot.accent;
    vc.fillRect(ix + 12, iy + 12, iw - 24, 7);
    vc.fillRect(ix + 12, iy + ih - 19, iw - 24, 7);

    ve.fillStyle = slot.bg;
    ve.fillRect(ix, iy, iw, ih);
    ve.strokeStyle = slot.border;
    ve.lineWidth = 5;
    ve.strokeRect(ix + 4, iy + 4, iw - 8, ih - 8);
    ve.fillStyle = slot.accent;
    ve.fillRect(ix + 12, iy + 12, iw - 24, 7);
    ve.fillRect(ix + 12, iy + ih - 19, iw - 24, 7);

    const chars = [...slot.text];
    const usableH = ih - 52;
    const stepY = usableH / Math.max(1, chars.length);
    const fontSize = Math.min(68, Math.max(44, Math.floor(stepY * 0.82)));

    vc.font = `900 ${fontSize}px ${fontFamily}`;
    vc.textAlign = 'center';
    vc.textBaseline = 'middle';
    ve.font = vc.font;
    ve.textAlign = 'center';
    ve.textBaseline = 'middle';

    const cx = ix + iw * 0.5;
    const startY = iy + 26 + stepY * 0.5;
    for (let ci = 0; ci < chars.length; ci++) {
      const cy = startY + ci * stepY;
      vc.lineJoin = 'round';
      vc.lineWidth = 4;
      vc.strokeStyle = 'rgba(0,0,0,0.4)';
      vc.strokeText(chars[ci], cx, cy);
      vc.fillStyle = slot.fg;
      vc.fillText(chars[ci], cx, cy);

      ve.lineJoin = 'round';
      ve.lineWidth = 4;
      ve.strokeStyle = 'rgba(0,0,0,0.38)';
      ve.strokeText(chars[ci], cx, cy);
      ve.fillStyle = slot.fg;
      ve.fillText(chars[ci], cx, cy);
    }
  }

  const makeAtlasTex = (canvas: HTMLCanvasElement) => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = maxAniso;
    return tex;
  };

  const horizontalMap = makeAtlasTex(hMapCanvas);
  const horizontalEmissive = makeAtlasTex(hEmCanvas);
  const verticalMap = makeAtlasTex(vMapCanvas);
  const verticalEmissive = makeAtlasTex(vEmCanvas);

  return {
    horizontalMap,
    horizontalEmissive,
    verticalMap,
    verticalEmissive,
    dispose: () => {
      horizontalMap.dispose();
      horizontalEmissive.dispose();
      verticalMap.dispose();
      verticalEmissive.dispose();
    },
  };
}

/**
 * Restrained, readable distant landmark or CRT metro station plaque texture
 * (used strictly for the ~7 core Chongqing landmarks instead of 216 noisy floating bubbles).
 */
export function createCoreLandmarkPlaqueTexture(
  label: string,
  subtitle: string,
  kind: 'landmark' | 'metro',
  isNightLike: boolean,
  maxAniso: number
): { tex: THREE.CanvasTexture; aspect: number } {
  const w = 512;
  const h = 132;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const fontFamily = '"Noto Sans TC", "PingFang SC", "Microsoft YaHei", sans-serif';

  ctx.clearRect(0, 0, w, h);

  if (kind === 'metro') {
    ctx.fillStyle = isNightLike ? 'rgba(12, 26, 54, 0.90)' : 'rgba(18, 44, 86, 0.92)';
    ctx.fillRect(8, 12, w - 16, h - 24);
    ctx.strokeStyle = '#2cd46b';
    ctx.lineWidth = 4;
    ctx.strokeRect(10, 14, w - 20, h - 28);

    ctx.fillStyle = '#18a852';
    ctx.beginPath();
    ctx.arc(62, h * 0.5, 32, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 34px "Chakra Petch", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('M', 62, h * 0.52);

    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffffff';
    ctx.font = `900 42px ${fontFamily}`;
    ctx.fillText(label, 112, h * 0.42);

    ctx.fillStyle = '#9cecc0';
    ctx.font = `700 22px ${fontFamily}`;
    ctx.fillText(subtitle, 112, h * 0.74);
  } else {
    ctx.fillStyle = isNightLike ? 'rgba(14, 18, 28, 0.86)' : 'rgba(22, 28, 38, 0.86)';
    ctx.fillRect(8, 10, w - 16, h - 20);
    ctx.strokeStyle = '#e8c474';
    ctx.lineWidth = 4;
    ctx.strokeRect(12, 14, w - 24, h - 28);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    let fontSize = 44;
    ctx.font = `900 ${fontSize}px ${fontFamily}`;
    while (fontSize > 28 && ctx.measureText(label).width > w - 60) {
      fontSize -= 2;
      ctx.font = `900 ${fontSize}px ${fontFamily}`;
    }
    ctx.fillStyle = '#fff5dc';
    ctx.fillText(label, w * 0.5, h * 0.43);

    ctx.fillStyle = '#d9b86c';
    ctx.font = '700 20px "Chakra Petch", sans-serif';
    ctx.fillText(subtitle, w * 0.5, h * 0.76);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return { tex, aspect: w / h };
}

/**
 * Illuminated four-sided stone clock dial texture for the Jiefangbei Monument Tower.
 */
export function createJiefangbeiClockTexture(maxAniso: number): THREE.CanvasTexture {
  const s = 256;
  const c = document.createElement('canvas');
  c.width = s;
  c.height = s;
  const ctx = c.getContext('2d')!;
  const cx = s * 0.5;
  const cy = s * 0.5;

  // Stone surround + bronze bezel ring
  ctx.fillStyle = '#c8c5bc';
  ctx.fillRect(0, 0, s, s);
  ctx.fillStyle = '#5c4e38';
  ctx.beginPath();
  ctx.arc(cx, cy, 114, 0, Math.PI * 2);
  ctx.fill();

  // Warm ivory illuminated clock face
  const fg = ctx.createRadialGradient(cx, cy, 12, cx, cy, 104);
  fg.addColorStop(0.0, '#fffdf5');
  fg.addColorStop(0.82, '#f5ecd4');
  fg.addColorStop(1.0, '#d8cba8');
  ctx.fillStyle = fg;
  ctx.beginPath();
  ctx.arc(cx, cy, 104, 0, Math.PI * 2);
  ctx.fill();

  // 12 crisp hour tick marks
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2 - Math.PI / 2;
    const major = i % 3 === 0;
    const r0 = major ? 76 : 84;
    const r1 = 96;
    ctx.strokeStyle = '#1d222c';
    ctx.lineWidth = major ? 6 : 3;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
    ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
    ctx.stroke();
  }

  // Classic 10:10 clock hands
  ctx.strokeStyle = '#1a1e26';
  ctx.lineCap = 'round';
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx - 44, cy - 28);
  ctx.stroke();

  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + 58, cy - 36);
  ctx.stroke();

  ctx.fillStyle = '#b88b34';
  ctx.beginPath();
  ctx.arc(cx, cy, 8, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

/**
 * Inscribed vertical stone monument plaque ("人民解放紀念碑") for the Jiefangbei shaft.
 */
export function createJiefangbeiPlaqueTexture(maxAniso: number): THREE.CanvasTexture {
  const w = 160;
  const h = 512;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const fontFamily = '"Noto Sans TC", "PingFang SC", "Microsoft YaHei", serif';

  ctx.fillStyle = '#dcd8ce';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#8b8579';
  ctx.lineWidth = 6;
  ctx.strokeRect(8, 8, w - 16, h - 16);

  const chars = ['人', '民', '解', '放', '紀', '念', '碑'];
  ctx.fillStyle = '#8f241c';
  ctx.font = `900 54px ${fontFamily}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const step = (h - 60) / chars.length;
  for (let i = 0; i < chars.length; i++) {
    ctx.fillText(chars[i], w * 0.5, 30 + step * (i + 0.5));
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

/**
 * Crisp Chinese Chongqing Bus Stop sign texture (replaces blank blue rectangle on bus shelters).
 */
export function createBusStopSignTexture(maxAniso: number): THREE.CanvasTexture {
  const w = 160;
  const h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const fontFamily = '"Noto Sans TC", "PingFang SC", "Microsoft YaHei", sans-serif';

  ctx.fillStyle = '#125fb8';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#f2f5fa';
  ctx.fillRect(10, 96, w - 20, h - 108);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 4;
  ctx.strokeRect(4, 4, w - 8, h - 8);

  ctx.fillStyle = '#ffffff';
  ctx.font = `900 32px ${fontFamily}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('重慶公交', w * 0.5, 42);
  ctx.font = '700 18px "Chakra Petch", sans-serif';
  ctx.fillStyle = '#bce0ff';
  ctx.fillText('BUS STOP', w * 0.5, 76);

  ctx.fillStyle = '#1a3860';
  ctx.font = `700 22px ${fontFamily}`;
  ctx.fillText('401 · 462', w * 0.5, 134);
  ctx.fillText('465 · 0491', w * 0.5, 174);
  ctx.fillStyle = '#d93829';
  ctx.font = `700 18px ${fontFamily}`;
  ctx.fillText('請依序候車', w * 0.5, 218);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

/**
 * High-contrast luminous highway-green underground tunnel exit lightbox texture (v1.1.2).
 * Used as BOTH `map` and `emissiveMap` (`emissiveIntensity = 1.25`) so exit signs stay
 * razor-sharp and readable inside dark Chongqing underground loop tunnels.
 */
export function createTunnelExitSignTexture(
  arrow: '↖' | '↑' | '↗',
  title: string,
  subtitle: string,
  secondaryLine: string | undefined,
  maxAniso: number
): THREE.CanvasTexture {
  const w = 1024;
  const h = secondaryLine ? 320 : 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const fontFamily = '"Noto Sans TC", "PingFang SC", "Microsoft YaHei", sans-serif';

  // Vibrant illuminated highway exit green background
  const bgGrad = ctx.createLinearGradient(0, 0, 0, h);
  bgGrad.addColorStop(0.0, '#00a859');
  bgGrad.addColorStop(0.5, '#00914c');
  bgGrad.addColorStop(1.0, '#007a3f');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, w, h);

  // Crisp bright white border frame
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 10;
  ctx.strokeRect(12, 12, w - 24, h - 24);

  // Inner subtle highlight rail
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
  ctx.lineWidth = 3;
  ctx.strokeRect(24, 24, w - 48, h - 48);

  // Left or right oversized luminous arrow badge
  const arrowOnRight = arrow === '↗';
  const arrowBoxW = 160;
  const arrowX = arrowOnRight ? w - 34 - arrowBoxW * 0.5 : 34 + arrowBoxW * 0.5;
  const primaryCenterY = secondaryLine ? 104 : h * 0.5;

  // Draw bold high-contrast arrow symbol
  ctx.fillStyle = '#ffe853';
  ctx.font = `900 132px ${fontFamily}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 6;
  ctx.strokeStyle = 'rgba(0, 50, 24, 0.55)';
  ctx.strokeText(arrow, arrowX, primaryCenterY);
  ctx.fillText(arrow, arrowX, primaryCenterY);

  // Text block region
  const textLeft = arrowOnRight ? 46 : 46 + arrowBoxW + 14;
  const textMaxW = w - arrowBoxW - 104;
  const textCenterX = textLeft + textMaxW * 0.5;

  // Primary bold white Chinese exit title (e.g. "鳳凰門出口 EXIT")
  let titleSize = 72;
  ctx.font = `900 ${titleSize}px ${fontFamily}`;
  while (titleSize > 42 && ctx.measureText(title).width > textMaxW) {
    titleSize -= 2;
    ctx.font = `900 ${titleSize}px ${fontFamily}`;
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 5;
  ctx.strokeStyle = 'rgba(0, 48, 22, 0.5)';
  const titleY = secondaryLine ? 78 : 96;
  ctx.strokeText(title, textCenterX, titleY);
  ctx.fillStyle = '#ffffff';
  ctx.fillText(title, textCenterX, titleY);

  // Road subtitle (e.g. "長江濱江路")
  let subSize = 46;
  ctx.font = `800 ${subSize}px ${fontFamily}`;
  while (subSize > 28 && ctx.measureText(subtitle).width > textMaxW) {
    subSize -= 2;
    ctx.font = `800 ${subSize}px ${fontFamily}`;
  }
  const subY = secondaryLine ? 152 : 182;
  ctx.fillStyle = '#e2ffe8';
  ctx.fillText(subtitle, textCenterX, subY);

  // Optional secondary exit line (e.g. at Linjiangmen T-fork showing both major exits)
  if (secondaryLine) {
    ctx.fillStyle = 'rgba(0, 46, 22, 0.45)';
    ctx.fillRect(28, 200, w - 56, 94);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(34, 200);
    ctx.lineTo(w - 34, 200);
    ctx.stroke();

    let secSize = 44;
    ctx.font = `900 ${secSize}px ${fontFamily}`;
    while (secSize > 28 && ctx.measureText(secondaryLine).width > w - 96) {
      secSize -= 2;
      ctx.font = `900 ${secSize}px ${fontFamily}`;
    }
    ctx.fillStyle = '#fff185';
    ctx.fillText(secondaryLine, w * 0.5, 248);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

/**
 * Luminous green & yellow road-surface tunnel exit guidance arrow ("出口 ↗ / ↖ / ↑") (v1.1.2).
 * Top of canvas aligns with local -Z (forward driving direction) after `-Math.PI / 2` X-rotation.
 */
export function createTunnelFloorExitArrowTexture(
  arrow: '↖' | '↑' | '↗',
  maxAniso: number
): THREE.CanvasTexture {
  const w = 256;
  const h = 512;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const fontFamily = '"Noto Sans TC", "PingFang SC", "Microsoft YaHei", sans-serif';

  ctx.clearRect(0, 0, w, h);

  // Subtle glowing emerald road-paint pad halo
  ctx.fillStyle = 'rgba(0, 178, 88, 0.88)';
  ctx.beginPath();
  ctx.roundRect(18, 20, w - 36, h - 40, 26);
  ctx.fill();
  ctx.strokeStyle = '#d4ff8c';
  ctx.lineWidth = 8;
  ctx.stroke();

  // Crisp bright-yellow directional arrow in upper two-thirds (points toward -Z forward)
  ctx.save();
  ctx.translate(w * 0.5, 196);
  if (arrow === '↗') ctx.rotate(0.56);
  else if (arrow === '↖') ctx.rotate(-0.56);

  ctx.fillStyle = '#fff056';
  ctx.beginPath();
  ctx.moveTo(0, -138); // Arrow tip (forward)
  ctx.lineTo(74, -34);
  ctx.lineTo(28, -34);
  ctx.lineTo(28, 114);
  ctx.lineTo(-28, 114);
  ctx.lineTo(-28, -34);
  ctx.lineTo(-74, -34);
  ctx.closePath();
  ctx.fill();
  ctx.lineWidth = 5;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();
  ctx.restore();

  // Bold white "出口" label at bottom
  ctx.fillStyle = '#ffffff';
  ctx.font = `900 84px ${fontFamily}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('出口', w * 0.5, 422);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

/**
 * Soft daylight spill decal gradient pouring inward from open-air tunnel exit portals (v1.1.2).
 * Bright warm sunlit sky glow at portal mouth (top edge v=1), fading cleanly to transparent inside.
 */
export function createTunnelDaylightSpillTexture(maxAniso: number): THREE.CanvasTexture {
  const w = 128;
  const h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  ctx.clearRect(0, 0, w, h);
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0.0, 'rgba(255, 250, 232, 0.85)');
  grad.addColorStop(0.22, 'rgba(255, 246, 214, 0.52)');
  grad.addColorStop(0.55, 'rgba(240, 242, 236, 0.20)');
  grad.addColorStop(1.0, 'rgba(220, 234, 248, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Soft lateral vignette so edges blend invisibly into tunnel walls
  ctx.globalCompositeOperation = 'destination-in';
  const sideGrad = ctx.createLinearGradient(0, 0, w, 0);
  sideGrad.addColorStop(0.0, 'rgba(255,255,255,0.0)');
  sideGrad.addColorStop(0.14, 'rgba(255,255,255,1.0)');
  sideGrad.addColorStop(0.86, 'rgba(255,255,255,1.0)');
  sideGrad.addColorStop(1.0, 'rgba(255,255,255,0.0)');
  ctx.fillStyle = sideGrad;
  ctx.fillRect(0, 0, w, h);
  ctx.globalCompositeOperation = 'source-over';

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

/**
 * Lightweight 128x128 radial warm-amber glow pool decal placed on road asphalt directly below
 * lit streetlamps in night/dusk mode (additive InstancedMesh quad, zero dynamic light cost).
 */
export function createStreetLampGlowPoolTexture(maxAniso: number): THREE.CanvasTexture {
  const s = 128;
  const c = document.createElement('canvas');
  c.width = s;
  c.height = s;
  const ctx = c.getContext('2d')!;
  const half = s * 0.5;

  ctx.clearRect(0, 0, s, s);
  const grad = ctx.createRadialGradient(half, half, 2, half, half, half);
  grad.addColorStop(0.0, 'rgba(255, 214, 130, 0.44)');
  grad.addColorStop(0.28, 'rgba(255, 198, 104, 0.26)');
  grad.addColorStop(0.62, 'rgba(255, 178, 82, 0.09)');
  grad.addColorStop(1.0, 'rgba(255, 166, 68, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, s, s);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

/**
 * Vertical warm-gold uplight wall-wash emissive gradient for the Jiefangbei Monument Tower (v1.1.2):
 * bright warm gold (#ffcf70 .. #ffb84d) strongest at the base & mid-shaft, tapering softly toward crown.
 */
export function createJiefangbeiWashGradientTexture(maxAniso: number): THREE.CanvasTexture {
  const w = 64;
  const h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  // Note: canvas y=0 maps to UV v=1 (top of cylinder), canvas y=h maps to UV v=0 (bottom of cylinder)
  const grad = ctx.createLinearGradient(0, h, 0, 0);
  grad.addColorStop(0.0, '#ffcf70');
  grad.addColorStop(0.32, '#ffc35a');
  grad.addColorStop(0.62, '#ffb84d');
  grad.addColorStop(0.86, '#d99138');
  grad.addColorStop(1.0, '#b57428');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Subtle vertical ashlar stone sheen variation across the 8 facets
  ctx.fillStyle = 'rgba(255, 240, 195, 0.08)';
  for (let y = 0; y < h; y += 24) {
    ctx.fillRect(0, y, w, 2);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}



