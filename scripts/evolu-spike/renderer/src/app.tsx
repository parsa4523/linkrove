// Minimal Evolu renderer app: InstantStart owner, one insert, one query,
// driven by the Electron main process via a data-status DOM element.
import {
  AppName,
  NonEmptyTrimmedString1000,
  createConsole,
  createEvoluApp,
  createQueryBuilder,
  id,
  sqliteTrue,
} from "@evolu/common";
import { createEvoluBinding } from "@evolu/react";
import { createEvoluDeps } from "@evolu/react-web";
import { createRun } from "@evolu/web";
import {
  Component,
  Suspense,
  use,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { FC, ReactNode } from "react";

const Schema = {
  bookmark: {
    id: id("Bookmark"),
    title: NonEmptyTrimmedString1000,
    url: NonEmptyTrimmedString1000,
  },
};

const createQuery = createQueryBuilder(Schema);
const allQuery = createQuery((db) =>
  db
    .selectFrom("bookmark")
    .select(["id", "title", "url"])
    .where("isDeleted", "is not", sqliteTrue)
);

const run = createRun(
  createEvoluDeps({
    console: createConsole({ level: "log" }),
  })
);

const { EvoluAppProvider, useEvolu, useQueries } = createEvoluBinding<Schema>();

const appPromise = run.orThrow(
  createEvoluApp(Schema, {
    appName: AppName.orThrow("evolu-spike-renderer"),
    auth: { type: "InstantStart" },
    createFirstAppOwner: true,
    transports: [],
  })
);

class ErrorBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }
  override render(): ReactNode {
    if (this.state.failed) {
      return <p role="alert">query failed</p>;
    }
    return this.props.children;
  }
}

const Rows: FC = () => {
  const rows = useQueries([allQuery])[0];
  const { insert } = useEvolu();
  const insertedRef = useRef(false);
  useEffect(() => {
    if (rows.length === 0 && !insertedRef.current) {
      insertedRef.current = true;
      const stamp = new Date().toISOString();
      insert("bookmark", {
        title: NonEmptyTrimmedString1000.orThrow(`probe row ${stamp}`),
        url: NonEmptyTrimmedString1000.orThrow(
          `https://probe.example.com/${stamp}`
        ),
      });
    }
  }, [rows.length, insert]);
  const firstTitle = rows[0]?.title ?? "none";
  return (
    <div data-status={rows.length > 0 ? "READY" : "BOOTING"}>
      <p data-testid="row-count">row count: {rows.length}</p>
      <p data-testid="first-row">first row: {String(firstTitle)}</p>
      <p>
        probe visible:{" "}
        {rows.some((r) => r.title?.startsWith("probe row")) ? "yes" : "no"}
      </p>
    </div>
  );
};

let benchRan = false;

const Bench: FC<{ n: number }> = ({ n }) => {
  const evolu = useEvolu();
  const [result, setResult] = useState<string | null>(null);
  useEffect(() => {
    if (benchRan) {
      return;
    }
    benchRan = true;
    void (async () => {
      const url = NonEmptyTrimmedString1000.orThrow;
      const countQ = createQuery((db) =>
        db
          .selectFrom("bookmark")
          .select("id")
          .where("isDeleted", "is not", sqliteTrue)
      );
      const count = async (): Promise<number> => {
        const rows = await evolu.loadQuery(countQ, { cache: false });
        return rows.length;
      };
      const t0 = performance.now();
      for (let i = 0; i < n; i += 1) {
        evolu.insert("bookmark", {
          title: url(`Bookmark ${i} token${i % 500} corpus sample`),
          url: url(`https://site${i % 2000}.example.com/path/${i}`),
        });
      }
      const firedMs = performance.now() - t0;
      const started = Date.now();
      let seeded = 0;
      for (;;) {
        seeded = await count();
        if (seeded >= n && Date.now() - started > 2000) {
          break;
        }
        if (Date.now() - started > 300_000) {
          setResult(`FAIL seed timeout at ${seeded}`);
          return;
        }
        await new Promise((r) => {
          setTimeout(r, 500);
        });
      }
      const seedMs = Date.now() - started;
      const likeMid = createQuery((db) =>
        db
          .selectFrom("bookmark")
          .selectAll()
          .where(({ or, eb }) =>
            or([
              eb("title", "like", "%token42 %"),
              eb("url", "like", "%token42 %"),
            ])
          )
      );
      const likeRare = createQuery((db) =>
        db
          .selectFrom("bookmark")
          .selectAll()
          .where(({ or, eb }) =>
            or([
              eb("title", "like", "%zebraquartz%"),
              eb("url", "like", "%zebraquartz%"),
            ])
          )
      );
      const timed = async (q): Promise<{ ms: number; rows: number }> => {
        const t = performance.now();
        const rows = await evolu.loadQuery(q, { cache: false });
        return { ms: performance.now() - t, rows: rows.length };
      };
      await timed(likeMid);
      const samples: { label: string; ms: number; rows: number }[] = [];
      for (const [label, q] of [
        ["like-mid", likeMid],
        ["like-rare", likeRare],
      ] as const) {
        const times: number[] = [];
        let lastRows = 0;
        for (let i = 0; i < 5; i += 1) {
          const run = await timed(q);
          times.push(run.ms);
          lastRows = run.rows;
        }
        times.sort((a, b) => a - b);
        samples.push({ label, ms: times[2], rows: lastRows });
      }
      const text = `WASM-BENCH n=${seeded} firedMs=${firedMs.toFixed(0)} seedMs=${seedMs} ${samples
        .map((s) => `${s.label}=${s.ms.toFixed(1)}ms(${s.rows} rows)`)
        .join(" ")}`;
      setResult(text);
    })();
  }, [evolu, n]);
  return (
    <div data-status={result ? "READY" : "BOOTING"}>
      {result ?? `bench ${n} running`}
    </div>
  );
};

const Outer: FC = () => {
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    run.deps.evoluError.subscribe((error) => {
      if (error) {
        setFailed(error.type);
      }
    });
  }, []);
  if (failed) {
    return <div data-status="ERROR">evolu error: {failed}</div>;
  }
  const benchN = Number(
    new URLSearchParams(location.search).get("bench") ?? "0"
  );
  return (
    <EvoluAppProvider value={appPromise}>
      <Suspense fallback={<div data-status="BOOTING">suspense</div>}>
        <ErrorBoundary>
          {benchN > 0 ? <Bench n={benchN} /> : <Rows />}
        </ErrorBoundary>
      </Suspense>
    </EvoluAppProvider>
  );
};

const App: FC = () => <Outer />;

export default App;
