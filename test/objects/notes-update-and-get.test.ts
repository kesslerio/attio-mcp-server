import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ResultEncodingError } from '@/handlers/tools/result-contract.js';
import { UniversalValidationError } from '@/handlers/tool-configs/universal/errors/validation-errors.js';
import { validateUniversalToolParams } from '@/handlers/tool-configs/universal/validators/schema-validator.js';

const mockGet = vi.fn();
const mockPatch = vi.fn();

vi.mock('@/api/lazy-client.js', () => ({
  getLazyAttioClient: () => ({
    get: mockGet,
    patch: mockPatch,
  }),
}));

const { getNote, updateNote } = await import('@/objects/notes.js');

const VALID_NOTE_ID = 'ff3f3bd4-40f4-4f80-8187-cd02385af424';

describe('notes API client: getNote and updateNote', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('getNote', () => {
    it('fetches GET /notes/{note_id} and returns response data', async () => {
      const apiNote = {
        id: {
          workspace_id: '14beef7a-99f7-4534-a87e-70b564330a4c',
          note_id: VALID_NOTE_ID,
        },
        parent_object: 'companies',
        parent_record_id: '891dcbfc-9141-415d-9b2a-2238a6cc012d',
        title: 'Discovery Call',
        content_plaintext: 'Line 1\nLine 2',
        content_markdown: '# Line 1\n- Line 2',
        created_at: '2026-02-01T12:00:00Z',
      };
      mockGet.mockResolvedValueOnce({ data: { data: apiNote } });

      const result = await getNote(VALID_NOTE_ID);
      expect(mockGet).toHaveBeenCalledTimes(1);
      expect(mockGet).toHaveBeenCalledWith(`/notes/${VALID_NOTE_ID}`);
      expect(result).toEqual({ data: apiNote });
    });

    it('rejects empty noteId before making HTTP request', async () => {
      await expect(getNote('')).rejects.toThrow(UniversalValidationError);
      expect(mockGet).not.toHaveBeenCalled();
    });

    it('maps 404 to RecordNotFoundError', async () => {
      mockGet.mockRejectedValueOnce({ response: { status: 404 } });
      await expect(getNote(VALID_NOTE_ID)).rejects.toThrow(/Record not found/);
    });

    it('throws ResultEncodingError on empty response body', async () => {
      mockGet.mockResolvedValueOnce({ data: undefined });
      await expect(getNote(VALID_NOTE_ID)).rejects.toThrow(ResultEncodingError);
    });
  });

  describe('updateNote', () => {
    it('sends PATCH /notes/{note_id} with title only and omits content/format', async () => {
      const updated = {
        id: { workspace_id: 'ws-1', note_id: VALID_NOTE_ID },
        title: 'Renamed Note',
        content_plaintext: 'Unchanged body',
      };
      mockPatch.mockResolvedValueOnce({ data: { data: updated } });

      const result = await updateNote(VALID_NOTE_ID, { title: 'Renamed Note' });

      expect(mockPatch).toHaveBeenCalledTimes(1);
      expect(mockPatch).toHaveBeenCalledWith(`/notes/${VALID_NOTE_ID}`, {
        data: { title: 'Renamed Note' },
      });
      expect(result).toEqual({ data: updated });
    });

    it('defaults format to plaintext when content is provided without format', async () => {
      const updated = {
        id: { workspace_id: 'ws-1', note_id: VALID_NOTE_ID },
        title: 'Existing',
        content_plaintext: 'Line 1\nLine 2',
      };
      mockPatch.mockResolvedValueOnce({ data: { data: updated } });

      await updateNote(VALID_NOTE_ID, { content: 'Line 1\nLine 2' });

      expect(mockPatch).toHaveBeenCalledWith(`/notes/${VALID_NOTE_ID}`, {
        data: { content: 'Line 1\nLine 2', format: 'plaintext' },
      });
    });

    it('sends title, content, and markdown format together', async () => {
      const updated = {
        id: { workspace_id: 'ws-1', note_id: VALID_NOTE_ID },
        title: 'Q4 Plan',
        content_markdown: '# Goals\n- Ship v2',
      };
      mockPatch.mockResolvedValueOnce({ data: { data: updated } });

      await updateNote(VALID_NOTE_ID, {
        title: 'Q4 Plan',
        content: '# Goals\n- Ship v2',
        format: 'markdown',
      });

      expect(mockPatch).toHaveBeenCalledWith(`/notes/${VALID_NOTE_ID}`, {
        data: {
          title: 'Q4 Plan',
          content: '# Goals\n- Ship v2',
          format: 'markdown',
        },
      });
    });

    it('rejects empty noteId before calling API', async () => {
      await expect(updateNote('', { title: 'x' })).rejects.toThrow(
        UniversalValidationError
      );
      expect(mockPatch).not.toHaveBeenCalled();
    });

    it('rejects update with neither title nor content', async () => {
      await expect(updateNote(VALID_NOTE_ID, {})).rejects.toThrow(
        /At least one of title or content/
      );
      expect(mockPatch).not.toHaveBeenCalled();
    });

    it('rejects format when content is omitted', async () => {
      await expect(
        updateNote(VALID_NOTE_ID, { title: 'Only Title', format: 'markdown' })
      ).rejects.toThrow(/format can only be specified when updating content/);
      expect(mockPatch).not.toHaveBeenCalled();
    });

    it('maps 404 to not found error', async () => {
      mockPatch.mockRejectedValueOnce({ response: { status: 404 } });
      await expect(
        updateNote(VALID_NOTE_ID, { title: 'Missing' })
      ).rejects.toThrow(/Record not found/);
    });

    it('maps 413 Content Too Large to validation error with recovery hint', async () => {
      mockPatch.mockRejectedValueOnce({ response: { status: 413 } });
      await expect(
        updateNote(VALID_NOTE_ID, { content: 'very large body' })
      ).rejects.toThrow(/413 Content Too Large/);
    });

    it('maps 422 validation errors with upstream message', async () => {
      mockPatch.mockRejectedValueOnce({
        response: {
          status: 422,
          data: { message: 'Unsupported markdown tag' },
        },
      });
      await expect(
        updateNote(VALID_NOTE_ID, { content: 'bad', format: 'markdown' })
      ).rejects.toThrow(/Unsupported markdown tag/);
    });

    it('never retries uncertain mutation transport failures', async () => {
      mockPatch.mockRejectedValueOnce(
        Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' })
      );
      await expect(
        updateNote(VALID_NOTE_ID, { title: 'Uncertain' })
      ).rejects.toThrow(/socket hang up/);
      expect(mockPatch).toHaveBeenCalledTimes(1);
    });

    it('throws ResultEncodingError if PATCH response cannot be decoded', async () => {
      mockPatch.mockResolvedValueOnce({ data: {} });
      await expect(
        updateNote(VALID_NOTE_ID, { title: 'Malformed response' })
      ).rejects.toThrow(ResultEncodingError);
      expect(mockPatch).toHaveBeenCalledTimes(1);
    });
  });
});

