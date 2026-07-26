# Design: Refactor the Today flow and sync triggering

## Decisions

1. Sync is driven by a wake signal, not by a fixed poll. The poll survives only as a fallback tick.
2. A scheduled sync that meets a busy gate waits for it. Dropping the tick is what makes contention indistinguishable from failure.
3. Backoff bounds automatic retries only. Any user-initiated sync bypasses it, and the UI always offers that action.
4. Sync failure is dashboard state, not settings-only state. If the outbox is stuck, Today says so.
5. Today renders one of three states — planning, focusing, break — and each state decides what occupies the first screen. Cards are not unconditionally stacked.
6. The timer is not the home screen's subject. The tray owns the persistent countdown; the window shows the timer at full size only while a session runs.
7. The day summary is a sibling of the focus card, never a child of it.
8. There is one primary task entry (inline quick add) and one secondary entry (the Plan-today drawer). Everything that changes today's plan lives in one of the two.
9. AI candidates are a source inside the drawer, not a resident home card. Their presence is a badge.
10. Raw counters move to Records. Today keeps a progress bar, the completed/planned pair, and the frog count, and gives the narrative role to the companion.
11. The companion card is interactive. Push/care narration resolves to a task the user can open.
12. Focus control intent is computed by a pure function and rendered by one component. No behavioural branching inside a click handler.

## Sync

### Triggers

| Trigger | Coalescing | Gate | Backoff |
| --- | --- | --- | --- |
| Outbox write (task, plan, candidate, time, acceptance) | 1s | wait | respected |
| Fallback tick | 15s | wait | respected |
| Header chip / settings action | none | wait | bypassed |
| Connection test | none | wait | bypassed |

### Scheduler

`AppState` gains `sync_wake: Arc<tokio::sync::Notify>`. Every code path that appends to the outbox calls `sync_wake.notify_one()` after its transaction commits — after, so a woken sync never reads a half-written batch.

```rust
pub(crate) fn spawn_sync_scheduler(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        loop {
            let wake = app.state::<AppState>().sync_wake.clone();
            tokio::select! {
                _ = wake.notified() => {
                    // Coalesce a burst of local edits into one send.
                    tokio::time::sleep(Duration::from_secs(1)).await;
                }
                _ = tokio::time::sleep(Duration::from_secs(15)) => {}
            }
            if let Err(error) = sync_once(&app, false).await {
                log_sync_error(&app, &error);
            }
        }
    });
}
```

This replaces `for _ in 0..30 { tokio_sleep().await }`, which spawned thirty blocking tasks per cycle to emulate an interruptible wait it never actually checked. `tokio::time` is already in use at `sync.rs:944`.

### Gate

`sync_once` keeps its single-sender guarantee but stops discarding the loser:

```rust
let _sync_guard = state.sync_gate.lock().await;
```

The `force` parameter no longer selects the locking strategy. It now means only "bypass `next_retry_at`", which is the semantic the call sites actually wanted.

### Backoff

`sync.rs:2999` becomes `min(2^attempts, 60)`. Five minutes of silence was never recoverable by the user, because the only control that bypasses backoff was disabled.

### Visibility

`DashboardState.sync` gains:

```ts
lastError?: string;
nextRetryAt?: string;
```

Header chip states, in priority order:

| Condition | Label | Click |
| --- | --- | --- |
| `conflictEvents > 0` | `N 冲突 · 处理` | open sync settings |
| `lastError` set | `同步失败 · 重试` | forced sync |
| `pendingEvents > 0` | `N 待同步` | forced sync |
| otherwise | `已同步` | forced sync |

The chip is never disabled.

## Today layout

`TodayView` derives `homeState` from `focusSession`:

```ts
type HomeState = "planning" | "focusing" | "break";
```

### planning — `focus.status === "idle" && phase === "focus"`

1. Companion strip — mode-tinted, one line, clickable when `anchorTaskId` resolves.
2. Day band — thin progress bar, `completed/planned`, frog count. No stat matrix.
3. Today's tasks — the existing flat list and ordering, unchanged. Quick add sits above it. Tier keeps its current per-row badge; grouping the list by tier was considered and rejected, so the task list's information density does not change in this refactor.
4. Start focus — one row naming the task that will start.
5. Plan today — drawer entry with a badge when candidates, unplanned tasks, unconfirmed classifications, or pending acceptances exist.

