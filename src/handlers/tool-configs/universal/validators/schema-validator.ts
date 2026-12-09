import { getAttributeOptionsSchema } from '@/handlers/tool-configs/universal/schemas/validation-schemas.js';
import { getRecordInteractionsSchema } from '@/handlers/tool-configs/universal/schemas/core-schemas.js';
import {
  searchByRelationshipSchema,
  searchByContentSchema,
} from '@/handlers/tool-configs/universal/schemas/advanced-schemas.js';
import {
  ErrorType,
  HttpStatusCode,
  UniversalValidationError,
} from '@/handlers/tool-configs/universal/errors/validation-errors.js';
import { UniversalResourceType } from '@/handlers/tool-configs/universal/types.js';
import {
  SanitizedObject,
  SanitizedValue,
} from '@/handlers/tool-configs/universal/schemas/common/types.js';
import {
  suggestResourceType,
  validateIdFields,
  validatePaginationParams,
} from '@/handlers/tool-configs/universal/validators/field-validator.js';
import {
  canonicalizeResourceType,
  getValidResourceTypes,
} from '@/handlers/tools/dispatcher/utils.js';
import { RecordDataNormalizer } from '@/utils/normalization/record-data-normalization.js';
import { resolveToolName } from '@/config/tool-aliases.js';

/**
 * Fields that should preserve newlines during sanitization.
 * These are content-heavy fields where multiline formatting is meaningful.
 */
const MULTILINE_FIELDS = new Set([
  'content',
  'content_markdown',
  'content_plaintext',
  'description',
  'body',
  'notes',
]);

export class InputSanitizer {
  /**
   * Strip XSS vectors: script tags, event handlers, HTML tags, and stray angle brackets.
   * Shared by both single-line and multiline sanitization.
   */
  private static stripXss(s: string): string {
    // Remove script tags (keep content inside)
    s = s.replace(/<script\b[^>]*>([\s\S]*?)<\/script>/gi, '$1');
    // Remove event handlers
    s = s.replace(/on\w+\s*=\s*([^>\s]*)/gi, '$1');
    // Remove HTML tags
    s = s.replace(/<\/?[^>]+>/g, '');
    // NOTE: Do NOT strip standalone angle brackets here. The HTML tag regex
    // above already removes complete tags, and the script regex handles
    // <script> tags. Stripping [<>] unconditionally corrupts legitimate data
    // such as "MQL > SQL" (Issue #1277). Standalone < / > are inert HTML.
    return s;
  }

  static sanitizeString(input: unknown): string {
    if (typeof input !== 'string') {
      return String(input);
    }
    const s = this.stripXss(input);
    return s.replace(/\s+/g, ' ').trim();
  }

  /**
   * Sanitize a multiline string - preserves newlines but normalizes other whitespace.
   * Still removes XSS/HTML tags and normalizes excessive whitespace within lines.
   * Used for content fields where line breaks are meaningful (notes, descriptions).
   */
  static sanitizeMultilineString(input: unknown): string {
    if (typeof input !== 'string') {
      return String(input);
    }
    const s = this.stripXss(input);

    // Normalize whitespace per line, but preserve newlines and leading indentation
    const lines = s.split(/\r?\n/);
    const normalizedLines = lines.map((line) => {
      // Preserve leading whitespace (semantic for Markdown indentation)
      const leadingWhitespace = line.match(/^[ \t]*/)?.[0] || '';
      const rest = line.slice(leadingWhitespace.length);
      // Normalize multiple spaces/tabs to single space in content, trim trailing only
      const normalizedRest = rest.replace(/[ \t]+/g, ' ').trimEnd();
      return leadingWhitespace + normalizedRest;
    });
    let result = normalizedLines.join('\n');

    // Normalize excessive blank lines (more than 2 consecutive) to just 2
    result = result.replace(/\n{3,}/g, '\n\n');

    return result.trim();
  }

