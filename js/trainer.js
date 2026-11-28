/* Trainer, direction router and UI boundary for the browser build. */
import { check, casefold, splitDefinitions } from "./checker.js";
import {
    EPOCH,
    Event,
    FLAG_RETRY,
    LEARNING,
    STRONG,
    SchedulerConfig,
    SchedulerEngine,
    UNSEEN,
    defaultSeed,
    rebuild,
} from "./scheduler.js";
import {
    MAX_IMPORT_BYTES,
    RECORD_SIZE,
    decodeRecords,
    decodeSidecar,
    encodeSkip,
    encodeTiming,
    saveConfig,
    saveRequireAll,
} from "./store.js";

export const FLAG_HIDDEN = 1 << 1;

function emptySidecar() {
    return { timings: new Map(), skips: [], invalid: 0, stale: false };
}

function asBytes(value) {
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (ArrayBuffer.isView(value)) {
        return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    }
    return null;
}

// Old desktop backups keep the scheduler config in a sibling config.json.
// The seed can exceed Number.MAX_SAFE_INTEGER, so recover its JSON token as a
// string before SchedulerConfig turns it into a BigInt.
function parseImportedConfig(raw) {
    let text;
    if (typeof raw === "string") {
        text = raw;
    } else {
        const bytes = asBytes(raw);
        if (!bytes) throw new Error("The config file is not valid JSON.");
        text = new TextDecoder().decode(bytes);
    }
    text = text.replace(/^\uFEFF/, "");
    let parsed;
    try {
        parsed = JSON.parse(text);
    } catch {
        throw new Error("The config file is not valid JSON.");
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("The config file must be a JSON object.");
    }
    const seedMatch = /"seed"\s*:\s*(?:"(\d+)"|(\d+))/.exec(text);
    if (seedMatch) parsed.seed = seedMatch[1] || seedMatch[2];
    let config;
    try {
        config = SchedulerConfig.fromMapping(parsed);
    } catch (error) {
        throw new Error(
            `The config file has invalid settings: ${error.message}`
        );
    }
    let requireAll = null;
    if (
        Object.prototype.hasOwnProperty.call(parsed, "require_all")
        || Object.prototype.hasOwnProperty.call(parsed, "multi")
    ) {
        const value = parsed.require_all !== undefined
            ? parsed.require_all : parsed.multi;
        requireAll = value === true || value === 1
            || value === "1" || value === "true";
    }
    return { config, requireAll };
}

export function snapToTenMinutes(value) {
    const date = new Date(value.getTime());
    date.setSeconds(0, 0);
    date.setMinutes(Math.floor(date.getMinutes() / 10) * 10);
    return date;
}

export function minutesSinceEpoch(value) {
    const minutes = Math.floor(
        (value.getTime() - EPOCH.getTime()) / 60000
    );
    if (minutes < 0) {
        throw new Error("The reference time is before the review-log epoch.");
    }
    return minutes;
}

export class AppClock {
    constructor(asof = null) {
        if (asof) {
            this.fixed = snapToTenMinutes(asof);
            this.baseReal = 0;
            this.baseVirtual = this.fixed;
        } else {
            this.fixed = null;
            this.baseReal = globalThis.performance
                ? globalThis.performance.now() : Date.now();
            this.baseVirtual = snapToTenMinutes(new Date());
        }
    }

    now() {
        if (this.fixed) return new Date(this.fixed.getTime());
        const current = globalThis.performance
            ? globalThis.performance.now() : Date.now();
        const elapsed = Math.max(0, (current - this.baseReal) / 1000);
        const steps = Math.floor(elapsed / 600);
        return new Date(this.baseVirtual.getTime() + steps * 600000);
    }

    minutes() {
        return minutesSinceEpoch(this.now());
    }
}

