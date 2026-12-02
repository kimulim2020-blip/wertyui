import 'dotenv/config';
import type { ApiKeyCreds } from '@polymarket/clob-client';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  AccountDetailsSnapshot,
  AccountSnapshot,
  SystemStatusResponse,
  TradingMode,
  WalletReadinessSummary,
} from './shared/types.js';
import { BtcMomentumBotService } from './server/btc5m/btcMomentumEngine.js';
import { buildDeploymentReadinessReport } from './server/config/deploymentReadiness.js';
import { getWalletReadinessSummary, loadServerPolymarketEnv } from './server/config/env.js';
import {
  cancelLiveClobOrder,
  fetchLiveAccountDetails,
} from './server/polymarket/accountDetails.js';
import { runStage4AuthVerification } from './server/polymarket/authVerifier.js';
import { ClobWsFeedService } from './server/polymarket/clobWsFeed.js';
import {
  createAuthenticatedClobClient,
  createReadOnlyClobClient,
} from './server/polymarket/sdkClient.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface WalletEndpointResponse {
  wallet: WalletReadinessSummary;
  endpoints: {
    clobHost: string;
    gammaHost: string;
    dataApiHost: string;
  };
  readyForAuth: boolean;
  readyForLiveTrading: boolean;
}

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface CreateAppOptions {
  autoStartBot?: boolean;
  autoVerifyAuth?: boolean;
  enableLiveLoop?: boolean;
}

