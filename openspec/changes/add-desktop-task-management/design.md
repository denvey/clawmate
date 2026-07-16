# Design: Desktop task management

## Decisions

1. Desktop remains an optimistic cache/client, not the task authority.
2. A task edit writes the SQLite row and its outbox event in one transaction.
3. `task.update` carries the complete Desktop-editable field set plus `expectedRevision`. Explicit JSON `null` clears optional fields.
4. Observer replay first compares the authoritative task with the requested state, making a retried update naturally idempotent.
5. A delete removes the cached task and queues `task.delete`. A rejected remote delete is restored by the authoritative response snapshot and leaves a visible conflict event.
6. Deletion is blocked while the task owns an active time entry or a running/paused Pomodoro.
7. Selecting a Key Result derives its parent Objective in the native layer, preventing inconsistent task links.
8. Feishu metadata clearing is explicit; omitted fields retain their prior value while `null` removes the Xinmo metadata field.

## UI

The task row exposes a pencil icon. Editing opens a bottom dialog sized for the Desktop's 400px minimum width. Priority uses a segmented control; Objective and Key Result use native selects; deletion is an icon command with confirmation.
