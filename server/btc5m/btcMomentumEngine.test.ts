import test from 'node:test';
import assert from 'node:assert/strict';
import type {
  AccountSnapshot,
  Btc5mWindowState,
  BtcMomentumTradeRecord,
  OrderBookSnapshot,
} from '../../shared/types.js';
import {
  computeBtcMomentumPerformance,
  DEFAULT_BTC_MOMENTUM_CONFIG,
  evaluateBtcMomentumEntry,
  evaluateEarlySaleExit,
  resolveBtcStakeUsd,
  settleBtcMomentumTrade,
  walkAsksForFixedStake,
} from './btcMomentumEngine.js';

function makeBook(params: {
  tokenId?: string;
  asks?: Array<{ price: number; size: number }>;
  bids?: Array<{ price: number; size: number }>;
  feeRateBps?: number;
}): OrderBookSnapshot {
  const asks = params.asks ?? [];
  const bids = params.bids ?? [];
  return {
    tokenId: params.tokenId ?? 'tok-up',
    bestAskPrice: asks[0]?.price ?? null,
    bestAskSize: asks[0]?.size ?? null,
    bestBidPrice: bids[0]?.price ?? null,
    bestBidSize: bids[0]?.size ?? null,
    askDepthUsd: asks.reduce((s, l) => s + l.price * l.size, 0),
    bidDepthUsd: bids.reduce((s, l) => s + l.price * l.size, 0),
    spread: asks[0] && bids[0] ? asks[0].price - bids[0].price : null,
    tickSize: '0.01',
    negRisk: false,
    feeRateBps: params.feeRateBps ?? 1000,
    asks,
    bids,
  };
}

function makeWindow(overrides: Partial<Btc5mWindowState> = {}): Btc5mWindowState {
  return {
    slug: 'btc-updown-5m-1796119800',
    conditionId: '0xcond1',
    question: 'Bitcoin Up or Down - 5m',
    windowStartIso: '2026-12-01T10:10:00Z',
    windowEndIso: '2026-12-01T10:15:00Z',
    secondsRemaining: 25,
    inEntryWindow: true,
    resolutionSource: 'https://data.chain.link/streams/btc-usd-twap-60s-streams',
    openBtcPrice: 95000,
    currentBtcPrice: 95031,
    priceDeltaUsd: 31,
    signalDirection: 'UP',
    priceSource: 'Polymarket Official Open + Coinbase BTC/USD',
    upTokenId: 'tok-up',
    downTokenId: 'tok-down',
    upBook: makeBook({ tokenId: 'tok-up', asks: [{ price: 0.90, size: 100 }] }),
    downBook: makeBook({ tokenId: 'tok-down', asks: [{ price: 0.12, size: 100 }] }),
    acceptingOrders: true,
    alreadyTradedWindow: false,
    entryEvaluationNote: null,
    ...overrides,
  };
}

test('walkAsksForFixedStake accounts for fees, depth, and rejects thin or low-ROI asks', () => {
  const profitable = walkAsksForFixedStake(
    makeBook({ asks: [{ price: 0.90, size: 100 }], feeRateBps: 1000 }),
    25
  );
  assert.equal(profitable.fillable, true);
  assert.ok(profitable.projectedWinProfitUsd >= 0.5);
  assert.ok(profitable.projectedWinRoiPct >= 2.0);
  assert.ok(profitable.entryFeeUsd > 0);

  const thin = walkAsksForFixedStake(
    makeBook({ asks: [{ price: 0.90, size: 10 }], feeRateBps: 1000 }),
    25
  );
  assert.equal(thin.fillable, false);
  assert.match(thin.reason ?? '', /Insufficient ask liquidity/);

  const tooExpensive = walkAsksForFixedStake(
    makeBook({ asks: [{ price: 0.985, size: 100 }], feeRateBps: 1000 }),
    25
  );
  assert.equal(tooExpensive.fillable, true);
  assert.ok(tooExpensive.projectedWinRoiPct < 2.0);
});

