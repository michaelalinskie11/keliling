/* Keliling — the rider, the speed model and the climb finder.

   The bike is drawn by hand in SVG units: wheel radius 19, wheelbase about 57,
   which is a 700c road bike at 1 unit = 1.8 cm. Frame angles are 73 degrees
   seat and head, as on a normal race frame. The rider is two-bone IK: hip and
   bottom bracket are fixed, the pedal goes round, the knee follows. */

const Bike = (() => {
  const NS = "http://www.w3.org/2000/svg";
  const INK = "#2a2b2d", RED = "#d62828", PAPER = "#ffffff";

  const REAR = [24, 42], FRONT = [81, 42], BB = [48, 44], WR = 19;
  const HIP = [36.5, 5.5], HAND = [79.5, 12.5];
  const CRANK = 9.6, THIGH = 25, SHIN = 25, UARM = 17, FARM = 17, TORSO = 28;
  const GROUND = [52.5, 61];                       // midpoint between the two tyre contacts

  function node(tag, attrs, parent) {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  const line = { fill: "none", "stroke-linecap": "round", "stroke-linejoin": "round" };

  // two-bone joint: knee or elbow between a and b
  function joint(a, b, l1, l2, side) {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const d = Math.min(Math.hypot(dx, dy), l1 + l2 - 0.01);
    const alpha = Math.acos((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d));
    const ang = Math.atan2(dy, dx) + side * alpha;
    return [a[0] + l1 * Math.cos(ang), a[1] + l1 * Math.sin(ang)];
  }

  function makeWheel(parent) {
    const w = node("g", {}, parent);
    node("circle", { r: WR - 1.2, ...line, stroke: INK, "stroke-width": 2.4 }, w);
    node("circle", { r: WR - 3.6, ...line, stroke: INK, "stroke-width": 0.7 }, w);
    for (let i = 0; i < 6; i++) {
      const a = (i * 30 * Math.PI) / 180, c = Math.cos(a) * (WR - 3.6), s = Math.sin(a) * (WR - 3.6);
      node("line", { x1: -c, y1: -s, x2: c, y2: s, stroke: INK, "stroke-width": 0.55 }, w);
    }
    node("circle", { r: 1.8, fill: INK }, w);
    node("circle", { cx: 0, cy: -(WR - 5.2), r: 1.4, fill: RED }, w);   // valve: makes the spin readable
    return w;
  }

  function create() {
    const root = node("g", { class: "rider" });
    const farCrank = node("line", { stroke: INK, "stroke-opacity": 0.5, "stroke-width": 1.6, "stroke-linecap": "round" }, root);
    const farLeg = node("path", { ...line, stroke: INK, "stroke-opacity": 0.5, "stroke-width": 3.6 }, root);
    const rear = makeWheel(root), front = makeWheel(root);

    // frame: chainstay, seat tube, top tube, head tube, down tube, seat stay, fork
    node("path", { ...line, stroke: INK, "stroke-width": 2.3,
      d: "M24 42 L48 44 L39 14.5 L70 15.5 L72.5 23 L48 44 M24 42 L40 16 M72.5 23 L81 42" }, root);
    node("path", { ...line, stroke: INK, "stroke-width": 3.2, d: "M70 15.5 L72.5 23" }, root);       // head tube, a little fatter
    node("path", { ...line, stroke: INK, "stroke-width": 1.8, d: "M39 14.5 L37.5 8.5" }, root);     // seat post
    node("path", { ...line, stroke: INK, "stroke-width": 2.8, d: "M31.5 8 Q37 5.8 43.5 8" }, root); // saddle
    // stem and drop bars
    node("path", { ...line, stroke: INK, "stroke-width": 2, d: "M70 15.5 L75 12.5 L80.5 12.5 Q86 12.5 86 18 Q86 23.5 79.5 23.5" }, root);
    node("circle", { cx: BB[0], cy: BB[1], r: 5.2, ...line, stroke: INK, "stroke-width": 0.9 }, root);   // chainring

    const nearCrank = node("line", { stroke: INK, "stroke-width": 1.8, "stroke-linecap": "round" }, root);
    const nearLeg = node("path", { ...line, stroke: INK, "stroke-width": 3.8 }, root);
    const farFoot = node("path", { ...line, stroke: INK, "stroke-opacity": 0.5, "stroke-width": 2.4 }, root);
    const nearFoot = node("path", { ...line, stroke: INK, "stroke-width": 2.6 }, root);

    const torso = node("path", { ...line, stroke: RED, "stroke-width": 6.4 }, root);
    const upperArm = node("path", { ...line, stroke: RED, "stroke-width": 3 }, root);
    const foreArm = node("path", { ...line, stroke: INK, "stroke-width": 1.8 }, root);
    const head = node("circle", { r: 4.1, fill: PAPER, stroke: INK, "stroke-width": 1.3 }, root);
    const helmet = node("path", { fill: INK }, root);

    const P = (a) => `${a[0].toFixed(1)} ${a[1].toFixed(1)}`;

    function update({ wheel = 0, crank = 0, tuck = 0 } = {}) {
      rear.setAttribute("transform", `translate(${REAR[0]} ${REAR[1]}) rotate(${wheel.toFixed(1)})`);
      front.setAttribute("transform", `translate(${FRONT[0]} ${FRONT[1]}) rotate(${wheel.toFixed(1)})`);

      const pn = [BB[0] + CRANK * Math.cos(crank), BB[1] + CRANK * Math.sin(crank)];
      const pf = [BB[0] - CRANK * Math.cos(crank), BB[1] - CRANK * Math.sin(crank)];
      nearCrank.setAttribute("x1", BB[0]); nearCrank.setAttribute("y1", BB[1]);
      nearCrank.setAttribute("x2", pn[0]); nearCrank.setAttribute("y2", pn[1]);
      farCrank.setAttribute("x1", BB[0]); farCrank.setAttribute("y1", BB[1]);
      farCrank.setAttribute("x2", pf[0]); farCrank.setAttribute("y2", pf[1]);

      const kn = joint(HIP, pn, THIGH, SHIN, -1), kf = joint(HIP, pf, THIGH, SHIN, -1);
      nearLeg.setAttribute("d", `M${P(HIP)} L${P(kn)} L${P(pn)}`);
      farLeg.setAttribute("d", `M${P(HIP)} L${P(kf)} L${P(pf)}`);
      nearFoot.setAttribute("d", `M${P([pn[0] - 1, pn[1] + 0.6])} L${P([pn[0] + 4.6, pn[1] + 0.6])}`);
      farFoot.setAttribute("d", `M${P([pf[0] - 1, pf[1] + 0.6])} L${P([pf[0] + 4.6, pf[1] + 0.6])}`);

      const lean = ((38 - 8 * tuck) * Math.PI) / 180;
      const S = [HIP[0] + TORSO * Math.cos(lean), HIP[1] - TORSO * Math.sin(lean)];
      torso.setAttribute("d", `M${P(HIP)} L${P(S)}`);
      const el = joint(S, HAND, UARM, FARM, 1);
      upperArm.setAttribute("d", `M${P(S)} L${P(el)}`);
      foreArm.setAttribute("d", `M${P(el)} L${P(HAND)}`);

      const ha = lean - (10 * Math.PI) / 180;
      const hc = [S[0] + 6.2 * Math.cos(ha), S[1] - 6.2 * Math.sin(ha)];
      head.setAttribute("cx", hc[0]); head.setAttribute("cy", hc[1]);
      helmet.setAttribute("d", `M${P([hc[0] - 4.7, hc[1] - 0.4])} A4.7 4.7 0 0 1 ${P([hc[0] + 4.7, hc[1] - 0.4])} Z`);
    }
    update();
    return { root, update };
  }

  // put the bike so that the middle of its tyre contacts sits at (x, y), tilted deg degrees
  function place(r, x, y, deg, scale) {
    r.root.setAttribute("transform",
      `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${deg.toFixed(2)}) scale(${scale}) translate(${-GROUND[0]} ${-GROUND[1]})`);
  }

  /* ------------------------------------------------------------ speed model
     A generic rider, not me and not the user: about 26 km/h on the flat, slow
     on climbs, fast but capped on descents. The plan is to replace this with a
     model fitted to recorded rides. Until then the times are only a ballpark. */

  function speedKmh(g) {
    return g >= 0 ? Math.max(6, 26 - 2.6 * g) : Math.min(46, 26 - 2.4 * g);
  }

  function locate(arr, v) {
    let lo = 0, hi = arr.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (arr[mid] <= v) lo = mid; else hi = mid; }
    return lo;
  }

  function rideModel(km, z) {
    const n = km.length, w = 5;
    const grade = new Float64Array(n), t = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const j = Math.min(n - 1, i + w), i0 = Math.max(0, i - w);
      const dm = (km[j] - km[i0]) * 1000;
      grade[i] = dm > 0 ? ((z[j] - z[i0]) / dm) * 100 : 0;
    }
    for (let i = 1; i < n; i++) {
      t[i] = t[i - 1] + ((km[i] - km[i - 1]) / speedKmh((grade[i] + grade[i - 1]) / 2)) * 3600;
    }
    const lerp = (arr, d) => {
      const i = locate(km, d), span = km[i + 1] - km[i] || 1, f = Math.min(1, Math.max(0, (d - km[i]) / span));
      return arr[i] + (arr[Math.min(n - 1, i + 1)] - arr[i]) * f;
    };
    return {
      total: t[n - 1], speed: speedKmh,
      gradeAt: (d) => lerp(grade, d),
      altAt: (d) => lerp(z, d),
      timeAt: (d) => lerp(t, d),
      distAtTime(s) {
        const i = locate(t, s), span = t[i + 1] - t[i] || 1;
        return km[i] + (km[Math.min(n - 1, i + 1)] - km[i]) * Math.min(1, Math.max(0, (s - t[i]) / span));
      },
    };
  }

  /* --------------------------------------------------------------- climbs
     Same idea as the Tour's categories: length times average grade. Strava's
     thresholds: 8 000 for cat 4, 16 000 cat 3, 32 000 cat 2, 64 000 cat 1,
     80 000 hors catégorie. Nothing under 400 m or under 3% counts. */

  function findClimbs(km, z) {
    const H = 8;                                   // metres of hysteresis against DEM noise
    const turns = [];
    let up = null, ext = 0, lo = 0, hi = 0;
    for (let i = 1; i < z.length; i++) {
      if (up === null) {
        if (z[i] < z[lo]) lo = i;
        if (z[i] > z[hi]) hi = i;
        if (z[i] - z[lo] > H) { turns.push(lo); up = true; ext = i; }
        else if (z[hi] - z[i] > H) { turns.push(hi); up = false; ext = i; }
      } else if (up) {
        if (z[i] > z[ext]) ext = i;
        else if (z[ext] - z[i] > H) { turns.push(ext); up = false; ext = i; }
      } else {
        if (z[i] < z[ext]) ext = i;
        else if (z[i] - z[ext] > H) { turns.push(ext); up = true; ext = i; }
      }
    }
    if (up !== null) turns.push(ext);

    // consecutive pieces of one climb separated by a dip of less than 15 m
    const raw = [];
    for (let k = 0; k + 1 < turns.length; k++) {
      const a = turns[k], b = turns[k + 1];
      if (z[b] > z[a]) raw.push([a, b]);
    }
    const merged = [];
    for (const c of raw) {
      const prev = merged[merged.length - 1];
      if (prev && z[prev[1]] - Math.min(...z.slice(prev[1], c[0] + 1)) < 15 && z[c[1]] > z[prev[1]]) prev[1] = c[1];
      else merged.push([...c]);
    }

    const out = [];
    for (const [a, b] of merged) {
      const lengthM = (km[b] - km[a]) * 1000, gain = z[b] - z[a];
      if (lengthM < 400) continue;
      const avg = (gain / lengthM) * 100;
      if (avg < 3) continue;
      const score = lengthM * avg;
      const cat = score >= 80000 ? "HC" : score >= 64000 ? "1" : score >= 32000 ? "2" : score >= 16000 ? "3" : score >= 8000 ? "4" : null;
      if (!cat) continue;
      out.push({ from: km[a], to: km[b], lengthKm: lengthM / 1000, gain, avg, cat, peakIdx: b });
    }
    return out;
  }

  function fmtDur(sec) {
    const m = Math.round(sec / 60);
    return m < 60 ? `${m} m` : `${Math.floor(m / 60)} j ${String(m % 60).padStart(2, "0")} m`;
  }

  return { create, place, WR, rideModel, findClimbs, fmtDur, speedKmh };
})();
