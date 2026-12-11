/* Keliling — front end. Plain JS, MapLibre for the map, hand-built SVG profile. */

const GROUND = "#e3e8e1";     // map ground: cool grey-green, so the yellow route is the loudest thing on it
const INK = "#2a2b2d";        // asphalt
const YELLOW = "#ffd500";     // the leader's jersey
const RED = "#d62828";        // polka dot red: climbs only

const PLACES = [
  { name: "Gedung Sate", lat: -6.9025, lon: 107.6188 },
  { name: "Alun-alun", lat: -6.9219, lon: 107.6070 },
  { name: "Simpang Dago", lat: -6.8935, lon: 107.6130 },
  { name: "Cihampelas", lat: -6.8960, lon: 107.6040 },
  { name: "Buah Batu", lat: -6.9480, lon: 107.6330 },
  { name: "Lembang", lat: -6.8123, lon: 107.6181 },
  { name: "Banjaran", lat: -7.0450, lon: 107.5900 },
];

// labels printed on the map itself
const LABELS = [
  { t: "Bandung", lat: -6.9330, lon: 107.6200, big: true },
  { t: "Lembang", lat: -6.8123, lon: 107.6181, big: true },
  { t: "Dago", lat: -6.8820, lon: 107.6165 },
  { t: "Cimahi", lat: -6.8720, lon: 107.5420, big: true },
  { t: "Ujungberung", lat: -6.9130, lon: 107.7000 },
  { t: "Bojongsoang", lat: -6.9780, lon: 107.6350 },
  { t: "Banjaran", lat: -7.0450, lon: 107.5900, big: true },
  { t: "Gasibu", lat: -6.8995, lon: 107.6186 },
  { t: "Stasiun", lat: -6.9143, lon: 107.6025 },
];

const BBOX = { w: 107.53, s: -7.10, e: 107.75, n: -6.79 };

const state = { kind: "loop", dest: null, start: PLACES[0], km: 25, mode: "balanced", shade: false, routes: [], sel: 0, busy: false, last: null, pending: null };

const $ = (id) => document.getElementById(id);
const fmt = (v, d = 1) => v.toLocaleString("id-ID", { minimumFractionDigits: d, maximumFractionDigits: d });
const ROMAN = ["I", "II", "III", "IV", "V"];

/* ------------------------------------------------------------------ map */

const EMPTY = { type: "FeatureCollection", features: [] };
const roadSource = () => ({ type: "geojson", data: EMPTY });

/* Map data ships gzipped (the host does not compress JSON). The big local-road layer waits until
   the routing graph is in, so the first thing a visitor can use is not stuck behind it. */
async function fetchGeo(name) {
  try {
    const r = await Store.get(`data/${name}.json.gz`);
    if (!r.ok) throw new Error(r.status);
    return await new Response(r.body.pipeThrough(new DecompressionStream("gzip"))).json();
  } catch {
    return (await fetch(`data/${name}.json`)).json();
  }
}
const geoStarted = new Set();
function loadGeo(layers) {
  if (!map.getSource("contours")) return;               // style not ready yet; map load calls this again
  for (const [id, file] of layers) {
    if (geoStarted.has(id)) continue;
    geoStarted.add(id);
    fetchGeo(file).then((d) => map.getSource(id).setData(d)).catch(() => geoStarted.delete(id));
  }
}
const EARLY = [["contours", "contours"], ["major", "roads_major"], ["minor", "roads_minor"]];
const LATE = [["local", "roads_local"], ["other", "roads_other"]];
const zoomW = (...stops) => ["interpolate", ["linear"], ["zoom"], ...stops];

const style = {
  version: 8,
  sources: {
    contours: roadSource(),
    major: roadSource(),
    minor: roadSource(),
    local: roadSource(),
    other: roadSource(),
    osm: { type: "raster", tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"], tileSize: 256, maxzoom: 19,
           attribution: "© OpenStreetMap contributors" },
  },
  layers: [
    { id: "paper", type: "background", paint: { "background-color": GROUND } },
    { id: "osm", type: "raster", source: "osm", layout: { visibility: "none" } },
    { id: "contour", type: "line", source: "contours", filter: ["!=", ["get", "index"], true],
      paint: { "line-color": "#b4c0b2", "line-width": zoomW(10, 0.5, 15, 1), "line-opacity": 0.9 } },
    { id: "contour-index", type: "line", source: "contours", filter: ["==", ["get", "index"], true],
      paint: { "line-color": "#8a9b87", "line-width": zoomW(10, 0.8, 15, 1.6) } },

    // service roads, tracks and footpaths: thin broken line, like a topo map
    { id: "other", type: "line", source: "other", minzoom: 12,
      paint: { "line-color": "#8b968a", "line-width": zoomW(12, 0.5, 17, 1.5), "line-dasharray": [3, 2] } },

    { id: "local-case", type: "line", source: "local", minzoom: 11.5,
      paint: { "line-color": "#c2cac1", "line-width": zoomW(11.5, 0.5, 13, 0.9, 17, 4.6) },
      layout: { "line-cap": "round", "line-join": "round" } },
    { id: "local", type: "line", source: "local", minzoom: 11.5,
      paint: { "line-color": "#ffffff", "line-width": zoomW(11.5, 0.2, 13, 0.4, 17, 3.2) },
      layout: { "line-cap": "round", "line-join": "round" } },

    { id: "minor-case", type: "line", source: "minor",
      paint: { "line-color": "#aab3a9", "line-width": zoomW(10, 0.6, 14, 1.8, 17, 6) },
      layout: { "line-cap": "round", "line-join": "round" } },
    { id: "minor", type: "line", source: "minor",
      paint: { "line-color": "#ffffff", "line-width": zoomW(10, 0.3, 14, 1.1, 17, 4.6) },
      layout: { "line-cap": "round", "line-join": "round" } },

    { id: "major-case", type: "line", source: "major",
      paint: { "line-color": "#7d887c", "line-width": zoomW(10, 1.4, 14, 3.2, 17, 9) },
      layout: { "line-cap": "round", "line-join": "round" } },
    { id: "major", type: "line", source: "major",
      paint: { "line-color": "#ffffff", "line-width": zoomW(10, 0.8, 14, 2.2, 17, 7) },
      layout: { "line-cap": "round", "line-join": "round" } },
  ],
};

// the big local-road layer takes seconds to index; with two workers the route layer could queue behind it
maplibregl.setWorkerCount(4);

