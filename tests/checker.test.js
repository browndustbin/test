import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { check } from "../js/checker.js";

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

test("commas are not definition separators", () => {
    assert.equal(check("favour", ["favour, support"]).outcome, "wrong");
    assert.equal(
        check("favour, support", ["favour, support"]).outcome,
        "right",
    );
    assert.equal(check("support", ["favour", "support"]).outcome, "right");
    // A comma inside parentheses stays inside one definition.
    assert.equal(
        check("to do", ["to do (sport, music)"]).outcome,
        "right",
    );
    assert.equal(
        check("to do sport music", ["to do (sport, music)"]).outcome,
        "right",
    );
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
