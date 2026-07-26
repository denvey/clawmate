# Proposal: Refactor the Today flow and sync triggering

## Why

Two unrelated defects make daily use feel unresponsive.

**Sync is poll-only and silently stalls.** `sync.rs` has four sync call sites, and none of them is a local write. Creating a task, completing a task, or editing the daily plan only appends to the outbox and waits for a fixed 30-second poll (`sync.rs:5359`). The poll passes `force = false`, so it takes the `try_lock` branch and returns `Ok(())` without doing anything whenever the gate is already held (`sync.rs:3021`), and it returns early whenever `sync.next_retry_at` is in the future (`sync.rs:3047`). Backoff is `min(2^attempts, 300)` seconds (`sync.rs:2999`), so one transient failure suspends all automatic syncing for up to five minutes. The scheduler discards the result (`let _ = sync_once(&app, false).await`), so nothing is reported. Manual sync passes `force = true`, which both waits for the gate and skips the backoff check — which is why pressing sync manually appears to fix it. Meanwhile the sync chip in the header is disabled unless there are conflicts (`App.tsx:232`), so it is unavailable in exactly the state where the user wants it.

**Today is laid out by feature module, not by user state.** Six cards are permanently stacked: companion, legacy-timer banner, focus, tasks, AI candidates, supervision. The focus card is the largest and sits at the top even when idle, where it renders a stopped clock, a 0% ring, and a play button. The tray title already carries a live countdown (`lib.rs:5395`), so the in-window timer duplicates it during a session and is dead weight outside one. The day summary (a whole-day concern) is nested inside the focus card (a 25-minute concern) at `TodayView.tsx:239`. There are four ways to put a task into today and three pools to reconcile — quick add, AI draft breakdown, AI candidates, and the plan editor; candidates, unplanned tasks, and today's plan. The focus button's single `onClick` branches six ways with five distinct `aria-label` values (`TodayView.tsx:247`).

## What Changes

- Make sync event-driven: a `Notify` in `AppState` that local mutations signal after writing to the outbox, with a 1-second coalescing delay; the scheduler waits on `select!` over that signal and a 15-second fallback tick.
- Stop dropping scheduled syncs: the scheduler acquires the gate with `lock().await` instead of `try_lock`, so a contended tick queues instead of vanishing.
- Lower the backoff ceiling from 300 to 60 seconds and let a user-initiated sync always bypass it.
- Surface sync failure: `DashboardState.sync` gains `lastError` and `nextRetryAt`; the header chip is always enabled, triggers a forced sync on click, and reports the failing state instead of a frozen pending count.
- Replace the six-branch focus button with a pure `focusIntent()` function returning a discriminated union, rendered by a single component and covered by unit tests.
- Demote the timer to a state-adaptive element: one row when idle, expanded only while a session runs.
- Lay Today out by user state (planning / focusing / break) instead of stacking every module unconditionally.
- Consolidate four task entries into two: inline quick add, and one "Plan today" drawer that absorbs AI candidates, the unplanned pool, and plan ordering. The candidate card leaves the home surface and becomes a badge on the drawer.
- Move the four-stat row (planned / completed / focused / streak) out of Today into Records, leaving a thin progress bar and the frog count.
- Let the companion card point at a task: `DesktopCompanion` gains an optional `anchorTaskId` so push/care narration is clickable instead of decorative.

## Non-goals

- No change to the Observer protocol version, the Gateway contract, or conflict-resolution semantics.
- No change to tier semantics, the three-frog rule, or the gamification formulas, and no change to how tier is presented. Grouping today's list by tier was considered and rejected; the task list keeps its current flat ordering and per-row badge.
- No change to supervision capture, consent, or screenshot lifecycle.
- Rust module decomposition (`lib.rs` at 6969 lines, `sync.rs` at 5368) is out of scope; this change edits those files but does not split them.

## Compatibility

- `DashboardState.sync.lastError` / `nextRetryAt` and `DesktopCompanion.anchorTaskId` are additive optional fields; older snapshots that omit them render the current behaviour.
- `anchorTaskId` travels the existing companion-snapshot path (`companion-snapshot.ts` → `observer-sync.ts` → `protocol.ts` → `sync.rs` → `types.ts`); no new endpoint and no migration beyond one nullable column.
- Sync wiring is internal to Desktop. Event IDs, the idempotency ledger, and the single-sender guarantee are unchanged — the gate still serialises senders, it just no longer drops the loser.
