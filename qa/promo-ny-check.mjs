// "פותחות שנה חדשה" לסמארט. v9.49
//
//   node qa/promo-ny-check.mjs
//
// **בלי רשת.** מריץ את `api/_ref.js` ואת `api/admin.js` האמיתיים מול Redis בזיכרון, ואת שתי
// הפונקציות של המסך מתוך `public/admin.html`. העיקר: 28 יום בחלון 25.12.2026 עד 2.1.2027 לפי
// שעת התשלום, **גם למי שכבר קיבלה את הטבת נובמבר**, פעם אחת לכל אישה, ונובמבר לא זז.
import { readFileSync } from "node:fs";
process.env.UPSTASH_REDIS_REST_URL = "redis://r";
process.env.UPSTASH_REDIS_REST_TOKEN = "t";
process.env.ADMIN_KEY = "adminkey";
process.env.APP_REF_KEY = "refkey";
delete process.env.MC_SYNC_SECRET;

let pass = 0, fail = 0;
const ck = (name, ok, info) => { if (ok) pass++; else fail++; console.log(`  ${ok ? "✓" : "✗"} ${name}${ok ? "" : "  → " + JSON.stringify(info)}`); };

const H = {}; let down = false;
const hash = (k) => (H[k] = H[k] || {});
function run(cmd) {
  const [c, ...a] = cmd.map(String);
  if (down && c === "HSET") throw new Error("down");
  switch (c) {
    case "HGET": return (H[a[0]] || {})[a[1]] ?? null;
    case "HSET": { const h = hash(a[0]); for (let i = 1; i + 1 < a.length; i += 2) h[a[i]] = a[i + 1]; return 1; }
    case "HSETNX": { const h = hash(a[0]); if (h[a[1]] !== undefined) return 0; h[a[1]] = a[2]; return 1; }
    case "HDEL": if (H[a[0]]) delete H[a[0]][a[1]]; return 1;
    case "HGETALL": return Object.entries(H[a[0]] || {}).flat();
    default: return null;
  }
}
globalThis.fetch = async (url, opt) => {
  const u = String(url);
  if (u.startsWith("redis://")) {
    if (u.endsWith("/pipeline")) { const cmds = JSON.parse(opt.body); return { ok: true, json: async () => cmds.map((c) => { try { return { result: run(c) }; } catch (e) { return { error: "down" }; } }) }; }
    const cmd = opt && opt.body ? JSON.parse(opt.body) : u.slice(10).split("/").map(decodeURIComponent);
    try { return { ok: true, json: async () => ({ result: run(cmd) }) }; } catch (e) { throw e; }
  }
  throw new Error("unexpected fetch " + u);
};

const ref = await import("../api/_ref.js");
const rp = async (cmd) => run(cmd);
const bonus = (e) => JSON.parse((H["ref:bonus"] || {})[e] || "{}");

console.log("\nהחלון\n");
ck("פותח ב-24.12.2026 22:00 UTC, כלומר 25.12 בחצות בישראל", ref.PROMO_NY_FROM === Date.UTC(2026, 11, 24, 22, 0, 0));
ck("נסגר ב-2.1.2027 22:00 UTC, כלומר מוצאי שבת 23:59:59 בישראל", ref.PROMO_NY_TO === Date.UTC(2027, 0, 2, 22, 0, 0));
ck("מפתח נפרד מנובמבר", ref.PROMO_NY27 === "promo:ny27" && ref.PROMO_NY27 !== ref.PROMO_NOV26);

const r0 = await ref.promoChargeAll({ email: "a@test.com", orderId: "o0", paidAt: "2026-12-24T21:59:59Z" }, rp);
ck("שנייה לפני הפתיחה: מחוץ לחלון, ושום דבר לא נכתב", r0.json.skipped === "outside_window" && !(H["promo:ny27"] || {})["a@test.com"] && !bonus("a@test.com").pd, r0.json);
const r1 = await ref.promoChargeAll({ email: "a@test.com", orderId: "o1", paidAt: "2026-12-24T22:00:00Z" }, rp);
ck("**ברגע הפתיחה: 28 יום**", r1.json.days === 28 && bonus("a@test.com").pd === 28 && bonus("a@test.com").py === 28, { r: r1.json, b: bonus("a@test.com") });
const r2 = await ref.promoChargeAll({ email: "a@test.com", orderId: "o2", paidAt: "2026-12-30T10:00:00Z" }, rp);
ck("**קנייה שנייה בחלון: פעם אחת בלבד**", r2.json.already && bonus("a@test.com").pd === 28, { r: r2.json, b: bonus("a@test.com") });
const r3 = await ref.promoChargeAll({ email: "b@test.com", orderId: "o3", paidAt: "2027-01-02T21:59:59Z" }, rp);
ck("ההארכה, שנייה לפני הסגירה: 28 יום", r3.json.days === 28 && bonus("b@test.com").pd === 28, r3.json);
const r4 = await ref.promoChargeAll({ email: "c@test.com", orderId: "o4", paidAt: "2027-01-02T22:00:00Z" }, rp);
ck("ברגע הסגירה: מחוץ לחלון", r4.json.skipped === "outside_window" && !bonus("c@test.com").pd, r4.json);

