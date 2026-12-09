# Project notes

Full internal reference: `PROJECT.md` (files, scheduler, formats, tests,
tooling and deploy path).

## 2026-12-09 - Second suggestion review

- Applied valid alternatives to `de_en` and the DE -> EN `de_multi` mirrors:
  `sich amüsieren` (661) accepts **(to) enjoy oneself** and **(to) have a good
  time**; `bekannt` (735) accepts **well known** (spacing is ignored, so the
  typed "wellknown" matches); `aufstehen` (824) accepts **(to) stand up**;
  `Gleichberechtigung` (1444) accepts **equality**; `Badehose` (1893) accepts
  **swimming shorts**; `Tagesmenü` (1979) accepts **daily menu**; `Drogerie`
  (2059) accepts **drugstore**. Mirrors 1322, 1470, 1648, 2888, 3786, 3958
  and 4118 updated.
- Learner errors: "bt" for `doch`; "to visit" for `suchen` (*besuchen*);
  "1 euro note" for the 1/2/5 euro coin (it is a coin, and euro notes start
  at 5); "moving restaurant" for `Speisewagen`; "drug advice delivery" for
  `Drogenberatungsstelle`.
- `Stehcafé` (1974): "standing cafe" is one accent edit from **standing
  café (no seating)**. The first attempt received the typo retry and the
  identical retry counted wrong, so no deck change was needed.
- Cleared 13 `de_en` rows from one account; a follow-up export reports 0
  suggestions.
- Tests: 93/93.

## 2026-12-09 - Suggestion review

- `(das) Kleingeld` (102) now also accepts **loose change** and **pocket
  change**; `völlig` (280) also accepts **totally**, **entirely** and
  **fully**. The DE -> EN `de_multi` cards 204 and 560 mirror the new arrays.
- Cleared 2 `de_en` rows from one account; a follow-up export reports 0
  suggestions.
- Tests: 93/93.

## 2026-12-06 - Due cards before new and first-try cards

- `SchedulerEngine.nextId(now)` now serves a ready card whose retention
  interval has elapsed before forced new intake and before first-try returns.
  `Trainer._nextCard()` passes `clock.minutes()`, so the Due counter drives
  selection; the per-card `readyAt` cooldown still wins, so the wrong/learning
  gaps are never collapsed. Calls without a clock keep the old order.
- Suggestion 2627 `(das) Obdachlosenheim` now also accepts **homeless
  shelter** and **shelter for homeless people** in `de_en` and the DE -> EN
  `de_multi` mirror 5254. The typed "hostel" alone remains a learner error:
  *Hostel* is a hostel, not specifically a shelter for homeless people.
- Cleared 1 `de_en` row; a follow-up export reports 0 suggestions.
- Tests: 93/93.

## 2026-12-06 - Short definitions and suggestion review

- Shortened every definition over 45 characters. `(das) Stehcafé` is now
  **standing café (no seating)**, `(das) Mehrfamilienhaus` is
  **multi-family house**, `(die) Gepäckaufbewahrung` is **luggage storage**,
  and `wegen Betriebsferien (pl) geschlossen` is **closed for company
  holidays**. The matching `en_de` prompts (2067, 2672, 2739, 2746) and the
  `de_multi` cards in both directions were updated. The longest definition is
  now 39 characters.
- Applied valid answer families: `versetzt werden` (1020) also accepts
  **to move up a year** and **to move up a school year**; `zum Lachen
  bringen` (1229) also accepts **to make someone laugh**; `sich leisten`
  (1482) also accepts **to be able to afford**. The DE -> EN `de_multi`
  cards 2040, 2458 and 2964 mirror the new arrays.
- Learner errors: "to put in a good mood" for `zum Lachen bringen` (that is
  *aufheitern*), "to achieve" for `sich leisten` (*erreichen*), and
  "warehouse" for `(das) Warenhaus` (*department store*; *Lagerhaus* is a
  warehouse).
