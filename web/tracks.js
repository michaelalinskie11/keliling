/* Keliling — "jalan baru": the rider's own GPX tracks, so loops can favour streets not ridden yet.

   Tracks are read in the browser, thinned to a point every 10 m inside the map area,
   and kept in this browser's storage only. The worker matches them to streets
   (Engine.matchTracks); nothing about them leaves the device.

   Loaded after app.js and uses its globals (map, state, ask, $, fmt, toast, BBOX).
*/
const Tracks = (() => {
  const KEY = "keliling.tracks";
  const SPACING = 10;                      // metres between kept points; matchTracks assumes the same
  let ready = false, shownLines = null;

  /* ------------------------------------------------ storage (this device only) */

  // points as microdegrees in an Int32Array, base64: about 11 characters per point
  const pack = (pts) => {
    const a = new Int32Array(pts.length);
    for (let i = 0; i < pts.length; i++) a[i] = Math.round(pts[i] * 1e6);
    let s = "";
    const b = new Uint8Array(a.buffer);
    for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
    return btoa(s);
  };
  const unpack = (s) => {
    const bin = atob(s), b = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
    const a = new Int32Array(b.buffer), out = new Float64Array(a.length);
    for (let i = 0; i < a.length; i++) out[i] = a[i] / 1e6;
    return out;
  };
  function read() {
    try {
      const j = JSON.parse(localStorage.getItem(KEY) || "null");
      return j ? { files: j.files, pts: unpack(j.pts) } : { files: [], pts: new Float64Array(0) };
    } catch { return { files: [], pts: new Float64Array(0) }; }
  }
  function write(files, pts) {
    try { localStorage.setItem(KEY, JSON.stringify({ files, pts: pack(pts) })); return true; }
    catch { toast("Penyimpanan browser penuh. Jejak dipakai sekarang, tapi tidak tersimpan untuk kunjungan berikutnya."); return false; }
  }

  /* ---------------------------------------------------------------- GPX */

  // every track and route point, in order, as [lon, lat]
  function parseGPX(text) {
    const doc = new DOMParser().parseFromString(text, "application/xml");
    if (doc.querySelector("parsererror")) throw new Error("bukan GPX");
    const segs = [];
    for (const seg of doc.querySelectorAll("trkseg, rte")) {
      const pts = [...seg.querySelectorAll("trkpt, rtept")].map((p) => [+p.getAttribute("lon"), +p.getAttribute("lat")]);
      if (pts.length > 1) segs.push(pts);
    }
    return segs;
  }

  // one point every SPACING metres along each segment, inside the map area only
  function thin(segs) {
    const out = [];
    let metres = 0;
    const inside = (p) => p[0] >= BBOX.w && p[0] <= BBOX.e && p[1] >= BBOX.s && p[1] <= BBOX.n;
    for (const seg of segs) {
      for (let i = 1; i < seg.length; i++) {
        const a = seg[i - 1], b = seg[i];
        if (!inside(a) || !inside(b)) continue;
        const kx = Math.cos((a[1] * Math.PI) / 180) * 111320;
        const len = Math.hypot((b[0] - a[0]) * kx, (b[1] - a[1]) * 110540);
        if (len > 500) continue;                       // a GPS jump or a pause with the device off
        metres += len;
        const n = Math.max(1, Math.round(len / SPACING));
        for (let j = 0; j < n; j++) out.push(a[0] + ((b[0] - a[0]) * j) / n, a[1] + ((b[1] - a[1]) * j) / n);
      }
    }
    return { pts: out, km: metres / 1000 };
  }

  /* ---------------------------------------------------------------- map */

  function draw(lines) {
    shownLines = lines;
    const data = { type: "FeatureCollection", features: lines.length ? [{ type: "Feature", properties: {}, geometry: { type: "MultiLineString", coordinates: lines } }] : [] };
    const put = () => {
      if (map.getSource("ridden")) map.getSource("ridden").setData(data);
      else {
        map.addSource("ridden", { type: "geojson", data });
        map.addLayer({ id: "ridden", type: "line", source: "ridden", layout: { "line-cap": "round", "line-join": "round", visibility: "none" },
          paint: { "line-color": "#2a2b2d", "line-opacity": 0.45, "line-width": ["interpolate", ["linear"], ["zoom"], 11, 1.5, 16, 4] } },
          map.getLayer("route-alt") ? "route-alt" : undefined);
      }
      map.setLayoutProperty("ridden", "visibility", state.fresh ? "visible" : "none");
    };
    if (map.isStyleLoaded()) put(); else map.once("idle", put);
  }

  /* ------------------------------------------------------------------ UI */

  function summary(files, km) {
    const has = files.length > 0;
    $("fresh").disabled = !has || !ready;
    if (!has && state.fresh) setFresh(false);
    $("freshSum").hidden = !has;
    $("freshClear").hidden = !has;
    if (has) {
      const total = files.reduce((a, f) => a + f.km, 0);
      $("freshSum").textContent = `${files.length} jejak, ${fmt(total, 0)} km direkam. ${fmt(km, 0)} km jalan di peta sudah pernah Anda lewati.`;
    }
  }

  function setFresh(on) {
    state.fresh = on;
    $("fresh").checked = on;
    if (map.getLayer("ridden")) map.setLayoutProperty("ridden", "visibility", on ? "visible" : "none");
    moreSummary();
  }

  async function sendToEngine(pts, files) {
    const res = await ask({ type: "tracks", pts });
    draw(res.lines);
    summary(files, res.km);
    return res;
  }

  async function addFiles(list) {
    const { files, pts } = read();
    const add = [];
    let skipped = 0;
    for (const f of list) {
      if (files.some((x) => x.name === f.name && x.size === f.size)) { skipped++; continue; }
      try {
        const t = thin(parseGPX(await f.text()));
        if (!t.pts.length) { skipped++; continue; }
        for (const v of t.pts) add.push(v);     // not push(...pts): a long ride overflows the argument limit
        files.push({ name: f.name, size: f.size, km: t.km });
      } catch { skipped++; }
    }
    if (!add.length) {
      toast(skipped ? "Tidak ada jejak baru di Bandung dalam berkas itu." : "Berkas kosong.");
      return;
    }
    const all = new Float64Array(pts.length + add.length);
    all.set(pts); all.set(add, pts.length);
    write(files, all);
    const res = await sendToEngine(all, files);
    setFresh(true);
    toast(`Jejak dimuat. ${fmt(res.km, 0)} km jalan ditandai sudah dilewati.${skipped ? ` ${skipped} berkas dilewati (sudah ada, di luar Bandung, atau bukan GPX).` : ""}`);
  }

  function clearAll() {
    if (!confirm("Hapus semua jejak yang tersimpan di perangkat ini?")) return;
    localStorage.removeItem(KEY);
    sendToEngine(new Float64Array(0), []);
    setFresh(false);
  }

  $("gpxIn").addEventListener("click", () => $("gpxFile").click());
  $("gpxFile").addEventListener("change", (e) => {
    addFiles([...e.target.files]).catch((err) => toast(`Jejak gagal dimuat: ${err.message}`));
    e.target.value = "";
  });
  $("freshClear").addEventListener("click", clearAll);
  $("fresh").addEventListener("change", (e) => setFresh(e.target.checked));

  // called when the engine has the road data: hand it whatever was saved before
  async function onReady() {
    ready = true;
    const { files, pts } = read();
    summary(files, 0);
    if (files.length) await sendToEngine(pts, files);
  }

  return { onReady };
})();
