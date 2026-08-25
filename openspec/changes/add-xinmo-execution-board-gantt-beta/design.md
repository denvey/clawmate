# Design: Xinmo execution board and Gantt Beta

## Decisions

1. Today remains the default and focused daily surface. Execution is a separate top-level view for cross-task orchestration.
2. The board uses six projections: defining, ready, executing, waiting for the user, changes requested, and completed. No duplicate `boardColumn` field is stored.
3. Live runtime state is optional. When a local Session Controller later supplies queued/running/approval/input/interrupted/failed/completed projections, they take precedence over workflow fallbacks without replacing the task record.
4. A completed AI turn projects to “waiting for the user” until the task workflow is human-accepted. The existing completion guard remains the sole authority for Codex-bound completion.
5. `plannedStartAt` and `plannedEndAt` describe the planned execution window. `dueAt` remains a separate deadline and is rendered separately on the timeline.
6. `blockedByTaskIds` represents hard predecessors; `relatedTaskIds` represents contextual links. Self-links, duplicates, missing local references during Desktop edits, more than 100 links, and cross-kind duplication are rejected.
7. Planning edits reuse the existing task revision, SQLite transaction, outbox, Observer replay, and Provider metadata paths.
8. Feishu stores planning data inside versioned Xinmo task metadata. It does not claim native Feishu dependency semantics.
9. The timeline is implemented with React and CSS to avoid adding a GPL-licensed Gantt dependency. It supports day/week/month scales, scheduled bars, deadlines, and an unscheduled section.
10. Timeline bars are navigation controls only. Editing remains in the task detail sheet so schedule changes are explicit and revision-checked.

## Data flow

```text
Task + optional Session Runtime
            |
            +--> execution projection --> six-column board
            |
            +--> planned window -------> timeline scale and bars

Task editor --> SQLite transaction + outbox --> Observer --> Local/Feishu Provider
```

## Runtime boundary

This release only defines the optional runtime projection consumed by the UI. A future local Session Controller should own the Codex App Server processes it monitors and publish runtime snapshots by Xinmo task ID. It must not simultaneously steer a task already controlled by another client.

## Responsive behavior

At the approximately 400px minimum window, the board remains horizontally scrollable one column at a time, filters wrap into two compact controls, the timeline keeps a narrow sticky task-label column, and task relationship pickers stack vertically.
