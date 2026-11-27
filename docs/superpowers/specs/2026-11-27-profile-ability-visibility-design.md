# Choose which abilities show on your profile — design (2026-11-27)

Short design (a small change). Builds on the social layer
(`2026-11-26-social-feed-design.md` §5.2/§5.5) and the abilities
(`2026-11-23-abilities-zones-mcp-design.md`, `2026-11-27-phone-abilities-edit-design.md`).

## Intent

Erik, 2026-11-27: a person should be able to choose which of their abilities the people who follow
them can see. Somebody may not want followers to see their body weight. The profile page must still
look good, whatever is hidden.

Decided by Erik:

- **Body weight is hidden from the start**, for new accounts and for every account that exists
  today. Everything else shows, as it does now.
- **Any of the others can be hidden too**, one by one.

## Goals

- One choice per ability: Maxpuls, FTP, Tröskeltempo, VO2max, Kroppsvikt, and **Styrka** (the whole
  per-exercise max list as one choice).
- The hidden values never leave the server for anybody but their owner: not on the profile page,
  not in `GET /api/people/:userId`, not in `GET /api/v1/people/:id`, not through MCP `get_person`.
- The profile shows only what is both visible and filled in. A section with nothing left is not
  drawn at all. No row ever reads "—" on a profile (it does today for a value never entered).
- Your own profile shows exactly what your followers see, with a quiet line saying what is hidden
  and a way to change it.
- The choice can be made in the app (phone and computer), through `/api/v1`, and through MCP.

## Non-goals

- Hiding the stats (sessions, time, kilos, followers) or posts. Posts carry no abilities.
- Different choices for different followers. One choice for everybody who follows you.
- Hiding single exercises inside Styrka.
- The zones: they are never on a profile.

## Anti-goals

- A viewer must never be able to tell a hidden value from one that was never entered.
- Hiding must never change the person's own abilities, their history or the coach's numbers. It
  is about what others see, nothing else.

## Approaches

1. **Chosen — one list on the account of what is hidden.** `user_profiles.hidden_abilities text[]`,
   default `{body_weight_kg}`, written through the existing profile engine (`updateOwnProfile`:
   `PATCH /api/user/profile`, `PATCH /api/v1/profile`, MCP `update_profile`) and applied in the one
   place that builds what a follower sees (`readProfileContent` in `server/social/profile.ts`). One
   column, no new route, no new engine.
2. A table with one row per choice: more flexible than six switches need, and it costs a new engine
   and new routes for no gain.
3. A flag on each `athlete_abilities` row: does not work. A value never entered has no row, Styrka is
   many rows, and the history trigger would record a visibility change as a change of the ability.

## Design

**Data.** Migration: `ALTER TABLE user_profiles ADD COLUMN hidden_abilities text[] NOT NULL DEFAULT
'{body_weight_kg}'` — the default also fills every existing row, which is the decided backfill.
A CHECK keeps the values inside the closed list
`max_hr_bpm, ftp_w, threshold_pace_s_per_km, vo2max, body_weight_kg, strength`. Column comment in
English. GDPR export includes the column.

**Server.** The keys are a closed list next to `PERSON_METRICS` (`PROFILE_ABILITY_KEYS` = the five
person metrics + `strength`). `updateOwnProfile` accepts `hidden_abilities` as the whole list
(replace, not patch): an array of known keys; unknown key or not an array → 400
`invalid_hidden_abilities`; duplicates dropped; stored in the list's canonical order.
`OwnProfileDto` gains `hidden_abilities`. `readProfileContent` reads the list and:

- a hidden metric → `null` in `abilities.metrics` (the same as never entered — anti-goal 1);
- `strength` hidden → `abilities.exercises: []` and `best_lifts: []`.

The owner's own profile goes through the same filter, so it shows what followers see. The owner's
own abilities (`/api/abilities/...`, `/api/v1/abilities`) are never filtered.

**API.** `/api/v1` 1.10.0, additive: `hidden_abilities` on `OwnProfile` and `OwnProfilePatch`, the
`/people/:id` summary says hidden abilities read as null / empty. MCP `update_profile` and
`get_profile` descriptions name it (the AI asks the person first, like every profile change).
`docs/EXTERNAL-API.md` updated.

**Phone and computer — the switches.** A section **"Syns på din profil"** at the bottom of the
Förmåga page (`/train/abilities`), and the same component on the computer's Förmåga page
(`/coach/abilities`). One line under the heading: followers see what is on; body weight starts
off. Then six 64px rows (`role="switch"`, `aria-checked`): label left, a switch right (on = the
accent green, off = a hairline track), `active:bg-paper-2`. A tap saves at once — no Spara button;
the row shows the new state immediately and goes back with an error line if the save fails. One
save at a time (a tap while saving waits or is ignored), so two quick taps never overwrite each
other.

**The profile page.** The read-only `Metrics` list (used only by the profile) shows only the
metrics that have a value; with none, its section (heading included) is not drawn. Styrka as today
when the list is non-empty. With neither, the page goes straight from the numbers to Inlägg — the
same spacing as any two sections, no empty block. On your own profile, under the numbers: a muted
line "Dolt för dina följare: Kroppsvikt, FTP" when something is hidden, and a 48px secondary link
"Välj vad som syns" to the switches. All text through `t()`, Swedish source + English.

## Left to the builder

The exact copy (within the voice of the Förmåga page), the switch drawing, where the link lands on
the computer, and the test list — a happy path and the rule it protects for the server (hidden →
null/empty for a follower and for yourself, unfiltered on your own abilities, bad input 400), and
the profile page states (all hidden, some hidden, none entered) at 320 and 375 px.
