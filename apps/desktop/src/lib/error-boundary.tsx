// Root error boundary. Offers "Reset local store": the adapter is rebuilt
// with resetPersistence (wipes app DB + eventlog on boot) and the app tree is
// remounted via `onReset` so the cached StoreRegistry/store are discarded too.
import { Component } from "react";
import type { ReactNode } from "react";

import { resetLocalStore } from "../livestore/store";

interface ErrorBoundaryProps {
  children: ReactNode;
  onReset?: () => void;
}

interface ErrorBoundaryState {
  error: Error | null;
}

const toError = (value: unknown): Error =>
  value instanceof Error ? value : new Error(String(value));

export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  override state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return { error: toError(error) };
  }

  override render(): ReactNode {
    const { error } = this.state;
    if (error === null) {
      return this.props.children;
    }
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-4 bg-neutral-950 px-8 text-neutral-100">
        <h1 className="text-lg font-semibold">Something went wrong</h1>
        <pre className="max-w-xl overflow-auto rounded bg-neutral-900 p-4 text-xs text-red-300">
          {error.message}
        </pre>
        <button
          className="rounded bg-neutral-800 px-4 py-2 text-sm hover:bg-neutral-700"
          onClick={() => {
            resetLocalStore();
            this.props.onReset?.();
            this.setState({ error: null });
          }}
          type="button"
        >
          Reset local store
        </button>
      </div>
    );
  }
}