export function createApp(options: CreateAppOptions = {}) {
  const app = express();
  app.use(express.json({ limit: '256kb' }));

  let tradingMode: TradingMode = 'LIVE';
  let accountSnapshot: AccountSnapshot | null = null;
  let accountDetails: AccountDetailsSnapshot | null = null;
  const clobWsFeed = new ClobWsFeedService();
  const btcMomentumService = new BtcMomentumBotService(options.enableLiveLoop !== false);
  // Derived L2 CLOB credentials stay strictly in server memory and are never returned to clients.
  let cachedDerivedCreds: ApiKeyCreds | null = null;

  const getBtcDeps = () => ({
    getEnv: () => loadServerPolymarketEnv(),
    getClobClient: (stage: 'BETA' | 'REAL') => {
      const env = loadServerPolymarketEnv();
      return stage === 'REAL'
        ? createAuthenticatedClobClient(env, cachedDerivedCreds ?? undefined)
        : createReadOnlyClobClient(env);
    },
    getAccount: () => accountSnapshot,
    onWindowTokens: (tokenIds: string[]) => {
      if (options.enableLiveLoop !== false) {
        clobWsFeed.subscribeTokens(tokenIds);
      }
    },
  });

  const runAuthVerificationInternal = async () => {
    const env = loadServerPolymarketEnv();
    const { snapshot, derivedCreds } = await runStage4AuthVerification(env);
    accountSnapshot = snapshot;
    if (derivedCreds) {
      cachedDerivedCreds = derivedCreds;
    }
    try {
      accountDetails = await fetchLiveAccountDetails(env, cachedDerivedCreds, accountSnapshot);
    } catch {
      // Non-fatal; user can re-sync from Portfolio panel.
    }
    return { snapshot, accountDetails };
  };

  if (options.autoStartBot) {
    btcMomentumService.start(getBtcDeps());
  }

  if (options.autoVerifyAuth) {
    void runAuthVerificationInternal().catch(() => {
      // Non-fatal boot auth probe; user can click Verify Auth anytime.
    });
  }

  app.get('/api/health', (_req, res) => {
    const env = loadServerPolymarketEnv();
    res.json({
      ok: true,
      mode: tradingMode,
      lifecycle: btcMomentumService.getLifecycle(),
      walletReady: Boolean(env.funderAddress && env.signerAddress && env.privateKey),
      authenticated: Boolean(accountSnapshot?.authenticated),
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/status', (_req, res) => {
    const env = loadServerPolymarketEnv();
    const wsState = clobWsFeed.getWsState();
    const emergencyInfo = btcMomentumService.getEmergencyStopInfo();
    const deploymentReadiness = buildDeploymentReadinessReport({
      env,
      account: accountSnapshot,
      hasDerivedCreds: Boolean(cachedDerivedCreds),
    });
    const payload: SystemStatusResponse = {
      mode: tradingMode,
      lifecycle: btcMomentumService.getLifecycle(),
      emergencyStoppedAtIso: emergencyInfo.atIso,
      emergencyStopReason: emergencyInfo.reason,
      wallet: getWalletReadinessSummary(env),
      account: accountSnapshot,
      accountDetails,
      deploymentReadiness,
      btcMomentum: btcMomentumService.getSnapshot(accountSnapshot),
      clobWs: wsState,
      serverTimeIso: new Date().toISOString(),
    };
    res.json(payload);
  });

  app.get('/api/deployment/readiness', (_req, res) => {
    const env = loadServerPolymarketEnv();
    const deploymentReadiness = buildDeploymentReadinessReport({
      env,
      account: accountSnapshot,
      hasDerivedCreds: Boolean(cachedDerivedCreds),
    });
    res.json({ deploymentReadiness });
  });

  app.get('/api/wallet', (_req, res) => {
    const env = loadServerPolymarketEnv();
    const wallet = getWalletReadinessSummary(env);
    const hasCreds = wallet.hasClobCredentials || Boolean(cachedDerivedCreds);
    const payload: WalletEndpointResponse = {
      wallet: { ...wallet, hasClobCredentials: hasCreds },
      endpoints: {
        clobHost: env.clobHost,
        gammaHost: env.gammaHost,
        dataApiHost: env.dataApiHost,
      },
      readyForAuth: Boolean(wallet.hasPrivateKey && wallet.funderAddress),
      readyForLiveTrading: Boolean(
        wallet.hasPrivateKey &&
          wallet.funderAddress &&
          wallet.signerAddress &&
          accountSnapshot?.authenticated &&
          accountSnapshot.geoblock.blocked === false
      ),
    };
    res.json(payload);
  });

  app.get('/api/account', (_req, res) => {
    res.json({ account: accountSnapshot });
  });

  app.get('/api/account/details', async (req, res, next) => {
    try {
      const shouldRefresh = req.query.refresh === 'true' || !accountDetails;
      if (shouldRefresh) {
        const env = loadServerPolymarketEnv();
        accountDetails = await fetchLiveAccountDetails(env, cachedDerivedCreds, accountSnapshot);
      }
      res.json({ accountDetails });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/account/details/refresh', async (_req, res, next) => {
    try {
      const env = loadServerPolymarketEnv();
      accountDetails = await fetchLiveAccountDetails(env, cachedDerivedCreds, accountSnapshot);
      res.json({ accountDetails });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/auth/verify', async (_req, res, next) => {
    try {
      const { snapshot, accountDetails: refreshedDetails } = await runAuthVerificationInternal();
      const env = loadServerPolymarketEnv();
      const deploymentReadiness = buildDeploymentReadinessReport({
        env,
        account: accountSnapshot,
        hasDerivedCreds: Boolean(cachedDerivedCreds),
      });
      res.json({
        account: snapshot,
        accountDetails: refreshedDetails,
        deploymentReadiness,
      });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/ws/status', (_req, res) => {
    res.json({ ws: clobWsFeed.getWsState() });
  });

  app.get('/api/ws/stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendState = (wsState: ReturnType<typeof clobWsFeed.getWsState>) => {
      res.write(`data: ${JSON.stringify({ ws: wsState })}\n\n`);
    };

    sendState(clobWsFeed.getWsState());
    const unsubscribe = clobWsFeed.onWsStateChange(sendState);
    const heartbeat = setInterval(() => {
      res.write(': keepalive\n\n');
    }, 15_000);

    req.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
      res.end();
    });
  });

  app.post('/api/ws/reconnect', async (req, res, next) => {
    try {
      const env = loadServerPolymarketEnv();
      if (typeof req.body?.autoReconnect === 'boolean') {
        clobWsFeed.setAutoReconnect(req.body.autoReconnect);
      }
      const ws = await clobWsFeed.reconnectWebSocketFeed(env);
      res.json({ ws });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/ws/auto-reconnect', (req, res) => {
    const enabled = Boolean(req.body?.enabled);
    const ws = clobWsFeed.setAutoReconnect(enabled);
    res.json({ ws });
  });

  app.post('/api/ws/stop', (_req, res) => {
    clobWsFeed.stopWebSocketFeed();
    res.json({ ws: clobWsFeed.getWsState() });
  });

  app.post('/api/bot/mode', (req, res, next) => {
    try {
      const nextMode = req.body?.mode;
      if (nextMode !== 'READ_ONLY' && nextMode !== 'LIVE') {
        throw new HttpError(400, 'mode must be READ_ONLY or LIVE.');
      }
      if (nextMode === 'LIVE') {
        const env = loadServerPolymarketEnv();
        if (!env.privateKey || !env.funderAddress) {
          throw new HttpError(
            409,
            'LIVE trading requires server-side POLYMARKET_PRIVATE_KEY and POLYMARKET_FUNDER_ADDRESS secrets.'
          );
        }
        if (!accountSnapshot?.authenticated) {
          throw new HttpError(
            409,
            'Run Polymarket authentication verification before enabling LIVE mode.'
          );
        }
        if (accountSnapshot.geoblock.blocked) {
          throw new HttpError(
            403,
            'LIVE trading is blocked because the server region failed Polymarket geoblock eligibility.'
          );
        }
      }
      tradingMode = nextMode;
      res.json({
        mode: tradingMode,
        lifecycle: btcMomentumService.getLifecycle(),
        btcMomentum: btcMomentumService.getSnapshot(accountSnapshot),
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/bot/start', (_req, res, next) => {
    try {
      const btcMomentum = btcMomentumService.start(getBtcDeps());
      res.json({
        lifecycle: btcMomentumService.getLifecycle(),
        btcMomentum,
      });
    } catch (err) {
      next(new HttpError(409, err instanceof Error ? err.message : 'Unable to start BTC 5m bot.'));
    }
  });

  app.post('/api/bot/stop', (_req, res) => {
    const btcMomentum = btcMomentumService.stop(accountSnapshot);
    res.json({
      lifecycle: btcMomentumService.getLifecycle(),
      btcMomentum,
    });
  });

  app.post('/api/bot/emergency-stop', async (req, res, next) => {
    try {
      const reason =
        typeof req.body?.reason === 'string' && req.body.reason.trim().length > 0
          ? req.body.reason.trim()
          : 'Manual operator emergency stop triggered from dashboard.';
      const btcMomentum = btcMomentumService.emergencyStop(accountSnapshot, reason);
      if (tradingMode === 'LIVE' && accountSnapshot?.authenticated) {
        const env = loadServerPolymarketEnv();
        if (env.privateKey && env.funderAddress) {
          try {
            const client = createAuthenticatedClobClient(env, cachedDerivedCreds ?? undefined);
            await client.cancelAll();
          } catch {
            // Best-effort CLOB cancelAll on emergency stop.
          }
        }
      }
      res.json({
        lifecycle: btcMomentumService.getLifecycle(),
        btcMomentum,
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/bot/reset-emergency', (_req, res) => {
    const btcMomentum = btcMomentumService.resetEmergencyStop(accountSnapshot);
    res.json({
      lifecycle: btcMomentumService.getLifecycle(),
      btcMomentum,
    });
  });

  app.delete('/api/execution/order/:orderId', async (req, res, next) => {
    try {
      const orderId = String(req.params.orderId ?? '').trim();
      if (!orderId) {
        throw new HttpError(400, 'orderId parameter is required.');
      }
      if (tradingMode !== 'LIVE') {
        throw new HttpError(409, 'Cancelling live CLOB orders requires LIVE trading mode.');
      }
      if (!accountSnapshot?.authenticated) {
        throw new HttpError(
          409,
          'Run Polymarket authentication verification before cancelling live orders.'
        );
      }
      const env = loadServerPolymarketEnv();
      const result = await cancelLiveClobOrder(env, cachedDerivedCreds, orderId);
      if (!result.cancelled) {
        throw new HttpError(400, result.error ?? 'Failed to cancel CLOB order.');
      }
      accountDetails = await fetchLiveAccountDetails(env, cachedDerivedCreds, accountSnapshot);
      res.json({ cancelled: true, orderId, accountDetails });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/btc5m/status', (_req, res) => {
    res.json({
      lifecycle: btcMomentumService.getLifecycle(),
      btcMomentum: btcMomentumService.getSnapshot(accountSnapshot),
    });
  });

  app.post('/api/btc5m/start', (_req, res, next) => {
    try {
      const btcMomentum = btcMomentumService.start(getBtcDeps());
      res.json({
        lifecycle: btcMomentumService.getLifecycle(),
        btcMomentum,
      });
    } catch (err) {
      next(new HttpError(409, err instanceof Error ? err.message : 'Unable to start BTC 5m bot.'));
    }
  });

  app.post('/api/btc5m/stop', (_req, res) => {
    const btcMomentum = btcMomentumService.stop(accountSnapshot);
    res.json({
      lifecycle: btcMomentumService.getLifecycle(),
      btcMomentum,
    });
  });

  app.post('/api/btc5m/tick', async (_req, res, next) => {
    try {
      const btcMomentum = await btcMomentumService.tick(getBtcDeps());
      res.json({
        lifecycle: btcMomentumService.getLifecycle(),
        btcMomentum,
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/btc5m/stage', (req, res, next) => {
    try {
      const nextStage = req.body?.stage;
      if (nextStage !== 'BETA' && nextStage !== 'REAL') {
        throw new HttpError(400, 'stage must be BETA or REAL.');
      }
      const confirmed = Boolean(req.body?.operatorConfirmedBetaReview);
      const btcMomentum = btcMomentumService.setStage(nextStage, accountSnapshot, confirmed);
      res.json({
        lifecycle: btcMomentumService.getLifecycle(),
        btcMomentum,
      });
    } catch (err) {
      next(new HttpError(409, err instanceof Error ? err.message : 'Unable to switch BTC 5m stage.'));
    }
  });

  app.use('/api', (req, res) => {
    res.status(404).json({ error: `API route not found: ${req.method} ${req.originalUrl}` });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({ error: 'Malformed JSON request body.' });
      return;
    }
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    const message = err instanceof Error ? err.message : 'Internal server error.';
    console.error('Unhandled API error:', message);
    res.status(500).json({ error: 'Internal server error.' });
  });

  return app;
}

async function startServer() {
  const app = createApp({ autoStartBot: true, autoVerifyAuth: true, enableLiveLoop: true });
  const port = Number.parseInt(process.env.PORT ?? '3000', 10) || 3000;
  const distDir = path.resolve(__dirname, 'dist');
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(distDir);

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`Polymarket BTC 5m Server listening on http://0.0.0.0:${port}`);
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
