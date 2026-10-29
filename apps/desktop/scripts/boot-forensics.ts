#!/usr/bin/env bun
// Dev-boot forensics runner (throwaway diagnostic, not part of the build).
// Answers the (A)/(B) bisect for the dev-only snapshot boot failure:
//   (A) leader exports header-valid but corrupt snapshot bytes, vs
//   (B) page realm's sqlite stack mishandles good bytes.
//
// Browser-level Target.setAutoAttach (flatten) with waitForDebuggerOnStart
// pauses every realm before its first script; we eval a byte-capture shim,
// resume, record the script census, then replay the captured snapshot through
// each realm's own sqlite stack.
// Usage: bun scripts/boot-forensics.ts [--attach-existing]

/* oxlint-disable no-explicit-any, require-unicode-regexp, no-await-in-loop, promise/avoid-new, promise/prefer-await-to-then, promise/prefer-await-to-callbacks, no-use-before-define, no-promise-executor-return, unicorn/no-negated-condition, unicorn/prefer-single-call */

interface CdpVersion {
  Browser?: string;
  webSocketDebuggerUrl?: string;
}
interface TargetInfo {
  targetId: string;
  type: string;
  title: string;
  url: string;
}
interface WsMessage {
  id?: number;
  method?: string;
  params?: any;
  sessionId?: string;
  result?: any;
  error?: { message: string };
}

const CDP_PORT = 9222;
const CDP_URL = `http://127.0.0.1:${CDP_PORT}`;
const CONNECT_TIMEOUT_MS = 120_000;
const BOOT_TIMEOUT_MS = 150_000;
const ATTACH_EXISTING = process.argv.includes("--attach-existing");

const stamp = new Date().toISOString().replaceAll(/[:.]/g, "-");
const OUT_DIR = `${process.env.TMPDIR ?? "/tmp"}/boot-forensics-${stamp}`;
await Bun.write(Bun.file(`${OUT_DIR}/.keep`), "");

const reportLines: string[] = [];
const report = (line = "") => {
  console.log(line);
  reportLines.push(line);
};

const sleep = (ms: number): Promise<null> => {
  const { promise, resolve } = Promise.withResolvers<null>();
  globalThis.setTimeout(() => resolve(null), ms);
  return promise;
};

const cdp: { ws: WebSocket | null } = { ws: null };
let msgId = 0;
const pending = new Map<number, (value: any) => void>();
const pendingTimers = new Map<number, number>();
const eventHandlers = new Map<
  string,
  Set<(params: any, sessionId?: string) => void>
>();

const send = <T = any>(
  method: string,
  params: object = {},
  sessionId?: string
): Promise<T> => {
  msgId += 1;
  const id = msgId;
  const { promise, resolve, reject } = Promise.withResolvers<T>();
  pending.set(id, resolve);
  const timer = globalThis.setTimeout(() => {
    if (pending.has(id)) {
      pending.delete(id);
      reject(new Error(`CDP timeout: ${method}`));
    }
  }, 45_000);
  pendingTimers.set(id, timer);
  cdp.ws?.send(
    JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })
  );
  return promise;
};

const on = (
  method: string,
  handler: (params: any, sessionId?: string) => void
) => {
  if (!eventHandlers.has(method)) {
    eventHandlers.set(method, new Set());
  }
  eventHandlers.get(method)?.add(handler);
};

