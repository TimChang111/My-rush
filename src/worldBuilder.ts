import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { buildChongqingV2Environment } from './chongqingV2';
import {
  buildCityDetailsPlan,
  COM_MECH_FLOOR_INTERVAL_METERS,
  ensureClockwiseXZ,
  FACADE_FLOOR_HEIGHT,
  FACADE_TILE_METERS,
  isJiefangbeiMonumentBuilding,
  JiefangbeiMonumentAnchor,
  RETAIL_GROUND_FLOOR_HEIGHT,
  SHOP_SIGN_ATLAS_H_COLS,
  SHOP_SIGN_ATLAS_H_ROWS,
  SHOP_SIGN_ATLAS_V_COLS,
  SHOP_SIGN_ATLAS_V_ROWS,
  ShopSignSpec,
} from './cityDetails';
import {
  BRIDGE_BOX_GIRDER_BOTTOM_OFFSET,
  BRIDGE_BOX_GIRDER_TOP_OFFSET,
  BRIDGE_BOX_GIRDER_WIDTH_RATIO,
  BRIDGE_PIER_BOTTOM_Y,
  BRIDGE_SIDE_CAP_TOP_Y,
  BRIDGE_WATERLINE_BAND_BOTTOM_Y,
  BRIDGE_WATERLINE_BAND_TOP_Y,
  BridgePierSpec,
  collectBridgePierSpecs,
  collectElevatedJointCaps,
  collectElevatedSegments,
  DeckJointCap,
  ElevatedSegmentInfo,
  getMapVisualGuardrailSegments,
  isPointInsideJointCap,
  isPointInsideOtherElevatedDeck,
  placeVertical,
  VisualGuardrailSegment,
} from './elevatedGeometry';
import {
  createDestinationSignTexture,
  createFacadeTextureLibrary,
  createGraniteCurbAndSidewalkTextures,
  createJiefangbeiClockTexture,
  createJiefangbeiPlaqueTexture,
  createJiefangbeiWashGradientTexture,
  createLaneArrowTextures,
  createShopSignAtlases,
  createSignBackplateTexture,
  createSpeedLimitSignTexture,
  createStreetNameSignTexture,
  createWornAsphaltTextures,
} from './envTextures';
import { pointInRing2D } from './geoHelpers';
import {
  buildRoadDetailsPlan,
  CurbSidewalkSegment,
  DestinationGantrySpec,
  hasValidChineseSignText,
  isPointInTunnelExclusionZone,
  LaneArrowKind,
  LaneArrowSpec,
  RoadDetailsPlan,
  RoadMarkingStrip,
  SpeedLimitSignSpec,
  StreetNameSignSpec,
  TrafficSignalPoleSpec,
} from './roadDetails';
import { sampleRoadSegmentY } from './surfaceHeight';
import {
  applyBuildingTunnelClearance,
  getMapTunnelNetwork,
  TUNNEL_BUILDING_BASE_Y,
  TUNNEL_INNER_HEIGHT,
} from './tunnelChains';
import {
  BuildingCategory,
  CityMapData,
  getSignalLightState,
  LightingMode,
  NormalizedBuilding,
  NormalizedRoad,
} from './types';

export {
  collectBridgePierSpecs,
  collectElevatedJointCaps,
  collectElevatedSegments,
  getMapVisualGuardrailSegments,
  isPointInsideJointCap,
  isPointInsideOtherElevatedDeck,
};
export type { BridgePierSpec, DeckJointCap, ElevatedSegmentInfo, VisualGuardrailSegment };

export interface LightingPresetConfig {
  skyTop: number;
  skyHorizon: number;
  skyBottom: number;
  fogColor: number;
  fogDensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  sunColor: number;
  sunIntensity: number;
  sunPos: [number, number, number];
  rimColor: number;
  rimIntensity: number;
  exposure: number;
  groundColor: number;
  roadColor: number;
  buildingTint: number;
  windowEmissiveIntensity: number;
  headlightOpacity: number;
  headlightIntensity: number;
  mountainColor: number;
  markingColor: number;
}

export const LIGHTING_PRESETS: Record<LightingMode, LightingPresetConfig> = {
  dusk: {
    skyTop: 0x1b2447,
    skyHorizon: 0xf09367,
    skyBottom: 0x3b2a36,
    fogColor: 0x7c5762,
    fogDensity: 0.00068,
    hemiSky: 0x95afe0,
    hemiGround: 0x2c2226,
    hemiIntensity: 0.85,
    sunColor: 0xffb87d,
    sunIntensity: 2.45,
    sunPos: [420, 195, -340],
    rimColor: 0x6ea0f5,
    rimIntensity: 0.75,
    exposure: 1.08,
    groundColor: 0x3a3742,
    roadColor: 0x868c9b,
    buildingTint: 0xdbe2ee,
    windowEmissiveIntensity: 0.68,
    headlightOpacity: 0.28,
    headlightIntensity: 1.8,
    mountainColor: 0x3d3548,
    markingColor: 0xf1eee6,
  },
  day: {
    skyTop: 0x3a82d6,
    skyHorizon: 0xdcebf7,
    skyBottom: 0xc2d4e2,
    fogColor: 0xd2e3f0,
    fogDensity: 0.00048,
    hemiSky: 0xcce4ff,
    hemiGround: 0x5c5b55,
    hemiIntensity: 1.25,
    sunColor: 0xfff5de,
    sunIntensity: 2.75,
    sunPos: [380, 520, 260],
    rimColor: 0x8ec5ff,
    rimIntensity: 0.45,
    exposure: 1.02,
    groundColor: 0x848b92,
    roadColor: 0x9ca4b0,
    buildingTint: 0xf4f7fb,
    windowEmissiveIntensity: 0.05,
    headlightOpacity: 0.0,
    headlightIntensity: 0.0,
    mountainColor: 0x7f9ab0,
    markingColor: 0xf7f8fa,
  },
  night: {
    skyTop: 0x050711,
    skyHorizon: 0x1a2042,
    skyBottom: 0x070914,
    fogColor: 0x0f1328,
    fogDensity: 0.00056,
    hemiSky: 0x3b529c,
    hemiGround: 0x0e0f18,
    hemiIntensity: 0.62,
    sunColor: 0x99b8ff,
    sunIntensity: 1.15,
    sunPos: [-280, 320, -240],
    rimColor: 0xff6e4a,
    rimIntensity: 0.65,
    exposure: 1.18,
    groundColor: 0x181c28,
    roadColor: 0x5e6678,
    buildingTint: 0x9fb0d4,
    windowEmissiveIntensity: 1.32,
    headlightOpacity: 0.42,
    headlightIntensity: 3.4,
    mountainColor: 0x101426,
    markingColor: 0xeef3fb,
  },
};

export interface TrafficSignalRig {
  group: THREE.Group;
  redMesh: THREE.InstancedMesh;
  yellowMesh: THREE.InstancedMesh;
  greenMesh: THREE.InstancedMesh;
  count: number;
  phases: Float32Array;
  update: (elapsedTime: number) => void;
}

export interface WorldHandles {
  root: THREE.Group;
  skyMesh: THREE.Mesh;
  skyUniforms: {
    uTopColor: { value: THREE.Color };
    uHorizonColor: { value: THREE.Color };
    uBottomColor: { value: THREE.Color };
  };
  hemiLight: THREE.HemisphereLight;
  sunLight: THREE.DirectionalLight;
  rimLight: THREE.DirectionalLight;
  groundMat: THREE.MeshStandardMaterial;
  roadMat: THREE.MeshStandardMaterial;
  buildingWallMat: THREE.MeshStandardMaterial;
  buildingRoofMat: THREE.MeshStandardMaterial;
  mountainMat: THREE.MeshStandardMaterial;
  markingMat: THREE.MeshBasicMaterial;
  signals: TrafficSignalRig | null;
  applyLighting: (mode: LightingMode, scene: THREE.Scene, renderer: THREE.WebGLRenderer) => void;
  updateEnvironment: (elapsed: number, playerX: number, playerZ: number) => void;
  dispose: () => void;
}

export interface CarRig {
  group: THREE.Group;
  frontLeftPivot: THREE.Group;
  frontRightPivot: THREE.Group;
  wheelMeshes: THREE.Object3D[];
  tailLightMat: THREE.MeshStandardMaterial;
  headlightBeamMat: THREE.MeshBasicMaterial;
  headlightLampMat: THREE.MeshStandardMaterial;
  headlightSpot: THREE.PointLight;
  nitroFlames: THREE.Mesh[];
  nitroFlameMat: THREE.MeshBasicMaterial;
  contactShadow: THREE.Mesh;
  dispose: () => void;
}

export interface ScooterRig {
  group: THREE.Group;
  bodyTilt: THREE.Group;
  frontPivot: THREE.Group;
  wheelMeshes: THREE.Object3D[];
  tailLightMat: THREE.MeshStandardMaterial;
  headlightBeamMat: THREE.MeshBasicMaterial;
  headlightLampMat: THREE.MeshStandardMaterial;
  headlightSpot: THREE.PointLight;
  nitroFlames: THREE.Mesh[];
  nitroFlameMat: THREE.MeshBasicMaterial;
  contactShadow: THREE.Mesh;
  dispose: () => void;
}

/**
 * Ensures geometry is non-indexed and contains strictly position, normal, uv
 * (and optional color) so mergeGeometries never fails across mixed inputs.
 */
function normalizeGeo(
  raw: THREE.BufferGeometry,
  withColor = false,
  fillColor?: THREE.Color
): THREE.BufferGeometry {
  const g = raw.index ? raw.toNonIndexed() : raw.clone();
  if (!g.attributes.normal) {
    g.computeVertexNormals();
  }
  const posCount = g.attributes.position.count;
  if (!g.attributes.uv) {
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(posCount * 2), 2));
  }
  for (const key of Object.keys(g.attributes)) {
    if (key !== 'position' && key !== 'normal' && key !== 'uv' && key !== 'color') {
      g.deleteAttribute(key);
    }
  }
  if (withColor) {
    if (!g.attributes.color) {
      const cols = new Float32Array(posCount * 3);
      const r = fillColor ? fillColor.r : 1;
      const gr = fillColor ? fillColor.g : 1;
      const b = fillColor ? fillColor.b : 1;
      for (let i = 0; i < posCount; i++) {
        cols[i * 3] = r;
        cols[i * 3 + 1] = gr;
        cols[i * 3 + 2] = b;
      }
      g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    }
  } else if (g.attributes.color) {
    g.deleteAttribute('color');
  }
  g.clearGroups();
  return g;
}

function safeMerge(geos: THREE.BufferGeometry[]): THREE.BufferGeometry | null {
  if (geos.length === 0) return null;
  if (geos.length === 1) return geos[0];
  const merged = mergeGeometries(geos, false);
  for (const g of geos) g.dispose();
  return merged;
}

/** Real-world meters per 1x1 asphalt texture tile (ensures zero stretching across narrow/wide roads) */
const ASPHALT_TILE_M = 8.0;

function createGroundGridTexture(maxAniso: number): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#9aa0aa';
  ctx.fillRect(0, 0, size, size);

  // Subtle concrete paving grid so empty city blocks read with real ground scale
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.16)';
  ctx.lineWidth = 2;
  for (let i = 0; i <= 4; i++) {
    const p = (i * size) / 4;
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, size);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(size, p);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(220, 220);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

function createHeadlightBeamTexture(): THREE.CanvasTexture {
  const w = 128;
  const h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  ctx.clearRect(0, 0, w, h);
  // Soft forward cone gradient fading cleanly to zero alpha at sides & far end
  const grad = ctx.createRadialGradient(w * 0.5, h * 0.96, 4, w * 0.5, h * 0.55, h * 0.62);
  grad.addColorStop(0.0, 'rgba(255, 240, 200, 0.95)');
  grad.addColorStop(0.32, 'rgba(255, 232, 185, 0.42)');
  grad.addColorStop(0.68, 'rgba(255, 224, 170, 0.12)');
  grad.addColorStop(1.0, 'rgba(255, 224, 170, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Taper edges with subtle triangular mask
  ctx.globalCompositeOperation = 'destination-in';
  const sideGrad = ctx.createLinearGradient(0, 0, w, 0);
  sideGrad.addColorStop(0.0, 'rgba(0,0,0,0)');
  sideGrad.addColorStop(0.28, 'rgba(0,0,0,1)');
  sideGrad.addColorStop(0.72, 'rgba(0,0,0,1)');
  sideGrad.addColorStop(1.0, 'rgba(0,0,0,0)');
  ctx.fillStyle = sideGrad;
  ctx.fillRect(0, 0, w, h);

  const vertGrad = ctx.createLinearGradient(0, 0, 0, h);
  vertGrad.addColorStop(0.0, 'rgba(0,0,0,0)');
  vertGrad.addColorStop(0.55, 'rgba(0,0,0,0.85)');
  vertGrad.addColorStop(1.0, 'rgba(0,0,0,1)');
  ctx.fillStyle = vertGrad;
  ctx.fillRect(0, 0, w, h);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(
    size / 2,
    size / 2,
    size * 0.08,
    size / 2,
    size / 2,
    size * 0.48
  );
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.72)');
  grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.36)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Helper to push a horizontal quad (counter-clockwise facing +Y) into raw arrays.
 */
function pushQuad(
  pos: number[],
  norm: number[],
  uv: number[],
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number,
  dx: number,
  dy: number,
  dz: number,
  u0: number,
  v0: number,
  u1: number,
  v1: number
) {
  // Normal via (b - a) x (c - a)
  const ux = bx - ax, uy = by - ay, uz = bz - az;
  const vx = cx - ax, vy = cy - ay, vz = cz - az;
  let nx = uy * vz - uz * vy;
  let ny = uz * vx - ux * vz;
  let nz = ux * vy - uy * vx;
  const len = Math.hypot(nx, ny, nz) || 1;
  nx /= len;
  ny /= len;
  nz /= len;

  // Triangle 1: a, b, c
  pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
  norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
  uv.push(u0, v0, u1, v0, u1, v1);

  // Triangle 2: a, c, d
  pos.push(ax, ay, az, cx, cy, cz, dx, dy, dz);
  norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
  uv.push(u0, v0, u1, v1, u0, v1);
}

/**
 * Fills ONLY the tight outer-corner convex V-notch where two road segments bend
 * (radius strictly = road halfWidth, placed 2mm below deck quads with exact real-meter UVs),
 * eliminating protruding oversized circular bend discs.
 */
function pushBendCornerWedge(
  pos: number[],
  norm: number[],
  uv: number[],
  cx: number,
  cy: number,
  cz: number,
  pux: number,
  puz: number,
  ux: number,
  uz: number,
  halfWidth: number,
  tileM = ASPHALT_TILE_M
) {
  const cross = pux * uz - puz * ux;
  if (Math.abs(cross) < 1e-4) return;
  // Side of the outer convex notch: -1 when turning right (cross > 0), +1 when turning left (cross < 0)
  const outerSide = cross > 0 ? -1 : 1;
  const startNx = -puz * outerSide;
  const startNz = pux * outerSide;
  const endNx = -uz * outerSide;
  const endNz = ux * outerSide;

  const aStart = Math.atan2(startNz, startNx);
  let aDiff = Math.atan2(
    startNx * endNz - startNz * endNx,
    startNx * endNx + startNz * endNz
  );
  if (Math.abs(aDiff) < 0.05) return;
  const steps = Math.max(2, Math.min(6, Math.ceil(Math.abs(aDiff) / 0.35)));
  const cu = cx / tileM;
  const cv = cz / tileM;

  for (let s = 0; s < steps; s++) {
    const a0 = aStart + (aDiff * s) / steps;
    const a1 = aStart + (aDiff * (s + 1)) / steps;
    const x0 = cx + Math.cos(a0) * halfWidth;
    const z0 = cz + Math.sin(a0) * halfWidth;
    const x1 = cx + Math.cos(a1) * halfWidth;
    const z1 = cz + Math.sin(a1) * halfWidth;
    // Guarantee +Y upward normal regardless of turn sign
    const areaSign = (x0 - cx) * (z1 - cz) - (z0 - cz) * (x1 - cx);
    if (areaSign < 0) {
      pos.push(cx, cy, cz, x0, cy, z0, x1, cy, z1);
      uv.push(cu, cv, x0 / tileM, z0 / tileM, x1 / tileM, z1 / tileM);
    } else {
      pos.push(cx, cy, cz, x1, cy, z1, x0, cy, z0);
      uv.push(cu, cv, x1 / tileM, z1 / tileM, x0 / tileM, z0 / tileM);
    }
    norm.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
  }
}

function pushBox(
  pos: number[],
  norm: number[],
  uv: number[],
  cx: number,
  cy: number,
  cz: number,
  sx: number,
  sy: number,
  sz: number,
  rotY: number
) {
  const cos = Math.cos(rotY);
  const sin = Math.sin(rotY);
  const hx = sx * 0.5;
  const hy = sy * 0.5;
  const hz = sz * 0.5;
  const xf = (lx: number, ly: number, lz: number): [number, number, number] => [
    cx + lx * cos + lz * sin,
    cy + ly,
    cz - lx * sin + lz * cos,
  ];
  // 8 corners
  const p0 = xf(-hx, -hy, -hz);
  const p1 = xf(hx, -hy, -hz);
  const p2 = xf(hx, -hy, hz);
  const p3 = xf(-hx, -hy, hz);
  const p4 = xf(-hx, hy, -hz);
  const p5 = xf(hx, hy, -hz);
  const p6 = xf(hx, hy, hz);
  const p7 = xf(-hx, hy, hz);

  // Top (+Y)
  pushQuad(pos, norm, uv, ...p7, ...p6, ...p5, ...p4, 0, 0, 1, 1);
  // Bottom (-Y)
  pushQuad(pos, norm, uv, ...p0, ...p1, ...p2, ...p3, 0, 0, 1, 1);
  // Front (+Z)
  pushQuad(pos, norm, uv, ...p3, ...p2, ...p6, ...p7, 0, 0, 1, 1);
  // Back (-Z)
  pushQuad(pos, norm, uv, ...p1, ...p0, ...p4, ...p5, 0, 0, 1, 1);
  // Right (+X)
  pushQuad(pos, norm, uv, ...p2, ...p1, ...p5, ...p6, 0, 0, 1, 1);
  // Left (-X)
  pushQuad(pos, norm, uv, ...p0, ...p3, ...p7, ...p4, 0, 0, 1, 1);
}

/**
 * Builds a truly CLOSED 6-sided sloped prism (including bottom soffit face)
 * with verified outward normals so box girders and guardrails never look paper-thin.
 */
function pushSlopedPrism(
  pos: number[],
  norm: number[],
  uv: number[],
  ax: number,
  ayBottom: number,
  ayTop: number,
  az: number,
  bx: number,
  byBottom: number,
  byTop: number,
  bz: number,
  halfWidth: number,
  ux: number,
  uz: number
) {
  pushSlopedTrapezoidPrism(
    pos,
    norm,
    uv,
    ax,
    ayBottom,
    ayTop,
    az,
    bx,
    byBottom,
    byTop,
    bz,
    halfWidth,
    halfWidth,
    ux,
    uz
  );
}

/**
 * Builds a closed 6-sided sloped trapezoidal prism whose bottom half-width (`botHalfWidth`)
 * and top half-width (`topHalfWidth`) can differ (for chamfered box-girder haunches & deck curbs).
 */
function pushSlopedTrapezoidPrism(
  pos: number[],
  norm: number[],
  uv: number[],
  ax: number,
  ayBottom: number,
  ayTop: number,
  az: number,
  bx: number,
  byBottom: number,
  byTop: number,
  bz: number,
  botHalfWidth: number,
  topHalfWidth: number,
  ux: number,
  uz: number
) {
  const bpx = -uz * botHalfWidth;
  const bpz = ux * botHalfWidth;
  const tpx = -uz * topHalfWidth;
  const tpz = ux * topHalfWidth;

  const aLB: [number, number, number] = [ax - bpx, ayBottom, az - bpz];
  const aRB: [number, number, number] = [ax + bpx, ayBottom, az + bpz];
  const aLT: [number, number, number] = [ax - tpx, ayTop, az - tpz];
  const aRT: [number, number, number] = [ax + tpx, ayTop, az + tpz];

  const bLB: [number, number, number] = [bx - bpx, byBottom, bz - bpz];
  const bRB: [number, number, number] = [bx + bpx, byBottom, bz + bpz];
  const bLT: [number, number, number] = [bx - tpx, byTop, bz - tpz];
  const bRT: [number, number, number] = [bx + tpx, byTop, bz + tpz];

  // Top face (+Y)
  pushQuad(pos, norm, uv, ...aLT, ...aRT, ...bRT, ...bLT, 0, 0, 1, 1);
  // Bottom face (-Y)
  pushQuad(pos, norm, uv, ...aRB, ...aLB, ...bLB, ...bRB, 0, 0, 1, 1);
  // Left side (-p outward)
  pushQuad(pos, norm, uv, ...bLB, ...aLB, ...aLT, ...bLT, 0, 0, 1, 1);
  // Right side (+p outward)
  pushQuad(pos, norm, uv, ...aRB, ...bRB, ...bRT, ...aRT, 0, 0, 1, 1);
  // Start cap (-u outward)
  pushQuad(pos, norm, uv, ...aLB, ...aRB, ...aRT, ...aLT, 0, 0, 1, 1);
  // End cap (+u outward)
  pushQuad(pos, norm, uv, ...bRB, ...bLB, ...bLT, ...bRT, 0, 0, 1, 1);
}

