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

export interface ParkingBaySpec {
  x: number;
  y: number;
  z: number;
  /** Three.js yaw aligning local -Z along the street traffic direction */
  yaw: number;
  /** White painted bay box width (2.1m) */
  width: number;
  /** White painted bay box length (5.2m) */
  length: number;
  roadIdx: number;
  side: 1 | -1;
  groupId: number;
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
  groupId?: number;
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
  parkingBays: ParkingBaySpec[];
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
    parkingBayCount: number;
    parkingGroupCount: number;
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
 * 2. Strict Ground-Floor Commercial Lintel Chinese Shop Signs (v1.1.2):
 * - Horizontal fascia signs strictly locked to 1F commercial lintel y = 3.05m .. 4.15m
 *   (width 4.8m .. 8.5m AND strictly <= wallLength - 0.80m, >= 0.40m inset from both wall corners,
 *   height 1.02m .. 1.08m, flush wall offset +0.14m — ZERO corner overhang, NEVER floating).
 * - Excludes pure residential side-alley facades (e.g. 江家巷 unnamed residential apartments) so
 *   signs never appear pasted over residential windows.
 * - Prioritizes and fills commercial 1F blank lintels along 青年路右側 ([7] 解放碑附近), 八一路, 五四路,
 *   and 北區路臨江門洞口周邊 (including large commercial podiums/malls up to 28m frontage depth).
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

  const KEY_COMMERCIAL_STREETS = [
    '青年路',
    '八一路',
    '五四路',
    '北区路',
    '邹容路',
    '民权路',
    '民族路',
    '民生路',
    '中华路',
    '临江路',
    '新华路',
    '和平路',
    '解放东路',
    '沧白路',
    '嘉陵江滨江路',
    '南滨路',
    '江北城南大街',
  ];
  const HIGHLIGHT_CORRIDORS = ['青年路', '八一路', '五四路', '北区路', '邹容路', '民权路', '民族路', '民生路'];
  const COMMERCIAL_NAME_RE =
    /广场|廣場|购物|購物|商场|商場|百货|百貨|商业|商業|大厦|大廈|中心|文化城|酒店|宾馆|賓館|商城|时代|時代|大都会|英利|万摩|萬摩|国贸|國貿/;

  const isKeyCommercialRoad = (r: NormalizedRoad | null): boolean =>
    Boolean(r?.n && KEY_COMMERCIAL_STREETS.some((kw) => r.n.includes(kw)));
  const isHighlightCorridor = (r: NormalizedRoad | null): boolean =>
    Boolean(r?.n && HIGHLIGHT_CORRIDORS.some((kw) => r.n.includes(kw)));
  const isResidentialAlley = (r: NormalizedRoad | null): boolean => {
    if (!r) return true;
    if (isKeyCommercialRoad(r)) return false;
    if (r.n && /[巷弄]|胡同|小区|小區/.test(r.n)) return true;
    return r.priority <= 2;
  };
  const hasCommercialBuildingName = (b: NormalizedBuilding): boolean =>
    Boolean(b.name && COMMERCIAL_NAME_RE.test(b.name));
  const namedAlleyRoads = openSurfaceRoads.filter(
    (r) => !isKeyCommercialRoad(r) && Boolean(r.n && /[巷弄]|胡同|小区|小區/.test(r.n))
  );

  const specs: ShopSignSpec[] = [];
  let elevatedSkipped = 0;
  let seq = 0;

