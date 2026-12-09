export type BerthKind = 'stern-to' | 'alongside' | 'mooring-buoy' | 'fuel-quay';

export type HarbourPhase =
  | 'idle'
  | 'approach'
  | 'cleared'
  | 'aligning'
  | 'moored'
  | 'anchored_near_port';

export type MooringLineId = 'port-stern' | 'stbd-stern' | 'bow-lazy' | 'spring';

export type LineTensionBand = 'slack' | 'working' | 'amber' | 'red' | 'parted';

export type HarbourSignalLightState = 'green' | 'amber' | 'red';

export type MarineroPoseState = 'idle' | 'waving' | 'bollard-ready' | 'securing';

export interface WorldPointM {
  x: number;
  z: number;
}

export interface BerthSlot {
  id: string;
  portId: string;
  label: string;
  kind: BerthKind;
  /** Quay face or buoy world anchor X (meters) */
  quayWorldX: number;
  /** Quay face or buoy world anchor Z (meters) */
  quayWorldZ: number;
  /** Route-space coordinates for collision exemption & physics queries */
  routeXNm: number;
  routeZNm: number;
  /** Outward unit vector pointing from quay wall into harbor water */
  waterDirX: number;
  waterDirZ: number;
  /** Ideal boat compass heading (deg, 0=North, 90=East) when moored in berth */
  targetHeadingDeg: number;
  /** Ideal boat center world X when berthed (stern ~1.6m off quay or bow at buoy) */
  targetCenterX: number;
  /** Ideal boat center world Z when berthed */
  targetCenterZ: number;
  /** Usable berth width (m) */
  berthWidthM: number;
  /** Minimum water depth (m) */
  depthM: number;
  /** Neighbour slip offsets along quay tangent for live wave-synced boats */
  neighbourSlips: Array<{
    worldX: number;
    worldZ: number;
    headingDeg: number;
    lengthM: number;
    hullColorHex: number;
    phase: number;
  }>;
  occupied: boolean;
  hasShorePower: boolean;
}

export interface ActiveHarbourPort {
  id: string;
  name: string;
  region: 'croatia-main' | 'sibenik-navily' | 'trade-wind';
  hubId: string;
  chandleryTier: 1 | 2 | 3;
  /** Harbor center world coordinates (m) */
  centerWorldX: number;
  centerWorldZ: number;
  /** Harbor route-space coordinates (NM) */
  routeXNm: number;
  routeZNm: number;
  /** Harbour VHF approach radius (m) */
  harbourRadiusM: number;
  /** Exempt coastal collision radius around active quays (m) */
  berthExemptRadiusM: number;
  /** Dinghy landing world point */
  dinghyLandingX: number;
  dinghyLandingZ: number;
  /** Designated berths in this port */
  berths: BerthSlot[];
  /** Neighbouring stone wall plane for fender collision */
  quayWallPointX: number;
  quayWallPointZ: number;
  quayWaterDirX: number;
  quayWaterDirZ: number;
  quaySpanHalfM: number;
}

export interface MooringLineState {
  id: MooringLineId;
  label: string;
  secured: boolean;
  parted: boolean;
  /** Anchor bollard / buoy attachment in world meters */
  quayAnchorX: number;
  quayAnchorZ: number;
  /** Boat cleat attachment offset in boat-local coords (x=stbd, z=stern) */
  cleatLocalX: number;
  cleatLocalZ: number;
  /** Slack / target rope length (m) */
  restLengthM: number;
  /** Current straight-line distance (m) */
  currentLengthM: number;
  /** Tension force (N) */
  tensionN: number;
  /** Normalized 0..1 relative to breaking load */
  tensionRatio: number;
  band: LineTensionBand;
}

export interface BerthAlignmentTelemetry {
  distanceToBerthM: number;
  /** Signed lateral error relative to berth centerline (+ = starboard of slot) */
  lateralOffsetM: number;
  /** Signed stern-to-quay gap (m); positive means forward of target slot */
  sternGapM: number;
  /** Signed yaw error (-180..+180 deg) relative to target berth heading */
  yawErrorDeg: number;
  /** Closing speed toward berth target (+ = approaching, kt) */
  closingSpeedKts: number;
  inCaptureBox: boolean;
  withinCaptureSpeed: boolean;
}

export interface DinghyState {
  eligible: boolean;
  distanceToLandingM: number;
  ashore: boolean;
  /** Delivery surcharge multiplier (1.12 when anchored tender vs 1.00 alongside quay) */
  deliveryFeeMult: number;
  flatFeeCoins: number;
}

export interface HarbourOfficeState {
  open: boolean;
  viaDinghy: boolean;
  activeTab: 'supplies' | 'passengers' | 'weather' | 'logbook';
  lastRestDayHour: number | null;
}

export interface HarbourRuntimeState {
  enabled: boolean;
  phase: HarbourPhase;
  activePortId: string | null;
  activePortName: string | null;
  assignedBerthId: string | null;
  assignedBerthLabel: string | null;
  vhfCleared: boolean;
  crosswindLabel: string;
  signalLight: HarbourSignalLightState;
  marineroPose: MarineroPoseState;
  show3DReticle: boolean;
  hudMinimized: boolean;
  alignment: BerthAlignmentTelemetry | null;
  lines: MooringLineState[];
  lastFenderImpactMs: number;
  dinghy: DinghyState;
  office: HarbourOfficeState;
  statusNote: string | null;
}
