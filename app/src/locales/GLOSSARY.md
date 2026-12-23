# Glossary — UI terms (sv source, en, fi)

Swedish is the source language of every UI string; English is added in the same PR. Use these
exact terms so both languages stay consistent. Extend the table when a new domain word appears.

| sv (source) | en | fi | notes |
|---|---|---|---|
| övning | exercise | liike | |
| pass | workout | treeni | never "session" — that is the logged execution |
| program | program | ohjelma | |
| vecka / veckodag | week / weekday | viikko / viikonpäivä | weekly mode |
| ordningsföljd | sequence | järjestys | sequence mode ("Dag 1, Dag 2 …") |
| set | set | sarja | |
| reps / repetitioner | reps | toistot | |
| vikt (kg) | load (kg) | kuorma (kg) | |
| tempo | tempo | tempo | |
| vila | rest | lepo | |
| RPE | RPE | RPE | |
| superset | superset | supersarja | |
| tilldelning / tilldela program | assignment / assign program | ohjelman seuraaminen / ota ohjelma käyttöön | |
| träningspass (loggat) | session | treeni (kirjattu treeni) | the logged execution of a workout |
| logga set | log set | kirjaa sarja | |
| klar | done | valmis | button label |
| starta passet | start workout | aloita treeni | primary athlete action |
| historik | history | historia | |
| coach | coach | valmentaja | |
| atlet | athlete | urheilija | |
| organisation | organization | organisaatio | the tenant |
| inbjudan | invitation | kutsu | |
| medlem | member | jäsen | |
| API-nyckel | API key | API-avain | |
| behörighet (API-nyckel) | scope | oikeus | what a key may read/write |
| återkalla | revoke | peru | a key stops working immediately |
| kopiera | copy | kopioi | to the clipboard |
| prompt | prompt | kehote | the generated text for the coach's AI |
| personbästa (PB) | personal record (PR) | ennätys (OE) | |
| rörelsemönster | movement pattern | liikemalli | |
| utrustning | equipment | välineet | |
| utrymme / personligt utrymme | space / personal space | tila / oma tila | the auto-created per-user org — "Mitt utrymme" / "My space" in the UI |
| utforska | explore | Selaa | the public-programs surface `/utforska` |
| publicera / dela offentligt | publish / share publicly | julkaise / jaa julkisesti | `programs.visibility = 'public'` |
| följa (ett publikt program) | follow (a public program) | seurata (julkista ohjelmaa) | deep copy into the personal space + self-assign |
| förmåga | ability | kyky (sivu "Kyvyt") | what an account can do — the page "Förmåga" / "Abilities" (`/coach/abilities`), `athlete_abilities` |
| mätdag | measured on (day) | mittauspäivä | the day an ability was measured or tested — `measured_on`; "Mätdag" / "Measured on" in the phone's edit sheets (not "Mätt": it also reads "not hungry") |
| kravprofil | requirement profile | vaatimusprofiili | what a sport asks of the body per level (Motion / Tävling / Elit = Recreational / Competitive / Elite = Kuntoilu / Kilpailu / Huippu) — `requirement_profiles`; never "svagare"/"dålig" about a gap: "12 % kvar" |
| zon | zone | tehoalue | an effort zone, 1–5; a workout names it by its level word |
| mycket lätt | very easy | hyvin kevyt | zone 1 (`very_easy`) |
| lätt | easy | kevyt | zone 2 (`easy`) |
| måttligt | moderate | kohtalainen | zone 3 (`moderate`) |
| hårt | hard | kova | zone 4 (`hard`) |
| max | max | maksimi | zone 5 (`max`) — also "ditt max" / "your max" = the 1RM of an exercise |
| nivå | level | taso | the word of a zone, as the builder's chips name it |
| ansträngning | effort | rasitus | how hard it feels, 1–10 — the plain word for a zone's RPE range |
| maxpuls | max heart rate | maksimisyke (lyöntiä/min) | slag/min ↔ bpm |
| tröskeltempo | threshold pace | kynnysvauhti | min:s per km — the pace held for about an hour |
| FTP | FTP | FTP | watts; "% av FTP" ↔ "% of FTP" |
| toppset | top set | huippusarja | the heaviest set of a row; "% av toppset" ↔ "% of top set" |
| angivet / ur loggen / används | entered / from the log / in use | annettu / kirjauksista / käytössä | the three columns of a max on the abilities page |
| räkna ut från ett set | work it out from a set | laske sarjasta | kilos × reps → an estimated max |
| utan vila | no rest | ilman lepoa | a row with rest 0 — one bout runs straight into the next; never "vila 0 s" |
| förra gången | last time | viime kerralla | the quiet line in the player with what was done the previous session |
| koppla (Claude till appen) | connect (Claude to the app) | yhdistä (Claude sovellukseen) | the MCP connector on the API page; "connector" stays English — it is the word in Claude's own menus |
| flöde | feed | Syöte | the training of the people you follow (`/train/feed`) — never "flow" |
| kontoinställningar | account settings | tilin asetukset | the page `/konto`; "Konto" / "Account" is the phone tab that opens the account sheet |
| följa (en person) / följförfrågan | follow (a person) / follow request | seurata (henkilöä) / seurauspyyntö | one-way; the other person accepts first |
| förfrågan skickad / följer / följare | request sent / following / followers | pyyntö lähetetty / seuraat / seuraajat | the three states on a profile's follow button and its stats |
| notiser | notifications | ilmoitukset | the bell and its page (`/train/notifications`); "Acceptera / Avböj" ↔ "Accept / Decline" |
| om dig / profilbild | about you / profile picture | tietoa sinusta / profiilikuva | the bio (≤ 160) and avatar on Kontoinställningar |
| på tid | for time | aikaa vastaan | a block done as fast as possible; the time is the score (`for_time`) |
| AMRAP / EMOM | AMRAP / EMOM | AMRAP / EMOM | kept in every language — the words on every gym's whiteboard; one plain sentence always explains them |
| tidstak | time cap | aikaraja | the time a race ends at; "hann inte klart" ↔ "did not finish", never "misslyckades" |
| varv | round | kierros | one time through a block's movements |
| herr / dam | men / women | miehet / naiset | the two numbers of a pair (60/42,5 kg); the person picks one, nothing about them is stored |
