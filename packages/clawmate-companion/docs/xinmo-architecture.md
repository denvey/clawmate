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

Codex App
├── Streamable HTTP MCP → NAS Xinmo plugin
└── codex://threads/<threadId> ← Xinmo Desktop
```

The Desktop cache is not a second task authority. Feishu 茜茜, 微信 Clawbot and Desktop can resolve the same personal workspace, while an external 陶然 Agent must be configured with a separate workspace. Request parameters cannot switch that mapping.

## AI task delivery loop

The plugin exposes an authenticated, stateless Streamable HTTP MCP endpoint at `POST /api/v1/xinmo/mcp`. It reuses OpenClaw Gateway authentication and the same task tools for Codex and Claude Code. Configure Codex in `~/.codex/config.toml` (or a trusted project's `.codex/config.toml`):

```toml
[mcp_servers.xinmo]
url = "https://your-nas.example.com/api/v1/xinmo/mcp"
bearer_token_env_var = "XINMO_GATEWAY_TOKEN"
required = true
```

`XINMO_GATEWAY_TOKEN` is the same Gateway bearer credential used by Desktop, but Codex receives it from its own environment; the plugin and repo never persist the secret. Codex App, the IDE extension, and CLI share these MCP configuration layers.

Install the user-scoped Codex workflow skill on the computer that runs Codex (not on the NAS):

```bash
npx @clawmate/clawmate codex-skill
```

Codex can invoke it automatically when the request mentions Xinmo. In Codex App, enabled skills appear automatically after typing `/`; choose **心魔任务工作流** from that list. In CLI/IDE, use the built-in `/skills` picker or `$xinmo-workflow`. No separate custom slash command is required. The older `/prompts:*` custom-command mechanism is deprecated and is not used here.

A task stores one optional `aiSession: { provider: "codex" | "claude-code", sessionId }` plus `workflowState`, human-authored `acceptanceCriteria`, AI-authored `acceptanceEvidence`, and structured acceptance metadata (`acceptedAt`, actor, source, note, and append-only history). `codexThreadId` is the compatibility mirror for Codex; old records and observer clients continue to work. Claude bindings clear Codex-only fields. The enforced normal state path is:

```text
bind_ai → defining → set_ready → ready
                              ↓ user says execute
                          executing
                              ↓ AI automatically submits evidence
                    awaiting_acceptance
                       ↙             ↘
       request_changes                 accept(confirmed=true)
       changes_requested               accepted + completed
              └──────── start_execution ────────┘
