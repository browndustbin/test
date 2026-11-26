import test from "node:test";
import assert from "node:assert/strict";

import {
    forcePush,
    mergeRecords,
    pushProgress,
    signIn,
    syncMode,
} from "../js/sync.js";
import { RECORD_SIZE, decodeRecords, encodeRecord } from "../js/store.js";

const SESSION = {
    access_token: "test-access-token",
    refresh_token: "test-refresh-token",
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user_id: "00000000-0000-0000-0000-000000000001",
    name: "tester",
};

function useSession() {
    const storage = new Map();
    globalThis.localStorage = {
        getItem: (key) => (storage.has(key) ? storage.get(key) : null),
        setItem: (key, value) => storage.set(key, String(value)),
        removeItem: (key) => storage.delete(key),
    };
    storage.set("vtp7:sync-session", JSON.stringify(SESSION));
    return storage;
}

function recordBytes(records) {
    const bytes = new Uint8Array(records.length * RECORD_SIZE);
    records.forEach((record, index) => {
        bytes.set(
            encodeRecord(record.ts, record.wordId, record.right),
            index * RECORD_SIZE,
        );
    });
    return bytes;
}

function recordBase64(records) {
    const bytes = recordBytes(records);
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary);
}

function mockFetch(remoteRow) {
    const calls = [];
    globalThis.fetch = async (url, options = {}) => {
        const method = options.method || "GET";
        calls.push({ url, options: { ...options, method } });
        if (method === "GET") {
            return new Response(JSON.stringify(remoteRow ? [remoteRow] : []), {
                status: 200,
                headers: { "Content-Type": "application/json" },
            });
        }
        return new Response(null, { status: 204 });
    };
    return calls;
}

const REMOTE_ROW = {
    mode: "de_en",
    progress: recordBase64([
        { ts: 10, wordId: 0, right: true },
        { ts: 11, wordId: 2, right: true },
    ]),
    settings: {
        config: { s_new: 5, seed: "12345" },
        require_all: true,
    },
};

const LOCAL_SNAPSHOT = {
    ok: true,
    mode: "de_en",
    records: [
        { ts: 10, wordId: 0, right: true },
        { ts: 12, wordId: 1, right: false },
    ],
    config: { s_new: 7, seed: "999" },
    require_all: false,
};

test("sync merge combines both sides and sorts by timestamp", () => {
    const remote = [
        { ts: 10, wordId: 0, right: true },
        { ts: 11, wordId: 1, right: true },
    ];
    const local = [
        { ts: 11, wordId: 1, right: true },
        { ts: 12, wordId: 0, right: false },
    ];
    assert.deepEqual(mergeRecords(remote, local), [
        { ts: 10, wordId: 0, right: true },
        { ts: 11, wordId: 1, right: true },
        { ts: 12, wordId: 0, right: false },
    ]);
});

test("sync merge keeps duplicates only as often as the larger side", () => {
    const duplicate = { ts: 20, wordId: 2, right: false };
    const remote = [duplicate, duplicate];
    const local = [duplicate];
    const merged = mergeRecords(remote, local);
    assert.equal(merged.length, 2);
    assert.deepEqual(merged[0], duplicate);
    assert.deepEqual(merged[1], duplicate);
});

test("sync merge does not modify either input", () => {
    const remote = [{ ts: 1, wordId: 0, right: true }];
    const local = [{ ts: 2, wordId: 1, right: false }];
    mergeRecords(remote, local);
    assert.deepEqual(remote, [{ ts: 1, wordId: 0, right: true }]);
    assert.deepEqual(local, [{ ts: 2, wordId: 1, right: false }]);
});

test("syncMode merges both logs and sends the merged row", async () => {
    useSession();
    const calls = mockFetch(REMOTE_ROW);
    const result = await syncMode(LOCAL_SNAPSHOT);

    assert.equal(result.ok, true);
    assert.equal(result.changed, true);
    assert.equal(result.settings.config.s_new, 5);
    assert.equal(result.settings.require_all, true);
    assert.deepEqual(decodeRecords(result.progress), [
        { ts: 10, wordId: 0, right: true },
        { ts: 11, wordId: 2, right: true },
        { ts: 12, wordId: 1, right: false },
    ]);

    const post = calls.find((call) => call.options.method === "POST");
    assert.ok(post);
    assert.match(post.url, /\/rest\/v1\/progress_sync\?on_conflict=user_id,mode$/);
    assert.match(post.options.headers.Prefer, /merge-duplicates/);
    assert.match(post.options.headers.Authorization, /Bearer test-access-token/);
    const body = JSON.parse(post.options.body)[0];
    assert.equal(body.user_id, SESSION.user_id);
    assert.equal(body.mode, "de_en");
    assert.equal(body.settings.config.s_new, 5);
    assert.deepEqual(
        decodeRecords(Uint8Array.from(atob(body.progress), (c) => c.charCodeAt(0))),
        [
            { ts: 10, wordId: 0, right: true },
            { ts: 11, wordId: 2, right: true },
            { ts: 12, wordId: 1, right: false },
        ],
    );
});

