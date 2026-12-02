import test from 'node:test';
import assert from 'node:assert/strict';
import { ClobWsFeedService, computeReconnectDelayMs } from './clobWsFeed.js';
import { calculatePolymarketTakerFeeUsd, summarizeOrderBook } from './orderBook.js';

test('summarizeOrderBook sorts asks ascending, bids descending, and computes depth & spread', () => {
  const snap = summarizeOrderBook(
    'tok-up',
    {
      asks: [
        { price: '0.52', size: '10' },
        { price: '0.48', size: '25' },
      ],
      bids: [
        { price: '0.44', size: '15' },
        { price: '0.46', size: '20' },
      ],
      tick_size: '0.01',
      neg_risk: false,
    },
    1000
  );

  assert.equal(snap.bestAskPrice, 0.48);
  assert.equal(snap.bestAskSize, 25);
  assert.equal(snap.bestBidPrice, 0.46);
  assert.equal(snap.bestBidSize, 20);
  assert.equal(snap.spread, 0.02);
  assert.equal(snap.feeRateBps, 1000);
  assert.equal(snap.askDepthUsd, Number((0.48 * 25 + 0.52 * 10).toFixed(4)));
});

test('calculatePolymarketTakerFeeUsd matches official CLOB fee formula', () => {
  const fee = calculatePolymarketTakerFeeUsd(10, 0.5, 1000);
  assert.equal(fee, 0.25);
  assert.equal(calculatePolymarketTakerFeeUsd(0, 0.5, 1000), 0);
  assert.equal(calculatePolymarketTakerFeeUsd(10, 1.0, 1000), 0);
});

test('computeReconnectDelayMs caps exponential backoff and ClobWsFeedService tracks autoReconnect state', () => {
  assert.equal(computeReconnectDelayMs(1), 2000);
  assert.equal(computeReconnectDelayMs(2), 4000);
  assert.equal(computeReconnectDelayMs(3), 8000);
  assert.equal(computeReconnectDelayMs(4), 16000);
  assert.equal(computeReconnectDelayMs(5), 30000);
  assert.equal(computeReconnectDelayMs(10), 30000);

  const feed = new ClobWsFeedService();
  assert.equal(feed.getWsState().wsAutoReconnect, true);
  assert.equal(feed.getWsState().wsFeedStatus, 'DISCONNECTED');

  const disabled = feed.setAutoReconnect(false);
  assert.equal(disabled.wsAutoReconnect, false);

  const enabled = feed.setAutoReconnect(true);
  assert.equal(enabled.wsAutoReconnect, true);
  feed.stopWebSocketFeed();
});
