// שם חדש לשדה תאריך ההתחלה במניצ'ט. v8.80
//
//   node qa/start-rename-check.mjs
//
// **רון שינה ב-30.11.2026 את שם השדה** מ-"360 - FINAL  PERSONAL START" ל-
// "FINAL  PERSONAL START (SMART/360)", והשרת חיפש רק את הישן. tarantulster@gmail.com קנתה
// SMART וקיבלה "לא רשומה" עד שהגיליון התעדכן. רון: "ב, תבנה בדב".
//
// **מה שנבדק:** שם ישן, שם חדש, ושניהם יחד (החדש גובר), בכל מקום שקורא את התאריך, ובשער
// האמיתי. **בלי רשת.**
process.env.ACCESS_SHEET_CSV_URL = "https://sheet.test/csv";
process.env.UPSTASH_REDIS_REST_URL = "redis://r";
process.env.UPSTASH_REDIS_REST_TOKEN = "t";
process.env.MC_SYNC_SECRET = "s3cret-mc";

const OLD = "360 - FINAL  PERSONAL START";
const NEW = "FINAL  PERSONAL START (SMART/360)";
const sundayAgo = (w) => { const d = new Date(); d.setUTCDate(d.getUTCDate() - 7 * w); while (d.getUTCDay() !== 0) d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); };
const NOW_START = sundayAgo(1), OLD_START = "2024-01-07";
let SHEET = `ID,F_NAME,CF_EMAIL,${OLD},ביטלה,SMART
972500000001,אחרת,other@test.com,${NOW_START} 12:00:00,,TRUE
`;
let H = {}, S = {}, L = {};
const hash = (k) => (H[k] = H[k] || {});
function run(cmd) {
  const [c, ...a] = cmd.map(String);
  switch (c) {
    case "GET": return S[a[0]] ?? null;
    case "SET": if (a.includes("NX") && S[a[0]] !== undefined) return null; S[a[0]] = a[1]; return "OK";
    case "HGET": return (H[a[0]] || {})[a[1]] ?? null;
    case "HMGET": return a.slice(1).map((f) => (H[a[0]] || {})[f] ?? null);
    case "HSET": { const h = hash(a[0]); for (let i = 1; i + 1 < a.length; i += 2) h[a[i]] = a[i + 1]; return 1; }
    case "HSETNX": { const h = hash(a[0]); if (h[a[1]] !== undefined) return 0; h[a[1]] = a[2]; return 1; }
    case "HDEL": if (H[a[0]]) for (const f of a.slice(1)) delete H[a[0]][f]; return 1;
    case "HGETALL": return Object.entries(H[a[0]] || {}).flat();
    case "HSCAN": return ["0", Object.entries(H[a[0]] || {}).flat()];
    case "HINCRBY": { const h = hash(a[0]); h[a[1]] = String((Number(h[a[1]]) || 0) + Number(a[2])); return Number(h[a[1]]); }
    case "INCR": S[a[0]] = String((Number(S[a[0]]) || 0) + 1); return Number(S[a[0]]);
    case "DEL": delete H[a[0]]; delete S[a[0]]; delete L[a[0]]; return 1;
    case "RENAME": H[a[1]] = H[a[0]]; delete H[a[0]]; return "OK";
    case "LPUSH": (L[a[0]] = L[a[0]] || []).unshift(a[1]); return 1;
    case "LTRIM": return "OK";
    case "ZCARD": return 1;
    case "ZSCORE": return Date.now();
    case "SISMEMBER": return 0;
    default: return 1;
  }
}
globalThis.fetch = async (url, opt) => {
  const u = String(url);
  if (u.indexOf("redis://") === 0) {
    if (u.endsWith("/pipeline")) { const cmds = JSON.parse(opt.body); return { ok: true, json: async () => cmds.map((c) => ({ result: run(c) })) }; }
    const cmd = opt && opt.body ? JSON.parse(opt.body) : u.slice("redis://r/".length).split("/").map(decodeURIComponent);
    return { ok: true, json: async () => ({ result: run(cmd) }) };
  }
  if (u.indexOf("https://api.manychat.com/") === 0) return { ok: true, status: 200, json: async () => ({ status: "success", data: [] }) };
  return { ok: true, status: 200, text: async () => SHEET };
};

const sheet = await import("../api/_sheet.js");
const mc = await import("../api/_mcsync.js");
const pay = await import("../api/_paywatch.js");
const { default: gate } = await import("../api/access.js");
const { slimCells } = sheet;
const canonStart = sheet.canonStart || ((x) => x);

let pass = 0, fail = 0;
const ck = (n, c, x) => { if (c) { pass++; console.log("  ✓ " + n); } else { fail++; console.log("  ✗ " + n + (x ? "  → " + JSON.stringify(x) : "")); } };
const reset = () => { H = {}; S = {}; L = {}; };

console.log("\ncanonStart\n");
ck("שם ישן בלבד: אותו אובייקט בדיוק", (() => { const c = { [OLD]: "x" }; return canonStart(c) === c; })());
let c = canonStart({ [NEW]: NOW_START, ID: "1" });
ck("שם חדש בלבד: עובר לשם הישן", c[OLD] === NOW_START && !(NEW in c), c);
c = canonStart({ [OLD]: OLD_START, [NEW]: NOW_START });
ck("**שניהם: החדש גובר**", c[OLD] === NOW_START && !(NEW in c), c);
c = canonStart({ [OLD]: OLD_START, [NEW]: "" });
ck("חדש ריק אינו מוחק תאריך קיים", c[OLD] === OLD_START && !(NEW in c), c);
c = canonStart({ "360 - FINAL PERSONAL START": OLD_START, "final  personal start (smart/360)": NOW_START });
ck("בלי תלות ברווחים ובאותיות", c[OLD] === NOW_START && Object.keys(c).length === 1, c);

