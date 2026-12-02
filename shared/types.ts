export type SignatureType = 0 | 1 | 2 | 3;

export type TradingMode = 'READ_ONLY' | 'LIVE';

export type BotLifecycleState = 'STOPPED' | 'RUNNING' | 'EMERGENCY_STOPPED';

export interface WalletReadinessSummary {
  chainId: number;
  signatureType: SignatureType;
  signatureTypeLabel: string;
  signerAddress: string | null;
  funderAddress: string | null;
  hasPrivateKey: boolean;
  hasClobCredentials: boolean;
  hasRelayerCredentials: boolean;
  rpcConfigured: boolean;
}

export type AuthCheckStatus = 'PASS' | 'FAIL' | 'WARN' | 'SKIPPED';

export interface AuthCheckItem {
  id: string;
  label: string;
  status: AuthCheckStatus;
  detail: string;
  latencyMs?: number;
}

export interface AccountSnapshot {
  authenticated: boolean;
  verifiedAtIso: string | null;
  geoblock: {
    checked: boolean;
    blocked: boolean | null;
    country: string | null;
    region: string | null;
  };
  walletIdentity: {
    signerAddress: string | null;
    funderAddress: string | null;
    ownerMatchesOnChain: boolean | null;
    profileName: string | null;
  };
  clobAuth: {
    serverOk: boolean;
    serverTime: number | null;
    closedOnly: boolean | null;
    apiKeyCount: number | null;
    authSource: 'ENV_CREDS' | 'L1_DERIVED' | 'NONE';
  };
  collateral: {
    balanceUsdc: number | null;
    allowanceUsdc: number | null;
    rawBalance: string | null;
    rawAllowance: string | null;
  };
  openOrdersCount: number | null;
  openPositionsCount: number | null;
  relayer?: {
    configured: boolean;
    authenticated: boolean;
    keyAddress: string | null;
    nonce: string | null;
    detail: string;
  };
  checks: AuthCheckItem[];
}

export interface LiveOpenOrder {
  id: string;
  market: string;
  assetId: string;
  side: string;
  outcome: string;
  price: number;
  originalSize: number;
  sizeMatched: number;
  status: string;
  orderType: string;
  createdAtIso: string | null;
}

export interface LiveAccountPosition {
  assetId: string;
  conditionId: string;
  title: string;
  outcome: string;
  size: number;
  avgPrice: number;
  curPrice: number;
  currentValueUsd: number;
  cashPnlUsd: number;
  percentPnl: number;
  endDateIso: string | null;
  redeemable: boolean;
}

export interface AccountDetailsSnapshot {
  syncedAtIso: string | null;
  funderAddress: string | null;
  authenticated: boolean;
  balanceUsdc: number | null;
  allowanceUsdc: number | null;
  openOrders: LiveOpenOrder[];
  positions: LiveAccountPosition[];
  ordersNote: string | null;
  positionsNote: string | null;
}

export type DeploymentCheckStatus = 'READY' | 'ACTION_REQUIRED' | 'BLOCKED';

export interface DeploymentCheckItem {
  id: string;
  label: string;
  status: DeploymentCheckStatus;
  detail: string;
  remediation: string | null;
}

export interface DeploymentReadinessReport {
  checkedAtIso: string;
  regionEligibleForLive: boolean | null;
  readyForDryRun: boolean;
  readyForLiveDeployment: boolean;
  checks: DeploymentCheckItem[];
}

export interface OrderBookLevel {
  price: number;
  size: number;
}

export interface OrderBookSnapshot {
  tokenId: string;
  bestAskPrice: number | null;
  bestAskSize: number | null;
  bestBidPrice: number | null;
  bestBidSize: number | null;
  askDepthUsd: number;
  bidDepthUsd: number;
  spread: number | null;
  tickSize: string;
  negRisk: boolean;
  feeRateBps: number;
  asks: OrderBookLevel[];
  bids: OrderBookLevel[];
}

export type WsFeedStatus = 'DISCONNECTED' | 'CONNECTING' | 'CONNECTED' | 'ERROR';

