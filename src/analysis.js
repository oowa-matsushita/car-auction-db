import { json } from "./util.js";
import { syncPerformance } from "./perfsync.js";
import { handleTurnover, channelSql, grossOf, netPrice, loadExpense, groupModels, isOffDay, daysOfMonth, modelKey, modelName } from "./turnover.js";

// ---- 分析（ベータ）：売れている車・売れている日・天気との関係 ---------------------------------
export const ANALYSIS_SCHEMA = [
  // カーセンサーの反響（物件別・日ごと）。1台1行で、日ごとの数字は JSON で持つ
  "CREATE TABLE IF NOT EXISTS cs_cars ( month TEXT NOT NULL, car_key TEXT NOT NULL, maker TEXT, model TEXT, grade TEXT, price INTEGER, year TEXT, mileage TEXT, color TEXT, chassis_tail TEXT, posted_days INTEGER, data TEXT, PRIMARY KEY (month, car_key) )",
  "CREATE TABLE IF NOT EXISTS cs_months ( month TEXT PRIMARY KEY, through TEXT, cars INTEGER, uploaded_at TEXT DEFAULT (datetime('now','localtime')) )",
  // 施策メモ（社長のノウハウ）：いつ・どの車種に・何をしたか。効果は販売データから自動で計算する
  "CREATE TABLE IF NOT EXISTS knowhow ( id INTEGER PRIMARY KEY AUTOINCREMENT, model TEXT NOT NULL, kind TEXT, start_date TEXT NOT NULL, end_date TEXT, detail TEXT, created_at TEXT DEFAULT (datetime('now','localtime')) )",
  "CREATE TABLE IF NOT EXISTS weather_daily ( date TEXT PRIMARY KEY, place TEXT, temp REAL, rain REAL, wind REAL, updated_at TEXT DEFAULT (datetime('now','localtime')) )",
];

// 気象庁「過去の気象データ・ダウンロード」の CSV（年月日・平均気温・降水量の合計・平均風速…）を読む
export function parseJmaCsv(text) {
  const lines = String(text).replace(/^﻿/, "").split(/\r?\n/).map((l) => l.split(","));
  const head = lines.findIndex((c) => c[0] === "年月日");
  if (head < 0) throw new Error("気象庁のCSV（「年月日」の列）が見つかりません");
  const place = (lines[head - 1] || []).find((x, i) => i > 0 && x) || "";
  const col = (re) => lines[head].findIndex((x) => re.test(x));
  const iT = col(/平均気温/), iR = col(/降水量/), iW = col(/平均風速/);
  const out = [];
  for (const c of lines.slice(head + 1)) {
    const m = (c[0] || "").match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/);
    if (!m) continue;
    const num = (i) => (i < 0 || c[i] === "" || c[i] == null ? null : Number(c[i]));
    out.push({ date: `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`, place, temp: num(iT), rain: num(iR), wind: num(iW) });
  }
  return out;
}

