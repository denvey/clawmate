# 需求交付：xinmo-task-codex-project-binding

<!-- openatdd:delivery -->
## 状态与合并建议

- 状态：已验收
- 合并建议：不可合并：存在计划外变更

## 交付结论

自动验证已完成，验证 epoch 为 6。

## 人工验收入口

本次没有阻塞的 MANUAL 或 ASSISTED 项，无需人工重复自动测试。

## Reviewer 重点

- 范围漂移：.agents/skills/xinmo-workflow/SKILL.md, .agents/skills/xinmo-workflow/agents/openai.yaml, .cargo/config.toml, .codex, .github/workflows/ci.yml, .github/workflows/desktop-release.yml, .gitignore, .impeccable.md, .openatdd/authorization-xinmo-codex-session-controller-dnd.json, .openatdd/authorization-xinmo-execution-board-gantt-beta.json, .openatdd/authorization-xinmo-task-codex-project-binding.json, .openatdd/config.yaml, .openatdd/environments/local.yaml, .openatdd/environments/observations.json, .openatdd/knowledge/graph.json, .openatdd/knowledge/invariants.md, .openatdd/knowledge/project.md, .openatdd/memory/index.json, .openatdd/memory/invariants.md, .openatdd/reverification/index.json, .openatdd/tasks/configurable-motivation-rulesets/acceptance.md, .openatdd/tasks/configurable-motivation-rulesets/context.json, .openatdd/tasks/configurable-motivation-rulesets/evidence/finalize/epoch-2/batch-journey-default-compatibility-journey.md, .openatdd/tasks/configurable-motivation-rulesets/evidence/finalize/epoch-2/batch-journey-rules-tool-journey.md, .openatdd/tasks/configurable-motivation-rulesets/evidence/finalize/epoch-2/check-broad-all-tests.md, .openatdd/tasks/configurable-motivation-rulesets/evidence/finalize/epoch-2/check-broad-all-typechecks.md, .openatdd/tasks/configurable-motivation-rulesets/evidence/finalize/epoch-2/check-broad-plugin-consistency.md, .openatdd/tasks/configurable-motivation-rulesets/evidence/finalize/epoch-2/check-focused-rules-domain-tests.md, .openatdd/tasks/configurable-motivation-rulesets/evidence/finalize/epoch-2/check-module-motivation-module-tests.md, .openatdd/tasks/configurable-motivation-rulesets/finalization-snapshot.json, .openatdd/tasks/configurable-motivation-rulesets/finalization.json, .openatdd/tasks/configurable-motivation-rulesets/finalization.manifest.json, .openatdd/tasks/configurable-motivation-rulesets/finalize-preview.json, .openatdd/tasks/configurable-motivation-rulesets/finalize-result.json, .openatdd/tasks/configurable-motivation-rulesets/handoff.json, .openatdd/tasks/configurable-motivation-rulesets/issues.md, .openatdd/tasks/configurable-motivation-rulesets/notification.md, .openatdd/tasks/configurable-motivation-rulesets/preflight.json, .openatdd/tasks/configurable-motivation-rulesets/preview/plugin-manifest-smoke.md, .openatdd/tasks/configurable-motivation-rulesets/report.md, .openatdd/tasks/configurable-motivation-rulesets/report.preview.md, .openatdd/tasks/configurable-motivation-rulesets/solution.md, .openatdd/tasks/configurable-motivation-rulesets/state.json, .openatdd/tasks/configurable-motivation-rulesets/uat-plan.json, .openatdd/tasks/xinmo-codex-session-controller-dnd/finalization.manifest.json, .openatdd/tasks/xinmo-execution-board-gantt-beta/finalization.manifest.json, AGENTS.md, CLAUDE.md, README.md, apps/xinmo-desktop/DESIGN.md, apps/xinmo-desktop/README.md, apps/xinmo-desktop/app-icon.png, apps/xinmo-desktop/index.html, apps/xinmo-desktop/package.json, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/attention-poster.webp, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/confirm-poster.webp, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/dunhuang-reward-poster.webp, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/encourage-poster.webp, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/exit-left-poster.webp, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/idle-look-poster.webp, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/idle-poster.webp, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/idle-sway-poster.webp, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha-hit/idle.mask, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/attention.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/confirm.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/dunhuang-reward.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/encourage.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/exit-left.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/idle-look.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/idle-sway.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/idle.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/latin-reward.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-admire-outfit.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-afternoon-stretch.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-apple-show.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-bedtime-reminder.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-bored-fidget.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-calm-down.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-caught-daydreaming.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-caught-watching.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-check-time.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-dance-mistake.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-dance-retry.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-distant-daydream.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-doze-startle.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-evening-care.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-evening-music.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-evening-relax.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-grooming.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-happy-thought.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-headphones.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-humming-sway.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-message-surprise.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-milk-tea.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-morning-greeting.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-morning-wake.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-morning-water.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-observe-working.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-phone-smile.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-planning.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-playful-kiss.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-reading.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-review-day.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-self-comfort.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-wrap-up.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/miss-you.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/pat-shy.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/playful-show.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/remind.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/reward/reward-extra-01.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/reward/reward-extra-02.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/reward/reward-extra-03.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/reward/reward-extra-04.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/reward/reward-extra-05.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/reward/reward-extra-06.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/reward/reward-extra-07.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/reward/reward-extra-08.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/reward/reward-extra-09.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/reward/reward-extra-10.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/reward/reward-extra-11.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/reward/reward-extra-12.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/reward/reward-extra-13.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/reward/reward-extra-14.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/reward/reward-extra-15.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/reward/reward-extra-16.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/reward/reward-extra-17.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/reward/reward-extra-18.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/sleepy.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/stretch.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/walk-loop.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/wave.mov, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/miss-you-poster.webp, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/remind-poster.webp, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/sleepy-poster.webp, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/stretch-poster.webp, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/success-poster.webp, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/walk-loop-poster.webp, apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/wave-poster.webp, apps/xinmo-desktop/public/pets/yunji-campus-h3/pet.json, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/attention.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/confirm.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/dunhuang-reward.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/encourage.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/exit-left.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/flirt-close.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/idle-look.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/idle-sway.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/idle.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/latin-reward.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-admire-outfit.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-afternoon-stretch.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-apple-show.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-bedtime-reminder.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-bored-fidget.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-calm-down.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-caught-daydreaming.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-caught-watching.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-check-time.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-dance-mistake.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-dance-retry.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-distant-daydream.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-doze-startle.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-evening-care.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-evening-music.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-evening-relax.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-grooming.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-happy-thought.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-headphones.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-humming-sway.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-message-surprise.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-milk-tea.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-morning-greeting.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-morning-wake.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-morning-water.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-observe-working.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-phone-smile.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-planning.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-playful-kiss.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-reading.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-review-day.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-self-comfort.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-wrap-up.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/miss-you.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/pat-shy.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/playful-show.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/remind.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/reward/reward-extra-01.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/reward/reward-extra-02.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/reward/reward-extra-03.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/reward/reward-extra-04.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/reward/reward-extra-05.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/reward/reward-extra-06.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/reward/reward-extra-07.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/reward/reward-extra-08.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/reward/reward-extra-09.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/reward/reward-extra-10.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/reward/reward-extra-11.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/reward/reward-extra-12.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/reward/reward-extra-13.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/reward/reward-extra-14.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/reward/reward-extra-15.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/reward/reward-extra-16.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/reward/reward-extra-17.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/reward/reward-extra-18.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/sleepy.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/stretch.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/success.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/walk-loop.mp4, apps/xinmo-desktop/public/pets/yunji-campus-h3/video/wave.mp4, apps/xinmo-desktop/public/pets/yunji-campus-realistic/closeup-sheets/attention.webp, apps/xinmo-desktop/public/pets/yunji-campus-realistic/closeup-sheets/encourage.webp, apps/xinmo-desktop/public/pets/yunji-campus-realistic/closeup-sheets/remind.webp, apps/xinmo-desktop/public/pets/yunji-campus-realistic/closeup-sheets/wave.webp, apps/xinmo-desktop/public/pets/yunji-campus-realistic/motion/attention-live-24fps.webp, apps/xinmo-desktop/public/pets/yunji-campus-realistic/motion/attention-live-poster.webp, apps/xinmo-desktop/public/pets/yunji-campus-realistic/motion/break-live-24fps.webp, apps/xinmo-desktop/public/pets/yunji-campus-realistic/motion/break-live-poster.webp, apps/xinmo-desktop/public/pets/yunji-campus-realistic/motion/encourage-live-24fps.webp, apps/xinmo-desktop/public/pets/yunji-campus-realistic/motion/encourage-live-poster.webp, apps/xinmo-desktop/public/pets/yunji-campus-realistic/motion/exit-live-24fps.webp, apps/xinmo-desktop/public/pets/yunji-campus-realistic/motion/idle-live-24fps.webp, apps/xinmo-desktop/public/pets/yunji-campus-realistic/motion/idle-live-poster.webp, apps/xinmo-desktop/public/pets/yunji-campus-realistic/motion/remind-live-24fps.webp, apps/xinmo-desktop/public/pets/yunji-campus-realistic/motion/remind-live-poster.webp, apps/xinmo-desktop/public/pets/yunji-campus-realistic/pet.json, apps/xinmo-desktop/public/pets/yunji-campus-realistic/spritesheet.webp, apps/xinmo-desktop/public/pets/yunji-campus-realistic/video/attention.mp4, apps/xinmo-desktop/public/pets/yunji-campus-realistic/video/break.mp4, apps/xinmo-desktop/public/pets/yunji-campus-realistic/video/encourage.mp4, apps/xinmo-desktop/public/pets/yunji-campus-realistic/video/exit.mp4, apps/xinmo-desktop/public/pets/yunji-campus-realistic/video/idle.mp4, apps/xinmo-desktop/public/pets/yunji-campus-realistic/video/remind.mp4, apps/xinmo-desktop/public/pets/yunji-campus-realistic/video/wave.mp4, apps/xinmo-desktop/scripts/build-h3-macos-alpha.mjs, apps/xinmo-desktop/src-tauri/Cargo.lock, apps/xinmo-desktop/src-tauri/Cargo.toml, apps/xinmo-desktop/src-tauri/Info.plist, apps/xinmo-desktop/src-tauri/build.rs, apps/xinmo-desktop/src-tauri/capabilities/default.json, apps/xinmo-desktop/src-tauri/gen/schemas/acl-manifests.json, apps/xinmo-desktop/src-tauri/gen/schemas/capabilities.json, apps/xinmo-desktop/src-tauri/gen/schemas/desktop-schema.json, apps/xinmo-desktop/src-tauri/gen/schemas/macOS-schema.json, apps/xinmo-desktop/src-tauri/icons/128x128.png, apps/xinmo-desktop/src-tauri/icons/128x128@2x.png, apps/xinmo-desktop/src-tauri/icons/32x32.png, apps/xinmo-desktop/src-tauri/icons/64x64.png, apps/xinmo-desktop/src-tauri/icons/Square107x107Logo.png, apps/xinmo-desktop/src-tauri/icons/Square142x142Logo.png, apps/xinmo-desktop/src-tauri/icons/Square150x150Logo.png, apps/xinmo-desktop/src-tauri/icons/Square284x284Logo.png, apps/xinmo-desktop/src-tauri/icons/Square30x30Logo.png, apps/xinmo-desktop/src-tauri/icons/Square310x310Logo.png, apps/xinmo-desktop/src-tauri/icons/Square44x44Logo.png, apps/xinmo-desktop/src-tauri/icons/Square71x71Logo.png, apps/xinmo-desktop/src-tauri/icons/Square89x89Logo.png, apps/xinmo-desktop/src-tauri/icons/StoreLogo.png, apps/xinmo-desktop/src-tauri/icons/android/mipmap-anydpi-v26/ic_launcher.xml, apps/xinmo-desktop/src-tauri/icons/android/mipmap-hdpi/ic_launcher.png, apps/xinmo-desktop/src-tauri/icons/android/mipmap-hdpi/ic_launcher_foreground.png, apps/xinmo-desktop/src-tauri/icons/android/mipmap-hdpi/ic_launcher_round.png, apps/xinmo-desktop/src-tauri/icons/android/mipmap-mdpi/ic_launcher.png, apps/xinmo-desktop/src-tauri/icons/android/mipmap-mdpi/ic_launcher_foreground.png, apps/xinmo-desktop/src-tauri/icons/android/mipmap-mdpi/ic_launcher_round.png, apps/xinmo-desktop/src-tauri/icons/android/mipmap-xhdpi/ic_launcher.png, apps/xinmo-desktop/src-tauri/icons/android/mipmap-xhdpi/ic_launcher_foreground.png, apps/xinmo-desktop/src-tauri/icons/android/mipmap-xhdpi/ic_launcher_round.png, apps/xinmo-desktop/src-tauri/icons/android/mipmap-xxhdpi/ic_launcher.png, apps/xinmo-desktop/src-tauri/icons/android/mipmap-xxhdpi/ic_launcher_foreground.png, apps/xinmo-desktop/src-tauri/icons/android/mipmap-xxhdpi/ic_launcher_round.png, apps/xinmo-desktop/src-tauri/icons/android/mipmap-xxxhdpi/ic_launcher.png, apps/xinmo-desktop/src-tauri/icons/android/mipmap-xxxhdpi/ic_launcher_foreground.png, apps/xinmo-desktop/src-tauri/icons/android/mipmap-xxxhdpi/ic_launcher_round.png, apps/xinmo-desktop/src-tauri/icons/android/values/ic_launcher_background.xml, apps/xinmo-desktop/src-tauri/icons/icon.icns, apps/xinmo-desktop/src-tauri/icons/icon.ico, apps/xinmo-desktop/src-tauri/icons/icon.png, apps/xinmo-desktop/src-tauri/icons/ios/AppIcon-20x20@1x.png, apps/xinmo-desktop/src-tauri/icons/ios/AppIcon-20x20@2x-1.png, apps/xinmo-desktop/src-tauri/icons/ios/AppIcon-20x20@2x.png, apps/xinmo-desktop/src-tauri/icons/ios/AppIcon-20x20@3x.png, apps/xinmo-desktop/src-tauri/icons/ios/AppIcon-29x29@1x.png, apps/xinmo-desktop/src-tauri/icons/ios/AppIcon-29x29@2x-1.png, apps/xinmo-desktop/src-tauri/icons/ios/AppIcon-29x29@2x.png, apps/xinmo-desktop/src-tauri/icons/ios/AppIcon-29x29@3x.png, apps/xinmo-desktop/src-tauri/icons/ios/AppIcon-40x40@1x.png, apps/xinmo-desktop/src-tauri/icons/ios/AppIcon-40x40@2x-1.png, apps/xinmo-desktop/src-tauri/icons/ios/AppIcon-40x40@2x.png, apps/xinmo-desktop/src-tauri/icons/ios/AppIcon-40x40@3x.png, apps/xinmo-desktop/src-tauri/icons/ios/AppIcon-512@2x.png, apps/xinmo-desktop/src-tauri/icons/ios/AppIcon-60x60@2x.png, apps/xinmo-desktop/src-tauri/icons/ios/AppIcon-60x60@3x.png, apps/xinmo-desktop/src-tauri/icons/ios/AppIcon-76x76@1x.png, apps/xinmo-desktop/src-tauri/icons/ios/AppIcon-76x76@2x.png, apps/xinmo-desktop/src-tauri/icons/ios/AppIcon-83.5x83.5@2x.png, apps/xinmo-desktop/src-tauri/icons/tray-brand.rgba, apps/xinmo-desktop/src-tauri/migrations/0001_init.sql, apps/xinmo-desktop/src-tauri/tauri.conf.json, apps/xinmo-desktop/tsconfig.json, apps/xinmo-desktop/vite.config.ts, bin/aliyun-clone.cjs, bin/clawmate.cjs, design-qa-assets/message-single-close-hide-final.png, design-qa-assets/message-single-hidden-character-restored.png, design-qa-assets/message-single-hide-comparison.png, design-qa-assets/message-single-reference-collapsed-shrunk-character.png, design-qa-assets/message-single-reference-expanded-no-close.png, design-qa-assets/message-stack-before.png, design-qa-assets/message-stack-clarified-interactions.png, design-qa-assets/message-stack-collapsed-final.png, design-qa-assets/message-stack-collapsed-next-close.png, design-qa-assets/message-stack-collapsed-no-overlap.png, design-qa-assets/message-stack-comparison-v2.png, design-qa-assets/message-stack-expanded-close-only.png, design-qa-assets/message-stack-expanded-final.png, design-qa-assets/message-stack-expanded-no-overlap.png, design-qa-assets/message-stack-expanded-original-action.png, design-qa-assets/message-stack-expanded-v2.png, design-qa-assets/message-stack-full-collapsed-final.png, design-qa-assets/message-stack-full-collapsed-no-overlap.png, design-qa-assets/message-stack-full-expanded-final.png, design-qa-assets/message-stack-full-expanded-no-overlap.png, design-qa-assets/message-stack-issues-before-v2.png, design-qa-assets/message-stack-next-close-comparison.png, design-qa-assets/message-stack-next-close-states.png, design-qa-assets/message-stack-no-overlap-comparison.png, design-qa-assets/message-stack-qa-comparison.png, design-qa-assets/message-stack-reference-collapsed.png, design-qa-assets/message-stack-reference-covering-collapsed.png, design-qa-assets/message-stack-reference-covering-expanded.png, design-qa-assets/message-stack-reference-no-dismiss-collapsed.png, design-qa-assets/message-stack-reference-passive-action-expanded.png, design-qa-assets/message-stack-reference.png, design-qa-assets/message-stack-stacked-close-only.png, design-qa-assets/message-stack-viewport-collapsed-next-close.png, design-qa-assets/message-stack-viewport-expanded-close-only.png, design-qa-assets/message-stack-viewport-next-entering.png, design-qa-assets/message-stack-viewport-next-exiting.png, design-qa-assets/pet-dialog-close-icon-after.png, design-qa-assets/pet-dialog-close-icon-comparison.png, design-qa-assets/pet-dialog-full-page.png, design-qa-assets/pet-dialog-implementation-focus.png, design-qa-assets/pet-dialog-reference-focus.png, design-qa.md, doc/API申请文档.md, doc/README.en.md, doc/agent-capabilities.md, doc/images/demo/1.jpg, doc/images/demo/10.jpg, doc/images/demo/2.jpg, doc/images/demo/3.jpg, doc/images/demo/4.jpg, doc/images/demo/5.jpg, doc/images/demo/6.jpg, doc/images/demo/7.jpg, doc/images/demo/8.jpg, doc/images/demo/9.jpg, doc/images/demo/README.md, doc/images/demo/demo1.png, doc/images/demo/demo2.png, doc/images/image-20260217110923077.png, doc/images/image-20260217111002297.png, doc/images/p0.png, doc/images/p1.png, doc/images/sponsors/atlas-cloud.svg, doc/multi-agent-design.md, doc/multi-platform-agent-design.md, openspec/changes/add-clawmate-companion-tts/.openspec.yaml, openspec/changes/add-clawmate-companion-tts/design.md, openspec/changes/add-clawmate-companion-tts/proposal.md, openspec/changes/add-clawmate-companion-tts/specs/clawmate-companion-tts/spec.md, openspec/changes/add-clawmate-companion-tts/tasks.md, openspec/changes/add-clawmate-multi-agent-support/design.md, openspec/changes/add-clawmate-multi-agent-support/design.zh.md, openspec/changes/add-clawmate-multi-agent-support/proposal.md, openspec/changes/add-clawmate-multi-agent-support/proposal.zh.md, openspec/changes/add-clawmate-multi-agent-support/specs/clawmate-companion-multi-agent/spec.md, openspec/changes/add-clawmate-multi-agent-support/specs/clawmate-companion-multi-agent/spec.zh.md, openspec/changes/add-clawmate-multi-agent-support/tasks.md, openspec/changes/add-clawmate-multi-agent-support/tasks.zh.md, openspec/changes/add-companion-engagement/design.md, openspec/changes/add-companion-engagement/proposal.md, openspec/changes/add-companion-engagement/specs/companion-engagement/spec.md, openspec/changes/add-companion-engagement/tasks.md, openspec/changes/add-companion-presence/design.md, openspec/changes/add-companion-presence/proposal.md, openspec/changes/add-companion-presence/specs/companion-presence/spec.md, openspec/changes/add-companion-presence/tasks.md, openspec/changes/add-daily-accountability/design.md, openspec/changes/add-daily-accountability/proposal.md, openspec/changes/add-daily-accountability/tasks.md, openspec/changes/add-desktop-release-pipeline/design.md, openspec/changes/add-desktop-release-pipeline/proposal.md, openspec/changes/add-desktop-release-pipeline/tasks.md, openspec/changes/add-desktop-task-management/design.md, openspec/changes/add-desktop-task-management/proposal.md, openspec/changes/add-desktop-task-management/tasks.md, openspec/changes/add-gemini-image-sdk-support/.openspec.yaml, openspec/changes/add-gemini-image-sdk-support/design.md, openspec/changes/add-gemini-image-sdk-support/proposal.md, openspec/changes/add-gemini-image-sdk-support/specs/gemini-cli-setup/spec.md, openspec/changes/add-gemini-image-sdk-support/specs/gemini-image-provider/spec.md, openspec/changes/add-gemini-image-sdk-support/tasks.md, openspec/changes/add-scheduled-supervision/design.md, openspec/changes/add-scheduled-supervision/proposal.md, openspec/changes/add-scheduled-supervision/tasks.md, openspec/changes/add-xinmo-codex-session-controller/design.md, openspec/changes/add-xinmo-codex-session-controller/proposal.md, openspec/changes/add-xinmo-codex-session-controller/specs/xinmo-codex-session-controller/spec.md, openspec/changes/add-xinmo-codex-session-controller/tasks.md, openspec/changes/add-xinmo-execution-board-gantt-beta/design.md, openspec/changes/add-xinmo-execution-board-gantt-beta/proposal.md, openspec/changes/add-xinmo-execution-board-gantt-beta/specs/xinmo-execution-board-gantt/spec.md, openspec/changes/add-xinmo-execution-board-gantt-beta/tasks.md, openspec/changes/add-xinmo-productivity-core/design.md, openspec/changes/add-xinmo-productivity-core/proposal.md, openspec/changes/add-xinmo-productivity-core/tasks.md, openspec/changes/refactor-today-flow-and-sync/design.md, openspec/changes/refactor-today-flow-and-sync/proposal.md, openspec/changes/refactor-today-flow-and-sync/tasks.md, openspec/config.yaml, package-lock.json, package.json, packages/clawmate-companion/config/clawmate.config.json, packages/clawmate-companion/docs/tts-integration-checklist.md, packages/clawmate-companion/docs/tts-smart-voice-strategy.md, packages/clawmate-companion/docs/tts-v1-spec-proposal.md, packages/clawmate-companion/docs/xinmo-architecture.md, packages/clawmate-companion/index.ts, packages/clawmate-companion/openclaw.plugin.json, packages/clawmate-companion/package.json, packages/clawmate-companion/scripts/check-manifest-id.mjs, packages/clawmate-companion/scripts/probe-aliyun-clone-tts.ts, packages/clawmate-companion/scripts/probe-qwen-tts.ts, packages/clawmate-companion/skills/clawmate-companion-tts/SKILL.md, packages/clawmate-companion/skills/clawmate-companion-tts/SKILL.zh.md, packages/clawmate-companion/skills/clawmate-companion/SKILL.md, packages/clawmate-companion/skills/clawmate-companion/SKILL.zh.md, packages/clawmate-companion/skills/clawmate-companion/assets/characters/brooke-anime/README.md, packages/clawmate-companion/skills/clawmate-companion/assets/characters/brooke-anime/character-prompt.md, packages/clawmate-companion/skills/clawmate-companion/assets/characters/brooke-anime/images/reference.png, packages/clawmate-companion/skills/clawmate-companion/assets/characters/brooke-anime/meta.json, packages/clawmate-companion/skills/clawmate-companion/assets/characters/brooke/README.md, packages/clawmate-companion/skills/clawmate-companion/assets/characters/brooke/character-prompt.md, packages/clawmate-companion/skills/clawmate-companion/assets/characters/brooke/images/reference.png, packages/clawmate-companion/skills/clawmate-companion/assets/characters/brooke/meta.json, packages/clawmate-companion/skills/clawmate-companion/assets/characters/brooke/phone.png, packages/clawmate-companion/skills/clawmate-companion/assets/characters/brooke/reference copy.png, packages/clawmate-companion/skills/clawmate-companion/assets/characters/brooke/reference.png, packages/clawmate-companion/skills/clawmate-companion/assets/characters/brooke/reference1.png, packages/clawmate-companion/skills/clawmate-companion/scripts/probe-modelscope-async.ts, packages/clawmate-companion/skills/clawmate-companion/scripts/probe-openai-edits.ts, packages/clawmate-companion/skills/xinmo-productivity/SKILL.md, packages/clawmate-companion/skills/xinmo-productivity/SKILL.zh.md, packages/clawmate-companion/src/core/character-creator.ts, packages/clawmate-companion/src/core/characters.ts, packages/clawmate-companion/src/core/companion-presence.test.ts, packages/clawmate-companion/src/core/companion-presence.ts, packages/clawmate-companion/src/core/companion-state.test.ts, packages/clawmate-companion/src/core/companion-state.ts, packages/clawmate-companion/src/core/companion-test.test.ts, packages/clawmate-companion/src/core/companion-test.ts, packages/clawmate-companion/src/core/config.ts, packages/clawmate-companion/src/core/errors.ts, packages/clawmate-companion/src/core/logger.ts, packages/clawmate-companion/src/core/openclaw-paths.ts, packages/clawmate-companion/src/core/pipeline.ts, packages/clawmate-companion/src/core/prepare.ts, packages/clawmate-companion/src/core/providers/dashscope-aliyun.ts, packages/clawmate-companion/src/core/providers/env.ts, packages/clawmate-companion/src/core/providers/fal.ts, packages/clawmate-companion/src/core/providers/gemini.ts, packages/clawmate-companion/src/core/providers/http-async.ts, packages/clawmate-companion/src/core/providers/mock.ts, packages/clawmate-companion/src/core/providers/modelscope.ts, packages/clawmate-companion/src/core/providers/openai-compatible.ts, packages/clawmate-companion/src/core/providers/registry.ts, packages/clawmate-companion/src/core/providers/shared.ts, packages/clawmate-companion/src/core/providers/volcengine-ark.ts, packages/clawmate-companion/src/core/router.ts, packages/clawmate-companion/src/core/sticker.test.ts, packages/clawmate-companion/src/core/sticker.ts, packages/clawmate-companion/src/core/time-state.ts, packages/clawmate-companion/src/core/tts.ts, packages/clawmate-companion/src/core/tts/aliyun-clone.ts, packages/clawmate-companion/src/core/tts/aliyun.ts, packages/clawmate-companion/src/core/tts/ffmpeg.ts, packages/clawmate-companion/src/core/types.ts, packages/clawmate-companion/src/core/world-state.test.ts, packages/clawmate-companion/src/core/world-state.ts, packages/clawmate-companion/src/installer-config.test.ts, packages/clawmate-companion/src/plugin-productivity.test.ts, packages/clawmate-companion/src/plugin.ts, pnpm-lock.yaml, scripts/release.mjs, tsconfig.json, .openatdd/finalization.json
- 未完成检查：无
- 回滚：还原下方实际变更文件，并删除本需求的 Git 私有运行目录。

