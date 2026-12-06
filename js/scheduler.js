/* Barrier Slot Queue scheduler, ported from the desktop build.
 *
 * The deck is one permutation of every id.  A presentation removes a card and
 * reinserts it at an index chosen from its memory state.  Timings are decoded
 * from the sidecar by the caller; this module is pure and does no I/O.
 *
 * Hashes and seeds are 64-bit, so they use BigInt.  Everything else is a
 * normal integer well inside Number's safe range.
 */
import { sha256 } from "./sha256.js";

export const EPOCH = new Date(2020, 0, 1, 0, 0, 0, 0);
export const MINUTES_PER_DAY = 1440;
export const MASK64 = (1n << 64n) - 1n;
export const TWO64 = 1n << 64n;
export const DEFAULT_SEED = 0n;
export const INF = 10 ** 18;
export const NEW_STRONG_STREAK = 2;
export const MIN_NEW_CORRECT_GAP = 15;

export const UNSEEN = "unseen";
export const LEARNING = "learning";
export const REVIEW = "review";
export const STRONG = "strong";

export const FLAG_RETRY = 1 << 0;
export const FLAG_HIDDEN = 1 << 1;
export const FLAG_FIRST_CAPPED = 1 << 2;
export const FLAG_TOTAL_CAPPED = 1 << 3;

const DEFAULTS = {
    seed: DEFAULT_SEED,
    g_wrong: 8,
    g_step1: 35,
    g_step1_jitter: 5,
    strong_ready_guard: 1,
    k_strong: 3,
    delta: 2,
    od_every: 2,
    s_new: 20,
    l_max: 6,
    skip_gap: 50,
    retention: 900,
    lambda0: 80,
    calib_eta: 20,
    s0_again: 360,
    s0_hard: 1440,
    s0_good: 3600,
    s0_easy: 8640,
    growth_hard: 600,
    growth_good: 1500,
    growth_easy: 2600,
    lapse_keep: 200,
    fast: 650,
    slow: 1800,
    day_offset: 240,
    baseline_window: 40,
    baseline_min: 8,
};

function asInt(value) {
    const number = Number(value);
    if (!Number.isFinite(number) || number !== Math.trunc(number)) {
        throw new ValueError("value is not an integer");
    }
    return number;
}

class ValueError extends Error {
    constructor(message) {
        super(message);
        this.name = "ValueError";
    }
}

function asSeed(value) {
    let seed;
    if (typeof value === "bigint") seed = value;
    else if (typeof value === "number") {
        if (!Number.isFinite(value) || value !== Math.trunc(value)) {
            throw new ValueError("seed must be an integer");
        }
        seed = BigInt(value);
    } else {
        seed = BigInt(String(value).trim());
    }
    if (seed < 0n || seed > MASK64) throw new ValueError("seed must fit in 64 bits");
    return seed;
}

function inRange(name, value, low, high) {
    if (!(low <= value && value <= high)) {
        throw new ValueError(`${name} must be between ${low} and ${high}`);
    }
}

export class SchedulerConfig {
    constructor(values = {}) {
        for (const [name, fallback] of Object.entries(DEFAULTS)) {
            this[name] = values[name] !== undefined ? values[name] : fallback;
        }
        if (typeof this.seed !== "bigint") {
            this.seed = asSeed(this.seed);
        }
    }

    static fromMapping(mapping) {
        const values = {};
        for (const [name, raw] of Object.entries(mapping || {})) {
            if (!(name in DEFAULTS)) continue;
            try {
                values[name] = name === "seed" ? asSeed(raw) : asInt(raw);
            } catch {
                // Invalid individual values fall back to defaults, as before.
            }
        }
        if (!("retention" in values) && "target_retention" in (mapping || {})) {
            const raw = Number(mapping.target_retention);
            if (Number.isFinite(raw)) {
                values.retention = Math.round(raw <= 1 ? raw * 1000 : raw);
            }
        }
        const config = new SchedulerConfig(values);
        config.validate();
        return config;
    }

