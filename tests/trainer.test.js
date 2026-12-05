import test from "node:test";
import assert from "node:assert/strict";

import {
    AppClock,
    Trainer,
} from "../js/trainer.js";
import { SchedulerConfig } from "../js/scheduler.js";
import {
    RECORD_SIZE,
    SIDECAR_RECORD_SIZE,
    SIDECAR_HEADER_SIZE,
    decodeRecords,
    encodeRecord,
    encodeSkip,
    encodeTiming,
    loadConfig,
    sidecarHeader,
} from "../js/store.js";

const storage = new Map();
globalThis.localStorage = {
    getItem: (key) => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: (key) => storage.delete(key),
};

class MemoryStore {
    constructor(mode) {
        this.mode = mode;
        this.progress = null;
        this.sidecar = null;
        this.archived = [];
    }

    async readAll() {
        return { progress: this.progress, sidecar: this.sidecar };
    }

    async writeFiles(progress, sidecar = null) {
        this.progress = progress;
        this.sidecar = sidecar;
    }

    async appendRecord(record) {
        const existing = this.progress || new Uint8Array(0);
        const usable = existing.length - (existing.length % RECORD_SIZE);
        const next = new Uint8Array(usable + RECORD_SIZE);
        next.set(existing.subarray(0, usable));
        next.set(encodeRecord(record.ts, record.wordId, record.right), usable);
        this.progress = next;
    }

    async appendSidecar(bytes, creationMinute) {
        const existing = this.sidecar && this.sidecar.length >= SIDECAR_HEADER_SIZE
            ? this.sidecar
            : sidecarHeader(creationMinute);
        const complete = SIDECAR_HEADER_SIZE + Math.floor(
            (existing.length - SIDECAR_HEADER_SIZE) / SIDECAR_RECORD_SIZE
        ) * SIDECAR_RECORD_SIZE;
        const next = new Uint8Array(complete + bytes.length);
        next.set(existing.subarray(0, complete));
        next.set(bytes, complete);
        this.sidecar = next;
    }

    async backupFiles() {
        return { progress: this.progress, sidecar: this.sidecar };
    }

    async importFiles(progress, sidecar, stamp) {
        const archived = this.progress || this.sidecar
            ? `progress-import-${stamp}` : null;
        if (this.progress) this.archived.push(`progress-import-${stamp}.bin`);
        if (this.sidecar) this.archived.push(`progress-import-${stamp}.bin.tsc`);
        this.progress = progress;
        this.sidecar = sidecar;
        return archived;
    }

    async archiveSidecar(stamp) {
        if (!this.sidecar) return null;
        this.archived.push(`sidecar-${stamp}`);
        this.sidecar = null;
        return "sidecar";
    }

    async archiveAndClear(stamp) {
        if (!this.progress && !this.sidecar) return null;
        if (this.progress) this.archived.push(`progress-reset-${stamp}.bin`);
        this.progress = null;
        this.sidecar = null;
        return `progress-reset-${stamp}.bin`;
    }
}

const WORDS = [
    { id: 0, de: "Haus", en: ["house"] },
    { id: 1, de: "Auto", en: ["car"] },
    { id: 2, de: "Buch", en: ["book"] },
];

function makeTrainer(store = new MemoryStore("de_en"), words = WORDS) {
    const clock = new AppClock(new Date(2026, 0, 1, 9, 0, 0));
    const config = SchedulerConfig.fromMapping({ seed: "12345", s_new: 5 });
    return Trainer.create(words, store, config, clock, { mode: "de_en" });
}

function answerFor(card, words = WORDS) {
    return words.find((word) => word.id === card.id).en[0];
}

test("multi cards carry their answer language and German recording id", async () => {
    const store = new MemoryStore("de_multi");
    const words = [{
        id: 0,
        prompt: "Haus",
        answers: ["house"],
        direction: "de_en",
        answer_language: "English",
        german_id: 3,
    }];
    const clock = new AppClock(new Date(2026, 0, 1, 9, 0, 0));
    const config = SchedulerConfig.fromMapping({ seed: "12345" });
    const trainer = await Trainer.create(words, store, config, clock, {
        mode: "de_multi",
        promptKey: "prompt",
        answerKey: "answers",
    });
    const card = trainer.start().card;
    assert.equal(card.direction, "de_en");
    assert.equal(card.answer_language, "English");
    assert.equal(card.german_id, 3);
});

