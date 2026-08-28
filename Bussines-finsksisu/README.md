# Finsk Sisu — the business behind the training app

> **Purpose of this folder:** this is the business home of Jimmy's coaching company (working name
> **Finsk Sisu** — spelling of the legal name TBD, see §1) — the business plan, the products, the
> athletes/clients, and the team. The rest of this repository is the *system* (the training app);
> this folder is the *business* that the system exists to enable. Read this file first — it carries
> all the context a new session (human or AI) needs to work on anything in here.
>
> It is modelled 1:1 on keyholder's [`Keyholder-Bussines/README.md`](../../redovisnings-core-functions/Keyholder-Bussines/README.md)
> (a sibling project on the same machine): same sections, same conventions, same rule that
> business docs are strategy/product material and never system documentation.
>
> **Status 2026-08-17: skeleton + first real material.** Confirmed facts: Jimmy's public profile
> (§2, `marknadsforing/`) and the ski-program working document (§4.1, `referens/skidprogram/`).
> Facts marked **TBD** are unknown; blocks marked **HYPOTHESIS** are Claude's proposals, not
> Jimmy's. §9 lists what remains to collect.

---

## 1. The businesses — Jimmy's coaching practice and the app

Two intertwined businesses, mirroring keyholder's "system + practice" pair:

1. **The coaching practice — Finsk Sisu.** Jimmy is an elite-level training coach. He designs
   training for athletes and delivers it hands-on and remotely. **TBD:** legal entity name and
   org.nr, where it is registered (Sweden / Finland), when it was founded, whether Jimmy is sole
   owner, what "elite" concretely covers (national team, pro athletes, sport(s), age groups).
2. **The system — the training app** (this repository, `CLAUDE.md` at the root). A web platform
   where Jimmy builds exercises → workouts (pass) → programs and athletes follow and log. It is
   the delivery vehicle that lets the practice scale beyond the hours Jimmy is physically
   present, without losing the coach–athlete closeness.

The two reinforce each other exactly like keyholder + the advisory practice: the practice is the
first and closest user of the app, and the app is what makes the coaching model scalable.

