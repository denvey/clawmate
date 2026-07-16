# Design: Scheduled supervision

## Decisions

1. OpenClaw Cron is the execution authority. The plugin stores desired state and invokes the official `openclaw cron` CLI with `execFile` argument arrays on the Gateway host.
2. The three managed slots use stable names: `心魔早间计划`, `心魔午后检查`, and `心魔晚间复盘`. Known job IDs take precedence; a matching name and Agent can recover lost local IDs.
3. Apply performs list/status reconciliation, creates or edits enabled slots, removes disabled slots, then refreshes authoritative status. It never removes unrelated or duplicate jobs.
4. Deployment, disable, and immediate run require `confirmed: true`. The Agent instructions additionally require confirmation of time, IANA timezone, Agent ID, and delivery route.
5. Cron expressions are restricted to validated five-field syntax. Desktop exposes daily time inputs while the shared protocol preserves the Cron expression.
6. Agent messages are fixed from the Xinmo productivity skill. `--message` and descriptive payloads are redacted from CLI error metadata.
7. Desktop stores one serialized schedule record in SQLite. Local edits and refresh requests use the existing revisioned outbox and are executed by the Gateway plugin.
8. Rejected schedule events mark only the schedule cache as conflicted. Gateway snapshots do not overwrite that local conflict until the user adopts server state.
9. The Desktop refresh button is explicit. Normal snapshot polling reads cached schedule status and does not spawn an OpenClaw CLI process every second.

## Desktop

The Settings view contains an unframed daily-contact section with three switches and time inputs, delivery fields, scheduler health, per-slot status, and next-run timestamps. Deployment remains disabled until Gateway sync is enabled and the confirmation checkbox is selected.
