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
];
const PRED_KEYS = ["5K", "10K", "Half-Marathon"];   // insatser som räknas om till halvmaraton
const PRED_WINDOW_DAYS = 56;                          // prognos = bästa insats senaste 8 veckorna
const DAY = 864e5;
const COLORS = { cyan: "#39d0ff", violet: "#9887ef", goal: "#f4f7fa", muted: "#7fa3b5", z1: "#1f6585", z2: "#2fa8d6", z3: "#9beaff" };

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
      if (r.distance_m >= m && r.distance_m <= m * 1.04 && (!eff[k] || r.moving_s < eff[k])) eff[k] = r.moving_s;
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

// ---------------------------------------------------------------- sektioner
function renderHero(ctx) {
  const { now, runs, pred, weeksLeft, phase } = ctx;
  const daysLeft = Math.max(0, Math.ceil((RACE.date - now) / DAY));
  $("days-left").textContent = daysLeft;
  $("race-name").textContent = RACE.name;
  $("race-date").textContent = `${fmtDate(RACE.date, { weekday: "long", day: "numeric", month: "long", year: "numeric" })} · måltempo ${fmtPace(Math.floor(RACE.goal / (RACE.dist / 1000)))} /km`;

  // Ring: andel av året fram till loppet som har gått
  const frac = Math.min(1, Math.max(0, 1 - daysLeft / 365));
  const R = 86, C = 2 * Math.PI * R;
  let ticks = "";
  for (let i = 0; i < 60; i++) {
    const a = (i / 60) * 2 * Math.PI, r1 = 96, r2 = i % 5 ? 99 : 102;
    ticks += `<line x1="${100 + r1 * Math.sin(a)}" y1="${100 - r1 * Math.cos(a)}" x2="${100 + r2 * Math.sin(a)}" y2="${100 - r2 * Math.cos(a)}"/>`;
  }
  $("ring").innerHTML = `<g class="ring-ticks">${ticks}</g><g class="ring-spin"><circle cx="100" cy="100" r="74"/></g>
    <circle class="ring-track" cx="100" cy="100" r="${R}"/>
    <circle class="ring-fill" cx="100" cy="100" r="${R}" stroke-dasharray="${C * frac} ${C}" transform="rotate(-90 100 100)"/>`;

  if (pred) {
    $("pred-now").textContent = fmtDur(pred.hmEq);
    $("pred-src").textContent = `från ${PB_KEYS.find((p) => p[0] === pred.hmSrc)[2]} ${fmtDur(pred.eff[pred.hmSrc])}, ${fmtDate(pred.d, { day: "numeric", month: "short" })}`;
    const gap = pred.hmEq - RACE.goal;
    $("gap").textContent = gap > 0 ? `−${fmtDur(gap)}` : "I mål ✓";
    $("gap").className = "v" + (gap <= 0 ? " glow" : "");
    $("gap-pace").textContent = gap > 0 ? `${Math.round(gap / (RACE.dist / 1000))} s/km snabbare behövs` : "prognosen är under 1:20";
  } else {
    $("pred-now").textContent = "–";
    $("pred-src").textContent = "inga snabba insatser senaste 8 v";
  }
  const varvet = runs.filter((r) => r.d.getMonth() === 4 && r.d.getDate() >= 10 && r.distance_m >= 20900 && r.distance_m <= 21900)
    .sort((a, b) => a.moving_s - b.moving_s)[0];
  if (varvet) {
    $("varvet-best").textContent = fmtDur(varvet.moving_s);
    $("varvet-best-src").textContent = `${varvet.d.getFullYear()} · klockans tid`;
  }
  $("phase").textContent = phase.name;
  $("phase-sub").textContent = `${phase.short} · ${Math.max(0, Math.floor(weeksLeft))} veckor kvar`;
}

