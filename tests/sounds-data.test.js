import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";

const soundDir = new URL("../data/de_en/sounds/", import.meta.url);
const loadJson = (path) => JSON.parse(
    readFileSync(new URL(path, import.meta.url), "utf8")
);

const german = loadJson("../data/de_en/words.json");
const multi = loadJson("../data/de_multi/words.json");
const payload = JSON.parse(readFileSync(new URL("index.json", soundDir), "utf8"));
const index = Array.isArray(payload) ? payload : payload.ids;

test("every German word has an indexed, non-empty recording", () => {
    assert.ok(Array.isArray(index));
    assert.deepEqual(index, german.map((word) => word.id));

    const names = new Set(
        readdirSync(soundDir).filter((name) => name.endsWith(".mp3"))
    );
    assert.equal(names.size, german.length);
    for (const word of german) {
        const name = `${String(word.id).padStart(4, "0")}.mp3`;
        assert.ok(names.has(name), `missing ${name}`);
        assert.ok(
            statSync(new URL(name, soundDir)).size > 0,
            `empty ${name}`,
        );
    }
});

test("the German half of the mixed deck maps to recorded ids", () => {
    const recorded = new Set(index);
    const direct = multi.filter((word) => word.direction === "de_en");
    assert.equal(direct.length, german.length);
    for (const word of direct) {
        assert.ok(
            recorded.has(word.german_id),
            `mixed card ${word.id} has no recording for ${word.german_id}`,
        );
    }
});
