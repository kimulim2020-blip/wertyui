import { randomUUID } from 'node:crypto';
import { OrderType, Side, type ClobClient } from '@polymarket/clob-client';
import type {
  AccountSnapshot,
  Btc5mWindowState,
  BtcMomentumConfig,
  BtcMomentumDirection,
  BtcMomentumPerformance,
  BtcMomentumSnapshot,
  BtcMomentumTradeRecord,
  BtcStrategyStage,
  OrderBookSnapshot,
} from '../../shared/types.js';
import type { ServerPolymarketEnv } from '../config/env.js';
import { extractClobError } from '../polymarket/sdkClient.js';
import {
  calculatePolymarketTakerFeeUsd,
  summarizeOrderBook,
} from '../polymarket/orderBook.js';
import {
  fetchBtc5mSettlementOutcome,
  fetchLiveBtc5mWindow,
} from './btcMarketFeed.js';

export const DEFAULT_BTC_MOMENTUM_CONFIG: BtcMomentumConfig = {
  stage: 'REAL',
  betaStakeUsd: 25,
  realStakeUsd: 5,
  effectiveStakeUsd: 25,
  stakeSizingRule: 'Math.floor(accountBalanceUsdc) (Beta fallback $25 when balance < $1)',
  entryWindowSeconds: 30,
  minBtcMoveUsd: 29,
  minSettlementRoiPct: 2.0,
  earlySaleRoiPct: 3.0,
  minBetaSampleForReal: 20,
};

export function resolveBtcStakeUsd(
  config: BtcMomentumConfig,
  account: AccountSnapshot | null
): { stakeUsd: number; truncatedBalanceUsd: number | null; usingFallbackBeta: boolean } {
  const rawBalance = account?.collateral.balanceUsdc;
  const truncatedBalanceUsd =
    typeof rawBalance === 'number' && Number.isFinite(rawBalance) && rawBalance >= 0
      ? Math.floor(rawBalance)
      : null;

  if (config.stage === 'REAL') {
    return {
      stakeUsd: truncatedBalanceUsd ?? 0,
      truncatedBalanceUsd,
      usingFallbackBeta: false,
    };
  }

  if (truncatedBalanceUsd !== null && truncatedBalanceUsd >= 1) {
    return {
      stakeUsd: truncatedBalanceUsd,
      truncatedBalanceUsd,
      usingFallbackBeta: false,
    };
  }

  return {
    stakeUsd: config.betaStakeUsd,
    truncatedBalanceUsd,
    usingFallbackBeta: true,
  };
}

export interface StakeAskWalkResult {
  fillable: boolean;
  shares: number;
  vwapEntryPrice: number;
  bestAskPrice: number;
  entryCostUsd: number;
  entryFeeUsd: number;
  totalAllInCostUsd: number;
  entrySlippageUsd: number;
  projectedWinGrossUsd: number;
  projectedWinProfitUsd: number;
  projectedWinRoiPct: number;
  reason?: string;
}

