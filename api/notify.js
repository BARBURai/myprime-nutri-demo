// Daily Web Push, two jobs from one function:
//   Anyone who already finished today's tasks gets a congratulation instead of the reminder,
//   at the same hour: api/usage.js sets trk:<day>:<email> the moment the day is marked
//   complete, and that flag expires by itself the next day.
//   evening (default) - the hour each woman chose, 19:00 to 22:00, "did you fill the diary
//     today?", same text for everyone, on programme days 3 to 70. On the eve of Shabbat or of
//     a festival it goes out two hours before candle lighting instead, the same hour for
//     everyone, and on the eve of a festival it carries one extra line saying no reminders
//     will come during the festival.
// Neither one ever fires on a quiet day: Saturday, or a festival. See api/_hebcal.js.
//   morning (?kind=morning) - 07:00 Asia/Jerusalem, "new content today", and for a woman who
//     was not in the app yesterday one extra line inviting her to catch up.
// Triggered by Vercel cron (sends Authorization: Bearer <CRON_SECRET>) OR an external cron (?secret=<NOTIFY_SECRET>).
// Reads all subscriptions from Redis HASH `push:subs`, sends a push to each, prunes dead ones (404/410).
// Vercel runs a scheduled job somewhere INSIDE its hour, not on the hour, so demanding an
// exact hour meant a late run sent nothing at all that day. Each job therefore accepts a
// two-hour window and claims a once-per-day marker in Redis, so a late run still delivers
// and two runs can never both send. ?force=1 bypasses both, for manual testing, and
// ?only=<email> sends to that woman's devices alone - without it a manual run reaches
// every registered phone.
//   Env: UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN, VAPID_PUBLIC, VAPID_PRIVATE, VAPID_SUBJECT, CRON_SECRET, NOTIFY_SECRET
import webpush from "web-push";
import { isQuietDay, isErev, isErevYomTov, wasYomTov, erevHour } from "./_hebcal.js";
import { whoKey, WHO_TTL } from "./_pushaudit.js";
import { SUB_HASH, subOpen, recPlan, parseRec as parseSubRec } from "./_sub.js";
import { CONT_END_KEY, contPushDay } from "./_endsync.js";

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

