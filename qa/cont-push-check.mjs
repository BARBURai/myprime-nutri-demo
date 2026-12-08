// התראת מסלולי ההמשך, ביום החול האחרון של הגישה. v9.11
//
//   node qa/cont-push-check.mjs
//
// מריצה את `api/notify.js?kind=cont` האמיתי מול Redis מדומה ושירות התראות מדומה, ואת
// `contPushTargets` ו-`contPushDay` מ-`api/_endsync.js`. בלי רשת. הנוסח נבדק מילה במילה,
// כי רון אישר אותו כך.

process.env.UPSTASH_REDIS_REST_URL = "https://redis.test";
process.env.UPSTASH_REDIS_REST_TOKEN = "t";
process.env.CRON_SECRET = "c";
const webpush = (await import("web-push")).default;
const keys = webpush.generateVAPIDKeys();
process.env.VAPID_PUBLIC = keys.publicKey;
process.env.VAPID_PRIVATE = keys.privateKey;

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("  ✗ " + m); } };

// יום רביעי 09.12.2026, 12:30 בישראל (10:30 UTC).
let NOW = new Date("2026-12-09T10:30:00Z").getTime();
const RealDate = Date;
globalThis.Date = class extends RealDate {
  constructor(...a) { if (a.length) super(...a); else super(NOW); }
  static now() { return NOW; }
};

const { contPushTargets, contPushDay, CONT_END_KEY } = await import("../api/_endsync.js");
const { default: handler, CONT_TITLE, CONT_BODY, RENEW_TITLE, renewBody } = await import("../api/notify.js");
const { isQuietDay } = await import("../api/_hebcal.js");

ok(CONT_TITLE === "עשית דרך מדהימה 💜", "הכותרת שאושרה");
ok(CONT_BODY === "ההטבה למסיימות התוכנית מחכה לך באפליקציה", "הגוף שאושר");
ok(!/ענת/.test(CONT_TITLE + CONT_BODY) && !/₪/.test(CONT_BODY), "בלי חתימה ובלי מחיר");

// contPushDay
ok(contPushDay("2026-12-09", isQuietDay) === "2026-12-09", "יום חול: היום האחרון עצמו");
ok(contPushDay("2026-12-12", isQuietDay) === "2026-12-11", "סוף בשבת: יום שישי");

// contPushTargets
const W = (o) => ({ email: "a@x.com", newApp: true, start: "2026-09-27", until: "2026-12-09", state: { product: "360" }, ...o });
const t = contPushTargets([
  W({}),
  W({ email: "b@x.com", cancelled: true }),
  W({ email: "c@x.com", frozen: true }),
  W({ email: "d@x.com", blocked: true }),
  W({ email: "e@x.com", state: { product: "glow" } }),
  W({ email: "f@x.com", state: { product: "360", subOn: true } }),
  W({ email: "g@x.com", newApp: false }),
  W({ email: "h@x.com", until: "2026-12-01" }),
], "2026-12-09");
ok(Object.keys(t).join(",") === "a@x.com", "רק מי שזכאית: " + Object.keys(t).join(","));

// הריצה
let H = {}, sets = {}, sentTo = [], payloads = [];
const reset = () => { H = {}; sets = {}; sentTo = []; payloads = []; };
const flat = (o) => Object.entries(o || {}).flat();
globalThis.fetch = async (url, opts) => {
  const cmd = JSON.parse((opts && opts.body) || "[]").map(String);
  const [op, k] = cmd;
  const r = (v) => ({ ok: true, json: async () => ({ result: v }) });
  if (op === "HGETALL") return r(flat(H[k]));
  if (op === "SET") { if (sets[k]) return r(null); sets[k] = 1; return r("OK"); }
  if (op === "HSET") { H[k] = H[k] || {}; for (let i = 2; i < cmd.length; i += 2) H[k][cmd[i]] = cmd[i + 1]; return r(1); }
  if (op === "HDEL") { for (const f of cmd.slice(2)) delete (H[k] || {})[f]; return r(1); }
  return r(null);
};
webpush.sendNotification = async (sub, payload) => { sentTo.push(sub.endpoint); payloads.push(JSON.parse(payload)); return { statusCode: 201 }; };
const subRec = (email, n) => JSON.stringify({ email, startDate: "2026-09-27", sub: { endpoint: `https://push.test/${n}`, keys: { p256dh: "x", auth: "y" } } });
const call = async (q = {}) => {
  let body = null;
  const res = { status() { return this; }, json(b) { body = b; return this; } };
  await handler({ headers: { authorization: "Bearer c" }, query: { kind: "cont", ...q } }, res);
  return body;
};
const seed = () => {
  H[CONT_END_KEY] = { "a@x.com": "2026-12-09", "b@x.com": "2026-12-12", "c@x.com": "2026-12-09" };
  H["push:subs"] = { "https://push.test/1": subRec("a@x.com", 1), "https://push.test/2": subRec("b@x.com", 2), "https://push.test/3": subRec("c@x.com", 3), "https://push.test/4": subRec("z@x.com", 4) };
  H["admin:subs"] = { "c@x.com": JSON.stringify({ paidUntil: "2027-01-20" }) };
};