- Cleared 4 `de_en` rows from one account; a follow-up export reports 0
  suggestions.
- Tests: 92/92.

## 2026-12-05 - Suggestion click keeps the answer focus

- Clicking the clickable wrong-answer line (which saves or removes a review
  suggestion) no longer moves focus off the answer box: a `mousedown` guard
  calls `preventDefault` while `feedbackKind === "wrong"`. Text in other
  feedback lines stays selectable.
- Suggestion review: `(das) Familienmitglied` (1818) now also accepts
  **family member**, and `(der) Kakao` (1932) also accepts **cacao**. Both
  were mirrored into the DE -> EN `de_multi` cards.
- Cleared 2 `de_en` rows from one account; a follow-up export reports 0
  suggestions.
- Tests: 92/92.

## 2026-12-05 - Suggestion review and Stehcafé definition

- Added valid answers: `besichtigen` (2299) accepts **to view**, and
  `(der) Feuerwehrmann` (2467) accepts **firefighter** and **fireman**.
  Both changes mirrored into the DE -> EN `de_multi` cards 4598 and 4934.
- Rewrote the `(das) Stehcafé` definition (1974). The old text contradicted
  itself ("tables ... but no seating"); it now reads **standing café; small
  area with standing tables in a bakery or supermarket**. Mirrored into
  `en_de` 2067 and `de_multi` 2869/3948.
- Reviewed and cleared 2 `de_en` rows from one account; a follow-up export
  reports 0 suggestions.
- Tests: 92/92.

## 2026-12-05 - Suggestion rows keep the typo attempt

- The trainer now keeps the first typo attempt (`typo`) and returns it as
  `typo_answers` on the final answer after a retry.
- A wrong-answer suggestion stores that array as `details.typoAnswers`, so the
  Supabase row carries both the typo and the final typed answer. No schema
  change: `details` is already `jsonb`.
- `tools/review-suggestions.mjs` prints a **Typo attempt** line when present.
- Tests: 92/92.

## 2026-12-05 - Suggestion review

- Reviewed and cleared 17 rows (16 `de_en`, 1 `la_en`) from one account.
- Added accepted answer families: `weekday` (0), `(to) be annoyed` (790),
  `(to) feed oneself` (793), `nearby`/`close by` (853), `firm`/`solid`/
  `secure` (1702), `(to) tutor` (1709), `(the) solar energy` (1720),
  `(to) roller skate` (1956), `traditional music` (1988), `schnitzel`/
  `breaded cutlet` (1993), `(to) depend on` (2167), `bicycle path`/
  `bike path`/`cycle path` (2245), `A-level candidate` (2435),
  `vocational school`/`trade school` (2440), `(to) have a look at`/
  `(to) look at something`/`(to) watch something` (2634), `conference`/
  `consultation` (2673), and `lucky`/`fruitful` (`la_en` 124).
- Mirrored all 16 `de_en` changes into the direct `de_multi` cards; tests pass
  92/92.
- Rejected as learner errors: "to be annoy" (790), "skae" (1956), "folk song"
  (1988; *Volkslied*), "a" (1993), "work school" (2440), "chat" (2673), and
  "festival" for adjective `fest` (1702; *das Fest* is card 2008).
- The `--clear` run exported and deleted all 17 rows; the local backup remains
  in `review/suggestions.json`.

## 2026-11-28 - Minimum learning amount

- Renamed the quick setting **Learning limit** to **Minimum learning amount**.
  The value is a floor, not a cap: lapses and large learning gaps can push
  `learning` above `l_max`. The scheduler behaviour and the stored config key
  (`l_max`) are unchanged.
- Updated the help text, README, PROJECT and test names to the new term.

## 2026-11-28 - Suggestion review cleared

- Reviewed 10 rows (9 `de_en`, 1 `de_multi`). The five earlier corrections
  were already present in the decks: `simple` (252), `to get along with`
  (603), `to marry` (694), `to shop` (808), `begin` (811).
