import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const MAX_WORD_ID = 0x7fff;

// Mirror of the practice directions in app.js: each deck names its prompt
// field and its answer list.
const DECKS = {
    de_en: { file: "de_en/words.json", prompt: "de", answers: "en" },
    en_de: { file: "en_de/words.json", prompt: "prompt", answers: "answers" },
    fr_en: { file: "fr_en/words.json", prompt: "fr", answers: "en" },
    la_en: { file: "la_en/words.json", prompt: "la", answers: "en" },
};

const loadDeck = (file) => JSON.parse(readFileSync(
    new URL(`../data/${file}`, import.meta.url), "utf8"
));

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
            }
            const folded = answers.map((answer) => answer.toLowerCase());
            assert.equal(new Set(folded).size, folded.length);
        });
    });
}

test("english to german entries point back at german ids", () => {
    const german = new Set(loadDeck(DECKS.de_en.file).map((word) => word.id));
    for (const word of loadDeck(DECKS.en_de.file)) {
        assert.ok(Array.isArray(word.source_ids) && word.source_ids.length > 0);
        for (const id of word.source_ids) assert.ok(german.has(id));
    }
});
