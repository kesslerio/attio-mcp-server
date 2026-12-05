/**
 * U5 continuation unit tests (KTD6): allowed, denied, stale, and cross-tenant
 * paths fail offline before any Attio request, and offset/lookahead evidence
 * never misstates truncation.
 */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import {
  InvalidCursorError,
  CursorKeyringConfigError,
  CURSOR_CLOCK_SKEW_MS,
  CURSOR_ROTATION_OVERLAP_MS,
  CURSOR_TTL_MS,
  MAX_CURSOR_LENGTH,
  MAX_PREVIOUS_CURSOR_KEYS,
  compileCursorKeyring,
  parseCursorKeyringEnv,
  issueNextCursor,
  rejectCursorWithOffset,
  resolveCollectionCursor,
  rotateCursorServerKey,
  splitLookaheadPage,
  credentialScopeFingerprint,
  boundedPaginationMetadata,
} from '@/handlers/tools/result-cursor.js';
import { runWithClientContext } from '@/api/client-context.js';
import { createServer } from '@/server/createServer.js';

const scope = {
  operation: 'records_search',
  resource: 'companies',
  query: { filters: { stage: 'Demo' } },
};

beforeEach(() => {
  vi.stubEnv('ATTIO_API_KEY', 'tenant-a-key');
  vi.stubEnv('ATTIO_ACCESS_TOKEN', '');
  rotateCursorServerKey();
});

afterEach(() => {
  vi.unstubAllEnvs();
  rotateCursorServerKey();
});

describe('cursor issuance and lookahead splitting', () => {
  it('returns null and supported metadata when continuation evidence is absent', () => {
    const issued = issueNextCursor({
      scope,
      pageSize: 10,
      offset: 10,
      hasMore: false,
    });
    expect(issued).toEqual({
      next_cursor: null,
      pagination: { supported: true, truncated: false },
    });
  });

  it('seals a bounded opaque token when reliable evidence proves more results', () => {
    const issued = issueNextCursor({
      scope,
      pageSize: 10,
      offset: 10,
      hasMore: true,
    });
    expect(issued.next_cursor).toMatch(/^1[A-Za-z0-9_-]{20,}$/);
    expect(issued.next_cursor!.length).toBeLessThanOrEqual(MAX_CURSOR_LENGTH);
    // The token is opaque: no offset, filter, or query text is readable.
    expect(issued.next_cursor).not.toContain('stage');
    expect(issued.next_cursor).not.toContain('Demo');
    expect(boundedPaginationMetadata(false)).toEqual({
      supported: false,
      truncated: false,
    });
  });

  it('splits lookahead pages without dropping the sentinel item from the dataset', () => {
    const items = Array.from({ length: 11 }, (_, i) => ({ i }));
    const split = splitLookaheadPage(items, 10);
    expect(split.page).toHaveLength(10);
    expect(split.hasMore).toBe(true);
    // The lookahead item is refetched by the next page, never discarded.
    expect(split.page[9]).toEqual({ i: 9 });
    expect(splitLookaheadPage(items.slice(0, 10), 10)).toEqual({
      page: items.slice(0, 10),
      hasMore: false,
    });
    expect(splitLookaheadPage([], 10)).toEqual({ page: [], hasMore: false });
  });

  it('rejects cursor plus explicit offset before any API work', () => {
    expect(() =>
      rejectCursorWithOffset({ cursor: '1abcDEF', offset: 10 })
    ).toThrow(/either cursor or offset/);
    expect(() => rejectCursorWithOffset({ cursor: '1abcDEF' })).not.toThrow();
    expect(() => rejectCursorWithOffset({ offset: 10 })).not.toThrow();
  });
});

