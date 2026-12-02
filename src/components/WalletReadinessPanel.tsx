import React from 'react';
import type { WalletReadinessSummary } from '../../shared/types';

interface WalletReadinessPanelProps {
  wallet: WalletReadinessSummary;
}

export const WalletReadinessPanel: React.FC<WalletReadinessPanelProps> = ({ wallet }) => {
  const rows = [
    {
      label: 'Polygon Network',
      value: `Chain ID ${wallet.chainId}`,
      ready: wallet.chainId === 137 && wallet.rpcConfigured,
      statusText: wallet.rpcConfigured ? 'RPC Configured' : 'RPC Missing',
    },
    {
      label: 'Wallet Architecture',
      value: wallet.signatureTypeLabel,
      ready: true,
      statusText: `Signature Type ${wallet.signatureType}`,
    },
    {
      label: 'Signer Address (EOA)',
      value: wallet.signerAddress ?? 'Not set in POLYMARKET_SIGNER_ADDRESS',
      ready: Boolean(wallet.signerAddress),
      statusText: wallet.signerAddress ? 'Configured' : 'Missing Secret',
    },
    {
      label: 'Funder Address (Proxy)',
      value: wallet.funderAddress ?? 'Not set in POLYMARKET_FUNDER_ADDRESS',
      ready: Boolean(wallet.funderAddress),
      statusText: wallet.funderAddress ? 'Configured' : 'Missing Secret',
    },
    {
      label: 'Signer Private Key',
      value: 'Server-side POLYMARKET_PRIVATE_KEY',
      ready: wallet.hasPrivateKey,
      statusText: wallet.hasPrivateKey ? 'Loaded on Server' : 'Pending Secret',
    },
    {
      label: 'CLOB L2 Credentials',
      value: 'Auto-derived via L1 signing if omitted',
      ready: wallet.hasClobCredentials || wallet.hasPrivateKey,
      statusText: wallet.hasClobCredentials
        ? 'Pre-configured'
        : wallet.hasPrivateKey
          ? 'Ready to Derive (Stage 4)'
          : 'Awaiting Private Key',
    },
    {
      label: 'Relayer Credentials',
      value: 'RELAYER_API_KEY + RELAYER_API_KEY_ADDRESS',
      ready: wallet.hasRelayerCredentials,
      statusText: wallet.hasRelayerCredentials ? 'Loaded on Server' : 'Optional / Not Set',
    },
  ];

  return (
    <section aria-labelledby="wallet-readiness-heading" className="rounded-xl border border-slate-200 bg-white p-6">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="wallet-readiness-heading" className="text-base font-semibold text-slate-900">
          Server-Side Wallet &amp; SDK Readiness
        </h2>
        <span className="text-xs text-slate-500">
          Credentials stay strictly in server environment variables
        </span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
              <th className="py-2.5 pr-4">Parameter</th>
              <th className="py-2.5 pr-4">Configuration</th>
              <th className="py-2.5 text-right">Readiness</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((row) => (
              <tr key={row.label} className="hover:bg-slate-50/70">
                <td className="py-3 pr-4 font-medium text-slate-800">{row.label}</td>
                <td className="py-3 pr-4 font-mono text-xs text-slate-600 break-all">{row.value}</td>
                <td
                  className={`py-3 text-right text-xs font-semibold tabular-nums ${
                    row.ready ? 'text-emerald-700' : 'text-amber-700'
                  }`}
                >
                  {row.statusText}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
};