Supervision is not a card here. It is a line inside the drawer's settings shortcut, because outside a session it is configuration, not status.

### focusing — `focus.status !== "idle" && phase === "focus"`

1. Current task and timer — expanded; the only full-size timer in the product.
2. Latest supervision result — adjacent to the timer, not at the page bottom.
3. Remaining today — collapsed list, expandable.
4. Companion strip — unchanged position, so the character does not move between states.

### break — `phase !== "focus"`

1. Companion — expanded. A break is the character's slot; this is the one state where the companion, not a task, is the subject.
2. Break timer — compact.
3. Next up — the task that will start on resume.

The legacy-timer banner keeps its current conditional placement above everything in all three states.

## Focus intent

```ts
export type FocusIntent =
  | { kind: "start"; task: DesktopTask }
  | { kind: "pause" }
  | { kind: "resume" }
  | { kind: "resumeAfterTaskRemoved"; task: DesktopTask }
  | { kind: "startBreak" }
  | { kind: "resumeBreak" }
  | { kind: "needsTask" };

export function focusIntent(
  focus: FocusSessionState,
  fallbackTask: DesktopTask | undefined,
  taskExists: boolean,
): FocusIntent;
```

Pure, in `lib/focus-intent.ts`, unit-tested against the seven cases. `FocusControl` maps each `kind` to its icon, label, and handler through a lookup table. The current implementation reaches the same seven outcomes through nested ternaries in `TodayView.tsx:247-268`, where the icon expression and the `aria-label` expression evaluate the conditions independently and can disagree.

## Task entries and pools

| Today | After |
| --- | --- |
| Quick add (`TodayView.tsx:305`) | Kept — the primary entry |
| AI polish and breakdown (`TodayView.tsx:203`) | Kept, inline under quick add |
| AI candidate card (`TodayView.tsx:398`) | Moved into the drawer as its first section |
| Plan editor (`TodayView.tsx:381`) | Becomes the drawer |

The drawer (`PlanTodayDrawer`, extracted from `DailyPlanEditor`) has three sections in one scroll:

1. **AI 建议** — candidates, with the existing accept/dismiss actions.
2. **待办** — unplanned active tasks, with add-to-today.
3. **今天** — ordering, tier assignment, and the plan note.

Tier assignment keeps its existing editor treatment. Mirroring `frogWarning()` (`tools.ts:115`) into the desktop path is deliberately out of scope: the three-frog rule stays a plugin-side, chat-path advisory.

Candidates cannot merge into the task pool because `kind: "new_action"` candidates have no `taskId` until accepted. Keeping them as the drawer's first section preserves that lifecycle while removing them from the home surface.

## Companion anchoring

`buildCompanionSnapshot()` already resolves the mode from `overdueByTier` / `completedByTier`. It gains an `anchorTaskId` chosen deterministically: in `push` mode, the earliest overdue frog; in `care` mode, the most recently completed frog; `undefined` in `neutral`. No LLM involvement, consistent with the deterministic-code-decides rule.

The field travels: `companion-snapshot.ts` → `observer-sync.ts` → `protocol.ts` `ObserverCompanionSnapshot` → `sync.rs` `GatewayCompanion` → `companion_state` column → `DesktopCompanion` → `CompanionCard`. `CompanionCard` renders as a button when the id resolves to a present task, and as the current static section otherwise.

## Phasing

| Phase | Scope | Surface | Independent |
| --- | --- | --- | --- |
| 1 | Sync triggering, gate, backoff, visibility | Rust + `types.ts` + header chip | yes |
| 2 | Focus intent, timer demotion | Frontend only | yes |
| 3 | Home states, drawer consolidation, stat relocation | Frontend only | needs 2 |
| 4 | Companion anchoring | Plugin + protocol + Rust + frontend | needs 3 |

Phase 1 ships alone. It fixes a reliability defect, touches no layout, and its verification is `cargo check` plus the existing sync tests.

## Verification

- `npm run typecheck`, `npm test` (plugin, then `@xinmo/desktop`).
- `cargo check` and `cargo test` in a real terminal with `export PATH="$HOME/.cargo/bin:$PATH"` — the sandbox SIGKILLs freshly built Rust build scripts.
- New unit tests: `focusIntent()` across seven cases; `homeState` derivation; the header chip's state priority.
- Phase 1 manual check: kill the network, mutate a task, confirm the chip reports failure and stays clickable, restore the network, confirm the queue drains within one fallback tick.
