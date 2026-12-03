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
  sk.loading = false; skInfo(); $("skQ").focus();
}
function skInfo() {
  const d = sk.data; if (!d) return;
  $("skInfo").textContent = `現在庫 ${d.total}台（${Number(d.month.slice(5))}月初 ${d.base}台 − 今月の販売で照合できた ${d.sold_matched}台 ＋ 今月の仕入れ ${d.bought}台）`;
}

// 入力中の候補：入力した文字を含む車種（先頭一致を先に、台数の多い順）
function skSuggest() {
  if (!sk.data) { loadStock().then(() => { if (sk.data) skSuggest(); }); return; }
  const d = sk.data, q = skKey($("skQ").value), box = $("skSug");
  sk.sel = null; $("skBody").innerHTML = "";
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
function skShow(m) {
  sk.sel = m;
  const colors = new Map(); // 色ごとの合計
  for (const g of m.grades) for (const [c, n] of g.colors) colors.set(c, (colors.get(c) || 0) + n);
  const cols = [...colors].sort((a, b) => b[1] - a[1]).map((x) => x[0]);
  const cnt = (g, c) => (g.colors.find((x) => x[0] === c) || [0, 0])[1];
  const matrix = `<div style="overflow-x:auto"><table class="sk-tb sk-mx"><thead><tr><th>グレード</th><th>計</th>${cols.map((c) => `<th>${h(c)}</th>`).join("")}</tr></thead><tbody>${
    m.grades.map((g) => `<tr><td>${h(g.grade)}</td><td><b>${g.n}</b></td>${cols.map((c) => { const n = cnt(g, c); return `<td class="${n ? "has" : "nil"}">${n || ""}</td>`; }).join("")}</tr>`).join("")}</tbody><tfoot><tr><td><b>計</b></td><td><b>${m.n}</b></td>${cols.map((c) => `<td><b>${colors.get(c)}</b></td>`).join("")}</tr></tfoot></table></div>`;
  const yen = (v) => (v == null || v === "" ? "" : Number(v).toLocaleString());
  const list = `<div style="overflow-x:auto"><table class="sk-tb sk-ls"><thead><tr><th>仕入日</th><th>在庫番号</th><th>初年度</th><th>車名/グレード</th><th>ボディーカラー</th><th style="text-align:right">走行km</th><th style="text-align:right">予定価格</th><th>車台番号</th></tr></thead><tbody>${
    m.items.map((r) => `<tr><td>${h(r[0])}</td><td>${h(r[1])}</td><td>${h(r[2])}</td><td>${h(m.name)} : ${h(r[3])}${r[8] ? ' <span class="sk-chip" title="今月の仕入れ（仕入れ台帳）">仕入れ</span>' : ""}</td><td>${h(r[4])}</td><td style="text-align:right">${r[5] ?? ""}</td><td style="text-align:right">${yen(r[6])}</td><td>${h(r[7] || "")}</td></tr>`).join("")}</tbody></table></div>`;
  $("skBody").innerHTML = `<div class="sk-card"><h3>${h(m.name)}<b>${m.n}台</b><span style="font-size:11px;color:#667;margin-left:10px;font-weight:400">月初在庫 ${m.base}台${m.bought ? `・今月の仕入れ ${m.bought}台` : ""}</span></h3>
    <div class="sk-sub">グレード × 色の台数</div>${matrix}</div>
    <div class="sk-card sk-wide"><div class="sk-sub">在庫の一覧（${m.items.length}台）</div>${list}</div>`;
}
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