- New valid correction: card 2444 `(der) Führerschein` now also accepts
  **driver's licence** (which covers the reported "drivers licence") in
  `data/de_en` and the DE -> EN mirror id 4888 in `data/de_multi`.
- Rejected as learner errors: "to get ones nerves" (1811), "shame" (2267),
  "other time" (2636), "today morning" (`de_multi` 1542).
- The service-role delete grant is now active: `--clear` exported and deleted
  all 10 rows, and a follow-up export reports 0 suggestions.

## 2026-11-28 - Wrong-return spacing and first-try definition

- The queue fallback used to serve the card with the earliest `readyAt` when
  every reviewed card was cooling down. That collapsed the documented gaps: a
  wrong card could come back after 2–6 presentations instead of 8, and a
  learning card could lose most of its 35–40-card step. The fallback now uses
  an unseen card as filler, even when the minimum learning amount is met, and
  only serves an early reviewed card when the deck has no unseen cards left.
  `tests/scheduler.test.js` has a regression asserting the exact 8-card gap
  with the minimum learning amount met.
- The minimum-learning-amount help now says it pauses new cards while lapsed
  cards are ready to return; unseen fillers are allowed during cooldowns.
- A correct answer on a brand-new card shows `Correct! <definition>` in the
  feedback line, so the meaning is visible even when the first attempt was a
  guess. This now applies only when the card has more than one definition; a
  single-definition card shows just `Correct!`.
- Added `PROJECT.md`, a complete internal reference covering every file,
  scheduler parameter and branch, storage format, API, test, tool and deploy
  path. `README.md` links the scheduling rule and the new feedback behavior.

## 2026-11-28 - Settings redesign

- Settings now opens on a quick view:
  - switch-style **Require all definitions** and **Play card audio** toggles;
  - **Minimum learning amount** and **Strong streak**;
  - a **More settings** button.
- Hovering or focusing any setting shows its description in a floating tooltip.
  The advanced fields use the same hover descriptions.
- **More settings** exposes every `SchedulerConfig` parameter for the current
  direction, including the seed, queue gaps, retention, calibration, initial
  stability, growth, latency thresholds and day-boundary values. The two quick
  fields are moved to the top of the advanced view, so that view contains all
  parameters.
- The seed input is text rather than a number, so a 64-bit seed keeps its exact
  value. `saveSettings` sends it as a string; every other field is sent as a
  number.
- Settings are still per direction under `vtp7:config:<mode>`. Require-all and
  card audio remain separate localStorage keys.
- `g_step1_jitter` defaults to `5`, so the default learning-step base of 35 is
  randomized from 35 to 40 cards. Set it to `0` in the advanced view for the
  old deterministic behaviour.
- `tests/settings-ui.test.js` fails if a `SchedulerConfig` key has no settings
  input or no hover description in `index.html`.

## 2026-11-28 - Strong scheduling guard and bar animation

- `strong_ready_guard` defaults to `1`. When a lapsed card becomes strong, its
  target/ready gap is now at least its random slot in the last 75% of the deck.
  Previously `_gapFor` could make it ready after roughly 25 presentations even
  though its slot was hundreds of cards further back; the fallback selection
  path could then pull it forward. The guard is exposed as **Strong slot
  guard (0/1)** in the advanced settings.
- The Python-parity fixture sets `strong_ready_guard` to `0`, like the jitter
  setting, so the reference trace still matches when the guards are off.
- `#progress-bar` and `#streak-bar` use longer width transitions.
  `#streak-bar-wrap` fades and slides via `.is-visible`; `renderCardMeta` no
  longer uses `hidden`, and the fixed-height slot prevents layout shift. No
  advance timers or card timing changed. `prefers-reduced-motion` disables the
  transitions.

## 2026-11-28 - Card volume

- The quick settings panel now has a **Volume** range under **Play card audio**,
  shown only when the direction has recordings. It is a global device setting
  under `vtp7:volume`, with `loadVolume`/`saveVolume` in `js/store.js`.
