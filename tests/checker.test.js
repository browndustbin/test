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

test("an empty answer is always wrong", () => {
    assert.deepEqual(
        check("", ["house"]),
        { outcome: "wrong", matched: null, distance: null },
    );
    assert.equal(check("   ", ["house"]).outcome, "wrong");
});
