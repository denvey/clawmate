# Xinmo Productivity Core Design

## Design Goals

1. Keep provider-specific fields outside the domain and tool contracts.
2. Preserve a useful local-only mode with no external service requirement.
3. Let the configured planning Agent classify tasks and generate bounded, explainable daily candidates without placing model credentials in Desktop.
4. Keep long-term memory user-controlled and bounded.
5. Avoid leaking credentials or user task content through process execution errors.

## Alternatives

- Directly call Feishu and Toggl from each tool: rejected because it couples the Agent contract to current vendors.
- Make Desktop the task database: rejected because it creates a second authority and conflict-prone synchronization.
- Let Desktop call an LLM directly: rejected because it would duplicate Agent policy and expose model credentials to the client.
- Store all conversation facts automatically: rejected because users need explicit control over persistent memory.

## Key Decisions

- OKR and task domains resolve a workspace-scoped data-source policy at runtime: `local` uses the local Provider, `remote` lets Feishu replace the visible snapshot, and `merge` unions both with Feishu winning duplicate IDs. Switching modes never deletes hidden data.
- Merge-mode creates default to local storage. Existing entities route updates back to the Provider that owns their ID. Desktop Objective/KR creation and deletion are deliberately local-only; Feishu destructive OKR operations remain outside the automatic Observer path.
- Feishu task reads can target tasks assigned to the current user or all tasks related to the current user. The Desktop default is `related`, avoiding an empty snapshot when the user created or follows tasks without being an assignee.
- Feishu task deletion is a direct OpenAPI operation, not an AI action. The Provider accepts it only from an Observer event carrying Desktop's explicit high-risk confirmation, checks the full millisecond task revision, and then invokes `task.tasks.delete` through `lark-cli`. In merge mode, only an explicit remote not-found result may route deletion to Local; provider failures propagate and keep the event retryable/visible.
- Objective, KR, projects, tasks, plans, candidates, time and Observer state live under `~/.openclaw/xinmo/workspaces/<workspaceId>/`; memory, mood and delivery state remain under `agents/<agentId>/`. Existing `main` execution files are copied into `workspaces/personal` on first read.
- Each Agent resolves one configured workspace and cannot select another workspace through a tool or Gateway request parameter. Multiple personal Agents can share `personal`; an external Agent must use a separate workspace.
- Projects have one primary KR, optional supporting KRs, and an optional managed Feishu task-list binding.
- Task classification carries confidence, reason, status, source and a user lock. Results below `0.8` require confirmation; locked paths cannot be overwritten by AI.
- Desktop/Feishu tasks enter a persistent classification queue. A silent one-minute OpenClaw cron assigned to the workspace planning Agent consumes the queue, reads only allowlisted execution-context IDs, and submits structured results; task text is always untrusted data. Failed or offline runs leave jobs pending for the next run.
- Quick-add AI improvement calls the planning Agent's configured model through OpenClaw's trusted runtime and returns only a bounded draft title plus optional step suggestions. It never creates tasks itself; Desktop requires a second explicit action before materializing a suggested breakdown.
- Daily candidates are limited to five, including at most two uncreated actions. New actions are created only when the user accepts the candidate.
- Feishu and Toggl adapters execute CLI commands with argument arrays, never through a shell.
- Feishu task-only Xinmo metadata uses schema v2 in `extra`, with schema v1 read compatibility. Managed list changes preserve unrelated Feishu list memberships.
- Read-only CLI calls may retry transient network errors. Writes are not automatically retried.
- Memory writes require `confirmed: true`; memory listing and deletion remain first-class tools.
- Mood summaries report counts, averages, and simple trends without diagnosis.
- Observer v2 adds workspace, project, candidate, classification and source fields while accepting v1 devices during migration.
- Observer writes carry stable `eventId` values. Processed events are bounded, action-specific reconciliation covers interrupted retries, and stale revisions return conflicts.
- Daily-plan Observer writes use plan `expectedRevision` as their resource-level concurrency guard. Their workspace `baseRevision` remains zero by design so unrelated companion or summary changes do not create false conflicts; resubmitting a conflicted local intent never removes the entity guard.
- Companion-test messages use a session-derived correlation ID and return the complete post-test Observer snapshot, preventing concurrent scheduled messages from being mistaken for the test and keeping Desktop's next write on the new revision.
- Desktop temporary task IDs are mapped to Provider IDs while processing an ordered offline batch.
- Task reconciliation lives in `observer-task-actions.ts`, while device/event validation lives in `observer-validation.ts`, so batch synchronization remains focused on ordering, revisions, and acknowledgements.
- Daily plans store only task references and revisions; `daily-review.ts` provides one deterministic calculation, and `observer-daily.ts` adapts it to snapshots and plan actions.
- Screenshot analysis is an authenticated Observer write method that reuses OpenClaw's configured media-understanding runtime. The request is limited to one validated image and bounded task/session context; all visible and task text is untrusted model input, and only a normalized activity schema is returned.
- Gamification (streaks, achievements, 0-1000 affinity) is derived by deterministic settlement from daily completion summaries and tracked seconds, credited at most once per local date with idempotent recomputation. Already-credited streak days are never downgraded by recalculation. The tool contract accepts no gamification numbers; results surface through `clawmate_daily_review` output and an optional Observer snapshot field.