export function walkAsksForFixedStake(
  book: OrderBookSnapshot | null,
  stakeUsd: number
): StakeAskWalkResult {
  if (!book || !Array.isArray(book.asks) || book.asks.length === 0) {
    return {
      fillable: false,
      shares: 0,
      vwapEntryPrice: 0,
      bestAskPrice: 0,
      entryCostUsd: 0,
      entryFeeUsd: 0,
      totalAllInCostUsd: 0,
      entrySlippageUsd: 0,
      projectedWinGrossUsd: 0,
      projectedWinProfitUsd: 0,
      projectedWinRoiPct: 0,
      reason: 'No executable asks available on CLOB book.',
    };
  }

  const sortedAsks = [...book.asks].sort((a, b) => a.price - b.price);
  const bestAskPrice = sortedAsks[0].price;

  let remainingUsd = stakeUsd;
  let totalShares = 0;
  let totalNotionalUsd = 0;
  let totalFeeUsd = 0;

  for (const level of sortedAsks) {
    if (level.price <= 0 || level.price >= 1 || level.size <= 0) continue;
    const feePerShare = calculatePolymarketTakerFeeUsd(1, level.price, book.feeRateBps);
    const allInPerShare = level.price + feePerShare;
    if (allInPerShare <= 0) continue;

    const maxSharesAtLevel = Math.min(level.size, remainingUsd / allInPerShare);
    if (maxSharesAtLevel <= 1e-6) break;

    const levelNotional = maxSharesAtLevel * level.price;
    const levelFee = calculatePolymarketTakerFeeUsd(
      maxSharesAtLevel,
      level.price,
      book.feeRateBps
    );
    totalShares += maxSharesAtLevel;
    totalNotionalUsd += levelNotional;
    totalFeeUsd += levelFee;
    remainingUsd -= levelNotional + levelFee;

    if (remainingUsd <= 0.01) {
      remainingUsd = 0;
      break;
    }
  }

  if (remainingUsd > 0.05 || totalShares <= 0) {
    return {
      fillable: false,
      shares: Number(totalShares.toFixed(4)),
      vwapEntryPrice:
        totalShares > 0 ? Number((totalNotionalUsd / totalShares).toFixed(6)) : 0,
      bestAskPrice,
      entryCostUsd: Number(totalNotionalUsd.toFixed(4)),
      entryFeeUsd: Number(totalFeeUsd.toFixed(5)),
      totalAllInCostUsd: Number((totalNotionalUsd + totalFeeUsd).toFixed(4)),
      entrySlippageUsd: 0,
      projectedWinGrossUsd: Number(totalShares.toFixed(4)),
      projectedWinProfitUsd: 0,
      projectedWinRoiPct: 0,
      reason: `Insufficient ask liquidity to fill full $${stakeUsd.toFixed(2)} stake.`,
    };
  }

  const shares = Number(totalShares.toFixed(4));
  const entryCostUsd = Number(totalNotionalUsd.toFixed(4));
  const entryFeeUsd = Number(totalFeeUsd.toFixed(5));
  const totalAllInCostUsd = Number((entryCostUsd + entryFeeUsd).toFixed(4));
  const vwapEntryPrice = Number((entryCostUsd / shares).toFixed(6));
  const entrySlippageUsd = Number(
    Math.max(0, entryCostUsd - bestAskPrice * shares).toFixed(5)
  );
  const projectedWinGrossUsd = Number(shares.toFixed(4));
  const projectedWinProfitUsd = Number((projectedWinGrossUsd - totalAllInCostUsd).toFixed(4));
  const projectedWinRoiPct =
    totalAllInCostUsd > 0
      ? Number(((projectedWinProfitUsd / totalAllInCostUsd) * 100).toFixed(3))
      : 0;

  return {
    fillable: true,
    shares,
    vwapEntryPrice,
    bestAskPrice,
    entryCostUsd,
    entryFeeUsd,
    totalAllInCostUsd,
    entrySlippageUsd,
    projectedWinGrossUsd,
    projectedWinProfitUsd,
    projectedWinRoiPct,
  };
}

export interface EarlySaleBidEvalResult {
  fillable: boolean;
  shouldSell: boolean;
  vwapExitPrice: number;
  grossProceedsUsd: number;
  exitFeeUsd: number;
  netProceedsUsd: number;
  netProfitUsd: number;
  netRoiPct: number;
  reason: string;
}

