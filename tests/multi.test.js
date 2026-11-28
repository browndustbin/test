import test from "node:test";
import assert from "node:assert/strict";

import {
    AppClock,
    Trainer,
    matchDefinitions,
} from "../js/trainer.js";
import { SchedulerConfig } from "../js/scheduler.js";
import {
    RECORD_SIZE,
    decodeRecords,
    encodeRecord,
    loadRequireAll,
} from "../js/store.js";

const entries = new Map();
globalThis.localStorage = {
    getItem: (key) => (entries.has(key) ? entries.get(key) : null),
    setItem: (key, value) => entries.set(key, String(value)),
};

class MemoryStore {
    constructor(mode) {
        this.mode = mode;
        this.progress = null;
        this.sidecar = null;
    }

    async readAll() {
        return { progress: this.progress, sidecar: this.sidecar };
    }

    async appendRecord(record) {
        const existing = this.progress || new Uint8Array(0);
        const usable = existing.length - (existing.length % RECORD_SIZE);
        const next = new Uint8Array(usable + RECORD_SIZE);
        next.set(existing.subarray(0, usable));
        next.set(encodeRecord(record.ts, record.wordId, record.right), usable);
        this.progress = next;
    }

    async appendSidecar() {
        throw new Error("unexpected sidecar write");
    }

    async archiveSidecar() {
        return null;
    }
}

const WORDS = [
    { id: 0, de: "das Paar", en: ["pair", "couple"] },
    { id: 1, de: "grau", en: ["grey", "gray"] },
];

function makeTrainer(store, words = WORDS) {
    const clock = new AppClock(new Date(2026, 0, 1, 9, 0, 0));
    const config = SchedulerConfig.fromMapping({ seed: "12345", s_new: 5 });
    return Trainer.create(words, store, config, clock, {
        mode: "de_en",
        multi: true,
    });
}

const answersFor = (card, words = WORDS) => (
    words.find((word) => word.id === card.id).en
);

test("definitions can be typed in any box", () => {
    assert.deepEqual(
        matchDefinitions(["couple", "pair"], ["pair", "couple"]),
        [
            { text: "couple", right: true },
            { text: "pair", right: true },
        ],
    );
    assert.deepEqual(
        matchDefinitions(["gray", "grey"], ["grey", "gray"])
            .map((box) => box.right),
        [true, true],
    );
});

test("a definition is used once per box", () => {
    // Repeating an accepted word leaves the second box wrong, because the
    // card only has one definition it can answer.
    assert.deepEqual(
        matchDefinitions(["pair", "pair"], ["pair", "couple"])
            .map((box) => box.right),
        [true, false],
    );
    assert.deepEqual(
        matchDefinitions(["pair", "pair"], ["pair", "pair"])
            .map((box) => box.right),
        [true, true],
    );
});

test("near misses are not accepted when every definition is required", () => {
    assert.deepEqual(
        matchDefinitions(["hous"], ["house"]).map((box) => box.right),
        [false],
    );
});

test("all-definitions mode moves on only when every box is right", async () => {
    const store = new MemoryStore("de_en");
    const trainer = await makeTrainer(store);
    const card = trainer.start().card;
    assert.equal(card.box_count, 2);

    const result = await trainer.submit(
        card.id, answersFor(card).slice().reverse()
    );
    assert.equal(result.outcome, "right");
    assert.deepEqual(
        result.box_results.map((box) => box.right),
        [true, true],
    );
    assert.equal(result.display_answer, answersFor(card).join("\n"));
    assert.equal(store.progress.length, RECORD_SIZE);
    assert.equal(decodeRecords(store.progress)[0].right, true);
});

test("a wrong box is logged wrong and marked in the result", async () => {
    const store = new MemoryStore("de_en");
    const trainer = await makeTrainer(store);
    const card = trainer.start().card;
    const answers = answersFor(card);

    const result = await trainer.submit(card.id, [answers[0], answers[0]]);
    assert.equal(result.outcome, "wrong");
    assert.deepEqual(
        result.box_results.map((box) => box.right),
        [true, false],
    );
    assert.equal(decodeRecords(store.progress)[0].right, false);
});

test("each array element is a separate definition box", async () => {
    const store = new MemoryStore("de_en");
    const words = [{ id: 0, de: "faveo", en: ["favour", "support"] }];
    const trainer = await makeTrainer(store, words);
    const card = trainer.start().card;
    assert.equal(card.box_count, 2);

    const result = await trainer.submit(card.id, ["support", "favour"]);
    assert.equal(result.outcome, "right");
    assert.deepEqual(result.correct_answers, ["favour", "support"]);
    assert.equal(result.display_answer, "favour\nsupport");
});

test("a comma inside one element stays one definition box", async () => {
    const store = new MemoryStore("de_en");
    const words = [{ id: 0, de: "faveo", en: ["favour, support"] }];
    const trainer = await makeTrainer(store, words);
    const card = trainer.start().card;
    assert.equal(card.box_count, 1);

    const result = await trainer.submit(card.id, ["favour, support"]);
    assert.equal(result.outcome, "right");
    assert.deepEqual(result.correct_answers, ["favour, support"]);
});

test("single-answer mode accepts any definition element", async () => {
    const store = new MemoryStore("de_en");
    const words = [{ id: 0, de: "de/d'", en: ["some", "any"] }];
    const trainer = await makeTrainer(store, words);
    trainer.setConfig({ require_all: 0 });
    const card = trainer.start().card;
    assert.equal(card.box_count, undefined);

    const single = await trainer.submit(card.id, "any");
    assert.equal(single.outcome, "right");
});

test("blank or missing boxes are refused without logging", async () => {
    const store = new MemoryStore("de_en");
    const trainer = await makeTrainer(store);
    const card = trainer.start().card;
    const answers = answersFor(card);

    const blank = await trainer.submit(card.id, [answers[0], "   "]);
    assert.equal(blank.ok, false);
    const missing = await trainer.submit(card.id, [answers[0]]);
    assert.equal(missing.ok, false);
    assert.equal(store.progress, null);
});

test("require-all is a saved setting and changes the card format", async () => {
    const store = new MemoryStore("de_en");
    const trainer = await makeTrainer(store);
    assert.equal(trainer.getConfig().require_all, true);
    assert.equal(trainer.start().card.box_count, 2);

    const off = trainer.setConfig({ require_all: 0 });
    assert.equal(off.ok, true);
    assert.equal(off.require_all, false);
    assert.equal(trainer.getConfig().require_all, false);
    assert.equal(trainer.start().card.box_count, undefined);
    assert.equal(loadRequireAll("de_en", true), false);

    const on = trainer.setConfig({ require_all: 1 });
    assert.equal(on.require_all, true);
    assert.equal(trainer.start().card.box_count, 2);
    assert.equal(loadRequireAll("de_en", false), true);
});
