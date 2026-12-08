// Gustavs löpsida: läser data/activities.json och ritar mål, prognos, grafer och rekommendationer.

// ---------------------------------------------------------------- inställningar
const RACE = {
  name: "Göteborgsvarvet 2027",
  date: new Date(2027, 4, 22, 13, 0),   // lördag 22 maj 2027
  goal: 80 * 60,                         // sub 80 min
  dist: 21097.5,
};
const PB_KEYS = [
  ["1K", 1000, "1 km"], ["5K", 5000, "5 km"], ["10K", 10000, "10 km"], ["Half-Marathon", 21097.5, "Halvmaraton"],
  ["Marathon", 42195, "Maraton"], ["100K", 100000, "100 km"],
];
const PRED_KEYS = ["5K", "10K", "Half-Marathon"];   // insatser som räknas om till halvmaraton
const PRED_WINDOW_DAYS = 56;                          // prognos = bästa insats senaste 8 veckorna
const DAY = 864e5;
const COLORS = { cyan: "#39d0ff", violet: "#9887ef", goal: "#f4f7fa", muted: "#7f9aab" };

// ---------------------------------------------------------------- hjälpfunktioner
const $ = (id) => document.getElementById(id);
const nf0 = new Intl.NumberFormat("sv-SE", { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat("sv-SE", { maximumFractionDigits: 1, minimumFractionDigits: 1 });
const localDate = (s) => new Date(s.slice(0, 19));
const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const sum = (a, f = (x) => x) => a.reduce((s, x) => s + f(x), 0);

function fmtDur(sec) {
  sec = Math.round(sec);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}
function fmtPace(secPerKm) {
  let m = Math.floor(secPerKm / 60), s = Math.round(secPerKm % 60);
  if (s === 60) { m += 1; s = 0; }
  return `${m}:${String(s).padStart(2, "0")}`;
}
const fmtDate = (d, o = { day: "numeric", month: "short", year: "numeric" }) => d.toLocaleDateString("sv-SE", o);
function startOfWeek(d) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x;
}
function isoWeek(d) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  return Math.ceil(((t - Date.UTC(t.getUTCFullYear(), 0, 1)) / DAY + 1) / 7);
}
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// ---------------------------------------------------------------- löpfysiologi
// Riegels formel: tid på en annan distans
const riegel = (t, from, to = RACE.dist) => t * Math.pow(to / from, 1.06);
// Jack Daniels VDOT-modell
const vo2At = (v) => -4.6 + 0.182258 * v + 0.000104 * v * v;                       // v i m/min
const pctMax = (t) => 0.8 + 0.1894393 * Math.exp(-0.012778 * t) + 0.2989558 * Math.exp(-0.1932605 * t); // t i min
const vdotFrom = (dist, sec) => vo2At(dist / (sec / 60)) / pctMax(sec / 60);
function timeFromVdot(vdot, dist) {
  let lo = dist / 1000, hi = dist / 50;   // minuter
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (vo2At(dist / mid) / pctMax(mid) > vdot) lo = mid; else hi = mid;
  }
  return ((lo + hi) / 2) * 60;
}
function paceAtFraction(vdot, frac) {   // sek/km vid en viss andel av VO2max
  const a = 0.000104, b = 0.182258, c = -4.6 - frac * vdot;
  const v = (-b + Math.sqrt(b * b - 4 * a * c)) / (2 * a);
  return 60000 / v;
}

// ---------------------------------------------------------------- tooltip
const tip = $("tooltip");
function showTip(e, html) {
  tip.innerHTML = html;
  tip.hidden = false;
  const x = Math.min(Math.max(e.clientX, 90), window.innerWidth - 90);
  tip.style.left = `${x}px`;
  tip.style.top = `${e.clientY}px`;
}
const hideTip = () => (tip.hidden = true);

// ---------------------------------------------------------------- grafer
function niceTicks(min, max, count = 5) {
  const span = max - min || 1;
  const raw = span / count, mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= count) || 10 * mag;
  const ticks = [];
  for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) ticks.push(+v.toFixed(10));
  return { ticks, step };
}
function monthTicks(min, max) {
  const months = (max.getFullYear() - min.getFullYear()) * 12 + max.getMonth() - min.getMonth();
  const every = months > 30 ? 6 : months > 14 ? 3 : months > 6 ? 2 : 1;
  const out = [];
  const d = new Date(min.getFullYear(), min.getMonth() + 1, 1);
  while (d <= max) {
    if (d.getMonth() % every === 0) out.push(new Date(d));
    d.setMonth(d.getMonth() + 1);
  }
  return out;
}
const monthLabel = (d, withYear) => d.toLocaleDateString("sv-SE", withYear ? { month: "short", year: "2-digit" } : { month: "short" }).replace(".", "");

/**
 * Linjediagram med tidsaxel.
 * series: [{ name, color, points: [{x: Date, y: number|null}], width, faint, endLabel }]
 * refs:   [{ y, label, color }]  (referenslinjer, t.ex. mål)
 */
function lineChart(el, { series, refs = [], yFmt = (v) => nf0.format(v), tipFmt = yFmt, height = 260, yPad = 0.08, yTicks, xMin, xMax, yMin, yMax }) {
  const W = Math.max(320, Math.round(el.clientWidth || 960)), H = height, L = 52, R = 74, T = 14, B = 26;
  const all = series.flatMap((s) => s.points.filter((p) => p.y != null));
  if (!all.length) { el.innerHTML = `<p class="sub">Ingen data ännu.</p>`; return; }
  const x0 = xMin || new Date(Math.min(...all.map((p) => +p.x)));
  const x1 = xMax || new Date(Math.max(...all.map((p) => +p.x)));
  let lo = Math.min(...all.map((p) => p.y), ...refs.map((r) => r.y));
  let hi = Math.max(...all.map((p) => p.y), ...refs.map((r) => r.y));
  const pad = (hi - lo || 1) * yPad; lo = yMin ?? lo - pad; hi = yMax ?? hi + pad;
  const x = (d) => L + ((+d - +x0) / (+x1 - +x0 || 1)) * (W - L - R);
  const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const ticks = yTicks ? yTicks(lo, hi) : niceTicks(lo, hi, 4).ticks;

  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(series.map((x) => x.name).join(", "))}">`;
  for (const t of ticks) {
    if (t < lo || t > hi) continue;
    s += `<line class="gridline" x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}"/><text class="axis" x="${L - 8}" y="${y(t) + 4}" text-anchor="end">${yFmt(t)}</text>`;
  }
  const mt = monthTicks(x0, x1);
  mt.forEach((d, i) => { s += `<text class="axis" x="${x(d)}" y="${H - 6}" text-anchor="middle">${monthLabel(d, i === 0 || d.getMonth() === 0)}</text>`; });
  for (const r of refs) {
    s += `<line x1="${L}" x2="${W - R}" y1="${y(r.y)}" y2="${y(r.y)}" stroke="${r.color}" stroke-width="1.5" opacity=".85"/>`;
    s += `<text class="lbl" x="${L + 8}" y="${y(r.y) - 6}" fill="${r.color}">${esc(r.label)}</text>`;
  }
  const usedY = [];
  for (const ser of series) {
    if (ser.dots) {
      for (const p of ser.points) if (p.y != null && p.y >= lo && p.y <= hi) s += `<circle cx="${x(p.x).toFixed(1)}" cy="${y(p.y).toFixed(1)}" r="2.2" fill="${ser.color}" opacity=".45"/>`;
      continue;
    }
    let d = "", pen = false;
    for (const p of ser.points) {
      if (p.y == null || p.y < lo || p.y > hi) { pen = false; continue; }
      d += `${pen ? "L" : "M"}${x(p.x).toFixed(1)},${y(p.y).toFixed(1)}`; pen = true;
    }
    s += `<path d="${d}" fill="none" stroke="${ser.color}" stroke-width="${ser.width || 2}" stroke-linejoin="round" stroke-linecap="round" opacity="${ser.faint ? 0.35 : 1}"${ser.faint ? "" : ` style="filter:drop-shadow(0 0 4px ${ser.color}66)"`}/>`;
    const last = [...ser.points].reverse().find((p) => p.y != null);
    if (last && !ser.faint) {
      s += `<circle cx="${x(last.x)}" cy="${y(last.y)}" r="4.5" fill="${ser.color}" stroke="#05090f" stroke-width="2"/>`;
      if (ser.endLabel) {
        let ly = y(last.y) + 4;
        while (usedY.some((u) => Math.abs(u - ly) < 13)) ly += ly > H / 2 ? -13 : 13;
        usedY.push(ly);
        s += `<text class="lbl" x="${x(last.x) + 9}" y="${ly}">${esc(ser.endLabel(last))}</text>`;
      }
    }
  }
  s += `<line class="hover-line" y1="${T}" y2="${H - B}" x1="0" x2="0" opacity="0"/>`;
  s += `<rect class="hit" x="${L}" y="${T}" width="${W - L - R}" height="${H - T - B}"/></svg>`;
  el.innerHTML = s;

  const svg = el.querySelector("svg"), hl = el.querySelector(".hover-line"), hit = el.querySelector(".hit");
  hit.addEventListener("mousemove", (e) => {
    const box = svg.getBoundingClientRect();
    const vx = ((e.clientX - box.left) / box.width) * W;
    const t = +x0 + ((vx - L) / (W - L - R)) * (+x1 - +x0);
    let rows = "", date = null;
    for (const ser of series) {
      if (ser.faint && series.some((o) => !o.faint && o.name === ser.name)) continue;
      let best = null;
      for (const p of ser.points) if (p.y != null && (!best || Math.abs(+p.x - t) < Math.abs(+best.x - t))) best = p;
      if (best && Math.abs(+best.x - t) < 10 * DAY) {
        date = date || best.x;
        rows += `<div class="row"><i style="background:${ser.color}"></i>${esc(ser.name)}: <b>${tipFmt(best.y)}</b></div>`;
      }
    }
    if (!rows) { hideTip(); return; }
    hl.setAttribute("x1", vx); hl.setAttribute("x2", vx); hl.setAttribute("opacity", 1);
    showTip(e, `<div>${fmtDate(date)}</div>${rows}`);
  });
  hit.addEventListener("mouseleave", () => { hideTip(); hl.setAttribute("opacity", 0); });
}

