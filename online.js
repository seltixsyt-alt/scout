/* Webseiten Scout online: liest die verschlüsselten Daten (daten.bin) und spielt dem Scout den Server vor.
   Der Schlüssel steht nur im Link hinter #k=, geht nie an GitHub und wird auf dem Gerät gemerkt.
   Änderungen unterwegs (Status, Notiz, Merkliste, Gespräch, Anrufe) bleiben auf diesem Gerät. */
(() => {
  "use strict";
  const KEY_STORE = "scout-online-schluessel";
  const CHANGES = "scout-online-aenderungen";
  const realFetch = window.fetch.bind(window);

  // Schlüssel aus dem Link übernehmen und sofort aus der Adresse entfernen
  const parts = location.hash.slice(1).split("&").filter(Boolean);
  const keyPart = parts.find((p) => p.startsWith("k="));
  if (keyPart) {
    try { localStorage.setItem(KEY_STORE, keyPart.slice(2)); } catch (e) { /* privater Modus */ }
    const rest = parts.filter((p) => p !== keyPart).join("&");
    history.replaceState(null, "", location.pathname + location.search + (rest ? "#" + rest : ""));
  }
  // Knöpfe, die den PC brauchen, blendet style.css damit aus
  document.documentElement.dataset.online = "1";
  const keyText = keyPart ? keyPart.slice(2) : (() => { try { return localStorage.getItem(KEY_STORE); } catch (e) { return null; } })();

  const b64u = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));

  async function decrypt() {
    if (!keyText) throw new Error("kein-schluessel");
    const resp = await realFetch("daten.bin", { cache: "no-cache" });
    if (!resp.ok) throw new Error("keine-daten");
    const buf = new Uint8Array(await resp.arrayBuffer());
    const key = await crypto.subtle.importKey("raw", b64u(keyText), "AES-GCM", false, ["decrypt"]);
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: buf.slice(0, 12) }, key, buf.slice(12));
    const stream = new Blob([plain]).stream().pipeThrough(new DecompressionStream("deflate"));
    return JSON.parse(await new Response(stream).text());
  }

  const ready = decrypt();
  ready.catch((err) => {
    const show = () => {
      const msg = err.message === "kein-schluessel"
        ? "Dieser Link ist unvollständig. Öffne den Scout bitte über den vollständigen Link mit #k= am Ende."
        : "Die Daten ließen sich nicht öffnen. Prüfe, ob der Link vollständig ist, oder lade die Seite neu.";
      document.body.innerHTML = "";
      const box = document.createElement("main");
      box.className = "online-sperre";
      const h = document.createElement("h1");
      h.textContent = "Scout";
      const p = document.createElement("p");
      p.textContent = msg;
      box.append(h, p);
      document.body.append(box);
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", show); else show();
  });

  // ---------- Änderungen auf diesem Gerät ----------
  const loadChanges = () => { try { return JSON.parse(localStorage.getItem(CHANGES) || "{}"); } catch (e) { return {}; } };
  const saveChanges = (c) => { try { localStorage.setItem(CHANGES, JSON.stringify(c)); } catch (e) { /* voll */ } };

  const FIELDS = ["status", "notiz", "merkliste", "wiedervorlage", "aussortiert"];

  // Wie _sort_out() im Server: Der Status zieht beim Aussortieren und Zurückholen mit
  function sortOut(data, id, ch, reason) {
    const f = merged(data, id);
    ch.aussortiert = reason;
    if (reason) {
      if (["neu", "interessant"].includes(f.status)) {
        ch.gespraech = { ...(ch.gespraech || {}), status_vorher: f.status };
        ch.status = "abgelehnt";
      }
    } else if (f.status === "abgelehnt") {
      const rule = (data.anruf_ergebnisse || []).find((r) => r.key === f.anruf_ergebnis);
      if (!rule || rule.status !== "abgelehnt") ch.status = (f.gespraech || {}).status_vorher || "neu";
    }
  }

  function merged(data, id) {
    const base = data.details[id];
    if (!base) return null;
    const ch = loadChanges()[id] || {};
    const f = JSON.parse(JSON.stringify(base));
    for (const k of FIELDS) if (ch[k] !== undefined) f[k] = ch[k];
    if (ch.gespraech) f.gespraech = { ...(f.gespraech || {}), ...ch.gespraech };
    if (ch.anrufe && ch.anrufe.length) {
      f.anrufe = [...(f.anrufe || []), ...ch.anrufe];
      f.anruf_ergebnis = ch.anrufe[ch.anrufe.length - 1].ergebnis;
    }
    return f;
  }

  function summary(data, s) {
    const f = merged(data, s.id);
    if (!f) return s;
    return { ...s, status: f.status, merkliste: f.merkliste, aussortiert: f.aussortiert || "",
      kontakte: (f.anrufe || []).map((c) => ({ zeit: c.zeit, ergebnis: c.ergebnis, weg: c.weg || "telefon" })),
      auftragswert: (f.gespraech || {}).auftragswert || "", wiedervorlage: f.wiedervorlage || "",
      anruf_ergebnis: f.anruf_ergebnis || "", anrufe_anzahl: (f.anrufe || []).length,
      mail_erlaubt: Boolean((f.gespraech || {}).mail_erlaubt) };
  }

  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const nurAmPc = () => json({ detail: "Online nur zum Ansehen. Suchen, Scans, KI und Einstellungen laufen am PC." }, 403);

  const READ = "scout-online-gelesen";
  const loadRead = () => { try { return new Set(JSON.parse(localStorage.getItem(READ) || "[]")); } catch (e) { return new Set(); } };
  const news = (data) => { const read = loadRead(); return (data.meldungen || []).map((x) => ({ ...x, gelesen: x.gelesen || read.has(x.id) ? 1 : 0 })); };

  // Orte ohne Internet-Dienst: die Mitte aller Betriebe eines Ortes, dazu Zuhause und die Regionen
  const plain = (s) => (s || "").toLowerCase().replace(/^\d+\s*/, "").trim();
  function towns(data) {
    const out = {};
    data.firmen.forEach((f) => {
      if (!f.lat || !f.ort) return;
      const t = out[plain(f.ort)] || (out[plain(f.ort)] = { name: f.ort, lat: 0, lon: 0, n: 0, plz: "" });
      t.lat += f.lat; t.lon += f.lon; t.n += 1;
      t.plz = t.plz || (/\b\d{5}\b/.exec(f.adresse || "") || [""])[0];
    });
    const list = Object.values(out).map((t) => ({ name: t.name, plz: t.plz, zusatz: "", lat: t.lat / t.n, lon: t.lon / t.n }));
    return [...list, ...(data.status.regionen || []).filter((r) => !out[plain(r.name)]).map((r) => ({ name: r.name, plz: "", zusatz: "", lat: r.lat, lon: r.lon }))];
  }
  function findTowns(data, query) {
    const q = plain(query), plz = (/^\d{4,5}/.exec(query.trim()) || [""])[0];
    const hits = towns(data).filter((t) => (q ? plain(t.name).includes(q) : plz && t.plz.startsWith(plz)));
    const exact = hits.filter((t) => plain(t.name) === q);
    return (exact.length ? exact : hits).slice(0, 6);
  }
  function nearestTown(data, lat, lon) {
    const away = (f) => (f.lat - lat) ** 2 + ((f.lon - lon) * Math.cos(lat * Math.PI / 180)) ** 2;
    const f = data.firmen.filter((x) => x.lat && x.ort).sort((a, b) => away(a) - away(b))[0];
    return f && Math.sqrt(away(f)) * 111 < 5 ? f.ort : "";
  }

  async function handle(path, method, body, data, query) {
    const m = /^\/api\/firmen\/(\d+)(?:\/(anruf)(?:\/(\d+))?)?$/.exec(path);
    if (method === "GET") {
      // Immer alles: online ist es eine Auswahl, und Änderungen auf diesem Gerät sollen sofort sichtbar sein
      if (path === "/api/firmen") return json({ nr: 0, mehr: false, rest: 0, weg: [], firmen: data.firmen.map((s) => summary(data, s)) });
      if (m && !m[2]) { const f = merged(data, m[1]); return f ? json(f) : json({ detail: "Nicht gefunden" }, 404); }
      if (path === "/api/status") return json({ ...data.status, meldungen: news(data).filter((m) => !m.gelesen).length });
      if (path === "/api/orte") return json(findTowns(data, query.get("q") || ""));
      if (path === "/api/ort") return json({ name: nearestTown(data, Number(query.get("lat")), Number(query.get("lon"))) });
      if (path === "/api/meldungen") return json(news(data));
      const fixed = { "/api/wissen": "wissen", "/api/marktpreise": "marktpreise", "/api/anruf-ergebnisse": "anruf_ergebnisse", "/api/einstellungen": "einstellungen" }[path];
      if (fixed) return json(data[fixed]);
      return json({ detail: "Nicht gefunden" }, 404);
    }
    if (method === "POST" && path === "/api/meldungen/gelesen") {
      const read = loadRead();
      (body.id ? [body.id] : (data.meldungen || []).map((x) => x.id)).forEach((x) => read.add(x));
      try { localStorage.setItem(READ, JSON.stringify([...read])); } catch (e) { /* voll */ }
      return json({ ok: true });
    }
    if (path === "/api/fokus") return json({ ok: true }); // geprüft wird am PC
    if (method === "POST" && path === "/api/sammel" && ["aussortieren", "zurueckholen"].includes(body.aktion)) {
      const all = loadChanges();
      const ids = body.ids.map(String).filter((x) => data.details[x]);
      ids.forEach((x) => { all[x] = all[x] || {}; sortOut(data, x, all[x], body.aktion === "aussortieren" ? body.grund : ""); all[x].geaendert = new Date().toISOString(); });
      saveChanges(all);
      return json({ anzahl: ids.length });
    }
    if (!m || !data.details[m[1]]) return nurAmPc();
    const id = m[1];
    const all = loadChanges();
    const ch = all[id] || (all[id] = {});
    if (method === "PATCH" && !m[2] && body.website !== undefined) return nurAmPc();
    if (method === "PATCH" && !m[2]) {
      for (const k of FIELDS) if (body[k] !== undefined) ch[k] = body[k];
      if (body.aussortiert !== undefined) sortOut(data, id, ch, body.aussortiert);
      else if (body.status && body.status !== "abgelehnt") ch.aussortiert = "";
      if (body.gespraech) ch.gespraech = { ...(ch.gespraech || {}), ...body.gespraech };
      ch.geaendert = new Date().toISOString();
      saveChanges(all);
      return json(summary(data, data.firmen.find((s) => String(s.id) === id) || { id: Number(id) }));
    }
    if (method === "POST" && m[2] && m[3] === undefined) {
      const now = new Date();
      const pad = (n) => String(n).padStart(2, "0");
      const zeit = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}`;
      const entry = { zeit, ergebnis: body.ergebnis, weg: body.weg || "telefon", notiz: (body.notiz || "").trim(), wiedervorlage: body.wiedervorlage || "", unterwegs: true };
      ch.anrufe = [...(ch.anrufe || []), entry];
      ch.wiedervorlage = entry.wiedervorlage;
      const rule = (data.anruf_ergebnisse || []).find((r) => r.key === body.ergebnis);
      const current = merged(data, id);
      if (rule && rule.status && current.status !== "kunde") ch.status = rule.status;
      if (body.ergebnis === "mail_erlaubt" && !(current.gespraech || {}).mail_erlaubt) {
        ch.gespraech = { ...(ch.gespraech || {}), mail_erlaubt: `${pad(now.getDate())}.${pad(now.getMonth() + 1)}.${now.getFullYear()}` };
      }
      ch.geaendert = now.toISOString();
      saveChanges(all);
      return json(merged(data, id));
    }
    if (method === "DELETE" && m[2] && m[3] !== undefined) {
      const baseCount = (data.details[id].anrufe || []).length;
      const local = Number(m[3]) - baseCount;
      if (local < 0 || !ch.anrufe || local >= ch.anrufe.length) {
        return json({ detail: "Hier lassen sich nur Anrufe löschen, die du unterwegs eingetragen hast." }, 400);
      }
      ch.anrufe.splice(local, 1);
      saveChanges(all);
      return json(merged(data, id));
    }
    return nurAmPc();
  }

  window.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url, location.href);
    if (url.origin !== location.origin || !url.pathname.startsWith("/api/")) return realFetch(input, init);
    const data = await ready;
    let body = {};
    if (init.body) { try { body = JSON.parse(init.body); } catch (e) { body = {}; } }
    return handle(url.pathname, (init.method || "GET").toUpperCase(), body, data, url.searchParams);
  };

  // Kurz-Check-Seite: fertiges HTML aus den Daten einsetzen
  window.scoutKurzcheck = async (id) => {
    const data = await ready;
    const page = data.kurzcheck[id];
    document.open();
    document.write(page || "<p>Für diesen Betrieb gibt es keinen Website-Check.</p>");
    document.close();
    const btn = document.querySelector(".drucken");
    if (btn) btn.addEventListener("click", () => window.print());
  };

  // Stand der Daten und Hinweis zu Änderungen in die Kopfzeile
  document.addEventListener("DOMContentLoaded", async () => {
    const data = await ready.catch(() => null);
    const brand = document.querySelector(".brand");
    if (!data || !brand) return;
    const p = document.createElement("p");
    p.className = "online-stand";
    p.textContent = `Stand ${data.stand}${data.gesamt > data.firmen.length ? `, ${data.firmen.length} von ${data.gesamt.toLocaleString("de-DE")} Betrieben` : ""}`;
    p.title = "Online sind deine Listen und die Betriebe mit der besten Chance. Änderungen von unterwegs (Status, Notizen, Anrufe) bleiben auf diesem Gerät.";
    brand.append(p);
  });
})();
