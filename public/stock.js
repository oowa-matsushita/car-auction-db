"use strict";
// ---------- 在庫：車種を入力すると候補が出て、選ぶと現在庫の台数・グレード・色が出る ----------
const sk = { data: null, loading: false, sel: null, sug: [], on: 0 };
// 検索用のそろえ方：全角半角・大文字小文字・ひらがな/カタカナ・「ヴ/ブ」・空白や記号の違いを無視する
const skKey = (t) => String(t ?? "").normalize("NFKC").toUpperCase().replace(/[\u3041-\u3096]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60)).replace(/ヴ/g, "ブ").replace(/[\s\-‐－・:：]/g, "");

let skPromise = null;
async function loadStock() {
  if (sk.data) { skInfo(); return; }
  if (sk.loading) return skPromise;
  skPromise = skLoad(); return skPromise;
}
async function skLoad() {
  sk.loading = true; $("skInfo").textContent = "読み込み中…";
  try { const res = await fetch("/api/inventory/stock"); const d = await res.json(); if (!res.ok) throw new Error(d.error || res.status); sk.data = d; }
  catch (e) { $("skInfo").textContent = "❌ 読み込めませんでした（" + e.message + "）"; sk.loading = false; return; }
  sk.loading = false; skInfo(); $("skQ").focus(); skLoadSold();
}
function skInfo() {
  const d = sk.data; if (!d) return;
  $("skInfo").textContent = `現在庫 ${d.total}台（${Number(d.month.slice(5))}月初 ${d.base}台 − 今月の販売で照合できた ${d.sold_matched}台 ＋ 今月の仕入れ ${d.bought}台）`;
}

