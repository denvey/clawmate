# Xinmo Desktop Design

## Design Goals

1. Keep the resident footprint small and use native operating-system services.
2. Make the most frequent actions available in one click.
3. Preserve user control over supervision, screenshots, and synchronization.
4. Work offline without turning the cache into a second source of truth.
5. Keep macOS first while retaining a Tauri path to Windows and Linux.

## Alternatives

- Flutter: rejected for the first version because Tauri reuses the TypeScript domain/UI stack and has a smaller resident shell for this menu-bar workflow.
- Electron: rejected because the resident memory footprint is unnecessarily high for a timer and task client.
- A prompt-only OpenClaw skill: rejected because it cannot own system tray state, global cancellation, SQLite, or screenshots.
- Silent screenshots: rejected because supervision must be visible and cancellable.

## Key Decisions

- Rust owns SQLite, Pomodoro state, tray title, outbox, and system capture.
- React renders a compact 440 x 760 work surface with Today, Goals, Records, and progressively disclosed Settings views.
- Destructive and session-switch confirmations use an accessible in-app `alertdialog`; WebView-native `window.confirm` is not used because some Tauri/WebKit environments silently cancel it without presenting visible UI.
- Today renders only confirmed daily tasks, a multi-select AI candidate set, and quick capture that never silently edits today's plan. Goals expands Objective → KR → Project → Task, with independent actions when no project is needed.
- SQLite caches projects, classification metadata/jobs and daily candidates. It remains an optimistic offline cache; OpenClaw Providers remain authoritative.
- Observer v2 sends the configured workspace ID and accepts authoritative workspace/project/candidate snapshots. Desktop cannot choose an arbitrary workspace.
- The tray title shows `MM:SS` only while a Pomodoro is running.
- A focus session is the user-facing unit. Starting it atomically starts a Pomodoro and a compatible `time.start` segment; pausing stops the segment and resuming opens another one.
- Focus sessions are persisted in SQLite and aggregate multiple time-entry segments without changing the Gateway `time.start/time.stop` event contract.
- Session/runtime/segment transitions commit in one SQLite transaction, and partial unique indexes enforce at most one active focus session and one active time segment.
- Gateway snapshot refreshes preserve a locally running focus segment instead of replacing it with an unrelated remote active entry.
- Provider-supplied Feishu URLs are cached alongside tasks, Objectives, and key results. Whole-row clicks remain internal navigation; a separate labeled external-link action is always visible for Feishu entities. It opens the exact verified URL when available and otherwise opens the allowlisted Feishu Task or OKR home with explicit fallback feedback, rather than fabricating an item URL from provider IDs.
- Screenshot capture requires a running focus session, its active time segment, and an enabled supervision setting. Paused and break time never advances the supervision interval.
- A separate transparent window displays the five-second notice; the global `Escape` shortcut is registered only while that notice is active. Native positioning uses the monitor and toast's actual physical pixel sizes, including the display scale factor, so Retina windows remain fully on-screen. The native dashboard snapshot also exposes the real remaining countdown and a zero-second analyzing phase, allowing Today to mirror progress even when the floating notice is missed.
- CoreGraphics preflights Screen Recording permission before any countdown or `screencapture` process starts. Both background supervision and the Test action request permission once when needed, then preflight again rather than trusting a stale request return value; denied permissions therefore cannot enter a repeated countdown loop. Stale or denied permissions produce a persistent in-app status and a rate-limited macOS notification instead of being discarded by the scheduler. A secondary Permission Settings action explains how to remove and re-add a stale local-development identity.
- The supervision scheduler polls every five seconds, keeping one-minute intervals within a small and predictable delay without continuously capturing or querying remote services. Capture state remains active until local/OpenClaw analysis completes, preventing another scheduler pass from launching duplicate screenshots while the previous result is still in flight.
- Temporary screenshot directories use `0700`, images use `0600`, and startup removes stale capture files.
- The Gateway token stays in the native OS Keychain. The full value is never returned to React. OpenClaw screenshot analysis reuses the same authenticated connection, so Desktop has no separate image endpoint or model credential.
- Rendering Settings and vision connection state uses saved token metadata only and never opens Keychain. Every real credential read—automatic sync and screenshot analysis alike—runs on a blocking worker with an eight-second timeout; a stale local-signature authorization therefore cannot occupy the shared async worker or freeze capture state, and screenshot analysis produces an explicit app-only fallback.
- Gateway sync uses authenticated RPC, ordered outbox batches, `eventId` idempotency, revision conflicts, snapshot replacement, and bounded exponential retry.
- Provider task-ID acknowledgements atomically remap every local reference, including focus sessions, segments, plans, summaries, activity records, queued events, and persisted Pomodoro state. Snapshot refresh also repairs an already-orphaned active session when exactly one authoritative task has the same title; ambiguous matches remain explicit instead of guessing.
- App-only activity classification is the default. OpenClaw AI analysis requires an enabled Gateway connection and a separate upload-consent toggle.
- The Gateway method validates Agent/workspace access, decoded size, MIME type and file signature. Screenshot and task text are untrusted model data, and only a bounded structured result is accepted.
- Desktop keeps small PNG captures unchanged. When a Retina capture exceeds 5MB, it decodes the PNG in memory, limits the longest edge to 1920px, and tries bounded JPEG quality levels before upload. No derived image is written to disk, and the Gateway's existing 6MB MIME/signature validation remains authoritative.
- System screenshot and compression work execute on blocking workers. A nested supervision task is monitored with a 45-second deadline; panics, join failures, and timeouts clear the active capture state, remove temporary files, and surface a recoverable error instead of leaving Today permanently in “Analyzing.”
- Raw screenshots are deleted after analysis on success, OpenClaw failure, and local fallback paths. The Gateway owns a separate mode-`0600` temporary file and removes its temporary directory in `finally`.
- Explicit `misaligned` analysis results emit a non-blocking in-app warning and a macOS notification. Alert cooldown is tracked in active-focus seconds per session, so pauses do not consume the 30-minute cooldown and a new session can alert independently.
- Records includes sessions that either start or end on the current local day, so a late-night focus session and its retained supervision summaries do not disappear after midnight.

