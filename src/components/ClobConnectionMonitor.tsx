import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { ClobWsState } from '../../shared/types';

interface ClobConnectionMonitorProps {
  initialState?: ClobWsState;
  onStateChange?: (state: ClobWsState) => void;
}

const DEFAULT_WS_STATE: ClobWsState = {
  wsFeedStatus: 'DISCONNECTED',
  wsLastMessageIso: null,
  wsSubscribedTokens: 0,
  wsReconnectAttempts: 0,
  wsLastError: null,
  wsAutoReconnect: true,
};

export const ClobConnectionMonitor: React.FC<ClobConnectionMonitorProps> = ({
  initialState,
  onStateChange,
}) => {
  const [ws, setWs] = useState<ClobWsState>(initialState ?? DEFAULT_WS_STATE);
  const [reconnecting, setReconnecting] = useState(false);
  const [manuallyStopped, setManuallyStopped] = useState(false);
  const [countdownSec, setCountdownSec] = useState<number | null>(null);

  const clientRetryCountRef = useRef(0);
  const reconnectInFlightRef = useRef(false);
  const onStateChangeRef = useRef(onStateChange);
  onStateChangeRef.current = onStateChange;

  const applyWsState = useCallback((next: ClobWsState) => {
    setWs(next);
    if (next.wsFeedStatus === 'CONNECTED') {
      clientRetryCountRef.current = 0;
      setCountdownSec(null);
      setManuallyStopped(false);
    }
    onStateChangeRef.current?.(next);
  }, []);

  useEffect(() => {
    if (initialState) {
      applyWsState(initialState);
    }
  }, [initialState, applyWsState]);

  const triggerReconnect = useCallback(
    async (enableAutoReconnect = true) => {
      if (reconnectInFlightRef.current) return;
      reconnectInFlightRef.current = true;
      setReconnecting(true);
      setCountdownSec(null);
      setManuallyStopped(false);
      try {
        const res = await fetch('/api/ws/reconnect', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ autoReconnect: enableAutoReconnect }),
        });
        if (res.ok) {
          const body = (await res.json()) as { ws?: ClobWsState };
          if (body.ws) {
            applyWsState(body.ws);
          }
        }
      } catch {
        // Keep status unchanged; automatic retry loop will try again if enabled.
      } finally {
        reconnectInFlightRef.current = false;
        setReconnecting(false);
      }
    },
    [applyWsState]
  );

  const handleDisconnect = async () => {
    setManuallyStopped(true);
    setCountdownSec(null);
    try {
      const res = await fetch('/api/ws/stop', { method: 'POST' });
      if (res.ok) {
        const body = (await res.json()) as { ws?: ClobWsState };
        if (body.ws) {
          applyWsState(body.ws);
        }
      }
    } catch {
      // Ignore transient stop error.
    }
  };

  const handleToggleAutoReconnect = async () => {
    const nextEnabled = !ws.wsAutoReconnect;
    if (nextEnabled) {
      setManuallyStopped(false);
      clientRetryCountRef.current = 0;
    } else {
      setCountdownSec(null);
    }
    try {
      const res = await fetch('/api/ws/auto-reconnect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: nextEnabled }),
      });
      if (res.ok) {
        const body = (await res.json()) as { ws?: ClobWsState };
        if (body.ws) {
          applyWsState(body.ws);
        }
      }
    } catch {
      // Ignore transient toggle error.
    }
  };

  // Subscribe to real-time server-sent events for CLOB WebSocket state transitions.
  useEffect(() => {
    let active = true;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let eventSource: EventSource | null = null;

    const fetchLatest = async () => {
      try {
        const res = await fetch('/api/ws/status');
        if (!res.ok || !active) return;
        const body = (await res.json()) as { ws?: ClobWsState };
        if (body.ws && active) {
          applyWsState(body.ws);
        }
      } catch {
        // Ignore transient network errors.
      }
    };

    void fetchLatest();

    if (typeof EventSource !== 'undefined') {
      eventSource = new EventSource('/api/ws/stream');
      eventSource.onmessage = (evt) => {
        if (!active) return;
        try {
          const parsed = JSON.parse(evt.data) as { ws?: ClobWsState };
          if (parsed.ws) {
            applyWsState(parsed.ws);
          }
        } catch {
          // Ignore malformed frame.
        }
      };
      eventSource.onerror = () => {
        if (!pollTimer && active) {
          pollTimer = setInterval(() => void fetchLatest(), 4000);
        }
      };
    } else {
      pollTimer = setInterval(() => void fetchLatest(), 4000);
    }

    return () => {
      active = false;
      if (eventSource) eventSource.close();
      if (pollTimer) clearInterval(pollTimer);
    };
  }, [applyWsState]);

  // Automatic reconnection trigger when disconnected or errored.
  useEffect(() => {
    const needsReconnect = ws.wsFeedStatus === 'DISCONNECTED' || ws.wsFeedStatus === 'ERROR';
    if (!needsReconnect || !ws.wsAutoReconnect || manuallyStopped || reconnecting) {
      setCountdownSec(null);
      return;
    }

    const attempt = clientRetryCountRef.current + 1;
    const delaySec = Math.min(30, Math.pow(2, Math.min(5, attempt) - 1) * 2);
    setCountdownSec(delaySec);

    const interval = setInterval(() => {
      setCountdownSec((prev) => {
        if (prev === null || prev <= 1) return 0;
        return prev - 1;
      });
    }, 1000);

    const timer = setTimeout(() => {
      clientRetryCountRef.current = attempt;
      void triggerReconnect(true);
    }, delaySec * 1000);

    return () => {
      clearInterval(interval);
      clearTimeout(timer);
    };
  }, [ws.wsFeedStatus, ws.wsAutoReconnect, manuallyStopped, reconnecting, triggerReconnect]);

  const isConnected = ws.wsFeedStatus === 'CONNECTED';
  const isConnecting = ws.wsFeedStatus === 'CONNECTING' || reconnecting;
  const isError = ws.wsFeedStatus === 'ERROR';

  const dotClass = isConnected
    ? 'bg-emerald-600'
    : isConnecting
      ? 'bg-amber-500'
      : isError
        ? 'bg-red-600'
        : 'bg-slate-400';

  const statusLabel = isConnected
    ? 'CLOB Connected'
    : isConnecting
      ? 'CLOB Connecting'
      : isError
        ? 'CLOB Error'
        : 'CLOB Disconnected';

  const lastMessageText = ws.wsLastMessageIso
    ? `Last feed tick ${new Date(ws.wsLastMessageIso).toLocaleTimeString()}`
    : 'Awaiting order-book stream';

  return (
    <div
      data-testid="clob-ws-monitor"
      data-status={ws.wsFeedStatus}
      title={ws.wsLastError ?? lastMessageText}
      className="flex flex-wrap sm:flex-nowrap items-center gap-x-2 gap-y-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs max-w-full"
    >
      <span className="flex items-center gap-1.5 font-medium text-slate-800">
        <span aria-hidden="true" className={`inline-block h-2 w-2 rounded-full ${dotClass}`} />
        <span>{statusLabel}</span>
      </span>

      <span className="text-slate-300" aria-hidden="true">
        ·
      </span>

      <span className="font-mono tabular-nums text-slate-600">
        {ws.wsSubscribedTokens} feeds
      </span>

      {countdownSec !== null && countdownSec > 0 && (
        <>
          <span className="text-slate-300" aria-hidden="true">
            ·
          </span>
          <span className="font-mono tabular-nums text-amber-700">Retry {countdownSec}s</span>
        </>
      )}

      <span className="text-slate-300" aria-hidden="true">
        ·
      </span>

      <button
        type="button"
        onClick={() => void handleToggleAutoReconnect()}
        aria-pressed={ws.wsAutoReconnect}
        className={`font-medium transition-colors ${
          ws.wsAutoReconnect ? 'text-emerald-700 hover:text-emerald-800' : 'text-slate-500 hover:text-slate-800'
        }`}
      >
        Auto: {ws.wsAutoReconnect ? 'On' : 'Off'}
      </button>

      {isConnected ? (
        <button
          type="button"
          onClick={() => void handleDisconnect()}
          className="rounded border border-slate-300 bg-white px-2 py-0.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
        >
          Disconnect
        </button>
      ) : (
        <button
          type="button"
          onClick={() => {
            clientRetryCountRef.current = 0;
            void triggerReconnect(true);
          }}
          disabled={isConnecting}
          className="rounded border border-slate-300 bg-white px-2 py-0.5 text-xs font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50"
        >
          {isConnecting ? 'Connecting...' : 'Reconnect'}
        </button>
      )}
    </div>
  );
};
