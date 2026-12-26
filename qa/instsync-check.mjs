// השדה "מצב התקנה" במניצ'ט, v9.51.
//
// חלק א: השער האמיתי (`api/access.js`) רושם ב-`admin:inst` את הפעם הראשונה שנכנסה עם
// `inst=1`, ולעולם לא דורס. חלק ב: `api/admin.js` האמיתי, דרך `?endsync`, כותב את שלושת
// הערכים רק לנשים שבטווח, רק מה שהשתנה, בלי המתג סופר בלבד, ובדב לא כותב. בלי רשת.
//
//   node qa/instsync-check.mjs

import { readFileSync } from "node:fs";
import { instTargets, instSync, instValue, usageStandalone, INST_VALUES, INST_FIELD_NAME, INST_KEY, INST_SENT_KEY } from "../api/_instsync.js";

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
const NEXT = sunday(-1), THIS = sunday(0), OLD = sunday(5);
const HDR = "ID,F_NAME,L_NAME,CF_EMAIL,360 - FINAL  PERSONAL START,ביטלה,קבוצה,חודשי גישה נוספים,SMART,GLOW-FULL,אפליקציית תזונה";
const CSV = [HDR,
  `972500000001,א,א,a@x.com,${NEXT} 12:00,,,,TRUE,,TRUE`,   // נכנסה מהמותקנת
  `972500000002,ב,ב,b@x.com,${NEXT} 12:00,,,,TRUE,,TRUE`,   // נכנסה רק מדפדפן
  `972500000003,ג,ג,c@x.com,${NEXT} 12:00,,,,TRUE,,TRUE`,   // עוד לא נכנסה
  `972500000004,ד,ד,d@x.com,${THIS} 12:00,,,,TRUE,,TRUE`,   // לפני v9.51, נתוני שימוש מהמותקנת
  `972500000005,ה,ה,e@x.com,${OLD} 12:00,,,,TRUE,,TRUE`,    // מחוץ לטווח
  `972500000006,ו,ו,f@x.com,${NEXT} 12:00,TRUE,,,TRUE,,TRUE`, // ביטלה
  `972500000007,ז,ז,g@x.com,${NEXT} 12:00,,,,TRUE,,`,       // קג'אבי
].join("\n");

