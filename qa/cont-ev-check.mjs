// מוני מסלולי ההמשך, שלב 5. v9.12
//
//   node qa/cont-ev-check.mjs
//
// מריצה את `api/admin.js` האמיתי מול Redis מדומה (פקודות בודדות ו-pipeline), בלי רשת.
// כל אישה נספרת פעם אחת ביום לכל פעולה, ומה שיוצא מהשרת הוא מספרים בלבד.

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("  ✗ " + m); } };

process.env.ADMIN_KEY = "owner-key";
process.env.REPORT_KEY = "report-key";
process.env.CONTSTATS_KEY = "cont-key";
process.env.UPSTASH_REDIS_REST_URL = "https://redis.test";
process.env.UPSTASH_REDIS_REST_TOKEN = "t";

let NOW = new Date("2026-12-09T10:00:00Z").getTime();
const RealDate = Date;
globalThis.Date = class extends RealDate {
  constructor(...a) { if (a.length) super(...a); else super(NOW); }
  static now() { return NOW; }
};

const sets = {}, kv = {};
let down = false;
const run = (cmd) => {
  const [c, k, v] = cmd.map(String);
  if (c === "SADD") { (sets[k] = sets[k] || new Set()).add(v); return 1; }
  if (c === "SCARD") return sets[k] ? sets[k].size : 0;
  if (c === "SETNX") { if (kv[k] === undefined) { kv[k] = v; return 1; } return 0; }
  if (c === "GET") return kv[k] === undefined ? null : kv[k];
  return null;
};
globalThis.fetch = async (url, opt) => {
  const u = String(url);
  if (!u.startsWith("https://redis.test")) throw new Error("network " + u);
  if (down) return { ok: false, status: 500, json: async () => ({}) };
  const body = opt && opt.body ? JSON.parse(opt.body) : [];
  if (u.endsWith("/pipeline")) return { ok: true, json: async () => body.map((c) => ({ result: run(c) })) };
  return { ok: true, json: async () => ({ result: run(body) }) };
};

const { default: handler } = await import("../api/admin.js");
const { CONT_EVS, validEv } = await import("../api/_contev.js");
async function call(method, query, body, headers = {}) {
  let code = 0, out = null;
  await handler({ method, query, body, headers }, { setHeader() {}, status: (c) => { code = c; return { json: (j) => { out = j; }, send: (j) => { out = j; } }; } });
  return { code, out };
}
const ev = (email, e) => call("POST", { contev: "" }, JSON.stringify({ email, ev: e }));

// הרישום
ok(validEv({ email: "A@x.com", ev: "half" }).email === "a@x.com", "מייל באותיות קטנות");
ok(validEv({ email: "a@x.com", ev: "buy" }) === null && validEv({ email: "nope", ev: "half" }) === null, "פעולה או מייל לא תקינים נדחים");
ok((await ev("a@x.com", "bogus")).code === 400, "פעולה לא מוכרת: 400");
ok((await ev("a@x.com", "half")).code === 200, "רישום: 200");
await ev("a@x.com", "half"); await ev("A@x.com", "half");
await ev("b@x.com", "half"); await ev("a@x.com", "card"); await ev("a@x.com", "open_push");
ok(sets["cont:ev:2026-12-09:half"].size === 2, "אותה אישה נספרת פעם אחת ביום: " + sets["cont:ev:2026-12-09:half"].size);
ok(kv["cont:ev:since"] === "2026-12-09", "תחילת הספירה נרשמה");

// למחרת, אותה אישה נספרת שוב
NOW = new Date("2026-12-10T10:00:00Z").getTime();
await ev("a@x.com", "half");

