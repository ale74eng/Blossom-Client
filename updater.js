// Aggiornamenti: controlla se c'e' una versione nuova (GitHub Releases oppure un file latest.json tuo),
// scarica l'installer dentro l'app, ne verifica l'impronta (sha256) e lo avvia.
const fs = require("fs"), path = require("path"), crypto = require("crypto"), { spawn } = require("child_process");

const parseVer = v => { const m = String(v || "").trim().replace(/^v/i, "").match(/^(\d+)\.(\d+)\.(\d+)/); return m ? [+m[1], +m[2], +m[3]] : null; };
function isNewer(latest, current) {
  const a = parseVer(latest), b = parseVer(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

// solo indirizzi https (http soltanto sul PC stesso, per le prove)
function safeUrl(u) {
  try { const x = new URL(u); return x.protocol === "https:" || (x.protocol === "http:" && ["127.0.0.1", "localhost"].includes(x.hostname)); } catch (e) { return false; }
}
function source({ manifestUrl, githubRepo } = {}) {
  if (manifestUrl && safeUrl(manifestUrl)) return { kind: "manifest", url: manifestUrl };
  if (githubRepo && /^[\w.-]+\/[\w.-]+$/.test(githubRepo)) return { kind: "github", repo: githubRepo };
  return null;
}
// sorgente integrata nel programma (config.js) > indirizzo scelto dall'utente nelle Settings
function pickSource({ envUrl, config, user } = {}) {
  config = config || {};
  const built = source({ manifestUrl: envUrl || config.manifestUrl, githubRepo: config.githubRepo });
  if (built) return built;
  const u = String(user || "").trim();
  return /^[\w.-]+\/[\w.-]+$/.test(u) ? source({ githubRepo: u }) : source({ manifestUrl: u });
}
const validUserSource = v => { v = String(v || "").trim(); return v === "" || /^[\w.-]+\/[\w.-]+$/.test(v) || safeUrl(v); };

const trimNotes = s => String(s || "").replace(/\r/g, "").trim().slice(0, 1500);

// -> { ok, available, latest, notes, url, sha256 } oppure { ok:false, error }
async function checkLatest(fetchJSON, src, current) {
  if (!src) return { ok: false, notConfigured: true, error: "Updates are not set up yet." };
  let latest, notes = "", url = "", sha = "";
  if (src.kind === "manifest") {
    const m = await fetchJSON(src.url);
    latest = m.version; notes = trimNotes(m.notes); url = m.url; sha = String(m.sha256 || "").toLowerCase();
    if (!sha) return { ok: false, error: "The update file has no checksum, so it cannot be installed safely." };
  } else {
    const r = await fetchJSON("https://api.github.com/repos/" + src.repo + "/releases/latest");
    latest = r.tag_name; notes = trimNotes(r.body);
    const assets = (r.assets || []).filter(a => /\.exe$/i.test(a.name || ""));
    const a = assets.find(x => /setup/i.test(x.name)) || assets[0];
    if (a) { url = a.browser_download_url; sha = /^sha256:([0-9a-f]{64})$/i.exec(a.digest || "") ? a.digest.slice(7).toLowerCase() : ""; }
  }
  if (!parseVer(latest)) return { ok: false, error: "Could not read the latest version." };
  const available = isNewer(latest, current);
  if (available && !safeUrl(url)) return { ok: false, error: "The update has no valid download link." };
  return { ok: true, available, latest: String(latest).replace(/^v/i, ""), notes, url, sha256: sha };
}

// scarica in streaming, mostra l'avanzamento, verifica sha256 (se c'e') e toglie il file se non torna
async function download(fetchFn, url, dest, { onProgress, sha256 } = {}) {
  const res = await fetchFn(url, { redirect: "follow" });
  if (!res.ok || !res.body) throw new Error("Download failed (" + res.status + ").");
  const total = +res.headers.get("content-length") || 0;
  if (total > 1.5e9) throw new Error("The update file is too large.");
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const out = fs.createWriteStream(dest), hash = crypto.createHash("sha256"), rd = res.body.getReader();
  let got = 0, last = 0;
  try {
    for (;;) {
      const { done, value } = await rd.read(); if (done) break;
      hash.update(value); got += value.length;
      if (!out.write(value)) await new Promise(r => out.once("drain", r));
      if (onProgress && Date.now() - last > 150) { last = Date.now(); onProgress(total ? Math.min(99, Math.round(got / total * 100)) : 0); }
    }
    await new Promise((r, j) => { out.once("close", r); out.once("error", j); out.end(); });      // aspetta che il file sia davvero chiuso
  } catch (e) { try { out.destroy(); fs.rmSync(dest, { force: true }); } catch (x) {} throw e; }
  if (sha256 && hash.digest("hex") !== String(sha256).toLowerCase()) { fs.rmSync(dest, { force: true }); throw new Error("The downloaded file is not the expected one (checksum mismatch). Nothing was installed."); }
  if (!got) { fs.rmSync(dest, { force: true }); throw new Error("The downloaded file is empty."); }
  if (onProgress) onProgress(100);
  return dest;
}

function launchInstaller(file) {
  try { fs.chmodSync(file, 0o755); } catch (e) {}
  const c = spawn(file, [], { detached: true, stdio: "ignore" }); c.unref();
  return new Promise(res => { c.once("error", () => res(false)); setTimeout(() => res(true), 400); });
}

module.exports = { parseVer, isNewer, safeUrl, source, pickSource, validUserSource, checkLatest, download, launchInstaller };
