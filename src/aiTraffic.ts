import * as THREE from 'three';
import { getVehicleCollisionRadius } from './carPhysics';
import {
  CarState,
  CityMapData,
  getSignalLightState,
  LightingMode,
  NormalizedRoad,
  Vec2Tuple,
} from './types';

export type TrafficArchetype = 'sedan' | 'taxi' | 'bus';

export interface TrafficRoute {
  road: NormalizedRoad;
  dir: 1 | -1;
  points: Vec2Tuple[];
  segLengths: number[];
  totalLength: number;
  laneOffset: number;
  yOffset: number;
  isTunnel: boolean;
}

export interface TrafficAgent {
  id: number;
  archetype: TrafficArchetype;
  routeIndex: number;
  dist: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  speed: number;
  targetSpeed: number;
  baseSpeed: number;
  radius: number;
  halfLen: number;
  braking: boolean;
  mesh: THREE.Group;
  brakeMat: THREE.MeshStandardMaterial;
}

export interface AiTrafficSystem {
  group: THREE.Group;
  count: number;
  setLightingMode: (mode: LightingMode) => void;
  update: (
    dt: number,
    elapsedTime: number,
    playerState: CarState,
    allowCollision: boolean
  ) => { aiHit: boolean; hitX: number; hitY: number; hitZ: number };
  dispose: () => void;
}

const SEDAN_COLORS = [0xdbe3ed, 0x2c425e, 0x7b8694, 0x5c2c2c, 0x2e4a44, 0x1e222b];
const TAXI_YELLOW = 0xf5c418;
const BUS_BLUE = 0x1f6e8c;
const BUS_WHITE = 0xe8edf2;

/**
 * Large AI buses are strictly prohibited inside narrow `tu === 1` tunnels
 * (open-air arterials only); small sedans/taxis may pass through tunnels lightly.
 */
export function isRouteAllowedForArchetype(
  route: Pick<TrafficRoute, 'isTunnel' | 'road'>,
  archetype: TrafficArchetype
): boolean {
  if (archetype === 'bus' && route.isTunnel) {
    return false;
  }
  return true;
}

/**
 * Selects wide ground-level roads (excluding bridges, ramps, and narrow *_link splits)
 * and builds oriented right-hand-lane traffic routes respecting one-way o: 1 / -1 flags.
 */
export function buildTrafficRoutes(map: CityMapData): TrafficRoute[] {
  const routes: TrafficRoute[] = [];

  const pushRoute = (road: NormalizedRoad, dir: 1 | -1, laneOffset: number) => {
    const pts = dir === 1 ? road.p : [...road.p].reverse();
    const segLengths: number[] = [];
    let total = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const len = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
      segLengths.push(len);
      total += len;
    }
    if (total < 45) return;
    routes.push({
      road,
      dir,
      points: pts,
      segLengths,
      totalLength: total,
      laneOffset,
      yOffset: road.yOffset,
      isTunnel: Boolean(road.isTunnel),
    });
  };

  for (const road of map.roads) {
    if (road.isBridge || road.isRamp) continue;
    if (road.t.endsWith('_link')) continue;
    if (road.priority < 2 || road.width < 7) continue;

    // Inside narrow tu===1 tunnels keep small cars centered so they never block the right wall
    const laneOffset =
      road.isTunnel || road.o === 1 || road.o === -1
        ? 0
        : Math.min(2.6, road.width * 0.23);

    if (road.o === 1) {
      pushRoute(road, 1, 0);
    } else if (road.o === -1) {
      pushRoute(road, -1, 0);
    } else {
      pushRoute(road, 1, laneOffset);
      pushRoute(road, -1, laneOffset);
    }
  }

  // Fallback if map has very few qualifying roads
  if (routes.length === 0) {
    for (const road of map.roads) {
      if (road.p.length >= 2) pushRoute(road, 1, 0);
    }
  }

  return routes;
}

/**
 * Evaluates a world position and forward heading along a TrafficRoute at arc distance `d`.
 */
