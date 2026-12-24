export type RoadType =
  | 'motorway'
  | 'trunk'
  | 'primary'
  | 'secondary'
  | 'tertiary'
  | 'unclassified'
  | 'residential'
  | 'living_street'
  | string;

export type Vec2Tuple = [number, number];

export type BuildingCategory = 'com' | 'ret' | 'hot' | 'res' | 'pub' | 'ind';

export interface RawRoad {
  t: RoadType;
  p: Vec2Tuple[];
  n?: string;
  o?: 1 | -1;
  l?: number;
  b?: 1 | 0;
  tu?: 1 | 0;
  ly?: number;
}

export interface RawBuilding {
  p: Vec2Tuple[];
  h?: number;
  n?: string;
  k?: BuildingCategory;
}

export interface RawWaterPolygon {
  p: Vec2Tuple[];
  h?: Vec2Tuple[][];
  n?: string;
}

export interface RawWaterLine {
  p: Vec2Tuple[];
  t?: string;
  n?: string;
}

export interface RawZonePolygon {
  k: 'g' | 'p' | 'c' | string;
  p: Vec2Tuple[];
  n?: string;
}

export interface RawWalkway {
  p: Vec2Tuple[];
  n?: string;
}

export type RawPoiTuple = [number, number, string, string];
export type RawBusStopTuple = [number, number, string?];

export interface WaterPolygon {
  p: Vec2Tuple[];
  h: Vec2Tuple[][];
  n?: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface WaterLine {
  p: Vec2Tuple[];
  t: string;
  n?: string;
}

export interface ZonePolygon {
  k: 'g' | 'p' | 'c';
  p: Vec2Tuple[];
  n?: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface WalkwayItem {
  p: Vec2Tuple[];
  n?: string;
}

export interface PoiItem {
  x: number;
  z: number;
  category: string;
  name: string;
}

export interface BusStopItem {
  x: number;
  z: number;
  name?: string;
}

export interface MapMeta {
  version?: number;
  center?: Vec2Tuple;
  halfSize?: number;
  envHalfSize?: number;
  roads?: number;
  buildings?: number;
  signals?: number;
  water?: number;
  zones?: number;
  pois?: number;
  trees?: number;
  crossings?: number;
  busStops?: number;
}

export interface RawMapData {
  meta?: MapMeta;
  roads: RawRoad[];
  buildings: RawBuilding[];
  signals?: Vec2Tuple[];
  water?: RawWaterPolygon[];
  waterLines?: RawWaterLine[];
  zones?: RawZonePolygon[];
  pois?: RawPoiTuple[];
  trees?: Vec2Tuple[];
  crossings?: Vec2Tuple[];
  busStops?: RawBusStopTuple[];
  walkways?: RawWalkway[];
}

export interface NormalizedRoad {
  t: RoadType;
  p: Vec2Tuple[];
  py?: number[];
  n: string;
  o?: 1 | -1;
  lanes?: number;
  width: number;
  isBridge: boolean;
  isTunnel?: boolean;
  layer?: number;
  isRamp?: boolean;
  priority: number;
  yOffset: number;
}

export interface NormalizedBuilding {
  p: Vec2Tuple[];
  height: number;
  name?: string;
  category: BuildingCategory;
  isFloatingSkybridge?: boolean;
  isRafflesTower?: boolean;
  isGrandTheatre?: boolean;
  /** Tunnel-avoidance classification against tu===1 segments & 22m open-portal clearance corridors */
  tunnelClearance?: 'none' | 'elevated' | 'portal_removed';
  /** Raised base height (m) for buildings straddling a tunnel body ("tunnel-through-building") */
  baseY?: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  cx: number;
  cz: number;
  area: number;
}

export interface CityMapData {
  version: number;
  halfSize: number;
  envHalfSize: number;
  center: Vec2Tuple;
  roads: NormalizedRoad[];
  buildings: NormalizedBuilding[];
  signals: Vec2Tuple[];
  water: WaterPolygon[];
  waterLines: WaterLine[];
  zones: ZonePolygon[];
  pois: PoiItem[];
  trees: Vec2Tuple[];
  crossings: Vec2Tuple[];
  busStops: BusStopItem[];
  walkways: WalkwayItem[];
  sourceLabel: string;
}

export type LightingMode = 'dusk' | 'day' | 'night';
export type CameraMode = 'chase' | 'topdown' | 'hood';
export type GamePhase = 'loading' | 'missing_map' | 'title' | 'playing';
export type VehicleType = 'car' | 'scooter';

export interface CarInput {
  throttle: boolean;
  brake: boolean;
  left: boolean;
  right: boolean;
  drift: boolean;
  boost: boolean;
}

export interface CarState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  yaw: number;
  speed: number;
  signedSpeed: number;
  steerAngle: number;
  wheelSpin: number;
  leanAngle: number;
  isDrifting: boolean;
  isBraking: boolean;
  isReversing: boolean;
  isBoosting: boolean;
  nitro: number; // 0..100
  onBridge: boolean;
  collided: boolean;
  guardrailHit: boolean;
  guardrailHitIntensity: number;
  aiHit: boolean;
  driftIntensity: number;
  brakeStopTimer: number;
  reverseArmed: boolean;
  nearBoundary: boolean;
  vehicleType: VehicleType;
}

export interface HudTelemetry {
  speedKmh: number;
  roadName: string;
  isDrifting: boolean;
  isReversing: boolean;
  isBoosting: boolean;
  nitro: number;
  onBridge: boolean;
  vehicleType: VehicleType;
  x: number;
  z: number;
  yaw: number;
  steerAngle: number;
  nearBoundary: boolean;
  fps: number;
}

export const ROAD_PRIORITY: Record<string, number> = {
  motorway: 6,
  trunk: 5,
  primary: 4,
  secondary: 3,
  tertiary: 2,
  unclassified: 1,
  residential: 1,
  living_street: 0,
};

export const BRIDGE_DECK_Y = 3.2;

export const SIGNAL_CYCLE_DURATION = 12;
export const SIGNAL_GREEN_END = 5.0;
export const SIGNAL_YELLOW_END = 6.5;

export type SignalLightState = 'green' | 'yellow' | 'red';

export function getSignalLightState(
  elapsedTime: number,
  phaseOffset: number
): SignalLightState {
  const t = ((elapsedTime + phaseOffset) % SIGNAL_CYCLE_DURATION + SIGNAL_CYCLE_DURATION) % SIGNAL_CYCLE_DURATION;
  if (t < SIGNAL_GREEN_END) return 'green';
  if (t < SIGNAL_YELLOW_END) return 'yellow';
  return 'red';
}

export const LIGHTING_LABELS: Record<LightingMode, string> = {
  dusk: '黃昏',
  day: '白天',
  night: '夜晚霓虹',
};

export const CAMERA_LABELS: Record<CameraMode, string> = {
  chase: '追尾視角',
  topdown: '俯視視角',
  hood: '車頭視角',
};

export const VEHICLE_LABELS: Record<VehicleType, string> = {
  car: '跑車',
  scooter: '機車',
};
