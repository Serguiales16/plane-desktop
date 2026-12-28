import { contextBridge, ipcRenderer } from "electron";
import type { Bridge, EventData } from "../shared/types";
const api: Bridge = {
  mcp: (request) => ipcRenderer.invoke("mcp", request),
  update: (action) => ipcRenderer.invoke("update",action),
  snapshot: () => ipcRenderer.invoke("snapshot"),
  configure: (s, deviceKey) => ipcRenderer.invoke("configure", s, deviceKey),
  save: (d) => ipcRenderer.invoke("save", d),
  submit: (d, id) => ipcRenderer.invoke("submit", d, id),
  search: (q, t) => ipcRenderer.invoke("search", q, t),
  retry: (id) => ipcRenderer.invoke("retry", id),
  discard: (id) => ipcRenderer.invoke("discard", id),
  open: (url) => ipcRenderer.invoke("open", url),
  browserLogin: () => ipcRenderer.invoke("browserLogin"),
  external: () => ipcRenderer.invoke("external"),
  compact: (small) => ipcRenderer.invoke("compact",small),
  close: () => ipcRenderer.invoke("close"),
  pick: () => ipcRenderer.invoke("pick"),
  clip: () => ipcRenderer.invoke("clip"),
  screen: () => ipcRenderer.invoke("screen"),
  voice: (p) => ipcRenderer.invoke("voice", p),
  cancelVoice: () => ipcRenderer.invoke("cancelVoice"),
  model: (a, m) => ipcRenderer.invoke("model", a, m),
  logout: () => ipcRenderer.invoke("logout"),
  listen: (cb) => {
    const f = (_: unknown, d: EventData) => cb(d);
    ipcRenderer.on("action", f);
    return () => {
      ipcRenderer.off("action", f);
    };
  },
};
contextBridge.exposeInMainWorld("plane", api);
