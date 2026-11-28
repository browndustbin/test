import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { SchedulerConfig } from "../js/scheduler.js";

const html = readFileSync(
    new URL("../index.html", import.meta.url), "utf8"
);

const labels = [...html.matchAll(
    /<label[^>]*data-help="[^"]+"[^>]*>[\s\S]*?<\/label>/g
)].map((match) => match[0]);

test("the settings panel exposes every scheduler parameter", () => {
    const keys = [...html.matchAll(/data-config-key="([^"]+)"/g)]
        .map((match) => match[1]);
    assert.equal(new Set(keys).size, keys.length, "duplicate settings input");
    assert.deepEqual(
        keys.slice().sort(),
        Object.keys(new SchedulerConfig().toDict()).sort(),
    );
});

test("card volume is exposed next to the audio switch", () => {
    assert.match(html, /id="volume-row"/);
    assert.match(
        html,
        /<input id="cfg-volume"[^>]*type="range"[^>]*min="0"[^>]*max="200"/,
    );
});

test("every parameter input has a hover description", () => {
    for (const key of Object.keys(new SchedulerConfig().toDict())) {
        assert.ok(
            labels.some((label) => (
                label.includes(`data-config-key="${key}"`)
            )),
            `missing hover description for ${key}`,
        );
    }
});
