/**
 * Per-tenant rate limiting, concurrency caps, and body-size guardrails
 * for optional hosted multi-tenant Cloudflare Worker deployments (#1387).
 *
 * Isolation guarantees:
 * - Keys are SHA-256 hashes of the tenant credential (never raw tokens).
 * - A noisy tenant exhausting its rate or concurrency budget receives HTTP 429
 *   before MCP dispatch without delaying or consuming budget for other tenants.
 * - Self-hosted deployments (`DEPLOYMENT_MODE` omitted or `"self-hosted"`)
 *   keep limits disabled by default unless explicitly configured.
 */

import type { Env } from './env.js';

export type DeploymentMode = 'self-hosted' | 'multi-tenant';

export interface MultiTenantConfig {
  deploymentMode: DeploymentMode;
  rateLimitMaxRequests: number;
  rateLimitWindowSeconds: number;
  maxConcurrentRequests: number;
  maxRequestBodyBytes: number;
}

export interface QuotaAcquireAllowed {
  allowed: true;
  limit: number;
  remaining: number;
  resetAtSeconds: number;
  release: () => void;
}

export interface QuotaAcquireDenied {
  allowed: false;
  reason: 'rate_limit' | 'concurrency';
  retryAfterSeconds: number;
  limit: number;
  remaining: 0;
  resetAtSeconds: number;
}

export type QuotaAcquireResult = QuotaAcquireAllowed | QuotaAcquireDenied;

const DEFAULT_MULTI_TENANT_MAX_REQUESTS = 120;
const DEFAULT_MULTI_TENANT_WINDOW_SECONDS = 60;
const DEFAULT_MULTI_TENANT_MAX_CONCURRENT = 10;
const DEFAULT_MULTI_TENANT_MAX_BODY_BYTES = 262_144; // 256 KiB
const MAX_TRACKED_TENANTS = 10_000;

function parseNonNegativeInt(
  raw: string | undefined,
  fallback: number
): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const parsed = Number.parseInt(raw.trim(), 10);
  if (!Number.isFinite(parsed) || parsed < 0) return fallback;
  return parsed;
}

export function resolveMultiTenantConfig(env: Env): MultiTenantConfig {
  const deploymentMode: DeploymentMode =
    env.DEPLOYMENT_MODE?.trim().toLowerCase() === 'multi-tenant'
      ? 'multi-tenant'
      : 'self-hosted';

  const isMultiTenant = deploymentMode === 'multi-tenant';

  return {
    deploymentMode,
    rateLimitMaxRequests: parseNonNegativeInt(
      env.TENANT_RATE_LIMIT_MAX_REQUESTS,
      isMultiTenant ? DEFAULT_MULTI_TENANT_MAX_REQUESTS : 0
    ),
    rateLimitWindowSeconds: Math.max(
      1,
      parseNonNegativeInt(
        env.TENANT_RATE_LIMIT_WINDOW_SECONDS,
        DEFAULT_MULTI_TENANT_WINDOW_SECONDS
      )
    ),
    maxConcurrentRequests: parseNonNegativeInt(
      env.TENANT_MAX_CONCURRENT_REQUESTS,
      isMultiTenant ? DEFAULT_MULTI_TENANT_MAX_CONCURRENT : 0
    ),
    maxRequestBodyBytes: parseNonNegativeInt(
      env.MAX_REQUEST_BODY_BYTES,
      isMultiTenant ? DEFAULT_MULTI_TENANT_MAX_BODY_BYTES : 0
    ),
  };
}

export async function deriveTenantKey(token: string): Promise<string> {
  const bytes = new TextEncoder().encode(token);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const view = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < 16; i++) {
    hex += view[i].toString(16).padStart(2, '0');
  }
  return hex;
}

interface TenantWindowState {
  windowStartMs: number;
  count: number;
  inFlight: number;
}

export class TenantQuotaGuard {
  private readonly tenants = new Map<string, TenantWindowState>();

  acquire(
    tenantKey: string,
    config: Pick<
      MultiTenantConfig,
      | 'rateLimitMaxRequests'
      | 'rateLimitWindowSeconds'
      | 'maxConcurrentRequests'
    >,
    nowMs: number = Date.now()
  ): QuotaAcquireResult {
    const windowMs = config.rateLimitWindowSeconds * 1000;
    const rateLimitEnabled = config.rateLimitMaxRequests > 0;
    const concurrencyEnabled = config.maxConcurrentRequests > 0;

    if (!rateLimitEnabled && !concurrencyEnabled) {
      return {
        allowed: true,
        limit: 0,
        remaining: 0,
        resetAtSeconds: Math.ceil((nowMs + windowMs) / 1000),
        release: () => {},
      };
    }

    if (this.tenants.size >= MAX_TRACKED_TENANTS) {
      this.pruneExpired(nowMs, windowMs);
    }

    let state = this.tenants.get(tenantKey);
    if (!state) {
      state = { windowStartMs: nowMs, count: 0, inFlight: 0 };
      this.tenants.set(tenantKey, state);
    }

    if (nowMs - state.windowStartMs >= windowMs) {
      state.windowStartMs = nowMs;
      state.count = 0;
    }

    const resetAtMs = state.windowStartMs + windowMs;
    const resetAtSeconds = Math.ceil(resetAtMs / 1000);
    const retryAfterSeconds = Math.max(1, Math.ceil((resetAtMs - nowMs) / 1000));

    if (concurrencyEnabled && state.inFlight >= config.maxConcurrentRequests) {
      return {
        allowed: false,
        reason: 'concurrency',
        retryAfterSeconds: 1,
        limit: config.rateLimitMaxRequests || config.maxConcurrentRequests,
        remaining: 0,
        resetAtSeconds,
      };
    }

    if (rateLimitEnabled && state.count >= config.rateLimitMaxRequests) {
      return {
        allowed: false,
        reason: 'rate_limit',
        retryAfterSeconds,
        limit: config.rateLimitMaxRequests,
        remaining: 0,
        resetAtSeconds,
      };
    }

    state.count += 1;
    state.inFlight += 1;
    let released = false;

    return {
      allowed: true,
      limit: config.rateLimitMaxRequests,
      remaining: rateLimitEnabled
        ? Math.max(0, config.rateLimitMaxRequests - state.count)
        : 0,
      resetAtSeconds,
      release: () => {
        if (released) return;
        released = true;
        if (state && state.inFlight > 0) {
          state.inFlight -= 1;
        }
      },
    };
  }

  private pruneExpired(nowMs: number, windowMs: number): void {
    for (const [key, state] of this.tenants) {
      if (state.inFlight === 0 && nowMs - state.windowStartMs >= windowMs) {
        this.tenants.delete(key);
      }
    }
    if (this.tenants.size >= MAX_TRACKED_TENANTS) {
      const oldestKey = this.tenants.keys().next().value;
      if (oldestKey !== undefined) {
        this.tenants.delete(oldestKey);
      }
    }
  }
}

export async function isRequestBodyWithinLimit(
  request: Request,
  maxBytes: number
): Promise<boolean> {
  if (maxBytes <= 0) return true;
  const contentLength = request.headers.get('Content-Length');
  if (contentLength) {
    const parsed = Number.parseInt(contentLength, 10);
    if (Number.isFinite(parsed) && parsed > maxBytes) {
      return false;
    }
  }
  if (!request.body) return true;
  const buffer = await request.clone().arrayBuffer();
  return buffer.byteLength <= maxBytes;
}
