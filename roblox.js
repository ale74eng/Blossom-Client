// Logica di Optimizer e Server Finder (pura, senza Electron, cosi' si puo' provare da sola)
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// "https://www.roblox.com/games/123/Name", "roblox://placeId=123" o solo "123"
function parsePlaceId(text) {
  const t = String(text || "").trim();
  const m = t.match(/roblox\.com\/(?:[a-z-]+\/)?games\/(\d{3,15})/i) || t.match(/placeId=(\d{3,15})/i) || t.match(/^(\d{3,15})$/);
  return m ? m[1] : null;
}

async function findServers(fetchJSON, placeId, sort) {
  const order = sort === "fewest" ? "Asc" : "Desc", pages = sort === "ping" ? 2 : 1;
  let cursor = "", all = [];
  for (let i = 0; i < pages; i++) {
    const url = "https://games.roblox.com/v1/games/" + placeId + "/servers/Public?sortOrder=" + order + "&excludeFullGames=true&limit=100" +
      (cursor ? "&cursor=" + encodeURIComponent(cursor) : "");
    const r = await fetchJSON(url);
    all.push(...(r.data || []));
    cursor = r.nextPageCursor; if (!cursor) break;
  }
  const list = all.map(s => ({ id: s.id, playing: s.playing | 0, max: s.maxPlayers | 0,
    ping: typeof s.ping === "number" ? Math.round(s.ping) : null, fps: typeof s.fps === "number" ? Math.round(s.fps) : null }))
    .filter(s => UUID.test(s.id));
  if (sort === "ping") list.sort((a, b) => (a.ping === null) - (b.ping === null) || a.ping - b.ping);
  else if (sort === "fewest") list.sort((a, b) => a.playing - b.playing);
  else list.sort((a, b) => b.playing - a.playing);
  return list.slice(0, 100);
}

async function gameName(fetchJSON, placeId) {                   // facoltativo: se fallisce, nessun nome
  try {
    const u = await fetchJSON("https://apis.roblox.com/universes/v1/places/" + placeId + "/universe");
    const g = await fetchJSON("https://games.roblox.com/v1/games?universeIds=" + u.universeId);
    return (g.data && g.data[0] && g.data[0].name) || "";
  } catch (e) { return ""; }
}

const joinUrl = (placeId, serverId) =>
  UUID.test(serverId) && /^\d{3,15}$/.test(String(placeId)) ? "roblox://experiences/start?placeId=" + placeId + "&gameInstanceId=" + serverId : null;

// "ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 (0x00002504) Direct3D11 vs_5_0 ps_5_0, D3D11)" -> "NVIDIA GeForce RTX 3060"
function cleanGpu(s) {
  s = String(s || "").trim();
  const m = s.match(/^ANGLE \(([^,]*), (.*?)(?: \(0x[0-9A-Fa-f]+\))?(?: Direct3D\S*.*?)?(?:, D3D\d+)?\)$/);
  return (m ? m[2] : s).trim();
}
const isIntegrated = n => /Intel|UHD|Iris|HD Graphics|Radeon\(TM\) Graphics|Radeon Graphics|Vega \d+|Basic Render|Adreno/i.test(n) &&
  !/RTX|GTX|GeForce|Radeon RX|Arc(?:\(TM\))?\s?A\d/i.test(n);

function recommend(s) {
  if (s.integrated && (s.ramGB < 12 || s.cores <= 4))
    return { name: "CRZ", why: "Integrated graphics with " + s.ramGB + " GB RAM and " + s.cores + " cores: maximum FPS is the safest choice." };
  if (s.integrated || s.ramGB < 8 || s.cores < 4)
    return { name: "Performance", why: s.integrated ? "Integrated graphics: lighter settings keep FPS stable." : s.ramGB + " GB RAM and " + s.cores + " cores: lighter settings keep FPS stable." };
  if (s.ramGB >= 16 && s.cores >= 6)
    return { name: "Quality", why: "Dedicated graphics, " + s.ramGB + " GB RAM and " + s.cores + " cores: your PC can handle sharper graphics." };
  return { name: "Performance", why: "Balanced PC (" + s.ramGB + " GB RAM, " + s.cores + " cores): lighter settings keep FPS high and stable." };
}

module.exports = { parsePlaceId, findServers, gameName, joinUrl, cleanGpu, isIntegrated, recommend };
