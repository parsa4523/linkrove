declare const MAIN_WINDOW_VITE_DEV_SERVER_URL: string | undefined;
declare const MAIN_WINDOW_VITE_NAME: string;

declare namespace NodeJS {
  interface ProcessEnv {
    REMOTE_DEBUGGING_PORT?: string;
    VSCODE_DEBUG?: "true";
  }
}
