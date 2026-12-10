// Thesis companion: question box (Cloudflare Worker).
// Claude chooses the analysis; this code computes every number. The API key
// is the Worker secret ANTHROPIC_API_KEY and never reaches the browser.
import { STUDIES, COUNTRIES, THESIS, WITHHELD_NOTE } from "./data.js";
import { tokens } from "./text.js";

const MODEL_DEFAULT = "claude-haiku-5-5";
const MAX_TOKENS = 1500;
const MAX_TURNS = 8;            // Claude calls per question (tool rounds)
const DAILY_LIMIT_DEFAULT = 200; // questions per day across all visitors

const VARS = {
  design: "Study design (MMAT category)",
  year: "Publication year",
  quartile: "SJR 2025 best quartile of the journal",
  journal: "Journal",
  author_country: "Country of an author's affiliation (whole counting)",
  study_country: "Country where the study was conducted (grouped)",
  activity: "Manufacturing activity (grouped)",
  org_size: "Organisation size (grouped)",
  how_ai: "How AI enters the study",
  system_status: "Highest system status reached",
  genai: "Generative AI or LLM studied",
  set: "Primary study or contextual review"
};
const FILTER_VARS = ["design", "quartile", "journal", "author_country", "study_country",
  "activity", "org_size", "how_ai", "system_status", "genai", "set"];

/* ----------------------------------------------------------- analyses */
const uniq = a => [...new Set(a)];
const allowed = v => v === "author_country" ? uniq(COUNTRIES.map(c => c.author_country)).sort()
  : v === "year" ? uniq(STUDIES.map(r => r.year)).sort() : uniq(STUDIES.map(r => String(r[v]))).sort();

