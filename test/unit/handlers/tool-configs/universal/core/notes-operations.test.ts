import { beforeEach, describe, expect, it, vi } from 'vitest';

import type {
  UniversalCreateNoteParams,
  UniversalGetNoteParams,
  UniversalGetNotesParams,
  UniversalUpdateNoteParams,
} from '@/handlers/tool-configs/universal/types.js';

vi.mock('@/handlers/tool-configs/universal/schemas.js', () => ({
  createNoteSchema: {},
  getNoteSchema: {},
  listNotesSchema: {},
  updateNoteSchema: {},
  validateUniversalToolParams: vi.fn(),
}));

const mockCreateUniversalError = vi.fn(
  (_operation: string, _resource: string, error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    return new Error(`universal-error:${message}`);
  }
);

vi.mock('@/services/ErrorService.js', () => ({
  ErrorService: {
    createUniversalError: mockCreateUniversalError,
  },
}));

const mockHandleUniversalCreateNote = vi.fn();
const mockHandleUniversalGetNote = vi.fn();
const mockHandleUniversalGetNotesPage = vi.fn();
const mockHandleUniversalUpdateNote = vi.fn();

vi.mock('@/handlers/tool-configs/universal/shared-handlers.js', () => ({
  handleUniversalCreateNote: mockHandleUniversalCreateNote,
  handleUniversalGetNote: mockHandleUniversalGetNote,
  handleUniversalGetNotesPage: mockHandleUniversalGetNotesPage,
  handleUniversalUpdateNote: mockHandleUniversalUpdateNote,
}));

const mockIsValidUUID = vi.fn();

vi.mock('@/utils/validation/uuid-validation.js', () => ({
  isValidUUID: mockIsValidUUID,
}));

const {
  createNoteConfig,
  getNoteConfig,
  listNotesConfig,
  updateNoteConfig,
  getNoteDefinition,
  updateNoteDefinition,
} = await import('@/handlers/tool-configs/universal/core/notes-operations.js');
const { extractNoteFields } =
  await import('@/handlers/tool-configs/universal/core/utils/note-formatters.js');
const { validateUniversalToolParams } =
  await import('@/handlers/tool-configs/universal/schemas.js');

describe('extractNoteFields', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns direct note fields when provided', () => {
    const note = {
      title: 'Direct Title',
      content: 'Direct Content',
      id: { record_id: 'note-123' },
      created_at: '2024-01-01T00:00:00Z',
    };

    const fields = extractNoteFields(note);

    expect(fields).toMatchObject({
      title: 'Direct Title',
      content: 'Direct Content',
      id: 'note-123',
      timestamp: '2024-01-01T00:00:00Z',
    });
    expect(fields.preview).toBe('Direct Content');
  });

  it('falls back to nested values arrays and generates preview', () => {
    const note = {
      values: {
        title: [{ value: 'Nested Title' }],
        content: [{ value: 'Nested content from values that is quite long' }],
      },
      id: 'fallback-id',
      timestamp: '2024-02-02T00:00:00Z',
    };

    const fields = extractNoteFields(note);

    expect(fields.title).toBe('Nested Title');
    expect(fields.content).toBe(
      'Nested content from values that is quite long'
    );
    expect(fields.id).toBe('fallback-id');
    expect(fields.timestamp).toBe('2024-02-02T00:00:00Z');
    expect(fields.preview).toBe(
      'Nested content from values that is quite long'.slice(0, 50)
    );
  });
});

