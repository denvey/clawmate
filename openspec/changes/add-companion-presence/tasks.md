# Tasks

- [x] Add the `companion` slot to `SupervisionScheduleSlotId` and a casual-chat slot definition with a random window.
- [x] Add the agent-scoped presence limiter (focus-running, per-day cap, min gap, quiet hours) and expose it via the `presence_gate` action.
- [x] Add daily random re-roll of the companion cron inside its window (via `setSlotCron`, ridden on gate calls).
- [x] Add deterministic `dailyMood` derivation and inject it into `before_agent_start` context.
- [x] Add the `companion.presence` config block, defaults, normalization, types, and `openclaw.plugin.json` schema (root + per-agent).
- [x] Add the Desktop focus→break trigger that enqueues `supervision_schedule.run` for the companion slot and flushes sync.
- [x] Add Desktop Settings companion-slot controls (enable, random-window/status display).
- [x] Extend SKILL.md and SKILL.zh.md with casual openings, break-greeting rules, and the bounded-fiction rule.
- [x] Add plugin, presence-limiter, mood, and Rust break-trigger regression coverage.
- [ ] Run plugin tests, Desktop tests, and typecheck; verify the companion slot at the Settings layout.
