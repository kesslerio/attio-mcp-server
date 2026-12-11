import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';

describe('PACKAGE_VERSION', () => {
  const getBuiltinModule = process.getBuiltinModule;
  afterEach(() => {
    process.getBuiltinModule = getBuiltinModule;
    vi.resetModules();
  });

  it('matches package.json in Node', async () => {
    const pkg = JSON.parse(
      readFileSync(new URL('../../package.json', import.meta.url), 'utf8')
    );
    const { PACKAGE_VERSION } = await import('@/utils/package-version.js');

    expect(PACKAGE_VERSION).toBe(pkg.version);
  });

  it('imports safely without getBuiltinModule', async () => {
    Object.defineProperty(process, 'getBuiltinModule', {
      value: undefined,
      configurable: true,
      writable: true,
    });
    vi.resetModules();

    const { PACKAGE_VERSION } = await import('@/utils/package-version.js');

    expect(PACKAGE_VERSION).toBe('unknown');
  });
});
