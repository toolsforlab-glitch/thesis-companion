/* Thesis companion: everything the former Shiny server did, now in the browser.
   Data come from data/*.json (written by build_static.R); questions go to the
   Cloudflare Worker named in data/meta.json. */
"use strict";

const PAL_DESIGN = {
  "Non-randomised": "#3B6FB6", "Qualitative": "#E07B39", "Mixed methods": "#5BA68A",
  "Multimethod": "#8C6BB1", "Quantitative descriptive": "#D4A72C",
  "Randomised controlled": "#C2504B", "Outside MMAT": "#7F7F7F", "Review": "#B9B9B9"
};
const ACCENT = "#3B6FB6", INK = "#222222";
const STATUS_ORDER = ["Proposed only", "Evaluated without routine deployment",
  "Deployed in routine organisational use", "Not reported", "Withheld until re-test"];
const WITHHELD = "Withheld until re-test";

let D = {};             // studies, countries, lists, meta

/* ------------------------------------------------- anonymous usage log
   Each page load gets a random visit id (kept in memory only: no cookie, no
   storage). Events go to the Worker, which stores them with the country. */
const SID = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2)).replace(/-/g, "").slice(0, 16);
let quietFilters = false;   // true while the code itself sets a filter
function track(type, detail = "") {
  try {
    if (!D.meta || !D.meta.worker_url) return;
    navigator.sendBeacon(D.meta.worker_url.replace(/\/$/, "") + "/event",
      JSON.stringify({ sid: SID, type, detail: String(detail).slice(0, 300) }));
  } catch (e) { /* never break the page for analytics */ }
  if (type !== "page_view") gaEvent(type, { detail: String(detail).slice(0, 100) });
}

/* ------------------------------------------- Google Analytics (opt-in)
   Loaded only after the visitor accepts analytics cookies in the banner; the
   choice is kept in localStorage. Nothing is sent to Google before that. */
const GA_ID = "G-DZ5EXKNRVW";
const CONSENT_KEY = "tc-analytics-consent";
let gaOn = false;
function getConsent() { try { return localStorage.getItem(CONSENT_KEY); } catch (e) { return null; } }
function setConsent(v) { try { localStorage.setItem(CONSENT_KEY, v); } catch (e) { } }
function startGA() {
  if (gaOn) return; gaOn = true;
  window.dataLayer = window.dataLayer || [];
  window.gtag = function () { window.dataLayer.push(arguments); };
  gtag("js", new Date());
  gtag("config", GA_ID, { allow_google_signals: false, allow_ad_personalization_signals: false });
  const s = document.createElement("script");
  s.async = true; s.src = "https://www.googletagmanager.com/gtag/js?id=" + GA_ID;
  document.head.appendChild(s);
}
function gaEvent(name, params) { try { if (gaOn && window.gtag) gtag("event", name, params); } catch (e) { } }
function removeGACookies() {
  const host = location.hostname;
  document.cookie.split(";").map(c => c.split("=")[0].trim()).filter(n => /^_ga/.test(n)).forEach(n => {
    [";path=/", `;path=/;domain=${host}`, `;path=/;domain=.${host}`].forEach(d => { document.cookie = `${n}=;expires=Thu, 01 Jan 1970 00:00:00 GMT${d}`; });
  });
}
function showConsent() {
  if (document.getElementById("consent")) return;
  const el = document.createElement("div");
  el.id = "consent"; el.setAttribute("role", "dialog"); el.setAttribute("aria-label", "Cookie choice");
  el.innerHTML = `<p>May this site use <b>Google Analytics cookies</b> to count visits and see which parts are used? They are set only if you accept. Questions typed in the chat are never sent to Google. An anonymous usage log without cookies runs either way (see About).</p>
    <div class="d-flex flex-wrap gap-2"><button class="btn btn-primary btn-sm" id="consent-yes">Accept analytics cookies</button>
    <button class="btn btn-outline-secondary btn-sm" id="consent-no">Decline</button></div>`;
  document.body.appendChild(el);
  document.getElementById("consent-yes").onclick = () => { setConsent("granted"); el.remove(); track("consent", "granted"); startGA(); };
  document.getElementById("consent-no").onclick = () => {
    const was = gaOn; setConsent("denied"); el.remove(); track("consent", "denied");
    if (was) { window["ga-disable-" + GA_ID] = true; removeGACookies(); location.reload(); }
  };
}
function initConsent() {
  const c = getConsent();
  if (c === "granted") startGA(); else if (c !== "denied") showConsent();
  const link = document.getElementById("cookie-settings");
  if (link) link.addEventListener("click", e => { e.preventDefault(); showConsent(); });
}
let S = { filters: {}, yearFrom: null, yearTo: null, clicked: {} };

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const doiLink = d => d ? `<a href="https://doi.org/${encodeURI(d)}" target="_blank" rel="noopener">${esc(d)}</a>` : "";
const uniq = a => [...new Set(a)];
const plural = (n, one, many) => n === 1 ? one : many;
const pct = (n, N) => N === 0 ? "0%" : Math.round(100 * n / N) + "%";

