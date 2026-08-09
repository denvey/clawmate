# Command: rules-domain-tests

- argv: "node" "--import" "tsx" "--test" "packages/clawmate-companion/src/core/productivity/motivation-rules.test.ts"
- cwd: .
- started_at: 2026-08-04T07:09:09.688Z
- ended_at: 2026-08-04T07:09:09.885Z
- duration_ms: 197
- exit_code: 0
- timed_out: false
- output_overflow: false

## stdout

✔ default motivation rules preserve the existing Xinmo formula (0.3455ms)
✔ motivation rule parsing rejects unknown fields, invalid levels and out-of-range values (1.337625ms)
✔ ruleset proposals stay pending until explicit activation and versions are immutable (18.235584ms)
✔ concurrent proposals reserve distinct versions for the same ruleset (2.771209ms)
ℹ tests 4
ℹ suites 0
ℹ pass 4
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 157.812833


## stderr

(empty)
