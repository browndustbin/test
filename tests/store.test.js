import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
    decodeRecords,
    decodeSidecar,
    encodeRecord,
    encodeSkip,
    encodeTiming,
    loadConfig,
    loadRequireAll,
    loadSoundEnabled,
    loadVolume,
    saveConfig,
    saveRequireAll,
    saveSoundEnabled,
    saveVolume,
    sidecarHeader,
} from "../js/store.js";
import { SchedulerConfig } from "../js/scheduler.js";

const fixture = JSON.parse(readFileSync(
    new URL("./fixtures/reference.json", import.meta.url), "utf8"
));

const toHex = (bytes) => Buffer.from(bytes).toString("hex");
const fromHex = (text) => new Uint8Array(Buffer.from(text, "hex"));

test("answer records keep the six-byte desktop format", () => {
    const record = { ts: 123456789, wordId: 300, right: true };
    const bytes = encodeRecord(record.ts, record.wordId, record.right);
    assert.equal(toHex(bytes), fixture.codec.record_hex);
    assert.deepEqual(decodeRecords(bytes), [record]);
});

test("timing and skip records are byte-identical", () => {
    assert.equal(
        toHex(encodeTiming(
            0,
            { ts: 7, wordId: 300, right: true },
            900,
            1000,
            0,
        )),
        fixture.codec.timing_hex,
    );
    assert.equal(
        toHex(encodeSkip(2, 42, 7, 400, 0)),
        fixture.codec.skip_hex,
    );
});

test("torn records are ignored", () => {
    const bytes = encodeRecord(10, 1, true);
    assert.deepEqual(decodeRecords(bytes), [
        { ts: 10, wordId: 1, right: true },
    ]);
    const torn = new Uint8Array([...bytes, 1, 2, 3]);
    assert.deepEqual(decodeRecords(torn), [
        { ts: 10, wordId: 1, right: true },
    ]);
});

test("the sidecar decodes and validates exactly like Python", () => {
    const sidecar = fixture.codec.sidecar;
    const answers = sidecar.answers.map((answer) => ({
        ts: answer.ts,
        wordId: answer.word_id,
        right: answer.right,
    }));
    const result = decodeSidecar(
        fromHex(sidecar.raw_hex),
        answers,
        [...Array(400).keys()],
    );
    assert.equal(result.invalid, sidecar.decoded.invalid);
    assert.equal(result.stale, sidecar.decoded.stale);
    const timings = Object.fromEntries([...result.timings].sort((a, b) => a[0] - b[0]));
    for (const timing of Object.values(timings)) {
        timing.word_id = timing.wordId;
        timing.lat_first_ms = timing.latFirstMs;
        timing.lat_total_ms = timing.latTotalMs;
        delete timing.wordId;
        delete timing.latFirstMs;
        delete timing.latTotalMs;
    }
    assert.deepEqual(timings, sidecar.decoded.timings);
    const skips = result.skips.map((skip) => ({
        ordinal: skip.ordinal,
        word_id: skip.wordId,
        ts: skip.ts,
        lat_first_ms: skip.latFirstMs,
        lat_total_ms: skip.latTotalMs,
        flags: skip.flags,
    }));
    assert.deepEqual(skips, sidecar.decoded.skips);
});

test("a sidecar with no answer log is stale", () => {
    const bytes = new Uint8Array([
        ...sidecarHeader(0),
        ...encodeTiming(0, { ts: 1, wordId: 0, right: true }, 500, 500),
    ]);
    assert.equal(decodeSidecar(bytes, [], [0]).stale, true);
});

test("scheduler settings are stored per practice direction", () => {
    const entries = new Map();
    const storage = {
        getItem: (key) => (entries.has(key) ? entries.get(key) : null),
        setItem: (key, value) => entries.set(key, value),
    };
    const base = new SchedulerConfig().toDict();
    saveConfig("de_en", { ...base, k_strong: 3 }, storage);
    saveConfig("fr_en", { ...base, k_strong: 7 }, storage);

    assert.equal(loadConfig("de_en", SchedulerConfig, storage).k_strong, 3);
    assert.equal(loadConfig("fr_en", SchedulerConfig, storage).k_strong, 7);
    // A direction that was never changed keeps the defaults.
    assert.equal(
        loadConfig("la_en", SchedulerConfig, storage).k_strong,
        new SchedulerConfig().k_strong
    );
    assert.deepEqual([...entries.keys()].sort(), [
        "vtp7:config:de_en",
        "vtp7:config:fr_en",
    ]);
});

test("require-all is stored per direction with a default", () => {
    const entries = new Map();
    const storage = {
        getItem: (key) => (entries.has(key) ? entries.get(key) : null),
        setItem: (key, value) => entries.set(key, String(value)),
    };

    // Nothing saved yet: the caller's per-mode default wins.
    assert.equal(loadRequireAll("la_en", true, storage), true);
    assert.equal(loadRequireAll("de_en", false, storage), false);

    saveRequireAll("la_en", false, storage);
    saveRequireAll("fr_en", true, storage);
    assert.equal(loadRequireAll("la_en", true, storage), false);
    assert.equal(loadRequireAll("fr_en", false, storage), true);
    assert.deepEqual([...entries.keys()].sort(), [
        "vtp7:require-all:fr_en",
        "vtp7:require-all:la_en",
    ]);
});

test("card volume is global and clamped to the supported range", () => {
    const entries = new Map();
    const storage = {
        getItem: (key) => (entries.has(key) ? entries.get(key) : null),
        setItem: (key, value) => entries.set(key, String(value)),
    };

    assert.equal(loadVolume(storage), 1);
    saveVolume(1.5, storage);
    assert.equal(loadVolume(storage), 1.5);
    assert.equal(entries.get("vtp7:volume"), "1.5");

    saveVolume(9, storage);
    assert.equal(loadVolume(storage), 2);
    saveVolume(-1, storage);
    assert.equal(loadVolume(storage), 0);

    entries.set("vtp7:volume", "not a number");
    assert.equal(loadVolume(storage), 1);
});

test("card audio is stored per direction and starts off", () => {
    const entries = new Map();
    const storage = {
        getItem: (key) => (entries.has(key) ? entries.get(key) : null),
        setItem: (key, value) => entries.set(key, String(value)),
    };

    assert.equal(loadSoundEnabled("de_en", storage), false);
    saveSoundEnabled("de_en", true, storage);
    saveSoundEnabled("fr_en", false, storage);

    assert.equal(loadSoundEnabled("de_en", storage), true);
    assert.equal(loadSoundEnabled("fr_en", storage), false);
    assert.equal(loadSoundEnabled("la_en", storage), false);
    assert.deepEqual([...entries.keys()].sort(), [
        "vtp7:sound:de_en",
        "vtp7:sound:fr_en",
    ]);
});