const connectBrowser = async (): Promise<string> => {
  const deadline = Date.now() + CONNECT_TIMEOUT_MS;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${CDP_URL}/json/version`);
      const version = (await response.json()) as CdpVersion;
      if (version.webSocketDebuggerUrl !== undefined) {
        return version.webSocketDebuggerUrl;
      }
    } catch {
      // endpoint not up yet — keep polling
    }
    await sleep(250);
  }
  throw new Error(`CDP endpoint did not come up on :${CDP_PORT}`);
};

const makeShim = (realm: string): string => `
(() => {
  if (globalThis.__FD) return 'already';
  const W = (globalThis.__FD = { realm: ${JSON.stringify(realm)}, seq: 0, snaps: [] });
  const log = (...args) => {
    try {
      const line = args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
      console.log('[FD]', ${JSON.stringify(realm)}, line);
    } catch {}
  };
  const sha = async (bytes) => {
    try {
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      return [...new Uint8Array(digest)].map((x) => x.toString(16).padStart(2, '0')).join('').slice(0, 20);
    } catch { return 'sha-err'; }
  };
  const isSqlite = (u8) =>
    u8.length > 16 && u8[0] === 83 && u8[1] === 81 && u8[2] === 76 && u8[3] === 105;
  const tagsOf = (value) => {
    const out = [];
    const seen = new Set();
    const walk = (x, depth) => {
      if (depth > 4 || x === null || x === undefined || typeof x !== 'object' || seen.has(x)) return;
      seen.add(x);
      if (typeof x._tag === 'string' && x._tag.length < 64 && !out.includes(x._tag)) out.push(x._tag);
      if (Array.isArray(x)) { for (const y of x) walk(y, depth + 1); return; }
      let keys;
      try { keys = Object.keys(x); } catch { return; }
      for (const k of keys) { try { walk(x[k], depth + 1); } catch {} }
    };
    walk(value, 0);
    return out.slice(0, 8);
  };
  const collectBufs = (value, out, depth = 0, seen = new Set()) => {
    if (depth > 4 || value === null || value === undefined || seen.has(value)) return out;
    if (value instanceof ArrayBuffer) { out.push(value); return out; }
    if (ArrayBuffer.isView(value)) { out.push(value.buffer); return out; }
    if (typeof value !== 'object') return out;
    seen.add(value);
    if (Array.isArray(value)) { for (const item of value) collectBufs(item, out, depth + 1, seen); return out; }
    let keys;
    try { keys = Object.keys(value); } catch { return out; }
    for (const k of keys) { try { collectBufs(value[k], out, depth + 1, seen); } catch {} }
    return out;
  };
  const handle = (bufs, dir, peer, tags) => {
    for (const ab of bufs) {
      try {
        const u8 = new Uint8Array(ab);
        const len = u8.byteLength;
        if (len < 64) continue;
        W.seq += 1;
        const n = W.seq;
        log(dir, '#' + n, 'len=' + len, 'peer=' + peer, 'tags=[' + tags.join(',') + ']');
        sha(u8).then((s) => {
          log('sha#' + n, s);
          if (isSqlite(u8) && W.snaps.length < 8) {
            log('SQLITE-SNAPSHOT', '#' + n, 'len=' + len, 'sha=' + s,
              'head=' + [...u8.slice(0, 32)].map((x) => String(x.toString(16).padStart(2, '0'))).join(' '));
            W.snaps.push({ dir, n, len, sha: s, tags, bytes: u8.slice() });
          }
        });
      } catch {}
    }
  };
  const sniffExit = (data, dir) => {
    try {
      if (Array.isArray(data) && (data[0] === 0 || data[1] !== undefined)) {
        const p = data[1];
        const exit = p && typeof p === 'object' && p.exit !== undefined ? p.exit : p;
        if (exit && typeof exit === 'object' && exit._tag !== undefined && exit._tag !== 'Success') {
          log('EXIT-FAIL', dir, exit._tag, JSON.stringify(exit).slice(0, 1800));
        }
      }
    } catch {}
  };
  const patchProto = (proto, label) => {
    if (!proto || typeof proto.postMessage !== 'function' || proto.postMessage.__fd) return;
    const orig = proto.postMessage;
    proto.postMessage = function (...args) {
      try {
        sniffExit(args[0], 'tx');
        const bufs = collectBufs(args[0], []);
        if (bufs.length > 0) handle(bufs, 'tx', label, tagsOf(args[0]));
      } catch {}
      return orig.apply(this, args);
    };
    proto.postMessage.__fd = true;
  };
  patchProto(MessagePort.prototype, 'MessagePort');
  if (typeof Worker !== 'undefined') patchProto(Worker.prototype, 'Worker');
  if (globalThis.SharedWorker) patchProto(SharedWorker.prototype, 'SharedWorker');
  const listenerMap = new WeakMap();
  const wrapProtos = [[MessagePort.prototype, 'MessagePort']];
  if (typeof Worker !== 'undefined') wrapProtos.push([Worker.prototype, 'Worker']);
  if (globalThis.SharedWorker) wrapProtos.push([SharedWorker.prototype, 'SharedWorker']);
  for (const [proto, label] of wrapProtos) {
    if (!proto || typeof proto.addEventListener !== 'function' || proto.addEventListener.__fd) continue;
    const origAdd = proto.addEventListener;
    const origRemove = proto.removeEventListener;
    proto.addEventListener = function (type, listener, options) {
      if (type === 'message' && typeof listener === 'function' && !listenerMap.has(listener)) {
        const wrapped = function (ev) {
          try {
            sniffExit(ev?.data, 'rx');
            const bufs = collectBufs(ev?.data, []);
            if (bufs.length > 0) handle(bufs, 'rx', label, tagsOf(ev?.data));
          } catch {}
          return listener.call(this, ev);
        };
        listenerMap.set(listener, wrapped);
        listenerMap.set(wrapped, listener);
        return origAdd.call(this, type, wrapped, options);
      }
      return origAdd.call(this, type, listener, options);
    };
    proto.addEventListener.__fd = true;
    proto.removeEventListener = function (type, listener, options) {
      if (type === 'message' && listenerMap.has(listener)) {
        const wrapped = listenerMap.get(listener);
        listenerMap.delete(listener);
        listenerMap.delete(wrapped);
        return origRemove.call(this, type, wrapped, options);
      }
      return origRemove.call(this, type, listener, options);
    };
    proto.removeEventListener.__fd = true;
  }
  log('installed');
  return 'installed';
})()
`;

// ------------------------------------------------------------------- the probe

const makeProbe = (realm: string, urls: string[]): string => `
(async () => {
  const R = {
    realm: ${JSON.stringify(realm)},
    snaps: (globalThis.__FD?.snaps ?? []).map((s) => ({ dir: s.dir, n: s.n, len: s.len, sha: s.sha, tags: s.tags })),
    steps: [],
  };
  const step = (k, v) => R.steps.push({ k, v: typeof v === 'string' ? v.slice(0, 300) : v });
  const sha = async (bytes) => {
    try {
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      return [...new Uint8Array(digest)].map((x) => x.toString(16).padStart(2, '0')).join('').slice(0, 20);
    } catch { return 'sha-err'; }
  };
  const errOf = (e) => ({
    msg: String(e?.message ?? e).slice(0, 300),
    stack: String(e?.stack ?? '').split('\\n').slice(0, 10).join(' | ').slice(0, 1200),
  });
  try {
    const urls = ${JSON.stringify(urls)};
    let EffectNs; let sqliteDbFactoryF; let WaSqliteMod; let waFactoryMod;
    const sqliteApiUrls = [];
    for (const u of urls) {
      try {
        const m = await import(u);
        if (!EffectNs && m.Effect && typeof m.Effect.runPromise === 'function') {
          EffectNs = m.Effect; step('Effect@', u);
        }
        if (!sqliteDbFactoryF && typeof m.sqliteDbFactory === 'function') {
          sqliteDbFactoryF = m.sqliteDbFactory; step('sqliteDbFactory@', u);
        }
        if (!WaSqliteMod && typeof m.Factory === 'function' && u.includes('wa-sqlite') && !u.endsWith('.mjs')) {
          WaSqliteMod = m; sqliteApiUrls.push(u); step('sqlite-api@', u);
        }
        if (!waFactoryMod && typeof m.default === 'function' && /[a-z-]*[.]mjs$/u.test(u) && u.includes('wa-sqlite')) {
          waFactoryMod = m; step('wasm-factory@', u);
        }
      } catch (e) { step('import-fail', u.slice(-70) + ' :: ' + String(e?.message ?? e).slice(0, 80)); }
    }
    R.sqliteApiUrl = sqliteApiUrls[0] ?? null;
    const ok = { EffectNs: EffectNs !== undefined, sqliteDbFactoryF: sqliteDbFactoryF !== undefined, WaSqliteMod: WaSqliteMod !== undefined, waFactoryMod: waFactoryMod !== undefined };
    if (!ok.EffectNs || !ok.sqliteDbFactoryF || !ok.WaSqliteMod || !ok.waFactoryMod) {
      R.error = { msg: 'probe wiring incomplete', have: ok };
      return R;
    }
    const sqlite3 = WaSqliteMod.Factory(await waFactoryMod.default());
    const makeDb = sqliteDbFactoryF({ sqlite3 });
    const makeInMemory = async () => EffectNs.runPromise(makeDb({ _tag: 'in-memory' }));
    const snaps = globalThis.__FD?.snaps ?? [];
    const pick = snaps.find((s) => s.dir === 'rx' && s.len > 4096) ?? snaps.find((s) => s.len > 4096);
    if (pick === undefined) { R.error = { msg: 'no captured snapshot in this realm' }; return R; }
    R.probed = { dir: pick.dir, n: pick.n, bytesSha: await sha(pick.bytes), len: pick.len };
    const db = await makeInMemory();
    try {
      db.import(pick.bytes);
      step('import', 'ok');
    } catch (e) {
      R.importError = errOf(e);
    }
    try {
      R.masterCount = db.select('select count(*) as count from sqlite_master');
    } catch (e) {
      R.selectError = errOf(e);
    }
    try {
      R.integrity = db.select('pragma integrity_check').slice(0, 4);
    } catch (e) {
      R.integrityError = errOf(e);
    }
    try {
      const exported = db.export();
      R.exportLen = exported.byteLength;
      R.exportHead = [...new Uint8Array(exported).slice(0, 16)]
        .map((x) => x.toString(16).padStart(2, '0')).join(' ');
      const db2 = await makeInMemory();
      db2.import(exported);
      R.reimportCount = db2.select('select count(*) as count from sqlite_master');
    } catch (e) {
      R.roundtripError = errOf(e);
    }
  } catch (e) {
    R.error = errOf(e);
  }
  return R;
})()
`;

const makeOpfsProbe = (realm: string): string => `
(async () => {
  const R = { realm: ${JSON.stringify(realm)}, files: [] };
  const shaHex = async (bytes) => {
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return [...new Uint8Array(digest)].map((x) => x.toString(16).padStart(2, '0')).join('').slice(0, 20);
  };
  try {
    const root = await navigator.storage.getDirectory();
    const found = [];
    const walk = async (dir, prefix, depth) => {
      if (depth > 5 || found.length > 200) return;
      for await (const entry of dir.entries()) {
        const name = entry[0];
        const handle = entry[1];
        if (handle.kind === 'directory') await walk(handle, prefix + name + '/', depth + 1);
        else found.push({ path: prefix + name, handle });
      }
    };
    await walk(root, '', 0);
    for (const file of found) {
      const item = { path: file.path };
      try {
        const blob = await file.handle.getFile();
        const buf = new Uint8Array(await blob.arrayBuffer());
        item.size = buf.byteLength;
        item.shaFull = await shaHex(buf);
        const payload = buf.slice(4096);
        item.shaPayload = await shaHex(payload);
        item.head32 = [...buf.slice(4096, 4128)].map((x) => x.toString(16).padStart(2, '0')).join(' ');
        if (buf.byteLength > 4096 && buf.byteLength <= 10 * 1024 * 1024) {
          let bin = '';
          for (let i = 0; i < payload.length; i += 0x8000) {
            bin += String.fromCharCode.apply(null, payload.subarray(i, i + 0x8000));
          }
          item.payloadB64 = btoa(bin);
        }
      } catch (e) { item.error = String(e?.message ?? e).slice(0, 120); }
      R.files.push(item);
    }
  } catch (e) { R.error = String(e?.message ?? e).slice(0, 200); }
  return R;
})()
`;

// -------------------------------------------------------------------- sessions

interface RealmSession {
  sessionId: string;
  label: string;
  targetId: string;
  type: string;
  url: string;
  urls: string[];
  consoleLog: { type: string; text: string }[];
  exceptions: { text: string; stack: string }[];
}

const realms = new Map<string, RealmSession>();

const classify = (info: TargetInfo): string => {
  if (info.type === "page") {
    return info.url.startsWith("devtools:") ? "devtools" : "page";
  }
  if (info.type === "shared_worker" || /shared.?worker/iu.test(info.url)) {
    return "shared-worker";
  }
  if (
    info.type === "worker" &&
    /livestore[.]worker|worker_file/u.test(info.url)
  ) {
    return "leader";
  }
  if (info.type === "worker") {
    return "worker-other";
  }
  return `other-${info.type}`;
};

const realmByLabel = (label: string): RealmSession | undefined =>
  [...realms.values()].find((r) => r.label === label);

const evalInRealm = async (
  sessionId: string,
  expression: string,
  awaitPromise = false
): Promise<any> => {
  const response = await send<any>(
    "Runtime.evaluate",
    { awaitPromise, expression, returnByValue: true },
    sessionId
  );
  if (
    response !== null &&
    typeof response === "object" &&
    response.exceptionDetails !== undefined
  ) {
    const detail = response.exceptionDetails;
    return {
      error: `${detail.text} ${detail.exception?.description ?? ""}`.slice(
        0,
        500
      ),
    };
  }
  return response?.result?.value;
};

const formatConsoleArg = (arg: any): string => {
  if (arg === null || arg === undefined) {
    return "";
  }
  if (typeof arg.value === "string") {
    return arg.value;
  }
  if (arg.description !== undefined) {
    return String(arg.description).slice(0, 300);
  }
  try {
    return JSON.stringify(arg).slice(0, 200);
  } catch {
    return "";
  }
};

on("Target.attachedToTarget", (params) => {
  void (async () => {
    const sessionId = params.sessionId as string;
    const targetInfo = params.targetInfo as TargetInfo;
    const waiting = params.waitingForDebugger === true;
    const label = classify(targetInfo);
    realms.set(sessionId, {
      consoleLog: [],
      exceptions: [],
      label,
      sessionId,
      targetId: targetInfo.targetId,
      type: targetInfo.type,
      url: targetInfo.url,
      urls: [],
    });
    report(
      `[attach] ${label} (${targetInfo.type}) waiting=${waiting} url=${targetInfo.url.slice(0, 110)}`
    );
    try {
      await send("Runtime.enable", {}, sessionId);
      await send("Debugger.enable", {}, sessionId);
      if (targetInfo.type === "page") {
        await send("Page.enable", {}, sessionId);
      }
      await send(
        "Target.setAutoAttach",
        { autoAttach: true, flatten: true, waitForDebuggerOnStart: true },
        sessionId
      );
    } catch (error) {
      report(
        `[attach] enable failed for ${label}: ${String(error).slice(0, 120)}`
      );
    }
    try {
      const shimResult = await evalInRealm(sessionId, makeShim(label));
      const installed = typeof shimResult === "string";
      report(
        `[attach] shim on ${label}: ${installed ? shimResult : JSON.stringify(shimResult).slice(0, 200)}`
      );
    } catch (error) {
      report(
        `[attach] shim eval failed on ${label}: ${String(error).slice(0, 160)}`
      );
    }
    if (label === "page" && ATTACH_EXISTING) {
      try {
        await send(
          "Page.addScriptToEvaluateOnNewDocument",
          { source: makeShim(label) },
          sessionId
        );
        await send("Page.reload", { ignoreCache: true }, sessionId);
        report("[attach] reloaded pre-existing page with shim registered");
      } catch (error) {
        report(`[attach] reload failed: ${String(error).slice(0, 160)}`);
      }
    }
    if (waiting) {
      try {
        await send("Runtime.runIfWaitingForDebugger", {}, sessionId);
      } catch (error) {
        report(
          `[attach] resume failed for ${label}: ${String(error).slice(0, 120)}`
        );
      }
    }
  })().catch((error) =>
    report(`[attach] handler error: ${String(error).slice(0, 160)}`)
  );
});

on("Debugger.scriptParsed", (params, sessionId) => {
  const realm = realms.get(sessionId ?? "");
  if (
    realm !== undefined &&
    typeof params?.url === "string" &&
    params.url.length > 4
  ) {
    realm.urls.push(params.url);
  }
});

on("Runtime.consoleAPICalled", (params, sessionId) => {
  const realm = realms.get(sessionId ?? "");
  if (realm === undefined) {
    return;
  }
  const text = (params?.args ?? []).map(formatConsoleArg).join(" ");
  realm.consoleLog.push({ text, type: params?.type ?? "?" });
  if (params?.type === "error" || text.includes("[FD]")) {
    const mark = params?.type === "error" ? "!!" : "· ";
    report(`${mark} [${realm.label}] (${params?.type}) ${text.slice(0, 900)}`);
  }
});

on("Runtime.exceptionThrown", (params, sessionId) => {
  const realm = realms.get(sessionId ?? "");
  if (realm === undefined) {
    return;
  }
  const detail = params?.exceptionDetails ?? {};
  const frames = detail.stackTrace?.callFrames ?? [];
  const stack = frames
    .map(
      (frame: any) =>
        `${frame.functionName ?? "?"} @ ${frame.url ?? "?"}:${(frame.lineNumber ?? 0) + 1}`
    )
    .slice(0, 8)
    .join(" | ");
  const entry = {
    stack,
    text: `${detail.text ?? "?"} ${detail.exception?.description ?? ""}`.slice(
      0,
      600
    ),
  };
  realm.exceptions.push(entry);
  report(`!! [${realm.label}] exception: ${entry.text.slice(0, 300)}`);
  report(`   stack: ${entry.stack.slice(0, 500)}`);
});

// ------------------------------------------------------------------------ main

report(`# boot-forensics ${new Date().toISOString()}`);
report(`out dir: ${OUT_DIR}`);

const browserWsUrl = await connectBrowser();
report(`browser ws: ${browserWsUrl}`);
const ws = new WebSocket(browserWsUrl);
cdp.ws = ws;
cdp.ws = ws;
await new Promise<void>((resolve, reject) => {
  if (ws.readyState === 1) {
    resolve();
    return;
  }
  ws.addEventListener("open", () => resolve(), { once: true });
  ws.addEventListener(
    "error",
    () => reject(new Error("browser ws failed to open")),
    { once: true }
  );
});
ws.addEventListener("close", (event) => {
  report(
    `[ws] closed: code=${(event as CloseEvent).code} reason=${(event as CloseEvent).reason}`
  );
});
ws.addEventListener("message", (event) => {
  const msg = JSON.parse(String(event.data)) as WsMessage;
  if (typeof msg.id === "number") {
    const timer = pendingTimers.get(msg.id);
    if (timer !== undefined) {
      globalThis.clearTimeout(timer);
      pendingTimers.delete(msg.id);
    }
    const resolve = pending.get(msg.id);
    if (resolve !== undefined) {
      pending.delete(msg.id);
      resolve(
        msg.error === undefined ? msg.result : { __cdpError: msg.error.message }
      );
    }
    return;
  }
  if (msg.method !== undefined) {
    for (const handler of eventHandlers.get(msg.method) ?? []) {
      handler(msg.params, msg.sessionId);
    }
  }
});

await send("Target.setAutoAttach", {
  autoAttach: true,
  flatten: true,
  waitForDebuggerOnStart: true,
});
report("[auto-attach] armed — waiting for realms…");

const bootDeadline = Date.now() + BOOT_TIMEOUT_MS;
let outcome: "success" | "error-boundary" | "timeout" = "timeout";
let lastBody = "";
while (Date.now() < bootDeadline) {
  await sleep(1500);
  const pageRealm = realmByLabel("page");
  if (pageRealm === undefined) {
    continue;
  }
  let body: unknown;
  try {
    body = await evalInRealm(
      pageRealm.sessionId,
      "(document.body?.innerText ?? '').slice(0, 1500)"
    );
  } catch {
    continue;
  }
  if (typeof body === "string" && body.length > 0) {
    lastBody = body;
  }
  if (typeof body === "string" && body.includes("All bookmarks")) {
    outcome = "success";
    break;
  }
  if (typeof body === "string" && body.includes("Something went wrong")) {
    outcome = "error-boundary";
    break;
  }
}
report(`\n[boot] outcome: ${outcome}`);
if (outcome !== "success") {
  report(`[boot] body tail: ${JSON.stringify(lastBody.slice(-500))}`);
}
await sleep(2500);

// ---------------------------------------------------------------- census + shas

report("\n## Census");
for (const realm of realms.values()) {
  if (realm.label === "devtools" || realm.label.startsWith("other-")) {
    continue;
  }
  const sqliteApiUrls = [
    ...new Set(realm.urls.filter((u) => u.includes("sqlite-api"))),
  ];
  const waMjsUrls = [
    ...new Set(
      realm.urls.filter(
        (u) => /[a-z-]*[.]mjs$/u.test(u) && u.includes("wa-sqlite")
      )
    ),
  ];
  const depsUrls = [
    ...new Set(realm.urls.filter((u) => u.includes(".vite/deps"))),
  ];
  report(
    `### realm ${realm.label} (${realm.type}) — ${realm.url.slice(0, 120)}`
  );
  report(`- scripts parsed: ${realm.urls.length}`);
  report(`- DISTINCT sqlite-api.js copies: ${sqliteApiUrls.length}`);
  for (const u of sqliteApiUrls) {
    report(`  - ${u}`);
  }
  report(`- DISTINCT wa-sqlite *.mjs copies: ${waMjsUrls.length}`);
  for (const u of waMjsUrls) {
    report(`  - ${u}`);
  }
  report(`- deps chunk URLs: ${depsUrls.length}`);
}

report("\n## Captured RPC byte relay");
for (const realm of realms.values()) {
  const fdLines = realm.consoleLog.filter((entry) =>
    entry.text.includes("[FD]")
  );
  if (fdLines.length === 0) {
    continue;
  }
  report(`\n### ${realm.label} — ${fdLines.length} [FD] lines`);
  for (const entry of fdLines) {
    report(`- ${entry.text.replace("[FD] ", "").slice(0, 220)}`);
  }
}

const probeUrlsFor = (realm: RealmSession): string[] => {
  const deps = realm.urls.filter((u) => u.includes(".vite/deps"));
  const waSqlite = realm.urls.filter((u) => u.includes("wa-sqlite"));
  const seen = new Set<string>();
  const out: string[] = [];
  for (const u of [...deps, ...waSqlite]) {
    if (!seen.has(u) && out.length < 140) {
      seen.add(u);
      out.push(u);
    }
  }
  return out;
};

report("\n## Snapshot probes");
for (const label of ["leader", "shared-worker", "page"]) {
  const realm = realmByLabel(label);
  if (realm === undefined) {
    report(`\n### ${label} — not attached, skipped`);
    continue;
  }
  const urls = probeUrlsFor(realm);
  report(`\n### ${label} probe (${urls.length} candidate module URLs)`);
  let result: unknown;
  try {
    result = await evalInRealm(realm.sessionId, makeProbe(label, urls), true);
  } catch (error) {
    result = { error: `probe eval failed: ${String(error).slice(0, 160)}` };
  }
  report("```json");
  report(JSON.stringify(result ?? null, null, 2).slice(0, 5000));
  report("```");
}

// ---------------------------------------------------------------- OPFS audit

report("\n## OPFS audit");
const opfsDumpFiles: { realm: string; path: string; file: string }[] = [];
for (const label of ["leader", "page"]) {
  const realm = realmByLabel(label);
  if (realm === undefined) {
    continue;
  }
  let result: unknown;
  try {
    result = await evalInRealm(realm.sessionId, makeOpfsProbe(label), true);
  } catch (error) {
    result = { error: `opfs eval failed: ${String(error).slice(0, 160)}` };
  }
  report(`\n### ${label} OPFS (${result?.files?.length ?? 0} files)`);
  for (const file of result?.files ?? []) {
    const head = file.head32 === undefined ? "" : ` head=${file.head32}`;
    const err = file.error === undefined ? "" : ` ERROR: ${file.error}`;
    report(
      `- ${file.path} size=${file.size ?? "?"} shaFull=${file.shaFull ?? "?"} shaPayload(4096+)=${file.shaPayload ?? "?"}${head}${err}`
    );
    if (typeof file.payloadB64 === "string" && file.payloadB64.length > 0) {
      const safePath = file.path.replaceAll(/[^a-zA-Z0-9._-]/g, "_");
      const outPath = `${OUT_DIR}/opfs-${label}-${safePath}.sqlite`;
      await Bun.write(
        Bun.file(outPath),
        Buffer.from(file.payloadB64, "base64")
      );
      opfsDumpFiles.push({ file: outPath, path: file.path, realm: label });
    }
  }
}

if (opfsDumpFiles.length > 0) {
  report("\n## node:sqlite offline integrity check");
  const supportProbe = Bun.spawnSync([
    "node",
    "-e",
    "require('node:sqlite'); process.stdout.write('ok')",
  ]);
  const supported = supportProbe.exitCode === 0;
  report(
    `- node ${Bun.spawnSync(["node", "--version"]).stdout.toString().trim()} node:sqlite${supported ? "" : " needs --experimental-sqlite"}`
  );
  for (const entry of opfsDumpFiles) {
    const script =
      "const { DatabaseSync } = require('node:sqlite');" +
      " const db = new DatabaseSync(process.argv[1], { readOnly: true });" +
      " const integrity = db.prepare('pragma integrity_check').all();" +
      " const tables = db.prepare('select count(*) as count from sqlite_master').all();" +
      " process.stdout.write(JSON.stringify({ integrity, tables }));";
    const args = supported
      ? ["node", "-e", script, entry.file]
      : ["node", "--experimental-sqlite", "-e", script, entry.file];
    const run = Bun.spawnSync(args, { stderr: "pipe", stdout: "pipe" });
    report(`- ${entry.realm} ${entry.path}`);
    report(`  stdout: ${run.stdout.toString().trim().slice(0, 400)}`);
    report(`  stderr: ${run.stderr.toString().trim().slice(0, 300)}`);
  }
}

// ------------------------------------------------------------------- writeout

for (const realm of realms.values()) {
  const name = `${realm.label}-${realm.targetId.slice(0, 8)}`;
  await Bun.write(
    Bun.file(`${OUT_DIR}/${name}-census.json`),
    JSON.stringify({ url: realm.url, urls: realm.urls }, null, 2)
  );
  const logText = realm.consoleLog
    .map((entry) => `[${entry.type}] ${entry.text}`)
    .join("\n");
  await Bun.write(Bun.file(`${OUT_DIR}/${name}-console.log`), logText);
}
await Bun.write(Bun.file(`${OUT_DIR}/report.md`), reportLines.join("\n"));
report(`\n[out] artifacts under ${OUT_DIR}`);

const summary = ["page", "shared-worker", "leader"]
  .map((label) => {
    const realm = realmByLabel(label);
    const count =
      realm === undefined
        ? "n/a"
        : String(
            new Set(realm.urls.filter((u) => u.includes("sqlite-api"))).size
          );
    return `${label}=${count}`;
  })
  .join(" ");
report(`[verdict-input] distinct sqlite-api.js copies per realm: ${summary}`);
