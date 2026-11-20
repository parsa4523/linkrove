// Search benchmark against a seeded Evolu db (native node addon).
//   node src/bench/bench.ts seed <N>
//   node src/bench/bench.ts query
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";

import {
  Mnemonic,
  NonEmptyTrimmedString1000,
  createQueryBuilder,
  createRunDefaultDeps,
  getOrThrow,
  sqliteTrue,
} from "@evolu/common";
import {
  createAppOwner,
  createOwnerSecret,
  mnemonicToOwnerSecret,
} from "@evolu/common/local-first";
import type { AppOwner, Query } from "@evolu/common/local-first";

import { startNodeClient } from "../lib/node-client.ts";
import { bookmarkSchema } from "../schema.ts";

const dir = "/tmp/evolu-spike-bench";
const stateDir = `${dir}/state`;
mkdirSync(stateDir, { recursive: true });

const createQuery = createQueryBuilder(bookmarkSchema);
const countQuery = createQuery((db) =>
  db
    .selectFrom("bookmark")
    .select("id")
    .where("isDeleted", "is not", sqliteTrue)
);

const log = (message: string): void => {
  process.stdout.write(`${new Date().toISOString()} ${message}\n`);
};

const startBenchClient = async (withIndex: boolean) => {
  const mnemonicText = readFileSync(`${stateDir}/owner.txt`, "utf-8");
  const mnemonic = getOrThrow(Mnemonic.fromUnknown(mnemonicText.trim()));
  const owner = createAppOwner(mnemonicToOwnerSecret(mnemonic));
  return startNodeClient({
    appName: "bench",
    appOwner: owner,
    schema: bookmarkSchema,
    sqliteDir: dir,
    transports: undefined,
    ...(withIndex && {
      indexes: (create) => [
        create("bookmarkUrlIdx").on("bookmark").column("url"),
      ],
    }),
  });
};

const openOwner = (): AppOwner => {
  const mnemonicText = readFileSync(`${stateDir}/owner.txt`, "utf-8");
  const mnemonic = getOrThrow(Mnemonic.fromUnknown(mnemonicText.trim()));
  return createAppOwner(mnemonicToOwnerSecret(mnemonic));
};

const count = async (): Promise<number> => {
  const rows = await evoluRef.loadQuery(countQuery, { cache: false });
  return rows.length;
};

let evoluRef: ReturnType<typeof startBenchClient> extends Promise<infer T>
  ? T
  : never;

const pollUntil = async (
  check: () => Promise<boolean>,
  timeoutMs = 60_000
): Promise<void> => {
  const started = Date.now();
  let previous = -1;
  for (;;) {
    const current = await count();
    if (current === previous && (await check())) {
      return;
    }
    if (Date.now() - started > timeoutMs) {
      log(`FAIL pollUntil timeout (count=${current})`);
      process.exit(3);
    }
    previous = current;
    await new Promise((resolve) => {
      setTimeout(resolve, 500);
    });
  }
};

const likeQuery = (pattern: string): Query =>
  createQuery((db) =>
    db
      .selectFrom("bookmark")
      .selectAll()
      .where(({ or, eb }) =>
        or([eb("title", "like", pattern), eb("url", "like", pattern)])
      )
  );

const prefixQ = (pattern: string): Query =>
  createQuery((db) =>
    db
      .selectFrom("bookmark")
      .select(["id", "title", "url"])
      .where("url", "like", pattern)
  );

const pageQ = (): Query =>
  createQuery((db) =>
    db
      .selectFrom("bookmark")
      .select(["id", "title", "url"])
      .where("isDeleted", "is not", sqliteTrue)
      .orderBy("createdAt", "desc")
      .limit(50)
  );

const subcommand = process.argv[2];
const targetN = Number(process.argv[3] ?? "200000");
const url = NonEmptyTrimmedString1000.orThrow;

