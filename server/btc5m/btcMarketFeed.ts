import type { ClobClient } from '@polymarket/clob-client';
import type {
  Btc5mWindowState,
  BtcMomentumDirection,
  OrderBookSnapshot,
} from '../../shared/types.js';
import type { ServerPolymarketEnv } from '../config/env.js';
import { parseGammaTokenIds } from '../polymarket/authVerifier.js';
import { summarizeOrderBook } from '../polymarket/orderBook.js';

export function getCurrent5mWindowStartSec(nowMs = Date.now()): number {
  return Math.floor(nowMs / 1000 / 300) * 300;
}

export function buildBtc5mSlug(windowStartSec: number): string {
  return `btc-updown-5m-${windowStartSec}`;
}

interface Gamma5mEventResponse {
  id?: string;
  slug?: string;
  title?: string;
  closed?: boolean;
  markets?: Array<{
    id?: string;
    conditionId?: string;
    question?: string;
    endDate?: string;
    eventStartTime?: string;
    resolutionSource?: string;
    outcomes?: unknown;
    outcomePrices?: unknown;
    clobTokenIds?: unknown;
    acceptingOrders?: boolean;
    closed?: boolean;
    takerBaseFee?: number;
  }>;
}

function parseJsonStringArray(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((v) => String(v));
  }
  if (typeof raw === 'string') {
    try {
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.map((v) => String(v)) : [];
    } catch {
      return [];
    }
  }
  return [];
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 6000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} from ${new URL(url).hostname}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

export interface OfficialCryptoPricePayload {
  openPrice: number | null;
  closePrice: number | null;
  completed: boolean;
}

export async function fetchOfficialBtcWindowPrices(
  windowStartIso: string,
  windowEndIso: string
): Promise<OfficialCryptoPricePayload> {
  try {
    const url =
      `https://polymarket.com/api/crypto/crypto-price?symbol=BTC` +
      `&eventStartTime=${encodeURIComponent(windowStartIso)}` +
      `&variant=fiveminute&endDate=${encodeURIComponent(windowEndIso)}`;
    const payload = await fetchJsonWithTimeout<{
      openPrice?: number | null;
      closePrice?: number | null;
      completed?: boolean;
    }>(url, 5000);
    return {
      openPrice:
        typeof payload.openPrice === 'number' && Number.isFinite(payload.openPrice)
          ? payload.openPrice
          : null,
      closePrice:
        typeof payload.closePrice === 'number' && Number.isFinite(payload.closePrice)
          ? payload.closePrice
          : null,
      completed: Boolean(payload.completed),
    };
  } catch {
    return { openPrice: null, closePrice: null, completed: false };
  }
}

export async function fetchLiveBtcSpotUsd(): Promise<{ price: number | null; source: string }> {
  try {
    const cb = await fetchJsonWithTimeout<{ data?: { amount?: string } }>(
      'https://api.coinbase.com/v2/prices/BTC-USD/spot',
      4000
    );
    const parsed = Number(cb?.data?.amount);
    if (Number.isFinite(parsed) && parsed > 0) {
      return { price: parsed, source: 'Polymarket Official Open + Coinbase BTC/USD' };
    }
  } catch {
    // Fall through to secondary exchange ticker.
  }

  try {
    const bn = await fetchJsonWithTimeout<{ price?: string }>(
      'https://data-api.binance.vision/api/v3/ticker/price?symbol=BTCUSDT',
      4000
    );
    const parsed = Number(bn?.price);
    if (Number.isFinite(parsed) && parsed > 0) {
      return { price: parsed, source: 'Polymarket Official Open + Binance BTC/USDT' };
    }
  } catch {
    // Both live spot sources unavailable.
  }

  return { price: null, source: 'Unavailable' };
}

async function fetchClobBookWithFee(
  clobClient: ClobClient,
  tokenId: string,
  fallbackFeeBps: number
): Promise<OrderBookSnapshot | null> {
  try {
    const [summary, feeRate] = await Promise.all([
      clobClient.getOrderBook(tokenId),
      clobClient.getFeeRateBps(tokenId).catch(() => fallbackFeeBps),
    ]);
    const effectiveFeeBps =
      typeof feeRate === 'number' && Number.isFinite(feeRate) && feeRate >= 0
        ? feeRate
        : fallbackFeeBps;
    return summarizeOrderBook(tokenId, summary, effectiveFeeBps);
  } catch {
    return null;
  }
}

