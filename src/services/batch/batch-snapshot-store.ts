import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import { getClientContext } from '@/api/client-context.js';
import type { UniversalResourceType } from '@/handlers/tool-configs/universal/types.js';

export const DEFAULT_SNAPSHOT_TTL_MS = 60 * 60 * 1000; // 1 hour
const MAX_STORED_SNAPSHOTS = 100;
const SNAPSHOT_VERSION_PREFIX = 'bs1';

export interface BatchSnapshotEntry {
  record_id: string;
  targeted_fields: string[];
  previous_values: Record<string, unknown>;
}

export interface BatchSnapshotPayload {
  resource_type: UniversalResourceType;
  entries: BatchSnapshotEntry[];
  created_at: string;
}

interface EncryptedSnapshotRecord {
  id: string;
  expires_at_ms: number;
  principal_hash: string;
  nonce: Buffer;
  auth_tag: Buffer;
  ciphertext: Buffer;
}

export class BatchSnapshotError extends Error {
  constructor(
    readonly code: 'INVALID_SNAPSHOT' | 'EXPIRED_SNAPSHOT' | 'TENANT_MISMATCH',
    message: string
  ) {
    super(message);
    this.name = 'BatchSnapshotError';
  }
}

let ephemeralProcessSecret: Buffer = randomBytes(32);

function getMasterKeyMaterial(): Buffer {
  const keyringRaw = process.env.CURSOR_KEYRING?.trim();
  if (keyringRaw) {
    try {
      const parsed = JSON.parse(keyringRaw) as {
        activeKeyId?: string;
        keys?: Record<string, string | { secret?: string }>;
      };
      const activeId = parsed.activeKeyId;
      const entry = activeId ? parsed.keys?.[activeId] : undefined;
      const secret = typeof entry === 'string' ? entry : entry?.secret;
      if (secret && secret.length >= 16) {
        return Buffer.from(secret, 'utf8');
      }
    } catch {
      // Fall back to ephemeral process-local secret when keyring JSON is absent/unparseable.
    }
  }
  return ephemeralProcessSecret;
}

function deriveKeys(): { encKey: Buffer; macKey: Buffer } {
  const ikm = getMasterKeyMaterial();
  const encKey = Buffer.from(
    hkdfSync(
      'sha256',
      ikm,
      Buffer.from('attio-batch-snapshot-v1'),
      Buffer.from('enc'),
      32
    )
  );
  const macKey = Buffer.from(
    hkdfSync(
      'sha256',
      ikm,
      Buffer.from('attio-batch-snapshot-v1'),
      Buffer.from('mac'),
      32
    )
  );
  return { encKey, macKey };
}

/**
 * Computes a keyed, non-reversible fingerprint of the active requesting
 * principal using HMAC-SHA256 with the derived MAC key so snapshots are
 * strictly tenant-bound.
 */
export function resolveCurrentPrincipalHash(macKey?: Buffer): string {
  const key = macKey ?? deriveKeys().macKey;
  const ctx = getClientContext();
  const rawCredential =
    (typeof ctx?.apiKey === 'string' && ctx.apiKey) ||
    (typeof ctx?.accessToken === 'string' && ctx.accessToken) ||
    (typeof ctx?.token === 'string' && ctx.token) ||
    process.env.ATTIO_ACCESS_TOKEN ||
    process.env.ATTIO_API_KEY ||
    'anonymous-local-principal';
  return (
    createHmac('sha256', key)
      // codeql[js/insufficient-password-hash] Keyed HMAC-SHA256 tenant scope fingerprint for snapshot ownership, not password storage; raw credentials are never stored or logged.
      .update(`principal:${rawCredential}`, 'utf8')
      .digest('hex')
  );
}

function signSnapshotId(id: string, macKey: Buffer): string {
  const sig = createHmac('sha256', macKey)
    .update(`${SNAPSHOT_VERSION_PREFIX}.${id}`, 'utf8')
    .digest('base64url');
  return `${SNAPSHOT_VERSION_PREFIX}.${id}.${sig}`;
}

function verifySnapshotId(token: string, macKey: Buffer): string {
  const parts = token.trim().split('.');
  if (parts.length !== 3 || parts[0] !== SNAPSHOT_VERSION_PREFIX) {
    throw new BatchSnapshotError(
      'INVALID_SNAPSHOT',
      'Invalid snapshot_id format.'
    );
  }
  const [, id, providedSig] = parts;
  if (!id || !providedSig) {
    throw new BatchSnapshotError(
      'INVALID_SNAPSHOT',
      'Invalid snapshot_id format.'
    );
  }
  const expectedSig = createHmac('sha256', macKey)
    .update(`${SNAPSHOT_VERSION_PREFIX}.${id}`, 'utf8')
    .digest('base64url');
  const a = Buffer.from(providedSig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw new BatchSnapshotError(
      'INVALID_SNAPSHOT',
      'Tampered or invalid snapshot_id.'
    );
  }
  return id;
}

