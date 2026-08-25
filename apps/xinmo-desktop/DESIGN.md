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
- React renders a compact 440 x 760 work surface with Today, Goals, Records, and progressively disclosed Settings views, including an explicit goal/task data-source policy.
- Destructive and session-switch confirmations use an accessible in-app `alertdialog`; WebView-native `window.confirm` is not used because some Tauri/WebKit environments silently cancel it without presenting visible UI.
- Today renders only confirmed daily tasks, a multi-select AI candidate set, and quick capture that never silently edits today's plan. Quick capture can ask the planning Agent's OpenClaw model to rewrite the unsaved title; oversized drafts reveal bounded step suggestions, and only an explicit **拆成 N 项** action creates them. Goals expands Objective → KR → Project → Task, with independent actions when no project is needed.
- SQLite caches projects, classification metadata/jobs, daily candidates, and the selected data-source policy. It remains an optimistic offline cache; OpenClaw Providers and the workspace policy remain authoritative.
- Settings offers `local`, `Feishu replace`, and `merge` independently for OKRs and tasks. Replace hides but never deletes local data; merge displays both and lets Feishu win duplicate IDs. The Feishu task scope is explicitly selectable between assigned and related tasks.
- Goals can create and delete local Objectives/KRs through ordered Observer actions. Deletion is guarded when a project or task still references the path; Feishu goals remain read-only to avoid bypassing their high-risk confirmation boundary.
- Observer v3 performs a capability handshake before reading the outbox. Protocol mismatch never consumes attempts. Device timezone selects daily data; collection coverage prevents partial Provider reads from deleting cached entities; entity revisions reject rollback. Applied acknowledgements are processed independently from the optional post-action snapshot.
- Sync conflicts are resolved per event. Every retry, server adoption, and historical migration first archives the original payload and error in `sync_recovery`; the UI never reduces multiple local intents to one destructive “adopt server” action. Pre-v3 SQLite/WAL/SHM files are backed up before the one-time recovery migration.
- A merged Local/Feishu task carries a persisted provider link. Completion and reopen synchronize both copies. Deletion presents explicit Local-only, Feishu-only, and both-provider scopes; missing scope is rejected by the Gateway.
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
- Task-draft improvement reuses that authenticated Gateway connection and OpenClaw's configured planning Agent model. Desktop never stores a second text-model endpoint or credential, and the model response cannot create or update Provider tasks without a subsequent user action.
- Rendering Settings and vision connection state uses saved token metadata only and never opens Keychain. Every real credential read—automatic sync and screenshot analysis alike—runs on a blocking worker with an eight-second timeout; a stale local-signature authorization therefore cannot occupy the shared async worker or freeze capture state, and screenshot analysis produces an explicit app-only fallback.
- Gateway sync uses authenticated RPC, ordered outbox batches, `eventId` idempotency, revision conflicts, snapshot replacement, and bounded exponential retry.
- Daily-plan writes retain the plan's entity `expectedRevision` while deliberately ignoring the global Observer revision, so another client's plan edit conflicts but unrelated companion or summary changes do not block saving. Resubmitting a conflicted plan replaces only the local outbox intent and never removes the entity guard.
- The companion greeting test uses the authenticated Desktop Agent rather than the independently configurable reminder-delivery Agent. The test message has a session-derived correlation ID, and Desktop applies the complete post-test snapshot before emitting the exact message to the pet window. Legacy plugins fall back to the normal snapshot RPC; lower-revision responses are ignored and task rows with pending/conflicted local actions—including accepted AI candidates—are preserved, so the test cannot roll back a concurrent sync or erase offline work. Changing the Gateway URL or Agent resets the connection-scoped base revision before the new endpoint is synchronized.
- Task management remains reachable when the task list is empty or contains only cancelled tasks, so a user can still edit the daily-plan note and inspect cleanup state.
- Provider task-ID acknowledgements atomically remap every local reference, including focus sessions, segments, plans, summaries, activity records, queued events, and persisted Pomodoro state. Snapshot refresh also repairs an already-orphaned active session when exactly one authoritative task has the same title; ambiguous matches remain explicit instead of guessing.
- App-only activity classification is the default. OpenClaw AI analysis requires an enabled Gateway connection and a separate upload-consent toggle.
- The Gateway method validates Agent/workspace access, decoded size, MIME type and file signature. Screenshot and task text are untrusted model data, and only a bounded structured result is accepted.
- Desktop keeps small PNG captures unchanged. When a Retina capture exceeds 5MB, it decodes the PNG in memory, limits the longest edge to 1920px, and tries bounded JPEG quality levels before upload. No derived image is written to disk, and the Gateway's existing 6MB MIME/signature validation remains authoritative.
- System screenshot and compression work execute on blocking workers. A nested supervision task is monitored with a 45-second deadline; panics, join failures, and timeouts clear the active capture state, remove temporary files, and surface a recoverable error instead of leaving Today permanently in “Analyzing.”
- Raw screenshots are deleted after analysis on success, OpenClaw failure, and local fallback paths. The Gateway owns a separate mode-`0600` temporary file and removes its temporary directory in `finally`.
- Explicit `misaligned` analysis results emit a non-blocking in-app warning and a macOS notification. Alert cooldown is tracked in active-focus seconds per session, so pauses do not consume the 30-minute cooldown and a new session can alert independently.
- Records includes sessions that either start or end on the current local day, so a late-night focus session and its retained supervision summaries do not disappear after midnight.
- The floating pet window is sized around the complete 3:4 video canvas rather than the text alone: compact mode is 260×310, dialog mode is 260×420, and the taller notification mode is 300×520. Dialogs keep a 192px maximum width and are centered on the character's horizontal axis; collapsed text is clamped to two lines, and expanded text wraps fully with stack scrolling. A `ResizeObserver` reserves only the measured expanded-bubble height above the unchanged character render, with the previous fixed reserve as a compatibility fallback. Native hit testing includes only bubbles, controls, and visible character media so the wider unused transparent pixels still pass clicks through to the window behind the pet.

