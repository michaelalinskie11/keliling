/* Keliling — "Laporkan jalan": a rider marks a place on the map where the route
   was wrong, and it goes to OpenStreetMap as a public note for local mappers.

   Notes are OSM's own channel for "the map is wrong here"; they need no account
   and no server of ours, and a fix there improves every map built on OSM,
   this one included after the next data rebuild. Feedback that is not about the
   map (the route was dull, the road is busy) goes to the GitHub issues instead.

   Loaded after app.js and uses its globals (map, state, $, toast).
*/
const Report = (() => {
  const API = new URLSearchParams(location.search).has("osmdev")
    ? "https://master.apis.dev.openstreetmap.org"        // the OSM test server, for trying this out
    : "https://api.openstreetmap.org";
  const SITE = "https://michaelalinskie-keliling.static.hf.space";
  const ISSUES = "https://github.com/michaelalinskie11/keliling/issues/new";

  // what a mapper needs to read: the Indonesian a local mapper will understand,
  // and a few English words for anyone else who picks the note up
  const KINDS = {
    deadend: { label: "Jalan buntu, tidak tembus", note: "Jalan ini buntu, tidak tembus untuk sepeda (dead end / no through route)." },
    barrier: { label: "Ada portal, pagar, atau gerbang", note: "Ada portal atau gerbang yang menutup jalan (barrier)." },
    missing: { label: "Jalannya tidak ada atau tidak bisa dilewati", note: "Jalan di peta ini tidak ada atau tidak bisa dilewati (road does not exist / impassable)." },
    surface: { label: "Jalan rusak, berbatu, atau tanah", note: "Permukaan jalan rusak atau tidak diaspal (surface)." },
    oneway: { label: "Aturan satu arah salah", note: "Aturan satu arah di peta tidak sesuai (oneway)." },
    name: { label: "Nama jalan salah", note: "Nama jalan di peta tidak sesuai (wrong name)." },
    other: { label: "Lainnya", note: "" },
    idea: { label: "Bukan kesalahan peta: saran untuk Keliling", note: null },
  };

  let picking = false, at = null;
  const pinEl = document.createElement("div");
  pinEl.className = "report-pin";
  const pin = new maplibregl.Marker({ element: pinEl, anchor: "bottom" });

  // the street the selected route uses nearest to the marked place, if it is close to the route
  function streetNear(ll) {
    const r = state.routes?.[state.sel];
    if (!r?.coords || !r.streets) return "";
    const kx = Math.cos((ll[1] * Math.PI) / 180) * 111320;
    let best = Infinity, km = 0;
    r.coords.forEach((c, i) => {
      const d = Math.hypot((c[0] - ll[0]) * kx, (c[1] - ll[1]) * 110540);
      if (d < best) { best = d; km = r.cum[i]; }
    });
    if (best > 30) return "";
    let acc = 0;
    // "jalan kecil, tanpa nama" is our label, not a name; it tells a mapper nothing
    for (const s of r.streets) { acc += s.km; if (acc >= km) return /tanpa nama/.test(s.name) ? "" : s.name; }
    return "";
  }

  function begin() {
    picking = true;
    document.body.classList.add("reporting");
    toast("Ketuk tempat yang salah di peta.");
    if (matchMedia("(max-width: 860px)").matches) $("map").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function cancel() {
    picking = false;
    document.body.classList.remove("reporting");
    pin.remove();
    if ($("reportDlg").open) $("reportDlg").close();
  }

  function picked(lngLat) {
    picking = false;
    document.body.classList.remove("reporting");
    at = [lngLat.lng, lngLat.lat];
    pin.setLngLat(at).addTo(map);
    const f = $("reportForm");
    f.reset();
    const street = streetNear(at);
    f.dataset.street = street;
    $("reportWhere").textContent = street ? `Di ${street}, rute yang sedang dibuka.` : "Di titik yang Anda tandai.";
    $("reportStatus").textContent = "";
    $("reportSend").disabled = false;
    kindChanged();
    $("reportDlg").showModal();
  }

  function kindChanged() {
    const k = $("reportForm").elements.kind.value;
    const idea = k === "idea";
    $("reportSend").textContent = idea ? "Buka GitHub" : "Kirim ke OpenStreetMap";
    $("reportPublic").hidden = idea;
    $("reportIdea").hidden = !idea;
    $("reportText").required = k === "other" || idea;
  }

  function noteText(kind, extra, street) {
    const lines = [];
    if (KINDS[kind].note) lines.push(KINDS[kind].note);
    if (street) lines.push(`Jalan: ${street}.`);
    if (extra) lines.push(extra);
    lines.push(`Dilaporkan oleh pesepeda lewat Keliling, perencana rute sepeda Bandung (${SITE}). #keliling`);
    return lines.join("\n\n");
  }

  async function send(e) {
    e.preventDefault();
    const f = $("reportForm");
    if (!f.reportValidity()) return;
    const kind = f.elements.kind.value, extra = $("reportText").value.trim();

    if (kind === "idea") {
      const body = `${extra}\n\nTempat: ${at[1].toFixed(5)}, ${at[0].toFixed(5)}\nTautan: ${location.href}`;
      window.open(`${ISSUES}?title=${encodeURIComponent("Saran: " + extra.slice(0, 60))}&body=${encodeURIComponent(body)}`, "_blank", "noopener");
      cancel();
      return;
    }

    $("reportSend").disabled = true;
    $("reportStatus").textContent = "Mengirim…";
    try {
      const res = await fetch(`${API}/api/0.6/notes.json`, {
        method: "POST",
        body: new URLSearchParams({ lat: at[1].toFixed(6), lon: at[0].toFixed(6), text: noteText(kind, extra, f.dataset.street) }),
      });
      if (!res.ok) throw new Error(`OSM menjawab ${res.status}`);
      const note = await res.json();
      const id = note?.properties?.id;
      $("reportDlg").close();
      pin.remove();
      toast(id ? `Terkirim sebagai catatan OSM #${id}. Terima kasih.` : "Terkirim. Terima kasih.");
      if (id) {
        const sent = JSON.parse(localStorage.getItem("keliling.reports") || "[]");
        sent.push({ id, lat: at[1], lon: at[0], kind, at: new Date().toISOString() });
        localStorage.setItem("keliling.reports", JSON.stringify(sent.slice(-50)));
      }
    } catch (err) {
      $("reportSend").disabled = false;
      $("reportStatus").textContent = navigator.onLine === false
        ? "Belum terkirim: tidak ada internet. Coba lagi nanti."
        : `Belum terkirim (${err.message}). Coba lagi sebentar lagi.`;
    }
  }

  // build the list of kinds once
  const list = $("reportKinds");
  for (const [k, v] of Object.entries(KINDS)) {
    const label = document.createElement("label");
    label.innerHTML = `<input type="radio" name="kind" value="${k}"${k === "deadend" ? " checked" : ""}> <span></span>`;
    label.querySelector("span").textContent = v.label;
    list.append(label);
  }
  $("reportForm").addEventListener("change", kindChanged);
  $("reportForm").addEventListener("submit", send);
  $("reportCancel").addEventListener("click", cancel);
  $("reportDlg").addEventListener("cancel", () => pin.remove());
  $("report").addEventListener("click", begin);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && picking) cancel(); });

  return { picking: () => picking, picked, noteText };
})();