  static normalizeEmail(email: unknown): string {
    if (typeof email !== 'string') {
      return String(email).trim().toLowerCase();
    }
    return email.trim().toLowerCase();
  }

  static sanitizeObject(obj: unknown): SanitizedValue {
    if (obj === null) return null;
    if (obj === undefined) return null;
    if (typeof obj === 'string') {
      return this.sanitizeString(obj);
    }
    if (Array.isArray(obj)) {
      return obj.map((item) => this.sanitizeObject(item));
    }
    if (typeof obj === 'number' || typeof obj === 'boolean') {
      return obj;
    }
    if (typeof obj === 'object') {
      const result: Record<string, SanitizedValue> = {};
      for (const [key, value] of Object.entries(
        obj as Record<string, unknown>
      )) {
        const lowerKey = key.toLowerCase();
        if (lowerKey === 'email' && typeof value === 'string') {
          result[key] = this.normalizeEmail(value);
          continue;
        }
        if (lowerKey === 'email_address' && typeof value === 'string') {
          result[key] = this.normalizeEmail(value);
          continue;
        }
        if (lowerKey === 'email_addresses' && Array.isArray(value)) {
          result[key] = (value as unknown[]).map((v) =>
            typeof v === 'string'
              ? this.normalizeEmail(v)
              : (this.sanitizeObject(v) as SanitizedValue)
          );
          continue;
        }
        // Multiline field handling - preserve newlines for content fields
        if (MULTILINE_FIELDS.has(lowerKey) && typeof value === 'string') {
          result[key] = this.sanitizeMultilineString(value);
          continue;
        }
        result[key] = this.sanitizeObject(value);
      }
      return result as SanitizedObject;
    }
    return String(obj);
  }
}

type ToolValidator = (params: SanitizedObject) => SanitizedObject;

