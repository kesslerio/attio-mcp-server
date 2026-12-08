import { defineConfig } from 'vitest/config';
import { aliasEntries } from './aliases.ts';

/**
 * Scoped Vitest config for StrykerJS mutation testing of the pure
 * request-building core (filters, attribute mapping, value transformers,
 * validators, and golden request snapshots).
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: [
      'test/golden/**/*.test.ts',
      'test/utils/filters/**/*.test.ts',
      'test/filters/**/*.test.ts',
      'test/utils/attribute-mapping*.test.ts',
      'test/utils/attribute-mapping/**/*.test.ts',
      'test/utils/activity-filters.test.ts',
      'test/utils/numeric-filters.test.ts',
      'test/utils/path-based-filter.test.ts',
      'test/services/value-transformer/**/*.test.ts',
      'test/validators/**/*.test.ts',
    ],
    globals: true,
    testTimeout: 15000,
    setupFiles: ['./test/setup.ts'],
  },
  resolve: {
    alias: aliasEntries,
  },
});
