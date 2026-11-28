import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { sha256 } from "../js/sha256.js";
import {
    Event,
    SchedulerConfig,
    SchedulerEngine,
    STRONG,
    UNSEEN,
    defaultSeed,
    initialOrder,
    intervalMinutes,
    rebuild,
    uniformInt,
} from "../js/scheduler.js";

const fixture = JSON.parse(readFileSync(
    new URL("./fixtures/reference.json", import.meta.url), "utf8"
));

const toHex = (bytes) => Buffer.from(bytes).toString("hex");

function stateSnapshot(engine) {
    const states = {};
    for (const [wordId, state] of [...engine.states].sort((a, b) => a[0] - b[0])) {
        states[wordId] = {
            state: state.state,
            step: state.step,
            stability: state.stability,
            difficulty: state.difficulty,
            streak: state.streak,
            reps: state.reps,
            lapses: state.lapses,
            last_ts: state.lastTs,
            first_ts: state.firstTs,
        };
    }
    return states;
}

function objectOfMap(map) {
    return Object.fromEntries([...map].sort((a, b) => a[0] - b[0]));
}

test("sha256 matches the standard abc vector", () => {
    assert.equal(
        toHex(sha256(new TextEncoder().encode("abc"))),
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
});

test("default configuration uses the browser defaults", () => {
    const config = new SchedulerConfig();
    const expected = {
        ...fixture.default_config,
        g_wrong: 8,
        k_strong: 3,
        l_max: 6,
        g_step1_jitter: 5,
        strong_ready_guard: 1,
    };
    assert.deepEqual(
        config.toDict(),
        Object.fromEntries(Object.entries(expected).map(
            ([key, value]) => [key, key === "seed" ? String(value) : value]
        )),
    );
});

test("direction seeds and initial orders are unchanged", () => {
    for (const [mode, expected] of Object.entries(fixture.default_seeds)) {
        assert.equal(defaultSeed(mode).toString(), expected, mode);
    }
    for (const [seed, expected] of Object.entries(fixture.initial_orders)) {
        assert.deepEqual(initialOrder([...Array(12).keys()], BigInt(seed)), expected);
    }
});

test("uniform draws are unchanged", () => {
    for (const [seed, expected] of Object.entries(fixture.uniform_samples)) {
        const actual = expected.map(
            (_value, index) => uniformInt(0, 99, BigInt(seed), [index, 5, 3])
        );
        assert.deepEqual(actual, expected, seed);
    }
});

test("interval arithmetic is unchanged", () => {
    for (const [stability, retention, calib, expected] of fixture.intervals) {
        assert.equal(
            intervalMinutes(stability, retention, calib),
            expected,
            `${stability}/${retention}/${calib}`,
        );
    }
});

test("the engine trace matches the Python scheduler step for step (guards off)", () => {
    const trace = fixture.engine_trace;
    const config = SchedulerConfig.fromMapping(trace.config);
    const lengths = Object.fromEntries(
        Object.entries(trace.answer_lengths).map(([key, value]) => [Number(key), value])
    );
    const engine = new SchedulerEngine(
        trace.ids, config, lengths, trace.prompt_groups
    );

    trace.presentations.forEach((step, index) => {
        assert.equal(engine.nextId(), step.id, `next id at step ${index}`);
        if (step.skip) {
            engine.apply(Event.skip(step.id, step.ts));
        } else {
            engine.apply(Event.answer(
                step.id, step.right, step.ts, step.lat, step.lat + 100, 0
            ));
        }
        engine.check();
    });

    const final = trace.final;
    assert.deepEqual(engine.order, final.order);
    assert.deepEqual(stateSnapshot(engine), final.states);
    assert.deepEqual(objectOfMap(engine.readyAt), final.ready_at);
    assert.deepEqual(objectOfMap(engine.due), final.due);
    assert.equal(engine.V, final.V);
    assert.equal(engine.learning, final.learning);
    assert.equal(engine.last, final.last);
    assert.equal(engine.sinceOd, final.since_od);
    assert.equal(engine.calib, final.calib);
    assert.deepEqual(engine.latWindow, final.lat_window);
    assert.deepEqual(engine.stats(trace.presentations.at(-1).ts + 7), final.stats);
});

test("rebuilding from the log produces the same order", () => {
    const trace = fixture.engine_trace;
    const config = SchedulerConfig.fromMapping(trace.config);
    const lengths = Object.fromEntries(
        Object.entries(trace.answer_lengths).map(([key, value]) => [Number(key), value])
    );
    const answers = [];
    const timings = new Map();
    const skips = [];
    for (const step of trace.presentations) {
        if (step.skip) {
            skips.push([answers.length, step.id, step.ts, null, 0]);
        } else {
            const ordinal = answers.length;
            answers.push({ ts: step.ts, wordId: step.id, right: step.right });
            timings.set(ordinal, [step.lat, step.lat + 100, 0]);
        }
    }
    const rebuilt = rebuild(
        trace.ids,
        config,
        answers,
        timings,
        skips,
        lengths,
        trace.prompt_groups,
    );
    assert.deepEqual(rebuilt.order, trace.final.order);
    assert.deepEqual(stateSnapshot(rebuilt), trace.final.states);
});

test("the learning limit pauses new cards", () => {
    const config = SchedulerConfig.fromMapping({ l_max: 3, s_new: 5 });
    const engine = new SchedulerEngine([...Array(40).keys()], config);
    let sawFull = false;
    let newWhileFull = 0;
    for (let step = 0; step < 400; step += 1) {
        const wordId = engine.nextId();
        const isNew = engine.states.get(wordId).state === UNSEEN;
        if (engine.learning >= config.l_max) {
            sawFull = true;
            if (isNew) newWhileFull += 1;
        }
        engine.apply(Event.answer(
            wordId, step % 3 !== 0, step * 5, 2000, 2600, 0
        ));
        engine.check();
    }
    assert.ok(sawFull, "the trace reaches the learning limit");
    assert.equal(newWhileFull, 0, "no new card while the limit is reached");
});

test("learning step returns after a seeded jittered gap", () => {
    const config = SchedulerConfig.fromMapping({
        seed: "12345",
        g_wrong: 2,
        g_step1: 35,
        g_step1_jitter: 5,
        s_new: 5,
        l_max: 50,
    });
    const engine = new SchedulerEngine([0, 1], config);
    const first = engine.nextId();
    engine.apply(Event.answer(first, false, 0, 1000, 1100, 0));
    const other = engine.nextId();
    engine.apply(Event.answer(other, true, 10, 2000, 2100, 0));
    assert.equal(engine.nextId(), first);
    engine.apply(Event.answer(first, true, 20, 2000, 2100, 0));
    const target = engine.readyAt.get(first) - (engine.V - 1);
    assert.ok(target >= 35 && target <= 40, `target ${target}`);
});

test("a strong card waits for its random deck slot", () => {
    const size = 200;
    const config = SchedulerConfig.fromMapping({ seed: "12345" });
    const engine = new SchedulerEngine([...Array(size).keys()], config);
    for (let step = 0; step < 1000; step += 1) {
        const wordId = engine.nextId();
        engine.apply(Event.answer(
            wordId, true, step * 5, 2000, 2100, 0
        ));
        if (engine.states.get(wordId).state !== STRONG) continue;
        const target = engine.readyAt.get(wordId) - (engine.V - 1);
        const slot = engine.order.indexOf(wordId);
        assert.ok(target >= Math.floor(size / 4), `target ${target}`);
        assert.ok(target >= slot, `target ${target}, slot ${slot}`);
        return;
    }
    assert.fail("the trace never produced a strong card");
});

test("legacy settings migrate and invalid settings are rejected", () => {
    const migrated = SchedulerConfig.fromMapping({ target_retention: 0.85 });
    assert.equal(migrated.retention, 850);
    assert.throws(() => SchedulerConfig.fromMapping({ retention: 500 }));
    assert.throws(() => SchedulerConfig.fromMapping({ g_wrong: 5, g_step1: 3 }));
});
