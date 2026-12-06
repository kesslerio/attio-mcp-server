/**
 * Central export point for all API operations
 * Maintains backward compatibility with the original attio-operations.ts
 */

// Re-export all retry functionality
export {
  callWithRetry,
  calculateRetryDelay,
  isRetryableError,
  isRateLimitError,
  getRetryErrorStatus,
  parseRetryAfterHeader,
  extractRetryAfterMs,
  DEFAULT_RETRY_CONFIG,
  LIST_READ_RETRY_CONFIG,
  DEFAULT_MAX_RETRY_AFTER_MS,
} from './retry.js';
export type {
  RetryConfig,
  RetryAttemptContext,
  RetryAttemptInfo,
} from './retry.js';
export {
  executeScoreAwarePaginatedListRead,
  computeFallbackPageLimit,
  SCORE_AWARE_MIN_CHUNK_LIMIT,
  SCORE_AWARE_MAX_CHUNK_LIMIT,
} from './list-backoff.js';
export type { ScoreAwarePaginatedReadOptions } from './list-backoff.js';

// Re-export all types
export type {
  BatchRequestItem,
  BatchItemResult,
  BatchResponse,
  BatchConfig,
  ListEntryFilter,
  ListEntryFilters,
} from './types.js';

// Re-export all search operations
export { searchObject, advancedSearchObject, listObjects } from './search.js';

// Re-export all CRUD operations
export {
  getObjectDetails,
  createRecord,
  getRecord,
  updateRecord,
  deleteRecord,
  listRecords,
} from './crud.js';

export { mergeRecords, overwriteRecordAttributes } from './merge.js';

// Re-export all notes operations
export { getObjectNotes, createObjectNote } from './notes.js';

// Re-export all list operations
export {
  getAllLists,
  getListDetails,
  getListEntries,
  getListEntry,
  addRecordToList,
  upsertListEntry,
  removeRecordFromList,
  updateListEntry,
} from './lists.js';

export {
  listTasks,
  getTask,
  createTask,
  updateTask,
  deleteTask,
  linkRecordToTask,
  unlinkRecordFromTask,
} from './tasks.js';

// Re-export workspace members operations
export {
  listWorkspaceMembers,
  searchWorkspaceMembers,
  getWorkspaceMember,
} from './workspace-members.js';

// Re-export all batch operations
export {
  batchCreateRecords,
  batchUpdateRecords,
  executeBatchOperations,
  batchSearchObjects,
  batchGetObjectDetails,
  DEFAULT_BATCH_CONFIG,
} from './batch.js';
