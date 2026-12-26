// Vercel serverless function: gates access to the app.
//  1) Verifies the email is on the program's registered list (a Google Sheet).
//  2) Reads that participant's program START DATE from the same sheet row.
//  3) Enforces a usage window: 10 weeks (70 days) + 3 months from the start date.
//  4) Optionally enforces a max of 2 concurrent devices per email.
//
// SETUP (no code needed):
//  A. Registered list - publish the Google Sheet to the web as CSV
//     (File -> Share -> Publish to web -> the sheet -> CSV), then in Vercel:
//     Settings -> Environment Variables -> ACCESS_SHEET_CSV_URL = <CSV link> -> Redeploy.
//     (While unset, the gate stays open = demo mode.)
//     Each row must contain the participant's email and her start date.
//     Date format: DD/MM/YYYY (e.g. 15/06/2026) or YYYY-MM-DD. Column order does
//     not matter; a header row is fine. The start date is snapped to its Sunday.
//  B. 2-device limit (optional) - create a free Upstash Redis database, then set:
//     UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN in Vercel env -> Redeploy.

import { decideAccess, SOLO_10_WEEKS, end360 } from "./_product.js";
import { cleanEmail } from "./_email.js";
import { readBonus, ensureCode, PROMO360_START, PROMO360_MONTHS } from "./_ref.js";
import { fetchSheetText, findCols, SMART_COLS, accessEnd, canonStart } from "./_sheet.js";
import { MC_BYEMAIL, MC_DIFFS, mcShadowKey, diffFields, liveRefresh } from "./_mcsync.js";
import { SUB_HASH, parseRec as parseSubRec, recPlan, addMonthIso as subAddMonth } from "./_sub.js";
// ===== תקרת המתנה ל-Upstash, 3 שניות לפנייה. v7.45 =====
//
// **כל פנייה כאן כבר עטופה ב-try/catch שנכשל לצד הפתוח**, ולכן תקלה אינה נועלת אישה.
// **מה שלא היה מכוסה הוא פנייה שנתקעת ואינה עונה**, כי היא לעולם אינה נכשלת, והאישה
// ממתינה מול המסך בלי סוף. מהביקורת של הופ, ובאישור רון: "מאשר 3 שניות, מקובל עליי".
//
// **נמדד 23.09.2026:** פנייה ישירה 0.23 שניות בחציון ו-0.70 באיטית מתוך 20, **ודרך השרת
// 0.84 באיטית.** כלומר 3 שניות הן פי שלושה ומעלה מהאיטית שנמדדה.
//
// **ואחרי פנייה אחת שנתקעה, השער מוותר על Upstash לשארית הכניסה**, אחרת כל אחת מכעשרים
// הפניות הייתה ממתינה 3 שניות משלה. **המצב נשמר לכל כניסה בנפרד ולא לכל הקובץ**, כי
// וורסל יכולה להריץ כמה כניסות באותו תהליך, ותקיעה אצל אחת אינה אומרת דבר על השנייה.
//
// **המחיר, שרון קיבל במפורש:** בדקות של תקיעה אישה מוקפאת או חסומה עלולה להיכנס, ומי
// שנוספה ביד ואינה בגיליון לא. **כל מי שבגיליון נכנסת כרגיל.**
export const REDIS_WAIT_MS = 3000;
function redisForLogin() {
  let stalled = false;
  const redis = async (base, token, ...args) => {
    if (stalled) throw new Error("redis stalled earlier in this login");
    const path = args.map((a) => encodeURIComponent(String(a))).join("/");
    // טיימר רגיל ולא `AbortSignal.timeout`, כי זה האחרון אינו מחזיק את התהליך חי.
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), REDIS_WAIT_MS);
    try {
      const r = await fetch(`${base}/${path}`, { headers: { Authorization: `Bearer ${token}` }, signal: ctl.signal });
      const d = await r.json();
      return d.result;
    } catch (e) {
      if (ctl.signal.aborted) stalled = true;
      throw e;
    } finally {
      clearTimeout(timer);
    }
  };
  // כמה פקודות בבקשה אחת (pipeline של Upstash), באותה תקרת המתנה. v7.67: הרישום של
  // ההשוואה מול מניצ'ט יוצא בפנייה אחת במקום שלוש.
  redis.pipe = async (base, token, cmds) => {
    if (stalled) throw new Error("redis stalled earlier in this login");
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), REDIS_WAIT_MS);
    try {
      const r = await fetch(`${base}/pipeline`, {
        method: "POST", headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify(cmds.map((c) => c.map(String))), signal: ctl.signal,
      });
      return await r.json();
    } catch (e) {
      if (ctl.signal.aborted) stalled = true;
      throw e;
    } finally {
      clearTimeout(timer);
    }
  };
  redis.stalled = () => stalled;
  return redis;
}

