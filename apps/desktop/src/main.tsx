// Renderer entry: Evolu app provider + Suspense + error boundary around App.
// EvoluAppProvider renders `withoutAppOwner` while the tab has no owner open
// (a fresh device before createFirstAppOwner lands, or after a removal).
import { StrictMode, Suspense, lazy, useState } from "react";
import type { ReactNode } from "react";
import ReactDOM from "react-dom/client";

import App from "./app";
import { EvoluAppProvider, appPromise } from "./evolu/store";
import { ErrorBoundary } from "./lib/error-boundary";

import "@fontsource-variable/instrument-sans";
import "@fontsource-variable/schibsted-grotesk";

import "./index.css";

// macOS vibrancy (electron/main/lifecycle.ts) needs a transparent page
// backdrop; Electron-on-mac only — plain browsers keep the opaque canvas.
if (
  navigator.userAgent.includes("Electron") &&
  navigator.userAgent.includes("Mac OS X")
) {
  document.documentElement.classList.add("vibrancy");
}

const NoOwner = (): ReactNode => (
  <div className="bg-canvas text-ink-faint flex h-screen flex-col items-center justify-center gap-2 text-sm">
    <p>No library is open on this device.</p>
    <p className="text-xs">Restart the app to create one.</p>
  </div>
);

const LoadingFallback = (): ReactNode => (
  <div className="bg-canvas text-ink-faint flex h-screen items-center justify-center text-sm">
    Loading store…
  </div>
);

const Root = ({ onReset }: { onReset: () => void }): ReactNode => (
  <ErrorBoundary onReset={onReset}>
    <Suspense fallback={<LoadingFallback />}>
      <EvoluAppProvider value={appPromise} withoutAppOwner={<NoOwner />}>
        <Suspense fallback={<LoadingFallback />}>
          <App />
        </Suspense>
      </EvoluAppProvider>
    </Suspense>
  </ErrorBoundary>
);

/** Remounts the whole tree after an error-boundary reset. */
const RootSwitch = (): ReactNode => {
  const [sessionId, setSessionId] = useState(0);
  return (
    <Root
      key={sessionId}
      onReset={() => {
        setSessionId((previous) => previous + 1);
      }}
    />
  );
};

const DevCardGallery = import.meta.env.DEV
  ? lazy(async () => {
      const module = await import("./features/bookmarks/cards/card-gallery");
      return { default: module.CardGallery };
    })
  : null;

const isGalleryRoute =
  import.meta.env.DEV &&
  new URLSearchParams(window.location.search).get("gallery") === "cards";

const container = document.querySelector("#root");
if (!(container instanceof HTMLElement)) {
  throw new TypeError("Missing #root element");
}

ReactDOM.createRoot(container).render(
  <StrictMode>
    {isGalleryRoute && DevCardGallery !== null ? (
      <Suspense fallback={null}>
        <DevCardGallery />
      </Suspense>
    ) : (
      <RootSwitch />
    )}
  </StrictMode>
);

postMessage({ payload: "removeLoading" }, "*");
