# Message Stack Design QA

## Comparison Target

- Source visual truth, collapsed state: `design-qa-assets/message-stack-reference-collapsed.png`
- Source visual truth, expanded state: `design-qa-assets/message-stack-reference.png`
- User-reported pre-fix state: `design-qa-assets/message-stack-before.png`
- User-reported alignment/white-edge state: `design-qa-assets/message-stack-issues-before-v2.png`
- User-reported character-overlap states: `design-qa-assets/message-stack-reference-covering-collapsed.png`, `design-qa-assets/message-stack-reference-covering-expanded.png`
- User-reported missing-operation states: `design-qa-assets/message-stack-reference-no-dismiss-collapsed.png`, `design-qa-assets/message-stack-reference-passive-action-expanded.png`
- Browser-rendered collapsed state: `design-qa-assets/message-stack-collapsed-final.png`
- Browser-rendered expanded state: `design-qa-assets/message-stack-expanded-v2.png`
- Browser-rendered no-overlap collapsed state: `design-qa-assets/message-stack-collapsed-no-overlap.png`
- Browser-rendered no-overlap expanded state: `design-qa-assets/message-stack-expanded-no-overlap.png`
- Full-page browser captures: `design-qa-assets/message-stack-full-collapsed-final.png`, `design-qa-assets/message-stack-full-expanded-final.png`
- Latest full-page browser captures: `design-qa-assets/message-stack-full-collapsed-no-overlap.png`, `design-qa-assets/message-stack-full-expanded-no-overlap.png`
- Focused side-by-side evidence: `design-qa-assets/message-stack-comparison-v2.png`
- Latest focused before/after evidence: `design-qa-assets/message-stack-no-overlap-comparison.png`
- Browser-rendered clarified interaction states: `design-qa-assets/message-stack-stacked-close-only.png`, `design-qa-assets/message-stack-expanded-original-action.png`
- Clarified interaction comparison: `design-qa-assets/message-stack-clarified-interactions.png`
- Browser-rendered final interaction states: `design-qa-assets/message-stack-expanded-close-only.png`, `design-qa-assets/message-stack-collapsed-next-close.png`
- Final interaction comparison: `design-qa-assets/message-stack-next-close-comparison.png`
- User-reported single-message states: `design-qa-assets/message-single-reference-expanded-no-close.png`, `design-qa-assets/message-single-reference-collapsed-shrunk-character.png`
- Browser-rendered single-message fix: `design-qa-assets/message-single-close-hide-final.png`, `design-qa-assets/message-single-hidden-character-restored.png`
- Single-message before/after comparison: `design-qa-assets/message-single-hide-comparison.png`

## Viewport And Normalization

- Browser viewport: 1280 × 720 CSS px, window device pixel ratio 2; browser evidence was normalized to 1× output density for the 320 × 520 component crops.
- Desktop-pet component frame: 320 × 520 CSS px.
- Source pixels: collapsed 821 × 525; expanded 892 × 888.
- Implementation pixels: collapsed 320 × 520; expanded 320 × 520.
- Latest overlap-report source pixels: collapsed 401 × 486; expanded 553 × 796.
- Latest missing-operation source pixels: collapsed 605 × 372; expanded 801 × 672.
- Latest browser implementation pixels: collapsed 320 × 520; expanded 320 × 520. Browser full-page captures are 1280 × 1903 pixels; the focused component crops preserve the 320 × 520 CSS frame at 1:1 output density.
- Latest single-message source pixels: expanded 578 × 709; collapsed 485 × 553. Focused browser implementation crops are 230 × 310 pixels, matching the draft component's CSS frame at 1× density.
- The source captures include surrounding desktop content and appear to use a higher-density display. QA therefore compares normalized, focused card regions rather than claiming a pixel-for-pixel full-frame match.

## State And Interaction

