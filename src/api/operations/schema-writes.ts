/**
 * Attio REST v2 Schema & Attribute Write operations (#1426).
 *
 * Wraps creating and updating attributes, select options, and pipeline statuses
 * on Attio objects (`objects`) and lists (`lists`):
 * - POST/PATCH /v2/{target}/{identifier}/attributes
 * - POST/PATCH /v2/{target}/{identifier}/attributes/{attribute}/options
 * - POST/PATCH /v2/{target}/{identifier}/attributes/{attribute}/statuses
 */

import { z } from 'zod';
import { getLazyAttioClient } from '@/api/lazy-client.js';

export class SchemaWriteOperationError extends Error {
  readonly status: number;
  readonly statusCode: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'SchemaWriteOperationError';
    this.status = status;
    this.statusCode = status;
  }
}

const SAFE_SEGMENT_PATTERN = /^[A-Za-z0-9_-]+$/;

function assertSafeSegment(value: string, label: string): void {
  if (!SAFE_SEGMENT_PATTERN.test(value)) {
    throw new SchemaWriteOperationError(
      400,
      `Invalid ${label} "${value}". Expected an Attio slug or UUID containing only letters, digits, underscores, or hyphens.`
    );
  }
}

export const schemaTargetSchema = z
  .enum(['objects', 'lists'])
  .describe('Target container type: "objects" or "lists".');

export const attributeResultDataSchema = z.strictObject({
  attribute_id: z.string(),
  api_slug: z.string(),
  title: z.string(),
  type: z.string(),
  target: z.enum(['objects', 'lists']),
  identifier: z.string(),
  is_required: z.boolean().nullable(),
  is_unique: z.boolean().nullable(),
  is_multiselect: z.boolean().nullable(),
  is_archived: z.boolean().nullable(),
});

export const selectOptionResultDataSchema = z.strictObject({
  option_id: z.string(),
  title: z.string(),
  is_archived: z.boolean(),
  target: z.enum(['objects', 'lists']),
  identifier: z.string(),
  attribute: z.string(),
});

export const statusResultDataSchema = z.strictObject({
  status_id: z.string(),
  title: z.string(),
  is_archived: z.boolean(),
  celebration_enabled: z.boolean().nullable(),
  target_time_in_status: z.string().nullable(),
  target: z.enum(['objects', 'lists']),
  identifier: z.string(),
  attribute: z.string(),
});

export type AttributeResultData = z.infer<typeof attributeResultDataSchema>;
export type SelectOptionResultData = z.infer<
  typeof selectOptionResultDataSchema
>;
export type StatusResultData = z.infer<typeof statusResultDataSchema>;

function normalizeAttribute(
  raw: Record<string, unknown>,
  target: 'objects' | 'lists',
  identifier: string
): AttributeResultData {
  const idObj = raw.id as Record<string, unknown> | string | undefined;
  const attributeId =
    typeof idObj === 'string'
      ? idObj
      : typeof idObj?.attribute_id === 'string'
        ? idObj.attribute_id
        : '';
  return {
    attribute_id: attributeId,
    api_slug: typeof raw.api_slug === 'string' ? raw.api_slug : '',
    title: typeof raw.title === 'string' ? raw.title : '',
    type: typeof raw.type === 'string' ? raw.type : 'unknown',
    target,
    identifier,
    is_required: typeof raw.is_required === 'boolean' ? raw.is_required : null,
    is_unique: typeof raw.is_unique === 'boolean' ? raw.is_unique : null,
    is_multiselect:
      typeof raw.is_multiselect === 'boolean' ? raw.is_multiselect : null,
    is_archived: typeof raw.is_archived === 'boolean' ? raw.is_archived : null,
  };
}

function normalizeSelectOption(
  raw: Record<string, unknown>,
  target: 'objects' | 'lists',
  identifier: string,
  attribute: string
): SelectOptionResultData {
  const idObj = raw.id as Record<string, unknown> | string | undefined;
  const optionId =
    typeof idObj === 'string'
      ? idObj
      : typeof idObj?.option_id === 'string'
        ? idObj.option_id
        : '';
  return {
    option_id: optionId,
    title: typeof raw.title === 'string' ? raw.title : '',
    is_archived: Boolean(raw.is_archived),
    target,
    identifier,
    attribute,
  };
}

