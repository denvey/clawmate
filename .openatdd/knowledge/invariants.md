# Project invariants

Record durable rules discovered while resolving real defects. Keep this file
small; use the incident index for details.

## INV-2026-001

A Codex-bound task may project to completed only when workflowState is accepted.

Protection: execution board projection: completed Codex work remains waiting_user until accepted

## INV-2026-002

Every OpenSpec change must contain at least one parseable capability delta with requirement scenarios before delivery.

Protection: npx openspec validate add-xinmo-execution-board-gantt-beta --strict

## INV-2026-003

当桌面 GUI 发现基于脚本的 Codex CLI 时，启动 App Server 的子进程 PATH 必须包含该 CLI 所在目录，并由 Finder 风格环境回归测试保护。

Protection: codex_controller::tests::prepends_codex_install_directory_to_child_path, cargo test --release --lib (84 passed)

## INV-2026-004

自动发现多个 Codex CLI 时，控制器必须在启动 App Server 前以有界健康探测验证候选可运行，并跳过仅文件存在但运行失败的安装。

Protection: codex_controller::tests::skips_an_unusable_newer_codex_installation, cargo test --release --lib (85 passed)
