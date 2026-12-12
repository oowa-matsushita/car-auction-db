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
  try { const res = await fetch("/api/inventory/stock?push=1"); const d = await res.json(); if (!res.ok) throw new Error(d.error || res.status); skGroupStockColors(d); sk.data = d; }
  catch (e) { $("skInfo").textContent = "❌ 読み込めませんでした（" + e.message + "）"; sk.loading = false; return; }
  sk.loading = false; skInfo(); skMakers(); $("skQ").focus(); skLoadSold();
}
function skInfo() {
  const d = sk.data; if (!d) return;
  $("skInfo").textContent = `現在庫 ${d.total}台（${Number(d.month.slice(5))}月初 ${d.base}台 − 今月の販売で照合できた ${d.sold_matched}台 ＋ 今月の仕入れ ${d.bought}台）`;
}

// メーカー → 車種の選択
const skMkName = (m) => String(m.maker || "").trim() || "（メーカー不明）";
const SK_MK = ["トヨタ", "日産", "ホンダ", "マツダ", "スバル", "スズキ", "三菱", "ダイハツ", "三菱ふそう"]; // 在庫管理システムのメーカー順
const skMkRank = (k) => { const n = String(k).normalize("NFKC"), i = SK_MK.indexOf(n === "ニッサン" ? "日産" : n); return i < 0 ? 99 : i; };
function skMakers() {
  const c = new Map(); for (const m of sk.data.models) c.set(skMkName(m), (c.get(skMkName(m)) || 0) + m.n);
  $("skMk").innerHTML = '<option value="">メーカー</option>' + [...c].sort((a, b) => skMkRank(a[0]) - skMkRank(b[0]) || b[1] - a[1]).map(([k, n]) => `<option value="${h(k)}">${h(k)}（${n}台）</option>`).join("");
}
$("skMk").addEventListener("change", () => {
  const k = $("skMk").value, md = $("skMd");
  md.innerHTML = '<option value="">車種</option>'; md.disabled = !k;
  if (!k || !sk.data) return;
  md.innerHTML += sk.data.models.filter((m) => skMkName(m) === k).sort((a, b) => skGc(a.name, b.name)).map((m) => `<option value="${h(m.name)}">${h(m.name)}（${m.n}台）</option>`).join("");
  md.focus();
});
$("skMd").addEventListener("change", () => {
  const m = sk.data && sk.data.models.find((x) => x.name === $("skMd").value); if (!m) return;
  $("skSug").hidden = true; $("skQ").value = m.name; skShow(m);
});
// 入力中の候補：入力した文字を含む車種（先頭一致を先に、台数の多い順）
function skSuggest() {
  if (!sk.data) { loadStock().then(() => { if (sk.data) skSuggest(); }); return; }
  const d = sk.data, q = skKey($("skQ").value), box = $("skSug");
  sk.sel = null; sk.chartFor = null; $("skBody").innerHTML = ""; $("skChart").innerHTML = ""; $("skPricePanel").innerHTML = ""; $("skSimilar").innerHTML = "";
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
    try { const res = await fetch("/api/inventory/sold?from=" + from); const d = await res.json(); if (!res.ok) throw new Error(d.error || res.status); skGroupSoldColors(d); sk.sold[per] = d; }
    catch (e) { sk.sold[per] = { models: {}, total: 0, with_color: 0, from, err: e.message }; }
  }
  if (sk.sel) skShow(sk.sel);
}
// 4WDと書いてあるグレードは、表の下にまとめる（上＝4WD以外、下＝4WD）。行にクラスを付ける
const skGc = (a, b) => String(a).normalize("NFKC").localeCompare(String(b).normalize("NFKC"), "ja", { numeric: true }); // ABC → あいうえお順
// 「計」の見出しを押すと、計の多い順⇄少ない順に並べ替える（0＝グレード順）。同じ数のときはグレード順
sk.tdir = 0;
const skCmp = (key, nm) => (a, b) => (sk.tdir ? (key(a) - key(b)) * sk.tdir : 0) || skGc(nm(a), nm(b));
const skTh = (label) => `<th data-tsort="1" style="cursor:pointer" title="押すと多い順・少ない順が入れ替わります">${label}${sk.tdir > 0 ? "▲" : sk.tdir < 0 ? "▼" : "⇅"}</th>`;
const skIs4 = (t) => /4WD/i.test(String(t || ""));
const skPart = (a, f) => [...a.filter((x) => !skIs4(f(x))), ...a.filter((x) => skIs4(f(x)))];
const skTr = (a, i, f) => `<tr${skIs4(f(a[i])) ? ` class="w4${i === 0 || !skIs4(f(a[i - 1])) ? " w4f" : ""}"` : ""}>`;
// 「計」の列だけ色を変える
function skTotCol() { for (const t of document.querySelectorAll("#skBody .sk-mx")) for (const tr of t.rows) { const c = tr.cells[1]; if (c) c.classList.add("tot"); } }
// 在庫と売れ台数の表示切り替え（色×グレード・年式×グレード共通）と、数が多いほど濃い色
sk.cm = "both"; sk.hm = { st: 1, so: 1 };
function skCellHtml(n, so, bold) {
  const m = sk.cm, a = (v, mx) => Math.min(0.55, 0.08 + 0.47 * v / Math.max(1, mx));
  const showSt = m !== "sold", showSo = m !== "stock";
  const bg = m === "sold" ? (so ? `background:rgba(240,161,58,${a(so, sk.hm.so)})` : "") : (n ? `background:rgba(16,184,196,${a(n, sk.hm.st)})` : "");
  const st = bold ? "font-weight:700;" : "";
  const inner = (showSt && n ? `<b class="sk-n">${n}</b>` : "") + (showSo && so ? `<span class="sk-soldi${m === "sold" ? " only" : ""}">${m === "sold" ? so : "売" + so}</span>` : "");
  return `<td class="${(showSt ? n : so) ? "has" : "nil"}" style="${st}${bg}">${inner}</td>`;
}
const skCmBar = () => `<div class="sk-cm">表示：${[["both", "在庫＋売れ"], ["stock", "在庫だけ"], ["sold", "売れだけ"]].map(([k, l]) => `<button data-cm="${k}" class="${sk.cm === k ? "on" : ""}">${l}</button>`).join("")}<span class="sk-cm-n">　色の濃さ＝台数の多さ</span></div>`;
$("skBody").addEventListener("click", (e) => { if (e.target.closest("th[data-tsort]") && sk.sel) { sk.tdir = sk.tdir < 0 ? 1 : -1; skShow(sk.sel); return; } const b = e.target.closest("[data-cm]"); if (!b) return; sk.cm = b.dataset.cm; if (sk.sel) skShow(sk.sel); });
function skShowGrid(m) {
  sk.sel = m;
  const sd = sk.sold[$("skPeriod").value], sm = sd && sd.models[m.name] || { n: 0, colors: {}, grades: {} };
  const stockC = new Map(), soldC = new Map(Object.entries(sm.colors));
  for (const g of m.grades) for (const [c, n] of g.colors) stockC.set(c, (stockC.get(c) || 0) + n);
  const all = new Set([...stockC.keys(), ...soldC.keys()]);
  const cols = [...all].sort((a, b) => ((soldC.get(b) || 0) - (soldC.get(a) || 0)) || ((stockC.get(b) || 0) - (stockC.get(a) || 0)));
  const gmap = new Map(m.grades.map((g) => [g.grade, g]));
  for (const k of Object.keys(sm.grades)) if (!gmap.has(k)) gmap.set(k, { grade: k, n: 0, colors: [] });
  const grades = skPart([...gmap.values()].sort(skCmp((g) => (sk.cm === "sold" ? 0 : g.n) + (sm.grades[g.grade]?.n || 0) / 1e4, (g) => g.grade)), (g) => g.grade);
  const cnt = (g, c) => (g.colors.find((x) => x[0] === c) || [0, 0])[1];
  const sc = (g, c) => sm.grades[g.grade]?.colors[c] || 0;
  sk.hm = { st: Math.max(1, ...grades.flatMap((g) => cols.map((c) => cnt(g, c)))), so: Math.max(1, ...grades.flatMap((g) => cols.map((c) => sc(g, c)))) };
  const cell = (n, so) => skCellHtml(n, so, false);
  const matrix = `<div style="overflow-x:auto"><table class="sk-tb sk-mx"><thead><tr><th>グレード</th>${skTh("計")}${cols.map((c) => `<th>${h(c)}</th>`).join("")}</tr></thead><tbody>${
    grades.map((g, i) => `${skTr(grades, i, (x) => x.grade)}<td>${h(g.grade)}</td>${skCellHtml(g.n, sm.grades[g.grade]?.n || 0, true)}${cols.map((c) => cell(cnt(g, c), sc(g, c))).join("")}</tr>`).join("")}</tbody><tfoot><tr><td><b>計</b></td>${cell(m.n, sm.n)}${cols.map((c) => cell(stockC.get(c) || 0, soldC.get(c) || 0)).join("")}</tr></tfoot></table></div>`;
  const known = sm.n - (soldC.get("（色不明）") || 0), mx = Math.max(1, ...cols.map((c) => soldC.get(c) || 0));
  const bars = cols.filter((c) => c !== "（色不明）").slice(0, 10).map((c) => { const so = soldC.get(c) || 0, st = stockC.get(c) || 0;
    return `<tr><td style="white-space:nowrap">${h(c)}</td><td style="width:260px"><div class="sk-bar" style="width:${Math.round(so / mx * 100)}%"></div></td><td style="text-align:right"><b>${so}</b>台</td><td style="text-align:right">${known ? Math.round(so / known * 100) : 0}%</td><td style="text-align:right;white-space:nowrap">在庫 <b>${st}</b>台${so && !st ? ' <span class="sk-chip" style="background:#fde8e8;color:#b00">在庫なし</span>' : ""}</td></tr>`; }).join("");
  const per = $("skPeriod").selectedOptions[0].textContent;
  const soldBox = !sd ? `<div class="sk-sub">売れた色を読み込み中…</div>` : sd.err ? `<div class="sk-sub">❌ 売上を読み込めませんでした（${h(sd.err)}）</div>`
    : `<div class="sk-sub">売れた色（${h(per)}：${h(sd.from)}〜／${sm.n}台売れた${soldC.get("（色不明）") ? `、うち色不明 ${soldC.get("（色不明）")}台` : ""}）　<span style="font-weight:400;color:#667">％＝売れた台数のうち、その色の割合（色が分かる販売だけで計算）</span></div>${sm.n ? `<table class="sk-tb sk-bars"><tbody>${bars}</tbody></table>` : '<div style="color:#667;font-size:13px">この期間の販売はありません</div>'}`;
  const yen = (v) => (v == null || v === "" ? "" : Number(v).toLocaleString());
  const list = `<div style="overflow-x:auto"><table class="sk-tb sk-ls"><thead><tr><th>仕入日</th><th>在庫番号</th><th>初年度</th><th>車名/グレード</th><th>ボディーカラー</th><th style="text-align:right">走行km</th><th style="text-align:right">予定価格</th><th>車台番号</th></tr></thead><tbody>${
    m.items.map((r) => `<tr data-sn="${h(r[1])}"><td>${h(r[0])}</td><td>${h(r[1])}</td><td>${h(r[2])}</td><td>${h(m.name)} : ${h(r[3])}${r[8] ? ' <span class="sk-chip" title="今月の仕入れ（仕入れ台帳）">仕入れ</span>' : ""}</td><td>${h(r[4])}</td><td style="text-align:right">${r[5] ?? ""}</td><td style="text-align:right">${yen(r[6])}</td><td>${h(r[7] || "")}</td></tr>`).join("")}</tbody></table></div>`;
  $("skBody").innerHTML = `<div class="sk-card"><h3>${h(m.name)}<b>${m.n}台</b><span style="font-size:11px;color:#667;margin-left:10px;font-weight:400">月初在庫 ${m.base}台${m.bought ? `・今月の仕入れ ${m.bought}台` : ""}</span></h3>
    ${soldBox}<div class="sk-sub" style="margin-top:12px">グレード × 色（大きい数字＝在庫、<span class="sk-soldi" style="margin:0">売N</span>＝${h(per)}に売れた台数）</div>${skCmBar()}${matrix}</div>
    <div class="sk-card sk-pwrap"><div class="sk-sub">在庫の一覧（${m.items.length}台）</div><div class="sk-scroll">${list}</div></div>`;
  skTotCol();
}