async function loadJSON(f) { const r = await fetch(`data/${f}`); if (!r.ok) throw new Error(f); return r.json(); }

/* ------------------------------------------------------------------ data */
function filterStudies(filters, yFrom, yTo, base = D.studies) {
  let s = base;
  for (const [v, vals] of Object.entries(filters)) {
    if (!vals || !vals.length) continue;
    if (v === "author_country") {
      const ids = new Set(D.countries.filter(c => vals.includes(c.author_country)).map(c => c.study_id));
      s = s.filter(r => ids.has(r.study_id));
    } else if (v === "year") {
      s = s.filter(r => vals.map(Number).includes(Number(r.year)));
    } else {
      s = s.filter(r => vals.includes(String(r[v])));
    }
  }
  if (yFrom != null) s = s.filter(r => r.year >= yFrom);
  if (yTo != null) s = s.filter(r => r.year <= yTo);
  return s;
}
function valuesOf(s, v) {
  if (v === "author_country") {
    const ids = new Set(s.map(r => r.study_id));
    return D.countries.filter(c => ids.has(c.study_id)).map(c => ({ study_id: c.study_id, value: c.author_country }));
  }
  return s.map(r => ({ study_id: r.study_id, value: String(r[v]) }));
}
function distribution(s, v) {
  const m = new Map();
  for (const { study_id, value } of valuesOf(s, v)) {
    if (!m.has(value)) m.set(value, new Set());
    m.get(value).add(study_id);
  }
  return [...m].map(([value, ids]) => ({ value, studies: ids.size, percent: Math.round(1000 * ids.size / s.length) / 10 }))
    .sort((a, b) => b.studies - a.studies || a.value.localeCompare(b.value));
}
const allowed = v => v === "author_country" ? uniq(D.countries.map(c => c.author_country)).sort()
  : uniq(D.studies.map(r => String(r[v]))).sort();

/* ------------------------------------------------------- description */
function lowerFirst(x) {
  if (/^(AI|SME|LLM|Q[1-4]|SJR)/.test(x) || /^[A-Z][a-z]+ [A-Z]/.test(x)) return x;
  return x.charAt(0).toLowerCase() + x.slice(1);
}
function topPhrase(s, v, label, exclude = []) {
  const d = distribution(s, v).filter(r => !exclude.includes(r.value));
  if (!d.length) return null;
  return `the most frequent ${label} is ${lowerFirst(d[0].value)} (${d[0].studies} of ${s.length} studies, ${pct(d[0].studies, s.length)})`;
}
function describe(s) {
  const N = s.length;
  if (!N) return "No study matches the current selection.";
  const prim = s.filter(r => r.set === "Primary").length, rev = N - prim;
  const yrs = s.map(r => r.year), n26 = s.filter(r => r.year === 2026).length, q1 = s.filter(r => r.quartile === "Q1").length;
  const parts = [
    `The selection holds ${N} ${plural(N, "study", "studies")} (${prim} primary ${plural(prim, "study", "studies")} and ${rev} ${plural(rev, "review", "reviews")}), published between ${Math.min(...yrs)} and ${Math.max(...yrs)}; ${n26} (${pct(n26, N)}) appeared in 2026.`,
    `${q1} (${pct(q1, N)}) were published in Q1 journals of the SJR 2025 ranking.`];
  const p = s.filter(r => r.set === "Primary");
  if (p.length) {
    const ex = [WITHHELD, "Not reported", "NR"];
    const bits = [topPhrase(p, "design", "design"), topPhrase(p, "how_ai", "way AI enters the study", ex),
      topPhrase(p, "system_status", "highest system status", ex)].filter(Boolean);
    if (bits.length) parts.push(`Among the primary studies, ${bits.join("; ")}.`);
    const nr = p.filter(r => r.system_status === "Not reported").length;
    if (nr) parts.push(`${nr} primary ${plural(nr, "study does", "studies do")} not report how far the AI system was taken.`);
    const w = p.filter(r => r.how_ai === WITHHELD).length;
    if (w) parts.push(`Context details of ${w} ${plural(w, "study", "studies")} are withheld until the appraisal and extraction re-test is complete.`);
  }
  const cn = distribution(s, "author_country");
  if (cn.length) parts.push(`Authors are affiliated in ${cn.length} countries or territories; ${cn[0].value} accounts for ${cn[0].studies} ${plural(cn[0].studies, "study", "studies")} (${pct(cn[0].studies, N)}).`);
  return parts.join(" ");
}