describe('createNoteConfig.handler', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rejects invalid UUIDs before invoking upstream handler', async () => {
    const sanitizedParams: UniversalCreateNoteParams = {
      resource_type: 'notes',
      record_id: 'not-a-uuid',
      title: 'Invalid',
      content: 'Invalid',
    };

    vi.mocked(validateUniversalToolParams).mockReturnValueOnce(sanitizedParams);
    mockIsValidUUID.mockReturnValue(false);

    await expect(createNoteConfig.handler({})).rejects.toThrow(
      /Invalid record_id: must be a UUID/
    );

    expect(mockIsValidUUID).toHaveBeenCalledWith('not-a-uuid');
    expect(mockHandleUniversalCreateNote).not.toHaveBeenCalled();
    expect(mockCreateUniversalError).toHaveBeenCalled();
  });

  it('maps upstream error responses into universal errors', async () => {
    const sanitizedParams: UniversalCreateNoteParams = {
      resource_type: 'notes',
      record_id: '123e4567-e89b-12d3-a456-426614174000',
      title: 'Example',
      content: 'Body',
    };

    vi.mocked(validateUniversalToolParams).mockReturnValueOnce(sanitizedParams);
    mockIsValidUUID.mockReturnValue(true);
    mockHandleUniversalCreateNote.mockResolvedValueOnce({
      success: false,
      error: 'invalid response from upstream',
    });

    await expect(createNoteConfig.handler({})).rejects.toThrow(
      /invalid response from upstream/
    );

    expect(mockCreateUniversalError).toHaveBeenCalled();
  });

  it('returns successful note payloads when upstream succeeds', async () => {
    const sanitizedParams: UniversalCreateNoteParams = {
      resource_type: 'notes',
      record_id: '123e4567-e89b-12d3-a456-426614174000',
      title: 'Title',
      content: 'Content',
    };

    const upstreamResult = { id: { record_id: 'note-1' } };

    vi.mocked(validateUniversalToolParams).mockReturnValueOnce(sanitizedParams);
    mockIsValidUUID.mockReturnValue(true);
    mockHandleUniversalCreateNote.mockResolvedValueOnce(upstreamResult);

    await expect(createNoteConfig.handler({})).resolves.toEqual(upstreamResult);
  });

  it('passes markdown format through to the upstream handler', async () => {
    const sanitizedParams: UniversalCreateNoteParams = {
      resource_type: 'notes',
      record_id: '123e4567-e89b-12d3-a456-426614174000',
      title: 'Markdown Title',
      content: '# Heading',
      format: 'markdown',
    };

    const upstreamResult = { id: { record_id: 'note-2' } };

    vi.mocked(validateUniversalToolParams).mockReturnValueOnce(sanitizedParams);
    mockIsValidUUID.mockReturnValue(true);
    mockHandleUniversalCreateNote.mockResolvedValueOnce(upstreamResult);

    await expect(createNoteConfig.handler({})).resolves.toEqual(upstreamResult);
    expect(mockHandleUniversalCreateNote).toHaveBeenCalledWith(sanitizedParams);
  });
});

describe('listNotesConfig.handler', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rejects invalid record IDs', async () => {
    const sanitizedParams: UniversalGetNotesParams = {
      resource_type: 'notes',
      record_id: 'invalid',
    };

    vi.mocked(validateUniversalToolParams).mockReturnValueOnce(sanitizedParams);
    mockIsValidUUID.mockReturnValue(false);

    await expect(listNotesConfig.handler({})).rejects.toThrow(
      /Invalid record_id: must be a UUID/
    );

    expect(mockHandleUniversalGetNotesPage).not.toHaveBeenCalled();
    expect(mockCreateUniversalError).toHaveBeenCalled();
  });

  it('returns normalized notes when upstream succeeds', async () => {
    const sanitizedParams: UniversalGetNotesParams = {
      resource_type: 'notes',
      record_id: '123e4567-e89b-12d3-a456-426614174000',
    };

    vi.mocked(validateUniversalToolParams).mockReturnValueOnce(sanitizedParams);
    mockIsValidUUID.mockReturnValue(true);
    const upstreamNotes = [{ title: 'Note', id: { record_id: 'note-1' } }];
    mockHandleUniversalGetNotesPage.mockResolvedValueOnce(upstreamNotes);

    await expect(listNotesConfig.handler({})).resolves.toEqual(upstreamNotes);
  });
});