export function evaluateEarlySaleExit(
  trade: BtcMomentumTradeRecord,
  bidBook: OrderBookSnapshot | null,
  earlySaleRoiPct = 3.0
): EarlySaleBidEvalResult {
  const totalEntryOutlay = trade.entryCostUsd + trade.entryFeeUsd;
  if (!bidBook || !Array.isArray(bidBook.bids) || bidBook.bids.length === 0) {
    return {
      fillable: false,
      shouldSell: false,
      vwapExitPrice: 0,
      grossProceedsUsd: 0,
      exitFeeUsd: 0,
      netProceedsUsd: 0,
      netProfitUsd: 0,
      netRoiPct: 0,
      reason: 'No executable bids on CLOB order book.',
    };
  }

  const sortedBids = [...bidBook.bids].sort((a, b) => b.price - a.price);
  let remainingShares = trade.shares;
  let filledShares = 0;
  let grossProceeds = 0;
  let exitFeeUsd = 0;

  for (const level of sortedBids) {
    if (level.price <= 0 || level.price >= 1 || level.size <= 0) continue;
    const take = Math.min(remainingShares, level.size);
    grossProceeds += take * level.price;
    exitFeeUsd += calculatePolymarketTakerFeeUsd(take, level.price, bidBook.feeRateBps);
    filledShares += take;
    remainingShares -= take;
    if (remainingShares <= 1e-6) {
      remainingShares = 0;
      break;
    }
  }

  if (remainingShares > 1e-4 || filledShares <= 0) {
    return {
      fillable: false,
      shouldSell: false,
      vwapExitPrice: filledShares > 0 ? Number((grossProceeds / filledShares).toFixed(6)) : 0,
      grossProceedsUsd: Number(grossProceeds.toFixed(4)),
      exitFeeUsd: Number(exitFeeUsd.toFixed(5)),
      netProceedsUsd: Number((grossProceeds - exitFeeUsd).toFixed(4)),
      netProfitUsd: 0,
      netRoiPct: 0,
      reason: 'Insufficient bid liquidity to unwind full position.',
    };
  }

  const vwapExitPrice = Number((grossProceeds / trade.shares).toFixed(6));
  const roundedGross = Number(grossProceeds.toFixed(4));
  const roundedFee = Number(exitFeeUsd.toFixed(5));
  const netProceedsUsd = Number((roundedGross - roundedFee).toFixed(4));
  const netProfitUsd = Number((netProceedsUsd - totalEntryOutlay).toFixed(4));
  const netRoiPct =
    totalEntryOutlay > 0 ? Number(((netProfitUsd / totalEntryOutlay) * 100).toFixed(3)) : 0;

  const shouldSell = netRoiPct + 1e-9 >= earlySaleRoiPct;

  return {
    fillable: true,
    shouldSell,
    vwapExitPrice,
    grossProceedsUsd: roundedGross,
    exitFeeUsd: roundedFee,
    netProceedsUsd,
    netProfitUsd,
    netRoiPct,
    reason: shouldSell
      ? `Executable bid exit achieves +${netRoiPct.toFixed(2)}% net ROI (>= ${earlySaleRoiPct.toFixed(1)}%).`
      : `Current executable bid exit ROI is ${netRoiPct.toFixed(2)}% (< ${earlySaleRoiPct.toFixed(1)}% target); holding.`,
  };
}

export function settleBtcMomentumTrade(
  trade: BtcMomentumTradeRecord,
  winningDirection: BtcMomentumDirection,
  closedAtIso = new Date().toISOString()
): BtcMomentumTradeRecord {
  const totalEntryOutlay = trade.entryCostUsd + trade.entryFeeUsd;
  const won = trade.direction === winningDirection;
  const exitProceedsUsd = won ? Number(trade.shares.toFixed(4)) : 0;
  const netProfitUsd = Number((exitProceedsUsd - totalEntryOutlay).toFixed(4));
  const netRoiPct =
    totalEntryOutlay > 0 ? Number(((netProfitUsd / totalEntryOutlay) * 100).toFixed(3)) : 0;

  return {
    ...trade,
    status: 'CLOSED',
    exitReason: won ? 'SETTLED_WIN' : 'SETTLED_LOSS',
    exitPrice: won ? 1 : 0,
    exitProceedsUsd,
    exitFeeUsd: 0,
    netProfitUsd,
    netRoiPct,
    closedAtIso,
    currentBidRoiPct: null,
  };
}

export interface EntryEvaluationDecision {
  shouldEnter: boolean;
  direction: BtcMomentumDirection | null;
  tokenId: string | null;
  walk: StakeAskWalkResult | null;
  reason: string;
}