## 实际变更与验收摘要

- D .agents/skills/xinmo-workflow/SKILL.md
- D .agents/skills/xinmo-workflow/agents/openai.yaml
- D .cargo/config.toml
- D .codex
- D .github/workflows/ci.yml
- D .github/workflows/desktop-release.yml
- D .gitignore
- D .impeccable.md
- D .openatdd/authorization-xinmo-codex-session-controller-dnd.json
- D .openatdd/authorization-xinmo-execution-board-gantt-beta.json
- D .openatdd/authorization-xinmo-task-codex-project-binding.json
- D .openatdd/config.yaml
- D .openatdd/environments/local.yaml
- D .openatdd/environments/observations.json
- D .openatdd/knowledge/graph.json
- D .openatdd/knowledge/invariants.md
- D .openatdd/knowledge/project.md
- D .openatdd/memory/index.json
- D .openatdd/memory/invariants.md
- D .openatdd/reverification/index.json
- D .openatdd/tasks/configurable-motivation-rulesets/acceptance.md
- D .openatdd/tasks/configurable-motivation-rulesets/context.json
- D .openatdd/tasks/configurable-motivation-rulesets/evidence/finalize/epoch-2/batch-journey-default-compatibility-journey.md
- D .openatdd/tasks/configurable-motivation-rulesets/evidence/finalize/epoch-2/batch-journey-rules-tool-journey.md
- D .openatdd/tasks/configurable-motivation-rulesets/evidence/finalize/epoch-2/check-broad-all-tests.md
- D .openatdd/tasks/configurable-motivation-rulesets/evidence/finalize/epoch-2/check-broad-all-typechecks.md
- D .openatdd/tasks/configurable-motivation-rulesets/evidence/finalize/epoch-2/check-broad-plugin-consistency.md
- D .openatdd/tasks/configurable-motivation-rulesets/evidence/finalize/epoch-2/check-focused-rules-domain-tests.md
- D .openatdd/tasks/configurable-motivation-rulesets/evidence/finalize/epoch-2/check-module-motivation-module-tests.md
- D .openatdd/tasks/configurable-motivation-rulesets/finalization-snapshot.json
- D .openatdd/tasks/configurable-motivation-rulesets/finalization.json
- D .openatdd/tasks/configurable-motivation-rulesets/finalization.manifest.json
- D .openatdd/tasks/configurable-motivation-rulesets/finalize-preview.json
- D .openatdd/tasks/configurable-motivation-rulesets/finalize-result.json
- D .openatdd/tasks/configurable-motivation-rulesets/handoff.json
- D .openatdd/tasks/configurable-motivation-rulesets/issues.md
- D .openatdd/tasks/configurable-motivation-rulesets/notification.md
- D .openatdd/tasks/configurable-motivation-rulesets/preflight.json
- D .openatdd/tasks/configurable-motivation-rulesets/preview/plugin-manifest-smoke.md
- D .openatdd/tasks/configurable-motivation-rulesets/report.md
- D .openatdd/tasks/configurable-motivation-rulesets/report.preview.md
- D .openatdd/tasks/configurable-motivation-rulesets/solution.md
- D .openatdd/tasks/configurable-motivation-rulesets/state.json
- D .openatdd/tasks/configurable-motivation-rulesets/uat-plan.json
- D .openatdd/tasks/xinmo-codex-session-controller-dnd/finalization.manifest.json
- D .openatdd/tasks/xinmo-execution-board-gantt-beta/finalization.manifest.json
- D AGENTS.md
- D CLAUDE.md
- D README.md
- M apps/xinmo-desktop/DESIGN.md
- M apps/xinmo-desktop/README.md
- D apps/xinmo-desktop/app-icon.png
- D apps/xinmo-desktop/index.html
- D apps/xinmo-desktop/package.json
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/attention-poster.webp
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/confirm-poster.webp
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/dunhuang-reward-poster.webp
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/encourage-poster.webp
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/exit-left-poster.webp
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/idle-look-poster.webp
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/idle-poster.webp
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/idle-sway-poster.webp
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha-hit/idle.mask
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/attention.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/confirm.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/dunhuang-reward.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/encourage.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/exit-left.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/idle-look.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/idle-sway.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/idle.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/latin-reward.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-admire-outfit.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-afternoon-stretch.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-apple-show.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-bedtime-reminder.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-bored-fidget.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-calm-down.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-caught-daydreaming.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-caught-watching.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-check-time.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-dance-mistake.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-dance-retry.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-distant-daydream.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-doze-startle.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-evening-care.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-evening-music.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-evening-relax.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-grooming.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-happy-thought.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-headphones.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-humming-sway.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-message-surprise.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-milk-tea.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-morning-greeting.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-morning-wake.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-morning-water.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-observe-working.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-phone-smile.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-planning.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-playful-kiss.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-reading.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-review-day.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-self-comfort.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/life/life-wrap-up.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/miss-you.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/pat-shy.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/playful-show.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/remind.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/reward/reward-extra-01.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/reward/reward-extra-02.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/reward/reward-extra-03.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/reward/reward-extra-04.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/reward/reward-extra-05.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/reward/reward-extra-06.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/reward/reward-extra-07.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/reward/reward-extra-08.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/reward/reward-extra-09.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/reward/reward-extra-10.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/reward/reward-extra-11.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/reward/reward-extra-12.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/reward/reward-extra-13.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/reward/reward-extra-14.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/reward/reward-extra-15.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/reward/reward-extra-16.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/reward/reward-extra-17.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/reward/reward-extra-18.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/sleepy.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/stretch.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/walk-loop.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/macos-alpha/wave.mov
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/miss-you-poster.webp
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/remind-poster.webp
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/sleepy-poster.webp
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/stretch-poster.webp
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/success-poster.webp
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/walk-loop-poster.webp
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/motion/wave-poster.webp
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/pet.json
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/attention.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/confirm.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/dunhuang-reward.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/encourage.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/exit-left.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/flirt-close.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/idle-look.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/idle-sway.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/idle.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/latin-reward.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-admire-outfit.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-afternoon-stretch.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-apple-show.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-bedtime-reminder.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-bored-fidget.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-calm-down.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-caught-daydreaming.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-caught-watching.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-check-time.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-dance-mistake.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-dance-retry.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-distant-daydream.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-doze-startle.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-evening-care.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-evening-music.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-evening-relax.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-grooming.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-happy-thought.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-headphones.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-humming-sway.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-message-surprise.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-milk-tea.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-morning-greeting.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-morning-wake.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-morning-water.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-observe-working.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-phone-smile.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-planning.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-playful-kiss.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-reading.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-review-day.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-self-comfort.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/life/life-wrap-up.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/miss-you.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/pat-shy.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/playful-show.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/remind.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/reward/reward-extra-01.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/reward/reward-extra-02.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/reward/reward-extra-03.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/reward/reward-extra-04.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/reward/reward-extra-05.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/reward/reward-extra-06.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/reward/reward-extra-07.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/reward/reward-extra-08.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/reward/reward-extra-09.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/reward/reward-extra-10.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/reward/reward-extra-11.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/reward/reward-extra-12.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/reward/reward-extra-13.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/reward/reward-extra-14.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/reward/reward-extra-15.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/reward/reward-extra-16.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/reward/reward-extra-17.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/reward/reward-extra-18.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/sleepy.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/stretch.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/success.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/walk-loop.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-h3/video/wave.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-realistic/closeup-sheets/attention.webp
- D apps/xinmo-desktop/public/pets/yunji-campus-realistic/closeup-sheets/encourage.webp
- D apps/xinmo-desktop/public/pets/yunji-campus-realistic/closeup-sheets/remind.webp
- D apps/xinmo-desktop/public/pets/yunji-campus-realistic/closeup-sheets/wave.webp
- D apps/xinmo-desktop/public/pets/yunji-campus-realistic/motion/attention-live-24fps.webp
- D apps/xinmo-desktop/public/pets/yunji-campus-realistic/motion/attention-live-poster.webp
- D apps/xinmo-desktop/public/pets/yunji-campus-realistic/motion/break-live-24fps.webp
- D apps/xinmo-desktop/public/pets/yunji-campus-realistic/motion/break-live-poster.webp
- D apps/xinmo-desktop/public/pets/yunji-campus-realistic/motion/encourage-live-24fps.webp
- D apps/xinmo-desktop/public/pets/yunji-campus-realistic/motion/encourage-live-poster.webp
- D apps/xinmo-desktop/public/pets/yunji-campus-realistic/motion/exit-live-24fps.webp
- D apps/xinmo-desktop/public/pets/yunji-campus-realistic/motion/idle-live-24fps.webp
- D apps/xinmo-desktop/public/pets/yunji-campus-realistic/motion/idle-live-poster.webp
- D apps/xinmo-desktop/public/pets/yunji-campus-realistic/motion/remind-live-24fps.webp
- D apps/xinmo-desktop/public/pets/yunji-campus-realistic/motion/remind-live-poster.webp
- D apps/xinmo-desktop/public/pets/yunji-campus-realistic/pet.json
- D apps/xinmo-desktop/public/pets/yunji-campus-realistic/spritesheet.webp
- D apps/xinmo-desktop/public/pets/yunji-campus-realistic/video/attention.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-realistic/video/break.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-realistic/video/encourage.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-realistic/video/exit.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-realistic/video/idle.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-realistic/video/remind.mp4
- D apps/xinmo-desktop/public/pets/yunji-campus-realistic/video/wave.mp4
- D apps/xinmo-desktop/scripts/build-h3-macos-alpha.mjs
- D apps/xinmo-desktop/src-tauri/Cargo.lock
- D apps/xinmo-desktop/src-tauri/Cargo.toml
- D apps/xinmo-desktop/src-tauri/Info.plist
- D apps/xinmo-desktop/src-tauri/build.rs
- D apps/xinmo-desktop/src-tauri/capabilities/default.json
- D apps/xinmo-desktop/src-tauri/gen/schemas/acl-manifests.json
- D apps/xinmo-desktop/src-tauri/gen/schemas/capabilities.json
- D apps/xinmo-desktop/src-tauri/gen/schemas/desktop-schema.json
- D apps/xinmo-desktop/src-tauri/gen/schemas/macOS-schema.json
- D apps/xinmo-desktop/src-tauri/icons/128x128.png
- D apps/xinmo-desktop/src-tauri/icons/128x128@2x.png
- D apps/xinmo-desktop/src-tauri/icons/32x32.png
- D apps/xinmo-desktop/src-tauri/icons/64x64.png
- D apps/xinmo-desktop/src-tauri/icons/Square107x107Logo.png
- D apps/xinmo-desktop/src-tauri/icons/Square142x142Logo.png
- D apps/xinmo-desktop/src-tauri/icons/Square150x150Logo.png
- D apps/xinmo-desktop/src-tauri/icons/Square284x284Logo.png
- D apps/xinmo-desktop/src-tauri/icons/Square30x30Logo.png
- D apps/xinmo-desktop/src-tauri/icons/Square310x310Logo.png
- D apps/xinmo-desktop/src-tauri/icons/Square44x44Logo.png
- D apps/xinmo-desktop/src-tauri/icons/Square71x71Logo.png
- D apps/xinmo-desktop/src-tauri/icons/Square89x89Logo.png
- D apps/xinmo-desktop/src-tauri/icons/StoreLogo.png
- D apps/xinmo-desktop/src-tauri/icons/android/mipmap-anydpi-v26/ic_launcher.xml
- D apps/xinmo-desktop/src-tauri/icons/android/mipmap-hdpi/ic_launcher.png
- D apps/xinmo-desktop/src-tauri/icons/android/mipmap-hdpi/ic_launcher_foreground.png
- D apps/xinmo-desktop/src-tauri/icons/android/mipmap-hdpi/ic_launcher_round.png
- D apps/xinmo-desktop/src-tauri/icons/android/mipmap-mdpi/ic_launcher.png
- D apps/xinmo-desktop/src-tauri/icons/android/mipmap-mdpi/ic_launcher_foreground.png
- D apps/xinmo-desktop/src-tauri/icons/android/mipmap-mdpi/ic_launcher_round.png
- D apps/xinmo-desktop/src-tauri/icons/android/mipmap-xhdpi/ic_launcher.png
- D apps/xinmo-desktop/src-tauri/icons/android/mipmap-xhdpi/ic_launcher_foreground.png
- D apps/xinmo-desktop/src-tauri/icons/android/mipmap-xhdpi/ic_launcher_round.png
- D apps/xinmo-desktop/src-tauri/icons/android/mipmap-xxhdpi/ic_launcher.png
- D apps/xinmo-desktop/src-tauri/icons/android/mipmap-xxhdpi/ic_launcher_foreground.png
- D apps/xinmo-desktop/src-tauri/icons/android/mipmap-xxhdpi/ic_launcher_round.png
- D apps/xinmo-desktop/src-tauri/icons/android/mipmap-xxxhdpi/ic_launcher.png
- D apps/xinmo-desktop/src-tauri/icons/android/mipmap-xxxhdpi/ic_launcher_foreground.png
- D apps/xinmo-desktop/src-tauri/icons/android/mipmap-xxxhdpi/ic_launcher_round.png
- D apps/xinmo-desktop/src-tauri/icons/android/values/ic_launcher_background.xml
- D apps/xinmo-desktop/src-tauri/icons/icon.icns
- D apps/xinmo-desktop/src-tauri/icons/icon.ico
- D apps/xinmo-desktop/src-tauri/icons/icon.png
- D apps/xinmo-desktop/src-tauri/icons/ios/AppIcon-20x20@1x.png
- D apps/xinmo-desktop/src-tauri/icons/ios/AppIcon-20x20@2x-1.png
- D apps/xinmo-desktop/src-tauri/icons/ios/AppIcon-20x20@2x.png
- D apps/xinmo-desktop/src-tauri/icons/ios/AppIcon-20x20@3x.png
- D apps/xinmo-desktop/src-tauri/icons/ios/AppIcon-29x29@1x.png
- D apps/xinmo-desktop/src-tauri/icons/ios/AppIcon-29x29@2x-1.png
- D apps/xinmo-desktop/src-tauri/icons/ios/AppIcon-29x29@2x.png
- D apps/xinmo-desktop/src-tauri/icons/ios/AppIcon-29x29@3x.png
- D apps/xinmo-desktop/src-tauri/icons/ios/AppIcon-40x40@1x.png
- D apps/xinmo-desktop/src-tauri/icons/ios/AppIcon-40x40@2x-1.png
- D apps/xinmo-desktop/src-tauri/icons/ios/AppIcon-40x40@2x.png
- D apps/xinmo-desktop/src-tauri/icons/ios/AppIcon-40x40@3x.png
- D apps/xinmo-desktop/src-tauri/icons/ios/AppIcon-512@2x.png
- D apps/xinmo-desktop/src-tauri/icons/ios/AppIcon-60x60@2x.png
- D apps/xinmo-desktop/src-tauri/icons/ios/AppIcon-60x60@3x.png
- D apps/xinmo-desktop/src-tauri/icons/ios/AppIcon-76x76@1x.png
- D apps/xinmo-desktop/src-tauri/icons/ios/AppIcon-76x76@2x.png
- D apps/xinmo-desktop/src-tauri/icons/ios/AppIcon-83.5x83.5@2x.png
- D apps/xinmo-desktop/src-tauri/icons/tray-brand.rgba
- M apps/xinmo-desktop/src-tauri/migrations/0001_init.sql
- M apps/xinmo-desktop/src-tauri/src/codex_controller.rs
- M apps/xinmo-desktop/src-tauri/src/lib.rs
- D apps/xinmo-desktop/src-tauri/src/main.rs
- M apps/xinmo-desktop/src-tauri/src/sync.rs
- D apps/xinmo-desktop/src-tauri/src/vision.rs
- D apps/xinmo-desktop/src-tauri/tauri.conf.json
- M apps/xinmo-desktop/src/App.test.tsx
- D apps/xinmo-desktop/src/App.tsx
- D apps/xinmo-desktop/src/components/AppChrome.tsx
- D apps/xinmo-desktop/src/components/CaptureToast.tsx
- D apps/xinmo-desktop/src/components/CompanionCard.test.tsx
- D apps/xinmo-desktop/src/components/CompanionCard.tsx
- D apps/xinmo-desktop/src/components/Confirmation.tsx
- D apps/xinmo-desktop/src/components/DailyCandidates.tsx
- D apps/xinmo-desktop/src/components/DailyPlanEditor.test.tsx
- D apps/xinmo-desktop/src/components/DraftGallery.tsx
- D apps/xinmo-desktop/src/components/FocusCard.test.tsx
- D apps/xinmo-desktop/src/components/FocusCard.tsx
- D apps/xinmo-desktop/src/components/FormControls.tsx
- D apps/xinmo-desktop/src/components/LegacyBanner.tsx
- D apps/xinmo-desktop/src/components/PetLifeActions.test.ts
- D apps/xinmo-desktop/src/components/PetLifeActions.ts
- D apps/xinmo-desktop/src/components/PetNotificationSprite.test.tsx
- D apps/xinmo-desktop/src/components/PetNotificationSprite.tsx
- D apps/xinmo-desktop/src/components/PetRewardActions.test.ts
- D apps/xinmo-desktop/src/components/PetRewardActions.ts
- D apps/xinmo-desktop/src/components/PetSprite.test.tsx
- D apps/xinmo-desktop/src/components/PetSprite.tsx
- D apps/xinmo-desktop/src/components/PetVideo.test.ts
- D apps/xinmo-desktop/src/components/PetVideo.tsx
- D apps/xinmo-desktop/src/components/PetVideoActions.test.ts
- D apps/xinmo-desktop/src/components/PetVideoActions.ts
- D apps/xinmo-desktop/src/components/PetWindow.test.tsx
- D apps/xinmo-desktop/src/components/PetWindow.tsx
- D apps/xinmo-desktop/src/components/ProgressRing.tsx
- M apps/xinmo-desktop/src/components/TaskEditor.tsx
- D apps/xinmo-desktop/src/components/TaskRow.tsx
- D apps/xinmo-desktop/src/lib/actions.ts
- M apps/xinmo-desktop/src/lib/backend.test.ts
- M apps/xinmo-desktop/src/lib/backend.ts
- D apps/xinmo-desktop/src/lib/execution-board.test.ts
- D apps/xinmo-desktop/src/lib/execution-board.ts
- D apps/xinmo-desktop/src/lib/execution-timeline.test.ts
- D apps/xinmo-desktop/src/lib/execution-timeline.ts
- D apps/xinmo-desktop/src/lib/external-links.ts
- D apps/xinmo-desktop/src/lib/focus-intent.test.ts
- D apps/xinmo-desktop/src/lib/focus-intent.ts
- D apps/xinmo-desktop/src/lib/format.ts
- D apps/xinmo-desktop/src/lib/home-state.test.ts
- D apps/xinmo-desktop/src/lib/home-state.ts
- D apps/xinmo-desktop/src/lib/supervision-copy.ts
- D apps/xinmo-desktop/src/lib/supervision-schedule.ts
- D apps/xinmo-desktop/src/lib/sync-status.test.ts
- D apps/xinmo-desktop/src/lib/sync-status.ts
- D apps/xinmo-desktop/src/main.tsx
- D apps/xinmo-desktop/src/mock/companion-fixtures.ts
- D apps/xinmo-desktop/src/styles.css
- D apps/xinmo-desktop/src/styles/base.css
- M apps/xinmo-desktop/src/styles/components.css
- D apps/xinmo-desktop/src/styles/execution.css
- D apps/xinmo-desktop/src/styles/tokens.css
- D apps/xinmo-desktop/src/styles/views.css
- M apps/xinmo-desktop/src/types.ts
- D apps/xinmo-desktop/src/views/ExecutionView.test.tsx
- M apps/xinmo-desktop/src/views/ExecutionView.tsx
- D apps/xinmo-desktop/src/views/GoalsView.tsx
- D apps/xinmo-desktop/src/views/RecordsView.tsx
- D apps/xinmo-desktop/src/views/SettingsView.tsx
- D apps/xinmo-desktop/src/views/TodayView.tsx
- D apps/xinmo-desktop/tsconfig.json
- D apps/xinmo-desktop/vite.config.ts
- D bin/aliyun-clone.cjs
- D bin/clawmate.cjs
- D design-qa-assets/message-single-close-hide-final.png
- D design-qa-assets/message-single-hidden-character-restored.png
- D design-qa-assets/message-single-hide-comparison.png
- D design-qa-assets/message-single-reference-collapsed-shrunk-character.png
- D design-qa-assets/message-single-reference-expanded-no-close.png
- D design-qa-assets/message-stack-before.png
- D design-qa-assets/message-stack-clarified-interactions.png
- D design-qa-assets/message-stack-collapsed-final.png
- D design-qa-assets/message-stack-collapsed-next-close.png
- D design-qa-assets/message-stack-collapsed-no-overlap.png
- D design-qa-assets/message-stack-comparison-v2.png
- D design-qa-assets/message-stack-expanded-close-only.png
- D design-qa-assets/message-stack-expanded-final.png
- D design-qa-assets/message-stack-expanded-no-overlap.png
- D design-qa-assets/message-stack-expanded-original-action.png
- D design-qa-assets/message-stack-expanded-v2.png
- D design-qa-assets/message-stack-full-collapsed-final.png
- D design-qa-assets/message-stack-full-collapsed-no-overlap.png
- D design-qa-assets/message-stack-full-expanded-final.png
- D design-qa-assets/message-stack-full-expanded-no-overlap.png
- D design-qa-assets/message-stack-issues-before-v2.png
- D design-qa-assets/message-stack-next-close-comparison.png
- D design-qa-assets/message-stack-next-close-states.png
- D design-qa-assets/message-stack-no-overlap-comparison.png
- D design-qa-assets/message-stack-qa-comparison.png
- D design-qa-assets/message-stack-reference-collapsed.png
- D design-qa-assets/message-stack-reference-covering-collapsed.png
- D design-qa-assets/message-stack-reference-covering-expanded.png
- D design-qa-assets/message-stack-reference-no-dismiss-collapsed.png
- D design-qa-assets/message-stack-reference-passive-action-expanded.png
- D design-qa-assets/message-stack-reference.png
- D design-qa-assets/message-stack-stacked-close-only.png
- D design-qa-assets/message-stack-viewport-collapsed-next-close.png
- D design-qa-assets/message-stack-viewport-expanded-close-only.png
- D design-qa-assets/message-stack-viewport-next-entering.png
- D design-qa-assets/message-stack-viewport-next-exiting.png
- D design-qa-assets/pet-dialog-close-icon-after.png
- D design-qa-assets/pet-dialog-close-icon-comparison.png
- D design-qa-assets/pet-dialog-full-page.png
- D design-qa-assets/pet-dialog-implementation-focus.png
- D design-qa-assets/pet-dialog-reference-focus.png
- D design-qa.md
- D doc/API申请文档.md
- D doc/README.en.md
- D doc/agent-capabilities.md
- D doc/images/demo/1.jpg
- D doc/images/demo/10.jpg
- D doc/images/demo/2.jpg
- D doc/images/demo/3.jpg
- D doc/images/demo/4.jpg
- D doc/images/demo/5.jpg
- D doc/images/demo/6.jpg
- D doc/images/demo/7.jpg
- D doc/images/demo/8.jpg
- D doc/images/demo/9.jpg
- D doc/images/demo/README.md
- D doc/images/demo/demo1.png
- D doc/images/demo/demo2.png
- D doc/images/image-20260217110923077.png
- D doc/images/image-20260217111002297.png
- D doc/images/p0.png
- D doc/images/p1.png
- D doc/images/sponsors/atlas-cloud.svg
- D doc/multi-agent-design.md
- D doc/multi-platform-agent-design.md
- D openspec/changes/add-clawmate-companion-tts/.openspec.yaml
- D openspec/changes/add-clawmate-companion-tts/design.md
- D openspec/changes/add-clawmate-companion-tts/proposal.md
- D openspec/changes/add-clawmate-companion-tts/specs/clawmate-companion-tts/spec.md
- D openspec/changes/add-clawmate-companion-tts/tasks.md
- D openspec/changes/add-clawmate-multi-agent-support/design.md
- D openspec/changes/add-clawmate-multi-agent-support/design.zh.md
- D openspec/changes/add-clawmate-multi-agent-support/proposal.md
- D openspec/changes/add-clawmate-multi-agent-support/proposal.zh.md
- D openspec/changes/add-clawmate-multi-agent-support/specs/clawmate-companion-multi-agent/spec.md
- D openspec/changes/add-clawmate-multi-agent-support/specs/clawmate-companion-multi-agent/spec.zh.md
- D openspec/changes/add-clawmate-multi-agent-support/tasks.md
- D openspec/changes/add-clawmate-multi-agent-support/tasks.zh.md
- D openspec/changes/add-companion-engagement/design.md
- D openspec/changes/add-companion-engagement/proposal.md
- D openspec/changes/add-companion-engagement/specs/companion-engagement/spec.md
- D openspec/changes/add-companion-engagement/tasks.md
- D openspec/changes/add-companion-presence/design.md
- D openspec/changes/add-companion-presence/proposal.md
- D openspec/changes/add-companion-presence/specs/companion-presence/spec.md
- D openspec/changes/add-companion-presence/tasks.md
- D openspec/changes/add-daily-accountability/design.md
- D openspec/changes/add-daily-accountability/proposal.md
- D openspec/changes/add-daily-accountability/tasks.md
- D openspec/changes/add-desktop-release-pipeline/design.md
- D openspec/changes/add-desktop-release-pipeline/proposal.md
- D openspec/changes/add-desktop-release-pipeline/tasks.md
- D openspec/changes/add-desktop-task-management/design.md
- D openspec/changes/add-desktop-task-management/proposal.md
- D openspec/changes/add-desktop-task-management/tasks.md
- D openspec/changes/add-gemini-image-sdk-support/.openspec.yaml
- D openspec/changes/add-gemini-image-sdk-support/design.md
- D openspec/changes/add-gemini-image-sdk-support/proposal.md
- D openspec/changes/add-gemini-image-sdk-support/specs/gemini-cli-setup/spec.md
- D openspec/changes/add-gemini-image-sdk-support/specs/gemini-image-provider/spec.md
- D openspec/changes/add-gemini-image-sdk-support/tasks.md
- D openspec/changes/add-scheduled-supervision/design.md
- D openspec/changes/add-scheduled-supervision/proposal.md
- D openspec/changes/add-scheduled-supervision/tasks.md
- D openspec/changes/add-xinmo-codex-session-controller/design.md
- D openspec/changes/add-xinmo-codex-session-controller/proposal.md
- D openspec/changes/add-xinmo-codex-session-controller/specs/xinmo-codex-session-controller/spec.md
- D openspec/changes/add-xinmo-codex-session-controller/tasks.md
- D openspec/changes/add-xinmo-execution-board-gantt-beta/design.md
- D openspec/changes/add-xinmo-execution-board-gantt-beta/proposal.md
- D openspec/changes/add-xinmo-execution-board-gantt-beta/specs/xinmo-execution-board-gantt/spec.md
- D openspec/changes/add-xinmo-execution-board-gantt-beta/tasks.md
- D openspec/changes/add-xinmo-productivity-core/design.md
- D openspec/changes/add-xinmo-productivity-core/proposal.md
- D openspec/changes/add-xinmo-productivity-core/tasks.md
- D openspec/changes/refactor-today-flow-and-sync/design.md
- D openspec/changes/refactor-today-flow-and-sync/proposal.md
- D openspec/changes/refactor-today-flow-and-sync/tasks.md
- D openspec/config.yaml
- D package-lock.json
- D package.json
- D packages/clawmate-companion/config/clawmate.config.json
- D packages/clawmate-companion/docs/tts-integration-checklist.md
- D packages/clawmate-companion/docs/tts-smart-voice-strategy.md
- D packages/clawmate-companion/docs/tts-v1-spec-proposal.md
- D packages/clawmate-companion/docs/xinmo-architecture.md
- D packages/clawmate-companion/index.ts
- D packages/clawmate-companion/openclaw.plugin.json
- D packages/clawmate-companion/package.json
- D packages/clawmate-companion/scripts/check-manifest-id.mjs
- D packages/clawmate-companion/scripts/probe-aliyun-clone-tts.ts
- D packages/clawmate-companion/scripts/probe-qwen-tts.ts
- D packages/clawmate-companion/skills/clawmate-companion-tts/SKILL.md
- D packages/clawmate-companion/skills/clawmate-companion-tts/SKILL.zh.md
- D packages/clawmate-companion/skills/clawmate-companion/SKILL.md
- D packages/clawmate-companion/skills/clawmate-companion/SKILL.zh.md
- D packages/clawmate-companion/skills/clawmate-companion/assets/characters/brooke-anime/README.md
- D packages/clawmate-companion/skills/clawmate-companion/assets/characters/brooke-anime/character-prompt.md
- D packages/clawmate-companion/skills/clawmate-companion/assets/characters/brooke-anime/images/reference.png
- D packages/clawmate-companion/skills/clawmate-companion/assets/characters/brooke-anime/meta.json
- D packages/clawmate-companion/skills/clawmate-companion/assets/characters/brooke/README.md
- D packages/clawmate-companion/skills/clawmate-companion/assets/characters/brooke/character-prompt.md
- D packages/clawmate-companion/skills/clawmate-companion/assets/characters/brooke/images/reference.png
- D packages/clawmate-companion/skills/clawmate-companion/assets/characters/brooke/meta.json
- D packages/clawmate-companion/skills/clawmate-companion/assets/characters/brooke/phone.png
- D packages/clawmate-companion/skills/clawmate-companion/assets/characters/brooke/reference copy.png
- D packages/clawmate-companion/skills/clawmate-companion/assets/characters/brooke/reference.png
- D packages/clawmate-companion/skills/clawmate-companion/assets/characters/brooke/reference1.png
- D packages/clawmate-companion/skills/clawmate-companion/scripts/probe-modelscope-async.ts
- D packages/clawmate-companion/skills/clawmate-companion/scripts/probe-openai-edits.ts
- D packages/clawmate-companion/skills/xinmo-productivity/SKILL.md
- D packages/clawmate-companion/skills/xinmo-productivity/SKILL.zh.md
- D packages/clawmate-companion/src/core/character-creator.ts
- D packages/clawmate-companion/src/core/characters.ts
- D packages/clawmate-companion/src/core/companion-presence.test.ts
- D packages/clawmate-companion/src/core/companion-presence.ts
- D packages/clawmate-companion/src/core/companion-state.test.ts
- D packages/clawmate-companion/src/core/companion-state.ts
- D packages/clawmate-companion/src/core/companion-test.test.ts
- D packages/clawmate-companion/src/core/companion-test.ts
- D packages/clawmate-companion/src/core/config.ts
- D packages/clawmate-companion/src/core/errors.ts
- D packages/clawmate-companion/src/core/logger.ts
- D packages/clawmate-companion/src/core/openclaw-paths.ts
- D packages/clawmate-companion/src/core/pipeline.ts
- D packages/clawmate-companion/src/core/prepare.ts
- D packages/clawmate-companion/src/core/productivity/DESIGN.md
- D packages/clawmate-companion/src/core/productivity/README.md
- D packages/clawmate-companion/src/core/productivity/adapters.test.ts
- D packages/clawmate-companion/src/core/productivity/classification-worker.test.ts
- D packages/clawmate-companion/src/core/productivity/classification-worker.ts
- D packages/clawmate-companion/src/core/productivity/cli.test.ts
- D packages/clawmate-companion/src/core/productivity/cli.ts
- D packages/clawmate-companion/src/core/productivity/codex-mcp.test.ts
- D packages/clawmate-companion/src/core/productivity/codex-mcp.ts
- D packages/clawmate-companion/src/core/productivity/companion-snapshot.test.ts
- D packages/clawmate-companion/src/core/productivity/companion-snapshot.ts
- D packages/clawmate-companion/src/core/productivity/daily-plan.ts
- D packages/clawmate-companion/src/core/productivity/daily-review.ts
- D packages/clawmate-companion/src/core/productivity/data-source-policy.ts
- D packages/clawmate-companion/src/core/productivity/execution-services.ts
- D packages/clawmate-companion/src/core/productivity/feishu-okr-provider.ts
- M packages/clawmate-companion/src/core/productivity/feishu-task-provider.ts
- D packages/clawmate-companion/src/core/productivity/gamification.test.ts
- D packages/clawmate-companion/src/core/productivity/gamification.ts
- D packages/clawmate-companion/src/core/productivity/index.ts
- M packages/clawmate-companion/src/core/productivity/local-providers.ts
- D packages/clawmate-companion/src/core/productivity/memory.ts
- D packages/clawmate-companion/src/core/productivity/motivation-rules-tool.test.ts
- D packages/clawmate-companion/src/core/productivity/motivation-rules-tool.ts
- D packages/clawmate-companion/src/core/productivity/motivation-rules.test.ts
- D packages/clawmate-companion/src/core/productivity/motivation-rules.ts
- D packages/clawmate-companion/src/core/productivity/motivation-ruleset-service.ts
- D packages/clawmate-companion/src/core/productivity/observer-daily.ts
- D packages/clawmate-companion/src/core/productivity/observer-execution-actions.ts
- D packages/clawmate-companion/src/core/productivity/observer-gateway.ts
- D packages/clawmate-companion/src/core/productivity/observer-okr-actions.ts
- D packages/clawmate-companion/src/core/productivity/observer-runtime-actions.ts
- D packages/clawmate-companion/src/core/productivity/observer-sync.test.ts
- D packages/clawmate-companion/src/core/productivity/observer-sync.ts
- M packages/clawmate-companion/src/core/productivity/observer-task-actions.ts
- D packages/clawmate-companion/src/core/productivity/observer-validation.ts
- D packages/clawmate-companion/src/core/productivity/openclaw-agent-runtime.d.ts
- D packages/clawmate-companion/src/core/productivity/openclaw-gateway-runtime.d.ts
- M packages/clawmate-companion/src/core/productivity/policy-providers.ts
- D packages/clawmate-companion/src/core/productivity/ports.ts
- D packages/clawmate-companion/src/core/productivity/productivity.test.ts
- M packages/clawmate-companion/src/core/productivity/protocol.ts
- D packages/clawmate-companion/src/core/productivity/recommendation.ts
- D packages/clawmate-companion/src/core/productivity/runtime.ts
- D packages/clawmate-companion/src/core/productivity/screenshot-analysis.test.ts
- D packages/clawmate-companion/src/core/productivity/screenshot-analysis.ts
- D packages/clawmate-companion/src/core/productivity/store.test.ts
- D packages/clawmate-companion/src/core/productivity/store.ts
- D packages/clawmate-companion/src/core/productivity/supervision-schedule-config.ts
- D packages/clawmate-companion/src/core/productivity/supervision-schedule-tool.ts
- D packages/clawmate-companion/src/core/productivity/supervision-schedule.test.ts
- D packages/clawmate-companion/src/core/productivity/supervision-schedule.ts
- D packages/clawmate-companion/src/core/productivity/task-acceptance.ts
- D packages/clawmate-companion/src/core/productivity/task-draft-improvement.test.ts
- D packages/clawmate-companion/src/core/productivity/task-draft-improvement.ts
- D packages/clawmate-companion/src/core/productivity/task-links.ts
- M packages/clawmate-companion/src/core/productivity/task-planning.test.ts
- D packages/clawmate-companion/src/core/productivity/task-planning.ts
- M packages/clawmate-companion/src/core/productivity/task-state.ts
- D packages/clawmate-companion/src/core/productivity/toggl-time-provider.ts
- D packages/clawmate-companion/src/core/productivity/tools.ts
- M packages/clawmate-companion/src/core/productivity/types.ts
- D packages/clawmate-companion/src/core/providers/dashscope-aliyun.ts
- D packages/clawmate-companion/src/core/providers/env.ts
- D packages/clawmate-companion/src/core/providers/fal.ts
- D packages/clawmate-companion/src/core/providers/gemini.ts
- D packages/clawmate-companion/src/core/providers/http-async.ts
- D packages/clawmate-companion/src/core/providers/mock.ts
- D packages/clawmate-companion/src/core/providers/modelscope.ts
- D packages/clawmate-companion/src/core/providers/openai-compatible.ts
- D packages/clawmate-companion/src/core/providers/registry.ts
- D packages/clawmate-companion/src/core/providers/shared.ts
- D packages/clawmate-companion/src/core/providers/volcengine-ark.ts
- D packages/clawmate-companion/src/core/router.ts
- D packages/clawmate-companion/src/core/sticker.test.ts
- D packages/clawmate-companion/src/core/sticker.ts
- D packages/clawmate-companion/src/core/time-state.ts
- D packages/clawmate-companion/src/core/tts.ts
- D packages/clawmate-companion/src/core/tts/aliyun-clone.ts
- D packages/clawmate-companion/src/core/tts/aliyun.ts
- D packages/clawmate-companion/src/core/tts/ffmpeg.ts
- D packages/clawmate-companion/src/core/types.ts
- D packages/clawmate-companion/src/core/world-state.test.ts
- D packages/clawmate-companion/src/core/world-state.ts
- D packages/clawmate-companion/src/installer-config.test.ts
- D packages/clawmate-companion/src/plugin-productivity.test.ts
- D packages/clawmate-companion/src/plugin.ts
- D pnpm-lock.yaml
- D scripts/release.mjs
- D tsconfig.json
- A .openatdd/finalization.json
- A openspec/changes/add-xinmo-codex-project-binding/design.md
- A openspec/changes/add-xinmo-codex-project-binding/proposal.md
- A openspec/changes/add-xinmo-codex-project-binding/specs/xinmo-codex-project-binding/spec.md
- A openspec/changes/add-xinmo-codex-project-binding/tasks.md

