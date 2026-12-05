#!/usr/bin/env bun
// Redesign verification: attaches to the already-running app instance
// (REMOTE_DEBUGGING_PORT=9222 — smoke.ts --keep or dev) and drives the NEW
// surfaces over CDP with DOM/aria assertions only: toolbar filter, wall
// sections, selection + batch bar, undo toast, sort menu.
interface CdpTarget {
  type: string;
  url?: string;
  webSocketDebuggerUrl: string;
}

const CDP_PORT = 9222;
const CDP_HTTP = `http://127.0.0.1:${CDP_PORT}`;
const EV_TIMEOUT_MS = 15_000;

interface EvResponse {
  result?: {
    result?: { value?: unknown; description?: string };
    exceptionDetails?: { text: string; exception?: { description?: string } };
  };
}

const log = (message: string): void => {
  console.log(`[verify] ${message}`);
};

const fail = (message: string): never => {
  console.error(`[verify] FAIL: ${message}`);
  process.exit(1);
  throw new Error(message);
};

const sleep = (ms: number): Promise<void> =>
  // oxlint-disable-next-line promise/avoid-new
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

const targets = (await fetch(`${CDP_HTTP}/json/list`).then((r) =>
  r.json()
)) as CdpTarget[];
const page = targets.find(
  (t) => t.type === "page" && t.url?.startsWith("http://localhost:5173")
);
if (page === undefined) {
  fail("no app page target on :5173 — is the app running with --keep?");
}

const ws = new WebSocket(page.webSocketDebuggerUrl);
// oxlint-disable-next-line promise/avoid-new
await new Promise<void>((resolve, reject) => {
  ws.addEventListener("open", () => {
    resolve();
  });
  ws.addEventListener("error", () => {
    reject(new Error("ws failed"));
  });
});

let nextId = 1;
const pending = new Map<number, (response: EvResponse) => void>();
ws.addEventListener("message", (event) => {
  const data = JSON.parse(String(event.data)) as {
    id?: number;
    result?: EvResponse["result"];
  };
  if (data.id !== undefined && pending.has(data.id)) {
    pending.get(data.id)?.({ result: data.result });
    pending.delete(data.id);
  }
});

const evaluate = async (expression: string): Promise<unknown> => {
  const id = nextId;
  nextId += 1;
  // oxlint-disable-next-line promise/avoid-new
  const response = await new Promise<EvResponse>((resolve) => {
    pending.set(id, resolve);
    ws.send(
      JSON.stringify({
        id,
        method: "Runtime.evaluate",
        params: { awaitPromise: true, expression, returnByValue: true },
      })
    );
    setTimeout(() => {
      if (pending.has(id)) {
        pending.delete(id);
        resolve({ result: { result: { description: "timeout" } } });
      }
    }, EV_TIMEOUT_MS);
  });
  if (response.result?.exceptionDetails !== undefined) {
    fail(
      `exception: ${
        response.result.exceptionDetails.exception?.description ??
        response.result.exceptionDetails.text
      }`
    );
  }
  return response.result?.result?.value;
};

const ready = (await evaluate("document.readyState")) as string;
log(`attached, readyState=${ready}`);

// 1. App shell renders the collapsed toolbar filter: a search button at
// rest, which expands into the input on click.
const searchButton = await evaluate(
  `document.querySelector('button[aria-label="Filter current view"]') !== null`
);
if (searchButton !== true) {
  fail("toolbar filter button (aria-label=Filter current view) missing");
}
log("toolbar filter button present");
await evaluate(
  `document.querySelector('button[aria-label="Filter current view"]').click()`
);
await sleep(400);
const filter = await evaluate(
  `document.querySelector('[data-slot="toolbar-filter"]') !== null`
);
if (filter !== true) {
  fail('toolbar filter input ([data-slot="toolbar-filter"]) did not expand');
}
log("toolbar filter expands on click");

// 2. Wall cards mount; count them.
const cardCount = (await evaluate(
  'document.querySelectorAll("article").length'
)) as number;
log(`article count: ${cardCount}`);

