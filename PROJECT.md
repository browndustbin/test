# vtp7 — complete project reference

This is the internal map of the whole project. `README.md` is the user-facing
guide; `NOTES.md` is the chronological change log; this file is the reference
to read first after a context reset. It documents every file, every setting,
every storage key, every scheduler branch and every test.

Last verified: 2026-11-28. Test suite: `npm test` (Node test runner).

---

## 1. At a glance

vtp7 is an offline-first vocabulary trainer published as a **static site** on
GitHub Pages. There is no build step, no server application and no Python.

- **Front end:** plain HTML + CSS + ES modules (`index.html`, `app.js`, `js/`).
- **Scheduling:** deterministic Barrier Slot Queue ported from the desktop
  build; SHA-256 hashing and 64-bit seeds via `BigInt`.
- **Persistence:** binary `progress.bin` + `.tsc` sidecar in IndexedDB;
  preferences in localStorage.
- **Optional sync:** Supabase auth with a username-only "sync name", progress
  rows and wrong-answer suggestions. The publishable key is intentionally in
  `js/sync.js`; the service-role key never is.
- **Decks:** five static JSON decks (German → English, English → German, mixed
  German, French → English, Latin → English).
- **Deploy:** `start.bat` tests, commits and pushes; GitHub Actions publishes
  the static files.

The core promise: the answer log is append-only and durable, and replaying it
with the same settings reproduces the same queue exactly.

---

## 2. Commands

| Task | Command |
| --- | --- |
| Run locally | `python -m http.server 8000`, then <http://localhost:8000> |
| Run all tests | `npm test` (Node 22+; currently Node 24) |
| Run one test file | `node --test tests/scheduler.test.js` |
| Syntax check | `node --check app.js` |
| Export suggestions | `node tools/review-suggestions.mjs` |
| Export + delete suggestions | `node tools/review-suggestions.mjs --clear` |
| Deploy | double-click `start.bat` (tests, commit "Deploy vtp7 site", push) |

ES modules and `fetch` require an HTTP origin; opening `index.html` from disk
does not work.

Environment for the review tool (root `.env`, gitignored):

```text
SUPABASE_SERVICE_ROLE_KEY=...
# optional: SUPABASE_URL (otherwise read from js/sync.js)
```

Never commit `.env`, `review/`, or a service-role key. The browser only ever
holds the publishable key.

---

## 3. File map

### Root

| File | Purpose |
| --- | --- |
| `index.html` | Page shell: progress bar, card, streak slot, input/boxes, feedback, accents, stats, mode/theme/settings/sync/debug panels, toast. |
| `style.css` | All layout, themes (Classic, Midnight, Paper, Forest), transitions, responsive rules. |
| `app.js` | UI controller (2072 lines). Boots decks/trainers, renders cards, handles input, settings, audio, sync, import/reset, suggestions. |
| `package.json` | `"type": "module"`, `npm test` = `node --test`; no dependencies. |
| `README.md` | User/owner guide: usage, sync setup, deployment, data formats, scheduling summary. |
| `NOTES.md` | Dated engineering change log and the standing suggestion-review workflow. |
| `PROJECT.md` | This reference. |
| `supabase.sql` | Creates/updates `progress_sync` and `suggestions`, RLS policies, grants. |
| `start.bat` | Deploy helper: verifies repo/remote/push access, sets git identity, runs tests, commits, pushes. |
| `icon.ico` | Favicon. |
| `.gitignore` | Ignores personal logs, `.env`, `review/`, `node_modules/`. |
| `.github/workflows/pages.yml` | CI: test, stage static files, deploy to Pages. |
| `fonts/` | `Manrope-Regular.ttf`, `Manrope-SemiBold.ttf`, `Manrope-Bold.ttf`, `Metropolis-Bold.otf`. |

### JavaScript modules (`js/`)

| File | Purpose |
| --- | --- |
| `js/sha256.js` | Small synchronous SHA-256 used by the scheduler (no Web Crypto dependency, so tests and replay are deterministic). |
| `js/scheduler.js` | `SchedulerConfig`, `SchedulerEngine`, `CardState`, `Event`, `initialOrder`, `uniformInt`, `h64`, `intervalMinutes`, `rebuild`, constants. Pure, no I/O. |
| `js/checker.js` | Normalization, alternative/parenthetical expansion, Damerau-Levenshtein typo tolerance. Definitions are array elements; commas are literal. |
| `js/store.js` | Binary codecs, CRC16, IndexedDB `BrowserStore`, localStorage settings (config, require-all, sound, volume), import/archive helpers. |
| `js/sounds.js` | Recording file naming, `index.json` parsing/probing, mixed-deck sound id mapping. |
| `js/sync.js` | Supabase auth, progress merge/push/pull, timing/skip merge, suggestions toggle. |
| `js/trainer.js` | `AppClock`, `Trainer`, `ModeTrainer`, `Api`, definition matching, hints, import/backup/reset/config. |

### Data (`data/`)

| Path | Contents |
| --- | --- |
| `data/de_en/words.json` | 2684 cards `{id, de, en[]}`. |
| `data/en_de/words.json` | 2781 cards `{id, prompt, answers[], source_ids[]}`. |
| `data/de_multi/words.json` | 5368 cards (exactly 2 × 2684), half `de_en`, half `en_de`. |
| `data/fr_en/words.json` | 1743 cards `{id, fr, en[]}`. |
| `data/la_en/words.json` | 446 cards `{id, la, en[]}`. |
| `data/de_en/sounds/` | One MP3 per DE → EN card (`0000.mp3` … `2683.mp3`) plus `index.json` listing ids 0–2683. |
| `data/<other>/sounds/` | Not present; those directions hide audio settings. |

### Tests (`tests/`)

`checker.test.js`, `decks.test.js`, `multi.test.js`, `scheduler.test.js`,
`settings-ui.test.js`, `sounds-data.test.js`, `sounds.test.js`,
`store.test.js`, `sync.test.js`, `trainer.test.js`, plus
`fixtures/reference.json`.

### Tooling

`tools/review-suggestions.mjs` exports `public.suggestions` for the owner and
optionally clears it. `start.bat` and `.github/workflows/pages.yml` handle
deployment.

---

## 4. Boot flow and data flow

1. `index.html` loads `app.js` as a module. A tiny inline script applies
   `#theme-*` from the URL hash before CSS paints.
2. `boot()` in `app.js` loads all five decks and all sound indexes in parallel.
3. For each mode it creates a `BrowserStore(mode)`, runs
   `prepareDeckVersion` (archives and clears the log once when
   `GERMAN_DECK_VERSION` changes), loads per-mode scheduler config, resolves
   a mode-specific default seed when the seed is `0`, and creates a `Trainer`.
