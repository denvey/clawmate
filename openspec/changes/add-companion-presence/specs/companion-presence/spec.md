# Companion presence

## ADDED Requirements

### Requirement: Focus-respecting proactive contact

The system SHALL never trigger a companion casual message while a focus-phase time entry is running, and SHALL support triggering one when the Desktop Pomodoro transitions from focus to a break after a completed focus phase.

#### Scenario: Silent during focus

- **WHEN** the companion slot is triggered (by cron or by a Desktop break event) while a focus session is running
- **THEN** the run is skipped silently by deterministic code, no cron run is invoked, and the skip is reported as a distinct non-error status.

#### Scenario: Greeting at the break boundary

- **WHEN** a focus phase completes and the Pomodoro enters a short or long break with the companion slot enabled
- **THEN** Desktop enqueues a `supervision_schedule.run` outbox action for the companion slot and flushes sync, and the resulting agent message references the just-finished session without accountability language.

### Requirement: Deterministic presence limits

The system SHALL enforce a per-day trigger cap, a minimum gap between triggers, and quiet hours for the companion slot in deterministic code, with morning/checkin/evening slots unaffected.

#### Scenario: Cap reached

- **WHEN** the companion slot has already been triggered `maxPerDay` times today
- **THEN** further companion triggers are skipped silently until the next local date.

#### Scenario: Quiet hours

- **WHEN** a companion trigger arrives inside the configured quiet hours
- **THEN** it is skipped, while a deployed evening accountability slot still runs at its scheduled time.

### Requirement: Randomized casual schedule

The system SHALL schedule the companion slot at a random time inside a configured daily window, re-rolled at most once per local date during reconciliation, validated by the existing cron assertions.

#### Scenario: Daily re-roll

- **WHEN** `apply` or `refresh` runs on a new local date with the companion slot enabled
- **THEN** the managed job's cron is rewritten to a uniformly drawn time inside the window and the roll date is recorded, so repeating reconciliation the same day does not re-roll again.

### Requirement: Derived character mood

The system SHALL derive a daily character mood in deterministic code from the date, cached weather, bundled holidays, and relationship stage, requiring no additional LLM call or network request, and inject it into session context and the companion prompt.

#### Scenario: Stable per date

- **WHEN** the mood is derived twice for the same date with the same inputs
- **THEN** both derivations return the same mood value.

### Requirement: Bounded companion fiction

The system SHALL allow the character to improvise everyday details consistent with its own recorded canon, require stable new details to be recorded via `reveal_fact`, and forbid fabricating observations, memories, or facts about the user.

#### Scenario: User facts are never invented

- **WHEN** a casual opening is generated without tool data or injected world context supporting a claim about the user
- **THEN** the skill instructs the model to omit the claim rather than fabricate it.

### Requirement: Opt-in presence configuration

The system SHALL default the presence feature to disabled and expose break-chat, random-chat, window, caps, and quiet hours through configuration and Desktop Settings, with companion slot deployment following the existing confirmation flow.

#### Scenario: Disabled by default

- **WHEN** no `companion.presence` configuration is provided
- **THEN** no companion slot is deployed, no break trigger fires, and existing supervision behavior is unchanged.