export interface ClobWsState {
  wsFeedStatus: WsFeedStatus;
  wsLastMessageIso: string | null;
  wsSubscribedTokens: number;
  wsReconnectAttempts: number;
  wsLastError: string | null;
  wsAutoReconnect: boolean;
}

export type BtcStrategyStage = 'BETA' | 'REAL';

export type BtcMomentumDirection = 'UP' | 'DOWN';

export type BtcTradeExitReason =
  | 'OPEN'
  | 'EARLY_SALE_3PCT'
  | 'SETTLED_WIN'
  | 'SETTLED_LOSS'
  | 'EMERGENCY_EXIT';

export interface BtcMomentumConfig {
  stage: BtcStrategyStage;
  betaStakeUsd: number;
  realStakeUsd: number;
  effectiveStakeUsd: number;
  stakeSizingRule: string;
  entryWindowSeconds: number;
  minBtcMoveUsd: number;
  minSettlementRoiPct: number;
  earlySaleRoiPct: number;
  minBetaSampleForReal: number;
}

export interface Btc5mWindowState {
  slug: string;
  conditionId: string;
  question: string;
  windowStartIso: string;
  windowEndIso: string;
  secondsRemaining: number;
  inEntryWindow: boolean;
  resolutionSource: string;
  openBtcPrice: number | null;
  currentBtcPrice: number | null;
  priceDeltaUsd: number | null;
  signalDirection: BtcMomentumDirection | null;
  priceSource: string;
  upTokenId: string;
  downTokenId: string;
  upBook: OrderBookSnapshot | null;
  downBook: OrderBookSnapshot | null;
  acceptingOrders: boolean;
  alreadyTradedWindow: boolean;
  entryEvaluationNote: string | null;
}

export interface BtcMomentumTradeRecord {
  id: string;
  stage: BtcStrategyStage;
  marketSlug: string;
  conditionId: string;
  question: string;
  direction: BtcMomentumDirection;
  tokenId: string;
  stakeUsd: number;
  entryPrice: number;
  shares: number;
  entryCostUsd: number;
  entryFeeUsd: number;
  entrySlippageUsd: number;
  projectedWinProfitUsd: number;
  projectedWinRoiPct: number;
  openBtcPrice: number;
  entryBtcPrice: number;
  entryBtcDeltaUsd: number;
  secondsRemainingAtEntry: number;
  enteredAtIso: string;
  windowEndIso: string;
  orderId: string | null;
  status: 'OPEN' | 'CLOSED';
  exitReason: BtcTradeExitReason;
  exitPrice: number | null;
  exitProceedsUsd: number | null;
  exitFeeUsd: number;
  netProfitUsd: number | null;
  netRoiPct: number | null;
  closedAtIso: string | null;
  currentBidRoiPct: number | null;
}

export interface BtcMomentumPerformance {
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  winRatePct: number;
  averageNetRoiPct: number;
  earlySaleFrequencyPct: number;
  settlementFrequencyPct: number;
  earlySaleCount: number;
  settlementCount: number;
  maxDrawdownUsd: number;
  totalFeesUsd: number;
  totalNetProfitUsd: number;
  betaSampleCount: number;
  betaLossesObserved: number;
  realStageUnlocked: boolean;
  realStageGateReason: string | null;
}

export interface BtcMomentumSnapshot {
  running: boolean;
  cycleInProgress: boolean;
  lastTickAtIso: string | null;
  lastError: string | null;
  config: BtcMomentumConfig;
  activeWindow: Btc5mWindowState | null;
  openTrade: BtcMomentumTradeRecord | null;
  history: BtcMomentumTradeRecord[];
  performance: BtcMomentumPerformance;
}

export interface SystemStatusResponse {
  mode: TradingMode;
  lifecycle: BotLifecycleState;
  emergencyStoppedAtIso: string | null;
  emergencyStopReason: string | null;
  wallet: WalletReadinessSummary;
  account: AccountSnapshot | null;
  accountDetails: AccountDetailsSnapshot | null;
  deploymentReadiness: DeploymentReadinessReport;
  btcMomentum: BtcMomentumSnapshot;
  clobWs: ClobWsState;
  serverTimeIso: string;
}