// ---- 年式×グレード（在庫のみ） ----
const skYr = (t) => { const x = /^([RHS])(\d{2})/.exec(t || ""); return x ? `${x[1]}${Number(x[2])}` : "不明"; };
function skShowYear(m) {
  sk.sel = m;
  const sd = sk.sold[$("skPeriod").value], sm = sd && sd.models[m.name] || { n: 0, colors: {}, grades: {} };
  const per = $("skPeriod").selectedOptions[0].textContent;
  const era = (y) => y === "不明" ? 0 : ({ R: 2018, H: 1988, S: 1925 }[y[0]] + Number(y.slice(1)));
  const gs = new Map(), sy = new Map();
  const ent = (g) => gs.get(g) || gs.set(g, { st: {}, so: {} }).get(g);
  for (const r of m.items) { const y = skYr(r[2]), e = ent(r[3] || "（不明）"); e.st[y] = (e.st[y] || 0) + 1; }
  for (const [g, o] of Object.entries(sm.grades)) for (const [y, n] of Object.entries(o.years || {})) { const e = ent(g); e.so[y] = (e.so[y] || 0) + n; }
  const yrs = [...new Set([...gs.values()].flatMap((e) => [...Object.keys(e.st), ...Object.keys(e.so)]))].sort((a, b) => era(b) - era(a));
  const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);
  const rows = [...gs.entries()].map(([g, e]) => [g, e, sum(e.st), sum(e.so)]).sort(skCmp((r) => (sk.cm === "sold" ? 0 : r[2]) + r[3] / 1e4, (r) => r[0]));
  const rowsP = skPart(rows, (r) => r[0]);
  const tot = (k, y) => rows.reduce((a, r) => a + (r[1][k][y] || 0), 0);
  sk.hm = { st: Math.max(1, ...rows.flatMap((r) => yrs.map((y) => r[1].st[y] || 0))), so: Math.max(1, ...rows.flatMap((r) => yrs.map((y) => r[1].so[y] || 0))) };
  const cell = (n, so, b) => skCellHtml(n, so, !!b);
  const note = !sd ? "売れた台数を読み込み中…" : sd.err ? "❌ 売上を読み込めませんでした（" + h(sd.err) + "）" : "";
  $("skBody").innerHTML = `<div class="sk-card"><h3>${h(m.name)}<b>${m.n}台</b></h3><div class="sk-sub">年式（初年度登録）× グレード　大きい数字＝在庫、<span class="sk-soldi" style="margin:0">売N</span>＝${h(per)}に売れた台数　${note}<br><span style="font-weight:400;color:#667">売れた車の年式は、車台番号・走行距離（±300km）で在庫・仕入れ台帳から照合。照合できないものは「不明」</span></div>
    ${skCmBar()}<div style="overflow-x:auto"><table class="sk-tb sk-mx"><thead><tr><th>グレード</th>${skTh("計")}${yrs.map((y) => `<th>${y === "不明" ? y : y + "年"}</th>`).join("")}</tr></thead><tbody>${
    rowsP.map((r, i) => `${skTr(rowsP, i, (x) => x[0])}<td>${h(r[0])}</td>${cell(r[2], r[3], 1)}${yrs.map((y) => cell(r[1].st[y] || 0, r[1].so[y] || 0)).join("")}</tr>`).join("")}</tbody><tfoot><tr><td><b>計</b></td>${cell(m.items.length, sm.n, 1)}${yrs.map((y) => cell(tot("st", y), tot("so", y), 1)).join("")}</tr></tfoot></table></div></div>`;
  skTotCol();
}
// ---- グレードの回転率 ----
function skShowTurn(m) {
  sk.sel = m;
  const sd = sk.sold[$("skPeriod").value], sm = sd && sd.models[m.name] || { n: 0, colors: {}, grades: {} };
  const per = $("skPeriod").selectedOptions[0].textContent, pv = Number($("skPeriod").value);
  const months = pv === 0 ? Math.max(1, new Date(Date.now() + 9 * 3600e3).getUTCDate()) / 30 : pv;
  const gm = new Map(m.grades.map((g) => [g.grade, g.n]));
  for (const k of Object.keys(sm.grades)) if (!gm.has(k)) gm.set(k, 0);
  const rows = [...gm.entries()].map(([g, st]) => { const so = sm.grades[g]?.n || 0, mo = so / months; return { g, st, so, mo, mm: mo > 0 ? st / mo : null, rt: st + so ? so / (st + so) : 0 }; })
    .sort(skCmp((r) => r.st, (r) => r.g));
  const rowsP = skPart(rows, (r) => r.g);
  const body = !sd ? "売れた台数を読み込み中…" : sd.err ? "❌ 売上を読み込めませんでした（" + h(sd.err) + "）" : "";
  const mmTxt = (r) => r.mm == null ? (r.st ? "売れず" : "") : r.mm.toFixed(1) + "か月";
  const mmCls = (r) => r.mm == null ? (r.st ? "color:#c0392b;font-weight:700" : "") : r.mm > 3 ? "color:#c0392b;font-weight:700" : r.mm <= 1.5 ? "color:#1a7f37;font-weight:700" : "";
  $("skBody").innerHTML = `<div class="sk-card"><h3>${h(m.name)}<b>${m.n}台</b></h3><div class="sk-sub">グレードごとの回転率（売れた台数の期間：${h(per)}）${body}<br><span style="font-weight:400;color:#667">在庫月数＝いまの在庫 ÷ 月あたり売れ台数（小さいほど回転が早い）／ 回転率＝売れ ÷（売れ＋在庫）</span></div>
    <div style="overflow-x:auto"><table class="sk-tb sk-mx"><thead><tr><th>グレード</th>${skTh("在庫")}<th>売れ</th><th>月あたり</th><th>在庫月数</th><th>回転率</th></tr></thead><tbody>${
    rowsP.map((r, i) => `${skTr(rowsP, i, (x) => x.g)}<td>${h(r.g)}</td><td class="${r.st ? "has" : "nil"}">${r.st || ""}</td><td class="${r.so ? "has" : "nil"}">${r.so || ""}</td><td>${r.mo ? r.mo.toFixed(1) : ""}</td><td style="${mmCls(r)}">${mmTxt(r)}</td><td>${r.st + r.so ? Math.round(r.rt * 100) + "%" : ""}</td></tr>`).join("")}</tbody></table></div></div>`;
}
// ---- 売れた日数（仕入れから契約までの平均日数）：グレード × 色 ----
// 仕入れ日は在庫番号から読む（Z26-1101-60 → 2026年11月1日）。短いほど早く売れた
function skShowDays(m) {
  sk.sel = m;
  const sd = sk.sold[$("skPeriod").value], sm = sd && sd.models[m.name] || { n: 0, colors: {}, grades: {}, dn: 0, dsum: 0 };
  const per = $("skPeriod").selectedOptions[0].textContent;
  const gs = Object.entries(sm.grades).filter(([, g]) => g.d && g.d.n).map(([k, g]) => ({ grade: k, d: g.d }));
  const colT = new Map();
  for (const g of gs) for (const [c, [n, sum]] of Object.entries(g.d.cols)) { const t = colT.get(c) || [0, 0]; t[0] += n; t[1] += sum; colT.set(c, t); }
  const cols = [...colT.keys()].sort((a, b) => colT.get(b)[0] - colT.get(a)[0] || skGc(a, b));
  const grades = skPart(gs.sort(skCmp((g) => g.d.sum / g.d.n, (g) => g.grade)), (g) => g.grade);
  const avg = (n, sum) => sum / n;
  const all = [...gs.map((g) => avg(g.d.n, g.d.sum)), ...[...colT.values()].map(([n, s]) => avg(n, s))];
  const lo = Math.min(...all, 1e9), hi = Math.max(...all, 0);
  const heat = (v) => { const t = hi > lo ? (v - lo) / (hi - lo) : 0; return `background:rgba(${Math.round(16 + 224 * t)},${Math.round(184 - 23 * t)},${Math.round(196 - 138 * t)},.28)`; };
  const cell = (n, sum, bold) => n ? `<td style="${bold ? "font-weight:700;" : ""}${heat(avg(n, sum))}"><b class="sk-n" title="${Math.round(avg(n, sum))}日">${(avg(n, sum) / 30).toFixed(1)}ヶ月</b><span class="sk-soldi">${n}台</span></td>` : `<td class="nil"></td>`;
  const body = !sd ? `<div class="sk-sub">売上を読み込み中…</div>` : sd.err ? `<div class="sk-sub">❌ 売上を読み込めませんでした（${h(sd.err)}）</div>` : !gs.length ? `<div class="sk-sub">この期間に売れた車で、仕入れ日（在庫番号）が分かるものがありません</div>`
    : `<div style="overflow-x:auto"><table class="sk-tb sk-mx"><thead><tr><th>グレード</th>${skTh("計")}${cols.map((c) => `<th>${h(c)}</th>`).join("")}</tr></thead><tbody>${
      grades.map((g, i) => `${skTr(grades, i, (x) => x.grade)}<td>${h(g.grade)}</td>${cell(g.d.n, g.d.sum, true)}${cols.map((c) => { const k = g.d.cols[c]; return k ? cell(k[0], k[1], false) : `<td class="nil"></td>`; }).join("")}</tr>`).join("")}
      <tr class="tot"><td><b>色ごとの計</b></td>${cell(sm.dn, sm.dsum, true)}${cols.map((c) => cell(colT.get(c)[0], colT.get(c)[1], true)).join("")}</tr></tbody></table></div>`;
  $("skBody").innerHTML = `<div class="sk-card"><h3>${h(m.name)}<b>${m.n}台</b></h3>
    <div class="sk-sub">売れた日数（仕入れ → 契約まで）　${h(per)}に売れた ${sm.n}台のうち、仕入れ日が分かる ${sm.dn || 0}台の平均<br><span style="font-weight:400;color:#667">仕入れ日は在庫番号から読んでいます（Z26-1101-60 → 2026年11月1日）。大きい数字＝平均ヶ月数（30日＝1ヶ月、マウスを乗せると日数）、小さい字＝台数。短い（青）ほど早く売れ、長い（オレンジ）ほど時間がかかっています。在庫番号の無い売上は入りません。</span></div>${body}</div>`;
  skTotCol();
}

