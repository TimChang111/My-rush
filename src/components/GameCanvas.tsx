import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  buildBuildingSpatialGrid,
  createInitialCarState,
  findNearestRoad,
  findSpawnTransform,
  resetCarToNearestRoad,
  speedToKmh,
  stepCarPhysics,
} from '../carPhysics';
import {
  CameraMode,
  CarInput,
  CityMapData,
  GamePhase,
  HudTelemetry,
  LightingMode,
} from '../types';
import { buildCityWorld, buildSportsCar, LIGHTING_PRESETS } from '../worldBuilder';
import { PlayerPoseRef } from './MiniMap';

interface GameCanvasProps {
  mapData: CityMapData;
  phase: GamePhase;
  lightingMode: LightingMode;
  cameraMode: CameraMode;
  resetSignal: number;
  touchInputRef: React.MutableRefObject<CarInput>;
  playerPoseRef: React.MutableRefObject<PlayerPoseRef>;
  onTelemetry: (t: HudTelemetry) => void;
  onWebGLContextError?: (msg: string) => void;
}

// Pre-allocated scratch math helpers to avoid GC churn inside render loop
const _camTargetPos = new THREE.Vector3();
const _camLookTarget = new THREE.Vector3();
const _dummy = new THREE.Object3D();

interface SmokeParticle {
  active: boolean;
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

const SMOKE_POOL_SIZE = 72;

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
  resetSignal,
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
  const onTelemetryRef = useRef(onTelemetry);
  const onErrorRef = useRef(onWebGLContextError);
  const resetCountRef = useRef(resetSignal);
  const pendingResetRef = useRef(false);

  phaseRef.current = phase;
  lightingRef.current = lightingMode;
  cameraModeRef.current = cameraMode;
  onTelemetryRef.current = onTelemetry;
  onErrorRef.current = onWebGLContextError;

  useEffect(() => {
    if (resetSignal !== resetCountRef.current) {
      resetCountRef.current = resetSignal;
      pendingResetRef.current = true;
    }
  }, [resetSignal]);

