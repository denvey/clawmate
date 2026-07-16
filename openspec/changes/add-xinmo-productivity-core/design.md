# Design: Xinmo productivity core

## Decisions

1. Runtime code remains inside `clawmate-companion` so the current installer continues copying a self-contained plugin directory.
2. Domain services depend on provider interfaces rather than Feishu or Toggl commands.
3. Each configured domain has one authoritative provider at a time; local providers remain available for fallback and tests.
4. Local data is isolated by Agent under `~/.openclaw/xinmo/agents/<agentId>/` and written atomically.
5. Observer communication uses versioned, idempotent events with device, event, and revision identifiers.
6. Task recommendations use deterministic scoring; an LLM may explain results but does not determine the underlying ordering.
7. Long-term memory stores only user-confirmed entries and is injected as a bounded summary; users can inspect, delete, or clear it.
8. Feishu and Toggl credentials remain in their CLI credential stores. Xinmo invokes CLIs without a shell and redacts task content from errors.
9. Xinmo Desktop is a Tauri 2 cache/client with SQLite and an outbox. It is not a second task authority.
10. Desktop capture is permitted only during active time tracking, uses a five-second cancellable notice, and deletes raw images before queuing summaries.

## Initial Modules

- `types.ts`: normalized entities and inputs.
- `ports.ts`: provider contracts.
- `store.ts`: atomic agent-scoped JSON collections.
- `local-providers.ts`: local OKR, task, and time implementations.
- `recommendation.ts`: explainable task ranking.
- `protocol.ts`: Observer v1 transport types.
- `memory.ts`: confirmed memory, style preferences, and descriptive mood summaries.
- `feishu-*.ts` / `toggl-*.ts`: replaceable CLI adapters.
- `apps/xinmo-desktop`: Tauri 2 desktop client, menu-bar Pomodoro, SQLite outbox, and privacy controls.
