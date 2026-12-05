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

// 他のシステム（Vercel など）向けの読み取り専用API。APIキー（x-api-key または Authorization: Bearer）が合う人だけに返す。営業ごとの月別台数だけを出す
export async function handleShared(request, env, url) {
  const hdr = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
  const send = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: hdr });
  if (request.method !== "GET") return send({ error: "GET だけ使えます" }, 405);
  const key = env.SHARED_API_KEY || "";
  const got = request.headers.get("x-api-key") || (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  let diff = key.length ^ got.length;
  for (let i = 0; i < Math.min(key.length, got.length); i++) diff |= key.charCodeAt(i) ^ got.charCodeAt(i);
  if (!key || diff !== 0) return send({ error: "APIキーが正しくありません" }, 401);
  if (!env.PERF_DB) return send({ error: "データベースが接続されていません" }, 500);
  const re = /^\d{4}-\d{2}$/, from = re.test(url.searchParams.get("from") || "") ? url.searchParams.get("from") : "0000-00", to = re.test(url.searchParams.get("to") || "") ? url.searchParams.get("to") : "9999-99";
  const { results } = await env.PERF_DB.prepare("SELECT month, staff, name, retail, wholesale, total, updated_at FROM perf_monthly WHERE month >= ? AND month <= ? ORDER BY month DESC, total DESC").bind(from, to).all();
  return send({ updated_at: results.length ? results[0].updated_at : null, count: results.length, rows: results.map(({ updated_at, ...r }) => r) });
}
