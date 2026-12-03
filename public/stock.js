"use strict";
// ---------- 在庫：車種を検索すると、現在庫の台数・グレード・色が出る ----------
const sk = { data: null, loading: false };

async function loadStock() {
  if (sk.data || sk.loading) { drawStock(); return; }
  sk.loading = true; $("skInfo").textContent = "読み込み中…";
  try { const res = await fetch("/api/inventory/stock"); const d = await res.json(); if (!res.ok) throw new Error(d.error || res.status); sk.data = d; }
  catch (e) { $("skInfo").textContent = "❌ 読み込めませんでした（" + e.message + "）"; sk.loading = false; return; }
  sk.loading = false; drawStock();
}

function drawStock() {
  const d = sk.data; if (!d) return;
  const q = $("skQ").value.normalize("NFKC").trim().toUpperCase().replace(/[\s\-‐－]/g, "");
  $("skInfo").textContent = `現在庫 ${d.total}台（${Number(d.month.slice(5))}月初 ${d.base}台 − 今月の販売で照合できた ${d.sold_matched}台 ＋ 今月の仕入れ ${d.bought}台）`;
  const key = (m) => m.name.normalize("NFKC").toUpperCase().replace(/[\s\-‐－]/g, "");
  const list = (q ? d.models.filter((m) => key(m).includes(q)).sort((a, b) => (key(b) === q) - (key(a) === q) || b.n - a.n) : d.models).slice(0, 40); // 車名がぴったり合うものを先に`
  const body = $("skBody");
  if (!list.length) { body.innerHTML = '<div class="nw-empty">該当する車種がありません</div>'; return; }
  body.innerHTML = list.map((m) => `<div class="sk-card"><h3>${h(m.name)}<b>${m.n}台</b><span style="font-size:11px;color:#667;margin-left:10px;font-weight:400">月初在庫 ${m.base}台${m.bought ? `・今月の仕入れ ${m.bought}台` : ""}</span></h3>
    <table class="sk-tb"><thead><tr><th>グレード</th><th style="width:60px">台数</th><th>色</th></tr></thead><tbody>${m.grades.map((g) =>
      `<tr><td>${h(g.grade)}</td><td><b>${g.n}台</b></td><td>${g.colors.map(([c, n]) => `<span class="sk-chip">${h(c)} ${n}</span>`).join("")}</td></tr>`).join("")}</tbody></table></div>`).join("") +
    (!q && d.models.length > 40 ? `<div style="margin:8px 14px;font-size:12px;color:#667">台数の多い40車種を表示しています。車種を入力して絞り込めます（全${d.models.length}車種）</div>` : "");
}
$("skQ").addEventListener("input", drawStock);
