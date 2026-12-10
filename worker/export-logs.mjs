// Downloads the anonymous usage log (Cloudflare D1) as CSV files into the
// app folder's logs/ (outside this repository, so the logs are never published).
//   node export-logs.mjs            (from web/worker, signed in to wrangler)
import { execSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, "..", "..", "logs");
mkdirSync(outDir, { recursive: true });
const npx = process.platform === "win32" ? "npx.cmd" : "npx";

function query(sql) {
  const raw = execSync(`${npx} --yes wrangler@4 d1 execute thesis-companion-log --remote --json --command "${sql}"`,
    { cwd: here, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "inherit"] });
  return JSON.parse(raw.slice(raw.indexOf("[")))[0].results;
}
const csvCell = v => v == null ? "" : /[",\n\r]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
function toCsv(rows) {
  if (!rows.length) return "";
  const cols = Object.keys(rows[0]);
  return [cols.join(","), ...rows.map(r => cols.map(c => csvCell(r[c])).join(","))].join("\r\n") + "\r\n";
}

const stamp = new Date().toISOString().slice(0, 10);
for (const table of ["events", "chat_log"]) {
  const rows = query(`SELECT * FROM ${table} ORDER BY id`);
  const file = join(outDir, `${table}_${stamp}.csv`);
  writeFileSync(file, "﻿" + toCsv(rows), "utf8");   // BOM so Excel reads UTF-8
  console.log(`${table}: ${rows.length} rows -> ${file}`);
}
const summary = query("SELECT type, COUNT(*) AS n, COUNT(DISTINCT sid) AS visits FROM events GROUP BY type ORDER BY n DESC");
console.table(summary);
