/**
 * Deployment-owned cursor keyring for shared HTTP continuation (Issue #1321 / U12).
 *
 * Derives independent 256-bit sealing (AES-256-GCM) and scope-fingerprinting
 * (HMAC-SHA256) keys per key ID via RFC 5869 HKDF-SHA256 bound to the
 * deployment identifier. Raw secrets are never reused across cryptographic
 * purposes, never returned, and never included in errors or logs.
 */

import { createHmac } from 'node:crypto';

export const CURSOR_KEY_BYTES = 32;
/** Tokens expire after 30 minutes (KTD6). */
export const CURSOR_TTL_MS = 30 * 60 * 1000;
/** Bounded clock skew tolerance for cross-replica continuation verification. */
export const CURSOR_CLOCK_SKEW_MS = 60 * 1000;
/** Minimum retention window for a retired previous key during rotation. */
export const CURSOR_ROTATION_OVERLAP_MS = CURSOR_TTL_MS + CURSOR_CLOCK_SKEW_MS;
/** Upper bound on previous keys kept simultaneously for rotation overlap. */
export const MAX_PREVIOUS_CURSOR_KEYS = 4;
/** Upper bound on key ID length (bytes) in the wire header. */
export const MAX_KEY_ID_LENGTH = 32;
const MAX_DEPLOYMENT_LENGTH = 256;
const KEY_ID_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;
const HEX_SECRET_PATTERN = /^[0-9a-fA-F]{64,}$/;
const BASE64_SECRET_PATTERN = /^[A-Za-z0-9+/_-]+={0,2}$/;

const COMPILED_KEYRING_BRAND = Symbol('CompiledCursorKeyring');

export type CursorKeyMode = 'ephemeral' | 'shared';

/** Raised when shared HTTP cursor keyring configuration is missing or invalid. */
export class CursorKeyringConfigError extends Error {
  readonly code = 'INTERNAL_ERROR';
  constructor(message: string) {
    super(message);
    this.name = 'CursorKeyringConfigError';
  }
}

export interface CursorKeyMaterial {
  /** Key identifier (1-32 URL-safe chars: [A-Za-z0-9_-]). */
  id: string;
  /** Raw secret (>= 32 bytes as Uint8Array/Buffer, hex, or base64/base64url). */
  secret: string | Uint8Array;
  /**
   * Optional retirement timestamp (epoch ms) for a previous key.
   * Accepted for verification only until `retiredAt + CURSOR_ROTATION_OVERLAP_MS`.
   */
  retiredAt?: number;
}

export interface CursorKeyringInput {
  /** Deployment/environment binding (e.g. canonical Worker URL or env ID). */
  deployment: string;
  /** Active key ID used to seal and fingerprint newly issued cursors. */
  activeKeyId: string;
  /** Active key plus up to MAX_PREVIOUS_CURSOR_KEYS previous keys. */
  keys: readonly CursorKeyMaterial[];
}

export interface DerivedCursorKey {
  readonly id: string;
  readonly seal: Buffer;
  readonly fingerprint: Buffer;
  readonly retiredAt?: number;
}

export interface CompiledCursorKeyring {
  readonly [COMPILED_KEYRING_BRAND]: true;
  readonly deployment: string;
  readonly activeKeyId: string;
  readonly keys: ReadonlyMap<string, DerivedCursorKey>;
}

/**
 * Normalize a deployment/environment identifier for cryptographic domain binding.
 */
export function normalizeDeploymentBinding(deployment: string): string {
  if (typeof deployment !== 'string') {
    throw new CursorKeyringConfigError(
      'Cursor keyring deployment binding must be a non-empty string'
    );
  }
  const trimmed = deployment.trim().replace(/\/+$/, '');
  if (trimmed.length === 0 || trimmed.length > MAX_DEPLOYMENT_LENGTH) {
    throw new CursorKeyringConfigError(
      `Cursor keyring deployment binding must be 1-${MAX_DEPLOYMENT_LENGTH} characters`
    );
  }
  return trimmed;
}

