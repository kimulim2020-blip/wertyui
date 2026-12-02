import React from 'react';
import type { DeploymentCheckStatus, DeploymentReadinessReport } from '../../shared/types';

interface DeploymentReadinessPanelProps {
  report: DeploymentReadinessReport;
  verifyingAuth: boolean;
  onRunVerification: () => void;
}

function getStatusClasses(status: DeploymentCheckStatus): string {
  switch (status) {
    case 'READY':
      return 'text-emerald-700';
    case 'ACTION_REQUIRED':
      return 'text-amber-700';
    case 'BLOCKED':
      return 'text-red-700';
  }
}

export const DeploymentReadinessPanel: React.FC<DeploymentReadinessPanelProps> = ({
  report,
  verifyingAuth,
  onRunVerification,
}) => {
  return (
    <section
      aria-labelledby="deployment-readiness-heading"
      className="rounded-xl border border-slate-200 bg-white p-6"
    >
      <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 id="deployment-readiness-heading" className="text-base font-semibold text-slate-900">
            Cloud Run &amp; Production Deployment Readiness
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            Verifies environment secrets, CLOB proxy credentials, regional geoblock eligibility, USDC.e collateral funding, and Cloud Run server startup bindings.
          </p>
        </div>

        <button
          type="button"
          onClick={onRunVerification}
          disabled={verifyingAuth}
          className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap shrink-0"
        >
          {verifyingAuth ? 'Checking...' : 'Re-Check Live Readiness'}
        </button>
      </div>

      <div className="grid grid-cols-1 gap-4 border-y border-slate-200 py-4 sm:grid-cols-3">
        <div>
          <p className="text-xs text-slate-500">Beta Simulation</p>
          <p
            className={`mt-1 text-sm font-semibold ${
              report.readyForDryRun ? 'text-emerald-700' : 'text-amber-700'
            }`}
          >
            {report.readyForDryRun ? 'Ready' : 'Action Required'}
          </p>
        </div>
        <div>
          <p className="text-xs text-slate-500">Region Live Eligibility</p>
          <p
            className={`mt-1 text-sm font-semibold ${
              report.regionEligibleForLive === true
                ? 'text-emerald-700'
                : report.regionEligibleForLive === false
                  ? 'text-red-700'
                  : 'text-amber-700'
            }`}
          >
            {report.regionEligibleForLive === true
              ? 'Eligible for LIVE Orders'
              : report.regionEligibleForLive === false
                ? 'Blocked (Deploy Unblocked Region)'
                : 'Unverified — Run Check'}
          </p>
        </div>
        <div>
          <p className="text-xs text-slate-500">Full Production LIVE Status</p>
          <p
            className={`mt-1 text-sm font-semibold ${
              report.readyForLiveDeployment ? 'text-emerald-700' : 'text-amber-700'
            }`}
          >
            {report.readyForLiveDeployment ? 'All Checks Passed' : 'Pre-Live Checklist Pending'}
          </p>
        </div>
      </div>

      <div className="mt-4 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
              <th className="py-2 pr-4">Deployment Check</th>
              <th className="py-2 pr-4">Live Status &amp; Next Step</th>
              <th className="py-2 text-right">State</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {report.checks.map((item) => (
              <tr key={item.id} className="hover:bg-slate-50/70">
                <td className="py-2.5 pr-4 font-medium text-slate-800 whitespace-nowrap">
                  {item.label}
                </td>
                <td className="py-2.5 pr-4 text-xs text-slate-600">
                  <div>{item.detail}</div>
                  {item.remediation && (
                    <div className="mt-1 font-medium text-slate-800">{item.remediation}</div>
                  )}
                </td>
                <td
                  className={`py-2.5 text-right text-xs font-semibold whitespace-nowrap ${getStatusClasses(
                    item.status
                  )}`}
                >
                  {item.status}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="mt-5 rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs text-slate-700">
        <h3 className="font-semibold text-slate-900">
          Live Cloud Run &amp; Proxy Funding Checklist
        </h3>
        <ol className="mt-2 list-decimal space-y-1.5 pl-4">
          <li>
            Deploy this service (<span className="font-mono">npm run build &amp;&amp; npm start</span>) to Google Cloud Run in an eligible Polymarket region (outside Belgium <span className="font-mono">europe-west1</span>).
          </li>
          <li>
            Send Polygon <span className="font-mono">USDC.e</span> collateral to proxy wallet <span className="font-mono break-all">0xaf80dd1cb3f2f9a38ab6a740f94d7d3028ebf54f</span> and approve CLOB exchange allowance.
          </li>
          <li>
            Configure <span className="font-mono">RELAYER_API_KEY</span> and <span className="font-mono break-all">RELAYER_API_KEY_ADDRESS=0x3558560bCBDf5cc6D32C737040902D7d9Fe20D7c</span> in server secrets alongside your wallet key.
          </li>
          <li>
            Click <span className="font-semibold text-slate-900">Verify Auth</span> in the dashboard header until Geoblock, Collateral, and CLOB checks all report <span className="font-mono font-semibold text-emerald-700">READY</span>, then enable Live / Real execution.
          </li>
        </ol>
      </div>
    </section>
  );
};