### Worktree 清理

- 结果：completed
- 汇总：cleaned 0, retained 0, failed 0

| 验收 | 类型 | 状态 | 结果摘要 |
|---|---|---|---|
| AC-01 | AUTO | passed | Finalization manifest for AC-01 verified this automatic criterion. |
| AC-02 | AUTO | passed | Finalization manifest for AC-02 verified this automatic criterion. |
| AC-03 | AUTO | passed | Finalization manifest for AC-03 verified this automatic criterion. |
| AC-04 | AUTO | passed | Finalization manifest for AC-04 verified this automatic criterion. |
| AC-05 | AUTO | passed | Finalization manifest for AC-05 verified this automatic criterion. |
<!-- /openatdd:delivery -->

<!-- openatdd:acceptance -->
# 验收卡：xinmo-task-codex-project-binding

## 目标

每个心魔任务可选择一个本地 Codex 项目；项目记录名称和工作目录，任务启动 Codex 时使用该目录，已绑定会话不可静默切换项目，执行中心不再依赖全局工作区输入。

## 建议用户旅程

1. 用户在任务编辑器中查看已注册的 Codex 项目；若目录尚未注册，可用原生文件夹选择器选择仓库并自动加入项目列表。
2. 用户为任务选择 Codex 项目并保存；任务卡与详情显示绑定项目，已有任务和旧同步快照仍可正常读取。
3. 用户从执行中心启动未绑定会话的任务；控制器以该项目目录作为 `cwd` 创建线程并启动 turn，一个 App Server 可并行管理不同目录的任务。
4. 用户继续已绑定的会话时仍使用原项目；若尝试为已绑定会话切换项目，心魔明确拒绝并提示需新建会话或显式重绑。
5. 执行中心顶部只显示控制器连接状态，不再要求输入全局 Codex 工作区。

