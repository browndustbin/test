#!/usr/bin/env node
/* Owner export and cleanup of public.suggestions.
 *
 * Row-level security only lets a signed-in account see its own suggestion
 * rows, so reviewing all of them needs the Supabase secret/service-role key.
 * Keep that key in .env (gitignored); never commit it or paste it into chat.
 *
 *   node tools/review-suggestions.mjs
 *   node tools/review-suggestions.mjs --clear
 *
 * Writes review/suggestions.md (human review, joined with the deck cards)
 * and review/suggestions.json (raw rows).  With --clear, it also deletes the
 * rows returned by this export.  Always update the decks first and keep the
 * JSON file until the cleanup has succeeded.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const OUT_DIR = join(ROOT, "review");
const PAGE_SIZE = 1000;
const MODES = ["de_en", "en_de", "de_multi", "fr_en", "la_en"];
const CLEAR = process.argv.includes("--clear");

try {
    process.loadEnvFile(join(ROOT, ".env"));
} catch {
    // No .env file: fall back to environment variables.
}

function fail(message) {
    console.error(message);
    process.exit(1);
}

function supabaseUrl() {
    if (process.env.SUPABASE_URL) {
        return process.env.SUPABASE_URL.replace(/\/+$/, "");
    }
    const source = readFileSync(join(ROOT, "js", "sync.js"), "utf8");
    const match = source.match(/const SUPABASE_URL = "([^"]+)"/);
    if (!match) fail("Could not find SUPABASE_URL in js/sync.js.");
    return match[1].replace(/\/+$/, "");
}

const key = process.env.SUPABASE_SERVICE_ROLE_KEY
    || process.env.SUPABASE_SECRET_KEY
    || "";
if (!key) {
    fail(
        "Missing SUPABASE_SERVICE_ROLE_KEY.\n"
        + "Create a .env file in the project root (it is gitignored) with:\n"
        + "  SUPABASE_SERVICE_ROLE_KEY=your-secret-or-service-role-key\n"
        + "Find it in Supabase under Project Settings -> API keys. This key\n"
        + "bypasses row-level security, so keep it local and never commit it."
    );
}

const baseUrl = supabaseUrl();

async function fetchPage(offset) {
    const query = "select=*&order=id.asc"
        + `&limit=${PAGE_SIZE}&offset=${offset}`;
    const response = await fetch(
        `${baseUrl}/rest/v1/suggestions?${query}`,
        {
            headers: {
                apikey: key,
                Authorization: `Bearer ${key}`,
                Accept: "application/json",
            },
        },
    );
    if (!response.ok) {
        const body = await response.text().catch(() => "");
        if (
            response.status === 403
            && /permission denied for table suggestions/i.test(body)
        ) {
            fail(
                "The service role cannot read public.suggestions yet.\n"
                + "Run this once in the Supabase SQL editor, then retry:\n"
                + "  grant select on public.suggestions to service_role;\n"
                + "The latest supabase.sql includes this grant."
            );
        }
        fail(
            `Supabase returned ${response.status} ${response.statusText}`
            + (body ? `: ${body.slice(0, 400)}` : "")
        );
    }
    const rows = await response.json();
    if (!Array.isArray(rows)) {
        fail("Supabase returned an unexpected suggestions payload.");
    }
    return rows;
}

async function fetchSuggestions() {
    const rows = [];
    for (let offset = 0; ; offset += PAGE_SIZE) {
        const page = await fetchPage(offset);
        rows.push(...page);
        if (page.length < PAGE_SIZE) break;
    }
    return rows;
}

async function clearSuggestions(rows) {
    const ids = [...new Set(rows.map((row) => Number(row.id)))]
        .filter((id) => Number.isSafeInteger(id) && id >= 0);
    let deleted = 0;
    for (let index = 0; index < ids.length; index += 100) {
        const chunk = ids.slice(index, index + 100);
        const query = `id=in.(${chunk.join(",")})`;
        const response = await fetch(
            `${baseUrl}/rest/v1/suggestions?${query}`,
            {
                method: "DELETE",
                headers: {
                    apikey: key,
                    Authorization: `Bearer ${key}`,
                    Prefer: "return=minimal",
                },
            },
        );
        if (!response.ok) {
            const body = await response.text().catch(() => "");
            if (
                response.status === 403
                && /permission denied for table suggestions/i.test(body)
            ) {
                fail(
                    "The service role cannot delete suggestion rows yet.\n"
                    + "Run this once in the Supabase SQL editor, then retry:\n"
                    + "  grant delete on public.suggestions to service_role;\n"
                    + "The latest supabase.sql includes this grant."
                );
            }
            fail(
                `Clearing suggestions failed: ${response.status} `
                + `${response.statusText}`
                + (body ? `: ${body.slice(0, 400)}` : "")
            );
        }
        deleted += chunk.length;
    }
    return deleted;
}

const decks = new Map();

function deckFor(mode) {
    if (!MODES.includes(mode)) return null;
    if (!decks.has(mode)) {
        try {
            const raw = readFileSync(
                join(ROOT, "data", mode, "words.json"), "utf8"
            );
            const list = JSON.parse(raw);
            decks.set(
                mode,
                new Map(list.map((word) => [Number(word.id), word]))
            );
        } catch {
            decks.set(mode, new Map());
        }
    }
    return decks.get(mode);
}

function answerList(word, field) {
    return Array.isArray(word && word[field]) ? word[field] : [];
}

function deckCardLine(mode, wordId) {
    const deck = deckFor(mode);
    if (!deck) return "*(unknown mode)*";
    const word = deck.get(Number(wordId));
    if (!word) {
        return `*(id ${wordId} not found in data/${mode}/words.json)*`;
    }
    if (mode === "de_en") {
        return `${word.de} -> ${answerList(word, "en").join(" / ")}`;
    }
    if (mode === "fr_en") {
        return `${word.fr} -> ${answerList(word, "en").join(" / ")}`;
    }
    if (mode === "la_en") {
        return `${word.la} -> ${answerList(word, "en").join(" / ")}`;
    }
    if (mode === "de_multi") {
        const direction = word.direction === "de_en" ? "DE -> EN" : "EN -> DE";
        return `[${direction}] ${word.prompt} -> `
            + answerList(word, "answers").join(" / ");
    }
    return `${word.prompt} -> ${answerList(word, "answers").join(" / ")}`;
}

function shortUser(userId) {
    const value = String(userId || "");
    return value ? value.slice(0, 8) : "unknown";
}

function markdownFor(rows) {
    const byMode = new Map(MODES.map((mode) => [mode, []]));
    for (const row of rows) {
        const mode = String(row.mode || "");
        if (!byMode.has(mode)) byMode.set(mode, []);
        byMode.get(mode).push(row);
    }
    const accounts = new Set(rows.map((row) => row.user_id).filter(Boolean));
    const lines = [
        "# Suggestion review",
        "",
        `Generated ${new Date().toISOString()} - `
        + `${rows.length} suggestion${rows.length === 1 ? "" : "s"} from `
        + `${accounts.size} account${accounts.size === 1 ? "" : "s"}.`,
        "",
        "| Mode | Suggestions | Distinct cards |",
        "| --- | ---: | ---: |",
    ];
    for (const [mode, list] of byMode) {
        if (!list.length) continue;
        const cards = new Set(list.map((row) => row.word_id));
        lines.push(`| ${mode} | ${list.length} | ${cards.size} |`);
    }
    lines.push("");

    for (const [mode, list] of byMode) {
        if (!list.length) continue;
        list.sort((a, b) => (
            Number(a.word_id) - Number(b.word_id)
            || String(a.created_at).localeCompare(String(b.created_at))
        ));
        lines.push(`## ${mode}`, "");
        for (const row of list) {
            const wordId = Number(row.word_id);
            const typed = JSON.stringify(row.typed_answers ?? []);
            const accepted = JSON.stringify(row.accepted_answers ?? []);
            const details = JSON.stringify(row.details ?? {});
            const typo = row.details && Array.isArray(row.details.typoAnswers)
                ? row.details.typoAnswers : [];
            lines.push(
                `### Card ${wordId}`,
                "",
                `- **Stored prompt:** ${row.prompt || "*(empty)*"}`,
                `- **Deck card:** ${deckCardLine(mode, wordId)}`,
                ...(typo.length
                    ? [`- **Typo attempt:** ${JSON.stringify(typo)}`]
                    : []),
                `- **Typed:** ${typed}`,
                `- **Accepted:** ${accepted}`,
                `- **Details:** ${details}`,
                `- **Reported:** ${row.created_at || "unknown"}`
                + ` by ${shortUser(row.user_id)}`,
                "",
            );
        }
    }
    return lines.join("\n");
}

const rows = await fetchSuggestions();
rows.sort((a, b) => (
    MODES.indexOf(a.mode) - MODES.indexOf(b.mode)
    || Number(a.word_id) - Number(b.word_id)
    || String(a.created_at).localeCompare(String(b.created_at))
));

mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(
    join(OUT_DIR, "suggestions.json"),
    `${JSON.stringify(rows, null, 2)}\n`,
);
writeFileSync(join(OUT_DIR, "suggestions.md"), markdownFor(rows));

console.log(
    `Wrote ${rows.length} suggestion${rows.length === 1 ? "" : "s"} to `
    + "review/suggestions.md (raw rows in review/suggestions.json)."
);
for (const mode of MODES) {
    const count = rows.filter((row) => row.mode === mode).length;
    if (count) console.log(`  ${mode}: ${count}`);
}

if (CLEAR) {
    const deleted = await clearSuggestions(rows);
    console.log(
        deleted
            ? `Cleared ${deleted} suggestion${deleted === 1 ? "" : "s"} `
                + "from public.suggestions."
            : "No suggestion rows to clear."
    );
}
