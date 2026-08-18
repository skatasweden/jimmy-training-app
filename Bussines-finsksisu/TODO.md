# Finsk Sisu Business — TODO

> **Daily working list for Erik (business side of the training app). AI keeps it current.**
> Same rules as keyholder's `Keyholder-Bussines/TODO.md`: update, don't rewrite; every item is
> dated `(added YYYY-MM-DD)` / `(done YYYY-MM-DD)`; done items move to the Klart-logg (newest
> first), never deleted; `- [ ]` open · `- [x]` done · `**BLOCKED:**` with what it waits on;
> 🚨 urgent · 🟡 important soon · no emoji = backlog; one line per item, details in linked docs;
> two blank lines around every `---` divider.
>
> **"Pågående just nu" is Erik's scratchpad, not a task list** — never delete or rewrite his lines.

## Pågående just nu

_(empty)_


---


## 0. Context to collect

- [ ] 🟡 Confirm with Jimmy what one prescription contains (sets×reps, %RM, RPE/RIR, tempo, rest, supersets — Erik: "vet inte") → `docs/DOMAIN-MODEL.md` §3.2 (added 2026-08-17)
- [ ] 🟡 Verify Erik's interview answers with Jimmy himself (`team/jimmy.md` "Confirmed" section) at the first real interview (added 2026-08-17)
- [ ] Answer the program questions in `referens/skidprogram/README.md` §6 with Jimmy (Pass-n progression general? 3RM source? Uppvärmning C, Disco Core) — deferred by Erik (added 2026-08-17)
- [ ] Get 1–2 of Jimmy's programs for OTHER athletes/sports into `referens/` to confirm the ski-program grammar is his general style (added 2026-08-17)
- [ ] Company facts + Erik↔Jimmy arrangement into `README.md` §1 and `team/` — deferred by Erik ("skippa nu") (added 2026-08-17)
- [ ] Instagram questions (`marknadsforing/README.md`): who posts, sells via DM?, is finsksisu.se a website?, other channels? — deferred (added 2026-08-17)
- [ ] Linus as security owner? Erik: maybe, in a few weeks — ask again ~2026-09-01 (added 2026-08-17)


---


## 1. Systemet — the app

- [ ] 🚨 **2-day MVP, target 2026-08-19:** Jimmy creates programs, athlete sees + performs + logs; simplest possible athlete flow — cut defined in app `docs/ROADMAP.md` "The 2-day MVP cut" (added 2026-08-17)
- [ ] 🚨 Day 1: bootstrap (slice 0) + auth/org/invitations + exercises + workouts + `sequence` programs + assign
      — status 2026-08-18: bootstrap + auth/org/memberships SHIPPED (PR #22, prod tag `7b2ddf9`);
      invitations replaced by open org + "Följ" (decision 2026-08-18, PR #23; invitations → slice 2b);
      exercises / workouts / programs / assign remain (added 2026-08-17)
- [ ] 🚨 Day 2: athlete surface (overview → detail w/ video+text → done/adjusted/skipped → history) + favourite workouts page + first deploy so Jimmy can log in (added 2026-08-17)
- [ ] 🟡 **OpenDNS flag follow-up (~2026-08-20):** verify the malware flag is gone from home Wi-Fi
      (`dig +short @192.168.1.1 finsksisu.app` → `188.114.x.x`, not `146.112.x.x`); Content Category
      ticket #11474311 RESOLVED/FIXED 2026-08-17 16:00 UTC, Web Reputation ticket ("Questionable" →
      Not Malicious) submitted 2026-08-17 16:39 UTC — check it at https://talosintelligence.com/tickets;
      Umbrella DNS still returned the block IP at 16:45 UTC (added 2026-08-17)
- [ ] Fill remaining TBDs in `team/jimmy.md` after the interview (added 2026-08-17)
- [ ] Fold `referens/skidprogram/README.md` §5 requirements into app `docs/DOMAIN-MODEL.md` (blocks, session-indexed progression, load kinds, per-athlete override) — done for the summary; schema details when slice 3–5 start (added 2026-08-17)


---


## 2. Affärerna — products, pricing, plan

_Parked 2026-08-17 (Erik): the app is Jimmy's internal tool, no paid services now._

- [ ] Ski program: pricing, packaging (generic vs friåkaren), launch date, who sells to whom — parked, internal for now (added 2026-08-17)
- [ ] Replace the HYPOTHESIS ladder in `README.md` §4.2 with Jimmy's real offer beyond the ski program — parked (added 2026-08-17)
- [ ] `budget/README.md` — first numbers (costs of the stack; any revenue) — parked (added 2026-08-17)


---


## 3. Atleterna — real clients

_(none yet — one folder per client under `kunden/real/`, gitignored)_


---


## Klart-logg

- [x] ✅ **Design Edition 2 live:** the start page is the reference design for the whole app — every
      surface (auth, org picker, coach, athlete, account, e-mails) rebuilt in its world; `DESIGN.md`,
      `app/DESIGN_SYSTEM.md`, `design-library/brandbook.html` Edition 2 (PR #25/#26); deployed to prod
      tag `ae3ef15` incl. the four auth e-mail templates (added 2026-08-18, done 2026-08-18)
- [x] ✅ Brand assets → `app/DESIGN_SYSTEM.md` real tokens — resolved by Design Edition 2: the tokens ARE
      the start page's (paper/ink/one green, Bricolage Grotesque + Inter); IG portrait + `finsksisu.se`
      no longer needed for this (added 2026-08-17, done 2026-08-18)
- [x] ✅ **Slice 1 shipped — auth + organizations + memberships** (PR #22, prod tag `7b2ddf9`, first schema
      deploy: 3 migrations); "invitations" replaced by open org + "Följ" self-join (decision 2026-08-18,
      PR #23, invitations deferred to slice 2b) — see app `docs/ROADMAP.md` (added 2026-08-17, done 2026-08-18)
- [x] ✅ **OpenDNS false positive reported:** root cause = Telenor's Umbrella-based DNS resolving `finsksisu.app`
      to `hit-malware.opendns.com` (prod itself healthy); Cisco Talos Content Category ticket submitted
      2026-08-17 15:59 UTC (Sports and Recreation) → RESOLVED/FIXED 16:00 UTC; Web Reputation ticket submitted
      16:39 UTC (pending) — follow-up item in §1 (added 2026-08-17, done 2026-08-17)
- [x] ✅ Decide "who is the app for" → Jimmy's internal tool, athletes get access, no payments; `README.md` §1 + app `docs/DOMAIN-MODEL.md` §2 + `docs/ROADMAP.md` updated (added 2026-08-17, done 2026-08-17)
- [x] ✅ First interview list §9 q1–4 answered by Erik (q3 unknown → kept structured); recorded in `team/jimmy.md` "Confirmed" (added 2026-08-17, done 2026-08-17)
- [x] ✅ Decide locale priority → fully translatable from day one, Swedish first, fi/en later (added 2026-08-17, done 2026-08-17)
- [x] ✅ New requirements from Erik recorded: athlete favourite workouts (`docs/ROADMAP.md` slice 7b, `workout_favorites`), per-exercise done/adjusted/skipped outcome (`set_logs.outcome`) (added 2026-08-17, done 2026-08-17)
- [x] ✅ Instagram context (`marknadsforing/`) + ski-program working doc transcribed (`referens/skidprogram/`) (added 2026-08-17, done 2026-08-17)
- [x] ✅ Business folder + README skeleton created (added 2026-08-17, done 2026-08-17)
