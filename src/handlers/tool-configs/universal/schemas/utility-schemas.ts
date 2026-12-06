import { UniversalResourceType } from '@/handlers/tool-configs/universal/types.js';
import {
  paginationProperties,
  cursorProperty,
  resourceTypeProperty,
} from '@/handlers/tool-configs/universal/schemas/common/properties.js';

export const createNoteSchema = {
  type: 'object' as const,
  properties: {
    resource_type: {
      type: 'string' as const,
      enum: Object.values(UniversalResourceType),
      description: 'Target resource type',
    },
    record_id: {
      type: 'string' as const,
      description: 'ID of the record to attach the note to',
    },
    title: { type: 'string' as const, description: 'Title of the note' },
    content: {
      type: 'string' as const,
      description:
        'Note content. Use \\n for line breaks. With format="markdown": supports # headings, - bullets, 1. numbered lists, **bold**, `code`, nested lists (2-space indent).',
    },
    format: {
      type: 'string' as const,
      enum: ['plaintext', 'markdown'],
      description:
        'Content format. Use "markdown" for rich text: headings, lists, bold, code blocks. Default: plaintext.',
      // Note: Default value 'plaintext' is enforced in src/api/operations/notes.ts:57
      default: 'plaintext',
    },
  },
  required: [
    'resource_type' as const,
    'record_id' as const,
    'title' as const,
    'content' as const,
  ],
  additionalProperties: false,
};

export const getNotesSchema = {
  type: 'object' as const,
  properties: {
    resource_type: {
      type: 'string' as const,
      description:
        'Optional parent object slug or ID (e.g., companies, people, deals, or a custom object slug). Omit both resource_type and record_id to list workspace-wide notes.',
    },
    record_id: {
      type: 'string' as const,
      description:
        'Optional parent record UUID. When provided, resource_type must also be supplied.',
    },
    limit: {
      type: 'number' as const,
      description: 'Max notes',
      minimum: 1,
      maximum: 100,
    },
    offset: { type: 'number' as const, description: 'Skip notes', minimum: 0 },
  },
  additionalProperties: false,
};

export const getNoteSchema = {
  type: 'object' as const,
  properties: {
    note_id: {
      type: 'string' as const,
      description:
        'UUID of the note to retrieve (obtain from notes_list or notes_create)',
    },
  },
  required: ['note_id' as const],
  additionalProperties: false,
};

export const updateNoteSchema = {
  type: 'object' as const,
  properties: {
    note_id: {
      type: 'string' as const,
      description:
        'UUID of the note to update (obtain from notes_list or notes_create)',
    },
    title: {
      type: 'string' as const,
      description:
        'Updated plaintext note title (optional; omitted fields are left untouched)',
    },
    content: {
      type: 'string' as const,
      description:
        'Updated note content that replaces the entire note body (optional). Use \\n for line breaks. With format="markdown": supports # headings (levels 1-3), - bullets, 1. numbered lists, **bold**, *italic*, ~~strikethrough~~, ==highlighted==, and [links](url).',
    },
    format: {
      type: 'string' as const,
      enum: ['plaintext', 'markdown'],
      description:
        'Content format when updating content ("plaintext" or "markdown"). Defaults to "plaintext" when content is provided.',
    },
    mode: {
      type: 'string' as const,
      enum: ['replace', 'append', 'prepend'],
      default: 'replace',
      description:
        'How to apply content updates: "replace" (default), "append" (adds after existing body), or "prepend" (adds before existing body).',
    },
  },
  required: ['note_id' as const],
  additionalProperties: false,
};

export const searchNotesSchema = {
  type: 'object' as const,
  properties: {
    query: {
      type: 'string' as const,
      description: 'Search query for note content or title',
    },
    limit: {
      type: 'number' as const,
      description: 'Max notes',
      minimum: 1,
      maximum: 100,
    },
    offset: { type: 'number' as const, description: 'Skip notes', minimum: 0 },
  },
  additionalProperties: false,
};

export const deleteNoteSchema = {
  type: 'object' as const,
  properties: {
    note_id: {
      type: 'string' as const,
      pattern: '^[a-zA-Z0-9_-]+$',
      description: 'Note ID to delete',
    },
  },
  required: ['note_id' as const],
  additionalProperties: false,
};

export const listNotesSchema = {
  type: 'object' as const,
  properties: {
    resource_type: resourceTypeProperty,
    record_id: {
      type: 'string' as const,
      description: 'Record ID to list notes for',
    },
    parent_record_id: {
      type: 'string' as const,
      description: 'Alias for record_id (backward compatibility)',
    },
    ...paginationProperties,
    cursor: cursorProperty,
  },
  required: ['resource_type' as const],
  additionalProperties: false,
};
