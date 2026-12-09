/**
 * Multi-value attribute truncation helper for Attio record reads (Issue #1460).
 *
 * Caps large multi-value attribute arrays at a bounded default (20 items) so
 * records with hundreds of linked entities or values do not flood LLM context
 * windows, while surfacing exact `full_value_counts` whenever truncation occurs.
 */

export const DEFAULT_MULTI_VALUE_TRUNCATE_AT = 20;

/**
 * Truncates multi-value arrays inside `record.values` that exceed `truncateAt`.
 *
 * Returns the original record reference unchanged (with no `full_value_counts`
 * key added) when no attribute exceeds the limit.
 */
export function truncateRecordMultiValueAttributes<T>(
  record: T,
  truncateAt: number = DEFAULT_MULTI_VALUE_TRUNCATE_AT
): T {
  if (
    !record ||
    typeof record !== 'object' ||
    Array.isArray(record) ||
    !Number.isInteger(truncateAt) ||
    truncateAt < 1
  ) {
    return record;
  }

  const recordObj = record as Record<string, unknown>;
  const values = recordObj.values;
  if (!values || typeof values !== 'object' || Array.isArray(values)) {
    return record;
  }

  const valuesRecord = values as Record<string, unknown>;
  let truncatedValues: Record<string, unknown> | undefined;
  let fullCounts: Record<string, number> | undefined;

  for (const [slug, rawValue] of Object.entries(valuesRecord)) {
    if (Array.isArray(rawValue) && rawValue.length > truncateAt) {
      if (!truncatedValues) {
        truncatedValues = { ...valuesRecord };
        fullCounts = {};
      }
      truncatedValues[slug] = rawValue.slice(0, truncateAt);
      fullCounts![slug] = rawValue.length;
    }
  }

  if (!truncatedValues || !fullCounts) {
    return record;
  }

  return {
    ...recordObj,
    values: truncatedValues,
    full_value_counts: fullCounts,
  } as T;
}
