import { AssetType, type ApiKeyCreds, type ClobClient } from '@polymarket/clob-client';
import type { AccountSnapshot, AuthCheckItem } from '../../shared/types.js';
import type { ServerPolymarketEnv } from '../config/env.js';
import {
  createAuthenticatedClobClient,
  createL1ClobClient,
  createReadOnlyClobClient,
  deriveSignerAddressFromPrivateKey,
  extractClobError,
} from './sdkClient.js';
import { verifyRelayerConnection } from './relayerClient.js';

export function formatUsdcUnits(raw: string | number | undefined | null): number | null {
  if (raw === undefined || raw === null) return null;
  const str = String(raw).trim();
  if (!str) return null;
  const num = Number(str);
  if (!Number.isFinite(num)) return null;
  // Polymarket CLOB collateral balance/allowance is returned in 6-decimal base units (micro-USDC).
  if (/^\d+$/.test(str)) {
    return Number((num / 1_000_000).toFixed(6));
  }
  return Number(num.toFixed(6));
}

export function extractRawAllowance(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null;
  const record = payload as { allowance?: string; allowances?: Record<string, string> };
  if (typeof record.allowance === 'string' && record.allowance.trim().length > 0) {
    return record.allowance;
  }
  if (record.allowances && typeof record.allowances === 'object') {
    const values = Object.values(record.allowances).filter(
      (v): v is string => typeof v === 'string' && v.trim().length > 0
    );
    if (values.length > 0) {
      values.sort((a, b) => Number(a) - Number(b));
      return values[0];
    }
  }
  return null;
}

export function parseGammaTokenIds(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
  }
  if (typeof raw === 'string') {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
      }
    } catch {
      return [];
    }
  }
  return [];
}

