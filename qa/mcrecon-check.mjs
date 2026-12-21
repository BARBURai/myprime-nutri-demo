// בדיקה מול מניצ'ט, הרצת ניסיון. v9.45
//
// מריצה את `api/admin.js` האמיתי מול גיליון, Redis ומניצ'ט מדומים. בלי רשת.
// העיקר: **שום דבר לא נכתב לשורות בשרת ולא למניצ'ט**, ומה שהיה משתנה מוצג.
//
//   node qa/mcrecon-check.mjs

import adminHandler from "../api/admin.js";
import { reconDiff, reconTargets, reconRun, reconHtml, changeText, endOf, endText, noMailList, RECON_FOUND, RECON_DAY, RECON_NOMAIL } from "../api/_mcrecon.js";

const KEY = "test-admin-key";
process.env.ADMIN_KEY = KEY;
process.env.CRON_SECRET = "cron-s";
process.env.ACCESS_SHEET_CSV_URL = "https://sheet.test/csv";
process.env.UPSTASH_REDIS_REST_URL = "https://redis.test";
process.env.UPSTASH_REDIS_REST_TOKEN = "t";
process.env.MANYCHAT_TOKEN = "mc-t";
delete process.env.MC_SYNC_SECRET;
delete process.env.VERCEL_ENV;

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("  ✗ " + m); } };

const sunday = (weeksAgo) => {
  const now = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Jerusalem" }));
  const d = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  d.setUTCDate(d.getUTCDate() - d.getUTCDay() - 7 * weeksAgo);
  return d.toISOString().slice(0, 10);
};
const S1 = sunday(2), S2 = sunday(1), OLD = sunday(60);
const START = "360 - FINAL  PERSONAL START";

// ===== 1. החישוב לבד =====
const row = (o) => ({ cells: { ID: "972500000001", CF_EMAIL: "a@x.com", [START]: S1 + " 12:00", "קבוצה": "א", "ביטלה": "", SMART: "TRUE", ...o }, tags: ["SMART"], src: "mc" });
const sub = (cf, tags) => ({ id: "1", custom_fields: Object.entries({ WA_PHONE: "972500000001", CF_EMAIL: "a@x.com", [START]: S1 + "T12:00:00+02:00", "קבוצה": "א", ...cf }).map(([name, value]) => ({ name, value })), tags: (tags || ["SMART"]).map((name) => ({ name })) });

let d = reconDiff(row({}), sub({}));
ok(d.kind === "same", "זהה: אין הבדל, קיבלתי " + JSON.stringify(d));
d = reconDiff(row({}), sub({}, ["SMART", "360 ביטלה ❌❌❌"]));
ok(d.kind === "diff" && d.changes.some((e) => e.field === "mc:cancelled" && e.to === "1"), "ביטול במניצ'ט שלא הגיע לשרת (לובה)");
d = reconDiff(row({}), sub({ [START]: S2 + "T12:00:00+02:00" }));
ok(d.changes.some((e) => e.field === "mc:start" && e.from === S1 && e.to === S2), "תאריך אחר במניצ'ט");
d = reconDiff(row({}), sub({ [START]: "" }));
ok(d.changes.some((e) => e.field === "mc:start" && e.empty), "תאריך שהתרוקן במניצ'ט מסומן ריק");
d = reconDiff(row({}), sub({ CF_EMAIL: "" }));
ok(d.changes.some((e) => e.field === "mc:email" && e.empty && e.from === "a@x.com"), "מייל ריק במניצ'ט (מירית) מסומן ריק");
d = reconDiff(row({}), sub({ CF_EMAIL: "new@x.com" }));
ok(d.changes.some((e) => e.field === "mc:email" && e.to === "new@x.com"), "מייל אחר במניצ'ט");
d = reconDiff(row({}), sub({ "קבוצה": "ב" }));
ok(d.changes.some((e) => e.field === "mc:group" && e.from === "א" && e.to === "ב"), "קבוצה אחרת");
d = reconDiff(null, sub({}));
ok(d.kind === "missing", "אין שורה בשרת וחברה במניצ'ט: חסרה");
d = reconDiff(row({}), sub({ [START]: "" }, ["אחרת"]));
ok(d.kind === "remove", "במניצ'ט כבר לא חברה: יוצאת");
// הקפאה וביטול בתהליך: רק כששתיהן עם תגיות
d = reconDiff(row({}), sub({}, ["SMART", "הקפאה"]));
ok(d.changes.some((e) => e.field === "mc:freeze" && e.to === "1"), "הקפאה במניצ'ט");
d = reconDiff({ ...row({}), tags: undefined }, sub({}, ["SMART", "הקפאה"]));
ok(!d.changes.some((e) => e.field === "mc:freeze"), "שורה מהייבוא בלי תגיות: הקפאה לא נקראת כשינוי");
// שורה מהייבוא בפורמט של הגיליון, אותו יום ראשון: זהה
d = reconDiff({ cells: { ID: "972500000001", CF_EMAIL: "A@X.com", [START]: S1.slice(8) + "/" + S1.slice(5, 7) + "/" + S1.slice(0, 4) + " 12:00:00", "קבוצה": "א", SOLO10WEEK: "TRUE" }, src: "import" }, sub({}));
ok(d.kind === "same", "שורה מהייבוא בפורמט אחר, אותו מחזור ואותו מסלול: זהה, קיבלתי " + JSON.stringify(d.changes));