## 验收标准

### AC-01 [AUTO] [BLOCKING] 本机 Codex 项目可通过目录选择安全注册
- 前提：心魔运行于 Tauri 桌面或浏览器预览环境。
- 操作：用户从任务编辑器新增 Codex 项目。
- 结果：桌面端使用原生文件夹选择器，校验目录存在后以名称和绝对路径保存到本机 SQLite；同一路径不会重复注册；浏览器预览提供确定性模拟且不会访问本机文件系统。
- 证据：Rust 注册/迁移测试、React 交互测试与浏览器预览测试。

### AC-02 [AUTO] [BLOCKING] 每个任务可保存一个兼容的 Codex 项目绑定
- 前提：任务可能来自旧数据库、旧 Provider 快照或当前编辑器。
- 操作：用户创建或编辑任务并选择 Codex 项目。
- 结果：任务保存可选 `codexProjectId`，通过既有 revision/outbox/Observer 兼容链路往返；本机绝对路径不会进入任务、同步 payload、审批或日志；缺失或未知项目 ID 只阻止 Codex 启动，不破坏普通任务编辑。
- 证据：TypeScript 协议/Provider/Observer 测试、SQLite 兼容与 outbox 测试、任务编辑器测试。

### AC-03 [AUTO] [BLOCKING] Codex 启动按任务项目目录路由
- 前提：两个可执行任务分别绑定不同 Codex 项目，且控制器已连接。
- 操作：用户依次或并行启动两个任务。
- 结果：同一个 App Server 对每个新线程使用其绑定项目的 `workspacePath` 作为 `cwd`；继续已绑定线程不会改用其他目录；未选择或无法解析项目时给出可操作错误且不创建线程。
- 证据：控制器请求参数测试、跨项目启动测试与 Execution 交互测试。

