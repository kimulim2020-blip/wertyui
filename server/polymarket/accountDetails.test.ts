import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeOpenOrders, normalizePositions } from './accountDetails.js';

test('normalizeOpenOrders maps CLOB order objects cleanly', () => {
  const orders = normalizeOpenOrders([
    {
      id: '0xorder-1',
      market: '0xcond-1',
      asset_id: '123456',
      side: 'buy',
      outcome: 'Yes',
      price: '0.24',
      original_size: '10',
      size_matched: '2.5',
      status: 'live',
      order_type: 'gtc',
      created_at: 1700000000,
    },
    {
      // missing id should be ignored
      market: '0xcond-2',
    },
  ]);

  assert.equal(orders.length, 1);
  assert.equal(orders[0].id, '0xorder-1');
  assert.equal(orders[0].side, 'BUY');
  assert.equal(orders[0].price, 0.24);
  assert.equal(orders[0].originalSize, 10);
  assert.equal(orders[0].sizeMatched, 2.5);
  assert.equal(orders[0].status, 'LIVE');
  assert.ok(orders[0].createdAtIso);
});

test('normalizePositions handles Data API array and { data } payloads and filters zero-size rows', () => {
  const fromArray = normalizePositions([
    {
      asset: 'tok-yes',
      conditionId: 'cond-1',
      title: 'Will event X happen?',
      outcome: 'Yes',
      size: 20,
      avgPrice: 0.4,
      curPrice: 0.55,
      currentValue: 11,
      cashPnl: 3,
      percentPnl: 37.5,
      redeemable: false,
    },
    {
      asset: 'tok-zero',
      title: 'Closed zero row',
      size: 0,
    },
  ]);

  assert.equal(fromArray.length, 1);
  assert.equal(fromArray[0].title, 'Will event X happen?');
  assert.equal(fromArray[0].currentValueUsd, 11);
  assert.equal(fromArray[0].cashPnlUsd, 3);
  assert.equal(fromArray[0].percentPnl, 37.5);

  const fromWrapped = normalizePositions({
    data: [
      {
        asset_id: 'tok-no',
        condition_id: 'cond-2',
        question: 'Market Y',
        outcome: 'No',
        shares: '5',
        avg_price: '0.20',
        cur_price: '0.30',
      },
    ],
  });

  assert.equal(fromWrapped.length, 1);
  assert.equal(fromWrapped[0].currentValueUsd, 1.5);
  assert.equal(fromWrapped[0].cashPnlUsd, 0.5);
  assert.equal(fromWrapped[0].percentPnl, 50);
});