ok(changeText({ field: "mc:start", from: "2026-12-06", to: "2026-12-13" }) === "תאריך התחלה: בשרת 06.12.2026, במניצ'ט 13.12.2026", "נוסח התאריך");
ok(changeText({ field: "mc:cancelled", to: "1" }) === "סומנה במניצ'ט כמבטלת 360", "נוסח הביטול");

// הסבב: רק מי שלא נבדקה היום, ותקלה אינה מסומנת כנבדקה
const tg = { "1": { email: "a" }, "2": { email: "b" }, "3": { email: "c" } };
let rr = await reconRun({ targets: tg, today: "2026-12-18", day: { "1": "2026-12-18" }, find: async (p) => (p === "3" ? { ok: false } : { ok: true, list: [] }), getRow: async () => null });
ok(rr.ran === 1 && rr.failed === 1 && rr.day["2"] && !rr.day["3"] && !rr.day["1"], "רק מי שלא נבדקה, ותקלה מנוסה שוב");
ok(rr.found["2"].kind === "notfound", "לא נמצאה במניצ'ט");
rr = await reconRun({ targets: tg, today: "2026-12-18", day: {}, cap: 2, find: async () => ({ ok: true, list: [{}, {}] }), getRow: async () => null });
ok(rr.ran === 2 && rr.found["1"].kind === "multi", "עד התקרה, ושני אנשי קשר מסומנים");
ok(reconHtml({ found: {}, last: null }).includes("הבדיקה עוד לא רצה"), "דף ריק");

