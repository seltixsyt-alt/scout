"use strict";

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const STATUS_LABELS = {
  neu: "Neu", interessant: "Interessant", kontaktiert: "Kontaktiert",
  angebot: "Angebot", kunde: "Kunde", abgelehnt: "Abgelehnt",
};
const CATEGORY_LABELS = {
  onepager: "One-Pager", klein: "Kleine Website", firmenseite: "Firmenseite", gross: "Große Website",
  shop: "Mit Shop", offline: "Offline", geparkt: "Baustelle/Parkseite",
  keine_website: "Keine gefunden", nur_social: "Nur Social Media", fremde_seite: "Nur fremde Seite", gesperrt: "Nicht prüfbar",
};
const NO_SITE = ["keine_website", "nur_social", "fremde_seite"];
const CRITERIA = [
  ["bedarf", "Optimierungsbedarf", 35, "Wie viel an der Seite zu verbessern ist"],
  ["kapital", "Zahlungskraft", 25, "Ob Budget für eine Website wahrscheinlich ist"],
  ["optimierbar", "Optimierbarkeit", 20, "Wie leicht sich die Seite verbessern oder ersetzen lässt"],
  ["erreichbar", "Erreichbarkeit", 20, "Wie gut du den Betrieb erreichen kannst"],
];
const LEVEL_TEXT = { gut: "Gute Chance", mittel: "Mittlere Chance", gering: "Geringe Chance" };
const MERK_NEXT = { "": "gut", gut: "machen", machen: "" };
const MERK_TITLE = { "": "Merken", gut: "Gemerkt. Nochmal klicken: Will ich machen", machen: "Will ich machen. Nochmal klicken: entfernen" };
// v3: neuer Standard "Bedarf ab deutlich", damit gute Websites gar nicht erst auftauchen
const STORE_KEY = "scout-filter-v3";
const NEED_LABELS = { dringend: "Dringend", deutlich: "Deutlich", gering: "Wenig Bedarf", ok: "Seite ist ok" };
const NEED_RANK = { dringend: 3, deutlich: 2, gering: 1, ok: 0 };
const CARE_LABELS = { leicht: "pflegeleicht", mittel: "etwas Pflege", hoch: "viel Pflege" };
let WISSEN = { aussortiert: {}, wege: { telefon: "Anruf" }, gruppen: {}, meldungen: {}, kategorien: {}, monate: ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"], saison_quellen: [] };

// Anrufergebnisse kommen vom Server (/api/anruf-ergebnisse), Gruppen bestimmen Farbe und Filter
let ERGEBNISSE = [];
const GROUP_TITLES = { offen: "Nicht erreicht", positiv: "Läuft gut", spaeter: "Später", absage: "Absage" };
const NOCHMAL = new Set(["", "nicht_erreicht", "mailbox", "mailbox_nachricht", "chef_nicht_da", "rueckruf", "spaeter", "unterlagen"]);
const resultLabel = (key) => (ERGEBNISSE.find((e) => e.key === key) || {}).label || "";
const resultGroup = (key) => (ERGEBNISSE.find((e) => e.key === key) || {}).gruppe || "";
const WUNSCH_FUNKTIONEN = ["Startseite", "Leistungen", "Speisekarte", "Galerie", "Über uns", "Team", "Kontaktformular",
  "Karte und Anfahrt", "Online-Termin", "Reservierung", "Belegungskalender", "Shop", "Stellenangebote", "Blog oder News",
  "Mehrsprachig", "Bewertungen"];
const INHALTE = ["Logo", "Fotos", "Texte", "Domain", "Hosting"];

const DEFAULT_FILTER = {
  view: "alle", website: "mit", chance: "alle", text: "", kategorien: [], branche: "", ort: "",
  kapital: "0", optimierbar: "0", erreichbar: "0", anruf: "", merk: "", status: "", erreich: "", flags: [], sort: "chance",
  bedarf: "deutlich", pflege: "", kauf: "", note: "", grund: "", ansicht: "liste",
  kreis: null, // Umkreis: {lat, lon, km, name, quelle} mit quelle "heim", "r<id>" oder "punkt"
};

let firmen = [];
const byId = new Map();   // id -> Betrieb, firmen ist dieselbe Menge als Liste
let lastNr = 0;           // letzte bekannte Änderung, siehe /api/firmen?seit=
let shownRows = 0;        // so viele Zeilen zeigt die Liste gerade
const ROWS = 150;
let detailTab = "";
let filter = loadFilter();
let selectedId = null;
let settingsCache = null;
let loaded = false;
let regionen = [];
let heim = null; // Zuhause: {lat, lon, name}
// Auswahl-Modus für mehrere Betriebe: null = aus, sonst die ausgewählten ids
let picked = null;

function loadFilter() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY) || "{}");
    // Bis Version 3.0 gab es Region und Entfernung getrennt, beides steckt jetzt im Umkreis
    delete saved.region; delete saved.km;
    return { ...DEFAULT_FILTER, ...saved };
  } catch { return { ...DEFAULT_FILTER }; }
}
function saveFilter() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(filter)); } catch { /* privates Fenster */ }
}

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
const euro = (v) => (v == null ? "?" : new Intl.NumberFormat("de-DE").format(v) + " €");
const km = (v) => (v == null ? "" : v.toLocaleString("de-DE", { maximumFractionDigits: 1 }) + " km");
const safeUrl = (url) => (/^https?:\/\//i.test(url || "") ? url : "");

async function api(path, options = {}) {
  const init = { ...options };
  if (init.body && typeof init.body !== "string") {
    init.body = JSON.stringify(init.body);
    init.headers = { "Content-Type": "application/json" };
  }
  const resp = await fetch(path, init);
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(data.detail || `Fehler ${resp.status}`);
  return data;
}

let toastTimer;
function toast(text) {
  const el = $("#toast");
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 3500);
}

/* ---------- Hell und dunkel: Standard immer hell, nur die eigene Wahl wird gemerkt ---------- */

function setTheme(dark) {
  if (dark) document.documentElement.dataset.thema = "dunkel";
  else delete document.documentElement.dataset.thema;
  try { localStorage.setItem("scout-thema", dark ? "dunkel" : "hell"); } catch { /* privates Fenster */ }
  $("#btn-thema").setAttribute("aria-pressed", String(dark));
}
$("#btn-thema").setAttribute("aria-pressed", String(document.documentElement.dataset.thema === "dunkel"));
$("#btn-thema").addEventListener("click", () => setTheme(document.documentElement.dataset.thema !== "dunkel"));

/* ---------- Status und Suche ---------- */

let busy = false;
async function refreshStatus() {
  let s;
  try { s = await api("/api/status"); } catch { $("#status").textContent = "Server nicht erreichbar"; return; }
  const a = s.analyse;
  const parts = [`${(a.fertig || 0).toLocaleString("de-DE")} Betriebe geprüft`];
  const waiting = (a.offen || 0) + (a.laeuft || 0);
  if (waiting) {
    const hours = s.tempo ? waiting / s.tempo : 0;
    const left = !hours ? "" : hours < 1 ? `, noch etwa ${Math.max(1, Math.round(hours * 60))} Min.` : `, noch etwa ${Math.round(hours)} Std.`;
    parts.push(`${waiting.toLocaleString("de-DE")} warten auf die Prüfung${left}`);
  }
  const deep = s.tief || {};
  if (deep.offen) parts.push(deep.name ? `genau: ${deep.name} (${deep.schritt})${deep.offen > 1 ? `, noch ${deep.offen - 1}` : ""}` : `${deep.offen} genaue Prüfungen warten`);
  busy = Boolean(waiting || deep.offen);
  $("#news-count").textContent = s.meldungen || "";
  const place = s.heim && s.heim.lat ? { ...s.heim, name: (s.heim_ort || "").replace(/^\d+\s*/, "") || "Zuhause" } : null;
  if (JSON.stringify([s.regionen || [], place]) !== JSON.stringify([regionen, heim])) {
    regionen = s.regionen || []; heim = place;
    fillRegions(); fillCircle();
    if (loaded) render();
  }
  if (a.fehler) parts.push(`${a.fehler} Fehler`);
  if (s.pausiert) parts.push("pausiert");
  const ps = s.pagespeed || {};
  if (s.keys.pagespeed_key && ps.wartet) parts.push(`PageSpeed: ${ps.wartet} offen`);
  const off = [];
  if (!s.keys.pagespeed_key) off.push("PageSpeed");
  if (!s.keys.groq_key) off.push("KI-Texte");
  if (!s.keys.google_key) off.push("Google");
  if (!s.keys.tavily_key) off.push("Websuche");
  if (off.length) parts.push(`aus: ${off.join(", ")}`);
  if (!s.vault_ok) parts.push("Vault fehlt");
  $("#status").textContent = parts.join(" | ");
  $("#btn-pause").textContent = s.pausiert ? "Weiter" : "Pausieren";
  $("#btn-pause").dataset.paused = s.pausiert ? "1" : "";
  if (!$("#radius").dataset.touched) setRadius(s.radius_km);
  $("#btn-search").disabled = s.suche.laeuft;
  const msg = s.suche.meldung || "";
  $("#search-msg").textContent = msg;
  mapSearchState(s.suche.laeuft, msg);
}

function setRadius(value) {
  const select = $("#radius");
  if (![...select.options].some((o) => Number(o.value) === Number(value))) select.add(new Option(`${value} km`, value));
  select.value = String(value);
}
$("#radius").addEventListener("change", (e) => { e.target.dataset.touched = "1"; });

$("#btn-search-toggle").addEventListener("click", (e) => {
  const panel = $("#search");
  panel.hidden = !panel.hidden;
  e.currentTarget.setAttribute("aria-expanded", String(!panel.hidden));
  if (!panel.hidden) $("#start-ort").focus();
});

// Erst den Ort klären, dann suchen. "Neustadt" gibt es über zwanzig Mal
$("#search-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const box = $("#places");
  box.hidden = true;
  try {
    const places = await api(`/api/orte?q=${encodeURIComponent($("#start-ort").value)}`);
    if (!places.length) { toast("Diesen Ort finde ich nicht. Versuch es mit der Postleitzahl."); return; }
    if (places.length === 1) { await startSearch(places[0]); return; }
    box.innerHTML = `<p>Welcher Ort ist gemeint?</p>` + places.map((p, i) =>
      `<button type="button" class="ghost" data-place="${i}">${esc([p.plz, p.name].filter(Boolean).join(" "))}<span class="muted">${esc(p.zusatz)}</span></button>`).join("");
    $$("[data-place]", box).forEach((b) => { b.onclick = () => startSearch(places[Number(b.dataset.place)]); });
    box.hidden = false;
  } catch (err) { toast(err.message); }
});

async function startSearch(place, km = Number($("#radius").value), groups = $$("#search-groups input:checked").map((i) => i.value)) {
  $("#places").hidden = true;
  try {
    await api("/api/suche", { method: "POST", body: { land: place.land || "", start_ort: place.name, lat: place.lat, lon: place.lon, radius_km: km, gruppen: groups } });
    toast(place.land ? `Suche in ganz ${place.land} gestartet` : `Suche rund um ${place.name} gestartet`);
    refreshStatus();
  } catch (err) { toast(err.message); }
}

// Ganze Bundesländer, bei der Ortssuche und auf der Karte
function fillLands() {
  const options = (WISSEN.laender || []).map((l) => `<option>${esc(l)}</option>`).join("");
  $$("[data-land]").forEach((s) => { s.innerHTML = `<option value="">Ganzes Bundesland …</option>${options}`; });
}
$$("[data-land]").forEach((select) => select.addEventListener("change", async () => {
  const land = select.value;
  select.value = "";
  if (!land) return;
  const again = regionen.some((r) => r.land === land);
  if (!confirm(`${again ? "Noch einmal ganz" : "Ganz"} ${land} durchsuchen?\n\nDas Finden dauert ein paar Minuten und bringt zehntausende Betriebe. Die Websites prüft der Scout danach im Hintergrund, das dauert viele Stunden bis Tage. Er fängt in deiner Nähe an und macht nach jedem Neustart weiter.`)) return;
  await startSearch({ land, name: land }, null, select.dataset.land === "karte" ? [] : undefined);
}));

function fillRegions() {
  $("#regions").innerHTML = regionen.length ? `<p class="muted small-text">Schon durchsucht</p>` + regionen.map((r) =>
    `<span class="region"><button type="button" class="ghost small" data-again="${r.id}" title="Nochmal suchen, neue Betriebe kommen dazu">${esc(r.land ? `Ganz ${r.name}` : `${r.name} ${r.radius_km} km`)}</button><button type="button" class="close small-x" data-region-del="${r.id}" aria-label="${esc(r.name)} aus der Liste nehmen" title="Aus der Liste nehmen, die Betriebe bleiben">×</button></span>`).join("") : "";
}
$("#regions").addEventListener("click", async (e) => {
  const again = e.target.closest("[data-again]"), del = e.target.closest("[data-region-del]");
  try {
    if (again) {
      const r = regionen.find((x) => x.id === Number(again.dataset.again));
      if (!r.land) setRadius(r.radius_km);
      await startSearch(r, r.radius_km);
    }
    if (del) { await api(`/api/regionen/${del.dataset.regionDel}`, { method: "DELETE" }); refreshStatus(); }
  } catch (err) { toast(err.message); }
});

