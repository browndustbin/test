/* Progress persistence for the browser build.
 *
 * progress.bin keeps the desktop format: six little-endian bytes per answer
 * (uint32 minutes since 2020-01-01, uint16 result bit | word id).  The .tsc
 * sidecar keeps 20-byte timing/skip records with a CRC.  Both files live as
 * real binary values in IndexedDB; settings live in localStorage.
 */
export const RECORD_SIZE = 6;
export const RESULT_BIT = 0x8000;
export const WORD_MASK = 0x7fff;
export const MAX_WORD_ID = WORD_MASK;
export const MAX_TIMESTAMP = 0xffffffff;

export const SIDECAR_MAGIC = "VTSC";
export const SIDECAR_VERSION = 1;
export const SIDECAR_HEADER_SIZE = 16;
export const SIDECAR_RECORD_SIZE = 20;
export const SIDECAR_TYPE_TIMING = 1;
export const SIDECAR_TYPE_SKIP = 2;
export const MAX_LATENCY_MS = 0xffff;
export const MAX_IMPORT_BYTES = 16 * 1024 * 1024;

export const FLAG_RETRY = 1 << 0;
export const FLAG_HIDDEN = 1 << 1;
export const FLAG_FIRST_CAPPED = 1 << 2;
export const FLAG_TOTAL_CAPPED = 1 << 3;

const DB_NAME = "vtp7";
const DB_VERSION = 1;
const FILE_STORE = "files";
const BACKUP_STORE = "backups";
const CONFIG_PREFIX = "vtp7:config:";
const REQUIRE_ALL_PREFIX = "vtp7:require-all:";
const SOUND_PREFIX = "vtp7:sound:";
const VOLUME_KEY = "vtp7:volume";
const DEFAULT_VOLUME = 1;
const MAX_VOLUME = 2;

export class StoreError extends Error {
    constructor(message) {
        super(message);
        this.name = "StoreError";
    }
}

function toBytes(value) {
    if (value === null || value === undefined) return null;
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (ArrayBuffer.isView(value)) {
        return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    }
    if (Array.isArray(value)) return new Uint8Array(value);
    return null;
}

// ---------------------------------------------------------------------------
// Answer log
// ---------------------------------------------------------------------------
export function encodeRecord(ts, wordId, right) {
    ts = Number(ts);
    wordId = Number(wordId);
    if (!Number.isInteger(ts) || ts < 0 || ts > MAX_TIMESTAMP) {
        throw new RangeError("timestamp outside uint32 range");
    }
    if (!Number.isInteger(wordId) || wordId < 0 || wordId > MAX_WORD_ID) {
        throw new RangeError("word id outside the 15-bit range");
    }
    const bytes = new Uint8Array(RECORD_SIZE);
    const view = new DataView(bytes.buffer);
    view.setUint32(0, ts, true);
    view.setUint16(4, wordId | (right ? RESULT_BIT : 0), true);
    return bytes;
}

export function decodeRecords(raw) {
    const bytes = toBytes(raw) || new Uint8Array(0);
    const usable = bytes.length - (bytes.length % RECORD_SIZE);
    const view = new DataView(bytes.buffer, bytes.byteOffset, usable);
    const records = [];
    for (let offset = 0; offset < usable; offset += RECORD_SIZE) {
        const ts = view.getUint32(offset, true);
        const packed = view.getUint16(offset + 4, true);
        records.push({
            ts,
            wordId: packed & WORD_MASK,
            right: Boolean(packed & RESULT_BIT),
        });
    }
    return records;
}

// ---------------------------------------------------------------------------
// Timing / skip sidecar
// ---------------------------------------------------------------------------
function crcHqx(bytes, initial = 0xffff) {
    let crc = initial;
    for (const byte of bytes) {
        crc ^= byte << 8;
        for (let bit = 0; bit < 8; bit += 1) {
            if (crc & 0x8000) crc = ((crc << 1) ^ 0x1021) & 0xffff;
            else crc = (crc << 1) & 0xffff;
        }
    }
    return crc;
}

