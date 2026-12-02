import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { createApp } from './server.js';

async function withServer(fn: (baseUrl: string) => Promise<void>) {
  const app = createApp({ enableLiveLoop: false });
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  try {
    const addr = server.address() as AddressInfo;
    await fn(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
}

test('GET /api/status, /api/wallet, and /api/ws/status return valid BTC 5m payloads without arbitrage routes', async () => {
  await withServer(async (baseUrl) => {
    const statusRes = await fetch(`${baseUrl}/api/status`);
    assert.equal(statusRes.status, 200);
    const statusJson = (await statusRes.json()) as Record<string, unknown>;
    assert.equal(statusJson.mode, 'LIVE');
    assert.equal(statusJson.lifecycle, 'STOPPED');
    assert.equal('latestVerification' in statusJson, false);
    assert.equal('latestEvaluation' in statusJson, false);
    assert.equal('latestExecution' in statusJson, false);
    assert.equal('botRunner' in statusJson, false);
    assert.ok(statusJson.btcMomentum && typeof statusJson.btcMomentum === 'object');
    assert.ok(statusJson.clobWs && typeof statusJson.clobWs === 'object');
    assert.ok(statusJson.deploymentReadiness && typeof statusJson.deploymentReadiness === 'object');

    const deployRes = await fetch(`${baseUrl}/api/deployment/readiness`);
    assert.equal(deployRes.status, 200);
    const deployJson = (await deployRes.json()) as {
      deploymentReadiness: { checks: unknown[]; readyForDryRun: boolean };
    };
    assert.ok(Array.isArray(deployJson.deploymentReadiness.checks));
    assert.ok(deployJson.deploymentReadiness.checks.length >= 4);

    const cancelBlockedRes = await fetch(`${baseUrl}/api/execution/order/order-123`, {
      method: 'DELETE',
    });
    assert.equal(cancelBlockedRes.status, 409);

    const startRes = await fetch(`${baseUrl}/api/bot/start`, { method: 'POST' });
    assert.equal(startRes.status, 200);
    const startJson = (await startRes.json()) as {
      lifecycle: string;
      btcMomentum: { running: boolean };
    };
    assert.equal(startJson.lifecycle, 'RUNNING');
    assert.equal(startJson.btcMomentum.running, true);

    const stopRes = await fetch(`${baseUrl}/api/bot/stop`, { method: 'POST' });
    assert.equal(stopRes.status, 200);
    const stopJson = (await stopRes.json()) as {
      lifecycle: string;
      btcMomentum: { running: boolean };
    };
    assert.equal(stopJson.lifecycle, 'STOPPED');
    assert.equal(stopJson.btcMomentum.running, false);

    const eStopRes = await fetch(`${baseUrl}/api/bot/emergency-stop`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'API test e-stop' }),
    });
    assert.equal(eStopRes.status, 200);
    const eStopJson = (await eStopRes.json()) as {
      lifecycle: string;
      btcMomentum: { running: boolean };
    };
    assert.equal(eStopJson.lifecycle, 'EMERGENCY_STOPPED');
    assert.equal(eStopJson.btcMomentum.running, false);

    const blockedStartRes = await fetch(`${baseUrl}/api/bot/start`, { method: 'POST' });
    assert.equal(blockedStartRes.status, 409);

    const resetRes = await fetch(`${baseUrl}/api/bot/reset-emergency`, { method: 'POST' });
    assert.equal(resetRes.status, 200);
    const resetJson = (await resetRes.json()) as { lifecycle: string };
    assert.equal(resetJson.lifecycle, 'STOPPED');

    const wsStatusRes = await fetch(`${baseUrl}/api/ws/status`);
    assert.equal(wsStatusRes.status, 200);
    const wsStatusJson = (await wsStatusRes.json()) as {
      ws: { wsFeedStatus: string; wsAutoReconnect: boolean };
    };
    assert.equal(wsStatusJson.ws.wsFeedStatus, 'DISCONNECTED');
    assert.equal(wsStatusJson.ws.wsAutoReconnect, true);

    const autoToggleRes = await fetch(`${baseUrl}/api/ws/auto-reconnect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: false }),
    });
    assert.equal(autoToggleRes.status, 200);
    const autoToggleJson = (await autoToggleRes.json()) as {
      ws: { wsAutoReconnect: boolean };
    };
    assert.equal(autoToggleJson.ws.wsAutoReconnect, false);

    // Ensure removed logical arbitrage routes return 404
    const removedLogicRes = await fetch(`${baseUrl}/api/logic/latest`);
    assert.equal(removedLogicRes.status, 404);
    const removedMathRes = await fetch(`${baseUrl}/api/math/latest`);
    assert.equal(removedMathRes.status, 404);
    const removedRiskRes = await fetch(`${baseUrl}/api/risk-settings`);
    assert.equal(removedRiskRes.status, 404);

    const walletRes = await fetch(`${baseUrl}/api/wallet`);
    assert.equal(walletRes.status, 200);
    const walletJson = (await walletRes.json()) as {
      wallet: { chainId: number; signatureType: number };
      endpoints: { clobHost: string };
    };
    assert.equal(walletJson.wallet.chainId, 137);
    assert.equal(walletJson.wallet.signatureType, 1);
    assert.equal(walletJson.endpoints.clobHost, 'https://clob.polymarket.com');
  });
});

test('BTC 5m Momentum API tracks stage, start/stop lifecycle, and REAL gate', async () => {
  await withServer(async (baseUrl) => {
    const initialRes = await fetch(`${baseUrl}/api/btc5m/status`);
    assert.equal(initialRes.status, 200);
    const initialJson = (await initialRes.json()) as {
      btcMomentum: {
        running: boolean;
        config: { stage: string; betaStakeUsd: number; realStakeUsd: number; minBtcMoveUsd: number };
        performance: { realStageUnlocked: boolean };
      };
    };
    assert.equal(initialJson.btcMomentum.running, false);
    assert.equal(initialJson.btcMomentum.config.stage, 'REAL');
    assert.equal(initialJson.btcMomentum.config.betaStakeUsd, 25);
    assert.equal(initialJson.btcMomentum.config.realStakeUsd, 5);
    assert.equal(initialJson.btcMomentum.config.minBtcMoveUsd, 29);
    assert.equal(initialJson.btcMomentum.performance.realStageUnlocked, false);

    const startRes = await fetch(`${baseUrl}/api/btc5m/start`, { method: 'POST' });
    assert.equal(startRes.status, 200);
    const startJson = (await startRes.json()) as { btcMomentum: { running: boolean } };
    assert.equal(startJson.btcMomentum.running, true);

    const stopRes = await fetch(`${baseUrl}/api/btc5m/stop`, { method: 'POST' });
    assert.equal(stopRes.status, 200);
    const stopJson = (await stopRes.json()) as { btcMomentum: { running: boolean } };
    assert.equal(stopJson.btcMomentum.running, false);

    const blockedRealRes = await fetch(`${baseUrl}/api/btc5m/stage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ stage: 'REAL', operatorConfirmedBetaReview: true }),
    });
    assert.equal(blockedRealRes.status, 409);

    const notFoundRes = await fetch(`${baseUrl}/api/does-not-exist`);
    assert.equal(notFoundRes.status, 404);
    const notFoundJson = (await notFoundRes.json()) as { error: string };
    assert.match(notFoundJson.error, /API route not found/);
  });
});