test("the top-bar summary counts every wrong answer in the log", () => {
    const progress = Trainer.progress(
        { today_right: 0, today_total: 0 },
        [
            { ts: 1, wordId: 0, right: false },
            { ts: 2, wordId: 0, right: true },
            { ts: 3, wordId: 1, right: false },
            { ts: 5000, wordId: 1, right: true },
        ],
    );
    assert.deepEqual(progress, {
        right: 2,
        total: 4,
        wrong: 2,
        percent: 50,
    });
});

test("answers are written, replayed and counted", async () => {
    const store = new MemoryStore("de_en");
    const trainer = await makeTrainer(store);
    const started = trainer.start();
    assert.equal(started.ok, true);
    assert.ok(started.card);

    const result = await trainer.submit(
        started.card.id, answerFor(started.card), 700, 900, 0
    );
    assert.equal(result.outcome, "right");
    assert.equal(result.typo_answers, null);
    assert.equal(result.stats.today_right, 1);
    assert.equal(store.progress.length, RECORD_SIZE);
    assert.deepEqual(decodeRecords(store.progress), [
        { ts: trainer.clock.minutes(), wordId: started.card.id, right: true },
    ]);

    const reloaded = await makeTrainer(store);
    assert.equal(reloaded.stats().stats.today_right, 1);
});

test("the first typo is retried and the second is logged wrong", async () => {
    const store = new MemoryStore("de_en");
    const words = [{ id: 0, de: "Haus", en: ["house"] }];
    const trainer = await makeTrainer(store, words);
    const card = trainer.start().card;
    const answer = answerFor(card, words);

    const typo = answer.slice(0, -1);
    const first = await trainer.submit(card.id, typo, 700, 900, 0);
    assert.equal(first.outcome, "typo");
    assert.equal(first.typo_answers, null);
    assert.equal(store.progress, null);

    const second = await trainer.submit(card.id, typo, 700, 900, 0);
    assert.equal(second.outcome, "wrong");
    assert.deepEqual(second.typo_answers, [typo]);
    assert.equal(store.progress.length, RECORD_SIZE);
    assert.equal(decodeRecords(store.progress)[0].right, false);
});

test("skips are durable and replay into the sidecar", async () => {
    const store = new MemoryStore("de_en");
    const trainer = await makeTrainer(store);
    const card = trainer.start().card;
    await trainer.submit(card.id, answerFor(card), 700, 900, 0);
    const skipped = trainer.start().card;
    const result = await trainer.skip(skipped.id, 350, 0);
    assert.equal(result.ok, true);
    assert.ok(store.sidecar.length >= SIDECAR_HEADER_SIZE + SIDECAR_RECORD_SIZE);

    const reloaded = await makeTrainer(store);
    assert.equal(reloaded.sidecar.skips.length, 1);
    assert.equal(reloaded.sidecar.skips[0].wordId, skipped.id);
});

test("reset archives the log and starts a fresh order", async () => {
    const store = new MemoryStore("de_en");
    const trainer = await makeTrainer(store);
    const card = trainer.start().card;
    await trainer.submit(card.id, answerFor(card), 700, 900, 0);

    const result = await trainer.reset();
    assert.equal(result.ok, true);
    assert.match(result.archived, /^progress-reset-.*\.bin$/);
    assert.equal(store.progress, null);
    assert.equal(trainer.records.length, 0);
    assert.equal(store.archived.length, 1);
});

