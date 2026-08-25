# Proposal: Bind each Xinmo task to a local Codex project

## Why

Xinmo can control Codex sessions from the Execution board, but a single global workspace cannot safely route tasks that belong to different repositories. Each task needs an explicit local project binding so the controller knows which directory Codex may operate in.

## What Changes

- Add a local SQLite registry of Codex projects containing an ID, display name, and absolute workspace path.
- Add optional `codexProjectId` task metadata across Desktop, outbox, Observer, and Provider compatibility paths.
- Let the task editor register a project through the native folder picker and select it per task.
- Resolve `thread/start.cwd` and `thread/resume.cwd` from the task binding while retaining one App Server process.
- Prevent a task with an existing Codex thread and project from being silently switched or cleared.
- Remove the global Codex workspace input from Execution.

## Compatibility

The task field and SQLite column are additive. Old tasks remain editable, old snapshots decode without a project ID, and an old bound thread may select its original project once. Absolute paths remain local and are never synchronized.

## Exclusions

- No Codex Desktop project discovery, UI injection, or CDP.
- No cross-device synchronization of absolute paths.
- No automatic project deletion or thread migration.
- No separate App Server per project.