export function sidecarHeader(creationMinute) {
    const bytes = new Uint8Array(SIDECAR_HEADER_SIZE);
    const view = new DataView(bytes.buffer);
    for (let index = 0; index < 4; index += 1) {
        bytes[index] = SIDECAR_MAGIC.charCodeAt(index);
    }
    view.setUint16(4, SIDECAR_VERSION, true);
    view.setUint16(6, SIDECAR_RECORD_SIZE, true);
    view.setUint32(8, Number(creationMinute) >>> 0, true);
    view.setUint32(12, 0, true);
    return bytes;
}

function latencyValue(value) {
    if (value === null || value === undefined) return [0, 0];
    const number = Math.max(0, Math.trunc(Number(value)) || 0);
    if (number > MAX_LATENCY_MS) return [MAX_LATENCY_MS, 1];
    return [number, 0];
}

function packedTiming(kind, flags, wordId, ordinal, anchor, first, total) {
    const payload = new Uint8Array(18);
    const view = new DataView(payload.buffer);
    view.setUint8(0, kind);
    view.setUint8(1, flags & 0xff);
    view.setUint16(2, wordId & 0xffff, true);
    view.setUint32(4, ordinal >>> 0, true);
    payload.set(anchor, 8);
    view.setUint16(14, first, true);
    view.setUint16(16, total, true);
    const bytes = new Uint8Array(SIDECAR_RECORD_SIZE);
    bytes.set(payload, 0);
    new DataView(bytes.buffer).setUint16(18, crcHqx(payload), true);
    return bytes;
}

export function encodeTiming(ordinal, answer, latFirstMs, latTotalMs, flags = 0) {
    const [first, firstCapped] = latencyValue(latFirstMs);
    const [total, totalCapped] = latencyValue(latTotalMs);
    let allFlags = Number(flags) || 0;
    if (firstCapped) allFlags |= FLAG_FIRST_CAPPED;
    if (totalCapped) allFlags |= FLAG_TOTAL_CAPPED;
    return packedTiming(
        SIDECAR_TYPE_TIMING,
        allFlags,
        Number(answer.wordId),
        Number(ordinal),
        encodeRecord(answer.ts, answer.wordId, answer.right),
        first,
        total,
    );
}

export function encodeSkip(ordinal, wordId, ts, latMs = null, flags = 0) {
    const [first, firstCapped] = latencyValue(latMs);
    let allFlags = Number(flags) || 0;
    if (firstCapped) allFlags |= FLAG_FIRST_CAPPED;
    const anchor = new Uint8Array(6);
    const anchorView = new DataView(anchor.buffer);
    anchorView.setUint32(0, Number(ts) >>> 0, true);
    anchorView.setUint16(4, 0, true);
    return packedTiming(
        SIDECAR_TYPE_SKIP,
        allFlags,
        Number(wordId),
        Number(ordinal),
        anchor,
        first,
        first,
    );
}

function recordsFromSidecar(bytes) {
    const complete = SIDECAR_HEADER_SIZE + Math.floor(
        (bytes.length - SIDECAR_HEADER_SIZE) / SIDECAR_RECORD_SIZE
    ) * SIDECAR_RECORD_SIZE;
    const records = [];
    for (
        let offset = SIDECAR_HEADER_SIZE;
        offset < complete;
        offset += SIDECAR_RECORD_SIZE
    ) {
        records.push(bytes.subarray(offset, offset + SIDECAR_RECORD_SIZE));
    }
    return records;
}

function emptySidecar() {
    return { timings: new Map(), skips: [], invalid: 0, stale: false };
}

