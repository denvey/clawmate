## ADDED Requirements

### Requirement: Xinmo Desktop SHALL own an optional local Codex controller

Xinmo Desktop SHALL lazily own at most one initialized local `codex app-server` process and SHALL keep ordinary task planning available when the controller cannot connect.

#### Scenario: Controller connects once
- **WHEN** the Execution view requests a Codex connection more than once
- **THEN** Xinmo MUST reuse the same initialized App Server child
- **AND** the UI MUST expose the controller status without creating duplicate processes

#### Scenario: Controller startup fails
- **WHEN** Codex CLI discovery, process startup, or initialization fails
- **THEN** Xinmo MUST expose an actionable controller error
- **AND** ordinary task planning and schedule editing MUST remain usable

### Requirement: Bound tasks SHALL control the same Codex session

A ready Xinmo task SHALL start a new Codex thread when unbound and SHALL resume its persisted thread when already bound.

#### Scenario: Start an unbound task
- **WHEN** the user starts a ready task without `codexThreadId`
- **THEN** Xinmo MUST call `thread/start` and `turn/start`
- **AND** it MUST persist the returned thread ID with a revision-checked `executing` workflow update

#### Scenario: Resume and control a bound task
- **WHEN** the user starts, steers, interrupts, or opens a task with a valid persisted thread ID
- **THEN** Xinmo MUST use that same thread ID for `thread/resume`, `turn/start`, `turn/steer`, `turn/interrupt`, or the Codex deep link
- **AND** a duplicate active start MUST be rejected

### Requirement: App Server events SHALL drive volatile execution state

Xinmo SHALL project events for queued, running, approval, input, interrupted, failed, and completed states into the existing board without persisting another board column.

#### Scenario: AI turn completes
- **WHEN** a controller-owned turn completes successfully
- **THEN** Xinmo MUST notify the user locally
- **AND** it MUST revision the original task to `awaiting_acceptance`
- **AND** it MUST NOT set the task to completed or accepted

#### Scenario: App Server reports a retryable error
- **WHEN** an error notification declares that Codex will retry
- **THEN** Xinmo MUST keep the task runtime in progress
- **AND** it MUST NOT request changes or manufacture a terminal state

### Requirement: Approval and input requests SHALL remain human-controlled

Xinmo SHALL display only controller-owned pending requests and SHALL return at most one matching response after an explicit user action.

#### Scenario: User reviews a command or file request
- **WHEN** Codex requests approval
- **THEN** Xinmo MUST keep the task waiting for the user until an explicit approve or decline action
- **AND** it MUST NOT persist raw commands, environment data, tokens, or approval payloads

#### Scenario: User answers a Codex question
- **WHEN** Codex requests user input and the user submits answers
- **THEN** Xinmo MUST correlate the answers to the original JSON-RPC request exactly once
- **AND** it MUST return the runtime to running after the response is sent

### Requirement: Execution dragging SHALL invoke only safe persisted actions

The board and timeline SHALL translate dragging into an explicit allow-list of revisioned actions.

#### Scenario: Supported board drop
- **WHEN** a ready task is dropped into AI processing, an active task is dropped into ready, or a delivered task is dropped into rework
- **THEN** Xinmo MUST invoke start, interrupt, or request-changes respectively
- **AND** unsupported drops MUST visibly snap back

#### Scenario: Direct completion drop
- **WHEN** any task is dropped into completed
- **THEN** Xinmo MUST reject the transition
- **AND** only the existing human acceptance flow MAY complete a Codex-bound task

#### Scenario: Timeline bar is dragged
- **WHEN** the user moves a planned task bar in day, week, or month scale
- **THEN** Xinmo MUST shift the stored planned window with revision checking
- **AND** month movement MUST clamp invalid month-end dates

