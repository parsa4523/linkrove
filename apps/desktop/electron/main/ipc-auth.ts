// Shared IPC sender authorization guard: ensures every ipcMain.handle call
// originates from the main renderer window's top-level frame (never an iframe,
// an external page, or the hidden offscreen screenshot window).
import { ipcMain } from "electron";
import type { BrowserWindow, IpcMainInvokeEvent } from "electron";

export type GetMainWindow = () => BrowserWindow | null;

const isAuthorizedFrameUrl = (frameUrl: string): boolean => {
  const devUrl =
    typeof MAIN_WINDOW_VITE_DEV_SERVER_URL === "string"
      ? MAIN_WINDOW_VITE_DEV_SERVER_URL
      : undefined;
  if (devUrl !== undefined && devUrl !== "") {
    try {
      return new URL(frameUrl).origin === new URL(devUrl).origin;
    } catch {
      return false;
    }
  }
  return frameUrl.startsWith("file://");
};

export const isAuthorizedSender = (
  event: IpcMainInvokeEvent,
  getMainWindow: GetMainWindow
): boolean => {
  const mainWindow = getMainWindow();
  if (mainWindow === null || mainWindow.isDestroyed()) {
    return false;
  }
  const frame = event.senderFrame;
  if (frame === null) {
    return false;
  }
  if (
    event.sender !== mainWindow.webContents ||
    frame !== mainWindow.webContents.mainFrame
  ) {
    return false;
  }
  return isAuthorizedFrameUrl(frame.url);
};

export const assertAuthorizedSender = (
  event: IpcMainInvokeEvent,
  getMainWindow: GetMainWindow
): void => {
  if (!isAuthorizedSender(event, getMainWindow)) {
    throw new Error("Unauthorized IPC sender");
  }
};

export const handleAuthorized = <R>(
  channel: string,
  getMainWindow: GetMainWindow,
  handler: (event: IpcMainInvokeEvent, payload: unknown) => R
): void => {
  ipcMain.handle(channel, (event, payload: unknown) => {
    assertAuthorizedSender(event, getMainWindow);
    return handler(event, payload);
  });
};