```

The acceptance item is state on the original task, not a second business task. AI cannot call the normal completion action for a bound task, and `accept` requires explicit human confirmation. `record_manual_acceptance(confirmed=true)` is the separate audited escape hatch for real out-of-flow or historical human acceptance from active or legacy states; it moves the original task directly to `accepted + completed` without fabricating execution stages or evidence, rejects cancelled tasks, and is idempotent once accepted. Rebinding a different provider/session requires `confirmed=true` and the explicitly reviewed `expectedRevision`. Identical binding retries return the existing task. A provider-qualified session cannot belong to two non-cancelled tasks. Local storage checks this transactionally; Feishu checks serialize binding and reactivation writes within the Gateway process, while changes from separate remote writers cannot be made atomic by Feishu's API. Its existing hashed native create token is kept in private task metadata so retries return the original task unchanged before checking a new binding. Ambiguous runtime ownership is displayed as unconfirmed.

Acceptance and Desktop edits carry the revision of the state the person actually reviewed. A newer revision must be fetched and reviewed again; the client never substitutes the latest revision for a stale confirmation or form.

Pomodoro and time-entry actions are attention records. They may increment `completedPomodoros`, but never change the AI `workflowState`.

### External AI hooks and Claude Code

In Desktop's **执行中心 → 接入外部 AI 会话**, install the Codex or Claude Code hooks. The packaged app embeds the helper and writes a stable copy under its app data directory (`~/Library/Application Support/ai.xinmo.desktop/ai-events/` on macOS). Node.js is required. CLI installation is also available:

```bash
npx --package @clawmate/clawmate xinmo-ai-hooks install codex
npx --package @clawmate/clawmate xinmo-ai-hooks install claude-code
```

Codex uses `$CODEX_HOME/hooks.json` (default `~/.codex/hooks.json`). Claude uses `$CLAUDE_CONFIG_DIR/settings.json` (default `~/.claude/settings.json`). Installation backs up changed config, preserves other hooks and matcher metadata, and is idempotent. Malformed JSON/groups fail before configuration changes. No trust restrictions are disabled. Re-enter existing sessions after installation and grant the AI tool's normal hook/config trust prompt where required.

Configure Claude Code against the same authenticated HTTP MCP endpoint. In a trusted project's `.mcp.json`, use your existing Gateway URL and an environment reference for the credential:

```json
{
  "mcpServers": {
    "xinmo": {
      "type": "http",
      "url": "https://your-nas.example.com/api/v1/xinmo/mcp",
      "headers": { "Authorization": "Bearer ${XINMO_GATEWAY_TOKEN}" }
    }
  }
}
```

Set `XINMO_GATEWAY_TOKEN` in the AI process environment using your existing credential setup; do not paste it into source control, task descriptions, hook commands, or screenshots. Use Claude's `/mcp` to review and enable this server. The repo's `.agents/skills/xinmo-workflow/SKILL.md` also works as a Claude skill: copy that directory into `.claude/skills/xinmo-workflow` in the trusted project or into `~/.claude/skills/xinmo-workflow` for user scope. Both tools use `clawmate_task` to create/update the original task, `bind_ai` to link it, and `set_ready` to save agreed criteria.

For example, after the SessionStart hook provides the exact ID:

```json
{ "action": "bind_ai", "id": "existing-task-id", "provider": "claude-code", "sessionId": "actual-session-id" }
```

The task editor's **AI 工具** selector launches new Claude Code sessions in the chosen local directory with an explicit UUID (`--session-id`). Planning uses a planning-only prompt with normal permissions so the agreed plan can be written through MCP. Execution prompts explicitly call `start_execution` before work. Opening an existing session uses `claude --resume <sessionId>`; explicit planning/execution actions include the current task prompt and default permission mode. Persisted hook observations are historical evidence rather than proof of a live connection, so they never permanently block a user from recovering the original session. macOS opens Terminal when the local directory is known; otherwise Desktop shows the exact command with a copy action. If copying fails, the command remains available for manual copying or retry. If no local observed directory is available, enter the original working directory before running the copied resume command. Existing Claude bindings cannot start a Codex process.

Hook callbacks synchronously enqueue atomic, bounded local events. Desktop consumes them during its existing snapshot poll, persists diagnostic observations in SQLite, and replays pending files after restart. Task runtime projection follows exact `(provider, sessionId)` bindings. A separate transient `aiSessions` projection includes observed primary sessions without a Xinmo task and active connected controller sessions. It creates no business tasks or workflow writes. Prompts, conversation transcripts, full tool output, environment and credentials are not collected. Old/duplicate turn events do not overwrite a newer observed turn. A Stop or completed turn is **本轮结束**, never **AI 已交付**. Only `submit_for_acceptance` with evidence changes delivery to awaiting acceptance; human acceptance completes the task.

The execution board has four display columns, **未开始**, **进行中**, **需要你处理**, and **已完成**. 未开始 groups the existing defining, ready, and changes-requested stages with **需补充要求**, **可以开始**, and **需修改** badges. Live planning appears in 进行中 with **等待规划** or **正在规划**. An ended planning turn awaiting user determination appears in 需要你处理 with **待确定**, while its persisted workflow remains defining. Task actions and drag guards still use the projected stages; merging columns does not change the workflow. Cancelled tasks are excluded from the board, timeline, and their counts.

Independent, non-draggable AI session cards appear in **进行中** (`running`, `queued`) and **需要你处理** (`waiting_input`, `waiting_approval`, `failed`, `idle`, `completed`). Ended turns are **待确定** and remain visible until further session activity updates their state; there is no acknowledgement action or silence expiry. Unknown and interrupted observations have no independent card. Task cards suppress observations representing the same session state. Accepted tasks suppress only ended observations at or before their valid `acceptedAt`; newer ends and missing or invalid acceptance timestamps remain visible for user determination. Accepted, cancelled and ambiguous bindings do not hide active independent sessions. Deduplication uses the full task collection before filters. Business Project/KR filters show only tasks and their associated sessions; the working-directory filter matches the exact observed directory for either provider. Headings distinguish task and session counts, and the timeline links to the board instead of inventing session schedules.

Session cards expose the exact identity, observation time, questions, and an open/resume action. Markdown link labels and compact URL titles preserve meaningful text, with the original title in a tooltip. Cards reserve two title lines and three scrollable detail lines, and session order follows provider/session identity instead of changing timestamps. Codex titles use a bounded, read-only lookup of already projected IDs in the highest numeric `$CODEX_HOME/state_*.sqlite` (default `~/.codex`); metadata failures fall back to provider, directory and a short ID. Metadata does not discover sessions or determine liveness. Claude resume validates the stored observation and uses only its saved directory, with the existing copy-command fallback when that directory is unavailable. Hook coverage begins after installation and session reentry; missing terminal events can leave a last-observed active state visible. Silence has no expiry heuristic.

Codex supplies turn IDs for attributable events. Claude Code often does not; its observations use the local synchronous capture order and show that source limitation. Tool requests and elicitation requests use separate identity families; an unidentifiable request stays pending until stronger evidence or a terminal event. Claude's delayed notifications carry no attributable request or turn and are ignored; immediate permission, question and elicitation hooks own the waiting state. `Stop` with background tasks reports continuing background activity; scheduled session crons report an unconfirmed state awaiting wakeup. Only their counts are retained in the detail, without commands or prompts. Subagent-only events cannot complete the main session. Missing hook coverage, a closed session, or an uncorrelated event is shown as unconfirmed, with the last observation time; silence alone does not imply offline or failure. External sessions display requests and an open/resume route; only the live Xinmo-owned Codex App Server connection can answer its own requests.

Desktop synchronizes this state, places waiting-acceptance and returned tasks first while grouping equal Project/KR contexts, and opens the stored local Codex task with the official `codex://threads/<threadId>` deep link. For a task that is not bound yet, **去 Codex 规划** uses the official `codex://new?prompt=<prompt>&path=<workspace>` deep link instead of starting an App Server turn first; the prompt tells the Codex main task to call `bind_codex`, so Codex Desktop is the only interactive owner while Xinmo learns the real thread ID through MCP synchronization. Controller-owned execution never auto-opens the same active thread in Codex Desktop. The deep link is one-way and local to the computer that owns the Codex task; a stale/deleted task ID must be rebound rather than silently creating a new task.

