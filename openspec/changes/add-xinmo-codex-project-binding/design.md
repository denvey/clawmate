# Design: Per-task Codex project binding

## Decisions

1. `codex_projects` is a local SQLite registry with `id`, `name`, `workspace_path`, and timestamps; canonical workspace paths are unique.
2. Tasks and synchronized metadata carry only optional `codexProjectId`. `workspacePath` never enters task payloads, approvals, or logs.
3. The task editor registers projects only from a user-selected native directory. Browser preview uses deterministic in-memory projects and never reads the host filesystem.
4. `start_codex_task` resolves the task project before any App Server operation and passes the resolved path to either `thread/start` or `thread/resume`.
5. One controller process serves multiple project directories because `cwd` belongs to each thread request, not to the App Server process.
6. Once both `codexThreadId` and `codexProjectId` exist, project changes and clears fail atomically in the Desktop database and shared Provider rules.
7. A legacy task with a thread but no project may choose its original project once. Unknown IDs block Codex start but do not block ordinary task editing.
8. The old `codex.workspace_path` setting remains untouched for rollback compatibility but is no longer read by Execution or start logic.

## Data flow

```text
Task Editor -- native folder picker --> codex_projects (local path)
     |
     +-- task update --> codexProjectId --> SQLite task + outbox + Observer

Execution start --> task.codexProjectId --> local codex_projects lookup
                                      --> thread/start or thread/resume { cwd }
```

## Safety boundaries

- Canonicalization and directory checks occur before registration.
- The local path registry is not part of the synchronized task aggregate.
- Missing, unknown, or deleted project directories fail before a thread is created or resumed.
- Frontend locking is explanatory; backend guards remain authoritative.
