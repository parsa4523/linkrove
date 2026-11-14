// Renderer entry: LiveStore registry + Suspense + error boundary around App.
import { StoreRegistry, StoreRegistryProvider } from "@livestore/react";
import { StrictMode, Suspense, useState } from "react";
import type { ReactNode } from "react";
import ReactDOM from "react-dom/client";

import App from "./app";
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

const Root = ({ onReset }: { onReset: () => void }): ReactNode => {
  const [storeRegistry] = useState(() => new StoreRegistry());
  return (
    <ErrorBoundary onReset={onReset}>
      <StoreRegistryProvider storeRegistry={storeRegistry}>
        <Suspense
          fallback={
            <div className="bg-canvas text-ink-faint flex h-screen items-center justify-center text-sm">
              Loading store…
            </div>
          }
        >
          <App />
        </Suspense>
      </StoreRegistryProvider>
    </ErrorBoundary>
  );
};

/** Remounts the whole tree (fresh StoreRegistry) after a local-store reset. */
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

const container = document.querySelector("#root");
if (!(container instanceof HTMLElement)) {
  throw new TypeError("Missing #root element");
}

ReactDOM.createRoot(container).render(
  <StrictMode>
    <RootSwitch />
  </StrictMode>
);

postMessage({ payload: "removeLoading" }, "*");
