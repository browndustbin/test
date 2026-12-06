# vtp7

An offline-first vocabulary trainer built to run as a static site on GitHub
Pages. It carries the original VTP6 German GCSE list, a mixed German both-ways
deck, and French and Latin decks. There is no server-side application, no
Python and sync is optional.
The word decks are loaded from this repository; review progress is kept as
binary `progress.bin` data in the browser's IndexedDB, and can optionally be
synced with a sync name.

This is a public repository. Personal progress stays in your browser, your
sync account, or backups you download; the repository tracks none, and no
private credentials are tracked. The publishable Supabase key in `js/sync.js`
is intended to be visible in client code; it is not a service-role key.

## How it works

- `index.html`, `app.js` and `js/` are plain ES modules. No build step.
- `data/de_en/words.json`, `data/en_de/words.json`,
  `data/de_multi/words.json`, `data/fr_en/words.json` and
  `data/la_en/words.json` are fetched when the page opens. Optional recordings
  under `data/de_en/sounds/` and other sound directories are fetched only for
  directions that have them; the HTML, modules, styles and fonts are static
  assets.
- Each practice direction has its own answer log and timing sidecar in
  IndexedDB, plus its own settings in localStorage. Switching direction never
  mixes learning history.
- The scheduler is the same deterministic Barrier Slot Queue as the original
  desktop build. Its hashing, initial order, cooldowns, strong-card placement
  and statistics were verified against the desktop implementation.
- The desktop application and its Python build/test scripts are no longer part
  of this repository.
