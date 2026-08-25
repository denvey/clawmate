# Requirement delivery: xinmo-execution-board-gantt-beta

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
# Acceptance card: xinmo-execution-board-gantt-beta

## Goal

Add a Xinmo execution task board and basic Gantt beta sharing one schedule/dependency model, preserving Today as the default focus view and human acceptance as the completion authority.

## Suggested user journey

1. The user opens Xinmo and still lands on Today for the current focus task.
2. The user opens Execution and sees every active task projected into one board from business workflow and Codex runtime state.
3. The user switches to Timeline, schedules previously unscheduled work, and sees project/KR context plus blocking relationships without losing tasks that have no dates.
4. The user returns to the board and sees the same persisted schedule, ordering, and attention states after refresh/synchronization.
5. A Codex-bound task can enter Done only after human acceptance; board or timeline interactions never manufacture completion.

## Criteria

### AC-01 [AUTO] [BLOCKING] Execution board organizes all tasks without replacing Today
- Given: Xinmo has tasks across ordinary, Codex-bound, acceptance, and completed workflow states.
- When: The desktop app opens and the user selects Execution.
- Then: Today remains the default view and the board groups tasks into Definition, Ready, AI Processing, Needs You, Rework, and Done using deterministic projections rather than a duplicated persisted column.
- Evidence: Desktop component tests plus a production build exercise default navigation, board grouping, filters, and empty states.

### AC-02 [AUTO] [BLOCKING] Basic timeline persists honest schedule data
- Given: Some tasks have planned dates and some are unscheduled.
- When: The user opens Timeline and changes a task's planned start or end date.
- Then: Scheduled tasks render on day/week/month scales, unscheduled tasks remain visible, invalid date ranges are rejected, and the plan survives dashboard refresh through Xinmo-owned schedule metadata.
- Evidence: Schedule-domain tests, Desktop interaction tests, SQLite migration tests, Observer round-trip tests, and a production build.

### AC-03 [AUTO] [BLOCKING] Task dependencies are shared by board and timeline
- Given: Active tasks may block or relate to other tasks in the same workspace.
- When: The user edits task relationships and views the board or timeline.
- Then: Both surfaces show the same persisted relationships, reject self-links and duplicate links, and preserve tasks whose external Provider lacks native dependency support.
- Evidence: Relation validation tests, Observer synchronization tests, and Desktop rendering tests.

### AC-04 [AUTO] [BLOCKING] Human acceptance remains the only completion authority for Codex work
- Given: A task is bound to a Codex thread and has not reached the accepted workflow state.
- When: The user drags, schedules, or edits it from Execution.
- Then: The task cannot become completed; runtime attention is shown separately from business workflow, and only the existing acceptance action can move it to accepted plus completed.
- Evidence: Existing acceptance regression suite plus new board/timeline interaction tests.

### AC-05 [AUTO] [BLOCKING] Existing data upgrades without loss
- Given: An existing Xinmo Desktop database and Gateway snapshot contain tasks without schedule or relation metadata.
- When: The new version starts and synchronizes.
- Then: Existing tasks remain readable with empty optional scheduling metadata, pending outbox intent is preserved, and older snapshots continue to decode.
- Evidence: Backward-compatibility fixtures, migration tests, and Observer protocol tests.

## Boundaries

- Included: Xinmo-owned schedule and relationship metadata, Execution navigation, board, basic timeline, filters, date editing, dependency display/editing, accessibility, responsive Tauri layout, and regression coverage.
- Included: a controller-ready runtime projection contract; real Codex App Server process control remains a separate delivery unless the repository already contains a compatible controller extension point.
- Excluded: critical-path calculation, resource leveling, automatic whole-project rescheduling, baseline comparison, Provider-native Feishu dependency writes, production deployment, and Codex Desktop UI injection.
- Existing Provider task records remain authoritative for task identity and completion; Xinmo metadata augments them without replacing Provider data.
<!-- /openatdd:acceptance -->

<!-- openatdd:solution -->
# Solution card: xinmo-execution-board-gantt-beta

<!-- openatdd:recommendation -->
## Recommendation

Extend the existing Task aggregate with optional Xinmo planning metadata, carry it through the established Provider/Observer/Desktop cache path, and add one new Execution surface with Board and Timeline modes. Use a small internal timeline renderer rather than importing Dashi's GPL-era Gantt dependency.
<!-- /openatdd:recommendation -->