function parseDateToSunday(s) {
  if (!s) return null;
  const t = String(s).trim().replace(/^["']|["']$/g, "");
  let y, m, d;
  const iso = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  const dmy = t.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
  if (iso) { y = +iso[1]; m = +iso[2]; d = +iso[3]; }
  else if (dmy) { d = +dmy[1]; m = +dmy[2]; y = +dmy[3]; }
  else return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (isNaN(dt.getTime())) return null;
  dt.setUTCDate(dt.getUTCDate() - dt.getUTCDay()); // snap to Sunday (0 = Sun)
  return dt;
}

function ymd(dt) { return dt.toISOString().slice(0, 10); }

// Israel-local date, so "was she in the app yesterday" flips at local midnight.
function israelDay(offsetDays) {
  const d = new Date(Date.now() - (offsetDays || 0) * 86400000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

// Parse one CSV line into cells, respecting double-quoted fields (which may contain commas).
function parseCsvLine(line) {
  const out = []; let cur = ""; let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; }
      else cur += ch;
    } else {
      if (ch === '"') q = true;
      else if (ch === ",") { out.push(cur); cur = ""; }
      else cur += ch;
    }
  }
  out.push(cur);
  return out.map((c) => c.trim());
}

// Normalize a header cell for matching: lowercase, collapse whitespace, strip quotes.
function normHeader(s) { return String(s || "").replace(/^["']|["']$/g, "").replace(/\s+/g, " ").trim().toLowerCase(); }

// Find a column index whose header matches any of the given names (whitespace/quote tolerant).
function findCol(headerCells, names) {
  const norm = headerCells.map(normHeader);
  for (const name of names) {
    const target = normHeader(name);
    const idx = norm.indexOf(target);
    if (idx !== -1) return idx;
  }
  return -1;
}

function isTrue(v) { return /^\s*true\s*$/i.test(String(v || "")); }

// **שני חישובי החלון עברו ל-`api/_product.js`**, יחד עם ההכרעה עצמה, כדי שהשער
// ומסך הניהול יקראו בדיוק את אותו כלל. עותק שני כאן היה בדיוק הדרך שבה ב-v6.77
// השניים התחילו לחלוק בשקט.

// **מה שורות אומרות יחד**, באותו כלל שהשער מכריע לפיו: הביטול והקנייה מכל השורות, וכל השאר
// מהשורה עם תאריך ההתחלה המאוחר. משמש את ההשוואה מול מניצ'ט בלבד. v7.65.
function summarize(hits) {
  if (!hits.length) return null;
  let win = hits[0];
  for (let k = 1; k < hits.length; k++) {
    const h = hits[k];
    if (!h.sun) continue;
    if (!win.sun || h.sun.getTime() > win.sun.getTime()) win = h;
  }
  return {
    start: win.sun ? ymd(win.sun) : null, cancelled: hits.some((h) => h.cancelled),
    months: win.months, solo: win.solo, glow: win.glow, glowFull: win.glowFull,
    glowPaid: hits.some((h) => h.glowPaid), glowSolo: hits.some((h) => h.glowSolo), glowM: win.glowM,
  };
}

// ההשוואה עצמה. **v7.67: הקריאה יוצאת במקביל למשיכת הגיליון** (`rawP`), ולכן כמעט אינה
// מוסיפה זמן, **והרישום יוצא בפנייה אחת.** כולן דרך אותה תקרת המתנה של השער, ולכן Upstash
// תקוע אינו מעכב אותה יותר מ-3 שניות, ומשם השער מוותר עליו.
async function mcShadow(redis, RU, RT, email, header, sheetHits, hitFromCells, rawP) {
  const raw = await rawP;
  if (raw === undefined) return; // הקריאה נכשלה: אין מה להשוות, ואין מה לרשום
  let map = {};
  try { map = raw ? JSON.parse(raw) || {} : {}; } catch (e) { map = {}; }
  const hn = header.map((h) => normHeader(h));
  const mcHits = Object.values(map).map((row) => {
    const byNorm = {};
    // v8.80: שם חדש של שדה תאריך ההתחלה נקרא כמו הישן.
    for (const [k, v] of Object.entries(canonStart(row) || {})) byNorm[normHeader(k)] = v;
    // **SMART ו-SOLO10WEEK הם אותה עמודה בזמן המעבר. v7.82.** תגית ששמה SMART חייבת להיספר
    // גם כשכותרת הגיליון עדיין SOLO10WEEK, ולהפך, אחרת כל אחת מהן תירשם כפער.
    const smart = SMART_COLS.map(normHeader).find((h) => /^\s*true\s*$/i.test(String(byNorm[h] || "")));
    if (smart) SMART_COLS.forEach((c) => { byNorm[normHeader(c)] = byNorm[smart]; });
    const cells = hn.map((h) => (byNorm[h] == null ? "" : String(byNorm[h])));
    return hitFromCells(cells, cells.join(","), true);
  });
  const a = summarize(sheetHits), b = summarize(mcHits);
  let cat;
  const out = mcHits;
  if (a && b) cat = Object.keys(diffFields(a, b)).length ? "diff" : "same";
  else if (a) cat = "onlySheet";
  else if (b) cat = "onlyMc";
  else return out;
  const cmds = [["HINCRBY", mcShadowKey(israelDay(0)), cat, 1]];
  if (cat === "diff" || cat === "onlyMc") {
    cmds.push(["LPUSH", MC_DIFFS, JSON.stringify({ t: Date.now(), email, cat, fields: a && b ? diffFields(a, b) : null })]);
    cmds.push(["LTRIM", MC_DIFFS, 0, 199]);
  }
  try { await redis.pipe(RU, RT, cmds); } catch (e) { /* רישום שנכשל אינו מבטל את מה שנקרא */ }
  return out;
}

// ============================================================================
// **שלב א של המעבר לשרת. v7.84.** אישור רון: "מאשר את שניהם, תתקן ותבנה בדב".
//
// מה שהשרת יודע עליה (`mc:byemail`, שמניצ'ט מזין ישירות) נכנס להכרעה, **אבל בשלב
// הזה הוא יכול רק להוסיף ולעולם לא לקחת:**
//
// | מה | הכלל |
// |---|---|
// | **אינה בגיליון ונמצאת בשרת** | **לא נכנסת, כמו היום.** נמדד ב-06.10.2026: 935 כתובות בשרת שאינן בגיליון, 928 מהן בלי תאריך התחלה (משתתפות וובינר ולידים), ובלי תאריך השער רואה "רשומה שממתינה למחזור". 777 היו נכנסות. ואחת שהמשרד הוסיף ביד הייתה ננעלת, כי מהשורה שלה בשרת נשלף תאריך אחר |
// | **ביטול** | של הגיליון, בדיוק כמו היום. ביטול בשרת בלבד אינו נועל, ושרת אינו מבטל ביטול |
// | **בונוס, קורס מלא, קנייה, הטבת סולו** | מספיק שאחד מהם אומר כן |
// | **חודשים נוספים וחודשי קורס** | הגבוה מבין השניים |
// | **מסלול סולו** | זה שנותן חלון ארוך יותר |
// | **תאריך התחלה** | **של הגיליון בלבד** |
//
// **למה המקלה:** שורה ישנה בשרת לא יכולה לנעול אישה או לקחת לה קורס. נמדד ב-06.10.2026:
// ארבע שורות ישנות היו לוקחות את הקורס המלא. **המחיר:** ביטול שנעשה במניצ'ט ועוד לא
// הגיע לגיליון חל רק כשהוא מגיע לגיליון, וזה בדיוק המצב היום. **תקלה בשרת, או שאין בו
// אותה, משאירה את הגיליון לבד**, כלומר את ההתנהגות של היום.
// ============================================================================
//
// ============================================================================
// **שלב ב: השרת קובע, והגיליון בדיקה כפולה. v7.88.** אישור רון: "כן", על התוכנית
// "השרת קובע · הגיליון כשלשרת אין תשובה · באי הסכמה על כניסה היא נכנסת".
//
// | מה | הכלל |
// |---|---|
// | **תאריך התחלה** | **של השרת**, וכשהוא ריק אצלו, של הגיליון |
// | **מסלול סולו** | **של השרת.** זה מה שסוגר את השורה הכפולה של קנייה שנייה (טל, 06.10) |
// | **ביטול** | **רק כששניהם אומרים ביטול.** אי הסכמה על כניסה: היא נכנסת |
// | **בונוס, קורס מלא, קנייה, הטבת סולו** | מספיק שאחד מהם אומר כן |
// | **חודשים נוספים וחודשי קורס** | הגבוה מבין השניים |
// | **חלון שנגמר לפי השרת ופתוח לפי הגיליון** | **התאריך והמסלול של הגיליון**, כלומר היא נכנסת |
//
// **מה שלא השתנה:** חסימה, הקפאה והארכה של המשרד גוברות על שניהם, כי הן נקראות אחרי.
// **ותקלה בשרת, או שאין בו אותה, משאירה את הגיליון לבד**, כלומר את ההתנהגות של היום.
// `disagree` מסמן שהשניים חלקו על הכניסה, ונרשם ב-`mc:diffs` כדי שרון יראה כל מקרה.
//
// **v7.91: מספיק שאחד חוסם.** רון: "מספיק שאחד יגיד... אני לא צריך שתי בדיקות כפולות",
// ואישר: "מאשר, תבנה בדב". **ביטול: השרת או הגיליון. חלון: זה שנגמר קודם.** **מ-v9.25 החלון
// אינו בתוקף: תאריך ההתחלה של השרת קובע, ראה בתוך הפונקציה.** שתי השורות
// בטבלה למעלה על ביטול ועל חלון שנגמר אינן בתוקף. מוצרים וחודשים לא השתנו, וסימוני המשרד
// עדיין גוברים על שניהם. **מי שנחסמת בטעות כותבת לרון**, וזה המחיר שהוא קיבל.
// ============================================================================
export function mergeServer(sheet, server, endOf, now) {
  if (!server || !sheet) return sheet;
  const m = { ...sheet };
  if (server.start) m.start = server.start;
  m.solo = server.solo || 0;
  m.cancelled = !!(sheet.cancelled || server.cancelled);
  for (const k of ["glow", "glowFull", "glowPaid", "glowSolo"]) m[k] = !!(sheet[k] || server[k]);
  for (const k of ["months", "glowM"]) { const a = sheet[k] || 0, b = server[k] || 0; m[k] = Math.max(a, b) || null; }
  let disagree = !!sheet.cancelled !== !!server.cancelled;
  const t = now == null ? Date.now() : now;
  if (m.start && sheet.start) {
    const eServer = endOf(m.start, m.months, m.solo), eSheet = endOf(sheet.start, m.months, sheet.solo);
    // v9.25: תאריך ההתחלה של השרת קובע, ולא זה שנגמר קודם. רון, 13.12.2026: "מה שצריך לקבוע
    // זה השרת... הגיליון לא אמור להיות בכלל חלק מקבלת ההחלטות". רעות (05.12): מניצ'ט העביר
    // אותה מ-06.12 ל-13.12, השרת קיבל 13.12, בגיליון נשאר 06.12, והכלל של v7.91 בחר בו כי
    // הוא נגמר קודם. **הביטול לא השתנה:** מספיק שאחד אומר ביטול (v7.91). הגיליון נשאר רק
    // כשלשרת אין תאריך, וההשוואה (`disagree`) ממשיכה להירשם.
    if ((eServer < t) !== (eSheet < t)) disagree = true;
  }
  if (disagree) m.disagree = true;
  return m;
}

// Max concurrent devices per email: a phone and a computer. 0 (or less) = no limit.
// The cap EVICTS rather than blocks - see the device section below for why.
const MAX_DEVICES = 2;

// פעם אחת לכל כניסה (`req.__mcLive`), רק כשהעדכון הישיר מוגדר ו-Upstash עונה, ורק לשורה
// אחת בשרת. **תקלה מחזירה false**, וההחלטה נשארת כמו שהייתה. v8.79.
async function liveRetry(req, redis, RU, RT, phones) {
  if (req.__mcLive || !process.env.MC_SYNC_SECRET || !RU || !RT || redis.stalled()) return false;
  if (!phones || phones.length !== 1) return false;
  req.__mcLive = true;
  try { return await liveRefresh(phones[0], RU, RT); } catch (e) { return false; }
}

export default async function handler(req, res) {
  const redis = redisForLogin();
  const email = cleanEmail(req.query && req.query.email);
  const device = String((req.query && req.query.device) || "").trim();
  // Set when she actually typed her email, as opposed to the silent check every time the
  // app loads. An explicit sign-in always wins and pushes someone else out; a silent check
  // from a device that has already been pushed out is what sends her back to the form.
  const isLogin = !!(req.query && (req.query.login === "1" || req.query.login === "true"));
  const sheetUrl = process.env.ACCESS_SHEET_CSV_URL;
  // מפתחות Redis, בראש הקובץ כדי שגם משיכת הגיליון תוכל להשתמש במטמון המשותף.
  // **הם אופציונליים בכל מסלול**, ובלעדיהם הכל עובד בדיוק כמו קודם.
  const RU = process.env.UPSTASH_REDIS_REST_URL, RT = process.env.UPSTASH_REDIS_REST_TOKEN;

  // Logout: free this device's slot. No sheet lookup needed.
  if (req.query && req.query.logout) {
    if (RU && RT && email && device) { try { await redis(RU, RT, "ZREM", `devices:${email}`, device); } catch (e) {} }
    return res.status(200).json({ ok: true });
  }

  // 1) registration + start-date lookup
  if (!sheetUrl) return res.status(200).json({ allowed: true, reason: "not_configured", configured: false });
  if (!email) return res.status(200).json({ allowed: false, reason: "not_registered", configured: true });

  // Her address may have just been changed from the office screen. ManyChat took it, but the
  // sheet is exported from there on its own schedule, so for a while the file still carries
  // the old one. Without this she would be told she is not registered while holding the
  // address the office just gave her, which is exactly the state we were fixing.
  //
  // `lookFor` is the address to look for in the FILE. It is only different from the address
  // she typed while the export has not caught up, and the moment it does, the map is no
  // longer consulted and is cleared by the office screen.
  let lookFor = email;
  try {
    const RUm = process.env.UPSTASH_REDIS_REST_URL, RTm = process.env.UPSTASH_REDIS_REST_TOKEN;
    if (RUm && RTm) {
      // The old address stops working the moment the new one is issued, so the two can never
      // both be live and split her data in half.
      const gone = await redis(RUm, RTm, "HGET", "admin:emailold", email);
      if (gone) return res.status(200).json({ allowed: false, reason: "not_registered", configured: true });
      const was = await redis(RUm, RTm, "HGET", "admin:emailmap", email);
      if (was) lookFor = cleanEmail(was);
    }
  } catch (e) { /* the map is a bridge, never a gate: a Redis hiccup falls back to the file */ }

  let startStr = null, found = false, cancelled = false, extraMonths = null, phone = "", glow = false, glowFull = false;
  let solo = 0, glowMonths = null, glowPaid = false, glowSolo = false;
  let serverOnly = null; // מה שהשרת יודע עליה כשהגיליון אינו מחזיק אותה. v7.88.
  let ovrFrom = ""; // הכתובת שבגיליון, כשהשורה נמצאה לפי הטלפון. v8.03.
  let serverPhones = []; // הטלפונים של השורות שלה בשרת, לשאלה החיה במניצ'ט. v8.79.
  let subRawP = null; // v9.08: קריאת המנוי, במקביל לגיליון ולא אחריו.
  try {
    // המשיכה עצמה, וביטול המטמון שבתוכה, עברו ל-`_sheet.js` כדי שעותק אחד ישרת את כל
    // הנשים לדקה. **הקריאה נכשלת לצד הפתוח:** בלי Redis או בתקלה שלו היא מושכת מגוגל
    // בדיוק כמו קודם. **ותשובה שאינה תקינה מגוגל זורקת ונוחתת על `fetch_failed`**, שהוא
    // "תקלה טכנית זמנית" ואינו נספר כניסיון כושל, במקום להיקרא כאישה שאינה רשומה.
    // **ואם Upstash כבר נתקע בכניסה הזאת, הולכים ישר לגוגל** בלי לנסות את המטמון,
    // אחרת היא ממתינה עוד 2.5 שניות לקריאה ועוד 4 לכתיבה. v7.45.
    // הקריאה של ההשוואה מול מניצ'ט יוצאת כאן, במקביל לגיליון. v7.67. תקלה בה נבלעת.
    const mcOn = !!(process.env.MC_SYNC_SECRET && RU && RT && !redis.stalled());
    const mcRawP = mcOn ? redis(RU, RT, "HGET", MC_BYEMAIL, lookFor).catch(() => undefined) : null;
    // v9.08: גם המנוי יוצא כאן, במקביל לגיליון. עד כאן הוא חיכה לכל השאר, וזו הייתה עוד
    // המתנה של כ-0.2 שניות בכל פתיחה. תקלה בו נבלעת ומטופלת למטה כמו קודם.
    subRawP = (RU && RT && !redis.stalled()) ? redis(RU, RT, "HGET", SUB_HASH, email).catch(() => undefined) : null;
    const text = await fetchSheetText(sheetUrl, redis.stalled() ? null : RU, RT);
    const lines = text.split(/\r?\n/);

    // Locate the "ביטלה" (cancellation) and start-date columns by header name.
    // If headers are found, we read those exact columns; otherwise we fall back
    // to the old permissive scan so the gate keeps working on an unexpected sheet.
    let cancelCol = -1, startCol = -1, monthsCol = -1, phoneCol = -1, glowCol = -1, glowFullCol = -1, emailCol = -1, headerFound = false;
    let solo6Col = -1, solo12Col = -1, solo10wCols = [], glowFullMCol = -1, glowPaidCol = -1, glowSoloCol = -1;
    if (lines.length) {
      const header = parseCsvLine(lines[0]);
      cancelCol = findCol(header, ["ביטלה"]);
      // Her phone, so a note she leaves in the app can be answered. It lives in the
      // registration sheet's first column under the header "ID", already in the
      // international 972... form that wa.me links take.
      phoneCol = findCol(header, ["ID", "טלפון", "phone"]);
      startCol = findCol(header, ["360 - FINAL PERSONAL START", "FINAL PERSONAL START", "PERSONAL START"]);
      monthsCol = findCol(header, ["חודשי גישה נוספים"]);
      // Optional. Marks the women who also received the מיי פריים Glow bonus lessons.
      glowCol = findCol(header, ["בונוס איפור"]);
      // קורס האיפור המלא, שניתן במתנה בוובינר. עמודה אופציונלית: כל עוד היא
      // אינה קיימת בגיליון, שום דבר לא משתנה לאף אישה.
      glowFullCol = findCol(header, ["glow-full"]);
      // מספר חודשי הגישה לקורס. עמודה אופציונלית, וריק פירושו ברירת המחדל.
      // ההתאמה היא על שם העמודה המלא, ולכן GLOW-FULL ו-GLOW-FULL-M לעולם לא יתבלבלו.
      glowFullMCol = findCol(header, ["GLOW-FULL-M"]);
      // הסימן שמבדיל בין קורס שנקנה בכסף לבין הקורס שניתן במתנה בוובינר, ובלעדיו
      // שתי הנשים נראות זהות לגמרי. **קנייה שורדת את סיום 360 והמתנה נגמרת איתו.**
      // עמודה אופציונלית: כל עוד היא אינה קיימת, שום דבר לא משתנה לאף אישה.
      // ההתאמה היא על השם המלא, ולכן היא אינה יכולה להתבלבל עם GLOW-FULL.
      glowPaidCol = findCol(header, ["GLOW-PAID"]);
      // **הטבת Glow לקונות סולו. v7.54.** הקורס פתוח לה בדיוק כמו התוכנית שלה.
      // עמודה אופציונלית: כל עוד היא אינה קיימת, שום דבר לא משתנה לאף אישה.
      glowSoloCol = findCol(header, ["GLOW-SOLO"]);
      // שתי עמודות אופציונליות של תוכנית סולו, נקראות כאן בדיוק כמו במסך הניהול
      // כדי ששניהם לא יוכלו לחלוק על אורך החלון שלה.
      solo6Col = findCol(header, ["SOLO6"]);
      solo12Col = findCol(header, ["SOLO12"]);
      // 10 שבועות ולא חודשים, ולכן הערך שלה הוא 10 והחלון נסגר ביום 70. v7.47.
      // **SMART או SOLO10WEEK, אחת מהן מספיקה. v7.82.** ראה SMART_COLS ב-_sheet.js.
      solo10wCols = findCols(header, SMART_COLS);
      // Read the same column the office screen reads, so the two can never disagree about
      // who a row belongs to.
      emailCol = findCol(header, ["CF_EMAIL", "מייל", "email", "אימייל"]);
      headerFound = cancelCol !== -1 || startCol !== -1;
    }

    // כל השורות שנושאות את הכתובת שלה, ולא הראשונה או האחרונה שנתקלנו בה. אישה
    // אחת יכולה לשבת על כמה שורות בגיליון, ולכן ההכרעה נעשית אחרי המעבר על כולן.
    //
    // עד 4 בספטמבר 2026 כל שורה תואמת דרסה את הקודמת, כלומר **האחרונה בקובץ
    // ניצחה כאן, בעוד מסך הניהול לקח את הראשונה.** לכן המסך הציג מחזור אחד
    // והאפליקציה נתנה לה אחר, ואף מסך לא אמר שיש שתי שורות. **החוק עכשיו זהה
    // בשני הקבצים: תאריך ההתחלה המאוחר ביותר**, וזה `pickRow` ב-`api/_sheet.js`.
    // **מה ששורה אחת אומרת על האישה.** v7.65: יצא לפונקציה כדי ששורה שהגיעה ממניצ'ט
    // תעבור בדיוק באותו כלל כמו שורה מהגיליון, ולא בעותק שלו. הגוף לא השתנה באות.
    // `strict`: שורה מהשרת. **שם אין סריקה של כל השורה**, כי בשורה ממניצ'ט יש עשרה שדות
    // תאריך ועשרות TRUE, וסריקה הייתה שולפת תאריך התחלה או ביטול שאינם שלה. v7.88.
    const hitFromCells = (cells, line, strict) => {
      const isYes = (v) => /^(true|yes|1|כן|✓|v)$/i.test(String(v || "").trim());

      const hit = { phone: "", glow: false, glowFull: false, glowPaid: false, glowSolo: false, solo: 0, months: null, glowM: null, cancelled: false, start: null };
      if (phoneCol !== -1 && cells[phoneCol]) hit.phone = String(cells[phoneCol]).replace(/[^\d]/g, "");
      if (glowCol !== -1) hit.glow = isYes(cells[glowCol]);
      if (glowFullCol !== -1) hit.glowFull = isYes(cells[glowFullCol]);
      if (glowPaidCol !== -1) hit.glowPaid = isYes(cells[glowPaidCol]);
      if (glowSoloCol !== -1) hit.glowSolo = isYes(cells[glowSoloCol]);
      if (glowFullMCol !== -1) {
        const gm = parseInt(String(cells[glowFullMCol] || "").replace(/[^\d]/g, ""), 10);
        if (Number.isFinite(gm) && gm > 0) hit.glowM = gm;
      }
      if (solo12Col !== -1 && isYes(cells[solo12Col])) hit.solo = 12;
      else if (solo6Col !== -1 && isYes(cells[solo6Col])) hit.solo = 6;
      else if (solo10wCols.some((i) => isYes(cells[i]))) hit.solo = 10;

      // Start date: prefer the exact column; else first date-looking token in the row.
      let raw = null;
      if (startCol !== -1 && cells[startCol]) {
        raw = (cells[startCol].match(/\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[./-]\d{1,2}[./-]\d{4}/) || [])[0] || null;
      }
      // **סריקת השורה רק כשאין עמודת תאריך התחלה בכלל. v8.31.** כשהעמודה קיימת ותא שלה ריק,
      // הסריקה תפסה את תאריך הוובינר שיושב באותה שורה, ונתנה מחזור שלא נקבע לה. נמצא ב-20.10.2026
      // על אישה שנרשמה בערב הוובינר וקיבלה את המחזור של 18.10, לפני שמניצ'ט כתב לה תאריך.
      if (!raw && !strict && startCol === -1) raw = (line.match(/\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[./-]\d{1,2}[./-]\d{4}/) || [])[0] || null;
      // ההשוואה בין השורות היא על יום ראשון של המחזור ולא על המחרוזת עצמה, כי
      // בקובץ יושבות שתי צורות תאריך ומחרוזות כאלה אינן ניתנות להשוואה.
      hit.start = raw;
      hit.sun = raw ? parseDateToSunday(raw) : null;

      // Cancellation: read ONLY the "ביטלה" column when known. This fixes the bug where
      // a TRUE in any other boolean column (e.g. "הורידה אפליקציה") wrongly blocked a user.
      if (cancelCol !== -1) {
        if (isTrue(cells[cancelCol])) hit.cancelled = true;
      } else if (!strict && /(^|,)\s*TRUE\s*(,|$)/i.test(line)) {
        hit.cancelled = true; // fallback only when the header wasn't found
      }

      // Extra access months (overrides the default 3). Blank / invalid keeps the default.
      if (monthsCol !== -1 && cells[monthsCol] != null && String(cells[monthsCol]).trim() !== "") {
        const n = parseInt(String(cells[monthsCol]).replace(/[^\d]/g, ""), 10);
        if (Number.isFinite(n) && n > 0) hit.months = n;
      }
      return hit;
    };

    const hits = [];
    lines.forEach((line, idx) => {
      if (idx === 0 && headerFound) return; // skip header row
      // Her address is the CF_EMAIL column, and only if that cell holds nothing usable do we
      // fall back to scanning the row. Scanning first is what made this a real hazard: any
      // other address sitting anywhere in her row would win, and she would be refused entry
      // with her own address while nothing on any screen said why.
      const cellsE = parseCsvLine(line);
      const EMAIL_IN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
      const em = ((emailCol !== -1 && cellsE[emailCol] ? String(cellsE[emailCol]).match(EMAIL_IN) : null) ||
        line.match(EMAIL_IN) || [])[0];
      if (!em || em.toLowerCase() !== lookFor) return;
      found = true;
      hits.push(hitFromCells(parseCsvLine(line), line));
    });

    // **ההשוואה מול מניצ'ט. v7.65.** רק כשהעדכון הישיר מוגדר (`MC_SYNC_SECRET`), ורק כרישום:
    // **שום דבר כאן אינו משנה את התשובה לאישה**, וכל תקלה נבלעת. ראה `api/_mcsync.js`.
    let serverHits = null;
    if (mcOn && !redis.stalled() && lines.length) {
      try { serverHits = await mcShadow(redis, RU, RT, lookFor, parseCsvLine(lines[0]), hits, hitFromCells, mcRawP); } catch (e) { serverHits = null; }
    }
    if (serverHits && serverHits.length) serverPhones = [...new Set(serverHits.map((h) => h.phone).filter(Boolean))];

    // **מייל שהשתנה במניצ'ט והגיליון עוד לא התעדכן. v8.03.** בשרת היא רשומה בכתובת שהקלידה,
    // ובגיליון הטלפון שלה יושב תחת הכתובת הישנה. נמצא ב-11.10.2026 על שלוש נשים פעילות
    // שקיבלו "לא רשומה". **השורה בגיליון נמצאת לפי הטלפון**, ומשם הכל כרגיל.
    // **וסימוני המשרד של הכתובת שבגיליון חלים עליה** כשלכתובת שהקלידה אין משלה. זה המקרה
    // ההפוך של v7.88: השורה בשרת היא הישנה, והמשרד הקפיא אותה תחת הכתובת שבגיליון. אין דרך
    // לדעת איזו משתי הכתובות חדשה יותר, ולכן ההקפאה, החסימה והתאריך של המשרד נאכפים בכל מקרה.
    if (serverHits && serverHits.length && !hits.length && phoneCol !== -1 && emailCol !== -1 && RU && RT && !redis.stalled()) {
      const phones = serverHits.map((h) => h.phone).filter(Boolean);
      const byPhone = phones.length ? lines.filter((l, i) => i > 0 && phones.includes(String(parseCsvLine(l)[phoneCol] || "").replace(/[^\d]/g, ""))) : [];
      const olds = [...new Set(byPhone.map((l) => String(parseCsvLine(l)[emailCol] || "").trim().toLowerCase()).filter(Boolean))];
      if (olds.length === 1 && olds[0] !== lookFor) {
        {
          ovrFrom = olds[0];
          lines.forEach((l, i) => {
            if (i === 0) return;
            const c = parseCsvLine(l);
            if (String(c[emailCol] || "").trim().toLowerCase() !== olds[0]) return;
            found = true;
            hits.push(hitFromCells(c, l));
          });
        }
      }
    }

    if (hits.length) {
      // **הביטול נספר מכל השורות ולא מהמנצחת בלבד.** החלטת רון, 4 בספטמבר 2026:
      // "אם מישהי ביטלה ויש לה שתי שורות אז היא ביטלה, ולא צריך להיות לה שום
      // גישה, וזה לא משנה אם יש שתי שורות או שמונה מאות."
      cancelled = hits.some((h) => h.cancelled);
      // **הקנייה נספרת מכל השורות, בדיוק כמו הביטול**, כי היא עובדה על האישה
      // ולא על המחזור. אישה שקנתה את הקורס לא תאבד אותו מפני שהשורה המנצחת
      // היא דווקא זו שאין בה את הסימון.
      glowPaid = hits.some((h) => h.glowPaid);
      glowSolo = hits.some((h) => h.glowSolo);
      let win = hits[0];
      for (let k = 1; k < hits.length; k++) {
        const h = hits[k];
        if (!h.sun) continue;
        if (!win.sun || h.sun.getTime() > win.sun.getTime()) win = h;
      }
      startStr = win.start;
      phone = win.phone;
      glow = win.glow;
      glowFull = win.glowFull;
      solo = win.solo;
      extraMonths = win.months;
      glowMonths = win.glowM;
    }
    // **ורק כשהטלפון שלה אינו בגיליון.** טלפון שיושב בגיליון עם מייל אחר פירושו שהמייל
    // השתנה במניצ'ט והשורה בשרת נשארה תחת הישן, כי אין טריגר על המייל. נמצא ב-06.10.2026
    // על אישה אמיתית בהקפאה: הכתובת הישנה שלה הייתה נכנסת. v7.88.
    if (serverHits && serverHits.length && !hits.length) {
      const phones = serverHits.map((h) => h.phone).filter(Boolean);
      // **רק שורה שיש בה מייל נחשבת. v8.38.** שורה בלי מייל אינה כתובת אחרת שצריך להגן עליה:
      // אישה שנרשמה בוואטסאפ בלי מייל וקיבלה אותו אחר כך במניצ'ט קיבלה "לא רשומה" עד שמישהו
      // הקליד אותו ביד בגיליון. נמצא ב-25.10.2026 על bet243.
      const MAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
      const inSheet = phoneCol !== -1 && phones.length && lines.some((l, i) => {
        if (i === 0) return false;
        const c = parseCsvLine(l);
        if (!phones.includes(String(c[phoneCol] || "").replace(/[^\d]/g, ""))) return false;
        // אותו כלל של זיהוי המייל בשורה: התא, ואם הוא ריק, כל השורה.
        return MAIL.test(l);
      });
      if (phones.length && !inSheet) serverOnly = serverHits;
    }
    // שלב ב: השרת קובע, והגיליון בדיקה כפולה. ראה `mergeServer`. v7.88.
    if (serverHits && serverHits.length && hits.length) {
      const sv = summarize(serverHits);
      const sh = hits.length ? { start: (startStr && parseDateToSunday(startStr)) ? ymd(parseDateToSunday(startStr)) : null, cancelled, months: extraMonths, solo, glow, glowFull, glowPaid, glowSolo, glowM: glowMonths } : null;
      const endOf = (st, mo, so) => { const d = parseDateToSunday(st); return d ? accessEnd(d, mo, so).getTime() : 0; };
      const m = mergeServer(sh, sv, endOf);
      if (m) {
        if (m.start) startStr = m.start;
        cancelled = m.cancelled; extraMonths = m.months; solo = m.solo;
        glow = m.glow; glowFull = m.glowFull; glowPaid = m.glowPaid; glowSolo = m.glowSolo; glowMonths = m.glowM;
        if (m.disagree) {
          try {
            await redis.pipe(RU, RT, [["LPUSH", MC_DIFFS, JSON.stringify({ t: Date.now(), email: lookFor, cat: "gate", sheet: sh, server: sv })], ["LTRIM", MC_DIFFS, 0, 199]]);
          } catch (e) { /* רישום שנכשל אינו משנה את התשובה */ }
        }
      }
    }
  } catch (e) {
    return res.status(200).json({ allowed: false, reason: "fetch_failed", configured: true });
  }
  // A woman the office added by hand, or one whose row in the file carries no address until
  // a clerk supplied one. The file is tried first and always wins; this is consulted only
  // when the file does not hold her, which is exactly the window between the office fixing
  // it and ManyChat's next export. Never a gate of its own: an unreachable store simply
  // leaves the file in charge, and she gets the same answer she would have got anyway.
  if (!found) {
    try {
      const raw = await redis(process.env.UPSTASH_REDIS_REST_URL, process.env.UPSTASH_REDIS_REST_TOKEN, "HGET", "admin:manual", email);
      if (raw) {
        const m = JSON.parse(raw) || {};
        if (m.start) {
          found = true;
          startStr = m.start;
          phone = String(m.phone || "").replace(/[^\d]/g, "");
          glow = !!m.glow;
          glowFull = !!m.glowFull;
          glowPaid = !!m.glowPaid;
          glowSolo = !!m.glowSolo;
          solo = (m.solo === 6 || m.solo === 12 || m.solo === 10) ? m.solo : 0;
          const mm = parseInt(m.months, 10);
          if (Number.isFinite(mm) && mm > 0) extraMonths = mm;
          const gm = parseInt(m.glowM, 10);
          if (Number.isFinite(gm) && gm > 0) glowMonths = gm;
        }
      }
    } catch (e) { /* the file stays in charge */ }
  }
  // **שלב ב: מי שקיימת בשרת ועוד לא בגיליון נכנסת, אבל רק עם תאריך התחלה בשדה עצמו.** v7.88.
  // קונה חדשה מגיעה לשרת לפני שמניצ'ט מייצא לגיליון. **בלי תאריך היא אינה נכנסת**, כמו
  // ב-v7.84, כי שורה כזאת יכולה להיות שארית. והוספה ידנית של המשרד נשאלת לפני זה.
  if (!found && serverOnly) {
    const sv = summarize(serverOnly);
    if (sv && sv.start) {
      found = true;
      startStr = sv.start; cancelled = sv.cancelled; extraMonths = sv.months; solo = sv.solo;
      glow = sv.glow; glowFull = sv.glowFull; glowPaid = sv.glowPaid; glowSolo = sv.glowSolo; glowMonths = sv.glowM;
      const w = serverOnly.find((h) => h.phone) || {};
      phone = w.phone || "";
    }
  }
  if (!found) {
    // שורה בשרת בלי תאריך התחלה: אולי מניצ'ט כבר קבע לה תאריך ולא שלח. v8.79.
    if (await liveRetry(req, redis, RU, RT, serverPhones)) return handler(req, res);
    return res.status(200).json({ allowed: false, reason: "not_registered", configured: true });
  }
  // **הביטול, ההקפאה והחלון שנגמר אינם יוצאים מכאן יותר, והם עדיין חוסמים.**
  // כולם נאספים כעובדות ונאכפים יחד בבלוק ההכרעה שלמטה, כי מרגע שיש שני מוצרים
  // נפרדים אסור שסגירה של 360 תיקח ממנה קורס איפור ששילמה עליו בנפרד.

  // 2) usage window (only when a parseable start date exists for this participant)
  // A clerk can extend or end a woman's access from the admin screen. That decision is
  // stored on our side (admin:overrides) and wins over the sheet, so nothing ever writes
  // back into the file ManyChat and this gate both read. Never fatal: a Redis hiccup must
  // leave the sheet in charge rather than lock a paying woman out.
  let clerkUntil = "";
  let clerkStart = "";
  let clerkBlocked = false;
  let freeze = null;
  // v7.77: האם סימוני המשרד נקראו באמת. **בלעדיהם התשובה נגזרת מהגיליון לבד**, ואישה
  // שהמשרד האריך לה מקבלת "הגישה הסתיימה". נמדד על הגיליון האמיתי: אחת מתוך 155. התשובה
  // נושאת `degraded`, והבדיקה החוזרת באפליקציה (v7.74) לעולם אינה מוציאה אישה על תשובה
  // כזאת. **`null` הוא "אין לה סימון" ונחשב קריאה**, ו-`undefined` הוא תקלה או תשובת
  // שגיאה של Upstash, שמגיעה בלי `result`. הטעינה עצמה לא משתנה.
  let overridesRead = false;
  let bf26 = false;
  try {
    let raw = await redis(process.env.UPSTASH_REDIS_REST_URL, process.env.UPSTASH_REDIS_REST_TOKEN, "HGET", "admin:overrides", email);
    if (raw === null && ovrFrom) raw = await redis(process.env.UPSTASH_REDIS_REST_URL, process.env.UPSTASH_REDIS_REST_TOKEN, "HGET", "admin:overrides", ovrFrom);
    overridesRead = raw !== undefined;
    if (raw) {
      const ovr = JSON.parse(raw) || {};
      clerkUntil = ovr.until || "";
      // Her cohort, moved from the office screen. It is also written into ManyChat, which
      // exports the sheet, but that trip takes minutes at best; this is what makes the move
      // real on her next load. Read BEFORE the start date is parsed, so everything derived
      // from it - her day in the programme and the end of her access - follows along.
      clerkStart = ovr.start || "";
      // "ביטול בתהליך" from the office screen. Ron's decision on 19 August 2026: the moment
      // he marks it, she is out of the new app. Reversible in one click, and the screen says
      // so. The sheet's own "ביטלה" column still blocks independently of this.
      if (ovr.blocked === "1") clerkBlocked = true;
      // On a freeze. She stays out of the app until the Sunday she comes back on, and a
      // freeze with no date yet keeps her out until the office sets one. Nothing runs at
      // midnight to let her back in: the date passes, and this comparison answers
      // differently on her next load.
      if (ovr.freeze) freeze = ovr.freeze;
      // מבצע בלאק נובמבר, v8.44. החלון עצמו מחושב למטה, אחרי שתאריך ההתחלה ידוע.
      if (ovr.bf26) bf26 = true;
      // The Glow bonus, set from the office screen. "1" grants it and "0" takes it away even
      // when the sheet says TRUE; anything else leaves the sheet in charge. This is the fast
      // path: the sheet reaches us through Google's cache and lags by minutes.
      if (ovr.glow === "1") glow = true;
      else if (ovr.glow === "0") glow = false;
      if (ovr.glowFull === "1") glowFull = true;
      else if (ovr.glowFull === "0") glowFull = false;
      if (ovr.glowPaid === "1") glowPaid = true;
      else if (ovr.glowPaid === "0") glowPaid = false;
      const gmo = parseInt(ovr.glowM, 10);
      if (Number.isFinite(gmo) && gmo > 0) glowMonths = gmo;
    }
  } catch (e) { /* fall through to the sheet */ }
  // **מנוי חודשי מדף התשלום. v8.10.** נקרא לפי הכתובת שהיא נכנסת איתה, כי שם `api/_sub.js`
  // שומר אותו. **ותקלה בקריאה אינה סוגרת אותה:** היא מסמנת את התשובה `degraded`, והבדיקה
  // החוזרת באפליקציה לעולם אינה מוציאה אישה על תשובה כזאת. ראה v7.74.
  let subUntil = "";
  let subPlan = "";
  let subNext = "";
  let subCancelled = "";
  let subDeclined = "";
  let subRead = true;
  {
    const RUs = process.env.UPSTASH_REDIS_REST_URL, RTs = process.env.UPSTASH_REDIS_REST_TOKEN;
    if (RUs && RTs) {
      try {
        const raw = subRawP ? await subRawP : await redis(RUs, RTs, "HGET", SUB_HASH, email);
        if (raw === undefined) subRead = false;
        const rec = parseSubRec(raw);
        if (rec && rec.paidUntil) {
          subUntil = String(rec.paidUntil); subPlan = recPlan(rec);
          // v8.99: לשורה בפרופיל. החיוב הבא, ואם בוטל.
          subCancelled = rec.cancelledAt ? String(rec.cancelledAt) : "";
          if (subPlan !== "half" && !subCancelled && /^\d{4}-\d{2}-\d{2}$/.test(String(rec.lastCharge || ""))) subNext = subAddMonth(rec.lastCharge);
          // v9.01: חיוב שנכשל, לשורה בפרופיל. רק במנוי חודשי שלא בוטל.
          if (subPlan !== "half" && !subCancelled && rec.declinedAt) subDeclined = String(rec.declinedAt).slice(0, 10);
        }
      } catch (e) { subRead = false; }
    }
  }
  const startSunday = parseDateToSunday(clerkStart || startStr);
  const startDate = startSunday ? ymd(startSunday) : null;
  // **מבצע בלאק נובמבר. v8.44.** רון: "החודשים נספרים עם מועד ההתחלה... עם מועד ההתחלה בפועל
  // הראשוני", גם אם הועברה אחר כך. התאריך הראשון נתפס פעם אחת ב-HSETNX, רק אצל מי שקנתה במבצע.
  // **תקלה מחשבת מהתאריך של עכשיו**, ולעולם אינה סוגרת אותה.
  let promoUntil = "";
  if (bf26 && startDate) {
    let first = startDate;
    const RUp = process.env.UPSTASH_REDIS_REST_URL, RTp = process.env.UPSTASH_REDIS_REST_TOKEN;
    if (RUp && RTp && !redis.stalled()) {
      try {
        await redis(RUp, RTp, "HSETNX", PROMO360_START, email, startDate);
        const got = await redis(RUp, RTp, "HGET", PROMO360_START, email);
        if (/^\d{4}-\d{2}-\d{2}$/.test(String(got || ""))) first = String(got);
      } catch (e) { first = startDate; }
    }
    const pe = end360(new Date(first + "T00:00:00Z"), PROMO360_MONTHS, 0);
    promoUntil = pe ? ymd(pe) : "";
  }
  // **חברה מביאה חברה, לנשות סמארט בלבד. v8.39.** החודשים שצברה נוספים לחלון, והקוד האישי
  // שלה נוצר פעם אחת. **רק כאן נוספות פניות ל-Upstash**, ולכן לכל אישה אחרת השער לא השתנה.
  // תקלה מחזירה אפס חודשים ובלי קוד, כלומר בדיוק מה שהייתה מקבלת בלי המנגנון.
  let ref = null;
  if (solo === SOLO_10_WEEKS) {
    const RUr = process.env.UPSTASH_REDIS_REST_URL, RTr = process.env.UPSTASH_REDIS_REST_TOKEN;
    if (RUr && RTr && !redis.stalled()) {
      const bn = await readBonus(redis, RUr, RTr, email);
      ref = { ...bn, code: await ensureCode(redis, RUr, RTr, email) };
    }
  }

  // ============================================================================
  // שני מוצרים, שני חישובים נפרדים.
  //
  // עד 15 בספטמבר 2026 השער שאל שאלה אחת, "יש לה תאריך התחלה?", והסיק ממנה איזה
  // מוצר יש לה. **זה היה נכון רק כל עוד אף אחת עוד לא סיימה 360**, כי תאריך
  // ההתחלה נשאר בגיליון לנצח. ברגע שאישה סיימה וקנתה את קורס האיפור היא נשארה
  // מסומנת כ-360 שהחלון שלו נגמר, כלומר **נחסמה מקורס ששילמה עליו.** אותו דבר
  // קרה למי שביטלה את 360 ולמי שנמצאת בהקפאה.
  //
  // מכאן נשאלות שתי שאלות נפרדות, והמסך נגזר מהן: 360 פתוח לה? הקורס פתוח לה?
  // ============================================================================
  // ההכרעה עצמה יושבת ב-`api/_product.js` ומשמשת גם את מסך הניהול, כדי שהשניים
  // לא יוכלו לחלוק על מה שהאישה רואה. הקריאה הראשונה היא בלי שעון הקורס, רק כדי
  // לדעת אם צריך לתפוס אותו בכלל.
  const facts = {
    startSunday, cancelled, clerkBlocked, clerkUntil, freeze,
    extraMonths, solo, glowFull, glowPaid, glowSolo, glowMonths, subUntil,
    bonusMonths: ref ? ref.months : 0,
    bonusDays: ref ? ref.days : 0,
    promoUntil,
    glowStart: "", today: israelDay(0),
  };
  let glowStart = "";
  if (decideAccess(facts).glowStandalone) {
    const RU0 = process.env.UPSTASH_REDIS_REST_URL, RT0 = process.env.UPSTASH_REDIS_REST_TOKEN;
    if (RU0 && RT0) {
      try {
        const t0 = israelDay(0);
        // HSETNX תופס את היום הראשון פעם אחת ולעולם אינו דורס אותו, ולכן השעון שלה
        // לא מתאפס בכל כניסה ואין מה למלא במשרד.
        await redis(RU0, RT0, "HSETNX", "glow:start", email, t0);
        glowStart = String((await redis(RU0, RT0, "HGET", "glow:start", email)) || t0);
      } catch (e) { glowStart = ""; /* תקלה אצלנו לעולם אינה נועלת אישה משלמת */ }
    }
  }
  // וההכרעה הסופית, עכשיו עם שעון הקורס בידיים.
  facts.glowStart = glowStart;
  const decision = decideAccess(facts);
  // **מסך הקורס בלבד, ולא "הקורס פתוח לה".** מנויה שקנתה גם את הקורס מקבלת את התוכנית, ואסור
  // לסמן אותה `glowonly`, אחרת סרטוני התוכנית נחסמים לה. v8.10.
  const glowOnly = decision.product === "glow";
  // **הקורס המלא נפתח לה ביום 1 ולא לפניו.** לפני זה היא מקבלת בדיוק את מה שיש
  // לה חוץ ממנו: שלושת שיעורי המתנה אם סומנו לה, ואחרת שום דבר מגלו. זה נוסע
  // בשדה `glowFull` עצמו, ולכן המסכים באפליקציה נסגרים מאליהם בלי מסלול נוסף.
  const glowFullNow = decision.glowFullOpen;
  // **מסלולי ההמשך. v8.88.** מה שהאפליקציה צריכה כדי לדעת מתי להציע: המסלול שלה ויום
  // הגישה האחרון. **לכולן חוץ מקונת הקורס לבדו**, החלטת רון 02.12.2026. בלי תאריך התחלה
  // אין ממה לספור, ואין הצעה.
  const contOf = (end) => (startDate && !glowOnly && end) ? { track: solo === 10 ? "smart" : (solo === 6 || solo === 12) ? "solo" : "360", end } : null;
  // **שאלה חיה במניצ'ט לפני חסימה. v8.79.** ביטול או גישה שנגמרה אצל מי שיש לה שורה בשרת:
  // אולי מניצ'ט כבר השתנה ולא שלח. השורה מתעדכנת, וההכרעה כולה מחושבת מחדש באותם כללים.
  // **הקפאה אינה נשאלת**, כי היא של המשרד. ראה `liveRefresh` ב-`api/_mcsync.js`.
  if (!decision.allowed && decision.reason !== "frozen" && await liveRetry(req, redis, RU, RT, serverPhones)) return handler(req, res);
  if (!decision.allowed) {
    // **היתר הצפייה בסרטונים נמחק ברגע שהיא נחסמת, ולא ממתין שיפוג.**
    // הסימונים האלה הם מה ש-`api/bunny-token.js` קורא כדי להחליט אם לחתום על
    // קישור צפייה, והם נכתבים מחדש בכל כניסה עם תפוגה של 30 יום. עד כאן הם שרדו
    // את החסימה, כי השער יצא לפני השורות שכותבות אותם: **נעלנו את הדלת ולא לקחנו
    // את הכרטיס שכבר בידה.** מי ששמרה מזהה סרטון מראש עוד יכלה לקבל חתימה.
    //
    // **`glowonly` נשאר בכוונה, והוא ההפך משני האחרים:** הוא זה שמסרב לחתום על
    // 88 סרטוני התוכנית למי שקנתה את הקורס לבדו. מחיקה שלו הייתה פותחת לה דווקא
    // את מה שאסור לה. הכיוון כאן זהה לזה שב-`api/bunny-token.js`.
    const RUx = process.env.UPSTASH_REDIS_REST_URL, RTx = process.env.UPSTASH_REDIS_REST_TOKEN;
    if (RUx && RTx) {
      try {
        await redis(RUx, RTx, "DEL", `glow:${email}`);
        await redis(RUx, RTx, "DEL", `glowfull:${email}`);
      } catch (e) { /* ניקוי שנכשל לעולם אינו משנה את התשובה לאישה */ }
    }
    const degraded = !overridesRead || !subRead;
    if (decision.reason === "frozen") return res.status(200).json({ allowed: false, reason: "frozen", configured: true, back: (freeze && freeze.back) || "", degraded });
    if (decision.reason === "cancelled") return res.status(200).json({ allowed: false, reason: "cancelled", configured: true, degraded });
    return res.status(200).json({ allowed: false, reason: "expired", configured: true, startDate, degraded, cont: contOf(decision.accessEnd), hadSub: subUntil ? { until: subUntil, plan: subPlan } : null });
  }

  // 3) optional max-2-concurrent-devices check
  // RU ו-RT כבר הוכרזו בראש הפונקציה, לצד משיכת הגיליון.
  if (RU && RT && device) {
    const TTL = 60 * 60 * 24; // a device counts as "active" for 24h since last seen
    const now = Date.now();
    const key = `devices:${email}`;
    try {
      await redis(RU, RT, "ZREMRANGEBYSCORE", key, "-inf", now - TTL * 1000);
      // Evict, never block. Refusing the third device is what drove the support load:
      // on iPhone, Safari and the installed app hold separate storage, so one woman with
      // one phone already spent both slots, and any reinstall after that hit a screen
      // telling her to log out on a device she could not reach. Dropping the
      // least-recently-used device instead means the phone in her hand always works,
      // while three active devices keep knocking each other out - annoying enough to
      // make a shared email impractical, invisible to a woman using her own phone and
      // computer, and it turns "I am locked out" into "I typed my email again".
      if (MAX_DEVICES > 0) {
        const known = await redis(RU, RT, "ZSCORE", key, device);
        if (known === null || known === undefined) {
          const count = Number(await redis(RU, RT, "ZCARD", key)) || 0;
          // Already at capacity and this device is not on the list, so it is the one that
          // was pushed out. On a silent check send it back to the sign-in form; typing the
          // email arrives here with login=1 and is always let in. Without this half the
          // eviction was invisible: the dropped device never noticed and simply re-added
          // itself on its next load.
          if (!isLogin && count >= MAX_DEVICES) {
            return res.status(200).json({ allowed: false, reason: "signed_out", configured: true, startDate });
          }
          const excess = count - MAX_DEVICES + 1; // room for the one about to be added
          if (excess > 0) await redis(RU, RT, "ZREMRANGEBYRANK", key, 0, excess - 1);
        }
      }
      await redis(RU, RT, "ZADD", key, now, device);
      await redis(RU, RT, "EXPIRE", key, TTL);
    } catch (e) { /* never lock a registered user out on a Redis hiccup */ }
  }

  // Daily activity flag. The app calls this endpoint every time it loads, so opening the
  // app IS the signal - which is exactly what the morning push asks about ("if you did not
  // manage to get into the app yesterday"). No new endpoint and no extra call from the
  // phone. Two days of life is enough for a job that only ever looks at yesterday.
  if (RU && RT) {
    // Durable last-seen for the admin screen. The act: flag above lives two days, which is
    // all the morning notification needs but not enough to answer "when was she last here".
    try { await redis(RU, RT, "HSET", "admin:seen", email, israelDay(0)); } catch (e) { /* never worth failing a login */ }
    // v9.51: הפעם הראשונה שנכנסה מהאפליקציה המותקנת, לשדה "מצב התקנה" במניצ'ט
    // (`api/_instsync.js`). HSETNX, ולכן לעולם לא נדרס ולא חוזר אחורה.
    if (req.query && req.query.inst === "1") {
      try { await redis(RU, RT, "HSETNX", "admin:inst", email, israelDay(0)); } catch (e) { /* never worth failing a login */ }
    }
    try { await redis(RU, RT, "SET", `act:${israelDay(0)}:${email}`, "1", "EX", 172800); } catch (e) { /* a flag is never worth failing a login over */ }
    // Entitlement to the מיי פריים Glow bonus, so api/bunny-token.js can refuse to sign
    // those videos for anyone else. Rewritten on every entry and deleted the moment the
    // TRUE leaves the sheet, so it can never outlive the sheet by more than one load.
    try {
      if (glow) await redis(RU, RT, "SET", `glow:${email}`, "1", "EX", 2592000);
      else await redis(RU, RT, "DEL", `glow:${email}`);
      // אותו דפוס בדיוק לקורס המלא: נכתב בכל כניסה ונמחק ברגע שהסימון יורד
      // מהגיליון, ולכן הסרה נכנסת לתוקף בטעינה הבאה שלה ולא מתישהו.
      if (glowFullNow) await redis(RU, RT, "SET", `glowfull:${email}`, "1", "EX", 2592000);
      else await redis(RU, RT, "DEL", `glowfull:${email}`);
      // ומי שקנתה את הקורס לבדו מסומנת ככזאת, כדי ש-api/bunny-token.js יסרב לחתום
      // לה על 88 סרטוני התוכנית. רון: "ברור שצריך שמי שקנתה קורס איפור לא תוכל
      // להגיע בשום צורה בדרך ל-360." הסימון נכתב בכל כניסה ונמחק ברגע שנפתח לה
      // מחזור 360, ולכן מתנת הוובינר אינה מושפעת ממנו לרגע.
      if (glowOnly) await redis(RU, RT, "SET", `glowonly:${email}`, "1", "EX", 2592000);
      else await redis(RU, RT, "DEL", `glowonly:${email}`);
    } catch (e) { /* the bonus is never worth failing a login over */ }
  }

  // Answers the office wrote to her notes, and which she has not read yet. They ride the
  // gate because it already runs on every load: no new endpoint, and Vercel Hobby is on
  // twelve functions out of twelve.
  let replies = [];
  if (RU && RT) {
    try {
      const raw = await redis(RU, RT, "HGET", "notes:replies", email);
      const list = raw ? JSON.parse(raw) : [];
      replies = list.filter((r) => r && r.text && !r.read)
        .map((r) => ({ id: r.id, text: r.text, at: r.at }))
        .slice(-5);
    } catch (e) { /* an answer is never worth failing a login over */ }
  }

  // `freeze` travels on so the diary can leave the frozen days out of her day strip and
  // label the days before them for what they are. Nothing of hers is deleted.
  return res.status(200).json({ allowed: true, reason: "ok", configured: true, startDate, phone, glow, glowFull: glowFullNow, glowSoon: decision.glowSoon, glowSoonSolo: !!decision.glowSoonSolo, product: glowOnly ? "glow" : "360", sub: decision.subOn ? { until: subUntil, plan: subPlan, next: subNext, declined: subDeclined, cancelled: subCancelled } : null, cont: decision.open360Base ? contOf(decision.accessEnd) : null, photoUntil: decision.open360Base ? (decision.accessEnd || "") : "", ref: ref && ref.code && !glowOnly ? { code: ref.code, friends: ref.friends, months: ref.months, via: ref.via, until: decision.end360 } : null, replies, freeze: freeze ? { from: freeze.from || "", back: freeze.back || "", origStart: freeze.origStart || "" } : null });
}