export function decodeSidecar(raw, answers, deckIds) {
    const bytes = toBytes(raw);
    if (!bytes || bytes.length < SIDECAR_HEADER_SIZE) {
        return { ...emptySidecar(), invalid: 1 };
    }
    const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let index = 0; index < 4; index += 1) {
        if (bytes[index] !== SIDECAR_MAGIC.charCodeAt(index)) {
            return { ...emptySidecar(), invalid: 1 };
        }
    }
    const version = header.getUint16(4, true);
    const recordSize = header.getUint16(6, true);
    if (version !== SIDECAR_VERSION || recordSize !== SIDECAR_RECORD_SIZE) {
        return { ...emptySidecar(), invalid: 1 };
    }

    const records = recordsFromSidecar(bytes);
    if (!answers.length && records.length) {
        return { ...emptySidecar(), stale: true };
    }

    // The first timing record is the generation check.
    for (const record of records) {
        if (record[0] !== SIDECAR_TYPE_TIMING) continue;
        const view = new DataView(
            record.buffer, record.byteOffset, record.byteLength
        );
        const ordinal = view.getUint32(4, true);
        if (ordinal < answers.length) {
            const anchor = record.subarray(8, 14);
            const expected = encodeRecord(
                answers[ordinal].ts,
                answers[ordinal].wordId,
                answers[ordinal].right,
            );
            if (!sameBytes(anchor, expected)) {
                return { ...emptySidecar(), stale: true };
            }
        }
        break;
    }

    const deck = new Set(Array.from(deckIds, Number));
    const result = emptySidecar();
    for (const record of records) {
        const view = new DataView(
            record.buffer, record.byteOffset, record.byteLength
        );
        const kind = view.getUint8(0);
        const flags = view.getUint8(1);
        const wordId = view.getUint16(2, true);
        const ordinal = view.getUint32(4, true);
        const anchor = record.subarray(8, 14);
        const first = view.getUint16(14, true);
        const total = view.getUint16(16, true);
        const storedCrc = view.getUint16(18, true);
        if (crcHqx(record.subarray(0, 18)) !== storedCrc) {
            result.invalid += 1;
            continue;
        }

        if (kind === SIDECAR_TYPE_TIMING) {
            if (ordinal >= answers.length) {
                result.invalid += 1;
                continue;
            }
            const answer = answers[ordinal];
            if (wordId !== answer.wordId) {
                result.invalid += 1;
                continue;
            }
            if (!sameBytes(
                anchor,
                encodeRecord(answer.ts, answer.wordId, answer.right),
            )) {
                result.invalid += 1;
                continue;
            }
            if (!result.timings.has(ordinal)) {
                result.timings.set(ordinal, {
                    ordinal,
                    wordId,
                    latFirstMs: first,
                    latTotalMs: total,
                    flags,
                });
            }
        } else if (kind === SIDECAR_TYPE_SKIP) {
            if (ordinal > answers.length || !deck.has(wordId)) {
                result.invalid += 1;
                continue;
            }
            const anchorView = new DataView(
                anchor.buffer, anchor.byteOffset, anchor.byteLength
            );
            const skipTs = anchorView.getUint32(0, true);
            const spacer = anchorView.getUint16(4, true);
            if (spacer !== 0) {
                result.invalid += 1;
                continue;
            }
            if (ordinal > 0 && skipTs < answers[ordinal - 1].ts) {
                result.invalid += 1;
                continue;
            }
            if (ordinal < answers.length && skipTs > answers[ordinal].ts) {
                result.invalid += 1;
                continue;
            }
            result.skips.push({
                ordinal,
                wordId,
                ts: skipTs,
                latFirstMs: first,
                latTotalMs: total,
                flags,
            });
        } else {
            result.invalid += 1;
        }
    }
    return result;
}

function sameBytes(left, right) {
    if (left.length !== right.length) return false;
    for (let index = 0; index < left.length; index += 1) {
        if (left[index] !== right[index]) return false;
    }
    return true;
}

