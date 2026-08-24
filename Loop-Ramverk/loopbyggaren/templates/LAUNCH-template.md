<!--
  TEMPLATE — LAUNCH prompt for THE BUILD LOOP (stage ②). Loopbyggaren fills this in and
  saves it as Loop-Ramverk/loopar/<feature>/LAUNCH.md. Replace everything in <…>.

  PRINCIPLE: LAUNCH.md contains ONLY the short paste line. Everything the loop needs
  (bootstrap iteration 0, golden rules, triples, frozen validations, STOP conditions,
  endgame/git gate, hard bans) lives in THE STATE FILE — see the LOOP template's
  Bootstrap and Endgame sections. No manual preparation checklist may exist here.
-->
# Start the build loop for <feature>

Everything the loop needs lives in the state file — it bootstraps itself (iteration 0).

## Paste as ONE line (in a new session, in the project folder)

```
/loop kör bygg-loopen enligt Loop-Ramverk/loopar/<feature>/<feature>-LOOP.md — läs hela filen varje iteration och gör exakt vad den säger
```

## Stopping the loop
- `Esc` cancels a pending wakeup (no daemon — no wakeup = dead).
- The loop stops itself at a green git gate or at a STOP condition (a NEEDS-HUMAN row
  in the state file).

## After the loop (the human's steps)
Merge the PR when the eight blocking checks are green (`gh pr merge --merge
--delete-branch`) → the security row + G1–G9 gate report are already in the PR; give
the review verdict per `PENDING-SECURITY-REVIEW.md` → on `Done` →
`deploy-to-production`. Cleanup: `git worktree remove ../jt-<label>` + delete the
branch after merge.