### AC-04 [AUTO] [BLOCKING] 已绑定会话不可静默跨项目切换
- 前提：任务已有持久化 `codexThreadId` 和 `codexProjectId`。
- 操作：用户在任务编辑器尝试选择另一个 Codex 项目或清空项目。
- 结果：保存被拒绝并说明旧会话仍属于原目录；原绑定保持不变，普通字段不会因部分失败而造成错误项目绑定。
- 证据：Rust 更新守卫、浏览器 mock 与 TaskEditor 回归测试。

### AC-05 [AUTO] [BLOCKING] 执行中心不再依赖全局工作区
- 前提：已有版本可能保存过 `codex.workspace_path` 设置。
- 操作：用户打开执行中心并启动已绑定项目的任务。
- 结果：顶部仅显示控制器状态和连接操作；启动逻辑只解析任务项目，不读取旧全局工作区；旧设置保留为无害兼容数据且不影响启动。
- 证据：Execution 组件测试、Rust 启动路径测试与生产构建。

## 边界

- 包含：本机 Codex 项目注册表、原生目录选择、任务项目选择、任务同步兼容字段、按项目 `cwd` 启动和已绑定会话切换守卫。
- 包含：浏览器预览 mock 与旧数据库/旧快照兼容。
- 排除：扫描 Codex Desktop 私有项目列表、UI 注入/CDP、同步本机绝对路径、自动删除项目目录、自动迁移正在运行的线程、每个项目单独启动 App Server。
- 旧全局工作区设置不主动删除，以避免破坏回滚；新执行路径不再使用它。
<!-- /openatdd:acceptance -->

