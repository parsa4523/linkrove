import { contextBridge, ipcRenderer } from "electron";

// --------- Expose some API to the Renderer process ---------
contextBridge.exposeInMainWorld("ipcRenderer", {
  invoke(...invokeArgs: Parameters<typeof ipcRenderer.invoke>) {
    const [channel, ...rest] = invokeArgs;
    return ipcRenderer.invoke(channel, ...rest);
  },
  off(...offArgs: Parameters<typeof ipcRenderer.off>) {
    const [channel, ...rest] = offArgs;
    return ipcRenderer.off(channel, ...rest);
  },
  on(...onArgs: Parameters<typeof ipcRenderer.on>) {
    const [channel, listener] = onArgs;
    return ipcRenderer.on(channel, (event, ...messageArgs) =>
      listener(event, ...messageArgs)
    );
  },
  send(...sendArgs: Parameters<typeof ipcRenderer.send>) {
    const [channel, ...rest] = sendArgs;
    return ipcRenderer.send(channel, ...rest);
  },
});