// Israel-local date, matching the activity flag written by api/access.js.
function israelDay(offsetDays) {
  const d = new Date(Date.now() - (offsetDays || 0) * 86400000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

// שעת ישראל, לרישום התוצאה בדוח. **מחושבת באותו אזור זמן כמו התאריך ולא ב-UTC**,
// כי מספר שנרשם ב-UTC נקרא כשעה אחרת לגמרי, וזו המלכודת של סעיף 20.
function israelClock() {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jerusalem", hour: "2-digit", minute: "2-digit" }).format(new Date());
}

// The windows each push is allowed to fire in, decided by Ron on 10 August 2026.
// The tracker opens on program day 3 (CHECKIN_UNLOCK = { week: 1, day: 3 } in src/App.jsx),
// so before that the card does not exist and there is nothing to fill in.
const TRACKER_DAYS = { first: 3, last: 70 };
const CONTENT_DAYS = { first: 1, last: 69 };

// A quiet day silences BOTH pushes for everyone, whatever day of the programme she is on:
// Saturday, as it always was, and now the festivals too. This is checked before the start
// date is, so a registration with no start date is quiet on those days as well. The rule
// itself lives in api/_hebcal.js, which works the dates out from the Hebrew calendar rather
// than from a list somebody has to remember to extend every year.

// Each woman picks the hour her evening reminder lands, from a short fixed list, in
// profile > העדפות אפליקציה. A subscription written before this existed carries no hour
// and stays on 19:00, exactly as it was.
//
// The eve of Shabbat or of a festival overrides every choice, and it is no longer the flat
// 18:00 it used to be. That hour was chosen to land before Shabbat came in and only ever did
// so in summer: in December candles are lit around 16:10 in Tel Aviv, so the 18:00 reminder
// reached her well inside Shabbat, every week, for the whole winter. It is now two hours
// before candle lighting, which is 17:00 in midsummer and 14:00 in midwinter.
const REMINDER_HOURS = [19, 20, 21, 22];
const DEFAULT_HOUR = 19;
function reminderHourOf(rec, today) {
  const e = erevHour(today);
  if (e != null) return e;
  const h = Number(rec && rec.hour);
  return REMINDER_HOURS.includes(h) ? h : DEFAULT_HOUR;
}
// Which groups a run starting at Jerusalem hour h may serve: its own, plus the previous
// hour's as a second chance. A scheduled job starts somewhere inside its hour, so a run that
// slips past the hour would otherwise deliver nothing at all that day. On the eve of Shabbat
// or a festival there is only one group, the computed hour, shared by everyone.
function groupsForHour(h, today) {
  const e = erevHour(today);
  if (e != null) return (h === e || h === e + 1) ? [e] : [];
  return [h, h - 1].filter((g) => REMINDER_HOURS.includes(g));
}

// Day number within the program, day 1 being her start Sunday.
function programDayNumber(startDate, onDate) {
  return Math.floor((new Date(onDate) - new Date(startDate)) / 86400000) + 1;
}

// Does she have new content today? Nothing new opens on a quiet day, and from day 70 on
// everything already unlocked simply stays available. On those days the morning push says
// nothing at all, because a headline promising new content would be false.
function hasNewContent(startDate, today) {
  if (isQuietDay(today)) return false;
  if (!startDate) return true; // unknown start date: send rather than go silent
  const day = programDayNumber(startDate, today);
  return day >= CONTENT_DAYS.first && day <= CONTENT_DAYS.last;
}

// Does she have a tracker to fill in tonight? Reported by a participant on week 1 day 2:
// the evening push asked whether she had filled in her daily report while the tracker had
// not opened yet, so the question had no answer and no screen behind it.
function hasTracker(startDate, today) {
  if (isQuietDay(today)) return false;
  if (!startDate) return true; // unknown start date: send rather than go silent
  const day = programDayNumber(startDate, today);
  return day >= TRACKER_DAYS.first && day <= TRACKER_DAYS.last;
}

export default async function handler(req, res) {
  const auth = req.headers.authorization || "";
  const cronOk = process.env.CRON_SECRET && auth === `Bearer ${process.env.CRON_SECRET}`;
  const secretOk = process.env.NOTIFY_SECRET && req.query && req.query.secret === process.env.NOTIFY_SECRET;
  if (!cronOk && !secretOk) return res.status(401).json({ ok: false, reason: "unauthorized" });

  if (req.query && req.query.kind === "cont") return contPush(req, res);
  const force = req.query && (req.query.force === "1" || req.query.force === "true");
  const morning = !!(req.query && req.query.kind === "morning");
  // Manual runs are for seeing the message on your own phone. Left unset, everyone gets it.
  const only = String((req.query && req.query.only) || "").trim().toLowerCase();
  const kind = morning ? "morning" : "evening";
  const h = jerusalemHour();
  // Morning is one time for everyone and keeps the plain two-hour window. Evening is per
  // woman now, so instead of one window there are hour groups, and this run serves the
  // group due now plus the previous one. ?hour=22 forces a single group, for testing.
  const askedHour = Number((req.query && req.query.hour) || 0);
  const today = israelDay(0);
  let groups = morning ? [] : (askedHour ? [askedHour] : groupsForHour(h, today));
  if (morning && !force && (h < 7 || h > 8)) {
    return res.status(200).json({ ok: true, skipped: "outside 7:00-8:59 Jerusalem" });
  }
  if (!morning && !groups.length) {
    if (!force) return res.status(200).json({ ok: true, skipped: `no reminder group at ${h}:00 Jerusalem` });
    const e = erevHour(today);
    groups = e != null ? [e] : [...REMINDER_HOURS]; // a forced manual run reaches everyone
  }

  const RU = process.env.UPSTASH_REDIS_REST_URL;
  const RT = process.env.UPSTASH_REDIS_REST_TOKEN;
  const PUB = process.env.VAPID_PUBLIC;
  const PRIV = process.env.VAPID_PRIVATE;
  if (!RU || !RT || !PUB || !PRIV) return res.status(200).json({ ok: false, reason: "not_configured" });

  // Claim before sending. SET NX succeeds for exactly one run, so the second cron in the
  // window finds the day taken and stops. The evening claims PER HOUR GROUP: with one claim
  // for the whole evening, the 19:00 run would take the day and nobody who chose 22:00
  // would ever be served.
  let serve = groups;
  if (!force) {
    if (morning) {
      try {
        const claimed = await redisCmd(RU, RT, ["SET", `push:sent:morning:${israelDay(0)}`, "1", "NX", "EX", "172800"]);
        if (claimed !== "OK") return res.status(200).json({ ok: true, skipped: "already sent today (morning)" });
      } catch (e) { /* a Redis hiccup must not silence the day; better a rare duplicate */ }
    } else {
      const got = [];
      for (const g of groups) {
        try {
          const claimed = await redisCmd(RU, RT, ["SET", `push:sent:evening:${g}:${israelDay(0)}`, "1", "NX", "EX", "172800"]);
          if (claimed === "OK") got.push(g);
        } catch (e) { got.push(g); /* same rule: a hiccup must not silence the hour */ }
      }
      serve = got;
      if (!serve.length) return res.status(200).json({ ok: true, skipped: "already sent today (evening)" });
    }
  }

  webpush.setVapidDetails(process.env.VAPID_SUBJECT || "mailto:hello@myprime.co.il", PUB, PRIV);

  // On the eve of a festival the reminder says, once, that nothing will come during it. Only
  // on the eve of a festival: saying it every Friday would make a useful sentence into weekly
  // noise, and the women already know Saturday is quiet.
  const EVENING_BODY = "תזכורת קטנה 💜 מילאת היום את דוח המעקב היומי שלך?";
  const HOLIDAY_LINE = "בימי החג לא נשלח תזכורות. האפליקציה פתוחה אם את מעוניינת להיכנס, ואפשר גם להשלים לאחור בסיום החג.";
  const eveningPayload = JSON.stringify({
    title: "MyPrime מעקב",
    body: isErevYomTov(today) ? `${EVENING_BODY}\n\n${HOLIDAY_LINE}` : EVENING_BODY,
    url: "/",
    tag: "daily-diary",
  });
  const MORNING_TITLE = "תוכן יומי חדש באפליקציה 🎉";
  const MORNING_BODY = "קחי רגע לעצמך - זה הזמן שלך! ענת 🌺";
  // Only ever an invitation. It never claims she did nothing, so it does no harm on the
  // day the flag is wrong for some other reason.
  const CATCHUP_LINE = "אם לא הספקת להיכנס אתמול לאפליקציה, ממליצה לך למצוא כמה דקות ולהשלים את הימים החסרים 🙏";
  // The morning after a festival every woman gets the invitation, not only the ones we can
  // prove were away. After a festival the assumption is safe, the wording is conditional so
  // it never accuses, and it also covers the women whose activity flag we could not read.
  const HOLIDAY_CATCHUP = "אם לא הספקת להיכנס בחג, ממליצה לך למצוא כמה דקות ולהשלים את התכנים של ימי החג 🙏";
  const afterYomTov = wasYomTov(today);

  let raw;
  try {
    raw = await redisCmd(RU, RT, ["HGETALL", "push:subs"]);
  } catch (e) {
    return res.status(200).json({ ok: false, reason: "read_failed" });
  }

  const entries = [];
  if (Array.isArray(raw)) {
    for (let i = 0; i < raw.length; i += 2) entries.push([raw[i], raw[i + 1]]);
  }

  // Who was NOT in the app yesterday. One MGET for everyone rather than a round trip per
  // woman, which at 1,300 subscriptions is the difference between one call and 1,300.
  const wasActive = new Map();
  // Who already finished today's tasks. Asking a woman whether she filled the tracker after
  // she just filled it is noise, and noise is what makes her switch notifications off, which
  // costs her the reminders that do help. One MGET for everyone, same as above.
  const doneToday = new Set();
  if (!morning) {
    const emails = [...new Set(entries.map(([, v]) => { try { return (JSON.parse(v).email || "").trim().toLowerCase(); } catch (e) { return ""; } }).filter(Boolean))];
    if (emails.length) {
      try {
        const vals = await redisCmd(RU, RT, ["MGET", ...emails.map((e) => `trk:${today}:${e}`)]);
        emails.forEach((e, i) => { if (Array.isArray(vals) && vals[i]) doneToday.add(e); });
      } catch (e) { /* unknown: send the reminder rather than silence someone who needs it */ }
    }
  }
  if (morning) {
    const emails = [...new Set(entries.map(([, v]) => { try { return (JSON.parse(v).email || "").trim().toLowerCase(); } catch (e) { return ""; } }).filter(Boolean))];
    if (emails.length) {
      try {
        const y = israelDay(1);
        const vals = await redisCmd(RU, RT, ["MGET", ...emails.map((e) => `act:${y}:${e}`)]);
        emails.forEach((e, i) => wasActive.set(e, !!(Array.isArray(vals) && vals[i])));
      } catch (e) { /* unknown activity: send the plain message, never a wrong accusation */ }
    }
  }

  // Women on a freeze hear nothing at all, morning or evening. A reminder to fill a tracker
  // she cannot reach is the fastest way to make her switch notifications off for good. One
  // read of the office overrides for everyone, not one per woman.
  const frozen = new Set();
  try {
    const raw2 = await redisCmd(RU, RT, ["HGETALL", "admin:overrides"]);
    const flat = {};
    if (Array.isArray(raw2)) { for (let i = 0; i < raw2.length; i += 2) flat[raw2[i]] = raw2[i + 1]; }
    else if (raw2 && typeof raw2 === "object") Object.assign(flat, raw2);
    Object.keys(flat).forEach((em) => {
      let o = null;
      try { o = JSON.parse(flat[em]); } catch (e) { return; }
      if (o && o.blocked === "1") { frozen.add(em.toLowerCase()); return; }
      if (o && o.freeze && (!o.freeze.back || !o.freeze.week || today < o.freeze.back)) frozen.add(em.toLowerCase());
    });
  } catch (e) { /* unreadable: send as usual rather than silence everyone */ }

  // **מנויות חודשיות מקבלות תזכורת ערב גם אחרי יום 70, וגם בהקפאה.** החלטת רון, 12 באוקטובר
  // 2026: המנוי גובר על ביטול ועל הקפאה. קריאה אחת לכולן. **תקלה כאן משאירה את הכלל הרגיל**,
  // כלומר בדיוק מה שהיה נשלח בלי המנוי. v8.10, ראה api/_sub.js.
  const subbed = new Set();
  try {
    const raw3 = await redisCmd(RU, RT, ["HGETALL", SUB_HASH]);
    const flat3 = {};
    if (Array.isArray(raw3)) { for (let i = 0; i < raw3.length; i += 2) flat3[raw3[i]] = raw3[i + 1]; }
    else if (raw3 && typeof raw3 === "object") Object.assign(flat3, raw3);
    Object.keys(flat3).forEach((em) => { if (subOpen(parseSubRec(flat3[em]), today)) subbed.add(em.toLowerCase()); });
  } catch (e) { /* the usual rule stands */ }

  // Two phases on purpose: decide who gets what, then send. Deciding is pure and instant.
  // Sending is the slow part, and it used to happen one phone at a time inside this same loop:
  // one network round trip, wait, next. At 26 registered devices that was fine. At 350 it took
  // thirty seconds, which is exactly the timeout cron-job.org allows, and the morning job began
  // failing. Left alone it would have been disabled for repeated failures and the reminders
  // would have stopped without anyone noticing.
  const outbox = [];
  let quiet = 0;
  // מי לא קיבלה תזכורת ערב כי כבר השלימה את היום. **זה בכוונה, ולכן הדוח מוציא אותן
  // מהמכנה של מי שהייתה אמורה לקבל**, ולא סופר אותן כמי שפספסה. ראה api/_pushaudit.js.
  const doneSkip = [];
  for (const [endpoint, val] of entries) {
    let rec;
    try { rec = JSON.parse(val); } catch (e) { continue; }
    const sub = rec && rec.sub;
    if (!sub) continue;
    if (only && (rec.email || "").trim().toLowerCase() !== only) continue;

    let payload = eveningPayload;
    // A woman who already finished everything today gets nothing tonight. Asking her whether
    // she filled the tracker she just filled is noise, and the congratulation is not sent from
    // here: it is on the celebration screen inside the app, the moment she closes the day.
    // That reaches her at any hour, including long after this reminder has gone out, and it
    // reaches her even if she has notifications turned off.
    const isSub = !morning && subbed.has((rec.email || "").trim().toLowerCase());
    if (!isSub && frozen.has((rec.email || "").trim().toLowerCase())) { quiet++; continue; }
    if (!morning && doneToday.has((rec.email || "").trim().toLowerCase())) { quiet++; doneSkip.push(rec.email); continue; }
    if (!morning && !(isSub ? !isQuietDay(today) : hasTracker(rec.startDate, today))) { quiet++; continue; }
    if (!morning && !serve.includes(reminderHourOf(rec, today))) { quiet++; continue; }
    if (morning) {
      if (!hasNewContent(rec.startDate, today)) { quiet++; continue; }
      const email = (rec.email || "").trim().toLowerCase();
      // Only add the catch-up line when we positively know she was away. An unknown email
      // or a failed lookup gets the plain message.
      const away = email && wasActive.has(email) && wasActive.get(email) === false;
      const extra = afterYomTov ? HOLIDAY_CATCHUP : (away ? CATCHUP_LINE : "");
      payload = JSON.stringify({
        title: MORNING_TITLE,
        body: extra ? `${MORNING_BODY}\n\n${extra}` : MORNING_BODY,
        url: "/",
        tag: "daily-content",
      });
    }
    outbox.push({ endpoint, sub, payload, email: rec.email });
  }

  // ===== שליחה עם תקרת המתנה, בלי לחכות לקבוצה שלמה. v7.68 =====
  //
  // **נמדד ב-29.09.2026, מההיסטוריה של cron-job.org:** שליחה רגילה של כל הנשים לוקחת 5.5 עד 7
  // שניות (411, 286 ו-414 התראות), **והערב של אותו יום, עם 356, עבר את 30 השניות** ו-cron-job.org
  // הפסיק לחכות. כלומר לא מספר הנשים אלא שליחה אחת שנתקעה: **לא הייתה שום תקרת המתנה לשרתים של
  // גוגל ושל אפל**, והשליחה הלכה בקבוצות של 25 שכל אחת חיכתה לאיטית שבה.
  //
  // **שלושה שינויים, ושום דבר על מי מקבלת ומה כתוב:**
  // 1. תקרה של 10 שניות לכל התראה, **גם בספרייה וגם בטיימר משלנו**, כי זו של הספרייה חלה רק על
  //    חיבור שותק ולא על תשובה שמטפטפת.
  // 2. 25 במקביל כמו קודם, **אבל כל אחת יוצאת ברגע שמתפנה מקום**, ולכן איטית מעכבת רק את עצמה.
  // 3. **מי שנתקעה או שהחיבור שלה נפל מקבלת ניסיון שני אחד**, אחרי שכל השאר יצאו. תשובה מפורשת
  //    של השרת (404, 410 ושאר הקודים) אינה מנוסה שוב, כי היא אינה עיכוב.
  // המשתנה קיים לבדיקות בלבד, כדי שבדיקה של התראה תקועה לא תימשך 20 שניות. בוורסל הוא אינו מוגדר.
  const PUSH_TIMEOUT_MS = Number(process.env.PUSH_TIMEOUT_MS) || 10000;
  const CONCURRENCY = 25;
  const runStart = Date.now();
  let slowMs = 0;
  const pushOne = (x) => {
    const t0 = Date.now();
    let timer;
    const guard = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("push timeout")), PUSH_TIMEOUT_MS); });
    return Promise.race([webpush.sendNotification(x.sub, x.payload, { timeout: PUSH_TIMEOUT_MS }), guard])
      .finally(() => { clearTimeout(timer); const d = Date.now() - t0; if (d > slowMs) slowMs = d; });
  };
  const sendAll = async (items) => {
    const results = new Array(items.length);
    let next = 0;
    const worker = async () => {
      while (next < items.length) {
        const i = next++;
        try { results[i] = { status: "fulfilled", value: await pushOne(items[i]) }; }
        catch (e) { results[i] = { status: "rejected", reason: e }; }
      }
    };
    // allSettled, not all: one refused subscription must not abandon the others.
    await Promise.allSettled(Array.from({ length: Math.min(CONCURRENCY, items.length) }, worker));
    return results;
  };
  let sent = 0, failed = 0, retried = 0;
  const dead = [];
  const who = { sent: [], failed: [], pruned: [] };
  const first = await sendAll(outbox);
  const again = [];
  first.forEach((r, j) => { if (r.status === "rejected" && !(r.reason && r.reason.statusCode)) again.push(j); });
  const final = first.slice();
  if (again.length) {
    retried = again.length;
    const second = await sendAll(again.map((j) => outbox[j]));
    again.forEach((j, k) => { final[j] = second[k]; });
  }
  final.forEach((r, j) => {
    if (r.status === "fulfilled") { sent++; who.sent.push(outbox[j].email); return; }
    const code = r.reason && r.reason.statusCode;
    who[code === 404 || code === 410 ? "pruned" : "failed"].push(outbox[j].email);
    // 404 and 410 mean the browser threw the subscription away: the app was uninstalled, or
    // notifications were turned off. Anything else is this run's problem, not hers, so the
    // subscription stays and is tried again tomorrow.
    if (code === 404 || code === 410) dead.push(outbox[j].endpoint);
    else failed++;
  });
  const sendMs = Date.now() - runStart;

  // One Redis call per hundred dead subscriptions instead of one per phone. This used to sit
  // inside the send loop, so a morning with many uninstalls paid for a round trip each time.
  let pruned = 0;
  for (let i = 0; i < dead.length; i += 100) {
    const chunk = dead.slice(i, i + 100);
    try { await redisCmd(RU, RT, ["HDEL", "push:subs", ...chunk]); pruned += chunk.length; } catch (e) {}
  }

  // ===== רישום התוצאה, v7.30 =====
  //
  // **עד כאן שום דבר לא נרשם.** הפונקציה ספרה לעצמה כמה נשלחו וכמה נכשלו, החזירה את
  // המספר בתשובה, **והתשובה נזרקה.** וורסל אינה שומרת גוף תשובה, ולכן לשאלה "האם כל
  // הנשים קיבלו את הודעת הבוקר" **לא הייתה תשובה בשום מקום, לאף אחד.**
  //
  // זה נכתב עכשיו לרשומה יומית אחת, ו-`api/usage-report.js` מציג אותה בדוח הבוקר של רון.
  // **המפתח מכיל את השעה**, כדי שהערב, שרץ בכמה קבוצות, לא ידרוס את עצמו.
  //
  // **נכשל לצד הפתוח:** רישום שלא נכתב אינו משנה דבר לאף אישה, וההתראות כבר יצאו.
  // **והכתיבה מחכה לתשובה ואינה נשארת ברקע**, כי בוורסל עבודה שנשארת ברקע נקטעת,
  // וזה בדיוק הבאג של v6.17.
  const stamp = { sent, failed, pruned, quiet, total: entries.length, outbox: outbox.length, at: israelClock(), ms: sendMs, slowMs, retried };
  try {
    await redisCmd(RU, RT, ["HSET", `push:log:${israelDay(0)}`, morning ? "morning" : `evening:${serve.join("-")}`, JSON.stringify(stamp)]);
    await redisCmd(RU, RT, ["EXPIRE", `push:log:${israelDay(0)}`, 1209600]); // שבועיים
  } catch (e) { console.warn("push log write failed:", String(e)); }

  // ===== מי קיבלה, לפי מייל. v7.37 =====
  //
  // **המספרים שמעל הם של מכשירים**, ואישה עם טלפון ומחשב נספרת בהם פעמיים. כאן נרשם מי
  // קיבלה, מי נכשלה ומי שהמכשיר שלה נזרק, **לפי אישה**, והדוח של הבוקר מצליב את זה מול
  // הגיליון כדי לומר כמה היו אמורות לקבל וכמה לא קיבלו. ראה api/_pushaudit.js.
  //
  // **רץ אחרי שכל ההתראות כבר יצאו**, ולכן אינו יכול לעכב אף אחת. **ונכשל בשקט**: רישום
  // שלא נכתב פירושו שורה של "לא נמדד" בדוח, ולא שום דבר אצל אישה.
  // **והרצה ידנית לטלפון אחד אינה נרשמת**, כדי שבדיקה של רון לא תיראה בדוח כשליחה אמיתית.
  if (!only) {
    const whoDay = israelDay(0);
    const lists = { ...who, done: doneSkip };
    for (const status of Object.keys(lists)) {
      const emails = [...new Set(lists[status].map((e) => String(e || "").trim().toLowerCase()).filter(Boolean))];
      if (!emails.length) continue;
      try {
        await redisCmd(RU, RT, ["SADD", whoKey(whoDay, kind, status), ...emails]);
        await redisCmd(RU, RT, ["EXPIRE", whoKey(whoDay, kind, status), WHO_TTL]);
      } catch (e) { console.warn("push who write failed:", String(e)); }
    }
  }

  return res.status(200).json({ ok: true, kind: morning ? "morning" : "evening", hours: morning ? null : serve, sent, pruned, failed, quiet, total: entries.length });
}

