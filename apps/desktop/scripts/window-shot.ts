#!/usr/bin/env bun
// Native-window screenshot of the Linkrove app: captures the COMPOSITED
// window (macOS vibrancy / backdrop blur included), which CDP
// Page.captureScreenshot cannot see — it grabs the renderer layer only, so
// transparent regions come out flat with no desktop behind them.
//
//   bun scripts/window-shot.ts <out.png>
//
// macOS-only. Requires screen-recording permission for the calling terminal
// (window names from CGWindowList need it) and the sandbox disabled.
// Confirms the app is up via CDP :9222 before capturing.
//
// Window discovery uses CGWindowListCopyWindowInfo via a small Swift helper
// (scripts/window-discover.swift) — NOT System Events: other Electron apps
// (editors, harnesses) share the process name "Electron", System Events'
// process matching returned stale owners in practice, and the JXA ObjC
// bridge segfaults on CGWindowListCopyWindowInfo. Matching the exact CG
// window NAME plus owner name, then capturing by CG window number with
// `screencapture -l`, never grabs the wrong window: on no match it errors
// with the window names it saw.

import { execFileSync } from "node:child_process";

const CDP_URL = "http://127.0.0.1:9222";
const WINDOW_TITLE = "Linkrove";

const [outPath] = process.argv.slice(2);
if (outPath === undefined) {
  console.error("usage: bun scripts/window-shot.ts <out.png>");
  process.exit(1);
}

const fetchTargets = async (): Promise<
  {
    readonly title: string;
    readonly type: string;
    readonly webSocketDebuggerUrl: string;
  }[]
> => {
  const response = await fetch(`${CDP_URL}/json`);
  return (await response.json()) as {
    readonly title: string;
    readonly type: string;
    readonly webSocketDebuggerUrl: string;
  }[];
};

let appUp = false;
try {
  const targets = await fetchTargets();
  appUp = targets.some((t) => t.type === "page" && t.title === WINDOW_TITLE);
} catch {
  appUp = false;
}
if (!appUp) {
  console.error(
    `✗ no ${WINDOW_TITLE} page target on CDP :9222 — boot with: cd apps/desktop && bun run smoke --keep`
  );
  process.exit(1);
}

// Raise the window first: macOS stops recompositing occluded windows, and
// `screencapture -l` then returns a STALE frame (captured the previous
// theme/view). Page.bringToFront re-activates the window so the capture is
// of the current state.
const sleep = (ms: number): Promise<null> => {
  const { promise, resolve } = Promise.withResolvers<null>();
  globalThis.setTimeout(() => {
    resolve(null);
  }, ms);
  return promise;
};

const bringToFront = async (): Promise<void> => {
  const targets = await fetchTargets();
  const page = targets.find(
    (t) => t.type === "page" && t.title === WINDOW_TITLE
  );
  if (page === undefined) {
    throw new Error("page target vanished");
  }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  const opened = Promise.withResolvers<null>();
  ws.addEventListener(
    "open",
    () => {
      opened.resolve(null);
    },
    { once: true }
  );
  ws.addEventListener(
    "error",
    () => {
      opened.reject(new Error("CDP WebSocket connection failed"));
    },
    { once: true }
  );
  await opened.promise;
  const reply = Promise.withResolvers<null>();
  ws.addEventListener("message", (event) => {
    const msg = JSON.parse(String(event.data)) as { id?: number };
    if (msg.id === 1) {
      reply.resolve(null);
    }
  });
  ws.send(JSON.stringify({ id: 1, method: "Page.bringToFront", params: {} }));
  globalThis.setTimeout(() => {
    reply.resolve(null);
  }, 2000);
  await reply.promise;
  ws.close();
};

try {
  await bringToFront();
  await sleep(300);
} catch (error) {
  console.error(`✗ could not raise the window: ${String(error)}`);
  process.exit(1);
}

// Discovery via the Swift helper — prints {"num", "pid"} on success,
// diagnostics on stderr otherwise. The pid is then activated: an occluded
// window is throttled by Electron (visibilityState "hidden") and screencapture
// would grab a STALE frame — raising the app forces a fresh composite.
let windowNumber = "";
try {
  const stdout = execFileSync(
    "swift",
    [`${String(import.meta.dirname)}/window-discover.swift`],
    { encoding: "utf-8" }
  ) as string;
  const parsed = JSON.parse(stdout.trim()) as {
    readonly num: number;
    readonly pid: number;
  };
  windowNumber = String(parsed.num);
  if (parsed.pid > 0) {
    execFileSync(
      "osascript",
      [
        "-e",
        `tell application "System Events" to set frontmost of (first process whose unix id is ${String(parsed.pid)}) to true`,
      ],
      { encoding: "utf-8" }
    );
    await sleep(400);
  }
  console.log(`→ window ${windowNumber} located and activated`);
} catch (error) {
  const stderr =
    typeof error === "object" && error !== null && "stderr" in error
      ? String((error as { readonly stderr: unknown }).stderr)
      : "";
  console.error(`✗ could not locate the window: ${stderr || String(error)}`);
  process.exit(1);
}

try {
  execFileSync("screencapture", ["-x", "-o", `-l${windowNumber}`, outPath], {
    encoding: "utf-8",
  });
} catch (error) {
  console.error(`✗ screencapture failed: ${String(error)}`);
  console.error(
    "  (needs screen-recording permission for the calling terminal)"
  );
  process.exit(1);
}
console.log(`→ window captured: ${outPath}`);
