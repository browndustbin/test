/* Username-only Supabase sync.
 *
 * The sync name is both the identifier and the secret.  It derives a
 * synthetic email and password, so there is no mailbox and no password field.
 * Only the publishable key lives here; row-level security protects the data.
 */
import { RECORD_SIZE, decodeRecords, encodeRecord } from "./store.js";

const SUPABASE_URL = "https://ydigowofiofjfzazeczf.supabase.co";
const SUPABASE_KEY = "sb_publishable_6VwO1wzaOOhFfGrXEQdcYw_wj9gbXok";
const TABLE = "progress_sync";
const SESSION_KEY = "vtp7:sync-session";
const LAST_SYNC_KEY = "vtp7:sync-last";
const EMAIL_DOMAIN = "sync.example.com";
// Avoid a leading dot and other shapes Supabase's email validator may reject.
const NAME_PATTERN = /^[a-z0-9][a-z0-9._-]{2,30}[a-z0-9]$/;

export class SyncError extends Error {
    constructor(message, options = {}) {
        super(message);
        this.name = "SyncError";
        this.status = options.status || 0;
        this.code = options.code || "";
    }
}

function localGet(key) {
    try {
        return globalThis.localStorage
            ? globalThis.localStorage.getItem(key) : null;
    } catch {
        return null;
    }
}

function localSet(key, value) {
    try {
        if (globalThis.localStorage) {
            globalThis.localStorage.setItem(key, String(value));
        }
    } catch {
        // Sync state is optional; a blocked store must not break practice.
    }
}

function localRemove(key) {
    try {
        if (globalThis.localStorage) globalThis.localStorage.removeItem(key);
    } catch {
        // Ignore.
    }
}

function normalizeName(rawName) {
    const name = String(rawName || "").trim().toLowerCase();
    if (!NAME_PATTERN.test(name)) {
        throw new SyncError(
            "Sync name must be 4-32 characters using a-z, 0-9, dot, dash "
            + "or underscore, starting and ending with a letter or number."
        );
    }
    return name;
}

function credentials(name) {
    return {
        email: `${name}@${EMAIL_DOMAIN}`,
        password: `vtp7-sync:${name}`,
    };
}

function loadSession() {
    try {
        const raw = localGet(SESSION_KEY);
        if (!raw) return null;
        const session = JSON.parse(raw);
        if (!session || !session.access_token || !session.refresh_token) {
            return null;
        }
        return session;
    } catch {
        return null;
    }
}

function saveSession(session) {
    localSet(SESSION_KEY, JSON.stringify(session));
}

function sessionFromPayload(payload, name) {
    const source = payload && payload.session ? payload.session : payload;
    if (!source || !source.access_token || !source.refresh_token) return null;
    return {
        access_token: source.access_token,
        refresh_token: source.refresh_token,
        expires_at: Number(source.expires_at)
            || Math.floor(Date.now() / 1000) + Number(source.expires_in || 3600),
        user_id: (source.user && source.user.id)
            || (payload && payload.user && payload.user.id) || null,
        email: (source.user && source.user.email)
            || (payload && payload.user && payload.user.email) || "",
        name,
    };
}

async function readJson(response) {
    const text = await response.text();
    if (!text) return null;
    try {
        return JSON.parse(text);
    } catch {
        return null;
    }
}

function authErrorMessage(payload, status) {
    const raw = (payload && (
        payload.error_description || payload.msg || payload.message
    )) || `Authentication failed (${status}).`;
    if (/email not confirmed/i.test(raw)) {
        return "Supabase still requires email confirmation. In Supabase, open "
            + "Authentication -> Providers -> Email, turn off Confirm email, "
            + "and save.";
    }
    if (/user already registered/i.test(raw)) {
        return "That sync name could not be signed in. If it is yours, the "
            + "stored account may have a different password.";
    }
    if (/signups? not allowed/i.test(raw)) {
        return "New sign-ups are disabled in this Supabase project.";
    }
    return raw;
}

async function authPost(path, body) {
    let response;
    try {
        response = await fetch(`${SUPABASE_URL}/auth/v1${path}`, {
            method: "POST",
            headers: {
                apikey: SUPABASE_KEY,
                "Content-Type": "application/json",
            },
            body: JSON.stringify(body),
        });
    } catch {
        throw new SyncError(
            "Could not reach the sync server. Check your connection."
        );
    }
    const payload = await readJson(response);
    if (!response.ok) {
        throw new SyncError(authErrorMessage(payload, response.status), {
            status: response.status,
            code: (payload && (payload.code || payload.error_code)) || "",
        });
    }
    return payload;
}

