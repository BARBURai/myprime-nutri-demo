// שאלה חיה במניצ'ט לפני חסימה, ו"שילמו ולא נרשמו" לקונה חוזרת. v8.79
//
//   node qa/mc-live-check.mjs
//
// **רון: "מאשר את שניהם, תבנה בדב".** מניצ'ט לא תמיד שולח לשרת כשמשהו משתנה (yifatperetz,
// 29.11.2026: תגיות הביטול הוסרו ולא נשלח כלום), ואישה משלמת נחסמה. השער שואל עכשיו את
// מניצ'ט פעם אחת לפני שהוא חוסם לפי השרת.
//
// **מה שהכי חשוב כאן:** מי שנכנסת כרגיל אינה נוגעת במניצ'ט בכלל · שום דבר אינו נפתח כשמקור
// אחר עדיין חוסם · ותקלה משאירה את ההחלטה כמו היום.
//
// **בלי רשת.** `fetch` מוחלף כולו: Redis בזיכרון, גיליון מדומה ומניצ'ט מדומה.
process.env.ACCESS_SHEET_CSV_URL = "https://sheet.test/csv";
process.env.UPSTASH_REDIS_REST_URL = "redis://r";
process.env.UPSTASH_REDIS_REST_TOKEN = "t";
process.env.MANYCHAT_TOKEN = "mc-token";
process.env.MC_SYNC_SECRET = "s3cret-mc";
process.env.MC_TAGS_TIMEOUT_MS = "200";

const sunday = (() => { const d = new Date(); d.setUTCDate(d.getUTCDate() - 14); while (d.getUTCDay() !== 0) d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); })();
const START = "360 - FINAL  PERSONAL START";
const P = { A: "972501111111", B: "972502222222", C: "972503333333", D: "972504444444", E: "972505555555" };
let SHEET = `ID,F_NAME,CF_EMAIL,${START},ביטלה,חודשי גישה נוספים,SMART
${P.A},יפעת,a@test.com,${sunday} 12:00:00,,,TRUE
${P.B},בת,b@test.com,${sunday} 12:00:00,TRUE,,TRUE
${P.C},רונית,c@test.com,${sunday} 12:00:00,,,TRUE
`;

let H = {}, S = {}, L = {}, mcCalls = [], redisDown = false;
const MC = { mode: "ok", contacts: {} };
const hash = (k) => (H[k] = H[k] || {});
function run(cmd) {
  const [c, ...a] = cmd.map(String);
  switch (c) {
    case "GET": return S[a[0]] ?? null;
    case "SET": {
      if (a.includes("NX") && S[a[0]] !== undefined) return null;
      S[a[0]] = a[1]; return "OK";
    }
    case "HGET": return (H[a[0]] || {})[a[1]] ?? null;
    case "HMGET": return a.slice(1).map((f) => (H[a[0]] || {})[f] ?? null);
    case "HSET": { const h = hash(a[0]); for (let i = 1; i + 1 < a.length; i += 2) h[a[i]] = a[i + 1]; return 1; }
    case "HSETNX": { const h = hash(a[0]); if (h[a[1]] !== undefined) return 0; h[a[1]] = a[2]; return 1; }
    case "HDEL": if (H[a[0]]) for (const f of a.slice(1)) delete H[a[0]][f]; return 1;
    case "HGETALL": return Object.entries(H[a[0]] || {}).flat();
    case "HINCRBY": { const h = hash(a[0]); h[a[1]] = String((Number(h[a[1]]) || 0) + Number(a[2])); return Number(h[a[1]]); }
    case "INCR": S[a[0]] = String((Number(S[a[0]]) || 0) + 1); return Number(S[a[0]]);
    case "DEL": delete H[a[0]]; delete S[a[0]]; delete L[a[0]]; return 1;
    case "LPUSH": (L[a[0]] = L[a[0]] || []).unshift(a[1]); return L[a[0]].length;
    case "LTRIM": L[a[0]] = (L[a[0]] || []).slice(Number(a[1]), Number(a[2]) + 1); return "OK";
    case "LRANGE": return (L[a[0]] || []).slice(Number(a[1]), Number(a[2]) + 1);
    case "ZCARD": return 1;
    case "ZSCORE": return Date.now();
    case "SISMEMBER": return 0;
    default: return 1;
  }
}
const contact = (phone, email, start, tags) => ({
  id: "9" + phone.slice(-6), whatsapp_phone: "+" + phone, first_name: "x",
  custom_fields: [{ name: "WA_PHONE", value: phone }, { name: "CF_EMAIL", value: email }, { name: START, value: start }],
  tags: tags.map((name, i) => ({ id: i, name })),
});
globalThis.fetch = async (url, opt) => {
  const u = String(url);
  if (u.indexOf("redis://") === 0) {
    if (redisDown) throw new Error("Redis נפל");
    if (u.endsWith("/pipeline")) { const cmds = JSON.parse(opt.body); return { ok: true, json: async () => cmds.map((c) => ({ result: run(c) })) }; }
    const cmd = opt && opt.body ? JSON.parse(opt.body) : u.slice("redis://r/".length).split("/").map(decodeURIComponent);
    return { ok: true, json: async () => ({ result: run(cmd) }) };
  }
  if (u.indexOf("https://api.manychat.com/") === 0) {
    mcCalls.push(u);
    if (MC.mode === "hang") return new Promise(() => {});
    if (MC.mode === "throw") throw new Error("מניצ'ט נפל");
    const p = new URL(u).searchParams.get("field_value");
    const d = MC.contacts[p] || [];
    return { ok: true, status: 200, json: async () => ({ status: "success", data: d }) };
  }
  return { ok: true, status: 200, text: async () => SHEET };
};

