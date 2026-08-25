# Proposal: Add Xinmo execution board and Gantt Beta

## Why

Xinmo already lets a user define a task and let Codex execute it, but long-running AI work makes the Today-only view insufficient. The user needs to continue arranging other work while several tasks are waiting, running, blocked, or awaiting human acceptance, then return to one shared surface for review.

## What Changes

- Add a top-level Execution view while keeping Today as the default entry.
- Add a six-column execution board derived from workflow and optional live Session Controller state.
- Add a basic day/week/month Gantt-style timeline Beta for planned task windows.
- Add shared task schedule and relationship metadata: planned start, planned end, blocking tasks, and related tasks.
- Persist and synchronize the metadata through Local, Feishu metadata, Observer actions, Desktop SQLite, and the Desktop outbox.
- Extend the task editor so schedule and relationship changes use the existing revision and approval path.
- Reserve an optional Desktop runtime projection for a future local Session Controller without coupling this release to Codex UI injection or CDP.

## Compatibility

All task fields are additive and optional. Old JSON stores, Feishu metadata versions, Gateway snapshots, and SQLite databases load with empty planning metadata. The board column is never persisted, so existing task workflow and human-acceptance rules remain authoritative. Codex-bound work cannot enter the completed state solely because an AI run ended; it remains waiting for human acceptance.

## Exclusions

- Starting or steering Codex App Server sessions from the Desktop.
- Codex Desktop UI injection, CDP control, or reuse of Dashi runtime/database code.
- Drag-to-run, drag-to-complete, or drag-to-change workflow state.
- Critical path, baselines, resource leveling, automatic rescheduling, and dependency-driven date mutation.
