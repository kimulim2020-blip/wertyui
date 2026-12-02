import type {
  AccountSnapshot,
  DeploymentCheckItem,
  DeploymentReadinessReport,
} from '../../shared/types.js';
import type { ServerPolymarketEnv } from './env.js';

export function buildDeploymentReadinessReport(params: {
  env: ServerPolymarketEnv;
  account: AccountSnapshot | null;
  hasDerivedCreds?: boolean;
}): DeploymentReadinessReport {
  const { env, account, hasDerivedCreds = false } = params;
  const checks: DeploymentCheckItem[] = [];

  const hasWalletCore = Boolean(env.privateKey && env.funderAddress && env.signerAddress);
  const hasClobCreds =
    Boolean(env.clobApiKey && env.clobApiSecret && env.clobApiPassphrase) ||
    hasDerivedCreds ||
    Boolean(account?.authenticated);

  checks.push({
    id: 'secrets_env',
    label: 'Server-Side Secrets & Keys',
    status: hasWalletCore ? 'READY' : 'ACTION_REQUIRED',
    detail: hasWalletCore
      ? `POLYMARKET_PRIVATE_KEY, signer (${env.signerAddress}), and proxy (${env.funderAddress}) loaded in server environment.`
      : 'One or more required wallet secrets (POLYMARKET_PRIVATE_KEY, POLYMARKET_SIGNER_ADDRESS, POLYMARKET_FUNDER_ADDRESS) are missing.',
    remediation: hasWalletCore
      ? null
      : 'Set POLYMARKET_PRIVATE_KEY, POLYMARKET_SIGNER_ADDRESS, and POLYMARKET_FUNDER_ADDRESS in AI Studio Secrets or Cloud Run secret manager.',
  });

  checks.push({
    id: 'clob_l2_creds',
    label: 'CLOB L1/L2 Credentials & Proxy Signature',
    status: hasClobCreds ? 'READY' : env.privateKey ? 'ACTION_REQUIRED' : 'BLOCKED',
    detail: hasClobCreds
      ? `L2 CLOB auth ready with signatureType=${env.signatureType} (POLY_PROXY) on Chain ${env.chainId}.`
      : 'L2 API credentials not yet verified in this server session (will auto-derive via L1 EIP-712 during auth verification).',
    remediation: hasClobCreds
      ? null
      : 'Run Auth Verification or supply POLYMARKET_CLOB_API_KEY / SECRET / PASSPHRASE in environment.',
  });

  const geoChecked = Boolean(account?.geoblock.checked);
  const geoBlocked = account?.geoblock.blocked === true;
  checks.push({
    id: 'cloud_run_region',
    label: 'Cloud Run Region & Polymarket Geoblock',
    status: !geoChecked ? 'ACTION_REQUIRED' : geoBlocked ? 'BLOCKED' : 'READY',
    detail: !geoChecked
      ? 'Geoblock check not run yet in this session.'
      : geoBlocked
        ? `Current region (${account?.geoblock.country ?? 'Unknown'} ${account?.geoblock.region ?? ''}) is blocked by Polymarket for live orders. Beta paper simulation remains active.`
        : `Region eligible (${account?.geoblock.country ?? 'OK'} ${account?.geoblock.region ?? ''}).`,
    remediation: !geoChecked
      ? 'Click Run Auth Verification to verify outbound IP geoblock eligibility.'
      : geoBlocked
        ? 'Deploy the Cloud Run service to an unblocked Polymarket jurisdiction before live BTC 5m trading.'
        : null,
  });

  const balanceUsdc = account?.collateral.balanceUsdc ?? null;
  const allowanceUsdc = account?.collateral.allowanceUsdc ?? null;
  const fundedAndApproved =
    balanceUsdc !== null &&
    Math.floor(balanceUsdc) >= 1 &&
    allowanceUsdc !== null &&
    allowanceUsdc >= 1;

  checks.push({
    id: 'collateral_allowance',
    label: 'Proxy USDC.e Funding & CTF Allowance',
    status: fundedAndApproved ? 'READY' : 'ACTION_REQUIRED',
    detail:
      balanceUsdc !== null && allowanceUsdc !== null
        ? `Proxy USDC.e balance: $${balanceUsdc.toFixed(2)} (whole-dollar stake: $${Math.floor(balanceUsdc)}) · CLOB allowance: $${allowanceUsdc.toFixed(2)}.`
        : 'Collateral balance and CLOB exchange allowance not yet fetched.',
    remediation: fundedAndApproved
      ? null
      : `Fund proxy ${env.funderAddress ?? '<proxy>'} with at least $1.00 Polygon USDC.e and approve CLOB exchange allowance.`,
  });

  checks.push({
    id: 'relayer_headers',
    label: 'Relayer API Headers (Gasless Settlement)',
    status: account?.relayer?.authenticated
      ? 'READY'
      : env.relayerApiKey && env.relayerApiKeyAddress
        ? 'READY'
        : 'ACTION_REQUIRED',
    detail: account?.relayer
      ? account.relayer.detail
      : env.relayerApiKey && env.relayerApiKeyAddress
        ? `RELAYER_API_KEY configured for address ${env.relayerApiKeyAddress}.`
        : `RELAYER_API_KEY not configured on server (address ${env.relayerApiKeyAddress ?? env.signerAddress ?? 'unset'}).`,
    remediation:
      account?.relayer?.authenticated || (env.relayerApiKey && env.relayerApiKeyAddress)
        ? null
        : `Set RELAYER_API_KEY and RELAYER_API_KEY_ADDRESS=${env.signerAddress ?? '0x3558560bCBDf5cc6D32C737040902D7d9Fe20D7c'} in server secrets for gasless Relayer submissions.`,
  });

  checks.push({
    id: 'runtime_port_guardrails',
    label: 'BTC 5m Engine & Cloud Run Bindings',
    status: 'READY',
    detail:
      'Server binds 0.0.0.0:PORT (default 3000) with BTC 5m T-30s entry, ±$29 move trigger, >= 2% settlement ROI, and >= 3% early-sale guardrails.',
    remediation: null,
  });

  const readyForDryRun = hasWalletCore;
  const readyForLiveDeployment = checks
    .filter((c) => c.id !== 'relayer_headers')
    .every((c) => c.status === 'READY');

  return {
    checkedAtIso: new Date().toISOString(),
    regionEligibleForLive: geoChecked ? !geoBlocked : null,
    readyForDryRun,
    readyForLiveDeployment,
    checks,
  };
}