test('evaluateBtcMomentumEntry enforces T-30s timing, ±$29 delta, duplicate block, and >=2% ROI', () => {
  assert.equal(DEFAULT_BTC_MOMENTUM_CONFIG.stage, 'REAL');
  const betaConfig = { ...DEFAULT_BTC_MOMENTUM_CONFIG, stage: 'BETA' as const };

  // Outside 30s window -> rejected
  const earlyWait = evaluateBtcMomentumEntry({
    window: makeWindow({ secondsRemaining: 45, inEntryWindow: false }),
    config: betaConfig,
    hasOpenTrade: false,
    tradedConditionIds: new Set(),
    account: null,
  });
  assert.equal(earlyWait.shouldEnter, false);

  // Below $29 delta -> rejected
  const smallMove = evaluateBtcMomentumEntry({
    window: makeWindow({ currentBtcPrice: 95028.5, priceDeltaUsd: 28.5 }),
    config: betaConfig,
    hasOpenTrade: false,
    tradedConditionIds: new Set(),
    account: null,
  });
  assert.equal(smallMove.shouldEnter, false);

  // Valid +$31 UP signal at 25s left -> enters
  const validUp = evaluateBtcMomentumEntry({
    window: makeWindow(),
    config: betaConfig,
    hasOpenTrade: false,
    tradedConditionIds: new Set(),
    account: null,
  });
  assert.equal(validUp.shouldEnter, true);
  assert.equal(validUp.direction, 'UP');

  // Valid -$32 DOWN signal at 20s left -> enters DOWN
  const validDown = evaluateBtcMomentumEntry({
    window: makeWindow({
      secondsRemaining: 20,
      currentBtcPrice: 94968,
      priceDeltaUsd: -32,
      downBook: makeBook({ tokenId: 'tok-down', asks: [{ price: 0.88, size: 100 }] }),
    }),
    config: betaConfig,
    hasOpenTrade: false,
    tradedConditionIds: new Set(),
    account: null,
  });
  assert.equal(validDown.shouldEnter, true);
  assert.equal(validDown.direction, 'DOWN');

  // Duplicate conditionId blocked
  const duplicate = evaluateBtcMomentumEntry({
    window: makeWindow(),
    config: betaConfig,
    hasOpenTrade: false,
    tradedConditionIds: new Set(['0xcond1']),
    account: null,
  });
  assert.equal(duplicate.shouldEnter, false);
  assert.match(duplicate.reason, /Duplicate/);

  // Winning settlement ROI < 2% rejected
  const lowRoi = evaluateBtcMomentumEntry({
    window: makeWindow({
      upBook: makeBook({ tokenId: 'tok-up', asks: [{ price: 0.985, size: 100 }] }),
    }),
    config: betaConfig,
    hasOpenTrade: false,
    tradedConditionIds: new Set(),
    account: null,
  });
  assert.equal(lowRoi.shouldEnter, false);
  assert.match(lowRoi.reason, /below required 2\.0%/);
});

