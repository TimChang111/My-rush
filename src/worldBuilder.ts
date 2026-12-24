import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { buildChongqingV2Environment } from './chongqingV2';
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
  createLaneArrowTextures,
  createSignBackplateTexture,
  createSpeedLimitSignTexture,
  createStreetNameSignTexture,
  createWornAsphaltTextures,
} from './envTextures';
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
    fogDensity: 0.00084,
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

type FacadeBucketKey = Exclude<BuildingCategory, 'hot'> | 'raffles' | 'theatre';

interface RooftopPropCoord {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
}

/**
 * Builds merged skyscraper wall geometries grouped into 5 architectural categories
 * plus dedicated Raffles City Chongqing (incl. floating 水晶连廊 skybridge) and Grand Theatre.
 */
function buildCategorizedBuildingGeometries(buildings: NormalizedBuilding[]): {
  wallBuckets: Record<FacadeBucketKey, THREE.BufferGeometry | null>;
  skybridgeGeo: THREE.BufferGeometry | null;
  roofsGeo: THREE.BufferGeometry | null;
  rooftopBoxes: RooftopPropCoord[];
  beacons: Array<[number, number, number]>;
} {
  const bucketArrays: Record<FacadeBucketKey, THREE.BufferGeometry[]> = {
    com: [],
    ret: [],
    res: [],
    pub: [],
    ind: [],
    raffles: [],
    theatre: [],
  };
  const roofGeos: THREE.BufferGeometry[] = [];
  const skybridgeGeos: THREE.BufferGeometry[] = [];
  const rooftopBoxes: RooftopPropCoord[] = [];
  const beacons: Array<[number, number, number]> = [];

  const palettes: Record<FacadeBucketKey, number[]> = {
    com: [0xd4dfec, 0xc3d2e4, 0xd8d2c6, 0xb2c3d8],
    ret: [0xf6efe6, 0xeae5df, 0xf2e4d8, 0xe2e8ee],
    res: [0xe6dcd0, 0xdad5cd, 0xdfc4b2, 0xd1d6dc, 0xebe3d5],
    pub: [0xded8ce, 0xcdd6de],
    ind: [0xc0c4cc, 0xb4b8be, 0xc8c2ba],
    raffles: [0xeef6ff],
    theatre: [0xdaf8f2],
  };

  const roofColor = new THREE.Color(0x3a3f4a);

  for (let idx = 0; idx < buildings.length; idx++) {
    const b = buildings[idx];
    if (b.p.length < 3) continue;
    // Skip buildings obstructing an open tunnel portal's 22m outward clearance corridor
    if (b.tunnelClearance === 'portal_removed') continue;

    const shape = new THREE.Shape();
    shape.moveTo(b.p[0][0], -b.p[0][1]);
    for (let i = 1; i < b.p.length; i++) {
      shape.lineTo(b.p[i][0], -b.p[i][1]);
    }
    shape.closePath();

    // Special floating crystal skybridge (水晶连廊) across Raffles City towers
    if (b.isFloatingSkybridge) {
      const bridgeDepth = 22;
      const bridgeBaseY = Math.max(180, b.height - bridgeDepth);
      const sbGeo = new THREE.ExtrudeGeometry(shape, {
        depth: bridgeDepth,
        bevelEnabled: false,
        steps: 1,
      });
      sbGeo.rotateX(-Math.PI / 2);
      sbGeo.translate(0, bridgeBaseY, 0);
      skybridgeGeos.push(normalizeGeo(sbGeo, false));
      sbGeo.dispose();
      continue;
    }

    // Tunnel-through-building ("隧道穿樓"): lift building bottom cleanly atop tunnel roof slab
    const isElevatedOverTunnel = b.tunnelClearance === 'elevated';
    const renderBaseY = isElevatedOverTunnel
      ? Math.max(b.baseY ?? TUNNEL_BUILDING_BASE_Y, TUNNEL_INNER_HEIGHT + 0.75)
      : 0;
    const extrudeDepth = b.height - renderBaseY;
    // Low single-story sheds entirely submerged beneath tunnel roof height are omitted
    if (isElevatedOverTunnel && extrudeDepth < 1.5) continue;

    const extruded = new THREE.ExtrudeGeometry(shape, {
      depth: Math.max(1.5, extrudeDepth),
      bevelEnabled: false,
      steps: 1,
    });

    // Align ExtrudeGeometry: (x, -z, extrudeY) -> rotateX(-PI/2) -> (x, extrudeY, z)
    extruded.rotateX(-Math.PI / 2);
    if (renderBaseY > 0) {
      extruded.translate(0, renderBaseY, 0);
    }

    const nonIdx = extruded.index ? extruded.toNonIndexed() : extruded;
    const pos = nonIdx.attributes.position as THREE.BufferAttribute;
    const norm = nonIdx.attributes.normal as THREE.BufferAttribute;
    const uv = nonIdx.attributes.uv as THREE.BufferAttribute;

    let bucketKey: FacadeBucketKey;
    if (b.isRafflesTower) bucketKey = 'raffles';
    else if (b.isGrandTheatre) bucketKey = 'theatre';
    else if (b.category === 'hot') bucketKey = 'com';
    else bucketKey = b.category;

    const pal = palettes[bucketKey];
    const tint = new THREE.Color(
      pal[Math.floor(Math.abs(b.cx * 7 + b.cz * 13 + idx)) % pal.length]
    );

    const wPos: number[] = [];
    const wNorm: number[] = [];
    const wUv: number[] = [];
    const wCol: number[] = [];

    const rPos: number[] = [];
    const rNorm: number[] = [];
    const rUv: number[] = [];
    const rCol: number[] = [];

    const tileW = bucketKey === 'ret' ? 32 : bucketKey === 'res' ? 42 : 48;
    const tileH = bucketKey === 'ret' ? 36 : bucketKey === 'res' ? 58 : 64;
    const midY = renderBaseY + extrudeDepth * 0.5;

    for (let i = 0; i < pos.count; i += 3) {
      const ny = (norm.getY(i) + norm.getY(i + 1) + norm.getY(i + 2)) / 3;
      const py = (pos.getY(i) + pos.getY(i + 1) + pos.getY(i + 2)) / 3;

      if (ny > 0.72 && py > midY) {
        for (let k = 0; k < 3; k++) {
          const vi = i + k;
          rPos.push(pos.getX(vi), pos.getY(vi), pos.getZ(vi));
          rNorm.push(norm.getX(vi), norm.getY(vi), norm.getZ(vi));
          rUv.push(uv.getX(vi) * 0.05, uv.getY(vi) * 0.05);
          rCol.push(roofColor.r, roofColor.g, roofColor.b);
        }
      } else if (ny < -0.72) {
        if (renderBaseY > 0.1) {
          // Solid concrete underside soffit for lifted "tunnel-through-building" structures
          for (let k = 0; k < 3; k++) {
            const vi = i + k;
            rPos.push(pos.getX(vi), pos.getY(vi), pos.getZ(vi));
            rNorm.push(norm.getX(vi), norm.getY(vi), norm.getZ(vi));
            rUv.push(uv.getX(vi) * 0.05, uv.getY(vi) * 0.05);
            rCol.push(roofColor.r, roofColor.g, roofColor.b);
          }
        }
        continue;
      } else {
        const nx = Math.abs(norm.getX(i));
        for (let k = 0; k < 3; k++) {
          const vi = i + k;
          const vx = pos.getX(vi);
          const vy = pos.getY(vi);
          const vz = pos.getZ(vi);
          wPos.push(vx, vy, vz);
          wNorm.push(norm.getX(vi), norm.getY(vi), norm.getZ(vi));
          const uCoord = (nx > 0.5 ? vz : vx) / tileW;
          const relY = vy - renderBaseY;
          // Anchor ground-floor retail shopfront & awnings cleanly at base
          const vCoord =
            bucketKey === 'ret'
              ? Math.min(0.99, relY / Math.max(24, extrudeDepth > 36 ? 36 : extrudeDepth))
              : vy / tileH;
          wUv.push(uCoord, vCoord);
          wCol.push(tint.r, tint.g, tint.b);
        }
      }
    }

    if (wPos.length > 0) {
      const wg = new THREE.BufferGeometry();
      wg.setAttribute('position', new THREE.Float32BufferAttribute(wPos, 3));
      wg.setAttribute('normal', new THREE.Float32BufferAttribute(wNorm, 3));
      wg.setAttribute('uv', new THREE.Float32BufferAttribute(wUv, 2));
      wg.setAttribute('color', new THREE.Float32BufferAttribute(wCol, 3));
      bucketArrays[bucketKey].push(wg);
    }

    if (rPos.length > 0) {
      const rg = new THREE.BufferGeometry();
      rg.setAttribute('position', new THREE.Float32BufferAttribute(rPos, 3));
      rg.setAttribute('normal', new THREE.Float32BufferAttribute(rNorm, 3));
      rg.setAttribute('uv', new THREE.Float32BufferAttribute(rUv, 2));
      rg.setAttribute('color', new THREE.Float32BufferAttribute(rCol, 3));
      roofGeos.push(rg);

      // Rooftop mechanical parapet boxes & red aviation warning beacons (h > 25m)
      if (b.height > 25 && !b.isGrandTheatre) {
        const capW = Math.min(14, Math.max(3.6, (b.maxX - b.minX) * 0.28));
        const capD = Math.min(14, Math.max(3.6, (b.maxZ - b.minZ) * 0.28));
        const capH = b.height > 90 ? 5.5 + (idx % 4) * 1.4 : 2.6 + (idx % 3) * 0.8;
        rooftopBoxes.push({
          x: b.cx,
          y: b.height + capH * 0.5,
          z: b.cz,
          sx: capW,
          sy: capH,
          sz: capD,
        });
        if (b.height > 32) {
          beacons.push([b.cx, b.height + capH + 1.1, b.cz]);
        }
      }
    }

    extruded.dispose();
    if (nonIdx !== extruded) nonIdx.dispose();
  }

  return {
    wallBuckets: {
      com: safeMerge(bucketArrays.com),
      ret: safeMerge(bucketArrays.ret),
      res: safeMerge(bucketArrays.res),
      pub: safeMerge(bucketArrays.pub),
      ind: safeMerge(bucketArrays.ind),
      raffles: safeMerge(bucketArrays.raffles),
      theatre: safeMerge(bucketArrays.theatre),
    },
    skybridgeGeo: safeMerge(skybridgeGeos),
    roofsGeo: safeMerge(roofGeos),
    rooftopBoxes,
    beacons,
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

  // Categorized Buildings (5 facade sets + Raffles City + Grand Theatre) + rooftop boxes & aviation beacons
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
      roughness: 0.62,
      metalness: 0.34,
      envMapIntensity: 0.52,
    }),
    ret: new THREE.MeshStandardMaterial({
      color: LIGHTING_PRESETS[initialMode].buildingTint,
      vertexColors: true,
      map: facadeLib.byCategory.ret.map,
      emissive: new THREE.Color(0xffffff),
      emissiveMap: facadeLib.byCategory.ret.emissiveMap,
      emissiveIntensity: LIGHTING_PRESETS[initialMode].windowEmissiveIntensity * 1.15,
      roughnessMap: facadeLib.byCategory.ret.roughnessMap,
      roughness: 0.72,
      metalness: 0.14,
      envMapIntensity: 0.32,
    }),
    res: new THREE.MeshStandardMaterial({
      color: LIGHTING_PRESETS[initialMode].buildingTint,
      vertexColors: true,
      map: facadeLib.byCategory.res.map,
      emissive: new THREE.Color(0xffffff),
      emissiveMap: facadeLib.byCategory.res.emissiveMap,
      emissiveIntensity: LIGHTING_PRESETS[initialMode].windowEmissiveIntensity * 0.95,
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
      emissiveIntensity: LIGHTING_PRESETS[initialMode].windowEmissiveIntensity * 0.9,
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
      emissiveIntensity: LIGHTING_PRESETS[initialMode].windowEmissiveIntensity * 0.6,
      roughnessMap: facadeLib.byCategory.ind.roughnessMap,
      roughness: 0.88,
      metalness: 0.12,
      envMapIntensity: 0.16,
    }),
    raffles: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      map: facadeLib.raffles.map,
      emissive: new THREE.Color(0xbceeff),
      emissiveMap: facadeLib.raffles.emissiveMap,
      emissiveIntensity: LIGHTING_PRESETS[initialMode].windowEmissiveIntensity * 1.1,
      roughnessMap: facadeLib.raffles.roughnessMap,
      roughness: 0.24,
      metalness: 0.65,
      envMapIntensity: 0.9,
    }),
    theatre: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      map: facadeLib.theatre.map,
      emissive: new THREE.Color(0x98ffe8),
      emissiveMap: facadeLib.theatre.emissiveMap,
      emissiveIntensity: LIGHTING_PRESETS[initialMode].windowEmissiveIntensity * 1.0,
      roughnessMap: facadeLib.theatre.roughnessMap,
      roughness: 0.22,
      metalness: 0.58,
      envMapIntensity: 0.85,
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
  const skybridgeMat = new THREE.MeshStandardMaterial({
    color: 0xdff6ff,
    emissive: new THREE.Color(0x7be4ff),
    emissiveIntensity: initialMode === 'night' ? 1.45 : initialMode === 'dusk' ? 0.72 : 0.15,
    roughness: 0.18,
    metalness: 0.75,
    envMapIntensity: 1.0,
  });
  disposables.push(...Object.values(facadeMaterials), buildingRoofMat, skybridgeMat);

  // Ensure tunnel-avoidance classification (elevated tunnel-through buildings & 22m clear portal exits)
  applyBuildingTunnelClearance(map.buildings, map.roads, getMapTunnelNetwork(map));
  const bGeos = buildCategorizedBuildingGeometries(map.buildings);
  for (const key of Object.keys(bGeos.wallBuckets) as FacadeBucketKey[]) {
    const geo = bGeos.wallBuckets[key];
    if (geo) {
      const m = new THREE.Mesh(geo, facadeMaterials[key]);
      root.add(m);
      disposables.push(geo);
    }
  }
  if (bGeos.skybridgeGeo) {
    const sbMesh = new THREE.Mesh(bGeos.skybridgeGeo, skybridgeMat);
    root.add(sbMesh);
    disposables.push(bGeos.skybridgeGeo);
  }
  if (bGeos.roofsGeo) {
    const roofsMesh = new THREE.Mesh(bGeos.roofsGeo, buildingRoofMat);
    root.add(roofsMesh);
    disposables.push(bGeos.roofsGeo);
  }

  // Instanced rooftop equipment boxes
  if (bGeos.rooftopBoxes.length > 0) {
    const boxGeo = new THREE.BoxGeometry(1, 1, 1);
    const boxMat = new THREE.MeshStandardMaterial({
      color: 0x4b5260,
      roughness: 0.85,
      metalness: 0.18,
    });
    const inst = new THREE.InstancedMesh(boxGeo, boxMat, bGeos.rooftopBoxes.length);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < bGeos.rooftopBoxes.length; i++) {
      const rb = bGeos.rooftopBoxes[i];
      dummy.position.set(rb.x, rb.y, rb.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(rb.sx, rb.sy, rb.sz);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    }
    inst.instanceMatrix.needsUpdate = true;
    root.add(inst);
    disposables.push(boxGeo, boxMat);
  }

  // Instanced red aviation warning beacons on tall buildings (h > 32m)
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
    facadeMaterials.ret.color.setHex(cfg.buildingTint);
    facadeMaterials.ret.emissiveIntensity = cfg.windowEmissiveIntensity * 1.15;
    facadeMaterials.res.color.setHex(cfg.buildingTint);
    facadeMaterials.res.emissiveIntensity = cfg.windowEmissiveIntensity * 0.95;
    facadeMaterials.pub.color.setHex(cfg.buildingTint);
    facadeMaterials.pub.emissiveIntensity = cfg.windowEmissiveIntensity * 0.9;
    facadeMaterials.ind.color.setHex(cfg.buildingTint);
    facadeMaterials.ind.emissiveIntensity = cfg.windowEmissiveIntensity * 0.6;
    facadeMaterials.raffles.emissiveIntensity = cfg.windowEmissiveIntensity * 1.15;
    facadeMaterials.theatre.emissiveIntensity = cfg.windowEmissiveIntensity * 1.05;
    skybridgeMat.emissiveIntensity =
      mode === 'night' ? 1.5 : mode === 'dusk' ? 0.78 : 0.14;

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
