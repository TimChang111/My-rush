import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { createAiTrafficSystem } from '../aiTraffic';
import { SoundEngine } from '../audioEngine';
import {
  addStaticObstaclesToGrid,
  buildBuildingSpatialGrid,
  createInitialCarState,
  findNearestRoad,
  findSpawnTransform,
  getVehicleHalfWidth,
  resetCarToNearestRoad,
  speedToKmh,
  stepCarPhysics,
  teleportCarToPreset,
  TeleportPreset,
} from '../carPhysics';
import {
  buildCityDetailsPlan,
  buildParkedCarCollisionPolygons,
} from '../cityDetails';
import { findIconicBridgeTowerAnchor } from '../elevatedGeometry';
import {
  clampCameraInsideTunnel,
  isPointInsideTunnel,
  TUNNEL_CAMERA_LOS_CLEARANCE,
  TUNNEL_CAMERA_MIN_DIST,
  TUNNEL_CAMERA_WALL_MARGIN,
} from '../geoHelpers';
import { querySurfaceHeight } from '../surfaceHeight';
import {
  getMapTunnelNetwork,
  getMapTunnelPortalPillars,
  getMapTunnelWallSegments,
  TUNNEL_INNER_HEIGHT,
} from '../tunnelChains';
import {
  CameraMode,
  CarInput,
  CityMapData,
  GamePhase,
  HudTelemetry,
  LightingMode,
  VehicleType,
} from '../types';
import {
  buildCityWorld,
  buildScooterRig,
  buildSportsCar,
  LIGHTING_PRESETS,
} from '../worldBuilder';
import { PlayerPoseRef } from './MiniMap';

export interface TeleportSignal {
  preset: TeleportPreset;
  count: number;
}

interface GameCanvasProps {
  mapData: CityMapData;
  phase: GamePhase;
  lightingMode: LightingMode;
  cameraMode: CameraMode;
  bridgeInspectView?: boolean;
  vehicleType: VehicleType;
  isMuted: boolean;
  resetSignal: number;
  hornSignal: number;
  teleportSignal?: TeleportSignal;
  touchInputRef: React.MutableRefObject<CarInput>;
  playerPoseRef: React.MutableRefObject<PlayerPoseRef>;
  onTelemetry: (t: HudTelemetry) => void;
  onWebGLContextError?: (msg: string) => void;
}

// Pre-allocated scratch math helpers to avoid GC churn inside render loop
const _camTargetPos = new THREE.Vector3();
const _camLookTarget = new THREE.Vector3();
const _dummy = new THREE.Object3D();
const _smokeColor = new THREE.Color(0xe6e8ee);
const _sparkColor = new THREE.Color(0xffb830);
const _nitroSparkColor = new THREE.Color(0x4be8ff);

interface FxParticle {
  active: boolean;
  kind: 'smoke' | 'spark';
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  size: number;
}

const FX_POOL_SIZE = 108;

