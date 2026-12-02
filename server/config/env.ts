import type { SignatureType, WalletReadinessSummary } from '../../shared/types.js';

const ETH_ADDRESS_REGEX = /^0x[a-fA-F0-9]{40}$/;

export interface ServerPolymarketEnv {
  chainId: number;
  rpcUrl: string;
  clobHost: string;
  gammaHost: string;
  dataApiHost: string;
  relayerHost: string;
  signatureType: SignatureType;
  signerAddress: string | null;
  funderAddress: string | null;
  privateKey: string | null;
  clobApiKey: string | null;
  clobApiSecret: string | null;
  clobApiPassphrase: string | null;
  relayerApiKey: string | null;
  relayerApiKeyAddress: string | null;
}

export function normalizeEthAddress(value: string | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return ETH_ADDRESS_REGEX.test(trimmed) ? trimmed : null;
}

export function parseSignatureType(value: string | undefined): SignatureType {
  const parsed = Number.parseInt(value ?? '1', 10);
  if (parsed === 0 || parsed === 1 || parsed === 2 || parsed === 3) {
    return parsed;
  }
  return 1;
}

export function getSignatureTypeLabel(signatureType: SignatureType): string {
  switch (signatureType) {
    case 0:
      return 'EOA (Direct Wallet)';
    case 1:
      return 'POLY_PROXY (Magic / Google Proxy)';
    case 2:
      return 'GNOSIS_SAFE (Multisig Proxy)';
    case 3:
      return 'POLY_1271 (ERC-1271 Deposit Wallet)';
  }
}

export function loadServerPolymarketEnv(env: NodeJS.ProcessEnv = process.env): ServerPolymarketEnv {
  const parsedChainId = Number.parseInt(env.POLYGON_CHAIN_ID ?? '137', 10);
  const chainId = Number.isFinite(parsedChainId) && parsedChainId > 0 ? parsedChainId : 137;
  const signatureType = parseSignatureType(env.POLYMARKET_SIGNATURE_TYPE);

  const privateKeyRaw = env.POLYMARKET_PRIVATE_KEY?.trim() || '';
  const privateKey = privateKeyRaw.length > 0 ? privateKeyRaw : null;

  const signerAddress =
    normalizeEthAddress(env.POLYMARKET_SIGNER_ADDRESS) ??
    normalizeEthAddress(env.RELAYER_API_KEY_ADDRESS);
  const funderAddress = normalizeEthAddress(env.POLYMARKET_FUNDER_ADDRESS);

  const clobApiKey = env.POLYMARKET_CLOB_API_KEY?.trim() || null;
  const clobApiSecret = env.POLYMARKET_CLOB_API_SECRET?.trim() || null;
  const clobApiPassphrase = env.POLYMARKET_CLOB_API_PASSPHRASE?.trim() || null;

  const relayerApiKey = env.RELAYER_API_KEY?.trim() || null;
  const rawRelayerAddress = normalizeEthAddress(env.RELAYER_API_KEY_ADDRESS);
  const relayerPointsToProxy =
    Boolean(rawRelayerAddress && funderAddress && signerAddress) &&
    rawRelayerAddress!.toLowerCase() === funderAddress!.toLowerCase() &&
    signerAddress!.toLowerCase() !== funderAddress!.toLowerCase();
  const relayerApiKeyAddress =
    (relayerPointsToProxy ? signerAddress : rawRelayerAddress) ?? signerAddress;

  return {
    chainId,
    rpcUrl: env.POLYGON_RPC_URL?.trim() || 'https://polygon-bor-rpc.publicnode.com',
    clobHost: 'https://clob.polymarket.com',
    gammaHost: 'https://gamma-api.polymarket.com',
    dataApiHost: 'https://data-api.polymarket.com/v2',
    relayerHost: 'https://relayer-v2.polymarket.com',
    signatureType,
    signerAddress,
    funderAddress,
    privateKey,
    clobApiKey,
    clobApiSecret,
    clobApiPassphrase,
    relayerApiKey,
    relayerApiKeyAddress,
  };
}

export function getWalletReadinessSummary(config: ServerPolymarketEnv): WalletReadinessSummary {
  return {
    chainId: config.chainId,
    signatureType: config.signatureType,
    signatureTypeLabel: getSignatureTypeLabel(config.signatureType),
    signerAddress: config.signerAddress,
    funderAddress: config.funderAddress,
    hasPrivateKey: Boolean(config.privateKey),
    hasClobCredentials: Boolean(config.clobApiKey && config.clobApiSecret && config.clobApiPassphrase),
    hasRelayerCredentials: Boolean(config.relayerApiKey && config.relayerApiKeyAddress),
    rpcConfigured: Boolean(config.rpcUrl),
  };
}