function renderPrediction(ctx) {
  const { runs, wellness, now } = ctx;
  const first = new Date(now); first.setMonth(first.getMonth() - 18);
  const weekly = [];
  for (let d = startOfWeek(first); d <= now; d = new Date(+d + 7 * DAY)) {
    const end = new Date(Math.min(+d + 7 * DAY - 1, +now));
    const p = predictionAt(runs, end);
    weekly.push({ x: end, y: p ? p.hmEq / 60 : null, r: p });
  }
  const vo2 = wellness.filter((w) => w.vo2max).map((w) => ({ x: w.d, y: timeFromVdot(w.vo2max, RACE.dist) / 60 }));
  const series = [
    { name: "Prognos från insatser", color: COLORS.cyan, points: weekly, endLabel: (p) => fmtDur(p.y * 60) },
    { name: "Prognos från VO2max", color: COLORS.violet, points: vo2, endLabel: (p) => fmtDur(p.y * 60) },
  ];
  const varvet = runs.filter((r) => r.d.getMonth() === 4 && r.distance_m >= 20900 && r.distance_m <= 21900).sort((a, b) => a.moving_s - b.moving_s)[0];
  const refs = [{ y: RACE.goal / 60, label: "MÅL 1:20", color: COLORS.goal }];
  if (varvet) refs.push({ y: varvet.moving_s / 60, label: `VARVET ${varvet.d.getFullYear()}`, color: COLORS.muted });
  legend($("pred-legend"), [["Prognos från insatser", COLORS.cyan], ["Prognos från VO2max", COLORS.violet], ["Mål", COLORS.goal]]);
  const vals = [...weekly, ...vo2].map((p) => p.y).filter((v) => v != null);
  const yMin = Math.floor(Math.min(RACE.goal / 60, ...vals) - 2);
  const yMax = Math.ceil(Math.min(Math.max(...vals), (varvet ? varvet.moving_s : RACE.goal) / 60 + 12) + 1);
  lineChart($("pred-chart"), {
    series, refs, height: 300, xMin: first, xMax: now, yMin, yMax,
    yFmt: (v) => fmtDur(v * 60).replace(/:00$/, ""),
    tipFmt: (v) => fmtDur(v * 60),
    yTicks: (lo, hi) => { const st = hi - lo > 16 ? 4 : 2; const out = []; for (let m = Math.ceil(lo / st) * st; m <= hi; m += st) out.push(m); return out; },
  });
  $("pred-note").textContent = "Insatsprognosen räknar om din snabbaste 5 km, 10 km eller halvmara de senaste 8 veckorna till halvmaratontid (Riegel). " +
    "VO2max-prognosen visar vad klockans syreupptagning teoretiskt räcker till (Daniels VDOT), alltså din potential.";
}