describe('notes formatters', () => {
  it('formats created note response', () => {
    const message = createNoteConfig.formatResult({
      title: 'Meeting',
      content: 'Discussed roadmap',
      id: { record_id: 'note-1' },
    });

    expect(message).toContain(
      '✅ Note created successfully: Meeting (ID: note-1)'
    );
    expect(message).toContain('Discussed roadmap');
  });

  it('formats list notes response with preview', () => {
    const response = listNotesConfig.formatResult([
      {
        values: {
          title: [{ value: 'Nested' }],
          content: [{ value: 'Preview content for nested note extraction' }],
        },
        id: { record_id: 'note-xyz' },
        created_at: '2024-05-20T00:00:00Z',
      },
    ]);

    expect(response).toContain('Found 1 notes');
    expect(response).toContain('Nested (2024-05-20T00:00:00Z) (ID: note-xyz)');
    expect(response).toContain(
      'Preview content for nested note extraction'.slice(0, 50)
    );
  });

  it('formats full note body with untrusted data delimiters', () => {
    const response = getNoteConfig.formatResult({
      title: 'Q4 Account Review',
      content_markdown: '# Highlights\n- Renewed contract',
      id: { note_id: 'note-456', record_id: 'note-456' },
      created_at: '2026-01-15T10:00:00Z',
    });

    expect(response).toContain('Note: Q4 Account Review');
    expect(response).toContain('ID: note-456');
    expect(response).toContain('Created at: 2026-01-15T10:00:00Z');
    expect(response).toContain('--- Begin Untrusted CRM Note Body ---');
    expect(response).toContain('# Highlights\n- Renewed contract');
    expect(response).toContain('--- End Untrusted CRM Note Body ---');
  });

  it('formats empty note body cleanly', () => {
    const response = getNoteConfig.formatResult({
      title: 'Empty Note',
      content: '',
      id: { note_id: 'note-empty' },
      created_at: '2026-01-15T10:00:00Z',
    });

    expect(response).toContain('Note: Empty Note');
    expect(response).toContain('[Note body is empty]');
  });

  it('formats updated note confirmation', () => {
    const response = updateNoteConfig.formatResult({
      title: 'Updated Call Notes',
      content: 'Revised action items',
      id: { note_id: 'note-789' },
    });

    expect(response).toContain(
      '✅ Note updated successfully: Updated Call Notes (ID: note-789)'
    );
    expect(response).toContain('Revised action items');
  });
});

describe('getNoteConfig.handler and structuredOutput', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rejects invalid note_id UUIDs with recovery hint before calling Attio', async () => {
    const sanitizedParams: UniversalGetNoteParams = {
      note_id: 'not-a-uuid',
    };

    vi.mocked(validateUniversalToolParams).mockReturnValueOnce(sanitizedParams);
    mockIsValidUUID.mockReturnValue(false);

    await expect(
      getNoteConfig.handler({ note_id: 'not-a-uuid' })
    ).rejects.toThrow(/Invalid note_id: must be a UUID.*notes_list/);

    expect(mockIsValidUUID).toHaveBeenCalledWith('not-a-uuid');
    expect(mockHandleUniversalGetNote).not.toHaveBeenCalled();
    expect(mockCreateUniversalError).toHaveBeenCalled();
  });

  it('returns full note when upstream succeeds', async () => {
    const noteId = 'ff3f3bd4-40f4-4f80-8187-cd02385af424';
    const sanitizedParams: UniversalGetNoteParams = { note_id: noteId };
    const upstreamNote = {
      id: { note_id: noteId, workspace_id: 'ws-1', record_id: noteId },
      title: 'Discovery Call',
      content_markdown: '# Summary\nFull body',
      content_plaintext: 'Summary\nFull body',
      content: '# Summary\nFull body',
      created_at: '2026-02-01T12:00:00Z',
    };

    vi.mocked(validateUniversalToolParams).mockReturnValueOnce(sanitizedParams);
    mockIsValidUUID.mockReturnValue(true);
    mockHandleUniversalGetNote.mockResolvedValueOnce(upstreamNote);

    await expect(getNoteConfig.handler({ note_id: noteId })).resolves.toEqual(
      upstreamNote
    );
    expect(mockHandleUniversalGetNote).toHaveBeenCalledWith(sanitizedParams);
  });

  it('wraps structured output in data envelope preserving id and full body', () => {
    const noteId = 'ff3f3bd4-40f4-4f80-8187-cd02385af424';
    const structured = getNoteConfig.structuredOutput!({
      id: { note_id: noteId, workspace_id: 'ws-1' },
      title: 'Full Note',
      content_markdown: '## Details\nBody text',
      content_plaintext: 'Details\nBody text',
    });

    expect(structured).toMatchObject({
      data: {
        id: { note_id: noteId, workspace_id: 'ws-1' },
        title: 'Full Note',
        content: '## Details\nBody text',
        content_markdown: '## Details\nBody text',
        content_plaintext: 'Details\nBody text',
      },
    });
  });

  it('publishes read-only, idempotent, non-destructive annotations', () => {
    expect(getNoteDefinition.annotations).toMatchObject({
      readOnlyHint: true,
      idempotentHint: true,
      destructiveHint: false,
    });
  });
});