async function requireAutoConfirm() {
    let response;
    try {
        response = await fetch(`${SUPABASE_URL}/auth/v1/settings`, {
            headers: { apikey: SUPABASE_KEY },
        });
    } catch {
        throw new SyncError(
            "Could not reach the sync server. Check your connection."
        );
    }
    if (!response.ok) {
        throw new SyncError(
            `Could not read Supabase Auth settings (HTTP ${response.status}).`
        );
    }
    const settings = await readJson(response);
    if (!settings) {
        throw new SyncError("Supabase returned unreadable Auth settings.");
    }
    if (settings.disable_signup) {
        throw new SyncError("New sign-ups are disabled in this project.");
    }
    if (settings.mailer_autoconfirm === false) {
        throw new SyncError(
            "Email confirmation is still on. In Supabase, open "
            + "Authentication -> Providers -> Email, turn off Confirm email, "
            + "and save before signing in."
        );
    }
}

async function ensureSession(forceRefresh = false) {
    let session = loadSession();
    if (!session) throw new SyncError("Sign in to sync.");
    const now = Math.floor(Date.now() / 1000);
    if (
        !forceRefresh
        && session.expires_at
        && session.expires_at - 60 > now
    ) {
        return session;
    }
    let payload;
    try {
        payload = await authPost("/token?grant_type=refresh_token", {
            refresh_token: session.refresh_token,
        });
    } catch {
        localRemove(SESSION_KEY);
        throw new SyncError("Your sync session expired. Sign in again.");
    }
    const next = sessionFromPayload(payload, session.name);
    if (!next) {
        localRemove(SESSION_KEY);
        throw new SyncError("Your sync session expired. Sign in again.");
    }
    next.user_id = next.user_id || session.user_id || null;
    next.email = next.email || session.email || "";
    saveSession(next);
    return next;
}

async function rest(path, options = {}) {
    const method = options.method || "GET";
    const body = options.body === undefined ? null : options.body;
    const extraHeaders = options.headers || {};
    let session = await ensureSession();
    const run = () => fetch(`${SUPABASE_URL}/rest/v1${path}`, {
        method,
        headers: {
            apikey: SUPABASE_KEY,
            Authorization: `Bearer ${session.access_token}`,
            ...(body !== null ? { "Content-Type": "application/json" } : {}),
            ...extraHeaders,
        },
        body: body !== null ? JSON.stringify(body) : undefined,
    });
    let response;
    try {
        response = await run();
    } catch {
        throw new SyncError(
            "Could not reach the sync server. Check your connection."
        );
    }
    if (response.status === 401) {
        session = await ensureSession(true);
        try {
            response = await run();
        } catch {
            throw new SyncError(
                "Could not reach the sync server. Check your connection."
            );
        }
    }
    const payload = await readJson(response);
    if (!response.ok) {
        const message = (payload && (
            payload.message || payload.hint || payload.details
        )) || `Sync request failed (HTTP ${response.status}).`;
        const code = (payload && payload.code) || "";
        if (
            code === "42P01" || code === "PGRST205"
            || /progress_sync.*(does not exist|schema cache)/i.test(message)
        ) {
            throw new SyncError(
                "The sync table is missing. Run supabase.sql in the Supabase "
                + "SQL editor first.",
                { status: response.status, code }
            );
        }
        if (response.status === 401) {
            localRemove(SESSION_KEY);
            throw new SyncError("Your sync session expired. Sign in again.");
        }
        throw new SyncError(message, { status: response.status, code });
    }
    return payload;
}

function countRecords(records) {
    const counts = new Map();
    for (const record of records) {
        const key = `${Number(record.ts)}|${Number(record.wordId)}|`
            + `${record.right ? 1 : 0}`;
        counts.set(key, (counts.get(key) || 0) + 1);
    }
    return counts;
}

function recordKey(record) {
    return `${Number(record.ts)}|${Number(record.wordId)}|`
        + `${record.right ? 1 : 0}`;
}