/* ---------- Meldungen aus der automatischen Prüfung ---------- */

async function showNews() {
  const list = await api("/api/meldungen");
  $("#news-hint").textContent = list.length ? "Klick auf eine Meldung öffnet den Betrieb."
    : "Noch nichts passiert. Hier steht, wenn eine Website offline geht, schlechter wird oder neu gemacht wurde.";
  $("#news").innerHTML = list.map((m) => `<li class="${m.gelesen ? "" : "neu"}"><button type="button" data-news="${m.id}" data-firma="${m.firma_id}">
    <span class="n-head"><strong>${esc(m.name)}</strong><span class="tag ${m.art === "wieder_da" || m.art === "neu_gemacht" ? "info" : "bad"}">${esc(WISSEN.meldungen[m.art] || m.art)}</span></span>
    <span>${esc(m.text)}</span><span class="muted small-text">${new Date(m.zeit * 1000).toLocaleDateString("de-DE")}</span></button></li>`).join("");
  if (!$("#dlg-news").open) $("#dlg-news").showModal();
}
$("#btn-news").addEventListener("click", () => showNews().catch((err) => toast(err.message)));
$("#news-close").addEventListener("click", () => $("#dlg-news").close());
$("#news-read").addEventListener("click", async () => {
  await api("/api/meldungen/gelesen", { method: "POST", body: {} });
  await showNews();
  refreshStatus();
});
$("#news").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-news]");
  if (!b) return;
  await api("/api/meldungen/gelesen", { method: "POST", body: { id: Number(b.dataset.news) } });
  $("#dlg-news").close();
  refreshStatus();
  showDetail(Number(b.dataset.firma));
});

$("#btn-pause").addEventListener("click", async () => {
  await api($("#btn-pause").dataset.paused ? "/api/weiter" : "/api/pause", { method: "POST" });
  refreshStatus();
});

/* ---------- Daten ---------- */

const detailState = (f) => `${f.analyse_status}|${f.scan_art || ""}|${f.geprueft_am || ""}`;

// Der Server lässt leere Angaben weg, damit auch ein ganzes Bundesland schnell lädt
const EMPTY = { merkliste: "", aussortiert: "", scan_art: "", anruf_ergebnis: "", wiedervorlage: "", website: "", telefon: "", email: "", branche: "", ort: "",
  domain: "", kategorie: "", bedarf_stufe: "", pflege_stufe: "", kauf_stufe: "", kontakte: [], anrufe_anzahl: 0, auftragswert: "", hat_website: false,
  lat: null, lon: null, distanz_km: null, chance: null, note: null };
const profileWindows = {};
function hydrate(f) {
  const full = { ...EMPTY, ...f };
  if (!full.fenster_tage) {
    const key = full.zeitprofil || "allgemein";
    // Ohne Öffnungszeiten gelten die Zeiten der Branche an allen Werktagen. Ein Objekt je Branche reicht für alle
    full.fenster_tage = profileWindows[key] ||= Object.fromEntries([0, 1, 2, 3, 4].map((d) => [d, (WISSEN.zeitprofile || {})[key] || []]));
  }
  return full;
}

let loading = null;
function loadFirmen() {
  loading ??= fetchChanges().finally(() => { loading = null; });
  return loading;
}
async function fetchChanges() {
  let changed = !loaded, r;
  for (;;) {
    try { r = await api(`/api/firmen?seit=${lastNr}`); } catch { return; }
    r.weg.forEach((id) => { changed = byId.delete(id) || changed; });
    r.firmen.forEach((f) => byId.set(f.id, hydrate(f)));
    changed = changed || r.firmen.length > 0;
    lastNr = r.nr;
    if (!r.mehr) break;
    $("#count").textContent = `Lade … ${byId.size} Betriebe`;
  }
  // Nach einer großen Suche entstehen die Einträge nach und nach
  if (r.rest) setTimeout(loadFirmen, 1500);
  if (!changed) return;
  firmen = [...byId.values()];
  loaded = true;
  fillOptions();
  render();
  if (selectedId) {
    const current = byId.get(selectedId);
    // Nicht neu aufbauen, während jemand tippt, sonst ist der Text weg
    const typing = $("#detail").contains(document.activeElement) && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
    if (current && !typing && $("#detail").dataset.state !== detailState(current)) showDetail(selectedId, true);
  }
}

function fillSelect(select, values, current) {
  select.innerHTML = '<option value="">Alle</option>' +
    values.map(([v, n]) => `<option value="${esc(v)}">${esc(v)} (${n})</option>`).join("");
  select.value = values.some(([v]) => v === current) ? current : "";
}

function countBy(list, key) {
  const counts = {};
  list.forEach((f) => { if (f[key]) counts[f[key]] = (counts[f[key]] || 0) + 1; });
  return Object.entries(counts).sort((a, b) => a[0].localeCompare(b[0], "de"));
}

function fillOptions() {
  const base = firmen.filter((f) => websiteMatch(f));
  fillSelect($("#f-branche"), countBy(base, "branche"), filter.branche);
  fillSelect($("#f-ort"), countBy(base, "ort"), filter.ort);
  const cats = Object.keys(CATEGORY_LABELS).filter((k) => base.some((f) => f.kategorie === k));
  $("#f-kategorien").innerHTML = cats.map((k) => {
    const n = base.filter((f) => f.kategorie === k).length;
    return `<label><input type="checkbox" value="${k}" ${filter.kategorien.includes(k) ? "checked" : ""}> ${CATEGORY_LABELS[k]} <span class="n">${n}</span></label>`;
  }).join("") || '<span class="muted">Noch keine Daten</span>';
}

/* ---------- Filter ---------- */

function websiteMatch(f) {
  const hasSite = f.hat_website;
  return filter.website === "alle" || (filter.website === "mit" ? hasSite : !hasSite);
}

function viewMatch(f, view) {
  switch (view) {
    case "gut": return f.merkliste === "gut" && !f.aussortiert;
    case "machen": return f.merkliste === "machen" && !f.aussortiert;
    case "anrufen": return toCall(f);
    case "kontakt": return f.status === "kontaktiert" || f.status === "angebot";
    case "kunde": return f.status === "kunde";
    case "abgelehnt": return f.status === "abgelehnt" && !f.aussortiert;
    case "aussortiert": return Boolean(f.aussortiert) && (!filter.grund || f.aussortiert === filter.grund);
    case "erfolg": return false;
    default: return f.status !== "abgelehnt" && !f.aussortiert;
  }
}

// Anrufliste: gemerkte oder interessante Betriebe mit Telefon, die noch (oder wieder) angerufen werden sollen
function toCall(f) {
  if (["abgelehnt", "kunde", "angebot"].includes(f.status) || f.aussortiert || !f.telefon) return false;
  if (!f.merkliste && !["interessant", "kontaktiert"].includes(f.status)) return false;
  return NOCHMAL.has(f.anruf_ergebnis || "");
}
const due = (f) => !!f.wiedervorlage && new Date(f.wiedervorlage) <= new Date();

const ANRUF_TESTS = {
  offen: (f) => NOCHMAL.has(f.anruf_ergebnis || ""),
  nie: (f) => !f.anrufe_anzahl,
  nochmal: (f) => !!f.anrufe_anzahl && NOCHMAL.has(f.anruf_ergebnis),
  faellig: (f) => due(f),
  positiv: (f) => resultGroup(f.anruf_ergebnis) === "positiv",
  absage: (f) => resultGroup(f.anruf_ergebnis) === "absage",
};

const MERK_TESTS = {
  gut: (f) => f.merkliste === "gut",
  machen: (f) => f.merkliste === "machen",
  beide: (f) => !!f.merkliste,
  auswahl: (f) => !!f.merkliste || f.status === "interessant",
  nein: (f) => !f.merkliste,
};

// Uhrzeit jetzt als (Wochentag ab Montag, Minuten seit Mitternacht), wie die Zeitfenster vom Server
function nowSlot() {
  const d = new Date();
  return [(d.getDay() + 6) % 7, d.getHours() * 60 + d.getMinutes()];
}
const hm = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

// Wie gut der Betrieb gerade erreichbar ist: jetzt im guten Zeitfenster, später heute, geöffnet laut Öffnungszeiten
function reach(f) {
  const [day, min] = nowSlot();
  const windows = (f.fenster_tage || {})[day] || [];
  const current = windows.find(([a, b]) => min >= a && min < b - 10);
  const later = windows.find(([a]) => a > min);
  const hours = f.geoeffnet ? f.geoeffnet[day] || [] : null;
  return {
    jetzt: !!current,
    jetztBis: current ? current[1] : null,
    spaeter: later || null,
    offen: hours ? hours.some(([a, b]) => min >= a && min < b) : null,
  };
}
const ERREICH_TESTS = {
  jetzt: (f) => reach(f).jetzt,
  heute: (f) => { const r = reach(f); return r.jetzt || !!r.spaeter; },
  offen: (f) => reach(f).offen === true,
};

const FLAG_TESTS = {
  telefon: (f) => !!f.telefon,
  email: (f) => !!f.email,
  nomobil: (f) => f.mobil === false,
  nohttps: (f) => f.https === false,
  baukasten: (f) => !!f.baukasten,
  veraltet: (f) => (f.rot || 0) >= 2,
  noformular: (f) => f.formular === false,
  nokarte: (f) => f.hat_website && f.analyse_status === "fertig" && !f.karte,
  shop: (f) => !!f.shop,
  noshop: (f) => f.hat_website && f.analyse_status === "fertig" && !f.shop,
  langsam: (f) => f.speed != null && f.speed < 50,
};

// Luftlinie in km, für den Filter nach Region
function distance(lat1, lon1, lat2, lon2) {
  const rad = Math.PI / 180;
  const a = Math.sin((lat2 - lat1) * rad / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin((lon2 - lon1) * rad / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(a));
}

// Liegt der Betrieb im Bundesland? Einmal gerechnet und gemerkt, sonst ruckelt jeder Filterklick
const areaMemo = new Map();
function inArea(area, f) {
  const key = `${area.land}|${f.id}`;
  let hit = areaMemo.get(key);
  if (hit === undefined) {
    hit = false;
    for (const ring of area.grenze || []) {
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [x1, y1] = ring[i], [x2, y2] = ring[j];
        if ((y1 > f.lat) !== (y2 > f.lat) && f.lon < (x2 - x1) * (f.lat - y1) / (y2 - y1) + x1) hit = !hit;
      }
    }
    areaMemo.set(key, hit);
  }
  return hit;
}

// Ohne Koordinaten (selbst eingetragen) bleibt ein Betrieb in den eigenen Listen sichtbar, sonst geht er verloren
function inCircle(f, view = filter.view) {
  const c = filter.kreis;
  if (!c) return true;
  if (!f.lat) return view !== "alle";
  const area = c.land && regionen.find((r) => r.land === c.land);
  return area ? inArea(area, f) : distance(c.lat, c.lon, f.lat, f.lon) <= c.km;
}

function filtered(view = filter.view, circle = true) {
  const text = filter.text.trim().toLowerCase();
  // In den eigenen Listen (Merkliste, Kontakt …) zählen nur Ansicht, Suche und Umkreis, nicht die übrigen Filter
  if (view !== "alle") return firmen.filter((f) => viewMatch(f, view) && (!text || matchText(f, text)) && (!circle || inCircle(f, view)));
  return firmen.filter((f) => {
    if (!viewMatch(f, view) || !websiteMatch(f)) return false;
    if (filter.chance === "gut" && f.stufe !== "gut") return false;
    if (filter.chance === "mittel" && !["gut", "mittel"].includes(f.stufe)) return false;
    if (text && !matchText(f, text)) return false;
    if (filter.kategorien.length && !filter.kategorien.includes(f.kategorie)) return false;
    if (filter.branche && f.branche !== filter.branche) return false;
    if (filter.ort && f.ort !== filter.ort) return false;
    if (circle && !inCircle(f, view)) return false;
    if ((f.kapital ?? 0) < Number(filter.kapital)) return false;
    if ((f.optimierbar ?? 0) < Number(filter.optimierbar)) return false;
    if ((f.erreichbar ?? 0) < Number(filter.erreichbar)) return false;
    if (filter.anruf && !ANRUF_TESTS[filter.anruf](f)) return false;
    if (filter.merk && !MERK_TESTS[filter.merk](f)) return false;
    if (filter.status && f.status !== filter.status) return false;
    if (filter.erreich && !ERREICH_TESTS[filter.erreich](f)) return false;
    // Noch nicht bewertete Betriebe bleiben drin, sonst verschwinden sie während der Analyse
    if (filter.bedarf && f.bedarf_stufe && NEED_RANK[f.bedarf_stufe] < NEED_RANK[filter.bedarf]) return false;
    if (filter.pflege === "leicht" && f.pflege_stufe !== "leicht") return false;
    if (filter.pflege === "ohne_hoch" && f.pflege_stufe === "hoch") return false;
    if (filter.kauf === "jetzt" && f.kauf_stufe !== "jetzt") return false;
    if (filter.kauf === "geht" && !["jetzt", "geht"].includes(f.kauf_stufe)) return false;
    if (filter.note && f.note != null && f.note > Number(filter.note)) return false;
    return filter.flags.every((flag) => FLAG_TESTS[flag](f));
  });
}