## Known Limitations

- Windows capture is not implemented; Linux Wayland support is intentionally deferred.
- Notification permission onboarding still needs a native integration pass.
- Local ad-hoc development signatures change when the executable changes. Replacing a development build can therefore require refreshing the Screen Recording toggle and restarting Xinmo once; Developer ID-signed releases retain a stable code identity.
- OpenClaw AI analysis requires an image-capable model in OpenClaw's media-understanding configuration. When unavailable, Desktop records an explicit app-only fallback rather than claiming visual understanding.
- Feishu's Objective and key-result responses do not consistently expose browser-safe entity URLs. Xinmo ignores cached client-only `applink.feishu.cn/client/okr` links, builds web links when a numeric owner or configured OKR web identity is available, and otherwise opens the Feishu web OKR home.

## Threat Model

Protected assets are Gateway credentials, task/activity data, and temporary screenshot pixels.

- A compromised webview must not be able to read complete credentials: tokens remain in native Keychain entries. Gateway settings return only a boolean and a fixed four-character prefix/suffix preview; this deliberately permits credential identification without exposing enough material to authenticate.
- A screenshot must not leave Desktop silently: OpenClaw analysis requires a selected OpenClaw mode, an explicit upload toggle, an enabled authenticated Gateway connection, and server-side Agent/workspace authorization.
- External navigation accepts HTTPS URLs only from Feishu/Lark host allowlists; cached provider URLs cannot open local files, custom schemes, or unrelated domains.
- Replayed or duplicated offline writes must not repeat side effects: outbox events use stable IDs, server-side deduplication, ordered batches, and action-specific reconciliation.
- Task text from Desktop or Feishu is untrusted model input. Desktop never embeds it into system instructions, and the Gateway validates every Objective/KR/Project/Task ID before applying structured AI results.
- Concurrent remote edits must not be overwritten silently: base revisions and entity revisions produce visible conflict states.
- Interrupted capture must not leave durable raw images: cache permissions are restrictive, every handled path deletes the image, and startup removes stale capture directories.
- The floating pet may render local companion imagery only through Tauri's asset protocol scope for `$HOME/.openclaw/media/clawmate-generated/**`; a synced `selfiePath` cannot grant arbitrary filesystem reads.
- A stale standalone time entry from an older Desktop version must never silently activate screenshots. It is surfaced as a legacy record that can be ended or converted into a focus session.
- If a stale standalone timer coexists with a paused focus session, resuming atomically saves the standalone timer before opening the new focus segment. The UI explains this recovery before the action instead of surfacing a time-entry invariant error.
- A stale standalone timer for the same task as a paused focus is a duplicate, not a conflict. Dashboard self-healing stops that timer without adding its overlapping duration to the focus session, emits a short recovery notice, and suppresses the banner. Only a different-task timer requires an explicit choice.