// ===== 1ב. סוף הגישה במניצ'ט. v9.47 =====
const withEnd = (v, byId) => ({ id: "9", tags: [], custom_fields: [{ name: "WA_PHONE", value: "1" }, byId ? { id: 15235599, name: "שם אחר", value: v } : { name: "סוף גישה לתוכנית", value: v }] });
ok(endOf(withEnd("2027-01-11T12:00:00+02:00")) === "2027-01-11", "השדה נקרא לפי השם");
ok(endOf(withEnd("2027-01-11T12:00:00+02:00", true)) === "2027-01-11", "השדה נקרא לפי המספר גם אם השם שונה");
ok(endOf(withEnd(null)) === "" && endOf({}) === "", "שדה ריק או חסר: ריק");
const one = { "1": { email: "a", name: "א" } };
const gr = async () => JSON.parse(JSON.stringify(row({})));
const subEnd = (v) => { const x = sub({}); x.custom_fields.push({ name: "סוף גישה לתוכנית", value: v }); return x; };
rr = await reconRun({ targets: { "972500000001": one["1"] }, today: "2026-12-18", day: {}, ends: { "972500000001": "2027-01-11" }, sent: { "972500000001": "2027-01-11" }, find: async () => ({ ok: true, list: [subEnd("2027-01-11T12:00:00+02:00")] }), getRow: gr });
ok(rr.clear.includes("972500000001") && !rr.found["972500000001"], "התאריך במניצ'ט נכון: אינה ברשימה");
rr = await reconRun({ targets: { "972500000001": one["1"] }, today: "2026-12-18", day: {}, ends: { "972500000001": "2027-01-11" }, sent: { "972500000001": "2027-01-11" }, find: async () => ({ ok: true, list: [subEnd("2026-12-25T12:00:00+02:00")] }), getRow: gr });
let fe = rr.found["972500000001"];
ok(fe && fe.kind === "end" && fe.endIssue.want === "2027-01-11" && fe.endIssue.have === "2026-12-25" && !fe.endIssue.pending, "תאריך אחר במניצ'ט, והשרת חושב שכתב: בעיה אמיתית");
ok(!rr.clear.includes("972500000001"), "ולא מנוקה מהרשימה");
rr = await reconRun({ targets: { "972500000001": one["1"] }, today: "2026-12-18", day: {}, ends: { "972500000001": "2027-01-11" }, sent: {}, find: async () => ({ ok: true, list: [sub({})] }), getRow: gr });
fe = rr.found["972500000001"];
ok(fe && fe.kind === "end" && fe.endIssue.have === "" && fe.endIssue.pending, "חסר במניצ'ט והשרת עוד לא כתב: ממתין");
rr = await reconRun({ targets: { "972500000001": one["1"] }, today: "2026-12-18", day: {}, ends: { "972500000001": "2027-01-11" }, sent: { "972500000001": "2027-01-11" }, find: async () => ({ ok: true, list: [subEnd("")] }), getRow: async () => row({}) });
ok(rr.found["972500000001"] && rr.found["972500000001"].endIssue && rr.found["972500000001"].endIssue.have === "", "נמחק במניצ'ט אחרי שנכתב: מופיע");
rr = await reconRun({ targets: { "972500000001": one["1"] }, today: "2026-12-18", day: {}, find: async () => ({ ok: true, list: [sub({})] }), getRow: gr });
ok(!rr.found["972500000001"], "בלי רשימת תאריכים (תקלה בקריאה): לא משווים את השדה");
rr = await reconRun({ targets: { "972500000001": one["1"] }, today: "2026-12-18", day: {}, ends: { "972500000001": "2027-01-11" }, sent: { "972500000001": "2027-01-11" }, find: async () => ({ ok: true, list: [(() => { const x = subEnd("2026-12-25"); x.tags.push({ name: "360 ביטלה ❌❌❌" }); return x; })()] }), getRow: gr });
fe = rr.found["972500000001"];
ok(fe && fe.kind === "diff" && fe.endIssue && fe.changes.some((e) => e.field === "mc:cancelled"), "ביטול וגם תאריך שונה: שניהם מוצגים");
ok(endText({ want: "2027-01-11", have: "2026-12-25", pending: false }) === "סוף גישה: לפי השרת 11.01.2027, במניצ'ט 25.12.2026", "נוסח התאריך השונה");
ok(endText({ want: "2027-01-11", have: "", pending: true }).includes("במניצ'ט ריק") && endText({ want: "2027-01-11", have: "", pending: true }).includes("ייכתב בריצה הקרובה"), "נוסח הממתין");
const nm = noMailList([
  { phone: "1", first: "יהודית", last: "ש", start: "2026-11-15", end: "2027-05-15", sheetNewApp: true },
  { phone: "2", start: "2026-11-15", end: "2027-05-15", sheetNewApp: false },
  { phone: "3", start: "2026-11-15", end: "2027-05-15", sheetNewApp: true, cancelled: true },
  { phone: "4", start: "2025-01-05", end: "2025-06-01", sheetNewApp: true },
  { phone: "5", start: "", sheetNewApp: true },
], "2026-12-21");
ok(nm.length === 1 && nm[0].phone === "1" && nm[0].name === "יהודית ש", "בלי מייל: רק באפליקציה החדשה, לא ביטלה, עם התחלה, והגישה פתוחה");
const h2 = reconHtml({ found: {}, last: null, noMail: nm });
ok(h2.includes("אין להן מייל") && h2.includes("יהודית ש") && h2.includes("חסר מייל"), "הדף מציג את מי שאין לה מייל ואת הדרך לתקן");