/**
 * Stapeldiagram (staplade om values har flera delar).
 * bars: [{ label, values: [..], tip }], colors: [..], band: [lo, hi]
 */
function barChart(el, { bars, colors, band, height = 240, yFmt = (v) => nf0.format(v), labelEvery = 1, valueLabels = "max" }) {
  const W = Math.max(320, Math.round(el.clientWidth || 960)), H = height, L = 40, R = 12, T = 18, B = 26;
  const totals = bars.map((b) => sum(b.values));
  const top = Math.max(...totals, band ? band[1] : 0, 1) * 1.08;
  const { ticks } = niceTicks(0, top, 4);
  const y = (v) => T + (1 - v / top) * (H - T - B);
  const slot = (W - L - R) / bars.length, bw = Math.min(26, slot * 0.62);
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img">`;
  for (const t of ticks) s += `<line class="gridline" x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}"/><text class="axis" x="${L - 8}" y="${y(t) + 4}" text-anchor="end">${yFmt(t)}</text>`;
  if (band) s += `<rect class="band" x="${L}" y="${y(band[1])}" width="${W - L - R}" height="${y(band[0]) - y(band[1])}"/><line class="band-edge" x1="${L}" x2="${W - R}" y1="${y(band[0])}" y2="${y(band[0])}"/><line class="band-edge" x1="${L}" x2="${W - R}" y1="${y(band[1])}" y2="${y(band[1])}"/>`;
  const maxIdx = totals.indexOf(Math.max(...totals));
  bars.forEach((b, i) => {
    const cx = L + slot * i + slot / 2, x = cx - bw / 2;
    let acc = 0;
    const segs = b.values.map((v, j) => ({ v, j })).filter((p) => p.v > 0);
    segs.forEach(({ v, j }, k) => {
      const yTop = y(acc + v), yBot = y(acc) - (k > 0 ? 2 : 0);   // 2 px mellanrum mellan delar
      const hgt = Math.max(0, yBot - yTop);
      if (k === segs.length - 1) {
        const r = Math.min(4, hgt);
        s += `<path d="M${x},${yBot} V${yTop + r} Q${x},${yTop} ${x + r},${yTop} H${x + bw - r} Q${x + bw},${yTop} ${x + bw},${yTop + r} V${yBot} Z" fill="${colors[j]}"/>`;
      } else s += `<rect x="${x}" y="${yTop}" width="${bw}" height="${hgt}" fill="${colors[j]}"/>`;
      acc += v;
    });
    const showVal = valueLabels === "all" || (valueLabels === "max" && (i === maxIdx || i === bars.length - 1));
    if (showVal && totals[i] > 0) s += `<text class="lbl" x="${cx}" y="${y(totals[i]) - 6}" text-anchor="middle">${yFmt(totals[i])}</text>`;
    if (i % labelEvery === (bars.length - 1) % labelEvery) s += `<text class="axis" x="${cx}" y="${H - 6}" text-anchor="middle">${esc(b.label)}</text>`;
    s += `<rect class="hit" data-i="${i}" x="${L + slot * i}" y="${T}" width="${slot}" height="${H - T - B}"/>`;
  });
  s += "</svg>";
  el.innerHTML = s;
  el.querySelectorAll(".hit").forEach((h) => {
    h.addEventListener("mousemove", (e) => showTip(e, bars[+h.dataset.i].tip));
    h.addEventListener("mouseleave", hideTip);
  });
}

function legend(el, items) {
  el.innerHTML = items.map(([name, color, sq]) => `<span><i class="${sq ? "sq" : ""}" style="background:${color}"></i>${esc(name)}</span>`).join("");
}

// ---------------------------------------------------------------- dataanalys
function prepare(data) {
  const runs = data.activities.map((a) => ({ ...a, d: localDate(a.date) })).sort((a, b) => b.d - a.d);
  for (const r of runs) {
    // Bästa insatser i passet: tempokurvor från intervals.icu + hela passet om distansen stämmer
    const eff = { ...(r.best || {}) };
    for (const [k, m] of PB_KEYS) {
      // Hela passet räknas om distansen stämmer. Långa lopp: GPS mäter ofta lite långt, och tiden inkluderar stopp.
      const long = m >= 42195;
      const [lo, hi] = m >= 100000 ? [0.98, 1.07] : long ? [0.99, 1.04] : [1, 1.04];
      const t = long ? r.elapsed_s : r.moving_s;
      if (r.distance_m >= m * lo && r.distance_m <= m * hi && (!eff[k] || t < eff[k])) eff[k] = t;
    }
    r.eff = eff;
    let hm = null, src = null;
    for (const k of PRED_KEYS) {
      if (!eff[k]) continue;
      const meters = PB_KEYS.find((p) => p[0] === k)[1];
      const t = riegel(eff[k], meters);
      if (!hm || t < hm) { hm = t; src = k; }
    }
    r.hmEq = hm; r.hmSrc = src;
  }
  const wellness = (data.wellness || []).map((w) => ({ ...w, d: new Date(w.date + "T12:00:00") })).sort((a, b) => a.d - b.d);
  return { runs, wellness };
}

function predictionAt(runs, when, windowDays = PRED_WINDOW_DAYS) {
  let best = null;
  for (const r of runs) {
    if (r.hmEq && r.d <= when && when - r.d <= windowDays * DAY && (!best || r.hmEq < best.hmEq)) best = r;
  }
  return best;
}

function weeklyKm(runs, weeks, now) {
  const start = startOfWeek(now); start.setDate(start.getDate() - 7 * (weeks - 1));
  return Array.from({ length: weeks }, (_, i) => {
    const a = new Date(start); a.setDate(start.getDate() + 7 * i);
    const b = new Date(a); b.setDate(a.getDate() + 7);
    const list = runs.filter((r) => r.d >= a && r.d < b);
    return { start: a, week: isoWeek(a), runs: list, km: sum(list, (r) => r.distance_m) / 1000 };
  });
}

function phaseFor(weeksLeft) {
  if (weeksLeft < 0) return { name: "Efter loppet", short: "Återhämtning", vol: [30, 50], long: [12, 16] };
  if (weeksLeft <= 2) return { name: "Nedtrappning", short: "Spara benen", vol: [35, 50], long: [12, 15] };
  if (weeksLeft <= 8) return { name: "Toppfas", short: "Loppspecifikt", vol: [65, 75], long: [20, 24] };
  if (weeksLeft <= 16) return { name: "Uppbyggnad", short: "Mer kvalitet", vol: [60, 70], long: [18, 22] };
  return { name: "Grundfas", short: "Bygg volym", vol: [50, 60], long: [16, 20] };
}

function rolling(points, days, field) {
  return points.map((p, i) => {
    const vals = [];
    for (let j = i; j >= 0 && p.d - points[j].d < days * DAY; j--) if (points[j][field] != null) vals.push(points[j][field]);
    return { x: p.d, y: vals.length ? avg(vals) : null };
  });
}

// ---------------------------------------------------------------- Varvet-banan
// Banan har två broar (Älvsborgsbron och Götaälvbron) och mycket höjdmeter.
// Hur mycket den kostar räknas fram från ditt eget Varvet jämfört med din platta form vid samma tid.
function courseCost(runs) {
  const varvet = runs.filter((r) => r.d.getMonth() === 4 && r.d.getDate() >= 10 && r.distance_m >= 20900 && r.distance_m <= 21900)
    .sort((a, b) => a.moving_s - b.moving_s)[0];
  const fallback = { cost: 120, varvet, ref: null };
  if (!varvet) return fallback;
  let ref = null;
  for (const r of runs) {
    if (r === varvet || Math.abs(r.d - varvet.d) > PRED_WINDOW_DAYS * DAY) continue;
    for (const k of ["5K", "10K"]) {
      if (!r.eff[k]) continue;
      const t = riegel(r.eff[k], k === "5K" ? 5000 : 10000);
      if (!ref || t < ref.t) ref = { t, r, k };
    }
  }
  if (!ref) return fallback;
  return { cost: Math.min(240, Math.max(30, varvet.moving_s - ref.t)), varvet, ref };
}

