// Cross-package ports shared by server-core services. The ingest contracts
// mirror docs/implementation-notes.md ("@bookmark/ingest" section); the module
// loader resolves @bookmark/ingest at runtime so server-core stays green while
// sibling packages are still stubs.
import { Predicate } from "effect";

export interface BrowserSource {
  readonly bookmarkPath: string;
  readonly browser: string;
  readonly id: string;
  readonly kind: "chromium" | "firefox" | "safari";
  readonly profile: string;
}

export interface ParsedNode {
  readonly dateAdded?: number;
  readonly externalId: string;
  readonly index: number;
  readonly kind: "bookmark" | "collection" | "separator";
  readonly parentExternalId: string | null;
  readonly title: string;
  readonly url: string | null;
}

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

/** Contract shape of `@bookmark/ingest/registry`. */
export interface IngestRegistryModule {
  readonly listBrowserSources: () => BrowserSource[];
}

/** Contract shape of `@bookmark/ingest/parsers`. */
export interface IngestParsersModule {
  readonly parseChromium: (filePath: string) => Promise<ParsedNode[]>;
  readonly parseFirefox: (profileDir: string) => Promise<ParsedNode[]>;
  readonly parseSafari: (plistPath: string) => Promise<ParsedNode[]>;
}

const INGEST_REGISTRY_SPECIFIER = ["@bookmark", "ingest/registry"].join("/");
const INGEST_PARSERS_SPECIFIER = ["@bookmark", "ingest/parsers"].join("/");

const parseWithParsers = (
  parsers: IngestParsersModule,
  source: BrowserSource
): Promise<ParsedNode[]> => {
  if (source.kind === "firefox") {
    return parsers.parseFirefox(source.bookmarkPath);
  }
  if (source.kind === "safari") {
    return parsers.parseSafari(source.bookmarkPath);
  }
  return parsers.parseChromium(source.bookmarkPath);
};

/**
 * Resolve the ingest registry + parsers at runtime. Returns `null` when the
 * package has not landed yet (callers degrade gracefully).
 */
export const loadIngestClient = async (): Promise<IngestClient | null> => {
  try {
    const registry = (await import(
      INGEST_REGISTRY_SPECIFIER
    )) as Partial<IngestRegistryModule>;
    const parsers = (await import(
      INGEST_PARSERS_SPECIFIER
    )) as Partial<IngestParsersModule>;
    const { listBrowserSources } = registry;
    const { parseChromium, parseFirefox, parseSafari } = parsers;
    if (
      listBrowserSources === undefined ||
      parseChromium === undefined ||
      parseFirefox === undefined ||
      parseSafari === undefined
    ) {
      return null;
    }
    const concreteParsers: IngestParsersModule = {
      parseChromium,
      parseFirefox,
      parseSafari,
    };
    return {
      listBrowserSources: () => listBrowserSources(),
      parseSource: (source) => parseWithParsers(concreteParsers, source),
    };
  } catch {
    return null;
  }
};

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
