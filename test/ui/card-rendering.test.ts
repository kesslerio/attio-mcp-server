import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from '@/server/createServer.js';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { getMcpAppResourceHtml, UI_RESOURCE_URIS } from '@/ui/index.js';
import { loadCard } from '@test/ui/helpers/stub-dom.js';

function fixture(name: string) {
  return JSON.parse(
    readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8')
  );
}
function card(kind: keyof typeof UI_RESOURCE_URIS = 'BRIEFING') {
  return loadCard(getMcpAppResourceHtml(UI_RESOURCE_URIS[kind])!);
}
function deliver(view: ReturnType<typeof card>, payload: unknown) {
  view.send({
    jsonrpc: '2.0',
    method: 'ui/notifications/tool-result',
    params: payload,
  });
}

describe('MCP App rendered cards', () => {
  for (const name of ['person_brief', 'account_brief', 'deal_brief']) {
    it(`renders the real ${name} envelope`, () => {
      const payload = fixture(name);
      const data = payload.structuredContent.data;
      const view = card();
      deliver(view, payload);
      const text = view.root.textContent;
      expect(text).toContain((data.person || data.company || data.deal).name);
      expect(text).toContain('Acme Health');
      expect(text).toContain('Sample note 1');
      expect(text).toContain(`Meetings ${data.sections.meetings.items.length}`);
      expect(text).toContain(`Notes ${data.sections.notes.items.length}`);
      if (data.sections.deals)
        expect(text).toContain(data.sections.deals.items[0].name);
      if (data.sections.people)
        expect(text).toContain(data.sections.people.items[0].name);
      if (data.deal || data.sections.deals) {
        expect(text).toContain('3000 USD');
        expect(text).toContain('workspace-member:');
      }
      if (data.interactions) expect(text).toContain('Last email interaction');
      expect(text).not.toMatch(/Waiting|No recent/);
      expect(
        view.root.descendants().filter((e) => e.tagName === 'a').length
      ).toBeGreaterThan(0);
      for (const a of view.root.descendants().filter((e) => e.tagName === 'a'))
        expect(a.href).toMatch(/^(https:\/\/|mailto:|tel:)/);
    });
  }

  it('uses the package version in server initialization and every bridge', async () => {
    const { version } = JSON.parse(
      readFileSync(new URL('../../package.json', import.meta.url), 'utf8')
    );
    const server = createServer({ getApiKey: () => undefined });
    const client = new Client({ name: 'card-version-test', version: '1.0.0' });
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    try {
      await server.connect(serverTransport);
      await client.connect(clientTransport);
      expect(client.getServerVersion()?.version).toBe(version);
      for (const kind of ['BRIEFING', 'MERGE_DIFF', 'REPORT'] as const) {
        const view = card(kind);
        const init = view.posted.find((p) => p.method === 'ui/initialize');
        expect(init?.params).toMatchObject({ appInfo: { version } });
        const html = getMcpAppResourceHtml(UI_RESOURCE_URIS[kind])!;
        expect(html).toContain(version);
        expect(html).not.toContain('2.5.0');
      }
    } finally {
      await client.close();
      await server.close();
    }
  });

  it.each([
    ['complete', 'Merged'],
    ['wait', 'Merge in progress'],
  ])('labels executed mode %s', (mode, label) => {
    const view = card('MERGE_DIFF');
    deliver(view, {
      structuredContent: {
        mode,
        new_record_id: 'new-id',
        message: 'Merge accepted',
      },
    });
    expect(view.root.textContent).toContain(label);
    expect(view.root.textContent).toContain('new-id');
    expect(view.root.textContent).not.toContain('Dry Run Preview');
  });

  it('formats typed values, dangerous fills, and linked-only plans', () => {
    const values = [
      [{ value: false }, 'false'],
      [{ full_name: 'Jane Example' }, 'Jane Example'],
      [{ option: { title: 'Gold' } }, 'Gold'],
      [{ status: { title: 'Won' } }, 'Won'],
      [{ phone_number: '+15555550100' }, '+15555550100'],
      [{ domain: 'example.com' }, 'example.com'],
      [{ currency_value: 3000 }, '3000'],
      [{ target_record_id: 'linked-id' }, 'linked-id'],
      [
        {
          referenced_actor_type: 'workspace-member',
          referenced_actor_id: 'owner-id',
        },
        'workspace-member:owner-id',
      ],
      [{ unusual: 'fallback' }, '{"unusual":"fallback"}'],
    ] as const;
    const view = card('MERGE_DIFF');
    deliver(view, {
      structuredContent: {
        mode: 'dry_run',
        plan: {
          linked_mismatches: values.map(([value], i) => ({
            attribute: `field-${i}`,
            primary_value: [],
            leftover_value: [value],
          })),
        },
      },
    });
    expect(view.root.textContent).not.toContain('No field differences');
    for (const [, text] of values)
      expect(view.root.textContent).toContain(text);
    expect(view.root.textContent).toContain('—');
    deliver(view, {
      structuredContent: {
        mode: 'dry_run',
        plan: {
          dangerous_fills: [
            {
              attribute: 'dangerous-field',
              primary_value: [],
              leftover_value: [{ value: 'dangerous value' }],
            },
          ],
        },
      },
    });
    expect(view.root.textContent).toContain('Dangerous 1');
    expect(view.root.textContent).toContain('dangerous value');
  });

  it('renders merge conflicts, fills and linked mismatches with display values', () => {
    const payload = fixture('records_merge');
    const { plan, message } = payload.structuredContent;
    const view = card('MERGE_DIFF');
    deliver(view, payload);
    expect(view.root.textContent).toContain(plan.primary_record_id);
    expect(view.root.textContent).toContain(plan.leftover_record_id);
    expect(view.root.textContent).toContain(
      `Conflicts ${plan.conflicts.length}`
    );
    expect(view.root.textContent).toContain(
      `Linked ${plan.linked_mismatches.length}`
    );
    expect(view.root.textContent).toContain('Lead from form');
    expect(view.root.textContent).toContain('jane@acme-health.example');
    expect(view.root.textContent).toContain(message);
    expect(view.root.textContent).not.toMatch(
      /Waiting|No field differences|active_from/
    );
    const rows = view.root.descendants().filter((e) => e.tagName === 'tr');
    expect(
      rows.filter((r) => r.children[1]?.textContent === 'conflict')
    ).toHaveLength(plan.conflicts.length);
    expect(
      rows.filter((r) => r.children[1]?.textContent === 'linked')
    ).toHaveLength(plan.linked_mismatches.length);
    expect(
      rows.filter((r) => r.children[1]?.textContent === 'fill')
    ).toHaveLength(plan.fills.length);
  });

  for (const name of ['reports_stage', 'reports_kpi']) {
    it(`preserves ${name} groups and totals`, () => {
      const payload = fixture(name);
      const view = card('REPORT');
      deliver(view, payload);
      const { totals, groups } = payload.structuredContent.data;
      for (const [key, val] of Object.entries(totals)) {
        expect(view.root.textContent).toContain(key);
        expect(view.root.textContent).toContain(
          Number(val).toLocaleString(undefined, { maximumFractionDigits: 2 })
        );
      }
      for (const group of groups)
        expect(view.root.textContent).toContain(group.group);
      expect(view.root.textContent).not.toContain('Waiting');
    });
  }

  it('completes the strict handshake and accepts results on either side', () => {
    const view = card();
    expect(view.posted.find((p) => p.method === 'ui/initialize')?.id).toBe(1);
    expect(
      view.posted.some((p) => p.method === 'ui/notifications/initialized')
    ).toBe(false);
    deliver(view, fixture('person_brief'));
    expect(view.root.textContent).toContain('Jane Example');
    view.send({
      jsonrpc: '2.0',
      id: 1,
      result: { hostContext: { theme: 'dark' } },
    });
    expect(
      view.posted.filter((p) => p.method === 'ui/notifications/initialized')
    ).toHaveLength(1);
    expect(view.documentElement.getAttribute('data-theme')).toBe('dark');
    deliver(view, fixture('account_brief'));
    expect(view.root.textContent).toContain('Acme Health');
    const text = view.root.textContent;
    view.send({
      method: 'ui/notifications/tool-input',
      params: { arguments: {} },
    });
    expect(view.root.textContent).toBe(text);
    for (const method of ['ui/resource-teardown', 'ping']) {
      view.send({ jsonrpc: '2.0', id: 42, method });
      expect(view.posted.at(-1)).toEqual({
        jsonrpc: '2.0',
        id: 42,
        result: {},
      });
    }
  });

  it('stays usable after an initialize error', () => {
    const view = card();
    view.send({
      jsonrpc: '2.0',
      id: 1,
      error: { code: -32601, message: 'unsupported' },
    });
    deliver(view, fixture('person_brief'));
    expect(view.root.textContent).toContain('Jane Example');
  });

  it('shows section failures and treats malicious CRM text as text', () => {
    const payload = fixture('person_brief');
    const data = payload.structuredContent.data;
    data.sections.company.status = 'error';
    data.person.web_url = 'javascript:alert(1)';
    data.sections.deals.items[0].web_url = 'http://unsafe.example';
    data.sections.notes.items[0].preview = '<script>alert(1)</script>';
    const view = card();
    deliver(view, payload);
    expect(view.root.textContent).toContain('Partial briefing');
    expect(view.root.textContent).toContain('<script>alert(1)</script>');
    expect(view.root.descendants().some((e) => e.tagName === 'script')).toBe(
      false
    );
    for (const a of view.root.descendants().filter((e) => e.tagName === 'a'))
      expect(a.href).toMatch(/^(https:\/\/|mailto:|tel:)/);
  });

  it('retains legacy brief and merge shapes', () => {
    const view = card();
    deliver(view, {
      structuredContent: {
        data: {
          person: { item: { name: 'Legacy Person' } },
          notes: [{ title: 'Legacy Note' }],
          interactions: { last_email_interaction: '2026-01-01' },
        },
      },
    });
    expect(view.root.textContent).toContain('Legacy Person');
    expect(view.root.textContent).toContain('Legacy Note');
    const merge = card('MERGE_DIFF');
    deliver(merge, {
      structuredContent: {
        keep_record_id: 'survivor',
        leftover_record_id: 'duplicate',
        conflicts: [
          { attribute: 'name', keep_value: 'Alice', leftover_value: 'Bob' },
        ],
        leftover_fills: [
          { attribute: 'email', leftover_value: 'a@example.com' },
        ],
      },
    });
    expect(merge.root.textContent).toContain('Alice');
    expect(merge.root.textContent).toContain('a@example.com');
  });
  it('shows the new record id and all multi-value entries for executed merges', () => {
    const merge = card('MERGE_DIFF');
    deliver(merge, {
      structuredContent: {
        mode: 'complete',
        status: 200,
        new_record_id: 'new-merged-record-id',
        original_record_ids: ['old-primary-id', 'old-leftover-id'],
        plan: {
          primary_record_id: 'old-primary-id',
          leftover_record_id: 'old-leftover-id',
          fills: [],
          dangerous_fills: [],
          linked_mismatches: [],
          conflicts: [
            {
              attribute: 'email_addresses',
              primary_value: [
                { email_address: 'primary-one@example.com' },
                { email_address: 'primary-two@example.com' },
              ],
              leftover_value: [{ email_address: 'leftover-one@example.com' }],
            },
          ],
          fingerprint: 'fingerprint',
        },
      },
    });
    const text = merge.root.textContent;
    expect(text).toContain('new-merged-record-id');
    for (const v of [
      'primary-one@example.com',
      'primary-two@example.com',
      'leftover-one@example.com',
    ])
      expect(text).toContain(v);
  });

  it('keeps string entries of the legacy merge fields fallback', () => {
    const merge = card('MERGE_DIFF');
    deliver(merge, {
      structuredContent: {
        keep_record_id: 'survivor',
        leftover_record_id: 'duplicate',
        fields: ['email_addresses', 'phone_numbers'],
      },
    });
    expect(merge.root.textContent).toContain('email_addresses');
    expect(merge.root.textContent).toContain('phone_numbers');
  });
  it('words the partial banner without a zero count', () => {
    const view = card();
    deliver(view, {
      structuredContent: {
        data: { person: { name: 'Partial Person' }, partial: true },
      },
    });
    const text = view.root.textContent;
    expect(text).toContain('Partial briefing');
    expect(text).not.toContain('0 section');
  });

  it('avoids duplicate Records/count columns and hides share % on non-additive avg metrics', () => {
    const countView = card('REPORT');
    deliver(countView, {
      structuredContent: {
        data: {
          target_type: 'object',
          target: 'deals',
          scanned_count: 10,
          max_records: 500,
          truncated: false,
          groups_truncated: true,
          total_groups: 5,
          totals: { count: 10 },
          groups: [
            { group: 'Won', count: 6, metrics: { count: 6 } },
            { group: 'Lost', count: 4, metrics: { count: 4 } },
          ],
        },
      },
    });
    const headers = countView.root
      .descendants()
      .filter((e) => e.tagName === 'th')
      .map((e) => e.textContent);
    expect(headers).toHaveLength(2);
    expect(headers[0]).toContain('Group');
    expect(headers[1]).toContain('Records');
    expect(countView.root.textContent).toContain('Showing top 2 of 5 groups');

    const avgView = card('REPORT');
    deliver(avgView, {
      structuredContent: {
        data: {
          target_type: 'object',
          target: 'deals',
          scanned_count: 10,
          max_records: 500,
          truncated: false,
          groups_truncated: false,
          total_groups: 2,
          totals: { avg_value: 100 },
          groups: [
            { group: 'Enterprise', count: 2, metrics: { avg_value: 185 } },
            { group: 'SMB', count: 8, metrics: { avg_value: 78.75 } },
          ],
        },
      },
    });
    expect(avgView.root.textContent).not.toContain('185%');
  });

  it('renders error banners for isError tool results and parses JSON text fallbacks', () => {
    const errView = card('BRIEFING');
    deliver(errView, {
      isError: true,
      structuredContent: {
        error: { code: 'NOT_FOUND', message: 'Company record not found.' },
      },
    });
    expect(errView.root.textContent).toContain('Company record not found.');
    expect(errView.root.textContent).not.toContain('Attio Briefing');

    const textOnlyView = card('BRIEFING');
    deliver(textOnlyView, {
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            data: {
              company: { name: 'Text Fallback Corp' },
              sections: {
                call_recordings: {
                  status: 'ok',
                  items: [
                    {
                      call_recording_id: 'rec-12345678',
                      title: 'Discovery Call Recording',
                      status: 'completed',
                      duration_seconds: 1800,
                      created_at: '2026-12-15T10:00:00Z',
                    },
                  ],
                },
              },
            },
          }),
        },
      ],
    });
    expect(textOnlyView.root.textContent).toContain('Text Fallback Corp');
    expect(textOnlyView.root.textContent).toContain('Recordings 1');
    expect(textOnlyView.root.textContent).toContain('Discovery Call Recording');
  });
});
