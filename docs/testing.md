# Testing Guide for Attio MCP Server

This guide explains how to set up and run tests for the Attio MCP Server, including unit tests and integration tests that interact with the Attio API.

## 🏆 Current Test Status

✅ **100% Integration Test Pass Rate Achieved** (15/15 tests passing)

### Recent Testing Improvements (August 2025)

- **Critical Bug Fixes**: All P0 API failures resolved with robust error handling
- **Enhanced Validation**: Complete email validation consistency between create/update operations
- **Resource Mapping**: Fixed all resource type mappings and JSON response handling
- **Tasks API Special Handling**: Implemented workaround for missing `/objects/tasks/attributes` endpoint
- **Build Integration**: All TypeScript compilation errors resolved
- **Error Handling**: Comprehensive error mocking and fallback patterns implemented

### Test Coverage

- **Integration Tests**: 15/15 passing (100% pass rate)
- **Unit Tests**: All offline tests passing
- **E2E Tests**: Comprehensive error handling and API contract validation
- **Build Tests**: TypeScript compilation validation included

## Table of Contents

- [Quick Start](#quick-start)
- [Test Types](#test-types)
- [Setting Up Integration Tests](#setting-up-integration-tests)
- [Running Tests](#running-tests)
- [Test Configuration](#test-configuration)
- [Troubleshooting](#troubleshooting)
- [Best Practices](#best-practices)

## Quick Start

```bash
# 1. Set up your Attio API key in .env
echo "ATTIO_API_KEY=your_api_key_here" > .env

# 2. Copy test configuration template
cp .env.test.example .env.test

# 3. Edit .env.test with your workspace-specific IDs
# Or run the setup script to create test data:
bun run setup:test-data

# 4. Run all tests
bun run test

# 5. Run integration tests only
bun run test:integration
```

## Test Types

### Unit Tests

Unit tests run without requiring an API connection and test individual functions in isolation.

> **Golden Request & Mocking Rule (#1447):** Mock **only** the HTTP boundary (`AxiosInstance` methods via `runWithClientContext` / `setTestApiClient`) when testing request building. Verify filter construction, operator translation, attribute mapping, value transformation, and CRUD payload assembly through checked-in golden snapshots in `test/golden/request-building.golden.test.ts` rather than asserting that internal helpers or mocked modules were called.

```bash
# Run all unit tests
bun run test

# Run unit tests in watch mode
bun run test:watch

# Run offline tests only (no API calls)
bun run test:offline

# Run StrykerJS mutation tests on the pure request-building core
bun run test:mutation

# Run incremental mutation ratchet check (CI gate for changed core files)
bun run test:mutation:ci
```

### Integration Tests (IT-XXX)

Integration tests make real API calls to verify individual API operations, edge cases, and platform services against the live Attio API.

**ID Prefix:** `IT-XXX` (Integration Test)
**Location:** `test/integration/`
**Focus:** API operations, validation, error handling

```bash
# Run all integration tests
bun run test:integration

# Run specific integration test
bun run test:integration -- test/integration/lists/list_entries_add.integration.test.ts

# Run integration tests in watch mode
bun run test:integration:watch
```

**Documentation:**

- [Integration Test Catalog](./testing/integration-test-catalog.md) - Complete IT-XXX test inventory
- [Integration README](../test/integration/README.md) - Naming conventions and quick start

### E2E Tests (TC-XXX)

End-to-end tests validate complete user workflows through the MCP protocol, testing the full integration chain from client tools to Attio API.

**ID Prefix:** `TC-XXX` (Test Case)
**Location:** `test/e2e/`
**Focus:** Complete workflows, user scenarios, MCP tool orchestration

```bash
# Run all E2E tests
bun run test:e2e

# Run MCP protocol tests
bun run test:mcp

# Run with diagnostics
bun run e2e:diagnose
```

**Documentation:**

- [MCP E2E Test Catalog](../test/e2e/mcp/README.md) - Complete TC-XXX test inventory
- [E2E Test Guide](../test/e2e/README.md) - Configuration and setup

### Test Taxonomy: IT-XXX vs TC-XXX

| Aspect          | Integration (IT-XXX)                  | E2E (TC-XXX)                                    |
| --------------- | ------------------------------------- | ----------------------------------------------- |
| **Scope**       | Individual API operations             | Complete workflows                              |
| **Protocol**    | Direct Attio API                      | MCP → Attio API                                 |
| **Numbering**   | IT-001, IT-105, IT-201...             | TC-001, TC-L01, TC-D01...                       |
| **Examples**    | Rate limiting, batch CRUD, validation | Search workflow, deal creation, list management |
| **Run Command** | `bun run test:integration`            | `bun run test:e2e`                              |

## Setting Up Integration Tests

### 1. Configure API Access

Create a `.env` file in the project root with your Attio API key:

```bash
ATTIO_API_KEY=your_api_key_here
```

### 2. Configure Test Data

Integration tests need specific records in your workspace to test against. You have two options:

#### Option A: Use Existing Records

1. Copy the test configuration template:

   ```bash
   cp .env.test.example .env.test
   ```

2. Edit `.env.test` with IDs from your workspace:

   ```bash
   # Required test data
   TEST_COMPANY_ID=198abdd2-a0d9-4c95-93b6-29bc4154953a
   TEST_PERSON_ID=f3503402-85fc-41b6-9427-819d05e8813e
   TEST_LIST_ID=b352b506-5d1f-43b2-9623-dc2e31c751f7

   # Optional test data
   TEST_DEAL_ID=93a7631d-8586-4471-ac56-881a6030a2ce
   ```

#### Option B: Create Test Data Automatically

Run the setup script to create test data in your workspace:

```bash
bun run setup:test-data
```

This will:

- Create test companies and people with identifiable names (prefixed with `E2E_TEST_`)
- Find available lists in your workspace
- Output the IDs to add to your `.env.test` file

### 3. Finding Record IDs

To find IDs for existing records:

1. **Via Attio Web Interface**:
   - Open a record in Attio
   - Look at the URL: `https://app.attio.com/workspaces/.../objects/.../records/rec_abc123`
   - The ID is the part starting with `rec_`, `list_`, etc.

2. **Via API Discovery**:

   ```bash
   # Build the project first
   bun run build

   # Discover available resources
   bun run discover
   ```

## Running Tests

### All Tests

```bash
# Run all tests once
bun run test

# Run tests in watch mode
bun run test:watch

# Run tests with coverage
bun run test:coverage
```

### Integration Tests Only

```bash
# Run all integration tests
bun run test:integration

# Run a specific integration test file
bun run test:integration -- test/integration/lists/list_entries_add.integration.test.ts

# Run integration tests matching a pattern
bun run test:integration -- -t "should add record to list"
```

### Offline Tests Only

```bash
# Run tests that don't require API access
bun run test:offline

# Watch mode for offline tests
bun run test:watch:offline
```

## Test Configuration

### Environment Variables

The following environment variables control test behavior:

| Variable                 | Description                     | Default                        |
| ------------------------ | ------------------------------- | ------------------------------ |
| `ATTIO_API_KEY`          | Your Attio API key              | Required                       |
| `SKIP_INTEGRATION_TESTS` | Skip all integration tests      | `false`                        |
| `TEST_COMPANY_ID`        | ID of test company record       | Required for integration tests |
| `TEST_PERSON_ID`         | ID of test person record        | Required for integration tests |
| `TEST_LIST_ID`           | ID of test list                 | Required for list tests        |
| `SKIP_INCOMPLETE_TESTS`  | Skip tests missing optional IDs | `true`                         |
| `CLEANUP_TEST_DATA`      | Clean up created test data      | `true`                         |
| `TEST_DATA_PREFIX`       | Prefix for test data names      | `E2E_TEST_`                    |

### Test Configuration File Structure

`.env.test` structure:

```bash
# Required test data
TEST_COMPANY_ID=your_company_id
TEST_PERSON_ID=your_person_id
TEST_LIST_ID=your_list_id

# Optional test data
TEST_EMPTY_LIST_ID=
TEST_DEAL_ID=
TEST_TASK_ID=
TEST_NOTE_ID=

# Test data values
TEST_COMPANY_NAME="Integration Test Company"
TEST_PERSON_EMAIL="integration-test@example.com"
TEST_PERSON_FIRST_NAME="Integration"
TEST_PERSON_LAST_NAME="Test"
TEST_DOMAIN="integration-test.com"

# Test behavior
SKIP_INCOMPLETE_TESTS=true
CLEANUP_TEST_DATA=true
TEST_DATA_PREFIX="E2E_TEST_"
```

## Troubleshooting

### Common Issues

#### "No API key found"

Ensure your `.env` file exists and contains:

```bash
ATTIO_API_KEY=your_actual_api_key
```

#### "Test configuration missing"

1. Check that `.env.test` exists
2. Verify it contains the required IDs
3. Run `bun run setup:test-data` to create test data

#### "Record not found" errors

The test records may have been deleted. Either:

- Update `.env.test` with new IDs
- Run `bun run setup:test-data` to create new test records

#### Rate limiting errors

The tests include retry logic, but if you see rate limiting:

- Reduce the number of concurrent tests
- Add delays between test runs
- Use a dedicated test workspace

### Debugging Tests

```bash
# Run tests with verbose output
bun run test -- --reporter=verbose

# Run a single test with debugging
bun run test -- test/integration/lists/list_entries_add.integration.test.ts --reporter=verbose

# Check test configuration
cat .env.test
```

## Best Practices

### 1. Test Data Management

- **Use identifiable prefixes**: Test data should be clearly marked (e.g., `E2E_TEST_`)
- **Clean up after tests**: Enable `CLEANUP_TEST_DATA=true`
- **Use dedicated test records**: Don't test against production data
- **Document test dependencies**: Note which features require specific workspace setup

### 2. Writing Integration Tests

```typescript
import { setupIntegrationTests } from '../helpers/integration-test-setup';

describe('My Integration Test', () => {
  // Setup with configuration requirement
  const setup = setupIntegrationTests({
    requireTestConfig: true,
    verbose: true,
  });

  if (setup.shouldSkip) {
    test.skip('Skipping - ' + setup.skipReason, () => {});
    return;
  }

  test('should interact with API', async () => {
    // Use test configuration
    const { companyId, listId } = setup.testConfig!;

    // Your test logic here
  });
});
```

### 3. CI/CD Considerations

For CI/CD pipelines:

```yaml
# Example GitHub Actions setup
env:
  ATTIO_API_KEY: ${{ secrets.ATTIO_API_KEY }}
  TEST_COMPANY_ID: ${{ secrets.TEST_COMPANY_ID }}
  TEST_PERSON_ID: ${{ secrets.TEST_PERSON_ID }}
  TEST_LIST_ID: ${{ secrets.TEST_LIST_ID }}
```

### 4. Performance Tips

- Run offline tests during development: `bun run test:offline`
- Use watch mode for faster feedback: `bun run test:watch:offline`
- Run integration tests before commits: `bun run test:integration`
- Consider using separate test workspaces for parallel CI runs

## Advanced Topics

### Custom Test Configurations

Create workspace-specific test suites by extending the base configuration:

```typescript
// test/config/my-workspace.ts
export const workspaceTestConfig = {
  customFields: {
    companies: ['industry', 'size'],
    people: ['department', 'role'],
  },
  lists: {
    prospecting: 'list_abc123',
    customers: 'list_def456',
  },
};
```

### Test Data Factories

Use the test data generators for consistent test data:

```typescript
import { generateTestData } from '../helpers/integration-test-setup';

const testData = generateTestData(Date.now());
// Creates timestamped test data for uniqueness
```

### Mocking Strategies

For unit tests that need to mock API responses:

```typescript
vi.mock('../../src/api/attio-client', () => ({
  getAttioClient: vi.fn(() => ({
    post: vi.fn().mockResolvedValue({ data: mockResponse }),
  })),
}));
```

## Contributing

When adding new integration tests:

1. Follow the existing pattern in `test/integration/`
2. Use the `setupIntegrationTests` helper
3. Add any new required test data to `.env.test.example`
4. Update this documentation if adding new test types
5. Ensure tests clean up after themselves

For more information, see the main [README](../README.md) and [Contributing Guide](../CONTRIBUTING.md).

## E2E Diagnostics (#545 & #568)

Use after failures for deep-dive debugging; not during passing cycles.

- `bun run e2e:diagnose` — Enhanced test runner with standardized env
- `bun run e2e:diagnose:core` — Core-workflows focus
- `bun run e2e:analyze` — Enhanced analysis with anomaly detection
- `bun run e2e:analyze:trends` — 14-day trend analysis
- `bun run e2e:analyze -- --latest --stdout` — Latest only
- `bun run e2e:analyze -- --basic --stdout` — Simple mode
- `bun run e2e:health` — Env health (0–100), `--fix` to attempt auto-fix

### Quick path

```bash
./scripts/e2e-diagnostics.sh --suite core-workflows --json --verbose
bun run e2e:analyze -- --latest --stdout
```

### Manual fallback (no bail, capture logs)

```bash
TASKS_DEBUG=true MCP_LOG_LEVEL=DEBUG LOG_FORMAT=json E2E_MODE=true USE_MOCK_DATA=false \
  bunx vitest run test/e2e/suites/core-workflows.e2e.test.ts --reporter=verbose --reporter=json --bail=0 \
  |& tee test-results/e2e-console.core-workflows.realapi.full.log
```

Grep examples (when needed)

```bash
rg -n "tasks\.createTask|tasks\.updateTask|Prepared (create|update) payload|response shape|assignees|referenced*actor" \
  test-results/e2e-*-$(date +%Y%m%d)_*.log
```