function decodeSecretBytes(secret: string | Uint8Array): Buffer {
  if (secret instanceof Uint8Array) {
    if (secret.byteLength < CURSOR_KEY_BYTES) {
      throw new CursorKeyringConfigError(
        `Cursor key material must be at least ${CURSOR_KEY_BYTES} bytes`
      );
    }
    return Buffer.from(secret);
  }
  if (typeof secret !== 'string' || secret.length === 0) {
    throw new CursorKeyringConfigError(
      'Cursor key material must be a non-empty string or byte buffer'
    );
  }
  if (secret.trim() !== secret) {
    throw new CursorKeyringConfigError(
      'Cursor key material must not contain leading or trailing whitespace'
    );
  }
  if (HEX_SECRET_PATTERN.test(secret) && secret.length % 2 === 0) {
    const decoded = Buffer.from(secret, 'hex');
    if (decoded.length >= CURSOR_KEY_BYTES) {
      return decoded;
    }
  }
  if (BASE64_SECRET_PATTERN.test(secret)) {
    const normalized = secret
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    const decoded = Buffer.from(normalized, 'base64url');
    if (decoded.length >= CURSOR_KEY_BYTES) {
      return decoded;
    }
  }
  throw new CursorKeyringConfigError(
    `Cursor key material must decode to at least ${CURSOR_KEY_BYTES} bytes of hex or base64/base64url`
  );
}

/**
 * RFC 5869 HKDF-SHA256 (single 32-byte block) using node:crypto HMAC-SHA256
 * for synchronous portability across Node.js and workerd.
 */
function hkdfSha256(ikm: Buffer, salt: string, info: string): Buffer {
  const prk = createHmac('sha256', Buffer.from(salt, 'utf8'))
    .update(ikm)
    .digest();
  return createHmac('sha256', prk)
    .update(Buffer.concat([Buffer.from(info, 'utf8'), Buffer.from([1])]))
    .digest();
}

function parseRetiredAt(value: unknown): number | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) {
      throw new CursorKeyringConfigError(
        'Cursor key retiredAt must be a positive epoch millisecond timestamp'
      );
    }
    return value;
  }
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      throw new CursorKeyringConfigError(
        'Cursor key retiredAt must be a valid ISO-8601 timestamp or epoch milliseconds'
      );
    }
    return parsed;
  }
  throw new CursorKeyringConfigError(
    'Cursor key retiredAt must be a number or ISO-8601 string'
  );
}

/**
 * Validate and compile a shared cursor keyring, deriving domain-separated
 * sealing and fingerprinting keys for every entry.
 */
export function compileCursorKeyring(
  input: CursorKeyringInput
): CompiledCursorKeyring {
  if (!input || typeof input !== 'object') {
    throw new CursorKeyringConfigError(
      'Cursor keyring configuration is missing'
    );
  }
  const deployment = normalizeDeploymentBinding(input.deployment);
  if (
    typeof input.activeKeyId !== 'string' ||
    !KEY_ID_PATTERN.test(input.activeKeyId)
  ) {
    throw new CursorKeyringConfigError(
      `Cursor keyring activeKeyId must match ${KEY_ID_PATTERN.source}`
    );
  }
  if (!Array.isArray(input.keys) || input.keys.length === 0) {
    throw new CursorKeyringConfigError(
      'Cursor keyring must contain at least the active key'
    );
  }
  if (input.keys.length - 1 > MAX_PREVIOUS_CURSOR_KEYS) {
    throw new CursorKeyringConfigError(
      `Cursor keyring exceeds maximum previous keys (${MAX_PREVIOUS_CURSOR_KEYS})`
    );
  }

  const salt = `attio-mcp:cursor-keyring:v2:${deployment}`;
  const derived = new Map<string, DerivedCursorKey>();

  for (const entry of input.keys) {
    if (!entry || typeof entry !== 'object') {
      throw new CursorKeyringConfigError('Cursor keyring entry is invalid');
    }
    if (typeof entry.id !== 'string' || !KEY_ID_PATTERN.test(entry.id)) {
      throw new CursorKeyringConfigError(
        `Cursor key id must match ${KEY_ID_PATTERN.source}`
      );
    }
    if (derived.has(entry.id)) {
      throw new CursorKeyringConfigError(
        `Cursor keyring contains duplicate key id "${entry.id}"`
      );
    }
    const retiredAt = parseRetiredAt(entry.retiredAt);
    if (entry.id === input.activeKeyId && retiredAt !== undefined) {
      throw new CursorKeyringConfigError(
        'Active cursor key must not declare retiredAt'
      );
    }
    const rawSecret = decodeSecretBytes(entry.secret);
    const seal = hkdfSha256(
      rawSecret,
      salt,
      `purpose=aead-seal;kid=${entry.id};deployment=${deployment}`
    );
    const fingerprint = hkdfSha256(
      rawSecret,
      salt,
      `purpose=scope-fingerprint;kid=${entry.id};deployment=${deployment}`
    );
    derived.set(
      entry.id,
      Object.freeze({
        id: entry.id,
        seal,
        fingerprint,
        ...(retiredAt !== undefined ? { retiredAt } : {}),
      })
    );
  }

  if (!derived.has(input.activeKeyId)) {
    throw new CursorKeyringConfigError(
      'Cursor keyring activeKeyId is missing from keys'
    );
  }

  return Object.freeze({
    [COMPILED_KEYRING_BRAND]: true as const,
    deployment,
    activeKeyId: input.activeKeyId,
    keys: derived,
  });
}

