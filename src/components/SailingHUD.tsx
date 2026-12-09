import { useState } from 'react';
import {
  Anchor,
  ChevronDown,
  ChevronUp,
  Compass,
  Eye,
  Map,
  Pause,
  Power,
  Radio,
  Settings,
  Sun,
  Tablet,
  Volume2,
  VolumeX,
  Wind,
  Wrench,
  Zap,
} from 'lucide-react';
import type {
  AutopilotMode,
  CabinStation,
  CameraViewMode,
  ExteriorModelId,
  ReefLevel,
  SimulationState,
} from '../types/sailing';
import type { OceanFrameStats, OceanQualityPreference } from '../sim/oceanConfig';
import { BOAT_SPECS, EXTERIOR_MODEL_ORDER, EXTERIOR_MODELS } from '../sim/boats';
import { buildNmeaSentences } from '../sim/nmea';
import { getOptimalSheetPct, getRealismProfile } from '../sim/physics';
import { formatRelativeWindAngle, toMarineInstrumentData } from '../sim/instrumentData';
import { SailingInstrumentPanel } from './SailingInstrumentPanel';
import { SailingLessonCard } from './SailingLessonCard';
import { HarbourApproachBar } from '../harbour/HarbourApproachBar';
import type { HarbourHudAction } from '../harbour/hudBridge';

export type DockTab = 'helm' | 'weather' | 'cabin' | 'anchor';

interface SailingHUDProps {
  sim: SimulationState;
  cameraMode: CameraViewMode;
  cabinStation: CabinStation;
  muted: boolean;
  dockCollapsed: boolean;
  touchPadEnabled: boolean;
  hoverTooltip: { label: string; x: number; y: number } | null;
  oceanStats: OceanFrameStats;
  oceanPreference: OceanQualityPreference;
  showFrameTime: boolean;
  onSetOceanPreference: (pref: OceanQualityPreference) => void;
  onSetExteriorModel: (modelId: ExteriorModelId) => void;
  onToggleShowFrameTime: () => void;
  onToggleDock: () => void;
  onToggleTouchPad: () => void;
  onSetCameraMode: (mode: CameraViewMode) => void;
  onSelectCabinStation: (station: CabinStation) => void;
  onToggleMute: () => void;
  onPause: () => void;
  onOpenWorldChart: () => void;
  onOpenChandlery: () => void;
  onHoldSteer: (dir: -1 | 0 | 1) => void;
  onSteerStep: (deltaDeg: number) => void;
  onSetMainsheet: (pct: number) => void;
  onSetJibsheet: (pct: number) => void;
  onToggleMainsail: () => void;
  onToggleJib: () => void;
  onToggleStaysail: () => void;
  onSetReef: (level: ReefLevel) => void;
  onSetSimRealism: (val: number) => void;
  onSetAutopilot: (mode: AutopilotMode) => void;
  onSetTimeCompression: (speed: 1 | 10 | 60) => void;
  onSetManualWind: (patch: {
    trueWindSpeedKts?: number;
    trueWindDirDeg?: number;
    manualWindHold?: boolean;
  }) => void;
  onSleepWatch: (hours: number) => void;
  onTriggerSquallDemo: () => void;
  onToggleElectrical: (key: 'navLights' | 'cabinLights' | 'vhfRadio' | 'instruments' | 'fridgeOn' | 'bilgePump') => void;
  onToggleEngine: () => void;
  onSetEngineThrottle: (throttlePct: number) => void;
  onToggleAnchor: () => void;
  onSetRodeLength: (meters: number) => void;
  onCompletePassage: () => void;
  onHarbourAction?: (action: HarbourHudAction) => void;
}

