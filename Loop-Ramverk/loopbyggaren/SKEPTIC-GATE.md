# The skeptic gate — maker ≠ checker over the spec itself

> Before a Loop-Spec gets sign-off, Loopbyggaren runs a **skeptic pass**: a *separate*
> context (subagent) that gets **the spec as truth** — not the artifact — and is
> instructed to **try to break every VALIDERING**. Whoever wrote the spec does not
> judge it. The model is too kind to itself; a self-grading pass produces a "nodding
> loop" (false completeness). The gate is architectural, not a polite reminder.

## What the skeptic does (per triple)

For every **VAD / OUTCOME / VALIDERING** the skeptic asks these questions and must
answer with evidence, not opinion:

1. **Runnability.** Is VALIDERING an actual command Claude can run unattended *now*?
   Can I run this and get a binary result? If it is prose → **fail**.
2. **Negative control (red→green).** Is there a named way to make the check **red**
   when the outcome is false? Can I construct a known-bad state where it should fail —
   and does it? A check that cannot go red → **vacuous → fail**.
3. **Oracle independence.** Does the expected value come from a source *independent*
   of the code under test? (No snapshot of the new code's own output; no
   `expected = sameFunction`.) Especially calculations — progression math, "next
   workout" scheduling, volume/1RM roll-ups → **fail** if the oracle is
   self-referential.
4. **Runtime, not source text.** Does the check measure behavior/world-state, or only
   that code *was written* (`grep`, "the file contains…")? Static-as-behavior →
   **fail**.
5. **Determinism & binarity.** No LLM judgment, no "looks good". Subjective → flag
   **HUMAN-ONLY**, break out the runnable part.
6. **Regression.** If the change can break a neighbor invariant (immutable
   `workout_sessions`/`prescription_snapshot`, soft-delete of logged data, one
   scheduling mode per program, one active assignment per athlete+program, `set_log`
   → `exercise_id`, `/api/v1` additive-only, athlete self-scope) — is there a check
   that catches it? Missing → **demand one more**.
7. **Shortcut (reward hacking).** *Can I pass the check WITHOUT solving the problem?*
   Delete the test? Hardcode the output? Grep a comment? If yes → the check is
   gameable → **harden** (freeze the check, add a hold-out/composition check the
   builder never gets to see).

## The verdict

- **PASS** — the triple stands. Write the negative control next to VALIDERING in the
  state file.
- **RECYCLE** — the triple bounces back with one concrete line on why (which question
  it fell on). Loopbyggaren reshapes and runs the skeptic again — **max 3 rounds per
  triple**, then it is flagged HUMAN-ONLY (no infinite reshaping).
- **HUMAN-ONLY** — the outcome is genuinely non-machine-verifiable (aesthetics,
  product decision, pricing judgment, prod-only, irreversible). Break out the
  runnable part; put the rest on NEEDS-HUMAN.

## The hold-out check (against the reward-hacking gap)

SpecBench shows visible criteria saturate near 100 % while hold-out criteria diverge
(the gap grows with task size). Countermeasures the skeptic owns:

- **Keep units small** — Loopbyggaren splits any VAD that cannot be validated with a
  handful of checks. Big unit = big gap.
- **One hidden composition check** per phase: the skeptic formulates a validation that
  tests that several units *together* produce the right behavior, and that the builder
  did not see during the build.

### Two rules keyholder paid for (content-i18n, 2026-08-03)

That loop delivered nine green units, five skeptic rounds and 7/7 CI — and the
hold-out check H1 still felled it. Two rules follow, inherited here verbatim:

- **Hold-out oracles must be EXTERNAL.** H1's step 3 was initially
  `expect(rendered).toBe(i18n.t(sameKey))` — circular: it compares the resolver with
  itself and went **green** while the whole catalog was untranslated. Step 2 instead
  drew its oracle from the database at run time and could therefore never be fooled.
  *An assertion whose expected value is computed by the code under test is not an
  assertion.* Approve only hold-out checks whose answer key comes from outside: the
  DB, a migration, a pinned line from the spec — never the system's own answer.
- **Review the NEEDS-HUMAN notes as if they were findings.** The defect H1 found was
  already written down as a dashboard note, as a code comment ("human translation
  still pending"), and — worst — as a **requirement** in a blocking test. A
  deliberately deferred thing and a broken thing look identical in documentation. The
  skeptic must therefore ask of every NEEDS-HUMAN line: *"if this is never done, what
  does the user see?"* If the answer is "wrong language / wrong number / wrong
  workout on screen", it is not a note — it is an open defect, and it must carry a
  validation, not a footnote.

## Source of truth

The skeptic reads **the spec** (VAD/OUTCOME) and asks "does VALIDERING prove this?".
It does NOT read the build loop's self-report or transcript. Grade world-state, never
self-report. A confident "it works" without runnable proof is itself a warning flag.
