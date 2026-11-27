# Glossary — sv ↔ en UI terms

Swedish is the source language of every UI string; English is added in the same PR. Use these
exact terms so both languages stay consistent. Extend the table when a new domain word appears.

| sv (source) | en | notes |
|---|---|---|
| övning | exercise | |
| pass | workout | never "session" — that is the logged execution |
| program | program | |
| vecka / veckodag | week / weekday | weekly mode |
| ordningsföljd | sequence | sequence mode ("Dag 1, Dag 2 …") |
| set | set | |
| reps / repetitioner | reps | |
| vikt (kg) | load (kg) | |
| tempo | tempo | |
| vila | rest | |
| RPE | RPE | |
| superset | superset | |
| tilldelning / tilldela program | assignment / assign program | |
| träningspass (loggat) | session | the logged execution of a workout |
| logga set | log set | |
| klar | done | button label |
| starta passet | start workout | primary athlete action |
| historik | history | |
| coach | coach | |
| atlet | athlete | |
| organisation | organization | the tenant |
| inbjudan | invitation | |
| medlem | member | |
| API-nyckel | API key | |
| behörighet (API-nyckel) | scope | what a key may read/write |
| återkalla | revoke | a key stops working immediately |
| kopiera | copy | to the clipboard |
| prompt | prompt | the generated text for the coach's AI |
| personbästa (PB) | personal record (PR) | |
| rörelsemönster | movement pattern | |
| utrustning | equipment | |
| utrymme / personligt utrymme | space / personal space | the auto-created per-user org — "Mitt utrymme" / "My space" in the UI |
| utforska | explore | the public-programs surface `/utforska` |
| publicera / dela offentligt | publish / share publicly | `programs.visibility = 'public'` |
| följa (ett publikt program) | follow (a public program) | deep copy into the personal space + self-assign |
| förmåga | ability | what an account can do — the page "Förmåga" / "Abilities" (`/coach/abilities`), `athlete_abilities` |
| mätdag | measured on (day) | the day an ability was measured or tested — `measured_on`; "Mätdag" / "Measured on" in the phone's edit sheets (not "Mätt": it also reads "not hungry") |
| zon | zone | an effort zone, 1–5; a workout names it by its level word |
| mycket lätt | very easy | zone 1 (`very_easy`) |
| lätt | easy | zone 2 (`easy`) |
| måttligt | moderate | zone 3 (`moderate`) |
| hårt | hard | zone 4 (`hard`) |
| max | max | zone 5 (`max`) — also "ditt max" / "your max" = the 1RM of an exercise |
| nivå | level | the word of a zone, as the builder's chips name it |
| ansträngning | effort | how hard it feels, 1–10 — the plain word for a zone's RPE range |
| maxpuls | max heart rate | slag/min ↔ bpm |
| tröskeltempo | threshold pace | min:s per km — the pace held for about an hour |
| FTP | FTP | watts; "% av FTP" ↔ "% of FTP" |
| toppset | top set | the heaviest set of a row; "% av toppset" ↔ "% of top set" |
| angivet / ur loggen / används | entered / from the log / in use | the three columns of a max on the abilities page |
| räkna ut från ett set | work it out from a set | kilos × reps → an estimated max |
| utan vila | no rest | a row with rest 0 — one bout runs straight into the next; never "vila 0 s" |
| förra gången | last time | the quiet line in the player with what was done the previous session |
| koppla (Claude till appen) | connect (Claude to the app) | the MCP connector on the API page; "connector" stays English — it is the word in Claude's own menus |
| flöde | feed | the training of the people you follow (`/train/feed`) — never "flow" |
| kontoinställningar | account settings | the page `/konto`; "Konto" / "Account" is the phone tab that opens the account sheet |
| följa (en person) / följförfrågan | follow (a person) / follow request | one-way; the other person accepts first |
| förfrågan skickad / följer / följare | request sent / following / followers | the three states on a profile's follow button and its stats |
| notiser | notifications | the bell and its page (`/train/notifications`); "Acceptera / Avböj" ↔ "Accept / Decline" |
| om dig / profilbild | about you / profile picture | the bio (≤ 160) and avatar on Kontoinställningar |
