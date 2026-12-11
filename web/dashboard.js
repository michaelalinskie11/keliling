/* Keliling — network analytics dashboard.
   Loads the same graph.bin.gz the routing engine uses, computes grade/road
   statistics client-side, and draws a climb-density heatmap on MapLibre plus
   canvas histograms. Plain JS + Canvas, no build step, no new deps. */

const GROUND = "#e3e8e1", INK = "#2a2b2d", YELLOW = "#ffd500", RED = "#d62828", MUTED = "#6b7268";
const BBOX = { w: 107.53, s: -7.10, e: 107.75, n: -6.79 };
const CLASS_NAMES = ["jalan utama", "jalan menengah", "jalan kecil", "jalur setapak"];
const CLASS_COLORS = ["#7d887c", "#aab3a9", "#c2cac1", "#8b968a"];
const SURF_NAMES = ["aspal", "belum diketahui", "batu", "tanah"];
const SURF_COLORS = ["#2a2b2d", "#6b7268", "#f28c28", "#8b968a"];

const gradeColor = (g) => g >= 12 ? "#5e1010" : g >= 9 ? RED : g >= 6 ? "#f28c28"
  : g >= 3 ? YELLOW : "#c3cbc2";

async function loadGraph() {
  // same cached copy the route planner uses, so a visitor never downloads it twice
  if (typeof Store !== "undefined") {
    const { buffer, names } = await Store.graph("data/graph/");
    return Engine.parse(buffer, names);
  }
  const res = await fetch("data/graph/graph.bin.gz");
  if (!res.ok) throw new Error("graph gagal dimuat");
  const buf = await new Response(res.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
  const names = await (await fetch("data/graph/names.json")).json();
  return Engine.parse(buf, names);
}

// a two-way street is two directed edges; count each street once (the lower id)
const once = (G, e) => G.rev[e] < 0 || e < G.rev[e];
const km = (v) => Math.round(v).toLocaleString("id-ID") + " km";

function netStats(G) {
  let oneway = 0, total = 0, steep = 0, shaded = 0;
  for (let e = 0; e < G.m; e++) {
    if (G.rev[e] < 0) oneway++;
    if (!once(G, e)) continue;
    total += G.length[e];
    if (Math.abs(G.grade[e]) > 8) steep += G.length[e];
    if (G.shade && G.shade[e] >= 60) shaded += G.length[e];
  }
  return [
    ["Simpul", G.n.toLocaleString("id-ID")],
    ["Ruas berarah", G.m.toLocaleString("id-ID")],
    ["Ruas satu arah", (oneway / G.m * 100).toFixed(1).replace(".", ",") + "%"],
    ["Panjang jalan", km(total / 1000)],
    ["Lebih curam dari 8%", km(steep / 1000)],
    ["Teduh lebih dari 60%", km(shaded / 1000)],
  ];
}

function gradeHistogram(G) {
  const bins = [0, 0, 0, 0, 0]; // <3, 3-6, 6-9, 9-12, >12
  for (let e = 0; e < G.m; e++) {
    if (!once(G, e)) continue;
    const g = Math.abs(G.grade[e]);
    const i = g >= 12 ? 4 : g >= 9 ? 3 : g >= 6 ? 2 : g >= 3 ? 1 : 0;
    bins[i] += G.length[e] / 1000;
  }
  return bins;
}

function classComposition(G) {
  const c = [0, 0, 0, 0];
  for (let e = 0; e < G.m; e++) if (once(G, e)) c[G.cls[e]] += G.length[e] / 1000;
  return c;
}

function surfComposition(G) {
  const s = [0, 0, 0, 0];
  for (let e = 0; e < G.m; e++) if (once(G, e)) s[G.surf[e]] += G.length[e] / 1000;
  return s;
}

function drawHistogram(canvas, bins, colors) {
  const ctx = canvas.getContext("2d");
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  canvas.width = w * dpr; canvas.height = h * dpr;
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);
  const max = Math.max(...bins);
  const barW = w / bins.length - 6;
  bins.forEach((v, i) => {
    const bh = (v / max) * (h - 20);
    const x = i * (w / bins.length) + 2;
    ctx.fillStyle = colors[i];
    ctx.fillRect(x, h - bh - 14, barW, bh);
    ctx.fillStyle = MUTED;
    ctx.font = "10px Archivo, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(km(v), x + barW / 2, h - 2);
  });
}