const map = new maplibregl.Map({
  container: "map",
  style,
  center: [state.start.lon, state.start.lat],
  zoom: 12.2,
  minZoom: 10,
  maxZoom: 17,
  maxBounds: [[107.45, -7.16], [107.83, -6.74]],
  attributionControl: false,
  dragRotate: false,
  pitchWithRotate: false,
});
map.touchZoomRotate.disableRotation();
map.addControl(new maplibregl.ScaleControl({ unit: "metric" }), "bottom-left");
map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-left");

for (const l of LABELS) {
  const el = document.createElement("div");
  el.className = "place" + (l.big ? " big" : "");
  el.textContent = l.t;
  new maplibregl.Marker({ element: el }).setLngLat([l.lon, l.lat]).addTo(map);
}

// start marker: a ring with a cross, like a survey point
const pin = document.createElement("div");
pin.className = "start-pin";
pin.innerHTML = `<svg viewBox="-15 -15 30 30" width="30" height="30" aria-hidden="true">
  <circle r="9" fill="${YELLOW}" stroke="${INK}" stroke-width="2.6"/>
  <path d="M-13 0H-9M9 0H13M0 -13V-9M0 9V13" stroke="${INK}" stroke-width="2.2" stroke-linecap="round"/>
  <circle r="2.4" fill="${INK}"/></svg>`;
const startMarker = new maplibregl.Marker({ element: pin, draggable: true })
  .setLngLat([state.start.lon, state.start.lat]).addTo(map);
startMarker.on("dragend", () => {
  const { lng, lat } = startMarker.getLngLat();
  setStart(lat, lng);
});

const dotEl = document.createElement("div");
dotEl.className = "dot";
const dotMarker = new maplibregl.Marker({ element: dotEl });

map.on("load", () => {
  loadGeo(EARLY);
  if (engineReady) loadGeo(LATE);
  map.addSource("routes", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  map.addLayer({ id: "route-alt", type: "line", source: "routes",
    paint: { "line-color": INK, "line-opacity": 0.65, "line-width": 2.4, "line-dasharray": [2, 2] },
    layout: { "line-cap": "butt", "line-join": "round" } });
  map.addLayer({ id: "route-case", type: "line", source: "routes",
    paint: { "line-color": INK, "line-width": zoomW(10, 6.6, 16, 13) },
    layout: { "line-cap": "round", "line-join": "round" } });
  map.addLayer({ id: "route", type: "line", source: "routes",
    paint: { "line-color": YELLOW, "line-width": zoomW(10, 3.6, 16, 8.4) },
    layout: { "line-cap": "round", "line-join": "round" } });
  // direction of travel: paper chevrons along the red line. A loop is useless without knowing which way round.
  const c = document.createElement("canvas");
  c.width = c.height = 48;
  const cx = c.getContext("2d");
  cx.strokeStyle = INK; cx.lineWidth = 7.5; cx.lineCap = "round"; cx.lineJoin = "round";
  cx.beginPath(); cx.moveTo(14, 8); cx.lineTo(33, 24); cx.lineTo(14, 40); cx.stroke();
  map.addImage("chev", cx.getImageData(0, 0, 48, 48), { pixelRatio: 4 });
  map.addLayer({ id: "route-dir", type: "symbol", source: "routes",
    layout: { "symbol-placement": "line", "symbol-spacing": 90, "icon-image": "chev",
              "icon-size": zoomW(10, 0.8, 16, 1.25), "icon-allow-overlap": true, "icon-ignore-placement": true } });
  applyRouteFilter();

  map.on("click", "route-alt", (e) => {
    const i = e.features?.[0]?.properties?.i;
    if (i !== undefined) select(Number(i));
  });
  map.on("mouseenter", "route-alt", () => (map.getCanvas().style.cursor = "pointer"));
  map.on("mouseleave", "route-alt", () => (map.getCanvas().style.cursor = ""));
});

map.on("click", (e) => {
  if (window.Report?.picking()) { Report.picked(e.lngLat); return; }
  if (map.getLayer("route-alt") && map.queryRenderedFeatures(e.point, { layers: ["route-alt"] }).length) return;
  if (state.kind === "to") setDest(e.lngLat.lat, e.lngLat.lng);
  else setStart(e.lngLat.lat, e.lngLat.lng);
});

/* ------------------------------------------------------- base map switch */

const ATLAS_LAYERS = ["contour", "contour-index", "other", "local-case", "local",
                      "minor-case", "minor", "major-case", "major"];

function setBase(which, remember = true) {
  const osm = which === "osm";
  const apply = () => {
    map.setLayoutProperty("osm", "visibility", osm ? "visible" : "none");
    for (const id of ATLAS_LAYERS) map.setLayoutProperty(id, "visibility", osm ? "none" : "visible");
  };
  // isStyleLoaded() flips to false whenever tiles are loading, so test for the layer itself
  if (map.getLayer("osm")) apply(); else map.once("style.load", apply);
  document.querySelector(".chart").classList.toggle("osm-mode", osm);
  document.querySelectorAll(".basemap button").forEach((b) =>
    b.setAttribute("aria-pressed", String(b.dataset.base === which)));
  if (remember) { try { localStorage.setItem("keliling.base", which); } catch {} }
}

document.querySelectorAll(".basemap button").forEach((b) =>
  b.addEventListener("click", () => setBase(b.dataset.base)));

try {
  const saved = localStorage.getItem("keliling.base");
  if (saved === "osm") setBase("osm", false);
} catch {}

function applyRouteFilter() {
  if (!map.getLayer("route")) return;
  map.setFilter("route", ["==", ["get", "i"], state.sel]);
  map.setFilter("route-case", ["==", ["get", "i"], state.sel]);
  map.setFilter("route-dir", ["==", ["get", "i"], state.sel]);
  map.setFilter("route-alt", ["!=", ["get", "i"], state.sel]);
}

/* ---------------------------------------------------------- start point */

function nearestPlace(lat, lon) {
  let best = null, bd = Infinity;
  for (const p of PLACES) {
    const d = Math.hypot((p.lat - lat) * 110.5, (p.lon - lon) * 111.3 * Math.cos((lat * Math.PI) / 180));
    if (d < bd) { bd = d; best = p; }
  }
  return bd < 0.35 ? best : null;
}

function setStart(lat, lon, name) {
  if (lon < BBOX.w || lon > BBOX.e || lat < BBOX.s || lat > BBOX.n) {
    toast("Di luar area yang dicakup (Bandung, Lembang, Cimahi, sampai Banjaran dan Soreang).");
    startMarker.setLngLat([state.start.lon, state.start.lat]);
    return;
  }
  const near = name ? { name } : nearestPlace(lat, lon);
  state.start = { lat, lon, name: near?.name };
  startMarker.setLngLat([lon, lat]);
  $("startName").textContent = near?.name ?? "Titik pilihan";
  $("startCoord").textContent = `${lat.toFixed(4)}, ${lon.toFixed(4)}`;
  document.querySelectorAll("#chips button").forEach((b) => {
    b.setAttribute("aria-current", String(b.textContent === near?.name));
  });
}

for (const p of PLACES) {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = p.name;
  b.addEventListener("click", () => {
    setStart(p.lat, p.lon, p.name);
    map.easeTo({ center: [p.lon, p.lat], duration: 600 });
  });
  $("chips").append(b, " ");
}
setStart(PLACES[0].lat, PLACES[0].lon, PLACES[0].name);

if ("geolocation" in navigator) {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = "Lokasi saya";
  b.addEventListener("click", () => {
    b.disabled = true;
    navigator.geolocation.getCurrentPosition(
      (p) => {
        b.disabled = false;
        setStart(p.coords.latitude, p.coords.longitude, "Lokasi saya");
        map.easeTo({ center: [p.coords.longitude, p.coords.latitude], duration: 600 });
      },
      () => { b.disabled = false; toast("Lokasi tidak bisa dibaca. Izinkan akses lokasi di browser, atau klik peta."); },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 });
  });
  $("chips").append(b);
}

