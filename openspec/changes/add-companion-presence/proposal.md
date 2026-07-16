# Proposal: Add companion presence

## Why

Companion engagement shipped relationship state, gamification, and emotion-adaptive language, but every proactive contact is one of three fixed accountability crons. The companion never initiates casual contact, so it reads as a supervision tool, not a companion. Reference systems (CyberPersona, girlfriend-simulator) derive their sense of presence from the character reaching out at natural moments. Xinmo already owns the most natural moment there is: the Pomodoro boundary. The companion must stay silent while a focus session is running and greet the user when the break starts — presence with manners.

## What Changes

- Add a `companion` supervision slot: a casual-chat prompt (world state, relationship stage, at most one gamification fact, optional sticker; explicitly no completion-rate talk) alongside the existing morning/checkin/evening slots.
- Add a break-boundary trigger: when the Desktop Pomodoro transitions from focus to short/long break after a completed focus phase, Desktop enqueues the existing `supervision_schedule.run` outbox action for the `companion` slot and flushes sync immediately, so the greeting lands during the break.
- Add a random daily casual ping: the reconciliation service re-rolls the `companion` slot cron to a random time inside a configured window each day, so spontaneous contact never feels mechanical.
- Add a deterministic presence limiter (agent-scoped store): focus-running suppression, max sends per day, minimum gap between sends, and quiet hours are enforced in code before any cron run — the LLM never decides whether to interrupt.
- Add a deterministic character mood: a small daily mood derived in code from date, weather, holiday, and relationship stage (no extra LLM call), injected into session context and the companion prompt so the character has its own state instead of uniform stability.
- Add playful casual-opening strategies to the skill (own-mood leak, sensory share from injected world context, curious open question, observer silence), adapted from the CyberPersona opening set; scheduled accountability messages keep their existing opening styles.
- Define a bounded fiction rule: the character may improvise everyday details consistent with its own canon (recorded via `reveal_fact` when stable), and may never fabricate facts, observations, or memories about the user.
- Add a `companion.presence` config block (opt-in, default off) with `breakChat`, `randomChat`, window, caps, and quiet hours; expose the toggles and status in Desktop Settings.
- Extend the xinmo-productivity skill (SKILL.md + SKILL.zh.md) with break-greeting rules: reference the just-finished session naturally, keep it to two sentences, never turn a break chat into accountability.

## Compatibility

- `SupervisionScheduleSlotId` gains one value; the Desktop already whitelists `supervision_schedule.run` in the sync outbox, and devices that never send the new slot keep working unchanged.
- The new config block defaults to disabled; nothing fires until the user opts in from Settings or asks the agent to enable it.
- No existing tool contract changes shape; `clawmate_supervision_schedule` accepts the new slot id through the same actions.
- The presence limiter stores only timestamps and counters in the agent-scoped directory, consistent with existing relationship/memory scoping.