function renderRecs(ctx) {
  const { runs, wellness, now, pred, weeksLeft, phase } = ctx;
  const recs = [];
  const goalPace = Math.floor(RACE.goal / (RACE.dist / 1000));

  // 1. Prognos mot mål
  if (pred) {
    const gap = pred.hmEq - RACE.goal;
    const need10 = RACE.goal / Math.pow(RACE.dist / 10000, 1.06), need5 = RACE.goal / Math.pow(RACE.dist / 5000, 1.06);
    recs.push({
      status: gap <= 0 ? "good" : "warn", cat: "Prognos",
      title: gap <= 0 ? "Du är i sub 80-form" : `${fmtDur(gap)} från målet`,
      text: `Bästa insatsen senaste 8 veckorna (${PB_KEYS.find((p) => p[0] === pred.hmSrc)[2]} på <strong>${fmtDur(pred.eff[pred.hmSrc])}</strong>) motsvarar <strong>${fmtDur(pred.hmEq)}</strong>. ` +
        `Sub 80 motsvarar ungefär <strong>10 km på ${fmtDur(need10)}</strong> eller <strong>5 km på ${fmtDur(need5)}</strong>.`,
    });
  }

  // 2. Potential från VO2max
  const vo2 = [...wellness].reverse().find((w) => w.vo2max);
  if (vo2) {
    const t = timeFromVdot(vo2.vo2max, RACE.dist);
    recs.push({
      status: t <= RACE.goal ? "good" : "warn", cat: "Potential",
      title: `VO2max ${nf0.format(vo2.vo2max)} räcker till ${fmtDur(t)}`,
      text: t <= RACE.goal
        ? "Motorn finns redan för sub 80. Det som saknas är uthållighet i högt tempo, och det byggs med tröskelpass och långa pass."
        : "Syreupptagningen behöver höjas något. Intervaller kring 5 km-fart ger mest effekt.",
    });
  }

  // 3. Veckovolym
  const weeks = weeklyKm(runs, 5, now).slice(0, 4);   // fyra hela veckor före denna
  const vol4 = avg(weeks.map((w) => w.km));
  const [vlo, vhi] = phase.vol;
  recs.push({
    status: vol4 >= vlo && vol4 <= vhi + 5 ? "good" : "warn", cat: "Volym",
    title: `${nf0.format(vol4)} km/vecka senaste 4 veckorna`,
    text: vol4 < vlo
      ? `I ${phase.name.toLowerCase()} brukar <strong>${vlo}–${vhi} km/vecka</strong> fungera för sub 80. Öka med högst 10 % per vecka: sikta på <strong>${nf0.format(Math.min(vlo, vol4 * 1.1))} km</strong> nästa vecka och var fjärde vecka lite lättare.`
      : vol4 > vhi + 5
        ? `Mer än vad fasen kräver (${vlo}–${vhi} km). Håll volymen och lägg energin på kvalitet, för att minska skaderisken.`
        : `Bra nivå för ${phase.name.toLowerCase()} (${vlo}–${vhi} km). Håll den stabilt och prioritera kvaliteten i passen.`,
  });

  // 4. Långpass
  const recent21 = runs.filter((r) => now - r.d <= 21 * DAY);
  const longest = Math.max(0, ...recent21.map((r) => r.distance_m / 1000));
  const [llo, lhi] = phase.long;
  recs.push({
    status: longest >= llo ? "good" : "warn", cat: "Långpass",
    title: `Längsta pass senaste 3 v: ${nf1.format(longest)} km`,
    text: longest >= llo
      ? `Bra. Fortsätt med ett långpass i veckan på <strong>${llo}–${lhi} km</strong> i lugnt tempo${weeksLeft <= 10 ? ", gärna med sista 5–8 km i måltempo" : ""}.`
      : `Lägg in ett långpass i veckan och bygg upp till <strong>${llo}–${lhi} km</strong> i lugnt tempo (${fmtPace(ctx.zones.easy[1])}–${fmtPace(ctx.zones.easy[0])} /km).`,
  });

  // 5. Kvalitet
  const recent14 = runs.filter((r) => now - r.d <= 14 * DAY);
  const quality = recent14.filter((r) => r.distance_m >= 5000 && (r.moving_s / (r.distance_m / 1000) <= ctx.zones.threshold[0] + 10 ||
    (r.eff["5K"] && r.eff["5K"] / 5 <= ctx.zones.threshold[0])));
  const plan = {
    "Grundfas": `1 tröskelpass i veckan, t.ex. <strong>3×10 min i ${fmtPace(ctx.zones.threshold[1])}–${fmtPace(ctx.zones.threshold[0])} /km</strong>, plus korta backar eller stegringar.`,
    "Uppbyggnad": `2 kvalitetspass i veckan: <strong>tröskel 4×8 min i ${fmtPace(ctx.zones.threshold[1])} /km</strong> och <strong>5×2 km i ${fmtPace(goalPace)} /km</strong> (måltempo).`,
    "Toppfas": `Loppspecifikt: <strong>3×5 km i ${fmtPace(goalPace)} /km</strong> och långpass med sista 8 km i måltempo.`,
    "Nedtrappning": `Halvera volymen men behåll lite fart: <strong>4×1 km i ${fmtPace(goalPace)} /km</strong>.`,
    "Efter loppet": "Lugna pass i 1–2 veckor innan nästa block.",
  }[phase.name];
  recs.push({
    status: quality.length >= 2 ? "good" : quality.length === 1 ? "warn" : "bad", cat: "Kvalitet",
    title: `${quality.length} kvalitetspass senaste 2 veckorna`,
    text: plan,
  });

  // 6. Belastning
  const lastW = [...wellness].reverse().find((w) => w.ctl != null);
  if (lastW) {
    const tsb = lastW.ctl - lastW.atl;
    const past = wellness.find((w) => w.ctl != null && lastW.d - w.d <= 28 * DAY);
    const ramp = past ? (lastW.ctl - past.ctl) / 4 : 0;
    recs.push({
      status: tsb < -25 ? "bad" : tsb > 10 && weeksLeft > 3 ? "warn" : "good", cat: "Belastning",
      title: `Form ${tsb > 0 ? "+" : ""}${nf0.format(tsb)} · kondition ${ramp >= 0 ? "+" : ""}${nf1.format(ramp)}/v`,
      text: tsb < -25 ? "Hög trötthet. Lägg in 2–3 lugna dagar innan nästa hårda pass."
        : tsb > 10 && weeksLeft > 3 ? "Du är utvilad, så det finns utrymme att belasta mer. Konditionen (CTL) växer bara när belastningen ökar."
          : ramp < 1 && weeksLeft > 3 ? "Formen är balanserad. Konditionen står still: öka belastningen försiktigt, ungefär 3–5 CTL-poäng per vecka."
            : "Bra balans mellan träning och återhämtning.",
    });
  }

  // 7. Återhämtning
  const last7 = wellness.filter((w) => now - w.d <= 7 * DAY), base = wellness.filter((w) => now - w.d <= 60 * DAY);
  const rhr7 = avg(last7.map((w) => w.restingHR).filter(Boolean)), rhrB = avg(base.map((w) => w.restingHR).filter(Boolean));
  const hrv7 = avg(last7.map((w) => w.hrv).filter(Boolean)), hrvB = avg(base.map((w) => w.hrv).filter(Boolean));
  const sleep7 = avg(last7.map((w) => w.sleepSecs).filter(Boolean));
  if (rhr7 && hrv7) {
    const stressed = rhr7 > rhrB + 3 || hrv7 < hrvB * 0.9;
    recs.push({
      status: stressed ? "warn" : "good", cat: "Återhämtning",
      title: stressed ? "Kroppen visar tecken på trötthet" : "Återhämtningen ser bra ut",
      text: `Vilopuls <strong>${nf0.format(rhr7)}</strong> (normalt ${nf0.format(rhrB)}), HRV <strong>${nf0.format(hrv7)} ms</strong> (normalt ${nf0.format(hrvB)})` +
        (sleep7 ? `, sömn <strong>${nf1.format(sleep7 / 3600)} h</strong>` : "") + ". " +
        (stressed ? "Byt dagens hårda pass mot ett lugnt." : sleep7 && sleep7 < 7 * 3600 ? "Sikta på minst 7 timmars sömn." : "Kör enligt plan."),
    });
  }

  // 8. Testa formen
  const lastHard = runs.find((r) => r.hmEq && r.hmEq <= (pred ? pred.hmEq * 1.03 : Infinity));
  if (!pred || now - lastHard.d > 35 * DAY) {
    recs.push({
      status: "warn", cat: "Test",
      title: "Dags att testa formen",
      text: "Prognosen bygger på gamla insatser. Spring ett <strong>5 km-test eller ett 10 km-lopp</strong> för att uppdatera den.",
    });
  } else {
    recs.push({
      status: "info", cat: "Tempozoner",
      title: "Dina tempon just nu",
      text: `Lugnt <strong>${fmtPace(ctx.zones.easy[1])}–${fmtPace(ctx.zones.easy[0])}</strong> · tröskel <strong>${fmtPace(ctx.zones.threshold[1])}–${fmtPace(ctx.zones.threshold[0])}</strong> · intervall <strong>${fmtPace(ctx.zones.interval)}</strong> · mål <strong>${fmtPace(goalPace)}</strong> /km`,
    });
  }

  const icon = { good: "✓", warn: "!", bad: "×", info: "i" };
  const word = { good: "På rätt spår", warn: "Justera", bad: "Prioritera", info: "Info" };
  $("rec-sub").textContent = `${phase.name} · ${Math.max(0, Math.floor(weeksLeft))} veckor till start · uppdateras automatiskt med varje pass`;
  $("recs").innerHTML = recs.map((r) => `<article class="rec ${r.status}">
      <div class="rec-head"><span class="rec-icon" aria-hidden="true">${icon[r.status]}</span>${esc(r.cat)}<span class="rec-status">${word[r.status]}</span></div>
      <h3>${esc(r.title)}</h3><p>${r.text}</p></article>`).join("");
}