4. All trainers share one `AppClock`. `ModeTrainer` selects the active one;
   `Api` exposes snake_case methods (`start`, `submit`, `skip`, `set_mode`,
   `get_config`, …) and converts thrown errors into `{ok:false,error}`.
5. `wireEvents()` attaches every listener. `start()` returns the first card,
   `get_config()` fills the settings inputs.
6. If a sync session exists, a silent `syncActive()` runs after 600 ms.

Card flow:

```text
engine.nextId()
  -> Trainer._card(wordId)          payload with prompt/flags/hint
  -> app.showCard(card)             DOM, audio, timing
  -> user types
  -> Api.submit(wordId, typed, latFirst, latTotal, flags)
  -> Trainer.submit
       checker / matchDefinitions
       appendRecord (IndexedDB, 6 bytes)
       appendSidecar (optional timing, 20 bytes)
       engine.apply(Event.answer(...))
       _nextCard()
  -> app renders feedback, schedules advance (150 ms)
  -> app.showCard(next_card)
```

The engine is rebuilt from the whole log on load/sync/import; nothing about
the queue is stored directly. `progress.bin` is the source of truth.

---

## 5. Modes

`MODES` in `app.js` is the single definition of each direction.

| Mode | Label | Deck | Prompt key | Answer key | Definitions/require-all | Audio |
| --- | --- | --- | --- | --- | --- | --- |
| `de_en` | DE → EN | `data/de_en/words.json` | `de` | `en` | yes, default off | own ids |
| `en_de` | EN → DE | `data/en_de/words.json` | `prompt` | `answers` | no | none |
| `de_multi` | DE ⇄ EN | `data/de_multi/words.json` | `prompt` | `answers` | forced off | via `german_id`, DE-prompt half only |
| `fr_en` | FR → EN | `data/fr_en/words.json` | `fr` | `en` | yes, default off | none |
| `la_en` | LA → EN | `data/la_en/words.json` | `la` | `en` | yes, default **on** | none |

Mode order in the menu: `de_en, en_de, de_multi, fr_en, la_en`.
Accent rows: German `ä ö ü ß`; French `é è ê à ç ù î ô û œ`; Latin none.
The last mode is remembered in `localStorage["vtp7:mode"]`.

Each mode has its own progress log, sidecar, scheduler config and sound toggle.
The volume is global. Switching modes never merges history.

### Deck shapes

```json
// de_en / fr_en / la_en
{ "id": 2681, "de": "sich verletzen, verletzte, verletzt",
  "en": ["(to) be injured", "(to) get injured"] }

// en_de
{ "id": 0, "prompt": "days of the week",
  "answers": ["(die) Wochentage"], "source_ids": [0] }

// de_multi
{
  "id": 0, "direction": "de_en", "answer_language": "English",
  "prompt": "(das) Haus", "answers": ["house"],
  "source_mode": "de_en", "source_id": 0, "german_id": 0
}
```

Rules: unique sequential ids starting at 0, ids < 32768 (15-bit packed field),
one prompt and at least one non-empty answer, UTF-8, CRLF, one-space indent.
Each `en`/`answers` element is exactly one definition; never pack
comma-separated glosses into one string. Keep each definition to a short
gloss (roughly 40 characters or fewer) rather than an explanatory sentence;
use parentheses only for a brief disambiguating note. English infinitives use `(to) ...` and
German noun articles use `(der)/(die)/(das) ...`; the parentheses make the text
optional for checking. Required articles in fixed phrases (`die Nase voll
haben`, `die ganze Zeit`) stay bare. German principal parts in a prompt (`sich
verletzen, verletzte, verletzt`) are not definitions and stay in one string.
`de_multi` is built from `de_en` and `en_de`; current size is exactly twice the
DE → EN deck. `GERMAN_DECK_VERSION = "2026-11-27-gcse"` in `app.js`; bumping it
archives and clears each browser's German and mixed logs once.

---

## 6. Scheduler (the core)

`js/scheduler.js` is pure and deterministic. It knows nothing about DOM,
IndexedDB or wall-clock time except the minute timestamps passed in events.

### 6.1 Engine state

- `wordIds` — sorted unique ids, the deck.
- `order` — one permutation of every id. Index 0 is the front/next candidate.
- `V` — number of presentations applied. Used as the queue clock.
- `states: Map<id, CardState>` — `state`, `step`, `stability`, `difficulty`,
  `streak`, `reps`, `lapses`, `lastTs`, `firstTs`.
- `readyAt: Map<id, V>` — earliest presentation slot for a card (cooldown).
- `due: Map<id, V|null>` — when the card becomes overdue for the staleness
  barrier; `null` for never-answered cards. Every answer/skip of a seen card
  sets `due = V + horizon`.
- `learning` — count of `LEARNING` cards that are not "first try" cards.
- `calib` — interval calibration, starts at 1000 per mille-ish units.
- `lastIntake` — `V` of the last unseen card answered.
- `last` — last presented id (immediate-repeat guard).
- `sinceOd` — presentations since an overdue card was shown.
- `latWindow` — recent latency ratios for the baseline.
- `answerTs`, `answerRecords`, `events`, `reasons`.

Constants: `NEW_STRONG_STREAK = 2`, `MIN_NEW_CORRECT_GAP = 15`,
`horizon = max(2, delta * N)`, `EPOCH = 2020-01-01 00:00 local`.

### 6.2 `SchedulerConfig`

Every field is validated. Invalid values throw when constructed directly;
`fromMapping` ignores invalid individual values and falls back to defaults,
then validates the result. `seed` is a 64-bit `BigInt`, serialized as a
decimal string.

