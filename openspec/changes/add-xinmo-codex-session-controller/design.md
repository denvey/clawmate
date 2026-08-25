# Design: Xinmo Codex Session Controller and safe execution dragging

## Decisions

1. The Tauri process owns one lazy `codex app-server --stdio` child and initializes it as a tolerant JSONL/JSON-RPC client.
2. The durable binding is the existing task `codexThreadId`; runtime, turn IDs, and pending approval/input requests remain memory-only.
3. The controller only starts or resumes sessions explicitly selected in Xinmo. It does not claim another Codex client's live event stream.
4. Commands and file changes always use `approvalPolicy: on-request` with the user as reviewer. Xinmo never auto-approves.
5. App Server notifications project queued, running, waiting, interrupted, failed, and completed states without adding a persisted board-column field.
6. AI completion transactionally changes workflow to `awaiting_acceptance`, emits a local notice, and never sets task status to completed.
7. Start, interrupt, request-changes, and schedule edits reuse the existing task revision and transactional outbox.
8. Board drops are an allow-list of workflow actions. Timeline dragging only shifts an existing planned window and preserves its duration.
9. Browser preview uses deterministic in-memory controller mocks and never spawns a local Codex process.
10. Protocol-specific method strings and tolerant parsing stay isolated in `codex_controller.rs`; upgrades are checked against `codex app-server generate-json-schema`.

## Data flow

```text
Execution UI
    |
    +--> revisioned task action --> SQLite transaction + outbox
    |
    +--> explicit Codex action --> Tauri Codex Controller --> codex app-server
                                            |
                                            +--> JSONL events/requests
                                                        |
                                                        +--> runtime projection + UI event
                                                        +--> human approval/input panel
                                                        +--> terminal workflow projection
```

## Safety boundaries

- Pending request summaries are redacted before reaching the UI and are never written to task data or outbox payloads.
- A pending request is removed before its response is sent and restored only when sending fails, preventing duplicate approvals.
- Retryable App Server errors remain running; only terminal errors request changes.
- Unknown future turn statuses do not default to completed.
- Direct drag-to-complete is structurally rejected.

