import { json, parseDelimited } from "./util.js";
import { syncPerformance } from "./perfsync.js";

// ---- 回転率（月初在庫 と 販売台数） ---------------------------------------------
// 回転率 = その月の販売台数 ÷ 月初在庫
// 販売台数は販売データCSV（契約日付の月で数える）の台数

// 後から足した列（すでにある場合のエラーは無視される）
// グレードの「装備・状態・社内メモ」を外して本体のグレードにまとめる（例：X 純正ナビ／X 社外ナビ → X）。4WD・ダムド等の仕様は残す。
const GRADE_NOISE = [
  /\d+年リース/, /\d{1,2}月(?:以降|まで|登録|入庫)?/, /名変可/, /名義(?:差替|差し替え|変更)\s*(?:OK|ＯＫ|可)?/, /名変\s*(?:OK|ＯＫ|可)/, /【.*$/, /[(（]\S*$/, /(?<=\s)\d{1,2}\.\d(?=\s|$)/, /\bALH\b/, /\d+か月間名変不可/, /装備/, /スペアタイヤ/, /\b\d+\/\d+\s*入庫予定/, /入庫予定/, /転売ヤーOK/, /条件なし/, /修理サービス/, /仕様変更前/, /県内限定販売/, /登録遅れ/, /補記欄\S*/, /輸出歴\S*/, /掲載する\S*/, /半年間展示/, /\d年リース/, /ウッチャダメ/, /届いたら\S*/, /→\s*相当/, /未使用車/, /レンタ/,
  /(?:純正|社外)?\s*\d*(?:\.\d+)?(?:インチ|型)?\s*(?:コネクト|ギャザズ|グーグル|ダイヤトーン|アルパイン)?\s*(?:全方位)?(?:ナビ|ナヒ)(?:取付PKG)?/, /(?:純正|社外)?\s*Dオーディオ/, /オーディオ(?:レス)?/, /全方位(?:カメラ)?/, /Bカメラ(?:付)?/, /マルチビュー/, /ドラレコ/, /\bETC\b/, /バイザー(?:付)?/, /アラビュー/, /サンルーフ/, /パノラマ(?:UGP|UPG|ルーフ)?/, /UGP(?:なし)?|UPG/, /ハーマンカードン\w*/, /寒冷地/, /スマートキー/, /ホットプラス|ルキシオン/,
  /\b\d+\s*(?:ニン|人乗?)\b/, /\d+(?:ニン|人乗?)/, /Aステ(?:付|レス)/, /\b\d?[A-Z]?-\d{1,2}\b(?=\s|$)/, /\b[A-Z]{1,3}\s[A-Z]-\d{1,2}\b/, /\b高\d+\b/, /静西\d+/, /\b\d{1,2}[A-Z]\b$/, /\b2WD\b/, /急速充電なし|エコアイドルレス|チェックランプ確認|警告灯点灯|セーフティプラス|セーフティA|リヤエアコン|防水シート|ナビ取付PKG|後席PKG|空気圧警報システムレス|センターコンソールB|レーシングブラック/,
  // 補記（保証・Wあり・売らないで・交換歴など）：グレードではない
  /入金済\S*/, /[A-Za-zァ-ヶー]{0,8}エアロ\S*/, /パノラミック\s*ビュー\S*/, /(?:電動)?パワー\s*バックドア\S*/,
  /内装\S*/, /(?<![A-Za-z])LED\S*/, /\d+年保証/, /保証書?\s*(?:なし|無し|あり|有り)/, /W\s*(?:アリ|あり|有り?)/, /(?:メーター)?交換歴?(?:アリ|あり)?・?/, /修復歴(?:アリ|あり|なし)?/, /荷台穴アリ/,
  /(?:リヤ|リア)?\d+(?:\.\d+)?\s*インチ\S*/, /\d+万引き?/, /で買った\S*/, /スズキ自販済\S*/, /自販済\S*/, /\s*相当/, /平\d+/, /(?<=\s)\d{2,3}$/, /\d(?:\.\d)?\s*点/, /社外\S*/, /TM分/, /フォグ(?:付き?|レス)?/, /喫煙車/, /高\d+/, /傷\S*/, /キズ\S*/, /デカール\S*/, /雹害\S*/, /ヒョウ害\S*/, /ヒョウガイ\S*/, /構造変更\S*/, /ウラナイデ!?/, /ウッテイイ.*$/, /売れたら\S*/, /県内販売可/,
  /\S*付(?=\s|$)/, /付(?=快適パック)/,
];
// グレードに「【OEM】マツダ キャロル」とあれば、その車はマツダのキャロル（アルトのOEM車）として扱う
// 車名は、知っているOEM車の名前の中でいちばん長く合うものを使う（「クリッパーバンDX」→「クリッパーバン」）。無ければ最初の一語
const OEM_EXTRA = ["クリッパーEV", "ミニキャブEV", "ミニキャブミーブ", "ボンゴブローニィ", "ボンゴ", "タイタン", "ランディ", "デリカD:2", "デリカD:3", "プレオ"];
export function oemFix(v) {
  const m = String(v.grade || "").normalize("NFKC").match(/OEM[】\])）]?\s*(トヨタ|ニッサン|日産|ホンダ|マツダ|スバル|スズキ|三菱|ミツビシ|ダイハツ)\s*(.*)$/);
  if (!m) return v;
  const rest = m[2].replace(/\s+/g, "").toUpperCase();
  const keys = [...Object.keys(OEM_MAP), ...OEM_EXTRA].sort((a, b) => b.length - a.length);
  const hit = keys.find((k) => rest.startsWith(k.toUpperCase()));
  const name = hit || m[2].trim().split(/\s+/)[0];
  if (!name) return v;
  v.maker = m[1] === "日産" ? "ニッサン" : m[1] === "ミツビシ" ? "三菱" : m[1]; v.car_name = name;
  return v;
}
// データ更新日：当日の「現在庫（在庫一覧表）」と「契約データ」の両方がアップロードされた日のうち、いちばん新しい日
const jstToday = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
async function dataUpdates(db) {
  const r = await db.prepare("SELECT value FROM app_settings WHERE key = 'data_updates'").first().catch(() => null);
  return r ? JSON.parse(r.value) : { stock: ["2026-12-05", "2026-12-07"], sales: ["2026-12-05", "2026-12-06"] }; // はじめの値（これまでに取り込んだ分）
}
async function markUpload(db, kind) {
  const u = await dataUpdates(db), d = jstToday();
  u[kind] = [...new Set([...(u[kind] || []), d])].sort().slice(-14);
  await db.prepare("INSERT INTO app_settings (key, value) VALUES ('data_updates', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now','localtime')").bind(JSON.stringify(u)).run();
}
function gradeCore(g) {
  let t = String(g);
  const orig = t;
  t = t.replace(/(\S)(4WD)/gi, "$1 $2").replace(/(\d)WD/gi, "$1WD");
  t = t.replace(/(?<![A-Za-z])AIR(?![A-Za-z])/gi, "エアー"); // 英字とカタカナの表記ゆれ（AIR＝エアー）
  t = t.replace(/(?<![A-Za-z0-9])[3-7]\s*MT(?![A-Za-z])/gi, "MT"); // 5MT・6MT は MT と同じ
  for (const re of GRADE_NOISE) t = t.replace(re, " ");
  t = t.replace(/[?？]/g, " ").replace(/\s+/g, " ").trim().replace(/[・\-]$/, "").trim();
  return t || orig;
}

export const TURNOVER_ADDED_COLUMNS = [
  "ALTER TABLE sales_items ADD COLUMN stock_no TEXT",
  "ALTER TABLE sales_items ADD COLUMN chassis_no TEXT",
  "ALTER TABLE sales_items ADD COLUMN customer TEXT",
  "ALTER TABLE sales_items ADD COLUMN channel TEXT",
  "ALTER TABLE sales_items ADD COLUMN cost INTEGER",
  "ALTER TABLE sales_items ADD COLUMN is_new INTEGER DEFAULT 0",
  "ALTER TABLE sales_items ADD COLUMN staff TEXT",
  "ALTER TABLE sales_items ADD COLUMN first_reg TEXT",
  "ALTER TABLE sales_items ADD COLUMN grade TEXT",
  "ALTER TABLE sales_items ADD COLUMN mileage INTEGER",
  "ALTER TABLE sales_items ADD COLUMN color TEXT",
  "ALTER TABLE inv_items ADD COLUMN grade TEXT",
];

export const TURNOVER_SCHEMA = [
  "CREATE TABLE IF NOT EXISTS inv_months ( month TEXT PRIMARY KEY, filename TEXT, item_count INTEGER, uploaded_at TEXT DEFAULT (datetime('now','localtime')) )",
  "CREATE TABLE IF NOT EXISTS inv_items ( month TEXT NOT NULL, stock_no TEXT, maker TEXT, car_name TEXT, first_reg TEXT, inspection_expiry TEXT, color TEXT, mileage_km INTEGER, model_code TEXT, chassis_no TEXT, planned_price INTEGER, cost INTEGER, staff TEXT )",
  "CREATE INDEX IF NOT EXISTS idx_inv_items_stock ON inv_items(month, stock_no)",
  "CREATE INDEX IF NOT EXISTS idx_inv_items_chassis ON inv_items(month, chassis_no)",
  "CREATE TABLE IF NOT EXISTS sales_items ( month TEXT NOT NULL, slip_no TEXT, contract_date TEXT, delivery_date TEXT, car_name TEXT, price INTEGER, discount INTEGER, sales_amount INTEGER, filename TEXT, stock_no TEXT, chassis_no TEXT )",
  "CREATE INDEX IF NOT EXISTS idx_sales_items_month ON sales_items(month)",
  "CREATE TABLE IF NOT EXISTS app_settings ( key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT DEFAULT (datetime('now','localtime')) )",
];