const toolValidators: Record<string, ToolValidator> = {
  // Universal tools with underscore names (Issue #776 Phase 0)
  records_search: (p) => {
    if (!p.resource_type) {
      throw new UniversalValidationError(
        'Missing required parameter: resource_type',
        ErrorType.USER_ERROR,
        {
          field: 'resource_type',
          suggestion: 'Specify which type of records to search',
          example: `resource_type: 'companies' | 'people' | 'records' | 'tasks'`,
        }
      );
    }
    if (p.truncate_at !== undefined) {
      if (
        typeof p.truncate_at !== 'number' ||
        !Number.isInteger(p.truncate_at) ||
        p.truncate_at < 1
      ) {
        throw new UniversalValidationError(
          'truncate_at must be a positive integer (>= 1)',
          ErrorType.USER_ERROR,
          { field: 'truncate_at', example: 'truncate_at: 20' }
        );
      }
    }
    return p;
  },
  records_get_details: (p) => {
    if (!p.resource_type) {
      throw new UniversalValidationError(
        'Missing required parameter: resource_type',
        ErrorType.USER_ERROR,
        { field: 'resource_type', example: `resource_type: 'companies'` }
      );
    }
    const hasRecordId =
      typeof p.record_id === 'string' && p.record_id.trim().length > 0;
    const hasRecordIds = p.record_ids !== undefined;
    if (hasRecordId && hasRecordIds) {
      throw new UniversalValidationError(
        'Provide either record_id or record_ids, not both',
        ErrorType.USER_ERROR,
        {
          field: 'record_ids',
          suggestion:
            'Use record_id for a single record or record_ids (1–25 IDs) for a batch lookup',
        }
      );
    }
    if (!hasRecordId && !hasRecordIds) {
      throw new UniversalValidationError(
        'Missing required parameter: record_id (or record_ids)',
        ErrorType.USER_ERROR,
        {
          field: 'record_id',
          suggestion:
            'Provide record_id for one record or record_ids (1–25 IDs) for a batch lookup',
          example: `record_id: 'comp_abc123'`,
        }
      );
    }
    if (hasRecordIds) {
      if (
        !Array.isArray(p.record_ids) ||
        p.record_ids.length < 1 ||
        p.record_ids.length > 25
      ) {
        throw new UniversalValidationError(
          'record_ids must be an array of 1 to 25 record IDs',
          ErrorType.USER_ERROR,
          {
            field: 'record_ids',
            example: `record_ids: ['550e8400-e29b-41d4-a716-446655440000']`,
          }
        );
      }
      for (const id of p.record_ids) {
        if (
          typeof id !== 'string' ||
          id.trim().length === 0 ||
          UNSAFE_IDENTIFIER_PATTERN.test(id)
        ) {
          throw new UniversalValidationError(
            'Each entry in record_ids must be a valid non-empty record ID',
            ErrorType.USER_ERROR,
            { field: 'record_ids' }
          );
        }
      }
    }
    if (p.truncate_at !== undefined) {
      if (
        typeof p.truncate_at !== 'number' ||
        !Number.isInteger(p.truncate_at) ||
        p.truncate_at < 1
      ) {
        throw new UniversalValidationError(
          'truncate_at must be a positive integer (>= 1)',
          ErrorType.USER_ERROR,
          { field: 'truncate_at', example: 'truncate_at: 20' }
        );
      }
    }
    return p;
  },
  records_get_attributes: (p) => {
    if (!p.resource_type) {
      throw new UniversalValidationError(
        'Missing required parameter: resource_type',
        ErrorType.USER_ERROR,
        {
          field: 'resource_type',
          suggestion: 'Specify which resource type to get attributes for',
          example: `resource_type: 'companies' | 'people' | 'records' | 'tasks'`,
        }
      );
    }
    return p;
  },
  records_discover_attributes: (p) => {
    if (!p.resource_type) {
      throw new UniversalValidationError(
        'Missing required parameter: resource_type',
        ErrorType.USER_ERROR,
        {
          field: 'resource_type',
          suggestion: 'Specify which resource type to discover attributes for',
          example: `resource_type: 'companies' | 'people' | 'records' | 'tasks'`,
        }
      );
    }
    return p;
  },
  records_get_info: (p) => {
    if (!p.resource_type) {
      throw new UniversalValidationError(
        'Missing required parameter: resource_type',
        ErrorType.USER_ERROR,
        { field: 'resource_type', example: `resource_type: 'companies'` }
      );
    }
    if (!p.record_id) {
      throw new UniversalValidationError(
        'Missing required parameter: record_id',
        ErrorType.USER_ERROR,
        {
          field: 'record_id',
          suggestion:
            'Provide the unique identifier of the record to get info for',
          example: `record_id: 'comp_abc123'`,
        }
      );
    }
    return p;
  },
  records_create: (p) => {
    if (!p.resource_type) {
      throw new UniversalValidationError(
        'Missing required parameter: resource_type',
        ErrorType.USER_ERROR,
        { field: 'resource_type', example: `resource_type: 'companies'` }
      );
    }
    if (!p.record_data) {
      throw new UniversalValidationError(
        'Missing required parameter: record_data',
        ErrorType.USER_ERROR,
        {
          field: 'record_data',
          suggestion: 'Provide the data for creating the new record',
          example: `record_data: { name: 'Company Name', domain: 'example.com' }`,
        }
      );
    }
    return p;
  },
  records_update: (p) => {
    // Normalize input format - use normalized result directly (no leftover fields)
    const params = RecordDataNormalizer.needsNormalization(p)
      ? (RecordDataNormalizer.normalize(p) as SanitizedObject)
      : p;
    if (!params.resource_type) {
      throw new UniversalValidationError(
        'Missing required parameter: resource_type',
        ErrorType.USER_ERROR,
        { field: 'resource_type', example: `resource_type: 'companies'` }
      );
    }
    if (!params.record_id) {
      throw new UniversalValidationError(
        'Missing required parameter: record_id',
        ErrorType.USER_ERROR,
        { field: 'record_id', example: `record_id: 'comp_abc123'` }
      );
    }
    if (!params.record_data) {
      throw new UniversalValidationError(
        'Missing required parameter: record_data',
        ErrorType.USER_ERROR,
        {
          field: 'record_data',
          suggestion: 'Provide the data to update the record with',
          example: `record_data: { name: 'Updated Name' }`,
        }
      );
    }
    if (params.resource_type === 'tasks') {
      const forbidden = ['content', 'content_markdown', 'content_plaintext'];
      if (params.record_data && typeof params.record_data === 'object') {
        const recordData = params.record_data as Record<string, unknown>;
        // Check both nesting patterns: direct and wrapped in values
        const valuesToCheck = (
          recordData.values && typeof recordData.values === 'object'
            ? recordData.values
            : recordData
        ) as Record<string, unknown>;
        for (const k of forbidden) {
          if (k in valuesToCheck) {
            throw new UniversalValidationError(
              'Task content is immutable and cannot be updated'
            );
          }
        }
      }
    }
    if (
      params.expected_values !== undefined &&
      (typeof params.expected_values !== 'object' ||
        params.expected_values === null ||
        Array.isArray(params.expected_values))
    ) {
      throw new UniversalValidationError(
        'expected_values must be an object mapping attribute slugs to expected current values',
        ErrorType.USER_ERROR,
        { field: 'expected_values' }
      );
    }
    return params;
  },
  records_delete: (p) => {
    if (!p.resource_type) {
      throw new UniversalValidationError(
        'Missing required parameter: resource_type',
        ErrorType.USER_ERROR,
        { field: 'resource_type', example: `resource_type: 'companies'` }
      );
    }
    if (!p.record_id) {
      throw new UniversalValidationError(
        'Missing required parameter: record_id',
        ErrorType.USER_ERROR,
        {
          field: 'record_id',
          suggestion: 'Provide the ID of the record to delete',
          example: `record_id: 'comp_abc123'`,
        }
      );
    }
    return p;
  },
  records_upsert: (p) => {
    if (!p.resource_type) {
      throw new UniversalValidationError(
        'Missing required parameter: resource_type',
        ErrorType.USER_ERROR,
        { field: 'resource_type', example: `resource_type: 'people'` }
      );
    }
    const match = p.match as Record<string, unknown> | undefined;
    if (
      !match ||
      typeof match !== 'object' ||
      Array.isArray(match) ||
      typeof match.attribute !== 'string' ||
      match.attribute.trim().length === 0 ||
      typeof match.value !== 'string' ||
      match.value.trim().length === 0
    ) {
      throw new UniversalValidationError(
        'Invalid or missing parameter: match',
        ErrorType.USER_ERROR,
        {
          field: 'match',
          suggestion:
            'match must be { attribute, value } with non-empty strings, used to exact-match the existing record',
          example: `match: { attribute: 'email_addresses', value: 'jane@acme.com' }`,
        }
      );
    }
    if (
      !p.values ||
      typeof p.values !== 'object' ||
      Array.isArray(p.values) ||
      Object.keys(p.values as Record<string, unknown>).length === 0
    ) {
      throw new UniversalValidationError(
        p.values
          ? 'Parameter values must be a non-empty object'
          : 'Missing required parameter: values',
        ErrorType.USER_ERROR,
        {
          field: 'values',
          suggestion: 'Attributes to set on create or update',
          example: `values: { name: 'Jane Doe' }`,
        }
      );
    }
    return p;
  },
  records_merge: (p) => {
    if (!p.resource_type) {
      throw new UniversalValidationError(
        'Missing required parameter: resource_type',
        ErrorType.USER_ERROR,
        { field: 'resource_type', example: `resource_type: 'deals'` }
      );
    }
    if (!p.record_id) {
      throw new UniversalValidationError(
        'Missing required parameter: record_id',
        ErrorType.USER_ERROR,
        { field: 'record_id', example: `record_id: 'record_uuid'` }
      );
    }
    if (!p.secondary_record_id) {
      throw new UniversalValidationError(
        'Missing required parameter: secondary_record_id',
        ErrorType.USER_ERROR,
        {
          field: 'secondary_record_id',
          example: `secondary_record_id: 'record_uuid'`,
        }
      );
    }
    for (const field of ['keep_from_leftover', 'skip_leftover_attributes']) {
      if (p[field] !== undefined && !Array.isArray(p[field])) {
        throw new UniversalValidationError(
          `${field} must be an array of attribute slugs`,
          ErrorType.USER_ERROR,
          { field }
        );
      }
    }
    if (
      p.plan_fingerprint !== undefined &&
      typeof p.plan_fingerprint !== 'string'
    ) {
      throw new UniversalValidationError(
        'plan_fingerprint must be a string from the dry-run field plan',
        ErrorType.USER_ERROR,
        { field: 'plan_fingerprint' }
      );
    }
    return p;
  },
  notes_create: (p) => {
    if (!p.resource_type) {
      throw new UniversalValidationError(
        'Missing required parameter: resource_type',
        ErrorType.USER_ERROR,
        { field: 'resource_type', example: `resource_type: 'deals'` }
      );
    }
    if (!p.record_id) {
      throw new UniversalValidationError(
        'Missing required parameter: record_id',
        ErrorType.USER_ERROR,
        {
          field: 'record_id',
          suggestion: 'Provide the ID of the record to attach the note to',
          example: `record_id: '35dfdec5-f4a6-4a53-b5e0-f0809224e156'`,
        }
      );
    }
    if (!p.title) {
      throw new UniversalValidationError(
        'Missing required parameter: title',
        ErrorType.USER_ERROR,
        {
          field: 'title',
          suggestion: 'Provide a title for the note',
          example: `title: 'Meeting notes'`,
        }
      );
    }
    if (!p.content) {
      throw new UniversalValidationError(
        'Missing required parameter: content',
        ErrorType.USER_ERROR,
        {
          field: 'content',
          suggestion: 'Provide content for the note',
          example: `content: 'Discussion about project timeline'`,
        }
      );
    }
    return p;
  },
  'get-notes': (p) => p,
  'search-notes': (p) => p,
  'update-note': (p) => {
    if (!p.note_id) {
      throw new UniversalValidationError(
        'Missing required parameter: note_id',
        ErrorType.USER_ERROR,
        {
          field: 'note_id',
          suggestion: 'Provide the ID of the note to update',
          example: `note_id: 'note_abc123'`,
        }
      );
    }
    return p;
  },
  'delete-note': (p) => {
    if (!p.note_id) {
      throw new UniversalValidationError(
        'Missing required parameter: note_id',
        ErrorType.USER_ERROR,
        {
          field: 'note_id',
          suggestion: 'Provide the ID of the note to delete',
          example: `note_id: 'note_abc123'`,
        }
      );
    }
    return p;
  },
  records_batch: (p) => {
    if (!p.resource_type) {
      throw new UniversalValidationError(
        'Missing required parameter: resource_type',
        ErrorType.USER_ERROR,
        { field: 'resource_type', example: `resource_type: 'companies'` }
      );
    }

    // Support both new flexible format (operations array) and legacy format (operation_type)
    const hasOperations =
      p.operations && Array.isArray(p.operations) && p.operations.length > 0;
    const hasLegacyFormat = p.operation_type;

    if (!hasOperations && !hasLegacyFormat) {
      throw new UniversalValidationError(
        'Missing required parameters: either "operations" array or "operation_type"',
        ErrorType.USER_ERROR,
        {
          field: 'operations',
          example: `operations: [{ operation: 'create', record_data: { name: 'Example' } }]`,
          suggestion:
            'Use either the new operations array format or legacy operation_type + records format',
        }
      );
    }

    // Validate new format
    if (hasOperations) {
      const operations = p.operations as Array<Record<string, unknown>>;
      for (let index = 0; index < operations.length; index++) {
        const op = operations[index];
        if (!op.operation) {
          throw new UniversalValidationError(
            `Missing operation type for operation at index ${index}`,
            ErrorType.USER_ERROR,
            {
              field: `operations[${index}].operation`,
              example: `operation: 'create'`,
            }
          );
        }
        if (!op.record_data) {
          throw new UniversalValidationError(
            `Missing record_data for operation at index ${index}`,
            ErrorType.USER_ERROR,
            {
              field: `operations[${index}].record_data`,
              example: `record_data: { name: 'Example' }`,
            }
          );
        }
      }
    }

    // Validate legacy format
    if (hasLegacyFormat) {
      const operationType = String(p.operation_type);
      if (['create', 'update'].includes(operationType) && !p.records) {
        throw new UniversalValidationError(
          `Missing required parameter for ${operationType} operations: records`,
          ErrorType.USER_ERROR,
          {
            field: 'records',
            suggestion: `Provide an array of record data for ${operationType} operations`,
            example: `records: [{ name: 'Company 1' }, { name: 'Company 2' }]`,
          }
        );
      }
      if (['delete', 'get'].includes(operationType) && !p.record_ids) {
        throw new UniversalValidationError(
          `Missing required parameter for ${operationType} operations: record_ids`,
          ErrorType.USER_ERROR,
          {
            field: 'record_ids',
            suggestion: `Provide an array of record IDs for ${operationType} operations`,
            example: `record_ids: ['comp_abc123', 'comp_def456']`,
          }
        );
      }
    }
    return p;
  },
  notes_get: (p) => {
    if (!p.note_id || typeof p.note_id !== 'string' || !p.note_id.trim()) {
      throw new UniversalValidationError(
        'Missing required parameter: note_id',
        ErrorType.USER_ERROR,
        {
          field: 'note_id',
          suggestion:
            'Provide the UUID of the note to retrieve (use notes_list to find note IDs)',
          example: `note_id: 'ff3f3bd4-40f4-4f80-8187-cd02385af424'`,
        }
      );
    }
    return p;
  },
  notes_update: (p) => {
    if (!p.note_id || typeof p.note_id !== 'string' || !p.note_id.trim()) {
      throw new UniversalValidationError(
        'Missing required parameter: note_id',
        ErrorType.USER_ERROR,
        {
          field: 'note_id',
          suggestion:
            'Provide the UUID of the note to update (use notes_list to find note IDs)',
          example: `note_id: 'ff3f3bd4-40f4-4f80-8187-cd02385af424'`,
        }
      );
    }
    const hasTitle = p.title !== undefined && p.title !== null;
    const hasContent = p.content !== undefined && p.content !== null;
    if (!hasTitle && !hasContent) {
      throw new UniversalValidationError(
        'Missing update fields: provide at least one of title or content',
        ErrorType.USER_ERROR,
        {
          field: 'content',
          suggestion:
            'Provide title, content, or both. Omitted fields remain untouched.',
          example: `title: 'Updated Summary', content: 'Updated note body'`,
        }
      );
    }
    if (p.format !== undefined && p.format !== null) {
      if (!hasContent) {
        throw new UniversalValidationError(
          'format can only be specified when updating content',
          ErrorType.USER_ERROR,
          {
            field: 'format',
            suggestion:
              'Provide content alongside format, or omit format to update only the title.',
          }
        );
      }
      if (p.format !== 'plaintext' && p.format !== 'markdown') {
        throw new UniversalValidationError(
          `Invalid format: must be "plaintext" or "markdown". Got: ${String(p.format)}`,
          ErrorType.USER_ERROR,
          {
            field: 'format',
            suggestion: 'Use "plaintext" or "markdown".',
          }
        );
      }
    }
    return p;
  },
  notes_list: (p) => {
    const candidateParams = p as Record<string, unknown>;
    if (!p.record_id && typeof candidateParams.parent_record_id === 'string') {
      p.record_id = candidateParams.parent_record_id;
    }
    if (p.record_id && !p.resource_type) {
      throw new UniversalValidationError(
        'Missing required parameter: resource_type when record_id is provided',
        ErrorType.USER_ERROR,
        {
          field: 'resource_type',
          suggestion:
            'Supply resource_type alongside record_id, or omit both to list workspace-wide notes.',
          example: `resource_type: 'companies'`,
        }
      );
    }
    return p;
  },
  records_get_attribute_options: (p) => {
    const resourceType = String(p.resource_type ?? '')
      .trim()
      .toLowerCase();
    const listId = typeof p.list_id === 'string' ? p.list_id.trim() : undefined;

    if (resourceType === UniversalResourceType.LISTS) {
      if (!listId || UNSAFE_IDENTIFIER_PATTERN.test(listId)) {
        throw new UniversalValidationError(
          listId
            ? 'Invalid parameter: list_id'
            : 'Missing required parameter: list_id when resource_type is "lists"',
          ErrorType.USER_ERROR,
          {
            field: 'list_id',
            suggestion:
              'Provide the list UUID or API slug (use lists_list to discover lists).',
            example: `list_id: 'sales-pipeline'`,
          }
        );
      }
      p.list_id = listId;
    } else if (
      p.list_id !== undefined &&
      p.list_id !== null &&
      p.list_id !== ''
    ) {
      throw new UniversalValidationError(
        'list_id is only valid when resource_type is "lists"',
        ErrorType.USER_ERROR,
        {
          field: 'list_id',
          suggestion:
            'Set resource_type to "lists" when passing list_id, or omit list_id for object attributes.',
        }
      );
    }

    return p;
  },
};

