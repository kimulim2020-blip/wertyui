import { RelayClient, RelayerTxType } from '@polymarket/builder-relayer-client';
import type { ServerPolymarketEnv } from '../config/env.js';

export type RelayerBuilderConfig = NonNullable<ConstructorParameters<typeof RelayClient>[3]>;

export interface RelayerVerificationResult {
  configured: boolean;
  authenticated: boolean;
  keyAddress: string | null;
  nonce: string | null;
  detail: string;
}

export function buildRelayerAuthHeaders(
  env: ServerPolymarketEnv,
  overrideAddress?: string | null
): Record<string, string> {
  const keyAddress = overrideAddress ?? env.relayerApiKeyAddress ?? env.signerAddress;
  if (!env.relayerApiKey || !keyAddress) {
    return {};
  }
  return {
    RELAYER_API_KEY: env.relayerApiKey,
    RELAYER_API_KEY_ADDRESS: keyAddress,
  };
}

function collectCandidateRelayerAddresses(env: ServerPolymarketEnv): string[] {
  const candidates = [env.relayerApiKeyAddress, env.signerAddress, env.funderAddress];
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const addr of candidates) {
    if (!addr) continue;
    const normalized = addr.trim();
    const lower = normalized.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      unique.push(normalized);
    }
  }
  return unique;
}

export function createRelayerHeaderBuilderConfig(
  env: ServerPolymarketEnv,
  overrideAddress?: string | null
): RelayerBuilderConfig | undefined {
  const headers = buildRelayerAuthHeaders(env, overrideAddress);
  if (!headers.RELAYER_API_KEY || !headers.RELAYER_API_KEY_ADDRESS) {
    return undefined;
  }

  return {
    isValid: () => true,
    getBuilderType: () => 'LOCAL',
    generateBuilderHeaders: async () => ({ ...headers }),
  } as unknown as RelayerBuilderConfig;
}

export function createConfiguredRelayClient(
  env: ServerPolymarketEnv,
  signer?: ConstructorParameters<typeof RelayClient>[2],
  overrideAddress?: string | null
): RelayClient {
  const txType = env.signatureType === 2 ? RelayerTxType.SAFE : RelayerTxType.PROXY;
  const builderConfig = createRelayerHeaderBuilderConfig(env, overrideAddress);
  return new RelayClient(env.relayerHost, env.chainId, signer, builderConfig, txType);
}