// ---------------------------------------------------------------- sektioner
function renderHero(ctx) {
  const { now, pred, course, weeksLeft, phase } = ctx;
  const daysLeft = Math.max(0, Math.ceil((RACE.date - now) / DAY));
  $("days-left").textContent = daysLeft;
  $("race-name").textContent = RACE.name;
  $("race-date").textContent = `${fmtDate(RACE.date, { weekday: "long", day: "numeric", month: "long", year: "numeric" })} · måltempo ${fmtPace(ctx.goalPace)} /km`;
  const frac = Math.min(1, Math.max(0, 1 - daysLeft / 365)), R = 88, C = 2 * Math.PI * R;
  $("ring").innerHTML = `<circle class="ring-track" cx="100" cy="100" r="${R}"/>
    <circle class="ring-fill" cx="100" cy="100" r="${R}" stroke-dasharray="${C * frac} ${C}" transform="rotate(-90 100 100)"/>`;
  if (pred) {
    const t = pred.hmEq + course.cost, gap = t - RACE.goal;
    $("pred-now").textContent = fmtDur(t);
    $("pred-src").textContent = `platt ${fmtDur(pred.hmEq)} + broarna ${fmtDur(course.cost)}`;
    $("gap").textContent = gap > 0 ? fmtDur(gap) : "I mål ✓";
    $("gap-pace").textContent = gap > 0 ? `${Math.round(gap / (RACE.dist / 1000))} s/km snabbare` : "prognosen är under 1:20";
  }
  $("phase").textContent = phase.name;
  $("phase-sub").textContent = `${phase.short} · ${Math.max(0, Math.floor(weeksLeft))} veckor kvar`;
}

// ---- 7-dagarsplan
const TEMPLATES = {
  "Grundfas": [
    { t: "rest", title: "Vila", desc: "Vila eller 20 min rörlighet." },
    { t: "hard", title: "Tröskel", desc: (z) => `3×10 min i ${z.T}, 2 min joggvila.`, share: 0.22 },
    { t: "easy", title: "Lugnt", desc: (z) => `Lugn distans i ${z.E}.`, share: 0.2 },
    { t: "hard", title: "Backar", desc: () => "8×60 s hårt uppför, jogga ner. Tränar för broarna.", share: 0.2 },
    { t: "easy", title: "Lugnt + stegringar", desc: (z) => `${z.E}, 6 korta stegringar på slutet.`, share: 0.16 },
    { t: "long", title: "Långpass", desc: (z) => `Kuperad runda i ${z.E}.` },
    { t: "easy", title: "Återhämtning", desc: () => "Mycket lugnt, gärna mjukt underlag.", share: 0.14 },
  ],
  "Uppbyggnad": [
    { t: "rest", title: "Vila", desc: "Vila eller 20 min rörlighet." },
    { t: "hard", title: "Tröskel", desc: (z) => `4×8 min i ${z.T}, 90 s joggvila.`, share: 0.22 },
    { t: "easy", title: "Lugnt", desc: (z) => `Lugn distans i ${z.E}.`, share: 0.18 },
    { t: "hard", title: "Måltempo i backe", desc: (z) => `5×2 km i ${z.M} på kuperad runda, gärna över en bro.`, share: 0.22 },
    { t: "easy", title: "Lugnt", desc: (z) => `${z.E}, 6 stegringar.`, share: 0.16 },
    { t: "long", title: "Långpass", desc: (z) => `${z.E}, sista 5 km i ${z.M}. Kuperat.` },
    { t: "easy", title: "Återhämtning", desc: () => "Mycket lugnt.", share: 0.14 },
  ],
  "Toppfas": [
    { t: "rest", title: "Vila", desc: "Vila." },
    { t: "hard", title: "Måltempo", desc: (z) => `3×5 km i ${z.M}, 3 min joggvila.`, share: 0.26 },
    { t: "easy", title: "Lugnt", desc: (z) => `Lugn distans i ${z.E}.`, share: 0.18 },
    { t: "hard", title: "Backar + fart", desc: (z) => `6×90 s uppför, sedan 4×400 m i ${z.I}.`, share: 0.2 },
    { t: "easy", title: "Lugnt", desc: (z) => `${z.E}, 6 stegringar.`, share: 0.18 },
    { t: "long", title: "Långpass", desc: (z) => `${z.E} med 8 km i ${z.M}, ta med backar.` },
    { t: "easy", title: "Återhämtning", desc: () => "Mycket lugnt.", share: 0.18 },
  ],
  "Nedtrappning": [
    { t: "rest", title: "Vila", desc: "Vila." },
    { t: "hard", title: "Skärpa", desc: (z) => `4×1 km i ${z.M}.`, share: 0.3 },
    { t: "easy", title: "Lugnt", desc: (z) => `30–40 min i ${z.E}.`, share: 0.25 },
    { t: "easy", title: "Lugnt + stegringar", desc: () => "30 min, 4 stegringar.", share: 0.2 },
    { t: "rest", title: "Vila", desc: "Vila." },
    { t: "easy", title: "Kort och lätt", desc: () => "20 min med 3 korta stegringar.", share: 0.25 },
    { t: "easy", title: "Lugnt", desc: () => "Lugnt.", share: 0.0 },
  ],
};
TEMPLATES["Efter loppet"] = TEMPLATES["Grundfas"].map((d) => (d.t === "hard" ? { t: "easy", title: "Lugnt", desc: (z) => `Lugnt i ${z.E}.`, share: d.share } : d));

function weekTarget(runs, now, phase) {
  const vol4 = avg(weeklyKm(runs, 5, now).slice(0, 4).map((w) => w.km));   // fyra hela veckor före denna
  return { vol4, target: Math.round(Math.min(Math.max(vol4 * 1.1, 30), phase.vol[1])) };
}

function renderPlan(ctx) {
  const { now, runs, phase, zones, recovery } = ctx;
  const { vol4, target } = ctx.week;
  const long = Math.round(Math.min(Math.max(target * 0.3, 12), phase.long[1]));
  const tpl = TEMPLATES[phase.name];
  const shareSum = sum(tpl.filter((d) => d.share), (d) => d.share);
  const z = {
    E: `${fmtPace(zones.easy[1])}–${fmtPace(zones.easy[0])} /km`,
    T: `${fmtPace(zones.threshold[1])}–${fmtPace(zones.threshold[0])} /km`,
    M: `${fmtPace(ctx.goalPace)} /km`,
    I: `${fmtPace(zones.interval)} /km`,
  };
  let swapped = false;
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
    let s = tpl[(d.getDay() + 6) % 7];
    // Trött enligt vilopuls/HRV: byt första hårda passet de närmaste två dagarna mot lugnt
    if (recovery.stressed && !swapped && i <= 1 && (s.t === "hard" || (recovery.todayBad && i === 0 && s.t === "long"))) {
      const what = s.t === "long" ? "Långpasset" : "Det hårda passet";
      s = { t: "easy", title: "Lugnt (anpassat)", desc: () => (recovery.todayBad ? `Dålig återhämtning i natt. ${what} flyttas till en bättre dag.` : "Vilopuls/HRV visar trötthet. Det hårda passet flyttas."), share: s.share };
      swapped = true;
    }
    const km = s.t === "rest" ? 0 : s.t === "long" ? long : Math.max(5, Math.round(((target - long) * (s.share || 0)) / shareSum));
    const done = runs.filter((r) => dayKey(r.d) === dayKey(d));
    return { d, s, km, done, i };
  });
  const label = (d, i) => (i === 0 ? "Idag" : i === 1 ? "Imorgon" : d.toLocaleDateString("sv-SE", { weekday: "short", day: "numeric" }));
  $("plan").innerHTML = days.map(({ d, s, km, done, i }) => `<article class="day${i === 0 ? " today" : ""}">
      <span class="day-name">${label(d, i)}</span>
      <span class="day-type ${s.t}">${{ rest: "Vila", easy: "Lugnt", hard: "Kvalitet", long: "Långpass" }[s.t]}</span>
      <h3>${esc(s.title)}</h3>
      <p>${typeof s.desc === "function" ? s.desc(z) : s.desc}</p>
      ${done.length ? `<span class="done">✓ Gjort: ${nf1.format(sum(done, (r) => r.distance_m) / 1000)} km</span>` : ""}
      <span class="km">${km ? `${km} km` : "–"}</span>
    </article>`).join("");
  $("plan-sub").textContent = `Veckomål ca ${target} km (högst +10 % mot snittet ${nf0.format(vol4)} km) · lugnt ${z.E} · tröskel ${z.T} · mål ${z.M}`;
}

// ---- Läget
// ---- Läget: en pool av regler. Varje regel bedömer en sak och får en vikt; de fyra viktigaste visas.
const REC_COUNT = 4;
const isQuality = (r, zones) => {
  const km = r.distance_m / 1000;
  return km >= 3 && ((r.eff["1K"] && r.eff["1K"] <= zones.threshold[0]) || r.moving_s / km <= zones.threshold[0] + 5);
};
const daysAgo = (now, d) => Math.floor((now - d) / DAY);
const agoText = (n) => (n === 0 ? "idag" : n === 1 ? "igår" : `för ${n} dagar sedan`);

