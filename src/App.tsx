import { useCallback, useEffect, useRef, useState } from 'react';
import { SailingAudioEngine } from './audio/sailingAudio';
import { ChandleryModal } from './components/ChandleryModal';
import { SailingHUD } from './components/SailingHUD';
import { StatusModal } from './components/StatusModal';
import { TitleScreen } from './components/TitleScreen';
import { WorldChartModal } from './components/WorldChartModal';
import {
  acceptCharterContract,
  applySparePartRepair,
  buyChandleryItem,
  clamp,
  computeApparentWind,
  createInitialSimulationState,
  deployOrRaiseAnchor,
  migrateSaveState,
  normalizeAngle180,
  resetVesselCfg,
  resolveDistressRecovery,
  setAuxiliaryThrottle,
  setManualWeatherWind,
  settlePassageCompletion,
  simulateWatchSleep,
  stepSimulation,
  stepSimulationWithAccumulator,
  switchOrPurchaseBoat,
  toggleAuxiliaryEngine,
  toggleMainsail,
  topUpLockerForPassage,
  updateVesselCfg,
} from './sim/physics';
import { KTS_TO_MS, solveFoilAndManeuver } from './sim/foilPhysics';
import type { OceanFrameStats, OceanQualityPreference } from './sim/oceanConfig';
import { BOAT_SPECS, EXTERIOR_MODELS } from './sim/boats';
import { HANDCRAFTED_HUBS } from './sim/worldHubs';
import { isCroatiaPassage } from './world/croatiaCoast.js';
import type { InteractiveAction } from './three/boatBuilder';
import { SailingSceneController } from './three/oceanScene';
import type {
  AutopilotMode,
  BoatId,
  CabinStation,
  CameraViewMode,
  ExteriorModelId,
  GameScreenState,
  ReefLevel,
  SimulationState,
  WorldHub,
} from './types/sailing';
import { isHarbourEnabled } from './harbour/flag';
import { ensureHarbourOnState } from './harbour/physicsBridge';
import {
  applyHarbourHudAction,
  applyNearPortScenario,
  syncHarbourAudioCues,
} from './harbour/hudBridge';
import {
  acceptHarbourPassengerContract,
  buyHarbourOfficeItem,
  castOffFromHarbourOffice,
  closeHarbourOffice,
  restAshoreUntilMorning,
  returnToBoatAndWeighAnchor,
  setHarbourOfficeTab,
  topUpFromHarbourOffice,
} from './harbour/harbourOffice';
import { HarbourOfficeModal } from './harbour/HarbourOfficeModal';

const STORAGE_KEY = 'meridian_passage_save_v2';
const LEGACY_STORAGE_KEY = 'meridian_passage_save_v1';
const OCEAN_PREF_KEY = 'meridian_ocean_quality_v1';

function loadInitialOceanPref(): OceanQualityPreference {
  if (typeof window !== 'undefined') {
    const tierParam = new URLSearchParams(window.location.search).get('tier');
    if (tierParam === 'auto' || tierParam === 'standard' || tierParam === 'ultra') {
      return tierParam;
    }
  }
  try {
    const raw = localStorage.getItem(OCEAN_PREF_KEY);
    if (raw === 'auto' || raw === 'standard' || raw === 'ultra') return raw;
  } catch {
    // Ignore storage errors
  }
  return 'ultra';
}

function findHubBySlug(slug: string): WorldHub | undefined {
  const norm = slug.toLowerCase();
  return HANDCRAFTED_HUBS.find(
    (h) =>
      h.id === norm ||
      h.id === `croatia-${norm}` ||
      h.id.endsWith(`-${norm}`),
  );
}