/* ------------------------------------------------------- destination (A to B) */

const flag = document.createElement("div");
flag.className = "dest-pin";
flag.innerHTML = `<svg viewBox="0 0 26 34" width="26" height="34" aria-hidden="true">
  <path d="M5 33V3" stroke="${INK}" stroke-width="2.6" stroke-linecap="round"/>
  <path d="M6 3H23L18.5 9.5L23 16H6Z" fill="${RED}" stroke="${INK}" stroke-width="2" stroke-linejoin="round"/></svg>`;
const destMarker = new maplibregl.Marker({ element: flag, draggable: true, anchor: "bottom-left", offset: [-5, 0] });
destMarker.on("dragend", () => { const { lng, lat } = destMarker.getLngLat(); setDest(lat, lng); });

function setDest(lat, lon, name) {
  if (lon < BBOX.w || lon > BBOX.e || lat < BBOX.s || lat > BBOX.n) {
    toast("Tujuan di luar area yang dicakup.");
    if (state.dest) destMarker.setLngLat([state.dest.lon, state.dest.lat]);
    return;
  }
  const near = name ? { name } : nearestPlace(lat, lon);
  state.dest = { lat, lon, name: near?.name };
  destMarker.setLngLat([lon, lat]).addTo(map);
  $("destName").textContent = near?.name ?? "Titik pilihan";
  $("destCoord").textContent = `${lat.toFixed(4)}, ${lon.toFixed(4)}`;
  document.querySelectorAll("#destChips button").forEach((b) => b.setAttribute("aria-current", String(b.textContent === near?.name)));
}
for (const p of PLACES) {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = p.name;
  b.addEventListener("click", () => { setDest(p.lat, p.lon, p.name); map.easeTo({ center: [p.lon, p.lat], duration: 600 }); });
  $("destChips").append(b, " ");
}

function setKind(kind) {
  state.kind = kind;
  document.querySelector(`input[name=kind][value=${kind}]`).checked = true;
  const to = kind === "to";
  $("destField").hidden = !to;
  $("kmField").hidden = to;
  $("startHint").textContent = to ? "Seret tanda kuning untuk memindahkan titik awal." : "Klik peta atau seret tanda untuk memindahkan titik awal.";
  if (to && state.dest) destMarker.addTo(map); else if (!to) destMarker.remove();
}
document.querySelectorAll("input[name=kind]").forEach((el) => el.addEventListener("change", (e) => setKind(e.target.value)));

/* ---------------------------------------------------------------- form */

$("km").addEventListener("input", (e) => {
  state.km = Number(e.target.value);
  $("kmOut").textContent = state.km;
});
const MODE_TEXT = {
  easy: "Menghindari tanjakan di atas 4%.",
  balanced: "Tanjakan boleh, asal tidak lama.",
  climb: "Mencari bukit. Siapkan napas.",
};
document.querySelectorAll("input[name=mode]").forEach((r) =>
  r.addEventListener("change", () => { state.mode = r.value; $("modeDesc").textContent = MODE_TEXT[r.value]; }));
function setShade(on) {
  state.shade = on;
  $("shade").checked = on;
  $("shadeDesc").hidden = !on;
  moreSummary();
}

// what is switched on under "Pilihan lain", so it shows while folded
function moreSummary() {
  const on = [];
  if (state.shade) on.push("teduh");
  if (state.fresh) on.push("jalan baru");
  const d = $("depart");
  if (d.value) on.push(d.options[d.selectedIndex].text);
  if (!$("departDesc").hidden && $("departDesc").dataset.names) on.push($("departDesc").dataset.names);
  $("moreSum").textContent = on.join(" · ");
}
$("shade").addEventListener("change", (e) => setShade(e.target.checked));

/* A link carries what is needed to find the same loops again: start, distance, character, seed,
   which route, and a trailing ",t" when shade was preferred (older links simply lack it). */
// Trailing letters after the route number: t = shade preferred, and one letter per
// car-free street that was open (d = CFD Dago, b = Braga), so the same loop comes back.
function parseHash() {
  // A to B: #a=lat,lon,lat2,lon2,mode,route[,letters]; no seed, the search is not random
  const a = /^#a=(-?[\d.]+),(-?[\d.]+),(-?[\d.]+),(-?[\d.]+),(easy|balanced|climb),(\d)(?:,([a-z]+))?$/.exec(location.hash);
  if (a) {
    const flags = a[7] || "";
    return { to: true, lat: +a[1], lon: +a[2], lat2: +a[3], lon2: +a[4], mode: a[5], sel: +a[6], shade: flags.includes("t"), open: flags.replace("t", ""), km: state.km };
  }
  const m = /^#r=(-?[\d.]+),(-?[\d.]+),(\d+),(easy|balanced|climb),(\d+),(\d)(?:,([a-z]+))?$/.exec(location.hash);
  if (!m) return null;
  const flags = m[7] || "";
  return { lat: +m[1], lon: +m[2], km: +m[3], mode: m[4], seed: +m[5], sel: +m[6], shade: flags.includes("t"), open: flags.replace("t", "") };
}