// ---- 表示の切り替え：色×グレード ／ 価格変更と反響 ----
sk.view = "grid"; sk.ph = {};
// 初年度「R08-07」→「R8.07」（令和8年7月）
const skFr = (t) => { const x = /^([RHS])(\d{2})-(\d{2})/.exec(t || ""); return x ? `${x[1]}${Number(x[2])}.${x[3]}` : h(t || ""); };
const skBtns = () => { for (const [b, v] of [["skBtnGrid", "grid"], ["skBtnPrice", "price"], ["skBtnYear", "year"], ["skBtnTurn", "turn"], ["skBtnDays", "days"]]) $(b).classList.toggle("on", sk.view === v); };
function skShow(m) {
  if (!sk.sel || sk.sel.name !== m.name) { sk.car = null; $("skPricePanel").innerHTML = ""; $("skSimilar").innerHTML = ""; }
  sk.sel = m;
  skBtns();
  if (sk.view === "price") skShowPrice(m); else { if (sk.view === "year") skShowYear(m); else if (sk.view === "turn") skShowTurn(m); else if (sk.view === "days") skShowDays(m); else skShowGrid(m); $("skSimilar").innerHTML = ""; }
  skChart(m);
}
// 車種を入れたら、回転率と台粗利のグラフを出す（仕入れ台帳のマウスオーバーと同じもの）
// 東海4県の掲載数と落品数（カーセンサーの全掲載クロール＋サイトマップの差分から）
// 東海4県の指標：売れ行き・競合の数・仕入れの動きを、ひと目で分かるカードで出す（判定はトラッカー側）
function skPsGauge(d) {
  const g = d.gauge; if (!g) return "";
  const days = g.trend.days, md = (n) => { const x = new Date(Date.now() + 9 * 36e5 - n * 864e5); return (x.getUTCMonth() + 1) + "/" + x.getUTCDate(); };
  const pos = (rank, n) => Math.round((1 - (rank - 0.5) / n) * 100); // 上位ほど右
  const bar = () => "";
  const W = { hi: ["sk-gc-hi", "よく売れている"], mid: ["sk-gc-mid", "ふつう"], lo: ["sk-gc-lo", "売れ行きが鈍い"] }[g.sell.pos];
  const R = { hi: ["sk-gc-hi", "競合が多い"], mid: ["sk-gc-mid", "ふつう"], lo: ["sk-gc-lo", "競合が少ない"] }[g.rivals.pos];
  const T = days < 1 ? ["sk-gc-mid", "集計中"] : { hi: ["sk-gc-hi", "競合が仕入れを増やしている"], mid: ["sk-gc-mid", "ふつう"], lo: ["sk-gc-lo", "仕入れは減っている"] }[g.trend.pos];
  const row = (title, c, main, sub, bars) => `<div class="sk-grow"><div class="sk-gh"><span class="sk-gq">${title}</span><span class="sk-gv ${c[0]}">${c[1]}</span></div><div class="sk-gm">${main}<span class="sk-gsub">${sub}</span></div>${bars || ""}</div>`;
  return `<div class="sk-gwrap">
    ${row("売れ行き", W, `落品率 <b>${g.sell.rate_pct}%</b>`, `平均${g.sell.all_rate_pct}%・${g.sell.of}車種中${g.sell.rank}位`, bar(g.sell.rank, g.sell.of))}
    ${row("競合の数", R, `掲載 <b>${g.rivals.live.toLocaleString()}台</b>`, `${g.rivals.of}車種中${g.rivals.rank}位`, bar(g.rivals.rank, g.rivals.of))}
    ${row("仕入れの動き", T, days < 1 ? "集計中" : `新規 <b>${g.trend.arrivals}台</b>`, days < 1 ? "" : `${md(days)}〜${md(1)}・平均の${g.trend.ratio == null ? "―" : g.trend.ratio}倍${days < 6 ? "（参考値）" : ""}`)}
  </div><div class="sk-gsum">総合：<b>${g.summary}</b></div>`;
}
async function skPrefStats(m) {
  const box = $("skPs"); if (!box) return;
  try {
    const res = await fetch("/tracker/api/prefstats?model=" + encodeURIComponent(m.name)); const d = await res.json(); if (!res.ok) throw new Error(d.error || res.status);
    if (!sk.sel || sk.sel.name !== m.name || !$("skPs")) return;
    const N = { aichi: "愛知", shizuoka: "静岡", kanagawa: "神奈川", gifu: "岐阜" }, f = (v) => Number(v).toLocaleString();
    const sum = (o, k) => d.prefs.reduce((a, p) => a + o[p][k], 0);
    const rate = (o) => { const n = o.live + o.rem7; return n ? (o.rem7 / n * 100).toFixed(1) + "%" : "―"; };
    const row = (label, b) => `<tr><td>${label}</td><td class="sk-ps-m">${f(b.live)}</td><td class="sk-ps-m">${f(b.rem7)}</td><td class="sk-ps-m">${rate(b)}</td></tr>`;
    const tot = (o) => ({ live: sum(o, "live"), rem7: sum(o, "rem7") });
    const mine = d.mine || Object.fromEntries(d.prefs.map((p) => [p, { live: 0, rem7: 0 }]));
    const nat = d.nation && d.nation[0];
    box.innerHTML = `<details class="sk-fold"><summary>${h(m.name)}の東海4県の掲載数と落品数</summary><table class="sk-ps-t"><thead><tr><th></th><th>掲載</th><th>落品<i>7日</i></th><th>落品率</th></tr></thead><tbody>${d.prefs.map((p) => row(N[p], mine[p])).join("")}</tbody><tfoot>${row("東海計", tot(mine))}</tfoot></table>
      ${skPsGauge(d)}
      <button type="button" class="sk-q" onclick="this.nextElementSibling.classList.toggle('on')" title="数字の見かた">？ 数字の見かた</button>
      <div class="sk-sm sk-qn">落品率＝落品÷（掲載＋落品）。落品はカーセンサーの掲載から消えた台数（直近7日）。静岡・神奈川・岐阜は取り込み直後のため、落品は明日以降の更新から増えていきます。${nat ? `全国は ${nat.day.slice(5)} 時点で掲載 ${f(nat.total)}台、この日の落品 ${f(nat.gone)}台。` : ""}</div></details>`;
  } catch (e) { box.textContent = "❌ 集計できませんでした（" + e.message + "）"; }
}
async function skChart(m) {
  const box = $("skChart");
  if (sk.chartFor === m.name && box.innerHTML) return;
  sk.chartFor = m.name;
  box.innerHTML = '<div class="sk-card sk-pwrap"><div class="sk-sub">回転率と台粗利の推移を読み込み中…</div></div>';
  try { await ensureTvData(); } catch {}
  if (!sk.sel || sk.sel.name !== m.name) return;
  const key = modelKeyC(m.name), mm = tvHistory && tvHistory.models[key], pts = mm ? modelPoints(key) : [];
  if (!pts.length) { box.innerHTML = `<div class="sk-card sk-pwrap"><div class="sk-sub">${h(m.name)}の回転率データがありません</div></div>`; return; }
  const last = [...pts].reverse().find((x) => x.rate != null || x.sold) || pts[pts.length - 1];
  const w = last ? weatherOf(last) : null, fc = tvForecast && last && tvForecast.month === last.month && last.rate != null ? last.rate * tvForecast.factor : null;
  const fcw = fc != null ? weatherOf({ ...last, rate: fc }) : null;
  const wx = `<div class="sk-wx"><div class="sk-wx-t">回転率の天気</div>
    <div class="sk-wx-big ${w && w.label === "台風" ? "wx-red" : ""}"><span>${w ? w.icon : "－"}</span><b>${w ? w.label : "判定なし"}</b></div>
    <div class="sk-wx-n">${last ? monthLabel(last.month) + (fc != null ? "（途中）" : "") : ""}　回転率 <b>${last ? pct(last.rate) : "—"}</b>${fc != null ? `<br>着地予想 <b>${pct(fc)}</b>${fcw ? " " + fcw.icon + fcw.label : ""}` : ""}<br>台粗利 <b>${last ? man1(last.gross_avg) : "—"}</b>　月初在庫 ${last?.opening ?? 0}台・販売 ${last?.sold ?? 0}台</div>
    <div class="sk-wx-m">${pts.map((x) => { const y = weatherOf(x); return `<div title="${h(monthLabel(x.month))} 回転率 ${pct(x.rate)}"><span>${y ? y.icon : "－"}</span><i>${Number(x.month.slice(5))}月</i></div>`; }).join("")}</div></div>`;
  box.innerHTML = `<div class="sk-card sk-pwrap"><div class="sk-sub">${h(mm.name)}の回転率と台粗利の推移（仕入れ台帳のマウスオーバーと同じグラフ）</div><div class="sk-chart-row"><div class="sk-chart-l"><div class="sk-chart-g">${dualChartSvg(pts, 400, 170)}</div>${wx}</div><div class="sk-ps" id="skPs">掲載数と落品数を集計中…</div></div></div>`;
  skPrefStats(m);
}
function skSetView(v) { sk.view = v; if (sk.sel) skShow(sk.sel); else skBtns(); }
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
  if (sk.view !== "price") { $("skSimilar").innerHTML = ""; $("skNewPrice").focus({ preventScroll: true }); return; } // 色×グレードの画面では、似た車両は出さない
  skSimilar(r);
  const tb = $("skBody").querySelector(".sk-card:last-of-type") || $("skBody"); tb.scrollIntoView({ block: "start", behavior: "smooth" }); // 上に自店の表、下にカーセンサーの表が同時に見える位置へ
  $("skNewPrice").focus({ preventScroll: true });
}

