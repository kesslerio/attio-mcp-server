/**
 * Safe collection continuation (KTD6, Issue #1321 / U12)
 *
 * Continuation tokens are opaque, versioned, length-bounded strings sealed
 * with authenticated encryption.
 * - Stdio default (version 1): ephemeral per-process keys; restart invalidates
 *   every live token without persisted state.
 * - Shared HTTP mode (version 2): deployment-owned keyring with an active key
 *   ID and bounded previous-key verification for rotation overlap, using
 *   HKDF-derived independent sealing and fingerprinting keys bound to the
 *   deployment. Missing or invalid HTTP keyring configuration fails explicitly
 *   rather than minting replica-local tokens.
 *
 * Raw credentials and filter values are never encoded or logged. Tokens expire
 * and are re-verified against the caller's scope before any Attio request, so
 * a valid cursor can never widen access or cross tenants.
 *
 * Tokens grant no permission and never substitute for fresh authorization.
 */

import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import {
  getClientContext,
  resolveAttioCredential,
} from '@/api/client-context.js';
import {
  CURSOR_CLOCK_SKEW_MS,
  CURSOR_KEY_BYTES,
  CURSOR_ROTATION_OVERLAP_MS,
  CURSOR_TTL_MS,
  CursorKeyringConfigError,
  MAX_KEY_ID_LENGTH,
  ensureCompiledCursorKeyring,
  type CompiledCursorKeyring,
  type DerivedCursorKey,
} from '@/handlers/tools/cursor-keyring.js';

export {
  CURSOR_CLOCK_SKEW_MS,
  CURSOR_ROTATION_OVERLAP_MS,
  CURSOR_TTL_MS,
  CursorKeyringConfigError,
  MAX_KEY_ID_LENGTH,
  MAX_PREVIOUS_CURSOR_KEYS,
  compileCursorKeyring,
  ensureCompiledCursorKeyring,
  isCompiledCursorKeyring,
  normalizeDeploymentBinding,
  parseCursorKeyringEnv,
  type CompiledCursorKeyring,
  type CursorKeyMaterial,
  type CursorKeyMode,
  type CursorKeyringInput,
  type DerivedCursorKey,
} from '@/handlers/tools/cursor-keyring.js';

/** Continuation failures use the stable INVALID_CURSOR execution code. */
export class InvalidCursorError extends Error {
  readonly code = 'INVALID_CURSOR';
  constructor(message = 'Continuation cursor is invalid for this request') {
    super(message);
    this.name = 'InvalidCursorError';
  }
}

/** Sealed tokens are bounded in length; anything longer is malformed. */
export const MAX_CURSOR_LENGTH = 512;
const CURSOR_VERSION_EPHEMERAL = 1;
const CURSOR_VERSION_SHARED = 2;

/**
 * Ephemeral per-process key material for stdio mode. It never leaves this
 * module, is never persisted, and rotating it (as on restart) invalidates
 * every live token.
 */
let ephemeralSealKey: Buffer | null = null;
let ephemeralFingerprintKey: Buffer | null = null;

function ensureEphemeralCursorKeys(): { seal: Buffer; fingerprint: Buffer } {
  if (
    !ephemeralSealKey ||
    ephemeralSealKey.length !== CURSOR_KEY_BYTES ||
    !ephemeralFingerprintKey ||
    ephemeralFingerprintKey.length !== CURSOR_KEY_BYTES
  ) {
    ephemeralSealKey = randomBytes(CURSOR_KEY_BYTES);
    ephemeralFingerprintKey = randomBytes(CURSOR_KEY_BYTES);
  }
  return { seal: ephemeralSealKey, fingerprint: ephemeralFingerprintKey };
}

/** Simulate a stdio server restart in tests by discarding the ephemeral keys. */
export function rotateCursorServerKey(): void {
  ephemeralSealKey = null;
  ephemeralFingerprintKey = null;
}

type CursorRuntime =
  | { mode: 'ephemeral' }
  | { mode: 'shared'; keyring: CompiledCursorKeyring };

function resolveCursorRuntime(): CursorRuntime {
  const ctx = getClientContext();
  const mode = ctx?.cursorKeyMode;
  const rawKeyring = ctx?.cursorKeyring;

  if (mode === 'shared') {
    return {
      mode: 'shared',
      keyring: ensureCompiledCursorKeyring(rawKeyring),
    };
  }
  if (mode !== undefined && mode !== 'ephemeral') {
    throw new CursorKeyringConfigError(
      'Unsupported cursorKeyMode configuration'
    );
  }
  if (rawKeyring !== undefined) {
    return {
      mode: 'shared',
      keyring: ensureCompiledCursorKeyring(rawKeyring),
    };
  }
  return { mode: 'ephemeral' };
}

function encodeBinary(data: Buffer): string {
  return data.toString('base64url');
}

