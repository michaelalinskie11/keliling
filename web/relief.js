/* The 3D view: FABDEM terrain under the same map, and a camera that flies along the route
   when "Putar rute" plays. Nothing loads until the button is pressed; the tiles are
   7 MB for the whole area but a view needs a few hundred kB of them.
   Loaded after app.js and uses its globals (map, $, GROUND). */

window.Relief = (() => {
  const EXAGGERATE = 1.5;     // Bandung's hills are real but 30 m pixels flatten them; a little more reads right
  const PITCH = 62, ZOOM = 14.2;
  let on = false, bearing = null;
  const btn = $("relief");

  function ensureSource() {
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
  }

  function set(want) {
    if (want === on || !map.getLayer("contour")) return;
    on = want;
    btn.setAttribute("aria-pressed", String(on));
    if (on) {
      ensureSource();
      map.setLayoutProperty("hillshade", "visibility", "visible");
      map.setTerrain({ source: "dem", exaggeration: EXAGGERATE });
      try { map.setSky({ "sky-color": "#dfe5dd", "horizon-color": GROUND, "fog-color": GROUND, "sky-horizon-blend": 0.6,
                         "horizon-fog-blend": 0.7, "fog-ground-blend": 0.8 }); } catch {}
      map.setMaxPitch(75);
      map.dragRotate.enable();
      map.touchZoomRotate.enableRotation();
      map.easeTo({ pitch: 55, bearing: map.getBearing() || -15, duration: 900 });
    } else {
      map.setTerrain(null);
      map.setLayoutProperty("hillshade", "visibility", "none");
      map.dragRotate.disable();
      map.touchZoomRotate.disableRotation();
      map.easeTo({ pitch: 0, bearing: 0, duration: 700 });
    }
  }
  btn.addEventListener("click", () => set(!on));

  function heading(a, b) {
    const k = Math.cos((a[1] * Math.PI) / 180);
    return (Math.atan2((b[0] - a[0]) * k, b[1] - a[1]) * 180) / Math.PI;
  }

  return {
    on: () => on,
    // a whole route in 22 s is fine from above, too fast to follow from behind the rider
    playSeconds: (km) => Math.max(30, Math.min(150, km * 2.4)),

    // first move: glide from the overview to behind the rider, then playback starts
    approach(at, ahead) {
      bearing = heading(at, ahead);
      return new Promise((done) => {
        map.easeTo({ center: at, bearing, pitch: PITCH, zoom: ZOOM, duration: 1600 });
        map.once("moveend", done);
      });
    },

    // every frame: sit behind the rider, turning gently toward the road ahead
    follow(at, ahead, dt) {
      const want = heading(at, ahead);
      if (bearing === null) bearing = want;
      const diff = ((want - bearing + 540) % 360) - 180;
      bearing += diff * Math.min(1, dt * 1.2);
      map.jumpTo({ center: at, bearing, pitch: PITCH, zoom: ZOOM });
      // jumpTo keeps the old ground height under the centre (easeTo updates it, jumpTo does not),
      // so on a climb the camera would aim at a point kilometres away. Set it from the terrain.
      const z = map.terrain?.getElevationForLngLatZoom(maplibregl.LngLat.convert(at), map.transform.tileZoom);
      if (Number.isFinite(z)) { map.transform.elevation = z; map.triggerRepaint(); }
    },
  };
})();