function matchText(f, text) {
  return `${f.name} ${f.branche} ${f.ort} ${f.domain}`.toLowerCase().includes(text);
}

const FILTER_SELECTS = ["kapital", "optimierbar", "erreichbar", "anruf", "merk", "status", "erreich", "bedarf", "pflege", "kauf", "note"];

function applyFilterUI() {
  $$(".segmented[data-filter]").forEach((seg) => {
    const key = seg.dataset.filter;
    $$("button", seg).forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.value === filter[key])));
  });
  $("#f-text").value = filter.text;
  fillCircle();
  FILTER_SELECTS.forEach((k) => { $(`#f-${k}`).value = filter[k]; });
  $$(".filters .chips input").forEach((i) => { i.checked = filter.flags.includes(i.dataset.flag); });
  $("#sort").value = filter.sort;
  $$("#tabs button").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.view === filter.view)));
  $("#filters").classList.toggle("dimmed", filter.view !== "alle");
}

function update(changes) {
  // Wer in der Merkliste einen Filter ändert, will wieder die gefilterte Gesamtliste sehen
  if (!("view" in changes) && Object.keys(changes).some((k) => !["sort", "text", "kreis", "ansicht"].includes(k))) changes.view = "alle";
  Object.assign(filter, changes);
  saveFilter();
  applyFilterUI();
  if ("website" in changes) fillOptions();
  render();
}

$$(".segmented[data-filter]").forEach((seg) => seg.addEventListener("click", (e) => {
  const button = e.target.closest("button[data-value]");
  if (button) update({ [seg.dataset.filter]: button.dataset.value, view: "alle" });
}));
$("#f-text").addEventListener("input", (e) => update({ text: e.target.value }));
$("#f-branche").addEventListener("change", (e) => update({ branche: e.target.value }));
$("#f-ort").addEventListener("change", (e) => update({ ort: e.target.value }));
FILTER_SELECTS.forEach((k) => $(`#f-${k}`).addEventListener("change", (e) => update({ [k]: e.target.value })));
$("#f-kategorien").addEventListener("change", () => update({ kategorien: $$("#f-kategorien input:checked").map((i) => i.value) }));
$$(".filters .chips input").forEach((i) => i.addEventListener("change", () => update({ flags: $$(".filters .chips input:checked").map((x) => x.dataset.flag) })));
$("#sort").addEventListener("change", (e) => update({ sort: e.target.value }));
$("#f-reset").addEventListener("click", () => { filter = { ...DEFAULT_FILTER, ansicht: filter.ansicht }; saveFilter(); applyFilterUI(); fillOptions(); render(); });
// Ein Klick stellt alles fürs Telefonieren ein: ausgewählte Betriebe mit Nummer, noch offen, jetzt gut erreichbar
$("#btn-call-now").addEventListener("click", () => {
  update({ view: "alle", website: "alle", chance: "alle", merk: "auswahl", status: "", anruf: "offen", erreich: "jetzt", bedarf: "", kauf: "", note: "",
    flags: [...new Set([...filter.flags, "telefon"])] });
  const n = filtered().length;
  toast(n ? `${n} Betriebe sind jetzt gut erreichbar` : "Gerade ist niemand gut erreichbar. Probier „Heute noch gut“.");
  if (n) showDetail(sorted(filtered())[0].id);
});

$("#tabs").addEventListener("click", (e) => {
  const tab = e.target.closest("button[data-view]");
  if (tab) { stopPicking(); update({ view: tab.dataset.view, grund: "" }); }
});
$("#btn-filters").addEventListener("click", (e) => {
  const open = $("#filters").classList.toggle("open");
  e.currentTarget.setAttribute("aria-expanded", String(open));
});

/* ---------- Liste ---------- */

const SORTERS = {
  chance: (f) => f.chance, bedarf: (f) => f.bedarf ?? f.score, kapital: (f) => f.kapital,
  erreichbar: (f) => f.erreichbar, distanz_km: (f) => f.distanz_km, preis_bis: (f) => f.preis_bis, name: (f) => f.name,
  kauf: (f) => f.kauf_wert, note: (f) => (f.hat_website ? f.note : 0), pflege: (f) => f.pflege_wert,
};
const ASCENDING = ["distanz_km", "name", "note", "pflege"];

function sorted(list) {
  // In der Anrufliste kommen fällige Rückrufe zuerst, dann wer noch nie angerufen wurde
  if (filter.view === "anrufen") {
    const rank = (f) => (due(f) ? 0 : !f.anrufe_anzahl ? 1 : f.wiedervorlage ? 3 : 2);
    return [...list].sort((a, b) => rank(a) - rank(b) || (a.wiedervorlage || "").localeCompare(b.wiedervorlage || "") || (b.chance ?? 0) - (a.chance ?? 0));
  }
  const get = SORTERS[filter.sort] || SORTERS.chance;
  const dir = ASCENDING.includes(filter.sort) ? 1 : -1;
  return [...list].sort((a, b) => {
    const x = get(a), y = get(b);
    if (x == null && y == null) return 0;
    if (x == null) return 1;
    if (y == null) return -1;
    return (typeof x === "string" ? x.localeCompare(y, "de") : x - y) * dir;
  });
}

function chanceCell(f) {
  if (f.chance == null) return '<span class="pending">offen</span>';
  return `<div class="chance">
    <span class="badge ${f.stufe}" title="${LEVEL_TEXT[f.stufe] || ""}">${f.chance}</span>
    <span class="meter" style="--wert:${f.chance}%" aria-hidden="true"></span>
    <span class="parts" title="Bedarf, Zahlungskraft, Optimierbarkeit, Erreichbarkeit">B<b>${f.bedarf ?? "-"}</b> K<b>${f.kapital ?? "-"}</b> O<b>${f.optimierbar ?? "-"}</b> E<b>${f.erreichbar ?? "-"}</b></span>
  </div>`;
}

// Bedarf, Pflegeaufwand und ob gerade eine gute Kaufzeit für die Branche ist
function fitCell(f) {
  if (!f.bedarf_stufe) return '<span class="pending">offen</span>';
  const kauf = f.kauf_stufe === "jetzt" ? '<span class="sub kauf-jetzt">jetzt gute Zeit</span>'
    : f.kauf_stufe === "geht" ? '<span class="sub">Zeit passt</span>' : '<span class="sub kauf-spaeter">lieber später</span>';
  const note = f.note != null && f.hat_website ? ` · Note ${f.note}` : "";
  return `<div class="fit"><span class="need ${f.bedarf_stufe}">${NEED_LABELS[f.bedarf_stufe]}</span>
    <span class="sub">${esc(CARE_LABELS[f.pflege_stufe] || "")}${note}</span>${kauf}</div>`;
}

// "Keine Website" nur sagen, wenn David selbst nachgesehen hat
function noSiteText(f) {
  if (f.website_quelle === "keine") return "Keine Website";
  if (f.analyse_status !== "fertig") return "wird gesucht";
  return CATEGORY_LABELS[f.kategorie] || "Keine gefunden";
}

function webCell(f) {
  const url = safeUrl(f.website);
  if (!url) return `<span class="noweb">${esc(noSiteText(f))}</span>${f.website_quelle !== "keine" && f.gesucht ? '<span class="sub">im Netz gesucht</span>' : ""}`;
  const label = f.kategorie === "nur_social" || f.kategorie === "fremde_seite" ? CATEGORY_LABELS[f.kategorie] : f.domain;
  return `<a class="weblink" href="${esc(url)}" target="_blank" rel="noopener" data-stop title="${esc(url)}">${esc(label)}<span class="arrow" aria-hidden="true">↗</span></a>
    <span class="sub">${esc([CATEGORY_LABELS[f.kategorie], f.cms].filter(Boolean).join(", "))}</span>`;
}

function tags(f) {
  if (f.analyse_status === "offen" || f.analyse_status === "laeuft") return '<span class="pending">wird analysiert</span>';
  if (f.analyse_status === "fehler") return '<span class="tag bad">Analysefehler</span>';
  const out = [];
  if (f.mobil === false) out.push('<span class="tag bad">nicht mobil</span>');
  if (f.https === false) out.push('<span class="tag bad">kein HTTPS</span>');
  if (f.baukasten) out.push('<span class="tag warn">Baukasten</span>');
  if (f.speed != null && f.speed < 50) out.push(`<span class="tag bad">langsam (${f.speed})</span>`);
  if (f.hat_website && f.formular === false) out.push('<span class="tag">kein Formular</span>');
  if (f.shop) out.push('<span class="tag good">Shop</span>');
  if (f.buchung) out.push('<span class="tag good">Buchung</span>');
  if (!out.length && f.hat_website) out.push('<span class="tag good">solide</span>');
  return out.slice(0, 4).join("");
}

const when = (iso) => {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const day = d.toLocaleDateString("de-DE", { weekday: "short", day: "2-digit", month: "2-digit" });
  return iso.includes("T") ? `${day} ${d.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" })}` : day;
};

function statusCell(f) {
  let html = `<span class="status-pill ${f.status}">${esc(f.aussortiert ? WISSEN.aussortiert[f.aussortiert] || "Aussortiert" : STATUS_LABELS[f.status] || f.status)}</span>`;
  if (f.scan_art) html += '<span class="sub">genaue Prüfung läuft</span>';
  else if (f.ausfall) html += '<span class="sub due">gerade nicht erreichbar</span>';
  if (f.anruf_ergebnis) html += `<span class="call-res ${resultGroup(f.anruf_ergebnis)}">${esc(resultLabel(f.anruf_ergebnis))}</span>`;
  if (filter.erreich || filter.view === "anrufen") {
    const r = reach(f);
    if (r.jetzt) html += `<span class="reach now">jetzt gut bis ${hm(r.jetztBis)}</span>`;
    else if (r.spaeter) html += `<span class="reach later">heute ab ${hm(r.spaeter[0])}</span>`;
    else if (r.offen) html += '<span class="reach later">geöffnet</span>';
  }
  if (f.wiedervorlage) html += `<span class="sub ${due(f) ? "due" : ""}">${due(f) ? "fällig: " : "wieder: "}${esc(when(f.wiedervorlage))}</span>`;
  else if (filter.view === "anrufen" && f.beste_zeit) html += `<span class="sub">${esc(f.beste_zeit)}</span>`;
  else if (f.notiz_pfad) html += '<span class="sub">im Vault</span>';
  return html;
}

function emptyState(view) {
  const texts = {
    gut: ["Merkliste ist leer", "Klick in der Liste auf den Stern, um Betriebe zu merken."],
    machen: ["Noch nichts ausgewählt", "Klick den Stern zweimal oder in den Details auf „Will ich machen“."],
    anrufen: ["Niemand anzurufen", "Hier landen gemerkte Betriebe mit Telefonnummer, bis ein Anruf ein Ergebnis hat."],
    kontakt: ["Noch niemand kontaktiert", "Setz in den Details den Status auf „Kontaktiert“ oder „Angebot“."],
    kunde: ["Noch keine Kunden", "Das kommt noch."],
    abgelehnt: ["Keine Absagen", "Hier stehen Betriebe, die Nein gesagt haben. Was du selbst nicht machen willst, liegt unter „Aussortiert“."],
    aussortiert: ["Nichts aussortiert", "Oben auf „Auswählen“ klicken, Betriebe anhaken und einen Grund wählen."],
  };
  if (!loaded) return "";
  if (filter.kreis && filtered(view, false).length) {
    return `<strong>Niemand in diesem Umkreis</strong>${esc(circleText())} passt kein Betrieb.<br><button type="button" class="ghost" data-kreis-weg>Umkreis aufheben</button>`;
  }
  if (!firmen.length) return '<strong>Noch keine Betriebe</strong>Oben auf „Region suchen“ klicken und einen Ort eingeben.';
  const [title, body] = texts[view] || ["Keine Treffer", "Mit diesen Filtern passt kein Betrieb."];
  const reset = view === "alle" ? '<br><button type="button" class="ghost" data-reset>Filter zurücksetzen</button>' : "";
  return `<strong>${title}</strong>${body}${reset}`;
}

