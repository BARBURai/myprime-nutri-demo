// השדה "סוף גישה" במניצ'ט, v9.09.
//
// מריצה את `api/admin.js` האמיתי מול גיליון, Redis ומניצ'ט מדומים. בלי רשת.
// התאריך שנכתב חייב להיות ה-`until` של מסך הניהול, רק לנשות האפליקציה החדשה, רק מה
// שהשתנה, ובדב (preview) לא נכתב דבר.
//
//   node qa/endsync-check.mjs

import adminHandler from "../api/admin.js";
import { endTargets, endSync, noonIL, MC_END_FIELD, END_SENT_KEY } from "../api/_endsync.js";
import { readFileSync } from "node:fs";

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
const S1 = sunday(5), S2 = sunday(2), OLD = sunday(60);
const HDR = "ID,F_NAME,L_NAME,CF_EMAIL,360 - FINAL  PERSONAL START,ביטלה,קבוצה,חודשי גישה נוספים,SMART,GLOW-FULL,אפליקציית תזונה";
const CSV = [HDR,
  `972500000001,א,א,a@x.com,${S1} 12:00,,א,,TRUE,,TRUE`,   // סמארט, חדשה
  `972500000002,ב,ב,b@x.com,${S2} 12:00,,ב,,,,TRUE`,        // 360, חדשה
  `972500000003,ג,ג,c@x.com,${S1} 12:00,,א,,TRUE,,`,         // קג'אבי
  `972500000004,ד,ד,d@x.com,${OLD} 12:00,,א,,TRUE,,TRUE`,    // נגמר מזמן
  `972500000005,ה,ה,e@x.com,${S2} 12:00,,ב,,TRUE,,TRUE`,     // לא נמצאת במניצ'ט
].join("\n");