/* The routing engine runs in a worker, fully in the browser: no server involved. */
const worker = window.routeWorker;
const calls = new Map();
let nextCall = 0;
let engineReady = false;

function ask(msg) {
  return new Promise((resolve, reject) => {
    const id = ++nextCall;
    calls.set(id, { resolve, reject });
    worker.postMessage({ ...msg, id });
  });
}

function setButton(text, busy, disabled) {
  const btn = $("go");
  btn.textContent = text;
  btn.disabled = !!disabled;
  if (busy) btn.setAttribute("aria-busy", "true"); else btn.removeAttribute("aria-busy");
}

worker.onmessage = (ev) => {
  const m = ev.data;
  if (m.type === "ready") {
    engineReady = true;
    vignette.arrive();
    loadGeo(LATE);
    setButton("Carikan rute", false, false);
    Store.prune();
    addExtras();
    window.Tracks?.onReady();
    const h = parseHash();
    if (h) {
      state.km = h.km; $("km").value = h.km; $("kmOut").textContent = h.km;
      setKind(h.to ? "to" : "loop");
      if (h.to) setDest(h.lat2, h.lon2);
      state.mode = h.mode;
      document.querySelector(`input[name=mode][value=${h.mode}]`).checked = true;
      $("modeDesc").textContent = MODE_TEXT[h.mode];
      setShade(h.shade);
      setStart(h.lat, h.lon);
      map.jumpTo({ center: [h.lon, h.lat] });
      state.pending = { seed: h.seed, sel: h.sel, open: h.open };
      $("form").requestSubmit();
    } else if (location.hash === "#cari") $("form").requestSubmit();
    return;
  }
  const call = calls.get(m.id);
  if (m.type === "error" && !call) {   // failed while loading the road data
    setButton("Data jalan gagal dimuat", false, true);
    toast(m.message);
    return;
  }
  if (!call) return;
  calls.delete(m.id);
  if (m.type === "result") call.resolve(m); else call.reject(new Error(m.message));
};
worker.onerror = () => { setButton("Data jalan gagal dimuat", false, true); toast("Mesin rute gagal dimulai di browser ini."); };

setButton("Memuat data jalan…", true, true);
window.graphJob.then(
  ({ buffer, names }) => worker.postMessage({ type: "init", buffer, names }, [buffer]),
  (err) => { setButton("Data jalan gagal dimuat", false, true); toast(err.message); });

$("form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  if (state.busy || !engineReady) return;
  state.busy = true;
  setButton("Mencari jalan…", true, false);
  try {
    // let the button repaint before the worker starts crunching
    const seed = state.pending?.seed ?? Math.floor(Math.random() * 2 ** 31);
    const want = state.pending?.sel ?? 0;
    // a shared link names the car-free streets it used; otherwise they follow the departure time
    const to = state.kind === "to";
    if (to && !state.dest) throw new Error("Pilih tujuan dulu: klik peta atau pilih salah satu tempat.");
    // for A to B, the ride's length is guessed from the straight line, for the car-free check
    const kmEst = to ? 1.4 * Math.hypot((state.dest.lon - state.start.lon) * 110500, (state.dest.lat - state.start.lat) * 110540) / 1000 : state.km;
    const open = state.pending?.open !== undefined ? When.byIds(state.pending.open)
      : When.carFree(When.departure(), (kmEst / When.RIDE_KMH) * 3600);
    state.pending = null;
    const shade = !!state.shade;
    const fresh = !!state.fresh;
    const common = { lat: state.start.lat, lon: state.start.lon, mode: state.mode, shade, fresh, open: When.forEngine(open) };
    const data = to
      ? await ask({ type: "route", ...common, lat2: state.dest.lat, lon2: state.dest.lon })
      : await ask({ type: "generate", ...common, km: state.km, seed });
    if (!data.routes.length) throw new Error(to ? "Tidak ketemu jalan ke tujuan itu. Coba geser titik awal atau tujuan ke jalan yang lebih besar."
      : "Tidak ketemu rute dari titik ini. Coba jarak lain, atau geser titik awal ke jalan yang lebih besar.");
    state.last = { kind: state.kind, lat: state.start.lat, lon: state.start.lon, km: state.km, mode: state.mode, seed, shade, fresh,
      open: open.map((c) => c.id).join(""), dest: to ? { ...state.dest } : null };
    show(data.routes);
    if (want && want < data.routes.length) select(want);
    if (data.mode !== state.mode) toast("Dari titik ini tidak ada rute santai. Yang ditampilkan watak sedang.");
  } catch (err) {
    toast(err.message);
  } finally {
    state.busy = false;
    setButton("Carikan rute", false, false);
  }
});

/* ------------------------------------------------------------- results */

function cumulative(coords, totalKm) {
  const cum = new Float64Array(coords.length);
  const k = Math.cos((coords[0][1] * Math.PI) / 180);
  for (let i = 1; i < coords.length; i++) {
    cum[i] = cum[i - 1] + Math.hypot((coords[i][0] - coords[i - 1][0]) * k, coords[i][1] - coords[i - 1][1]);
  }
  const scale = totalKm / (cum[cum.length - 1] || 1);
  for (let i = 0; i < cum.length; i++) cum[i] *= scale;
  return cum;
}