export function evaluateBtcMomentumEntry(params: {
  window: Btc5mWindowState;
  config: BtcMomentumConfig;
  hasOpenTrade: boolean;
  tradedConditionIds: Set<string>;
  account: AccountSnapshot | null;
}): EntryEvaluationDecision {
  const { window, config, hasOpenTrade, tradedConditionIds, account } = params;
  const { stakeUsd, truncatedBalanceUsd } = resolveBtcStakeUsd(config, account);

  if (stakeUsd < 1) {
    return {
      shouldEnter: false,
      direction: null,
      tokenId: null,
      walk: null,
      reason: `Truncated account balance ($${truncatedBalanceUsd ?? 0}) must be at least $1 to place a trade.`,
    };
  }

  if (hasOpenTrade) {
    return {
      shouldEnter: false,
      direction: null,
      tokenId: null,
      walk: null,
      reason: 'An open BTC 5m trade is already being monitored.',
    };
  }
  if (!window.acceptingOrders) {
    return {
      shouldEnter: false,
      direction: null,
      tokenId: null,
      walk: null,
      reason: 'BTC 5m market is not accepting orders.',
    };
  }
  if (tradedConditionIds.has(window.conditionId)) {
    return {
      shouldEnter: false,
      direction: null,
      tokenId: null,
      walk: null,
      reason: 'Duplicate market safeguard: already traded this 5-minute interval.',
    };
  }
  if (!window.resolutionSource || !window.windowStartIso || !window.windowEndIso) {
    return {
      shouldEnter: false,
      direction: null,
      tokenId: null,
      walk: null,
      reason: 'Missing official resolution source or interval timestamps.',
    };
  }
  if (window.openBtcPrice === null || window.currentBtcPrice === null || window.priceDeltaUsd === null) {
    return {
      shouldEnter: false,
      direction: null,
      tokenId: null,
      walk: null,
      reason: 'Official opening or live BTC reference price unavailable.',
    };
  }
  if (window.secondsRemaining <= 0 || window.secondsRemaining > config.entryWindowSeconds) {
    return {
      shouldEnter: false,
      direction: null,
      tokenId: null,
      walk: null,
      reason: `Waiting for T-${config.entryWindowSeconds}s entry window (${window.secondsRemaining}s left).`,
    };
  }

  let direction: BtcMomentumDirection | null = null;
  if (window.priceDeltaUsd >= config.minBtcMoveUsd) {
    direction = 'UP';
  } else if (window.priceDeltaUsd <= -config.minBtcMoveUsd) {
    direction = 'DOWN';
  }

  if (!direction) {
    return {
      shouldEnter: false,
      direction: null,
      tokenId: null,
      walk: null,
      reason: `BTC delta ($${window.priceDeltaUsd >= 0 ? '+' : ''}${window.priceDeltaUsd.toFixed(2)}) has not reached ±$${config.minBtcMoveUsd}.`,
    };
  }

  const tokenId = direction === 'UP' ? window.upTokenId : window.downTokenId;
  const book = direction === 'UP' ? window.upBook : window.downBook;
  const walk = walkAsksForFixedStake(book, stakeUsd);

  if (!walk.fillable) {
    return {
      shouldEnter: false,
      direction,
      tokenId,
      walk,
      reason: walk.reason ?? 'Insufficient CLOB ask liquidity.',
    };
  }

  if (walk.projectedWinRoiPct + 1e-9 < config.minSettlementRoiPct) {
    return {
      shouldEnter: false,
      direction,
      tokenId,
      walk,
      reason: `Projected winning settlement ROI ${walk.projectedWinRoiPct.toFixed(2)}% is below required ${config.minSettlementRoiPct.toFixed(1)}% after fees/slippage.`,
    };
  }

  if (config.stage === 'REAL') {
    if (!account?.authenticated) {
      return {
        shouldEnter: false,
        direction,
        tokenId,
        walk,
        reason: `Stage 4 authentication required before submitting REAL $${stakeUsd} orders.`,
      };
    }
    if (account.geoblock.blocked !== false) {
      return {
        shouldEnter: false,
        direction,
        tokenId,
        walk,
        reason: 'REAL mode blocked: server region failed Polymarket geoblock eligibility.',
      };
    }
    const balance = account.collateral.balanceUsdc ?? 0;
    if (balance + 1e-9 < stakeUsd) {
      return {
        shouldEnter: false,
        direction,
        tokenId,
        walk,
        reason: `Insufficient proxy USDC.e balance ($${balance.toFixed(2)}) for $${stakeUsd.toFixed(2)} REAL trade.`,
      };
    }
  }

  return {
    shouldEnter: true,
    direction,
    tokenId,
    walk,
    reason: `Signal ${direction} (Δ $${window.priceDeltaUsd >= 0 ? '+' : ''}${window.priceDeltaUsd.toFixed(2)}) qualified: ${walk.shares} sh @ $${walk.vwapEntryPrice.toFixed(4)} → +${walk.projectedWinRoiPct.toFixed(2)}% winning ROI.`,
  };
}