// CSV の見出し → 保存する列
const HEADER_MAP = {
  "在庫No": "stock_no", "在庫NO": "stock_no", "在庫番号": "stock_no",
  "車名": "maker", "メーカー": "maker",
  "愛称名": "car_name",
  "初度": "first_reg", "初度登録": "first_reg",
  "満了日": "inspection_expiry", "車検満了日": "inspection_expiry",
  "色": "color",
  "走行距離": "mileage_km",
  "型式": "model_code",
  "車台番号": "chassis_no",
  "予定売価本体予定": "planned_price", "予定売価": "planned_price",
  "仕入金額": "cost",
  "入庫担当": "staff",
  "グレード": "grade",
};
const COLS = ["stock_no", "maker", "car_name", "first_reg", "inspection_expiry", "color", "mileage_km", "model_code", "chassis_no", "planned_price", "cost", "staff", "grade"];
const NUM = new Set(["mileage_km", "planned_price", "cost"]);

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
// 「令和08年10月10日」「2026/10/10」などを 2026-10-10 に直す
function toDate(s) {
  s = clean(s);
  let m = s.match(/^(令和|平成|R|H)\s*0*(\d{1,2})年\s*0*(\d{1,2})月\s*0*(\d{1,2})日?/i);
  if (m) {
    const y = Number(m[2]) + (/^(令和|R)/i.test(m[1]) ? 2018 : 1988);
    return `${y}-${String(m[3]).padStart(2, "0")}-${String(m[4]).padStart(2, "0")}`;
  }
  m = s.match(/^(\d{4})[\/\-年]\s*(\d{1,2})[\/\-月]\s*(\d{1,2})/);
  return m ? `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}` : null;
}
const toInt = (x) => {
  const n = Number(String(x ?? "").replace(/[,円\s]/g, ""));
  return String(x ?? "").trim() === "" || !Number.isFinite(n) ? null : Math.round(n);
};

// 販売データCSV（1台が複数行。見出しも同じ行数）。例：
//   見出し1行目: 伝票No, 契約日付, 車名, 車両本体価格, …
//   見出し2行目:       , 納車日,     , 車両本体値引, …
//   見出し3行目:       ,       ,     , 売上高, …
// 見出しの「何行目の何列目か」を覚えて、各車の同じ位置から値を取る。
// 在庫No・車台番号の列があれば、月初在庫や仕入れ台帳とつなぐのに使う。
const SALES_FIELDS = {
  slip_no: ["伝票No", "伝票NO", "伝票番号"],
  contract_date: ["契約日付", "契約日", "日付"],
  delivery_date: ["納車日", "納車日付"],
  car_name: ["愛称名", "車名"], // 新しい形式では「車名」はメーカー名なので「愛称名」を優先
  price: ["車両本体価格", "車輛本体価格", "本体価格"],
  customer: ["顧客名"],
  fees: ["販売諸費用計"],
  staff: ["担当者名", "担当者", "営業担当"],
  grade: ["グレード"],
  mileage: ["走行距離"],
  color: ["ボディー色"],
  first_reg: ["初度", "初度登録", "初度登録年月"],
  cost: ["本体価格原価", "車輌本体原価", "車両本体原価"],
  discount: ["車両本体値引", "本体値引", "値引"],
  sales_amount: ["売上高"],
  stock_no: ["在庫No", "在庫NO", "在庫番号"],
  chassis_no: ["車台番号"],
};
// ---- 販売の区分（小売 / 業販 / 数えない） ----
// 顧客名で決める。名前はスペースを除いて比べる。
const SALES_RULES = {
  exclude: ["(株)USS静岡", "株式会社ジェイボーイ", "国際オートパーツ株式会社", "株式会社オートリサイクル静岡", "(株)オートリサイクル静岡"], // 数えない（廃車＝買取契約）
  wholesale: ["株式会社オートサーバー", "株式会社オークネット"],                // 業販
  retail: ["神戸晋也"],                                                        // 諸費用0円でも小売にする
};
const nameKey = (v) => clean(v).replace(/\s/g, "");
export function salesChannel(r) {
  const c = nameKey(r.customer);
  if (!c) return null; // 顧客名の無い古い形式は区分なし（すべて数える）
  if (SALES_RULES.exclude.map(nameKey).includes(c)) return "exclude";
  if (SALES_RULES.retail.map(nameKey).includes(c)) return "retail";
  if (SALES_RULES.wholesale.map(nameKey).includes(c)) return "wholesale";
  if (r.fees === 0) return "wholesale"; // 販売諸費用0円＝業者向け
  return "retail";
}
// 回転率で数える販売の条件（ch: all=小売+業販 / retail / wholesale）
// 台粗利 ＝ 本体価格（税抜）− 本体原価 − 1台あたりの経費（陸送など 税込3.3万円 ＝ 税抜3万円）
// 経費は「設定」画面で決める（万円。はじめは3.5万円）。台粗利（税抜）からそのまま引く
export const EXPENSE_DEFAULT_MAN = 3.5;
let expenseYen = EXPENSE_DEFAULT_MAN * 10000;
let excludeNew = false; // 台粗利から新車を除く（設定）
export async function loadExpense(db) {
  const r = await db.prepare("SELECT value FROM app_settings WHERE key = 'weather'").first().catch(() => null);
  const cfg = r ? JSON.parse(r.value) : {}, v = Number(cfg.expense);
  excludeNew = cfg.newcar === "exclude";
  expenseYen = Math.round((Number.isFinite(v) && v >= 0 ? v : EXPENSE_DEFAULT_MAN) * 10000);
}
const expIn = () => Math.round(expenseYen * 1.1);
// 本体価格は値引き後で計算する（値引きは CSV でマイナスでもプラスでも「引く」）
const NET_SQL = "(price - ABS(COALESCE(discount, 0)))";
export const netPrice = (r) => (r.price == null ? null : r.price - Math.abs(r.discount || 0));
export const grossSql = (tax) => (tax === "in" ? `(${NET_SQL} - cost - ${expIn()})` : `(ROUND(${NET_SQL} / 1.1) - cost - ${expenseYen})`);
// 台粗利に数える販売の条件（原価がある販売。「新車を除く」のときは新車も除く）
export const grossOk = () => (excludeNew ? "cost > 0 AND COALESCE(is_new, 0) = 0" : "cost > 0");
export const grossOf = (r, tax) => (r.cost && r.price != null && !(excludeNew && r.is_new) ? (tax === "in" ? netPrice(r) - r.cost - expIn() : Math.round(netPrice(r) / 1.1) - r.cost - expenseYen) : null);
export function channelSql(ch) {
  if (ch === "retail") return "AND COALESCE(channel,'retail') = 'retail'";
  if (ch === "wholesale") return "AND channel = 'wholesale'";
  return "AND COALESCE(channel,'') <> 'exclude'";
}

// 「令和08年05月」→「R08-05」（読めなければ空）
function waToR(t) { const m = String(t || "").normalize("NFKC").match(/^\s*(令和|平成|昭和)\s*0*(\d{1,2})年\s*0*(\d{1,2})月/); return m ? `${{ 令和: "R", 平成: "H", 昭和: "S" }[m[1]]}${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}` : null; }
function parseSales(rows) {
  const iNo = rows[0].map(clean).findIndex((h) => SALES_FIELDS.slip_no.includes(h));
  const iDate = rows[0].map(clean).findIndex((h) => SALES_FIELDS.contract_date.includes(h));
  const isStart = (r) => clean(r[iNo]) && toDate(r[iDate]);
  let hdrN = rows.findIndex((r, i) => i > 0 && isStart(r));
  if (hdrN < 1) return [];
  const pos = {};
  for (let ri = 0; ri < hdrN; ri++) {
    rows[ri].forEach((h, ci) => {
      h = clean(h);
      for (const [f, names] of Object.entries(SALES_FIELDS)) {
        const rank = names.indexOf(h);
        if (rank >= 0 && (!pos[f] || rank < pos[f][2])) pos[f] = [ri, ci, rank];
      }
    });
  }
  const recs = [];
  for (let i = hdrN; i < rows.length; i++) {
    if (!isStart(rows[i])) continue;
    const block = rows.slice(i, i + hdrN);
    const get = (f) => (pos[f] && block[pos[f][0]] ? block[pos[f][0]][pos[f][1]] : "");
    recs.push({
      slip_no: clean(get("slip_no")), contract_date: toDate(get("contract_date")), delivery_date: toDate(get("delivery_date")),
      car_name: clean(get("car_name")), price: toInt(get("price")), discount: toInt(get("discount")), sales_amount: toInt(get("sales_amount")),
      stock_no: clean(get("stock_no")), chassis_no: clean(get("chassis_no")),
      customer: clean(get("customer")), fees: pos.fees ? toInt(get("fees")) : null, staff: pos.staff ? clean(get("staff")) || null : undefined,
      grade: pos.grade ? clean(get("grade")) || null : undefined, mileage: pos.mileage ? toInt(get("mileage")) : undefined, color: pos.color ? clean(get("color")) || null : undefined,
      first_reg: pos.first_reg ? waToR(get("first_reg")) : undefined,
      cost: pos.cost ? toInt(get("cost")) || null : null,
    });
    { const rc = recs[recs.length - 1]; if (rc.grade && /OEM/.test(rc.grade)) { const o = { car_name: rc.car_name, grade: rc.grade }; oemFix(o); rc.car_name = o.car_name; } }
  }
  return recs;
}
// 半角カナ → 全角などの表記ゆれをそろえる
const clean = (v) => String(v ?? "").normalize("NFKC").replace(/\s+/g, " ").trim();