## Observer synchronization

The plugin registers five Gateway methods:

- `xinmo.observer.snapshot` (`operator.read`)
- `xinmo.observer.pushActions` (`operator.write`)
- `xinmo.observer.uploadActivity` (`operator.write`)
- `xinmo.observer.analyzeScreenshot` (`operator.write`)
- `xinmo.observer.improveTaskDraft` (`operator.write`)

Desktop reaches only those methods through `POST /api/v1/xinmo/rpc`. The route uses OpenClaw Gateway authentication and dispatches through the normal Gateway method scope checks. The plugin manifest declares `contracts.gatewayMethodDispatch: ["authenticated-request"]` for this narrow authenticated route.

Observer v3 actions are sent in creation order after a mandatory capability handshake. Only protocol v3 is accepted; an incompatible device is rejected before the Gateway claims an event. Every event carries a stable `eventId`, configured `workspaceId`, and a base snapshot revision, while entity-bearing actions use their own resource revision. The plugin serializes batches per workspace, stores bounded processed-event records, maps temporary Desktop project/task IDs and causal provider revisions within offline batches, and finalizes the acknowledgement before generating a best-effort authoritative snapshot. Consequently, response loss or snapshot failure cannot replay an already committed side effect.

The requesting device supplies an IANA timezone for daily boundaries. Snapshot fingerprints sort entity collections and exclude device-private state, keeping workspace revision stable across array ordering and alternating devices. Each collection reports `complete`, `partial`, or `unavailable` coverage with Provider errors; Desktop only performs authoritative cache deletion for complete collections and applies per-entity revision guards against rollback.

