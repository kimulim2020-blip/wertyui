import { ClobClient, SignatureType as ClobSignatureType, type ApiKeyCreds } from '@polymarket/clob-client';
import { createWalletClient, http, type Hex, type WalletClient } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { polygon } from 'viem/chains';
import type { ServerPolymarketEnv } from '../config/env.js';

export function mapSignatureType(signatureType: 0 | 1 | 2 | 3): ClobSignatureType {
  switch (signatureType) {
    case 0:
      return ClobSignatureType.EOA;
    case 1:
      return ClobSignatureType.POLY_PROXY;
    case 2:
      return ClobSignatureType.POLY_GNOSIS_SAFE;
    case 3:
      return ClobSignatureType.POLY_PROXY;
  }
}

export function normalizePrivateKeyHex(privateKey: string): Hex {
  const trimmed = privateKey.trim();
  const withPrefix = trimmed.startsWith('0x') ? trimmed : `0x${trimmed}`;
  if (!/^0x[a-fA-F0-9]{64}$/.test(withPrefix)) {
    throw new Error('POLYMARKET_PRIVATE_KEY must be a 64-character hex string.');
  }
  return withPrefix as Hex;
}

export function deriveSignerAddressFromPrivateKey(privateKey: string): string {
  const hex = normalizePrivateKeyHex(privateKey);
  return privateKeyToAccount(hex).address;
}

export function createReadOnlyClobClient(env: ServerPolymarketEnv): ClobClient {
  return new ClobClient(env.clobHost, env.chainId);
}

export function createViemSigner(privateKey: string, rpcUrl: string): WalletClient {
  const hex = normalizePrivateKeyHex(privateKey);
  const account = privateKeyToAccount(hex);
  return createWalletClient({
    account,
    chain: polygon,
    transport: http(rpcUrl),
  });
}

export function createL1ClobClient(env: ServerPolymarketEnv): ClobClient {
  if (!env.privateKey) {
    throw new Error('POLYMARKET_PRIVATE_KEY is not configured in server environment.');
  }
  const signer = createViemSigner(env.privateKey, env.rpcUrl);
  return new ClobClient(
    env.clobHost,
    env.chainId,
    signer,
    undefined,
    mapSignatureType(env.signatureType),
    env.funderAddress ?? undefined,
    undefined,
    true
  );
}

export function createAuthenticatedClobClient(
  env: ServerPolymarketEnv,
  creds?: ApiKeyCreds
): ClobClient {
  if (!env.privateKey) {
    throw new Error('POLYMARKET_PRIVATE_KEY is not configured in server environment.');
  }
  const signer = createViemSigner(env.privateKey, env.rpcUrl);
  const resolvedCreds: ApiKeyCreds | undefined =
    creds ??
    (env.clobApiKey && env.clobApiSecret && env.clobApiPassphrase
      ? {
          key: env.clobApiKey,
          secret: env.clobApiSecret,
          passphrase: env.clobApiPassphrase,
        }
      : undefined);

  return new ClobClient(
    env.clobHost,
    env.chainId,
    signer,
    resolvedCreds,
    mapSignatureType(env.signatureType),
    env.funderAddress ?? undefined,
    undefined,
    true
  );
}

export function extractClobError(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null;
  const record = payload as Record<string, unknown>;
  if (typeof record.error === 'string' && record.error.trim().length > 0) {
    return record.error;
  }
  if (typeof record.errorMsg === 'string' && record.errorMsg.trim().length > 0) {
    return record.errorMsg;
  }
  return null;
}