// ---- 車名のまとめ方 ----
// 例: N-BOX / N-BOX新型 / N-BOXカスタム / N-BOXカスタム新型 → N-BOX
//     スペーシアカスタム新型 → スペーシア、N-VANe: → N-VAN、ハリアーPHEV → ハリアー
// 車名の後ろのメモ（▼書類10/6送、■本店陸送、●代車… など）は取り除く
// シリーズでまとめる車（例: CX-3 / CX-5 / CX-60 → CXシリーズ、N-BOXジョイ → N-BOX）
const MODEL_SERIES = [
  { re: /^CX\s*[-ー－‐]?\s*\d/i, name: "CXシリーズ" },
  { re: /^N\s*[-ー－‐]?\s*BOX/i, name: "N-BOX" }, // N-BOX・カスタム・新型・ジョイ・スラッシュなど
];
const MODEL_SUFFIXES = ["新型", "旧型", "カスタム", "ハイブリッド", "スティングレー", "ハイウェイスター", "+スタイル", "PHEV", "PHV", "HV", "EV", "e:", "+",
  // 駆動・ドア数・ボディの記号（台帳の車名に付いていることがある）
  "4WD", "2WD", "4W", "5D", "4D", "3D", "2D", "5HB", "HB", "OP", "CP",
  // ステップワゴンのグレード名
  "スパーダ", "エアー"];
// 呼び方の違いをそろえる（車名の後ろの記号を外したあとの名前 → まとめる名前）。OEM車（ピクシス・フレアなど）はそのまま
const MODEL_ALIASES = {
  DAYZ: "デイズ", ROOX: "ルークス", "デリカD5": "デリカD:5", "アウトバック": "レガシィアウトバック", SW: "ステップワゴン",
  "フリードプラス": "フリード", "タントファンクロス": "タント", "ノートオーラ": "オーラ",
  "クリッパー": "クリッパーバン", "クリッパーV": "クリッパーバン", "ハイゼット": "ハイゼットカーゴ", "ハイゼットバン": "ハイゼットカーゴ",
  "NV200バネットV": "NV200バネットバン", "クリッパリオ": "クリッパーリオ", "エブリイV": "エブリイ", "エブリイバン": "エブリイ", "アトレーV": "アトレー", "アトレーデッキバン": "アトレー",
};
// OEM車 → 元の車種（「OEMをまとめる」を押したときだけ使う）。キーは車名のまとめ方をしたあと（空白なし・大文字）
const OEM_MAP = {
  // ダイハツ製
  "ピクシスエポック": "ミライース", "プレオプラス": "ミライース", "プレオ": "ミラ", "ピクシスジョイ": "キャスト", "ピクシスメガ": "ウェイク",
  "ピクシスバン": "ハイゼットカーゴ", "サンバーバン": "ハイゼットカーゴ", "ピクシストラック": "ハイゼットトラック", "サンバートラック": "ハイゼットトラック",
  "シフォン": "タント", "ステラ": "ムーヴ", "トール": "ルーミー", "ジャスティ": "ルーミー", "タンク": "ルーミー", "ロッキー": "ライズ",
  // スズキ製
  "フレア": "ワゴンR", "フレアワゴン": "スペーシア", "フレアワゴンカスタムスタイル": "スペーシア", "フレアクロスオーバー": "ハスラー", "キャロル": "アルト",
  "スクラム": "エブリイ", "スクラムバン": "エブリイ", "クリッパーバン": "エブリイ", "ミニキャブバン": "エブリイ", "ミニキャブ": "エブリイ",
  "スクラムワゴン": "エブリイワゴン", "クリッパーリオ": "エブリイワゴン", "タウンボックス": "エブリイワゴン",
  "スクラムトラック": "キャリイ", "クリッパートラック": "キャリイ", "ミニキャブトラック": "キャリイ", "キャリイトラック": "キャリイ",
  "デリカD:2": "ソリオ", "ランディ": "セレナ",
  // 日産・三菱の共同開発車
  "EKワゴン": "デイズ", "EKクロス": "デイズ", "EKスペース": "ルークス", "EKクロススペース": "ルークス", "EKクロスEV": "サクラ",
  // スバル・トヨタ
  "BRZ": "GR86",
};
export function modelName(name, oem = false) {
  let s = String(name ?? "").normalize("NFKC").split(/[▼■●★☆◇◆※□△▲]/)[0];
  s = s.replace(/[−‐–—_]/g, "-").replace(/ムーブ/g, "ムーヴ").replace(/エブリィ/g, "エブリイ").replace(/アクティー/g, "アクティ")
    .replace(/アウトランダ(?!ー)/g, "アウトランダー").replace(/クラウンクロスオバ/g, "クラウンクロスオーバー").replace(/^NT100\s*クリッパー/, "クリッパートラック").replace(/^NV100\s*/, "")
    .replace(/\s*\d{1,2}\/\d{1,2}\s*来店\S*/g, "") // 「11/5来店(孝)」は補記（車名ではない）
    .replace(/\s+/g, " ").trim();
  for (let p = true; p;) { const t = s.replace(/\s*[(（][^()（）]*[)）]\s*$/, "").trim(); p = t !== s && t.length > 0; s = t; } // 後ろの（新型）などを外す
  s = s.replace(/\s+[2-6](?:D|W|V|T|HB|BD)$/i, "").trim(); // 後ろのドア形状（5W・5D・4Wなど）は車種名ではない
  { const ev = /^N[-\s]?(VAN|ONE)\s*e\s*:?$/i.exec(s); if (ev) return `N-${ev[1].toUpperCase()} e:`; } // N-VAN と N-VAN e:、N-ONE と N-ONE e: は別の車種
  const series = MODEL_SERIES.find((x) => x.re.test(s));
  if (series) return series.name;
  for (let changed = true; changed;) {
    changed = false;
    for (const suf of MODEL_SUFFIXES) {
      if (s.length > suf.length && s.toUpperCase().endsWith(suf.toUpperCase())) {
        s = s.slice(0, -suf.length).trim();
        changed = true;
      }
    }
    const t = s.replace(/\s+e$/i, "").trim(); // 「N-VAN e」
    if (t !== s) { s = t; changed = true; }
  }
  s = MODEL_ALIASES[s.replace(/\s/g, "").toUpperCase()] || s;
  return oem ? OEM_MAP[s.replace(/\s/g, "").toUpperCase()] || s : s;
}
// 同じ車とみなすための鍵（大文字小文字・ハイフン・空白の違いを無視）
export const modelKey = (name, oem = false) => modelName(name, oem).toUpperCase().replace(/[\s\-‐－]/g, "");

// 月初在庫と販売の車名を、車の種類ごとにまとめて数える
export function groupModels(stockRows, soldRows, tax = "ex", oem = false) {
  const groups = new Map();
  const add = (name, field) => {
    const key = modelKey(name, oem);
    if (!key) return;
    const g = groups.get(key) || { key, names: {}, opening: 0, sold: 0, gsum: 0, gn: 0, oems: new Set() };
    const own = modelName(name), disp = modelName(name, oem);
    if (oem && own !== disp) g.oems.add(own); // まとめた OEM 車の名前
    g.names[disp] = (g.names[disp] || 0) + 1;
    g[field]++;
    groups.set(key, g);
  };
  stockRows.forEach((r) => add(r.car_name, "opening"));
  soldRows.forEach((r) => {
    add(r.car_name, "sold");
    const gp = grossOf(r, tax), g = groups.get(modelKey(r.car_name, oem));
    if (g && gp != null) { g.gsum += gp; g.gn++; }
  });
  return [...groups.values()].map((g) => ({
    key: g.key,
    name: Object.entries(g.names).sort((a, b) => b[1] - a[1])[0][0] + (g.oems.size ? `（${[...g.oems].join("・")}を含む）` : ""), // いちばん多い書き方で表示
    opening: g.opening, sold: g.sold,
    rate: g.opening ? g.sold / g.opening : null,
    gross_avg: g.gn ? Math.round(g.gsum / g.gn) : null, gross_total: g.gn ? g.gsum : null, gross_n: g.gn,
  }));
}