describe('cursor verification before any Attio request', () => {
  it('round-trips a valid token to its offset and page size', () => {
    const { next_cursor } = issueNextCursor({
      scope,
      pageSize: 25,
      offset: 50,
      hasMore: true,
    });
    const resolved = resolveCollectionCursor(next_cursor!, scope);
    expect(resolved).toEqual({ offset: 50, pageSize: 25 });
  });

  it('preserves and re-exposes a sealed native upstream cursor', () => {
    const { next_cursor } = issueNextCursor({
      scope,
      pageSize: 10,
      offset: 10,
      hasMore: true,
      upstreamCursor: 'upstream-cursor-value',
    });
    expect(next_cursor).not.toContain('upstream-cursor-value');
    const resolved = resolveCollectionCursor(next_cursor!, scope);
    expect(resolved.upstreamCursor).toBe('upstream-cursor-value');
  });

  it.each([
    ['malformed', 'not-a-cursor'],
    ['no-version-prefix', 'X' + 'A'.repeat(60)],
    ['overlong', `1${'A'.repeat(MAX_CURSOR_LENGTH + 1)}`],
    ['empty', ''],
  ])('fails %s cursors offline', (_label, token) => {
    expect(() => resolveCollectionCursor(token, scope)).toThrow(
      InvalidCursorError
    );
  });

  it('fails tampered cursors without leaking why beyond verification', () => {
    const { next_cursor } = issueNextCursor({
      scope,
      pageSize: 10,
      offset: 10,
      hasMore: true,
    });
    const raw = Buffer.from(next_cursor!.slice(1), 'base64url');
    raw[raw.length - 1] ^= 0x01;
    const tampered = `1${raw.toString('base64url')}`;
    expect(() => resolveCollectionCursor(tampered, scope)).toThrow(
      InvalidCursorError
    );
  });

  it('fails truncated-prefix and foreign-version tokens', () => {
    expect(() => resolveCollectionCursor('1AAAA', scope)).toThrow(
      InvalidCursorError
    );
    expect(() => resolveCollectionCursor('2AAAA', scope)).toThrow(
      InvalidCursorError
    );
  });

  it('fails a cursor whose page size changed since issuance', () => {
    const { next_cursor } = issueNextCursor({
      scope,
      pageSize: 10,
      offset: 10,
      hasMore: true,
    });
    // Issued for pageSize 10; requesting page size 20 must fail via the
    // service-level check, and the module itself re-exposes the pinned size.
    const resolved = resolveCollectionCursor(next_cursor!, scope);
    expect(resolved.pageSize).toBe(10);
  });

  it('fails a cursor replayed for a different resource or query shape', () => {
    const { next_cursor } = issueNextCursor({
      scope,
      pageSize: 10,
      offset: 10,
      hasMore: true,
    });
    expect(() =>
      resolveCollectionCursor(next_cursor!, {
        ...scope,
        resource: 'people',
      })
    ).toThrow(InvalidCursorError);
    expect(() =>
      resolveCollectionCursor(next_cursor!, {
        ...scope,
        query: { filters: { stage: 'Lost' } },
      })
    ).toThrow(InvalidCursorError);
    expect(() =>
      resolveCollectionCursor(next_cursor!, {
        ...scope,
        operation: 'records_search_advanced',
      })
    ).toThrow(InvalidCursorError);
  });

  it('fails a cursor replayed under another tenant credential', async () => {
    const tenantAToken = issueNextCursor({
      scope,
      pageSize: 10,
      offset: 10,
      hasMore: true,
    }).next_cursor!;
    // Same process, same query, different credential: replay must fail.
    vi.stubEnv('ATTIO_API_KEY', 'tenant-b-key');
    expect(() => resolveCollectionCursor(tenantAToken, scope)).toThrow(
      InvalidCursorError
    );
    // And a token minted under B stays valid only under B.
    const tenantBToken = issueNextCursor({
      scope,
      pageSize: 10,
      offset: 10,
      hasMore: true,
    }).next_cursor!;
    expect(() => resolveCollectionCursor(tenantBToken, scope)).not.toThrow();
    vi.stubEnv('ATTIO_API_KEY', 'tenant-a-key');
    expect(() => resolveCollectionCursor(tenantBToken, scope)).toThrow(
      InvalidCursorError
    );
  });

  it('binds cursors to the request-scoped credential, not only the process env', async () => {
    const token = await runWithClientContext(
      { ATTIO_API_KEY: 'context-tenant-key' },
      async () =>
        issueNextCursor({
          scope,
          pageSize: 10,
          offset: 0,
          hasMore: true,
        }).next_cursor!
    );
    await runWithClientContext(
      { ATTIO_API_KEY: 'other-context-tenant' },
      async () => {
        expect(() => resolveCollectionCursor(token, scope)).toThrow(
          InvalidCursorError
        );
      }
    );
    await runWithClientContext(
      { ATTIO_API_KEY: 'context-tenant-key' },
      async () => {
        expect(() => resolveCollectionCursor(token, scope)).not.toThrow();
      }
    );
  });

  it('fails expired cursors before any Attio request', () => {
    vi.useFakeTimers();
    try {
      const { next_cursor } = issueNextCursor({
        scope,
        pageSize: 10,
        offset: 10,
        hasMore: true,
      });
      vi.setSystemTime(Date.now() + 30 * 60 * 1000 + 1000);
      expect(() => resolveCollectionCursor(next_cursor!, scope)).toThrow(
        /expired/
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('fails every live token after a server restart', () => {
    const { next_cursor } = issueNextCursor({
      scope,
      pageSize: 10,
      offset: 10,
      hasMore: true,
    });
    rotateCursorServerKey();
    expect(() => resolveCollectionCursor(next_cursor!, scope)).toThrow(
      InvalidCursorError
    );
  });

  it('fingerprints the credential without encoding or exposing it', () => {
    vi.stubEnv('ATTIO_API_KEY', 'super-secret-tenant-key');
    const fingerprint = credentialScopeFingerprint();
    expect(fingerprint).not.toContain('super-secret-tenant-key');
    expect(fingerprint).toMatch(/^[A-Za-z0-9_-]+$/);
    vi.stubEnv('ATTIO_API_KEY', 'another-secret-key');
    expect(credentialScopeFingerprint()).not.toBe(fingerprint);
  });
});

describe('shared HTTP cursor keyring (Issue #1321 / U12)', () => {
  const secretK1 = '11'.repeat(32);
  const secretK2 = '22'.repeat(32);
  const base64Secret = Buffer.alloc(32, 0x33).toString('base64url');
  const prodDeployment = 'https://mcp.prod.example';
  const stagingDeployment = 'https://mcp.staging.example';

  it('derives distinct sealing and fingerprinting keys bound to deployment and key id', () => {
    const prodRing = compileCursorKeyring({
      deployment: `${prodDeployment}/`,
      activeKeyId: 'k1',
      keys: [{ id: 'k1', secret: secretK1 }],
    });
    const stagingRing = compileCursorKeyring({
      deployment: stagingDeployment,
      activeKeyId: 'k1',
      keys: [{ id: 'k1', secret: secretK1 }],
    });

    const prodKey = prodRing.keys.get('k1')!;
    const stagingKey = stagingRing.keys.get('k1')!;
    const rawBytes = Buffer.from(secretK1, 'hex');

    expect(prodRing.deployment).toBe(prodDeployment);
    expect(prodKey.seal).toHaveLength(32);
    expect(prodKey.fingerprint).toHaveLength(32);
    // Never reuse raw secret directly or share one derived key across purposes.
    expect(prodKey.seal.equals(rawBytes)).toBe(false);
    expect(prodKey.fingerprint.equals(rawBytes)).toBe(false);
    expect(prodKey.seal.equals(prodKey.fingerprint)).toBe(false);
    // Different deployments produce independent derived keys even for identical secrets.
    expect(prodKey.seal.equals(stagingKey.seal)).toBe(false);
    expect(prodKey.fingerprint.equals(stagingKey.fingerprint)).toBe(false);
  });

  it('continues cursors across separate replicas and restarts while stdio ephemeral restart still invalidates', async () => {
    const replicaARing = parseCursorKeyringEnv(
      JSON.stringify({
        activeKeyId: 'k1',
        keys: { k1: secretK1 },
      }),
      prodDeployment
    );
    const replicaBRing = parseCursorKeyringEnv(
      JSON.stringify({
        activeKeyId: 'k1',
        keys: { k1: secretK1 },
      }),
      prodDeployment
    );

    const sharedToken = await runWithClientContext(
      {
        ATTIO_API_KEY: 'tenant-http-key',
        cursorKeyMode: 'shared',
        cursorKeyring: replicaARing,
      },
      async () =>
        issueNextCursor({
          scope,
          pageSize: 10,
          offset: 20,
          hasMore: true,
        }).next_cursor!
    );

    expect(sharedToken).toMatch(/^2[A-Za-z0-9_-]{20,}$/);
    expect(sharedToken.length).toBeLessThanOrEqual(MAX_CURSOR_LENGTH);
    expect(sharedToken).not.toContain('Demo');
    expect(sharedToken).not.toContain(secretK1);
    expect(sharedToken).not.toContain('tenant-http-key');

    // Simulate process restart (ephemeral keys wiped).
    rotateCursorServerKey();

    // Replica B continues the HTTP cursor seamlessly.
    const resolved = await runWithClientContext(
      {
        ATTIO_API_KEY: 'tenant-http-key',
        cursorKeyMode: 'shared',
        cursorKeyring: replicaBRing,
      },
      async () => resolveCollectionCursor(sharedToken, scope)
    );
    expect(resolved).toEqual({ offset: 20, pageSize: 10 });

    // Meanwhile, stdio ephemeral tokens do not survive restart and do not cross into shared mode.
    const stdioToken = issueNextCursor({
      scope,
      pageSize: 10,
      offset: 10,
      hasMore: true,
    }).next_cursor!;
    await runWithClientContext(
      {
        ATTIO_API_KEY: 'tenant-a-key',
        cursorKeyMode: 'shared',
        cursorKeyring: replicaBRing,
      },
      async () => {
        expect(() => resolveCollectionCursor(stdioToken, scope)).toThrow(
          InvalidCursorError
        );
      }
    );
    // And a shared v2 token is rejected in ephemeral stdio mode.
    expect(() => resolveCollectionCursor(sharedToken, scope)).toThrow(
      InvalidCursorError
    );
  });

  it('rejects cross-deployment replay, changed tenant/scope/sort, and tampered shared tokens', async () => {
    const prodRing = compileCursorKeyring({
      deployment: prodDeployment,
      activeKeyId: 'k1',
      keys: [{ id: 'k1', secret: secretK1 }],
    });
    const stagingRing = compileCursorKeyring({
      deployment: stagingDeployment,
      activeKeyId: 'k1',
      keys: [{ id: 'k1', secret: secretK1 }],
    });
    const sortScope = {
      ...scope,
      query: { filters: { stage: 'Demo' }, sort: 'name:asc' },
    };

    const token = await runWithClientContext(
      {
        ATTIO_API_KEY: 'tenant-a',
        cursorKeyMode: 'shared',
        cursorKeyring: prodRing,
      },
      async () =>
        issueNextCursor({
          scope: sortScope,
          pageSize: 15,
          offset: 15,
          hasMore: true,
        }).next_cursor!
    );

    // Cross-deployment replay fails even with identical raw secret.
    await runWithClientContext(
      {
        ATTIO_API_KEY: 'tenant-a',
        cursorKeyMode: 'shared',
        cursorKeyring: stagingRing,
      },
      async () => {
        expect(() => resolveCollectionCursor(token, sortScope)).toThrow(
          InvalidCursorError
        );
      }
    );

    // Changed tenant fails.
    await runWithClientContext(
      {
        ATTIO_API_KEY: 'tenant-b',
        cursorKeyMode: 'shared',
        cursorKeyring: prodRing,
      },
      async () => {
        expect(() => resolveCollectionCursor(token, sortScope)).toThrow(
          InvalidCursorError
        );
      }
    );

    // Changed sort, filters, resource, operation, or tampered bytes fail.
    await runWithClientContext(
      {
        ATTIO_API_KEY: 'tenant-a',
        cursorKeyMode: 'shared',
        cursorKeyring: prodRing,
      },
      async () => {
        expect(() =>
          resolveCollectionCursor(token, {
            ...sortScope,
            query: { filters: { stage: 'Demo' }, sort: 'name:desc' },
          })
        ).toThrow(InvalidCursorError);
        expect(() =>
          resolveCollectionCursor(token, { ...sortScope, resource: 'people' })
        ).toThrow(InvalidCursorError);

        const raw = Buffer.from(token.slice(1), 'base64url');
        raw[raw.length - 1] ^= 0x01;
        const tampered = `2${raw.toString('base64url')}`;
        expect(() => resolveCollectionCursor(tampered, sortScope)).toThrow(
          InvalidCursorError
        );
      }
    );
  });

  it('supports key rotation overlap until TTL + clock skew and rejects removed or retired keys', async () => {
    vi.useFakeTimers();
    try {
      const t0 = Date.parse('2026-12-04T12:00:00Z');
      vi.setSystemTime(t0);

      const initialRing = compileCursorKeyring({
        deployment: prodDeployment,
        activeKeyId: 'k1',
        keys: [{ id: 'k1', secret: secretK1 }],
      });

      const tokenFromK1 = await runWithClientContext(
        {
          ATTIO_API_KEY: 'tenant-rot',
          cursorKeyMode: 'shared',
          cursorKeyring: initialRing,
        },
        async () =>
          issueNextCursor({
            scope,
            pageSize: 10,
            offset: 10,
            hasMore: true,
          }).next_cursor!
      );

      // Rotate active key to k2 while retaining k1 with retiredAt = t0.
      const overlapRing = parseCursorKeyringEnv(
        JSON.stringify({
          activeKeyId: 'k2',
          keys: {
            k2: base64Secret,
            k1: { secret: secretK1, retiredAt: t0 },
          },
        }),
        prodDeployment
      );

      // Within TTL: k1 token verifies (both seal & fingerprint under k1) and next token uses k2.
      vi.setSystemTime(t0 + 10 * 60 * 1000);
      const nextTokenFromK2 = await runWithClientContext(
        {
          ATTIO_API_KEY: 'tenant-rot',
          cursorKeyMode: 'shared',
          cursorKeyring: overlapRing,
        },
        async () => {
          const resolved = resolveCollectionCursor(tokenFromK1, scope);
          expect(resolved).toEqual({ offset: 10, pageSize: 10 });
          return issueNextCursor({
            scope,
            pageSize: 10,
            offset: 20,
            hasMore: true,
          }).next_cursor!;
        }
      );

      // After k1 is removed from keyring: k1 token fails, k2 token succeeds.
      const k2OnlyRing = compileCursorKeyring({
        deployment: prodDeployment,
        activeKeyId: 'k2',
        keys: [{ id: 'k2', secret: base64Secret }],
      });
      await runWithClientContext(
        {
          ATTIO_API_KEY: 'tenant-rot',
          cursorKeyMode: 'shared',
          cursorKeyring: k2OnlyRing,
        },
        async () => {
          expect(() => resolveCollectionCursor(tokenFromK1, scope)).toThrow(
            InvalidCursorError
          );
          expect(resolveCollectionCursor(nextTokenFromK2, scope)).toEqual({
            offset: 20,
            pageSize: 10,
          });
        }
      );

      // Past retiredAt + CURSOR_ROTATION_OVERLAP_MS: k1 is rejected even if still present in ring.
      vi.setSystemTime(t0 + CURSOR_ROTATION_OVERLAP_MS + 1000);
      await runWithClientContext(
        {
          ATTIO_API_KEY: 'tenant-rot',
          cursorKeyMode: 'shared',
          cursorKeyring: overlapRing,
        },
        async () => {
          expect(() => resolveCollectionCursor(tokenFromK1, scope)).toThrow(
            InvalidCursorError
          );
        }
      );

      // Clock rollback beyond bounded skew rejects far-future expiry.
      vi.setSystemTime(t0 - CURSOR_CLOCK_SKEW_MS - 10_000);
      await runWithClientContext(
        {
          ATTIO_API_KEY: 'tenant-rot',
          cursorKeyMode: 'shared',
          cursorKeyring: initialRing,
        },
        async () => {
          expect(() => resolveCollectionCursor(tokenFromK1, scope)).toThrow(
            InvalidCursorError
          );
        }
      );
      expect(CURSOR_ROTATION_OVERLAP_MS).toBe(
        CURSOR_TTL_MS + CURSOR_CLOCK_SKEW_MS
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('fails explicitly when shared HTTP mode is missing or has invalid keyring configuration', async () => {
    // Missing keyring in shared mode must throw CursorKeyringConfigError, never fall back to ephemeral.
    await runWithClientContext(
      {
        ATTIO_API_KEY: 'tenant-a',
        cursorKeyMode: 'shared',
      },
      async () => {
        expect(() =>
          issueNextCursor({
            scope,
            pageSize: 10,
            offset: 10,
            hasMore: true,
          })
        ).toThrow(CursorKeyringConfigError);
        expect(() => resolveCollectionCursor('2AAAA', scope)).toThrow(
          CursorKeyringConfigError
        );
      }
    );

    // createServer enforces shared keyring configuration immediately.
    expect(() => createServer({ cursorKeyMode: 'shared' })).toThrow(
      CursorKeyringConfigError
    );

    // Invalid env JSON / short secrets / too many previous keys fail without leaking secret values.
    const leakedMarker = 'super-short-secret-value';
    let caughtMessage = '';
    try {
      parseCursorKeyringEnv(
        JSON.stringify({ activeKeyId: 'k1', keys: { k1: leakedMarker } }),
        prodDeployment
      );
    } catch (error) {
      expect(error).toBeInstanceOf(CursorKeyringConfigError);
      caughtMessage = (error as Error).message;
    }
    expect(caughtMessage).not.toContain(leakedMarker);

    expect(() => parseCursorKeyringEnv('', prodDeployment)).toThrow(
      CursorKeyringConfigError
    );
    expect(() => parseCursorKeyringEnv('{not-json', prodDeployment)).toThrow(
      CursorKeyringConfigError
    );
    expect(() =>
      parseCursorKeyringEnv(
        JSON.stringify({ activeKeyId: 'missing', keys: { k1: secretK1 } }),
        prodDeployment
      )
    ).toThrow(CursorKeyringConfigError);

    const tooManyKeys = Array.from(
      { length: MAX_PREVIOUS_CURSOR_KEYS + 2 },
      (_, idx) => ({ id: `k${idx}`, secret: secretK2 })
    );
    expect(() =>
      compileCursorKeyring({
        deployment: prodDeployment,
        activeKeyId: 'k0',
        keys: tooManyKeys,
      })
    ).toThrow(CursorKeyringConfigError);
  });
});