  // Trigger lighting changes seamlessly inside existing scene without remount
  const applyLightingCallbackRef = useRef<((mode: LightingMode) => void) | null>(null);
  useEffect(() => {
    applyLightingCallbackRef.current?.(lightingMode);
  }, [lightingMode]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareGl();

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

    // Build spatial collision grid & spawn sports car safely on main road
    const grid = buildBuildingSpatialGrid(mapData.buildings);
    const spawn = findSpawnTransform(mapData, grid);
    const carState = createInitialCarState(spawn);
    const carRig = buildSportsCar();
    carRig.group.position.set(carState.x, carState.y, carState.z);
    carRig.group.rotation.y = carState.yaw;
    scene.add(carRig.group);

    // Sync car headlight intensity with active lighting preset
    const syncLighting = (mode: LightingMode) => {
      world.applyLighting(mode, scene, renderer);
      const cfg = LIGHTING_PRESETS[mode];
      carRig.headlightBeamMat.opacity = cfg.headlightOpacity;
      carRig.headlightSpot.intensity = cfg.headlightIntensity;
      carRig.headlightLampMat.emissiveIntensity = mode === 'day' ? 0.5 : 2.6;
    };
    syncLighting(lightingRef.current);
    applyLightingCallbackRef.current = syncLighting;

    // Zero-GC pooled drift tire smoke InstancedMesh
    const smokeGeo = new THREE.DodecahedronGeometry(0.45, 0);
    const smokeMat = new THREE.MeshBasicMaterial({
      color: 0xe6e8ee,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    const smokeMesh = new THREE.InstancedMesh(smokeGeo, smokeMat, SMOKE_POOL_SIZE);
    smokeMesh.frustumCulled = false;
    scene.add(smokeMesh);

    const smokePool: SmokeParticle[] = Array.from({ length: SMOKE_POOL_SIZE }, () => ({
      active: false,
      x: 0,
      y: -100,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      life: 0,
      maxLife: 0.55,
      size: 0.1,
    }));
    let smokeCursor = 0;
    let smokeSpawnAcc = 0;

    // Hide all smoke initially
    _dummy.position.set(0, -500, 0);
    _dummy.scale.set(0.001, 0.001, 0.001);
    _dummy.updateMatrix();
    for (let i = 0; i < SMOKE_POOL_SIZE; i++) {
      smokeMesh.setMatrixAt(i, _dummy.matrix);
    }
    smokeMesh.instanceMatrix.needsUpdate = true;

    const spawnSmoke = (wx: number, wy: number, wz: number, intensity: number) => {
      const p = smokePool[smokeCursor];
      smokeCursor = (smokeCursor + 1) % SMOKE_POOL_SIZE;
      p.active = true;
      p.x = wx + (Math.random() - 0.5) * 0.35;
      p.y = wy + 0.25;
      p.z = wz + (Math.random() - 0.5) * 0.35;
      p.vx = (Math.random() - 0.5) * 1.8;
      p.vy = 0.8 + Math.random() * 1.1;
      p.vz = (Math.random() - 0.5) * 1.8;
      p.life = 0;
      p.maxLife = 0.38 + Math.random() * 0.28;
      p.size = 0.45 + intensity * 0.7;
    };

    // Initial camera placement for Title tour
    let tourAngle = 0.75;
    camera.position.set(carState.x + 28, carState.y + 18, carState.z + 32);
    camera.lookAt(carState.x, carState.y + 4, carState.z);

    // Pre-compile shaders on hardware GPUs
    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // Keyboard input state
    const keys = new Set<string>();
    const onKeyDown = (e: KeyboardEvent) => {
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
    let lastFrameTime = performance.now();
    let elapsed = 0;
    let frameId = 0;
    let disposed = false;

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
        onBridge: carState.onBridge,
        x: carState.x,
        z: carState.z,
        yaw: carState.yaw,
        steerAngle: carState.steerAngle,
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
      const sync = typeof gl.fenceSync === 'function'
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
      const dt = Math.min(Math.max((now - lastFrameTime) / 1000, 0.001), 0.05);
      lastFrameTime = now;
      elapsed += dt;

      // Update traffic signals cycle
      if (world.signals) {
        world.signals.update(elapsed);
      }

      // Handle reset request
      if (pendingResetRef.current) {
        pendingResetRef.current = false;
        resetCarToNearestRoad(carState, mapData, grid);
        emitTelemetry(true);
      }

      const activePhase = phaseRef.current;

      if (activePhase === 'playing') {
        const ti = touchInputRef.current;
        const input: CarInput = {
          throttle: keys.has('KeyW') || keys.has('ArrowUp') || ti.throttle,
          brake: keys.has('KeyS') || keys.has('ArrowDown') || ti.brake,
          left: keys.has('KeyA') || keys.has('ArrowLeft') || ti.left,
          right: keys.has('KeyD') || keys.has('ArrowRight') || ti.right,
          drift: keys.has('Space') || ti.drift,
        };

        stepCarPhysics(carState, input, dt, mapData, grid);

        // Emit drift tire smoke particles from rear tires
        if (carState.isDrifting && carState.speed > 7) {
          smokeSpawnAcc += dt * (18 + carState.driftIntensity * 22);
          while (smokeSpawnAcc >= 1) {
            smokeSpawnAcc -= 1;
            const sin = Math.sin(carState.yaw);
            const cos = Math.cos(carState.yaw);
            // Rear wheel offsets: (+-0.96, 0, +1.34)
            const rlX = carState.x - 0.96 * cos + 1.34 * sin;
            const rlZ = carState.z + 0.96 * sin + 1.34 * cos;
            const rrX = carState.x + 0.96 * cos + 1.34 * sin;
            const rrZ = carState.z - 0.96 * sin + 1.34 * cos;
            spawnSmoke(rlX, carState.y, rlZ, carState.driftIntensity);
            spawnSmoke(rrX, carState.y, rrZ, carState.driftIntensity);
          }
        }
      } else {
        // Gentle idle tour motion while on Title screen
        tourAngle += dt * 0.14;
      }

      // Update smoke pool
      for (let i = 0; i < SMOKE_POOL_SIZE; i++) {
        const p = smokePool[i];
        if (!p.active) continue;
        p.life += dt;
        if (p.life >= p.maxLife) {
          p.active = false;
          _dummy.position.set(0, -500, 0);
          _dummy.scale.set(0.001, 0.001, 0.001);
          _dummy.updateMatrix();
          smokeMesh.setMatrixAt(i, _dummy.matrix);
        } else {
          const progress = p.life / p.maxLife;
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.z += p.vz * dt;
          const sc = p.size * (0.65 + progress * 1.35) * (1 - progress * 0.6);
          _dummy.position.set(p.x, p.y, p.z);
          _dummy.rotation.set(progress * 2, progress * 1.5, 0);
          _dummy.scale.setScalar(Math.max(0.01, sc));
          _dummy.updateMatrix();
          smokeMesh.setMatrixAt(i, _dummy.matrix);
        }
      }
      smokeMesh.instanceMatrix.needsUpdate = true;

      // Sync 3D sports car rig with physics state
      carRig.group.position.set(carState.x, carState.y, carState.z);
      carRig.group.rotation.y = carState.yaw;

      // Subtle body pitch/roll feel during accel/braking/turns
      const targetRoll = -carState.steerAngle * Math.min(1, carState.speed / 22) * 0.065;
      carRig.group.rotation.z += (targetRoll - carRig.group.rotation.z) * (1 - Math.exp(-10 * dt));

      carRig.frontLeftPivot.rotation.y = carState.steerAngle;
      carRig.frontRightPivot.rotation.y = carState.steerAngle;
      for (let i = 0; i < carRig.wheelMeshes.length; i++) {
        carRig.wheelMeshes[i].rotation.x = -carState.wheelSpin;
      }

      // Dynamic brake light intensity
      carRig.tailLightMat.emissiveIntensity = carState.isBraking
        ? 3.2
        : lightingRef.current === 'day'
        ? 0.45
        : 1.05;

      // Camera choreography (exponentially damped, zero snapping)
      const fx = -Math.sin(carState.yaw);
      const fz = -Math.cos(carState.yaw);

      if (activePhase === 'title') {
        const radius = 15.5;
        _camTargetPos.set(
          carState.x + Math.cos(tourAngle) * radius,
          carState.y + 4.8 + Math.sin(tourAngle * 0.65) * 1.1,
          carState.z + Math.sin(tourAngle) * radius
        );
        _camLookTarget.set(carState.x + fx * 6, carState.y + 3.4, carState.z + fz * 6);
        const damp = 1 - Math.exp(-4.5 * dt);
        camera.position.lerp(_camTargetPos, damp);
        camera.lookAt(_camLookTarget);
        camera.fov += (56 - camera.fov) * (1 - Math.exp(-4 * dt));
        camera.updateProjectionMatrix();
      } else {
        const mode = cameraModeRef.current;
        const speedRatio = Math.min(1, carState.speed / 44);

        if (mode === 'chase') {
          const dist = 10.6 + speedRatio * 2.2;
          const height = 4.6 + speedRatio * 0.6;
          _camTargetPos.set(
            carState.x - fx * dist,
            carState.y + height,
            carState.z - fz * dist
          );
          _camLookTarget.set(
            carState.x + fx * 9.5,
            carState.y + 1.5,
            carState.z + fz * 9.5
          );
          const posDamp = 1 - Math.exp(-9.0 * dt);
          camera.position.lerp(_camTargetPos, posDamp);
          camera.lookAt(_camLookTarget);
          const targetFov = 60 + speedRatio * 14;
          camera.fov += (targetFov - camera.fov) * (1 - Math.exp(-5.5 * dt));
          camera.updateProjectionMatrix();
        } else if (mode === 'topdown') {
          const topHeight = 52 + speedRatio * 16;
          _camTargetPos.set(
            carState.x + fx * (8 + speedRatio * 10),
            carState.y + topHeight,
            carState.z + fz * (8 + speedRatio * 10) + 10
          );
          _camLookTarget.set(carState.x + fx * 4, carState.y, carState.z + fz * 4);
          camera.position.lerp(_camTargetPos, 1 - Math.exp(-7.5 * dt));
          camera.lookAt(_camLookTarget);
          camera.fov += (54 - camera.fov) * (1 - Math.exp(-6 * dt));
          camera.updateProjectionMatrix();
        } else {
          // Hood / bumper cam
          _camTargetPos.set(
            carState.x + fx * 0.65,
            carState.y + 1.62,
            carState.z + fz * 0.65
          );
          _camLookTarget.set(
            carState.x + fx * 28,
            carState.y + 1.25,
            carState.z + fz * 28
          );
          camera.position.copy(_camTargetPos);
          camera.lookAt(_camLookTarget);
          const targetFov = 70 + speedRatio * 12;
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
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', clearKeys);
      document.removeEventListener('visibilitychange', onVisibility);
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      smokeGeo.dispose();
      smokeMat.dispose();
      carRig.dispose();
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