export function isCompiledCursorKeyring(
  value: unknown
): value is CompiledCursorKeyring {
  return (
    Boolean(value) &&
    typeof value === 'object' &&
    (value as Record<symbol, unknown>)[COMPILED_KEYRING_BRAND] === true
  );
}

/**
 * Return a compiled keyring or throw CursorKeyringConfigError if missing/invalid.
 */
export function ensureCompiledCursorKeyring(
  value: unknown
): CompiledCursorKeyring {
  if (isCompiledCursorKeyring(value)) {
    return value;
  }
  if (!value || typeof value !== 'object') {
    throw new CursorKeyringConfigError(
      'Shared HTTP cursor keyring is required but not configured'
    );
  }
  return compileCursorKeyring(value as CursorKeyringInput);
}

function parseKeysCollection(rawKeys: unknown): CursorKeyMaterial[] {
  if (Array.isArray(rawKeys)) {
    return rawKeys.map((entry) => {
      if (!entry || typeof entry !== 'object') {
        throw new CursorKeyringConfigError('Cursor keyring entry is invalid');
      }
      const typed = entry as Record<string, unknown>;
      return {
        id: typed.id as string,
        secret: typed.secret as string,
        retiredAt: parseRetiredAt(typed.retiredAt),
      };
    });
  }
  if (rawKeys && typeof rawKeys === 'object') {
    return Object.entries(rawKeys as Record<string, unknown>).map(
      ([id, value]) => {
        if (typeof value === 'string') {
          return { id, secret: value };
        }
        if (value && typeof value === 'object') {
          const typed = value as Record<string, unknown>;
          return {
            id,
            secret: typed.secret as string,
            retiredAt: parseRetiredAt(typed.retiredAt),
          };
        }
        throw new CursorKeyringConfigError(
          `Cursor keyring entry for "${id}" must be a secret string or { secret, retiredAt? } object`
        );
      }
    );
  }
  throw new CursorKeyringConfigError(
    'CURSOR_KEYRING keys must be an object map or array'
  );
}

/**
 * Parse a JSON `CURSOR_KEYRING` environment/secret value into a compiled keyring.
 * Never includes secret material in thrown errors.
 */
export function parseCursorKeyringEnv(
  rawJson: string | undefined,
  defaultDeployment?: string
): CompiledCursorKeyring {
  if (typeof rawJson !== 'string' || rawJson.trim().length === 0) {
    throw new CursorKeyringConfigError(
      'CURSOR_KEYRING secret is required for shared HTTP continuation'
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new CursorKeyringConfigError('CURSOR_KEYRING must be valid JSON');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new CursorKeyringConfigError(
      'CURSOR_KEYRING must be a JSON object with activeKeyId and keys'
    );
  }
  const obj = parsed as Record<string, unknown>;
  const deployment =
    typeof obj.deployment === 'string' && obj.deployment.trim().length > 0
      ? obj.deployment
      : defaultDeployment;
  if (!deployment) {
    throw new CursorKeyringConfigError(
      'CURSOR_KEYRING requires a deployment binding (explicit deployment or WORKER_URL)'
    );
  }
  const keys = parseKeysCollection(obj.keys);
  return compileCursorKeyring({
    deployment,
    activeKeyId: obj.activeKeyId as string,
    keys,
  });
}