export async function fetchLiveBtc5mWindow(params: {
  env: ServerPolymarketEnv;
  clobClient: ClobClient;
  nowMs?: number;
  entryWindowSeconds?: number;
  minBtcMoveUsd?: number;
  tradedConditionIds?: Set<string>;
  cachedOpenPriceBySlug?: Map<string, number>;
}): Promise<Btc5mWindowState | null> {
  const {
    env,
    clobClient,
    nowMs = Date.now(),
    entryWindowSeconds = 30,
    minBtcMoveUsd = 29,
    tradedConditionIds = new Set(),
    cachedOpenPriceBySlug = new Map(),
  } = params;

  const windowStartSec = getCurrent5mWindowStartSec(nowMs);
  const slug = buildBtc5mSlug(windowStartSec);

  const events = await fetchJsonWithTimeout<Gamma5mEventResponse[]>(
    `${env.gammaHost}/events?slug=${encodeURIComponent(slug)}`,
    6000
  );
  const event = Array.isArray(events) ? events[0] : null;
  const market = event?.markets?.[0];
  if (!market || !market.conditionId) {
    return null;
  }

  const outcomes = parseJsonStringArray(market.outcomes);
  const tokenIds = parseGammaTokenIds(market.clobTokenIds);
  if (tokenIds.length < 2) {
    return null;
  }

  const upIdx = outcomes.findIndex((o) => o.trim().toLowerCase() === 'up');
  const downIdx = outcomes.findIndex((o) => o.trim().toLowerCase() === 'down');
  const upTokenId = tokenIds[upIdx >= 0 ? upIdx : 0];
  const downTokenId = tokenIds[downIdx >= 0 ? downIdx : 1];

  const windowStartIso =
    market.eventStartTime ?? new Date(windowStartSec * 1000).toISOString();
  const windowEndIso =
    market.endDate ?? new Date((windowStartSec + 300) * 1000).toISOString();
  const endMs = Date.parse(windowEndIso);
  const secondsRemaining = Math.max(0, Math.floor((endMs - nowMs) / 1000));
  const fallbackFeeBps =
    typeof market.takerBaseFee === 'number' && Number.isFinite(market.takerBaseFee)
      ? market.takerBaseFee
      : 1000;

  const [officialPrices, spot, upBook, downBook] = await Promise.all([
    fetchOfficialBtcWindowPrices(windowStartIso, windowEndIso),
    fetchLiveBtcSpotUsd(),
    fetchClobBookWithFee(clobClient, upTokenId, fallbackFeeBps),
    fetchClobBookWithFee(clobClient, downTokenId, fallbackFeeBps),
  ]);

  let openBtcPrice = officialPrices.openPrice;
  if (openBtcPrice !== null) {
    cachedOpenPriceBySlug.set(slug, openBtcPrice);
    if (cachedOpenPriceBySlug.size > 12) {
      const oldestSlug = cachedOpenPriceBySlug.keys().next().value;
      if (oldestSlug) cachedOpenPriceBySlug.delete(oldestSlug);
    }
  } else {
    openBtcPrice = cachedOpenPriceBySlug.get(slug) ?? null;
  }

  const currentBtcPrice = spot.price;
  const priceDeltaUsd =
    openBtcPrice !== null && currentBtcPrice !== null
      ? Number((currentBtcPrice - openBtcPrice).toFixed(2))
      : null;

  let signalDirection: BtcMomentumDirection | null = null;
  if (priceDeltaUsd !== null) {
    if (priceDeltaUsd >= minBtcMoveUsd) {
      signalDirection = 'UP';
    } else if (priceDeltaUsd <= -minBtcMoveUsd) {
      signalDirection = 'DOWN';
    }
  }

  return {
    slug,
    conditionId: market.conditionId,
    question: market.question ?? `Bitcoin Up or Down (${slug})`,
    windowStartIso,
    windowEndIso,
    secondsRemaining,
    inEntryWindow: secondsRemaining > 0 && secondsRemaining <= entryWindowSeconds,
    resolutionSource:
      market.resolutionSource ??
      'https://data.chain.link/streams/btc-usd-twap-60s-streams',
    openBtcPrice,
    currentBtcPrice,
    priceDeltaUsd,
    signalDirection,
    priceSource: spot.source,
    upTokenId,
    downTokenId,
    upBook,
    downBook,
    acceptingOrders: Boolean(market.acceptingOrders),
    alreadyTradedWindow: tradedConditionIds.has(market.conditionId),
    entryEvaluationNote: null,
  };
}

export async function fetchBtc5mSettlementOutcome(params: {
  env: ServerPolymarketEnv;
  slug: string;
  windowStartIso: string;
  windowEndIso: string;
}): Promise<{
  settled: boolean;
  winningDirection: BtcMomentumDirection | null;
  settlementBtcPrice: number | null;
}> {
  const { env, slug, windowStartIso, windowEndIso } = params;

  try {
    const events = await fetchJsonWithTimeout<Gamma5mEventResponse[]>(
      `${env.gammaHost}/events?slug=${encodeURIComponent(slug)}`,
      6000
    );
    const market = Array.isArray(events) ? events[0]?.markets?.[0] : null;
    if (market?.closed) {
      const outcomes = parseJsonStringArray(market.outcomes);
      const prices = parseJsonStringArray(market.outcomePrices).map(Number);
      const upIdx = outcomes.findIndex((o) => o.trim().toLowerCase() === 'up');
      const downIdx = outcomes.findIndex((o) => o.trim().toLowerCase() === 'down');
      if (upIdx >= 0 && prices[upIdx] >= 0.99) {
        const official = await fetchOfficialBtcWindowPrices(windowStartIso, windowEndIso);
        return {
          settled: true,
          winningDirection: 'UP',
          settlementBtcPrice: official.closePrice,
        };
      }
      if (downIdx >= 0 && prices[downIdx] >= 0.99) {
        const official = await fetchOfficialBtcWindowPrices(windowStartIso, windowEndIso);
        return {
          settled: true,
          winningDirection: 'DOWN',
          settlementBtcPrice: official.closePrice,
        };
      }
    }
  } catch {
    // Fall back to official Chainlink close price check below.
  }

  const official = await fetchOfficialBtcWindowPrices(windowStartIso, windowEndIso);
  if (official.completed && official.openPrice !== null && official.closePrice !== null) {
    return {
      settled: true,
      winningDirection: official.closePrice >= official.openPrice ? 'UP' : 'DOWN',
      settlementBtcPrice: official.closePrice,
    };
  }

  return { settled: false, winningDirection: null, settlementBtcPrice: null };
}