test('evaluateEarlySaleExit triggers only at >= 3% executable net ROI and holds below 3%', () => {
  const trade: BtcMomentumTradeRecord = {
    id: 't1',
    stage: 'BETA',
    marketSlug: 'btc-updown-5m-1',
    conditionId: 'c1',
    question: 'BTC Up or Down',
    direction: 'UP',
    tokenId: 'tok-up',
    stakeUsd: 25,
    entryPrice: 0.90,
    shares: 27.5,
    entryCostUsd: 24.75,
    entryFeeUsd: 0.2475,
    entrySlippageUsd: 0,
    projectedWinProfitUsd: 2.5025,
    projectedWinRoiPct: 10.01,
    openBtcPrice: 95000,
    entryBtcPrice: 95035,
    entryBtcDeltaUsd: 35,
    secondsRemainingAtEntry: 25,
    enteredAtIso: '2026-12-01T10:14:35Z',
    windowEndIso: '2026-12-01T10:15:00Z',
    orderId: 'beta-1',
    status: 'OPEN',
    exitReason: 'OPEN',
    exitPrice: null,
    exitProceedsUsd: null,
    exitFeeUsd: 0,
    netProfitUsd: null,
    netRoiPct: null,
    closedAtIso: null,
    currentBidRoiPct: null,
  };

  // Below 3% net exit -> hold
  const holdEval = evaluateEarlySaleExit(
    trade,
    makeBook({ bids: [{ price: 0.92, size: 100 }], feeRateBps: 1000 }),
    3.0
  );
  assert.equal(holdEval.fillable, true);
  assert.equal(holdEval.shouldSell, false);

  // At >= 3% net exit after exit fees -> early sell
  const sellEval = evaluateEarlySaleExit(
    trade,
    makeBook({ bids: [{ price: 0.95, size: 100 }], feeRateBps: 1000 }),
    3.0
  );
  assert.equal(sellEval.fillable, true);
  assert.equal(sellEval.shouldSell, true);
  assert.ok(sellEval.netProfitUsd >= 0.75);
  assert.ok(sellEval.netRoiPct >= 3.0);
});

test('settleBtcMomentumTrade and computeBtcMomentumPerformance track losses, drawdown, and Real gate', () => {
  const baseOpen: BtcMomentumTradeRecord = {
    id: 't1',
    stage: 'BETA',
    marketSlug: 'btc-updown-5m-1',
    conditionId: 'c1',
    question: 'BTC Up or Down',
    direction: 'UP',
    tokenId: 'tok-up',
    stakeUsd: 25,
    entryPrice: 0.90,
    shares: 27.5,
    entryCostUsd: 24.75,
    entryFeeUsd: 0.25,
    entrySlippageUsd: 0,
    projectedWinProfitUsd: 2.5,
    projectedWinRoiPct: 10,
    openBtcPrice: 95000,
    entryBtcPrice: 95035,
    entryBtcDeltaUsd: 35,
    secondsRemainingAtEntry: 25,
    enteredAtIso: '2026-12-01T10:14:35Z',
    windowEndIso: '2026-12-01T10:15:00Z',
    orderId: 'beta-1',
    status: 'OPEN',
    exitReason: 'OPEN',
    exitPrice: null,
    exitProceedsUsd: null,
    exitFeeUsd: 0,
    netProfitUsd: null,
    netRoiPct: null,
    closedAtIso: null,
    currentBidRoiPct: null,
  };

  const win = settleBtcMomentumTrade(
    { ...baseOpen, id: 'w1', closedAtIso: null },
    'UP',
    '2026-12-01T10:15:01Z'
  );
  assert.equal(win.exitReason, 'SETTLED_WIN');
  assert.equal(win.netProfitUsd, 2.5);

  const loss = settleBtcMomentumTrade(
    { ...baseOpen, id: 'l1', closedAtIso: null },
    'DOWN',
    '2026-12-01T10:20:01Z'
  );
  assert.equal(loss.exitReason, 'SETTLED_LOSS');
  assert.equal(loss.netProfitUsd, -25);

  const history: BtcMomentumTradeRecord[] = [win, loss];
  const perf = computeBtcMomentumPerformance(history, DEFAULT_BTC_MOMENTUM_CONFIG, null);
  assert.equal(perf.totalTrades, 2);
  assert.equal(perf.winningTrades, 1);
  assert.equal(perf.losingTrades, 1);
  assert.equal(perf.winRatePct, 50);
  assert.equal(perf.maxDrawdownUsd, 25);
  assert.equal(perf.totalFeesUsd, 0.5);
  assert.equal(perf.realStageUnlocked, false);

  // Unlock Real gate with 20 Beta trades including losses + valid auth & region & $5 balance
  const twentyTrades: BtcMomentumTradeRecord[] = Array.from({ length: 19 }, (_, idx) => ({
    ...win,
    id: `w-${idx}`,
    closedAtIso: `2026-12-01T10:${String(idx).padStart(2, '0')}:01Z`,
  }));
  twentyTrades.push(loss);

  const readyAccount: AccountSnapshot = {
    authenticated: true,
    verifiedAtIso: '2026-12-01T10:00:00Z',
    geoblock: { checked: true, blocked: false, country: 'IE', region: 'DUB' },
    walletIdentity: {
      signerAddress: '0x3558560bCBDf5cc6D32C737040902D7d9Fe20D7c',
      funderAddress: '0xaf80dd1cb3f2f9a38ab6a740f94d7d3028ebf54f',
      ownerMatchesOnChain: true,
      profileName: 'thecrash2026',
    },
    clobAuth: {
      serverOk: true,
      serverTime: 1796120000,
      closedOnly: false,
      apiKeyCount: 1,
      authSource: 'ENV_CREDS',
    },
    collateral: { balanceUsdc: 25, allowanceUsdc: 25, rawBalance: '25000000', rawAllowance: '25000000' },
    openOrdersCount: 0,
    openPositionsCount: 0,
    checks: [],
  };

  const unlockedPerf = computeBtcMomentumPerformance(
    twentyTrades,
    DEFAULT_BTC_MOMENTUM_CONFIG,
    readyAccount
  );
  assert.equal(unlockedPerf.realStageUnlocked, true);
  assert.equal(unlockedPerf.realStageGateReason, null);
});