function show(routes) {
  if (!map.getSource("routes")) { map.once("load", () => show(routes)); return; }
  state.routes = routes.map((r) => ({
    ...r, cum: cumulative(r.coords, r.distance_km),
    model: Bike.rideModel(r.profile.km, r.profile.m),
    climbs: Bike.findClimbs(r.profile.km, r.profile.m),
  }));
  state.sel = 0;

  map.getSource("routes").setData({
    type: "FeatureCollection",
    features: state.routes.map((r, i) => ({
      type: "Feature", properties: { i },
      geometry: { type: "LineString", coordinates: r.coords },
    })),
  });

  $("empty").hidden = true;
  const list = $("routeList");
  list.replaceChildren();
  state.routes.forEach((r, i) => {
    const li = document.createElement("li");
    li.tabIndex = 0;
    li.setAttribute("role", "option");
    li.innerHTML = `<span class="num">${ROMAN[i]}</span>
      <span class="main"><span>${fmt(r.distance_km)} km</span><span class="time" title="Perkiraan kasar untuk pesepeda rata-rata">sekitar ${Bike.fmtDur(r.model.total)}</span></span>
      <span class="meta">Naik ${r.ascent_m} m, ${Math.round(r.steep_share * 100)}% jarak terjal, tanjakan tertinggi ${fmt(r.max_up_grade, 0)}%${state.last?.shade && r.shade_share != null ? `, ${Math.round(r.shade_share * 100)}% teduh` : ""}${state.last?.fresh && r.fresh_share != null ? `, ${Math.round(r.fresh_share * 100)}% jalan baru` : ""}</span>`;
    li.addEventListener("click", () => select(i));
    li.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); select(i); } });
    list.append(li);
  });
  select(0, true);
  // desktop: the results sit below the form in the side plate, bring them into view.
  // phone: the map comes first, so go back up to it.
  const phone = matchMedia("(max-width: 860px)").matches;
  (phone ? $("map") : $("results")).scrollIntoView({ behavior: "smooth", block: "start" });
}

function select(i, fit) {
  state.sel = i;
  const r = state.routes[i];
  document.querySelectorAll("#routeList li").forEach((li, j) =>
    li.setAttribute("aria-selected", String(j === i)));
  applyRouteFilter();

  const ul = $("streets");
  ul.replaceChildren();
  for (const s of r.streets) {
    const li = document.createElement("li");
    const a = document.createElement("span"); a.textContent = s.name;
    const km = document.createElement("span"); km.className = "km"; km.textContent = fmt(s.km, 2);
    li.append(a, km);
    ul.append(li);
  }
  $("detail").hidden = false;

  const cl = $("climbs");
  cl.replaceChildren();
  if (!r.climbs.length) {
    const li = document.createElement("li");
    li.className = "none";
    li.textContent = "Tidak ada tanjakan yang cukup panjang untuk diberi kategori.";
    cl.append(li);
  }
  for (const c of r.climbs) {
    const li = document.createElement("li");
    li.innerHTML = `<span class="dot-cat">${c.cat}</span>
      <span class="what">${catLabel(c)} di km ${fmt(c.from)}<small>${fmt(c.lengthKm)} km, rata-rata ${fmt(c.avg, 0)}%, naik ${Math.round(c.gain)} m</small></span>`;
    li.title = "Letakkan sepeda di kaki tanjakan";
    li.addEventListener("click", () => { stopPlay(); rideTo(c.from); });
    cl.append(li);
  }

  kmMarks.forEach((m) => m.remove());
  kmMarks = [];
  const every = r.distance_km > 40 ? 10 : 5;
  for (let d = every; d < r.distance_km - 1.5; d += every) {
    const e = document.createElement("div");
    e.className = "kmark";
    e.textContent = d;
    kmMarks.push(new maplibregl.Marker({ element: e }).setLngLat(lonLatAtKm(r, d)).addTo(map));
  }

  $("gpx").onclick = () => downloadGPX(r, i);
  $("share").onclick = () => shareLink(i);
  $("save").onclick = () => saveRoute(r, i);
  renderMix(r);
  When.render(r);
  Nav.renderSteps(r, (s) => { stopPlay(); rideTo(s.km); map.easeTo({ center: s.ll, zoom: Math.max(map.getZoom(), 16) }); });
  $("navGo").onclick = () => Nav.start(r);

  $("pTitle").textContent = `Profil ketinggian, rute ${ROMAN[i]}`;
  $("profile").hidden = false;
  stopPlay();
  pos.d = 0;
  requestAnimationFrame(() => {
    document.documentElement.style.setProperty("--prof-h", `${$("profile").offsetHeight}px`);
    map.resize();
    drawProfile(r);
    renderRider();
    fitRoute(r);
  });
}

let kmMarks = [];

function fitRoute(r) {
  const b = new maplibregl.LngLatBounds();
  r.coords.forEach((c) => b.extend(c));
  // the top edge is under the zoom buttons and the base-map switch
  map.fitBounds(b, { padding: { top: 72, bottom: 40, left: 40, right: 50 }, duration: 700, maxZoom: 15 });
}

/* ------------------------------------------------------------- profile */

function gradeColor(g) {
  const a = Math.abs(g);
  if (g < 3) return "#c3cbc2";      // flat and downhill share one colour: only climbs matter
  if (a < 6) return "#ffd500";
  if (a < 9) return "#f28c28";
  if (a < 12) return "#d62828";
  return "#5e1010";
}

let profileGeom = null;

