import React, { useMemo, useState } from 'react';
import type {
  AccountDetailsSnapshot,
  BtcMomentumPerformance,
  TradingMode,
} from '../../shared/types';

interface PortfolioPositionsPanelProps {
  accountDetails: AccountDetailsSnapshot | null;
  btcPerformance: BtcMomentumPerformance;
  mode: TradingMode;
  syncing: boolean;
  cancellingOrderId: string | null;
  error: string | null;
  onSyncAccountDetails: () => void;
  onCancelOrder: (orderId: string) => void;
}

type PortfolioTab = 'positions' | 'orders';

export const PortfolioPositionsPanel: React.FC<PortfolioPositionsPanelProps> = ({
  accountDetails,
  btcPerformance,
  mode,
  syncing,
  cancellingOrderId,
  error,
  onSyncAccountDetails,
  onCancelOrder,
}) => {
  const [activeTab, setActiveTab] = useState<PortfolioTab>('positions');

  const positions = accountDetails?.positions ?? [];
  const openOrders = accountDetails?.openOrders ?? [];

  const totalPositionValueUsd = useMemo(
    () => positions.reduce((sum, pos) => sum + pos.currentValueUsd, 0),
    [positions]
  );

  const totalPositionPnlUsd = useMemo(
    () => positions.reduce((sum, pos) => sum + pos.cashPnlUsd, 0),
    [positions]
  );

  return (
    <section
      aria-labelledby="portfolio-positions-heading"
      className="rounded-xl border border-slate-200 bg-white p-6"
    >
      <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 id="portfolio-positions-heading" className="text-base font-semibold text-slate-900">
            Account Positions, Open Orders &amp; Wallet Balances
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            Live Polymarket proxy portfolio synced from Data API &amp; CLOB alongside BTC 5m net performance.
          </p>
        </div>

        <button
          type="button"
          onClick={onSyncAccountDetails}
          disabled={syncing}
          className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap shrink-0"
        >
          {syncing ? 'Syncing Account...' : 'Sync Positions & Orders'}
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800"
        >
          {error}
        </div>
      )}

      <div className="grid grid-cols-2 gap-4 border-y border-slate-200 py-4 sm:grid-cols-3 lg:grid-cols-5">
        <div>
          <p className="text-xs text-slate-500">USDC.e Collateral</p>
          <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900">
            {accountDetails?.balanceUsdc !== null && accountDetails?.balanceUsdc !== undefined
              ? `$${accountDetails.balanceUsdc.toFixed(2)}`
              : '—'}
          </p>
        </div>
        <div>
          <p className="text-xs text-slate-500">CLOB Allowance</p>
          <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900">
            {accountDetails?.allowanceUsdc !== null && accountDetails?.allowanceUsdc !== undefined
              ? `$${accountDetails.allowanceUsdc.toFixed(2)}`
              : '—'}
          </p>
        </div>
        <div>
          <p className="text-xs text-slate-500">Open Positions Value</p>
          <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900">
            ${totalPositionValueUsd.toFixed(2)}
          </p>
        </div>
        <div>
          <p className="text-xs text-slate-500">Positions P&amp;L</p>
          <p
            className={`mt-1 font-mono text-sm font-semibold tabular-nums ${
              totalPositionPnlUsd >= 0 ? 'text-emerald-700' : 'text-red-700'
            }`}
          >
            {totalPositionPnlUsd >= 0 ? '+' : ''}${totalPositionPnlUsd.toFixed(2)}
          </p>
        </div>
        <div>
          <p className="text-xs text-slate-500">BTC 5m Net P&amp;L</p>
          <p
            className={`mt-1 font-mono text-sm font-semibold tabular-nums ${
              btcPerformance.totalNetProfitUsd >= 0 ? 'text-emerald-700' : 'text-red-700'
            }`}
          >
            {btcPerformance.totalNetProfitUsd >= 0 ? '+' : ''}$
            {btcPerformance.totalNetProfitUsd.toFixed(4)}
          </p>
        </div>
      </div>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex max-w-full items-center gap-4 overflow-x-auto border-b border-slate-200">
          <button
            type="button"
            onClick={() => setActiveTab('positions')}
            className={`border-b-2 pb-2 text-xs font-semibold transition-colors whitespace-nowrap ${
              activeTab === 'positions'
                ? 'border-slate-900 text-slate-900'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            Open Positions ({positions.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('orders')}
            className={`border-b-2 pb-2 text-xs font-semibold transition-colors whitespace-nowrap ${
              activeTab === 'orders'
                ? 'border-slate-900 text-slate-900'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            Open CLOB Orders ({openOrders.length})
          </button>
        </div>

        <span className="font-mono text-xs text-slate-500 tabular-nums">
          {accountDetails?.syncedAtIso
            ? `Synced ${new Date(accountDetails.syncedAtIso).toLocaleTimeString()}`
            : 'Not synced in this session'}
        </span>
      </div>

      <div className="mt-4">
        {activeTab === 'positions' && (
          <>
            {accountDetails?.positionsNote && (
              <p className="mb-3 text-xs text-amber-700">{accountDetails.positionsNote}</p>
            )}
            {!accountDetails ? (
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-6 text-center text-sm text-slate-600">
                Click <span className="font-semibold text-slate-900">Sync Positions &amp; Orders</span> to load live Polymarket positions for your proxy wallet.
              </div>
            ) : positions.length === 0 ? (
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-6 text-center text-sm text-slate-600">
                No active open positions held on proxy wallet{' '}
                <span className="font-mono text-xs text-slate-800">
                  {accountDetails.funderAddress ?? 'configured address'}
                </span>
                .
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                      <th className="py-2 pr-4">Market &amp; Outcome</th>
                      <th className="py-2 pr-4 text-right">Shares</th>
                      <th className="py-2 pr-4 text-right">Avg Entry</th>
                      <th className="py-2 pr-4 text-right">Mark Price</th>
                      <th className="py-2 pr-4 text-right">Value</th>
                      <th className="py-2 text-right">Unrealized P&amp;L</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {positions.map((pos) => (
                      <tr key={`${pos.conditionId}-${pos.assetId}`} className="hover:bg-slate-50/70">
                        <td className="py-2.5 pr-4">
                          <div className="font-medium text-slate-900">{pos.title}</div>
                          <div className="mt-0.5 text-xs text-slate-500">
                            Outcome: <span className="font-mono font-semibold">{pos.outcome}</span>
                            {pos.redeemable ? ' · Redeemable' : ''}
                          </div>
                        </td>
                        <td className="py-2.5 pr-4 text-right font-mono text-xs tabular-nums text-slate-900 whitespace-nowrap">
                          {pos.size.toFixed(2)}
                        </td>
                        <td className="py-2.5 pr-4 text-right font-mono text-xs tabular-nums text-slate-700 whitespace-nowrap">
                          ${pos.avgPrice.toFixed(4)}
                        </td>
                        <td className="py-2.5 pr-4 text-right font-mono text-xs tabular-nums text-slate-900 whitespace-nowrap">
                          ${pos.curPrice.toFixed(4)}
                        </td>
                        <td className="py-2.5 pr-4 text-right font-mono text-xs tabular-nums text-slate-900 whitespace-nowrap">
                          ${pos.currentValueUsd.toFixed(2)}
                        </td>
                        <td
                          className={`py-2.5 text-right font-mono text-xs font-semibold tabular-nums whitespace-nowrap ${
                            pos.cashPnlUsd >= 0 ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          {pos.cashPnlUsd >= 0 ? '+' : ''}${pos.cashPnlUsd.toFixed(2)} (
                          {pos.percentPnl >= 0 ? '+' : ''}
                          {pos.percentPnl.toFixed(1)}%)
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}

        {activeTab === 'orders' && (
          <>
            {accountDetails?.ordersNote && (
              <p className="mb-3 text-xs text-amber-700">{accountDetails.ordersNote}</p>
            )}
            {!accountDetails ? (
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-6 text-center text-sm text-slate-600">
                Click <span className="font-semibold text-slate-900">Sync Positions &amp; Orders</span> after auth verification to inspect live CLOB open orders.
              </div>
            ) : openOrders.length === 0 ? (
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-6 text-center text-sm text-slate-600">
                No resting open orders on Polymarket CLOB.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                      <th className="py-2 pr-4">Order ID</th>
                      <th className="py-2 pr-4">Side · Outcome</th>
                      <th className="py-2 pr-4 text-right">Limit Price</th>
                      <th className="py-2 pr-4 text-right">Matched / Size</th>
                      <th className="py-2 pr-4">Status</th>
                      <th className="py-2 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {openOrders.map((ord) => (
                      <tr key={ord.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 pr-4 font-mono text-xs text-slate-800">
                          {ord.id}
                        </td>
                        <td className="py-2.5 pr-4 font-mono text-xs font-semibold text-slate-900 whitespace-nowrap">
                          {ord.side} {ord.outcome} · {ord.orderType}
                        </td>
                        <td className="py-2.5 pr-4 text-right font-mono text-xs tabular-nums text-slate-900 whitespace-nowrap">
                          ${ord.price.toFixed(4)}
                        </td>
                        <td className="py-2.5 pr-4 text-right font-mono text-xs tabular-nums text-slate-700 whitespace-nowrap">
                          {ord.sizeMatched.toFixed(2)} / {ord.originalSize.toFixed(2)}
                        </td>
                        <td className="py-2.5 pr-4 text-xs font-semibold text-slate-700">
                          {ord.status}
                        </td>
                        <td className="py-2.5 text-right">
                          <button
                            type="button"
                            disabled={mode !== 'LIVE' || cancellingOrderId === ord.id}
                            onClick={() => onCancelOrder(ord.id)}
                            title={
                              mode === 'LIVE'
                                ? 'Cancel live order on Polymarket CLOB'
                                : 'Switch to LIVE mode to cancel live CLOB orders'
                            }
                            className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap"
                          >
                            {cancellingOrderId === ord.id ? 'Cancelling...' : 'Cancel Order'}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
};
