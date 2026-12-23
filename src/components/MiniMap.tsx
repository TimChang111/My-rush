import React, { useEffect, useRef } from 'react';
import { CityMapData, LightingMode } from '../types';

export interface PlayerPoseRef {
  x: number;
  z: number;
  yaw: number;
  speed: number;
}

interface MiniMapProps {
  mapData: CityMapData;
  playerPoseRef: React.MutableRefObject<PlayerPoseRef>;
  lightingMode: LightingMode;
  className?: string;
}

export const MiniMap: React.FC<MiniMapProps> = ({
  mapData,
  playerPoseRef,
  lightingMode,
  className = '',
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const bgCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const mapExtentRef = useRef<number>(mapData.halfSize);

  // Pre-render static road & building network onto an offscreen canvas once per map/theme change
  useEffect(() => {
    const texSize = 512;
    const off = document.createElement('canvas');
    off.width = texSize;
    off.height = texSize;
    const ctx = off.getContext('2d');
    if (!ctx) return;

    const half = mapData.halfSize;
    mapExtentRef.current = half;
    const toPx = (val: number) => ((val + half) / (half * 2)) * texSize;

    const isDay = lightingMode === 'day';
    const isNight = lightingMode === 'night';

    ctx.fillStyle = isDay
      ? '#dce4ec'
      : isNight
      ? '#0d101c'
      : '#1c1824';
    ctx.fillRect(0, 0, texSize, texSize);

    // Draw real Jialing & Yangtze rivers with island holes
    if (mapData.water && mapData.water.length > 0) {
      ctx.fillStyle = isDay
        ? '#7ec4dc'
        : isNight
        ? '#12294d'
        : '#2e3c5c';
      for (const w of mapData.water) {
        if (w.p.length < 3) continue;
        ctx.beginPath();
        ctx.moveTo(toPx(w.p[0][0]), toPx(w.p[0][1]));
        for (let i = 1; i < w.p.length; i++) {
          ctx.lineTo(toPx(w.p[i][0]), toPx(w.p[i][1]));
        }
        ctx.closePath();
        for (const hole of w.h) {
          if (hole.length < 3) continue;
          ctx.moveTo(toPx(hole[0][0]), toPx(hole[0][1]));
          for (let i = 1; i < hole.length; i++) {
            ctx.lineTo(toPx(hole[i][0]), toPx(hole[i][1]));
          }
          ctx.closePath();
        }
        ctx.fill('evenodd');
      }
    }

    // Draw park green zones lightly
    if (mapData.zones && mapData.zones.length > 0) {
      ctx.fillStyle = isDay
        ? 'rgba(110, 166, 98, 0.45)'
        : isNight
        ? 'rgba(30, 68, 48, 0.42)'
        : 'rgba(58, 92, 64, 0.4)';
      for (const z of mapData.zones) {
        if (z.k !== 'g' || z.p.length < 3) continue;
        ctx.beginPath();
        ctx.moveTo(toPx(z.p[0][0]), toPx(z.p[0][1]));
        for (let i = 1; i < z.p.length; i++) {
          ctx.lineTo(toPx(z.p[i][0]), toPx(z.p[i][1]));
        }
        ctx.closePath();
        ctx.fill();
      }
    }

    // Subtle buildings layer
    ctx.fillStyle = isDay
      ? 'rgba(130, 148, 168, 0.34)'
      : isNight
      ? 'rgba(56, 72, 118, 0.36)'
      : 'rgba(104, 88, 114, 0.34)';
    for (const b of mapData.buildings) {
      if (b.p.length < 3) continue;
      ctx.beginPath();
      ctx.moveTo(toPx(b.p[0][0]), toPx(b.p[0][1]));
      for (let i = 1; i < b.p.length; i++) {
        ctx.lineTo(toPx(b.p[i][0]), toPx(b.p[i][1]));
      }
      ctx.closePath();
      ctx.fill();
    }

    // Roads sorted lowest priority first so trunk arterials and bridges stand out
    const sortedRoads = [...mapData.roads].sort((a, b) => a.priority - b.priority);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (const road of sortedRoads) {
      ctx.beginPath();
      ctx.moveTo(toPx(road.p[0][0]), toPx(road.p[0][1]));
      for (let i = 1; i < road.p.length; i++) {
        ctx.lineTo(toPx(road.p[i][0]), toPx(road.p[i][1]));
      }
      const wScale = Math.max(1.2, (road.width / (half * 2)) * texSize * 1.45);
      ctx.lineWidth = wScale;
      if (road.isBridge) {
        ctx.strokeStyle = isDay ? '#d97706' : '#f59e0b';
      } else if (road.priority >= 5) {
        ctx.strokeStyle = isDay ? '#334155' : isNight ? '#5c72b8' : '#e2b484';
      } else if (road.priority >= 3) {
        ctx.strokeStyle = isDay ? '#64748b' : isNight ? '#3a4a78' : '#9c8f9e';
      } else {
        ctx.strokeStyle = isDay ? '#94a3b8' : 'rgba(130, 140, 170, 0.45)';
      }
      ctx.stroke();
    }

    // Signal dots
    ctx.fillStyle = isNight ? '#ff624a' : '#ef4444';
    for (const [sx, sz] of mapData.signals) {
      ctx.beginPath();
      ctx.arc(toPx(sx), toPx(sz), 2.1, 0, Math.PI * 2);
      ctx.fill();
    }

    bgCanvasRef.current = off;
  }, [mapData, lightingMode]);

  // Draw zoomed local radar window around player at ~20Hz via lightweight rAF
  useEffect(() => {
    let rafId = 0;
    let lastDraw = 0;

    const render = (now: number) => {
      rafId = requestAnimationFrame(render);
      if (now - lastDraw < 48) return; // ~20fps crisp radar without stressing mobile CPU
      lastDraw = now;

      const canvas = canvasRef.current;
      const bg = bgCanvasRef.current;
      if (!canvas || !bg) return;

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const w = canvas.width;
      const h = canvas.height;
      const half = mapExtentRef.current;
      const pose = playerPoseRef.current;

      // Show a zoomed ~900m radius around player (or clamped inside smaller maps)
      const viewRadius = Math.min(half, Math.max(380, half * 0.42));
      const bgSize = bg.width;
      const worldPerBgPx = (half * 2) / bgSize;

      const playerBgX = ((pose.x + half) / (half * 2)) * bgSize;
      const playerBgZ = ((pose.z + half) / (half * 2)) * bgSize;
      const srcRadius = viewRadius / worldPerBgPx;

      const isDay = lightingMode === 'day';
      ctx.clearRect(0, 0, w, h);

      ctx.save();
      ctx.beginPath();
      ctx.roundRect(0, 0, w, h, 10);
      ctx.clip();

      ctx.fillStyle = isDay ? '#dce4ec' : lightingMode === 'night' ? '#0d101c' : '#1c1824';
      ctx.fillRect(0, 0, w, h);

      ctx.drawImage(
        bg,
        playerBgX - srcRadius,
        playerBgZ - srcRadius,
        srcRadius * 2,
        srcRadius * 2,
        0,
        0,
        w,
        h
      );

      // Subtle radar center crosshairs
      ctx.strokeStyle = isDay ? 'rgba(15,23,42,0.12)' : 'rgba(255,255,255,0.08)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(w / 2, 0);
      ctx.lineTo(w / 2, h);
      ctx.moveTo(0, h / 2);
      ctx.lineTo(w, h / 2);
      ctx.stroke();

      // Player heading cone + directional arrow (forward = (-sin(yaw), -cos(yaw)))
      const cx = w / 2;
      const cy = h / 2;
      // Angle on 2D screen canvas (0 = +X right, -PI/2 = -Z north/up)
      // At yaw=0, forward is (0, -1) -> angle = -PI/2. As yaw increases (+left), rotate CCW (-yaw).
      const canvasAngle = -Math.PI / 2 - pose.yaw;

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(canvasAngle);

      // Subtle headlight view cone
      ctx.fillStyle = 'rgba(255, 118, 66, 0.22)';
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, 28, -0.45, 0.45);
      ctx.closePath();
      ctx.fill();

      // Arrow pointing along +X local (which is rotated to canvasAngle)
      ctx.fillStyle = '#ff5733';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(9, 0);
      ctx.lineTo(-6, -5.5);
      ctx.lineTo(-3.2, 0);
      ctx.lineTo(-6, 5.5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      // North label "N"
      ctx.fillStyle = isDay ? 'rgba(15,23,42,0.7)' : 'rgba(255,255,255,0.75)';
      ctx.font = '700 10px "Chakra Petch", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('N', w / 2, 12);

      ctx.restore();
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [playerPoseRef, lightingMode]);

  const borderClass =
    lightingMode === 'day'
      ? 'border-slate-900/20 bg-white/85'
      : 'border-white/20 bg-[#14121d]/85';

  return (
    <div
      className={`w-fit self-start rounded-xl border p-1 shadow-lg ${borderClass} ${className}`}
      aria-label="小地圖"
    >
      <canvas
        ref={canvasRef}
        width={180}
        height={180}
        className="block h-[116px] w-[116px] rounded-lg sm:h-[148px] sm:w-[148px]"
      />
    </div>
  );
};