function prepareSidecar(bytes, creationMinute) {
    if (!bytes || bytes.length < SIDECAR_HEADER_SIZE) {
        return sidecarHeader(creationMinute);
    }
    for (let index = 0; index < 4; index += 1) {
        if (bytes[index] !== SIDECAR_MAGIC.charCodeAt(index)) {
            return sidecarHeader(creationMinute);
        }
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (
        view.getUint16(4, true) !== SIDECAR_VERSION
        || view.getUint16(6, true) !== SIDECAR_RECORD_SIZE
    ) {
        return sidecarHeader(creationMinute);
    }
    const complete = SIDECAR_HEADER_SIZE + Math.floor(
        (bytes.length - SIDECAR_HEADER_SIZE) / SIDECAR_RECORD_SIZE
    ) * SIDECAR_RECORD_SIZE;
    return bytes.slice(0, complete);
}

// ---------------------------------------------------------------------------
// IndexedDB files
// ---------------------------------------------------------------------------
function requestPromise(request) {
    return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new StoreError("Storage request failed."));
    });
}

let databasePromise = null;

function openDatabase() {
    if (databasePromise) return databasePromise;
    databasePromise = new Promise((resolve, reject) => {
        if (typeof indexedDB === "undefined") {
            reject(new StoreError("This browser does not support IndexedDB."));
            return;
        }
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onupgradeneeded = () => {
            const database = request.result;
            if (!database.objectStoreNames.contains(FILE_STORE)) {
                database.createObjectStore(FILE_STORE);
            }
            if (!database.objectStoreNames.contains(BACKUP_STORE)) {
                database.createObjectStore(BACKUP_STORE);
            }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(
            new StoreError("Could not open browser storage.")
        );
    });
    return databasePromise;
}

function withTransaction(storeNames, mode, action) {
    return openDatabase().then((database) => new Promise((resolve, reject) => {
        let transaction;
        try {
            transaction = database.transaction(storeNames, mode);
        } catch (error) {
            reject(error);
            return;
        }
        let outcome;
        let actionError = null;
        transaction.oncomplete = () => resolve(outcome);
        transaction.onerror = () => reject(
            actionError || transaction.error
            || new StoreError("Browser storage failed.")
        );
        transaction.onabort = () => reject(
            actionError || transaction.error
            || new StoreError("Browser storage was aborted.")
        );
        Promise.resolve()
            .then(() => action(transaction))
            .then((value) => { outcome = value; })
            .catch((error) => {
                actionError = error;
                try { transaction.abort(); } catch { /* already finished */ }
            });
    }));
}

export class BrowserStore {
    constructor(mode) {
        this.mode = mode;
        this.progressKey = `${mode}/progress.bin`;
        this.sidecarKey = `${mode}/progress.bin.tsc`;
    }

    async readAll() {
        return withTransaction([FILE_STORE], "readonly", async (transaction) => {
            const store = transaction.objectStore(FILE_STORE);
            const progress = toBytes(await requestPromise(store.get(this.progressKey)));
            const sidecar = toBytes(await requestPromise(store.get(this.sidecarKey)));
            return { progress, sidecar };
        });
    }

    // Used by sync: replace the log with an already-merged one.  The sidecar
    // is deliberately dropped, because timing records refer to a local log.
    async writeFiles(progress, sidecar = null) {
        const nextProgress = toBytes(progress);
        const nextSidecar = toBytes(sidecar);
        return withTransaction([FILE_STORE], "readwrite", async (transaction) => {
            const store = transaction.objectStore(FILE_STORE);
            if (nextProgress && nextProgress.length) {
                await requestPromise(store.put(nextProgress, this.progressKey));
            } else {
                await requestPromise(store.delete(this.progressKey));
            }
            if (nextSidecar && nextSidecar.length) {
                await requestPromise(store.put(nextSidecar, this.sidecarKey));
            } else {
                await requestPromise(store.delete(this.sidecarKey));
            }
        });
    }

    async appendRecord(record) {
        return withTransaction([FILE_STORE], "readwrite", async (transaction) => {
            const store = transaction.objectStore(FILE_STORE);
            const existing = toBytes(await requestPromise(store.get(this.progressKey)))
                || new Uint8Array(0);
            const usable = existing.length - (existing.length % RECORD_SIZE);
            const next = new Uint8Array(usable + RECORD_SIZE);
            next.set(existing.subarray(0, usable), 0);
            next.set(
                encodeRecord(record.ts, record.wordId, record.right),
                usable,
            );
            await requestPromise(store.put(next, this.progressKey));
            return next.length;
        });
    }

    async appendSidecar(recordBytes, creationMinute) {
        return withTransaction([FILE_STORE], "readwrite", async (transaction) => {
            const store = transaction.objectStore(FILE_STORE);
            const existing = toBytes(await requestPromise(store.get(this.sidecarKey)));
            const base = prepareSidecar(existing, creationMinute);
            const next = new Uint8Array(base.length + recordBytes.length);
            next.set(base, 0);
            next.set(recordBytes, base.length);
            await requestPromise(store.put(next, this.sidecarKey));
            return next.length;
        });
    }

    async backupFiles() {
        const { progress, sidecar } = await this.readAll();
        return { progress, sidecar };
    }

    // Replace the active log with imported bytes.  Whatever was there is
    // archived first in the same transaction, so an import never destroys the
    // previous log outright.
    async importFiles(progress, sidecar, stamp) {
        const nextProgress = toBytes(progress);
        if (!nextProgress || !nextProgress.length) {
            throw new StoreError("There is no progress file to import.");
        }
        const nextSidecar = toBytes(sidecar);
        return withTransaction(
            [FILE_STORE, BACKUP_STORE], "readwrite", async (transaction) => {
                const files = transaction.objectStore(FILE_STORE);
                const backups = transaction.objectStore(BACKUP_STORE);
                const previousProgress = toBytes(
                    await requestPromise(files.get(this.progressKey))
                );
                const previousSidecar = toBytes(
                    await requestPromise(files.get(this.sidecarKey))
                );
                let archived = null;
                if (previousProgress || previousSidecar) {
                    archived = `progress-import-${stamp}`;
                    if (previousProgress) {
                        await requestPromise(backups.put(
                            previousProgress,
                            `${this.mode}/${archived}.bin`,
                        ));
                    }
                    if (previousSidecar) {
                        await requestPromise(backups.put(
                            previousSidecar,
                            `${this.mode}/${archived}.bin.tsc`,
                        ));
                    }
                }
                await requestPromise(files.put(nextProgress, this.progressKey));
                if (nextSidecar) {
                    await requestPromise(files.put(nextSidecar, this.sidecarKey));
                } else {
                    await requestPromise(files.delete(this.sidecarKey));
                }
                return archived;
            },
        );
    }

    async archiveSidecar(stamp) {
        return withTransaction(
            [FILE_STORE, BACKUP_STORE], "readwrite", async (transaction) => {
                const files = transaction.objectStore(FILE_STORE);
                const backups = transaction.objectStore(BACKUP_STORE);
                const sidecar = toBytes(
                    await requestPromise(files.get(this.sidecarKey))
                );
                if (!sidecar) return null;
                const name = `progress-sidecar-${stamp}.tsc`;
                await requestPromise(backups.put(sidecar, `${this.mode}/${name}`));
                await requestPromise(files.delete(this.sidecarKey));
                return name;
            },
        );
    }

    async archiveAndClear(stamp) {
        return withTransaction(
            [FILE_STORE, BACKUP_STORE], "readwrite", async (transaction) => {
                const files = transaction.objectStore(FILE_STORE);
                const backups = transaction.objectStore(BACKUP_STORE);
                const progress = toBytes(
                    await requestPromise(files.get(this.progressKey))
                );
                const sidecar = toBytes(
                    await requestPromise(files.get(this.sidecarKey))
                );
                if (!progress && !sidecar) return null;
                if (sidecar) {
                    await requestPromise(backups.put(
                        sidecar,
                        `${this.mode}/progress-reset-${stamp}.bin.tsc`,
                    ));
                }
                if (progress) {
                    await requestPromise(backups.put(
                        progress,
                        `${this.mode}/progress-reset-${stamp}.bin`,
                    ));
                }
                await requestPromise(files.delete(this.progressKey));
                await requestPromise(files.delete(this.sidecarKey));
                return progress ? `progress-reset-${stamp}.bin` : null;
            },
        );
    }
}

// ---------------------------------------------------------------------------
// Settings (localStorage)
// ---------------------------------------------------------------------------
export function loadConfig(mode, ConfigClass, storage = null) {
    try {
        const target = storage || globalThis.localStorage;
        if (!target) return new ConfigClass();
        const raw = target.getItem(`${CONFIG_PREFIX}${mode}`);
        if (!raw) return new ConfigClass();
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            return new ConfigClass();
        }
        return ConfigClass.fromMapping(parsed);
    } catch {
        // A corrupt or unavailable settings store must not stop the trainer.
        return new ConfigClass();
    }
}