const REC_RULES = [
  // Återhämtning idag: reagerar på en enskild dålig natt, inte bara 7-dagarssnittet
  function recoveryToday({ recovery }) {
    const t = recovery.today;
    if (!t) return null;
    const flags = [];
    if (t.hrv && recovery.hrvB && t.hrv < recovery.hrvB * 0.75) flags.push(`HRV <strong>${nf0.format(t.hrv)} ms</strong> (normalt ${nf0.format(recovery.hrvB)})`);
    if (t.restingHR && recovery.rhrB && t.restingHR > recovery.rhrB + 5) flags.push(`vilopuls <strong>${t.restingHR}</strong> (normalt ${nf0.format(recovery.rhrB)})`);
    if (t.sleepSecs && t.sleepSecs < 6.5 * 3600) flags.push(`sömn <strong>${nf1.format(t.sleepSecs / 3600)} h</strong>`);
    if (!flags.length) return null;
    return { tag: "recovery", status: flags.length >= 2 ? "bad" : "warn", prio: 92,
      title: flags.length >= 2 ? "Dålig återhämtning i natt" : "En sämre natt",
      text: `${flags.join(", ")}. Kör lugnt eller vila idag och ta det hårda passet när värdena är tillbaka.` };
  },
  function recoveryWeek({ recovery }) {
    if (!recovery.rhr7 || !recovery.hrv7) return null;
    const txt = `Vilopuls <strong>${nf0.format(recovery.rhr7)}</strong> (normalt ${nf0.format(recovery.rhrB)}), HRV <strong>${nf0.format(recovery.hrv7)} ms</strong> (normalt ${nf0.format(recovery.hrvB)})` +
      (recovery.sleep7 ? `, sömn <strong>${nf1.format(recovery.sleep7 / 3600)} h</strong>` : "") + " i snitt senaste veckan. ";
    if (recovery.weekStressed) return { tag: "recovery", status: "warn", prio: 82, title: "Kroppen är trött", text: txt + "Planen har flyttat nästa hårda pass." };
    if (recovery.sleep7 && recovery.sleep7 < 7 * 3600) return { tag: "recovery", status: "warn", prio: 45, title: "Lite sömn", text: txt + "Sikta på minst 7 timmar, det är där formen byggs." };
    return { tag: "recovery", status: "good", prio: 18, title: "Återhämtningen ser bra ut", text: txt + "Kör enligt plan." };
  },
  // Belastning: för snabb ökning ger skador
  function loadSpike({ wellness }) {
    const w = wellness.filter((x) => x.ctl != null), last = w[w.length - 1];
    if (!last || !last.ctl) return null;
    const ratio = last.atl / last.ctl;
    if (ratio > 1.5) return { tag: "load", status: "bad", prio: 88, title: "Belastningen ökar för snabbt", text: `Kvoten är <strong>${nf1.format(ratio)}</strong>, långt över 1,3. Hög skaderisk: kör bara lugnt tills den är nere.` };
    if (ratio > 1.3) return { tag: "load", status: "warn", prio: 72, title: "Hög belastning just nu", text: `Kvoten är <strong>${nf1.format(ratio)}</strong> (lagom är 0,8–1,3). Håll volymen och skippa extra pass den här veckan.` };
    return null;
  },
  function fitnessTrend({ wellness }) {
    const w = wellness.filter((x) => x.ctl != null), last = w[w.length - 1];
    if (!last) return null;
    const past = w.find((x) => last.d - x.d <= 28 * DAY);
    const ramp = past ? (last.ctl - past.ctl) / 4 : 0;
    if (ramp < -1) return { tag: "fitness", status: "warn", prio: 62, title: "Konditionen sjunker", text: `Minus <strong>${nf1.format(-ramp)}</strong> per vecka senaste månaden. Mer regelbundna pass vänder trenden, även korta.` };
    if (ramp >= 2) return { tag: "fitness", status: "good", prio: 30, title: "Konditionen ökar", text: `Plus <strong>${nf1.format(ramp)}</strong> per vecka senaste månaden. Bra takt, håll den.` };
    return null;
  },
  // Kontinuitet
  function gap({ runs, now, phase }) {
    if (!runs.length) return null;
    const n = daysAgo(now, runs[0].d);
    if (n < 4) return null;
    return { tag: "consistency", status: "warn", prio: 70, title: `Inget pass på ${n} dagar`,
      text: phase.name === "Nedtrappning" ? "Vila är bra nu, men håll igång benen med korta lugna pass." : "Börja med ett lugnt pass. Kontinuitet slår enstaka hårda veckor." };
  },
  // Kvalitet
  function quality({ runs, now, zones, phase }) {
    if (["Nedtrappning", "Efter loppet"].includes(phase.name)) return null;
    const q = runs.filter((r) => isQuality(r, zones));
    const last = q[0], n = last ? daysAgo(now, last.d) : 99;
    const recent = q.filter((r) => now - r.d <= 14 * DAY).length;
    if (n >= 10) return { tag: "quality", status: "warn", prio: 64, title: `Inget kvalitetspass på ${n >= 99 ? "länge" : n + " dagar"}`,
      text: `Sub 80 kräver fart. Lägg in ett tröskelpass i <strong>${fmtPace(zones.threshold[1])}–${fmtPace(zones.threshold[0])} /km</strong> den här veckan.` };
    if (recent >= 2) return { tag: "quality", status: "good", prio: 22, title: `${recent} kvalitetspass senaste 2 veckorna`, text: `Senaste var ${agoText(n)}. Bra balans, fortsätt med två i veckan.` };
    return { tag: "quality", status: "info", prio: 35, title: `Ett kvalitetspass senaste 2 veckorna`, text: `Senaste var ${agoText(n)}. Sikta på två i veckan: tröskel och backar.` };
  },
  // Lugna pass i lugnt tempo
  function easyPace({ runs, now, zones }) {
    const easy = runs.filter((r) => now - r.d <= 14 * DAY && r.distance_m > 4000 && !isQuality(r, zones));
    if (easy.length < 3) return null;
    const fast = easy.filter((r) => r.moving_s / (r.distance_m / 1000) < zones.easy[1] - 10).length;
    if (fast / easy.length < 0.5) return null;
    return { tag: "easy", status: "warn", prio: 48, title: "De lugna passen går för fort", text: `${fast} av ${easy.length} lugna pass senaste 2 veckorna var snabbare än <strong>${fmtPace(zones.easy[1])} /km</strong>. Lugnare där gör kvalitetspassen bättre.` };
  },
  // Långpass
  function longRun({ runs, now, phase }) {
    const r14 = runs.filter((r) => now - r.d <= 14 * DAY);
    const longest = Math.max(0, ...r14.map((r) => r.distance_m / 1000));
    const ok = longest >= phase.long[0];
    return { tag: "long", status: ok ? "good" : "warn", prio: ok ? 20 : 55, title: `Längsta pass ${nf1.format(longest)} km`,
      text: ok ? `Senaste 2 veckorna, inom målet ${phase.long[0]}–${phase.long[1]} km för ${phase.name.toLowerCase()}.` : `Senaste 2 veckorna. Målet i ${phase.name.toLowerCase()} är <strong>${phase.long[0]}–${phase.long[1]} km</strong> en gång i veckan.` };
  },
  // Backar, för broarna
  function hills({ runs, now, course }) {
    const hilly = runs.filter((r) => now - r.d <= 21 * DAY && r.distance_m > 3000 && r.elev_m / (r.distance_m / 1000) >= 8).length;
    const elev = course.varvet ? `ca ${course.varvet.elev_m} höjdmeter` : "två broar";
    if (hilly >= 2) return { tag: "hills", status: "good", prio: 15, title: `${hilly} kuperade pass senaste 3 veckorna`, text: `Bra förberedelse för broarna (${elev}).` };
    return { tag: "hills", status: "warn", prio: 46, title: hilly ? "Bara ett kuperat pass" : "Inga kuperade pass", text: `Senaste 3 veckorna. Varvet har ${elev}: lägg <strong>långpasset på kuperad mark</strong> och kör <strong>backar en gång i veckan</strong>.` };
  },
  // Volym
  function volume({ runs, now, phase }) {
    const vol4 = avg(weeklyKm(runs, 5, now).slice(0, 4).map((w) => w.km));
    const [lo, hi] = phase.vol;
    if (vol4 < lo) return { tag: "volume", status: "warn", prio: 50, title: `${nf0.format(vol4)} km/vecka senaste månaden`, text: `Målet i ${phase.name.toLowerCase()} är <strong>${lo}–${hi} km</strong>. Öka högst 10 % per vecka och gör var fjärde vecka lättare.` };
    if (vol4 > hi + 5) return { tag: "volume", status: "info", prio: 32, title: `${nf0.format(vol4)} km/vecka, över målet`, text: `Målet är ${lo}–${hi} km. Håll volymen och lägg energin på kvalitet.` };
    return { tag: "volume", status: "good", prio: 16, title: `${nf0.format(vol4)} km/vecka`, text: `Inom målet ${lo}–${hi} km. Bra nivå.` };
  },
  // Prognosens utveckling
  function predTrend({ runs, now, pred, course }) {
    if (!pred) return null;
    const before = predictionAt(runs, new Date(+now - 28 * DAY));
    if (!before) return null;
    const diff = before.hmEq - pred.hmEq;
    if (diff >= 15) return { tag: "prediction", status: "good", prio: 66, title: `Prognosen ${fmtDur(diff)} bättre på 4 veckor`, text: `Nu <strong>${fmtDur(pred.hmEq + course.cost)}</strong> på Varvet, tack vare ditt pass ${fmtDate(pred.d, { day: "numeric", month: "short" })}.` };
    if (diff <= -15) return { tag: "prediction", status: "warn", prio: 58, title: `Prognosen ${fmtDur(-diff)} sämre än för 4 veckor sedan`, text: `Den bästa insatsen har fallit ur 8-veckorsfönstret. Ett snabbt pass eller lopp tar tillbaka den.` };
    return null;
  },
  // Prognosen bygger på ett gammalt pass
  function predStale({ now, pred }) {
    if (!pred) return null;
    const age = daysAgo(now, pred.d), left = PRED_WINDOW_DAYS - age;
    if (age < 35) return null;
    return { tag: "test", status: "info", prio: 52, title: "Dags att testa formen",
      text: `Prognosen bygger på ett pass ${fmtDate(pred.d, { day: "numeric", month: "short" })} som faller bort om <strong>${left} dagar</strong>. Kör ett 5 km- eller 10 km-test, eller ett lopp, så blir prognosen aktuell.` };
  },
  // Nya personbästa
  function newPB({ runs, now }) {
    const hits = [];
    for (const [k, meters, label] of PB_KEYS) {
      let best = null;
      for (const r of runs) if (r.eff[k] && (!best || r.eff[k] < best.t)) best = { t: r.eff[k], r };
      if (best && now - best.r.d <= 14 * DAY) hits.push(`<strong>${label} ${fmtDur(best.t)}</strong>`);
    }
    if (!hits.length) return null;
    return { tag: "pb", status: "good", prio: 76, title: hits.length > 1 ? "Nya personbästa" : "Nytt personbästa", text: `${hits.join(", ")} senaste 2 veckorna. Formen är på väg upp.` };
  },
  // Vad som krävs för sub 80, alltid tillgänglig som bakgrund
  function course({ pred, course }) {
    if (!pred) return null;
    const flatNeeded = RACE.goal - course.cost;
    const need10 = flatNeeded / Math.pow(RACE.dist / 10000, 1.06), need5 = flatNeeded / Math.pow(RACE.dist / 5000, 1.06);
    const gap = pred.hmEq + course.cost - RACE.goal;
    return { tag: "course", status: gap <= 0 ? "good" : "info", prio: 28, title: `Broarna kostar dig ca ${fmtDur(course.cost)}`,
      text: `Sub 80 på Varvet kräver platt form för <strong>${fmtDur(flatNeeded)}</strong>, ungefär <strong>10 km på ${fmtDur(need10)}</strong> eller <strong>5 km på ${fmtDur(need5)}</strong>.` };
  },
  // Löpekonomi: samma puls, snabbare tempo = bättre form
  function economyTrend(ctx) {
    const e = economy(ctx), cur = e.trendAt(ctx.now), past = e.trendAt(new Date(+ctx.now - 56 * DAY));
    if (!cur || !past) return null;
    const d = cur - past;
    if (d <= -5) return { tag: "economy", status: "good", prio: 42, title: `Löpekonomin ${Math.round(-d)} s/km bättre`, text: `Vid ${e.ref} bpm springer du nu <strong>${fmtPace(cur)} /km</strong> på lugna pass, mot ${fmtPace(past)} för 8 veckor sedan. Grundträningen ger effekt.` };
    if (d >= 8) return { tag: "economy", status: "warn", prio: 44, title: `Löpekonomin ${Math.round(d)} s/km sämre`, text: `Samma puls ger långsammare tempo än för 8 veckor sedan. Ofta trötthet, värme eller sjukdom på gång. Prioritera sömn och lugna pass.` };
    return null;
  },
  // Fasbyte inom en vecka
  function phaseChange({ weeksLeft }) {
    const edges = [[16, "Uppbyggnad"], [8, "Toppfas"], [2, "Nedtrappning"], [0, "Loppvecka"]];
    for (const [w, name] of edges) {
      const until = weeksLeft - w;
      if (until > 0 && until <= 1) {
        const p = name === "Loppvecka" ? null : phaseFor(w - 0.01);
        return { tag: "phase", status: "info", prio: 60, title: `${name} börjar om ${Math.max(1, Math.round(until * 7))} dagar`,
          text: p ? `${p.short}. Volym <strong>${p.vol[0]}–${p.vol[1]} km/vecka</strong>, långpass ${p.long[0]}–${p.long[1]} km. Planen ändras automatiskt.` : "Vila, sov, och spring bara korta lugna pass med några stegringar." };
      }
    }
    return null;
  },
];