    validate() {
        if (this.seed < 0n || this.seed > MASK64) {
            throw new ValueError("seed must fit in 64 bits");
        }
        inRange("g_wrong", this.g_wrong, 2, 50);
        inRange("g_step1", this.g_step1, this.g_wrong + 1, 200);
        inRange("g_step1_jitter", this.g_step1_jitter, 0, 50);
        inRange("strong_ready_guard", this.strong_ready_guard, 0, 1);
        inRange("k_strong", this.k_strong, 2, 10);
        inRange("delta", this.delta, 2, 4);
        inRange("od_every", this.od_every, 2, 4);
        inRange("s_new", this.s_new, 5, 100);
        inRange("l_max", this.l_max, 2, 50);
        inRange("skip_gap", this.skip_gap, 5, 10000);
        inRange("retention", this.retention, 800, 970);
        inRange("lambda0", this.lambda0, 10, 500);
        inRange("calib_eta", this.calib_eta, 5, 50);
        for (const name of ["s0_again", "s0_hard", "s0_good", "s0_easy"]) {
            inRange(name, this[name], 1, 10 ** 9);
        }
        for (const name of ["growth_hard", "growth_good", "growth_easy"]) {
            inRange(name, this[name], 300, 4000);
        }
        inRange("lapse_keep", this.lapse_keep, 100, 500);
        inRange("fast", this.fast, 400, 900);
        inRange("slow", this.slow, 1300, 3000);
        if (this.slow <= this.fast) {
            throw new ValueError("slow latency band must be above fast");
        }
        inRange("day_offset", this.day_offset, 0, 1439);
        inRange("baseline_window", this.baseline_window, 20, 200);
        inRange("baseline_min", this.baseline_min, 1, this.baseline_window);
    }

    toDict() {
        const result = {};
        for (const name of Object.keys(DEFAULTS)) {
            result[name] = name === "seed" ? this.seed.toString() : this[name];
        }
        return result;
    }

    withSeed(seed) {
        return SchedulerConfig.fromMapping({ ...this.toDict(), seed: asSeed(seed) });
    }
}

export function defaultSeed(mode) {
    const digest = sha256(new TextEncoder().encode(`vtp7-bsq-v1:${mode}`));
    return bytesToBigIntLE(digest.subarray(0, 8));
}

export function bytesToBigIntLE(bytes) {
    let value = 0n;
    for (let index = bytes.length - 1; index >= 0; index -= 1) {
        value = (value << 8n) | BigInt(bytes[index]);
    }
    return value;
}

function bigIntToLEBytes(value) {
    let remaining = value & MASK64;
    const bytes = new Uint8Array(8);
    for (let index = 0; index < 8; index += 1) {
        bytes[index] = Number(remaining & 0xffn);
        remaining >>= 8n;
    }
    return bytes;
}

function fieldBytes(value) {
    if (value instanceof Uint8Array) return value;
    if (typeof value === "string") return new TextEncoder().encode(value);
    const number = typeof value === "bigint" ? value : BigInt(Math.trunc(value));
    return bigIntToLEBytes(number);
}

export function h64(seed, ...parts) {
    const chunks = [fieldBytes(seed), ...parts.map(fieldBytes)];
    const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.length;
    }
    return bytesToBigIntLE(sha256(bytes).subarray(0, 8));
}

export function initialOrder(wordIds, seed = DEFAULT_SEED) {
    const ids = [...new Set(Array.from(wordIds, Number))].sort((a, b) => a - b);
    return ids.sort((left, right) => {
        const leftHash = h64(seed, "init", left);
        const rightHash = h64(seed, "init", right);
        if (leftHash < rightHash) return -1;
        if (leftHash > rightHash) return 1;
        return left - right;
    });
}