| Field | Default | Range / meaning |
| --- | --- | --- |
| `seed` | `0` | 0–2^64−1. `0` means "use the mode default seed". |
| `g_wrong` | 8 | 2–50. Wrong-answer return gap in presentations. |
| `g_step1` | 35 | `g_wrong+1`–200. Minimum learning-step gap. |
| `g_step1_jitter` | 5 | 0–50. Seeded extra 0..N cards on the learning step. |
| `strong_ready_guard` | 1 | 0/1. Keep a strong card's cooldown at least its random slot. |
| `k_strong` | 3 | 2–10. Correct answers in a row for a lapsed card. |
| `delta` | 2 | 2–4. Horizon multiplier (`2N` presentations by default). |
| `od_every` | 2 | 2–4. Show an overdue card at least every N presentations. |
| `s_new` | 20 | 5–100. Forced new-card spacing (when the first-unseen path is used). |
| `l_max` | 6 | 2–50. Minimum learning amount (lapsed cards in learning); a floor, not a cap. |
| `skip_gap` | 50 | 5–10000. Where a skipped seen card returns. |
| `retention` | 900 | 800–970 per mille. Target recall. |
| `lambda0` | 80 | 10–500. Prior daily answer volume. |
| `calib_eta` | 20 | 5–50. Calibration speed. |
| `s0_again` | 360 | ≥1. Initial stability after a wrong answer (minutes). |
| `s0_hard` | 1440 | ≥1. Initial stability, first correct graded hard. |
| `s0_good` | 3600 | ≥1. Initial stability, first correct graded good. |
| `s0_easy` | 8640 | ≥1. Initial stability, first correct graded easy. |
| `growth_hard` | 600 | 300–4000. Stability growth coefficient. |
| `growth_good` | 1500 | 300–4000. |
| `growth_easy` | 2600 | 300–4000. |
| `lapse_keep` | 200 | 100–500 per mille. Stability kept after a lapse. |
| `fast` | 650 | 400–900. Latency ratio below this = easy. |
| `slow` | 1800 | 1300–3000. Ratio at/above this = hard; must be > `fast`. |
| `day_offset` | 240 | 0–1439. Minutes after midnight that start a study day. |
| `baseline_window` | 40 | 20–200. Recent answers used for latency baseline. |
| `baseline_min` | 8 | 1..`baseline_window`. Minimum before baseline is used. |

Legacy `target_retention` (0–1 or per-mille) migrates to `retention`.
`toDict()` returns every field with `seed` as a string.
`setConfig()` replays all existing events against the new config, so changing
settings never loses progress.

### 6.3 Selection (`_selectIndex`)

Priority order:

1. **Due card:** when `nextId(now)` receives the clock time (the trainer
   always passes it), the first non-`last`, ready card whose retention interval
   has elapsed is returned. This makes the Due stat drive selection: due cards
   come before new cards and first-try returns. The cooldown still wins, so a
   due card is never pulled forward before `readyAt`.
2. **Forced new card:** if below the minimum learning amount (`gate`, i.e.
   `learning < l_max`) and there is an unseen, ready, non-`last` card, and
   `V - lastIntake >= s_new`, return its index.
3. **Barrier:** `barrier` = length of the contiguous overdue prefix.
4. **Normal position:** first index ≥ barrier that is non-`last`, `readyAt <= V`,
   and (`due !== null` OR `gate`). When the gate is open, unseen cards qualify;
   this is how new cards normally arrive even between forced intakes.
5. **Overdue:** first index < barrier that is non-`last` and ready. It wins
   unless it was shown too recently (`sinceOd < od_every - 1`) and a normal
   position exists.
6. **Fallback (queue starved):**
   - prefer any candidate that is ready;
   - otherwise **use an unseen card as filler**, even if the minimum learning
     amount is already met. This is what preserves wrong/learning gaps when no
     reviewed card is ready. It only applies while unseen cards remain;
   - on a fully-seen deck, serve the candidate with the smallest `readyAt`
     (the only way to keep the session moving).

`last` is never returned unless it is the only card in the deck. The fallback
never pulls a reviewed card forward if a new card can fill the slot. This is
the invariant behind "wrong cards return after `g_wrong`, learning cards after
`g_step1..g_step1+jitter`".

### 6.4 Answer transitions (`_updateMemory`)

| Situation | State change | `target` (slots before it can return) |
| --- | --- | --- |
| Wrong (any state) | `LEARNING`, step 0, streak 0, `lapses++`; stability = `s0_again`, or `max(s0_again, old*lapse_keep/1000)` | `g_wrong` |
| Correct on `UNSEEN` | `LEARNING`, step 1, streak 1; stability = `s0(grade)` | `max(15, gapFor(stability))` (effectively ≥25) |
| Correct on `LEARNING` step 0 | grow stability; step 1; streak++ | `uniform(g_step1, g_step1+jitter)` |
| Correct otherwise | grow stability; `LEARNING → REVIEW`; streak++ | if streak reaches required → `STRONG`, else `gapFor` |
| Skip, unseen | stays `UNSEEN`, `readyAt=0`; moved after the last unseen card | immediate-ish |
| Skip, seen | unchanged state | `skip_gap` slot; `due = V+horizon` |

`requiredStreak` = `NEW_STRONG_STREAK` (2) when `lapses === 0`, otherwise
`k_strong` (3). A new word answered correctly on its first exposure becomes
`STRONG` on its second correct answer. A lapsed card needs `k_strong` in a row.

Wrong always resets `step=0`, `streak=0`, increments `lapses`, and lowers
stability. It also feeds calibration when the old state was `REVIEW`/`STRONG`.

Insert position and cooldown:

- Normal: `q = clamp(target - 1, max(1, barrier), N - 1)`;
  `readyAt = V + target`; `due = V + horizon`.
- Strong: `q = uniform(max(floor(N/4), low), N-1, seed, [wordId, V, reps])`;
  `target = gapFor(stability)`; if `strong_ready_guard`, `target = max(target, q)`.
  `readyAt = V + target`.
- Prompt groups (cards with the same normalized prompt) get the same
  `readyAt`, so two definitions of one word cannot appear back-to-back.

Immediately after insertion: `V += 1`, `_promote()`, `_refreshLearning()`.

### 6.5 Memory formulas

- **Interval:** `intervalMinutes(stability, retention, calib) =
  stability * 81 * (1e6 − r²) * calib / (19 * r² * 1000)`, at least 1,
  with `r = retention`, using `BigInt`.
- **Daily volume:** over the last up-to-28-day window,
  `volume = clamp(floor((answers + 7*lambda0) / (days + 7)), 10, 500)`.
- **Gap in card slots:** `gapFor(stability) =
  clamp(floor(interval * volume / 1440), 25, max(25, floor(N/4)))`.
- **Growth:** `gain = stability * coefficient * (110 − difficulty) * elapsed /
  (1000 * (81*stability + 19*elapsed))`, added to stability; `elapsed` is
  minutes since `lastTs`; growth coefficient is 0 for "again".
- **Difficulty:** starts 50; +/-15/+5/0/−10 for again/hard/good/easy, clamp
  10–100, then `floor((9*d + 50)/10)` smoothing.