function checkValues(filters) {
  for (const [v, vals] of Object.entries(filters)) {
    const ok = allowed(v).map(String);
    const bad = vals.filter(x => !ok.includes(String(x)));
    if (bad.length) throw new Error(`Unknown value(s) for ${v}: ${bad.join(", ")}. Allowed: ${ok.join("; ")}`);
  }
}
function filterStudies(filters, yFrom, yTo) {
  let s = STUDIES;
  for (const [v, vals] of Object.entries(filters)) {
    if (!vals || !vals.length) continue;
    if (v === "author_country") {
      const ids = new Set(COUNTRIES.filter(c => vals.includes(c.author_country)).map(c => c.study_id));
      s = s.filter(r => ids.has(r.study_id));
    } else s = s.filter(r => vals.map(String).includes(String(r[v])));
  }
  if (yFrom != null) s = s.filter(r => r.year >= yFrom);
  if (yTo != null) s = s.filter(r => r.year <= yTo);
  return s;
}
function valuesOf(s, v) {
  if (v === "author_country") {
    const ids = new Set(s.map(r => r.study_id));
    return COUNTRIES.filter(c => ids.has(c.study_id)).map(c => ({ study_id: c.study_id, value: c.author_country }));
  }
  return s.map(r => ({ study_id: r.study_id, value: String(r[v]) }));
}
function distribution(s, v) {
  const m = new Map();
  for (const { study_id, value } of valuesOf(s, v)) { if (!m.has(value)) m.set(value, new Set()); m.get(value).add(study_id); }
  return [...m].map(([value, ids]) => ({ value, studies: ids.size, percent: Math.round(1000 * ids.size / s.length) / 10 }))
    .sort((a, b) => b.studies - a.studies || a.value.localeCompare(b.value));
}
function crosstab(s, rv, cv) {
  const a = valuesOf(s, rv), b = valuesOf(s, cv), m = new Map();
  for (const x of a) for (const y of b) if (x.study_id === y.study_id) {
    const k = x.value + "\u0001" + y.value;
    if (!m.has(k)) m.set(k, new Set()); m.get(k).add(x.study_id);
  }
  return [...m].map(([k, ids]) => { const [r, c] = k.split("\u0001"); return { [rv]: r, [cv]: c, studies: ids.size }; })
    .sort((p, q) => q.studies - p.studies);
}
function studyList(s, max = 25) {
  return [...s].sort((a, b) => b.year - a.year || a.first_author.localeCompare(b.first_author)).slice(0, max)
    .map(r => ({ study_id: r.study_id, first_author: r.first_author, year: r.year, journal: r.journal, design: r.design,
      quartile: r.quartile, how_ai: r.how_ai, system_status: r.system_status, genai: r.genai }));
}
const pct = (n, N) => N === 0 ? "0%" : Math.round(100 * n / N) + "%";
const plural = (n, one, many) => n === 1 ? one : many;
function lowerFirst(x) {
  if (/^(AI|SME|LLM|Q[1-4]|SJR)/.test(x) || /^[A-Z][a-z]+ [A-Z]/.test(x)) return x;
  return x.charAt(0).toLowerCase() + x.slice(1);
}
function topPhrase(s, v, label, exclude = []) {
  const d = distribution(s, v).filter(r => !exclude.includes(r.value));
  return d.length ? `the most frequent ${label} is ${lowerFirst(d[0].value)} (${d[0].studies} of ${s.length} studies, ${pct(d[0].studies, s.length)})` : null;
}
function describeSelection(s) {
  const N = s.length;
  if (!N) return "No study matches the current selection.";
  const prim = s.filter(r => r.set === "Primary").length, rev = N - prim, yrs = s.map(r => r.year);
  const n26 = s.filter(r => r.year === 2026).length, q1 = s.filter(r => r.quartile === "Q1").length;
  const parts = [`The selection holds ${N} ${plural(N, "study", "studies")} (${prim} primary ${plural(prim, "study", "studies")} and ${rev} ${plural(rev, "review", "reviews")}), published between ${Math.min(...yrs)} and ${Math.max(...yrs)}; ${n26} (${pct(n26, N)}) appeared in 2026.`,
    `${q1} (${pct(q1, N)}) were published in Q1 journals of the SJR 2025 ranking.`];
  const p = s.filter(r => r.set === "Primary");
  if (p.length) {
    const ex = ["Withheld until re-test", "Not reported", "NR"];
    const bits = [topPhrase(p, "design", "design"), topPhrase(p, "how_ai", "way AI enters the study", ex),
      topPhrase(p, "system_status", "highest system status", ex)].filter(Boolean);
    if (bits.length) parts.push(`Among the primary studies, ${bits.join("; ")}.`);
    const nr = p.filter(r => r.system_status === "Not reported").length;
    if (nr) parts.push(`${nr} primary ${plural(nr, "study does", "studies do")} not report how far the AI system was taken.`);
    const w = p.filter(r => r.how_ai === "Withheld until re-test").length;
    if (w) parts.push(`Context details of ${w} ${plural(w, "study", "studies")} are withheld until the appraisal and extraction re-test is complete.`);
  }
  const cn = distribution(s, "author_country");
  if (cn.length) parts.push(`Authors are affiliated in ${cn.length} countries or territories; ${cn[0].value} accounts for ${cn[0].studies} ${plural(cn[0].studies, "study", "studies")} (${pct(cn[0].studies, N)}).`);
  return parts.join(" ");
}
function searchThesis(query, n = 5, k1 = 1.4, b = 0.75) {
  const q = uniq(tokens(query)).filter(w => w in THESIS.idf);
  if (!q.length) return [];
  const score = THESIS.tf.map((tf, i) => q.reduce((acc, w) => {
    const f = tf[w] || 0;
    return acc + THESIS.idf[w] * f * (k1 + 1) / (f + k1 * (1 - b + b * THESIS.len[i] / THESIS.avg));
  }, 0));
  return score.map((sc, i) => [sc, i]).filter(x => x[0] > 0).sort((x, y) => y[0] - x[0]).slice(0, n).map(([, i], k) => {
    const c = THESIS.chunks[i];
    const ref = c.doc === "Chapter 2" ? (c.number ? `Section ${c.number}` : "Chapter 2")
      : (String(c.number).includes(".") ? `Appendix ${c.number}` : c.doc);
    return { rank: k + 1, reference: ref, path: c.path, text: c.text };
  });
}