The OpenClaw Gateway is the trusted service boundary. Possession of the Gateway bearer credential still grants broad operator authority in OpenClaw; Xinmo narrows its own HTTP route but cannot reduce the authority of a leaked Gateway secret. Native crash recovery can only delete stale images at the next launch, so a hard process or machine failure leaves a short accepted local-disk exposure window.

## Change History

### 2026-08-23 - Per-task local Codex project binding

Replaced the Execution controller's single global workspace input with a local `codex_projects` registry and optional per-task `codexProjectId`. The task editor registers repositories only through the native folder picker, while browser preview uses deterministic in-memory projects. Start and resume resolve the task's local project path before any App Server write and pass that path as the request `cwd`, so one controller can safely manage multiple repositories. Absolute paths remain outside task, outbox, Observer, and Provider payloads. Once a task has both a Codex thread and project, frontend and backend guards prevent switching or clearing it; legacy bound tasks without a project may select their original repository once. The old global setting remains stored only for rollback compatibility and is no longer read.

### 2026-08-25 - Responsive pet hit testing and drag discrimination

Tuned the transparent pet window for faster pointer acquisition without giving up click-through space. Cursor polling now runs at 40 ms when far away and 8 ms within a 180 px approach margin; character media and dialog surfaces receive an 8 px entry margin plus a 16 px retain margin so the native ignore state does not chatter at animated Alpha edges. The synchronized idle mask keeps its precise shape but accepts a small screen-space halo around visible pixels. Native dragging explicitly retains cursor ownership, and pointer release suppresses the character click only after the pointer or window actually moved at least 4 px. Static and expanded dialog bodies also act as drag surfaces, while their close, next, expand, and collapse controls remain click-first targets with larger physical button bounds.

### 2026-08-13 - Native Alpha compositor-safe clip handoff

Changed macOS native-alpha action switching to preserve the existing video DOM layer underneath the promoted incoming layer for two additional browser composite frames. The incoming movie is still pre-rolled for three decoded frames and promoted without a fade, but the previous hardware-composited layer is no longer removed in the same React commit. This closes the single-frame transparent gap observed in WKWebView when returning from an action to idle while keeping the overlap below 50 ms and avoiding another decoder, Canvas readback, or persistent duplicate character.

### 2026-08-13 - Alpha-aware transparent pet hit testing

Changed macOS native-alpha idle pointer hit testing from the complete video element rectangle to one compact offline 48×64 one-bit mask synchronized to the current 24 fps idle frame. Only idle accepts direct character clicks and dragging, so non-idle actions are pointer-transparent and do not need masks. The mask generator keeps only the largest connected Alpha component in every frame, excluding detached video watermarks and specks that otherwise block nearby webpage controls. Pointer movement inside the webview requests the native ignore state immediately; an adaptive native cursor poll accelerates while the pointer approaches the ignored pet window, allowing the first hover and drag over the character to regain input before the pointer reaches it without permanently increasing background work. Dialogs and controls remain ordinary DOM hit targets, non-native renderers retain their established element bounds, and a loading or invalid idle mask retries while using a compact character-bound fallback instead of blocking the complete media rectangle. Transparent pixels around the idle H3 character now pass clicks to applications behind the floating window without reintroducing continuous full-frame chroma keying.

