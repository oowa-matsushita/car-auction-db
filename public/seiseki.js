"use strict";
// ---------- 成績：営業（担当者）ごとの販売台数（小売のみ） ----------
const sj = { data: null, seq: 0, open: null, view: (() => { try { return localStorage.getItem("sjView") || "card"; } catch { return "card"; } })(), budgets: {}, bMonth: "" };
const sjT = { pastMonth: null, allMonths: null };
// 年末年始休み（12/29〜1/2）の日は、目標・予測の日数に数えない
const sjOpenDays = (days) => (days || []).filter((x) => { const md = String(x.date).slice(5); return !(md >= "12-29" || md <= "01-02"); });
let sjFcP = null; // 営業ごとに使う着地予想（切替に合わせる）
let sjFc = null; // 着地予想（昨年の曜日合わせ＋直近の加減）
const sjCh = () => "retail"; // 営業ごとは小売のみ
const tgCh = () => ($("sjTgCh") ? $("sjTgCh").value : "retail"); // 目標・過去の実績の切替
const tgChL = () => (tgCh() === "all" ? "小売＋業販" : "小売");
const sjChL = () => (sjCh() === "all" ? "小売＋業販" : "小売のみ");
const sjCnt = (r) => (sjCh() === "all" ? r.n : r.retail);
const sjMonthL = (m) => `${m.slice(0, 4)}年${Number(m.slice(5))}月`;

async function loadSeiseki() {
  const seq = ++sj.seq;
  loadTarget();
  fetch("/api/forecast?ch=" + tgCh()).then((r) => r.json()).then((f) => { sjFc = f && f.shop ? f : null; if (sj.data) drawSeiseki(); if (anTg) drawTarget(); }).catch(() => {});
  fetch("/api/forecast").then((r) => r.json()).then((f) => { sjFcP = f && f.shop ? f : null; if (sj.data) drawSeiseki(); }).catch(() => {});
  $("sjInfo").textContent = "読み込み中…";
  let d;
  try { const res = await fetch("/api/performance?ch=" + sjCh()); d = await res.json(); if (!res.ok) throw new Error(d.error || res.status); }
  catch (e) { $("sjInfo").textContent = "❌ 読み込めませんでした（" + e.message + "）"; return; }
  if (seq !== sj.seq) return;
  sj.data = d;
  const sel = $("sjSpan"), keep = sel.value;
  const opts = d.months.map((m) => [m, sjMonthL(m)]);
  if (d.months.length >= 2) opts.push(["3", "直近3か月"], ["all", "全部の月"]);
  sel.innerHTML = opts.map(([v, l]) => `<option value="${v}">${l}</option>`).join("");
  sel.value = opts.some(([v]) => v === keep) ? keep : (d.months[0] || "");
  drawSeiseki();
}

// 担当者を押したとき：直近3か月の月ごとの販売台数（小売のみ）を棒グラフで出す
function sjChart(st, land, upto) {
  const d = sj.data, i0 = Math.max(0, d.months.indexOf(upto)), ms = d.months.slice(i0, i0 + 3).reverse();
  const vals = ms.map((m) => { const r = d.rows.find((x) => x.month === m && x.staff === st); return r ? sjCnt(r) : 0; });
  const mx = Math.max(...vals, land || 0, 1), W = 360, H = 150, bw = 70, gap = (W - bw * ms.length) / (ms.length + 1);
  const bars = vals.map((v, i) => {
    const x = gap + i * (bw + gap), hh = (v / mx) * (H - 52), cur = i === ms.length - 1 && ms[i] === d.months[0], lh = cur && land != null ? (land / mx) * (H - 52) : 0;
    const dash = lh > hh ? `<rect x="${x}" y="${H - 28 - lh}" width="${bw}" height="${lh}" rx="4" fill="#fff3e0" fill-opacity=".6" stroke="#f2994a" stroke-width="2" stroke-dasharray="5 4"/><text x="${x + bw / 2}" y="${H - 32 - lh}" text-anchor="middle" font-size="13" font-weight="800" fill="#c25a00">着地${land}台</text>` : "";
    const vy = lh > hh ? H - 32 - hh : H - 32 - hh;
    return `${dash}<rect x="${x}" y="${H - 28 - hh}" width="${bw}" height="${Math.max(hh, 1)}" rx="4" fill="#10b8c4"/><text x="${x + bw / 2}" y="${vy}" text-anchor="middle" font-size="15" font-weight="800" fill="#13234a">${v}台</text><text x="${x + bw / 2}" y="${H - 8}" text-anchor="middle" font-size="12" fill="#334">${Number(ms[i].slice(5))}月${cur ? "（途中）" : ""}</text>`;
  }).join("");
  return `<div style="margin:2px 0 8px"><b style="font-size:12px;color:#13234a">3か月の販売台数（${sjCh() === "all" ? "小売＋業販" : "小売"}）</b><svg width="100%" viewBox="0 0 ${W} ${H}" style="max-width:${W}px;display:block">${bars}</svg></div>`;
}

