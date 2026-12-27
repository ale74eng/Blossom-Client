// Blossom Client - lancia le tappe una dopo l'altra, ognuna in un processo/finestra a parte:
//   start  -> intro Python (primo ciclo, poi Python si chiude del tutto)
//   menu   -> mini app: "Open Blossom Client" / "Exit"
//   client -> l'app Blossom Client
const { app, BrowserWindow, Menu, ipcMain, nativeTheme, shell, net, Tray, screen, Notification } = require("electron");
const path = require("path"), fs = require("fs"), os = require("os");
const { spawn } = require("child_process");
const flags = require("./flags");
const extras = require("./extras");
const rbx = require("./roblox");
const nettest = require("./nettest");
const { Media } = require("./media");
const settings = require("./settings");
const config = require("./config");
const updater = require("./updater");
const { Presence, buildActivity } = require("./discord");

const arg = n => { const a = process.argv.find(x => x.startsWith("--" + n + "=")); return a ? a.slice(n.length + 3) : null; };
const STAGE = arg("stage") || "start";
const BASE = app.isPackaged ? path.dirname(process.execPath) : __dirname;
app.setPath("userData", path.join(os.tmpdir(), "BlossomClient-" + STAGE));

// impostazioni: %APPDATA%\BlossomClient\settings.json sopra quelle del pannello Python (python\blossom_settings.json)
const store = settings.createStore({
  settingsPath: path.join(app.getPath("appData"), "BlossomClient", "settings.json"),
  pyPath: path.join(BASE, "python", "blossom_settings.json"),
  setLogin: on => app.setLoginItemSettings({ openAtLogin: on, path: process.execPath, args: ["--stage=client"] }),   // all'avvio di Windows: apre subito il client
  getLogin: () => app.getLoginItemSettings({ path: process.execPath, args: ["--stage=client"] }).openAtLogin,
});
const readCfg = () => store.readCfg();

// intro Python: true se e' girata fino in fondo, false se Python/pygame non ci sono (si usa l'intro di riserva)
function pythonIntro() {
  const script = path.join(BASE, "python", "blossom_client.py");
  const tries = [["pyw", ["-3", script, "--intro-only"]], ["pythonw", [script, "--intro-only"]], ["py", ["-3", script, "--intro-only"]]];
  return new Promise(resolve => {
    if (!fs.existsSync(script)) return resolve(false);
    let i = 0;
    const next = () => {
      if (i >= tries.length) return resolve(false);
      const [cmd, args] = tries[i++];
      let done = false;
      const p = spawn(cmd, args, { windowsHide: true, cwd: path.dirname(script), stdio: "ignore" });
      p.on("error", () => { if (!done) { done = true; next(); } });
      p.on("exit", code => { if (!done) { done = true; resolve(code === 0); } });
    };
    next();
  });
}

function goto(stage) {                                  // chiude questo processo e ne apre uno nuovo
  spawn(process.execPath, ["--stage=" + stage], { detached: true, stdio: "ignore" }).unref();
  app.quit();
}

