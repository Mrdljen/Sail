import { CHANDLERY_ITEMS, generatePortContracts } from '../sim/boats';
import { acceptCharterContract, buyChandleryItem, topUpLockerForPassage } from '../sim/physics';
import type { CharterContract, LockerCategory, SimulationState } from '../types/sailing';
import { castOffLines } from './harbourStateMachine';
import { HARBOUR_TUNING } from './tuning';
import type { HarbourOfficeState } from './types';

export function computeTenderDeliveryFee(
  basePrice: number,
  category: LockerCategory | undefined,
  viaDinghy: boolean,
): { totalCoins: number; feeCoins: number } {
  if (!viaDinghy) {
    return { totalCoins: basePrice, feeCoins: 0 };
  }
  const heavySupply = category === 'fuel' || category === 'spares' || category === 'water';
  if (!heavySupply) {
    return { totalCoins: basePrice, feeCoins: 0 };
  }
  const scaled = Math.round(basePrice * HARBOUR_TUNING.dinghyDeliveryFeeMult);
  const feeCoins = Math.max(HARBOUR_TUNING.dinghyFlatFeeCoins, scaled - basePrice);
  return {
    totalCoins: basePrice + feeCoins,
    feeCoins,
  };
}

export function openHarbourOffice(
  sim: SimulationState,
  viaDinghy: boolean,
): SimulationState {
  if (!sim.harbour?.enabled) return sim;
  if (viaDinghy) {
    if (!sim.anchor.deployed || sim.anchor.dragging || !sim.harbour.dinghy.eligible) {
      return sim;
    }
    return {
      ...sim,
      passage: {
        ...sim.passage,
        elapsedHours: sim.passage.elapsedHours + HARBOUR_TUNING.dinghyRideHours,
      },
      harbour: {
        ...sim.harbour,
        dinghy: { ...sim.harbour.dinghy, ashore: true },
        office: {
          ...sim.harbour.office,
          open: true,
          viaDinghy: true,
        },
        statusNote: `Rowed dinghy ashore to ${sim.harbour.activePortName ?? 'Harbour'}.`,
      },
      lastLogEntry: `Took tender ashore at ${sim.harbour.activePortName ?? 'harbour'}.`,
    };
  }

  return {
    ...sim,
    harbour: {
      ...sim.harbour,
      office: {
        ...sim.harbour.office,
        open: true,
        viaDinghy: false,
      },
    },
  };
}

export function closeHarbourOffice(sim: SimulationState): SimulationState {
  if (!sim.harbour) return sim;
  return {
    ...sim,
    harbour: {
      ...sim.harbour,
      dinghy: { ...sim.harbour.dinghy, ashore: false },
      office: { ...sim.harbour.office, open: false },
    },
  };
}

export function setHarbourOfficeTab(
  sim: SimulationState,
  tab: HarbourOfficeState['activeTab'],
): SimulationState {
  if (!sim.harbour) return sim;
  return {
    ...sim,
    harbour: {
      ...sim.harbour,
      office: { ...sim.harbour.office, activeTab: tab },
    },
  };
}

export function buyHarbourOfficeItem(
  sim: SimulationState,
  itemId: string,
): SimulationState {
  const viaDinghy = Boolean(sim.harbour?.office.viaDinghy);
  const item = CHANDLERY_ITEMS.find((i) => i.id === itemId);
  if (!item) return sim;

  const { totalCoins, feeCoins } = computeTenderDeliveryFee(
    item.price,
    item.category,
    viaDinghy,
  );
  if (sim.inventory.coins < totalCoins) {
    return {
      ...sim,
      alertMessage: `Need ${totalCoins} cr (incl. ${feeCoins} cr dinghy delivery) for ${item.name}.`,
    };
  }

  const next = buyChandleryItem(sim, itemId);
  if (next === sim || feeCoins <= 0) return next;
  return {
    ...next,
    inventory: {
      ...next.inventory,
      coins: Math.max(0, next.inventory.coins - feeCoins),
      totalRunningCostsCr: next.inventory.totalRunningCostsCr + feeCoins,
    },
    lastLogEntry: `${next.lastLogEntry} (+${feeCoins} cr dinghy tender delivery)`,
  };
}

export function topUpFromHarbourOffice(sim: SimulationState): SimulationState {
  const viaDinghy = Boolean(sim.harbour?.office.viaDinghy);
  const next = topUpLockerForPassage(sim);
  if (!viaDinghy || next === sim) return next;
  const tenderFee = HARBOUR_TUNING.dinghyFlatFeeCoins;
  if (next.inventory.coins < tenderFee) return next;
  return {
    ...next,
    inventory: {
      ...next.inventory,
      coins: next.inventory.coins - tenderFee,
      totalRunningCostsCr: next.inventory.totalRunningCostsCr + tenderFee,
    },
  };
}