function barsDiv(div, comps, names, colors) {
  const max = Math.max(...comps);
  div.innerHTML = "";
  comps.forEach((v, i) => {
    const row = document.createElement("div");
    row.className = "bar-row";
    row.innerHTML = `<span class="label">${names[i]}</span>`
      + `<span class="bar" style="width:${(v / max * 130)}px;background:${colors[i]}"></span>`
      + `<span class="val">${km(v)}</span>`;
    div.appendChild(row);
  });
}

/* --- climb heatmap: sample edges into a GeoJSON line layer, colored by grade --- */
function climbHeatFeatures(G) {
  // every street once. Streets under 3% are the bulk (about 70%) and only draw
  // the city underneath the hills, so they go into a single MultiLineString,
  // which is far cheaper for MapLibre than a hundred thousand features. Climbs
  // stay separate so the cursor can read each one. Grade is signed per
  // direction; keep its size only.
  const feats = [], flat = [];
  for (let e = 0; e < G.m; e++) {
    if (!once(G, e)) continue;
    const g = Math.abs(G.grade[e]);
    const coords = [];
    for (let p = G.geomOff[e]; p < G.geomOff[e + 1]; p++)
      coords.push([G.geom[2 * p] / 1e6, G.geom[2 * p + 1] / 1e6]);
    if (g < 3) { flat.push(coords); continue; }
    feats.push({ type: "Feature", geometry: { type: "LineString", coordinates: coords },
      properties: { grade: Math.round(g * 10) / 10, len: Math.round(G.length[e]) } });
  }
  feats.unshift({ type: "Feature", geometry: { type: "MultiLineString", coordinates: flat },
    properties: { grade: 0, len: 0, flat: true } });
  return { type: "FeatureCollection", features: feats };
}

/* --- shade: streets where trees or buildings stand beside the road, two bands --- */
const SHADE_BANDS = [{ min: 0.6, color: "#2f4a2a", name: "teduh (lebih dari 60%)" },
                     { min: 0.3, color: "#7d9a72", name: "sebagian (30 sampai 60%)" }];
function shadeFeatures(G) {
  const lines = SHADE_BANDS.map(() => []);
  if (!G.shade) return { type: "FeatureCollection", features: [] };
  for (let e = 0; e < G.m; e++) {
    if (!once(G, e)) continue;
    const s = G.shade[e] / 100, b = SHADE_BANDS.findIndex((x) => s >= x.min);
    if (b < 0) continue;
    const coords = [];
    for (let p = G.geomOff[e]; p < G.geomOff[e + 1]; p++)
      coords.push([G.geom[2 * p] / 1e6, G.geom[2 * p + 1] / 1e6]);
    lines[b].push(coords);
  }
  return { type: "FeatureCollection", features: lines.map((c, i) => ({
    type: "Feature", geometry: { type: "MultiLineString", coordinates: c }, properties: { band: i } })) };
}

const GRADE_COLOR = ["interpolate", ["linear"], ["get", "grade"],
  0, "#c3cbc2", 3, YELLOW, 6, "#f28c28", 9, RED, 12, "#5e1010"];