function normalizeStatus(
  raw: Record<string, unknown>,
  target: 'objects' | 'lists',
  identifier: string,
  attribute: string
): StatusResultData {
  const idObj = raw.id as Record<string, unknown> | string | undefined;
  const statusId =
    typeof idObj === 'string'
      ? idObj
      : typeof idObj?.status_id === 'string'
        ? idObj.status_id
        : '';
  return {
    status_id: statusId,
    title: typeof raw.title === 'string' ? raw.title : '',
    is_archived: Boolean(raw.is_archived),
    celebration_enabled:
      typeof raw.celebration_enabled === 'boolean'
        ? raw.celebration_enabled
        : null,
    target_time_in_status:
      typeof raw.target_time_in_status === 'string'
        ? raw.target_time_in_status
        : null,
    target,
    identifier,
    attribute,
  };
}

export async function createSchemaAttribute(params: {
  target: 'objects' | 'lists';
  identifier: string;
  title: string;
  api_slug: string;
  type: string;
  description?: string;
  is_required?: boolean;
  is_unique?: boolean;
  is_multiselect?: boolean;
  config?: Record<string, unknown>;
}): Promise<AttributeResultData> {
  assertSafeSegment(params.identifier, 'identifier');
  assertSafeSegment(params.api_slug, 'api_slug');

  const data: Record<string, unknown> = {
    title: params.title,
    api_slug: params.api_slug,
    type: params.type,
    description: params.description ?? '',
    is_required: params.is_required ?? false,
    is_unique: params.is_unique ?? false,
    is_multiselect: params.is_multiselect ?? false,
    config: params.config ?? {},
  };

  const client = getLazyAttioClient();
  const response = await client.post(
    `/${params.target}/${encodeURIComponent(params.identifier)}/attributes`,
    { data }
  );
  const raw = (response?.data?.data ?? {}) as Record<string, unknown>;
  return normalizeAttribute(raw, params.target, params.identifier);
}

export async function updateSchemaAttribute(params: {
  target: 'objects' | 'lists';
  identifier: string;
  attribute: string;
  title?: string;
  api_slug?: string;
  description?: string;
  is_required?: boolean;
  is_unique?: boolean;
  is_archived?: boolean;
  config?: Record<string, unknown>;
}): Promise<AttributeResultData> {
  assertSafeSegment(params.identifier, 'identifier');
  assertSafeSegment(params.attribute, 'attribute');
  if (params.api_slug !== undefined) {
    assertSafeSegment(params.api_slug, 'api_slug');
  }

  const data: Record<string, unknown> = {};
  if (params.title !== undefined) data.title = params.title;
  if (params.api_slug !== undefined) data.api_slug = params.api_slug;
  if (params.description !== undefined) data.description = params.description;
  if (params.is_required !== undefined) data.is_required = params.is_required;
  if (params.is_unique !== undefined) data.is_unique = params.is_unique;
  if (params.is_archived !== undefined) data.is_archived = params.is_archived;
  if (params.config !== undefined) data.config = params.config;

  if (Object.keys(data).length === 0) {
    throw new SchemaWriteOperationError(
      400,
      'Provide at least one field to update on the attribute.'
    );
  }

  const client = getLazyAttioClient();
  const response = await client.patch(
    `/${params.target}/${encodeURIComponent(params.identifier)}/attributes/${encodeURIComponent(params.attribute)}`,
    { data }
  );
  const raw = (response?.data?.data ?? {}) as Record<string, unknown>;
  return normalizeAttribute(raw, params.target, params.identifier);
}