/* ------------------------------------------------------------ tables */
// A DataTable with a row of drop-down filters (one per categorical column) above it.
function makeTable(el, rows, cols, opts = {}) {
  const $t = $(el);
  if ($.fn.dataTable.isDataTable(el)) { $t.DataTable().destroy(); }
  $t.empty();
  const fid = $t.attr("id") + "-filters";
  let $f = $("#" + fid);
  if (!$f.length) { $f = $(`<div id="${fid}" class="row g-2 mb-2 colfilters"></div>`); $t.before($f); }
  $f.empty();
  const dt = $t.DataTable({
    data: rows,
    columns: cols.map(c => ({
      data: c.data, title: c.title, visible: c.visible !== false, className: c.nowrap ? "dt-nowrap" : "",
      render: c.data === "doi" ? (d, type) => type === "display" ? doiLink(d) : (d ?? "") : DataTable.render.text(),
      defaultContent: ""
    })),
    pageLength: 10, lengthMenu: [10, 25, 50, 100], scrollX: true, autoWidth: false,
    layout: { topStart: { buttons: opts.buttons || ["copy", "csv", "excel"] }, topEnd: "search" },
    select: opts.select || false,
    order: []
  });
  dt.on("buttons-action", (e, button) => track("export", `${$t.attr("id")}: ${button.text()}`));
  cols.forEach((c, i) => {
    if (!c.factor) return;
    const vals = uniq(rows.map(r => r[c.data] ?? "")).sort();
    const $col = $(`<div class="col-sm-6 col-lg-3"><label class="form-label small mb-0">${esc(c.title)}</label>
      <select class="form-select form-select-sm" data-col="${esc(c.data)}"><option value="">All</option>
      ${vals.map(v => `<option value="${esc(v)}">${esc(v || "(blank)")}</option>`).join("")}</select></div>`);
    $f.append($col);
    $col.find("select").on("change", function () {
      const v = this.value;
      if (!quietFilters) track("column_filter", `${$t.attr("id")}: ${c.title} = ${v || "All"}`);
      dt.column(i).search(v ? "^" + $.fn.dataTable.util.escapeRegex(v) + "$" : "", true, false).draw();
    });
  });
  return dt;
}
function setColumnFilter(dt, colData, value) {
  quietFilters = true;
  $("#" + $(dt.table().node()).attr("id") + "-filters").find(`select[data-col="${colData}"]`).val(value).trigger("change");
  quietFilters = false;
}

/* ------------------------------------------------- PRISMA record lists */
const C = (data, title, extra = {}) => ({ data, title, ...extra });
const LISTS = {
  id: { label: "Identified (846)", rows: () => D.lists.id,
    cols: [C("source_id", "Source record", { nowrap: true }), C("database", "Database", { factor: true }), C("title", "Title"), C("year", "Year"),
      C("doi", "DOI"), C("outcome", "Outcome before screening", { factor: true }), C("record", "Prepared record")] },
  pre: { label: "Removed before screening (251)", rows: () => D.lists.id.filter(r => r.outcome !== "Retained for screening"),
    cols: [C("source_id", "Source record", { nowrap: true }), C("database", "Database", { factor: true }), C("title", "Title"), C("year", "Year"),
      C("doi", "DOI"), C("outcome", "Reason for removal", { factor: true }), C("record", "Prepared record")] },
  scr: { label: "Screened (595)", rows: () => D.lists.scr,
    cols: [C("record", "Record", { nowrap: true }), C("title", "Title"), C("source", "Journal", { factor: true }), C("year", "Year"),
      C("doi", "DOI"), C("outcome", "Title and abstract outcome", { factor: true })] },
  ta: { label: "Excluded at title and abstract (418)", rows: () => D.lists.ta,
    cols: [C("record", "Record", { nowrap: true }), C("title", "Title"), C("source", "Journal", { factor: true }), C("year", "Year"),
      C("doi", "DOI"), C("reason", "Reason (first criterion failed)", { factor: true })] },
  fta: { label: "Assessed in full text (177)", rows: () => D.lists.fta,
    cols: [C("record", "Report", { nowrap: true }), C("title", "Title"), C("doi", "DOI"), C("pilot", "Pilot", { factor: true }),
      C("outcome", "Full-text outcome", { factor: true })] },
  ft: { label: "Excluded at full text (85)", rows: () => D.lists.ft,
    cols: [C("record", "Report", { nowrap: true }), C("title", "Title"), C("doi", "DOI"), C("pilot", "Pilot", { factor: true }),
      C("reason", "Reason for exclusion", { factor: true })] },
  rep: { label: "Included reports (92)",
    rows: () => D.lists.fta.filter(r => /^Included/.test(r.outcome)).map(r => ({ ...r,
      study: ["R0191", "R0355"].includes(r.record) ? "S-R0191 (one study, two reports)" : r.record })),
    cols: [C("record", "Report", { nowrap: true }), C("study", "Study"), C("title", "Title"), C("doi", "DOI"),
      C("outcome", "Included as", { factor: true })] },
  inc: { label: "Included studies (91)", rows: () => [...D.studies].sort((a, b) => a.study_id.localeCompare(b.study_id)),
    cols: [C("study_id", "Study", { nowrap: true }), C("first_author", "First author"), C("year", "Year"), C("title", "Title"),
      C("journal", "Journal", { factor: true }), C("set", "Set", { factor: true }), C("design", "Design", { factor: true }), C("doi", "DOI")] }
};
const BOX_LIST = { ident: "id", removed: "pre", screened: "scr", excl_ta: "ta", sought: "fta", assessed: "fta", excl_ft: "ft", included: "inc" };
let prismaDT = null;