function renderRecs(ctx) {
  const all = [];
  for (const rule of REC_RULES) {
    try { const r = rule(ctx); if (r) all.push(r); } catch (err) { console.error(rule.name, err); }
  }
  // Viktigast först, högst ett kort per ämne
  all.sort((a, b) => b.prio - a.prio);
  const seen = new Set(), recs = [];
  for (const r of all) { if (!seen.has(r.tag) && recs.length < REC_COUNT) { seen.add(r.tag); recs.push(r); } }
  const icon = { good: "✓", warn: "!", bad: "×", info: "i" };
  const aria = { good: "Bra", warn: "Justera", bad: "Varning", info: "Info" };
  const warn = all.filter((r) => r.status === "warn" || r.status === "bad").length;
  $("rec-sub").textContent = `${ctx.phase.name} · ${warn ? `${warn} saker att justera` : "inget att justera"} · viktigast först`;
  $("recs").innerHTML = recs.map((r) => `<article class="rec ${r.status}"><span class="rec-icon" aria-label="${aria[r.status]}">${icon[r.status]}</span>
      <h3>${esc(r.title)}</h3><p>${r.text}</p></article>`).join("");
}

// ---- Prognos över tid
function renderPrediction(ctx) {
  const { runs, wellness, now, course } = ctx;
  const first = new Date(now); first.setMonth(first.getMonth() - 18);
  const weekly = [];
  for (let d = startOfWeek(first); d <= now; d = new Date(+d + 7 * DAY)) {
    const end = new Date(Math.min(+d + 7 * DAY - 1, +now));
    const p = predictionAt(runs, end);
    weekly.push({ x: end, y: p ? (p.hmEq + course.cost) / 60 : null });
  }
  const vo2 = wellness.filter((w) => w.vo2max).map((w) => ({ x: w.d, y: (timeFromVdot(w.vo2max, RACE.dist) + course.cost) / 60 }));
  const series = [
    { name: "Från dina insatser", color: COLORS.cyan, points: weekly, endLabel: (p) => fmtDur(p.y * 60) },
    { name: "Från VO2max (potential)", color: COLORS.violet, points: vo2, endLabel: (p) => fmtDur(p.y * 60), width: 1.5 },
  ];
  const refs = [{ y: RACE.goal / 60, label: "MÅL 1:20", color: COLORS.goal }];
  if (course.varvet) refs.push({ y: course.varvet.moving_s / 60, label: `VARVET ${course.varvet.d.getFullYear()}`, color: COLORS.muted });
  legend($("pred-legend"), [["Från dina insatser", COLORS.cyan], ["Från VO2max (potential)", COLORS.violet]]);
  const vals = [...weekly, ...vo2].map((p) => p.y).filter((v) => v != null);
  const yMin = Math.floor(Math.min(RACE.goal / 60, ...vals) - 2);
  const yMax = Math.ceil(Math.min(Math.max(...vals), (course.varvet ? course.varvet.moving_s : RACE.goal) / 60 + 12) + 1);
  lineChart($("pred-chart"), {
    series, refs, height: 280, xMin: first, xMax: now, yMin, yMax,
    yFmt: (v) => fmtDur(v * 60).replace(/:00$/, ""), tipFmt: (v) => fmtDur(v * 60),
    yTicks: (lo, hi) => { const st = hi - lo > 16 ? 4 : 2; const out = []; for (let m = Math.ceil(lo / st) * st; m <= hi; m += st) out.push(m); return out; },
  });
  $("pred-note").textContent = `Snabbaste 5 km, 10 km eller halvmara senaste 8 veckorna, omräknad till halvmara plus ${fmtDur(course.cost)} för banan. ` +
    "Bygger på insatser i träningspass, så ett riktigt lopp ger en skarpare prognos.";
}

// ---- Belastning
function renderLoad(ctx) {
  const { wellness, runs, now } = ctx;
  const w = wellness.filter((x) => x.ctl != null);
  const last = w[w.length - 1];
  const tiles = [];
  if (last) {
    const tsb = last.ctl - last.atl, ratio = last.ctl ? last.atl / last.ctl : 0;
    const past = w.find((x) => last.d - x.d <= 28 * DAY);
    const ramp = past ? (last.ctl - past.ctl) / 4 : 0;
    tiles.push(["Form", `${tsb > 0 ? "+" : ""}${nf0.format(tsb)}`,
      tsb < -30 ? ["bad", "Överbelastad"] : tsb < -10 ? ["good", "Produktiv träning"] : tsb <= 10 ? ["good", "Balanserad"] : ["warn", "Utvilad, kan öka"]]);
    tiles.push(["Belastningskvot", nf1.format(ratio),
      ratio > 1.5 ? ["bad", "Skaderisk, dra ner"] : ratio > 1.3 ? ["warn", "Hög, var försiktig"] : ratio >= 0.8 ? ["good", "Lagom (0,8–1,3)"] : ["warn", "Låg, utrymme att öka"]]);
    tiles.push(["Kondition", nf0.format(last.ctl), ramp >= 2 ? ["good", `Ökar ${nf1.format(ramp)}/vecka`] : ramp >= 0 ? ["warn", `Står still (+${nf1.format(ramp)}/v)`] : ["warn", `Sjunker (${nf1.format(ramp)}/v)`]]);
  }
  const loadIn = (a, b) => sum(runs.filter((r) => r.d > a && r.d <= b && r.load), (r) => r.load);
  const l7 = loadIn(new Date(+now - 7 * DAY), now), l28 = loadIn(new Date(+now - 28 * DAY), now) / 4;
  if (l28) tiles.push(["Senaste 7 dagarna", nf0.format(l7), l7 > l28 * 1.3 ? ["warn", `${Math.round((l7 / l28 - 1) * 100)} % över snittet`] : ["good", `snitt ${nf0.format(l28)}/vecka`]]);
  const col = { good: "var(--good)", warn: "var(--warn)", bad: "var(--bad)" };
  $("load-tiles").innerHTML = tiles.map(([k, v, [st, txt]]) => `<div class="tile"><span class="k">${k}</span><span class="v">${v}</span>
      <span class="state"><i style="background:${col[st]}"></i>${txt}</span></div>`).join("");
  const since = new Date(+now - 182 * DAY), pts = w.filter((x) => x.d >= since);
  legend($("load-legend"), [["Kondition (CTL)", COLORS.cyan], ["Trötthet (ATL)", COLORS.violet]]);
  lineChart($("load-chart"), {
    series: [
      { name: "Kondition", color: COLORS.cyan, points: pts.map((x) => ({ x: x.d, y: x.ctl })), endLabel: (p) => nf0.format(p.y) },
      { name: "Trötthet", color: COLORS.violet, points: pts.map((x) => ({ x: x.d, y: x.atl })), endLabel: (p) => nf0.format(p.y), width: 1.5 },
    ], height: 220, yMin: 0,
  });
}

