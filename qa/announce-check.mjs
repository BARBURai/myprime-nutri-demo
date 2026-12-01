// הודעה חד פעמית לכל המשתתפות הפעילות. v8.81
//
//   node qa/announce-check.mjs
//
// רון, 01.12.2026, על הכתוביות: "רק מי שהתוכנית שלה עדיין פעילה שרשומה להתראות, הודעת מערכת
// בלי חתימה". **מה שהכי חשוב כאן:** מי שאינה פעילה לא מקבלת · ספירה לא שולחת כלום · לא
// יוצאת לרשימה שגדלה בלי שהוא ראה · ואותה הודעה לא יוצאת פעמיים. מריצה את api/admin.js
// האמיתי, ושירות ההתראות מדומה. **בלי רשת.**
import webpush from "web-push";
import adminHandler from "../api/admin.js";
import { pickTargets, programDay } from "../api/_announce.js";
import { israelDay } from "../api/_sheet.js";
import { isQuietDay } from "../api/_hebcal.js";

const KEY = "test-admin-key";
process.env.ADMIN_KEY = KEY;
process.env.UPSTASH_REDIS_REST_URL = "https://redis.test";
process.env.UPSTASH_REDIS_REST_TOKEN = "t";
process.env.VAPID_PUBLIC = "pub";
process.env.VAPID_PRIVATE = "priv";