export function SailingHUD({
  sim,
  cameraMode,
  cabinStation,
  muted,
  dockCollapsed,
  touchPadEnabled,
  hoverTooltip,
  oceanStats,
  oceanPreference,
  showFrameTime,
  onSetOceanPreference,
  onSetExteriorModel,
  onToggleShowFrameTime,
  onToggleDock,
  onToggleTouchPad,
  onSetCameraMode,
  onSelectCabinStation,
  onToggleMute,
  onPause,
  onOpenWorldChart,
  onOpenChandlery,
  onHoldSteer,
  onSteerStep,
  onSetMainsheet,
  onSetJibsheet,
  onToggleMainsail,
  onToggleJib,
  onToggleStaysail,
  onSetReef,
  onSetSimRealism,
  onSetAutopilot,
  onSetTimeCompression,
  onSetManualWind,
  onSleepWatch,
  onTriggerSquallDemo,
  onToggleElectrical,
  onToggleEngine,
  onSetEngineThrottle,
  onToggleAnchor,
  onSetRodeLength,
  onCompletePassage,
  onHarbourAction,
}: SailingHUDProps) {
  const [activeTab, setActiveTab] = useState<DockTab>('helm');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [instrumentsCollapsed, setInstrumentsCollapsed] = useState<boolean>(
    () => typeof window !== 'undefined' && window.innerWidth < 900,
  );
  const spec = BOAT_SPECS[sim.boatId];
  const instrumentData = toMarineInstrumentData(sim, spec.noGoAngleDeg);
  const distRemaining = Math.max(0, Math.round(sim.passage.totalDistanceNm - sim.passage.xNm));
  const optimalTrim = getOptimalSheetPct(Math.abs(sim.apparentWindAngleDeg));
  const batteryPct = Math.round((sim.electrical.batteryAh / Math.max(1, sim.electrical.batteryCapacityAh)) * 100);

  return (
    <div className="fixed inset-0 z-10 pointer-events-none flex flex-col justify-between p-3 md:p-4">
      <div className="flex flex-col gap-2 w-full shrink-0">
        {/* Top Row: Compact Telemetry Strip (Left) + Utility Controls (Right) */}
        <div className="flex flex-wrap xl:flex-nowrap items-start justify-between gap-2">
          {/* Top-Left Instrument Readout */}
          <div className="pointer-events-auto bg-slate-950/90 border border-slate-700/70 rounded-xl px-3 py-1.5 shadow-xl max-w-[660px] shrink">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <div>
              <div className="text-[10px] uppercase tracking-wider text-slate-400">Vessel</div>
              <div className="text-xs font-semibold text-slate-100 whitespace-nowrap">{spec.name}</div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-slate-400">Heading</div>
              <div className="font-mono-tabular text-base font-semibold text-slate-50">
                {String(Math.round(sim.headingDeg)).padStart(3, '0')}°
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-slate-400">STW / SOG</div>
              <div className="font-mono-tabular text-base font-semibold text-amber-400">
                {sim.electrical.instruments
                  ? `${sim.surgeVelMs < -0.15 ? 'REV ' : ''}${sim.boatSpeedKts.toFixed(1)} / ${(sim.sogKts ?? sim.boatSpeedKts).toFixed(1)} kt`
                  : '--'}
              </div>
            </div>
            {sim.engine?.running && (
              <div>
                <div className="text-[10px] uppercase tracking-wider text-emerald-400">
                  {spec.engine.type === 'outboard' ? 'Outboard' : 'Diesel'}
                </div>
                <div className="font-mono-tabular text-sm font-semibold text-emerald-300 whitespace-nowrap">
                  {sim.engine.rpm} RPM
                </div>
              </div>
            )}
            <div>
              <div className="text-[10px] uppercase tracking-wider text-slate-400">Wind (AWA / TWS)</div>
              <div className="font-mono-tabular text-sm font-medium text-sky-300">
                {sim.electrical.instruments
                  ? `${formatRelativeWindAngle(sim.apparentWindAngleDeg)} · ${Math.round(sim.weather.trueWindSpeedKts)} kt`
                  : '--'}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-slate-400">Depth</div>
              <div
                className={`font-mono-tabular text-sm font-medium ${
                  sim.passage.channelHazardWarning ? 'text-red-400' : 'text-slate-200'
                }`}
              >
                {sim.electrical.instruments ? `${sim.passage.depthM.toFixed(1)} m` : '--'}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-slate-400">To {sim.passage.toName.split('(')[0].trim()}</div>
              <div className="font-mono-tabular text-sm font-semibold text-emerald-400">
                {distRemaining} NM
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-slate-400">Barometer</div>
              <div
                className={`font-mono-tabular text-sm font-medium ${
                  sim.weather.phase === 'squall' || sim.weather.phase === 'barometer-falling'
                    ? 'text-red-400'
                    : 'text-slate-200'
                }`}
              >
                {Math.round(sim.weather.barometerHpa)} hPa
              </div>
            </div>
          </div>

          {sim.alertMessage && (
            <div className="mt-1.5 pt-1.5 border-t border-slate-800 text-xs text-amber-300 font-medium">
              {sim.alertMessage}
            </div>
          )}

          {showFrameTime && (
            <div
              data-testid="frame-time-readout"
              className="mt-1.5 pt-1 border-t border-slate-800/80 flex items-center justify-between gap-3 text-[11px] font-mono-tabular text-slate-300"
            >
              <span>
                Frame{' '}
                <strong className="text-slate-100">{oceanStats.avgFrameMs.toFixed(1)} ms</strong> ·{' '}
                <strong className={oceanStats.fps >= 45 ? 'text-emerald-400' : 'text-amber-300'}>
                  {oceanStats.fps} fps
                </strong>
              </span>
              <span className="text-sky-300">
                Ocean: {oceanStats.activeTier === 'ultra' ? 'Ultra Water (WebGL2)' : 'Standard'}{' '}
                <span className="text-slate-400">
                  (
                  {oceanPreference === 'auto'
                    ? oceanStats.benchmarkComplete
                      ? 'Auto'
                      : 'Testing…'
                    : 'Manual'}
                  )
                </span>
              </span>
            </div>
          )}
        </div>

        {/* Top-Right Camera & Utility Actions */}
        <div className="pointer-events-auto relative flex flex-wrap xl:flex-nowrap items-center justify-end gap-1.5 shrink-0">
          <div className="flex items-center bg-slate-950/90 border border-slate-700/70 rounded-lg p-1 gap-0.5">
            {(
              [
                { id: 'third-person', label: '3rd Person' },
                { id: 'first-person-helm', label: 'Helm' },
                { id: 'first-person-cabin', label: 'Cabin' },
                { id: 'free-fly', label: 'Free Cam' },
              ] as Array<{ id: CameraViewMode; label: string }>
            ).map((cam) => (
              <button
                key={cam.id}
                type="button"
                onClick={() => onSetCameraMode(cam.id)}
                className={`min-h-[38px] lg:min-h-[40px] px-2 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  cameraMode === cam.id
                    ? 'bg-amber-500 text-slate-950 font-semibold'
                    : 'text-slate-300 hover:text-white hover:bg-slate-800'
                }`}
              >
                <Eye className="w-3.5 h-3.5 inline mr-1" aria-hidden="true" />
                {cam.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onOpenWorldChart}
            className="min-h-[42px] px-2.5 py-1.5 rounded-lg bg-slate-950/90 hover:bg-slate-800 border border-slate-700/70 text-xs font-medium text-slate-100 whitespace-nowrap cursor-pointer"
          >
            <Map className="w-3.5 h-3.5 inline mr-1 text-amber-400" aria-hidden="true" />
            World Route
          </button>

          <button
            type="button"
            onClick={onOpenChandlery}
            className="min-h-[42px] px-2.5 py-1.5 rounded-lg bg-slate-950/90 hover:bg-slate-800 border border-slate-700/70 text-xs font-medium text-slate-100 whitespace-nowrap cursor-pointer"
          >
            <Wrench className="w-3.5 h-3.5 inline mr-1 text-amber-400" aria-hidden="true" />
            Chandlery
          </button>

          <button
            type="button"
            onClick={onToggleTouchPad}
            aria-pressed={touchPadEnabled}
            aria-label={touchPadEnabled ? 'Hide Touch Helm Pad' : 'Show Touch Helm Pad'}
            className={`min-h-[42px] px-2.5 py-1.5 rounded-lg border text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
              touchPadEnabled
                ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                : 'bg-slate-950/90 hover:bg-slate-800 border-slate-700/70 text-slate-300'
            }`}
          >
            <Tablet className="w-3.5 h-3.5 inline mr-1" aria-hidden="true" />
            Touch Helm
          </button>

          <button
            type="button"
            onClick={() => setSettingsOpen((prev) => !prev)}
            aria-expanded={settingsOpen}
            aria-label="Ocean & Display Settings"
            className={`min-h-[42px] min-w-[42px] flex items-center justify-center px-2.5 py-1.5 rounded-lg border text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
              settingsOpen
                ? 'bg-amber-500 text-slate-950 border-amber-400'
                : 'bg-slate-950/90 hover:bg-slate-800 border-slate-700/70 text-slate-200'
            }`}
          >
            <Settings className="w-4 h-4 mr-1" aria-hidden="true" />
            <span>Settings</span>
          </button>

          <button
            type="button"
            onClick={onToggleMute}
            aria-label={muted ? 'Unmute Audio' : 'Mute Audio'}
            className="min-h-[42px] min-w-[42px] flex items-center justify-center p-2 rounded-lg bg-slate-950/90 hover:bg-slate-800 border border-slate-700/70 text-slate-200 cursor-pointer"
          >
            {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={onPause}
            aria-label="Pause Simulation"
            className="min-h-[42px] min-w-[42px] flex items-center justify-center p-2 rounded-lg bg-slate-950/90 hover:bg-slate-800 border border-slate-700/70 text-slate-200 cursor-pointer"
          >
            <Pause className="w-4 h-4" />
          </button>

          {settingsOpen && (
            <div
              role="dialog"
              aria-label="Ocean Quality Settings"
              className="absolute right-0 top-full mt-2 z-40 w-80 bg-slate-950/95 border border-slate-700/80 rounded-xl p-3.5 shadow-2xl text-xs text-slate-200 space-y-3"
            >
              <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                <span className="font-semibold text-slate-100">Ocean Renderer Tier (WebGL2)</span>
                <button
                  type="button"
                  onClick={() => setSettingsOpen(false)}
                  className="text-slate-300 hover:text-white hover:bg-slate-800 px-2 py-0.5 rounded cursor-pointer"
                >
                  Close
                </button>
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: 'auto', label: 'Auto' },
                    { id: 'standard', label: 'Standard' },
                    { id: 'ultra', label: 'Ultra Water' },
                  ] as Array<{ id: OceanQualityPreference; label: string }>
                ).map((opt) => {
                  const disabled = opt.id === 'ultra' && !oceanStats.webgl2UltraSupported;
                  const active = oceanPreference === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={disabled}
                      onClick={() => onSetOceanPreference(opt.id)}
                      className={`py-2 px-2 rounded-lg border font-medium transition-colors cursor-pointer ${
                        active
                          ? 'bg-amber-500 text-slate-950 border-amber-400 font-semibold'
                          : disabled
                            ? 'bg-slate-900/50 border-slate-800 text-slate-600 cursor-not-allowed'
                            : 'bg-slate-900 hover:bg-slate-800 border-slate-700 text-slate-200'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              <div className="text-[11px] text-slate-400 leading-snug bg-slate-900/80 border border-slate-800 rounded-lg p-2">
                <div>
                  Active:{' '}
                  <strong className="text-sky-300">
                    {oceanStats.activeTier === 'ultra'
                      ? 'Ultra Water (JONSWAP FFT)'
                      : 'Standard Spectral Ocean'}
                  </strong>
                </div>
                <div className="mt-0.5">
                  {!oceanStats.webgl2UltraSupported
                    ? 'WebGL2 float render targets unavailable on this device.'
                    : oceanPreference === 'auto'
                      ? oceanStats.benchmarkComplete
                        ? `Auto-selected from startup frame-time test (${oceanStats.avgFrameMs.toFixed(1)} ms avg).`
                        : `Measuring startup frame time (${oceanStats.benchmarkSampleCount}/16)…`
                      : `Manual override active (${oceanStats.avgFrameMs.toFixed(1)} ms · ${oceanStats.fps} fps).`}
                </div>
              </div>

              <div className="pt-2 border-t border-slate-800 space-y-1.5">
                <div className="text-slate-300 font-semibold">3D Boat Exterior Model (4 Options)</div>
                <div className="grid grid-cols-2 gap-1.5">
                  {EXTERIOR_MODEL_ORDER.map((mId) => {
                    const m = EXTERIOR_MODELS[mId];
                    const active = sim.exteriorModelId === mId;
                    return (
                      <button
                        key={mId}
                        type="button"
                        onClick={() => onSetExteriorModel(mId)}
                        className={`py-1.5 px-2 rounded-lg border text-left transition-colors cursor-pointer ${
                          active
                            ? 'bg-sky-500/20 border-sky-400 text-slate-50 font-semibold'
                            : 'bg-slate-900 hover:bg-slate-800 border-slate-700 text-slate-300'
                        }`}
                      >
                        <div className="text-[11px] truncate">{m.shortLabel}</div>
                        <div className="text-[9px] text-slate-400 truncate">
                          {m.author} · {m.fileSizeMb.toFixed(1)} MB
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center justify-between pt-1 border-t border-slate-800">
                <span className="text-slate-300">On-Screen Frame-Time Readout</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={showFrameTime}
                  onClick={onToggleShowFrameTime}
                  className={`px-2.5 py-1 rounded-md border text-[11px] font-semibold cursor-pointer ${
                    showFrameTime
                      ? 'bg-emerald-950/70 border-emerald-500/70 text-emerald-300'
                      : 'bg-slate-900 border-slate-700 text-slate-400'
                  }`}
                >
                  {showFrameTime ? 'ON' : 'OFF'}
                </button>
              </div>
            </div>
          )}
        </div>
        </div>
      </div>

      {/* Right-side Floating Instrument Panel & Mode Hints (positioned independently so bottom dock never clips) */}
      <div className="fixed top-[66px] right-3 md:right-4 z-10 pointer-events-none flex flex-col items-end gap-1.5">
        {cameraMode === 'free-fly' && (
          <div
            data-testid="freecam-hint"
            className="pointer-events-auto hidden sm:flex items-center bg-slate-950/92 border border-amber-500/60 rounded-lg px-2.5 py-1 text-[11px] text-amber-200 shadow-lg whitespace-nowrap"
          >
            Free Cam: WASD/Arrows move · Drag look · Space/E up · C/Q down · Shift 4× · Wheel speed
          </div>
        )}
        {cameraMode === 'first-person-cabin' && (
          <div
            className="pointer-events-auto flex items-center gap-1 bg-slate-950/92 border border-slate-700/75 rounded-lg p-1 shadow-xl"
            role="group"
            aria-label="Cabin Walk Stations"
          >
            <span className="text-[10px] uppercase tracking-wider text-slate-400 px-1.5">
              Walk Cabin
            </span>
            {(
              [
                { id: 'companionway', label: 'Companionway' },
                { id: 'salon', label: 'Salon' },
                { id: 'nav-station', label: 'Nav Station' },
              ] as Array<{ id: CabinStation; label: string }>
            ).map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() => onSelectCabinStation(st.id)}
                className={`min-h-[34px] px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  cabinStation === st.id
                    ? 'bg-sky-500 text-slate-950 font-semibold'
                    : 'text-slate-300 hover:text-white hover:bg-slate-800'
                }`}
              >
                {st.label}
              </button>
            ))}
          </div>
        )}
        <SailingInstrumentPanel
          data={instrumentData}
          collapsed={instrumentsCollapsed}
          onToggleCollapse={() => setInstrumentsCollapsed((prev) => !prev)}
          onSteerStep={onSteerStep}
          onSetMainsheet={onSetMainsheet}
          onSetJibsheet={onSetJibsheet}
          onSetAutopilot={onSetAutopilot}
        />
      </div>

      <SailingLessonCard sim={sim} />

      {/* 3D Hover Tooltip */}
      {hoverTooltip && (
        <div
          className="fixed z-30 pointer-events-none px-2.5 py-1 rounded bg-slate-950/95 border border-amber-400/60 text-xs text-amber-200 shadow-lg"
          style={{ left: hoverTooltip.x + 14, top: hoverTooltip.y - 28 }}
        >
          Click: {hoverTooltip.label}
        </div>
      )}

      {/* Collapsible Unified Bottom Maritime Control Dock */}
      <div className="flex flex-col items-center w-full">
        {touchPadEnabled && (
          <div
            className="w-full max-w-4xl flex items-center justify-between gap-3 mb-2"
            role="group"
            aria-label="Tablet Touch Helm Strip"
          >
            <div className="pointer-events-auto flex items-center gap-2 bg-slate-950/90 border border-slate-700/80 rounded-xl p-1.5 shadow-xl">
              <button
                type="button"
                onPointerDown={() => onHoldSteer(-1)}
                onPointerUp={() => onHoldSteer(0)}
                onPointerCancel={() => onHoldSteer(0)}
                onPointerLeave={() => onHoldSteer(0)}
                onClick={() => onSteerStep(-3)}
                className="min-h-[46px] min-w-[78px] px-3.5 rounded-lg bg-slate-800 active:bg-amber-500 active:text-slate-950 border border-slate-600 text-xs font-semibold text-slate-100 touch-none select-none cursor-pointer"
              >
                ← Port
              </button>
              <button
                type="button"
                onPointerDown={() => onHoldSteer(1)}
                onPointerUp={() => onHoldSteer(0)}
                onPointerCancel={() => onHoldSteer(0)}
                onPointerLeave={() => onHoldSteer(0)}
                onClick={() => onSteerStep(3)}
                className="min-h-[46px] min-w-[78px] px-3.5 rounded-lg bg-slate-800 active:bg-amber-500 active:text-slate-950 border border-slate-600 text-xs font-semibold text-slate-100 touch-none select-none cursor-pointer"
              >
                Stbd →
              </button>
            </div>

            <div className="pointer-events-auto flex items-center gap-2 bg-slate-950/90 border border-slate-700/80 rounded-xl p-1.5 shadow-xl">
              <button
                type="button"
                onClick={() => onSetMainsheet(sim.mainsheetPct - 10)}
                className="min-h-[46px] px-3.5 rounded-lg bg-slate-800 active:bg-sky-500 active:text-slate-950 border border-slate-600 text-xs font-semibold text-slate-100 touch-none select-none cursor-pointer"
              >
                Ease -
              </button>
              <button
                type="button"
                onClick={() => onSetMainsheet(sim.mainsheetPct + 10)}
                className="min-h-[46px] px-3.5 rounded-lg bg-slate-800 active:bg-sky-500 active:text-slate-950 border border-slate-600 text-xs font-semibold text-slate-100 touch-none select-none cursor-pointer"
              >
                Trim +
              </button>
              <button
                type="button"
                onClick={() => onSetReef(((sim.reefLevel + 1) % 3) as ReefLevel)}
                className="min-h-[46px] px-3.5 rounded-lg bg-amber-500/20 active:bg-amber-500 active:text-slate-950 border border-amber-400/70 text-xs font-semibold text-amber-200 touch-none select-none cursor-pointer"
              >
                Reef {sim.reefLevel}
              </button>
            </div>
          </div>
        )}

        {sim.harbour?.enabled && onHarbourAction && (
          <div
            className={
              instrumentsCollapsed
                ? 'w-full flex justify-center'
                : 'w-full flex justify-center lg:pr-[370px]'
            }
          >
            <HarbourApproachBar
              harbour={sim.harbour}
              onHailVhf={() => onHarbourAction({ type: 'hail-vhf' })}
              onMakeFastAll={() => onHarbourAction({ type: 'make-fast-all' })}
              onToggleSingleLine={(lineId) => onHarbourAction({ type: 'toggle-line', lineId })}
              onCastOff={() => onHarbourAction({ type: 'cast-off' })}
              onToggle3DReticle={() => onHarbourAction({ type: 'toggle-reticle' })}
              onToggleMinimize={() => onHarbourAction({ type: 'toggle-minimize' })}
              onOpenHarbourOffice={(viaDinghy) => onHarbourAction({ type: 'open-office', viaDinghy })}
            />
          </div>
        )}

        <button
          type="button"
          onClick={onToggleDock}
          className="pointer-events-auto mb-1.5 min-h-[36px] px-3.5 py-1 rounded-t-lg bg-slate-950/90 border border-b-0 border-slate-700/70 text-xs font-medium text-slate-300 hover:text-white flex items-center gap-1.5 cursor-pointer"
        >
          {dockCollapsed ? (
            <>
              <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Show Controls [H]</span>
            </>
          ) : (
            <>
              <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Hide Controls [H]</span>
            </>
          )}
        </button>

        {!dockCollapsed && (
          <div className="pointer-events-auto w-full max-w-5xl bg-slate-950/92 border border-slate-700/80 rounded-xl shadow-2xl overflow-hidden">
            {/* Tab Bar + Quick Status */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-1.5 border-b border-slate-800 bg-slate-900/60">
              <div className="flex items-center gap-1" role="tablist" aria-label="Vessel Control Sections">
                {(
                  [
                    { id: 'helm', label: 'Helm & Sails', icon: Compass },
                    { id: 'weather', label: 'Weather & Watch', icon: Wind },
                    { id: 'cabin', label: 'Cabin & Power', icon: Zap },
                    { id: 'anchor', label: 'Anchor & Tide', icon: Anchor },
                  ] as Array<{ id: DockTab; label: string; icon: typeof Compass }>
                ).map((t) => {
                  const Icon = t.icon;
                  const active = activeTab === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setActiveTab(t.id)}
                      className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer flex items-center gap-1.5 ${
                        active
                          ? 'bg-amber-500 text-slate-950 font-semibold'
                          : 'text-slate-300 hover:text-white hover:bg-slate-800'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                      {t.label}
                    </button>
                  );
                })}
              </div>

              <div className="text-[11px] text-slate-400 font-mono-tabular flex items-center gap-3">
                <span>
                  {sim.pointOfSail}
                  {sim.maneuverState && sim.maneuverState !== 'sailing' ? (
                    <span
                      className={
                        sim.maneuverState === 'crash-gybe' || sim.maneuverState === 'by-the-lee'
                          ? 'text-rose-400 font-semibold'
                          : 'text-amber-300'
                      }
                    >
                      {` · ${sim.maneuverState.replace('-', ' ').toUpperCase()}`}
                    </span>
                  ) : null}
                </span>
                <span>AoA {Math.round(sim.angleOfAttackDeg ?? 20)}° · Lift {Math.round(sim.sailLiftN ?? 0)}N</span>
                <span>Heel {Math.abs(Math.round(sim.heelDeg))}°</span>
                <span>Bat {batteryPct}%</span>
              </div>
            </div>

            {/* Tab Content */}
            <div className="p-3">
              {activeTab === 'helm' && (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-center">
                  {/* Rudder & Reefing */}
                  <div className="lg:col-span-3 space-y-2.5 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onPointerDown={() => onHoldSteer(-1)}
                        onPointerUp={() => onHoldSteer(0)}
                        onPointerLeave={() => onHoldSteer(0)}
                        onPointerCancel={() => onHoldSteer(0)}
                        onClick={() => onSteerStep(-8)}
                        className="flex-1 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-100 cursor-pointer"
                      >
                        ← Port [A]
                      </button>
                      <button
                        type="button"
                        onPointerDown={() => onHoldSteer(1)}
                        onPointerUp={() => onHoldSteer(0)}
                        onPointerLeave={() => onHoldSteer(0)}
                        onPointerCancel={() => onHoldSteer(0)}
                        onClick={() => onSteerStep(8)}
                        className="flex-1 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-100 cursor-pointer"
                      >
                        Stbd [D] →
                      </button>
                    </div>

                    <div>
                      <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1">
                        <span>Mainsail Reefing [R]</span>
                        <button
                          type="button"
                          data-testid="toggle-mainsail-btn"
                          onClick={onToggleMainsail}
                          className={`px-2 py-0.5 rounded border text-[11px] cursor-pointer ${
                            sim.mainDeployed !== false
                              ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
                              : 'bg-amber-500/20 hover:bg-amber-500/30 border-amber-400 text-amber-200'
                          }`}
                        >
                          {sim.mainDeployed !== false ? 'Drop Main' : 'Hoist Main'}
                        </button>
                      </div>
                      <div className="grid grid-cols-3 gap-1.5">
                        {([0, 1, 2] as ReefLevel[]).map((lvl) => (
                          <button
                            key={lvl}
                            type="button"
                            disabled={sim.mainDeployed === false}
                            onClick={() => onSetReef(lvl)}
                            className={`py-1.5 rounded text-xs font-medium border cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                              sim.reefLevel === lvl && sim.mainDeployed !== false
                                ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                                : 'bg-slate-900 border-slate-700 text-slate-300 hover:border-slate-500'
                            }`}
                          >
                            {lvl === 0 ? 'Full' : `Reef ${lvl}`}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Auxiliary Outboard / Inboard Engine Simple Controls */}
                  <div className="lg:col-span-3 min-w-0 bg-slate-900/70 border border-slate-800 rounded-lg p-2.5 space-y-2">
                    {(() => {
                      const eng = sim.engine;
                      const isRunning = Boolean(eng?.running);
                      const throttle = eng?.throttlePct ?? 0;
                      const fuelL = Math.round(sim.electrical.fuelLiters ?? spec.fuelTankLiters);
                      return (
                        <>
                          <div className="flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-[11px] font-semibold text-slate-200 truncate">
                                {spec.engine.type === 'outboard' ? 'Outboard' : 'Inboard'} · {spec.engine.maxPowerHp}HP
                              </div>
                              <div className="text-[10px] font-mono-tabular text-slate-400">
                                {isRunning ? `${eng.rpm} RPM` : 'Stopped'} · {fuelL}L {spec.engine.fuelLabel}
                              </div>
                            </div>
                            <button
                              type="button"
                              data-testid="engine-power-btn"
                              onClick={onToggleEngine}
                              className={`px-2.5 py-1.5 rounded-md border text-[11px] font-semibold flex items-center gap-1 cursor-pointer shrink-0 ${
                                isRunning
                                  ? 'bg-emerald-600 hover:bg-emerald-500 border-emerald-400 text-white'
                                  : 'bg-slate-800 hover:bg-slate-700 border-slate-600 text-slate-200'
                              }`}
                            >
                              <Power className="w-3 h-3" aria-hidden="true" />
                              {isRunning ? 'Stop [X]' : 'Start [X]'}
                            </button>
                          </div>

                          <div className="grid grid-cols-4 gap-1">
                            {(
                              [
                                { label: 'REV', val: -60 },
                                { label: 'N', val: 0 },
                                { label: '50%', val: 50 },
                                { label: 'FULL', val: 100 },
                              ] as const
                            ).map((preset) => {
                              const active =
                                isRunning &&
                                (preset.val === 0
                                  ? Math.abs(throttle) < 4
                                  : preset.val < 0
                                    ? throttle <= -20
                                    : Math.abs(throttle - preset.val) <= 12);
                              return (
                                <button
                                  key={preset.label}
                                  type="button"
                                  data-testid={`engine-gear-${preset.label.toLowerCase().replace('%', '')}`}
                                  onClick={() => onSetEngineThrottle(preset.val)}
                                  className={`py-1 rounded text-[11px] font-mono-tabular font-semibold border cursor-pointer ${
                                    active
                                      ? preset.val < 0
                                        ? 'bg-rose-500/25 border-rose-400 text-rose-200'
                                        : preset.val === 0
                                          ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                                          : 'bg-emerald-500/25 border-emerald-400 text-emerald-200'
                                      : 'bg-slate-950/70 border-slate-700 text-slate-300 hover:border-slate-500'
                                  }`}
                                >
                                  {preset.label}
                                </button>
                              );
                            })}
                          </div>

                          <div>
                            <div className="flex items-center justify-between text-[10px] font-mono-tabular text-slate-400 mb-0.5">
                              <span>Throttle</span>
                              <span>
                                {throttle === 0
                                  ? 'Neutral'
                                  : throttle > 0
                                    ? `Ahead ${throttle}%`
                                    : `Rev ${Math.abs(throttle)}%`}
                              </span>
                            </div>
                            <input
                              id="engine-throttle-slider"
                              type="range"
                              min={-100}
                              max={100}
                              step={5}
                              value={throttle}
                              onChange={(e) => onSetEngineThrottle(Number(e.target.value))}
                              className="w-full maritime-slider"
                            />
                          </div>
                        </>
                      );
                    })()}
                  </div>

                  {/* Mainsheet & Jibsheet Trim */}
                  <div className="lg:col-span-3 space-y-3 min-w-0">
                    <div>
                      <div className="flex items-center justify-between text-xs mb-1">
                        <label htmlFor="mainsheet-slider" className="text-slate-300 font-medium">
                          Mainsheet Trim{' '}
                          {sim.mainDeployed === false ? (
                            <span className="text-[10px] text-slate-400 font-normal">(Dropped)</span>
                          ) : sim.isLuffing ? (
                            <span className="text-[10px] text-amber-400 font-semibold">(Luffing)</span>
                          ) : null}
                        </label>
                        <span className="font-mono-tabular text-slate-400">
                          {sim.mainsheetPct}% (Opt {optimalTrim}%)
                        </span>
                      </div>
                      <input
                        id="mainsheet-slider"
                        type="range"
                        min={5}
                        max={100}
                        disabled={sim.mainDeployed === false}
                        value={sim.mainsheetPct}
                        onChange={(e) => onSetMainsheet(Number(e.target.value))}
                        className="w-full maritime-slider"
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between text-xs mb-1">
                        <label htmlFor="jibsheet-slider" className="text-slate-300 font-medium">
                          Jib Sheet
                        </label>
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono-tabular text-slate-400">{sim.jibsheetPct}%</span>
                          <button
                            type="button"
                            onClick={onToggleJib}
                            className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] text-slate-200 cursor-pointer"
                          >
                            {sim.jibDeployed ? 'Furl Jib' : 'Set Jib'}
                          </button>
                          {spec.hasStaysail && (
                            <button
                              type="button"
                              onClick={onToggleStaysail}
                              className={`px-2 py-0.5 rounded border text-[11px] cursor-pointer ${
                                sim.staysailDeployed
                                  ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                                  : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-300'
                              }`}
                            >
                              {sim.staysailDeployed ? 'Furl Stay' : 'Set Stay'}
                            </button>
                          )}
                        </div>
                      </div>
                      <input
                        id="jibsheet-slider"
                        type="range"
                        min={5}
                        max={100}
                        disabled={!sim.jibDeployed}
                        value={sim.jibsheetPct}
                        onChange={(e) => onSetJibsheet(Number(e.target.value))}
                        className="w-full maritime-slider"
                      />
                    </div>
                  </div>

                  {/* Arcade <-> Simulation Realism Slider with Discrete Switches */}
                  <div className="lg:col-span-3 min-w-0 bg-slate-900/70 border border-slate-800 rounded-lg p-3">
                    {(() => {
                      const prof = getRealismProfile(sim.simRealism, spec.noGoAngleDeg);
                      return (
                        <>
                          <div className="flex flex-wrap items-center justify-between gap-1 text-xs mb-1">
                            <label htmlFor="realism-slider" className="font-semibold text-slate-200 whitespace-nowrap">
                              Physics Mode
                            </label>
                            <span className="font-mono-tabular text-amber-400 whitespace-nowrap">
                              {prof.label} ({Math.round(sim.simRealism * 100)}%)
                            </span>
                          </div>
                          <input
                            id="realism-slider"
                            type="range"
                            min={0}
                            max={100}
                            value={Math.round(sim.simRealism * 100)}
                            onChange={(e) => onSetSimRealism(Number(e.target.value) / 100)}
                            className="w-full maritime-slider mb-1.5"
                          />
                          <div className="flex justify-between text-[10px] text-slate-400 mb-1.5">
                            <span>Arcade</span>
                            <span>Cruising</span>
                            <span>Full Sim</span>
                          </div>
                          <div className="text-[10px] text-slate-300 font-mono-tabular leading-tight border-t border-slate-800 pt-1">
                            No-Go {prof.noGoDeg}° · {prof.autoTrimAssist ? 'Auto-Trim' : 'Manual Trim'} ·{' '}
                            {prof.waveSlamAndSurf ? 'Wave Slam/Surf' : 'Flat Drag'}
                          </div>
                        </>
                      );
                    })()}
                  </div>
                </div>
              )}

              {activeTab === 'weather' && (
                <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
                  {/* VHF Weatherfax */}
                  <div className="md:col-span-3 bg-slate-900/80 border border-slate-800 rounded-lg p-2.5 min-w-0">
                    <div className="flex items-center justify-between text-xs mb-1">
                      <span className="flex items-center gap-1.5 font-semibold text-emerald-300 truncate">
                        <Radio className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        VHF Ch 16 Weatherfax
                      </span>
                      <span className="font-mono-tabular text-slate-400 shrink-0">
                        {sim.weather.barometerTrend}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-300 leading-snug line-clamp-2">
                      {sim.electrical.vhfRadio
                        ? sim.weather.forecastText
                        : 'VHF Radio breaker is OFF. Switch on VHF in Cabin/Power to receive forecasts.'}
                    </p>
                  </div>

                  {/* Manual Wind Override & Seas */}
                  <div className="md:col-span-3 bg-slate-900/70 border border-slate-800 rounded-lg p-2.5 space-y-1.5 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-slate-200">Wind Override</span>
                      <button
                        type="button"
                        data-testid="wind-hold-toggle"
                        onClick={() =>
                          onSetManualWind({ manualWindHold: !sim.weather.manualWindHold })
                        }
                        className={`px-2 py-0.5 rounded border text-[10px] font-medium cursor-pointer ${
                          sim.weather.manualWindHold
                            ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                            : 'bg-slate-800 border-slate-700 text-slate-300'
                        }`}
                      >
                        {sim.weather.manualWindHold ? 'Locked' : 'Auto Forecast'}
                      </button>
                    </div>
                    <div>
                      <div className="flex justify-between text-[10px] font-mono-tabular text-slate-400">
                        <label htmlFor="manual-wind-speed">Wind Speed</label>
                        <span>{Math.round(sim.weather.trueWindSpeedKts)} kt</span>
                      </div>
                      <input
                        id="manual-wind-speed"
                        data-testid="manual-wind-speed-slider"
                        type="range"
                        min={0}
                        max={32}
                        step={1}
                        value={Math.round(sim.weather.trueWindSpeedKts)}
                        onChange={(e) =>
                          onSetManualWind({ trueWindSpeedKts: Number(e.target.value) })
                        }
                        className="w-full maritime-slider"
                      />
                    </div>
                    <div>
                      <div className="flex justify-between text-[10px] font-mono-tabular text-slate-400">
                        <label htmlFor="manual-wind-dir">Wind Dir</label>
                        <span>{String(Math.round(sim.weather.trueWindDirDeg)).padStart(3, '0')}°</span>
                      </div>
                      <input
                        id="manual-wind-dir"
                        data-testid="manual-wind-dir-slider"
                        type="range"
                        min={0}
                        max={355}
                        step={5}
                        value={Math.round(sim.weather.trueWindDirDeg)}
                        onChange={(e) =>
                          onSetManualWind({ trueWindDirDeg: Number(e.target.value) })
                        }
                        className="w-full maritime-slider"
                      />
                    </div>
                  </div>

                  {/* Autopilot & Windvane */}
                  <div className="md:col-span-3 space-y-2 min-w-0">
                    <div className="text-[11px] text-slate-400">Autopilot</div>
                    <div className="grid grid-cols-3 gap-1">
                      {(['manual', 'windvane', 'compass'] as AutopilotMode[]).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => onSetAutopilot(mode)}
                          className={`py-1.5 px-1 rounded text-[10px] font-medium border capitalize cursor-pointer truncate ${
                            sim.autopilotMode === mode
                              ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                              : 'bg-slate-900 border-slate-700 text-slate-300 hover:border-slate-500'
                          }`}
                        >
                          {mode === 'windvane' ? 'Vane' : mode}
                        </button>
                      ))}
                    </div>
                    <div className="text-[10px] text-slate-400">
                      {sim.autopilotMode === 'windvane'
                        ? `Holding AWA ${Math.round(sim.autopilotTargetDeg)}° (0W)`
                        : sim.autopilotMode === 'compass'
                          ? `Holding HDG ${Math.round(sim.autopilotTargetDeg)}° (26W)`
                          : 'Hand steering active'}
                    </div>
                  </div>

                  {/* Time Compression, Sleep Watch & Squall Trigger */}
                  <div className="md:col-span-3 space-y-2">
                    <div className="flex items-center gap-1.5">
                      {([1, 10, 60] as const).map((spd) => (
                        <button
                          key={spd}
                          type="button"
                          onClick={() => onSetTimeCompression(spd)}
                          className={`flex-1 py-1.5 rounded text-xs font-mono-tabular border cursor-pointer ${
                            sim.timeCompression === spd
                              ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                              : 'bg-slate-900 border-slate-700 text-slate-300'
                          }`}
                        >
                          {spd}x
                        </button>
                      ))}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onSleepWatch(4)}
                        className="flex-1 py-1.5 px-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-xs font-medium text-slate-100 cursor-pointer"
                      >
                        Sleep 4h
                      </button>
                      <button
                        type="button"
                        onClick={onTriggerSquallDemo}
                        className="py-1.5 px-2.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/60 text-xs font-medium text-amber-200 cursor-pointer"
                      >
                        Squall
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {activeTab === 'cabin' && (
                <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
                  {/* Clickable 12V Breakers */}
                  <div className="md:col-span-6">
                    <div className="text-[11px] text-slate-400 mb-2">
                      12V DC Breaker Switches (also clickable inside 3D Cabin view)
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {(
                        [
                          { key: 'navLights', label: 'Nav Lights' },
                          { key: 'cabinLights', label: 'Cabin Lights' },
                          { key: 'vhfRadio', label: 'VHF Radio' },
                          { key: 'instruments', label: 'Instruments' },
                          { key: 'fridgeOn', label: 'Galley Fridge' },
                          { key: 'bilgePump', label: 'Bilge Pump' },
                        ] as const
                      ).map((sw) => {
                        const on = sim.electrical[sw.key];
                        return (
                          <button
                            key={sw.key}
                            type="button"
                            onClick={() => onToggleElectrical(sw.key)}
                            className={`px-2.5 py-1.5 rounded text-xs font-medium border transition-colors cursor-pointer text-left flex items-center justify-between ${
                              on
                                ? 'bg-emerald-950/60 border-emerald-500/70 text-emerald-200'
                                : 'bg-slate-900 border-slate-700 text-slate-400'
                            }`}
                          >
                            <span className="truncate">{sw.label}</span>
                            <span className="font-mono-tabular text-[10px]">{on ? 'ON' : 'OFF'}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Solar, Battery, Fridge & Live NMEA 0183 Telemetry */}
                  <div className="md:col-span-6 space-y-2">
                    <div className="grid grid-cols-3 gap-2">
                      <div className="bg-slate-900/80 border border-slate-800 rounded-lg p-2">
                        <div className="flex items-center gap-1 text-[11px] text-slate-400">
                          <Sun className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
                          <span>Charge / Load</span>
                        </div>
                        <div className="font-mono-tabular text-xs font-semibold text-slate-100 mt-0.5">
                          +{Math.round(sim.electrical.solarWatts + (sim.engine?.alternatorWatts ?? 0))}W / -{Math.round(sim.electrical.drawWatts)}W
                        </div>
                        <div className="font-mono-tabular text-[11px] text-slate-400">
                          {sim.electrical.voltage.toFixed(1)}V · {Math.round(sim.electrical.batteryAh)}Ah
                        </div>
                      </div>

                      <div className="bg-slate-900/80 border border-slate-800 rounded-lg p-2">
                        <div className="flex items-center justify-between text-[11px] text-slate-400">
                          <span>Galley &amp; Stores</span>
                          {sim.electrical.fridgeTempC > 10 && (
                            <span className="text-[9px] font-semibold text-red-400 uppercase">Spoiling</span>
                          )}
                        </div>
                        <div
                          className={`font-mono-tabular text-xs font-semibold mt-0.5 ${
                            sim.electrical.fridgeTempC > 9 ? 'text-red-400' : 'text-sky-300'
                          }`}
                        >
                          {sim.electrical.fridgeTempC.toFixed(1)}°C · {(sim.electrical.dryFoodDays ?? sim.electrical.provisionsDays * 0.65).toFixed(1)}d dry / {(sim.electrical.chilledFoodDays ?? sim.electrical.provisionsDays * 0.35).toFixed(1)}d cold
                        </div>
                        <div className="font-mono-tabular text-[11px] text-slate-400">
                          {Math.round(sim.electrical.waterLiters)}L H₂O · {Math.round(sim.electrical.fuelLiters ?? 40)}L Fuel · {Math.round(sim.electrical.cookingGasPct ?? 88)}% LPG
                        </div>
                      </div>

                      <div className="bg-slate-900/80 border border-slate-800 rounded-lg p-2">
                        <div className="text-[11px] text-slate-400">Rig & Hull</div>
                        <div className="font-mono-tabular text-xs font-semibold text-slate-100 mt-0.5">
                          Main {Math.round(sim.wear.mainsail)}%
                        </div>
                        <div className="font-mono-tabular text-[11px] text-slate-400">
                          Rig {Math.round(sim.wear.rigging)}% · Hull {Math.round(sim.wear.hull)}%
                        </div>
                      </div>
                    </div>

                    {/* NMEA 0183 Bus Readout */}
                    {(() => {
                      if (!sim.electrical.instruments) {
                        return (
                          <div className="bg-slate-900/70 border border-slate-800 rounded-lg px-2.5 py-1.5 font-mono-tabular text-[10px] text-slate-500">
                            NMEA 0183 BUS: Switch on Instruments breaker for live GPS/Wind/Depth feed.
                          </div>
                        );
                      }
                      const nmea = buildNmeaSentences(sim);
                      return (
                        <div className="bg-slate-900/90 border border-slate-800 rounded-lg px-2.5 py-1.5 font-mono-tabular text-[10px] text-emerald-300/90 leading-snug">
                          <div className="text-slate-400 mb-0.5">
                            NMEA 0183 · {nmea.latStr} {nmea.lonStr} · COG {Math.round(sim.cogDeg ?? sim.headingDeg)}°
                          </div>
                          <div className="truncate">{nmea.gprmc}</div>
                          <div className="truncate text-sky-300/90">{nmea.iimwv} · {nmea.iidpt}</div>
                        </div>
                      );
                    })()}
                  </div>
                </div>
              )}

              {activeTab === 'anchor' && (
                <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
                  <div className="md:col-span-4 space-y-2">
                    <button
                      type="button"
                      onClick={onToggleAnchor}
                      className={`w-full py-2 px-4 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                        sim.anchor.deployed
                          ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                          : 'bg-amber-500 hover:bg-amber-400 text-slate-950'
                      }`}
                    >
                      {sim.anchor.deployed ? 'Weigh Anchor (Raise)' : 'Drop Anchor in Cove'}
                    </button>
                    <div>
                      <div className="flex justify-between text-[11px] text-slate-400 mb-1">
                        <label htmlFor="rode-slider">Chain Rode Scope</label>
                        <span className="font-mono-tabular text-slate-200">
                          {sim.anchor.rodeLengthM}m ·{' '}
                          {(
                            sim.anchor.rodeLengthM /
                            Math.max(2, (sim.anchor.deployed ? sim.anchor.depthAtAnchorM : sim.passage.depthM) + sim.anchor.tideHeightM + 1.2)
                          ).toFixed(1)}
                          :1
                        </span>
                      </div>
                      <input
                        id="rode-slider"
                        type="range"
                        min={25}
                        max={85}
                        value={sim.anchor.rodeLengthM}
                        onChange={(e) => onSetRodeLength(Number(e.target.value))}
                        className="w-full maritime-slider"
                      />
                    </div>
                  </div>

                  <div className="md:col-span-5 grid grid-cols-3 gap-2">
                    <div className="bg-slate-900/80 border border-slate-800 rounded-lg p-2.5">
                      <div className="text-[11px] text-slate-400">Tide State</div>
                      <div className="text-xs font-semibold text-sky-300 mt-0.5">
                        {sim.anchor.tidePhaseLabel}
                      </div>
                      <div className="font-mono-tabular text-[11px] text-slate-400">
                        {sim.anchor.tideHeightM >= 0 ? '+' : ''}
                        {sim.anchor.tideHeightM.toFixed(2)}m
                      </div>
                    </div>

                    <div className="bg-slate-900/80 border border-slate-800 rounded-lg p-2.5">
                      <div className="text-[11px] text-slate-400">Tidal Swing</div>
                      <div className="font-mono-tabular text-xs font-semibold text-slate-100 mt-0.5">
                        {Math.round(sim.anchor.swingAngleDeg)}° Arc
                      </div>
                      <div className="font-mono-tabular text-[11px] text-slate-400">
                        Stream {sim.anchor.tidalCurrentKts.toFixed(1)} kt
                      </div>
                    </div>

                    <div className="bg-slate-900/80 border border-slate-800 rounded-lg p-2.5">
                      <div className="text-[11px] text-slate-400">Holding</div>
                      <div
                        className={`font-mono-tabular text-xs font-semibold mt-0.5 ${
                          sim.anchor.dragging ? 'text-red-400' : 'text-emerald-400'
                        }`}
                      >
                        {sim.anchor.dragging ? 'DRAGGING' : `${Math.round(sim.anchor.holdingFactor * 100)}% ${sim.anchor.holdingQuality}`}
                      </div>
                      <div className="font-mono-tabular text-[11px] text-slate-400">
                        Depth {Math.round(sim.passage.depthM)}m
                      </div>
                    </div>
                  </div>

                  <div className="md:col-span-3 flex flex-col gap-2">
                    <button
                      type="button"
                      onClick={onOpenChandlery}
                      className="w-full py-2 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-xs font-medium text-slate-100 cursor-pointer"
                    >
                      Dockside Chandlery
                    </button>
                    {sim.harbour?.enabled &&
                      sim.anchor.deployed &&
                      !sim.anchor.dragging &&
                      sim.harbour.dinghy.eligible &&
                      onHarbourAction && (
                        <button
                          type="button"
                          onClick={() => onHarbourAction({ type: 'open-office', viaDinghy: true })}
                          className="w-full py-2 px-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold cursor-pointer"
                        >
                          Go Ashore (Dinghy · {sim.harbour.dinghy.distanceToLandingM}m)
                        </button>
                      )}
                    {sim.passage.arrivedAtCove && sim.anchor.deployed && (
                      <button
                        type="button"
                        onClick={onCompletePassage}
                        className="w-full py-2 px-3 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-semibold cursor-pointer"
                      >
                        Log Passage Complete
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
