import { randomUUID } from 'node:crypto';
import { createList } from '@/objects/lists/base.js';
import type { AttioList } from '@/types/attio.js';
import { getErrorStatus } from '@/types/error-interfaces.js';
import { shouldRunIntegrationTests } from '@test/utils/integration-guards.js';

interface FixtureApi {
  get(path: string): Promise<{ data: unknown }>;
  delete(path: string): Promise<unknown>;
}

type RecordKind = 'company' | 'person';
interface OwnedFixture {
  kind: RecordKind | 'list';
  id: string;
  name: string;
  path: string;
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const object = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : {};

/** Run-local fixtures: never discover deletion candidates by querying a workspace. */
export class IntegrationFixtures {
  private token: string | undefined;
  private identity: Promise<string> | undefined;
  private readonly pending = new Set<Promise<unknown>>();
  private closing = false;
  private readonly marker: string;
  private readonly owned: OwnedFixture[] = [];
  private sequence = 0;

  constructor(private readonly api: FixtureApi) {
    if (!shouldRunIntegrationTests()) {
      throw new Error(
        'Integration fixture writes require ATTIO_API_KEY and must not be skipped'
      );
    }
    const token = process.env.WORKSPACE_API_UUID;
    if (token && !uuid.test(token)) {
      throw new Error(
        'Integration fixture writes require a valid WORKSPACE_API_UUID (API token actor ID)'
      );
    }
    this.token = token || undefined;
    this.marker = randomUUID();
  }

  /** The callback must CREATE a new resource, never assert/upsert an existing one. */
  async create<T>(
    kind: RecordKind,
    create: (name: string) => Promise<T>
  ): Promise<T> {
    if (this.closing) throw new Error('Integration fixture cleanup has begun');
    return this.track(this.createOwned(kind, create));
  }

  private async track<T>(operation: Promise<T>): Promise<T> {
    this.pending.add(operation);
    try {
      return await operation;
    } finally {
      this.pending.delete(operation);
    }
  }

  /** Attio cannot delete lists by API. Keep one owned container per test purpose. */
  async reusableList(
    purpose: string,
    attributes: Record<string, unknown>
  ): Promise<AttioList> {
    if (this.closing) throw new Error('Integration fixture cleanup has begun');
    return this.track(this.resolveReusableList(purpose, attributes));
  }

  private async resolveReusableList(
    purpose: string,
    attributes: Record<string, unknown>
  ): Promise<AttioList> {
    this.identity ??= this.resolveIdentity();
    const actorId = await this.identity;
    const name = `IT-${actorId}-${purpose}`;
    const apiSlug = `it_${actorId.replaceAll('-', '')}_${purpose}`;
    const path = `/lists/${apiSlug}`;

    const read = async () => {
      const response = await this.api.get(path);
      return object(response.data).data as AttioList;
    };

    let list: AttioList;
    try {
      list = await read();
    } catch (error) {
      if (getErrorStatus(error) !== 404) throw error;
      if (this.closing)
        throw new Error('Integration fixture cleanup has begun');
      try {
        list = await createList({ ...attributes, name, api_slug: apiSlug });
      } catch (createError) {
        if (getErrorStatus(createError) !== 409) {
          throw createError;
        }
        // A concurrent run may have created the same container.
        list = await read();
      }
    }

    const id = list.id?.list_id;
    if (typeof id !== 'string' || !uuid.test(id) || list.api_slug !== apiSlug) {
      throw new Error(`Invalid reusable list identity for ${purpose}`);
    }
    this.assertOwnership(list, { kind: 'list', id, name, path });
    if (
      !Array.isArray(list.parent_object) ||
      list.parent_object.length !== 1 ||
      list.parent_object[0] !== attributes.parent_object ||
      list.workspace_access !== attributes.workspace_access
    ) {
      throw new Error(`Unexpected configuration for reusable list ${purpose}`);
    }
    return list;
  }

  private async resolveIdentity(): Promise<string> {
    const response = await this.api.get('/self');
    const identity = object(response.data);
    const token = identity.client_id;
    if (
      identity.active !== true ||
      identity.token_level !== 'workspace' ||
      typeof token !== 'string' ||
      !uuid.test(token) ||
      identity.aud !== token ||
      (this.token !== undefined && this.token !== token)
    ) {
      throw new Error(
        'Integration fixture API-token actor UUID could not be resolved'
      );
    }
    this.token = token;
    return token;
  }

  private async createOwned<T>(
    kind: RecordKind,
    create: (name: string) => Promise<T>
  ): Promise<T> {
    if (!this.token) {
      this.identity ??= this.resolveIdentity();
      await this.identity;
    }
    if (this.closing) throw new Error('Integration fixture cleanup has begun');
    const name = `IT-${this.token}-${this.marker}-${++this.sequence}`;
    const result = await create(name);
    const id = object(object(result).id).record_id;
    if (typeof id !== 'string' || !uuid.test(id)) {
      throw new Error(
        `Fixture ${kind} creation returned no valid ID; cannot safely clean up`
      );
    }
    const fixture = {
      kind,
      id,
      name,
      path: `/objects/${kind === 'company' ? 'companies' : 'people'}/records/${id}`,
    };
    // Register before assertions so partial setup remains eligible for safe cleanup.
    this.owned.push(fixture);
    this.assertOwnership(result, fixture);
    return result;
  }

  private assertOwnership(value: unknown, fixture: OwnedFixture): void {
    const record = object(value);
    const id = object(record.id)[
      fixture.kind === 'list' ? 'list_id' : 'record_id'
    ];
    const values = object(record.values);
    const names = values.name;
    const recordName =
      Array.isArray(names) && names.length === 1 ? object(names[0]) : {};
    const name =
      fixture.kind === 'list'
        ? record.name
        : fixture.kind === 'company'
          ? recordName.value
          : recordName.full_name;
    const actor = object(record.created_by_actor);
    const creators = values.created_by;
    // created_by is the immutable creator; an attribute's created_by_actor is
    // only its last writer and cannot establish ownership of an existing record.
    const ownedByToken =
      fixture.kind === 'list'
        ? actor.type === 'api-token' && actor.id === this.token
        : Array.isArray(creators) &&
          creators.length === 1 &&
          object(creators[0]).referenced_actor_type === 'api-token' &&
          object(creators[0]).referenced_actor_id === this.token;
    if (id !== fixture.id || name !== fixture.name || !ownedByToken) {
      throw new Error(
        `Fixture ownership could not be verified for ${fixture.path}; refusing deletion or use`
      );
    }
  }

  async cleanup(): Promise<void> {
    this.closing = true;
    await Promise.allSettled([...this.pending]);
    const failures: string[] = [];
    // Delete only records created by this run, in reverse creation order.
    for (const fixture of [...this.owned].reverse()) {
      try {
        const response = await this.api.get(fixture.path);
        this.assertOwnership(object(response.data).data, fixture);
        await this.api.delete(fixture.path);
      } catch (error) {
        if (object(object(error).response).status !== 404) {
          // Do not include API bodies or credentials in teardown errors.
          failures.push(`cleanup/ownership check failed for ${fixture.path}`);
          continue;
        }
      }
      this.owned.splice(this.owned.indexOf(fixture), 1);
    }
    if (failures.length) throw new Error(failures.join('; '));
  }
}