const snapshotStore = new Map<string, EncryptedSnapshotRecord>();

function purgeExpired(nowMs: number): void {
  for (const [key, entry] of snapshotStore.entries()) {
    if (entry.expires_at_ms <= nowMs) {
      snapshotStore.delete(key);
    }
  }
}

export function createBatchSnapshot(
  payload: Omit<BatchSnapshotPayload, 'created_at'>,
  options?: { ttlMs?: number; nowMs?: number }
): { snapshot_id: string; expires_at: string } {
  const nowMs = options?.nowMs ?? Date.now();
  const ttlMs = options?.ttlMs ?? DEFAULT_SNAPSHOT_TTL_MS;
  purgeExpired(nowMs);

  const id = randomBytes(16).toString('hex');
  const expiresAtMs = nowMs + ttlMs;
  const { encKey, macKey } = deriveKeys();
  const principalHash = resolveCurrentPrincipalHash(macKey);

  const fullPayload: BatchSnapshotPayload = {
    ...payload,
    created_at: new Date(nowMs).toISOString(),
  };

  const nonce = randomBytes(12);
  const aad = Buffer.from(`${principalHash}:${id}:${expiresAtMs}`, 'utf8');
  const cipher = createCipheriv('aes-256-gcm', encKey, nonce);
  cipher.setAAD(aad);
  const plaintext = Buffer.from(JSON.stringify(fullPayload), 'utf8');
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();

  if (snapshotStore.size >= MAX_STORED_SNAPSHOTS) {
    const oldestKey = snapshotStore.keys().next().value;
    if (oldestKey) snapshotStore.delete(oldestKey);
  }

  snapshotStore.set(id, {
    id,
    expires_at_ms: expiresAtMs,
    principal_hash: principalHash,
    nonce,
    auth_tag: authTag,
    ciphertext,
  });

  return {
    snapshot_id: signSnapshotId(id, macKey),
    expires_at: new Date(expiresAtMs).toISOString(),
  };
}

export function readBatchSnapshot(
  snapshotId: string,
  options?: { nowMs?: number }
): { payload: BatchSnapshotPayload; expires_at: string } {
  const nowMs = options?.nowMs ?? Date.now();
  const { encKey, macKey } = deriveKeys();
  const id = verifySnapshotId(snapshotId, macKey);

  const stored = snapshotStore.get(id);
  if (!stored) {
    throw new BatchSnapshotError(
      'INVALID_SNAPSHOT',
      'Snapshot not found or already expired.'
    );
  }

  if (stored.expires_at_ms <= nowMs) {
    snapshotStore.delete(id);
    throw new BatchSnapshotError(
      'EXPIRED_SNAPSHOT',
      'Snapshot has expired and can no longer be restored.'
    );
  }

  const currentPrincipal = resolveCurrentPrincipalHash(macKey);
  const a = Buffer.from(stored.principal_hash, 'utf8');
  const b = Buffer.from(currentPrincipal, 'utf8');
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw new BatchSnapshotError(
      'TENANT_MISMATCH',
      'Snapshot does not belong to the active workspace credential.'
    );
  }

  try {
    const aad = Buffer.from(
      `${currentPrincipal}:${stored.id}:${stored.expires_at_ms}`,
      'utf8'
    );
    const decipher = createDecipheriv('aes-256-gcm', encKey, stored.nonce);
    decipher.setAAD(aad);
    decipher.setAuthTag(stored.auth_tag);
    const decrypted = Buffer.concat([
      decipher.update(stored.ciphertext),
      decipher.final(),
    ]);
    const payload = JSON.parse(
      decrypted.toString('utf8')
    ) as BatchSnapshotPayload;
    return {
      payload,
      expires_at: new Date(stored.expires_at_ms).toISOString(),
    };
  } catch {
    throw new BatchSnapshotError(
      'INVALID_SNAPSHOT',
      'Snapshot decryption failed.'
    );
  }
}

export function clearAllBatchSnapshots(): void {
  snapshotStore.clear();
}

export function getBatchSnapshotCount(): number {
  return snapshotStore.size;
}
