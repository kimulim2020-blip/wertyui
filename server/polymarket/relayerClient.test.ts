import test from 'node:test';
import assert from 'node:assert/strict';
import { loadServerPolymarketEnv } from '../config/env.js';
import {
  buildRelayerAuthHeaders,
  createRelayerHeaderBuilderConfig,
  verifyRelayerConnection,
} from './relayerClient.js';

test('buildRelayerAuthHeaders injects RELAYER_API_KEY and RELAYER_API_KEY_ADDRESS', () => {
  const env = loadServerPolymarketEnv({
    RELAYER_API_KEY: 'test-relayer-secret',
    RELAYER_API_KEY_ADDRESS: '0x3558560bCBDf5cc6D32C737040902D7d9Fe20D7c',
  });
  const headers = buildRelayerAuthHeaders(env);
  assert.deepEqual(headers, {
    RELAYER_API_KEY: 'test-relayer-secret',
    RELAYER_API_KEY_ADDRESS: '0x3558560bCBDf5cc6D32C737040902D7d9Fe20D7c',
  });
});

test('loadServerPolymarketEnv resolves relayerApiKeyAddress to signerAddress if RELAYER_API_KEY_ADDRESS equals proxy funderAddress', () => {
  const env = loadServerPolymarketEnv({
    POLYMARKET_SIGNER_ADDRESS: '0x3558560bCBDf5cc6D32C737040902D7d9Fe20D7c',
    POLYMARKET_FUNDER_ADDRESS: '0xaf80dd1cb3f2f9a38ab6a740f94d7d3028ebf54f',
    RELAYER_API_KEY: 'test-relayer-secret',
    RELAYER_API_KEY_ADDRESS: '0xaf80dd1cb3f2f9a38ab6a740f94d7d3028ebf54f',
  });
  assert.equal(env.relayerApiKeyAddress, '0x3558560bCBDf5cc6D32C737040902D7d9Fe20D7c');
});

test('createRelayerHeaderBuilderConfig exposes RELAYER_API_KEY headers for RelayClient', async () => {
  const env = loadServerPolymarketEnv({
    RELAYER_API_KEY: 'test-relayer-secret',
    RELAYER_API_KEY_ADDRESS: '0x3558560bCBDf5cc6D32C737040902D7d9Fe20D7c',
  });
  const cfg = createRelayerHeaderBuilderConfig(env);
  assert.ok(cfg);
  assert.equal(cfg.isValid(), true);
  const generated = await cfg.generateBuilderHeaders('GET', '/transactions');
  assert.deepEqual(generated, {
    RELAYER_API_KEY: 'test-relayer-secret',
    RELAYER_API_KEY_ADDRESS: '0x3558560bCBDf5cc6D32C737040902D7d9Fe20D7c',
  });
});

test('verifyRelayerConnection sends Relayer headers and never leaks raw key', async () => {
  const env = loadServerPolymarketEnv({
    RELAYER_API_KEY: 'super-secret-relayer-key',
    RELAYER_API_KEY_ADDRESS: '0x3558560bCBDf5cc6D32C737040902D7d9Fe20D7c',
  });

  const seenHeaders: Array<Record<string, string>> = [];
  const fakeFetch: typeof fetch = async (input, init) => {
    const hdrs = (init?.headers ?? {}) as Record<string, string>;
    seenHeaders.push(hdrs);
    const url = String(input);
    if (url.includes('/nonce')) {
      return new Response(JSON.stringify({ nonce: '4' }), { status: 200 });
    }
    return new Response(JSON.stringify([]), { status: 200 });
  };

  const res = await verifyRelayerConnection(env, fakeFetch);
  assert.equal(res.configured, true);
  assert.equal(res.authenticated, true);
  assert.equal(res.nonce, '4');
  assert.equal(res.keyAddress, '0x3558560bCBDf5cc6D32C737040902D7d9Fe20D7c');
  assert.equal(JSON.stringify(res).includes('super-secret-relayer-key'), false);
  assert.equal(seenHeaders[0].RELAYER_API_KEY, 'super-secret-relayer-key');
  assert.equal(
    seenHeaders[0].RELAYER_API_KEY_ADDRESS,
    '0x3558560bCBDf5cc6D32C737040902D7d9Fe20D7c'
  );
});

test('verifyRelayerConnection falls back to signerAddress when primary address returns 401', async () => {
  const env = loadServerPolymarketEnv({
    POLYMARKET_SIGNER_ADDRESS: '0x3558560bCBDf5cc6D32C737040902D7d9Fe20D7c',
    RELAYER_API_KEY: 'super-secret-relayer-key',
    RELAYER_API_KEY_ADDRESS: '0x1111111111111111111111111111111111111111',
  });

  const fakeFetch: typeof fetch = async (input, init) => {
    const hdrs = (init?.headers ?? {}) as Record<string, string>;
    const url = String(input);
    if (url.includes('/nonce')) {
      return new Response(JSON.stringify({ nonce: '7' }), { status: 200 });
    }
    if (hdrs.RELAYER_API_KEY_ADDRESS === '0x3558560bCBDf5cc6D32C737040902D7d9Fe20D7c') {
      return new Response(JSON.stringify([]), { status: 200 });
    }
    return new Response(JSON.stringify({ error: 'invalid authorization' }), { status: 401 });
  };

  const res = await verifyRelayerConnection(env, fakeFetch);
  assert.equal(res.authenticated, true);
  assert.equal(res.keyAddress, '0x3558560bCBDf5cc6D32C737040902D7d9Fe20D7c');
  assert.equal(res.nonce, '7');
});

test('verifyRelayerConnection accepts POST /submit schema validation (400) when GET endpoints return 401', async () => {
  const env = loadServerPolymarketEnv({
    POLYMARKET_SIGNER_ADDRESS: '0x3558560bCBDf5cc6D32C737040902D7d9Fe20D7c',
    RELAYER_API_KEY: 'super-secret-relayer-key',
    RELAYER_API_KEY_ADDRESS: '0x3558560bCBDf5cc6D32C737040902D7d9Fe20D7c',
  });

  const fakeFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.includes('/nonce')) {
      return new Response(JSON.stringify({ nonce: '2' }), { status: 200 });
    }
    if (url.endsWith('/submit') && init?.method === 'POST') {
      return new Response(JSON.stringify({ error: 'invalid payload' }), { status: 400 });
    }
    return new Response(JSON.stringify({ error: 'invalid authorization' }), { status: 401 });
  };

  const res = await verifyRelayerConnection(env, fakeFetch);
  assert.equal(res.authenticated, true);
  assert.equal(res.keyAddress, '0x3558560bCBDf5cc6D32C737040902D7d9Fe20D7c');
  assert.match(res.detail, /POST \/submit/);
});