<!-- openatdd:solution -->
# 方案卡：xinmo-task-codex-project-binding

<!-- openatdd:recommendation -->
## 推荐方案

在现有 Tauri + SQLite 架构内新增本机 `CodexProject` 注册表，并给共享 Task 聚合增加可选 `codexProjectId`。任务编辑器负责选择或通过原生目录选择器注册项目；Session Controller 启动任务时由该 ID 解析唯一 `cwd`。保留单一 App Server，不引入 Node sidecar，也不读取或注入 Codex Desktop UI。
<!-- /openatdd:recommendation -->

<!-- openatdd:rationale -->
## 为什么适合当前项目

- 现有任务、revision、outbox、Observer 与 Provider 已经承担任务元数据兼容往返，新增一个可选 ID 比建立第二套任务权威更稳妥。
- 本机绝对路径只存在 SQLite `codex_projects` 表；共享任务与同步 payload 只携带不敏感的项目 ID。
- 现有 Rust Controller 已能给 `thread/start` 传 `cwd`，只需把来源从全局设置改为任务绑定解析。
- 一个 App Server 可以管理多个不同 `cwd` 的线程，继续沿用单进程生命周期和实时事件投影。
<!-- /openatdd:rationale -->

<!-- openatdd:changes -->
## 主要变更

