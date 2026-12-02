import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getSignatureTypeLabel,
  getWalletReadinessSummary,
  loadServerPolymarketEnv,
  normalizeEthAddress,
  parseSignatureType,
} from './env.js';

test('normalizeEthAddress validates 40-hex 0x addresses', () => {
  assert.equal(
    normalizeEthAddress(' 0x3558560bCBDf5cc6D32C737040902D7d9Fe20D7c '),
    '0x3558560bCBDf5cc6D32C737040902D7d9Fe20D7c'
  );
  assert.equal(normalizeEthAddress('0xinvalid'), null);
  assert.equal(normalizeEthAddress(''), null);
});

test('parseSignatureType defaults to POLY_PROXY (1) and maps labels', () => {
  assert.equal(parseSignatureType('1'), 1);
  assert.equal(parseSignatureType('2'), 2);
  assert.equal(parseSignatureType('99'), 1);
  assert.match(getSignatureTypeLabel(1), /POLY_PROXY/);
});

test('loadServerPolymarketEnv never exposes raw secrets in WalletReadinessSummary', () => {
  const env = loadServerPolymarketEnv({
    POLYMARKET_PRIVATE_KEY: '0x0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    POLYMARKET_SIGNER_ADDRESS: '0x3558560bCBDf5cc6D32C737040902D7d9Fe20D7c',
    POLYMARKET_FUNDER_ADDRESS: '0xaf80dd1cb3f2f9a38ab6a740f94d7d3028ebf54f',
    POLYMARKET_SIGNATURE_TYPE: '1',
    POLYGON_CHAIN_ID: '137',
  });
  const summary = getWalletReadinessSummary(env);
  const serialized = JSON.stringify(summary);
  assert.equal(summary.hasPrivateKey, true);
  assert.equal(summary.chainId, 137);
  assert.equal(serialized.includes('0123456789abcdef'), false);
});