- **Grade:** latency ratio = `latFirst * 1e6 / ((1500 + 250*answerLength) *
  baseline)`. `ratio < fast` → easy; `>= slow` → hard; otherwise good.
  Hidden timing or no `latFirst` → good. `easy` on a retry becomes `good`.
  `answerLength` is the shortest cleaned answer (single mode) or the sum of
  cleaned definition lengths (multi).
- **Baseline:** median of the last `baseline_window` ratios, or 1000 until
  `baseline_min` samples exist.
- **Calibration:** only when the previous state was `REVIEW` or `STRONG`:
  `change = floor(calib_eta * calib * (observed − retention) / 1e6)`, with
  observed 1000 (right) or 0 (wrong); clamp `calib` 100–3000.

### 6.6 Strong cards

A strong card is placed uniformly in the last 75% of the deck. Its cooldown
(`gapFor`) can be much shorter than that slot; without the guard the fallback
could pull it forward. `strong_ready_guard=1` sets
`target = max(target, q)`, so it cannot be ready before its slot. The guard is
optional (0/1) for parity with the desktop behavior; the Python-parity fixture
sets it to 0 along with `g_step1_jitter`, because those are browser additions.

### 6.7 Barrier, overdue and promotion

`due` is a staleness deadline, separate from the per-card `readyAt` cooldown.
`_overdue(id)` = `due !== null && due <= V`. `_barrier()` counts the contiguous
overdue prefix. `_promote()` moves every overdue card to the front (preserving
their relative order) if the prefix is not already contiguous. The overdue
cadence (`od_every`) stops one overdue card in the prefix from starving normal
positions.

### 6.8 Stats

`stats(now)` returns:

`new`, `first_try`, `learning`, `due`, `strong`, `learnt` (alias of strong),
`stale` (barrier length), `today_right`, `today_wrong`, `today_total`,
`review_answers_today`, `new_today`, `active` (alias of learning),
`total_words`. `due` uses the same `_dueByTime` predicate as selection, so
those are exactly the cards `nextId(now)` serves first.

`due` is computed from elapsed time and stability, not from `due` the map.
`first_try` uses `isFirstTry`: `LEARNING && lapses===0 && streak===1 &&
step===1` — a new word answered correctly once and scheduled for its first
return. Such cards display `is_first_try_return` and are excluded from
`learning`.

`Trainer.progress(stats, records)` computes the top bar from the **whole log**
when records are passed: right/total/percent; it never resets at midnight.

### 6.9 Determinism and replay

- `h64(seed, ...parts)` hashes concatenated little-endian field bytes with
  SHA-256 and takes the first 8 bytes as a little-endian `BigInt`.
- `initialOrder` sorts ids by `h64(seed, "init", id)`; ties by id.
- `uniformInt(low, high, seed, key)` rejection-samples a 64-bit value; key
  includes a counter.
- `defaultSeed(mode) = h64("vtp7-bsq-v1:<mode>")`.
- `rebuild(wordIds, config, answers, timings, skips, answerLengths,
  promptGroups)` replays records by ordinal. Skips at the same ordinal are
  applied before the answer. Missing timing means unknown latency/grade "good".
- The fixture `tests/fixtures/reference.json` is the Python-generated
  compatibility trace (120 presentations, 30 ids) plus checker/codec/intervals
  vectors. It is the guard against accidental algorithm changes.

### 6.10 Settings semantics worth remembering

- `g_wrong` is the **number of presentations** until the wrong card is back;
  its insert index is `g_wrong − 1`, so there are `g_wrong − 1` cards between.
- `g_step1_jitter` adds a seeded random 0..N, so the real gap is
  `g_step1 .. g_step1 + jitter`.
- `s_new` is only a forced-intake pacing for the first-unseen path; the normal
  position path can introduce new cards sooner when the gate is open.
- `l_max` is the **minimum learning amount**, not a cap. It pauses new intake
  only while a ready reviewed card exists; `learning` can exceed it after
  lapses, especially while large learning gaps keep cards in LEARNING. When
  every reviewed card is cooling down, new cards fill the wait (starvation
  filler), so cooldowns are not collapsed. A fully-seen deck cannot do this and
  falls back to the earliest-ready card.
- `delta` sets `due = V + 2N`; it does not change immediate cooldowns.

---

## 7. Trainer layer (`js/trainer.js`)

### Clock

- `AppClock(asof=null)`: without `asof`, starts at the current time snapped
  down to 10 minutes; every 600 real seconds it advances one 10-minute virtual
  step. With `asof`, time is frozen at that snapped value. This keeps timestamps
  coarse and reproducible.
- `minutesSinceEpoch` = floor((now − 2020-01-01 00:00 local)/60000); throws
  before the epoch.
- `timestamp(date)` = `YYYYMMDD-HHMMSS` (local).
- `randomSeed64()` uses `crypto.getRandomValues` with a `Math.random` fallback.

### `Trainer`

Constructor options: `mode`, `promptKey`, `answerKey`, `multi`.
Holds `byId`, `records`, `sidecar`, `answerLengths`, `promptGroups`, `engine`,
`typo` (the retry state).

Key helpers:

- `_answers(id)` — raw answer array.
- `_definitions(id)` — the raw answer array; one element is one definition.
- `cleanedAnswer` — trims, drops a leading `(the) `/`(to) `, removes
  parenthetical notes.
- `_answerLength` — min cleaned length (single) or sum (multi).
- `matchDefinitions(typedList, answers)` — Kuhn's bipartite matching; each box
  must match a different definition; returns `{text,right}` in box order.
- `setMulti(enabled)` changes the card format without rebuilding the log.
- `_promptGroups()` groups cards by `casefold(prompt)`; groups of 2+ share
  cooldowns.
- `_card(id)` returns `{id,prompt,direction?,answer_language?,german_id?,
  box_count?,is_new?,is_first_try_return?,strong_streak?,is_strong?,hint?}`.
- `_hint(id)` — for LEARNING cards with `lapses>0` and streak 0 or 1; first and
  last letter of the first cleaned answer.
- `_displayAnswer(id)` — deduplicated definitions joined with `", "` for
  the feedback line.

`submit()`:

1. Validate the id and gather answers/definitions.
2. Single mode: `check(typed, definitions)` (any array element is accepted).
   Multi mode: every box filled, one box per element, `matchDefinitions`, all
   boxes must be right.
3. `typo` → one retry on the same card (`typo` keeps the word id and first
   attempt); second typo = wrong. A typo is not logged, but the final result
   returns `typo_answers` so a suggestion can keep both attempts.
4. Append a 6-byte record; append a timing sidecar record if latency was
   supplied; `FLAG_RETRY` set if the retry was used.