function loadInitialState(): SimulationState {
  let state: SimulationState | null = null;
  try {
    const rawV2 = localStorage.getItem(STORAGE_KEY);
    if (rawV2) {
      state = migrateSaveState(JSON.parse(rawV2));
    } else {
      const rawV1 = localStorage.getItem(LEGACY_STORAGE_KEY);
      if (rawV1) {
        const migrated = migrateSaveState(JSON.parse(rawV1));
        localStorage.setItem(STORAGE_KEY, JSON.stringify(migrated));
        state = migrated;
      }
    }
  } catch {
    // Ignore corrupt local storage
  }
  if (!state) {
    state = createInitialSimulationState('elan-19');
  }
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    const boatParam = params.get('boat') as BoatId | null;
    if (boatParam && boatParam in BOAT_SPECS) {
      state = createInitialSimulationState(boatParam);
    }
    const routeParam = params.get('route');
    if (routeParam) {
      const parts = routeParam.split('-').filter(Boolean);
      let fromHub: WorldHub | undefined;
      let toHub: WorldHub | undefined;
      for (let splitAt = 1; splitAt < parts.length; splitAt += 1) {
        const left = findHubBySlug(parts.slice(0, splitAt).join('-'));
        const right = findHubBySlug(parts.slice(splitAt).join('-'));
        if (left && right && left.id !== right.id) {
          fromHub = left;
          toHub = right;
          break;
        }
      }
      if (fromHub && toHub) {
        state = createInitialSimulationState(state.boatId, fromHub, toHub);
      }
    }
    const modelParam = params.get('model') as ExteriorModelId | null;
    if (modelParam && modelParam in EXTERIOR_MODELS) {
      state = { ...state, exteriorModelId: modelParam };
    }
    const todParam = params.get('tod');
    if (todParam !== null && !Number.isNaN(Number(todParam))) {
      const todHours = Math.max(0, Math.min(24, Number(todParam)));
      state = {
        ...state,
        weather: {
          ...state.weather,
          timeOfDayHours: todHours,
        },
      };
    }
    const windParam = params.get('wind');
    if (windParam !== null && !Number.isNaN(Number(windParam))) {
      const kts = Math.max(0, Math.min(45, Number(windParam)));
      state = setManualWeatherWind(state, { trueWindSpeedKts: kts, manualWindHold: true });
      const initAw = computeApparentWind(
        state.headingDeg,
        kts <= 1 ? 0 : state.boatSpeedKts,
        state.weather.trueWindDirDeg,
        kts,
      );
      const solved = solveFoilAndManeuver(state, initAw.awaDeg, initAw.awsKts, 0);
      const spec = BOAT_SPECS[state.boatId];
      const nextKts = kts <= 1 ? 0 : Math.min(spec.hullSpeedKts * 0.92, solved.targetSpeedKts);
      state = {
        ...state,
        boatSpeedKts: nextKts,
        sogKts: nextKts,
        surgeVelMs: nextKts * KTS_TO_MS,
        heelDeg: kts <= 1 ? 0 : solved.targetHeelDeg * 0.85,
        apparentWindAngleDeg: initAw.awaDeg,
        apparentWindSpeedKts: initAw.awsKts,
        pointOfSail: solved.pointOfSail,
        sailLiftN: solved.sailLiftN,
        sailDragN: solved.sailDragN,
        isLuffing: solved.isLuffing,
      };
    }
    state = ensureHarbourOnState(state, isHarbourEnabled(window.location.search));
    state = applyNearPortScenario(state, params.get('nearPort'));
  }
  return state;
}

