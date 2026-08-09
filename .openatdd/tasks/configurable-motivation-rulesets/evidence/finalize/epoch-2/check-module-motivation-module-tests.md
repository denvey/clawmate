# Command: motivation-module-tests

- argv: "node" "--import" "tsx" "--test" "packages/clawmate-companion/src/core/productivity/gamification.test.ts" "packages/clawmate-companion/src/core/productivity/motivation-rules-tool.test.ts" "packages/clawmate-companion/src/plugin-productivity.test.ts"
- cwd: .
- started_at: 2026-08-04T07:09:09.885Z
- ended_at: 2026-08-04T07:09:10.396Z
- duration_ms: 511
- exit_code: 0
- timed_out: false
- output_overflow: false

## stdout

✔ gamification credits streaks across consecutive days and unlocks achievements (17.137333ms)
✔ gamification recomputes the same date idempotently (3.680667ms)
✔ gamification resets streak after a gap and unlocks comeback (3.854459ms)
✔ gamification ignores low-completion days for streaks but still counts totals (0.886ms)
✔ completing frogs earns more affinity than side tasks alone (1.364292ms)
✔ overdue frogs bite affinity while overdue side tasks do not (1.318042ms)
✔ penalty is idempotent on recompute and bounded by the daily cap (1.760667ms)
✔ daily outcomes bind the first ruleset version used for that date (4.540334ms)
✔ legacy day credits without ruleset references stay on the default rules (2.17325ms)
✔ motivation rules tool completes proposal, confirmation, settlement and rollback journey (19.760333ms)
✔ plugin registers Xinmo productivity, memory, and daily review tools (27.944042ms)
✔ presence gate allows contact when enabled and outside quiet hours (13.910333ms)
ℹ tests 12
ℹ suites 0
ℹ pass 12
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 481.150667


## stderr

(empty)