/* --------------------------------------------------------------- tools */
const filterProps = () => Object.fromEntries([
  ...FILTER_VARS.map(v => [v, { type: "array", items: { type: "string" },
    description: `Keep only studies whose ${VARS[v]} is one of these values (exact values from the data dictionary).` }]),
  ["year_from", { type: "integer", description: "Earliest publication year to keep." }],
  ["year_to", { type: "integer", description: "Latest publication year to keep." }]]);
const varEnum = { type: "string", enum: Object.keys(VARS), description: "Variable to break down by." };
const TOOLS = [
  { name: "search_thesis",
    description: "Search the text of the thesis: chapter 2 (literature review: knowledge management and AI foundations, review design, methods, search, deduplication, screening, criteria, selection results, bibliometric profile, study contexts, comparison with prior reviews, validity and limitations) and appendices A to J (epistemological position, GenAI reporting and prompts, search term testing, screening display, extraction form, PRISMA and ENTREQ checklists, excluded and included records, MMAT criteria). Returns the best-matching passages with their section reference. Use the words the thesis would use.",
    input_schema: { type: "object", properties: {
      query: { type: "string", description: "Search words, e.g. 'deduplication DOI title match' or 'inclusion criteria manufacturing context'." },
      n: { type: "integer", description: "Number of passages to return (default 5, at most 8)." } }, required: ["query"] } },
  { name: "count_and_list_studies",
    description: "Count the studies that match the filters and list them (ID, first author, year, journal, design, quartile, how AI enters, system status, generative AI).",
    input_schema: { type: "object", properties: { ...filterProps(), max_rows: { type: "integer", description: "Maximum studies to list (default 25)." } } } },
  { name: "distribution",
    description: "Number and percentage of the selected studies in each category of one variable. For author_country a study counts once in each country where an author is affiliated, so percentages can add up to more than 100.",
    input_schema: { type: "object", properties: { variable: varEnum, ...filterProps() }, required: ["variable"] } },
  { name: "crosstab",
    description: "Number of selected studies for each combination of two variables (long format, empty combinations omitted).",
    input_schema: { type: "object", properties: { row_variable: varEnum, column_variable: varEnum, ...filterProps() },
      required: ["row_variable", "column_variable"] } },
  { name: "describe_selection",
    description: "Standard, template-based summary of the selected studies (size, years, quartiles, designs, AI use, system status, countries).",
    input_schema: { type: "object", properties: filterProps() } }
];

// Runs one tool call; returns [result text, log entry for the reader].
function runTool(name, a) {
  if (name === "search_thesis") {
    const n = Math.max(1, Math.min(8, a.n ?? 5));
    const r = searchThesis(String(a.query || ""), n);
    const res = r.length ? { passages: r } : { passages: [], note: "No passage matched. Try other words, e.g. the terms the thesis would use." };
    return [JSON.stringify(res), { name, args: `query = ${a.query}`, n: r.length }];
  }
  const filters = {};
  for (const v of FILTER_VARS) if (Array.isArray(a[v]) && a[v].length) filters[v] = a[v].map(String);
  checkValues(filters);
  const s = filterStudies(filters, a.year_from, a.year_to);
  let res;
  if (name === "count_and_list_studies") res = { studies: studyList(s, a.max_rows ?? 25) };
  else if (name === "distribution") { if (!VARS[a.variable]) throw new Error("Unknown variable"); res = { variable: a.variable, table: distribution(s, a.variable) }; }
  else if (name === "crosstab") { if (!VARS[a.row_variable] || !VARS[a.column_variable]) throw new Error("Unknown variable"); res = { table: crosstab(s, a.row_variable, a.column_variable) }; }
  else if (name === "describe_selection") res = { description: describeSelection(s) };
  else throw new Error(`Unknown tool ${name}`);
  const shown = { ...Object.fromEntries(["variable", "row_variable", "column_variable", "year_from", "year_to"].filter(k => a[k] != null).map(k => [k, a[k]])), ...filters };
  const args = Object.entries(shown).map(([k, v]) => `${k} = ${Array.isArray(v) ? v.join(" | ") : v}`).join("; ");
  return [JSON.stringify({ studies_in_selection: s.length, ...res }), { name, args: args || "no filters", n: s.length }];
}

