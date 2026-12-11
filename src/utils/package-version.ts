import { readFileSync } from 'node:fs';

// Both src/utils and dist/utils are two levels below the package root.
export const PACKAGE_VERSION: string = (() => {
  try {
    const pkg: unknown = JSON.parse(
      readFileSync(new URL('../../package.json', import.meta.url), 'utf8')
    );
    if (
      pkg &&
      typeof pkg === 'object' &&
      'version' in pkg &&
      typeof pkg.version === 'string'
    )
      return pkg.version;
  } catch {
    // Metadata must never prevent the server or a card from starting.
  }
  return 'unknown';
})();