let renderedFor = "";
function render() {
  const success = filter.view === "erfolg";
  $("#erfolg").hidden = !success;
  const onMap = !success && filter.ansicht === "karte";
  $("#more-rows").hidden = true;
  $("#karte").hidden = !onMap;
  $(".table-wrap").hidden = success || onMap;
  $(".sort").hidden = onMap;
  $(".list-head").hidden = success;
  if (success) $("#erfolg").innerHTML = loaded ? erfolgHtml() : "";
  renderReasons();
  renderBulk();
  const list = sorted(filtered());
  const total = filter.view === "alle" ? firmen.filter((f) => websiteMatch(f) && viewMatch(f, "alle")).length : list.length;
  $("#count").textContent = filter.view === "alle" && !onMap ? `${list.length.toLocaleString("de-DE")} von ${total.toLocaleString("de-DE")} Betrieben` : `${list.length.toLocaleString("de-DE")} Betriebe`;
  $$("#tabs button").forEach((b) => {
    const count = $(".count", b);
    if (!count) return;
    const n = b.dataset.view === "alle" ? "" : b.dataset.view === "aussortiert" ? firmen.filter((f) => f.aussortiert).length
      : firmen.filter((f) => viewMatch(f, b.dataset.view)).length;
    count.textContent = n || "";
  });

  if (onMap) { renderMap(list); return; }
  if (!loaded) {
    $("#rows").innerHTML = Array.from({ length: 8 }, () =>
      '<tr class="skeleton"><td></td><td><span style="width:3rem"></span></td><td><span style="width:70%"></span></td><td><span style="width:60%"></span></td><td class="col-fit"><span></span></td><td class="col-tags"><span></span></td><td class="col-price"><span></span></td><td class="col-status"><span></span></td></tr>').join("");
    return;
  }
  const empty = $("#empty");
  empty.hidden = list.length > 0;
  empty.innerHTML = list.length ? "" : emptyState(filter.view);
  // Nur die ersten Zeilen bauen, der Rest kommt beim Weiterblättern. Zehntausende Zeilen hält kein Browser flüssig
  const listKey = JSON.stringify({ ...filter, ansicht: "" });
  if (listKey !== renderedFor) { renderedFor = listKey; shownRows = ROWS; }
  const more = $("#more-rows");
  more.hidden = list.length <= shownRows;
  more.textContent = `${shownRows.toLocaleString("de-DE")} von ${list.length.toLocaleString("de-DE")} gezeigt, weitere laden`;
  $("#rows").innerHTML = list.slice(0, shownRows).map((f) => `
    <tr data-id="${f.id}" tabindex="0" class="${f.id === selectedId ? "active" : ""}">
      <td class="col-star">${picked ? `<input type="checkbox" class="pick" data-pick="${f.id}" data-stop ${picked.has(f.id) ? "checked" : ""} aria-label="${esc(f.name)} auswählen">` : `<button type="button" class="star ${f.merkliste}" data-star="${f.id}" data-stop title="${MERK_TITLE[f.merkliste || ""]}" aria-label="${MERK_TITLE[f.merkliste || ""]}">${f.merkliste ? "★" : "☆"}</button>`}</td>
      <td class="col-chance">${chanceCell(f)}</td>
      <td><span class="name">${esc(f.name)}</span><span class="sub">${esc([f.branche, f.ort, km(f.distanz_km)].filter(Boolean).join(", "))}</span>
        ${f.aussortiert ? `<span class="tag mobile-only">${esc(WISSEN.aussortiert[f.aussortiert] || "")}</span>`
          : f.bedarf_stufe ? `<span class="need ${f.bedarf_stufe} mobile-only">${NEED_LABELS[f.bedarf_stufe]}</span>` : ""}
        ${safeUrl(f.website) ? `<a class="weblink mobile-only" href="${esc(f.website)}" target="_blank" rel="noopener" data-stop>${esc(f.domain)} ↗</a>` : ""}</td>
      <td>${webCell(f)}</td>
      <td class="col-fit">${fitCell(f)}</td>
      <td class="col-tags">${tags(f)}</td>
      <td class="num col-price">${f.preis_von != null ? euro(f.preis_von) + `<span class="sub">bis ${euro(f.preis_bis)}</span>` : ""}</td>
      <td class="col-status">${statusCell(f)}</td>
    </tr>`).join("");
}

$("#more-rows").addEventListener("click", () => { shownRows += ROWS; render(); });
$("#empty").addEventListener("click", (e) => {
  if (e.target.closest("[data-reset]")) $("#f-reset").click();
  if (e.target.closest("[data-kreis-weg]")) update({ kreis: null });
});

/* ---------- Mehrere auswählen: aussortieren, zurückholen, genau prüfen ---------- */

function renderReasons() {
  const box = $("#reasons");
  box.hidden = filter.view !== "aussortiert";
  if (box.hidden) return;
  const n = (key) => firmen.filter((f) => f.aussortiert && (!key || f.aussortiert === key)).length;
  if (filter.grund && !n(filter.grund)) filter.grund = "";
  box.innerHTML = [["", "Alle"], ...Object.entries(WISSEN.aussortiert)].filter(([k]) => !k || n(k)).map(([k, label]) =>
    `<label><input type="radio" name="grund" value="${k}" ${filter.grund === k ? "checked" : ""}> ${esc(label)} <span class="n">${n(k)}</span></label>`).join("");
}
$("#reasons").addEventListener("change", (e) => update({ grund: e.target.value, view: "aussortiert" }));

function renderBulk() {
  const bar = $("#bulk");
  bar.hidden = !picked;
  $("#btn-select").setAttribute("aria-pressed", String(!!picked));
  $("#btn-select").textContent = picked ? "Auswahl beenden" : "Auswählen";
  if (!picked) return;
  const none = picked.size ? "" : "disabled";
  const back = filter.view === "aussortiert";
  const reasons = Object.entries(WISSEN.aussortiert).filter(([k]) => k !== "offen")
    .map(([k, label]) => `<button type="button" class="ghost small" data-bulk="aussortieren" data-grund="${k}" ${none}>${esc(label)}</button>`).join("");
  bar.innerHTML = `<strong>${picked.size} ausgewählt</strong>
    <button type="button" class="link" data-bulk="alle">Alle ${sorted(filtered()).length} in der Liste</button>
    <span class="bulk-group">${back ? `<button type="button" class="small" data-bulk="zurueckholen" ${none}>Zurückholen</button><span class="muted small-text">Grund ändern:</span>` : '<span class="muted small-text">Aussortieren:</span>'}${reasons}</span>
    <button type="button" class="small nur-pc" data-bulk="tief" ${none}>Genau prüfen</button>`;
}
function stopPicking() { picked = null; }
$("#btn-select").addEventListener("click", () => { picked = picked ? null : new Set(); render(); });
$("#bulk").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-bulk]");
  if (!b) return;
  const action = b.dataset.bulk;
  if (action === "alle") {
    const ids = sorted(filtered()).map((f) => f.id);
    picked = ids.every((id) => picked.has(id)) ? new Set() : new Set(ids);
    render();
    return;
  }
  try {
    const r = await api("/api/sammel", { method: "POST", body: { ids: [...picked], aktion: action, grund: b.dataset.grund || "" } });
    toast({ aussortieren: `${r.anzahl} aussortiert: ${WISSEN.aussortiert[b.dataset.grund]}`, zurueckholen: `${r.anzahl} zurückgeholt`,
      tief: r.anzahl ? `${r.anzahl} genaue Prüfungen gestartet, etwa ${Math.max(2, Math.round(r.anzahl * 1.5))} Minuten` : "Keiner davon hat eine eigene Website" }[action]);
    stopPicking();
    await loadFirmen();
    refreshStatus();
  } catch (err) { toast(err.message); }
});

/* ---------- Erfolg ---------- */

function erfolgHtml() {
  const r = erfolgRechnen(firmen, ERGEBNISSE);
  const s = r.summe;
  if (!s.betriebe) {
    return `<h2>Erfolg</h2><p>Noch keine Kontakte eingetragen. Trag bei jedem Betrieb unter „Kontakt“ ein, wie du dich gemeldet hast und was dabei herauskam.
      Dann siehst du hier, ob Besuch, Brief oder Anruf besser funktioniert und welche Branchen wirklich zusagen.</p>`;
  }
  const quote = (x) => (x.betriebe ? `${Math.round(100 * x.positiv / x.betriebe)} %` : "");
  const table = (title, first, rows, name) => `<h3>${title}</h3><div class="table-scroll"><table class="erfolg-table">
    <thead><tr><th>${first}</th><th>Betriebe</th><th>Positiv</th><th>Quote</th><th>Kunden</th><th>Umsatz</th></tr></thead>
    <tbody>${rows.map((x) => `<tr class="${x.betriebe < ERFOLG_AB ? "wenig" : ""}"><td>${esc(name(x.key))}</td><td>${x.betriebe}</td><td>${x.positiv}</td>
      <td>${quote(x)}</td><td>${x.kunden}</td><td>${x.umsatz ? euro(x.umsatz) : ""}</td></tr>`).join("")}</tbody></table></div>`;
  const sure = r.wege.filter((w) => w.betriebe >= ERFOLG_AB && w.key !== "unbekannt");
  const best = [...sure].sort((a, b) => b.positiv / b.betriebe - a.positiv / a.betriebe)[0];
  const verdict = sure.length >= 2 && best.positiv
    ? `Am besten läuft bisher: <strong>${esc(WISSEN.wege[best.key] || best.key)}</strong> mit ${quote(best)} positiven Reaktionen.`
    : `Für eine verlässliche Aussage brauchst du mindestens ${ERFOLG_AB} Betriebe je Weg, und das bei zwei Wegen. Bis dahin sind die Quoten Zufall.`;
  const facts = [["Kontaktiert", s.betriebe], ["Positiv", s.positiv], ["Angebote", s.angebote], ["Kunden", s.kunden], ["Umsatz", s.umsatz ? euro(s.umsatz) : "0 €"]];
  return `<h2>Erfolg</h2>
    <div class="facts five">${facts.map(([k, v]) => `<div class="fact"><span class="k">${k}</span><span class="v">${v}</span></div>`).join("")}</div>
    <p>${verdict}</p>
    ${table("Nach Weg", "Weg", r.wege, (k) => (k === "unbekannt" ? "nicht eingetragen" : WISSEN.wege[k] || k))}
    ${table("Nach Branche", "Branche", r.branchen, (k) => k)}
    ${r.gruende.length ? `<h3>Warum Betriebe absagen</h3><ul>${r.gruende.map(([k, n]) => `<li>${esc(k)}: ${n}</li>`).join("")}</ul>` : ""}
    <p class="muted small-text">Jeder Betrieb zählt pro Weg einmal. Der Erfolg gehört dem Weg, über den die erste positive Reaktion kam.
      Blasse Zeilen haben weniger als ${ERFOLG_AB} Betriebe. Den Auftragswert trägst du beim Kunden unter „Wünsche & Notizen“ ein.</p>`;
}

$("#rows").addEventListener("change", (e) => {
  const box = e.target.closest("[data-pick]");
  if (!box) return;
  const id = Number(box.dataset.pick);
  if (box.checked) picked.add(id); else picked.delete(id);
  renderBulk();
});
$("#rows").addEventListener("click", async (e) => {
  const star = e.target.closest("[data-star]");
  if (star) { await toggleMerk(Number(star.dataset.star)); return; }
  if (e.target.closest("[data-stop]")) return;
  const row = e.target.closest("tr[data-id]");
  if (row) showDetail(Number(row.dataset.id));
});
$("#rows").addEventListener("keydown", (e) => {
  const row = e.target.closest("tr[data-id]");
  if (row && e.target === row && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); showDetail(Number(row.dataset.id)); }
});

async function setMerk(id, value) {
  await api(`/api/firmen/${id}`, { method: "PATCH", body: { merkliste: value } });
  const f = byId.get(id);
  if (f) f.merkliste = value;
  render();
  toast({ "": "Von der Merkliste entfernt", gut: "Auf die Merkliste gesetzt", machen: "Unter „Will ich machen“ gespeichert" }[value]);
}
async function toggleMerk(id) {
  const f = byId.get(id);
  try { await setMerk(id, MERK_NEXT[f?.merkliste || ""]); } catch (err) { toast(err.message); }
  if (selectedId === id) showDetail(id, true);
}

/* ---------- Detailansicht ---------- */

function openDrawer() {
  $("#detail").hidden = false;
  $("#scrim").hidden = false;
}
function closeDetail() {
  selectedId = null;
  history.replaceState(null, "", location.pathname);
  $("#detail").hidden = true;
  $("#scrim").hidden = true;
  render();
}
$("#scrim").addEventListener("click", closeDetail);
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#detail").hidden && !document.querySelector("dialog[open]")) closeDetail(); });

function points(p) {
  const cls = p > 0 ? "plus" : p < 0 ? "minus" : "zero";
  return `<span class="pts ${cls}">${p > 0 ? "+" : ""}${p}</span>`;
}

function ratingHtml(f) {
  const d = f.chance_details;
  if (!d || !d.teile) return "";
  const cards = CRITERIA.map(([key, label, weight, hint]) => {
    const part = d.teile[key];
    const reasons = part.gruende.map((g) => `<li>${points(g.punkte)}<span>${esc(g.text)}</span></li>`).join("");
    return `<section class="criterion" title="${esc(hint)}">
      <header><h4>${label}<span class="weight">${weight} %</span></h4><span class="val">${part.wert}</span></header>
      <ul>${reasons}</ul></section>`;
  }).join("");
  const notes = (d.hinweise || []).map((n) => `<p class="notes">${esc(n)}</p>`).join("");
  return `<div class="score-hero">
      <div class="score-num ${d.stufe}">${d.gesamt}</div>
      <div class="score-text"><strong>${LEVEL_TEXT[d.stufe]}</strong><span>Verkaufschance aus vier Kriterien, gewichtet. Grün ab 60.</span></div>
    </div>
    <div class="criteria">${cards}</div>${notes}`;
}