5. `engine.apply(Event.answer(...))`; return `outcome`, `correct_answers`,
   `display_answer`, `box_results`, `card`, `next_card`, `stats`, `progress`.
6. The UI shows the definitions for a first-try correct answer only when the
   card has more than one (see §11).

Other methods:

- `start()` — reset typo state, return the next card.
- `skip(wordId, latMs, flags)` — append a skip sidecar record, apply
  `Event.skip`, return the next payload.
- `debugOrder(limit)` — next 0–100 cards with position/id/prompt.
- `stats()`, `backup()` (returns raw bytes), `syncSnapshot()`.
- `applySyncedProgress(progress, settings, sidecar)` — validate deck ids and
  sidecar, save config if provided, replace files, rebuild.
- `importBackup(progress, sidecar, config)` — validates size/records/deck,
  optionally parses an old `config.json` (seed recovered as a string),
  archives the previous files, installs the new ones, restores config and
  require-all, rebuilds.
- `reset()` — picks a new random non-zero seed, saves config, archives and
  clears the log, rebuilds; returns the archived name.
- `getConfig()` / `setConfig(values)` — validate, persist, replay events.
- `ModeTrainer` routes the active mode; `Api` wraps methods with `ok:false` on
  exceptions.

---

## 8. Checker (`js/checker.js`)

Normalization pipeline (`normalize`):

1. NFKC + lowercase + `ß → ss`.
2. Normalize smart quotes; remove apostrophes/quotes.
3. Dashes and slashes → spaces; `& → and`.
4. Remove parenthetical explanations.
5. Remove `.!?,;:"\``; collapse spaces; strip a leading `the`/`to`.
6. Remove all remaining spaces (spacing is not meaningful).

Alternatives:

- `splitAlternatives` splits on `/` (unless both neighbours are digits), `;`,
  and the word `or` outside parentheses.
- `parentheticalVariants` expands each parenthetical group with and without its
  contents (`toy(s)`, `(the) day`, `to print (out)`); nested groups supported.
- `variants(answer)` plus the whole normalized string.

Matching:

- Exact normalized variant → `{outcome:"right", matched:original, distance:0}`.
- Otherwise the best Damerau-Levenshtein (optimal string alignment) distance.
- `typoLimit`: length <4 → 0 edits; 4–7 → 1; ≥8 → 2.
- Within the limit → `typo`; otherwise `wrong`. Empty input → `wrong` with
  `matched:null`.
- `distance` counts edits; `matched` is the original deck answer.

Definitions are stored one per array element. The checker never splits commas;
a comma inside an element is literal. A slash, semicolon or the word `or`
inside one element describes alternative forms of that same definition, not
extra definitions or boxes.

The checker is intentionally forgiving on case, punctuation, accents via
NFKC, and common contractions; it does not use a spell-check dictionary.

---

## 9. Storage (`js/store.js`)

### Answer log (`progress.bin`)

Six little-endian bytes per final answer:

| Offset | Type | Meaning |
| --- | --- | --- |
| 0 | uint32 | minutes since 2020-01-01 |
| 4 | uint16 | bit 15 = right; low 15 bits = word id |

`RESULT_BIT = 0x8000`, `WORD_MASK = 0x7fff`, `MAX_WORD_ID = 32767`.
Torn trailing bytes are ignored by `decodeRecords`. Appends rewrite the whole
value inside one IndexedDB transaction (logs are small enough).

### Sidecar (`progress.bin.tsc`)

16-byte header:

| Offset | Type | Meaning |
| --- | --- | --- |
| 0 | 4 bytes | `VTSC` |
| 4 | uint16 | version 1 |
| 6 | uint16 | record size 20 |
| 8 | uint32 | creation minute |
| 12 | uint32 | reserved (0) |

Each 20-byte record:

| Offset | Type | Meaning |
| --- | --- | --- |
| 0 | uint8 | kind: 1 timing, 2 skip |
| 1 | uint8 | flags (`RETRY=1`, `HIDDEN=2`, `FIRST_CAPPED=4`, `TOTAL_CAPPED=8`) |
| 2 | uint16 | word id |
| 4 | uint32 | answer ordinal |
| 8 | 6 bytes | anchor: the 6-byte answer record (timing) or ts+0 (skip) |
| 14 | uint16 | latFirst ms |
| 16 | uint16 | latTotal ms |
| 18 | uint16 | CRC16-HQX of bytes 0–17 |

Latencies cap at 65535 ms and set the capped flags. `decodeSidecar` checks
magic/version/record size, CRC, word id, anchor match, skip timestamp ordering
and ordinals. The first timing record is the generation check: a mismatch with
the answer log marks the whole sidecar `stale` (it is archived and ignored,
never merged into a different log). Duplicate timing ordinals keep the first.
A sidecar with records but no answers is stale.

### IndexedDB

Database `vtp7`, version 1, object stores:

- `files` — keys `<mode>/progress.bin` and `<mode>/progress.bin.tsc`.
- `backups` — `<mode>/progress-reset-<stamp>.bin[.tsc]`,
  `<mode>/progress-import-<stamp>.bin[.tsc]`,
  `<mode>/progress-sidecar-<stamp>.tsc`.

`BrowserStore` methods: `readAll`, `writeFiles` (sync), `appendRecord`,
`appendSidecar`, `backupFiles`, `importFiles` (archives previous files in the
same transaction), `archiveSidecar`, `archiveAndClear`.

### localStorage keys

| Key | Scope | Meaning |
| --- | --- | --- |
| `vtp7:config:<mode>` | mode | Full `SchedulerConfig.toDict()` JSON. |
| `vtp7:require-all:<mode>` | mode | `"1"`/`"0"` require-all override. |
| `vtp7:sound:<mode>` | mode | `"1"`/`"0"` card audio. |
| `vtp7:volume` | device | 0–200%, default 1.0. |
| `vtp7:mode` | device | Last practice direction. |
| `vtp7:deck-version:<mode>` | mode | German deck marker for one-time archive. |
| `vtp7:sync-session` | device | Supabase access/refresh token JSON. |
| `vtp7:sync-last` | device | ISO timestamp of last successful sync. |

Settings helpers: `loadConfig/saveConfig`, `loadRequireAll/saveRequireAll`,
`loadSoundEnabled/saveSoundEnabled`, `loadVolume/saveVolume`. Corrupt values
fall back to defaults; a blocked localStorage never stops practice.

---

## 10. Sync and suggestions (`js/sync.js`)

### Auth

