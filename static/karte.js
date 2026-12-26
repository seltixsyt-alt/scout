"use strict";
/* Karte und Umkreis. Läuft im selben Bereich wie app.js und nutzt dessen Funktionen und den Filter.
   Der Umkreis (filter.kreis) gilt für Karte und Liste. Leaflet lädt erst, wenn die Karte geöffnet wird. */

// Stufe 0 heißt: kein Umkreis
const KM_STEPS = [0, 1, 2, 3, 5, 7, 10, 15, 20, 25, 30, 40, 50, 75, 100];
const KM_START = 10;
const NAMES_FROM_ZOOM = 16; // ab hier stehen die Namen an den Nadeln
const PINS_MAX = 2500;      // mehr auf einmal hält der Browser nicht flüssig, dann zählt die Verkaufschance

let map = null;
let mapLib = null;
let mapLayers = null;     // {cluster, outside, regions, circle, handle}
let mapSearching = false;
let mapSearchText = "";
let mapFitted = false;
let mapDots = null;       // Zeichenfläche für die grauen Punkte
let tooMany = false;
const pins = new Map();   // id -> {marker, look, inside}

/* ---------- Umkreis ---------- */

const circleText = () => (!filter.kreis ? "" : filter.kreis.land ? `Ganz ${filter.kreis.name}` : `${filter.kreis.km} km um ${filter.kreis.name}`);
const nearestStep = (km) => KM_STEPS.reduce((best, k, i) => (Math.abs(k - km) < Math.abs(KM_STEPS[best] - km) ? i : best), 1);

// Ausgangspunkt, wenn noch kein Umkreis gewählt ist
function circleStart() {
  if (heim) return { lat: heim.lat, lon: heim.lon, name: heim.name, quelle: "heim" };
  const r = regionen[0];
  return r ? { lat: r.lat, lon: r.lon, name: r.name, quelle: `r${r.id}` } : null;
}

function setCircle(changes, fit = true) {
  const base = filter.kreis || { ...circleStart(), km: KM_START };
  const next = { land: "", ...base, ...changes };
  // Wer an Regler oder Mitte dreht, verlässt das Bundesland und bekommt wieder einen Kreis
  if (next.land && !("land" in changes)) Object.assign(next, { land: "", quelle: "punkt" });
  if (!next.lat) { toast("Gib zuerst einen Ort ein."); return; }
  if (!mapSearching) mapSearchText = ""; // gehörte zum alten Umkreis
  update({ kreis: next });
  tellFocus(next);
  if (fit) fitMap();
}
// Der Scout prüft offene Betriebe von hier aus nach außen
let focusTimer;
function tellFocus(c) {
  clearTimeout(focusTimer);
  focusTimer = setTimeout(() => { api("/api/fokus", { method: "POST", body: { lat: c.lat, lon: c.lon } }).catch(() => {}); }, 1200);
}
function setCircleKm(km) {
  if (km) setCircle({ km }); else { update({ kreis: null }); fitMap(); }
}

