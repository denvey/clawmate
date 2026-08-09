# Command: all-tests

- argv: "npm" "test"
- cwd: .
- started_at: 2026-08-04T07:09:10.396Z
- ended_at: 2026-08-04T07:09:19.695Z
- duration_ms: 9299
- exit_code: 0
- timed_out: false
- output_overflow: false

## stdout


> @clawmate/clawmate@0.3.3 test
> node --import tsx --test packages/clawmate-companion/src/*.test.ts packages/clawmate-companion/src/core/*.test.ts packages/clawmate-companion/src/core/productivity/*.test.ts && npm test --workspace @xinmo/desktop

✔ inQuietHours handles overnight spans (0.875791ms)
✔ normalizePresenceConfig applies defaults and validates window (0.466458ms)
✔ gate denies during focus, quiet hours, cap, and gap (492.621083ms)
✔ gate denies inside quiet hours without consuming quota (1.239208ms)
✔ drawRandomCron stays inside the window and re-roll is once per day (12.99775ms)
✔ records the exact proactive messages for the desktop pet (13.406792ms)
✔ dailyMood is deterministic and prioritizes holiday over weather (0.582417ms)
✔ relationship settles enum deltas with diminishing returns and daily caps (484.358416ms)
✔ relationship rejects out-of-enum values and unknown dimensions (1.363958ms)
✔ personality factors scale increases but never amplify decreases (27.269291ms)
✔ revealed facts keep settings immutable and experiences revisable (28.350458ms)
✔ context summary exposes stage and facts without raw numbers to the user (3.412959ms)
✔ companion test authorization is shared across runtimes, agent-scoped, and consumed exactly once (491.566583ms)
✔ companion test authorization expires and can be explicitly revoked (26.770333ms)
✔ companion test prompt requires the private test gate and message recording (0.535041ms)
✔ companion test message ids are stable per session and do not expose the session key (0.266ms)
✔ Feishu task provider maps Xinmo metadata without leaking Feishu fields (2.414542ms)
✔ Feishu metadata preserves cancelled and audited acceptance mappings (0.495083ms)
✔ Feishu task transitions serialize the full read-check-write sequence (92.980708ms)
✔ Feishu acceptance retries a partial complete without duplicating its audit (18.745ms)
✔ ordinary Feishu completion resumes its staged native transition (9.392417ms)
✔ staged Feishu completion cannot cross a later native task edit (4.8035ms)
✔ Feishu reopen resumes its staged native transition (1.519542ms)
✔ Feishu completion reconciles a committed patch whose response was lost (0.337208ms)
✔ Feishu completion treats a failed final read as a retryable partial transition (0.886542ms)
✔ Feishu completion rejects a successful native response until the target is visible (0.551667ms)
✔ Feishu Pomodoro events stay idempotent when the patch commits but its response is lost (0.812292ms)
✔ MCP acceptance retries a Feishu partial transition with the reviewed revision (182.353833ms)
✔ task get reports the provider selected by a lazy policy load (20.9805ms)
✔ Feishu task provider can list tasks related to the current user (0.401166ms)
✔ Feishu task provider clears optional task fields explicitly (0.614084ms)
✔ Feishu task provider permanently deletes only after explicit confirmation (0.693833ms)
✔ merge-mode delete propagates a remote lookup failure instead of acknowledging a local no-op (1.723583ms)
✔ merge-mode exact reads and writes propagate remote lookup failures (3.552625ms)
✔ merge-mode Provider outage returns Local data with partial read coverage (13.254375ms)
✔ merge mode collapses one unambiguous local and Feishu logical duplicate (18.326875ms)
✔ merge mode persists logical links and keeps merging after task text changes (20.452334ms)
✔ linked Local and Feishu tasks complete and reopen on both providers (18.675333ms)
✔ linked task deletion requires scope and can preserve either provider copy (12.695792ms)
✔ merge mode keeps same-title tasks separate when duplicate evidence is weak (12.026167ms)
✔ merge-mode delete routes local task ids without probing Feishu (6.19325ms)
✔ merge mode returns the same manual acceptance state as its local owner (12.361917ms)
✔ Feishu OKR provider resolves the current cycle and latest KR progress (1.311875ms)
✔ Toggl time provider preserves task linkage in an internal tag (0.339667ms)
✔ runtime selects replaceable Feishu and Toggl providers from config (0.21125ms)
✔ classification worker creates a silent one-minute planning-agent job (0.875333ms)
✔ classification worker reconciles an existing workspace job (0.4965ms)
✔ classification worker rejects workspace switches encoded as identifiers (0.383208ms)
✔ CLI failures redact message payloads from errors and metadata (53.287917ms)
✔ invalid CLI JSON redacts message payloads from captured output (45.678125ms)
✔ Codex MCP negotiates Streamable HTTP initialization and exposes only workflow tools (2.787666ms)
✔ overdue frogs drive push mode with a frog-specific message (0.875666ms)
✔ completing frogs at high completion drives care mode (0.20925ms)
✔ no overdue and low progress stays neutral (0.172083ms)
✔ empty plan nudges toward picking three frogs (0.121166ms)
✔ carries real proactive messages alongside the deterministic status line (0.607125ms)
✔ push anchors on the earliest overdue frog and names it (0.339959ms)
✔ push prefers a frog over an earlier overdue side task (0.18975ms)
✔ push falls back to the earliest overdue task when no frog is overdue (0.154917ms)
✔ care anchors on the most recently completed frog (0.3615ms)
✔ neutral anchors on nothing (0.186958ms)
✔ a missing task list degrades to the unanchored message (0.130958ms)
✔ a long title is truncated so it cannot break the card (0.15675ms)
✔ gamification credits streaks across consecutive days and unlocks achievements (435.042625ms)
✔ gamification recomputes the same date idempotently (32.185083ms)
✔ gamification resets streak after a gap and unlocks comeback (10.909958ms)
✔ gamification ignores low-completion days for streaks but still counts totals (3.098041ms)
✔ completing frogs earns more affinity than side tasks alone (4.8795ms)
✔ overdue frogs bite affinity while overdue side tasks do not (7.211125ms)
✔ penalty is idempotent on recompute and bounded by the daily cap (6.29825ms)
✔ daily outcomes bind the first ruleset version used for that date (19.035ms)
✔ legacy day credits without ruleset references stay on the default rules (11.069542ms)
✔ motivation rules tool completes proposal, confirmation, settlement and rollback journey (127.250833ms)
✔ default motivation rules preserve the existing Xinmo formula (1.235667ms)
✔ motivation rule parsing rejects unknown fields, invalid levels and out-of-range values (2.40625ms)
✔ ruleset proposals stay pending until explicit activation and versions are immutable (149.973167ms)
✔ concurrent proposals reserve distinct versions for the same ruleset (13.059958ms)
✔ observer sync applies ordered actions, deduplicates events, and reports conflicts (176.784625ms)
✔ candidate acceptance remaps multiple materialized tasks in fresh and duplicate batches (33.457ms)
✔ candidate acceptance resumes after the plan commits before candidate status (13.684ms)
✔ observer activity upload is append-only and idempotent (13.17475ms)
✔ observer accepts stale task creates and adds Today captures to the requested plan (17.936291ms)
✔ observer accepts a stale timer stop so an old timer cannot reappear (20.037333ms)
✔ observer accepts stale task deletes while preserving resource revision checks (14.420042ms)
✔ observer records stale offline manual acceptance with the human event time (14.914166ms)
✔ observer records a completed Pomodoro without advancing workflow state (7.645584ms)
✔ observer serializes the same event across service instances (16.182416ms)
✔ observer accumulates distinct Pomodoros from the same task revision (12.157625ms)
✔ a commutative Pomodoro event cannot authorize a stale task overwrite (13.378208ms)
✔ duplicate batch events restore a persisted provider revision alias after a transient failure (7.981292ms)
✔ observer lets a valid task revision survive an unrelated workspace update (11.115458ms)
✔ observer accepts stale timer starts and preserves offline timestamps (5.969833ms)
✔ observer snapshots normalize legacy tasks without priority (2.5065ms)
✔ observer resolves temporary desktop task ids within an offline batch (10.640416ms)
✔ observer task creates stay idempotent when conflict recovery uses a new event ID (8.630041ms)
✔ observer snapshots include authoritative objectives and key results (2.94775ms)
✔ observer updates data-source settings and manages local goals (15.319167ms)
✔ observer updates task details, clears optional fields, and deletes idempotently (11.577459ms)
✔ observer snapshots expose the daily plan, completion score, and activity timeline (15.359458ms)
✔ observer deploys a confirmed supervision schedule on the Gateway host (8.123667ms)
✔ observer v3 exposes workspace projects and rejects legacy clients (2.820791ms)
✔ observer keeps workspace revision stable across provider ordering and devices (5.258958ms)
✔ observer reports partial Provider coverage without dropping the available task snapshot (2.368584ms)
✔ observer finalizes an applied action even when the post-action snapshot fails (5.234958ms)
✔ observer rejects malformed actions before claiming their event id (6.187125ms)
✔ observer resolves temporary project ids before creating offline tasks (7.944208ms)
✔ observer accepts a one-minute screenshot supervision interval (3.857833ms)
✔ observer snapshot carries a companion field when context is provided (2.88525ms)
✔ observer snapshot omits companion when no context is provided (1.310708ms)
✔ local task provider isolates agents and enforces revisions (46.131625ms)
✔ local task provider defaults missing legacy completed pomodoros to zero (14.498375ms)
✔ local time provider stops the previous entry and reports duration (30.944ms)
✔ recommendations favor high-impact urgent key-result work (25.663708ms)
✔ productivity tools expose a complete local task and recommendation flow (34.730708ms)
✔ Codex-linked tasks require an explicit ready, execution and human acceptance flow (35.7055ms)
✔ manual acceptance safely records active and legacy workflow states (31.847ms)
✔ manual acceptance removes the task from unfinished statistics (5.641791ms)
✔ accept and request changes cannot both overwrite the same task revision (4.551584ms)
✔ concurrent generic updates cannot both overwrite a classification decision (3.7255ms)
✔ provider enforces a locked classification path unless the server marks a human correction (6.138167ms)
✔ task create retries attach the same idempotent task to Today (3.369375ms)
✔ productivity config defaults to enabled local providers and supports overrides (0.500458ms)
✔ memory only stores confirmed facts and mood summaries stay descriptive (9.893333ms)
✔ agents share execution workspaces while private memory remains isolated (4.406167ms)
✔ merge mode keeps local goal writes available when Feishu is unavailable (5.592625ms)
✔ projects, classification and daily candidates validate real execution context (8.621833ms)
✔ task tier defaults from KR link and daily plan warns beyond three frogs (19.477166ms)
✔ daily review breaks completed and overdue tasks down by tier (3.115ms)
✔ OpenClaw screenshot analysis returns bounded structured output and deletes the temporary image (8.370334ms)
✔ screenshot task text is clearly marked as untrusted data (5.288792ms)
✔ screenshot analysis rejects bytes that do not match the declared MIME type (0.811625ms)
✔ workspace store returns the legacy collection after migrating it (14.464625ms)
✔ stores serialize writes across instances targeting the same file (45.132042ms)
✔ stores serialize writes across Node processes (319.377708ms)
✔ supervision schedule deploys, reconciles, updates, removes, and runs OpenClaw cron jobs (43.4735ms)
✔ supervision schedule rejects invalid cron, timezone, and stale revisions before deployment (9.032416ms)
✔ companion slot deploys on demand and setSlotCron rewrites the managed job (22.440625ms)
✔ task draft improvement uses the planning Agent model and returns bounded suggestions (1.121709ms)
✔ task draft text is treated as untrusted and invalid model output is rejected (0.348708ms)
✔ sticker search downloads one candidate to local storage (21.888958ms)
✔ sticker search degrades on empty results, oversize images, and provider failures (1.111375ms)
✔ resolveHoliday matches lunar table dates and lookahead (1.546417ms)
✔ fetchWeather parses wttr payload and caches results (17.330041ms)
✔ fetchWeather degrades silently on provider failure (0.244292ms)
✔ resolveWorldState skips weather unless enabled with a location (0.303625ms)
✔ buildWorldContextLine renders a single compact line (0.185416ms)
✔ installer preserves credentials for a distinct remote Gateway (0.646667ms)
✔ installer aligns self-connection credentials only for local Gateway URLs (0.119791ms)
✔ installer copies the Xinmo workflow skill into a Codex user skill root (1.806166ms)
✔ plugin registers Xinmo productivity, memory, and daily review tools (16.886084ms)
✔ presence gate allows contact when enabled and outside quiet hours (9.938791ms)
ℹ tests 151
ℹ suites 0
ℹ pass 151
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 1428.117083

> @xinmo/desktop@0.1.24 test
> vitest run


 RUN  v3.2.7 /Users/denvey/Workspace/Coding/Personal/clawmate/apps/xinmo-desktop

 ✓ src/lib/sync-status.test.ts (6 tests) 3ms
 ✓ src/lib/focus-intent.test.ts (14 tests) 3ms
 ✓ src/lib/home-state.test.ts (4 tests) 3ms
 ✓ src/components/PetVideo.test.ts (1 test) 4ms
 ✓ src/lib/backend.test.ts (10 tests) 25ms
 ✓ src/components/PetSprite.test.tsx (12 tests) 128ms
 ✓ src/components/PetNotificationSprite.test.tsx (8 tests) 125ms
 ✓ src/components/CompanionCard.test.tsx (3 tests) 131ms
 ✓ src/components/FocusCard.test.tsx (7 tests) 139ms
 ✓ src/components/PetWindow.test.tsx (21 tests) 129ms
 ✓ src/components/DailyPlanEditor.test.tsx (2 tests) 222ms
 ✓ src/App.test.tsx (46 tests) 1732ms

 Test Files  12 passed (12)
      Tests  134 passed (134)
   Start at  15:09:12
   Duration  6.93s (transform 1.07s, setup 0ms, collect 8.90s, tests 2.64s, environment 12.16s, prepare 1.20s)



## stderr

(empty)
