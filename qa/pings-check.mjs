// v9.50: לשונית "פניות" בכרטיס במסך הניהול. מריצה את api/admin.js האמיתי מול Redis מדומה,
// ומושכת את pingPanel מתוך public/admin.html ומריצה אותה. בלי רשת.
//
//   node qa/pings-check.mjs

import fs from "node:fs";
import adminHandler from "../api/admin.js";
import { pingPhone, readPings, PING_HIST } from "../api/_pings.js";

const KEY = "test-admin-key";
process.env.ADMIN_KEY = KEY;
process.env.UPSTASH_REDIS_REST_URL = "https://redis.test";
process.env.UPSTASH_REDIS_REST_TOKEN = "t";

const lists = {};
let mode = "ok", writes = 0, logged = [];
const origLog = console.log, origErr = console.error, origWarn = console.warn;
globalThis.fetch = async (url, opts) => {
  const body = opts && opts.body ? JSON.parse(opts.body) : null;
  const cmd = body && Array.isArray(body) ? body : String(url).replace("https://redis.test/", "").split("/").map(decodeURIComponent);
  if (mode === "down") return { ok: false, status: 500, json: async () => ({ error: "boom" }) };
  if (mode === "err") return { ok: true, json: async () => ({ error: "WRONGTYPE" }) };
  let result = null;
  if (cmd[0] === "LRANGE") {
    const l = lists[cmd[1]] || [];
    const start = Number(cmd[2]), end = Number(cmd[3]);
    const s = start < 0 ? Math.max(0, l.length + start) : start;
    const e = end < 0 ? l.length + end : end;
    result = l.slice(s, e + 1);
  } else if (/^(SET|HSET|RPUSH|LPUSH|DEL|HDEL|INCR|EXPIRE)$/.test(String(cmd[0]))) writes++;
  return { ok: true, json: async () => ({ result }) };
};

const mkRes = () => { const r = { code: 0, body: null }; r.status = (c) => { r.code = c; return r; }; r.json = (b) => { r.body = b; return r; }; r.setHeader = () => {}; r.send = (b) => { r.body = b; return r; }; return r; };
const get = async (key, q) => { const res = mkRes(); await adminHandler({ method: "GET", query: { key, ...q }, headers: {} }, res); return res; };

let pass = 0, fail = 0;
const check = (name, cond, extra) => { if (cond) { pass++; origLog("  ✓ " + name); } else { fail++; origLog("  ✗ " + name + (extra ? "  → " + extra : "")); } };

const PH = "972541234567";
const SECRET = "סוכרת והורמונים, מידע רפואי";
lists[PING_HIST + PH] = [
  JSON.stringify({ id: "1", at: "20.12.2026 09:00", q: "שאלה ראשונה", sentAt: "20.12.2026 09:30", a: "תשובה ראשונה", ch: "וואטסאפ" }),
  "לא JSON",
  JSON.stringify({ id: "2", at: "25.12.2026 08:12", q: "שורה א\nשורה ב <script>alert(1)</script> " + SECRET, sentAt: "25.12.2026 08:20", a: "התשובה <b>שנשלחה</b>", ch: "וואטסאפ", extra: "x" }),
  JSON.stringify({ id: "3" }),
];

origLog("\nהטלפון");
check("972 נשאר", pingPhone("972541234567") === PH);
check("0 בהתחלה הופך ל-972", pingPhone("054-123-4567") === PH);
check("ריק אינו טלפון", pingPhone("") === "" && pingPhone("abc") === "");

