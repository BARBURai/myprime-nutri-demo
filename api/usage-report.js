// Daily MORNING usage report (Asia/Jerusalem) for the MyPrime AI.
// Reads the usage counters that api/ai.js writes to Redis for the previous day,
// estimates the cost from tokens, and emails a short summary via Resend.
//
// Triggered by Vercel cron (sends Authorization: Bearer <CRON_SECRET>) OR an external cron (?secret=<NOTIFY_SECRET>).
// Runs once each morning (gated to ~07:00-08:00 Asia/Jerusalem, DST-safe) and is idempotent per day.
//
// Required env:
//   UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN  (same Redis as ai.js)
//   RESEND_API_KEY                                     (from resend.com)
//   CRON_SECRET and/or NOTIFY_SECRET                   (auth, same as notify.js)
// Optional env:
//   REPORT_TO       (default "Ron@myprime.co.il")
//   REPORT_FROM     (default "MyPrime <onboarding@resend.dev>" - use a verified sender once your domain is set up in Resend)
//   AI_DAILY_LIMIT  (default 30 - used to count how many women hit the cap)
//   AI_PRICE_IN     (USD per 1M input tokens,  default 3  = Sonnet 4.6)
//   AI_PRICE_OUT    (USD per 1M output tokens, default 15 = Sonnet 4.6)
//   USD_NIS         (USD->NIS rate, default 3.7)
// Manual test:  /api/usage-report?secret=<NOTIFY_SECRET>&force=1            (reports yesterday)
//               /api/usage-report?secret=<NOTIFY_SECRET>&force=1&day=2026-06-09

import { loadSheet } from "./_sheet.js";
import { crashSummary, CNT as CRASH_CNT } from "./_crash.js";
import { auditPush, loadAuditInputs, loadWho } from "./_pushaudit.js";

async function redisCmd(base, token, cmd) {
  const r = await fetch(base, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(cmd),
  });
  const d = await r.json();
  return d.result;
}

function jerusalemHour() {
  const s = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Jerusalem", hour: "2-digit", hour12: false }).format(new Date());
  return parseInt(s, 10);
}