- Sync is optional and off by default. Signed out, the trainer behaves exactly
  as before: progress and settings stay on this device. See
  [Optional sync across devices](#optional-sync-across-devices).

## Run it locally

ES modules and `fetch` need an HTTP origin, so opening `index.html` directly
from disk will not work. From the repository root:

```bash
python -m http.server 8000
```

Then open <http://localhost:8000>. Any static file server works, for example
`npx serve`.

Run the JavaScript test suite with Node 22 or newer:

```bash
npm test
```

The tests need no dependencies.

## Deploy your own copy (optional)

The project is already a public repository, so you do not need to create it
again. If you want your own deployment, fork it on GitHub (or clone it) and
deploy the fork. The front-end deployments are independent; the default sync
backend is shared unless you replace it (see [Using your own Supabase
project](#using-your-own-supabase-project)).

If GitHub asks you to verify your email address, do that first. You need a
GitHub account and Git for Windows for these steps.

1. **Fork the repository.** On the public repository page, click **Fork** and
   choose your account. A public fork is enough for free GitHub Pages.
2. **Turn on Pages once.** In your fork open **Settings → Pages**. Under
   **Build and deployment**, set **Source** to **GitHub Actions**. (This
   one-time toggle cannot be done by the workflow's automatic token.)
3. **Deploy from your clone.** Double-click **`start.bat`**.
   - It checks the `origin` remote and that you can push. A browser window may
     open for Git Credential Manager, which ships with Git for Windows. Sign
     in to GitHub and approve the request.
   - If no repository is connected, it opens <https://github.com/new> and asks
     for the URL. Point it at your fork, for example
     `https://github.com/YOUR-USERNAME/vtp7.git`.
   - The first run asks for your name and GitHub email, saves them for this
     repository, and remembers them afterwards.
   - It runs the tests (when Node is installed), commits any changes and
     pushes the current branch.
   - After a successful deploy it waits five seconds and closes the window
     automatically. Error messages still wait for a key so you can read them.
4. **Watch the deploy.** Open your fork's **Actions** tab. The **Deploy vtp7
   to GitHub Pages** run should go green in a minute or two. Then open
   `https://YOUR-USERNAME.github.io/YOUR-REPO/`.
5. **Later deploys:** double-click `start.bat` again. It commits and pushes;
   Actions redeploys automatically.

GitHub Pages itself is always hosted, so there is no local process to stop and
no `stop.bat`.

### If the first deploy fails

- **"This folder is not a git repository"** — clone your fork with Git rather
  than downloading a ZIP, or run `git init` in this folder and connect an
  `origin`.
- **"Get Pages site failed" / "Pages is not enabled"** — do step 2, then open
  **Actions → Deploy vtp7 to GitHub Pages → Re-run all jobs**.
- **"does not appear to be a git repository"** — the stored `origin` URL is
  empty, so Git stops before it ever asks you to sign in. `start.bat` treats a
  blank URL as unset and asks for it again. By hand, run
  `git remote set-url origin https://github.com/YOUR-USERNAME/YOUR-REPO.git`.
- **No sign-in window appears** — clear any stale sign-in with
  `git credential-manager github logout` and run `start.bat` again. If Git
  still asks for a username and password in the terminal, use a personal
  access token (next bullet).
- **Push rejected because the remote has work** — your fork has commits that
  are not in your clone. Run `git pull --rebase origin main` and then
  `start.bat` again.
- **Git asks for a password in the terminal** — GitHub no longer accepts
  account passwords. Create a personal access token at **GitHub → Settings →
  Developer settings → Personal access tokens → Tokens (classic)**, tick
  **repo**, and paste the token as the password. Or use Git Credential Manager
  and sign in through the browser window.

### Manual alternative

If you prefer a terminal to `start.bat`, run these commands from your fork's
clone:

```bash
git config user.name "Your Name"
git config user.email "the-email-on-your-github-account"
git add -A
git commit -m "Deploy vtp7 site"
git push
```

The workflow stages only the site files (`index.html`, `style.css`, `app.js`,
`js/`, `fonts/`, `data/` and `icon.ico`) before publishing, so tests and
configuration are not served.

## Using the trainer

- Use the direction button at the bottom right to open the menu and pick a
  practice direction: **DE → EN**, **EN → DE**, **DE ⇄ EN**, **FR → EN** or
  **LA → EN**. The last direction you picked is remembered the next time you
  open the site. Each direction has its own word deck, progress log and
  settings.
- **DE ⇄ EN** mixes both German directions in one deck: exactly half the cards
  are DE → EN and half are EN → DE. It has its own progress log and learning
  settings. The line above the feedback says **Answer in English** or
  **Answer in German** so you know which way the current card runs.
- The accent buttons above the input follow the language being typed: German
  umlauts for DE → EN, EN → DE and DE ⇄ EN, French accents for FR → EN, and
  none for Latin.
- Read the foreign-language prompt and type its English definition.
  **Enter** submits. In EN → DE mode, read the English prompt and type the
  German word or phrase; every German translation stored for that prompt is
  accepted. In DE ⇄ EN mode, follow the **Answer in ...** line above the
  feedback; the card may ask for either an English definition or a German word.
- **Require all definitions** is a per-direction setting, off by default
  except in **LA → EN**, where it starts on. It is hidden in **DE ⇄ EN**,
  because a mixed card can ask for a single German word as well as an English
  definition. When it is on, the card shows one box per definition stored in
  the card's answer array. Each array element is one definition; commas are
  literal, while a slash or `or` inside an element is an accepted alternative,
  not a second box. The boxes can be filled in any order, and a definition
  cannot be reused unless the card lists it twice. **Enter** moves to the next
  box and only submits from the last one, once every box is filled. On touch
  screens the last box also has a small square `↵` submit button. When
  require-all is off, typing any one definition element is accepted, including
  an element with several slash-separated synonyms. A wrong
  attempt keeps VTP6's italic red `Wrong:` line and lists your entries in box
  order, green for a box that was accepted and red for one that was not.
- **Right** shows green `Correct!` and moves on after a short pause. On a new
  word answered correctly on its first presentation, its definitions are shown
  after `Correct!` only when the card has more than one; a one-definition card
  shows just `Correct!`.
  **Wrong** shows red `Wrong:` with the accepted definitions, comma-separated,
  or with your entries in green/red when require-all is on. The red line is
  clickable; see
  [Suggestions](#suggestions).
- The top progress bar slides to its new position, and the strong-streak bar
  grows with each correct answer and fades in and out with the card. These are
  visual transitions only; they never delay the next presentation.
- A **typo** is not logged. It gives one retry on the same card. A second typo
  counts as wrong.
- **Skip →** records a durable skip and moves the card back without treating it
  as an answer.
- **Hint** appears for lapsed learning cards at the start of their strong
  streak and shows the first and last letter of the primary answer.
- **Settings** opens with the two switch-style choices: **Require all
  definitions** and, when recordings are available, **Play card audio**.
  **Minimum learning amount** and **Strong streak** sit below them. Hover or
  focus any control to see its description. **More settings** exposes every
  scheduler parameter for the current direction, including the seed, queue
  gaps, retention, calibration, stability, growth, latency and day-boundary
  values. The defaults are a 3-answer strong streak, a minimum learning amount
  of 6 cards and an 8-card wrong-answer return gap; the learning step is 35
  cards plus a seeded 0–5-card jitter. The minimum is a floor, not a cap: the
  Learning counter can rise above it when lapsed cards are spaced far apart.
  **Strong slot guard** is on by default and keeps a strong card from
  returning before its random slot in the last 75% of the deck. Every direction keeps its own values under
  `vtp7:config:<mode>`; require-all is saved under
  `vtp7:require-all:<mode>` and card audio under `vtp7:sound:<mode>`.
- **Play card audio** appears for a direction with recordings indexed. The
  German recordings are shared by **DE → EN** and the German-prompt cards of
  **DE ⇄ EN**; the English-prompt half stays silent so the answer is not
  revealed. When on, the card's recording plays as the card appears, and the
  speaker button beside **Hint** replays it. Browsers may hold the automatic
  playback until the first interaction with the page; the speaker button
  starts it by hand. Files follow the card id: `0000.mp3`, `0001.mp3`, and so
  on.
- **Volume** sits under the audio switch. It runs from 0 to 200% and is shared
  by every direction; above 100% boosts quiet recordings through a Web Audio
  gain stage. Changes are saved immediately.
- **Theme** (the ◐ button next to Settings) switches between Classic (the
  original VTP6 palette), Midnight, Paper and Forest. The palettes are CSS and
  the choice lives in the URL hash; it survives reloads and works with
  back/forward navigation.
- **Settings → More settings → Debug: next 100** shows the next 100 cards
  without changing the order. **Back up progress** downloads the active
  direction's binary log and timing sidecar. **Import backup** restores a
  downloaded `.bin` (with an optional `.tsc`) or an old desktop `progress.bin`
  / `progress.bin.tsc` / `config.json` set into the current direction; switch
  direction first if the backup belongs to another deck. For old desktop data,
  also select its `config.json`; that restores the scheduler settings and seed,
  which is what puts the imported words back in their original order and
  preserves the learning state. Import validates the word ids, archives the
  existing log as `progress-import-...`, then rebuilds the order. **Reset
  progress** asks for a second click, archives the old log inside IndexedDB,
  then starts a fresh order. When signed in, import and reset also replace the
  remote log for that direction.
- **Sync** in the top bar is optional. Signed in, answers are pushed in the
  background and merged when you open the site, switch direction, or press
  **Sync now**. The sync name is the only credential.
- The top bar shows the current log's all-time score as
  `right/total (percentage)` and does not reset at midnight or when the page
  is reloaded; its tooltip includes the cumulative wrong count. The footer
  separately shows new / first try / learning / due / strong / stale counts
  and today's right and wrong answers. On narrow screens the footer wraps in
  a full-width row above the bottom-right controls.

### Suggestions

Click the red **Wrong:** feedback to save that card for review. The red line
stays under the next prompt until you answer again, so it remains clickable.
Clicking the same feedback again removes your suggestion. The suggestion stores
the question, your typed answer(s), the accepted answer(s), box-level
results, and the first typo attempt when the answer was retried, in Supabase's
`public.suggestions` table. This is a written review
flag, not a correction that changes the deck automatically.

Suggestions use the same sync account as progress, so you must be signed in
(the top-bar **Sync** button); signed-out clicks show a sign-in reminder. Each
user can only read and delete their own suggestion rows. The project owner can
review all rows in the Supabase table editor or with a service-role query; no
private key is needed in the browser.

#### Reviewing suggestions as the owner

Row-level security lets each account read only its own rows, so the publishable
key in `js/sync.js` cannot list everybody's suggestions. There are two ways for
the owner to review them:

- **Dashboard export:** in Supabase open **Table Editor -> suggestions**,
export the table as CSV, save it as `review/suggestions.csv` (the `review/`
folder is gitignored), and ask for a review.
- **Repeatable local export:** create a `.env` file in the project root with
`SUPABASE_SERVICE_ROLE_KEY=...` (Project Settings -> API keys; use the secret
key or the legacy `service_role` key), then run
`node tools/review-suggestions.mjs`. It reads `public.suggestions`, joins each
row to its deck card, and writes `review/suggestions.md` plus the raw
`review/suggestions.json`.

When a review is requested, the valid corrections are written to the deck
first, including correct near-synonyms and related definitions suggested by
the attempt, then `node tools/review-suggestions.mjs --clear` exports again
and deletes every suggestion row present at that moment. The JSON file is the local
backup for the review. A service-role or secret key bypasses row-level
security, so keep it in `.env` only: never commit it, paste it into chat, or put
it in client code. Delete the key and the `review/` files when finished, and
rotate the key in Supabase if it was ever exposed.

The latest [`supabase.sql`](supabase.sql) grants `select` and `delete` on the
suggestions table to `service_role`; re-run it once if the export reports
`permission denied for table suggestions`, or if `--clear` reports a delete
permission error.

## Optional sync across devices

Sync is off until you sign in from the **Sync** button in the top bar. It uses
the Supabase URL and publishable key configured in `js/sync.js`. The publishable
key is intended to be visible in client code. Row-level security keeps each
account able to read and write only its own rows; the database password and any
service-role key must never be committed.

### One-time Supabase setup

For a fork, first create your own project and replace the URL and key in
`js/sync.js` (see [Using your own Supabase project](#using-your-own-supabase-project)).
The public deployment already uses its configured project.

1. Open the **SQL Editor** of the Supabase project configured in
   `js/sync.js` and run the latest [`supabase.sql`](supabase.sql). This creates
   or updates `public.progress_sync` (one row per account and direction,
   including the `sidecar` timing/skip column) and
   `public.suggestions` (one review row per account, direction and word).
   It enables row-level security and grants access to signed-in users.
   Re-run it after updating the site if you already created the tables.
2. Open **Authentication → Sign In / Providers → Email** and turn
   **Confirm email** off. Save. There is no mailbox verification in this design
   and no email is sent; the app uses a synthetic address at
   `sync.example.com`.
3. Reload the site, click **Sync** in the top bar, and enter a sync name.

Because sign-up is open by design, a public deployment lets anyone create a
sync name. Row-level security isolates their row, but it uses the project's
quota. If that matters, create your own sync name first, then disable
**Allow new users to sign up** under **Authentication → Sign In / Providers**
(or use your own Supabase project).

### Using your own Supabase project

A fork that keeps the repository's values will use the deployment's backend.
For independent storage, create your own Supabase project:

1. Create a Supabase project.
2. Run the latest [`supabase.sql`](supabase.sql) in its **SQL Editor**.
3. Replace `SUPABASE_URL` and `SUPABASE_KEY` in `js/sync.js` with your project's
   URL and **publishable** key.
4. Sign in once, then disable **Allow new users to sign up** under
   **Authentication → Sign In / Providers** if the deployment is public.

Never commit the database password or a service-role key. The publishable key
is the only Supabase credential that belongs in the browser.

If the SQL step is skipped, the panel reports that the sync table is missing;
clicking a suggestion reports that the suggestions table is missing. If only
the timing/skip column is missing from an older table, it reports that the
schema needs updating and asks you to re-run `supabase.sql`. If Confirm email
is left on, a new sync name is refused with a message pointing at the setting;
no account is created in that case. Existing names can still sign in, but the
site never sends a confirmation email.

### How the sync name works

The name is both the account identifier and the password. It must be 4–32
characters from `a-z`, `0-9`, dot, dash and underscore, starting and ending
with a letter or number (case is folded to lower case). The first use creates
an account; entering the same name on another device signs in. There is no
email reset, so keep the name safe. Anyone who knows it can read and change
that progress. Do not use a sensitive password as the sync name. The sync name
is not kept in localStorage after signing out and is not shown on the Sync
button; it is visible only inside the Sync panel while signed in.

- Signed out, nothing is uploaded and the app behaves as it did before.
- Signed in, the answer log, timing/skip sidecar and scheduler settings for
  each direction sync. The first sign-in merges local and remote answers;
  exact duplicate answers are not duplicated. Timing and skip events are
  merged too, with skips re-anchored to the merged answer order. Remote
  settings win when signing in.
- Each answer schedules a background push. If another device has answers this
  device has not seen, the push is skipped and the Sync button gets a `•`;
  the next **Sync now**, reload or direction switch merges both sides instead
  of overwriting the newer log.
- **Import backup** and **Reset progress** are explicit replacements: while
  signed in they force the new local row (answers, timing/skip data and
  settings) to the remote row for the current direction. **Save** in Settings
  pushes the new settings without touching remote answers.
- Timing and skip data (`.tsc`) is stored in the same Supabase row, so a
  device that signs in restores both the answer log and its timings/skips.
- Signing out does not delete local progress. A different sync name on the same
  browser would merge that local progress into the new account, so use a
  private window or clear site data before handing the browser to someone else.

## Data and privacy

Signed out, nothing is sent anywhere; the site only loads its own static files.
Signed in, the answer log, timing/skip sidecar and scheduler settings for each
direction are sent to the Supabase project configured in `js/sync.js`. Clicking
a wrong-answer feedback also sends that attempt, including the prompt, typed
answers, accepted answers and box results, as a suggestion row. The sync name
becomes part of a synthetic email address, and the access token and last-sync
time are kept in this browser. There is no tracking, advertising or email.

`<mode>` is one of `de_en`, `en_de`, `de_multi`, `fr_en` or `la_en`.

| What | Where | Key |
| --- | --- | --- |
| Answer log | IndexedDB `vtp7` → `files` | `<mode>/progress.bin` |
| Timing/skip sidecar | IndexedDB `vtp7` → `files` | `<mode>/progress.bin.tsc` |
| Reset archives | IndexedDB `vtp7` → `backups` | `<mode>/progress-reset-...` |
| Import archives | IndexedDB `vtp7` → `backups` | `<mode>/progress-import-...` |
| Settings | localStorage | `vtp7:config:<mode>` |
| Require all definitions | localStorage | `vtp7:require-all:<mode>` |
| Card audio | localStorage | `vtp7:sound:<mode>` |
| German deck version marker | localStorage | `vtp7:deck-version:<mode>` |
| Last direction used | localStorage | `vtp7:mode` |
| Sync session (removed on sign-out) | localStorage | `vtp7:sync-session` |
| Last sync time | localStorage | `vtp7:sync-last` |
| Synced answer log + timing/skip + settings | Supabase `public.progress_sync` | one row per account and `<mode>` |
| Wrong-answer suggestions | Supabase `public.suggestions` | one row per account, `<mode>` and word id |

- Progress is per browser and per origin when signed out. Clearing site data,
  using private browsing, or changing the Pages URL origin (for example from a
  custom domain back to `github.io`) starts a new local log. Download a backup
  first. Synced data can be restored by signing in again with the same name.
- While signed in, import/reset replace the remote row, so use a backup before
  replacing a log you may want on another device.
- `data/*/progress.bin`, `.tsc`, `config.json`, `suggestions.txt` and backups
  are listed in `.gitignore`, so personal progress is never committed or
  published. If old desktop files are present locally, the site does not read
  them unless you select them for an import.
- Backups are ordinary downloads named
  `progress-YYYYMMDD-HHMMSS.bin` and `progress-YYYYMMDD-HHMMSS.bin.tsc`.
  Import accepts those names, the old desktop `progress.bin` /
  `progress.bin.tsc` / `config.json` set, or any other name ending in `.bin`,
  `.tsc` or `.json`; it uses the currently selected direction, not a direction
  stored in the file.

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
[
 { "id": 2681, "de": "sich verletzen, verletzte, verletzt",
   "en": ["(to) be injured", "(to) get injured"] }
]
```

`data/en_de/words.json` is the separate English → German database:

```json
[
 { "id": 0, "prompt": "days of the week",
   "answers": ["(die) Wochentage"], "source_ids": [0] }
]
```

`data/de_multi/words.json` is the mixed German deck. It has exactly half
DE → EN and half EN → DE cards, with uniform `prompt` and `answers` fields so
one trainer can serve both directions:

```json
[
 { "id": 0, "direction": "de_en", "answer_language": "English",
   "prompt": "(das) Haus", "answers": ["house"], "source_mode": "de_en",
   "source_id": 0, "german_id": 0 },
 { "id": 1, "direction": "en_de", "answer_language": "German",
   "prompt": "house", "answers": ["(das) Haus"], "source_mode": "en_de",
   "source_id": 0, "german_id": 0 }
]
```

`data/fr_en/words.json` and `data/la_en/words.json` follow the German → English
shape, with `fr` or `la` in place of `de`:

```json
[{ "id": 0, "fr": "la maison", "en": ["the house"] }]
```

Every definition is its own array element. Do not pack comma-separated
definitions into one string: commas are literal at runtime, and a comma-packed
entry becomes one definition box. Do not add a second element for a spelling or
annotation variant (`from` plus `from (time)`); the parentheses already accept
both forms. English infinitives use `(to) ...`; German
nouns use `(der) ...`, `(die) ...` or `(das) ...`. The parentheses mark optional
text, so both `be injured` and `to be injured` are accepted. Prepositional
phrases such as `to and fro` keep their `to`, and required articles in fixed
phrases such as `die Nase voll haben` stay outside the parentheses.

The decks are static, canonical data in this repository. The Python converters
from the desktop version were removed with that application, so edit the JSON
directly if you add or correct entries. Keep `id` values unique, sequential
from `0`, and below 32768; each direction keeps its own ordering. Files are
UTF-8 with CRLF line endings and one-space indentation. The multi deck is built
from `data/de_en/words.json` and `data/en_de/words.json`; rebuild it when either
of those decks changes.

`npm test` checks that every deck parses, that ids run from `0` without gaps,
that each entry has a prompt and at least one non-empty answer, that every
definition is its own array element, that a definition is not only a
parenthetical note, that infinitive and noun markers follow the format, and
that the multi deck is exactly half in each direction with exact copies of its
source definitions.

When the German decks are replaced, bump `GERMAN_DECK_VERSION` in `app.js`.
The app then archives each browser's old German log (including the mixed deck)
and starts that mode from an empty one, so an old local log is not merged back.
To clear old server-side German rows as well, delete them from
`public.progress_sync` and `public.suggestions` in the Supabase SQL editor
before users reload. French and Latin data are untouched.

## Sound recordings

German word recordings are included in `data/de_en/sounds/`, one file per
DE → EN card: card `0` is `0000.mp3`, card `42` is `0042.mp3`. `index.json`
lists the recorded German card ids (currently `0`–`2683`).

- **DE → EN** plays the recording directly for each card.
- **DE ⇄ EN** uses the same recordings for its German-prompt cards. Mixed
  cards are interleaved, so each one maps through its `german_id`: the mixed
  card whose German source is DE → EN card `42` plays `0042.mp3`. The
  English-prompt half gets no audio, because hearing the German answer would
  reveal it.
- **EN → DE**, **FR → EN** and **LA → EN** have no recordings, so the setting
  stays hidden there.

Open **Settings** and tick **Play card audio** for the direction. The choice is
saved under `vtp7:sound:<mode>`. To add audio to another direction, put files
in `data/<mode>/sounds/`; an optional `index.json` can be a JSON array of ids or
`{"ids": [...]}`. Without an index, the page probes `0000.mp3` and treats the
direction as recorded when that file exists. A missing per-card file only hides
that card's button.

## Scheduling summary

The scheduler is a Barrier Slot Queue. Its order contains every id exactly once.
A wrong answer keeps the card away for at least 8 presentations; the first
correct answer after a lapse keeps it away for 35–40 by default (35 plus a
seeded 0–5 jitter). Three consecutive correct answers make a lapsed card
strong. A new word answered correctly on its
first exposure needs one more correct answer and is kept away for at least 15
presentations.

These gaps are counted in actual presentations, with a per-card cooldown, so
skipping unseen cards or inserting new cards cannot make a learning card return
early. A card whose review interval has elapsed (the Due count) is served before
new cards and first-try returns, except while its cooldown is still running.
When every reviewed card is still cooling down, an unseen card fills the
wait rather than pulling a reviewed card forward; only a fully-seen deck falls
back to the earliest-ready card. Cards with identical prompts share a cooldown. Strong cards are placed
uniformly in the last 75% of the deck using a deterministic SHA-256 draw, and
a strong card cannot become ready before that slot. A 2N
presentation staleness barrier moves long-unseen cards into a first-in-first-out
prefix. Response latency grades a correct answer Hard, Good or Easy; hidden
windows and blur mark latency unknown.

The initial permutation and every reinsertion use the same SHA-256 integer
hashing as the desktop build. The same event history and settings produce the
same order in the browser.

## Project layout

```text
index.html                 page shell
style.css                  Classic VTP6 theme + Midnight, Paper and Forest palettes
app.js                     UI controller
js/sha256.js               synchronous SHA-256 for deterministic scheduling
js/scheduler.js            Barrier Slot Queue and settings
js/checker.js              answer normalization and typo tolerance
js/store.js                binary codecs, IndexedDB files, localStorage settings
js/sounds.js               card-audio paths and sound index loading
js/sync.js                 optional Supabase auth, progress sync and suggestions
js/trainer.js              trainer, direction router and UI API
supabase.sql               sync and suggestion schemas, RLS policies and grants
tools/review-suggestions.mjs owner export and cleanup of the suggestions table
PROJECT.md                 complete internal reference (files, scheduler, formats, tests)
NOTES.md                   settings and review-workflow notes
data/de_en/words.json      German → English deck
data/en_de/words.json      English → German deck
data/de_multi/words.json   German both-ways deck
data/fr_en/words.json      French → English deck
data/la_en/words.json      Latin → English deck
data/de_en/sounds/         German recordings and the recorded-id index
fonts/                     bundled Manrope and Metropolis font files
tests/                     Node test runner suite + Python-generated fixture
.github/workflows/pages.yml GitHub Pages deployment
start.bat                  test, commit and push the site
```

## Browser support

A current Chrome, Edge, Firefox or Safari with ES modules, IndexedDB and
`fetch`. The site is served over HTTPS by GitHub Pages; localhost is also a
secure origin for local testing. Optional sync needs `fetch` access to the
Supabase URL configured in `js/sync.js`.
