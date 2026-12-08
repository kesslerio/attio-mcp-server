/**
 * Offline workerd harness: the real example Worker over the freshly built core,
 * with only upstream HTTP synthetic. Shared by the test/cloudflare suites.
 */
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { builtinModules } from 'node:module';
import { createHash, webcrypto } from 'node:crypto';
import { build } from 'esbuild';
import { Miniflare } from 'miniflare';

export const MODERN_PROTOCOL_VERSION = '2026-07-28';
export const PROTOCOL_VERSION_META_KEY =
  'io.modelcontextprotocol/protocolVersion';
export const CLIENT_CAPABILITIES_META_KEY =
  'io.modelcontextprotocol/clientCapabilities';
export const SERVER_INFO_META_KEY = 'io.modelcontextprotocol/serverInfo';

const encryptionKey = 'ab'.repeat(32);
export const DEFAULT_WORKER_CURSOR_KEYRING = JSON.stringify({
  activeKeyId: 'k1',
  keys: {
    k1: 'cd'.repeat(32),
  },
});
// dist is shared by every suite in the run; parallel rebuilds rewrite it in place.
const buildLock = join(
  tmpdir(),
  `attio-worker-build-${createHash('sha256').update(process.cwd()).digest('hex').slice(0, 16)}.lock`
);

async function withBuildLock<T>(work: () => Promise<T>): Promise<T> {
  const deadline = Date.now() + 300_000;
  for (;;) {
    try {
      await mkdir(buildLock);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      if (Date.now() > deadline)
        throw new Error(
          `Timed out waiting for ${buildLock}; remove it if no build is running`,
          { cause: error }
        );
      await new Promise((done) => setTimeout(done, 250));
    }
  }
  try {
    return await work();
  } finally {
    await rm(buildLock, { recursive: true, force: true });
  }
}

export interface WorkerHarness {
  start(options: {
    /** JavaScript run before the Worker module, e.g. process.env setup. */
    banner?: string;
    /** Extra Worker env bindings (e.g. ALLOWED_ORIGINS). */
    bindings?: Record<string, string>;
    /** Bearer session -> Attio credential stored in the encrypted session. */
    sessions: Record<string, string>;
    /** Bearer session -> Attio credential stored with an already-expired timestamp. */
    expiredSessions?: Record<string, string>;
    outboundService: (request: Request) => Promise<Response> | Response;
  }): Promise<Miniflare>;
  dispose(): Promise<void>;
}

export function modernMeta(
  extra: Record<string, unknown> = {}
): Record<string, unknown> {
  return {
    [PROTOCOL_VERSION_META_KEY]: MODERN_PROTOCOL_VERSION,
    [CLIENT_CAPABILITIES_META_KEY]: {},
    ...extra,
  };
}

export function mcpNameFor(
  method: string,
  params: Record<string, unknown>
): string | undefined {
  if (method === 'tools/call' || method === 'prompts/get') {
    return typeof params.name === 'string' ? params.name : undefined;
  }
  if (method === 'resources/read') {
    return typeof params.uri === 'string' ? params.uri : undefined;
  }
  return undefined;
}