export function timestamp(date = new Date()) {
    const pad = (value) => String(value).padStart(2, "0");
    return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`
        + `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

export function randomSeed64() {
    const bytes = new Uint8Array(8);
    if (globalThis.crypto && globalThis.crypto.getRandomValues) {
        globalThis.crypto.getRandomValues(bytes);
    } else {
        for (let index = 0; index < bytes.length; index += 1) {
            bytes[index] = Math.floor(Math.random() * 256);
        }
    }
    let seed = 0n;
    for (let index = 7; index >= 0; index -= 1) {
        seed = (seed << 8n) | BigInt(bytes[index]);
    }
    return seed;
}

export function resolveConfig(mode, config) {
    return config.seed === 0n ? config.withSeed(defaultSeed(mode)) : config;
}

// Pair every typed box with a different definition.  Order does not matter,
// and a definition can be used once per box, so a card that repeats a
// definition can be answered with that word twice.  Only exact (normalized)
// matches count here; one typo in a five-box card would otherwise make the
// remaining matches ambiguous.
export function matchDefinitions(typedList, answers) {
    const typed = Array.from(typedList || [], String);
    const definitions = Array.from(answers || [], String);
    const edges = typed.map((text) => {
        const matches = [];
        definitions.forEach((definition, index) => {
            if (check(text, [definition]).outcome === "right") {
                matches.push(index);
            }
        });
        return matches;
    });

    // Kuhn's algorithm: each definition has at most one box.
    const owner = new Array(definitions.length).fill(-1);
    const assign = (box, seen) => {
        for (const definition of edges[box]) {
            if (seen.has(definition)) continue;
            seen.add(definition);
            const holder = owner[definition];
            if (holder === -1 || assign(holder, seen)) {
                owner[definition] = box;
                return true;
            }
        }
        return false;
    };
    for (let box = 0; box < typed.length; box += 1) {
        assign(box, new Set());
    }
    const matched = new Set(owner.filter((box) => box !== -1));
    return typed.map((text, index) => ({
        text,
        right: matched.has(index),
    }));
}

export class Trainer {
    constructor(words, store, config, clock, options = {}) {
        this.words = Array.from(words);
        this.byId = new Map(this.words.map((word) => [Number(word.id), word]));
        this.store = store;
        this.config = config;
        this.clock = clock;
        this.mode = options.mode || "de_en";
        this.promptKey = options.promptKey || "de";
        this.answerKey = options.answerKey || "en";
        // All-definitions mode asks for one box per definition on every card.
        this.multi = Boolean(options.multi);
        this.records = [];
        this.sidecar = emptySidecar();
        this.answerLengths = new Map();
        for (const wordId of this.byId.keys()) {
            this.answerLengths.set(wordId, this._answerLength(wordId));
        }
        this.promptGroups = this._promptGroups();
        this.engine = new SchedulerEngine(
            [...this.byId.keys()],
            this.config,
            this.answerLengths,
            this.promptGroups,
        );
        // A typo buys exactly one retry on the current card.
        this.typoUsedFor = null;
    }

    static async create(words, store, config, clock, options = {}) {
        const trainer = new Trainer(words, store, config, clock, options);
        await trainer.load();
        return trainer;
    }

    async load() {
        const { progress, sidecar } = await this.store.readAll();
        this.records = decodeRecords(progress || new Uint8Array(0));
        let decoded = decodeSidecar(
            sidecar || new Uint8Array(0),
            this.records,
            [...this.byId.keys()],
        );
        if (decoded.stale) {
            try {
                await this.store.archiveSidecar(timestamp());
            } catch (error) {
                console.error(error);
            }
            decoded = emptySidecar();
        }
        this.sidecar = decoded;
        this.engine = this._rebuildEngine();
    }

    // -- presentation helpers ------------------------------------------------
    _answers(wordId) {
        const word = this.byId.get(Number(wordId));
        return word ? Array.from(word[this.answerKey] || [], String) : [];
    }

    // English definitions are authored as arrays, but many entries also pack
    // several glosses into one comma-separated string.  VTP6 counts each of
    // those as a definition, so the all-definitions mode does the same.
    _definitions(wordId) {
        const definitions = [];
        for (const answer of this._answers(wordId)) {
            definitions.push(...splitDefinitions(answer));
        }
        return definitions.length
            ? definitions
            : this._answers(wordId);
    }

    static cleanedAnswer(answer) {
        let cleaned = String(answer).trim();
        const folded = cleaned.toLowerCase();
        for (const prefix of ["(the) ", "(to) "]) {
            if (folded.startsWith(prefix)) {
                cleaned = cleaned.slice(prefix.length).trim();
                break;
            }
        }
        return cleaned.replace(/\s*\([^)]*\)/g, "").trim();
    }

    _answerLength(wordId) {
        const answers = this.multi
            ? this._definitions(wordId)
            : this._answers(wordId);
        const lengths = answers
            .map((answer) => Trainer.cleanedAnswer(answer).length)
            .filter((length) => length > 0);
        if (!lengths.length) return 1;
        // Typing every definition takes longer than typing one answer.
        return this.multi
            ? lengths.reduce((sum, length) => sum + length, 0)
            : Math.min(...lengths);
    }

    setMulti(enabled) {
        const next = Boolean(enabled);
        if (next === this.multi) return;
        this.multi = next;
        // The engine keeps this map by reference, so update it in place.
        for (const wordId of this.byId.keys()) {
            this.answerLengths.set(wordId, this._answerLength(wordId));
        }
    }

    _promptGroups() {
        const groups = new Map();
        for (const word of this.words) {
            const prompt = casefold(String(word[this.promptKey] ?? "").trim());
            if (!prompt) continue;
            if (!groups.has(prompt)) groups.set(prompt, []);
            groups.get(prompt).push(Number(word.id));
        }
        return [...groups.values()].filter((ids) => ids.length > 1);
    }

    _rebuildEngine() {
        const timings = new Map();
        for (const [ordinal, timing] of this.sidecar.timings) {
            timings.set(ordinal, [
                timing.latFirstMs, timing.latTotalMs, timing.flags,
            ]);
        }
        const skips = this.sidecar.skips.map((skip) => [
            skip.ordinal, skip.wordId, skip.ts, skip.latFirstMs, skip.flags,
        ]);
        return rebuild(
            [...this.byId.keys()],
            this.config,
            this.records,
            timings,
            skips,
            this.answerLengths,
            this.promptGroups,
        );
    }

    _card(wordId) {
        const word = this.byId.get(wordId);
        if (!word) return null;
        const state = this.engine.states.get(wordId);
        const card = {
            id: Number(word.id),
            prompt: String(word[this.promptKey]),
        };
        // The mixed German deck stores the answer language on each card, so
        // the UI can show it without inferring the direction from the prompt.
        if (word.direction) card.direction = String(word.direction);
        if (word.answer_language) {
            card.answer_language = String(word.answer_language);
        }
        // Mixed German cards point back at the DE → EN entry, which is also
        // the id used for the shared German word recordings.
        if (word.german_id !== undefined) {
            card.german_id = Number(word.german_id);
        }
        if (this.multi) card.box_count = this._definitions(wordId).length;
        if (state.state === UNSEEN) {
            card.is_new = true;
        } else if (SchedulerEngine.isFirstTry(state)) {
            card.is_first_try_return = true;
        } else if (state.state !== STRONG && state.lapses > 0) {
            card.strong_streak = {
                current: state.streak,
                required: this.config.k_strong,
            };
        } else if (state.state === STRONG) {
            card.is_strong = true;
        }
        const hint = this._hint(wordId);
        if (hint !== null) card.hint = hint;
        return card;
    }

    static outerLetters(text) {
        const letters = Array.from(String(text)).filter(
            (character) => /\p{L}/u.test(character)
        );
        if (!letters.length) return null;
        return { first: letters[0], last: letters[letters.length - 1] };
    }

    _hint(wordId) {
        const state = this.engine.states.get(wordId);
        if (
            state.state !== LEARNING
            || state.lapses === 0
            || (state.streak !== 0 && state.streak !== 1)
        ) {
            return null;
        }
        const answers = this.multi
            ? this._definitions(wordId)
            : this._answers(wordId);
        for (const answer of answers) {
            const hint = Trainer.outerLetters(
                Trainer.cleanedAnswer(answer)
            );
            if (hint !== null) return hint;
        }
        return null;
    }

    _displayAnswer(wordId) {
        const answers = [];
        const seen = new Set();
        const source = this.multi
            ? this._definitions(wordId)
            : this._answers(wordId);
        for (const raw of source) {
            const text = String(raw).trim();
            const key = casefold(text);
            if (!text || seen.has(key)) continue;
            seen.add(key);
            answers.push(text);
        }
        return answers.join(", ");
    }

    _stats() {
        return this.engine.stats(this.clock.minutes());
    }

    static progress(stats, records = null) {
        // The top bar is cumulative.  Today's counts remain available in the
        // stats strip, but this summary must not reset at midnight or reload.
        let total;
        let right;
        if (records) {
            total = records.length;
            right = records.reduce(
                (count, record) => count + (record.right ? 1 : 0), 0
            );
        } else {
            total = Number(stats.today_total) || 0;
            right = Number(stats.today_right) || 0;
        }
        const wrong = Math.max(0, total - right);
        const percent = total ? Math.round((right / total) * 10000) / 100 : 0;
        return { right, total, wrong, percent };
    }

    _payload(card) {
        const stats = this._stats();
        return {
            ok: true,
            mode: this.mode,
            require_all: this.multi,
            card,
            stats,
            progress: Trainer.progress(stats, this.records),
        };
    }

    _nextCard() {
        const wordId = this.engine.nextId();
        return wordId === null ? null : this._card(wordId);
    }

    // -- API ------------------------------------------------------------------
    start() {
        this.typoUsedFor = null;
        return this._payload(this._nextCard());
    }

    async submit(wordId, typed, latFirstMs = null, latTotalMs = null, flags = 0) {
        wordId = Number(wordId);
        const word = this.byId.get(wordId);
        if (!word) return { ok: false, error: "Unknown word id." };
        const answers = this._answers(wordId);
        const definitions = this.multi
            ? this._definitions(wordId)
            : answers;
        // French and Latin pack several glosses into one comma-separated
        // string.  In single-answer mode any one of those glosses counts,
        // while the original entry is still accepted.
        const accepted = this.multi
            ? definitions
            : [...answers, ...this._definitions(wordId)];
        let result;
        let boxResults = null;
        if (this.multi) {
            const boxes = Array.isArray(typed)
                ? typed.map((value) => String(value))
                : null;
            if (
                !boxes
                || boxes.length !== definitions.length
                || boxes.some((value) => !value.trim())
            ) {
                return {
                    ok: false,
                    error: "Every definition needs its own filled box.",
                };
            }
            boxResults = matchDefinitions(boxes, definitions);
            result = {
                outcome: boxResults.every((box) => box.right)
                    ? "right"
                    : "wrong",
            };
        } else {
            result = check(String(typed), accepted);
        }
        let outcome = result.outcome;

        // The first typo is not logged and gets one retry.  A second typo on
        // the same card counts as wrong and is logged as such.
        const retryUsed = this.typoUsedFor === wordId;
        if (outcome === "typo" && retryUsed) outcome = "wrong";
        if (outcome === "typo") {
            this.typoUsedFor = wordId;
            const stats = this._stats();
            return {
                ok: true,
                mode: this.mode,
                require_all: this.multi,
                outcome: "typo",
                correct_answers: null,
                display_answer: null,
                box_results: null,
                card: this._card(wordId),
                next_card: this._card(wordId),
                stats,
                progress: Trainer.progress(stats, this.records),
            };
        }

        const record = {
            ts: this.clock.minutes(),
            wordId,
            right: outcome === "right",
        };
        const ordinal = this.records.length;
        try {
            await this.store.appendRecord(record);
        } catch (error) {
            return { ok: false, error: String(error.message || error) };
        }
        this.records.push(record);

        let allFlags = Number(flags) || 0;
        if (retryUsed) allFlags |= FLAG_RETRY;
        let timingSaved = false;
        if (latFirstMs !== null && latFirstMs !== undefined) {
            try {
                await this.store.appendSidecar(
                    encodeTiming(
                        ordinal,
                        record,
                        Math.max(0, Math.trunc(Number(latFirstMs))),
                        Math.max(0, Math.trunc(Number(
                            latTotalMs !== null && latTotalMs !== undefined
                                ? latTotalMs : latFirstMs
                        ))),
                        allFlags,
                    ),
                    record.ts,
                );
                timingSaved = true;
                this.sidecar.timings.set(ordinal, {
                    ordinal,
                    wordId,
                    latFirstMs: Math.max(
                        0, Math.trunc(Number(latFirstMs))
                    ),
                    latTotalMs: Math.max(0, Math.trunc(Number(
                        latTotalMs !== null && latTotalMs !== undefined
                            ? latTotalMs : latFirstMs
                    ))),
                    flags: allFlags,
                });
            } catch (error) {
                // The answer is already durable; timing is optional.
                console.error(error);
            }
        }

        this.engine.apply(Event.answer(
            wordId,
            record.right,
            record.ts,
            timingSaved ? latFirstMs : null,
            timingSaved ? latTotalMs : null,
            timingSaved ? allFlags : 0,
        ));
        this.typoUsedFor = null;
        const stats = this._stats();
        return {
            ok: true,
            mode: this.mode,
            require_all: this.multi,
            outcome,
            correct_answers: definitions,
            display_answer: this._displayAnswer(wordId),
            box_results: boxResults,
            card: this._card(wordId),
            next_card: this._nextCard(),
            stats,
            progress: Trainer.progress(stats, this.records),
        };
    }

    async skip(wordId, latMs = null, flags = 0) {
        wordId = Number(wordId);
        if (!this.byId.has(wordId)) {
            return { ok: false, error: "Unknown word id." };
        }
        const ts = this.clock.minutes();
        try {
            await this.store.appendSidecar(
                encodeSkip(
                    this.records.length,
                    wordId,
                    ts,
                    latMs === null || latMs === undefined
                        ? null : Math.max(0, Math.trunc(Number(latMs))),
                    Number(flags) || 0,
                ),
                ts,
            );
        } catch (error) {
            return { ok: false, error: String(error.message || error) };
        }
        const latency = latMs === null || latMs === undefined
            ? 0 : Math.max(0, Math.trunc(Number(latMs)));
        this.sidecar.skips.push({
            ordinal: this.records.length,
            wordId,
            ts,
            latFirstMs: latency,
            latTotalMs: latency,
            flags: Number(flags) || 0,
        });
        this.engine.apply(Event.skip(wordId, ts, latMs, flags));
        this.typoUsedFor = null;
        return this._payload(this._nextCard());
    }

    debugOrder(limit = 100) {
        let count = Number(limit);
        count = Number.isFinite(count)
            ? Math.max(0, Math.min(Math.trunc(count), 100))
            : 100;
        const cards = [];
        this.engine.order.slice(0, count).forEach((wordId, index) => {
            const word = this.byId.get(wordId);
            if (!word) return;
            cards.push({
                position: index + 1,
                id: Number(word.id),
                prompt: String(word[this.promptKey]),
            });
        });
        return {
            ok: true,
            mode: this.mode,
            total: this.engine.order.length,
            cards,
        };
    }

    stats() {
        const stats = this._stats();
        return {
            ok: true,
            mode: this.mode,
            stats,
            progress: Trainer.progress(stats, this.records),
        };
    }

    async backup() {
        const { progress, sidecar } = await this.store.backupFiles();
        const stamp = timestamp();
        const files = [];
        if (progress) {
            files.push({ name: `progress-${stamp}.bin`, bytes: progress });
        }
        if (sidecar) {
            files.push({
                name: `progress-${stamp}.bin.tsc`, bytes: sidecar,
            });
        }
        return {
            ok: true,
            mode: this.mode,
            files,
            message: files.length
                ? "Progress backed up."
                : "There is no progress to back up yet.",
        };
    }

    // -- sync -----------------------------------------------------------------
    syncSnapshot() {
        return {
            ok: true,
            mode: this.mode,
            records: this.records.map((record) => ({
                ts: record.ts,
                wordId: record.wordId,
                right: record.right,
            })),
            wordIds: [...this.byId.keys()],
            sidecar: {
                timings: [...this.sidecar.timings.values()].map(
                    (timing) => ({ ...timing })
                ),
                skips: this.sidecar.skips.map((skip) => ({ ...skip })),
            },
            config: this.config.toDict(),
            require_all: this.multi,
        };
    }

    async applySyncedProgress(
        progressRaw, settings = null, sidecarRaw = null,
    ) {
        const progress = asBytes(progressRaw);
        if (!progress || progress.length % RECORD_SIZE !== 0) {
            return { ok: false, error: "The synced answer log is damaged." };
        }
        if (progress.length > MAX_IMPORT_BYTES) {
            return { ok: false, error: "The synced answer log is too large." };
        }
        const records = decodeRecords(progress);
        if (records.some((record) => !this.byId.has(record.wordId))) {
            return {
                ok: false,
                error: "The synced progress belongs to a different deck.",
            };
        }
        const sidecar = sidecarRaw === null || sidecarRaw === undefined
            ? null : asBytes(sidecarRaw);
        let decoded = emptySidecar();
        if (sidecar && sidecar.length) {
            if (sidecar.length > MAX_IMPORT_BYTES) {
                return { ok: false, error: "The synced timing data is too large." };
            }
            decoded = decodeSidecar(sidecar, records, [...this.byId.keys()]);
            if (decoded.stale) {
                return {
                    ok: false,
                    error: "The synced timing data does not match the answer log.",
                };
            }
        }
        if (settings && settings.config) {
            const values = { ...settings.config };
            if (settings.require_all !== undefined) {
                values.require_all = settings.require_all ? 1 : 0;
            }
            const applied = this.setConfig(values);
            if (!applied.ok) return applied;
        }
        try {
            await this.store.writeFiles(
                progress,
                sidecar && sidecar.length ? sidecar : null,
            );
        } catch (error) {
            return { ok: false, error: String(error.message || error) };
        }
        this.records = records;
        this.sidecar = decoded;
        this.engine = this._rebuildEngine();
        this.typoUsedFor = null;
        return this._payload(this._nextCard());
    }

    async importBackup(progressRaw, sidecarRaw = null, configRaw = null) {
        const progress = asBytes(progressRaw);
        const sidecar = sidecarRaw === null || sidecarRaw === undefined
            ? null : asBytes(sidecarRaw);
        let importedConfig = null;
        if (configRaw !== null && configRaw !== undefined) {
            try {
                importedConfig = parseImportedConfig(configRaw);
            } catch (error) {
                return { ok: false, error: String(error.message || error) };
            }
        }
        if (!progress || !progress.length) {
            return { ok: false, error: "Choose a progress .bin file with answers in it." };
        }
        if (progress.length > MAX_IMPORT_BYTES) {
            return { ok: false, error: "That progress file is too large to import." };
        }
        if (progress.length % RECORD_SIZE !== 0) {
            return {
                ok: false,
                error: "That progress file ends in a partial answer record.",
            };
        }
        const records = decodeRecords(progress);
        if (!records.length) {
            return { ok: false, error: "That progress file has no answers." };
        }
        if (records.some((record) => !this.byId.has(record.wordId))) {
            return {
                ok: false,
                error: "That backup belongs to a different direction or deck.",
            };
        }
        let decoded = emptySidecar();
        if (sidecar !== null) {
            if (!sidecar.length) {
                return { ok: false, error: "The timing file is empty." };
            }
            if (sidecar.length > MAX_IMPORT_BYTES) {
                return { ok: false, error: "That timing file is too large to import." };
            }
            decoded = decodeSidecar(sidecar, records, [...this.byId.keys()]);
            if (decoded.stale) {
                return {
                    ok: false,
                    error: "The timing file does not match this answer log.",
                };
            }
            if (decoded.invalid) {
                return {
                    ok: false,
                    error: "The timing file has damaged records. Import the .bin alone to skip timing.",
                };
            }
        }
        let archived = null;
        try {
            // Two imports in the same second must not overwrite one archive.
            const stamp = `${timestamp()}-${
                Math.random().toString(36).slice(2, 6)
            }`;
            archived = await this.store.importFiles(progress, sidecar, stamp);
        } catch (error) {
            return { ok: false, error: String(error.message || error) };
        }
        if (importedConfig) {
            try {
                saveConfig(this.mode, importedConfig.config.toDict());
                if (importedConfig.requireAll !== null) {
                    saveRequireAll(this.mode, importedConfig.requireAll);
                }
            } catch (error) {
                return { ok: false, error: String(error.message || error) };
            }
        }
        this.records = records;
        this.sidecar = decoded;
        if (importedConfig) {
            this.config = importedConfig.config;
            if (importedConfig.requireAll !== null) {
                this.setMulti(importedConfig.requireAll);
            }
        }
        this.engine = this._rebuildEngine();
        this.typoUsedFor = null;
        const payload = this._payload(this._nextCard());
        payload.archived = archived;
        payload.imported = records.length;
        if (importedConfig) payload.config_imported = true;
        return payload;
    }

    async reset() {
        const previous = this.config;
        let newSeed = randomSeed64();
        while (newSeed === 0n || newSeed === previous.seed) {
            newSeed = randomSeed64();
        }
        const config = previous.withSeed(newSeed);
        try {
            saveConfig(this.mode, config.toDict());
        } catch (error) {
            return { ok: false, error: String(error.message || error) };
        }
        let archived = null;
        try {
            archived = await this.store.archiveAndClear(timestamp());
        } catch (error) {
            try {
                saveConfig(this.mode, previous.toDict());
            } catch {
                // Nothing else to roll back.
            }
            return { ok: false, error: String(error.message || error) };
        }
        this.config = config;
        this.records = [];
        this.sidecar = emptySidecar();
        this.engine = this._rebuildEngine();
        this.typoUsedFor = null;
        const payload = this._payload(this._nextCard());
        payload.archived = archived;
        return payload;
    }

    getConfig() {
        return {
            ok: true,
            config: this.config.toDict(),
            require_all: this.multi,
        };
    }

    setConfig(values) {
        const merged = { ...this.config.toDict(), ...(values || {}) };
        let config;
        try {
            config = SchedulerConfig.fromMapping(merged);
        } catch (error) {
            return { ok: false, error: String(error.message || error) };
        }
        try {
            saveConfig(this.mode, config.toDict());
        } catch (error) {
            return { ok: false, error: String(error.message || error) };
        }
        if (values && values.require_all !== undefined) {
            const requireAll = Boolean(Number(values.require_all));
            try {
                saveRequireAll(this.mode, requireAll);
            } catch (error) {
                return { ok: false, error: String(error.message || error) };
            }
            this.setMulti(requireAll);
        }
        this.config = config;
        this.engine.setConfig(config);
        return {
            ok: true,
            config: config.toDict(),
            require_all: this.multi,
        };
    }
}

