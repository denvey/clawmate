# Tasks

- [x] Add the process-owned App Server lifecycle and initialized JSONL transport.
- [x] Add thread start/resume and turn start/steer/interrupt operations.
- [x] Add runtime, approval, input, error, and completion event projection.
- [x] Add redacted one-shot approval/input responses without persistent raw payloads.
- [x] Persist the task/thread/workflow binding through SQLite revisions and outbox events.
- [x] Add Execution controls, open-session action, and controller status/workspace setup.
- [x] Add workflow-aware board drag actions with direct completion rejection.
- [x] Add day/week/month timeline drag-to-reschedule with month-end clamping.
- [x] Add browser-preview controller mocks and focused frontend coverage.
- [x] Add protocol mapping, request correlation, redaction, and terminal outbox tests.
- [x] Document the controller boundary and current Schema regeneration path.
- [ ] Run native Rust compile/tests after the host-level `dyld` block is cleared; the existing `proc-macro2` build scripts are stuck in uninterruptible `UE` state.