export async function createWorkerHarness(): Promise<WorkerHarness> {
  const directory = await mkdtemp(join(tmpdir(), 'attio-worker-'));
  const basePath = join(directory, 'worker-base.mjs');
  const workers: Miniflare[] = [];

  // Build every time: stale or missing dist must never make a suite pass.
  await withBuildLock(async () => {
    execFileSync('bun', ['run', 'build'], {
      cwd: process.cwd(),
      timeout: 120_000,
      stdio: 'pipe',
    });
    await build({
      entryPoints: [resolve('examples/cloudflare-mcp-server/worker.ts')],
      outfile: basePath,
      bundle: true,
      format: 'esm',
      platform: 'browser',
      conditions: ['workerd', 'browser'],
      loader: {
        '.wasm': 'file',
      },
      // The example deliberately imports dist, not Vitest's mocked source graph.
      plugins: [
        {
          name: 'worker-node-builtins',
          setup(builder) {
            builder.onResolve({ filter: /.*/ }, ({ path }) => {
              if (path.startsWith('cloudflare:')) {
                return { path, external: true };
              }
              if (path.startsWith('node:') || builtinModules.includes(path)) {
                return {
                  path: path.startsWith('node:') ? path : `node:${path}`,
                  external: true,
                };
              }
            });
          },
        },
      ],
    });
  });
  const base = await readFile(basePath, 'utf8');

  async function seedSession(
    kv: Awaited<ReturnType<Miniflare['getKVNamespace']>>,
    key: CryptoKey,
    bearer: string,
    accessToken: string,
    expiresAt: number
  ): Promise<void> {
    const iv = webcrypto.getRandomValues(new Uint8Array(12));
    const ciphertext = await webcrypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      key,
      new TextEncoder().encode(
        JSON.stringify({
          accessToken,
          expiresAt,
          tokenType: 'Bearer',
        })
      )
    );
    await kv.put(
      `token:session:${bearer}`,
      JSON.stringify({
        version: 1,
        iv: Buffer.from(iv).toString('base64'),
        ciphertext: Buffer.from(ciphertext).toString('base64'),
      })
    );
  }

  return {
    async start({
      banner = '',
      bindings = {},
      sessions,
      expiredSessions = {},
      outboundService,
    }) {
      const scriptPath = join(directory, `worker-${workers.length}.mjs`);
      await writeFile(scriptPath, `${banner}\n${base}`);
      const worker = new Miniflare({
        modules: true,
        modulesRoot: directory,
        modulesRules: [
          { type: 'CompiledWasm', include: ['**/*.wasm'], fallthrough: true },
        ],
        scriptPath,
        compatibilityDate: '2026-07-30',
        compatibilityFlags: ['nodejs_compat', 'global_fetch_strictly_public'],
        kvNamespaces: ['TOKEN_STORE'],
        bindings: {
          TOKEN_ENCRYPTION_KEY: encryptionKey,
          CURSOR_KEYRING: DEFAULT_WORKER_CURSOR_KEYRING,
          WORKER_URL: 'https://worker.example',
          ...bindings,
        },
        // No request can reach live Attio (or any other external origin).
        outboundService,
      });
      workers.push(worker);
      // Seed only synthetic encrypted sessions, using the storage wire format.
      const kv = await worker.getKVNamespace('TOKEN_STORE');
      const key = await webcrypto.subtle.importKey(
        'raw',
        Buffer.from(encryptionKey, 'hex'),
        'AES-GCM',
        false,
        ['encrypt']
      );
      const validExpiry = Math.floor(Date.now() / 1000) + 3600;
      for (const [bearer, accessToken] of Object.entries(sessions)) {
        await seedSession(kv, key, bearer, accessToken, validExpiry);
      }
      const expiredAt = Math.floor(Date.now() / 1000) - 60;
      for (const [bearer, accessToken] of Object.entries(expiredSessions)) {
        await seedSession(kv, key, bearer, accessToken, expiredAt);
      }
      return worker;
    },
    async dispose() {
      await Promise.all(workers.map((worker) => worker.dispose()));
      await rm(directory, { recursive: true, force: true });
    },
  };
}

/** POST one modern (2026-07-28) JSON-RPC request over the listening HTTP socket. */
export async function postRpc(
  worker: Miniflare,
  bearer: string,
  method: string,
  params: Record<string, unknown> = {},
  extraHeaders: Record<string, string> = {}
): Promise<Response> {
  const mcpName = mcpNameFor(method, params);
  const headers: Record<string, string> = {
    Authorization: `Bearer ${bearer}`,
    'Content-Type': 'application/json',
    'MCP-Protocol-Version': MODERN_PROTOCOL_VERSION,
    'Mcp-Method': method,
    ...(mcpName !== undefined ? { 'Mcp-Name': mcpName } : {}),
    ...extraHeaders,
  };
  const bodyParams =
    '_meta' in params ? params : { _meta: modernMeta(), ...params };
  return fetch(new URL('/mcp', await worker.ready), {
    method: 'POST',
    headers,
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: bodyParams }),
  });
}

/** POST one legacy (2025-era) JSON-RPC request over the listening HTTP socket. */
export async function postLegacyRpc(
  worker: Miniflare,
  bearer: string,
  method: string,
  params: Record<string, unknown> = {},
  extraHeaders: Record<string, string> = {}
): Promise<Response> {
  return fetch(new URL('/mcp', await worker.ready), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${bearer}`,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...extraHeaders,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
}

/** Parse either a direct JSON response or a single-event SSE response. */
export async function parseRpcResponse<T = Record<string, unknown>>(
  response: Response
): Promise<T> {
  const contentType = response.headers.get('content-type') ?? '';
  if (contentType.includes('text/event-stream')) {
    const text = await response.text();
    const dataLine = text
      .split(/\r?\n/)
      .find((line) => line.startsWith('data: '));
    if (!dataLine) {
      throw new Error(`Expected SSE data frame, received: ${text}`);
    }
    return JSON.parse(dataLine.slice('data: '.length)) as T;
  }
  return (await response.json()) as T;
}