describe('schema-validator for notes_get and notes_update', () => {
  it('validates notes_get and resolves get_note_body alias', () => {
    const validated = validateUniversalToolParams('get_note_body', {
      note_id: VALID_NOTE_ID,
    });
    expect(validated).toEqual({ note_id: VALID_NOTE_ID });
  });

  it('rejects missing note_id for notes_get with recovery suggestion', () => {
    expect(() => validateUniversalToolParams('notes_get', {})).toThrow(
      /Missing required parameter: note_id/
    );
  });

  it('preserves multiline markdown content for notes_update and resolves update_note alias', () => {
    const markdown = '# Heading\n\n- Item 1\n  - Nested\n- Item 2';
    const validated = validateUniversalToolParams('update_note', {
      note_id: VALID_NOTE_ID,
      title: 'Updated Summary',
      content: markdown,
      format: 'markdown',
    });

    expect(validated).toEqual({
      note_id: VALID_NOTE_ID,
      title: 'Updated Summary',
      content: markdown,
      format: 'markdown',
    });
  });

  it('rejects notes_update when neither title nor content is provided', () => {
    expect(() =>
      validateUniversalToolParams('notes_update', { note_id: VALID_NOTE_ID })
    ).toThrow(/provide at least one of title or content/);
  });

  it('rejects notes_update when format is passed without content', () => {
    expect(() =>
      validateUniversalToolParams('notes_update', {
        note_id: VALID_NOTE_ID,
        title: 'Only Title',
        format: 'markdown',
      })
    ).toThrow(/format can only be specified when updating content/);
  });
});