### 2026-08-12 - Complete macOS HEVC Alpha H3 catalog

Expanded the macOS-only HEVC Alpha path from the initial idle/click proof of concept to all 68 unique H3 videos: 17 semantic actions, 18 additional rewards, and 33 life scenes, with the two legacy reward actions shared across their catalogs. A reproducible build script mirrors the MP4 hierarchy under `motion/macos-alpha`, uses expanded green matching and targeted despill followed by a two-pixel alpha-only erosion so spill-contaminated edge pixels do not become light or dark HEVC fringes, applies the same two-pixel Alpha cleanup after the dedicated neutral-white key for `pat-shy`, resizes to 720×960, and encodes through Apple VideoToolbox. Keeping the erosion confined to Alpha preserves the original RGB detail. All 68 outputs match their source durations within one frame, decode as HEVC at 24 fps, and expose both transparent and opaque Alpha regions. On macOS WebKit the renderer mounts these movies directly with no Canvas readback or runtime segmentation. Incoming clips remain invisible while three decoded frames are pre-rolled, then atomically replace the previous visible clip. The previous clip is not remounted or crossfaded because overlapping two full-body alpha videos produces a visible duplicate character and WebKit may retain the outgoing hardware-composited layer beyond a CSS handoff interval. Other platforms, reduced motion, and native-alpha decode errors retain the existing MP4/Canvas or poster fallback. The complete native-alpha set adds approximately 150 MiB of assets, and H3 asset version advances to 13.

### 2026-08-09 - Character-centered dialogs and full-width action canvas

Replaced the right-edge dialog alignment with character-centered positioning and widened the native pet modes to 260px for compact/dialog states and 300px for the taller notification state. These widths preserve the existing character scale while accommodating the 3:4 video canvas at each mode's available render height, preventing lateral gestures and outfit edges from being clipped. The dialog itself remains capped at 192px, so text density stays compact; transparent pixels in the additional character canvas remain click-through.

### 2026-08-08 - Content-sized pet window and readable right-aligned dialogs

Reduced the floating pet's native dialog and notification widths to 204px while keeping compact mode at 176px and preserving the character's existing rendered width. The dialog stack now meets the right edge of the window, uses a 192px maximum width, clamps collapsed messages to two lines, and reveals fully wrapped long text when expanded with scrolling when required. Expanded bubbles reserve their measured height dynamically instead of shrinking the character. Pointer hit testing now excludes unused transparent window pixels, preventing the narrowed pet window from blocking controls in applications behind it.

### 2026-08-08 - Random H3 completion reward pool

Added 18 complete reward clips beside the existing Latin and Dunhuang dances, producing a 20-item H3 focus-completion reward pool. Reward selection is now uniform random rather than sequence-based alternation. The reward category explicitly permits different performers and outfits, so these differences are not treated as identity failures; each source is still decoded frame-for-frame, processed through the same human-segmentation pipeline, normalized to a silent pure-green 768×1024, 24fps H.264 asset, and played as one complete one-shot video with the ordinary frame-stable return to idle. The H3 asset version advances to 11.

### 2026-08-08 - Time-aware H3 life scene pool

Added 33 approved complete 13.67-second H3 life scenes as a separate catalog rather than expanding the 17 semantic interaction actions. Every installed source is decoded frame-for-frame, processed through the same human-segmentation pipeline as the long interactions, normalized to a silent pure-green 768×1024, 24fps H.264 asset, and played without internal trimming or scene splicing. The generated `整理衣服` clip is quarantined instead of installed because its white shirt, dark skirt, and black socks visibly replace the approved character identity. H3 replaces every fifth otherwise-eligible idle gesture with one life scene, selecting from morning, daytime, evening, or late-night pools using local time; the two unnamed playful/prop clips are retained only as every-ninth-life-scene rare surprises. Life scenes cannot start during reduced motion, focus, notifications, direct interaction, dragging, resizing, or another action. They wait for an idle loop boundary before entering and use the normal 220ms frame-stable return to idle. The H3 asset version advances to 10.

