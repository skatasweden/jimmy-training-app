# Validation taxonomy — what counts as "Claude-verifiable"

> **Loopbyggaren's golden rule:** every **OUTCOME** must carry a **VALIDERING** that
> Claude can *run* and that *proves* the outcome holds. This file defines what
> qualifies — and the traps (false-greens) that look like they qualify but don't.
> If you cannot name the exact command and its exact expected result, the outcome is
> not fully specified. Reshape until you can — or flag HUMAN-ONLY and break out the
> checkable remainder.

A valid VALIDERING is always all four:

1. **Runnable** — an actual command Claude runs unattended (shell / test / SQL read /
   HTTP / grep). Never prose.
2. **Deterministic** — same input → same verdict. No randomness, no LLM judgment.
3. **Binary** — pass/fail against an *exact* expected result (exit 0, HTTP 401, exact
   JSON, N hits).
4. **Evidence-producing** — leaves a trace (excerpt, exit code, sha) a human can read
   afterwards.

And it must have a **negative control**: proof it turns **red** when the outcome is
false (see §3). A check that has never been red proves nothing.

---

## 1. The taxonomy — the valid validation classes (jimmy-training recipes)

| Type | Command (example) | Expected (exact) | Best for |
|---|---|---|---|
| **build/typecheck** | `npm run typecheck` | exit 0, no errors (covers server/worker AND app; NEVER a bare `npx tsc`) | any TS change (blocking CI gate) |
| | `npx vite build` | exit 0 | Worker-bundleability (a Node-only import fails here) |
| **automated test (workerd)** | `npx vitest run tests/<affected>.test.ts` | all green; a NEW test for the invariant | server logic, scheduling math, invariants, authz |
| **automated test (app)** | `npm run test:app` | all green | frontend hooks/components |
| **HTTP/API** | `curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:<port>/api/...` | exact status (200/401/403/404) | routes, auth, tenant denial, athlete-scope denial |
| | `curl -s ... \| jq -e '.field == "x"'` | exit 0 (assertion true) | response shape/content |
| **DB read** | `psql postgresql://postgres:postgres@127.0.0.1:54622/postgres -c "SELECT count(*) FROM ... WHERE ..."` | exact count/row | data state, world-state (soft-delete, snapshots) |
| **migration + lint** | `npx supabase migration up && npx supabase db lint` | applies cleanly, 0 new findings | schema/RLS/trigger (NEVER `db reset`) |
| **file/grep (structure only)** | `grep -n "<router>" server/mountRoutes.ts` | the new route module is mounted in THE one route list | single-source-of-truth checks — never alone for behavior |
| **cli/behavior** | `node <script>; echo $?` (tooling only — the API itself never runs on Node) | exit 0 + expected output | one-off verification scripts |
| **browser (semi)** | claude-in-chrome: navigate to `http://127.0.0.1:<port>/o/<orgId>/...` + assert element/text present | text/element present | that a page *renders/responds* (NOT that it is "pretty") |

**The rule for the third slot:** VALIDERING always reduces to *command → exact
expected result*. Write it so a cold agent can paste the command as-is. Ports come
from the spec's assigned slot (5195/5196/5197 — never 5190, the user's reserved dev
server), Supabase local API is 54621 and Postgres 54622.

---

## 2. The counterexamples — false-greens that look valid but aren't

These are the documented ways a validation goes green while the outcome is **false**.
Loopbyggaren rejects them or demands they be hardened.

- **Vague predicates (deny-list).** "fast", "user-friendly", "good UX", "looks good",
  "it works", "should be happy", "clean", "robust". Opinion-based, non-runnable →
  **rejected**. Demand a threshold or a reference oracle.
- **Existence/source-text check posing as a behavior check.**
  `grep -q 'requireMembership' route.ts`, "the file contains the endpoint", "the
  migration defines the trigger" — all green the moment the code is *written*,
  regardless of whether it *runs* or is correct. A static check NEVER suffices alone
  for a behavior outcome — demand runtime (hit the route, query the DB).