const { default: gate } = await import(new URL("../api/access.js", import.meta.url));
const pay = await import(new URL("../api/_paywatch.js", import.meta.url));

const resOf = () => { const o = { body: null }; return [o, { status: () => ({ json: (j) => { o.body = j; } }), setHeader: () => {} }]; };
async function login(email) { const [o, res] = resOf(); await gate({ query: { email, device: "d1" }, headers: {} }, res); return o.body; }
const serverRow = (phone, email, start, extra = {}) => {
  const cells = Object.assign({ ID: phone, CF_EMAIL: email, [START]: start, SMART: "TRUE", "ביטלה": "" }, extra);
  hash("mc:rows")[phone] = JSON.stringify({ cells, t: 1, src: "mc", tags: Object.keys(extra).filter((k) => extra[k] === "TRUE").concat(["SMART"]) });
  hash("mc:byemail")[email] = JSON.stringify({ [phone]: cells });
};
const reset = () => { H = {}; S = {}; L = {}; mcCalls = []; MC.mode = "ok"; MC.contacts = {}; redisDown = false; };

let pass = 0, fail = 0;
const ck = (n, c, x) => { if (c) { pass++; console.log("  ✓ " + n); } else { fail++; console.log("  ✗ " + n + (x ? "  → " + x : "")); } };
const J = (x) => JSON.stringify(x);

// ============================================================
console.log("\nמי שנכנסת כרגיל אינה נוגעת במניצ'ט\n");
reset();
serverRow(P.C, "c@test.com", sunday + " 12:00:00");
let r = await login("c@test.com");
ck("נכנסת", r.allowed === true, J(r));
ck("**ואפס פניות למניצ'ט**", mcCalls.length === 0, mcCalls.join(" | "));

// ============================================================
console.log("\nהמקרה של יפעת: השרת אומר ביטול, ומניצ'ט כבר לא\n");
reset();
serverRow(P.A, "a@test.com", sunday + " 12:00:00", { "ביטלה": "TRUE" });
MC.contacts[P.A] = [contact(P.A, "a@test.com", sunday + " 12:00:00", ["SMART"])];
r = await login("a@test.com");
ck("נכנסת", r.allowed === true, J(r));
ck("פנייה אחת בלבד למניצ'ט", mcCalls.length === 1, mcCalls.join(" | "));
ck("הפנייה היא חיפוש לפי הטלפון", /findByCustomField/.test(mcCalls[0] || "") && (mcCalls[0] || "").includes(P.A));
const rowA = JSON.parse(H["mc:rows"][P.A]);
ck("השורה בשרת התעדכנה: ביטלה ריק", rowA.cells["ביטלה"] === "", J(rowA.cells));
ck("השורה נשמרה כשורה ממניצ'ט", rowA.src === "mc");
ck("**הדוגמאות של מניצ'ט לא נגעו**, כי זו לא בקשה שלו", !(L["mc:samples"] || []).length);
ck("נספרה במונה", H["mc:stats"] && H["mc:stats"].live === "1", J(H["mc:stats"]));
mcCalls = [];
r = await login("a@test.com");
ck("בכניסה הבאה: נכנסת ואין פנייה", r.allowed === true && mcCalls.length === 0);