function filterTarget(rows, what) {
  if (what === "Pilot") return { col: "pilot", value: "Yes" };
  for (const col of ["reason", "outcome", "database", "set"]) {
    if (!rows.length || !(col in rows[0])) continue;
    const hit = uniq(rows.map(r => r[col])).find(v => v && (v === what || v.startsWith(what + " ")));
    if (hit) return { col, value: hit };
  }
  return null;
}
function showList(which, what = "all") {
  const L = LISTS[which], rows = L.rows();
  document.querySelector(`#prisma-lists input[value="${which}"]`).checked = true;
  prismaDT = makeTable("#prisma-table", rows, L.cols);
  const cap = document.getElementById("prisma-caption");
  cap.textContent = "";
  if (what !== "all") {
    const t = filterTarget(rows, what);
    if (t) {
      setColumnFilter(prismaDT, t.col, t.value);
      const n = rows.filter(r => r[t.col] === t.value).length;
      cap.textContent = `Filtered to: ${t.col === "pilot" ? "Pilot reports" : t.value} (${n}). Choose "All" in the filter box above the column to see the full list.`;
    }
  }
}
// A click on the PRISMA diagram: each line and box carries its target in data-id,
// e.g. "ta:IC02", "rep:all" or a box id such as "excl_ta".
document.addEventListener("click", e => {
  const t = e.target.closest && e.target.closest("#fig-prisma [data-id]");
  if (t) window.prismaClick(t.getAttribute("data-id"));
});
window.prismaClick = function (key) {
  track("prisma_click", key);
  let which, what = "all";
  if (key.includes(":")) { which = key.split(":")[0]; what = key.slice(which.length + 1); }
  else which = BOX_LIST[key];
  if (!which) { alertBox("No reports were missing: all 177 were retrieved."); return; }
  showList(which, what);
  document.getElementById("records-card").scrollIntoView({ behavior: "smooth", block: "start" });
};
function alertBox(msg) {
  const cap = document.getElementById("prisma-caption");
  cap.textContent = msg; setTimeout(() => { if (cap.textContent === msg) cap.textContent = ""; }, 4000);
}
function initPrisma() {
  const box = document.getElementById("prisma-lists");
  box.innerHTML = Object.entries(LISTS).map(([k, L]) => `<div class="form-check form-check-inline">
    <input class="form-check-input" type="radio" name="plist" id="pl-${k}" value="${k}">
    <label class="form-check-label small" for="pl-${k}">${esc(L.label)}</label></div>`).join("");
  box.addEventListener("change", e => { track("list_view", e.target.value); showList(e.target.value); });
  showList("ta");
}

/* ------------------------------------------------------------ Explore */
const FILTERS = [["set", "Primary studies or reviews"], ["design", "Study design (MMAT category)"], ["year", "Publication year"],
  ["quartile", "Journal quartile (SJR 2025)"], ["how_ai", "How AI enters the study"], ["system_status", "Highest system status"],
  ["genai", "Generative AI or LLM"], ["author_country", "Country of an author"]];
const tom = {};
function initFilters() {
  const box = document.getElementById("filter-controls");
  const years = uniq(D.studies.map(r => r.year)).sort();
  S.yearFrom = years[0]; S.yearTo = years[years.length - 1];
  box.innerHTML = FILTERS.map(([v, label]) => v === "year"
    ? `<div class="filter-label">${label}</div><div class="year-range">
        <select id="y-from" class="form-select form-select-sm">${years.map(y => `<option${y === S.yearFrom ? " selected" : ""}>${y}</option>`).join("")}</select>
        <span>to</span>
        <select id="y-to" class="form-select form-select-sm">${years.map(y => `<option${y === S.yearTo ? " selected" : ""}>${y}</option>`).join("")}</select></div>`
    : `<div class="filter-label">${label}</div><select id="f-${v}" multiple placeholder="All">${allowed(v).map(x => `<option>${esc(x)}</option>`).join("")}</select>`).join("");
  FILTERS.forEach(([v]) => {
    if (v === "year") return;
    tom[v] = new TomSelect(`#f-${v}`, { plugins: ["remove_button"], onChange: vals => {
      S.filters[v] = vals; S.clicked = {}; if (!quietFilters) track("explore_filter", `${v} = ${vals.join(" | ") || "All"}`); refresh(); } });
  });
  document.getElementById("y-from").addEventListener("change", e => { S.yearFrom = +e.target.value; S.clicked = {}; track("year_range", `${S.yearFrom}-${S.yearTo}`); refresh(); });
  document.getElementById("y-to").addEventListener("change", e => { S.yearTo = +e.target.value; S.clicked = {}; track("year_range", `${S.yearFrom}-${S.yearTo}`); refresh(); });
  document.getElementById("reset").addEventListener("click", () => {
    track("filters_reset");
    quietFilters = true; Object.values(tom).forEach(t => t.clear(true)); quietFilters = false; S.filters = {}; S.clicked = {};
    S.yearFrom = years[0]; S.yearTo = years[years.length - 1];
    document.getElementById("y-from").value = S.yearFrom; document.getElementById("y-to").value = S.yearTo;
    refresh();
  });
}
const selected = () => filterStudies(S.filters, S.yearFrom, S.yearTo);