// 入力中の候補：入力した文字を含む車種（先頭一致を先に、台数の多い順）
function skSuggest() {
  if (!sk.data) { loadStock().then(() => { if (sk.data) skSuggest(); }); return; }
  const d = sk.data, q = skKey($("skQ").value), box = $("skSug");
  sk.sel = null; sk.chartFor = null; $("skBody").innerHTML = ""; $("skChart").innerHTML = ""; $("skPricePanel").innerHTML = "";
  if (!d || !q) { box.hidden = true; sk.sug = []; return; }
  sk.sug = d.models.filter((m) => skKey(m.name).includes(q))
    .sort((a, b) => (skKey(b.name) === q) - (skKey(a.name) === q) || (skKey(b.name).startsWith(q)) - (skKey(a.name).startsWith(q)) || b.n - a.n).slice(0, 12);
  sk.on = 0;
  if (!sk.sug.length) { box.innerHTML = '<div style="color:#889;cursor:default">該当する車種がありません</div>'; box.hidden = false; return; }
  skDrawSug(); skShow(sk.sug[0]); // 入力中も、いちばん上の候補の在庫をすぐ下に出す
}
function skDrawSug() {
  const box = $("skSug");
  box.innerHTML = sk.sug.map((m, i) => `<div data-i="${i}" class="${i === sk.on ? "on" : ""}"><span>${h(m.name)}</span><b>${m.n}台</b></div>`).join("");
  box.hidden = false;
}
function skPick(i) {
  const m = sk.sug[i]; if (!m) return;
  $("skSug").hidden = true; $("skQ").value = m.name; skShow(m);
}
// ---- 売れた色（期間つき） ----
const skFrom = (months) => { const d = new Date(Date.now() + 9 * 3600e3); if (months === 0) d.setUTCDate(1); else { d.setUTCMonth(d.getUTCMonth() - months); } return d.toISOString().slice(0, 10); };
sk.sold = {};
async function skLoadSold() {
  const per = $("skPeriod").value, from = skFrom(Number(per));
  if (!sk.sold[per]) {
    try { const res = await fetch("/api/inventory/sold?from=" + from); const d = await res.json(); if (!res.ok) throw new Error(d.error || res.status); sk.sold[per] = d; }
    catch (e) { sk.sold[per] = { models: {}, total: 0, with_color: 0, from, err: e.message }; }
  }
  if (sk.sel) skShow(sk.sel);
}
function skShowGrid(m) {
  sk.sel = m;
  const sd = sk.sold[$("skPeriod").value], sm = sd && sd.models[m.name] || { n: 0, colors: {}, grades: {} };
  const stockC = new Map(), soldC = new Map(Object.entries(sm.colors));
  for (const g of m.grades) for (const [c, n] of g.colors) stockC.set(c, (stockC.get(c) || 0) + n);
  const all = new Set([...stockC.keys(), ...soldC.keys()]);
  const cols = [...all].sort((a, b) => ((soldC.get(b) || 0) - (soldC.get(a) || 0)) || ((stockC.get(b) || 0) - (stockC.get(a) || 0)));
  const gmap = new Map(m.grades.map((g) => [g.grade, g]));
  for (const k of Object.keys(sm.grades)) if (!gmap.has(k)) gmap.set(k, { grade: k, n: 0, colors: [] });
  const grades = [...gmap.values()].sort((a, b) => ((sm.grades[b.grade]?.n || 0) + b.n) - ((sm.grades[a.grade]?.n || 0) + a.n));
  const cnt = (g, c) => (g.colors.find((x) => x[0] === c) || [0, 0])[1];
  const sc = (g, c) => sm.grades[g.grade]?.colors[c] || 0;
  const cell = (n, so) => `<td class="${n ? "has" : "nil"}">${n || ""}${so ? `<span class="sk-sold">売${so}</span>` : ""}</td>`;
  const matrix = `<div style="overflow-x:auto"><table class="sk-tb sk-mx"><thead><tr><th>グレード</th><th>計</th>${cols.map((c) => `<th>${h(c)}</th>`).join("")}</tr></thead><tbody>${
    grades.map((g) => `<tr><td>${h(g.grade)}</td>${cell(g.n, sm.grades[g.grade]?.n || 0).replace("<td", "<td style=\"font-weight:700\"")}${cols.map((c) => cell(cnt(g, c), sc(g, c))).join("")}</tr>`).join("")}</tbody><tfoot><tr><td><b>計</b></td>${cell(m.n, sm.n)}${cols.map((c) => cell(stockC.get(c) || 0, soldC.get(c) || 0)).join("")}</tr></tfoot></table></div>`;
  const known = sm.n - (soldC.get("（色不明）") || 0), mx = Math.max(1, ...cols.map((c) => soldC.get(c) || 0));
  const bars = cols.filter((c) => c !== "（色不明）").slice(0, 10).map((c) => { const so = soldC.get(c) || 0, st = stockC.get(c) || 0;
    return `<tr><td style="white-space:nowrap">${h(c)}</td><td style="width:260px"><div class="sk-bar" style="width:${Math.round(so / mx * 100)}%"></div></td><td style="text-align:right"><b>${so}</b>台</td><td style="text-align:right">${known ? Math.round(so / known * 100) : 0}%</td><td style="text-align:right;white-space:nowrap">在庫 <b>${st}</b>台${so && !st ? ' <span class="sk-chip" style="background:#fde8e8;color:#b00">在庫なし</span>' : ""}</td></tr>`; }).join("");
  const per = $("skPeriod").selectedOptions[0].textContent;
  const soldBox = !sd ? `<div class="sk-sub">売れた色を読み込み中…</div>` : sd.err ? `<div class="sk-sub">❌ 売上を読み込めませんでした（${h(sd.err)}）</div>`
    : `<div class="sk-sub">売れた色（${h(per)}：${h(sd.from)}〜／${sm.n}台売れた${soldC.get("（色不明）") ? `、うち色不明 ${soldC.get("（色不明）")}台` : ""}）</div>${sm.n ? `<table class="sk-tb"><tbody>${bars}</tbody></table>` : '<div style="color:#667;font-size:13px">この期間の販売はありません</div>'}`;
  const yen = (v) => (v == null || v === "" ? "" : Number(v).toLocaleString());
  const list = `<div style="overflow-x:auto"><table class="sk-tb sk-ls"><thead><tr><th>仕入日</th><th>在庫番号</th><th>初年度</th><th>車名/グレード</th><th>ボディーカラー</th><th style="text-align:right">走行km</th><th style="text-align:right">予定価格</th><th>車台番号</th></tr></thead><tbody>${
    m.items.map((r) => `<tr data-sn="${h(r[1])}"><td>${h(r[0])}</td><td>${h(r[1])}</td><td>${h(r[2])}</td><td>${h(m.name)} : ${h(r[3])}${r[8] ? ' <span class="sk-chip" title="今月の仕入れ（仕入れ台帳）">仕入れ</span>' : ""}</td><td>${h(r[4])}</td><td style="text-align:right">${r[5] ?? ""}</td><td style="text-align:right">${yen(r[6])}</td><td>${h(r[7] || "")}</td></tr>`).join("")}</tbody></table></div>`;
  $("skBody").innerHTML = `<div class="sk-card"><h3>${h(m.name)}<b>${m.n}台</b><span style="font-size:11px;color:#667;margin-left:10px;font-weight:400">月初在庫 ${m.base}台${m.bought ? `・今月の仕入れ ${m.bought}台` : ""}</span></h3>
    ${soldBox}<div class="sk-sub" style="margin-top:12px">グレード × 色（大きい数字＝在庫、<span class="sk-sold" style="margin:0">売N</span>＝${h(per)}に売れた台数）</div>${matrix}</div>
    <div class="sk-card sk-pwrap"><div class="sk-sub">在庫の一覧（${m.items.length}台）</div><div class="sk-scroll">${list}</div></div>`;
}

