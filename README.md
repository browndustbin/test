# vtp7

An offline-first vocabulary trainer for the original VTP6 German GCSE list,
built to run as a static site on GitHub Pages. There is no server, no Python
and no account. The word decks are loaded from this repository; review progress
is kept as binary `progress.bin` data in the browser's IndexedDB.

## How it works

- `index.html`, `app.js` and `js/` are plain ES modules. No build step.
- `data/de_en/words.json` and `data/en_de/words.json` are fetched when the page
  opens. They are the only files the browser reads from the repository.
- Each practice direction has its own answer log and timing sidecar in
  IndexedDB, plus its own settings in localStorage. Switching direction never
  mixes learning history.
- The scheduler is the same deterministic Barrier Slot Queue as the original
  desktop build. Its hashing, initial order, cooldowns, strong-card placement
  and statistics were verified against the desktop implementation.
- The desktop application and its Python build/test scripts are no longer part
  of this repository.

## Run it locally

ES modules and `fetch` need an HTTP origin, so opening `index.html` directly
from disk will not work. From the repository root:

```bash
python -m http.server 8000
```

Then open <http://localhost:8000>. Any static file server works, for example
`npx serve`.

Run the JavaScript test suite with Node 20+:

```bash
npm test
```

The tests need no dependencies.

## Host it on GitHub Pages

1. Create an empty repository on GitHub.
2. From this folder:

   ```bash
   git remote add origin https://github.com/USER/REPO.git
   git push -u origin main
   ```

3. In the repository, open **Settings → Pages** and set **Source** to
   **GitHub Actions**. The included workflow deploys on every push to `main`.
4. Open the **Actions** tab and wait for the deploy job, then use the Pages URL
   from the job or from **Settings → Pages**.

After the first push, **`start.bat`** is the deploy helper. It runs the tests
(when Node is installed), commits any changes and pushes the current branch.
GitHub Pages itself is always hosted, so there is no local process to stop and
no `stop.bat`.

The workflow stages only the site files (`index.html`, `style.css`, `app.js`,
`js/`, `fonts/`, `data/` and `icon.ico`) before publishing, so tests and
configuration are not served.

## Using the trainer

- Use the **DE → EN / EN → DE** button at the bottom right to switch direction.
  Each direction has its own word deck, progress log and settings.
- Read the German word and type its English definition. **Enter** submits.
  In EN → DE mode, read the English prompt and type the German word or phrase;
  every German translation stored for that prompt is accepted.
- **Right** shows green `Correct!` and moves on after a short pause. **Wrong**
  shows red `Wrong:` with the accepted definitions.
- A **typo** is not logged. It gives one retry on the same card. A second typo
  counts as wrong.
- **Skip →** records a durable skip and moves the card back without treating it
  as an answer.
- **Hint** appears for lapsed learning cards at the start of their strong
  streak and shows the first and last letter of the primary answer.
- **Settings** exposes target retention, strong streak, wrong/learning return
  gaps, the learning limit, new-card spacing and the daily-answer prior.
- **Settings → Debug: next 100** shows the next 100 cards without changing the
  order. **Back up progress** downloads the active direction's binary log and
  timing sidecar. **Reset progress** asks for a second click, archives the old
  log inside IndexedDB, then starts a fresh order.
- The footer shows new / first try / learning / due / strong / stale counts and
  today's right and wrong answers. The progress bar shows today's accuracy.

### Suggestions

The wrong-answer feedback still has its clickable styling, but clicking it does
nothing in this version. Suggestion collection needs a backend or an export
step and is intentionally deferred; the UI keeps the place for it, with a
tooltip explaining that it is coming later.

## Data and privacy

Nothing is sent anywhere. The site only loads its own static files.

| What | Where | Key |
| --- | --- | --- |
| Answer log | IndexedDB `vtp7` → `files` | `de_en/progress.bin`, `en_de/progress.bin` |
| Timing/skip sidecar | IndexedDB `vtp7` → `files` | `de_en/progress.bin.tsc`, `en_de/progress.bin.tsc` |
| Reset archives | IndexedDB `vtp7` → `backups` | `de_en/progress-reset-...` |
| Settings | localStorage | `vtp7:config:de_en`, `vtp7:config:en_de` |

- Progress is per browser and per origin. Clearing site data, using private
  browsing, or changing the Pages URL origin (for example from a custom domain
  back to `github.io`) starts a new log. Download a backup first.
- `data/*/progress.bin`, `.tsc`, `config.json`, `suggestions.txt` and backups
  are listed in `.gitignore`, so personal progress is never committed or
  published. The old desktop files are left in place locally but are not used.
- Backups are ordinary downloads named
  `progress-YYYYMMDD-HHMMSS.bin` and `progress-YYYYMMDD-HHMMSS.bin.tsc`.

### Binary formats

`progress.bin` is unchanged from the desktop build: six little-endian bytes per
final answer.

- `uint32` timestamp in minutes since 2020-01-01.
- `uint16` with bit 15 set for right and the low 15 bits holding the word id.

The optional `.tsc` sidecar has a 16-byte header followed by 20-byte records
with a CRC. Each record is either a response timing or a durable skip. A
missing, stale or torn sidecar degrades to unknown timings and no skips; it
never corrupts the answer log.

## Word decks

`data/de_en/words.json` is the German → English database:

```json
[{ "id": 0, "de": "Haus", "en": ["house"] }]
```

`data/en_de/words.json` is the separate English → German database:

```json
[{ "id": 0, "prompt": "house", "answers": ["Haus"], "source_ids": [0] }]
```

The decks are static, canonical data in this repository. The Python converters
from the desktop version were removed with that application, so edit the JSON
directly if you add or correct entries. Keep `id` values unique and below
32768; both directions keep their own ordering.

## Scheduling summary

The scheduler is a Barrier Slot Queue. Its order contains every id exactly once.
A wrong answer keeps the card away for at least 10 presentations; the first
correct answer after a lapse keeps it away for at least 35. Five consecutive
correct answers make a lapsed card strong. A new word answered correctly on its
first exposure needs one more correct answer and is kept away for at least 15
presentations.

These gaps are counted in actual presentations, with a per-card cooldown, so
skipping unseen cards or inserting new cards cannot make a learning card return
early. Cards with identical prompts share a cooldown. Strong cards are placed
uniformly in the last 75% of the deck using a deterministic SHA-256 draw. A 2N
presentation staleness barrier moves long-unseen cards into a first-in-first-out
prefix. Response latency grades a correct answer Hard, Good or Easy; hidden
windows and blur mark latency unknown.

The initial permutation and every reinsertion use the same SHA-256 integer
hashing as the desktop build. The same event history and settings produce the
same order in the browser.

## Project layout

```text
index.html                 page shell
style.css                  VTP6 classic dark theme
app.js                     UI controller
js/sha256.js               synchronous SHA-256 for deterministic scheduling
js/scheduler.js            Barrier Slot Queue and settings
js/checker.js              answer normalization and typo tolerance
js/store.js                binary codecs, IndexedDB files, localStorage settings
js/trainer.js              trainer, direction router and UI API
data/de_en/words.json      German → English deck
data/en_de/words.json      English → German deck
fonts/                     bundled Manrope and Metropolis font files
tests/                     Node test runner suite + Python-generated fixture
.github/workflows/pages.yml GitHub Pages deployment
start.bat                  test, commit and push the site
```

## Browser support

A current Chrome, Edge, Firefox or Safari with ES modules, IndexedDB and
`fetch`. The site is served over HTTPS by GitHub Pages; localhost is also a
secure origin for local testing.
