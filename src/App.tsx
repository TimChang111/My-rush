import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bike,
  Camera,
  Car,
  FileUp,
  Gamepad2,
  Megaphone,
  Moon,
  RotateCcw,
  Sun,
  Sunrise,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { GameCanvas, TeleportSignal } from './components/GameCanvas';
import { MiniMap, PlayerPoseRef } from './components/MiniMap';
import { TouchControls } from './components/TouchControls';
import { TeleportPreset } from './carPhysics';
import { fetchBestMapData, loadCachedMap, readMapDataFile } from './mapLoader';
import {
  CAMERA_LABELS,
  CameraMode,
  CarInput,
  CityMapData,
  GamePhase,
  HudTelemetry,
  LIGHTING_LABELS,
  LightingMode,
  VEHICLE_LABELS,
  VehicleType,
} from './types';

const CAMERA_ORDER: CameraMode[] = ['chase', 'topdown', 'hood'];
const LIGHTING_ORDER: LightingMode[] = ['dusk', 'day', 'night'];

function detectTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    'ontouchstart' in window ||
    navigator.maxTouchPoints > 0 ||
    window.matchMedia?.('(pointer: coarse)').matches
  );
}

const INITIAL_TELEMETRY: HudTelemetry = {
  speedKmh: 0,
  roadName: '解放碑大道',
  isDrifting: false,
  isReversing: false,
  isBoosting: false,
  nitro: 100,
  onBridge: false,
  vehicleType: 'car',
  x: 0,
  z: 0,
  yaw: 0,
  steerAngle: 0,
  nearBoundary: false,
  fps: 60,
};

