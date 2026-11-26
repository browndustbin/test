import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { check, splitDefinitions } from "../js/checker.js";

const fixture = JSON.parse(readFileSync(
    new URL("./fixtures/reference.json", import.meta.url), "utf8"
));

test("answer checking matches the Python implementation", () => {
    for (const sample of fixture.checker) {
        const result = check(sample.typed, sample.answers);
        assert.deepEqual(
            result,
            sample.result,
            `${sample.typed} against ${sample.answers.join(" | ")}`,
        );
    }
});

test("definitions split like VTP6's all mode", () => {
    assert.deepEqual(
        splitDefinitions(["favour, support"]),
        ["favour", "support"],
    );
    assert.deepEqual(
        splitDefinitions(["him, it (obj)"]),
        ["him", "it (obj)"],
    );
    assert.deepEqual(splitDefinitions(["grey/gray"]), ["grey", "gray"]);
    assert.deepEqual(splitDefinitions(["one; two"]), ["one", "two"]);
    // Commas inside parentheses stay with their definition.
    assert.deepEqual(
        splitDefinitions(["to do (sport, music), to drive"]),
        ["to do (sport, music)", "to drive"],
    );
    assert.deepEqual(
        splitDefinitions(["sea (if feminine), lake (if masculine)"]),
        ["sea (if feminine)", "lake (if masculine)"],
    );
    assert.deepEqual(splitDefinitions("a, b"), ["a", "b"]);
    assert.deepEqual(splitDefinitions([" ", ", ", ""]), []);
    assert.deepEqual(splitDefinitions([]), []);
});

test("an empty answer is always wrong", () => {
    assert.deepEqual(
        check("", ["house"]),
        { outcome: "wrong", matched: null, distance: null },
    );
    assert.equal(check("   ", ["house"]).outcome, "wrong");
});
