import type { OrderBookSummary } from '@polymarket/clob-client';
import type { OrderBookLevel, OrderBookSnapshot } from '../../shared/types.js';

/**
 * Polymarket official CLOB taker fee formula:
 * fee = shares * (feeRateBps / 10_000) * price * (1 - price), rounded to 5 decimals.
 */
export function calculatePolymarketTakerFeeUsd(
  shares: number,
  price: number,
  feeRateBps: number
): number {
  if (
    !Number.isFinite(shares) ||
    !Number.isFinite(price) ||
    !Number.isFinite(feeRateBps) ||
    shares <= 0 ||
    price <= 0 ||
    price >= 1 ||
    feeRateBps <= 0
  ) {
    return 0;
  }
  const feeRate = feeRateBps / 10_000;
  const raw = shares * feeRate * price * (1 - price);
  return Math.round(raw * 100_000) / 100_000;
}

export function summarizeOrderBook(
  tokenId: string,
  book: Partial<OrderBookSummary> | null | undefined,
  feeRateBps = 0
): OrderBookSnapshot {
  const parseLevels = (
    raw: Array<{ price?: string; size?: string }> | undefined,
    asc: boolean
  ): OrderBookLevel[] => {
    if (!Array.isArray(raw)) return [];
    const parsed = raw
      .map((lvl) => ({
        price: Number(lvl.price),
        size: Number(lvl.size),
      }))
      .filter(
        (lvl) =>
          Number.isFinite(lvl.price) &&
          Number.isFinite(lvl.size) &&
          lvl.price > 0 &&
          lvl.size > 0
      );
    parsed.sort((a, b) => (asc ? a.price - b.price : b.price - a.price));
    return parsed;
  };

  const asks = parseLevels(book?.asks, true);
  const bids = parseLevels(book?.bids, false);

  const bestAsk = asks[0] ?? null;
  const bestBid = bids[0] ?? null;

  const askDepthUsd = Number(
    asks.reduce((sum, level) => sum + level.price * level.size, 0).toFixed(4)
  );
  const bidDepthUsd = Number(
    bids.reduce((sum, level) => sum + level.price * level.size, 0).toFixed(4)
  );
  const spread =
    bestAsk && bestBid ? Number((bestAsk.price - bestBid.price).toFixed(6)) : null;

  return {
    tokenId,
    bestAskPrice: bestAsk ? bestAsk.price : null,
    bestAskSize: bestAsk ? bestAsk.size : null,
    bestBidPrice: bestBid ? bestBid.price : null,
    bestBidSize: bestBid ? bestBid.size : null,
    askDepthUsd,
    bidDepthUsd,
    spread,
    tickSize: book?.tick_size ?? '0.01',
    negRisk: Boolean(book?.neg_risk),
    feeRateBps,
    asks: asks.slice(0, 10),
    bids: bids.slice(0, 10),
  };
}