let pass = 0, fail = 0;
const ck = (n, c, x) => { if (c) { pass++; console.log("  ✓ " + n); } else { fail++; console.log("  ✗ " + n + (x ? "  → " + JSON.stringify(x) : "")); } };
const addDays = (ymd, n) => { const d = new Date(ymd + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

console.log("\nמי מקבלת (pickTargets)\n");
const T = "2026-12-01";
const rec = (email, startDate, ep) => [ep, JSON.stringify({ email, startDate, sub: { endpoint: ep } })];
const subs = Object.fromEntries([
  rec("day1@t.com", T, "e1"),
  rec("day70@t.com", addDays(T, -69), "e2"),
  rec("day71@t.com", addDays(T, -70), "e3"),
  rec("future@t.com", addDays(T, 5), "e4"),
  rec("nodate@t.com", "", "e5"),
  rec("frozen@t.com", addDays(T, -10), "e6"),
  rec("blocked@t.com", addDays(T, -10), "e7"),
  rec("sub@t.com", addDays(T, -200), "e8"),
  rec("subfrozen@t.com", addDays(T, -10), "e9"),
  rec("Day1@T.com", T, "e10"),
]);
const ov = {
  "frozen@t.com": JSON.stringify({ freeze: { back: addDays(T, 10), week: 3 } }),
  "blocked@t.com": JSON.stringify({ blocked: "1" }),
  "subfrozen@t.com": JSON.stringify({ freeze: {} }),
};
const sr = { "sub@t.com": JSON.stringify({ paidUntil: addDays(T, 20) }), "subfrozen@t.com": JSON.stringify({ paidUntil: addDays(T, 20) }) };
const got = pickTargets(subs, ov, sr, T).map((x) => x.endpoint).sort();
ck("יום 1 ויום 70 מקבלות", got.includes("e1") && got.includes("e2"), got);
ck("**יום 71 לא**", !got.includes("e3"), got);
ck("לפני יום 1 לא", !got.includes("e4"), got);
ck("בלי תאריך התחלה לא", !got.includes("e5"), got);
ck("**בהקפאה ובחסימה של המשרד לא**", !got.includes("e6") && !got.includes("e7"), got);
ck("מנויה עם מנוי פתוח, גם אחרי יום 70", got.includes("e8"), got);
ck("מנויה בהקפאה מקבלת, כמו בתזכורת הערב", got.includes("e9"), got);
ck("שני מכשירים של אותה אישה, שניהם", got.includes("e10"), got);
ck("programDay", programDay(T, T) === 1 && programDay(addDays(T, -69), T) === 70);

console.log("\nדרך api/admin.js\n");
const store = { hash: {}, kv: {}, list: {} };
const H = (k) => (store.hash[k] = store.hash[k] || {});
function run(cmd) {
  const [c, a, b, ...rest] = cmd.map(String);
  if (c === "HGETALL") { const o = H(a); return Object.keys(o).flatMap((k) => [k, o[k]]); }
  if (c === "HGET") return H(a)[b] ?? null;
  if (c === "HSET") { H(a)[b] = rest[0]; return 1; }
  if (c === "GET") return store.kv[a] ?? null;
  if (c === "SET") { if (cmd.map(String).includes("NX") && store.kv[a] !== undefined) return null; store.kv[a] = b; return "OK"; }
  if (c === "LPUSH") { (store.list[a] = store.list[a] || []).unshift(b); return 1; }
  if (c === "LTRIM") return "OK";
  return null;
}
globalThis.fetch = async (url, opt) => {
  const cmd = opt && opt.body ? JSON.parse(opt.body) : String(url).replace("https://redis.test/", "").split("/").map(decodeURIComponent);
  return { ok: true, json: async () => ({ result: run(cmd) }) };
};
let sent = [];
webpush.setVapidDetails = () => {};
webpush.sendNotification = async (sub, payload) => {
  if (sub.endpoint === "dead") { const e = new Error("gone"); e.statusCode = 410; throw e; }
  sent.push({ endpoint: sub.endpoint, payload: JSON.parse(payload) }); return { statusCode: 201 };
};
const today = israelDay(0);
const s2 = store.hash["push:subs"] = {};
for (const [ep, v] of [rec("a@t.com", addDays(today, -3), "p1"), rec("a@t.com", addDays(today, -3), "p2"), rec("b@t.com", addDays(today, -20), "dead"), rec("old@t.com", addDays(today, -300), "p4")]) s2[ep] = v;
const mkRes = () => { const r = { code: 0, body: null }; r.status = (c) => { r.code = c; return r; }; r.json = (b) => { r.body = b; return r; }; r.setHeader = () => {}; return r; };
const call = async (key, body) => { const res = mkRes(); await adminHandler({ query: { key }, method: "POST", body: { announce: true, title: "כותרת", text: "גוף", ...body } }, res); return res; };

if (isQuietDay(today)) {
  const r = await call(KEY, {});
  ck("היום שבת או חג: לא נשלח ולא נספר", r.body.error === "quiet_day" && sent.length === 0, r.body);
} else {
  let r = await call(KEY, {});
  ck("ספירה: 2 משתתפות, 3 מכשירים", r.body.ok && r.body.preview && r.body.women === 2 && r.body.devices === 3, r.body);
  ck("**ספירה לא שולחת כלום**", sent.length === 0);
  r = await call(KEY, { send: true, expect: 99 });
  ck("**מספר שונה ממה שהוצג: לא נשלח**", r.body.error === "changed" && sent.length === 0, r.body);
  r = await call(KEY, { send: true, expect: 3 });
  ck("נשלחה", r.body.ok && r.body.sent === 2 && r.body.gone === 1 && r.body.women === 1, r.body);
  ck("רק למי שפעילה", sent.every((x) => x.endpoint !== "p4"), sent.map((x) => x.endpoint));
  ck("בלי חתימה, הכותרת והגוף כמו שהוקלדו", sent[0].payload.title === "כותרת" && sent[0].payload.body === "גוף" && !/ענת/.test(JSON.stringify(sent[0].payload)));
  ck("תגית נפרדת, כדי שלא תחליף את התראת היום", sent[0].payload.tag === "announce");
  ck("נרשמה ביומן ההודעות", (store.list["push:announce:log"] || []).length === 1);
  sent = [];
  r = await call(KEY, { send: true, expect: 3 });
  ck("**אותה הודעה פעמיים באותו יום: לא נשלחת**", r.body.error === "already" && sent.length === 0, r.body);
  r = await call(KEY, { text: "" });
  ck("בלי גוף: לא נספר", r.body.error === "empty");
}
store.hash["admin:codes"] = { CLERK1: JSON.stringify({ name: "טלי" }) };
const c = await call("CLERK1", {});
ck("**קוד של עובדת: 403**", c.code === 403, c.body);

console.log(`\n${pass} עברו, ${fail} נכשלו\n`);
process.exit(fail ? 1 : 0);