// ---- 地域の似た車両（カーセンサー掲載）を価格順に並べる ----
sk.sim = { pref: "shizuoka", ydiff: 1, kmw: "auto", gradeOnly: false, norepair: true, color: "" };
// 色の系統（カーセンサーの色名も、この車の色名も、同じ系統にまとめる）
const SK_COLORS = [["白", ["白", "ホワイト", "パール"]], ["黒", ["黒", "ブラック"]], ["グレー・シルバー", ["灰", "グレー", "ガンメタ", "銀", "シルバー", "チタン"]], ["赤", ["赤", "レッド", "ワイン", "ボルドー", "マルーン"]], ["青", ["青", "ブルー", "紺", "ネイビー", "水色", "ターコイズ"]], ["緑", ["緑", "グリーン", "カーキ"]], ["黄", ["黄", "イエロー"]], ["茶・ベージュ", ["茶", "ブラウン", "ベージュ", "ゴールド", "金", "アイボリー", "クリーム", "ブロンズ"]], ["オレンジ", ["橙", "オレンジ"]], ["紫・ピンク", ["紫", "パープル", "ムラサキ", "ピンク"]]];
const skColorGroup = (c) => { const t = String(c || "").normalize("NFKC").toUpperCase().replace(/ツートン|ツートーン|2トーン/g, ""); for (const [g, ks] of SK_COLORS) if (ks.some((k) => t.includes(k.toUpperCase()))) return g; return t ? "その他" : "不明"; };
// 色は「白系」「黒系」…にまとめて数える（パール・ホワイトは白系）
const skCg = (c) => { if (!c || /^[（(]/.test(c)) return c; const g = skColorGroup(c); return g === "その他" || g === "不明" ? g : g === "グレー・シルバー" ? "グレーⅡ" : g + "系"; };
const skMergeObj = (o, f) => { const r = {}; for (const [k, v] of Object.entries(o || {})) { const g = skCg(k); r[g] = f(r[g], v); } return r; };
function skGroupStockColors(d) { for (const m of d.models || []) for (const g of m.grades || []) { const mp = new Map(); for (const [c, n] of g.colors || []) { const k = skCg(c); mp.set(k, (mp.get(k) || 0) + n); } g.colors = [...mp].sort((a, b) => b[1] - a[1]); } }
function skGroupSoldColors(d) { for (const sm of Object.values(d.models || {})) { sm.colors = skMergeObj(sm.colors, (a, v) => (a || 0) + v); for (const g of Object.values(sm.grades || {})) { g.colors = skMergeObj(g.colors, (a, v) => (a || 0) + v); if (g.d && g.d.cols) g.d.cols = skMergeObj(g.d.cols, (a, v) => a ? [a[0] + v[0], a[1] + v[1]] : [v[0], v[1]]); } } }
function skSimilar(r) {
  const m = sk.sel, box = $("skSimilar"); if (!m || !r) return;
  const fr = /^R(\d{2})/.exec(r[2] || ""), year = fr ? 2018 + Number(fr[1]) : null, km = Number(r[5]) || 0;
  const ph = sk.ph[m.name]?.cars.find((c) => c.sn === r[1]);
  const mine = ph?.now ?? (r[6] ? Math.round(r[6] * 1.1 / 1000) * 1000 : null);
  const S = sk.sim, token = (sk.simTok = (sk.simTok || 0) + 1);
  const kmRange = S.kmw === "all" ? [null, null] : km <= 1000 ? [0, 3000] : S.kmw === "tight" ? [Math.round(km * 0.7), Math.round(km * 1.3)] : [Math.round(km * 0.5), Math.round(km * 1.5)];
  const qs = new URLSearchParams({ model: m.name, grade: r[3] && !r[3].startsWith("（") ? r[3] : "", pref: S.pref });
  if (S.norepair) qs.set("norepair", "1");
  if (S.ydiff === "gen") { qs.set("gen", "1"); const mm = /^R(\d{2})-(\d{2})/.exec(r[2] || ""); if (mm) qs.set("ym", String((2018 + Number(mm[1])) * 100 + Number(mm[2]))); } else qs.set("ydiff", S.ydiff);
  if (year) qs.set("year", year);
  if (kmRange[0] != null) { qs.set("km_from", kmRange[0]); qs.set("km_to", kmRange[1]); }
  const ctl = `<div class="sk-sim-ctl"><label>地域<select data-s="pref"><option value="">東海4県すべて</option><option value="aichi">愛知</option><option value="shizuoka">静岡</option><option value="kanagawa">神奈川</option><option value="gifu">岐阜</option></select></label>
    <label>年式<select data-s="ydiff"><option value="gen">同じ世代（モデルチェンジ内）</option><option value="0">同じ年式</option><option value="1">±1年</option><option value="2">±2年</option><option value="3">±3年</option></select></label>
    <label>走行距離<select data-s="kmw"><option value="tight">近い（±30%）</option><option value="auto">やや近い（±50%）</option><option value="all">問わない</option></select></label>
    <span id="skSimColorWrap"></span><label class="sk-ck"><input type="checkbox" data-s="norepair">修復歴なし</label><label class="sk-ck"><input type="checkbox" data-s="gradeOnly">同じグレード（ほぼ同じを含む）だけ</label></div>`;
  box.innerHTML = `<div class="sk-card sk-pwrap"><div class="sk-sub">地域の似た車両（カーセンサー掲載・価格の安い順）　<span style="font-weight:400;color:#667">${h(m.name)} ${h(r[3])}・${year ? year + "年式" : ""}・${km.toLocaleString()}km</span></div>${ctl}<div id="skSimBody" class="sk-sim-body">読み込み中…</div></div>`;
  box.querySelectorAll("select[data-s]").forEach((el) => { el.value = String(S[el.dataset.s]); el.onchange = () => { S[el.dataset.s] = el.value; skSimilar(r); }; });
  box.querySelectorAll("input[data-s]").forEach((el) => { const k = el.dataset.s; el.checked = !!S[k]; el.onchange = () => { S[k] = el.checked; skSimilar(r); }; });
  const myGroup = skColorGroup(r[4]);
  const draw = (d) => {
    const body = $("skSimBody"); if (!body) return;
    if (d.error) { body.textContent = "❌ " + d.error; return; }
    const cnt = {}; for (const x of d.rows) { const g = skColorGroup(x.color); cnt[g] = (cnt[g] || 0) + 1; }
    const sel = S.color === "same" ? myGroup : S.color;
    let rows = d.rows.filter((x) => (!S.gradeOnly || x.g) && (!sel || skColorGroup(x.color) === sel));
    const colorSel = `<label>色<select id="skSimColor"><option value="">問わない</option><option value="same">この車と同じ系統（${h(myGroup)}）</option>${Object.entries(cnt).sort((a, b) => b[1] - a[1]).map(([g, n]) => `<option value="${h(g)}">${h(g)}（${n}台）</option>`).join("")}</select></label>`;
    $("skSimColorWrap").innerHTML = colorSel; $("skSimColor").value = S.color; $("skSimColor").onchange = (e) => { S.color = e.target.value; draw(d); };
    const myMan = mine ? mine / 10000 : null;
    const list = rows.map((x) => ({ ...x, mine: false }));
    if (myMan != null) list.push({ mine: true, price: myMan, year, km, title: `${m.name} ${r[3]}`, shop: "この車", color: r[4] });
    list.sort((a, b) => a.price - b.price || (a.mine ? -1 : 1));
    const pos = list.findIndex((x) => x.mine) + 1, n = list.length;
    const head = myMan != null ? `<div class="sk-rank">この車 <b>${yen2(mine)}円</b> ＝ ${n}台中 <b>${pos}位</b>（安い方から）。同条件の中央値 <b>${med(rows.map((x) => x.price))}万円</b>${S.norepair && rows.some((x) => !x.rp) ? `<span class="tv-dim">　（修復歴の確認がまだの ${rows.filter((x) => !x.rp).length}台を含む。順次確認中）</span>` : ""}</div>` : "";
    const trs = list.slice(0, 150).map((x, i) => x.mine ? `<tr class="sk-me"><td>${i + 1}</td><td class="sk-pn">${x.price.toFixed(1)}</td><td class="sk-pn sk-pt">―</td><td>${x.year ?? ""}</td><td style="text-align:right">${(x.km || 0).toLocaleString()}</td><td>${h(x.color || "")}</td><td colspan="4"><b>▶ この車</b>　${h(x.title)}</td></tr>`
      : `<tr><td>${i + 1}</td><td class="sk-pn">${x.price.toFixed(1)}</td><td class="sk-pn sk-pt">${x.total != null ? Number(x.total).toFixed(1) : ""}</td><td>${x.year ?? ""}</td><td style="text-align:right">${(x.km || 0).toLocaleString()}</td><td>${h(x.color || "")}</td><td class="sk-ph">${x.img ? `<a href="https://www.carsensor.net/usedcar/detail/${h(x.id)}/index.html" target="_blank" rel="noopener"><img loading="lazy" src="https://${h(x.img)}" alt=""></a>` : ""}</td><td class="sk-tt"><a href="https://www.carsensor.net/usedcar/detail/${h(x.id)}/index.html" target="_blank" rel="noopener">${h(x.title.slice(0, 60))}</a>${x.g ? ` <span class="sk-chip">${x.g === 2 ? "同グレード" : "ほぼ同じ"}</span>` : ""}</td><td>${h(x.shop || "")}<div class="sk-sm">${h({ aichi: "愛知", shizuoka: "静岡", kanagawa: "神奈川", gifu: "岐阜" }[x.pref] || "")} ${h(x.city || "")}</div></td><td style="text-align:right">${x.chg ? x.chg + "回" : ""}</td></tr>`).join("");
    body.innerHTML = rows.length ? `${head}<div class="sk-scroll sk-scroll-sim"><table class="sk-tb sk-ls sk-pr"><thead><tr><th>順位</th><th style="text-align:right">本体価格<br>万円</th><th style="text-align:right">総額<br>万円</th><th>年式</th><th style="text-align:right">走行km</th><th>色</th><th>写真</th><th>車名・グレード</th><th>店舗</th><th style="text-align:right">値下げ</th></tr></thead><tbody>${trs}</tbody></table></div><div class="sk-sm" style="margin-top:4px">掲載中 ${rows.length}台（先頭150台まで表示）。${d.gen ? `世代：${h(d.gen.name)}（${String(d.gen.from).slice(0, 4)}年${Number(String(d.gen.from).slice(4))}月〜${d.gen.to >= 999999 ? "現在" : String(d.gen.to).slice(0, 4) + "年" + Number(String(d.gen.to).slice(4)) + "月"}）。` : ""}${d.grade_key ? `同じグレードの判定：「${h(d.grade_key.replace(/TB/g, "ターボ").replace(/HV/g, "ハイブリッド"))}」を、カーセンサーの掲載名のうち車種名・排気量のあと〜補記（装備・保証などの自由記入）の手前の部分と照合しています${d.master ? "（グレード部分の範囲は、カーセンサー登録用のクルママスタにあるグレード名の言葉で判定）" : ""}（全角半角・ターボ/T・ハイブリッド/HV・4WD/AWD・ホンダセンシングの表記ゆれは同じ扱い）。` : ""}カーセンサーの全掲載クロールに基づく数字で、東海4県の取り込みが終わっていない県は台数が少なめです。</div>` : "条件に合う掲載車がありません。年式・走行距離の幅を広げてください。";
  };
  fetch("/tracker/api/similar?" + qs).then((x) => x.json()).then((d) => { if (token !== sk.simTok) return; sk.simData = d; draw(d);   }).catch((e) => { const b = $("skSimBody"); if (b) b.textContent = "❌ 読み込めませんでした（" + e.message + "）"; });
}
const yen2 = (v) => Number(v).toLocaleString();
const med = (a) => { if (!a.length) return "―"; const b = [...a].sort((x, y) => x - y), k = b.length >> 1; return (b.length % 2 ? b[k] : (b[k - 1] + b[k]) / 2).toFixed(1); };
$("skBody").addEventListener("click", (e) => { if (e.target.closest("th")) return; const tr = e.target.closest("tr[data-sn]"); if (tr) skPickCar(tr.dataset.sn); });
$("skBtnGrid").addEventListener("click", () => skSetView("grid"));
$("skBtnPrice").addEventListener("click", () => skSetView("price"));
$("skBtnYear").addEventListener("click", () => skSetView("year"));
$("skBtnTurn").addEventListener("click", () => skSetView("turn"));
$("skBtnDays").addEventListener("click", () => skSetView("days"));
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
  const SV = { sn: (x) => x.r[1], grade: (x) => x.r[3], fr: (x) => x.r[2], color: (x) => x.r[4], km: (x) => x.r[5], buy: (x) => x.c.buy?.price, first: (x) => x.c.first, now: (x) => x.c.now ?? x.r[6], cnt: (x) => x.c.ev.length, since: (x) => x.since ?? x.stock, v: (x) => x.c.cs ? x.c.cs.v / Math.max(1, x.c.cs.days) : null, va: (x) => x.c.cs?.after ? x.c.cs.after.v / Math.max(1, x.c.cs.after.days) : null, q: (x) => x.c.cs?.q, f: (x) => x.c.cs?.f };
  const so = sk.sort || (sk.sort = { k: "since", dir: -1 }), gv = SV[so.k];
  rows.sort((a, b) => { const x = gv(a), y = gv(b); if (x == null && y == null) return 0; if (x == null) return 1; if (y == null) return -1; return (typeof x === "string" ? x.localeCompare(y, "ja") : x - y) * so.dir; });
  const th = (k, label, right) => `<th data-sk="${k}" class="sk-sortable${so.k === k ? " on" : ""}" style="${right ? "text-align:right;" : ""}">${label}<i>${so.k === k ? (so.dir > 0 ? "▲" : "▼") : "⇅"}</i></th>`;
  const body = rows.map(({ r, c, last, since, stock, hist, cut }) => {
    const cs = c.cs, af = cs && cs.after, R = 'style="text-align:right"';
    const avg = (v, d) => (v / Math.max(1, d)).toFixed(1);
    return `<tr data-sn="${h(r[1])}"><td class="sk-id">${h(r[1])}</td>
      <td>${h(r[3])}<div class="sk-sm">${h(r[4])}</div></td>
      <td style="white-space:nowrap">${skFr(r[2])}</td>
      <td ${R}>${r[5] ?? ""}</td>
      <td ${R}>${c.buy ? yen(c.buy.price) + `<div class="sk-sm">${c.buy.src === "inv" ? "月初在庫" : "仕入れ台帳"}</div>` : '<span style="color:#aab">―</span>'}</td>
      <td ${R}><b>${yen(c.now ?? r[6])}</b>${c.first && c.first !== (c.now ?? r[6]) ? `<div class="sk-sm">最初 ${yen(c.first)}</div>` : ""}</td>
      <td ${R}>${last ? `<b>${since}日</b><div class="sk-sm">${h(last.length === 10 ? mmdd(last) : last)}</div>` : stock != null ? `<span style="color:#667">未変更</span><div class="sk-sm">仕入${stock}日</div>` : ""}</td>
      <td class="sk-hist">${c.ev.length ? `<b>${c.ev.length}回</b>${cut > 0 ? ` <span style="color:#c0392b">−${yen(cut)}</span>` : cut < 0 ? ` <span>+${yen(-cut)}</span>` : ""}<div class="sk-sm" style="color:#334">${hist}</div>` : '<span style="color:#889">変更なし</span>'}</td>
      <td ${R}>${cs ? `<b>${avg(cs.v, cs.days)}</b><div class="sk-sm">${cs.days}日で計${cs.v}</div>` : '<span style="color:#aab">―</span>'}</td>
      <td ${R}>${af ? `<b>${avg(af.v, af.days)}</b><div class="sk-sm">${af.days}日で${af.v}</div>` : '<span style="color:#aab">―</span>'}</td>
      <td ${R}>${cs ? `${cs.q}<span class="sk-sm"> 件</span><div class="sk-sm">★${cs.f}</div>` : '<span style="color:#aab">―</span>'}</td></tr>`;
  }).join("");
  $("skBody").innerHTML = `<div class="sk-card sk-pwrap"><h3>${h(name)}<b>${m.n}台</b><span style="font-size:11px;color:#667;margin-left:10px;font-weight:400">価格変更・反響（変更からの日数が長い順）</span></h3>
    <div style="font-size:11.5px;color:#667;margin-bottom:6px">価格変更は、毎月の月初在庫の予定価格の比較（日付は月初）と、カーセンサー反響CSVの日ごとの掲載価格（日付が正確）から読み取っています。反響は車台末番3桁で在庫と結びつけた最新月のカーセンサー数値です（★はお気に入り登録数）。仕入価格は月初在庫の「仕入金額」を優先し、無いものは仕入れ台帳の落札価格です。</div>
    <div class="sk-scroll"><table class="sk-tb sk-ls sk-pr"><thead><tr>${th("sn", "在庫番号")}${th("grade", "グレード／色")}${th("fr", "年式")}${th("km", "走行km", 1)}${th("buy", "仕入価格", 1)}${th("now", "現在価格", 1)}${th("since", "変更から", 1)}${th("cnt", "価格変更の履歴")}${th("v", "閲覧数/日<br><span class=\"sk-sm\">当月平均</span>", 1)}${th("va", "変更後<br>閲覧数/日", 1)}${th("q", "問合せ<br><span class=\"sk-sm\">★お気に入り</span>", 1)}</tr></thead><tbody>${body}</tbody></table></div></div>`;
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


// 「在庫」タブを押したとき：はじめの画面（選んだ車種・入力・切替ボタンを元に戻す）
function skReset() {
  sk.sel = null; sk.chartFor = null; sk.view = "grid";
  $("skQ").value = ""; $("skMk").value = ""; $("skPeriod").value = "3";
  $("skMd").innerHTML = '<option value="">車種</option>'; $("skMd").disabled = true;
  $("skSug").hidden = true;
  for (const id of ["skBody", "skChart", "skPricePanel", "skSimilar"]) $(id).innerHTML = "";
  skBtns();
  if (sk.data) skInfo();
  $("skQ").focus();
}
