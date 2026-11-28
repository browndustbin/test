import test from "node:test";
import assert from "node:assert/strict";

import {
    cardSoundId,
    hasSound,
    loadSoundIndex,
    parseSoundIndex,
    soundFileName,
    soundUrl,
} from "../js/sounds.js";

test("recordings are named by zero-padded card id", () => {
    assert.equal(soundFileName(0), "0000.mp3");
    assert.equal(soundFileName(42), "0042.mp3");
    assert.equal(soundFileName(2684), "2684.mp3");
    assert.equal(soundFileName(12345), "12345.mp3");
    assert.equal(soundFileName(-1), null);
    assert.equal(soundFileName(1.5), null);
    assert.equal(soundFileName(null), null);
    assert.equal(soundFileName(undefined), null);
});

test("recording URLs join the direction's sound directory", () => {
    assert.equal(
        soundUrl("data/de_en/sounds", 7),
        "data/de_en/sounds/0007.mp3",
    );
    assert.equal(
        soundUrl("data/de_en/sounds/", 7),
        "data/de_en/sounds/0007.mp3",
    );
    assert.equal(soundUrl("", 7), null);
});

test("a sound index keeps only valid card ids", () => {
    assert.deepEqual([...parseSoundIndex([0, "2", -1, 2.5, "x"])], [0, 2]);
    assert.deepEqual([...parseSoundIndex({ ids: [5] })], [5]);
    assert.equal(parseSoundIndex({ ids: "5" }), null);
    assert.equal(parseSoundIndex(null), null);
});

test("only indexed cards report a recording", () => {
    assert.equal(hasSound({ available: true, ids: new Set([3]) }, 3), true);
    assert.equal(hasSound({ available: true, ids: new Set([3]) }, 4), false);
    assert.equal(hasSound({ available: true, ids: null }, 4), true);
    assert.equal(hasSound({ available: false, ids: null }, 4), false);
});

test("mixed German cards use the German recording id", () => {
    const mixed = { soundId: "german_id", soundDirections: ["de_en"] };
    assert.equal(
        cardSoundId({ id: 2, direction: "de_en", german_id: 1 }, mixed),
        1,
    );
    assert.equal(
        cardSoundId({ id: 1, direction: "en_de", german_id: 0 }, mixed),
        null,
    );
    assert.equal(cardSoundId({ id: 0 }, null), 0);
    assert.equal(cardSoundId({ id: 2, german_id: 1 }, {}), 2);
    assert.equal(cardSoundId({ id: 2, direction: "de_en" }, mixed), null);
    assert.equal(cardSoundId(null, mixed), null);
});

test("loadSoundIndex prefers an index manifest", async () => {
    const calls = [];
    const fetchImpl = async (url, options = {}) => {
        calls.push([url, options]);
        if (url.endsWith("/index.json")) {
            return { ok: true, json: async () => [1, 3] };
        }
        return { ok: false };
    };

    const index = await loadSoundIndex("data/de_en/sounds/", fetchImpl);
    assert.equal(index.available, true);
    assert.deepEqual([...index.ids], [1, 3]);
    assert.equal(calls.length, 1);
});

test("loadSoundIndex probes 0000.mp3 when there is no manifest", async () => {
    const calls = [];
    const fetchImpl = async (url, options = {}) => {
        calls.push({ url, options });
        if (url.endsWith("/index.json")) return { ok: false };
        return { ok: url.endsWith("/0000.mp3") };
    };

    const index = await loadSoundIndex("data/fr_en/sounds", fetchImpl);
    assert.equal(index.available, true);
    assert.equal(index.ids, null);
    assert.deepEqual(calls.map((call) => call.url), [
        "data/fr_en/sounds/index.json",
        "data/fr_en/sounds/0000.mp3",
    ]);
    assert.equal(calls[1].options.method, "HEAD");
});

test("loadSoundIndex treats a missing directory as no audio", async () => {
    const index = await loadSoundIndex(
        "data/la_en/sounds",
        async () => ({ ok: false }),
    );
    assert.equal(index.available, false);
    assert.equal(index.ids, null);
});

test("loadSoundIndex skips fetch for a direction without sounds", async () => {
    let called = false;
    const index = await loadSoundIndex(undefined, async () => {
        called = true;
        return { ok: true };
    });
    assert.equal(index.available, false);
    assert.equal(called, false);
});
