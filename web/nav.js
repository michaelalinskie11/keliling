/* Keliling — riding a route: the list of directions, and navigation on the road.

   Loaded after app.js and uses its globals (map, state, $, fmt, toast, INK, YELLOW, Bike).
   Position comes from the phone's GPS, or from a simulated rider (?sim in the address,
   or the button offered when GPS is unavailable) so it can be tried at a desk.
*/
const Nav = (() => {
  const ARROW = {                       // rotation of the arrow glyph per turn
    depart: 0, straight: 0, slightLeft: -40, slightRight: 40, left: -90, right: 90,
    sharpLeft: -135, sharpRight: 135, uturn: 180, arrive: 0,
  };
  const OFF_M = 45;                     // further than this from the line counts as off the route
  const SAY_FAR = 200, SAY_NEAR = 40;   // metres before a turn at which it is announced

  const k = (lat) => Math.cos((lat * Math.PI) / 180);
  const metres = (a, b) => Math.hypot((a[0] - b[0]) * k(a[1]) * 111320, (a[1] - b[1]) * 110540);
  const fmtDist = (m) => (m >= 1000 ? `${fmt(m / 1000)} km` : `${Math.max(10, Math.round(m / 10) * 10)} m`);
  const fmtLeft = (sec) => {
    const m = Math.max(1, Math.round(sec / 60));
    return m < 60 ? `${m} menit` : `${Math.floor(m / 60)} jam ${m % 60} menit`;
  };
  const turnLine = (s) => (s.turn === "arrive" ? s.text : s.name ? `${s.text} ke ${s.name}` : s.text);

  function icon(turn) {
    if (turn === "arrive")
      return `<svg viewBox="-12 -12 24 24" aria-hidden="true"><circle r="7" fill="none" stroke="currentColor" stroke-width="3"/><circle r="2.5" fill="currentColor"/></svg>`;
    if (turn === "uturn")
      return `<svg viewBox="-12 -12 24 24" aria-hidden="true"><path d="M4 9 V-2 A4.5 4.5 0 0 0 -5 -2 V5" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><path d="M-9 2 L-5 8 L-1 2 Z" fill="currentColor"/></svg>`;
    return `<svg viewBox="-12 -12 24 24" aria-hidden="true"><g transform="rotate(${ARROW[turn] || 0})"><path d="M0 10 V-4" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><path d="M-6 -2 L0 -10 L6 -2 Z" fill="currentColor"/></g></svg>`;
  }

  /* ------------------------------------------------ the list in the panel */

  function renderSteps(r, onPick) {
    const ol = $("steps");
    ol.replaceChildren();
    const turns = r.steps ? r.steps.length - 2 : 0;
    $("stepsCount").textContent = r.steps ? `${turns} belokan, ${fmt(turns / r.distance_km)} per km` : "";
    $("navGo").hidden = !r.steps;
    if (!r.steps) return;
    for (const s of r.steps) {
      const li = document.createElement("li");
      li.innerHTML = `<span class="ico">${icon(s.turn)}</span><span class="what"></span><span class="km">${fmt(s.km, 1)}</span>`;
      li.querySelector(".what").textContent = turnLine(s);
      li.addEventListener("click", () => onPick(s));
      ol.append(li);
    }
  }

  /* ------------------------------------------------------- on the road */

  let nav = null;                       // { r, cum (km), steps, prog (km), ... } while riding

  // nearest point of the route to `ll`, searching km [lo, hi] only (a loop can pass
  // the same street twice; the window keeps progress from jumping to the other pass)
  function project(r, ll, lo = 0, hi = Infinity) {
    const c = r.coords, cum = r.cum, kx = k(ll[1]) * 111320, ky = 110540;
    let best = { dist: Infinity, km: 0 };
    for (let i = 1; i < c.length; i++) {
      if (cum[i] < lo || cum[i - 1] > hi) continue;
      const ax = (c[i - 1][0] - ll[0]) * kx, ay = (c[i - 1][1] - ll[1]) * ky;
      const bx = (c[i][0] - ll[0]) * kx, by = (c[i][1] - ll[1]) * ky;
      const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
      const t = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
      const dist = Math.hypot(ax + t * dx, ay + t * dy);
      if (dist < best.dist) best = { dist, km: cum[i - 1] + t * (cum[i] - cum[i - 1]), i };
    }
    return best;
  }

  function bearingAt(r, i) {
    const a = r.coords[Math.max(0, i - 1)], b = r.coords[Math.min(r.coords.length - 1, i)];
    return (Math.atan2((b[0] - a[0]) * k(a[1]), b[1] - a[1]) * 180) / Math.PI;
  }

  function say(text) {
    if (!nav?.voice || !("speechSynthesis" in window)) return;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "id-ID";
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  }
  // phones only allow vibration after the rider has touched the page, which starting navigation is
  const buzz = (p) => { if (navigator.userActivation?.hasBeenActive !== false) try { navigator.vibrate?.(p); } catch {} };

  async function keepAwake() {
    try { nav.lock = await navigator.wakeLock?.request("screen"); } catch { /* not supported or refused */ }
  }
  document.addEventListener("visibilitychange", () => { if (nav && document.visibilityState === "visible") keepAwake(); });

  const me = document.createElement("div");
  me.className = "me";
  const meMarker = new maplibregl.Marker({ element: me, rotationAlignment: "map" });

  function update(ll, accuracy, heading) {
    const r = nav.r;
    // follow the route from where we were; if that fails, look everywhere (rejoined elsewhere)
    let p = project(r, ll, nav.prog - 0.15, nav.prog + 0.8);
    if (p.dist > OFF_M) { const any = project(r, ll); if (any.dist < OFF_M) p = any; }
    const off = p.dist > Math.max(OFF_M, accuracy || 0);
    nav.offCount = off ? nav.offCount + 1 : 0;
    if (!off) nav.prog = p.km;

    meMarker.setLngLat(ll).addTo(map);
    const course = heading ?? bearingAt(r, p.i ?? 1);
    meMarker.setRotation(course);
    if (nav.follow) map.easeTo({ center: ll, bearing: course, zoom: Math.max(map.getZoom(), 16), pitch: 0, duration: 900 });

    const next = nav.steps.find((s) => s.km > nav.prog + 0.005) || nav.steps[nav.steps.length - 1];
    const after = nav.steps[nav.steps.indexOf(next) + 1];
    const toNext = Math.max(0, (next.km - nav.prog) * 1000);

    $("navIcon").innerHTML = icon(next.turn);
    $("navDist").textContent = fmtDist(toNext);
    $("navText").textContent = turnLine(next);
    $("navThen").textContent = after && after.km - next.km < 0.15 ? `lalu ${after.text.toLowerCase()}${after.name ? " ke " + after.name : ""}` : "";
    $("navThen").hidden = !$("navThen").textContent;
    const left = Math.max(0, r.distance_km - nav.prog);
    $("navProg").textContent = `${fmt(nav.prog)} dari ${fmt(r.distance_km)} km · sisa sekitar ${fmtLeft(r.model.total - r.model.timeAt(nav.prog))}`;

    // off the route: say it once after two fixes in a row, not on one jumpy reading
    const offNow = nav.offCount >= 2;
    $("navOff").hidden = !offNow;
    if (offNow) {
      $("navOff").textContent = `Keluar rute, ${fmtDist(p.dist)} dari garis kuning. Kembali ke rute untuk melanjutkan.`;
      if (!nav.offSaid) { nav.offSaid = true; buzz([200, 100, 200]); say("Keluar dari rute"); }
    } else if (nav.offSaid) { nav.offSaid = false; say("Kembali di rute"); }

    // announce each step twice: early, and just before it
    if (next !== nav.said?.step) nav.said = { step: next, far: toNext < SAY_FAR, near: false };
    if (!offNow && !nav.said.far && toNext <= SAY_FAR) { nav.said.far = true; say(`${fmtDist(toNext)} lagi, ${turnLine(next).toLowerCase()}`); }
    if (!offNow && !nav.said.near && toNext <= SAY_NEAR) { nav.said.near = true; buzz(150); say(turnLine(next)); }

    if (left < 0.05 && nav.prog > r.distance_km * 0.9) finish(true);
  }

  /* simulated rider: moves along the route at a steady pace, sped up, wobbling a few metres.
     Once, a third of the way in, it misses a turn: it rides straight on for 150 m, turns
     round and comes back, which is the mistake the off-route warning is there for. */
  function simulate(r, onFix) {
    const SPEED = 25 / 3.6 * 6;          // 25 km/h, six times faster than real
    let km = 0, last = performance.now();
    const miss = r.steps.find((s) => s.km > r.distance_km / 3 && /^(left|right|sharp)/.test(s.turn));
    const missI = miss ? project(r, miss.ll).i : 0;
    const head = miss ? (bearingAt(r, missI - 1) * Math.PI) / 180 : 0;
    let extra = 0;                       // metres ridden on the wrong street
    const timer = setInterval(() => {
      const now = performance.now(), step = (SPEED * (now - last)) / 1000;
      last = now;
      let ll;
      if (miss && km >= miss.km && extra < 300) {          // out 150 m past the turn, then back
        extra += step;
        const out = extra < 150 ? extra : 300 - extra;
        ll = [miss.ll[0] + (Math.sin(head) * out) / (k(miss.ll[1]) * 111320), miss.ll[1] + (Math.cos(head) * out) / 110540];
      } else {
        km = Math.min(r.distance_km, km + step / 1000);
        ll = lonLatAtKm(r, km);
      }
      const wobble = () => (Math.random() - 0.5) * 0.00008;
      onFix([ll[0] + wobble(), ll[1] + wobble()], 8, null);
      if (km >= r.distance_km) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }

  function start(r, sim) {
    if (nav) finish(false);
    stopPlay();
    nav = { r, steps: r.steps, prog: 0, offCount: 0, follow: true, voice: $("navVoice").getAttribute("aria-pressed") === "true", sim };
    document.body.classList.add("navigating");
    $("navPanel").hidden = false;
    $("navFollow").hidden = true;
    $("navSim").hidden = !sim;
    requestAnimationFrame(() => map.resize());
    keepAwake();
    const onFix = (ll, acc, heading) => nav && update(ll, acc, heading);
    if (sim || !("geolocation" in navigator)) {
      nav.stop = simulate(r, onFix);
      if (!sim) { $("navSim").hidden = false; toast("Browser ini tidak memberi lokasi. Yang berjalan adalah simulasi."); }
    } else {
      $("navText").textContent = "Menunggu sinyal GPS…";
      const id = navigator.geolocation.watchPosition(
        (p) => onFix([p.coords.longitude, p.coords.latitude], p.coords.accuracy,
          p.coords.speed > 1.5 && Number.isFinite(p.coords.heading) ? p.coords.heading : null),
        (err) => {
          if (!nav || nav.sim) return;
          $("navText").textContent = err.code === 1 ? "Izin lokasi ditolak." : "Lokasi belum didapat.";
          $("navTry").hidden = false;
        },
        { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 });
      nav.stop = () => navigator.geolocation.clearWatch(id);
    }
    say(`Berangkat. ${turnLine(r.steps[1] || r.steps[0])}`);
  }

  function finish(arrived) {
    if (!nav) return;
    nav.stop?.();
    nav.lock?.release?.().catch(() => {});
    if (arrived) { say("Sampai. Terima kasih sudah mengayuh."); toast(`Sampai, ${fmt(nav.r.distance_km)} km.`); }
    nav = null;
    meMarker.remove();
    document.body.classList.remove("navigating");
    $("navPanel").hidden = true;
    $("navTry").hidden = true;
    requestAnimationFrame(() => { map.resize(); map.easeTo({ bearing: 0, duration: 600 }); });
  }

  $("navStop").addEventListener("click", () => finish(false));
  $("navVoice").addEventListener("click", (e) => {
    const on = e.currentTarget.getAttribute("aria-pressed") !== "true";
    e.currentTarget.setAttribute("aria-pressed", String(on));
    e.currentTarget.textContent = on ? "Suara nyala" : "Suara mati";
    if (nav) nav.voice = on;
    if (on) say("Suara nyala");
  });
  $("navFollow").addEventListener("click", () => { if (!nav) return; nav.follow = true; $("navFollow").hidden = true; });
  $("navTry").addEventListener("click", () => { const r = nav?.r; if (r) start(r, true); });
  // panning the map by hand stops following until asked again
  map.on("dragstart", () => { if (nav?.follow) { nav.follow = false; $("navFollow").hidden = false; } });

  const simParam = new URLSearchParams(location.search).has("sim");
  return { renderSteps, start: (r) => start(r, simParam), finish, active: () => !!nav };
})();