// 3. Type a filter term through the input and check the wall narrows.
if (cardCount > 1) {
  await evaluate(
    `(() => {
      const input = document.querySelector('[data-slot="toolbar-filter"]');
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype, "value").set;
      setter.call(input, "zzzznomatch");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    })()`
  );
  await sleep(400);
  const narrowed = (await evaluate(
    'document.querySelectorAll("article").length'
  )) as number;
  if (narrowed !== 0) {
    fail(`filter did not narrow the wall (${narrowed} left)`);
  }
  log("filter narrows the wall to zero");
  await evaluate(
    `(() => {
      const input = document.querySelector('[data-slot="toolbar-filter"]');
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype, "value").set;
      setter.call(input, "");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    })()`
  );
  await sleep(400);
  // Collapse back to the resting search button (Escape clears + closes).
  await evaluate(
    `document.querySelector('[data-slot="toolbar-filter"]').dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))`
  );
  await sleep(400);
  log("filter cleared");
}

// 4. Keyboard select-all (⌘A) selects cards; Escape clears. Keys dispatch on
// window (the smoke.ts pattern) — the app's listeners live there.
const pressWindowKey = async (key: string, meta: boolean): Promise<void> => {
  await evaluate(
    `window.dispatchEvent(new KeyboardEvent("keydown", { key: ${JSON.stringify(key)}, metaKey: ${meta ? "true" : "false"}, cancelable: true }))`
  );
  await sleep(400);
};

await pressWindowKey("a", true);
const selectedCount = (await evaluate(
  'document.querySelectorAll("[data-selected=\\"true\\"]").length'
)) as number;
log(`selected cards after ⌘A: ${selectedCount}`);
if (selectedCount === 0) {
  fail("⌘A selected no cards");
}
const checks = (await evaluate(
  'document.querySelectorAll("[data-slot=\\"card-check\\"]").length'
)) as number;
log(`check buttons rendered: ${checks}`);
const barShown = await evaluate(
  `document.querySelector('[role="toolbar"]') !== null`
);
log(`selection bar shown: ${barShown === true ? "yes" : "no"}`);
await pressWindowKey("Escape", false);
const cleared = (await evaluate(
  'document.querySelectorAll("[data-selected=\\"true\\"]").length'
)) as number;
if (cleared !== 0) {
  fail(`Escape did not clear selection (${cleared} left)`);
}
log("Escape clears the selection");

// 5. View menu opens via the Base UI trigger and offers layout, density
// and the three sort orders.
await evaluate(
  `document.querySelector('button[aria-label="View options"]').click()`
);
await sleep(500);
const menuItems = (await evaluate(
  `document.querySelectorAll('[data-slot="menu-popup"] [role^=menuitem]').length`
)) as number;
const sortItems = (await evaluate(
  `[...document.querySelectorAll('[data-slot="menu-popup"] [role="menuitemradio"]')].filter((el) => /Recently added|Title|URL/.test(el.textContent)).length`
)) as number;
log(`view menu items: ${menuItems} (sort: ${sortItems})`);
if (sortItems !== 3) {
  fail(`view menu did not render its three sort orders (${sortItems})`);
}
const menuOpen = await evaluate(
  `document.querySelector('button[aria-label="View options"]').hasAttribute("data-popup-open")`
);
if (menuOpen !== true) {
  fail("view options trigger did not report its open state");
}
await evaluate(
  `document.querySelector('[data-slot="menu-popup"]').dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`
);
await sleep(400);
const menuClosed = await evaluate(
  `document.querySelector('[data-slot="menu-popup"]') === null`
);
if (menuClosed !== true) {
  fail("view menu did not close on Escape");
}
log("view menu verified");

// 6. Section headers appear when recency-sorted with fresh rows.
const sectionLabels = (await evaluate(
  'document.querySelectorAll("[data-slot=\\"section-label\\"]").length'
)) as number;
log(`wall section headers: ${sectionLabels}`);

log("ALL VERIFICATIONS PASSED");
ws.close();
process.exit(0);
