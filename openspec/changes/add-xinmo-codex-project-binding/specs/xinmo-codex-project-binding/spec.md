## ADDED Requirements

### Requirement: Xinmo SHALL maintain a local Codex project registry

Xinmo SHALL register user-selected Codex project directories locally and SHALL expose them for per-task selection without synchronizing absolute paths.

#### Scenario: Register a new project directory
- **WHEN** the user selects an existing directory from the task editor
- **THEN** Xinmo MUST store its canonical path, display name, ID, and timestamps in local SQLite
- **AND** selecting the same canonical path again MUST return the existing project instead of duplicating it

#### Scenario: Browser preview registers a project
- **WHEN** the same action runs outside Tauri
- **THEN** Xinmo MUST return a deterministic in-memory project
- **AND** it MUST NOT attempt to inspect the host filesystem

### Requirement: Tasks SHALL carry a compatible Codex project binding

A task SHALL optionally carry `codexProjectId` through the existing revisioned task, outbox, Observer, Provider, and snapshot paths while keeping `workspacePath` local-only.

#### Scenario: Current client saves a project binding
- **WHEN** the user selects a registered Codex project and saves a task
- **THEN** the task and synchronized metadata MUST round-trip the project ID
- **AND** no synchronized task payload MUST contain the project's absolute path

#### Scenario: Legacy data omits the project binding
- **WHEN** Xinmo reads an old database or Provider snapshot without `codexProjectId`
- **THEN** the task MUST remain readable and editable
- **AND** only Codex start MUST require the missing local binding

### Requirement: Codex execution SHALL use the task project directory

Xinmo SHALL resolve each task's project locally and SHALL send its workspace path as `cwd` for new and resumed Codex threads.

#### Scenario: Start tasks from different projects
- **WHEN** two tasks bound to different registered projects are started through the same controller
- **THEN** each `thread/start` request MUST contain that task's own workspace path
- **AND** Xinmo MUST continue using one App Server process

#### Scenario: Project cannot be resolved
- **WHEN** a task has no project, an unknown project ID, or a missing directory
- **THEN** Xinmo MUST return an actionable error before creating or resuming a thread

### Requirement: Existing Codex sessions SHALL retain their project binding

Xinmo SHALL reject project changes for a task that already has both a Codex thread and project binding.

#### Scenario: User switches or clears a bound project
- **WHEN** a task with `codexThreadId` and `codexProjectId` is saved with a different or empty project ID
- **THEN** the update MUST fail atomically and preserve the original project and revision

#### Scenario: Legacy bound task selects its original project
- **WHEN** a task has `codexThreadId` but no `codexProjectId`
- **THEN** the task editor MUST allow one project selection
- **AND** later project changes MUST be locked after that binding is saved

## MODIFIED Requirements

### Requirement: Xinmo Desktop SHALL own an optional local Codex controller

Xinmo Desktop SHALL lazily own at most one initialized local `codex app-server` process, SHALL keep ordinary task planning available when the controller cannot connect, and SHALL NOT require a global workspace setting.

#### Scenario: Execution displays controller controls
- **WHEN** the user opens Execution
- **THEN** Xinmo MUST show connection status and a connect or reconnect action
- **AND** it MUST NOT show or read a global Codex workspace input
