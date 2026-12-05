/* vtp7 front end.
 * Scheduling and storage run locally in the browser; this file renders the
 * card and calls the trainer API.
 */
import {
    AppClock,
    Api,
    ModeTrainer,
    Trainer,
    resolveConfig,
    timestamp,
} from "./js/trainer.js";
import {
    BrowserStore,
    loadConfig,
    loadRequireAll,
    loadSoundEnabled,
    loadVolume,
    saveSoundEnabled,
    saveVolume,
} from "./js/store.js";
import {
    cardSoundId,
    hasSound,
    loadSoundIndex,
    soundUrl,
} from "./js/sounds.js";
import { SchedulerConfig } from "./js/scheduler.js";
import {
    forcePush,
    getLastSync,
    getSyncName,
    isSignedIn,
    pushProgress,
    pushSettings,
    signIn,
    signOut,
    syncMode,
    toggleSuggestion,
} from "./js/sync.js";

(() => {
    "use strict";

    const $ = (id) => document.getElementById(id);

    // Bump this when the German decks are replaced.  Each German mode keeps
    // its own marker, and an older local log is archived and cleared once so
    // it cannot be merged back into the fresh deck.
    const GERMAN_DECK_VERSION = "2026-11-27-gcse";

    // Every practice direction is its own deck, progress log and settings.
    const MODES = {
        de_en: {
            label: "DE → EN",
            name: "German → English",
            deck: "data/de_en/words.json",
            promptKey: "de",
            answerKey: "en",
            placeholder: "Type the definition here...",
            promptAria: "Type the definition",
            accents: ["ä", "ö", "ü", "ß"],
            definitions: true,
            deckVersion: GERMAN_DECK_VERSION,
            sounds: "data/de_en/sounds",
        },
        en_de: {
            label: "EN → DE",
            name: "English → German",
            deck: "data/en_de/words.json",
            promptKey: "prompt",
            answerKey: "answers",
            placeholder: "Type the German word here...",
            promptAria: "Type the German word",
            accents: ["ä", "ö", "ü", "ß"],
            definitions: false,
            deckVersion: GERMAN_DECK_VERSION,
            sounds: "data/en_de/sounds",
        },
        de_multi: {
            label: "DE ⇄ EN",
            name: "German both ways",
            deck: "data/de_multi/words.json",
            promptKey: "prompt",
            answerKey: "answers",
            placeholder: "Type the answer here...",
            promptAria: "Type the answer",
            accents: ["ä", "ö", "ü", "ß"],
            // Mixed cards answer in English or German.  One answer per card
            // avoids asking for every German synonym on the EN → DE half.
            definitions: false,
            deckVersion: GERMAN_DECK_VERSION,
            // The German recordings are keyed by the DE → EN card id, which
            // mixed cards carry as german_id.  The English-prompt half gets
            // no audio because it would reveal the German answer.
            sounds: "data/de_en/sounds",
            soundId: "german_id",
            soundDirections: ["de_en"],
        },
        fr_en: {
            label: "FR → EN",
            name: "French → English",
            deck: "data/fr_en/words.json",
            promptKey: "fr",
            answerKey: "en",
            placeholder: "Type the definition here...",
            promptAria: "Type the definition",
            accents: ["é", "è", "ê", "à", "ç", "ù", "î", "ô", "û", "œ"],
            definitions: true,
            sounds: "data/fr_en/sounds",
        },
        la_en: {
            label: "LA → EN",
            name: "Latin → English",
            deck: "data/la_en/words.json",
            promptKey: "la",
            answerKey: "en",
            placeholder: "Type the definition here...",
            promptAria: "Type the definition",
            accents: [],
            definitions: true,
            // Latin starts with every definition required; the other
            // directions keep the single-answer default.
            requireAll: true,
            sounds: "data/la_en/sounds",
        },
    };
    const MODE_ORDER = ["de_en", "en_de", "de_multi", "fr_en", "la_en"];
    const THEMES = ["classic", "midnight", "paper", "forest"];

    // The last practice direction is part of the local settings.  Scheduler
    // settings are separate: saveConfig/loadConfig already key them by mode.
    const MODE_STORAGE_KEY = "vtp7:mode";

    function storedMode() {
        try {
            const value = globalThis.localStorage
                ? globalThis.localStorage.getItem(MODE_STORAGE_KEY)
                : null;
            return MODES[value] ? value : "de_en";
        } catch {
            return "de_en";
        }
    }

    function rememberMode(id) {
        try {
            if (globalThis.localStorage) {
                globalThis.localStorage.setItem(MODE_STORAGE_KEY, id);
            }
        } catch {
            // A blocked settings store must not stop practice.
        }
    }

    // A deck replacement cannot clear another browser's IndexedDB from the
    // server.  Remember which German deck that browser has seen, archive its
    // old log once, and start the mode from an empty log.  If localStorage is
    // blocked, leave the data alone rather than clearing it on every load.
    async function prepareDeckVersion(mode, info, store) {
        if (!info.deckVersion) return;
        const key = `vtp7:deck-version:${mode}`;
        let seen = null;
        try {
            seen = globalThis.localStorage
                ? globalThis.localStorage.getItem(key) : null;
        } catch {
            return;
        }
        if (seen === info.deckVersion) return;
        try {
            await store.archiveAndClear(timestamp());
        } catch (error) {
            console.error(error);
            return;
        }
        try {
            globalThis.localStorage.setItem(key, info.deckVersion);
        } catch {
            // The log is already cleared; retrying next load is safe.
        }
    }

    const els = {
        progressBar: $("progress-bar"),
        progressText: $("progress-bar-text"),
        modeSwitch: $("mode-switch"),
        question: $("classic-question-text"),
        streakWrap: $("streak-bar-wrap"),
        streakTrack: $("streak-bar-track"),
        streakBar: $("streak-bar"),
        streakText: $("streak-bar-text"),
        hintWrap: $("hint-wrap"),
        hintButton: $("hint-button"),
        soundButton: $("sound-button"),
        soundRow: $("sound-row"),
        sound: $("cfg-sound"),
        volumeRow: $("volume-row"),
        volume: $("cfg-volume"),
        volumeValue: $("cfg-volume-value"),
        input: $("classic-input"),
        boxes: $("answer-boxes"),
        answerLanguage: $("answer-language"),
        feedback: $("typo-text"),
        skip: $("skip-button"),
        statsNew: $("stat-new"),
        statsFirstTry: $("stat-first-try"),
        statsLearning: $("stat-learning"),
        statsDue: $("stat-due"),
        statsStrong: $("stat-strong"),
        statsStale: $("stat-stale"),
        statsToday: $("stat-today"),
        settingsButton: $("settings-button"),
        settingsPanel: $("settings-panel"),
        settingsSave: $("settings-save"),
        settingsClose: $("settings-close"),
        settingsMain: $("settings-main"),
        settingsAdvanced: $("settings-advanced"),
        settingsQuick: $("settings-quick"),
        settingsQuickAdvanced: $("settings-quick-advanced"),
        settingsMore: $("settings-more"),
        settingsBack: $("settings-back"),
        settingsMoreActions: $("settings-more-actions"),
        debugButton: $("debug-button"),
        debugPanel: $("debug-panel"),
        debugClose: $("debug-close"),
        debugList: $("debug-list"),
        debugSummary: $("debug-summary"),
        backup: $("backup-button"),
        importButton: $("import-button"),
        importInput: $("import-input"),
        reset: $("reset-button"),
        dataHint: $("data-hint"),
        toast: $("toast"),
        accentsLabel: $("accents-label"),
        accents: $("accents"),
        requireAllRow: $("require-all-row"),
        requireAll: $("cfg-require-all"),
        modeMenu: $("mode-menu"),
        themeButton: $("theme-button"),
        themeMenu: $("theme-menu"),
        syncButton: $("sync-button"),
        syncPanel: $("sync-panel"),
        syncSignedOut: $("sync-signed-out"),
        syncSignedIn: $("sync-signed-in"),
        syncName: $("sync-name"),
        syncSignin: $("sync-signin"),
        syncSignout: $("sync-signout"),
        syncNow: $("sync-now"),
        syncClose: $("sync-close"),
        syncAccount: $("sync-account"),
        syncStatus: $("sync-status"),
        syncError: $("sync-error"),
    };

    function configInputs() {
        return Array.from(
            els.settingsPanel.querySelectorAll("[data-config-key]")
        );
    }

    function fillConfigInputs(config) {
        if (!config) return;
        for (const input of configInputs()) {
            const value = config[input.dataset.configKey];
            if (value !== undefined) input.value = String(value);
        }
    }

    const FLAG_HIDDEN = 2;
    // Safety floor only; the deck fits above this at the minimum window size.
    const QUESTION_MIN_FONT_SIZE = 12;

    let api = null;
    let booted = false;
    let currentCard = null;
    let pendingNext;
    let advanceTimer = null;
    let feedbackKind = null;
    let busy = false;
    let toastTimer = null;
    let resetArmed = false;
    let resetTimer = null;
    let mode = storedMode();
    let requireAllActive = false;
    let activeBoxIndex = 0;
    let cardShownAt = 0;
    let firstEnterAt = null;
    let cardHidden = false;
    let cardTimerFrame = null;
    let cardFocusTimer = null;
    let questionFitFrame = null;
    let syncing = false;
    let syncTimer = null;
    let syncPending = false;
    let syncErrorText = "";
    let suggestionContext = null;
    let suggestionBusy = false;
    let suggestionSaved = false;

    // Card audio is optional per direction.  The index says whether the
    // direction has recordings at all; the preference is stored per mode.
    const soundState = {
        indexes: {},
        enabled: false,
        volume: loadVolume(),
        url: null,
        key: null,
        missing: new Set(),
        audio: null,
        context: null,
        source: null,
        gain: null,
    };

    const safeText = (value) => (value == null ? "" : String(value));

    function bridgeCall(name, ...args) {
        if (!api || typeof api[name] !== "function") {
            return Promise.reject(
                new Error("The trainer is still loading. Try again in a moment.")
            );
        }
        return Promise.resolve(api[name](...args));
    }

    function showToast(message, isError = false) {
        clearTimeout(toastTimer);
        els.toast.textContent = message;
        els.toast.classList.toggle("error", Boolean(isError));
        els.toast.classList.add("show");
        toastTimer = setTimeout(() => els.toast.classList.remove("show"), 3800);
    }

    function setFeedback(kind, message, detail = "") {
        feedbackKind = kind || null;
        els.feedback.className = "";
        if (kind) els.feedback.classList.add(`feedback-${kind}`);
        // A wrong-answer line stays under the next prompt, so it can be
        // clicked to flag this card for review.  Any other feedback replaces
        // the previous wrong attempt and makes its suggestion target stale.
        const clickable = kind === "wrong";
        if (kind !== "wrong") {
            suggestionContext = null;
            suggestionSaved = false;
        }
        els.feedback.classList.toggle("feedback-clickable", clickable);
        if (clickable) {
            els.feedback.tabIndex = 0;
            els.feedback.setAttribute("role", "button");
            els.feedback.setAttribute(
                "aria-label", "Add or remove a suggestion for this wrong answer"
            );
            els.feedback.title = suggestionSaved
                ? "Suggestion saved. Click again to remove it."
                : "Click to add or remove a suggestion for this wrong answer.";
        } else {
            els.feedback.tabIndex = -1;
            els.feedback.removeAttribute("role");
            els.feedback.removeAttribute("title");
            els.feedback.removeAttribute("aria-label");
        }
        els.feedback.textContent = "";
        if (detail) {
            const label = document.createElement("span");
            label.className = "feedback-label";
            label.textContent = message;
            const answer = document.createElement("span");
            answer.className = "feedback-answer";
            answer.textContent = ` ${detail}`;
            els.feedback.append(label, answer);
        } else {
            els.feedback.textContent = message || "\u00a0";
        }
    }

    function renderWrongFeedback(detail) {
        setFeedback("wrong", "Wrong:", detail);
    }

    function markSuggestionSaved(saved) {
        suggestionSaved = Boolean(saved);
        els.feedback.classList.toggle("feedback-saved", suggestionSaved);
        if (feedbackKind === "wrong") {
            els.feedback.title = suggestionSaved
                ? "Suggestion saved. Click again to remove it."
                : "Click to add or remove a suggestion for this wrong answer.";
        }
    }

    function rememberSuggestion(result, typed) {
        const card = result.card || currentCard;
        if (!card) return;
        const typedAnswers = (Array.isArray(typed) ? typed : [typed])
            .map((value) => safeText(value).trim())
            .filter(Boolean);
        const acceptedAnswers = Array.isArray(result.correct_answers)
            ? result.correct_answers.map((value) => safeText(value))
            : [];
        const typoAnswers = Array.isArray(result.typo_answers)
            ? result.typo_answers
                .map((value) => safeText(value).trim())
                .filter(Boolean)
            : [];
        const details = {
            displayAnswer: result.display_answer || "",
            requireAll: Boolean(result.require_all ?? requireAllActive),
            boxResults: Array.isArray(result.box_results)
                ? result.box_results.map((box) => ({
                    text: safeText(box.text),
                    right: Boolean(box.right),
                }))
                : null,
        };
        if (typoAnswers.length) details.typoAnswers = typoAnswers;
        suggestionContext = {
            mode: result.mode || mode,
            wordId: card.id,
            prompt: card.prompt || "",
            typedAnswers,
            acceptedAnswers,
            details,
        };
        suggestionSaved = false;
        els.feedback.classList.remove("feedback-saved");
    }

    async function toggleCurrentSuggestion() {
        if (feedbackKind !== "wrong" || !suggestionContext) return;
        if (!isSignedIn()) {
            showToast(
                "Sign in with the Sync button to save a suggestion.", true
            );
            return;
        }
        if (suggestionBusy) return;
        const context = suggestionContext;
        suggestionBusy = true;
        try {
            const result = await toggleSuggestion(context);
            if (suggestionContext === context) {
                markSuggestionSaved(!result.removed);
            }
            showToast(
                result.removed
                    ? "Suggestion removed."
                    : "Suggestion saved. Click the wrong answer again to remove it."
            );
        } catch (error) {
            showToast(error.message || String(error), true);
        } finally {
            suggestionBusy = false;
        }
    }

    // VTP6-style line: red "Wrong:" followed by the entries in box order,
    // green where the box matched a definition and red where it did not.
    function renderBoxFeedback(result) {
        setFeedback("wrong", "Wrong:");
        const boxes = Array.isArray(result.box_results) ? result.box_results : [];
        const wrap = document.createElement("span");
        wrap.className = "feedback-boxes";
        boxes.forEach((box, index) => {
            if (index > 0) wrap.append(document.createTextNode(", "));
            const chip = document.createElement("span");
            chip.className = `feedback-box ${box.right ? "right" : "wrong"}`;
            chip.textContent = safeText(box.text);
            wrap.append(chip);
        });
        els.feedback.append(document.createTextNode(" "), wrap);
    }

    function answerBoxes() {
        return Array.from(els.boxes.querySelectorAll(".answer-box"));
    }

    function hasAnswerBoxes() {
        return Boolean(currentCard && currentCard.box_count);
    }

    function setAnswerEnabled(enabled) {
        if (hasAnswerBoxes()) {
            els.input.disabled = true;
            for (const box of answerBoxes()) box.disabled = !enabled;
            const submit = els.boxes.querySelector(".answer-submit");
            if (submit) submit.disabled = !enabled;
            return;
        }
        els.input.disabled = !enabled;
    }

    function focusAnswer() {
        if (hasAnswerBoxes()) {
            const first = answerBoxes()[0];
            if (first) {
                first.focus();
                return;
            }
        }
        els.input.focus();
    }

    function activeAnswerInput() {
        if (!hasAnswerBoxes()) return els.input;
        const boxes = answerBoxes();
        const index = Math.min(Math.max(0, activeBoxIndex), boxes.length - 1);
        return boxes[index] || null;
    }

    // One input per definition.  The order is free; the trainer matches each
    // box against a different definition when the answer is submitted.
    function renderAnswerBoxes(card) {
        const count = Math.max(0, Number(card && card.box_count) || 0);
        activeBoxIndex = 0;
        if (!count) {
            els.boxes.hidden = true;
            els.boxes.replaceChildren();
            els.input.hidden = false;
            return;
        }
        els.input.hidden = true;
        els.input.disabled = true;
        els.input.value = "";
        els.boxes.hidden = false;
        const inputs = Array.from({ length: count }, (_, index) => {
            const box = document.createElement("input");
            box.type = "text";
            box.className = "answer-box";
            box.autocomplete = "off";
            box.autocorrect = "off";
            box.autocapitalize = "off";
            box.spellcheck = false;
            box.placeholder = "Definition";
            box.setAttribute(
                "aria-label",
                count === 1
                    ? "Definition"
                    : `Definition ${index + 1} of ${count}`,
            );
            return box;
        });
        // Touch layouts get a small submit button over the right edge of the
        // last definition box; a physical keyboard can keep using Enter.
        const submit = document.createElement("button");
        submit.type = "button";
        submit.className = "answer-submit";
        submit.textContent = "\u21b5";
        submit.title = "Submit answers";
        submit.setAttribute("aria-label", "Submit answers");
        els.boxes.replaceChildren(...inputs, submit);
    }

    function clearInputState() {
        if (hasAnswerBoxes()) {
            els.input.disabled = true;
            els.input.value = "";
            for (const box of answerBoxes()) {
                box.disabled = false;
                box.value = "";
            }
            return;
        }
        els.input.disabled = false;
        els.input.value = "";
    }

    function modeInfo(id = mode) {
        return MODES[id] || MODES.de_en;
    }

    function defaultPlaceholder() {
        if (
            mode === "de_multi"
            && currentCard
            && currentCard.answer_language
        ) {
            return `Type the ${currentCard.answer_language} answer...`;
        }
        return modeInfo().placeholder;
    }

    // The accent row follows the language being typed, so French never shows
    // German umlauts and Latin has no row at all.
    function renderAccents(accents) {
        const list = Array.isArray(accents) ? accents : [];
        els.accents.hidden = !list.length;
        els.accentsLabel.hidden = !list.length;
        els.accents.replaceChildren(...list.map((char) => {
            const button = document.createElement("span");
            button.className = "accent-button";
            button.dataset.char = char;
            button.setAttribute("role", "button");
            button.tabIndex = 0;
            button.textContent = char;
            return button;
        }));
    }

    function renderModeMenu() {
        els.modeMenu.replaceChildren(...MODE_ORDER.map((id) => {
            const info = MODES[id];
            const button = document.createElement("button");
            button.type = "button";
            button.className = "mode-option";
            button.dataset.mode = id;
            button.setAttribute("role", "menuitemradio");
            button.setAttribute("aria-checked", String(id === mode));
            const label = document.createElement("span");
            label.className = "mode-option-label";
            label.textContent = info.label;
            const name = document.createElement("span");
            name.className = "mode-option-name";
            name.textContent = info.name;
            button.append(label, name);
            return button;
        }));
    }

    // Only the mixed German direction needs to say which language is being
    // tested; the single-direction modes already say it in their menu label.
    function renderAnswerLanguage(card) {
        const language = mode === "de_multi" && card
            ? safeText(card.answer_language) : "";
        if (!language) {
            els.answerLanguage.hidden = true;
            els.answerLanguage.textContent = "";
            return;
        }
        els.answerLanguage.textContent = `Answer in ${language}`;
        els.answerLanguage.hidden = false;
    }

    function setModeMenu(open) {
        els.modeMenu.hidden = !open;
        els.modeSwitch.setAttribute("aria-expanded", String(Boolean(open)));
        if (!open) return;
        const active = els.modeMenu.querySelector('[aria-checked="true"]');
        const first = active || els.modeMenu.firstElementChild;
        if (first) first.focus();
    }

    function themeFromHash() {
        const match = /^#theme-(classic|midnight|paper|forest)$/.exec(
            window.location.hash
        );
        return match ? match[1] : "classic";
    }

    function applyTheme(theme = themeFromHash()) {
        if (!THEMES.includes(theme)) theme = "classic";
        document.documentElement.dataset.theme = theme;
    }

    function setThemeMenu(open) {
        els.themeMenu.hidden = !open;
        els.themeButton.setAttribute("aria-expanded", String(Boolean(open)));
        if (!open) return;
        const current = document.documentElement.dataset.theme || "classic";
        const active = $(`theme-${current}`)
            || els.themeMenu.firstElementChild;
        if (active) active.focus();
    }

    function applyMode(nextMode) {
        const previousMode = mode;
        mode = MODES[nextMode] ? nextMode : "de_en";
        const info = MODES[mode];
        els.modeSwitch.textContent = info.label;
        els.modeSwitch.title = `Practice direction: ${info.name}`;
        els.modeSwitch.setAttribute(
            "aria-label",
            `Practice direction: ${info.name}. Choose another.`
        );
        els.input.placeholder = info.placeholder;
        els.input.setAttribute("aria-label", info.promptAria);
        els.dataHint.textContent =
            `Progress and timing for ${info.label} are stored in this browser `
            + "(IndexedDB). Back up downloads a copy, import restores one here, "
            + "and reset archives the old log first.";
        document.body.dataset.mode = mode;
        soundState.enabled = loadSoundEnabled(mode);
        syncSoundSettings();
        if (previousMode !== mode) {
            stopCardAudio();
            soundState.url = null;
            soundState.key = null;
            els.soundButton.hidden = true;
        }
        if (mode !== "de_multi") renderAnswerLanguage(null);
        els.requireAllRow.hidden = !info.definitions;
        renderAccents(info.accents);
        renderModeMenu();
    }

    function renderProgress(progress) {
        if (!progress) return;
        const total = Number(progress.total || 0);
        const wrong = Number(progress.wrong || 0);
        const right = Number(
            progress.right ?? Math.max(0, total - wrong)
        );
        const percent = total ? Number(progress.percent || 0) : 0;
        const accuracy = percent.toFixed(1);
        els.progressText.textContent = `${right}/${total} (${accuracy}%)`;
        els.progressText.title = total
            ? `${right}/${total} correct all-time; ${wrong} wrong answer`
                + `${wrong === 1 ? "" : "s"} (${accuracy}% right).`
            : "No answers yet.";
        // The bar is the dark cover over VTP6's red-to-green track.
        const covered = 100 - Math.max(0, Math.min(100, percent));
        els.progressBar.style.width = `${covered}%`;
    }

    function renderStats(stats) {
        if (!stats) return;
        els.statsNew.textContent = safeText(stats.new);
        els.statsFirstTry.textContent = safeText(stats.first_try);
        els.statsLearning.textContent = safeText(stats.learning);
        els.statsDue.textContent = safeText(stats.due);
        els.statsStrong.textContent = safeText(stats.strong ?? stats.learnt);
        els.statsStale.textContent = safeText(stats.stale);
        els.statsToday.textContent =
            `✓ ${safeText(stats.today_right)} / ✗ ${safeText(stats.today_wrong)}`;
    }

    function cancelCardTiming() {
        if (cardTimerFrame !== null) {
            window.cancelAnimationFrame(cardTimerFrame);
            cardTimerFrame = null;
        }
        clearTimeout(cardFocusTimer);
        cardFocusTimer = null;
        cardShownAt = 0;
        firstEnterAt = null;
        cardHidden = false;
    }

    function beginCardTiming() {
        cancelCardTiming();
        // Start after the card has rendered and the input has focus.
        cardTimerFrame = window.requestAnimationFrame(() => {
            cardTimerFrame = window.requestAnimationFrame(() => {
                cardTimerFrame = null;
                cardShownAt = window.performance.now();
            });
        });
    }

    function markCardHidden() {
        if (currentCard && cardShownAt) cardHidden = true;
    }

    function latencyFlags() {
        return cardHidden ? FLAG_HIDDEN : 0;
    }

    function cardOutThen(callback) {
        els.question.classList.add("card-out");
        setTimeout(() => {
            els.question.classList.remove("card-out");
            callback();
        }, 100);
    }

    function hideStreakProgress() {
        els.streakWrap.classList.remove("is-visible");
        els.streakWrap.setAttribute("aria-hidden", "true");
        els.streakBar.style.width = "0%";
    }

    function renderCardMeta(card) {
        els.question.classList.toggle("is-new", Boolean(card && card.is_new));
        els.question.classList.toggle(
            "is-first-try-return",
            Boolean(card && card.is_first_try_return)
        );
        els.question.classList.toggle("is-strong", Boolean(card && card.is_strong));
        const streak = card && card.strong_streak;
        if (!streak) {
            hideStreakProgress();
            return;
        }
        const current = Math.max(0, Number(streak.current) || 0);
        const required = Math.max(1, Number(streak.required) || 1);
        const shown = Math.min(current, required);
        if (!els.streakWrap.classList.contains("is-visible")) {
            els.streakBar.style.width = "0%";
            void els.streakBar.offsetWidth;
        }
        els.streakBar.style.width = `${(shown / required) * 100}%`;
        els.streakText.textContent = `${shown} / ${required}`;
        els.streakTrack.setAttribute("aria-valuemax", String(required));
        els.streakTrack.setAttribute("aria-valuenow", String(shown));
        els.streakTrack.setAttribute("aria-valuetext", `${shown} of ${required}`);
        els.streakWrap.classList.add("is-visible");
        els.streakWrap.removeAttribute("aria-hidden");
    }

    function resetHint() {
        els.hintWrap.hidden = true;
        els.hintButton.hidden = false;
        els.input.placeholder = defaultPlaceholder();
        for (const box of answerBoxes()) box.placeholder = "Definition";
    }

    function renderHint(card) {
        resetHint();
        if (!card || !card.hint) return;
        els.hintWrap.hidden = false;
    }

    function revealHint() {
        if (!currentCard || !currentCard.hint) return;
        const first = safeText(currentCard.hint.first);
        const last = safeText(currentCard.hint.last);
        if (!first || !last) return;
        els.hintButton.hidden = true;
        const target = activeAnswerInput();
        if (!target) return;
        target.value = "";
        target.placeholder = `${first} ... ${last}`;
        target.focus();
    }

    // scrollWidth is never smaller than the element's own box, so measure the
    // text itself; otherwise every prompt looks like it overflows.
    function questionContentWidth(node) {
        const range = document.createRange();
        range.selectNodeContents(node);
        return range.getBoundingClientRect().width;
    }

    // Long prompts shrink just enough to stay on one line.
    function fitQuestionText() {
        const node = els.question;
        const previousWhiteSpace = node.style.whiteSpace;
        node.style.fontSize = "";
        node.style.whiteSpace = "nowrap";
        try {
            const baseSize = parseFloat(window.getComputedStyle(node).fontSize);
            const available = node.clientWidth - 2;
            if (!Number.isFinite(baseSize) || available <= 0) return;
            const naturalWidth = questionContentWidth(node);
            if (naturalWidth <= available) return;

            let fitted = Math.max(
                QUESTION_MIN_FONT_SIZE,
                (baseSize * available) / naturalWidth
            );
            node.style.fontSize = `${fitted}px`;
            while (
                questionContentWidth(node) > available &&
                fitted > QUESTION_MIN_FONT_SIZE
            ) {
                fitted = Math.max(QUESTION_MIN_FONT_SIZE, fitted - 0.5);
                node.style.fontSize = `${fitted}px`;
            }
        } finally {
            node.style.whiteSpace = previousWhiteSpace;
        }
    }

    function scheduleQuestionFit() {
        if (questionFitFrame !== null) return;
        questionFitFrame = window.requestAnimationFrame(() => {
            questionFitFrame = null;
            fitQuestionText();
        });
    }

    // -- optional card audio -------------------------------------------------
    function renderVolume() {
        const percent = Math.round(soundState.volume * 100);
        els.volume.value = String(percent);
        els.volumeValue.textContent = `${percent}%`;
        els.volume.setAttribute("aria-valuetext", `${percent}%`);
    }

    function syncSoundSettings(force = false) {
        const index = soundState.indexes[mode];
        const available = Boolean(index && index.available);
        els.soundRow.hidden = !available;
        els.sound.disabled = !available;
        els.volumeRow.hidden = !available;
        els.volume.disabled = !available;
        if (available) renderVolume();
        if (!available) {
            if (force || els.settingsPanel.hidden) els.sound.checked = false;
            return;
        }
        if (force || els.settingsPanel.hidden) {
            els.sound.checked = loadSoundEnabled(mode);
        }
    }

    function ensureAudioGraph(audio) {
        if (soundState.gain) return true;
        const Context = window.AudioContext || window.webkitAudioContext;
        if (!Context) return false;
        try {
            if (!soundState.context) soundState.context = new Context();
            const context = soundState.context;
            if (context.state === "suspended") {
                const resumed = context.resume();
                if (resumed && typeof resumed.catch === "function") {
                    resumed.catch(() => {});
                }
            }
            const source = context.createMediaElementSource(audio);
            const gain = context.createGain();
            gain.gain.value = soundState.volume;
            source.connect(gain);
            gain.connect(context.destination);
            soundState.source = source;
            soundState.gain = gain;
            return true;
        } catch {
            return false;
        }
    }

    function applyAudioVolume() {
        const audio = soundState.audio;
        if (!audio) return;
        if (soundState.volume > 1 && !soundState.gain) {
            ensureAudioGraph(audio);
        }
        if (soundState.gain) {
            audio.volume = 1;
            soundState.gain.gain.value = soundState.volume;
            return;
        }
        audio.volume = Math.min(1, Math.max(0, soundState.volume));
    }

    function stopCardAudio() {
        if (soundState.audio) soundState.audio.pause();
        if (soundState.source) {
            try { soundState.source.disconnect(); } catch (error) { /* ignore */ }
        }
        if (soundState.gain) {
            try { soundState.gain.disconnect(); } catch (error) { /* ignore */ }
        }
        soundState.source = null;
        soundState.gain = null;
        soundState.audio = null;
    }

    function markCardSoundMissing(key) {
        if (!key) return;
        soundState.missing.add(key);
        if (key !== soundState.key) return;
        els.soundButton.hidden = true;
        soundState.url = null;
    }

    function playCardSound() {
        const url = soundState.url;
        if (!url) return;
        stopCardAudio();
        const key = soundState.key;
        const audio = new Audio(url);
        soundState.audio = audio;
        applyAudioVolume();
        audio.addEventListener("error", () => {
            if (soundState.audio === audio) markCardSoundMissing(key);
        });
        const failed = (error) => {
            // Autoplay blocking is expected before the first interaction.
            // Keep the button visible so the user can start it by hand.
            if (error && error.name === "NotAllowedError") return;
            if (soundState.audio === audio) markCardSoundMissing(key);
        };
        try {
            const played = audio.play();
            if (played && typeof played.catch === "function") {
                played.catch(failed);
            }
        } catch (error) {
            failed(error);
        }
    }

    function prepareCardSound(card) {
        stopCardAudio();
        soundState.url = null;
        soundState.key = null;
        els.soundButton.hidden = true;
        if (!card || !soundState.enabled) return;
        const info = modeInfo();
        const soundId = cardSoundId(card, info);
        if (soundId === null) return;
        if (!hasSound(soundState.indexes[mode], soundId)) return;
        const key = `${mode}:${soundId}`;
        if (soundState.missing.has(key)) return;
        const url = soundUrl(info.sounds, soundId);
        if (!url) return;
        soundState.url = url;
        soundState.key = key;
        els.soundButton.hidden = false;
        playCardSound();
    }

    function showCard(card) {
        cancelAdvance();
        cancelCardTiming();
        pendingNext = undefined;
        currentCard = card || null;
        renderAnswerLanguage(card);
        renderAnswerBoxes(card);
        if (!card) {
            els.question.textContent = "No words available.";
            fitQuestionText();
            els.question.classList.remove("is-new");
            els.question.classList.remove("is-first-try-return");
            els.question.classList.remove("is-strong");
            hideStreakProgress();
            resetHint();
            setAnswerEnabled(false);
            setFeedback("error", "Could not find a card to practise.");
            prepareCardSound(null);
            return;
        }
        els.question.textContent = card.prompt || card.de || "";
        fitQuestionText();
        renderCardMeta(card);
        renderHint(card);
        els.question.classList.remove("card-out");
        // Restart the entrance animation.
        els.question.style.animation = "none";
        void els.question.offsetWidth;
        els.question.style.animation = "";
        if (feedbackKind === "typo" || feedbackKind === "error") {
            setFeedback(null, "");
        }
        clearInputState();
        els.skip.disabled = false;
        cardFocusTimer = window.setTimeout(() => {
            cardFocusTimer = null;
            focusAnswer();
            beginCardTiming();
        }, 30);
        prepareCardSound(card);
    }

    function renderResult(payload) {
        if (payload.mode) applyMode(payload.mode);
        if (payload.require_all !== undefined) {
            requireAllActive = Boolean(payload.require_all);
        }
        renderStats(payload.stats);
        renderProgress(payload.progress);
    }

    function cancelAdvance() {
        if (advanceTimer !== null) {
            clearTimeout(advanceTimer);
            advanceTimer = null;
        }
    }

    function scheduleAdvance() {
        cancelAdvance();
        advanceTimer = window.setTimeout(() => {
            advanceTimer = null;
            advance();
        }, 150);
    }

    async function advance() {
        cancelAdvance();
        const next = pendingNext;
        pendingNext = undefined;
        els.input.disabled = true;
        if (!next) {
            try {
                const result = await bridgeCall("start");
                if (!result || result.ok === false) {
                    throw new Error(
                        (result && result.error) || "Could not load another card."
                    );
                }
                renderResult(result);
                showCard(result.card);
            } catch (error) {
                setFeedback("error", error.message || String(error));
                showToast(error.message || String(error), true);
            }
            return;
        }
        cardOutThen(() => showCard(next));
    }

    async function submitAnswer() {
        if (busy || advanceTimer !== null) return;
        if (!currentCard) return;
        const multiCard = hasAnswerBoxes();
        let typed;
        if (multiCard) {
            const boxes = answerBoxes();
            const values = boxes.map((box) => box.value.trim());
            const empty = values.findIndex((value) => !value);
            if (empty !== -1) {
                boxes[empty].focus();
                setFeedback("typo", "Fill every definition box first.");
                return;
            }
            typed = values;
        } else {
            typed = els.input.value.trim();
            if (!typed) {
                els.input.focus();
                return;
            }
        }
        const now = window.performance.now();
        if (cardShownAt && firstEnterAt === null) firstEnterAt = now;
        const latFirst = cardShownAt && firstEnterAt !== null
            ? Math.max(0, firstEnterAt - cardShownAt) : null;
        const latTotal = cardShownAt ? Math.max(0, now - cardShownAt) : null;
        busy = true;
        setAnswerEnabled(false);
        try {
            const result = await bridgeCall(
                "submit",
                currentCard.id,
                typed,
                latFirst,
                latTotal,
                latencyFlags(),
            );
            if (!result || result.ok === false) {
                throw new Error((result && result.error) || "Could not save the answer.");
            }
            renderResult(result);
            if (result.outcome === "typo") {
                busy = false;
                setAnswerEnabled(true);
                setFeedback("typo", "Typo?", "Try again.");
                els.input.focus();
                els.input.setSelectionRange(
                    els.input.value.length, els.input.value.length
                );
                return;
            }
            if (result.outcome === "wrong") {
                rememberSuggestion(result, typed);
            } else {
                suggestionContext = null;
                suggestionSaved = false;
            }
            busy = false;
            pendingNext = result.next_card;
            scheduleProgressSync();
            if (multiCard) {
                for (const box of answerBoxes()) box.value = "";
            } else {
                els.input.value = "";
            }
            setAnswerEnabled(false);
            if (result.outcome === "right") {
                // Show the definition after a first-try correct answer only
                // when there is another definition to learn.  A one-definition
                // card has nothing extra to reveal.
                const firstTry = Boolean(currentCard && currentCard.is_new);
                const extraDefinitions = firstTry
                    && Array.isArray(result.correct_answers)
                    && result.correct_answers.length > 1;
                setFeedback(
                    "correct",
                    "Correct!",
                    extraDefinitions ? result.display_answer || "" : ""
                );
            } else if (Array.isArray(result.box_results)) {
                renderBoxFeedback(result);
            } else {
                const answer = result.display_answer ||
                    (result.correct_answers || []).join(", ") || "";
                renderWrongFeedback(answer);
            }
            scheduleAdvance();
        } catch (error) {
            busy = false;
            setAnswerEnabled(true);
            focusAnswer();
            setFeedback("error", error.message || String(error));
            showToast(error.message || String(error), true);
        }
    }

    async function selectMode(target) {
        setModeMenu(false);
        if (!api || busy || !MODES[target] || target === mode) return;
        closeSettings();
        cancelAdvance();
        pendingNext = undefined;
        busy = true;
        els.modeSwitch.disabled = true;
        setAnswerEnabled(false);
        try {
            const result = await bridgeCall("set_mode", target);
            if (!result || result.ok === false) {
                throw new Error((result && result.error) || "Could not switch direction.");
            }
            applyMode(result.mode);
            rememberMode(result.mode);
            setFeedback(null, "");
            renderResult(result);
            showCard(result.card);
            if (isSignedIn()) {
                setTimeout(() => syncActive({ silent: true }), 400);
            }
        } catch (error) {
            setAnswerEnabled(true);
            focusAnswer();
            setFeedback("error", error.message || String(error));
            showToast(error.message || String(error), true);
        } finally {
            busy = false;
            els.modeSwitch.disabled = false;
        }
    }

    async function skipCard() {
        if (busy || advanceTimer !== null || !currentCard) return;
        const latMs = cardShownAt
            ? Math.max(0, window.performance.now() - cardShownAt) : null;
        busy = true;
        els.skip.disabled = true;
        try {
            const result = await bridgeCall(
                "skip", currentCard.id, latMs, latencyFlags()
            );
            if (!result || result.ok === false) {
                throw new Error((result && result.error) || "Could not skip.");
            }
            renderResult(result);
            cardOutThen(() => showCard(result.card));
        } catch (error) {
            showToast(error.message || String(error), true);
        } finally {
            busy = false;
            els.skip.disabled = false;
        }
    }

    function insertText(text) {
        const input = activeAnswerInput();
        if (!input || input.disabled) return;
        const start = input.selectionStart ?? input.value.length;
        const end = input.selectionEnd ?? input.value.length;
        input.setRangeText(text, start, end, "end");
        input.focus();
        input.dispatchEvent(new Event("input", { bubbles: true }));
    }

    // The speaker and the accent row act on the answer box, so a pointer press
    // on them must not take the caret away: without this the browser focuses
    // the button and the next keystroke is lost.
    function keepAnswerFocus(event) {
        event.preventDefault();
    }

    function restoreAnswerFocus() {
        const target = activeAnswerInput();
        if (target && !target.disabled) target.focus();
    }

    let settingsHelp = null;

    function settingsHelpNode() {
        if (settingsHelp) return settingsHelp;
        settingsHelp = document.createElement("div");
        settingsHelp.className = "settings-help";
        settingsHelp.setAttribute("role", "tooltip");
        settingsHelp.hidden = true;
        document.body.append(settingsHelp);
        return settingsHelp;
    }

    function hideSettingsHelp() {
        if (settingsHelp) settingsHelp.hidden = true;
    }

    function showSettingsHelp(target) {
        if (els.settingsPanel.hidden) return;
        const text = target.dataset.help;
        if (!text) return;
        const tip = settingsHelpNode();
        tip.textContent = text;
        tip.hidden = false;
        const rect = target.getBoundingClientRect();
        const tipRect = tip.getBoundingClientRect();
        const margin = 8;
        const left = Math.min(
            Math.max(margin, rect.left),
            window.innerWidth - tipRect.width - margin
        );
        let top = rect.bottom + 8;
        if (top + tipRect.height > window.innerHeight - margin) {
            top = rect.top - tipRect.height - 8;
        }
        tip.style.left = `${Math.round(left)}px`;
        tip.style.top = `${Math.round(Math.max(margin, top))}px`;
    }

    function showSettingsView(view = "main") {
        const advanced = view === "advanced";
        if (advanced) {
            els.settingsQuickAdvanced.append(els.settingsQuick);
        } else {
            els.settingsMain.insertBefore(
                els.settingsQuick,
                els.settingsMoreActions
            );
        }
        els.settingsMain.hidden = advanced;
        els.settingsAdvanced.hidden = !advanced;
        hideSettingsHelp();
    }

    function focusFirstSettingsField(container) {
        const first = container.querySelector("[data-config-key]");
        if (first) first.focus();
    }

    function openSettings() {
        setModeMenu(false);
        setThemeMenu(false);
        els.settingsPanel.hidden = false;
        showSettingsView("main");
        // The card payload already carries the current value, so the box
        // never flashes yesterday's state while get_config is in flight.
        els.requireAll.checked = requireAllActive;
        syncSoundSettings(true);
        bridgeCall("get_config").then((result) => {
            if (!result || result.ok === false) return;
            fillConfigInputs(result.config);
            if (result.require_all !== undefined) {
                requireAllActive = Boolean(result.require_all);
                els.requireAll.checked = requireAllActive;
            }
            focusFirstSettingsField(els.settingsQuick);
        }).catch((error) => showToast(error.message, true));
    }

    function closeSettings() {
        hideSettingsHelp();
        showSettingsView("main");
        els.settingsPanel.hidden = true;
        resetArmed = false;
        clearTimeout(resetTimer);
        els.reset.textContent = "Reset progress";
        els.reset.classList.add("danger");
    }

    function closeDebug() {
        els.debugPanel.hidden = true;
    }

    function updateSyncButton() {
        const signedIn = isSignedIn();
        els.syncButton.textContent = signedIn
            ? `Sync: On${syncPending ? " •" : ""}`
            : "Sync: Off";
        els.syncButton.title = !signedIn
            ? "Sign in to sync across devices"
            : syncPending
                ? "Another device has newer answers. Open Sync and press Sync now."
                : "Sync is on for this browser";
    }

    function renderSyncPanel() {
        const signedIn = isSignedIn();
        const name = getSyncName();
        els.syncSignedOut.hidden = signedIn;
        els.syncSignedIn.hidden = !signedIn;
        els.syncError.hidden = true;
        els.syncError.textContent = "";
        if (signedIn) {
            els.syncAccount.textContent = name
                ? `Signed in as ${name}.`
                : "Sync is on for this browser.";
            const last = getLastSync();
            els.syncStatus.textContent = last
                ? `Last synced ${last.toLocaleString()}.`
                : "Progress syncs automatically after answers.";
            els.syncName.value = name;
            if (syncErrorText) {
                els.syncError.hidden = false;
                els.syncError.textContent = syncErrorText;
            }
        } else {
            els.syncName.value = "";
            els.syncStatus.textContent = "";
        }
    }

    function openSyncPanel() {
        closeSettings();
        closeDebug();
        setModeMenu(false);
        setThemeMenu(false);
        renderSyncPanel();
        els.syncPanel.hidden = false;
        setTimeout(() => {
            if (isSignedIn()) els.syncNow.focus();
            else els.syncName.focus();
        }, 0);
    }

    function closeSyncPanel() {
        els.syncPanel.hidden = true;
    }

    function setSyncBusy(value) {
        els.syncSignin.disabled = value;
        els.syncNow.disabled = value;
        els.syncSignout.disabled = value;
    }

    async function syncActive({ silent = false } = {}) {
        if (!isSignedIn() || syncing) return null;
        syncing = true;
        try {
            const snapshot = await bridgeCall("sync_snapshot");
            if (!snapshot || snapshot.ok === false) {
                throw new Error(
                    (snapshot && snapshot.error)
                    || "Could not read the local progress."
                );
            }
            const result = await syncMode(snapshot);
            if (!result || result.ok === false) {
                throw new Error(
                    (result && result.error) || "Sync failed."
                );
            }
            if (result.needsPull) {
                syncPending = true;
                updateSyncButton();
                return result;
            }
            if (result.changed) {
                cancelAdvance();
                pendingNext = undefined;
                const payload = await bridgeCall(
                    "apply_synced_progress",
                    result.progress,
                    result.settings,
                    result.sidecar,
                );
                if (!payload || payload.ok === false) {
                    throw new Error(
                        (payload && payload.error)
                        || "Could not apply the synced progress."
                    );
                }
                renderResult(payload);
                setFeedback(null, "");
                showCard(payload.card);
            }
            syncPending = false;
            syncErrorText = "";
            updateSyncButton();
            const last = getLastSync();
            if (!silent) {
                els.syncStatus.textContent = last
                    ? `Last synced ${last.toLocaleString()}.`
                    : "Synced.";
                showToast("Progress synced.");
            }
            return result;
        } catch (error) {
            const message = error.message || String(error);
            syncErrorText = message;
            if (!silent) {
                els.syncError.hidden = false;
                els.syncError.textContent = message;
                showToast(message, true);
            }
            updateSyncButton();
            return { ok: false, error: message };
        } finally {
            syncing = false;
        }
    }

    function scheduleProgressSync() {
        if (!isSignedIn()) return;
        clearTimeout(syncTimer);
        syncTimer = setTimeout(async () => {
            if (syncing || !isSignedIn()) return;
            try {
                const snapshot = await bridgeCall("sync_snapshot");
                if (!snapshot || snapshot.ok === false) return;
                const result = await pushProgress(snapshot);
                syncPending = Boolean(result.needsPull);
                if (!syncPending) syncErrorText = "";
                updateSyncButton();
            } catch (error) {
                syncErrorText = error.message || String(error);
                updateSyncButton();
            }
        }, 1200);
    }

    async function pushSettingsNow() {
        if (!isSignedIn()) return;
        try {
            const snapshot = await bridgeCall("sync_snapshot");
            if (!snapshot || snapshot.ok === false) return;
            await pushSettings(snapshot);
            syncErrorText = "";
            updateSyncButton();
        } catch (error) {
            syncErrorText = error.message || String(error);
            showToast(`Settings saved locally; sync failed: ${syncErrorText}`, true);
            updateSyncButton();
        }
    }

    async function forcePushCurrent(label = "Progress") {
        if (!isSignedIn()) return;
        try {
            const snapshot = await bridgeCall("sync_snapshot");
            if (!snapshot || snapshot.ok === false) return;
            await forcePush(snapshot);
            syncPending = false;
            syncErrorText = "";
            updateSyncButton();
            showToast(`${label} synced to your account.`);
        } catch (error) {
            syncErrorText = error.message || String(error);
            showToast(
                `${label} changed locally; sync failed: ${syncErrorText}`,
                true,
            );
            updateSyncButton();
        }
    }

    async function doSignIn() {
        const name = els.syncName.value.trim();
        if (!name) {
            els.syncError.hidden = false;
            els.syncError.textContent = "Enter a sync name first.";
            els.syncName.focus();
            return;
        }
        els.syncError.hidden = true;
        setSyncBusy(true);
        try {
            await signIn(name);
            syncErrorText = "";
            updateSyncButton();
            renderSyncPanel();
            const result = await syncActive();
            if (!result || result.ok === false) return;
            closeSyncPanel();
            showToast("Sync is on.");
        } catch (error) {
            syncErrorText = error.message || String(error);
            els.syncError.hidden = false;
            els.syncError.textContent = syncErrorText;
            showToast(syncErrorText, true);
        } finally {
            setSyncBusy(false);
        }
    }

    async function doSyncNow() {
        els.syncError.hidden = true;
        setSyncBusy(true);
        const result = await syncActive();
        setSyncBusy(false);
        if (!result || result.ok === false) return;
        renderSyncPanel();
    }

    function doSignOut() {
        clearTimeout(syncTimer);
        signOut();
        syncPending = false;
        syncErrorText = "";
        updateSyncButton();
        renderSyncPanel();
        showToast("Signed out. Progress stays on this device.");
    }

    function renderDebugList(result) {
        const cards = Array.isArray(result.cards) ? result.cards : [];
        const direction = modeInfo(result.mode).label;
        els.debugSummary.textContent =
            `Showing ${cards.length} of ${result.total} cards in the ${direction} order.`;
        els.debugList.replaceChildren();
        if (!cards.length) {
            els.debugSummary.textContent = "No cards in the current order.";
            return;
        }
        const fragment = document.createDocumentFragment();
        for (const card of cards) {
            const item = document.createElement("li");
            const position = document.createElement("span");
            position.className = "debug-position";
            position.textContent = `${card.position}.`;
            const prompt = document.createElement("span");
            prompt.className = "debug-prompt";
            prompt.textContent = safeText(card.prompt);
            const id = document.createElement("span");
            id.className = "debug-id";
            id.textContent = `#${safeText(card.id)}`;
            item.append(position, prompt, id);
            fragment.append(item);
        }
        els.debugList.append(fragment);
    }

    async function openDebug() {
        closeSettings();
        els.debugPanel.hidden = false;
        els.debugList.replaceChildren();
        els.debugSummary.textContent = "Loading...";
        try {
            const result = await bridgeCall("debug_order");
            if (!result || result.ok === false) {
                throw new Error((result && result.error) || "Could not load the order.");
            }
            renderDebugList(result);
        } catch (error) {
            els.debugSummary.textContent = error.message || String(error);
            showToast(error.message || String(error), true);
        }
    }

    async function saveSettings() {
        const values = {};
        for (const input of configInputs()) {
            const raw = input.value.trim();
            if (raw === "") continue;
            const key = input.dataset.configKey;
            values[key] = key === "seed" ? raw : Number(raw);
        }
        if (modeInfo().definitions) {
            values.require_all = els.requireAll.checked ? 1 : 0;
        }
        try {
            const result = await bridgeCall("set_config", values);
            if (!result || result.ok === false) {
                throw new Error((result && result.error) || "Could not save settings.");
            }
            if (soundState.indexes[mode] && soundState.indexes[mode].available) {
                saveSoundEnabled(mode, els.sound.checked);
                soundState.enabled = els.sound.checked;
                if (!soundState.enabled) stopCardAudio();
            }
            closeSettings();
            showToast("Settings saved.");
            // The next start() may return a different card, so do not leave
            // the previous card's wrong-answer line clickable for a suggestion.
            setFeedback(null, "");
            const started = await bridgeCall("start");
            if (started && started.ok !== false) {
                renderResult(started);
                showCard(started.card);
            }
            pushSettingsNow();
        } catch (error) {
            showToast(error.message || String(error), true);
        }
    }

    async function backupProgress() {
        try {
            const result = await bridgeCall("backup");
            if (!result || result.ok === false) {
                throw new Error((result && result.error) || "Backup failed.");
            }
            const files = Array.isArray(result.files) ? result.files : [];
            if (!files.length) {
                showToast(result.message || "There is no progress to back up yet.");
                return;
            }
            for (const file of files) {
                const blob = new Blob([file.bytes], {
                    type: "application/octet-stream",
                });
                const url = URL.createObjectURL(blob);
                const link = document.createElement("a");
                link.href = url;
                link.download = file.name;
                document.body.append(link);
                link.click();
                link.remove();
                await new Promise((resolve) => setTimeout(resolve, 150));
                URL.revokeObjectURL(url);
            }
            showToast(result.message || "Progress backed up.");
            els.dataHint.textContent =
                `Downloaded ${files.map((file) => file.name).join(" and ")}.`;
        } catch (error) {
            showToast(error.message || String(error), true);
        }
    }

    async function importBackup(fileList) {
        const files = Array.from(fileList || []);
        els.importInput.value = "";
        if (!files.length) return;
        if (busy) {
            showToast("Wait for the current card to finish.", true);
            return;
        }
        els.importButton.disabled = true;
        try {
            let progressFile = null;
            let sidecarFile = null;
            let configFile = null;
            for (const file of files) {
                const name = String(file.name || "").toLowerCase();
                if (name.endsWith(".tsc")) {
                    if (sidecarFile) {
                        throw new Error("Choose only one timing .tsc file.");
                    }
                    sidecarFile = file;
                } else if (name.endsWith(".bin")) {
                    if (progressFile) {
                        throw new Error("Choose only one progress .bin file.");
                    }
                    progressFile = file;
                } else if (name.endsWith(".json")) {
                    if (configFile) {
                        throw new Error("Choose only one old config.json file.");
                    }
                    configFile = file;
                } else {
                    throw new Error(
                        `Unsupported file: ${file.name}. Choose the .bin log, `
                        + "optional .tsc timing file and old config.json."
                    );
                }
            }
            if (!progressFile) {
                throw new Error(
                    "Choose the progress .bin file (the .tsc and config.json "
                    + "files are optional)."
                );
            }
            const [progressBuffer, sidecarBuffer, configText] = await Promise.all([
                progressFile.arrayBuffer(),
                sidecarFile ? sidecarFile.arrayBuffer() : Promise.resolve(null),
                configFile ? configFile.text() : Promise.resolve(null),
            ]);
            const result = await bridgeCall(
                "import_backup",
                new Uint8Array(progressBuffer),
                sidecarBuffer ? new Uint8Array(sidecarBuffer) : null,
                configText,
            );
            if (!result || result.ok === false) {
                throw new Error((result && result.error) || "Import failed.");
            }
            cancelAdvance();
            pendingNext = undefined;
            renderResult(result);
            setFeedback(null, "");
            closeSettings();
            const count = Number(result.imported) || 0;
            const suffix = result.archived
                ? "; the previous log was archived." : ".";
            const settingsSuffix = result.config_imported
                ? " Old scheduler settings and word order were restored." : "";
            els.dataHint.textContent =
                `Imported ${count} answer${count === 1 ? "" : "s"} from `
                + `${progressFile.name} into ${modeInfo().label}${suffix}`
                + settingsSuffix;
            showToast(
                `Imported ${count} answer${count === 1 ? "" : "s"} into `
                + `${modeInfo().label}${suffix}`
            );
            showCard(result.card);
            forcePushCurrent("Imported progress");
        } catch (error) {
            showToast(error.message || String(error), true);
        } finally {
            els.importButton.disabled = false;
        }
    }

    function armReset() {
        if (!resetArmed) {
            resetArmed = true;
            els.reset.textContent = "Click again to confirm reset";
            resetTimer = setTimeout(() => {
                resetArmed = false;
                els.reset.textContent = "Reset progress";
            }, 5000);
            return;
        }
        clearTimeout(resetTimer);
        resetArmed = false;
        els.reset.textContent = "Reset progress";
        resetProgress();
    }

    async function resetProgress() {
        try {
            const result = await bridgeCall("reset");
            if (!result || result.ok === false) {
                throw new Error((result && result.error) || "Reset failed.");
            }
            renderResult(result);
            setFeedback(null, "");
            closeSettings();
            showToast(
                result.archived
                    ? "Progress reset. The old log was archived in this browser."
                    : "Progress reset."
            );
            showCard(result.card);
            forcePushCurrent("Reset");
        } catch (error) {
            showToast(error.message || String(error), true);
        }
    }

    function wireEvents() {
        els.input.addEventListener("keydown", (event) => {
            if (event.key === "Enter") {
                event.preventDefault();
                submitAnswer();
            }
        });
        document.addEventListener("keydown", (event) => {
            if (event.key === "Enter" && advanceTimer !== null) {
                event.preventDefault();
                advance();
            } else if (event.key === "Escape") {
                if (!els.syncPanel.hidden) closeSyncPanel();
                else if (!els.debugPanel.hidden) closeDebug();
                else if (!els.settingsPanel.hidden) closeSettings();
                else if (!els.modeMenu.hidden) setModeMenu(false);
                else if (!els.themeMenu.hidden) setThemeMenu(false);
            }
        });
        els.input.addEventListener("input", () => {
            if (feedbackKind === "typo" || feedbackKind === "error") {
                setFeedback(null, "");
            }
        });
        // Clicking the wrong-answer line saves a review suggestion.  Keep the
        // caret in the answer box: a pointer press must not focus the line.
        els.feedback.addEventListener("mousedown", (event) => {
            if (feedbackKind === "wrong") keepAnswerFocus(event);
        });
        els.feedback.addEventListener("click", toggleCurrentSuggestion);
        els.feedback.addEventListener("keydown", (event) => {
            if (event.key !== "Enter" && event.key !== " ") return;
            event.preventDefault();
            event.stopPropagation();
            toggleCurrentSuggestion();
        });
        els.boxes.addEventListener("click", (event) => {
            if (!event.target.closest(".answer-submit")) return;
            event.preventDefault();
            submitAnswer();
        });
        els.boxes.addEventListener("keydown", (event) => {
            if (event.key !== "Enter") return;
            const box = event.target.closest(".answer-box");
            if (!box) return;
            event.preventDefault();
            const boxes = answerBoxes();
            const index = boxes.indexOf(box);
            // Enter only submits from the last box; earlier boxes pass focus
            // along so every definition gets entered first.
            if (index !== -1 && index < boxes.length - 1) {
                boxes[index + 1].focus();
                return;
            }
            submitAnswer();
        });
        els.boxes.addEventListener("input", (event) => {
            if (!event.target.classList.contains("answer-box")) return;
            if (feedbackKind === "typo" || feedbackKind === "error") {
                setFeedback(null, "");
            }
        });
        els.boxes.addEventListener("focusin", (event) => {
            const box = event.target.closest(".answer-box");
            if (!box) return;
            const index = answerBoxes().indexOf(box);
            if (index !== -1) activeBoxIndex = index;
        });
        els.skip.addEventListener("click", skipCard);
        els.hintButton.addEventListener("click", revealHint);
        els.soundButton.addEventListener("mousedown", keepAnswerFocus);
        els.soundButton.addEventListener("click", (event) => {
            if (soundState.enabled) playCardSound();
            // Keyboard activation keeps its focus on the button; a pointer
            // click belongs back in the answer box.
            if (event.detail > 0) restoreAnswerFocus();
        });
        els.volume.addEventListener("input", () => {
            const percent = Number(els.volume.value);
            soundState.volume = Math.max(0, Math.min(2, percent / 100));
            els.volumeValue.textContent = `${Math.round(soundState.volume * 100)}%`;
            els.volume.setAttribute(
                "aria-valuetext", `${Math.round(soundState.volume * 100)}%`
            );
            try {
                saveVolume(soundState.volume);
            } catch (error) {
                showToast(error.message || String(error), true);
            }
            applyAudioVolume();
        });
        els.modeSwitch.addEventListener("click", () => {
            setThemeMenu(false);
            setModeMenu(els.modeMenu.hidden);
        });
        els.modeMenu.addEventListener("click", (event) => {
            const option = event.target.closest(".mode-option");
            if (option) selectMode(option.dataset.mode);
        });
        els.themeButton.addEventListener("click", () => {
            setModeMenu(false);
            setThemeMenu(els.themeMenu.hidden);
        });
        els.themeMenu.addEventListener("click", (event) => {
            const option = event.target.closest(".theme-option");
            if (!option) return;
            applyTheme(option.id.replace(/^theme-/, ""));
            setThemeMenu(false);
            els.themeButton.focus();
        });
        window.addEventListener("hashchange", () => applyTheme());
        document.addEventListener("click", (event) => {
            if (
                !els.modeMenu.hidden
                && !event.target.closest("#mode-switch, #mode-menu")
            ) {
                setModeMenu(false);
            }
            if (
                !els.themeMenu.hidden
                && !event.target.closest("#theme-button, #theme-menu")
            ) {
                setThemeMenu(false);
            }
        });
        els.settingsButton.addEventListener("click", openSettings);
        els.settingsClose.addEventListener("click", closeSettings);
        els.settingsSave.addEventListener("click", saveSettings);
        els.settingsMore.addEventListener("click", () => {
            showSettingsView("advanced");
            focusFirstSettingsField(els.settingsAdvanced);
        });
        els.settingsBack.addEventListener("click", () => {
            showSettingsView("main");
            focusFirstSettingsField(els.settingsQuick);
        });
        for (const target of els.settingsPanel.querySelectorAll("[data-help]")) {
            target.addEventListener("mouseenter", () => showSettingsHelp(target));
            target.addEventListener("mouseleave", hideSettingsHelp);
            target.addEventListener("focusin", () => showSettingsHelp(target));
            target.addEventListener("focusout", hideSettingsHelp);
        }
        els.settingsPanel.addEventListener("scroll", hideSettingsHelp, true);
        els.debugButton.addEventListener("click", openDebug);
        els.debugClose.addEventListener("click", closeDebug);
        els.backup.addEventListener("click", backupProgress);
        els.importButton.addEventListener("click", () => {
            if (!els.importButton.disabled) els.importInput.click();
        });
        els.importInput.addEventListener("change", () => {
            importBackup(els.importInput.files);
        });
        els.reset.addEventListener("click", armReset);
        els.syncButton.addEventListener("click", openSyncPanel);
        els.syncClose.addEventListener("click", closeSyncPanel);
        els.syncSignin.addEventListener("click", doSignIn);
        els.syncSignout.addEventListener("click", doSignOut);
        els.syncNow.addEventListener("click", doSyncNow);
        els.syncName.addEventListener("keydown", (event) => {
            if (event.key === "Enter") {
                event.preventDefault();
                doSignIn();
            }
        });
        els.syncPanel.addEventListener("click", (event) => {
            if (event.target === els.syncPanel) closeSyncPanel();
        });
        els.settingsPanel.addEventListener("click", (event) => {
            if (event.target === els.settingsPanel) closeSettings();
        });
        els.debugPanel.addEventListener("click", (event) => {
            if (event.target === els.debugPanel) closeDebug();
        });
        window.addEventListener("blur", markCardHidden);
        window.addEventListener("resize", scheduleQuestionFit);
        if (document.fonts && document.fonts.ready) {
            document.fonts.ready.then(scheduleQuestionFit);
        }
        document.addEventListener("visibilitychange", () => {
            if (document.hidden) markCardHidden();
        });
        els.accents.addEventListener("mousedown", keepAnswerFocus);
        els.accents.addEventListener("click", (event) => {
            const target = event.target.closest(".accent-button");
            if (!target || els.input.disabled) return;
            if (target.dataset.char) insertText(target.dataset.char);
        });
        els.accents.addEventListener("keydown", (event) => {
            if (event.key !== "Enter" && event.key !== " ") return;
            const target = event.target.closest(".accent-button");
            if (!target) return;
            event.preventDefault();
            target.click();
        });
    }

    async function loadWords(path) {
        const response = await fetch(path, { cache: "no-cache" });
        if (!response.ok) {
            throw new Error(`Could not load ${path} (HTTP ${response.status}).`);
        }
        const words = await response.json();
        if (!Array.isArray(words) || !words.length) {
            throw new Error(`${path} is empty or malformed.`);
        }
        return words;
    }

    async function boot() {
        if (booted) return;
        booted = true;
        applyTheme();
        try {
            const [decks, sounds] = await Promise.all([
                Promise.all(MODE_ORDER.map((id) => loadWords(MODES[id].deck))),
                Promise.all(
                    MODE_ORDER.map((id) => loadSoundIndex(MODES[id].sounds))
                ),
            ]);
            soundState.indexes = Object.fromEntries(
                MODE_ORDER.map((id, index) => [id, sounds[index]])
            );
            const clock = new AppClock();
            const pairs = await Promise.all(MODE_ORDER.map(async (id, index) => {
                const info = MODES[id];
                const store = new BrowserStore(id);
                await prepareDeckVersion(id, info, store);
                const config = resolveConfig(
                    id, loadConfig(id, SchedulerConfig)
                );
                const multi = id === "de_multi"
                    ? false
                    : loadRequireAll(id, Boolean(info.requireAll));
                const trainer = await Trainer.create(
                    decks[index],
                    store,
                    config,
                    clock,
                    {
                        mode: id,
                        promptKey: info.promptKey,
                        answerKey: info.answerKey,
                        multi,
                    },
                );
                return [id, trainer];
            }));
            api = new Api(new ModeTrainer(Object.fromEntries(pairs), mode));
            wireEvents();
            updateSyncButton();
            const [started, config] = await Promise.all([
                bridgeCall("start"),
                bridgeCall("get_config"),
            ]);
            if (!started || started.ok === false) {
                throw new Error((started && started.error) || "Could not load the trainer.");
            }
            if (config && config.ok !== false) {
                fillConfigInputs(config.config);
            }
            renderResult(started);
            showCard(started.card);
            if (isSignedIn()) {
                setTimeout(() => syncActive({ silent: true }), 600);
            }
        } catch (error) {
            els.question.textContent = "vtp7";
            fitQuestionText();
            setFeedback("error", error.message || String(error));
            showToast(error.message || String(error), true);
        }
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", boot);
    } else {
        boot();
    }
})();
