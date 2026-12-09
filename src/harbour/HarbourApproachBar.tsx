import { Anchor, Building2, ChevronDown, ChevronUp, Eye, EyeOff, Radio } from 'lucide-react';
import type { HarbourRuntimeState, MooringLineId } from './types';

export interface HarbourApproachBarProps {
  harbour: HarbourRuntimeState;
  onHailVhf: () => void;
  onMakeFastAll: () => void;
  onToggleSingleLine: (lineId: MooringLineId) => void;
  onCastOff: () => void;
  onToggle3DReticle: () => void;
  onToggleMinimize: () => void;
  onOpenHarbourOffice: (viaDinghy: boolean) => void;
}

function lineBarColor(band: HarbourRuntimeState['lines'][number]['band']): string {
  if (band === 'parted') return 'bg-rose-600';
  if (band === 'red') return 'bg-red-500';
  if (band === 'amber') return 'bg-amber-400';
  if (band === 'working') return 'bg-emerald-400';
  return 'bg-sky-400/60';
}

function signalDotClass(light: HarbourRuntimeState['signalLight']): string {
  if (light === 'green') return 'bg-emerald-400';
  if (light === 'red') return 'bg-red-500';
  return 'bg-amber-400';
}

export function HarbourApproachBar({
  harbour,
  onHailVhf,
  onMakeFastAll,
  onToggleSingleLine,
  onCastOff,
  onToggle3DReticle,
  onToggleMinimize,
  onOpenHarbourOffice,
}: HarbourApproachBarProps) {
  if (!harbour.enabled || !harbour.activePortId) return null;

  const isMoored = harbour.phase === 'moored';
  const align = harbour.alignment;
  const latPx = align ? Math.max(-24, Math.min(24, align.lateralOffsetM * 3.5)) : 0;
  const gapPx = align ? Math.max(-24, Math.min(24, align.sternGapM * 3.0)) : 0;

  if (harbour.hudMinimized) {
    return (
      <div className="pointer-events-auto mb-1.5 flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-950/92 border border-slate-700/80 text-xs text-slate-100 shadow-lg">
        <span className={`w-2 h-2 rounded-full ${signalDotClass(harbour.signalLight)}`} />
        <span className="font-semibold">{harbour.activePortName}</span>
        <span className="text-slate-400">·</span>
        <span className="text-slate-300 font-mono-tabular">
          {isMoored ? 'Moored' : harbour.vhfCleared ? 'Berth Cleared' : 'VHF Standby'}
        </span>
        <button
          type="button"
          onClick={onToggleMinimize}
          aria-label="Expand Harbour Docking Bar"
          className="ml-1 p-1 rounded hover:bg-slate-800 text-slate-300 cursor-pointer"
        >
          <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      </div>
    );
  }

  return (
    <div
      data-testid="harbour-approach-bar"
      className="pointer-events-auto mb-2 w-full max-w-2xl bg-slate-950/94 border border-slate-700/85 rounded-xl px-3 py-2 shadow-2xl text-slate-100"
    >
      {/* Top header row: Port, assigned berth, crosswind, actions */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800/90">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`w-2.5 h-2.5 rounded-full shrink-0 ${signalDotClass(harbour.signalLight)}`}
            aria-label={`Pier light ${harbour.signalLight}`}
          />
          <span className="text-xs font-semibold text-white truncate">
            {harbour.activePortName}
          </span>
          <span className="text-slate-500 text-xs" aria-hidden="true">·</span>
          <span className="text-xs text-sky-300 truncate">
            {harbour.assignedBerthLabel ?? 'Outer Approach · VHF Ch 16'}
          </span>
          <span className="text-slate-500 text-xs hidden sm:inline" aria-hidden="true">·</span>
          <span className="text-xs text-amber-300 font-mono-tabular hidden sm:inline">
            {harbour.crosswindLabel}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {!harbour.vhfCleared && (
            <button
              type="button"
              onClick={onHailVhf}
              className="px-3 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Radio className="w-3.5 h-3.5" aria-hidden="true" />
              Hail VHF Quay
            </button>
          )}

          {harbour.vhfCleared && !isMoored && (
            <>
              <button
                type="button"
                onClick={onToggle3DReticle}
                title="Toggle 3D Berth Guides (Full Sim Eye Test)"
                className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-xs text-slate-200 flex items-center gap-1 cursor-pointer"
              >
                {harbour.show3DReticle ? (
                  <Eye className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
                ) : (
                  <EyeOff className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                )}
                <span className="hidden sm:inline">3D Guide</span>
              </button>
              <button
                type="button"
                onClick={onMakeFastAll}
                className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-semibold cursor-pointer"
              >
                Make Fast Lines
              </button>
            </>
          )}

          {isMoored && (
            <>
              <button
                type="button"
                onClick={() => onOpenHarbourOffice(false)}
                className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Building2 className="w-3.5 h-3.5" aria-hidden="true" />
                Harbour Office
              </button>
              <button
                type="button"
                onClick={onCastOff}
                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-xs font-medium text-slate-100 cursor-pointer"
              >
                Cast Off Lines
              </button>
            </>
          )}

          {harbour.dinghy.eligible && !isMoored && (
            <button
              type="button"
              onClick={() => onOpenHarbourOffice(true)}
              className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Anchor className="w-3.5 h-3.5" aria-hidden="true" />
              Go Ashore (Dinghy)
            </button>
          )}

          <button
            type="button"
            onClick={onToggleMinimize}
            aria-label="Minimize Harbour Docking Bar"
            className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-slate-100 cursor-pointer"
          >
            <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Approach Reticle + Line Tension Telemetry */}
      {harbour.vhfCleared && align && (
        <div className="pt-2 grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
          {/* Spaceship-style alignment reticle + closing rate */}
          <div className="md:col-span-5 flex items-center gap-3">
            <svg
              viewBox="-32 -32 64 64"
              className="w-14 h-14 shrink-0 bg-slate-900 border border-slate-700 rounded-lg"
              aria-label="Berth Alignment Reticle"
            >
              <rect
                x="-12"
                y="-14"
                width="24"
                height="28"
                rx="2"
                fill="none"
                stroke={align.inCaptureBox ? '#10b981' : '#38bdf8'}
                strokeWidth="1.4"
                strokeDasharray="3 2"
              />
              <line x1="-28" y1="0" x2="28" y2="0" stroke="#334155" strokeWidth="1" />
              <line x1="0" y1="-28" x2="0" y2="28" stroke="#334155" strokeWidth="1" />
              <g transform={`translate(${latPx.toFixed(1)}, ${gapPx.toFixed(1)}) rotate(${Math.round(align.yawErrorDeg)})`}>
                <polygon
                  points="0,-9 6,7 0,4 -6,7"
                  fill={align.inCaptureBox ? '#34d399' : '#f8fafc'}
                  stroke="#0f172a"
                  strokeWidth="1"
                />
              </g>
            </svg>

            <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-[11px] font-mono-tabular">
              <div>
                <span className="text-slate-400">DIST </span>
                <span className="text-slate-100">{Math.round(align.distanceToBerthM)}m</span>
              </div>
              <div>
                <span className="text-slate-400">CLOSING </span>
                <span
                  className={
                    Math.abs(align.closingSpeedKts) > 1.6 ? 'text-amber-300' : 'text-emerald-300'
                  }
                >
                  {align.closingSpeedKts.toFixed(1)} kt
                </span>
              </div>
              <div>
                <span className="text-slate-400">LAT </span>
                <span className="text-slate-100">
                  {align.lateralOffsetM >= 0 ? '+' : ''}
                  {align.lateralOffsetM.toFixed(1)}m
                </span>
              </div>
              <div>
                <span className="text-slate-400">YAW </span>
                <span className="text-slate-100">
                  {align.yawErrorDeg >= 0 ? '+' : ''}
                  {Math.round(align.yawErrorDeg)}°
                </span>
              </div>
            </div>
          </div>

          {/* 4 Pre-rigged mooring lines with live tension telemetry */}
          <div className="md:col-span-7 grid grid-cols-2 sm:grid-cols-4 gap-1.5">
            {harbour.lines.map((line) => (
              <button
                key={line.id}
                type="button"
                onClick={() => onToggleSingleLine(line.id)}
                className={`text-left px-2 py-1.5 rounded-lg border text-[11px] cursor-pointer transition-colors ${
                  line.secured
                    ? 'bg-slate-900 border-slate-600'
                    : 'bg-slate-900/50 border-slate-800 hover:border-slate-600'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="font-medium text-slate-200 truncate">{line.label}</span>
                  <span className="font-mono-tabular text-[10px] text-slate-400">
                    {line.parted ? 'PARTED' : line.secured ? `${Math.round(line.tensionRatio * 100)}%` : 'Ready'}
                  </span>
                </div>
                <div className="mt-1 h-1.5 w-full rounded bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full transition-all ${lineBarColor(line.band)}`}
                    style={{
                      width: `${line.secured ? Math.max(12, Math.round(line.tensionRatio * 100)) : 0}%`,
                    }}
                  />
                </div>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
