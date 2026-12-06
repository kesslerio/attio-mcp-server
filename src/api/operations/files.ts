import { z } from 'zod';
import { createAttioClient } from '@/api/attio-client.js';
import { callWithRetry } from '@/api/operations/retry.js';
import { getErrorStatus } from '@/utils/error-utilities.js';
import { isValidUUID } from '@/utils/validation/uuid-validation.js';

const UNSAFE_IDENTIFIER_PATTERN = /[/?#\\]|\.\./;

const rawFile = z
  .object({
    id: z.object({
      workspace_id: z.string().optional(),
      file_id: z.string(),
    }),
    name: z.string().nullable().optional(),
    filename: z.string().nullable().optional(),
    mime_type: z.string().nullable().optional(),
    content_type: z.string().nullable().optional(),
    size: z.number().int().nonnegative().nullable().optional(),
    size_bytes: z.number().int().nonnegative().nullable().optional(),
    storage_provider: z.string().nullable().optional(),
    object_id: z.string().nullable().optional(),
    object_slug: z.string().nullable().optional(),
    record_id: z.string().nullable().optional(),
    created_at: z.string().nullable().optional(),
    download_url: z.string().nullable().optional(),
  })
  .passthrough();

const rawFileList = z.object({
  data: z.array(rawFile),
});

const rawFileDetail = z.object({
  data: rawFile,
});

const rawDownloadDetail = z
  .object({
    data: z
      .object({
        download_url: z.string().nullable().optional(),
        url: z.string().nullable().optional(),
        expires_at: z.string().nullable().optional(),
      })
      .passthrough()
      .optional(),
    download_url: z.string().nullable().optional(),
    url: z.string().nullable().optional(),
    expires_at: z.string().nullable().optional(),
  })
  .passthrough();

export const fileData = z.strictObject({
  file_id: z.string(),
  workspace_id: z.string().nullable(),
  name: z.string().nullable(),
  mime_type: z.string().nullable(),
  size_bytes: z.number().int().nonnegative().nullable(),
  storage_provider: z.string().nullable(),
  parent_object: z.string().nullable(),
  parent_record_id: z.string().nullable(),
  created_at: z.string().nullable(),
  download_url: z.string().nullable(),
});

export const fileDownloadData = z.strictObject({
  file_id: z.string(),
  download_url: z.string().nullable(),
  expires_at: z.string().nullable(),
});

export type FileData = z.infer<typeof fileData>;
export type FileDownloadData = z.infer<typeof fileDownloadData>;

export interface ListFilesParams {
  object?: string;
  record_id?: string;
  limit?: number;
  offset?: number;
}

/**
 * Authored wire-safe error for Attio Files API lookups.
 * Provides targeted guidance when Files API is beta-gated or unavailable.
 */
export class FileReadError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
    this.name = 'FileReadError';
  }
}

function assertValidUuid(value: string, fieldName: string): string {
  const trimmed = value.trim();
  if (!isValidUUID(trimmed)) {
    throw new FileReadError(400, `Invalid ${fieldName}. Provide a valid UUID.`);
  }
  return trimmed.toLowerCase();
}

function normalizeFile(raw: z.infer<typeof rawFile>): FileData {
  return {
    file_id: raw.id.file_id,
    workspace_id: raw.id.workspace_id ?? null,
    name: raw.name ?? raw.filename ?? null,
    mime_type: raw.mime_type ?? raw.content_type ?? null,
    size_bytes: raw.size_bytes ?? raw.size ?? null,
    storage_provider: raw.storage_provider ?? null,
    parent_object: raw.object_slug ?? raw.object_id ?? null,
    parent_record_id: raw.record_id ?? null,
    created_at: raw.created_at ?? null,
    download_url: raw.download_url ?? null,
  };
}

