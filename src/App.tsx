import { useCallback, useEffect, useState } from 'react';
import type {
  AccountDetailsSnapshot,
  AccountSnapshot,
  BotLifecycleState,
  BtcMomentumSnapshot,
  BtcStrategyStage,
  ClobWsState,
  SystemStatusResponse,
} from '../shared/types';
import { AuthVerificationPanel } from './components/AuthVerificationPanel';
import { BtcMomentumPanel } from './components/BtcMomentumPanel';
import { DeploymentReadinessPanel } from './components/DeploymentReadinessPanel';
import { PortfolioPositionsPanel } from './components/PortfolioPositionsPanel';
import { TopBar, type NavSection } from './components/TopBar';
import { WalletReadinessPanel } from './components/WalletReadinessPanel';

export default function App() {
  const [status, setStatus] = useState<SystemStatusResponse | null>(null);
  const [activeSection, setActiveSection] = useState<NavSection>('overview');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [verifyingAuth, setVerifyingAuth] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [syncingAccount, setSyncingAccount] = useState(false);
  const [accountDetailsError, setAccountDetailsError] = useState<string | null>(null);
  const [cancellingOrderId, setCancellingOrderId] = useState<string | null>(null);
  const [btcBusy, setBtcBusy] = useState(false);
  const [btcError, setBtcError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadStatus = useCallback(async (isManual = false) => {
    if (isManual) setRefreshing(true);
    setError(null);
    try {
      const [statusRes, walletRes] = await Promise.all([
        fetch('/api/status'),
        fetch('/api/wallet'),
      ]);
      if (!statusRes.ok) {
        throw new Error(`Status endpoint returned ${statusRes.status}`);
      }
      if (!walletRes.ok) {
        throw new Error(`Wallet endpoint returned ${walletRes.status}`);
      }
      const data = (await statusRes.json()) as SystemStatusResponse;
      const walletData = (await walletRes.json()) as { wallet: SystemStatusResponse['wallet'] };
      setStatus({ ...data, wallet: walletData.wallet });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach trading backend.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus(false);
  }, [loadStatus]);

  const isBotActive = Boolean(status?.lifecycle === 'RUNNING' || status?.btcMomentum?.running);

  useEffect(() => {
    if (!isBotActive) return;
    let cancelled = false;
    const timer = setInterval(async () => {
      try {
        const res = await fetch('/api/status');
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as SystemStatusResponse;
        if (!cancelled) {
          setStatus(data);
        }
      } catch {
        // Silent background refresh; keep current UI intact.
      }
    }, 2500);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [isBotActive]);

  const handleRunAuthVerification = async () => {
    setVerifyingAuth(true);
    setAuthError(null);
    try {
      const response = await fetch('/api/auth/verify', { method: 'POST' });
      const body = (await response.json()) as {
        account?: AccountSnapshot;
        accountDetails?: AccountDetailsSnapshot | null;
        error?: string;
      };
      if (!response.ok || !body.account) {
        throw new Error(body.error ?? 'Auth verification failed.');
      }
      const deployRes = await fetch('/api/deployment/readiness');
      const deployJson = deployRes.ok
        ? ((await deployRes.json()) as {
            deploymentReadiness?: SystemStatusResponse['deploymentReadiness'];
          })
        : null;
      setStatus((prev) =>
        prev
          ? {
              ...prev,
              account: body.account!,
              accountDetails:
                body.accountDetails !== undefined ? body.accountDetails : prev.accountDetails,
              deploymentReadiness:
                deployJson?.deploymentReadiness ?? prev.deploymentReadiness,
            }
          : prev
      );
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Auth verification request failed.');
    } finally {
      setVerifyingAuth(false);
    }
  };

  const handleSyncAccountDetails = async () => {
    setSyncingAccount(true);
    setAccountDetailsError(null);
    try {
      const response = await fetch('/api/account/details/refresh', { method: 'POST' });
      const body = (await response.json()) as {
        accountDetails?: AccountDetailsSnapshot;
        error?: string;
      };
      if (!response.ok || !body.accountDetails) {
        throw new Error(body.error ?? 'Unable to sync account positions and orders.');
      }
      setStatus((prev) => (prev ? { ...prev, accountDetails: body.accountDetails! } : prev));
    } catch (err) {
      setAccountDetailsError(
        err instanceof Error ? err.message : 'Failed to sync Polymarket account details.'
      );
    } finally {
      setSyncingAccount(false);
    }
  };

  const handleCancelOrder = async (orderId: string) => {
    setCancellingOrderId(orderId);
    setAccountDetailsError(null);
    try {
      const response = await fetch(`/api/execution/order/${encodeURIComponent(orderId)}`, {
        method: 'DELETE',
      });
      const body = (await response.json()) as {
        accountDetails?: AccountDetailsSnapshot;
        error?: string;
      };
      if (!response.ok || !body.accountDetails) {
        throw new Error(body.error ?? 'Failed to cancel order.');
      }
      setStatus((prev) => (prev ? { ...prev, accountDetails: body.accountDetails! } : prev));
    } catch (err) {
      setAccountDetailsError(err instanceof Error ? err.message : 'Order cancellation failed.');
    } finally {
      setCancellingOrderId(null);
    }
  };

  const handleWsStateChange = useCallback((ws: ClobWsState) => {
    setStatus((prev) => (prev ? { ...prev, clobWs: ws } : prev));
  }, []);

  const callBtcAction = async (url: string, payload?: unknown) => {
    setBtcBusy(true);
    setBtcError(null);
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: payload ? { 'Content-Type': 'application/json' } : undefined,
        body: payload ? JSON.stringify(payload) : undefined,
      });
      const body = (await response.json()) as {
        lifecycle?: BotLifecycleState;
        btcMomentum?: BtcMomentumSnapshot;
        error?: string;
      };
      if (!response.ok || !body.btcMomentum) {
        throw new Error(body.error ?? 'BTC 5m strategy action failed.');
      }
      setStatus((prev) =>
        prev
          ? {
              ...prev,
              lifecycle: body.lifecycle ?? prev.lifecycle,
              btcMomentum: body.btcMomentum!,
            }
          : prev
      );
    } catch (err) {
      setBtcError(err instanceof Error ? err.message : 'BTC 5m strategy request failed.');
    } finally {
      setBtcBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <TopBar
        activeSection={activeSection}
        onSelectSection={setActiveSection}
        onRefresh={() => void loadStatus(true)}
        isRefreshing={refreshing}
        initialWs={status?.clobWs}
        onWsStateChange={handleWsStateChange}
      />

      <main className="mx-auto max-w-7xl px-6 py-8">
        <div className="mb-4 flex items-center gap-2 overflow-x-auto pb-1 lg:hidden">
          {(
            [
              { id: 'overview', label: 'Overview' },
              { id: 'btc5m', label: 'BTC 5m' },
              { id: 'wallet', label: 'Wallet Auth' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveSection(item.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 ${
                activeSection === item.id
                  ? 'bg-slate-900 text-white'
                  : 'border border-slate-200 bg-white text-slate-700'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              BTC 5m Momentum Control Center
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Polygon Chain ID 137 · Auto-verified CLOB auth &amp; 30-second BTC Up/Down Momentum Engine
            </p>
          </div>
          {status && (
            <div className="flex flex-wrap items-center gap-3">
              <div className="text-left text-xs text-slate-600 tabular-nums sm:text-right">
                <div>
                  <span>Stage: </span>
                  <span className="font-semibold text-slate-900">
                    {status.btcMomentum.config.stage}
                  </span>
                  <span className="mx-2 text-slate-300">·</span>
                  <span>Lifecycle: </span>
                  <span
                    className={`font-semibold ${
                      status.lifecycle === 'RUNNING'
                        ? 'text-emerald-700'
                        : status.lifecycle === 'EMERGENCY_STOPPED'
                          ? 'text-red-700'
                          : 'text-slate-900'
                    }`}
                  >
                    {status.lifecycle}
                  </span>
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                  {status.btcMomentum.lastTickAtIso
                    ? `Last Tick ${new Date(status.btcMomentum.lastTickAtIso).toLocaleTimeString()}`
                    : 'Awaiting first tick'}{' '}
                  ·{' '}
                  {status.account
                    ? status.account.authenticated
                      ? `Auth OK (${status.account.geoblock.blocked ? `Geo Blocked ${status.account.geoblock.country ?? ''}` : 'Geo OK'})`
                      : 'Auth Failed'
                    : 'Verifying Auth...'}
                </div>
              </div>

              <button
                type="button"
                disabled={verifyingAuth}
                onClick={() => void handleRunAuthVerification()}
                className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {verifyingAuth ? 'Verifying...' : 'Verify Auth'}
              </button>

              {status.lifecycle === 'EMERGENCY_STOPPED' ? (
                <button
                  type="button"
                  disabled={btcBusy}
                  onClick={() => void callBtcAction('/api/bot/reset-emergency')}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-900 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  Reset Emergency
                </button>
              ) : status.lifecycle === 'RUNNING' ? (
                <>
                  <button
                    type="button"
                    disabled={btcBusy}
                    onClick={() => void callBtcAction('/api/btc5m/stop')}
                    className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-900 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    Stop Bot
                  </button>
                  <button
                    type="button"
                    disabled={btcBusy}
                    onClick={() => void callBtcAction('/api/bot/emergency-stop')}
                    className="rounded-lg bg-red-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    Emergency Stop
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={btcBusy}
                  onClick={() => void callBtcAction('/api/btc5m/start')}
                  className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  Start Bot
                </button>
              )}
            </div>
          )}
        </div>

        {error && (
          <div role="alert" className="mb-6 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {error}
          </div>
        )}

        {loading ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[0, 1, 2, 3].map((idx) => (
              <div key={idx} className="h-24 animate-pulse rounded-xl border border-slate-200 bg-white p-5" />
            ))}
          </div>
        ) : status ? (
          <div className="space-y-6">
            <section aria-label="BTC 5m strategy parameters" className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <p className="text-xs font-medium text-slate-500">Entry Trigger Window</p>
                <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900">
                  T-{status.btcMomentum.config.entryWindowSeconds}s
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <p className="text-xs font-medium text-slate-500">Min BTC Price Move</p>
                <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900">
                  ±${status.btcMomentum.config.minBtcMoveUsd.toFixed(2)}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <p className="text-xs font-medium text-slate-500">Min Settlement ROI</p>
                <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900">
                  {status.btcMomentum.config.minSettlementRoiPct.toFixed(1)}%
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <p className="text-xs font-medium text-slate-500">Early Sale Target ROI</p>
                <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900">
                  {status.btcMomentum.config.earlySaleRoiPct.toFixed(1)}%
                </p>
              </div>
            </section>

            {(activeSection === 'overview' || activeSection === 'btc5m') && (
              <BtcMomentumPanel
                snapshot={status.btcMomentum}
                busy={btcBusy}
                error={btcError}
                onStart={() => void callBtcAction('/api/btc5m/start')}
                onStop={() => void callBtcAction('/api/btc5m/stop')}
                onTick={() => void callBtcAction('/api/btc5m/tick')}
                onSelectStage={(stage: BtcStrategyStage, confirmedBetaReview: boolean) =>
                  void callBtcAction('/api/btc5m/stage', {
                    stage,
                    operatorConfirmedBetaReview: confirmedBetaReview,
                  })
                }
              />
            )}

            {(activeSection === 'overview' || activeSection === 'wallet') && (
              <>
                <PortfolioPositionsPanel
                  accountDetails={status.accountDetails}
                  btcPerformance={status.btcMomentum.performance}
                  mode={status.mode}
                  syncing={syncingAccount}
                  cancellingOrderId={cancellingOrderId}
                  error={accountDetailsError}
                  onSyncAccountDetails={() => void handleSyncAccountDetails()}
                  onCancelOrder={(orderId) => void handleCancelOrder(orderId)}
                />
                <DeploymentReadinessPanel
                  report={status.deploymentReadiness}
                  verifyingAuth={verifyingAuth}
                  onRunVerification={() => void handleRunAuthVerification()}
                />
                <AuthVerificationPanel
                  account={status.account}
                  verifying={verifyingAuth}
                  error={authError}
                  onRunVerification={() => void handleRunAuthVerification()}
                />
                <WalletReadinessPanel wallet={status.wallet} />
              </>
            )}
          </div>
        ) : null}
      </main>
    </div>
  );
}