- Collapsed: the front message remains readable, two backing sheets communicate queued messages, the centered chevron expands the stack, and the front card exposes both `下一条` and a top-right ×.
- Expanded: clicking the collapsed card reveals every queued message; the active card exposes a top-right ×, while `下一条` and the old `点击查看下一条` hint are intentionally absent.
- Dismiss: the × closes the active message in either state. Remaining messages preserve the current collapsed/expanded state and the replacement active card enters from the right.
- Next: `下一条` exists only in the collapsed stacked state. It slides the current stack 42 px left while fading out for 180 ms, removes the active message, then brings the next collapsed stack in from 30 px right over 220 ms.
- Collapse: a dedicated upward-chevron control returns the expanded stack to its collapsed state without dismissing a message.
- Single message: it is not treated as a stack. It renders directly with a top-right × and a downward `隐藏桌宠消息` control; either control removes the whole bubble instead of creating a second collapsed state.
- Character clearance: the message region reserves 138 px while collapsed and a message-count-derived height while expanded (capped at 320 px); the bottom-anchored character scales into the remaining height instead of rendering behind the cards.
- More messages remain in the DOM and the expanded stack becomes vertically scrollable when it exceeds the available pet window.
- Browser console errors checked: none.
- Automated interaction and regression coverage: `PetWindow.test.tsx`, including collapsed-to-expanded-to-collapsed behavior, all-message rendering, × in both states, collapsed `下一条`, state-preserving replacement, reduced motion, and notification animation.

## Required Fidelity Surfaces

- Fonts and typography: existing product font stack retained; notification label weight, body size, single-line truncation, and small action copy now match the compact density of the references.
- Spacing and layout rhythm: fixed card heights replace content-driven tall panels; all expanded cards share the same 264 px width and x-position with consistent vertical gaps; collapsed sheets use 7 px and 14 px depth offsets.
- Character composition: browser geometry reports an 18 px gap between the collapsed stack and character and a 16 px gap between the three-message expanded stack and character. Portrait and full-body video presentations are height-constrained whenever a dialog is present.
- Single-message composition: the visible bubble reserves 134 px; after × or the down control, reserved space becomes 0 px and the measured character region grows from 156 px to 290 px instead of shrinking.
- Colors and visual tokens: existing surface, accent, line, blur, and shadow tokens retained; no unrelated palette changes.
- Image quality and asset fidelity: the existing pet video/portrait pipeline is unchanged. Dynamic animation frames differ between captures, which is expected.
- Copy and content: implementation uses real companion messages rather than the reference task-status examples. The reference check icon is intentionally not reproduced because the message model does not expose a completion state.
- Motion: the message switch uses only `transform` and `opacity`; exit is deliberately faster than entrance, controls are disabled during the short handoff, and `prefers-reduced-motion` removes the transition and advances immediately.

## Comparison History

### Initial state

- P1: cards expanded automatically instead of requiring an explicit click.
- P1: variable message length made the first card roughly twice the target height.
- P2: negative margins turned the expanded state into overlapping panels rather than a readable card stack.
- P2: the collapsed state was a numeric dot, so it did not match the reference card-with-backing-sheets state.

### Fixes applied

- Removed automatic expansion.
- Replaced the numeric collapsed control with the front message card, two backing sheets, and a chevron.
- Made expansion render the full message queue rather than the first three entries.
- Fixed card heights, truncated long copy to one line, added consistent gaps, and retained slight width/position staggering.
- Added overflow handling for unusually long queues.

### Alignment and collapse iteration

- P2: expanded cards used per-card width and translation offsets, so their left and right edges did not align.
- P2: expanded cards retained the collapsed-state paper-layer shadows and speech-tail pseudo-element, creating a visible white strip under each card.
- P1: dismissible message stacks had no independent way to collapse without advancing/dismissing the front message.

Fixes:

- Removed per-card width and translation offsets; browser geometry now reports the same x-position and 264 px width for all three cards.
- Limited paper layers to the collapsed state; expanded cards now use a single soft shadow and suppress the speech-tail pseudo-element.
- Added a dedicated upward-chevron collapse button and covered the round trip with an interaction test.

### Final comparison

- No actionable P0, P1, or P2 mismatches remain for the requested collapsed/expanded stack behavior.
- Browser verification confirmed equal card geometry, no expanded-state tail/white-sheet pseudo-element, working expand/collapse controls, and no console errors.
- Remaining differences are content/data differences: the references show success check icons and short task statuses, while the live component displays companion messages without completion metadata.

### Character-overlap iteration

- P1: both collapsed and expanded message regions were absolutely positioned over a full-height character layer, visibly covering the character's face and torso.
- Fix: added message-count-aware reserved space to the pet presence, reduced the bottom-anchored figure to the remaining height, and constrained portrait/full-body video presentations to that figure height.
- Post-fix browser evidence: collapsed stack bottom 287.64 px and character top 305.64 px (18 px clearance); expanded three-message stack bottom 562.14 px and character top 578.14 px (16 px clearance).
- Interaction evidence: expanded from the three-message collapsed card, then collapsed again using the upward chevron; both controls remained available and the reserved height returned from 280 px to 138 px.
- Browser console errors checked after the round trip: none.
- Automated verification at that iteration: 303 total tests passed (151 package tests and 152 desktop tests); the desktop production build passed.

### Intermediate stacked-dismiss clarification

- P1: the collapsed stacked state had no close entry point, and the draft gallery omitted `onDismissDialogMessage`, so the visible stack could not remove its active message.
- Initial interpretation added an expanded `关闭此条` button; user clarification established that the expanded front card should retain its existing `查看下一条` interaction and only the collapsed stack needs a close entry point.
- Final fix: restored the expanded whole-card action and 72 px card geometry, retained a top-right × only on the collapsed stack, and made the draft gallery own and update its notification queue.
- Expanded interaction evidence: the three-message stack exposes `查看下一条桌宠消息`, keeps the `点击查看下一条 · 3 条` hint, and contains no `.pet-bubble__actions` or stacked-close control.
- Collapsed interaction evidence: clicking × reduced the expansion label from 3 messages to 2 messages and kept the expanded stack absent.
- Visual evidence: `message-stack-clarified-interactions.png` shows the unchanged expanded action on the left and the collapsed-only × entry point on the right.
- Browser console errors checked after the clarified interaction round trip: none.
- Automated verification: 304 total tests passed (151 package tests and 153 desktop tests); the desktop production build passed.

### Final next-and-close interaction

- P1: the intermediate state left the expanded card with the old `查看下一条` action and omitted a close entry point, which did not match the final requirement that every visible active card can be closed.
- P1: the collapsed stack needed an explicit `下一条` action whose spatial transition communicates that the front message is being replaced without expanding the stack.
- Final fix: both expanded and collapsed active cards now expose a small top-right ×; the expanded state removes the old next-message action and hint; the collapsed state alone exposes `下一条`.
- Motion fix: collapsed `下一条` and both × controls share a short state-preserving message transition—180 ms left exit followed by a 220 ms right entrance. The character's longer notification exit animation is no longer coupled to message switching.
- Component decision: this behavior is implemented directly by the custom `CompanionPet` stack; no Sonner/toast dependency is required.
- Expanded browser evidence: three aligned cards, × on the active card, no `查看下一条桌宠消息` button, and no `点击查看下一条` hint.
- Collapsed browser evidence: the three-message front card exposes both `下一条` and ×; using `下一条` advances the queue while keeping the stack collapsed.
- Visual evidence: `message-stack-next-close-comparison.png` shows the expanded close-only state beside the collapsed next-and-close state.
- Browser console errors checked after the final interaction round trip: none.
- Automated verification: 305 total tests passed (151 package tests and 154 desktop tests); the desktop production build passed.

### Single-message hide correction