export async function createAttributeSelectOption(params: {
  target: 'objects' | 'lists';
  identifier: string;
  attribute: string;
  title: string;
}): Promise<SelectOptionResultData> {
  assertSafeSegment(params.identifier, 'identifier');
  assertSafeSegment(params.attribute, 'attribute');

  const client = getLazyAttioClient();
  const response = await client.post(
    `/${params.target}/${encodeURIComponent(params.identifier)}/attributes/${encodeURIComponent(params.attribute)}/options`,
    { data: { title: params.title } }
  );
  const raw = (response?.data?.data ?? {}) as Record<string, unknown>;
  return normalizeSelectOption(
    raw,
    params.target,
    params.identifier,
    params.attribute
  );
}

export async function updateAttributeSelectOption(params: {
  target: 'objects' | 'lists';
  identifier: string;
  attribute: string;
  option: string;
  title?: string;
  is_archived?: boolean;
}): Promise<SelectOptionResultData> {
  assertSafeSegment(params.identifier, 'identifier');
  assertSafeSegment(params.attribute, 'attribute');
  assertSafeSegment(params.option, 'option');

  const data: Record<string, unknown> = {};
  if (params.title !== undefined) data.title = params.title;
  if (params.is_archived !== undefined) data.is_archived = params.is_archived;
  if (Object.keys(data).length === 0) {
    throw new SchemaWriteOperationError(
      400,
      'Provide at least one of title or is_archived to update the select option.'
    );
  }

  const client = getLazyAttioClient();
  const response = await client.patch(
    `/${params.target}/${encodeURIComponent(params.identifier)}/attributes/${encodeURIComponent(params.attribute)}/options/${encodeURIComponent(params.option)}`,
    { data }
  );
  const raw = (response?.data?.data ?? {}) as Record<string, unknown>;
  return normalizeSelectOption(
    raw,
    params.target,
    params.identifier,
    params.attribute
  );
}

export async function createAttributeStatus(params: {
  target: 'objects' | 'lists';
  identifier: string;
  attribute: string;
  title: string;
  celebration_enabled?: boolean;
  target_time_in_status?: string | null;
}): Promise<StatusResultData> {
  assertSafeSegment(params.identifier, 'identifier');
  assertSafeSegment(params.attribute, 'attribute');

  const data: Record<string, unknown> = { title: params.title };
  if (params.celebration_enabled !== undefined) {
    data.celebration_enabled = params.celebration_enabled;
  }
  if (params.target_time_in_status !== undefined) {
    data.target_time_in_status = params.target_time_in_status;
  }

  const client = getLazyAttioClient();
  const response = await client.post(
    `/${params.target}/${encodeURIComponent(params.identifier)}/attributes/${encodeURIComponent(params.attribute)}/statuses`,
    { data }
  );
  const raw = (response?.data?.data ?? {}) as Record<string, unknown>;
  return normalizeStatus(
    raw,
    params.target,
    params.identifier,
    params.attribute
  );
}

export async function updateAttributeStatus(params: {
  target: 'objects' | 'lists';
  identifier: string;
  attribute: string;
  status: string;
  title?: string;
  is_archived?: boolean;
  celebration_enabled?: boolean;
  target_time_in_status?: string | null;
}): Promise<StatusResultData> {
  assertSafeSegment(params.identifier, 'identifier');
  assertSafeSegment(params.attribute, 'attribute');
  assertSafeSegment(params.status, 'status');

  const data: Record<string, unknown> = {};
  if (params.title !== undefined) data.title = params.title;
  if (params.is_archived !== undefined) data.is_archived = params.is_archived;
  if (params.celebration_enabled !== undefined) {
    data.celebration_enabled = params.celebration_enabled;
  }
  if (params.target_time_in_status !== undefined) {
    data.target_time_in_status = params.target_time_in_status;
  }
  if (Object.keys(data).length === 0) {
    throw new SchemaWriteOperationError(
      400,
      'Provide at least one field to update on the status.'
    );
  }

  const client = getLazyAttioClient();
  const response = await client.patch(
    `/${params.target}/${encodeURIComponent(params.identifier)}/attributes/${encodeURIComponent(params.attribute)}/statuses/${encodeURIComponent(params.status)}`,
    { data }
  );
  const raw = (response?.data?.data ?? {}) as Record<string, unknown>;
  return normalizeStatus(
    raw,
    params.target,
    params.identifier,
    params.attribute
  );
}
