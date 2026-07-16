# Design: Daily accountability

## Decisions

1. A daily plan is local execution metadata owned by the Xinmo plugin. It stores a local date, ordered task IDs, a note, and a revision.
2. Tasks remain authoritative in the selected task Provider. Missing or deleted task references are excluded from completion calculations.
3. `clawmate_daily_review` and Observer snapshots share the same deterministic accountability calculation.
4. Completion rate is completed planned tasks divided by existing planned tasks. Tracked time comes from the configured time Provider.
5. Observer fingerprints include plan and activity mutations but exclude time-derived completion metrics that can change without a write.
6. Desktop caches plan and summary snapshots. Offline plan edits are transactional with `daily_plan.update` outbox events.
7. Deleting a planned task also queues a revised daily plan, preventing stale references.
8. Activity timelines contain summaries only. Raw screenshots remain governed by the existing notice, consent, and deletion lifecycle.

## Desktop

The Today view contains an unframed progress band, planned-task labels, a checkbox-based plan dialog, and a compact activity timeline. The minimum supported viewport remains 400x620.