- P1: a non-dismissible status message did not render the required top-right × because UI close visibility was incorrectly coupled to the message model's `dismissible` flag.
- P1: a single message still used the multi-message expand/collapse path. Activating the lower control produced a second compact bubble state, kept 138 px reserved, and visibly reduced the character instead of clearing the message.
- Fix: user-facing close behavior is now independent from remote-message deletion. Persistent status messages can be hidden locally without mutating their source data, while dismissible event messages continue to notify their queue owner.
- Fix: a one-message queue renders as a direct single-message surface with × and a downward `隐藏桌宠消息` control. Both actions remove the entire bubble and release all dialog space; expand/collapse controls remain exclusive to queues with two or more messages.
- Browser evidence before action: one visible single-message card, a top-right ×, a down control, 134 px reserved space, and a 156 px character region.
- Browser evidence after action: no bubble or message controls, no `has-dialog` state, 0 px reserved space, and a 290 px character region.
- Focused comparison: `message-single-hide-comparison.png` places the two reported states beside the corrected visible and hidden states. The character artwork differs between the packaged report and draft gallery, so this pass judges the requested control visibility, bubble lifecycle, and occupied-space behavior rather than character identity.
- Browser console errors checked after both × and down-control flows: none.
- Automated verification: 305 total tests passed (151 package tests and 154 desktop tests); the desktop production build passed.

## Findings

- No blocking findings. The latest focused comparisons confirm a top-right × on every active message, a collapsed-only `下一条` for multi-message queues, and complete bubble removal with character-space restoration for single messages.

## Follow-up Polish

- P3: if a future message type includes completion metadata, add the reference-style status icon as a data-driven accessory rather than decorating every companion message.

final result: passed

---

# Character-Centered Dialog And Action-Canvas QA Addendum

## Comparison Target

- Source visual truth: `/var/folders/29/4jf7lv_x6hx7879dy9br3t8w0000gn/T/codex-clipboard-419b7c04-dcc9-4855-8391-a712d6d7a7f8.png`
- Intended implementation state: `?view=pet`, one visible message, dialog centered over the character, with compact/dialog windows at 260px and notification windows at 300px.
- Live preview URL: `http://192.168.1.61:4173/?view=pet`

## Viewport And Normalization

- Source pixels: 473 × 1018.
- Production CSS window sizes: compact 260 × 310, dialog 260 × 420, notification 300 × 520 at scale 1.
- The 192px dialog is centered using `left: 50%` plus an independent `translate: -50% 0`, so message transition transforms do not move the shared character/dialog center line.
- The 260px compact width exceeds the 242px minimum needed to contain a 3:4 canvas at the 290px compact character height including window padding. The 300px notification width exceeds the 299px minimum needed at the 366px single-message notification character height.

## Verification Completed

- Automated behavior: all 43 `PetWindow.test.tsx` tests pass.
- TypeScript: passed.
- Frontend production build: passed.
- Change analyzer and `git diff --check`: passed.
- Documentation: README and DESIGN updated for centered dialogs, 260/300px window modes, and transparent hit testing.

## Verification Blocker

- The in-app browser control transport disconnected before the revised implementation could be captured.
- A fallback native Tauri debug launch was attempted twice; macOS left Cargo build-script processes in uninterruptible wait, so no reliable revised native-window screenshot could be produced in this pass.
- The Vite preview remains live for manual inspection, but this QA addendum does not treat server availability or build success as visual evidence.

## Findings

- Source issue addressed in code: the dialog was aligned to the viewport's right edge rather than the character center.
- Source issue addressed in code: 176/204px native widths could clip the 3:4 video canvas during taller or lateral actions.
- Visual confirmation of the revised state remains required before packaging.

final result: blocked

---

# Close Icon And Right-Side Spacing QA Addendum

## Comparison Target

