"use strict";
// ---------- 在庫：車種を入力すると候補が出て、選ぶと現在庫の台数・グレード・色が出る ----------
const sk = { data: null, loading: false, sel: null, sug: [], on: 0 };
const skKey = (t) => String(t ?? "").normalize("NFKC").toUpperCase().replace(/[\s\-‐－]/g, "");

async function loadStock() {
  if (sk.data || sk.loading) { skInfo(); return; }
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
  $("skBody").innerHTML = `<div class="sk-card"><h3>${h(m.name)}<b>${m.n}台</b><span style="font-size:11px;color:#667;margin-left:10px;font-weight:400">月初在庫 ${m.base}台${m.bought ? `・今月の仕入れ ${m.bought}台` : ""}</span></h3>
    <table class="sk-tb"><thead><tr><th>グレード</th><th style="width:60px">台数</th><th>色</th></tr></thead><tbody>${m.grades.map((g) =>
      `<tr><td>${h(g.grade)}</td><td><b>${g.n}台</b></td><td>${g.colors.map(([c, n]) => `<span class="sk-chip">${h(c)} ${n}</span>`).join("")}</td></tr>`).join("")}</tbody></table></div>`;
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