function initMap(heatFC, shadeFC) {
  const map = new maplibregl.Map({
    container: "map",
    style: {
      version: 8,
      sources: {
        heat: { type: "geojson", data: heatFC },
        shade: { type: "geojson", data: shadeFC },
        osm: { type: "raster", tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
               tileSize: 256, maxzoom: 19, attribution: "© OpenStreetMap contributors" },
      },
      layers: [
        { id: "paper", type: "background", paint: { "background-color": GROUND } },
        { id: "osm", type: "raster", source: "osm", layout: { visibility: "none" } },
        { id: "heat", type: "line", source: "heat",
          paint: { "line-color": GRADE_COLOR,
            "line-width": ["interpolate", ["linear"], ["zoom"], 10, 0.4, 15, 2.4],
            "line-opacity": 0.85 } },
        { id: "shade", type: "line", source: "shade", layout: { visibility: "none" },
          paint: { "line-color": ["match", ["get", "band"], 0, SHADE_BANDS[0].color, SHADE_BANDS[1].color],
            "line-width": ["interpolate", ["linear"], ["zoom"], 10, 0.6, 15, 3] } },
      ],
    },
    center: [107.62, -6.92], zoom: 11.5, minZoom: 10, maxZoom: 16,
    maxBounds: [[BBOX.w - 0.05, BBOX.s - 0.05], [BBOX.e + 0.05, BBOX.n + 0.05]],
    attributionControl: false,
  });
  map.addControl(new maplibregl.ScaleControl({ unit: "metric" }), "bottom-left");
  const popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false });
  map.on("mousemove", "heat", (e) => {
    map.getCanvas().style.cursor = "pointer";
    const f = e.features.find((x) => !x.properties.flat);
    if (!f) { popup.remove(); return; }
    popup.setLngLat(e.lngLat).setHTML(
      `<b>${f.properties.grade}%</b> · ${f.properties.len} m`).addTo(map);
  });
  map.on("mouseleave", "heat", () => { map.getCanvas().style.cursor = ""; popup.remove(); });

  // switch between the two views: in the shade view every street is drawn plain grey underneath
  document.querySelectorAll("[data-view]").forEach((btn) => btn.addEventListener("click", () => {
    const shade = btn.dataset.view === "shade";
    document.querySelectorAll("[data-view]").forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
    document.querySelectorAll("[data-for]").forEach((el) => { el.hidden = el.dataset.for !== btn.dataset.view; });
    const apply = () => {
      map.setPaintProperty("heat", "line-color", shade ? "#c3cbc2" : GRADE_COLOR);
      map.setLayoutProperty("shade", "visibility", shade ? "visible" : "none");
    };
    if (map.isStyleLoaded()) apply(); else map.once("load", apply);
  }));
  return map;
}

// browser: auto-run; node: export analytics for testing (no DOM/fetch here)
const isBrowser = typeof document !== "undefined";
if (isBrowser) {
  (async function main() {
    try {
      const G = await loadGraph();
      document.getElementById("loading").hidden = true;
      document.getElementById("app").hidden = false;

      // stats
      const ns = document.getElementById("netStats");
      for (const [k, v] of netStats(G)) {
        const d = document.createElement("div");
        d.className = "stat";
        d.innerHTML = `<span>${k}</span><b>${v}</b>`;
        ns.appendChild(d);
      }

      // grade histogram
      drawHistogram(document.getElementById("gradeHist"), gradeHistogram(G),
        ["#c3cbc2", YELLOW, "#f28c28", RED, "#5e1010"]);

      // composition bars
      barsDiv(document.getElementById("classBars"), classComposition(G), CLASS_NAMES, CLASS_COLORS);
      barsDiv(document.getElementById("surfBars"), surfComposition(G), SURF_NAMES, SURF_COLORS);

      // map heatmap
      initMap(climbHeatFeatures(G), shadeFeatures(G));
    } catch (err) {
      document.getElementById("loading").hidden = false;
      document.getElementById("loading").textContent = "Gagal: " + err.message;
    }
  })();
} else if (typeof module !== "undefined") {
  module.exports = { netStats, gradeHistogram, classComposition, surfComposition,
    climbHeatFeatures, shadeFeatures, gradeColor, CLASS_NAMES, SURF_NAMES };
}