test('resolveBtcStakeUsd truncates current account balance to whole dollar', () => {
  const fundedAccount: AccountSnapshot = {
    authenticated: true,
    verifiedAtIso: '2026-12-01T10:00:00Z',
    geoblock: { checked: true, blocked: false, country: 'IE', region: 'DUB' },
    walletIdentity: {
      signerAddress: '0x3558560bCBDf5cc6D32C737040902D7d9Fe20D7c',
      funderAddress: '0xaf80dd1cb3f2f9a38ab6a740f94d7d3028ebf54f',
      ownerMatchesOnChain: true,
      profileName: 'thecrash2026',
    },
    clobAuth: {
      serverOk: true,
      serverTime: 1796120000,
      closedOnly: false,
      apiKeyCount: 1,
      authSource: 'ENV_CREDS',
    },
    collateral: {
      balanceUsdc: 42.97,
      allowanceUsdc: 42.97,
      rawBalance: '42970000',
      rawAllowance: '42970000',
    },
    openOrdersCount: 0,
    openPositionsCount: 0,
    checks: [],
  };

  // Truncates 42.97 -> 42 (not rounded to 43)
  const betaFunded = resolveBtcStakeUsd(DEFAULT_BTC_MOMENTUM_CONFIG, fundedAccount);
  assert.equal(betaFunded.stakeUsd, 42);
  assert.equal(betaFunded.usingFallbackBeta, false);

  const realFunded = resolveBtcStakeUsd(
    { ...DEFAULT_BTC_MOMENTUM_CONFIG, stage: 'REAL' },
    fundedAccount
  );
  assert.equal(realFunded.stakeUsd, 42);

  // Zero balance in REAL truncates to 0 and blocks trade
  const zeroReal = resolveBtcStakeUsd(
    { ...DEFAULT_BTC_MOMENTUM_CONFIG, stage: 'REAL' },
    { ...fundedAccount, collateral: { ...fundedAccount.collateral, balanceUsdc: 0.99 } }
  );
  assert.equal(zeroReal.stakeUsd, 0);

  const blockedZeroEntry = evaluateBtcMomentumEntry({
    window: makeWindow(),
    config: { ...DEFAULT_BTC_MOMENTUM_CONFIG, stage: 'REAL' },
    hasOpenTrade: false,
    tradedConditionIds: new Set(),
    account: { ...fundedAccount, collateral: { ...fundedAccount.collateral, balanceUsdc: 0.99 } },
  });
  assert.equal(blockedZeroEntry.shouldEnter, false);
  assert.match(blockedZeroEntry.reason, /Truncated account balance/);
});