- The range is 0–200%. Up to 100% uses the audio element's volume; above 100%
  routes the element through a Web Audio gain stage so quiet recordings can be
  boosted. The card audio switch remains per direction and is unchanged.
- Volume changes apply to the currently playing recording and are saved
  immediately, even if the settings dialog is closed without Save.

## 2026-11-28 - Suggestion review

- Applied valid alternatives to `data/de_en` and the direct `de_multi`
  mirrors: `leicht` accepts **simple**, `sich verstehen mit` accepts **to get
  along with**, `heiraten` accepts **to marry**, `einkaufen` accepts **to
  shop**, and `beginnen` accepts **begin**. The reverse `simple` card now also
  accepts **leicht**.
- The remaining rows were learner errors: `to get ones nerves` for `auf die
  Nerven gehen`, `shame` for `Schaden`, `other time` for `Auskunft`, and `today
  morning` for `heute Morgen`.
- `node tools/review-suggestions.mjs --clear` exported the 9 rows again but
  the live delete was blocked at the time; the grant was applied later and
  the rows were cleared (see the entry above).

## 2026-11-28 - Suggestion review: Abiturient

- Card 2435 `(der) Abiturient` now accepts **person doing the Abitur**,
  **A-level student** and **high school senior** in `de_en` and the DE -> EN
  mirror (mixed id 4870). "GCSE candidate" was rejected: GCSEs correspond to
  `mittlere Reife`, not the Abitur.
- The one-row review was cleared; a follow-up export reports 0 suggestions.

## 2026-11-28 - First-try display cleanup

- The app already hides the definition list on a first-try correct answer when
  the card has one definition. Several cards still counted as multiple because
  they stored the same sense twice as spelling/annotation variants.
- Collapsed those definitions: `de_en` 155 (`(at) first`), 158 (`from (time)`),
  354 (`for (length of time)`), 372 (`from (towards the speaker)`) and 409
  (`complete(ly)`); `en_de` 1737 (`kennenlernen`); `fr_en` 134
  (`less (…than)`). The `de_multi` mirrors were rebuilt.
- One-definition cards such as `de_en` 158 and 372 now have one array element,
  so a first-try correct answer shows only `Correct!`.

## 2026-11-28 - start.bat auto-close

- The successful end of `start.bat` now waits five seconds with
  `timeout /t 5 /nobreak` and closes instead of requiring a keypress. Error
  paths keep their `pause` so failures can still be read.

## 2026-11-28 - Suggestion review: genial

- Card 511 `genial` now accepts **brilliant**, **ingenious**, **inspired** and
  **great** in `de_en` and the DE -> EN mirror (mixed id 1022). "Great" is the
  colloquial sense; the other two make the core meaning explicit.
- The one-row review was cleared; a follow-up export reports 0 suggestions.

## 2026-11-28 - Definition arrays, optional to/articles, comma display

- Migrated every deck to the one-definition-per-array-element format. Packed
  comma glosses are split into separate strings (129 `de_en`, 129 `de_multi`,
  511 `fr_en`, 195 `la_en` elements); no top-level comma remains. German
  principal parts such as `sich verletzen, verletzte, verletzt` are prompts,
  not definitions, and stay packed.
- English infinitives now use `(to) ...` (184 `de_en` elements plus mirrors,
  1 `fr_en`). Prepositional phrases such as `to and fro`, `to them` and
  `to where?` keep a bare `to`.
- German noun answers now use `(der)/(die)/(das) ...`; 1,569 redundant
  bare-plus-article pairs in `en_de` (and the same mirrors) were collapsed
  (for example `Jahr` + `das Jahr` -> `(das) Jahr`). Existing `de_en` prompts
  already used this style. Articles are parenthesized only when the article is
  optional; fixed phrases such as `die Nase voll haben` and `die ganze Zeit`
  keep a required article bare.
- `js/trainer.js` no longer splits commas or semicolons at runtime: one answer
  array element is one definition and one require-all box. `splitDefinitions`
  was removed. Slash/`or` alternatives inside one element remain alternatives,
  not extra boxes.
