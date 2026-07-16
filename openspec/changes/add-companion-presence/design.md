# Design: Companion presence

## Decisions

1. **The companion slot reuses the supervision-schedule machinery end to end.** `SupervisionScheduleSlotId` gains `"companion"` (productivity/types.ts); a fourth `SupervisionSlotDefinition` joins `SUPERVISION_SLOT_DEFINITIONS` (supervision-schedule-config.ts) with a casual-chat prompt. Apply/refresh/disable/run, redaction, confirmation, SQLite caching, and the Desktop outbox path all work unchanged — `supervision_schedule.run` is already whitelisted in the Desktop sync outbox (src-tauri/src/sync.rs:685) and dispatched in observer-runtime-actions.ts.

2. **Break trigger lives in Desktop Rust, gated by the cached schedule.** At the focus→break transition (src-tauri/src/lib.rs, `phase` switch to `short_break`/`long_break` after a completed focus phase — not on manual stop), Desktop checks its cached schedule snapshot: if the `companion` slot is enabled and deployed, it enqueues a `supervision_schedule.run { slot: "companion", confirmed: true }` outbox event and calls the existing `sync_now` path so the greeting arrives within the break. No new protocol, no new authority: the plugin-side limiter still decides whether the run actually fires.

3. **The presence limiter is deterministic code exposed as a tool gate.** New module `core/companion-presence.ts` with an agent-scoped `JsonCollectionStore` record (`lastTriggeredAt`, `triggerDate`, `triggersToday`, `cronRolledOn`). Because the random cron wakes the agent directly (bypassing any plugin code path), the gate is a `presence_gate` action on `clawmate_companion`: it checks (a) a running time entry (focus), (b) quiet hours (default 22:30–08:00), (c) `maxPerDay` (default 3), (d) `minGapMinutes` (default 90), records the trigger transactionally when allowed, and returns `{ allowed, reason?, breakContext? }`. The companion slot prompt's first mandatory step is calling this gate and ending silently on `allowed=false` — both trigger paths (cron and Desktop break event) run the same prompt, so one gate covers both. `breakContext` (task description + focused minutes from a time entry stopped within the last 10 minutes) gives the break greeting its opening material.

4. **Random daily re-roll rides on gate calls.** Each `presence_gate` call opportunistically re-rolls: if `cronRolledOn` differs from today, draw a uniform minute inside `randomWindow` (default 10:00–20:00), rewrite the managed job via a new `SupervisionScheduleService.setSlotCron` (reuses `editArgs`, no-ops when undeployed), and record the roll date. Since the companion cron itself fires daily, the time drifts to a new random value every day without a background scheduler.

5. **Character mood is derived, never declared.** A pure function `dailyMood(date, world, relationshipStage)` (in companion-presence.ts) maps a date-seeded hash plus world inputs onto a small enum (holiday, snow, rain, sunny, friday, monday, plus a seeded rotation of calm moods). It is injected as one line into `before_agent_start` context. No LLM call, no storage, fully testable; the same date always yields the same mood.

6. **Casual openings are skill-level guidance, accountability openings unchanged.** SKILL.md/SKILL.zh.md gain a "Casual presence" section with four opening strategies adapted from CyberPersona — own-mood leak (uses the injected daily mood), sensory share (only from injected world context), curious open question, observer silence (skip when nothing feels natural) — plus break-greeting rules: reference the just-finished session by task title, at most two sentences, one optional sticker, and never completion-rate or overdue talk inside a break chat. The "pretend wrong-send" strategy is intentionally excluded as deceptive.

7. **Bounded fiction.** The character may improvise everyday details consistent with its own canon; a new stable detail must be recorded once via `reveal_fact` so it stays consistent. Fabricating observations, memories, or facts about the user stays forbidden (existing "never fabricate observations" rule is restated in the new section so the two rules read together).

8. **Config.** `companion.presence` block: `{ enabled, breakChat, randomChat, randomWindow: { start, end }, maxPerDay, minGapMinutes, quietHours: { start, end } }`, defaults off/3/90/22:30–08:00. Normalized in core/config.ts, typed in core/types.ts, schema added to openclaw.plugin.json (root and per-agent, `hasManagedAgentOverrideFields` in plugin.ts). Deploying the companion slot still requires the standard schedule confirmation flow.

9. **Desktop Settings.** The supervision schedule section gains a fourth slot row: enable toggle, random-window display ("每天 10:00–20:00 随机一次"), break-chat toggle, and the standard status/next-run readout. Slot state flows through the existing `DesktopSupervisionSchedule` snapshot; only the slot list and labels change.

## Modules

- `src/core/productivity/types.ts` — `SupervisionScheduleSlotId` union + presence config types.
- `src/core/productivity/supervision-schedule-config.ts` — companion slot definition, random-window validation.
- `src/core/productivity/supervision-schedule.ts` — limiter consultation in `run`, daily re-roll in `apply`/`refresh`.
- `src/core/productivity/companion-presence.ts` (+ test) — trigger ledger, quiet-hours/cap/gap/focus checks.
- `src/core/companion-state.ts` — `dailyMood` derivation (+ test).
- `src/core/config.ts`, `src/core/types.ts`, `openclaw.plugin.json`, `src/plugin.ts` — config block, schema, hook injection of the mood line.
- `skills/xinmo-productivity/SKILL.md` + `SKILL.zh.md` — casual presence section.
- `apps/xinmo-desktop/src-tauri/src/lib.rs` — break-transition trigger + outbox enqueue (+ Rust test).
- `apps/xinmo-desktop/src/views/SettingsView.tsx` (+ App.test.tsx) — companion slot controls.

## Known Limitations

- The limiter counts *triggers*, not delivered messages; if the agent decides to stay silent (observer-silence style), the trigger still consumes quota. Acceptable: quota exists to bound interruptions, not to guarantee messages.
- Break greetings depend on Gateway round-trip latency; on a slow sync the message may land mid-break rather than at its start. No retry is added — a missed break greeting is silently dropped by the next limiter check.
- The random re-roll happens at reconciliation time; if neither Desktop nor the agent touches the schedule for a day, the companion cron keeps yesterday's random time. Harmless drift.
- Mood derivation is intentionally shallow (enum, not an emotion engine); emotionHistory-style state is out of scope.

## Threat Model

- No new outbound calls and no new data leaves the machine; the mood line derives from data already injected (date, cached weather, bundled holidays, local relationship stage).
- The Desktop trigger can only run an already-deployed, user-confirmed managed job; a compromised renderer cannot create or reroute jobs through this path, and the plugin-side limiter bounds frequency regardless of how many trigger events arrive.
- Random re-roll writes only to the managed job the reconciler already owns, validated by the existing cron assertions.