export function uniformInt(low, high, seed, key) {
    if (high < low) throw new ValueError("empty uniform range");
    const width = BigInt(high - low + 1);
    const limit = TWO64 - (TWO64 % width);
    let counter = 0;
    while (true) {
        const value = h64(seed, "unif", ...key, counter);
        if (value < limit) return low + Number(value % width);
        counter += 1;
    }
}

export class CardState {
    constructor() {
        this.state = UNSEEN;
        this.step = 0;
        this.stability = 0;
        this.difficulty = 50;
        this.streak = 0;
        this.reps = 0;
        this.lapses = 0;
        this.lastTs = null;
        this.firstTs = null;
    }
}

export class Event {
    constructor(kind, wordId, right, ts, latFirstMs, latTotalMs, flags) {
        this.kind = kind;
        this.wordId = wordId;
        this.right = right;
        this.ts = ts;
        this.latFirstMs = latFirstMs;
        this.latTotalMs = latTotalMs;
        this.flags = flags;
    }

    static answer(wordId, right, ts, latFirstMs = null, latTotalMs = null, flags = 0) {
        return new Event(
            "answer", Number(wordId), Boolean(right), Number(ts),
            latFirstMs, latTotalMs, Number(flags),
        );
    }

    static skip(wordId, ts, latMs = null, flags = 0) {
        return new Event(
            "skip", Number(wordId), false, Number(ts),
            latMs, latMs, Number(flags),
        );
    }
}

export function clamp(value, low, high) {
    return Math.max(low, Math.min(high, Math.trunc(value)));
}

export function intervalMinutes(stability, retention, calib) {
    stability = Math.trunc(stability);
    const r = BigInt(retention);
    if (stability <= 0) return 0;
    const numerator = BigInt(stability) * 81n
        * (1000000n - r * r) * BigInt(calib);
    const denominator = 19n * r * r * 1000n;
    const result = numerator / denominator;
    return Number(result > 1n ? result : 1n);
}

export function dayStart(ts, offset = 240) {
    return Math.floor((Number(ts) - offset) / MINUTES_PER_DAY)
        * MINUTES_PER_DAY + offset;
}

function floorDivBigInt(numerator, denominator) {
    const quotient = numerator / denominator;
    const remainder = numerator % denominator;
    if (remainder !== 0n && (remainder < 0n) !== (denominator < 0n)) {
        return quotient - 1n;
    }
    return quotient;
}

export class SchedulerEngine {
    constructor(wordIds, config = null, answerLengths = null, promptGroups = null) {
        this.wordIds = [...new Set(Array.from(wordIds, Number))]
            .sort((a, b) => a - b);
        this.config = config || new SchedulerConfig();
        this.answerLengths = new Map();
        const lengths = answerLengths instanceof Map
            ? answerLengths.entries()
            : Object.entries(answerLengths || {});
        for (const [key, value] of lengths) {
            this.answerLengths.set(Number(key), Math.max(1, Math.trunc(Number(value))));
        }
        const known = new Set(this.wordIds);
        const grouped = new Map();
        for (const group of promptGroups || []) {
            const ids = [...new Set(Array.from(group, Number).filter((id) => known.has(id)))]
                .sort((a, b) => a - b);
            if (ids.length < 2) continue;
            for (const wordId of ids) grouped.set(wordId, ids);
        }
        this.promptGroups = grouped;
        this._reset();
    }

    _reset() {
        this.order = initialOrder(this.wordIds, this.config.seed);
        this.due = new Map(this.wordIds.map((wordId) => [wordId, null]));
        this.readyAt = new Map(this.wordIds.map((wordId) => [wordId, 0]));
        this.states = new Map(this.wordIds.map((wordId) => [wordId, new CardState()]));
        this.V = 0;
        this.last = null;
        this.lastIntake = -INF;
        this.sinceOd = INF;
        this.learning = 0;
        this.calib = 1000;
        this.latWindow = [];
        this.answerTs = [];
        this.answerRecords = [];
        this.events = [];
        this.reasons = new Map();
        this._refreshLearning();
    }

