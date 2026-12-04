// Läser data/activities.json (som GitHub Actions uppdaterar) och ritar upp sidan.

const PB_ORDER = [
  ["1K", "1 km"], ["1 mile", "1 mile"], ["5K", "5 km"], ["10K", "10 km"],
  ["Half-Marathon", "Halvmaraton"], ["Marathon", "Maraton"],
];
const WEEKS = 16;
const LATEST = 12;

const $ = (id) => document.getElementById(id);
const nf1 = new Intl.NumberFormat("sv-SE", { maximumFractionDigits: 1, minimumFractionDigits: 1 });
const nf0 = new Intl.NumberFormat("sv-SE", { maximumFractionDigits: 0 });

// Strava ger lokal starttid med ett "Z" på slutet. Vi läser den som lokal tid.
const localDate = (s) => new Date(s.slice(0, 19));
const km = (m) => m / 1000;

function fmtDuration(sec) {
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = Math.round(sec % 60);
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}
function fmtPace(secPerKm) {
  if (!isFinite(secPerKm)) return "–";
  const m = Math.floor(secPerKm / 60), s = Math.round(secPerKm % 60);
  return s === 60 ? `${m + 1}:00` : `${m}:${String(s).padStart(2, "0")}`;
}
function fmtDate(d, opts = { day: "numeric", month: "short", year: "numeric" }) {
  return d.toLocaleDateString("sv-SE", opts);
}
function startOfWeek(d) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); // måndag
  return x;
}
function isoWeek(d) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  return Math.ceil(((t - Date.UTC(t.getUTCFullYear(), 0, 1)) / 86400000 + 1) / 7);
}
const sum = (arr, f) => arr.reduce((a, x) => a + f(x), 0);

function renderStats(runs, now) {
  const year = runs.filter((r) => r.d.getFullYear() === now.getFullYear());
  const month = year.filter((r) => r.d.getMonth() === now.getMonth());
  const week = runs.filter((r) => r.d >= startOfWeek(now));
  const last30 = runs.filter((r) => now - r.d <= 30 * 86400000);

  $("km-year").textContent = nf0.format(km(sum(year, (r) => r.distance_m)));
  $("km-year-label").textContent = `km under ${now.getFullYear()}`;
  $("km-week").textContent = nf1.format(km(sum(week, (r) => r.distance_m)));
  $("km-month").textContent = nf0.format(km(sum(month, (r) => r.distance_m)));
  $("runs-year").textContent = year.length;
  const dist30 = km(sum(last30, (r) => r.distance_m));
  $("pace-30").textContent = dist30 ? `${fmtPace(sum(last30, (r) => r.moving_s) / dist30)} /km` : "–";
}