test("settings are saved and the order is rebuilt", async () => {
    const store = new MemoryStore("de_en");
    const trainer = await makeTrainer(store);
    const result = trainer.setConfig({ s_new: 33, retention: 850 });
    assert.equal(result.ok, true);
    assert.equal(trainer.config.s_new, 33);
    assert.equal(trainer.config.retention, 850);
    assert.equal(trainer.engine.order.length, WORDS.length);

    const stored = loadConfig("de_en", SchedulerConfig);
    assert.equal(stored.s_new, 33);
    assert.equal(stored.retention, 850);
});

test("backup returns the binary files for download", async () => {
    const store = new MemoryStore("de_en");
    const trainer = await makeTrainer(store);
    const card = trainer.start().card;
    await trainer.submit(card.id, answerFor(card), 700, 900, 0);

    const result = await trainer.backup();
    assert.equal(result.ok, true);
    assert.equal(result.files.length, 2);
    assert.match(result.files[0].name, /^progress-.*\.bin$/);
    assert.match(result.files[1].name, /^progress-.*\.bin\.tsc$/);
    assert.ok(result.files[0].bytes instanceof Uint8Array);
    assert.ok(result.files[1].bytes instanceof Uint8Array);
});

test("a sync snapshot carries records, config and require-all", async () => {
    const store = new MemoryStore("de_en");
    const trainer = await makeTrainer(store);
    const card = trainer.start().card;
    await trainer.submit(card.id, answerFor(card), 700, 900, 0);
    trainer.setConfig({ s_new: 7 });

    const snapshot = trainer.syncSnapshot();
    assert.equal(snapshot.ok, true);
    assert.equal(snapshot.mode, "de_en");
    assert.equal(snapshot.records.length, 1);
    assert.equal(snapshot.records[0].wordId, card.id);
    assert.deepEqual(snapshot.wordIds, WORDS.map((word) => word.id));
    assert.equal(snapshot.sidecar.timings.length, 1);
    assert.equal(snapshot.sidecar.timings[0].ordinal, 0);
    assert.equal(snapshot.config.s_new, 7);
    assert.equal(typeof snapshot.config.seed, "string");
    assert.equal(snapshot.require_all, false);
});

test("synced progress replaces the log and applies remote settings", async () => {
    const store = new MemoryStore("de_en");
    const trainer = await makeTrainer(store);
    const bytes = new Uint8Array(RECORD_SIZE * 2);
    bytes.set(encodeRecord(100, 0, true), 0);
    bytes.set(encodeRecord(101, 1, false), RECORD_SIZE);

    const result = await trainer.applySyncedProgress(bytes, {
        config: { ...trainer.getConfig().config, s_new: 9 },
        require_all: true,
    });
    assert.equal(result.ok, true);
    assert.equal(trainer.records.length, 2);
    assert.deepEqual(decodeRecords(store.progress), [
        { ts: 100, wordId: 0, right: true },
        { ts: 101, wordId: 1, right: false },
    ]);
    assert.equal(store.sidecar, null);
    assert.equal(trainer.config.s_new, 9);
    assert.equal(trainer.multi, true);
    assert.equal(result.card.box_count, 1);
});

test("synced progress restores timing and skip data", async () => {
    const store = new MemoryStore("de_en");
    const trainer = await makeTrainer(store);
    const progress = encodeRecord(100, 0, true);
    const sidecar = new Uint8Array(
        SIDECAR_HEADER_SIZE + SIDECAR_RECORD_SIZE * 2
    );
    sidecar.set(sidecarHeader(100), 0);
    sidecar.set(
        encodeTiming(0, { ts: 100, wordId: 0, right: true }, 500, 700),
        SIDECAR_HEADER_SIZE,
    );
    sidecar.set(
        encodeSkip(1, 1, 101, 200),
        SIDECAR_HEADER_SIZE + SIDECAR_RECORD_SIZE,
    );

    const result = await trainer.applySyncedProgress(progress, null, sidecar);
    assert.equal(result.ok, true);
    assert.equal(trainer.sidecar.timings.size, 1);
    assert.equal(trainer.sidecar.timings.get(0).latTotalMs, 700);
    assert.equal(trainer.sidecar.skips.length, 1);
    assert.equal(trainer.sidecar.skips[0].wordId, 1);
    assert.deepEqual(store.sidecar, sidecar);
});