function contactHtml(f, a) {
  const k = (a && a.kontakt) || {};
  const web = safeUrl(f.website);
  const rows = [
    ["Website", web ? `<a href="${esc(web)}" target="_blank" rel="noopener">${esc(web.replace(/^https?:\/\//, ""))}</a>` : esc(f.website || "keine")],
    ["Telefon", f.telefon ? `<a href="tel:${esc(f.telefon.replace(/[^\d+]/g, ""))}">${esc(f.telefon)}</a>` : ""],
    ["E-Mail", esc(f.email)],
    ["Inhaber", esc(k.inhaber)],
    ["Adresse", esc(f.adresse)],
    ["Google", f.bewertungen ? `${f.bewertung} Sterne, ${f.bewertungen} Bewertungen` : ""],
  ];
  return '<dl class="kv">' + rows.filter(([, v]) => v).map(([t, v]) => `<dt>${t}</dt><dd>${v}</dd>`).join("") + "</dl>";
}

function overviewHtml(a) {
  if (!a || !a.funktionen) return "";
  const fn = a.funktionen, t = a.technik;
  const rows = [
    ["Umfang", `${a.seiten} Seite(n)`], ["Technik", esc(t.cms || "unbekannt")],
    ["Shop", esc(fn.shop || "nein")], ["Karte", esc(fn.karte || "nein")],
    ["Kontaktformular", fn.kontaktformular ? "ja" : "nein"], ["Online-Buchung", esc(fn.buchung || "nein")],
    ["Social Media", esc((fn.social || []).join(", ") || "keine verlinkt")], ["Copyright", t.copyright_jahr || "nicht gefunden"],
  ];
  if (a.pagespeed) {
    const p = a.pagespeed;
    rows.push(["PageSpeed mobil", `Leistung ${p.performance ?? "?"}, SEO ${p.seo ?? "?"}, Barrierefreiheit ${p.accessibility ?? "?"}`]);
  }
  return '<h3>Einordnung</h3><dl class="kv">' + rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("") + "</dl>";
}

// Website-Note je Bereich (Handy, Google, Kunden, Aktualität, Recht, Sicherheit, Barrierefreiheit) und die Befunde dazu
// Wie verlässlich ist das Ergebnis? Schnell gelesen oder im echten Browser gemessen
function scanHtml(f) {
  const a = f.analyse || {};
  const scan = a.scan || {};
  if (!f.website || NO_SITE.includes(f.kategorie)) return "";
  const date = f.geprueft_am ? new Date(f.geprueft_am * 1000).toLocaleDateString("de-DE") : "";
  if (f.scan_art) return `<div class="scan-note"><p><strong>Genaue Prüfung läuft.</strong> Dauert ein bis drei Minuten. Bis dahin siehst du das bisherige Ergebnis.</p></div>`;
  const deep = scan.art === "tief";
  const text = deep
    ? `<strong>Genau geprüft</strong> am ${date}: im echten Browser wie am Handy geöffnet, ${scan.seiten} Seiten gelesen, ${scan.links || 0} Links geprüft${scan.tempo ? `, Ladezeit ${scan.tempo.messungen}-mal gemessen` : ""}.`
    : `<strong>Nur schnell geprüft</strong>${date ? ` am ${date}` : ""}. Punkte mit „vermutet“ sind nicht sicher. Vor Brief, Anruf oder Besuch erst genau prüfen.`;
  return `<div class="scan-note ${deep ? "gut" : ""}"><p>${text}${f.fehler ? `<br><span class="due">${esc(f.fehler)}</span>` : ""}</p>
    <button type="button" class="${deep ? "ghost " : ""}small nur-pc" data-deep>${deep ? "Nochmal genau prüfen" : "Genau prüfen"}</button></div>`;
}

function findingsHtml(a) {
  if (!a || !a.befunde || !a.befunde.length) return "";
  const grades = (a.pruefung || {}).noten;
  const item = (b) => `<li class="${b.stufe}">${esc(b.text)}${b.unsicher ? ' <span class="tag warn">vermutet</span>' : ""}
    ${b.beleg?.length ? `<span class="beleg">${b.beleg.map(esc).join("<br>")}</span>` : ""}
    ${b.tipp && b.stufe !== "gruen" ? `<span class="tipp">So lösen: ${esc(b.tipp)}</span>` : ""}</li>`;
  const byWeight = (x, y) => y.gewicht - x.gewicht;
  if (!grades || !grades.kategorien) return '<h3>Befunde</h3><ul class="findings">' + [...a.befunde].sort(byWeight).map(item).join("") + "</ul>";
  const cats = Object.entries(grades.kategorien).sort((x, y) => x[1].note - y[1].note);
  const bars = cats.map(([key, c]) => {
    const level = c.note >= 80 ? "gut" : c.note >= 55 ? "mittel" : "schwach";
    return `<div class="grade ${level}"><span>${esc(WISSEN.kategorien[key] || key)}</span>
      <span class="meter" style="--wert:${c.note}%"></span><span class="gz">${c.note}</span></div>`;
  }).join("");
  const groups = cats.map(([key, c]) => {
    const list = a.befunde.filter((b) => b.kategorie === key && b.stufe !== "gruen").sort(byWeight);
    if (!list.length) return "";
    return `<details ${c.note < 70 ? "open" : ""}><summary>${esc(WISSEN.kategorien[key] || key)}
      <span class="muted">${list.length} Punkt${list.length === 1 ? "" : "e"}, Note ${c.note}</span></summary>
      <ul class="findings">${list.map(item).join("")}</ul></details>`;
  }).join("");
  const good = a.befunde.filter((b) => b.stufe === "gruen");
  return `<h3>Website-Note: ${grades.gesamt} von 100</h3>
    <p class="muted small-text">Geprüft wie bei einem Website-Audit: Handy und Ladezeit, Google, Inhalte, Recht, Sicherheit, Barrierefreiheit. 100 heißt alles in Ordnung.</p>
    <div class="grades">${bars}</div>
    <div class="cat-findings">${groups}</div>
    ${good.length ? `<h3>Was gut ist</h3><ul class="findings">${good.map(item).join("")}</ul>` : ""}`;
}

function priceHtml(a) {
  const p = a && a.preis;
  if (!p) return "";
  const lines = (p.positionen || []).map((x) => `<li>${esc(x.name)}: ${euro(x.preis)} <span class="muted">(${esc(x.grund)})</span></li>`).join("");
  const care = p.wartung ? `<div class="muted">Optional Wartung ${p.wartung.von} bis ${p.wartung.bis} € im Monat</div>` : "";
  return `<h3>Preisvorschlag</h3><div class="price">
    <div>${esc(p.paket_name)}: ${euro(p.paket_von)} bis ${euro(p.paket_bis)}</div>
    ${lines ? `<ul>${lines}</ul>` : ""}<div class="total">${euro(p.von)} bis ${euro(p.bis)}</div>${care}</div>
    ${compareHtml(p)}`;
}

// Eigener Preis neben üblichen Freelancer- und Agenturpreisen, als Spannen auf einer gemeinsamen Skala
let MARKT_QUELLEN = [];
function compareHtml(p) {
  const c = p.vergleich;
  if (!c) return "";
  const rows = [["Du", [p.von, p.bis], "own"], ["Freelancer üblich", c.freelancer, "free"], ["Agentur üblich", c.agentur, "agency"]];
  const max = Math.max(...rows.map(([, r]) => r[1])) * 1.05;
  const bars = rows.map(([label, [a, b], cls]) => `
    <div class="cmp-row"><span class="cmp-label">${label}</span>
      <span class="cmp-track"><span class="cmp-bar ${cls}" style="left:${(100 * a / max).toFixed(1)}%;width:${Math.max(1.5, 100 * (b - a) / max).toFixed(1)}%"></span></span>
      <span class="cmp-val">${euro(a)} bis ${euro(b)}</span></div>`).join("");
  const sources = MARKT_QUELLEN.map((q) => `<a href="${esc(q.url)}" target="_blank" rel="noopener">${esc(q.name)}</a>`).join(", ");
  return `<h3>Preisvergleich</h3><div class="cmp">
    <p class="cmp-sum">Etwa <strong>${c.guenstiger_als_freelancer} % günstiger</strong> als ein typischer Freelancer und
      <strong>${c.guenstiger_als_agentur} % günstiger</strong> als eine Agentur.</p>
    ${bars}
    <p class="muted small-text">Wartung bei Agenturen meist ${c.wartung_agentur[0]} bis ${c.wartung_agentur[1]} € im Monat, bei dir
      ${p.wartung ? `${p.wartung.von} bis ${p.wartung.bis} €` : "nach Absprache"}. Ein Baukasten kostet ${c.baukasten_monat[0]} bis ${c.baukasten_monat[1]} € im Monat, plus die eigene Zeit.
      ${c.geschaetzt ? "Marktwerte für diese Größe sind geschätzt. " : ""}Marktpreise Deutschland 2026${sources ? `, Quellen: ${sources}` : ""}.</p>
  </div>`;
}

function textsHtml(ki) {
  if (!ki) return "";
  let html = "";
  if (ki.vorschlaege?.length) html += '<h3>Verbesserungsvorschläge</h3><ol class="suggest">' + ki.vorschlaege.map((v) => `<li><strong>${esc(v.titel)}:</strong> ${esc(v.text)}</li>`).join("") + "</ol>";
  if (ki.pitch) html += `<h3>Pitch</h3><p>${esc(ki.pitch)}</p>`;
  if (ki.telefon_leitfaden?.length) html += '<h3>Telefonleitfaden</h3><ul>' + ki.telefon_leitfaden.map((x) => `<li>${esc(x)}</li>`).join("") + "</ul>";
  if (ki.brief_entwurf) {
    html += `<div class="copy-row"><h3>Briefentwurf</h3><button type="button" class="ghost small" data-copy>Kopieren</button></div>
      <pre class="draft" id="draft-brief">${esc(ki.brief_entwurf)}</pre>`;
  }
  html += `<p class="muted">Texte: ${ki.quelle === "textbausteine" ? "Textbausteine" : "KI (" + esc(ki.quelle) + ")"}. Nur Entwürfe, es wird nichts verschickt.</p>`;
  return html;
}

/* ---------- Akquise: welcher Weg, wann, mit welchen Worten ---------- */

const LAW_TEXT = { gruen: "erlaubt", gelb: "nur mit Anlass", rot: "verboten ohne Einwilligung" };

// Kennzahlen oben in der Detailansicht: Bedarf, Note, Pflege, Kaufzeit
function factsHtml(f) {
  const a = f.analyse || {};
  const grades = (a.pruefung || {}).noten;
  const s = f.saison || {}, c = f.pflege || {};
  const facts = [
    ["Bedarf", NEED_LABELS[f.bedarf_stufe] || "offen", f.bedarf_label || "", f.bedarf_stufe],
    ["Website-Note", f.hat_website === false || !grades ? (f.website ? "offen" : "keine Seite") : `${grades.gesamt}/100`, grades ? "100 = alles in Ordnung" : "", ""],
    ["Pflege", c.label || "offen", (c.regelmaessig || []).slice(0, 2).join(", ") || "kaum laufende Änderungen", ""],
    ["Kaufzeit", s.label || "offen", s.beste_monate ? `gut: ${s.beste_monate.join(", ")}` : "", s.stufe],
  ];
  return `<div class="facts">${facts.map(([k, v, sub, cls]) =>
    `<div class="fact ${esc(cls)}"><span class="k">${k}</span><span class="v">${esc(v)}</span>${sub ? `<span class="s">${esc(sub)}</span>` : ""}</div>`).join("")}</div>`;
}

function lookHtml(f) {
  const web = safeUrl(f.website);
  return `<div class="look">
    ${web ? `<a class="button" href="${esc(web)}" target="_blank" rel="noopener">Website ansehen ↗</a>
      <button type="button" class="ghost" id="d-phone" title="Öffnet die Seite in einem schmalen Fenster wie am Handy">Am Handy ansehen</button>` : ""}
    <a class="ghost button" href="kurzcheck.html#id=${f.id}" target="_blank" rel="noopener" title="Zum Ausdrucken für den Besuch oder als Beilage zum Brief">Website-Check drucken</a>
    ${f.beispiel ? `<button type="button" class="ghost" data-prompt title="Kopiert einen fertigen Prompt, mit dem Claude Code eine Beispiel-Website auf deinem PC baut">Claude-Prompt kopieren</button>` : ""}
  </div>`;
}

