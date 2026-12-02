import React from 'react';
import type { AccountSnapshot, AuthCheckStatus } from '../../shared/types';

interface AuthVerificationPanelProps {
  account: AccountSnapshot | null;
  verifying: boolean;
  error: string | null;
  onRunVerification: () => void;
}

function getStatusClasses(status: AuthCheckStatus): string {
  switch (status) {
    case 'PASS':
      return 'text-emerald-700';
    case 'WARN':
      return 'text-amber-700';
    case 'FAIL':
      return 'text-red-700';
    case 'SKIPPED':
      return 'text-slate-500';
  }
}

export const AuthVerificationPanel: React.FC<AuthVerificationPanelProps> = ({
  account,
  verifying,
  error,
  onRunVerification,
}) => {
  return (
    <section
      aria-labelledby="auth-verification-heading"
      className="rounded-xl border border-slate-200 bg-white p-6"
    >
      <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 id="auth-verification-heading" className="text-base font-semibold text-slate-900">
            Polymarket Authentication &amp; Pre-Live Verification
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            Verifies wallet identity, geoblock eligibility, L1/L2 CLOB credentials, collateral balance, and BTC 5m market order-book access.
          </p>
        </div>

        <button
          type="button"
          onClick={onRunVerification}
          disabled={verifying}
          className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap shrink-0"
        >
          {verifying ? 'Verifying...' : 'Run Auth Verification'}
        </button>
      </div>

      {error && (
        <div role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
          {error}
        </div>
      )}

      {!account ? (
        <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-6 text-center text-sm text-slate-600">
          No verification run yet in this server session. Click <span className="font-semibold text-slate-900">Run Auth Verification</span> to test live Polymarket connectivity in read-only mode.
        </div>
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-4 border-y border-slate-200 py-4 sm:grid-cols-3 lg:grid-cols-6">
            <div>
              <p className="text-xs text-slate-500">CLOB Auth</p>
              <p
                className={`mt-1 text-sm font-semibold ${
                  account.authenticated ? 'text-emerald-700' : 'text-red-700'
                }`}
              >
                {account.authenticated ? 'Authenticated' : 'Failed'}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Profile</p>
              <p className="mt-1 text-sm font-semibold text-slate-900 truncate">
                {account.walletIdentity.profileName ?? 'Verified EOA'}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Geoblock</p>
              <p
                className={`mt-1 text-sm font-semibold ${
                  account.geoblock.blocked === false
                    ? 'text-emerald-700'
                    : account.geoblock.blocked === true
                      ? 'text-red-700'
                      : 'text-amber-700'
                }`}
              >
                {account.geoblock.blocked === false
                  ? `Eligible (${account.geoblock.country ?? 'OK'})`
                  : account.geoblock.blocked === true
                    ? `Blocked (${account.geoblock.country ?? 'N/A'})`
                    : 'Unchecked'}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500">USDC.e Balance</p>
              <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900">
                {account.collateral.balanceUsdc !== null
                  ? `$${account.collateral.balanceUsdc.toFixed(2)}`
                  : 'N/A'}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500">CLOB Allowance</p>
              <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900">
                {account.collateral.allowanceUsdc !== null
                  ? `$${account.collateral.allowanceUsdc.toFixed(2)}`
                  : 'N/A'}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Open Orders / Pos</p>
              <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900">
                {account.openOrdersCount ?? 0} / {account.openPositionsCount ?? 0}
              </p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                  <th className="py-2 pr-4">Verification Check</th>
                  <th className="py-2 pr-4">Result Details</th>
                  <th className="py-2 pr-4 text-right">Latency</th>
                  <th className="py-2 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {account.checks.map((check) => (
                  <tr key={check.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 pr-4 font-medium text-slate-800 whitespace-nowrap">
                      {check.label}
                    </td>
                    <td className="py-2.5 pr-4 text-xs text-slate-600">{check.detail}</td>
                    <td className="py-2.5 pr-4 text-right font-mono text-xs tabular-nums text-slate-500">
                      {check.latencyMs !== undefined ? `${check.latencyMs}ms` : '—'}
                    </td>
                    <td
                      className={`py-2.5 text-right text-xs font-semibold tabular-nums ${getStatusClasses(
                        check.status
                      )}`}
                    >
                      {check.status}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
};