1. 新增 `codex_projects` SQLite 表和 Rust `CodexProject` DTO；提供列表、原生文件夹选择并注册项目的 Tauri 命令，校验目录且按规范化路径去重。
2. 给 Desktop/共享 Task 类型、Provider 元数据、Observer `task.update`、SQLite 查询/更新/快照与浏览器 mock 增加可选 `codexProjectId`，但绝不携带 `workspacePath`。
3. 在 TaskEditor 增加“Codex 项目”选择器和“选择文件夹新增”入口；已绑定 `codexThreadId` 的任务锁定该选择并在后端再次校验。
4. 修改 `start_codex_task`：根据任务 `codexProjectId` 查询本机项目路径并传给 `thread/start.cwd`；缺失、未知或目录失效时在任何 App Server 写操作前失败。
5. 删除 Execution ControllerPanel 的全局工作区输入与保存动作，只保留连接状态和连接/重连按钮；旧 `codex.workspace_path` 数据不删除但不再读取。
6. 增加 SQLite 迁移、同步兼容、跨项目请求参数、切换守卫、TaskEditor 与 Execution 交互测试，并更新 OpenSpec/桌面文档。
<!-- /openatdd:changes -->

<!-- openatdd:risks -->
## 主要风险

- 共享数据迁移只增加可选 `codexProjectId`；旧快照缺字段时解码为 `None`，旧数据库通过幂等列迁移升级。
- 本机注册表 ID 在另一设备可能暂时无法解析；普通任务功能继续可用，只有启动 Codex 时明确提示在本机重新选择项目。
- 已绑定线程必须保持原项目 ID；前端禁用只是提示，Rust 更新路径负责原子拒绝，避免普通字段保存后留下错误绑定。
- 目录选择器只返回用户明确选择的目录；不扫描磁盘、不记录目录内容、不输出绝对路径到同步或审批数据。
<!-- /openatdd:risks -->