## Known Limitations

- Windows capture is not implemented; Linux Wayland support is intentionally deferred.
- Notification permission onboarding still needs a native integration pass.
- Local ad-hoc development signatures change when the executable changes. Replacing a development build can therefore require refreshing the Screen Recording toggle and restarting Xinmo once; Developer ID-signed releases retain a stable code identity.
- OpenClaw AI analysis requires an image-capable model in OpenClaw's media-understanding configuration. When unavailable, Desktop records an explicit app-only fallback rather than claiming visual understanding.
- Feishu's Objective and key-result responses do not currently expose verified per-entity URLs, so those actions open the Feishu OKR home rather than the exact item.

## Threat Model

Protected assets are Gateway credentials, task/activity data, and temporary screenshot pixels.

- A compromised webview must not be able to read complete credentials: tokens remain in native Keychain entries. Gateway settings return only a boolean and a fixed four-character prefix/suffix preview; this deliberately permits credential identification without exposing enough material to authenticate.
- A screenshot must not leave Desktop silently: OpenClaw analysis requires a selected OpenClaw mode, an explicit upload toggle, an enabled authenticated Gateway connection, and server-side Agent/workspace authorization.
- External navigation accepts HTTPS URLs only from Feishu/Lark host allowlists; cached provider URLs cannot open local files, custom schemes, or unrelated domains.
- Replayed or duplicated offline writes must not repeat side effects: outbox events use stable IDs, server-side deduplication, ordered batches, and action-specific reconciliation.
- Task text from Desktop or Feishu is untrusted model input. Desktop never embeds it into system instructions, and the Gateway validates every Objective/KR/Project/Task ID before applying structured AI results.
- Concurrent remote edits must not be overwritten silently: base revisions and entity revisions produce visible conflict states.
- Interrupted capture must not leave durable raw images: cache permissions are restrictive, every handled path deletes the image, and startup removes stale capture directories.
- A stale standalone time entry from an older Desktop version must never silently activate screenshots. It is surfaced as a legacy record that can be ended or converted into a focus session.
- If a stale standalone timer coexists with a paused focus session, resuming atomically saves the standalone timer before opening the new focus segment. The UI explains this recovery before the action instead of surfacing a time-entry invariant error.
- A stale standalone timer for the same task as a paused focus is a duplicate, not a conflict. Dashboard self-healing stops that timer without adding its overlapping duration to the focus session, emits a short recovery notice, and suppresses the banner. Only a different-task timer requires an explicit choice.

The OpenClaw Gateway is the trusted service boundary. Possession of the Gateway bearer credential still grants broad operator authority in OpenClaw; Xinmo narrows its own HTTP route but cannot reduce the authority of a leaked Gateway secret. Native crash recovery can only delete stale images at the next launch, so a hard process or machine failure leaves a short accepted local-disk exposure window.