function renderGauge(ctx) {
  const { now, runs } = ctx;
  const { target } = ctx.week;
  const start = startOfWeek(now);
  const done = sum(runs.filter((r) => r.d >= start), (r) => r.distance_m) / 1000;
  const frac = done / target, shown = Math.min(1, frac);
  const dayIdx = (now.getDay() + 6) % 7, expected = (dayIdx + 1) / 7;   // jämn fördelning måndag–söndag
  const cx = 110, cy = 104, R = 86;
  const pt = (f) => [cx - R * Math.cos(Math.PI * f), cy - R * Math.sin(Math.PI * f)];
  const arc = (f) => { const [x, y] = pt(f); return `M${cx - R},${cy} A${R},${R} 0 0 1 ${x.toFixed(1)},${y.toFixed(1)}`; };
  const [mx1, my1] = [cx - (R - 12) * Math.cos(Math.PI * expected), cy - (R - 12) * Math.sin(Math.PI * expected)];
  const [mx2, my2] = [cx - (R + 12) * Math.cos(Math.PI * expected), cy - (R + 12) * Math.sin(Math.PI * expected)];
  const color = frac >= 1 ? "var(--good)" : "var(--accent)";
  const left = Math.max(0, target - done), daysLeft = 6 - dayIdx;
  $("gauge").innerHTML = `<svg viewBox="0 0 220 122" role="img" aria-label="${Math.round(frac * 100)} procent av veckomålet">
      <path d="${arc(1)}" class="gauge-track"/>
      ${shown > 0 ? `<path d="${arc(shown)}" class="gauge-fill" style="stroke:${color}"/>` : ""}
      <line x1="${mx1}" y1="${my1}" x2="${mx2}" y2="${my2}" class="gauge-mark"/>
    </svg>
    <div class="gauge-center"><span class="gauge-value">${Math.round(frac * 100)} %</span>
      <span class="gauge-label">${nf1.format(done)} av ${target} km</span></div>`;
  $("gauge-text").innerHTML = frac >= 1 ? `<strong>Veckomålet är nått.</strong> Resten av veckan kan vara lugn.`
    : `<strong>${nf1.format(left)} km kvar</strong> ${daysLeft ? `på ${daysLeft + 1} dagar inkl. idag` : "idag"}. ` +
      (frac >= expected ? "Du ligger före schemat." : `Strecket visar var du borde vara idag (${Math.round(expected * 100)} %).`);
}

function renderVolume(ctx) {
  const weeks = weeklyKm(ctx.runs, 20, ctx.now);
  barChart($("vol-chart"), {
    bars: weeks.map((w) => ({ label: `v${w.week}`, values: [w.km], tip: `<div>Vecka ${w.week}</div><b>${nf1.format(w.km)} km</b> · ${w.runs.length} pass` })),
    colors: [COLORS.cyan], band: ctx.phase.vol, labelEvery: 4, height: 260,
  });
}

function renderRecovery(ctx) {
  const since = new Date(+ctx.now - 90 * DAY);
  const w = ctx.wellness.filter((x) => x.d >= since);
  const mini = (id, field, name) => {
    const pts = w.map((x) => ({ d: x.d, v: x[field] }));
    lineChart($(id), {
      series: [
        { name: `${name}, dag`, color: COLORS.cyan, points: pts.map((p) => ({ x: p.d, y: p.v })), width: 1, faint: true },
        { name, color: COLORS.cyan, points: rolling(pts, 7, "v"), endLabel: (p) => nf0.format(p.y) },
      ],
      height: 120, yPad: 0.15,
    });
  };
  mini("rhr-chart", "restingHR", "Vilopuls");
  mini("hrv-chart", "hrv", "HRV");
}

// Svenska lopptider: antal resultat per tidsintervall (alla löpare), från RunnersGear SpringStatistik
// (aggregerade officiella resultat 2015–2026). [intervallets start i sekunder, antal]; sista talet är slutet på sista intervallet.
const SE_DIST = {
  "5K": { start: 900, step: 300, counts: [1285, 10517, 33860, 38711, 20470, 8004, 4381, 3467, 2237, 2015] },
  "10K": { start: 1800, step: 300, counts: [645, 4896, 17086, 38758, 54950, 64511, 52478, 39234, 26562, 15583, 8693, 4455, 2225, 1228, 1720] },
  "Half-Marathon": { start: 3600, step: 600, counts: [211, 2341, 12026, 32650, 59984, 80138, 71665, 58212, 40951, 25074, 14379, 7521, 3450, 1811, 937, 480, 293, 182, 234] },
  "Marathon": { start: 7200, step: 900, counts: [20, 126, 528, 2020, 3677, 7136, 9851, 14058, 12659, 13499, 12081, 10763, 7484, 6053, 4409, 3037, 1865, 921, 170, 14] },
};

// Normalfördelningens kvantil och fördelningsfunktion (för interpolation i probit-skala)
function normCdf(z) { const t = 1 / (1 + 0.2316419 * Math.abs(z)); const d = 0.3989423 * Math.exp(-z * z / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return z > 0 ? 1 - p : p; }
function normInv(p) { let lo = -8, hi = 8; for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (normCdf(m) < p) lo = m; else hi = m; } return (lo + hi) / 2; }

// Andel svenska löpare som är snabbare än tiden. Interpolerar linjärt i (ln tid, probit) mellan
// intervallgränserna och förlänger den snabbaste delen av kurvan för tider i det första intervallet.
function swedishShareFaster(key, secs) {
  const d = SE_DIST[key]; if (!d) return null;
  const n = d.counts.reduce((a, b) => a + b, 0);
  const pts = []; let c = 0;
  d.counts.forEach((k, i) => { c += k; const f = c / n; if (f > 0 && f < 1) pts.push([Math.log(d.start + (i + 1) * d.step), normInv(f)]); });
  const x = Math.log(secs);
  let a = pts[0], b = pts[1];
  for (let i = 1; i < pts.length; i++) { a = pts[i - 1]; b = pts[i]; if (x <= b[0]) break; }
  if (x < pts[0][0]) { a = pts[0]; b = pts[1]; }
  return normCdf(a[1] + ((x - a[0]) * (b[1] - a[1])) / (b[0] - a[0]));
}

function pctLine(key, secs) {
  const f = swedishShareFaster(key, secs);
  if (f == null) return `<div class="pb-pct muted">Ingen svensk statistik</div>`;
  const top = Math.max(f * 100, 0.1);
  const pct = 100 - top;
  return `<div class="pb-pct" title="Andel av resultaten i svenska lopp 2015–2026 som är snabbare">Percentil <b>${nf1.format(pct)}</b> · topp ${nf1.format(top)} %</div>`;
}

function renderPBs(ctx) {
  $("pbs").innerHTML = PB_KEYS.map(([k, meters, label]) => {
    let best = null;
    for (const r of ctx.runs) if (r.eff[k] && (!best || r.eff[k] < best.t)) best = { t: r.eff[k], r };
    if (!best) return `<div class="pb"><span class="k">${label}</span><div class="pb-time muted">–</div><div class="pb-meta">Inget lopp än</div></div>`;
    return `<div class="pb"><span class="k">${label}</span><div class="pb-time">${fmtDur(best.t)}</div>
      <div class="pb-meta">${fmtPace(best.t / (meters / 1000))} /km · ${fmtDate(best.r.d, { month: "short", year: "numeric" })}</div>${pctLine(k, best.t)}</div>`;
  }).join("");
}

