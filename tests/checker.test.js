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

test("optional parenthetical words are accepted both ways", () => {
    assert.equal(check("print", ["to print (out)"]).outcome, "right");
    assert.equal(check("print out", ["to print (out)"]).outcome, "right");
    assert.equal(check("advert", ["advert(isement)"]).outcome, "right");
    assert.equal(check("advertisement", ["advert(isement)"]).outcome, "right");
    assert.equal(check("toy", ["toy(s)"]).outcome, "right");
    assert.equal(check("toys", ["toy(s)"]).outcome, "right");
    assert.equal(check("first", ["(at) first"]).outcome, "right");
    assert.equal(check("at first", ["(at) first"]).outcome, "right");
    assert.equal(
        check("telephone answering machine", ["(telephone) answering machine"]).outcome,
        "right",
    );
});

test("slashes inside parentheses are not answer separators", () => {
    assert.equal(
        check("to enter", ["to enter (data into computer/phone)"]).outcome,
        "right",
    );
    assert.equal(
        check("phone", ["to enter (data into computer/phone)"]).outcome,
        "wrong",
    );
});

test("numeric slashes are not definition separators", () => {
    assert.deepEqual(
        splitDefinitions(["a 1/2/5 Euro coin"]),
        ["a 1/2/5 Euro coin"],
    );
    assert.equal(
        check("a 1/2/5 Euro coin", ["a 1/2/5 Euro coin"]).outcome,
        "right",
    );
    assert.equal(check("a 2", ["a 1/2/5 Euro coin"]).outcome, "wrong");
});

test("an empty answer is always wrong", () => {
    assert.deepEqual(
        check("", ["house"]),
        { outcome: "wrong", matched: null, distance: null },
    );
    assert.equal(check("   ", ["house"]).outcome, "wrong");
});