let store = { hash: {}, kv: {} };
let mcLog = [];
let mcFail = false;
function run(cmd, a, ...rest) {
  const H = (k) => (store.hash[k] = store.hash[k] || {});
  if (cmd === "HSET") { for (let i = 0; i < rest.length; i += 2) H(a)[rest[i]] = rest[i + 1]; return rest.length / 2; }
  if (cmd === "HSETNX") { if (H(a)[rest[0]] === undefined) { H(a)[rest[0]] = rest[1]; return 1; } return 0; }
  if (cmd === "HGET") return H(a)[rest[0]] ?? null;
  if (cmd === "HDEL") { delete H(a)[rest[0]]; return 1; }
  if (cmd === "HGETALL") { const o = H(a); return Object.keys(o).flatMap((k) => [k, o[k]]); }
  if (cmd === "SET") { store.kv[a] = rest[0]; return "OK"; }
  if (cmd === "GET") return store.kv[a] ?? null;
  if (cmd === "DEL") { delete store.kv[a]; return 1; }
  if (cmd === "ZRANGE" || cmd === "ZREVRANGE" || cmd === "KEYS" || cmd === "SMEMBERS") return [];
  return 0;
}
let mcTags = false;
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (u.startsWith("https://sheet.test")) return { ok: true, text: async () => CSV };
  if (u.startsWith("https://api.manychat.com")) {
    const path = u.replace("https://api.manychat.com", "");
    const body = opts && opts.body ? JSON.parse(opts.body) : null;
    mcLog.push({ path, body });
    if (mcFail) return { ok: false, status: 500, json: async () => ({ status: "error" }) };
    if (path.startsWith("/fb/subscriber/findByCustomField")) {
      const v = new URL("https://x" + path).searchParams.get("field_value");
      if (v === "972500000005") return { ok: true, status: 200, json: async () => ({ status: "success", data: [] }) };
      const tags = mcTags ? (v.endsWith("1") ? [{ name: "אפליקציה תזונה" }] : [{ name: "אחרת" }]) : undefined;
      return { ok: true, status: 200, json: async () => ({ status: "success", data: [{ id: "sub" + v.slice(-1), tags }] }) };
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
  const r = { code: 0, body: null, headers: {} };
  r.status = (c) => { r.code = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  r.setHeader = (k, v) => { r.headers[k] = v; };
  r.end = (b) => { if (b) { try { r.body = JSON.parse(String(b)); } catch (e) {} } return r; };
  return r;
}
const call = async (query, headers = {}) => { const res = mkRes(); await adminHandler({ method: "GET", query, headers, body: null }, res); return res; };
const cron = () => call({ endsync: "" }, { authorization: "Bearer cron-s" });
const list = async () => (await call({ key: KEY })).body.women;
const writes = () => mcLog.filter((c) => c.path === "/fb/subscriber/setCustomField");

console.log("endsync-check");

// 1. בלי סוד ובלי מפתח
ok((await call({ endsync: "" })).code === 401, "בלי הרשאה: 401");
ok((await call({ endsync: "", key: "wrong" })).code === 401, "מפתח שגוי: 401");

// 2. בלי המתג: הריצה מוורסל סופרת ולא כותבת
const women = await list();
mcLog = [];
let r0 = await cron();
ok(r0.code === 200 && r0.body.live === false && r0.body.changed === 3 && mcLog.length === 0, "בלי המתג: סופרת ולא כותבת");
ok(JSON.parse(store.kv["mc:endsync:last"]).changed === 3, "הדוח נשמר");
store.kv["mc:endsync:on"] = "1";
const untilOf = (em) => women.find((w) => w.email === em).until;
let r = await cron();
ok(r.code === 200 && r.body.live === true, "ריצה מוורסל כותבת");
const w = writes();
ok(w.length === 2, "שתי כתיבות (א ו-ב), קיבלתי " + w.length);
ok(w.every((x) => x.body.field_id === MC_END_FIELD), "לשדה סוף גישה");
const byId = Object.fromEntries(w.map((x) => [x.body.subscriber_id, x.body.field_value]));
ok(byId.sub1 === noonIL(untilOf("a@x.com")), "סמארט: התאריך הוא until של מסך הניהול");
ok(byId.sub2 === noonIL(untilOf("b@x.com")), "360: התאריך הוא until של מסך הניהול");
ok(!w.some((x) => x.body.subscriber_id === "sub3"), "קג'אבי לא נכתבת");
ok(!w.some((x) => x.body.subscriber_id === "sub4"), "גישה שנגמרה לפני יותר מ-30 יום לא נכתבת");
ok(r.body.notFound === 1, "אחת לא נמצאה במניצ'ט");
ok(store.hash[END_SENT_KEY]["972500000001"] === untilOf("a@x.com"), "נשמר מה שנכתב");
ok(String(store.hash[END_SENT_KEY]["972500000005"]).startsWith("nf:"), "מי שלא נמצאה נשמרת עם סימון");

// 3. ריצה שנייה בלי שינוי: אין פנייה למניצ'ט
mcLog = [];
r = await cron();
ok(r.body.changed === 0 && mcLog.length === 0, "בלי שינוי אין פנייה למניצ'ט");

// 4. שינוי של המשרד: נכתבת רק היא
mcLog = [];
await adminHandler({ method: "POST", query: { key: KEY }, headers: {}, body: { email: "b@x.com", by: "טלי", until: "2027-03-01" } }, mkRes());
mcLog = [];
r = await cron();
ok(writes().length === 1 && writes()[0].body.field_value === "2027-03-01T12:00:00+02:00", "הארכה של המשרד נכתבת, ורק היא");

// 5. תקלה במניצ'ט: לא נשמר, ומנוסה שוב
await adminHandler({ method: "POST", query: { key: KEY }, headers: {}, body: { email: "a@x.com", by: "טלי", until: "2027-04-01" } }, mkRes());
mcFail = true; mcLog = [];
r = await cron();
ok(r.body.failed === 1 && store.hash[END_SENT_KEY]["972500000001"] !== "2027-04-01", "תקלה אינה נשמרת");
mcFail = false; mcLog = [];
r = await cron();
ok(writes().length === 1 && store.hash[END_SENT_KEY]["972500000001"] === "2027-04-01", "ובריצה הבאה נכתבת");

// 6. מנהל: תצוגה בלבד, ו-run=1 כותב
await adminHandler({ method: "POST", query: { key: KEY }, headers: {}, body: { email: "a@x.com", by: "טלי", until: "2027-05-01" } }, mkRes());
mcLog = [];
r = await call({ endsync: "", key: KEY });
ok(r.code === 200 && r.body.live === false && r.body.changed === 1 && mcLog.length === 0, "מנהל בלי run: תצוגה בלבד");
r = await call({ endsync: "", key: KEY, run: "1" });
ok(r.body.live === true && writes().length === 1, "מנהל עם run=1 כותב");

// 7. בדב לא נכתב דבר
process.env.VERCEL_ENV = "preview";
await adminHandler({ method: "POST", query: { key: KEY }, headers: {}, body: { email: "a@x.com", by: "טלי", until: "2027-06-01" } }, mkRes());
mcLog = [];
r = await cron();
ok(r.body.live === false && mcLog.length === 0, "בדב לא נכתב דבר");
delete process.env.VERCEL_ENV;

// 8. תקרה בריצה
const many = Array.from({ length: 10 }, (_, i) => ({ phone: "97250" + i, newApp: true, start: "2026-11-01", until: "2027-01-0" + (i % 9 + 1) }));
mcLog = [];
const o = await endSync({ women: many, today: "2026-12-07", sent: {}, cap: 4, find: async () => ({ ok: true, id: "x" }), write: async () => true });
ok(o.written === 4 && o.left === 6, "עד התקרה בריצה, והשאר בריצה הבאה");

// 9. אותו טלפון על שתי כתובות: התאריך המאוחר
const t = endTargets([{ phone: "1", newApp: true, start: "x", until: "2027-01-01" }, { phone: "1", newApp: true, start: "x", until: "2027-02-01" }], "2026-12-07");
ok(t["1"] === "2027-02-01", "אותו טלפון: התאריך המאוחר");

// 10. 12:00 שעון ישראל, חורף וקיץ, ובשדה מסוג תאריך ושעה
ok(MC_END_FIELD === 15235599, "השדה סוף גישה לתוכנית");
ok(noonIL("2027-01-11") === "2027-01-11T12:00:00+02:00", "חורף: +02");
ok(noonIL("2027-04-03") === "2027-04-03T12:00:00+03:00", "קיץ: +03");

// 11. הסדר: קודם הקרובה לסיום, ואחריהן מי שכבר סיימה, מהאחרונה
const ord = [];
const mix = [["1", "2027-03-01"], ["2", "2026-12-01"], ["3", "2026-12-10"], ["4", "2026-11-20"], ["5", "2026-12-08"]]
  .map(([p, u]) => ({ phone: p, newApp: true, start: "x", until: u }));
await endSync({ women: mix, today: "2026-12-07", sent: {}, find: async (p) => { ord.push(p); return { ok: true, id: p }; }, write: async () => true });
ok(ord.join(",") === "5,3,1,2,4", "סדר: " + ord.join(","));
const capped = await endSync({ women: mix, today: "2026-12-07", sent: {}, cap: 2, live: false, find: async () => ({}), write: async () => true });
ok(capped.sample[0].until === "2026-12-08", "גם בתצוגה: הקרובה ראשונה");

// 12. בכל שעה ב-vercel.json
const vj = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));
ok(vj.crons.some((c) => c.path === "/api/admin?endsync" && /^\d+ \* \* \* \*$/.test(c.schedule)), "משימה מתוזמנת בכל שעה");

