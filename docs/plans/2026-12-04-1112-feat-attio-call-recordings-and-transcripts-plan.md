---
title: Attio Call Recordings and Transcripts - Plan
type: feat
date: 2026-12-04
topic: attio-call-recordings-and-transcripts
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-brainstorm
execution: code
---

# Attio Call Recordings and Transcripts - Plan

## Goal Capsule

- **Objective** Sales closers can find a recorded Attio conversation from a CRM record or a shared call link and verify what was said.
- **Product authority** This contract captures the agreed v1 scope for issues [#1151](https://github.com/kesslerio/attio-mcp-server/issues/1151) and [#1152](https://github.com/kesslerio/attio-mcp-server/issues/1152). Attio's current OpenAPI governs upstream access and recording behavior.
- **Means** Use the existing structured MCP read path with request-scoped Attio GETs and sealed continuation (KTD1–KTD4).
- **Open blockers** None. Stop if an approved flow is infeasible or requires broader credential access.
- **Delivery** One feature PR covering both issues. Implementation and verification precede shipping.

---

## Product Contract

### Summary

Add read-only meeting, recording, and transcript tools to the Attio MCP server. A closer can find a call from a linked record or a copied Attio URL and retrieve timestamped speech in pages.

### Problem Frame

When a teammate records a demo or partner call, a closer needs the actual wording to draft a follow-up or check a pricing ask, a timeline, or who committed to the next action. Meeting metadata identifies the call. Notes may omit the exchange the closer needs.

### Key Decisions

- **Ship both issues as one workflow.** The record-to-transcript flow is usable when callers can discover the meeting and open its recording. Governs R1, R2, R3, R5. (session-settled: user-approved — chosen over shipping recording lookup first: callers can start from a CRM record without already knowing the meeting ID)
- **Accept copied Attio links in v1.** A shared link gives callers a starting point when their credential supports recording reads and cannot list meetings. Governs R4. (session-settled: user-approved — chosen over requiring IDs for direct lookup: callers can paste the link they already have)
- **Use the transcript carried by recording details.** Attio documents this as the current source and scopes the deprecated transcript endpoint to workspace tokens. Governs R5. [Attio OpenAPI](https://api.attio.com/openapi/api)

### Actors

- A1. The sales closer identifies the conversation and checks what was said.
- A2. The MCP client calls the read tools with the caller's configured Attio credential.
- A3. Attio supplies meeting and recording data and decides whether the credential can access it.

### Requirements

**Meeting discovery and recording metadata**

- R1. `list_meetings` supports linked object and record, participant emails, time bounds, sort, timezone, and pagination using Attio's filter semantics. The linked object and record ID must be supplied together. Tool guidance explains that linked-record and participant filters combine with OR.
- R2. Meeting list and ID lookup through `get_meeting` return consistent meeting IDs, title and timing, participant emails and organizer indicators, and linked object and record references where Attio supplies them.
- R3. `list_call_recordings` pages through a meeting's recordings, and `get_call_recording` retrieves one by meeting and recording ID. Both expose the meeting and recording IDs, status, creation time, and Attio web link. Transcript content and temporary media download links are outside recording metadata.
- R4. Recording detail and transcript lookup accept an explicit meeting and recording ID pair or a copied link of the form `https://app.attio.com/<workspace>/calls/<meeting_id>/<call_recording_id>` with an optional `/transcript` suffix. A link supplies IDs for the ordinary Attio API lookup. Invalid or ambiguous input produces an actionable validation error before contacting Attio.

**Transcript retrieval**

- R5. `get_call_transcript` returns chronological, timestamped speaker turns from the transcript included in the recording details. It combines consecutive speech from the same speaker and preserves Attio's speaker labels. An opt-in raw segment view preserves the speech, original timing, and source speaker labels.
- R6. Both transcript views return a bounded page and indicate how to continue when more content exists. Paging an unchanged transcript preserves its order and speech without gaps or duplicates, including during a long single-speaker turn.
- R7. Transcript lookup distinguishes a recording still processing, a failed recording, and a completed recording whose transcript is unavailable. Each state explains what the caller can do next.

**Access and beta behavior**

- R8. Each lookup uses the caller's effective Attio credential, and Attio's access decision governs the result. A continuation applies only to the original credential, query, and resource and confers no access by itself.
- R9. Tool descriptions identify the upstream beta, required scopes, and supported token levels. Where distinguishable, errors explain credential or scope problems, unavailable beta access, and missing resources. Upstream responses that do not reveal whether a recording exists stay ambiguous to the caller.
- R10. The tools are read-only. The MCP server keeps transcript text, participant emails, and temporary media URLs out of logs.

### Key Flows

- F1. **Start from a CRM record.** A1 asks A2 to find calls linked to a record. A2 lists meetings, reads meeting details as needed, selects a recording from the meeting, and retrieves transcript pages. Covers R1–R3, R5–R9.
- F2. **Start from a shared call.** A1 gives A2 an Attio call URL or the ID pair. A2 looks up the recording or transcript directly under the existing credential, without a meeting list or detail prerequisite. Covers R3–R9.

```mermaid
flowchart TB
  Record[CRM record] --> Meetings[Matching meetings]
  Meetings --> Recordings[Recordings for the selected meeting]
  Recordings --> Lookup[Selected recording]
  Direct[Attio call link or ID pair] --> Lookup
  Lookup --> Transcript[Timestamped transcript pages]
```

### Acceptance Examples

- AE1. A workspace credential with the required scopes searches by linked record and participant. Attio returns a record match, a participant-only match, and another page. The results reflect the documented OR behavior, preserve the meeting references, and support opening a recording from either page. Covers R1–R3, R9.
- AE2. A user-scoped credential with recording read access opens a valid Attio /transcript link even though meeting listing is unavailable to it. A malformed link or a request that supplies both a link and an ID pair fails input validation. Covers R4, R8, R9.
- AE3. A long transcript includes consecutive segments from one speaker, a speaker change, and a long uninterrupted turn. Following the continuation in either view reaches the end without missing or duplicating speech. The default view shows speaker turns, and the raw view preserves segment times. Covers R5, R6.
- AE4. Three recording fixtures report processing, failed, and completed with an absent transcript. The processing result suggests trying again later. The failed and unavailable results identify the condition and link back to Attio for inspection when a web link is available. Covers R7.
- AE5. The same call link works with an authorized credential and returns no transcript content using a denied credential. A continuation copied to a different credential, recording, query, or format does not resume. A recording metadata lookup returns the Attio web link with no transcript text or temporary download link. Covers R3, R6, R8–R10.

### Scope Boundaries

- Defer media playback and download, recording or meeting mutations, and use of the deprecated transcript endpoint.
- Defer speaker identity reconciliation with participant emails. A device label is valid source data.
- Follow-up drafting, transcript summarization, and workspace-wide transcript search may consume these tools in the future.

### Dependencies and Assumptions

- Attio documents meeting list as workspace-token only with `meeting:read` and `record_permission:read`. Meeting detail supports workspace and user tokens with the same scopes. Recording list, recording detail, and the inline transcript support workspace and user tokens with `meeting:read` and `call_recording:read`. Scope grants and applicable Attio access are prerequisites for the corresponding flow. [Attio OpenAPI](https://api.attio.com/openapi/api)
- The issue author reported a 33-minute call yielding about 4,900 segments and 125 KB of speaker-merged text in one recording-detail response. This is a sizing example for R6, with live behavior still to be verified during implementation. [#1152 endpoint findings and sample call](https://github.com/kesslerio/attio-mcp-server/issues/1152#issuecomment-7421111711)

### Implementation Evidence

- Verify the page budget and continuation against a synthetic long call in U2.
- Verify the required scopes and allowed and denied calls in a designated Attio test workspace when the fixture and credentials are available.

### Sources

- [#1151 meeting lookup and combined workflow](https://github.com/kesslerio/attio-mcp-server/issues/1151#issuecomment-7421112261)
- [#1152 recording lookup, transcript, and copied link requirements](https://github.com/kesslerio/attio-mcp-server/issues/1152#issuecomment-7421111711)
- [Attio meeting list filters](https://docs.attio.com/rest-api/endpoint-reference/meetings/list-meetings) and [recording detail reference](https://docs.attio.com/rest-api/endpoint-reference/call-recordings/get-call-recording)

---

## Planning Contract

**Product Contract preservation** Product scope and stable IDs unchanged. Planning questions are now decisions or verification items. The proposed operation labels in R1–R5 map to the resource-first discovery names in KTD1.

### Key Technical Decisions

- KTD1. **One full-mode registration group for meeting and call reads.** Advertise `meetings_list`, `meetings_get`, `call_recordings_list`, `call_recordings_get`, and `call_transcripts_get` through the canonical v2 catalog and shared structured result dispatcher. These are new operations. Keep migration aliases for previously shipped names and preserve the search-only allowlist. Governs R1–R5, R9. See `docs/tools/tool-quality-standards.md` and `src/handlers/tools/registry.ts`.
- KTD2. **Delegate access to Attio on every request.** Use the effective request credential through the shared Attio client factory, with payload diagnostics disabled for the conversation family. Validate a copied HTTPS link locally and use only its UUIDs on the configured API origin. Return safe errors using the shared execution codes. Pass known HTTP status and use fixed messages without upstream bodies, call contents, or signed URLs. Leave default OAuth grants as issued and document the explicitly requested scopes and workspace listing restriction. Governs R4, R8–R10.
- KTD3. **Use the existing continuation contract.** Bind list cursors to operation, effective credential, meeting or filters, and page size. Seal Attio's native next cursor. Bind transcript cursors to canonical IDs, format, and page budget. Resume a deterministic page position after a fresh authorized recording GET. Reject invalid cursors before the GET. Clients can restart after expiration, a process restart, or a Worker request routed to a different isolate. If an Attio list cursor cannot fit the existing token contract, return the available results with explicit truncation. Governs R1, R3, R6, R8. Reuse `src/handlers/tools/result-cursor.ts`.
- KTD4. **Bound the serialized transcript page.** Default to an 8 KiB transcript data budget and allow up to 16 KiB. Build merged turns from consecutive source segments in Attio's order and render timestamped text in the shared JSON envelope. Preserve the whole envelope, including its cursor, in the text channel. Preserve raw segment fields and timing, splitting exceptionally large individual speech fields into marked fragments on code-point boundaries. Resume with exact text order and no gaps for an unchanged source. Skip a duplicate prose companion. Governs R5–R7.

### High-Level Technical Design

The sketch shows where input, credentials, and transcript data cross boundaries. The existing registry supplies discovery and the dispatcher supplies the result envelope.

```mermaid
flowchart TB
  Client[MCP call] --> Input[Validate arguments or parse call URL]
  Input --> Cursor[Verify continuation against request and credential]
  Cursor --> Read[Attio GET with active credential]
  Read --> State{Recording or transcript state}
  State -->|Transcript available| Page[Normalize and bound one page]
  State -->|Processing, failed, unavailable| Status[Return status and guidance]
  Read -->|Denied or missing| Error[Safe execution error]
  Page --> Result[Structured MCP result]
  Status --> Result
```

| Surface          | Input and continuation                                                               |
| ---------------- | ------------------------------------------------------------------------------------ |
| Meeting list     | Optional record pair, participant emails, time bounds, sort, timezone, limit, cursor |
| Meeting detail   | Meeting UUID                                                                         |
| Recording list   | Meeting UUID, limit, cursor                                                          |
| Recording detail | Meeting and recording UUID pair, or canonical Attio link                             |
| Transcript       | Same identifier options as recording detail, plus format, page budget, cursor        |

### Risks and Dependencies

- Transcript and attendee content can appear in upstream errors or debug logs. U1 and U3 trace the shared client and dispatcher logging boundaries and test both with synthetic markers.
- Live proof requires a designated nonproduction fixture and appropriately scoped credentials. Use the documented test workspace only when available. Record skipped live proof distinctly from executed offline coverage.

---

## Implementation Units

### U1. Add read-only Attio conversation operations

- **Goal** Normalize upstream meetings and recordings and keep each GET scoped to the caller.
- **Requirements** R1–R4, R7–R10.
- **Dependencies** None.
- **Files** `src/api/operations/conversations.ts`, `test/handlers/tools/conversations.test.ts`.
- **Approach** Validate IDs and filters prior to I/O. Send Axios query parameters to Attio's meetings and nested recording endpoints. Use explicit safe projections for meeting and recording fields. Use the detail response's inline transcript fields only in the transcript tool. Convert recognizable upstream failures to actionable messages without logging response payloads.
- **Patterns to follow** `src/api/attio-client.ts`, `src/api/operations/retry.ts`, `src/utils/secure-error-handler.ts`.
- **Test scenarios**
  - Covers AE1. Two pages from the meeting endpoint preserve native continuation and all normalized references.
  - Covers AE2. A valid copied link makes the same nested GET as the ID pair. Invalid host, ID, or mixed inputs trigger zero API calls.
  - Covers AE5. Denied and ambiguous missing responses publish no data and preserve their safe execution codes.
- **Verification** Paths, filters, and projected fields match the current Attio OpenAPI. Metadata never includes the transcript or download URL.

### U2. Page transcript speech and handle recording states

- **Goal** Read long calls in timestamped or raw form.
- **Requirements** R5–R8.
- **Dependencies** U1.
- **Files** `src/handlers/tool-configs/conversations/transcript.ts`, `test/handlers/tools/conversations.test.ts`.
- **Approach** Separate pure page generation from Attio I/O. Use deterministic representation and indexed continuation per KTD3 and KTD4. Return actionable processing, failed, or unavailable results without a continuation.
- **Patterns to follow** `src/handlers/tools/result-cursor.ts`, `src/handlers/tools/result-schemas.ts`.
- **Test scenarios**
  - Covers AE3. Traverse a synthetic 4,900-segment transcript and compare both reconstructions with the source. Include an oversized speech segment and non-ASCII text.
  - Covers AE4. Distinguish processing, failed, and completed with a null transcript.
  - Covers AE5. Replay with a different principal, record, format, or budget is rejected before upstream I/O. If the original credential loses access after page one, a fresh Attio request denies page two without speech or a cursor.
- **Verification** Both formats are bounded and progress until the final page.

### U3. Publish and verify the five MCP tools

- **Goal** Make the workflow discoverable and callable through the project's existing entry points.
- **Requirements** R1–R10.
- **Dependencies** U1, U2.
- **Files** `src/constants/tool-names.ts`, `src/handlers/tool-configs/conversations.ts`, `src/handlers/tools/registry.ts`, `src/handlers/tools/dispatcher/core.ts`, `src/handlers/tools/dispatcher/logging.ts`, `src/handlers/tools/result-schemas.ts`, `test/handlers/tools/conversations.test.ts`, `test/e2e/mcp/core-operations/conversations.mcp.test.ts`, public tool reference.
- **Approach** Register one full-mode group outside the universal resource enum. Use shared operation descriptors and result validation. Use metadata-only debug logging for this group. Document v1 scope, filters, credential requirements, and copied URL and cursor usage. Verify a generated catalog against the tool contract. The tracked pre-migration snapshot remains historical.
- **Patterns to follow** `src/handlers/tool-configs/workspace-members.ts`, `src/utils/mcp-discovery.ts`, `test/cloudflare/credential-concurrency.test.ts`.
- **Test scenarios**
  - Full discovery lists five canonical names with beta and permission guidance. Search-only discovery and execution retain existing behavior.
  - Simultaneous requests use their respective Attio credentials. Participant filters and synthetic upstream transcript markers stay out of debug logs.
  - Run a real MCP lookup with a designated recording and authorized nonproduction credentials when available.
- **Verification** Tools invoke through the normal dispatcher and expose matching structured outputs and compatibility text.

---

## Verification Contract

- Run `bun run typecheck`, `bun run build`, `bun run lint:check`, and the project's offline test suite.
- Run the focused conversation, discovery, credential isolation, and cursor tests. Exercise stdio or Worker call dispatch with synthetic Attio responses, including denied calls.
- Run `bun run test:mcp test/e2e/mcp/core-operations/conversations.mcp.test.ts` when authorized fixture variables are available. Report live test coverage separately.

---

## Definition of Done

- U1–U3 pass their behavioral checks and satisfy the Product Contract.
- Current discovery and public documentation agree on the five tools.
- Tests prove credential binding, input validation before I/O, bounded transcript output, and the log boundary.
- The PR contains the scoped implementation and the evidence for checks actually run. Remove any abandoned experimental code before opening it.
