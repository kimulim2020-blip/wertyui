import type { ClobWsState, OrderBookSnapshot, WsFeedStatus } from '../../shared/types.js';
import { buildBtc5mSlug, getCurrent5mWindowStartSec } from '../btc5m/btcMarketFeed.js';
import type { ServerPolymarketEnv } from '../config/env.js';
import { parseGammaTokenIds } from './authVerifier.js';
import { summarizeOrderBook } from './orderBook.js';

export function computeReconnectDelayMs(attempt: number): number {
  const safeAttempt = Math.max(1, Math.floor(attempt));
  return Math.min(30_000, Math.pow(2, safeAttempt - 1) * 2_000);
}

export class ClobWsFeedService {
  private ws: WebSocket | null = null;
  private wsStatus: WsFeedStatus = 'DISCONNECTED';
  private wsLastMessageIso: string | null = null;
  private wsSubscribedTokens = 0;
  private wsReconnectAttempts = 0;
  private wsLastError: string | null = null;
  private wsAutoReconnect = true;
  private intentionalStop = false;
  private lastSubscribedTokens: string[] = [];
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private connectTimeoutTimer: ReturnType<typeof setTimeout> | null = null;
  private lastNotifyMs = 0;
  private wsListeners = new Set<(state: ClobWsState) => void>();
  private liveBookCache = new Map<string, OrderBookSnapshot>();

  getWsState(): ClobWsState {
    return {
      wsFeedStatus: this.wsStatus,
      wsLastMessageIso: this.wsLastMessageIso,
      wsSubscribedTokens: this.wsSubscribedTokens,
      wsReconnectAttempts: this.wsReconnectAttempts,
      wsLastError: this.wsLastError,
      wsAutoReconnect: this.wsAutoReconnect,
    };
  }

  getCachedBook(tokenId: string): OrderBookSnapshot | null {
    return this.liveBookCache.get(tokenId) ?? null;
  }

  onWsStateChange(listener: (state: ClobWsState) => void): () => void {
    this.wsListeners.add(listener);
    return () => {
      this.wsListeners.delete(listener);
    };
  }

  private emitWsState(throttleMs = 0) {
    const now = Date.now();
    if (throttleMs > 0 && now - this.lastNotifyMs < throttleMs) {
      return;
    }
    this.lastNotifyMs = now;
    const snapshot = this.getWsState();
    for (const listener of this.wsListeners) {
      try {
        listener(snapshot);
      } catch {
        // Ignore downstream listener errors.
      }
    }
  }

