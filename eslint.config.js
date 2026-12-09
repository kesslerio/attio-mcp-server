import fs from 'node:fs';
import js from '@eslint/js';
import tsParser from '@typescript-eslint/parser';
import tsPlugin from '@typescript-eslint/eslint-plugin';

const couplingBaseline = JSON.parse(
  fs.readFileSync(
    new URL('./.github/eslint-coupling-baseline.json', import.meta.url),
    'utf8'
  )
);
const allowedNodeEnvFiles = [
  ...(couplingBaseline.allowlistedEntryPoints || []),
  ...(couplingBaseline.legacyNodeEnvFiles || []),
];

export default [
  {
    ignores: [
      'dist/**',
      'node_modules/**',
      'coverage/**',
      'coverage-e2e/**',
      'scripts/**',
      'scripts/fix/**',
      'test/**/*.js',
      'test/**/*.mjs',
      'test/**/*.cjs',
      'test-dist/**', // Ignore compiled test files
      'test-results/**',
      'test/e2e/outputs/**',
      '*.js',
      '*.mjs',
      '*.cjs',
      '**/*.d.ts', // Ignore TypeScript declaration files
      'logs/**',
      'logs.backup/**',
      'temp/**',
      'tmp/**',
      '.wireit/**',
      'tsconfig.tsbuildinfo',
    ],
  },
  {
    // Convert base JS recommended rules to warnings for migration phase
    rules: Object.fromEntries(
      Object.entries(js.configs.recommended.rules || {}).map(([key, value]) => [
        key,
        value === 'error' ? 'warn' : value,
      ])
    ),
  },
  {
    files: ['src/**/*.ts'],
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        ecmaVersion: 2021,
        sourceType: 'module',
        project: './configs/tsconfig/tsconfig.eslint.json',
      },
      globals: {
        console: 'readonly',
        process: 'readonly',
        Buffer: 'readonly',
        __dirname: 'readonly',
        __filename: 'readonly',
        global: 'readonly',
        module: 'readonly',
        require: 'readonly',
        exports: 'readonly',
      },
    },
    plugins: {
      '@typescript-eslint': tsPlugin,
    },
    rules: {
      // Import recommended rules but convert errors to warnings for migration phase
      ...Object.fromEntries(
        Object.entries(tsPlugin.configs.recommended.rules).map(
          ([key, value]) => [key, value === 'error' ? 'warn' : value]
        )
      ),
      // Temporarily relaxed rules to get CI working - matching legacy config
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/no-unused-vars': [
        'warn',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
          destructuredArrayIgnorePattern: '^_',
        },
      ],
      '@typescript-eslint/no-var-requires': 'off',
      'no-useless-catch': 'warn',
      'no-case-declarations': 'warn',
      'prefer-const': 'warn',
      'no-useless-escape': 'warn',
      '@typescript-eslint/ban-ts-comment': 'warn',
      'no-undef': 'off',
      'no-prototype-builtins': 'warn',
      // Guardrail: disallow console.* in src/ except allowlisted files
      'no-console': ['error', { allow: ['warn', 'error'] }],
      // Coupling rules (#1446): enforce AGENTS.md rules as hard errors
      'no-restricted-syntax': [
        'error',
        {
          selector:
            'MemberExpression[object.object.name="process"][object.property.name="env"][property.name="NODE_ENV"]',
          message:
            'Do not branch on process.env.NODE_ENV in src/ (AGENTS.md). Inject configuration/options instead.',
        },
      ],
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                '**/test/**',
                '**/test-support/**',
                '@test/*',
                '@test-support/*',
                '**/mock-*',
              ],
              message:
                'Never import test code, test-support, or mock-* helpers into src/ (AGENTS.md).',
            },
            {
              group: ['../../*'],
              message:
                'Use @/ path aliases instead of deep relative imports (../../) in src/ (AGENTS.md).',
            },
          ],
        },
      ],
    },
  },
  {
    // Shrink-only baseline for pre-existing NODE_ENV references (#1446)
    files: allowedNodeEnvFiles,
    rules: {
      'no-restricted-syntax': 'off',
    },
  },
  {
    // Allow console in CLI and legacy or explicitly allowlisted files
    files: ['src/cli.ts', 'src/handlers/tools.ts.old'],
    rules: {
      'no-console': 'off',
    },
  },
  {
    // Test-specific overrides to keep lint warnings under control in CI/pre-commit
    files: ['test/**/*.ts'],
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        ecmaVersion: 2021,
        sourceType: 'module',
        project: './configs/tsconfig/tsconfig.eslint.json',
      },
    },
    plugins: {
      '@typescript-eslint': tsPlugin,
    },
    rules: {
      'no-console': 'off',
      'no-undef': 'off',
      'no-unused-vars': 'off',
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': 'off',
    },
  },
];
