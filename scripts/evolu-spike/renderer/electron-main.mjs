import { mkdirSync, appendFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Electron harness for the spike renderer. Loads the Vite dev server or a
// built page via file://, captures console + DOM status into evidence/.
import { app, BrowserWindow } from "electron";

const here = import.meta.dirname;
const evidenceDir = resolve(here, "../evidence");
mkdirSync(evidenceDir, { recursive: true });

const mode = process.env.EVOLU_SPIKE_MODE ?? "dev";
const tag = process.env.EVOLU_SPIKE_TAG ?? "run";
const evidence = resolve(evidenceDir, `${tag}.log`);
const userDataDir = process.env.EVOLU_SPIKE_USER_DATA;
if (userDataDir) {
  app.setPath("userData", userDataDir);
  mkdirSync(userDataDir, { recursive: true });
}

const timeoutMs = Number(process.env.EVOLU_SPIKE_TIMEOUT_MS ?? "60000");

const log = (line) => {
  appendFileSync(evidence, `${new Date().toISOString()} ${line}\n`);
};

let win = null;

const finish = (code, line) => {
  log(line);
  setTimeout(() => app.quit(), 250);
  process.exitCode = code;
};

app.whenReady().then(async () => {
  log(`mode=${mode} tag=${tag} userData=${app.getPath("userData")}`);
  log(
    `electron=${process.versions.electron} node=${process.versions.node} chrome=${process.versions.chrome}`
  );

  win = new BrowserWindow({
    height: 800,
    show: false,
    webPreferences: {
      devTools: true,
    },
    width: 1200,
  });

  win.webContents.on(
    "console-message",
    (_event, level, message, line, sourceId) => {
      log(`console: ${message} (${sourceId}:${line})`);
    }
  );

  win.webContents.on("render-process-gone", (_event, details) => {
    log(`render-process-gone: ${JSON.stringify(details)}`);
  });

  const target = process.env.EVOLU_SPIKE_RENDERER_URL;
  try {
    if (target) {
      await win.loadURL(target);
      log(`loaded URL ${target}`);
    } else {
      const file = resolve(here, "dist/index.html");
      await win.loadFile(file);
      log(`loaded file ${file}`);
    }
    void win.webContents.openDevTools({ mode: "detach" });
  } catch (error) {
    log(`LOAD FAIL: ${String(error)}`);
    finish(3, "RESULT FAIL load");
    return;
  }

  const poll = async () => {
    try {
      const snapshot = await win.webContents.executeJavaScript(
        `(() => {
          const el = document.querySelector('[data-status]');
          return JSON.stringify({
            status: el ? el.getAttribute('data-status') : 'NO-STATUS-EL',
            text: el ? el.textContent : document.body?.innerText?.slice(0, 400) ?? 'no-body',
          });
        })()`
      );
      const snap = JSON.parse(snapshot);
      log(
        `dom: status=${snap.status} text=${snap.text.replaceAll("\n", " | ").slice(0, 200)}`
      );
      if (snap.status === "READY") {
        finish(0, "RESULT PASS ready");
        return;
      }
      if (app.isReady() && snap.status === "ERROR") {
        finish(3, "RESULT FAIL evolu error");
        return;
      }
    } catch {
      log("dom poll failed (page not ready yet)");
    }
    setTimeout(poll, 1000);
  };
  setTimeout(poll, 2000);
  setTimeout(() => {
    finish(4, "RESULT FAIL timeout");
  }, timeoutMs);
});