origLog("\nהשרת");
console.log = (...a) => logged.push(a.join(" ")); console.error = console.log; console.warn = console.log;
let r = await get(KEY, { pings: "054-123-4567" });
console.log = origLog; console.error = origErr; console.warn = origWarn;
check("מחזיר את הפניות", r.body.ok === true && r.body.pings.length === 2, JSON.stringify(r.body));
check("**החדשה ראשונה**", r.body.pings[0].id === "2" && r.body.pings[1].id === "1");
check("איבר פגום וריק נזרקים", !r.body.pings.some((p) => p.id === "3"));
check("רק השדות המוכרים", !("extra" in r.body.pings[0]));
check("**שום דבר לא נכתב**", writes === 0);
check("**הטקסט של הלקוחה לא נכתב ללוג**", !logged.some((l) => l.includes(SECRET)));
r = await get("wrong-key", { pings: PH });
check("בלי מפתח: 401", r.code === 401);
r = await get(KEY, { pings: "" });
check("בלי טלפון: רשימה ריקה", r.body.ok === true && r.body.pings.length === 0);
r = await get(KEY, { pings: "972500000000" });
check("אין לה פניות: רשימה ריקה", r.body.ok === true && r.body.pings.length === 0);
mode = "down"; r = await get(KEY, { pings: PH });
check("Redis נופל: ok false", r.body.ok === false && r.body.error === "pings_failed");
mode = "err"; r = await get(KEY, { pings: PH });
check("שגיאה של Redis: ok false", r.body.ok === false);
mode = "ok";
const big = await readPings(PH, "https://redis.test", "t");
check("readPings ישירות", big.ok && big.pings.length === 2);

origLog("\nהמסך");
const html = fs.readFileSync(new URL("../public/admin.html", import.meta.url), "utf8");
const grab = (name) => { const i = html.indexOf("function " + name + "("); let d = 0, j = html.indexOf("{", i); for (let k = j; k < html.length; k++) { if (html[k] === "{") d++; else if (html[k] === "}") { d--; if (!d) return html.slice(i, k + 1); } } };
check("הלשונית ברשימה, אחרי תשלומים", html.includes('["pay","תשלומים"],["ping","פניות"]'));
check("הלשונית מחוברת לכרטיס", html.includes('TAB==="ping"   ? pingPanel(w)'));
const env = {};
const fn = new Function("PINGS", "esc", "phoneOf", "pingLoad", "render", grab("pingText") + "\n" + grab("pingPanel") + "\nreturn pingPanel;");
const esc = eval("(" + grab("esc").replace(/^function esc/, "function") + ")");
const PINGS = {};
let loads = 0;
const panel = fn(PINGS, esc, () => PH, (w) => { loads++; PINGS[w.email] = { state: "loading" }; }, () => {});
const w = { email: "a@b.c" };
let out = panel(w);
check("נטען בפתיחה, פעם אחת", loads === 1 && out.includes("טוען פניות..."));
PINGS["a@b.c"] = { state: "ok", list: big.pings };
out = panel(w);
check("כתבה ב- ותאריך", out.includes("כתבה ב-25.12.2026 08:12"));
check("ענינו ב- ותאריך", out.includes("ענינו ב-25.12.2026 08:20"));
check("**script אינו נכנס כ-HTML**", !out.includes("<script>") && out.includes("&lt;script&gt;"));
check("**b מהתשובה אינו נכנס כ-HTML**", !out.includes("<b>שנשלחה") && out.includes("&lt;b&gt;"));
check("ירידת שורה נשמרת", out.includes("שורה א<br>שורה ב"));
check("החדשה למעלה", out.indexOf("25.12.2026 08:12") < out.indexOf("20.12.2026 09:00"));
PINGS["a@b.c"] = { state: "ok", list: [] };
check("ריק: הנוסח שאושר", panel(w).includes("עדיין אין פניות שמורות."));
PINGS["a@b.c"] = { state: "failed", t: Date.now() };
check("תקלה: הודעה, בלי טעינה חוזרת מיד", panel(w).includes("הפניות לא נטענו. אפשר לנסות שוב בעוד רגע.") && loads === 1);
PINGS["a@b.c"] = { state: "failed", t: Date.now() - 20000 };
panel(w);
check("תקלה ישנה: טוען שוב", loads === 2);

origLog(`\n${pass} מתוך ${pass + fail} עברו.`);
process.exit(fail ? 1 : 0);
