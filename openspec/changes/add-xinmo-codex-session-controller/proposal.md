# Proposal: Add Xinmo Codex Session Controller and safe execution dragging

## Why

The Execution board can already show task workflow and planned windows, but it cannot own or observe the Codex work behind those tasks. A user waiting for one AI task needs to arrange other work, answer approvals, return to the original session, and receive a completion notice from the same shared surface.

## What Changes

- Add one lazy, process-owned `codex app-server` connection inside Xinmo Desktop.
- Persist one Xinmo task to one Codex thread binding while keeping turn/runtime and approval state volatile.
- Add start/resume, steer, interrupt, open-session, approval, and user-input controls to Execution.
- Project App Server events into the existing six-column board and local notifications.
- Add constrained board drag actions and timeline drag-to-reschedule.
- Extend Observer task updates with optional Codex workflow fields through the existing revisioned outbox.

## Compatibility

The controller is optional and failure-tolerant. Existing planning continues when Codex is missing or unavailable. All durable fields are additive, and a completed AI turn remains `awaiting_acceptance` until a person accepts the original task.

## Exclusions

- No Codex Desktop injection, CDP control, or private in-memory event subscription.
- No automatic command/file approval.
- No arbitrary drag-to-state or drag-to-complete.
- No deployment or cross-host controller daemon.