export class ModeTrainer {
    constructor(trainers, mode = "de_en") {
        if (!(mode in trainers)) {
            throw new Error(`Unknown practice direction: ${mode}`);
        }
        this.trainers = { ...trainers };
        this.mode = mode;
    }

    get current() {
        return this.trainers[this.mode];
    }

    _payload(payload) {
        payload.mode = this.mode;
        return payload;
    }

    setMode(mode) {
        if (!(mode in this.trainers)) {
            return { ok: false, error: "Unknown practice direction." };
        }
        this.mode = mode;
        return this._payload(this.current.start());
    }

    start() {
        return this._payload(this.current.start());
    }

    submit(...args) {
        return this.current.submit(...args);
    }

    skip(...args) {
        return this.current.skip(...args);
    }

    debugOrder(...args) {
        return this.current.debugOrder(...args);
    }

    stats() {
        return this._payload(this.current.stats());
    }

    backup() {
        return this.current.backup();
    }

    importBackup(...args) {
        return this.current.importBackup(...args);
    }

    syncSnapshot() {
        return this.current.syncSnapshot();
    }

    applySyncedProgress(...args) {
        return this.current.applySyncedProgress(...args);
    }

    reset() {
        return this._payload(this.current.reset());
    }

    getConfig() {
        return this.current.getConfig();
    }

    setConfig(values) {
        return this.current.setConfig(values);
    }
}

export class Api {
    constructor(trainer) {
        this.trainer = trainer;
    }

    async _call(method, ...args) {
        try {
            return await this.trainer[method](...args);
        } catch (error) {
            console.error(error);
            return {
                ok: false,
                error: `${error.name || "Error"}: ${error.message || error}`,
            };
        }
    }

    start() { return this._call("start"); }

    set_mode(mode) { return this._call("setMode", mode); }

    submit(...args) { return this._call("submit", ...args); }

    skip(...args) { return this._call("skip", ...args); }

    debug_order(limit) { return this._call("debugOrder", limit); }

    stats() { return this._call("stats"); }

    backup() { return this._call("backup"); }

    import_backup(progress, sidecar, config) {
        return this._call("importBackup", progress, sidecar, config);
    }

    sync_snapshot() { return this._call("syncSnapshot"); }

    apply_synced_progress(progress, settings, sidecar) {
        return this._call("applySyncedProgress", progress, settings, sidecar);
    }

    reset() { return this._call("reset"); }

    get_config() { return this._call("getConfig"); }

    set_config(values) { return this._call("setConfig", values); }
}