// 13. v9.13: התגית "אפליקציה תזונה" נוספת למי שחסרה לה, ורק לה
const adds = () => mcLog.filter((c) => c.path === "/fb/subscriber/addTagByName");
ok(!mcLog.some((c) => c.path === "/fb/subscriber/addTagByName"), "כשמניצ'ט לא מחזיר תגיות: לא מוסיפים");
mcTags = true;
await adminHandler({ method: "POST", query: { key: KEY }, headers: {}, body: { email: "a@x.com", by: "טלי", until: "2027-07-01" } }, mkRes());
await adminHandler({ method: "POST", query: { key: KEY }, headers: {}, body: { email: "b@x.com", by: "טלי", until: "2027-07-02" } }, mkRes());
mcLog = [];
r = await cron();
ok(r.body.written === 2 && adds().length === 1 && adds()[0].body.subscriber_id === "sub2" && adds()[0].body.tag_name === "אפליקציה תזונה", "חסרה לה: נוספת. יש לה: לא");
ok(r.body.tagged === 1 && r.body.tagFailed === 0, "בדוח: נוספה אחת");
mcLog = [];
r = await cron();
ok(adds().length === 0, "בלי שינוי בתאריך: לא נוגעים בתגית");
const tf = await endSync({ women: [{ phone: "9", newApp: true, start: "x", until: "2027-01-05" }], today: "2026-12-07", sent: {}, find: async () => ({ ok: true, id: "z", tags: [] }), write: async () => true, tagApp: async () => { throw new Error("x"); } });
ok(tf.written === 1 && tf.store["9"] === "2027-01-05" && tf.tagFailed === 1, "תקלה בתגית אינה נוגעת בתאריך שנכתב");
const nw = await endSync({ women: [{ phone: "9", newApp: true, start: "x", until: "2027-01-05" }], today: "2026-12-07", sent: {}, find: async () => ({ ok: true, id: "z", tags: [] }), write: async () => false, tagApp: async () => true });
ok(nw.tagged === 0, "כתיבה שנכשלה: לא מוסיפים תגית");
mcTags = false;
delete process.env.VERCEL_ENV;
console.log(`\n${pass} עברו, ${fail} נכשלו`);
process.exit(fail ? 1 : 0);
