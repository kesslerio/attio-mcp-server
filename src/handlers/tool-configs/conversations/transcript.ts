import type { SpeechSegment } from '@/api/operations/conversations.js';
import { InvalidCursorError } from '@/handlers/tools/result-cursor.js';

export const MIN_TRANSCRIPT_BYTES = 2048;
export const DEFAULT_TRANSCRIPT_BYTES = 8192;
export const MAX_TRANSCRIPT_BYTES = 16384;

const utf8 = new TextEncoder();

function jsonBytes(value: unknown): number {
  return utf8.encode(JSON.stringify(value)).length;
}

/** Count JSON string content bytes without cutting a surrogate pair or escape. */
function fittingEnd(text: string, start: number, budget: number): number {
  let end = start;
  for (const character of text.slice(start)) {
    budget -= jsonBytes(character) - 2;
    if (budget < 0) break;
    end += character.length;
  }
  return end;
}

function timestamp(seconds: number): string {
  const whole = Math.floor(seconds);
  const minutes = String(Math.floor(whole / 60)).padStart(2, '0');
  return `${minutes}:${String(whole % 60).padStart(2, '0')}`;
}

function speakerTurns(segments: SpeechSegment[]) {
  const turns: string[] = [];
  let turn: string[] = [];
  let previousName: string | undefined;
  for (const segment of segments) {
    const { name } = segment.speaker;
    if (name !== previousName) {
      if (turn.length) turns.push(turn.join(' '));
      turn = [`[${timestamp(segment.start_time)}] ${name}:`];
      previousName = name;
    }
    turn.push(segment.speech);
  }
  if (turn.length) turns.push(turn.join(' '));
  const starts: number[] = [];
  let start = 0;
  for (const line of turns) {
    starts.push(start);
    start += line.length + 1;
  }
  return { text: turns.join('\n'), starts };
}

interface RawSpeech extends SpeechSegment {
  segment_index?: number;
  speech_offset?: number;
  speech_continues?: boolean;
}

/** A fixed fragment budget keeps raw continuation indices stable within the format. */
function* rawFragments(
  segments: SpeechSegment[]
): Generator<{ segment: RawSpeech; bytes: number }> {
  for (const [segment_index, segment] of segments.entries()) {
    const bytes = jsonBytes(segment);
    if (bytes <= MIN_TRANSCRIPT_BYTES - 2) {
      yield { segment, bytes };
      continue;
    }

    const { speech, ...timing } = segment;
    let speech_offset = 0;
    do {
      const piece = {
        ...timing,
        speech: '',
        segment_index,
        speech_offset,
        speech_continues: false,
      };
      const room = MIN_TRANSCRIPT_BYTES - 2 - jsonBytes(piece);
      const end = fittingEnd(speech, speech_offset, room);
      if (end === speech_offset) {
        throw Object.assign(
          new Error(
            'Attio transcript segment metadata exceeds the supported page size.'
          ),
          { status: 502 }
        );
      }
      const fragment = {
        ...piece,
        speech: speech.slice(speech_offset, end),
        speech_continues: end < speech.length,
      };
      yield { segment: fragment, bytes: jsonBytes(fragment) };
      speech_offset = end;
    } while (speech_offset < speech.length);
  }
}

export function transcriptPage(
  segments: SpeechSegment[],
  format: 'turns' | 'raw',
  offset: number,
  budget: number
) {
  if (format === 'turns') {
    const { text, starts } = speakerTurns(segments);
    if (offset > text.length)
      throw new InvalidCursorError(
        'Transcript changed. Restart from the first page.'
      );
    let end = fittingEnd(text, offset, budget - 2);
    if (end < text.length) {
      let nextTurn = offset;
      for (const start of starts) {
        if (start > end) break;
        if (start > offset) nextTurn = start;
      }
      if (nextTurn > offset) end = nextTurn;
    }
    return {
      text: text.slice(offset, end),
      starts_mid_turn: offset > 0 && !starts.includes(offset),
      ends_mid_turn: end < text.length && !starts.includes(end),
      nextOffset: end < text.length ? end : null,
    };
  }

  const page: RawSpeech[] = [];
  let used = 2; // JSON array brackets
  let index = 0;
  for (const { segment, bytes } of rawFragments(segments)) {
    if (index < offset) {
      index++;
      continue;
    }
    const entryBytes = bytes + (page.length ? 1 : 0);
    if (used + entryBytes > budget)
      return { segments: page, nextOffset: index };
    page.push(segment);
    used += entryBytes;
    index++;
  }
  if (index < offset)
    throw new InvalidCursorError(
      'Transcript changed. Restart from the first page.'
    );
  return { segments: page, nextOffset: null };
}