function openWin(mode, cfg, onClosed) {
  const full = cfg.window === "Schermo intero" && mode === "intro";
  const n = parseInt(String(cfg.window || "900x900").split("x")[0]) || 900;
  const menu = mode === "menu", client = mode === "client";
  nativeTheme.themeSource = "dark";
  const win = new BrowserWindow({
    width: menu ? 440 : client ? 1100 : n, height: menu ? 560 : client ? 720 : n, useContentSize: true, fullscreen: full,
    minWidth: client ? 900 : undefined, minHeight: client ? 600 : undefined,
    resizable: !menu, maximizable: !menu, fullscreenable: !menu, backgroundColor: "#000000",
    title: "Blossom Client", autoHideMenuBar: true, show: false, icon: path.join(__dirname, "icon256.png"),
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, backgroundThrottling: true }
  });
  win.once("ready-to-show", () => win.show());
  win.on("page-title-updated", e => e.preventDefault());
  win.loadFile(path.join(__dirname, "blossom_app.html"), { hash: encodeURIComponent(JSON.stringify(Object.assign({}, cfg, { mode }))) });
  win.webContents.on("before-input-event", (e, i) => {
    if (client && i.type === "keyDown" && i.key === "F11") win.setFullScreen(!win.isFullScreen());
  });
  win.on("closed", onClosed);
  return win;
}

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  const cfg = readCfg();
  if (STAGE === "start") {
    const next = cfg.welcome === false ? "client" : "menu";            // "Welcome screen" disattivata: si va dritti al client
    if (cfg.intro === false) return goto(next);
    if (await pythonIntro()) return goto(next);
    return openWin("intro", cfg, () => goto(next));         // riserva: stessa intro dentro l'app
  }
  if (STAGE === "menu") {
    let next = null;
    const win = openWin("menu", cfg, () => (next ? goto(next) : app.quit()));
    ipcMain.on("blossom-open", () => { next = "client"; win.close(); });
    ipcMain.on("blossom-exit", () => { win.close(); });
    return;
  }
  // client: salva/legge il testo delle flag e le applica a Roblox
  const flagsFile = path.join(app.getPath("appData"), "BlossomClient", "flags.txt");
  const local = process.env.LOCALAPPDATA;
  const save = t => { try { fs.mkdirSync(path.dirname(flagsFile), { recursive: true }); fs.writeFileSync(flagsFile, String(t || ""), "utf8"); } catch (e) {} };
  ipcMain.handle("flags-load", () => {
    let text = ""; try { text = fs.readFileSync(flagsFile, "utf8"); } catch (e) {}
    return { text, found: flags.versionDirs(local).length };
  });
  ipcMain.handle("flags-reset", () => { const r = flags.reset(local); if (r.ok) save(""); return r; });
  const vanillaFile = path.join(path.dirname(flagsFile), "vanilla");          // presente = l'ultimo avvio era senza flag
  const setVanilla = on => { try { if (on) { fs.mkdirSync(path.dirname(vanillaFile), { recursive: true }); fs.writeFileSync(vanillaFile, ""); } else fs.rmSync(vanillaFile, { force: true }); } catch (e) {} };
  ipcMain.handle("flags-apply", (e, text) => { setVanilla(false); const r = flags.apply(text, local); if (r.ok) save(text); return r; });
  // account: solo dati pubblici (nome + avatar). Nessuna password, nessun cookie di sessione.
  const acctFile = path.join(path.dirname(flagsFile), "account.json");
  const getJSON = async (url, opt) => { const r = await net.fetch(url, opt); if (!r.ok) throw Object.assign(new Error("http " + r.status), { status: r.status }); return r.json(); };
  const avatarOf = async id => {
    const t = await getJSON("https://thumbnails.roblox.com/v1/users/avatar-headshot?userIds=" + id + "&size=150x150&format=Png&isCircular=false");
    return (t.data && t.data[0] && t.data[0].imageUrl) || "";
  };
  ipcMain.handle("acct-load", async () => {
    let a; try { a = JSON.parse(fs.readFileSync(acctFile, "utf8")); } catch (e) { return { linked: false }; }
    try { return Object.assign({ linked: true, online: true }, a, { avatar: await avatarOf(a.id) }); }
    catch (e) { return Object.assign({ linked: true, online: false, avatar: "" }, a); }       // niente rete: Disconnected
  });
  ipcMain.handle("acct-link", async (e, name) => {
    name = String(name || "").trim();
    if (!/^[A-Za-z0-9_]{3,20}$/.test(name)) return { ok: false, error: "Enter a valid Roblox username." };
    try {
      const r = await getJSON("https://users.roblox.com/v1/usernames/users", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ usernames: [name], excludeBannedUsers: true }) });
      const u = r.data && r.data[0];
      if (!u) return { ok: false, error: "User not found." };
      const a = { id: u.id, name: u.name, displayName: u.displayName || u.name };
      fs.mkdirSync(path.dirname(acctFile), { recursive: true }); fs.writeFileSync(acctFile, JSON.stringify(a), "utf8");
      return Object.assign({ ok: true, linked: true, online: true }, a, { avatar: await avatarOf(u.id).catch(() => "") });
    } catch (err) { return { ok: false, error: "Could not reach Roblox. Check your internet." }; }
  });
  ipcMain.handle("acct-unlink", () => { try { fs.unlinkSync(acctFile); } catch (e) {} return { ok: true }; });

  // Settings: salvataggio automatico dalla pagina Settings
  ipcMain.handle("settings-load", () => store.snapshot());
  let afterSettings = () => {};
  ipcMain.handle("settings-save", (e, p) => { const r = store.save(p); afterSettings(); return r; });
  ipcMain.handle("settings-reset", () => { const r = store.reset(); afterSettings(); return r; });

  // Optimizer: legge CPU, RAM e scheda video e consiglia il preset
  ipcMain.handle("sys-info", async () => {
    const cpus = os.cpus() || [];
    let raw = "";
    try {
      const g = await app.getGPUInfo("basic");
      raw = (g.auxAttributes && g.auxAttributes.glRenderer) || "";
      if (!raw && g.gpuDevice && g.gpuDevice[0]) raw = ({ 4318: "NVIDIA", 4098: "AMD", 32902: "Intel" })[g.gpuDevice[0].vendorId] || "";
    } catch (e) {}
    const gpu = rbx.cleanGpu(raw);
    const s = { cpu: ((cpus[0] && cpus[0].model) || "Unknown").replace(/\s+/g, " ").trim(), cores: cpus.length || 1,
                ramGB: Math.round(os.totalmem() / 1073741824), gpu, integrated: gpu ? rbx.isIntegrated(gpu) : false };
    return Object.assign(s, { rec: rbx.recommend(s) });
  });

  // Speed Test: ping verso Roblox + download; poi consigli. "Flush DNS" chiede il permesso di Windows (UAC).
  const connType = () => {
    const ifs = os.networkInterfaces();
    for (const name of Object.keys(ifs)) {
      if (/vEthernet|VMware|VirtualBox|Loopback|Bluetooth|VPN|TAP|WSL|Hyper-V/i.test(name)) continue;
      if (!(ifs[name] || []).some(a => a.family === "IPv4" && !a.internal)) continue;
      if (/wi-?fi|wlan|wireless/i.test(name)) return "Wi-Fi";
      if (/ethernet|^eth|^en\d/i.test(name)) return "Ethernet";
    }
    return "Unknown";
  };
  ipcMain.handle("net-test", async e => {
    const send = (stage, value) => { try { e.sender.send("net-progress", { stage, value }); } catch (err) {} };
    const now = () => performance.now(), f = (u, o) => net.fetch(u, o);
    send("ping");
    let p; try { p = await nettest.measurePing(f, now); } catch (err) { return { ok: false, error: "Could not reach Roblox. Check your internet." }; }
    send("download", 0);
    let d; try { d = await nettest.measureDownload(f, now, { onProgress: v => send("download", v) }); } catch (err) { return { ok: false, error: "Could not measure download speed right now. Try again later." }; }
    const conn = connType();
    return Object.assign({ ok: true, conn }, p, d, nettest.advise({ ping: p.ping, jitter: p.jitter, down: d.down }, conn));
  });
  ipcMain.handle("net-flush", () => new Promise(resolve => {
    if (process.platform !== "win32") return resolve({ ok: false, error: "Only available on Windows." });
    require("child_process").execFile("powershell.exe", ["-NoProfile", "-WindowStyle", "Hidden", "-Command",
      "Start-Process -FilePath ipconfig -ArgumentList '/flushdns' -Verb RunAs -WindowStyle Hidden -Wait"], { windowsHide: true },
      err => resolve(err ? { ok: false, error: "DNS cache was not cleared (the Windows prompt was cancelled)." } : { ok: true }));
  }));
  ipcMain.handle("net-settings", async () => { try { await shell.openExternal("ms-settings:network"); return { ok: true }; } catch (e) { return { ok: false }; } });

  // Server Finder: lista pubblica dei server di Roblox (giocatori, ping, FPS) e ingresso in un server
  ipcMain.handle("srv-find", async (e, query, sort) => {
    const placeId = rbx.parsePlaceId(query);
    if (!placeId) return { ok: false, error: "Enter a game link or a Place ID." };
    try {
      const servers = await rbx.findServers(getJSON, placeId, ["ping", "most", "fewest"].includes(sort) ? sort : "ping");
      if (!servers.length) return { ok: false, error: "No open servers found for this game." };
      return { ok: true, placeId, name: await rbx.gameName(getJSON, placeId), servers };
    } catch (err) {
      if (err.status === 429) return { ok: false, error: "Roblox is limiting requests. Wait a minute and try again." };
      if (err.status === 400 || err.status === 404) return { ok: false, error: "Game not found. Check the link or Place ID." };
      return { ok: false, error: "Could not reach Roblox. Check your internet." };
    }
  });
  const gameHide = () => { if (store.readCfg().gameMode === true) setTimeout(() => { makeTray(); if (tray && !win.isDestroyed()) win.hide(); }, 1500); };
  // giochi preferiti e recenti del Server Finder
  const gamesFile = path.join(path.dirname(flagsFile), "games.json");
  ipcMain.handle("games", (e, op, g) => {
    let list = []; try { list = JSON.parse(fs.readFileSync(gamesFile, "utf8")).filter(x => x && /^\d+$/.test(x.id)); } catch (x) {}
    const id = String((g && g.id) || "");
    if (/^\d+$/.test(id)) {
      const old = list.find(x => x.id === id);
      const item = { id, name: String(g.name || (old && old.name) || "Place " + id).slice(0, 80), fav: op === "fav" ? !(old && old.fav) : !!(old && old.fav) };
      if (op === "fav" && old) Object.assign(old, item); else list = [item, ...list.filter(x => x.id !== id)];
      let recent = 0; list = list.filter(x => x.fav || ++recent <= 8);
      try { fs.mkdirSync(path.dirname(gamesFile), { recursive: true }); fs.writeFileSync(gamesFile, JSON.stringify(list), "utf8"); } catch (x) {}
    }
    const time = x => (stats.games[x.id] && stats.games[x.id].ms) || 0;
    return list.sort((a, b) => b.fav - a.fav || time(b) - time(a));
  });
  // Most played: legge i log di Roblox e conta le partite (parte vuota)
  const statsFile = path.join(path.dirname(flagsFile), "played.json"), logDir = path.join(local || "", "Roblox", "logs");
  let stats = { since: Date.now(), games: {}, seen: [] };
  try { stats = Object.assign(stats, JSON.parse(fs.readFileSync(statsFile, "utf8"))); } catch (e) {}
  const saveStats = () => { try { fs.mkdirSync(path.dirname(statsFile), { recursive: true }); fs.writeFileSync(statsFile, JSON.stringify(stats), "utf8"); } catch (e) {} };
  saveStats();
  const offsets = {}, open = {};
  let placed = 0;
  const topGames = () => Object.entries(stats.games).map(([id, g]) => ({ id, name: g.name || "Place " + id, n: g.n, ms: g.ms || 0 })).sort((a, b) => b.ms - a.ms || b.n - a.n).slice(0, 4);
  let scanning = false;
  const scanLogs = async () => {
    if (scanning) return; scanning = true;
    let changed = false;
    try {
      for (const f of fs.readdirSync(logDir)) {
        if (!f.endsWith(".log")) continue;
        const file = path.join(logDir, f), st = fs.statSync(file);
        let from = offsets[file] || 0;
        if (st.mtimeMs < stats.since || st.size <= from) continue;
        const buf = Buffer.alloc(Math.min(st.size - from, 4 * 1048576)), fd = fs.openSync(file, "r");
        try { fs.readSync(fd, buf, 0, buf.length, from); } finally { fs.closeSync(fd); }
        const end = buf.lastIndexOf(10) + 1; offsets[file] = from + (end || buf.length);
        for (const line of buf.toString("utf8", 0, end).split("\n")) {
          const at = Date.parse(line.slice(0, 24)), j = line.match(/Joining game '([0-9a-f-]+)' place (\d+)/);
          const leave = () => { const o = open[file]; delete open[file];
            if (o && at > o.at && stats.games[o.place]) { stats.games[o.place].ms = (stats.games[o.place].ms || 0) + at - o.at; changed = true; } };
          if (j) {
            leave(); open[file] = { place: j[2], at };
            if (!stats.seen.includes(j[1])) {
              stats.seen = [...stats.seen, j[1]].slice(-500);
              (stats.games[j[2]] = stats.games[j[2]] || { n: 0, name: "" }).n++; changed = true;
              if (Date.now() - at < 30000 && Date.now() - placed > 60000 && store.readCfg().autoServer === true)
                overlay("Blossom Client: for a lower-ping server, start your game from Most played.");
            } else stats.games[j[2]] && (open[file] = null);   // gia' contata
          } else if (/Client:Disconnect|leaveUGCGameInternal/.test(line)) leave();
        }
      }
    } catch (e) {}
    for (const g of topGames()) if (!stats.games[g.id].name) { try { const n = await rbx.gameName(getJSON, g.id); if (n) { stats.games[g.id].name = String(n).slice(0, 80); changed = true; } } catch (e) {} }
    if (changed) saveStats();
    scanning = false;
  };
  ipcMain.handle("top-games", async () => { await scanLogs(); return topGames(); });
  ipcMain.handle("top-play", async (e, id) => {
    if (!/^\d+$/.test(String(id))) return { ok: false, error: "Invalid game." };
    if (store.readCfg().autoServer === true) {
      try {
        const best = (await rbx.findServers(getJSON, String(id), "ping")).find(s => s.ping !== null);
        const url = best && rbx.joinUrl(String(id), best.id);
        if (url) { placed = Date.now(); await shell.openExternal(url); overlay("Blossom Client picked the server with the lowest listed ping (" + Math.round(best.ping) + " ms)."); gameHide(); return { ok: true }; }
      } catch (x) {}                                                          // se non riesce, avvio normale
    }
    try { await shell.openExternal("roblox://experiences/start?placeId=" + id); gameHide(); return { ok: true }; } catch (x) { return { ok: false, error: "Could not open Roblox. Open it once and log in." }; }
  });
  setInterval(scanLogs, 5000);
  const extraFile = path.join(path.dirname(flagsFile), "extras.json");
  let chosen = {}; try { chosen = JSON.parse(fs.readFileSync(extraFile, "utf8")); } catch (e) {}
  const applyExtra = (kind, src) => extras.put(flags.targets(local), kind === "cursor" ? extras.CUR : extras.SND, src);
  for (const k of ["cursor", "sound"]) if (chosen[k]) try { applyExtra(k, chosen[k]); } catch (e) {}   // dopo un update di Roblox
  ipcMain.handle("extra", async (e, kind, what) => {
    if (!["cursor", "sound"].includes(kind)) return { ok: false, error: "Invalid." };
    try {
      let src = null;
      if (["pink", "white", "cyan"].includes(what) && kind === "cursor") src = path.join(__dirname, "cur_" + what + ".png");
      else if (what === "file") {
        const r = await require("electron").dialog.showOpenDialog({ properties: ["openFile"], filters: [{ name: kind, extensions: [kind === "cursor" ? "png" : "ogg"] }] });
        if (r.canceled) return { ok: false, error: "Cancelled." };
        src = r.filePaths[0];
        if (fs.statSync(src).size > 2e6) return { ok: false, error: "File too large (max 2 MB)." };
      }
      if (src) {                                        // copia al sicuro, anche se l'originale viene spostato
        const keep = path.join(path.dirname(extraFile), "my_" + kind);
        fs.mkdirSync(path.dirname(keep), { recursive: true }); fs.writeFileSync(keep, fs.readFileSync(src)); src = keep;
      }
      if (!applyExtra(kind, src) && src) return { ok: false, error: "Roblox files not found." };
      chosen[kind] = src; fs.writeFileSync(extraFile, JSON.stringify(chosen));
      return { ok: true };
    } catch (x) { return { ok: false, error: "Could not change the file. Close Roblox and retry." }; }
  });
  ipcMain.handle("open-source", () => shell.openExternal("https://github.com/ale74eng/Blossom-Client"));
  const overlay = text => {                                    // avviso in alto a destra, sopra al gioco
    try {
      const wa = screen.getPrimaryDisplay().workArea;
      const o = new BrowserWindow({ width: 360, height: 90, x: wa.x + wa.width - 376, y: wa.y + 16, frame: false, transparent: true, resizable: false, focusable: false, skipTaskbar: true, alwaysOnTop: true, show: false });
      o.setAlwaysOnTop(true, "screen-saver"); o.setIgnoreMouseEvents(true);
      o.loadURL("data:text/html;charset=utf-8," + encodeURIComponent('<body style="margin:0;overflow:hidden"><div style="padding:14px 16px;border-radius:14px;background:#14060d;border:1px solid #ff8ac0;color:#fff;font:600 13px/1.45 Segoe UI,sans-serif">' + text + '</div>'));
      o.once("ready-to-show", () => o.showInactive());
      setTimeout(() => { if (!o.isDestroyed()) o.destroy(); }, 7000);
    } catch (e) {}
  };
  ipcMain.handle("srv-join", async (e, placeId, serverId) => {
    const url = rbx.joinUrl(placeId, serverId);
    if (!url) return { ok: false, error: "Invalid server." };
    try { await shell.openExternal(url); gameHide(); return { ok: true }; } catch (err) { return { ok: false, error: "Could not open Roblox. Open it once and log in." }; }
  });

  let runAt = 0, runP = null;                       // un solo tasklist ogni 8 s, condiviso
  const isRunning = () => (Date.now() - runAt < 8000 ? runP : (runAt = Date.now(), runP = checkRunning()));
  const checkRunning = () => new Promise(resolve => {
    if (process.platform !== "win32") return resolve(false);
    require("child_process").execFile("tasklist", ["/FI", "IMAGENAME eq RobloxPlayerBeta.exe", "/NH"], { windowsHide: true },
      (err, out) => resolve(!err && /RobloxPlayerBeta\.exe/i.test(out || "")));
  });
  ipcMain.handle("flags-status", async () => Object.assign(flags.status(local), { running: await isRunning() }));

  // avvio di Roblox come se facessi doppio clic su "Roblox Player": collegamento di Windows, poi protocollo, poi launcher
  const launchRoblox = async () => {
    const lnks = [path.join(process.env.APPDATA || "", "Microsoft", "Windows", "Start Menu", "Programs", "Roblox", "Roblox Player.lnk"),
                  path.join(os.homedir(), "Desktop", "Roblox Player.lnk")];
    for (const l of lnks) if (fs.existsSync(l)) { try { if (!(await shell.openPath(l))) return true; } catch (e) {} }
    for (const url of ["roblox-player:", "roblox://"]) { try { await shell.openExternal(url); return true; } catch (e) {} }
    const exe = path.join(local || "", "Roblox", "Versions", "RobloxPlayerLauncher.exe");
    if (fs.existsSync(exe)) { try { spawn(exe, [], { detached: true, stdio: "ignore" }).unref(); return true; } catch (e) {} }
    return false;
  };
  ipcMain.handle("launch-vanilla", async () => {
    const dirs = flags.targets(local);
    if (!dirs.length) return { ok: false, error: "Roblox not found. Install Roblox first." };
    setVanilla(true);                                                             // il testo delle flag resta salvato
    try { for (const d of dirs) fs.rmSync(path.join(d, "ClientAppSettings.json"), { force: true }); } catch (e) { return { ok: false, error: "Could not remove the flags." }; }
    return (await launchRoblox()) ? (gameHide(), { ok: true }) : { ok: false, error: "Roblox did not start. Open Roblox once and log in." };
  });
  // Input lag: solo impostazioni di Windows, tutte reversibili
  const ps = cmd => new Promise(res => require("child_process").execFile("powershell.exe", ["-NoProfile", "-Command", cmd], { windowsHide: true }, err => res(!err)));
  const PAGES = { mouse: "ms-settings:mousetouchpad", gamemode: "ms-settings:gaming-gamemode", capture: "ms-settings:gaming-gamedvr", graphics: "ms-settings:display-advancedgraphics" };
  ipcMain.handle("lag", async (e, id) => {
    if (process.platform !== "win32") return { ok: false, error: "Only available on Windows." };
    if (PAGES[id]) { try { await shell.openExternal(PAGES[id]); return { ok: true, msg: "Windows settings opened." }; } catch (x) { return { ok: false, error: "Could not open Windows settings." }; } }
    if (id === "perf") return (await ps("powercfg /setactive 8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c; exit $LASTEXITCODE")) ? { ok: true, msg: "High performance power plan on." } : { ok: false, error: "This PC has no High performance plan." };
    if (id === "balanced") return (await ps("powercfg /setactive 381b4222-f694-41f0-9685-ff5bb260df2e; exit $LASTEXITCODE")) ? { ok: true, msg: "Balanced power plan on." } : { ok: false, error: "Could not change the power plan." };
    if (id === "priority") return (await ps("$ErrorActionPreference='Stop'; $p = Get-Process RobloxPlayerBeta; $p | ForEach-Object { $_.PriorityClass = 'High' }")) ? { ok: true, msg: "Roblox is now high priority." } : { ok: false, error: "Open Roblox first. Windows or Roblox may also block this." };
    return { ok: false, error: "Unknown option." };
  });
  ipcMain.handle("flags-launch", async (e, text) => {
    setVanilla(false);
    const r = flags.apply(text, local); if (!r.ok) return r;
    save(text);
    if (!(await launchRoblox())) return { ok: false, error: "Flags applied, but Roblox did not start. Open Roblox once and log in." };
    gameHide();
    return Object.assign(r, { launched: true });
  });
  const win = openWin("client", cfg, () => app.quit());

  // ---- Musica: legge i controlli multimediali di Windows. Chiudendo la finestra resta un mini player + icona vicino all'orologio.
  const mediaDir = path.join(app.getPath("appData"), "BlossomClient");
  const prefFile = path.join(mediaDir, "music.json");
  const media = new Media({ dir: mediaDir, script: path.join(__dirname, "media.ps1") });
  let widget = null, tray = null, quitting = false;
  // piattaforme: si apre SOLO la pagina ufficiale (l'accesso lo fai tu li'); poi la musica si collega da sola ai controlli di Windows
  const PLATFORMS = { spotify: "https://open.spotify.com", apple: "https://music.apple.com", soundcloud: "https://soundcloud.com",
                      youtube: "https://music.youtube.com", deezer: "https://www.deezer.com" };
  const readPref = () => { try { return JSON.parse(fs.readFileSync(prefFile, "utf8")) || {}; } catch (e) { return {}; } };
  let platform = PLATFORMS[readPref().platform] ? readPref().platform : null;
  const savePref = on => { try { fs.mkdirSync(mediaDir, { recursive: true }); fs.writeFileSync(prefFile, JSON.stringify({ enabled: on, platform })); } catch (e) {} };
  const wantsMusic = () => !!readPref().enabled;
  const fullState = () => Object.assign({}, media.getState(), { platform });
  const broadcast = () => { for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send("music-state", fullState()); };
  media.on("state", broadcast);

  const hideWidget = () => { if (widget && !widget.isDestroyed()) widget.hide(); };
  const showWidget = () => {
    if (widget && !widget.isDestroyed()) { widget.showInactive(); return; }
    const wa = screen.getPrimaryDisplay().workArea, W = 380, H = 124;
    widget = new BrowserWindow({ width: W, height: H, x: wa.x + wa.width - W - 16, y: wa.y + wa.height - H - 16, frame: false, transparent: true,
      resizable: false, maximizable: false, minimizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, hasShadow: false, show: false,
      icon: path.join(__dirname, "tray.png"), webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, backgroundThrottling: false } });
    widget.setAlwaysOnTop(true, "floating");
    widget.loadFile(path.join(__dirname, "blossom_app.html"), { hash: encodeURIComponent(JSON.stringify(Object.assign({}, cfg, { mode: "widget" }))) });
    widget.once("ready-to-show", () => widget.showInactive());
    widget.on("closed", () => { widget = null; });
  };
  const showMain = () => { if (win.isDestroyed()) return; win.show(); if (win.isMinimized()) win.restore(); win.focus(); hideWidget(); };
  const makeTray = () => {
    if (tray) return;
    try {
      tray = new Tray(path.join(__dirname, "tray.png")); tray.setToolTip("Blossom Client");
      tray.setContextMenu(Menu.buildFromTemplate([{ label: "Show Blossom Client", click: showMain }, { label: "Mini player", click: showWidget },
        { type: "separator" }, { label: "Quit", click: () => { quitting = true; app.quit(); } }]));
      tray.on("click", showMain);
    } catch (e) { tray = null; }
  };
  const connect = () => { const r = media.start(); if (r.ok) { savePref(true); makeTray(); } return r; };
  const keepRunning = () => store.readCfg().background === true;                    // opzione "Keep running in the tray"
  const disconnect = () => { media.stop(); platform = null; savePref(false); hideWidget(); if (tray && !keepRunning()) { tray.destroy(); tray = null; } broadcast(); };
  ipcMain.handle("music-choose", async (e, id) => {
    const url = PLATFORMS[id];
    if (!url) return { ok: false, error: "Unknown platform." };
    platform = id;
    const r = connect(); savePref(r.ok); broadcast();
    try { await shell.openExternal(url); } catch (err) { return { ok: false, error: "Could not open the page in your browser." }; }
    return r.ok ? { ok: true } : { ok: false, error: r.error };                        // la pagina si apre comunque
  });
  ipcMain.handle("music-disconnect", () => { disconnect(); return { ok: true }; });
  ipcMain.handle("music-command", (e, c) => ({ ok: media.command(c) }));
  ipcMain.handle("music-state", () => fullState());
  ipcMain.handle("music-widget", (e, on) => { if (on) showWidget(); else hideWidget(); return { ok: true }; });
  ipcMain.handle("music-open", () => { showMain(); return { ok: true }; });
  // musica attiva oppure "Keep running in the tray": chiudere la finestra non chiude il programma
  win.on("close", e => { if (quitting || !(media.running || keepRunning())) return; e.preventDefault(); win.hide(); makeTray(); if (media.running) showWidget(); });
  app.on("before-quit", () => { quitting = true; media.stop(); try { presence.stop(); } catch (e) {} });
  if (wantsMusic()) connect();

  // ---- Dopo un aggiornamento Roblox crea una cartella nuova e le flag spariscono: finche' Blossom e' aperto le rimette da solo
  const autoSync = () => {
    if (store.readCfg().autoFlags === false || fs.existsSync(vanillaFile)) return;
    let text = ""; try { text = fs.readFileSync(flagsFile, "utf8"); } catch (e) {}
    if (!text.trim()) return;
    const r = flags.sync(text, local);
    if (r.ok && r.updated > 0) {
      for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send("flags-synced", { updated: r.updated });
      try { if (Notification.isSupported()) new Notification({ title: "Blossom Client", body: "Your flags were re-applied to the new Roblox version." }).show(); } catch (e) {}
    }
  };
  autoSync(); setInterval(autoSync, 15000);

  // ---- Aggiornamenti: controlla, scarica dentro l'app, verifica l'impronta e lancia l'installer
  const upCfg = config.updates || {};
  const upSource = () => updater.pickSource({ envUrl: process.env.BLOSSOM_UPDATE_URL, config: upCfg, user: store.readCfg().updateSource });
  const upBuiltIn = () => !!updater.source({ manifestUrl: upCfg.manifestUrl, githubRepo: upCfg.githubRepo });
  const fetchJSON = async url => { const r = await net.fetch(url, { headers: { Accept: "application/json" } }); if (!r.ok) throw Object.assign(new Error("http " + r.status), { status: r.status }); return r.json(); };
  let latestUpdate = null;
  const doCheck = async () => {
    try { const r = await updater.checkLatest(fetchJSON, upSource(), app.getVersion()); latestUpdate = r.ok && r.available ? r : null; return r; }
    catch (e) { latestUpdate = null; return { ok: false, error: e.status === 404 ? "No release has been published yet." : "Could not check for updates. Check your internet." }; }
  };
  ipcMain.handle("app-info", () => ({ version: app.getVersion(), configured: !!upSource(), builtIn: upBuiltIn() }));
  ipcMain.handle("update-check", async () => { const r = await doCheck(); return Object.assign({ current: app.getVersion() }, r, { url: undefined, sha256: undefined }); });
  ipcMain.handle("update-install", async e => {
    if (!latestUpdate) return { ok: false, error: "No update to install. Check for updates first." };
    const u = latestUpdate, dest = path.join(app.getPath("temp"), "BlossomClient-update", "Blossom Client Setup " + u.latest + ".exe");
    const send = d => { try { e.sender.send("update-progress", d); } catch (x) {} };
    try {
      send({ stage: "download", percent: 0 });
      await updater.download((url, o) => net.fetch(url, o), u.url, dest, { sha256: u.sha256, onProgress: p => send({ stage: "download", percent: p }) });
      send({ stage: "launching", percent: 100 });
      if (!(await updater.launchInstaller(dest))) return { ok: false, error: "Could not start the installer." };
      quitting = true; setTimeout(() => app.quit(), 700);
      return { ok: true };
    } catch (err) { return { ok: false, error: String((err && err.message) || "Update failed.").slice(0, 200) }; }
  });
  const autoCheck = async () => {                                   // poco dopo l'avvio e poi ogni 6 ore
    if (store.readCfg().autoUpdate === false || !upSource()) return;
    const r = await doCheck();
    if (r.ok && r.available) for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send("update-available", { latest: r.latest });
  };
  setTimeout(autoCheck, 15000); setInterval(autoCheck, 6 * 3600 * 1000);

  // ---- Discord Rich Presence (spento di default): "Playing Roblox / with Blossom Client", e se vuoi anche la canzone
  const presence = new Presence({});
  presence.on("status", s => { for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send("discord-status", s); });
  const discordId = c => c.discordId || config.discordClientId || "";
  let robloxSince = null, dTimer = null;
  const discordTick = async () => {
    const c = store.readCfg(), running = await isRunning();
    if (running && !robloxSince) robloxSince = Date.now();
    if (!running) robloxSince = null;
    const m = media.getState();
    presence.set(buildActivity({ robloxRunning: running, robloxSince, showMusic: c.discordMusic === true,
      track: m.active ? { title: m.title, artist: m.artist, playing: m.status === "Playing" } : null }));
  };
  const applyDiscord = () => {
    const c = store.readCfg(); clearInterval(dTimer); dTimer = null;
    if (c.discord !== true) { presence.stop(); return; }
    presence.start(discordId(c));
    if (presence.enabled) { discordTick(); dTimer = setInterval(discordTick, 10000); }
  };
  afterSettings = applyDiscord;
  ipcMain.handle("discord-status", () => Object.assign({}, presence.status, { hasId: !!discordId(store.readCfg()) }));
  applyDiscord();
});