export async function handleTurnover(request, env, url) {
  const path = url.pathname, method = request.method, db = env.DB;

  // 月ごとの一覧
  const ch = url.searchParams.get("ch") || "all";
  const tax = url.searchParams.get("tax") === "in" ? "in" : "ex";
  const oem = url.searchParams.get("oem") === "1"; // OEM 車を元の車種にまとめる
  if (path.startsWith("/api/turnover")) await loadExpense(db);
  // 天気マークの基準（みんなで共通）
  if (path === "/api/settings/weather") {
    if (method === "GET") {
      const r = await db.prepare("SELECT value FROM app_settings WHERE key = 'weather'").first();
      return json({ weather: r ? JSON.parse(r.value) : null });
    }
    if (method === "PUT") {
      const b = await request.json();
      const nums = (a, n) => Array.isArray(a) && a.length === n && a.every((x) => Number.isFinite(Number(x)));
      if (b && b.reset) { await db.prepare("DELETE FROM app_settings WHERE key = 'weather'").run(); return json({ ok: true, weather: null }); }
      if (!b || !nums(b.rate, 3) || !nums(b.gross, 3) || !nums(b.levels, 4)) return json({ error: "基準の数字が正しくありません" }, 400);
      const v = { rate: b.rate.map(Number), gross: b.gross.map(Number), levels: b.levels.map(Number) };
      // グラフの上限（回転率 %・台粗利 万円）。無ければ はじめの値（80% / 40万円）
      if (b.chart && Number(b.chart.rate) > 0 && Number(b.chart.gross) > 0) v.chart = { rate: Number(b.chart.rate), gross: Number(b.chart.gross) };
      // 1台あたりの経費（万円）。台粗利から引く
      // 仕入れ台帳でマウスを当てたときの数字：latest＝最新月、avg3＝直近3か月（今月を除く）の平均
      if (["include", "exclude"].includes(b.newcar)) v.newcar = b.newcar; // 台粗利に新車を含める／除く
      if (["latest", "avg3", "off"].includes(b.hover)) v.hover = b.hover; // off＝表示しない
      if (b.expense !== undefined && b.expense !== null && Number.isFinite(Number(b.expense)) && Number(b.expense) >= 0) v.expense = Number(b.expense);
      await db.prepare("INSERT INTO app_settings (key, value) VALUES ('weather', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now','localtime')").bind(JSON.stringify(v)).run();
      return json({ ok: true, weather: v });
    }
  }

  if (path === "/api/turnover" && method === "GET") {
    // 月初在庫か販売データのどちらかがある月を並べる
    const { results: months } = await db.prepare(`
      WITH ms AS (SELECT month FROM inv_months UNION SELECT DISTINCT month FROM sales_items)
      SELECT ms.month, m.filename, m.item_count,
        (SELECT COUNT(*) FROM sales_items s WHERE s.month = ms.month ${channelSql(ch)}) AS sold,
        (SELECT COUNT(*) FROM sales_items s WHERE s.month = ms.month AND channel = 'retail') AS sold_retail,
        (SELECT COUNT(*) FROM sales_items s WHERE s.month = ms.month AND channel = 'wholesale') AS sold_wholesale,
        (SELECT SUM(${grossSql(tax)}) FROM sales_items s WHERE s.month = ms.month ${channelSql(ch)} AND ${grossOk()}) AS gross_total,
        (SELECT COUNT(*) FROM sales_items s WHERE s.month = ms.month ${channelSql(ch)} AND ${grossOk()}) AS gross_n,
        -- 売上高（税抜）＝ 車輛本体価格 − 値引き を税抜にした合計（数える販売だけ）
        (SELECT SUM(ROUND(${NET_SQL} / 1.1)) FROM sales_items s WHERE s.month = ms.month ${channelSql(ch)}) AS sales_total
      FROM ms LEFT JOIN inv_months m ON m.month = ms.month
      ORDER BY ms.month DESC`).all();
    for (const m of months) {
      if (!m.sold) m.sold = null;
      m.rate = m.sold != null && m.item_count ? m.sold / m.item_count : null;
      m.gross_avg = m.gross_n ? Math.round(m.gross_total / m.gross_n) : null;
    }
    const forecast = await forecastOf(db, months, ch);
    return json({ months, tax, forecast });
  }

  // 月初在庫CSVを取り込む（同じ月があれば入れ替え）
  // 価格変更の履歴と反響（車種ごと）：月初在庫の予定価格の推移 ＋ カーセンサー反響CSVの日ごとの掲載価格
  if (path === "/api/inventory/pricehist" && method === "GET") {
    const name = url.searchParams.get("model") || "";
    const norm = (x) => String(x ?? "").normalize("NFKC").replace(/\s+/g, " ").trim();
    const { results: ms } = await db.prepare("SELECT month FROM inv_months WHERE item_count > 0 ORDER BY month").all();
    const months = ms.map((r) => r.month);
    const { results: rows } = await db.prepare("SELECT month, stock_no, car_name, chassis_no, planned_price, cost, color, mileage_km FROM inv_items WHERE planned_price > 0").all();
    const cars = new Map(); // stock_no → {hist:[[month, price]], chassis, color, km, key}
    for (const r of rows) {
      if (modelName(norm(r.car_name)) !== name || !r.stock_no) continue;
      const c = cars.get(r.stock_no) || cars.set(r.stock_no, { sn: r.stock_no, hist: [], chassis: r.chassis_no, color: r.color, km: r.mileage_km, key: modelKey(r.car_name) }).get(r.stock_no);
      if (r.cost > 0) c.cost = r.cost; c.hist.push([r.month, Math.round(r.planned_price * 1.1 / 1000) * 1000]); // 月初在庫は税抜 → カーセンサーと同じ税込にそろえる if (r.chassis_no) c.chassis = r.chassis_no;
    }
    // 仕入れ台帳（落札価格・予定価格）
    const { results: veh } = await db.prepare("SELECT control_no, car_name, auction_date, bid_price_man, planned_price_man, chassis_no, color, mileage_km FROM vehicles WHERE COALESCE(bid_price_man,0) > 0 AND COALESCE(result,'') IN ('落札','成約','商談落札','')").all();
    const vmap = new Map();
    for (const v of veh) if (v.control_no && modelName(norm(v.car_name)) === name) { vmap.set(v.control_no, v); if (!cars.has(v.control_no) && v.planned_price_man) cars.set(v.control_no, { sn: v.control_no, hist: [], chassis: v.chassis_no, color: v.color, km: v.mileage_km, key: modelKey(v.car_name), vonly: true }); }
    // カーセンサー反響（月ごと）：車種＋車台末番で結びつける
    const { results: cm } = await db.prepare("SELECT month, through FROM cs_months ORDER BY month").all();
    const tail = (c) => String(c || "").replace(/\D/g, "").slice(-3);
    const byTail = new Map();
    for (const c of cars.values()) { const t = tail(c.chassis); if (t.length === 3) (byTail.get(t) || byTail.set(t, []).get(t)).push(c); }
    const sum = (a, from = 0) => (a || []).slice(from).reduce((x, y) => x + (y || 0), 0);
    for (const m of cm) {
      const { results: cs } = await db.prepare("SELECT model, color, chassis_tail, data FROM cs_cars WHERE month = ? AND model LIKE ?").bind(m.month, "%").all().catch(() => ({ results: [] }));
      const nd = Number(m.through.slice(8)), mo0 = m.month;
      for (const r of cs) {
        if (modelName(norm(r.model)) !== name) continue;
        const cand = (byTail.get(String(r.chassis_tail).padStart(3, "0")) || []).filter((c) => c.key === modelKey(r.model));
        if (!cand.length) continue;
        const c = cand.length === 1 ? cand[0] : cand.find((x) => norm(x.color).slice(0, 1) === norm(r.color).slice(0, 1)) || cand[0];
        const d = JSON.parse(r.data); const cut = (a) => (a || []).slice(0, nd);
        (c.cs ||= []).push({ month: mo0, p: cut(d.p), v: cut(d.v), q: cut(d.q), f: cut(d.f), t: cut(d.t), m: cut(d.m) });
      }
    }
    const lastM = months[months.length - 1];
    const out = [];
    for (const c of cars.values()) {
      c.hist.sort((a, b) => (a[0] < b[0] ? -1 : 1));
      const ev = [];
      // 月初在庫どうしを比べた変更（日にちは分からないので、後の月の月初としておく）
      const csMonths = new Set((c.cs || []).map((x) => x.month));
      for (let i = 1; i < c.hist.length; i++) if (c.hist[i][1] !== c.hist[i - 1][1] && !csMonths.has(c.hist[i - 1][0])) ev.push({ d: c.hist[i][0] + "-01", from: c.hist[i - 1][1], to: c.hist[i][1], approx: true });
      let cur = null, v = 0, q = 0, f = 0, lastChg = null;
      for (const x of (c.cs || []).sort((a, b) => (a.month < b.month ? -1 : 1))) {
        let prev = null;
        for (let i = 0; i < x.p.length; i++) { const pv = x.p[i]; if (pv == null) continue; if (prev != null && pv !== prev) ev.push({ d: `${x.month}-${String(i + 1).padStart(2, "0")}`, from: prev, to: pv, approx: false }); prev = pv; cur = pv; }
      }
      ev.sort((a, b) => (a.d < b.d ? -1 : 1));
      if (ev.length) lastChg = ev[ev.length - 1].d;
      // 反響：最新のCSVの月の合計と、最後の価格変更より後の合計
      let cs = null;
      if (c.cs && c.cs.length) {
        const x = c.cs[c.cs.length - 1];
        cs = { month: x.month, v: sum(x.v), q: sum(x.q), f: sum(x.f), tel: sum(x.t), mail: sum(x.m), days: x.p.filter((a) => a != null).length };
        if (lastChg && lastChg.slice(0, 7) === x.month) { const k = Number(lastChg.slice(8)) - 1; cs.after = { days: x.p.length - k, v: sum(x.v, k), q: sum(x.q, k), f: sum(x.f, k) }; }
      }
      const vh = vmap.get(c.sn);
      out.push({ sn: c.sn, first: c.hist[0] ? c.hist[0][1] : null, first_m: c.hist[0] ? c.hist[0][0] : null, now: cur ?? (c.hist.length ? c.hist[c.hist.length - 1][1] : (vh && vh.planned_price_man ? Math.round(vh.planned_price_man * 11000) : null)),
        buy: c.cost > 0 ? { price: c.cost, src: "inv", date: vh ? vh.auction_date : null } : vh ? { price: Math.round(vh.bid_price_man * 10000), src: "ledger", date: vh.auction_date } : null, ev, last: lastChg, cs });
    }
    return json({ model: name, months, last_month: lastM, today: new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10), cars: out });
  }

  // 期間内に売れた台数（車種 → 色／グレード×色）。在庫タブの「売れた色」用
  if (path === "/api/inventory/sold" && method === "GET") {
    const from = /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get("from") || "") ? url.searchParams.get("from") : "2000-01-01";
    const norm = (x) => String(x ?? "").normalize("NFKC").replace(/\s+/g, " ").trim();
    const cleanColor = (c) => norm(c).replace(/\d{1,2}\/\d{1,2}.*$/, "").replace(/\s+\d{2,4}\s*$/, "").replace(/\s*No\s*\S*/i, "").replace(/[★☆※]/g, "").replace(/\s*[(（][^()（）]*有[^()（）]*[)）]/g, "").replace(/^([白黒赤青銀灰紺緑茶])\d+$/, "$1").trim().replace(/\s+\d{2,4}$/, "").replace(/(?<=[^\d\s])-?\d{1,3}$/, "").trim() || "（色不明）";
    const gradeNorm = (g, car) => {
      let t = norm(g).split(/[■▼●★☆※◆◇□△▲]/)[0];
      for (let p = true; p;) { const u = t.replace(/\s*[(（][^()（）]*[)）]/g, " "); p = u !== t; t = u; }
      t = t.replace(/\b\d(?:\.\d)?\s*点/g, " ").replace(/中\d+/g, " ").replace(/\b\d{5,}\b/g, " ").replace(/\S*店/g, (x) => (/^(コンフォートP?|ファッション)/.test(x) ? x : " "));
      t = t.replace(/\s+/g, " ").trim();
      const c = norm(car); if (c && t.toUpperCase().startsWith(c.toUpperCase())) t = t.slice(c.length).trim();
      const nm = modelName(c); if (nm && t.toUpperCase().startsWith(nm.toUpperCase())) t = t.slice(nm.length).trim();
      if (nm === "N-VAN e:" || nm === "N-ONE e:") t = t.replace(/^e\s*[:：]\s*/i, "");
      return gradeCore(t.replace(/^[:：\-\s]+/, "")) || "（グレード不明）";
    };
    const { results } = await db.prepare("SELECT car_name, grade, color, contract_date, mileage, chassis_no, stock_no FROM sales_items WHERE contract_date >= ? AND COALESCE(channel,'') != 'exclude'").bind(from).all();
    // 年式：在庫（月初・現在庫）と仕入れ台帳から、車台番号・在庫番号、なければ「同じ車種で走行距離が近い（±300km）」ものを探す
    const frY = (t) => { const m = norm(t).match(/^(令和|平成|昭和)\s*0*(\d{1,2})年/); return m ? `${{ 令和: "R", 平成: "H", 昭和: "S" }[m[1]]}${Number(m[2])}` : ""; };
    const yrOf = (y) => (Number(y) >= 2019 ? "R" + (Number(y) - 2018) : Number(y) >= 1989 ? "H" + (Number(y) - 1988) : "");
    const { results: pi } = await db.prepare("SELECT car_name, first_reg, mileage_km, chassis_no, stock_no FROM inv_items").all();
    const { results: pv } = await db.prepare("SELECT car_name, year, mileage_km, chassis_no, control_no FROM vehicles WHERE year > 0 AND COALESCE(bid_price_man,0) > 0").all();
    const pool = new Map(), byCh = new Map(), bySn = new Map();
    const cn = (x) => String(x || "").toUpperCase().replace(/[-－‐\s　]/g, "");
    for (const r of pi) { const y = frY(r.first_reg); if (!y) continue; const e = { km: r.mileage_km, y }; (pool.get(modelKey(r.car_name)) || pool.set(modelKey(r.car_name), []).get(modelKey(r.car_name))).push(e); if (cn(r.chassis_no).length >= 5) byCh.set(cn(r.chassis_no), y); if (r.stock_no) bySn.set(r.stock_no, y); }
    for (const r of pv) { const y = yrOf(r.year); if (!y) continue; const e = { km: r.mileage_km, y }; (pool.get(modelKey(r.car_name)) || pool.set(modelKey(r.car_name), []).get(modelKey(r.car_name))).push(e); if (cn(r.chassis_no).length >= 5) byCh.set(cn(r.chassis_no), y); if (r.control_no) bySn.set(r.control_no, y); }
    // 仕入れ日を知るための在庫番号：同じ車種で走行距離がいちばん近い（±300km）在庫・仕入れ台帳の車から探す
    const pool2 = new Map();
    for (const r of pi) if (r.stock_no && r.mileage_km != null) (pool2.get(modelKey(r.car_name)) || pool2.set(modelKey(r.car_name), []).get(modelKey(r.car_name))).push({ km: r.mileage_km, sn: r.stock_no });
    for (const r of pv) if (r.control_no && r.mileage_km != null) (pool2.get(modelKey(r.car_name)) || pool2.set(modelKey(r.car_name), []).get(modelKey(r.car_name))).push({ km: r.mileage_km, sn: r.control_no });
    const snOf = (r) => {
      if (r.stock_no) return r.stock_no;
      if (r.mileage == null) return "";
      let bd = 301, sn = ""; for (const e of pool2.get(modelKey(r.car_name)) || []) { const d = Math.abs(e.km - r.mileage); if (d < bd) { bd = d; sn = e.sn; } }
      return sn;
    };
    const yearOf = (r) => {
      let y = (cn(r.chassis_no).length >= 5 && byCh.get(cn(r.chassis_no))) || (r.stock_no && bySn.get(r.stock_no)) || "";
      if (!y && r.mileage != null) { let bd = 301; for (const e of pool.get(modelKey(r.car_name)) || []) { if (e.km == null) continue; const d = Math.abs(e.km - r.mileage); if (d < bd) { bd = d; y = e.y; } } }
      return y || "不明";
    };
    for (const r of results) { const k = modelKey(r.car_name); if ((k === "NVAN" || k === "NONE") && /^\s*e\s*[:：]/i.test(norm(r.grade))) r.car_name = k === "NVAN" ? "N-VAN e:" : "N-ONE e:"; }
    const models = {};
    let withColor = 0;
    for (const r of results) {
      const name = modelName(norm(r.car_name));
      const m = (models[name] ||= { n: 0, colors: {}, grades: {} });
      m.n++;
      if (r.color) withColor++;
      const col = r.color ? cleanColor(r.color) : "（色不明）", gr = gradeNorm(r.grade, r.car_name);
      m.colors[col] = (m.colors[col] || 0) + 1;
      const g = (m.grades[gr] ||= { n: 0, colors: {}, years: {} });
      g.n++; g.colors[col] = (g.colors[col] || 0) + 1;
      const yr = yearOf(r); g.years ||= {}; g.years[yr] = (g.years[yr] || 0) + 1;
      // 売れた日数：在庫番号 Z26-1101-60 → 2026年11月1日に仕入れ。契約日までの日数
      const sn = /^Z(\d{2})-(\d{2})(\d{2})-/.exec(String(snOf(r) || "").trim().toUpperCase().replace(/[－‐]/g, "-"));
      if (sn && r.contract_date) {
        const b = Date.UTC(2000 + Number(sn[1]), Number(sn[2]) - 1, Number(sn[3])), c = Date.parse(String(r.contract_date).replace(/\//g, "-").slice(0, 10));
        const dd = Math.round((c - b) / 86400000);
        if (Number.isFinite(dd) && dd >= 0 && dd <= 1500) {
          m.dn = (m.dn || 0) + 1; m.dsum = (m.dsum || 0) + dd;
          const d = (g.d ||= { n: 0, sum: 0, cols: {} }); d.n++; d.sum += dd;
          const k = (d.cols[col] ||= [0, 0]); k[0]++; k[1] += dd;
        }
      }
    }
    return json({ from, total: results.length, with_color: withColor, models });
  }

  // 現在庫（検索用）：最新の月初在庫 − 今月の販売（型・走行距離で照合できた分）＋ 今月の仕入れ（仕入れ台帳）
  if (path === "/api/inventory/stock" && method === "GET") {
    const mo = (await db.prepare("SELECT month FROM inv_months WHERE item_count > 0 ORDER BY month DESC LIMIT 1").first())?.month;
    if (!mo) return json({ error: "月初在庫がまだ取り込まれていません" }, 404);
    const cleanColor = (c) => String(c ?? "").normalize("NFKC").replace(/\d{1,2}\/\d{1,2}.*$/, "").replace(/\s+\d{2,4}\s*$/, "").replace(/\s*No\s*\S*/i, "").replace(/[★☆※]/g, "").replace(/\s*[(（][^()（）]*有[^()（）]*[)）]/g, "").replace(/^\s*([白黒赤青銀灰紺緑茶])\d+\s*$/, "$1").trim().replace(/\s+\d{2,4}$/, "").replace(/(?<=[^\d\s])-?\d{1,3}$/, "").trim() || "（色不明）";
    const norm = (x) => String(x ?? "").normalize("NFKC").replace(/\s+/g, " ").trim();
    const snap = await db.prepare("SELECT value FROM app_settings WHERE key = 'stock_snapshot'").first().then((r) => (r ? JSON.parse(r.value) : null)).catch(() => null);
    const useSnap = !!(snap && snap.date >= mo + "-01"); // 月初在庫より新しい「現在庫」があれば、それを土台にする
    const { results: inv } = await db.prepare("SELECT car_name, maker, grade, color, mileage_km, stock_no, first_reg, planned_price, chassis_no FROM inv_items WHERE month = ?").bind(useSnap ? "snap" : mo).all();
    const { results: buy } = await db.prepare(`SELECT car_name, maker, grade, color, mileage_km, control_no, year, first_reg_month, planned_price_man, chassis_no FROM vehicles WHERE auction_date > ? AND COALESCE(bid_price_man,0) > 0 AND COALESCE(result,'') IN ('落札','成約','商談落札','') AND COALESCE(needs_review,0) >= 0`).bind(useSnap ? snap.date : mo + "-00").all();
    const { results: sold } = useSnap
      ? await db.prepare("SELECT car_name, mileage FROM sales_items WHERE contract_date > ? AND COALESCE(is_new,0) = 0").bind(snap.date).all()
      : await db.prepare("SELECT car_name, mileage FROM sales_items WHERE month = ? AND COALESCE(is_new,0) = 0").bind(mo).all();
    // グレードの表記ゆれをそろえる：（新型）などのかっこ書き・■以降のメモ・評価点・「中122」・管理番号・店名・先頭の車名を外す
    const gradeNorm = (g, car) => {
      let t = norm(g).split(/[■▼●★☆※◆◇□△▲]/)[0];
      for (let p = true; p;) { const u = t.replace(/\s*[(（][^()（）]*[)）]/g, " "); p = u !== t; t = u; }
      t = t.replace(/\b\d(?:\.\d)?\s*点/g, " ").replace(/中\d+/g, " ").replace(/\b\d{5,}\b/g, " ").replace(/\S*店/g, (x) => (/^(コンフォートP?|ファッション)/.test(x) ? x : " "));
      t = t.replace(/\s+/g, " ").trim();
      const c = norm(car); if (c && t.toUpperCase().startsWith(c.toUpperCase())) t = t.slice(c.length).trim();
      for (const nm of [modelName(c)]) { if (nm && t.toUpperCase().startsWith(nm.toUpperCase())) t = t.slice(nm.length).trim(); if (nm === "N-VAN e:" || nm === "N-ONE e:") t = t.replace(/^e\s*[:：]\s*/i, ""); }
      return gradeCore(t.replace(/^[:：\-\s]+/, "")) || "（グレード不明）";
    };
    // 「令和08年03月」→「R08-03」、西暦＋月 →「R07-05」
    const frInv = (t) => { const m = norm(t).match(/^(令和|平成|昭和)\s*0*(\d{1,2})年\s*0*(\d{1,2})月/); return m ? `${{ 令和: "R", 平成: "H", 昭和: "S" }[m[1]]}${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}` : norm(t); };
    const frVeh = (y, mo) => (y ? `R${String(y - 2018).padStart(2, "0")}${mo ? "-" + String(mo).padStart(2, "0") : ""}` : "");
    // 在庫番号 Z26-0805-04 →「R08-08-05」（仕入日）
    const buyDate = (no) => { const m = /^Z(\d{2})-(\d{2})(\d{2})-/.exec(no || ""); return m ? `R${String(2000 + Number(m[1]) - 2018).padStart(2, "0")}-${m[2]}-${m[3]}` : ""; };
    // 車名が「N-VAN」でも、グレードが「e:」で始まるものは N-VAN e: として扱う
    for (const r of [...inv, ...buy]) oemFix(r);
    for (const r of [...inv, ...buy]) { const k = modelKey(r.car_name); if ((k === "NVAN" || k === "NONE") && /^\s*e\s*[:：]/i.test(norm(r.grade))) r.car_name = k === "NVAN" ? "N-VAN e:" : "N-ONE e:"; }
    const haveStock = new Set(inv.map((r) => r.stock_no)); // 月初在庫にすでに入っている仕入れは、二重に数えない
    const items = [
      ...inv.map((r) => ({ key: modelKey(r.car_name), name: modelName(norm(r.car_name)), grade: gradeNorm(r.grade, r.car_name), gradeRaw: norm(r.grade), color: cleanColor(r.color), km: r.mileage_km, src: "base", gone: false, sn: r.stock_no, bd: buyDate(r.stock_no), fr: frInv(r.first_reg), pr: r.planned_price, ch: r.chassis_no, full: norm(r.car_name) })),
      ...buy.filter((r) => !haveStock.has(r.control_no)).map((r) => ({ key: modelKey(r.car_name), name: modelName(norm(r.car_name)), grade: gradeNorm(r.grade, r.car_name), gradeRaw: norm(r.grade), color: cleanColor(r.color), km: r.mileage_km, src: "buy", gone: false, sn: r.control_no, bd: buyDate(r.control_no), fr: frVeh(r.year, r.first_reg_month), pr: r.planned_price_man ? Math.round(r.planned_price_man * 10000) : null, ch: r.chassis_no, full: norm(r.car_name) })),
    ];
    const mk = new Map(); // 車種 → メーカー（いちばん多い表記）
    for (const r of [...inv, ...buy]) { const x = norm(r.maker).replace(/^(.*?)[\s　].*$/, "$1"); if (!x) continue; const k = modelKey(r.car_name), o = mk.get(k) || mk.set(k, new Map()).get(k); o.set(x, (o.get(x) || 0) + 1); }
    const makerOf = (k) => { const o = mk.get(k); return o ? [...o].sort((a, b) => b[1] - a[1])[0][0] : ""; };
    const byKey = new Map();
    for (const it of items) (byKey.get(it.key) || byKey.set(it.key, []).get(it.key)).push(it);
    let soldMatched = 0;
    for (const sl of sold) {
      const cand = (byKey.get(modelKey(sl.car_name)) || []).filter((c) => !c.gone);
      if (!cand.length || sl.mileage == null) continue;
      let best = null, bd = 1e9;
      for (const c of cand) { const d = c.km == null ? 1e8 : Math.abs(c.km - sl.mileage); if (d < bd) { bd = d; best = c; } }
      if (best && bd <= 300) { best.gone = true; soldMatched++; }
    }
    const models = new Map();
    for (const it of items) {
      if (it.gone) continue;
      const m = models.get(it.key) || models.set(it.key, { name: it.name, maker: makerOf(it.key), n: 0, base: 0, bought: 0, grades: new Map(), items: [] }).get(it.key);
      m.items.push([it.bd, it.sn, it.fr, it.grade, it.color, it.km, it.pr, it.ch, it.src === "buy" ? 1 : 0, it.gradeRaw]);
      m.n++; it.src === "buy" ? m.bought++ : m.base++;
      const g = m.grades.get(it.grade) || m.grades.set(it.grade, { grade: it.grade, n: 0, colors: new Map() }).get(it.grade);
      g.n++; g.colors.set(it.color, (g.colors.get(it.color) || 0) + 1);
    }
    const out = [...models.values()].map((m) => ({ name: m.name, maker: m.maker, n: m.n, base: m.base, bought: m.bought, items: m.items.sort((a, b) => String(a[3]).localeCompare(String(b[3]), "ja") || String(a[0]).localeCompare(String(b[0]))),
      grades: [...m.grades.values()].map((g) => ({ grade: g.grade, n: g.n, colors: [...g.colors].sort((a, b) => b[1] - a[1]) })).sort((a, b) => b.n - a.n) })).sort((a, b) => b.n - a.n);
    // 競合落品トラッカーのAIに、自社の現在庫を渡す（?push=1 のとき）
    if (url.searchParams.get("push") === "1" && env.TRACKER && env.TRACKER_TOKEN) {
      try {
        const yr = (fr) => { const m = /^R(\d{2})/.exec(fr || ""); return m ? 2018 + Number(m[1]) : null; };
        const its = [];
        for (const m of out) for (const it of m.items) { const p = Number(it[6]); its.push([m.maker, m.name, yr(it[2]), it[5], p > 0 ? Math.round(p / 1000) / 10 : null]); }
        await env.TRACKER.fetch(new Request("https://carsensor-tracker.internal/api/own-stock", { method: "POST", headers: { "x-mms-token": env.TRACKER_TOKEN, "content-type": "application/json" }, body: JSON.stringify({ date: (snap && snap.date) || mo, items: its }) }));
      } catch {}
    }
    return json({ month: mo, snapshot: useSnap ? snap : null, base: inv.length, bought: buy.filter((r) => !haveStock.has(r.control_no)).length, sold_matched: soldMatched, sold_month: sold.length, total: out.reduce((x, m) => x + m.n, 0), models: out });
  }

  // データ更新日（ヘッダーのロゴの下に出す）
  if (path === "/api/inventory/updated" && method === "GET") {
    const u = await dataUpdates(db), both = (u.stock || []).filter((d) => (u.sales || []).includes(d)).sort();
    return json({ date: both.length ? both[both.length - 1] : null, stock: (u.stock || []).slice(-1)[0] || null, sales: (u.sales || []).slice(-1)[0] || null });
  }
  // 保存済みの在庫のうち、グレードに【OEM】とあるものの車名・メーカーを付け直す（数え直し用）
  if (path === "/api/inventory/oem-fix" && method === "POST") {
    const { results } = await db.prepare("SELECT rowid AS id, car_name, maker, grade FROM inv_items WHERE grade LIKE '%OEM%'").all();
    const st = []; let n = 0;
    for (const r of results) {
      const o = { car_name: r.car_name, maker: r.maker, grade: r.grade }; oemFix(o);
      if (o.car_name !== r.car_name || o.maker !== r.maker) { st.push(db.prepare("UPDATE inv_items SET car_name = ?, maker = ? WHERE rowid = ?").bind(o.car_name, o.maker, r.id)); n++; }
    }
    const { results: sres } = await db.prepare("SELECT rowid AS id, car_name, grade FROM sales_items WHERE grade LIKE '%OEM%'").all();
    let ns = 0;
    for (const r of sres) {
      const o = { car_name: r.car_name, grade: r.grade }; oemFix(o);
      if (o.car_name !== r.car_name) { st.push(db.prepare("UPDATE sales_items SET car_name = ? WHERE rowid = ?").bind(o.car_name, r.id)); ns++; }
    }
    for (let k = 0; k < st.length; k += 50) await db.batch(st.slice(k, k + 50));
    return json({ ok: true, checked: results.length, changed: n, sales_checked: sres.length, sales_changed: ns });
  }
  if (path === "/api/inventory" && method === "POST") {
    const month = url.searchParams.get("month") || "";
    const rows = parseDelimited(await request.text());
    if (rows.length < 2) return json({ error: "データ行がありません" }, 400);
    const head = rows[0].map(clean);

    // 販売データCSV なら契約日付の月ごとに入れ替える
    if (head.includes("伝票No") && (head.includes("契約日付") || head.includes("日付"))) {
      const recs = parseSales(rows);
      if (!recs.length) return json({ error: "販売データの行が見つかりません" }, 400);
      const byMonth = {};
      for (const r of recs) (byMonth[r.contract_date.slice(0, 7)] ||= []).push(r);
      const filename = url.searchParams.get("filename") || "";
      // 新車の販売データ：ファイル名に「新車」を含む、または new=1。新車は新車どうしで入れ替え（中古車の分は消さない）
      const isNew = url.searchParams.get("new") === "1" || filename.includes("新車") ? 1 : 0;
      const stmts = [];
      for (const [mo, list0] of Object.entries(byMonth)) {
        let list = list0;
        if (isNew) {
          // 新車のファイルの伝票は、すでに中古車の分として入っていても重ならないよう、そちらを消して新車に入れ替える
          for (const r of list0) if (r.slip_no) stmts.push(db.prepare("DELETE FROM sales_items WHERE month = ? AND slip_no = ? AND COALESCE(is_new, 0) = 0").bind(mo, r.slip_no));
        } else {
          // 通常の販売データを取り込み直しても、新車にした伝票は新車のまま（重ねて入れない）
          const { results: nw } = await db.prepare("SELECT slip_no FROM sales_items WHERE month = ? AND is_new = 1").bind(mo).all();
          const have = new Set(nw.map((x) => x.slip_no));
          list = list0.filter((r) => !have.has(r.slip_no));
          // 新車にした伝票も、ファイルに担当者があれば担当者だけは更新する
          for (const r of list0) if (have.has(r.slip_no) && r.staff) stmts.push(db.prepare("UPDATE sales_items SET staff = ? WHERE month = ? AND slip_no = ? AND is_new = 1").bind(r.staff, mo, r.slip_no));
        }
        // 担当者の列が無いファイルで取り込み直しても、すでに入っている担当者は消さない
        if (list.some((r) => r.staff === undefined || r.mileage === undefined || r.first_reg === undefined)) {
          const { results: sf } = await db.prepare("SELECT slip_no, staff, grade, mileage, color, first_reg FROM sales_items WHERE month = ?").bind(mo).all();
          const sm = new Map(sf.map((x) => [x.slip_no, x]));
          for (const r of list) { const o = sm.get(r.slip_no) || {}; if (r.staff === undefined) r.staff = o.staff || null; if (r.grade === undefined) r.grade = o.grade || null; if (r.mileage === undefined) r.mileage = o.mileage ?? null; if (r.color === undefined) r.color = o.color || null; if (r.first_reg === undefined) r.first_reg = o.first_reg || null; }
        }
        // append=1：月を丸ごと入れ替えず、ファイルの伝票だけ入れ替え／追加する（一部の日だけのCSV用）
        if (url.searchParams.get("append") === "1") {
          for (const r of list) if (r.slip_no) stmts.push(db.prepare("DELETE FROM sales_items WHERE month = ? AND slip_no = ? AND COALESCE(is_new, 0) = ?").bind(mo, r.slip_no, isNew));
        } else stmts.push(db.prepare("DELETE FROM sales_items WHERE month = ? AND COALESCE(is_new, 0) = ?").bind(mo, isNew));
        for (const r of list) {
          stmts.push(db.prepare("INSERT INTO sales_items (month, slip_no, contract_date, delivery_date, car_name, price, discount, sales_amount, filename, stock_no, chassis_no, customer, channel, cost, is_new, staff, grade, mileage, color, first_reg) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
            .bind(mo, r.slip_no, r.contract_date, r.delivery_date, r.car_name, r.price, r.discount, r.sales_amount, filename, r.stock_no, r.chassis_no, r.customer || null, salesChannel(r), r.cost, isNew, r.staff ?? null, r.grade ?? null, r.mileage ?? null, r.color ?? null, r.first_reg ?? null));
        }
      }
      for (let i = 0; i < stmts.length; i += 200) await db.batch(stmts.slice(i, i + 200));
      const linked = recs.filter((r) => r.stock_no || r.chassis_no).length;
      const chCount = { retail: 0, wholesale: 0, exclude: 0 };
      for (const r of recs) { const c = salesChannel(r); if (c) chCount[c]++; }
      let perf = null;
      try { perf = await syncPerformance(env); } catch (e) { perf = { ok: false, error: String(e && e.message || e) }; } // 失敗しても取り込みは成功にする
      await markUpload(db, "sales");
      return json({ ok: true, perf, kind: "sales", linked, channels: recs.some((r) => r.customer) ? chCount : null, months: Object.fromEntries(Object.entries(byMonth).map(([k, v]) => [k, v.length])), count: recs.length });
    }

    // 現在庫のスナップショット（在庫一覧表-YYYYMMDD.csv、または snapshot=YYYY-MM-DD）：月初在庫とは別に「いまの在庫」として保存
    const snapM = url.searchParams.get("snapshot") || (!month && /在庫一覧表.*?(\d{4})(\d{2})(\d{2})/.exec(url.searchParams.get("filename") || "")?.slice(1, 4).join("-")) || "";
    if (snapM) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(snapM)) return json({ error: "スナップショットの日付が分かりません" }, 400);
      const hd = head.map((h) => HEADER_MAP[h] || null);
      if (!hd.includes("stock_no")) return json({ error: "在庫Noの列がありません" }, 400);
      const its = [];
      for (const r of rows.slice(1)) {
        const v = {}; hd.forEach((k, i) => { if (k) v[k] = clean(r[i]); });
        if (!v.stock_no && !v.chassis_no) continue;
        oemFix(v);
        its.push(COLS.map((c) => { const x = v[c] ?? ""; if (!NUM.has(c)) return x; const n = Number(String(x).replace(/[,円km\s]/g, "")); return x === "" || !Number.isFinite(n) ? null : Math.round(n); }));
      }
      const st = [db.prepare("DELETE FROM inv_items WHERE month = 'snap'")];
      const insS = `INSERT INTO inv_items (month, ${COLS.join(",")}) VALUES ('snap', ${COLS.map(() => "?").join(",")})`;
      for (const it of its) st.push(db.prepare(insS).bind(...it));
      st.push(db.prepare("INSERT INTO app_settings (key, value) VALUES ('stock_snapshot', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now','localtime')").bind(JSON.stringify({ date: snapM, filename: url.searchParams.get("filename") || "", count: its.length })));
      for (let i = 0; i < st.length; i += 200) await db.batch(st.slice(i, i + 200));
      await markUpload(db, "stock");
      return json({ ok: true, kind: "snapshot", date: snapM, count: its.length });
    }
    if (!MONTH_RE.test(month)) return json({ error: "何月の在庫か分かりません。ファイル名に年月（例: 202610）を入れるか、「月」を選んでください" }, 400);
    const header = head.map((h) => HEADER_MAP[h] || null);
    if (!header.includes("stock_no") && !header.includes("chassis_no")) {
      return json({ error: "月初在庫（在庫No・車台番号の列）でも販売データ（伝票No・契約日付の列）でもないCSVです" }, 400);
    }
    const items = [];
    for (const r of rows.slice(1)) {
      const v = {};
      header.forEach((k, i) => { if (k) v[k] = clean(r[i]); });
      if (!v.stock_no && !v.chassis_no) continue;
      oemFix(v);
      items.push(COLS.map((c) => {
        const x = v[c] ?? "";
        if (!NUM.has(c)) return x;
        const n = Number(String(x).replace(/[,円km\s]/g, ""));
        return x === "" || !Number.isFinite(n) ? null : Math.round(n);
      }));
    }
    const stmts = [
      db.prepare("DELETE FROM inv_items WHERE month = ?").bind(month),
      db.prepare("INSERT INTO inv_months (month, filename, item_count) VALUES (?, ?, ?) ON CONFLICT(month) DO UPDATE SET filename = excluded.filename, item_count = excluded.item_count, uploaded_at = datetime('now','localtime')")
        .bind(month, url.searchParams.get("filename") || "", items.length),
    ];
    const ins = `INSERT INTO inv_items (month, ${COLS.join(",")}) VALUES (?, ${COLS.map(() => "?").join(",")})`;
    for (const it of items) stmts.push(db.prepare(ins).bind(month, ...it));
    for (let i = 0; i < stmts.length; i += 200) await db.batch(stmts.slice(i, i + 200));
    return json({ ok: true, kind: "inventory", month, count: items.length });
  }

  // 車名ごとの回転率（その車の販売台数 ÷ その車の月初在庫）
  const mm = path.match(/^\/api\/turnover\/(\d{4}-\d{2})\/models$/);
  if (mm && method === "GET") {
    const month = mm[1];
    const { results: stock } = await db.prepare("SELECT car_name FROM inv_items WHERE month = ?").bind(month).all();
    const { results: sold } = await db.prepare(`SELECT car_name, price, discount, cost, is_new FROM sales_items WHERE month = ? ${channelSql(ch)}`).bind(month).all();
    const models = groupModels(stock, sold, tax, oem);
    models.sort((a, b) => (b.rate ?? -1) - (a.rate ?? -1) || b.sold - a.sold || a.name.localeCompare(b.name, "ja"));
    return json({ month, opening: stock.length, sold: sold.length, models });
  }

  // 週ごとの回転率（その週の販売台数 ÷ その月の月初在庫）。週は月曜〜日曜で、月の初めと終わりは月の中だけで区切る
  const wk = path.match(/^\/api\/turnover\/(\d{4}-\d{2})\/weeks$/);
  if (wk && method === "GET") {
    const month = wk[1];
    const inv = await db.prepare("SELECT item_count FROM inv_months WHERE month = ?").bind(month).first();
    const opening = inv?.item_count || null;
    const { results } = await db.prepare(`SELECT contract_date AS d, COUNT(*) AS n, SUM(CASE WHEN ${grossOk()} THEN ${grossSql(tax)} END) AS g, SUM(CASE WHEN ${grossOk()} THEN 1 ELSE 0 END) AS gn
      FROM sales_items s WHERE month = ? ${channelSql(ch)} GROUP BY contract_date`).bind(month).all();
    const byDay = Object.fromEntries(results.map((r) => [r.d, r]));
    const through = results.reduce((x, r) => (r.d && r.d > x ? r.d : x), "");
    const weeks = [];
    let w = null;
    for (const d of daysOfMonth(month)) {
      const dow = new Date(d + "T00:00:00Z").getUTCDay();
      if (!w || dow === 1) { w = { no: weeks.length + 1, from: d, to: d, days: 0, off_days: 0, sold: 0, g: 0, gn: 0 }; weeks.push(w); }
      w.to = d; w.days++; if (isOffDay(d)) w.off_days++;
      const r = byDay[d];
      if (r) { w.sold += r.n; w.g += r.g || 0; w.gn += r.gn || 0; }
    }
    for (const x of weeks) {
      x.rate = opening ? x.sold / opening : null;
      x.gross_avg = x.gn ? Math.round(x.g / x.gn) : null;
      x.status = !through || x.from > through ? "future" : x.to > through ? "partial" : "done";
      delete x.g; delete x.gn;
    }
    return json({ month, opening, through, weeks });
  }

  // 車の種類ごとの回転率の推移（月初在庫と販売データがそろっている月だけ）
  if (path === "/api/turnover/history" && method === "GET") {
    const { results: months } = await db.prepare(
      "SELECT m.month FROM inv_months m WHERE EXISTS (SELECT 1 FROM sales_items s WHERE s.month = m.month) ORDER BY m.month"
    ).all();
    const out = { months: [], models: {} };
    for (const { month } of months) {
      const { results: stock } = await db.prepare("SELECT car_name FROM inv_items WHERE month = ?").bind(month).all();
      const { results: sold } = await db.prepare(`SELECT car_name, price, discount, cost, is_new FROM sales_items WHERE month = ? ${channelSql(ch)}`).bind(month).all();
      out.months.push({ month, opening: stock.length, sold: sold.length, rate: stock.length ? sold.length / stock.length : null });
      for (const g of groupModels(stock, sold, tax, oem)) {
        const m = (out.models[g.key] ||= { name: g.name, points: {} });
        m.points[month] = { opening: g.opening, sold: g.sold, rate: g.rate, gross_avg: g.gross_avg };
      }
    }
    return json(out);
  }

  // ある車種の、その月に売れた車（年式・距離・色・グレードは月初在庫と仕入れ台帳から）
  const ms = path.match(/^\/api\/turnover\/(\d{4}-\d{2})\/model-sales$/);
  if (ms && method === "GET") {
    const month = ms[1], key = url.searchParams.get("key") || "";
    const { results } = await db.prepare(`SELECT * FROM sales_items WHERE month = ? ${channelSql(ch)} ORDER BY contract_date, slip_no`).bind(month).all();
    const list = results.filter((r) => modelKey(r.car_name, oem) === key);
    const out = [];
    for (const r of list) {
      let inv = null;
      if (r.stock_no) inv = await db.prepare("SELECT * FROM inv_items WHERE stock_no = ? ORDER BY month DESC LIMIT 1").bind(r.stock_no).first();
      if (!inv && r.chassis_no) inv = await db.prepare("SELECT * FROM inv_items WHERE chassis_no = ? ORDER BY month DESC LIMIT 1").bind(r.chassis_no).first();
      const chassis = r.chassis_no || inv?.chassis_no || "";
      let veh = null;
      const n = chassis.toUpperCase().replace(/[-－‐\s　]/g, "");
      if (n.length >= 5) {
        veh = await db.prepare("SELECT grade, year, mileage_km, color FROM vehicles WHERE REPLACE(REPLACE(UPPER(chassis_no),'-',''),' ','') = ? ORDER BY id DESC LIMIT 1").bind(n).first().catch(() => null);
      }
      // 在庫Noも車台番号も無い販売データ（契約データCSV）は、契約データ自身のグレード・距離・色を使い、
      // 年式は「距離と色が同じ」月初在庫の車（同じ車種）から探す
      if (!inv && r.mileage != null) {
        const { results: cand } = await db.prepare("SELECT * FROM inv_items WHERE mileage_km = ? ORDER BY month DESC").bind(r.mileage).all().catch(() => ({ results: [] }));
        const same = cand.filter((c) => modelKey(c.car_name, oem) === key);
        inv = same.find((c) => c.color && r.color && c.color === r.color) || (same.length === 1 ? same[0] : null);
      }
      const wa = (t) => { const m = String(t || "").normalize("NFKC").match(/^(令和|平成|昭和)\s*0*(\d{1,2})年\s*0*(\d{1,2})月/); return m ? `${{ 令和: "R", 平成: "H", 昭和: "S" }[m[1]]}${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}` : String(t || ""); };
      out.push({
        contract_date: r.contract_date, car_name: (r.car_name || "").split(/[▼■●★☆◇◆※□△▲]/)[0].trim() || inv?.car_name || "",
        year: r.first_reg || (inv?.first_reg ? wa(inv.first_reg) : (veh?.year ? "R" + String(veh.year - 2018).padStart(2, "0") : "")),
        mileage_km: r.mileage ?? inv?.mileage_km ?? veh?.mileage_km ?? null,
        color: r.color || inv?.color || veh?.color || "",
        grade: r.grade || inv?.grade || veh?.grade || "",
        price: netPrice(r), list_price: r.price, discount: r.discount ? -Math.abs(r.discount) : 0, cost: r.cost, gross: grossOf(r, tax), customer: r.customer, channel: r.channel, linked: !!inv,
      });
    }
    return json({ month, rows: out, linkable: true });
  }

  // その月の販売データ一覧
  const sl = path.match(/^\/api\/turnover\/(\d{4}-\d{2})\/sales$/);
  if (sl && method === "GET") {
    const { results } = await db.prepare("SELECT * FROM sales_items WHERE month = ? ORDER BY contract_date, slip_no").bind(sl[1]).all();
    return json({ month: sl[1], rows: results });
  }

  // 販売データを月ごと削除
  const sd = path.match(/^\/api\/sales\/(\d{4}-\d{2})$/);
  if (sd && method === "DELETE") {
    await db.prepare("DELETE FROM sales_items WHERE month = ?").bind(sd[1]).run();
    return json({ ok: true });
  }

  // 月初在庫を削除
  const dm = path.match(/^\/api\/inventory\/(\d{4}-\d{2})$/);
  if (dm && method === "DELETE") {
    await db.batch([
      db.prepare("DELETE FROM inv_items WHERE month = ?").bind(dm[1]),
      db.prepare("DELETE FROM inv_months WHERE month = ?").bind(dm[1]),
    ]);
    return json({ ok: true });
  }

  return null;
}

