# Tränningsprogram — all training-program source material

This folder collects **every real training program** Erik and Jimmy work from — the raw source
files (PDF, Google Sheets HTML exports) AND an AI-readable markdown transcription of each. The
originals are kept verbatim; the markdown twin is what Claude/AI should read (much faster and
cheaper than parsing a PDF or a Sheets HTML export).

**Convention — MANDATORY:** every program file added here gets a markdown sibling in the same
folder (transcribed faithfully, Swedish kept as written where the source is Swedish). When you add
a PDF/HTML/DOCX, transcribe it in the same change and add a row to the index below.

Why these files matter to the build: the real programs set the bar for the app's prescription
model (`docs/DOMAIN-MODEL.md` §6) — blocks, session-indexed "Pass 1–8" progression, %RM/RPE/RIR
loads, top-set + back-off, per-athlete overrides, weekly waves. Never simplify the schema below
what these documents contain.

## Index

| Source | AI-readable version | What it is |
|---|---|---|
| [`Finsksisu x SkataSweden/`](Finsksisu%20x%20SkataSweden/) (Google Sheets workbook exported to HTML — Erik's live copy) | [`../Bussines-finsksisu/referens/skidprogram/README.md`](../Bussines-finsksisu/referens/skidprogram/README.md) (full transcription + requirements analysis; frozen copy of the HTML in `../Bussines-finsksisu/referens/skidprogram/source/`) | The Finsk Sisu × Skata Sweden ski-program workbook: the generic ski program ("Mest Användar vänligt", 4 workouts × Pass 1–8), the freerider/freestyle program (6 workouts, 12-week strength wave + conditioning periodisation), slackline pass, training-type taxonomy, and the Blad8–10 app UI sketches. |
| [`12-week warm-up protocol.pdf`](12-week%20warm-up%20protocol.pdf) | [`12-week-warm-up-protocol.md`](12-week-warm-up-protocol.md) | A 12-week warm-up protocol (written for swimmers; foam roller / yoga block / band; Core–Hips–Shoulders weekly rotation → self-selected triads → consolidated peak + deload). |

## Pointers

- Domain model & what the programs prove the app must express → `docs/DOMAIN-MODEL.md` §6 and
  `Bussines-finsksisu/referens/skidprogram/README.md` §5.
- The business context (Jimmy, Finsk Sisu, products) → `Bussines-finsksisu/README.md`.
