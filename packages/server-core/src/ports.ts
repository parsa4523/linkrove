// Cross-package ports shared by server-core services. Types come straight
// from @bookmark/ingest via type-only imports (the package is a static
// dependency; the old runtime probe for a not-yet-landed stub is gone), so
// an ingest signature change typechecks here instead of silently drifting.
import {
  parseChromium,
  parseFirefox,
  parseSafari,
} from "@bookmark/ingest/parsers";
import type { ParsedNode } from "@bookmark/ingest/parsers";
import { listBrowserSources } from "@bookmark/ingest/registry";
import type { BrowserSource } from "@bookmark/ingest/registry";
import { Predicate } from "effect";

export type { ParsedNode } from "@bookmark/ingest/parsers";
export type { BrowserSource } from "@bookmark/ingest/registry";

export interface SourceSnapshot {
  readonly browser: string;
  readonly nodes: ParsedNode[];
  readonly parsedAt: string;
  readonly profile: string;
  readonly sourceId: string;
}

export interface SourceErrorEvent {
  readonly message: string;
  readonly sourceId: string;
}

export interface IngestClient {
  readonly listBrowserSources: () => BrowserSource[];
  readonly parseSource: (source: BrowserSource) => Promise<ParsedNode[]>;
}

const parseSource = (source: BrowserSource): Promise<ParsedNode[]> => {
  if (source.kind === "firefox") {
    return parseFirefox(source.bookmarkPath);
  }
  if (source.kind === "safari") {
    return parseSafari(source.bookmarkPath);
  }
  return parseChromium(source.bookmarkPath);
};

export const makeIngestClient = (): IngestClient => ({
  listBrowserSources,
  parseSource,
});

const hasErrorCode = Predicate.hasProperty("code");

export const isPermissionDenied = (error: unknown): boolean => {
  if (!hasErrorCode(error)) {
    return false;
  }
  const { code } = error;
  return code === "EACCES" || code === "EPERM";
};

export const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);