console.log("\nכל מי שקורא את התאריך\n");
ck("isMember: שם חדש בלבד נחשבת חברה", mc.isMember({ [NEW]: NOW_START + " 12:00:00" }));
ck("trackOf: מחזור מהשם החדש", (mc.trackOf({ [NEW]: NOW_START + " 12:00:00", SMART: "TRUE" }) || {}).start === NOW_START);
ck("trackOf: שניהם, החדש גובר", (mc.trackOf({ [OLD]: OLD_START, [NEW]: NOW_START, SMART: "TRUE" }) || {}).start === NOW_START);
ck("העותק הרזה של מסך הניהול", (slimCells({ ID: "1", [NEW]: NOW_START }) || {})["360 - FINAL PERSONAL START"] === NOW_START, slimCells({ ID: "1", [NEW]: NOW_START }));
ck("היומן: שינוי תאריך מהשם החדש נרשם", JSON.stringify(mc.mcHistDiff({ cells: { [OLD]: OLD_START } }, { [NEW]: NOW_START }, null).map((x) => x.field)) === JSON.stringify(["mc:start"]));
ck("שילמו ולא נרשמו: תאריך חדש מכסה קנייה של היום", pay.coversPurchase({ [OLD]: OLD_START, [NEW]: NOW_START, SMART: "TRUE" }, Date.now()));

console.log("\nבקשה ממניצ'ט עם השם החדש\n");
reset();
const P = "31616060560";
const body = { id: "77", whatsapp_phone: "+" + P, custom_fields: [{ name: "WA_PHONE", value: P }, { name: "CF_EMAIL", value: "nl@test.com" }, { name: NEW, value: NOW_START + " 12:00:00" }], tags: [{ id: 1, name: "SMART" }] };
let r = await mc.ingest(body, "redis://r", "t");
ck("נשמרת ולא נדחית כליד", r.status === 200 && !r.json.skipped, r.json);
let row = JSON.parse((H["mc:rows"] || {})[P] || "null");
ck("התאריך נשמר תחת השם הישן", row && row.cells[OLD] === NOW_START + " 12:00:00" && !(NEW in row.cells), row && row.cells);
ck("ובמפה לפי מייל", JSON.parse((H["mc:byemail"] || {})["nl@test.com"] || "{}")[P][OLD] === NOW_START + " 12:00:00");

reset();
hash("mc:rows")[P] = JSON.stringify({ cells: { ID: P, CF_EMAIL: "nl@test.com", [OLD]: OLD_START, [NEW]: "2025-06-01" }, t: 1, src: "mc" });
r = await mc.ingest(body, "redis://r", "t");
row = JSON.parse(H["mc:rows"][P]);
ck("**שורה ישנה עם שני השמות: מה שהגיע עכשיו גובר**", row.cells[OLD] === NOW_START + " 12:00:00" && !(NEW in row.cells), row.cells);

console.log("\nהשער האמיתי: המקרה של tarantulster\n");
const login = async (email) => { const o = {}; await gate({ query: { email, device: "d1" }, headers: {} }, { status: () => ({ json: (j) => { o.b = j; } }), setHeader: () => {} }); return o.b; };
const serverOnly = (cells) => {
  const ce = Object.assign({ ID: P, CF_EMAIL: "nl@test.com", SMART: "TRUE" }, cells);
  hash("mc:rows")[P] = JSON.stringify({ cells: ce, t: 1, src: "mc" });
  hash("mc:byemail")["nl@test.com"] = JSON.stringify({ [P]: ce });
};
reset();
serverOnly({ [NEW]: NOW_START + " 12:00:00" });
r = await login("nl@test.com");
ck("**רק בשרת, תאריך בשם החדש: נכנסת**", r && r.allowed === true, r);
reset();
serverOnly({ [OLD]: OLD_START + " 12:00:00", [NEW]: NOW_START + " 12:00:00" });
r = await login("nl@test.com");
ck("שניהם, הישן נגמר והחדש בתוקף: נכנסת", r && r.allowed === true, r);
reset();
serverOnly({ [OLD]: NOW_START + " 12:00:00" });
r = await login("nl@test.com");
ck("שם ישן בלבד: נכנסת כמו קודם", r && r.allowed === true, r);
reset();
r = await login("other@test.com");
ck("אישה מהגיליון: נכנסת כמו קודם", r && r.allowed === true, r);

console.log("\nהייבוא מסדר שורות שכבר שמורות\n");
reset();
hash("mc:rows")[P] = JSON.stringify({ cells: { ID: P, CF_EMAIL: "nl@test.com", [NEW]: NOW_START, SMART: "TRUE" }, t: 1, src: "mc" });
await mc.importSheet(SHEET, sheet.parseCsvLine, "redis://r", "t");
row = JSON.parse(H["mc:rows"][P]);
ck("אחרי ייבוא: השם הישן בלבד", row.cells[OLD] === NOW_START && !(NEW in row.cells), row.cells);

console.log(`\n${pass} עברו, ${fail} נכשלו\n`);
process.exit(fail ? 1 : 0);