export async function handleAnalysis(request, env, url) {
  const db = env.DB, path = url.pathname, method = request.method;
  for (const q of ANALYSIS_SCHEMA) await db.prepare(q).run();

  // 上昇・下降トレンド：自店の売れ行き（直近30日 vs その前の30日）×他店舗の落品（直近7日 vs その前の7日、トラッカーの集計）
  if (path === "/api/trend" && method === "GET") {
    const jst = new Date(Date.now() + 9 * 36e5), dd = (n) => new Date(jst.getTime() - n * 864e5).toISOString().slice(0, 10), d30 = dd(30), d60 = dd(60), today = dd(0);
    const { results: ss } = await db.prepare("SELECT contract_date d, car_name, mileage FROM sales_items WHERE contract_date >= ? AND COALESCE(channel,'') <> 'exclude'").bind(d60).all();
    const own = new Map();
    for (const r of ss) { if (!r.d || r.d > today) continue; const n = modelName(r.car_name), o = own.get(n) || own.set(n, { name: n, a: 0, b: 0, km: [] }).get(n); if (r.d >= d30) { o.a++; if (r.mileage != null) o.km.push(r.mileage); } else o.b++; }
    let rivals = [], err = null;
    try {
      const res = await env.TRACKER.fetch(new Request("https://carsensor-tracker.internal/api/trend-data", { headers: { "x-mms-token": env.TRACKER_TOKEN } }));
      const j = await res.json(); if (!res.ok) throw new Error(j.error || res.status); rivals = j.models || [];
    } catch (e) { err = String(e.message || e); }
    const nk = (x) => String(x || "").normalize("NFKC").replace(/[\s\-・]/g, "").toUpperCase();
    const up = [], down = [];
    for (const r of rivals) {
      const k = nk(String(r.label).split(" ").slice(1).join(" ") || r.label); if (k.length < 2) continue;
      let o = null; for (const x of own.values()) { const ok = nk(x.name); if (ok === k || (k.length >= 3 && ok.length >= 3 && (ok.startsWith(k) || k.startsWith(ok)))) { o = x; break; } }
      if (!o || o.a + o.b < 3) continue;
      const row = { name: o.name, own_recent: o.a, own_prev: o.b, rival_recent: r.a, rival_prev: r.b, rival_seg: { years: r.years || [], grades: r.grades || [] } };
      if (o.a > o.b && r.a > r.b) up.push(row); else if (o.a < o.b && r.a < r.b) down.push(row);
    }
    // 自店で直近30日に売れた層（年式・グレード・色）：在庫タブの「売れた台数」と同じ集計を使う
    let soldM = {};
    try { const u = new URL(url); u.pathname = "/api/inventory/sold"; u.search = "?from=" + d30; const rs = await handleTurnover(new Request(u, { method: "GET" }), env, u); soldM = (await rs.json()).models || {}; } catch {}
    const topOf = (o, k) => Object.entries(o).filter(([x]) => x !== "不明" && x !== "（グレード不明）" && x !== "（色不明）").sort((p, q) => q[1] - p[1]).slice(0, k);
    for (const x of [...up, ...down]) {
      const sm = soldM[x.name], yrs = {}, grs = {};
      if (sm) { for (const [g, v] of Object.entries(sm.grades || {})) { grs[g] = v.n; for (const [y, n] of Object.entries(v.years || {})) yrs[y] = (yrs[y] || 0) + n; } }
      const km = (own.get(x.name) || { km: [] }).km.sort((p, q) => p - q);
      x.seg = { years: topOf(yrs, 2), grades: topOf(grs, 2), colors: topOf((sm && sm.colors) || {}, 2), km_med: km.length ? km[Math.floor(km.length / 2)] : null };
    }
    const sc = (x) => (x.own_recent - x.own_prev) + (x.rival_recent - x.rival_prev);
    up.sort((x, y) => sc(y) - sc(x)); down.sort((x, y) => sc(x) - sc(y));
    return json({ today, own_recent: d30 + "〜" + today, own_prev: d60 + "〜" + dd(31), rival_note: "他店舗の落品は、トラッカーで追跡している店舗の直近7日と、その前の7日", up: up.slice(0, 8), down: down.slice(0, 8), err });
  }

  if (path === "/api/weather" && method === "POST") {
    const rows = parseJmaCsv(await request.text());
    if (!rows.length) return json({ error: "天気のデータがありません" }, 400);
    const st = rows.map((r) => db.prepare("INSERT INTO weather_daily (date, place, temp, rain, wind) VALUES (?,?,?,?,?) ON CONFLICT(date) DO UPDATE SET place=excluded.place, temp=excluded.temp, rain=excluded.rain, wind=excluded.wind, updated_at=datetime('now','localtime')")
      .bind(r.date, r.place, r.temp, r.rain, r.wind));
    for (let i = 0; i < st.length; i += 50) await db.batch(st.slice(i, i + 50));
    return json({ ok: true, count: rows.length, place: rows[0].place, from: rows[0].date, to: rows[rows.length - 1].date });
  }

  // カーセンサーの「反響（物件別_数値分析）」CSV を取り込む（同じ月は入れ替え）
  if (path === "/api/carsensor" && method === "POST") {
    const lines = (await request.text()).replace(/^\uFEFF/, "").split(/\r?\n/);
    const pm = lines.join("\n").match(/期間指定：,(\d{4})年(\d{1,2})月/);
    const om = lines.join("\n").match(/出力日時：,(\d{4})\/(\d{2})\/(\d{2})/);
    const hi = lines.findIndex((l) => l.startsWith("メーカー,車種"));
    if (!pm || hi < 0) return json({ error: "カーセンサーの反響（物件別）のCSVではないようです" }, 400);
    const month = `${pm[1]}-${pm[2].padStart(2, "0")}`;
    const csvRow = (l) => { const out = []; let cur = "", q = false; for (const ch of l) { if (ch === '"') q = !q; else if (ch === "," && !q) { out.push(cur); cur = ""; } else cur += ch; } out.push(cur); return out; };
    const head = csvRow(lines[hi]), ix = Object.fromEntries(head.map((k, i) => [k, i])), d0 = ix["01日"];
    const want = { "詳細閲覧数": "v", "問合せ数（全て）": "q", "電話問合せ数": "t", "メール問合せ数（全て）": "m", "お気に入り登録": "f", "価格見直し登録": "w", "本体価格": "p" };
    const cars = new Map();
    for (const l of lines.slice(hi + 1)) {
      if (!l.trim()) continue;
      const r = csvRow(l), key = r.slice(0, ix["掲載店舗"]).join("|"), mk = want[r[ix["指標選択"]]];
      if (!mk) continue;
      const c = cars.get(key) || { key, maker: r[ix["メーカー"]], model: r[ix["車種"]], grade: [r[ix["グレード"]], r[ix["グレード補記"]]].filter(Boolean).join(" "), price: Number(r[ix["本体価格検索用"]]) || null,
        year: r[ix["年式"]], mileage: r[ix["走行距離表示用"]], color: r[ix["色"]], tail: r[ix["車台末番"]], posted: Number(r[ix["掲載延べ日数"]]) || 0, d: {} };
      c.d[mk] = r.slice(d0, d0 + 31).map((x) => (x === "" || x === "-" ? null : Number(x)));
      cars.set(key, c);
    }
    // 出力した日の前の日までを「済んだ日」とする（出力した日は途中なので使わない）
    // 月が終わったあとに出力したCSVは、その月の末日までが入っている
    let through = `${month}-${String(new Date(Date.UTC(Number(pm[1]), Number(pm[2]), 0)).getUTCDate()).padStart(2, "0")}`;
    if (om && `${om[1]}-${om[2]}` === month) through = `${month}-${String(Number(om[3]) - 1).padStart(2, "0")}`;
    const st = [db.prepare("DELETE FROM cs_cars WHERE month = ?").bind(month),
      db.prepare("INSERT INTO cs_months (month, through, cars) VALUES (?,?,?) ON CONFLICT(month) DO UPDATE SET through=excluded.through, cars=excluded.cars, uploaded_at=datetime('now','localtime')").bind(month, through, cars.size)];
    for (const c of cars.values()) st.push(db.prepare("INSERT INTO cs_cars (month, car_key, maker, model, grade, price, year, mileage, color, chassis_tail, posted_days, data) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(month, c.key, c.maker, c.model, c.grade, c.price, c.year, c.mileage, c.color, c.tail, c.posted, JSON.stringify(c.d)));
    for (let i = 0; i < st.length; i += 50) await db.batch(st.slice(i, i + 50));
    return json({ ok: true, month, through, cars: cars.size });
  }
  if (path === "/api/carsensor" && method === "GET") {
    const m = await db.prepare(url.searchParams.get("month") ? "SELECT * FROM cs_months WHERE month = ?" : "SELECT * FROM cs_months ORDER BY month DESC LIMIT 1").bind(...(url.searchParams.get("month") ? [url.searchParams.get("month")] : [])).first();
    if (!m) return json({ month: null });
    const nd = Number(m.through.slice(8));
    const { results } = await db.prepare("SELECT * FROM cs_cars WHERE month = ?").bind(m.month).all();
    const cars = results.map((r) => { const d = JSON.parse(r.data), cut = (a) => (a || []).slice(0, nd);
      return { model: r.model, key: modelKey(r.model), name: modelName(r.model), grade: r.grade, price: r.price, year: r.year, mileage: r.mileage, color: r.color, tail: r.chassis_tail, posted: r.posted_days,
        v: cut(d.v), q: cut(d.q), t: cut(d.t), m: cut(d.m), f: cut(d.f), w: cut(d.w), p: cut(d.p) }; });
    // 同じ月の販売（日ごと・車種ごと。数えない販売は除く）
    const { results: sales } = await db.prepare("SELECT contract_date AS d, car_name, channel FROM sales_items WHERE month = ? AND COALESCE(channel,'') <> 'exclude'").bind(m.month).all();
    const daily = {}, byModel = {};
    for (const s of sales) { if (!s.d || s.d > m.through) continue; const x = (daily[s.d] ||= { all: 0, retail: 0 }); x.all++; if (s.channel === "retail") x.retail++; const k = modelKey(s.car_name); byModel[k] = (byModel[k] || 0) + 1; }
    return json({ month: m.month, through: m.through, uploaded_at: m.uploaded_at, cars, daily, sold_by_model: byModel });
  }

  // 施策メモ：一覧（効果つき）・追加・削除
  if (path === "/api/knowhow" || path.startsWith("/api/knowhow/")) {
    if (method === "POST") {
      const b = await request.json().catch(() => ({}));
      if (!String(b.model || "").trim() || !/^\d{4}-\d{2}-\d{2}$/.test(b.start || "")) return json({ error: "車種と開始日を入れてください" }, 400);
      await db.prepare("INSERT INTO knowhow (model, kind, start_date, end_date, detail) VALUES (?,?,?,?,?)")
        .bind(String(b.model).trim(), b.kind || "その他", b.start, /^\d{4}-\d{2}-\d{2}$/.test(b.end || "") ? b.end : null, String(b.detail || "").trim()).run();
      return json({ ok: true });
    }
    const del = path.match(/^\/api\/knowhow\/(\d+)$/);
    if (del && method === "DELETE") { await db.prepare("DELETE FROM knowhow WHERE id = ?").bind(Number(del[1])).run(); return json({ ok: true }); }
    if (method === "GET") {
      await loadExpense(db);
      const { results: list } = await db.prepare("SELECT * FROM knowhow ORDER BY start_date DESC, id DESC").all();
      const { results: sales } = await db.prepare("SELECT contract_date AS d, car_name, price, discount, cost, is_new, channel FROM sales_items WHERE COALESCE(channel,'') <> 'exclude'").all();
      const last = sales.reduce((m, r) => (r.d && r.d > m ? r.d : m), "");
      const dayMs = 864e5, toT = (d) => Date.parse(d + "T00:00:00Z"), toD = (t) => new Date(t).toISOString().slice(0, 10);
      for (const k of list) {
        const key = modelKey(k.model);
        const mine = sales.filter((r) => r.d && modelKey(r.car_name) === key);
        // 施策の期間（終わりが無ければ、販売データの最後の日まで）と、その前の60日を比べる（1日あたりの台数）
        const aEnd = k.end_date && k.end_date < last ? k.end_date : last;
        const aDays = aEnd >= k.start_date ? Math.round((toT(aEnd) - toT(k.start_date)) / dayMs) + 1 : 0;
        const bStart = toD(toT(k.start_date) - 60 * dayMs), bEnd = toD(toT(k.start_date) - dayMs);
        const pick = (from, to) => mine.filter((r) => r.d >= from && r.d <= to);
        const A = aDays ? pick(k.start_date, aEnd) : [], Bf = pick(bStart, bEnd);
        const g = (rs) => { const v = rs.map((r) => grossOf(r, "ex")).filter((x) => x != null); return v.length ? Math.round(v.reduce((s, x) => s + x, 0) / v.length) : null; };
        Object.assign(k, { key, name: modelName(k.model), after_days: aDays, after_sold: A.length, after_per_day: aDays ? A.length / aDays : null, after_gross: g(A),
          before_sold: Bf.length, before_per_day: Bf.length / 60, before_gross: g(Bf), lift: aDays && Bf.length ? (A.length / aDays) / (Bf.length / 60) - 1 : null,
          active: k.start_date <= last && (!k.end_date || k.end_date >= last), through: last });
      }
      return json({ items: list, through: last });
    }
  }

  // 営業ごとの月別台数を別のD1（sales-performance）へ保存し直す（過去分をまとめて入れたいときにも使う）
  if (path === "/api/performance/sync" && method === "POST") return json(await syncPerformance(env));

  // 成績：担当者ごとの販売台数（月ごと）。小売・業販の別、平均台粗利、売上高つき
  if ((path === "/api/performance" || path === "/api/performance/cars") && method === "GET") {
    await loadExpense(db);
    const ch = url.searchParams.get("ch") || "all";
    const { results } = await db.prepare(`SELECT month, staff, channel, contract_date, car_name, price, discount, cost, is_new FROM sales_items s WHERE staff IS NOT NULL AND staff <> '' ${channelSql(ch)}`).all();
    // 名前をそろえる：「業販）」を外し、空白を除いて同じ人にまとめる。「石神」のような短い呼び方は、同じ読みで始まる1人だけの名前にまとめる
    const norm = (s) => String(s).normalize("NFKC").replace(/^業販[)）]/, "").replace(/\s+/g, "");
    const keys = [...new Set(results.map((r) => norm(r.staff)))];
    const full = (k) => { const c = keys.filter((x) => x !== k && x.startsWith(k)); return c.length === 1 ? c[0] : k; };
    // 担当者を押したときの、販売した車の一覧
    if (path === "/api/performance/cars") {
      const who = url.searchParams.get("staff") || "", mons = (url.searchParams.get("months") || "").split(",").filter(Boolean);
      const list = results.filter((r) => full(norm(r.staff)) === who && mons.includes(r.month))
        .sort((x, y) => String(y.contract_date).localeCompare(String(x.contract_date)))
        .map((r) => ({ date: r.contract_date, car: r.car_name, channel: r.channel, price: netPrice(r), gross: grossOf(r, "ex"), is_new: r.is_new ? 1 : 0 }));
      return json({ cars: list });
    }
    const disp = new Map();
    for (const r of results) { const raw = String(r.staff).normalize("NFKC").replace(/^業販[)）]/, "").trim(), k = full(norm(r.staff)); if (!disp.has(k) || (/ /.test(raw) && !/ /.test(disp.get(k)))) disp.set(k, raw); }
    const acc = new Map();
    for (const r of results) {
      const k = full(norm(r.staff)), id = r.month + "|" + k;
      const a = acc.get(id) || { month: r.month, staff: k, n: 0, retail: 0, wholesale: 0, gsum: 0, gn: 0, sales: 0 };
      a.n++; if (r.channel === "wholesale") a.wholesale++; else a.retail++;
      const g = grossOf(r, "ex"); if (g != null) { a.gsum += g; a.gn++; }
      const np = netPrice(r); if (np != null) a.sales += Math.round(np / 1.1);
      acc.set(id, a);
    }
    const rows = [...acc.values()].map((a) => ({ ...a, name: disp.get(a.staff) || a.staff }));
    const months = [...new Set(rows.map((r) => r.month))].sort().reverse();
    return json({ months, rows });
  }

  // ディーラー仕入れ（オークションではない仕入れ）。在庫のCSV（在庫No・仕入金額・予定売価…）を入れ替えで保存する。仕入日は在庫No（Z26-1113-02 → 2026-11-13）から
  const DEALER_SQL = "CREATE TABLE IF NOT EXISTS dealer_purchases ( stock_no TEXT PRIMARY KEY, buy_date TEXT, car_name TEXT, grade TEXT, plan_price INTEGER, cost INTEGER, filename TEXT, updated_at TEXT DEFAULT (datetime('now','localtime')) )";
  if (path === "/api/dealer-purchases" && method === "POST") {
    await db.prepare(DEALER_SQL).run();
    const lines = (await request.text()).replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.trim());
    const csvRow = (l) => { const out = []; let cur = "", q = false; for (const ch of l) { if (ch === '"') q = !q; else if (ch === "," && !q) { out.push(cur); cur = ""; } else cur += ch; } out.push(cur); return out; };
    const head = csvRow(lines[0]).map((x) => x.normalize("NFKC").trim()), ix = (n) => head.indexOf(n);
    if (ix("在庫No") < 0 || ix("仕入金額") < 0) return json({ error: "在庫No・仕入金額の列があるCSVではありません" }, 400);
    const rows = [];
    for (const l of lines.slice(1)) {
      const c = csvRow(l), no = (c[ix("在庫No")] || "").trim(), m = no.match(/^Z(\d{2})-(\d{2})(\d{2})-\d+/);
      if (!m) continue;
      const mo = Number(m[2]), dd = Number(m[3]);
      if (mo < 1 || mo > 12 || dd < 1 || dd > 31) continue; // 日付にならない番号は数えない
      const num = (x) => { const n = Number(String(x || "").replace(/[^\d.-]/g, "")); return Number.isFinite(n) && n > 0 ? Math.round(n) : null; };
      rows.push([no, `20${m[1]}-${m[2]}-${m[3]}`, (c[ix("愛称名")] || "").normalize("NFKC").trim(), (c[ix("グレード")] || "").normalize("NFKC").trim(), num(c[ix("予定売価本体予定")]), num(c[ix("仕入金額")])]);
    }
    const filename = url.searchParams.get("filename") || "";
    const st = [db.prepare("DELETE FROM dealer_purchases")];
    for (const r of rows) st.push(db.prepare("INSERT OR REPLACE INTO dealer_purchases (stock_no, buy_date, car_name, grade, plan_price, cost, filename) VALUES (?,?,?,?,?,?,?)").bind(...r, filename));
    for (let i = 0; i < st.length; i += 100) await db.batch(st.slice(i, i + 100));
    return json({ ok: true, count: rows.length });
  }

  // 価格改定（売値の見直し）の記録と、その後に売れたかの分析
  const PC_SQL = "CREATE TABLE IF NOT EXISTS price_changes ( id INTEGER PRIMARY KEY AUTOINCREMENT, rev_date TEXT, name TEXT, color TEXT, year INTEGER, month INTEGER, mileage INTEGER, old_price REAL, new_price REAL, note TEXT )";
  if (path === "/api/price-changes" && method === "POST") {
    await db.prepare(PC_SQL).run();
    const b = await request.json().catch(() => ({}));
    const list = (b.rows || []).filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.date || "") && r.name && Number(r.old) > 0 && Number(r.new) > 0);
    const st = [db.prepare("DELETE FROM price_changes")];
    for (const r of list) st.push(db.prepare("INSERT INTO price_changes (rev_date, name, color, year, month, mileage, old_price, new_price, note) VALUES (?,?,?,?,?,?,?,?,?)").bind(r.date, String(r.name), r.color || null, r.year ?? null, r.month ?? null, r.mileage ?? null, Number(r.old), Number(r.new), r.note || null));
    for (let i = 0; i < st.length; i += 100) await db.batch(st.slice(i, i + 100));
    return json({ ok: true, count: list.length, dates: [...new Set(list.map((r) => r.date))].length });
  }
  if (path === "/api/price-effect" && method === "GET") {
    await db.prepare(PC_SQL).run();
    const { results: sales } = await db.prepare("SELECT contract_date AS d, car_name, color, mileage, price, discount, channel FROM sales_items WHERE mileage IS NOT NULL AND COALESCE(channel,'') <> 'exclude' ORDER BY contract_date").all();
    if (!sales.length) return json({ error: "走行距離つきの販売データがありません" }, 400);
    const from = sales[0].d, through = sales[sales.length - 1].d;
    const { results: ch } = await db.prepare("SELECT * FROM price_changes WHERE rev_date >= ? ORDER BY rev_date, id").bind(from).all();
    const nk = (s) => String(s || "").normalize("NFKC");
    const first = (n) => nk(n).split(/[\s\u3000]/)[0];
    const colKey = (c) => nk(c).replace(/[ⅠⅡⅢ0-9２]/g, "").replace(/[()（）★\s]/g, "").slice(0, 1);
    const sk = sales.map((s) => ({ ...s, key: modelKey(s.car_name), ck: colKey(s.color) }));
    const byKey = new Map(); sk.forEach((s, i) => { s.i = i; (byKey.get(s.key) || byKey.set(s.key, []).get(s.key)).push(s); });
    const owner = new Map(), idOf = new Map(); // 売れた1台は、1台の車にだけ結びつける
    const day = (d) => Math.round(Date.parse(d + "T00:00:00Z") / 864e5);
    const rows = [];
    for (const c of ch) {
      const key = modelKey(first(c.name)), cands = byKey.get(key) || [];
      const id = [c.name, c.color, c.year, c.mileage].join("|");
      const exact = c.mileage >= 100;
      const hit = cands.find((s) => s.d >= c.rev_date && (!owner.has(s.i) || owner.get(s.i) === id) && (exact ? Math.abs((s.mileage || 0) - c.mileage) <= 5 : (s.mileage || 0) < 100 && (!c.color || !s.ck || colKey(c.color) === s.ck)));
      if (hit) owner.set(hit.i, id);
      const cut = c.old_price - c.new_price;
      rows.push({ date: c.rev_date, name: c.name, color: c.color, year: c.year, mileage: c.mileage, old: c.old_price, new: c.new_price, cut, pct: cut / c.old_price, sold: hit ? hit.d : null, days: hit ? day(hit.d) - day(c.rev_date) : null, sale_price: hit ? Math.round(((hit.price || 0) - Math.abs(hit.discount || 0)) / 1000) / 10 : null, match: hit ? (exact ? "走行距離で一致" : "車種・色で一致（確度やや低）") : null });
    }
    const H = [7, 14, 30];
    const sum = (list) => {
      const o = { n: list.length, avg_cut: list.length ? list.reduce((q, r) => q + r.cut, 0) / list.length : 0 };
      for (const h of H) { const el = list.filter((r) => day(through) - day(r.date) >= h); o["n" + h] = el.length; o["sold" + h] = el.filter((r) => r.days != null && r.days <= h).length; }
      const sd = list.filter((r) => r.days != null); o.avg_days = sd.length ? sd.reduce((q, r) => q + r.days, 0) / sd.length : null; o.sold_all = sd.length;
      return o;
    };
    const down = rows.filter((r) => r.cut > 0), up = rows.filter((r) => r.cut < 0);
    const bk = [["〜2万円", (r) => r.cut <= 2], ["3〜4万円", (r) => r.cut > 2 && r.cut < 5], ["5〜9万円", (r) => r.cut >= 5 && r.cut < 10], ["10万円以上", (r) => r.cut >= 10]];
    const dates = [...new Set(rows.map((r) => r.date))].sort();
    return json({ from, through, total: rows.length, down: sum(down), up: sum(up), buckets: bk.map(([label, f]) => ({ label, ...sum(down.filter(f)) })), by_date: dates.map((d) => ({ date: d, ...sum(rows.filter((r) => r.date === d && r.cut > 0)) })), rows: rows.filter((r) => r.date >= dates[Math.max(0, dates.length - 2)]) });
  }

  // 仕入れ台帳から、月ごと・週ごとの仕入れ台数と台粗利（予定車両価格 − 落札×1.1。台帳の「予定−落札×1.1」と同じ）の平均
  if (path === "/api/purchases" && method === "GET") {
    const { results } = await db.prepare("SELECT auction_date AS d, bid_price_man AS bid, planned_price_man AS plan, result FROM vehicles WHERE auction_date IS NOT NULL AND bid_price_man IS NOT NULL").all();
    const NOT_BOUGHT = new Set(["流れ", "流札", "下見", "商談"]);
    const mon = (d) => { const t = Date.parse(d + "T00:00:00Z"), w = (new Date(t).getUTCDay() + 6) % 7; return new Date(t - w * 864e5).toISOString().slice(0, 10); };
    const months = {}, weeks = {}, days = {};
    for (const r of results) {
      if (NOT_BOUGHT.has((r.result || "").trim())) continue;
      const g = r.plan != null ? r.plan - r.bid * 1.1 : null;
      for (const [map, key] of [[months, r.d.slice(0, 7)], [weeks, mon(r.d)], [days, r.d]]) {
        const x = (map[key] ||= { key, n: 0, gn: 0, gs: 0, bid: 0 });
        x.n++; x.bid += r.bid; if (g != null) { x.gn++; x.gs += g; }
      }
    }
    const fin = (m) => Object.values(m).sort((a, b) => a.key.localeCompare(b.key)).map((x) => ({ key: x.key, n: x.n, gross_n: x.gn, gross_sum: x.gn ? x.gs : null, gross_avg: x.gn ? x.gs / x.gn : null, bid_avg: x.n ? x.bid / x.n : null }));
    // ディーラー仕入れ（台数だけ。在庫に残っている車の分）
    const dm = {}, dw = {}, dd = {};
    try {
      await db.prepare(DEALER_SQL).run();
      const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
      const { results: dl } = await db.prepare("SELECT buy_date AS d FROM dealer_purchases WHERE buy_date >= '2026-08-01' AND buy_date <= ?").bind(today).all();
      for (const r of dl) { dm[r.d.slice(0, 7)] = (dm[r.d.slice(0, 7)] || 0) + 1; const k = mon(r.d); dw[k] = (dw[k] || 0) + 1; dd[r.d] = (dd[r.d] || 0) + 1; }
    } catch {}
    return json({ months: fin(months), weeks: fin(weeks), days: fin(days), dealer: { months: dm, weeks: dw, days: dd } });
  }

  // 今月の着地予想（店と個人）：昨年の同じ月を「曜日を合わせて」（364日前）当てはめ、今月ここまでの実績の昨年比で加減する。年末年始休み（12/29〜1/2）は売れない日として数える
  if (path === "/api/forecast" && method === "GET") {
    const cur = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 7), lyMonth = `${Number(cur.slice(0, 4)) - 1}${cur.slice(4)}`;
    const closed = (d) => { const md = d.slice(5); return md >= "12-29" || md <= "01-02"; };
    const shift = (d, n) => new Date(new Date(d + "T00:00:00Z").getTime() + n * 86400e3).toISOString().slice(0, 10);
    const chSql = channelSql(url.searchParams.get("ch") === "all" ? "all" : "retail").replace(/^AND /, "");
    const { results } = await db.prepare(`SELECT month, staff, contract_date AS d FROM sales_items s WHERE ${chSql} AND month IN (?, ?)`).bind(cur, lyMonth).all();
    const { results: allSt } = await db.prepare(`SELECT DISTINCT staff FROM sales_items s WHERE ${chSql} AND staff IS NOT NULL AND staff <> ''`).all();
    const norm = (x) => String(x).normalize("NFKC").replace(/^業販[)）]/, "").replace(/\s+/g, "");
    const keys = [...new Set(allSt.map((r) => norm(r.staff)))];
    const full = (k) => { const c = keys.filter((x) => x !== k && x.startsWith(k)); return c.length === 1 ? c[0] : k; };
    const tot = {}, per = {};
    for (const r of results) {
      if (!r.d) continue;
      tot[r.d] = (tot[r.d] || 0) + 1;
      if (r.staff) { const k = full(norm(r.staff)); ((per[k] ||= {})[r.d] = (per[k][r.d] || 0) + 1); }
    }
    let through = "";
    for (const r of results) if (r.month === cur && r.d > through) through = r.d;
    if (!through) return json({ month: cur, through: "", shop: null, staff: {} });
    const curDays = daysOfMonth(cur), lyDays = daysOfMonth(lyMonth).filter((d) => !closed(d));
    const done = curDays.filter((d) => d <= through && !closed(d)), rest = curDays.filter((d) => d > through && !closed(d));
    const closedDays = curDays.filter(closed);
    // 個人の予想：昨年の同じ人の実績（曜日合わせ）に、今月ここまでの昨年比（f）をかけて残りを出す。
    // 昨年いなかった（または少ない）人は、昨年の実績が使えないので、昨年の実績が十分ある既存メンバー全員の「残り÷ここまでの台数」（rr）に合わせて、残りを出す
    const calc = (by, prior, rr) => {
      const avg = { off: 0, wk: 0 }, cn = { off: 0, wk: 0 };
      for (const d of lyDays) { const t = isOffDay(d) ? "off" : "wk"; avg[t] += by[d] || 0; cn[t]++; }
      for (const t of ["off", "wk"]) avg[t] = cn[t] ? avg[t] / cn[t] : 0;
      // 曜日を合わせた昨年の日（364日前）。昨年が休みや月の外なら、昨年の同じ種類の日（平日／土日祝）の平均で代える
      const base = (d) => { const l = shift(d, -364); return l.slice(0, 7) === lyMonth && !closed(l) ? (by[l] || 0) : avg[isOffDay(d) ? "off" : "wk"]; };
      const A = done.reduce((q, d) => q + (by[d] || 0), 0), B = done.reduce((q, d) => q + base(d), 0), R = rest.reduce((q, d) => q + base(d), 0);
      const f = prior == null ? Math.min(1.6, Math.max(0.6, (A + 12) / (B + 12))) : Math.min(1.8, Math.max(0.5, (A + prior * 4) / (B + 4)));
      const lyTot = Object.entries(by).filter(([d]) => d.slice(0, 7) === lyMonth).reduce((q, [, v]) => q + v, 0);
      let est = f * R;
      if (prior != null && rr != null) { const w = Math.min(1, lyTot / 15); est = w * f * R + (1 - w) * A * rr; }
      return { actual: A, ly_done: Math.round(B * 10) / 10, ly_rest: Math.round(R * 10) / 10, ly_total: lyTot, factor: Math.round(f * 100) / 100, forecast: Math.round(A + est), est_raw: f * R };
    };
    const byLy = (m) => (src) => Object.fromEntries(Object.entries(src).filter(([d]) => d.slice(0, 7) === m));
    const shop = calc({ ...byLy(lyMonth)(tot), ...byLy(cur)(tot) });
    const staff = {}, cur1 = {};
    for (const [k, by] of Object.entries(per)) if (Object.keys(by).some((d) => d.slice(0, 7) === cur)) cur1[k] = calc({ ...byLy(lyMonth)(by), ...byLy(cur)(by) }, shop.factor, null);
    // 既存メンバー（昨年15台以上）全員の「残りの予想 ÷ ここまでの台数」
    const ref = Object.values(cur1).filter((x) => x.ly_total >= 15 && x.actual > 0);
    const rr = ref.length ? ref.reduce((q, x) => q + x.est_raw, 0) / ref.reduce((q, x) => q + x.actual, 0) : null;
    for (const [k, by] of Object.entries(per)) if (cur1[k]) { const x = calc({ ...byLy(lyMonth)(by), ...byLy(cur)(by) }, shop.factor, rr); delete x.est_raw; staff[k] = x; }
    delete shop.est_raw;
    return json({ month: cur, through, ly_month: lyMonth, closed: closedDays, rest_days: rest.length, shop, staff, new_member_ratio: rr == null ? null : Math.round(rr * 100) / 100 });
  }

  // 営業ごとの台数予算（月ごとに保存。成績タブの表で入力）
  if (path === "/api/staff-budget") {
    await db.prepare("CREATE TABLE IF NOT EXISTS app_settings ( key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT DEFAULT (datetime('now','localtime')) )").run();
    const mm = (x) => (/^\d{4}-\d{2}$/.test(x || "") ? x : new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 7));
    if (method === "PUT") {
      const b = await request.json().catch(() => ({})), m = mm(b.month), st = String(b.staff || "").trim();
      if (!st) return json({ error: "営業の名前がありません" }, 400);
      const r = await db.prepare("SELECT value FROM app_settings WHERE key = ?").bind("staff_budget:" + m).first(), cur = r ? JSON.parse(r.value) : {};
      if (b.n === "" || b.n == null) delete cur[st]; else { const n = Number(b.n); if (!(n >= 0)) return json({ error: "台数を入れてください" }, 400); cur[st] = Math.round(n); }
      await db.prepare("INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now','localtime')").bind("staff_budget:" + m, JSON.stringify(cur)).run();
      return json({ ok: true, budgets: cur });
    }
    const m = mm(url.searchParams.get("month")), r = await db.prepare("SELECT value FROM app_settings WHERE key = ?").bind("staff_budget:" + m).first();
    return json({ month: m, budgets: r ? JSON.parse(r.value) : {} });
  }

  // 今月の小売台数の目標（月ごとに保存。みんなで共通）と、その月の日ごとの小売台数
  if (path === "/api/target") {
    const month = /^\d{4}-\d{2}$/.test(url.searchParams.get("month") || "") ? url.searchParams.get("month") : new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 7);
    await db.prepare("CREATE TABLE IF NOT EXISTS app_settings ( key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT DEFAULT (datetime('now','localtime')) )").run();
    if (method === "PUT") {
      const b = await request.json().catch(() => ({}));
      const m = /^\d{4}-\d{2}$/.test(b.month || "") ? b.month : month, t = Number(b.retail);
      if (!(t >= 0)) return json({ error: "目標の台数を入れてください" }, 400);
      await db.prepare("INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now','localtime')").bind("target:" + m, JSON.stringify({ retail: Math.round(t) })).run();
      return json({ ok: true });
    }
    if (method === "GET") {
      const r = await db.prepare("SELECT value FROM app_settings WHERE key = ?").bind("target:" + month).first();
      const target = r ? JSON.parse(r.value).retail : null;
      const tgSql = channelSql(url.searchParams.get("ch") === "all" ? "all" : "retail").replace(/^AND /, "");
      const { results } = await db.prepare(`SELECT month, contract_date AS d, COUNT(*) AS n FROM sales_items s WHERE ${tgSql} GROUP BY month, contract_date`).all();
      const byDay = {};
      let through = "";
      const past = new Set();
      for (const x of results) { byDay[x.d] = x.n; if (x.month === month) { if (x.d > through) through = x.d; } else if (x.month < month) past.add(x.month); }
      // 土日祝は平日の何倍売れるか（過去の月の小売から）
      let oN = 0, oD = 0, wN = 0, wD = 0;
      for (const pm of past) for (const d of daysOfMonth(pm)) { if (isOffDay(d)) { oN += byDay[d] || 0; oD++; } else { wN += byDay[d] || 0; wD++; } }
      const ratio = oD && wD && wN ? Math.round(((oN / oD) / (wN / wD)) * 100) / 100 : 1.8;
      const days = daysOfMonth(month).map((d) => ({ date: d, off: isOffDay(d), dow: new Date(d + "T00:00:00Z").getUTCDay(), retail: byDay[d] || 0 }));
      return json({ month, target, ratio, through, days });
    }
  }

  if (path !== "/api/analysis" || method !== "GET") return null;
  const ch = url.searchParams.get("ch") || "all";
  const oem = url.searchParams.get("oem") === "1";
  const months = Math.max(0, Number(url.searchParams.get("months")) || 0); // 0 = 全部
  await loadExpense(db);

  const { results: allMonths } = await db.prepare("SELECT DISTINCT month FROM sales_items ORDER BY month").all();
  let use = allMonths.map((r) => r.month);
  if (months) use = use.slice(-months);
  if (!use.length) return json({ days: [], models: [], bands: [], months: [] });
  const ph = use.map(() => "?").join(",");
  const { results: sales } = await db.prepare(`SELECT contract_date, car_name, price, discount, cost, is_new, channel FROM sales_items s WHERE month IN (${ph}) ${channelSql(ch)}`).bind(...use).all();
  const { results: wx } = await db.prepare(`SELECT date, place, temp, rain, wind FROM weather_daily WHERE date >= ? AND date <= ?`).bind(use[0] + "-01", use[use.length - 1] + "-31").all();
  const wxBy = Object.fromEntries(wx.map((w) => [w.date, w]));

  // 日ごと（売れなかった日も 0 台で入れる）
  const byDay = {};
  let first = "", last = "";
  for (const r of sales) {
    const d = r.contract_date;
    if (!d) continue;
    if (!first || d < first) first = d;
    if (!last || d > last) last = d;
    const x = (byDay[d] ||= { sold: 0, retail: 0, wholesale: 0, gsum: 0, gn: 0, sales: 0 });
    x.sold++;
    if (r.channel === "retail") x.retail++; else if (r.channel === "wholesale") x.wholesale++;
    const g = grossOf(r, "ex");
    if (g != null) { x.gsum += g; x.gn++; }
    const np = netPrice(r);
    if (np != null) x.sales += Math.round(np / 1.1);
  }
  const days = [];
  if (first) {
    for (let t = Date.parse(first + "T00:00:00Z"); t <= Date.parse(last + "T00:00:00Z"); t += 864e5) {
      const d = new Date(t).toISOString().slice(0, 10), x = byDay[d] || { sold: 0, retail: 0, wholesale: 0, gsum: 0, gn: 0, sales: 0 }, w = wxBy[d];
      days.push({ date: d, dow: new Date(t).getUTCDay(), off: isOffDay(d), ...x, temp: w?.temp ?? null, rain: w?.rain ?? null, wind: w?.wind ?? null });
    }
  }

  // 車種ごと：期間の販売台数・平均台粗利・回転率（月初在庫の合計に対する販売の合計）・月ごとの台数
  const agg = new Map();
  for (const mo of use) {
    const { results: stock } = await db.prepare("SELECT car_name FROM inv_items WHERE month = ?").bind(mo).all();
    const { results: sold } = await db.prepare(`SELECT car_name, price, discount, cost, is_new FROM sales_items s WHERE month = ? ${channelSql(ch)}`).bind(mo).all();
    for (const g of groupModels(stock, sold, "ex", oem)) {
      const a = agg.get(g.key) || { key: g.key, name: g.name, opening: 0, opening_months: 0, sold: 0, gsum: 0, gn: 0, by_month: {}, open_by_month: {}, gross_by_month: {} };
      a.name = g.name; a.opening += g.opening; if (g.opening) a.opening_months++;
      a.sold += g.sold; a.by_month[mo] = g.sold; a.open_by_month[mo] = g.opening;
      if (g.gross_n) a.gross_by_month[mo] = [g.gross_total, g.gross_n];
      if (g.gross_n) { a.gsum += g.gross_total; a.gn += g.gross_n; }
      agg.set(g.key, a);
    }
  }
  const models = [...agg.values()].filter((a) => a.sold || a.opening).map((a) => ({
    key: a.key, name: a.name, sold: a.sold, opening: a.opening, rate: a.opening ? a.sold / a.opening : null,
    gross_avg: a.gn ? Math.round(a.gsum / a.gn) : null, gross_total: a.gn ? a.gsum : null, by_month: a.by_month, open_by_month: a.open_by_month, gross_by_month: a.gross_by_month,
  }));

  // 価格帯（値引き後の本体価格・税込）
  const bandOf = (p) => (p < 500000 ? "〜50万" : p < 1000000 ? "50〜100万" : p < 1500000 ? "100〜150万" : p < 2000000 ? "150〜200万" : p < 3000000 ? "200〜300万" : p < 4000000 ? "300〜400万" : "400万〜");
  const BANDS = ["〜50万", "50〜100万", "100〜150万", "150〜200万", "200〜300万", "300〜400万", "400万〜"];
  const bm = Object.fromEntries(BANDS.map((b) => [b, { band: b, sold: 0, gsum: 0, gn: 0 }]));
  for (const r of sales) { const p = netPrice(r); if (p == null) continue; const b = bm[bandOf(p)]; b.sold++; const g = grossOf(r, "ex"); if (g != null) { b.gsum += g; b.gn++; } }
  const bands = BANDS.map((b) => ({ band: b, sold: bm[b].sold, gross_avg: bm[b].gn ? Math.round(bm[b].gsum / bm[b].gn) : null }));

  return json({ months: use, days, models, bands, place: wx[0]?.place || null, weather_days: wx.length });
}
