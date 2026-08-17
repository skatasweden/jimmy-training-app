# .github

- `protect-main.ruleset.json` — the TARGET shape of the `protect-main` ruleset (same as keyholder's:
  require PR, block force-push + deletion, no bypass actors, and the eight blocking CI contexts from
  `docs/WORKFLOW.md` §3 as required status checks). The job `name:` strings in
  `workflows/ci.yml` MUST match these contexts character for character (em dash included).
- Created 2026-08-17 WITHOUT the `required_status_checks` rule (there was no `ci.yml` yet, and a
  required context that never runs blocks every merge). The moment `ci.yml` lands (slice 0), apply
  the full file:
  ```bash
  RID=$(gh api repos/skatasweden/jimmy-training-app/rulesets --jq '.[] | select(.name=="protect-main") | .id')
  gh api -X PUT repos/skatasweden/jimmy-training-app/rulesets/$RID --input .github/protect-main.ruleset.json
  ```
  and tick MC1 in `PENDING-SECURITY-REVIEW.md`.
- `workflows/ci.yml` — created in slice 0 (`docs/WORKFLOW.md` §3).