if (subcommand === "seed") {
  if (!existsSync(`${stateDir}/owner.txt`)) {
    const owner = createAppOwner(createOwnerSecret(createRunDefaultDeps()));
    writeFileSync(`${stateDir}/owner.txt`, owner.mnemonic);
  }
  evoluRef = await startBenchClient(true);
  const deadline = Date.now() + 9.5 * 60_000;
  let fired = 0;
  let seeded = await count();
  const seedStart = Date.now();
  log(`seed: start at corpus=${seeded}, target=${targetN}`);
  while (seeded < targetN && Date.now() < deadline) {
    const burst = Math.min(500, targetN - seeded);
    for (let i = 0; i < burst; i += 1) {
      const n = fired;
      evoluRef.insert("bookmark", {
        title: url(`Bookmark ${n} token${n % 500} corpus sample`),
        url: url(`https://site${n % 2000}.example.com/path/${n}`),
      });
      fired += 1;
    }
    seeded = await count();
    const secs = (Date.now() - seedStart) / 1000;
    log(
      `seed: corpus=${seeded} fired=${fired} rate=${Math.round(seeded / secs)}/s`
    );
  }
  evoluRef.insert("bookmark", {
    title: url("zebraquartz unique probe row"),
    url: url("https://unique.example.com/probe"),
  });
  await pollUntil(async () => true);
  const totalMs = Date.now() - seedStart;
  const n = await count();
  log(
    `seed: DONE corpus=${n} in ${totalMs}ms (${Math.round(n / (totalMs / 1000))}/s avg)`
  );
  writeFileSync(`${stateDir}/bench-meta.json`, JSON.stringify({ n, totalMs }));
  await evoluRef.dispose();
  process.exit(0);
}

if (subcommand === "query") {
  evoluRef = await startBenchClient(true);
  const n = await count();
  log(`query: corpus N=${n}`);
  const timings = async (label: string, query: Query): Promise<void> => {
    const timed = async (): Promise<{ ms: number; rows: number }> => {
      const t0 = performance.now();
      const rows = await evoluRef.loadQuery(query, { cache: false });
      const ms = performance.now() - t0;
      return { ms, rows: rows.length };
    };
    const warm = await timed();
    const times: number[] = [];
    for (let i = 0; i < 7; i += 1) {
      const run = await timed();
      times.push(run.ms);
      if (run.rows !== warm.rows) {
        log(`MISMATCH ${label}: rows changed between runs (${run.rows})`);
      }
    }
    times.sort((a, b) => a - b);
    log(
      `RESULT ${label}: median=${times[3].toFixed(1)}ms min=${times[0].toFixed(1)}ms max=${times[6].toFixed(1)}ms rows=${warm.rows}`
    );
  };
  const patMid = "%token42 %";
  const patRare = "%zebraquartz%";
  const patPrefix = "https://site42.example.com/%";
  const likeMidQuery = likeQuery(patMid);
  const likeRareQuery = likeQuery(patRare);
  const prefixQuery = prefixQ(patPrefix);
  const pageQuery = pageQ();
  await timings("like-mid", likeMidQuery);
  await timings("like-rare", likeRareQuery);
  await timings("prefix-url-indexed", prefixQuery);
  await timings("page-ordered-50", pageQuery);
  await evoluRef.dispose();
  process.exit(0);
}

if (subcommand === "export") {
  evoluRef = await startBenchClient(true);
  const bytes = await evoluRef.exportDatabase();
  const { writeFileSync: write } = await import("node:fs");
  write(`${dir}/plaintext-export.db`, bytes);
  log(`export: wrote ${dir}/plaintext-export.db (${bytes.length} bytes)`);
  await evoluRef.dispose();

  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(`${dir}/plaintext-export.db`, {
    readOnly: true,
  });
  const rawTimings = (label: string, sql: string, params: string[]): void => {
    const stmt = db.prepare(sql);
    const warm = stmt.all(...params);
    const times: number[] = [];
    for (let i = 0; i < 7; i += 1) {
      const t0 = performance.now();
      const rows = stmt.all(...params);
      times.push(performance.now() - t0);
      if (rows.length !== warm.length) {
        log(`MISMATCH ${label}`);
      }
    }
    times.sort((a, b) => a - b);
    log(
      `RAW ${label}: median=${times[3].toFixed(1)}ms min=${times[0].toFixed(1)}ms max=${times[6].toFixed(1)}ms rows=${warm.length}`
    );
  };
  rawTimings(
    "like-mid",
    "select * from bookmark where title like ? or url like ?",
    ["%token42 %", "%token42 %"]
  );
  rawTimings(
    "like-rare",
    "select * from bookmark where title like ? or url like ?",
    ["%zebraquartz%", "%zebraquartz%"]
  );
  rawTimings(
    "prefix-url-indexed",
    "select id, title, url from bookmark where url like ?",
    ["https://site42.example.com/%"]
  );
  rawTimings(
    "page-ordered-50",
    "select id, title, url from bookmark order by createdAt desc limit 50",
    []
  );
  process.exit(0);
}

log(`FAIL unknown subcommand ${String(subcommand)}`);
process.exit(2);