function renderVolume(ctx) {
  const weeks = weeklyKm(ctx.runs, 26, ctx.now);
  barChart($("vol-chart"), {
    bars: weeks.map((w) => ({ label: `v${w.week}`, values: [w.km], tip: `<div>Vecka ${w.week}</div><b>${nf1.format(w.km)} km</b> · ${w.runs.length} pass` })),
    colors: [COLORS.cyan], band: ctx.phase.vol, labelEvery: 3,
  });
}

function renderIntensity(ctx) {
  const { runs, now } = ctx;
  const maxes = runs.filter((r) => r.max_hr && now - r.d < 365 * DAY).map((r) => r.max_hr).sort((a, b) => a - b);
  const hrMax = maxes.length ? maxes[Math.floor(maxes.length * 0.98) - 1] || maxes[maxes.length - 1] : 195;
  const zone = (r) => (!r.avg_hr ? null : r.avg_hr < hrMax * 0.78 ? 0 : r.avg_hr < hrMax * 0.87 ? 1 : 2);
  const names = [`Lugnt (<${Math.round(hrMax * 0.78)})`, `Medel (${Math.round(hrMax * 0.78)}–${Math.round(hrMax * 0.87)})`, `Hårt (>${Math.round(hrMax * 0.87)})`];
  const colors = [COLORS.z1, COLORS.z2, COLORS.z3];
  legend($("int-legend"), names.map((n, i) => [n, colors[i], true]));
  const weeks = weeklyKm(runs, 12, now);
  barChart($("int-chart"), {
    bars: weeks.map((w) => {
      const v = [0, 0, 0];
      for (const r of w.runs) { const z = zone(r); if (z != null) v[z] += r.distance_m / 1000; }
      const pct = (x) => (sum(v) ? Math.round((x / sum(v)) * 100) : 0);
      return { label: `v${w.week}`, values: v, tip: `<div>Vecka ${w.week}</div>` + v.map((x, i) => `<div class="row"><i style="background:${colors[i]}"></i>${names[i].split(" ")[0]}: <b>${nf1.format(x)} km</b> (${pct(x)} %)</div>`).join("") };
    }),
    colors, labelEvery: 2,
  });
}

