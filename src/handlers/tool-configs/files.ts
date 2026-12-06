import type { Tool } from '@modelcontextprotocol/server';
import { z } from 'zod';
import {
  FileReadError,
  fileData,
  fileDownloadData,
  getFile,
  getFileDownload,
  listFiles,
  type FileData,
  type FileDownloadData,
} from '@/api/operations/files.js';
import { TOOL_NAMES } from '@/constants/tool-names.js';
import type { ToolConfig } from '@/handlers/tool-types.js';
import { defineOperationTool } from '@/handlers/tools/operation-descriptor.js';
import { boundedPaginationMetadata } from '@/handlers/tools/result-cursor.js';
import {
  collection,
  resultContract,
  singular,
} from '@/handlers/tools/result-schemas.js';
import { createErrorResult } from '@/utils/error-handler.js';

const fileExample = 'aa1dc1d9-93ac-4c6c-987e-16b6eea9aab2';
const recordExample = 'bf071e1f-6035-429d-b874-d83ea64ea13b';

function parseArgs<T>(schema: z.ZodType<T>, args: unknown): T {
  const result = schema.safeParse(args);
  if (result.success) return result.data;
  const field = result.error.issues[0]?.path[0];
  throw new FileReadError(
    400,
    field
      ? `Invalid or missing ${String(field)}. Check the tool input schema.`
      : 'Invalid arguments. Check the tool input schema.'
  );
}

function formatFallback(
  error: unknown,
  context: string,
  fallbackText: string
): string {
  const err = error instanceof Error ? error : new Error(String(error));
  const payload = createErrorResult(err, context, 'FORMAT') as {
    content?: Array<{ text?: string }>;
  };
  const message = payload.content?.[0]?.text;
  return typeof message === 'string' && message.length > 0
    ? message
    : fallbackText;
}

export function formatFilesListResult(result: unknown): string {
  try {
    const envelope = result as { data?: FileData[] };
    const items = Array.isArray(envelope?.data) ? envelope.data : null;
    if (!items) throw new Error('Invalid files payload');
    if (items.length === 0) return 'Found 0 files.';
    const lines = items.map(
      (f, idx) =>
        `${idx + 1}. ${f.name || '(unnamed)'} (${f.mime_type || 'unknown'}, ${f.size_bytes ?? 'unknown'} bytes, id: ${f.file_id})`
    );
    return `Found ${items.length} file(s):\n${lines.join('\n')}`;
  } catch (error) {
    return formatFallback(error, 'files_list#format', 'Error formatting files');
  }
}

export function formatFileDetailResult(result: unknown): string {
  try {
    const envelope = result as { data?: FileData };
    const f = envelope?.data;
    if (!f || typeof f.file_id !== 'string') {
      throw new Error('Invalid file payload');
    }
    return `File "${f.name || '(unnamed)'}" (id: ${f.file_id}, type: ${f.mime_type || 'unknown'}, size: ${f.size_bytes ?? 'unknown'} bytes, parent: ${f.parent_object ?? 'none'}/${f.parent_record_id ?? 'none'}).`;
  } catch (error) {
    return formatFallback(error, 'files_get#format', 'Error formatting file');
  }
}

export function formatFileDownloadResult(result: unknown): string {
  try {
    const envelope = result as { data?: FileDownloadData };
    const d = envelope?.data;
    if (!d || typeof d.file_id !== 'string') {
      throw new Error('Invalid file download payload');
    }
    return d.download_url
      ? `Download metadata retrieved for file ${d.file_id}${d.expires_at ? ` (expires ${d.expires_at})` : ''}.`
      : `No download URL exposed for file ${d.file_id}.`;
  } catch (error) {
    return formatFallback(
      error,
      'files_get_download#format',
      'Error formatting file download metadata'
    );
  }
}