function drawSeiseki() {
  const d = sj.data, body = $("sjBody");
  if (!d || !d.months.length) { body.innerHTML = '<div class="nw-empty">担当者つきの販売データがありません。「担当者名」の列がある販売データのCSVを、回転率のタブから取り込んでください。</div>'; $("sjInfo").textContent = ""; return; }
  const v = $("sjSpan").value;
  const use = v === "all" ? d.months : v === "3" ? d.months.slice(0, 3) : [v];
  const agg = new Map();
  for (const r of d.rows) { if (!use.includes(r.month)) continue; const a = agg.get(r.staff) || { staff: r.staff, name: r.name, n: 0 }; a.n += sjCnt(r); agg.set(r.staff, a); }
  const list = [...agg.values()].filter((a) => a.n > 0).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name, "ja"));
  const total = list.reduce((s, a) => s + a.n, 0);
  $("sjInfo").textContent = use.length === 1 ? `${sjMonthL(use[0])}（${sjChL()}）` : `${sjMonthL(use[use.length - 1])}〜${sjMonthL(use[0])}（${sjChL()}）`;
  // 今月の着地予想＝ここまでの実績＋残りの日の「昨年の同じ曜日の実績」×直近の昨年比（年末年始休みは0）
  const cm = d.months[0];
  const landOf = sjFcP && sjFcP.month === cm && (use.length === 1 ? use[0] === cm : true) ? (st) => { const f = sjFcP.staff[st]; return f ? { n: f.actual, land: f.forecast } : { n: 0, land: 0 }; } : null;
  // 同じ台数の人は同じ順位・同じメダル（1位が2人なら次は3位）
  const rankOf = (a) => 1 + list.filter((x) => x.n > a.n).length;
  const medal = (a) => { const r = rankOf(a); return r === 1 ? "🥇 " : r === 2 ? "🥈 " : r === 3 ? "🥉 " : ""; };
  if (sj.view === "table") {
    const bm = cm;
    if (sj.bMonth !== bm) { sj.bMonth = bm; fetch("/api/staff-budget?month=" + bm).then((r) => r.json()).then((j) => { sj.budgets = j.budgets || {}; if (sj.view === "table") drawSeiseki(); }).catch(() => {}); }
    const bud = (st) => sj.budgets[st];
    const totB = list.reduce((s, a) => s + (Number(bud(a.staff)) || 0), 0), totL = landOf ? list.reduce((s, a) => s + landOf(a.staff).land, 0) : null;
    const diff = (land, b) => b == null || b === "" ? "—" : `<b style="color:${land - b >= 0 ? "#1a7f37" : "#c0392b"}">${land - b >= 0 ? "+" : ""}${land - b}台</b>`;
    body.innerHTML = `<div class="sj-total">合計 <b>${total}台</b>（${list.length}人）</div><div class="sj-tscroll"><table class="sj-tbl"><thead><tr><th>順位</th><th style="text-align:left">営業</th><th>販売台数</th>${landOf ? `<th>${Number(cm.slice(5))}月ここまで</th><th>着地予想</th>` : ""}<th>${Number(cm.slice(5))}月 台数予算</th>${landOf ? "<th>予算との差<br><span>（着地予想−予算）</span></th><th>予算達成見込み</th>" : ""}</tr></thead><tbody>${
      list.map((a) => { const L = landOf ? landOf(a.staff) : null, b = bud(a.staff);
        return `<tr><td>${rankOf(a)}</td><td style="text-align:left;font-weight:700">${medal(a)}${h(a.name)}</td><td><b>${a.n}</b></td>${L ? `<td>${L.n}</td><td><b>${L.land}</b></td>` : ""}<td><input class="sj-bin" type="number" min="0" inputmode="numeric" data-staff="${h(a.staff)}" value="${b ?? ""}" placeholder="—">台</td>${L ? `<td>${diff(L.land, b)}</td><td>${b ? Math.round(L.land / b * 100) + "%" : "—"}</td>` : ""}</tr>`; }).join("")
    }</tbody><tfoot><tr><td></td><td style="text-align:left">合計</td><td>${total}</td>${landOf ? `<td>${list.reduce((s, a) => s + landOf(a.staff).n, 0)}</td><td>${totL}</td>` : ""}<td>${totB || "—"}</td>${landOf ? `<td>${totB ? diff(totL, totB) : "—"}</td><td>${totB ? Math.round(totL / totB * 100) + "%" : "—"}</td>` : ""}</tr></tfoot></table></div><div class="sj-tnote">台数予算は、数字を入れて他をタッチすると保存されます（月ごと・みんなで共通）。着地予想は、昨年の実績に合わせた今月の見込みです。</div>`;
    return;
  }
  body.innerHTML = `<div class="sj-total">合計 <b>${total}台</b>（${list.length}人）</div><div class="sj-grid">${
    list.map((a, i) => `<div class="sj-person"><div class="sj-ph"><span class="sj-nm">${medal(a)}${h(a.name)}</span><span class="sj-n"><b>${a.n}</b>台</span></div>${landOf ? (() => { const L = landOf(a.staff); return `<div class="sj-land">${Number(cm.slice(5))}月 ここまで <b>${L.n}台</b> → 着地予想 <b>${L.land}台</b></div>`; })() : ""}${sjChart(a.staff, landOf ? landOf(a.staff).land : null, use.length === 1 ? use[0] : d.months[0])}</div>`).join("")}</div>`;
}
$("sjSpan").addEventListener("change", () => { sj.open = null; drawSeiseki(); });
$("sjTgCh").addEventListener("change", () => { sjFc = null; loadTarget(); fetch("/api/forecast?ch=" + tgCh()).then((r) => r.json()).then((f) => { sjFc = f && f.shop ? f : null; if (anTg) drawTarget(); }).catch(() => {}); });
// ---------- 小売目標と過去の実績（分析タブから移動） ----------
// 日の重み：平日＝1、土日祝＝過去の小売の「土日祝1日÷平日1日」（ratio）。目標をこの重みで日ごとに配る
let anTg = null;
async function loadTarget() {
  try { const r = await fetch("/api/target?ch=" + tgCh()); anTg = await r.json(); if (!r.ok) throw 0; anTg.days = sjOpenDays(anTg.days); } catch { $("anTarget").innerHTML = '<h3>🎯 今月の小売目標</h3><div class="tv-dim">読み込めませんでした</div>'; return; }
  drawTarget();
  if (sj.data) drawSeiseki();
  loadPast(sjT.pastMonth);
}
// 過去の月の実績：月を選ぶと、その月の目標・小売の実績・週ごとの達成を出す
async function loadPast(month) {
  const box = $("anPast"); if (!box) return;
  if (!sjT.allMonths) { try { const r = await fetch("/api/turnover"); const j = await r.json(); sjT.allMonths = (j.months || []).filter((m) => m.sold).map((m) => m.month).sort(); } catch { sjT.allMonths = []; } }
  const cur = anTg && anTg.month, past = sjT.allMonths.filter((m) => m < cur).reverse();
  if (!past.length) { box.innerHTML = '<h3>📜 過去の実績</h3><div class="tv-dim">過去の月のデータがまだありません</div>'; return; }
  if (!month || !past.includes(month)) month = past[0];
  sjT.pastMonth = month;
  let t;
  try { const r = await fetch("/api/target?ch=" + tgCh() + "&month=" + month); t = await r.json(); if (!r.ok) throw 0; t.days = sjOpenDays(t.days); } catch { box.innerHTML = '<h3>📜 過去の実績</h3><div class="tv-dim">読み込めませんでした</div>'; return; }
  if (!document.body.contains(box) || $("anPast") !== box) return;
  const wgt = (x) => (x.off ? t.ratio : 1), totalW = t.days.reduce((q, x) => q + wgt(x), 0);
  const actual = t.days.reduce((q, x) => q + x.retail, 0), T = t.target;
  const off = t.days.filter((x) => x.off), wk = t.days.filter((x) => !x.off);
  const avg = (a) => (a.length ? a.reduce((q, x) => q + x.retail, 0) / a.length : 0);
  const fmtD = (d) => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}(${AN_DOW[new Date(d + "T00:00:00Z").getUTCDay()]})`;
  const weeks = [];
  for (const x of t.days) { if (!weeks.length || x.dow === 1) weeks.push({ days: [] }); weeks[weeks.length - 1].days.push(x); }
  const rows = weeks.map((w, i) => {
    const act = w.days.reduce((q, x) => q + x.retail, 0), W = w.days.reduce((q, x) => q + wgt(x), 0), goal = T == null ? null : T * W / totalW;
    const d = goal == null ? "" : Math.round(act - goal);
    return `<tr><td><b>${i + 1}週目</b></td><td style="text-align:left">${fmtD(w.days[0].date)}${w.days.length > 1 ? "〜" + fmtD(w.days[w.days.length - 1].date) : ""}</td><td class="n">${goal == null ? "—" : Math.round(goal) + "台"}</td><td class="n"><b>${act}台</b></td><td class="n ${d === "" ? "" : d >= 0 ? "plus" : "minus"}">${d === "" ? "—" : (d >= 0 ? "+" : "") + d + "台"}</td></tr>`;
  }).join("");
  const label = (m) => `${m.slice(0, 4)}年${Number(m.slice(5))}月`;
  const pct = T ? Math.round(actual / T * 100) : null;
  box.innerHTML = `<h3>📜 過去の実績（月を選んで見る）</h3>
    <div class="tg-in"><select id="anPastSel">${past.map((m) => `<option value="${m}"${m === month ? " selected" : ""}>${label(m)}</option>`).join("")}</select>
      ${label(month)}の小売目標 <input type="number" id="anPastIn" min="0" step="1" value="${T ?? ""}" placeholder="未設定" style="width:80px"> 台 <button class="btn btn-ok" id="anPastSave" style="padding:3px 12px">保存</button></div>
    <div class="tg-kpis">
      <div><span>${tgChL()}の実績</span><b>${actual}台</b><em>${T ? `目標 ${T}台の ${pct}%` : "目標が未設定"}</em></div>
      <div><span>結果</span><b>${T ? (pct >= 100 ? '<span class="st up">達成</span>' : pct >= 95 ? '<span class="st on">ほぼ達成</span>' : '<span class="st dn">未達</span>') : "—"}</b><em>${T ? `目標との差 ${actual - T >= 0 ? "+" : ""}${actual - T}台` : "目標を入れると表示"}</em></div>
      <div><span>1日あたり</span><b>${(actual / t.days.length).toFixed(1)}台</b><em>平日 ${avg(wk).toFixed(1)}台・土日祝 ${avg(off).toFixed(1)}台</em></div>
      <div><span>日数</span><b>${t.days.length}日</b><em>平日${wk.length}日・土日祝${off.length}日</em></div>
    </div>
    <table class="tv-table tg-table"><thead><tr><th>週</th><th style="text-align:left">期間</th><th>週の目標</th><th>実績</th><th>目標との差</th></tr></thead><tbody>${rows}</tbody></table>
    <div class="tv-note" style="margin-top:4px">実績は${tgChL()}のみ。週の目標は月の目標を、平日1日＝1・土日祝1日＝${t.ratio}の重みで日数に割り振ったものです。</div>`;
  box.querySelector("#anPastSel").onchange = (e) => loadPast(e.target.value);
  const save = async () => {
    const v = box.querySelector("#anPastIn").value; if (v === "" || !(Number(v) >= 0)) return alert("目標の台数を入れてください");
    await fetch("/api/target", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ month, retail: Number(v) }) });
    loadPast(month);
  };
  box.querySelector("#anPastSave").onclick = save;
  box.querySelector("#anPastIn").addEventListener("keydown", (e) => { if (e.key === "Enter") save(); });
}

function drawTarget() {
  const t = anTg, box = $("anTarget");
  if (!t || !box) return;
  const wgt = (x) => (x.off ? t.ratio : 1);
  const totalW = t.days.reduce((s, x) => s + wgt(x), 0);
  const thr = t.through || "";
  const doneDays = t.days.filter((x) => thr && x.date <= thr), restDays = t.days.filter((x) => !thr || x.date > thr);
  const actual = doneDays.reduce((s, x) => s + x.retail, 0);
  const doneW = doneDays.reduce((s, x) => s + wgt(x), 0), restW = totalW - doneW;
  const T = t.target;
  const status = (a, plan) => { if (!plan) return ""; const r = a / plan; return r >= 1.05 ? '<span class="st up">上振れ</span>' : r >= 0.95 ? '<span class="st on">オンピッチ</span>' : '<span class="st dn">下振れ</span>'; };
  const mlabel = `${Number(t.month.slice(5))}月`;
  const input = `<span class="tg-in">${mlabel}の小売目標 <input type="number" id="anTgIn" min="0" step="1" value="${T ?? ""}" placeholder="例 400"> 台 <button class="btn btn-ok" id="anTgSave" style="padding:3px 12px">保存</button></span>`;
  if (T == null) { box.innerHTML = `<h3>🎯 今月の小売目標</h3>${input}<div class="tv-note" style="margin-top:6px">目標を入れると、土日祝の日数（土日祝は平日の${t.ratio}倍売れる計算）に合わせて週ごとの目標を自動で決め、進み具合を出します。</div>`; bindTg(); return; }
  const planToDate = T * (doneW / totalW);
  const land = doneW ? Math.round(actual / doneW * totalW) : 0;
  const need = Math.max(0, T - actual);
  const perW = restW ? need / restW : 0;
  // 週ごと（月曜〜日曜。月の初めと終わりは月の中だけ）
  const weeks = [];
  for (const x of t.days) { if (!weeks.length || x.dow === 1) weeks.push({ days: [] }); weeks[weeks.length - 1].days.push(x); }
  const fmtD = (d) => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}(${AN_DOW[new Date(d + "T00:00:00Z").getUTCDay()]})`;
  let cum = 0;
  const rows = weeks.map((w, i) => {
    const W = w.days.reduce((s, x) => s + wgt(x), 0), goal = T * W / totalW;
    const done = w.days.filter((x) => thr && x.date <= thr), dW = done.reduce((s, x) => s + wgt(x), 0);
    const act = done.reduce((s, x) => s + x.retail, 0), off = w.days.filter((x) => x.off).length;
    const state = !done.length ? '<span class="st fu">これから</span>' : done.length === w.days.length ? (act >= goal ? '<span class="st up">達成</span>' : '<span class="st dn">未達</span>') : status(act, goal * dW / W) + '<span class="tv-dim" style="font-size:10px">（途中）</span>';
    cum += goal;
    return `<tr class="${!done.length ? "fu" : ""}"><td><b>${i + 1}週目</b></td><td style="text-align:left">${fmtD(w.days[0].date)}${w.days.length > 1 ? "〜" + fmtD(w.days[w.days.length - 1].date) : ""}</td>
      <td class="n">${w.days.length - off}日</td><td class="n">${off}日</td><td class="n"><b>${Math.round(goal)}台</b></td><td class="n">${Math.round(cum)}台</td>
      <td class="n">${done.length ? act + "台" : "—"}</td><td class="n">${done.length && done.length < w.days.length && dW ? `<span class="tg-fc" title="済んだ日のペースで週末までいった場合（土日祝の重みつき）">${Math.round(act / dW * W)}台</span>` : ""}</td><td class="n ${done.length ? (act - goal * dW / W >= 0 ? "plus" : "minus") : ""}">${done.length ? (act - Math.round(goal * dW / W) >= 0 ? "+" : "") + (act - Math.round(goal * dW / W)) + "台" : "—"}</td><td>${state}</td></tr>`;
  }).join("");
  const restOff = restDays.filter((x) => x.off).length, restWk = restDays.length - restOff;
  box.innerHTML = `<h3>🎯 今月の小売目標</h3>${input}
    <div class="tg-kpis">
      <div><span>${thr ? fmtD(thr) + "までの実績" : "実績"}</span><b>${actual}台</b><em>目標 ${T}台の ${Math.round(actual / T * 100)}%</em></div>
      <div><span>今日までの目標</span><b>${Math.round(planToDate)}台</b><em>差 ${actual - Math.round(planToDate) >= 0 ? "+" : ""}${actual - Math.round(planToDate)}台</em></div>
      <div><span>進み具合</span><b>${status(actual, planToDate) || "—"}</b><em>±5%以内をオンピッチ</em></div>
      <div><span>このままの着地見込み</span><b>${land}台</b><em>目標まで ${land - T >= 0 ? "+" : ""}${land - T}台</em></div>
      ${sjFc && sjFc.month === t.month ? `<div><span>着地予想（昨年の曜日合わせ＋直近）</span><b>${sjFc.shop.forecast}台</b><em>${T != null ? `目標まで ${sjFc.shop.forecast - T >= 0 ? "+" : ""}${sjFc.shop.forecast - T}台・` : ""}昨年${Number(sjFc.ly_month.slice(5))}月 ${sjFc.shop.ly_total}台・直近の昨年比 ×${sjFc.shop.factor}${sjFc.closed.length ? `・年末年始休み${Number(sjFc.closed[0].slice(5, 7))}/${Number(sjFc.closed[0].slice(8))}〜を除く` : ""}</em></div>` : ""}
      <div><span>残りで必要</span><b>${need}台</b><em>平日 ${perW.toFixed(1)}台/日・土日祝 ${(perW * t.ratio).toFixed(1)}台/日（残り 平日${restWk}日・土日祝${restOff}日）</em></div>
    </div>
    <table class="tv-table tg-table"><thead><tr><th>週</th><th style="text-align:left">期間</th><th>平日</th><th>土日祝</th><th>週の目標</th><th>累計目標</th><th>実績</th><th>着地予想</th><th>目標との差</th><th>状態</th></tr></thead><tbody>${rows}</tbody></table>
    <div class="tv-note" style="margin-top:4px">週の目標＝月の目標を日数で割り振ったもの（平日1日＝1、土日祝1日＝${t.ratio}として計算。過去の小売の実績から）。実績は${tgChL()}・契約日で数えます。途中の週は、済んだ日の分の目標と比べています。</div>`;
  bindTg();
}
function bindTg() {
  const b = $("anTgSave");
  if (!b) return;
  const save = async () => {
    const v = Number($("anTgIn").value);
    if (!(v >= 0) || $("anTgIn").value === "") return alert("目標の台数を入れてください");
    await fetch("/api/target", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ month: anTg.month, retail: v }) });
    anTg.target = Math.round(v); drawTarget();
  };
  b.onclick = save;
  $("anTgIn").addEventListener("keydown", (e) => { if (e.key === "Enter") save(); });
}


// 表示切替（カード／表）と、台数予算の入力
function sjSetView(v) { sj.view = v; try { localStorage.setItem("sjView", v); } catch {} document.querySelectorAll("#sjViewBtns button").forEach((b) => b.classList.toggle("on", b.dataset.v === v)); sj.open = null; if (sj.data) drawSeiseki(); }
document.querySelectorAll("#sjViewBtns button").forEach((b) => b.addEventListener("click", () => sjSetView(b.dataset.v)));
document.querySelectorAll("#sjViewBtns button").forEach((b) => b.classList.toggle("on", b.dataset.v === sj.view));
$("sjBody").addEventListener("change", (e) => {
  const el = e.target.closest(".sj-bin"); if (!el) return;
  const staff = el.dataset.staff, val = el.value.trim();
  fetch("/api/staff-budget", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ month: sj.bMonth, staff, n: val }) }).then((r) => r.json()).then((j) => { if (j.budgets) { sj.budgets = j.budgets; drawSeiseki(); } }).catch(() => {});
});