function sharedCursorAad(deployment: string, keyId: string): Buffer {
  return Buffer.from(`v2|${deployment}|${keyId}`, 'utf8');
}

interface CursorPayload {
  v: number;
  offset: number;
  limit: number;
  scope: string;
  up?: string;
  exp: number;
}

function validateCursorPayload(
  plaintext: Buffer,
  expectedVersion: number
): CursorPayload {
  let payload: unknown;
  try {
    payload = JSON.parse(plaintext.toString('utf8'));
  } catch {
    throw new InvalidCursorError('Continuation cursor payload is malformed');
  }
  if (
    !payload ||
    typeof payload !== 'object' ||
    typeof (payload as CursorPayload).offset !== 'number' ||
    typeof (payload as CursorPayload).limit !== 'number' ||
    typeof (payload as CursorPayload).scope !== 'string' ||
    typeof (payload as CursorPayload).exp !== 'number' ||
    (payload as CursorPayload).v !== expectedVersion
  ) {
    throw new InvalidCursorError('Continuation cursor payload is malformed');
  }
  return payload as CursorPayload;
}

/**
 * Ephemeral wire format (v1): `1<base64url(nonce|tag|ciphertext)>`
 */
function sealEphemeralPayload(payload: Record<string, unknown>): string {
  const { seal } = ensureEphemeralCursorKeys();
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', seal, nonce);
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${CURSOR_VERSION_EPHEMERAL}${encodeBinary(
    Buffer.concat([nonce, tag, encrypted])
  )}`;
}

/**
 * Shared keyring wire format (v2):
 * `2<base64url(kidLenByte|kidUtf8|nonce|tag|ciphertext)>`
 */
function sealSharedPayload(
  payload: Record<string, unknown>,
  keyring: CompiledCursorKeyring,
  activeKey: DerivedCursorKey
): string {
  const kidBytes = Buffer.from(activeKey.id, 'utf8');
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', activeKey.seal, nonce);
  cipher.setAAD(sharedCursorAad(keyring.deployment, activeKey.id));
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${CURSOR_VERSION_SHARED}${encodeBinary(
    Buffer.concat([
      Buffer.from([kidBytes.length]),
      kidBytes,
      nonce,
      tag,
      encrypted,
    ])
  )}`;
}

function openEphemeralToken(token: string): CursorPayload {
  const version = Number(token[0]);
  if (!Number.isInteger(version) || version !== CURSOR_VERSION_EPHEMERAL) {
    throw new InvalidCursorError(
      'Continuation cursor version is not supported'
    );
  }
  const { seal } = ensureEphemeralCursorKeys();
  let decoded: Buffer;
  try {
    decoded = Buffer.from(token.slice(1), 'base64url');
  } catch {
    throw new InvalidCursorError('Continuation cursor is malformed');
  }
  if (decoded.length < 12 + 16 + 2) {
    throw new InvalidCursorError('Continuation cursor is malformed');
  }
  const nonce = decoded.subarray(0, 12);
  const tag = decoded.subarray(12, 28);
  const encrypted = decoded.subarray(28);
  let plaintext: Buffer;
  try {
    const decipher = createDecipheriv('aes-256-gcm', seal, nonce);
    decipher.setAuthTag(tag);
    plaintext = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  } catch {
    // Tampering, truncation, bit flips, and cross-process replay all land here.
    throw new InvalidCursorError('Continuation cursor failed verification');
  }
  return validateCursorPayload(plaintext, CURSOR_VERSION_EPHEMERAL);
}

function openSharedToken(
  token: string,
  keyring: CompiledCursorKeyring,
  now: number
): { payload: CursorPayload; key: DerivedCursorKey } {
  const version = Number(token[0]);
  if (!Number.isInteger(version) || version !== CURSOR_VERSION_SHARED) {
    throw new InvalidCursorError(
      'Continuation cursor version is not supported'
    );
  }
  let decoded: Buffer;
  try {
    decoded = Buffer.from(token.slice(1), 'base64url');
  } catch {
    throw new InvalidCursorError('Continuation cursor is malformed');
  }
  if (decoded.length < 1 + 1 + 12 + 16 + 2) {
    throw new InvalidCursorError('Continuation cursor is malformed');
  }
  const kidLen = decoded[0];
  if (
    kidLen < 1 ||
    kidLen > MAX_KEY_ID_LENGTH ||
    decoded.length < 1 + kidLen + 12 + 16 + 2
  ) {
    throw new InvalidCursorError('Continuation cursor is malformed');
  }
  const kid = decoded.subarray(1, 1 + kidLen).toString('utf8');
  const key = keyring.keys.get(kid);
  if (!key) {
    throw new InvalidCursorError(
      'Continuation cursor key is unknown or has been removed'
    );
  }
  if (
    key.retiredAt !== undefined &&
    now > key.retiredAt + CURSOR_ROTATION_OVERLAP_MS
  ) {
    throw new InvalidCursorError(
      'Continuation cursor key rotation window has expired'
    );
  }
  const bodyOffset = 1 + kidLen;
  const nonce = decoded.subarray(bodyOffset, bodyOffset + 12);
  const tag = decoded.subarray(bodyOffset + 12, bodyOffset + 28);
  const encrypted = decoded.subarray(bodyOffset + 28);
  let plaintext: Buffer;
  try {
    const decipher = createDecipheriv('aes-256-gcm', key.seal, nonce);
    decipher.setAAD(sharedCursorAad(keyring.deployment, key.id));
    decipher.setAuthTag(tag);
    plaintext = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  } catch {
    // Tampering, truncation, bit flips, and cross-deployment replay all land here.
    throw new InvalidCursorError('Continuation cursor failed verification');
  }
  return {
    payload: validateCursorPayload(plaintext, CURSOR_VERSION_SHARED),
    key,
  };
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value ?? null);
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries
    .map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`)
    .join(',')}}`;
}