- **The oracle problem.** Expected value derived from the code under test (snapshot of
  the new code's own output, `expected = sameFunction(input)`) → rubber-stamps the
  bug. Especially **calculations** (progression math, "next workout" scheduling,
  volume/1RM roll-ups): the expected value must come from an **independent** source
  (hand-computed, the spec, Jimmy's real program on paper) — never from the run.
- **LLM-judging-LLM / subjective dressed as binary.** "Claude looks at the screenshot
  and says whether it is polished", "the answer quality is good". Neither
  deterministic nor binary → **HUMAN-ONLY**. Break out the machine-checkable part
  (the page renders, the API answers 200) and leave the aesthetic verdict to the
  human (see also the memory rule: visual changes are shown to Erik locally first).
- **Self-report / transcript check.** Never let an outcome be satisfied by the agent
  *saying* "done". The verdict is always world-state: a row exists in the DB, a file
  exists, a command exits 0 with exact output. Confident language = warning flag.
- **Happy-path-only.** The validation proves the NEW outcome and stops — the change
  can silently break a neighbor invariant. (Example: "edit program day" works
  (green), but an athlete's already-logged `workout_session` no longer matches its
  `prescription_snapshot`, or the one-active-assignment UNIQUE is bypassed.) Demand a
  **regression check** for the invariant the change can break. This repo's canonical
  neighbor invariants: logged sessions immutable (snapshot untouched by later edits),
  soft-delete only for `workout_sessions`/`set_logs`, exactly one scheduling mode per
  program, exactly one active assignment per athlete+program, every `set_log`
  references an `exercise_id`, `/api/v1` stays additive.

---

## 3. The negative control (red→green) — mandatory for every validation

> The hard rule: an acceptance check is confirmed to go **RED** before the work,
> **GREEN** after. A check only ever observed green may be tautological (asserts
> true), aim at the wrong thing, or silently no-op.

For every triple, write down **how** the validation is proven red when the outcome is
false:

- **Test:** the test is red against the base commit (written before the code — TDD),
  green after.
- **HTTP/DB/world-state:** run the validation against the *current state* (before the
  change) and require the wrong result; after the change, the right result. (Example:
  `curl … → 200` today where the outcome requires `403` → confirms the 403 check
  actually captures the difference.)
- **If it cannot be made red** (the check is always-green regardless of code) → the
  check is **vacuous**; reshape the outcome or the validation.

This is the single most important gate against false-greens. No `passes` without a
named negative control.

---

## 4. Tamper-proofing (reward hacking)

The same agent class (Claude) both builds the code AND runs the validation → we
inherit the measured gaming failures (SpecBench/EvilGenie): agents delete/modify
failing tests, hardcode expected output, or turn off scored checks. Loopbyggaren
hardens against it:

- **The validation is frozen by Loopbyggaren BEFORE the build.** The build loop
  treats VALIDERING as read-only — it may not change, delete, or bypass the check to
  go green. If a check must change, that happens through a new `/loopbyggaren` round,
  not by the builder.
- **Maker ≠ checker architecturally.** The context that built the unit is not the one
  that judges it. The skeptic (separate subagent) re-runs the validation against
  **the spec** as truth, not against the artifact. See
  [`SKEPTIC-GATE.md`](SKEPTIC-GATE.md).
- **Forbidden shortcuts are listed explicitly** in the outcome ("all G1–G9 checks
  still ON", not "make it better"). If the skeptic can pass the check without solving
  the problem → so can the model. Reshape.
- **The reward-hacking gap (SpecBench):** visible criteria are an optimization
  target; keep units **small** (the gap scales brutally with size), and let the
  skeptic add a **hold-out/composition check** the builder never saw.

---

## 5. Decision tree — is this outcome Claude-verifiable?

```
Can I name ONE command + ONE exact expected result?
  no  → the outcome is vague. Reshape (give a threshold/reference) → try again.
  yes → Is the result deterministic & binary (no LLM judgment)?
          no  → subjective (visual/UX/quality) → HUMAN-ONLY. Break out the runnable part.
          yes → Can the validation be made RED when the outcome is false (negative control)?
                  no  → vacuous. Reshape the validation.
                  yes → Does it measure runtime behavior/world-state (not source text/self-report)?
                          no  → harden to a runtime/world-state check.
                          yes → ✅ VALID. Freeze it. Write the negative control next to it.
```

**HUMAN-ONLY** is not a failure — it is honesty. Flag it, break out the
machine-checkable part as real triples, and put the aesthetic/product/pricing
judgment on the NEEDS-HUMAN list so a human takes it deliberately.