// Auswahl links im Filter und die Marke über der Liste
function fillCircle() {
  const c = filter.kreis;
  const options = [["", "Überall"]];
  if (heim) options.push(["heim", `Zuhause (${heim.name})`]);
  regionen.forEach((r) => options.push([`r${r.id}`, r.land ? `Ganz ${r.name}` : r.name]));
  // Eine gelöschte Region oder ein Punkt auf der Karte bleibt mit Namen wählbar
  if (c && !options.some(([v]) => v === c.quelle)) options.push([c.quelle, c.name]);
  $("#f-mitte").innerHTML = options.map(([v, n]) => `<option value="${esc(v)}">${esc(n)}</option>`).join("");
  $("#f-mitte").value = c ? c.quelle : "";
  const steps = KM_STEPS.slice(1);
  if (c && !steps.includes(c.km)) steps.push(c.km);
  $("#f-km").innerHTML = '<option value="">beliebig</option>' + steps.sort((a, b) => a - b).map((k) => `<option value="${k}">${k} km</option>`).join("");
  $("#f-km").value = c ? String(c.km) : "";

  const chip = $("#kreis-chip");
  chip.hidden = !c || filter.ansicht === "karte";
  chip.textContent = c ? `${c.land ? "" : "Umkreis "}${circleText()} ×` : "";
  $$("#ansicht button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.ansicht === filter.ansicht)));

  const range = $("#karte-km");
  range.max = KM_STEPS.length - 1;
  range.value = c ? nearestStep(c.km) : 0;
  const label = !c ? "aus" : c.land ? "ganzes Land" : `${c.km} km`;
  range.setAttribute("aria-valuetext", label);
  $("#karte-km-text").textContent = label;
  if (document.activeElement !== $("#karte-ort")) $("#karte-ort").value = c ? c.name : "";
}

$("#f-mitte").addEventListener("change", (e) => {
  const v = e.target.value;
  const r = regionen.find((x) => `r${x.id}` === v);
  if (!v) { update({ kreis: null }); fitMap(); }
  else if (r) setCircle({ lat: r.lat, lon: r.lon, name: r.name, km: r.radius_km, land: r.land || "", quelle: v });
  else if (v === "heim") setCircle({ ...heim, quelle: "heim" });
});
$("#f-km").addEventListener("change", (e) => setCircleKm(Number(e.target.value)));
$("#kreis-chip").addEventListener("click", () => update({ kreis: null }));
$("#btn-auf-karte").addEventListener("click", () => {
  if (filter.view === "erfolg") filter.view = "alle";
  update({ ansicht: "karte" });
  $("#karte").scrollIntoView({ block: "nearest" });
});
$("#ansicht").addEventListener("click", (e) => {
  const b = e.target.closest("[data-ansicht]");
  if (b) update({ ansicht: b.dataset.ansicht });
});

/* ---------- Leiste über der Karte ---------- */

$("#karte-km").addEventListener("input", (e) => setCircleKm(KM_STEPS[Number(e.target.value)]));
$("#karte-heim").addEventListener("click", () => {
  if (heim) setCircle({ ...heim, quelle: "heim" });
  else toast("Trag dein Zuhause in den Einstellungen ein.");
});
$("#karte-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const box = $("#karte-orte");
  box.hidden = true;
  const query = $("#karte-ort").value.trim();
  if (query.length < 2) { toast("Gib einen Ort oder eine Postleitzahl ein."); return; }
  const choose = (p) => { box.hidden = true; document.activeElement?.blur(); setCircle({ lat: p.lat, lon: p.lon, name: p.name, quelle: "punkt" }); };
  try {
    const places = await api(`/api/orte?q=${encodeURIComponent(query)}`);
    if (!places.length) { toast("Diesen Ort finde ich nicht. Versuch es mit der Postleitzahl."); return; }
    if (places.length === 1) { choose(places[0]); return; }
    box.innerHTML = "<p>Welcher Ort ist gemeint?</p>" + places.map((p, i) =>
      `<button type="button" class="ghost" data-ort="${i}">${esc([p.plz, p.name].filter(Boolean).join(" "))}<span class="muted">${esc(p.zusatz)}</span></button>`).join("");
    $$("[data-ort]", box).forEach((b) => { b.onclick = () => choose(places[Number(b.dataset.ort)]); });
    box.hidden = false;
  } catch (err) { toast(err.message); }
});

$("#karte-suchen").addEventListener("click", () => {
  const c = filter.kreis || (circleStart() && { ...circleStart(), km: KM_START });
  if (!c) { toast("Gib zuerst einen Ort ein."); return; }
  if (!filter.kreis) setCircle({});
  if (c.land) { startSearch({ land: c.land, name: c.land }, null, []); return; }
  // Von der Karte aus immer alle Branchen, die Auswahl nach Branchen gibt es unter "Region suchen"
  startSearch(c, c.km, []);
});

function mapSearchState(running, text) {
  if (running === mapSearching && text === mapSearchText) return;
  // Eine alte Meldung von früher nicht zeigen, nur was seit dem Öffnen passiert
  const justStarted = running && !mapSearching;
  if (running || mapSearching) mapSearchText = text;
  const finished = mapSearching && !running;
  mapSearching = running;
  $("#karte-suchen").disabled = running;
  if (finished) loadFirmen();
  else if (justStarted || running) mapInfo(filtered());
}

// Liegt der Umkreis ganz in einer Region, die schon durchsucht ist?
function covered(c) {
  if (c.land) return regionen.some((r) => r.land === c.land);
  const around = [0, 60, 120, 180, 240, 300].map((w) => ({ id: `${c.lat}|${c.lon}|${c.km}|${w}`,
    lat: c.lat + c.km / 111 * Math.cos(w * Math.PI / 180), lon: c.lon + c.km / 111 / Math.cos(c.lat * Math.PI / 180) * Math.sin(w * Math.PI / 180) }));
  return regionen.some((r) => (r.land ? around.every((p) => inArea(r, p)) : distance(r.lat, r.lon, c.lat, c.lon) + c.km <= r.radius_km + 0.5));
}

