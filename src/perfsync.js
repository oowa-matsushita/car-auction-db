// 営業ごとの販売台数（月ごと）を、別のD1データベース（sales-performance）に保存する。
// 元データは car-auction-db の sales_items。契約データのCSVを取り込むたびに作り直す（他のシステムからは、このDBを読めばよい）。
const PERF_SQL = "CREATE TABLE IF NOT EXISTS perf_monthly ( month TEXT NOT NULL, staff TEXT NOT NULL, name TEXT, retail INTEGER NOT NULL DEFAULT 0, wholesale INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL DEFAULT 0, updated_at TEXT, PRIMARY KEY (month, staff) )";

export async function syncPerformance(env) {
  if (!env.PERF_DB) return { ok: false, error: "PERF_DB が接続されていません" };
  const { results } = await env.DB.prepare("SELECT month, staff, channel FROM sales_items WHERE staff IS NOT NULL AND staff <> '' AND COALESCE(channel,'') <> 'exclude'").all();
  // 名前をそろえる（「業販）」を外し、空白を除く。短い呼び方は、同じ読みで始まる1人だけの名前にまとめる）
  const norm = (s) => String(s).normalize("NFKC").replace(/^業販[)）]/, "").replace(/\s+/g, "");
  const keys = [...new Set(results.map((r) => norm(r.staff)))];
  const full = (k) => { const c = keys.filter((x) => x !== k && x.startsWith(k)); return c.length === 1 ? c[0] : k; };
  const disp = new Map();
  for (const r of results) { const raw = String(r.staff).normalize("NFKC").replace(/^業販[)）]/, "").trim(), k = full(norm(r.staff)); if (!disp.has(k) || (/ /.test(raw) && !/ /.test(disp.get(k)))) disp.set(k, raw); }
  const acc = new Map();
  for (const r of results) {
    const k = full(norm(r.staff)), id = r.month + "|" + k;
    const a = acc.get(id) || { month: r.month, staff: k, retail: 0, wholesale: 0 };
    if (r.channel === "wholesale") a.wholesale++; else a.retail++;
    acc.set(id, a);
  }
  const db = env.PERF_DB, now = new Date(Date.now() + 9 * 3600e3).toISOString().replace("T", " ").slice(0, 19);
  await db.prepare(PERF_SQL).run();
  const rows = [...acc.values()];
  const stmts = [db.prepare("DELETE FROM perf_monthly")];
  for (const a of rows) stmts.push(db.prepare("INSERT INTO perf_monthly (month, staff, name, retail, wholesale, total, updated_at) VALUES (?,?,?,?,?,?,?)").bind(a.month, a.staff, disp.get(a.staff) || a.staff, a.retail, a.wholesale, a.retail + a.wholesale, now));
  for (let i = 0; i < stmts.length; i += 100) await db.batch(stmts.slice(i, i + 100));
  return { ok: true, rows: rows.length, months: new Set(rows.map((r) => r.month)).size };
}
