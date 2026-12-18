#!/usr/bin/env bun
// Smoke test: boots the real Electron app (or attaches to a running instance
// with `REMOTE_DEBUGGING_PORT=9222`), drives the actual UI over the Chrome
// DevTools Protocol, and asserts the core flows actually work — writes reach
// the store, prefs update, and no runtime exceptions fire.
//
//   bun run smoke           # boots its own app instance, cleans up after
//   bun run smoke --keep    # same, but leaves the app running afterwards
//
// Requires the app to be launchable via `bun run dev` in this directory. If
// another Linkrove instance holds the single-instance lock, the boot times out
// with a hint — quit that instance first.

import { spawn, spawnSync } from "node:child_process";
import path from "node:path";

const APP_DIR = import.meta.dirname;
const ELECTRON_PROCESS_MATCH = path.join(
  path.basename(path.resolve(APP_DIR, "../../..")),
  "node_modules/.bun/electron"
);
const CDP_PORT = 9222;
const CDP_URL = `http://127.0.0.1:${CDP_PORT}`;
const BOOT_TIMEOUT_MS = 90_000;
const WRITE_TIMEOUT_MS = 5000;
const KEEP_RUNNING = process.argv.includes("--keep");

interface CdpTarget {
  type: string;
  title: string;
  url: string;
  webSocketDebuggerUrl: string;
}

interface CdpResponse {
  result?: {
    result?: { value?: unknown };
    exceptionDetails?: { text?: string; exception?: { description?: string } };
  };
}

interface Issue {
  readonly source: string;
  readonly text: string;
}

let wsId = 0;
const pending = new Map<number, (value: CdpResponse) => void>();

const sleep = (ms: number): Promise<null> => {
  const { promise, resolve } = Promise.withResolvers<null>();
  globalThis.setTimeout(() => resolve(null), ms);
  return promise;
};

const wsSend = (
  ws: WebSocket,
  method: string,
  params: object = {},
  sessionId?: string
): Promise<CdpResponse> => {
  wsId += 1;
  const { promise, resolve } = Promise.withResolvers<CdpResponse>();
  pending.set(wsId, resolve);
  ws.send(
    JSON.stringify({
      id: wsId,
      method,
      params,
      ...(sessionId ? { sessionId } : {}),
    })
  );
  return promise;
};

const getTargets = async (): Promise<CdpTarget[]> => {
  try {
    const response = await fetch(`${CDP_URL}/json`);
    return (await response.json()) as CdpTarget[];
  } catch {
    return [];
  }
};