function mapInfo(list) {
  const parts = [];
  const c = filter.kreis;
  if (mapSearching) parts.push(`<strong>${esc(mapSearchText)}</strong>`);
  else {
    if (mapSearchText) parts.push(esc(mapSearchText));
    if (c && !covered(c)) parts.push(`${esc(circleText())} ist noch nicht ganz durchsucht, hier fehlen Betriebe.`);
  }
  if (filter.view === "alle") {
    const all = firmen.filter((f) => viewMatch(f, "alle") && inCircle(f)).length;
    const hidden = all - list.length;
    if (hidden > 0) parts.push(`${hidden.toLocaleString("de-DE")} weitere${!c ? "" : c.land ? ` in ${esc(c.name)}` : " im Umkreis"} sind durch deine Filter ausgeblendet. <button type="button" class="link" data-alle-zeigen>Alle zeigen</button>`);
  }
  const lost = list.filter((f) => !f.lat).length;
  if (tooMany) parts.push(`Im Ausschnitt liegen sehr viele Betriebe, gezeigt werden die ${PINS_MAX.toLocaleString("de-DE")} mit der besten Chance. Näher heran siehst du alle.`);
  if (lost) parts.push(`${lost} ohne Adresse ${lost === 1 ? "steht" : "stehen"} nur in der Liste.`);
  if (c && !c.land) parts.push('<span class="muted">Zieh den Punkt in der Mitte, um den Umkreis zu verschieben.</span>');
  const html = parts.join(" ");
  if ($("#karte-info").innerHTML !== html) $("#karte-info").innerHTML = html;
}
$("#karte-info").addEventListener("click", (e) => {
  if (!e.target.closest("[data-alle-zeigen]")) return;
  update({ ...DEFAULT_FILTER, website: "alle", bedarf: "", kreis: filter.kreis, ansicht: "karte", sort: filter.sort });
});

/* ---------- Karte ---------- */

function loadMapLib() {
  const script = (src) => new Promise((ok, fail) => {
    const el = document.createElement("script");
    el.src = src; el.onload = ok; el.onerror = () => fail(new Error("Die Karte ließ sich nicht laden."));
    document.head.append(el);
  });
  const style = (href) => new Promise((ok) => {
    const el = document.createElement("link");
    el.rel = "stylesheet"; el.href = href; el.onload = el.onerror = ok;
    // Vor style.css, damit unsere Farben gewinnen
    document.head.prepend(el);
  });
  mapLib ??= Promise.all([style("static/vendor/leaflet.css"), style("static/vendor/MarkerCluster.css"),
    script("static/vendor/leaflet.js").then(() => script("static/vendor/leaflet.markercluster.js"))])
    .catch((err) => { mapLib = null; throw err; });
  return mapLib;
}

function createMap() {
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  map = L.map("karte-flaeche", { zoomControl: false, minZoom: 5, maxZoom: 19, zoomAnimation: !calm, fadeAnimation: !calm, markerZoomAnimation: !calm });
  L.control.zoom({ zoomInTitle: "Näher", zoomOutTitle: "Weiter weg" }).addTo(map);
  map.attributionControl.setPrefix(false);
  // OpenStreetMap verlangt eine Herkunft. Mitgeschickt wird nur die Adresse der Seite, nie der Teil hinter #
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, referrerPolicy: "strict-origin-when-cross-origin",
    attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>' }).addTo(map);
  mapLayers = {
    regions: L.layerGroup().addTo(map),
    circle: L.circle([0, 0], { radius: 1, className: "kreis", interactive: false }),
    area: L.layerGroup().addTo(map),
    outside: L.layerGroup().addTo(map),
    cluster: L.markerClusterGroup({
      maxClusterRadius: (zoom) => (zoom >= NAMES_FROM_ZOOM ? 12 : 24), showCoverageOnHover: false, animate: !calm,
      iconCreateFunction: (group) => L.divIcon({ className: "", iconSize: [36, 36], html: `<span class="haufen">${group.getChildCount()}</span>` }),
    }).addTo(map),
    handle: L.marker([0, 0], { draggable: true, autoPan: true, zIndexOffset: 2000, title: "Mitte des Umkreises, zum Verschieben ziehen", alt: "Mitte des Umkreises",
      icon: L.divIcon({ className: "", iconSize: [28, 58], iconAnchor: [14, 58], html: '<span class="griff"></span>' }) }),
  };
  mapLayers.handle.on("drag", (e) => mapLayers.circle.setLatLng(e.target.getLatLng()));
  mapLayers.handle.on("dragend", async (e) => {
    const { lat, lng } = e.target.getLatLng();
    setCircle({ lat, lon: lng, name: "Punkt auf der Karte", quelle: "punkt" }, false);
    const { name } = await api(`/api/ort?lat=${lat.toFixed(5)}&lon=${lng.toFixed(5)}`).catch(() => ({}));
    if (name && filter.kreis?.lat === lat && filter.kreis.lon === lng) setCircle({ name }, false);
  });
  const names = () => $("#karte-flaeche").classList.toggle("nah", map.getZoom() >= NAMES_FROM_ZOOM);
  map.on("zoomend", names);
  // Beim Verschieben die Nadeln für den neuen Ausschnitt holen
  map.on("moveend", () => { if (loaded && !$("#karte").hidden) { updatePins(); mapInfo(filtered()); } });
  mapDots = L.canvas({ padding: 0.3 });
  new ResizeObserver(() => { if (!$("#karte").hidden) map.invalidateSize(); }).observe($("#karte-flaeche"));
}