// Prompt für eine Beispiel-Website. Die Wünsche kommen erst hier dazu, damit sie immer aktuell sind.
function promptText(f) {
  const g = f.gespraech || {};
  const lines = [
    g.wuensche && `Wünsche: ${g.wuensche}`,
    g.stil && `Stil und Vorbilder: ${g.stil}`,
    g.funktionen?.length && `Gewünschte Inhalte: ${g.funktionen.join(", ")}`,
    g.inhalte?.length && `Beim Betrieb schon vorhanden: ${g.inhalte.join(", ")}`,
  ].filter(Boolean).map((x) => `- ${x}`);
  const wishes = lines.length ? `## Wünsche des Betriebs (gehen vor)\n${lines.join("\n")}\n\n` : "";
  return `${f.beispiel.auftrag}\n\n${f.beispiel.kern.replace(`${f.beispiel.marke}\n\n`, () => wishes)}`;
}

function promptHtml(f) {
  if (!f.beispiel) return "";
  return `<h3>Beispiel-Website mit Claude bauen</h3>
    <p class="muted small-text">Der Prompt ist für genau diesen Betrieb geschrieben: Angaben, Mängel, Ziel der Seite und Farbrichtung. Was du unter „Wünsche &amp; Notizen“ einträgst, kommt automatisch dazu.</p>
    <p class="small-text">So geht es: In der Claude-App auf dem PC den Reiter <strong>Code</strong> öffnen, den Ordner <strong>Obsidian DMS</strong> wählen und den Prompt einfügen.
      Claude legt einen eigenen Projektordner an und startet die Website unter localhost. Danach kannst du im selben Chat weiter daran arbeiten.</p>
    <div class="look"><button type="button" data-prompt>Claude-Prompt kopieren</button></div>
    <details class="prompt-view"><summary>Prompt ansehen</summary><pre class="draft" id="d-prompt"></pre></details>`;
}

function bindPrompt(f) {
  $$("[data-prompt]", $("#detail")).forEach((b) => {
    b.onclick = async () => {
      try { await navigator.clipboard.writeText(promptText(f)); toast("Prompt kopiert. Jetzt in Claude im Reiter Code einfügen."); }
      catch { toast("Kopieren ging nicht. Unter „Prompt ansehen“ von Hand markieren."); }
    };
  });
  const view = $(".prompt-view");
  if (view) view.ontoggle = () => { if (view.open) $("#d-prompt").textContent = promptText(f); };
}

function seasonHtml(f) {
  const s = f.saison;
  if (!s || !s.kurve) return "";
  const now = new Date().getMonth();
  const best = new Set(s.beste_monate || []);
  const bars = s.kurve.map((v, i) => `<span class="${best.has(WISSEN.monate[i]) ? "gut" : ""} ${i === now ? "now" : ""}"
    style="height:${Math.max(6, v)}%" title="${WISSEN.monate[i]}: ${v}"></span>`).join("");
  const reasons = (s.gruende || []).map((g) => `<li>${esc(g.text)}</li>`).join("");
  const sources = (WISSEN.saison_quellen || []).map((q) => `<a href="${esc(q.url)}" target="_blank" rel="noopener">${esc(q.name)}</a>`).join(", ");
  return `<h3>Wann der Betrieb kauft: ${esc(s.label)} (${s.wert})</h3>
    <div class="card">
      <div class="curve" aria-label="Kaufbereitschaft über das Jahr">${bars}</div>
      <div class="curve-labels">${WISSEN.monate.map((m) => `<span>${m}</span>`).join("")}</div>
      ${s.argument ? `<p><strong>So ansprechen:</strong> ${esc(s.argument)}</p>` : ""}
      ${s.naechster_guter_monat ? `<p class="muted small-text">Nächste gute Zeit: ab ${esc(s.naechster_guter_monat)}. Wiedervorlage eintragen.</p>` : ""}
      <ul class="small-text muted">${reasons}</ul>
      ${s.jahresende && s.steuer_hinweis ? `<p class="muted small-text">${esc(s.steuer_hinweis)}</p>` : ""}
      ${sources ? `<p class="muted small-text">Grundlage: Saisonzahlen ${sources}.</p>` : ""}
    </div>`;
}

function methodHtml(m, i, best) {
  const steps = m.schritte?.length ? `<h4>Ablauf</h4>${list(m.schritte, "ol")}` : "";
  const script = m.skript?.length ? `<h4>Was du sagst</h4><div class="script">${list(m.skript)}</div>` : "";
  return `<details class="method ${m.key === best ? "best" : ""}" ${m.key === best ? "open" : ""}>
    <summary><span class="rank">${m.key === "mail" ? "!" : i + 1}</span>
      <span class="m-name">${esc(m.name)}<span class="sub">${esc((m.gruende || []).slice(0, 2).join(". "))}</span></span>
      <span class="law ${m.recht}">${LAW_TEXT[m.recht]}</span></summary>
    <p class="law-text">${esc(m.recht_text)}</p>${steps}${script}
  </details>`;
}

function acquisitionHtml(f) {
  const k = f.anruf.akquise;
  const g = f.anruf.leitfaden;
  if (!k) return "";
  const problems = g.probleme.map((p) => `<li><strong>${esc(p.sag)}</strong><span>Folge: ${esc(p.warum)}</span>
    ${p.frage ? `<span class="frage">Frage: „${esc(p.frage)}“</span>` : ""}
    ${p.tipp ? `<span>Lösung: ${esc(p.tipp)}</span>` : ""}</li>`).join("");
  return `
    ${safeUrl(f.website) && f.website_quelle !== "gefunden" ? "" : siteHtml(f)}
    ${scanHtml(f)}
    ${factsHtml(f)}
    ${lookHtml(f)}
    <div class="route"><strong>EMPFOHLENER WEG</strong><p>${esc(k.ablauf)}</p></div>
    <div class="methods">${k.methoden.map((m, i) => methodHtml(m, i, k.empfehlung)).join("")}</div>

    <h3>Das Problem verkaufen</h3>
    <p class="muted small-text">Nicht die Website verkaufen, sondern zeigen, was dem Betrieb gerade fehlt. Problem nennen, Folge erklären, mit einer Frage den Betrieb selbst darauf kommen lassen.</p>
    <div class="guide">
      <details open><summary>Was auf genau dieser Seite nicht stimmt</summary>
        ${problems ? `<ul class="issues">${problems}</ul>` : '<p class="muted">Keine großen Mängel gefunden. Eher fragen, was sich der Betrieb wünscht.</p>'}</details>
      ${g.branche_gruende?.length ? `<details open><summary>Warum die Branche online sein muss</summary>${list(g.branche_gruende)}</details>` : ""}
      ${g.rechnung ? `<details open><summary>Rechnet sich das?</summary><p>${esc(g.rechnung)}</p></details>` : ""}
    </div>

    ${promptHtml(f)}

    ${seasonHtml(f)}

    <div class="copy-row"><h3>Brief zum Ausdrucken</h3><button type="button" class="ghost small" id="copy-letter">Kopieren</button></div>
    <pre class="draft" id="d-letter">${esc(k.brief)}</pre>
    <p class="muted small-text">Nur ein Entwurf, es wird nichts verschickt. Kontaktzeile und Absender in den Einstellungen eintragen.
      ${k.mail_erlaubt ? `E-Mail ist erlaubt seit ${esc(k.mail_erlaubt)}.` : "Per E-Mail erst schreiben, wenn der Betrieb Ja gesagt hat."}</p>`;
}

function bindAcquisition(f) {
  bindPrompt(f);
  const phone = $("#d-phone");
  if (phone) phone.onclick = () => window.open(f.website, "scout-handy", "popup,width=400,height=840");
  const copy = $("#copy-letter");
  if (copy) copy.onclick = async () => {
    try { await navigator.clipboard.writeText(f.anruf.akquise.brief); toast("Brief kopiert"); } catch { toast("Kopieren ging nicht"); }
  };
}

/* ---------- Anruf vorbereiten und Ergebnis speichern ---------- */

const telHref = (tel) => "tel:" + String(tel).replace(/[^\d+]/g, "");
const list = (items, tag = "ul") => `<${tag}>${items.map((x) => `<li>${esc(x)}</li>`).join("")}</${tag}>`;

function callHtml(f) {
  const { zeit: z, leitfaden: g } = f.anruf;
  const talk = f.gespraech || {};
  const rows = [
    ["Ansprechpartner", esc(g.ansprechpartner || "unbekannt, nach Inhaber fragen")],
    ["Beste Tage", esc(z.tage.join(", "))],
    ["Uhrzeit", esc(z.fenster.join(" oder "))],
    ["Nächster Termin", z.naechster ? `<strong>${esc(z.naechster)}</strong>` : ""],
    ["Lieber nicht", esc(z.vermeiden)],
  ];
  const hours = z.oeffnungszeiten.length
    ? `${list(z.oeffnungszeiten)}<p class="muted small-text">Quelle: ${esc(z.oeffnungszeiten_quelle)}</p>`
    : '<p class="muted small-text">Nicht bekannt. Auf der Website nachsehen und hier eintragen, dann passt die Zeit genauer.</p>';
  const groups = Object.keys(GROUP_TITLES).map((group) => `
    <div class="res-group"><span class="res-title">${GROUP_TITLES[group]}</span><div class="res-chips">
      ${ERGEBNISSE.filter((e) => e.gruppe === group).map((e) =>
        `<button type="button" class="res ${group}" data-res="${e.key}" aria-pressed="false">${esc(e.label)}</button>`).join("")}
    </div></div>`).join("");
  const calls = (f.anrufe || []).map((c, i) => `
    <li><span class="call-when">${esc(when(c.zeit))}</span><span class="tag">${esc(WISSEN.wege[c.weg || "telefon"] || "Anruf")}</span>
      <span class="call-res ${resultGroup(c.ergebnis)}">${esc(resultLabel(c.ergebnis))}</span>
      ${c.notiz ? `<span class="call-note">${esc(c.notiz)}</span>` : ""}
      ${c.wiedervorlage ? `<span class="muted">wieder melden: ${esc(when(c.wiedervorlage))}</span>` : ""}
      <button type="button" class="close small-x" data-del-call="${i}" aria-label="Eintrag löschen">×</button></li>`).reverse().join("");
  const objections = g.einwaende.map((e) => `<dt>„${esc(e.satz)}“</dt><dd>${esc(e.antwort)}</dd>`).join("");
  const issues = g.probleme.map((p) => `<li><strong>${esc(p.sag)}</strong><span>Folge: ${esc(p.warum)}</span>
    ${p.frage ? `<span class="frage">Frage: „${esc(p.frage)}“</span>` : ""}</li>`).join("");
  return `
    <div class="call-card">
      <div class="call-main">
        ${f.telefon ? `<a class="button call-btn" href="${esc(telHref(f.telefon))}">Anrufen: ${esc(f.telefon)}</a>` : '<p class="muted">Keine Telefonnummer bekannt.</p>'}
        <dl class="kv">${rows.filter(([, v]) => v).map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("")}</dl>
      </div>
      <div class="call-hours">
        <h4>Öffnungszeiten</h4>${hours}
        <input id="d-hours" placeholder="z. B. Mo-Fr 9-18, Sa 9-13" value="${esc(talk.oeffnungszeiten || "")}" aria-label="Öffnungszeiten selbst eintragen">
      </div>
      <p class="call-hints">${z.hinweise.map(esc).join(" ")}</p>
    </div>

    <h3>Kontakt eintragen</h3>
    <div class="ways" role="group" aria-label="Weg">${Object.entries(WISSEN.wege).map(([k, v]) =>
      `<button type="button" class="ghost small" data-way="${k}" aria-pressed="${k === "telefon"}">${esc(v)}</button>`).join("")}</div>
    <div class="results">${groups}</div>
    <div class="call-form">
      <label>Notiz zum Kontakt <textarea id="call-note" placeholder="Was wurde gesagt? Mit wem gesprochen?"></textarea></label>
      <div class="again">
        <label>Wieder melden am <input type="datetime-local" id="call-again"></label>
        ${z.naechster_iso ? `<button type="button" class="ghost small" id="call-next">Nächster guter Termin</button>` : ""}
      </div>
      <button type="button" id="call-save" disabled>Ergebnis wählen</button>
    </div>
    ${talk.mail_erlaubt ? `<p class="ok-line">E-Mail erlaubt seit ${esc(talk.mail_erlaubt)}. Jetzt darf die Mail raus.</p>` : ""}
    ${calls ? `<h3>Kontaktverlauf</h3><ol class="calls">${calls}</ol>` : ""}

    <div class="copy-row"><h3>Spickzettel</h3><button type="button" class="ghost small" id="copy-guide">Kopieren</button></div>
    <div class="guide">
      <details open><summary>1. Einstieg</summary>${list(g.einstieg, "ol")}</details>
      <details open><summary>2. Was mir aufgefallen ist</summary>
        ${issues ? `<ul class="issues">${issues}</ul>` : '<p class="muted">Keine großen Mängel gefunden. Eher fragen, was sich der Betrieb wünscht.</p>'}
        ${g.weitere_probleme.length ? `<p class="muted small-text">Falls nachgefragt wird: ${esc(g.weitere_probleme.join(" "))}</p>` : ""}</details>
      <details open><summary>3. Was ich verbessern würde</summary>${list(g.verbesserungen)}</details>
      <details open><summary>4. Preis</summary><p>${esc(g.paket)}: <strong>${esc(g.preis)}</strong>. Entwurf der Startseite vorher kostenlos.</p>
        ${g.preis_vergleich ? `<p class="muted">${esc(g.preis_vergleich)}${g.guenstiger != null ? ` Du liegst etwa ${g.guenstiger} % unter einem typischen Freelancer.` : ""}</p>` : ""}</details>
      <details><summary>5. Fragen an den Betrieb</summary>${list(g.fragen)}</details>
      ${g.branche_gruende?.length ? `<details><summary>Warum die Branche online sein muss</summary>${list(g.branche_gruende)}</details>` : ""}
      ${g.rechnung ? `<details><summary>Rechnet sich das?</summary><p>${esc(g.rechnung)}</p></details>` : ""}
      <details><summary>6. Wenn der Betrieb sagt …</summary><dl class="objections">${objections}</dl></details>
      <details open><summary>7. Abschluss</summary>${list(g.abschluss)}</details>
      <details><summary>Tipps</summary>${list(g.tipps)}</details>
    </div>`;
}