export function saveConfig(mode, values, storage = null) {
    try {
        const target = storage || globalThis.localStorage;
        if (!target) throw new Error("localStorage is unavailable");
        target.setItem(`${CONFIG_PREFIX}${mode}`, JSON.stringify(values));
    } catch (error) {
        throw new StoreError(`Could not save settings: ${error.message}`);
    }
}

// Every practice direction decides separately whether all English definitions
// are required.  Latin turns this on unless the user changes it.
export function loadRequireAll(mode, fallback = false, storage = null) {
    try {
        const target = storage || globalThis.localStorage;
        if (!target) return Boolean(fallback);
        const raw = target.getItem(`${REQUIRE_ALL_PREFIX}${mode}`);
        if (raw === null) return Boolean(fallback);
        return raw === "1" || raw === "true";
    } catch {
        return Boolean(fallback);
    }
}

export function saveRequireAll(mode, enabled, storage = null) {
    try {
        const target = storage || globalThis.localStorage;
        if (!target) throw new Error("localStorage is unavailable");
        target.setItem(`${REQUIRE_ALL_PREFIX}${mode}`, enabled ? "1" : "0");
    } catch (error) {
        throw new StoreError(`Could not save settings: ${error.message}`);
    }
}

// Card audio is off until the user turns it on for a direction that actually
// has recordings.  A missing or corrupt value falls back to off.
export function loadSoundEnabled(mode, storage = null) {
    try {
        const target = storage || globalThis.localStorage;
        if (!target) return false;
        return target.getItem(`${SOUND_PREFIX}${mode}`) === "1";
    } catch {
        return false;
    }
}

