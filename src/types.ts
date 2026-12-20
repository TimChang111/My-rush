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

export interface RawRoad {
  t: RoadType;
  p: Vec2Tuple[];
  n?: string;
  o?: 1 | -1;
  l?: number;
  b?: 1 | 0;
}

export interface RawBuilding {
  p: Vec2Tuple[];
  h?: number;
  n?: string;
}

export interface MapMeta {
  center?: Vec2Tuple;
  halfSize?: number;
  roads?: number;
  buildings?: number;
  signals?: number;
}

export interface RawMapData {
  meta?: MapMeta;
  roads: RawRoad[];
  buildings: RawBuilding[];
  signals?: Vec2Tuple[];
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
  isRamp?: boolean;
  priority: number;
  yOffset: number;
}

export interface NormalizedBuilding {
  p: Vec2Tuple[];
  height: number;
  name?: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  cx: number;
  cz: number;
  area: number;
}

export interface CityMapData {
  halfSize: number;
  center: Vec2Tuple;
  roads: NormalizedRoad[];
  buildings: NormalizedBuilding[];
  signals: Vec2Tuple[];
  sourceLabel: string;
}

export type LightingMode = 'dusk' | 'day' | 'night';
export type CameraMode = 'chase' | 'topdown' | 'hood';
export type GamePhase = 'loading' | 'missing_map' | 'title' | 'playing';

export interface CarInput {
  throttle: boolean;
  brake: boolean;
  left: boolean;
  right: boolean;
  drift: boolean;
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
  isDrifting: boolean;
  isBraking: boolean;
  isReversing: boolean;
  onBridge: boolean;
  collided: boolean;
  driftIntensity: number;
}

export interface HudTelemetry {
  speedKmh: number;
  roadName: string;
  isDrifting: boolean;
  isReversing: boolean;
  onBridge: boolean;
  x: number;
  z: number;
  yaw: number;
  steerAngle: number;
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