function bindCall(f) {
  const panel = $("#detail");
  let choice = "", way = "telefon";
  $$("[data-way]", panel).forEach((b) => {
    b.onclick = () => { way = b.dataset.way; $$("[data-way]", panel).forEach((x) => x.setAttribute("aria-pressed", String(x === b))); };
  });
  $$("[data-res]", panel).forEach((b) => {
    b.onclick = () => {
      choice = b.dataset.res;
      $$("[data-res]", panel).forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      const save = $("#call-save");
      save.disabled = false;
      save.textContent = `Speichern: ${resultLabel(choice)}`;
      // Bei "nochmal anrufen" gleich den nächsten guten Termin vorschlagen
      if (NOCHMAL.has(choice) && !$("#call-again").value && f.anruf.zeit.naechster_iso) $("#call-again").value = f.anruf.zeit.naechster_iso;
    };
  });
  const next = $("#call-next");
  if (next) next.onclick = () => { $("#call-again").value = f.anruf.zeit.naechster_iso; };
  $("#call-save").onclick = async () => {
    try {
      await api(`/api/firmen/${f.id}/anruf`, { method: "POST", body: { ergebnis: choice, weg: way, notiz: $("#call-note").value, wiedervorlage: $("#call-again").value } });
      toast(`Gespeichert: ${resultLabel(choice)}`);
      await loadFirmen();
      showDetail(f.id, true);
    } catch (err) { toast(err.message); }
  };
  $$("[data-del-call]", panel).forEach((b) => {
    b.onclick = async () => {
      if (!confirm("Diesen Eintrag aus dem Verlauf löschen?")) return;
      await api(`/api/firmen/${f.id}/anruf/${b.dataset.delCall}`, { method: "DELETE" });
      await loadFirmen();
      showDetail(f.id, true);
    };
  });
  $("#d-hours").onchange = async (e) => {
    await saveTalk(f.id, { oeffnungszeiten: e.target.value.trim() });
    showDetail(f.id, true);
  };
  $("#copy-guide").onclick = async () => {
    try { await navigator.clipboard.writeText(f.anruf.text); toast("Spickzettel kopiert"); } catch { toast("Kopieren ging nicht"); }
  };
}

let openFirma = null;
async function saveTalk(id, changes) {
  // Sofort übernehmen, damit der Claude-Prompt die neuen Wünsche schon enthält
  if (openFirma?.id === id) openFirma.gespraech = { ...(openFirma.gespraech || {}), ...changes };
  try {
    await api(`/api/firmen/${id}`, { method: "PATCH", body: { gespraech: changes } });
    toast("Gespeichert");
  } catch (err) { toast(err.message); }
}

/* ---------- Wünsche und Notizen ---------- */

function chipsHtml(name, options, chosen) {
  return `<div class="chips" data-gchips="${name}">${options.map((o) =>
    `<label><input type="checkbox" value="${esc(o)}" ${(chosen || []).includes(o) ? "checked" : ""}> ${esc(o)}</label>`).join("")}</div>`;
}

function wishesHtml(f) {
  const g = f.gespraech || {};
  const input = (key, label, placeholder = "") =>
    `<label class="field">${label}<input data-g="${key}" value="${esc(g[key] || "")}" placeholder="${esc(placeholder)}"></label>`;
  const area = (key, label, placeholder = "") =>
    `<label class="field">${label}<textarea data-g="${key}" placeholder="${esc(placeholder)}">${esc(g[key] || "")}</textarea></label>`;
  return `
    <p class="muted small-text">Alles hier wird beim Verlassen eines Feldes gespeichert.</p>
    <div class="wish-grid">
      ${input("ansprechpartner", "Ansprechpartner", f.anruf.leitfaden.ansprechpartner || "Name, Rolle")}
      ${input("durchwahl", "Direkte Nummer oder Mail", "falls anders als oben")}
    </div>
    ${area("wuensche", "Wünsche zur Website", "Was soll die Seite können? Was stört an der alten?")}
    <fieldset class="field"><legend>Gewünschte Seiten und Funktionen</legend>${chipsHtml("funktionen", WUNSCH_FUNKTIONEN, g.funktionen)}</fieldset>
    ${area("stil", "Stil und Vorbilder", "Farben, Seiten die gefallen, was auf keinen Fall")}
    <fieldset class="field"><legend>Was ist schon da</legend>${chipsHtml("inhalte", INHALTE, g.inhalte)}</fieldset>
    <div class="wish-grid">
      ${input("budget", "Budget", "z. B. bis 2.000 €")}
      ${input("zeitrahmen", "Zeitrahmen", "z. B. bis zur Saison im April")}
      ${f.status === "kunde" || g.auftragswert ? input("auftragswert", "Auftragswert in €", "für die Erfolgsmessung, z. B. 1.200") : ""}
    </div>
    ${input("naechster_schritt", "Nächster Schritt", "z. B. Entwurf schicken, Termin vor Ort")}
    <label class="inline-check"><input type="checkbox" data-gbool="mail_erlaubt" ${g.mail_erlaubt ? "checked" : ""}>
      Darf per E-Mail kontaktiert werden${g.mail_erlaubt ? ` (seit ${esc(g.mail_erlaubt)})` : ""}</label>
    <h3>Allgemeine Notiz</h3>
    <textarea id="d-notiz" placeholder="z. B. Sohn macht gerade Instagram, Chef ist vormittags auf dem Hof">${esc(f.notiz || "")}</textarea>`;
}

function bindWishes(f) {
  const panel = $("#detail");
  $$("[data-g]", panel).forEach((el) => { el.onchange = () => saveTalk(f.id, { [el.dataset.g]: el.value.trim() }); });
  $$("[data-gchips]", panel).forEach((box) => {
    box.onchange = () => saveTalk(f.id, { [box.dataset.gchips]: $$("input:checked", box).map((i) => i.value) });
  });
  $$("[data-gbool]", panel).forEach((el) => {
    el.onchange = async () => {
      await saveTalk(f.id, { [el.dataset.gbool]: el.checked ? new Date().toLocaleDateString("de-DE") : "" });
      await loadFirmen();
      showDetail(f.id, true);
    };
  });
}

// Der Betrieb nach diesem in der aktuell gefilterten und sortierten Liste
function nextId(id) {
  const ids = sorted(filtered()).map((f) => f.id);
  const i = ids.indexOf(id);
  return i >= 0 && i + 1 < ids.length ? ids[i + 1] : null;
}

/* ---------- Welche Website gehört dazu? ---------- */

const googleUrl = (f) => `https://www.google.com/search?q=${encodeURIComponent([f.name, f.ort].filter(Boolean).join(" "))}`;

function siteHtml(f) {
  const s = f.website_suche || {};
  const web = safeUrl(f.website);
  let text;
  if (f.website_quelle === "keine") text = "<strong>Keine Website.</strong> Das hast du selbst nachgesehen.";
  else if (f.website_quelle === "eigene") text = "<strong>Adresse von dir eingetragen.</strong>";
  else if (f.website_quelle === "gefunden") text = `<strong>Der Scout hat die Website im Netz gefunden${s.sicher ? "" : ", aber nicht ganz sicher"}.</strong> Beleg: ${esc(s.beleg)}.${s.vorher ? ` Vorher stand hier ${esc(s.vorher)}.` : ""}`;
  else if (web) text = "Adresse aus einem Firmenverzeichnis.";
  else if (s.wege) text = `<strong>Keine Website gefunden.</strong> Nachgesehen: ${esc(s.wege.join(", "))}${s.adressen ? ` (${s.adressen} ausprobiert)` : ""}. Eine Garantie ist das nicht, wirf vor dem ersten Kontakt kurz einen Blick auf Google.`;
  else text = "Die Suche nach einer Website läuft noch.";
  return `<div class="site-box"><p>${text}</p>
    <div class="look"><a class="ghost button" href="${esc(googleUrl(f))}" target="_blank" rel="noopener">Bei Google nachsehen ↗</a>
      ${web || f.website_quelle === "keine" ? "" : '<button type="button" class="ghost nur-pc" data-site-none>Stimmt, hat keine</button>'}</div>
    <form class="site-form nur-pc" data-site-form><label>${web ? "Falsche Adresse? Richtige eintragen" : "Website gefunden? Hier eintragen"}
      <input name="website" inputmode="url" autocomplete="off" placeholder="zum Beispiel hof-muster.de" value="${esc(web ? f.website : "")}"></label>
      <button type="submit" class="ghost">Speichern</button></form></div>`;
}

function bindSite(f) {
  const save = async (website, text) => {
    try {
      await api(`/api/firmen/${f.id}`, { method: "PATCH", body: { website } });
      toast(text);
      await loadFirmen();
      showDetail(f.id, true);
      refreshStatus();
    } catch (err) { toast(err.message); }
  };
  $$("[data-site-none]", $("#detail")).forEach((b) => { b.onclick = () => save("", "Gespeichert: hat keine Website"); });
  $$("[data-site-form]", $("#detail")).forEach((form) => {
    form.onsubmit = (e) => {
      e.preventDefault();
      const value = form.elements.website.value.trim();
      if (!value) { toast("Gib eine Adresse ein oder wähle „Stimmt, hat keine“."); return; }
      save(value, "Gespeichert, die Website wird jetzt geprüft");
    };
  });
}

