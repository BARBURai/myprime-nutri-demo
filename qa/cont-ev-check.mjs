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

const sets = {}, kv = {}, hashes = {};
let down = false;
const run = (cmd) => {
  const [c, k, v] = cmd.map(String);
  if (c === "SADD") { (sets[k] = sets[k] || new Set()).add(v); return 1; }
  if (c === "SCARD") return sets[k] ? sets[k].size : 0;
  if (c === "SUNION") { const u = new Set(); for (const kk of cmd.slice(1).map(String)) for (const m of sets[kk] || []) u.add(m); return [...u]; }
  if (c === "SETNX") { if (kv[k] === undefined) { kv[k] = v; return 1; } return 0; }
  if (c === "GET") return kv[k] === undefined ? null : kv[k];
  if (c === "HGETALL") { const h = hashes[k] || {}; return Object.entries(h).flat(); }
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
const { CONT_EVS, validEv, day70List, day70Counts, addDay70 } = await import("../api/_contev.js");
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
// v9.22: נשים שונות, לכל יום ולחלונות
await ev("c@x.com", "open_auto"); await ev("c@x.com", "open_card"); await ev("a@x.com", "open_auto");
await ev("d@x.com", "half");
const w = (await call("GET", { contstats: "", key: "cont-key" })).out;
const t10 = w.days[59];
ok(t10.opened === 2, "פתחו היום: c בשתי דרכים ו-a, כלומר 2 ולא 3: " + t10.opened);
ok(w.days.find((d) => d.day === "2026-12-09").opened === 1 && w.days.find((d) => d.day === "2026-12-08").opened === null, "פתחו ב-09.12: 1, ולפני ההתחלה null");
ok(w.windows && w.windows["7"] && w.windows["30"] && w.windows.all, "שלושה חלונות");
const w7 = w.windows["7"];
ok(w7.clickHalf === 3, "חצי שנה, 7 ימים: a שני ימים נספרת פעם אחת, b, d: 3 ולא 4: " + w7.clickHalf);
ok(w7.opened === 2 && w7.offerOpened.auto === 2 && w7.offerOpened.card === 1 && w7.offerOpened.push === 1, "פתחו ב-7 ימים: a ו-c");
ok(w7.cardShown === 1 && w7.clickWa === 0 && w7.clickMonthly === 0, "שאר השדות");
ok(sets["cont:ev:all:half"] && sets["cont:ev:all:half"].size === 3, "הרשימה המצטברת נשמרת");
// מאז ההתחלה: יום שנמחק מהרשימות היומיות עדיין נספר
NOW = new Date("2027-03-01T10:00:00Z").getTime();
for (const k of Object.keys(sets)) if (/cont:ev:2026-/.test(k)) delete sets[k];
await ev("e@x.com", "half");
const wl = (await call("GET", { contstats: "", key: "cont-key" })).out.windows;
ok(wl.all.clickHalf === 4 && wl["7"].clickHalf === 1, "אחרי 70 יום: מאז ההתחלה 4, ו-7 ימים רק e: " + JSON.stringify([wl.all.clickHalf, wl["7"].clickHalf]));
ok(wl.all.opened === 2, "פתחו מאז ההתחלה: a ו-c");
ok(!JSON.stringify(wl).includes("@"), "בחלונות שום מייל אינו יוצא");
NOW = new Date("2026-12-10T10:00:00Z").getTime();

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

// v9.23: נשים שהגיעו ליום 70
{
  const W = (o) => ({ newApp: true, start: "2026-09-27", solo: 10, state: {}, ...o });
  const list = day70List([
    W({}),                                   // סמארט, יום 70 = 2026-12-05
    W({ solo: 0, start: "2026-10-04" }),     // 360, יום 70 = 2026-12-12
    W({ cancelled: true }), W({ blocked: true }), W({ frozen: true }),
    W({ state: { reason: "cancelled" } }), W({ state: { product: "glow" } }),
    W({ newApp: false }), W({ start: "" }), W({ solo: 6 }), W({ solo: 12 }),
  ]);
  ok(list.length === 2, "רק סמארט ו-360 פעילות באפליקציה החדשה: " + list.length);
  ok(list[0].d70 === "2026-12-05" && list[0].track === "smart", "יום 70 הוא ההתחלה ועוד 69 ימים");
  ok(list[1].d70 === "2026-12-12" && list[1].track === "360", "360 בנפרד");
  const c = day70Counts(list, "2026-12-01", "2026-12-09");
  ok(c.reachedDay70 === 1 && c.reachedDay70Smart === 1 && c.reachedDay70_360 === 0, "יום 70 עתידי אינו נספר");
  ok(day70Counts(list, "", "2026-12-31").reachedDay70 === 2, "בלי תחילה: כל מי שהגיעה עד הסוף");
  ok(day70Counts(list, "2026-12-06", "2026-12-09").reachedDay70 === 0, "לפני החלון אינו נספר");
  const st = { today: "2026-12-09", since: "2026-12-07", days: [{ day: "2026-12-05" }, { day: "2026-12-09" }], windows: { "7": {}, "30": {}, all: {} } };
  addDay70(st, list);
  ok(st.days[0].reachedDay70 === 1 && st.days[1].reachedDay70 === 0, "לכל יום");
  ok(st.windows["7"].reachedDay70 === 1 && st.windows.all.reachedDay70 === 0 && st.windows.allTime.reachedDay70 === 1, "חלונות: all מ-since, ו-allTime בלי תחילה");
  const st2 = { today: "2026-12-09", since: null, days: [{ day: "2026-12-09" }], windows: { "7": {}, "30": {}, all: {} } };
  addDay70(st2, null);
  ok(st2.days[0].reachedDay70 === null && st2.windows.allTime.reachedDay70Smart === null, "בלי רשימה: null ולא 0");
  const r = await call("GET", { contstats: "", key: "cont-key" });
  ok(r.code === 200 && r.out && "reachedDay70" in r.out.windows["7"] && r.out.windows.allTime, "התשובה כוללת את השדות, והמונים עדיין 200 כשהרשימה לא נבנתה");
}
// v9.23: המייל ששילמה בו ב-?subdates
{
  hashes["admin:subs"] = {
    "reg@x.com": JSON.stringify({ paidUntil: "2027-06-13", firstCharge: "2026-12-01", lastCharge: "2026-12-01", payEmail: "Other@Y.com", plan: "half" }),
    "same@x.com": JSON.stringify({ paidUntil: "2027-06-13", firstCharge: "2026-12-02", lastCharge: "2026-12-02", payEmail: "same@x.com", plan: "half" }),
  };
  const r = await call("GET", { subdates: "", key: "cont-key" });
  const by = Object.fromEntries(((r.out && r.out.rows) || []).map((x) => [x.email, x]));
  ok(r.code === 200 && by["reg@x.com"] && by["reg@x.com"].payEmail === "other@y.com", "payEmail כשהמייל ששילמה בו שונה");
  ok(by["same@x.com"] && by["same@x.com"].payEmail === "", "וריק כשהוא זהה");
  ok(!JSON.stringify(r.out).match(/phone/i), "בלי טלפון בתשובה");
}

// האפליקציה
const { readFileSync } = await import("node:fs");
const app = readFileSync(new URL("../src/App.jsx", import.meta.url), "utf8");
for (const e of ["card", "open_auto", "open_card", "open_push", "open_end", "half", "monthly", "wa"]) {
  ok(CONT_EVS.includes(e) && app.includes(`contEv("${e}"`), "האפליקציה שולחת " + e);
}

console.log(`\n${pass} עברו, ${fail} נכשלו`);
process.exit(fail ? 1 : 0);