/* ------------------------------------------------------- system prompt */
function dataDictionary() {
  return Object.entries(VARS).map(([v, label]) => {
    const vals = allowed(v);
    const shown = ["journal", "author_country"].includes(v) ? `${vals.length} values, e.g. ${vals.slice(0, 6).join("; ")}` : vals.join("; ");
    return `- ${v} (${label}): ${shown}`;
  }).join("\n");
}
function systemPrompt(plain) {
  const prim = STUDIES.filter(r => r.set === "Primary").length;
  return `You answer questions about the corpus of a PhD systematic literature review on artificial intelligence (AI) and knowledge management (KM) in manufacturing organisations. The corpus has ${STUDIES.length} studies: ${prim} primary empirical studies and ${STUDIES.length - prim} contextual reviews.

Rules:
1. Every number, count, percentage or study you mention must come from a tool result in this conversation. Never estimate, recall or compute numbers yourself; call a tool instead. If a combination needs several calls, make them.
2. When you name studies, give their Study ID (e.g. R0002) and first author and year. Only attribute a property to a specific study (its status, design, country and so on) when that property appears for that study in a tool result row; if it does not, call a tool that returns it (e.g. count_and_list_studies with the relevant filter). Never infer which studies belong to a subgroup by elimination or guesswork.
3. The corpus data hold bibliographic data, study design and study contexts only: no quality appraisal ratings, extracted findings, effect sizes or synthesis results. If asked about those, say they are not yet available in this version.
4. Context fields of 16 primary studies read 'Withheld until re-test' because they belonged to a reliability re-test. Mention this whenever it affects a count of how AI enters the study, system status, country, activity, organisation size or generative AI.
5. 'Not reported' means the study itself does not report that information.
6. Do not answer from general knowledge about AI or KM, and do not evaluate individual studies. Questions outside the corpus and the thesis text get a one-sentence reply saying what you can answer.
7. Write in British English. Lead with a one- or two-sentence answer, then show the numbers as Markdown tables:
   - counts: a table with the category, the number of studies and the percentage;
   - studies: a table with Study ID, first author, year, journal and design (all of them when there are 25 or fewer; otherwise say how many and show the first 25);
   - cross-tabulations: one row per combination, or a small two-way table when it has at most 5 columns.
   Never say something is listed or shown unless the table is in your answer.
8. End with one line, 'Analyses run:', naming the tools and filters you used (for search_thesis, the search words).${plain ? `
9. The reader is not a specialist. Avoid jargon; explain terms such as 'MMAT category', 'SJR quartile' or 'non-randomised' in a few words when you use them.` : ""}
10. Questions about how the review was done (design, methods, search, deduplication, screening, criteria, GenAI use, appraisal method, reporting standards, validity, limitations), about the theoretical background (knowledge management, AI, their interplay in manufacturing), or about anything written in the thesis: call search_thesis. If the passages do not answer, search again with other words (at most three searches). Answer only from the passages returned, in your own words, and cite the section after each claim, e.g. (Section 2.5.3.2) or (Appendix C.4). Quote at most a short phrase. If the passages do not cover the question, say that the searchable text (chapter 2 and appendices A to J) does not cover it. For counts of studies in the corpus, use the corpus tools; a number from the thesis text may be given with its section.
11. For answers from the thesis text, write a few short paragraphs or bullets; use a table only when it helps to compare items.
12. These parts of the thesis are not searchable in this version: ${WITHHELD_NOTE}. If asked about them, say so.

Data dictionary (variable, meaning, allowed values; use values exactly as written):
${dataDictionary()}`;
}

