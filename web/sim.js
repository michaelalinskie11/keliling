/* Ride mode. "Putar rute" in 3D takes the whole screen and turns into something closer to a
   cycling game: a speed readout, the grade under the wheels, distance and climb ahead, the
   route's profile along the bottom with the rider on it, a countdown at the start and a
   result card at the finish. Space pauses, 1 2 3 change the speed, C the camera, Esc leaves.

   The numbers come from the same generic rider model as the route card (bike.js), so the
   speed on screen is what an average rider would do on that grade, not a measurement.
   Loaded after app.js and relief.js and uses their globals (map, $, fmt, gradeColor,
   profileGeom, pos, startPlay, stopPlay, playing, Relief, Bike). */

window.Sim = (() => {
  let active = false, route = null, lastKey = "";
  const chart = document.querySelector(".chart");

  const hud = document.createElement("div");
  hud.className = "hud";
  hud.hidden = true;
  hud.innerHTML = `
    <div class="hud-speed">
      <p class="hud-big"><b id="hudV">0</b><span>km/jam</span></p>
      <p class="hud-grade" id="hudG"><i></i><b></b></p>
    </div>
    <div class="hud-trip">
      <p><span>Jarak</span><b id="hudD">0</b><small id="hudTot"></small></p>
      <p><span>Ketinggian</span><b id="hudA">0</b><small>m</small></p>
      <p><span>Waktu</span><b id="hudT">0:00</b></p>
      <div class="hud-bar"><i id="hudBar"></i></div>
    </div>
    <p class="hud-climb" id="hudClimb" hidden></p>
    <div class="hud-foot">
      <div class="hud-keys">
        <button type="button" id="hudPlay">Jeda</button>
        <button type="button" id="hudRate" title="Kecepatan putar dibanding bersepeda sungguhan (1, 2, 3)">30×</button>
        <button type="button" id="hudCam" title="Ganti sudut kamera (C)">Kamera: dekat</button>
        <button type="button" id="hudExit" title="Keluar (Esc)">Keluar</button>
      </div>
      <div class="hud-strip" id="hudStrip"><canvas id="hudCv"></canvas><i class="hud-done" id="hudDone"></i><i class="hud-me" id="hudMe"></i></div>
    </div>
    <p class="hud-count" id="hudCount" hidden></p>
    <section class="hud-end" id="hudEnd" hidden aria-live="polite">
      <h2>Sampai di garis finis</h2>
      <dl id="hudStats"></dl>
      <p class="hud-note">Waktu dan kecepatan dihitung untuk pesepeda rata-rata, bukan data Anda.</p>
      <div class="hud-end-btns"><button type="button" id="hudAgain">Ulangi</button><button type="button" id="hudLeave">Kembali ke peta</button></div>
    </section>`;
  chart.appendChild(hud);

  const el = (id) => document.getElementById(id);
  const clock = (s) => {
    s = Math.round(s);
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
    return (h ? `${h}:${String(m).padStart(2, "0")}` : `${m}`) + `:${String(x).padStart(2, "0")}`;
  };
  const metres = (km) => (km < 1 ? `${Math.max(50, Math.round((km * 1000) / 50) * 50)} m` : `${fmt(km)} km`);

  /* ------------------------------------------------------ profile strip */

  function drawStrip() {
    const cv = el("hudCv"), box = el("hudStrip").getBoundingClientRect();
    if (!route || !box.width) return;
    const dpr = Math.min(2, devicePixelRatio || 1);
    cv.width = Math.round(box.width * dpr); cv.height = Math.round(box.height * dpr);
    const x = cv.getContext("2d"), W = cv.width, H = cv.height;
    const km = route.profile.km, z = route.profile.m, M = route.model, total = km[km.length - 1];
    let lo = Infinity, hi = -Infinity;
    for (const v of z) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    const span = Math.max(40, hi - lo);
    const X = (d) => (d / total) * W, Y = (v) => H - 3 * dpr - ((v - lo) / span) * (H - 10 * dpr);
    x.clearRect(0, 0, W, H);
    // one sliver per pixel column, coloured like the profile on the route card
    const step = total / W;
    for (let i = 0; i < W; i++) {
      const d = i * step;
      x.fillStyle = gradeColor(M.gradeAt(d));
      const y = Y(M.altAt(d));
      x.fillRect(i, y, 1, H - y);
    }
    x.strokeStyle = "#2a2b2d"; x.lineWidth = 1.5 * dpr;
    x.beginPath();
    for (let i = 0; i < km.length; i++) (i ? x.lineTo : x.moveTo).call(x, X(km[i]), Y(z[i]));
    x.stroke();
  }

  /* ------------------------------------------------------------- ticks */

  function climbNote(d) {
    for (const c of route.climbs) {
      const cat = c.cat === "HC" ? "HC" : `Kat. ${c.cat}`;
      const about = `<small>${fmt(c.lengthKm)} km, rata-rata ${fmt(c.avg, 0)}%</small>`;
      if (d >= c.from && d < c.to) return `Tanjakan ${cat}, sisa ${metres(c.to - d)}${about}`;
      if (c.from > d && c.from - d < 1.5) return `Tanjakan ${cat} dalam ${metres(c.from - d)}${about}`;
    }
    return "";
  }

  function tick(d, t) {
    if (!active) return;
    const M = route.model, total = route.cum[route.cum.length - 1];
    const g = M.gradeAt(d), v = M.speed(g);
    el("hudV").textContent = Math.round(v);
    const gb = el("hudG");
    gb.querySelector("b").textContent = `${g >= 0 ? "+" : "−"}${fmt(Math.abs(g))}%`;
    gb.querySelector("i").style.background = g <= -3 ? "#7fb2d9" : gradeColor(g);
    gb.dataset.dir = g >= 3 ? "up" : g <= -3 ? "down" : "flat";
    el("hudD").textContent = fmt(d);
    el("hudA").textContent = Math.round(M.altAt(d));
    el("hudT").textContent = clock(t);
    const f = `${((d / total) * 100).toFixed(2)}%`;
    el("hudBar").style.width = f; el("hudDone").style.width = f; el("hudMe").style.left = f;
    const note = climbNote(d);
    if (note !== lastKey) {
      lastKey = note;
      el("hudClimb").hidden = !note;
      el("hudClimb").innerHTML = note;
    }
  }

  /* ------------------------------------------------------- enter, leave */

  function enter(r) {
    if (active) return false;
    active = true; route = r; lastKey = "";
    document.body.classList.add("simming");
    hud.hidden = false;
    el("hudEnd").hidden = true;
    el("hudTot").textContent = `/ ${fmt(r.distance_km)} km`;
    el("hudRate").textContent = $("speed").textContent;
    el("hudCam").textContent = `Kamera: ${Relief.cameraName()}`;
    requestAnimationFrame(() => { map.resize(); drawStrip(); });
    return true;
  }

  function leave() {
    if (!active) return;
    stopPlay();
    active = false;
    document.body.classList.remove("simming");
    hud.hidden = true;
    el("hudCount").hidden = true;
    requestAnimationFrame(() => { map.resize(); Relief.release(); });
  }

  // 3, 2, 1 while the camera glides down behind the rider
  function countdown() {
    const c = el("hudCount");
    const steps = ["3", "2", "1", "Kayuh!"];
    c.hidden = false;
    return new Promise((done) => {
      let i = 0;
      const next = () => {
        if (!active) { c.hidden = true; return done(); }
        if (i === steps.length) { c.hidden = true; return; }
        c.textContent = steps[i];
        c.classList.remove("pop"); void c.offsetWidth; c.classList.add("pop");
        if (i === steps.length - 1) done();       // the ride starts on "Kayuh!"
        i++;
        setTimeout(next, i === steps.length ? 700 : 650);
      };
      next();
    });
  }

  function finish() {
    if (!active) return;
    const r = route, M = r.model;
    const hours = M.total / 3600;
    const top = r.climbs.slice().sort((a, b) => b.gain - a.gain)[0];
    const stats = [
      ["Jarak", `${fmt(r.distance_km)} km`],
      ["Waktu tempuh", Bike.fmtDur(M.total)],
      ["Rata-rata", `${fmt(r.distance_km / hours)} km/jam`],
      ["Total naik", `${r.ascent_m} m`],
      ["Paling terjal", `${fmt(r.max_up_grade, 0)}%`],
      ["Tanjakan terberat", top ? `${top.cat === "HC" ? "HC" : `Kat. ${top.cat}`}, naik ${Math.round(top.gain)} m` : "tidak ada"],
    ];
    el("hudStats").innerHTML = stats.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("");
    el("hudEnd").hidden = false;
    el("hudPlay").textContent = "Ulangi";
    el("hudAgain").focus();
  }

  /* ---------------------------------------------------------- controls */

  const toggle = () => (playing ? stopPlay() : (el("hudEnd").hidden = true, startPlay()));
  const rate = () => { $("speed").click(); el("hudRate").textContent = $("speed").textContent; };
  const cam = () => { Relief.nextCamera(); el("hudCam").textContent = `Kamera: ${Relief.cameraName()}`; };
  el("hudPlay").addEventListener("click", toggle);
  el("hudRate").addEventListener("click", rate);
  el("hudCam").addEventListener("click", cam);
  el("hudExit").addEventListener("click", leave);
  el("hudLeave").addEventListener("click", leave);
  el("hudAgain").addEventListener("click", () => { el("hudEnd").hidden = true; pos.d = 0; startPlay(); });

  addEventListener("keydown", (e) => {
    if (!active || e.target.closest?.("input, textarea, select")) return;
    if (e.key === "Escape") leave();
    else if (e.key === " ") { e.preventDefault(); toggle(); }
    else if (e.key === "c" || e.key === "C") cam();
    else if (["1", "2", "3"].includes(e.key)) {
      while ($("speed").textContent !== `${[10, 30, 100][e.key - 1]}×`) $("speed").click();
      el("hudRate").textContent = $("speed").textContent;
    }
  });
  addEventListener("resize", () => active && drawStrip());

  return {
    active: () => active,
    enter, leave, tick, countdown, finish,
    paused(p) { if (active) el("hudPlay").textContent = p ? "Lanjut" : "Jeda"; },
  };
})();
