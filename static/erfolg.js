"use strict";
/* Erfolgsmessung: Welcher Weg und welche Branche führen zu Aufträgen?
   Rechnet nur mit der Liste der Betriebe, deshalb funktioniert sie auch in der Online-Fassung.

   So wird gezählt:
   - Ein Betrieb zählt pro Weg einmal, egal wie oft du ihn angerufen hast.
   - Ein Erfolg gehört dem Weg, über den die erste positive Reaktion kam (Interesse, Entwurf, Termin ...).
   - Aussortierte Betriebe ohne Kontakt zählen nicht, sie haben ja nie Nein gesagt. */

const EURO = (value) => {
  const text = String(value ?? "").replace(/[^\d,.]/g, "").replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", ".");
  return Number.parseFloat(text) || 0;
};

function erfolgRechnen(firmen, ergebnisse) {
  const group = Object.fromEntries(ergebnisse.map((e) => [e.key, e.gruppe]));
  const label = Object.fromEntries(ergebnisse.map((e) => [e.key, e.label]));
  const row = () => ({ betriebe: 0, kontakte: 0, positiv: 0, kunden: 0, umsatz: 0, absagen: 0 });
  const wege = {}, branchen = {}, gruende = {}, summe = { ...row(), angebote: 0 };
  const add = (table, key) => (table[key] ||= row());

  for (const f of firmen) {
    const list = f.kontakte || [];
    const active = ["kontaktiert", "angebot", "kunde"].includes(f.status);
    if (!list.length && !active) continue;
    const good = list.find((k) => group[k.ergebnis] === "positiv");
    const customer = f.status === "kunde";
    const offer = customer || f.status === "angebot" || list.some((k) => k.ergebnis === "angebot");
    const last = list[list.length - 1];
    const refused = !customer && last && group[last.ergebnis] === "absage";
    const value = customer ? EURO(f.auftragswert) : 0;
    // Status von Hand gesetzt, aber kein Kontakt eingetragen: zählt mit, der Weg ist aber unbekannt
    const credit = good?.weg || last?.weg || "unbekannt";
    const positive = Boolean(good) || offer;

    for (const key of new Set(list.length ? list.map((k) => k.weg) : ["unbekannt"])) {
      const w = add(wege, key);
      w.betriebe += 1;
      w.kontakte += list.filter((k) => k.weg === key).length;
      if (key !== credit) continue;
      w.positiv += positive;
      w.kunden += customer;
      w.umsatz += value;
      w.absagen += Boolean(refused);
    }
    for (const target of [add(branchen, f.branche || "ohne Branche"), summe]) {
      target.betriebe += 1;
      target.kontakte += list.length;
      target.positiv += positive;
      target.kunden += customer;
      target.umsatz += value;
      target.absagen += Boolean(refused);
    }
    summe.angebote += offer;
    if (refused) gruende[label[last.ergebnis]] = (gruende[label[last.ergebnis]] || 0) + 1;
  }
  const order = (table) => Object.entries(table).map(([key, v]) => ({ key, ...v }))
    .sort((a, b) => b.kunden - a.kunden || b.positiv / b.betriebe - a.positiv / a.betriebe || b.betriebe - a.betriebe);
  return { summe, wege: order(wege), branchen: order(branchen), gruende: Object.entries(gruende).sort((a, b) => b[1] - a[1]) };
}

// Unter zehn Betrieben ist eine Quote Zufall. Das steht dann auch so da
const ERFOLG_AB = 10;

if (typeof module !== "undefined") module.exports = { erfolgRechnen, EURO, ERFOLG_AB };
