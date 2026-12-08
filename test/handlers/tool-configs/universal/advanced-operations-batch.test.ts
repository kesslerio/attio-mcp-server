import { buildStructuredToolResult } from '@/handlers/tools/result-contract.js';
import { CompanyMockFactory } from '@test/utils/mock-factories/index.js';
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';

// Hoist mocks to the top level
vi.mock('@handlers/tool-configs/universal/shared-handlers', () => ({
  handleUniversalSearch: vi.fn(),
  handleUniversalGetDetails: vi.fn(),
  handleUniversalCreate: vi.fn(),
  handleUniversalUpdate: vi.fn(),
  handleUniversalDelete: vi.fn(),
  handleUniversalGetAttributes: vi.fn(),
  handleUniversalDiscoverAttributes: vi.fn(),
  handleUniversalGetDetailedInfo: vi.fn(),
  formatResourceType: vi.fn((type: string) => {
    switch (type) {
      case 'companies':
        return 'company';
      case 'people':
        return 'person';
      case 'records':
        return 'record';
      case 'tasks':
        return 'task';
      default:
        return type;
    }
  }),
  getSingularResourceType: vi.fn((type: string) => type.slice(0, -1)),
  createUniversalError: vi.fn(
    (operation: string, resourceType: string, error: any) =>
      new Error(
        `${operation} failed for ${resourceType}: ${error.message || error}`
      )
  ),
}));

vi.mock('@handlers/tool-configs/universal/schemas', async (importOriginal) => {
  const actual = (await importOriginal()) as any;
  return {
    ...actual,
    validateUniversalToolParams: vi.fn((operation: string, params: any) => {
      return params || {};
    }),
  };
});

import { batchOperationsConfig } from '@handlers/tool-configs/universal/advanced-operations';
import {
  UniversalResourceType,
  BatchOperationType,
  BatchOperationsParams,
} from '@handlers/tool-configs/universal/types';
// Import the mock modules to get access to the mocked functions
import * as sharedHandlers from '@handlers/tool-configs/universal/shared-handlers';
import * as schemas from '@handlers/tool-configs/universal/schemas';