function drawProfile(r) {
  const svg = $("pSvg");
  const W = svg.clientWidth, H = svg.clientHeight;
  const m = { l: 40, r: 12, t: 16, b: 20 };
  const km = r.profile.km, z = r.profile.m;
  const zmin = Math.floor(Math.min(...z) / 50) * 50 - 25;
  const zmax = Math.ceil(Math.max(...z) / 50) * 50 + 25;
  const total = km[km.length - 1];
  const X = (v) => m.l + (v / total) * (W - m.l - m.r);
  const Y = (v) => m.t + (1 - (v - zmin) / (zmax - zmin)) * (H - m.t - m.b);

  const parts = [];
  // horizontal rules + altitude labels
  const step = zmax - zmin > 800 ? 200 : zmax - zmin > 400 ? 100 : 50;
  for (let v = Math.ceil(zmin / step) * step; v <= zmax; v += step) {
    parts.push(`<line x1="${m.l}" x2="${W - m.r}" y1="${Y(v)}" y2="${Y(v)}" stroke="#dfe3dd" stroke-width="1"/>`);
    parts.push(`<text x="${m.l - 6}" y="${Y(v) + 3.5}" text-anchor="end">${v}</text>`);
  }
  // grade-coloured columns
  const w = 5; // samples (40 m apart) each side: smooths DEM noise so colours form blocks, not stripes
  for (let i = 0; i < km.length - 1; i++) {
    const j = Math.min(km.length - 1, i + w), i0 = Math.max(0, i - w);
    const dg = ((z[j] - z[i0]) / ((km[j] - km[i0]) * 1000)) * 100;
    const x0 = X(km[i]), x1 = X(km[i + 1]);
    parts.push(`<path d="M${x0},${Y(z[i])}L${x1},${Y(z[i + 1])}L${x1},${H - m.b}L${x0},${H - m.b}Z" fill="${gradeColor(dg)}" stroke="${gradeColor(dg)}" stroke-width=".5"/>`);
  }
  // ridge line
  parts.push(`<path d="${z.map((v, i) => `${i ? "L" : "M"}${X(km[i]).toFixed(1)},${Y(v).toFixed(1)}`).join("")}" fill="none" stroke="${INK}" stroke-width="2" stroke-linejoin="round"/>`);
  // x ticks
  const tick = total > 40 ? 10 : 5;
  for (let v = 0; v <= total; v += tick) {
    parts.push(`<line x1="${X(v)}" x2="${X(v)}" y1="${H - m.b}" y2="${H - m.b + 4}" stroke="${INK}" stroke-width=".8"/>`);
    parts.push(`<text x="${X(v)}" y="${H - 4}" text-anchor="middle">${v}${v === 0 ? " km" : ""}</text>`);
  }
  // highest point annotation
  const hi = z.indexOf(Math.max(...z));
  const hx = X(km[hi]), hy = Y(z[hi]);
  const anchor = hx > W - 120 ? "end" : "start";
  parts.push(`<line x1="${hx}" x2="${hx}" y1="${hy - 2}" y2="${m.t - 6}" stroke="${INK}" stroke-width=".7"/>`);
  const topCat = r.climbs.find((c) => c.peakIdx === hi);
  parts.push(`<text class="peak" x="${hx + (anchor === "end" ? -4 : 4)}" y="${m.t - 3}" text-anchor="${anchor}">${Math.round(z[hi])} m, titik tertinggi${topCat ? `, <tspan class="cat">${catLabel(topCat)}</tspan>` : ""}</text>`);
  // climb categories, flagged at the summit the way a stage profile does it
  for (const c of r.climbs) {
    if (c === topCat) continue;
    const sx = X(km[c.peakIdx]), sy = Y(z[c.peakIdx]);
    // a polka dot at the summit, as on the mountains jersey
    parts.push(`<circle cx="${sx}" cy="${sy - 9}" r="8" fill="${RED}"/>`);
    parts.push(`<text class="dotnum" x="${sx}" y="${sy - 5.8}" text-anchor="middle">${c.cat}</text>`);
  }
  // hover line, kept last so it sits on top
  parts.push(`<line id="hline" y1="${m.t - 6}" y2="${H - m.b}" stroke="${INK}" stroke-width="1.5" stroke-dasharray="3 3" visibility="hidden"/>`);

  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.innerHTML = parts.join("");
  svg.appendChild(rider.root);
  profileGeom = { m, W, H, total, km, z, zmin, zmax, route: r, X, Y };
}

const catLabel = (c) => (c.cat === "HC" ? "HC" : `Kat. ${c.cat}`);

function lonLatAtKm(r, d) {
  const c = r.cum;
  let lo = 0, hi = c.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (c[mid] < d) lo = mid; else hi = mid; }
  const t = c[hi] === c[lo] ? 0 : (d - c[lo]) / (c[hi] - c[lo]);
  return [r.coords[lo][0] + (r.coords[hi][0] - r.coords[lo][0]) * t,
          r.coords[lo][1] + (r.coords[hi][1] - r.coords[lo][1]) * t];
}

/* The rider. It sits on the profile where the pointer is, and "Putar rute" rides the whole route:
   slower on climbs, faster downhill, freewheeling (cranks level, tucked) below -3%. */

const rider = Bike.create();
const BIKE_SCALE = 0.5;
const PLAY_SECONDS = 22;               // however long the real ride would be, playback takes this long
const pos = { d: 0 };                  // km along the selected route
const pose = { wheel: 0, crank: 0.6, tuck: 0 };
let playing = false, raf = 0, lastT = 0, tsim = 0;
let dotShown = false;

function showDot(ll) {
  dotMarker.setLngLat(ll);
  if (!dotShown) { dotMarker.addTo(map); dotShown = true; }
}
function hideDot() { dotMarker.remove(); dotShown = false; }

function renderRider() {
  const g = profileGeom; if (!g) return;
  const M = g.route.model, d = pos.d;
  const grade = M.gradeAt(d);
  const tilt = Math.max(-18, Math.min(18, Math.atan(grade / 100) * (180 / Math.PI) * 2.5));   // exaggerated so the climb reads
  rider.update(pose);
  Bike.place(rider, g.X(d), g.Y(M.altAt(d)), -tilt, BIKE_SCALE);
  const hl = $("hline");
  if (hl) { hl.setAttribute("x1", g.X(d)); hl.setAttribute("x2", g.X(d)); hl.setAttribute("visibility", "visible"); }
  $("pRead").textContent = `km ${fmt(d)} · ${Math.round(M.altAt(d))} m · ${grade >= 0 ? "+" : "−"}${fmt(Math.abs(grade), 0)}%`
    + (playing || tsim ? ` · ${Bike.fmtDur(M.timeAt(d))}` : "");
  showDot(lonLatAtKm(g.route, d));
}

// move the bike by hand (pointer, climb list): the wheels turn by the distance covered on screen
function rideTo(d) {
  const g = profileGeom; if (!g) return;
  d = Math.min(g.total, Math.max(0, d));
  const dx = g.X(d) - g.X(pos.d);
  pose.wheel += (dx / (Bike.WR * BIKE_SCALE)) * (180 / Math.PI);
  pose.crank = (pose.wheel * Math.PI) / 180 / 2.4;
  pose.tuck = 0;
  pos.d = d;
  tsim = 0;
  renderRider();
}

function kmAtPointer(e) {
  const g = profileGeom, rect = $("pSvg").getBoundingClientRect();
  return ((e.clientX - rect.left - g.m.l) / (g.W - g.m.l - g.m.r)) * g.total;
}

$("pSvg").addEventListener("pointermove", (e) => {
  if (!profileGeom || playing) return;
  rideTo(kmAtPointer(e));
});
$("pSvg").addEventListener("pointerdown", (e) => {
  if (!profileGeom) return;
  const was = playing;
  if (was) cancelAnimationFrame(raf);
  pos.d = Math.min(profileGeom.total, Math.max(0, kmAtPointer(e)));
  tsim = profileGeom.route.model.timeAt(pos.d);
  renderRider();
  if (was) { lastT = performance.now(); raf = requestAnimationFrame(frame); }
});