## Change History

### 2026-07-16 - Compact transient action feedback

Changed routine success and error feedback from an in-flow card-like notice to a compact top-center banner. Success feedback now dismisses automatically after 3.6 seconds, errors remain visible for 8 seconds, and both can be dismissed manually. Quick task capture describes target-path classification as queued background work instead of an indefinitely running foreground action.

### 2026-07-10 - Initial Tauri 2 desktop client

Added the React work surface, native tray/Pomodoro design, SQLite schema and outbox, time controls, supervision scheduler, capture notice, cancellation flow, app icon, CSP, and CI `cargo check` job.

### 2026-07-10 - Gateway sync and replaceable vision

Added authenticated Xinmo RPC synchronization, revision conflict handling, OS Keychain credentials, retry/backoff, Objective/KR/task-link snapshot caching, transactional task editing/deletion, daily accountability and activity timeline caching, app-only and remote Vision Providers, and explicit screenshot-upload consent.

### 2026-07-10 - Native macOS verification

Added the missing Tauri `macos-private-api` feature, generated the locked Rust dependency graph, passed `cargo check` and `cargo build`, and smoke-tested the native binary through SQLite and application initialization.

### 2026-07-11 - Clean native build verification

Repeated `cargo check` and `cargo build` from a clean target directory, verified the resulting macOS binary signature, launched the native process, and confirmed initialization of the persistent SQLite schema. Rust `target/` directories are ignored so generated binaries and incremental caches cannot enter source control.

### 2026-07-11 - Desktop delivery pipeline

Extended macOS CI to enforce Rust formatting, native tests, and a debug build. Added a tag/manual Desktop Release workflow that creates and uploads the Tauri application and DMG, with optional Apple signing and notarization credentials supplied only through repository secrets.

### 2026-07-11 - Apple-native daily workspace

Reworked the main window around an Apple-native dark productivity layout: compact date and sync header, segmented daily completion, dominant focus timer, divider-based next-task list, actionable Xinmo recommendation, explicit supervision status, and a dedicated Records tab for time and activity history. Added height-aware compact spacing so the minimum 400x620 window exposes the next-task entry without horizontal overflow or navigation overlap.

### 2026-07-11 - Verifiable Gateway credentials and actionable sync errors

Changed the Gateway password field to read the submitted DOM value directly so WebKit password paste/autofill cannot leave React state empty at save time. Added a native-only masked token preview (four-character prefix and suffix), kept the complete token in Keychain, and mapped HTTP 401/403/404 responses to specific recovery guidance instead of attempting to deserialize every error body as the Xinmo RPC envelope.

### 2026-07-11 - Persistent macOS Keychain backend

Enabled `keyring`'s `apple-native` feature explicitly. Without that feature, keyring 3 falls back to its in-memory mock store on macOS, causing saved Gateway tokens to disappear after restart and subsequent sync requests to omit Authorization.

Added a local-only `--import-gateway-token-stdin <device-id>` bootstrap path. It reads the complete token only from stdin and writes it through the installed application binary, so macOS Keychain grants the same executable access without exposing the credential in process arguments.

Gateway RPC uses a direct `reqwest` client with automatic system proxies disabled. The configured Gateway URL is an explicit trust boundary, and routing NAS or public Gateway traffic through an unrelated localhost proxy can otherwise make a healthy endpoint appear unreachable.

The macOS bundle declares `NSLocalNetworkUsageDescription` because direct LAN Gateway connections are subject to macOS Local Network privacy controls. Connection failures point users to that permission instead of exposing low-level socket diagnostics.

### 2026-07-12 - Intentional credential access and actionable rows

Stopped Settings from reading Keychain secrets merely to render saved-token state. Native save operations persist only a boolean and masked preview in SQLite, while actual sync and remote analysis remain the only credential-read paths. Converted task disclosure, recommendation adoption, and supervision rows from decorative chevrons into accessible buttons with visible hover, focus, pressed, and success states.

### 2026-07-12 - Unified focus execution workflow

Replaced the separate Pomodoro and manual time controls with a persistent focus session that owns compatible time segments and supervision state. Task bodies now open details while dedicated trailing controls start or pause focus. Records aggregate sessions, segments, and activity summaries; Goals reuse the same task interaction; Settings uses three single-open groups and hides advanced OpenClaw terminology from the primary workflow. Supervision now measures active focus time, cancels on pause or task switch, and includes a real self-deleting permission test.

