# Xinmo Productivity Core

## Positioning

This module is the provider-neutral execution core used by the Xinmo OpenClaw plugin. It connects read-only OKRs with workspace-scoped projects, tasks, daily AI candidates, time tracking, daily reviews, Agent-private memory, and mood journaling without making the plugin depend on Feishu or Toggl data shapes.

## Why It Exists

Xinmo must remain replaceable at the integration boundary. Feishu can be the current OKR/task authority and Toggl can be the current time authority, while Local Providers keep the plugin usable offline and in tests.

## Responsibilities

- Define normalized domain entities and Provider ports.
- Store execution data atomically per workspace while keeping memory, mood, chat, and delivery state Agent-scoped.
- Adapt `lark-cli` and `toggl` JSON into normalized entities.
- Register project, execution-context, task, daily-candidate, time, daily review, memory, and mood tools.
- Reconcile a silent one-minute OpenClaw worker for queued task classification under the configured planning Agent.
- Rank tasks deterministically and expose human-readable reasons.
- Derive streaks, achievements, and an affinity score from recorded daily outcomes; the model narrates but never sets these numbers.
- Define the versioned Observer protocol.
- Serve authenticated Observer snapshots, action batches, activity uploads, and consented OpenClaw screenshot analysis through plugin-owned Gateway methods.
- Validate screenshot size, MIME/signature and workspace access, return a bounded activity judgment, and delete Gateway temporary files on every handled path.
- Deduplicate Observer events and surface revision conflicts without making Desktop authoritative.

This module does not send chat messages from its background classification worker, own Desktop UI state, store provider access tokens, or diagnose user mood. User-facing morning/check-in/evening Cron delivery remains explicitly configured through the supervision schedule.

## Dependencies

- Node.js standard library for files, processes, crypto, and time.
- Existing ClawMate errors and logger contracts.
- Optional external CLIs selected by configuration: `lark-cli` and `toggl`.
- The plugin runtime in `../../plugin.ts` creates the runtime and registers tools.

## Quick Use

```ts
import { createProductivityRuntime, createProductivityTools } from "./productivity";

const runtime = createProductivityRuntime({
  agentId: "xixi",
  workspaceId: "personal",
  planningAgentId: "xixi",
  taskProvider: "local",
  okrProvider: "local",
  timeProvider: "local",
});

const tools = createProductivityTools({ agentId: "xixi", getRuntime: () => runtime });
```

Run verification from the repository root:

```bash
npm run typecheck
npm test
```
