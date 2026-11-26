const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const targets = await fetch("http://127.0.0.1:9222/json/list").then((r) => r.json());
const page = targets.find((target) => target.type === "page");
if (!page) throw new Error("No CDP page target.");

const ws = new WebSocket(page.webSocketDebuggerUrl);
const pending = new Map();
const exceptions = [];
let nextId = 1;
ws.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (message.id) {
        const entry = pending.get(message.id);
        if (!entry) return;
        pending.delete(message.id);
        if (message.error) entry.reject(new Error(message.error.message));
        else entry.resolve(message.result);
        return;
    }
    if (message.method === "Runtime.exceptionThrown") {
        exceptions.push(
            message.params.exceptionDetails.text
            + ": "
            + (message.params.exceptionDetails.exception?.description || "")
        );
    }
});
await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", reject, { once: true });
});
function send(method, params = {}) {
    const id = nextId++;
    ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
}
async function evaluate(expression) {
    const result = await send("Runtime.evaluate", {
        expression,
        awaitPromise: true,
        returnByValue: true,
    });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
    return result.result.value;
}
async function waitForBoot() {
    for (let attempt = 0; attempt < 40; attempt += 1) {
        await sleep(250);
        const ready = await evaluate(
            `document.getElementById("classic-question-text")?.textContent !== "Loading…"`
        ).catch(() => false);
        if (ready) return;
    }
    throw new Error("The trainer did not boot.");
}

await send("Runtime.enable");
await send("Page.enable");
await send("Emulation.setDeviceMetricsOverride", {
    width: 1200,
    height: 800,
    deviceScaleFactor: 1,
    mobile: false,
});
await send("Page.navigate", { url: "http://127.0.0.1:8000/" });
await waitForBoot();

await evaluate(`document.getElementById("settings-button").click()`);
await sleep(200);
const before = await evaluate(`(() => {
    const button = document.getElementById("sync-button");
    const rect = button.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const hit = document.elementFromPoint(x, y);
    return {
        settingsHidden: document.getElementById("settings-panel").hidden,
        syncHidden: document.getElementById("sync-panel").hidden,
        buttonRect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
        cdpPoint: { x, y },
        hit: hit && (hit.id || hit.className || hit.tagName)
    };
})()`);
console.log("BEFORE", JSON.stringify(before));

await send("Input.dispatchMouseEvent", {
    type: "mousePressed",
    x: before.cdpPoint.x,
    y: before.cdpPoint.y,
    button: "left",
    clickCount: 1,
});
await send("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    x: before.cdpPoint.x,
    y: before.cdpPoint.y,
    button: "left",
    clickCount: 1,
});
await sleep(300);
console.log("AFTER", JSON.stringify(await evaluate(`(() => {
    const panel = document.getElementById("sync-panel");
    const rect = panel.getBoundingClientRect();
    return {
        settingsHidden: document.getElementById("settings-panel").hidden,
        syncHidden: panel.hidden,
        signedOutHidden: document.getElementById("sync-signed-out").hidden,
        signedInHidden: document.getElementById("sync-signed-in").hidden,
        panelRect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
        error: document.getElementById("sync-error").textContent,
        focused: document.activeElement && (document.activeElement.id || document.activeElement.tagName),
        button: document.getElementById("sync-button").textContent
    };
})()`)));

await evaluate(`document.getElementById("sync-close").click()`);
await sleep(100);
console.log("CLOSE", JSON.stringify(await evaluate(`({
    syncHidden: document.getElementById("sync-panel").hidden,
    settingsHidden: document.getElementById("settings-panel").hidden
})`)));
console.log("EXCEPTIONS", JSON.stringify(exceptions));
ws.close();
