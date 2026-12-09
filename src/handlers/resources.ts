/**
 * Handlers for resource-related requests
 */
import { Server } from '@modelcontextprotocol/server';
import {
  ListResourcesResult,
  ListResourceTemplatesResult,
  ReadResourceResult,
  ProtocolErrorCode as ErrorCode,
} from '@modelcontextprotocol/server';
import { ServerContext } from '@/server/createServer.js';
import { withGlobalContext } from '@/api/lazy-client.js';
import { getCompanyDetails } from '@/objects/companies/index.js';
import { getPersonDetails } from '@/objects/people/index.js';
import { getListDetails } from '@/objects/lists.js';
import {
  parseResourceTarget,
  type ParsedResourceTarget,
} from '@/utils/uri-parser.js';
import { ResourceType, AttioRecord, AttioList } from '@/types/attio.js';
import {
  ResourceProtocolError,
  resourceFailure,
} from '@/handlers/resource-errors.js';
import {
  getResourceTemplatesPayload,
  getStaticResourceCatalog,
  getStaticResourcesPayload,
  isModernRequest,
  isNonCacheableModernRequest,
  NON_CACHEABLE_HINT,
  STATIC_CACHEABLE_HINT,
} from '@/utils/mcp-discovery.js';
import { resolveActiveToolsets } from '@/config/toolsets.js';
import {
  getMcpAppResourceHtml,
  isMcpAppResourceUri,
  MCP_APP_MIME_TYPE,
  MCP_APP_RESOURCES,
} from '@/ui/index.js';

/**
 * Registers resource-related request handlers with the server
 *
 * @param server - The MCP server instance
 */
export function registerResourceHandlers(
  server: Server,
  context?: ServerContext
): void {
  server.setRequestHandler(
    'resources/templates/list',
    async (request, extra): Promise<ListResourceTemplatesResult> => {
      try {
        if (request.params?.cursor !== undefined) {
          throw new ResourceProtocolError(
            ErrorCode.InvalidParams,
            'Resource template listing does not support cursors'
          );
        }
        const { resourceTemplates } = getResourceTemplatesPayload();
        return isNonCacheableModernRequest(extra)
          ? { resourceTemplates, ...NON_CACHEABLE_HINT }
          : { resourceTemplates };
      } catch (error) {
        throw resourceFailure(error, 'list');
      }
    }
  );

  server.setRequestHandler(
    'resources/list',
    async (request, extra): Promise<ListResourcesResult> => {
      try {
        if (request.params?.cursor !== undefined) {
          throw new ResourceProtocolError(
            ErrorCode.InvalidParams,
            'Resource listing does not support cursors'
          );
        }
        const { resources } = getStaticResourcesPayload();
        return isNonCacheableModernRequest(extra)
          ? { resources, ...NON_CACHEABLE_HINT }
          : { resources };
      } catch (error) {
        throw resourceFailure(error, 'list');
      }
    }
  );

  server.setRequestHandler(
    'resources/read',
    async (request, extra): Promise<ReadResourceResult> => {
      try {
        const uri = request.params.uri;

        if (isMcpAppResourceUri(uri)) {
          const html = getMcpAppResourceHtml(uri)!;
          const descriptor = MCP_APP_RESOURCES.find((r) => r.uri === uri);
          const result: ReadResourceResult = {
            contents: [
              {
                uri,
                text: html,
                mimeType: MCP_APP_MIME_TYPE,
                ...(descriptor ? { _meta: descriptor._meta } : {}),
              },
            ],
          };
          if (isModernRequest(extra)) {
            return isNonCacheableModernRequest(extra)
              ? { ...result, ...NON_CACHEABLE_HINT }
              : { ...result, ...STATIC_CACHEABLE_HINT };
          }
          return result;
        }

        let target: ParsedResourceTarget;
        try {
          target = parseResourceTarget(uri);
        } catch (error) {
          throw new ResourceProtocolError(
            ErrorCode.InvalidParams,
            'Invalid resource URI',
            error
          );
        }

        if (target.kind === 'static') {
          const catalog = context
            ? await withGlobalContext(context, async () =>
                getStaticResourceCatalog()
              )
            : getStaticResourceCatalog();
          const result: ReadResourceResult = {
            contents: [
              {
                uri: target.uri,
                text: JSON.stringify(catalog, null, 2),
                mimeType: 'application/json',
              },
            ],
          };
          if (isNonCacheableModernRequest(extra)) {
            return { ...result, ...NON_CACHEABLE_HINT };
          }
          if (isModernRequest(extra)) {
            if (resolveActiveToolsets().selectedByHeader) {
              return {
                ...result,
                ttlMs: 60_000,
                cacheScope: 'private' as const,
              };
            }
            return { ...result, ...STATIC_CACHEABLE_HINT };
          }
          return result;
        }

        const { resourceType, id } = target;
        if (
          resourceType !== ResourceType.COMPANIES &&
          resourceType !== ResourceType.PEOPLE &&
          resourceType !== ResourceType.LISTS
        ) {
          throw new ResourceProtocolError(
            ErrorCode.InvalidParams,
            'Unsupported resource URI'
          );
        }

        const readResource = async (): Promise<ReadResourceResult> => {
          let record: AttioRecord | AttioList;
          switch (resourceType) {
            case ResourceType.COMPANIES:
              record = await getCompanyDetails(id);
              break;
            case ResourceType.PEOPLE:
              record = await getPersonDetails(id);
              break;
            case ResourceType.LISTS:
              record = await getListDetails(id);
              break;
          }
          const result: ReadResourceResult = {
            contents: [
              {
                uri,
                text: JSON.stringify(record, null, 2),
                mimeType: 'application/json',
              },
            ],
          };
          return isModernRequest(extra)
            ? { ...result, ...NON_CACHEABLE_HINT }
            : result;
        };
        return await (context
          ? withGlobalContext(context, readResource)
          : readResource());
      } catch (error) {
        throw resourceFailure(error, 'read');
      }
    }
  );
}