// ---- 表示の切り替え：色×グレード ／ 価格変更と反響 ----
sk.view = "grid"; sk.ph = {};
function skShow(m) {
  if (!sk.sel || sk.sel.name !== m.name) { sk.car = null; $("skPricePanel").innerHTML = ""; }
  sk.sel = m;
  $("skBtnGrid").classList.toggle("on", sk.view === "grid"); $("skBtnPrice").classList.toggle("on", sk.view === "price");
  if (sk.view === "price") skShowPrice(m); else skShowGrid(m);
  skChart(m);
}
// 車種を入れたら、回転率と台粗利のグラフを出す（仕入れ台帳のマウスオーバーと同じもの）
async function skChart(m) {
  const box = $("skChart");
  if (sk.chartFor === m.name && box.innerHTML) return;
  sk.chartFor = m.name;
  box.innerHTML = '<div class="sk-card sk-pwrap"><div class="sk-sub">回転率と台粗利の推移を読み込み中…</div></div>';
  try { await ensureTvData(); } catch {}
  if (sk.sel !== m) return;
  const key = modelKeyC(m.name), mm = tvHistory && tvHistory.models[key], pts = mm ? modelPoints(key) : [];
  if (!pts.length) { box.innerHTML = `<div class="sk-card sk-pwrap"><div class="sk-sub">${h(m.name)}の回転率データがありません</div></div>`; return; }
  box.innerHTML = `<div class="sk-card sk-pwrap"><div class="sk-sub">${h(mm.name)}の回転率と台粗利の推移（仕入れ台帳のマウスオーバーと同じグラフ）</div><div style="max-width:760px">${dualChartSvg(pts, 760, 240)}</div></div>`;
}
function skSetView(v) { sk.view = v; if (sk.sel) skShow(sk.sel); else { $("skBtnGrid").classList.toggle("on", v === "grid"); $("skBtnPrice").classList.toggle("on", v === "price"); } }
$("skBody").addEventListener("click", (e) => { const t = e.target.closest("th[data-sk]"); if (!t || !sk.sel) return; const so = sk.sort || (sk.sort = { k: "since", dir: -1 }); if (so.k === t.dataset.sk) so.dir = -so.dir; else { so.k = t.dataset.sk; so.dir = ["sn", "grade", "color"].includes(so.k) ? 1 : -1; } skShowPrice(sk.sel); });

