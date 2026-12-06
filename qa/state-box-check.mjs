// "מה יש לה עכשיו": שורת הסיכום בכרטיס, וההיסטוריה שמתחתיה.
//
// **הבדיקה החשובה כאן אינה הטקסט אלא שהמסך והשער אינם יכולים לחלוק.** ב-v6.77
// שני הקבצים בחרו שורה אחרת מאותו גיליון, המסך הציג מחזור אחד והאפליקציה נתנה
// אחר, ואף מסך לא אמר שיש בעיה. מרגע שיש שני מוצרים ההזדמנות לאותה תקלה גדולה
// בהרבה, ולכן ההכרעה יושבת ב-`api/_product.js` ושניהם קוראים אותה.
//
// הבדיקה מריצה את `api/admin.js` ואת `api/access.js` האמיתיים על אותו גיליון
// מדומה ומשווה ביניהם, ומושכת את `stateBox` ואת `histBox` מתוך `public/admin.html`
// ומריצה אותן. בלי רשת.
//
//   node qa/state-box-check.mjs

import adminHandler from "../api/admin.js";
import accessHandler from "../api/access.js";
import { readFileSync } from "node:fs";

const KEY = "test-admin-key";
process.env.ADMIN_KEY = KEY;
process.env.ACCESS_SHEET_CSV_URL = "https://sheet.test/csv";
process.env.UPSTASH_REDIS_REST_URL = "https://redis.test";
process.env.UPSTASH_REDIS_REST_TOKEN = "t";

const HDR = 'ID,F_NAME,L_NAME,CF_EMAIL,360 - FINAL  PERSONAL START,ביטלה,קבוצה,חודשי גישה נוספים,בונוס איפור,GLOW-FULL,GLOW-FULL-M,GLOW-PAID,אפליקציית תזונה';
let CSV = HDR;
let store = { hash: {}, kv: {}, list: {} };

globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.startsWith("https://sheet.test")) return { ok: true, text: async () => CSV };
  if (u.startsWith("https://api.manychat.com")) return { ok: true, json: async () => ({ status: "success", data: { id: 1, custom_fields: [], tags: [] } }) };
  const parts = u.replace("https://redis.test/", "").split("/").map(decodeURIComponent);
  const [cmd, a, b, c] = parts;
  const H = (k) => (store.hash[k] = store.hash[k] || {});
  let result = null;
  if (cmd === "HSET") { H(a)[b] = c; result = 1; }
  else if (cmd === "HSETNX") { if (H(a)[b] === undefined) { H(a)[b] = c; result = 1; } else result = 0; }
  else if (cmd === "HGET") result = H(a)[b] ?? null;
  else if (cmd === "HDEL") { delete H(a)[b]; result = 1; }
  else if (cmd === "HGETALL") { const o = H(a); result = Object.keys(o).flatMap((k) => [k, o[k]]); }
  else if (cmd === "KEYS") { const pre = String(a).replace(/\*$/, ""); result = Object.keys(store.kv).filter((k) => k.startsWith(pre)); }
  else if (cmd === "SET") { store.kv[a] = b; result = "OK"; }
  else if (cmd === "GET") result = store.kv[a] ?? null;
  else if (cmd === "DEL") { delete store.kv[a]; result = 1; }
  else result = 0;
  if (cmd === "ZRANGE" || cmd === "ZREVRANGE") result = [];
  return { ok: true, json: async () => ({ result }) };
};

