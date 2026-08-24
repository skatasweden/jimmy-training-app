# loopar/ — home for generated Loop-Specs

One folder per feature, written by `/loopbyggaren` (stage ①) and executed by the
build loop (stage ②):

```
loopar/<feature>/
├── <feature>-LOOP.md   ← one-file spec (code builds)   — OR —
├── TASKS.json + PROGRESS.md + guardrails.md  ← three-file spec (sweeps/audits)
├── LAUNCH.md           ← the one paste line that starts the build loop
└── handoff.json        ← machine-readable pipeline position (see ../PIPELINE.md)
```

Specs are process artifacts: commit them (docs lane) so a cold session can resume any
loop. Never edit a frozen VALIDERING here to make a build go green — that change goes
through a new `/loopbyggaren` round.