    setConfig(config) {
        const events = [...this.events];
        this.config = config;
        this._reset();
        for (const event of events) this.apply(event);
    }

    get horizon() {
        return Math.max(2, Math.trunc(this.config.delta) * this.wordIds.length);
    }

    static isFirstTry(state) {
        return state.state === LEARNING
            && state.lapses === 0
            && state.streak === 1
            && state.step === 1;
    }

    _refreshLearning() {
        this.learning = 0;
        for (const state of this.states.values()) {
            if (state.state === LEARNING && !SchedulerEngine.isFirstTry(state)) {
                this.learning += 1;
            }
        }
    }

    _overdue(wordId) {
        const deadline = this.due.get(wordId);
        return deadline !== null && deadline !== undefined && deadline <= this.V;
    }

    _dueByTime(state, now) {
        if (
            state.state === UNSEEN
            || state.lastTs === null
            || state.stability <= 0
        ) {
            return false;
        }
        const elapsed = Math.max(0, now - state.lastTs);
        const left = 81n * BigInt(state.stability) * 1000000n;
        const right = BigInt(this.config.retention)
            * BigInt(this.config.retention)
            * (81n * BigInt(state.stability) + 19n * BigInt(elapsed));
        return left < right;
    }

    _barrier() {
        let barrier = 0;
        while (barrier < this.order.length && this._overdue(this.order[barrier])) {
            barrier += 1;
        }
        return barrier;
    }

    _lowerInsert(barrier) {
        if (this.wordIds.length < 2) return 0;
        return Math.max(1, barrier);
    }

    _selectIndex(now = null) {
        if (!this.order.length) return null;
        const last = this.last;
        // A card whose retention interval has elapsed is due.  Serve it before
        // any new or first-try card so the due count actually drives the
        // queue; the cooldown still wins, so gaps are never collapsed.
        if (Number.isFinite(now)) {
            for (let index = 0; index < this.order.length; index += 1) {
                const wordId = this.order[index];
                if (wordId === last || this.readyAt.get(wordId) > this.V) {
                    continue;
                }
                if (this._dueByTime(this.states.get(wordId), now)) {
                    return index;
                }
            }
        }
        // The minimum learning amount gates new intake: once lapsed learning
        // cards reach it, only cards already in rotation may be shown.
        const gate = this.learning < this.config.l_max;

        let firstUnseen = null;
        if (gate) {
            for (let index = 0; index < this.order.length; index += 1) {
                const wordId = this.order[index];
                if (
                    this.states.get(wordId).state === UNSEEN
                    && wordId !== last
                    && this.readyAt.get(wordId) <= this.V
                ) {
                    firstUnseen = index;
                    break;
                }
            }
            if (
                firstUnseen !== null
                && this.V - this.lastIntake >= this.config.s_new
            ) {
                return firstUnseen;
            }
        }

        const barrier = this._barrier();
        let position = null;
        for (let index = barrier; index < this.order.length; index += 1) {
            const wordId = this.order[index];
            if (
                wordId !== last
                && this.readyAt.get(wordId) <= this.V
                && (this.due.get(wordId) !== null || gate)
            ) {
                position = index;
                break;
            }
        }
        let overdue = null;
        for (let index = 0; index < barrier; index += 1) {
            const wordId = this.order[index];
            if (wordId !== last && this.readyAt.get(wordId) <= this.V) {
                overdue = index;
                break;
            }
        }

        if (
            overdue !== null
            && !(this.sinceOd < this.config.od_every - 1 && position !== null)
        ) {
            return overdue;
        }
        if (position !== null) return position;

        const candidates = [];
        for (let index = 0; index < this.order.length; index += 1) {
            const wordId = this.order[index];
            if (wordId === last) continue;
            if (!gate && this.states.get(wordId).state === UNSEEN) continue;
            candidates.push(index);
        }
        if (!candidates.length) return 0;
        const ready = candidates.filter(
            (index) => this.readyAt.get(this.order[index]) <= this.V
        );
        if (ready.length) return ready[0];
        // Nothing in the reviewed queue is ready yet.  Pulling the card with
        // the earliest readyAt forward would collapse its gap: a wrong card
        // inserted g_wrong slots back could reappear after two presentations,
        // and a learning card could lose its whole 35-card step.  Use an
        // unseen card as filler instead, even when the minimum learning
        // amount is met, because a new card keeps every existing cooldown
        // intact.  Only a fully-seen deck falls through to the early card.
        for (let index = 0; index < this.order.length; index += 1) {
            const wordId = this.order[index];
            if (
                wordId !== last
                && this.states.get(wordId).state === UNSEEN
                && this.readyAt.get(wordId) <= this.V
            ) {
                return index;
            }
        }
        let best = candidates[0];
        for (const index of candidates) {
            const current = this.readyAt.get(this.order[index]);
            const chosen = this.readyAt.get(this.order[best]);
            if (current < chosen || (current === chosen && index < best)) {
                best = index;
            }
        }
        return best;
    }

