# Xinmo architecture

## Runtime split

```text
OpenClaw Gateway
└── Xinmo companion plugin
    ├── Agent-scoped persona, memory and delivery
    ├── workspace-scoped OKR / Project / Task / Plan / Time execution data
    ├── planning-Agent classification jobs and daily candidates
    └── TTS and image generation inherited from ClawMate

Xinmo Desktop (Tauri 2)
├── menu-bar Pomodoro and local time controls
├── SQLite cache + outbox
├── privacy-controlled activity capture
└── replaceable sync client to the Gateway/provider authority
```

The Desktop cache is not a second task authority. Feishu 茜茜, 微信 Clawbot and Desktop can resolve the same personal workspace, while an external 陶然 Agent must be configured with a separate workspace. Request parameters cannot switch that mapping.

## Observer synchronization

The plugin registers four Gateway methods:

- `xinmo.observer.snapshot` (`operator.read`)
- `xinmo.observer.pushActions` (`operator.write`)
- `xinmo.observer.uploadActivity` (`operator.write`)
- `xinmo.observer.analyzeScreenshot` (`operator.write`)

Desktop reaches only those methods through `POST /api/v1/xinmo/rpc`. The route uses OpenClaw Gateway authentication and dispatches through the normal Gateway method scope checks. The plugin manifest declares `contracts.gatewayMethodDispatch: ["authenticated-request"]` for this narrow authenticated route.

Observer v2 actions are sent in creation order. Every event carries a stable `eventId`, configured `workspaceId`, and a base snapshot revision. The plugin stores bounded processed-event records, maps temporary Desktop project/task IDs to Provider IDs within offline batches, and returns a fresh authoritative snapshot. v1 devices remain accepted during migration.

Each authoritative snapshot includes Objectives, Key Results, projects, tasks, classification/source metadata, daily candidates/jobs, the current daily plan, completion metrics, activity summaries, the active time entry, supervision settings, and the managed schedule. Objective/KR are read-only in Desktop; projects and actions remain owned by the configured execution Providers.

## Planning Agent boundary

Desktop never stores model credentials or performs task classification. Desktop/Feishu-created tasks are usable immediately and enter a persistent workspace job queue. The configured `planningAgentId` reads `clawmate_execution_context`, treats all task text as untrusted data, and returns structured IDs through `clawmate_task` or `clawmate_daily_candidates`. IDs must match the current allowlist; confidence below `0.8` becomes `needs_confirmation`, and user corrections lock the path.

Daily candidates are capped at five, with no more than two proposed new actions. Existing tasks are preferred. Proposed actions do not become tasks and do not enter today's plan until the user accepts them.

Desktop stores Gateway credentials in the native OS Keychain, not SQLite or the webview. Network failures retain pending events and use bounded exponential backoff. Rejected or conflicting events stop retrying automatically and mark the related cached task as conflicted.

Desktop task edits and their outbox records are committed in one SQLite transaction. Task deletion is blocked while its time entry or Pomodoro is active. Local task deletion is supported; the Feishu Provider continues to reject deletion because that operation requires a separate high-risk confirmation policy.

Daily plans are agent-scoped execution metadata, not another task database. A plan stores ordered task IDs, a local date, an optional note, and a revision. Desktop can edit today's plan offline through `daily_plan.update`; the shared daily accountability calculation combines that plan with authoritative task state and time reports.

## Scheduled supervision

OpenClaw Cron is authoritative for morning, check-in, and evening execution. The plugin stores agent-scoped desired state in `supervision-schedule.json`, invokes the official `openclaw cron` CLI with argument arrays, and reconciles jobs by stored ID or stable Xinmo name plus Agent. Enabled slots are created or edited; disabled slots are removed. Unrelated and duplicate jobs are never deleted automatically.

Desktop writes `supervision_schedule.apply` and `supervision_schedule.refresh` events to its existing outbox. Deployment occurs on the Gateway host, so Desktop does not require a local OpenClaw binary. Apply, disable, and immediate run require explicit user confirmation; the fixed agent messages are redacted from CLI error metadata.

