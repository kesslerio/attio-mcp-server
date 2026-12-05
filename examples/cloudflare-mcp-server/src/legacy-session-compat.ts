/**
 * Read-only compatibility adapter for pre-consolidation AES-256-GCM KV sessions.
 *
 * Existing sessions minted before OAuth consolidation onto
 * `@cloudflare/workers-oauth-provider` remain readable until the explicit
 * compatibility cutoff (`LEGACY_SESSION_COMPAT_UNTIL`, defaulting to
 * `DEFAULT_LEGACY_SESSION_COMPAT_UNTIL`). This module never writes, refreshes,
 * or issues tokens through the retired flow.
 */

import type { Env } from './env.js';

/**
 * Default sunset timestamp for read-only legacy KV session compatibility.
 * Remove this adapter after expiry and confirmed client reauthorization.
 */
export const DEFAULT_LEGACY_SESSION_COMPAT_UNTIL = '2027-06-30T00:00:00Z';

interface LegacyStoredToken {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
  scope?: string;
  tokenType?: string;
}

interface EncryptedEnvelope {
  iv: string;
  ciphertext: string;
  version: number;
}

export interface LegacySessionResolution {
  attioAccessToken: string;
  expiresAt: number;
  legacySession: true;
}

/**
 * Parse an explicit compatibility cutoff from ISO-8601 or Unix epoch seconds.
 * Returns `null` (fail-closed) if the configured value is invalid.
 */
export function parseCompatCutoffMs(raw?: string): number | null {
  const value = (raw ?? DEFAULT_LEGACY_SESSION_COMPAT_UNTIL).trim();
  if (!value) {
    return null;
  }
  if (/^\d+$/.test(value)) {
    const seconds = Number(value);
    return Number.isFinite(seconds) ? seconds * 1000 : null;
  }
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

/**
 * Check whether read-only legacy session compatibility is still within its
 * explicit lifetime.
 */
export function isLegacySessionCompatActive(
  env: Env,
  nowMs: number = Date.now()
): boolean {
  const cutoffMs = parseCompatCutoffMs(env.LEGACY_SESSION_COMPAT_UNTIL);
  if (cutoffMs === null) {
    return false;
  }
  return nowMs < cutoffMs;
}

async function deriveAesKey(hexKey: string): Promise<CryptoKey> {
  if (!/^[0-9a-fA-F]{64}$/.test(hexKey)) {
    throw new Error('Invalid legacy encryption key format');
  }
  const keyBytes = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    keyBytes[i] = parseInt(hexKey.slice(i * 2, i * 2 + 2), 16);
  }
  return crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt']
  );
}

async function decryptEnvelope(
  envelope: EncryptedEnvelope,
  encryptionKey: string
): Promise<LegacyStoredToken> {
  if (
    envelope.version !== 1 ||
    typeof envelope.iv !== 'string' ||
    typeof envelope.ciphertext !== 'string'
  ) {
    throw new Error('Unsupported legacy envelope');
  }

  const key = await deriveAesKey(encryptionKey);
  const iv = Uint8Array.from(atob(envelope.iv), (c) => c.charCodeAt(0));
  const ciphertext = Uint8Array.from(atob(envelope.ciphertext), (c) =>
    c.charCodeAt(0)
  );
  const plaintext = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv },
    key,
    ciphertext
  );

  return JSON.parse(new TextDecoder().decode(plaintext)) as LegacyStoredToken;
}

async function readLegacyKey(
  kv: KVNamespace,
  key: string,
  encryptionKey: string,
  nowSeconds: number
): Promise<LegacySessionResolution | null> {
  const raw = await kv.get(key);
  if (!raw) {
    return null;
  }

  let envelope: EncryptedEnvelope;
  try {
    envelope = JSON.parse(raw) as EncryptedEnvelope;
  } catch {
    console.warn('[OAuth Compat] Corrupted legacy session envelope rejected');
    return null;
  }

  try {
    const stored = await decryptEnvelope(envelope, encryptionKey);
    if (
      typeof stored.accessToken !== 'string' ||
      stored.accessToken.length === 0 ||
      typeof stored.expiresAt !== 'number' ||
      stored.expiresAt < nowSeconds
    ) {
      return null;
    }

    return {
      attioAccessToken: stored.accessToken,
      expiresAt: stored.expiresAt,
      legacySession: true,
    };
  } catch {
    console.warn('[OAuth Compat] Legacy session decryption failed');
    return null;
  }
}

/**
 * Resolve a pre-consolidation encrypted KV session in read-only mode.
 * Returns `null` if compatibility has expired, storage/key is absent, or the
 * session is missing, expired, corrupted, or fails decryption.
 */
export async function resolveLegacySessionToken(
  token: string,
  env: Env,
  nowMs: number = Date.now()
): Promise<LegacySessionResolution | null> {
  if (!isLegacySessionCompatActive(env, nowMs)) {
    return null;
  }
  if (!env.TOKEN_STORE || !env.TOKEN_ENCRYPTION_KEY) {
    return null;
  }

  const nowSeconds = Math.floor(nowMs / 1000);
  const candidateKeys = [
    `token:session:${token}`,
    `token:token:${token}`,
    `token:${token}`,
  ];

  for (const kvKey of candidateKeys) {
    const resolved = await readLegacyKey(
      env.TOKEN_STORE,
      kvKey,
      env.TOKEN_ENCRYPTION_KEY,
      nowSeconds
    );
    if (resolved) {
      return resolved;
    }
  }

  return null;
}