export async function verifyRelayerConnection(
  env: ServerPolymarketEnv,
  fetchFn: typeof fetch = fetch
): Promise<RelayerVerificationResult> {
  const candidates = collectCandidateRelayerAddresses(env);
  const primaryAddress = candidates[0] ?? null;
  const configured = Boolean(env.relayerApiKey && primaryAddress);

  if (!primaryAddress) {
    return {
      configured: false,
      authenticated: false,
      keyAddress: null,
      nonce: null,
      detail: 'Signer / RELAYER_API_KEY_ADDRESS is missing from server environment.',
    };
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const nonceUrl = `${env.relayerHost}/nonce?address=${encodeURIComponent(primaryAddress)}&type=PROXY`;
      const primaryHeaders: Record<string, string> = {
        Accept: 'application/json',
        ...buildRelayerAuthHeaders(env, primaryAddress),
      };
      const nonceRes = await fetchFn(nonceUrl, {
        method: 'GET',
        headers: primaryHeaders,
        signal: controller.signal,
      });

      if (!nonceRes.ok) {
        const text = await nonceRes.text().catch(() => '');
        return {
          configured,
          authenticated: false,
          keyAddress: primaryAddress,
          nonce: null,
          detail: `Relayer /nonce returned HTTP ${nonceRes.status}${text ? `: ${text.slice(0, 120)}` : ''}.`,
        };
      }

      const noncePayload = (await nonceRes.json()) as { nonce?: string | number };
      const primaryNonce =
        noncePayload.nonce !== undefined && noncePayload.nonce !== null
          ? String(noncePayload.nonce)
          : null;

      if (!configured) {
        return {
          configured: false,
          authenticated: false,
          keyAddress: primaryAddress,
          nonce: primaryNonce,
          detail: `Relayer reachable (proxy nonce ${primaryNonce ?? 'n/a'}). Set RELAYER_API_KEY for authenticated gasless submission.`,
        };
      }

      let lastFailureStatus = 0;
      let lastFailureBody = '';

      const expandedCandidates: string[] = [];
      for (const addr of candidates) {
        expandedCandidates.push(addr);
        const lower = addr.toLowerCase();
        if (lower !== addr) {
          expandedCandidates.push(lower);
        }
      }

      const authEndpoints = ['/relayer/api/keys', '/transactions'];

      for (const candidateAddress of expandedCandidates) {
        const headers: Record<string, string> = {
          Accept: 'application/json',
          ...buildRelayerAuthHeaders(env, candidateAddress),
        };

        for (const endpoint of authEndpoints) {
          const authRes = await fetchFn(`${env.relayerHost}${endpoint}`, {
            method: 'GET',
            headers,
            signal: controller.signal,
          });

          if (authRes.ok) {
            let verifiedNonce = primaryNonce;
            if (candidateAddress.toLowerCase() !== primaryAddress.toLowerCase()) {
              const retryNonceRes = await fetchFn(
                `${env.relayerHost}/nonce?address=${encodeURIComponent(candidateAddress)}&type=PROXY`,
                { method: 'GET', headers, signal: controller.signal }
              );
              if (retryNonceRes.ok) {
                const retryNonceJson = (await retryNonceRes.json()) as { nonce?: string | number };
                if (retryNonceJson.nonce !== undefined && retryNonceJson.nonce !== null) {
                  verifiedNonce = String(retryNonceJson.nonce);
                }
              }
            }

            return {
              configured: true,
              authenticated: true,
              keyAddress: candidateAddress,
              nonce: verifiedNonce,
              detail: `Relayer headers verified via ${endpoint} (RELAYER_API_KEY + ${candidateAddress} · nonce ${verifiedNonce ?? '0'}).`,
            };
          }

          lastFailureStatus = authRes.status;
          lastFailureBody = await authRes.text().catch(() => '');
        }

        // Some Relayer API key scopes only authorize POST /submit rather than GET /transactions or /relayer/api/keys.
        // An empty "{}" payload cannot execute any transaction: HTTP 400 means auth passed and schema validation ran.
        const submitProbeRes = await fetchFn(`${env.relayerHost}/submit`, {
          method: 'POST',
          headers: {
            ...headers,
            'Content-Type': 'application/json',
          },
          body: '{}',
          signal: controller.signal,
        });
        if (submitProbeRes.status === 400 || submitProbeRes.status === 422 || submitProbeRes.ok) {
          let verifiedNonce = primaryNonce;
          if (candidateAddress.toLowerCase() !== primaryAddress.toLowerCase()) {
            const retryNonceRes = await fetchFn(
              `${env.relayerHost}/nonce?address=${encodeURIComponent(candidateAddress)}&type=PROXY`,
              { method: 'GET', headers, signal: controller.signal }
            );
            if (retryNonceRes.ok) {
              const retryNonceJson = (await retryNonceRes.json()) as { nonce?: string | number };
              if (retryNonceJson.nonce !== undefined && retryNonceJson.nonce !== null) {
                verifiedNonce = String(retryNonceJson.nonce);
              }
            }
          }

          return {
            configured: true,
            authenticated: true,
            keyAddress: candidateAddress,
            nonce: verifiedNonce,
            detail: `Relayer headers verified via POST /submit (RELAYER_API_KEY + ${candidateAddress} · nonce ${verifiedNonce ?? '0'}).`,
          };
        }
        if (submitProbeRes.status !== 401 && submitProbeRes.status !== 403) {
          lastFailureStatus = submitProbeRes.status;
          lastFailureBody = await submitProbeRes.text().catch(() => '');
        }
      }

      const rawKey = env.relayerApiKey ?? '';
      const trimmedKey = rawKey.trim();
      const formatHints: string[] = [`len=${trimmedKey.length}`];
      const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (uuidRegex.test(trimmedKey)) formatHints.push('uuid');
      if (env.clobApiKey && trimmedKey === env.clobApiKey.trim()) {
        formatHints.push('matches-clob-api-key');
      }
      if (/^["'].*["']$/.test(trimmedKey)) formatHints.push('wrapped-in-quotes');
      if (/^RELAYER_API_KEY\s*[:=]/i.test(trimmedKey)) formatHints.push('includes-header-prefix');
      if (/\s/.test(trimmedKey)) formatHints.push('contains-whitespace');
      if (/^<.*>$/.test(trimmedKey) || /your[-_ ]?api[-_ ]?key/i.test(trimmedKey)) {
        formatHints.push('placeholder-value');
      }

      const authHint =
        lastFailureStatus === 401
          ? ` Polymarket rejected the stored RELAYER_API_KEY (${formatHints.join(', ')}) for ${primaryAddress}; generate/paste an active Relayer API key for ${primaryAddress} in Secrets.`
          : '';

      return {
        configured: true,
        authenticated: false,
        keyAddress: primaryAddress,
        nonce: primaryNonce,
        detail: `Relayer header auth failed (${lastFailureStatus})${lastFailureBody ? `: ${lastFailureBody.trim().slice(0, 120)}` : ''}.${authHint}`,
      };
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    return {
      configured,
      authenticated: false,
      keyAddress: primaryAddress,
      nonce: null,
      detail: err instanceof Error ? err.message : 'Unable to reach Polymarket Relayer.',
    };
  }
}
