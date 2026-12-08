# Documentation Hub

Index of user, deployment, and developer documentation for the Attio MCP Server (v2.4).

## Getting Started

1. **[Main README](../README.md)** - Overview, 93-tool catalog summary, installation tiers, and quick start
2. **[Getting Started](getting-started.md)** - Local setup and configuration walkthrough
3. **[User Guide](user-guide.md)** - Common CRM workflows and query patterns
4. **[Claude Desktop Configuration](claude-desktop-config.md)** - Desktop client setup
5. **[Troubleshooting](../TROUBLESHOOTING.md)** - Common errors and fixes

## Tool & API Reference

- **[Attio Tools Reference](tools/attio-tools-reference.md)** - Overview of the canonical v2 tools (records, scoped writes, notes, lists, meetings/calls, threads/comments, activities, views, files, emails, SQL, briefings, discovery)
- **[Universal Tools API Reference](universal-tools/api-reference.md)** - Supported search inputs, collection continuation (U5), capability discovery (`capabilities_get`), record merge policies, and parameter validation
- **[Migration Guide](MIGRATION-GUIDE.md)** - v2 resource-first tool naming map, call-only aliases, and legacy tool removal
- **[Lists Tools Guide](mcp-tools/lists-tools.md)** - List configuration, access controls, agent-readable summaries, and entry operations
- **[Advanced Search Guide](usage/advanced-search.md)** - Multi-criteria filtering and operators
- **[Prompts API](api/prompts-api.md)** - Pre-built sales workflow prompts and templates

## Protocol & Remote Deployment

- **[MCP Protocol Communication](mcp-protocol-communication.md)** - Stdio and HTTP wire contracts (`2026-07-28` + legacy compatibility), static resource discovery (`attio://catalog/capabilities`), and logging rules
- **[Cloudflare Worker Remote Deployment](../examples/cloudflare-mcp-server/README.md)** - Self-hosted Worker with `@modelcontextprotocol/server` `createMcpHandler`, `@cloudflare/workers-oauth-provider`, exact `Origin` validation, and shared `CURSOR_KEYRING`
- **[ChatGPT Developer Mode](chatgpt-developer-mode.md)** - Remote connector setup, safety annotations, and approval flows
- **[OAuth Authentication Guide](guides/oauth-authentication.md)** - Attio OAuth setup, PKCE flow, and token refresh
- **[Docker Guide](deployment/docker-guide.md)**, **[Docker Security Guide](deployment/security-guide.md)**, and **[Write Governance & Limits](deployment/security.md)** - Container deployment, hardening, `MCP_READ_ONLY_MODE`, and `MCP_PROTECTED_FIELDS`

## Configuration

- **[Field Verification Configuration](configuration/field-verification.md)** - Post-update persistence verification
- **[Warning Filter Configuration](configuration/warning-filters.md)** - Cosmetic vs semantic mismatch handling
- **[Search Scoring Configuration](configuration/search-scoring.md)** - Relevance scoring and caching variables
- **[Claude Skills](usage/skills/README.md)** - Generating workspace-specific schema skills with `attio-discover`

## Development & Testing

- **[Developer Guide](universal-tools/developer-guide.md)** - Structured result contracts, output schemas, and architecture boundaries
- **[Testing Guide](testing.md)** - Unit, offline, integration, E2E, and MCP test commands
- **[Integration CI Selection](testing/integration-ci.md)** - Live Attio CI prerequisites and scopes
- **[Contributing Guidelines](../CONTRIBUTING.md)** - PR standards, commit format, and quality gates

---

[Return to Main README](../README.md)