function mkRes() {
  const r = { code: 0, body: null };
  r.status = (c) => { r.code = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  return r;
}
const women = async () => {
  const res = mkRes();
  await adminHandler({ query: { key: KEY, all: "1" }, method: "GET", body: null }, res);
  return (res.body && res.body.women) || [];
};
const one = async (email) => (await women()).find((w) => w.email === email) || null;
const gate = async (email) => {
  const res = mkRes();
  await accessHandler({ query: { email, device: "d1" }, method: "GET" }, res);
  return res.body || {};
};

const sundayMonthsAgo = (n) => { const d = new Date(); d.setMonth(d.getMonth() - n); d.setDate(d.getDate() - d.getDay()); return d.toISOString().slice(0, 10); };
const monthsAgo = (n) => { const d = new Date(); d.setMonth(d.getMonth() - n); return d.toISOString().slice(0, 10); };
const row = ({ email, start = "", cancel = "FALSE", full = "", m = "", paid = "", bonus = "FALSE" }) =>
  `972500000001,רונית,לוי,${email},${start ? start + " 0:00:00" : ""},${cancel},א,3,${bonus},${full},${m},${paid},TRUE`;

let pass = 0, fail = 0;
const check = (name, cond, extra) => {
  if (cond) { pass++; console.log("  ✓ " + name); }
  else { fail++; console.log("  ✗ " + name + (extra ? "  → " + extra : "")); }
};
const reset = () => { store = { hash: {}, kv: {}, list: {} }; };

// ── הרכיבים עצמם, נמשכים מהמסך ולא מועתקים ─────────────────────────────────
const HTML = readFileSync(new URL("../public/admin.html", import.meta.url), "utf8");
const grab = (name) => {
  const at = HTML.indexOf("\n  function " + name + "(w){");
  if (at === -1) throw new Error("לא נמצאה הפונקציה " + name + " ב-public/admin.html");
  let i = HTML.indexOf("{", HTML.indexOf("(w)", at)), depth = 0, end = i;
  for (; end < HTML.length; end++) {
    if (HTML[end] === "{") depth++;
    else if (HTML[end] === "}") { depth--; if (!depth) break; }
  }
  return HTML.slice(at, end + 1);
};
const helpers = `
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const il = (s) => { const p = String(s || "").match(/^(\\d{4})-(\\d{2})-(\\d{2})$/); return p ? p[3] + "." + p[2] + "." + p[1] : String(s || ""); };
  const lastSeen = (w) => w.seen ? "נכנסה " + il(w.seen) : "עוד לא נכנסה";
  const logLines = (w) => "<div class='log'>" + ((w.log || []).length ? "שורה" : "אין") + "</div>";
`;
// **`entryOf` נמשך מהקובץ ולא מועתק לכאן**, בדיוק כמו שתי האחרות, כי העתק היה
// נסחף בעריכה הראשונה. זו המלכודת שכל הבדיקות כאן קיימות כדי למנוע.
const mod = new Function("return (function(){" + helpers + grab("stateBox") + grab("subStateText") + grab("histBox") + grab("entryOf") + "return { stateBox, histBox, entryOf }; })()")();

// v8.99: שורות היומן של המנוי, עם מי ואיך. נמשכות מהמסך.
{
  const lh = `
  const esc = (s) => String(s == null ? "" : s);
  const il = (s) => { const p = String(s || "").match(/^(\\d{4})-(\\d{2})-(\\d{2})$/); return p ? p[3] + "." + p[2] + "." + p[1] : String(s || ""); };
  const stamp = () => "03.12.2026 10:00";
  const mcHistText = () => ""; const freezeLogText = () => ""; const freezeEndText = () => "";
  `;
  const logLines = new Function("return (function(){" + lh + grab("logOldBtn") + grab("logLines") + "return logLines; })()")();
  const one = (L) => logLines({ log: [{ at: "2026-12-03T10:00:00Z", ...L }] });
  const has = (L, t) => one(L).includes(t);
  console.log("\nv8.99: שורות היומן של המנוי");
  check("קנתה מנוי חודשי", has({ by: "דף התשלום", field: "sub", n: 1, plan: "monthly", to: "2027-01-18", next: "2027-01-03" }, "03.12.2026 10:00 · דף התשלום · קנתה מנוי חודשי · החיוב הבא ב-03.01.2027"));
  check("חיוב חודשי מספר 2", has({ by: "דף התשלום", field: "sub", n: 2, plan: "monthly", to: "2027-02-18", next: "2027-02-03" }, "דף התשלום · חיוב חודשי מספר 2 עבר · החיוב הבא ב-03.02.2027"));
  check("ביטלה מהאפליקציה", has({ by: "היא עצמה", field: "sub_cancel", src: "app", to: "2027-01-03" }, "היא עצמה · ביטלה את המנוי מהאפליקציה · פתוח עד 03.01.2027"));
  check("ביטלה מהמסך", has({ by: "טלי", field: "sub_cancel", src: "admin", to: "2027-01-03" }, "טלי · ביטלה את המנוי מהמסך · פתוח עד 03.01.2027"));
  check("בוטל בקארדקום", has({ by: "קארדקום", field: "sub_cancel", src: "cardcom", to: "2027-01-03" }, "קארדקום · המנוי בוטל בקארדקום · פתוח עד 03.01.2027"));
  check("נשלחה הודעת ביטול", has({ by: "מערכת", field: "sub_tell", kind: "cancel", res: "ok" }, "מערכת · נשלחה אליה הודעת ביטול בוואטסאפ"));
  check("הודעה שלא נשלחה, מניצ'ט לא ענה", has({ by: "מערכת", field: "sub_tell", kind: "cancel", res: "failed" }, "מערכת · הודעת הביטול בוואטסאפ לא נשלחה: מניצ'ט לא ענה"));
  check("הודעה שלא נשלחה, לא נמצאה", has({ by: "מערכת", field: "sub_tell", kind: "cancel", res: "not_found" }, "לא נשלחה: לא נמצאה במניצ'ט"));
  check("הודעת חיוב שנכשל", has({ by: "מערכת", field: "sub_tell", kind: "decline", res: "ok" }, "מערכת · נשלחה אליה הודעת חיוב שנכשל בוואטסאפ"));
  check("המנוי הסתיים והתגית ירדה", has({ by: "מערכת", field: "sub_end", plan: "monthly", untagged: true }, "מערכת · המנוי הסתיים · תגית המנוי הוסרה במניצ'ט"));
  check("ניסיון שנכשל", has({ by: "היא עצמה", field: "sub_selffail" }, "היא עצמה · ניסיון ביטול מהאפליקציה נכשל"));
}

console.log("\nהמסך והשער אינם יכולים לחלוק");
// **זו הבדיקה שהסעיף הזה קיים בשבילה.** אותה אישה, שני קבצים, אותה תשובה.
const CASES = [
  ["open360@t.com", { email: "open360@t.com", start: sundayMonthsAgo(1) }, null],
  ["gift@t.com", { email: "gift@t.com", start: sundayMonthsAgo(1), full: "TRUE" }, null],
  ["giftdone@t.com", { email: "giftdone@t.com", start: sundayMonthsAgo(20), full: "TRUE" }, null],
  ["paid@t.com", { email: "paid@t.com", start: sundayMonthsAgo(20), full: "TRUE", paid: "TRUE" }, null],
  ["solo@t.com", { email: "solo@t.com", full: "TRUE" }, null],
  ["cancel@t.com", { email: "cancel@t.com", start: sundayMonthsAgo(1), cancel: "TRUE", full: "TRUE", paid: "TRUE" }, null],
  ["plainend@t.com", { email: "plainend@t.com", start: sundayMonthsAgo(20) }, null],
  ["expglow@t.com", { email: "expglow@t.com", start: sundayMonthsAgo(20), full: "TRUE", paid: "TRUE" }, monthsAgo(14)],
];
for (const [em, spec, gs] of CASES) {
  reset();
  CSV = [HDR, row(spec)].join("\n");
  if (gs) store.hash["glow:start"] = { [em]: gs };
  const g = await gate(em);
  const w = await one(em);
  const st = (w && w.state) || {};
  check(em + " · אותה תשובה בשני הקבצים",
    !!w && st.allowed === (g.allowed === true) && (!g.allowed || st.product === g.product),
    "מסך " + st.product + "/" + st.allowed + " · שער " + g.product + "/" + g.allowed);
}

console.log("\nשורת הסיכום אומרת את מה שאושר");
{
  reset();
  CSV = [HDR, row({ email: "paid@t.com", start: sundayMonthsAgo(20), full: "TRUE", paid: "TRUE" })].join("\n");
  await gate("paid@t.com");
  const w = await one("paid@t.com");
  const h = mod.stateBox(w);
  check("הכותרת היא 'מה יש לה עכשיו'", h.includes("מה יש לה עכשיו"));
  check("שורת 360 קיימת", h.includes("מיי פריים 360"));
  check("שורת הקורס קיימת", h.includes("קורס האיפור המלא"));
  check("וכתוב שהוא נקנה", h.includes("נקנה"), h);
  check("ושורת המסך אומרת קורס האיפור בלבד", h.includes("קורס האיפור בלבד"), h);
  check("ו-360 מוצג כהסתיים", h.includes("הסתיים ב-"), h);
}
{
  reset();
  CSV = [HDR, row({ email: "gift@t.com", start: sundayMonthsAgo(1), full: "TRUE" })].join("\n");
  const w = await one("gift@t.com");
  const h = mod.stateBox(w);
  check("מתנת הוובינר מסומנת כמתנה", h.includes("מתנה מהוובינר"), h);
  // מ-v8.29: התאריכים של המתנה הם בדיוק התאריכים של 360, וזה מה שאומר שהיא נגמרת יחד איתו.
  const d360 = (h.match(/מיי פריים 360<\/span><b>([^<]*)</) || [])[1];
  const dGlow = (h.match(/מתנה מהוובינר<\/span><b>([^<]*)</) || [])[1];
  check("והתאריכים שלה הם התאריכים של 360", !!d360 && d360 === dGlow && / עד /.test(d360), h);
  check("והמסך שלה הוא התוכנית והקורס בתוכה", h.includes("התוכנית, והקורס בתוכה"), h);
}
{
  reset();
  CSV = [HDR, row({ email: "plain@t.com", start: sundayMonthsAgo(1) })].join("\n");
  const w = await one("plain@t.com");
  const h = mod.stateBox(w);
  // **מ-v8.29 מוצג רק מה שיש לה.** רון: "למה לא לרשום פשוט את מה שיש לה". הכלל של
  // v5.07 התהפך כאן במפורש, בהחלטת רון.
  check("מי שאין לה קורס אינה מקבלת שורת קורס", !h.includes("קורס האיפור המלא"), h);
  check("ואין בקופסה שום 'אין'", !/<b>אין<\/b>/.test(h), h);
  check("ושורת 360 נושאת תאריך התחלה וסוף", /מיי פריים 360<\/span><b>\d\d\.\d\d\.\d{4} עד \d\d\.\d\d\.\d{4}</.test(h), h);
}
{
  reset();
  CSV = [HDR, row({ email: "done@t.com", start: sundayMonthsAgo(20) })].join("\n");
  const w = await one("done@t.com");
  const h = mod.stateBox(w);
  check("מי ששני המוצרים שלה סגורים מסומנת כחסומה", h.includes("חסומה, התוכנית הסתיימה"), h);
}
{
  reset();
  CSV = [HDR, row({ email: "new@t.com" })].join("\n");
  const w = await one("new@t.com");
  const h = mod.stateBox(w);
  check("מי שעוד לא שובצה למחזור נאמר לה את זה במפורש", h.includes("עוד לא שובצה למחזור"), h);
}

{
  reset();
  // **הבאג של v7.10:** שורת הקורס נשענה על `glowOwned`, שעונה על "האם הוא שורד
  // את סיום 360", **ולכן מתנת הוובינר הוצגה כ"הסתיים" בזמן שהתוכנית שלה רצה.**
  CSV = [HDR, row({ email: "gift2@t.com", start: sundayMonthsAgo(1), full: "TRUE" })].join("\n");
  const w = await one("gift2@t.com");
  const h = mod.stateBox(w);
  check("מתנה בזמן שהתוכנית רצה אינה מסומנת כהסתיימה", !h.includes("הסתיים"), h);
}
{
  reset();
  // לפני יום 1: יש לה את הקורס, והוא עוד לא נפתח. **שני דברים שונים.**
  const inTwoWeeks = new Date(); inTwoWeeks.setDate(inTwoWeeks.getDate() + 14);
  CSV = [HDR, row({ email: "pre@t.com", start: inTwoWeeks.toISOString().slice(0, 10), full: "TRUE" })].join("\n");
  const w = await one("pre@t.com");
  const h = mod.stateBox(w);
  check("בהמתנה הקורס מתחיל בתאריך ההתחלה ולא מוצג כהסתיים", /מתנה מהוובינר<\/span><b>\d\d\.\d\d\.\d{4} עד /.test(h) && !h.includes("הסתיים"), h);
  check("ושורת המסך אומרת מסך ההמתנה", h.includes("מסך ההמתנה"), h);
}

console.log("\nשורה לכל דבר שיש לה, v8.29");
{
  // **המקרה של הוובינר מ-19.10.2026:** GLOW- DEMO בלבד, כלומר שיעורי הבונוס, בהמתנה.
  reset();
  const inWeek = new Date(); inWeek.setDate(inWeek.getDate() + 7);
  CSV = [HDR, row({ email: "demo@t.com", start: inWeek.toISOString().slice(0, 10), bonus: "TRUE" })].join("\n");
  const w = await one("demo@t.com");
  const h = mod.stateBox(w);
  const end = (h.match(/מיי פריים 360<\/span><b>[^<]* עד ([^<]*)</) || [])[1];
  check("שורת הבונוס מופיעה, עם 'עד' וסוף הגישה", !!end && h.includes("<span>שיעורי הבונוס של Glow</span><b>עד " + end + "</b>"), h);
  check("והקורס המלא אינו מופיע", !h.includes("קורס האיפור המלא"), h);
}
{
  reset();
  CSV = [HDR, row({ email: "nobonus@t.com", start: sundayMonthsAgo(1) })].join("\n");
  const h = mod.stateBox(await one("nobonus@t.com"));
  check("בלי בונוס אין שורת בונוס", !h.includes("שיעורי הבונוס"), h);
}
{
  // שם המסלול כמו התג שבכרטיס. החלטת רון: SMART.
  const base = { start: "2026-10-25", state: { open360Base: true, allowed: true, end360: "2027-01-02", product: "360" } };
  check("SMART נקרא SMART", mod.stateBox({ ...base, solo: 10 }).includes("<span>SMART</span><b>25.10.2026 עד 02.01.2027</b>"));
  check("סולו 6 נקרא 'סולו 6'", mod.stateBox({ ...base, solo: 6 }).includes("<span>סולו 6</span>"));
  // v8.99: הסטטוס לפי הטבלה שרון אישר, וגם אחרי שהמנוי הסתיים.
  const sb = (sub) => mod.stateBox({ ...base, sub, state: { ...base.state, subOn: true } });
  check("מנוי פעיל מקבל שורה משלו", sb({ status: "active", paidUntil: "2026-11-16", nextCharge: "2026-11-01" }).includes("<span>מנוי חודשי</span><b>פעיל · החיוב הבא ב-01.11.2026</b>"));
  check("בוטל מהאפליקציה", sb({ status: "cancelled", paidUntil: "2026-11-01", cancelledAt: "2026-10-20", cancelSrc: "app" }).includes("<b>בוטל ב-20.10.2026 מהאפליקציה · פתוח עד 01.11.2026</b>"));
  check("בוטל מהמסך, עם השם", sb({ status: "cancelled", paidUntil: "2026-11-01", cancelledAt: "2026-10-20", cancelSrc: "admin", cancelledBy: "טלי" }).includes("<b>בוטל ב-20.10.2026 מהמסך, טלי · פתוח עד 01.11.2026</b>"));
  check("בוטל בקארדקום", sb({ status: "cancelled", paidUntil: "2026-11-01", cancelledAt: "2026-10-20", cancelSrc: "cardcom", cancelledBy: "קארדקום" }).includes("<b>בוטל ב-20.10.2026 בקארדקום · פתוח עד 01.11.2026</b>"));
  check("חיוב נכשל", sb({ status: "active", paidUntil: "2026-11-16", declinedAt: "2026-11-01" }).includes("<b>החיוב של 01.11.2026 לא עבר · הגישה תיסגר ב-16.11.2026 אם החיוב לא יעבור עד אז</b>"));
  check("חבילת חצי שנה", sb({ status: "active", plan: "half", paidUntil: "2027-04-01" }).includes("<span>חבילת חצי שנה</span><b>פעילה עד 01.04.2027</b>"));
  check("מנוי שהסתיים", sb({ status: "ended", paidUntil: "2026-11-16", endedAt: "2026-11-17" }).includes("<b>הסתיים ב-17.11.2026</b>"));
  check("הקפאה עם תאריך חזרה", mod.stateBox({ start: "2026-09-06", frozen: true, freeze: { back: "2026-11-01" }, state: { allowed: false, reason: "frozen", product: "360" } }).includes("<b>בהקפאה, חוזרת 01.11.2026</b>"));
  check("קונת הקורס לבדו אינה מקבלת שורת 360", !mod.stateBox({ glowFull: true, state: { allowed: true, product: "glow", glowSource: "paid", glowOpen: true, endGlow: "2027-10-01" } }).includes("מיי פריים 360"));
}

console.log("\nההיסטוריה, ובדרופדאון");
{
  reset();
  CSV = [HDR, row({ email: "paid@t.com", start: sundayMonthsAgo(20), full: "TRUE", paid: "TRUE" })].join("\n");
  await gate("paid@t.com");
  const w = await one("paid@t.com");
  const h = mod.histBox(w);
  check("היא בתוך details ולא פרושה על המסך", h.startsWith("<details"), h.slice(0, 40));
  check("והכותרת שלה 'היסטוריה'", h.includes("<summary>היסטוריה</summary>"));
  check("הצטרפה לתוכנית", h.includes("הצטרפה לתוכנית"));
  check("סיימה את התוכנית", h.includes("סיימה את התוכנית"));
  check("נכנסה לקורס לראשונה", h.includes("נכנסה לקורס לראשונה"), h);
  check("הקורס נגמר", h.includes("הקורס נגמר"), h);
  check("נכנסה לאחרונה", h.includes("נכנסה לאחרונה"));
  check("ויומן השינויים בתוכה", h.includes("שינויים שנעשו כאן"));
  // **תאריך הקנייה אינו קיים אצלנו**, ולכן אסור שהמסך יקרא לזה קנייה.
  check("לא נאמר בשום מקום 'תאריך קנייה' כאילו הוא ידוע", !/נקנה ב-|תאריך הקנייה:/.test(h), h);
  check("ונאמר במפורש שזה היום הראשון ולא הקנייה", h.includes("היום הראשון שבו היא נכנסה לקורס"), h);
}
{
  reset();
  CSV = [HDR, row({ email: "plain@t.com", start: sundayMonthsAgo(1) })].join("\n");
  const w = await one("plain@t.com");
  const h = mod.histBox(w);
  check("למי שאין קורס אין שורות של קורס", !h.includes("נכנסה לקורס לראשונה"), h);
}

console.log("\nשורת ההמתנה במסך, ובקופי שרון אישר");
{
  const APP = readFileSync(new URL("../src/App.jsx", import.meta.url), "utf8");
  check("הקופי של רון נמצא באפליקציה מילה במילה",
    APP.includes("💄 קורס הביוטי Glow המלא במתנה יפתח באפליקציה ביום הראשון של התוכנית, יחד עם כל התכנים של תוכנית הליווי."));
  // **בלי כפתור, כי אין עדיין לאן ללחוץ.** הקורס נעול עד יום 1.
  const at = APP.indexOf("קורס הביוטי Glow המלא במתנה");
  check("ואין בה כפתור לצפייה", !APP.slice(at, at + 400).includes("<Btn"), "");
  // מסך ההמתנה מקבל את הבונוס ואת ההמתנה כשני שדות נפרדים, ולא `glow || glowFull`
  // כפי שהיה, אחרת הקורס היה נפתח שוב בתקופת ההמתנה.
  check("מסך ההמתנה אינו פותח יותר את הקורס המלא", !APP.includes("glow={glow || glowFull}"));
}

console.log("\nמסך הפתיחה תקף גם לקונת הקורס");
{
  const APP = readFileSync(new URL("../src/App.jsx", import.meta.url), "utf8");
  check("הכותרת היא 'ברוכה הבאה לאפליקציית מיי פריים'", APP.includes("ברוכה הבאה לאפליקציית מיי פריים"));
  // רון: "צריך פשוט לשנות את השם כדי שזה יהיה תקף בכל מקרה." קונת הקורס אין לה
  // יומן מעקב בכלל, ומסך הפתיחה הזה נראה לה בכל טעינה.
  check("ואינה מבטיחה יומן מעקב למי שאין לה", !APP.includes("ברוכה הבאה לאפליקציית המעקב היומי"));
}

// **הבדיקות האלה חייבות לרוץ לפני השורה שמסכמת ולפני `process.exit`.** ב-v7.18
// הוספתי בדיקות אחריו, הן היו קוד מת ולא רצו בכלל, והמונה הוא שגילה.
console.log("\nמאיפה היא נכנסת");
{
  check("אפליקציה מותקנת", mod.entryOf({ usage: { standalone: 1 } }) === "אפליקציה מותקנת");
  check("דפדפן", mod.entryOf({ usage: { standalone: 0 } }) === "דפדפן, לא מותקנת");
  // **היעדר שורה אינו תשובה בכלי עבודה**, לפי הכלל של v5.07. פקידה שרואה שורה
  // חסרה אינה יודעת אם היא מותקנת או שאין לנו נתון.
  check("אין נתוני שימוש כלל", mod.entryOf({}) === "לא ידוע עדיין");
  check("יש שימוש בלי הסימון", mod.entryOf({ usage: { videosDone: 3 } }) === "לא ידוע עדיין");
  // אפס הוא ערך אמיתי ולא היעדר, ולכן הוא לא יכול ליפול ל"לא ידוע".
  check("אפס נקרא כדפדפן ולא כחסר", mod.entryOf({ usage: { standalone: 0 } }) !== "לא ידוע עדיין");
  check("השורה יושבת בקופסה עצמה", HTML.includes("<span>נכנסת מ</span>"));
  // הערך מגיע מ-api/usage.js, ואם השדה יירד משם השורה תציג "לא ידוע" לכולן בשקט.
  check("והשדה נשמר בשרת", readFileSync(new URL("../api/usage.js", import.meta.url), "utf8").includes("standalone:"));
}

console.log(`\n${pass} מתוך ${pass + fail} עברו.\n`);
process.exit(fail ? 1 : 0);