<!-- openatdd:rationale -->
## Why this fits

- Today remains the one-glance focus surface defined by the existing Desktop design rules.
- Provider task identity, revision, completion, and acceptance remain authoritative; planning fields are additive metadata on the same versioned Task.
- Local JSON and Feishu `extra` metadata already carry Xinmo-only fields, so schedule and relation data can use the same compatibility path without a second task authority.
- Observer `task.update` and the Desktop transactional outbox already provide revisioned offline edits; this delivery extends that action instead of creating a parallel synchronization service.
<!-- /openatdd:rationale -->

<!-- openatdd:changes -->
## Main changes

1. Add optional `plannedStartAt` / `plannedEndAt` and normalized `blockedByTaskIds` / `relatedTaskIds` to Task, create/update inputs, Local persistence, Feishu metadata schema v5, and task planning validation.
2. Extend Observer `task.update`, idempotent matching, aliases, snapshots, and tests so external Providers retain Xinmo planning metadata even when they have no native dependency API.
3. Add backward-compatible Desktop SQLite columns, Rust serialization, outbox payloads, snapshot upserts, browser fallback updates, and task-editor controls for planned dates and relationships.
4. Add pure execution projection helpers that combine business workflow with an optional controller-ready runtime projection; they never persist a board column or mutate acceptance state.
5. Add an Execution navigation item with a six-column board and a day/week/month timeline, including project/KR filters, unscheduled work, dependency indicators, accessible controls, and responsive horizontal scrolling.
6. Add focused TypeScript, plugin/provider, Observer, Rust migration/outbox, and production-build verification plus an OpenSpec record.
<!-- /openatdd:changes -->

<!-- openatdd:risks -->
## Risks

- Shared-data migration uses nullable timestamp columns and JSON arrays defaulting to `[]`; old snapshots decode to empty planning metadata and existing outbox rows remain untouched.
- Planning edits use the task's existing `expectedRevision`, while relationship input is normalized, deduplicated, and rejects self-links.
- Board/timeline components only open or update planning fields; existing completion and acceptance guards remain the sole path to `accepted + completed`.
- Today stays unchanged and Execution uses horizontal overflow so the 400px minimum window remains usable.
- No `dhtmlx-gantt` 9.x dependency or copied Dashi runtime is introduced.
<!-- /openatdd:risks -->

<!-- openatdd:exclusions -->
## Deliberate exclusions

- Codex App Server process ownership, automatic turn dispatch, critical path, resource leveling, automatic rescheduling, baseline comparison, and Provider-native Feishu relation writes.
- Direct drag-to-complete or drag-to-run workflow mutations.
<!-- /openatdd:exclusions -->

## Implementation

- Extend Task/CreateTaskInput/UpdateTaskInput and one shared planning validator.
- Persist fields in Local task JSON and Feishu metadata schema v5, then extend Observer `task.update` matching and application.
- Add Desktop SQLite columns and update every task select/upsert/outbox mapping with compatibility defaults.
- Add task-editor date and relation controls, pure board/timeline projection helpers, the Execution view, and isolated styles.
- Verify provider, Observer, Rust migration/outbox, React interaction, accessibility semantics, and the production build.

## Impact paths

- `packages/clawmate-companion/src/core/productivity/`
- `apps/xinmo-desktop/src-tauri/src/`
- `apps/xinmo-desktop/src/`
- `openspec/changes/add-xinmo-execution-board-gantt-beta/`

## Acceptance trace

| Acceptance | Implementation | Verification |
|---|---|---|
| AC-01 | Pure projection helpers plus Execution board/navigation | Projection/component tests and Desktop build |
| AC-02 | Planning fields, validation, SQLite/Observer persistence, timeline scales | Domain, Observer, Rust, interaction tests and build |
| AC-03 | Normalized blocking/related IDs shared through Task and rendered on both surfaces | Validation, Provider/Observer, and rendering tests |
| AC-04 | Read-only board projection and unchanged acceptance completion guards | Existing acceptance regression plus Execution tests |
| AC-05 | Optional fields, metadata schema v5, nullable/default SQLite migration | Compatibility fixtures, migration/outbox, Observer tests |
<!-- /openatdd:solution -->

<!-- openatdd:details -->
## Traceability notes

This area keeps verification, repair, and runtime-history summaries. Raw machine artifacts live in Git-private runtime storage.
<!-- /openatdd:details -->
