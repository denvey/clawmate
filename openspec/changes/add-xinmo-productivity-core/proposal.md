# Proposal: Add Xinmo productivity core

## Why

ClawMate is evolving into Xinmo, a goal-to-execution companion spanning OKRs, tasks, time tracking, desktop focus sessions, and activity summaries. These capabilities must not depend directly on Feishu, Toggl, or a specific desktop implementation.

## What Changes

- Add provider-agnostic domain types for OKRs, tasks, time entries, and activity summaries.
- Add explicit OKR, task, and time provider contracts.
- Add agent-scoped local providers as the default and offline/test fallback.
- Add a versioned Observer protocol for future Tauri desktop synchronization.
- Add deterministic, explainable task recommendation scoring.
- Add confirmed cross-session memory, style preferences, and a non-diagnostic mood journal.
- Add daily accountability tools and OpenClaw Cron deployment guidance.
- Add a Tauri 2 desktop client for tasks, menu-bar Pomodoro, local time controls, outbox sync, and privacy-controlled activity capture.

## Compatibility

Existing ClawMate tools, configuration, installation, and package identifiers remain unchanged in this change. Xinmo branding and provider integrations will be introduced incrementally with compatibility migration paths.
