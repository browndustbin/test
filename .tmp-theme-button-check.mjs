import fs from "node:fs";
import path from "node:path";

const BASE = "http://127.0.0.1:9340";
const PAGE = "http://127.0.0.1:8948/";
const SHOTS = ".tmp-theme-shots";
fs.mkdirSync(SHOTS, { recursive: true });

const targets = await (await fetch(`${BASE}/json/list`)).json();
const target = targets.find((entry) => entry.type === "page");
if (!target) throw new Error("No page target in Edge.");

const socket = new WebSocket(target.webSocketDebuggerUrl);
const pending = new Map();
const pageErrors = [];
let nextId = 1;

socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id) {
        const waiter = pending.get(message.id);
        if (!waiter) return;
        pending.delete(message.id);
        if (message.error) waiter.reject(new Error(message.error.message));
        else waiter.resolve(message.result);
        return;
    }
    if (message.method === "Runtime.exceptionThrown") {
        pageErrors.push(
            message.params.exceptionDetails.exception?.description
            || message.params.exceptionDetails.text
        );
    }
};

await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
});

function send(method, params = {}) {
    const id = nextId++;
    return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        socket.send(JSON.stringify({ id, method, params }));
    });
}

async function evaluate(expression) {
    const result = await send("Runtime.evaluate", {
        expression,
        awaitPromise: true,
        returnByValue: true,
        userGesture: true,
    });
    if (result.exceptionDetails) {
        throw new Error(
            result.exceptionDetails.exception?.description
            || result.exceptionDetails.text
        );
    }
    return result.result.value;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(expression, label, timeout = 8000) {
    const started = Date.now();
    while (Date.now() - started < timeout) {
        if (await evaluate(expression)) return;
        await sleep(50);
    }
    throw new Error(`Timed out waiting for ${label}`);
}

async function screenshot(name) {
    const result = await send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.resolve(SHOTS, `${name}.png`), Buffer.from(result.data, "base64"));
}

await send("Page.enable");
await send("Runtime.enable");
await send("Network.enable");
await send("Network.setCacheDisabled", { cacheDisabled: true });
await send("Emulation.setDeviceMetricsOverride", {
    width: 1200,
    height: 800,
    deviceScaleFactor: 1,
    mobile: false,
});
await send("Page.navigate", { url: PAGE });
await waitFor(
    `!document.getElementById("classic-question-text").textContent.includes("Loading")`,
    "boot",
);
await sleep(250);

const layout = await evaluate(`(() => {
    const rect = (id) => {
        const r = document.getElementById(id).getBoundingClientRect();
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
    };
    const mode = rect("mode-switch");
    const theme = rect("theme-button");
    const settings = rect("settings-button");
    return {
        mode,
        theme,
        settings,
        modeThemeGap: theme.left - mode.right,
        themeSettingsGap: settings.left - theme.right,
        themeMenuInitiallyHidden: document.getElementById("theme-menu").hidden,
        settingsThemeOptions: document.querySelectorAll("#settings-panel .theme-option").length,
        settingsThemeRows: document.querySelectorAll("#settings-panel .settings-themes").length,
        themeOptions: [...document.querySelectorAll("#theme-menu .theme-option")].map((a) => a.textContent),
        hash: location.hash,
        bg: getComputedStyle(document.body).backgroundColor,
    };
})()`);

await evaluate(`document.getElementById("theme-button").click()`);
await waitFor(`!document.getElementById("theme-menu").hidden`, "theme menu");
await sleep(150);
const menuOpen = await evaluate(`(() => {
    const button = document.getElementById("theme-button");
    const menu = document.getElementById("theme-menu");
    const r = menu.getBoundingClientRect();
    const b = button.getBoundingClientRect();
    return {
        hidden: menu.hidden,
        expanded: button.getAttribute("aria-expanded"),
        top: r.top,
        bottom: r.bottom,
        right: r.right,
        buttonTop: b.top,
        gap: b.top - r.bottom,
        active: [...menu.querySelectorAll(".theme-option")]
            .filter((a) => getComputedStyle(a).backgroundColor !== "rgba(0, 0, 0, 0)")
            .map((a) => ({ id: a.id, text: a.textContent })),
        focus: document.activeElement.id,
    };
})()`);
await screenshot("theme-menu");

await evaluate(`document.getElementById("theme-paper").click()`);
await waitFor(`location.hash === "#theme-paper"`, "paper hash");
await waitFor(`document.getElementById("theme-menu").hidden`, "menu after paper");
await sleep(150);
const paper = await evaluate(`(() => ({
    bg: getComputedStyle(document.body).backgroundColor,
    menuHidden: document.getElementById("theme-menu").hidden,
    expanded: document.getElementById("theme-button").getAttribute("aria-expanded"),
    focus: document.activeElement.id,
    hash: location.hash,
}))()`);
await screenshot("theme-paper-main");

// Mode and theme menus are mutually exclusive.
await evaluate(`document.getElementById("mode-switch").click()`);
await waitFor(`!document.getElementById("mode-menu").hidden`, "mode menu");
await evaluate(`document.getElementById("theme-button").click()`);
await sleep(100);
const exclusivity = await evaluate(`(() => ({
    modeHidden: document.getElementById("mode-menu").hidden,
    themeHidden: document.getElementById("theme-menu").hidden,
}))()`);
await evaluate(`document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
await sleep(100);
const escaped = await evaluate(`(() => ({
    hidden: document.getElementById("theme-menu").hidden,
    expanded: document.getElementById("theme-button").getAttribute("aria-expanded"),
}))()`);

// Reloading keeps the selected theme.
await send("Page.reload");
await waitFor(
    `!document.getElementById("classic-question-text").textContent.includes("Loading")`,
    "reload",
);
await sleep(200);
const reloaded = await evaluate(`(() => ({
    hash: location.hash,
    bg: getComputedStyle(document.body).backgroundColor,
    menuHidden: document.getElementById("theme-menu").hidden,
}))()`);

await evaluate(`document.getElementById("settings-button").click()`);
await waitFor(`!document.getElementById("settings-panel").hidden`, "settings");
await sleep(100);
const settings = await evaluate(`(() => ({
    themeOptions: document.querySelectorAll("#settings-panel .theme-option").length,
    themeRows: document.querySelectorAll("#settings-panel .settings-themes").length,
    title: document.getElementById("settings-title").textContent,
}))()`);
await screenshot("settings-no-theme");
await evaluate(`document.getElementById("settings-close").click()`);

console.log(JSON.stringify({
    layout,
    menuOpen,
    paper,
    exclusivity,
    escaped,
    reloaded,
    settings,
}, null, 2));
console.log("PAGE_ERRORS", JSON.stringify(pageErrors));
socket.close();