- Source visual truth: `/var/folders/29/4jf7lv_x6hx7879dy9br3t8w0000gn/T/codex-clipboard-886735e9-36aa-4ecb-8c62-72c9537251ee.png`
- Browser-rendered implementation: `design-qa-assets/pet-dialog-close-icon-after.png`
- Focused normalized comparison: `design-qa-assets/pet-dialog-close-icon-comparison.png`
- Browser URL/state: `?view=pet`, single visible dialog message with its top-right close action.

## Viewport And Normalization

- Source pixels: 384 × 1007, captured from the native floating pet at a higher display density.
- Browser implementation pixels: 240 × 520 at device pixel ratio 1. The in-app browser enforces a 240px minimum width; the production native dialog window remains 204px wide.
- Focused comparison: the source's 384 × 280 top dialog region is compared with the implementation's 192 × 140 bubble crop enlarged to 384 × 280. This normalizes the approximately 2× native source density and compares the dialog rather than the surrounding character frame.
- Full-view evidence: both the complete source capture and the complete 240 × 520 implementation window were opened and inspected before the focused crop was produced.
- Focused evidence was required because the requested change concerns the close icon and the text width immediately beside it.

## Required Fidelity Surfaces

- Fonts and typography: the existing product font stack, label weight, body size, and line height remain unchanged. Body lines now use the full content width instead of inheriting a close-button column.
- Spacing and layout rhythm: active bubbles retain 14px horizontal padding. Only the title reserves 24px for the close icon; the body no longer reserves the previous 42px right inset. The icon moves from 6px to 1px from the bubble top.
- Colors and visual tokens: the close action keeps the existing muted/hover foreground colors but removes its visible surface fill and blur, producing an icon-only appearance.
- Image quality and asset fidelity: character and video rendering are unchanged. The implementation evidence uses the existing browser preview asset pipeline.
- Copy and content: the browser fixture uses a different companion message from the user's native capture; wrapping width and close-control placement are the comparison targets.

## Comparison History

- P1 reported state: the close control reserved a 42px right column through the full active bubble, causing long body copy to wrap early and leave a conspicuous blank strip.
- P2 reported state: the close control read as a separate button surface and sat lower than requested.
- Fix: reduced the bubble-wide right padding to 14px, added a 24px title-only inset, removed the close button background/blur, increased the X glyph to 15px, and moved its hit area 5px upward.
- Post-fix visual evidence: the normalized comparison shows body text extending beneath the icon's column while the X remains isolated at the upper-right edge without overlapping the title.
- Interaction evidence: activating the icon removes the message, leaving zero close controls; reloading restores the preview. Browser console errors: none.
- Automated verification: all 43 `PetWindow.test.tsx` tests pass, desktop TypeScript checking passes, and `git diff --check` passes.

## Findings

- No actionable P0, P1, or P2 differences remain for the requested right-side spacing and icon-only close control.

## Follow-up Polish

- P3 from this pass is superseded by the later 260/300px character-canvas change, which still requires a revised native or browser-rendered capture.

final result: passed

## Latest QA Status

The most recent change is the character-centered 260/300px window strategy documented above. Its automated checks pass, but revised visual evidence is not available because browser control disconnected and the native debug build remained blocked in Cargo build-script wait. Packaging must wait for a fresh preview screenshot or restored browser capture.

---

# Task Definition And Codex Planning QA Addendum

## Comparison Target

- Source visual truth: `/var/folders/29/4jf7lv_x6hx7879dy9br3t8w0000gn/T/codex-clipboard-8018fe32-84f3-4ab2-95b4-204c9fa8bc1d.png`
- Normalized source capture: `design-qa-assets/task-definition-source-normalized.png`
- Browser-rendered implementation: `design-qa-assets/task-definition-implementation.png`
- Side-by-side comparison evidence: `design-qa-assets/task-definition-comparison.png`
- Browser URL: `http://127.0.0.1:1420/`

## Viewport And Normalization

