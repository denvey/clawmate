# Companion engagement

## ADDED Requirements

### Requirement: Execution-grounded gamification

The system SHALL derive affinity, streaks, and achievements only from recorded execution data (daily completion summaries and tracked time), settle credit at most once per local date with idempotent recomputation, and expose the state through `clawmate_daily_review` output and an optional Observer snapshot field.

#### Scenario: Evening review credits a completed day

- **WHEN** `clawmate_daily_review` runs for a date whose plan completion rate is at least 0.6
- **THEN** the streak counter increments once for that date, affinity increases by a bounded amount, any newly satisfied achievements unlock, and repeating the review for the same date does not double-credit.

#### Scenario: Model cannot set scores directly

- **WHEN** any tool call attempts to submit affinity, streak, or achievement values
- **THEN** no tool contract accepts them; gamification values change only through the deterministic settlement code.

### Requirement: Relationship dimensions settled from enum deltas

The system SHALL store agent-scoped relationship dimensions (0-100) that change only through enumerated delta values settled by deterministic code with diminishing returns and a per-day cap per dimension.

#### Scenario: Enum settlement

- **WHEN** the model submits `relationship_update` with `trust: "minor_increase"`
- **THEN** the stored trust value increases by the enum's base amount scaled by the character factor and diminishing returns, clamped to the per-day cap and the 0-100 range.

#### Scenario: Out-of-enum value rejected

- **WHEN** a numeric or unknown delta value is submitted
- **THEN** the update is rejected with an error and no dimension changes.

### Requirement: Revealed character facts

The system SHALL record character-revealed facts with `setting` facts immutable after creation and `experience` facts revisable by id, bounded in count, and injected as a compact summary separate from user memory.

#### Scenario: Setting fact conflict

- **WHEN** a `setting` fact with the same id is submitted for revision
- **THEN** the revision is rejected so the character cannot contradict established canon.

### Requirement: Opt-in world awareness

The system SHALL inject weather only when explicitly enabled with a configured location, cache responses for 15 minutes, abort requests after a bounded timeout, and degrade silently; holiday awareness SHALL come from a bundled offline table.

#### Scenario: Weather disabled by default

- **WHEN** no `world` configuration is provided
- **THEN** no outbound weather request is made and session context contains no weather line.

### Requirement: Opt-in sticker channel

The system SHALL search stickers only when enabled, treat the provider response as untrusted data, download at most one size-capped image to local storage before returning it, and return a degraded result instead of failing the conversation on provider errors.

#### Scenario: Provider outage

- **WHEN** the sticker endpoint times out or returns malformed JSON
- **THEN** the tool returns `ok: false` with a short reason and the agent continues in text.

### Requirement: Late-night care injection

The system SHALL check for an active time entry only when a session starts between 23:00 and 05:30 local time and, if one is active, inject a bounded care instruction; failures add nothing to the session.

#### Scenario: Late session with active timer

- **WHEN** a session starts at 00:40 with a running time entry
- **THEN** the session context instructs the companion to acknowledge the late hour and propose a bounded stop time, without blocking session start on provider errors.

### Requirement: Emotion-adaptive supervision boundary

The skill SHALL instruct the agent to classify the user's expressed state before writing supervision messages, apply matching response strategies (including commitment-consistency references to the user's own confirmed plan), and switch to a support-first script that names the companion's limits and suggests professional help when sustained distress appears; supervision pressure and gamification narration SHALL stop in that state.

#### Scenario: Sustained decline

- **WHEN** the mood trend is declining across the summary window and the user expresses persistent distress
- **THEN** the agent stops task pressure, does not narrate streaks or achievements, states that this exceeds what a companion can help with, and suggests professional support.
