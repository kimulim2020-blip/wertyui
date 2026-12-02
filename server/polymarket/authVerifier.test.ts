import test from 'node:test';
import assert from 'node:assert/strict';
import { addressesEqual, extractRawAllowance, formatUsdcUnits, parseGammaTokenIds } from './authVerifier.js';
import { extractClobError, mapSignatureType, normalizePrivateKeyHex } from './sdkClient.js';
import { SignatureType } from '@polymarket/clob-client';

test('formatUsdcUnits and extractRawAllowance convert 6-decimal integer strings and maps accurately', () => {
  assert.equal(formatUsdcUnits('15000000'), 15);
  assert.equal(formatUsdcUnits('500000'), 0.5);
  assert.equal(formatUsdcUnits('0'), 0);
  assert.equal(formatUsdcUnits('12.345'), 12.345);
  assert.equal(formatUsdcUnits(undefined), null);
  assert.equal(extractRawAllowance({ allowance: '2500000' }), '2500000');
  assert.equal(
    extractRawAllowance({ allowances: { '0x1': '5000000', '0x2': '1000000' } }),
    '1000000'
  );
  assert.equal(extractRawAllowance({}), null);
});

test('parseGammaTokenIds handles JSON string arrays and native arrays safely', () => {
  assert.deepEqual(parseGammaTokenIds('["111","222"]'), ['111', '222']);
  assert.deepEqual(parseGammaTokenIds(['333', '444']), ['333', '444']);
  assert.deepEqual(parseGammaTokenIds('not-json'), []);
});

test('addressesEqual compares Ethereum addresses case-insensitively', () => {
  assert.equal(
    addressesEqual(
      '0x3558560bCBDf5cc6D32C737040902D7d9Fe20D7c',
      '0x3558560bcbdf5cc6d32c737040902d7d9fe20d7c'
    ),
    true
  );
  assert.equal(addressesEqual('0x3558560bCBDf5cc6D32C737040902D7d9Fe20D7c', null), false);
});

test('mapSignatureType and normalizePrivateKeyHex enforce Polymarket SDK constraints', () => {
  assert.equal(mapSignatureType(0), SignatureType.EOA);
  assert.equal(mapSignatureType(1), SignatureType.POLY_PROXY);
  assert.equal(mapSignatureType(2), SignatureType.POLY_GNOSIS_SAFE);

  const hex = normalizePrivateKeyHex('a'.repeat(64));
  assert.equal(hex, `0x${'a'.repeat(64)}`);
  assert.throws(() => normalizePrivateKeyHex('0x1234'), /64-character hex/);
});

test('extractClobError detects CLOB SDK error payloads cleanly', () => {
  assert.equal(extractClobError({ error: 'Invalid L2 signature' }), 'Invalid L2 signature');
  assert.equal(extractClobError({ errorMsg: 'Insufficient balance' }), 'Insufficient balance');
  assert.equal(extractClobError({ balance: '1000000' }), null);
});
