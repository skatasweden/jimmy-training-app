---
name: todo-update
description: File whatever Erik dictates into Bussines-finsksisu/TODO.md — the daily business list for the training app / Finsk Sisu — in the right section and the file's exact format. Use when the user writes "/todo-update <text>", "lägg in i TODO", "skriv upp det här på todo-listan", "lägg till på affärs-todon", "markera X som klart i TODO", "det där är gjort — uppdatera TODO", or otherwise dictates something that belongs on the business TODO list. Also use when asked to change priority/urgency on an existing item or to paste something into the "Pågående just nu"-scratchpad.
---

# TODO-Update

**In one line:** everything the user writes after `/todo-update` is dictation for
`Bussines-finsksisu/TODO.md`. Read the file, decide where each piece belongs, edit surgically,
report back what changed. Never rewrite the file.

Target file (absolute):
`/Users/erikwennberg/Desktop/Project-jimmy-training-app/Bussines-finsksisu/TODO.md`

This file has its own maintenance contract in the blockquote at the top of it ("Daily working
list for Erik … AI keeps it current" + the rule list). **That block is the authority.** This
skill is the procedure for obeying it. If the two ever disagree, the file wins — and say so in
the report. Sibling of keyholder's `todo-update` (`Keyholder-Bussines/TODO.md`), same contract.

---

## Procedure

### 1. Get today's date — never guess it

```bash
date +%F
```

Every added item is stamped `(added YYYY-MM-DD)`; every completed item also gets
`, done YYYY-MM-DD`. Use the shell date, not the date from context or memory.

### 2. Read the whole TODO.md

Read it top to bottom, every time. Sections move, rules get amended, and items may already
exist. You need the current section list and the current rule block before you touch anything.

### 3. Classify the dictation

The input is free-form Swedish speech. Decide which of these it is (it can be several at once —
handle each separately):

| Input looks like | Action |
|---|---|
| A new thing to do | Add a `- [ ]` item to the right section (§4 + §5) |
| "X är klart / gjort / deployat / mergat" | Find the item, mark it done and move it (§6) |
| "X brådskar nu" / "det är inte akut längre" | Change the priority emoji in place, nothing else |
| A hard date ("Jimmy ska ha det 19/8", "demo för laget 1/9") | Item with the date spelled out; if the file has a deadlines section, it goes there (§4) |
| A question for / fact to confirm with Jimmy | **§0 Context to collect** |
| Notes about a real athlete/client | The athlete's subsection under **§3 Atleterna** |
| "jag kör en loop nu" / pasted session output | Append to **Pågående just nu** (§7) |
| A question, or "vad ligger på todon?" | Just answer from the file — do not write |

**If you genuinely cannot tell which section an item belongs to, ask** — one short question, then
file it. Do not invent a new section, and do not park it at the bottom "for now".

### 4. Pick the section

Current sections (verify against the file — it evolves; a `Viktiga datum & deadlines` section
may be added on the keyholder pattern when the first hard external date appears):

- **Pågående just nu** — Erik's scratchpad (see §7). Not a task list.
- **§0 Context to collect** — open questions for Jimmy, facts to confirm, material to gather
  (interview answers, brand assets, other programs). Anything "ask Jimmy" lands here.
- **§1 Systemet — the app** — product/platform work: MVP cut, slices, features, business-visible
  bugs/friction, quick wins. It references the app's `docs/ROADMAP.md` — link the slice, do not
  restate it.
- **§2 Affärerna — products, pricing, plan** — the coaching business: products, pricing,
  packaging, budget. **Parked 2026-08-17** (app is Jimmy's internal tool, no paid services) — new
  items still go here, marked `parked` unless Erik says the parking is lifted.
- **§3 Atleterna — real clients** — one `####` subsection per real athlete/client. Real athlete
  data never enters git beyond a name/pointer; details live in `kunden/real/` (gitignored).
- **Klart-logg** — done items only, newest first. Nothing is ever deleted from the file; it
  lands here.

### 5. Write the item in the file's exact format

```
- [ ] 🚨 **Short bold title:** rest of the item in one sentence → `linked/doc.md` (added 2026-08-17)
- [ ] Plain one-line item without a bold title — the common form in §0/§2 (added 2026-08-17)
```

Match the surrounding items: bold titles are used for headline items (the MVP line in §1), plain
lines everywhere else. Non-negotiables, all taken from the file's own rule block and its
existing items:

- **Checkbox:** `- [ ]` open · `- [x]` done · prefix `**BLOCKED:**` with what it waits on.
- **Priority emoji:** `🚨` urgent (hard deadline / must happen now) · `🟡` important soon (has a
  date but not burning) · **no emoji** = normal backlog. Default to **no emoji** unless the
  dictation actually signals urgency — inflation here destroys the signal.
- **Date stamp** at the end, always: `(added YYYY-MM-DD)`.
- **Short.** One item = one thought, one line (wrap at ~100 chars, continuation indented to align
  under the text). Details belong in a linked document — `team/jimmy.md`, a `kunden/` README,
  the app's `docs/ROADMAP.md` / `docs/DOMAIN-MODEL.md` — not in this file. If the dictation is
  long, write the one-line item and put the substance where it belongs, then link it.
- **Links** are relative from `Bussines-finsksisu/`, e.g. `` `team/jimmy.md` `` or, for app docs,
  "app `docs/ROADMAP.md`" the way existing items do it.
- **Deferrals/parking** are written in-line the way the file does: `— deferred by Erik ("skippa
  nu")`, `— parked`, `— ask again ~2026-09-01`.
- **Spacing:** keep two blank lines above and below every `---` divider. Do not collapse them.
- **Language:** the file is written in **English** (repo rule: files in English; Swedish/Finnish
  domain terms such as *pass*, *friåkaren*, *Klart-logg* stay as-is). Erik dictates in Swedish —
  translate the item to English, keep quoted Erik-verbatims in Swedish inside quotes, exactly
  like `— deferred by Erik ("skippa nu")`. Proper å/ä/ö where Swedish survives.

### 6. Marking something done

Three steps, in order — the file forbids deleting anything:

1. Find the open item, in whichever section it sits.
2. Move the whole item to the top of **Klart-logg** (newest first), rewritten as:
   `- [x] ✅ <item> — what actually shipped, incl. PR nr / deploy status (added <original date>, done <today>)`
   Keep the **original** added-date. Add ✅ next to the checkbox. Match the existing Klart-logg
   lines (they name the docs/PRs that changed).
3. Delete the line from its old section — this is the one deletion that is allowed, because the
   item survives in the Klart-logg.

If the item is a **sub-item** of a parent (like "Day 1" / "Day 2" under the 2-day MVP), tick it
`- [x]` in place and leave it under the parent; only move the *parent* when the whole thing is
done. Say which you did.

If you cannot find a matching open item, say so and ask before writing anything to the
Klart-logg — a done-entry with no history is worse than a question.

### 7. The "Pågående just nu" scratchpad — special rules

This section is Erik's clipboard, explicitly **not authoritative**. The file's rules bind you:

- **Never delete or rewrite Erik's pasted lines.** `_(empty)_` is the placeholder — replace it
  with the first real line, never leave both.
- You may **add** a line for a long-running job you start.
- You may mark a line `⚠️ likely stale` **with the evidence** — nothing more.
- Read it for context when asked "vad är på gång?", but confirm real status against §0–§3 and
  the Klart-logg before acting on anything in it.

### 8. Edit surgically

Use `Edit` with a unique anchor, one edit per item. **Never** `Write` the whole file, never
reorder sections, never reflow untouched text, never "tidy up while you're in there". A diff
from this skill should show only the lines you added or moved.

### 9. Report back — Swedish, short

```
Lade in i §<sektion>:
- [ ] 🟡 **<title>:** … (added 2026-08-17)

Ingen annan rad rördes.
```

If you made a judgment call (chose a section, set an emoji, dropped urgency, split one dictation
into two items, translated a term), say it in one line so Erik can correct it immediately.

---

## Committing

**Default: do not commit.** Erik keeps TODO.md dirty in the main folder as a live working file,
and this folder is sacred — no `git checkout`/`commit`/`push` from an agent (CLAUDE.md,
"Parallel Sessions & Worktree Isolation"). `/sync-local` knows to leave it alone.

Only if Erik explicitly asks to get it onto `main`: it is a docs-only change → own worktree,
`docs(business): …` commit, PR, merge (`docs/WORKFLOW.md` "Docs-only" lane; use the
`push-ultra-fast` skill once it exists in this repo). Never commit inside the main folder.

---

## Red flags

| Thought | Reality |
|---|---|
| "This is messy, let me restructure the file" | The rule is *update, don't rewrite*. Never reorganize unasked. |
| "I'll skip the date, it's obvious" | Every item carries `(added …)`. Run `date +%F`. |
| "This feels important — 🚨" | 🚨 means hard deadline. Everything urgent = nothing urgent. |
| "I'll delete the finished item" | Nothing is deleted. It moves to Klart-logg. |
| "The scratchpad is stale, I'll clean it" | It is Erik's. Mark `⚠️ likely stale` with evidence, nothing more. |
| "I'll add the full background inline" | One line here; the substance goes in a linked doc. |
| "Erik dictated in Swedish, I'll write it in Swedish" | The file is English by repo rule — translate, keep his quotes verbatim. |
| "§2 is parked, I'll drop this pricing note" | Parked ≠ closed. File it in §2 marked `parked`. |
| "I'll put the Jimmy-question in §1 since it's about the app" | Anything "confirm with Jimmy" is §0 Context to collect. |