/* ---------------------------------------------------------------- HTTP */
function corsHeaders(req, env) {
  const origin = req.headers.get("Origin") || "";
  const list = (env.ALLOWED_ORIGINS || "https://toolsforlab-glitch.github.io,http://127.0.0.1:8765,http://localhost:8765").split(",").map(s => s.trim());
  return { "Access-Control-Allow-Origin": list.includes(origin) ? origin : list[0], "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type", "Vary": "Origin" };
}
const json = (obj, status, cors) => new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json", ...cors } });

function validMessages(m) {
  if (!Array.isArray(m) || !m.length || m.length > 12) return false;
  let total = 0;
  for (let i = 0; i < m.length; i++) {
    const x = m[i];
    if (!x || typeof x.content !== "string" || !["user", "assistant"].includes(x.role)) return false;
    if (x.role !== (i % 2 === 0 ? "user" : "assistant")) return false;   // user, assistant, user, ...
    total += x.content.length;
    if (x.content.length > 8000) return false;
  }
  return m[m.length - 1].role === "user" && m[m.length - 1].content.length <= 1500 && total <= 40000;
}

async function callClaude(env, body) {
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Claude API ${r.status}: ${j?.error?.message || "error"}`);
  return j;
}

async function answer(env, messages, plain) {
  const model = env.MODEL || MODEL_DEFAULT;
  const msgs = messages.map(m => ({ role: m.role, content: m.content }));
  const log = []; const usage = { input_tokens: 0, output_tokens: 0 };
  for (let turn = 0; turn < MAX_TURNS; turn++) {
    const res = await callClaude(env, { model, max_tokens: MAX_TOKENS, system: systemPrompt(plain), tools: TOOLS, messages: msgs });
    usage.input_tokens += res.usage?.input_tokens || 0;
    usage.output_tokens += res.usage?.output_tokens || 0;
    if (res.stop_reason !== "tool_use") {
      const text = (res.content || []).filter(c => c.type === "text").map(c => c.text).join("\n\n").trim();
      return { reply: text || "Sorry, no answer was produced.", tools: log, usage, model };
    }
    msgs.push({ role: "assistant", content: res.content });
    const results = [];
    for (const c of res.content.filter(c => c.type === "tool_use")) {
      try {
        const [out, entry] = runTool(c.name, c.input || {});
        log.push(entry);
        results.push({ type: "tool_result", tool_use_id: c.id, content: out });
      } catch (e) {
        log.push({ name: c.name, args: "error", n: 0 });
        results.push({ type: "tool_result", tool_use_id: c.id, content: String(e.message || e), is_error: true });
      }
    }
    msgs.push({ role: "user", content: results });
  }
  return { reply: "Sorry, that question needed too many steps. Please ask it in a simpler or narrower way.", tools: log, usage, model };
}

// Daily cap across all visitors (Workers KV binding USAGE; skipped if absent).
async function takeQuota(env) {
  if (!env.USAGE) return { ok: true, remaining: null };
  const key = "day:" + new Date().toISOString().slice(0, 10);
  const limit = Number(env.DAILY_LIMIT || DAILY_LIMIT_DEFAULT);
  const used = Number(await env.USAGE.get(key) || 0);
  if (used >= limit) return { ok: false, remaining: 0 };
  await env.USAGE.put(key, String(used + 1), { expirationTtl: 60 * 60 * 48 });
  return { ok: true, remaining: limit - used - 1 };
}

// ---- anonymous usage log (D1 binding LOG; skipped if absent) ----------------
// No cookies, names or IP addresses: a random visit id made by the page, the
// event, and the country Cloudflare reports for the request.
const EVENT_TYPES = new Set(["page_view", "consent", "tab_view", "prisma_click", "list_view", "column_filter", "explore_filter",
  "year_range", "filters_reset", "chart_click", "table_select", "export", "plain_toggle", "figure_hover"]);
const clean = (x, n) => String(x ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, " ").slice(0, n);  // keeps line breaks
const validSid = x => typeof x === "string" && /^[A-Za-z0-9-]{4,40}$/.test(x) ? x : null;

async function logEvent(env, ev, country) {
  if (!env.LOG) return;
  await env.LOG.prepare("INSERT INTO events (ts, sid, type, detail, country) VALUES (?, ?, ?, ?, ?)")
    .bind(new Date().toISOString(), ev.sid, ev.type, ev.detail, country).run();
}
async function logChat(env, row) {
  if (!env.LOG) return;
  await env.LOG.prepare(`INSERT INTO chat_log (ts, sid, question, answer, tools, plain, turn, tokens_in, tokens_out, ms, status, model, country)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(new Date().toISOString(), row.sid, row.question, row.answer, row.tools,
    row.plain, row.turn, row.tokens_in, row.tokens_out, row.ms, row.status, row.model, row.country).run();
}

