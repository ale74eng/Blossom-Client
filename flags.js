// Scrive le Fast Flag nel ClientAppSettings.json di Roblox (cartella ClientSettings di ogni versione installata).
const fs = require("fs"), path = require("path");

function versionDirs(localAppData) {
  const root = path.join(localAppData || "", "Roblox", "Versions");
  try {
    return fs.readdirSync(root, { withFileTypes: true })
      .filter(d => d.isDirectory() && d.name.startsWith("version-"))
      .map(d => path.join(root, d.name))
      .filter(d => fs.existsSync(path.join(d, "RobloxPlayerBeta.exe")));
  } catch (e) { return []; }
}

const targets = localAppData => versionDirs(localAppData).map(d => path.join(d, "ClientSettings"));

function parse(text) {
  const t = String(text || "").trim();
  if (!t) return { error: "Insert the FastFlag first." };
  let o;
  try { o = JSON.parse(t); } catch (e) { return { error: 'Invalid format. Use {"FlagName": "Value"}.' }; }
  if (!o || typeof o !== "object" || Array.isArray(o) || !Object.keys(o).length)
    return { error: 'Invalid format. Use {"FlagName": "Value"}.' };
  for (const [k, v] of Object.entries(o)) {
    if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(k)) return { error: "Invalid flag name: " + k };
    if (!["string", "number", "boolean"].includes(typeof v)) return { error: "Invalid value for " + k };
  }
  return { obj: o };
}

// scrive il file in una cartella ClientSettings; se ce n'era uno, lo salva una volta sola come .bak
function writeTo(cs, obj) {
  const file = path.join(cs, "ClientAppSettings.json");
  fs.mkdirSync(cs, { recursive: true });
  if (!fs.existsSync(file + ".bak")) { if (fs.existsSync(file)) fs.copyFileSync(file, file + ".bak"); else fs.writeFileSync(file + ".bak", "{}"); }
  fs.writeFileSync(file, JSON.stringify(obj, null, 2), "utf8");
}
const canon = o => JSON.stringify(Object.keys(o).sort().map(k => [k, o[k]]));
function sameFlags(cs, obj) {
  try { return canon(JSON.parse(fs.readFileSync(path.join(cs, "ClientAppSettings.json"), "utf8"))) === canon(obj); } catch (e) { return false; }
}

function apply(text, localAppData) {
  const p = parse(text);
  if (p.error) return { ok: false, error: p.error };
  const dirs = targets(localAppData);
  if (!dirs.length) return { ok: false, error: "Roblox not found. Install Roblox first." };
  try { for (const cs of dirs) writeTo(cs, p.obj); } catch (e) { return { ok: false, error: "Could not write the settings file." }; }
  return { ok: true, count: dirs.length, flags: Object.keys(p.obj).length };
}

// riapplica solo dove serve (per esempio dopo un aggiornamento di Roblox, che crea una cartella nuova)
function sync(text, localAppData) {
  const p = parse(text);
  if (p.error) return { ok: false, error: p.error };
  const dirs = targets(localAppData);
  if (!dirs.length) return { ok: false, error: "Roblox not found." };
  let updated = 0;
  try { for (const cs of dirs) if (!sameFlags(cs, p.obj)) { writeTo(cs, p.obj); updated++; } } catch (e) { return { ok: false, error: "Could not write the settings file." }; }
  return { ok: true, updated };
}

// torna a Roblox senza flag: rimette il file originale (.bak) se c'era, altrimenti toglie il file
function reset(localAppData) {
  const dirs = targets(localAppData);
  if (!dirs.length) return { ok: false, error: "Roblox not found." };
  try {
    for (const cs of dirs) {
      const file = path.join(cs, "ClientAppSettings.json"), bak = file + ".bak";
      if (fs.existsSync(bak)) { fs.copyFileSync(bak, file); fs.rmSync(bak, { force: true }); } else fs.rmSync(file, { force: true });
    }
  } catch (e) { return { ok: false, error: "Could not remove the flags." }; }
  return { ok: true, count: dirs.length };
}

// stato: Roblox installato? quale versione? quante flag ci sono davvero nel file della versione piu' recente?
function status(localAppData) {
  const dirs = versionDirs(localAppData);
  if (!dirs.length) return { installed: false, version: "", flags: 0 };
  let latest = dirs[0], best = 0;
  for (const d of dirs) { try { const m = fs.statSync(d).mtimeMs; if (m >= best) { best = m; latest = d; } } catch (e) {} }
  let flags = 0;
  try { flags = Object.keys(JSON.parse(fs.readFileSync(path.join(latest, "ClientSettings", "ClientAppSettings.json"), "utf8"))).length; } catch (e) {}
  return { installed: true, version: path.basename(latest).replace("version-", ""), flags };
}

module.exports = { versionDirs, targets, parse, apply, sync, reset, status };