**DECIDED 2026-08-28 (Erik) — supersedes the 2026-08-17 "internal tool" decision: the app is a
platform where every user creates and publishes programs.** Every account gets a personal space
at signup (build + train immediately, no organization ceremony); any creator can publish a
program; every signed-in user can browse public programs on Utforska and follow one with one
tap (a private copy into their own space — the creator never sees the follower's training).
**Jimmy/Finsk Sisu remains the first-class, flagship organization exactly as before** — his org,
his athletes, his open "Följ" flow are untouched; the platform grows around him. **Still no paid
services** — no pricing, no billing; monetization remains an open question for later. (The
product decision record: the app's spec
`docs/superpowers/specs/2026-08-28-personal-space-public-programs-design.md` and
`docs/DOMAIN-MODEL.md` §2.)

**The near-term goal (2026-08-17 → 2026-08-19): within 2 days Jimmy can create programs and an
athlete can perform and log them.** The single most important thing is that the athlete can
*see and perform* a workout simply. See the app's `docs/ROADMAP.md` "2-day MVP" cut.

## 2. Who Jimmy is

**Confirmed from his public Instagram (2026-08-17, [`marknadsforing/README.md`](marknadsforing/README.md)):**
**Jimmy Taivaloja**, bio *"Manual Therapy and Strength Coach Specialist"*, contact
**jimmy@finsksisu.se**, account **@finsksisu.se** (1 219 followers). Content in **Finnish**;
athletes shown span Olympic weightlifting, swimming and general gym coaching; he appears at
Finnish coaching-education events. So: a strength coach with a manual-therapy background, a
multi-sport athlete base, Finnish-speaking audience, Swedish domain.

**From Erik's brief:** elite training coach; will personally create exercises, workouts and
programs in the dashboard; needs an API key so he (or tools he uses) can create programs and pull
data programmatically.

**From the working document ([`referens/skidprogram/README.md`](referens/skidprogram/README.md)):**
Jimmy programs with RIR/RPE per set, load as % of a rep max or max HR, top-set + back-off waves,
session-number-based progression ("Pass 1–8"), A/B variants, reusable warm-up blocks, 12-week
periodisation. That document is the reference for *how advanced* the app must be.

**Suggested by the photos in [`../Bilder/`](../Bilder/) — CONFIRM:** indoor athletics arena, team
apparel reading "FINLAND" — consistent with national-level work.

**TBD:** background and merits, base city/country, roster size, how he programs today beyond the
sheet (tools), where his athletes are. **Languages (decided 2026-08-17):** the app is built
fully translatable from day one (keyholder's i18n pattern, no hardcoded language) and starts in
**Swedish**; fi/en are added later.

→ One context file per person lives in [`team/`](team/) ([`team/jimmy.md`](team/jimmy.md)).

## 3. The core positioning — HYPOTHESIS, to be confirmed with Jimmy

Keyholder's settled positioning is "advisors, not responsible bookkeepers; whoever approves is
responsible; closeness to the client is the moat". The training analogue we *believe* holds:

- **The coach programs, the athlete performs and owns their log.** The app never "auto-coaches":
  no AI-generated programs pushed to athletes, no automatic progression without the coach's
  intent. (This mirrors keyholder's no-auto-accounting rule and is why the app's `CLAUDE.md`
  keeps AI out of Phase 1.)
- **Coach–athlete closeness is the moat**, not autopilot. The app makes Jimmy present in every
  session (his prescription, his cues, his video) even when he isn't in the room, and gives him
  the athlete's log back so the next conversation is sharper.
- **The athlete's log is the athlete's record.** Immutable once completed, exportable (GDPR), and
  never rewritten by later program edits — the same integrity stance as vouchers.
- **Structured, not prose.** Sets/reps/load/tempo/rest are data so that, in Phase 2, they roll
  up into progress reports the way accounts roll into rapporter (the "chart of exercises").

If Jimmy disagrees with any bullet, that bullet is wrong — update this section and the app's
`docs/DOMAIN-MODEL.md` §1 together.

## 4. Products

### 4.1 The first real product — the ski program (in development, Erik × Jimmy)

**[`referens/skidprogram/README.md`](referens/skidprogram/README.md)** — the working document.
Two programs share most content:

| Program | For whom | Status |
|---|---|---|
| **"Mest användarvänligt"** — the generic ski program | Anyone who skis and wants an easy-to-follow season-prep program: 4 workouts cycled ~8 times each (plyo + intervals, squat wave to a 3RM test, core + intervals, upper-body RIR circuit) + optional bonus conditioning | **Fairly finished** |
| **"Friåkaren som vill vara mer freestyle"** — freeride/freestyle off-piste niche | The freerider: 6 workouts + core + bonus; adds body-control days (slackline, trampoline, ramp, tricking), heavier top-set/back-off strength waves and a 12-week conditioning periodisation | Working draft — the hottest niche right now |

This is the launch product for the app: Jimmy's method, Erik's ski audience/marketing reach
(see keyholder's `keyholder-team/erik-wennberg.md`), delivered through the athlete surface.
Pricing, packaging and launch date: **deferred** — the app is internal and free for now (Erik 2026-08-17).

### 4.2 Beyond the ski program — HYPOTHESIS ladder to challenge

> **Parked 2026-08-17 (Erik): no prices, no paid tiers — the app is Jimmy's internal tool for
> now.** The ladder stays here only as a reference for a later conversation.

To have something to react to, a first ladder in the shape keyholder uses (bas → plus → premium):

| Tier | Working name | Idea | Price |
|---|---|---|---|
| Nivå 1 | **Program** | An athlete follows one of Jimmy's programs in the app; async check-ins | TBD |
| Nivå 2 | **Program + Coach** | Program + scheduled reviews of the athlete's log with Jimmy; program adjusted per block | TBD |
| Nivå 3 | **Elite / 1:1** | Fully individual programming, frequent contact, on-site sessions | TBD |
| Team | **Club / lag** | A club or team as one organization; several coaches; group programs | TBD |

Open product questions (move to `produkter/` as they get worked): Is Jimmy selling to
individuals, clubs, or federations? Is remote coaching already a revenue line? What do athletes
pay today, for what? Would Jimmy license the app to other coaches (the multi-coach platform
question in §1)? Is there an education product (Jimmy teaching coaches — keyholder's
"lär dig företagsekonomi" analogue: "lär dig programmera träning")?

## 5. Reference engagements and athletes

None documented yet. When real athletes/clients enter, they get **one folder per client with its
own README** under [`kunden/real/`](kunden/) — **gitignored** (athlete data is personal and
health-adjacent under GDPR; it exists only on Erik's machine, exactly like keyholder's `Kunder/`).
Fictional design personas (the composite athlete, the club coach) live in [`kunden/`](kunden/) and
ARE committed.

## 5b. The team

**[`team/README.md`](team/README.md)** — one context file per person. Current roster: Jimmy
Taivaloja (coach, product owner of the training content), Erik (builder of the app, business partner —
role split with Jimmy **TBD**), and, if the arrangement carries over from keyholder, Linus
(security). Read the person's file before working on anything involving them.

## 6. Source documents

Raw material lives in [`referens/`](referens/). The photos Erik dropped in
[`../Bilder/`](../Bilder/) (six JPGs of Jimmy coaching + a 1.4 GB "Orginal" zip) are the only
material so far; they are brand/marketing assets, not business documents, and the folder is
gitignored (size + personal photos).

| File | What it is |
|---|---|
| [`referens/skidprogram/README.md`](referens/skidprogram/README.md) + `referens/skidprogram/source/*.html` | The Finsk Sisu × Skata Sweden ski-program workbook (Google Sheets export, frozen copy; Erik's live copy is `../Tränningsprogram/Finsksisu x SkataSweden/`) — the two programs + the app UI sketches |
| [`marknadsforing/README.md`](marknadsforing/README.md) | The Instagram profile @finsksisu.se — the only marketing platform today |
| [`../Bilder/`](../Bilder/) | Photos of Jimmy coaching (gitignored) |

**Still to collect (put the file in `referens/` and add a row here):**

| Wanted | Why |
|---|---|
| Company registration / org.nr, ownership | §1 legal entity; invoicing; who owns the app |
| Any existing business plan, pitch, or price list | §4 products — replaces the hypothesis ladder |
| Jimmy's CV / merits / athlete list (anonymised) | §2 and marketing |
| More program examples beyond the ski program (other sports, individual athletes) | Confirms whether the ski-program grammar (§ referens/skidprogram §5) is Jimmy's general style |
| A typical week for Jimmy + one athlete | Roadmap priorities; the athlete surface's "today" design |
| Logo, colors, fonts if any | `app/DESIGN_SYSTEM.md` provisional tokens → real brand |

## 7. Folder structure

```
Bussines-finsksisu/
├── README.md          ← this file: all context for the folder
├── TODO.md            ← the daily working list for the business side (AI keeps it current)
├── budget/            ← current-economy AI context — read before any decision that adds cost
│                         or touches pricing (empty skeleton until numbers exist)
├── team/              ← one context md-file per person (Jimmy, Erik, …)
├── kunden/            ← athlete/club personas as characters (committed) + real/ (gitignored)
├── marknadsforing/    ← marketing context — today only Instagram @finsksisu.se
├── referens/          ← the source documents; skidprogram/ = the ski-program working document (README + source/)
└── produkter/         ← the products and the modules inside them (business plan lives here too)
```

What belongs here going forward: the affärsplan for Finsk Sisu × the app; one document per product
in `produkter/`; pricing; market analysis (a fyrfältare of coaching apps / remote-coaching
services, mirroring keyholder's education-market fyrfältare); marketing material briefs.

**Daily work items live in [`TODO.md`](TODO.md)** — the running list for systemet, affärerna, and
atleterna. Open it when the task is "what next"; keep it current when your work completes or adds
an item.

## 8. Ground rules for working in this folder

- **Everything in §1–§4 is unconfirmed until Jimmy has read it.** Prefer **TBD** over a guess;
  when you do hypothesise, label it HYPOTHESIS as done above.
- **Business documents here are strategy/product material, not system documentation** — system
  architecture lives in `CLAUDE.md`, `ARCHITECTURE_PRD.md` and `docs/` at the repo root. When a
  business decision changes the domain model (e.g. multi-coach platform vs single coach), update
  `docs/DOMAIN-MODEL.md` in the same change and say so here.
- **Real athlete data never enters git.** Personas yes; people no. `kunden/real/` is gitignored.
- Files in English (repo rule); Swedish/Finnish domain terms kept as-is; chat with Erik in Swedish.
- Costs: check [`budget/README.md`](budget/README.md) before proposing any paid service, once it
  has numbers.

## 9. Open questions — the interview list for the first Jimmy session

Answering these fills every TBD above. Take them in this order; the first four unblock the build.

**Status 2026-08-17 — Erik answered on Jimmy's behalf** (see `team/jimmy.md` "Confirmed"):
1 ✅ internal tool · 2 ✅ programs of workouts with coach-defined progression over time + athlete
favourites · 3 ⏳ unknown, keep the structured model and confirm with Jimmy · 4 ✅ overview →
detail (video + text) → mark done / adjusted / not done → history · 5–9 ⏸ later ·
10 ⏸ not relevant now. Language: translatable from day one, Swedish first.

1. **Who is the app for** — Jimmy's athletes only, Jimmy's paying product, or a multi-coach platform? (→ §1, tenancy)
2. **How does Jimmy program today** — show 2–3 real programs. Sequence-based ("day 1, day 2") or weekly ("week 3, Tuesday")? Both? Blocks/mesocycles? (→ app `docs/DOMAIN-MODEL.md` §3.3)
3. **What does one prescription contain** — sets × reps, %1RM, RPE, tempo, rest, time/distance for conditioning, supersets, notes? (→ prescription schema)
4. **What must the athlete see and do** — on a phone, in the gym: what is the minimum? Rest timer? Video? History? (→ athlete surface)
5. Sports/disciplines, roster size today, growth ambition, languages.
6. Company facts: name, org.nr, country, ownership, current revenue lines and prices.
7. Erik ↔ Jimmy: who owns what, how is the app financed, revenue split if any.
8. Existing brand assets.
9. Does Jimmy want other coaches on the platform in year 1?
10. What would make Jimmy stop using the app after a month (the failure condition)?
