/// <reference types="vite/client" />

import type { IpcRenderer } from "electron";

declare global {
  interface Window {
    // expose in the `electron/preload/index.ts`
    ipcRenderer: IpcRenderer;
  }
}