### 2026-08-06 - Restored the complete H3 double-click performance

Replaced the 10.96-second offline composite used by H3 `playful-show` with the original continuous 15.08-second generation. The composite's internal crossfades introduced visible double images at the splice points even though they softened cuts between extracted sections. The installed file is now the complete source sequence processed frame-for-frame through the same full-frame human-segmentation green-screen pipeline, with no trimming, reordering, internal fades, or audio track. This preserves the original motion continuity and enclosed leg gaps. The complete double-click interaction and both 15-second completion dances now return through the normal frame-stable idle handoff without a decorative heart-mist cover, keeping all complete source videos visually unobstructed through their final frame. The double-click duration follows the media at 15.08 seconds, and the H3 asset version advances to 9.

### 2026-08-06 - Closed-background gap repair for the long H3 interaction

Reprocessed the H3 `playful-show` double-click clip with the same full-frame human-segmentation green-screen pipeline used by the newer action set. The earlier white-matte file relied on edge-connected background removal at render time, which could not reach the enclosed white region between the character's legs and left a visible patch on dark desktops. The installed replacement keeps the original 10.96-second sequence and 768×1024, 24fps H.264 contract, preserves the pale socks and leg edges, and turns every enclosed background gap into the same pure-green key color. The previous white-matte asset is retained only as a temporary repair backup, and the H3 asset version advances to 8.

### 2026-08-06 - Interactive H3 motion set and rotating dance rewards

Installed six newly generated H3 clips after normalizing all sources to silent 768×1024, 24fps H.264 and replacing the neutral studio background with a pure-green human-segmentation matte. The daily interaction mapping now uses cheek-poke for `attention`, high-five celebration for `confirm`, finger-heart for `encourage`, playful urging for `remind`, and waving for `miss-you`; the short clips begin and end on the same neutral full-body pose, so they can return through the normal end-driven idle handoff. The first long playful performance remains the H3 double-click action. A new `dunhuang-reward` action keeps the complete 15.08-second Dunhuang dance separate from that interaction, and completed focus sessions deterministically alternate between it and the existing 15.08-second Latin `success` reward. Both dance rewards use the heart-mist return cover, while the new wave returns as the first and every seventh H3 idle gesture. The H3 asset version is 7 and its catalog now contains 17 actions with matching reduced-motion posters.

### 2026-08-06 - Latin completion reward preview

Installed the generated 15.08-second Latin reward as the H3 `success` action after removing its AAC track, resizing it to the renderer's 768×1024 working aspect, and preserving the original sequence of full-body and intentional close-up shots. Focus completion and Pomodoro reward messages use the same semantic action; H3 double-click temporarily mirrors `success` so the clip can be reviewed in the web preview without completing a real task. The earlier playful performance remains on disk and in the catalog but is not the current double-click target. The gray studio source is normalized offline with the existing human-segmentation model onto a pure green matte before H.264 encoding, matching the other H3 actions and allowing the renderer's fixed chroma-key path to preserve pale clothing, socks, hair, and close-up edges without retaining the floor or lighting gradient. Row-sampled edge-connected neutral-matte removal remains available only as a fallback for unnormalized studio clips. The existing heart-mist exit covers the reward-to-idle identity and framing change, and reduced motion continues to use the static poster.

### 2026-08-05 - Long-form H3 double-click performance

Stopped scheduling the three slices from the 15-second H3 master as separate single-click and idle actions after live playback showed that their endings cannot return naturally to the independently generated idle. The cleaned slices are now baked into one 10.96-second H.264 performance with short offline crossfades and no black-background interstitials. H3 double-click plays that single file; single-click returns to the compact `attention` action and idle sequencing no longer selects `miss-you`. At the performance end, the character fades beneath a 480 ms heart-mist cover, idle swaps behind it after 150 ms, and then the cover clears. The effect animates only opacity and transform, is skipped under reduced motion, and turns an unavoidable identity discontinuity into an intentional special-action exit without adding another video decoder.