test("a synced log from another deck is rejected", async () => {
    const store = new MemoryStore("de_en");
    const trainer = await makeTrainer(store);
    const before = trainer.records.length;
    const result = await trainer.applySyncedProgress(
        encodeRecord(100, 99, true), null
    );
    assert.equal(result.ok, false);
    assert.match(result.error, /different deck/);
    assert.equal(trainer.records.length, before);
    assert.equal(store.progress, null);
});

test("an imported log replaces the current progress", async () => {
    const store = new MemoryStore("de_en");
    const trainer = await makeTrainer(store);
    const card = trainer.start().card;
    await trainer.submit(card.id, answerFor(card), 700, 900, 0);

    const bytes = new Uint8Array(RECORD_SIZE * 2);
    bytes.set(encodeRecord(100, 0, true), 0);
    bytes.set(encodeRecord(101, 1, false), RECORD_SIZE);
    const result = await trainer.importBackup(bytes);

    assert.equal(result.ok, true);
    assert.equal(result.imported, 2);
    assert.match(result.archived, /^progress-import-/);
    assert.equal(trainer.records.length, 2);
    assert.deepEqual(trainer.records[1], { ts: 101, wordId: 1, right: false });
    assert.equal(store.progress, bytes);
    assert.ok(store.archived.includes(`${result.archived}.bin`));
    assert.equal(trainer.engine.order.length, WORDS.length);
});

test("an imported timing sidecar is decoded", async () => {
    const store = new MemoryStore("de_en");
    const trainer = await makeTrainer(store);
    const progress = encodeRecord(100, 0, true);
    const sidecar = new Uint8Array(SIDECAR_HEADER_SIZE + SIDECAR_RECORD_SIZE);
    sidecar.set(sidecarHeader(100), 0);
    sidecar.set(
        encodeTiming(0, { ts: 100, wordId: 0, right: true }, 500, 700),
        SIDECAR_HEADER_SIZE,
    );

    const result = await trainer.importBackup(progress, sidecar);
    assert.equal(result.ok, true);
    assert.equal(trainer.sidecar.timings.size, 1);
    assert.equal(trainer.sidecar.timings.get(0).latTotalMs, 700);
});

test("an old config.json restores scheduler settings and seed", async () => {
    const store = new MemoryStore("de_en");
    const trainer = await makeTrainer(store);
    const progress = encodeRecord(100, 0, true);
    const configText = '{"seed": 10520999845909989376, "g_wrong": 8, '
        + '"g_step1": 35, "k_strong": 3, "l_max": 6, "retention": 850, '
        + '"s_new": 20}';
    storage.delete("vtp7:config:de_en");
    storage.delete("vtp7:require-all:de_en");

    const result = await trainer.importBackup(progress, null, configText);
    assert.equal(result.ok, true);
    assert.equal(result.config_imported, true);
    assert.equal(trainer.config.seed.toString(), "10520999845909989376");
    assert.equal(trainer.config.g_wrong, 8);
    assert.equal(trainer.config.k_strong, 3);
    assert.equal(trainer.config.l_max, 6);
    const saved = loadConfig("de_en", SchedulerConfig);
    assert.equal(saved.seed.toString(), "10520999845909989376");
    assert.equal(saved.k_strong, 3);
    assert.equal(saved.l_max, 6);

    storage.delete("vtp7:config:de_en");
    storage.delete("vtp7:require-all:de_en");
});

test("an import from another deck is rejected without touching progress", async () => {
    const store = new MemoryStore("de_en");
    const trainer = await makeTrainer(store);
    const before = trainer.records.length;

    const result = await trainer.importBackup(encodeRecord(10, 99, true));
    assert.equal(result.ok, false);
    assert.match(result.error, /different direction|deck/);

    const partial = await trainer.importBackup(new Uint8Array([1, 2, 3]));
    assert.equal(partial.ok, false);
    assert.equal(trainer.records.length, before);
    assert.equal(store.progress, null);
});