  private clearReconnectTimer() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private clearSocketTimers() {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.connectTimeoutTimer) {
      clearTimeout(this.connectTimeoutTimer);
      this.connectTimeoutTimer = null;
    }
  }

  setAutoReconnect(enabled: boolean): ClobWsState {
    this.wsAutoReconnect = enabled;
    if (!enabled) {
      this.clearReconnectTimer();
    }
    this.emitWsState();
    return this.getWsState();
  }

  stopWebSocketFeed() {
    this.intentionalStop = true;
    this.clearReconnectTimer();
    this.clearSocketTimers();
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // Ignore close errors.
      }
      this.ws = null;
    }
    this.wsStatus = 'DISCONNECTED';
    this.wsSubscribedTokens = 0;
    this.wsReconnectAttempts = 0;
    this.wsLastError = null;
    this.emitWsState();
  }

  private scheduleAutoReconnect() {
    if (this.intentionalStop || !this.wsAutoReconnect) return;
    if (this.lastSubscribedTokens.length === 0) return;
    if (this.reconnectTimer) return;

    const nextAttempt = this.wsReconnectAttempts + 1;
    const delayMs = computeReconnectDelayMs(Math.min(5, nextAttempt));
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.intentionalStop || !this.wsAutoReconnect) return;
      this.wsReconnectAttempts = nextAttempt;
      this.subscribeTokens(this.lastSubscribedTokens, true);
    }, delayMs);
  }

  async reconnectWebSocketFeed(env: ServerPolymarketEnv): Promise<ClobWsState> {
    this.clearReconnectTimer();
    this.intentionalStop = false;
    this.wsLastError = null;

    if (this.lastSubscribedTokens.length > 0) {
      this.wsReconnectAttempts += 1;
      this.subscribeTokens(this.lastSubscribedTokens, true);
      return this.getWsState();
    }

    const slug = buildBtc5mSlug(getCurrent5mWindowStartSec());
    const eventUrl = `${env.gammaHost}/events?slug=${encodeURIComponent(slug)}`;
    const res = await fetch(eventUrl);
    if (!res.ok) {
      this.wsStatus = 'ERROR';
      this.wsLastError = `Failed to load BTC 5m CLOB tokens (Gamma HTTP ${res.status})`;
      this.emitWsState();
      return this.getWsState();
    }

    const events = (await res.json()) as Array<{
      markets?: Array<{ clobTokenIds?: unknown; acceptingOrders?: boolean }>;
    }>;
    const market = Array.isArray(events) ? events[0]?.markets?.[0] : null;
    const tokens = market ? parseGammaTokenIds(market.clobTokenIds) : [];

    if (tokens.length === 0) {
      this.wsStatus = 'ERROR';
      this.wsLastError = 'No active BTC 5m tokens available for CLOB subscription.';
      this.emitWsState();
      return this.getWsState();
    }

    this.wsReconnectAttempts += 1;
    this.subscribeTokens(tokens, true);
    return this.getWsState();
  }

  subscribeTokens(tokenIds: string[], isReconnect = false) {
    if (typeof WebSocket === 'undefined' || tokenIds.length === 0) return;
    const uniqueTokens = Array.from(new Set(tokenIds)).slice(0, 20);

    // Keep an already-open healthy WebSocket alive and update BTC 5m token subscriptions incrementally.
    if (
      !isReconnect &&
      this.ws &&
      this.ws.readyState === WebSocket.OPEN &&
      this.wsStatus === 'CONNECTED'
    ) {
      const prevSet = new Set(this.lastSubscribedTokens);
      const nextTokens = uniqueTokens.filter((t) => !prevSet.has(t));
      if (nextTokens.length === 0 && uniqueTokens.length === this.lastSubscribedTokens.length) {
        return;
      }
      if (nextTokens.length > 0 && this.lastSubscribedTokens.length + nextTokens.length <= 20) {
        try {
          this.ws.send(
            JSON.stringify({
              assets_ids: nextTokens,
              operation: 'subscribe',
            })
          );
          this.lastSubscribedTokens = Array.from(
            new Set([...this.lastSubscribedTokens, ...nextTokens])
          );
          this.wsSubscribedTokens = this.lastSubscribedTokens.length;
          this.emitWsState();
          return;
        } catch {
          // Fall through to full reconnect if incremental subscribe fails.
        }
      }
    }

    this.clearReconnectTimer();
    this.clearSocketTimers();
    if (this.ws) {
      const prevSocket = this.ws;
      this.ws = null;
      try {
        prevSocket.close();
      } catch {
        // Ignore close errors.
      }
    }

    this.intentionalStop = false;
    this.lastSubscribedTokens = uniqueTokens;
    if (!isReconnect) {
      this.wsReconnectAttempts = 0;
    }
    this.wsLastError = null;
    this.wsStatus = 'CONNECTING';
    this.wsSubscribedTokens = uniqueTokens.length;
    this.emitWsState();

    try {
      const socket = new WebSocket('wss://ws-subscriptions-clob.polymarket.com/ws/market');
      this.ws = socket;

      this.connectTimeoutTimer = setTimeout(() => {
        if (this.ws === socket && socket.readyState === WebSocket.CONNECTING) {
          this.wsLastError = 'CLOB WebSocket connection timed out';
          this.wsStatus = 'ERROR';
          this.emitWsState();
          try {
            socket.close();
          } catch {
            // Ignore close errors.
          }
        }
      }, 10_000);

      socket.addEventListener('open', () => {
        if (this.ws !== socket) return;
        this.clearSocketTimers();
        this.wsStatus = 'CONNECTED';
        this.wsReconnectAttempts = 0;
        this.wsLastError = null;
        socket.send(
          JSON.stringify({
            assets_ids: uniqueTokens,
            type: 'market',
          })
        );
        // Polymarket CLOB market WS expects periodic PING keepalives.
        this.pingTimer = setInterval(() => {
          if (this.ws !== socket || socket.readyState !== WebSocket.OPEN) {
            this.clearSocketTimers();
            return;
          }
          try {
            socket.send('PING');
          } catch {
            // Close handler will trigger reconnect if send fails.
          }
        }, 10_000);
        this.emitWsState();
      });

      socket.addEventListener('message', (event) => {
        if (this.ws !== socket) return;
        this.wsLastMessageIso = new Date().toISOString();
        const rawData = typeof event.data === 'string' ? event.data : String(event.data);
        if (rawData === 'PONG' || rawData === 'PING') {
          this.emitWsState(1500);
          return;
        }
        try {
          const parsed: unknown = JSON.parse(rawData);
          const events = Array.isArray(parsed) ? parsed : [parsed];
          for (const item of events) {
            if (!item || typeof item !== 'object') continue;
            const msg = item as {
              event_type?: string;
              asset_id?: string;
              bids?: Array<{ price: string; size: string }>;
              asks?: Array<{ price: string; size: string }>;
              tick_size?: string;
            };
            if (msg.event_type === 'book' && msg.asset_id) {
              const prev = this.liveBookCache.get(msg.asset_id);
              this.liveBookCache.set(
                msg.asset_id,
                summarizeOrderBook(
                  msg.asset_id,
                  {
                    bids: msg.bids,
                    asks: msg.asks,
                    tick_size: msg.tick_size ?? prev?.tickSize ?? '0.01',
                    neg_risk: prev?.negRisk ?? false,
                  },
                  prev?.feeRateBps ?? 0
                )
              );
              if (this.liveBookCache.size > 10) {
                const oldestToken = this.liveBookCache.keys().next().value;
                if (oldestToken) this.liveBookCache.delete(oldestToken);
              }
            }
          }
        } catch {
          // Ignore malformed heartbeat/text frames.
        }
        this.emitWsState(1500);
      });

      socket.addEventListener('error', () => {
        if (this.ws !== socket) return;
        this.clearSocketTimers();
        this.wsLastError = 'CLOB WebSocket transport error';
        this.wsStatus = 'ERROR';
        this.emitWsState();
      });

      socket.addEventListener('close', () => {
        if (this.ws === socket) {
          this.clearSocketTimers();
          this.ws = null;
          this.wsStatus = this.wsLastError ? 'ERROR' : 'DISCONNECTED';
          this.emitWsState();
          this.scheduleAutoReconnect();
        }
      });
    } catch (err) {
      this.clearSocketTimers();
      this.wsLastError = err instanceof Error ? err.message : 'Unable to open CLOB WebSocket';
      this.wsStatus = 'ERROR';
      this.emitWsState();
      this.scheduleAutoReconnect();
    }
  }
}