let store = { hash: {}, kv: {} };
let mcLog = [], mcFail = false;
function run(cmd, a, ...rest) {
  const H = (k) => (store.hash[k] = store.hash[k] || {});
  if (cmd === "HSET") { for (let i = 0; i < rest.length; i += 2) H(a)[rest[i]] = rest[i + 1]; return rest.length / 2; }
  if (cmd === "HSETNX") { if (H(a)[rest[0]] === undefined) { H(a)[rest[0]] = rest[1]; return 1; } return 0; }
  if (cmd === "HGET") return H(a)[rest[0]] ?? null;
  if (cmd === "HMGET") return rest.map((f) => H(a)[f] ?? null);
  if (cmd === "HDEL") { delete H(a)[rest[0]]; return 1; }
  if (cmd === "HGETALL") { const o = H(a); return Object.keys(o).flatMap((k) => [k, o[k]]); }
  if (cmd === "SET") { store.kv[a] = rest[0]; return "OK"; }
  if (cmd === "GET") return store.kv[a] ?? null;
  if (cmd === "DEL") { delete store.kv[a]; return 1; }
  if (cmd === "ZCARD") return 1;
  if (cmd === "ZSCORE") return String(Date.now());
  if (cmd === "ZRANGE" || cmd === "ZREVRANGE" || cmd === "KEYS" || cmd === "SMEMBERS") return [];
  return 0;
}
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (u.startsWith("https://sheet.test")) return { ok: true, status: 200, text: async () => CSV };
  if (u.startsWith("https://api.manychat.com")) {
    const path = u.replace("https://api.manychat.com", "");
    const body = opts && opts.body ? JSON.parse(opts.body) : null;
    mcLog.push({ path, body });
    if (mcFail) return { ok: false, status: 500, json: async () => ({ status: "error" }) };
    if (path.startsWith("/fb/subscriber/findByCustomField")) {
      const v = new URL("https://x" + path).searchParams.get("field_value");
      return { ok: true, status: 200, json: async () => ({ status: "success", data: [{ id: "sub" + v.slice(-1) }] }) };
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

const { default: access } = await import("../api/access.js");
const { default: adminHandler } = await import("../api/admin.js");
const login = async (email, inst) => { let out = null; await access({ query: { email, device: "d-" + email, ...(inst ? { inst: "1" } : {}) }, headers: {} }, { status: () => ({ json: (j) => { out = j; } }), setHeader: () => {} }); return out; };

console.log("instsync-check");

// א. השער
let r = await login("a@x.com", true);
ok(r && r.allowed !== undefined, "השער ענה");
const firstA = store.hash[INST_KEY] && store.hash[INST_KEY]["a@x.com"];
ok(/^\d{4}-\d{2}-\d{2}$/.test(String(firstA || "")), "מהמותקנת: נרשם תאריך");
await login("b@x.com", false);
ok(!(store.hash[INST_KEY] || {})["b@x.com"], "מהדפדפן: לא נרשם");
ok(!!(store.hash["admin:seen"] || {})["b@x.com"], "ונרשמה ככניסה");
store.hash[INST_KEY]["a@x.com"] = "2026-01-01";
await login("a@x.com", true);
ok(store.hash[INST_KEY]["a@x.com"] === "2026-01-01", "לעולם לא נדרס");
await login("a@x.com", false);
ok(store.hash[INST_KEY]["a@x.com"] === "2026-01-01", "כניסה מהמחשב אחרי ההתקנה: נשארת");
await login("nobody@x.com", true);
ok(!store.hash[INST_KEY]["nobody@x.com"], "מי שאינה רשומה: לא נרשם");
// לפני v9.51: נתוני שימוש בלבד
store.hash["admin:usage"] = { "d@x.com": JSON.stringify({ standalone: 1 }) };
store.hash["admin:seen"]["d@x.com"] = "2026-12-01";

// ב. הריצה
const mkRes = () => { const r = { code: 0, body: null }; r.status = (c) => { r.code = c; return r; }; r.json = (b) => { r.body = b; return r; }; r.setHeader = () => {}; r.end = () => r; return r; };
const call = async (query, headers = {}) => { const res = mkRes(); await adminHandler({ method: "GET", query, headers, body: null }, res); return res; };
const cron = () => call({ endsync: "" }, { authorization: "Bearer cron-s" });
const writes = () => mcLog.filter((c) => c.path === "/fb/subscriber/setCustomFieldByName" && c.body.field_name === INST_FIELD_NAME);

mcLog = [];
r = await cron();
ok(r.code === 200 && r.body.inst && r.body.inst.live === false, "בלי המתג: לא כותבת");
ok(writes().length === 0, "ושום כתיבה למניצ'ט");
ok(r.body.inst.targets === 4, "ארבע בטווח, קיבלתי " + (r.body.inst && r.body.inst.targets));
ok(r.body.inst.installed === 2 && r.body.inst.browser === 1 && r.body.inst.none === 1, "שתיים מותקנות, אחת דפדפן, אחת עוד לא");
ok(store.hash[INST_KEY]["d@x.com"] === "usage", "לפני v9.51: נרשמה מנתוני השימוש");
ok(JSON.parse(store.kv["mc:instsync:last"]).targets === 4, "הדוח נשמר");

store.kv["mc:instsync:on"] = "1";
mcLog = [];
r = await cron();
const w = Object.fromEntries(writes().map((x) => [x.body.subscriber_id, x.body.field_value]));
ok(r.body.inst.live === true && writes().length === 4, "עם המתג: ארבע כתיבות, קיבלתי " + writes().length);
ok(w.sub1 === "מותקנת" && w.sub2 === "רק בדפדפן" && w.sub3 === "עוד לא נכנסה" && w.sub4 === "מותקנת", "הערכים: " + JSON.stringify(w));
ok(!w.sub5 && !w.sub6 && !w.sub7, "מחוץ לטווח, ביטלה וקג'אבי לא נכתבות");
ok(r.body.live === false, "סוף גישה לתוכנית לא הושפע מהמתג של מצב התקנה");

mcLog = [];
r = await cron();
ok(writes().length === 0, "בלי שינוי: אין כתיבה");

await login("c@x.com", true);
mcLog = [];
r = await cron();
ok(writes().length === 1 && writes()[0].body.field_value === "מותקנת", "התקינה: נכתב רק השינוי");

store.hash[INST_KEY]["b@x.com"] = "2026-12-26";
mcFail = true; mcLog = [];
r = await cron();
ok(r.body.inst.failed === 1 && store.hash[INST_SENT_KEY]["972500000002"] === "רק בדפדפן", "תקלה במניצ'ט אינה נשמרת");
mcFail = false; mcLog = [];
r = await cron();
ok(writes().length === 1 && store.hash[INST_SENT_KEY]["972500000002"] === "מותקנת", "ובריצה הבאה נכתבת");

process.env.VERCEL_ENV = "preview";
store.hash[INST_KEY]["e@x.com"] = "x";
delete store.hash[INST_SENT_KEY]["972500000003"];
mcLog = [];
r = await cron();
ok(r.body.inst.live === false && mcLog.length === 0, "בדב לא נכתב דבר");
delete process.env.VERCEL_ENV;

// ג. הפונקציות
ok(instValue(["a"], { a: "1" }, false) === "מותקנת", "מותקנת גוברת גם בלי כניסה");
ok(instValue(["a"], {}, true) === "רק בדפדפן", "נכנסה, לא מהמותקנת");
ok(instValue(["a"], {}, false) === "עוד לא נכנסה", "עוד לא נכנסה");
const two = instTargets([
  { phone: "1", newApp: true, start: "2026-12-27", email: "x@x.com", seen: "2026-12-20" },
  { phone: "1", newApp: true, start: "2026-12-27", email: "y@x.com" },
], "2026-12-26", { "y@x.com": "d" }, {});
ok(two["1"] === "מותקנת", "אותו טלפון בשתי כתובות: הגבוה");
const pend = instTargets([{ phone: "2", newApp: true, start: "2026-12-27", email: "old@x.com", pendingEmail: "new@x.com" }], "2026-12-26", { "new@x.com": "d" }, {});
ok(pend["2"] === "מותקנת", "מייל שהוחלף: נקרא גם החדש");
const range = instTargets([
  { phone: "3", newApp: true, start: "2026-12-19" }, { phone: "4", newApp: true, start: "2026-12-18" },
  { phone: "5", newApp: true, start: "2027-01-09" }, { phone: "6", newApp: true, start: "2027-01-10" },
], "2026-12-26", {}, {});
ok(range["3"] && !range["4"] && range["5"] && !range["6"], "הטווח: שבוע אחורה ושבועיים קדימה");
const capped = await instSync({ targets: { a: "מותקנת", b: "מותקנת", c: "מותקנת" }, sent: {}, cap: 2, find: async () => ({ ok: true, id: "x" }), write: async () => true });
ok(capped.written === 2 && capped.left === 1, "עד התקרה בריצה");
ok(usageStandalone('{"standalone":1}') && !usageStandalone('{"standalone":0}') && !usageStandalone("not json") && !usageStandalone(null), "נתוני שימוש");
ok(INST_FIELD_NAME === "מצב התקנה" && INST_VALUES.installed === "מותקנת" && INST_VALUES.browser === "רק בדפדפן" && INST_VALUES.none === "עוד לא נכנסה", "השם ושלושת הערכים, כפי שרון אישר");

// ד. האפליקציה שולחת inst=1 רק מהמותקנת, בשתי הפניות לשער
const app = readFileSync(new URL("../src/App.jsx", import.meta.url), "utf8");
ok((app.match(/\$\{instParam\(\)\}/g) || []).length === 2, "שתי הפניות לשער נושאות את הסימון");
ok(/function instParam\(\)[\s\S]{0,300}display-mode: standalone[\s\S]{0,200}"&inst=1"/.test(app), "inst=1 רק במצב מותקן");

console.log(`\n${pass} עברו, ${fail} נכשלו`);
process.exit(fail ? 1 : 0);