    nextId(now = null) {
        const index = this._selectIndex(now);
        return index === null ? null : this.order[index];
    }

    apply(event) {
        const wordId = Number(event.wordId);
        if (!this.states.has(wordId) || (event.kind !== "answer" && event.kind !== "skip")) {
            return;
        }

        const index = this.order.indexOf(wordId);
        const wasOverdue = this._overdue(wordId);
        this.sinceOd = wasOverdue ? 0 : Math.min(INF, this.sinceOd + 1);
        const state = this.states.get(wordId);
        const wasUnseen = state.state === UNSEEN;

        if (event.kind === "answer" && wasUnseen) this.lastIntake = this.V;

        this.order.splice(index, 1);

        if (event.kind === "skip") {
            this.readyAt.set(wordId, 0);
            if (wasUnseen) {
                let lastUnseen = -1;
                for (let position = 0; position < this.order.length; position += 1) {
                    if (this.states.get(this.order[position]).state === UNSEEN) {
                        lastUnseen = position;
                    }
                }
                const lowest = Math.min(1, this.wordIds.length - 1);
                const q = clamp(
                    lastUnseen + 1, lowest, this.wordIds.length - 1
                );
                this.order.splice(q, 0, wordId);
                this.reasons.set(wordId, "skipped unseen card");
            } else {
                const barrier = this._barrier();
                const low = this._lowerInsert(barrier);
                const high = this.wordIds.length - 1;
                const q = clamp(this.config.skip_gap - 1, low, high);
                this.order.splice(q, 0, wordId);
                this.due.set(wordId, this.V + this.horizon);
                this.reasons.set(
                    wordId, `skipped → back after ${Math.max(0, q)} cards`
                );
            }
        } else {
            this.answerTs.push(Number(event.ts));
            this.answerRecords.push(event);
            const oldState = state.state;
            let [strong, target, reason] = this._updateMemory(
                wordId, event, oldState
            );
            const barrier = this._barrier();
            const low = this._lowerInsert(barrier);
            const high = this.wordIds.length - 1;
            let q;
            if (strong) {
                const lower = Math.min(
                    Math.max(Math.floor(this.wordIds.length / 4), low), high
                );
                q = uniformInt(
                    lower, high, this.config.seed, [wordId, this.V, state.reps]
                );
                // The random slot is in the last 75% of the deck.  Without
                // this guard a strong card can still be picked by the
                // fallback path as soon as its interval cooldown expires,
                // even though hundreds of other cards sit before it.
                if (this.config.strong_ready_guard) {
                    target = Math.max(target, q);
                }
                this.reasons.set(
                    wordId,
                    `${state.streak} in a row → random slot ${q + 1} `
                    + `of ${this.wordIds.length}`,
                );
            } else {
                q = clamp(target - 1, low, high);
                this.reasons.set(wordId, reason);
            }
            this.order.splice(q, 0, wordId);
            this.due.set(wordId, this.V + this.horizon);
            this.readyAt.set(wordId, this.V + Math.max(0, target));
            const samePromptReady = this.V + Math.max(0, target);
            for (const otherId of this.promptGroups.get(wordId) || []) {
                if (otherId === wordId) continue;
                this.readyAt.set(
                    otherId,
                    Math.max(this.readyAt.get(otherId) ?? 0, samePromptReady),
                );
            }
        }

        this.last = wordId;
        this.V += 1;
        this._promote();
        this._refreshLearning();
        this.events.push(event);
    }