function defineFileReadTool<T>({
  name,
  capability,
  constraints,
  recovery,
  alternatives,
  input,
  example,
  contract,
  execute,
  formatResult,
}: {
  name: string;
  capability: string;
  constraints: string;
  recovery: string;
  alternatives: string[];
  input: z.ZodType<T>;
  example: unknown;
  contract: ReturnType<typeof resultContract>;
  execute: (args: T) => Promise<unknown>;
  formatResult: (result: unknown) => string;
}) {
  const config = {
    name,
    ...contract,
    handler: (args: unknown) => execute(parseArgs(input, args)),
    structuredOutput: (result: Record<string, unknown>) => result,
    formatResult,
  } satisfies ToolConfig;

  const jsonSchema = z.toJSONSchema(input, { target: 'draft-7', io: 'input' });
  const definition = defineOperationTool({
    name,
    inputSchema: {
      ...jsonSchema,
      examples: [example],
    } as Tool['inputSchema'],
    facts: {
      operation: {
        action: 'read',
        resourceTypes: ['files'],
        customObjectSlugs: true,
        authRequired: true,
        readOnly: true,
        destructive: false,
        idempotent: true,
        pagination: {
          kind: 'none',
          supported: false,
          cap: null,
        },
      },
      guidance: {
        capability,
        boundaries:
          'upload, overwrite, or delete files (read-only v1 surface).',
        constraints,
        recovery,
        alternatives,
      },
    },
  });
  return { config, definition };
}

const filesListTool = defineFileReadTool({
  name: TOOL_NAMES.FILES_LIST,
  capability:
    'List attached file metadata from Attio (optionally filtered by object and record_id) via GET /v2/files.',
  constraints:
    'Read-only v1 surface (excludes upload/delete). Requires file:read scope and Files API access.',
  recovery:
    'Verify file:read scope and that the Files API is enabled for your workspace.',
  alternatives: ['files_get', 'files_get_download'],
  input: z.strictObject({
    object: z
      .string()
      .trim()
      .min(1)
      .max(128)
      .optional()
      .describe('Optional parent object slug or UUID.'),
    record_id: z
      .guid()
      .optional()
      .describe('Optional parent record UUID (requires object).'),
    limit: z.number().int().min(1).max(100).default(20),
    offset: z.number().int().min(0).optional(),
  }),
  example: { object: 'companies', record_id: recordExample, limit: 10 },
  contract: resultContract(collection(fileData).required({ pagination: true })),
  formatResult: formatFilesListResult,
  execute: async (args) => {
    const { data } = await listFiles(args);
    return {
      data,
      count: data.length,
      next_cursor: null,
      pagination: boundedPaginationMetadata(false),
    };
  },
});

const filesGetTool = defineFileReadTool({
  name: TOOL_NAMES.FILES_GET,
  capability:
    'Retrieve normalized metadata for a single Attio file by UUID via GET /v2/files/{file_id}.',
  constraints: 'Read-only. Requires a valid file_id UUID and file:read scope.',
  recovery: 'Find valid file_id UUIDs with files_list.',
  alternatives: ['files_list', 'files_get_download'],
  input: z.strictObject({
    file_id: z.guid().describe('Attio file UUID.'),
  }),
  example: { file_id: fileExample },
  contract: resultContract(singular(fileData)),
  formatResult: formatFileDetailResult,
  execute: ({ file_id }) => getFile(file_id),
});

const filesGetDownloadTool = defineFileReadTool({
  name: TOOL_NAMES.FILES_GET_DOWNLOAD,
  capability:
    'Retrieve download metadata (URL and expiry where exposed) for an Attio file by UUID via GET /v2/files/{file_id}/download.',
  constraints:
    'Read-only. Requires a valid file_id UUID and file:read scope. Download URLs may be short-lived.',
  recovery:
    'Inspect file metadata via files_get if download metadata is unavailable.',
  alternatives: ['files_get', 'files_list'],
  input: z.strictObject({
    file_id: z.guid().describe('Attio file UUID.'),
  }),
  example: { file_id: fileExample },
  contract: resultContract(singular(fileDownloadData)),
  formatResult: formatFileDownloadResult,
  execute: ({ file_id }) => getFileDownload(file_id),
});

const fileTools = [filesListTool, filesGetTool, filesGetDownloadTool];

export const fileToolConfigs = Object.fromEntries(
  fileTools.map(({ config }) => [config.name, config])
);
export const fileToolDefinitions = fileTools.map(
  ({ definition }) => definition
);
