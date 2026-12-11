/* The 3D view. Pressing "3D" lays the map over FABDEM terrain and, close in, draws the
   city: buildings, trees, asphalt streets with a dashed centre line where traffic goes
   both ways and arrows where it goes one way. "Putar rute" then becomes a ride: the
   camera sits behind a rider and follows the route at 30 times real speed (10x and 100x
   on the button next to it).

   Nothing here loads until the button is pressed. Terrain tiles and the city are cut
   into small files (scripts/09 and 10) and only the ones around the camera are fetched.
   The buildings are Microsoft's open footprints with heights read from the gap between
   the surface and ground elevation models, so they are the right size and in the right
   place but not their real shape or colour.
   Loaded after app.js and uses its globals (map, $, GROUND, YELLOW, INK, dotEl, dotMarker). */

window.Relief = (() => {
  const EXAGGERATE = 1.3;     // 30 m terrain pixels round the hills off; a little more reads right
  // chase cameras for the ride; pad pushes the rider down the screen so more road shows ahead
  const CAMS = [
    { name: "dekat", pitch: 76, zoom: 17.9, pad: 0.45 },
    { name: "jauh", pitch: 66, zoom: 16.6, pad: 0.32 },
    { name: "atas", pitch: 35, zoom: 15.2, pad: 0.05 },
  ];
  let camI = 0;
  const camOpts = (zoomShift = 0) => {
    const c = CAMS[camI];
    return { pitch: c.pitch, zoom: c.zoom - zoomShift,
             padding: { top: map.getContainer().clientHeight * c.pad, bottom: 0, left: 0, right: 0 } };
  };
  const SPEEDS = [10, 30, 100];
  const CITY_ZOOM = 14.3;     // closer than this the city is drawn
  const CITY_R = 1.5;         // km around the camera
  const CELL = 0.01, W = 107.53, S = -7.10, Q = 1e-5;

  let on = false, bearing = null, speedI = 1, phase = 0, lastCity = 0, back = 0;
  const btn = $("relief");
  const saved = {};           // road paint before 3D, to put back

  /* ------------------------------------------------------------ layers */

  const ROADS = {             // asphalt with a pale kerb, instead of the atlas's white lines
    "major-case": "#c9c4b6", major: "#5f6366",
    "minor-case": "#c9c4b6", minor: "#6c7073",
    "local-case": "#cfcabd", local: "#80847f",
  };
  const zw = (a, b) => ["interpolate", ["exponential", 2], ["zoom"], 14, a, 17, b];
  const WIDTHS = {            // roughly real widths at street level: arteri 14 m, jalan kecil 5 m
    "major-case": zw(4, 26), major: zw(3, 21),
    "minor-case": zw(3, 18), minor: zw(2, 14),
    "local-case": zw(1.6, 11), local: zw(1, 8),
  };

  function arrowImage() {
    const c = document.createElement("canvas");
    c.width = 40; c.height = 24;
    const x = c.getContext("2d");
    x.fillStyle = "#ffffff";
    x.beginPath(); x.moveTo(4, 9); x.lineTo(24, 9); x.lineTo(24, 3); x.lineTo(37, 12);
    x.lineTo(24, 21); x.lineTo(24, 15); x.lineTo(4, 15); x.closePath(); x.fill();
    return x.getImageData(0, 0, 40, 24);
  }

  function ensureLayers() {
    if (map.getSource("dem")) return;
    const url = new URL("data/terrain/{z}/{x}/{y}.png", location.href).href.replace(/%7B/g, "{").replace(/%7D/g, "}");
    const src = { type: "raster-dem", tiles: [url], encoding: "terrarium", tileSize: 256, minzoom: 9, maxzoom: 12,
                  bounds: [107.25, -7.40, 107.99, -6.55] };
    map.addSource("dem", src);
    map.addSource("dem-shade", { ...src });        // MapLibre wants a separate source for hillshade
    map.addLayer({ id: "hillshade", type: "hillshade", source: "dem-shade",
      paint: { "hillshade-exaggeration": 0.45, "hillshade-shadow-color": "#4d584c",
               "hillshade-highlight-color": "#ffffff", "hillshade-accent-color": "#6f7b6e",
               "hillshade-illumination-direction": 315 } }, "contour");

    const empty = { type: "FeatureCollection", features: [] };
    map.addSource("centre", { type: "geojson", data: empty });
    map.addSource("oneway", { type: "geojson", data: empty });
    map.addSource("city-b", { type: "geojson", data: empty });
    map.addSource("city-t", { type: "geojson", data: empty });
    map.addImage("oneway-arrow", arrowImage(), { pixelRatio: 2 });
    const before = "route-alt";
    map.addLayer({ id: "centre-line", type: "line", source: "centre", minzoom: 14.5,
      paint: { "line-color": "#ffffff", "line-width": ["interpolate", ["linear"], ["zoom"], 14.5, 0.6, 17, 1.6],
               "line-dasharray": [4, 4] } }, before);
    map.addLayer({ id: "oneway-arrows", type: "symbol", source: "oneway", minzoom: 14.5,
      layout: { "symbol-placement": "line", "symbol-spacing": 70, "icon-image": "oneway-arrow",
                "icon-size": ["interpolate", ["linear"], ["zoom"], 14.5, 0.45, 17, 0.9],
                "icon-allow-overlap": true, "icon-pitch-alignment": "map", "icon-rotation-alignment": "map" } }, before);
    map.addLayer({ id: "trees", type: "fill-extrusion", source: "city-t", minzoom: CITY_ZOOM,
      paint: { "fill-extrusion-color": ["get", "c"], "fill-extrusion-height": ["get", "h"],
               "fill-extrusion-base": ["get", "b"], "fill-extrusion-opacity": 0.92 } }, before);
    map.addLayer({ id: "buildings", type: "fill-extrusion", source: "city-b", minzoom: CITY_ZOOM,
      paint: { "fill-extrusion-color": ["get", "c"], "fill-extrusion-height": ["get", "h"],
               "fill-extrusion-opacity": ["interpolate", ["linear"], ["zoom"], CITY_ZOOM, 0, CITY_ZOOM + 0.6, 0.95],
               "fill-extrusion-vertical-gradient": true } }, before);

    for (const name of ["centre", "oneway"]) {
      fetchGeo(name).then((d) => map.getSource(name)?.setData(d)).catch(() => {});
    }
  }

  const CITY_LAYERS = ["hillshade", "centre-line", "oneway-arrows", "trees", "buildings"];

  function set(want) {
    if (want === on || !map.getLayer("contour")) return;
    on = want;
    btn.setAttribute("aria-pressed", String(on));
    $("speed").hidden = !on;
    document.querySelector(".credit").textContent = "© OpenStreetMap, Copernicus DEM, FABDEM"
      + (on ? ", bangunan: Microsoft (ODbL)" : "");
    if (on) {
      ensureLayers();
      for (const id of CITY_LAYERS) map.setLayoutProperty(id, "visibility", "visible");
      for (const id of Object.keys(ROADS)) {
        if (!(id in saved)) saved[id] = [map.getPaintProperty(id, "line-color"), map.getPaintProperty(id, "line-width")];
        map.setPaintProperty(id, "line-color", ROADS[id]);
        map.setPaintProperty(id, "line-width", WIDTHS[id]);
      }
      map.setTerrain({ source: "dem", exaggeration: EXAGGERATE });
      try { map.setSky({ "sky-color": "#dfe5dd", "horizon-color": GROUND, "fog-color": GROUND, "sky-horizon-blend": 0.6,
                         "horizon-fog-blend": 0.7, "fog-ground-blend": 0.8 }); } catch {}
      try { map.setLight({ anchor: "map", position: [1.4, 210, 35], intensity: 0.42, color: "#fff6e8" }); } catch {}
      map.setMaxPitch(78);
      map.setMaxZoom(18.2);         // the chase camera sits closer than the flat map allows
      map.dragRotate.enable();
      map.touchZoomRotate.enableRotation();
      map.easeTo({ pitch: 55, bearing: map.getBearing() || -15, duration: 900 });
      riderLook(true);
      updateCity(true);
    } else {
      map.setTerrain(null);
      for (const id of CITY_LAYERS) map.setLayoutProperty(id, "visibility", "none");
      for (const [id, [c, w]] of Object.entries(saved)) { map.setPaintProperty(id, "line-color", c); map.setPaintProperty(id, "line-width", w); }
      map.setMaxZoom(17);
      map.dragRotate.disable();
      map.touchZoomRotate.disableRotation();
      map.easeTo({ pitch: 0, bearing: 0, duration: 700 });
      riderLook(false);
    }
  }
  btn.addEventListener("click", () => set(!on));

  // the 3D button is easy to miss; a failure to draw terrain (old phone, no WebGL2) should say so
  map.on("error", (e) => {
    if (on && /dem|terrain|city/.test(String(e?.sourceId || e?.error?.message || ""))) {
      toast("Tampilan 3D gagal dimuat di perangkat ini.");
    }
  });

  /* -------------------------------------------------------------- city */

  const cells = new Map();     // "ix_iy" -> {b: [...features], t: [...]} or null (no file) or a Promise
  let shownKey = "";

  const pick = (list, i) => list[i % list.length];
  const HOUSE = ["#c98a64", "#b9785a", "#d4a07c", "#c4936f", "#bf8460"];   // clay-tile roofs
  const SHOP = ["#ddd6c8", "#cfc8b8", "#e4dfd4", "#d6cbb5"];              // ruko, sekolah, toko
  const TOWER = ["#9eadb8", "#8fa1ae", "#b3c0c8"];                        // kantor, hotel
  const TREE = ["#6f8f5a", "#7d9b63", "#66854f"];

  async function loadCell(key) {
    try {
      const r = await fetch(`data/city/${key}.bin.gz`);
      if (!r.ok) return null;
      const buf = await new Response(r.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
      const v = new DataView(buf);
      const [ix, iy] = key.split("_").map(Number);
      const x0 = W + ix * CELL, y0 = S + iy * CELL;
      const nb = v.getUint32(0, true), nt = v.getUint32(4, true);
      let o = 8;
      const b = [], t = [];
      for (let i = 0; i < nb; i++) {
        const n = v.getUint8(o), h = v.getUint8(o + 1);
        o += 2;
        const ring = [];
        for (let k = 0; k < n; k++, o += 4) ring.push([x0 + v.getInt16(o, true) * Q, y0 + v.getInt16(o + 2, true) * Q]);
        ring.push(ring[0]);
        const c = h >= 20 ? pick(TOWER, i) : h >= 9 ? pick(SHOP, i) : pick(HOUSE, i);
        b.push({ type: "Feature", properties: { h, c }, geometry: { type: "Polygon", coordinates: [ring] } });
      }
      for (let i = 0; i < nt; i++, o += 5) {
        const x = x0 + v.getInt16(o, true) * Q, y = y0 + v.getInt16(o + 2, true) * Q, h = v.getUint8(o + 4);
        // a canopy on an invisible trunk: an octagon about 11 m across, from 40% of the height up
        const r = 5.5 / 111320, k = 1 / Math.cos((y * Math.PI) / 180), ring = [];
        for (let a = 0; a < 8; a++) ring.push([x + Math.cos(a * Math.PI / 4) * r * k, y + Math.sin(a * Math.PI / 4) * r]);
        ring.push(ring[0]);
        t.push({ type: "Feature", properties: { h, b: Math.round(h * 0.4), c: pick(TREE, i) },
                 geometry: { type: "Polygon", coordinates: [ring] } });
      }
      return { b, t };
    } catch { return null; }
  }

  function cellsAround(lng, lat) {
    const keys = [], dLat = CITY_R / 110.6, dLng = CITY_R / (111.3 * Math.cos((lat * Math.PI) / 180));
    for (let ix = Math.floor((lng - dLng - W) / CELL); ix <= Math.floor((lng + dLng - W) / CELL); ix++) {
      for (let iy = Math.floor((lat - dLat - S) / CELL); iy <= Math.floor((lat + dLat - S) / CELL); iy++) {
        if (ix < 0 || iy < 0 || ix > 21 || iy > 30) continue;
        const cx = W + (ix + 0.5) * CELL, cy = S + (iy + 0.5) * CELL;
        if (Math.hypot((cx - lng) * 111.3 * Math.cos((lat * Math.PI) / 180), (cy - lat) * 110.6) < CITY_R + 0.8) keys.push(`${ix}_${iy}`);
      }
    }
    return keys;
  }

  async function updateCity(force) {
    if (!on || map.getZoom() < CITY_ZOOM - 0.3) return;
    const now = performance.now();
    if (!force && now - lastCity < 400) return;
    lastCity = now;
    const c = map.getCenter();
    const keys = cellsAround(c.lng, c.lat);
    const key = keys.join(",");
    if (key === shownKey) return;
    for (const k of keys) if (!cells.has(k)) cells.set(k, loadCell(k).then((d) => (cells.set(k, d), d)));
    await Promise.all(keys.map((k) => cells.get(k)));
    if (!on) return;
    const now2 = cellsAround(map.getCenter().lng, map.getCenter().lat).join(",");
    if (now2 !== key) return updateCity(true);      // moved on while loading
    shownKey = key;
    const b = [], t = [];
    for (const k of keys) { const d = cells.get(k); if (d) { b.push(...d.b); t.push(...d.t); } }
    map.getSource("city-b").setData({ type: "FeatureCollection", features: b });
    map.getSource("city-t").setData({ type: "FeatureCollection", features: t });
    // keep the memory bounded: drop cells far behind
    if (cells.size > 60) for (const k of [...cells.keys()]) if (!keys.includes(k) && cells.size > 40) cells.delete(k);
  }
  map.on("moveend", () => updateCity(false));

  /* ------------------------------------------------------------- rider */

  // seen from behind: back wheel edge-on, yellow jersey, legs that pedal
  const RIDER_SVG = `<svg viewBox="0 0 40 60" width="34" height="51" aria-hidden="true">
    <ellipse cx="20" cy="57" rx="9" ry="2.4" fill="rgba(0,0,0,.28)"/>
    <ellipse cx="20" cy="45" rx="2.6" ry="11.5" fill="${INK}"/>
    <line id="legL" x1="16.5" y1="30" x2="15.5" y2="44" stroke="${INK}" stroke-width="4.6" stroke-linecap="round"/>
    <line id="legR" x1="23.5" y1="30" x2="24.5" y2="44" stroke="${INK}" stroke-width="4.6" stroke-linecap="round"/>
    <line x1="13" y1="18" x2="9.5" y2="28" stroke="#c68e6a" stroke-width="3.2" stroke-linecap="round"/>
    <line x1="27" y1="18" x2="30.5" y2="28" stroke="#c68e6a" stroke-width="3.2" stroke-linecap="round"/>
    <line x1="8" y1="28.5" x2="32" y2="28.5" stroke="${INK}" stroke-width="2"/>
    <rect x="11.5" y="13.5" width="17" height="18" rx="6" fill="${YELLOW}" stroke="${INK}" stroke-width="1.6"/>
    <circle cx="20" cy="9" r="5.6" fill="${INK}"/>
    <path d="M15.2 8.2 Q20 4.6 24.8 8.2" stroke="${YELLOW}" stroke-width="1.4" fill="none"/>
  </svg>`;

  function riderLook(threeD) {
    dotEl.classList.toggle("rider3d", threeD);
    dotEl.innerHTML = threeD ? RIDER_SVG : "";
    dotMarker.setOffset(threeD ? [0, -22] : [0, 0]);
  }

  function pedal(dt, coasting) {
    if (!coasting) phase += dt * 2 * Math.PI * 1.4;
    const s = coasting ? 0 : Math.sin(phase);
    const l = dotEl.querySelector("#legL"), r = dotEl.querySelector("#legR");
    if (l) { l.setAttribute("y2", 44 + 4 * s); r.setAttribute("y2", 44 - 4 * s); }
  }

  /* ------------------------------------------------------------ camera */

  // The camera aims at a point at the height MapLibre keeps for the map centre. jumpTo never
  // updates it, and asking the terrain gives 0 until the tile under the rider has loaded, which
  // puts the camera inside the hill on a climb. The route's own profile already knows the
  // height (same FABDEM), so use that, raised by the same exaggeration as the terrain.
  function ground(alt) {
    if (!Number.isFinite(alt)) return;
    map.transform.elevation = alt * EXAGGERATE;
    map.triggerRepaint();
  }

  function heading(a, b) {
    const k = Math.cos((a[1] * Math.PI) / 180);
    return (Math.atan2((b[0] - a[0]) * k, b[1] - a[1]) * 180) / Math.PI;
  }

  // speed button, next to "Putar rute"
  const sp = document.createElement("button");
  sp.type = "button"; sp.id = "speed"; sp.className = "p-speed"; sp.hidden = true;
  sp.title = "Kecepatan putar ulang dibanding bersepeda sungguhan";
  const label = () => (sp.textContent = `${SPEEDS[speedI]}×`);
  label();
  sp.addEventListener("click", () => { speedI = (speedI + 1) % SPEEDS.length; label(); });
  $("play").after(sp);

  return {
    on: () => on,
    speed: () => SPEEDS[speedI],     // seconds of the real ride per second of playback
    cameraName: () => CAMS[camI].name,
    nextCamera() { camI = (camI + 1) % CAMS.length; },
    // leaving the ride: give the map its whole height back and lift the camera a little
    release() { map.easeTo({ padding: { top: 0, bottom: 0, left: 0, right: 0 }, pitch: 55, zoom: Math.min(map.getZoom(), 15.5), duration: 700 }); },

    // first move: glide from the overview down behind the rider, then playback starts
    approach(at, ahead, alt) {
      bearing = heading(at, ahead);
      ground(alt);
      return new Promise((done) => {
        map.easeTo({ center: at, bearing, ...camOpts(), duration: 1800, freezeElevation: true });
        // the city fills in while riding; waiting for it would hold the start on a slow connection
        map.once("moveend", () => { updateCity(true); done(); });
      });
    },

    // every frame: sit behind the rider, turning gently toward the road ahead. Fast descents
    // pull the camera back a little, the way a game shows speed.
    follow(at, ahead, dt, grade, alt, v = 26) {
      const want = heading(at, ahead);
      if (bearing === null) bearing = want;
      const diff = ((want - bearing + 540) % 360) - 180;
      bearing += diff * Math.min(1, dt * 1.5);
      const pull = Math.max(0, Math.min(0.45, (v - 26) / 45));
      back += (pull - back) * Math.min(1, dt * 1.2);
      map.jumpTo({ center: at, bearing, ...camOpts(back) });
      ground(alt);
      pedal(dt, grade < -3);
      updateCity(false);
    },
  };
})();