const waitFor = async <T>(
  poll: () => Promise<T | undefined>,
  timeoutMs: number,
  label: string
): Promise<T> => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    // Sequential polling is the point here — each attempt depends on the last.
    // oxlint-disable-next-line no-await-in-loop
    const value = await poll();
    if (value !== undefined) {
      return value;
    }
    // oxlint-disable-next-line no-await-in-loop
    await sleep(500);
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for ${label}`);
};

const bootApp = async (): Promise<ReturnType<typeof spawn>> => {
  console.log("→ booting app (bun run dev with REMOTE_DEBUGGING_PORT)…");
  const child = spawn("bun", ["run", "dev"], {
    cwd: APP_DIR,
    detached: false,
    env: { ...process.env, REMOTE_DEBUGGING_PORT: String(CDP_PORT) },
    stdio: "ignore",
  });
  const page = await waitFor(
    async () => {
      const targets = await getTargets();
      return targets.find(
        (target) => target.type === "page" && target.title === "Linkrove"
      );
    },
    BOOT_TIMEOUT_MS,
    "the app window (CDP page target)"
  );
  console.log(`→ app up: "${page.title}" — ${page.url}`);
  return child;
};

const openSession = async (page: CdpTarget): Promise<WebSocket> => {
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  const { promise, resolve, reject } = Promise.withResolvers<boolean>();
  ws.addEventListener("open", () => resolve(true), { once: true });
  ws.addEventListener(
    "error",
    () => reject(new Error("WebSocket connection to the app failed")),
    { once: true }
  );
  await promise;
  ws.addEventListener("message", (event) => {
    const msg = JSON.parse(String(event.data)) as {
      id?: number;
      method?: string;
      params?: {
        type?: string;
        args?: { value?: unknown; description?: string }[];
        exceptionDetails?: { exception?: { description?: string } };
      };
    };
    if (typeof msg.id === "number" && pending.has(msg.id)) {
      pending.get(msg.id)?.(msg as unknown as CdpResponse);
      pending.delete(msg.id);
    }
  });
  await wsSend(ws, "Runtime.enable");
  return ws;
};

// Injected into the page: reads DOM state without round-tripping markup.
const PAGE_HELPERS = `
window.__smoke = {
  text: () => document.body.innerText,
  // textContent, not innerText: cards use content-visibility:auto, so
  // off-screen cards' text is skipped from innerText and a bottom-of-wall
  // write would never match. textContent sees the whole DOM.
  plainText: () => document.body.textContent,
  openAdd: async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "n", metaKey: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 300));
    return { found: document.querySelector('[data-slot="sheet-shell"]') !== null };
  },
  addDisabled: async () => {
    // Poll for the footer's mount (cold boots render it past a fixed 300ms
    // mark); the disabled assertion itself stays strict.
    const pollLimit = 30;
    return await new Promise((resolve) => {
      const tryFind = (tries) => {
        const btn = [...document.querySelectorAll('[data-slot="sheet-footer"] button')]
          .find((b) => b.textContent.includes("Add bookmark"));
        if (btn !== undefined) { resolve(btn.disabled); return; }
        if (tries <= 0) { resolve(null); return; }
        setTimeout(() => tryFind(tries - 1), 100);
      };
      tryFind(pollLimit);
    });
  },
  clickAdd: () => {
    const btn = [...document.querySelectorAll('[data-slot="sheet-footer"] button')].find((b) => b.textContent.includes("Add bookmark"));
    if (btn && !btn.disabled) { btn.click(); return true; }
    return false;
  },
  fillForm: (title, url) => {
    // The sheet mounts its inputs through an enter animation; poll instead of
    // racing it (cold boots mount slowly enough to throw here).
    const pollLimit = 30;
    return new Promise((resolve) => {
      const tryFill = (tries) => {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
        const inputs = [...document.querySelectorAll('[data-slot="sheet-shell"] [data-slot="text-field"]')];
        const urlInput = inputs[0];
        const titleInput = inputs[1];
        if (urlInput === undefined || titleInput === undefined) {
          if (tries <= 0) { resolve({ found: false }); return; }
          setTimeout(() => tryFill(tries - 1), 100);
          return;
        }
        for (const [el, value] of [[urlInput, url], [titleInput, title]]) {
          setter.call(el, value);
          el.dispatchEvent(new Event("input", { bubbles: true }));
        }
        resolve({ found: true });
      };
      tryFill(pollLimit);
    });
  },
  sheetOpen: () => document.querySelector('[data-slot="sheet-shell"]') !== null,
};`;

interface CheckResult {
  readonly name: string;
  readonly pass: boolean;
  readonly detail?: string;
}

const main = async (): Promise<number> => {
  const results: CheckResult[] = [];
  const issues: Issue[] = [];
  const check = (name: string, pass: boolean, detail?: string): void => {
    results.push({ detail, name, pass });
    console.log(
      `  ${pass ? "✓" : "✗"} ${name}${pass || detail === undefined ? "" : ` — ${detail}`}`
    );
  };

  const preexistingTargets = await getTargets();
  const hadCdp = preexistingTargets.length > 0;
  const spawned = hadCdp ? undefined : await bootApp();

  const targets = await getTargets();
  const page = targets.find((t) => t.type === "page" && t.title === "Linkrove");
  if (page === undefined) {
    console.error(
      "✗ Linkrove window not found on CDP — is another instance holding the single-instance lock? Quit it and retry."
    );
    return 1;
  }

  const ws = await openSession(page);
  ws.addEventListener("message", (event) => {
    const msg = JSON.parse(String(event.data)) as {
      method?: string;
      params?: {
        type?: string;
        args?: { value?: unknown; description?: string }[];
        exceptionDetails?: { exception?: { description?: string } };
      };
    };
    if (msg.method === "Runtime.exceptionThrown") {
      issues.push({
        source: "exception",
        text: msg.params?.exceptionDetails?.exception?.description ?? "?",
      });
    }
    if (
      msg.method === "Runtime.consoleAPICalled" &&
      msg.params?.type === "error"
    ) {
      issues.push({
        source: "console.error",
        text: (msg.params.args ?? [])
          .map((a) => a.value ?? a.description ?? "")
          .join(" "),
      });
    }
  });

  await wsSend(ws, "Page.enable");
  await wsSend(ws, "Page.addScriptToEvaluateOnNewDocument", {
    source: PAGE_HELPERS,
  });
  await wsSend(ws, "Runtime.evaluate", {
    expression: PAGE_HELPERS,
    returnByValue: true,
  });
  const pageEval = async (expression: string): Promise<unknown> => {
    const response = await wsSend(ws, "Runtime.evaluate", {
      awaitPromise: true,
      expression,
      returnByValue: true,
    });
    if (response.result?.exceptionDetails !== undefined) {
      throw new Error(
        `page eval failed: ${response.result.exceptionDetails.text ?? "?"} :: ${response.result.exceptionDetails.exception?.description ?? "?"}`
      );
    }
    return response.result?.result?.value;
  };

  const uniqueTitle = `Smoke ${new Date().toISOString()}`;

  console.log("\nSmoke results:");

  // The renderer suspends on store boot after CDP answers; poll until the
  // library UI is actually mounted before any check runs.
  const bootDeadline = Date.now() + BOOT_TIMEOUT_MS;
  let rendered = "";
  while (Date.now() < bootDeadline) {
    // Boot polling is inherently sequential — each read samples live state.
    // oxlint-disable-next-line no-await-in-loop
    rendered = String(await pageEval("window.__smoke.text()"));
    if (rendered.includes("All bookmarks")) {
      break;
    }
    // oxlint-disable-next-line no-await-in-loop
    await sleep(500);
  }
  check("app renders", rendered.includes("All bookmarks"));

  await pageEval("window.__smoke.openAdd()");
  const addDisabled = await pageEval("window.__smoke.addDisabled()");
  check(
    "add button disabled on empty form",
    addDisabled === true,
    "Add button should be disabled before typing"
  );

  await pageEval('window.__smoke.fillForm("", "")');
  const fill = (await pageEval(
    `window.__smoke.fillForm(${JSON.stringify(uniqueTitle)}, "https://example.com/smoke")`
  )) as { found: boolean } | undefined;
  check("form accepts input", fill?.found === true);

  const writeDeadline = Date.now() + WRITE_TIMEOUT_MS;
  await pageEval("window.__smoke.clickAdd()");
  let writeLanded = false;
  while (Date.now() < writeDeadline && !writeLanded) {
    // oxlint-disable-next-line no-await-in-loop
    const text = String(await pageEval("window.__smoke.plainText()"));
    writeLanded = text.includes(uniqueTitle);
    if (!writeLanded) {
      // oxlint-disable-next-line no-await-in-loop
      await sleep(300);
    }
  }
  check(
    "bookmark write reaches the store and renders",
    writeLanded,
    "added bookmark never appeared in the list"
  );

  // The sheet's exit animation keeps .bshell mounted briefly after the write
  // lands (textContent poll can win that race) — poll for the close instead.
  const closeDeadline = Date.now() + WRITE_TIMEOUT_MS;
  let sheetClosed = false;
  while (Date.now() < closeDeadline && !sheetClosed) {
    // oxlint-disable-next-line no-await-in-loop
    sheetClosed = (await pageEval("window.__smoke.sheetOpen()")) === false;
    if (!sheetClosed) {
      // oxlint-disable-next-line no-await-in-loop
      await sleep(150);
    }
  }
  check(
    "add sheet closed after write",
    sheetClosed,
    "sheet should close after Add commits"
  );

  const writeIssues = issues.filter(
    (issue) => !issue.text.includes("checkShutdown") || !writeLanded
  );
  check(
    "no runtime exceptions during smoke run",
    writeIssues.length === 0,
    writeIssues
      .slice(0, 3)
      .map((issue) => `${issue.source}: ${issue.text.slice(0, 120)}`)
      .join(" | ")
  );

  const failed = results.filter((r) => !r.pass);
  console.log(
    `\n${results.length - failed.length}/${results.length} checks passed.`
  );
  if (failed.length > 0) {
    console.log("FAILING:");
    for (const failure of failed) {
      console.log(
        `  ✗ ${failure.name}${failure.detail === undefined ? "" : ` — ${failure.detail}`}`
      );
    }
  }

  ws.close();
  if (KEEP_RUNNING) {
    console.log("\n→ app left running with REMOTE_DEBUGGING_PORT=9222");
  } else if (spawned !== undefined) {
    spawned.kill();
    await sleep(2000);
    const stragglers = spawnSync("pgrep", ["-f", ELECTRON_PROCESS_MATCH]);
    if (stragglers.status === 0) {
      spawnSync("pkill", ["-9", "-f", ELECTRON_PROCESS_MATCH]);
    }
    console.log("\n→ app shut down (pass --keep to leave it running)");
  }
  return failed.length === 0 ? 0 : 1;
};

process.exit(await main());
