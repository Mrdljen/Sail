/**
 * Tunable harbour docking, mooring line, fender, and dinghy constants.
 * Non-reference values are documented in TUNING_GUESSES.md.
 */
export const HARBOUR_TUNING = {
  /** Radius from active port center where VHF approach & dock life activate (m) */
  harbourZoneRadiusM: 1200,
  /** Maximum distance from active port dinghy landing where "Go Ashore (Dinghy)" unlocks (m) */
  dinghyMaxDistM: 600,
  /** Maximum closing/entry speed for safe stern-to docking & Arcade capture (kt) */
  maxDockingSpeedKts: 1.6,
  /** Gentle Arcade auto-capture closing speed ceiling (kt) */
  arcadeAutoCaptureSpeedKts: 0.65,
  /** Ideal stern-to gap between transom and stone quay wall (m) */
  sternToQuayGapM: 1.6,
  /** Alignment capture box lateral half-width (m) */
  captureBoxWidthM: 3.4,
  /** Alignment capture box fore/aft longitudinal tolerance (m) */
  captureBoxLengthM: 4.5,
  /** Alignment capture box yaw tolerance (deg) */
  captureBoxYawDeg: 22,
  /** Hooke spring stiffness for double-braid nylon dock lines (N / m stretch) */
  lineStiffnessNPerM: 3200,
  /** Damping coefficient along line axis (N / (m/s)) */
  lineDampingNsPerM: 1400,
  /** Working amber warning threshold ratio (0..1 of breaking load) */
  lineAmberRatio: 0.58,
  /** Critical red threshold ratio (0..1 of breaking load) */
  lineRedRatio: 0.82,
  /** Base breaking load for 14mm cruising nylon dock lines (N) */
  lineBreakLoadN: 16500,
  /** Linear hull+mast windage drag area factor at bare poles in harbour (N / (m/s)^2) */
  barePoleWindageCoeff: 7.5,
  /** Quay fender spring contact stiffness (N / m penetration) */
  fenderStiffnessNPerM: 28000,
  /** Quay fender squeeze damping (N / (m/s)) */
  fenderDampingNsPerM: 7500,
  /** Speed threshold above which fender strike triggers audio/alert feedback (m/s) */
  fenderHardImpactMs: 0.55,
  /** Sim-time jump for row/outboard dinghy ashore & back (hours, 6 min) */
  dinghyRideHours: 0.1,
  /** Dinghy fuel/heavy-spares delivery fee multiplier vs 1.00 free alongside quay */
  dinghyDeliveryFeeMult: 1.12,
  /** Minimum flat dinghy tender surcharge on fuel/spares orders (coins) */
  dinghyFlatFeeCoins: 6,
  /** Mooring rest duration target morning hour */
  restWakeHour: 7.0,
} as const;