    _promote() {
        const overdue = this.order.filter((wordId) => this._overdue(wordId));
        let prefixMatches = true;
        for (let index = 0; index < overdue.length; index += 1) {
            if (this.order[index] !== overdue[index]) {
                prefixMatches = false;
                break;
            }
        }
        if (!prefixMatches) {
            this.order = overdue.concat(
                this.order.filter((wordId) => !this._overdue(wordId))
            );
        }
    }

    _baseline() {
        const window = this.latWindow.slice(-this.config.baseline_window);
        if (window.length < this.config.baseline_min) return 1000;
        const ordered = window.slice().sort((a, b) => a - b);
        return ordered[Math.floor(ordered.length / 2)];
    }

    _grade(wordId, event) {
        if (!event.right) return "again";
        if (event.latFirstMs === null || event.latFirstMs === undefined
            || (event.flags & FLAG_HIDDEN)) {
            return "good";
        }
        const latency = clamp(Number(event.latFirstMs), 300, 60000);
        const length = this.answerLengths.get(wordId) ?? 4;
        const prior = 1500 + 250 * length;
        const denominator = prior * this._baseline();
        const ratio = Math.floor((latency * 1000000) / Math.max(1, denominator));
        let grade;
        if (ratio < this.config.fast) grade = "easy";
        else if (ratio >= this.config.slow) grade = "hard";
        else grade = "good";
        if (grade === "easy" && (event.flags & FLAG_RETRY)) grade = "good";
        return grade;
    }

    _recordLatency(wordId, event) {
        if (!event.right) return;
        if (event.latFirstMs === null || event.latFirstMs === undefined
            || (event.flags & FLAG_HIDDEN)) {
            return;
        }
        const latency = clamp(Number(event.latFirstMs), 300, 60000);
        const length = this.answerLengths.get(wordId) ?? 4;
        const prior = 1500 + 250 * length;
        const ratio = Math.floor((latency * 1000000) / Math.max(1, prior));
        this.latWindow.push(ratio);
        if (this.latWindow.length > this.config.baseline_window) {
            this.latWindow.splice(
                0, this.latWindow.length - this.config.baseline_window
            );
        }
    }

    _s0(grade) {
        return {
            again: this.config.s0_again,
            hard: this.config.s0_hard,
            good: this.config.s0_good,
            easy: this.config.s0_easy,
        }[grade];
    }

    _growth(grade) {
        return {
            hard: this.config.growth_hard,
            good: this.config.growth_good,
            easy: this.config.growth_easy,
            again: 0,
        }[grade];
    }

    _grow(stability, difficulty, elapsed, grade) {
        if (elapsed <= 0 || stability <= 0) return Math.max(1, stability);
        const coefficient = this._growth(grade);
        const denominator = 81 * stability + 19 * elapsed;
        const numerator = BigInt(stability) * BigInt(coefficient)
            * BigInt(110 - difficulty) * BigInt(elapsed);
        const gain = numerator / BigInt(1000 * denominator);
        return Math.max(1, stability + Number(gain));
    }

    _adjustDifficulty(state, grade) {
        const step = { again: 15, hard: 5, good: 0, easy: -10 }[grade];
        state.difficulty = clamp(state.difficulty + step, 10, 100);
        state.difficulty = Math.floor((9 * state.difficulty + 50) / 10);
    }

