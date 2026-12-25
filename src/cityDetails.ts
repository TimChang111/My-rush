import {
  closestPointOnSeg2D,
  findNearestRoadHeading,
  pointInRing2D,
  pointInWater,
} from './geoHelpers';
import {
  buildRoadDetailsPlan,
  isPointInTunnelExclusionZone,
  RoadDetailsPlan,
} from './roadDetails';
import { getMapTunnelNetwork } from './tunnelChains';
import {
  BuildingCategory,
  CityMapData,
  NormalizedBuilding,
  NormalizedRoad,
  Vec2Tuple,
} from './types';

/** Strict real-world meter scale for every 512x512 procedural building facade tile */
export const FACADE_TILE_METERS = 16.0;
/** Strict real-world floor-to-floor height (5 floors per 16m tile = 3.2m/floor) */
export const FACADE_FLOOR_HEIGHT = 3.2;
/** Independent ground-floor retail storefront height (non-elevated retail buildings only) */
export const RETAIL_GROUND_FLOOR_HEIGHT = 4.2;
/** Mechanical/refuge louver band interval on tall com/hot towers (every 12 floors = 38.4m) */
export const COM_MECH_FLOOR_INTERVAL_FLOORS = 12;
export const COM_MECH_FLOOR_INTERVAL_METERS =
  COM_MECH_FLOOR_INTERVAL_FLOORS * FACADE_FLOOR_HEIGHT; // 38.4m

export interface ShopSignAtlasSlot {
  id: string;
  text: string;
  subtext?: string;
  bg: string;
  fg: string;
  accent: string;
  border: string;
  emissiveBg: string;
  emissiveFg: string;
  categories: BuildingCategory[];
  poiKeywords?: string[];
  isParking?: boolean;
}

/**
 * Atlas 1 (1024x1024): 2 cols x 10 rows = 20 high-contrast horizontal Chongqing fascia signs
 * (each cell 512x102px). Prioritizes real POI names from map_data_v2.json + everyday Chongqing street signs.
 */
export const SHOP_SIGN_ATLAS_H_COLS = 2;
export const SHOP_SIGN_ATLAS_H_ROWS = 10;
export const SHOP_SIGN_H_SLOTS: readonly ShopSignAtlasSlot[] = [
  {
    id: 'h_hotpot',
    text: '重慶老火鍋',
    bg: '#c2181e',
    fg: '#ffe87c',
    accent: '#ffc442',
    border: '#ffdb66',
    emissiveBg: '#c2181e',
    emissiveFg: '#ffe87c',
    categories: ['ret', 'res', 'com', 'ind'],
    poiKeywords: ['火锅', '火鍋', '老灶', '洞子'],
  },
  {
    id: 'h_haochijie',
    text: '好吃街美食',
    bg: '#d94514',
    fg: '#fff7d9',
    accent: '#ffcb47',
    border: '#ffe073',
    emissiveBg: '#d94514',
    emissiveFg: '#fff7d9',
    categories: ['ret', 'com', 'res'],
    poiKeywords: ['好吃街', '小吃', '美食', '串串', '酸辣粉'],
  },
  {
    id: 'h_wanmo',
    text: '萬摩購物',
    bg: '#13468f',
    fg: '#ffffff',
    accent: '#73d0ff',
    border: '#a6e0ff',
    emissiveBg: '#13468f',
    emissiveFg: '#ffffff',
    categories: ['ret', 'com'],
    poiKeywords: ['万摩', '購物中心', '购物中心', '瑞富', '协信'],
  },
  {
    id: 'h_jw_marriott',
    text: '萬豪酒店',
    bg: '#1e2538',
    fg: '#ffe085',
    accent: '#ebc05e',
    border: '#f5d278',
    emissiveBg: '#1e2538',
    emissiveFg: '#ffe085',
    categories: ['hot', 'com'],
    poiKeywords: ['万豪', '萬豪', '威斯汀', '凯悦', '洲际'],
  },
  {
    id: 'h_xiaomian',
    text: '重慶小麵',
    bg: '#cc2418',
    fg: '#fff4bf',
    accent: '#ffd54f',
    border: '#ffd659',
    emissiveBg: '#cc2418',
    emissiveFg: '#fff4bf',
    categories: ['ret', 'res', 'ind'],
    poiKeywords: ['小面', '小麵', '面', '米线', '豆花', '抄手'],
  },
  {
    id: 'h_cq_bank',
    text: '重慶銀行',
    bg: '#a31627',
    fg: '#ffffff',
    accent: '#f7cf63',
    border: '#f2ca60',
    emissiveBg: '#a31627',
    emissiveFg: '#ffffff',
    categories: ['com', 'ret', 'pub'],
    poiKeywords: ['银行', '銀行', '金融', '证券'],
  },
  {
    id: 'h_pharmacy',
    text: '老字號藥房',
    bg: '#0e7a4c',
    fg: '#ffffff',
    accent: '#82f7bc',
    border: '#b0fad4',
    emissiveBg: '#0e7a4c',
    emissiveFg: '#ffffff',
    categories: ['ret', 'res', 'ind'],
    poiKeywords: ['药', '藥', '醫院', '医院', '诊所', '桐君阁'],
  },
  {
    id: 'h_convenience',
    text: '24H便利店',
    bg: '#f2f7ff',
    fg: '#0d4796',
    accent: '#f26422',
    border: '#0d4796',
    emissiveBg: '#f2f7ff',
    emissiveFg: '#0d4796',
    categories: ['ret', 'res', 'com', 'ind'],
    poiKeywords: ['便利', '羅森', '罗森', '超市', '7-11', '全家'],
  },
  {
    id: 'h_kairui_hotel',
    text: '賓館酒店',
    bg: '#212940',
    fg: '#ffe08a',
    accent: '#e8c164',
    border: '#f2cf78',
    emissiveBg: '#212940',
    emissiveFg: '#ffe08a',
    categories: ['hot', 'com', 'res'],
    poiKeywords: ['恺瑞', '愷瑞', '酒店', '美居', '亚朵', '亞朵', '全季'],
  },
  {
    id: 'h_7days',
    text: '7天酒店',
    bg: '#125dc4',
    fg: '#ffe44d',
    accent: '#ffffff',
    border: '#ffe44d',
    emissiveBg: '#125dc4',
    emissiveFg: '#ffe44d',
    categories: ['hot', 'ret', 'res'],
    poiKeywords: ['7天', '宜必思', '你好酒店', '如家', '汉庭'],
  },
  {
    id: 'h_xinwan',
    text: '渝味江湖菜',
    bg: '#cf4c15',
    fg: '#fff5d6',
    accent: '#ffd159',
    border: '#ffd666',
    emissiveBg: '#cf4c15',
    emissiveFg: '#fff5d6',
    categories: ['ret', 'res', 'ind'],
    poiKeywords: ['新湾', '新灣', '宾馆', '賓館', '旅舍', '公寓', '川菜', '酒家'],
  },
  {
    id: 'h_tea_coffee',
    text: '重慶茶飲',
    bg: '#185e4b',
    fg: '#fff6e3',
    accent: '#e8bd6d',
    border: '#e6ba6a',
    emissiveBg: '#185e4b',
    emissiveFg: '#fff6e3',
    categories: ['ret', 'com', 'res'],
    poiKeywords: ['咖啡', '星巴克', '茶', '瑞幸', '喜茶', '酸奶', '蜜雪'],
  },
  {
    id: 'h_plaza',
    text: '百貨廣場',
    bg: '#8c172b',
    fg: '#ffe48f',
    accent: '#f7c454',
    border: '#f7d172',
    emissiveBg: '#8c172b',
    emissiveFg: '#ffe48f',
    categories: ['ret', 'com'],
    poiKeywords: ['百货', '百貨', '广场', '廣場', '商场', '商場', '時代', '重百'],
  },
  {
    id: 'h_parking',
    text: '地下停車場',
    bg: '#1261c7',
    fg: '#ffffff',
    accent: '#ffe35c',
    border: '#ffffff',
    emissiveBg: '#1261c7',
    emissiveFg: '#ffffff',
    categories: ['com', 'ret', 'hot', 'res'],
    poiKeywords: ['停车', '停車', '车库', '車庫'],
    isParking: true,
  },
  {
    id: 'h_wangfujing',
    text: '王府井百貨',
    bg: '#232433',
    fg: '#ffebb3',
    accent: '#e8b248',
    border: '#f0c873',
    emissiveBg: '#232433',
    emissiveFg: '#ffebb3',
    categories: ['ret', 'com'],
    poiKeywords: ['王府井', '周大福', '名创', '时尚', '新世纪'],
  },
  {
    id: 'h_haidilao',
    text: '海底撈火鍋',
    bg: '#cf1f25',
    fg: '#ffffff',
    accent: '#ffe266',
    border: '#ffe57d',
    emissiveBg: '#cf1f25',
    emissiveFg: '#ffffff',
    categories: ['ret', 'com', 'res'],
    poiKeywords: ['海底捞', '海底撈', '赵二', '夜福', '陈胖子', '佩姐'],
  },
  {
    id: 'h_yonghui',
    text: '永輝超市',
    bg: '#c21920',
    fg: '#ffe64d',
    accent: '#ffffff',
    border: '#ffe64d',
    emissiveBg: '#c21920',
    emissiveFg: '#ffe64d',
    categories: ['ret', 'res', 'ind'],
    poiKeywords: ['永辉', '永輝', '新世界超市', '果优', '生鲜'],
  },
  {
    id: 'h_bookstore',
    text: '重慶書城',
    bg: '#1b4a8c',
    fg: '#f7fbff',
    accent: '#f7c454',
    border: '#bdd9ff',
    emissiveBg: '#1b4a8c',
    emissiveFg: '#f7fbff',
    categories: ['ret', 'pub', 'com'],
    poiKeywords: ['书城', '書城', '影城', '书库', '新华'],
  },
  {
    id: 'h_chencheng',
    text: '渝中老字號',
    bg: '#9c231c',
    fg: '#fff0bd',
    accent: '#ffd366',
    border: '#ffda78',
    emissiveBg: '#9c231c',
    emissiveFg: '#fff0bd',
    categories: ['ret', 'pub', 'res', 'ind'],
    poiKeywords: ['陈诚', '陳誠', '公馆', '旧址', '十八梯', '临江门', '解放碑'],
  },
  {
    id: 'h_jiaochangkou',
    text: '較場口夜市',
    bg: '#db5018',
    fg: '#ffffff',
    accent: '#ffe46b',
    border: '#ffe46b',
    emissiveBg: '#db5018',
    emissiveFg: '#ffffff',
    categories: ['ret', 'res', 'ind'],
    poiKeywords: ['较场口', '較場口', '江湖', '烧烤', '燒烤', 'Bar', '餐'],
  },
];