function fitMap() {
  if (!map || $("#karte").hidden) return;
  const c = filter.kreis;
  const land = c && c.land && regionen.find((r) => r.land === c.land);
  if (land) { map.fitBounds(L.latLngBounds(land.grenze.flat().map(([x, y]) => [y, x])), { padding: [12, 12] }); return; }
  if (c) { map.fitBounds(L.latLng(c.lat, c.lon).toBounds(c.km * 2000), { padding: [12, 12] }); return; }
  const points = filtered().filter((f) => f.lat).map((f) => [f.lat, f.lon]);
  if (points.length) map.fitBounds(L.latLngBounds(points), { padding: [30, 30], maxZoom: 15 });
  else if (circleStart()) map.setView([circleStart().lat, circleStart().lon], 11);
  else map.setView([54.3, 9.9], 8);
}

const pinLook = (f) => [f.bedarf_stufe || "offen", f.merkliste ? "stern" : "", picked?.has(f.id) ? "gewaehlt" : ""].filter(Boolean).join(" ");

function pinIcon(f) {
  return L.divIcon({ className: "", iconSize: [26, 34], iconAnchor: [13, 34], popupAnchor: [0, -30],
    html: `<span class="nadel ${pinLook(f)}"><i>${picked?.has(f.id) ? "✓" : f.merkliste ? "★" : ""}</i></span><span class="nadel-name">${esc(f.name)}</span>` });
}

function popupFor(id) {
  const f = byId.get(id);
  const el = document.createElement("div");
  if (!f) return el;
  const url = safeUrl(f.website);
  el.className = "karten-info";
  el.innerHTML = `<strong>${esc(f.name)}</strong>
    <span class="sub">${esc([f.branche, f.ort, km(f.distanz_km)].filter(Boolean).join(", "))}</span>
    <span class="k-zeile">${f.bedarf_stufe ? `<span class="need ${f.bedarf_stufe}">${NEED_LABELS[f.bedarf_stufe]}</span>` : '<span class="pending">wird noch geprüft</span>'}
      ${f.preis_von != null ? `<span class="sub">${euro(f.preis_von)} bis ${euro(f.preis_bis)}</span>` : ""}</span>
    ${url ? `<a class="weblink" href="${esc(url)}" target="_blank" rel="noopener">${esc(f.domain)} ↗</a>` : `<span class="noweb">${esc(noSiteText(f))}</span>`}
    <span class="k-zeile"><button type="button" class="small" data-zeigen>Details</button>
      <button type="button" class="ghost small" data-merken>${f.merkliste === "machen" ? "★ Will ich machen" : f.merkliste ? "★ Gemerkt" : "☆ Merken"}</button></span>`;
  $("[data-zeigen]", el).onclick = () => showDetail(id);
  $("[data-merken]", el).onclick = () => toggleMerk(id);
  return el;
}