    _updateCalibration(event, oldState) {
        if (oldState !== REVIEW && oldState !== STRONG) return;
        const observed = event.right ? 1000 : 0;
        const change = floorDivBigInt(
            BigInt(this.config.calib_eta) * BigInt(this.calib)
                * BigInt(observed - this.config.retention),
            1000000n,
        );
        this.calib = clamp(this.calib + Number(change), 100, 3000);
    }

    _updateMemory(wordId, event, oldState) {
        const state = this.states.get(wordId);
        const grade = this._grade(wordId, event);
        const elapsed = state.lastTs === null
            ? 0
            : Math.max(0, Number(event.ts) - state.lastTs);
        this._updateCalibration(event, oldState);
        let strong = false;
        let target = 0;
        let reason = "";

        if (!event.right) {
            if (state.state === UNSEEN || state.stability <= 0) {
                state.stability = this.config.s0_again;
            } else {
                state.stability = Math.max(
                    this.config.s0_again,
                    Math.floor(state.stability * this.config.lapse_keep / 1000),
                );
            }
            state.state = LEARNING;
            state.step = 0;
            state.streak = 0;
            state.lapses += 1;
            target = this.config.g_wrong;
            reason = `wrong → back after ${Math.max(0, target - 1)} cards`;
        } else if (state.state === UNSEEN) {
            state.stability = this._s0(grade);
            state.state = LEARNING;
            state.step = 1;
            state.streak = 1;
            target = Math.max(
                MIN_NEW_CORRECT_GAP, this._gapFor(state.stability)
            );
            reason = `first correct (${grade}) → back in ${target - 1} cards`;
        } else if (state.state === LEARNING && state.step === 0) {
            state.stability = this._grow(
                state.stability, state.difficulty, elapsed, grade
            );
            state.step = 1;
            state.streak += 1;
            // A small seeded jitter avoids giving every recovered card the
            // exact same return slot, while keeping replays reproducible.
            target = uniformInt(
                this.config.g_step1,
                this.config.g_step1 + this.config.g_step1_jitter,
                this.config.seed,
                [wordId, this.V, state.reps],
            );
            reason = `learning step → back after ${target - 1} cards`;
        } else {
            state.stability = this._grow(
                state.stability, state.difficulty, elapsed, grade
            );
            if (state.state === LEARNING) state.state = REVIEW;
            state.streak += 1;
            const requiredStreak = state.lapses === 0
                ? NEW_STRONG_STREAK
                : this.config.k_strong;
            if (state.streak >= requiredStreak) {
                state.state = STRONG;
                strong = true;
            } else {
                state.state = REVIEW;
                target = this._gapFor(state.stability);
                reason = `review (${grade}) → back in ${target - 1} cards`;
            }
            if (strong) {
                target = this._gapFor(state.stability);
                reason = `${state.streak} in a row → last 75%`;
            }
        }

        this._adjustDifficulty(state, grade);
        state.reps += 1;
        state.lastTs = Number(event.ts);
        if (state.firstTs === null) state.firstTs = Number(event.ts);
        this._recordLatency(wordId, event);
        return [strong, target, reason];
    }

    _volume() {
        if (!this.answerTs.length) return this.config.lambda0;
        let first = this.answerTs[0];
        let last = first;
        for (let index = 1; index < this.answerTs.length; index += 1) {
            const ts = this.answerTs[index];
            if (ts < first) first = ts;
            if (ts > last) last = ts;
        }
        const days = Math.min(
            28, Math.max(1, Math.floor((last - first) / MINUTES_PER_DAY) + 1)
        );
        const start = dayStart(last, this.config.day_offset)
            - (days - 1) * MINUTES_PER_DAY;
        const answers = this.answerTs.filter(
            (ts) => start <= ts && ts <= last
        ).length;
        const volume = Math.floor(
            (answers + 7 * this.config.lambda0) / (days + 7)
        );
        return clamp(volume, 10, 500);
    }

