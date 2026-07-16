# Proposal: Add daily accountability

## Why

Xinmo can calculate an ad hoc daily review, but it does not retain an explicit daily plan and Desktop only exposes the latest supervision sentence. Users need a durable answer to three daily questions: what did I plan, how much is complete, and what supervision activity was recorded.

## What Changes

- Add an agent-scoped daily plan service that stores task references and an optional note.
- Add `clawmate_daily_plan` for reading and setting the plan.
- Include the current plan, completion summary, and today's activity summaries in Observer snapshots.
- Add Desktop plan editing, completion progress, planned-task markers, and an activity timeline.
- Keep local plan changes offline-capable through the existing revisioned outbox.

## Compatibility

Daily plan and summary snapshot fields are additive within Observer v1. Older snapshots remain readable. Daily plans do not copy task content and never replace the configured task Provider.