function makePin(f, inside) {
  const spot = [f.lat, f.lon];
  const label = `${f.name}, ${f.bedarf_stufe ? NEED_LABELS[f.bedarf_stufe] : "noch offen"}`;
  const marker = inside ? L.marker(spot, { icon: pinIcon(f), title: f.name, alt: label })
    : L.circleMarker(spot, { renderer: mapDots, radius: 5, color: "#fff", weight: 1.5, fillColor: "#6b767d", fillOpacity: 0.75 });
  marker.bindPopup(() => popupFor(f.id), { minWidth: 210, maxWidth: 280 });
  // Beim Auswählen setzt ein Klick den Haken, statt die Infos zu öffnen
  marker.on("click", () => {
    if (!picked) return;
    marker.closePopup();
    if (picked.has(f.id)) picked.delete(f.id); else picked.add(f.id);
    render();
  });
  return marker;
}

// Nur ändern, was sich geändert hat: offene Infos bleiben stehen, und beim Scannen flackert nichts
function updatePins() {
  const view = map.getBounds().pad(0.15);
  let near = filtered(filter.view, false).filter((f) => f.lat && f.lat > view.getSouth() && f.lat < view.getNorth() && f.lon > view.getWest() && f.lon < view.getEast());
  const within = near.filter((f) => inCircle(f));
  tooMany = within.length > PINS_MAX;
  const best = tooMany ? within.sort((a, b) => (b.chance ?? 0) - (a.chance ?? 0)).slice(0, PINS_MAX) : within;
  const inside = new Set(best.map((f) => f.id));
  const rest = filter.kreis ? near.filter((f) => !inCircle(f)).slice(0, PINS_MAX) : [];
  near = [...best, ...rest];
  const wanted = new Map(near.map((f) => [f.id, f]));
  const away = [], fresh = [];
  for (const [id, pin] of pins) {
    if (wanted.has(id) && pin.inside === inside.has(id)) continue;
    if (pin.inside) away.push(pin.marker); else mapLayers.outside.removeLayer(pin.marker);
    pins.delete(id);
  }
  for (const [id, f] of wanted) {
    const look = `${pinLook(f)}|${f.name}`;
    const pin = pins.get(id);
    if (pin) {
      if (pin.look === look) continue;
      pin.look = look;
      if (pin.inside) pin.marker.setIcon(pinIcon(f));
      if (pin.marker.isPopupOpen()) pin.marker.getPopup().update();
      continue;
    }
    const marker = makePin(f, inside.has(id));
    pins.set(id, { marker, look, inside: inside.has(id) });
    if (inside.has(id)) fresh.push(marker); else mapLayers.outside.addLayer(marker);
  }
  if (away.length) mapLayers.cluster.removeLayers(away);
  if (fresh.length) mapLayers.cluster.addLayers(fresh);
}

// Rand einer durchsuchten Region: Kreis oder Landesgrenze
function outline(r, className) {
  if (!r) return L.layerGroup();
  return r.land ? L.polygon(r.grenze.map((ring) => ring.map(([x, y]) => [y, x])), { className, interactive: false })
    : L.circle([r.lat, r.lon], { radius: r.radius_km * 1000, className, interactive: false });
}

let drawnRegions = "";
function drawCircle() {
  const { circle, handle, regions } = mapLayers;
  const c = filter.kreis;
  mapLayers.area.clearLayers();
  if (c && c.land) {
    circle.remove(); handle.remove();
    outline(regionen.find((r) => r.land === c.land), "kreis").addTo(mapLayers.area);
  } else if (c) {
    circle.setLatLng([c.lat, c.lon]).setRadius(c.km * 1000).addTo(map);
    handle.setLatLng([c.lat, c.lon]).addTo(map);
  } else { circle.remove(); handle.remove(); }
  if (drawnRegions !== JSON.stringify(regionen)) {
    drawnRegions = JSON.stringify(regionen);
    regions.clearLayers();
    regionen.forEach((r) => outline(r, "region-rand").addTo(regions));
  }
}

async function renderMap(list) {
  mapInfo(list);
  if (!map) {
    try { await loadMapLib(); } catch (err) { $("#karte-info").textContent = err.message; return; }
    if (filter.ansicht !== "karte" || $("#karte").hidden) return;
    if (!map) createMap();
  }
  // Leaflet braucht einen Ausschnitt, bevor Nadeln gezeichnet werden
  if (map._zoom === undefined) fitMap();
  drawCircle();
  if (loaded && !mapFitted) { mapFitted = true; map.invalidateSize(); fitMap(); }
  updatePins();
  mapInfo(filtered()); // während des Ladens kann sich der Filter geändert haben
}
