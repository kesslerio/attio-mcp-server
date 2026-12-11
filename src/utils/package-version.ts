// Both src/utils and dist/utils are two levels below the package root.
export const PACKAGE_VERSION: string = (() => {
  try {
    const fs = process.getBuiltinModule?.('node:fs');
    if (!fs) return 'unknown';
    const pkg: unknown = JSON.parse(
      fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8')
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