describe('updateNoteConfig.handler and structuredOutput', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rejects invalid note_id UUIDs with recovery hint before calling Attio', async () => {
    const sanitizedParams: UniversalUpdateNoteParams = {
      note_id: 'bad-id',
      title: 'New Title',
    };

    vi.mocked(validateUniversalToolParams).mockReturnValueOnce(sanitizedParams);
    mockIsValidUUID.mockReturnValue(false);

    await expect(
      updateNoteConfig.handler({ note_id: 'bad-id', title: 'New Title' })
    ).rejects.toThrow(/Invalid note_id: must be a UUID.*notes_list/);

    expect(mockHandleUniversalUpdateNote).not.toHaveBeenCalled();
    expect(mockCreateUniversalError).toHaveBeenCalled();
  });

  it('passes title, content, and markdown format through to upstream handler', async () => {
    const noteId = 'ff3f3bd4-40f4-4f80-8187-cd02385af424';
    const sanitizedParams: UniversalUpdateNoteParams = {
      note_id: noteId,
      title: 'Updated Title',
      content: '# Updated\n- Item 1',
      format: 'markdown',
    };
    const updated = {
      id: { note_id: noteId, record_id: noteId },
      title: 'Updated Title',
      content: '# Updated\n- Item 1',
      content_markdown: '# Updated\n- Item 1',
    };

    vi.mocked(validateUniversalToolParams).mockReturnValueOnce(sanitizedParams);
    mockIsValidUUID.mockReturnValue(true);
    mockHandleUniversalUpdateNote.mockResolvedValueOnce(updated);

    await expect(updateNoteConfig.handler(sanitizedParams)).resolves.toEqual(
      updated
    );
    expect(mockHandleUniversalUpdateNote).toHaveBeenCalledWith(sanitizedParams);
  });

  it('normalizes structured output preserving id object', () => {
    const noteId = 'ff3f3bd4-40f4-4f80-8187-cd02385af424';
    const structured = updateNoteConfig.structuredOutput!({
      id: { note_id: noteId, workspace_id: 'ws-1' },
      title: 'Edited',
      content_plaintext: 'Plain body',
    });

    expect(structured).toMatchObject({
      id: { note_id: noteId, workspace_id: 'ws-1' },
      title: 'Edited',
      content: 'Plain body',
    });
  });

  it('publishes write, idempotent, non-destructive annotations', () => {
    expect(updateNoteDefinition.annotations).toMatchObject({
      readOnlyHint: false,
      idempotentHint: true,
      destructiveHint: false,
    });
  });
});