- `SUPABASE_URL` and publishable key are constants in `js/sync.js`.
- Sync name: 4–32 chars `[a-z0-9._-]`, starting/ending alphanumeric, folded to
  lower case. It is both identifier and secret.
- Synthetic credentials: email `<name>@sync.example.com`, password
  `vtp7-sync:<name>`.
- `signIn`: password grant first; on invalid credentials, check
  `/auth/v1/settings` for `disable_signup` and `mailer_autoconfirm`, then
  `/signup`, then sign in again. Friendly errors for confirmation, disabled
  signups and missing sessions.
- Session stored in `vtp7:sync-session`; refreshed 60 s before expiry; a 401
  triggers one forced refresh and one retry.
- Signing out only removes the local session; local progress stays.

### Tables (`supabase.sql`)

`public.progress_sync`:

- `user_id uuid` default `auth.uid()`, FK to `auth.users`;
- `mode text` constrained to the five modes;
- `progress text` base64 answer log;
- `sidecar text` base64 `.tsc`;
- `settings jsonb` (config + require_all);
- `updated_at timestamptz`;
- PK `(user_id, mode)`.

`public.suggestions`:

- `id bigint identity`;
- `user_id`, `mode`, `word_id`, `prompt`;
- `typed_answers jsonb`, `accepted_answers jsonb`, `details jsonb`
  (`displayAnswer`, `requireAll`, `boxResults`, and `typoAnswers` after a
  retried typo);
- `created_at`;
- unique `(user_id, mode, word_id)` (the toggle key).

RLS: each account can select/insert/update/delete only rows where
`auth.uid() = user_id`. Authenticated role gets the needed grants. `service_role`
gets `select, delete` on `suggestions` for the owner review tool.

### Merge rules

- `mergeRecords(remote, local)` keeps the **maximum occurrence count** of each
  `ts|wordId|right` key, then sorts by ts, wordId, right. Merging is
  idempotent and both devices converge.
- `hasRemoteOnly` refuses an automatic push when the remote has answers the
  local log lacks (sets `needsPull`, UI shows `Sync: On •`).
- Timing merge: bucket timings by answer identity/occurrence; when both sides
  have one, pick the larger `(latTotal, latFirst, flags)` tuple.
- Skip merge: dedupe by `ts|wordId|latFirst|latTotal|flags`, keep max count,
  re-anchor each skip to the number of merged records with `ts < skip.ts`.
- `syncMode` merges and pushes unless `apply:false`; `force` replaces local
  answers/settings and pushes them; remote settings normally win on sign-in.
- `pushProgress` is the cheap after-answer path; it refuses to overwrite
  remote-only answers. `pushSettings` writes settings without touching remote
  answers. `forcePush` replaces the row (import/reset).
- `toggleSuggestion` finds an existing row for `(user, mode, word_id)`; delete
  if present, insert otherwise. It stores prompt, typed answers, accepted
  answers and display/box details, including `typoAnswers` when a retry
  followed a typo.

The UI auto-pushes 1.2 s after an answer, on mode switch, on sign-in and on
**Sync now**. Import/reset force-push; settings save pushes settings only.

---

## 11. UI (`app.js`, `index.html`, `style.css`)

### Main DOM ids

`progress-bar`, `progress-bar-text`, `sync-button`, `classic-question`,
`classic-question-text`, `skip-button`, `sound-button`, `hint-wrap`,
`hint-button`, `streak-bar-slot`, `streak-bar-wrap`, `streak-bar-track`,
`streak-bar`, `streak-bar-text`, `classic-input`, `answer-boxes`,
`answer-language`, `typo-text`, `accents-label`, `accents`, `mode-switch`,
`mode-menu`, `stats-strip` and the `stat-*` values, `theme-button`,
`theme-menu`, `settings-button`, `settings-panel` (`settings-main`,
`settings-quick`, `settings-advanced`, `settings-save`, `settings-close`,
`settings-more`, `settings-back`, `data-hint`), `sync-panel` (`sync-name`,
`sync-signin`, `sync-now`, `sync-signout`, `sync-account`, `sync-status`,
`sync-error`), `debug-panel`, `import-input`, `toast`.

### Card lifecycle

- `showCard(card)` cancels timers, updates question text, mode metadata
  (`is-new`, `is-first-try-return`, `is-strong`, streak bar), hint, answer
  boxes, input state and audio. Focus begins card timing after 30 ms plus two
  animation frames.
- `submitAnswer()` records `latFirst` at the first Enter and `latTotal` at
  submit. Empty input is ignored; multi boxes must all be filled.
- Correct → green `Correct!`. On a **new card answered correctly on its first
  presentation**, the definitions are appended in the feedback line
  (`Correct! <answer>`) only when the card has more than one definition. A
  one-definition card shows just `Correct!`; there is nothing extra to learn.
- Wrong → red `Wrong:` plus the accepted definitions, comma-separated, or
  per-box green/red chips in multi mode. The wrong line remains under the next prompt and is clickable
  to save/remove a suggestion.
- Typo → orange `Typo? Try again.` and the same card stays; a second typo is
  logged wrong.
- `scheduleAdvance()` waits 150 ms; `cardOutThen` adds a 100 ms fade before the
  next card. These timings are independent of the bar animations.
- `Skip →` records a durable skip; **Enter** advances immediately once a result
  is showing.
- Question text shrinks to fit one line (minimum 12 px).
- Blur/visibility hidden sets `FLAG_HIDDEN`, so that answer's latency is not
  graded.

### Progress bars

- Top bar uses an inverted cover: `covered = 100 − percent`; the track is the
  red→green gradient. `transition: width 550ms cubic-bezier(...)`.
- Strong-streak bar: fixed-height `#streak-bar-slot` prevents layout shift;
  `#streak-bar-wrap` fades/slides via `.is-visible` (220 ms); `#streak-bar`
  width transitions 450 ms. `renderCardMeta` calls `hideStreakProgress()` when
  there is no streak. `prefers-reduced-motion` disables all three transitions.
- Neither animation touches scheduler timers or the advance delay.

### Settings

Quick view: require-all (when the mode supports definitions), play card audio
(when recordings exist), global volume range 0–200%, minimum learning
amount, strong streak. Advanced view: every `SchedulerConfig` field, with hover/focus help
tooltips. `tests/settings-ui.test.js` enforces one input per config key and a
`data-help` description for each.

Saving sends `set_config` (seed as a string; numbers otherwise), persists the
sound toggle, restarts the card and pushes settings if signed in. Volume saves
immediately on input, independent of Save.

### Other UI behavior