  const findNearestPlazaWalkway = (
    x: number,
    z: number
  ): { dist: number; nearestX: number; nearestZ: number } | null => {
    if (x * x + z * z > 240 * 240 || plazaWalkways.length === 0) return null;
    let bestDistSq = 25 * 25;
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
    // Must have real wall height above 1F lintel top (y = 4.15m) so sign never floats above roof
    if (b.height < 4.6) continue;
    // Skip only huge civic complexes (hospitals/schools) while keeping commercial podiums & arterials
    if (b.category === 'pub' && b.area > 2400) continue;

    const isComBuilding =
      b.category === 'ret' ||
      b.category === 'com' ||
      b.category === 'hot' ||
      hasCommercialBuildingName(b);
    const isUnnamedRes = b.category === 'res' && !hasCommercialBuildingName(b);

    const poly = ensureClockwiseXZ(b.p);
    let signsOnBuilding = 0;
    // Scale building sign cap with footprint area so giant commercial podiums (e.g. 重庆时代广场 95m Youth Rd wall,
    // 重庆大都会广场 Bayi Rd) never exhaust their quota on a side street before lighting up their main frontage!
    const maxSignsPerBuilding =
      b.area >= 4000
        ? 28
        : b.area >= 2000
        ? 18
        : b.category === 'ret'
        ? 12
        : b.category === 'com' || b.category === 'hot'
        ? 10
        : 6;
    const usedHOnBuilding = new Set<number>();
    const usedVOnBuilding = new Set<number>();

    // Pre-score edges so walls facing 青年路/八一路/五四路/北區路/解放碑商業街 are populated FIRST!
    interface EdgeInfo {
      ei: number;
      ax: number;
      az: number;
      bx: number;
      bz: number;
      edgeLen: number;
      ux: number;
      uz: number;
      outNx: number;
      outNz: number;
      nearRoad: NormalizedRoad | null;
      nearDist: number;
      curbMargin: number;
      isPlazaFacing: boolean;
      sortRank: number;
    }
    const candidateEdges: EdgeInfo[] = [];

    for (let ei = 0; ei < poly.length; ei++) {
      const [ax, az] = poly[ei];
      const [bx, bz] = poly[(ei + 1) % poly.length];
      const dx = bx - ax;
      const dz = bz - az;
      const edgeLen = Math.hypot(dx, dz);
      // Strictly require edgeLen >= 5.65m so signW >= 4.80m still satisfies signW <= edgeLen - 0.80m!
      if (edgeLen < 5.65) continue;

      const ux = dx / edgeLen;
      const uz = dz / edgeLen;
      const outNx = uz;
      const outNz = -ux;
      const midX = (ax + bx) * 0.5;
      const midZ = (az + bz) * 0.5;

      const nearOpen = minDistToRoadSet(midX, midZ, openSurfaceRoads, 0);
      let targetX = nearOpen.nearestX;
      let targetZ = nearOpen.nearestZ;
      let curbMargin = nearOpen.margin;
      let isPlazaFacing = false;

      // Highlight commercial corridors (青年路/八一路/五四路/北区路/民权路/民族路/民生路) allow up to 28.5m
      // frontage setback on commercial buildings so malls like 时代广场/英利/凯悦/b196/b19 never stay blank
      const nearLinjiangPortal = Math.hypot(midX - -716.9, midZ - -159.6) < 165;
      const maxRoadDist =
        (isComBuilding || nearLinjiangPortal) && isHighlightCorridor(nearOpen.road)
          ? 28.5
          : 22.0;

      let facingQualifies = Boolean(
        nearOpen.road && nearOpen.dist < maxRoadDist && nearOpen.margin >= 0.28
      );

      if (!facingQualifies) {
        const nearWk = findNearestPlazaWalkway(midX, midZ);
        if (nearWk && nearWk.dist < 24.0) {
          targetX = nearWk.nearestX;
          targetZ = nearWk.nearestZ;
          curbMargin = Math.max(3.0, nearWk.dist);
          facingQualifies = true;
          isPlazaFacing = true;
        }
      }
      if (!facingQualifies) continue;

      // Verify wall outward normal genuinely faces the street or plaza
      const toRx = targetX - midX;
      const toRz = targetZ - midZ;
      const toRLen = Math.hypot(toRx, toRz) || 1;
      const faceDot = (toRx * outNx + toRz * outNz) / toRLen;
      if (faceDot < 0.42) continue;

      // PURE RESIDENTIAL ALLEY EXCLUSION (v1.1.2):
      // Never paste commercial shop signs onto unnamed residential apartment windows facing side alleys
      // or setback residential towers bordering named lanes (such as 江家巷 b29/b379); allow 1F commercial
      // bottom-shop (底商) lintel signs on unnamed `res` ONLY when directly fronting a major commercial
      // avenue/corridor or Jiefangbei plaza!
      if (isUnnamedRes && !isPlazaFacing) {
        if (isResidentialAlley(nearOpen.road)) continue;
        if (
          namedAlleyRoads.length > 0 &&
          (minDistToRoadSet(midX, midZ, namedAlleyRoads, 0).dist < 24.0 ||
            minDistToRoadSet(b.cx, b.cz, namedAlleyRoads, 0).dist < 24.0)
        ) {
          continue;
        }
      }

      const sortRank = isHighlightCorridor(nearOpen.road)
        ? 0
        : isPlazaFacing
        ? 1
        : isKeyCommercialRoad(nearOpen.road)
        ? 2
        : 3;

      candidateEdges.push({
        ei,
        ax,
        az,
        bx,
        bz,
        edgeLen,
        ux,
        uz,
        outNx,
        outNz,
        nearRoad: nearOpen.road,
        nearDist: nearOpen.dist,
        curbMargin,
        isPlazaFacing,
        sortRank,
      });
    }

    candidateEdges.sort((a, bEdge) => a.sortRank - bEdge.sortRank || bEdge.edgeLen - a.edgeLen);

    for (const edge of candidateEdges) {
      if (signsOnBuilding >= maxSignsPerBuilding) break;
      const { ei, ax, az, edgeLen, ux, uz, outNx, outNz, curbMargin } = edge;

      // Fit bold 4.8m .. 8.5m 1F commercial lintel signboards along street frontage (scaling up to 9 bays on 95m walls!)
      const maxSlotsByLen = Math.max(1, Math.floor((edgeLen - 0.1) / 5.7));
      const desiredSlots =
        edgeLen >= 34
          ? Math.min(9, Math.max(4, Math.floor(edgeLen / 9.8)))
          : edgeLen >= 22
          ? 3
          : edgeLen >= 12.2
          ? 2
          : 1;
      const slotCount = Math.min(desiredSlots, maxSlotsByLen);

      const usedHOnEdge = new Set<number>();

      for (let s = 0; s < slotCount && signsOnBuilding < maxSignsPerBuilding; s++) {
        const frac = (s + 0.5) / slotCount;
        const alongPos = frac * edgeLen;
        const baySpan = edgeLen / slotCount;
        // STRICT ZERO-OVERHANG CAP: signW <= wallLength - 0.80m (and <= baySpan - 0.85m, keeping >= 0.42m corner inset!)
        const maxAllowedW = Math.min(baySpan - 0.85, edgeLen - 0.85);
        if (maxAllowedW < 4.8) continue;
        const signW = Math.min(8.5, Math.max(4.8, maxAllowedW));

        // Double-check strict >= 0.40m corner clearance on BOTH wall ends so ZERO corner overhang is possible
        if (
          signW > edgeLen - 0.80 + 1e-6 ||
          alongPos - signW * 0.5 < 0.40 ||
          alongPos + signW * 0.5 > edgeLen - 0.40
        ) {
          continue;
        }

        // Strict 1F commercial lintel band: y = 3.05m .. 4.15m (height 1.02m .. 1.08m, NEVER covering 2F windows!)
        const signH = Math.min(1.08, Math.max(1.02, 1.02 + ((signW - 4.8) / 3.7) * 0.06));
        const bottomY = 3.05 + ((bIdx + ei + s) % 2) * 0.02; // 3.05 or 3.07
        const topY = bottomY + signH; // 4.07 .. 4.15
        if (bottomY < 3.05 || topY > 4.15 + 1e-6 || topY > b.height - 0.25) continue;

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

        const seed = bIdx * 31 + ei * 17 + s * 7;
        const usedSet =
          usedHOnBuilding.size < SHOP_SIGN_H_SLOTS.length ? usedHOnBuilding : usedHOnEdge;
        const slotIndex = pickSlotIndex(
          SHOP_SIGN_H_SLOTS,
          b,
          sx,
          sz,
          seed,
          s === 0 && usedHOnBuilding.size === 0,
          usedSet
        );
        usedHOnBuilding.add(slotIndex);
        usedHOnEdge.add(slotIndex);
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

        // Optionally mount ONE crisp vertical hanging Chongqing neon blade sign ONLY on genuine
        // commercial/hotel buildings (NEVER on unnamed residential buildings) with generous sidewalk clearance.
        const shouldTryVertical =
          s === 0 &&
          signsOnBuilding < maxSignsPerBuilding &&
          b.height >= 9.0 &&
          curbMargin >= 3.2 &&
          isComBuilding &&
          (b.category === 'ret' || b.category === 'hot' || (b.category === 'com' && (bIdx + ei) % 2 === 0));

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

  // Dedicated Pass 0: Nanbin Road (南滨路) Yangtze South Bank riverside promenade streetlamps (~38m spacing).
  // Sub-pass 0 (riverfront promenade outer curb, e.g. R313) runs FIRST so the entire 1.4km riverside walkway
  // is continuously illuminated every ~38m; sub-pass 1 (inland outer curb, e.g. R159/R512) staggers ~19m on
  // the opposite outer sidewalk without starving the riverfront promenade!
  const NANBIN_SPACING = 38.0;
  const nanbinRiverLamps: Vec2Tuple[] = [];
  const nanbinInlandLamps: Vec2Tuple[] = [];
  for (const subPass of [0, 1] as const) {
    for (let rIdx = 0; rIdx < map.roads.length; rIdx++) {
      const r = map.roads[rIdx];
      if (r.isBridge || r.isTunnel || r.isRamp) continue;
      if (!r.n || !r.n.includes('南滨路')) continue;

      let distCarry = subPass === 0 ? 10.0 : 29.0;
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

        if (len < distCarry) {
          distCarry -= len;
          continue;
        }
        let lastD = -1;
        for (let d = distCarry; d < len - 3.5; d += NANBIN_SPACING) {
          lastD = d;
          const cx = ax + ux * d;
          const cz = az + uz * d;

          // Detect which side faces the Yangtze River waterfront promenade (probing up to 180m across riverside parks!)
          let riverSide: 1 | -1 | 0 = 0;
          for (const probeD of [20, 34, 50, 70, 95, 125, 160, 180]) {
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

          // Check whether a sibling carriageway sits between this road and the river:
          // - Riverward carriageway (R313): handled in subPass 0 on riverSide (promenade outer curb!)
          // - Inland carriageway (R159 / R512): handled in subPass 1 on -riverSide (inland outer curb, NEVER median!)
          const riverCheckX = cx + rx * riverSide * 9.0;
          const riverCheckZ = cz + rz * riverSide * 9.0;
          const hasRiverwardSibling =
            minDistToRoadSet(riverCheckX, riverCheckZ, allGroundRoads, 0.0).margin < 0;
          if (subPass === 0 && hasRiverwardSibling) continue;
          if (subPass === 1 && !hasRiverwardSibling) continue;

          const mountSide: 1 | -1 = hasRiverwardSibling ? (-riverSide as 1 | -1) : riverSide;
          const sameSideList = subPass === 0 ? nanbinRiverLamps : nanbinInlandLamps;
          const sameSideSepSq = 30.0 * 30.0;
          // Cross-boulevard minimum 14m keeps staggered opposite-side lamps crisp without mutual blocking
          const crossSepSq = 14.0 * 14.0;

          for (const curbOff of [1.0, 1.15, 0.86]) {
            const totalOff = r.width * 0.5 + curbOff;
            const lx = cx + rx * totalOff * mountSide;
            const lz = cz + rz * totalOff * mountSide;
            if (
              sameSideList.every(([ox, oz]) => (lx - ox) ** 2 + (lz - oz) ** 2 >= sameSideSepSq) &&
              isLampSpotSafe(lx, lz, crossSepSq)
            ) {
              const inX = -rx * mountSide;
              const inZ = -rz * mountSide;
              lamps.push({
                x: lx,
                z: lz,
                yaw: Math.atan2(inX, inZ),
                roadIdx: rIdx,
                curbOffset: curbOff,
              });
              sameSideList.push([lx, lz]);
              break;
            }
          }
        }
        distCarry =
          lastD >= 0 ? Math.max(4.0, NANBIN_SPACING - (len - lastD)) : Math.max(4.0, distCarry - len);
      }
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

export const PARKING_BAY_WIDTH = 2.1;
export const PARKING_BAY_LENGTH = 5.2;
const PARKING_BAY_PITCH = 5.32; // contiguous 5.2m painted bays sharing a crisp 0.12m divider line

/**
 * 5. Legal Curbside White Parking Bays (2.1m x 5.2m) & Rows of 2..4 Parked Vehicles (v1.1.2):
 * - Covers ground roads with road.width >= 9.0m plus outer-curb-pocket streets
 *   (青年路 / 五四路 / 八一路周邊、北區路、南濱路、嘉陵江濱江路、江北城南大街).
 * - Strictly excludes ALL ground white lane guidance arrows (↑/↰/↱), crosswalks, stop lines,
 *   bus stops/shelters (>= 10.5m), signals (>= 10.5m), intersection corners (>= 10.5m),
 *   streetlamps, tunnel portals, bridges, buildings, and water.
 * - Generates neat contiguous rows of 2..4 cars per legal stretch (target ~100..112 cars total,
 *   strictly within 80..120), each vehicle completely centered inside its 2.1m x 5.2m white bay box,
 *   leaving >= 5.5m net drivable carriageway width at all times.
 */
export function collectCurbsideParkingPlan(
  map: CityMapData,
  roadDetails: RoadDetailsPlan,
  busShelters: BusShelterSpec[],
  streetLamps: StreetLampSpec[] = [],
  maxCars = 108
): { parkingBays: ParkingBaySpec[]; parkedCars: ParkedCarSpec[]; groupCount: number } {
  const rng = makeRng(2026112);
  const tunnelNet = getMapTunnelNetwork(map);
  const elevatedBridges = map.roads.filter((r) => r.isBridge || r.isRamp);
  const allGroundRoads = map.roads.filter((r) => !r.isBridge && !r.isRamp);

  // Pre-flatten all stop lines across every crosswalk group for fast exclusion checks
  const allStopLines: Array<{ x: number; z: number }> = [];
  for (const cg of roadDetails.crosswalkGroups) {
    for (const sl of cg.stopLines) {
      allStopLines.push({ x: sl.x, z: sl.z });
    }
  }

  const CAR_LEN = 4.25;
  const CAR_WID = 1.76;
  const CAR_HGT = 1.42;
  const EXCLUSION_R = 10.5; // strictly exceeds both 8m bus-stop & 10m intersection/signal/crosswalk rules
  const EXCLUSION_R_SQ = EXCLUSION_R * EXCLUSION_R;

  // Keep well clear of key spawn / teleport anchors so teleport never lands inside a parked car
  const protectedAnchors: Vec2Tuple[] = [
    [-98.4, -506.4], // Default spawn on 嘉陵江滨江路
    [1324.5, 843.1], // [3] 長江岸 on 南滨路
    [-716.9, -159.6], // [5] 隧道口 on 北区路
    [-4.1, -0.1], // [7] 解放碑 center monument
  ];

  interface BaySlotCandidate {
    roadIdx: number;
    roadName: string;
    roadWidth: number;
    x: number;
    y: number;
    z: number;
    yaw: number;
    side: 1 | -1;
    canParkBothSides: boolean;
    showcaseDist: number;
  }

  interface BayGroupCandidate {
    roadIdx: number;
    roadName: string;
    roadWidth: number;
    side: 1 | -1;
    canParkBothSides: boolean;
    slots: BaySlotCandidate[];
    cx: number;
    cz: number;
    showcaseDist: number;
  }

  const isBaySpotExcluded = (
    cx: number,
    cz: number,
    yaw: number,
    ownerRoadIdx: number
  ): boolean => {
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);
    const bayHl = PARKING_BAY_LENGTH * 0.5 + 0.15;
    const bayHw = PARKING_BAY_WIDTH * 0.5 + 0.08;

    const cornerPts: Vec2Tuple[] = [
      [cx + fx * bayHl + rx * bayHw, cz + fz * bayHl + rz * bayHw],
      [cx + fx * bayHl - rx * bayHw, cz + fz * bayHl - rz * bayHw],
      [cx - fx * bayHl + rx * bayHw, cz - fz * bayHl + rz * bayHw],
      [cx - fx * bayHl - rx * bayHw, cz - fz * bayHl - rz * bayHw],
    ];
    const checkPts: Vec2Tuple[] = [[cx, cz], ...cornerPts];

    for (const [px, pz] of checkPts) {
      if (Math.abs(px) > map.halfSize - 35 || Math.abs(pz) > map.halfSize - 35) return true;
      if (pointInWater(px, pz, map.water)) return true;
      if (isPointInTunnelExclusionZone(map, px, pz)) return true;
      if (isNearAnyBuildingPolygon(map.buildings, px, pz, 0.48)) return true;
      // Never park underneath or adjacent to an elevated b:1 bridge/ramp
      if (minDistToRoadSet(px, pz, elevatedBridges, 2.2).margin < 0) return true;
    }

    for (const [ax, az] of protectedAnchors) {
      if ((cx - ax) ** 2 + (cz - az) ** 2 < 18.0 * 18.0) return true;
    }

    // Never overlap a crossing or sibling carriageway (e.g. Nanbin Rd median side rejected automatically!)
    for (let rIdx = 0; rIdx < allGroundRoads.length; rIdx++) {
      const other = allGroundRoads[rIdx];
      if (other === map.roads[ownerRoadIdx]) continue;
      const oHw = other.width * 0.5 + 1.35;
      const oHwSq = oHw * oHw;
      for (let i = 0; i < other.p.length - 1; i++) {
        const [ax, az] = other.p[i];
        const [bx, bz] = other.p[i + 1];
        if (
          cx < Math.min(ax, bx) - oHw - 3.0 ||
          cx > Math.max(ax, bx) + oHw + 3.0 ||
          cz < Math.min(az, bz) - oHw - 3.0 ||
          cz > Math.max(az, bz) + oHw + 3.0
        ) {
          continue;
        }
        for (const [px, pz] of checkPts) {
          if (closestPointOnSeg2D(px, pz, ax, az, bx, bz).distSq < oHwSq) {
            return true;
          }
        }
      }
    }

    // STRICT EXCLUSION #1: ZERO overlap or close adjacency to ANY ground white lane arrow (↑/↰/↱)
    for (const arrow of roadDetails.laneArrows) {
      const dx = cx - arrow.x;
      const dz = cz - arrow.z;
      const dSq = dx * dx + dz * dz;
      if (dSq > 11.0 * 11.0) continue;
      if (dSq < 5.0 * 5.0) return true;
      const along = dx * arrow.dirX + dz * arrow.dirZ;
      const lat = Math.abs(dx * -arrow.dirZ + dz * arrow.dirX);
      if (Math.abs(along) < 7.2 && lat < 3.1) return true;
      // Also check all 4 corners of the 2.1m x 5.2m white bay against arrow bounding envelope
      for (const [px, pz] of cornerPts) {
        const cdx = px - arrow.x;
        const cdz = pz - arrow.z;
        const cAlong = cdx * arrow.dirX + cdz * arrow.dirZ;
        const cLat = Math.abs(cdx * -arrow.dirZ + cdz * arrow.dirX);
        if (Math.abs(cAlong) < 4.4 && cLat < 1.95) return true;
      }
    }

    // STRICT EXCLUSION #2: Stop lines, crosswalks, traffic signals, bus stops/shelters, intersections
    for (const sl of allStopLines) {
      if ((cx - sl.x) ** 2 + (cz - sl.z) ** 2 < 8.5 * 8.5) return true;
    }
    for (const [sx, sz] of map.signals) {
      if ((cx - sx) ** 2 + (cz - sz) ** 2 < EXCLUSION_R_SQ) return true;
    }
    for (const sp of roadDetails.trafficSignalPoles) {
      if ((cx - sp.x) ** 2 + (cz - sp.z) ** 2 < EXCLUSION_R_SQ) return true;
    }
    for (const cg of roadDetails.crosswalkGroups) {
      if ((cx - cg.x) ** 2 + (cz - cg.z) ** 2 < 11.0 * 11.0) return true;
    }
    for (const [kx, kz] of map.crossings) {
      if ((cx - kx) ** 2 + (cz - kz) ** 2 < 11.0 * 11.0) return true;
    }
    for (const bs of map.busStops) {
      if ((cx - bs.x) ** 2 + (cz - bs.z) ** 2 < EXCLUSION_R_SQ) return true;
    }
    for (const bs of busShelters) {
      if ((cx - bs.x) ** 2 + (cz - bs.z) ** 2 < EXCLUSION_R_SQ) return true;
    }
    for (const inter of roadDetails.intersections) {
      const rExcl = Math.max(EXCLUSION_R, inter.radius + 5.0);
      if ((cx - inter.x) ** 2 + (cz - inter.z) ** 2 < rExcl * rExcl) return true;
    }
    for (const portal of tunnelNet.portals) {
      if ((cx - portal.x) ** 2 + (cz - portal.z) ** 2 < 18.0 * 18.0) return true;
    }
    // Keep clear of streetlamp masts so parked doors / bay paint never clip a pole
    for (const lp of streetLamps) {
      const dSq = (cx - lp.x) ** 2 + (cz - lp.z) ** 2;
      if (dSq > 4.2 * 4.2) continue;
      if (dSq < 2.2 * 2.2) return true;
      for (const [px, pz] of cornerPts) {
        if ((px - lp.x) ** 2 + (pz - lp.z) ** 2 < 0.95 * 0.95) return true;
      }
    }

    return false;
  };

  // Helper: sample point and unit tangent at arc-length `s` along a road polyline
  const samplePolylineAt = (
    pts: Vec2Tuple[],
    cumLen: number[],
    s: number
  ): { x: number; z: number; ux: number; uz: number } => {
    const clamped = Math.max(0, Math.min(cumLen[cumLen.length - 1], s));
    let segIdx = 0;
    while (segIdx < cumLen.length - 2 && cumLen[segIdx + 1] < clamped) {
      segIdx++;
    }
    const segStart = cumLen[segIdx];
    const segLen = Math.max(1e-6, cumLen[segIdx + 1] - segStart);
    const t = Math.max(0, Math.min(1, (clamped - segStart) / segLen));
    const [ax, az] = pts[segIdx];
    const [bx, bz] = pts[segIdx + 1];
    return {
      x: ax + (bx - ax) * t,
      z: az + (bz - az) * t,
      ux: (bx - ax) / segLen,
      uz: (bz - az) / segLen,
    };
  };

  const isCurbPocketStreet = (name: string | undefined): boolean => {
    if (!name) return false;
    return (
      name.includes('南滨路') ||
      name.includes('嘉陵江滨江路') ||
      name.includes('北区路') ||
      name.includes('青年路') ||
      name.includes('五四路') ||
      name.includes('八一路') ||
      name.includes('邹容路')
    );
  };

  const groupCandidates: BayGroupCandidate[] = [];

  for (let rIdx = 0; rIdx < map.roads.length; rIdx++) {
    const r = map.roads[rIdx];
    if (r.isBridge || r.isTunnel || r.isRamp) continue;
    const curbPocket = isCurbPocketStreet(r.n);
    if (r.width < 9.0 && !(curbPocket && r.width >= 7.0)) continue;

    // On >= 9.0m streets, white 2.1m bay sits flush inside the curb (`halfWidth - 1.09m`).
    // On 7.0..8.9m outer-curb-pocket streets (Nanbin Rd, Jialing Binjiang, Beiqu Rd, Qingnian/Bayi/Wusi),
    // white bay sits in a recessed outer curb lay-by pocket (`halfWidth - 0.42m`), guaranteeing >= 5.70m clear lane!
    const curbCenterOffset =
      r.width >= 9.0 ? r.width * 0.5 - PARKING_BAY_WIDTH * 0.5 - 0.04 : r.width * 0.5 - 0.42;
    const innerCarFlank = curbCenterOffset - CAR_WID * 0.5;
    const clearWidthOneSide = r.width * 0.5 + innerCarFlank;
    if (clearWidthOneSide < 5.55) continue;

    const clearWidthTwoSides = innerCarFlank * 2;
    const canParkBothSides = clearWidthTwoSides >= 5.8;

    // Build cumulative arc lengths along full road polyline
    const cumLen: number[] = [0];
    for (let i = 0; i < r.p.length - 1; i++) {
      cumLen.push(cumLen[i] + Math.hypot(r.p[i + 1][0] - r.p[i][0], r.p[i + 1][1] - r.p[i][1]));
    }
    const totalLen = cumLen[cumLen.length - 1];
    if (totalLen < PARKING_BAY_PITCH * 2 + 12.0) continue;

    // Evaluate both outer sides; non-wide roads enforce opposing-side spacing during group selection
    const sides: Array<1 | -1> = [1, -1];
    for (const side of sides) {
      let currentRun: BaySlotCandidate[] = [];

      const flushRunIntoGroups = () => {
        if (currentRun.length < 2) {
          currentRun = [];
          return;
        }
        let cursor = 0;
        while (currentRun.length - cursor >= 2) {
          const rem = currentRun.length - cursor;
          let take: number;
          if (rem <= 4) {
            take = rem;
          } else if (rem === 5) {
            take = 3; // leave 2 (after 0 gap -> skip to avoid 1-car remainder) -> actually take 3, next rem=0 with gap
          } else {
            // Alternate 3 and 4 cars per neat curbside parking stretch
            take = (groupCandidates.length + rIdx + cursor) % 2 === 0 ? 4 : 3;
            if (rem - take === 1) take = 3;
          }
          const slice = currentRun.slice(cursor, cursor + take);
          if (slice.length >= 2) {
            let sumX = 0;
            let sumZ = 0;
            let minShowcase = Infinity;
            for (const s of slice) {
              sumX += s.x;
              sumZ += s.z;
              if (s.showcaseDist < minShowcase) minShowcase = s.showcaseDist;
            }
            groupCandidates.push({
              roadIdx: rIdx,
              roadName: r.n || '(unnamed)',
              roadWidth: r.width,
              side,
              canParkBothSides,
              slots: slice,
              cx: sumX / slice.length,
              cz: sumZ / slice.length,
              showcaseDist: minShowcase,
            });
          }
          // Leave a realistic ~2-bay (~10.6m) curb breather gap between consecutive groups on the same street
          cursor += take + 2;
        }
        currentRun = [];
      };

      for (let s = 7.0; s <= totalLen - 7.0; s += PARKING_BAY_PITCH) {
        const pt = samplePolylineAt(r.p, cumLen, s);
        const ptPrev = samplePolylineAt(r.p, cumLen, s - PARKING_BAY_LENGTH * 0.5);
        const ptNext = samplePolylineAt(r.p, cumLen, s + PARKING_BAY_LENGTH * 0.5);
        // Require straight or gently curved curb so white bays align cleanly without bending
        const curveDot = ptPrev.ux * ptNext.ux + ptPrev.uz * ptNext.uz;
        if (curveDot < 0.985) {
          flushRunIntoGroups();
          continue;
        }

        const rx = -pt.uz;
        const rz = pt.ux;
        const cx = pt.x + rx * curbCenterOffset * side;
        const cz = pt.z + rz * curbCenterOffset * side;

        // Face legal right-hand traffic direction along this curb
        let dirX = pt.ux;
        let dirZ = pt.uz;
        if (r.o === -1) {
          dirX = -pt.ux;
          dirZ = -pt.uz;
        } else if (r.o === undefined && side === -1) {
          dirX = -pt.ux;
          dirZ = -pt.uz;
        }
        const yaw = Math.atan2(-dirX, -dirZ);

        if (isBaySpotExcluded(cx, cz, yaw, rIdx)) {
          flushRunIntoGroups();
          continue;
        }

        const isNanbin = Boolean(r.n && r.n.includes('南滨路'));
        const isJialing = Boolean(r.n && r.n.includes('嘉陵江滨江路'));
        const isBeiqu = Boolean(r.n && r.n.includes('北区路'));
        const showcaseDist = isNanbin
          ? Math.hypot(cx - 1324.5, cz - 843.1)
          : isJialing
          ? Math.hypot(cx - -98.4, cz - -506.4)
          : isBeiqu
          ? Math.hypot(cx - -660.0, cz - -160.0)
          : Math.hypot(cx, cz);

        currentRun.push({
          roadIdx: rIdx,
          roadName: r.n || '(unnamed)',
          roadWidth: r.width,
          x: cx,
          y: r.yOffset,
          z: cz,
          yaw,
          side,
          canParkBothSides,
          showcaseDist,
        });
      }
      flushRunIntoGroups();
    }
  }

  const parkingBays: ParkingBaySpec[] = [];
  const parkedCars: ParkedCarSpec[] = [];
  if (groupCandidates.length === 0) {
    return { parkingBays, parkedCars, groupCount: 0 };
  }

  const byRoad = new Map<string, BayGroupCandidate[]>();
  for (const g of groupCandidates) {
    let list = byRoad.get(g.roadName);
    if (!list) {
      list = [];
      byRoad.set(g.roadName, list);
    }
    list.push(g);
  }
  for (const list of byRoad.values()) {
    list.sort((a, b) => a.showcaseDist - b.showcaseDist);
  }

  let groupIdCounter = 0;
  let taxiCount = 0;

  const tryAddGroup = (g: BayGroupCandidate, minInterGroupDist = 14.0): boolean => {
    const remainingBudget = maxCars - parkedCars.length;
    if (remainingBudget < 2) return false;
    // Trim group slightly if right near budget ceiling, keeping strictly 2..4 cars per group!
    const useSlots =
      g.slots.length <= remainingBudget ? g.slots : g.slots.slice(0, remainingBudget);
    if (useSlots.length < 2) return false;

    // Verify zero overlap with any already-selected bay, and prevent opposing-side pinching on roads < 10.5m
    const minDistSq = minInterGroupDist * minInterGroupDist;
    for (const slot of useSlots) {
      for (const existing of parkingBays) {
        const dSq = (slot.x - existing.x) ** 2 + (slot.z - existing.z) ** 2;
        if (dSq < 6.2 * 6.2) return false;
        if (existing.roadIdx === slot.roadIdx) {
          if (existing.side !== slot.side && !slot.canParkBothSides) {
            const pinchR = slot.roadWidth + 4.0;
            if (dSq < pinchR * pinchR) return false;
          } else if (existing.side === slot.side && dSq < minDistSq) {
            return false;
          }
        }
      }
    }

    const gid = groupIdCounter++;
    for (const slot of useSlots) {
      parkingBays.push({
        x: slot.x,
        y: slot.y,
        z: slot.z,
        yaw: slot.yaw,
        width: PARKING_BAY_WIDTH,
        length: PARKING_BAY_LENGTH,
        roadIdx: slot.roadIdx,
        side: slot.side,
        groupId: gid,
      });

      const isTaxi = rng() < 0.24 || (parkedCars.length > 5 && taxiCount === 0);
      if (isTaxi) taxiCount++;
      const isSuv = !isTaxi && rng() < 0.34;
      const bodyColorHex = isTaxi
        ? CHONGQING_TAXI_YELLOW_HEX
        : PARKED_CAR_PALETTE[Math.floor(rng() * PARKED_CAR_PALETTE.length)];

      parkedCars.push({
        x: slot.x,
        y: slot.y,
        z: slot.z,
        yaw: slot.yaw,
        length: isSuv ? 4.42 : CAR_LEN,
        width: CAR_WID,
        height: isSuv ? 1.66 : CAR_HGT,
        isTaxi,
        isSuv,
        bodyColorHex,
        roadIdx: slot.roadIdx,
        side: slot.side,
        groupId: gid,
      });
    }
    return true;
  };

  // Phase 1: Guaranteed showcase group quotas on requested Chongqing corridors:
  // 青年路 / 五四路 / 八一路周邊 (含鄒容路/民權路/民族路/民生路/中華路/臨江路)、北區路、南濱路、嘉陵江濱江路、江北城南大街
  const priorityRoadCarQuotas: Array<[string, number]> = [
    ['青年路', 8],
    ['五四路', 8],
    ['八一路', 10],
    ['邹容路', 7],
    ['北区路', 14],
    ['南滨路', 14],
    ['嘉陵江滨江路', 12],
    ['江北城南大街', 8],
    ['民生路', 10],
    ['民权路', 7],
    ['民族路', 7],
    ['中华路', 6],
    ['临江路', 6],
    ['新华路', 6],
    ['和平路', 6],
  ];

  const usedRoads = new Set<string>();
  for (const [roadName, carQuota] of priorityRoadCarQuotas) {
    const list = byRoad.get(roadName);
    if (!list || list.length === 0) continue;
    usedRoads.add(roadName);
    let addedCars = 0;
    // Spread groups neatly along the corridor while prioritizing showcase zones first
    const step = Math.max(1, Math.floor(list.length / Math.max(1, Math.ceil(carQuota / 3) * 1.4)));
    for (let pass = 0; pass < 2 && addedCars < carQuota && parkedCars.length < maxCars; pass++) {
      for (
        let i = pass === 0 ? 0 : 1;
        i < list.length && addedCars < carQuota && parkedCars.length < maxCars;
        i += pass === 0 ? step : 1
      ) {
        const before = parkedCars.length;
        if (tryAddGroup(list[i], 14.0)) {
          addedCars += parkedCars.length - before;
        }
      }
    }
  }

  // Phase 2: Round-robin across remaining eligible wide streets until reaching target ~104..108 cars
  const otherLists = Array.from(byRoad.entries())
    .filter(([name]) => !usedRoads.has(name))
    .map(([, list]) => list);
  const perRoadCars = new Int32Array(otherLists.length);
  const cursors = new Int32Array(otherLists.length);

  let progressed = true;
  while (parkedCars.length < maxCars - 1 && progressed) {
    progressed = false;
    for (let ri = 0; ri < otherLists.length && parkedCars.length < maxCars - 1; ri++) {
      if (perRoadCars[ri] >= 8) continue;
      const list = otherLists[ri];
      while (cursors[ri] < list.length) {
        const cand = list[cursors[ri]++];
        const before = parkedCars.length;
        if (tryAddGroup(cand, 16.0)) {
          perRoadCars[ri] += parkedCars.length - before;
          progressed = true;
          break;
        }
      }
    }
  }

  // Phase 3: Backfill with any remaining valid priority groups if below 96 cars
  if (parkedCars.length < Math.min(maxCars - 1, 96)) {
    for (const g of groupCandidates) {
      if (parkedCars.length >= maxCars - 1) break;
      tryAddGroup(g, 11.0);
    }
  }

  return {
    parkingBays,
    parkedCars,
    groupCount: groupIdCounter,
  };
}

/** Backwards-compatible helper returning only the parked car specs array. */
export function collectParkedCarSpecs(
  map: CityMapData,
  roadDetails: RoadDetailsPlan,
  busShelters: BusShelterSpec[],
  maxCars = 108,
  streetLamps: StreetLampSpec[] = []
): ParkedCarSpec[] {
  return collectCurbsideParkingPlan(map, roadDetails, busShelters, streetLamps, maxCars).parkedCars;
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
  const parkingRes = collectCurbsideParkingPlan(map, roadDetails, busShelters, streetLamps, 108);
  const jiefangbeiMonument = findJiefangbeiMonumentAnchor(map);

  const horizontalShopSigns = shopRes.specs.filter((s) => s.kind === 'horizontal').length;
  const verticalShopSigns = shopRes.specs.length - horizontalShopSigns;

  const plan: CityDetailsPlan = {
    shopSigns: shopRes.specs,
    landmarkPlaques,
    streetLamps,
    busShelters,
    parkingBays: parkingRes.parkingBays,
    parkedCars: parkingRes.parkedCars,
    jiefangbeiMonument,
    stats: {
      horizontalShopSigns,
      verticalShopSigns,
      totalShopSigns: shopRes.specs.length,
      elevatedTunnelBuildingsSkipped: shopRes.elevatedSkipped,
      landmarkPlaqueCount: landmarkPlaques.length,
      streetLampCount: streetLamps.length,
      busShelterCount: busShelters.length,
      parkingBayCount: parkingRes.parkingBays.length,
      parkingGroupCount: parkingRes.groupCount,
      parkedCarCount: parkingRes.parkedCars.length,
      parkedTaxiCount: parkingRes.parkedCars.filter((c) => c.isTaxi).length,
    },
  };

  cityDetailsCache.set(map, plan);
  return plan;
}
