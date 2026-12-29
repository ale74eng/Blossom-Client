// Discord Rich Presence: parla con l'app Discord installata sul PC (pipe locale discord-ipc-N). Nessun server, nessun account.
const net = require("net"), path = require("path"), crypto = require("crypto"), { EventEmitter } = require("events");
const OP = { HANDSHAKE: 0, FRAME: 1, CLOSE: 2, PING: 3, PONG: 4 };

const pipePath = n => process.platform === "win32" ? "\\\\?\\pipe\\discord-ipc-" + n :
  path.join(process.env.XDG_RUNTIME_DIR || process.env.TMPDIR || process.env.TMP || process.env.TEMP || "/tmp", "discord-ipc-" + n);

function encode(op, obj) {
  const data = Buffer.from(JSON.stringify(obj)), b = Buffer.alloc(8 + data.length);
  b.writeInt32LE(op, 0); b.writeInt32LE(data.length, 4); data.copy(b, 8);
  return b;
}
// Discord vuole testi da 2 a 128 caratteri
function fit(s, max = 128) {
  s = String(s || "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (s.length > max) s = s.slice(0, max - 1) + "\u2026";
  return s.length >= 2 ? s : undefined;
}

function buildActivity({ robloxRunning, robloxSince, track, showMusic }) {
  const song = showMusic && track && track.playing && track.title
    ? fit("Listening to " + track.title + (track.artist ? " - " + track.artist : "")) : undefined;
  const a = { assets: { large_image: "blossom", large_text: "Blossom Launcher" }, instance: false };
  if (robloxRunning) {
    a.details = "Playing Roblox"; a.state = song || "with Blossom Launcher";
    if (robloxSince) a.timestamps = { start: Math.floor(robloxSince / 1000) };
  } else { a.details = "Blossom Launcher"; a.state = song || "Ready to play"; }
  return a;
}

class Presence extends EventEmitter {
  constructor({ clientId = "", pipe = pipePath, retryMs = 15000, minGapMs = 15000, pid = process.pid } = {}) {
    super();
    Object.assign(this, { clientId, pipe, retryMs, minGapMs, pid });
    this.enabled = false; this.sock = null; this.ready = false; this.desired = null; this.sent = undefined; this.sentAt = 0;
    this.timer = null; this.retryTimer = null; this.lastClose = ""; this.status = { state: "off" };
  }
  setStatus(state, extra) { this.status = Object.assign({ state }, extra || {}); this.emit("status", this.status); }

  start(clientId) {
    if (clientId !== undefined && this.enabled && String(clientId) !== String(this.clientId)) this.stop();     // ID cambiato: si riparte
    if (clientId !== undefined) this.clientId = clientId;
    if (!/^\d{15,25}$/.test(String(this.clientId || ""))) { this.stop(); this.setStatus("no-id"); return; }
    if (this.enabled) return;
    this.enabled = true; this.lastClose = ""; this.setStatus("waiting"); this.connect();
  }
  stop() {
    const was = this.enabled || this.sock;
    this.enabled = false; clearTimeout(this.timer); clearTimeout(this.retryTimer); this.timer = this.retryTimer = null;
    const s = this.sock; this.sock = null;
    if (s) {
      try { if (this.ready) s.write(encode(OP.FRAME, { cmd: "SET_ACTIVITY", args: { pid: this.pid }, nonce: crypto.randomUUID() })); s.end(); } catch (e) {}
      setTimeout(() => { try { s.destroy(); } catch (e) {} }, 300);
    }
    this.ready = false; this.sent = undefined;
    if (was || this.status.state !== "off") this.setStatus("off");
  }
  set(activity) { this.desired = activity; this.flush(); }

  async connect() {
    if (!this.enabled || this.sock) return;
    for (let n = 0; n < 10 && this.enabled; n++) { const s = await this.tryConnect(n); if (s) { if (this.enabled) return this.attach(s); s.destroy(); return; } }
    this.retryLater();
  }
  tryConnect(n) {
    return new Promise(res => {
      let s; try { s = net.createConnection(this.pipe(n)); } catch (e) { return res(null); }
      const fail = () => { try { s.destroy(); } catch (e) {} res(null); };
      s.once("error", fail); s.once("connect", () => { s.removeListener("error", fail); res(s); });
    });
  }
  attach(sock) {
    this.sock = sock; let buf = Buffer.alloc(0);
    sock.on("data", d => {
      buf = Buffer.concat([buf, d]);
      while (buf.length >= 8) {
        const op = buf.readInt32LE(0), len = buf.readInt32LE(4);
        if (len < 0 || len > 1 << 20) { sock.destroy(); return; }
        if (buf.length < 8 + len) break;
        let msg = null; try { msg = JSON.parse(buf.slice(8, 8 + len).toString("utf8")); } catch (e) {}
        buf = buf.slice(8 + len); this.onFrame(op, msg);
      }
    });
    const gone = () => {
      if (this.sock !== sock) return;
      this.sock = null; this.ready = false; this.sent = undefined;
      if (this.enabled) { if (this.lastClose) this.setStatus("error", { message: this.lastClose }); else this.setStatus("waiting"); this.retryLater(); }
    };
    sock.on("close", gone); sock.on("error", () => {});
    sock.write(encode(OP.HANDSHAKE, { v: 1, client_id: String(this.clientId) }));
  }
  onFrame(op, msg) {
    if (op === OP.PING) { if (this.sock) this.sock.write(encode(OP.PONG, msg || {})); return; }
    if (op === OP.CLOSE) { this.lastClose = (msg && msg.message) || "Discord closed the connection"; if (this.sock) this.sock.destroy(); return; }
    if (msg && msg.evt === "READY") {
      this.ready = true; this.lastClose = "";
      const u = msg.data && msg.data.user; this.setStatus("connected", { user: (u && (u.global_name || u.username)) || "" });
      this.flush();
    } else if (msg && msg.evt === "ERROR") this.setStatus("error", { message: (msg.data && msg.data.message) || "Discord rejected the request" });
  }
  retryLater() { if (this.retryTimer || !this.enabled) return; this.retryTimer = setTimeout(() => { this.retryTimer = null; this.connect(); }, this.retryMs); }

  // Discord accetta un aggiornamento ogni ~15 secondi: si manda solo se cambia qualcosa
  flush() {
    if (!this.ready || !this.sock) return;
    const payload = JSON.stringify(this.desired || null);
    if (payload === this.sent) return;
    const wait = this.minGapMs - (Date.now() - this.sentAt);
    if (wait > 0) { if (!this.timer) this.timer = setTimeout(() => { this.timer = null; this.flush(); }, wait); return; }
    this.sent = payload; this.sentAt = Date.now();
    this.sock.write(encode(OP.FRAME, { cmd: "SET_ACTIVITY", args: { pid: this.pid, activity: this.desired || undefined }, nonce: crypto.randomUUID() }));
  }
}

module.exports = { Presence, buildActivity, fit, encode, pipePath, OP };
