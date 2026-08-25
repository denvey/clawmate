# Xinmo Desktop

## Positioning

Xinmo Desktop is a low-overhead Tauri 2 menu-bar client where the 心魔 companion shows up alongside execution. Its primary workflow is: choose the day's frogs, start one focus session, receive controllable supervision, and review the retained result — with the two-faced character (push when frogs rot, care when you deliver) present on a resident companion card and an optional floating pet. Pomodoro timing, time tracking, and supervision are one user-facing session while the existing time event protocol remains compatible with OpenClaw providers.

## Why It Exists

OpenClaw can run remotely and does not need to be installed on the user's Mac. A small resident application is still required for a menu-bar timer, system notifications, offline actions, and consent-based system screenshots.

## Responsibilities

- Show confirmed today tasks tiered as frogs/habits/side chores (at most three frogs a day), selectable AI candidates, quick task capture, editable local Objective/KR paths, merged Feishu goal snapshots, execution paths, and sync state.
- Render the 心魔 companion card (relationship stage, willpower level, a companion sentence naming the task it refers to, an optional entry point into that task, and a push/care two-faced tone that shifts the card's color) from the Observer companion snapshot; offer an optional draggable, always-on-top floating pet with two selectable video character sets, a stable 17-action interaction catalog, 33 time-aware H3 life scenes, 20 random focus-completion rewards, WebP/reduced-motion fallback, adjustable scale, and sprite/portrait/icon compatibility fallback. The H3 character uses the playful cheek-poke for single click, plays the original complete 15.08-second playful performance on double-click, selects any installed reward uniformly at random without requiring the reward performer or outfit to match the idle character, and replaces every fifth eligible idle gesture with a low-frequency morning/day/evening/late-night life scene. Neutral studio and mixed-matte sources are normalized offline to pure green with full-frame human segmentation before installation. macOS directly hardware-decodes offline-keyed HEVC Alpha movies for all 68 unique H3 video assets; the offline key uses expanded green matching, targeted despill, and a two-pixel alpha-only erosion to suppress remaining light and dark fringes without altering RGB detail. Windows, Linux, and native-alpha failures retain the existing MP4 compatibility renderer. The native pet window preserves enough width for the complete 3:4 character canvas, centers dialogs on the character, and passes pointer input through transparent space outside bubbles, controls, and rendered media. Native-alpha idle hit testing loads one compact offline 48×64 one-bit mask synchronized to the current frame, so transparent pixels pass through while the idle character and watermark remain interactive without reading video frames back into Canvas. Non-idle video actions are pointer-transparent; dialogs and controls remain interactive. On macOS, the pet uses a non-activating native panel so it remains visible across normal and full-screen Spaces.
- Configure, explicitly confirm, deploy, and inspect morning, check-in, evening, and companion-contact jobs on the OpenClaw Gateway host.
- Start, pause, resume, persist, and review unified focus sessions while keeping the menu-bar timer visible.
- Cache Objective/KR/Project snapshots, classification metadata, daily candidates/jobs, task links, and queued actions in SQLite.
- Synchronize Observer v3 snapshots, ordered actions, and activity summaries through the authenticated Xinmo Gateway endpoint, with a protocol handshake, device timezone, per-collection coverage, and entity revision guards.
- Resolve sync conflicts one event at a time and expose the lossless recovery ledger; local payloads are archived before retry or server adoption.
- Keep full Gateway credentials native-only while storing only saved-state metadata and a fixed masked prefix/suffix preview in SQLite, so opening Settings never reads the Keychain secret.
- Show a five-second always-on-top capture notice with `Esc` cancellation, mirror countdown/analysis state in Today, and keep the latest result visible for the active focus session.
- Capture only while a focus session is actively running, pause supervision with the session, delete raw images, and retain activity summaries.
- When visual analysis explicitly reports a task deviation, send a non-blocking macOS notification and show an in-app warning with a direct return-to-task action; rate-limit repeated warnings per focus session.
- Present today's focus sessions, time segments, and retained activity summaries as one local timeline.
- Preserve provider-supplied Feishu links and offer a separate, always-visible “Open in Feishu” action for Feishu entities without replacing Xinmo's internal task-detail interaction.
- Cache the Codex main-task association and enforced acceptance state, show human criteria and AI evidence, prioritize pending acceptance by Project/KR context, and return to the same local Codex task through `codex://threads/<threadId>` without pinning or creating another task.
- Register user-selected Codex repositories in a local-only SQLite project registry, bind each task to one project ID, and start or resume that task with its own `cwd` through the single process-owned App Server. Absolute workspace paths never enter synchronized task payloads, and a task with an existing Codex session cannot be silently moved to another project.
- Use app-only activity classification by default; OpenClaw AI analysis reuses the authenticated Gateway connection and still requires explicit screenshot-upload consent.
- Keep small screenshots lossless; resize oversized Retina PNG captures in memory and encode a bounded JPEG before OpenClaw upload, without writing a second image to disk.

The Desktop app is not a second task authority, does not store Feishu/Toggl tokens, does not require a local OpenClaw installation, does not host the character model, and does not claim visual understanding without a configured Vision Provider.

## Dependencies

- React 19, Vite, and Lucide for the webview UI.
- Tauri 2 for windows, tray, notifications, and global shortcuts.
- Rust `rusqlite` for the local cache and outbox.
- Rust `reqwest` for authenticated Gateway calls, including optional OpenClaw screenshot analysis.
- Native OS Keychain storage through `keyring` with the macOS `apple-native` backend for the Gateway token.
- macOS CoreGraphics permission preflight for the currently running app identity.
- macOS `screencapture` for the current screenshot implementation.

## Quick Use

Normal use does not require configuring Gateway sync:

1. Open **Today**. Type a task to capture it directly, or open **安排今天** to review AI suggestions, pull work out of the backlog, and order the day. The drawer entry shows a badge when suggestions are waiting.
2. Use the trailing play button to start focus. This also starts time tracking and, when enabled, supervision.
3. Pause or resume from the focus panel, task row, Records view, or tray menu. Paused and break time is never supervised.
4. Open **Records** to review session duration, segments, and activity summaries. Sessions that cross midnight remain visible on the day they end.
5. Open Settings for supervision/privacy, daily contact, goal/task data-source policy, or advanced sync configuration.

Today renders one of three layouts rather than stacking every panel at once. While planning, the day band leads and the timer is a single row, because a stopped clock does not need the hero slot and the tray already carries a live countdown. While focusing, the timer expands and the latest supervision result sits beside it. During a break, supervision is hidden entirely, since breaks are never captured.

The header status chip is always actionable. It reports conflicts, a stalled queue, a pending count, or a settled queue, in that order; every state except conflicts triggers an immediate sync on click. A local edit no longer waits for a poll — writing to the outbox wakes the sync scheduler, with a one-second delay that batches a burst of edits into a single send, and a fifteen-second fallback tick behind it. Automatic retries back off to at most a minute, and any sync you start yourself ignores that window.

When the companion has something specific to say, its card names the task and becomes clickable: pushing, it points at the earliest overdue frog; caring, at the frog you most recently finished. If that task no longer exists the card stays a plain status card.

The screenshot supervision interval can be adjusted from 1 to 60 minutes. One-minute checks are intended for short debugging or high-intensity supervision and will use more model calls when OpenClaw AI analysis is enabled.

OpenClaw uploads are capped below the Gateway's 6MB decoded-image limit. A screenshot larger than 5MB is resized to at most 1920px on its longest edge and encoded as JPEG with progressively lower quality until it fits. This conversion happens only in memory; the original capture is still deleted immediately after analysis.

System capture and image compression run outside the shared async worker. The complete supervision check has a 45-second deadline and catches background-task failures, so the UI always leaves the analyzing state with either a result or an actionable error.

When a paused focus session and a stale standalone timer belong to the same task, Desktop automatically stops the duplicate timer and keeps the focus session's duration unchanged, avoiding overlapping double-counting. The blocking recovery banner appears only when the stale timer belongs to a genuinely different task.

Tasks created without a target path display **AI classifying** and remain immediately executable. A low-confidence result displays **Confirm path**; choosing a KR or project locks the correction against later automatic overwrite. The Goals view can create local Objectives and key results and delete them after their project/task links are removed. Feishu Objectives and key results remain read-only and keep their dedicated external action.

Deleting an unlinked Feishu task from Desktop permanently deletes the original after an explicit destructive confirmation. When a Local task is durably linked to a Feishu duplicate, completion and reopen synchronize both copies, while deletion first asks whether to remove only the Xinmo copy, only the Feishu copy, or both. Desktop queues the chosen scope in a confirmed Observer action and immediately synchronizes it; OpenClaw calls the Feishu Task OpenAPI through `lark-cli` without an AI/model turn. The authenticated Feishu identity must have `task:task:write` or `task:task:delete` scope.

The companion greeting Test action runs under the Desktop connection Agent even when scheduled reminders use another delivery Agent. Its exact session-correlated message and the complete post-test Observer snapshot return together, so the floating pet can display the greeting immediately and the next offline edit starts from the updated revision. Desktop ignores older snapshots and preserves tasks that still have local pending/conflicted actions; older plugin versions automatically fall back to the normal snapshot endpoint.

An `aligned` or `uncertain` analysis is recorded without interruption. A `misaligned` result shows a macOS notification and an in-app warning; dismissing it does not pause or end the focus session. Repeated deviation warnings are limited to once every 30 active-focus minutes per session.

For synced Feishu tasks, Objectives, and key results, the external-link button is always visible. When Feishu returned a verified per-entity HTTPS URL, Xinmo opens that exact item. When the API omits a direct URL—currently common for Objectives and key results—Xinmo explains the limitation and opens the safe Feishu Task or OKR home instead of guessing an unsupported URL from an ID.

The screenshot test button remains available in every permission state. One click checks the current app identity, requests access when needed, and starts the five-second capture only after macOS both completes the request and confirms that the current binary can capture. Background supervision performs the same permission request once, does not repeatedly reopen a stale authorization flow, and surfaces failures in Today plus a macOS notification instead of failing silently. During a real check, Today shows the live countdown, then an analyzing state, then the latest alignment, time, and explanation; this result survives missed popups and window reopening. A capture remains active until analysis finishes, so the scheduler cannot start duplicate screenshots while OpenClaw is still processing the previous one. Every saved Gateway Token read, including automatic sync and screenshot analysis, runs on a blocking worker with an eight-second guard; a rebuilt local app waiting for macOS Keychain authorization therefore cannot starve the shared async runtime, and the check records an explicit app-only fallback instead of remaining stuck in “Analyzing.” The test image is deleted immediately and does not add an activity record. If Settings still reports no access while an older Xinmo entry is enabled, remove that entry from **Privacy & Security → Screen & System Audio Recording**, add `/Applications/心魔.app` again with the plus button, enable it, then quit Xinmo completely and reopen it.

## Development

Webview-only preview:

```bash
npm install
npm run desktop:web
```

Native development requires Rust/Cargo and macOS build tools:

```bash
npm run desktop:dev
npm run desktop:build
```

The repository Cargo config asks the Apple arm64 linker to ad-hoc sign intermediate Rust executables. This keeps macOS from terminating Cargo build scripts before the final Tauri bundle applies a complete local ad-hoc signature. Local ad-hoc identities change when the executable is rebuilt, so a newly installed development build can require the Screen Recording toggle to be refreshed once. Developer ID-signed release builds use a stable identity.

The release build writes the macOS application and DMG under `src-tauri/target/release/bundle/`. The `Desktop Release` GitHub workflow uploads both for manual runs and attaches the DMG to tags matching `desktop-v*`.

Public distribution requires an Apple Developer signing identity and notarization credentials. Configure `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD`, and `APPLE_TEAM_ID` as repository secrets before publishing a tagged release. `APPLE_CERTIFICATE` is the base64-encoded P12 certificate and `APPLE_PASSWORD` is the app-specific Apple ID password. Without them, the workflow is suitable for internal build verification only and macOS Gatekeeper may warn users.

Static verification:

```bash
npm run build --workspace @xinmo/desktop
cargo check --manifest-path apps/xinmo-desktop/src-tauri/Cargo.toml
```