function sampleRoute(
  route: TrafficRoute,
  d: number
): { x: number; z: number; yaw: number; fx: number; fz: number } {
  let rem = Math.max(0, Math.min(d, route.totalLength));
  for (let i = 0; i < route.segLengths.length; i++) {
    const len = route.segLengths[i];
    if (rem <= len || i === route.segLengths.length - 1) {
      const t = len > 1e-4 ? Math.min(1, Math.max(0, rem / len)) : 0;
      const [ax, az] = route.points[i];
      const [bx, bz] = route.points[i + 1];
      const dx = bx - ax;
      const dz = bz - az;
      const segLen = Math.hypot(dx, dz) || 1;
      const fx = dx / segLen;
      const fz = dz / segLen;
      // Right-hand normal relative to forward (fx, fz) in +Y up coordinates: (-fz, fx)
      const rx = -fz;
      const rz = fx;
      const x = ax + dx * t + rx * route.laneOffset;
      const z = az + dz * t + rz * route.laneOffset;
      // Three.js nose points toward -Z at yaw = 0
      const yaw = Math.atan2(-fx, -fz);
      return { x, z, yaw, fx, fz };
    }
    rem -= len;
  }
  const [x, z] = route.points[0];
  return { x, z, yaw: 0, fx: 0, fz: -1 };
}

/**
 * Pure helper to determine target speed multiplier (0 = full stop, 1 = cruise)
 * based on whether a red/yellow traffic signal lies ~12m ahead in the vehicle's heading.
 */
export function computeSignalStopFactor(
  vx: number,
  vz: number,
  fx: number,
  fz: number,
  signals: Vec2Tuple[],
  elapsedTime: number
): number {
  let factor = 1.0;
  for (let i = 0; i < signals.length; i++) {
    const [sx, sz] = signals[i];
    const ox = sx - vx;
    const oz = sz - vz;
    const forwardDist = ox * fx + oz * fz;
    if (forwardDist < 4 || forwardDist > 34) continue;

    // Perpendicular lateral distance to signal intersection
    const lateralDist = Math.abs(ox * -fz + oz * fx);
    if (lateralDist > 12.5) continue;

    const phaseOffset = (i * 3.1) % 12;
    const light = getSignalLightState(elapsedTime, phaseOffset);
    if (light === 'green') continue;

    // Smooth deceleration down to full stop at ~12m before signal center
    if (forwardDist <= 13.5) {
      return 0;
    }
    const approach = (forwardDist - 13.5) / 20.5;
    if (approach < factor) factor = approach;
  }
  return factor;
}