## Known Limitations

- Local JSON locking is process-local; multiple OpenClaw processes must not write the same Agent files concurrently.
- Feishu revision checks are optimistic and cannot make the remote read-update sequence atomic.
- Merge mode degrades to the local snapshot when a remote read fails; the current version does not yet expose per-provider health alongside the snapshot.
- Fetching latest Feishu KR progress can require one CLI request per KR.
- Toggl task linkage uses an internal tag and assumes the account permits that tag value.
- Process-local JSON serialization cannot provide a distributed transaction with external Feishu or Toggl writes; action-specific reconciliation limits retry duplication.

## Threat Model

The Observer surface protects provider-backed workspace execution state and activity records from unauthenticated writes, cross-workspace access, replay, prompt injection through task text, and silent stale updates.

- The HTTP route uses Gateway authentication and may dispatch only the four registered `xinmo.observer.*` methods.
- Gateway method descriptors require `operator.read` for snapshots and `operator.write` for mutations.
- Event IDs are bounded and deduplicated; task/time mutations are reconciled before retrying side effects.
- Gateway resolves workspace access from Agent configuration and rejects a mismatching request `workspaceId`; model-returned entity IDs are checked against the current execution context.
- Screenshot payloads are limited to 6 MB decoded, accept only PNG/JPEG/WebP with matching signatures, are written mode `0600`, and are removed in `finally`. Raw image bytes and model output are not logged.
- Revision mismatches return explicit conflicts and a current snapshot.

The Gateway process and configured provider CLIs are trusted. A valid shared Gateway operator credential remains a broad OpenClaw credential, and external providers cannot participate in an atomic transaction with local idempotency records. Those residual risks are documented and surfaced instead of hidden behind automatic write retries.

## Change History

### 2026-07-10 - Initial Xinmo execution core

Added normalized domain types, Local/Feishu/Toggl Providers, productivity tools, deterministic recommendations, daily reviews, confirmed memory, mood journaling, and Observer v1 protocol types.

### 2026-07-10 - Observer Gateway synchronization

Added authenticated snapshot/action/activity Gateway methods, a narrow HTTP RPC route, bounded event idempotency records, revision conflicts, and offline temporary-ID mapping.

### 2026-07-10 - Desktop task management

Added nullable task-field clearing, idempotent Observer update/delete actions, transactional Desktop edits, guarded deletion, and Objective/KR link maintenance.

### 2026-07-19 - Confirmed Feishu task deletion

Desktop now permanently deletes confirmed Feishu tasks through the Provider and immediately pushes the queued Observer action instead of waiting for the background sync interval. Review hardening preserves millisecond revisions and makes remote lookup failures fail closed instead of acknowledging a local no-op.

### 2026-07-19 - Companion-test and daily-plan consistency

Companion tests now correlate the exact recorded message, return an authoritative snapshot, and run under the authenticated Desktop Agent independently of reminder delivery routing. Daily-plan resubmission retains its entity revision guard so another client's plan cannot be overwritten silently while unrelated workspace changes remain non-blocking.

### 2026-07-10 - Daily accountability

Added agent-scoped daily plans, shared completion metrics, Observer activity timelines, offline plan updates, and the Desktop daily supervision view.

### 2026-07-13 - Workspace goal execution model v3

Added workspace-scoped execution data, Project and task-classification metadata, persistent AI jobs, bounded daily candidates, Feishu metadata v2, project/task offline aliases, Observer v2 compatibility, and strict Agent-to-workspace authorization. Agent-private memory and delivery state remain isolated.

### 2026-07-13 - OpenClaw screenshot analysis boundary

Added the authenticated `xinmo.observer.analyzeScreenshot` method, strict image validation, prompt-injection boundaries, bounded structured results, and Gateway-side temporary-file deletion. Desktop now reuses its Gateway credential instead of storing a separate vision endpoint or model token.

### 2026-07-14 - Companion engagement

Added execution-grounded gamification (streaks, achievements, affinity) settled from daily summaries, agent-scoped relationship dimensions with enum-delta settlement and revealed character facts, opt-in weather/holiday world context, an opt-in sticker channel, late-night care injection, and the emotion-adaptive supervision plus crisis-boundary skill guidance. Observer snapshots gained an optional `gamification` field.

### 2026-07-17 - Runtime data-source policy and local goal editing

Added workspace-persisted local/Feishu/merge policies for OKRs and tasks, selectable Feishu assigned/related task scope, dynamic Provider composition without a Gateway restart, and Observer actions for creating and safely deleting local Objectives and key results. Local deletion is rejected while projects or tasks still reference the target path.