function resolveStatus(error: unknown): number | undefined {
  const fromUtil = getErrorStatus(error);
  if (fromUtil !== undefined) return fromUtil;
  if (error && typeof error === 'object' && 'response' in error) {
    const resp = (error as { response?: { status?: unknown } }).response;
    if (typeof resp?.status === 'number' && Number.isFinite(resp.status)) {
      return resp.status;
    }
  }
  return undefined;
}

const fileErrors: Record<number, string | undefined> = {
  400: 'Attio rejected the file lookup. Check object, record_id, or file_id parameters.',
  401: 'Attio rejected this credential. Reconnect with a valid credential.',
  403: 'Attio denied this file lookup. Verify file:read scope and that the Files API is enabled for your workspace.',
  404: 'Requested file not found, or the Files API surface is not enabled on this workspace/plan.',
  429: 'Attio rate-limited this file lookup. Retry shortly.',
  501: 'The Attio Files API endpoint is not yet enabled for this workspace.',
};

async function getFileEndpoint(
  path: string,
  params?: Record<string, unknown>
): Promise<unknown> {
  const client = createAttioClient({
    bypassCache: true,
    interceptors: { enableDiagnostics: false },
  });
  try {
    const response = await callWithRetry(
      () => client.get<unknown>(path, { params }),
      undefined,
      { uncertainMutation: false }
    );
    return response.data;
  } catch (error) {
    const status = resolveStatus(error);
    const message = status === undefined ? undefined : fileErrors[status];
    throw new FileReadError(
      status ?? 502,
      message ??
        'Attio could not complete the file lookup. The Files API may be beta-gated or temporarily unavailable.'
    );
  }
}

export async function listFiles(
  params: ListFilesParams = {}
): Promise<{ data: FileData[] }> {
  const hasObject = params.object !== undefined;
  const hasRecord = params.record_id !== undefined;
  if (hasRecord && !hasObject) {
    throw new FileReadError(
      400,
      'Supply object alongside record_id when filtering files by record.'
    );
  }

  const query: Record<string, unknown> = {};
  if (params.object !== undefined) {
    const trimmed = params.object.trim();
    if (!trimmed || UNSAFE_IDENTIFIER_PATTERN.test(trimmed)) {
      throw new FileReadError(400, 'Invalid object slug or UUID.');
    }
    query.object = trimmed;
  }
  if (params.record_id !== undefined) {
    query.record_id = assertValidUuid(params.record_id, 'record_id');
  }
  if (params.limit !== undefined) query.limit = params.limit;
  if (params.offset !== undefined) query.offset = params.offset;

  const parsed = rawFileList.safeParse(
    await getFileEndpoint(
      '/files',
      Object.keys(query).length > 0 ? query : undefined
    )
  );
  if (!parsed.success) {
    throw new FileReadError(
      502,
      'Attio returned unexpected file list metadata. Retry later.'
    );
  }
  return { data: parsed.data.data.map(normalizeFile) };
}

export async function getFile(fileId: string): Promise<{ data: FileData }> {
  const id = assertValidUuid(fileId, 'file_id');
  const parsed = rawFileDetail.safeParse(await getFileEndpoint(`/files/${id}`));
  if (!parsed.success) {
    throw new FileReadError(
      502,
      'Attio returned unexpected file metadata. Retry later.'
    );
  }
  return { data: normalizeFile(parsed.data.data) };
}

export async function getFileDownload(
  fileId: string
): Promise<{ data: FileDownloadData }> {
  const id = assertValidUuid(fileId, 'file_id');
  const parsed = rawDownloadDetail.safeParse(
    await getFileEndpoint(`/files/${id}/download`)
  );
  if (!parsed.success) {
    throw new FileReadError(
      502,
      'Attio returned unexpected file download metadata. Retry later.'
    );
  }
  const inner = parsed.data.data ?? parsed.data;
  return {
    data: {
      file_id: id,
      download_url: inner.download_url ?? inner.url ?? null,
      expires_at: inner.expires_at ?? null,
    },
  };
}