// Remote answers plus local answers, with duplicates kept only as often as
// the larger side has them.  Sorting makes every device converge on the same
// log even when two devices answered while offline.
export function mergeRecords(remoteRecords, localRecords) {
    const remote = Array.from(remoteRecords || []);
    const local = Array.from(localRecords || []);
    const remoteCounts = countRecords(remote);
    const localCounts = countRecords(local);
    const representatives = new Map();
    for (const record of [...remote, ...local]) {
        const key = recordKey(record);
        if (!representatives.has(key)) representatives.set(key, record);
    }
    const keys = new Set([...remoteCounts.keys(), ...localCounts.keys()]);
    const merged = [];
    for (const key of keys) {
        const count = Math.max(
            remoteCounts.get(key) || 0,
            localCounts.get(key) || 0,
        );
        const record = representatives.get(key);
        for (let index = 0; index < count; index += 1) {
            merged.push({
                ts: Number(record.ts),
                wordId: Number(record.wordId),
                right: Boolean(record.right),
            });
        }
    }
    merged.sort((left, right) => (
        left.ts - right.ts
        || left.wordId - right.wordId
        || Number(left.right) - Number(right.right)
    ));
    return merged;
}

function hasRemoteOnly(remoteRecords, localRecords) {
    const remoteCounts = countRecords(remoteRecords);
    const localCounts = countRecords(localRecords);
    for (const [key, count] of remoteCounts) {
        if (count > (localCounts.get(key) || 0)) return true;
    }
    return false;
}

function encodeRecords(records) {
    const bytes = new Uint8Array(records.length * RECORD_SIZE);
    records.forEach((record, index) => {
        bytes.set(
            encodeRecord(record.ts, record.wordId, record.right),
            index * RECORD_SIZE,
        );
    });
    return bytes;
}

function bytesToBase64(bytes) {
    let binary = "";
    const chunk = 0x8000;
    for (let index = 0; index < bytes.length; index += chunk) {
        binary += String.fromCharCode(
            ...bytes.subarray(index, index + chunk)
        );
    }
    return btoa(binary);
}

function base64ToBytes(text) {
    if (!text) return new Uint8Array(0);
    const binary = atob(text);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
        bytes[index] = binary.charCodeAt(index);
    }
    return bytes;
}

function compact(value) {
    if (Array.isArray(value)) return value.map(compact);
    if (value && typeof value === "object") {
        const result = {};
        for (const key of Object.keys(value).sort()) {
            result[key] = compact(value[key]);
        }
        return result;
    }
    return value;
}

function settingsEqual(left, right) {
    if (!left || !right) return false;
    return JSON.stringify(compact(left)) === JSON.stringify(compact(right));
}

function localSettings(snapshot) {
    return {
        config: snapshot.config,
        require_all: Boolean(snapshot.require_all),
    };
}

function remoteSettings(row) {
    const settings = row && row.settings;
    if (!settings || !settings.config) return null;
    return {
        config: settings.config,
        require_all: Boolean(settings.require_all),
    };
}

async function fetchRemote(mode) {
    const rows = await rest(
        `/${TABLE}?select=mode,progress,settings,updated_at`
        + `&mode=eq.${encodeURIComponent(mode)}`
    );
    return Array.isArray(rows) && rows.length ? rows[0] : null;
}

async function upsert(row) {
    const session = loadSession();
    const payload = { ...row };
    // Sending the id explicitly makes the conflict target unambiguous even
    // before the column default has been used for this row.
    if (session && session.user_id) payload.user_id = session.user_id;
    await rest(`/${TABLE}?on_conflict=user_id,mode`, {
        method: "POST",
        headers: {
            Prefer: "resolution=merge-duplicates,return=minimal",
        },
        body: [payload],
    });
}

function markSynced() {
    localSet(LAST_SYNC_KEY, new Date().toISOString());
}

function updateRemote(mode, row) {
    return upsert({ mode, updated_at: new Date().toISOString(), ...row });
}

export function getSyncName() {
    const session = loadSession();
    if (!session) return "";
    if (session.name) return session.name;
    const email = String(session.email || "");
    return email.includes("@") ? email.split("@")[0] : "";
}

export function isSignedIn() {
    return Boolean(loadSession());
}

export function getLastSync() {
    const value = localGet(LAST_SYNC_KEY);
    if (!value) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
}