function routeSvg(route) {
  if (!route || route.length < 2) return `<svg class="route" viewBox="0 0 48 48" aria-hidden="true"><rect width="48" height="48" rx="10"/></svg>`;
  const k = Math.cos((route[0][0] * Math.PI) / 180);
  const pts = route.map(([lat, lng]) => [lng * k, -lat]);
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const minX = Math.min(...xs), minY = Math.min(...ys);
  const span = Math.max(Math.max(...xs) - minX, Math.max(...ys) - minY) || 1;
  const pad = 7, size = 48 - 2 * pad;
  const offX = pad + (size - ((Math.max(...xs) - minX) / span) * size) / 2, offY = pad + (size - ((Math.max(...ys) - minY) / span) * size) / 2;
  const d = pts.map((p, i) => `${i ? "L" : "M"}${(offX + ((p[0] - minX) / span) * size).toFixed(1)},${(offY + ((p[1] - minY) / span) * size).toFixed(1)}`).join("");
  return `<svg class="route" viewBox="0 0 48 48" aria-hidden="true"><rect width="48" height="48" rx="10"/><path d="${d}"/></svg>`;
}

function renderRuns(ctx) {
  $("runs").innerHTML = ctx.runs.slice(0, 4).map((r) => `<article class="run">${routeSvg(r.route)}
    <div><h3>${esc(r.name || "Löppass")}</h3><div class="run-meta">${fmtDate(r.d, { weekday: "short", day: "numeric", month: "short" })}${r.avg_hr ? ` · ${r.avg_hr} bpm` : ""}</div></div>
    <div class="run-nums">${nf1.format(r.distance_m / 1000)} km<span>${fmtPace(r.moving_s / (r.distance_m / 1000))} /km</span></div></article>`).join("");
}

// ---------------------------------------------------------------- start
// ---- Mot Almgren på Varvet
// Andreas Almgren: VM-guld i halvmaraton, Köpenhamn 20 sep 2026, 58:06 (europarekord). Uppdatera för hand vid nytt rekord.
const ALMGREN = { hm: 3486, label: "58:06 från VM-guldet 2026" };
const COURSE_MARKS = [["Älvsborgsbron", 5.55], ["Hisingsbron", 14.4]];

// Tid längs banan: varje 50 m-bit får en kostnad efter lutningen (uppför kostar mer än nedför ger tillbaka)
function courseTimeline(course) {
  const p = course.pts, step = course.step_m;
  const ele = p.map((_, i) => avg(p.slice(Math.max(0, i - 3), i + 4).map((q) => q[2])));   // jämna ut höjddata
  const w = [0];
  for (let i = 1; i < p.length; i++) {
    const g = Math.max(-10, Math.min(10, ((ele[i] - ele[i - 1]) / step) * 100));
    w.push(w[i - 1] + step * (g > 0 ? 1 + 0.033 * g : 1 + 0.018 * g));
  }
  return { ele, w, total: w[w.length - 1] };
}
// Var på banan (km) är man efter `secs` om hela loppet tar `finish` sekunder
function kmAt(tl, course, secs, finish) {
  const target = (Math.min(secs, finish) / finish) * tl.total;
  const i = tl.w.findIndex((v) => v >= target);
  if (i <= 0) return i === 0 ? 0 : course.length_m / 1000;
  const f = (target - tl.w[i - 1]) / (tl.w[i] - tl.w[i - 1]);
  return ((i - 1 + f) * course.step_m) / 1000 * (21.0975 / (course.length_m / 1000));
}
const idxAtKm = (course, km) => Math.min(course.pts.length - 1, Math.round(((km * (course.length_m / 1000)) / 21.0975) * 1000 / course.step_m));