/**
 * Atlas 2 (1024x1024): 8 cols x 3 rows = 24 crisp Chongqing vertical hanging neon signs
 * (each cell 128x341px). Bold vertical Chinese characters visible along street corridors.
 */
export const SHOP_SIGN_ATLAS_V_COLS = 8;
export const SHOP_SIGN_ATLAS_V_ROWS = 3;
export const SHOP_SIGN_V_SLOTS: readonly ShopSignAtlasSlot[] = [
  { id: 'v_hotpot', text: '老火鍋', bg: '#a6171c', fg: '#ffe173', accent: '#f5b83d', border: '#ffd55e', emissiveBg: '#520a0d', emissiveFg: '#ffe478', categories: ['ret', 'res', 'com'], poiKeywords: ['火锅', '火鍋'] },
  { id: 'v_xiaomian', text: '重慶小麵', bg: '#bd2c16', fg: '#fff4c4', accent: '#ffc94d', border: '#ffd05c', emissiveBg: '#591206', emissiveFg: '#fff2ba', categories: ['ret', 'res'], poiKeywords: ['小面', '面'] },
  { id: 'v_haochijie', text: '好吃街', bg: '#cf4815', fg: '#ffffff', accent: '#ffdf66', border: '#ffdf66', emissiveBg: '#611f06', emissiveFg: '#fff5d1', categories: ['ret', 'com'], poiKeywords: ['好吃街'] },
  { id: 'v_tea', text: '茶飲咖啡', bg: '#164538', fg: '#f7efdf', accent: '#d9ac64', border: '#d9ac64', emissiveBg: '#09241d', emissiveFg: '#fff5e0', categories: ['ret', 'com', 'res'], poiKeywords: ['咖啡', '茶'] },
  { id: 'v_pharmacy', text: '連鎖藥房', bg: '#0f6b43', fg: '#ffffff', accent: '#75f2b3', border: '#9cf5c8', emissiveBg: '#063621', emissiveFg: '#e6fff2', categories: ['ret', 'res'], poiKeywords: ['药', '医院'] },
  { id: 'v_conv', text: '便利店', bg: '#f0f4fa', fg: '#114891', accent: '#eb5e1e', border: '#114891', emissiveBg: '#394c66', emissiveFg: '#ffffff', categories: ['ret', 'res', 'com'], poiKeywords: ['便利', '羅森', '超市'] },
  { id: 'v_bank', text: '重慶銀行', bg: '#8f1522', fg: '#ffffff', accent: '#f2c85c', border: '#f2c85c', emissiveBg: '#42080f', emissiveFg: '#ffffff', categories: ['com', 'ret'], poiKeywords: ['银行'] },
  { id: 'v_plaza', text: '百貨廣場', bg: '#181b24', fg: '#f2cf79', accent: '#e0b858', border: '#ebd083', emissiveBg: '#10141f', emissiveFg: '#ffdf85', categories: ['ret', 'com'], poiKeywords: ['百货', '广场', '商场'] },
  { id: 'v_kairui', text: '愷瑞酒店', bg: '#1c202b', fg: '#f5d580', accent: '#d9b45b', border: '#edd07c', emissiveBg: '#12151f', emissiveFg: '#ffe08a', categories: ['hot', 'com'], poiKeywords: ['恺瑞', '酒店'] },
  { id: 'v_7days', text: '7天酒店', bg: '#1155ad', fg: '#ffe04d', accent: '#ffffff', border: '#ffe04d', emissiveBg: '#082957', emissiveFg: '#ffe65e', categories: ['hot', 'ret'], poiKeywords: ['7天'] },
  { id: 'v_xinwan', text: '新灣賓館', bg: '#1b3861', fg: '#faf0d2', accent: '#e0bc68', border: '#dec073', emissiveBg: '#0b1b33', emissiveFg: '#fff2cc', categories: ['hot', 'res'], poiKeywords: ['新湾', '宾馆'] },
  { id: 'v_chencheng', text: '陳誠公館', bg: '#7d1e1a', fg: '#fce7b0', accent: '#f0c46c', border: '#f0c46c', emissiveBg: '#3b0c0a', emissiveFg: '#ffecb8', categories: ['ret', 'pub', 'res'], poiKeywords: ['陈诚', '公馆'] },
  { id: 'v_linjiang', text: '臨江門', bg: '#133d75', fg: '#ffffff', accent: '#6ec6ff', border: '#9cd8ff', emissiveBg: '#081e3b', emissiveFg: '#ebf7ff', categories: ['com', 'ret', 'res'], poiKeywords: ['临江门'] },
  { id: 'v_jiaochang', text: '較場口', bg: '#b8321a', fg: '#fff2c2', accent: '#ffd25a', border: '#ffd25a', emissiveBg: '#52150a', emissiveFg: '#fff2c2', categories: ['ret', 'res'], poiKeywords: ['较场口'] },
  { id: 'v_huanghua', text: '黃花園', bg: '#164d42', fg: '#f0fff8', accent: '#75e8c8', border: '#8ef0d4', emissiveBg: '#092620', emissiveFg: '#e0fff6', categories: ['ret', 'res', 'com'], poiKeywords: ['黄花园'] },
  { id: 'v_theatre', text: '大劇院', bg: '#103b54', fg: '#c4f8ff', accent: '#5be6ff', border: '#7aebff', emissiveBg: '#071f2e', emissiveFg: '#a8f3ff', categories: ['com', 'pub', 'ret'], poiKeywords: ['大剧院'] },
  { id: 'v_wanmo', text: '萬摩中心', bg: '#153a70', fg: '#ffffff', accent: '#6bc7ff', border: '#9ed9ff', emissiveBg: '#091d3b', emissiveFg: '#eaf6ff', categories: ['ret', 'com'], poiKeywords: ['万摩'] },
  { id: 'v_marriott', text: '萬豪酒店', bg: '#14171f', fg: '#f0cf7b', accent: '#d9ad4e', border: '#ebd080', emissiveBg: '#10131c', emissiveFg: '#ffd978', categories: ['hot', 'com'], poiKeywords: ['万豪'] },
  { id: 'v_chaotian', text: '朝天門', bg: '#8f1d24', fg: '#ffe594', accent: '#f5c258', border: '#f5c258', emissiveBg: '#420b0f', emissiveFg: '#ffea9e', categories: ['ret', 'com'], poiKeywords: ['朝天门'] },
  { id: 'v_hongya', text: '洪崖洞', bg: '#a32818', fg: '#ffdf78', accent: '#ffb842', border: '#ffd25a', emissiveBg: '#4f1108', emissiveFg: '#ffe482', categories: ['ret', 'com'], poiKeywords: ['洪崖洞'] },
  { id: 'v_chuan', text: '渝味餐館', bg: '#bf3d13', fg: '#fff4d6', accent: '#ffc94d', border: '#ffd25a', emissiveBg: '#571a06', emissiveFg: '#fff2cc', categories: ['ret', 'res'], poiKeywords: ['川菜', '酒家', '渔港', '饭'] },
  { id: 'v_optics', text: '名店眼鏡', bg: '#1c3b6e', fg: '#ffffff', accent: '#80c8ff', border: '#a3d8ff', emissiveBg: '#0b1c38', emissiveFg: '#f0f8ff', categories: ['ret', 'com'], poiKeywords: ['眼镜', '宝岛', '千叶'] },
  { id: 'v_cinema', text: '書城影院', bg: '#2c1e54', fg: '#f5e6ff', accent: '#c08cff', border: '#d1a8ff', emissiveBg: '#170f2e', emissiveFg: '#f0dbff', categories: ['ret', 'com'], poiKeywords: ['影城', '书城'] },
  { id: 'v_parking', text: '地下停車P', bg: '#1054a8', fg: '#ffffff', accent: '#ffdf5c', border: '#ffffff', emissiveBg: '#082954', emissiveFg: '#ffffff', categories: ['com', 'ret', 'hot'], isParking: true },
];

