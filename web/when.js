/* Keliling — when the ride happens: departure time, car-free Sundays, and the weather.

   Car-free streets: Bandung closes Jl. Ir. H. Juanda (Dago) to motor traffic on some
   Sunday mornings and Jl. Braga all Sunday. While a ride overlaps one of those, the
   engine treats that street like a good cycle path. The schedule below is from news
   reports, checked December 2026; the city changes it now and then.

   Weather: hourly forecast from Open-Meteo (free, no key) for one fixed point in the
   middle of Bandung, so nothing about where the rider is goes out. Temperatures are
   shifted by the route's mean height, 0.65 °C per 100 m: Lembang is not Alun-alun.

   Loaded before app.js; render() is called from select() with the route on screen.
*/
const When = (() => {
  const CAR_FREE = [
    { id: "d", name: "CFD Dago", street: "Jalan Ir. H. Djuanda", between: ["Jalan Dayang Sumbi", "Jalan Cikapayang"],
      where: "Jl. Ir. H. Juanda, Dayang Sumbi sampai Cikapayang", sundays: [1, 3], from: 6, to: 10 },
    { id: "b", name: "Braga Beken", street: "Jalan Braga", where: "Jl. Braga", sundays: null, from: 0, to: 24 },
  ];
  const CHECKED = "Jadwal dari berita Desember 2026 dan bisa berubah. Pastikan di akun Dishub Kota Bandung.";
  const POINT = { lat: -6.914, lon: 107.609 };
  const RIDE_KMH = 18;                         // for the window before a route exists

  const DAY = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
  const hhmm = (d) => `${String(d.getHours()).padStart(2, "0")}.${String(d.getMinutes()).padStart(2, "0")}`;
  const sameDay = (a, b) => a.toDateString() === b.toDateString();
  function dayName(d) {
    const now = new Date(), tom = new Date(now); tom.setDate(now.getDate() + 1);
    return sameDay(d, now) ? "Hari ini" : sameDay(d, tom) ? "Besok" : DAY[d.getDay()];
  }

  /* ------------------------------------------------------ departure */

  // "now", then every hour from 05.00 to 18.00 for the coming three days
  function fillDepart() {
    const sel = $("depart"), keep = sel.value;
    sel.replaceChildren(new Option("Sekarang", ""));
    const t = new Date(); t.setMinutes(0, 0, 0); t.setHours(t.getHours() + 1);
    const stop = new Date(t); stop.setDate(stop.getDate() + 3);
    for (; t < stop; t.setHours(t.getHours() + 1)) {
      if (t.getHours() < 5 || t.getHours() > 18) continue;
      sel.append(new Option(`${dayName(t)} ${hhmm(t)}`, String(t.getTime())));
    }
    if ([...sel.options].some((o) => o.value === keep)) sel.value = keep;
  }
  const departure = () => ($("depart").value ? new Date(+$("depart").value) : new Date());

  // which Sunday of its month a date is: 1 for the first
  const nthSunday = (d) => Math.floor((d.getDate() - 1) / 7) + 1;

  // car-free streets open at some point during [start, start + seconds]
  function carFree(start, seconds) {
    const end = new Date(start.getTime() + seconds * 1000);
    return CAR_FREE.filter((c) => {
      for (const day of [start, end]) {
        if (day.getDay() !== 0 || (c.sundays && !c.sundays.includes(nthSunday(day)))) continue;
        const a = new Date(day); a.setHours(c.from, 0, 0, 0);
        const b = new Date(day); b.setHours(c.to, 0, 0, 0);
        if (start < b && end > a) return true;
      }
      return false;
    });
  }
  const forEngine = (list) => list.map((c) => ({ street: c.street, between: c.between }));
  const byIds = (ids) => CAR_FREE.filter((c) => ids.includes(c.id));
  const hours = (c) => (c.to - c.from >= 24 ? "seharian" : `${String(c.from).padStart(2, "0")}.00 sampai ${String(c.to).padStart(2, "0")}.00`);

  function noteCarFree() {
    const km = +$("km").value || 25;
    const list = carFree(departure(), (km / RIDE_KMH) * 3600);
    $("departDesc").hidden = !list.length;
    $("departDesc").dataset.names = list.map((c) => c.name).join(", ");
    if (list.length)
      $("departDesc").textContent = `Saat itu ${list.map((c) => `${c.name} (${c.where}, ${hours(c)})`).join(" dan ")} bebas kendaraan. Rute akan lebih suka lewat sana. ${CHECKED}`;
    if (typeof moreSummary === "function") moreSummary();
  }

  /* -------------------------------------------------------- weather */

  const CACHE = "keliling.weather";
  let forecast = null;

  async function loadWeather() {
    try {
      const c = JSON.parse(localStorage.getItem(CACHE) || "null");
      if (c && Date.now() - c.at < 2 * 3600e3) return (forecast = c);
    } catch {}
    try {
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${POINT.lat}&longitude=${POINT.lon}` +
        "&hourly=temperature_2m,apparent_temperature,precipitation_probability,precipitation&timezone=Asia%2FJakarta&forecast_days=4";
      const res = await fetch(url);
      if (!res.ok) return null;
      const j = await res.json();
      forecast = { at: Date.now(), elev: j.elevation, h: j.hourly };
      localStorage.setItem(CACHE, JSON.stringify(forecast));
      return forecast;
    } catch { return null; }          // offline: the card simply does not show
  }

  // Open-Meteo hours are local Bandung time without a zone: "2026-12-13T06:00"
  const hourIndex = (d) => {
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}T${String(d.getHours()).padStart(2, "0")}:00`;
    return forecast.h.time.indexOf(key);
  };

  // forecast over a ride: [start, start + seconds], corrected to the route's height
  function over(start, seconds, meanElev) {
    const i0 = hourIndex(start), i1 = hourIndex(new Date(start.getTime() + seconds * 1000));
    if (i0 < 0) return null;
    const last = i1 < 0 ? i0 : i1;
    const shift = (forecast.elev - meanElev) * 0.0065;
    const pick = (k) => forecast.h[k].slice(i0, last + 1);
    const t = pick("temperature_2m").map((x) => x + shift), feel = pick("apparent_temperature").map((x) => x + shift);
    return { tMin: Math.min(...t), tMax: Math.max(...t), feelMax: Math.max(...feel),
      rain: Math.max(...pick("precipitation_probability")), mm: pick("precipitation").reduce((a, b) => a + b, 0) };
  }

  // the departure, on the same day and in daylight, with the least chance of rain
  function drier(start, seconds, meanElev, now) {
    let best = null;
    const t = new Date(start); t.setHours(5, 0, 0, 0);
    for (; t.getHours() <= 17; t.setHours(t.getHours() + 1)) {
      if (t < now) continue;
      const w = over(t, seconds, meanElev);
      if (w && (!best || w.rain < best.w.rain)) best = { at: new Date(t), w };
    }
    return best;
  }

  function render(r) {
    const box = $("weather");
    if (!forecast || !r) { box.hidden = true; return; }
    const start = departure(), secs = r.model.total;
    const meanElev = r.profile.m.reduce((a, b) => a + b, 0) / r.profile.m.length;
    const w = over(start, secs, meanElev);
    if (!w) { box.hidden = true; return; }
    const end = new Date(start.getTime() + secs * 1000);
    const lines = [];
    const deg = (x) => `${Math.round(x)}°`;
    const temp = Math.round(w.tMin) === Math.round(w.tMax) ? `${deg(w.tMax)}C` : `${deg(w.tMin)} sampai ${deg(w.tMax)}C`;
    lines.push(`${temp}, peluang hujan paling tinggi ${w.rain}%.`);

    const acts = [];
    if (w.rain >= 50) {
      const alt = drier(start, secs, meanElev, new Date());
      if (alt && alt.w.rain <= w.rain - 20) {
        lines.push(`Kemungkinan besar hujan. Berangkat ${hhmm(alt.at)} lebih kering (${alt.w.rain}%).`);
        acts.push([`Berangkat ${hhmm(alt.at)}`, () => { fillDepart(); $("depart").value = String(alt.at.getTime()); $("depart").dispatchEvent(new Event("change")); }]);
      } else lines.push("Kemungkinan besar hujan sepanjang hari itu. Bawa jas hujan, dan hati-hati di turunan.");
    }
    if (w.feelMax >= 31 && !state.shade) {
      lines.push(`Terasa sampai ${deg(w.feelMax)}C. Rute teduh bisa membantu.`);
      acts.push(["Cari rute teduh", () => { setShade(true); state.pending = { seed: state.last?.seed, sel: 0 }; $("form").requestSubmit(); }]);
    }
    if (r.open_km > 0.2) {
      lines.push(`Melewati ${fmt(r.open_km)} km jalan yang sedang bebas kendaraan.`);
    }

    $("weatherWhen").textContent = `Cuaca selama perjalanan, ${dayName(start).replace(/^(Hari ini|Besok)/, (x) => x.toLowerCase())} ${hhmm(start)} sampai ${hhmm(end)}`;
    $("weatherText").replaceChildren(...lines.map((l) => { const p = document.createElement("p"); p.textContent = l; return p; }));
    $("weatherActs").replaceChildren(...acts.map(([label, fn]) => {
      const b = document.createElement("button"); b.type = "button"; b.textContent = label; b.onclick = fn; return b;
    }));
    box.hidden = false;
  }

  function init() {
    fillDepart();
    noteCarFree();
    $("depart").addEventListener("focus", fillDepart);
    $("depart").addEventListener("change", () => { noteCarFree(); render(state.routes?.[state.sel]); });
    $("km").addEventListener("input", noteCarFree);
    loadWeather().then(() => render(state.routes?.[state.sel]));
  }

  return { init, departure, carFree, forEngine, byIds, render, RIDE_KMH };
})();