function createGlowDotTexture(hexColor: string): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, hexColor);
  grad.addColorStop(0.32, hexColor);
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createAiTrafficSystem(
  map: CityMapData,
  isMobile: boolean,
  initialLighting: LightingMode = 'night'
): AiTrafficSystem {
  const group = new THREE.Group();
  const routes = buildTrafficRoutes(map);
  const targetCount = Math.min(routes.length > 0 ? (isMobile ? 18 : 32) : 0, 36);
  const disposables: Array<{ dispose: () => void }> = [];

  // Shared geometries & materials for ultra-high FPS
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x162233,
    roughness: 0.14,
    metalness: 0.3,
  });
  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x1a1d22,
    roughness: 0.9,
  });
  const headMat = new THREE.MeshStandardMaterial({
    color: 0xfff8e0,
    emissive: new THREE.Color(0xffeec2),
    emissiveIntensity: 2.8,
    roughness: 0.15,
    metalness: 0.0,
  });
  const taxiSignMat = new THREE.MeshStandardMaterial({
    color: 0xffe46b,
    emissive: new THREE.Color(0xffd23f),
    emissiveIntensity: 1.8,
    roughness: 0.25,
    metalness: 0.0,
  });
  const headGlowTex = createGlowDotTexture('rgba(255, 240, 195, 0.92)');
  const tailGlowTex = createGlowDotTexture('rgba(255, 58, 42, 0.85)');
  const headGlowMat = new THREE.SpriteMaterial({
    map: headGlowTex ?? undefined,
    color: 0xfff0c4,
    transparent: true,
    opacity: 0.85,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const tailGlowMat = new THREE.SpriteMaterial({
    map: tailGlowTex ?? undefined,
    color: 0xff3b30,
    transparent: true,
    opacity: 0.72,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const glowSprites: THREE.Sprite[] = [];

  const taxiPaintMat = new THREE.MeshStandardMaterial({
    color: TAXI_YELLOW,
    roughness: 0.38,
    metalness: 0.32,
  });
  const busBodyMat = new THREE.MeshStandardMaterial({
    color: BUS_BLUE,
    roughness: 0.44,
    metalness: 0.25,
  });
  const busRoofMat = new THREE.MeshStandardMaterial({
    color: BUS_WHITE,
    roughness: 0.55,
    metalness: 0.12,
  });

  const sedanPaintMats = SEDAN_COLORS.map(
    (c) =>
      new THREE.MeshStandardMaterial({
        color: c,
        roughness: 0.34,
        metalness: 0.52,
      })
  );

  // Sedan / Taxi shared geos (facing -Z)
  const carBaseGeo = new THREE.BoxGeometry(1.78, 0.58, 4.15);
  const carCabGeo = new THREE.BoxGeometry(1.52, 0.52, 2.05);
  const carWheelGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.24, 10);
  carWheelGeo.rotateZ(Math.PI / 2);
  const carHeadGeo = new THREE.BoxGeometry(0.42, 0.16, 0.1);
  const carTailGeo = new THREE.BoxGeometry(1.48, 0.16, 0.1);
  const taxiSignGeo = new THREE.BoxGeometry(0.58, 0.2, 0.26);

  // Bus shared geos (facing -Z)
  const busBaseGeo = new THREE.BoxGeometry(2.38, 1.95, 8.6);
  const busWinGeo = new THREE.BoxGeometry(2.42, 0.78, 7.6);
  const busCapGeo = new THREE.BoxGeometry(2.26, 0.36, 8.2);
  const busWheelGeo = new THREE.CylinderGeometry(0.46, 0.46, 0.32, 10);
  busWheelGeo.rotateZ(Math.PI / 2);
  const busHeadGeo = new THREE.BoxGeometry(0.48, 0.24, 0.12);
  const busTailGeo = new THREE.BoxGeometry(2.12, 0.22, 0.12);

  if (headGlowTex) disposables.push(headGlowTex);
  if (tailGlowTex) disposables.push(tailGlowTex);
  disposables.push(
    glassMat,
    tireMat,
    headMat,
    taxiSignMat,
    headGlowMat,
    tailGlowMat,
    taxiPaintMat,
    busBodyMat,
    busRoofMat,
    ...sedanPaintMats,
    carBaseGeo,
    carCabGeo,
    carWheelGeo,
    carHeadGeo,
    carTailGeo,
    taxiSignGeo,
    busBaseGeo,
    busWinGeo,
    busCapGeo,
    busWheelGeo,
    busHeadGeo,
    busTailGeo
  );

  const makeGlowSprite = (mat: THREE.SpriteMaterial, x: number, y: number, z: number, scale: number) => {
    const s = new THREE.Sprite(mat);
    s.position.set(x, y, z);
    s.scale.set(scale, scale, 1);
    glowSprites.push(s);
    return s;
  };

  const makeVehicleMesh = (archetype: TrafficArchetype, seed: number) => {
    const g = new THREE.Group();
    const brakeMat = new THREE.MeshStandardMaterial({
      color: 0xff2b22,
      emissive: new THREE.Color(0xff261b),
      emissiveIntensity: 2.2,
      roughness: 0.25,
      metalness: 0.0,
    });
    disposables.push(brakeMat);

    if (archetype === 'bus') {
      const body = new THREE.Mesh(busBaseGeo, busBodyMat);
      body.position.y = 1.42;
      const win = new THREE.Mesh(busWinGeo, glassMat);
      win.position.y = 1.72;
      const cap = new THREE.Mesh(busCapGeo, busRoofMat);
      cap.position.y = 2.52;
      g.add(body, win, cap);

      const hlL = new THREE.Mesh(busHeadGeo, headMat);
      hlL.position.set(-0.82, 0.72, -4.32);
      const hlR = new THREE.Mesh(busHeadGeo, headMat);
      hlR.position.set(0.82, 0.72, -4.32);
      const tl = new THREE.Mesh(busTailGeo, brakeMat);
      tl.position.set(0, 0.78, 4.32);
      g.add(
        hlL,
        hlR,
        tl,
        makeGlowSprite(headGlowMat, -0.82, 0.72, -4.52, 2.2),
        makeGlowSprite(headGlowMat, 0.82, 0.72, -4.52, 2.2),
        makeGlowSprite(tailGlowMat, -0.78, 0.78, 4.5, 1.8),
        makeGlowSprite(tailGlowMat, 0.78, 0.78, 4.5, 1.8)
      );

      for (const [wx, wz] of [
        [-1.16, -2.7],
        [1.16, -2.7],
        [-1.16, 2.7],
        [1.16, 2.7],
      ]) {
        const w = new THREE.Mesh(busWheelGeo, tireMat);
        w.position.set(wx, 0.46, wz);
        g.add(w);
      }
    } else {
      const paint =
        archetype === 'taxi'
          ? taxiPaintMat
          : sedanPaintMats[seed % sedanPaintMats.length];
      const base = new THREE.Mesh(carBaseGeo, paint);
      base.position.y = 0.62;
      const cab = new THREE.Mesh(carCabGeo, glassMat);
      cab.position.set(0, 1.12, 0.18);
      g.add(base, cab);

      if (archetype === 'taxi') {
        const sign = new THREE.Mesh(taxiSignGeo, taxiSignMat);
        sign.position.set(0, 1.46, 0.12);
        g.add(sign);
      }

      const hlL = new THREE.Mesh(carHeadGeo, headMat);
      hlL.position.set(-0.62, 0.66, -2.1);
      const hlR = new THREE.Mesh(carHeadGeo, headMat);
      hlR.position.set(0.62, 0.66, -2.1);
      const tl = new THREE.Mesh(carTailGeo, brakeMat);
      tl.position.set(0, 0.7, 2.1);
      g.add(
        tl,
        hlL,
        hlR,
        makeGlowSprite(headGlowMat, -0.62, 0.66, -2.28, 1.85),
        makeGlowSprite(headGlowMat, 0.62, 0.66, -2.28, 1.85),
        makeGlowSprite(tailGlowMat, -0.52, 0.7, 2.26, 1.45),
        makeGlowSprite(tailGlowMat, 0.52, 0.7, 2.26, 1.45)
      );

      for (const [wx, wz] of [
        [-0.86, -1.32],
        [0.86, -1.32],
        [-0.86, 1.28],
        [0.86, 1.28],
      ]) {
        const w = new THREE.Mesh(carWheelGeo, tireMat);
        w.position.set(wx, 0.32, wz);
        g.add(w);
      }
    }

    return { mesh: g, brakeMat };
  };

  // Partition open-air routes vs tunnel routes so large buses NEVER spawn or recycle inside tunnels,
  // and narrow underground tunnels only ever host a few brisk small passenger cars
  const openAirMainIndices: number[] = [];
  const openAirAllIndices: number[] = [];
  for (let i = 0; i < routes.length; i++) {
    if (!routes[i].isTunnel) {
      openAirAllIndices.push(i);
      if (routes[i].road.priority >= 3) {
        openAirMainIndices.push(i);
      }
    }
  }
  const busRoutePool =
    openAirMainIndices.length > 0
      ? openAirMainIndices
      : openAirAllIndices.length > 0
      ? openAirAllIndices
      : routes.map((_, idx) => idx);
  const maxTunnelCars = isMobile ? 2 : 3;

  const agents: TrafficAgent[] = [];

  // Pick a route near the player (150m..390m when recycling, wider on initial spawn)
  const pickRouteNear = (
    px: number,
    pz: number,
    initial: boolean,
    archetype: TrafficArchetype,
    excludeAgentId = -1
  ): { routeIndex: number; dist: number } => {
    const minD = initial ? 45 : 150;
    const maxD = initial ? 400 : 390;

    let activeTunnelCars = 0;
    const occupiedTunnelRoutes = new Set<number>();
    for (const ag of agents) {
      if (ag.id === excludeAgentId) continue;
      if (routes[ag.routeIndex]?.isTunnel) {
        activeTunnelCars++;
        occupiedTunnelRoutes.add(ag.routeIndex);
      }
    }

    // Buses are strictly limited to open-air main roads; small cars only enter tunnels below cap
    let candidatePool: number[];
    if (archetype === 'bus') {
      candidatePool = busRoutePool;
    } else if (activeTunnelCars >= maxTunnelCars && openAirAllIndices.length > 0) {
      candidatePool = openAirAllIndices;
    } else {
      candidatePool = [];
      for (let idx = 0; idx < routes.length; idx++) {
        const r = routes[idx];
        if (!isRouteAllowedForArchetype(r, archetype)) continue;
        if (r.isTunnel && occupiedTunnelRoutes.has(idx)) continue;
        candidatePool.push(idx);
      }
      if (candidatePool.length === 0) {
        candidatePool = openAirAllIndices.length > 0 ? openAirAllIndices : busRoutePool;
      }
    }

    let bestIdx = candidatePool[Math.floor(Math.random() * candidatePool.length)];
    let bestDist = Math.random() * routes[bestIdx].totalLength;

    for (let attempt = 0; attempt < 28; attempt++) {
      const idx = candidatePool[Math.floor(Math.random() * candidatePool.length)];
      const r = routes[idx];
      // Keep tunnel spawns light (~15% chance per eligible small car so most traffic stays above ground)
      if (r.isTunnel && openAirAllIndices.length > 0 && Math.random() > 0.15) {
        continue;
      }
      const d = Math.random() * r.totalLength * 0.85;
      const s = sampleRoute(r, d);
      const distPlayer = Math.hypot(s.x - px, s.z - pz);
      if (distPlayer >= minD && distPlayer <= maxD) {
        return { routeIndex: idx, dist: d };
      }
      bestIdx = idx;
      bestDist = d;
    }
    return { routeIndex: bestIdx, dist: bestDist };
  };

  for (let i = 0; i < targetCount; i++) {
    // Rich Chongqing mix: ~35% yellow taxis, ~15% buses (open-air only), ~50% sedans
    const rPick = i % 10;
    const archetype: TrafficArchetype =
      rPick === 0 || rPick === 5
        ? 'bus'
        : rPick === 1 || rPick === 3 || rPick === 7 || rPick === 9
        ? 'taxi'
        : 'sedan';
    if (archetype === 'bus' && openAirAllIndices.length === 0) continue;

    const { mesh, brakeMat } = makeVehicleMesh(archetype, i);
    const spawn = pickRouteNear(0, 0, true, archetype);
    const route = routes[spawn.routeIndex];
    const sample = sampleRoute(route, spawn.dist);

    const baseSpeed =
      archetype === 'bus' ? 10.5 + (i % 3) * 1.1 : 13 + (i % 5) * 1.4;

    mesh.position.set(sample.x, route.yOffset, sample.z);
    mesh.rotation.y = sample.yaw;
    group.add(mesh);

    agents.push({
      id: i,
      archetype,
      routeIndex: spawn.routeIndex,
      dist: spawn.dist,
      x: sample.x,
      y: route.yOffset,
      z: sample.z,
      yaw: sample.yaw,
      speed: baseSpeed * 0.7,
      targetSpeed: baseSpeed,
      baseSpeed,
      radius: archetype === 'bus' ? 2.4 : 1.55,
      halfLen: archetype === 'bus' ? 4.3 : 2.1,
      braking: false,
      mesh,
      brakeMat,
    });
  }

  const cBrakeOn = new THREE.Color(0xff382b);
  const cBrakeOff = new THREE.Color(0xc42018);

  let activeLighting: LightingMode = initialLighting;
  const setLightingMode = (mode: LightingMode) => {
    activeLighting = mode;
    const isNight = mode === 'night';
    const isDay = mode === 'day';

    headMat.emissiveIntensity = isNight ? 3.5 : isDay ? 0.35 : 1.9;
    taxiSignMat.emissiveIntensity = isNight ? 2.4 : isDay ? 0.25 : 1.25;
    headGlowMat.opacity = isNight ? 0.92 : isDay ? 0.0 : 0.48;
    tailGlowMat.opacity = isNight ? 0.78 : isDay ? 0.0 : 0.38;

    const showGlow = !isDay;
    for (let i = 0; i < glowSprites.length; i++) {
      glowSprites[i].visible = showGlow;
    }
  };
  setLightingMode(initialLighting);

  const update = (
    dt: number,
    elapsedTime: number,
    playerState: CarState,
    allowCollision: boolean
  ): { aiHit: boolean; hitX: number; hitY: number; hitZ: number } => {
    let anyHit = false;
    let hitX = 0;
    let hitY = 0;
    let hitZ = 0;

    if (agents.length === 0) return { aiHit: false, hitX, hitY, hitZ };

    const pRadius = getVehicleCollisionRadius(playerState.vehicleType);

    for (let i = 0; i < agents.length; i++) {
      const a = agents[i];
      const route = routes[a.routeIndex];

      // Recycle if beyond 450m from player (respecting bus no-tunnel rule)
      const distToPlayer = Math.hypot(a.x - playerState.x, a.z - playerState.z);
      if (distToPlayer > 450) {
        const respawn = pickRouteNear(playerState.x, playerState.z, false, a.archetype, a.id);
        a.routeIndex = respawn.routeIndex;
        a.dist = respawn.dist;
        const r = routes[a.routeIndex];
        const s = sampleRoute(r, a.dist);
        a.x = s.x;
        a.y = r.yOffset;
        a.z = s.z;
        a.yaw = s.yaw;
        a.speed = (r.isTunnel ? Math.max(a.baseSpeed, 16.5) : a.baseSpeed) * 0.8;
        a.mesh.position.set(a.x, a.y, a.z);
        a.mesh.rotation.y = a.yaw;
        continue;
      }

      const fx = -Math.sin(a.yaw);
      const fz = -Math.cos(a.yaw);

      // 1. Respect real surface traffic signals (skip inside underground tunnels so cars never stall!)
      let speedFactor = route.isTunnel
        ? 1.0
        : computeSignalStopFactor(
            a.x,
            a.z,
            fx,
            fz,
            map.signals,
            elapsedTime
          );

      // 2. Keep safe following headway from other AI vehicles directly ahead
      for (let j = 0; j < agents.length; j++) {
        if (i === j) continue;
        const o = agents[j];
        const ox = o.x - a.x;
        const oz = o.z - a.z;
        const fwd = ox * fx + oz * fz;
        const minGap = a.halfLen + o.halfLen + 5.5;
        if (fwd < 0 || fwd > minGap + 14) continue;
        const lat = Math.abs(ox * -fz + oz * fx);
        if (lat > 2.8) continue;

        const oFx = -Math.sin(o.yaw);
        const oFz = -Math.cos(o.yaw);
        if (fx * oFx + fz * oFz < 0.35) continue;

        if (fwd <= minGap) {
          speedFactor = 0;
          break;
        }
        const f = (fwd - minGap) / 14;
        if (f < speedFactor) speedFactor = f;
      }

      const cruiseSpeed = route.isTunnel ? Math.max(a.baseSpeed, 16.5) : a.baseSpeed;
      a.targetSpeed = cruiseSpeed * speedFactor;
      const accelRate = a.targetSpeed < a.speed ? 14 : 6.5;
      a.braking = a.targetSpeed < a.speed - 1.2 || (a.speed < 1.0 && speedFactor === 0);
      a.speed += (a.targetSpeed - a.speed) * (1 - Math.exp(-accelRate * dt));
      if (a.speed < 0.08 && a.targetSpeed === 0) a.speed = 0;

      // Advance along polyline route; loop smoothly at end
      a.dist += a.speed * dt;
      if (a.dist >= route.totalLength - 4) {
        a.dist = 0;
      }

      const next = sampleRoute(route, a.dist);
      a.x = next.x;
      a.y = route.yOffset;
      a.z = next.z;
      a.yaw = next.yaw;

      a.mesh.position.set(a.x, a.y, a.z);
      a.mesh.rotation.y = a.yaw;
      a.brakeMat.color.copy(a.braking ? cBrakeOn : cBrakeOff);
      a.brakeMat.emissiveIntensity = a.braking
        ? activeLighting === 'day'
          ? 2.2
          : 4.8
        : activeLighting === 'night'
        ? 2.4
        : activeLighting === 'dusk'
        ? 1.3
        : 0.35;

      // 3. Arcade elastic bounce collision with player (never traps/sticks)
      if (allowCollision && Math.abs(playerState.y - a.y) < 2.2) {
        const dx = playerState.x - a.x;
        const dz = playerState.z - a.z;
        const minDist = pRadius + a.radius;
        const distSq = dx * dx + dz * dz;
        if (distSq < minDist * minDist) {
          const dist = Math.sqrt(distSq) || 0.01;
          const nx = dx / dist;
          const nz = dz / dist;
          const overlap = minDist - dist + 0.12;
          playerState.x += nx * overlap;
          playerState.z += nz * overlap;

          // Elastic bounce impulse along contact normal while preserving momentum
          const vn = playerState.vx * nx + playerState.vz * nz;
          if (vn < 0) {
            playerState.vx -= nx * vn * 1.45;
            playerState.vz -= nz * vn * 1.45;
            playerState.vx *= 0.84;
            playerState.vz *= 0.84;
          } else {
            playerState.vx += nx * 4.5;
            playerState.vz += nz * 4.5;
          }
          playerState.speed = Math.hypot(playerState.vx, playerState.vz);
          playerState.aiHit = true;

          // Briefly yield AI vehicle
          a.speed *= 0.45;

          anyHit = true;
          hitX = (playerState.x + a.x) * 0.5;
          hitY = playerState.y + 0.8;
          hitZ = (playerState.z + a.z) * 0.5;
        }
      }
    }

    return { aiHit: anyHit, hitX, hitY, hitZ };
  };

  return {
    group,
    count: agents.length,
    setLightingMode,
    update,
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}
