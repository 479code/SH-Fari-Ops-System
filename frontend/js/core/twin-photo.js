/**
 * twin-photo.js — the "real station" view: the station's own photo with live
 * pump labels pinned to its dispensers, and an underground strip beneath it
 * showing every tank at its real calculated level, the latest dip marker and
 * which pumps draw from it. Same data-* hooks as the other twin views, so
 * bindHotspotClicks() handles clicks unchanged.
 */
import { html, raw } from "./dom.js";
import { number } from "./format.js";
import { tankInteriorSvg, tankMetrics } from "./twin.js";

function tankStatus(m) {
  if (!m) return ["Not available", "warn"];
  if (m.dip === null) return ["Dip reading needed", "warn"];
  if (m.stale) return ["Dip needs refresh", "warn"];
  if (m.bad) return ["Above tolerance", "bad"];
  return ["Within tolerance", "ok"];
}

export function photoTwinMarkup(config, { pumps, tanks, tankRows, readings = [], stationName = "" }) {
  const slots = config.photoPumps ?? [];
  const pumpLabels = pumps.slice(0, slots.length).map((p, i) => {
    const s = slots[i];
    const r = readings.find((x) => x.pumpName === p.name);
    const value = r?.netSales != null ? `${number(r.netSales)} L` : "—";
    const lift = s.lift ?? 0;
    return html`<button type="button" class="asset-label photo-pump ${String(p.productCode).toLowerCase()}" data-pump-id="${p.id}" style="left:${s.x}%;top:${s.y - lift}%;--stem:${(lift * 941) / 1672}cqw"><span class="label-name">${p.name} · ${p.productCode}</span><span class="label-value">${value}</span>${r ? "" : html`<small>No reading today</small>`}</button>`;
  });

  const tankCards = tanks.map((t) => {
    const row = tankRows.get(t.id);
    const m = row ? tankMetrics(row) : null;
    const [status, sev] = tankStatus(m);
    const feeds = pumps.filter((p) => p.tankId === t.id).map((p) => p.name);
    return html`<button type="button" class="photo-tank ${String(t.productCode).toLowerCase()}" data-tank-code="${t.productCode}" data-tank-id="${t.id}">
      <span class="photo-tank-body">${row ? tankInteriorSvg(t.productCode, row, `photo-${t.id}`) : raw('<span class="unknown-tank">No data</span>')}</span>
      <span class="photo-tank-info">
        <span class="label-name">${t.productCode} · ${t.name}</span>
        <span class="label-value">${m ? `${number(m.system)} L` : "—"}</span>
        <span class="reading-line"><span>Latest dip</span><b>${m && m.dip !== null ? `${number(m.dip)} L` : "—"}</b></span>
        <span class="variance-label ${sev}">${status}</span>
        <span class="photo-tank-feeds">${feeds.length ? `Feeds ${feeds.join(", ")}` : "No pump linked"}</span>
      </span>
    </button>`;
  });

  return html`<div class="photo-twin">
    <div class="photo-scene"><img src="${config.photo}" alt="${stationName} — station photo">${pumpLabels}</div>
    <div class="photo-ground">
      <div class="photo-ground-title">Underground tanks</div>
      <div class="photo-tanks" style="--n:${Math.max(tanks.length, 1)}">${tankCards.length ? tankCards : html`<div class="hint">No tanks registered for this station.</div>`}</div>
    </div>
  </div>`;
}
