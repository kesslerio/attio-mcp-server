import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import {
  StdioClientTransport,
  getDefaultEnvironment,
} from '@modelcontextprotocol/sdk/client/stdio.js';
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';

const testKey = process.env.ATTIO_TEST_API_KEY;
const meetingId = process.env.ATTIO_TEST_MEETING_ID;
const recordingId = process.env.ATTIO_TEST_CALL_RECORDING_ID;

describe.skipIf(!testKey || !meetingId || !recordingId)(
  'live MCP recording workflow on a designated Attio test recording',
  () => {
    const client = new Client({ name: 'conversation-mcp-test', version: '1' });
    const transport = new StdioClientTransport({
      command: 'node',
      args: ['./dist/cli.js'],
      env: {
        ...getDefaultEnvironment(),
        ATTIO_API_KEY: testKey ?? '',
        ATTIO_MCP_TOOL_MODE: 'full',
        NODE_ENV: 'production',
        MCP_LOG_LEVEL: 'ERROR',
      },
    });

    beforeAll(async () => {
      await client.connect(transport);
    });
    afterAll(async () => {
      await client.close();
      await transport.close();
    });

    it('finds the recording and reads its transcript from the returned Attio link', async () => {
      const detail = await client.request(
        {
          method: 'tools/call',
          params: {
            name: 'call_recordings_get',
            arguments: {
              meeting_id: meetingId,
              call_recording_id: recordingId,
            },
          },
        },
        CallToolResultSchema
      );
      expect(detail.isError).toBe(false);
      const data = detail.structuredContent?.data as
        | { web_url?: string; status?: string }
        | undefined;
      expect(data?.status).toBe('completed');
      expect(data?.web_url).toBeTypeOf('string');

      const transcript = await client.request(
        {
          method: 'tools/call',
          params: {
            name: 'call_transcripts_get',
            arguments: { url: data?.web_url },
          },
        },
        CallToolResultSchema
      );
      expect(transcript.isError).toBe(false);
      const speech = transcript.structuredContent?.data as
        | { text?: string }
        | undefined;
      expect(Boolean(speech?.text?.length)).toBe(true);
    });
  }
);