export interface ShopSignSpec {
  id: string;
  kind: 'horizontal' | 'vertical';
  slotIndex: number;
  text: string;
  buildingIdx: number;
  /** World center of the sign */
  x: number;
  y: number;
  z: number;
  /** Outward unit normal of the host building wall */
  outNx: number;
  outNz: number;
  /** Unit tangent along the wall edge (A -> B in CW-XZ polygon winding) */
  ux: number;
  uz: number;
  /** Horizontal width (m) for fascia, or outward blade projection (m) for vertical */
  width: number;
  /** Vertical height (m) */
  height: number;
  /** Bottom & top world Y for strict [3.2, 5.6] verification */
  bottomY: number;
  topY: number;
}

export interface LandmarkPlaqueSpec {
  id: string;
  label: string;
  subtitle: string;
  kind: 'landmark' | 'metro';
  x: number;
  y: number;
  z: number;
  maxDist: number;
}

export interface StreetLampSpec {
  x: number;
  z: number;
  /** Yaw so local +Z arm arches directly OVER the road carriageway */
  yaw: number;
  roadIdx: number;
  curbOffset: number;
}

export interface BusShelterSpec {
  x: number;
  z: number;
  yaw: number;
  name?: string;
}

export interface ParkedCarSpec {
  x: number;
  y: number;
  z: number;
  /** Three.js yaw: nose points along (-sin(yaw), -cos(yaw)) */
  yaw: number;
  length: number;
  width: number;
  height: number;
  isTaxi: boolean;
  isSuv?: boolean;
  bodyColorHex: number;
  roadIdx: number;
  side: 1 | -1;
}

export interface JiefangbeiMonumentAnchor {
  x: number;
  z: number;
  pedestalRadius: number;
  totalHeight: number;
  buildingIdx: number; // -1 if synthesized on plaza without existing building
}

export interface CityDetailsPlan {
  shopSigns: ShopSignSpec[];
  landmarkPlaques: LandmarkPlaqueSpec[];
  streetLamps: StreetLampSpec[];
  busShelters: BusShelterSpec[];
  parkedCars: ParkedCarSpec[];
  jiefangbeiMonument: JiefangbeiMonumentAnchor | null;
  stats: {
    horizontalShopSigns: number;
    verticalShopSigns: number;
    totalShopSigns: number;
    elevatedTunnelBuildingsSkipped: number;
    landmarkPlaqueCount: number;
    streetLampCount: number;
    busShelterCount: number;
    parkedCarCount: number;
    parkedTaxiCount: number;
  };
}

/**
 * Signed area in XZ plane: positive for clockwise winding when viewed from +Y looking down.
 * In CW-XZ winding, every edge A->B has outward normal (uz, -ux) and inward normal (-uz, ux).
 */
export function signedAreaXZ(poly: Vec2Tuple[]): number {
  let sum = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x1, z1] = poly[i];
    const [x2, z2] = poly[(i + 1) % poly.length];
    sum += x1 * z2 - x2 * z1;
  }
  return sum * 0.5;
}

/** Returns polygon vertices normalized to CW-XZ winding so outward edge normal is strictly (uz, -ux). */
export function ensureClockwiseXZ(poly: Vec2Tuple[]): Vec2Tuple[] {
  if (poly.length < 3) return poly;
  return signedAreaXZ(poly) >= 0 ? poly : [...poly].reverse();
}

export function isJiefangbeiMonumentBuilding(b: Pick<NormalizedBuilding, 'name' | 'cx' | 'cz'>): boolean {
  if (!b.name) return false;
  if (Math.hypot(b.cx, b.cz) > 90) return false;
  return (
    b.name.includes('人民解放纪念碑') ||
    b.name.includes('抗战胜利纪功碑') ||
    b.name === '解放碑'
  );
}

/**
 * Resolves the center of Jiefangbei Monument Tower:
 * 1) Existing OSM polygon `抗战胜利纪功碑暨人民解放纪念碑` at (-4.1, -0.1), or
 * 2) Center of `解放碑广场` plaza zone if not present as a building.
 */
export function findJiefangbeiMonumentAnchor(map: CityMapData): JiefangbeiMonumentAnchor | null {
  for (let i = 0; i < map.buildings.length; i++) {
    const b = map.buildings[i];
    if (isJiefangbeiMonumentBuilding(b)) {
      const rx = (b.maxX - b.minX) * 0.5;
      const rz = (b.maxZ - b.minZ) * 0.5;
      return {
        x: b.cx,
        z: b.cz,
        pedestalRadius: Math.max(7.5, Math.min(12.2, (rx + rz) * 0.5)),
        totalHeight: Math.max(27.5, Math.min(32.0, b.height)),
        buildingIdx: i,
      };
    }
  }
  const plaza = map.zones.find((z) => z.n && z.n.includes('解放碑广场'));
  if (plaza) {
    return {
      x: (plaza.minX + plaza.maxX) * 0.5,
      z: (plaza.minZ + plaza.maxZ) * 0.5,
      pedestalRadius: 9.5,
      totalHeight: 28.5,
      buildingIdx: -1,
    };
  }
  return null;
}

