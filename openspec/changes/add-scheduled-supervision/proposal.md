# Proposal: Add scheduled supervision

## Why

Xinmo documents example Cron commands but cannot deploy or inspect them. Users need configurable morning, check-in, and evening contact that runs on the OpenClaw Gateway host, remains visible in Desktop, and never activates without explicit confirmation of the schedule and delivery route.

## What Changes

- Add an agent-scoped supervision schedule service with desired state, OpenClaw Cron reconciliation, job IDs, run status, and next/last run timestamps.
- Add `clawmate_supervision_schedule` for reading, applying, disabling, refreshing, and manually running supervision jobs.
- Add Observer schedule state and offline-capable apply/refresh actions so Desktop does not require a local OpenClaw installation.
- Add Desktop controls for three daily slots, timezone, Agent, channel, destination, account, deployment confirmation, and status refresh.
- Redact Cron messages from CLI failure metadata.

## Compatibility

The npm package, plugin ID, `clawmate_*` naming, and Observer protocol version remain unchanged. Schedule fields and actions are additive within Observer v1. Existing manual Cron jobs are adopted only when their stable Xinmo name and Agent match.