const TOOLS_WITH_DYNAMIC_RESOURCE_TYPES = new Set([
  'records_search',
  'records_search_advanced',
  'records_search_by_timeframe',
  'records_get_details',
  'records_create',
  'records_update',
  'records_upsert',
  'records_delete',
  'records_merge',
]);

const TOOLS_WITH_OPEN_SCHEMA_TARGETS = new Set([
  'records_get_attribute_options',
  'notes_list',
  'records_merge',
]);

const UNSAFE_IDENTIFIER_PATTERN = /[/?#\\]|\.\./;

function validateOpenSchemaResourceType(
  resourceType: string,
  toolName?: string
): string {
  const normalized = resourceType.trim().toLowerCase();
  if (!normalized || UNSAFE_IDENTIFIER_PATTERN.test(normalized)) {
    throw new UniversalValidationError(
      `Invalid resource_type: '${resourceType}'`,
      ErrorType.USER_ERROR,
      {
        field: 'resource_type',
        suggestion:
          'Provide a standard object (companies, people, deals, tasks), a custom object API slug or UUID, or "lists".',
        httpStatusCode: HttpStatusCode.UNPROCESSABLE_ENTITY,
      }
    );
  }
  if (
    toolName === 'records_get_attribute_options' &&
    normalized === UniversalResourceType.NOTES
  ) {
    throw new UniversalValidationError(
      'notes does not support attribute options.',
      ErrorType.USER_ERROR,
      {
        field: 'resource_type',
        suggestion:
          'Use a standard object, custom object slug, or "lists" with list_id.',
        httpStatusCode: HttpStatusCode.UNPROCESSABLE_ENTITY,
      }
    );
  }
  return normalized;
}

function validateStandardResourceType(resourceType: string): string {
  if (
    !Object.values(UniversalResourceType).includes(
      resourceType as UniversalResourceType
    )
  ) {
    const suggestion = suggestResourceType(resourceType);
    const validTypes = Object.values(UniversalResourceType).join(', ');
    throw new UniversalValidationError(
      `Invalid resource_type: '${resourceType}'`,
      ErrorType.USER_ERROR,
      {
        field: 'resource_type',
        suggestion: suggestion ? `Did you mean '${suggestion}'?` : undefined,
        example: `Expected one of: ${validTypes}`,
        httpStatusCode: HttpStatusCode.UNPROCESSABLE_ENTITY,
      }
    );
  }

  return resourceType;
}

function validateDynamicSearchResourceType(resourceType: string): string {
  try {
    return canonicalizeResourceType(resourceType);
  } catch {
    const suggestion = suggestResourceType(resourceType);
    const validTypes = getValidResourceTypes().join(', ');
    throw new UniversalValidationError(
      `Invalid resource_type: '${resourceType}'. Expected one of: ${validTypes}`,
      ErrorType.USER_ERROR,
      {
        field: 'resource_type',
        suggestion: suggestion ? `Did you mean '${suggestion}'?` : undefined,
        example: `Expected one of: ${validTypes}`,
        httpStatusCode: HttpStatusCode.UNPROCESSABLE_ENTITY,
      }
    );
  }
}

export function validateUniversalToolParams(
  toolName: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  params: any
): any /* eslint-disable-line @typescript-eslint/no-explicit-any */ {
  // Aliases share the canonical tool's validator. Resolution does not rewrite
  // the payload; resource_type and other fields stay caller-supplied.
  const resolvedName = resolveToolName(toolName).name;
  const sanitizedValue = InputSanitizer.sanitizeObject(params);
  if (
    !sanitizedValue ||
    typeof sanitizedValue !== 'object' ||
    Array.isArray(sanitizedValue)
  ) {
    throw new UniversalValidationError(
      'Invalid parameters: expected an object',
      ErrorType.USER_ERROR,
      {
        suggestion: 'Provide parameters as an object',
        example: '{ resource_type: "companies", ... }',
        httpStatusCode: HttpStatusCode.UNPROCESSABLE_ENTITY,
      }
    );
  }
  const sanitizedParams = sanitizedValue as SanitizedObject;
  if (
    ['records_search_by_timeframe', 'records_search_by_relationship'].includes(
      resolvedName
    )
  ) {
    for (const field of [
      'query',
      'filters',
      'sort',
      'sort_by',
      'sort_order',
      'fields',
      'match_type',
    ]) {
      if (sanitizedParams[field] != null) {
        throw new UniversalValidationError(
          `${resolvedName} does not support additional ${field}.`,
          ErrorType.USER_ERROR,
          { field }
        );
      }
    }
  }

  validatePaginationParams(sanitizedParams);
  validateIdFields(sanitizedParams);
  if (sanitizedParams.resource_type) {
    const resourceType = String(sanitizedParams.resource_type);
    sanitizedParams.resource_type = TOOLS_WITH_OPEN_SCHEMA_TARGETS.has(
      resolvedName
    )
      ? validateOpenSchemaResourceType(resourceType, toolName)
      : TOOLS_WITH_DYNAMIC_RESOURCE_TYPES.has(resolvedName)
        ? validateDynamicSearchResourceType(resourceType)
        : validateStandardResourceType(resourceType);
  }
  // Advanced and batch searches share the records_search required-field
  // validator. The operation discriminant stays records_search; only the
  // advertised tool name changed. Other tools use a validator keyed by
  // their canonical name.
  const readValidatorNames: Record<string, string> = {
    records_search_advanced: 'records_search',
    records_search_by_timeframe: 'records_search',
    records_batch_search: 'records_search',
  };
  const requiredReadFields: Record<string, readonly string[]> = {
    records_get_attribute_options: getAttributeOptionsSchema.required,
    records_get_interactions: getRecordInteractionsSchema.required,
    records_search_by_relationship: searchByRelationshipSchema.required,
    records_search_by_content: searchByContentSchema.required,
  };
  for (const field of requiredReadFields[resolvedName] ?? []) {
    const value = sanitizedParams[field];
    if (value === undefined || value === null || value === '') {
      throw new UniversalValidationError(
        `Missing required parameter: ${field}`,
        ErrorType.USER_ERROR,
        { field }
      );
    }
  }
  const validator =
    toolValidators[readValidatorNames[resolvedName] ?? resolvedName];
  if (validator) return validator(sanitizedParams);
  return sanitizedParams;
}