function fingerprintCredentialWithKey(fingerprintKey: Buffer): string {
  // Same active-principal decision as the Attio client.
  const resolved = resolveAttioCredential();
  return (
    createHmac('sha256', fingerprintKey)
      // codeql[js/insufficient-password-hash] CWE-916 / alert 142: API-key scope fingerprint for cursor ownership, not password storage; raw credentials are never encoded or logged.
      .update(resolved ?? '<no-credential>')
      .digest('base64url')
  );
}

/**
 * Resolve the effective credential scope through the same request-context /
 * environment precedence the Attio client uses, then reduce it to a keyed
 * fingerprint. Raw credentials are never returned, encoded, or logged.
 */
export function credentialScopeFingerprint(): string {
  const runtime = resolveCursorRuntime();
  if (runtime.mode === 'shared') {
    const activeKey = runtime.keyring.keys.get(runtime.keyring.activeKeyId);
    if (!activeKey) {
      throw new CursorKeyringConfigError(
        'Cursor keyring activeKeyId is missing from keys'
      );
    }
    return fingerprintCredentialWithKey(activeKey.fingerprint);
  }
  const { fingerprint } = ensureEphemeralCursorKeys();
  return fingerprintCredentialWithKey(fingerprint);
}

export interface CursorScope {
  /** Canonical operation name the token was issued for. */
  operation: string;
  /** Resource type the token was issued for. */
  resource: string;
  /** Effective query shape (filters, sorts, query text, projections). */
  query?: unknown;
}

function scopeFingerprintWithKey(
  scope: CursorScope,
  fingerprintKey: Buffer,
  deployment?: string
): string {
  return createHmac('sha256', fingerprintKey)
    .update(
      stableStringify({
        ...(deployment !== undefined ? { deployment } : {}),
        operation: scope.operation,
        resource: scope.resource,
        query: scope.query ?? null,
        tenant: fingerprintCredentialWithKey(fingerprintKey),
      })
    )
    .digest('base64url');
}

export interface IssuedCollectionCursor {
  /** Opaque next-page token; interpret null together with pagination metadata. */
  next_cursor: string | null;
  /** Machine-readable truncation disclosure for this page. */
  pagination: CollectionPaginationMetadata;
}

export interface CollectionPaginationMetadata {
  /** Whether this collection supports safe continuation at all. */
  supported: boolean;
  /** Results were withheld or upstream completeness could not be established. */
  truncated: boolean;
}

/** Metadata for collections that cannot continue (finite or ranked). */
export function boundedPaginationMetadata(
  truncated: boolean
): CollectionPaginationMetadata {
  return { supported: false, truncated };
}

/** Metadata for collections that support safe continuation. */
export function supportedPaginationMetadata(): CollectionPaginationMetadata {
  return { supported: true, truncated: false };
}

/**
 * Seal the next-page evidence for an offset-backed collection. `hasMore` must
 * come from lookahead items or reliable upstream continuation evidence; a full
 * page alone never proves more results exist.
 */