export function computeBtcMomentumPerformance(
  history: BtcMomentumTradeRecord[],
  config: BtcMomentumConfig,
  account: AccountSnapshot | null
): BtcMomentumPerformance {
  const closed = history.filter((t) => t.status === 'CLOSED');
  const totalTrades = closed.length;
  const winningTrades = closed.filter((t) => (t.netProfitUsd ?? 0) > 0).length;
  const losingTrades = closed.filter((t) => (t.netProfitUsd ?? 0) <= 0).length;
  const earlySaleCount = closed.filter((t) => t.exitReason === 'EARLY_SALE_3PCT').length;
  const settlementCount = closed.filter(
    (t) => t.exitReason === 'SETTLED_WIN' || t.exitReason === 'SETTLED_LOSS'
  ).length;

  const winRatePct = totalTrades > 0 ? Number(((winningTrades / totalTrades) * 100).toFixed(2)) : 0;
  const averageNetRoiPct =
    totalTrades > 0
      ? Number(
          (closed.reduce((sum, t) => sum + (t.netRoiPct ?? 0), 0) / totalTrades).toFixed(2)
        )
      : 0;
  const earlySaleFrequencyPct =
    totalTrades > 0 ? Number(((earlySaleCount / totalTrades) * 100).toFixed(2)) : 0;
  const settlementFrequencyPct =
    totalTrades > 0 ? Number(((settlementCount / totalTrades) * 100).toFixed(2)) : 0;

  // Compute maximum peak-to-trough equity drawdown chronologically across ALL closed trades.
  const chronological = [...closed].sort((a, b) =>
    (a.closedAtIso ?? a.enteredAtIso).localeCompare(b.closedAtIso ?? b.enteredAtIso)
  );
  let equity = 0;
  let peakEquity = 0;
  let maxDrawdownUsd = 0;
  for (const trade of chronological) {
    equity += trade.netProfitUsd ?? 0;
    if (equity > peakEquity) {
      peakEquity = equity;
    }
    const drawdown = peakEquity - equity;
    if (drawdown > maxDrawdownUsd) {
      maxDrawdownUsd = drawdown;
    }
  }

  const totalFeesUsd = Number(
    history.reduce((sum, t) => sum + t.entryFeeUsd + t.exitFeeUsd, 0).toFixed(5)
  );
  const totalNetProfitUsd = Number(
    closed.reduce((sum, t) => sum + (t.netProfitUsd ?? 0), 0).toFixed(4)
  );

  const betaClosed = closed.filter((t) => t.stage === 'BETA');
  const betaSampleCount = betaClosed.length;
  const betaLossesObserved = betaClosed.filter((t) => (t.netProfitUsd ?? 0) <= 0).length;

  let realStageGateReason: string | null = null;
  if (betaSampleCount < config.minBetaSampleForReal) {
    realStageGateReason = `Complete at least ${config.minBetaSampleForReal} Beta paper trades first (${betaSampleCount}/${config.minBetaSampleForReal} completed).`;
  } else if (betaLossesObserved < 1) {
    realStageGateReason =
      'Beta sample must observe losing market conditions before activating Real $5 trades.';
  } else if (!account?.authenticated) {
    realStageGateReason = 'Run Stage 4 auth verification before enabling Real $5 trades.';
  } else if (account.geoblock.blocked !== false) {
    realStageGateReason = `Real trading blocked in current region (${account.geoblock.country ?? 'Unknown'}). Deploy to an eligible Cloud Run region.`;
  } else if (Math.floor(account.collateral.balanceUsdc ?? 0) < 1) {
    realStageGateReason = `Fund proxy wallet with at least $1.00 USDC.e (truncated whole-dollar stake = $${Math.floor(
      account.collateral.balanceUsdc ?? 0
    )}) before Real mode.`;
  }

  return {
    totalTrades,
    winningTrades,
    losingTrades,
    winRatePct,
    averageNetRoiPct,
    earlySaleFrequencyPct,
    settlementFrequencyPct,
    earlySaleCount,
    settlementCount,
    maxDrawdownUsd: Number(maxDrawdownUsd.toFixed(4)),
    totalFeesUsd,
    totalNetProfitUsd,
    betaSampleCount,
    betaLossesObserved,
    realStageUnlocked: realStageGateReason === null,
    realStageGateReason,
  };
}