    _gapFor(stability) {
        const interval = intervalMinutes(
            stability, this.config.retention, this.calib
        );
        const gap = Math.floor(interval * this._volume() / MINUTES_PER_DAY);
        const cap = Math.max(25, Math.floor(this.wordIds.length / 4));
        return Math.max(25, Math.min(gap, cap));
    }

    stats(now) {
        now = Number(now);
        const today = dayStart(now, this.config.day_offset);
        let right = 0;
        let wrong = 0;
        for (const event of this.answerRecords) {
            if (today <= event.ts && event.ts < today + MINUTES_PER_DAY) {
                if (event.right) right += 1;
                else wrong += 1;
            }
        }

        let newCount = 0;
        let firstTry = 0;
        let learning = 0;
        let strong = 0;
        let due = 0;
        let newToday = 0;
        for (const [wordId, state] of this.states) {
            if (state.state === UNSEEN) newCount += 1;
            if (SchedulerEngine.isFirstTry(state)) firstTry += 1;
            if (state.state === LEARNING && !SchedulerEngine.isFirstTry(state)) {
                learning += 1;
            }
            if (state.state === STRONG) strong += 1;
            if (this._dueByTime(state, now)) due += 1;
            if (
                state.firstTs !== null
                && today <= state.firstTs
                && state.firstTs < today + MINUTES_PER_DAY
            ) {
                newToday += 1;
            }
        }
        const total = right + wrong;
        return {
            new: newCount,
            first_try: firstTry,
            learning,
            due,
            strong,
            learnt: strong,
            stale: this._barrier(),
            today_right: right,
            today_wrong: wrong,
            today_total: total,
            review_answers_today: Math.max(0, total - newToday),
            new_today: newToday,
            active: learning,
            total_words: this.wordIds.length,
        };
    }

    explain(wordId) {
        return this.reasons.get(Number(wordId)) || "";
    }

    check() {
        const sorted = this.order.slice().sort((a, b) => a - b);
        if (sorted.length !== this.wordIds.length
            || sorted.some((value, index) => value !== this.wordIds[index])) {
            throw new Error("order is not a permutation");
        }
        const overdue = this.order.filter((wordId) => this._overdue(wordId));
        for (let index = 0; index < overdue.length; index += 1) {
            if (this.order[index] !== overdue[index]) {
                throw new Error("overdue prefix is not contiguous");
            }
        }
        for (let index = overdue.length; index < this.order.length; index += 1) {
            if (this._overdue(this.order[index])) {
                throw new Error("overdue card outside the prefix");
            }
        }
        if (this.wordIds.length >= 2 && this.last !== null
            && this.order.length && this.order[0] === this.last) {
            throw new Error("immediate repeat at the front");
        }
    }
}

export function rebuild(
    wordIds,
    config,
    answers,
    timings = null,
    skips = null,
    answerLengths = null,
    promptGroups = null,
) {
    const engine = new SchedulerEngine(
        wordIds, config, answerLengths, promptGroups
    );
    const byOrdinal = new Map();
    for (const skip of skips || []) {
        const [ordinal, wordId, ts, latMs, flags] = skip;
        if (!byOrdinal.has(ordinal)) byOrdinal.set(ordinal, []);
        byOrdinal.get(ordinal).push([ordinal, wordId, ts, latMs, flags]);
    }

    for (let ordinal = 0; ordinal <= answers.length; ordinal += 1) {
        for (const [, wordId, ts, latMs, flags] of byOrdinal.get(ordinal) || []) {
            engine.apply(Event.skip(wordId, ts, latMs, flags));
        }
        if (ordinal < answers.length) {
            const answer = answers[ordinal];
            const timing = timings ? timings.get(ordinal) : null;
            if (!timing) {
                engine.apply(Event.answer(
                    answer.wordId, answer.right, answer.ts
                ));
            } else {
                const [latFirst, latTotal, flags] = timing;
                engine.apply(Event.answer(
                    answer.wordId, answer.right, answer.ts,
                    latFirst, latTotal, flags,
                ));
            }
        }
    }
    return engine;
}
