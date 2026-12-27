// Collegamento ai controlli multimediali di Windows tramite uno script PowerShell che resta in esecuzione.
const { spawn } = require("child_process");
const { EventEmitter } = require("events");
const fs = require("fs"), path = require("path");

const COMMANDS = ["toggle", "play", "pause", "next", "prev"];
const COVER_RE = /^data:image\/(png|jpeg|jpg|webp|gif|bmp);base64,[A-Za-z0-9+\/=]+$/;

function appName(id) {
  const s = String(id || "");
  const map = [[/spotify/i, "Spotify"], [/applemusic|apple\.?music|itunes/i, "Apple Music"], [/msedge|edge/i, "Microsoft Edge"], [/chrome/i, "Chrome"],
    [/firefox/i, "Firefox"], [/brave/i, "Brave"], [/vlc/i, "VLC"], [/zunemusic|music\.ui|groove|mediaplayer/i, "Media Player"],
    [/amazon.*music/i, "Amazon Music"], [/deezer/i, "Deezer"], [/tidal/i, "TIDAL"], [/foobar/i, "foobar2000"], [/musicbee/i, "MusicBee"]];
  for (const [re, n] of map) if (re.test(s)) return n;
  return s.replace(/!.*$/, "").replace(/\.exe$/i, "").replace(/_.*$/, "") || "Music app";
}

class Media extends EventEmitter {
  constructor({ dir, script, spawnFn = spawn, platform = process.platform }) {
    super();
    this.dir = dir; this.script = script; this.spawnFn = spawnFn; this.platform = platform;
    this.child = null; this.cmdFile = path.join(dir, "media-cmd.txt");
    this.reset();
  }
  reset(extra) {
    this.state = Object.assign({ connected: !!this.child, active: false, title: "", artist: "", album: "", status: "", app: "", appName: "", pos: 0, dur: 0, cover: "", error: "" }, extra || {});
  }
  getState() { return this.state; }
  get running() { return !!this.child; }

  start() {
    if (this.child) return { ok: true };
    if (this.platform !== "win32") return { ok: false, error: "Music controls are only available on Windows." };
    let text;
    try { text = fs.readFileSync(this.script, "utf8").replace("__CMDFILE__", this.cmdFile.replace(/'/g, "''")); }
    catch (e) { return { ok: false, error: "Music component is missing." }; }
    try { fs.mkdirSync(this.dir, { recursive: true }); fs.rmSync(this.cmdFile, { force: true }); } catch (e) {}
    const enc = Buffer.from(text, "utf16le").toString("base64");
    let child;
    try { child = this.spawnFn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", enc], { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }); }
    catch (e) { return { ok: false, error: "Could not start the music component." }; }
    this.child = child; this.reset(); this.state.connected = true;
    let buf = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", d => { buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (line) this.onLine(line); } });
    const gone = () => { if (this.child === child) { this.child = null; const err = this.state.error; this.reset({ connected: false, error: err }); this.emit("state", this.state); } };
    child.on("error", () => { this.state.error = this.state.error || "Could not start the music component."; gone(); });
    child.on("exit", gone);
    this.emit("state", this.state);
    return { ok: true };
  }

  onLine(line) {
    let m; try { m = JSON.parse(line); } catch (e) { return; }
    const s = this.state;
    if (m.t === "error") { s.error = "Windows media controls are not available on this PC."; }
    else if (m.t === "state") {
      if (!m.active) { Object.assign(s, { active: false, title: "", artist: "", album: "", status: "", app: "", appName: "", pos: 0, dur: 0, cover: "" }); }
      else {
        const same = s.app === m.app && s.title === m.title && s.artist === m.artist && s.album === m.album;
        Object.assign(s, { active: true, title: String(m.title || ""), artist: String(m.artist || ""), album: String(m.album || ""), status: String(m.status || ""),
          app: String(m.app || ""), appName: appName(m.app), pos: Math.max(0, m.pos | 0), dur: Math.max(0, m.dur | 0), error: "" });
        if (!same) s.cover = "";                                   // nuova canzone: la copertina arriva dopo
      }
    } else if (m.t === "thumb") {
      const d = String(m.data || "");
      s.cover = COVER_RE.test(d) && d.length < 4e6 ? d : "";
    } else return;
    this.emit("state", s);
  }

  command(c) {
    if (!this.child || !COMMANDS.includes(c)) return false;
    try { fs.writeFileSync(this.cmdFile, c, "utf8"); return true; } catch (e) { return false; }
  }

  stop() {
    const c = this.child; this.child = null;
    if (c) { try { c.kill(); } catch (e) {} }
    try { fs.rmSync(this.cmdFile, { force: true }); } catch (e) {}
    this.reset({ connected: false }); this.emit("state", this.state);
  }
}

module.exports = { Media, appName, COMMANDS };