### 2026-07-13 - Discoverable Feishu navigation fallbacks

Made the labeled Feishu action visible for every Feishu task, Objective, and key result. Verified provider URLs still open the exact entity; missing URLs now produce explicit feedback and open the allowlisted Feishu Task or OKR home. This keeps internal row navigation intact while avoiding unsupported Objective/KR URL synthesis.

### 2026-07-13 - Reliable capture permission and toast placement

Replaced the hard-coded capture-toast offset with physical monitor/window bounds so Retina scaling cannot place half the notice outside the screen. Added CoreGraphics permission preflight while keeping a single always-visible Test action; capture countdowns now begin only when the currently running app identity is authorized. Local bundles receive a complete ad-hoc signature during Tauri packaging rather than being re-signed after installation.

### 2026-07-13 - Real-time task-deviation reminders

Connected explicit `misaligned` screenshot analysis results to a non-blocking macOS notification and an accessible in-app warning with return and dismiss actions. Added a per-focus-session 30-minute active-time cooldown so repeated captures remain recorded without repeatedly interrupting the user.

### 2026-07-13 - Actionable legacy-timer recovery

Changed paused-focus recovery so an incompatible standalone timer is saved atomically before focus resumes. Replaced the technical active-time-entry error with explicit “save and continue” and “end timer” actions across Today and Records.

### 2026-07-13 - Personal goal execution management v3

Added the Objective → KR → optional Project → Task hierarchy, workspace-aware Observer v2 sync, project and candidate SQLite caches, persistent classification status, AI candidate multi-select, quick capture without implicit daily-plan changes, and manual path locking. Objective/KR remain read-only and Agent-private data remains outside the shared execution workspace.

### 2026-07-13 - Focus-safe provider task ID remapping

Consumed Observer task aliases on Desktop and remapped all cached task references in one SQLite transaction before applying the authoritative snapshot. Added snapshot and resume-time recovery for previously orphaned paused focus sessions, preventing a synchronized Feishu task from appearing to disappear mid-session.

### 2026-07-13 - Reliable in-app confirmations

Replaced every `window.confirm` call with a keyboard-accessible in-app confirmation dialog for task switching, ending focus, completing an active task, and deleting a task. This prevents Tauri WebKit from silently cancelling an action while making a button appear unresponsive.

### 2026-07-13 - OpenClaw-owned screenshot analysis

Removed the Desktop fields for an arbitrary image endpoint and separate Bearer token. Added an authenticated `xinmo.observer.analyzeScreenshot` Gateway method that reuses OpenClaw's configured image-understanding runtime, validates workspace access and image bounds, treats visible/task text as untrusted input, normalizes the structured result, and deletes Gateway and Desktop temporary images on every handled path. Every completed check now emits visible in-app feedback; explicit deviations continue to raise the rate-limited notification and warning.

### 2026-07-13 - Non-silent supervision recovery

Reduced supervision polling from 30 seconds to five seconds for reliable one-minute checks. Background capture now requests Screen Recording permission once, reports stale development-signature authorization directly in Today and through a rate-limited notification, and keeps success/error feedback visible even when Settings is closed.

### 2026-07-13 - Persistent supervision progress and results

Mirrored the real five-second countdown and analysis-in-progress phase into Today, added a persistent active-session result card with timestamp and alignment explanation, and kept capture state locked until analysis completes so slow OpenClaw responses cannot cause duplicate screenshots.

Moved automatic-sync and screenshot-analysis Keychain reads off the shared async worker and added an eight-second fallback guard. Rebuilt local identities can now explain that macOS credential authorization is pending without starving the capture timer or leaving supervision permanently stuck in the analyzing state.

Expanded the Records date boundary to include sessions that ended today, preserving cross-midnight activity summaries in the visible timeline.

### 2026-07-14 - Bounded Retina screenshot uploads

Added in-memory resize and JPEG encoding for oversized Retina captures. OpenClaw now receives a valid image below the Gateway limit instead of silently falling back whenever the lossless macOS PNG exceeds 6MB.

Moved system capture and image encoding off the shared async worker and wrapped the complete check in a 45-second monitored task, guaranteeing cleanup and visible recovery when a system, compression, or model call fails.

### 2026-07-14 - Same-task timer deduplication

Changed paused-focus recovery to automatically stop a stale standalone timer when both records belong to the same task. The focus duration remains authoritative to avoid double-counting overlapping time; different-task timers retain an explicit, clearer conflict prompt.