// Israel-local date string (YYYY-MM-DD), offset by N days back.
function israelDay(offsetDays) {
  const d = new Date(Date.now() - (offsetDays || 0) * 86400000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

const toInt = (v) => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : 0; };

export default async function handler(req, res) {
  const auth = req.headers.authorization || "";
  const cronOk = process.env.CRON_SECRET && auth === `Bearer ${process.env.CRON_SECRET}`;
  const secretOk = process.env.NOTIFY_SECRET && req.query && req.query.secret === process.env.NOTIFY_SECRET;
  if (!cronOk && !secretOk) return res.status(401).json({ ok: false, reason: "unauthorized" });

  const force = req.query && (req.query.force === "1" || req.query.force === "true");
  const h = jerusalemHour();
  // One daily cron at 05:00 UTC => 07:00 (winter) or 08:00 (summer) Jerusalem.
  if (!force && h !== 7 && h !== 8) return res.status(200).json({ ok: true, skipped: "not morning in Jerusalem" });

  const base = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!base || !token) return res.status(200).json({ ok: false, reason: "redis_not_configured" });

  const day = (req.query && req.query.day) ? String(req.query.day) : israelDay(1); // default: yesterday

  // Idempotency: only send once per report-day (unless forced).
  if (!force) {
    const setRes = await redisCmd(base, token, ["SET", `usage:rep:${day}`, "1", "NX", "EX", "172800"]);
    if (setRes !== "OK") return res.status(200).json({ ok: true, skipped: "already sent for " + day });
  }

  // Totals (written by api/ai.js).
  const calls = toInt(await redisCmd(base, token, ["GET", `usage:${day}:calls`]));
  const inTok = toInt(await redisCmd(base, token, ["GET", `usage:${day}:in`]));
  const outTok = toInt(await redisCmd(base, token, ["GET", `usage:${day}:out`]));
  const photos = toInt(await redisCmd(base, token, ["GET", `usage:${day}:photos`]));
  const cacheHits = toInt(await redisCmd(base, token, ["GET", `usage:${day}:cachehits`]));
  // Prompt-caching tokens. Anthropic keeps these out of input_tokens, so before these two
  // counters existed the report simply did not see them and the bill looked smaller than it
  // was. Days from before the change return 0 and read exactly as they did.
  const cReadTok = toInt(await redisCmd(base, token, ["GET", `usage:${day}:cread`]));
  const cWriteTok = toInt(await redisCmd(base, token, ["GET", `usage:${day}:cwrite`]));

  // Per-user distribution from the rate-limit counters ai:day:<id>:<day>.
  let counts = [];
  try {
    const keys = (await redisCmd(base, token, ["KEYS", `ai:day:*:${day}`])) || [];
    for (const k of keys) counts.push(toInt(await redisCmd(base, token, ["GET", k])));
  } catch (e) { /* keep counts as-is */ }
  const activeUsers = counts.length;
  const sumUserCalls = counts.reduce((a, b) => a + b, 0);
  const avg = activeUsers ? sumUserCalls / activeUsers : 0;
  const maxU = activeUsers ? Math.max.apply(null, counts) : 0;
  const limit = Number(process.env.AI_DAILY_LIMIT || 30);
  const hitLimit = counts.filter((v) => v >= limit).length;

  // How many emails are signed in on 3+ devices right now. api/access.js writes every
  // device to devices:<email> unconditionally, so this number already exists and nobody
  // was looking at it. It answers whether participants actually share their email, which
  // decides whether the device cap and the OTP login are worth building at all.
  // Counted by score so only devices seen in the last 24h are included; ZCARD would also
  // count stale members that have not been pruned yet.
  // twoDeviceEmails: exactly two devices in the last 24h, usually a phone and a computer.
  // Those are the women the missing device-to-device sync hurts (each device keeps its own
  // data and the single backup is overwritten by whichever uploaded last), so this line
  // measures how many that is, day after day, before anyone builds the sync.
  let sharedEmails = 0, trackedEmails = 0, twoDeviceEmails = 0;
  try {
    const dayAgo = Date.now() - 24 * 60 * 60 * 1000;
    const keys = (await redisCmd(base, token, ["KEYS", "devices:*"])) || [];
    trackedEmails = keys.length;
    for (const k of keys.slice(0, 2000)) {
      const n = toInt(await redisCmd(base, token, ["ZCOUNT", k, String(dayAgo), "+inf"]));
      if (n >= 3) sharedEmails++;
      else if (n === 2) twoDeviceEmails++;
    }
  } catch (e) { /* a Redis hiccup must not cost Ron the whole report */ }

  // Cost estimate.
  const priceIn = Number(process.env.AI_PRICE_IN || 3);   // USD / 1M input tokens
  const priceOut = Number(process.env.AI_PRICE_OUT || 15); // USD / 1M output tokens
  const usdNis = Number(process.env.USD_NIS || 3.7);
  // Cached prompt tokens are billed at their own rates: a read costs about a tenth of a
  // normal input token, writing one into the cache costs about a quarter more.
  const CACHE_READ_RATE = 0.1, CACHE_WRITE_RATE = 1.25;
  const usd = (inTok / 1e6) * priceIn
    + (cReadTok / 1e6) * priceIn * CACHE_READ_RATE
    + (cWriteTok / 1e6) * priceIn * CACHE_WRITE_RATE
    + (outTok / 1e6) * priceOut;
  const nis = usd * usdNis;
  // What the cached instructions actually saved: the discount on every read, less the
  // premium paid to store them. It can come out negative on a quiet day, and that is the
  // honest answer - the cache only pays off when calls follow each other closely.
  const cacheNis = ((cReadTok * (1 - CACHE_READ_RATE) - cWriteTok * (CACHE_WRITE_RATE - 1)) / 1e6) * priceIn * usdNis;
  const avgCallUsd = calls ? usd / calls : 0;
  const savedNis = cacheHits * avgCallUsd * usdNis;
  const nisPerUser = activeUsers ? nis / activeUsers : 0;
  const f2 = (x) => (Math.round(x * 100) / 100).toFixed(2);
  const f1 = (x) => (Math.round(x * 10) / 10).toFixed(1);

  // ===== ההתראות, v7.30 =====
  //
  // **רון, 22 בספטמבר 2026: "עוד לא הבנתי אם כולן קיבלו הודעת בוקר היום".** עד כאן לא
  // הייתה לזה תשובה בשום מקום: `api/notify.js` ספר לעצמו וורסל לא שומרת גוף תשובה.
  // עכשיו כל שליחה נרשמת ב-`push:log:<תאריך>`, וזה מציג אותה.
  //
  // **הדוח רץ ב-08:00 בישראל**, כלומר אחרי התראת הבוקר של היום ואחרי תזכורות הערב של
  // אתמול, ולכן אלה שני התאריכים שמוצגים.
  //
  // **ושורה שאין לה נתון אומרת "לא נרשמה" ואינה נעלמת**, לפי הכלל של v5.07: בכלי
  // עבודה, היעדר שורה אינו תשובה. **זו בדיוק השורה שתספר לרון שהבוקר לא יצא.**
  // v9.32: קריסות באפליקציה ביום של הדוח. "לא נמדד" כשהקריאה נכשלה, ולא אפס.
  let crashes = null;
  try { crashes = crashSummary(await redisCmd(base, token, ["HGETALL", CRASH_CNT(day)])); } catch (e) { crashes = null; }
  const crashTxt = crashes == null ? "לא נמדד"
    : crashes.total === 0 ? "0"
    : `${crashes.total.toLocaleString()} <span style="color:#8a8a90;font-weight:400">(${Object.entries(crashes.byV).sort((a, b) => b[1] - a[1]).map(([v, n]) => `v${v}: ${n}`).join(", ")})</span>`;
  const pushLog = async (d) => { try { return (await redisCmd(base, token, ["HGETALL", `push:log:${d}`])) || []; } catch (e) { return []; } };
  const flatten = (arr) => { const o = {}; if (Array.isArray(arr)) for (let i = 0; i < arr.length; i += 2) o[arr[i]] = arr[i + 1]; else Object.assign(o, arr || {}); return o; };
  const todayLog = flatten(await pushLog(israelDay(0)));
  const nightLog = flatten(await pushLog(day));
  const readStamp = (raw) => { try { return JSON.parse(raw); } catch (e) { return null; } };
  const pushLine = (raw) => {
    const v = readStamp(raw);
    if (!v) return `<span style="color:#C0392B">לא נרשמה</span>`;
    const bad = v.failed ? ` · <span style="color:#C0392B">נכשלו ${v.failed}</span>` : " · נכשלו 0";
    return `נשלחו ${Number(v.sent || 0).toLocaleString()}${bad} · דילגו ${Number(v.quiet || 0).toLocaleString()} <span style="color:#8a8a90;font-weight:400">(${v.at || "?"})</span>`;
  };
  const eveningKeys = Object.keys(nightLog).filter((k) => k.indexOf("evening") === 0).sort();

  // ===== בנשים ולא במכשירים, ומול מי שהייתה אמורה לקבל. v7.37 =====
  //
  // **רון, 23 בספטמבר 2026: "אני רוצה לדעת כמה קיבלו וכמה לא קיבלו מאלה שאמורות לקבל,
  // לא מאלה שלא אמורות לקבל."** השורה של v7.30 ספרה מכשירים, לא הציגה מכשירים שנזרקו,
  // ולא ידעה בכלל על מי שלא אישרה התראות. החישוב ב-api/_pushaudit.js.
  //
  // **כל כשל כאן חוזר לשורה הישנה**, ולא מעלים אותה. הגיליון שלא נקרא, או בוקר שעוד אין
  // לו רישום לפי אישה, מציגים את מה שהיה עד היום ולצידו "לא נמדד".
  let auditIn = null;
  try {
    const csvUrl = process.env.ACCESS_SHEET_CSV_URL;
    if (csvUrl) auditIn = await loadAuditInputs({ redisCmd, base, token, loadSheet, csvUrl });
  } catch (e) { console.warn("push audit: sheet not read:", String(e)); }
  const auditOf = async (kind, date) => {
    const quietProbe = auditPush({ kind, date, women: [], who: {} });
    if (quietProbe.quiet) return { quiet: true };
    if (!auditIn) return null;
    const who = await loadWho({ redisCmd, base, token, date, kind });
    if (!who) return null;
    return auditPush({ kind, date, ...auditIn, who });
  };
  const morningAudit = await auditOf("morning", israelDay(0));
  const eveningAudit = await auditOf("evening", day);

  const RED = (x) => `<span style="color:#C0392B">${x}</span>`;
  const GRAY = (x) => `<span style="color:#8a8a90;font-weight:400">${x}</span>`;
  const n = (x) => Number(x || 0).toLocaleString();
  const sub = (label, value) => `<tr><td style="padding:3px 16px 3px 0;color:#8a8a90;font-size:14px">${label}</td><td style="padding:3px 0;text-align:left;color:#1f1f24;font-size:14px">${value}</td></tr>`;
  const pushBlock = (title, at, a, fallback) => {
    const head = `<tr><td style="padding:10px 0 3px;color:#1f1f24;font-size:15px;font-weight:700">${title}</td><td style="padding:10px 0 3px;text-align:left">${at ? GRAY(`(${at})`) : ""}</td></tr>`;
    if (a && a.quiet) return head + row("", GRAY("שבת או חג, לא נשלחות התראות"));
    if (!a) return head + row("", fallback + (fallback.indexOf("לא נרשמה") === -1 ? " " + GRAY("· מול הגיליון: לא נמדד") : ""));
    const miss = a.should - a.got;
    return head
      + row("אמורות לקבל", `${n(a.should)} נשים`)
      + row("קיבלו", n(a.got))
      + row("לא קיבלו", n(miss))
      + sub("לא אישרו התראות", n(a.noSub))
      + sub("הסירו את האפליקציה או כיבו התראות", n(a.pruned))
      + sub("תקלה בשליחה", a.failed ? RED(n(a.failed)) : "0")
      + (a.missed ? sub("יש לה התראות ולא נשלח אליה", RED(n(a.missed))) : "")
      + (a.done != null && title.indexOf("ערב") !== -1 ? sub("השלימו את היום לפני התזכורת, ולכן לא נשלח להן", n(a.done)) : "");
  };
  const stampAt = (raw) => { const v = readStamp(raw); return v && v.at ? v.at : ""; };
  const eveningAt = eveningKeys.map((k) => stampAt(nightLog[k])).filter(Boolean).join(", ");
  const eveningFallback = eveningKeys.length
    ? eveningKeys.map((k) => `שעה ${k.replace("evening:", "").replace(/-/g, " ו-")}: ${pushLine(nightLog[k])}`).join("<br>")
    : RED("לא נרשמה");

  const row = (label, value) => `<tr><td style="padding:7px 0;color:#6b6b72;font-size:15px">${label}</td><td style="padding:7px 0;text-align:left;font-weight:600;color:#1f1f24;font-size:15px">${value}</td></tr>`;
  const html = `<div dir="rtl" style="font-family:Arial,Helvetica,sans-serif;max-width:480px;margin:0 auto;padding:18px;color:#1f1f24">
    <h2 style="margin:0 0 2px;color:#D45D79;font-size:20px">דוח שימוש יומי · MyPrime</h2>
    <div style="color:#8a8a90;font-size:14px;margin-bottom:14px">ניתוחי ה-AI מתאריך ${day}</div>
    <table style="width:100%;border-collapse:collapse">
      ${row("סך ניתוחי AI", calls.toLocaleString())}
      ${row("מתוכם צילומי ארוחה", photos.toLocaleString())}
      ${row("נשים פעילות (שהשתמשו ב-AI)", activeUsers.toLocaleString())}
      ${row("ממוצע ניתוחים לאישה", f1(avg))}
      ${row("מקסימום לאישה", maxU.toLocaleString())}
      ${row(`הגיעו למכסה (${limit})`, hitLimit.toLocaleString())}
      <tr><td colspan="2" style="border-top:1px solid #eee;padding-top:6px"></td></tr>
      ${row("טוקנים (קלט)", inTok.toLocaleString())}
      ${row("טוקנים של הנחיות, במחיר מוזל", cReadTok.toLocaleString())}
      ${row("טוקנים של הנחיות, שמירה", cWriteTok.toLocaleString())}
      ${row("טוקנים (פלט)", outTok.toLocaleString())}
      ${row("עלות מוערכת", `₪${f2(nis)} <span style="color:#8a8a90;font-weight:400">($${f2(usd)})</span>`)}
      ${row("עלות מוערכת לאישה", `₪${f2(nisPerUser)}`)}
      ${row("נחסך מההנחיות השמורות", `₪${f2(cacheNis)}`)}
      ${row("נחסך מתשובות חוזרות (קריאות)", `${cacheHits.toLocaleString()} ≈ ₪${f2(savedNis)}`)}
      <tr><td colspan="2" style="border-top:1px solid #eee;padding-top:6px"></td></tr>
      ${row("נשים עם שני מכשירים ביממה", `${twoDeviceEmails.toLocaleString()} <span style="color:#8a8a90;font-weight:400">מתוך ${trackedEmails.toLocaleString()}</span>`)}
      ${row("מיילים עם 3 מכשירים או יותר", `${sharedEmails.toLocaleString()} <span style="color:#8a8a90;font-weight:400">מתוך ${trackedEmails.toLocaleString()}</span>`)}
      ${row("קריסות באפליקציה", crashTxt)}
      <tr><td colspan="2" style="border-top:1px solid #eee;padding-top:6px"></td></tr>
      <tr><td colspan="2" style="padding:4px 0 2px;color:#1f1f24;font-size:15px;font-weight:700">התראות</td></tr>
      ${pushBlock(`תוכן בוקר · היום ${israelDay(0)}`, stampAt(todayLog.morning), morningAudit, pushLine(todayLog.morning))}
      ${pushBlock(`תזכורת ערב · ${day === israelDay(1) ? "אתמול " : ""}${day}`, eveningAt, eveningAudit, eveningFallback)}
    </table>
    <div style="color:#a0a0a6;font-size:12px;margin-top:10px;line-height:1.6">בהתראות נספרות נשים ולא מכשירים. "אמורות לקבל" הן נשים באפליקציה החדשה, בימים שבהם ההתראה הזאת נשלחת להן, שלא ביטלו ואינן בהקפאה. אישה שקיבלה בלפחות מכשיר אחד נספרת כמי שקיבלה. "לא אישרו התראות" כולל גם מי שכיבתה אותן או הסירה את האפליקציה בימים קודמים.</div>
    <div style="color:#a0a0a6;font-size:12px;margin-top:14px;line-height:1.6">העלות מחושבת מהטוקנים בפועל לפי מחירי Sonnet ($${priceIn}/$${priceOut} למיליון, שער ${usdNis}). טוקנים של הנחיות שמורות מחויבים ב-10% מהקלט בקריאה וב-125% בשמירה. הערכה - לנתון הרשמי ראה את עמוד ה-Usage בקונסול.</div>
  </div>`;

  const RESEND = process.env.RESEND_API_KEY;
  const summary = { ok: true, day, pushAudit: { morning: morningAudit, evening: eveningAudit }, push: { morning: readStamp(todayLog.morning), evening: eveningKeys.map((k) => ({ hours: k.replace("evening:", ""), ...(readStamp(nightLog[k]) || {}) })) }, calls, photos, cacheHits, activeUsers, avg: f1(avg), maxU, hitLimit, inTok, outTok, cReadTok, cWriteTok, usd: f2(usd), nis: f2(nis), savedNis: f2(savedNis), cacheNis: f2(cacheNis), sharedEmails, twoDeviceEmails, trackedEmails };
  if (!RESEND) return res.status(200).json({ ...summary, emailed: false, reason: "no RESEND_API_KEY (preview only)" });

  const to = process.env.REPORT_TO || "Ron@myprime.co.il";
  const from = process.env.REPORT_FROM || "MyPrime <onboarding@resend.dev>";
  try {
    const er = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${RESEND}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to, subject: `MyPrime · דוח שימוש AI · ${day}`, html }),
    });
    const ed = await er.json().catch(() => ({}));
    if (!er.ok) return res.status(200).json({ ...summary, emailed: false, resend_status: er.status, resend: ed });
    return res.status(200).json({ ...summary, emailed: true, id: ed && ed.id });
  } catch (e) {
    return res.status(200).json({ ...summary, emailed: false, error: String(e) });
  }
}