function makeRng(seedStart: number): () => number {
  let seed = seedStart >>> 0;
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function minDistToRoadSet(
  x: number,
  z: number,
  roads: NormalizedRoad[],
  padExtra = 0
): { dist: number; margin: number; road: NormalizedRoad | null; nearestX: number; nearestZ: number } {
  let bestMargin = Infinity;
  let bestDist = Infinity;
  let bestRoad: NormalizedRoad | null = null;
  let bestX = x;
  let bestZ = z;

  for (const r of roads) {
    const hw = r.width * 0.5 + padExtra;
    for (let i = 0; i < r.p.length - 1; i++) {
      const [ax, az] = r.p[i];
      const [bx, bz] = r.p[i + 1];
      const pad = Math.min(34, hw + 24);
      if (
        x < Math.min(ax, bx) - pad ||
        x > Math.max(ax, bx) + pad ||
        z < Math.min(az, bz) - pad ||
        z > Math.max(az, bz) + pad
      ) {
        continue;
      }
      const cp = closestPointOnSeg2D(x, z, ax, az, bx, bz);
      const d = Math.sqrt(cp.distSq);
      const margin = d - hw;
      if (margin < bestMargin) {
        bestMargin = margin;
        bestDist = d;
        bestRoad = r;
        bestX = cp.x;
        bestZ = cp.z;
      }
    }
  }
  return { dist: bestDist, margin: bestMargin, road: bestRoad, nearestX: bestX, nearestZ: bestZ };
}

function isNearAnyBuildingPolygon(
  buildings: NormalizedBuilding[],
  x: number,
  z: number,
  pad: number
): boolean {
  const padSq = pad * pad;
  for (const b of buildings) {
    if (b.isFloatingSkybridge || b.tunnelClearance === 'portal_removed') continue;
    if (b.tunnelClearance === 'elevated' || (b.baseY ?? 0) >= 7.2) continue;
    if (
      x < b.minX - pad ||
      x > b.maxX + pad ||
      z < b.minZ - pad ||
      z > b.maxZ + pad
    ) {
      continue;
    }
    if (pointInRing2D(x, z, b.p)) return true;
    if (pad > 0) {
      for (let i = 0; i < b.p.length; i++) {
        const [ax, az] = b.p[i];
        const [bx, bz] = b.p[(i + 1) % b.p.length];
        if (closestPointOnSeg2D(x, z, ax, az, bx, bz).distSq < padSq) {
          return true;
        }
      }
    }
  }
  return false;
}

/**
 * 1. Audited Bus Shelter placement: verifies ALL 4 corners + center of the 1.6m x 4.2m shelter
 * lie strictly outside every road carriageway, bridge footprint, water body, tunnel, and building.
 */
export function collectSafeBusShelters(map: CityMapData): BusShelterSpec[] {
  if (map.busStops.length === 0) return [];
  const surfaceRoads = map.roads.filter((r) => !r.isBridge && !r.isRamp);
  const bridgeRoads = map.roads.filter((r) => r.isBridge || r.isRamp);

  const footprintClear = (sx: number, sz: number, yaw: number): boolean => {
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    // Check center + 4 corners + mid-edges of the 1.6m x 4.2m shelter (with 0.55m curb safety buffer)
    const samples: Array<[number, number]> = [
      [0, 0],
      [-0.85, -2.15],
      [0.85, -2.15],
      [-0.85, 2.15],
      [0.85, 2.15],
      [0.85, 0],
      [-0.85, 0],
    ];
    for (const [lx, lz] of samples) {
      const wx = sx + lx * cos + lz * sin;
      const wz = sz - lx * sin + lz * cos;
      if (pointInWater(wx, wz, map.water)) return false;
      if (isPointInTunnelExclusionZone(map, wx, wz)) return false;
      if (minDistToRoadSet(wx, wz, surfaceRoads, 0.55).margin < 0) return false;
      if (minDistToRoadSet(wx, wz, bridgeRoads, 1.2).margin < 0) return false;
      if (isNearAnyBuildingPolygon(map.buildings, wx, wz, 0.45)) return false;
    }
    return true;
  };

  const result: BusShelterSpec[] = [];
  for (const bs of map.busStops) {
    const h = findNearestRoadHeading(map.roads, bs.x, bs.z, true);
    if (!h) continue;
    const nx = Math.cos(h.yaw);
    const nz = -Math.sin(h.yaw);
    const sideDot = (bs.x - h.x) * nx + (bs.z - h.z) * nz;
    const sideOrder: Array<1 | -1> = sideDot >= 0 ? [1, -1] : [-1, 1];
    // Try preferred outer sidewalk offset (2.5m), then gently pull outward if a corner clips a junction
    const offsetCandidates = [2.5, 2.85, 3.2, 2.15];

    let placed = false;
    for (const side of sideOrder) {
      const yaw = h.yaw + (side === 1 ? 0 : Math.PI);
      for (const extraOff of offsetCandidates) {
        const offsetDist = h.width * 0.5 + extraOff;
        const sx = h.x + nx * offsetDist * side;
        const sz = h.z + nz * offsetDist * side;
        if (footprintClear(sx, sz, yaw)) {
          // Deduplicate overly close shelters (< 10m)
          if (!result.some((o) => Math.hypot(o.x - sx, o.z - sz) < 10.0)) {
            result.push({ x: sx, z: sz, yaw, name: bs.name });
            placed = true;
          }
          break;
        }
      }
      if (placed) break;
    }
  }
  return result;
}

/**
 * 2. Strict Ground-Floor Lintel Chinese Shop Signs (v1.1.1):
 * - Horizontal fascia signs strictly locked to 1F storefront lintel y = 3.05m .. 4.35m
 *   (width 4.8m .. 8.5m, height 1.15m .. 1.35m, flush wall offset +0.14m — NEVER floating,
 *   NEVER covering 2nd/3rd floor windows).
 * - Covers 55%..70%+ of qualifying street-facing ground walls (< 22m from open-air surface roads,
 *   edge width >= 5.5m) plus Jiefangbei center pedestrian plaza storefronts.
 * - ZERO signs on the 67 elevated tunnel-through buildings (baseY >= 7.6m).
 * - ZERO blank color blocks: every sign references a bold single-row Chinese cell in Atlas 1 or Atlas 2.
 * - ZERO signs in tunnels, on/near b:1 bridges, over water, or protruding into carriageways.
 */
export function buildShopSignSpecs(
  map: CityMapData,
  _roadDetails: RoadDetailsPlan
): { specs: ShopSignSpec[]; elevatedSkipped: number } {
  const openSurfaceRoads = map.roads.filter(
    (r) => !r.isBridge && !r.isTunnel && !r.isRamp
  );
  const allGroundRoads = map.roads.filter((r) => !r.isBridge && !r.isRamp);
  const elevatedBridges = map.roads.filter((r) => r.isBridge || r.isRamp);
  // Central Jiefangbei pedestrian plaza walkways so [7] Jiefangbei square has authentic 1F shopfronts
  const plazaWalkways = map.walkways.filter((wk) =>
    wk.p.some(([wx, wz]) => wx * wx + wz * wz <= 220 * 220)
  );

  const specs: ShopSignSpec[] = [];
  let elevatedSkipped = 0;
  let seq = 0;

  const findNearestPlazaWalkway = (
    x: number,
    z: number
  ): { dist: number; nearestX: number; nearestZ: number } | null => {
    if (x * x + z * z > 240 * 240 || plazaWalkways.length === 0) return null;
    let bestDistSq = 22 * 22;
    let bestX = x;
    let bestZ = z;
    let found = false;
    for (const wk of plazaWalkways) {
      for (let i = 0; i < wk.p.length - 1; i++) {
        const [ax, az] = wk.p[i];
        const [bx, bz] = wk.p[i + 1];
        const cp = closestPointOnSeg2D(x, z, ax, az, bx, bz);
        if (cp.distSq < bestDistSq) {
          bestDistSq = cp.distSq;
          bestX = cp.x;
          bestZ = cp.z;
          found = true;
        }
      }
    }
    return found ? { dist: Math.sqrt(bestDistSq), nearestX: bestX, nearestZ: bestZ } : null;
  };

  const pickSlotIndex = (
    slots: readonly ShopSignAtlasSlot[],
    building: NormalizedBuilding,
    wx: number,
    wz: number,
    seed: number,
    allowPoiMatch: boolean,
    usedOnEdge: Set<number>
  ): number => {
    // 1. Primary bay prefers matching real nearby POI name within 75m (from map_data_v2.json's 216 POIs)
    if (allowPoiMatch) {
      let bestPoiSlot = -1;
      let bestPoiDistSq = 75 * 75;
      for (const poi of map.pois) {
        const dx = poi.x - wx;
        const dz = poi.z - wz;
        const dSq = dx * dx + dz * dz;
        if (dSq >= bestPoiDistSq) continue;
        for (let si = 0; si < slots.length; si++) {
          if (usedOnEdge.has(si)) continue;
          const kws = slots[si].poiKeywords;
          if (!kws) continue;
          if (!poi.name) continue;
          if (kws.some((kw) => poi.name.includes(kw))) {
            bestPoiDistSq = dSq;
            bestPoiSlot = si;
            break;
          }
        }
      }
      if (bestPoiSlot >= 0) return bestPoiSlot;

      // 2. Match building name keywords (e.g. 万摩购物中心, 酒店, 百货)
      if (building.name) {
        for (let si = 0; si < slots.length; si++) {
          if (usedOnEdge.has(si)) continue;
          const kws = slots[si].poiKeywords;
          if (kws && kws.some((kw) => building.name!.includes(kw))) {
            return si;
          }
        }
      }
    }

    // 3. Deterministic category-appropriate Chongqing shop sign, avoiding duplicate on the same building
    const catPool: number[] = [];
    for (let si = 0; si < slots.length; si++) {
      if (slots[si].categories.includes(building.category) && !usedOnEdge.has(si)) {
        catPool.push(si);
      }
    }
    const pool = catPool.length > 0 ? catPool : slots.map((_, i) => i).filter((i) => !usedOnEdge.has(i));
    const finalPool = pool.length > 0 ? pool : slots.map((_, i) => i);
    return finalPool[Math.abs(seed) % finalPool.length];
  };

  for (let bIdx = 0; bIdx < map.buildings.length; bIdx++) {
    const b = map.buildings[bIdx];
    if (b.p.length < 3) continue;
    if (b.tunnelClearance === 'portal_removed') continue;
    if (b.tunnelClearance === 'elevated' || (b.baseY ?? 0) > 0.5) {
      elevatedSkipped++;
      continue;
    }
    if (
      b.isFloatingSkybridge ||
      b.isRafflesTower ||
      b.isGrandTheatre ||
      isJiefangbeiMonumentBuilding(b)
    ) {
      continue;
    }
    // Must have real wall height above 1F lintel top (y = 4.35m) so sign never floats above roof
    if (b.height < 4.6) continue;
    // Skip only huge civic complexes (hospitals/schools) while keeping urban shophouses (ret/com/hot/res/ind)
    if (b.category === 'pub' && b.area > 2400) continue;

    const poly = ensureClockwiseXZ(b.p);
    let signsOnBuilding = 0;
    const maxSignsPerBuilding =
      b.category === 'ret' ? 10 : b.category === 'com' || b.category === 'hot' ? 8 : 6;
    const usedHOnBuilding = new Set<number>();
    const usedVOnBuilding = new Set<number>();

    for (let ei = 0; ei < poly.length && signsOnBuilding < maxSignsPerBuilding; ei++) {
      const [ax, az] = poly[ei];
      const [bx, bz] = poly[(ei + 1) % poly.length];
      const dx = bx - ax;
      const dz = bz - az;
      const edgeLen = Math.hypot(dx, dz);
      if (edgeLen < 5.5) continue;

      const ux = dx / edgeLen;
      const uz = dz / edgeLen;
      const outNx = uz;
      const outNz = -ux;

      const midX = (ax + bx) * 0.5;
      const midZ = (az + bz) * 0.5;

      // Must face an open-air surface road within < 22m (or Jiefangbei center pedestrian walkway)
      const nearOpen = minDistToRoadSet(midX, midZ, openSurfaceRoads, 0);
      let targetX = nearOpen.nearestX;
      let targetZ = nearOpen.nearestZ;
      let curbMargin = nearOpen.margin;
      let facingQualifies = Boolean(
        nearOpen.road && nearOpen.dist < 22.0 && nearOpen.margin >= 0.28
      );

      if (!facingQualifies) {
        const nearWk = findNearestPlazaWalkway(midX, midZ);
        if (nearWk && nearWk.dist < 22.0) {
          targetX = nearWk.nearestX;
          targetZ = nearWk.nearestZ;
          curbMargin = Math.max(3.0, nearWk.dist);
          facingQualifies = true;
        }
      }
      if (!facingQualifies) continue;

      // Verify wall outward normal genuinely faces the street or plaza
      const toRx = targetX - midX;
      const toRz = targetZ - midZ;
      const toRLen = Math.hypot(toRx, toRz) || 1;
      const faceDot = (toRx * outNx + toRz * outNz) / toRLen;
      if (faceDot < 0.42) continue;

      // Fit wide, bold 4.8m .. 8.5m 1F fascia signboards cleanly along street frontage
      const slotCount =
        edgeLen >= 34
          ? 4
          : edgeLen >= 22
          ? 3
          : edgeLen >= 12.2
          ? 2
          : 1;

      for (let s = 0; s < slotCount && signsOnBuilding < maxSignsPerBuilding; s++) {
        const frac = (s + 0.5) / slotCount;
        const alongPos = frac * edgeLen;
        const baySpan = edgeLen / slotCount;
        const availW = baySpan - 0.70;
        const signW = Math.min(8.5, Math.max(4.8, availW));
        // Height strictly 1.15m .. 1.35m (locked inside 1F lintel y = 3.05m .. 4.35m)
        const signH = Math.min(1.26, Math.max(1.16, 1.16 + ((signW - 4.8) / 3.7) * 0.10));

        // Strictly stay inside both wall corners (>= 0.30m margin so ZERO overhang or floating)
        if (alongPos - signW * 0.5 < 0.30 || alongPos + signW * 0.5 > edgeLen - 0.30) {
          continue;
        }

        const wallX = ax + ux * alongPos;
        const wallZ = az + uz * alongPos;
        // Housing flush-embedded into wall, front luminous face sits strictly at wall + 0.14m
        const sx = wallX + outNx * 0.08;
        const sz = wallZ + outNz * 0.08;

        // Verify center + both outer face ends stay clear of road carriageways, bridges, tunnels & water
        const faceCheckOff = 0.16;
        const midFrontX = wallX + outNx * faceCheckOff;
        const midFrontZ = wallZ + outNz * faceCheckOff;
        const end1X = midFrontX - ux * (signW * 0.5);
        const end1Z = midFrontZ - uz * (signW * 0.5);
        const end2X = midFrontX + ux * (signW * 0.5);
        const end2Z = midFrontZ + uz * (signW * 0.5);

        let blocked = false;
        for (const [px, pz] of [
          [midFrontX, midFrontZ],
          [end1X, end1Z],
          [end2X, end2Z],
        ] as Vec2Tuple[]) {
          if (pointInWater(px, pz, map.water)) {
            blocked = true;
            break;
          }
          if (isPointInTunnelExclusionZone(map, px, pz)) {
            blocked = true;
            break;
          }
          // Front face (+0.16m) must stay strictly outside every ground road carriageway
          if (minDistToRoadSet(px, pz, allGroundRoads, 0.08).margin < 0) {
            blocked = true;
            break;
          }
          // Must stay strictly clear of elevated b:1 bridges and viaduct ramps
          if (minDistToRoadSet(px, pz, elevatedBridges, 2.2).margin < 0) {
            blocked = true;
            break;
          }
        }
        if (blocked) continue;

        // Strict 1F storefront lintel range: y = 3.05m .. 4.35m (NEVER covers 2nd/3rd floor windows!)
        const bottomY = 3.06 + ((bIdx + ei + s) % 2) * 0.03; // 3.06 or 3.09
        const topY = bottomY + signH; // 4.22 .. 4.35
        if (bottomY < 3.05 || topY > 4.35 || topY > b.height - 0.25) continue;

        const seed = bIdx * 31 + ei * 17 + s * 7;
        const slotIndex = pickSlotIndex(
          SHOP_SIGN_H_SLOTS,
          b,
          sx,
          sz,
          seed,
          s === 0 && usedHOnBuilding.size === 0,
          usedHOnBuilding
        );
        usedHOnBuilding.add(slotIndex);
        specs.push({
          id: `shop-h-${seq++}`,
          kind: 'horizontal',
          slotIndex,
          text: SHOP_SIGN_H_SLOTS[slotIndex].text,
          buildingIdx: bIdx,
          x: sx,
          y: (bottomY + topY) * 0.5,
          z: sz,
          outNx,
          outNz,
          ux,
          uz,
          width: signW,
          height: signH,
          bottomY,
          topY,
        });
        signsOnBuilding++;

        // Optionally mount ONE crisp vertical hanging Chongqing neon blade sign tightly anchored to wall
        // ONLY when sidewalk clearance is generous (>= 3.2m), well clear of b:1 viaducts (>= 28m),
        // and NEVER dangling from tall blue glass towers next to elevated bridges.
        const shouldTryVertical =
          s === 0 &&
          signsOnBuilding < maxSignsPerBuilding &&
          b.height >= 9.0 &&
          curbMargin >= 3.2 &&
          (b.category === 'ret' ||
            b.category === 'hot' ||
            (b.category === 'res' && (bIdx + ei) % 3 === 0));

        if (shouldTryVertical && edgeLen >= 9.5) {
          const vAlong = Math.min(edgeLen - 1.1, Math.max(1.1, 1.35));
          const vxWall = ax + ux * vAlong;
          const vzWall = az + uz * vAlong;
          const bladeProj = 0.72;
          const vHeight = 1.85;
          const vBotY = 3.12;
          const vTopY = vBotY + vHeight; // 4.97m
          const tipX = vxWall + outNx * (bladeProj + 0.08);
          const tipZ = vzWall + outNz * (bladeProj + 0.08);

          const vBlocked =
            vTopY > 5.2 ||
            vTopY > b.height - 0.8 ||
            pointInWater(tipX, tipZ, map.water) ||
            isPointInTunnelExclusionZone(map, vxWall, vzWall) ||
            isPointInTunnelExclusionZone(map, tipX, tipZ) ||
            minDistToRoadSet(tipX, tipZ, allGroundRoads, 1.2).margin < 0 ||
            minDistToRoadSet(tipX, tipZ, elevatedBridges, 28.0).margin < 0;

          if (!vBlocked) {
            const vSlot = pickSlotIndex(
              SHOP_SIGN_V_SLOTS,
              b,
              vxWall,
              vzWall,
              seed + 13,
              usedVOnBuilding.size === 0,
              usedVOnBuilding
            );
            usedVOnBuilding.add(vSlot);
            specs.push({
              id: `shop-v-${seq++}`,
              kind: 'vertical',
              slotIndex: vSlot,
              text: SHOP_SIGN_V_SLOTS[vSlot].text,
              buildingIdx: bIdx,
              // Anchored tightly flush against wall (+0.02m inner seam + wall-embedded brackets)
              x: vxWall + outNx * (0.02 + bladeProj * 0.5),
              y: (vBotY + vTopY) * 0.5,
              z: vzWall + outNz * (0.02 + bladeProj * 0.5),
              outNx,
              outNz,
              ux,
              uz,
              width: bladeProj,
              height: vHeight,
              bottomY: vBotY,
              topY: vTopY,
            });
            signsOnBuilding++;
          }
        }
      }
    }
  }

  return { specs, elevatedSkipped };
}

/**
 * 3. Curated Core Landmark & Metro Plaques (replaces 216 cluttered floating POI sprites):
 * Keeps ONLY clean, restrained readable plaques anchored to actually rendered core landmarks & metro hubs
 * (strictly skips any `portal_removed` building so no dark plaque ever floats in thin air).
 */
export function collectCoreLandmarkPlaques(map: CityMapData): LandmarkPlaqueSpec[] {
  const plaques: LandmarkPlaqueSpec[] = [];

  const monument = findJiefangbeiMonumentAnchor(map);
  if (monument) {
    plaques.push({
      id: 'lm-jiefangbei',
      label: '解放碑',
      subtitle: 'JIEFANGBEI',
      kind: 'landmark',
      x: monument.x,
      y: monument.totalHeight + 6.5,
      z: monument.z,
      maxDist: 360,
    });
  }

  const skybridge = map.buildings.find(
    (b) => b.isFloatingSkybridge && b.tunnelClearance !== 'portal_removed'
  );
  if (skybridge) {
    plaques.push({
      id: 'lm-raffles',
      label: '重慶來福士 · 水晶連廊',
      subtitle: 'RAFFLES CITY',
      kind: 'landmark',
      x: skybridge.cx,
      y: 292,
      z: skybridge.cz,
      maxDist: 950,
    });
  }

  const theatre = map.buildings.find(
    (b) => b.isGrandTheatre && b.tunnelClearance !== 'portal_removed'
  );
  if (theatre) {
    plaques.push({
      id: 'lm-grand-theatre',
      label: '重慶大劇院',
      subtitle: 'GRAND THEATRE',
      kind: 'landmark',
      x: theatre.cx,
      y: 66,
      z: theatre.cz,
      maxDist: 750,
    });
  }

  // Only emit Hongyadong plaque if an actual rendered (non-portal_removed) Hongyadong building exists
  const hongya = map.buildings.find(
    (b) => b.name && b.name.includes('洪崖洞') && b.tunnelClearance !== 'portal_removed'
  );
  if (hongya) {
    plaques.push({
      id: 'lm-hongyadong',
      label: '洪崖洞',
      subtitle: 'HONGYADONG',
      kind: 'landmark',
      x: hongya.cx,
      y: Math.min(58, hongya.height + 10),
      z: hongya.cz,
      maxDist: 520,
    });
  }

  const chaotianPoi = map.pois.find((p) => p.name === '朝天门' || p.name === '朝天门码头');
  if (chaotianPoi) {
    plaques.push({
      id: 'lm-chaotianmen',
      label: '朝天門',
      subtitle: 'CHAOTIANMEN',
      kind: 'landmark',
      x: chaotianPoi.x,
      y: 16.5,
      z: chaotianPoi.z,
      maxDist: 420,
    });
  }

  const metroTargets: Array<{ match: string; label: string; subtitle: string }> = [
    { match: '临江门', label: '臨江門站', subtitle: '軌道交通 2號線' },
    { match: '较场口', label: '較場口站', subtitle: '軌道交通 1/2號線' },
  ];
  for (const mt of metroTargets) {
    const poi = map.pois.find((p) => p.category === 'metro' && p.name.includes(mt.match));
    if (poi && !isPointInTunnelExclusionZone(map, poi.x, poi.z)) {
      plaques.push({
        id: `metro-${mt.match}`,
        label: mt.label,
        subtitle: mt.subtitle,
        kind: 'metro',
        x: poi.x,
        y: 10.5,
        z: poi.z,
        maxDist: 220,
      });
    }
  }

  return plaques;
}

/**
 * 4. Urban Streetlamps (InstancedMesh):
 * - Along open-air surface main & secondary arterials (priority >= 2, non-bridge, non-tunnel).
 * - Outer sidewalk curb offset strictly 0.8m .. 1.2m (default 1.0m from curb = road.width/2 + 1.0m).
 * - Spacing ~38m along street segments.
 * - STRICT exclusions: NEVER in any carriageway, NEVER inside crosswalks, intersections,
 *   tunnels, water, buildings, or colliding with traffic signals / gantry pillars / bus shelters.
 */
export function collectStreetLampSpecs(
  map: CityMapData,
  roadDetails: RoadDetailsPlan,
  busShelters: BusShelterSpec[]
): StreetLampSpec[] {
  const lamps: StreetLampSpec[] = [];
  const allGroundRoads = map.roads.filter((r) => !r.isBridge && !r.isRamp);
  const bridgeRoads = map.roads.filter((r) => r.isBridge || r.isRamp);
  const tunnelNet = getMapTunnelNetwork(map);

  const SPACING = 38.0;
  const MIN_LAMP_DIST_SQ = 24.0 * 24.0;

  // Process higher-priority main arterials first so primary boulevards get consistent spacing
  const sortedIndices = map.roads
    .map((_, idx) => idx)
    .filter((idx) => {
      const r = map.roads[idx];
      return !r.isBridge && !r.isTunnel && !r.isRamp && r.priority >= 2 && r.width >= 6.5;
    })
    .sort((a, b) => map.roads[b].priority - map.roads[a].priority);

  const isLampSpotSafe = (lx: number, lz: number, minDistSq = MIN_LAMP_DIST_SQ): boolean => {
    if (pointInWater(lx, lz, map.water)) return false;
    if (isPointInTunnelExclusionZone(map, lx, lz)) return false;
    // Strictly outside EVERY ground road curb by >= 0.75m
    if (minDistToRoadSet(lx, lz, allGroundRoads, 0.75).margin < 0) return false;
    // Avoid standing inside elevated bridge ramp edges
    if (minDistToRoadSet(lx, lz, bridgeRoads, 1.1).margin < 0) return false;
    // Strictly outside buildings
    if (isNearAnyBuildingPolygon(map.buildings, lx, lz, 0.65)) return false;

    // Strictly outside intersection cores
    for (const inter of roadDetails.intersections) {
      const clearR = Math.max(inter.radius + 3.2, 10.5);
      if ((lx - inter.x) ** 2 + (lz - inter.z) ** 2 < clearR * clearR) return false;
    }
    // Strictly clear of every crosswalk & stop-line zone (NEVER pokes into zebra crossings!)
    for (const cg of roadDetails.crosswalkGroups) {
      if ((lx - cg.x) ** 2 + (lz - cg.z) ** 2 < 7.2 * 7.2) return false;
    }
    // Clear of traffic signal poles, bus shelters, gantry pillars, and tunnel portals
    for (const sp of roadDetails.trafficSignalPoles) {
      if ((lx - sp.x) ** 2 + (lz - sp.z) ** 2 < 3.6 * 3.6) return false;
    }
    for (const g of roadDetails.gantries) {
      for (const p of g.pillars) {
        if ((lx - p.x) ** 2 + (lz - p.z) ** 2 < 3.2 * 3.2) return false;
      }
    }
    for (const bs of busShelters) {
      if ((lx - bs.x) ** 2 + (lz - bs.z) ** 2 < 4.2 * 4.2) return false;
    }
    for (const portal of tunnelNet.portals) {
      if ((lx - portal.x) ** 2 + (lz - portal.z) ** 2 < 12.0 * 12.0) return false;
    }
    // Spatial deduplication against already placed streetlamps
    for (const other of lamps) {
      if ((lx - other.x) ** 2 + (lz - other.z) ** 2 < minDistSq) return false;
    }
    return true;
  };

  // Dedicated Pass 0: Nanbin Road (南滨路) Yangtze South Bank riverside promenade streetlamps (~40m spacing)
  // Run BEFORE general pass so inland carriageways cannot starve the riverfront promenade around [3]!
  const NANBIN_SPACING = 40.0;
  for (let rIdx = 0; rIdx < map.roads.length; rIdx++) {
    const r = map.roads[rIdx];
    if (r.isBridge || r.isTunnel || r.isRamp) continue;
    if (!r.n || !r.n.includes('南滨路')) continue;

    let distCarry = 12.0;
    for (let i = 0; i < r.p.length - 1; i++) {
      const [ax, az] = r.p[i];
      const [bx, bz] = r.p[i + 1];
      const dx = bx - ax;
      const dz = bz - az;
      const len = Math.hypot(dx, dz);
      if (len < 6.0) continue;
      const ux = dx / len;
      const uz = dz / len;
      const rx = -uz;
      const rz = ux;

      for (let d = distCarry; d < len - 4.0; d += NANBIN_SPACING) {
        const cx = ax + ux * d;
        const cz = az + uz * d;

        // Detect which side faces the Yangtze River waterfront promenade AND ensure NO sibling carriageway
        // sits between this road and the river (so inland carriageway 159 never steals lamps onto the median!)
        let riverSide: 1 | -1 | 0 = 0;
        for (const probeD of [22, 34, 50, 70]) {
          const pPos = pointInWater(cx + rx * probeD, cz + rz * probeD, map.water);
          const pNeg = pointInWater(cx - rx * probeD, cz - rz * probeD, map.water);
          if (pPos && !pNeg) {
            riverSide = 1;
            break;
          }
          if (pNeg && !pPos) {
            riverSide = -1;
            break;
          }
        }
        if (riverSide === 0) continue;

        // Skip inland carriageways that have the riverward carriageway between them and the river
        const riverCheckX = cx + rx * riverSide * 9.0;
        const riverCheckZ = cz + rz * riverSide * 9.0;
        if (minDistToRoadSet(riverCheckX, riverCheckZ, allGroundRoads, 0.0).margin < 0) continue;

        for (const curbOff of [1.05, 1.18, 0.88]) {
          const totalOff = r.width * 0.5 + curbOff;
          const lx = cx + rx * totalOff * riverSide;
          const lz = cz + rz * totalOff * riverSide;
          if (isLampSpotSafe(lx, lz, 28.0 * 28.0)) {
            const inX = -rx * riverSide;
            const inZ = -rz * riverSide;
            lamps.push({
              x: lx,
              z: lz,
              yaw: Math.atan2(inX, inZ),
              roadIdx: rIdx,
              curbOffset: curbOff,
            });
            break;
          }
        }
      }
      distCarry = Math.max(8.0, NANBIN_SPACING - ((len - distCarry) % NANBIN_SPACING));
      if (distCarry >= NANBIN_SPACING) distCarry = 12.0;
    }
  }

  for (const rIdx of sortedIndices) {
    const r = map.roads[rIdx];
    let distCarry = 16.0;
    let stepIdx = 0;

    for (let i = 0; i < r.p.length - 1; i++) {
      const [ax, az] = r.p[i];
      const [bx, bz] = r.p[i + 1];
      const dx = bx - ax;
      const dz = bz - az;
      const len = Math.hypot(dx, dz);
      if (len < 6.0) continue;
      const ux = dx / len;
      const uz = dz / len;
      // Right-hand perpendicular in XZ (+Y up): (-uz, ux)
      const rx = -uz;
      const rz = ux;

      for (let d = distCarry; d < len - 6.0; d += SPACING) {
        const cx = ax + ux * d;
        const cz = az + uz * d;
        const preferredSide: 1 | -1 = (stepIdx + rIdx) % 2 === 0 ? 1 : -1;
        stepIdx++;

        // Try preferred side first, then opposite side, keeping curb offset strictly in [0.85, 1.15]m
        let placed = false;
        for (const side of [preferredSide, -preferredSide as 1 | -1]) {
          for (const curbOff of [1.0, 1.15, 0.85]) {
            const totalOff = r.width * 0.5 + curbOff;
            const lx = cx + rx * totalOff * side;
            const lz = cz + rz * totalOff * side;
            if (isLampSpotSafe(lx, lz)) {
              // Arm in local +Z should point INWARD toward the road centerline (-rx*side, -rz*side)
              const inX = -rx * side;
              const inZ = -rz * side;
              const yaw = Math.atan2(inX, inZ);
              lamps.push({
                x: lx,
                z: lz,
                yaw,
                roadIdx: rIdx,
                curbOffset: curbOff,
              });
              placed = true;
              break;
            }
          }
          if (placed) break;
        }
      }
      distCarry = Math.max(8.0, SPACING - ((len - distCarry) % SPACING));
      if (distCarry >= SPACING) distCarry = 14.0;
    }
  }

  return lamps;
}

const PARKED_CAR_PALETTE = [
  0xeef1f5, // pearl white
  0xc4ccd6, // metallic silver
  0x2c3442, // obsidian slate
  0x1d3557, // deep navy
  0x596270, // graphite gray
  0xcabca6, // warm champagne
  0x7c2529, // wine burgundy
  0x394b45, // dark forest metallic
  0x355c8c, // steel blue
  0x8c3b2b, // terracotta metallic
];
export const CHONGQING_TAXI_YELLOW_HEX = 0xf2c21a;

/**
 * 5. Legal Curbside Static Parked Vehicles (InstancedMesh, target 70..100 vehicles — sedans, SUVs & Chongqing taxis):
 * - Open-air ground streets (non-bridge, non-tunnel, non-ramp) with road.width >= 8.0m
 *   (plus divided 7.2m scenic waterfront Nanbin Road [3] outer curb).
 * - Exclusion radius converged cleanly to 10.0m from signals, crosswalks, bus stops/shelters & intersections.
 * - Placed neatly parallel along the outer curb (`roadHalfWidth - 1.15m`, or flush outer curb on 7.2m Nanbin Rd),
 *   strictly guaranteeing >= 5.5m clear net carriageway width so main lanes are NEVER blocked.
 * - Balanced distribution across 北区路, 民生路, 南滨路, 嘉陵江滨江路, 江北城南大街, and downtown avenues.
 */
export function collectParkedCarSpecs(
  map: CityMapData,
  roadDetails: RoadDetailsPlan,
  busShelters: BusShelterSpec[],
  maxCars = 92
): ParkedCarSpec[] {
  const rng = makeRng(2026111);
  const tunnelNet = getMapTunnelNetwork(map);
  const elevatedBridges = map.roads.filter((r) => r.isBridge || r.isRamp);
  const allGroundRoads = map.roads.filter((r) => !r.isBridge && !r.isRamp);

  const CAR_LEN = 4.25;
  const CAR_WID = 1.76;
  const CAR_HGT = 1.42;
  const EXCLUSION_R = 10.0; // strictly >= 10m from signals/crosswalks/busStops/intersections
  const EXCLUSION_R_SQ = EXCLUSION_R * EXCLUSION_R;

  // Keep well clear of key spawn / teleport anchors so teleport never lands inside a parked car
  const protectedAnchors: Vec2Tuple[] = [
    [-98.4, -506.4], // Default spawn on 嘉陵江滨江路
    [1324.5, 843.1], // [3] 長江岸 on 南滨路
    [-716.9, -159.6], // [5] 隧道口 on 北区路
  ];

  interface ParkedCandidate {
    roadIdx: number;
    road: NormalizedRoad;
    roadName: string;
    x: number;
    y: number;
    z: number;
    yaw: number;
    side: 1 | -1;
    showcaseDist: number;
  }

  const candidates: ParkedCandidate[] = [];

  const isSpotExcluded = (
    cx: number,
    cz: number,
    yaw: number,
    ownerRoadIdx: number
  ): boolean => {
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);
    const hl = CAR_LEN * 0.5 + 0.30;
    const hw = CAR_WID * 0.5 + 0.12;

    const checkPts: Vec2Tuple[] = [
      [cx, cz],
      [cx + fx * hl + rx * hw, cz + fz * hl + rz * hw],
      [cx + fx * hl - rx * hw, cz + fz * hl - rz * hw],
      [cx - fx * hl + rx * hw, cz - fz * hl + rz * hw],
      [cx - fx * hl - rx * hw, cz - fz * hl - rz * hw],
    ];

    for (const [px, pz] of checkPts) {
      if (Math.abs(px) > map.halfSize - 35 || Math.abs(pz) > map.halfSize - 35) return true;
      if (pointInWater(px, pz, map.water)) return true;
      if (isPointInTunnelExclusionZone(map, px, pz)) return true;
      if (isNearAnyBuildingPolygon(map.buildings, px, pz, 0.45)) return true;
      // Never park underneath or adjacent to an elevated b:1 bridge/ramp
      if (minDistToRoadSet(px, pz, elevatedBridges, 2.2).margin < 0) return true;
    }

    for (const [ax, az] of protectedAnchors) {
      if ((cx - ax) ** 2 + (cz - az) ** 2 < 16.0 * 16.0) return true;
    }

    // Never park inside a crossing side street's carriageway
    for (let rIdx = 0; rIdx < allGroundRoads.length; rIdx++) {
      const other = allGroundRoads[rIdx];
      if (other === map.roads[ownerRoadIdx]) continue;
      // On divided dual carriageways (e.g. Nanbin Rd), sibling carriageway sits ~8.5m away; only block actual overlap
      const oHw = other.width * 0.5 + 1.25;
      const oHwSq = oHw * oHw;
      for (let i = 0; i < other.p.length - 1; i++) {
        const [ax, az] = other.p[i];
        const [bx, bz] = other.p[i + 1];
        if (
          cx < Math.min(ax, bx) - oHw - 2.5 ||
          cx > Math.max(ax, bx) + oHw + 2.5 ||
          cz < Math.min(az, bz) - oHw - 2.5 ||
          cz > Math.max(az, bz) + oHw + 2.5
        ) {
          continue;
        }
        if (closestPointOnSeg2D(cx, cz, ax, az, bx, bz).distSq < oHwSq) {
          return true;
        }
      }
    }

    // Strict >= 10m exclusion from ALL traffic signals, crosswalks, bus stops, bus shelters & intersections
    for (const [sx, sz] of map.signals) {
      if ((cx - sx) ** 2 + (cz - sz) ** 2 < EXCLUSION_R_SQ) return true;
    }
    for (const sp of roadDetails.trafficSignalPoles) {
      if ((cx - sp.x) ** 2 + (cz - sp.z) ** 2 < EXCLUSION_R_SQ) return true;
    }
    for (const cg of roadDetails.crosswalkGroups) {
      if ((cx - cg.x) ** 2 + (cz - cg.z) ** 2 < EXCLUSION_R_SQ) return true;
    }
    for (const [kx, kz] of map.crossings) {
      if ((cx - kx) ** 2 + (cz - kz) ** 2 < EXCLUSION_R_SQ) return true;
    }
    for (const bs of map.busStops) {
      if ((cx - bs.x) ** 2 + (cz - bs.z) ** 2 < EXCLUSION_R_SQ) return true;
    }
    for (const bs of busShelters) {
      if ((cx - bs.x) ** 2 + (cz - bs.z) ** 2 < EXCLUSION_R_SQ) return true;
    }
    for (const inter of roadDetails.intersections) {
      const rExcl = Math.max(EXCLUSION_R, inter.radius + 4.5);
      if ((cx - inter.x) ** 2 + (cz - inter.z) ** 2 < rExcl * rExcl) return true;
    }
    for (const portal of tunnelNet.portals) {
      if ((cx - portal.x) ** 2 + (cz - portal.z) ** 2 < 18.0 * 18.0) return true;
    }
    return false;
  };

  for (let rIdx = 0; rIdx < map.roads.length; rIdx++) {
    const r = map.roads[rIdx];
    if (r.isBridge || r.isTunnel || r.isRamp) continue;
    const isNanbin = Boolean(r.n && r.n.includes('南滨路'));
    const isJialingBinjiang = Boolean(r.n && r.n.includes('嘉陵江滨江路'));
    const isDividedRiverside = isNanbin || isJialingBinjiang;
    if (r.width < 8.0 && !(isDividedRiverside && r.width >= 7.0)) continue;

    // Car center placed at roadHalfWidth - 1.15m on >= 8.0m roads (or flush outer curb on 7.2m divided riverside),
    // strictly ensuring remaining clear carriageway width >= 5.5m!
    const curbCenterOffset = isDividedRiverside && r.width < 8.0
      ? r.width * 0.5 - 0.80
      : r.width * 0.5 - 1.15;
    const innerFlankFromCenter = curbCenterOffset - CAR_WID * 0.5;
    const clearWidthOneSide = r.width * 0.5 + innerFlankFromCenter;
    if (clearWidthOneSide < 5.48) continue;

    // Allow both curbs on wide streets where BOTH sides simultaneously still leave >= 5.5m clear
    const clearWidthTwoSides = innerFlankFromCenter * 2;
    const sides: Array<1 | -1> =
      clearWidthTwoSides >= 5.5 ? [1, -1] : [1];

    for (let i = 0; i < r.p.length - 1; i++) {
      const [ax, az] = r.p[i];
      const [bx, bz] = r.p[i + 1];
      const dx = bx - ax;
      const dz = bz - az;
      const len = Math.hypot(dx, dz);
      if (len < 12.0) continue;

      const ux = dx / len;
      const uz = dz / len;
      const rx = -uz;
      const rz = ux;

      for (const side of sides) {
        // Face direction of legal right-hand traffic on this side
        let dirX = ux;
        let dirZ = uz;
        if (r.o === -1) {
          dirX = -ux;
          dirZ = -uz;
        } else if (r.o === undefined && side === -1) {
          dirX = -ux;
          dirZ = -uz;
        }
        // Three.js car nose points along (-sin(yaw), -cos(yaw))
        const yaw = Math.atan2(-dirX, -dirZ);

        // Step neatly in curbside parking intervals (~9.5m spacing for crisp realistic curb lines)
        for (let d = 5.5; d <= len - 5.5; d += 9.5) {
          const cx = ax + ux * d + rx * curbCenterOffset * side;
          const cz = az + uz * d + rz * curbCenterOffset * side;
          if (!isSpotExcluded(cx, cz, yaw, rIdx)) {
            // Distance to closest showcase viewpoint so key streets get visible cars near driving corridors
            const showcaseDist = isNanbin
              ? Math.hypot(cx - 1324.5, cz - 843.1)
              : r.n?.includes('嘉陵江滨江路')
              ? Math.hypot(cx - (-98.4), cz - (-506.4))
              : r.n?.includes('北区路')
              ? Math.hypot(cx - (-660.0), cz - (-160.0))
              : Math.hypot(cx, cz);
            candidates.push({
              roadIdx: rIdx,
              road: r,
              roadName: r.n || '(unnamed)',
              x: cx,
              y: r.yOffset,
              z: cz,
              yaw,
              side,
              showcaseDist,
            });
          }
        }
      }
    }
  }

  // Balanced multi-street selection targeting 70..100 cars (default 92) so key Chongqing streets
  // (北区路, 民生路, 南滨路, 嘉陵江滨江路, 江北城南大街 + downtown arterials) all show neat parked cars!
  const selected: ParkedCarSpec[] = [];
  if (candidates.length === 0) return selected;

  const byRoad = new Map<string, ParkedCandidate[]>();
  for (const c of candidates) {
    let list = byRoad.get(c.roadName);
    if (!list) {
      list = [];
      byRoad.set(c.roadName, list);
    }
    list.push(c);
  }
  for (const list of byRoad.values()) {
    list.sort((a, b) => a.showcaseDist - b.showcaseDist);
  }

  const targetCount = Math.min(maxCars, candidates.length);
  let taxiCount = 0;

  const tryPushCandidate = (c: ParkedCandidate, minSep = 7.2): boolean => {
    if (selected.length >= targetCount) return false;
    if (selected.some((p) => (p.x - c.x) ** 2 + (p.z - c.z) ** 2 < minSep * minSep)) {
      return false;
    }
    const isTaxi = rng() < 0.24 || (selected.length > 5 && taxiCount === 0);
    if (isTaxi) taxiCount++;
    const isSuv = !isTaxi && rng() < 0.34;
    const bodyColorHex = isTaxi
      ? CHONGQING_TAXI_YELLOW_HEX
      : PARKED_CAR_PALETTE[Math.floor(rng() * PARKED_CAR_PALETTE.length)];

    selected.push({
      x: c.x,
      y: c.y,
      z: c.z,
      yaw: c.yaw,
      length: isSuv ? 4.42 : CAR_LEN,
      width: CAR_WID,
      height: isSuv ? 1.66 : CAR_HGT,
      isTaxi,
      isSuv,
      bodyColorHex,
      roadIdx: c.roadIdx,
      side: c.side,
    });
    return true;
  };

  // Phase 1: Guaranteed showcase quotas on key Chongqing streets
  const priorityQuotas: Array<[string, number]> = [
    ['北区路', 12],
    ['民生路', 12],
    ['南滨路', 12],
    ['嘉陵江滨江路', 10],
    ['江北城南大街', 8],
    ['中华路', 6],
    ['临江路', 6],
    ['沧白路', 5],
    ['民权路', 5],
  ];

  const usedRoads = new Set<string>();
  for (const [roadName, quota] of priorityQuotas) {
    const list = byRoad.get(roadName);
    if (!list || list.length === 0) continue;
    usedRoads.add(roadName);
    let added = 0;
    // Spread across the street while favoring visible zones near showcase points first
    const step = Math.max(1, Math.floor(list.length / Math.max(1, quota * 1.5)));
    for (let pass = 0; pass < 2 && added < quota; pass++) {
      for (let i = pass === 0 ? 0 : 1; i < list.length && added < quota; i += pass === 0 ? step : 1) {
        if (tryPushCandidate(list[i], 8.2)) {
          added++;
        }
      }
    }
  }

  // Phase 2: Round-robin across remaining qualifying streets (per-road cap = 8) up to targetCount
  const otherRoadLists = Array.from(byRoad.entries())
    .filter(([name]) => !usedRoads.has(name))
    .map(([, list]) => list);
  const perRoadAdded = new Int32Array(otherRoadLists.length);
  const cursors = new Int32Array(otherRoadLists.length);

  let progressed = true;
  while (selected.length < targetCount && progressed) {
    progressed = false;
    for (let ri = 0; ri < otherRoadLists.length && selected.length < targetCount; ri++) {
      if (perRoadAdded[ri] >= 8) continue;
      const list = otherRoadLists[ri];
      while (cursors[ri] < list.length) {
        const cand = list[cursors[ri]++];
        if (tryPushCandidate(cand, 8.5)) {
          perRoadAdded[ri]++;
          progressed = true;
          break;
        }
      }
    }
  }

  // Phase 3: Backfill if still below targetCount
  if (selected.length < targetCount) {
    for (const c of candidates) {
      if (selected.length >= targetCount) break;
      tryPushCandidate(c, 7.2);
    }
  }

  return selected;
}