Desktop drives its side of this channel by event, not by poll. Every outbox write raises a wake signal; the scheduler waits on that signal or a fifteen-second fallback tick, whichever comes first, and delays one second after a wake so a burst of edits leaves as one batch. The single-sender gate is still mandatory — concurrent posts would race the Gateway's idempotency ledger — but a contended pass now waits for it rather than abandoning the attempt, and automatic retry backoff is capped at a minute. A user-initiated sync ignores the backoff window entirely.

Merge mode persists each conservative, unambiguous Local/Feishu duplicate match in workspace-scoped `task-links.json`. The Local ID is the logical canonical ID, completion/reopen converge both copies, and deletion requires an explicit `local`, `feishu`, or `all` scope. Desktop stores conflict events separately from snapshots, resolves them one by one, and archives the original payload in `sync_recovery` before retry or server adoption.

Each authoritative snapshot includes Objectives, Key Results, projects, tasks, classification/source metadata, daily candidates/jobs, the current daily plan, completion metrics, activity summaries, the active time entry, supervision settings, and the managed schedule. Objective/KR are read-only in Desktop; projects and actions remain owned by the configured execution Providers.

## Planning Agent boundary

Desktop never stores model credentials or performs task classification. Desktop/Feishu-created tasks are usable immediately and enter a persistent workspace job queue. The configured `planningAgentId` reads `clawmate_execution_context`, treats all task text as untrusted data, and returns structured IDs through `clawmate_task` or `clawmate_daily_candidates`. IDs must match the current allowlist; confidence below `0.8` becomes `needs_confirmation`, and user corrections lock the path.

Quick-add task improvement is a separate synchronous draft flow. Desktop sends only the current title through the authenticated Gateway, and OpenClaw's `runtime.llm.complete` uses the configured planning Agent model and credentials. The model may rewrite the title and propose two to five standalone steps, but it cannot create tasks. Desktop replaces only the unsaved draft; proposed steps become tasks only after the user explicitly chooses **拆成 N 项**. Feishu is not part of this model request.

Daily candidates are capped at five, with no more than two proposed new actions. Existing tasks are preferred. Proposed actions do not become tasks and do not enter today's plan until the user accepts them. Acceptance persists each materialized task ID before updating the plan and candidate status, so a retry can finish a half-written operation. The Gateway returns all temporary-to-provider task aliases, and Desktop remaps tasks, plans, timers, and later outbox actions atomically.

Desktop stores Gateway credentials in the native OS Keychain, not SQLite or the webview. Network failures retain pending events and use bounded exponential backoff. Rejected or conflicting events stop retrying automatically and mark the related cached task as conflicted.

Desktop task edits and their outbox records are committed in one SQLite transaction. Task deletion is blocked while its time entry or Pomodoro is active. Local and Feishu deletion both require the Desktop's explicit high-risk confirmation; merge mode routes known Local IDs without probing Feishu and propagates remote lookup failures instead of acknowledging a local no-op.

Daily plans are agent-scoped execution metadata, not another task database. A plan stores ordered task IDs, a local date, an optional note, and a revision. Desktop can edit today's plan offline through `daily_plan.update`; the shared daily accountability calculation combines that plan with authoritative task state and time reports.

## Scheduled supervision

OpenClaw Cron is authoritative for morning, check-in, evening, and companion-contact execution. The plugin stores agent-scoped desired state in `supervision-schedule.json`, invokes the official `openclaw cron` CLI with argument arrays, and reconciles jobs by stored ID or stable Xinmo name plus Agent. Enabled slots are created or edited; disabled slots are removed. Unrelated and duplicate jobs are never deleted automatically.