function renderLoad(ctx) {
  const since = new Date(+ctx.now - 182 * DAY);
  const w = ctx.wellness.filter((x) => x.d >= since && x.ctl != null);
  const s = [
    { name: "Kondition (CTL)", color: COLORS.cyan, points: w.map((x) => ({ x: x.d, y: x.ctl })), endLabel: (p) => nf0.format(p.y) },
    { name: "Trötthet (ATL)", color: COLORS.violet, points: w.map((x) => ({ x: x.d, y: x.atl })), endLabel: (p) => nf0.format(p.y), width: 1.5 },
  ];
  legend($("load-legend"), [["Kondition (CTL), 42 dagars snitt", COLORS.cyan], ["Trötthet (ATL), 7 dagars snitt", COLORS.violet]]);
  lineChart($("load-chart"), { series: s, height: 240, yMin: 0 });
}

function renderRecovery(ctx) {
  const since = new Date(+ctx.now - 90 * DAY);
  const w = ctx.wellness.filter((x) => x.d >= since);
  const mini = (id, field, color, fmt, scale = 1) => {
    const pts = w.map((x) => ({ d: x.d, v: x[field] != null ? x[field] * scale : null }));
    const daily = pts.map((p) => ({ x: p.d, y: p.v }));
    const roll = rolling(pts, 7, "v");
    lineChart($(id), {
      series: [
        { name: "Dag", color, points: daily, width: 1, faint: true },
        { name: "7 dagars snitt", color, points: roll, endLabel: (p) => fmt(p.y) },
      ],
      height: 200, yFmt: fmt, tipFmt: fmt, yPad: 0.15,
    });
  };
  mini("rhr-chart", "restingHR", COLORS.cyan, (v) => nf0.format(v));
  mini("hrv-chart", "hrv", COLORS.cyan, (v) => nf0.format(v));
  mini("sleep-chart", "sleepSecs", COLORS.cyan, (v) => nf1.format(v), 1 / 3600);
}

function renderPBs(ctx) {
  const yearAgo = new Date(+ctx.now - 365 * DAY);
  $("pbs").innerHTML = PB_KEYS.map(([k, , label]) => {
    let best = null, recent = null;
    for (const r of ctx.runs) {
      const t = r.eff[k];
      if (!t) continue;
      if (!best || t < best.t) best = { t, r };
      if (r.d >= yearAgo && (!recent || t < recent.t)) recent = { t, r };
    }
    if (!best) return "";
    const km = PB_KEYS.find((p) => p[0] === k)[1] / 1000;
    return `<div class="pb"><div class="k">${label}</div><div class="pb-time glow">${fmtDur(best.t)}</div>
      <div class="pb-meta">${fmtPace(best.t / km)} /km · ${fmtDate(best.r.d)}</div>
      ${recent && recent.r !== best.r ? `<div class="pb-recent">Senaste 12 mån: ${fmtDur(recent.t)}</div>` : recent ? `<div class="pb-recent">Satt under senaste året ✓</div>` : ""}</div>`;
  }).join("");
}

