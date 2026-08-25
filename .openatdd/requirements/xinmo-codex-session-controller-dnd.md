# Requirement delivery: xinmo-codex-session-controller-dnd

<!-- openatdd:delivery -->
## Status and merge recommendation

- Status: acceptance contract pending
- Merge recommendation: do not merge yet

## Delivery conclusion

The requirement exists and is waiting for its acceptance and solution gates.

## Human acceptance entry

Delivery acceptance has not started. This section will contain the complete operation chain after implementation and automatic verification.

## Reviewer focus

- Confirm that the acceptance criteria cover the real user outcome.

## Actual changes and acceptance summary

- Implementation has not started.
<!-- /openatdd:delivery -->

<!-- openatdd:acceptance -->
# Acceptance card: xinmo-codex-session-controller-dnd

## Goal

Connect Xinmo Execution to a controller-owned Codex app-server, project real session status, open/start/steer/interrupt bound sessions, and add safe timeline plus workflow-aware board dragging without bypassing human acceptance.

## Suggested user journey

1. The user opens Execution in the Tauri desktop app and sees whether the local Codex controller is connected without losing the existing board when Codex is unavailable.
2. The user starts an unbound ready task or resumes a bound task; Xinmo owns one `codex app-server` connection, binds the returned thread ID, and opens the same Codex task on request.
3. The board updates from real thread/turn/approval/input events while the user continues arranging other work, and a completed AI turn remains in “waiting for you” until human acceptance.
4. The user can steer or interrupt a controller-owned active task, approve or deny a pending command/file request, and receives a local completion notice.
5. The user drags a timeline bar to reschedule work or uses supported board drops to invoke real workflow actions; invalid drops and direct drag-to-complete are rejected.

## Criteria

### AC-01 [AUTO] [BLOCKING] Controller lifecycle is local, single-owner, and failure-tolerant
- Given: Xinmo Desktop runs with or without an installed/working Codex CLI.
- When: the Execution view requests controller state.
- Then: Tauri lazily owns at most one `codex app-server` child and one initialized JSONL client, reports connected/error/offline state, shuts it down with the app, and a startup/protocol failure leaves ordinary task planning usable.
- Evidence: Rust controller lifecycle/protocol tests, Desktop fallback tests, and a production build.

### AC-02 [AUTO] [BLOCKING] Bound tasks can start, resume, steer, interrupt, and open the same Codex session
- Given: a ready task may or may not already contain a valid `codexThreadId`.
- When: the user starts, steers, interrupts, or opens it from Execution.
- Then: Xinmo uses `thread/start` or `thread/resume`, `turn/start`, `turn/steer`, and `turn/interrupt` with revision-checked task binding; duplicate starts are rejected and the Codex deep link always uses the persisted thread ID.
- Evidence: command/protocol tests and Desktop interaction tests with a deterministic fake app-server.

### AC-03 [AUTO] [BLOCKING] Real App Server events drive the board and completion notification
- Given: a controller-owned task is queued, running, waiting for approval/input, interrupted, failed, or has completed an AI turn.
- When: App Server notifications or server requests arrive.
- Then: Xinmo projects the corresponding runtime state into the existing six-column board, stores no duplicate board column, emits a Desktop update event, and AI completion produces a local notice while remaining pending human acceptance.
- Evidence: notification mapping tests, React projection tests, and an event-driven Desktop journey.

### AC-04 [AUTO] [BLOCKING] Approval requests stay human-controlled
- Given: App Server asks to approve a command execution or file change.
- When: the request is displayed in the bound task and the user approves or declines it.
- Then: Xinmo returns exactly one matching JSON-RPC response, keeps the task in “waiting for you” until resolved, and never auto-approves or leaks raw command/environment secrets into persisted task data.
- Evidence: pending-request correlation tests, redaction assertions, and Desktop approval interaction tests.

### AC-05 [AUTO] [BLOCKING] Timeline and board dragging invoke safe persisted actions
- Given: the user views scheduled and workflow-backed tasks.
- When: a timeline bar is dragged or a card is dropped on another board column.
- Then: timeline movement saves a revision-checked planned window; supported board drops invoke start, interrupt, or request-changes actions; unsupported transitions visibly snap back; and no drag can manufacture acceptance or completion.
- Evidence: timeline math tests, drag interaction tests, outbox assertions, and existing acceptance regressions.

## Boundaries

- Included: macOS Tauri controller ownership, stdio JSONL transport, thread binding, real-time runtime projection, start/resume/steer/interrupt/open controls, command/file approval responses, local completion notice, timeline date dragging, and constrained board workflow drops.
- Included: browser-preview mock behavior so the Execution UI remains demonstrable without spawning Codex from a web page.
- Excluded: injecting or controlling the Codex Desktop UI, subscribing to another Codex process's private in-memory events, automatic approval, arbitrary drag-to-state, Provider-native dependency writes, deployment, and multi-host controller coordination.
- Existing human acceptance remains the only completion authority for Codex-bound tasks.
<!-- /openatdd:acceptance -->