// הקריאה
ok((await call("GET", { contstats: "" })).code === 401, "בלי מפתח: 401");
ok((await call("GET", { contstats: "", key: "wrong" })).code === 401, "מפתח שגוי: 401");
const r = await call("GET", { contstats: "" }, undefined, { "x-report-key": "report-key" });
ok(r.code === 200 && r.out.ok, "מפתח הדוח בכותרת x-report-key: 200");
const r2 = await call("GET", { contstats: "", key: "report-key" });
ok(r2.code === 200, "ומפתח הדוח בכתובת");
const days = r.out.days;
ok(days.length === 60 && days[59].day === "2026-12-10" && days[0].day === "2026-10-12", "60 ימים, עד היום, הישן ראשון");
const d9 = days.find((d) => d.day === "2026-12-09"), d10 = days[59], d8 = days.find((d) => d.day === "2026-12-08");
ok(d9.clickHalf === 2 && d9.cardShown === 1 && d9.offerOpened.push === 1 && d9.offerOpened.auto === 0 && d9.clickWa === 0, "המספרים של 09.12");
ok(d10.clickHalf === 1, "למחרת אותה אישה נספרת שוב");
ok(d8.clickHalf === null && d8.cardShown === null && d8.offerOpened.auto === null, "לפני תחילת הספירה: null ולא 0");
ok(r.out.since === "2026-12-09" && r.out.unit === "women", "since ויחידה: נשים");
ok(!JSON.stringify(r.out).includes("@"), "שום מייל אינו יוצא מהשרת");
ok("purchases" in d9 === false, "בלי קניות, הן מגיעות לדשבורד מדף התשלום");
down = true;
ok((await call("GET", { contstats: "", key: "report-key" })).code === 502, "תקלה ב-Redis: 502 ולא אפסים");
ok((await ev("a@x.com", "half")).code === 502, "תקלה ברישום: 502");
down = false;

// מפתח הדוח אינו פותח שום דבר אחר
ok((await call("GET", { usage: "a@x.com" }, undefined, { "x-report-key": "report-key" })).code === 401, "מפתח הדוח בכותרת אינו פותח את מסך הניהול");

// v9.19: מפתח נפרד לדשבורד, CONTSTATS_KEY, פותח את המונים בלבד
ok((await call("GET", { contstats: "" }, undefined, { "x-report-key": "cont-key" })).code === 200, "מפתח הדשבורד בכותרת: 200");
ok((await call("GET", { contstats: "", key: "cont-key" })).code === 200, "מפתח הדשבורד בכתובת: 200");
ok((await call("GET", { tracks: "", key: "cont-key" })).code === 401, "מפתח הדשבורד אינו פותח את ?tracks");
ok((await call("GET", { tracks: "360", key: "cont-key" })).code === 401, "ולא את ?tracks=360");
ok((await call("GET", { usage: "a@x.com" }, undefined, { "x-report-key": "cont-key" })).code === 401, "ולא את מסך הניהול, בכותרת");
ok((await call("GET", { usage: "a@x.com", key: "cont-key" })).code === 401, "ולא את מסך הניהול, בכתובת");
ok((await call("GET", { contstats: "", key: "cont-ke" })).code === 401, "מפתח קצר באות אחת: 401");
delete process.env.CONTSTATS_KEY;
ok((await call("GET", { contstats: "", key: "cont-key" })).code === 401, "בלי המשתנה בוורסל: המפתח אינו קיים");
ok((await call("GET", { contstats: "", key: "" })).code === 401, "בלי המשתנה, מפתח ריק אינו פותח");
ok((await call("GET", { contstats: "", key: "report-key" })).code === 200, "ומפתח הדוח ממשיך לעבוד");
process.env.CONTSTATS_KEY = "cont-key";

// האפליקציה
const { readFileSync } = await import("node:fs");
const app = readFileSync(new URL("../src/App.jsx", import.meta.url), "utf8");
for (const e of ["card", "open_auto", "open_card", "open_push", "open_end", "half", "monthly", "wa"]) {
  ok(CONT_EVS.includes(e) && app.includes(`contEv("${e}"`), "האפליקציה שולחת " + e);
}

console.log(`\n${pass} עברו, ${fail} נכשלו`);
process.exit(fail ? 1 : 0);