export function acceptHarbourPassengerContract(
  sim: SimulationState,
  contract: CharterContract,
): SimulationState {
  return acceptCharterContract(sim, contract);
}

export function listHarbourContracts(sim: SimulationState): CharterContract[] {
  return generatePortContracts(sim.passage.fromHubId, sim.passage.toHubId, sim.boatId);
}

export function restAshoreUntilMorning(sim: SimulationState): SimulationState {
  if (!sim.harbour) return sim;
  const viaDinghy = sim.harbour.office.viaDinghy;
  const berthFeeCr = viaDinghy ? 0 : 18;
  if (sim.inventory.coins < berthFeeCr) {
    return {
      ...sim,
      alertMessage: `Insufficient coins (${berthFeeCr} cr overnight marina slip fee).`,
    };
  }

  const curHour = sim.weather.timeOfDayHours;
  const hoursToSeven =
    curHour < HARBOUR_TUNING.restWakeHour
      ? HARBOUR_TUNING.restWakeHour - curHour
      : 24 - curHour + HARBOUR_TUNING.restWakeHour;

  return {
    ...sim,
    inventory: {
      ...sim.inventory,
      coins: Math.max(0, sim.inventory.coins - berthFeeCr),
      totalRunningCostsCr: sim.inventory.totalRunningCostsCr + berthFeeCr,
    },
    electrical: {
      ...sim.electrical,
      batteryAh: viaDinghy ? sim.electrical.batteryAh : sim.electrical.batteryCapacityAh,
    },
    weather: {
      ...sim.weather,
      timeOfDayHours: HARBOUR_TUNING.restWakeHour,
      phase: 'trade-winds',
      barometerHpa: 1018,
      barometerTrend: 'Steady',
      rainIntensity: 0,
      squallTriggered: false,
      forecastText: 'Clear morning window in harbour — light coastal breeze.',
    },
    passage: {
      ...sim.passage,
      elapsedHours: sim.passage.elapsedHours + hoursToSeven,
    },
    harbour: {
      ...sim.harbour,
      office: {
        ...sim.harbour.office,
        lastRestDayHour: HARBOUR_TUNING.restWakeHour,
      },
      statusNote: viaDinghy
        ? 'Rested ashore — calm 07:00 morning window.'
        : `Overnight marina slip (${berthFeeCr} cr) — shore power topped 12V bank.`,
    },
    lastLogEntry: viaDinghy
      ? 'Rested ashore overnight at anchor.'
      : `Moored overnight at marina quay (${berthFeeCr} cr) & recharged batteries.`,
  };
}

export function returnToBoatAndWeighAnchor(sim: SimulationState): SimulationState {
  if (!sim.harbour) return sim;
  return {
    ...sim,
    anchor: {
      ...sim.anchor,
      deployed: false,
      dragging: false,
    },
    passage: {
      ...sim.passage,
      elapsedHours: sim.passage.elapsedHours + HARBOUR_TUNING.dinghyRideHours,
    },
    harbour: {
      ...sim.harbour,
      phase: 'approach',
      dinghy: {
        ...sim.harbour.dinghy,
        eligible: false,
        ashore: false,
      },
      office: {
        ...sim.harbour.office,
        open: false,
        viaDinghy: false,
      },
      statusNote: 'Returned via dinghy and weighed anchor.',
    },
    lastLogEntry: 'Returned via tender & weighed anchor to get underway.',
  };
}

export function castOffFromHarbourOffice(sim: SimulationState): SimulationState {
  if (!sim.harbour) return sim;
  return {
    ...sim,
    harbour: castOffLines(sim.harbour),
    lastLogEntry: `Cast off dock lines at ${sim.harbour.activePortName ?? 'harbour'}.`,
  };
}

export function formatHarbourWeatherBulletin(sim: SimulationState): string {
  const wd = Math.round(sim.weather.trueWindDirDeg).toString().padStart(3, '0');
  const ws = Math.round(sim.weather.trueWindSpeedKts);
  const gust = Math.round(sim.weather.gustSpeedKts);
  const hpa = Math.round(sim.weather.barometerHpa);
  return `${wd}° at ${ws} kt (gusts ${gust} kt) · Barometer ${hpa} hPa (${sim.weather.barometerTrend}) · Sea ${sim.weather.waveHeightM.toFixed(1)}m`;
}
