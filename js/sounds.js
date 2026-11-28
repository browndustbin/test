/* Optional card audio.
 *
 * A practice direction can keep one recording per card id.  Card 0 is
 * 0000.mp3, card 42 is 0042.mp3.  The directory is detected at boot by an
 * optional index.json, or by probing 0000.mp3 when no index is present.
 */
export const SOUND_EXTENSION = "mp3";
export const SOUND_MANIFEST = "index.json";
export const SOUND_PROBE_ID = 0;

export function soundFileName(id) {
    if (id === null || id === undefined || id === "") return null;
    const value = Number(id);
    if (!Number.isInteger(value) || value < 0) return null;
    return `${String(value).padStart(4, "0")}.${SOUND_EXTENSION}`;
}

export function soundUrl(base, id) {
    const name = soundFileName(id);
    if (!base || !name) return null;
    return `${String(base).replace(/\/+$/, "")}/${name}`;
}

// index.json can be a plain array of ids or {"ids": [...]}.  Anything else
// is ignored so a malformed manifest falls back to the first-file probe.
export function parseSoundIndex(payload) {
    const ids = Array.isArray(payload)
        ? payload
        : payload && Array.isArray(payload.ids)
            ? payload.ids
            : null;
    if (!ids) return null;
    const result = new Set();
    for (const raw of ids) {
        const id = Number(raw);
        if (Number.isInteger(id) && id >= 0) result.add(id);
    }
    return result;
}

export async function loadSoundIndex(base, fetchImpl = null) {
    if (!base) return { available: false, ids: null };
    const doFetch = fetchImpl || globalThis.fetch;
    if (typeof doFetch !== "function") {
        return { available: false, ids: null };
    }
    const root = String(base).replace(/\/+$/, "");
    try {
        const response = await doFetch(`${root}/${SOUND_MANIFEST}`, {
            cache: "no-cache",
        });
        if (response && response.ok) {
            const ids = parseSoundIndex(await response.json());
            if (ids) return { available: ids.size > 0, ids };
        }
    } catch {
        // A missing or malformed manifest falls through to the probe.
    }
    try {
        const response = await doFetch(soundUrl(root, SOUND_PROBE_ID), {
            method: "HEAD",
            cache: "no-cache",
        });
        return { available: Boolean(response && response.ok), ids: null };
    } catch {
        return { available: false, ids: null };
    }
}

// A card's recording id is normally its own id.  The mixed German deck
// interleaves both directions, so its cards carry the DE → EN id as
// german_id; English-prompt cards are excluded because the German recording
// would reveal the answer.
export function cardSoundId(card, info = null) {
    if (!card) return null;
    if (info && Array.isArray(info.soundDirections)) {
        if (!info.soundDirections.includes(card.direction)) return null;
    }
    const field = info && info.soundId ? info.soundId : "id";
    const value = card[field];
    if (value === null || value === undefined || value === "") return null;
    const id = Number(value);
    return Number.isInteger(id) && id >= 0 ? id : null;
}

export function hasSound(index, id) {
    if (!index || !index.available) return false;
    if (index.ids) return index.ids.has(Number(id));
    return soundFileName(id) !== null;
}
