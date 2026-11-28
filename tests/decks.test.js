import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { check, normalize } from "../js/checker.js";

const MAX_WORD_ID = 0x7fff;

// Mirror of the practice directions in app.js: each deck names its prompt
// field and its answer list.
const DECKS = {
    de_en: { file: "de_en/words.json", prompt: "de", answers: "en" },
    en_de: { file: "en_de/words.json", prompt: "prompt", answers: "answers" },
    de_multi: { file: "de_multi/words.json", prompt: "prompt", answers: "answers" },
    fr_en: { file: "fr_en/words.json", prompt: "fr", answers: "en" },
    la_en: { file: "la_en/words.json", prompt: "la", answers: "en" },
};

const loadDeck = (file) => JSON.parse(readFileSync(
    new URL(`../data/${file}`, import.meta.url), "utf8"
));

// Definitions are stored one per array element.  A comma inside parentheses
// is part of an explanatory note, not a separator.
function commaParts(text) {
    const parts = [];
    let current = "";
    let depth = 0;
    for (const character of text) {
        if (character === "(") depth += 1;
        else if (character === ")" && depth > 0) depth -= 1;
        if (character === "," && depth === 0) {
            parts.push(current);
            current = "";
        } else {
            current += character;
        }
    }
    parts.push(current);
    return parts;
}

const BARE_TO_ALLOWED = new Set([
    "to and fro",
    "to them (indirect obj)",
    "to where?",
]);

// The article is grammatically required in these fixed names/phrases, so it
// stays outside the optional-article parentheses.
const REQUIRED_ARTICLE_ANSWERS = new Set([
    "die Nase voll haben",
    "die Schweiz",
    "das Rote Kreuz",
]);

for (const [mode, deck] of Object.entries(DECKS)) {
    test(`${mode} deck is well formed`, () => {
        const words = loadDeck(deck.file);
        assert.ok(Array.isArray(words) && words.length > 0, `${mode} is empty`);
        words.forEach((word, index) => {
            assert.equal(word.id, index, `${mode} id ${word.id} at ${index}`);
            assert.ok(word.id >= 0 && word.id <= MAX_WORD_ID);

            const prompt = word[deck.prompt];
            assert.equal(typeof prompt, "string", `${mode} #${index} prompt`);
            assert.ok(prompt.trim().length > 0, `${mode} #${index} empty prompt`);

            const answers = word[deck.answers];
            assert.ok(
                Array.isArray(answers) && answers.length > 0,
                `${mode} #${index} has no answers`
            );
            for (const answer of answers) {
                assert.equal(typeof answer, "string");
                assert.ok(answer.trim().length > 0);
                assert.ok(
                    normalize(answer).length > 0,
                    `${mode} #${index} definition is only a note: ${answer}`,
                );
                assert.equal(
                    commaParts(answer).length,
                    1,
                    `${mode} #${index} has comma-separated definitions: ${answer}`,
                );
                if (/^to\s+/i.test(answer)) {
                    assert.ok(
                        BARE_TO_ALLOWED.has(answer),
                        `${mode} #${index} has a bare infinitive to: ${answer}`,
                    );
                }
                if (mode === "en_de" || (
                    mode === "de_multi" && word.direction === "en_de"
                )) {
                    const hasBareArticle = /^(der|die|das)\s+[A-ZÄÖÜ]/u
                        .test(answer);
                    assert.ok(
                        !hasBareArticle || REQUIRED_ARTICLE_ANSWERS.has(answer),
                        `${mode} #${index} has a bare article: ${answer}`,
                    );
                }
            }
            const folded = answers.map((answer) => answer.toLowerCase());
            assert.equal(new Set(folded).size, folded.length);
        });
    });
}

test("multi deck is exactly half in each direction", () => {
    const german = loadDeck(DECKS.de_en.file);
    const reverse = loadDeck(DECKS.en_de.file);
    const words = loadDeck(DECKS.de_multi.file);
    const germanIds = new Set(german.map((word) => word.id));
    const reverseIds = new Set(reverse.map((word) => word.id));
    const counts = { de_en: 0, en_de: 0 };
    const directIds = new Set();

    assert.equal(words.length, german.length * 2);
    for (const word of words) {
        assert.ok(word.direction in counts, `bad direction ${word.direction}`);
        counts[word.direction] += 1;
        assert.equal(
            word.answer_language,
            word.direction === "de_en" ? "English" : "German"
        );
        assert.ok(germanIds.has(word.german_id), `bad german id ${word.german_id}`);
        if (word.direction === "de_en") {
            assert.equal(word.source_mode, "de_en");
            assert.equal(word.source_id, word.german_id);
            directIds.add(word.german_id);
        } else {
            assert.equal(word.source_mode, "en_de");
            assert.ok(reverseIds.has(word.source_id), `bad reverse id ${word.source_id}`);
        }
    }

    assert.equal(counts.de_en, german.length);
    assert.equal(counts.en_de, german.length);
    assert.equal(directIds.size, german.length);

    const reverseWords = new Set(
        words.filter((word) => word.direction === "en_de")
            .map((word) => word.german_id)
    );
    assert.ok(reverseWords.size > 2000, "multi deck lost most reverse coverage");
});

test("english to german entries point back at german ids", () => {
    const german = new Set(loadDeck(DECKS.de_en.file).map((word) => word.id));
    for (const word of loadDeck(DECKS.en_de.file)) {
        assert.ok(Array.isArray(word.source_ids) && word.source_ids.length > 0);
        for (const id of word.source_ids) assert.ok(german.has(id));
    }
});

test("verb translations are separate definitions with optional to", () => {
    const word = loadDeck(DECKS.de_en.file).find((entry) => entry.id === 2681);
    assert.deepEqual(word.en, ["(to) be injured", "(to) get injured"]);
});

test("ICE accepts its related definitions", () => {
    const word = loadDeck(DECKS.de_en.file).find((entry) => entry.id === 1807);
    for (const answer of [
        "fast long-distance train",
        "high-speed train",
        "intercity express",
        "express train",
    ]) {
        assert.equal(check(answer, word.en).outcome, "right", answer);
    }
});

test("multi cards mirror their source definitions", () => {
    const german = new Map(
        loadDeck(DECKS.de_en.file).map((word) => [word.id, word])
    );
    const reverse = new Map(
        loadDeck(DECKS.en_de.file).map((word) => [word.id, word])
    );
    for (const word of loadDeck(DECKS.de_multi.file)) {
        const source = word.direction === "de_en"
            ? german.get(word.source_id)
            : reverse.get(word.source_id);
        assert.ok(source, `missing source for multi #${word.id}`);
        assert.equal(
            word.prompt,
            word.direction === "de_en" ? source.de : source.prompt,
        );
        assert.deepEqual(
            word.answers,
            word.direction === "de_en" ? source.en : source.answers,
        );
    }
});
