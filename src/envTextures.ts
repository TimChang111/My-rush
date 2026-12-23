import * as THREE from 'three';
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
 * Generates 5 distinct Chongqing architectural facade texture sets + Raffles City & Grand Theatre.
 */
export function createFacadeTextureLibrary(maxAniso: number): {
  byCategory: Record<Exclude<BuildingCategory, 'hot'>, FacadeTextureSet>;
  raffles: FacadeTextureSet;
  theatre: FacadeTextureSet;
  dispose: () => void;
} {
  const buildSet = (
    seed: number,
    drawFn: (
      cCtx: CanvasRenderingContext2D,
      eCtx: CanvasRenderingContext2D,
      rCtx: CanvasRenderingContext2D,
      size: number,
      rnd: () => number
    ) => void
  ): FacadeTextureSet => {
    const size = 512;
    const cc = document.createElement('canvas');
    cc.width = size;
    cc.height = size;
    const ec = document.createElement('canvas');
    ec.width = size;
    ec.height = size;
    const rc = document.createElement('canvas');
    rc.width = size;
    rc.height = size;

    const cCtx = cc.getContext('2d')!;
    const eCtx = ec.getContext('2d')!;
    const rCtx = rc.getContext('2d')!;
    eCtx.fillStyle = '#000000';
    eCtx.fillRect(0, 0, size, size);

    drawFn(cCtx, eCtx, rCtx, size, makeRng(seed));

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

  // 1. Commercial / Hotel — sleek blue-grey & champagne curtain wall, bright office bands
  const com = buildSet(10101, (c, e, r, s, rnd) => {
    c.fillStyle = '#2d3748';
    c.fillRect(0, 0, s, s);
    r.fillStyle = '#b4b4b4';
    r.fillRect(0, 0, s, s);
    const cols = 12;
    const rows = 16;
    const cw = s / cols;
    const rh = s / rows;
    for (let row = 0; row < rows; row++) {
      c.fillStyle = '#1f2836';
      c.fillRect(0, row * rh, s, 6);
      const bandLit = rnd() < 0.34;
      const warmBand = rnd() < 0.4;
      for (let col = 0; col < cols; col++) {
        const px = col * cw + 3;
        const py = row * rh + 7;
        const pw = cw - 6;
        const ph = rh - 9;
        const g = 88 + Math.floor(rnd() * 34);
        c.fillStyle = `rgb(${g - 18}, ${g + 4}, ${g + 32})`;
        c.fillRect(px, py, pw, ph);
        r.fillStyle = '#242424';
        r.fillRect(px, py, pw, ph);

        const isLit = bandLit ? rnd() < 0.72 : rnd() < 0.18;
        if (isLit) {
          if (warmBand) {
            e.fillStyle = `rgb(${230 + Math.floor(rnd() * 25)}, ${192 + Math.floor(rnd() * 35)}, ${128 + Math.floor(rnd() * 40)})`;
          } else {
            e.fillStyle = `rgb(${170 + Math.floor(rnd() * 55)}, ${215 + Math.floor(rnd() * 35)}, ${250})`;
          }
          e.fillRect(px + 1, py + 1, pw - 2, ph - 2);
        }
      }
    }
    e.fillStyle = 'rgba(130, 218, 255, 0.35)';
    e.fillRect(0, 0, s, 4);
  });

  // 2. Retail — unmistakable glowing ground-floor shopfront windows & colorful striped awnings
  const ret = buildSet(20202, (c, e, r, s, rnd) => {
    c.fillStyle = '#9aa0a8';
    c.fillRect(0, 0, s, s);
    r.fillStyle = '#c8c8c8';
    r.fillRect(0, 0, s, s);
    const cols = 8;
    const rows = 10;
    const cw = s / cols;
    const rh = s / rows;

    // Upper commercial mall/retail floors
    for (let row = 0; row < rows - 2; row++) {
      c.fillStyle = '#7e838c';
      c.fillRect(0, row * rh, s, 5);
      for (let col = 0; col < cols; col++) {
        const px = col * cw + 4;
        const py = row * rh + 8;
        const pw = cw - 8;
        const ph = rh - 12;
        c.fillStyle = '#475569';
        c.fillRect(px, py, pw, ph);
        r.fillStyle = '#383838';
        r.fillRect(px, py, pw, ph);
        if (rnd() < 0.46) {
          e.fillStyle = rnd() < 0.65 ? '#ffca78' : '#ffe9b8';
          e.fillRect(px + 1, py + 1, pw - 2, ph - 2);
        }
      }
    }

    // Bottom 2 rows: bright shopfront windows + colorful striped awnings (Chongqing street front)
    const awningColors = ['#d94032', '#1d8a75', '#e38d22', '#2f65b5', '#b8326a'];
    const shopTop = (rows - 2) * rh;
    for (let col = 0; col < cols; col++) {
      const x0 = col * cw;
      const awColor = awningColors[col % awningColors.length];
      // Bright glowing storefront glass
      c.fillStyle = '#ffdca2';
      c.fillRect(x0 + 4, shopTop + 26, cw - 8, rh * 2 - 30);
      e.fillStyle = col % 2 === 0 ? '#ffd080' : '#ffb870';
      e.fillRect(x0 + 6, shopTop + 28, cw - 12, rh * 2 - 34);
      r.fillStyle = '#1e1e1e';
      r.fillRect(x0 + 4, shopTop + 26, cw - 8, rh * 2 - 30);

      // Vertical signboard bar above awning
      c.fillStyle = awColor;
      c.fillRect(x0 + 2, shopTop - 4, cw - 4, 16);
      e.fillStyle = awColor;
      e.fillRect(x0 + 4, shopTop - 2, cw - 8, 12);

      // Striped awning
      const stripes = 4;
      const sw = cw / stripes;
      for (let st = 0; st < stripes; st++) {
        c.fillStyle = st % 2 === 0 ? awColor : '#f7f3e8';
        c.fillRect(x0 + st * sw, shopTop + 12, sw, 14);
      }
    }
  });

  // 3. Residential — Chongqing cream/light-grey/terracotta tower grid with balcony shadows & warm lights
  const res = buildSet(30303, (c, e, r, s, rnd) => {
    c.fillStyle = '#cfc7bc';
    c.fillRect(0, 0, s, s);
    r.fillStyle = '#e0e0e0';
    r.fillRect(0, 0, s, s);
    const cols = 10;
    const rows = 20;
    const cw = s / cols;
    const rh = s / rows;
    for (let row = 0; row < rows; row++) {
      // Subtle balcony slab shadow strip
      c.fillStyle = 'rgba(72, 66, 60, 0.34)';
      c.fillRect(0, row * rh + rh - 5, s, 4);
      for (let col = 0; col < cols; col++) {
        const px = col * cw + 6;
        const py = row * rh + 5;
        const pw = cw - 12;
        const ph = rh - 10;
        // Occasional recessed balcony
        if (col % 2 === 0) {
          c.fillStyle = '#8b8278';
          c.fillRect(px - 2, py + 1, pw + 4, ph + 1);
        }
        c.fillStyle = '#3d4854';
        c.fillRect(px, py, pw, ph - 2);
        r.fillStyle = '#404040';
        r.fillRect(px, py, pw, ph - 2);

        if (rnd() < 0.28) {
          const warm = rnd() < 0.82;
          if (warm) {
            const lum = 0.65 + rnd() * 0.35;
            e.fillStyle = `rgb(${Math.round(255 * lum)}, ${Math.round(196 * lum)}, ${Math.round(112 * lum)})`;
          } else {
            e.fillStyle = '#cce2ff';
          }
          e.fillRect(px + 1, py + 1, pw - 2, ph - 4);
        }
      }
    }
  });

  // 4. Public — dignified stone + large glass curtain wall
  const pub = buildSet(40404, (c, e, r, s, rnd) => {
    c.fillStyle = '#c8c3ba';
    c.fillRect(0, 0, s, s);
    r.fillStyle = '#d0d0d0';
    r.fillRect(0, 0, s, s);
    const cols = 6;
    const rows = 8;
    const cw = s / cols;
    const rh = s / rows;
    for (let row = 0; row < rows; row++) {
      c.fillStyle = '#b4aea3';
      c.fillRect(0, row * rh, s, 8);
      for (let col = 0; col < cols; col++) {
        const px = col * cw + 10;
        const py = row * rh + 12;
        const pw = cw - 20;
        const ph = rh - 18;
        c.fillStyle = '#455a73';
        c.fillRect(px, py, pw, ph);
        r.fillStyle = '#262626';
        r.fillRect(px, py, pw, ph);
        if (rnd() < 0.35) {
          e.fillStyle = '#ffe2ad';
          e.fillRect(px + 2, py + 2, pw - 4, ph - 4);
        }
      }
    }
  });

  // 5. Industrial / fallback — weathered concrete facade with subtle grid
  const ind = buildSet(50505, (c, e, r, s, rnd) => {
    c.fillStyle = '#7e838c';
    c.fillRect(0, 0, s, s);
    r.fillStyle = '#e8e8e8';
    r.fillRect(0, 0, s, s);
    for (let i = 0; i < 650; i++) {
      const x = rnd() * s;
      const y = rnd() * s;
      const v = 100 + Math.floor(rnd() * 44);
      c.fillStyle = `rgba(${v},${v},${v + 4},0.28)`;
      c.fillRect(x, y, 4 + rnd() * 14, 2 + rnd() * 6);
    }
    const cols = 8;
    const rows = 12;
    const cw = s / cols;
    const rh = s / rows;
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const px = col * cw + 9;
        const py = row * rh + 10;
        const pw = cw - 18;
        const ph = rh - 18;
        c.fillStyle = '#383d46';
        c.fillRect(px, py, pw, ph);
        if (rnd() < 0.14) {
          e.fillStyle = '#ffbe70';
          e.fillRect(px + 1, py + 1, pw - 2, ph - 2);
        }
      }
    }
  });

  // Special Landmark: Raffles City Chongqing silver-blue sail curtain wall with tech horizontal bands
  const raffles = buildSet(60606, (c, e, r, s, rnd) => {
    c.fillStyle = '#3f6282';
    c.fillRect(0, 0, s, s);
    r.fillStyle = '#181818';
    r.fillRect(0, 0, s, s);
    const cols = 16;
    const rows = 24;
    const cw = s / cols;
    const rh = s / rows;
    for (let row = 0; row < rows; row++) {
      // Bright silver curved-look aluminum mullion bands
      c.fillStyle = '#c8dff2';
      c.fillRect(0, row * rh, s, 4);
      const techBand = row % 6 === 0;
      if (techBand) {
        e.fillStyle = '#5ee7ff';
        e.fillRect(0, row * rh + 1, s, 3);
      }
      for (let col = 0; col < cols; col++) {
        const px = col * cw + 2;
        const py = row * rh + 5;
        const pw = cw - 4;
        const ph = rh - 6;
        const b = 152 + Math.floor(rnd() * 48);
        c.fillStyle = `rgb(${Math.floor(b * 0.56)}, ${Math.floor(b * 0.8)}, ${b})`;
        c.fillRect(px, py, pw, ph);
        if (rnd() < 0.42) {
          e.fillStyle = rnd() < 0.72 ? '#a5e8ff' : '#fff0c8';
          e.fillRect(px + 1, py + 1, pw - 2, ph - 2);
        }
      }
    }
  });

  // Special Landmark: Chongqing Grand Theatre faceted bright emerald/silver glass sheen
  const theatre = buildSet(70707, (c, e, r, s, rnd) => {
    c.fillStyle = '#62a8a2';
    c.fillRect(0, 0, s, s);
    r.fillStyle = '#1c1c1c';
    r.fillRect(0, 0, s, s);
    const step = 64;
    for (let y = 0; y < s; y += step) {
      for (let x = 0; x < s; x += step) {
        const v = 132 + Math.floor(rnd() * 58);
        c.fillStyle = `rgb(${Math.floor(v * 0.65)}, ${v}, ${Math.floor(v * 0.96)})`;
        c.beginPath();
        c.moveTo(x, y);
        c.lineTo(x + step, y);
        c.lineTo(x, y + step);
        c.closePath();
        c.fill();

        const v2 = 112 + Math.floor(rnd() * 58);
        c.fillStyle = `rgb(${Math.floor(v2 * 0.58)}, ${v2}, ${Math.floor(v2 * 0.92)})`;
        c.beginPath();
        c.moveTo(x + step, y);
        c.lineTo(x + step, y + step);
        c.lineTo(x, y + step);
        c.closePath();
        c.fill();

        // Architectural glow seams
        c.strokeStyle = '#dffcf8';
        c.lineWidth = 2;
        c.strokeRect(x, y, step, step);
        e.strokeStyle = 'rgba(128, 255, 224, 0.72)';
        e.lineWidth = 3;
        e.strokeRect(x + 2, y + 2, step - 4, step - 4);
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
    raffles,
    theatre,
    dispose: () => {
      com.dispose();
      ret.dispose();
      res.dispose();
      pub.dispose();
      ind.dispose();
      raffles.dispose();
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