function buildRoadGeometries(
  roads: NormalizedRoad[],
  visualGuardrails: VisualGuardrailSegment[],
  pierSpecs: BridgePierSpec[],
  markings: RoadMarkingStrip[],
  curbSegments: CurbSidewalkSegment[]
): {
  roadGeo: THREE.BufferGeometry | null;
  whiteMarkingGeo: THREE.BufferGeometry | null;
  yellowMarkingGeo: THREE.BufferGeometry | null;
  curbGeo: THREE.BufferGeometry | null;
  sidewalkGeo: THREE.BufferGeometry | null;
  guardrailGeo: THREE.BufferGeometry | null;
  boxGirderGeo: THREE.BufferGeometry | null;
  chamferBeamGeo: THREE.BufferGeometry | null;
  pierGeo: THREE.BufferGeometry | null;
  pierWaterlineGeo: THREE.BufferGeometry | null;
} {
  const rPos: number[] = [];
  const rNorm: number[] = [];
  const rUv: number[] = [];

  const wmPos: number[] = [];
  const wmNorm: number[] = [];
  const wmUv: number[] = [];

  const ymPos: number[] = [];
  const ymNorm: number[] = [];
  const ymUv: number[] = [];

  const curbPos: number[] = [];
  const curbNorm: number[] = [];
  const curbUv: number[] = [];

  const swPos: number[] = [];
  const swNorm: number[] = [];
  const swUv: number[] = [];

  const gPos: number[] = [];
  const gNorm: number[] = [];
  const gUv: number[] = [];

  const boxPos: number[] = [];
  const boxNorm: number[] = [];
  const boxUv: number[] = [];

  const chPos: number[] = [];
  const chNorm: number[] = [];
  const chUv: number[] = [];

  const pPos: number[] = [];
  const pNorm: number[] = [];
  const pUv: number[] = [];

  const wlPos: number[] = [];
  const wlNorm: number[] = [];
  const wlUv: number[] = [];

  for (let roadIdx = 0; roadIdx < roads.length; roadIdx++) {
    const road = roads[roadIdx];
    const hw = road.width * 0.5;
    let distAlong = 0;

    for (let i = 0; i < road.p.length - 1; i++) {
      const [ax, az] = road.p[i];
      const [bx, bz] = road.p[i + 1];
      const yA = sampleRoadSegmentY(road, i, 0);
      const yB = sampleRoadSegmentY(road, i, 1);
      const dx = bx - ax;
      const dz = bz - az;
      const len = Math.hypot(dx, dz);
      if (len < 0.25) continue;

      const ux = dx / len;
      const uz = dz / len;
      // Right perpendicular vector in XZ (+Y up): (-uz, ux)
      const px = -uz * hw;
      const pz = ux * hw;

      // True real-meter UV scaling (ASPHALT_TILE_M = 8m) so aggregate grain never stretches or blurs
      const uHalf = hw / ASPHALT_TILE_M;
      const v0 = distAlong / ASPHALT_TILE_M;
      const v1 = (distAlong + len) / ASPHALT_TILE_M;
      distAlong += len;

      // Top asphalt quad facing +Y (supports smooth slope when yA !== yB)
      pushQuad(
        rPos, rNorm, rUv,
        ax - px, yA, az - pz,
        ax + px, yA, az + pz,
        bx + px, yB, bz + pz,
        bx - px, yB, bz - pz,
        -uHalf, v0, uHalf, v1
      );

      // Fill ONLY the tight outer-corner V-notch on genuine bends (radius strictly = hw, 2mm below deck)
      // so zero oversized black circular discs ever protrude out of corners or intersections.
      if (i > 0) {
        const [prevX, prevZ] = road.p[i - 1];
        const pdx = ax - prevX;
        const pdz = az - prevZ;
        const plen = Math.hypot(pdx, pdz);
        if (plen > 0.25) {
          const pux = pdx / plen;
          const puz = pdz / plen;
          const dot = pux * ux + puz * uz;
          if (dot < 0.995) {
            pushBendCornerWedge(
              rPos, rNorm, rUv,
              ax, yA - 0.002, az,
              pux, puz, ux, uz,
              hw,
              ASPHALT_TILE_M
            );
          }
        }
      }

      // Solid closed 3D concrete box girder (topY = deckY - 0.05, bottomY = deckY - 1.8 -> 1.75m thick,
      // width = roadWidth * 0.96) + crisp lower bevel edge beam on all b:1 bridges & elevated ramps
      if ((road.isBridge || road.isRamp) && (yA > 0.35 || yB > 0.35)) {
        const girderHW = Math.max(1.5, road.width * BRIDGE_BOX_GIRDER_WIDTH_RATIO * 0.5);
        const spanA = placeVertical(
          Math.max(0.02, yA - BRIDGE_BOX_GIRDER_TOP_OFFSET),
          yA >= 1.85
            ? yA - BRIDGE_BOX_GIRDER_BOTTOM_OFFSET
            : Math.max(-0.25, yA - BRIDGE_BOX_GIRDER_BOTTOM_OFFSET)
        );
        const spanB = placeVertical(
          Math.max(0.02, yB - BRIDGE_BOX_GIRDER_TOP_OFFSET),
          yB >= 1.85
            ? yB - BRIDGE_BOX_GIRDER_BOTTOM_OFFSET
            : Math.max(-0.25, yB - BRIDGE_BOX_GIRDER_BOTTOM_OFFSET)
        );
        const botA = Math.min(spanA.topY - 0.05, spanA.bottomY);
        const botB = Math.min(spanB.topY - 0.05, spanB.bottomY);

        // 1. Primary closed medium-dark concrete box girder (#6e757d, 1.75m thick, width = 0.96 * roadWidth)
        pushSlopedPrism(
          boxPos, boxNorm, boxUv,
          ax, botA, spanA.topY, az,
          bx, botB, spanB.topY, bz,
          girderHW, ux, uz
        );

        // 2. Thin upper cantilever soffit lip connecting girder web cleanly out under guardrail base
        const lipBotA = Math.max(botA, spanA.topY - 0.22);
        const lipBotB = Math.max(botB, spanB.topY - 0.22);
        pushSlopedTrapezoidPrism(
          boxPos, boxNorm, boxUv,
          ax, Math.min(spanA.topY - 0.04, lipBotA), spanA.topY, az,
          bx, Math.min(spanB.topY - 0.04, lipBotB), spanB.topY, bz,
          girderHW, hw + 0.24, ux, uz
        );

        // 3. Crisp dark-gray chamfered lower soffit edge beam outlining the bottom contour of the 1.75m girder
        if (yA > 1.4 || yB > 1.4) {
          const chSpanA = placeVertical(
            Math.max(botA + 0.08, botA + 0.34),
            botA - 0.03
          );
          const chSpanB = placeVertical(
            Math.max(botB + 0.08, botB + 0.34),
            botB - 0.03
          );
          pushSlopedTrapezoidPrism(
            chPos, chNorm, chUv,
            ax, chSpanA.bottomY, chSpanA.topY, az,
            bx, chSpanB.bottomY, chSpanB.topY, bz,
            Math.max(1.0, girderHW - 0.38),
            girderHW + 0.05,
            ux,
            uz
          );
        }
      }
    }
  }

  // Chinese standard road markings (y + 0.04m, already truncated 7m-10m before intersections)
  for (const m of markings) {
    const mpx = -m.uz * m.halfWidth;
    const mpz = m.ux * m.halfWidth;
    if (m.kind === 'yellow_solid') {
      pushQuad(
        ymPos, ymNorm, ymUv,
        m.ax - mpx, m.ay, m.az - mpz,
        m.ax + mpx, m.ay, m.az + mpz,
        m.bx + mpx, m.by, m.bz + mpz,
        m.bx - mpx, m.by, m.bz - mpz,
        0, 0, 1, 1
      );
    } else {
      pushQuad(
        wmPos, wmNorm, wmUv,
        m.ax - mpx, m.ay, m.az - mpz,
        m.ax + mpx, m.ay, m.az + mpz,
        m.bx + mpx, m.by, m.bz + mpz,
        m.bx - mpx, m.by, m.bz - mpz,
        0, 0, 1, 1
      );
    }
  }

  // Open-air surface road granite curbstones (h = 0.16m, w = 0.42m) + narrow sidewalk strips (1.65m, h = 0.12m)
  // 4cm raised lip on curbstone clearly separates asphalt carriageways from adjacent plazas & sidewalks!
  const CURB_HALF_W = 0.21;
  const CURB_HEIGHT = 0.16;
  const SW_WIDTH = 1.65;
  const SW_HEIGHT = 0.12;
  for (const cs of curbSegments) {
    const segLen = Math.hypot(cs.bx - cs.ax, cs.bz - cs.az);
    if (segLen < 0.5) continue;
    const topA = cs.ay + CURB_HEIGHT;
    const topB = cs.by + CURB_HEIGHT;
    const uScale = segLen / 4.0;
    const inX = -cs.outNx * CURB_HALF_W;
    const inZ = -cs.outNz * CURB_HALF_W;
    const outX = cs.outNx * CURB_HALF_W;
    const outZ = cs.outNz * CURB_HALF_W;

    // Top face of curbstone (+Y)
    const cAL: [number, number, number] = [cs.ax + inX, topA, cs.az + inZ];
    const cAR: [number, number, number] = [cs.ax + outX, topA, cs.az + outZ];
    const cBR: [number, number, number] = [cs.bx + outX, topB, cs.bz + outZ];
    const cBL: [number, number, number] = [cs.bx + inX, topB, cs.bz + inZ];
    if (cs.side === 1) {
      pushQuad(curbPos, curbNorm, curbUv, ...cAL, ...cAR, ...cBR, ...cBL, 0, 0, uScale, 1);
    } else {
      pushQuad(curbPos, curbNorm, curbUv, ...cAR, ...cAL, ...cBL, ...cBR, 0, 0, uScale, 1);
    }

    // Road-facing vertical riser (visible curb step from road edge up 0.16m)
    const cAB: [number, number, number] = [cs.ax + inX, Math.max(0, cs.ay - 0.04), cs.az + inZ];
    const cBB: [number, number, number] = [cs.bx + inX, Math.max(0, cs.by - 0.04), cs.bz + inZ];
    if (cs.side === 1) {
      pushQuad(curbPos, curbNorm, curbUv, ...cBB, ...cAB, ...cAL, ...cBL, 0, 0, uScale, 0.5);
    } else {
      pushQuad(curbPos, curbNorm, curbUv, ...cAB, ...cBB, ...cBL, ...cAL, 0, 0, uScale, 0.5);
    }

    // Outer vertical back face (down to ground y = 0)
    const cAOB: [number, number, number] = [cs.ax + outX, 0, cs.az + outZ];
    const cBOB: [number, number, number] = [cs.bx + outX, 0, cs.bz + outZ];
    if (cs.side === 1) {
      pushQuad(curbPos, curbNorm, curbUv, ...cAOB, ...cBOB, ...cBR, ...cAR, 0, 0, uScale, 0.5);
    } else {
      pushQuad(curbPos, curbNorm, curbUv, ...cBOB, ...cAOB, ...cAR, ...cBR, 0, 0, uScale, 0.5);
    }

    // Narrow sidewalk paving strip flush behind the curbstone
    if (cs.includeSidewalk) {
      const swTopA = cs.ay + SW_HEIGHT;
      const swTopB = cs.by + SW_HEIGHT;
      const swInX = cs.outNx * CURB_HALF_W;
      const swInZ = cs.outNz * CURB_HALF_W;
      const swOutX = cs.outNx * (CURB_HALF_W + SW_WIDTH);
      const swOutZ = cs.outNz * (CURB_HALF_W + SW_WIDTH);
      const sAL: [number, number, number] = [cs.ax + swInX, swTopA, cs.az + swInZ];
      const sAR: [number, number, number] = [cs.ax + swOutX, swTopA, cs.az + swOutZ];
      const sBR: [number, number, number] = [cs.bx + swOutX, swTopB, cs.bz + swOutZ];
      const sBL: [number, number, number] = [cs.bx + swInX, swTopB, cs.bz + swInZ];
      const swU = SW_WIDTH / 4.0;
      const swV = segLen / 4.0;
      if (cs.side === 1) {
        pushQuad(swPos, swNorm, swUv, ...sAL, ...sAR, ...sBR, ...sBL, 0, 0, swU, swV);
        pushQuad(
          swPos, swNorm, swUv,
          cs.ax + swOutX, 0, cs.az + swOutZ,
          cs.bx + swOutX, 0, cs.bz + swOutZ,
          ...sBR, ...sAR,
          0, 0, swV, 0.12
        );
      } else {
        pushQuad(swPos, swNorm, swUv, ...sAR, ...sAL, ...sBL, ...sBR, 0, 0, swU, swV);
        pushQuad(
          swPos, swNorm, swUv,
          cs.bx + swOutX, 0, cs.bz + swOutZ,
          cs.ax + swOutX, 0, cs.az + swOutZ,
          ...sAR, ...sBR,
          0, 0, swV, 0.12
        );
      }
    }
  }

  // Single-Source-of-Truth visual guardrail mesh built 1-to-1 from `visualGuardrails`
  for (const seg of visualGuardrails) {
    pushSlopedPrism(
      gPos, gNorm, gUv,
      seg.ax, Math.max(0, seg.ya - 0.16), seg.ya + seg.railH - 0.08, seg.az,
      seg.bx, Math.max(0, seg.yb - 0.16), seg.yb + seg.railH - 0.08, seg.bz,
      seg.halfThick, seg.ux, seg.uz
    );
  }

  // Grounded & deeply submerged twin-column concrete piers every ~36m along b:1 bridges
  // Explicit vertical bounds via placeVertical: topY = deckY - 1.4, bottomY = -10.2m (6.0m beneath -4.2m river!)
  for (const pier of pierSpecs) {
    const hw = pier.width * 0.5;
    const forcedBottomY = Math.min(pier.bottomY, BRIDGE_PIER_BOTTOM_Y); // Strictly <= -10.2m
    const colSpan = placeVertical(pier.topY, forcedBottomY);
    if (colSpan.height <= 0.5) continue;

    // Wide concrete crosshead bent cap cradling the 1.75m box girder soffit
    const bentCapSpan = placeVertical(pier.topY, pier.topY - 0.95);
    pushBox(
      pPos, pNorm, pUv,
      pier.x, bentCapSpan.centerY, pier.z,
      pier.width * 0.96, bentCapSpan.height, 2.9, pier.yaw
    );

    // Wide sturdy twin concrete pier shafts plunging straight into river (-4.2m) / ground (0) down to y = -10.2m
    const colOff = Math.max(1.85, hw * 0.56);
    const lx = -pier.uz * colOff;
    const lz = pier.ux * colOff;
    for (const side of [-1, 1]) {
      pushBox(
        pPos, pNorm, pUv,
        pier.x + lx * side, colSpan.centerY, pier.z + lz * side,
        1.95, colSpan.height, 2.45, pier.yaw
      );
    }

    // Over-water monolithic concrete side pier pedestal extending continuously from topY = -1.6m
    // straight down to bottomY = -10.2m (WATER_Y - 6.0), with ZERO thin floating pancake slabs!
    // Wrapped flush (+0.07m proud) with a dark river-wetted waterline band at y = -4.5m .. -3.65m.
    if (pier.overWater) {
      const capW = pier.width * 0.96;
      const capD = 4.6;
      const baseSpan = placeVertical(BRIDGE_SIDE_CAP_TOP_Y, BRIDGE_PIER_BOTTOM_Y);
      pushBox(
        pPos, pNorm, pUv,
        pier.x, baseSpan.centerY, pier.z,
        capW, baseSpan.height, capD, pier.yaw
      );

      const wetBandSpan = placeVertical(BRIDGE_WATERLINE_BAND_TOP_Y, BRIDGE_WATERLINE_BAND_BOTTOM_Y);
      pushBox(
        wlPos, wlNorm, wlUv,
        pier.x, wetBandSpan.centerY, pier.z,
        capW + 0.14, wetBandSpan.height, capD + 0.14, pier.yaw
      );
    }
  }

  // NOTE (v1.0.1): ALL circular/octagonal junction pedestal discs & cylinders (jointCaps)
  // have been permanently removed — intersections connect cleanly via flush road endpoints only!

  const makeGeo = (pos: number[], norm: number[], uv: number[]) => {
    if (pos.length === 0) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    return g;
  };

  return {
    roadGeo: makeGeo(rPos, rNorm, rUv),
    whiteMarkingGeo: makeGeo(wmPos, wmNorm, wmUv),
    yellowMarkingGeo: makeGeo(ymPos, ymNorm, ymUv),
    curbGeo: makeGeo(curbPos, curbNorm, curbUv),
    sidewalkGeo: makeGeo(swPos, swNorm, swUv),
    guardrailGeo: makeGeo(gPos, gNorm, gUv),
    boxGirderGeo: makeGeo(boxPos, boxNorm, boxUv),
    chamferBeamGeo: makeGeo(chPos, chNorm, chUv),
    pierGeo: makeGeo(pPos, pNorm, pUv),
    pierWaterlineGeo: makeGeo(wlPos, wlNorm, wlUv),
  };
}

/**
 * Zebra crosswalk stripes + bold 0.65m pure-white (#ffffff) stop lines at y = roadY + 0.08m
 * (2.5m behind crosswalk outer edge, merged BufferGeometry with polygonOffset so asphalt never eats them).
 */
function buildCrosswalksAndStopLines(
  plan: RoadDetailsPlan,
  whiteMat: THREE.MeshBasicMaterial
): { group: THREE.Group; disposables: Array<{ dispose: () => void }> } {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];

  const allStripes = plan.crosswalkGroups.flatMap((g) => g.stripes);
  const allStops = plan.crosswalkGroups.flatMap((g) => g.stopLines);

  const unitPlane = new THREE.PlaneGeometry(1, 1);
  unitPlane.rotateX(-Math.PI / 2);
  const stopLineMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    polygonOffset: true,
    polygonOffsetFactor: -5,
    polygonOffsetUnits: -5,
  });
  disposables.push(unitPlane, stopLineMat);

  const dummy = new THREE.Object3D();

  if (allStripes.length > 0) {
    const stripeMesh = new THREE.InstancedMesh(unitPlane, whiteMat, allStripes.length);
    for (let i = 0; i < allStripes.length; i++) {
      const s = allStripes[i];
      dummy.position.set(s.x, s.y, s.z);
      dummy.rotation.set(0, s.yaw, 0);
      dummy.scale.set(s.width, 1, s.length);
      dummy.updateMatrix();
      stripeMesh.setMatrixAt(i, dummy.matrix);
    }
    stripeMesh.instanceMatrix.needsUpdate = true;
    stripeMesh.computeBoundingSphere();
    stripeMesh.frustumCulled = false;
    group.add(stripeMesh);
  }

  if (allStops.length > 0) {
    const sPos: number[] = [];
    const sNorm: number[] = [];
    const sUv: number[] = [];
    for (let i = 0; i < allStops.length; i++) {
      const sl = allStops[i];
      const fwdX = Math.sin(sl.yaw);
      const fwdZ = Math.cos(sl.yaw);
      const rightX = Math.cos(sl.yaw);
      const rightZ = -Math.sin(sl.yaw);
      const hw = sl.width * 0.5;
      const hd = sl.depth * 0.5;
      const ax = sl.x - rightX * hw - fwdX * hd;
      const az = sl.z - rightZ * hw - fwdZ * hd;
      const bx = sl.x + rightX * hw - fwdX * hd;
      const bz = sl.z + rightZ * hw - fwdZ * hd;
      const cx = sl.x + rightX * hw + fwdX * hd;
      const cz = sl.z + rightZ * hw + fwdZ * hd;
      const dx = sl.x - rightX * hw + fwdX * hd;
      const dz = sl.z - rightZ * hw + fwdZ * hd;
      // Guarantee upward +Y normal winding
      const crossY = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
      if (crossY < 0) {
        pushQuad(sPos, sNorm, sUv, ax, sl.y, az, bx, sl.y, bz, cx, sl.y, cz, dx, sl.y, dz, 0, 0, 1, 1);
      } else {
        pushQuad(sPos, sNorm, sUv, ax, sl.y, az, dx, sl.y, dz, cx, sl.y, cz, bx, sl.y, bz, 0, 0, 1, 1);
      }
    }
    const stopGeo = new THREE.BufferGeometry();
    stopGeo.setAttribute('position', new THREE.Float32BufferAttribute(sPos, 3));
    stopGeo.setAttribute('normal', new THREE.Float32BufferAttribute(sNorm, 3));
    stopGeo.setAttribute('uv', new THREE.Float32BufferAttribute(sUv, 2));
    const stopMesh = new THREE.Mesh(stopGeo, stopLineMat);
    stopMesh.frustumCulled = false;
    group.add(stopMesh);
    disposables.push(stopGeo);
  }

  return { group, disposables };
}

/**
 * InstancedMesh transparent Canvas-textured directional lane arrows on asphalt (~6m behind stop lines).
 */
