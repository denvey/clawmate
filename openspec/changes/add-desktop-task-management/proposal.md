# Proposal: Add Desktop task management

## Why

Xinmo Desktop can create and complete tasks, but users cannot maintain task details or change OKR links without leaving the execution client. This leaves the daily task workflow incomplete and makes the cached task view less useful when plans change during focused work.

## What Changes

- Add task detail editing for title, description, priority, due date, Pomodoro estimate, Objective, and Key Result.
- Add guarded task deletion from Desktop.
- Add `task.update` and `task.delete` Observer actions with revision checks and idempotent replay.
- Persist descriptions and edited links in the SQLite cache and outbox.
- Support explicit clearing of optional task fields in Local and Feishu task Providers.

## Compatibility

The Observer additions are additive within protocol v1. Existing snapshots remain readable. Feishu task deletion remains unsupported by its Provider and is surfaced through the existing conflict/rejection flow rather than silently succeeding.
