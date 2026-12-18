#!/usr/bin/env bun
// CDP driver for the Linkrove renderer: --doctor, eval, --screenshot.
// Recipe: .claude/skills/verify-desktop/SKILL.md

import { writeFileSync } from "node:fs";

const CDP_URL = "http://127.0.0.1:9222";

interface CdpTarget {
  readonly title: string;
  readonly type: string;
  readonly url: string;
  readonly webSocketDebuggerUrl: string;
}

interface CdpReply {
  readonly result?: {
    readonly data?: string;
    readonly exceptionDetails?: {
      readonly exception?: { readonly description?: string };
    };
    readonly result?: { readonly value?: unknown };
  };
}

const fetchTargets = async (): Promise<CdpTarget[]> => {
  try {
    const response = await fetch(`${CDP_URL}/json`);
    if (!response.ok) {
      return [];
    }
    return (await response.json()) as CdpTarget[];
  } catch {
    return [];
  }
};

const findAppTarget = async (): Promise<CdpTarget | undefined> => {
  const targets = await fetchTargets();
  return targets.find(
    (target) => target.type === "page" && target.title === "Linkrove"
  );
};

const openSession = async (target: CdpTarget): Promise<WebSocket> => {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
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
  return ws;
};

let wsId = 0;
const pending = new Map<number, (reply: CdpReply) => void>();

const call = (
  ws: WebSocket,
  method: string,
  params: Record<string, unknown>
): Promise<CdpReply> => {
  wsId += 1;
  const id = wsId;
  const { promise, resolve } = Promise.withResolvers<CdpReply>();
  pending.set(id, resolve);
  ws.send(JSON.stringify({ id, method, params }));
  return promise;
};

const evaluate = async (
  ws: WebSocket,
  expression: string
): Promise<unknown> => {
  const reply = await call(ws, "Runtime.evaluate", {
    awaitPromise: true,
    expression,
    returnByValue: true,
  });
  const details = reply.result?.exceptionDetails;
  if (details !== undefined) {
    const description = details.exception?.description ?? "?";
    throw new Error(`eval failed: ${description}`);
  }
  return reply.result?.result?.value;
};

const shoot = async (ws: WebSocket, path: string): Promise<void> => {
  const reply = await call(ws, "Page.captureScreenshot", { format: "png" });
  const data = reply.result?.data;
  if (typeof data !== "string") {
    throw new TypeError("screenshot failed: no data returned");
  }
  writeFileSync(path, Buffer.from(data, "base64"));
  console.log(`→ screenshot written: ${path}`);
};

const main = async (): Promise<number> => {
  const args = process.argv.slice(2);
  const doctor = args.includes("--doctor");
  const screenshotIndex = args.indexOf("--screenshot");
  const screenshotPath =
    screenshotIndex === -1
      ? undefined
      : (args[screenshotIndex + 1] ?? undefined);
  const positional = args.filter(
    (arg, index) => !arg.startsWith("--") && args[index - 1] !== "--screenshot"
  );
  if (!doctor && positional.length === 0 && screenshotPath === undefined) {
    console.error(
      'usage: bun scripts/drive.ts [--doctor] ["<js>"] [--screenshot <path>]'
    );
    return 1;
  }

  const target = await findAppTarget();
  if (target === undefined) {
    console.error(
      "✗ no Linkrove page target on CDP :9222 — boot with: cd apps/desktop && bun run smoke --keep"
    );
    return 1;
  }
  const ws = await openSession(target);
  ws.addEventListener("message", (event) => {
    const msg = JSON.parse(String(event.data)) as { id?: number };
    const resolve =
      typeof msg.id === "number" ? pending.get(msg.id) : undefined;
    if (resolve === undefined) {
      return;
    }
    pending.delete(msg.id);
    resolve(msg as CdpReply);
  });

  if (doctor) {
    const value = await evaluate(
      ws,
      "document.body ? document.body.innerText : ''"
    );
    const text = typeof value === "string" ? value : "";
    const ready = text.includes("All bookmarks") || text.includes("Settings");
    console.log(
      JSON.stringify(
        { app: target.url, ready, sample: text.slice(0, 120) },
        null,
        2
      )
    );
    ws.close();
    return ready ? 0 : 1;
  }

  for (const expression of positional) {
    try {
      // Sequential evals are the point — each may mutate page state.
      // oxlint-disable-next-line no-await-in-loop
      const value = await evaluate(ws, expression);
      console.log(
        typeof value === "string" ? value : JSON.stringify(value, null, 2)
      );
    } catch (error) {
      console.error(String(error));
      return 1;
    }
  }

  if (screenshotPath !== undefined) {
    await shoot(ws, screenshotPath);
  }
  ws.close();
  return 0;
};

process.exit(await main());