function buildLaneArrowMeshes(
  arrows: LaneArrowSpec[],
  maxAniso: number
): {
  group: THREE.Group;
  materials: THREE.MeshBasicMaterial[];
  disposables: Array<{ dispose: () => void }>;
} {
  const group = new THREE.Group();
  const materials: THREE.MeshBasicMaterial[] = [];
  const disposables: Array<{ dispose: () => void }> = [];
  if (arrows.length === 0) return { group, materials, disposables };

  const texSet = createLaneArrowTextures(maxAniso);
  disposables.push(texSet);

  const arrowGeo = new THREE.PlaneGeometry(1.75, 4.65);
  arrowGeo.rotateX(-Math.PI / 2);
  disposables.push(arrowGeo);

  const buckets: Record<LaneArrowKind, LaneArrowSpec[]> = {
    straight: [],
    left: [],
    right: [],
    straight_left: [],
    straight_right: [],
  };
  for (const a of arrows) buckets[a.kind].push(a);

  const dummy = new THREE.Object3D();
  for (const kind of Object.keys(buckets) as LaneArrowKind[]) {
    const list = buckets[kind];
    if (list.length === 0) continue;
    const mat = new THREE.MeshBasicMaterial({
      map: texSet.byKind[kind],
      color: 0xf4f6f9,
      transparent: true,
      alphaTest: 0.06,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    materials.push(mat);
    disposables.push(mat);

    const mesh = new THREE.InstancedMesh(arrowGeo, mat, list.length);
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      dummy.position.set(a.x, a.y, a.z);
      dummy.rotation.set(0, a.yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    group.add(mesh);
  }

  return { group, materials, disposables };
}

/**
 * Builds overhead Chinese destination cantilevers (clearHeight >= 6.75m,
 * every pillar strictly >= 1.25m outside all road edges), red-ring speed limit signs,
 * and blue-white intersection street name blades.
 * STRICT RULE (v1.0.3): Every overhead signboard is a SOLID closed 0.14m BoxGeometry
 * (ZERO hollow slatted rear frames or C-channel grates!). Two-way main roads carry crisp
 * Chinese destination signage on BOTH front (+Z) and rear (-Z) faces; single-sided signs
 * have a solid opaque dark-gray aluminum backplate.
 */
function buildRoadSignageGroup(
  gantries: DestinationGantrySpec[],
  speedSigns: SpeedLimitSignSpec[],
  streetNameSigns: StreetNameSignSpec[],
  maxAniso: number,
  initialMode: LightingMode
): {
  group: THREE.Group;
  applyLighting: (mode: LightingMode) => void;
  disposables: Array<{ dispose: () => void }>;
} {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];
  const signBoardMats: THREE.MeshStandardMaterial[] = [];

  const steelMat = new THREE.MeshStandardMaterial({
    color: 0xaeb7c2,
    roughness: 0.46,
    metalness: 0.54,
    envMapIntensity: 0.35,
  });
  const baseFootingMat = new THREE.MeshStandardMaterial({
    color: 0x525a66,
    roughness: 0.85,
    metalness: 0.14,
  });
  // Solid opaque dark galvanized aluminum backplate (ZERO horizontal slats or gaps!)
  const signBackTex = createSignBackplateTexture(maxAniso);
  const signBackMat = new THREE.MeshStandardMaterial({
    color: 0xd0d7e0,
    map: signBackTex,
    roughness: 0.74,
    metalness: 0.24,
    envMapIntensity: 0.2,
  });
  const signBackMetalMat = new THREE.MeshStandardMaterial({
    color: 0x3b4450,
    roughness: 0.68,
    metalness: 0.3,
    envMapIntensity: 0.22,
  });
  disposables.push(steelMat, baseFootingMat, signBackTex, signBackMat, signBackMetalMat);

  const getSignEmissive = (mode: LightingMode) =>
    mode === 'night' ? 0.68 : mode === 'dusk' ? 0.34 : 0.08;
  const initEmissive = getSignEmissive(initialMode);

  // 1. Overhead Destination Cantilevers: top-hung single boom arm + solid closed 0.14m BoxGeometry board
  const pillarUnitGeo = new THREE.CylinderGeometry(0.22, 0.26, 1, 10);
  const footingGeo = new THREE.BoxGeometry(0.95, 0.72, 0.95);
  const boomArmGeo = new THREE.BoxGeometry(1, 0.26, 0.24);
  const topHangerGeo = new THREE.BoxGeometry(0.16, 0.22, 0.16);
  disposables.push(pillarUnitGeo, footingGeo, boomArmGeo, topHangerGeo);

  const SIGN_BOX_THICKNESS = 0.14;

  for (const g of gantries) {
    // Hard guard: verify valid Chinese lines & pillar BEFORE generating ANY frame/pole!
    const validLines = g.lines.filter((l) => hasValidChineseSignText(l.label));
    if (validLines.length === 0 || g.pillars.length === 0) continue;

    // Bind & validate non-empty Chinese destination texture BEFORE constructing any steel frame!
    const signTex = createDestinationSignTexture(g.theme, validLines, g.subtitle, maxAniso);
    const img = signTex?.image as { width?: number; height?: number } | undefined;
    if (!signTex || !img || !img.width || !img.height) {
      signTex?.dispose();
      continue;
    }

    const gGroup = new THREE.Group();
    const rightX = -g.fwdZ;
    const rightZ = g.fwdX;

    const boardW = Math.min(8.4, Math.max(5.8, g.roadWidth * 0.76));
    const boardH = boardW * (384 / 1024);
    const boardBottomY = g.y + g.clearHeight; // Strictly >= 6.75m above road surface
    const boardCenterY = boardBottomY + boardH * 0.5;
    const boomY = boardBottomY + boardH + 0.18; // Top-hung overhead boom strictly ABOVE signboard (never blocks rear text!)
    const pillarTopY = boomY + 0.28;

    // Grounded roadside steel pillar(s) strictly at verified world coordinates
    const pillarLocalXs: number[] = [];
    for (const p of g.pillars) {
      const span = placeVertical(pillarTopY, p.baseY);
      const col = new THREE.Mesh(pillarUnitGeo, steelMat);
      col.scale.set(1, span.height, 1);
      col.position.set(p.x, span.centerY, p.z);
      gGroup.add(col);

      const foot = new THREE.Mesh(footingGeo, baseFootingMat);
      foot.position.set(p.x, p.baseY + 0.36, p.z);
      foot.rotation.y = g.yaw;
      gGroup.add(foot);

      const lx = (p.x - g.x) * rightX + (p.z - g.z) * rightZ;
      pillarLocalXs.push(lx);
    }

    // Clean top-hung single-boom L-cantilever arm aligned with gantry heading (local +Z faces oncoming drivers)
    const truss = new THREE.Group();
    truss.position.set(g.x, 0, g.z);
    truss.rotation.y = g.yaw;

    let armStartX: number;
    let armEndX: number;
    if (g.structure === 'gantry' && pillarLocalXs.length >= 2) {
      armStartX = Math.min(pillarLocalXs[0], pillarLocalXs[1]);
      armEndX = Math.max(pillarLocalXs[0], pillarLocalXs[1]);
    } else {
      const px = pillarLocalXs[0] ?? g.cantileverSide * (g.roadWidth * 0.5 + 1.8);
      const tipX = -Math.sign(px || 1) * (boardW * 0.44);
      armStartX = Math.min(px, tipX);
      armEndX = Math.max(px, tipX);
    }
    const armSpan = Math.max(2.0, armEndX - armStartX);
    const armMidX = (armStartX + armEndX) * 0.5;

    const mainBoom = new THREE.Mesh(boomArmGeo, steelMat);
    mainBoom.scale.set(armSpan, 1, 1);
    mainBoom.position.set(armMidX, boomY, 0);
    truss.add(mainBoom);

    // Neat top suspension brackets connecting top-hung boom to top edge of the solid 0.14m sign box
    for (const hx of [-boardW * 0.32, boardW * 0.32]) {
      const hanger = new THREE.Mesh(topHangerGeo, steelMat);
      hanger.position.set(hx, boardBottomY + boardH + 0.08, 0);
      truss.add(hanger);
    }

    // Front (+Z) Chinese destination signboard material
    const frontSignMat = new THREE.MeshStandardMaterial({
      map: signTex,
      emissive: new THREE.Color(0xffffff),
      emissiveMap: signTex,
      emissiveIntensity: initEmissive,
      roughness: 0.42,
      metalness: 0.08,
    });
    signBoardMats.push(frontSignMat);
    disposables.push(signTex, frontSignMat);

    // Rear (-Z) face: either opposite-direction blue/green Chinese destination sign (two-way main roads)
    // OR solid opaque dark-gray aluminum panel (single-sided signs) — NEVER hollow slats!
    let rearFaceMat: THREE.MeshStandardMaterial = signBackMat;
    const validRearLines = g.rearSign?.lines.filter((l) => hasValidChineseSignText(l.label)) ?? [];
    if (g.rearSign && validRearLines.length > 0) {
      const rearTex = createDestinationSignTexture(
        g.rearSign.theme,
        validRearLines,
        g.rearSign.subtitle,
        maxAniso
      );
      const rearMat = new THREE.MeshStandardMaterial({
        map: rearTex,
        emissive: new THREE.Color(0xffffff),
        emissiveMap: rearTex,
        emissiveIntensity: initEmissive,
        roughness: 0.42,
        metalness: 0.08,
      });
      signBoardMats.push(rearMat);
      disposables.push(rearTex, rearMat);
      rearFaceMat = rearMat;
    }

    // Single SOLID CLOSED 0.14m-thick BoxGeometry signboard (completely opaque, zero gaps or slats!)
    // BoxGeometry face material order: [+X, -X, +Y, -Y, +Z (front), -Z (rear)]
    const signBoxGeo = new THREE.BoxGeometry(boardW, boardH, SIGN_BOX_THICKNESS);
    const signBoxMesh = new THREE.Mesh(signBoxGeo, [
      signBackMetalMat,
      signBackMetalMat,
      signBackMetalMat,
      signBackMetalMat,
      frontSignMat,
      rearFaceMat,
    ]);
    signBoxMesh.position.set(0, boardCenterY, 0);
    truss.add(signBoxMesh);

    disposables.push(signBoxGeo);
    gGroup.add(truss);
    group.add(gGroup);
  }

  // 2. Red-Ring Speed Limit Signs (60 / 50 / 40) via InstancedMesh (supports elevated bridgehead poles!)
  if (speedSigns.length > 0) {
    const poleUnitGeo = new THREE.CylinderGeometry(0.055, 0.07, 1, 8);
    const poleInst = new THREE.InstancedMesh(poleUnitGeo, steelMat, speedSigns.length);
    const backDiscGeo = new THREE.CylinderGeometry(0.51, 0.51, 0.04, 18);
    backDiscGeo.rotateX(Math.PI / 2);
    backDiscGeo.translate(0, 0, 0.05);
    const backInst = new THREE.InstancedMesh(backDiscGeo, signBackMetalMat, speedSigns.length);

    const dummy = new THREE.Object3D();
    const byLimit: Record<60 | 50 | 40, SpeedLimitSignSpec[]> = { 60: [], 50: [], 40: [] };
    for (let i = 0; i < speedSigns.length; i++) {
      const s = speedSigns[i];
      byLimit[s.limit].push(s);
      const faceY = s.signY ?? s.y + 3.05;
      const poleSpan = placeVertical(faceY + 0.4, s.y);

      dummy.position.set(s.x, poleSpan.centerY, s.z);
      dummy.rotation.set(0, s.yaw, 0);
      dummy.scale.set(1, poleSpan.height, 1);
      dummy.updateMatrix();
      poleInst.setMatrixAt(i, dummy.matrix);

      dummy.position.set(s.x, faceY, s.z);
      dummy.rotation.set(0, s.yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      backInst.setMatrixAt(i, dummy.matrix);
    }
    poleInst.instanceMatrix.needsUpdate = true;
    backInst.instanceMatrix.needsUpdate = true;
    group.add(poleInst, backInst);
    disposables.push(poleUnitGeo, backDiscGeo);

    const faceGeo = new THREE.PlaneGeometry(1.02, 1.02);
    faceGeo.translate(0, 0, 0.08);
    disposables.push(faceGeo);

    for (const lim of [60, 50, 40] as const) {
      const list = byLimit[lim];
      if (list.length === 0) continue;
      const tex = createSpeedLimitSignTexture(lim, maxAniso);
      const mat = new THREE.MeshStandardMaterial({
        map: tex,
        emissive: new THREE.Color(0xffffff),
        emissiveMap: tex,
        emissiveIntensity: initEmissive * 0.9,
        transparent: true,
        alphaTest: 0.35,
        roughness: 0.4,
        metalness: 0.06,
      });
      signBoardMats.push(mat);
      disposables.push(tex, mat);

      const inst = new THREE.InstancedMesh(faceGeo, mat, list.length);
      for (let i = 0; i < list.length; i++) {
        const s = list[i];
        const faceY = s.signY ?? s.y + 3.05;
        dummy.position.set(s.x, faceY, s.z);
        dummy.rotation.set(0, s.yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
      }
      inst.instanceMatrix.needsUpdate = true;
      group.add(inst);
    }
  }

  // 3. Small Blue-White Intersection Street Name Signs (strictly non-empty Chinese road names!)
  const validStreetSigns = streetNameSigns.filter((n) => hasValidChineseSignText(n.streetName));
  if (validStreetSigns.length > 0) {
    const sPoleGeo = new THREE.CylinderGeometry(0.048, 0.06, 3.1, 8);
    sPoleGeo.translate(0, 1.55, 0);
    const sPoleInst = new THREE.InstancedMesh(sPoleGeo, steelMat, validStreetSigns.length);
    const bladeGeo = new THREE.PlaneGeometry(1.68, 0.52);
    const bladeBackGeo = new THREE.BoxGeometry(1.72, 0.55, 0.05);
    disposables.push(sPoleGeo, bladeGeo, bladeBackGeo);

    const texCache = new Map<string, { tex: THREE.CanvasTexture; mat: THREE.MeshStandardMaterial }>();
    const dummy = new THREE.Object3D();

    for (let i = 0; i < validStreetSigns.length; i++) {
      const n = validStreetSigns[i];
      dummy.position.set(n.x, n.y, n.z);
      dummy.rotation.set(0, n.yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      sPoleInst.setMatrixAt(i, dummy.matrix);

      const cacheKey = `${n.streetName}|${n.arrow}|${n.district}`;
      let entry = texCache.get(cacheKey);
      if (!entry) {
        const tex = createStreetNameSignTexture(n.streetName, n.arrow, n.district, maxAniso);
        const mat = new THREE.MeshStandardMaterial({
          map: tex,
          emissive: new THREE.Color(0xffffff),
          emissiveMap: tex,
          emissiveIntensity: initEmissive * 0.85,
          roughness: 0.42,
          metalness: 0.05,
        });
        entry = { tex, mat };
        texCache.set(cacheKey, entry);
        signBoardMats.push(mat);
        disposables.push(tex, mat);
      }

      const bladeGroup = new THREE.Group();
      bladeGroup.position.set(n.x, n.y + 2.82, n.z);
      bladeGroup.rotation.y = n.yaw;

      const back = new THREE.Mesh(bladeBackGeo, signBackMetalMat);
      const front = new THREE.Mesh(bladeGeo, entry.mat);
      front.position.z = 0.032;
      const rear = new THREE.Mesh(bladeGeo, entry.mat);
      rear.position.z = -0.032;
      rear.rotation.y = Math.PI;
      bladeGroup.add(back, front, rear);
      group.add(bladeGroup);
    }
    sPoleInst.instanceMatrix.needsUpdate = true;
    group.add(sPoleInst);
  }

  return {
    group,
    applyLighting: (mode: LightingMode) => {
      const em = getSignEmissive(mode);
      for (const m of signBoardMats) {
        m.emissiveIntensity = em;
      }
    },
    disposables,
  };
}

export type FacadeBucketKey =
  | Exclude<BuildingCategory, 'hot'>
  | 'retGround'
  | 'comMech'
  | 'raffles'
  | 'theatre';

export interface RooftopPropCoord {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
}

export interface BuildingGeometryBundle {
  wallBuckets: Record<FacadeBucketKey, THREE.BufferGeometry | null>;
  roofsGeo: THREE.BufferGeometry | null;
  parapetsGeo: THREE.BufferGeometry | null;
  rooftopPenthouses: RooftopPropCoord[];
  rooftopWaterTanks: Array<{ x: number; y: number; z: number; r: number; h: number }>;
  rooftopHvacUnits: RooftopPropCoord[];
  beacons: Array<[number, number, number]>;
  stats: {
    elevatedTunnelBuildingCount: number;
    elevatedWithRetGroundCount: number;
    regularWallQuadCount: number;
    parapetBuildingCount: number;
  };
}

interface RawColorMeshAccum {
  pos: number[];
  norm: number[];
  uv: number[];
  col: number[];
}

function createColorAccum(): RawColorMeshAccum {
  return { pos: [], norm: [], uv: [], col: [] };
}

function finalizeColorAccum(acc: RawColorMeshAccum): THREE.BufferGeometry | null {
  if (acc.pos.length === 0) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(acc.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(acc.norm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(acc.uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(acc.col, 3));
  return g;
}

/**
 * Pushes a vertical outward-facing wall quad along CW-XZ edge (ax,az)->(bx,bz)
 * with STRICT real-world meter UV scaling:
 *   u in [0, edgeLen / tileW], v in [vStart, vStart + (yTop - yBot) / tileH].
 */
function pushRealScaleWallQuad(
  acc: RawColorMeshAccum,
  ax: number,
  az: number,
  bx: number,
  bz: number,
  yBot: number,
  yTop: number,
  outNx: number,
  outNz: number,
  edgeLen: number,
  tileW: number,
  tileH: number,
  vStart: number,
  tint: THREE.Color
): void {
  const h = yTop - yBot;
  if (h <= 0.02 || edgeLen <= 0.02) return;
  const u0 = 0;
  const u1 = edgeLen / tileW;
  const v0 = vStart;
  const v1 = vStart + h / tileH;

  // Outward-facing CCW triangles for CW-XZ edge A->B (normal = (outNx, 0, outNz)):
  // Tri 1: aBot, aTop, bTop; Tri 2: aBot, bTop, bBot
  acc.pos.push(
    ax, yBot, az,
    ax, yTop, az,
    bx, yTop, bz,
    ax, yBot, az,
    bx, yTop, bz,
    bx, yBot, bz
  );
  for (let i = 0; i < 6; i++) {
    acc.norm.push(outNx, 0, outNz);
    acc.col.push(tint.r, tint.g, tint.b);
  }
  acc.uv.push(
    u0, v0,
    u0, v1,
    u1, v1,
    u0, v0,
    u1, v1,
    u1, v0
  );
}

/**
 * Finds a guaranteed interior point inside building polygon `b.p` (never floats outside L/U shapes).
 */
function findSafeRoofPoint(
  b: NormalizedBuilding,
  offsetX = 0,
  offsetZ = 0
): [number, number] | null {
  const tx = b.cx + offsetX;
  const tz = b.cz + offsetZ;
  if (pointInRing2D(tx, tz, b.p)) return [tx, tz];
  if (offsetX === 0 && offsetZ === 0) {
    // Fallback probe grid inside bbox for concave L/U-shaped footprints
    for (const fx of [0.5, 0.32, 0.68, 0.22, 0.78]) {
      for (const fz of [0.5, 0.32, 0.68, 0.22, 0.78]) {
        const px = b.minX + (b.maxX - b.minX) * fx;
        const pz = b.minZ + (b.maxZ - b.minZ) * fz;
        if (pointInRing2D(px, pz, b.p)) return [px, pz];
      }
    }
  }
  return null;
}

/**
 * Builds merged skyscraper wall geometries with STRICT 16m x 16m (3.2m/floor) real-world meter UVs:
 * - Every building wall quad uses exact `edgeLen / 16.0` and `height / 16.0` (zero stretching on diagonal/tall walls).
 * - Non-elevated `ret` buildings get an independent 0..4.2m ground storefront band (`retGround`), while
 *   the 67 elevated "tunnel-through-building" structures (`baseY >= 7.6m`) strictly omit `retGround`.
 * - Tall `com`/`hot` skyscrapers insert a 3.2m dark mechanical louver floor every 12 floors (`38.4m`).
 * - Roofs receive perimeter parapet rim walls + 3 InstancedMesh prop sets (penthouses, water tanks, HVAC units).
 */
export function buildCategorizedBuildingGeometries(
  buildings: NormalizedBuilding[]
): BuildingGeometryBundle {
  const wallAccums: Record<FacadeBucketKey, RawColorMeshAccum> = {
    com: createColorAccum(),
    comMech: createColorAccum(),
    ret: createColorAccum(),
    retGround: createColorAccum(),
    res: createColorAccum(),
    pub: createColorAccum(),
    ind: createColorAccum(),
    raffles: createColorAccum(),
    theatre: createColorAccum(),
  };
  const roofAccum = createColorAccum();
  const parapetAccum = createColorAccum();
  const rooftopPenthouses: RooftopPropCoord[] = [];
  const rooftopWaterTanks: Array<{ x: number; y: number; z: number; r: number; h: number }> = [];
  const rooftopHvacUnits: RooftopPropCoord[] = [];
  const beacons: Array<[number, number, number]> = [];

  // 4-5 subtle natural Chongqing facade color variations per category so adjacent buildings never look identical
  const palettes: Record<Exclude<FacadeBucketKey, 'retGround' | 'comMech'>, number[]> = {
    com: [0xd2dfee, 0xc4d4e6, 0xe2d8c6, 0xb6c8dc, 0xd8d3cc],
    ret: [0xf4ede3, 0xe8e2d9, 0xeee1d3, 0xe2e7ee, 0xece6dc],
    res: [0xebe4d8, 0xd8dde3, 0xe3cbb9, 0xded5c8, 0xdad0c9],
    pub: [0xe2e4e8, 0xd6dce2, 0xe4dfd7, 0xd2dadf],
    ind: [0xc6c3bc, 0xb8bcc2, 0xcdc4b8, 0xbab7b0],
    raffles: [0xf2f8ff],
    theatre: [0xe6fbfb],
  };
  const retGroundPal = [0xf2f2f2, 0xe8eaee, 0xf0ece6, 0xe4e8ec];
  const comMechTint = new THREE.Color(0xc8d0da);
  const roofTint = new THREE.Color(0x464c58);
  const soffitTint = new THREE.Color(0x3a404c);

  let elevatedTunnelBuildingCount = 0;
  let elevatedWithRetGroundCount = 0;
  let regularWallQuadCount = 0;
  let parapetBuildingCount = 0;

  for (let idx = 0; idx < buildings.length; idx++) {
    const b = buildings[idx];
    if (b.p.length < 3) continue;
    // Skip buildings obstructing an open tunnel portal's 22m outward clearance corridor
    if (b.tunnelClearance === 'portal_removed') continue;
    // Crystal skybridge and Jiefangbei Monument Tower are built as dedicated architectural landmarks
    if (b.isFloatingSkybridge || isJiefangbeiMonumentBuilding(b)) continue;

    // Tunnel-through-building ("隧道穿樓"): preserve exact raised baseY >= 7.6m (or 8.55m)
    const isElevatedOverTunnel = b.tunnelClearance === 'elevated';
    const renderBaseY = isElevatedOverTunnel
      ? Math.max(b.baseY ?? TUNNEL_BUILDING_BASE_Y, TUNNEL_INNER_HEIGHT + 0.75)
      : 0;
    const extrudeDepth = b.height - renderBaseY;
    // Low single-story sheds entirely submerged beneath tunnel roof height are omitted
    if (isElevatedOverTunnel && extrudeDepth < 1.5) continue;
    if (isElevatedOverTunnel) elevatedTunnelBuildingCount++;

    const poly = ensureClockwiseXZ(b.p);

    let primaryBucket: Exclude<FacadeBucketKey, 'retGround' | 'comMech'>;
    if (b.isRafflesTower) primaryBucket = 'raffles';
    else if (b.isGrandTheatre) primaryBucket = 'theatre';
    else if (b.category === 'hot') primaryBucket = 'com';
    else primaryBucket = b.category;

    const pal = palettes[primaryBucket];
    const tintSeed = Math.floor(Math.abs(b.cx * 7.13 + b.cz * 13.37 + idx * 3));
    const tint = new THREE.Color(pal[tintSeed % pal.length]);
    const retGroundTint = new THREE.Color(retGroundPal[tintSeed % retGroundPal.length]);
    const parapetTint = tint.clone().multiplyScalar(0.84);

    // 1. SIDE WALLS with STRICT 16m x 16m (5 floors x 3.2m) world-meter UVs along every polygon edge
    const hasParapet =
      b.height >= 12 &&
      !b.isGrandTheatre &&
      !(b.isRafflesTower && b.height < 40);
    if (hasParapet) parapetBuildingCount++;
    const parapetH = b.isRafflesTower ? 3.8 : b.height >= 40 ? 1.1 : 0.72;
    const parapetThick = b.isRafflesTower ? 0.55 : 0.42;

    for (let ei = 0; ei < poly.length; ei++) {
      const [ax, az] = poly[ei];
      const [bx, bz] = poly[(ei + 1) % poly.length];
      const dx = bx - ax;
      const dz = bz - az;
      const edgeLen = Math.hypot(dx, dz);
      if (edgeLen < 0.08) continue;

      const ux = dx / edgeLen;
      const uz = dz / edgeLen;
      const outNx = uz;
      const outNz = -ux;

      if (primaryBucket === 'ret') {
        if (!isElevatedOverTunnel && renderBaseY < 0.1) {
          // Ground-floor retail storefront (0m .. 4.2m) ONLY on ground-anchored retail buildings
          const gfTop = Math.min(b.height, RETAIL_GROUND_FLOOR_HEIGHT);
          pushRealScaleWallQuad(
            wallAccums.retGround,
            ax, az, bx, bz,
            0, gfTop,
            outNx, outNz, edgeLen,
            FACADE_TILE_METERS, RETAIL_GROUND_FLOOR_HEIGHT,
            0, retGroundTint
          );
          if (b.height > RETAIL_GROUND_FLOOR_HEIGHT + 0.05) {
            pushRealScaleWallQuad(
              wallAccums.ret,
              ax, az, bx, bz,
              RETAIL_GROUND_FLOOR_HEIGHT, b.height,
              outNx, outNz, edgeLen,
              FACADE_TILE_METERS, FACADE_TILE_METERS,
              0, tint
            );
            regularWallQuadCount++;
          }
        } else {
          // Elevated tunnel-through retail building: NEVER emit ground storefront or awning
          pushRealScaleWallQuad(
            wallAccums.ret,
            ax, az, bx, bz,
            renderBaseY, b.height,
            outNx, outNz, edgeLen,
            FACADE_TILE_METERS, FACADE_TILE_METERS,
            0, tint
          );
          regularWallQuadCount++;
        }
      } else if (primaryBucket === 'com' && extrudeDepth >= COM_MECH_FLOOR_INTERVAL_METERS + 4.0) {
        // Tall commercial/hotel towers: insert a crisp 3.2m dark mechanical refuge louver band every 12 floors (38.4m)
        let curY = renderBaseY;
        let nextMechY =
          Math.ceil((renderBaseY + 12.0) / COM_MECH_FLOOR_INTERVAL_METERS) *
          COM_MECH_FLOOR_INTERVAL_METERS;
        while (curY < b.height - 0.05) {
          const mechTop = nextMechY + FACADE_FLOOR_HEIGHT;
          if (nextMechY > curY + 0.5 && mechTop < b.height - 2.4) {
            pushRealScaleWallQuad(
              wallAccums.com,
              ax, az, bx, bz,
              curY, nextMechY,
              outNx, outNz, edgeLen,
              FACADE_TILE_METERS, FACADE_TILE_METERS,
              (curY - renderBaseY) / FACADE_TILE_METERS,
              tint
            );
            regularWallQuadCount++;
            pushRealScaleWallQuad(
              wallAccums.comMech,
              ax, az, bx, bz,
              nextMechY, mechTop,
              outNx, outNz, edgeLen,
              FACADE_TILE_METERS, FACADE_FLOOR_HEIGHT,
              0,
              comMechTint
            );
            curY = mechTop;
            nextMechY += COM_MECH_FLOOR_INTERVAL_METERS;
          } else {
            pushRealScaleWallQuad(
              wallAccums.com,
              ax, az, bx, bz,
              curY, b.height,
              outNx, outNz, edgeLen,
              FACADE_TILE_METERS, FACADE_TILE_METERS,
              (curY - renderBaseY) / FACADE_TILE_METERS,
              tint
            );
            regularWallQuadCount++;
            break;
          }
        }
      } else {
        // Strict 16m x 16m real-meter scale (5 floors x 3.2m) for res, pub, ind, com (<42m), raffles, theatre
        pushRealScaleWallQuad(
          wallAccums[primaryBucket],
          ax, az, bx, bz,
          renderBaseY, b.height,
          outNx, outNz, edgeLen,
          FACADE_TILE_METERS, FACADE_TILE_METERS,
          0,
          tint
        );
        regularWallQuadCount++;
      }

      // 2. ROOF PARAPET RIM WALL (女兒牆收邊) inset strictly INSIDE building footprint
      if (hasParapet && edgeLen >= 1.2) {
        const inNx = -outNx;
        const inNz = -outNz;
        const iAx = ax + inNx * parapetThick;
        const iAz = az + inNz * parapetThick;
        const iBx = bx + inNx * parapetThick;
        const iBz = bz + inNz * parapetThick;
        const pBot = b.height;
        const pTop = b.height + parapetH;

        // Outer parapet vertical face
        pushRealScaleWallQuad(
          parapetAccum,
          ax, az, bx, bz,
          pBot, pTop,
          outNx, outNz, edgeLen,
          8.0, 2.0, 0, parapetTint
        );
        // Inner parapet vertical face (reversed edge for inward normal)
        pushRealScaleWallQuad(
          parapetAccum,
          iBx, iBz, iAx, iAz,
          pBot, pTop,
          inNx, inNz, edgeLen,
          8.0, 2.0, 0, roofTint
        );
        // Parapet top coping cap (+Y upward)
        const copTint = tint.clone().multiplyScalar(0.95);
        parapetAccum.pos.push(
          ax, pTop, az,
          iAx, pTop, iAz,
          iBx, pTop, iBz,
          ax, pTop, az,
          iBx, pTop, iBz,
          bx, pTop, bz
        );
        for (let k = 0; k < 6; k++) {
          parapetAccum.norm.push(0, 1, 0);
          parapetAccum.col.push(copTint.r, copTint.g, copTint.b);
        }
        parapetAccum.uv.push(0, 0, 0, 1, 1, 1, 0, 0, 1, 1, 1, 0);
      }
    }

    // 3. ROOF CAP (+Y) & SOLID UNDERSIDE SOFFIT (-Y for the 67 elevated tunnel-through buildings)
    const shape = new THREE.Shape();
    shape.moveTo(poly[0][0], -poly[0][1]);
    for (let i = 1; i < poly.length; i++) {
      shape.lineTo(poly[i][0], -poly[i][1]);
    }
    shape.closePath();

    const capGeo = new THREE.ShapeGeometry(shape, 1);
    capGeo.rotateX(-Math.PI / 2);
    const capPos = capGeo.attributes.position as THREE.BufferAttribute;
    const capIdx = capGeo.index;
    const triCount = capIdx ? Math.floor(capIdx.count / 3) : Math.floor(capPos.count / 3);

    for (let t = 0; t < triCount; t++) {
      const i0 = capIdx ? capIdx.getX(t * 3) : t * 3;
      const i1 = capIdx ? capIdx.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = capIdx ? capIdx.getX(t * 3 + 2) : t * 3 + 2;
      const x0 = capPos.getX(i0), z0 = capPos.getZ(i0);
      const x1 = capPos.getX(i1), z1 = capPos.getZ(i1);
      const x2 = capPos.getX(i2), z2 = capPos.getZ(i2);
      const crossY = (x1 - x0) * (z2 - z0) - (z1 - z0) * (x2 - x0);

      // Guaranteed +Y upward roof cap at y = b.height
      if (crossY < 0) {
        roofAccum.pos.push(x0, b.height, z0, x1, b.height, z1, x2, b.height, z2);
      } else {
        roofAccum.pos.push(x0, b.height, z0, x2, b.height, z2, x1, b.height, z1);
      }
      for (let k = 0; k < 3; k++) {
        roofAccum.norm.push(0, 1, 0);
        roofAccum.col.push(roofTint.r, roofTint.g, roofTint.b);
      }
      roofAccum.uv.push(x0 * 0.05, z0 * 0.05, x1 * 0.05, z1 * 0.05, x2 * 0.05, z2 * 0.05);

      // Guaranteed -Y downward concrete underside soffit for lifted tunnel-through buildings
      if (renderBaseY > 0.1) {
        if (crossY >= 0) {
          roofAccum.pos.push(x0, renderBaseY, z0, x1, renderBaseY, z1, x2, renderBaseY, z2);
        } else {
          roofAccum.pos.push(x0, renderBaseY, z0, x2, renderBaseY, z2, x1, renderBaseY, z1);
        }
        for (let k = 0; k < 3; k++) {
          roofAccum.norm.push(0, -1, 0);
          roofAccum.col.push(soffitTint.r, soffitTint.g, soffitTint.b);
        }
        roofAccum.uv.push(x0 * 0.05, z0 * 0.05, x1 * 0.05, z1 * 0.05, x2 * 0.05, z2 * 0.05);
      }
    }
    capGeo.dispose();

    // 4. INSTANCED ROOFTOP PROPS (penthouses, cylindrical water tanks, HVAC units) — strictly inside roof polygon
    if (b.height >= 14 && !b.isGrandTheatre && b.area >= 90) {
      const bw = b.maxX - b.minX;
      const bd = b.maxZ - b.minZ;
      const mainPt = findSafeRoofPoint(b, 0, 0);

      if (mainPt) {
        const [mx, mz] = mainPt;
        if (b.height >= 20 && !b.isRafflesTower) {
          const capW = Math.min(11.5, Math.max(3.2, bw * 0.24));
          const capD = Math.min(11.5, Math.max(3.2, bd * 0.24));
          const capH = b.height > 90 ? 4.4 + (idx % 3) * 1.1 : 2.4 + (idx % 3) * 0.65;
          rooftopPenthouses.push({
            x: mx,
            y: b.height + capH * 0.5,
            z: mz,
            sx: capW,
            sy: capH,
            sz: capD,
          });
          if (b.height > 36) {
            beacons.push([mx, b.height + capH + 1.15, mz]);
          }
        } else if (b.isRafflesTower && b.height >= 240) {
          beacons.push([mx, b.height + 5.2, mz]);
        }

        // Cylindrical rooftop water tank on residential / retail / low-mid buildings
        if (
          (b.category === 'res' || b.category === 'ret' || b.category === 'ind') &&
          b.height <= 145 &&
          bw >= 10 &&
          bd >= 10
        ) {
          const offX = (idx % 2 === 0 ? 1 : -1) * Math.min(4.2, bw * 0.18);
          const offZ = (idx % 3 === 0 ? 1 : -1) * Math.min(4.2, bd * 0.18);
          const wtPt = findSafeRoofPoint(b, offX, offZ);
          if (wtPt) {
            const wtR = 1.05 + (idx % 3) * 0.28;
            const wtH = 2.2 + (idx % 3) * 0.55;
            rooftopWaterTanks.push({
              x: wtPt[0],
              y: b.height + wtH * 0.5,
              z: wtPt[1],
              r: wtR,
              h: wtH,
            });
          }
        }

        // Compact HVAC chiller units on commercial, hotel, retail, public, and taller residential roofs
        if (!b.isRafflesTower && bw >= 11 && bd >= 11) {
          const hOffX = (idx % 2 === 0 ? -1 : 1) * Math.min(5.2, bw * 0.2);
          const hOffZ = (idx % 3 === 1 ? -1 : 1) * Math.min(4.6, bd * 0.18);
          const hPt = findSafeRoofPoint(b, hOffX, hOffZ);
          if (hPt) {
            const hH = 1.35 + (idx % 2) * 0.35;
            rooftopHvacUnits.push({
              x: hPt[0],
              y: b.height + hH * 0.5,
              z: hPt[1],
              sx: 2.3,
              sy: hH,
              sz: 1.55,
            });
            const hPt2 = findSafeRoofPoint(b, hOffX + 2.8, hOffZ);
            if (hPt2 && b.area >= 320) {
              rooftopHvacUnits.push({
                x: hPt2[0],
                y: b.height + hH * 0.5,
                z: hPt2[1],
                sx: 2.1,
                sy: hH,
                sz: 1.45,
              });
            }
          }
        }
      }
    }
  }

  return {
    wallBuckets: {
      com: finalizeColorAccum(wallAccums.com),
      comMech: finalizeColorAccum(wallAccums.comMech),
      ret: finalizeColorAccum(wallAccums.ret),
      retGround: finalizeColorAccum(wallAccums.retGround),
      res: finalizeColorAccum(wallAccums.res),
      pub: finalizeColorAccum(wallAccums.pub),
      ind: finalizeColorAccum(wallAccums.ind),
      raffles: finalizeColorAccum(wallAccums.raffles),
      theatre: finalizeColorAccum(wallAccums.theatre),
    },
    roofsGeo: finalizeColorAccum(roofAccum),
    parapetsGeo: finalizeColorAccum(parapetAccum),
    rooftopPenthouses,
    rooftopWaterTanks,
    rooftopHvacUnits,
    beacons,
    stats: {
      elevatedTunnelBuildingCount,
      elevatedWithRetGroundCount,
      regularWallQuadCount,
      parapetBuildingCount,
    },
  };
}

/**
 * Builds ALL wall-mounted Chinese Chongqing shop signs (horizontal fascia + vertical neon blades)
 * into just 3 draw calls using 2 shared 1024x1024 Texture Atlases (ZERO blank color blocks!).
 */
function buildWallShopSignsGroup(
  shopSigns: ShopSignSpec[],
  maxAniso: number,
  initialMode: LightingMode
): {
  group: THREE.Group;
  applyLighting: (mode: LightingMode) => void;
  disposables: Array<{ dispose: () => void }>;
} {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];
  if (shopSigns.length === 0) {
    return { group, applyLighting: () => {}, disposables };
  }

  const atlases = createShopSignAtlases(maxAniso);
  disposables.push(atlases);

  const getEm = (mode: LightingMode) =>
    mode === 'night' ? 1.25 : mode === 'dusk' ? 0.55 : 0.08;

  const hFaceMat = new THREE.MeshStandardMaterial({
    map: atlases.horizontalMap,
    emissive: new THREE.Color(0xffffff),
    emissiveMap: atlases.horizontalMap,
    emissiveIntensity: getEm(initialMode),
    roughness: 0.36,
    metalness: 0.04,
    envMapIntensity: 0.18,
  });
  const vFaceMat = new THREE.MeshStandardMaterial({
    map: atlases.verticalMap,
    emissive: new THREE.Color(0xffffff),
    emissiveMap: atlases.verticalMap,
    emissiveIntensity: getEm(initialMode),
    roughness: 0.34,
    metalness: 0.04,
    envMapIntensity: 0.18,
  });
  const housingMat = new THREE.MeshStandardMaterial({
    color: 0x222730,
    roughness: 0.56,
    metalness: 0.45,
  });
  disposables.push(hFaceMat, vFaceMat, housingMat);

  const hPos: number[] = [];
  const hNorm: number[] = [];
  const hUv: number[] = [];

  const vPos: number[] = [];
  const vNorm: number[] = [];
  const vUv: number[] = [];

  const bPos: number[] = [];
  const bNorm: number[] = [];
  const bUv: number[] = [];

  const pushTexturedQuad = (
    pos: number[],
    norm: number[],
    uv: number[],
    bl: [number, number, number],
    br: [number, number, number],
    tr: [number, number, number],
    tl: [number, number, number],
    nx: number,
    ny: number,
    nz: number,
    u0: number,
    vBot: number,
    u1: number,
    vTop: number
  ) => {
    pos.push(...bl, ...br, ...tr, ...bl, ...tr, ...tl);
    for (let i = 0; i < 6; i++) norm.push(nx, ny, nz);
    uv.push(u0, vBot, u1, vBot, u1, vTop, u0, vBot, u1, vTop, u0, vTop);
  };

  for (const s of shopSigns) {
    if (s.kind === 'horizontal') {
      const col = s.slotIndex % SHOP_SIGN_ATLAS_H_COLS;
      const row = Math.floor(s.slotIndex / SHOP_SIGN_ATLAS_H_COLS);
      const padU = 5 / 1024;
      const padV = 5 / 1024;
      const u0 = col / SHOP_SIGN_ATLAS_H_COLS + padU;
      const u1 = (col + 1) / SHOP_SIGN_ATLAS_H_COLS - padU;
      const vTop = 1 - (row / SHOP_SIGN_ATLAS_H_ROWS + padV);
      const vBot = 1 - ((row + 1) / SHOP_SIGN_ATLAS_H_ROWS - padV);

      const hw = s.width * 0.5;
      // s.x sits at wall + 0.08m; housing spans wall -0.02m .. +0.132m (zero air gap!)
      // and luminous acrylic sign face sits strictly at wall + 0.14m (s.x + 0.06m)
      const boxCenterX = s.x - s.outNx * 0.024;
      const boxCenterZ = s.z - s.outNz * 0.024;
      const fx = s.x + s.outNx * 0.06;
      const fz = s.z + s.outNz * 0.06;

      // Left-to-right un-mirrored text from outside viewer looking at wall:
      // Left edge (u=0) is +u tangent (toward B), Right edge (u=1) is -u tangent (toward A)
      const bl: [number, number, number] = [fx + s.ux * hw, s.bottomY, fz + s.uz * hw];
      const br: [number, number, number] = [fx - s.ux * hw, s.bottomY, fz - s.uz * hw];
      const tr: [number, number, number] = [fx - s.ux * hw, s.topY, fz - s.uz * hw];
      const tl: [number, number, number] = [fx + s.ux * hw, s.topY, fz + s.uz * hw];

      pushTexturedQuad(
        hPos, hNorm, hUv,
        bl, br, tr, tl,
        s.outNx, 0, s.outNz,
        u0, vBot, u1, vTop
      );

      // Solid 0.15m aluminum lightbox housing embedded 2cm into wall so ZERO air gap is ever visible
      const yaw = Math.atan2(s.outNx, s.outNz);
      pushBox(bPos, bNorm, bUv, boxCenterX, s.y, boxCenterZ, s.width + 0.08, s.height + 0.08, 0.152, yaw);
    } else {
      const col = s.slotIndex % SHOP_SIGN_ATLAS_V_COLS;
      const row = Math.floor(s.slotIndex / SHOP_SIGN_ATLAS_V_COLS);
      const padU = 5 / 1024;
      const padV = 5 / 1024;
      const u0 = col / SHOP_SIGN_ATLAS_V_COLS + padU;
      const u1 = (col + 1) / SHOP_SIGN_ATLAS_V_COLS - padU;
      const vTop = 1 - (row / SHOP_SIGN_ATLAS_V_ROWS + padV);
      const vBot = 1 - ((row + 1) / SHOP_SIGN_ATLAS_V_ROWS - padV);

      const hProj = s.width * 0.5;
      const halfThick = 0.065;
      const innerX = s.x - s.outNx * hProj;
      const innerZ = s.z - s.outNz * hProj;
      const outerX = s.x + s.outNx * hProj;
      const outerZ = s.z + s.outNz * hProj;

      // Side +u (facing drivers along -u): viewer right = +outN (inner -> outer)
      const off1 = halfThick + 0.01;
      pushTexturedQuad(
        vPos, vNorm, vUv,
        [innerX + s.ux * off1, s.bottomY, innerZ + s.uz * off1],
        [outerX + s.ux * off1, s.bottomY, outerZ + s.uz * off1],
        [outerX + s.ux * off1, s.topY, outerZ + s.uz * off1],
        [innerX + s.ux * off1, s.topY, innerZ + s.uz * off1],
        s.ux, 0, s.uz,
        u0, vBot, u1, vTop
      );

      // Side -u (facing drivers along +u): viewer right = -outN (outer -> inner)
      pushTexturedQuad(
        vPos, vNorm, vUv,
        [outerX - s.ux * off1, s.bottomY, outerZ - s.uz * off1],
        [innerX - s.ux * off1, s.bottomY, innerZ - s.uz * off1],
        [innerX - s.ux * off1, s.topY, innerZ - s.uz * off1],
        [outerX - s.ux * off1, s.topY, outerZ - s.uz * off1],
        -s.ux, 0, -s.uz,
        u0, vBot, u1, vTop
      );

      // Dark metallic blade frame + stout mounting brackets anchored solidly into building wall
      const yaw = Math.atan2(s.outNx, s.outNz);
      pushBox(bPos, bNorm, bUv, s.x, s.y, s.z, halfThick * 2, s.height + 0.06, s.width + 0.04, yaw);
      const brkX = innerX - s.outNx * 0.04;
      const brkZ = innerZ - s.outNz * 0.04;
      pushBox(bPos, bNorm, bUv, brkX, s.topY - 0.24, brkZ, 0.12, 0.10, 0.22, yaw);
      pushBox(bPos, bNorm, bUv, brkX, s.bottomY + 0.24, brkZ, 0.12, 0.10, 0.22, yaw);
    }
  }

  const makeGeo = (p: number[], n: number[], u: number[]) => {
    if (p.length === 0) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(u, 2));
    return g;
  };

  const hGeo = makeGeo(hPos, hNorm, hUv);
  if (hGeo) {
    group.add(new THREE.Mesh(hGeo, hFaceMat));
    disposables.push(hGeo);
  }
  const vGeo = makeGeo(vPos, vNorm, vUv);
  if (vGeo) {
    group.add(new THREE.Mesh(vGeo, vFaceMat));
    disposables.push(vGeo);
  }
  const bGeo = makeGeo(bPos, bNorm, bUv);
  if (bGeo) {
    group.add(new THREE.Mesh(bGeo, housingMat));
    disposables.push(bGeo);
  }

  return {
    group,
    applyLighting: (mode: LightingMode) => {
      const em = getEm(mode);
      hFaceMat.emissiveIntensity = em;
      vFaceMat.emissiveIntensity = em;
    },
    disposables,
  };
}

/**
 * Landmark 1: Raffles City Chongqing "The Crystal" Curved Skybridge (水晶連廊) +
 * elevated glass connector bridges to T3N & T4N + warm-white & cyan tech light bands.
 */
function buildRafflesCrystalLandmark(
  buildings: NormalizedBuilding[],
  crystalMat: THREE.MeshStandardMaterial,
  initialMode: LightingMode
): {
  group: THREE.Group;
  applyLighting: (mode: LightingMode) => void;
  disposables: Array<{ dispose: () => void }>;
  connectorCount: number;
} {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];
  const sb = buildings.find((b) => b.isFloatingSkybridge);
  if (!sb || sb.p.length < 3) {
    return { group, applyLighting: () => {}, disposables, connectorCount: 0 };
  }

  const yBase = 250.0; // Sits squarely atop the four 250m towers (T2, T3S, T4S, T5)
  const yTop = 274.0;
  const poly = ensureClockwiseXZ(sb.p);

  const wallPos: number[] = [];
  const wallNorm: number[] = [];
  const wallUv: number[] = [];

  const cyanBandPos: number[] = [];
  const cyanBandNorm: number[] = [];
  const cyanBandUv: number[] = [];

  const warmBandPos: number[] = [];
  const warmBandNorm: number[] = [];
  const warmBandUv: number[] = [];

  const silverCapPos: number[] = [];
  const silverCapNorm: number[] = [];
  const silverCapUv: number[] = [];

  // 1. Curved glass diagrid side walls + upper cyan & lower warm-white glowing LED ribbons
  let distAccum = 0;
  for (let i = 0; i < poly.length; i++) {
    const [ax, az] = poly[i];
    const [bx, bz] = poly[(i + 1) % poly.length];
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz);
    if (len < 0.2) continue;
    const outNx = dz / len;
    const outNz = -dx / len;
    const u0 = distAccum / FACADE_TILE_METERS;
    const u1 = (distAccum + len) / FACADE_TILE_METERS;
    distAccum += len;
    const v1 = (yTop - yBase) / FACADE_TILE_METERS;

    // Main curved conservatory crystal glass wall
    wallPos.push(
      ax, yBase, az,
      ax, yTop, az,
      bx, yTop, bz,
      ax, yBase, az,
      bx, yTop, bz,
      bx, yBase, bz
    );
    for (let k = 0; k < 6; k++) wallNorm.push(outNx, 0, outNz);
    wallUv.push(u0, 0, u0, v1, u1, v1, u0, 0, u1, v1, u1, 0);

    // Proud upper cyan-white crystal cornice LED ribbon (y = 270.8 .. 274.4, bold 3.6m ribbon)
    const off = 0.36;
    const cAx = ax + outNx * off, cAz = az + outNz * off;
    const cBx = bx + outNx * off, cBz = bz + outNz * off;
    cyanBandPos.push(
      cAx, yTop - 3.2, cAz,
      cAx, yTop + 0.4, cAz,
      cBx, yTop + 0.4, cBz,
      cAx, yTop - 3.2, cAz,
      cBx, yTop + 0.4, cBz,
      cBx, yTop - 3.2, cBz
    );
    for (let k = 0; k < 6; k++) cyanBandNorm.push(outNx, 0, outNz);
    cyanBandUv.push(0, 0, 0, 1, 1, 1, 0, 0, 1, 1, 1, 0);

    // Proud lower warm champagne-gold soffit light band (y = 249.4 .. 254.2, bold 4.8m ribbon)
    warmBandPos.push(
      cAx, yBase - 0.6, cAz,
      cAx, yBase + 4.2, cAz,
      cBx, yBase + 4.2, cBz,
      cAx, yBase - 0.6, cAz,
      cBx, yBase + 4.2, cBz,
      cBx, yBase - 0.6, cBz
    );
    for (let k = 0; k < 6; k++) warmBandNorm.push(outNx, 0, outNz);
    warmBandUv.push(0, 0, 0, 1, 1, 1, 0, 0, 1, 1, 1, 0);
  }

  // 2. Curved top skylight canopy & bottom closed metallic soffit of the Crystal
  const sbShape = new THREE.Shape();
  sbShape.moveTo(poly[0][0], -poly[0][1]);
  for (let i = 1; i < poly.length; i++) sbShape.lineTo(poly[i][0], -poly[i][1]);
  sbShape.closePath();

  const capGeo = new THREE.ShapeGeometry(sbShape, 1);
  capGeo.rotateX(-Math.PI / 2);
  const capPos = capGeo.attributes.position as THREE.BufferAttribute;
  const capIdx = capGeo.index;
  const triCount = capIdx ? Math.floor(capIdx.count / 3) : Math.floor(capPos.count / 3);
  for (let t = 0; t < triCount; t++) {
    const i0 = capIdx ? capIdx.getX(t * 3) : t * 3;
    const i1 = capIdx ? capIdx.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = capIdx ? capIdx.getX(t * 3 + 2) : t * 3 + 2;
    const x0 = capPos.getX(i0), z0 = capPos.getZ(i0);
    const x1 = capPos.getX(i1), z1 = capPos.getZ(i1);
    const x2 = capPos.getX(i2), z2 = capPos.getZ(i2);
    const crossY = (x1 - x0) * (z2 - z0) - (z1 - z0) * (x2 - x0);

    // Top skylight roof (+Y)
    if (crossY < 0) silverCapPos.push(x0, yTop, z0, x1, yTop, z1, x2, yTop, z2);
    else silverCapPos.push(x0, yTop, z0, x2, yTop, z2, x1, yTop, z1);
    for (let k = 0; k < 3; k++) silverCapNorm.push(0, 1, 0);
    silverCapUv.push(x0 / 16, z0 / 16, x1 / 16, z1 / 16, x2 / 16, z2 / 16);

    // Bottom closed metallic belly (-Y, visible looking up from Nanbin Rd, Qiansimen Bridge & Chaotianmen)
    if (crossY >= 0) silverCapPos.push(x0, yBase, z0, x1, yBase, z1, x2, yBase, z2);
    else silverCapPos.push(x0, yBase, z0, x2, yBase, z2, x1, yBase, z1);
    for (let k = 0; k < 3; k++) silverCapNorm.push(0, -1, 0);
    silverCapUv.push(x0 / 16, z0 / 16, x1 / 16, z1 / 16, x2 / 16, z2 / 16);
  }
  capGeo.dispose();

  // 3. Two elevated sky-connector glass bridges linking T3S->T3N and T4S->T4N (real Raffles Chongqing layout!)
  const findTower = (prefix: string) =>
    buildings.find((b) => b.isRafflesTower && b.name && b.name.startsWith(prefix));
  const pairs: Array<[NormalizedBuilding | undefined, NormalizedBuilding | undefined]> = [
    [findTower('T3S'), findTower('T3N')],
    [findTower('T4S'), findTower('T4N')],
  ];
  let connectorCount = 0;
  for (const [fromT, toT] of pairs) {
    if (!fromT || !toT) continue;
    const dx = toT.cx - fromT.cx;
    const dz = toT.cz - fromT.cz;
    const len = Math.hypot(dx, dz);
    if (len < 10) continue;
    const midX = (fromT.cx + toT.cx) * 0.5;
    const midZ = (fromT.cz + toT.cz) * 0.5;
    const yaw = Math.atan2(dx, dz);
    const connW = 13.5;
    const connH = 12.5;
    const connY = 259.5;
    // Closed crystal connector tube
    pushBox(wallPos, wallNorm, wallUv, midX, connY, midZ, connW, connH, len, yaw);
    // Glowing cyan-white upper & champagne-gold lower light bands along connector flanks
    pushBox(cyanBandPos, cyanBandNorm, cyanBandUv, midX, connY + connH * 0.5 - 0.6, midZ, connW + 0.7, 2.2, len * 0.95, yaw);
    pushBox(warmBandPos, warmBandNorm, warmBandUv, midX, connY - connH * 0.5 + 0.6, midZ, connW + 0.7, 2.6, len * 0.95, yaw);
    connectorCount++;
  }

  // 4. Sculpted curved silver-glass skylight crown spine running across T2 -> T3S -> T4S -> T5
  const arcTowers = ['T2', 'T3S', 'T4S', 'T5']
    .map(findTower)
    .filter((t): t is NormalizedBuilding => Boolean(t));
  for (let i = 0; i < arcTowers.length - 1; i++) {
    const a = arcTowers[i];
    const b = arcTowers[i + 1];
    const dx = b.cx - a.cx;
    const dz = b.cz - a.cz;
    const len = Math.hypot(dx, dz);
    if (len < 8) continue;
    const mx = (a.cx + b.cx) * 0.5;
    const mz = (a.cz + b.cz) * 0.5;
    const yaw = Math.atan2(dx, dz);
    // Gently arched glass conservatory roof ridge atop the Crystal
    pushBox(silverCapPos, silverCapNorm, silverCapUv, mx, yTop + 2.4, mz, 16.5, 4.8, len + 18, yaw);
    pushBox(cyanBandPos, cyanBandNorm, cyanBandUv, mx, yTop + 5.0, mz, 3.8, 2.0, len + 16, yaw);
  }

  // 5. Night/Dusk 3D horizontal architectural tech LED bands wrapping every tall Raffles tower
  // (T1..T6 / T3N / T3S / T4N / T4S) so horizontal light ribbons stay razor-sharp across the Yangtze River!
  const towerCyanPos: number[] = [];
  const towerCyanNorm: number[] = [];
  const towerCyanUv: number[] = [];
  const towerWarmPos: number[] = [];
  const towerWarmNorm: number[] = [];
  const towerWarmUv: number[] = [];
  for (const tb of buildings) {
    if (!tb.isRafflesTower || tb.height < 120 || tb.p.length < 3) continue;
    const tPoly = ensureClockwiseXZ(tb.p);
    let bandIdx = 0;
    for (let y = 46; y <= tb.height - 6; y += 30) {
      const bandH = y >= tb.height - 22 ? 4.0 : 2.8;
      const isCyan = bandIdx % 2 === 0;
      const tPos = isCyan ? towerCyanPos : towerWarmPos;
      const tNorm = isCyan ? towerCyanNorm : towerWarmNorm;
      const tUv = isCyan ? towerCyanUv : towerWarmUv;
      const proud = 0.28;
      for (let i = 0; i < tPoly.length; i++) {
        const [ax, az] = tPoly[i];
        const [bx, bz] = tPoly[(i + 1) % tPoly.length];
        const dx = bx - ax;
        const dz = bz - az;
        const len = Math.hypot(dx, dz);
        if (len < 0.4) continue;
        const outNx = dz / len;
        const outNz = -dx / len;
        const pAx = ax + outNx * proud, pAz = az + outNz * proud;
        const pBx = bx + outNx * proud, pBz = bz + outNz * proud;
        tPos.push(
          pAx, y, pAz,
          pAx, y + bandH, pAz,
          pBx, y + bandH, pBz,
          pAx, y, pAz,
          pBx, y + bandH, pBz,
          pBx, y, pBz
        );
        for (let k = 0; k < 6; k++) tNorm.push(outNx, 0, outNz);
        tUv.push(0, 0, 0, 1, 1, 1, 0, 0, 1, 1, 1, 0);
      }
      bandIdx++;
    }
  }

  const cyanLedMat = new THREE.MeshStandardMaterial({
    color: initialMode === 'night' ? 0x00dcff : 0xd0fbff,
    emissive: new THREE.Color(0x00d8ff),
    emissiveIntensity: initialMode === 'night' ? 1.85 : initialMode === 'dusk' ? 1.05 : 0.10,
    roughness: 0.24,
    metalness: 0.12,
    envMapIntensity: initialMode === 'day' ? 0.65 : 0.08,
    fog: initialMode !== 'night',
  });
  const warmLedMat = new THREE.MeshStandardMaterial({
    color: initialMode === 'night' ? 0xffb824 : 0xfff2cc,
    emissive: new THREE.Color(0xffa410),
    emissiveIntensity: initialMode === 'night' ? 2.15 : initialMode === 'dusk' ? 1.15 : 0.08,
    roughness: 0.24,
    metalness: 0.12,
    envMapIntensity: initialMode === 'day' ? 0.60 : 0.08,
    fog: initialMode !== 'night',
  });
  const silverCapMat = new THREE.MeshStandardMaterial({
    color: initialMode === 'day' ? 0xcbe0f2 : initialMode === 'dusk' ? 0x8ea4bc : 0x2c1e0c,
    emissive: new THREE.Color(initialMode === 'day' ? 0x528db8 : 0xffaa1c),
    emissiveIntensity: initialMode === 'night' ? 1.45 : initialMode === 'dusk' ? 0.45 : 0.02,
    roughness: 0.3,
    metalness: initialMode === 'day' ? 0.72 : 0.16,
    envMapIntensity: initialMode === 'day' ? 0.85 : 0.08,
    fog: initialMode !== 'night',
  });
  const towerCyanMat = new THREE.MeshBasicMaterial({
    color: 0x2ce6ff,
    fog: false,
  });
  const towerWarmMat = new THREE.MeshBasicMaterial({
    color: 0xffb830,
    fog: false,
  });
  disposables.push(cyanLedMat, warmLedMat, silverCapMat, towerCyanMat, towerWarmMat);

  const addBuf = (p: number[], n: number[], u: number[], mat: THREE.Material): THREE.Mesh | null => {
    if (p.length === 0) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(u, 2));
    const mesh = new THREE.Mesh(g, mat);
    group.add(mesh);
    disposables.push(g);
    return mesh;
  };

  addBuf(wallPos, wallNorm, wallUv, crystalMat);
  addBuf(silverCapPos, silverCapNorm, silverCapUv, silverCapMat);
  addBuf(cyanBandPos, cyanBandNorm, cyanBandUv, cyanLedMat);
  addBuf(warmBandPos, warmBandNorm, warmBandUv, warmLedMat);
  const towerCyanMesh = addBuf(towerCyanPos, towerCyanNorm, towerCyanUv, towerCyanMat);
  const towerWarmMesh = addBuf(towerWarmPos, towerWarmNorm, towerWarmUv, towerWarmMat);
  if (towerCyanMesh) towerCyanMesh.visible = initialMode !== 'day';
  if (towerWarmMesh) towerWarmMesh.visible = initialMode !== 'day';

  const setFog = (mat: THREE.MeshStandardMaterial, useFog: boolean) => {
    if (mat.fog !== useFog) {
      mat.fog = useFog;
      mat.needsUpdate = true;
    }
  };

  return {
    group,
    applyLighting: (mode: LightingMode) => {
      const showTowerBands = mode !== 'day';
      if (towerCyanMesh) towerCyanMesh.visible = showTowerBands;
      if (towerWarmMesh) towerWarmMesh.visible = showTowerBands;

      if (mode === 'night') {
        cyanLedMat.color.setHex(0x00dcff);
        cyanLedMat.emissive.setHex(0x00d8ff);
        cyanLedMat.emissiveIntensity = 1.85;
        cyanLedMat.envMapIntensity = 0.08;
        setFog(cyanLedMat, false);

        warmLedMat.color.setHex(0xffb824);
        warmLedMat.emissive.setHex(0xffa410);
        warmLedMat.emissiveIntensity = 2.15;
        warmLedMat.envMapIntensity = 0.08;
        setFog(warmLedMat, false);

        silverCapMat.color.setHex(0x2c1e0c);
        silverCapMat.emissive.setHex(0xffaa1c);
        silverCapMat.emissiveIntensity = 1.45;
        silverCapMat.metalness = 0.16;
        silverCapMat.envMapIntensity = 0.08;
        setFog(silverCapMat, false);

        towerCyanMat.color.setHex(0x2ce6ff);
        towerWarmMat.color.setHex(0xffb830);
      } else if (mode === 'dusk') {
        cyanLedMat.color.setHex(0x8cf4ff);
        cyanLedMat.emissive.setHex(0x22dcff);
        cyanLedMat.emissiveIntensity = 1.05;
        cyanLedMat.envMapIntensity = 0.35;
        setFog(cyanLedMat, true);

        warmLedMat.color.setHex(0xffe096);
        warmLedMat.emissive.setHex(0xffb838);
        warmLedMat.emissiveIntensity = 1.15;
        warmLedMat.envMapIntensity = 0.35;
        setFog(warmLedMat, true);

        silverCapMat.color.setHex(0x8ea4bc);
        silverCapMat.emissive.setHex(0xffc668);
        silverCapMat.emissiveIntensity = 0.45;
        silverCapMat.metalness = 0.48;
        silverCapMat.envMapIntensity = 0.45;
        setFog(silverCapMat, true);

        towerCyanMat.color.setHex(0x52d4f0);
        towerWarmMat.color.setHex(0xe8ae52);
      } else {
        cyanLedMat.color.setHex(0xd0fbff);
        cyanLedMat.emissive.setHex(0x7af4ff);
        cyanLedMat.emissiveIntensity = 0.10;
        cyanLedMat.envMapIntensity = 0.65;
        setFog(cyanLedMat, true);

        warmLedMat.color.setHex(0xfff2cc);
        warmLedMat.emissive.setHex(0xffd773);
        warmLedMat.emissiveIntensity = 0.08;
        warmLedMat.envMapIntensity = 0.60;
        setFog(warmLedMat, true);

        silverCapMat.color.setHex(0xcbe0f2);
        silverCapMat.emissive.setHex(0x528db8);
        silverCapMat.emissiveIntensity = 0.02;
        silverCapMat.metalness = 0.72;
        silverCapMat.envMapIntensity = 0.85;
        setFog(silverCapMat, true);
      }
    },
    disposables,
    connectorCount,
  };
}

/**
 * Landmark 2: Chongqing Grand Theatre (重慶大劇院) cantilevered crystalline sculptural upper shell
 * rising atop its Jiangbeizui footprint with faceted pale cyan-gray glass planes & glowing night ribs.
 */
function buildGrandTheatreSculpture(
  buildings: NormalizedBuilding[],
  theatreMat: THREE.MeshStandardMaterial,
  initialMode: LightingMode
): {
  group: THREE.Group;
  applyLighting: (mode: LightingMode) => void;
  disposables: Array<{ dispose: () => void }>;
  built: boolean;
} {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];
  const gt = buildings.find((b) => b.isGrandTheatre);
  if (!gt) {
    return { group, applyLighting: () => {}, disposables, built: false };
  }

  const baseY = gt.height; // 25m
  const pos: number[] = [];
  const norm: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];

  const ribPos: number[] = [];
  const ribNorm: number[] = [];
  const ribUv: number[] = [];

  // Push a crisp faceted sculptural triangle with real-meter UVs and outward normal
  const pushFacetTri = (
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    tintHex: number
  ) => {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;
    const clr = new THREE.Color(tintHex);
    pos.push(...a, ...b, ...c);
    norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    col.push(clr.r, clr.g, clr.b, clr.r, clr.g, clr.b, clr.r, clr.g, clr.b);
    // Planar real-meter UVs so faceted glass modules stay crisp & unstretched
    const useX = Math.abs(nx) < 0.7;
    uv.push(
      (useX ? a[0] : a[2]) / FACADE_TILE_METERS, a[1] / FACADE_TILE_METERS,
      (useX ? b[0] : b[2]) / FACADE_TILE_METERS, b[1] / FACADE_TILE_METERS,
      (useX ? c[0] : c[2]) / FACADE_TILE_METERS, c[1] / FACADE_TILE_METERS
    );
  };

  // Helper: build an angular, slanted faceted "crystalline ark" prism volume cleanly above y = baseY
  const addCrystallineArk = (
    cx: number,
    cz: number,
    halfLenX: number,
    halfWidZ: number,
    hWest: number,
    hEast: number,
    prowOffsetX: number,
    ridgeShiftZ: number
  ) => {
    const xW = cx - halfLenX;
    const xE = cx + halfLenX;
    const zN = cz - halfWidZ;
    const zS = cz + halfWidZ;

    // 4 base corners at y = baseY - 0.5 (embedded cleanly into base volume)
    const y0 = baseY - 0.5;
    const bWN: [number, number, number] = [xW, y0, zN];
    const bWS: [number, number, number] = [xW, y0, zS];
    const bEN: [number, number, number] = [xE, y0, zN];
    const bES: [number, number, number] = [xE, y0, zS];

    // 4 sculpted overhanging top ridge/shoulder vertices (angular asymmetrical crystalline ark silhouette!)
    const tWN: [number, number, number] = [xW + prowOffsetX, baseY + hWest * 0.82, zN + halfWidZ * 0.28];
    const tWS: [number, number, number] = [xW + prowOffsetX * 1.15, baseY + hWest, zS - halfWidZ * 0.22 + ridgeShiftZ];
    const tEN: [number, number, number] = [xE - prowOffsetX * 0.4, baseY + hEast * 0.86, zN + halfWidZ * 0.24];
    const tES: [number, number, number] = [xE + prowOffsetX * 0.3, baseY + hEast, zS - halfWidZ * 0.26 + ridgeShiftZ];

    // South river-facing faceted glass slope (faces directly toward Qiansimen Bridge!)
    pushFacetTri(bWS, bES, tES, 0xe8fcfc);
    pushFacetTri(bWS, tES, tWS, 0xd8f5f6);
    // North landward faceted slope
    pushFacetTri(bEN, bWN, tWN, 0xc8ebeb);
    pushFacetTri(bEN, tWN, tEN, 0xd6f3f4);
    // West cantilevered crystalline prow (faces Qiansimen Bridge approach!)
    pushFacetTri(bWN, bWS, tWS, 0xf0ffff);
    pushFacetTri(bWN, tWS, tWN, 0xd4f0f2);
    // East rear prow
    pushFacetTri(bES, bEN, tEN, 0xcce8ea);
    pushFacetTri(bES, tEN, tES, 0xe0f8f8);
    // Faceted sloped crystalline roof deck
    pushFacetTri(tWS, tES, tEN, 0xdff8fa);
    pushFacetTri(tWS, tEN, tWN, 0xc6e9ec);

    // Glowing architectural contour ribs hugging the exact 3D sloped crystalline roof ridges
    const addEdgeRib = (p1: [number, number, number], p2: [number, number, number]) => {
      const rdx = p2[0] - p1[0];
      const rdz = p2[2] - p1[2];
      const hLen = Math.hypot(rdx, rdz);
      if (hLen < 1) return;
      pushSlopedPrism(
        ribPos,
        ribNorm,
        ribUv,
        p1[0],
        p1[1] - 0.12,
        p1[1] + 0.85,
        p1[2],
        p2[0],
        p2[1] - 0.12,
        p2[1] + 0.85,
        p2[2],
        0.55,
        rdx / hLen,
        rdz / hLen
      );
    };
    addEdgeRib(tWS, tES);
    addEdgeRib(tWN, tEN);
    addEdgeRib(tWS, tWN);
    addEdgeRib(tES, tEN);
  };

  // Primary Grand Hall sculpted glass ark (rises to y = 55m, unmistakable from Qiansimen Bridge!)
  addCrystallineArk(gt.cx + 18, gt.cz + 2, 74, 34, 21, 30, -10, 3.5);
  // Secondary West Chamber Hall angled crystalline prow (rises to y = 42m, stepping down toward riverfront)
  addCrystallineArk(gt.cx - 64, gt.cz + 4, 44, 26, 17, 13, -12, -2.5);

  const sculptGeo = new THREE.BufferGeometry();
  sculptGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  sculptGeo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  sculptGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  sculptGeo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  group.add(new THREE.Mesh(sculptGeo, theatreMat));
  disposables.push(sculptGeo);

  const ribMat = new THREE.MeshStandardMaterial({
    color: 0xcdf7fa,
    emissive: new THREE.Color(0x52e8ff),
    emissiveIntensity: initialMode === 'night' ? 1.55 : initialMode === 'dusk' ? 0.78 : 0.12,
    roughness: 0.24,
    metalness: 0.5,
  });
  disposables.push(ribMat);

  if (ribPos.length > 0) {
    const rGeo = new THREE.BufferGeometry();
    rGeo.setAttribute('position', new THREE.Float32BufferAttribute(ribPos, 3));
    rGeo.setAttribute('normal', new THREE.Float32BufferAttribute(ribNorm, 3));
    rGeo.setAttribute('uv', new THREE.Float32BufferAttribute(ribUv, 2));
    group.add(new THREE.Mesh(rGeo, ribMat));
    disposables.push(rGeo);
  }

  return {
    group,
    applyLighting: (mode: LightingMode) => {
      ribMat.emissiveIntensity = mode === 'night' ? 1.6 : mode === 'dusk' ? 0.8 : 0.12;
    },
    disposables,
    built: true,
  };
}

