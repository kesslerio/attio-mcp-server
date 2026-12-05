export const SUPPORTED_MERGE_RESOURCE_TYPES = [
  'deals',
  'people',
  'companies',
] as const;

export type SupportedMergeResourceType =
  (typeof SUPPORTED_MERGE_RESOURCE_TYPES)[number];

export interface MergeObjectPolicy {
  resourceType: SupportedMergeResourceType;
  singularLabel: string;
  omittedAttributes: ReadonlySet<string>;
  alwaysDangerousAttributes: ReadonlySet<string>;
  dangerousLinkedAttributes: ReadonlySet<string>;
  linkedAttributes: ReadonlySet<string>;
  /**
   * Unique-constrained attributes where an empty-primary fill kept via
   * `keep_from_leftover` must NOT be pre-PATCHed onto the primary before native
   * merge (PATCHing while the leftover still holds the value triggers HTTP 400
   * `uniqueness_conflict`). Native merge carries them over atomically.
   */
  nativeMergeOnlyEmptyFillKeepAttributes: ReadonlySet<string>;
  dangerousFillReasons: Readonly<Record<string, string>>;
  dryRunMessage: string;
  executeWarning: string;
}

const DEFAULT_OMITTED_ATTRIBUTES = new Set([
  'notes',
  'tasks',
  'list_memberships',
]);

const MERGE_POLICIES: Readonly<
  Record<SupportedMergeResourceType, MergeObjectPolicy>
> = {
  deals: {
    resourceType: 'deals',
    singularLabel: 'deal',
    omittedAttributes: DEFAULT_OMITTED_ATTRIBUTES,
    alwaysDangerousAttributes: new Set(['stage', 'owner', 'value']),
    dangerousLinkedAttributes: new Set(),
    linkedAttributes: new Set(['associated_people', 'associated_company']),
    nativeMergeOnlyEmptyFillKeepAttributes: new Set(),
    dangerousFillReasons: {},
    dryRunMessage:
      'Dry-run only: no deal was patched, cleared, or merged. Review dangerous fills and linked mismatches, then execute with this plan fingerprint.',
    executeWarning:
      'Both original deal ids are unreadable after native merge; use new_record_id for the survivor.',
  },
  people: {
    resourceType: 'people',
    singularLabel: 'person',
    omittedAttributes: DEFAULT_OMITTED_ATTRIBUTES,
    alwaysDangerousAttributes: new Set(['email_addresses']),
    dangerousLinkedAttributes: new Set(['company']),
    linkedAttributes: new Set(['company', 'associated_deals']),
    nativeMergeOnlyEmptyFillKeepAttributes: new Set(['email_addresses']),
    dangerousFillReasons: {
      email_addresses:
        'Unique attribute: requires explicit keep or skip. Kept empty-primary emails are carried over atomically by native merge to avoid uniqueness_conflict and may trigger domain-based company enrichment.',
      company:
        'Requires explicit keep or skip: linking company on a person can interact with domain-based system enrichment.',
    },
    dryRunMessage:
      'Dry-run only: no person was patched, cleared, or merged. Review dangerous fills (email_addresses, company, consent_to_contact) and linked mismatches, then execute with this plan fingerprint. Native merge ports synced email and calendar interactions onto the surviving record.',
    executeWarning:
      'Both original person ids are unreadable after native merge; use new_record_id for the survivor. Synced email and calendar interactions are ported by native merge.',
  },
  companies: {
    resourceType: 'companies',
    singularLabel: 'company',
    omittedAttributes: DEFAULT_OMITTED_ATTRIBUTES,
    alwaysDangerousAttributes: new Set(['domains', 'name']),
    dangerousLinkedAttributes: new Set(),
    linkedAttributes: new Set([
      'team',
      'associated_deals',
      'associated_people',
    ]),
    nativeMergeOnlyEmptyFillKeepAttributes: new Set(['domains']),
    dangerousFillReasons: {
      domains:
        'Unique attribute: requires explicit keep or skip. Kept empty-primary domains are carried over atomically by native merge to avoid uniqueness_conflict.',
      name: 'Keep-primary identity field: requires explicit keep or skip.',
    },
    dryRunMessage:
      'Dry-run only: no company was patched, cleared, or merged. Review dangerous fills (domains, name) and linked mismatches, then execute with this plan fingerprint.',
    executeWarning:
      'Both original company ids are unreadable after native merge; use new_record_id for the survivor.',
  },
};

export function isSupportedMergeResourceType(
  value: string
): value is SupportedMergeResourceType {
  return (SUPPORTED_MERGE_RESOURCE_TYPES as readonly string[]).includes(value);
}

export function assertSupportedMergeResourceType(
  resourceType: string
): asserts resourceType is SupportedMergeResourceType {
  if (!isSupportedMergeResourceType(resourceType)) {
    throw new Error(
      `records_merge is not available on this object ('${resourceType}'). Supported resource types: ${SUPPORTED_MERGE_RESOURCE_TYPES.join(', ')}.`
    );
  }
}

export function getMergePolicy(
  resourceType: SupportedMergeResourceType
): MergeObjectPolicy {
  return MERGE_POLICIES[resourceType];
}