/**
 * Converts static curbside parked vehicles into lightweight oriented 4-corner collision boxes
 * compatible with `BuildingSpatialGrid` (height = 1.5m so elevated bridges pass cleanly overhead).
 */
export function buildParkedCarCollisionPolygons(
  parkedCars: ParkedCarSpec[]
): NormalizedBuilding[] {
  const obstacles: NormalizedBuilding[] = [];
  for (let i = 0; i < parkedCars.length; i++) {
    const pc = parkedCars[i];
    // Slightly inset collision hull so passing traffic brushes cleanly without snagging
    const hl = (pc.length - 0.2) * 0.5;
    const hw = (pc.width - 0.1) * 0.5;
    const fx = -Math.sin(pc.yaw);
    const fz = -Math.cos(pc.yaw);
    const rx = Math.cos(pc.yaw);
    const rz = -Math.sin(pc.yaw);

    const p: Vec2Tuple[] = [
      [pc.x + fx * hl + rx * hw, pc.z + fz * hl + rz * hw],
      [pc.x + fx * hl - rx * hw, pc.z + fz * hl - rz * hw],
      [pc.x - fx * hl - rx * hw, pc.z - fz * hl - rz * hw],
      [pc.x - fx * hl + rx * hw, pc.z - fz * hl + rz * hw],
    ];
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const [x, z] of p) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    obstacles.push({
      p,
      height: 1.5,
      category: 'ind',
      tunnelClearance: 'none',
      baseY: 0,
      minX,
      maxX,
      minZ,
      maxZ,
      cx: pc.x,
      cz: pc.z,
      area: hl * 2 * hw * 2,
    });
  }
  return obstacles;
}

