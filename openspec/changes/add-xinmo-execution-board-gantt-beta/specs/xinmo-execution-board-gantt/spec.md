## ADDED Requirements

### Requirement: Xinmo SHALL provide a shared Execution surface without replacing Today

Xinmo Desktop SHALL keep Today as the default focus view and SHALL provide a separate Execution surface that projects every task into one deterministic workflow column.

#### Scenario: User opens the desktop app
- **WHEN** Xinmo Desktop starts without an explicit view selection
- **THEN** the Today view MUST remain selected
- **AND** Execution MUST be available as a separate top-level destination

#### Scenario: User opens the execution board
- **WHEN** the user selects Execution
- **THEN** active and completed tasks MUST be projected into Definition, Ready, AI Processing, Needs You, Rework, or Done
- **AND** the projected column MUST NOT be stored as a second business-state field

### Requirement: Planned task windows SHALL persist through the existing task authority

Xinmo SHALL store optional planned start and planned end timestamps on the versioned task and SHALL carry them through Local and Feishu metadata, Observer synchronization, Desktop SQLite, and the transactional outbox.

#### Scenario: User schedules or reschedules a task
- **WHEN** the user saves a valid planned start, planned end, or shifted planned window
- **THEN** Xinmo MUST update the task with its expected revision
- **AND** the same planned window MUST remain visible after dashboard refresh and synchronization

#### Scenario: Planned dates are incomplete or invalid
- **WHEN** a task has no planned dates, only one planned endpoint, or a planned end before its start
- **THEN** unscheduled tasks MUST remain visible outside the scheduled timeline
- **AND** a single endpoint MUST render as a one-point schedule
- **AND** an inverted range MUST be rejected

### Requirement: Board and timeline SHALL share task relationship metadata

Xinmo SHALL store normalized blocking and related task IDs on the same task record even when the external Provider has no native dependency model.

#### Scenario: User edits task relationships
- **WHEN** the user adds blocking or related task links
- **THEN** Xinmo MUST reject self-links, duplicate links, and the same task appearing in both relationship kinds
- **AND** the accepted relationships MUST be visible from both board and timeline task context

#### Scenario: Provider lacks dependency support
- **WHEN** a task synchronizes through a Provider without native dependency fields
- **THEN** Xinmo MUST preserve the relationship IDs in Xinmo-owned metadata
- **AND** synchronization MUST NOT discard the relationship intent

### Requirement: Codex-bound completion SHALL remain human-controlled

Execution interactions SHALL NOT bypass the existing acceptance workflow for a task bound to a Codex thread.

#### Scenario: AI work finishes without human acceptance
- **WHEN** a Codex-bound task has delivered work but its workflow is not accepted
- **THEN** the board MUST show the task as needing the user rather than done
- **AND** schedule, relationship, board, or timeline interactions MUST NOT complete it

#### Scenario: Human acceptance succeeds
- **WHEN** the existing acceptance action records explicit human approval
- **THEN** the task MAY move to accepted and completed
- **AND** the Done projection MUST reflect that authoritative task state

### Requirement: Existing task data SHALL upgrade without loss

The planning and relationship fields SHALL be additive and optional across stored tasks, snapshots, and pending synchronization intent.

#### Scenario: Existing database is opened after upgrade
- **WHEN** Xinmo reads a task created before planning metadata existed
- **THEN** the task MUST remain readable with empty optional planning and relationship values
- **AND** existing pending outbox events MUST remain intact

#### Scenario: Older snapshot is synchronized
- **WHEN** Desktop or Observer decodes a snapshot without the new fields
- **THEN** missing planning and relationship values MUST default compatibly
- **AND** task identity, revision, workflow, and completion state MUST be preserved
