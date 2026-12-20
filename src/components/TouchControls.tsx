import React, { useRef, useState } from 'react';
import { CarInput } from '../types';

interface TouchControlsProps {
  inputRef: React.MutableRefObject<CarInput>;
}

interface PadButtonProps {
  label: string;
  subLabel?: string;
  ariaLabel: string;
  onChange: (active: boolean) => void;
  className?: string;
  accent?: 'orange' | 'red' | 'amber' | 'neutral';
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
    e.currentTarget.setPointerCapture(e.pointerId);
    pointerIds.current.add(e.pointerId);
    setPressed(true);
    onChange(true);
  };

  const handleUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    pointerIds.current.delete(e.pointerId);
    if (pointerIds.current.size === 0) {
      setPressed(false);
      onChange(false);
    }
  };

  const activeBg =
    accent === 'orange'
      ? 'bg-orange-500/85 border-orange-300/90 text-white'
      : accent === 'red'
      ? 'bg-red-500/85 border-red-300/90 text-white'
      : accent === 'amber'
      ? 'bg-amber-500/85 border-amber-200/90 text-slate-950'
      : 'bg-white/35 border-white/80 text-white';

  const idleBg =
    accent === 'orange'
      ? 'bg-[#1a1622]/72 border-orange-400/55 text-orange-100'
      : accent === 'red'
      ? 'bg-[#1a1622]/72 border-red-400/50 text-red-100'
      : accent === 'amber'
      ? 'bg-[#1a1622]/72 border-amber-300/55 text-amber-100'
      : 'bg-[#14121d]/68 border-white/35 text-white';

  return (
    <button
      type="button"
      tabIndex={-1}
      aria-label={ariaLabel}
      onPointerDown={handleDown}
      onPointerUp={handleUp}
      onPointerCancel={handleUp}
      onLostPointerCapture={handleUp}
      onContextMenu={(e) => e.preventDefault()}
      className={`touch-btn flex flex-col items-center justify-center rounded-2xl border-2 shadow-lg transition-transform duration-75 active:scale-95 ${
        pressed ? `${activeBg} scale-95` : idleBg
      } ${className}`}
    >
      {children ?? (
        <>
          <span className="text-base font-bold leading-none">{label}</span>
          {subLabel && (
            <span className="mt-0.5 text-[10px] font-medium opacity-80">{subLabel}</span>
          )}
        </>
      )}
    </button>
  );
};

export const TouchControls: React.FC<TouchControlsProps> = ({ inputRef }) => {
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-20 flex items-end justify-between px-4 pb-5 sm:px-6 sm:pb-6">
      {/* Left side: Steering */}
      <div className="pointer-events-auto flex items-center gap-3">
        <PadButton
          label=""
          ariaLabel="向左轉"
          onChange={(active) => {
            inputRef.current.left = active;
          }}
          className="h-16 w-16 sm:h-[72px] sm:w-[72px]"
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
          className="h-16 w-16 sm:h-[72px] sm:w-[72px]"
        >
          <svg viewBox="0 0 24 24" className="h-7 w-7" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
            <path d="M9 18l6-6-6-6" />
          </svg>
        </PadButton>
      </div>

      {/* Right side: Drift, Brake/Reverse, Throttle */}
      <div className="pointer-events-auto flex items-end gap-2.5 sm:gap-3">
        <PadButton
          label="甩尾"
          ariaLabel="手煞車甩尾"
          accent="amber"
          onChange={(active) => {
            inputRef.current.drift = active;
          }}
          className="h-14 w-14 sm:h-16 sm:w-16"
        />
        <PadButton
          label="煞車"
          subLabel="倒車"
          ariaLabel="煞車或倒車"
          accent="red"
          onChange={(active) => {
            inputRef.current.brake = active;
          }}
          className="h-16 w-14 sm:h-[72px] sm:w-16"
        />
        <PadButton
          label="油門"
          ariaLabel="加速油門"
          accent="orange"
          onChange={(active) => {
            inputRef.current.throttle = active;
          }}
          className="h-20 w-16 sm:h-24 sm:w-[76px]"
        />
      </div>
    </div>
  );
};
