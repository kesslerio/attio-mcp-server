/**
 * Optimistic concurrency guard (`expected_values`) for record writes (Issue #1459).
 *
 * Compares caller-supplied expected attribute values against the live Attio
 * record before issuing a PATCH/PUT, aborting with zero writes when another
 * user or automation modified any watched attribute concurrently.
 */

import {
  ErrorType,
  HttpStatusCode,
  UniversalValidationError,
} from '@/handlers/tool-configs/universal/errors/validation-errors.js';

export interface AttributeDrift {
  attribute: string;
  expected: unknown;
  actual: unknown;
}

/**
 * Thrown when `expected_values` does not match the current record in Attio.
 * Extends UniversalValidationError with HTTP 409 Conflict so MCP structured
 * error responses classify it as non-retryable and name the drifted fields.
 */
export class OptimisticConcurrencyError extends UniversalValidationError {
  readonly driftedAttributes: readonly AttributeDrift[];

  constructor(recordId: string, drifted: AttributeDrift[]) {
    const slugs = drifted.map((item) => item.attribute).join(', ');
    super(
      `Optimistic concurrency conflict on record ${recordId}: attribute(s) changed since read (${slugs}). No changes were written; re-read the record before retrying.`,
      ErrorType.USER_ERROR,
      {
        field: drifted[0]?.attribute,
        httpStatusCode: HttpStatusCode.CONFLICT,
        suggestion:
          'Call records_get_details to inspect current values, then retry records_update with updated expected_values.',
      }
    );
    this.name = 'OptimisticConcurrencyError';
    this.driftedAttributes = drifted;
  }
}

/**
 * Extract the semantic value from a single Attio attribute entry object
 * (e.g. `{ value: "Acme" }`, `{ status: { title: "Demo" } }`,
 * `{ option: { title: "Enterprise" } }`, `{ currency_value: 50000 }`,
 * `{ domain: "acme.com" }`, `{ email_address: "a@b.com" }`,
 * `{ target_record_id: "..." }`, `{ referenced_actor_id: "..." }`).
 */
function unwrapAttioValueEntry(entry: unknown): unknown {
  if (entry === null || entry === undefined || typeof entry !== 'object') {
    return entry;
  }
  const obj = entry as Record<string, unknown>;
  if ('value' in obj && obj.value !== undefined) return obj.value;
  if ('currency_value' in obj && obj.currency_value !== undefined) {
    return obj.currency_value;
  }
  if ('email_address' in obj && obj.email_address !== undefined) {
    return obj.email_address;
  }
  if ('domain' in obj && obj.domain !== undefined) return obj.domain;
  if (
    'original_phone_number' in obj &&
    obj.original_phone_number !== undefined
  ) {
    return obj.original_phone_number;
  }
  if ('phone_number' in obj && obj.phone_number !== undefined) {
    return obj.phone_number;
  }
  if ('full_name' in obj && obj.full_name !== undefined) return obj.full_name;
  if ('status' in obj && obj.status && typeof obj.status === 'object') {
    const status = obj.status as Record<string, unknown>;
    if (typeof status.title === 'string') return status.title;
    if (typeof status.id === 'string') return status.id;
  }
  if ('option' in obj && obj.option && typeof obj.option === 'object') {
    const option = obj.option as Record<string, unknown>;
    if (typeof option.title === 'string') return option.title;
    if (typeof option.id === 'string') return option.id;
  }
  if ('target_record_id' in obj && obj.target_record_id !== undefined) {
    return obj.target_record_id;
  }
  if ('referenced_actor_id' in obj && obj.referenced_actor_id !== undefined) {
    return obj.referenced_actor_id;
  }
  return obj;
}

function stableNormalize(value: unknown): unknown {
  if (value === undefined) return null;
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.map((item) => stableNormalize(unwrapAttioValueEntry(item)));
  }
  const unwrapped = unwrapAttioValueEntry(value);
  if (unwrapped !== value) {
    return stableNormalize(unwrapped);
  }
  const record = value as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(record).sort()) {
    sorted[key] = stableNormalize(record[key]);
  }
  return sorted;
}

function valuesMatch(currentRaw: unknown, expectedRaw: unknown): boolean {
  const actualArr = Array.isArray(currentRaw)
    ? currentRaw.map((item) => stableNormalize(unwrapAttioValueEntry(item)))
    : currentRaw === undefined || currentRaw === null
      ? []
      : [stableNormalize(unwrapAttioValueEntry(currentRaw))];

  // Expecting null or empty array matches empty / unset attribute
  if (
    expectedRaw === null ||
    (Array.isArray(expectedRaw) && expectedRaw.length === 0)
  ) {
    return actualArr.length === 0;
  }

  // Expecting an array compares element-by-element after unwrapping
  if (Array.isArray(expectedRaw)) {
    const expectedArr = expectedRaw.map((item) =>
      stableNormalize(unwrapAttioValueEntry(item))
    );
    return JSON.stringify(actualArr) === JSON.stringify(expectedArr);
  }

  // Expecting a single scalar/object matches a 1-element Attio attribute array
  const expectedSingle = stableNormalize(unwrapAttioValueEntry(expectedRaw));
  if (actualArr.length === 1) {
    return JSON.stringify(actualArr[0]) === JSON.stringify(expectedSingle);
  }
  return false;
}

/**
 * Compare current Attio record values against `expectedValues` and return any
 * drifted attributes. Returns an empty array when all watched fields match.
 */
export function checkExpectedValues(
  currentValues: Record<string, unknown>,
  expectedValues: Record<string, unknown>
): AttributeDrift[] {
  const drifted: AttributeDrift[] = [];
  for (const [slug, expected] of Object.entries(expectedValues)) {
    const current = currentValues[slug];
    if (!valuesMatch(current, expected)) {
      drifted.push({
        attribute: slug,
        expected,
        actual: current ?? null,
      });
    }
  }
  return drifted;
}