export function saveSoundEnabled(mode, enabled, storage = null) {
    try {
        const target = storage || globalThis.localStorage;
        if (!target) throw new Error("localStorage is unavailable");
        target.setItem(`${SOUND_PREFIX}${mode}`, enabled ? "1" : "0");
    } catch (error) {
        throw new StoreError(`Could not save settings: ${error.message}`);
    }
}

// Playback volume is a device preference shared by every direction.  Values
// above 1 boost quiet recordings through a Web Audio gain stage.
export function loadVolume(storage = null) {
    try {
        const target = storage || globalThis.localStorage;
        if (!target) return DEFAULT_VOLUME;
        const raw = target.getItem(VOLUME_KEY);
        if (raw === null) return DEFAULT_VOLUME;
        const value = Number(raw);
        if (!Number.isFinite(value)) return DEFAULT_VOLUME;
        return Math.min(MAX_VOLUME, Math.max(0, value));
    } catch {
        return DEFAULT_VOLUME;
    }
}

export function saveVolume(volume, storage = null) {
    const value = Number(volume);
    const clamped = Number.isFinite(value)
        ? Math.min(MAX_VOLUME, Math.max(0, value))
        : DEFAULT_VOLUME;
    try {
        const target = storage || globalThis.localStorage;
        if (!target) throw new Error("localStorage is unavailable");
        target.setItem(VOLUME_KEY, String(clamped));
    } catch (error) {
        throw new StoreError(`Could not save settings: ${error.message}`);
    }
}