function wrapLabel(x, w) {
  const out = []; let line = "";
  for (const word of String(x).split(" ")) {
    if ((line + " " + word).trim().length > w && line) { out.push(line); line = word; } else line = (line + " " + word).trim();
  }
  if (line) out.push(line);
  return out;
}
const VEGA_OPTS = { actions: false, renderer: "svg", config: {
  font: "Source Sans 3", axis: { labelColor: INK, titleColor: INK, domainColor: INK, tickColor: INK, labelFontSize: 11, titleFontSize: 12, grid: false },
  legend: { labelFontSize: 11, title: null }, view: { stroke: null } } };

function chartClick(view, keys, name) {
  view.addEventListener("click", (ev, item) => {
    if (!item || !item.datum || keys.some(k => item.datum[k] == null)) return;
    const c = {}; keys.forEach(k => { c[k] = String(item.datum[k]); });
    const same = JSON.stringify(c) === JSON.stringify(S.clicked);
    S.clicked = same ? {} : c;
    track("chart_click", `${name}: ${same ? "cleared" : Object.entries(c).map(([k, v]) => `${k} = ${v}`).join("; ")}`);
    renderTable();
  });
}
function count(rows, keys) {
  const m = new Map();
  rows.forEach(r => { const k = keys.map(x => r[x]).join("\u0001"); m.set(k, (m.get(k) || 0) + 1); });
  return [...m].map(([k, n]) => { const v = k.split("\u0001"); const o = { n }; keys.forEach((x, i) => { o[x] = isNaN(v[i]) || x !== "year" ? v[i] : +v[i]; }); return o; });
}

