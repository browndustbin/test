/* Answer checking with the same small typo tolerance as the desktop build.
 *
 * Case, punctuation, spacing and parenthetical explanations are ignored.  A
 * leading English "the" or "to" is optional.  One edit is forgiven for
 * answers of four or more characters and two edits for eight or more.
 */
const TWO = 2;

export function casefold(text) {
    return String(text).normalize("NFKC").toLowerCase().replace(/ß/g, "ss");
}

export function normalize(text) {
    let result = casefold(text);
    result = result.replace(/[’‘]/g, "'").replace(/[“”]/g, '"');
    // Apostrophes and quotes disappear so contractions compare cleanly.
    result = result.replace(/['"]/g, "");
    result = result.replace(/[-–—]/g, " ").replace(/\//g, " ");
    result = result.replace(/&/g, " and ");
    // Drop parenthetical explanations.
    result = result.replace(/\([^)]*\)/g, " ");
    result = result.replace(/[.!?,;:"`]/g, " ");
    result = result.replace(/\s+/g, " ").trim();
    result = result.replace(/^(?:the|to)\s+/, "");
    // Spacing is not meaningful: "hand washing" matches "handwashing".
    return result.replace(/\s+/g, "");
}

function variants(answer) {
    const pieces = String(answer).split(/\s*(?:\/|;|\bor\b)\s*/);
    const result = [];
    for (const piece of pieces) {
        const cleaned = normalize(piece);
        if (cleaned) result.push(cleaned);
    }
    const whole = normalize(answer);
    if (whole && !result.includes(whole)) result.push(whole);
    return result;
}

function distance(leftText, rightText) {
    const left = Array.from(leftText);
    const right = Array.from(rightText);
    if (left.join("") === right.join("")) return 0;
    if (!left.length) return right.length;
    if (!right.length) return left.length;

    let previousPrevious = [];
    let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
    for (let i = 1; i <= left.length; i += 1) {
        const current = [i];
        for (let j = 1; j <= right.length; j += 1) {
            const insert = current[j - 1] + 1;
            const remove = previous[j] + 1;
            const substitute = previous[j - 1] + (left[i - 1] !== right[j - 1] ? 1 : 0);
            let value = Math.min(insert, remove, substitute);
            if (
                i > 1 && j > 1 &&
                left[i - 1] === right[j - 2] &&
                left[i - 2] === right[j - 1]
            ) {
                value = Math.min(value, previousPrevious[j - 2] + 1);
            }
            current.push(value);
        }
        previousPrevious = previous;
        previous = current;
    }
    return previous[right.length];
}

export function typoLimit(length) {
    if (length >= 8) return TWO;
    if (length >= 4) return 1;
    return 0;
}

// VTP6's all-definitions mode treats commas, slashes and semicolons as
// separators between definitions.  Parentheses stay with their definition, so
// a comma inside "(sport, music)" does not start a new one.
export function splitDefinitions(answers) {
    const list = typeof answers === "string"
        ? [answers]
        : Array.from(answers || [], String);
    const result = [];
    for (const answer of list) {
        let current = "";
        let depth = 0;
        for (const character of String(answer)) {
            if (character === "(") depth += 1;
            if (character === ")" && depth > 0) depth -= 1;
            if (
                depth === 0
                && (character === ","
                    || character === "/"
                    || character === ";")
            ) {
                if (current.trim()) result.push(current.trim());
                current = "";
            } else {
                current += character;
            }
        }
        if (current.trim()) result.push(current.trim());
    }
    return result;
}

export function check(typed, answers) {
    const list = typeof answers === "string" ? [answers] : Array.from(answers || []);
    const typedNormalized = normalize(typed);
    if (!typedNormalized) {
        return { outcome: "wrong", matched: null, distance: null };
    }

    const accepted = [];
    for (const answer of list) {
        for (const variant of variants(answer)) {
            accepted.push([variant, answer]);
        }
    }

    for (const [variant, original] of accepted) {
        if (typedNormalized === variant) {
            return { outcome: "right", matched: original, distance: 0 };
        }
    }

    let best = null;
    for (const [variant, original] of accepted) {
        const current = distance(typedNormalized, variant);
        if (best === null || current < best[0]) {
            best = [current, variant, original];
        }
    }
    if (best !== null) {
        const [edits, variant, original] = best;
        if (edits <= typoLimit(Math.max(typedNormalized.length, variant.length))) {
            return { outcome: "typo", matched: original, distance: edits };
        }
        return { outcome: "wrong", matched: original, distance: edits };
    }
    return { outcome: "wrong", matched: null, distance: null };
}