// ===== התראת מסלולי ההמשך, ביום החול האחרון של הגישה. v9.11 =====
//
// רון, 07.12.2026: "זה צריך להיות משהו שגורם ללחיצה". הנוסח שאושר, בלי חתימה של ענת כי היא
// לא כתבה אותו (CLAUDE.md סעיף 8), ובלי מחיר, שמחכה לה בתוך האפליקציה. **ההקשה פותחת את מסך
// ההצעה** (`/?offer=1`), ולא רק את המסך הראשי.
//
// **מי:** יום הגישה האחרון שלה ב-`push:contend` (נכתב בכל שעה מ-`?endsync`, ראה
// `api/_endsync.js`), והיום הוא היום שבו ההתראה יוצאת לפיו (`contPushDay`): היום האחרון, ואם
// הוא שבת או חג, היום הקודם. **לא למנויה, לא בהקפאה, ופעם אחת לכל תאריך סוף**
// (`push:cont:done`, מייל לתאריך). רשימה שלא נקראה: לא נשלח כלום, כי זו התראת מכירה ולא
// תזכורת שהיא צריכה.
//
// **מתי:** cron של וורסל `5 10 * * *`, כלומר 12:05 בחורף ו-13:05 בקיץ, וחלון של 12:00 עד 14:59.
export const CONT_TITLE = "עשית דרך מדהימה 💜";
export const CONT_BODY = "ההטבה למסיימות התוכנית מחכה לך באפליקציה";
const CONT_DONE_KEY = "push:cont:done";
// v9.14, החלטת רון: גם מי שיש לה חבילת חצי שנה מקבלת התראה ביום החול האחרון שלה, עם נוסח
// משלה ואותה הקשה למסך ההצעה. החבילה אינה מתחדשת מעצמה. "מחר" נכון רק כשהיום האחרון הוא
// שבת או חג; ביום האחרון עצמו "היום", ובחג של יומיים התאריך.
export const RENEW_TITLE = "ההרגלים שבנית מחכים לך 💜";
export function renewBody(until, cday) {
  const p = (n) => String(n).padStart(2, "0");
  const next = new Date(Date.parse(cday + "T12:00:00Z") + 86400000).toISOString().slice(0, 10);
  const when = until === cday ? "היום" : until === next ? "מחר" : `ב-${until.slice(8, 10)}.${until.slice(5, 7)}`;
  return `הגישה שלך מסתיימת ${when}. חידוש בלחיצה אחת באפליקציה`;
}

