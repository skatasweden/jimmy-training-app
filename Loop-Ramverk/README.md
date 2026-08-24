# Loop-Ramverk (jimmy-training edition)

> **What this is:** a multi-stage workflow that takes an **idea for an implementation**
> all the way to **deployed code** — through a chain of loops where every stage has an
> *objective, Claude-verifiable* gate before work may advance. The goal: build new
> things, validate against a clear target, and always be able to **see** where we are.

This is the jimmy-training port of keyholder's Loop-Ramverk
(`redovisnings-core-functions/Loop-Ramverk/` — the parent design). Same golden rule,
same pipeline shape, same templates — recalibrated to this repo's runtime (one
Cloudflare Worker, workerd locally), its CI (eight blocking checks), its security hub
(`PENDING-SECURITY-REVIEW.md`) and its guardrails (G1–G9, athlete scope, immutable
session logs). The folder keeps the parent's name so navigation is identical across
both projects. The only piece that must live elsewhere is the *skill entry point*
(`/loopbyggaren`) in `.claude/skills/loopbyggaren/SKILL.md` — it is thin and points here.

---

## The big loop (the target picture)

```
   ┌──────────────────────────────────────────────────────────────────────────┐
   │  IDEA  (half-finished — a draft, a sketch, a thought)                     │
   │   │                                                                      │
   │   ▼                                                                      │
   │  ⓪  PRE-STUDY  (/forstudien)                ← NOT PORTED YET             │
   │      Exists in keyholder; port it from there when an idea touches         │
   │      schema, money/pricing, permissions, a new domain, or a               │
   │      hard-to-undo choice. Until then: Loopbyggaren interviews the         │
   │      user and marks unresolved product questions [NEEDS CLARIFICATION].   │
   │   │                                                                      │
   │   ▼                                                                      │
   │  ①  LOOPBYGGAREN  (/loopbyggaren)           ← BUILT (this port)          │
   │      Turns the idea into a machine-checkable Loop-Spec.                   │
   │      Every unit of work is a triple:                                      │
   │        VAD        – what to build (one small unit)                        │
   │        OUTCOME    – observable target state when the unit is done         │
   │        VALIDERING – exact command Claude runs that PROVES the outcome     │
   │      Golden rule: every OUTCOME must be Claude-verifiable.                │
   │      A skeptic pass (maker ≠ checker) kills false-greens before sign-off. │
   │      Out: state files + LAUNCH prompt + a visible status dashboard.       │
   │   │                                                                      │
   │   ▼   (git gate: blocking CI green on the exact head_sha?)               │
   │  ②  THE BUILD LOOP  (/loop dynamic, driven by the generated spec)        │
   │      Runs the Loop-Spec: build each VAD, run its VALIDERING; `passes`     │
   │      flips only on green. One verified unit per iteration.                │
   │      Endgame: PR + security-queue row + gate report IN THE SAME PR.       │
   │   │                                                                      │
   │   ▼                                                                      │
   │  ③  SECURITY REVIEW  (PENDING-SECURITY-REVIEW.md — the hub)              │
   │      This repo has no /sakerhetsloop skill (yet). The queue row +         │
   │      G1–G9 gate report land in the build PR itself (hub golden rule       │
   │      #1); the review verdict is given by a human or a fresh               │
   │      maker≠checker session per the hub's own rules.                       │
   │   │                                                                      │
   │   ▼                                                                      │
   │  ④  DEPLOY  (.claude/skills/deploy-to-production/)  ← EXISTS             │
   │      staging → smoke test → prod from the SAME commit.                    │
   └──────────────────────────────────────────────────────────────────────────┘
```

**Why ⓪ and ① are two stages, not one:** they answer different questions, and merging
them makes one an excuse for the other.

| Stage | The question it owns | Fails as |
|---|---|---|
| ⓪ Pre-study | **WHAT should be built, WHY, and is it smart in our system?** | a bad idea with perfect validations — green all the way to prod |
| ① Loopbyggaren | **HOW do we PROVE we built it?** | a good idea nobody can show got finished |

**Why this order works:** because Loopbyggaren forces *every* outcome to carry a
Claude-runnable validation, "done" becomes objective in every later stage — the build
loop has a real gate, the git gate has something to check, and the security review
receives a clean, auditable change.

---

## Folder map

```
Loop-Ramverk/
├── README.md                     ← you are here (vision + map + status)
├── PIPELINE.md                   ← the stages' handoff contracts (who gives what to whom)
├── LOOP-PLAYBOOK.md              ← general loop knowledge (shared brain; read once)
│
├── loopbyggaren/                 ← stage ①'s reference material
│   ├── VALIDATION-TAXONOMY.md    ← what counts as "Claude-verifiable" (+ counterexamples)
│   ├── SKEPTIC-GATE.md           ← how the maker≠checker pass attacks every validation
│   └── templates/
│       ├── LOOP-template.md      ← one-file state template (code builds) with VAD/OUTCOME/VALIDERING
│       ├── TASKS-template.json   ← three-file state template (sweeps) with the triple
│       ├── LAUNCH-template.md    ← the paste-once prompt that starts the build loop
│       └── ref-*.md              ← general playbook references (engines/templates/failure-modes)
│
├── loopar/                       ← HOME for generated Loop-Specs (one folder per feature)
│   └── <feature>/                ← Loopbyggaren writes here (spec + handoff.json + LAUNCH.md)
│
└── (loopar-forstudien/ + forstudien/ arrive if/when stage ⓪ is ported from keyholder)
```

The invocable skill lives in `.claude/skills/loopbyggaren/SKILL.md` (must live there
for `/loopbyggaren` to work) and points in here.

---

## Quick start

```
/loopbyggaren <an idea for an implementation>
```

Loopbyggaren interviews you, decomposes the idea into VAD/OUTCOME/VALIDERING triples,
forces every outcome to be Claude-verifiable, runs the skeptic pass, and writes a
finished Loop-Spec to `Loop-Ramverk/loopar/<feature>/` with a status dashboard and a
LAUNCH prompt. Full procedure:
[`.claude/skills/loopbyggaren/SKILL.md`](../.claude/skills/loopbyggaren/SKILL.md).

Then start the build loop with the one-line LAUNCH prompt (recommended: a fresh
session, so the builder gets clean context and this session stays Loopbyggaren's).

## Status

| Stage | Name | Status |
|------|------|--------|
| ⓪ | Pre-study | ⚪ not ported (lives in keyholder; port on demand) |
| ① | Loopbyggaren | 🟢 built (`/loopbyggaren`) |
| ② | Build loop | 🟢 runs today via `/loop` + the generated state file |
| ③ | Security review | 🟡 via the `PENDING-SECURITY-REVIEW.md` hub (no `/sakerhetsloop` skill yet) |
| ④ | Deploy | 🟢 exists (`deploy-to-production` skill) |