async function showDetail(id, keepScroll = false) {
  selectedId = id;
  const panel = $("#detail");
  const scroll = panel.scrollTop;
  let f;
  try { f = await api(`/api/firmen/${id}`); } catch (err) { toast(err.message); return; }
  openFirma = f;
  const a = f.analyse;
  const done = f.analyse_status === "fertig";
  const merk = f.merkliste || "";
  panel.dataset.state = detailState(f);
  // Beim Öffnen: wer schon gemerkt ist, will meist anrufen. Beim Neuladen bleibt der Reiter.
  if (!keepScroll || !detailTab) detailTab = (f.anrufe || []).length ? "anruf" : "akquise";
  const tab = detailTab;
  const web = safeUrl(f.website);
  const shotUrl = (name) => `/screenshots/${encodeURIComponent(name)}?v=${Math.round(f.geprueft_am || f.geaendert)}`;
  const deepShots = f.screenshot && (a?.scan || {}).art === "tief";
  const shot = f.screenshot ? `<a href="${shotUrl(f.screenshot)}" target="_blank" rel="noopener"><img class="shot" src="${shotUrl(f.screenshot)}" alt="Website am Handy" loading="lazy"></a>` : "";
  const wide = deepShots ? `<a href="${shotUrl(f.screenshot.replace(".jpg", "-pc.jpg"))}" target="_blank" rel="noopener"><img class="shot wide" src="${shotUrl(f.screenshot.replace(".jpg", "-pc.jpg"))}" alt="Website am Computer" loading="lazy"></a>` : "";
  const state = { offen: "Analyse wartet …", laeuft: "Wird gerade analysiert …", fehler: "Analyse fehlgeschlagen: " + esc(f.fehler) }[f.analyse_status] || "";
  panel.innerHTML = `
    <div class="d-head">
      <div class="d-title">
        <div><h2>${esc(f.name)}</h2>
          <p class="d-meta">${esc([f.branche, f.ort, km(f.distanz_km), f.kategorie_name].filter(Boolean).join(", "))}</p></div>
        <button type="button" class="close" id="d-close" aria-label="Schließen">×</button>
      </div>
      <div class="d-actions">
        <button type="button" class="ghost ${merk === "gut" ? "on-gut" : ""}" data-merk="gut">${merk === "gut" ? "★ Gemerkt" : "☆ Merken"}</button>
        <button type="button" class="ghost ${merk === "machen" ? "on-machen" : ""}" data-merk="machen">Will ich machen</button>
        ${nextId(id) ? '<button type="button" class="ghost" id="d-next" title="Nächster Betrieb in der Liste">Nächster ›</button>' : ""}
        <select id="d-status" aria-label="Status">${Object.entries(STATUS_LABELS).map(([k, v]) => `<option value="${k}" ${k === f.status ? "selected" : ""}>${v}</option>`).join("")}</select>
        <select id="d-out" aria-label="Aussortieren" class="${f.aussortiert ? "on" : ""}">
          <option value="">${f.aussortiert ? "Zurückholen" : "Aussortieren …"}</option>
          ${Object.entries(WISSEN.aussortiert).filter(([k]) => k !== "offen" || f.aussortiert === "offen").map(([k, v]) => `<option value="${k}" ${k === f.aussortiert ? "selected" : ""}>${esc(v)}</option>`).join("")}</select>
      </div>
      <div class="d-tabs" role="tablist" aria-label="Bereiche">
        ${[["akquise", "Akquise"], ["anruf", "Kontakt"], ["analyse", "Analyse"], ["wuensche", "Wünsche & Notizen"]].map(([k, v]) =>
          `<button type="button" role="tab" data-dtab="${k}" aria-selected="${k === tab}">${v}</button>`).join("")}
      </div>
    </div>
    ${state ? `<p class="pending">${state}</p>` : ""}
    <section data-dpanel="akquise" ${tab === "akquise" ? "" : "hidden"}>${acquisitionHtml(f)}</section>
    <section data-dpanel="anruf" ${tab === "anruf" ? "" : "hidden"}>${callHtml(f)}</section>
    <section data-dpanel="wuensche" ${tab === "wuensche" ? "" : "hidden"}>${wishesHtml(f)}</section>
    <section data-dpanel="analyse" ${tab === "analyse" ? "" : "hidden"}>
      ${siteHtml(f)}
      ${scanHtml(f)}
      ${done ? ratingHtml(f) : ""}
      <h3>Kontakt</h3>
      <div class="top-grid"><div>${contactHtml(f, a)}${wide}</div>${shot}</div>
      ${done ? overviewHtml(a) + findingsHtml(a) + priceHtml(a) + textsHtml(f.ki) : ""}
    </section>
    <div class="d-foot">
      <button type="button" id="d-lead" ${done ? "" : "disabled"}>${f.notiz_pfad ? "Notiz im Vault öffnen" : "Lead in Obsidian anlegen"}</button>
      <button type="button" class="ghost" id="d-claude" ${done ? "" : "disabled"}>An Claude übergeben</button>
      <button type="button" class="ghost" id="d-ki" ${done ? "" : "disabled"}>KI-Texte schreiben</button>
      ${(a?.scan || {}).art === "tief" ? "" : '<button type="button" class="ghost" id="d-re">Schnell neu prüfen</button>'}
      <button type="button" class="danger-ghost" id="d-del">Löschen</button>
    </div>`;
  openDrawer();
  // Direktlink auf den Betrieb, z. B. für Lesezeichen oder aus der Vault-Notiz
  history.replaceState(null, "", `#firma=${id}`);
  panel.scrollTop = keepScroll ? scroll : 0;
  if (!keepScroll) panel.focus();
  render();

  $("#d-close").onclick = closeDetail;
  const next = $("#d-next");
  if (next) next.onclick = () => { const n = nextId(id); detailTab = ""; if (n) showDetail(n); };
  $$("[data-merk]", panel).forEach((b) => {
    b.onclick = async () => {
      const value = merk === b.dataset.merk ? "" : b.dataset.merk;
      try { await setMerk(id, value); showDetail(id, true); } catch (err) { toast(err.message); }
    };
  });
  $("#d-status").onchange = async (e) => {
    await api(`/api/firmen/${id}`, { method: "PATCH", body: { status: e.target.value } });
    toast("Status gespeichert");
    loadFirmen();
  };
  $("#d-out").onchange = async (e) => {
    const reason = e.target.value;
    try {
      await api(`/api/firmen/${id}`, { method: "PATCH", body: { aussortiert: reason } });
      toast(reason ? `Aussortiert: ${WISSEN.aussortiert[reason]}` : "Wieder in der Liste");
      await loadFirmen();
      showDetail(id, true);
    } catch (err) { toast(err.message); }
  };
  $$("[data-deep]", panel).forEach((b) => {
    b.onclick = async () => {
      b.disabled = true;
      try { await api(`/api/firmen/${id}/genau-pruefen`, { method: "POST" }); toast("Genaue Prüfung gestartet"); await refreshStatus(); await loadFirmen(); }
      catch (err) { toast(err.message); b.disabled = false; }
    };
  });
  $("#d-notiz").onchange = async (e) => {
    await api(`/api/firmen/${id}`, { method: "PATCH", body: { notiz: e.target.value } });
    toast("Notiz gespeichert");
  };
  $$("[data-dtab]", panel).forEach((b) => {
    b.onclick = () => {
      detailTab = b.dataset.dtab;
      $$("[data-dtab]", panel).forEach((x) => x.setAttribute("aria-selected", String(x === b)));
      $$("[data-dpanel]", panel).forEach((p) => { p.hidden = p.dataset.dpanel !== detailTab; });
    };
  });
  bindSite(f);
  bindAcquisition(f);
  bindCall(f);
  bindWishes(f);
  $("#d-lead").onclick = () => makeLead(id, false);
  $("#d-claude").onclick = () => makeLead(id, true);
  $("#d-ki").onclick = async (e) => {
    e.target.disabled = true;
    e.target.textContent = "Schreibe …";
    try { await api(`/api/firmen/${id}/ki`, { method: "POST" }); toast("KI-Texte erstellt"); showDetail(id, true); }
    catch (err) { toast(err.message); e.target.disabled = false; e.target.textContent = "KI-Texte schreiben"; }
  };
  if ($("#d-re")) $("#d-re").onclick = async () => {
    await api(`/api/firmen/${id}/neu-analysieren`, { method: "POST" });
    toast("Wird neu analysiert");
    loadFirmen();
  };
  $("#d-del").onclick = async () => {
    if (!confirm(`„${f.name}“ aus der Liste löschen? Eine Notiz im Vault bleibt erhalten.`)) return;
    await api(`/api/firmen/${id}`, { method: "DELETE" });
    closeDetail();
    loadFirmen();
  };
  const copy = $("[data-copy]", panel);
  if (copy) copy.onclick = async () => { await navigator.clipboard.writeText($("#draft-brief").textContent); toast("Brief kopiert"); };
}

async function makeLead(id, claude) {
  try {
    const r = await api(`/api/firmen/${id}/lead`, { method: "POST", body: { claude } });
    if (claude) toast("An Claude übergeben. In Claude Code „Analysiere die Leads“ schreiben.");
    else toast(r.neu ? "Notiz im Vault angelegt" : "Notiz gibt es schon, wird geöffnet");
    if (!claude) window.location.href = r.obsidian;
    loadFirmen();
    showDetail(id, true);
  } catch (err) { toast(err.message); }
}

/* ---------- Einstellungen ---------- */

function priceTable(prices) {
  const rows = [];
  for (const [key, p] of Object.entries(prices.pakete)) {
    rows.push(`<tr><td>${esc(p.name)}</td><td><input type="number" min="0" step="50" data-p="pakete.${key}.von" value="${p.von}"></td>
      <td><input type="number" min="0" step="50" data-p="pakete.${key}.bis" value="${p.bis}"></td></tr>`);
  }
  for (const [key, p] of Object.entries(prices.extras)) {
    rows.push(`<tr><td>${esc(p.name)}</td><td><input type="number" min="0" step="10" data-p="extras.${key}.preis" value="${p.preis}"></td><td></td></tr>`);
  }
  rows.push(`<tr><td>Wartung im Monat</td><td><input type="number" min="0" data-p="wartung_monat.von" value="${prices.wartung_monat.von}"></td>
    <td><input type="number" min="0" data-p="wartung_monat.bis" value="${prices.wartung_monat.bis}"></td></tr>`);
  return "<tr><th>Position</th><th>von / Preis</th><th>bis</th></tr>" + rows.join("");
}

$("#btn-settings").addEventListener("click", async () => {
  settingsCache = await api("/api/einstellungen");
  const form = $("#settings-form");
  for (const name of ["vault_path", "tavily_key", "google_key", "pagespeed_key", "groq_key", "max_seiten_crawl", "mein_name", "vorstellung", "mein_voller_name", "brief_ort", "kontakt_zeile", "heim_ort", "auto_pruefung_tage"]) form.elements[name].value = settingsCache[name] ?? "";
  form.elements.pagespeed_aktiv.checked = !!settingsCache.pagespeed_aktiv;
  form.elements.ausschluss_marken.checked = !!settingsCache.ausschluss_marken;
  form.elements.tief_automatisch.checked = !!settingsCache.tief_automatisch;
  form.elements.branchen.value = (settingsCache.branchen || []).join("\n");
  $("#price-table").innerHTML = priceTable(settingsCache.preise);
  $("#dlg-settings").showModal();
});
$("#settings-cancel").addEventListener("click", () => $("#dlg-settings").close());

$("#settings-form").addEventListener("submit", async () => {
  const form = $("#settings-form");
  const prices = structuredClone(settingsCache.preise);
  $$("[data-p]", form).forEach((input) => {
    const path = input.dataset.p.split(".");
    let obj = prices;
    path.slice(0, -1).forEach((k) => { obj = obj[k]; });
    obj[path.at(-1)] = Number(input.value);
  });
  try {
    await api("/api/einstellungen", {
      method: "POST",
      body: {
        vault_path: form.elements.vault_path.value.trim(),
        tavily_key: form.elements.tavily_key.value.trim(),
        google_key: form.elements.google_key.value.trim(),
        pagespeed_key: form.elements.pagespeed_key.value.trim(),
        groq_key: form.elements.groq_key.value.trim(),
        max_seiten_crawl: Number(form.elements.max_seiten_crawl.value) || 10,
        mein_name: form.elements.mein_name.value.trim(),
        vorstellung: form.elements.vorstellung.value.trim(),
        mein_voller_name: form.elements.mein_voller_name.value.trim(),
        brief_ort: form.elements.brief_ort.value.trim(),
        kontakt_zeile: form.elements.kontakt_zeile.value.trim(),
        heim_ort: form.elements.heim_ort.value.trim(),
        auto_pruefung_tage: Number(form.elements.auto_pruefung_tage.value),
        tief_automatisch: form.elements.tief_automatisch.checked,
        pagespeed_aktiv: form.elements.pagespeed_aktiv.checked,
        ausschluss_marken: form.elements.ausschluss_marken.checked,
        branchen: form.elements.branchen.value.split("\n").map((x) => x.trim()).filter(Boolean),
        preise: prices,
      },
    });
    toast("Gespeichert");
    loadFirmen();
    refreshStatus();
  } catch (err) { toast(err.message); }
});

/* ---------- Firma eintragen ---------- */

$("#btn-add").addEventListener("click", () => { $("#add-form").reset(); $("#dlg-add").showModal(); });
$("#add-cancel").addEventListener("click", () => $("#dlg-add").close());
$("#add-form").addEventListener("submit", async () => {
  const data = Object.fromEntries(new FormData($("#add-form")));
  try {
    const r = await api("/api/firmen", { method: "POST", body: data });
    toast(r.neu ? "Eingetragen, Analyse startet" : "Gab es schon, wird aktualisiert");
    loadFirmen();
  } catch (err) { toast(err.message); }
});

/* ---------- Start ---------- */

// Erst wenn auch karte.js da ist, das braucht die Funktionen von hier und umgekehrt
document.addEventListener("DOMContentLoaded", () => {
  if (!$("#tabs")) return; // online ohne gültigen Link steht hier nur ein Hinweis
  applyFilterUI();
  render();
  refreshStatus();
  const knowledge = api("/api/wissen").then((r) => {
    WISSEN = { ...WISSEN, ...r };
    $("#search-groups").innerHTML = Object.entries(WISSEN.gruppen).map(([k, v]) => `<label><input type="checkbox" value="${k}"> ${esc(v)}</label>`).join("");
    fillLands();
  }).catch(() => {});
  api("/api/marktpreise").then((r) => { MARKT_QUELLEN = r.quellen; }).catch(() => {});
  api("/api/anruf-ergebnisse").then((r) => { ERGEBNISSE = r; }).catch(() => {}).finally(async () => {
    await knowledge;
    await loadFirmen();
    const linked = /^#firma=(\d+)(?:&tab=(\w+))?/.exec(location.hash);
    if (linked) {
      await showDetail(Number(linked[1]));
      if (linked[2]) $(`[data-dtab="${linked[2]}"]`)?.click();
    }
    // Lesezeichen http://127.0.0.1:8820/#jetzt-anrufen startet direkt mit dem Telefonieren
    else if (location.hash === "#jetzt-anrufen") $("#btn-call-now").click();
  });
  setInterval(refreshStatus, 4000);
  // Erreichbarkeit hängt von der Uhrzeit ab, deshalb jede Minute neu filtern
  setInterval(() => { if (filter.erreich || filter.view === "anrufen") render(); }, 60000);
  // Liste nur auffrischen, wenn gerade etwas analysiert wird, sonst springt sie beim Lesen
  let wasBusy = false;
  setInterval(() => { if (busy || wasBusy) loadFirmen(); wasBusy = busy; }, 8000);
});