export const JIEFANGBEI_MONUMENT_SPEC = {
  radialSegments: 8,
  flatShading: true,
  cornerRibCount: 8,
  beltCourseCount: 3,
  nightWarmGoldHex: 0xffc660,
  nightBaseWarmGoldHex: 0xffb84d,
  nightClockEmissiveHex: 0xfffcf5,
  nightSpireGoldHex: 0xffd56e,
} as const;

/**
 * Landmark 3: Jiefangbei Monument Tower (解放碑 · 人民解放紀念碑) — v1.1.2
 * - Crisp regular octagonal stone prism (`CylinderGeometry(..., radialSegments = 8)` + `flatShading: true`)
 *   with 8 dark-stone vertical corner edge ribs and 3 octagonal horizontal belt courses (層間腰線) so all
 *   8 facets read sharply in daylight.
 * - Authentic Chongqing night warm-gold wall-wash (`#ffcf70`–`#ffb84d` vertical gradient `emissiveMap`,
 *   brightest warm gold on lower/mid shaft, crisp luminous bright-white 4-sided clock dials, soft golden spire).
 */
export function buildJiefangbeiMonument(
  anchor: JiefangbeiMonumentAnchor | null,
  maxAniso: number,
  initialMode: LightingMode
): {
  group: THREE.Group;
  applyLighting: (mode: LightingMode) => void;
  disposables: Array<{ dispose: () => void }>;
  built: boolean;
} {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];
  if (!anchor) {
    return { group, applyLighting: () => {}, disposables, built: false };
  }

  const monument = new THREE.Group();
  monument.name = 'jiefangbei-monument';
  monument.position.set(anchor.x, 0, anchor.z);

  const washGradTex = createJiefangbeiWashGradientTexture(maxAniso);

  const stoneMat = new THREE.MeshStandardMaterial({
    color: initialMode === 'night' ? 0x6b5236 : initialMode === 'dusk' ? 0xc6b394 : 0xdad5ca,
    roughness: 0.78,
    metalness: 0.05,
    flatShading: true,
    emissive: new THREE.Color(JIEFANGBEI_MONUMENT_SPEC.nightWarmGoldHex),
    emissiveMap: washGradTex,
    emissiveIntensity: initialMode === 'night' ? 1.12 : initialMode === 'dusk' ? 0.52 : 0.0,
  });
  const baseStoneMat = new THREE.MeshStandardMaterial({
    color: initialMode === 'night' ? 0x574128 : initialMode === 'dusk' ? 0xae9a7c : 0xc0bab0,
    roughness: 0.84,
    metalness: 0.05,
    flatShading: true,
    emissive: new THREE.Color(JIEFANGBEI_MONUMENT_SPEC.nightBaseWarmGoldHex),
    emissiveMap: washGradTex,
    emissiveIntensity: initialMode === 'night' ? 0.92 : initialMode === 'dusk' ? 0.40 : 0.0,
  });
  const edgeTrimMat = new THREE.MeshStandardMaterial({
    color: initialMode === 'night' ? 0x45331f : initialMode === 'dusk' ? 0x7c7060 : 0x80796d,
    roughness: 0.72,
    metalness: 0.08,
    flatShading: true,
    emissive: new THREE.Color(0xd99238),
    emissiveIntensity: initialMode === 'night' ? 0.42 : initialMode === 'dusk' ? 0.18 : 0.0,
  });
  const floodAccentMat = new THREE.MeshStandardMaterial({
    color: 0xffd37a,
    roughness: 0.30,
    metalness: 0.15,
    flatShading: true,
    emissive: new THREE.Color(0xffbe4f),
    emissiveIntensity: initialMode === 'night' ? 1.65 : initialMode === 'dusk' ? 0.78 : 0.04,
  });
  const bronzeMat = new THREE.MeshStandardMaterial({
    color: 0x6b5c43,
    roughness: 0.42,
    metalness: 0.72,
  });
  const clockTex = createJiefangbeiClockTexture(maxAniso);
  const clockMat = new THREE.MeshStandardMaterial({
    map: clockTex,
    color: 0xffffff,
    emissive: new THREE.Color(JIEFANGBEI_MONUMENT_SPEC.nightClockEmissiveHex),
    emissiveMap: clockTex,
    emissiveIntensity: initialMode === 'night' ? 1.68 : initialMode === 'dusk' ? 0.82 : 0.10,
    roughness: 0.24,
    metalness: 0.06,
  });
  const plaqueTex = createJiefangbeiPlaqueTexture(maxAniso);
  const plaqueMat = new THREE.MeshStandardMaterial({
    map: plaqueTex,
    color: initialMode === 'night' ? 0xf5dba8 : 0xffffff,
    emissive: new THREE.Color(0xffcf70),
    emissiveMap: plaqueTex,
    emissiveIntensity: initialMode === 'night' ? 0.88 : initialMode === 'dusk' ? 0.42 : 0.02,
    roughness: 0.64,
    metalness: 0.04,
  });
  const spireLightMat = new THREE.MeshBasicMaterial({
    color: initialMode === 'day' ? 0xe6d4a2 : JIEFANGBEI_MONUMENT_SPEC.nightSpireGoldHex,
  });
  const spireHaloMat = new THREE.MeshBasicMaterial({
    color: 0xffcf70,
    transparent: true,
    opacity: initialMode === 'night' ? 0.42 : initialMode === 'dusk' ? 0.22 : 0.0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  disposables.push(
    washGradTex,
    stoneMat,
    baseStoneMat,
    edgeTrimMat,
    floodAccentMat,
    bronzeMat,
    clockTex,
    clockMat,
    plaqueTex,
    plaqueMat,
    spireLightMat,
    spireHaloMat
  );

  // 1. Stepped octagonal granite plaza terrace filling the monument footprint cleanly
  const rOuter = anchor.pedestalRadius;
  const stepSpecs: Array<[number, number, number]> = [
    [rOuter, 0.48, 0.24],
    [rOuter * 0.84, 0.46, 0.71],
    [rOuter * 0.68, 0.56, 1.22],
  ];
  for (const [rad, h, cy] of stepSpecs) {
    const geo = new THREE.CylinderGeometry(rad, rad + 0.18, h, 8);
    const mesh = new THREE.Mesh(geo, baseStoneMat);
    mesh.position.y = cy;
    mesh.rotation.y = Math.PI / 8;
    monument.add(mesh);
    disposables.push(geo);
  }

  // 2. Monumental crisp octagonal lower pedestal (y = 1.5 .. 6.6m) + warm-gold uplight cornice
  const pedLowerGeo = new THREE.CylinderGeometry(4.2, 4.75, 2.7, 8);
  const pedLower = new THREE.Mesh(pedLowerGeo, baseStoneMat);
  pedLower.position.y = 2.85;
  pedLower.rotation.y = Math.PI / 8;

  const pedUpperGeo = new THREE.CylinderGeometry(3.25, 3.85, 2.2, 8);
  const pedUpper = new THREE.Mesh(pedUpperGeo, stoneMat);
  pedUpper.position.y = 5.3;
  pedUpper.rotation.y = Math.PI / 8;

  const pedCorniceGeo = new THREE.CylinderGeometry(3.55, 3.35, 0.45, 8);
  const pedCornice = new THREE.Mesh(pedCorniceGeo, edgeTrimMat);
  pedCornice.position.y = 6.45;
  pedCornice.rotation.y = Math.PI / 8;

  const pedGlowGeo = new THREE.CylinderGeometry(3.62, 3.62, 0.18, 8);
  const pedGlow = new THREE.Mesh(pedGlowGeo, floodAccentMat);
  pedGlow.position.y = 6.66;
  pedGlow.rotation.y = Math.PI / 8;

  monument.add(pedLower, pedUpper, pedCornice, pedGlow);
  disposables.push(pedLowerGeo, pedUpperGeo, pedCorniceGeo, pedGlowGeo);

  // 3. Sharp regular octagonal stone tower shaft (y = 6.6 .. 23.2m, radialSegments = 8, flatShading = true)
  const shaftBotY = 6.6;
  const shaftTopY = 23.2;
  const shaftH = shaftTopY - shaftBotY; // 16.6m
  const shaftRBot = 2.55;
  const shaftRTop = 2.05;
  const shaftGeo = new THREE.CylinderGeometry(shaftRTop, shaftRBot, shaftH, 8);
  const shaft = new THREE.Mesh(shaftGeo, stoneMat);
  shaft.name = 'jiefangbei-octagonal-shaft';
  shaft.position.y = (shaftBotY + shaftTopY) * 0.5;
  shaft.rotation.y = Math.PI / 8;
  monument.add(shaft);
  disposables.push(shaftGeo);

  // 3B. Eight dark-stone vertical corner edge ribs tracing all 8 octagonal prism ridges cleanly
  const taperTilt = Math.atan2(shaftRBot - shaftRTop, shaftH);
  const ribLen = Math.hypot(shaftH, shaftRBot - shaftRTop);
  const ribGeo = new THREE.BoxGeometry(0.11, ribLen, 0.11);
  const shaftRMid = (shaftRBot + shaftRTop) * 0.5 + 0.015;
  const shaftMidY = (shaftBotY + shaftTopY) * 0.5;
  for (let k = 0; k < 8; k++) {
    const cornerAngle = k * (Math.PI / 4) + Math.PI / 8;
    const ribHolder = new THREE.Group();
    ribHolder.rotation.y = cornerAngle;
    const rib = new THREE.Mesh(ribGeo, edgeTrimMat);
    rib.position.set(0, shaftMidY, shaftRMid);
    // Tilt top radially inward (-Z in local corner frame) to hug the tapered octagonal ridge flush
    rib.rotation.x = -taperTilt;
    ribHolder.add(rib);
    monument.add(ribHolder);
  }
  disposables.push(ribGeo);

  // 3C. Three octagonal horizontal dark-stone belt-course bands (層間腰線) framing below & above the plaque
  const beltCourseYs = [10.4, 18.6, 21.6];
  for (const by of beltCourseYs) {
    const frac = (by - shaftBotY) / shaftH;
    const rAtY = shaftRBot + (shaftRTop - shaftRBot) * frac;
    const bandGeo = new THREE.CylinderGeometry(rAtY + 0.09, rAtY + 0.10, 0.24, 8);
    const band = new THREE.Mesh(bandGeo, edgeTrimMat);
    band.position.y = by;
    band.rotation.y = Math.PI / 8;
    monument.add(band);
    disposables.push(bandGeo);
  }

  // Inscribed vertical stone plaque ("人民解放紀念碑") flush against south (+Z) & north (-Z) flat octagonal faces
  const plaqueY = 14.5;
  const plaqueFrac = (plaqueY - shaftBotY) / shaftH;
  const faceDistAtPlaque = (shaftRBot + (shaftRTop - shaftRBot) * plaqueFrac) * Math.cos(Math.PI / 8);
  const plaqueGeo = new THREE.PlaneGeometry(1.18, 4.8);
  for (const dir of [1, -1]) {
    const pq = new THREE.Mesh(plaqueGeo, plaqueMat);
    pq.position.set(0, plaqueY, dir * (faceDistAtPlaque + 0.06));
    if (dir === -1) {
      pq.rotation.y = Math.PI;
    }
    // Under XYZ Euler order, rotation.x = -taperTilt tilts top toward local -Z; after ry=PI that maps to +Z (inward on north face too)
    pq.rotation.x = -taperTilt;
    monument.add(pq);
  }
  disposables.push(plaqueGeo);

  // 4. Projecting octagonal observation cornice balcony (y = 23.2 .. 24.3m) + warm-gold architectural rim light
  const balcGeo = new THREE.CylinderGeometry(2.95, 2.35, 0.72, 8);
  const balc = new THREE.Mesh(balcGeo, stoneMat);
  balc.position.y = 23.56;
  balc.rotation.y = Math.PI / 8;
  const balcRimGeo = new THREE.CylinderGeometry(3.08, 3.08, 0.34, 8);
  const balcRim = new THREE.Mesh(balcRimGeo, edgeTrimMat);
  balcRim.position.y = 24.08;
  balcRim.rotation.y = Math.PI / 8;
  const balcGlowGeo = new THREE.CylinderGeometry(3.14, 3.14, 0.16, 8);
  const balcGlow = new THREE.Mesh(balcGlowGeo, floodAccentMat);
  balcGlow.position.y = 23.94;
  balcGlow.rotation.y = Math.PI / 8;
  monument.add(balc, balcRim, balcGlow);
  disposables.push(balcGeo, balcRimGeo, balcGlowGeo);

  // 5. Four-Sided Octagonal Clock Chamber (y = 24.2 .. 27.6m) with 8 corner edge lines & 4 bright white clock dials
  const clockChamberGeo = new THREE.CylinderGeometry(2.12, 2.18, 3.4, 8);
  const clockChamber = new THREE.Mesh(clockChamberGeo, stoneMat);
  clockChamber.name = 'jiefangbei-clock-chamber';
  clockChamber.position.y = 25.9;
  clockChamber.rotation.y = Math.PI / 8;
  monument.add(clockChamber);
  disposables.push(clockChamberGeo);

  const clockRibGeo = new THREE.BoxGeometry(0.09, 3.4, 0.09);
  for (let k = 0; k < 8; k++) {
    const cornerAngle = k * (Math.PI / 4) + Math.PI / 8;
    const rib = new THREE.Mesh(clockRibGeo, edgeTrimMat);
    rib.position.set(Math.sin(cornerAngle) * 2.16, 25.9, Math.cos(cornerAngle) * 2.16);
    rib.rotation.y = cornerAngle;
    monument.add(rib);
  }
  disposables.push(clockRibGeo);

  const dialGeo = new THREE.CircleGeometry(1.06, 20);
  const dialRingGeo = new THREE.CylinderGeometry(1.14, 1.14, 0.16, 20);
  dialRingGeo.rotateX(Math.PI / 2);
  const dialR = 2.02;
  for (let i = 0; i < 4; i++) {
    const angle = i * (Math.PI / 2);
    const dialGroup = new THREE.Group();
    dialGroup.position.set(Math.sin(angle) * dialR, 25.9, Math.cos(angle) * dialR);
    dialGroup.rotation.y = angle;
    const ring = new THREE.Mesh(dialRingGeo, bronzeMat);
    const face = new THREE.Mesh(dialGeo, clockMat);
    face.position.z = 0.09;
    dialGroup.add(ring, face);
    monument.add(dialGroup);
  }
  disposables.push(dialGeo, dialRingGeo);

  // 6. Octagonal crown cap, bronze spire mast & soft golden finial glow (y = 27.6 .. 31.8m)
  const capGeo = new THREE.CylinderGeometry(0.65, 2.25, 1.55, 8);
  const cap = new THREE.Mesh(capGeo, baseStoneMat);
  cap.position.y = 28.38;
  cap.rotation.y = Math.PI / 8;
  const mastGeo = new THREE.CylinderGeometry(0.08, 0.16, 2.7, 8);
  const mast = new THREE.Mesh(mastGeo, bronzeMat);
  mast.position.y = 30.25;
  const orbGeo = new THREE.SphereGeometry(0.32, 10, 8);
  const orb = new THREE.Mesh(orbGeo, spireLightMat);
  orb.position.y = 31.7;
  const haloGeo = new THREE.SphereGeometry(0.82, 10, 8);
  const halo = new THREE.Mesh(haloGeo, spireHaloMat);
  halo.position.y = 31.7;
  halo.visible = initialMode !== 'day';
  monument.add(cap, mast, orb, halo);
  disposables.push(capGeo, mastGeo, orbGeo, haloGeo);

  group.add(monument);

  return {
    group,
    applyLighting: (mode: LightingMode) => {
      // Daylight: crisp natural sunlit limestone; Night: warm-gold (#ffcf70-#ffb84d) wall-wash uplight!
      stoneMat.color.setHex(mode === 'night' ? 0x6b5236 : mode === 'dusk' ? 0xc6b394 : 0xdad5ca);
      stoneMat.emissiveIntensity = mode === 'night' ? 1.12 : mode === 'dusk' ? 0.52 : 0.0;
      baseStoneMat.color.setHex(mode === 'night' ? 0x574128 : mode === 'dusk' ? 0xae9a7c : 0xc0bab0);
      baseStoneMat.emissiveIntensity = mode === 'night' ? 0.92 : mode === 'dusk' ? 0.40 : 0.0;
      edgeTrimMat.color.setHex(mode === 'night' ? 0x45331f : mode === 'dusk' ? 0x7c7060 : 0x80796d);
      edgeTrimMat.emissiveIntensity = mode === 'night' ? 0.42 : mode === 'dusk' ? 0.18 : 0.0;
      floodAccentMat.emissiveIntensity = mode === 'night' ? 1.65 : mode === 'dusk' ? 0.78 : 0.04;
      clockMat.emissiveIntensity = mode === 'night' ? 1.68 : mode === 'dusk' ? 0.82 : 0.10;
      plaqueMat.color.setHex(mode === 'night' ? 0xf5dba8 : 0xffffff);
      plaqueMat.emissiveIntensity = mode === 'night' ? 0.88 : mode === 'dusk' ? 0.42 : 0.02;
      spireLightMat.color.setHex(
        mode === 'day' ? 0xe6d4a2 : JIEFANGBEI_MONUMENT_SPEC.nightSpireGoldHex
      );
      halo.visible = mode !== 'day';
      spireHaloMat.opacity = mode === 'night' ? 0.42 : mode === 'dusk' ? 0.22 : 0.0;
    },
    disposables,
    built: true,
  };
}

/**
 * Instanced traffic light poles with cycling Red / Yellow / Green emissive lamps.
 * Every pole is pre-validated on an outer sidewalk (NEVER inside road carriageways or tu===1 tunnels).
 */
function buildTrafficSignals(signalPoles: TrafficSignalPoleSpec[]): TrafficSignalRig | null {
  if (signalPoles.length === 0) return null;
  const count = signalPoles.length;
  const group = new THREE.Group();

  const poleGeo = new THREE.CylinderGeometry(0.14, 0.2, 6.4, 8);
  poleGeo.translate(0, 3.2, 0);
  const armGeo = new THREE.BoxGeometry(3.4, 0.16, 0.16);
  armGeo.translate(-1.6, 6.1, 0);
  const boxGeo = new THREE.BoxGeometry(0.62, 1.5, 0.42);
  boxGeo.translate(-2.7, 5.85, 0);

  const metalMat = new THREE.MeshStandardMaterial({
    color: 0x2c323c,
    roughness: 0.48,
    metalness: 0.68,
  });

  const poles = new THREE.InstancedMesh(poleGeo, metalMat, count);
  const arms = new THREE.InstancedMesh(armGeo, metalMat, count);
  const housings = new THREE.InstancedMesh(boxGeo, metalMat, count);

  const lampGeo = new THREE.SphereGeometry(0.16, 10, 8);
  const redMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const yellowMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const greenMat = new THREE.MeshBasicMaterial({ color: 0xffffff });

  const redMesh = new THREE.InstancedMesh(lampGeo, redMat, count);
  const yellowMesh = new THREE.InstancedMesh(lampGeo, yellowMat, count);
  const greenMesh = new THREE.InstancedMesh(lampGeo, greenMat, count);

  const dummy = new THREE.Object3D();
  const phases = new Float32Array(count);

  for (let i = 0; i < count; i++) {
    const sp = signalPoles[i];
    const x = sp.x;
    const y = sp.y;
    const z = sp.z;
    const yaw = sp.yaw;
    dummy.position.set(x, y, z);
    dummy.rotation.set(0, yaw, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();

    poles.setMatrixAt(i, dummy.matrix);
    arms.setMatrixAt(i, dummy.matrix);
    housings.setMatrixAt(i, dummy.matrix);

    const placeLamp = (offsetY: number, mesh: THREE.InstancedMesh) => {
      const lx = -2.7;
      const lz = 0.22;
      const wx = x + lx * Math.cos(yaw) + lz * Math.sin(yaw);
      const wz = z - lx * Math.sin(yaw) + lz * Math.cos(yaw);
      dummy.position.set(wx, y + offsetY, wz);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    };

    placeLamp(6.28, redMesh);
    placeLamp(5.85, yellowMesh);
    placeLamp(5.42, greenMesh);

    phases[i] = (sp.signalIdx * 3.1) % 12;
  }

  for (const m of [poles, arms, housings, redMesh, yellowMesh, greenMesh]) {
    m.instanceMatrix.needsUpdate = true;
    m.computeBoundingSphere();
    group.add(m);
  }

  const cRedOn = new THREE.Color(0xff3b30);
  const cRedOff = new THREE.Color(0x3a1010);
  const cYelOn = new THREE.Color(0xffc933);
  const cYelOff = new THREE.Color(0x3a2d0a);
  const cGrnOn = new THREE.Color(0x28e070);
  const cGrnOff = new THREE.Color(0x0c381f);

  const update = (elapsedTime: number) => {
    for (let i = 0; i < count; i++) {
      const state = getSignalLightState(elapsedTime, phases[i]);
      if (state === 'green') {
        redMesh.setColorAt(i, cRedOff);
        yellowMesh.setColorAt(i, cYelOff);
        greenMesh.setColorAt(i, cGrnOn);
      } else if (state === 'yellow') {
        redMesh.setColorAt(i, cRedOff);
        yellowMesh.setColorAt(i, cYelOn);
        greenMesh.setColorAt(i, cGrnOff);
      } else {
        redMesh.setColorAt(i, cRedOn);
        yellowMesh.setColorAt(i, cYelOff);
        greenMesh.setColorAt(i, cGrnOff);
      }
    }
    if (redMesh.instanceColor) redMesh.instanceColor.needsUpdate = true;
    if (yellowMesh.instanceColor) yellowMesh.instanceColor.needsUpdate = true;
    if (greenMesh.instanceColor) greenMesh.instanceColor.needsUpdate = true;
  };

  update(0);

  return { group, redMesh, yellowMesh, greenMesh, count, phases, update };
}

/**
 * Lightweight glowing amber cat's-eye reflectors placed strictly along the
 * shared `visualGuardrails` segments so night markers always sit flush on real rails
 * while never intruding into tu===1 tunnel interiors.
 */
function buildBridgeReflectors(
  visualGuardrails: VisualGuardrailSegment[],
  map: CityMapData
): {
  mesh: THREE.InstancedMesh;
  material: THREE.MeshBasicMaterial;
  geometry: THREE.BufferGeometry;
} | null {
  const positions: Array<[number, number, number, number]> = [];
  const spacing = 16;
  let accum = 0;
  let lastRoadIdx = -1;
  let lastSide = 0;

  for (const seg of visualGuardrails) {
    const len = Math.hypot(seg.bx - seg.ax, seg.bz - seg.az);
    if (len < 0.2) continue;
    if (seg.roadIdx !== lastRoadIdx || seg.side !== lastSide) {
      accum = spacing * 0.5;
      lastRoadIdx = seg.roadIdx;
      lastSide = seg.side;
    }
    accum += len;
    if (accum >= spacing) {
      accum -= spacing;
      const mx = (seg.ax + seg.bx) * 0.5;
      const mz = (seg.az + seg.bz) * 0.5;
      const my = (seg.ya + seg.yb) * 0.5 + seg.railH - 0.02;
      if (my < 0.85) continue;
      if (
        my >= 0.2 &&
        my <= 8.5 &&
        (isPointInTunnelExclusionZone(map, mx, mz) ||
          isPointInTunnelExclusionZone(map, seg.ax, seg.az) ||
          isPointInTunnelExclusionZone(map, seg.bx, seg.bz))
      ) {
        continue;
      }
      positions.push([
        mx,
        my,
        mz,
        Math.atan2(seg.ux, seg.uz),
      ]);
    }
  }

  if (positions.length === 0) return null;

  const geometry = new THREE.BoxGeometry(0.28, 0.2, 0.65);
  const material = new THREE.MeshBasicMaterial({
    color: 0xffaa2b,
    transparent: true,
    opacity: 0.95,
  });
  const mesh = new THREE.InstancedMesh(geometry, material, positions.length);
  const dummy = new THREE.Object3D();

  for (let i = 0; i < positions.length; i++) {
    const [x, y, z, yaw] = positions[i];
    dummy.position.set(x, y, z);
    dummy.rotation.set(0, yaw, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  }
  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingSphere();

  return { mesh, material, geometry };
}

/**
 * Builds distant horizon mountain ridge ring strictly outside the playable city boundary
 * so Chongqing's famous mountainous silhouette frames the skyline gracefully.
 */
function buildHorizonMountains(halfSize: number, mat: THREE.MeshStandardMaterial): THREE.Mesh {
  const count = 24;
  const geos: THREE.BufferGeometry[] = [];
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    const radius = 380 + (i % 4) * 140;
    const maxFootprintR = radius * 1.45;
    // Keep inner edge of every mountain strictly outside the city corners (sqrt(2)*envHalfSize)
    const dist = halfSize * 1.48 + maxFootprintR + (i % 3) * 220;
    const height = 165 + ((i * 53) % 165);
    const hill = new THREE.ConeGeometry(radius, height, 10);
    hill.scale(1.45, 0.85, 1.25);
    hill.translate(
      Math.cos(a) * dist,
      height * 0.34 - 18,
      Math.sin(a) * dist
    );
    geos.push(normalizeGeo(hill, false));
    hill.dispose();
  }
  const merged = safeMerge(geos)!;
  const mesh = new THREE.Mesh(merged, mat);
  mesh.receiveShadow = false;
  mesh.castShadow = false;
  return mesh;
}

function createSkyDome(): {
  mesh: THREE.Mesh;
  uniforms: WorldHandles['skyUniforms'];
} {
  const uniforms = {
    uTopColor: { value: new THREE.Color(LIGHTING_PRESETS.dusk.skyTop) },
    uHorizonColor: { value: new THREE.Color(LIGHTING_PRESETS.dusk.skyHorizon) },
    uBottomColor: { value: new THREE.Color(LIGHTING_PRESETS.dusk.skyBottom) },
  };
  const skyGeo = new THREE.SphereGeometry(3600, 24, 16);
  const skyMat = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    vertexShader: `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uTopColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uBottomColor;
      varying vec3 vWorldPos;
      void main() {
        float h = normalize(vWorldPos).y;
        vec3 col = h >= 0.0
          ? mix(uHorizonColor, uTopColor, pow(clamp(h, 0.0, 1.0), 0.42))
          : mix(uHorizonColor, uBottomColor, pow(clamp(-h, 0.0, 1.0), 0.45));
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  const mesh = new THREE.Mesh(skyGeo, skyMat);
  mesh.frustumCulled = false;
  return { mesh, uniforms };
}

export function buildCityWorld(
  map: CityMapData,
  renderer: THREE.WebGLRenderer,
  initialMode: LightingMode
): WorldHandles {
  const root = new THREE.Group();
  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const disposables: Array<{ dispose: () => void }> = [];

  // Sky Dome
  const sky = createSkyDome();
  root.add(sky.mesh);
  disposables.push(sky.mesh.geometry, sky.mesh.material as THREE.Material);

  // Lights (warm/cool contrast, no expensive global shadows)
  const hemiLight = new THREE.HemisphereLight(0x8ea4d2, 0x4b352d, 1.05);
  root.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xffb37a, 2.3);
  sunLight.position.set(420, 210, -340);
  sunLight.castShadow = false;
  root.add(sunLight);

  const rimLight = new THREE.DirectionalLight(0x6ea0f5, 0.65);
  rimLight.position.set(-340, 140, 320);
  rimLight.castShadow = false;
  root.add(rimLight);

  // Ground + Rivers + Embankments + Zones + Walkways + Trees + Streetlamps + Tunnels + Iconic Bridges + POIs
  const groundTex = createGroundGridTexture(maxAniso);
  groundTex.repeat.set(1, 1);
  disposables.push(groundTex);
  const v2Env = buildChongqingV2Environment(map, maxAniso, initialMode, groundTex);
  root.add(v2Env.group);
  const groundMat = v2Env.groundMat;

  // Subtle boundary curb ring around map playable halfSize
  const borderGeo = new THREE.EdgesGeometry(
    new THREE.BoxGeometry(map.halfSize * 2, 0.25, map.halfSize * 2)
  );
  const borderMat = new THREE.LineBasicMaterial({
    color: 0xff9a5c,
    transparent: true,
    opacity: 0.26,
  });
  const borderLines = new THREE.LineSegments(borderGeo, borderMat);
  borderLines.position.y = 0.2;
  root.add(borderLines);
  disposables.push(borderGeo, borderMat);

  // Distant Chongqing mountains beyond envHalfSize perimeter (1750m+)
  const mountainMat = new THREE.MeshStandardMaterial({
    color: LIGHTING_PRESETS[initialMode].mountainColor,
    roughness: 0.98,
    metalness: 0.0,
    envMapIntensity: 0.08,
    flatShading: true,
  });
  const mountains = buildHorizonMountains(Math.max(map.halfSize, map.envHalfSize), mountainMat);
  root.add(mountains);
  disposables.push(mountains.geometry, mountainMat);

  // Roads, Chinese standard lane markings, curbs/sidewalks, crosswalks, arrows, signage & bridge girders/piers
  const asphaltTex = createWornAsphaltTextures(maxAniso);
  const curbSwTex = createGraniteCurbAndSidewalkTextures(maxAniso);
  disposables.push(asphaltTex, curbSwTex);

  const roadMat = new THREE.MeshStandardMaterial({
    color: LIGHTING_PRESETS[initialMode].roadColor,
    map: asphaltTex.map,
    bumpMap: asphaltTex.bumpMap,
    bumpScale: 0.08,
    roughnessMap: asphaltTex.roughnessMap,
    roughness: 0.9,
    metalness: 0.04,
    envMapIntensity: 0.16,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  disposables.push(roadMat);

  const markingMat = new THREE.MeshBasicMaterial({
    color: LIGHTING_PRESETS[initialMode].markingColor,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const yellowMarkingMat = new THREE.MeshBasicMaterial({
    color: initialMode === 'night' ? 0xffc91a : 0xf2b705,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const curbMat = new THREE.MeshStandardMaterial({
    color: initialMode === 'day' ? 0xedf2f8 : initialMode === 'dusk' ? 0x9ea4b2 : 0x606b7f,
    map: curbSwTex.curb,
    roughness: 0.82,
    metalness: 0.05,
    envMapIntensity: 0.16,
  });
  const sidewalkMat = new THREE.MeshStandardMaterial({
    color: initialMode === 'day' ? 0xd0d4dc : initialMode === 'dusk' ? 0x7d7e8a : 0x424a5b,
    map: curbSwTex.sidewalk,
    roughness: 0.9,
    metalness: 0.03,
    envMapIntensity: 0.1,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  disposables.push(markingMat, yellowMarkingMat, curbMat, sidewalkMat);

  const guardrailMat = new THREE.MeshStandardMaterial({
    color: 0xa8b1be, // Distinct light-gray concrete safety barrier above deck
    emissive: new THREE.Color(0x1b212b),
    emissiveIntensity: initialMode === 'day' ? 0.0 : 0.2,
    roughness: 0.76,
    metalness: 0.12,
    side: THREE.DoubleSide,
  });
  const boxGirderMat = new THREE.MeshStandardMaterial({
    color: 0x6e757d, // Medium-dark structural concrete box girder contrasting sharply with guardrail & asphalt
    emissive: new THREE.Color(0x21262d),
    emissiveIntensity: initialMode === 'day' ? 0.0 : 0.34,
    roughness: 0.86,
    metalness: 0.08,
    side: THREE.DoubleSide,
  });
  const chamferBeamMat = new THREE.MeshStandardMaterial({
    color: 0x464d56, // Crisp darker chamfered lower girder edge & wet waterline pier plinths
    emissive: new THREE.Color(0x14181f),
    emissiveIntensity: initialMode === 'day' ? 0.0 : 0.22,
    roughness: 0.9,
    metalness: 0.08,
    side: THREE.DoubleSide,
  });
  const bridgePierMat = new THREE.MeshStandardMaterial({
    color: 0x8b939e, // Solid structural concrete bridge pier shafts, crosshead caps & monolithic pedestals
    emissive: new THREE.Color(0x222833),
    emissiveIntensity: initialMode === 'day' ? 0.0 : 0.32,
    roughness: 0.85,
    metalness: 0.08,
    side: THREE.DoubleSide,
  });
  const pierWaterlineMat = new THREE.MeshStandardMaterial({
    color: 0x323b46, // Dark river-wetted waterline immersion band (y = -4.5m .. -3.65m around WATER_Y = -4.2m)
    emissive: new THREE.Color(0x0b1118),
    emissiveIntensity: initialMode === 'day' ? 0.0 : 0.14,
    roughness: 0.44,
    metalness: 0.12,
    side: THREE.DoubleSide,
  });
  disposables.push(guardrailMat, boxGirderMat, chamferBeamMat, bridgePierMat, pierWaterlineMat);

  const visualGuardrails = getMapVisualGuardrailSegments(map);
  const pierSpecs = collectBridgePierSpecs(map.roads, map.water);
  const roadDetails = buildRoadDetailsPlan(map);
  const roadGeos = buildRoadGeometries(
    map.roads,
    visualGuardrails,
    pierSpecs,
    roadDetails.markings,
    roadDetails.curbSegments
  );
  if (roadGeos.roadGeo) {
    const roadMesh = new THREE.Mesh(roadGeos.roadGeo, roadMat);
    root.add(roadMesh);
    disposables.push(roadGeos.roadGeo);
  }
  if (roadGeos.whiteMarkingGeo) {
    const whiteMarkingMesh = new THREE.Mesh(roadGeos.whiteMarkingGeo, markingMat);
    root.add(whiteMarkingMesh);
    disposables.push(roadGeos.whiteMarkingGeo);
  }
  if (roadGeos.yellowMarkingGeo) {
    const yellowMarkingMesh = new THREE.Mesh(roadGeos.yellowMarkingGeo, yellowMarkingMat);
    root.add(yellowMarkingMesh);
    disposables.push(roadGeos.yellowMarkingGeo);
  }
  if (roadGeos.curbGeo) {
    const curbMesh = new THREE.Mesh(roadGeos.curbGeo, curbMat);
    root.add(curbMesh);
    disposables.push(roadGeos.curbGeo);
  }
  if (roadGeos.sidewalkGeo) {
    const sidewalkMesh = new THREE.Mesh(roadGeos.sidewalkGeo, sidewalkMat);
    root.add(sidewalkMesh);
    disposables.push(roadGeos.sidewalkGeo);
  }
  if (roadGeos.guardrailGeo) {
    const guardrailMesh = new THREE.Mesh(roadGeos.guardrailGeo, guardrailMat);
    root.add(guardrailMesh);
    disposables.push(roadGeos.guardrailGeo);
  }
  if (roadGeos.boxGirderGeo) {
    const boxGirderMesh = new THREE.Mesh(roadGeos.boxGirderGeo, boxGirderMat);
    root.add(boxGirderMesh);
    disposables.push(roadGeos.boxGirderGeo);
  }
  if (roadGeos.chamferBeamGeo) {
    const chamferMesh = new THREE.Mesh(roadGeos.chamferBeamGeo, chamferBeamMat);
    root.add(chamferMesh);
    disposables.push(roadGeos.chamferBeamGeo);
  }
  if (roadGeos.pierGeo) {
    const pierMesh = new THREE.Mesh(roadGeos.pierGeo, bridgePierMat);
    root.add(pierMesh);
    disposables.push(roadGeos.pierGeo);
  }
  if (roadGeos.pierWaterlineGeo) {
    const pierWaterlineMesh = new THREE.Mesh(roadGeos.pierWaterlineGeo, pierWaterlineMat);
    root.add(pierWaterlineMesh);
    disposables.push(roadGeos.pierWaterlineGeo);
  }

  // InstancedMesh Zebra Crossings + Stop Lines (54 OSM crossings + 16 signals + major junctions)
  const crosswalkRig = buildCrosswalksAndStopLines(roadDetails, markingMat);
  root.add(crosswalkRig.group);
  disposables.push(...crosswalkRig.disposables);

  // InstancedMesh Directional Road-Surface Lane Arrows (~6m behind stop lines)
  const laneArrowRig = buildLaneArrowMeshes(roadDetails.laneArrows, maxAniso);
  root.add(laneArrowRig.group);
  disposables.push(...laneArrowRig.disposables);

  // Overhead Destination Gantries/Cantilevers + Speed Limit Signs + Street Name Signs
  const signageRig = buildRoadSignageGroup(
    roadDetails.gantries,
    roadDetails.speedSigns,
    roadDetails.streetNameSigns,
    maxAniso,
    initialMode
  );
  root.add(signageRig.group);
  disposables.push(...signageRig.disposables);

  // Categorized Buildings (5 strict 16m x 16m facade sets + retGround + comMech + Raffles + Grand Theatre)
  const facadeLib = createFacadeTextureLibrary(maxAniso);
  disposables.push(facadeLib);

  const facadeMaterials: Record<FacadeBucketKey, THREE.MeshStandardMaterial> = {
    com: new THREE.MeshStandardMaterial({
      color: LIGHTING_PRESETS[initialMode].buildingTint,
      vertexColors: true,
      map: facadeLib.byCategory.com.map,
      emissive: new THREE.Color(0xffffff),
      emissiveMap: facadeLib.byCategory.com.emissiveMap,
      emissiveIntensity: LIGHTING_PRESETS[initialMode].windowEmissiveIntensity,
      roughnessMap: facadeLib.byCategory.com.roughnessMap,
      roughness: 0.56,
      metalness: 0.36,
      envMapIntensity: 0.58,
    }),
    comMech: new THREE.MeshStandardMaterial({
      color: LIGHTING_PRESETS[initialMode].buildingTint,
      vertexColors: true,
      map: facadeLib.comMech.map,
      roughnessMap: facadeLib.comMech.roughnessMap,
      roughness: 0.82,
      metalness: 0.28,
      envMapIntensity: 0.24,
    }),
    ret: new THREE.MeshStandardMaterial({
      color: LIGHTING_PRESETS[initialMode].buildingTint,
      vertexColors: true,
      map: facadeLib.byCategory.ret.map,
      emissive: new THREE.Color(0xffffff),
      emissiveMap: facadeLib.byCategory.ret.emissiveMap,
      emissiveIntensity: LIGHTING_PRESETS[initialMode].windowEmissiveIntensity * 1.05,
      roughnessMap: facadeLib.byCategory.ret.roughnessMap,
      roughness: 0.72,
      metalness: 0.14,
      envMapIntensity: 0.32,
    }),
    retGround: new THREE.MeshStandardMaterial({
      color: LIGHTING_PRESETS[initialMode].buildingTint,
      vertexColors: true,
      map: facadeLib.retGround.map,
      emissive: new THREE.Color(0xffffff),
      emissiveMap: facadeLib.retGround.emissiveMap,
      emissiveIntensity: LIGHTING_PRESETS[initialMode].windowEmissiveIntensity * 1.12,
      roughnessMap: facadeLib.retGround.roughnessMap,
      roughness: 0.62,
      metalness: 0.18,
      envMapIntensity: 0.42,
    }),
    res: new THREE.MeshStandardMaterial({
      color: LIGHTING_PRESETS[initialMode].buildingTint,
      vertexColors: true,
      map: facadeLib.byCategory.res.map,
      emissive: new THREE.Color(0xffffff),
      emissiveMap: facadeLib.byCategory.res.emissiveMap,
      emissiveIntensity: LIGHTING_PRESETS[initialMode].windowEmissiveIntensity * 0.92,
      roughnessMap: facadeLib.byCategory.res.roughnessMap,
      roughness: 0.84,
      metalness: 0.08,
      envMapIntensity: 0.22,
    }),
    pub: new THREE.MeshStandardMaterial({
      color: LIGHTING_PRESETS[initialMode].buildingTint,
      vertexColors: true,
      map: facadeLib.byCategory.pub.map,
      emissive: new THREE.Color(0xffffff),
      emissiveMap: facadeLib.byCategory.pub.emissiveMap,
      emissiveIntensity: LIGHTING_PRESETS[initialMode].windowEmissiveIntensity * 0.88,
      roughnessMap: facadeLib.byCategory.pub.roughnessMap,
      roughness: 0.7,
      metalness: 0.2,
      envMapIntensity: 0.36,
    }),
    ind: new THREE.MeshStandardMaterial({
      color: LIGHTING_PRESETS[initialMode].buildingTint,
      vertexColors: true,
      map: facadeLib.byCategory.ind.map,
      emissive: new THREE.Color(0xffffff),
      emissiveMap: facadeLib.byCategory.ind.emissiveMap,
      emissiveIntensity: LIGHTING_PRESETS[initialMode].windowEmissiveIntensity * 0.58,
      roughnessMap: facadeLib.byCategory.ind.roughnessMap,
      roughness: 0.88,
      metalness: 0.1,
      envMapIntensity: 0.16,
    }),
    raffles: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      map: facadeLib.raffles.map,
      emissive: new THREE.Color(0xd2f4ff),
      emissiveMap: facadeLib.raffles.emissiveMap,
      emissiveIntensity: LIGHTING_PRESETS[initialMode].windowEmissiveIntensity * 1.12,
      roughnessMap: facadeLib.raffles.roughnessMap,
      roughness: 0.22,
      metalness: 0.68,
      envMapIntensity: 0.92,
    }),
    theatre: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      map: facadeLib.theatre.map,
      emissive: new THREE.Color(0x9efcf5),
      emissiveMap: facadeLib.theatre.emissiveMap,
      emissiveIntensity: LIGHTING_PRESETS[initialMode].windowEmissiveIntensity * 1.05,
      roughnessMap: facadeLib.theatre.roughnessMap,
      roughness: 0.22,
      metalness: 0.54,
      envMapIntensity: 0.88,
    }),
  };
  const buildingWallMat = facadeMaterials.com;
  const buildingRoofMat = new THREE.MeshStandardMaterial({
    color: 0xc8cbd4,
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.04,
    envMapIntensity: 0.15,
  });
  const parapetMat = new THREE.MeshStandardMaterial({
    color: LIGHTING_PRESETS[initialMode].buildingTint,
    vertexColors: true,
    roughness: 0.84,
    metalness: 0.1,
    envMapIntensity: 0.2,
  });
  const rafflesCrystalMat = new THREE.MeshStandardMaterial({
    color: 0xeaf7ff,
    map: facadeLib.rafflesCrystal.map,
    emissive: new THREE.Color(0xffffff),
    emissiveMap: facadeLib.rafflesCrystal.emissiveMap,
    emissiveIntensity: initialMode === 'night' ? 1.38 : initialMode === 'dusk' ? 0.68 : 0.12,
    roughnessMap: facadeLib.rafflesCrystal.roughnessMap,
    roughness: 0.2,
    metalness: 0.62,
    envMapIntensity: 0.95,
  });
  disposables.push(...Object.values(facadeMaterials), buildingRoofMat, parapetMat, rafflesCrystalMat);

  // Ensure tunnel-avoidance classification (67 elevated tunnel-through buildings & 22m clear portal exits)
  applyBuildingTunnelClearance(map.buildings, map.roads, getMapTunnelNetwork(map));
  const cityDetails = buildCityDetailsPlan(map, roadDetails);
  const bGeos = buildCategorizedBuildingGeometries(map.buildings);
  for (const key of Object.keys(bGeos.wallBuckets) as FacadeBucketKey[]) {
    const geo = bGeos.wallBuckets[key];
    if (geo) {
      const m = new THREE.Mesh(geo, facadeMaterials[key]);
      root.add(m);
      disposables.push(geo);
    }
  }
  if (bGeos.roofsGeo) {
    const roofsMesh = new THREE.Mesh(bGeos.roofsGeo, buildingRoofMat);
    root.add(roofsMesh);
    disposables.push(bGeos.roofsGeo);
  }
  if (bGeos.parapetsGeo) {
    const parapetsMesh = new THREE.Mesh(bGeos.parapetsGeo, parapetMat);
    root.add(parapetsMesh);
    disposables.push(bGeos.parapetsGeo);
  }

  // Iconic Chongqing Landmarks: Raffles Crystal Skybridge + Grand Theatre Sculpture + Jiefangbei Monument
  const rafflesCrystalRig = buildRafflesCrystalLandmark(
    map.buildings,
    rafflesCrystalMat,
    initialMode
  );
  root.add(rafflesCrystalRig.group);
  disposables.push(...rafflesCrystalRig.disposables);

  const grandTheatreRig = buildGrandTheatreSculpture(
    map.buildings,
    facadeMaterials.theatre,
    initialMode
  );
  root.add(grandTheatreRig.group);
  disposables.push(...grandTheatreRig.disposables);

  const jiefangbeiRig = buildJiefangbeiMonument(
    cityDetails.jiefangbeiMonument,
    maxAniso,
    initialMode
  );
  root.add(jiefangbeiRig.group);
  disposables.push(...jiefangbeiRig.disposables);

  // Wall-mounted authentic Chinese Chongqing shop signs (horizontal fascia + vertical hanging neon blades)
  const wallShopSignsRig = buildWallShopSignsGroup(
    cityDetails.shopSigns,
    maxAniso,
    initialMode
  );
  root.add(wallShopSignsRig.group);
  disposables.push(...wallShopSignsRig.disposables);

  // Instanced Rooftop Props: (1) Mechanical Penthouses, (2) Cylindrical Water Tanks, (3) HVAC Chiller Units
  const dummyRoof = new THREE.Object3D();
  if (bGeos.rooftopPenthouses.length > 0) {
    const boxGeo = new THREE.BoxGeometry(1, 1, 1);
    const boxMat = new THREE.MeshStandardMaterial({
      color: 0x67707e,
      roughness: 0.84,
      metalness: 0.16,
    });
    const inst = new THREE.InstancedMesh(boxGeo, boxMat, bGeos.rooftopPenthouses.length);
    for (let i = 0; i < bGeos.rooftopPenthouses.length; i++) {
      const rb = bGeos.rooftopPenthouses[i];
      dummyRoof.position.set(rb.x, rb.y, rb.z);
      dummyRoof.rotation.set(0, 0, 0);
      dummyRoof.scale.set(rb.sx, rb.sy, rb.sz);
      dummyRoof.updateMatrix();
      inst.setMatrixAt(i, dummyRoof.matrix);
    }
    inst.instanceMatrix.needsUpdate = true;
    root.add(inst);
    disposables.push(boxGeo, boxMat);
  }
  if (bGeos.rooftopWaterTanks.length > 0) {
    const tankGeo = new THREE.CylinderGeometry(1, 1, 1, 10);
    const tankMat = new THREE.MeshStandardMaterial({
      color: 0xa6b0bc,
      roughness: 0.45,
      metalness: 0.52,
    });
    const inst = new THREE.InstancedMesh(tankGeo, tankMat, bGeos.rooftopWaterTanks.length);
    for (let i = 0; i < bGeos.rooftopWaterTanks.length; i++) {
      const wt = bGeos.rooftopWaterTanks[i];
      dummyRoof.position.set(wt.x, wt.y, wt.z);
      dummyRoof.rotation.set(0, 0, 0);
      dummyRoof.scale.set(wt.r, wt.h, wt.r);
      dummyRoof.updateMatrix();
      inst.setMatrixAt(i, dummyRoof.matrix);
    }
    inst.instanceMatrix.needsUpdate = true;
    root.add(inst);
    disposables.push(tankGeo, tankMat);
  }
  if (bGeos.rooftopHvacUnits.length > 0) {
    const hvacGeo = new THREE.BoxGeometry(1, 1, 1);
    const hvacMat = new THREE.MeshStandardMaterial({
      color: 0x8a939e,
      roughness: 0.62,
      metalness: 0.38,
    });
    const inst = new THREE.InstancedMesh(hvacGeo, hvacMat, bGeos.rooftopHvacUnits.length);
    for (let i = 0; i < bGeos.rooftopHvacUnits.length; i++) {
      const hu = bGeos.rooftopHvacUnits[i];
      dummyRoof.position.set(hu.x, hu.y, hu.z);
      dummyRoof.rotation.set(0, 0, 0);
      dummyRoof.scale.set(hu.sx, hu.sy, hu.sz);
      dummyRoof.updateMatrix();
      inst.setMatrixAt(i, dummyRoof.matrix);
    }
    inst.instanceMatrix.needsUpdate = true;
    root.add(inst);
    disposables.push(hvacGeo, hvacMat);
  }

  // Instanced red aviation warning beacons on tall buildings (h > 36m)
  const beaconMat = new THREE.MeshBasicMaterial({ color: 0xff2f24 });
  let beaconMesh: THREE.InstancedMesh | null = null;
  if (bGeos.beacons.length > 0) {
    const bGeo = new THREE.SphereGeometry(0.68, 6, 5);
    beaconMesh = new THREE.InstancedMesh(bGeo, beaconMat, bGeos.beacons.length);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < bGeos.beacons.length; i++) {
      const [bx, by, bz] = bGeos.beacons[i];
      dummy.position.set(bx, by, bz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      beaconMesh.setMatrixAt(i, dummy.matrix);
    }
    beaconMesh.instanceMatrix.needsUpdate = true;
    root.add(beaconMesh);
    disposables.push(bGeo, beaconMat);
  } else {
    disposables.push(beaconMat);
  }

  // Traffic signals (strictly safe outer-sidewalk poles, NEVER inside lanes or tu===1 tunnels!)
  const signalRig = buildTrafficSignals(roadDetails.trafficSignalPoles);
  if (signalRig) {
    root.add(signalRig.group);
  }

  // Amber cat's-eye reflector markers along the exact shared visualGuardrails (excluding tunnel interiors)
  const bridgeReflectors = buildBridgeReflectors(visualGuardrails, map);
  if (bridgeReflectors) {
    root.add(bridgeReflectors.mesh);
    disposables.push(bridgeReflectors.geometry, bridgeReflectors.material);
  }

  const applyLighting = (
    mode: LightingMode,
    scene: THREE.Scene,
    r: THREE.WebGLRenderer
  ) => {
    const cfg = LIGHTING_PRESETS[mode];
    sky.uniforms.uTopColor.value.setHex(cfg.skyTop);
    sky.uniforms.uHorizonColor.value.setHex(cfg.skyHorizon);
    sky.uniforms.uBottomColor.value.setHex(cfg.skyBottom);

    scene.background = new THREE.Color(cfg.fogColor);
    scene.fog = new THREE.FogExp2(cfg.fogColor, cfg.fogDensity);

    hemiLight.color.setHex(cfg.hemiSky);
    hemiLight.groundColor.setHex(cfg.hemiGround);
    hemiLight.intensity = cfg.hemiIntensity;

    sunLight.color.setHex(cfg.sunColor);
    sunLight.intensity = cfg.sunIntensity;
    sunLight.position.set(...cfg.sunPos);

    rimLight.color.setHex(cfg.rimColor);
    rimLight.intensity = cfg.rimIntensity;

    groundMat.color.setHex(cfg.groundColor);
    roadMat.color.setHex(cfg.roadColor);
    mountainMat.color.setHex(cfg.mountainColor);
    markingMat.color.setHex(cfg.markingColor);
    yellowMarkingMat.color.setHex(
      mode === 'night' ? 0xffc91a : 0xf2b705
    );
    curbMat.color.setHex(
      mode === 'day' ? 0xedf2f8 : mode === 'dusk' ? 0x9ea4b2 : 0x606b7f
    );
    sidewalkMat.color.setHex(
      mode === 'day' ? 0xd0d4dc : mode === 'dusk' ? 0x7d7e8a : 0x424a5b
    );
    for (const arrowMat of laneArrowRig.materials) {
      arrowMat.color.setHex(cfg.markingColor);
    }
    signageRig.applyLighting(mode);

    const concreteEmissive = mode === 'day' ? 0.0 : mode === 'dusk' ? 0.2 : 0.34;
    guardrailMat.emissiveIntensity = concreteEmissive * 0.65;
    boxGirderMat.emissiveIntensity = concreteEmissive;
    chamferBeamMat.emissiveIntensity = concreteEmissive * 0.68;
    bridgePierMat.emissiveIntensity = concreteEmissive * 0.94;
    pierWaterlineMat.emissiveIntensity = concreteEmissive * 0.42;

    facadeMaterials.com.color.setHex(cfg.buildingTint);
    facadeMaterials.com.emissiveIntensity = cfg.windowEmissiveIntensity;
    facadeMaterials.comMech.color.setHex(cfg.buildingTint);
    facadeMaterials.ret.color.setHex(cfg.buildingTint);
    facadeMaterials.ret.emissiveIntensity = cfg.windowEmissiveIntensity * 1.05;
    facadeMaterials.retGround.color.setHex(cfg.buildingTint);
    facadeMaterials.retGround.emissiveIntensity = cfg.windowEmissiveIntensity * 1.15;
    facadeMaterials.res.color.setHex(cfg.buildingTint);
    facadeMaterials.res.emissiveIntensity = cfg.windowEmissiveIntensity * 0.92;
    facadeMaterials.pub.color.setHex(cfg.buildingTint);
    facadeMaterials.pub.emissiveIntensity = cfg.windowEmissiveIntensity * 0.88;
    facadeMaterials.ind.color.setHex(cfg.buildingTint);
    facadeMaterials.ind.emissiveIntensity = cfg.windowEmissiveIntensity * 0.58;
    const setMatFog = (mat: THREE.MeshStandardMaterial, useFog: boolean) => {
      if (mat.fog !== useFog) {
        mat.fog = useFog;
        mat.needsUpdate = true;
      }
    };
    facadeMaterials.raffles.emissive.setHex(
      mode === 'night' ? 0xffffff : mode === 'dusk' ? 0xedf8ff : 0xd2f4ff
    );
    facadeMaterials.raffles.color.setHex(
      mode === 'night' ? 0x0c182e : mode === 'dusk' ? 0x9ab8d8 : 0xffffff
    );
    facadeMaterials.raffles.metalness =
      mode === 'night' ? 0.16 : mode === 'dusk' ? 0.44 : 0.68;
    facadeMaterials.raffles.envMapIntensity =
      mode === 'night' ? 0.06 : mode === 'dusk' ? 0.42 : 0.92;
    facadeMaterials.raffles.emissiveIntensity =
      mode === 'night' ? 1.75 : mode === 'dusk' ? 0.95 : 0.06;
    setMatFog(facadeMaterials.raffles, mode !== 'night');

    facadeMaterials.theatre.emissiveIntensity = cfg.windowEmissiveIntensity * 1.08;
    parapetMat.color.setHex(cfg.buildingTint);

    rafflesCrystalMat.color.setHex(
      mode === 'night' ? 0x2a1c0c : mode === 'dusk' ? 0xc8dcf0 : 0xeaf7ff
    );
    rafflesCrystalMat.metalness =
      mode === 'night' ? 0.14 : mode === 'dusk' ? 0.44 : 0.62;
    rafflesCrystalMat.envMapIntensity =
      mode === 'night' ? 0.06 : mode === 'dusk' ? 0.42 : 0.95;
    rafflesCrystalMat.emissive.setHex(
      mode === 'night' ? 0xffc038 : mode === 'dusk' ? 0xffe4a0 : 0xffffff
    );
    rafflesCrystalMat.emissiveIntensity =
      mode === 'night' ? 1.95 : mode === 'dusk' ? 1.05 : 0.08;
    setMatFog(rafflesCrystalMat, mode !== 'night');

    rafflesCrystalRig.applyLighting(mode);
    grandTheatreRig.applyLighting(mode);
    jiefangbeiRig.applyLighting(mode);
    wallShopSignsRig.applyLighting(mode);

    if (beaconMesh) {
      beaconMesh.visible = mode !== 'day';
    }

    v2Env.applyLighting(mode);

    if (bridgeReflectors) {
      if (mode === 'night') {
        bridgeReflectors.mesh.visible = true;
        bridgeReflectors.material.color.setHex(0xffb838);
        bridgeReflectors.material.opacity = 1.0;
      } else if (mode === 'dusk') {
        bridgeReflectors.mesh.visible = true;
        bridgeReflectors.material.color.setHex(0xffa430);
        bridgeReflectors.material.opacity = 0.65;
      } else {
        bridgeReflectors.mesh.visible = false;
      }
    }

    r.toneMappingExposure = cfg.exposure;
  };

  return {
    root,
    skyMesh: sky.mesh,
    skyUniforms: sky.uniforms,
    hemiLight,
    sunLight,
    rimLight,
    groundMat,
    roadMat,
    buildingWallMat,
    buildingRoofMat,
    mountainMat,
    markingMat,
    signals: signalRig,
    applyLighting,
    updateEnvironment: (elapsed: number, playerX: number, playerZ: number) => {
      v2Env.update(elapsed, playerX, playerZ);
      if (beaconMesh && beaconMesh.visible) {
        const pulse = Math.sin(elapsed * 2.4) > 0.15;
        beaconMat.color.setHex(pulse ? 0xff2f24 : 0x55120e);
      }
    },
    dispose: () => {
      v2Env.dispose();
      for (const d of disposables) d.dispose();
      if (signalRig) {
        signalRig.group.traverse((child) => {
          if ((child as THREE.Mesh).isMesh) {
            const m = child as THREE.Mesh;
            m.geometry.dispose();
            if (Array.isArray(m.material)) m.material.forEach((mt) => mt.dispose());
            else m.material.dispose();
          }
        });
      }
    },
  };
}

/**
 * Builds a composite low-poly grand-tourer sports car facing -Z at yaw = 0,
 * pivoted at bottom-center flush with the road deck.
 */
export function buildSportsCar(): CarRig {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];

  const paintMat = new THREE.MeshPhysicalMaterial({
    color: 0xe8482d, // Vibrant Chongqing vermilion racing red
    metalness: 0.72,
    roughness: 0.24,
    clearcoat: 1.0,
    clearcoatRoughness: 0.1,
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: 0x1a1e26,
    metalness: 0.35,
    roughness: 0.68,
  });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x142030,
    metalness: 0.18,
    roughness: 0.08,
    clearcoat: 1.0,
  });
  const chromeMat = new THREE.MeshStandardMaterial({
    color: 0xdce3ec,
    metalness: 0.94,
    roughness: 0.18,
  });
  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x181a1f,
    roughness: 0.9,
    metalness: 0.04,
  });
  const stripeMat = new THREE.MeshStandardMaterial({
    color: 0xfaf6ee,
    roughness: 0.32,
    metalness: 0.2,
  });
  const headlightLampMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: new THREE.Color(0xfff1cc),
    emissiveIntensity: 2.2,
    roughness: 0.1,
  });
  const tailLightMat = new THREE.MeshStandardMaterial({
    color: 0xff2b20,
    emissive: new THREE.Color(0xff2318),
    emissiveIntensity: 0.85,
    roughness: 0.15,
  });
  const headlightBeamTex = createHeadlightBeamTexture();
  const headlightBeamMat = new THREE.MeshBasicMaterial({
    map: headlightBeamTex,
    color: 0xffe8b8,
    transparent: true,
    opacity: 0.28,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  disposables.push(headlightBeamTex);

  disposables.push(
    paintMat,
    trimMat,
    glassMat,
    chromeMat,
    tireMat,
    stripeMat,
    headlightLampMat,
    tailLightMat,
    headlightBeamMat
  );

  // 1. Primary lower body chassis (sculpted extruded side profile)
  const bodyShape = new THREE.Shape();
  bodyShape.moveTo(-2.15, 0.32); // rear bottom
  bodyShape.lineTo(2.15, 0.30);  // front splitter bottom
  bodyShape.lineTo(2.22, 0.56);  // nose tip
  bodyShape.lineTo(1.72, 0.78);  // hood slope
  bodyShape.lineTo(0.85, 0.88);  // base of windshield
  bodyShape.lineTo(-1.35, 0.92); // rear deck
  bodyShape.lineTo(-2.18, 0.82); // rear tail edge
  bodyShape.lineTo(-2.22, 0.44);
  bodyShape.closePath();

  const bodyGeo = new THREE.ExtrudeGeometry(bodyShape, {
    depth: 1.72,
    bevelEnabled: true,
    bevelThickness: 0.11,
    bevelSize: 0.08,
    bevelSegments: 2,
  });
  // Center extrusion width around Z=0, then rotate +Y so nose (+X in shape) points to -Z
  bodyGeo.translate(0, 0, -0.86);
  bodyGeo.rotateY(Math.PI / 2);
  const bodyMesh = new THREE.Mesh(bodyGeo, paintMat);
  group.add(bodyMesh);
  disposables.push(bodyGeo);

  // 2. Cabin greenhouse canopy
  const cabShape = new THREE.Shape();
  cabShape.moveTo(-1.25, 0.86);
  cabShape.lineTo(0.88, 0.84);
  cabShape.lineTo(0.28, 1.32);
  cabShape.lineTo(-0.78, 1.32);
  cabShape.closePath();
  const cabGeo = new THREE.ExtrudeGeometry(cabShape, {
    depth: 1.44,
    bevelEnabled: true,
    bevelThickness: 0.06,
    bevelSize: 0.04,
    bevelSegments: 2,
  });
  cabGeo.translate(0, 0, -0.72);
  cabGeo.rotateY(Math.PI / 2);
  const cabMesh = new THREE.Mesh(cabGeo, glassMat);
  group.add(cabMesh);
  disposables.push(cabGeo);

  // 3. Roof cap + subtle racing stripe
  const roofGeo = new THREE.BoxGeometry(1.36, 0.06, 0.96);
  const roofMesh = new THREE.Mesh(roofGeo, paintMat);
  roofMesh.position.set(0, 1.34, 0.25);
  group.add(roofMesh);
  disposables.push(roofGeo);

  const stripeGeo = new THREE.BoxGeometry(0.18, 0.02, 1.2);
  const hoodStripe = new THREE.Mesh(stripeGeo, stripeMat);
  hoodStripe.position.set(0, 0.84, -1.35);
  hoodStripe.rotation.x = 0.09;
  group.add(hoodStripe);
  disposables.push(stripeGeo);

  // 4. Front splitter & rear diffuser
  const splitterGeo = new THREE.BoxGeometry(1.98, 0.08, 0.36);
  const splitter = new THREE.Mesh(splitterGeo, trimMat);
  splitter.position.set(0, 0.28, -2.14);
  group.add(splitter);
  disposables.push(splitterGeo);

  const diffGeo = new THREE.BoxGeometry(1.88, 0.16, 0.28);
  const diffuser = new THREE.Mesh(diffGeo, trimMat);
  diffuser.position.set(0, 0.32, 2.16);
  group.add(diffuser);
  disposables.push(diffGeo);

  // 5. Rear GT Wing Spoiler + twin pylons
  const wingGeo = new THREE.BoxGeometry(1.94, 0.07, 0.34);
  const wing = new THREE.Mesh(wingGeo, trimMat);
  wing.position.set(0, 1.22, 1.92);
  wing.rotation.x = -0.1;
  group.add(wing);

  const pylonGeo = new THREE.BoxGeometry(0.08, 0.32, 0.2);
  const leftPylon = new THREE.Mesh(pylonGeo, paintMat);
  leftPylon.position.set(-0.58, 1.04, 1.9);
  const rightPylon = new THREE.Mesh(pylonGeo, paintMat);
  rightPylon.position.set(0.58, 1.04, 1.9);
  group.add(leftPylon, rightPylon);
  disposables.push(wingGeo, pylonGeo);

  // 6. Side wing mirrors
  const mirrorGeo = new THREE.BoxGeometry(0.24, 0.1, 0.16);
  const lMir = new THREE.Mesh(mirrorGeo, paintMat);
  lMir.position.set(-0.96, 0.96, -0.45);
  const rMir = new THREE.Mesh(mirrorGeo, paintMat);
  rMir.position.set(0.96, 0.96, -0.45);
  group.add(lMir, rMir);
  disposables.push(mirrorGeo);

  // 7. Twin chrome exhaust tips
  const exGeo = new THREE.CylinderGeometry(0.065, 0.075, 0.2, 10);
  exGeo.rotateX(Math.PI / 2);
  const exL = new THREE.Mesh(exGeo, chromeMat);
  exL.position.set(-0.46, 0.34, 2.26);
  const exR = new THREE.Mesh(exGeo, chromeMat);
  exR.position.set(0.46, 0.34, 2.26);
  group.add(exL, exR);
  disposables.push(exGeo);

  // 8. Twin LED headlights + light cones
  const lampGeo = new THREE.BoxGeometry(0.46, 0.1, 0.12);
  const hlL = new THREE.Mesh(lampGeo, headlightLampMat);
  hlL.position.set(-0.62, 0.63, -2.23);
  const hlR = new THREE.Mesh(lampGeo, headlightLampMat);
  hlR.position.set(0.62, 0.63, -2.23);
  group.add(hlL, hlR);

  const beamGeo = new THREE.PlaneGeometry(3.4, 15.5);
  beamGeo.rotateX(-Math.PI / 2);
  const beamL = new THREE.Mesh(beamGeo, headlightBeamMat);
  beamL.position.set(-0.68, 0.09, -9.9);
  const beamR = new THREE.Mesh(beamGeo, headlightBeamMat);
  beamR.position.set(0.68, 0.09, -9.9);
  group.add(beamL, beamR);
  disposables.push(lampGeo, beamGeo);

  // Small local warm headlight glow ahead of nose
  const headlightSpot = new THREE.PointLight(0xffeac0, 1.4, 28, 1.5);
  headlightSpot.position.set(0, 1.1, -4.6);
  group.add(headlightSpot);

  // 9. Rear continuous LED brake/tail light bar
  const tailGeo = new THREE.BoxGeometry(1.78, 0.12, 0.1);
  const tailBar = new THREE.Mesh(tailGeo, tailLightMat);
  tailBar.position.set(0, 0.69, 2.23);
  group.add(tailBar);
  disposables.push(tailGeo);

  // 10. Four wheels (front pair inside steering pivots)
  const tireGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.28, 16);
  tireGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.3, 10);
  rimGeo.rotateZ(Math.PI / 2);
  const spokeGeo = new THREE.BoxGeometry(0.32, 0.06, 0.38);
  disposables.push(tireGeo, rimGeo, spokeGeo);

  const makeWheel = () => {
    const wGroup = new THREE.Group();
    const tire = new THREE.Mesh(tireGeo, tireMat);
    const rim = new THREE.Mesh(rimGeo, chromeMat);
    const s1 = new THREE.Mesh(spokeGeo, trimMat);
    const s2 = new THREE.Mesh(spokeGeo, trimMat);
    s2.rotation.x = Math.PI / 2;
    wGroup.add(tire, rim, s1, s2);
    return wGroup;
  };

  const frontLeftPivot = new THREE.Group();
  frontLeftPivot.position.set(-0.98, 0.36, -1.36);
  const flWheel = makeWheel();
  frontLeftPivot.add(flWheel);

  const frontRightPivot = new THREE.Group();
  frontRightPivot.position.set(0.98, 0.36, -1.36);
  const frWheel = makeWheel();
  frontRightPivot.add(frWheel);

  const rlWheel = makeWheel();
  rlWheel.position.set(-0.98, 0.36, 1.32);
  const rrWheel = makeWheel();
  rrWheel.position.set(0.98, 0.36, 1.32);

  group.add(frontLeftPivot, frontRightPivot, rlWheel, rrWheel);

  // 11. Twin blue-cyan nitro exhaust flames (hidden unless boosting)
  const flameGeo = new THREE.ConeGeometry(0.11, 1.15, 8);
  flameGeo.rotateX(Math.PI / 2); // Point cone tip toward +Z rear
  const nitroFlameMat = new THREE.MeshBasicMaterial({
    color: 0x3be6ff,
    transparent: true,
    opacity: 0.0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const flameL = new THREE.Mesh(flameGeo, nitroFlameMat);
  flameL.position.set(-0.46, 0.34, 2.86);
  const flameR = new THREE.Mesh(flameGeo, nitroFlameMat);
  flameR.position.set(0.46, 0.34, 2.86);
  flameL.visible = false;
  flameR.visible = false;
  group.add(flameL, flameR);
  disposables.push(flameGeo, nitroFlameMat);

  // 12. Soft radial contact shadow grounded underneath the car
  const shadowTex = createContactShadowTexture();
  const shadowGeo = new THREE.PlaneGeometry(3.2, 5.4);
  shadowGeo.rotateX(-Math.PI / 2);
  const shadowMat = new THREE.MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    depthWrite: false,
    opacity: 0.72,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  const contactShadow = new THREE.Mesh(shadowGeo, shadowMat);
  contactShadow.position.y = 0.04;
  group.add(contactShadow);
  disposables.push(shadowTex, shadowGeo, shadowMat);

  return {
    group,
    frontLeftPivot,
    frontRightPivot,
    wheelMeshes: [flWheel, frWheel, rlWheel, rrWheel],
    tailLightMat,
    headlightBeamMat,
    headlightLampMat,
    headlightSpot,
    nitroFlames: [flameL, flameR],
    nitroFlameMat,
    contactShadow,
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}

/**
 * Builds a nimble Chongqing-style urban scooter / motorbike with rider silhouette,
 * lean-enabled bodyTilt group, steering fork, spinning wheels, LED headlamp + beam,
 * brake light, and blue-cyan nitro exhaust flame. Faces -Z at yaw = 0.
 */
export function buildScooterRig(): ScooterRig {
  const group = new THREE.Group();
  const bodyTilt = new THREE.Group();
  group.add(bodyTilt);
  const disposables: Array<{ dispose: () => void }> = [];

  const bodyPaintMat = new THREE.MeshPhysicalMaterial({
    color: 0x20d6c2, // Electric Chongqing teal-cyan
    metalness: 0.55,
    roughness: 0.28,
    clearcoat: 0.9,
  });
  const darkMat = new THREE.MeshStandardMaterial({
    color: 0x1b2028,
    roughness: 0.72,
    metalness: 0.25,
  });
  const riderJacketMat = new THREE.MeshStandardMaterial({
    color: 0xff6b35, // High-contrast vermilion courier/rider jacket
    roughness: 0.78,
  });
  const helmetMat = new THREE.MeshPhysicalMaterial({
    color: 0xf4f6f8,
    roughness: 0.2,
    metalness: 0.15,
    clearcoat: 1.0,
  });
  const chromeMat = new THREE.MeshStandardMaterial({
    color: 0xdce4ee,
    metalness: 0.9,
    roughness: 0.2,
  });
  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x181a1f,
    roughness: 0.92,
  });
  const headlightLampMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: new THREE.Color(0xfff1cc),
    emissiveIntensity: 2.2,
  });
  const tailLightMat = new THREE.MeshStandardMaterial({
    color: 0xff2b20,
    emissive: new THREE.Color(0xff2318),
    emissiveIntensity: 0.9,
  });
  const beamTex = createHeadlightBeamTexture();
  const headlightBeamMat = new THREE.MeshBasicMaterial({
    map: beamTex,
    color: 0xffe8b8,
    transparent: true,
    opacity: 0.28,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  disposables.push(
    bodyPaintMat,
    darkMat,
    riderJacketMat,
    helmetMat,
    chromeMat,
    tireMat,
    headlightLampMat,
    tailLightMat,
    beamTex,
    headlightBeamMat
  );

  // Step-through deck + rear body shell
  const deckGeo = new THREE.BoxGeometry(0.46, 0.16, 1.35);
  const deck = new THREE.Mesh(deckGeo, darkMat);
  deck.position.set(0, 0.34, 0.02);
  const rearShellGeo = new THREE.BoxGeometry(0.54, 0.42, 0.95);
  const rearShell = new THREE.Mesh(rearShellGeo, bodyPaintMat);
  rearShell.position.set(0, 0.62, 0.56);
  const saddleGeo = new THREE.BoxGeometry(0.42, 0.14, 0.78);
  const saddle = new THREE.Mesh(saddleGeo, darkMat);
  saddle.position.set(0, 0.86, 0.48);
  bodyTilt.add(deck, rearShell, saddle);
  disposables.push(deckGeo, rearShellGeo, saddleGeo);

  // Front fairing shield
  const fairingGeo = new THREE.BoxGeometry(0.52, 0.72, 0.28);
  const fairing = new THREE.Mesh(fairingGeo, bodyPaintMat);
  fairing.position.set(0, 0.76, -0.58);
  fairing.rotation.x = 0.22;
  bodyTilt.add(fairing);
  disposables.push(fairingGeo);

  // Rider silhouette (legs, torso, arms, helmet + visor)
  const legGeo = new THREE.BoxGeometry(0.16, 0.5, 0.22);
  const legL = new THREE.Mesh(legGeo, darkMat);
  legL.position.set(-0.18, 0.62, -0.14);
  const legR = new THREE.Mesh(legGeo, darkMat);
  legR.position.set(0.18, 0.62, -0.14);
  const torsoGeo = new THREE.BoxGeometry(0.44, 0.58, 0.26);
  const torso = new THREE.Mesh(torsoGeo, riderJacketMat);
  torso.position.set(0, 1.24, 0.22);
  torso.rotation.x = 0.26;
  const armGeo = new THREE.BoxGeometry(0.13, 0.14, 0.52);
  const armL = new THREE.Mesh(armGeo, riderJacketMat);
  armL.position.set(-0.26, 1.26, -0.18);
  armL.rotation.x = -0.22;
  const armR = new THREE.Mesh(armGeo, riderJacketMat);
  armR.position.set(0.26, 1.26, -0.18);
  armR.rotation.x = -0.22;
  const helmetGeo = new THREE.SphereGeometry(0.21, 12, 10);
  const helmet = new THREE.Mesh(helmetGeo, helmetMat);
  helmet.position.set(0, 1.66, 0.12);
  const visorGeo = new THREE.BoxGeometry(0.28, 0.12, 0.14);
  const visor = new THREE.Mesh(visorGeo, darkMat);
  visor.position.set(0, 1.65, -0.05);
  bodyTilt.add(legL, legR, torso, armL, armR, helmet, visor);
  disposables.push(legGeo, torsoGeo, armGeo, helmetGeo, visorGeo);

  // Rear tail rack & continuous LED brake lamp
  const rackGeo = new THREE.BoxGeometry(0.38, 0.08, 0.32);
  const rack = new THREE.Mesh(rackGeo, darkMat);
  rack.position.set(0, 0.86, 1.05);
  const tailGeo = new THREE.BoxGeometry(0.4, 0.12, 0.08);
  const tailBar = new THREE.Mesh(tailGeo, tailLightMat);
  tailBar.position.set(0, 0.72, 1.06);
  bodyTilt.add(rack, tailBar);
  disposables.push(rackGeo, tailGeo);

  // Front steering pivot (handlebars, mirrors, fork, lamp, front wheel)
  const frontPivot = new THREE.Group();
  frontPivot.position.set(0, 0.32, -0.78);
  bodyTilt.add(frontPivot);

  const forkGeo = new THREE.CylinderGeometry(0.035, 0.035, 0.86, 8);
  const forkL = new THREE.Mesh(forkGeo, chromeMat);
  forkL.position.set(-0.11, 0.42, 0.04);
  forkL.rotation.x = 0.2;
  const forkR = new THREE.Mesh(forkGeo, chromeMat);
  forkR.position.set(0.11, 0.42, 0.04);
  forkR.rotation.x = 0.2;
  const barGeo = new THREE.CylinderGeometry(0.028, 0.028, 0.82, 8);
  barGeo.rotateZ(Math.PI / 2);
  const handlebar = new THREE.Mesh(barGeo, darkMat);
  handlebar.position.set(0, 0.86, 0.12);
  const mirrorGeo = new THREE.BoxGeometry(0.12, 0.08, 0.06);
  const mirL = new THREE.Mesh(mirrorGeo, chromeMat);
  mirL.position.set(-0.42, 1.0, 0.1);
  const mirR = new THREE.Mesh(mirrorGeo, chromeMat);
  mirR.position.set(0.42, 1.0, 0.1);
  const lampGeo = new THREE.BoxGeometry(0.28, 0.16, 0.12);
  const lamp = new THREE.Mesh(lampGeo, headlightLampMat);
  lamp.position.set(0, 0.62, -0.06);
  frontPivot.add(forkL, forkR, handlebar, mirL, mirR, lamp);
  disposables.push(forkGeo, barGeo, mirrorGeo, lampGeo);

  // Wheels
  const tireGeo = new THREE.CylinderGeometry(0.28, 0.28, 0.16, 14);
  tireGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(0.16, 0.16, 0.18, 10);
  rimGeo.rotateZ(Math.PI / 2);
  const makeWheel = () => {
    const wg = new THREE.Group();
    wg.add(new THREE.Mesh(tireGeo, tireMat), new THREE.Mesh(rimGeo, chromeMat));
    return wg;
  };
  const fWheel = makeWheel();
  frontPivot.add(fWheel);
  const rWheel = makeWheel();
  rWheel.position.set(0, 0.28, 0.72);
  bodyTilt.add(rWheel);
  disposables.push(tireGeo, rimGeo);

  // Soft headlight projection beam & point light
  const beamGeo = new THREE.PlaneGeometry(2.6, 13.5);
  beamGeo.rotateX(-Math.PI / 2);
  const beam = new THREE.Mesh(beamGeo, headlightBeamMat);
  beam.position.set(0, 0.09, -7.8);
  group.add(beam);
  disposables.push(beamGeo);

  const headlightSpot = new THREE.PointLight(0xffeac0, 1.2, 22, 1.5);
  headlightSpot.position.set(0, 0.9, -3.5);
  group.add(headlightSpot);

  // Blue-cyan nitro exhaust flame
  const flameGeo = new THREE.ConeGeometry(0.09, 0.95, 8);
  flameGeo.rotateX(Math.PI / 2);
  const nitroFlameMat = new THREE.MeshBasicMaterial({
    color: 0x3be6ff,
    transparent: true,
    opacity: 0.0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const flame = new THREE.Mesh(flameGeo, nitroFlameMat);
  flame.position.set(0.22, 0.34, 1.38);
  flame.visible = false;
  bodyTilt.add(flame);
  disposables.push(flameGeo, nitroFlameMat);

  // Contact shadow disc
  const shadowTex = createContactShadowTexture();
  const shadowGeo = new THREE.PlaneGeometry(1.45, 2.9);
  shadowGeo.rotateX(-Math.PI / 2);
  const shadowMat = new THREE.MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    depthWrite: false,
    opacity: 0.68,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  const contactShadow = new THREE.Mesh(shadowGeo, shadowMat);
  contactShadow.position.y = 0.04;
  group.add(contactShadow);
  disposables.push(shadowTex, shadowGeo, shadowMat);

  return {
    group,
    bodyTilt,
    frontPivot,
    wheelMeshes: [fWheel, rWheel],
    tailLightMat,
    headlightBeamMat,
    headlightLampMat,
    headlightSpot,
    nitroFlames: [flame],
    nitroFlameMat,
    contactShadow,
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}