### 2026-08-05 - End-driven return from one-shot pet actions

Changed installed one-shot video actions to return to idle from the media `ended` event instead of an equal wall-clock duration. The duration timer remains only as a one-second-late watchdog for stalled or missing media events, while WebP and reduced-motion fallbacks keep their measured duration. Returning to idle now uses a 220 ms opacity-only canvas handoff after the first usable idle frame is painted; entering an action retains the faster 120 ms response. This preserves the single-video/two-canvas renderer and reduced-motion behavior while avoiding an early last-frame cut and softening the asymmetric action-to-idle boundary seen in trimmed H3 clips.

### 2026-08-05 - Interactive H3 clips extracted from a long master

Added three reviewed H3 one-shot actions extracted from a single 15-second generation: `pat-shy` for single click, `flirt-close` for double click, and `miss-you` for the first and every seventh idle gesture. The source's black interstitials and audio track are removed before installation; its edge-connected neutral studio matte is handled by the existing adaptive video-matte renderer. Direct click reactions bypass the idle-loop queue and rely on the frame-stable 120ms handoff, while the proactive greeting still waits for the natural idle boundary. Each action keeps its measured duration instead of inheriting the older uniform H3 duration. This intentionally tests whether longer generations can be safely split into reusable interaction clips before applying the same production method to more assets.

### 2026-08-05 - Frame-stable video action handoff

Changed floating-pet action switching from an immediate `loadeddata` canvas overwrite to a frame-stable handoff. The renderer now keeps the previous painted canvas visible until the replacement video has produced a usable presented frame, rejects transparent/empty transition frames, snapshots the previous canvas, and fades that snapshot out over 120 ms after the new frame is committed. This adds one lightweight canvas buffer but keeps a single decoding video element, avoids a transparent frame between local H.264 sources, and disables the crossfade under reduced motion.

### 2026-08-05 - Video-first floating pet with selectable characters

Upgraded the floating pet to a stable 13-action video catalog and added a second selectable MiniMax H3 character set. The renderer keeps one video/canvas pair mounted, waits for the idle loop boundary before compatible H3 action changes, and retains the previous painted frame until the next source produces a frame. Dragging now uses lightweight directional body feedback without replacing the pet with an incompatible walking clip; H3 notification dismissal similarly avoids its discontinuous side-facing exit clip. WebP assets are compatibility and reduced-motion fallbacks rather than the primary animation path, and both Settings and the pet window retain adjustable scaling.

### 2026-07-26 - State-driven Today and event-driven sync

Replaced poll-only synchronization with a wake signal raised by every outbox write, coalesced over one second and backed by a fifteen-second fallback tick. A scheduled pass now waits for the sender gate instead of abandoning the attempt on contention, so contention is no longer indistinguishable from failure; `force` narrowed to mean only "ignore the retry window". Lowered the retry ceiling from five minutes to one, surfaced `lastError`/`nextRetryAt` on the dashboard, and made the header chip always actionable — it was previously disabled in exactly the state where a manual retry was the only recovery.

Today now renders planning, focusing, or break layouts instead of stacking six panels unconditionally. The timer collapses to one row while idle, the day band became a sibling of the focus card rather than its child, and the planned/completed/tracked/streak matrix was deleted as a duplicate of the Records stats card. Focus control intent moved into a pure `focusIntent()` function so the icon, label, and action can no longer disagree. AI suggestions left the home surface for the plan drawer, which merges externally-planned task ids into its selection so accepting a suggestion while the drawer is open survives a later save. The companion snapshot gained a deterministic `anchorTaskId`, letting the card name the frog it means and open it.

### 2026-07-22 - Observer v3, per-event recovery, and durable task links