<!-- openatdd:solution -->
# Solution card: xinmo-codex-session-controller-dnd

<!-- openatdd:recommendation -->
## Recommendation

Add a small Rust `codex_controller` module inside the existing Tauri process. It lazily owns one stdio `codex app-server`, correlates JSON-RPC requests on background reader threads, holds only volatile runtime/approval state, and uses the existing task row plus outbox as the durable `taskId ↔ codexThreadId` binding. Extend the current Execution view rather than introducing a second dashboard or Node sidecar.
<!-- /openatdd:recommendation -->

<!-- openatdd:rationale -->
## Why this fits

- `AppState`, Tauri events, native notifications, SQLite, task revisions, and the transactional outbox already live in one process, so a Rust module avoids another lifecycle and IPC boundary.
- The installed Codex CLI can generate its current protocol schema; the controller uses only stable v2 methods and tolerant JSON extraction so optional fields do not couple Xinmo to the full experimental schema.
- Runtime and pending approval state are intentionally memory-only. Durable task identity, workflow, planning, and human acceptance continue through the existing task aggregate.
- Browser preview receives deterministic mock controller actions, while real child-process control remains Tauri-only.
<!-- /openatdd:rationale -->

<!-- openatdd:changes -->
## Main changes

1. Add `codex_controller.rs` with binary discovery, child lifecycle, initialize handshake, JSONL request correlation, runtime mapping, redacted pending requests, event emission, notification, and shutdown.
2. Add Tauri commands for controller status/workspace, start/resume plus turn start, steer, interrupt, request-changes, and approval/input responses.
3. Extend Desktop task updates and Observer `task.update` with optional Codex binding/workflow fields so controller actions remain revisioned and synchronize through the current outbox.
4. Expose controller/runtime/request state through `DashboardState`; refresh it from a `codex://state-changed` Tauri event and provide browser-preview mocks.
5. Add Execution card controls and constrained HTML drag/drop. Ready→AI starts a real turn, AI→Ready interrupts, waiting-user→Rework records request changes, and all completion drops are rejected.
6. Add timeline pointer dragging that shifts the existing planned window by day/week/month units and saves it through `updateTask`.
7. Add protocol/parser, persistence/outbox, state projection, drag math, and React interaction coverage plus OpenSpec documentation.
<!-- /openatdd:changes -->

<!-- openatdd:risks -->
## Risks

- Codex App Server is experimental: isolate method strings and tolerant parsers in one module, show protocol errors without taking down Xinmo, and document schema regeneration.
- Finder-launched apps may not inherit a shell PATH: discover an explicit override, common package-manager paths, and installed NVM versions without logging credentials.
- A child request can outlive the UI action: correlate each request once, use bounded waits for client calls, and keep approval callbacks pending until exactly one user response.
- Do not persist raw commands, environments, tokens, or approval payloads. Store only redacted in-memory summaries and task/thread identifiers.
- App Server actions are external side effects, but every start/steer/interrupt/approval originates from an explicit Desktop action covered by DEC-001.
- Human acceptance stays authoritative: AI completion maps to waiting-user and drag-to-complete is structurally unsupported.
<!-- /openatdd:risks -->

<!-- openatdd:exclusions -->
## Deliberate exclusions

- No Codex Desktop injection/CDP, no monitoring another process's private live stream, no automatic approvals, no arbitrary status column writes, no controller daemon shared across machines, and no deployment.
<!-- /openatdd:exclusions -->

## Implementation

- Keep JSON-RPC transport and state mapping in `apps/xinmo-desktop/src-tauri/src/codex_controller.rs`.
- Keep durable workflow mutation in small `lib.rs` helpers that validate expected revisions and enqueue the extended `task.update` payload.
- Keep React API wrappers in `src/lib/backend.ts`, pure drag/date transition rules in execution helpers, and UI orchestration in `ExecutionView.tsx`.

## Impact paths

- `apps/xinmo-desktop/src-tauri/src/codex_controller.rs`
- `apps/xinmo-desktop/src-tauri/src/lib.rs`
- `apps/xinmo-desktop/src/`
- `packages/clawmate-companion/src/core/productivity/`
- `openspec/changes/add-xinmo-codex-session-controller/`

## Acceptance trace

| Acceptance | Implementation | Verification |
|---|---|---|
| AC-01 | Rust controller lifecycle and Dashboard controller status | Lifecycle/parser tests, fallback UI test, build |
| AC-02 | Tauri task/session commands and durable thread binding | Fake protocol tests, outbox tests, interaction tests |
| AC-03 | Notification/request mapping, Tauri event, local notification | Mapping/projection tests and event-driven UI test |
| AC-04 | In-memory redacted requests and one-shot JSON-RPC responses | Correlation/redaction tests and approval UI test |
| AC-05 | Pure board transition rules and timeline shift helper | Drag math, component interaction, acceptance regressions |
<!-- /openatdd:solution -->

<!-- openatdd:details -->
## Traceability notes

This area keeps verification, repair, and runtime-history summaries. Raw machine artifacts live in Git-private runtime storage.
<!-- /openatdd:details -->