- Mode menu and theme menu close on outside click/Escape.
- Themes are URL-hash based (`#theme-classic|midnight|paper|forest`) and survive
  reload/back-forward.
- Debug panel shows the next 100 queued cards without mutating the queue.
- Backup downloads `progress-<stamp>.bin` and `.bin.tsc`. Import accepts one
  `.bin`, optional `.tsc`, optional old `config.json`; it archives the current
  log and warns on deck mismatch. Reset requires two clicks within 5 s and
  archives first.
- Toast is the single status/error surface.
- Stats strip: New, First try, Learning, Due, Strong, Stale, Today ✓/✗.
  On short screens (`max-height:700px`) it is hidden; on narrow screens it
  moves above the bottom controls.

---

## 12. Audio and volume

- File naming: zero-padded 4-digit card id + `.mp3` (`soundFileName(42) =
  "0042.mp3"`). `index.json` may be an array or `{"ids":[...]}`; without it the
  loader probes `0000.mp3` with HEAD.
- DE → EN uses each card's own id. DE ⇄ EN uses `german_id` and only when
  `card.direction` is in `soundDirections` (`de_en`), so English-prompt cards
  stay silent. Other modes have no sound directory, so the switch is hidden.
- `loadSoundIndex` runs once at boot per mode. Missing individual files only
  hide that card's speaker button and are remembered in `missing`.
- Playback uses an `Audio` element. Above 100% volume the element is routed
  through `AudioContext → MediaElementSource → GainNode → destination`;
  <=100% uses `audio.volume`. The gain is capped at 2.0 (200%).
- Autoplay refusal (`NotAllowedError`) is ignored so the speaker button remains
  available; other failures mark the file missing.

---

## 13. Tests

`npm test` uses `node --test`; no dependencies. Current suite: 92 tests.

| File | Covers |
| --- | --- |
| `checker.test.js` | Python fixture parity, commas as literal text, parentheticals, numeric slashes, empty answers. |
| `decks.test.js` | Deck parse, id continuity, one-definition-per-element format, optional `to`/article markers, parenthetical-only rejection, required-article whitelist, the 2681 verb example, ICE related definitions, multi deck half/half, exact source mirrors, English→German source ids. |
| `multi.test.js` | Box matching, duplicate-use rejection, near-miss rejection, per-box feedback, one box per array element, comma-literal elements, single-answer alternatives, blank box refusal, require-all persistence. |
| `scheduler.test.js` | SHA-256, defaults, seeds/orders, uniform draws, intervals, Python trace parity, rebuild, minimum-learning-amount starvation rule, wrong-gap regression, jittered learning step, strong slot guard, legacy settings. |
| `settings-ui.test.js` | Every config key has an input and help text; volume markup exists. |
| `sounds-data.test.js` | Every German card has an indexed non-empty MP3; mixed German cards map to recorded ids. |
| `sounds.test.js` | Naming, URL joining, index parsing, mixed-card mapping, manifest/probe/missing behavior. |
| `store.test.js` | Exact 6-byte records, byte-identical timing/skip records, torn records, Python sidecar validation, stale sidecar, per-mode settings, volume clamp, audio default off. |
| `sync.test.js` | Merge counts/order/idempotence, merged rows, timing/skip merging, remote-only refusal, force push, suggestions insert/delete/missing table, sign-in/sign-up/confirmation errors. |
| `trainer.test.js` | Card metadata, cumulative progress, answer write/replay, typo retry, durable skips, reset archive, config rebuild, backup, sync snapshot/apply, timing restore, deck mismatch, import, old config restore. |

`tests/fixtures/reference.json` contains Python-generated expected values:
17 checker samples, codec hex vectors, default config/seeds, 5 interval cases,
4×8 uniform samples, initial orders and a 120-step engine trace with final
order, states, readyAt, due and stats.

When changing scheduler behavior, run the full suite and keep the fixture trace
parity (guards off) intact. Add a focused regression for any new rule.

---

## 14. Tooling and deployment

### `tools/review-suggestions.mjs`

- Loads `.env` via `process.loadEnvFile`; needs
  `SUPABASE_SERVICE_ROLE_KEY` (or `SUPABASE_SECRET_KEY`).
- Reads `SUPABASE_URL` from `.env` or `js/sync.js`.
- Paginates `public.suggestions` (1000/page), writes:
  - `review/suggestions.md` — grouped by mode, joined to deck cards;
  - `review/suggestions.json` — raw rows (local backup).
- `--clear` deletes the exported ids in chunks of 100.
- Helpful 403 messages explain the required grants
  (`grant select/delete on public.suggestions to service_role;`).
- `review/` is gitignored; keep the JSON until the clear succeeds.

Standing review workflow: export → verify each suggestion against the deck →
add the valid answer family (correct near-synonyms and related definitions,
not just the exact typed form) to all mirrors (`de_en` + direct `de_multi`
cards; `en_de` + reverse `de_multi` cards) → clear the table → report applied
changes, added definitions and learner errors. Invalid suggestions are still
cleared after review.

### `start.bat`

Checks Git and repository, derives the branch, asks for a GitHub URL if the
`origin` is missing/empty, dry-run pushes to confirm access, asks for git
name/email if unset, runs `npm test` when Node exists, `git add -A`, commits
`Deploy vtp7 site` if there are changes, and pushes with output captured to a
temp log. On success it waits five seconds (`timeout /t 5 /nobreak`) and exits;
failure paths still pause so their diagnostics remain readable.

### GitHub Actions (`.github/workflows/pages.yml`)

On push to `main` or manual dispatch: checkout, Node 24, `npm test`, stage
`index.html style.css app.js icon.ico js/ fonts/ data/`, add `.nojekyll`,
configure/upload/deploy Pages. Only staged site files are published; tests,
notes and configuration are not.

---

## 15. Data editing and invariants

- IDs must be unique, sequential from 0, and < 32768. Keep each deck's own
  ordering; do not renumber an existing deck without clearing/archiving
  progress (the log stores ids).
- Every card needs a prompt and at least one non-empty answer.
- `de_multi` must remain exactly half `de_en` and half `en_de`; mirror deck
  corrections into it. `german_id` must point at a recorded DE → EN id.
- Every `en`/`answers` element is one definition. Never encode separate
  definitions with top-level commas; split them into array elements. Use
  `(to) ...` for English infinitives and `(der)/(die)/(das) ...` for German
  noun articles. Prepositional `to and fro`, `to them` and `to where?` keep a
  bare `to`. Required-article fixed names such as `die Schweiz`, `das Rote
  Kreuz` and `die Nase voll haben` keep a bare article. A definition must
  contain at least one normalizable word; annotations alone (`(sing)`) are not
  definitions. Do not store the same sense twice as spelling/annotation
  variants (`from` plus `from (time)`, `complete` plus `complete(ly)`); the
  parentheses already accept both forms.