export function addressesEqual(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

async function fetchJsonWithTimeout<T>(url: string, init?: RequestInit, timeoutMs = 8000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} from ${new URL(url).hostname}`);
    }
    return (await response.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

async function readProxyOwnerOnChain(rpcUrl: string, proxyAddress: string): Promise<string | null> {
  try {
    const res = await fetchJsonWithTimeout<{ result?: string; error?: { message?: string } }>(rpcUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'eth_call',
        params: [{ to: proxyAddress, data: '0x8da5cb5b' }, 'latest'],
      }),
    });
    const resultHex = res.result;
    if (!resultHex || !/^0x[a-fA-F0-9]{64}$/.test(resultHex)) {
      return null;
    }
    return `0x${resultHex.slice(-40)}`;
  } catch {
    return null;
  }
}

export async function runStage4AuthVerification(env: ServerPolymarketEnv): Promise<{
  snapshot: AccountSnapshot;
  derivedCreds: ApiKeyCreds | null;
}> {
  const checks: AuthCheckItem[] = [];
  let derivedCreds: ApiKeyCreds | null = null;

  const snapshot: AccountSnapshot = {
    authenticated: false,
    verifiedAtIso: new Date().toISOString(),
    geoblock: { checked: false, blocked: null, country: null, region: null },
    walletIdentity: {
      signerAddress: env.signerAddress,
      funderAddress: env.funderAddress,
      ownerMatchesOnChain: null,
      profileName: null,
    },
    clobAuth: {
      serverOk: false,
      serverTime: null,
      closedOnly: null,
      apiKeyCount: null,
      authSource: 'NONE',
    },
    collateral: {
      balanceUsdc: null,
      allowanceUsdc: null,
      rawBalance: null,
      rawAllowance: null,
    },
    openOrdersCount: null,
    openPositionsCount: null,
    checks,
  };

  // 1. Wallet Identity Verification
  const walletStart = Date.now();
  let derivedAddress: string | null = null;
  if (!env.privateKey) {
    checks.push({
      id: 'wallet_identity',
      label: 'Wallet Identity & Proxy Ownership',
      status: 'FAIL',
      detail: 'POLYMARKET_PRIVATE_KEY is missing from server secrets.',
      latencyMs: Date.now() - walletStart,
    });
  } else {
    try {
      derivedAddress = deriveSignerAddressFromPrivateKey(env.privateKey);
      snapshot.walletIdentity.signerAddress = derivedAddress;
      const signerMatchesEnv = env.signerAddress
        ? addressesEqual(derivedAddress, env.signerAddress)
        : true;

      let resolvedProxy = env.funderAddress;
      try {
        const profile = await fetchJsonWithTimeout<{
          name?: string;
          pseudonym?: string;
          proxyWallet?: string;
        }>(`${env.gammaHost}/public-profile?address=${derivedAddress}`);
        snapshot.walletIdentity.profileName = profile.name ?? profile.pseudonym ?? null;
        if (!resolvedProxy && profile.proxyWallet) {
          resolvedProxy = profile.proxyWallet;
          snapshot.walletIdentity.funderAddress = profile.proxyWallet;
        }
      } catch {
        // Gamma profile lookup is non-fatal if RPC owner() check succeeds.
      }

      if (resolvedProxy && env.signatureType === 1) {
        const onChainOwner = await readProxyOwnerOnChain(env.rpcUrl, resolvedProxy);
        if (onChainOwner) {
          snapshot.walletIdentity.ownerMatchesOnChain = addressesEqual(onChainOwner, derivedAddress);
        }
      } else if (env.signatureType === 0) {
        snapshot.walletIdentity.ownerMatchesOnChain = true;
      }

      if (!signerMatchesEnv) {
        checks.push({
          id: 'wallet_identity',
          label: 'Wallet Identity & Proxy Ownership',
          status: 'FAIL',
          detail: `Derived EOA ${derivedAddress} does not match configured POLYMARKET_SIGNER_ADDRESS.`,
          latencyMs: Date.now() - walletStart,
        });
      } else if (snapshot.walletIdentity.ownerMatchesOnChain === false) {
        checks.push({
          id: 'wallet_identity',
          label: 'Wallet Identity & Proxy Ownership',
          status: 'FAIL',
          detail: `Funder proxy ${resolvedProxy} owner() on Polygon does not match signer ${derivedAddress}.`,
          latencyMs: Date.now() - walletStart,
        });
      } else {
        checks.push({
          id: 'wallet_identity',
          label: 'Wallet Identity & Proxy Ownership',
          status: 'PASS',
          detail: `Signer ${derivedAddress} verified${resolvedProxy ? ` → Proxy ${resolvedProxy}` : ''}${
            snapshot.walletIdentity.profileName ? ` (${snapshot.walletIdentity.profileName})` : ''
          }.`,
          latencyMs: Date.now() - walletStart,
        });
      }
    } catch (err) {
      checks.push({
        id: 'wallet_identity',
        label: 'Wallet Identity & Proxy Ownership',
        status: 'FAIL',
        detail: err instanceof Error ? err.message : 'Failed to derive wallet identity.',
        latencyMs: Date.now() - walletStart,
      });
    }
  }

  // 2. Geographic Eligibility Verification
  const geoStart = Date.now();
  try {
    const geo = await fetchJsonWithTimeout<{
      blocked?: boolean;
      country?: string;
      region?: string;
    }>('https://polymarket.com/api/geoblock');
    snapshot.geoblock = {
      checked: true,
      blocked: Boolean(geo.blocked),
      country: geo.country ?? null,
      region: geo.region ?? null,
    };
    checks.push({
      id: 'geoblock',
      label: 'Geographic Eligibility',
      status: geo.blocked ? 'FAIL' : 'PASS',
      detail: geo.blocked
        ? `Server IP blocked by Polymarket (${geo.country ?? 'Unknown'} ${geo.region ?? ''}).`
        : `Eligible region (${geo.country ?? 'OK'}${geo.region ? ` / ${geo.region}` : ''}).`,
      latencyMs: Date.now() - geoStart,
    });
  } catch (err) {
    checks.push({
      id: 'geoblock',
      label: 'Geographic Eligibility',
      status: 'WARN',
      detail: `Geoblock check failed: ${err instanceof Error ? err.message : 'Network error'}.`,
      latencyMs: Date.now() - geoStart,
    });
  }

  // 3. CLOB API Authentication (L1 / L2)
  const authStart = Date.now();
  let authedClient: ClobClient | null = null;
  const readOnlyClient = createReadOnlyClobClient(env);

  try {
    const [okRes, serverTime] = await Promise.all([
      readOnlyClient.getOk(),
      readOnlyClient.getServerTime(),
    ]);
    const okError = extractClobError(okRes);
    snapshot.clobAuth.serverOk = !okError;
    snapshot.clobAuth.serverTime = typeof serverTime === 'number' ? serverTime : null;
  } catch {
    snapshot.clobAuth.serverOk = false;
  }

  if (env.privateKey && derivedAddress) {
    try {
      let creds: ApiKeyCreds | null =
        env.clobApiKey && env.clobApiSecret && env.clobApiPassphrase
          ? {
              key: env.clobApiKey,
              secret: env.clobApiSecret,
              passphrase: env.clobApiPassphrase,
            }
          : null;
      let authSource: 'ENV_CREDS' | 'L1_DERIVED' = creds ? 'ENV_CREDS' : 'L1_DERIVED';

      if (creds) {
        const candidateClient = createAuthenticatedClobClient(env, creds);
        const keysRes = await candidateClient.getApiKeys();
        const keysErr = extractClobError(keysRes);
        if (keysErr) {
          // Fall back to L1 derivation if provided env creds fail verification.
          creds = null;
        } else {
          authedClient = candidateClient;
          snapshot.clobAuth.apiKeyCount = Array.isArray(keysRes?.apiKeys) ? keysRes.apiKeys.length : 1;
        }
      }

      if (!creds) {
        const l1Client = createL1ClobClient(env);
        const derived = await l1Client.createOrDeriveApiKey();
        const deriveErr = extractClobError(derived);
        if (deriveErr || !derived?.key) {
          throw new Error(deriveErr ?? 'Failed to derive CLOB L2 credentials via L1 EIP-712 signing.');
        }
        derivedCreds = derived;
        creds = derived;
        authSource = 'L1_DERIVED';
        authedClient = createAuthenticatedClobClient(env, creds);
        const keysRes = await authedClient.getApiKeys();
        const keysErr = extractClobError(keysRes);
        if (keysErr) {
          throw new Error(keysErr);
        }
        snapshot.clobAuth.apiKeyCount = Array.isArray(keysRes?.apiKeys) ? keysRes.apiKeys.length : 1;
      }

      if (authedClient) {
        const banRes = await authedClient.getClosedOnlyMode();
        const banErr = extractClobError(banRes);
        snapshot.clobAuth.closedOnly = banErr ? null : Boolean(banRes?.closed_only);
        snapshot.clobAuth.authSource = authSource;
        snapshot.authenticated = true;
        checks.push({
          id: 'clob_auth',
          label: 'CLOB L1/L2 Authentication',
          status: snapshot.clobAuth.closedOnly ? 'WARN' : 'PASS',
          detail: `Authenticated (${authSource === 'ENV_CREDS' ? 'server L2 secrets' : 'L1 EIP-712 derived'}). Active keys: ${
            snapshot.clobAuth.apiKeyCount ?? 1
          }. Closed-only: ${String(snapshot.clobAuth.closedOnly ?? false)}.`,
          latencyMs: Date.now() - authStart,
        });
      }
    } catch (err) {
      checks.push({
        id: 'clob_auth',
        label: 'CLOB L1/L2 Authentication',
        status: 'FAIL',
        detail: err instanceof Error ? err.message : 'CLOB L2 authentication failed.',
        latencyMs: Date.now() - authStart,
      });
    }
  } else {
    checks.push({
      id: 'clob_auth',
      label: 'CLOB L1/L2 Authentication',
      status: 'SKIPPED',
      detail: 'Skipped because valid signer key is unavailable.',
      latencyMs: Date.now() - authStart,
    });
  }

  // 4. Balance, Allowance, Open Orders & Open Positions Retrieval
  const balStart = Date.now();
  if (authedClient) {
    try {
      const [balRes, ordersRes] = await Promise.all([
        authedClient.getBalanceAllowance({ asset_type: AssetType.COLLATERAL }),
        authedClient.getOpenOrders(undefined, true),
      ]);
      const balErr = extractClobError(balRes);
      if (balErr) {
        throw new Error(balErr);
      }
      const rawAllowance = extractRawAllowance(balRes);
      snapshot.collateral = {
        balanceUsdc: formatUsdcUnits(balRes?.balance),
        allowanceUsdc: formatUsdcUnits(rawAllowance),
        rawBalance: balRes?.balance ?? null,
        rawAllowance,
      };
      snapshot.openOrdersCount = Array.isArray(ordersRes) ? ordersRes.length : 0;

      const funder = snapshot.walletIdentity.funderAddress ?? snapshot.walletIdentity.signerAddress;
      if (funder) {
        try {
          const posRes = await fetchJsonWithTimeout<{ data?: unknown[] }>(
            `${env.dataApiHost}/positions?user=${funder}&status=OPEN&limit=50`
          );
          snapshot.openPositionsCount = Array.isArray(posRes.data) ? posRes.data.length : 0;
        } catch {
          snapshot.openPositionsCount = null;
        }
      }

      checks.push({
        id: 'balance_allowance',
        label: 'Balance, Allowance & Account State',
        status: 'PASS',
        detail: `Collateral: $${(snapshot.collateral.balanceUsdc ?? 0).toFixed(2)} USDC.e · Allowance: $${(
          snapshot.collateral.allowanceUsdc ?? 0
        ).toFixed(2)} · Open orders: ${snapshot.openOrdersCount ?? 0}.`,
        latencyMs: Date.now() - balStart,
      });
    } catch (err) {
      checks.push({
        id: 'balance_allowance',
        label: 'Balance, Allowance & Account State',
        status: 'FAIL',
        detail: err instanceof Error ? err.message : 'Failed to retrieve CLOB collateral balance.',
        latencyMs: Date.now() - balStart,
      });
    }
  } else {
    checks.push({
      id: 'balance_allowance',
      label: 'Balance, Allowance & Account State',
      status: 'SKIPPED',
      detail: 'Skipped until CLOB authentication succeeds.',
      latencyMs: Date.now() - balStart,
    });
  }

  // 5. Gamma Market Data Retrieval Testing
  const gammaStart = Date.now();
  let sampleTokenId: string | null = null;
  try {
    const markets = await fetchJsonWithTimeout<
      Array<{ id?: string; question?: string; clobTokenIds?: unknown; acceptingOrders?: boolean }>
    >(`${env.gammaHost}/markets?active=true&closed=false&limit=10`);

    const activeWithTokens = markets.filter((m) => parseGammaTokenIds(m.clobTokenIds).length >= 2);
    if (activeWithTokens.length === 0) {
      throw new Error('Gamma API returned 0 active markets with CLOB token IDs.');
    }
    sampleTokenId = parseGammaTokenIds(activeWithTokens[0].clobTokenIds)[0] ?? null;
    checks.push({
      id: 'gamma_markets',
      label: 'Gamma Market Discovery Feed',
      status: 'PASS',
      detail: `Retrieved ${markets.length} active markets (${activeWithTokens.length} with CLOB token IDs).`,
      latencyMs: Date.now() - gammaStart,
    });
  } catch (err) {
    checks.push({
      id: 'gamma_markets',
      label: 'Gamma Market Discovery Feed',
      status: 'FAIL',
      detail: err instanceof Error ? err.message : 'Gamma API market retrieval failed.',
      latencyMs: Date.now() - gammaStart,
    });
  }

  // 6. Order-Book Retrieval Testing
  const bookStart = Date.now();
  if (sampleTokenId) {
    try {
      const book = await readOnlyClient.getOrderBook(sampleTokenId);
      const bookErr = extractClobError(book);
      if (bookErr) {
        throw new Error(bookErr);
      }
      const bidCount = Array.isArray(book?.bids) ? book.bids.length : 0;
      const askCount = Array.isArray(book?.asks) ? book.asks.length : 0;
      checks.push({
        id: 'order_book',
        label: 'CLOB Order-Book Retrieval',
        status: 'PASS',
        detail: `Fetched live order book (bids: ${bidCount}, asks: ${askCount}, tick: ${book?.tick_size ?? 'n/a'}).`,
        latencyMs: Date.now() - bookStart,
      });
    } catch (err) {
      checks.push({
        id: 'order_book',
        label: 'CLOB Order-Book Retrieval',
        status: 'FAIL',
        detail: err instanceof Error ? err.message : 'Order-book retrieval failed.',
        latencyMs: Date.now() - bookStart,
      });
    }
  } else {
    checks.push({
      id: 'order_book',
      label: 'CLOB Order-Book Retrieval',
      status: 'SKIPPED',
      detail: 'Skipped because no active CLOB token ID was returned by Gamma.',
      latencyMs: Date.now() - bookStart,
    });
  }

  // 7. Polymarket Relayer API Header Verification
  const relayerStart = Date.now();
  const relayerResult = await verifyRelayerConnection(env);
  snapshot.relayer = relayerResult;
  checks.push({
    id: 'relayer_auth',
    label: 'Relayer API & Gasless Headers',
    status: relayerResult.authenticated
      ? 'PASS'
      : relayerResult.configured
        ? 'FAIL'
        : 'WARN',
    detail: relayerResult.detail,
    latencyMs: Date.now() - relayerStart,
  });

  return { snapshot, derivedCreds };
}
