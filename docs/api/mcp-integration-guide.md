# Attio MCP Integration Guide

This guide explains how to integrate the Attio MCP server with Claude to enable AI-assisted CRM interactions.

> **⚠️ Important**: If you encounter connection errors like "input_schema does not support oneOf, allOf, or anyOf at the top level", see the [MCP Schema Guidelines](../mcp-schema-guidelines.md).

## Prerequisites

- A valid Attio API key
- Claude desktop application or API access
- Node.js (v18 or higher) for running the MCP server

## Setup Steps

### 1. Install the Attio MCP Server

> ⚠️ **Note**: The npm package name is `attio-mcp` (not `attio-mcp-server`)

```sh
npm install attio-mcp
```

### 2. Configure Environment Variables

Create a `.env` file with your Attio API credentials:

```
ATTIO_API_KEY=your_api_key_here
```

### 3. Configure Claude Desktop

Add the following configuration to Claude Desktop:

```json
{
  "mcpServers": {
    "attio": {
      "command": "npx",
      "args": ["attio-mcp"],
      "env": {
        "ATTIO_API_KEY": "YOUR_ATTIO_API_KEY"
      }
    }
  }
}
```

### 4. Testing the Integration

To verify your setup, ask Claude a simple question about your Attio data:

```
Show me the most recent companies in our CRM
```

## Troubleshooting

### Common Issues

1. **Authentication Errors**
   - Verify your API key is correct
   - Check that the environment variables are properly loaded

2. **Connection Issues**
   - Ensure the MCP server is running
   - Check for network connectivity to Attio's API

3. **Rate Limiting**
   - The Attio API has rate limits that may affect performance
   - Consider implementing caching for frequently accessed data

## Best Practices

1. **Be Specific with Queries**
   - Provide Claude with specific search criteria
   - Reference records by name or URI when possible

2. **Leverage Conversation Context**
   - Claude remembers previously mentioned records
   - You can refer back to companies or people from earlier in the conversation

3. **Complex Workflows**
   - Break down complex tasks into smaller steps
   - Guide Claude through multi-step processes

## Using Docker

If you prefer to run the MCP server in Docker:

1. Pull the image:

   ```sh
   docker pull attio-mcp-server:latest
   ```

2. Run the container:

   ```sh
   docker run -p 3000:3000 \
     -e ATTIO_API_KEY=your_api_key_here \
     attio-mcp-server:latest
   ```

3. Configure Claude to use the containerized server:
   ```json
   {
     "mcpServers": {
       "attio": {
         "url": "http://localhost:3000"
       }
     }
   }
   ```

## Understanding the URI Scheme

Claude references Attio resources using the following URI formats:

- Static capabilities and schema catalog: `attio://catalog/capabilities`
- Companies: `attio://companies/{id}`
- People: `attio://people/{id}`
- Lists: `attio://lists/{id}`

Record and list URIs serve as persistent identifiers across conversations and are
advertised as URI templates via `resources/templates/list`. Templates describe
addressability only and never promise that a specific record exists or is
authorized.

Resource IDs must be a single nonempty segment using letters, digits, `.`, `_`,
`~`, or `-`, and cannot be `.` or `..`. Paths, percent escapes, query strings,
and fragments are rejected.

`resources/read` returns JSON text and preserves the requested URI in
`contents[].uri`. Reading `attio://catalog/capabilities` returns the static,
mode-filtered capability and schema catalog with zero CRM calls and no workspace
data or secrets. Reading a CRM record or list URI performs a fresh authorization
check against Attio and is always marked private (`cacheScope: "private"`,
`ttlMs: 0`) on 2026-07-28 connections. Malformed, unsupported, or missing
resources return a protocol invalid-params error (`-32602`); the maintained SDK
maps the internal legacy resource-not-found code to this wire code for every
supported protocol revision. Access failures and upstream outages return a
sanitized internal protocol error (`-32603`). These are JSON-RPC errors, not
tool `content`/`isError` results. Resource errors do not include upstream
response bodies or credentials.

`resources/list` and `resources/templates/list` are completely static and
CRM-independent: they list `attio://catalog/capabilities` and the
company/person/list URI templates without calling Attio or requiring credentials.
Discovery cursors, including an empty cursor, are unsupported and rejected with
`-32602` before any work; no `nextCursor` is emitted.

To browse workspace companies, people, or lists, use explicit paged tools such as
`records_search` and `lists_list` to find identifiers, then read authorized
`attio://` URIs directly. This replaces the earlier behavior that eagerly
enumerated record samples during `resources/list`.

## Security Considerations

- Your Attio API key grants access to your CRM data
- Store API keys securely and never expose them in public code
- Consider using environment variables or a secrets manager
- Use Attio's permissions system to limit access as needed

## Claude Capabilities

When integrated with the Attio MCP server, Claude can:

1. **Search and Retrieve**
   - Find records by name, industry, email, etc.
   - Read detailed information about specific records

2. **Create and Update**
   - Add notes to records
   - Update record information

3. **List Management**
   - View list contents
   - Add/remove records from lists

4. **Data Analysis**
   - Summarize information across records
   - Generate insights from your CRM data

## Related Documentation

- [API Overview](./api-overview.md)
- [Companies API](./companies-api.md)
- [People API](./people-api.md)
- [Lists API](./lists-api.md)