// ---- 当月の着地予想 ----------------------------------------------------------------
// 祝日（内閣府の「国民の祝日」。振替休日・国民の休日を含む）
const JP_HOLIDAYS = new Set([
  "2026-01-01", "2026-01-12", "2026-02-11", "2026-02-23", "2026-03-20", "2026-04-29", "2026-05-03", "2026-05-04", "2026-05-05", "2026-05-06",
  "2026-07-20", "2026-08-11", "2026-09-21", "2026-09-22", "2026-09-23", "2026-10-12", "2026-11-03", "2026-11-23",
  "2027-01-01", "2027-01-11", "2027-02-11", "2027-02-23", "2027-03-22", "2027-04-29", "2027-05-03", "2027-05-04", "2027-05-05",
  "2027-07-19", "2027-08-11", "2027-09-20", "2027-09-23", "2027-10-11", "2027-11-03", "2027-11-23",
]);
const dayStr = (y, mo, d) => `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
export const isOffDay = (s) => { const w = new Date(s + "T00:00:00Z").getUTCDay(); return w === 0 || w === 6 || JP_HOLIDAYS.has(s); };
export function daysOfMonth(month) {
  const [y, mo] = month.split("-").map(Number), n = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return Array.from({ length: n }, (_, i) => dayStr(y, mo, i + 1));
}
// 当月（日本時間）の販売台数から、月末の台数と回転率を予想する。
// 土日祝は平日より売れるので、過去の月の「土日祝1日あたり ÷ 平日1日あたり」の比で重みを付ける。
async function forecastOf(db, months, ch) {
  const now = new Date(Date.now() + 9 * 3600e3), cur = now.toISOString().slice(0, 7);
  const m = months.find((x) => x.month === cur);
  if (!m || !m.sold) return null;
  const { results } = await db.prepare(`SELECT month, contract_date AS d, COUNT(*) AS n FROM sales_items s WHERE 1=1 ${channelSql(ch)} GROUP BY month, contract_date`).all();
  const byDay = {}, pastMonths = new Set();
  let through = "";
  for (const r of results) {
    if (!r.d) continue;
    byDay[r.d] = (byDay[r.d] || 0) + r.n;
    if (r.month === cur) { if (r.d > through) through = r.d; } else pastMonths.add(r.month);
  }
  if (!through) return null;
  // 過去の月から、土日祝と平日の売れ方の比を出す（データが少なければ 1.5 倍とみなす）
  let offN = 0, offD = 0, wkN = 0, wkD = 0;
  for (const pm of pastMonths) for (const d of daysOfMonth(pm)) { if (isOffDay(d)) { offN += byDay[d] || 0; offD++; } else { wkN += byDay[d] || 0; wkD++; } }
  const ratio = offD && wkD && wkN && offN ? (offN / offD) / (wkN / wkD) : 1.5;
  let elW = 0, elO = 0, restW = 0, restO = 0;
  for (const d of daysOfMonth(cur)) { if (d <= through) (isOffDay(d) ? elO++ : elW++); else (isOffDay(d) ? restO++ : restW++); }
  const done = elW + elO * ratio, total = done + restW + restO * ratio;
  if (!done) return null;
  const factor = total / done, sold = Math.round(m.sold * factor);
  return {
    month: cur, through, factor, sold, rate: m.item_count ? (m.sold * factor) / m.item_count : null,
    ratio: Math.round(ratio * 100) / 100, rest_weekday: restW, rest_off: restO, done_weekday: elW, done_off: elO,
  };
}