// ============================================================
console.log("\nמניצ'ט עדיין אומר ביטול\n");
reset();
serverRow(P.A, "a@test.com", sunday + " 12:00:00", { "ביטלה": "TRUE" });
MC.contacts[P.A] = [contact(P.A, "a@test.com", sunday + " 12:00:00", ["SMART", "360 ביטלה ❌❌❌"])];
r = await login("a@test.com");
ck("נחסמת, ביטול", r.allowed === false && r.reason === "cancelled", J(r));
ck("פנייה אחת", mcCalls.length === 1);
for (let i = 0; i < 3; i++) await login("a@test.com");
ck("**עוד שלוש כניסות ב-5 הדקות: אין פנייה נוספת**", mcCalls.length === 1, String(mcCalls.length));
ck("המפתח נשמר ל-5 דקות", S["mc:live:" + P.A] === "1");

// ============================================================
console.log("\nתקלות: ההחלטה נשארת כמו היום\n");
for (const mode of ["hang", "throw"]) {
  reset();
  serverRow(P.A, "a@test.com", sunday + " 12:00:00", { "ביטלה": "TRUE" });
  MC.mode = mode;
  const t0 = Date.now();
  r = await login("a@test.com");
  ck(`${mode}: נחסמת כמו היום`, r.allowed === false && r.reason === "cancelled", J(r));
  ck(`${mode}: השורה לא נגעה`, JSON.parse(H["mc:rows"][P.A]).cells["ביטלה"] === "TRUE");
  if (mode === "hang") ck("hang: לא ממתינה יותר מהתקרה", Date.now() - t0 < 2000, String(Date.now() - t0));
}
reset();
serverRow(P.A, "a@test.com", sunday + " 12:00:00", { "ביטלה": "TRUE" });
MC.contacts[P.A] = [contact(P.A, "a@test.com", sunday, ["SMART"]), contact(P.A, "other@test.com", sunday, ["SMART"])];
r = await login("a@test.com");
ck("שני אנשי קשר עם אותו טלפון: לא מנחשים, נחסמת", r.allowed === false && r.reason === "cancelled", J(r));
ck("והשורה לא נגעה", JSON.parse(H["mc:rows"][P.A]).cells["ביטלה"] === "TRUE");
reset();
serverRow(P.A, "a@test.com", sunday + " 12:00:00", { "ביטלה": "TRUE" });
MC.contacts[P.A] = [];
r = await login("a@test.com");
ck("לא נמצאה במניצ'ט: נחסמת", r.allowed === false && r.reason === "cancelled", J(r));

// ============================================================
console.log("\nמה שאינו נפתח\n");
reset();
serverRow(P.B, "b@test.com", sunday + " 12:00:00", { "ביטלה": "TRUE" });
MC.contacts[P.B] = [contact(P.B, "b@test.com", sunday + " 12:00:00", ["SMART"])];
r = await login("b@test.com");
ck("**הגיליון עדיין אומר ביטול: נשארת חסומה** גם כשמניצ'ט כבר לא", r.allowed === false && r.reason === "cancelled", J(r));
reset();
serverRow(P.A, "a@test.com", sunday + " 12:00:00", { "ביטלה": "TRUE" });
hash("admin:overrides")["a@test.com"] = JSON.stringify({ blocked: "1" });
MC.contacts[P.A] = [contact(P.A, "a@test.com", sunday + " 12:00:00", ["SMART"])];
r = await login("a@test.com");
ck("**ביטול בתהליך של המשרד: נשארת חסומה**", r.allowed === false && r.reason === "cancelled", J(r));
reset();
serverRow(P.A, "a@test.com", sunday + " 12:00:00");
hash("admin:overrides")["a@test.com"] = JSON.stringify({ freeze: { back: "2099-01-04", week: 1 } });
r = await login("a@test.com");
ck("הקפאה: נחסמת", r.allowed === false && r.reason === "frozen", J(r));
ck("**ואין פנייה למניצ'ט**, כי הקפאה היא של המשרד", mcCalls.length === 0, mcCalls.join(" | "));
reset();
delete process.env.MC_SYNC_SECRET;
serverRow(P.A, "a@test.com", sunday + " 12:00:00", { "ביטלה": "TRUE" });
MC.contacts[P.A] = [contact(P.A, "a@test.com", sunday + " 12:00:00", ["SMART"])];
r = await login("a@test.com");
ck("בלי העדכון הישיר: אין פנייה למניצ'ט", mcCalls.length === 0);
process.env.MC_SYNC_SECRET = "s3cret-mc";
reset();
r = await login("nobody@test.com");
ck("לא רשומה ואין לה שורה בשרת: אין פנייה", r.reason === "not_registered" && mcCalls.length === 0, J(r));