Added the v3 handshake, device timezone, partial-snapshot coverage guards, entity revision rollback protection, and ACK/snapshot separation. Replaced bulk conflict abandonment with per-event retry/adopt/archive controls and a visible recovery ledger. Persisted logical Local/Feishu links, synchronized completion/reopen across both Providers, and required a chosen deletion scope.

### 2026-07-19 - Review hardening for destructive writes and companion tests

Restored the entity revision guard for daily-plan updates, applied the authoritative snapshot returned by companion tests, correlated test messages to their exact Agent session, separated the test Agent from reminder delivery routing, and kept task management available for empty lists. Snapshot reconciliation now rejects revision rollback and preserves tasks with local outbox intent; older plugins obtain a normal snapshot after the test. These changes prevent silent cross-client overwrites, erased offline work, post-test revision conflicts, and false-positive pet test results without making unrelated workspace changes block a plan save.

### 2026-07-17 - Confirmed AI quick capture

Added an AI action beside quick task capture. It synchronously asks the configured OpenClaw planning Agent model for a bounded, intent-preserving Chinese title and optional 2–5 step breakdown. The rewritten title remains an unsaved draft; suggested steps are shown inline and become tasks only after the user explicitly chooses to create the breakdown.

### 2026-07-16 - Four-slot supervision deployment compatibility

Aligned the Desktop native schedule contract with the companion-presence protocol. Deployment now requires the complete `morning`, `checkin`, `evening`, and `companion` set; legacy three-slot SQLite payloads gain a disabled companion slot during load, preserving existing choices while allowing the next confirmed deployment to reconcile all four OpenClaw Cron jobs.

### 2026-07-16 - Two-faced companion, task tiers, and floating pet

Bound execution to the 心魔 relationship. Tasks now carry a tier (frog / habit / side); Today marks frogs and counts the day's three frogs, and a soft notice nudges when a day holds more than three. Added a resident companion card at the top of the work surface, rendered from a new Observer `companion` snapshot (relationship stage, willpower level, a deterministic companion sentence, and a push/care mode that recolors the card — restrained base tone A, so only the card shifts, not the whole window). The snapshot rides the same authoritative channel as gamification (`companion_state` SQLite cache, read-only). Added an optional always-on-top, transparent, draggable floating pet window (`pet` label, `?view=pet`) reusing the same companion state, toggled from Settings and restored on launch. A `?draft=1` static gallery drives visual-tone selection without touching native code.

The floating pet is not a compact `CompanionCard`: it renders a Codex-compatible v2 sprite atlas first, using the standard 192×208 cell / 8-column / 11-row contract. Focus runs the working loop, pause and push states wait, supervision results review or fail, care waves, break boundaries jump, and idle pointer movement selects one of the 16 clockwise look directions. A complete transparent portrait and then a circular mode icon remain fallbacks. The companion sentence is revealed as a hover bubble. Its native window is a narrow portrait canvas positioned inside the active monitor work area's bottom-right corner, so the visible pet does not appear as a square card and does not sit behind the Dock. On macOS it is converted to a non-activating `NSPanel` with all-Spaces and full-screen auxiliary collection behavior; a normal `NSWindow` cannot reliably remain present over other full-screen Spaces.

### 2026-07-17 - Configurable data sources and editable local goals

Added a fourth Settings group for OKR/task sources with local-only, Feishu-replace, and merged modes plus assigned/related Feishu task scope. The policy is optimistically cached in SQLite and synchronized as an ordered Observer action, so the Gateway runtime switches Providers without restart. Goals now creates local Objectives/KRs and exposes guarded destructive actions only on local entities.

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

Added the Objective → KR → optional Project → Task hierarchy, the original workspace-aware Observer v2 synchronization layer, project and candidate SQLite caches, persistent classification status, AI candidate multi-select, quick capture without implicit daily-plan changes, and manual path locking. This historical entry describes the 2026-07-13 release; current synchronization is Observer v3. Objective/KR remain read-only and Agent-private data remains outside the shared execution workspace.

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
