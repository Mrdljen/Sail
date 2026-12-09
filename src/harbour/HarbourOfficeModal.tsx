import { useMemo } from 'react';
import { Anchor, BookOpen, CloudSun, Package, Ship, Users, X } from 'lucide-react';
import { CHANDLERY_ITEMS } from '../sim/boats';
import { estimatePassageStock } from '../sim/physics';
import type { CharterContract, SimulationState } from '../types/sailing';
import {
  computeTenderDeliveryFee,
  formatHarbourWeatherBulletin,
  listHarbourContracts,
} from './harbourOffice';
import type { HarbourOfficeState } from './types';

export interface HarbourOfficeModalProps {
  sim: SimulationState;
  onClose: () => void;
  onSelectTab: (tab: HarbourOfficeState['activeTab']) => void;
  onBuyItem: (itemId: string) => void;
  onTopUpLocker: () => void;
  onAcceptContract: (contract: CharterContract) => void;
  onRestAshore: () => void;
  onCastOff: () => void;
  onReturnAndWeighAnchor: () => void;
}

export function HarbourOfficeModal({
  sim,
  onClose,
  onSelectTab,
  onBuyItem,
  onTopUpLocker,
  onAcceptContract,
  onRestAshore,
  onCastOff,
  onReturnAndWeighAnchor,
}: HarbourOfficeModalProps) {
  const contracts = useMemo(
    () => listHarbourContracts(sim),
    [sim],
  );
  const stock = useMemo(() => estimatePassageStock(sim), [sim]);

  const harbour = sim.harbour;
  if (!harbour?.enabled || !harbour.office.open) return null;

  const viaDinghy = harbour.office.viaDinghy;
  const activeTab = harbour.office.activeTab;
  const bulletin = formatHarbourWeatherBulletin(sim);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="harbour-office-title"
    >
      <div className="w-full max-w-4xl max-h-[88vh] bg-slate-950 border border-slate-700 rounded-2xl shadow-2xl flex flex-col overflow-hidden text-slate-100">
        {/* Header */}
        <div className="flex items-center justify-between gap-4 px-5 py-3.5 border-b border-slate-800 bg-slate-900">
          <div>
            <h2 id="harbour-office-title" className="text-base font-semibold text-white">
              {harbour.activePortName ?? 'Harbour Office'} — Captain&apos;s Port Desk
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              {viaDinghy
                ? 'Arrived via Dinghy Tender · Full shore services active (fuel/spares carry small tender delivery fee)'
                : 'Berthed Alongside / Stern-to · Zero delivery fees & shore power connected'}
            </p>
          </div>
          <div className="flex items-center gap-3">
            <span className="font-mono-tabular text-sm font-semibold text-amber-300">
              {Math.round(sim.inventory.coins)} cr
            </span>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Harbour Office"
              className="p-2 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div
          className="flex flex-wrap items-center gap-1.5 px-5 py-2.5 border-b border-slate-800 bg-slate-900/60"
          role="tablist"
          aria-label="Harbour Office Sections"
        >
          {(
            [
              { id: 'supplies', label: 'Supplies & Fuel', icon: Package },
              { id: 'passengers', label: 'Passengers & Charters', icon: Users },
              { id: 'weather', label: 'Weather & Rest Ashore', icon: CloudSun },
              { id: 'logbook', label: 'Logbook & Departure', icon: BookOpen },
            ] as Array<{ id: HarbourOfficeState['activeTab']; label: string; icon: typeof Package }>
          ).map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onSelectTab(t.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 cursor-pointer transition-colors ${
                  active
                    ? 'bg-amber-500 text-slate-950 font-semibold'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                {t.label}
              </button>
            );
          })}
        </div>

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {activeTab === 'supplies' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl bg-slate-900 border border-slate-800">
                <div className="text-xs space-y-0.5">
                  <div className="font-semibold text-slate-100">
                    Next Leg Locker Status: {stock.ready ? 'Ready to Sail' : `Shortages: ${stock.shortages.join(', ')}`}
                  </div>
                  <div className="text-slate-400 font-mono-tabular">
                    Water {Math.round(sim.electrical.waterLiters)}L · Fuel {sim.electrical.fuelLiters.toFixed(1)}L · Provisions {sim.electrical.provisionsDays.toFixed(1)}d
                  </div>
                </div>
                {stock.topUpCostCr > 0 && (
                  <button
                    type="button"
                    onClick={onTopUpLocker}
                    className="px-3.5 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-semibold cursor-pointer"
                  >
                    Top Up Passage ({stock.topUpCostCr} cr{viaDinghy ? ' +6 cr dinghy' : ''})
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {CHANDLERY_ITEMS.map((item) => {
                  const quote = computeTenderDeliveryFee(item.price, item.category, viaDinghy);
                  const canAfford = sim.inventory.coins >= quote.totalCoins;
                  return (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-900/90 border border-slate-800"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-white truncate">{item.name}</div>
                        <div className="text-[11px] text-slate-400 truncate">{item.description}</div>
                        {quote.feeCoins > 0 && (
                          <div className="text-[10px] text-amber-300 mt-0.5">
                            Includes +{quote.feeCoins} cr dinghy tender delivery
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        disabled={!canAfford}
                        onClick={() => onBuyItem(item.id)}
                        className={`shrink-0 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                          canAfford
                            ? 'bg-sky-500 hover:bg-sky-400 text-slate-950'
                            : 'bg-slate-800 text-slate-500 cursor-not-allowed'
                        }`}
                      >
                        {quote.totalCoins} cr
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {activeTab === 'passengers' && (
            <div className="space-y-3">
              <p className="text-xs text-slate-300">
                {viaDinghy
                  ? 'Registered charter guests & coastal passengers board via harbour launch or dinghy tender.'
                  : 'Passengers and provisions load directly across the gangplank at this berth.'}
              </p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {contracts.map((c) => {
                  const active = sim.inventory.activeContract?.id === c.id;
                  return (
                    <div
                      key={c.id}
                      className={`p-3.5 rounded-xl border ${
                        active ? 'bg-emerald-950/40 border-emerald-500/60' : 'bg-slate-900 border-slate-800'
                      }`}
                    >
                      <div className="text-xs font-semibold text-white">{c.title}</div>
                      <div className="text-[11px] text-slate-400 mt-1">
                        Destination: {c.toName} · {c.distanceNm} NM · Reward {c.rewardCr} cr
                      </div>
                      <div className="mt-2.5">
                        <button
                          type="button"
                          disabled={active}
                          onClick={() => onAcceptContract(c)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                            active
                              ? 'bg-emerald-700/60 text-emerald-100 cursor-default'
                              : 'bg-amber-500 hover:bg-amber-400 text-slate-950'
                          }`}
                        >
                          {active ? 'Contract Active' : 'Accept Charter / Board'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {activeTab === 'weather' && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-slate-900 border border-slate-800 space-y-1.5">
                <div className="text-xs font-semibold text-sky-300">Harbourmaster Synoptic Bulletin</div>
                <div className="text-sm font-mono-tabular text-white">{bulletin}</div>
                <div className="text-xs text-slate-400">{sim.weather.forecastText}</div>
              </div>

              <div className="p-4 rounded-xl bg-slate-900 border border-slate-800 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="text-xs font-semibold text-white">Rest Ashore Until 07:00 Morning Window</div>
                  <div className="text-xs text-slate-400">
                    {viaDinghy
                      ? 'Anchored off quay — zero slip fee, advances watch to calm dawn conditions.'
                      : 'Overnight marina berth (18 cr) — tops up 12V house batteries from shore power & resets dawn window.'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onRestAshore}
                  className="px-4 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-semibold cursor-pointer"
                >
                  Rest Until 07:00 {viaDinghy ? '(Free)' : '(18 cr)'}
                </button>
              </div>
            </div>
          )}

          {activeTab === 'logbook' && (
            <div className="space-y-3">
              <div className="p-4 rounded-xl bg-slate-900 border border-slate-800 space-y-2 text-xs">
                <div className="font-semibold text-white">Captain&apos;s Harbour Log</div>
                <div className="text-slate-300">Latest Entry: {sim.lastLogEntry}</div>
                <div className="text-slate-400 font-mono-tabular">
                  Route: {sim.passage.fromName} → {sim.passage.toName} · Logged {sim.passage.distanceSailedNm.toFixed(1)} NM · Charters Completed: {sim.inventory.totalChartersCompleted}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer Departure Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 border-t border-slate-800 bg-slate-900">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 cursor-pointer"
          >
            Back to Vessel
          </button>

          {viaDinghy ? (
            <button
              type="button"
              onClick={onReturnAndWeighAnchor}
              className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Anchor className="w-3.5 h-3.5" aria-hidden="true" />
              Return to Boat &amp; Weigh Anchor
            </button>
          ) : (
            <button
              type="button"
              onClick={onCastOff}
              className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Ship className="w-3.5 h-3.5" aria-hidden="true" />
              Cast Off All Lines
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
