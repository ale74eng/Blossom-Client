// cursori e suono di morte: cambia solo i file grafici/audio di Roblox, con backup
const fs = require("fs"), path = require("path");
const CUR = ["ArrowCursor.png", "ArrowFarCursor.png"].map(n => "content/textures/Cursors/KeyboardMouse/" + n);
const SND = ["content/sounds/ouch.ogg", "content/sounds/oof.ogg"];
function put(dirs, rels, src) {             // src null = rimette l'originale
  let n = 0;
  const data = src && fs.readFileSync(src);
  for (const d of dirs) for (const rel of rels) {
    const f = path.join(path.dirname(d), rel), bak = f + ".blossom-bak";
    if (!fs.existsSync(f)) continue;
    if (data) { if (!fs.existsSync(bak)) fs.copyFileSync(f, bak); fs.writeFileSync(f, data); n++; }
    else if (fs.existsSync(bak)) { fs.copyFileSync(bak, f); fs.rmSync(bak); n++; }
  }
  return n;
}
module.exports = { put, CUR, SND };