// ============================================================
console.log("\nשורה בשרת בלי תאריך, ומניצ'ט כבר קבע תאריך\n");
reset();
serverRow(P.D, "d@test.com", "");
MC.contacts[P.D] = [contact(P.D, "d@test.com", sunday + " 12:00:00", ["SMART"])];
r = await login("d@test.com");
ck("נכנסת", r.allowed === true, J(r));
ck("פנייה אחת", mcCalls.length === 1);
reset();
serverRow(P.D, "d@test.com", "");
MC.contacts[P.D] = [contact(P.D, "d@test.com", "", ["SMART"])];
r = await login("d@test.com");
ck("גם במניצ'ט אין תאריך: לא רשומה", r.allowed === false && r.reason === "not_registered", J(r));

// ============================================================
console.log("\n\"שילמו ולא נרשמו\": קונה חוזרת\n");
const PAID = Date.parse("2026-11-27T10:00:00Z");
ck("סמארט עם תאריך ישן: אינה רשומה לקנייה הזאת", pay.coversPurchase({ [START]: "2025-08-03T12:00", SMART: "TRUE" }, PAID) === false);
ck("360 ישן: אינה רשומה", pay.coversPurchase({ [START]: "2025-08-03T12:00" }, PAID) === false);
ck("תאריך חדש: רשומה", pay.coversPurchase({ [START]: "2026-12-06T12:00", SMART: "TRUE" }, PAID) === true);
ck("360 שהגישה בו עוד פתוחה: רשומה", pay.coversPurchase({ [START]: "2026-09-06T12:00" }, PAID) === true);
ck("חודשי גישה נוספים נספרים", pay.coversPurchase({ [START]: "2026-01-04T12:00", "חודשי גישה נוספים": "12" }, PAID) === true);
ck("קונת Glow בלי תאריך: רשומה כמו קודם", pay.coversPurchase({ "GLOW-FULL": "TRUE" }, PAID) === true);
ck("שורה ריקה: אינה רשומה", pay.coversPurchase({}, PAID) === false);

reset();
const rp = async (cmd) => run(cmd);
hash("pay:recent")["t@test.com"] = JSON.stringify({ paidAt: new Date(PAID).toISOString(), product: "SMART" });
hash("pay:recent")["n@test.com"] = JSON.stringify({ paidAt: new Date(PAID).toISOString(), product: "SMART" });
hash("mc:byemail")["t@test.com"] = JSON.stringify({ [P.E]: { ID: P.E, [START]: "2025-08-03T12:00", SMART: "TRUE", F_NAME: "טל" } });
hash("mc:byemail")["n@test.com"] = JSON.stringify({ [P.D]: { ID: P.D, [START]: "2026-12-06T12:00", SMART: "TRUE" } });
const list = await pay.paidUnregistered(rp, PAID + 30 * 60000, { clean: true });
ck("**הקונה החוזרת עם התאריך הישן ברשימה**", list.some((w) => w.email === "t@test.com"), J(list));
ck("השם והטלפון שלה מהשורה בשרת", (list.find((w) => w.email === "t@test.com") || {}).phone === P.E);
ck("מי שקיבלה תאריך חדש אינה ברשימה", !list.some((w) => w.email === "n@test.com"));
ck("ונוקתה מהרשימה", !H["pay:recent"]["n@test.com"] && !!H["pay:recent"]["t@test.com"]);

// v8.84: המייל אומר שהתאריך ישן, בנוסח שרון אישר.
const tw = list.find((w) => w.email === "t@test.com") || {};
ck("תאריך ההתחלה הישן עובר למייל", tw.oldStart === "2025-08-03", J(tw));
const m1 = pay.alertMail(tw, "");
ck("**המייל לקונה חוזרת: \"ותאריך ההתחלה שלה במניצ'ט ישן (03.08.2025)\"**", m1.text === "שילמה על SMART ב-27.11 בשעה 12:00, ותאריך ההתחלה שלה במניצ'ט ישן (03.08.2025), ולכן היא לא יכולה להיכנס לאפליקציה.", m1.text);
const m2 = pay.alertMail({ email: "x@test.com", paidAt: new Date(PAID).toISOString(), product: "SMART" }, "");
ck("בלי תאריך בכלל: הנוסח של היום", m2.text === "שילמה על SMART ב-27.11 בשעה 12:00, ועד עכשיו אין לה תאריך התחלה במניצ'ט, ולכן היא לא יכולה להיכנס לאפליקציה.", m2.text);

console.log(`\n${pass} עברו, ${fail} נכשלו\n`);
process.exit(fail ? 1 : 0);
