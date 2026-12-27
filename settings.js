// Impostazioni del client: salvate in %APPDATA%\BlossomClient\settings.json e copiate nel file del pannello Python
// (cosi' anche l'intro Python segue colori e testo scelti qui).
const fs = require("fs"), path = require("path");

const PALETTES = ["Rosa", "Rosso", "Viola", "Azzurro", "Verde", "Oro", "Bianco"];
const DEFAULTS = { palette: "Rosa", message: "let it bloom", spin: 0.6, glow: true, sparkles: true, intro: true, welcome: true, autoFlags: true, gameMode: false, autoServer: false, background: false, discord: false, discordMusic: false, discordId: "", autoUpdate: true, updateSource: "" };
const PY_KEYS = ["palette", "message", "spin", "glow", "sparkles", "intro"];

// accetta solo chiavi e valori previsti
function clean(p) {
  const o = {};
  if (!p || typeof p !== "object") return o;
  if (PALETTES.includes(p.palette)) o.palette = p.palette;
  if (typeof p.message === "string") o.message = p.message.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 40) || DEFAULTS.message;
  if (typeof p.spin === "number" && isFinite(p.spin)) o.spin = Math.min(2, Math.max(0, Math.round(p.spin * 100) / 100));
  for (const k of ["glow", "sparkles", "intro", "welcome", "autoFlags", "gameMode", "autoServer", "background", "discord", "discordMusic", "autoUpdate"]) if (typeof p[k] === "boolean") o[k] = p[k];
  if (typeof p.discordId === "string" && (p.discordId.trim() === "" || /^\d{15,25}$/.test(p.discordId.trim()))) o.discordId = p.discordId.trim();
  if (typeof p.updateSource === "string" && p.updateSource.length <= 300 && require("./updater").validUserSource(p.updateSource)) o.updateSource = p.updateSource.trim();
  return o;
}

const readJSON = f => { try { return JSON.parse(fs.readFileSync(f, "utf8")) || {}; } catch (e) { return {}; } };
const writeJSON = (f, o) => { try { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(o, null, 2), "utf8"); return true; } catch (e) { return false; } };

function createStore({ settingsPath, pyPath, setLogin, getLogin }) {
  const readCfg = () => Object.assign({}, readJSON(pyPath), readJSON(settingsPath));
  const snapshot = () => ({ cfg: Object.assign({}, DEFAULTS, readCfg()), startWithWindows: !!getLogin() });
  const mirror = vals => { const py = readJSON(pyPath); for (const k of PY_KEYS) if (k in vals) py[k] = vals[k]; writeJSON(pyPath, py); };
  function save(p) {
    p = p || {};
    const c = clean(p); let ok = true;
    if (Object.keys(c).length) { ok = writeJSON(settingsPath, Object.assign(readJSON(settingsPath), c)); if (ok) mirror(c); }
    if (typeof p.startWithWindows === "boolean") { try { setLogin(p.startWithWindows); } catch (e) { ok = false; } }
    return { ok };
  }
  function reset() {
    try { fs.rmSync(settingsPath, { force: true }); } catch (e) {}
    mirror(DEFAULTS);
    try { setLogin(false); } catch (e) {}
    return snapshot();
  }
  return { readCfg, snapshot, save, reset };
}

module.exports = { PALETTES, DEFAULTS, clean, createStore };
