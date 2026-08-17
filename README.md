# Jimmy Training App

Web-based training platform: an elite coach builds exercises, workouts (pass) and programs in a
dashboard; athletes follow a program and log their sets in a super-simple, mobile-first surface.

Built as a deliberate sibling of keyholder (the Swedish accounting system): same stack (Supabase,
Hono + React/Vite on **one** Cloudflare Worker — API and SPA on the same origin, the same workerd runtime locally and in prod, see `docs/RUNTIME-PARITY.md`), same architecture rules, same security
gate, same external-API model.

**Start here:** [`CLAUDE.md`](CLAUDE.md) (rules) → [`docs/ROADMAP.md`](docs/ROADMAP.md) (what to
build, in order) → [`docs/DOMAIN-MODEL.md`](docs/DOMAIN-MODEL.md) (what the data is) →
[`SETUP.md`](SETUP.md) (get it running) → [`Bussines-finsksisu/README.md`](Bussines-finsksisu/README.md) (the business: Jimmy, products, athletes).

Status: documentation + rules only — no code yet (Phase 1 slice 0 is next).
