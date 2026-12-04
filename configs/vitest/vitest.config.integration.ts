import { defineConfig } from 'vitest/config';
import { config } from 'dotenv';
import { aliasEntries } from './aliases.ts';

// Load environment variables from .env file for integration tests
config();

// Also load test-specific environment variables if it exists
try {
  config({ path: '.env.test' });
} catch (error) {
  // .env.test is optional
}

export default defineConfig({
  test: {
    environment: 'node',
    include: [
      'test/integration/**/*.test.ts',
      'test/handlers/tool-configs/universal/integration-*.test.ts',
      'test/real-api-validation.test.ts',
    ],
    globals: true,
    testTimeout: 60000, // Extended timeout for API calls
    hookTimeout: 30000, // Allow owned-fixture setup and verified cleanup
    // No setupFiles - avoid global mocks for integration tests
    pool: 'forks',
    fileParallelism: false,
    maxWorkers: 1,
    // Retry failed tests once for API flakiness
    retry: 1,
    // Environment variables
    env: {
      NODE_ENV: 'test',
      USE_MOCK_DATA: 'false',
      // ATTIO_API_KEY loaded from .env via dotenv
    },
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json'],
      reportsDirectory: './coverage-integration',
      include: ['src/**/*.{ts,js}'],
      exclude: [
        'src/**/*.d.ts',
        'src/**/*.test.{ts,js}',
        'src/**/*.spec.{ts,js}',
        'src/types/**',
        'src/**/types.ts',
        'src/index.ts',
      ],
    },
    silent: false,
    reporters: ['verbose'],
  },
  resolve: {
    alias: aliasEntries,
  },
});