test("an automatic push refuses to overwrite answers it has not seen", async () => {
    useSession();
    const calls = mockFetch({
        ...REMOTE_ROW,
        progress: recordBase64([
            { ts: 10, wordId: 0, right: true },
            { ts: 13, wordId: 3, right: true },
        ]),
    });
    const result = await pushProgress(LOCAL_SNAPSHOT);

    assert.equal(result.needsPull, true);
    assert.equal(calls.filter((call) => call.options.method === "POST").length, 0);
});

test("forcePush replaces the remote row with the local log and settings", async () => {
    useSession();
    const calls = mockFetch(null);
    await forcePush(LOCAL_SNAPSHOT);

    const post = calls.find((call) => call.options.method === "POST");
    assert.ok(post);
    const body = JSON.parse(post.options.body)[0];
    assert.equal(body.user_id, SESSION.user_id);
    assert.equal(body.mode, "de_en");
    assert.equal(body.settings.config.s_new, 7);
    assert.equal(body.settings.require_all, false);
    assert.deepEqual(
        decodeRecords(Uint8Array.from(atob(body.progress), (c) => c.charCodeAt(0))),
        [
            { ts: 10, wordId: 0, right: true },
            { ts: 12, wordId: 1, right: false },
        ],
    );
});

function sessionPayload(name) {
    return {
        access_token: "access",
        refresh_token: "refresh",
        expires_in: 3600,
        user: {
            id: SESSION.user_id,
            email: `${name}@sync.example.com`,
        },
    };
}

test("an existing sync name signs in without a signup settings check", async () => {
    useSession();
    const calls = [];
    globalThis.fetch = async (url) => {
        calls.push(String(url));
        if (String(url).includes("/auth/v1/token")) {
            return new Response(JSON.stringify(sessionPayload("tester")), {
                status: 200,
            });
        }
        throw new Error(`Unexpected auth request: ${url}`);
    };

    const session = await signIn("tester");
    assert.equal(session.name, "tester");
    assert.equal(session.email, "tester@sync.example.com");
    assert.equal(calls.length, 1);
    assert.equal(
        JSON.parse(localStorage.getItem("vtp7:sync-session")).name,
        "tester",
    );
});

test("a new sync name checks auto-confirm and then signs up", async () => {
    useSession();
    const calls = [];
    globalThis.fetch = async (url) => {
        const target = String(url);
        calls.push(target);
        if (target.includes("/auth/v1/token")) {
            return new Response(
                JSON.stringify({ error_description: "Invalid login credentials" }),
                { status: 400 },
            );
        }
        if (target.includes("/auth/v1/settings")) {
            return new Response(
                JSON.stringify({ mailer_autoconfirm: true, disable_signup: false }),
                { status: 200 },
            );
        }
        if (target.includes("/auth/v1/signup")) {
            return new Response(JSON.stringify(sessionPayload("newuser")), {
                status: 200,
            });
        }
        throw new Error(`Unexpected auth request: ${url}`);
    };

    const session = await signIn("newuser");
    assert.equal(session.name, "newuser");
    assert.deepEqual(
        calls.map((url) => url.split("/auth/v1/")[1]),
        [
            "token?grant_type=password",
            "settings",
            "signup",
        ],
    );
});

test("a new sync name is refused before signup when confirmation is on", async () => {
    useSession();
    const calls = [];
    globalThis.fetch = async (url) => {
        const target = String(url);
        calls.push(target);
        if (target.includes("/auth/v1/token")) {
            return new Response(
                JSON.stringify({ error_description: "Invalid login credentials" }),
                { status: 400 },
            );
        }
        if (target.includes("/auth/v1/settings")) {
            return new Response(
                JSON.stringify({ mailer_autoconfirm: false, disable_signup: false }),
                { status: 200 },
            );
        }
        throw new Error(`Unexpected auth request: ${url}`);
    };

    await assert.rejects(signIn("newuser"), /Email confirmation is still on/);
    assert.equal(calls.some((url) => url.includes("/auth/v1/signup")), false);
});