export async function signIn(rawName) {
    const name = normalizeName(rawName);
    const { email, password } = credentials(name);

    let payload;
    try {
        payload = await authPost("/token?grant_type=password", {
            email, password,
        });
    } catch (error) {
        if (
            error.status !== 400
            || !/invalid login credentials/i.test(error.message)
        ) {
            throw error;
        }
        // Only new names need signup, so check the confirmation setting after
        // a failed sign-in.  Existing accounts can still sign in if the
        // project later turns confirmation back on.
        await requireAutoConfirm();
        payload = await authPost("/signup", { email, password });
    }

    let session = sessionFromPayload(payload, name);
    if (!session) {
        try {
            payload = await authPost("/token?grant_type=password", {
                email, password,
            });
        } catch (error) {
            if (error.status === 400 && /invalid/i.test(error.message)) {
                throw new SyncError(
                    "Supabase created the account but did not start a session. "
                    + "Check that Confirm email is turned off."
                );
            }
            throw error;
        }
        session = sessionFromPayload(payload, name);
    }
    if (!session) {
        throw new SyncError(
            "Supabase did not return a session. Check that Confirm email is "
            + "turned off, then try again."
        );
    }
    saveSession(session);
    return session;
}

export function signOut() {
    localRemove(SESSION_KEY);
}

export async function syncMode(snapshot, options = {}) {
    const apply = options.apply !== false;
    const force = Boolean(options.force);
    const settingsMode = options.settings || "remote";
    const mode = snapshot.mode;
    const localRecords = Array.from(snapshot.records || []);
    const remote = await fetchRemote(mode);
    const remoteRecords = decodeRecords(
        base64ToBytes(remote && remote.progress)
    );
    const localB64 = bytesToBase64(encodeRecords(localRecords));
    const local = localSettings(snapshot);
    const remoteSaved = remoteSettings(remote);
    const chosenSettings = force || settingsMode === "local" || !remoteSaved
        ? local
        : remoteSaved;
    const mergedRecords = force
        ? localRecords
        : mergeRecords(remoteRecords, localRecords);
    const mergedB64 = bytesToBase64(encodeRecords(mergedRecords));
    const remoteOnly = hasRemoteOnly(remoteRecords, localRecords);
    const progressChanged = mergedB64 !== ((remote && remote.progress) || "");
    const settingsChanged = settingsMode !== "keep"
        && !settingsEqual(chosenSettings, remoteSaved);
    const changed = mergedB64 !== localB64
        || !settingsEqual(chosenSettings, local);

    if (!apply && remoteOnly) {
        return {
            ok: true,
            needsPull: true,
            pushed: false,
            changed: true,
            progress: null,
            settings: null,
        };
    }

    const shouldPush = force
        || !remote
        || progressChanged
        || (settingsMode !== "keep" && settingsChanged);
    if (shouldPush) {
        const row = { progress: mergedB64 };
        if (settingsMode !== "keep" || !remote) row.settings = chosenSettings;
        await updateRemote(mode, row);
        markSynced();
    }

    if (!apply) {
        return {
            ok: true,
            needsPull: false,
            pushed: shouldPush,
            changed,
            progress: null,
            settings: null,
        };
    }

    return {
        ok: true,
        needsPull: false,
        pushed: shouldPush,
        changed,
        progress: encodeRecords(mergedRecords),
        settings: chosenSettings,
        remoteHadData: Boolean(remote),
    };
}

// Upload local answers without pulling remote ones.  This is the cheap path
// used after each answer; it refuses to overwrite a remote log that has answers
// this device has not seen yet.
export async function pushProgress(snapshot) {
    const mode = snapshot.mode;
    const localRecords = Array.from(snapshot.records || []);
    const remote = await fetchRemote(mode);
    const remoteRecords = decodeRecords(
        base64ToBytes(remote && remote.progress)
    );
    if (remote && hasRemoteOnly(remoteRecords, localRecords)) {
        return { ok: true, needsPull: true, pushed: false };
    }
    const row = {
        progress: bytesToBase64(encodeRecords(localRecords)),
    };
    if (!remote) row.settings = localSettings(snapshot);
    await updateRemote(mode, row);
    markSynced();
    return { ok: true, needsPull: false, pushed: true };
}

// Settings save is independent of answer sync; leave remote progress alone.
export async function pushSettings(snapshot) {
    const remote = await fetchRemote(snapshot.mode);
    const row = { settings: localSettings(snapshot) };
    if (!remote) {
        row.progress = bytesToBase64(encodeRecords(snapshot.records || []));
    }
    await updateRemote(snapshot.mode, row);
    markSynced();
    return { ok: true };
}

// Reset and import are explicit replacements of the local log, so they also
// replace the remote copy while signed in.
export async function forcePush(snapshot) {
    await updateRemote(snapshot.mode, {
        progress: bytesToBase64(encodeRecords(snapshot.records || [])),
        settings: localSettings(snapshot),
    });
    markSynced();
    return { ok: true };
}