function renderWeekChart(runs, now) {
  const first = startOfWeek(now);
  first.setDate(first.getDate() - 7 * (WEEKS - 1));
  const weeks = Array.from({ length: WEEKS }, (_, i) => {
    const start = new Date(first); start.setDate(first.getDate() + 7 * i);
    const end = new Date(start); end.setDate(start.getDate() + 7);
    const inWeek = runs.filter((r) => r.d >= start && r.d < end);
    return { start, week: isoWeek(start), km: km(sum(inWeek, (r) => r.distance_m)), count: inWeek.length };
  });

  const W = 960, H = 260, padL = 36, padB = 28, padT = 18;
  const maxKm = Math.max(10, ...weeks.map((w) => w.km));
  const step = maxKm > 60 ? 20 : 10;
  const top = Math.ceil(maxKm / step) * step;
  const y = (v) => padT + (H - padT - padB) * (1 - v / top);
  const band = (W - padL) / WEEKS;
  const barW = Math.min(24, band * 0.6);

  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Kilometer per vecka, senaste ${WEEKS} veckorna">`;
  for (let v = 0; v <= top; v += step) {
    svg += `<line class="grid" x1="${padL}" x2="${W}" y1="${y(v)}" y2="${y(v)}"/>`;
    svg += `<text class="axis" x="${padL - 8}" y="${y(v) + 4}" text-anchor="end">${v}</text>`;
  }
  const maxIdx = weeks.reduce((bi, w, i) => (w.km > weeks[bi].km ? i : bi), 0);
  weeks.forEach((w, i) => {
    const cx = padL + band * i + band / 2;
    const x = cx - barW / 2, yt = y(w.km), yb = y(0), r = Math.min(4, yb - yt);
    const path = w.km > 0
      ? `M${x},${yb} V${yt + r} Q${x},${yt} ${x + r},${yt} H${x + barW - r} Q${x + barW},${yt} ${x + barW},${yt + r} V${yb} Z`
      : "";
    const tip = `Vecka ${w.week}: ${nf1.format(w.km)} km · ${w.count} pass`;
    svg += `<rect class="hit" x="${padL + band * i}" y="${padT}" width="${band}" height="${H - padT}" data-tip="${tip}" data-x="${cx}" data-y="${yt}"/>`;
    svg += `<path class="bar" d="${path}"/>`;
    if (i === WEEKS - 1 || i === maxIdx) {
      svg += `<text class="label" x="${cx}" y="${yt - 6}" text-anchor="middle">${nf0.format(w.km)}</text>`;
    }
    if (i % 2 === WEEKS % 2 || i === WEEKS - 1) {
      svg += `<text class="axis" x="${cx}" y="${H - 8}" text-anchor="middle">v${w.week}</text>`;
    }
  });
  svg += "</svg>";
  const chart = $("week-chart");
  chart.innerHTML = svg;

  const tooltip = $("tooltip");
  const svgEl = chart.querySelector("svg");
  chart.querySelectorAll(".hit").forEach((hit) => {
    hit.addEventListener("mouseenter", () => {
      const scale = svgEl.getBoundingClientRect().width / W;
      const card = chart.closest(".card").getBoundingClientRect();
      const box = svgEl.getBoundingClientRect();
      tooltip.textContent = hit.dataset.tip;
      tooltip.style.left = `${box.left - card.left + hit.dataset.x * scale}px`;
      tooltip.style.top = `${box.top - card.top + hit.dataset.y * scale - 6}px`;
      tooltip.hidden = false;
    });
    hit.addEventListener("mouseleave", () => (tooltip.hidden = true));
  });

  $("week-table").querySelector("tbody").innerHTML = weeks
    .map((w) => `<tr><td>v${w.week} (${fmtDate(w.start, { day: "numeric", month: "short" })})</td><td>${nf1.format(w.km)}</td><td>${w.count}</td></tr>`)
    .join("");
}

function renderPBs(runs, pbs) {
  const html = PB_ORDER.map(([key, label]) => {
    let best = null;
    if (pbs && pbs[key]) {
      // Från intervals.icu:s tempokurvor
      best = { t: pbs[key].secs, d: pbs[key].date ? localDate(pbs[key].date) : null };
    } else {
      for (const r of runs) {
        const t = r.best_efforts && r.best_efforts[key];
        if (t && (!best || t < best.t)) best = { t, d: r.d };
      }
    }
    if (!best) return "";
    return `<div class="pb"><div class="pb-dist">${label}</div><div class="pb-time">${fmtDuration(best.t)}</div><div class="pb-date">${best.d ? fmtDate(best.d) : ""}</div></div>`;
  }).join("");
  $("pbs").innerHTML = html || `<p class="sub">Inga personbästa hämtade än.</p>`;
}

