// In-memory echo ledger: content hashes of ops this client recently pushed to
// paired browsers. The ingest diff consumes these as `ledger` entries so an
// echo of our own actuator write is not re-ingested within the suppression
// TTL. Mapping rows committed after OpAck provide the durable counterpart.
import { SUPPRESSION_TTL_MS } from "@bookmark/extension-protocol";

export interface EchoEntry {
  browser: string;
  hash: string;
  profile: string;
  pushedAt: Date;
}

const entries: EchoEntry[] = [];

const isFresh = (entry: EchoEntry, now: Date): boolean =>
  now.getTime() - entry.pushedAt.getTime() < SUPPRESSION_TTL_MS;

export const pruneEchoes = (now: Date): void => {
  const fresh = entries.filter((entry) => isFresh(entry, now));
  entries.length = 0;
  entries.push(...fresh);
};

export const recordEcho = (entry: EchoEntry): void => {
  entries.push(entry);
  pruneEchoes(new Date());
};

/** Fresh echo entries for one browser profile (ledger input for treeDiff). */
export const echoEntries = (
  browser: string,
  profile: string,
  now: Date
): EchoEntry[] =>
  entries.filter(
    (entry) =>
      entry.browser === browser &&
      entry.profile === profile &&
      isFresh(entry, now)
  );
