import React, { useRef, useState } from 'react';
import { CarInput, VehicleType } from '../types';

interface TouchControlsProps {
  inputRef: React.MutableRefObject<CarInput>;
  vehicleType: VehicleType;
  onToggleVehicle: () => void;
  onHorn: () => void;
}

interface PadButtonProps {
  label: string;
  subLabel?: string;
  ariaLabel: string;
  onChange: (active: boolean) => void;
  className?: string;
  accent?: 'orange' | 'red' | 'amber' | 'cyan' | 'neutral';
  children?: React.ReactNode;
}

const PadButton: React.FC<PadButtonProps> = ({
  label,
  subLabel,
  ariaLabel,
  onChange,
  className = '',
  accent = 'neutral',
  children,
}) => {
  const [pressed, setPressed] = useState(false);
  const pointerIds = useRef<Set<number>>(new Set());

  const handleDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic PointerEvents from automation scripts may throw NotFoundError on capture
    }
    pointerIds.current.add(e.pointerId);
    setPressed(true);
    onChange(true);
  };

  const handleUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    try {
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore capture release errors for synthetic events
    }
    pointerIds.current.delete(e.pointerId);
    if (pointerIds.current.size === 0) {
      setPressed(false);
      onChange(false);
    }
  };

  const activeBg =
    accent === 'orange'
      ? 'bg-orange-500/88 border-orange-300/90 text-white'
      : accent === 'red'
      ? 'bg-red-500/88 border-red-300/90 text-white'
      : accent === 'amber'
      ? 'bg-amber-500/88 border-amber-200/90 text-slate-950'
      : accent === 'cyan'
      ? 'bg-cyan-400/90 border-cyan-100 text-slate-950'
      : 'bg-white/35 border-white/80 text-white';

  const idleBg =
    accent === 'orange'
      ? 'bg-[#1a1622]/72 border-orange-400/55 text-orange-100'
      : accent === 'red'
      ? 'bg-[#1a1622]/72 border-red-400/50 text-red-100'
      : accent === 'amber'
      ? 'bg-[#1a1622]/72 border-amber-300/55 text-amber-100'
      : accent === 'cyan'
      ? 'bg-[#0e1b26]/75 border-cyan-400/60 text-cyan-200'
      : 'bg-[#14121d]/68 border-white/35 text-white';

  return (
    <button
      type="button"
      tabIndex={-1}
      aria-label={ariaLabel}
      data-pressed={pressed ? '1' : '0'}
      onPointerDown={handleDown}
      onPointerUp={handleUp}
      onPointerLeave={handleUp}
      onPointerCancel={handleUp}
      onLostPointerCapture={handleUp}
      onContextMenu={(e) => e.preventDefault()}
      className={`touch-btn touch-none select-none flex flex-col items-center justify-center rounded-2xl border-2 shadow-lg transition-transform duration-75 active:scale-95 ${
        pressed ? `${activeBg} scale-95` : idleBg
      } ${className}`}
    >
      {children ?? (
        <>
          <span className="text-sm font-bold leading-none sm:text-base">{label}</span>
          {subLabel && (
            <span className="mt-0.5 text-[10px] font-medium opacity-80">{subLabel}</span>
          )}
        </>
      )}
    </button>
  );
};

interface ActionPadButtonProps {
  label: string;
  ariaLabel: string;
  onAction: () => void;
  className: string;
}

const ActionPadButton: React.FC<ActionPadButtonProps> = ({
  label,
  ariaLabel,
  onAction,
  className,
}) => {
  const [pressed, setPressed] = useState(false);
  const lastPointerFireRef = useRef(0);

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    lastPointerFireRef.current = performance.now();
    setPressed(true);
    e.currentTarget.blur();
    onAction();
  };

  const handlePointerEnd = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setPressed(false);
  };

  const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    // Skip duplicate click fired immediately after pointerdown on real devices
    if (performance.now() - lastPointerFireRef.current < 350) return;
    e.currentTarget.blur();
    onAction();
  };

  return (
    <button
      type="button"
      tabIndex={-1}
      aria-label={ariaLabel}
      data-pressed={pressed ? '1' : '0'}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerEnd}
      onPointerLeave={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
      onClick={handleClick}
      onContextMenu={(e) => e.preventDefault()}
      className={`touch-btn touch-none select-none h-9 rounded-xl border px-3 text-xs font-bold shadow-md transition-transform duration-75 active:scale-95 ${
        pressed ? 'scale-95 brightness-125' : ''
      } ${className}`}
    >
      {label}
    </button>
  );
};

export const TouchControls: React.FC<TouchControlsProps> = ({
  inputRef,
  vehicleType,
  onToggleVehicle,
  onHorn,
}) => {
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-20 flex items-end justify-between px-3.5 pb-4 sm:px-6 sm:pb-6">
      {/* Left side: quick Switch/Horn pill row above Steering */}
      <div className="pointer-events-auto flex flex-col items-start gap-2">
        <div className="flex items-center gap-2">
          <ActionPadButton
            label={vehicleType === 'car' ? '切機車' : '切跑車'}
            ariaLabel="切換載具（跑車／機車）"
            onAction={onToggleVehicle}
            className="border-white/30 bg-[#14121d]/76 text-white"
          />
          <ActionPadButton
            label="喇叭"
            ariaLabel="按喇叭"
            onAction={onHorn}
            className="border-amber-300/45 bg-[#14121d]/76 text-amber-200"
          />
        </div>

        <div className="flex items-center gap-2.5 sm:gap-3">
          <PadButton
            label=""
            ariaLabel="向左轉"
            onChange={(active) => {
              inputRef.current.left = active;
            }}
            className="h-14 w-14 sm:h-[72px] sm:w-[72px]"
          >
            <svg viewBox="0 0 24 24" className="h-7 w-7" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
              <path d="M15 18l-6-6 6-6" />
            </svg>
          </PadButton>
          <PadButton
            label=""
            ariaLabel="向右轉"
            onChange={(active) => {
              inputRef.current.right = active;
            }}
            className="h-14 w-14 sm:h-[72px] sm:w-[72px]"
          >
            <svg viewBox="0 0 24 24" className="h-7 w-7" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
              <path d="M9 18l6-6-6-6" />
            </svg>
          </PadButton>
        </div>
      </div>

      {/* Right side: compact Nitro above Drift/Brake/Throttle */}
      <div className="pointer-events-auto flex flex-col items-end gap-2">
        <PadButton
          label="氮氣"
          ariaLabel="氮氣加速"
          accent="cyan"
          onChange={(active) => {
            inputRef.current.boost = active;
          }}
          className="h-9 px-4 sm:h-10 sm:px-5"
        />

        <div className="flex items-end gap-2 sm:gap-3">
          <PadButton
            label="甩尾"
            ariaLabel="手煞車甩尾"
            accent="amber"
            onChange={(active) => {
              inputRef.current.drift = active;
            }}
            className="h-13 w-12 sm:h-16 sm:w-16"
          />
          <PadButton
            label="煞車"
            subLabel="倒車"
            ariaLabel="煞車或倒車"
            accent="red"
            onChange={(active) => {
              inputRef.current.brake = active;
            }}
            className="h-14 w-13 sm:h-[72px] sm:w-16"
          />
          <PadButton
            label="油門"
            ariaLabel="加速油門"
            accent="orange"
            onChange={(active) => {
              inputRef.current.throttle = active;
            }}
            className="h-18 w-14 sm:h-24 sm:w-[76px]"
          />
        </div>
      </div>
    </div>
  );
};