// ===== 2. דרך api/admin.js האמיתי =====
const HDR = `ID,F_NAME,L_NAME,CF_EMAIL,${START},ביטלה,קבוצה,חודשי גישה נוספים,SMART,GLOW-FULL,אפליקציית תזונה`;
const CSV = [HDR,
  `972500000001,לובה,א,a@x.com,${S1} 12:00,,א,,TRUE,,TRUE`,   // ביטול במניצ'ט
  `972500000002,ב,ב,b@x.com,${S2} 12:00,,ב,,,,TRUE`,          // זהה
  `972500000003,ג,ג,c@x.com,${S1} 12:00,,א,,TRUE,,`,          // קג'אבי, לא נבדקת
  `972500000004,ד,ד,d@x.com,${OLD} 12:00,,א,,TRUE,,TRUE`,     // נגמר, לא נבדקת
  `972500000005,ה,ה,e@x.com,${S2} 12:00,,ב,,TRUE,,TRUE`,      // לא נמצאת במניצ'ט
  `972500000006,ו,בלי מייל,,${S2} 12:00,,ב,,TRUE,,TRUE`,     // אין מייל: אינה נבדקת, ומופיעה ברשימה נפרדת
].join("\n");

let store = { hash: {}, kv: {} };
let mcLog = [], mcFail = false, endVal2 = "";
const srow = (phone, email, start, extra) => JSON.stringify({ cells: { ID: phone, CF_EMAIL: email, [START]: start + "T12:00:00+02:00", "קבוצה": extra.g, SMART: extra.s ? "TRUE" : "" }, tags: extra.s ? ["SMART"] : [], src: "mc" });
store.hash["mc:rows"] = {
  "972500000001": srow("972500000001", "a@x.com", S1, { g: "א", s: true }),
  "972500000002": srow("972500000002", "b@x.com", S2, { g: "ב", s: false }),
};
const rowsBefore = JSON.stringify(store.hash["mc:rows"]);
function run(cmd, a, ...rest) {
  const H = (k) => (store.hash[k] = store.hash[k] || {});
  if (cmd === "HSET") { for (let i = 0; i < rest.length; i += 2) H(a)[rest[i]] = rest[i + 1]; return rest.length / 2; }
  if (cmd === "HSETNX") { if (H(a)[rest[0]] === undefined) { H(a)[rest[0]] = rest[1]; return 1; } return 0; }
  if (cmd === "HGET") return H(a)[rest[0]] ?? null;
  if (cmd === "HDEL") { for (const f of rest) delete H(a)[f]; return rest.length; }
  if (cmd === "HGETALL") { const o = H(a); return Object.keys(o).flatMap((k) => [k, o[k]]); }
  if (cmd === "HSCAN") { const o = H(a); return ["0", Object.keys(o).flatMap((k) => [k, o[k]])]; }
  if (cmd === "SET") { store.kv[a] = rest[0]; return "OK"; }
  if (cmd === "GET") return store.kv[a] ?? null;
  if (cmd === "DEL") { delete store.kv[a]; return 1; }
  if (cmd === "ZRANGE" || cmd === "ZREVRANGE" || cmd === "KEYS" || cmd === "SMEMBERS") return [];
  return 0;
}
const mcContact = (v) => {
  const base = { WA_PHONE: v, [START]: "", "קבוצה": "" };
  if (v === "972500000001") return { id: "1", custom_fields: Object.entries({ ...base, CF_EMAIL: "a@x.com", [START]: S1 + "T12:00:00+02:00", "קבוצה": "א" }).map(([name, value]) => ({ name, value })), tags: [{ name: "SMART" }, { name: "360 ביטלה ❌❌❌" }] };
  if (v === "972500000002") return { id: "2", custom_fields: Object.entries({ ...base, CF_EMAIL: "b@x.com", [START]: S2 + "T12:00:00+02:00", "קבוצה": "ב", ...(endVal2 ? { "סוף גישה לתוכנית": endVal2 } : {}) }).map(([name, value]) => ({ name, value })), tags: [] };
  return null;
};
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (u.startsWith("https://sheet.test")) return { ok: true, text: async () => CSV };
  if (u.startsWith("https://api.manychat.com")) {
    const path = u.replace("https://api.manychat.com", "");
    mcLog.push({ path, method: opts && opts.method });
    if (mcFail) return { ok: false, status: 500, json: async () => ({ status: "error" }) };
    if (path.startsWith("/fb/subscriber/findByCustomField")) {
      const v = new URL("https://x" + path).searchParams.get("field_value");
      const c = mcContact(v);
      return { ok: true, status: 200, json: async () => ({ status: "success", data: c ? [c] : [] }) };
    }
    return { ok: true, status: 200, json: async () => ({ status: "success" }) };
  }
  const path = u.replace(/^https:\/\/redis\.test\/?/, "");
  if (!path && opts && opts.body) {
    const body = JSON.parse(opts.body);
    if (Array.isArray(body[0])) return { ok: true, json: async () => body.map((c) => ({ result: run(...c.map(String)) })) };
    return { ok: true, json: async () => ({ result: run(...body.map(String)) }) };
  }
  const p = path.split("/").map(decodeURIComponent);
  if (p[0] === "pipeline" || p[0] === "multi-exec") {
    const body = JSON.parse(opts.body);
    return { ok: true, json: async () => body.map((c) => ({ result: run(...c.map(String)) })) };
  }
  return { ok: true, json: async () => ({ result: run(...p) }) };
};
function mkRes() {
  const r = { code: 0, body: null, headers: {}, sent: null };
  r.status = (c) => { r.code = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  r.send = (b) => { r.sent = b; return r; };
  r.setHeader = (k, v) => { r.headers[k] = v; };
  r.end = () => r;
  return r;
}
const call = async (query, headers = {}) => { const res = mkRes(); await adminHandler({ method: "GET", query, headers, body: null }, res); return res; };

ok((await call({ mcrecon: "" })).code === 401, "בלי הרשאה: 401");
ok((await call({ mcrecon: "", key: "wrong" })).code === 401, "מפתח שגוי: 401");

mcLog = [];
let r = await call({ mcrecon: "" }, { authorization: "Bearer cron-s" });
ok(r.code === 200 && r.body.ok, "ריצה מוורסל: 200, קיבלתי " + r.code + " " + JSON.stringify(r.body));
ok(r.body.targets === 3 && r.body.ran === 3, "שלוש נשים נבדקו (בלי קג'אבי ובלי מי שנגמר), קיבלתי " + JSON.stringify(r.body));
ok(mcLog.every((c) => c.path.startsWith("/fb/subscriber/findByCustomField") && c.method === "GET"), "למניצ'ט רק קריאות");
ok(JSON.stringify(store.hash["mc:rows"]) === rowsBefore, "השורות בשרת לא השתנו");
const found = store.hash[RECON_FOUND] || {};
const f1 = found["972500000001"] && JSON.parse(found["972500000001"]);
ok(f1 && f1.kind === "diff" && f1.changes.some((e) => e.field === "mc:cancelled"), "הביטול נמצא");
// v9.47: לזהה אין תאריך סוף גישה במניצ'ט, והשרת עוד לא כתב אותו: מופיעה כממתינה בלבד
const f2 = found["972500000002"] && JSON.parse(found["972500000002"]);
ok(f2 && f2.kind === "end" && f2.endIssue.pending && f2.endIssue.have === "" && !f2.changes.length, "בלי תאריך במניצ'ט: מופיעה כממתינה, קיבלתי " + JSON.stringify(f2));
const want2 = f2 && f2.endIssue.want;
const nmStored = JSON.parse(store.kv[RECON_NOMAIL] || "[]");
ok(nmStored.length === 1 && nmStored[0].phone === "972500000006", "מי שאין לה מייל נשמרה ברשימה הנפרדת, קיבלתי " + JSON.stringify(nmStored));
ok(found["972500000005"] && JSON.parse(found["972500000005"]).kind === "notfound", "מי שלא נמצאה ברשימה");
ok(Object.keys(store.hash[RECON_DAY] || {}).length === 3, "שלוש סומנו כנבדקו היום");

// השרת כתב, ובמניצ'ט כתוב אותו תאריך: יוצאת מהרשימה למחרת
store.hash["mc:endsent"] = { "972500000002": want2 };
endVal2 = want2 + "T12:00:00+02:00";
store.hash[RECON_DAY] = {};
r = await call({ mcrecon: "" }, { authorization: "Bearer cron-s" });
ok(!(store.hash[RECON_FOUND] || {})["972500000002"], "התאריך במניצ'ט תואם: יוצאת מהרשימה");
// ומישהו שינה אותו ביד במניצ'ט: חוזרת, הפעם כבעיה אמיתית
endVal2 = "2026-01-01T12:00:00+02:00";
store.hash[RECON_DAY] = {};
r = await call({ mcrecon: "" }, { authorization: "Bearer cron-s" });
const f2b = (store.hash[RECON_FOUND] || {})["972500000002"] && JSON.parse(store.hash[RECON_FOUND]["972500000002"]);
ok(f2b && f2b.kind === "end" && !f2b.endIssue.pending && f2b.endIssue.have === "2026-01-01", "שינוי ביד במניצ'ט: בעיה אמיתית");
ok(mcLog.every((c) => c.path.startsWith("/fb/subscriber/findByCustomField") && c.method === "GET"), "גם כאן למניצ'ט רק קריאות");
ok(JSON.stringify(store.hash["mc:rows"]) === rowsBefore && JSON.stringify(store.hash["mc:endsent"]) === JSON.stringify({ "972500000002": want2 }), "לא נכתב דבר לשורות ולא למה שהשרת כתב");
endVal2 = want2 + "T12:00:00+02:00";
store.hash[RECON_DAY] = {};
await call({ mcrecon: "" }, { authorization: "Bearer cron-s" });

// ריצה שנייה באותו יום: אין פנייה למניצ'ט
mcLog = [];
r = await call({ mcrecon: "" }, { authorization: "Bearer cron-s" });
ok(r.body.ran === 0 && mcLog.length === 0, "באותו יום אין פנייה נוספת");

// מניצ'ט נופל: שום דבר לא מסומן
store.hash[RECON_DAY] = {};
mcFail = true;
r = await call({ mcrecon: "" }, { authorization: "Bearer cron-s" });
ok(r.body.ran === 0 && r.body.failed === 3 && Object.keys(store.hash[RECON_DAY]).length === 0, "תקלה במניצ'ט: לא מסומנות, ייבדקו שוב");
ok(store.hash[RECON_FOUND]["972500000001"], "תקלה אינה מוחקת את מה שכבר נמצא");
mcFail = false;

// התיקון במניצ'ט: הביטול הוסר, והיא יוצאת מהרשימה
const keep = mcContact;
store.hash[RECON_DAY] = {};
r = await call({ mcrecon: "", run: "1", key: KEY, format: "json" });
ok(r.code === 200 && r.body.ran === 3, "המנהל מריץ סבב");

// הדף
r = await call({ mcrecon: "", key: KEY });
ok(r.code === 200 && String(r.headers["content-type"]).includes("text/html") && r.sent.includes("סומנה במניצ'ט כמבטלת 360") && r.sent.includes("לובה"), "הדף מציג את הביטול ואת השם");
ok(r.sent.includes("לא נמצאו במניצ'ט לפי הטלפון"), "הדף מציג את מי שלא נמצאה");
ok(r.sent.includes("אין להן מייל") && r.sent.includes("בלי מייל"), "הדף מציג את מי שאין לה מייל");
ok(JSON.stringify(store.hash["mc:rows"]) === rowsBefore, "בסוף, השורות בשרת לא השתנו");

console.log(`mcrecon-check: ${pass} עברו, ${fail} נכשלו`);
process.exit(fail ? 1 : 0);