export default function App() {
  const [phase, setPhase] = useState<GamePhase>('loading');
  const [mapData, setMapData] = useState<CityMapData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [webglError, setWebglError] = useState<string | null>(null);

  // Default startup lighting: Night Neon (夜晚霓虹)
  const [lightingMode, setLightingMode] = useState<LightingMode>('night');
  const [cameraMode, setCameraMode] = useState<CameraMode>('chase');
  const [bridgeInspectView, setBridgeInspectView] = useState<boolean>(false);
  const [vehicleType, setVehicleType] = useState<VehicleType>('car');
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [resetSignal, setResetSignal] = useState(0);
  const [hornSignal, setHornSignal] = useState(0);
  const [teleportSignal, setTeleportSignal] = useState<TeleportSignal>({
    preset: 1,
    count: 0,
  });
  const [showTouchControls, setShowTouchControls] = useState<boolean>(() =>
    detectTouchDevice()
  );
  const [telemetry, setTelemetry] = useState<HudTelemetry>(INITIAL_TELEMETRY);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const touchInputRef = useRef<CarInput>({
    throttle: false,
    brake: false,
    left: false,
    right: false,
    drift: false,
    boost: false,
  });
  const playerPoseRef = useRef<PlayerPoseRef>({ x: 0, z: 0, yaw: 0, speed: 0 });
  const autostartRef = useRef<boolean>(
    typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get('autostart') === '1'
  );

  // Sync game state to body attribute for reliable inspection
  useEffect(() => {
    document.body.dataset.state = phase;
  }, [phase]);

  // Initial fetch preferring /map_data_v2.json -> /map_data.json -> IndexedDB custom cache
  useEffect(() => {
    let active = true;
    fetchBestMapData()
      .then((data) => {
        if (!active) return;
        setMapData(data);
        setLoadError(null);
        setImportError(null);
        setPhase(autostartRef.current ? 'playing' : 'title');
      })
      .catch(async (err: unknown) => {
        if (!active) return;
        const cached = await loadCachedMap();
        if (!active) return;
        if (cached) {
          setMapData(cached);
          setLoadError(null);
          setImportError(null);
          setPhase(autostartRef.current ? 'playing' : 'title');
          return;
        }
        const msg =
          err instanceof Error ? err.message : '無法讀取 /map_data_v2.json';
        setLoadError(msg);
        setPhase('missing_map');
      });
    return () => {
      active = false;
    };
  }, []);

  const handleStart = useCallback(() => {
    if (!mapData) return;
    setPhase('playing');
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  }, [mapData]);

  const handleCycleCamera = useCallback(() => {
    if (bridgeInspectView) {
      setBridgeInspectView(false);
      return;
    }
    setCameraMode((prev) => {
      const idx = CAMERA_ORDER.indexOf(prev);
      return CAMERA_ORDER[(idx + 1) % CAMERA_ORDER.length];
    });
  }, [bridgeInspectView]);

  const handleToggleBridgeInspect = useCallback(() => {
    setBridgeInspectView((prev) => !prev);
  }, []);

  const handleToggleVehicle = useCallback(() => {
    setVehicleType((prev) => (prev === 'car' ? 'scooter' : 'car'));
  }, []);

  const handleHorn = useCallback(() => {
    setHornSignal((n) => n + 1);
  }, []);

  const handleReset = useCallback(() => {
    setBridgeInspectView(false);
    setResetSignal((n) => n + 1);
  }, []);

  const handleTeleport = useCallback((preset: TeleportPreset) => {
    setBridgeInspectView(false);
    setTeleportSignal((prev) => ({ preset, count: prev.count + 1 }));
  }, []);

  const handleOpenImport = useCallback(() => {
    setImportError(null);
    fileInputRef.current?.click();
  }, []);

  const handleFileChange = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      try {
        const parsed = await readMapDataFile(file);
        setMapData(parsed);
        setLoadError(null);
        setImportError(null);
        setWebglError(null);
        setResetSignal((n) => n + 1);
        setPhase('title');
      } catch (err: unknown) {
        const msg =
          err instanceof Error ? err.message : '匯入失敗，請確認 JSON 格式';
        setImportError(msg);
      }
    },
    []
  );

  // Global keyboard shortcuts (Enter/Space start, C camera, R reset, V vehicle, H horn)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (phase === 'title') {
        if (e.code === 'Enter' || e.code === 'Space') {
          e.preventDefault();
          handleStart();
        }
        return;
      }
      if (phase === 'playing') {
        if (e.code === 'KeyC') {
          e.preventDefault();
          handleCycleCamera();
        } else if (e.code === 'KeyR') {
          e.preventDefault();
          handleReset();
        } else if (e.code === 'KeyV') {
          e.preventDefault();
          handleToggleVehicle();
        } else if (e.code === 'KeyH') {
          e.preventDefault();
          handleHorn();
        } else if (e.code === 'Digit1') {
          e.preventDefault();
          handleTeleport(1);
        } else if (e.code === 'Digit2') {
          e.preventDefault();
          handleTeleport(2);
        } else if (e.code === 'Digit3') {
          e.preventDefault();
          handleTeleport(3);
        } else if (e.code === 'Digit4') {
          e.preventDefault();
          handleTeleport(4);
        } else if (e.code === 'Digit5') {
          e.preventDefault();
          handleTeleport(5);
        } else if (e.code === 'Digit6') {
          e.preventDefault();
          handleToggleBridgeInspect();
        } else if (e.code === 'Digit7') {
          e.preventDefault();
          handleTeleport(7);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [phase, handleStart, handleCycleCamera, handleToggleBridgeInspect, handleReset, handleToggleVehicle, handleHorn, handleTeleport]);

  const isDay = lightingMode === 'day';
  const hudPanelStyle = isDay
    ? 'bg-white/84 text-slate-900 border-slate-900/18'
    : 'bg-[#12111d]/84 text-white border-white/18';
  const hudBtnIdle = isDay
    ? 'bg-white/82 text-slate-800 border-slate-900/15 hover:bg-white'
    : 'bg-[#12111d]/82 text-white/90 border-white/18 hover:bg-[#221d32]/92';

  return (
    <div
      className="relative h-[100dvh] w-full overflow-hidden bg-[#0e101c]"
      data-lighting={lightingMode}
      data-camera={bridgeInspectView ? 'bridge_side' : cameraMode}
      data-vehicle={vehicleType}
      data-speed={telemetry.speedKmh}
      data-nitro={telemetry.nitro}
      data-road={telemetry.roadName}
      data-boundary={telemetry.nearBoundary ? '1' : '0'}
    >
      {/* Hidden file picker for manual map_data.json import */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={handleFileChange}
        aria-label="匯入 map_data.json 檔案"
      />

      {/* Live 3D World Canvas */}
      {mapData && !webglError && (
        <GameCanvas
          mapData={mapData}
          phase={phase}
          lightingMode={lightingMode}
          cameraMode={cameraMode}
          bridgeInspectView={bridgeInspectView}
          vehicleType={vehicleType}
          isMuted={isMuted}
          resetSignal={resetSignal}
          hornSignal={hornSignal}
          teleportSignal={teleportSignal}
          touchInputRef={touchInputRef}
          playerPoseRef={playerPoseRef}
          onTelemetry={setTelemetry}
          onWebGLContextError={setWebglError}
        />
      )}

      {/* WebGL Error State */}
      {webglError && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#18141c] p-6">
          <div className="max-w-md rounded-2xl border border-white/15 bg-[#221d2b] p-6 text-center shadow-2xl">
            <AlertTriangle className="mx-auto mb-3 h-10 w-10 text-amber-400" />
            <h1 className="text-xl font-bold text-white">無法啟動 3D 畫面</h1>
            <p className="mt-2 text-sm text-white/75">{webglError}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 rounded-xl bg-orange-500 px-6 py-2.5 text-sm font-bold text-white transition-colors hover:bg-orange-400"
            >
              重新整理
            </button>
          </div>
        </div>
      )}

      {/* Loading State */}
      {phase === 'loading' && (
        <div className="fixed inset-0 z-40 flex flex-col items-center justify-center bg-[#0f1326] p-6 text-white">
          <div className="font-display text-3xl font-bold tracking-wider sm:text-4xl">
            重慶狂飆
          </div>
          <p className="mt-3 text-sm text-white/70">正在載入城市路網與建築資料…</p>
        </div>
      )}

      {/* Missing map_data.json Fallback Screen (no white-screen crash) */}
      {phase === 'missing_map' && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#0f1326] p-6">
          <div className="w-full max-w-lg rounded-2xl border border-white/15 bg-[#1b192c] p-7 shadow-2xl">
            <div className="flex items-center gap-3 text-amber-400">
              <AlertTriangle className="h-6 w-6 shrink-0" />
              <h1 className="text-xl font-bold text-white">
                尚未找到 map_data.json
              </h1>
            </div>
            <p className="mt-3 text-sm leading-relaxed text-white/75">
              自動讀取 <span className="font-speed text-orange-300">/map_data.json</span>{' '}
              未成功。你可以將檔案放入專案的 <span className="font-speed text-white">public/</span>{' '}
              目錄，或直接從本機選取檔案立即開始駕駛。
            </p>
            {loadError && (
              <p className="mt-2 text-xs text-white/50">{loadError}</p>
            )}
            {importError && (
              <p className="mt-3 rounded-lg border border-red-400/35 bg-red-500/15 px-3 py-2 text-xs text-red-200">
                {importError}
              </p>
            )}
            <div className="mt-6 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={handleOpenImport}
                className="inline-flex items-center gap-2 rounded-xl bg-orange-500 px-5 py-3 text-sm font-bold text-white transition-colors hover:bg-orange-400 cursor-pointer"
              >
                <FileUp className="h-4 w-4" />
                手動選取 map_data.json
              </button>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="rounded-xl border border-white/20 bg-white/10 px-4 py-3 text-sm font-medium text-white transition-colors hover:bg-white/20 cursor-pointer"
              >
                重試自動載入
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Title Screen Overlay over Live 3D City Camera Tour */}
      {phase === 'title' && mapData && !webglError && (
        <div className="pointer-events-none fixed inset-0 z-20 flex flex-col justify-between p-6 sm:p-10">
          {/* Top-left lighting switch preview */}
          <div className="flex items-start justify-between gap-4">
            <div className="pointer-events-auto inline-flex items-center gap-1 rounded-xl border border-white/20 bg-[#12111d]/80 p-1 shadow-lg">
              {LIGHTING_ORDER.map((mode) => {
                const active = lightingMode === mode;
                const Icon =
                  mode === 'dusk' ? Sunrise : mode === 'day' ? Sun : Moon;
                return (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setLightingMode(mode)}
                    className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-bold transition-colors cursor-pointer ${
                      active
                        ? 'bg-orange-500 text-white'
                        : 'text-white/80 hover:bg-white/10 hover:text-white'
                    }`}
                    aria-pressed={active}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{LIGHTING_LABELS[mode]}</span>
                  </button>
                );
              })}
            </div>
            <span
              data-testid="version-badge"
              className="font-speed tabular-nums rounded border border-white/15 bg-black/50 px-1.5 py-0.5 text-[10px] font-semibold tracking-wider text-white/80"
            >
              v1.1.1 · {telemetry.fps} FPS
            </span>
          </div>

          {/* Center-left Title Lockup & Primary Actions */}
          <div className="flex flex-col items-start gap-5 pb-4 sm:pb-6">
            <div className="title-emblem-shadow flex flex-col items-start">
              <svg
                viewBox="0 0 360 76"
                className="h-[62px] w-auto sm:h-[82px]"
                aria-label="重慶狂飆 Chongqing Rush"
                role="img"
              >
                <defs>
                  <filter id="cqShadow" x="-10%" y="-10%" width="120%" height="120%">
                    <feDropShadow dx="0" dy="4" stdDeviation="4" floodColor="#000" floodOpacity="0.65" />
                  </filter>
                </defs>
                <polygon points="4,12 22,12 10,64 0,64" fill="#ff5733" />
                <polygon points="28,12 38,12 26,64 16,64" fill="#f5b041" />
                <text
                  x="48"
                  y="49"
                  fill="#ffffff"
                  fontSize="44"
                  fontWeight="900"
                  letterSpacing="4"
                  filter="url(#cqShadow)"
                  style={{ fontFamily: "'Noto Sans TC', sans-serif" }}
                >
                  重慶狂飆
                </text>
                <text
                  x="50"
                  y="69"
                  fill="#78e8ff"
                  fontSize="14"
                  fontWeight="700"
                  letterSpacing="6"
                  style={{ fontFamily: "'Chakra Petch', sans-serif" }}
                >
                  CHONGQING RUSH
                </text>
              </svg>

              <div className="hud-text-shadow mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm font-medium text-white/90">
                <span className="font-speed">
                  已載入 {mapData.roads.length} 條道路
                </span>
                <span aria-hidden="true" className="text-white/50">
                  ·
                </span>
                <span className="font-speed">
                  {mapData.buildings.length} 棟建築
                </span>
                {mapData.water.length > 0 && (
                  <>
                    <span aria-hidden="true" className="text-white/50">
                      ·
                    </span>
                    <span className="font-speed">
                      {mapData.water.length} 水域
                    </span>
                  </>
                )}
                {mapData.pois.length > 0 ? (
                  <>
                    <span aria-hidden="true" className="text-white/50">
                      ·
                    </span>
                    <span className="font-speed">
                      {mapData.pois.length} 地標
                    </span>
                  </>
                ) : (
                  <>
                    <span aria-hidden="true" className="text-white/50">
                      ·
                    </span>
                    <span className="font-speed">
                      {mapData.signals.length} 座紅綠燈
                    </span>
                  </>
                )}
              </div>
            </div>

            {importError && (
              <div className="pointer-events-auto rounded-lg border border-red-400/40 bg-[#2b1418]/90 px-3 py-2 text-xs text-red-200">
                {importError}
              </div>
            )}

            <div className="pointer-events-auto flex flex-wrap items-center gap-3">
              <button
                type="button"
                data-start="true"
                onClick={handleStart}
                className="rounded-xl bg-[#f0542c] px-9 py-3.5 text-lg font-black tracking-wide text-white shadow-xl transition-transform duration-150 hover:scale-[1.03] hover:bg-[#ff663d] active:scale-[0.98] cursor-pointer"
              >
                開始駕駛
              </button>
              <button
                type="button"
                onClick={handleOpenImport}
                className="inline-flex items-center gap-2 rounded-xl border border-white/25 bg-[#12111d]/82 px-4 py-3.5 text-sm font-bold text-white transition-colors hover:bg-[#241f36] cursor-pointer"
              >
                <FileUp className="h-4 w-4 text-orange-300" />
                <span>匯入 map_data.json</span>
              </button>
            </div>
          </div>

          {/* Flat borderless bottom control hint line */}
          <div className="hud-text-shadow flex flex-wrap items-center gap-x-2 text-xs font-medium text-white/85">
            <span>WASD / 方向鍵駕駛</span>
            <span aria-hidden="true" className="text-white/50">·</span>
            <span>Space 甩尾</span>
            <span aria-hidden="true" className="text-white/50">·</span>
            <span>Shift 氮氣</span>
            <span aria-hidden="true" className="text-white/50">·</span>
            <span>V 換車</span>
            <span aria-hidden="true" className="text-white/50">·</span>
            <span>H 喇叭</span>
            <span aria-hidden="true" className="text-white/50">·</span>
            <span>C 視角</span>
            <span aria-hidden="true" className="text-white/50">·</span>
            <span>R 重設</span>
          </div>
        </div>
      )}

      {/* Active Playing HUD (minimal perimeter clusters, >=85% clear center) */}
      {phase === 'playing' && mapData && !webglError && (
        <div className="pointer-events-none fixed inset-0 z-10">
          {/* Top-Center (desktop) / Top-Left (mobile) Street Name + v1.1.1 badge */}
          <div
            className="fixed left-3 top-3 z-20 flex max-w-[52vw] items-center gap-1.5 sm:left-1/2 sm:top-4 sm:max-w-none sm:-translate-x-1/2"
          >
            <div
              className={`flex items-center gap-2 rounded-xl border px-3 py-1.5 shadow-lg sm:px-5 sm:py-2 ${hudPanelStyle}`}
            >
              <span
                className="max-w-[30vw] truncate text-sm font-bold tracking-wide sm:max-w-[300px] sm:text-base"
                data-testid="street-name"
              >
                {telemetry.roadName}
              </span>
              {telemetry.onBridge && (
                <span className="whitespace-nowrap text-[11px] font-bold text-amber-400">
                  高架
                </span>
              )}
              {telemetry.nearBoundary && (
                <span
                  data-testid="boundary-notice"
                  className="whitespace-nowrap text-[11px] font-bold text-red-400"
                >
                  已達邊界
                </span>
              )}
            </div>
            <span
              data-testid="version-badge"
              className={`font-speed tabular-nums shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-semibold tracking-wider shadow ${
                isDay
                  ? 'border-slate-900/18 bg-white/84 text-slate-800'
                  : 'border-white/18 bg-[#12111d]/84 text-white/85'
              }`}
            >
              v1.1.1 · {telemetry.fps} FPS
            </span>
          </div>

          {/* Upper-center map outer boundary lock prompt (±1480m) */}
          {telemetry.nearBoundary && (
            <div
              data-testid="boundary-banner"
              className="pointer-events-none fixed left-1/2 top-16 z-30 -translate-x-1/2 rounded-lg border border-red-400/50 bg-[#1a0d12]/88 px-3.5 py-1.5 text-xs font-bold tracking-wide text-red-200 shadow-lg sm:top-[4.5rem] sm:text-sm"
            >
              已達地圖邊界（請倒車或按 R 折返）
            </div>
          )}

          {/* Top-Left (when touch controls visible) or Bottom-Left (desktop): MiniMap + subtle teleport hint */}
          <div
            className={`pointer-events-auto fixed z-20 flex flex-col gap-1 ${
              showTouchControls
                ? 'left-3 top-14 sm:left-5 sm:top-16'
                : 'bottom-4 left-4 sm:bottom-6 sm:left-6'
            }`}
          >
            <div
              data-testid="teleport-hint"
              className={`hud-text-shadow flex flex-wrap items-center gap-1 text-[10px] font-medium ${
                isDay ? 'text-slate-800/85' : 'text-white/75'
              }`}
            >
              <button
                type="button"
                tabIndex={-1}
                onClick={(e) => {
                  e.currentTarget.blur();
                  handleTeleport(1);
                }}
                className="cursor-pointer rounded bg-black/40 px-1 py-0.5 text-white/90 hover:bg-black/60"
              >
                [1]千廝門
              </button>
              <button
                type="button"
                tabIndex={-1}
                onClick={(e) => {
                  e.currentTarget.blur();
                  handleTeleport(2);
                }}
                className="cursor-pointer rounded bg-black/40 px-1 py-0.5 text-white/90 hover:bg-black/60"
              >
                [2]黃花園
              </button>
              <button
                type="button"
                tabIndex={-1}
                onClick={(e) => {
                  e.currentTarget.blur();
                  handleTeleport(3);
                }}
                className="cursor-pointer rounded bg-black/40 px-1 py-0.5 text-white/90 hover:bg-black/60"
              >
                [3]長江岸
              </button>
              <button
                type="button"
                tabIndex={-1}
                onClick={(e) => {
                  e.currentTarget.blur();
                  handleTeleport(4);
                }}
                className="cursor-pointer rounded bg-black/40 px-1 py-0.5 text-white/90 hover:bg-black/60"
              >
                [4]信義匝道
              </button>
              <button
                type="button"
                tabIndex={-1}
                onClick={(e) => {
                  e.currentTarget.blur();
                  handleTeleport(5);
                }}
                className="cursor-pointer rounded bg-black/40 px-1 py-0.5 text-white/90 hover:bg-black/60"
              >
                [5]隧道口
              </button>
              <button
                type="button"
                tabIndex={-1}
                onClick={(e) => {
                  e.currentTarget.blur();
                  handleToggleBridgeInspect();
                }}
                aria-pressed={bridgeInspectView}
                title="江面低角度側面觀察視角 ([6] 或 C 切回)"
                className={`cursor-pointer rounded px-1 py-0.5 transition-colors ${
                  bridgeInspectView
                    ? 'bg-orange-500/90 text-white'
                    : 'bg-black/40 text-white/90 hover:bg-black/60'
                }`}
              >
                [6]橋側
              </button>
              <button
                type="button"
                tabIndex={-1}
                onClick={(e) => {
                  e.currentTarget.blur();
                  handleTeleport(7);
                }}
                className="cursor-pointer rounded bg-black/40 px-1 py-0.5 text-white/90 hover:bg-black/60"
              >
                [7]解放碑
              </button>
            </div>
            <MiniMap
              mapData={mapData}
              playerPoseRef={playerPoseRef}
              lightingMode={lightingMode}
            />
          </div>

          {/* Top-Right: Utility Actions + 3-mode Lighting Switcher */}
          <div className="pointer-events-auto fixed right-3 top-3 z-20 flex flex-col items-end gap-1.5 sm:right-5 sm:top-4 sm:gap-2">
            <div className="flex items-center gap-1.5">
              {/* Vehicle Switch (Desktop row; on touch mobile it lives above steering) */}
              <button
                type="button"
                tabIndex={-1}
                onClick={(e) => {
                  e.currentTarget.blur();
                  handleToggleVehicle();
                }}
                aria-label={`切換載具（目前：${VEHICLE_LABELS[vehicleType]}）`}
                title="切換載具：跑車 / 機車 (V)"
                className={`hidden h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 text-xs font-bold shadow-md transition-colors cursor-pointer sm:inline-flex sm:h-10 sm:px-3 ${
                  vehicleType === 'scooter'
                    ? 'border-cyan-400/70 bg-cyan-500/20 text-cyan-200'
                    : hudBtnIdle
                }`}
              >
                {vehicleType === 'car' ? (
                  <Car className="h-4 w-4" />
                ) : (
                  <Bike className="h-4 w-4" />
                )}
                <span>{VEHICLE_LABELS[vehicleType]}</span>
              </button>

              {/* Horn Button (Desktop row) */}
              <button
                type="button"
                tabIndex={-1}
                onClick={(e) => {
                  e.currentTarget.blur();
                  handleHorn();
                }}
                aria-label="喇叭"
                title="喇叭 (H)"
                className={`hidden h-9 w-9 items-center justify-center rounded-lg border shadow-md transition-colors cursor-pointer sm:inline-flex sm:h-10 sm:w-10 ${hudBtnIdle}`}
              >
                <Megaphone className="h-4 w-4" />
              </button>

              {/* Mute Toggle */}
              <button
                type="button"
                tabIndex={-1}
                onClick={(e) => {
                  e.currentTarget.blur();
                  setIsMuted((m) => !m);
                }}
                aria-label={isMuted ? '開啟音效' : '靜音'}
                aria-pressed={isMuted}
                title={isMuted ? '開啟音效' : '靜音'}
                className={`inline-flex h-9 w-9 items-center justify-center rounded-lg border shadow-md transition-colors cursor-pointer sm:h-10 sm:w-10 ${
                  isMuted ? 'border-amber-400/60 bg-amber-500/20 text-amber-300' : hudBtnIdle
                }`}
              >
                {isMuted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
              </button>

              {/* Camera Switch */}
              <button
                type="button"
                tabIndex={-1}
                onClick={(e) => {
                  e.currentTarget.blur();
                  handleCycleCamera();
                }}
                aria-label={`切換視角 (${CAMERA_LABELS[cameraMode]})`}
                title="切換視角 (C)"
                className={`inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 text-xs font-bold shadow-md transition-colors cursor-pointer sm:h-10 sm:px-3 ${hudBtnIdle}`}
              >
                <Camera className="h-4 w-4" />
                <span className="hidden sm:inline">{CAMERA_LABELS[cameraMode]}</span>
              </button>

              {/* Reset Car */}
              <button
                type="button"
                tabIndex={-1}
                onClick={(e) => {
                  e.currentTarget.blur();
                  handleReset();
                }}
                aria-label="重設回最近道路"
                title="重設回道路 (R)"
                className={`inline-flex h-9 w-9 items-center justify-center rounded-lg border shadow-md transition-colors cursor-pointer sm:h-10 sm:w-10 ${hudBtnIdle}`}
              >
                <RotateCcw className="h-4 w-4" />
              </button>

              {/* Touch Controls Toggle */}
              <button
                type="button"
                tabIndex={-1}
                onClick={(e) => {
                  e.currentTarget.blur();
                  setShowTouchControls((v) => !v);
                }}
                aria-label={showTouchControls ? '隱藏觸控按鍵' : '顯示觸控按鍵'}
                aria-pressed={showTouchControls}
                title="觸控按鍵開關"
                className={`inline-flex h-9 w-9 items-center justify-center rounded-lg border shadow-md transition-colors cursor-pointer sm:h-10 sm:w-10 ${
                  showTouchControls
                    ? 'border-orange-400 bg-orange-500 text-white'
                    : hudBtnIdle
                }`}
              >
                <Gamepad2 className="h-4 w-4" />
              </button>
            </div>

            {/* 3-segment Lighting Mode Switcher */}
            <div
              className={`inline-flex items-center gap-0.5 rounded-lg border p-0.5 shadow-md ${hudPanelStyle}`}
            >
              {LIGHTING_ORDER.map((mode) => {
                const active = lightingMode === mode;
                const Icon =
                  mode === 'dusk' ? Sunrise : mode === 'day' ? Sun : Moon;
                return (
                  <button
                    key={mode}
                    type="button"
                    tabIndex={-1}
                    onClick={(e) => {
                      e.currentTarget.blur();
                      setLightingMode(mode);
                    }}
                    aria-label={`切換為${LIGHTING_LABELS[mode]}光影`}
                    aria-pressed={active}
                    className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2 py-1 text-[11px] font-bold transition-colors cursor-pointer ${
                      active
                        ? 'bg-orange-500 text-white'
                        : isDay
                        ? 'text-slate-700 hover:bg-slate-200/70'
                        : 'text-white/75 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    <Icon className="h-3 w-3" />
                    <span>{LIGHTING_LABELS[mode]}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Speedometer + Compact Nitro Bar */}
          <div
            className={`fixed z-20 ${
              showTouchControls
                ? 'right-3 top-[98px] sm:bottom-6 sm:left-1/2 sm:right-auto sm:top-auto sm:-translate-x-1/2'
                : 'bottom-4 right-4 sm:bottom-6 sm:right-6'
            }`}
          >
            <div
              className={`flex flex-col gap-1 rounded-xl border px-3 py-1.5 shadow-lg sm:gap-1.5 sm:px-5 sm:py-2.5 ${hudPanelStyle}`}
              data-testid="speedometer"
            >
              <div className="flex items-baseline gap-1.5">
                <span className="font-speed text-3xl font-bold leading-none tracking-tight sm:text-5xl">
                  {telemetry.speedKmh}
                </span>
                <div className="flex flex-col items-start">
                  <span className="font-display text-[11px] font-bold tracking-wider opacity-75">
                    km/h
                  </span>
                  <span
                    className={`text-[10px] font-bold leading-none ${
                      telemetry.isBoosting
                        ? 'text-cyan-400'
                        : telemetry.isDrifting
                        ? 'text-amber-400'
                        : telemetry.isReversing
                        ? 'text-red-400'
                        : 'opacity-60'
                    }`}
                  >
                    {telemetry.isBoosting
                      ? '氮氣'
                      : telemetry.isDrifting
                      ? '甩尾'
                      : telemetry.isReversing
                      ? '倒車'
                      : VEHICLE_LABELS[telemetry.vehicleType]}
                  </span>
                </div>
              </div>

              {/* Compact Nitro energy bar */}
              <div className="flex items-center gap-1.5">
                <span className="font-display text-[9px] font-bold tracking-widest text-cyan-400">
                  N2O
                </span>
                <div className="h-1.5 w-20 overflow-hidden rounded-full bg-white/15 sm:w-28">
                  <div
                    className={`h-full rounded-full transition-[width] duration-75 ${
                      telemetry.isBoosting ? 'bg-cyan-300' : 'bg-cyan-500'
                    }`}
                    style={{ width: `${Math.max(0, Math.min(100, telemetry.nitro))}%` }}
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Virtual Touch Controls for Mobile / Tablet */}
          {showTouchControls && (
            <TouchControls
              inputRef={touchInputRef}
              vehicleType={vehicleType}
              onToggleVehicle={handleToggleVehicle}
              onHorn={handleHorn}
            />
          )}
        </div>
      )}
    </div>
  );
}
