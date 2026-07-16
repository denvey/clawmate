# Design: Companion engagement

## Decisions

1. Gamification is derived, not declared. Affinity, streaks, and achievements are computed by deterministic code from `DailyCompletionSummary` and tracked seconds. The LLM may narrate results but never submits numbers. Credit is settled at most once per local date and recomputed idempotently when the same date is reported again.
2. Gamification state is workspace-scoped (it describes execution), while relationship state and revealed facts are agent-scoped (they describe one companion relationship). Both reuse the atomic `JsonCollectionStore`.
3. Relationship updates follow the CyberPersona modulation pattern with local simplifications: the LLM chooses one enum per dimension (`major_decrease` … `major_increase`), code multiplies by an optional per-character factor from `meta.personality`, applies diminishing returns near 100, clamps to a per-day cap, and stores the result. Locked semantics: decreases are never amplified by factors above 1.
4. `revealedFacts` keep the character self-consistent: `setting` facts are immutable once created; `experience` facts may be revised by id. Both are bounded (max 100, newest kept) and are injected as a short summary, clearly separated from user memory.
5. One `clawmate_companion` tool with an `action` enum covers relationship, facts, and stickers to avoid growing the manifest by three tools.
6. Weather uses `https://wttr.in/<location>?format=j1` with a 15-minute in-process cache, a 3.5 s abort, and silent degradation. It is disabled unless `world.weatherEnabled` is true and a location is configured. Only the configured location string is sent.
7. Holidays come from a bundled table: fixed-date solar holidays plus precomputed lunar dates for 2026-2028 (verified against published lunar calendars). No network call, deterministic and testable.
8. Sticker search calls `https://api.tangdouz.com/a/biaoq.php?return=json&nr=<keyword>` only when `companion.stickerEnabled` is true. The response is untrusted: only `thumbSrc` URLs are read, one image is downloaded through the existing media persistence pipeline (local-first), size-capped, and returned as a local path. Keywords are chosen by the model from skill guidance; user text is not echoed into error metadata.
9. Late-night care computes only when the session starts inside the 23:00-05:30 window: one `time.getCurrent()` read; failures and non-late sessions add nothing to the hook path.
10. Scheduled supervision keeps predefined message semantics. Variety comes from skill-level opening styles selected by mood and progress, not from free-form CLI payloads, so the redaction and confirmation model is unchanged.
11. Crisis boundary lives in the skill: a sustained declining mood trend or explicit distress switches the agent to a support-first script that names its limits and suggests professional help; supervision pressure and gamification narration stop in that state. Mood data remains descriptive.

## Modules

- `src/core/world-state.ts`: weather fetch + cache, holiday table, world context builder.
- `src/core/companion-state.ts`: relationship dimensions, revealed facts, enum settlement.
- `src/core/sticker.ts`: keyword search + local persistence.
- `src/core/productivity/gamification.ts`: streaks, achievements, affinity, per-date credit ledger.
- `plugin.ts`: config blocks (`world`, `companion`), `clawmate_companion` tool, hook injections (world context, relationship summary, late-night care).
- `skills/xinmo-productivity/SKILL.md` + `SKILL.zh.md`: emotion matrix, interventions, opening styles, crisis boundary, memory proposals, gamification narration rules.
- `apps/xinmo-desktop`: optional snapshot field passthrough and a compact motivation card.

## Known Limitations

- Affinity/streak credit trusts the daily summary passed to it; a user who reports reviews for past dates can backfill streaks. Acceptable for a personal companion.
- Weather and sticker providers are single unauthenticated endpoints; outages degrade silently by design.
- Lunar holidays beyond 2028 require a table update.
- Relationship state is per agent; two agents sharing a workspace grow separate relationships by design.

## Threat Model

- Both new outbound calls (wttr.in, tangdouz) are opt-in, timeout-bounded, and never send task text, memory content, or identifiers; only a configured location or a model-chosen emotion keyword leaves the machine.
- Sticker responses are treated as untrusted data: JSON shape is validated, only http(s) image URLs are accepted, downloads are size-capped and persisted locally before use.
- Relationship enum settlement prevents prompt-injected jumps: out-of-enum values are rejected, per-day caps bound drift, and dimensions clamp to 0-100.
- Gamification writes stay inside the workspace store with mode 0600 via the existing store; no new privilege surface on the Observer route (snapshot field is read-only data).