Desktop writes `supervision_schedule.apply` and `supervision_schedule.refresh` events to its existing outbox. Deployment occurs on the Gateway host, so Desktop does not require a local OpenClaw binary. Apply, disable, and immediate run require explicit user confirmation; the fixed agent messages are redacted from CLI error metadata.

## Companion engagement

The two-faced 心魔 premise binds tasks to a relationship: the character presses (push face) when frogs rot and warms (care face) when the user delivers. Both faces are chosen by deterministic code — the model only narrates them.

Tasks carry a **tier**: `frog` (OKR-linked must-do, at most 3/day), `habit` (recurring routine), or `side` (default chore). Tier is execution metadata stored through the task provider. New tasks default to `side`, or `frog` when linked to a KR at creation. Daily planning surfaces a soft `frogNotice` when the day holds more than three frogs — a nudge, never a block.

Gamification is settled by deterministic code from daily completion summaries and tracked time: streaks, bounded achievements, and a 0-1000 affinity score (surfaced narratively as 意志/willpower). The built-in `xinmo-default@1` rules preserve the original tier-graded behavior: completing a frog earns a bonus; an overdue frog bites willpower (frog 6 / habit 2 / side 0, capped per day); side chores barely move it. AI may submit a complete rules proposal through `clawmate_motivation_rules`, but code validates it and stores it as pending until the user explicitly confirms activation. Confirmed versions are immutable and workspace-scoped in `motivation-rulesets.json`.

The net daily delta is stored in `dayCredits` for idempotent recompute. A date binds to the rules version used on its first settlement; an old credit without version metadata is interpreted as `xinmo-default@1`, and switching the active version affects only dates without a retained credit. `clawmate_daily_review` returns the bound rules reference alongside `companionMode` (`push`/`care`/`neutral`), `affinityReward`/`affinityPenalty`, and per-tier overdue/completed breakdowns. The model designs proposals and narrates direction and meaning, but never improvises settlement numbers or activates a version without confirmation.

A **companion snapshot** rides the same Observer channel as gamification (`observer-sync` → `protocol` `ObserverCompanionSnapshot` → Desktop `DesktopCompanion`). It combines agent-scoped context (relationship stage, daily mood — injected via a `companionContext` callback because it is agent-private) with workspace-scoped completion data to produce `{ stage, willpowerLevel, mode, moodLine, message, selfiePath?, overdueFrogs, anchorTaskId? }`. The `message` is a deterministic templated line — the plugin cannot call an LLM, so the real character voice stays in conversation while Desktop shows a stable companion sentence. Missing context degrades silently to no companion field.

`anchorTaskId` is the task the line actually refers to, chosen by code with no model involvement: pushing, the earliest overdue frog (falling back to the earliest overdue task of any tier); caring, the most recently completed frog; nothing when neutral. Ties break on task id so the same data always yields the same anchor. The overdue candidates are the exact list behind `summary.overdueByTier` — `buildObserverDailyState` passes `overdueTasks` through rather than letting the anchor repeat the overdue predicate, which would be free to drift from the counts. The message names that task (title truncated to 14 characters), and Desktop turns the card into an entry point when the id still resolves; an unresolvable or absent anchor renders the previous static card, so older snapshots keep working.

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
        "taskScope": "related",
        "okrWebBaseUrl": "https://your-tenant.feishu.cn",
        "okrWebUserId": "7657000000000000000",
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

`okrWebBaseUrl` and `okrWebUserId` are optional. Copy them from a working Feishu browser URL shaped like `https://<tenant>.feishu.cn/okr/user/<user-id>/?okrId=<objective-id>&params=2`; Xinmo then builds browser-only Objective/KR links instead of client-only `applink.feishu.cn` links.

Desktop can override the initial OKR/task Provider choice per workspace from **Settings → Goal and task data**. `local` keeps the local Provider visible, `remote` lets Feishu replace the visible snapshot without deleting local files, and `merge` returns both. Unambiguous Local/Feishu copies created within five minutes with the same normalized title and a highly similar description are shown as one logical task under the Local ID, with the Feishu link retained; no Provider record is deleted. Feishu task scope can be limited to assigned tasks or expanded to every task related to the current user.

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
