# Tasks

- [x] Define additive task planning and relationship fields.
- [x] Persist planning metadata in Local and Feishu task Providers.
- [x] Carry planning metadata through Observer actions and Desktop outbox events.
- [x] Add SQLite migration, snapshot compatibility, and native validation.
- [x] Add deterministic workflow/runtime-to-board projection.
- [x] Add the six-column execution board and project/KR filters.
- [x] Add the day/week/month timeline Beta and unscheduled section.
- [x] Extend the task editor with schedule and dependency controls.
- [x] Preserve Today as the default and human acceptance as completion authority.
- [x] Complete frontend, Provider, and Observer regression verification.
- [x] Add and strictly validate the Execution board and Gantt capability delta.
- [ ] Complete Rust compile/test verification. The host currently leaves `proc-macro2` build scripts stuck inside `dyld`; formatting and source-level SQL review pass, but native tests require a host restart before rerunning.
- [x] Verify the Execution view at the Desktop minimum viewport.