function chartAI(s) {
  const p = s.filter(r => r.set === "Primary");
  const d = count(p, ["how_ai", "system_status"]);
  const tot = {}; d.forEach(r => { tot[r.how_ai] = (tot[r.how_ai] || 0) + r.n; });
  const yOrder = Object.keys(tot).filter(k => k !== WITHHELD).sort((a, b) => tot[b] - tot[a]).concat(tot[WITHHELD] ? [WITHHELD] : []);
  const xOrder = STATUS_ORDER.filter(x => d.some(r => r.system_status === x));
  const maxN = Math.max(1, ...d.map(r => r.n));
  const wx = {}, wy = {}; xOrder.forEach(x => { wx[x] = wrapLabel(x, 13); }); yOrder.forEach(y => { wy[y] = wrapLabel(y, 24); });
  d.forEach(r => { r.tip = `${r.how_ai}\n${r.system_status}\n${r.n} ${plural(r.n, "study", "studies")}`; });
  const spec = {
    $schema: "https://vega.github.io/schema/vega-lite/v5.json", width: "container", height: Math.max(170, 48 * yOrder.length),
    params: [{ name: "wx", value: wx }, { name: "wy", value: wy }],
    data: { values: d },
    encoding: {
      x: { field: "system_status", type: "nominal", sort: xOrder, title: "Highest system status reached",
        axis: { labelAngle: 0, labelExpr: "wx[datum.label]", labelFontSize: 10, ticks: false, domain: false } },
      y: { field: "how_ai", type: "nominal", sort: yOrder, title: "How AI enters the study",
        axis: { labelExpr: "wy[datum.label]", ticks: false, domain: false } }
    },
    layer: [
      { mark: { type: "rect", stroke: "white", strokeWidth: 2, cursor: "pointer" },
        encoding: { color: { field: "n", type: "quantitative", scale: { range: ["#E8EEF7", "#1F3F73"] }, legend: null },
          tooltip: { field: "tip" } } },
      { mark: { type: "text", fontWeight: "bold", fontSize: 12 },
        encoding: { text: { field: "n" }, color: { condition: { test: `datum.n > ${maxN * 0.55}`, value: "white" }, value: INK } } }
    ]
  };
  vegaEmbed("#ch-ai", spec, VEGA_OPTS).then(r => chartClick(r.view, ["how_ai", "system_status"], "ai_status"));
}
function chartTrend(s) {
  const years = uniq(D.studies.map(r => r.year)).sort();
  const d = count(s, ["year", "design"]);
  d.forEach(r => { r.tip = `${r.design}, ${r.year}: ${r.n} ${plural(r.n, "study", "studies")}`; });
  const designs = Object.keys(PAL_DESIGN).filter(k => d.some(r => r.design === k));
  const spec = {
    $schema: "https://vega.github.io/schema/vega-lite/v5.json", width: "container", height: 240, data: { values: d },
    encoding: { x: { field: "year", type: "ordinal", scale: { domain: years }, title: "Publication year", axis: { labelAngle: 0 } } },
    layer: [
      { mark: { type: "bar", cursor: "pointer", width: { band: 0.75 } },
        encoding: { y: { field: "n", type: "quantitative", stack: "zero", title: "Studies", axis: { tickMinStep: 1, format: "d" } },
          color: { field: "design", type: "nominal", scale: { domain: designs, range: designs.map(k => PAL_DESIGN[k]) },
            legend: { orient: "top-left", direction: "vertical", fillColor: "rgba(255,255,255,.85)" } },
          order: { field: "design" }, tooltip: { field: "tip" } } },
      { transform: [{ aggregate: [{ op: "sum", field: "n", as: "total" }], groupby: ["year"] }],
        mark: { type: "text", dy: -7, fontSize: 11, color: INK }, encoding: { y: { field: "total", type: "quantitative" }, text: { field: "total" } } }
    ]
  };
  vegaEmbed("#ch-trend", spec, VEGA_OPTS).then(r => chartClick(r.view, ["year", "design"], "trend"));
}
function chartCountries(s) {
  const d = distribution(s, "author_country").slice(0, 15).map(r => ({ author_country: r.value, n: r.studies,
    tip: `${r.value}: ${r.studies} ${plural(r.studies, "study", "studies")} (${r.percent}% of the selection)` }));
  const order = d.map(r => r.author_country);
  const spec = {
    $schema: "https://vega.github.io/schema/vega-lite/v5.json", width: "container", height: Math.max(120, 19 * d.length), data: { values: d },
    encoding: { y: { field: "author_country", type: "nominal", sort: order, title: null, axis: { ticks: false, domain: false } } },
    layer: [
      { mark: { type: "bar", size: 2, color: "#b3b3b3" }, encoding: { x: { field: "n", type: "quantitative" } } },
      { mark: { type: "point", filled: true, size: 70, color: ACCENT, cursor: "pointer" },
        encoding: { x: { field: "n", type: "quantitative", title: "Studies with at least one author affiliated there", axis: { tickMinStep: 1, format: "d" } }, tooltip: { field: "tip" } } },
      { mark: { type: "text", align: "left", dx: 7, fontSize: 11, color: INK }, encoding: { x: { field: "n", type: "quantitative" }, text: { field: "n" } } }
    ]
  };
  vegaEmbed("#ch-countries", spec, VEGA_OPTS).then(r => chartClick(r.view, ["author_country"], "countries"));
}
function chartQuartile(s) {
  const d = count(s, ["quartile", "set"]);
  d.forEach(r => { r.tip = `${r.set}, ${r.quartile}: ${r.n} ${plural(r.n, "study", "studies")}`; });
  const spec = {
    $schema: "https://vega.github.io/schema/vega-lite/v5.json", width: "container", height: 240, data: { values: d },
    encoding: { x: { field: "quartile", type: "nominal", title: "SJR 2025 best quartile", axis: { labelAngle: 0 },
      sort: ["Q1", "Q2", "Q3", "Q4", "Not in SJR 2025"] } },
    layer: [
      { mark: { type: "bar", cursor: "pointer", width: { band: 0.7 } },
        encoding: { y: { field: "n", type: "quantitative", stack: "zero", title: "Studies", axis: { tickMinStep: 1, format: "d" } },
          color: { field: "set", type: "nominal", scale: { domain: ["Primary", "Review"], range: [ACCENT, "#B9B9B9"] }, legend: { orient: "top-right" } },
          tooltip: { field: "tip" } } },
      { transform: [{ aggregate: [{ op: "sum", field: "n", as: "total" }], groupby: ["quartile"] }],
        mark: { type: "text", dy: -7, fontSize: 11, color: INK }, encoding: { y: { field: "total", type: "quantitative" }, text: { field: "total" } } }
    ]
  };
  vegaEmbed("#ch-quartile", spec, VEGA_OPTS).then(r => chartClick(r.view, ["quartile", "set"], "quartile"));
}