export default {
  async fetch(req, env, ctx) {
    const cors = corsHeaders(req, env);
    const url = new URL(req.url);
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (req.method === "GET" && url.pathname === "/health")
      return json({ ok: true, model: env.MODEL || MODEL_DEFAULT, studies: STUDIES.length, passages: THESIS.chunks.length, key: Boolean(env.ANTHROPIC_API_KEY) }, 200, cors);
    const country = clean(req.cf?.country, 8);
    if (req.method === "POST" && url.pathname === "/event") {
      // sent with navigator.sendBeacon as text/plain, so no CORS preflight
      try {
        const e = JSON.parse((await req.text()).slice(0, 2000));
        const sid = validSid(e.sid);
        if (sid && EVENT_TYPES.has(e.type)) ctx.waitUntil(logEvent(env, { sid, type: e.type, detail: clean(e.detail, 300) }, country));
      } catch { /* ignore malformed events */ }
      return new Response(null, { status: 204, headers: cors });
    }
    if (req.method !== "POST" || url.pathname !== "/chat") return json({ error: "Not found" }, 404, cors);
    if (!env.ANTHROPIC_API_KEY) return json({ error: "The question box is not available right now." }, 503, cors);
    let body;
    try { body = await req.json(); } catch { return json({ error: "Bad request." }, 400, cors); }
    if (!validMessages(body.messages)) return json({ error: "That question could not be sent. Please shorten it or reload the page." }, 400, cors);
    const q = await takeQuota(env);
    if (!q.ok) {
      ctx.waitUntil(logEvent(env, { sid: validSid(body.sid) || "unknown", type: "chat_limit", detail: "daily limit reached" }, country).catch(() => {}));
      return json({ error: "The question box has reached its daily limit. Please come back tomorrow; the Explore tab still works." }, 429, cors);
    }
    const t0 = Date.now();
    const base = { sid: validSid(body.sid), question: clean(body.messages[body.messages.length - 1].content, 1500),
      plain: body.plain ? 1 : 0, turn: Math.ceil(body.messages.length / 2), country, model: env.MODEL || MODEL_DEFAULT };
    try {
      const out = await answer(env, body.messages, Boolean(body.plain));
      ctx.waitUntil(logChat(env, { ...base, answer: clean(out.reply, 20000), status: "ok", ms: Date.now() - t0,
        tools: JSON.stringify(out.tools), tokens_in: out.usage.input_tokens, tokens_out: out.usage.output_tokens }).catch(() => {}));
      return json({ ...out, remaining_today: q.remaining }, 200, cors);
    } catch (e) {
      ctx.waitUntil(logChat(env, { ...base, answer: clean(e.message || e, 300), status: "error", ms: Date.now() - t0,
        tools: "[]", tokens_in: 0, tokens_out: 0 }).catch(() => {}));
      return json({ error: "Sorry, something went wrong while answering. Please try again." , detail: String(e.message || e).slice(0, 200) }, 502, cors);
    }
  }
};
export { runTool, systemPrompt, searchThesis, validMessages };