export default function App() {
  const autostart =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('autostart') === '1';

  const [screenState, setScreenState] = useState<GameScreenState>(
    autostart ? 'playing' : 'title',
  );
  const [cameraMode, setCameraMode] = useState<CameraViewMode>('third-person');
  const [cabinStation, setCabinStation] = useState<CabinStation>('companionway');
  const [sim, setSim] = useState<SimulationState>(() => loadInitialState());
  const [muted, setMuted] = useState(false);
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [worldChartOpen, setWorldChartOpen] = useState(false);
  const [chandleryOpen, setChandleryOpen] = useState(false);
  const [touchPadEnabled, setTouchPadEnabled] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return Boolean(
      window.matchMedia?.('(pointer: coarse)').matches || window.innerWidth <= 1024,
    );
  });
  const [hoverTooltip, setHoverTooltip] = useState<{ label: string; x: number; y: number } | null>(
    null,
  );
  const [oceanPreference, setOceanPreference] = useState<OceanQualityPreference>(() => loadInitialOceanPref());
  const [showFrameTime, setShowFrameTime] = useState<boolean>(true);
  const [oceanStats, setOceanStats] = useState<OceanFrameStats>({
    avgFrameMs: 16.7,
    fps: 60,
    activeTier: 'ultra',
    preference: 'ultra',
    benchmarkComplete: true,
    benchmarkSampleCount: 0,
    webgl2UltraSupported: true,
  });

  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const sceneControllerRef = useRef<SailingSceneController | null>(null);
  const initialOceanPrefRef = useRef<OceanQualityPreference>(oceanPreference);
  const simRef = useRef<SimulationState>(sim);
  const physAccumRef = useRef<number>(0);
  const screenRef = useRef<GameScreenState>(screenState);
  const cameraModeRef = useRef<CameraViewMode>(cameraMode);
  const keysPressedRef = useRef<Set<string>>(new Set());
  const virtualSteerRef = useRef<-1 | 0 | 1>(0);
  const audioRef = useRef<SailingAudioEngine | null>(null);
  const lastHudSyncRef = useRef<number>(0);
  const lastSaveRef = useRef<number>(0);

  // Keep refs synchronized with React state
  useEffect(() => {
    screenRef.current = screenState;
    document.body.dataset.state = screenState;
    if (screenState !== 'playing') {
      setHoverTooltip(null);
      virtualSteerRef.current = 0;
    }
  }, [screenState]);

  useEffect(() => {
    cameraModeRef.current = cameraMode;
    if (cameraMode !== 'first-person-cabin') {
      setCabinStation('companionway');
    }
  }, [cameraMode]);

  const handleSelectCabinStation = useCallback((station: CabinStation) => {
    audioRef.current?.playSwitchClick();
    setCabinStation(station);
    sceneControllerRef.current?.setCabinStation(station);
  }, []);

  const commitSim = useCallback((next: SimulationState, syncReact = true) => {
    simRef.current = next;
    if (syncReact) {
      setSim(next);
    }
    const now = performance.now();
    if (now - lastSaveRef.current > 1500) {
      lastSaveRef.current = now;
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore quota errors
      }
    }
  }, []);

  const handleStart = useCallback(() => {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    keysPressedRef.current.clear();
    audioRef.current?.ensureStarted();
    setScreenState('playing');
  }, []);

  const handleToggleElectrical = useCallback(
    (key: 'navLights' | 'cabinLights' | 'vhfRadio' | 'instruments' | 'fridgeOn' | 'bilgePump') => {
      audioRef.current?.playSwitchClick();
      const prev = simRef.current;
      const nextVal = !prev.electrical[key];
      const next: SimulationState = {
        ...prev,
        electrical: {
          ...prev.electrical,
          [key]: nextVal,
        },
        lastLogEntry: `${key} switched ${nextVal ? 'ON' : 'OFF'}.`,
      };
      if (key === 'vhfRadio' && nextVal) {
        audioRef.current?.playVhfChime();
      }
      commitSim(next);
    },
    [commitSim],
  );

  const handleCycleReef = useCallback(
    (explicit?: ReefLevel) => {
      audioRef.current?.playWinchRatchet();
      const prev = simRef.current;
      const nextReef: ReefLevel =
        explicit !== undefined ? explicit : (((prev.reefLevel + 1) % 3) as ReefLevel);
      commitSim({
        ...prev,
        reefLevel: nextReef,
        lastLogEntry:
          nextReef === 0
            ? 'Mainsail hoisted to Full.'
            : `Mainsail slab-reefed to Reef ${nextReef}.`,
      });
    },
    [commitSim],
  );

  const handleToggleAnchor = useCallback(() => {
    audioRef.current?.playAnchorDrop();
    commitSim(deployOrRaiseAnchor(simRef.current));
  }, [commitSim]);

  const handleToggleEngine = useCallback(() => {
    audioRef.current?.ensureStarted();
    audioRef.current?.playSwitchClick();
    commitSim(toggleAuxiliaryEngine(simRef.current));
  }, [commitSim]);

  const handleSetEngineThrottle = useCallback(
    (throttlePct: number) => {
      audioRef.current?.ensureStarted();
      commitSim(setAuxiliaryThrottle(simRef.current, throttlePct));
    },
    [commitSim],
  );

  const handleSetAutopilot = useCallback(
    (mode: AutopilotMode) => {
      audioRef.current?.playSwitchClick();
      const prev = simRef.current;
      const target =
        mode === 'windvane'
          ? prev.apparentWindAngleDeg
          : mode === 'compass'
            ? prev.headingDeg
            : prev.autopilotTargetDeg;
      commitSim({
        ...prev,
        autopilotMode: mode,
        autopilotTargetDeg: target,
        lastLogEntry:
          mode === 'windvane'
            ? `Windvane self-steering engaged at ${Math.round(target)}° AWA.`
            : mode === 'compass'
              ? `Compass autopilot locked on ${Math.round(target)}°.`
              : 'Returned to manual helm.',
      });
    },
    [commitSim],
  );

  const handleInteract3D = useCallback(
    (action: InteractiveAction) => {
      const prev = simRef.current;
      switch (action) {
        case 'toggle-nav-lights':
          handleToggleElectrical('navLights');
          break;
        case 'toggle-cabin-lights':
          handleToggleElectrical('cabinLights');
          break;
        case 'toggle-vhf':
          handleToggleElectrical('vhfRadio');
          break;
        case 'toggle-instruments':
          handleToggleElectrical('instruments');
          break;
        case 'toggle-fridge':
          handleToggleElectrical('fridgeOn');
          break;
        case 'toggle-bilge':
          handleToggleElectrical('bilgePump');
          break;
        case 'trim-main-in':
          audioRef.current?.playWinchRatchet();
          commitSim({
            ...prev,
            mainsheetPct: prev.mainsheetPct >= 95 ? 35 : Math.min(100, prev.mainsheetPct + 12),
          });
          break;
        case 'trim-jib-in':
          audioRef.current?.playWinchRatchet();
          commitSim({
            ...prev,
            jibsheetPct: prev.jibsheetPct >= 95 ? 35 : Math.min(100, prev.jibsheetPct + 12),
          });
          break;
        case 'cycle-reef':
          handleCycleReef();
          break;
        case 'toggle-windvane':
          handleSetAutopilot(prev.autopilotMode === 'windvane' ? 'manual' : 'windvane');
          break;
        case 'toggle-anchor':
          handleToggleAnchor();
          break;
        case 'toggle-staysail':
          audioRef.current?.playWinchRatchet();
          commitSim({
            ...prev,
            staysailDeployed: !prev.staysailDeployed,
            lastLogEntry: !prev.staysailDeployed ? 'Cutter staysail hoisted.' : 'Cutter staysail furled.',
          });
          break;
        case 'toggle-engine':
          handleToggleEngine();
          break;
        case 'steer-port-5':
          audioRef.current?.playSwitchClick();
          commitSim({
            ...prev,
            headingDeg: (prev.headingDeg - 5 + 360) % 360,
            autopilotTargetDeg:
              prev.autopilotMode === 'compass'
                ? (prev.headingDeg - 5 + 360) % 360
                : prev.autopilotMode === 'windvane'
                  ? normalizeAngle180(prev.autopilotTargetDeg + 5)
                  : prev.autopilotTargetDeg,
          });
          break;
        case 'steer-stbd-5':
          audioRef.current?.playSwitchClick();
          commitSim({
            ...prev,
            headingDeg: (prev.headingDeg + 5 + 360) % 360,
            autopilotTargetDeg:
              prev.autopilotMode === 'compass'
                ? (prev.headingDeg + 5 + 360) % 360
                : prev.autopilotMode === 'windvane'
                  ? normalizeAngle180(prev.autopilotTargetDeg - 5)
                  : prev.autopilotTargetDeg,
          });
          break;
        case 'open-chandlery':
          setChandleryOpen(true);
          break;
        case 'walk-cabin-companionway':
          handleSelectCabinStation('companionway');
          break;
        case 'walk-cabin-salon':
          handleSelectCabinStation('salon');
          break;
        case 'walk-cabin-nav':
          handleSelectCabinStation('nav-station');
          break;
      }
    },
    [commitSim, handleCycleReef, handleSelectCabinStation, handleSetAutopilot, handleToggleAnchor, handleToggleElectrical, handleToggleEngine],
  );

  const handleInteract3DRef = useRef(handleInteract3D);
  handleInteract3DRef.current = handleInteract3D;

  // Mount Three.js WebGL Scene ONCE
  useEffect(() => {
    const mount = canvasMountRef.current;
    if (!mount) return;

    const audio = new SailingAudioEngine();
    audioRef.current = audio;

    const controller = new SailingSceneController(mount, {
      getState: () => simRef.current,
      getScreenState: () => screenRef.current,
      getCameraMode: () => cameraModeRef.current,
      initialOceanPreference: initialOceanPrefRef.current,
      onInteract3D: (action) => handleInteract3DRef.current(action),
      onHover3D: (label, x, y) => {
        setHoverTooltip((prev) => {
          if (!label && !prev) return null;
          if (!label) return null;
          return { label, x, y };
        });
      },
      onOceanStats: (stats) => {
        setOceanStats(stats);
      },
      getFreeCamInput: () => {
        const keys = keysPressedRef.current;
        let forward = 0;
        let right = 0;
        let up = 0;
        if (keys.has('KeyW') || keys.has('ArrowUp')) forward += 1;
        if (keys.has('KeyS') || keys.has('ArrowDown')) forward -= 1;
        if (keys.has('KeyD') || keys.has('ArrowRight')) right += 1;
        if (keys.has('KeyA') || keys.has('ArrowLeft')) right -= 1;
        if (keys.has('Space') || keys.has('KeyE')) up += 1;
        if (keys.has('KeyC') || keys.has('ControlLeft') || keys.has('KeyQ')) up -= 1;
        const boost = keys.has('ShiftLeft') || keys.has('ShiftRight');
        return { forward, right, up, boost };
      },
      onTickSimulation: (dt) => {
        const keys = keysPressedRef.current;
        const inFreeCam = cameraModeRef.current === 'free-fly';
        let rudderInput: number = inFreeCam ? 0 : virtualSteerRef.current;
        if (!inFreeCam) {
          if (keys.has('KeyA') || keys.has('ArrowLeft')) rudderInput -= 1;
          if (keys.has('KeyD') || keys.has('ArrowRight')) rudderInput += 1;
        }
        rudderInput = clamp(rudderInput, -1, 1);

        let next = stepSimulationWithAccumulator(simRef.current, physAccumRef, dt, { rudderInput });

        // Continuous sheet trimming via Q / E (disabled while flying free camera)
        if (!inFreeCam) {
          if (keys.has('KeyQ')) {
            next = { ...next, mainsheetPct: clamp(next.mainsheetPct - 35 * dt, 5, 100) };
          }
          if (keys.has('KeyE')) {
            next = { ...next, mainsheetPct: clamp(next.mainsheetPct + 35 * dt, 5, 100) };
          }
        }

        simRef.current = next;
        const paused = screenRef.current !== 'playing';
        audio.updateAtmosphere(
          next.weather.trueWindSpeedKts,
          next.boatSpeedKts,
          next.weather.rainIntensity,
          paused,
          next.heelDeg,
          next.isLuffing,
        );
        const engineSpec = BOAT_SPECS[next.boatId].engine;
        audio.updateEngineAudio(
          Boolean(next.engine?.running),
          next.engine?.rpm ?? 0,
          engineSpec.maxRpm,
          engineSpec.type,
          paused,
        );
        const isCroatia = isCroatiaPassage(next.passage.fromHubId, next.passage.toHubId);
        const distEdgeNm = Math.min(
          next.passage.xNm,
          Math.max(0, next.passage.totalDistanceNm - next.passage.xNm),
        );
        const nearShore01 = isCroatia
          ? Math.max(0.25, 1 - distEdgeNm / 5)
          : Math.max(0, 1 - distEdgeNm / 2.5);
        audio.setCoastalProximity(nearShore01, next.weather.timeOfDayHours, paused);
        syncHarbourAudioCues(next, audio, paused);

        const now = performance.now();
        if (now - lastHudSyncRef.current >= 100) {
          lastHudSyncRef.current = now;
          setSim(next);
        }
      },
    });
    sceneControllerRef.current = controller;
    (window as unknown as { __meridianScene?: SailingSceneController }).__meridianScene = controller;

    return () => {
      sceneControllerRef.current = null;
      delete (window as unknown as { __meridianScene?: SailingSceneController }).__meridianScene;
      controller.dispose();
      audio.dispose();
    };
  }, []);

  // Keyboard listener (WASD/Arrows, Q/E, R, V, H, Esc/P, Enter/Space on title)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) {
        return;
      }

      if (screenRef.current === 'title') {
        if (e.code === 'Enter' || e.code === 'Space') {
          e.preventDefault();
          handleStart();
        }
        return;
      }

      if (e.code === 'Escape' || e.code === 'KeyP') {
        e.preventDefault();
        if (worldChartOpen) {
          setWorldChartOpen(false);
          return;
        }
        if (chandleryOpen) {
          setChandleryOpen(false);
          return;
        }
        if (screenRef.current === 'playing') {
          setScreenState('paused');
        } else if (screenRef.current === 'paused') {
          setScreenState('playing');
        }
        return;
      }

      if (screenRef.current !== 'playing') return;

      if (!e.repeat) {
        if (e.code === 'KeyV') {
          setCameraMode((prev) =>
            prev === 'third-person'
              ? 'first-person-helm'
              : prev === 'first-person-helm'
                ? 'first-person-cabin'
                : prev === 'first-person-cabin'
                  ? 'free-fly'
                  : 'third-person',
          );
        } else if (e.code === 'KeyH') {
          setDockCollapsed((prev) => !prev);
        } else if (e.code === 'KeyR') {
          handleCycleReef();
        } else if (e.code === 'KeyX') {
          handleToggleEngine();
        } else if (e.code === 'BracketRight') {
          const curPct = simRef.current.engine?.throttlePct ?? 0;
          handleSetEngineThrottle(clamp(curPct + 25, -100, 100));
        } else if (e.code === 'BracketLeft') {
          const curPct = simRef.current.engine?.throttlePct ?? 0;
          handleSetEngineThrottle(clamp(curPct - 25, -100, 100));
        }
      }
      if (e.code === 'Space' && cameraModeRef.current === 'free-fly') {
        e.preventDefault();
      }

      keysPressedRef.current.add(e.code);
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keysPressedRef.current.delete(e.code);
    };

    const releaseAllKeys = () => {
      keysPressedRef.current.clear();
      virtualSteerRef.current = 0;
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', releaseAllKeys);
    document.addEventListener('visibilitychange', releaseAllKeys);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', releaseAllKeys);
      document.removeEventListener('visibilitychange', releaseAllKeys);
    };
  }, [chandleryOpen, handleCycleReef, handleSetEngineThrottle, handleStart, handleToggleEngine, worldChartOpen]);

  const handleLaunchPassage = useCallback(
    (from: WorldHub, to: WorldHub) => {
      const prev = simRef.current;
      const fresh = createInitialSimulationState(prev.boatId, from, to);
      const merged: SimulationState = {
        ...fresh,
        simRealism: prev.simRealism,
        inventory: prev.inventory,
        wear: prev.wear,
        passage: {
          ...fresh.passage,
          visitedHubIds: Array.from(new Set([...prev.passage.visitedHubIds, from.id])),
          monthOfYear: prev.passage.monthOfYear,
        },
      };
      physAccumRef.current = 0;
      commitSim(ensureHarbourOnState(merged, isHarbourEnabled()));
      setScreenState('playing');
    },
    [commitSim],
  );

  const handleCompletePassage = useCallback(() => {
    const { state } = settlePassageCompletion(simRef.current);
    commitSim(state);
    setScreenState('gameover');
  }, [commitSim]);

  return (
    <div className="relative w-screen h-screen overflow-hidden bg-slate-950">
      {/* Isolated WebGL Three.js Canvas Mount */}
      <div
        ref={canvasMountRef}
        data-testid="ocean-canvas"
        className="fixed inset-0 w-full h-full"
      />

      {screenState === 'title' && (
        <TitleScreen
          selectedBoat={sim.boatId}
          selectedExterior={sim.exteriorModelId}
          onSelectBoat={(boat: BoatId) => {
            const fresh = createInitialSimulationState(boat);
            commitSim({
              ...fresh,
              inventory: simRef.current.inventory,
            });
          }}
          onSelectExterior={(modelId: ExteriorModelId) => {
            commitSim({
              ...simRef.current,
              exteriorModelId: modelId,
            });
          }}
          onStart={handleStart}
          onOpenWorldChart={() => setWorldChartOpen(true)}
        />
      )}

      {screenState === 'playing' && (
        <SailingHUD
          sim={sim}
          cameraMode={cameraMode}
          cabinStation={cabinStation}
          muted={muted}
          dockCollapsed={dockCollapsed}
          touchPadEnabled={touchPadEnabled}
          hoverTooltip={hoverTooltip}
          oceanStats={oceanStats}
          oceanPreference={oceanPreference}
          showFrameTime={showFrameTime}
          onSetOceanPreference={(pref) => {
            setOceanPreference(pref);
            try {
              localStorage.setItem(OCEAN_PREF_KEY, pref);
            } catch {
              // Ignore storage errors
            }
            sceneControllerRef.current?.setOceanPreference(pref);
          }}
          onSetExteriorModel={(modelId) => {
            commitSim({
              ...simRef.current,
              exteriorModelId: modelId,
              lastLogEntry: `Exterior hull model set to ${EXTERIOR_MODELS[modelId].label}.`,
            });
          }}
          onToggleShowFrameTime={() => setShowFrameTime((v) => !v)}
          onToggleDock={() => setDockCollapsed((v) => !v)}
          onToggleTouchPad={() => setTouchPadEnabled((v) => !v)}
          onSetCameraMode={(m) => setCameraMode(m)}
          onSelectCabinStation={handleSelectCabinStation}
          onToggleMute={() => {
            const next = !muted;
            setMuted(next);
            audioRef.current?.setMuted(next);
          }}
          onPause={() => setScreenState('paused')}
          onOpenWorldChart={() => setWorldChartOpen(true)}
          onOpenChandlery={() => setChandleryOpen(true)}
          onHoldSteer={(dir) => {
            virtualSteerRef.current = dir;
          }}
          onSteerStep={(deltaDeg) => {
            const prev = simRef.current;
            const nextHeading = (prev.headingDeg + deltaDeg + 360) % 360;
            const nextTarget =
              prev.autopilotMode === 'compass'
                ? nextHeading
                : prev.autopilotMode === 'windvane'
                  ? normalizeAngle180(prev.autopilotTargetDeg - deltaDeg)
                  : prev.autopilotTargetDeg;
            commitSim({
              ...prev,
              headingDeg: nextHeading,
              autopilotTargetDeg: nextTarget,
              rudderAngleDeg: clamp(deltaDeg * 2, -32, 32),
            });
          }}
          onSetMainsheet={(pct) => {
            audioRef.current?.playWinchRatchet();
            commitSim({ ...simRef.current, mainsheetPct: clamp(pct, 5, 100) });
          }}
          onSetJibsheet={(pct) => {
            audioRef.current?.playWinchRatchet();
            commitSim({ ...simRef.current, jibsheetPct: clamp(pct, 5, 100) });
          }}
          onToggleMainsail={() => {
            audioRef.current?.playWinchRatchet();
            commitSim(toggleMainsail(simRef.current));
          }}
          onToggleJib={() => {
            audioRef.current?.playWinchRatchet();
            const prev = simRef.current;
            commitSim({ ...prev, jibDeployed: !prev.jibDeployed });
          }}
          onToggleStaysail={() => {
            audioRef.current?.playWinchRatchet();
            const prev = simRef.current;
            commitSim({
              ...prev,
              staysailDeployed: !prev.staysailDeployed,
              lastLogEntry: !prev.staysailDeployed ? 'Cutter staysail hoisted.' : 'Cutter staysail furled.',
            });
          }}
          onSetReef={handleCycleReef}
          onSetSimRealism={(val) => {
            commitSim({ ...simRef.current, simRealism: val });
          }}
          onSetAutopilot={handleSetAutopilot}
          onSetTimeCompression={(spd) => {
            commitSim({ ...simRef.current, timeCompression: spd });
          }}
          onSetManualWind={(patch) => {
            commitSim(setManualWeatherWind(simRef.current, patch));
          }}
          onSleepWatch={(hours) => {
            const { state } = simulateWatchSleep(simRef.current, hours);
            commitSim(state);
          }}
          onTriggerSquallDemo={() => {
            const stepped = stepSimulation(simRef.current, 0.05, { forceSquall: true });
            commitSim({
              ...stepped,
              weather: {
                ...stepped.weather,
                phase: 'squall',
                barometerHpa: 999,
                barometerTrend: 'Falling Rapidly',
                cloudCover: 0.96,
                rainIntensity: 0.9,
                trueWindSpeedKts: 31,
                gustSpeedKts: 36,
                waveHeightM: 2.9,
                squallTriggered: true,
                forecastText:
                  'ACTIVE SQUALL: 36 kt gusts and steep beam chop! Reef mainsail to Reef 1 or Reef 2.',
              },
              alertMessage:
                'Squall front hit! Gusts 36 kts — reef mainsail now to reduce heel and sail wear.',
            });
          }}
          onToggleElectrical={handleToggleElectrical}
          onToggleEngine={handleToggleEngine}
          onSetEngineThrottle={handleSetEngineThrottle}
          onToggleAnchor={handleToggleAnchor}
          onSetRodeLength={(meters) => {
            const prev = simRef.current;
            commitSim({
              ...prev,
              anchor: { ...prev.anchor, rodeLengthM: meters },
            });
          }}
          onCompletePassage={handleCompletePassage}
          onHarbourAction={(action) => {
            commitSim(applyHarbourHudAction(simRef.current, action, audioRef.current));
          }}
        />
      )}

      <StatusModal
        screenState={screenState}
        sim={sim}
        onResume={() => setScreenState('playing')}
        onRestart={() => {
          physAccumRef.current = 0;
          const fromH = HANDCRAFTED_HUBS.find((h) => h.id === sim.passage.fromHubId);
          const toH = HANDCRAFTED_HUBS.find((h) => h.id === sim.passage.toHubId);
          const fresh = createInitialSimulationState(sim.boatId, fromH, toH);
          commitSim(
            ensureHarbourOnState(
              {
                ...fresh,
                simRealism: sim.simRealism,
                inventory: sim.inventory,
              },
              isHarbourEnabled(),
            ),
          );
          setScreenState('playing');
        }}
        onReturnTitle={() => setScreenState('title')}
        onOpenWorldChart={() => setWorldChartOpen(true)}
        onResolveDistress={() => {
          audioRef.current?.playSwitchClick();
          physAccumRef.current = 0;
          commitSim(resolveDistressRecovery(simRef.current));
        }}
      />

      <WorldChartModal
        open={worldChartOpen}
        currentFromId={sim.passage.fromHubId}
        currentToId={sim.passage.toHubId}
        visitedHubIds={sim.passage.visitedHubIds}
        monthOfYear={sim.passage.monthOfYear}
        currentBoatId={sim.boatId}
        coins={sim.inventory.coins}
        onClose={() => setWorldChartOpen(false)}
        onSelectMonth={(month) => {
          const prev = simRef.current;
          commitSim({
            ...prev,
            passage: { ...prev.passage, monthOfYear: month },
          });
        }}
        onLaunchPassage={handleLaunchPassage}
        onSwitchBoat={(boat) => {
          commitSim(switchOrPurchaseBoat(simRef.current, boat));
        }}
      />

      <ChandleryModal
        open={chandleryOpen}
        sim={sim}
        onClose={() => setChandleryOpen(false)}
        onBuyItem={(itemId) => {
          audioRef.current?.playSwitchClick();
          commitSim(buyChandleryItem(simRef.current, itemId));
        }}
        onTopUpLocker={() => {
          audioRef.current?.playSwitchClick();
          commitSim(topUpLockerForPassage(simRef.current));
        }}
        onApplyRepair={(itemId) => {
          audioRef.current?.playWinchRatchet();
          commitSim(applySparePartRepair(simRef.current, itemId));
        }}
        onSwitchBoat={(boat) => {
          audioRef.current?.playSwitchClick();
          commitSim(switchOrPurchaseBoat(simRef.current, boat));
        }}
        onAcceptContract={(contract) => {
          audioRef.current?.playSwitchClick();
          commitSim(acceptCharterContract(simRef.current, contract));
        }}
        onUpdateVesselCfg={(patch) => {
          commitSim(updateVesselCfg(simRef.current, patch));
        }}
        onResetVesselCfg={() => {
          audioRef.current?.playSwitchClick();
          commitSim(resetVesselCfg(simRef.current));
        }}
      />

      <HarbourOfficeModal
        sim={sim}
        onClose={() => commitSim(closeHarbourOffice(simRef.current))}
        onSelectTab={(tab) => commitSim(setHarbourOfficeTab(simRef.current, tab))}
        onBuyItem={(itemId) => {
          audioRef.current?.playSwitchClick();
          commitSim(buyHarbourOfficeItem(simRef.current, itemId));
        }}
        onTopUpLocker={() => {
          audioRef.current?.playSwitchClick();
          commitSim(topUpFromHarbourOffice(simRef.current));
        }}
        onAcceptContract={(contract) => {
          audioRef.current?.playSwitchClick();
          commitSim(acceptHarbourPassengerContract(simRef.current, contract));
        }}
        onRestAshore={() => {
          audioRef.current?.playSwitchClick();
          commitSim(restAshoreUntilMorning(simRef.current));
        }}
        onCastOff={() => {
          audioRef.current?.playWinchRatchet();
          commitSim(castOffFromHarbourOffice(simRef.current));
        }}
        onReturnAndWeighAnchor={() => {
          audioRef.current?.playAnchorDrop();
          commitSim(returnToBoatAndWeighAnchor(simRef.current));
        }}
      />
    </div>
  );
}
