import { describe, expect, it } from 'vitest';
import { resolveStaticCompletions } from '@/handlers/completions.js';
import { createServer } from '@/server/createServer.js';

describe('MCP argument completions and server icons (#1433)', () => {
  it('returns prefix-filtered prompt argument completions without calling Attio', () => {
    const all = resolveStaticCompletions({
      refType: 'ref/prompt',
      refIdentifier: 'people_search',
      argumentName: 'resource_type',
      argumentValue: '',
    });
    expect(all.values).toEqual([
      'companies',
      'people',
      'deals',
      'tasks',
      'notes',
      'records',
    ]);
    expect(all.total).toBe(6);
    expect(all.hasMore).toBe(false);

    const filtered = resolveStaticCompletions({
      refType: 'ref/prompt',
      refIdentifier: 'people_search',
      argumentName: 'resource_type',
      argumentValue: 'co',
    });
    expect(filtered.values).toEqual(['companies']);
    expect(filtered.total).toBe(1);
  });

  it('completes resource template type parameters and handles unknown arguments cleanly', () => {
    const resourceTypes = resolveStaticCompletions({
      refType: 'ref/resource',
      refIdentifier: 'attio://{type}/{id}',
      argumentName: 'type',
      argumentValue: 'd',
    });
    expect(resourceTypes.values).toEqual(['deals']);

    const unknown = resolveStaticCompletions({
      refType: 'ref/prompt',
      refIdentifier: 'any',
      argumentName: 'nonexistent_param',
      argumentValue: 'abc',
    });
    expect(unknown).toEqual({ values: [], total: 0, hasMore: false });
  });

  it('creates server advertising completions capability and SVG server icon', () => {
    const server = createServer();
    expect(server).toBeDefined();
    const caps = (
      server as unknown as {
        _capabilities?: Record<string, unknown>;
        _serverInfo?: {
          name: string;
          icons?: Array<{ src: string; mimeType?: string }>;
        };
      }
    )._capabilities;
    expect(caps?.completions).toEqual({});

    const info = (
      server as unknown as {
        _serverInfo?: {
          name: string;
          icons?: Array<{ src: string; mimeType?: string }>;
        };
      }
    )._serverInfo;
    expect(info?.name).toBe('attio-mcp-server');
    expect(info?.icons?.[0]?.mimeType).toBe('image/svg+xml');
    expect(info?.icons?.[0]?.src).toMatch(/^data:image\/svg\+xml,/);
  });
});