<!-- openatdd:exclusions -->
## 明确排除

- 不实现 Codex Desktop 私有项目发现、CDP/UI 注入、自动会话迁移、自动项目删除、每项目一个 App Server、跨设备同步绝对路径。
<!-- /openatdd:exclusions -->

## Implementation

- Rust：`src-tauri/src/lib.rs` 负责 SQLite 注册表、任务兼容列、命令与绑定守卫；`codex_controller.rs` 继续只负责 App Server 协议与请求。
- TypeScript：`types.ts` 和 productivity 协议链路增加可选 ID；`backend.ts` 提供 Tauri/browser 双实现；`TaskEditor.tsx` 与 `ExecutionView.tsx` 负责交互。
- 数据：`workspacePath` 只存在 `codex_projects` 本机表，`codexProjectId` 进入任务兼容元数据和 revisioned outbox。

## Impact paths

- `apps/xinmo-desktop/src-tauri/src/`
- `apps/xinmo-desktop/src/`
- `packages/clawmate-companion/src/core/productivity/`
- `openspec/changes/add-xinmo-codex-project-binding/`

## Acceptance trace

| 验收项 | 实现 | 验证 |
|---|---|---|
| AC-01 | SQLite 项目注册表、目录选择/注册命令、browser mock | Rust 迁移/去重测试、React 交互测试 |
| AC-02 | Task 可选字段贯穿 Desktop、outbox、Observer、Provider | 兼容 fixture、round-trip、outbox 与编辑器测试 |
| AC-03 | `start_codex_task` 解析项目并传入 `thread/start.cwd` | 控制器参数与跨项目启动测试 |
| AC-04 | TaskEditor 锁定提示 + Rust 原子更新守卫 | 前后端切换项目拒绝测试 |
| AC-05 | ControllerPanel 去除全局目录，启动不读旧设置 | Execution 组件测试、Rust 回归、生产构建 |
<!-- /openatdd:solution -->

<!-- openatdd:details -->
## 追溯说明

此处保留验证、修复和运行历史的摘要；机器原始产物存放在 Git 私有运行目录。
<!-- /openatdd:details -->