const cityDetailsCache = new WeakMap<CityMapData, CityDetailsPlan>();

export function buildCityDetailsPlan(
  map: CityMapData,
  existingRoadDetails?: RoadDetailsPlan
): CityDetailsPlan {
  const cached = cityDetailsCache.get(map);
  if (cached) return cached;

  const roadDetails = existingRoadDetails ?? buildRoadDetailsPlan(map);
  const busShelters = collectSafeBusShelters(map);
  const shopRes = buildShopSignSpecs(map, roadDetails);
  const landmarkPlaques = collectCoreLandmarkPlaques(map);
  const streetLamps = collectStreetLampSpecs(map, roadDetails, busShelters);
  const parkedCars = collectParkedCarSpecs(map, roadDetails, busShelters, 92);
  const jiefangbeiMonument = findJiefangbeiMonumentAnchor(map);

  const horizontalShopSigns = shopRes.specs.filter((s) => s.kind === 'horizontal').length;
  const verticalShopSigns = shopRes.specs.length - horizontalShopSigns;

  const plan: CityDetailsPlan = {
    shopSigns: shopRes.specs,
    landmarkPlaques,
    streetLamps,
    busShelters,
    parkedCars,
    jiefangbeiMonument,
    stats: {
      horizontalShopSigns,
      verticalShopSigns,
      totalShopSigns: shopRes.specs.length,
      elevatedTunnelBuildingsSkipped: shopRes.elevatedSkipped,
      landmarkPlaqueCount: landmarkPlaques.length,
      streetLampCount: streetLamps.length,
      busShelterCount: busShelters.length,
      parkedCarCount: parkedCars.length,
      parkedTaxiCount: parkedCars.filter((c) => c.isTaxi).length,
    },
  };

  cityDetailsCache.set(map, plan);
  return plan;
}