function frame(now) {
  if (!playing) return;
  const g = profileGeom, M = g.route.model;
  const dt = Math.max(0, Math.min(0.1, (now - lastT) / 1000));
  lastT = now;
  // from above the whole route takes 22 s; in 3D the rider is close, so real time times 10 to 100
  const rate = window.Relief?.on() ? Relief.speed() : M.total / PLAY_SECONDS;
  tsim = Math.min(M.total, tsim + dt * rate);
  pos.d = M.distAtTime(tsim);
  const grade = M.gradeAt(pos.d), v = M.speed(grade);
  if (window.Relief?.on()) Relief.follow(lonLatAtKm(g.route, pos.d), lonLatAtKm(g.route, Math.min(g.total, pos.d + 0.12)), dt, grade, M.altAt(pos.d), v);
  window.Sim?.tick(pos.d, tsim);
  pose.wheel += (v / 26) * 1.7 * 360 * dt;
  const coast = grade < -3;
  if (coast) {
    // stop the pedals with the cranks level, as a rider does when freewheeling
    const target = Math.round(pose.crank / Math.PI) * Math.PI;
    pose.crank += (target - pose.crank) * Math.min(1, dt * 6);
  } else {
    pose.crank += (0.5 + 0.4 * (v / 26)) * 2 * Math.PI * dt;
  }
  pose.tuck += ((coast ? 1 : 0) - pose.tuck) * Math.min(1, dt * 5);
  renderRider();
  if (tsim >= M.total) { stopPlay(); window.Sim?.finish(); return; }
  raf = requestAnimationFrame(frame);
}

function startPlay() {
  if (!profileGeom) return;
  if (pos.d >= profileGeom.total - 0.01 || pos.d === 0) { pos.d = 0; tsim = 0; pos.restart = true; }
  else tsim = profileGeom.route.model.timeAt(pos.d);
  playing = true;
  $("play").textContent = "Jeda";
  const go = () => { if (!playing) return; lastT = performance.now(); raf = requestAnimationFrame(frame); };
  if (!window.Relief?.on()) return go();
  // in 3D the ride takes the whole screen (sim.js); the first start counts down while the
  // camera glides in behind the rider, a resume after a pause just carries on
  const g = profileGeom;
  const first = Sim.enter(g.route);
  Sim.paused(false);
  renderRider();
  if (!first && !pos.restart) return go();
  pos.restart = false;
  Promise.all([
    Relief.approach(lonLatAtKm(g.route, pos.d), lonLatAtKm(g.route, Math.min(g.total, pos.d + 0.12)), g.route.model.altAt(pos.d)),
    Sim.countdown(),
  ]).then(go);
}
function stopPlay() {
  playing = false;
  cancelAnimationFrame(raf);
  pose.tuck = 0;
  window.Sim?.paused(true);
  $("play").textContent = profileGeom && pos.d >= profileGeom.total - 0.01 ? "Ulangi" : "Putar rute";
}
$("play").addEventListener("click", () => (playing ? stopPlay() : startPlay()));

$("pSvg").addEventListener("pointerleave", () => {
  if (playing) return;
  // the bike stays where it stopped; only the map dot and the cursor line go
  hideDot();
});

new ResizeObserver(() => { if (profileGeom && !$("profile").hidden) drawProfile(profileGeom.route); })
  .observe($("profile"));

/* ------------------------------------------------------------- vignette
   While the road data loads the bike climbs the little hill under the title, with the
   same speed rule as the real ride. When the data is in it sprints to the line and parks. */

const vignette = (() => {
  const svg = $("vignette"), road = $("road");
  const len = road.getTotalLength();
  const r = Bike.create();
  svg.appendChild(r.root);
  const S = 0.5;
  const PARK = len - 30;                                       // short of the flag, not on top of it
  const st = { s: 0, wheel: 0, crank: 0.6, arriving: false, running: false, last: 0 };
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;

  function put() {
    const a = road.getPointAtLength(Math.max(0, st.s - 3)), b = road.getPointAtLength(Math.min(len, st.s + 3));
    const p = road.getPointAtLength(st.s);
    const slope = (b.y - a.y) / (b.x - a.x);
    r.update({ wheel: st.wheel, crank: st.crank });
    Bike.place(r, p.x, p.y, Math.atan(slope) * (180 / Math.PI), S);
  }

  function frame(now) {
    const dt = Math.max(0, Math.min(0.05, (now - st.last) / 1000));
    st.last = now;
    const a = road.getPointAtLength(Math.max(0, st.s - 3)), b = road.getPointAtLength(Math.min(len, st.s + 3));
    const grade = (-(b.y - a.y) / (b.x - a.x)) * 100 * 0.25;       // drawn hill is steeper than real ones
    const v = Bike.speedKmh(grade);
    st.s += (v / 26) * 34 * dt * (st.arriving ? 3.5 : 1);
    st.wheel += (v / 26) * 1.7 * 360 * dt;
    st.crank += (0.5 + 0.4 * (v / 26)) * 2 * Math.PI * dt;
    if (st.s >= (st.arriving ? PARK : len)) {
      if (st.arriving) { st.s = PARK; st.running = false; put(); return; }
      st.s = 0;
    }
    put();
    requestAnimationFrame(frame);
  }

  st.s = 0; put();
  if (!reduce) { st.running = true; st.last = performance.now(); requestAnimationFrame(frame); }

  return {
    arrive() {
      st.arriving = true;
      if (reduce) { st.s = PARK; put(); }
    },
  };
})();

/* ------------------------------------------------------ road composition */

const MIX = {
  cls: { title: "Jenis jalan", names: ["Jalan utama", "Jalan penghubung", "Jalan kecil dan gang", "Jalur setapak"],
         colors: ["#d62828", "#8a8f8b", "#2a2b2d", "#ffd500"] },
  surf: { title: "Permukaan", names: ["Aspal atau beton", "Belum diketahui", "Paving atau batu", "Tanah atau kerikil"],
          colors: ["#2a2b2d", "#c3cbc2", "#f28c28", "#7a4a1d"] },
};