- Source pixels: 1061 × 1521, matching an approximately 530 × 760 CSS viewport at 2× display density.
- Source normalization: downsampled to 530 × 760 pixels before comparison.
- Implementation viewport: 530 × 760 CSS px; browser device pixel ratio 2. The Browser screenshot API returned a normalized 530 × 760 image.
- Comparison canvas: 1140 × 760 pixels, placing the normalized source and implementation in one side-by-side input.
- State difference is intentional: the source shows the pre-change editor with an expanded Codex section; the implementation introduces the requested execution-definition section and keeps Codex as a collapsible workbench. The comparison therefore judges continuity of hierarchy, tokens, density, and control styling rather than claiming pixel identity for newly added content.

## Primary Interactions Tested

- Opened an existing task and confirmed visible, editable `任务说明` and numbered `验收标准` fields.
- Triggered `AI 补齐`; the browser preview filled one description and two acceptance criteria, enabling `保存为待执行`.
- Added a Codex project and confirmed both `去 Codex 规划` and `保存并开始 Codex` became enabled when their prerequisites were satisfied.
- Cleared the definition and entered Codex planning. The task remained in the `待定义` column and displayed `正在规划`; it did not enter `AI 处理中` or `等待验收`.
- Confirmed the planning task reused a tracked Codex project and exposed `追加要求`, `中断`, and `查看进度` actions.
- Browser console warnings/errors checked: none.

## Required Fidelity Surfaces

- Fonts and typography: the existing system font stack, 12–17 px hierarchy, compact captions, and control weights are preserved. New section headings and helper copy match the editor's existing optical weight and line-height.
- Spacing and layout rhythm: the new definition card uses the same 12 px internal rhythm, existing radius tokens, paired-field alignment, and sticky footer behavior. At the normalized mobile-width viewport, controls remain inside the modal without horizontal overflow.
- Colors and visual tokens: new controls reuse `--accent`, `--accent-soft`, `--surface`, `--fill`, `--line`, and existing muted text tokens. AI, planning, ready, and execution actions remain semantically distinguishable without introducing a foreign palette.
- Image quality and asset fidelity: this task editor contains no custom raster artwork. Existing Lucide vector icons remain sharp at the normalized viewport; no source imagery was replaced or approximated.
- Copy and content: labels distinguish `执行定义`, `Codex 规划`, and true execution. Helper copy explicitly explains that planning binds the current task and that later execution reuses the same main Codex session.

## Comparison History

### Initial finding

- P1: the pre-change editor exposed neither editable task-definition fields nor a way to start a planning-only Codex turn, so users could not complete the `待定义 → 待执行` transition from this screen.
- P1: the existing controller projected every completed Codex turn into `等待验收`, which would misclassify planning as delivery.

### Fixes applied

- Added an execution-definition card with description, editable acceptance criteria, add/remove controls, and AI completion.
- Added `保存为待执行`, `去 Codex 规划`, and `保存并开始 Codex` with explicit prerequisite gating.
- Added planning/execution mode to Codex bindings and runtimes. Planning completion no longer projects delivery terminal state or sends the execution-complete notification.
- Kept planning activity in the `待定义` column with planning-specific runtime labels; true execution continues to use `AI 处理中` and `等待验收`.

### Post-fix evidence

- The normalized implementation preserves the source editor's visual language while making the new definition step the primary content between scheduling basics and Codex settings.
- Browser interaction confirmed that incomplete definitions can enter planning, while execution stays disabled until acceptance criteria and a Codex project are present.
- No actionable P0, P1, or P2 visual or interaction findings remain for this change.

## Findings

- No blocking findings. The added section increases vertical density as required by the new workflow, but remains scrollable, legible, and visually consistent with the source editor.

## Follow-up Polish

- P3: a future iteration could add a compact completion indicator such as `2 条标准已填写` to the collapsed Codex summary, but it is not needed for the current workflow.

final result: passed

final result: blocked