- `en_de.answers` may contain multiple accepted German translations.
- `data/de_en/sounds/index.json` must list every recorded DE → EN id; the
  sound data test enforces this.
- When replacing the German decks, bump `GERMAN_DECK_VERSION`; this clears
  each browser's German/mixed log once. Server-side rows are not cleared
  automatically.
- Do not change `EPOCH`, the record layout, hash domain strings, or validation
  ranges without updating the fixture and considering old logs.
- `progress.bin` is append-only in normal use; rebuilding replays it. Never
  edit a live log in place.

---

## 16. Gotchas

- **Wrong return / learning gap:** cooldowns are in presentation slots, not
  minutes. The starvation fallback deliberately prefers an unseen filler over
  pulling a reviewed card forward; do not "simplify" it back to earliest-ready
  or wrong cards will reappear after 2–6 cards.
- `due` (overdue barrier) is not `readyAt` (cooldown). Changing one does not
  change the other.
- `learning` excludes first-try cards (`lapses===0, streak===1, step===1`).
  The minimum learning amount therefore counts lapsed/returning cards, not
  every new card. It is a floor, not a cap: lapses can push `learning` above
  `l_max`.
- `strong_ready_guard` and `g_step1_jitter` are browser additions; the Python
  parity fixture must keep them at 0 when comparing traces.
- `s_new` is not a hard cap on new cards: the position path and starvation
  filler can introduce them earlier.
- The top bar is cumulative all-time from `records`; the Today stat is the
  per-day count. Do not use `stats.today_*` for the top bar.
- Volume is global; the audio on/off switch is per mode.
- Only German modes have recordings. EN→DE, FR→EN and LA→EN hide the audio
  controls entirely.
- `de_multi` never uses require-all, even if the stored flag is on.
- A typo buys exactly one retry per card; starting/skipping resets it.
- The service-role key belongs only in `.env` for the review tool. Never echo,
  commit or put it in client code.
- Browser storage is origin-specific; changing the Pages URL/domain starts a
  fresh local log unless sync/import is used.
- ES modules require HTTP; `file://` will fail.
- `start.bat` commits **all** changes with a generic message; review
  `git status` first if unrelated work is present.

---

## 17. Debug recipes

### Reproduce a queue or gap in Node

```bash
node -e "
import('./js/scheduler.js').then(({SchedulerEngine, Event, SchedulerConfig}) => {
  const ids = Array.from({length: 400}, (_, i) => i + 1);
  const engine = new SchedulerEngine(ids, new SchedulerConfig());
  const first = engine.nextId();
  engine.apply(Event.answer(first, false, 0, 1000, 1100, 0));
  console.log(engine.explain(first), engine.order.indexOf(first));
  for (let step = 1; step <= 12; step += 1) {
    const id = engine.nextId();
    console.log(step, id, engine.readyAt.get(id), engine.order.indexOf(id));
    engine.apply(Event.answer(id, true, step, 1000, 1100, 0));
  }
});
"
```

`engine.explain(id)` returns the last scheduling reason
(`wrong → back after 7 cards`, `learning step → back after 35 cards`,
`3 in a row → random slot 272 of 400`, etc.). `engine.check()` asserts the
order is a permutation, the overdue prefix is contiguous and no immediate
repeat sits at the front.

### Inspect the live queue

Settings → More settings → **Debug: next 100**. It is read-only.

### Inspect persisted records

```bash
node -e "
const fs=require('fs');
import('./js/store.js').then(({decodeRecords}) => {
  const bytes=new Uint8Array(fs.readFileSync('some-progress.bin'));
  console.log(decodeRecords(bytes));
});
"
```

### Check the data and the build

`npm test`, then `node --check app.js` and `node --check js/*.js`. Deck tests
catch gaps/duplicates. For visual changes, load the site in a browser; there is
no screenshot harness.

---

## 18. Recent decisions (2026-11-28)

- **Animation:** top bar 550 ms width transition, strong bar 450 ms, streak
  wrapper 220 ms fade/slide, fixed-height slot, reduced-motion opt-out. Card
  advance timers untouched.
- **Strong guard:** `strong_ready_guard=1` prevents a strong card from being
  pulled ahead of its random last-75% slot; exposed in advanced settings.
- **Volume:** global 0–200% (`vtp7:volume`), Web Audio gain above 100%, saved
  immediately; audio toggle remains per mode.
- **Suggestions:** accepted `simple`, `to get along with`, `to marry`,
  `to shop`, `begin`, reverse `leicht`, and `driver's licence` for
  Führerschein; rejected learner errors. Reviews now also add valid related
  definitions: ICE also accepts `high-speed train`, `intercity express` and
  `express train`. After the service-role delete grant was applied, pending
  rows were exported and cleared.
- **Wrong-return spacing:** the fallback used to serve the earliest cooling
  card when the queue was starved, collapsing the 8-card wrong gap and the
  35–40 learning step. It now fills the wait with unseen cards (even past the
  minimum learning amount, `l_max`) and only serves an early card when the deck
  has no unseen cards left. Regression test added.
- **Definition format:** every definition is its own `en`/`answers` element.
  Comma-packed glosses were split across all five decks; runtime no longer
  splits commas or semicolons. English infinitives use `(to) ...`, German noun
  articles use `(der)/(die)/(das) ...`, and the feedback line joins the
  definitions with commas. The deck tests enforce the format and exact mirrors.

---

## 19. Known limitations

- No build step or bundler; all modules load separately.
- No offline service worker; “offline-first” means local progress, not cached
  assets.
- Sync name is both identity and password; there is no reset or email.
- Sync merge keeps duplicate answer records only as often as the larger side
  has them; it is not a CRDT for arbitrary concurrent edits.
- A fully-seen deck with every card cooling down must show one early; the
  cooldown cannot be honored without a filler card.
- Browser autoplay rules can delay the first recording until interaction.
- `npm test` does not run a browser or IndexedDB; UI and audio need manual
  verification. Chrome was not installed on the development machine, so the
  bar animations, volume boost, first-try feedback and the comma-separated
  definition display were not visually verified here.
- Suggestion deletion needs the service-role key in `.env` plus the `delete`
  grant in Supabase; both are configured now. `--clear` still exports before
  deleting, so the local JSON is the review backup.