export function issueNextCursor(input: {
  scope: CursorScope;
  pageSize: number;
  offset: number;
  hasMore: boolean;
  /** Native upstream continuation to preserve sealed inside the token. */
  upstreamCursor?: string | null;
}): IssuedCollectionCursor {
  const runtime = resolveCursorRuntime();
  if (!input.hasMore) {
    return {
      next_cursor: null,
      pagination: supportedPaginationMetadata(),
    };
  }
  if (runtime.mode === 'shared') {
    const activeKey = runtime.keyring.keys.get(runtime.keyring.activeKeyId);
    if (!activeKey) {
      throw new CursorKeyringConfigError(
        'Cursor keyring activeKeyId is missing from keys'
      );
    }
    const token = sealSharedPayload(
      {
        v: CURSOR_VERSION_SHARED,
        offset: input.offset,
        limit: input.pageSize,
        scope: scopeFingerprintWithKey(
          input.scope,
          activeKey.fingerprint,
          runtime.keyring.deployment
        ),
        ...(input.upstreamCursor ? { up: input.upstreamCursor } : {}),
        exp: Date.now() + CURSOR_TTL_MS,
      },
      runtime.keyring,
      activeKey
    );
    return { next_cursor: token, pagination: supportedPaginationMetadata() };
  }
  const { fingerprint } = ensureEphemeralCursorKeys();
  const token = sealEphemeralPayload({
    v: CURSOR_VERSION_EPHEMERAL,
    offset: input.offset,
    limit: input.pageSize,
    scope: scopeFingerprintWithKey(input.scope, fingerprint),
    ...(input.upstreamCursor ? { up: input.upstreamCursor } : {}),
    exp: Date.now() + CURSOR_TTL_MS,
  });
  return { next_cursor: token, pagination: supportedPaginationMetadata() };
}

export interface ResolvedCollectionCursor {
  offset: number;
  pageSize: number;
  /** Native upstream continuation preserved from the issuing page. */
  upstreamCursor?: string;
}

/**
 * Verify a client-supplied cursor against the caller's current scope before
 * any Attio request. Tampering, changed query or scope, stale versions,
 * unknown/retired key IDs, and expiry all fail here with INVALID_CURSOR and
 * without touching the API.
 */
export function resolveCollectionCursor(
  cursor: string,
  scope: CursorScope
): ResolvedCollectionCursor {
  const runtime = resolveCursorRuntime();
  if (typeof cursor !== 'string' || cursor.length === 0) {
    throw new InvalidCursorError('Continuation cursor is empty');
  }
  if (cursor.length > MAX_CURSOR_LENGTH) {
    throw new InvalidCursorError('Continuation cursor is overlong');
  }
  const now = Date.now();
  let payload: CursorPayload;
  let fingerprintKey: Buffer;
  let deployment: string | undefined;

  if (runtime.mode === 'shared') {
    const opened = openSharedToken(cursor, runtime.keyring, now);
    payload = opened.payload;
    fingerprintKey = opened.key.fingerprint;
    deployment = runtime.keyring.deployment;
  } else {
    payload = openEphemeralToken(cursor);
    fingerprintKey = ensureEphemeralCursorKeys().fingerprint;
  }

  if (payload.exp <= now) {
    throw new InvalidCursorError('Continuation cursor has expired');
  }
  if (payload.exp > now + CURSOR_TTL_MS + CURSOR_CLOCK_SKEW_MS) {
    throw new InvalidCursorError('Continuation cursor expiry is out of bounds');
  }
  let expected: string;
  try {
    expected = scopeFingerprintWithKey(scope, fingerprintKey, deployment);
  } catch {
    throw new InvalidCursorError('Continuation scope could not be resolved');
  }
  const provided = Buffer.from(payload.scope);
  const candidate = Buffer.from(expected);
  if (
    provided.length !== candidate.length ||
    !timingSafeEqual(provided, candidate)
  ) {
    throw new InvalidCursorError(
      'Continuation cursor does not match this request, scope, or tenant'
    );
  }
  if (!Number.isInteger(payload.offset) || payload.offset < 0) {
    throw new InvalidCursorError('Continuation cursor offset is invalid');
  }
  return {
    offset: payload.offset,
    pageSize: payload.limit,
    ...(payload.up ? { upstreamCursor: payload.up } : {}),
  };
}

/**
 * Split a lookahead page into the returned page and continuation evidence.
 * The extra lookahead item is the sentinel proving more results exist; it is
 * refetched by the next page and never dropped from the dataset.
 */
export function splitLookaheadPage<T>(
  items: T[],
  pageSize: number
): { page: T[]; hasMore: boolean } {
  if (!Array.isArray(items)) {
    throw new InvalidCursorError('Collection page was not an array');
  }
  if (items.length > pageSize) {
    return { page: items.slice(0, pageSize), hasMore: true };
  }
  return { page: items, hasMore: false };
}

/**
 * Reject cursor + explicit offset combinations before any API work. Legacy
 * offset calls without a cursor remain accepted during migration.
 */
export function rejectCursorWithOffset(params: {
  cursor?: unknown;
  offset?: unknown;
}): void {
  const hasCursor =
    typeof params.cursor === 'string' && params.cursor.length > 0;
  const hasOffset = typeof params.offset === 'number';
  if (hasCursor && hasOffset) {
    throw Object.assign(
      new Error(
        'Provide either cursor or offset, not both; cursors advance their own position'
      ),
      { code: 'VALIDATION_ERROR', status: 400 }
    );
  }
}