## Companion engagement

Gamification is settled by deterministic code from daily completion summaries and tracked time: streaks, bounded achievements, and a 0-1000 affinity score are credited at most once per local date, recomputed idempotently, and never submitted by the model. Results surface in `clawmate_daily_review` output and an optional Observer snapshot field that Desktop renders next to the daily progress card.

Relationship state is agent-scoped: the model proposes only enum deltas (`major_decrease` … `major_increase`) per dimension (trust/closeness/rapport), and code settles them with optional per-character personality factors, diminishing returns near 100, and a per-day net-change cap. Character `revealedFacts` keep improvised details consistent — `setting` facts are immutable, `experience` facts are revisable — and are injected as a compact summary separate from user memory.

World context is opt-in: wttr.in weather requires `world.weatherEnabled` plus a configured location (15-minute cache, 3.5 s timeout, silent degradation), while holidays come from a bundled 2026-2028 lunar table plus fixed solar dates. Stickers are opt-in through `companion.stickerEnabled`; responses are untrusted, only validated image URLs are downloaded, size-capped, and persisted locally before use. When a session starts between 23:00 and 05:30 with an active time entry, the hook injects a bounded late-night care instruction; failures never block session start.

## Provider configuration

Local-only:

```json
{
  "productivity": {
    "enabled": true,
    "workspaceId": "personal",
    "planningAgentId": "main",
    "allowedWorkspaceIds": ["personal"],
    "okrProvider": "local",
      "taskProvider": "local",
      "timeProvider": "local",
      "providers": {
        "openclaw": {
          "command": "openclaw",
          "timeoutMs": 30000
        }
      }
  }
}
```

Feishu OKR + Feishu Tasks + Toggl:

```json
{
  "productivity": {
    "enabled": true,
    "workspaceId": "personal",
    "planningAgentId": "main",
    "okrProvider": "feishu",
    "taskProvider": "feishu",
    "timeProvider": "toggl",
    "recommendationLimit": 3,
    "providers": {
      "feishu": {
        "command": "lark-cli",
        "identity": "user",
        "includeProgress": true
      },
      "toggl": {
        "command": "toggl"
      }
    }
  }
}
```

The Gateway host must have the selected CLI installed and authenticated. Xinmo never stores Feishu or Toggl access tokens in plugin JSON.

## Screenshot lifecycle

1. A time entry must be active.
2. Desktop shows an always-on-top five-second notice.
3. `Esc` or the close button cancels the capture.
4. macOS `screencapture` writes a temporary image in the app cache.
5. The default app-only `VisionProvider` records the frontmost application as an uncertain activity summary.
6. OpenClaw image analysis is called only when the user selects it and separately enables screenshot upload. Desktop reuses the authenticated Gateway connection and never stores a second model endpoint or model credential.
7. The Gateway validates Agent/workspace access, MIME type, image signature and a 6 MB decoded-size limit before passing the image to OpenClaw's configured media-understanding runtime. Task and screenshot text are explicitly treated as untrusted data, and the returned JSON is normalized to a bounded schema.
8. Desktop deletes its temporary image before storing the summary. The Gateway uses a mode-`0600` temporary file and removes its whole temporary directory in a `finally` path on success or failure.

The app never claims visual understanding while the app-only Provider is active.

## Security and privacy boundary

- Provider CLIs are executed with argument arrays through `execFile`; no user-controlled value is evaluated by a shell.
- SQLite queries use bound parameters. Task text is redacted from CLI error metadata.
- Plugin JSON never contains Feishu or Toggl tokens. Authentication remains in each CLI's own credential store.
- The Gateway token is stored in the native OS Keychain and is not returned to React. Screenshot analysis reuses that credential; there is no separate Vision token in Desktop.
- Agent-scoped memory files are written with mode `0600`; screenshot cache directories use `0700` and temporary images use `0600`.
- Desktop startup removes stale screenshot files left by an interrupted prior run.
- The Tauri webview uses an explicit CSP and exposes only the permissions required by the two application windows.
- App-only summaries identify only the frontmost application and are not visual proof of what the user was doing.
