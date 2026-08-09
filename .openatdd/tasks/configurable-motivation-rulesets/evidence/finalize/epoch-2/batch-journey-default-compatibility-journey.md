# Command: default-compatibility-journey

- argv: "node" "--import" "tsx" "--test" "packages/clawmate-companion/src/core/productivity/gamification.test.ts"
- cwd: .
- started_at: 2026-08-04T07:09:23.402Z
- ended_at: 2026-08-04T07:09:23.627Z
- duration_ms: 225
- exit_code: 0
- timed_out: false
- output_overflow: false

## stdout

✔ gamification credits streaks across consecutive days and unlocks achievements (19.696583ms)
✔ gamification recomputes the same date idempotently (4.322625ms)
✔ gamification resets streak after a gap and unlocks comeback (2.51825ms)
✔ gamification ignores low-completion days for streaks but still counts totals (1.043958ms)
✔ completing frogs earns more affinity than side tasks alone (1.733375ms)
✔ overdue frogs bite affinity while overdue side tasks do not (1.468958ms)
✔ penalty is idempotent on recompute and bounded by the daily cap (3.818917ms)
✔ daily outcomes bind the first ruleset version used for that date (6.799458ms)
✔ legacy day credits without ruleset references stay on the default rules (3.360708ms)
ℹ tests 9
ℹ suites 0
ℹ pass 9
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 197.714458


## stderr

(empty)