function routeSvg(route) {
  if (!route || route.length < 2) return `<svg class="route" viewBox="0 0 56 56" aria-hidden="true"><rect x="0.5" y="0.5" width="55" height="55"/></svg>`;
  const k = Math.cos((route[0][0] * Math.PI) / 180);
  const pts = route.map(([lat, lng]) => [lng * k, -lat]);
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const minX = Math.min(...xs), minY = Math.min(...ys);
  const span = Math.max(Math.max(...xs) - minX, Math.max(...ys) - minY) || 1;
  const pad = 7, size = 56 - 2 * pad;
  const offX = pad + (size - ((Math.max(...xs) - minX) / span) * size) / 2, offY = pad + (size - ((Math.max(...ys) - minY) / span) * size) / 2;
  const d = pts.map((p, i) => `${i ? "L" : "M"}${(offX + ((p[0] - minX) / span) * size).toFixed(1)},${(offY + ((p[1] - minY) / span) * size).toFixed(1)}`).join("");
  return `<svg class="route" viewBox="0 0 56 56" aria-hidden="true"><rect x="0.5" y="0.5" width="55" height="55"/><path d="${d}"/></svg>`;
}

function renderRuns(ctx) {
  $("runs").innerHTML = ctx.runs.slice(0, 4).map((r) => `<article class="run">${routeSvg(r.route)}
    <div><h3>${esc(r.name || "Löppass")}</h3><div class="run-meta">${fmtDate(r.d, { weekday: "short", day: "numeric", month: "short" })}${r.avg_hr ? ` · ${r.avg_hr} bpm` : ""}</div></div>
    <div class="run-nums">${nf1.format(r.distance_m / 1000)} km<span>${fmtPace(r.moving_s / (r.distance_m / 1000))} /km · ${fmtDur(r.moving_s)}</span></div></article>`).join("");
}

function renderYears(ctx) {
  const years = {};
  for (const r of ctx.runs) years[r.d.getFullYear()] = (years[r.d.getFullYear()] || 0) + r.distance_m / 1000;
  const keys = Object.keys(years).sort();
  barChart($("year-chart"), {
    bars: keys.map((y) => ({ label: y, values: [years[y]], tip: `<div>${y}</div><b>${nf0.format(years[y])} km</b> · ${ctx.runs.filter((r) => r.d.getFullYear() === +y).length} pass` })),
    colors: [COLORS.cyan], height: 200, valueLabels: "all",
  });
}

// ---------------------------------------------------------------- start
async function main() {
  const data = await (await fetch("data/activities.json", { cache: "no-cache" })).json();
  const { runs, wellness } = prepare(data);
  const now = new Date();
  const weeksLeft = (RACE.date - now) / (7 * DAY);
  const pred = predictionAt(runs, now);
  // Tempozoner från bästa aktuella insats (eller VO2max om ingen finns)
  const lastVo2 = [...wellness].reverse().find((w) => w.vo2max);
  const vdot = pred ? vdotFrom(RACE.dist, pred.hmEq) : lastVo2 ? lastVo2.vo2max : 50;
  const zones = {
    easy: [paceAtFraction(vdot, 0.62), paceAtFraction(vdot, 0.72)],
    threshold: [paceAtFraction(vdot, 0.86), paceAtFraction(vdot, 0.89)],
    interval: paceAtFraction(vdot, 0.975),
  };
  const ctx = { runs, wellness, now, weeksLeft, phase: phaseFor(weeksLeft), pred, zones };

  $("sync").textContent = `SYNK ${new Date(data.updated_at).toLocaleString("sv-SE", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).toUpperCase()}`;
  window.__render = () => {
    for (const fn of sections) {
      try { fn(ctx); } catch (err) { console.error(fn.name, err); }
    }
  };
  let t; window.addEventListener("resize", () => { clearTimeout(t); t = setTimeout(window.__render, 200); });
  const sections = [renderHero, renderPrediction, renderRecs, renderVolume, renderIntensity, renderLoad, renderRecovery, renderPBs, renderRuns, renderYears];
  for (const fn of sections) {
    try { fn(ctx); } catch (err) { console.error(fn.name, err); }
  }
}

main().catch((err) => {
  console.error(err);
  $("sync").textContent = "KUNDE INTE LÄSA DATA";
});
