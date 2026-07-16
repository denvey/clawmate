# Proposal: Add companion engagement

## Why

Xinmo supervises execution but the companion itself does not grow, and scheduled supervision reads the same regardless of the user's emotional state. Reference systems (CyberPersona, girlfriend-simulator) show three mechanics worth adopting: gamified positive reinforcement, a relationship state that evolves with real interaction, and emotion-adaptive supervision language. Xinmo can ground all three in data it already owns (daily plans, completion metrics, tracked time) instead of chat-count vanity metrics.

## What Changes

- Add a workspace-scoped gamification service that derives streaks, achievements, and an affinity score from real daily completion summaries and tracked time; surface it through `clawmate_daily_review` and the Observer snapshot.
- Add an agent-scoped companion state: three relationship dimensions settled from LLM-proposed enum deltas by deterministic code, plus character `revealedFacts` (immutable settings, revisable experiences).
- Add one `clawmate_companion` tool (actions: relationship get/update, facts list/reveal/delete, sticker search) instead of several new tools.
- Add a world-state module: wttr.in weather (opt-in, cached, timeout-bounded) and a bundled holiday table, injected into session context and the selfie prepare pack.
- Add late-night care: when a session starts between 23:00 and 05:30 with an active time entry, inject a bounded care instruction.
- Extend the xinmo-productivity skill with an emotion-adaptive supervision matrix, commitment-consistency phrasing that quotes the user's confirmed plan, opening-style variants for scheduled messages, a crisis-support boundary, and end-of-session memory proposals (still `confirmed: true` only).
- Show streak, affinity level, and recent achievements in Xinmo Desktop.

## Compatibility

- The Observer snapshot gains one optional `gamification` field; v1/v2 devices that ignore unknown fields keep working.
- New config blocks (`world`, `companion`) default to safe values: weather and stickers are opt-in because they call external services; holidays and relationship state are local-only.
- No existing tool contract changes shape; `clawmate_daily_review` output gains an additive `gamification` section.
- Memory semantics are unchanged: nothing is persisted without explicit user confirmation except relationship counters and revealed character facts, which contain no user-provided personal data beyond what the model already chose to say in character.