function renderMix(r) {
  const box = $("mix");
  box.replaceChildren();
  if (!r.mix) return;
  for (const key of ["cls", "surf"]) {
    const spec = MIX[key], km = r.mix[key], total = km.reduce((a, b) => a + b, 0) || 1;
    const wrap = document.createElement("div");
    const bar = km.map((v, i) => v / total > 0.004
      ? `<span style="flex:${v};background:${spec.colors[i]}" title="${spec.names[i]}: ${fmt(v)} km"></span>` : "").join("");
    const legend = km.map((v, i) => v / total >= 0.01
      ? `<span><i style="background:${spec.colors[i]}"></i>${spec.names[i]} ${Math.round((v / total) * 100)}%</span>` : "").join("");
    wrap.innerHTML = `<p class="mix-title">${spec.title}</p><div class="bar">${bar}</div><div class="legend">${legend}</div>`;
    box.append(wrap);
  }
  if (r.shade_share != null) {
    const sh = Math.round(r.shade_share * 100);
    const wrap = document.createElement("div");
    wrap.innerHTML = `<p class="mix-title">Keteduhan</p><div class="bar">`
      + `<span style="flex:${sh};background:#4f6b45" title="Teduh: ${sh}%"></span>`
      + `<span style="flex:${100 - sh};background:#ffd500" title="Terbuka: ${100 - sh}%"></span></div>`
      + `<div class="legend"><span><i style="background:#4f6b45"></i>Teduh ${sh}%</span><span><i style="background:#ffd500"></i>Terbuka ${100 - sh}%</span></div>`;
    box.append(wrap);
  }
  const note = document.createElement("p");
  note.className = "mix-note";
  note.textContent = "OpenStreetMap hanya mencatat permukaan di sebagian jalan. Sisanya tercatat sebagai belum diketahui, tidak ditebak. "
    + "Keteduhan ditaksir dari selisih dua model elevasi satelit (permukaan dengan dan tanpa pohon dan bangunan), bukan diukur di jalan.";
  box.append(note);
}

/* ------------------------------------------------------- share and save */

function shareLink(i) {
  const l = state.last;
  if (!l) return;
  const flags = l.shade || l.open ? "," + (l.shade ? "t" : "") + (l.open || "") : "";
  const url = l.kind === "to"
    ? `${location.origin}${location.pathname}#a=${l.lat.toFixed(5)},${l.lon.toFixed(5)},${l.dest.lat.toFixed(5)},${l.dest.lon.toFixed(5)},${l.mode},${i}${flags}`
    : `${location.origin}${location.pathname}#r=${l.lat.toFixed(5)},${l.lon.toFixed(5)},${l.km},${l.mode},${l.seed},${i}${flags}`;
  const done = () => toast("Tautan disalin. Siapa pun yang membukanya mendapat rute yang sama.");
  if (navigator.clipboard?.writeText) navigator.clipboard.writeText(url).then(done, () => window.prompt("Salin tautan ini:", url));
  else window.prompt("Salin tautan ini:", url);
}

const SAVE_KEY = "keliling.saved";
function readSaved() {
  try { return JSON.parse(localStorage.getItem(SAVE_KEY) || "[]"); } catch { return []; }
}
function writeSaved(list) {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(list)); return true; } catch { return false; }
}

function saveRoute(r, i) {
  const route = {
    distance_km: r.distance_km, ascent_m: r.ascent_m, descent_m: r.descent_m, max_up_grade: r.max_up_grade,
    steep_share: r.steep_share, overlap: r.overlap, profile: r.profile, streets: r.streets, mix: r.mix,
    shade_share: r.shade_share, steps: r.steps, open_km: r.open_km, fresh_share: r.fresh_share,
    coords: r.coords.map(([x, y]) => [Math.round(x * 1e5) / 1e5, Math.round(y * 1e5) / 1e5]),   // 1 m is plenty
  };
  const list = readSaved();
  list.unshift({ id: Date.now(), when: new Date().toISOString(), start: state.start.name || "titik pilihan", params: state.last, sel: i, route });
  if (!writeSaved(list.slice(0, 30))) { toast("Penyimpanan di browser ini penuh atau diblokir. Rute tidak tersimpan."); return; }
  renderSaved();
  toast("Rute tersimpan di perangkat ini.");
}

function renderSaved() {
  const list = readSaved(), ul = $("saved");
  $("savedBox").hidden = !list.length;
  ul.replaceChildren();
  for (const it of list) {
    const li = document.createElement("li");
    const open = document.createElement("button");
    open.type = "button"; open.className = "open";
    const date = new Date(it.when).toLocaleDateString("id-ID", { day: "numeric", month: "short" });
    const toName = it.params?.kind === "to" ? ` ke ${it.params.dest?.name || "titik pilihan"}` : "";
    open.textContent = `${fmt(it.route.distance_km)} km dari ${it.start}${toName}, ${date}`;
    open.addEventListener("click", () => {
      const l = it.params;
      if (l) {
        state.last = l; setShade(!!l.shade); setStart(l.lat, l.lon, it.start === "titik pilihan" ? undefined : it.start);
        setKind(l.kind === "to" ? "to" : "loop");
        if (l.kind === "to" && l.dest) setDest(l.dest.lat, l.dest.lon, l.dest.name);
      }
      show([it.route]);
    });
    const del = document.createElement("button");
    del.type = "button"; del.className = "del"; del.textContent = "Hapus";
    del.addEventListener("click", () => { writeSaved(readSaved().filter((x) => x.id !== it.id)); renderSaved(); });
    li.append(open, del);
    ul.append(li);
  }
}
renderSaved();

// installable and offline-capable, but only after the page is usable, so these extras never compete with the data
function addExtras() {
  for (const [rel, href] of [["manifest", "manifest.webmanifest"], ["apple-touch-icon", "icon-192.png"]]) {
    const l = document.createElement("link"); l.rel = rel; l.href = href; document.head.append(l);
  }
  if ("serviceWorker" in navigator && /^https:/.test(location.protocol)) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
}

/* ----------------------------------------------------------------- GPX */

function downloadGPX(r, i) {
  // the profile is smoothed to about 140 m, so the elevations are too: fine for a bike computer, not for surveying
  const pts = r.coords.map(([lo, la], k) =>
    `<trkpt lat="${la}" lon="${lo}"><ele>${r.model.altAt(r.cum[k]).toFixed(1)}</ele></trkpt>`).join("");
  const name = `Keliling ${ROMAN[i]}, ${fmt(r.distance_km)} km`;
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Keliling" xmlns="http://www.topografix.com/GPX/1/1">
<trk><name>${name}</name><trkseg>${pts}</trkseg></trk></gpx>`;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([xml], { type: "application/gpx+xml" }));
  a.download = `keliling-${Math.round(r.distance_km)}km-${ROMAN[i].toLowerCase()}.gpx`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/* --------------------------------------------------------------- toast */

let toastTimer;
function toast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 5000);
}

When.init();