console.log("\nקונת נובמבר\n");
hash("promo:nov26")["n@test.com"] = JSON.stringify({ order: "nov1" });
hash("ref:bonus")["n@test.com"] = JSON.stringify({ pd: 28, m: 1, f: 1 });
const r5 = await ref.promoChargeAll({ email: "n@test.com", orderId: "o5", paidAt: "2026-12-26T08:00:00Z" }, rp);
ck("**קנתה בנובמבר וקונה שוב: עוד 28 יום, 56 בסך הכל**", r5.json.days === 28 && bonus("n@test.com").pd === 56 && bonus("n@test.com").py === 28, bonus("n@test.com"));
ck("וחודש החברה שלה נשאר", bonus("n@test.com").m === 1 && bonus("n@test.com").f === 1, bonus("n@test.com"));
const r6 = await ref.promoChargeAll({ email: "d@test.com", orderId: "o6", paidAt: "2026-11-10T10:00:00Z" }, rp);
ck("קנייה בנובמבר עדיין עוברת בהטבת נובמבר בלבד", r6.json.days === 28 && (H["promo:nov26"] || {})["d@test.com"] && !(H["promo:ny27"] || {})["d@test.com"] && !bonus("d@test.com").py, bonus("d@test.com"));
const r7 = await ref.promoChargeAll({ email: "e@test.com", orderId: "o7", paidAt: "2026-12-10T10:00:00Z" }, rp);
ck("בין שני המבצעים: שום דבר", r7.json.skipped === "outside_window" && !bonus("e@test.com").pd, r7.json);

console.log("\nתקלות\n");
const b0 = await ref.promoChargeAll({ email: "f@test.com", orderId: "", paidAt: "2026-12-26T08:00:00Z" }, rp);
ck("בלי מספר הזמנה: 400", b0.status === 400);
down = true;
const b1 = await ref.promoChargeAll({ email: "g@test.com", orderId: "o8", paidAt: "2026-12-26T08:00:00Z" }, rp);
down = false;
ck("**שמירה שנכשלה: 502, והסימון משתחרר לניסיון הבא**", b1.status === 502 && !(H["promo:ny27"] || {})["g@test.com"], { s: b1.status, k: (H["promo:ny27"] || {})["g@test.com"] });
const b2 = await ref.promoChargeAll({ email: "g@test.com", orderId: "o8", paidAt: "2026-12-26T08:00:00Z" }, rp);
ck("והניסיון הבא מצליח", b2.json.days === 28 && bonus("g@test.com").pd === 28, b2.json);
const b3 = await ref.promoChargeAll({ email: " H@Test.com\u200f", orderId: "o9", paidAt: "2026-12-26T08:00:00Z" }, rp);
ck("מייל עם רווח, אותיות גדולות ותו נסתר נשמר נקי", b3.json.email === "h@test.com" && bonus("h@test.com").pd === 28, b3.json);

console.log("\nדרך api/admin.js\n");
const { default: admin } = await import("../api/admin.js");
const call = async (req) => { const r = { code: 0, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, setHeader() {}, end() { return this; } }; await admin({ headers: {}, body: null, method: "GET", ...req }, r); return r; };
const p0 = await call({ method: "POST", query: { promocharge: "" }, body: { email: "z@test.com", orderId: "z1", paidAt: "2026-12-26T08:00:00Z" } });
ck("בלי מפתח: 401, ושום דבר לא נכתב", p0.code === 401 && !(H["promo:ny27"] || {})["z@test.com"], p0.code);
const p1 = await call({ method: "POST", query: { promocharge: "" }, headers: { "x-ref-key": "refkey" }, body: { email: "z@test.com", orderId: "z1", paidAt: "2026-12-26T08:00:00Z" } });
ck("**עם מפתח, באותה כתובת של נובמבר: 28 יום**", p1.code === 200 && p1.body.days === 28 && bonus("z@test.com").py === 28, p1.body);
const adminSrc = readFileSync(new URL("../api/admin.js", import.meta.url), "utf8");
ck("החלפת מייל מעבירה גם את הסימון החדש", /MOVE_HASHES_NX = \[[^\]]*PROMO_NY27/.test(adminSrc));
ck("ומסך הניהול מקבל כמה מהימים של המבצע החדש", /ny: refB \? Math\.min\(refDays/.test(adminSrc));

console.log("\nבמסך הניהול\n");
const html = readFileSync(new URL("../public/admin.html", import.meta.url), "utf8");
const grab = (name) => { const i = html.indexOf("function " + name + "("); let d = 0, j = html.indexOf("{", i); for (let k = j; k < html.length; k++) { if (html[k] === "{") d++; else if (html[k] === "}" && --d === 0) return html.slice(i, k + 1); } };
const il = (iso) => { const p = String(iso).split("-"); return p[2] + "." + p[1] + "." + p[0]; };
const untilAddText = new Function("il", grab("untilAddText") + "; return untilAddText;")(il);
const t1 = untilAddText("2027-03-01", 0, 56, 28);
ck("**שני המבצעים נאמרים בנפרד**", t1.includes("28 יום של הטבת נובמבר") && t1.includes("28 יום של פותחות שנה חדשה") && t1.includes("29.04.2027") === false && t1.includes("26.04.2027"), t1);
const t2 = untilAddText("2027-03-01", 0, 28, 28);
ck("רק המבצע החדש: בלי שורת נובמבר", !t2.includes("נובמבר") && t2.includes("28 יום של פותחות שנה חדשה"), t2);
const t3 = untilAddText("2027-03-01", 0, 28);
ck("רשומה ישנה בלי py: נובמבר כמו קודם", t3.includes("28 יום של הטבת נובמבר") && !t3.includes("שנה חדשה"), t3);
ck("בכרטיס: שורה נפרדת לכל מבצע", html.includes("lines.push(['פותחות שנה חדשה', '+'+nyD+' יום'])") && html.includes("lines.push(['הטבת נובמבר', '+'+novD+' יום'])"));

console.log(`\n${pass} מתוך ${pass + fail} עברו.`);
process.exit(fail ? 1 : 0);
