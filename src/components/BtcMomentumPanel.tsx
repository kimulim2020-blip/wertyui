import React, { useState } from 'react';
import type { BtcMomentumSnapshot, BtcStrategyStage } from '../../shared/types';

interface BtcMomentumPanelProps {
  snapshot: BtcMomentumSnapshot;
  busy: boolean;
  error: string | null;
  onStart: () => void;
  onStop: () => void;
  onTick: () => void;
  onSelectStage: (stage: BtcStrategyStage, confirmedBetaReview: boolean) => void;
}

function formatCountdown(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const BtcMomentumPanel: React.FC<BtcMomentumPanelProps> = ({
  snapshot,
  busy,
  error,
  onStart,
  onStop,
  onTick,
  onSelectStage,
}) => {
  const [confirmBetaReview, setConfirmBetaReview] = useState(false);
  const [localGateMessage, setLocalGateMessage] = useState<string | null>(null);
  const { config, activeWindow, openTrade, history, performance } = snapshot;
  const stakeUsd = config.effectiveStakeUsd;
  const minWinProfit = Number((stakeUsd * (config.minSettlementRoiPct / 100)).toFixed(2));
  const minEarlyProfit = Number((stakeUsd * (config.earlySaleRoiPct / 100)).toFixed(2));
  const displayedError = error ?? localGateMessage;

  return (
    <section
      aria-labelledby="btc-momentum-heading"
      className="rounded-xl border border-slate-200 bg-white p-6"
    >
      <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 id="btc-momentum-heading" className="text-base font-semibold text-slate-900">
            BTC 30-Second Momentum Entry Bot (5-Minute UP / DOWN)
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            Enters at T-{config.entryWindowSeconds}s on ±${config.minBtcMoveUsd} move from official Chainlink opening BTC price · Targets ≥ {config.minSettlementRoiPct}% winning settlement or ≥ {config.earlySaleRoiPct}% early sale.
          </p>
        </div>

        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <div className="flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setLocalGateMessage(null);
                onSelectStage('BETA', false);
              }}
              className={`rounded-md px-3 py-1 font-semibold whitespace-nowrap shrink-0 transition-colors ${
                config.stage === 'BETA'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Beta (Sim)
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (!performance.realStageUnlocked) {
                  setLocalGateMessage(
                    performance.realStageGateReason ?? 'Real trading gate not yet satisfied.'
                  );
                  return;
                }
                if (!confirmBetaReview) {
                  setLocalGateMessage(
                    'Check the Beta evaluation confirmation box below before activating Real live trading.'
                  );
                  return;
                }
                setLocalGateMessage(null);
                onSelectStage('REAL', confirmBetaReview);
              }}
              title={
                performance.realStageGateReason ??
                'Switch to live trades using truncated whole-dollar balance after verifying Beta evaluation'
              }
              className={`rounded-md px-3 py-1 font-semibold whitespace-nowrap shrink-0 transition-colors ${
                config.stage === 'REAL'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Real (Live)
            </button>
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={onTick}
            className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            Refresh Window
          </button>

          {snapshot.running ? (
            <button
              type="button"
              disabled={busy}
              onClick={onStop}
              className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-900 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              Stop BTC Bot
            </button>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={onStart}
              className="rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              Start BTC Bot
            </button>
          )}
        </div>
      </div>

      {displayedError && (
        <div
          role="alert"
          className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800"
        >
          {displayedError}
        </div>
      )}

      {snapshot.lastError && !displayedError && (
        <div
          role="alert"
          className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900"
        >
          Feed / Execution Note: {snapshot.lastError}
        </div>
      )}

      <div className="mb-5 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-950">
        <span className="font-semibold">Conditional ROI &amp; Stake Sizing: </span>
        Position sizing uses truncated whole-dollar balance ({config.stakeSizingRule}). The {config.minSettlementRoiPct}% minimum net profit (${minWinProfit.toFixed(2)} on ${stakeUsd} stake; early-sale {config.earlySaleRoiPct}% = ${minEarlyProfit.toFixed(2)}) applies only if the market resolves in the selected direction or hits an executable {config.earlySaleRoiPct}% bid exit. Reversal at expiry loses the entire ${stakeUsd} stake.
      </div>

      <div className="mb-5 grid grid-cols-2 gap-4 border-y border-slate-200 py-4 sm:grid-cols-3 lg:grid-cols-6">
        <div>
          <p className="text-xs text-slate-500">Runner &amp; Stage</p>
          <p className="mt-1 font-mono text-sm font-semibold text-slate-900">
            <span className={snapshot.running ? 'text-emerald-700' : 'text-slate-700'}>
              {snapshot.running ? 'ACTIVE' : 'PAUSED'}
            </span>{' '}
            · {config.stage} (${stakeUsd})
          </p>
        </div>
        <div>
          <p className="text-xs text-slate-500">Window Countdown</p>
          <p
            className={`mt-1 font-mono text-sm font-semibold tabular-nums ${
              activeWindow?.inEntryWindow ? 'text-emerald-700' : 'text-slate-900'
            }`}
          >
            {activeWindow ? `T-${formatCountdown(activeWindow.secondsRemaining)}` : '—'}
            {activeWindow?.inEntryWindow ? ' (Entry Window)' : ''}
          </p>
        </div>
        <div>
          <p className="text-xs text-slate-500">Official BTC Open</p>
          <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900">
            {activeWindow?.openBtcPrice !== null && activeWindow?.openBtcPrice !== undefined
              ? `$${activeWindow.openBtcPrice.toLocaleString(undefined, {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}`
              : 'Loading...'}
          </p>
        </div>
        <div>
          <p className="text-xs text-slate-500">Live BTC &amp; Delta</p>
          <p
            className={`mt-1 font-mono text-sm font-semibold tabular-nums ${
              activeWindow?.priceDeltaUsd !== null && activeWindow?.priceDeltaUsd !== undefined
                ? Math.abs(activeWindow.priceDeltaUsd) >= config.minBtcMoveUsd
                  ? 'text-emerald-700'
                  : 'text-slate-900'
                : 'text-slate-500'
            }`}
          >
            {activeWindow?.currentBtcPrice !== null && activeWindow?.currentBtcPrice !== undefined
              ? `$${activeWindow.currentBtcPrice.toLocaleString(undefined, {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}`
              : '—'}{' '}
            {activeWindow?.priceDeltaUsd !== null && activeWindow?.priceDeltaUsd !== undefined
              ? `(${activeWindow.priceDeltaUsd >= 0 ? '+' : ''}$${activeWindow.priceDeltaUsd.toFixed(2)})`
              : ''}
          </p>
        </div>
        <div>
          <p className="text-xs text-slate-500">UP / DOWN Best Ask</p>
          <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900">
            {activeWindow?.upBook?.bestAskPrice !== null &&
            activeWindow?.upBook?.bestAskPrice !== undefined
              ? `$${activeWindow.upBook.bestAskPrice.toFixed(3)}`
              : '—'}{' '}
            /{' '}
            {activeWindow?.downBook?.bestAskPrice !== null &&
            activeWindow?.downBook?.bestAskPrice !== undefined
              ? `$${activeWindow.downBook.bestAskPrice.toFixed(3)}`
              : '—'}
          </p>
        </div>
        <div>
          <p className="text-xs text-slate-500">Signal Trigger (±${config.minBtcMoveUsd})</p>
          <p className="mt-1 font-mono text-sm font-semibold text-slate-900">
            {activeWindow?.signalDirection ?? 'NEUTRAL'}
          </p>
        </div>
      </div>

      {activeWindow && (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-700">
          <div>
            <span className="font-mono font-semibold text-slate-900">{activeWindow.slug}</span>
            <span className="mx-2 text-slate-300">·</span>
            <span>{activeWindow.priceSource}</span>
          </div>
          <div className="font-mono text-slate-600">
            {activeWindow.entryEvaluationNote ?? 'Monitoring 5m BTC interval'}
          </div>
        </div>
      )}

      {openTrade && (
        <div className="mb-5 rounded-lg border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-xs text-emerald-950">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-semibold">
              Active Position: BUY {openTrade.direction} ({openTrade.stage} ${openTrade.stakeUsd}) ·{' '}
              <span className="font-mono tabular-nums">
                {openTrade.shares.toFixed(2)} shares @ ${openTrade.entryPrice.toFixed(4)}
              </span>
            </div>
            <div className="font-mono tabular-nums">
              Entry Δ {openTrade.entryBtcDeltaUsd >= 0 ? '+' : ''}${openTrade.entryBtcDeltaUsd.toFixed(2)} ·
              Current Bid Exit ROI:{' '}
              <span className="font-semibold">
                {openTrade.currentBidRoiPct !== null
                  ? `${openTrade.currentBidRoiPct >= 0 ? '+' : ''}${openTrade.currentBidRoiPct.toFixed(2)}%`
                  : 'Checking bids'}
              </span>{' '}
              (Target +{config.earlySaleRoiPct.toFixed(1)}% early sale or hold to settlement)
            </div>
          </div>
        </div>
      )}

      <div className="mb-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-slate-700">
            Performance &amp; Risk Metrics (Wins, Losses &amp; Drawdown)
          </h3>
          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
            <span className="font-mono tabular-nums">
              Beta Sample: {performance.betaSampleCount}/{config.minBetaSampleForReal} · Losses Observed:{' '}
              {performance.betaLossesObserved}
            </span>
            {config.stage === 'BETA' && (
              <label className="flex items-center gap-1.5 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={confirmBetaReview}
                  onChange={(e) => setConfirmBetaReview(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-slate-900"
                />
                Confirm Beta evaluation before Real mode
              </label>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4 rounded-lg border border-slate-200 bg-slate-50/60 p-4 sm:grid-cols-3 lg:grid-cols-5">
          <div>
            <p className="text-xs text-slate-500">Total Trades</p>
            <p className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900">
              {performance.totalTrades}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Winning · Losing</p>
            <p className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900">
              <span className="text-emerald-700">{performance.winningTrades}</span> ·{' '}
              <span className="text-red-700">{performance.losingTrades}</span>
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Win Rate</p>
            <p className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900">
              {performance.winRatePct.toFixed(1)}%
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Average Net ROI</p>
            <p
              className={`mt-1 font-mono text-base font-semibold tabular-nums ${
                performance.averageNetRoiPct >= 0 ? 'text-emerald-700' : 'text-red-700'
              }`}
            >
              {performance.averageNetRoiPct >= 0 ? '+' : ''}
              {performance.averageNetRoiPct.toFixed(2)}%
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Cumulative Net P&amp;L</p>
            <p
              className={`mt-1 font-mono text-base font-semibold tabular-nums ${
                performance.totalNetProfitUsd >= 0 ? 'text-emerald-700' : 'text-red-700'
              }`}
            >
              ${performance.totalNetProfitUsd.toFixed(2)}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Early-Sale Freq (3%)</p>
            <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900">
              {performance.earlySaleFrequencyPct.toFixed(1)}% ({performance.earlySaleCount})
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Settlement Freq</p>
            <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900">
              {performance.settlementFrequencyPct.toFixed(1)}% ({performance.settlementCount})
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Maximum Drawdown</p>
            <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-red-700">
              ${performance.maxDrawdownUsd.toFixed(2)}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Total Fees</p>
            <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900">
              ${performance.totalFeesUsd.toFixed(4)}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Live Mode Status</p>
            <p
              className={`mt-1 text-xs font-semibold ${
                config.stage === 'REAL'
                  ? stakeUsd >= 1
                    ? 'text-emerald-700'
                    : 'text-amber-700'
                  : performance.realStageUnlocked
                    ? 'text-emerald-700'
                    : 'text-amber-700'
              }`}
            >
              {config.stage === 'REAL'
                ? stakeUsd >= 1
                  ? `LIVE Active ($${stakeUsd}/trade)`
                  : 'LIVE (Awaiting Balance/Geo)'
                : performance.realStageUnlocked
                  ? 'Gate Unlocked'
                  : 'Beta Evaluation Active'}
            </p>
          </div>
        </div>
      </div>

      {history.length === 0 ? (
        <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-5 text-center text-sm text-slate-600">
          No BTC 5-minute trades recorded yet. The runner monitors Chainlink opening BTC price and enters only in the final 30 seconds when BTC moves ±$29 and executable ask depth delivers ≥ 2% net winning settlement ROI.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                <th className="py-2 pr-4">5m Market &amp; Stage</th>
                <th className="py-2 pr-4">Side &amp; BTC Δ</th>
                <th className="py-2 pr-4 text-right">Entry / Exit</th>
                <th className="py-2 pr-4 text-right">Fees</th>
                <th className="py-2 pr-4 text-right">Net P&amp;L</th>
                <th className="py-2 text-right">Outcome</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {history.slice(0, 20).map((trade) => {
                const totalFees = trade.entryFeeUsd + trade.exitFeeUsd;
                const won = (trade.netProfitUsd ?? 0) > 0;
                return (
                  <tr key={trade.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 pr-4">
                      <div className="font-mono text-xs font-medium text-slate-900">
                        {trade.marketSlug} · {trade.stage} (${trade.stakeUsd})
                      </div>
                      <div className="mt-0.5 text-xs text-slate-500">
                        {new Date(trade.enteredAtIso).toLocaleTimeString()} · T-{trade.secondsRemainingAtEntry}s
                      </div>
                    </td>
                    <td className="py-2.5 pr-4 font-mono text-xs tabular-nums text-slate-800">
                      {trade.direction} ({trade.entryBtcDeltaUsd >= 0 ? '+' : ''}$
                      {trade.entryBtcDeltaUsd.toFixed(2)})
                    </td>
                    <td className="py-2.5 pr-4 text-right font-mono text-xs tabular-nums text-slate-700">
                      ${trade.entryPrice.toFixed(3)} →{' '}
                      {trade.exitPrice !== null ? `$${trade.exitPrice.toFixed(3)}` : 'Open'}
                    </td>
                    <td className="py-2.5 pr-4 text-right font-mono text-xs tabular-nums text-slate-600">
                      ${totalFees.toFixed(4)}
                    </td>
                    <td
                      className={`py-2.5 pr-4 text-right font-mono text-xs font-semibold tabular-nums ${
                        trade.netProfitUsd === null
                          ? 'text-slate-500'
                          : won
                            ? 'text-emerald-700'
                            : 'text-red-700'
                      }`}
                    >
                      {trade.netProfitUsd === null
                        ? 'Pending'
                        : `${trade.netProfitUsd >= 0 ? '+' : ''}$${trade.netProfitUsd.toFixed(2)} (${
                            (trade.netRoiPct ?? 0) >= 0 ? '+' : ''
                          }${(trade.netRoiPct ?? 0).toFixed(1)}%)`}
                    </td>
                    <td className="py-2.5 text-right font-mono text-xs font-semibold text-slate-800">
                      {trade.exitReason}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};