reset(); seed();
let b = await call();
ok(b.ok && b.reached === 1 && sentTo.join() === "https://push.test/1", "רק מי שהיום יום הגישה האחרון שלה: " + sentTo.join());
ok(payloads[0].title === CONT_TITLE && payloads[0].url === "/?offer=1" && payloads[0].tag === "cont-offer", "הנוסח, והקשה שפותחת את ההצעה");
ok(H["push:cont:done"]["a@x.com"] === "2026-12-09", "נרשם שנשלח");
ok(H["push:log:2026-12-09"] && JSON.parse(H["push:log:2026-12-09"].cont).reached === 1, "נרשם בדוח");

// ריצה שנייה באותו יום: לא נשלח שוב
sentTo = [];
b = await call();
ok(b.skipped && sentTo.length === 0, "ריצה שנייה באותו יום אינה שולחת");
// גם אם הסימון היומי נמחק, אותה אישה לא מקבלת פעמיים
delete sets["push:sent:cont:2026-12-09"]; sentTo = [];
b = await call();
ok(sentTo.length === 0, "פעם אחת לכל תאריך סוף");

// מחוץ לחלון השעות
reset(); seed(); NOW = new Date("2026-12-09T06:00:00Z").getTime();
b = await call();
ok(b.skipped && sentTo.length === 0, "08:00 בבוקר: לא נשלח");
NOW = new Date("2026-12-09T10:30:00Z").getTime();

// שבת
reset(); seed(); NOW = new Date("2026-12-12T10:30:00Z").getTime();
b = await call();
ok(b.skipped === "quiet day" && sentTo.length === 0, "שבת: לא נשלח");
// ויום שישי לפני סוף בשבת
reset(); seed(); NOW = new Date("2026-12-11T10:30:00Z").getTime();
b = await call();
ok(sentTo.join() === "https://push.test/2", "סוף בשבת: יוצאת ביום שישי");
NOW = new Date("2026-12-09T10:30:00Z").getTime();

// בלי מפתח
let code = 0;
await handler({ headers: {}, query: { kind: "cont" } }, { status(c) { code = c; return this; }, json() { return this; } });
ok(code === 401, "בלי הרשאה: 401");

// רשימה ריקה: לא נשלח כלום
reset(); H["push:subs"] = { "https://push.test/1": subRec("a@x.com", 1) };
b = await call();
ok(b.ok && sentTo.length === 0, "בלי רשימת תאריכים לא נשלח כלום");

// v9.14: סוף חבילת חצי שנה
ok(RENEW_TITLE === "ההרגלים שבנית מחכים לך 💜", "כותרת החידוש שאושרה");
ok(renewBody("2027-06-07", "2027-06-07") === "הגישה שלך מסתיימת היום. חידוש בלחיצה אחת באפליקציה", "ביום האחרון: היום");
ok(renewBody("2027-06-12", "2027-06-11") === "הגישה שלך מסתיימת מחר. חידוש בלחיצה אחת באפליקציה", "סוף בשבת, נשלח בשישי: מחר");
ok(renewBody("2027-06-13", "2027-06-11") === "הגישה שלך מסתיימת ב-13.06. חידוש בלחיצה אחת באפליקציה", "חג של יומיים: התאריך");
reset(); seed();
H["admin:subs"] = { "c@x.com": JSON.stringify({ paidUntil: "2027-01-20" }), "h@x.com": JSON.stringify({ plan: "half", paidUntil: "2026-12-09" }), "k@x.com": JSON.stringify({ plan: "half", paidUntil: "2027-03-01" }) };
H["push:subs"]["https://push.test/5"] = subRec("h@x.com", 5);
H["push:subs"]["https://push.test/6"] = subRec("k@x.com", 6);
H[CONT_END_KEY]["k@x.com"] = "2026-12-09";
b = await call();
ok(sentTo.sort().join() === "https://push.test/1,https://push.test/5", "חבילה שנגמרת היום מקבלת, וחבילה שרצה לא: " + sentTo.join());
const pr = payloads.find((x) => x.title === RENEW_TITLE);
ok(pr && pr.body === "הגישה שלך מסתיימת היום. חידוש בלחיצה אחת באפליקציה" && pr.url === "/?offer=1", "נוסח החידוש והקשה שפותחת את ההצעה");
ok(payloads.find((x) => x.title === CONT_TITLE), "ומסיימת התוכנית ממשיכה לקבל את הנוסח שלה");
ok(H["push:cont:done"]["h@x.com"] === "2026-12-09", "החידוש נרשם, פעם אחת לתאריך");

// vercel.json
const { readFileSync } = await import("node:fs");
const vj = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));
ok(vj.crons.some((c) => c.path === "/api/notify?kind=cont"), "משימה מתוזמנת קיימת");

// האפליקציה וה-service worker
const app = readFileSync(new URL("../src/App.jsx", import.meta.url), "utf8");
const sw = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");
ok(/get\("offer"\) === "1"/.test(app) && /notif-url/.test(app), "האפליקציה פותחת את ההצעה מ-offer=1");
ok(/postMessage\(\{ type: "notif-url"/.test(sw), "ה-service worker מודיע לאפליקציה פתוחה");

console.log(`\n${pass} עברו, ${fail} נכשלו`);
process.exit(fail ? 1 : 0);