export class BtcMomentumBotService {
  private config: BtcMomentumConfig = { ...DEFAULT_BTC_MOMENTUM_CONFIG };
  private running = false;
  private emergencyStopped = false;
  private emergencyStoppedAtIso: string | null = null;
  private emergencyStopReason: string | null = null;
  private cycleInProgress = false;
  private lastTickAtIso: string | null = null;
  private lastError: string | null = null;
  private activeWindow: Btc5mWindowState | null = null;
  private openTrade: BtcMomentumTradeRecord | null = null;
  private history: BtcMomentumTradeRecord[] = [];
  private tradedConditionIds = new Set<string>();
  private cachedOpenPriceBySlug = new Map<string, number>();
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly enableLoop = true) {}

  getLifecycle(): 'STOPPED' | 'RUNNING' | 'EMERGENCY_STOPPED' {
    if (this.emergencyStopped) return 'EMERGENCY_STOPPED';
    return this.running ? 'RUNNING' : 'STOPPED';
  }

  getEmergencyStopInfo(): { atIso: string | null; reason: string | null } {
    return {
      atIso: this.emergencyStoppedAtIso,
      reason: this.emergencyStopReason,
    };
  }

  getSnapshot(account: AccountSnapshot | null): BtcMomentumSnapshot {
    const resolved = resolveBtcStakeUsd(this.config, account);
    return {
      running: this.running,
      cycleInProgress: this.cycleInProgress,
      lastTickAtIso: this.lastTickAtIso,
      lastError: this.lastError,
      config: {
        ...this.config,
        effectiveStakeUsd: resolved.stakeUsd,
        stakeSizingRule: resolved.usingFallbackBeta
          ? `Live balance $${(account?.collateral.balanceUsdc ?? 0).toFixed(2)} → Beta sim $${resolved.stakeUsd} (auto-uses floor(balance) once ≥ $1)`
          : `floor($${(account?.collateral.balanceUsdc ?? 0).toFixed(2)}) = $${resolved.stakeUsd}/trade`,
      },
      activeWindow: this.activeWindow ? { ...this.activeWindow } : null,
      openTrade: this.openTrade ? { ...this.openTrade } : null,
      history: this.history.map((h) => ({ ...h })),
      performance: computeBtcMomentumPerformance(this.history, this.config, account),
    };
  }

  setStage(
    nextStage: BtcStrategyStage,
    account: AccountSnapshot | null,
    operatorConfirmedBetaReview = false
  ): BtcMomentumSnapshot {
    if (nextStage === 'BETA') {
      this.config.stage = 'BETA';
      return this.getSnapshot(account);
    }

    const perf = computeBtcMomentumPerformance(this.history, this.config, account);
    if (!perf.realStageUnlocked) {
      throw new Error(perf.realStageGateReason ?? 'Real $5 trading gate not satisfied.');
    }
    if (!operatorConfirmedBetaReview) {
      throw new Error(
        'Explicit operator confirmation of Beta backtest/paper-trading results is required before activating Real $5 mode.'
      );
    }
    this.config.stage = 'REAL';
    return this.getSnapshot(account);
  }

  start(deps: {
    getEnv: () => ServerPolymarketEnv;
    getClobClient: (stage: BtcStrategyStage) => ClobClient;
    getAccount: () => AccountSnapshot | null;
    onWindowTokens?: (tokenIds: string[]) => void;
  }): BtcMomentumSnapshot {
    if (this.emergencyStopped) {
      throw new Error('Reset Emergency Stop before starting BTC 5m bot.');
    }
    this.running = true;
    this.lastError = null;
    if (this.enableLoop && !this.timer) {
      void this.tick(deps);
      this.timer = setInterval(() => {
        void this.tick(deps);
      }, 2500);
      this.timer.unref?.();
    }
    return this.getSnapshot(deps.getAccount());
  }

  stop(account: AccountSnapshot | null): BtcMomentumSnapshot {
    this.running = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    return this.getSnapshot(account);
  }

  emergencyStop(
    account: AccountSnapshot | null,
    reason = 'Manual operator emergency stop triggered from dashboard.'
  ): BtcMomentumSnapshot {
    this.stop(account);
    this.emergencyStopped = true;
    this.emergencyStoppedAtIso = new Date().toISOString();
    this.emergencyStopReason = reason;
    this.config.stage = 'BETA';
    return this.getSnapshot(account);
  }

  resetEmergencyStop(account: AccountSnapshot | null): BtcMomentumSnapshot {
    this.emergencyStopped = false;
    this.emergencyStoppedAtIso = null;
    this.emergencyStopReason = null;
    return this.getSnapshot(account);
  }

  async tick(deps: {
    getEnv: () => ServerPolymarketEnv;
    getClobClient: (stage: BtcStrategyStage) => ClobClient;
    getAccount: () => AccountSnapshot | null;
    onWindowTokens?: (tokenIds: string[]) => void;
    nowMs?: number;
  }): Promise<BtcMomentumSnapshot> {
    if (this.cycleInProgress) {
      return this.getSnapshot(deps.getAccount());
    }
    this.cycleInProgress = true;
    const nowMs = deps.nowMs ?? Date.now();
    try {
      const env = deps.getEnv();
      const account = deps.getAccount();
      const readClient = deps.getClobClient('BETA');

      // 1. Settle expired open trade if its 5-minute window has finished.
      if (this.openTrade && nowMs >= Date.parse(this.openTrade.windowEndIso)) {
        const settlement = await fetchBtc5mSettlementOutcome({
          env,
          slug: this.openTrade.marketSlug,
          windowStartIso: new Date(
            Date.parse(this.openTrade.windowEndIso) - 300_000
          ).toISOString(),
          windowEndIso: this.openTrade.windowEndIso,
        });
        if (settlement.settled && settlement.winningDirection) {
          const closed = settleBtcMomentumTrade(
            this.openTrade,
            settlement.winningDirection,
            new Date(nowMs).toISOString()
          );
          this.history = [closed, ...this.history.filter((t) => t.id !== closed.id)].slice(0, 100);
          this.openTrade = null;
        }
      }

      // 2. Monitor open trade continuously for >= 3% early sale exit.
      if (this.openTrade && nowMs < Date.parse(this.openTrade.windowEndIso)) {
        const summary = await readClient.getOrderBook(this.openTrade.tokenId).catch(() => null);
        const feeBps = await readClient.getFeeRateBps(this.openTrade.tokenId).catch(() => 1000);
        const bidBook = summary
          ? summarizeOrderBook(this.openTrade.tokenId, summary, feeBps)
          : null;
        const earlyEval = evaluateEarlySaleExit(
          this.openTrade,
          bidBook,
          this.config.earlySaleRoiPct
        );
        this.openTrade.currentBidRoiPct = earlyEval.fillable ? earlyEval.netRoiPct : null;

        if (earlyEval.shouldSell) {
          let orderId: string | null = `sim-exit-${randomUUID().slice(0, 8)}`;
          let executed = true;
          if (this.openTrade.stage === 'REAL') {
            const authClient = deps.getClobClient('REAL');
            const tickSize = await authClient.getTickSize(this.openTrade.tokenId);
            const negRisk = await authClient.getNegRisk(this.openTrade.tokenId);
            const resp = await authClient.createAndPostMarketOrder(
              {
                tokenID: this.openTrade.tokenId,
                amount: this.openTrade.shares,
                price: earlyEval.vwapExitPrice,
                side: Side.SELL,
              },
              { tickSize, negRisk },
              OrderType.FAK
            );
            const errText = extractClobError(resp);
            if (errText || resp?.success === false) {
              executed = false;
              this.lastError = errText ?? 'CLOB rejected early-sale order.';
            } else {
              orderId = typeof resp?.orderID === 'string' ? resp.orderID : orderId;
            }
          }

          if (executed) {
            const closedEarly: BtcMomentumTradeRecord = {
              ...this.openTrade,
              status: 'CLOSED',
              exitReason: 'EARLY_SALE_3PCT',
              exitPrice: earlyEval.vwapExitPrice,
              exitProceedsUsd: earlyEval.netProceedsUsd,
              exitFeeUsd: earlyEval.exitFeeUsd,
              netProfitUsd: earlyEval.netProfitUsd,
              netRoiPct: earlyEval.netRoiPct,
              closedAtIso: new Date(nowMs).toISOString(),
              orderId: this.openTrade.orderId ?? orderId,
              currentBidRoiPct: earlyEval.netRoiPct,
            };
            this.history = [closedEarly, ...this.history.filter((t) => t.id !== closedEarly.id)].slice(
              0,
              100
            );
            this.openTrade = null;
          }
        }
      }

      // 3. Fetch active 5m window + live Chainlink/spot delta.
      const window = await fetchLiveBtc5mWindow({
        env,
        clobClient: readClient,
        nowMs,
        entryWindowSeconds: this.config.entryWindowSeconds,
        minBtcMoveUsd: this.config.minBtcMoveUsd,
        tradedConditionIds: this.tradedConditionIds,
        cachedOpenPriceBySlug: this.cachedOpenPriceBySlug,
      });

      if (window) {
        deps.onWindowTokens?.([window.upTokenId, window.downTokenId]);
        const decision = evaluateBtcMomentumEntry({
          window,
          config: this.config,
          hasOpenTrade: Boolean(this.openTrade),
          tradedConditionIds: this.tradedConditionIds,
          account,
        });
        window.entryEvaluationNote = decision.reason;
        this.activeWindow = window;

        if (this.running && decision.shouldEnter && decision.direction && decision.tokenId && decision.walk) {
          let orderId: string | null = `beta-${randomUUID().slice(0, 8)}`;
          let entrySucceeded = true;

          const resolvedStake = resolveBtcStakeUsd(this.config, account).stakeUsd;
          if (this.config.stage === 'REAL') {
            const authClient = deps.getClobClient('REAL');
            const tickSize = await authClient.getTickSize(decision.tokenId);
            const negRisk = await authClient.getNegRisk(decision.tokenId);
            const signed = await authClient.createOrder(
              {
                tokenID: decision.tokenId,
                price: decision.walk.vwapEntryPrice,
                size: decision.walk.shares,
                side: Side.BUY,
              },
              { tickSize, negRisk }
            );
            const resp = await authClient.postOrder(signed, OrderType.FOK);
            const errText = extractClobError(resp);
            if (errText || resp?.success === false) {
              entrySucceeded = false;
              this.lastError = errText ?? `CLOB rejected REAL $${resolvedStake} FOK buy order.`;
            } else {
              orderId = typeof resp?.orderID === 'string' ? resp.orderID : orderId;
            }
          }

          if (entrySucceeded) {
            const trade: BtcMomentumTradeRecord = {
              id: `btc5m-${randomUUID().slice(0, 10)}`,
              stage: this.config.stage,
              marketSlug: window.slug,
              conditionId: window.conditionId,
              question: window.question,
              direction: decision.direction,
              tokenId: decision.tokenId,
              stakeUsd: resolvedStake,
              entryPrice: decision.walk.vwapEntryPrice,
              shares: decision.walk.shares,
              entryCostUsd: decision.walk.entryCostUsd,
              entryFeeUsd: decision.walk.entryFeeUsd,
              entrySlippageUsd: decision.walk.entrySlippageUsd,
              projectedWinProfitUsd: decision.walk.projectedWinProfitUsd,
              projectedWinRoiPct: decision.walk.projectedWinRoiPct,
              openBtcPrice: window.openBtcPrice!,
              entryBtcPrice: window.currentBtcPrice!,
              entryBtcDeltaUsd: window.priceDeltaUsd!,
              secondsRemainingAtEntry: window.secondsRemaining,
              enteredAtIso: new Date(nowMs).toISOString(),
              windowEndIso: window.windowEndIso,
              orderId,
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
            this.tradedConditionIds.add(window.conditionId);
            if (this.tradedConditionIds.size > 200) {
              const oldestCondition = this.tradedConditionIds.values().next().value;
              if (oldestCondition) this.tradedConditionIds.delete(oldestCondition);
            }
            this.openTrade = trade;
            this.history = [trade, ...this.history].slice(0, 100);
          }
        }
      }

      this.lastTickAtIso = new Date(nowMs).toISOString();
      this.lastError = null;
    } catch (err) {
      this.lastError =
        err instanceof Error ? err.message : 'BTC 5m momentum tick failed.';
    } finally {
      this.cycleInProgress = false;
    }

    return this.getSnapshot(deps.getAccount());
  }
}