const TABLE_COLS = [C("study_id", "Study", { nowrap: true }), C("first_author", "First author"), C("year", "Year", { nowrap: true }),
  C("title", "Title"), C("journal", "Journal", { factor: true }), C("quartile", "Quartile", { factor: true, nowrap: true }),
  C("design", "Design", { factor: true }), C("set", "Set", { factor: true, visible: false }), C("how_ai", "How AI enters", { factor: true }),
  C("system_status", "System status", { factor: true }), C("genai", "Generative AI", { factor: true, visible: false }),
  C("activity", "Manufacturing activity", { factor: true, visible: false }), C("org_size", "Organisation size", { factor: true, visible: false }),
  C("study_country", "Study country", { factor: true, visible: false }), C("doi", "DOI")];
let studiesDT = null, tableRows = [];

function renderTable() {
  let s = selected();
  const c = { ...S.clicked };
  if (Object.keys(c).length) s = filterStudies(Object.fromEntries(Object.entries(c).map(([k, v]) => [k, [v]])), null, null, s);
  tableRows = s;
  const lab = Object.keys(c).length ? " · clicked: " + Object.values(c).join(" × ") : "";
  document.getElementById("table-title").textContent = `Studies (${s.length})${lab}`;
  studiesDT = makeTable("#studies-table", s, TABLE_COLS, {
    select: { style: "multi" },
    buttons: [{ extend: "colvis", text: "Columns" },
      { extend: "copy", text: "Copy", exportOptions: { columns: ":visible" } },
      { extend: "csv", text: "CSV", filename: "thesis-corpus-selection", exportOptions: { columns: ":visible" } },
      { extend: "excel", text: "Excel", filename: "thesis-corpus-selection", exportOptions: { columns: ":visible" } }]
  });
  studiesDT.on("select deselect", (e, dt, type, idx) => {
    showDetails();
    if (e.type === "select") track("table_select", studiesDT.rows(idx).data().toArray().map(r => r.study_id).join(", "));
  });
  showDetails();
}
function showDetails() {
  const box = document.getElementById("selected-details");
  const rows = studiesDT ? studiesDT.rows({ selected: true }).data().toArray() : [];
  if (!rows.length) { box.innerHTML = `<p class="small text-muted mb-0">Click one or more rows to see their details here. Column filters, search and buttons above work on top of the sidebar filters and figure clicks.</p>`; return; }
  box.innerHTML = rows.map(r => `<div class="mb-3">
    <b>${esc(r.study_id)} · ${esc(r.first_author)} (${esc(r.year)})</b><br><i>${esc(r.title)}</i><br>
    <span class="small">${esc(r.journal)} · ${esc(r.quartile)} · ${esc(r.set)}</span><br>
    <span class="small">Design: <b>${esc(r.design)}</b> (authors: ${esc(r.design_described || "NR")})</span>
    ${r.set === "Primary" ? `<br><span class="small">AI: ${esc(r.how_ai)} · status: ${esc(r.system_status)} · generative AI: ${esc(r.genai)} · country: ${esc(r.study_country)} · activity: ${esc(r.activity)} · size: ${esc(r.org_size)}</span>` : ""}
    ${String(r.report_ids || "").includes(";") ? `<br><span class="small text-muted">Reports: ${esc(r.report_ids)}</span>` : ""}
    ${r.doi ? `<br><a class="small" href="https://doi.org/${encodeURI(r.doi)}" target="_blank" rel="noopener">https://doi.org/${esc(r.doi)}</a>` : ""}</div>`).join("");
}

function refresh() {
  const s = selected();
  document.getElementById("description").textContent = describe(s);
  chartAI(s); chartTrend(s); chartCountries(s); chartQuartile(s);
  renderTable();
}

/* --------------------------------------------------------- Ask the corpus */
const chat = { history: [], asked: 0, tokensIn: 0, tokensOut: 0, busy: false };
function addMsg(role, html, cls = "") {
  const div = document.createElement("div");
  div.className = `msg ${role} ${cls}`;
  div.innerHTML = html;
  const log = document.getElementById("chat-log");
  log.appendChild(div); log.scrollTop = log.scrollHeight;
  return div;
}
const md = t => DOMPurify.sanitize(marked.parse(t || ""));
function updateQuota() {
  const m = D.meta, left = m.max_questions - chat.asked;
  const usd = (chat.tokensIn * m.price_in + chat.tokensOut * m.price_out) / 1e6;
  document.getElementById("quota").innerHTML = `${left} of ${m.max_questions} questions left in this session · model ${esc(m.model)}` +
    (chat.tokensIn ? `<br><span class="text-muted">Tokens this session: ${chat.tokensIn.toLocaleString("en-GB")} in, ${chat.tokensOut.toLocaleString("en-GB")} out · about $${usd.toFixed(4)}</span>` : "");
}
function addAudit(tools) {
  const ol = document.getElementById("audit");
  if (ol.querySelector(".list-unstyled")) ol.innerHTML = "";
  const t = new Date().toLocaleTimeString("en-GB");
  tools.forEach(x => {
    const li = document.createElement("li");
    li.innerHTML = `<b>${esc(x.name)}</b> (${t}) · ${esc(x.args || "no filters")} → ${esc(x.n)} ${x.name === "search_thesis" ? "passages" : "studies"}`;
    ol.prepend(li);
  });
}
function greet() {
  document.getElementById("chat-log").innerHTML = "";
  addMsg("assistant", md(`Ask me about the ${D.studies.length} studies in the review, or about how the review was done, for example:

- *Which studies built or tested an AI system themselves, and how far did those systems get?*
- *How many primary studies on generative AI were published in Q1 journals?*
- *How were duplicate records identified and removed?*
- *How was generative AI used in screening, and how was it checked?*

I answer only from the corpus data and the text of the thesis (chapter 2 and appendices A to J), and I cite the section I used. The analyses and searches I run are shown on the left.`));
}
async function ask(q) {
  if (chat.busy) return;
  if (chat.asked >= D.meta.max_questions) {
    addMsg("assistant", md(`You have reached the limit of ${D.meta.max_questions} questions for this session. Reload the page to start again.`)); return;
  }
  chat.busy = true; document.getElementById("chat-send").disabled = true;
  addMsg("user", esc(q));
  chat.history.push({ role: "user", content: q });
  const wait = addMsg("assistant", "Running the analyses…", "thinking");
  const t0 = performance.now();
  try {
    const r = await fetch(D.meta.worker_url.replace(/\/$/, "") + "/chat", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages: chat.history.slice(-11), plain: document.getElementById("plain").checked, sid: SID })
    });
    const j = await r.json().catch(() => ({ error: `The question box answered with status ${r.status}.` }));
    wait.remove();
    if (!r.ok || j.error) { gaEvent("chat_error", { detail: String(r.status) }); chat.history.pop(); addMsg("assistant", esc(j.error || "Sorry, something went wrong."), "error"); return; }
    chat.asked++; chat.tokensIn += j.usage?.input_tokens || 0; chat.tokensOut += j.usage?.output_tokens || 0;
    chat.history.push({ role: "assistant", content: j.reply });
    addMsg("assistant", md(j.reply));
    addAudit(j.tools || []);
    updateQuota();
    gaEvent("chat_question", { turn: chat.asked, plain: document.getElementById("plain").checked ? "on" : "off",
      tools: (j.tools || []).map(t => t.name).join(", ").slice(0, 100), seconds: Math.round((performance.now() - t0) / 1000) });
  } catch (e) {
    wait.remove(); chat.history.pop();
    addMsg("assistant", "Sorry, the question box could not be reached. Please try again in a moment.", "error");
  } finally { chat.busy = false; document.getElementById("chat-send").disabled = false; }
}
function initChat() {
  if (!D.meta.worker_url) {
    document.getElementById("chat-log").innerHTML = `<div class="msg assistant"><b>The question box is not available right now.</b><br>The Explore tab works as usual.</div>`;
    document.getElementById("chat-form").classList.add("d-none"); return;
  }
  greet(); updateQuota();
  document.getElementById("chat-form").addEventListener("submit", e => {
    e.preventDefault(); const t = document.getElementById("chat-input"); const q = t.value.trim();
    if (q) { t.value = ""; ask(q); }
  });
  document.getElementById("chat-input").addEventListener("keydown", e => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); document.getElementById("chat-form").requestSubmit(); }
  });
  document.getElementById("plain").addEventListener("change", e => { track("plain_toggle", e.target.checked ? "on" : "off"); chat.history = []; greet(); });
}

/* ------------------------------------------------------------------ start */
(async function () {
  const [studies, countries, id, scr, ta, fta, ft, meta] = await Promise.all(
    ["studies", "author_countries", "identified", "screened", "excluded_ta", "assessed", "excluded_ft", "meta"].map(f => loadJSON(f + ".json")));
  D = { studies, countries, lists: { id, scr, ta, fta, ft }, meta };
  initConsent();
  track("page_view", `referrer = ${document.referrer ? new URL(document.referrer).hostname : "direct"}; width = ${window.innerWidth}`);
  document.querySelectorAll('[data-bs-toggle="tab"]').forEach(b => b.addEventListener("shown.bs.tab", () => track("tab_view", b.textContent.trim())));
  initPrisma();
  initFilters();
  initChat();
  // charts need a visible container for their width: draw Explore when its tab opens
  let drawn = false;
  document.querySelector('[data-bs-target="#tab-explore"]').addEventListener("shown.bs.tab", () => {
    if (!drawn) { drawn = true; refresh(); } else { window.dispatchEvent(new Event("resize")); }
  });
  document.querySelector('[data-bs-target="#tab-review"]').addEventListener("shown.bs.tab", () => {
    if (prismaDT) prismaDT.columns.adjust();
  });
})();