function renderHealth(wellness) {
  if (!wellness || !wellness.length) return;
  const latest = (field) => {
    for (let i = wellness.length - 1; i >= 0; i--) if (wellness[i][field] != null) return wellness[i][field];
    return null;
  };
  const avg7 = (field) => {
    const vals = wellness.slice(-7).map((w) => w[field]).filter((v) => v != null);
    return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
  };
  const sleep = avg7("sleepSecs");
  const ctl = latest("ctl"), atl = latest("atl");
  const tiles = [
    ["Vilopuls", latest("restingHR"), (v) => `${Math.round(v)} bpm`],
    ["HRV, snitt 7 dagar", avg7("hrv"), (v) => `${Math.round(v)} ms`],
    ["Sömn, snitt 7 dagar", sleep, (v) => `${Math.floor(v / 3600)} h ${Math.round((v % 3600) / 60)} min`],
    ["VO2max", latest("vo2max"), (v) => nf0.format(v)],
    ["Kondition (CTL)", ctl, (v) => nf0.format(v)],
    ["Form (CTL − ATL)", ctl != null && atl != null ? ctl - atl : null, (v) => (v > 0 ? "+" : "") + nf0.format(v)],
  ].filter(([, v]) => v != null);
  if (!tiles.length) return;
  $("health").innerHTML = tiles
    .map(([label, v, f]) => `<div class="pb"><div class="pb-dist">${label}</div><div class="pb-time">${f(v)}</div></div>`)
    .join("");
  const last = wellness[wellness.length - 1].date;
  $("health-date").textContent = `Från klockan, senast ${fmtDate(new Date(last + "T12:00:00"), { day: "numeric", month: "long" })}`;
  $("health-section").hidden = false;
}

function routeSvg(route) {
  if (!route || route.length < 2) {
    return `<svg class="route" viewBox="0 0 84 84" aria-hidden="true"><text class="none" x="42" y="46" text-anchor="middle">ingen karta</text></svg>`;
  }
  // Enkel projektion: longitud krymps med cos(latitud) så formen blir rätt
  const k = Math.cos((route[0][0] * Math.PI) / 180);
  const pts = route.map(([lat, lng]) => [lng * k, -lat]);
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const minX = Math.min(...xs), minY = Math.min(...ys);
  const span = Math.max(Math.max(...xs) - minX, Math.max(...ys) - minY) || 1;
  const pad = 10, size = 84 - 2 * pad;
  const offX = pad + (size - ((Math.max(...xs) - minX) / span) * size) / 2;
  const offY = pad + (size - ((Math.max(...ys) - minY) / span) * size) / 2;
  const d = pts.map((p, i) => `${i ? "L" : "M"}${(offX + ((p[0] - minX) / span) * size).toFixed(1)},${(offY + ((p[1] - minY) / span) * size).toFixed(1)}`).join(" ");
  return `<svg class="route" viewBox="0 0 84 84" aria-hidden="true"><path d="${d}"/></svg>`;
}

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function renderRuns(runs) {
  $("runs").innerHTML = runs.slice(0, LATEST).map((r) => {
    const pace = r.moving_s / km(r.distance_m);
    const stats = [
      ["Distans", `${nf1.format(km(r.distance_m))} km`],
      ["Tid", fmtDuration(r.moving_s)],
      ["Tempo", `${fmtPace(pace)} /km`],
      ["Puls", r.avg_hr ? `${r.avg_hr} bpm` : "–"],
      ["Höjd", `${r.elev_m} m`],
      ["Kadens", r.cadence_spm ? `${r.cadence_spm} spm` : "–"],
    ];
    return `<article class="run">
      ${routeSvg(r.route)}
      <div>
        <h3>${escapeHtml(r.name || "Löppass")}</h3>
        <p class="run-date">${fmtDate(r.d, { weekday: "long", day: "numeric", month: "long" })}${r.type === "TrailRun" ? " · Trail" : ""}</p>
        <dl>${stats.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>
      </div>
    </article>`;
  }).join("");
}

async function main() {
  const res = await fetch("data/activities.json", { cache: "no-cache" });
  const data = await res.json();
  const runs = data.activities.map((a) => ({ ...a, d: localDate(a.date) })).sort((a, b) => b.d - a.d);
  const now = new Date();

  $("sample-notice").hidden = !data.sample;
  $("updated").textContent = `Senast uppdaterad ${new Date(data.updated_at).toLocaleString("sv-SE", { dateStyle: "long", timeStyle: "short" })}`;

  renderStats(runs, now);
  renderWeekChart(runs, now);
  renderHealth(data.wellness);
  renderPBs(runs, data.pbs);
  renderRuns(runs);
}

main().catch((err) => {
  console.error(err);
  $("runs").innerHTML = `<p class="sub">Kunde inte läsa data/activities.json. Öppna sidan via en webbserver, inte som fil.</p>`;
});
