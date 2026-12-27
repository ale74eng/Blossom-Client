// Test di rete: ping/jitter verso Roblox + velocita' di download + consigli.
// I file di prova per il download sono in DOWNLOAD_URLS: per un prodotto commerciale conviene metterci un server tuo.
const PING_URL = "https://www.roblox.com/robots.txt";
const DOWNLOAD_URLS = [
  "https://speed.hetzner.de/100MB.bin",
  "https://proof.ovh.net/files/100Mb.dat",
  "http://cachefly.cachefly.net/100mb.test",
];

const median = a => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// ping verso Roblox: tempo fino alle intestazioni della risposta, mediana di n misure; jitter = scarto medio tra misure consecutive
async function measurePing(fetchFn, now, n = 8, url = PING_URL) {
  const t = [];
  for (let i = 0; i < n + 1; i++) {
    const t0 = now();
    try {
      const r = await fetchFn(url, { method: "HEAD", cache: "no-store" });
      const dt = now() - t0;
      if (r && r.body && r.body.cancel) { try { r.body.cancel(); } catch (e) {} }
      if (i > 0) t.push(dt);                                    // la prima serve a stabilire la connessione
    } catch (e) { /* una misura persa */ }
  }
  if (t.length < 3) throw new Error("ping");
  let j = 0; for (let i = 1; i < t.length; i++) j += Math.abs(t[i] - t[i - 1]);
  return { ping: Math.round(median(t)), jitter: Math.round(j / (t.length - 1)) };
}

// download: piu' connessioni insieme sullo stesso file; si ignora il primo secondo (partenza lenta).
// Si prova il primo file della lista che risponde, altrimenti il successivo.
async function measureDownload(fetchFn, now, { urls = DOWNLOAD_URLS, streams = 4, warmupMs = 1000, totalMs = 7000, onProgress } = {}) {
  let lastErr = new Error("download");
  for (const url of urls) {
    const ac = new AbortController();
    let bytes = 0, failed = 0, atWarm = null, tWarm = null;
    const start = now();
    let last = { b: 0, t: start };
    const run = async () => {
      while (!ac.signal.aborted) {
        const r = await fetchFn(url, { signal: ac.signal, cache: "no-store" });
        if (!r.ok || !r.body) throw new Error("http " + r.status);
        const rd = r.body.getReader();
        for (;;) { const { done, value } = await rd.read(); if (done) break; bytes += value.length; }
      }
    };
    const timer = setInterval(() => {
      const t = now();
      if (atWarm === null && t - start >= warmupMs) { atWarm = bytes; tWarm = t; }
      if (onProgress && t - last.t >= 400) { onProgress(((bytes - last.b) * 8) / ((t - last.t) / 1000) / 1e6); last = { b: bytes, t }; }
      if (t - start >= totalMs) ac.abort();
    }, 50);
    await Promise.all(Array.from({ length: streams }, () => run().catch(e => { if (!ac.signal.aborted) { failed++; lastErr = e; } })));
    clearInterval(timer);
    const end = now();
    if (atWarm !== null && failed < streams && bytes > atWarm)
      return { down: Math.round((((bytes - atWarm) * 8) / ((end - tWarm) / 1000) / 1e6) * 10) / 10, source: new URL(url).hostname };
  }
  throw lastErr;
}

const level = (v, good, ok, lowerIsBetter = true) => lowerIsBetter ? (v <= good ? "good" : v <= ok ? "ok" : "bad") : (v >= good ? "good" : v >= ok ? "ok" : "bad");

function advise(r, conn) {
  const lv = { ping: level(r.ping, 60, 120), jitter: level(r.jitter, 15, 35), down: level(r.down, 15, 5, false) };
  const worst = Object.values(lv).includes("bad") ? "bad" : Object.values(lv).includes("ok") ? "ok" : "good";
  const tips = [];
  if (lv.ping !== "good" || lv.jitter !== "good") {
    if (conn === "Wi-Fi") tips.push("You are on Wi-Fi. A cable (Ethernet) usually gives lower ping and steadier connection.");
    tips.push("Close downloads, streaming and cloud backups that use your connection while you play.");
    tips.push("Restart your router and turn off any VPN.");
    tips.push("Use Server Finder to pick a server with lower ping.");
  }
  if (lv.down !== "good") tips.push("Check which devices or apps are using your bandwidth. If it stays low, contact your internet provider.");
  return { levels: lv, verdict: worst === "good" ? "Great" : worst === "ok" ? "OK" : "Poor", worst, tips };
}

module.exports = { measurePing, measureDownload, advise, level, DOWNLOAD_URLS, PING_URL };