// ---- 個車を押すと、下に「価格変更」の入力が出る（いまは見た目だけのダミー） ----
function skPickCar(sn) {
  const m = sk.sel, box = $("skPricePanel"); if (!m || !sn) return;
  const r = m.items.find((x) => x[1] === sn); if (!r) return;
  sk.car = sn;
  document.querySelectorAll("#skBody tr[data-sn]").forEach((tr) => tr.classList.toggle("sk-picked", tr.dataset.sn === sn));
  const cur = r[6] != null ? Number(r[6]).toLocaleString() : "";
  box.innerHTML = `<div class="sk-card sk-pwrap sk-pp"><div class="sk-pp-t"><b>${h(m.name)}</b> ${h(r[3])}<span>${h(r[1])}・${h(r[4])}・${r[5] ?? ""}km</span></div>
    <div class="sk-pp-f"><label>車両価格<input id="skNewPrice" type="text" inputmode="numeric" placeholder="${cur ? "現在 " + cur : "例：1,490,000"}" autocomplete="off"><em>円</em></label>
    <button type="button" id="skPriceBtn">変更</button></div></div>`;
  box.scrollIntoView({ block: "nearest", behavior: "smooth" });
  $("skNewPrice").focus();
}
$("skBody").addEventListener("click", (e) => { if (e.target.closest("th")) return; const tr = e.target.closest("tr[data-sn]"); if (tr) skPickCar(tr.dataset.sn); });
$("skBtnGrid").addEventListener("click", () => skSetView("grid"));
$("skBtnPrice").addEventListener("click", () => skSetView("price"));
async function skShowPrice(m) {
  const name = m.name;
  if (!sk.ph[name]) {
    $("skBody").innerHTML = `<div class="sk-card"><div class="sk-sub">価格変更の履歴を読み込み中…</div></div>`;
    try { const res = await fetch("/api/inventory/pricehist?model=" + encodeURIComponent(name)); const d = await res.json(); if (!res.ok) throw new Error(d.error || res.status); sk.ph[name] = d; }
    catch (e) { $("skBody").innerHTML = `<div class="sk-card"><div class="sk-sub">❌ 読み込めませんでした（${h(e.message)}）</div></div>`; return; }
    if (sk.sel !== m || sk.view !== "price") return;
  }
  const d = sk.ph[name], by = new Map(d.cars.map((c) => [c.sn, c]));
  const yen = (v) => (v == null ? "" : Number(v).toLocaleString());
  const days = (a, b) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 864e5);
  const fromR = (t) => { const x = /^R(\d{2})-(\d{2})-(\d{2})$/.exec(t || ""); return x ? `${2018 + Number(x[1])}-${x[2]}-${x[3]}` : ""; };
  const mmdd = (t) => `${Number(t.slice(5, 7))}/${Number(t.slice(8, 10))}`;
  const rows = m.items.map((r) => {
    const c = by.get(r[1]) || { ev: [], cs: null };
    const buyD = fromR(r[0]), last = c.last || (c.ev.length ? c.ev[c.ev.length - 1].d : null);
    const since = last ? days(last, d.today) : null, stock = buyD ? days(buyD, d.today) : null;
    const hist = c.ev.length ? c.ev.map((e) => `${e.approx ? h(e.d.slice(0, 7).replace("-", "/") + "月初") : mmdd(e.d)} ${yen(e.from)}→${yen(e.to)}`).join("<br>") : '<span style="color:#889">変更なし</span>';
    const cut = c.ev.reduce((a, e) => a + (e.from - e.to), 0);
    return { r, c, buyD, last, since, stock, hist, cut };
  });
  const SV = { sn: (x) => x.r[1], grade: (x) => x.r[3], color: (x) => x.r[4], km: (x) => x.r[5], buy: (x) => x.c.buy?.price, first: (x) => x.c.first, now: (x) => x.c.now ?? x.r[6], cnt: (x) => x.c.ev.length, since: (x) => x.since ?? x.stock, v: (x) => x.c.cs ? x.c.cs.v / Math.max(1, x.c.cs.days) : null, va: (x) => x.c.cs?.after ? x.c.cs.after.v / Math.max(1, x.c.cs.after.days) : null, q: (x) => x.c.cs?.q, f: (x) => x.c.cs?.f };
  const so = sk.sort || (sk.sort = { k: "since", dir: -1 }), gv = SV[so.k];
  rows.sort((a, b) => { const x = gv(a), y = gv(b); if (x == null && y == null) return 0; if (x == null) return 1; if (y == null) return -1; return (typeof x === "string" ? x.localeCompare(y, "ja") : x - y) * so.dir; });
  const th = (k, label, right) => `<th data-sk="${k}" class="sk-sortable${so.k === k ? " on" : ""}" style="${right ? "text-align:right;" : ""}">${label}<i>${so.k === k ? (so.dir > 0 ? "▲" : "▼") : "⇅"}</i></th>`;
  const body = rows.map(({ r, c, buyD, last, since, stock, hist, cut }) => {
    const cs = c.cs, af = cs && cs.after;
    const na = '<td style="color:#aab;text-align:right">―</td>';
    const resp = cs ? `<td style="text-align:right"><b style="font-size:14px">${(cs.v / Math.max(1, cs.days)).toFixed(1)}</b><div class="sk-sm">${Number(cs.month.slice(5))}月 ${cs.days}日で計${cs.v}</div></td><td style="text-align:right">${af ? `<b style="font-size:14px">${(af.v / Math.max(1, af.days)).toFixed(1)}</b><div class="sk-sm">${af.days}日で計${af.v}</div>` : '<span style="color:#aab">―</span>'}</td><td style="text-align:right">${cs.q}</td><td style="text-align:right">${cs.f}</td>` : na + na + na + na;
    return `<tr data-sn="${h(r[1])}"><td>${h(r[1])}</td><td>${h(r[3])}</td><td>${h(r[4])}</td><td style="text-align:right">${r[5] ?? ""}</td>
      <td style="text-align:right">${c.buy ? yen(c.buy.price) + `<div class="sk-sm">${c.buy.src === "inv" ? "月初在庫" : "仕入れ台帳"}</div>` : '<span style="color:#aab">―</span>'}</td>
      <td style="text-align:right">${yen(c.first)}${c.first_m ? `<div class="sk-sm">${Number(c.first_m.slice(5))}月初</div>` : ""}</td>
      <td style="text-align:right"><b>${yen(c.now ?? r[6])}</b></td>
      <td style="text-align:right">${c.ev.length ? `${c.ev.length}回${cut > 0 ? `<div class="sk-sm" style="color:#c0392b">−${yen(cut)}</div>` : cut < 0 ? `<div class="sk-sm">+${yen(-cut)}</div>` : ""}` : "0回"}</td>
      <td style="text-align:right;white-space:nowrap">${last ? `<b>${since}日</b><div class="sk-sm">${h(last.length === 10 ? mmdd(last) : last)}</div>` : stock != null ? `<span style="color:#667">未変更</span><div class="sk-sm">仕入れから${stock}日</div>` : ""}</td>
      <td style="white-space:nowrap;font-size:12px">${hist}</td>${resp}</tr>`;
  }).join("");
  $("skBody").innerHTML = `<div class="sk-card sk-pwrap"><h3>${h(name)}<b>${m.n}台</b><span style="font-size:11px;color:#667;margin-left:10px;font-weight:400">価格変更・反響（変更からの日数が長い順）</span></h3>
    <div style="font-size:11.5px;color:#667;margin-bottom:6px">価格変更は、毎月の月初在庫の予定価格の比較（日付は月初）と、カーセンサー反響CSVの日ごとの掲載価格（日付が正確）から読み取っています。反響は車台末番3桁で在庫と結びつけた最新月のカーセンサー数値です。仕入価格は月初在庫の「仕入金額」を優先し、無いものは仕入れ台帳の落札価格です。</div>
    <div class="sk-scroll"><table class="sk-tb sk-ls sk-pr"><thead><tr>${th("sn", "在庫番号")}${th("grade", "グレード")}${th("color", "色")}${th("km", "走行km", 1)}${th("buy", "仕入価格", 1)}${th("first", "最初の価格", 1)}${th("now", "現在価格", 1)}${th("cnt", "変更", 1)}${th("since", "変更から", 1)}<th>変更履歴</th>${th("v", "閲覧数（1日平均）<br><span class=\"sk-sm\">カーセンサー・当月</span>", 1)}${th("va", "変更後の閲覧数<br><span class=\"sk-sm\">（1日平均）</span>", 1)}${th("q", "問合せ", 1)}${th("f", "お気に入り<br><span class=\"sk-sm\">登録数</span>", 1)}</tr></thead><tbody>${body}</tbody></table></div></div>`;
}
$("skPeriod").addEventListener("change", skLoadSold);
$("skQ").addEventListener("input", skSuggest);
$("skQ").addEventListener("focus", () => { if (!sk.sel && $("skQ").value) skSuggest(); });
$("skQ").addEventListener("keydown", (e) => {
  if ($("skSug").hidden || !sk.sug.length) { if (e.key === "Enter" && sk.sug.length) skPick(0); return; }
  if (e.key === "ArrowDown") { sk.on = (sk.on + 1) % sk.sug.length; skDrawSug(); skShow(sk.sug[sk.on]); e.preventDefault(); }
  else if (e.key === "ArrowUp") { sk.on = (sk.on - 1 + sk.sug.length) % sk.sug.length; skDrawSug(); skShow(sk.sug[sk.on]); e.preventDefault(); }
  else if (e.key === "Enter") { skPick(sk.on); e.preventDefault(); }
  else if (e.key === "Escape") $("skSug").hidden = true;
});
$("skSug").addEventListener("mouseover", (e) => { const r = e.target.closest("div[data-i]"); if (r && sk.sug[r.dataset.i] && sk.sel !== sk.sug[r.dataset.i]) skShow(sk.sug[r.dataset.i]); });
$("skSug").addEventListener("mousedown", (e) => { const r = e.target.closest("div[data-i]"); if (r) { e.preventDefault(); skPick(Number(r.dataset.i)); } });
document.addEventListener("click", (e) => { if (!e.target.closest(".sk-search")) $("skSug").hidden = true; });

// ページを開き直したとき（#stock のまま）でも、すぐ読み込む
if (!document.getElementById("tab-stock").hidden || location.hash === "#stock") loadStock();