function detectSoftwareGl(): boolean {
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export const GameCanvas: React.FC<GameCanvasProps> = ({
  mapData,
  phase,
  lightingMode,
  cameraMode,
  bridgeInspectView = false,
  vehicleType,
  isMuted,
  resetSignal,
  hornSignal,
  teleportSignal,
  touchInputRef,
  playerPoseRef,
  onTelemetry,
  onWebGLContextError,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);

  // Store reactive props in refs so React UI updates never rebuild the WebGL scene
  const phaseRef = useRef<GamePhase>(phase);
  const lightingRef = useRef<LightingMode>(lightingMode);
  const cameraModeRef = useRef<CameraMode>(cameraMode);
  const bridgeInspectRef = useRef<boolean>(bridgeInspectView);
  const vehicleTypeRef = useRef<VehicleType>(vehicleType);
  const isMutedRef = useRef<boolean>(isMuted);
  const onTelemetryRef = useRef(onTelemetry);
  const onErrorRef = useRef(onWebGLContextError);
  const resetCountRef = useRef(resetSignal);
  const hornCountRef = useRef(hornSignal);
  const teleportCountRef = useRef(teleportSignal?.count ?? 0);
  const pendingResetRef = useRef(false);
  const pendingHornRef = useRef(false);
  const pendingTeleportRef = useRef<TeleportPreset | null>(null);

  phaseRef.current = phase;
  lightingRef.current = lightingMode;
  cameraModeRef.current = cameraMode;
  bridgeInspectRef.current = bridgeInspectView;
  vehicleTypeRef.current = vehicleType;
  isMutedRef.current = isMuted;
  onTelemetryRef.current = onTelemetry;
  onErrorRef.current = onWebGLContextError;

  const soundRef = useRef<SoundEngine | null>(null);

  useEffect(() => {
    soundRef.current?.setMuted(isMuted);
  }, [isMuted]);

  useEffect(() => {
    if (resetSignal !== resetCountRef.current) {
      resetCountRef.current = resetSignal;
      pendingResetRef.current = true;
    }
  }, [resetSignal]);

  useEffect(() => {
    if (hornSignal !== hornCountRef.current) {
      hornCountRef.current = hornSignal;
      pendingHornRef.current = true;
    }
  }, [hornSignal]);

  useEffect(() => {
    if (teleportSignal && teleportSignal.count !== teleportCountRef.current) {
      teleportCountRef.current = teleportSignal.count;
      pendingTeleportRef.current = teleportSignal.preset;
    }
  }, [teleportSignal]);

  // Trigger lighting changes seamlessly inside existing scene without remount
  const applyLightingCallbackRef = useRef<((mode: LightingMode) => void) | null>(null);
  useEffect(() => {
    applyLightingCallbackRef.current?.(lightingMode);
  }, [lightingMode]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareGl();
    const isNarrowMobile = window.innerWidth < 768;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
      });
    } catch {
      onErrorRef.current?.('您的裝置或瀏覽器無法初始化 WebGL 3D 繪圖引擎。');
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = LIGHTING_PRESETS[lightingRef.current].exposure;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = false; // Fast across desktop & mobile for 3km city

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;
    renderer.setSize(width, height);
    renderer.domElement.setAttribute('data-testid', 'game-canvas');
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      onErrorRef.current?.('3D 畫面內容暫時中斷，請重新整理頁面。');
    };
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost, false);

    // Zero-external-file Web Audio synthesizer
    const sound = new SoundEngine();
    sound.setMuted(isMutedRef.current);
    soundRef.current = sound;
    const unlockAudio = () => sound.unlock();
    window.addEventListener('pointerdown', unlockAudio, { passive: true });

    const scene = new THREE.Scene();

    // Procedural RoomEnvironment reflections for metallic sports car paint & glass skyscrapers
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTarget = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(62, width / height, 0.25, 4200);

    // Build city world & lighting rig
    const world = buildCityWorld(mapData, renderer, lightingRef.current);
    scene.add(world.root);
    world.applyLighting(lightingRef.current, scene, renderer);

    // Precompute shared single-source tunnel network, walls, portal pillars & Qiansimen river-inspect anchor
    const tunnelNetwork = getMapTunnelNetwork(mapData);
    const tunnelWallSegments = getMapTunnelWallSegments(mapData);
    const tunnelPortalPillars = getMapTunnelPortalPillars(mapData);
    const qiansimenAnchor = findIconicBridgeTowerAnchor(
      mapData.roads,
      mapData.water,
      '千厮门'
    );
    const huanghuayuanAnchor = findIconicBridgeTowerAnchor(
      mapData.roads,
      mapData.water,
      '黄花园'
    );
    const qiansimenInspectCamPos = qiansimenAnchor
      ? new THREE.Vector3(
          qiansimenAnchor.centerX + qiansimenAnchor.perpX * 62 - qiansimenAnchor.ux * 36,
          1.6,
          qiansimenAnchor.centerZ + qiansimenAnchor.perpZ * 62 - qiansimenAnchor.uz * 36
        )
      : new THREE.Vector3(257, 1.6, -847);
    const qiansimenInspectLookTarget = qiansimenAnchor
      ? new THREE.Vector3(
          qiansimenAnchor.centerX + qiansimenAnchor.ux * 8,
          0.6,
          qiansimenAnchor.centerZ + qiansimenAnchor.uz * 8
        )
      : new THREE.Vector3(184, 0.6, -863);
    const huanghuayuanInspectCamPos = huanghuayuanAnchor
      ? new THREE.Vector3(
          huanghuayuanAnchor.centerX - huanghuayuanAnchor.perpX * 58 - huanghuayuanAnchor.ux * 26,
          1.6,
          huanghuayuanAnchor.centerZ - huanghuayuanAnchor.perpZ * 58 - huanghuayuanAnchor.uz * 26
        )
      : new THREE.Vector3(-960, 1.6, -920);
    const huanghuayuanInspectLookTarget = huanghuayuanAnchor
      ? new THREE.Vector3(
          huanghuayuanAnchor.centerX + huanghuayuanAnchor.ux * 10,
          0.4,
          huanghuayuanAnchor.centerZ + huanghuayuanAnchor.uz * 10
        )
      : new THREE.Vector3(-1025, 0.4, -900);
    // Low-angle Yangtze river 3/4 view looking back at Nanbin Rd's 2-tier stone floodwall, 3m light-gray promenade & railings
    const nanbinInspectCamPos = new THREE.Vector3(1246, 3.2, 792);
    const nanbinInspectLookTarget = new THREE.Vector3(1295, -1.2, 855);
    let wasBridgeInspect = false;

    // Build spatial collision grid (buildings + static curbside parked cars) & spawn vehicle safely on main road
    const grid = buildBuildingSpatialGrid(mapData.buildings);
    const cityDetails = buildCityDetailsPlan(mapData);
    addStaticObstaclesToGrid(grid, buildParkedCarCollisionPolygons(cityDetails.parkedCars));
    const spawn = findSpawnTransform(mapData, grid);
    const carState = createInitialCarState(spawn, vehicleTypeRef.current);

    const carRig = buildSportsCar();
    carRig.group.position.set(carState.x, carState.y, carState.z);
    carRig.group.rotation.y = carState.yaw;
    scene.add(carRig.group);

    const scooterRig = buildScooterRig();
    scooterRig.group.position.set(carState.x, carState.y, carState.z);
    scooterRig.group.rotation.y = carState.yaw;
    scooterRig.group.visible = carState.vehicleType === 'scooter';
    carRig.group.visible = carState.vehicleType === 'car';
    scene.add(scooterRig.group);

    // AI traffic system synced to real traffic signals & lighting mode
    const aiTraffic = createAiTrafficSystem(mapData, isNarrowMobile, lightingRef.current);
    scene.add(aiTraffic.group);

    // Sync headlight & reflector intensity with active lighting preset
    const syncLighting = (mode: LightingMode) => {
      world.applyLighting(mode, scene, renderer);
      aiTraffic.setLightingMode(mode);
      const cfg = LIGHTING_PRESETS[mode];
      carRig.headlightBeamMat.opacity = cfg.headlightOpacity;
      carRig.headlightSpot.intensity = cfg.headlightIntensity;
      carRig.headlightLampMat.emissiveIntensity = mode === 'day' ? 0.5 : 2.6;
      scooterRig.headlightBeamMat.opacity = cfg.headlightOpacity;
      scooterRig.headlightSpot.intensity = cfg.headlightIntensity * 0.9;
      scooterRig.headlightLampMat.emissiveIntensity = mode === 'day' ? 0.5 : 2.6;
    };
    syncLighting(lightingRef.current);
    applyLightingCallbackRef.current = syncLighting;

    // Zero-GC pooled InstancedMesh for drift smoke + guardrail/drift/bump sparks
    const fxGeo = new THREE.DodecahedronGeometry(0.42, 0);
    const fxMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    const fxMesh = new THREE.InstancedMesh(fxGeo, fxMat, FX_POOL_SIZE);
    fxMesh.frustumCulled = false;
    scene.add(fxMesh);

    const fxPool: FxParticle[] = Array.from({ length: FX_POOL_SIZE }, () => ({
      active: false,
      kind: 'smoke',
      x: 0,
      y: -100,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      life: 0,
      maxLife: 0.5,
      size: 0.1,
    }));
    let fxCursor = 0;
    let smokeSpawnAcc = 0;

    // Hide all FX particles initially
    _dummy.position.set(0, -500, 0);
    _dummy.scale.set(0.001, 0.001, 0.001);
    _dummy.updateMatrix();
    for (let i = 0; i < FX_POOL_SIZE; i++) {
      fxMesh.setMatrixAt(i, _dummy.matrix);
      fxMesh.setColorAt(i, _smokeColor);
    }
    fxMesh.instanceMatrix.needsUpdate = true;
    if (fxMesh.instanceColor) fxMesh.instanceColor.needsUpdate = true;

    const spawnSmoke = (wx: number, wy: number, wz: number, intensity: number) => {
      const p = fxPool[fxCursor];
      fxCursor = (fxCursor + 1) % FX_POOL_SIZE;
      p.active = true;
      p.kind = 'smoke';
      p.x = wx + (Math.random() - 0.5) * 0.35;
      p.y = wy + 0.24;
      p.z = wz + (Math.random() - 0.5) * 0.35;
      p.vx = (Math.random() - 0.5) * 1.8;
      p.vy = 0.8 + Math.random() * 1.1;
      p.vz = (Math.random() - 0.5) * 1.8;
      p.life = 0;
      p.maxLife = 0.36 + Math.random() * 0.26;
      p.size = 0.42 + intensity * 0.65;
      fxMesh.setColorAt(fxCursor === 0 ? FX_POOL_SIZE - 1 : fxCursor - 1, _smokeColor);
    };

    const spawnSpark = (
      wx: number,
      wy: number,
      wz: number,
      nitroTint = false
    ) => {
      const idx = fxCursor;
      const p = fxPool[idx];
      fxCursor = (fxCursor + 1) % FX_POOL_SIZE;
      p.active = true;
      p.kind = 'spark';
      p.x = wx + (Math.random() - 0.5) * 0.25;
      p.y = wy + 0.28;
      p.z = wz + (Math.random() - 0.5) * 0.25;
      p.vx = (Math.random() - 0.5) * 9.5;
      p.vy = 2.4 + Math.random() * 4.2;
      p.vz = (Math.random() - 0.5) * 9.5;
      p.life = 0;
      p.maxLife = 0.18 + Math.random() * 0.16;
      p.size = nitroTint ? 0.24 : 0.2 + Math.random() * 0.16;
      fxMesh.setColorAt(idx, nitroTint ? _nitroSparkColor : _sparkColor);
    };

    // Initial camera placement facing down the avenue toward the Chongqing skyline & riverfront
    let tourAngle = 0.25;
    const spawnFx = -Math.sin(carState.yaw);
    const spawnFz = -Math.cos(carState.yaw);
    camera.position.set(
      carState.x - spawnFx * 13.5,
      carState.y + 5.2,
      carState.z - spawnFz * 13.5
    );
    camera.lookAt(
      carState.x + spawnFx * 18,
      carState.y + 2.5,
      carState.z + spawnFz * 18
    );

    // Pre-compile shaders on hardware GPUs
    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // Keyboard input state
    const keys = new Set<string>();
    const onKeyDown = (e: KeyboardEvent) => {
      sound.unlock();
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
        e.preventDefault();
      }
      keys.add(e.code);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      keys.delete(e.code);
    };
    const clearKeys = () => {
      keys.clear();
      touchInputRef.current.throttle = false;
      touchInputRef.current.brake = false;
      touchInputRef.current.left = false;
      touchInputRef.current.right = false;
      touchInputRef.current.drift = false;
      touchInputRef.current.boost = false;
    };
    const onVisibility = () => {
      if (document.hidden) clearKeys();
    };
    window.addEventListener('keydown', onKeyDown, { passive: false });
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', clearKeys);
    document.addEventListener('visibilitychange', onVisibility);

    // ResizeObserver for crisp full-bleed responsive sizing
    const resizeObserver = new ResizeObserver(() => {
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObserver.observe(container);

    // Telemetry throttling (~10Hz) so React HUD stays fast
    let lastHudEmit = 0;
    let lastRoadCheck = 0;
    let currentRoadName = findNearestRoad(mapData, carState.x, carState.z).road.n || '無名街道';
    const PHYS_STEP = 1 / 60;
    let physAccum = 0;
    let pendingCamSnap = false;
    let lastFrameTime = performance.now();
    let elapsed = 0;
    let frameId = 0;
    let disposed = false;
    let fpsFrameCount = 0;
    let fpsWindowStart = performance.now();
    let measuredFps = 60;

    const emitTelemetry = (force = false) => {
      const now = performance.now();
      if (!force && now - lastHudEmit < 90) return;
      lastHudEmit = now;

      if (force || now - lastRoadCheck > 240) {
        lastRoadCheck = now;
        const nearest = findNearestRoad(mapData, carState.x, carState.z);
        currentRoadName = nearest.road.n || '無名街道';
      }

      onTelemetryRef.current({
        speedKmh: speedToKmh(carState.signedSpeed),
        roadName: currentRoadName,
        isDrifting: carState.isDrifting,
        isReversing: carState.isReversing,
        isBoosting: carState.isBoosting,
        nitro: Math.round(carState.nitro),
        onBridge: carState.onBridge,
        vehicleType: carState.vehicleType,
        x: carState.x,
        z: carState.z,
        yaw: carState.yaw,
        steerAngle: carState.steerAngle,
        nearBoundary: carState.nearBoundary,
        fps: measuredFps,
      });
    };

    emitTelemetry(true);

    // Keep pose ref continuously updated for 2D MiniMap
    playerPoseRef.current.x = carState.x;
    playerPoseRef.current.z = carState.z;
    playerPoseRef.current.yaw = carState.yaw;
    playerPoseRef.current.speed = 0;

    // Software WebGL loop pacer using fenceSync so main thread & screenshots never starve
    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync =
        typeof gl.fenceSync === 'function'
          ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
          : null;
      if (sync) {
        gl.flush();
        const poll = () => {
          if (disposed) {
            gl.deleteSync(sync);
            return;
          }
          const state = gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (state === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 5);
          } else {
            gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 80);
          }
        };
        frameId = window.setTimeout(poll, 5);
      } else {
        frameId = window.setTimeout(cb, 80);
      }
    };

    const tick = () => {
      if (disposed) return;

      const now = performance.now();
      fpsFrameCount++;
      const fpsElapsedMs = now - fpsWindowStart;
      if (fpsElapsedMs >= 500) {
        measuredFps = Math.max(
          1,
          Math.min(240, Math.round((fpsFrameCount * 1000) / fpsElapsedMs))
        );
        fpsFrameCount = 0;
        fpsWindowStart = now;
      }
      // Real elapsed wall-clock time (capped at 0.25s to avoid tab-switch spikes)
      const frameDt = Math.min(Math.max((now - lastFrameTime) / 1000, 0.001), 0.25);
      const dt = Math.min(frameDt, 0.05);
      lastFrameTime = now;
      elapsed += frameDt;

      // Update traffic signals cycle & v2 environment (river ripples + nearby POI signs)
      if (world.signals) {
        world.signals.update(elapsed);
      }
      world.updateEnvironment(elapsed, carState.x, carState.z);

      // Sync vehicle switching immediately
      if (carState.vehicleType !== vehicleTypeRef.current) {
        carState.vehicleType = vehicleTypeRef.current;
        carState.leanAngle = 0;
        carRig.group.visible = carState.vehicleType === 'car';
        scooterRig.group.visible = carState.vehicleType === 'scooter';
        emitTelemetry(true);
      }

      // Handle reset request (zero accumulator & snap camera behind tail immediately)
      if (pendingResetRef.current) {
        pendingResetRef.current = false;
        physAccum = 0;
        pendingCamSnap = true;
        resetCarToNearestRoad(carState, mapData, grid);
        emitTelemetry(true);
      }

      // Handle test teleport preset [1] / [2] / [3] (clean zeroing & instant camera snap)
      if (pendingTeleportRef.current !== null) {
        const preset = pendingTeleportRef.current;
        pendingTeleportRef.current = null;
        physAccum = 0;
        pendingCamSnap = true;
        teleportCarToPreset(carState, mapData, grid, preset);
        emitTelemetry(true);
      }

      // Handle horn request
      if (pendingHornRef.current) {
        pendingHornRef.current = false;
        sound.unlock();
        sound.playHorn(carState.vehicleType);
      }

      const activePhase = phaseRef.current;
      const isPlaying = activePhase === 'playing';

      if (isPlaying) {
        const ti = touchInputRef.current;
        const input: CarInput = {
          throttle: keys.has('KeyW') || keys.has('ArrowUp') || ti.throttle,
          brake: keys.has('KeyS') || keys.has('ArrowDown') || ti.brake,
          left: keys.has('KeyA') || keys.has('ArrowLeft') || ti.left,
          right: keys.has('KeyD') || keys.has('ArrowRight') || ti.right,
          drift: keys.has('Space') || ti.drift,
          boost: keys.has('ShiftLeft') || keys.has('ShiftRight') || ti.boost,
        };

        // Fixed-timestep accumulator keeps 180 km/h (50 m/s) == 500m in ~10.0s real wall-clock
        physAccum = Math.min(physAccum + frameDt, PHYS_STEP * 15);
        let anyGuardrailHit = false;
        let maxGuardrailIntensity = 0;
        while (physAccum >= PHYS_STEP) {
          stepCarPhysics(carState, input, PHYS_STEP, mapData, grid);
          if (carState.guardrailHit) {
            anyGuardrailHit = true;
            if (carState.guardrailHitIntensity > maxGuardrailIntensity) {
              maxGuardrailIntensity = carState.guardrailHitIntensity;
            }
          }
          physAccum -= PHYS_STEP;
        }
        carState.guardrailHit = anyGuardrailHit;
        carState.guardrailHitIntensity = maxGuardrailIntensity;

        // Guardrail scrape sparks + audio feedback
        if (carState.guardrailHit) {
          sound.playGuardrailScrape(carState.guardrailHitIntensity);
          for (let s = 0; s < 3; s++) {
            spawnSpark(carState.x, carState.y + 0.35, carState.z, false);
          }
        }

        // Emit drift tire smoke + amber sparks from rear wheel(s)
        if (carState.isDrifting && carState.speed > 7) {
          smokeSpawnAcc += frameDt * (20 + carState.driftIntensity * 24);
          while (smokeSpawnAcc >= 1) {
            smokeSpawnAcc -= 1;
            const sin = Math.sin(carState.yaw);
            const cos = Math.cos(carState.yaw);
            if (carState.vehicleType === 'scooter') {
              const rx = carState.x + 0.78 * sin;
              const rz = carState.z + 0.78 * cos;
              spawnSmoke(rx, carState.y, rz, carState.driftIntensity * 0.75);
              if (Math.random() < 0.45) spawnSpark(rx, carState.y, rz, false);
            } else {
              const rlX = carState.x - 0.96 * cos + 1.34 * sin;
              const rlZ = carState.z + 0.96 * sin + 1.34 * cos;
              const rrX = carState.x + 0.96 * cos + 1.34 * sin;
              const rrZ = carState.z - 0.96 * sin + 1.34 * cos;
              spawnSmoke(rlX, carState.y, rlZ, carState.driftIntensity);
              spawnSmoke(rrX, carState.y, rrZ, carState.driftIntensity);
              if (Math.random() < 0.35) spawnSpark(rlX, carState.y, rlZ, false);
              if (Math.random() < 0.35) spawnSpark(rrX, carState.y, rrZ, false);
            }
          }
        }

        // Occasional cyan nitro spark trail
        if (carState.isBoosting && Math.random() < 0.55) {
          const sin = Math.sin(carState.yaw);
          const cos = Math.cos(carState.yaw);
          const rearDist = carState.vehicleType === 'scooter' ? 1.3 : 2.4;
          spawnSpark(carState.x + rearDist * sin, carState.y + 0.15, carState.z + rearDist * cos, true);
        }
      } else {
        physAccum = 0;
        tourAngle += frameDt * 0.14;
      }

      // Update AI traffic (runs on Title screen too so city feels alive!)
      const aiRes = aiTraffic.update(dt, elapsed, carState, isPlaying);
      if (aiRes.aiHit) {
        sound.playBump();
        for (let s = 0; s < 5; s++) {
          spawnSpark(aiRes.hitX, aiRes.hitY, aiRes.hitZ, false);
        }
      }

      // Update procedural Web Audio engine/drift/nitro mix
      sound.update({
        active: isPlaying,
        speedRatio: carState.speed / (carState.vehicleType === 'scooter' ? 34 : 52),
        isDrifting: carState.isDrifting,
        driftIntensity: carState.driftIntensity,
        isBoosting: carState.isBoosting,
        vehicleType: carState.vehicleType,
      });

      // Update smoke + spark particle pool
      let colorsDirty = false;
      for (let i = 0; i < FX_POOL_SIZE; i++) {
        const p = fxPool[i];
        if (!p.active) continue;
        p.life += dt;
        if (p.life >= p.maxLife) {
          p.active = false;
          _dummy.position.set(0, -500, 0);
          _dummy.scale.set(0.001, 0.001, 0.001);
          _dummy.updateMatrix();
          fxMesh.setMatrixAt(i, _dummy.matrix);
        } else {
          const progress = p.life / p.maxLife;
          if (p.kind === 'spark') {
            p.vy -= 14 * dt;
          }
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.z += p.vz * dt;
          const sc =
            p.kind === 'spark'
              ? p.size * (1 - progress * 0.75)
              : p.size * (0.65 + progress * 1.35) * (1 - progress * 0.6);
          _dummy.position.set(p.x, p.y, p.z);
          _dummy.rotation.set(progress * 4, progress * 2.5, 0);
          _dummy.scale.setScalar(Math.max(0.01, sc));
          _dummy.updateMatrix();
          fxMesh.setMatrixAt(i, _dummy.matrix);
          colorsDirty = true;
        }
      }
      fxMesh.instanceMatrix.needsUpdate = true;
      if (colorsDirty && fxMesh.instanceColor) {
        fxMesh.instanceColor.needsUpdate = true;
      }

      // Sync active 3D vehicle rig (sports car or scooter)
      const isScooter = carState.vehicleType === 'scooter';
      const flamePulse = 0.85 + Math.sin(elapsed * 48) * 0.25;
      const tailIntensity = carState.isBraking
        ? 3.2
        : lightingRef.current === 'day'
        ? 0.45
        : 1.05;

      if (isScooter) {
        scooterRig.group.position.set(carState.x, carState.y, carState.z);
        scooterRig.group.rotation.y = carState.yaw;
        scooterRig.bodyTilt.rotation.z = carState.leanAngle;
        scooterRig.frontPivot.rotation.y = carState.steerAngle * 0.65;
        for (let i = 0; i < scooterRig.wheelMeshes.length; i++) {
          scooterRig.wheelMeshes[i].rotation.x = -carState.wheelSpin;
        }
        scooterRig.tailLightMat.emissiveIntensity = tailIntensity;
        scooterRig.nitroFlameMat.opacity = carState.isBoosting ? 0.9 : 0;
        for (const f of scooterRig.nitroFlames) {
          f.visible = carState.isBoosting;
          f.scale.set(1, 1, flamePulse);
        }
      } else {
        carRig.group.position.set(carState.x, carState.y, carState.z);
        carRig.group.rotation.y = carState.yaw;
        const targetRoll = -carState.steerAngle * Math.min(1, carState.speed / 22) * 0.065;
        carRig.group.rotation.z += (targetRoll - carRig.group.rotation.z) * (1 - Math.exp(-10 * dt));
        carRig.frontLeftPivot.rotation.y = carState.steerAngle;
        carRig.frontRightPivot.rotation.y = carState.steerAngle;
        for (let i = 0; i < carRig.wheelMeshes.length; i++) {
          carRig.wheelMeshes[i].rotation.x = -carState.wheelSpin;
        }
        carRig.tailLightMat.emissiveIntensity = tailIntensity;
        carRig.nitroFlameMat.opacity = carState.isBoosting ? 0.92 : 0;
        for (const f of carRig.nitroFlames) {
          f.visible = carState.isBoosting;
          f.scale.set(1, 1, flamePulse);
        }
      }

      // Camera choreography (exponentially damped + dynamic speed/nitro FOV)
      const fx = -Math.sin(carState.yaw);
      const fz = -Math.cos(carState.yaw);

      if (activePhase === 'title') {
        const radius = 17.5;
        const camX = carState.x + Math.cos(tourAngle) * radius;
        const camZ = carState.z + Math.sin(tourAngle) * radius;
        // Compute screen-left offset so the hero sports car frames right of the title buttons
        const viewDx = carState.x - camX;
        const viewDz = carState.z - camZ;
        const viewLen = Math.hypot(viewDx, viewDz) || 1;
        const leftX = viewDz / viewLen;
        const leftZ = -viewDx / viewLen;
        _camTargetPos.set(
          camX,
          carState.y + 5.2 + Math.sin(tourAngle * 0.65) * 1.1,
          camZ
        );
        _camLookTarget.set(
          carState.x + leftX * 4.2 + fx * 3.5,
          carState.y + 2.8,
          carState.z + leftZ * 4.2 + fz * 3.5
        );
        const damp = 1 - Math.exp(-4.5 * dt);
        camera.position.lerp(_camTargetPos, damp);
        camera.lookAt(_camLookTarget);
        camera.fov += (56 - camera.fov) * (1 - Math.exp(-4 * dt));
        camera.updateProjectionMatrix();
      } else if (bridgeInspectRef.current) {
        // [6] Low-angle riverside inspection view: Qiansimen ([1]+[6]), Huanghuayuan ([2]+[6]), or Nanbin Rd ([3]+[6])
        wasBridgeInspect = true;
        pendingCamSnap = false;
        if (carState.x < -550 && carState.z < -400) {
          camera.position.copy(huanghuayuanInspectCamPos);
          camera.lookAt(huanghuayuanInspectLookTarget);
        } else if (carState.x > 750 && carState.z > 0) {
          camera.position.copy(nanbinInspectCamPos);
          camera.lookAt(nanbinInspectLookTarget);
        } else {
          camera.position.copy(qiansimenInspectCamPos);
          camera.lookAt(qiansimenInspectLookTarget);
        }
        camera.fov = 52;
        camera.updateProjectionMatrix();
      } else {
        if (wasBridgeInspect) {
          wasBridgeInspect = false;
          pendingCamSnap = true;
        }
        const mode = cameraModeRef.current;
        const speedRatio = Math.min(1.25, carState.speed / 52);
        const boostFovBonus = carState.isBoosting ? 4.5 : 0;
        const inTunnel = isPointInsideTunnel(
          mapData.roads,
          carState.x,
          carState.z,
          carState.y,
          tunnelNetwork
        );

        // Subtle automatic headlight/lamp boost inside tunnels even during bright daytime
        const activeRig = isScooter ? scooterRig : carRig;
        const baseCfg = LIGHTING_PRESETS[lightingRef.current];
        const targetBeamOpacity = inTunnel ? Math.max(baseCfg.headlightOpacity, 0.58) : baseCfg.headlightOpacity;
        const targetSpotIntensity = inTunnel ? Math.max(baseCfg.headlightIntensity, 28) : baseCfg.headlightIntensity;
        const targetLampEmissive = inTunnel ? 2.4 : (lightingRef.current === 'day' ? 0.5 : 2.6);
        activeRig.headlightBeamMat.opacity += (targetBeamOpacity - activeRig.headlightBeamMat.opacity) * (1 - Math.exp(-6.0 * dt));
        activeRig.headlightSpot.intensity += (targetSpotIntensity - activeRig.headlightSpot.intensity) * (1 - Math.exp(-6.0 * dt));
        activeRig.headlightLampMat.emissiveIntensity += (targetLampEmissive - activeRig.headlightLampMat.emissiveIntensity) * (1 - Math.exp(-6.0 * dt));

        if (mode === 'chase') {
          const camInTunnelPrev =
            carState.y <= 1.8 &&
            isPointInsideTunnel(
              mapData.roads,
              camera.position.x,
              camera.position.z,
              carState.y,
              tunnelNetwork
            );
          const tunnelCamActive = inTunnel || camInTunnelPrev;
          const dist = tunnelCamActive
            ? (isScooter ? 4.8 : 5.5)
            : (isScooter ? 7.8 : 10.6) + speedRatio * 2.1 + (carState.isBoosting ? 1.1 : 0);
          const height = tunnelCamActive
            ? (isScooter ? 2.15 : 2.35)
            : (isScooter ? 3.8 : 4.6) + speedRatio * 0.5;
          let desiredX = carState.x - fx * dist;
          let desiredZ = carState.z - fz * dist;
          const desiredInTunnel =
            carState.y <= 1.8 &&
            isPointInsideTunnel(
              mapData.roads,
              desiredX,
              desiredZ,
              carState.y,
              tunnelNetwork
            );
          const protectTunnelCam = tunnelCamActive || desiredInTunnel;
          const tunnelCamOpts = {
            carYaw: carState.yaw,
            carHalfWidth: getVehicleHalfWidth(carState.vehicleType),
            carRearLength: isScooter ? 1.15 : 2.2,
            portalPillars: tunnelPortalPillars,
            tunnelNetwork,
            clearance: TUNNEL_CAMERA_LOS_CLEARANCE,
            minDist: TUNNEL_CAMERA_MIN_DIST,
          };
          if (protectTunnelCam) {
            const clampedTarget = clampCameraInsideTunnel(
              mapData.roads,
              desiredX,
              desiredZ,
              carState.x,
              carState.z,
              TUNNEL_CAMERA_WALL_MARGIN,
              tunnelWallSegments,
              tunnelCamOpts
            );
            desiredX = clampedTarget.x;
            desiredZ = clampedTarget.z;
          }
          const isCarElevated = carState.y >= 0.75 || carState.onBridge;
          const tunnelFloorY = carState.y + 1.6;
          const tunnelCeilY = Math.max(tunnelFloorY, TUNNEL_INNER_HEIGHT - 1.1);
          const desiredMinY = protectTunnelCam
            ? tunnelFloorY
            : isCarElevated
            ? Math.max(
                carState.y + 2.0,
                querySurfaceHeight(mapData, desiredX, desiredZ, carState.y, 3.0).y + 1.8
              )
            : Math.max(0.8, carState.y + 1.4);
          const desiredMaxY = protectTunnelCam ? tunnelCeilY : Infinity;
          _camTargetPos.set(
            desiredX,
            Math.min(desiredMaxY, Math.max(carState.y + height, desiredMinY)),
            desiredZ
          );
          _camLookTarget.set(
            carState.x + fx * (protectTunnelCam ? 8.5 : 9.5),
            carState.y + (protectTunnelCam ? 1.55 : 1.5),
            carState.z + fz * (protectTunnelCam ? 8.5 : 9.5)
          );
          if (pendingCamSnap) {
            pendingCamSnap = false;
            camera.position.copy(_camTargetPos);
          } else {
            const posDamp = 1 - Math.exp(-9.0 * dt);
            camera.position.lerp(_camTargetPos, posDamp);
            // Decouple vertical height immediately if car dropped/changed layer or entered tunnel
            const yDamp = 1 - Math.exp(-12.0 * dt);
            camera.position.y += (_camTargetPos.y - camera.position.y) * yDamp;
          }
          // 3-point anti-occlusion (center, rearLeft, rearRight) against ALL tunnelWallSegments & portalPillars
          // Active both inside tunnels and while the chase camera glides out past exit portal pillars
          if (protectTunnelCam) {
            if (camera.position.y > tunnelCeilY) camera.position.y = tunnelCeilY;
            if (camera.position.y < tunnelFloorY) camera.position.y = tunnelFloorY;
            const clampedCam = clampCameraInsideTunnel(
              mapData.roads,
              camera.position.x,
              camera.position.z,
              carState.x,
              carState.z,
              TUNNEL_CAMERA_WALL_MARGIN,
              tunnelWallSegments,
              tunnelCamOpts
            );
            camera.position.x = clampedCam.x;
            camera.position.z = clampedCam.z;
          } else if (isCarElevated) {
            const surfaceYAtCam = querySurfaceHeight(
              mapData,
              camera.position.x,
              camera.position.z,
              carState.y,
              3.0
            ).y;
            const camFloorY = Math.max(carState.y + 2.0, surfaceYAtCam + 1.8);
            if (camera.position.y < camFloorY) {
              camera.position.y = camFloorY;
            }
          } else if (camera.position.y < carState.y + 1.2) {
            camera.position.y = carState.y + 1.2;
          }
          camera.lookAt(_camLookTarget);
          const targetFov = Math.min(76, (inTunnel ? 62 : 60) + speedRatio * 14 + boostFovBonus);
          camera.fov += (targetFov - camera.fov) * (1 - Math.exp(-5.8 * dt));
          camera.updateProjectionMatrix();
        } else if (mode === 'topdown') {
          const topHeight = 52 + speedRatio * 16;
          _camTargetPos.set(
            carState.x + fx * (8 + speedRatio * 10),
            carState.y + topHeight,
            carState.z + fz * (8 + speedRatio * 10) + 10
          );
          _camLookTarget.set(carState.x + fx * 4, carState.y, carState.z + fz * 4);
          if (pendingCamSnap) {
            pendingCamSnap = false;
            camera.position.copy(_camTargetPos);
          } else {
            camera.position.lerp(_camTargetPos, 1 - Math.exp(-7.5 * dt));
          }
          camera.lookAt(_camLookTarget);
          camera.fov += (54 - camera.fov) * (1 - Math.exp(-6 * dt));
          camera.updateProjectionMatrix();
        } else {
          // Hood / handlebar cam
          pendingCamSnap = false;
          const fwdOff = isScooter ? 0.35 : 0.65;
          const camH = isScooter ? 1.72 : 1.62;
          _camTargetPos.set(
            carState.x + fx * fwdOff,
            carState.y + camH,
            carState.z + fz * fwdOff
          );
          _camLookTarget.set(
            carState.x + fx * 28,
            carState.y + 1.25,
            carState.z + fz * 28
          );
          camera.position.copy(_camTargetPos);
          camera.lookAt(_camLookTarget);
          const targetFov = Math.min(84, 70 + speedRatio * 11 + boostFovBonus);
          camera.fov += (targetFov - camera.fov) * (1 - Math.exp(-6 * dt));
          camera.updateProjectionMatrix();
        }
      }

      // Keep sky dome centered on camera
      world.skyMesh.position.copy(camera.position);

      // Update MiniMap pose ref without triggering React re-renders
      playerPoseRef.current.x = carState.x;
      playerPoseRef.current.z = carState.z;
      playerPoseRef.current.yaw = carState.yaw;
      playerPoseRef.current.speed = carState.speed;

      emitTelemetry(false);

      renderer.render(scene, camera);

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };

    if (isSoftwareGl) {
      renderer.render(scene, camera);
      afterDraw(tick);
    } else {
      frameId = requestAnimationFrame(tick);
    }

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      window.clearTimeout(frameId);
      applyLightingCallbackRef.current = null;
      resizeObserver.disconnect();
      window.removeEventListener('pointerdown', unlockAudio);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', clearKeys);
      document.removeEventListener('visibilitychange', onVisibility);
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      sound.dispose();
      soundRef.current = null;
      aiTraffic.dispose();
      fxGeo.dispose();
      fxMat.dispose();
      carRig.dispose();
      scooterRig.dispose();
      world.dispose();
      envTarget.dispose();
      renderer.dispose();
    };
  }, [mapData, touchInputRef, playerPoseRef]);

  return (
    <div
      ref={mountRef}
      className="fixed inset-0 h-full w-full overflow-hidden"
      aria-label="3D 駕駛場景"
    />
  );
};