- `display_answer` stays comma-separated for the learner; only the stored
  `en`/`answers` arrays use one definition per element. The display joins the
  elements with `", "`, so the UI format is unchanged.
- Why the ICE check felt wrong: card 1807 already accepts `intercity express`
  in the local deck, but the deployed page was still serving the previous
  data. The display now lists every accepted definition rather than looking
  like a single answer; redeploy to update the live deck.
- Audit of all 511 French and 195 Latin comma elements found five
  annotation-only parts, now fixed: `(sing)` removed from `fr_en` 157, 338 and
  1083; `fr_en` 567 `(in)` became `(to) fill in`; and `la_en` 239
  `(introduces question)` became `introduces a question` so the card is
  answerable.
- Required-article audit: `die Schweiz`, `die Deutsche Demokratische Republik
  (DDR)`, `das Rote Kreuz` and `die Nase voll haben` stay bare across
  `de_en`, `en_de` and `de_multi`. The 23 fixed phrases with an intervening
  adjective (for example `die ganze Zeit`, `der saure Regen`) also stay bare.
- Tests: 92/92. Deck tests now reject top-level commas, bare infinitive `to`
  (except the three prepositional phrases), parenthetical-only definitions and
  bare articles before German nouns (with a whitelist for the required-article
  names above). They also require `de_multi` prompts/answers to mirror their
  sources exactly.

## 2026-11-28 - Suggestion reviews add similar definitions

- New standing rule: reviewing a suggestion means checking the whole family of
  valid answers, not only the exact typed form. Add correct near-synonyms and
  related definitions even when the typed answer itself is a learner error.
- Applied to card 1807 `ICE (Inter-City-Express)`: it now also accepts
  **high-speed train**, **intercity express** and **express train**, in
  `data/de_en` and the DE -> EN mirror id 3614 in `data/de_multi`. The reported
  "underground tube" remains a learner error (*U-Bahn*, not ICE).
- The one-row review that produced this suggestion was cleared; a follow-up
  export reports 0 suggestions.

## 2026-12-05 - Focus stays in the answer box

- Clicking the speaker or an accent button now leaves the caret in the
  answer box, so typing can continue right away. The accent click already
  focused the active box after inserting; the press itself no longer takes
  focus first, and a pointer click on the speaker puts focus back.
- Suggestion review: card 2026 `Tag der Deutschen Einheit (3 Okt)` now also
  accepts **German Unity Day**, in `data/de_en` and the DE -> EN mirror id
  4052 in `data/de_multi`. The typed "german independence day" remains a
  learner error: the holiday marks reunification, not independence.
- The one-row review was cleared.

## Suggestion review workflow (standing instruction)

When the user says **review suggestions**, do not ask for confirmation. Apply
the review directly:

1. Export the table with `node tools/review-suggestions.mjs`.
2. Read `review/suggestions.md` and verify each proposed answer.
3. For every row, consider the valid answer family, not only the exact typed
   form. Add any correct near-synonym or related definition the card should
   accept, even when the typed answer itself is a learner error. Write every
   valid addition into the deck JSON. Update all mirrors:
   - `data/de_en/words.json` and the direct DE -> EN cards in
     `data/de_multi/words.json`;
   - `data/en_de/words.json` and the EN -> DE cards in
     `data/de_multi/words.json` when the reverse prompt is affected.
4. Clear the database with `node tools/review-suggestions.mjs --clear`. This
   exports and deletes every suggestion row present at that moment. Keep
   `review/suggestions.json` as the local backup until the run succeeds.
5. Report which inputs were applied as deck changes, which similar definitions
   were added, and which were judged to be learner errors. Invalid suggestions
   are still cleared after review.

The service role needs `select` and `delete` grants on
`public.suggestions`; the latest `supabase.sql` includes both. If deletion
fails, report it and leave the rows in place. Never commit `.env` or `review/`.
