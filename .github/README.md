# .github

- `protect-main.ruleset.json` — the TARGET shape of the `protect-main` ruleset (same as keyholder's:
  require PR, block force-push + deletion, no bypass actors, and the eight blocking CI contexts from
  `docs/WORKFLOW.md` §3 as required status checks). The job `name:` strings in
  `workflows/ci.yml` MUST match these contexts character for character (em dash included).
- **Applied in full 2026-08-17** (ruleset id 20940418) right after `ci.yml` merged in slice 0
  (PR #6): the 8 `required_status_checks` contexts are ENFORCED. Re-apply the file whenever a job
  `name:` in `ci.yml` changes (a renamed context = a required check that never runs = every merge
  blocked):
  ```bash
  RID=$(gh api repos/skatasweden/jimmy-training-app/rulesets --jq '.[] | select(.name=="protect-main") | .id')
  gh api -X PUT repos/skatasweden/jimmy-training-app/rulesets/$RID --input .github/protect-main.ruleset.json
  ```
  MC1 in `PENDING-SECURITY-REVIEW.md` is ✅.
- `workflows/ci.yml` — the 8 blocking jobs + the docs-only short-circuit (`docs/WORKFLOW.md` §3),
  on `main` since slice 0.
