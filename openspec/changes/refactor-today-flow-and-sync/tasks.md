# Tasks

## Phase 1 — Sync reliability

- [x] Add a process-global `SYNC_WAKE: Notify` and signal it from `enqueue`, covering all 26 mutation sites. Deviates from the design's `AppState` field: `enqueue` takes only `&Connection`, and a single mutex-guarded connection already makes a partial read impossible.
- [x] Rewrite `spawn_sync_scheduler` as `select!` over the wake signal and a 15s fallback tick; drop the thirty-`spawn_blocking` wait loop. Sync still runs before the first wait so launch pulls immediately.
- [x] Change the `sync_once` gate to `lock().await` unconditionally; narrow `force` to mean "bypass `next_retry_at`" only.
- [x] Lower the backoff ceiling from 300s to 60s.
- [x] Add `lastError` and `nextRetryAt` to the dashboard sync payload and `DashboardState["sync"]`.
- [x] Make the header sync chip always enabled, with the state priority in `lib/sync-status.ts` and a forced sync on click.
- [x] Record scheduled-sync failures to `sync.last_error` so no automatic failure is invisible.
- [ ] **Verify with a real-terminal `cargo check` and `cargo test`** — the sandbox SIGKILLs freshly built build scripts, so the Rust side is unverified.
- [ ] Cover the gate-contention and backoff-bypass paths in `sync.rs` tests.

## Phase 2 — Focus control

- [x] Add `lib/focus-intent.ts` with the `FocusIntent` union, pure `focusIntent()`, and `isFocusTaskMissing()`.
- [x] Add unit tests for the seven intent cases and the task-missing derivation.
- [x] Extract `FocusCard`/`FocusControl` and drive icon, label, and handler from `FOCUS_INTENT_COPY`.
- [x] Make the timer state-adaptive: one row when idle in the focus phase, expanded while running, paused, or on any break.
- [x] Move `DailyProgress` out of `focus-card` into a sibling `.day-band`.
- [x] Fix the icon/action disagreement: a paused session whose task was removed, with nothing to fall back to, now shows an add icon instead of a play icon.

## Phase 3 — Home states and entry consolidation

- [x] Add `lib/home-state.ts` (`homeState`, `showsSupervisionResult`) with unit tests, and render Today by state.
- [x] Extract `DailyCandidates` and mount it as the plan drawer's first section via a `candidatesSlot` prop. The drawer stays `DailyPlanEditor` rather than a renamed `PlanTodayDrawer` — the rename bought nothing and would have churned every call site and test.
- [x] Remove the resident candidate card from Today; the drawer entry carries a count badge instead.
- [x] Merge externally-planned task ids into the drawer's selection, so accepting a suggestion while the drawer is open is not dropped by a later save. Regression-tested by disabling the merge.
- [x] Delete the planned/completed/focused/streak matrix from Today. No relocation was needed: the Records stats card already showed every one of those four values.
- [x] Move the supervision panel next to the timer while focusing, to the page end while planning, and hide its result during breaks, which are never captured.
- [x] Rename the drawer to 安排今天 and update the eight affected `App.test.tsx` cases.

## Phase 4 — Companion anchoring

- [x] Resolve `anchorTaskId` deterministically in `buildCompanionSnapshot()` (push → earliest overdue frog, falling back to the earliest overdue task of any tier; care → latest completed frog; neutral → none). Ties break on task id so the anchor is stable.
- [x] Widen `buildObserverDailyState` to return `overdueTasks`, so the anchor reuses the exact list behind `overdueByTier` instead of repeating the overdue predicate.
- [x] Thread the field through `observer-sync.ts`, `protocol.ts`, `sync.rs` `GatewayCompanion`, `lib.rs` `DesktopCompanion`, and `types.ts`. **No migration needed**: `companion_state` stores the snapshot as a JSON `payload` blob, so the field is purely additive — the design's "one nullable column" was wrong.
- [x] Name the anchored task in the companion line, with the title truncated to 14 characters. Previously the card said "先解决它" without ever saying which.
- [x] Render `CompanionCard` with a stretched-link button when the anchor resolves; keep the static section otherwise.
- [x] Cover anchor selection (7 plugin cases) and card behaviour (3 desktop cases).
- [ ] **Verify with a real-terminal `cargo check`** — sandbox SIGKILLs freshly built build scripts.

## Docs

- [x] Update `apps/xinmo-desktop/README.md` (Quick Use, home states, sync chip, companion anchoring) and `DESIGN.md` (2026-07-26 change-history entry).
- [x] Update `packages/clawmate-companion/docs/xinmo-architecture.md` (event-driven sync in Observer synchronization; `anchorTaskId` in Companion engagement).
- [x] Pin `now` in the `observer v3` test so its `effectiveDate` assertion stops depending on the run date. The chosen instant (16:40Z) is still across the Asia/Shanghai boundary, so it keeps asserting that the device timezone decides the date.