async function contPush(req, res) {
  const force = req.query.force === "1" || req.query.force === "true";
  const only = String(req.query.only || "").trim().toLowerCase();
  const h = jerusalemHour();
  const cday = israelDay(0);
  if (!force && (h < 12 || h > 14)) return res.status(200).json({ ok: true, skipped: "outside 12:00-14:59 Jerusalem" });
  if (isQuietDay(cday)) return res.status(200).json({ ok: true, skipped: "quiet day" });
  const RU = process.env.UPSTASH_REDIS_REST_URL;
  const RT = process.env.UPSTASH_REDIS_REST_TOKEN;
  const PUB = process.env.VAPID_PUBLIC;
  const PRIV = process.env.VAPID_PRIVATE;
  if (!RU || !RT || !PUB || !PRIV) return res.status(200).json({ ok: false, reason: "not_configured" });
  if (!force) {
    try {
      const claimed = await redisCmd(RU, RT, ["SET", `push:sent:cont:${cday}`, "1", "NX", "EX", "172800"]);
      if (claimed !== "OK") return res.status(200).json({ ok: true, skipped: "already sent cday (cont)" });
    } catch (e) { /* a Redis hiccup: the once-per-woman mark below still prevents doubles */ }
  }
  const asMap = (raw) => {
    const o = {};
    if (Array.isArray(raw)) { for (let i = 0; i < raw.length; i += 2) o[raw[i]] = raw[i + 1]; }
    else if (raw && typeof raw === "object") Object.assign(o, raw);
    return o;
  };
  let ends, subsRaw, done;
  try {
    ends = asMap(await redisCmd(RU, RT, ["HGETALL", CONT_END_KEY]));
    subsRaw = await redisCmd(RU, RT, ["HGETALL", "push:subs"]);
    done = asMap(await redisCmd(RU, RT, ["HGETALL", CONT_DONE_KEY]));
  } catch (e) { return res.status(200).json({ ok: false, reason: "read_failed" }); }
  // מנויה שקנתה מאז הריצה השעתית האחרונה: נבדקת שוב כאן, לפני השליחה.
  const subbed = new Set();
  const halfEnds = {};
  try {
    const flat = asMap(await redisCmd(RU, RT, ["HGETALL", SUB_HASH]));
    Object.keys(flat).forEach((em) => {
      const r = parseSubRec(flat[em]);
      if (!subOpen(r, cday)) return;
      subbed.add(em.toLowerCase());
      if (recPlan(r) === "half") halfEnds[em.toLowerCase()] = r.paidUntil;
    });
  } catch (e) { return res.status(200).json({ ok: false, reason: "read_failed" }); }

  const payload = JSON.stringify({ title: CONT_TITLE, body: CONT_BODY, url: "/?offer=1", tag: "cont-offer" });
  const subs = asMap(subsRaw);
  const outbox = [];
  const due = new Set();
  for (const endpoint of Object.keys(subs)) {
    let rec;
    try { rec = JSON.parse(subs[endpoint]); } catch (e) { continue; }
    const email = String((rec && rec.email) || "").trim().toLowerCase();
    if (!rec || !rec.sub || !email) continue;
    if (only && email !== only) continue;
    const renew = !!halfEnds[email];
    const until = renew ? halfEnds[email] : ends[email];
    if (!until) continue;
    if (!force && contPushDay(until, isQuietDay) !== cday) continue;
    if (!renew && subbed.has(email)) continue;
    if (!force && done[email] === until) continue;
    due.add(email);
    const body = renew ? JSON.stringify({ title: RENEW_TITLE, body: renewBody(until, cday), url: "/?offer=1", tag: "cont-offer" }) : payload;
    outbox.push({ endpoint, sub: rec.sub, payload: body, email, until });
  }
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || "mailto:hello@myprime.co.il", PUB, PRIV);
  const TIMEOUT = Number(process.env.PUSH_TIMEOUT_MS) || 10000;
  let sent = 0, failed = 0;
  const got = {};
  const dead = [];
  for (let i = 0; i < outbox.length; i += 25) {
    const batch = outbox.slice(i, i + 25);
    const rs = await Promise.allSettled(batch.map((x) => {
      let t;
      const guard = new Promise((_, rej) => { t = setTimeout(() => rej(new Error("push timeout")), TIMEOUT); });
      return Promise.race([webpush.sendNotification(x.sub, x.payload, { timeout: TIMEOUT }), guard]).finally(() => clearTimeout(t));
    }));
    rs.forEach((r, j) => {
      const x = batch[j];
      if (r.status === "fulfilled") { sent++; got[x.email] = x.until; return; }
      const code = r.reason && r.reason.statusCode;
      if (code === 404 || code === 410) dead.push(x.endpoint); else failed++;
    });
  }
  // פעם אחת לכל תאריך סוף, ורק למי שהגיעה אליה לפחות במכשיר אחד. ריצה ידנית לטלפון אחד אינה נרשמת.
  const pairs = Object.entries(got).flat();
  if (pairs.length && !only) { try { await redisCmd(RU, RT, ["HSET", CONT_DONE_KEY, ...pairs]); } catch (e) {} }
  for (let i = 0; i < dead.length; i += 100) {
    try { await redisCmd(RU, RT, ["HDEL", "push:subs", ...dead.slice(i, i + 100)]); } catch (e) {}
  }
  const stamp = { women: due.size, reached: Object.keys(got).length, sent, failed, pruned: dead.length, at: israelClock() };
  if (!only) {
    try {
      await redisCmd(RU, RT, ["HSET", `push:log:${cday}`, "cont", JSON.stringify(stamp)]);
      await redisCmd(RU, RT, ["EXPIRE", `push:log:${cday}`, 1209600]);
    } catch (e) {}
  }
  return res.status(200).json({ ok: true, kind: "cont", ...stamp });
}
