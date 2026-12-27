const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("blossom", {
  open: () => ipcRenderer.send("blossom-open"),
  exit: () => ipcRenderer.send("blossom-exit"),
  updates: {
    info: () => ipcRenderer.invoke("app-info"),
    check: () => ipcRenderer.invoke("update-check"),
    install: () => ipcRenderer.invoke("update-install"),
    onProgress: cb => ipcRenderer.on("update-progress", (e, d) => cb(d)),
    onAvailable: cb => ipcRenderer.on("update-available", (e, d) => cb(d)),
  },
  discord: {
    status: () => ipcRenderer.invoke("discord-status"),
    onStatus: cb => ipcRenderer.on("discord-status", (e, st) => cb(st)),
  },
  settings: {
    load: () => ipcRenderer.invoke("settings-load"),
    save: p => ipcRenderer.invoke("settings-save", p),
    reset: () => ipcRenderer.invoke("settings-reset"),
  },
  music: {
    choose: id => ipcRenderer.invoke("music-choose", id),
    disconnect: () => ipcRenderer.invoke("music-disconnect"),
    command: c => ipcRenderer.invoke("music-command", c),
    state: () => ipcRenderer.invoke("music-state"),
    widget: on => ipcRenderer.invoke("music-widget", !!on),
    open: () => ipcRenderer.invoke("music-open"),
    onState: cb => ipcRenderer.on("music-state", (e, st) => cb(st)),
  },
  net: {
    test: () => ipcRenderer.invoke("net-test"),
    flush: () => ipcRenderer.invoke("net-flush"),
    settings: () => ipcRenderer.invoke("net-settings"),
    onProgress: cb => ipcRenderer.on("net-progress", (e, d) => cb(d)),
  },
  sys: { info: () => ipcRenderer.invoke("sys-info") },
  games: (op, g) => ipcRenderer.invoke("games", op, g),
  top: { list: () => ipcRenderer.invoke("top-games"), play: id => ipcRenderer.invoke("top-play", id) },
  source: () => ipcRenderer.invoke("open-source"),
  servers: {
    find: (q, sort) => ipcRenderer.invoke("srv-find", q, sort),
    join: (placeId, id) => ipcRenderer.invoke("srv-join", placeId, id),
  },
  acct: {
    load: () => ipcRenderer.invoke("acct-load"),
    link: name => ipcRenderer.invoke("acct-link", name),
    unlink: () => ipcRenderer.invoke("acct-unlink"),
  },
  lag: id => ipcRenderer.invoke("lag", id),
  flags: {
    vanilla: () => ipcRenderer.invoke("launch-vanilla"),
    load: () => ipcRenderer.invoke("flags-load"),
    reset: () => ipcRenderer.invoke("flags-reset"),
    onSynced: cb => ipcRenderer.on("flags-synced", (e, d) => cb(d)),
    status: () => ipcRenderer.invoke("flags-status"),
    apply: text => ipcRenderer.invoke("flags-apply", text),
    launch: text => ipcRenderer.invoke("flags-launch", text),
  },
});