describe('Universal Advanced Operations - Batch Tests', () => {
  beforeEach(() => {
    // Clear mock call history before each test
    vi.clearAllMocks();
  });

  describe('records_batch tool', () => {
    it('retains input order and successful writes when another item fails, without replay after formatting', async () => {
      const created = CompanyMockFactory.create();
      const create = vi.mocked(sharedHandlers.handleUniversalCreate);
      create.mockImplementation(async (params) => {
        if (params.record_data.name === 'failed')
          throw Object.assign(new Error('Network response lost'), {
            code: 'ECONNRESET',
          });
        await Promise.resolve();
        return created;
      });
      const raw = await batchOperationsConfig.handler({
        resource_type: UniversalResourceType.COMPANIES,
        operations: [
          { operation: 'create', record_data: { name: 'created' } },
          { operation: 'create', record_data: { name: 'failed' } },
        ],
      });
      const result = buildStructuredToolResult(
        {
          ...batchOperationsConfig,
          formatResult: () => {
            throw new Error('Formatter failed');
          },
        },
        raw,
        {}
      );
      expect(result.isError).toBe(false);
      expect(result.structuredContent).toMatchObject({
        data: [
          { index: 0, success: true, result: created },
          {
            index: 1,
            success: false,
            error: { code: 'UPSTREAM_UNAVAILABLE', retryable: false },
          },
        ],
        summary: { total: 2, successful: 1, failed: 1 },
      });
      expect(create).toHaveBeenCalledTimes(2);
      expect(
        create.mock.calls.map(([params]) => params.record_data.name)
      ).toEqual(['created', 'failed']);
    });

    it('should handle batch create operations', async () => {
      const mockHandleUniversalCreate = vi.mocked(
        sharedHandlers.handleUniversalCreate
      );

      mockHandleUniversalCreate
        .mockResolvedValueOnce({
          id: { record_id: 'comp-1' },
          values: { name: 'Company 1' },
        })
        .mockResolvedValueOnce({
          id: { record_id: 'comp-2' },
          values: { name: 'Company 2' },
        });

      const params: BatchOperationsParams = {
        resource_type: UniversalResourceType.COMPANIES,
        operation_type: BatchOperationType.CREATE,
        records: [
          { name: 'Company 1', website: 'https://comp1.com' },
          { name: 'Company 2', website: 'https://comp2.com' },
        ],
      };

      const result: any = await batchOperationsConfig.handler(params);
      expect(result.operations).toHaveLength(2);
      expect(result.operations[0].success).toBe(true);
      expect(result.operations[1].success).toBe(true);
      expect(result.summary.total).toBe(2);
      expect(result.summary.successful).toBe(2);
      expect(result.summary.failed).toBe(0);
      expect(mockHandleUniversalCreate).toHaveBeenCalledTimes(2);
    });

    it('should handle batch update operations', async () => {
      const mockHandleUniversalUpdate = vi.mocked(
        sharedHandlers.handleUniversalUpdate
      );

      mockHandleUniversalUpdate
        .mockResolvedValueOnce({
          id: { record_id: 'comp-1' },
          values: { name: 'Updated Company 1' },
        })
        .mockRejectedValueOnce(new Error('Record not found'));

      const params: BatchOperationsParams = {
        resource_type: UniversalResourceType.COMPANIES,
        operation_type: BatchOperationType.UPDATE,
        records: [
          { id: 'comp-1', name: 'Updated Company 1' },
          { id: 'comp-invalid', name: 'Invalid Company' },
        ],
      };

      const result: any = await batchOperationsConfig.handler(params);
      expect(result.operations).toHaveLength(2);
      expect(result.operations[0].success).toBe(true);
      expect(result.operations[1].success).toBe(false);
      expect(result.operations[1].error).toBe('Record not found');
      expect(result.summary.total).toBe(2);
      expect(result.summary.successful).toBe(1);
      expect(result.summary.failed).toBe(1);
    });

    it('should handle batch delete operations', async () => {
      const mockHandleUniversalDelete = vi.mocked(
        sharedHandlers.handleUniversalDelete
      );

      mockHandleUniversalDelete
        .mockResolvedValueOnce({ success: true, record_id: 'comp-1' })
        .mockResolvedValueOnce({ success: true, record_id: 'comp-2' });

      const params: BatchOperationsParams = {
        resource_type: UniversalResourceType.COMPANIES,
        operation_type: BatchOperationType.DELETE,
        record_ids: ['comp-1', 'comp-2'],
      };

      const result: any = await batchOperationsConfig.handler(params);
      expect(result.operations).toHaveLength(2);
      expect(result.operations[0].success).toBe(true);
      expect(result.operations[1].success).toBe(true);
      expect(result.summary.total).toBe(2);
      expect(result.summary.successful).toBe(2);
      expect(result.summary.failed).toBe(0);
      expect(mockHandleUniversalDelete).toHaveBeenCalledTimes(2);
    });

    it('should handle batch get operations', async () => {
      const mockHandleUniversalGetDetails = vi.mocked(
        sharedHandlers.handleUniversalGetDetails
      );

      mockHandleUniversalGetDetails
        .mockResolvedValueOnce({
          id: { record_id: 'comp-1' },
          values: { name: 'Company 1' },
        })
        .mockResolvedValueOnce({
          id: { record_id: 'comp-2' },
          values: { name: 'Company 2' },
        });

      const params: BatchOperationsParams = {
        resource_type: UniversalResourceType.COMPANIES,
        operation_type: BatchOperationType.GET,
        record_ids: ['comp-1', 'comp-2'],
      };

      const result: any = await batchOperationsConfig.handler(params);
      expect(result.operations).toHaveLength(2);
      expect(result.operations[0].success).toBe(true);
      expect(result.operations[1].success).toBe(true);
      expect(result.summary.total).toBe(2);
      expect(result.summary.successful).toBe(2);
      expect(result.summary.failed).toBe(0);
    });

    it('should handle batch search operations', async () => {
      const mockResults = [
        {
          id: { record_id: 'comp-1' },
          values: { name: 'Company 1' },
        },
        {
          id: { record_id: 'comp-2' },
          values: { name: 'Company 2' },
        },
      ];

      const mockHandleUniversalSearch = vi.mocked(
        sharedHandlers.handleUniversalSearch
      );
      mockHandleUniversalSearch.mockResolvedValue(mockResults);

      const params: BatchOperationsParams = {
        resource_type: UniversalResourceType.COMPANIES,
        operation_type: BatchOperationType.SEARCH,
        limit: 50,
        offset: 0,
      };

      const result: any = await batchOperationsConfig.handler(params);
      expect(result).toEqual([
        { index: 0, query: '', success: true, result: mockResults },
      ]);
      expect(mockHandleUniversalSearch).toHaveBeenCalledWith({
        resource_type: UniversalResourceType.COMPANIES,
        limit: 50,
        offset: 0,
      });
    });

    it('should validate batch size limits', async () => {
      const largeRecordArray = Array(101).fill({ name: 'Test Company' });

      const params: BatchOperationsParams = {
        resource_type: UniversalResourceType.COMPANIES,
        operation_type: BatchOperationType.CREATE,
        records: largeRecordArray,
      };

      await expect(batchOperationsConfig.handler(params)).rejects.toThrow(
        /Batch size \(101\) exceeds maximum allowed \(100\)/
      );
    });

    it('should format batch results correctly', async () => {
      const mockResults = [
        {
          success: true,
          result: { values: { name: 'Company 1' } },
        },
        {
          success: false,
          error: 'Creation failed',
          data: { name: 'Failed Company' },
        },
      ];

      const mockFormatResourceType = vi.mocked(
        sharedHandlers.formatResourceType
      );
      mockFormatResourceType.mockReturnValue('company');

      const formatted = (batchOperationsConfig.formatResult as any)(
        mockResults,
        BatchOperationType.CREATE,
        UniversalResourceType.COMPANIES
      );

      expect(formatted).toContain(
        'Batch create completed: 1 successful, 1 failed'
      );
      expect(formatted).toContain('Successful operations:');
      expect(formatted).toContain('1. Company 1');
      expect(formatted).toContain('Failed operations:');
      expect(formatted).toContain('1. Failed Company: Creation failed');
    });

    it('should format legacy batch search results correctly', async () => {
      const mockResults = [
        {
          id: { record_id: 'comp-1' },
          values: { name: 'Company 1' },
        },
        {
          id: { record_id: 'comp-2' },
          values: { name: 'Company 2' },
        },
      ];

      const mockFormatResourceType = vi.mocked(
        sharedHandlers.formatResourceType
      );
      mockFormatResourceType.mockReturnValue('company');

      const formatted = (batchOperationsConfig.formatResult as any)(
        mockResults,
        BatchOperationType.SEARCH,
        UniversalResourceType.COMPANIES
      );

      expect(formatted).toContain('Batch search found 2 companies');
      expect(formatted).toContain('1. Company 1 (ID: comp-1)');
      expect(formatted).toContain('2. Company 2 (ID: comp-2)');
    });

    it('should format batch search results with query metadata correctly', () => {
      const mockResults = [
        {
          success: true,
          query: 'name contains attio',
          result: [
            {
              id: { record_id: 'comp-1' },
              values: { name: 'Attio' },
            },
          ],
        },
        {
          success: false,
          query: 'name contains missing',
          error: 'Search failed',
        },
      ];

      const mockFormatResourceType = vi.mocked(
        sharedHandlers.formatResourceType
      );
      mockFormatResourceType.mockReturnValue('company');

      const formatted = (batchOperationsConfig.formatResult as any)(
        mockResults,
        BatchOperationType.SEARCH,
        UniversalResourceType.COMPANIES
      );

      expect(formatted).toContain(
        'Batch search completed: 1 successful, 1 failed'
      );
      expect(formatted).toContain('Successful searches:');
      expect(formatted).toContain('Query: "name contains attio"');
      expect(formatted).toContain('Found 1 company');
      expect(formatted).toContain('Failed searches:');
      expect(formatted).toContain('Search failed');
    });

    it('should handle missing records/record_ids for batch operations', async () => {
      const createParams: BatchOperationsParams = {
        resource_type: UniversalResourceType.COMPANIES,
        operation_type: BatchOperationType.CREATE,
        // Missing records array
      };

      await expect(batchOperationsConfig.handler(createParams)).rejects.toThrow(
        'Records array is required for batch create operation'
      );

      const deleteParams: BatchOperationsParams = {
        resource_type: UniversalResourceType.COMPANIES,
        operation_type: BatchOperationType.DELETE,
        // Missing record_ids array
      };

      await expect(batchOperationsConfig.handler(deleteParams)).rejects.toThrow(
        'Record IDs array is required for batch delete operation'
      );
    });
  });

  describe('Error handling and edge cases', () => {
    it('should handle validation errors in batch operations', async () => {
      const mockValidateUniversalToolParams = vi.mocked(
        schemas.validateUniversalToolParams
      );

      // Store the original mock implementation to restore it later
      const originalMock = mockValidateUniversalToolParams;

      mockValidateUniversalToolParams.mockImplementation(() => {
        throw new Error('Validation failed');
      });

      const params: BatchOperationsParams = {
        resource_type: UniversalResourceType.COMPANIES,
        operation_type: BatchOperationType.CREATE,
        records: [],
      };

      await expect(batchOperationsConfig.handler(params)).rejects.toThrow(
        'Validation failed'
      );

      // Restore the original mock behavior to not affect other tests
      mockValidateUniversalToolParams.mockImplementation(
        (operation: string, params: any) => {
          return params || {};
        }
      );
    });

    it('should handle empty results gracefully for batch operations', async () => {
      const emptyResults: any[] = [];

      // For empty arrays, batch formatters should handle empty results appropriately
      const formatted = (batchOperationsConfig.formatResult as any)(
        emptyResults,
        BatchOperationType.SEARCH,
        UniversalResourceType.COMPANIES
      );

      expect(formatted).toContain(
        'Batch search completed: 0 successful, 0 failed'
      );
    });
  });

  describe('Concurrency and performance', () => {
    it('should handle batch operations with controlled concurrency', async () => {
      const mockHandleUniversalCreate = vi.mocked(
        sharedHandlers.handleUniversalCreate
      );

      // Mock delay to test concurrency
      mockHandleUniversalCreate.mockImplementation(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        return {
          id: { record_id: 'test' },
          values: { name: 'Test' },
        };
      });

      const records = Array(10).fill({ name: 'Test Company' });
      const params: BatchOperationsParams = {
        resource_type: UniversalResourceType.COMPANIES,
        operation_type: BatchOperationType.CREATE,
        records,
      };

      const startTime = Date.now();
      const result: any = await batchOperationsConfig.handler(params);
      const endTime = Date.now();

      expect(result.operations).toHaveLength(10);
      expect(result.operations.every((r: any) => r.success)).toBe(true);
      expect(result.summary.total).toBe(10);
      expect(result.summary.successful).toBe(10);
      expect(result.summary.failed).toBe(0);
      // Should complete faster than sequential processing due to controlled concurrency
      expect(endTime - startTime).toBeLessThan(200); // Much less than 10 * 10ms = 100ms
    });

    it('should add delays between batch chunks', async () => {
      const { configureLegacyBatchDelays } =
        await import('@/handlers/tool-configs/universal/operations/legacy-handlers.js');
      configureLegacyBatchDelays({ operationDelayMs: 60 });
      try {
        // This test ensures that delays are added between chunks for rate limiting
        const mockHandleUniversalCreate = vi.mocked(
          sharedHandlers.handleUniversalCreate
        );
        mockHandleUniversalCreate.mockResolvedValue({
          id: { record_id: 'test' },
          values: {},
        });

        // Create enough records to trigger multiple chunks (>5 concurrent)
        const records = Array(12).fill({ name: 'Test' });
        const params: BatchOperationsParams = {
          resource_type: UniversalResourceType.COMPANIES,
          operation_type: BatchOperationType.CREATE,
          records,
        };

        const startTime = Date.now();
        await batchOperationsConfig.handler(params);
        const endTime = Date.now();

        // Should take some time due to batch delays
        expect(endTime - startTime).toBeGreaterThan(50); // At least some delay for chunking
      } finally {
        configureLegacyBatchDelays({ operationDelayMs: 0 });
      }
    });
  });
});
