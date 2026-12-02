import { AssetType, type ApiKeyCreds } from '@polymarket/clob-client';
import type {
  AccountDetailsSnapshot,
  AccountSnapshot,
  LiveAccountPosition,
  LiveOpenOrder,
} from '../../shared/types.js';
import type { ServerPolymarketEnv } from '../config/env.js';
import {
  createAuthenticatedClobClient,
  extractClobError,
} from './sdkClient.js';
import { extractRawAllowance, formatUsdcUnits } from './authVerifier.js';

function toNum(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function toIsoOrNull(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const ms = value > 1e12 ? value : value * 1000;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const numeric = Number(value);
    if (Number.isFinite(numeric) && /^\d+(\.\d+)?$/.test(value.trim())) {
      const ms = numeric > 1e12 ? numeric : numeric * 1000;
      const d = new Date(ms);
      return Number.isNaN(d.getTime()) ? null : d.toISOString();
    }
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  return null;
}

export function normalizeOpenOrders(raw: unknown): LiveOpenOrder[] {
  if (!Array.isArray(raw)) return [];
  const orders: LiveOpenOrder[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const id = String(row.id ?? row.orderID ?? row.order_id ?? '').trim();
    if (!id) continue;
    orders.push({
      id,
      market: String(row.market ?? row.condition_id ?? row.conditionId ?? ''),
      assetId: String(row.asset_id ?? row.assetId ?? row.token_id ?? ''),
      side: String(row.side ?? 'BUY').toUpperCase(),
      outcome: String(row.outcome ?? '—'),
      price: Number(toNum(row.price, 0).toFixed(4)),
      originalSize: Number(toNum(row.original_size ?? row.originalSize ?? row.size, 0).toFixed(4)),
      sizeMatched: Number(toNum(row.size_matched ?? row.sizeMatched, 0).toFixed(4)),
      status: String(row.status ?? 'LIVE').toUpperCase(),
      orderType: String(row.order_type ?? row.orderType ?? row.type ?? 'GTC').toUpperCase(),
      createdAtIso: toIsoOrNull(row.created_at ?? row.createdAt ?? row.timestamp),
    });
  }
  return orders;
}

export function normalizePositions(raw: unknown): LiveAccountPosition[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as { data?: unknown[] }).data)
      ? (raw as { data: unknown[] }).data
      : [];

  const positions: LiveAccountPosition[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const size = toNum(row.size ?? row.shares ?? row.amount, 0);
    if (size <= 0) continue;

    const avgPrice = toNum(row.avgPrice ?? row.avg_price ?? row.entryPrice, 0);
    const curPrice = toNum(row.curPrice ?? row.cur_price ?? row.price, avgPrice);
    const currentValueUsd =
      row.currentValue !== undefined || row.current_value !== undefined
        ? toNum(row.currentValue ?? row.current_value, size * curPrice)
        : size * curPrice;
    const cashPnlUsd =
      row.cashPnl !== undefined || row.cash_pnl !== undefined
        ? toNum(row.cashPnl ?? row.cash_pnl, currentValueUsd - size * avgPrice)
        : currentValueUsd - size * avgPrice;
    const costBasis = size * avgPrice;
    const percentPnl =
      row.percentPnl !== undefined || row.percent_pnl !== undefined
        ? toNum(row.percentPnl ?? row.percent_pnl, 0)
        : costBasis > 0
          ? (cashPnlUsd / costBasis) * 100
          : 0;

    positions.push({
      assetId: String(row.asset ?? row.asset_id ?? row.tokenId ?? ''),
      conditionId: String(row.conditionId ?? row.condition_id ?? ''),
      title: String(row.title ?? row.question ?? row.market ?? 'Unknown Market'),
      outcome: String(row.outcome ?? '—'),
      size: Number(size.toFixed(4)),
      avgPrice: Number(avgPrice.toFixed(4)),
      curPrice: Number(curPrice.toFixed(4)),
      currentValueUsd: Number(currentValueUsd.toFixed(4)),
      cashPnlUsd: Number(cashPnlUsd.toFixed(4)),
      percentPnl: Number(percentPnl.toFixed(2)),
      endDateIso: toIsoOrNull(row.endDate ?? row.end_date_iso),
      redeemable: Boolean(row.redeemable),
    });
  }

  return positions.sort((a, b) => b.currentValueUsd - a.currentValueUsd);
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 8000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} from ${new URL(url).hostname}`);
    }
    return (await response.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchLiveAccountDetails(
  env: ServerPolymarketEnv,
  derivedCreds: ApiKeyCreds | null,
  accountSnapshot: AccountSnapshot | null
): Promise<AccountDetailsSnapshot> {
  const funderAddress =
    accountSnapshot?.walletIdentity.funderAddress ??
    env.funderAddress ??
    accountSnapshot?.walletIdentity.signerAddress ??
    env.signerAddress;

  const creds: ApiKeyCreds | null =
    derivedCreds ??
    (env.clobApiKey && env.clobApiSecret && env.clobApiPassphrase
      ? {
          key: env.clobApiKey,
          secret: env.clobApiSecret,
          passphrase: env.clobApiPassphrase,
        }
      : null);

  let balanceUsdc = accountSnapshot?.collateral.balanceUsdc ?? null;
  let allowanceUsdc = accountSnapshot?.collateral.allowanceUsdc ?? null;
  let openOrders: LiveOpenOrder[] = [];
  let ordersNote: string | null = null;
  let authenticated = Boolean(accountSnapshot?.authenticated);

  if (env.privateKey && creds) {
    try {
      const authedClient = createAuthenticatedClobClient(env, creds);
      const [balRes, ordersRes] = await Promise.all([
        authedClient.getBalanceAllowance({ asset_type: AssetType.COLLATERAL }),
        authedClient.getOpenOrders(undefined, true),
      ]);
      const balErr = extractClobError(balRes);
      if (!balErr) {
        balanceUsdc = formatUsdcUnits(balRes?.balance);
        allowanceUsdc = formatUsdcUnits(extractRawAllowance(balRes));
        authenticated = true;
      }
      const orderErr = extractClobError(ordersRes);
      if (orderErr) {
        ordersNote = orderErr;
      } else {
        openOrders = normalizeOpenOrders(ordersRes);
      }
    } catch (err) {
      ordersNote = err instanceof Error ? err.message : 'Unable to query CLOB open orders.';
    }
  } else {
    ordersNote = 'Run Stage 4 Auth Verification to inspect authenticated CLOB open orders.';
  }

  let positions: LiveAccountPosition[] = [];
  let positionsNote: string | null = null;

  if (funderAddress) {
    try {
      const rawPositions = await fetchJsonWithTimeout<unknown>(
        `${env.dataApiHost}/positions?user=${encodeURIComponent(funderAddress)}&sizeThreshold=0.01&limit=50`
      );
      positions = normalizePositions(rawPositions);
    } catch (err) {
      positionsNote =
        err instanceof Error ? err.message : 'Unable to query Polymarket Data API positions.';
    }
  } else {
    positionsNote = 'No proxy/funder wallet address configured.';
  }

  return {
    syncedAtIso: new Date().toISOString(),
    funderAddress: funderAddress ?? null,
    authenticated,
    balanceUsdc,
    allowanceUsdc,
    openOrders,
    positions,
    ordersNote,
    positionsNote,
  };
}

export async function cancelLiveClobOrder(
  env: ServerPolymarketEnv,
  derivedCreds: ApiKeyCreds | null,
  orderId: string
): Promise<{ cancelled: boolean; error: string | null }> {
  const creds: ApiKeyCreds | null =
    derivedCreds ??
    (env.clobApiKey && env.clobApiSecret && env.clobApiPassphrase
      ? {
          key: env.clobApiKey,
          secret: env.clobApiSecret,
          passphrase: env.clobApiPassphrase,
        }
      : null);

  if (!env.privateKey || !creds) {
    return {
      cancelled: false,
      error: 'CLOB L2 credentials are required before cancelling live orders.',
    };
  }

  const client = createAuthenticatedClobClient(env, creds);
  const res = await client.cancelOrder({ orderID: orderId });
  const err = extractClobError(res);
  if (err) {
    return { cancelled: false, error: err };
  }
  return { cancelled: true, error: null };
}