function renderAlmgren(ctx) {
  const { course: cc, pred, varvetCourse: course, runs } = ctx;
  const el = $("alm-map");
  if (!course) { el.closest(".card").hidden = true; return; }
  // Din tid på Varvet: prognosen (platt form + broarna), annars personbästa på halvmaraton
  let mine = pred ? pred.hmEq + cc.cost : null, mineSrc = "din prognos för Varvet";
  if (!mine) { const pb = Math.min(...runs.map((r) => r.eff["Half-Marathon"]).filter(Boolean)); mine = isFinite(pb) ? pb : null; mineSrc = "ditt personbästa"; }
  if (!mine) { el.closest(".card").hidden = true; return; }
  // Almgren på Varvet: hans VM-tid plus samma andel för broarna som banan kostar dig
  const flat = pred ? pred.hmEq : mine - cc.cost;
  const alm = Math.round(ALMGREN.hm * (1 + cc.cost / flat));
  const tl = courseTimeline(course);
  const youKm = kmAt(tl, course, alm, mine), goalKm = kmAt(tl, course, alm, RACE.goal);
  const near = COURSE_MARKS.map(([n, k]) => [n, k, Math.abs(k - youKm)]).sort((a, b) => a[2] - b[2])[0];
  const where = near[2] < 0.6 ? `vid ${near[0]}` : youKm > near[1] ? `efter ${near[0]}` : `före ${near[0]}`;

  // Karta
  const W = Math.max(260, el.clientWidth), H = Math.round(W * 0.62), pad = 18;
  const lat0 = course.pts[0][0], k = Math.cos((lat0 * Math.PI) / 180);
  const xs = course.pts.map((q) => q[1] * k), ys = course.pts.map((q) => -q[0]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const s = Math.min((W - 2 * pad) / (maxX - minX), (H - 2 * pad) / (maxY - minY));
  const ox = (W - (maxX - minX) * s) / 2, oy = (H - (maxY - minY) * s) / 2;
  const P = (i) => [ox + (xs[i] - minX) * s, oy + (ys[i] - minY) * s];
  const path = (a, b) => course.pts.slice(a, b + 1).map((_, j) => { const [x, y] = P(a + j); return `${j ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`; }).join("");
  const yi = idxAtKm(course, youKm), [yx, yy] = P(yi), [fx, fy] = P(course.pts.length - 1);
  const marks = COURSE_MARKS.map(([n, km]) => { const [x, y] = P(idxAtKm(course, km)); return `<circle cx="${x}" cy="${y}" r="3" class="alm-mark"/>${Math.abs(km - youKm) < 0.8 ? "" : `<text x="${x + 7}" y="${y - 7}" class="axis">${n}</text>`}`; }).join("");
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Varvetbanan med din position när Almgren går i mål">
    <path d="${path(0, course.pts.length - 1)}" class="alm-route"/>
    <path d="${path(0, yi)}" class="alm-done"/>
    ${marks}
    <circle cx="${fx}" cy="${fy}" r="6" class="alm-alm"/><text x="${fx + 10}" y="${fy + 16}" class="lbl">Start/mål · Almgren ${fmtDur(alm)}</text>
    <circle cx="${yx}" cy="${yy}" r="7" class="alm-you"/><text x="${yx + 11}" y="${yy + 4}" class="lbl">Du, km ${nf1.format(youKm)}${near[2] < 0.6 ? ` · ${near[0]}` : ""}</text>
  </svg>`;

  // Höjdprofil med din position och var sub 80 hade tagit dig
  const pe = $("alm-profile"), PW = Math.max(260, pe.clientWidth), PH = 96, top = 10, bot = 22;
  const n = tl.ele.length, eMax = Math.max(...tl.ele) * 1.1;
  const X = (i) => (i / (n - 1)) * PW, Y = (e) => top + (1 - e / eMax) * (PH - top - bot);
  const area = (a, b) => `M${X(a)},${PH - bot}` + tl.ele.slice(a, b + 1).map((e, j) => `L${X(a + j).toFixed(1)},${Y(e).toFixed(1)}`).join("") + `L${X(b)},${PH - bot}Z`;
  const gi = idxAtKm(course, goalKm);
  pe.innerHTML = `<svg viewBox="0 0 ${PW} ${PH}" aria-hidden="true">
    <path d="${area(0, n - 1)}" class="alm-area"/><path d="${area(0, yi)}" class="alm-area-done"/>
    <line x1="${X(gi)}" x2="${X(gi)}" y1="${top - 4}" y2="${PH - bot}" class="alm-goal"/>
    <text x="${X(gi) + 4}" y="${top + 6}" class="axis">sub 80: km ${nf1.format(goalKm)}</text>
    <line x1="${X(yi)}" x2="${X(yi)}" y1="${top - 4}" y2="${PH - bot}" class="alm-you-line"/>
    ${[0, 5, 10, 15, 20].map((km) => `<text x="${Math.min(PW - 14, X(idxAtKm(course, km)))}" y="${PH - 6}" class="axis" text-anchor="${km ? "middle" : "start"}">${km}</text>`).join("")}
  </svg>`;

  $("alm-text").innerHTML = `När Almgren går i mål på <strong>${fmtDur(alm)}</strong> är du på <strong>km ${nf1.format(youKm)}</strong>, ${where}. ` +
    `Du har <strong>${nf1.format(21.0975 - youKm)} km</strong> kvar och går i mål <strong>${fmtDur(mine - alm)}</strong> senare. ` +
    `Springer du sub 80 är du på km ${nf1.format(goalKm)}.`;
  $("alm-note").textContent = `Almgrens ${ALMGREN.label} plus samma andel för broarna som banan kostar dig. Din tid: ${mineSrc} (${fmtDur(mine)}). Fart längs banan justerad för backarna. Bana: Göteborgsvarvet 2026.`;
}

// ---- Löpekonomi: tempo vid samma puls på lugna pass
// Tempot räknas om till en fast referenspuls (andel av pulsreserven) och justeras för backar (1 höjdmeter ≈ 6 m platt).
function economy(ctx) {
  if (ctx._econ) return ctx._econ;
  const { runs, wellness, zones } = ctx;
  const maxHrs = runs.map((r) => r.max_hr).filter(Boolean).sort((a, b) => a - b);
  const hrMax = maxHrs.length ? maxHrs[Math.floor(maxHrs.length * 0.98)] : 190;
  const rhrs = wellness.map((w) => w.restingHR).filter(Boolean).sort((a, b) => a - b);
  const restBase = rhrs.length ? rhrs[Math.floor(rhrs.length / 2)] : 50;
  const restByDay = new Map(wellness.filter((w) => w.restingHR).map((w) => [w.date, w.restingHR]));
  const cand = runs.filter((r) => r.avg_hr && r.distance_m >= 5000 && r.moving_s >= 1200 && r.avg_hr >= hrMax * 0.7 && r.avg_hr <= hrMax * 0.85 && !isQuality(r, zones));
  const ref = Math.round(avg(cand.map((r) => r.avg_hr)) / 5) * 5 || 145;
  const pts = [];
  for (const r of cand) {
    const rest = restByDay.get(dayKey(r.d)) || restBase;
    const scale = (r.avg_hr - rest) / (ref - rest);
    if (scale < 0.8 || scale > 1.25) continue;
    const pace = r.moving_s / ((r.distance_m + 6 * (r.elev_m || 0)) / 1000);
    pts.push({ x: r.d, y: pace * scale, r });
  }
  pts.sort((a, b) => a.x - b.x);
  // Trend: snitt av passen senaste 6 veckorna (minst 3 pass)
  const trend = pts.map((p) => {
    const win = pts.filter((q) => q.x <= p.x && p.x - q.x <= 42 * DAY);
    return { x: p.x, y: win.length >= 3 ? avg(win.map((q) => q.y)) : null };
  });
  const trendAt = (d) => { const t = [...trend].reverse().find((p) => p.x <= d && p.y != null); return t && d - t.x <= 30 * DAY ? t.y : null; };
  return (ctx._econ = { pts, trend, ref, hrMax, trendAt });
}

function renderEconomy(ctx) {
  const { now } = ctx;
  const e = economy(ctx);
  const cur = e.trendAt(now);
  const cmp = (days) => { const v = e.trendAt(new Date(+now - days * DAY)); return cur && v ? cur - v : null; };
  const d3 = cmp(91);
  const best = e.trend.filter((p) => p.y != null).reduce((b, p) => (!b || p.y < b.y ? p : b), null);
  const sgn = (d) => (Math.abs(d) < 0.5 ? "±0 s" : `${d > 0 ? "+" : "−"}${Math.abs(Math.round(d))} s`);
  const state = (d) => d == null ? ["warn", "För lite data"] : d <= -3 ? ["good", `${Math.round(-d)} s/km snabbare`] : d >= 3 ? ["warn", `${Math.round(d)} s/km långsammare`] : ["good", "Oförändrat"];
  const col = { good: "var(--good)", warn: "var(--warn)" };
  const tiles = [
    ["Nu", cur ? `${fmtPace(cur)}` : "–", [cur ? "good" : "warn", cur ? `/km vid ${e.ref} bpm` : "För få lugna pass"]],
    ["Mot 3 mån sedan", d3 == null ? "–" : sgn(d3), state(d3)],
    ["Bästa period", best ? fmtPace(best.y) : "–", best ? [cur && cur - best.y <= 3 ? "good" : "warn",
      `${fmtDate(best.x, { month: "short", year: "numeric" })}${cur ? ` · ${Math.round(cur - best.y)} s/km kvar` : ""}`] : ["warn", "För lite data"]],
  ];
  $("econ-tiles").innerHTML = tiles.map(([k, v, [st, txt]]) => `<div class="tile"><span class="k">${k}</span><span class="v">${v}</span>
      <span class="state"><i style="background:${col[st]}"></i>${txt}</span></div>`).join("");
  $("econ-sub").textContent = `Tempo på lugna pass omräknat till ${e.ref} bpm och platt mark · lägre är bättre`;
  legend($("econ-legend"), [["Trend, 6 veckor", COLORS.cyan], ["Enskilda pass", COLORS.muted]]);
  const vals = e.pts.map((p) => p.y).sort((a, b) => a - b);
  const q = (f) => vals[Math.floor((vals.length - 1) * f)];
  lineChart($("econ-chart"), {
    series: [
      { name: "Pass", color: COLORS.muted, points: e.pts, dots: true },
      { name: "Trend", color: COLORS.cyan, points: e.trend, endLabel: (p) => fmtPace(p.y) },
    ],
    height: 240, yMin: vals.length ? q(0.02) - 8 : undefined, yMax: vals.length ? q(0.98) + 8 : undefined,
    yFmt: (v) => fmtPace(v), tipFmt: (v) => `${fmtPace(v)} /km`,
  });
}

function buildCtx(data, varvetCourse) {
  const { runs, wellness } = prepare(data);
  const now = new Date();
  const weeksLeft = (RACE.date - now) / (7 * DAY);
  const pred = predictionAt(runs, now);
  const lastVo2 = [...wellness].reverse().find((w) => w.vo2max);
  const vdot = pred ? vdotFrom(RACE.dist, pred.hmEq) : lastVo2 ? lastVo2.vo2max : 50;
  const zones = {
    easy: [paceAtFraction(vdot, 0.62), paceAtFraction(vdot, 0.72)],
    threshold: [paceAtFraction(vdot, 0.86), paceAtFraction(vdot, 0.89)],
    interval: paceAtFraction(vdot, 0.975),
  };
  const last7 = wellness.filter((w) => now - w.d <= 7 * DAY), base = wellness.filter((w) => now - w.d <= 60 * DAY);
  const recovery = {
    rhr7: avg(last7.map((w) => w.restingHR).filter(Boolean)), rhrB: avg(base.map((w) => w.restingHR).filter(Boolean)),
    hrv7: avg(last7.map((w) => w.hrv).filter(Boolean)), hrvB: avg(base.map((w) => w.hrv).filter(Boolean)),
    sleep7: avg(last7.map((w) => w.sleepSecs).filter(Boolean)),
  };
  recovery.weekStressed = !!(recovery.rhr7 && recovery.hrv7 && (recovery.rhr7 > recovery.rhrB + 3 || recovery.hrv7 < recovery.hrvB * 0.9));
  // Dagens värden (senaste natten) så att en enskild dålig natt syns direkt
  const lastW = wellness[wellness.length - 1];
  recovery.today = lastW && now - lastW.d <= 1.5 * DAY ? lastW : null;
  const tw = recovery.today;
  recovery.todayBad = !!(tw && ((tw.hrv && recovery.hrvB && tw.hrv < recovery.hrvB * 0.75) || (tw.restingHR && recovery.rhrB && tw.restingHR > recovery.rhrB + 5)));
  recovery.stressed = recovery.weekStressed || recovery.todayBad;
  const ctx = {
    runs, wellness, now, weeksLeft, phase: phaseFor(weeksLeft), pred, zones, recovery, varvetCourse,
    course: courseCost(runs), goalPace: Math.floor(RACE.goal / (RACE.dist / 1000)),
  };
  ctx.week = weekTarget(runs, now, ctx.phase);
  return ctx;
}

const SECTIONS = [renderHero, renderPlan, renderGauge, renderRecs, renderPrediction, renderAlmgren, renderLoad, renderEconomy, renderVolume, renderRecovery, renderPBs, renderRuns];
const state = { ctx: null, course: null, updatedAt: null, busy: false };
const fresh = (url) => fetch(`${url}${url.includes("?") ? "&" : "?"}t=${Date.now()}`, { cache: "no-store" });

function render() {
  for (const fn of SECTIONS) { try { fn(state.ctx); } catch (err) { console.error(fn.name, err); } }
}

async function loadData() {
  const data = await (await fresh("data/activities.json")).json();
  state.updatedAt = data.updated_at;
  state.ctx = buildCtx(data, state.course);
  window.__ctx = state.ctx; window.__rules = REC_RULES; window.__pred = predictionAt;   // för felsökning i konsolen
  $("sync").textContent = `Synk ${new Date(data.updated_at).toLocaleString("sv-SE", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`;
  render();
}

// En app på hemskärmen laddas inte om när den öppnas, den väcks bara.
// Kolla därför efter ny version av sidan och ny data varje gång den visas, och var tionde minut.
const myVersion = (document.querySelector('script[src*="app.js"]')?.getAttribute("src").match(/v=(\w+)/) || [])[1];
async function refresh() {
  if (state.busy || document.visibilityState !== "visible") return;
  state.busy = true;
  try {
    const html = await (await fresh("./")).text();
    const live = (html.match(/app\.js\?v=(\w+)/) || [])[1];
    if (myVersion && live && live !== myVersion) { location.reload(); return; }
    await loadData();
  } catch (err) { console.warn("Kunde inte uppdatera", err); } finally { state.busy = false; }
}

async function main() {
  state.course = await fetch("data/varvet_course.json").then((r) => (r.ok ? r.json() : null)).catch(() => null);
  await loadData();
  let t; window.addEventListener("resize", () => { clearTimeout(t); t = setTimeout(render, 200); });
  document.addEventListener("visibilitychange", refresh);
  window.addEventListener("pageshow", (e) => { if (e.persisted) refresh(); });
  window.addEventListener("focus", refresh);
  setInterval(refresh, 10 * 60 * 1000);
}

main().catch((err) => {
  console.error(err);
  $("sync").textContent = "Kunde inte läsa data";
});
