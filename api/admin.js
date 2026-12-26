// Admin screen data, for the office. Served to public/admin.html.
//
// Read side: the registration sheet, filtered down to the fields the office actually uses.
// Write side: NOTHING is written back into that sheet. It is the file ManyChat works from
// and the one the gate reads for every woman, and a bad write there would take out WhatsApp
// automation and access at once. Instead a clerk's change is stored here, in a Redis HASH,
// and api/access.js prefers it over the sheet. The screen always shows both values, so a
// manual change is visible rather than hidden.
//
//   admin:overrides  field = email, value = JSON({ until, group, glow, by, at, log[] })
//   admin:seen       field = email, value = "YYYY-MM-DD" of her last app open
//   admin:usage      field = email, value = JSON from api/usage.js (counts only)
//   admin:manual     field = email, value = JSON({ first, last, phone, group, start, ... })
//                    Women the office entered by hand, and women whose row in the file
//                    carries no address until a clerk supplies one. The file always wins:
//                    the moment its export carries her, this record stops being consulted.
//
// GET  /api/admin?key=<ADMIN_KEY>              -> { ok, women[], headers, today }
// POST /api/admin?key=<ADMIN_KEY>              -> { email, until, by }   ("" clears it)

import { capLog, LOG_OLD } from "./_logarch.js";
import { gzipSync } from "node:zlib";
import webpush from "web-push";
import { decideAccess } from "./_product.js";
import { loadSheet, israelDay, accessEnd, ymd, fetchSheetText, parseCsvLine, cachedSheetText, sheetFromText, sheetFromServer } from "./_sheet.js";
import { KB } from "./_kb.js";
import { oldAppEmails, APPOLD_KEY } from "./_appemails.js";
import { DAILY_LIMIT, PHOTO_LIMIT } from "./ai.js";
import { ingest as mcIngest, secretOk as mcSecretOk, status as mcStatus, importSheet as mcImportSheet, MC_SLIM, ADMIN_REV, bumpRev, scanHash, setName as mcSetName, tracks as mcTracks } from "./_mcsync.js";
import { readXlsx } from "./_xlsx.js";
import { parseKey, driveDownload } from "./_gdrive.js";
import { excelIndex, targets as nameTargets, run as nameRun, mailHtml as nameMail, CAP as NAME_CAP } from "./_namefix.js";
import { REF_BONUS, REF_BY, REF_MINE, REF_CODE, REF_CREDIT, PROMO_NOV26, PROMO_NY27, PROMO360_KEY, refCharge, refKeyOk, promoChargeAll, refLink, promo360Charge, PROMO360_START, PROMO360_MONTHS } from "./_ref.js";
import { recordPurchase, paidUnregistered, payWatch } from "./_paywatch.js";
import { HIST_KEY, histAdd } from "./_mcsync.js";
// v8.71: קנייה שדף התשלום מדווח נרשמת ביומן שלה. פעם אחת לכל מספר הזמנה, ותקלה נבלעת.
async function histBuy(body, product, rp) {
  try {
    const b = body && typeof body === "object" ? body : {};
    const email = cleanEmail(b.email);
    if (!email) return;
    const order = String(b.orderId || b.order || "").slice(0, 80);
    await histAdd(rp, email, [{ by: "דף התשלום", field: "buy", to: product, ...(order ? { order } : {}) }]);
  } catch (e) { /* היומן לעולם אינו מכשיל קנייה */ }
}
import { giftEvent, giftRetry, GIFT_TAG, GIFT_DATE_FIELD } from "./_gift.js";
import { addDaysYmd } from "./_product.js";
import { addMonthsYmd } from "./_product.js";
import { SUB_HASH, SUB_PLAN_TAG_IDS, SUB_CANCEL_TAG, SUB_DECLINE_TAG, SUB_UNTIL_FIELD, SUB_NEXT_FIELD_ID, SUB_UNTIL_FIELD_ID, handleEvent as subEvent, SUB_PHOTO_LIMIT, secretOk as subSecretOk, handleCharge as subCharge, sweep as subSweep, cancelSub, selfCancel, addMonthIso as subAddMonth, payRecurringUrl, parseRec as parseSubRec, subStatus, subPhotoKey, recPlan, shifted as subShifted } from "./_sub.js";
import { fetchPayments } from "./_payments.js";
import { readPings } from "./_pings.js";
import { loadTargets, summary as announceSummary, sendAll as announceSend, announceLock, ANNOUNCE_TAG, ANNOUNCE_LOG, isQuietDay as announceQuiet } from "./_announce.js";
import { cleanEmail } from "./_email.js";
import { endSync, endTargets, END_SENT_KEY, MC_END_FIELD, APP_TAG, contPushTargets, CONT_END_KEY } from "./_endsync.js";
import { instTargets, instSync, usageStandalone, INST_KEY, INST_SENT_KEY, INST_FIELD_NAME } from "./_instsync.js";
import { validEv as contValidEv, recordEv as contRecord, contStats, day70List, addDay70 } from "./_contev.js";
import { validCrash, recordCrash } from "./_crash.js";
import { reconTargets, reconRun, reconHtml, noMailList, RECON_FOUND, RECON_DAY, RECON_LAST, RECON_CAP, RECON_NOMAIL } from "./_mcrecon.js";

async function redis(base, token, ...args) {
  const r = await fetch(`${base}/${args.map(encodeURIComponent).join("/")}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!r.ok) throw new Error("redis " + r.status);
  return (await r.json()).result;
}

// pipeline של Upstash: כמה פקודות בפנייה אחת. v9.12, למוני מסלולי ההמשך.
async function redisPipe(base, token, cmds) {
  const r = await fetch(`${base}/pipeline`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(cmds.map((c) => c.map(String))) });
  if (!r.ok) throw new Error("redis " + r.status);
  return r.json();
}

async function redisPost(base, token, cmd) {
  const r = await fetch(base, { method: "POST", headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(cmd) });
  if (!r.ok) throw new Error("redis " + r.status);
  const d = await r.json();
  // Upstash עונה על פקודה שנכשלה ב-200 עם error בפנים. זה מה שנקרא בטעות כ"אין שורות" ב-v7.84.
  if (d && d.error) throw new Error("redis " + d.error);
  return d.result;
}

// ===== מסך הניהול מהשרת. v7.95 =====
//
// **רון, 10.10.2026: "למה לא לעבור לשרת בלי הגיליון בכלל".** אישה שמניצ'ט שלח עליה נכנסת
// לאפליקציה תוך שניות, ובמסך היא הופיעה רק אחרי שהגיליון התעדכן. וכשהעותק המשותף של
// הגיליון ריק, המסך חיכה לגוגל, ובספטמבר נמדדו שם 14 עד 19 שניות.
//
// **הרשימה נבנית מ-mc:slim**, באותה פונקציה בדיוק שבונה אותה מהגיליון (`sheetFromServer`).
// **הגיליון נכנס רק כשהוא כבר מוכן** (`cachedSheetText`), ורק בשביל מה שקיים בו לבדו:
// שורות בלי מייל, שורות כפולות, ומי שאין לה טלפון ולכן אינה יכולה להיות בשרת. מה שחושב
// ממנו נשמר ב-admin:sheetsnap, כדי שדקה בלי עותק לא תעלים את זה מהמסך.
//
// **null פירושו "לא מהשרת", והמסך נופל לגיליון כמו קודם:** בלי MC_SYNC_SECRET, עותק רזה
// ריק (לפני הייבוא הראשון), או כל תקלה.
//
// **נמדד לפני הבנייה, 10.10.2026, על כל הנשים:** 2,519 זהות, ו-102 שונות. ברובן השרת צודק
// יותר (SMART, קורס, אפליקציה). 45 נשים בלי קבוצה בשרת, כי השיוך בימי חמישי נעשה בבחירה
// של כמה נשים יחד במניצ'ט, וזה אינו מפעיל טריגר. רון מוסיף External Request לאוטומציה של
// בקשת ההצטרפות לקבוצה.
const SHEET_SNAP = "admin:sheetsnap";
export async function serverSheet(RU, RT) {
  if (!process.env.MC_SYNC_SECRET || !RU || !RT) return null;
  const raw = await redisPost(RU, RT, ["HGETALL", MC_SLIM]);
  const rows = [];
  if (Array.isArray(raw)) for (let i = 1; i < raw.length; i += 2) { try { const c = JSON.parse(raw[i]); if (c && typeof c === "object") rows.push(c); } catch (e) {} }
  if (!rows.length) return null;
  const srv = sheetFromServer(rows);
  // מי שבגיליון ואינה בשרת, לא לפי מייל ולא לפי טלפון. **טלפון שכבר בשרת תחת מייל אחר הוא
  // אותה אישה**, שהמייל שלה השתנה במניצ'ט, ומוצגת פעם אחת בלבד, בכתובת שבשרת.
  const emails = new Set(srv.women.map((w) => w.email));
  const phones = new Set(srv.women.map((w) => w.phone).filter(Boolean));
  const notInServer = (w) => !emails.has(w.email) && !(w.phone && phones.has(w.phone));
  let snap = null;
  const text = await cachedSheetText(RU, RT);
  if (text) {
    const sh = sheetFromText(text);
    const dup = {};
    sh.women.forEach((w) => { if (w.dupRows || (w.dupPhone && w.dupPhone.length)) dup[w.email] = { dupRows: w.dupRows, dupStarts: w.dupStarts, dupPhone: w.dupPhone }; });
    snap = { noEmail: sh.noEmail, skipped: sh.skipped, sheetNewAppRows: sh.sheetNewAppRows, rawHeaders: sh.rawHeaders, dup, women: sh.women.filter(notInServer), fileEmails: sh.women.map((w) => w.email) };
    try { await redisPost(RU, RT, ["SET", SHEET_SNAP, JSON.stringify(snap)]); } catch (e) {}
  } else {
    try { snap = JSON.parse(await redisPost(RU, RT, ["GET", SHEET_SNAP]) || "null"); } catch (e) { snap = null; }
  }
  // **ובכל מקרה מסונן שוב**, כי עותק שנשמר לפני דקה יכול להחזיק אישה שבינתיים הגיעה לשרת.
  const sheetOnly = ((snap && snap.women) || []).filter(notInServer);
  const dup = (snap && snap.dup) || {};
  // הכפילויות הן של הגיליון. מה שהשרת היה מחשב כאן אינו כפילות בגיליון, ולכן אינו מוצג.
  const women = srv.women.map((w) => ({ ...w, dupRows: 0, dupStarts: null, dupPhone: null, ...(dup[w.email] || {}) })).concat(sheetOnly);
  return {
    women,
    noEmail: (snap && snap.noEmail) || [],
    headers: srv.headers,
    skipped: (snap && snap.skipped) || { noEmail: 0, duplicate: 0, newAppNoEmail: 0, newAppDuplicate: 0 },
    sheetNewAppRows: (snap && snap.sheetNewAppRows) || 0,
    rawHeaders: (snap && snap.rawHeaders) || srv.rawHeaders,
    // **המיילים שבגיליון עצמו, ולא ברשימה. v8.03.** הגשר של החלפת מייל נמחק רק כשהגיליון
    // מחזיק את הכתובת החדשה, והרשימה מהשרת מחזיקה אותה מיד. null כשאין עותק של הגיליון.
    fileEmails: (snap && Array.isArray(snap.fileEmails)) ? snap.fileEmails : null,
  };
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// התראת ניסיון, v8.62: מעל זה שירותי ההתראות מסרבים, ולכן אינה נשלחת בכלל.
const TEST_PUSH_MAX = 3900;
const toObj = (raw) => {
  const o = {};
  if (Array.isArray(raw)) { for (let i = 0; i < raw.length; i += 2) o[raw[i]] = raw[i + 1]; }
  else if (raw && typeof raw === "object") Object.assign(o, raw);
  return o;
};
// The version this screen is served from. The office screen ships with the app, so without
// it on screen there is no way to tell whether what you are looking at is the new code, and
// Ron reported a change as missing when it was simply not deployed yet. Kept in step with
// src/App.jsx by qa/version-check.mjs, which fails on any drift.
const ADMIN_VERSION = "9.51";
const GROUP_RE = /^[\u05d0-\u05ea]$/;   // one Hebrew letter: the cohort runs א through ה

// ManyChat. The registration sheet is exported out of it, so it is the real source, and a
// change written here lands in the right place and reaches WhatsApp and the sheet on its
// own. Three rules hold: the token never leaves the server, only the handful of names
// below can be touched, and nothing here sends a message or starts an automation.
const MC = "https://api.manychat.com";
// She is found by her phone, not her email. The system email and phone fields are empty on
// these subscribers, so findBySystemField returns nothing at all; the phone sitting in this
// custom field is the only reliable key, and it is the sheet's ID column verbatim. An email
// is not even unique here, the same address was found sitting on two separate records.
const MC_WA_PHONE_FIELD = 11510562;
const MC_GROUP_FIELD = "קבוצה";
// Her cohort start. Type datetime in ManyChat, and the name carries TWO spaces after FINAL,
// exactly as the sheet column does. Ron decided that a change here is the same as making it
// inside ManyChat: if an automation hangs off this field it is meant to fire.
const MC_START_FIELD = "360 - FINAL  PERSONAL START";
// Written by id and not by name. The name carries two spaces after FINAL, and a field that
// is not resolved is not an error in ManyChat, it is simply a write that lands nowhere. The
// id cannot be mistyped and cannot drift.
const MC_START_FIELD_ID = 11675348;
// Her address, which is the one field the whole app is keyed on. Written by id for the same
// reason as the date above.
const MC_EMAIL_FIELD_ID = 11510555;
const MC_EMAIL_FIELD = "CF_EMAIL";
// השם ברישום. אלה **שדות מותאמים אישית** שנוצרו אצלכם ולא שדות המערכת של
// מניצ'ט, ולכן הם ניתנים לכתיבה בדיוק כמו CF_EMAIL ושדה הקבוצה. שדות המערכת
// first_name ו-last_name הם אלה שלקריאה בלבד, וזה מה שבלבל בהתחלה.
const MC_FIRST_FIELD = "F_NAME";
const MC_LAST_FIELD = "L_NAME";
// Noon, by Ron. Every cohort begins on a Sunday at 12:00.
//
// A datetime field there does not take just any shape, and the first attempt wrote nothing
// at all: the value was rejected, the answer was never read, and the screen reported success.
// So the shapes are tried in order and each one is verified by reading the field back. The
// first that actually lands wins, and if none does the clerk is told so.
// The first one is the shape ManyChat actually accepted when this was tried against the
// live account on 19 August 2026, so it is first and the rest are only a fallback. Verified
// end to end: the field showed 09/06/2026 12:00 and the automation fired with the right date.
const MC_START_FORMATS = (d) => [
  `${d}T12:00:00+03:00`,
  `${d} 12:00:00`,
  `${d} 12:00`,
  `${d}T12:00:00`,
];
const MC_TAGS = {
  demo: "GLOW- DEMO 💄",                       // the three bonus lessons inside the app
  full: "GLOW-FULL💄💄💄",  // the paid Glow course
  app: "אפליקציה תזונה",  // on the new app, not Kajabi
  // Cancellation in progress. Written by name like the others, and the name carries two ❌
  // exactly as it is in the account (tag id 68345098). This one is the most consequential
  // switch on the screen: the automation "תיוג בתהליך ביטול והקפאה 160725" hangs off it and
  // messages a real participant, so the screen asks before it is touched in either
  // direction. It deliberately does NOT take her access away here - it is a signal to
  // ManyChat, and the "ביטלה" column in the sheet stays the only thing that blocks entry.
  cancelproc: "ביטול בתהליך ❌❌",
};
// The freeze tag (id 68359172). Kept out of MC_TAGS on purpose: it is not a switch the clerk
// flips on its own, it follows the freeze itself, so it can never be on while she is running
// or off while she is frozen.
const MC_FREEZE_TAG = "הקפאה";

// **מניצ'ט מגביל קריאות בשנייה** ועונה 429 "Api max rps reached". נמדד 11.10.2026: חמש
// קריאות במקביל, ו-34 מתוך 60 נדחו. לכן 429 מנוסה שוב אחרי המתנה, ובתיקון השמות השבועי
// הקריאות גם מרווחות (`mcPace`), כדי לא לחסום את מסך הניהול ואת העדכון ממניצ'ט באותו זמן.
// **נמדד אחר כך, שלוש הרצות: שלוש במקביל ברווח של 150 אלפיות, 60 מתוך 60 עברו בכל אחת.**
let mcPace = 0, mcLast = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// ===== "מצב התקנה", v9.51. נקרא מתוך `?endsync`. =====
async function runInstSync(body, { RU, RT, cron, owner, writeMc, instrun }) {
  let on = false;
  try { on = (await redisPost(RU, RT, ["GET", "mc:instsync:on"])) === "1"; } catch (e) { on = false; }
  const live = writeMc && (instrun ? owner : (cron && on));
  const toObj = (a) => { if (!Array.isArray(a)) return a || {}; const o = {}; for (let i = 0; i < a.length; i += 2) o[a[i]] = a[i + 1]; return o; };
  // רק המיילים שבטווח נקראים, ולא כל `admin:inst`.
  const pre = instTargets(body.women, body.today, {}, {});
  const emails = [];
  for (const w of body.women) {
    const ph = String((w && w.phone) || "").replace(/[^\d]/g, "");
    if (!pre[ph]) continue;
    for (const e of [w.email, w.pendingEmail]) { const x = String(e || "").trim().toLowerCase(); if (x && !emails.includes(x)) emails.push(x); }
  }
  const inst = {};
  if (emails.length) {
    const vals = await redisPost(RU, RT, ["HMGET", INST_KEY, ...emails]);
    if (!Array.isArray(vals)) throw new Error("inst_read");
    emails.forEach((e, i) => { if (vals[i]) inst[e] = vals[i]; });
    // למי שהייתה לפני v9.51: הכניסה האחרונה מהמותקנת לפי נתוני השימוש. פעם אחת, ב-HSETNX.
    const miss = emails.filter((e) => !inst[e]);
    if (miss.length) {
      const us = await redisPost(RU, RT, ["HMGET", "admin:usage", ...miss]);
      if (Array.isArray(us)) {
        for (let i = 0; i < miss.length; i++) {
          if (!usageStandalone(us[i])) continue;
          try { await redisPost(RU, RT, ["HSETNX", INST_KEY, miss[i], "usage"]); inst[miss[i]] = "usage"; } catch (e) {}
        }
      }
    }
  }
  const targets = instTargets(body.women, body.today, inst, {});
  const sent = toObj(await redisPost(RU, RT, ["HGETALL", INST_SENT_KEY]));
  mcPace = 150;
  let out;
  try {
    out = await instSync({
      targets, sent, live, cap: 100,
      find: async (phone) => {
        const f = await mc(`/fb/subscriber/findByCustomField?field_id=${MC_WA_PHONE_FIELD}&field_value=${encodeURIComponent(phone)}`);
        if (f.off || !f.ok) return { ok: false };
        const d = f.j && f.j.data;
        const sub = Array.isArray(d) ? d[0] : d;
        return { ok: true, id: sub && sub.id ? sub.id : "" };
      },
      write: async (id, value) => {
        const w = await mc("/fb/subscriber/setCustomFieldByName", { subscriber_id: id, field_name: INST_FIELD_NAME, field_value: value });
        return !!w.ok;
      },
    });
  } finally { mcPace = 0; }
  const pairs = Object.entries(out.store || {}).flat();
  if (pairs.length) await redisPost(RU, RT, ["HSET", INST_SENT_KEY, ...pairs]);
  const { store, ...report } = out;
  try { await redisPost(RU, RT, ["SET", "mc:instsync:last", JSON.stringify({ at: new Date().toISOString(), live, ...report }), "EX", "604800"]); } catch (e) {}
  return { live, ...report };
}

async function mc(path, body) {
  const token = process.env.MANYCHAT_TOKEN;
  if (!token) return { off: true };
  let r;
  for (let attempt = 1; ; attempt++) {
    // כל קריאה שומרת לעצמה תור מראש, כדי שגם כמה במקביל לא ייצאו באותו רגע.
    if (mcPace) { const slot = Math.max(Date.now(), mcLast + mcPace); mcLast = slot; if (slot > Date.now()) await sleep(slot - Date.now()); }
    r = await fetch(MC + path, {
      method: body ? "POST" : "GET",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (r.status !== 429 || attempt >= 4) break;
    await sleep(1000 * attempt);
  }
  let j = null;
  try { j = await r.json(); } catch (e) {}
  // ManyChat answers 200 with a body that says it failed, so the HTTP code alone is not the
  // answer. Not checking this is exactly what made a rejected write look like a success.
  const said = j && typeof j.status === "string" ? j.status : "";
  return { ok: r.ok && said !== "error", status: r.status, j, error: (j && (j.message || j.details)) || "" };
}

// דף המתנה, v8.52: תגית ושדה תאריך לפי מזהה איש הקשר. שתיהן חייבות לעבור.
async function giftTag(u, atIso) {
  const a = await mc("/fb/subscriber/addTagByName", { subscriber_id: Number(u), tag_name: GIFT_TAG });
  if (a.off || !a.ok) return false;
  const b = await mc("/fb/subscriber/setCustomFieldByName", { subscriber_id: Number(u), field_name: GIFT_DATE_FIELD, field_value: atIso });
  return !b.off && !!b.ok;
}

async function mcFind(phone) {
  const p = String(phone || "").replace(/[^\d]/g, "");
  if (!p) return null;
  const r = await mc(`/fb/subscriber/findByCustomField?field_id=${MC_WA_PHONE_FIELD}&field_value=${encodeURIComponent(p)}`);
  if (r.off || !r.ok) return null;
  const d = r.j && r.j.data;
  const first = Array.isArray(d) ? d[0] : d;
  if (!first || !first.id) return null;
  // כמה רשומות נושאות את הטלפון הזה. עד 4 בספטמבר 2026 נלקחה הראשונה בשקט, ולכן
  // שינוי שם, מייל, קבוצה או תאריך התחלה יכול היה לנחות על הרשומה הלא נכונה
  // **והמסך היה אומר "נשמר במניצ'ט ✓"**. זו בדיוק הצורה של v5.43.
  first.__count = Array.isArray(d) ? d.length : 1;
  return first;
}

// Push the same change into ManyChat. Runs after the local write and never blocks it: if
// ManyChat is unreachable the clerk's change still takes effect in the app, which is the
// thing she is looking at. The screen reports which of the two actually happened.
async function mcPush({ phone, hasGroup, group, start, newEmail, glow, glowFull, tag, on, freezeTag, hasName, first, last, out }) {
  let sub;
  try { sub = await mcFind(phone); } catch (e) { return "failed"; }
  if (!sub) return "not_found";
  // כמה רשומות במניצ'ט נושאות את הטלפון הזה. נמסר החוצה בשדה נפרד ולא בתוך
  // מחרוזת התוצאה, כי המסך קורא אותה לפי תחילית ולפי חיתוך, ותוספת בסופה
  // הייתה נבלעת בתוך ההודעה שהוא מציג.
  if (out) out.multi = sub.__count > 1 ? sub.__count : 0;
  let startEcho = "";
  let startErr = "";
  try {
    // The address itself. ManyChat is the source the sheet is exported from, so this is the
    // only place a change survives; editing the sheet by hand is undone by the next export,
    // which is exactly how a participant ended up unable to sign in with her own address.
    if (newEmail) {
      const w = await mc("/fb/subscriber/setCustomField", {
        subscriber_id: sub.id, field_id: MC_EMAIL_FIELD_ID, field_value: newEmail,
      });
      if (!w.ok) return "emailfail:" + (w.error || "נדחה");
      let back = "";
      try {
        const again = await mcFind(phone);
        const f = again && (again.custom_fields || []).find((x) => x.id === MC_EMAIL_FIELD_ID || x.name === MC_EMAIL_FIELD);
        back = (f && f.value) || "";
      } catch (e) {}
      if (String(back).trim().toLowerCase() !== newEmail) return "emailfail:" + (back ? "נשמר שם " + back : "השדה נשאר ריק");
    }
    if (start) {
      const readBack = async () => {
        try {
          const again = await mcFind(phone);
          const f = again && (again.custom_fields || []).find((x) => x.name === MC_START_FIELD || x.id === MC_START_FIELD_ID);
          return (f && f.value) || "";
        } catch (e) { return ""; }
      };
      for (const value of MC_START_FORMATS(start)) {
        const w = await mc("/fb/subscriber/setCustomField", {
          subscriber_id: sub.id, field_id: MC_START_FIELD_ID, field_value: value,
        });
        if (!w.ok) { startErr = w.error || "נדחה"; continue; }
        // Accepted is not the same as stored, so the field is read back every time.
        startEcho = await readBack();
        if (startEcho) { startErr = ""; break; }
        startErr = "התקבל אבל השדה נשאר ריק";
      }
      if (!startEcho) return "startfail:" + (startErr || "לא נשמר");
    }
    // השם. **מניצ'ט עונה 200 גם כשהוא נכשל**, ולכן הערך נקרא בחזרה ומושווה, בדיוק
    // כמו בשינוי המייל. הפקידה רואה מה באמת נשמר שם ולא מה שהנחנו.
    if (hasName) {
      for (const [fname, value] of [[MC_FIRST_FIELD, first], [MC_LAST_FIELD, last]]) {
        const w = await mc("/fb/subscriber/setCustomFieldByName", {
          subscriber_id: sub.id, field_name: fname, field_value: value,
        });
        if (!w.ok) return "namefail:" + fname + " " + (w.error || "נדחה");
      }
      let backF = "", backL = "";
      try {
        const again = await mcFind(phone);
        const fields = (again && again.custom_fields) || [];
        const val = (n) => { const f = fields.find((x) => x.name === n); return (f && f.value) || ""; };
        backF = String(val(MC_FIRST_FIELD) || "").trim();
        backL = String(val(MC_LAST_FIELD) || "").trim();
      } catch (e) {}
      if (backF !== first || backL !== last) return "namefail:נשמר שם " + ((backF + " " + backL).trim() || "ריק");
    }
    if (hasGroup) {
      await mc("/fb/subscriber/setCustomFieldByName", {
        subscriber_id: sub.id, field_name: MC_GROUP_FIELD, field_value: group,
      });
    }
    // "Back to the sheet" deliberately leaves the tag alone: it means "whatever ManyChat
    // already says", so there is nothing to write.
    if (glow === "1" || glow === "0") {
      await mc(glow === "1" ? "/fb/subscriber/addTagByName" : "/fb/subscriber/removeTagByName", {
        subscriber_id: sub.id, tag_name: MC_TAGS.demo,
      });
    }
    // אותו דבר בדיוק לקורס המלא. **"חזרה לגיליון" אינו נוגע בתגית**, כי משמעותו
    // "מה שמניצ'ט כבר אומר", ואין מה לכתוב.
    if (glowFull === "1" || glowFull === "0") {
      await mc(glowFull === "1" ? "/fb/subscriber/addTagByName" : "/fb/subscriber/removeTagByName", {
        subscriber_id: sub.id, tag_name: MC_TAGS.full,
      });
    }
    if (tag) {
      await mc(on ? "/fb/subscriber/addTagByName" : "/fb/subscriber/removeTagByName", {
        subscriber_id: sub.id, tag_name: MC_TAGS[tag],
      });
    }
    // Freezing tags her, ending the freeze untags her. Ron asked for both directions, and
    // his automations hang off this tag, so each one is a real event over there.
    if (freezeTag === "on" || freezeTag === "off") {
      await mc(freezeTag === "on" ? "/fb/subscriber/addTagByName" : "/fb/subscriber/removeTagByName", {
        subscriber_id: sub.id, tag_name: MC_FREEZE_TAG,
      });
    }
  } catch (e) { return "failed"; }
  return startEcho ? "ok:" + startEcho : "ok";
}

// **סוף הקפאה ביום החזרה. v8.20.** רון: "אני לא רואה עניין בזה שיהיה לה רשום הקפאה כשנגמרה
// לה הקפאה, זה חיווי לא נכון". עד כאן התגית במניצ'ט ירדה רק בלחיצה על "סיום ההקפאה", **וזו
// מחקה את תאריך ההתחלה המקורי**, כלומר הסתירה ממנה באפליקציה את כל מה שמילאה לפני ההקפאה.
// כאן ההקפאה **אינה נמחקת** אלא מסומנת `ended`, ולכן `origStart` נשאר והיומן שלה שלם.
// **תגית שלא ירדה אינה מסמנת `ended`**, וננסה שוב בלילה הבא. **ובדב אין כתיבה למניצ'ט**,
// כי לדב אותו מניצ'ט כמו לייצור.
export async function freezeSweep({ RU, RT, today, at, writeMc, untag }) {
  const out = { checked: 0, ended: [], failed: [] };
  const all = await redis(RU, RT, "HGETALL", "admin:overrides");
  const pairs = [];
  if (Array.isArray(all)) for (let i = 0; i + 1 < all.length; i += 2) pairs.push([all[i], all[i + 1]]);
  else if (all && typeof all === "object") for (const k of Object.keys(all)) pairs.push([k, all[k]]);
  for (const [email, raw] of pairs) {
    let cur; try { cur = JSON.parse(raw); } catch (e) { continue; }
    const fz = cur && cur.freeze;
    if (!fz || fz.ended || !fz.back || !fz.week || fz.back > today) continue;
    out.checked++;
    let tagOff = false;
    if (writeMc) {
      let phones = [];
      try { const m = JSON.parse((await redis(RU, RT, "HGET", "mc:byemail", email)) || "{}"); phones = Object.keys(m || {}); } catch (e) {}
      if (phones.length) {
        let ok = true;
        for (const p of phones) { try { if (!(await untag(p))) ok = false; } catch (e) { ok = false; } }
        if (!ok) { out.failed.push(email); continue; }
        tagOff = true;
      }
    }
    // קוראים שוב ממש לפני הכתיבה, כדי לא לדרוס שינוי שהפקידה שמרה באמצע הסריקה.
    let fresh; try { fresh = JSON.parse((await redis(RU, RT, "HGET", "admin:overrides", email)) || "null"); } catch (e) { fresh = null; }
    if (!fresh || !fresh.freeze || fresh.freeze.ended || fresh.freeze.back !== fz.back) continue;
    fresh.freeze = { ...fresh.freeze, ended: today, endedBy: "מערכת" };
    const log = Array.isArray(fresh.log) ? fresh.log : [];
    log.unshift({ at, by: "מערכת", field: "freezeEnd", from: fz.from || "", to: fz.back + "|" + fz.week, tag: tagOff ? "1" : "" });
    fresh.log = await capLog((c) => redisPost(RU, RT, c), email, log);
    await redis(RU, RT, "HSET", "admin:overrides", email, JSON.stringify(fresh));
    out.ended.push(email);
  }
  if (out.ended.length) { try { await bumpRev(RU, RT); } catch (e) {} }
  return out;
}

// Codes the office holds, one per person, kept in the Redis hash `admin:codes`:
//   code -> { name, by, at }
// ADMIN_KEY stays the owner key and is the only one that can hand codes out or take them
// back. It is also the way in when everything else is down, so it is never revocable.
//
// The gain beyond access: with an issued code the name comes from the code, so the line in
// a woman's card saying who changed what is a fact rather than something somebody typed.
const CODE_ABC = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";  // no I, O, 0, 1: they are misread aloud
function makeCode() {
  let s = "";
  for (let i = 0; i < 8; i++) { if (i === 4) s += "-"; s += CODE_ABC[Math.floor(Math.random() * CODE_ABC.length)]; }
  return s;
}

// טביעת האצבע של הבעיה כפי שהיא נראית עכשיו. **ההתעלמות תקפה למצב הזה בלבד**,
// ולכן ברגע שהשורות שלה בגיליון משתנות היא חוזרת לרשימה מעצמה. החלטת רון,
// 5 בספטמבר 2026: "שתחזור."
//
// היא נבנית מאותם נתונים שהבלוק מציג, ולא מיותר מזה: אחרת שינוי בשדה שאינו
// מוצג היה מחזיר אותה בלי שאיש רואה למה.
export function probSig(kind, x) {
  if (kind === "dup") {
    return ["d", x.dupRows || 0, (x.dupStarts || []).join(","), x.cancelled ? 1 : 0,
      (x.dupPhone || []).slice().sort().join(",")].join("|");
  }
  return ["m", x.rows || 1, x.start || "", x.cancelled ? 1 : 0, x.group || ""].join("|");
}

export function ignoreKey(kind, id) {
  return kind === "dup" ? "dup:" + String(id).trim().toLowerCase()
                        : "mail:" + String(id).replace(/[^\d]/g, "");
}

async function whoIs(key, RU, RT) {
  const owner = process.env.ADMIN_KEY || "";
  // Constant work regardless of the guess, and never say which part was wrong.
  if (owner && key.length === owner.length && key === owner) return { ok: true, owner: true, name: "" };
  if (!key || !RU || !RT) return { ok: false };
  // Fails closed on purpose: an issued code cannot be verified without Redis, and letting
  // one through unverified would be worse than the owner having to step in.
  try {
    const raw = await redis(RU, RT, "HGET", "admin:codes", key);
    if (!raw) return { ok: false };
    const rec = JSON.parse(raw) || {};
    return { ok: true, owner: false, name: String(rec.name || "") };
  } catch (e) { return { ok: false }; }
}

// Everything we hold about a woman is keyed by her address, so changing it without moving
// these makes her a new person to us: no backup, no usage history, no clerk decisions. Her
// diary itself is not here - it lives on her phone and is not keyed by address - so it
// survives the change on the device she is already using.
const MOVE_HASHES = ["admin:overrides", "admin:seen", "admin:usage", SUB_HASH];
// v8.62: מה שהשער והמשרד קוראים לפי המייל, ושאסור לדרוס אצל הכתובת החדשה.
const MOVE_HASHES_NX = [REF_BONUS, REF_MINE, REF_CREDIT, REF_BY, PROMO_NOV26, PROMO_NY27, PROMO360_KEY, PROMO360_START, "notes:replies", "notes:pending"];
const MOVE_KEYS_NX = ["notes:", "bk:hist:", "ai:photos:", "bkmail:", LOG_OLD];
async function moveRecords(RU, RT, from, to) {
  const moved = [], kept = [];
  for (const h of MOVE_HASHES) {
    try {
      const v = await redis(RU, RT, "HGET", h, from);
      if (v == null) continue;
      await redis(RU, RT, "HSET", h, to, v);
      await redis(RU, RT, "HDEL", h, from);
      moved.push(h);
    } catch (e) { /* one missing record must not abort the rest */ }
  }
  // The encrypted backup is the one that cannot be rebuilt, so it is moved by itself and
  // reported by itself. The content stays encrypted with the code only she holds.
  for (const pre of ["bk:", "glow:"]) {
    try {
      const v = await redis(RU, RT, "GET", pre + from);
      if (v == null) continue;
      await redis(RU, RT, "SET", pre + to, v);
      await redis(RU, RT, "DEL", pre + from);
      moved.push(pre);
    } catch (e) {}
  }
  // **ההטבות, החברות, ההערות והמונים עוברים גם הם. v8.62.** נמצא על משתתפת שהמייל שלה תוקן
  // מ-gmail.con: הטבת נובמבר נשארה תחת הישנה, והשער נתן לה 70 יום בלבד. רון: "שהכל יעבור".
  // **רשומה שכבר קיימת תחת הכתובת החדשה אינה נדרסת**, והישנה נשארת במקומה ונרשמת ב-`kept`.
  for (const h of MOVE_HASHES_NX) {
    try {
      const v = await redis(RU, RT, "HGET", h, from);
      if (v == null) continue;
      if (Number(await redis(RU, RT, "HSETNX", h, to, v)) !== 1) { kept.push(h); continue; }
      await redis(RU, RT, "HDEL", h, from);
      moved.push(h);
      // הקוד שלה ממשיך להצביע עליה, כדי שחברה שקונה דרך הקישור תזכה את הכתובת החדשה.
      if (h === REF_MINE && v) await redis(RU, RT, "HSET", REF_CODE, String(v), to);
    } catch (e) {}
  }
  // רשימות ומונים עם תפוגה: RENAMENX שומר את התפוגה ואינו דורס.
  for (const pre of MOVE_KEYS_NX) {
    try {
      const r = Number(await redis(RU, RT, "RENAMENX", pre + from, pre + to));
      if (r === 1) moved.push(pre); else if (r === 0) kept.push(pre);
    } catch (e) { /* המפתח אינו קיים, ואין מה להעביר */ }
  }
  // **רשימת מי שפתחה את האפליקציה לפני v4.87 עוברת גם היא.** v7.53. בלי זה אישה שנכנסה
  // רק אז, והמשרד החליף לה כתובת, הייתה נספרת כקג'אבי תחת הכתובת החדשה.
  try {
    if (Number(await redis(RU, RT, "SISMEMBER", APPOLD_KEY, from)) === 1) {
      await redis(RU, RT, "SADD", APPOLD_KEY, to);
      await redis(RU, RT, "SREM", APPOLD_KEY, from);
      moved.push(APPOLD_KEY);
    }
  } catch (e) {}
  // Her registered devices for notifications carry the address inside each record, so they
  // are rewritten rather than moved. Without this the evening reminder keeps going out
  // under an address that no longer exists.
  try {
    const raw = await redis(RU, RT, "HGETALL", "push:subs");
    const flat = {};
    if (Array.isArray(raw)) { for (let i = 0; i < raw.length; i += 2) flat[raw[i]] = raw[i + 1]; }
    else if (raw && typeof raw === "object") Object.assign(flat, raw);
    for (const k of Object.keys(flat)) {
      let j = null;
      try { j = JSON.parse(flat[k]); } catch (e) { continue; }
      if (!j || String(j.email || "").toLowerCase() !== from) continue;
      j.email = to;
      await redis(RU, RT, "HSET", "push:subs", k, JSON.stringify(j));
      if (!moved.includes("push:subs")) moved.push("push:subs");
    }
  } catch (e) {}
  return { moved, kept };
}

// ===== תיקון השמות השבועי. v8.00 =====
const NAMEFIX_FILE = "1IoiVqbLXlpQ9tkPXIH6u35771gZP4d-U"; // האקסל של הפקידה, משותף לקריאה בלבד
const NAMEFIX_LOG = "namefix:log";
// **המסך במסך הניהול. v8.02.** רון: "זה צריך להיות צ'יק צ'יק צ'יק". הדוח האחרון נשמר כאן,
// כדי שהמסך ייפתח מיד ולא יחכה שתי דקות לבדיקה מול מניצ'ט. ומי שרון החליט להשאיר לה את
// השם נשמרת ב-`namefix:keep` ולא חוזרת אליו, גם לא בריצה של יום חמישי.
const NAMEFIX_REPORT = "namefix:report";
const NAMEFIX_KEEP = "namefix:keep";
const NAMEFIX_REPORT_DAYS = 7;
// כל כתיבה היא חמש קריאות למניצ'ט, ולכן 50 בקבוצה נכנסות בבטחה בחמש הדקות של וורסל.
const NAMEFIX_SCREEN_BATCH = 50;
const screenItem = (x) => ({
  phone: x.phone, email: x.email, start: x.start, cur: { first: x.first, last: x.last },
  cat: x.cat, why: x.why, to: x.to, suggest: x.suggest, options: x.options, mc: x.mc,
});
async function nameReportDrop(RU, RT, phones) {
  if (!phones.length) return;
  try {
    const raw = await redis(RU, RT, "GET", NAMEFIX_REPORT);
    if (!raw) return;
    const rep = JSON.parse(raw);
    const gone = new Set(phones.map(String));
    rep.items = (rep.items || []).filter((x) => !gone.has(String(x.phone)));
    await redisPost(RU, RT, ["SET", NAMEFIX_REPORT, JSON.stringify(rep)]);
  } catch (e) { /* הדוח הוא נוחות בלבד, ובפתיחה הבאה אחרי שבוע הוא נבנה מחדש */ }
}

async function sendReport(subject, html) {
  const RESEND = process.env.RESEND_API_KEY;
  if (!RESEND) return false;
  try {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${RESEND}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: process.env.REPORT_FROM || "MyPrime <onboarding@resend.dev>", to: process.env.REPORT_TO || "Ron@myprime.co.il", subject, html }),
    });
    return r.ok;
  } catch (e) { return false; }
}

// ===== מה שהמנוי החודשי צריך מהקובץ הזה. v8.10 =====
// הלוגיקה עצמה ב-`api/_sub.js`, בלי רשת, כדי שבדיקה תריץ אותה מול Redis מדומה.
function subDeps(RU, RT, by) {
  const flat = (v) => {
    const o = {};
    if (Array.isArray(v)) { for (let i = 0; i < v.length; i += 2) o[v[i]] = v[i + 1]; return o; }
    return v && typeof v === "object" ? v : o;
  };
  return {
    cmd: (arr) => redisPost(RU, RT, arr),
    // כל מי שרשומה: מהשרת, ובכל תקלה שם מהגיליון, ועוד ההוספות הידניות. **אם שניהם נופלים
    // זה זורק**, ודף התשלום מקבל 503 ומנסה שוב, במקום שאישה רשומה תיקרא כמי שאינה קיימת.
    loadList: async () => {
      let sheet = null;
      try { sheet = await serverSheet(RU, RT); } catch (e) { sheet = null; }
      if (!sheet) sheet = await loadSheet(process.env.ACCESS_SHEET_CSV_URL, RU, RT);
      const list = (sheet.women || []).map((w) => ({ email: w.email, phone: w.phone }));
      const manual = flat(await redisPost(RU, RT, ["HGETALL", "admin:manual"]));
      Object.keys(manual).forEach((em) => { let m = null; try { m = JSON.parse(manual[em]); } catch (e) {} list.push({ email: em, phone: (m && m.phone) || "" }); });
      return list;
    },
    loadEmailOld: async () => flat(await redisPost(RU, RT, ["HGETALL", "admin:emailold"])),
    tag: async (phone, on) => {
      if (!process.env.MANYCHAT_TOKEN) return "off";
      let sub;
      try { sub = await mcFind(phone); } catch (e) { return "failed"; }
      if (!sub) return "not_found";
      // v8.96: אצלנו רק מורידים, ואת תגיות שני המסלולים, כי מי שעברה ממסלול למסלול
      // קיבלה בדף התשלום את שתיהן. **הוספה נעשית בדף התשלום בלבד.**
      if (on) return "off";
      try {
        let ok = true;
        for (const id of SUB_PLAN_TAG_IDS) {
          const r = await mc("/fb/subscriber/removeTag", { subscriber_id: sub.id, tag_id: id });
          if (!r.ok) ok = false;
        }
        return ok ? "ok" : "failed";
      } catch (e) { return "failed"; }
    },
    // ביטול או חיוב שנכשל, v8.96: התאריך לשדה, ואז התגית יורדת ונוספת מחדש, כדי
    // שהאוטומציה של רון במניצ'ט תירה גם אצל מי שכבר קיבלה אותה פעם.
    notify: async (phone, kind, untilIl) => {
      if (!process.env.MANYCHAT_TOKEN) return "off";
      let sub;
      try { sub = await mcFind(phone); } catch (e) { return "failed"; }
      if (!sub) return "not_found";
      const tag_name = kind === "cancel" ? SUB_CANCEL_TAG : SUB_DECLINE_TAG;
      try {
        const f = await mc("/fb/subscriber/setCustomFieldByName", { subscriber_id: sub.id, field_name: SUB_UNTIL_FIELD, field_value: untilIl });
        if (!f.ok) return "failed";
        await mc("/fb/subscriber/removeTagByName", { subscriber_id: sub.id, tag_name });
        const a = await mc("/fb/subscriber/addTagByName", { subscriber_id: sub.id, tag_name });
        return a.ok ? "ok" : "failed";
      } catch (e) { return "failed"; }
    },
    // v9.17: "מנוי - חיוב הבא" ו"מנוי - גישה עד". null מרוקן.
    fields: async (phone, f) => {
      if (!process.env.MANYCHAT_TOKEN) return "off";
      let sub;
      try { sub = await mcFind(phone); } catch (e) { return "failed"; }
      if (!sub) return "not_found";
      try {
        let ok = true;
        if ("next" in f) { const r = await mc("/fb/subscriber/setCustomField", { subscriber_id: sub.id, field_id: SUB_NEXT_FIELD_ID, field_value: f.next || null }); if (!r.ok) ok = false; }
        if ("until" in f) { const r = await mc("/fb/subscriber/setCustomField", { subscriber_id: sub.id, field_id: SUB_UNTIL_FIELD_ID, field_value: f.until }); if (!r.ok) ok = false; }
        return ok ? "ok" : "failed";
      } catch (e) { return "failed"; }
    },
    // v9.05: חידוש אחרי ביטול. "בוטל" יורדת, ותגית המסלול יורדת ונוספת מחדש כדי שהודעת
    // ההפעלה במניצ'ט תירה. מסלול: monthly או half.
    reactivate: async (phone, plan) => {
      if (!process.env.MANYCHAT_TOKEN) return "off";
      let sub;
      try { sub = await mcFind(phone); } catch (e) { return "failed"; }
      if (!sub) return "not_found";
      const id = plan === "half" ? SUB_PLAN_TAG_IDS[1] : SUB_PLAN_TAG_IDS[0];
      try {
        await mc("/fb/subscriber/removeTagByName", { subscriber_id: sub.id, tag_name: SUB_CANCEL_TAG });
        await mc("/fb/subscriber/removeTag", { subscriber_id: sub.id, tag_id: id });
        const a = await mc("/fb/subscriber/addTag", { subscriber_id: sub.id, tag_id: id });
        return a.ok ? "ok" : "failed";
      } catch (e) { return "failed"; }
    },
    // v9.21: סוף הגישה לתוכנית, כדי שמנוי שנקנה לפניו יתחיל ממנו. קודם הרשימה של מסלולי ההמשך
    // (מייל), ואחריה מה שנכתב למניצ'ט (טלפון). רק תאריך תקין.
    accessEnd: async (email, phone) => {
      const ok = (v) => /^\d{4}-\d{2}-\d{2}/.test(String(v || "")) ? String(v).slice(0, 10) : "";
      const a = ok(await redisPost(RU, RT, ["HGET", CONT_END_KEY, String(email || "").toLowerCase()]));
      if (a) return a;
      const p = String(phone || "").replace(/\D/g, "").replace(/^0/, "972");
      return p ? ok(await redisPost(RU, RT, ["HGET", END_SENT_KEY, p])) : "";
    },
    mail: (subject, html) => sendReport(subject, html),
    log: async (email, entry) => {
      let cur = {};
      const old = await redis(RU, RT, "HGET", "admin:overrides", email);
      if (old) cur = JSON.parse(old) || {};
      const log = Array.isArray(cur.log) ? cur.log.slice() : [];
      log.unshift({ at: new Date().toISOString(), by, ...entry });
      cur.log = await capLog((c) => redisPost(RU, RT, c), email, log);
      await redisPost(RU, RT, ["HSET", "admin:overrides", email, JSON.stringify(cur)]);
    },
    bump: () => bumpRev(RU, RT),
    pay: async (body) => {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 20000);
      try {
        const r = await fetch(payRecurringUrl(process.env), {
          method: "POST",
          headers: { "content-type": "application/json", "x-sub-key": process.env.APP_SUB_KEY || "" },
          body: JSON.stringify(body),
          signal: ctl.signal,
        });
        let j = null;
        try { j = await r.json(); } catch (e) {}
        return { status: r.status, json: j };
      } finally { clearTimeout(timer); }
    },
  };
}

async function nameFix({ RU, RT, live, cap, batch, prefer, skip, by }) {
  const failHtml = (why) => `<div dir="rtl" style="font-family:Arial,sans-serif"><h2>תיקון שמות שבועי</h2><p><b>לא שונה כלום.</b> ${why}</p></div>`;
  if (!RU || !RT) return { ok: false, error: "no_store", html: failHtml("השרת לא זמין.") };
  const key = parseKey(process.env.GOOGLE_SA_KEY);
  if (!key) return { ok: false, error: "no_key", html: failHtml("המפתח של גוגל חסר בוורסל.") };
  let idx;
  try { idx = excelIndex(readXlsx(await driveDownload(NAMEFIX_FILE, key))); }
  catch (e) { return { ok: false, error: "excel_failed", detail: String(e && e.message || e).slice(0, 200), html: failHtml("האקסל של הפקידה לא נקרא.") }; }
  if (!idx.rows) return { ok: false, error: "excel_empty", html: failHtml("באקסל של הפקידה לא נמצאו שורות.") };
  let slim;
  try { slim = await scanHash(RU, RT, MC_SLIM); }
  catch (e) { return { ok: false, error: "store_failed", html: failHtml("הנשים בשרת לא נקראו.") }; }
  // סימוני המשרד נקראים רק למי שהשם שלה משובש, ולא לכולן.
  const pre = nameTargets(slim, null);
  const overrides = {};
  // פקודה אחת לכל 200 נשים, ולא אחת לכל אישה. עם השמות באנגלית אלה מאות.
  const ems = [...new Set(pre.map((t) => t.email).filter(Boolean))];
  for (let i = 0; i < ems.length; i += 200) {
    const part = ems.slice(i, i + 200);
    try {
      const vals = await redisPost(RU, RT, ["HMGET", "admin:overrides", ...part]);
      part.forEach((em, k) => { const raw = Array.isArray(vals) ? vals[k] : null; if (raw) { try { overrides[em] = JSON.parse(raw); } catch (e) {} } });
    } catch (e) { return { ok: false, error: "store_failed", html: failHtml("סימוני המשרד לא נקראו.") }; }
  }
  let list = nameTargets(slim, overrides);
  // מי שרון החליט להשאיר לה את השם. **תקלה בקריאה עוצרת הכל**, אחרת הן היו חוזרות אליו.
  try {
    const kept = await redis(RU, RT, "HGETALL", NAMEFIX_KEEP);
    const keep = new Set();
    if (Array.isArray(kept)) { for (let i = 0; i < kept.length; i += 2) keep.add(String(kept[i])); }
    else if (kept && typeof kept === "object") Object.keys(kept).forEach((k) => keep.add(String(k)));
    if (keep.size) list = list.filter((t) => !keep.has(String(t.phone)));
  } catch (e) { return { ok: false, error: "store_failed", html: failHtml("סימוני המשרד לא נקראו.") }; }
  if (skip && skip.size) list = list.filter((t) => !skip.has(String(t.phone)));
  // בריצה מהמסך, מי שהדוח האחרון סימן לתיקון אוטומטי באה קודם, כדי שהקבוצה לא תבזבז זמן על אחרות.
  if (prefer && prefer.size) list = [...list.filter((t) => prefer.has(String(t.phone))), ...list.filter((t) => !prefer.has(String(t.phone)))];
  if (!process.env.MANYCHAT_TOKEN) return { ok: false, error: "no_mc", html: failHtml("אין חיבור למניצ'ט.") };
  mcPace = 150;
  let rep;
  try {
  rep = await nameRun({
    list, idx, live, cap, batch,
    deps: {
      // **תקלה אינה "לא נמצאה"**: היא נזרקת, והאישה עוברת לבירור ולא לתיקון. אחרת תשובה
      // שנדחתה הייתה נקראת כאילו אין במניצ'ט שם, והשם מהאקסל היה נכתב גם כשמניצ'ט חולק.
      async mcMain(phone) {
        if (!process.env.MANYCHAT_TOKEN) throw new Error("no_mc");
        const p = String(phone || "").replace(/[^\d]/g, "");
        const r = await mc(`/fb/subscriber/findByCustomField?field_id=${MC_WA_PHONE_FIELD}&field_value=${encodeURIComponent(p)}`);
        if (!r.ok) throw new Error("mc " + r.status);
        const d = r.j && r.j.data;
        const arr = Array.isArray(d) ? d : (d ? [d] : []);
        if (!arr.length) return null;
        if (arr.length > 1) return "multi";
        return { first: arr[0].first_name || "", last: arr[0].last_name || "" };
      },
      async log(entry) {
        await redis(RU, RT, "LPUSH", NAMEFIX_LOG, JSON.stringify(by ? { ...entry, by } : entry));
        await redis(RU, RT, "LTRIM", NAMEFIX_LOG, "0", "1999");
      },
      async write(t, to) {
        // **אותה כתיבה בדיוק כמו תיקון שם בכרטיס**, כולל קריאה חוזרת שמוודאת שנשמר.
        const r = await mcPush({ phone: t.phone, hasName: true, first: to.first, last: to.last });
        if (r !== "ok") return r;
        try { await mcSetName(RU, RT, t.phone, to.first, to.last); } catch (e) { /* מניצ'ט נשמר, והמסך יתעדכן מהגיליון */ }
        return "ok";
      },
    },
  });
  } finally { mcPace = 0; }
  if (live && rep.fixed.length) await bumpRev(RU, RT);
  // תצוגה מקדימה מלאה נשמרת למסך. ריצה אמיתית רק מוציאה ממנו את מי שתוקנה.
  if (!live) {
    try { await redisPost(RU, RT, ["SET", NAMEFIX_REPORT, JSON.stringify({ at: new Date().toISOString(), excelRows: idx.rows, items: rep.items.map(screenItem) })]); } catch (e) {}
  } else if (rep.fixed.length) {
    await nameReportDrop(RU, RT, rep.fixed.map((x) => x.phone));
  }
  const strip = (x) => ({ email: x.email, start: x.start, cat: x.cat, to: x.to, suggest: x.suggest, mc: x.mc, error: x.error });
  return {
    ok: true, live: rep.live, stopped: rep.stopped, more: !!rep.more, excelRows: idx.rows, total: rep.total,
    counts: rep.items.reduce((a, x) => (a[x.cat] = (a[x.cat] || 0) + 1, a), {}),
    fixed: rep.fixed.length, failed: rep.failed.map(strip),
    fixedPhones: rep.fixed.map((x) => String(x.phone)), failedPhones: rep.failed.map((x) => String(x.phone)),
    items: rep.items.map(strip),
    html: nameMail(rep, idx.rows),
  };
}

async function sendTracks(res, RU, RT, only360) {
  if (!RU || !RT) return res.status(503).json({ ok: false, error: "no_store" });
  try {
    const rows = await mcTracks(RU, RT, only360);
    return res.status(200).json({ ok: true, count: rows.length, rows });
  } catch (e) { return res.status(502).json({ ok: false, error: "read_failed" }); }
}

export function keyOf(req) {
  const q = String((req.query && req.query.key) || "");
  if (q) return q;
  const h = (req.headers || {});
  const x = String(h["x-admin-key"] || "").trim();
  if (x) return x;
  const m = String(h.authorization || "").match(/^Bearer\s+(\S+)$/i);
  return m ? m[1] : "";
}

export default async function handler(req, res) {
  // **הקוד מהכתובת גובר, ובלעדיו הכותרת. v8.85.** צ'אט התמיכה שולח תשובות להערות עם קוד
  // עובדת משלו, והכספת של הסביבה מזריקה מפתח רק בכותרת. המסך עצמו לא השתנה.
  const key = keyOf(req);
  const RU = process.env.UPSTASH_REDIS_REST_URL;
  const RT = process.env.UPSTASH_REDIS_REST_TOKEN;
  // **עדכון ישיר ממניצ'ט. v7.65.** מניצ'ט אינו מחזיק מפתח של המשרד, ולכן הכתובת הזאת
  // נבדקת בסיסמה משלה, `MC_SYNC_SECRET`, לפני בדיקת המפתח. **בלי המשתנה היא סגורה לגמרי.**
  // היא יושבת כאן ולא בקובץ חדש, כדי לא להוסיף פונקציה לוורסל.
  if (req.query.mcsync !== undefined) {
    if (req.method !== "POST") return res.status(405).json({ ok: false });
    if (!mcSecretOk(req)) return res.status(401).json({ ok: false, error: "unauthorized" });
    if (!RU || !RT) return res.status(503).json({ ok: false, error: "no_store" });
    try {
      const out = await mcIngest(req.body, RU, RT);
      return res.status(out.status).json(out.json);
    } catch (e) { return res.status(500).json({ ok: false, error: "store_failed" }); }
  }
  // **המנוי החודשי מדף התשלום. v8.10.** ראה `api/_sub.js`. נבדק במפתח משלו, `APP_SUB_KEY`
  // בכותרת `x-sub-key`, לפני מפתח המשרד, בדיוק כמו מניצ'ט למעלה. **בלי המשתנה הכתובת סגורה.**
  // יושב כאן ולא בקובץ חדש, כי בוורסל יש תקרה של 12 פונקציות.
  if (req.query.subcharge !== undefined) {
    if (req.method !== "POST") return res.status(405).json({ ok: false });
    if (!subSecretOk(req, process.env)) return res.status(401).json({ ok: false, error: "unauthorized" });
    if (!RU || !RT) return res.status(503).json({ ok: false, error: "no_store" });
    try {
      // v8.96: ביטול בקארדקום וחיוב שנכשל מגיעים לאותה כתובת, באירוע אחר.
      let ev = req.body;
      if (typeof ev === "string") { try { ev = JSON.parse(ev); } catch (e) { ev = null; } }
      const kind = ev && ev.event;
      const out = (kind === "cancelled" || kind === "declined")
        ? await subEvent(ev, subDeps(RU, RT, "דף התשלום"), new Date().toISOString(), israelDay(0))
        : await subCharge(req.body, subDeps(RU, RT, "דף התשלום"), new Date().toISOString());
      return res.status(out.status).json(out.json);
    } catch (e) { return res.status(500).json({ ok: false, error: "store_failed" }); }
  }
  // **דיווח קריסות מהאפליקציה, v9.32.** פתוח בלי מפתח כמו `?contev`. ראה `api/_crash.js`.
  if (req.query.crash !== undefined) {
    if (req.method !== "POST") return res.status(405).json({ ok: false });
    const c = validCrash(req.body);
    if (!c) return res.status(400).json({ ok: false, error: "bad_report" });
    if (!RU || !RT) return res.status(503).json({ ok: false, error: "no_store" });
    const ip = String((req.headers && req.headers["x-forwarded-for"]) || "").split(",")[0].trim().slice(0, 60);
    const now = new Date();
    const at = new Intl.DateTimeFormat("he-IL", { timeZone: "Asia/Jerusalem", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(now);
    try {
      const out = await recordCrash((cmds) => redisPipe(RU, RT, cmds), c, israelDay(0), ip, Math.floor(now.getTime() / 60000), sendReport, at, Math.floor(now.getTime() / 3600000));
      return res.status(200).json(out);
    } catch (e) { return res.status(502).json({ ok: false, error: "store_failed" }); }
  }
  // **מוני מסלולי ההמשך, v9.12.** האפליקציה שולחת מייל וסוג פעולה, ופתוח בלי מפתח כמו
  // `?subself`. נשמר רק מי עשתה מה ביום, ומה שיוצא מהשרת הוא מספרים בלבד (`?contstats`).
  if (req.query.contev !== undefined) {
    if (req.method !== "POST") return res.status(405).json({ ok: false });
    const v = contValidEv(req.body);
    if (!v) return res.status(400).json({ ok: false, error: "bad_event" });
    if (!RU || !RT) return res.status(503).json({ ok: false, error: "no_store" });
    try { await contRecord((cmds) => redisPipe(RU, RT, cmds), v, israelDay(0)); return res.status(200).json({ ok: true }); }
    catch (e) { return res.status(502).json({ ok: false, error: "store_failed" }); }
  }
  // **הפסקת המנוי מתוך האפליקציה. v8.99.** פתוח בלי מפתח, כי האפליקציה היא ששולחת, ולכן
  // **מותר רק ממכשיר שרשום תחת המייל שלה** (`devices:<email>`, שהשער כותב בכל כניסה).
  // גוף: { email, device, attempt }. ראה `selfCancel` ב-`api/_sub.js`.
  if (req.query.subself !== undefined) {
    if (req.method !== "POST") return res.status(405).json({ ok: false });
    if (!RU || !RT) return res.status(503).json({ ok: false, error: "no_store" });
    let b = req.body;
    if (typeof b === "string") { try { b = JSON.parse(b); } catch (e) { b = {}; } }
    b = b || {};
    const deps = subDeps(RU, RT, "היא עצמה");
    deps.deviceOk = async (email, device) => {
      const sc = await redisPost(RU, RT, ["ZSCORE", `devices:${email}`, device]);
      return sc !== null && sc !== undefined && sc !== "";
    };
    try {
      const out = await selfCancel({ email: b.email, device: b.device, attempt: b.attempt }, deps, new Date().toISOString(), israelDay(0));
      return res.status(out.status).json(out.json);
    } catch (e) { return res.status(500).json({ ok: false, error: "store_failed" }); }
  }
  // **חברה מביאה חברה. v8.39.** ראה `api/_ref.js`. מפתח משלו, `APP_REF_KEY` בכותרת `x-ref-key`.
  // **בלי המשתנה הכתובת סגורה.** דף התשלום שולח לכאן אחרי תשלום מוצלח, עם הקוד מהקישור.
  if (req.query.refcharge !== undefined) {
    if (req.method !== "POST") return res.status(405).json({ ok: false });
    if (!refKeyOk(req)) return res.status(401).json({ ok: false, error: "unauthorized" });
    if (!RU || !RT) return res.status(503).json({ ok: false, error: "no_store" });
    try {
      let body = req.body;
      if (typeof body === "string") { try { body = JSON.parse(body); } catch (e) { body = {}; } }
      const out = await refCharge(body, (cmd) => redisPost(RU, RT, cmd), async (email) => {
        const m = JSON.parse((await redisPost(RU, RT, ["HGET", "mc:byemail", email])) || "{}");
        return Object.keys(m);
      });
      return res.status(out.status).json(out.json);
    } catch (e) { return res.status(500).json({ ok: false, error: "store_failed" }); }
  }
  // **הטבת נובמבר 2026. v8.41.** דף התשלום שולח כל קנייה של סמארט עם שעת התשלום. אותו מפתח.
  if (req.query.promocharge !== undefined) {
    if (req.method !== "POST") return res.status(405).json({ ok: false });
    if (!refKeyOk(req)) return res.status(401).json({ ok: false, error: "unauthorized" });
    if (!RU || !RT) return res.status(503).json({ ok: false, error: "no_store" });
    try {
      let body = req.body;
      if (typeof body === "string") { try { body = JSON.parse(body); } catch (e) { body = {}; } }
      // "שילמו ולא נרשמו", v8.50: כל קנייה נרשמת, גם מחוץ לחלון של ההטבה.
      await recordPurchase(body, "SMART", (cmd) => redisPost(RU, RT, cmd));
      await histBuy(body, "SMART", (cmd) => redisPost(RU, RT, cmd));
      const out = await promoChargeAll(body, (cmd) => redisPost(RU, RT, cmd));
      return res.status(out.status).json(out.json);
    } catch (e) { return res.status(500).json({ ok: false, error: "store_failed" }); }
  }
  // **מבצע בלאק נובמבר ל-360. v8.44.** דף התשלום שולח כל קנייה בדף smart-360, באותו מפתח.
  if (req.query.promo360 !== undefined) {
    if (req.method !== "POST") return res.status(405).json({ ok: false });
    if (!refKeyOk(req)) return res.status(401).json({ ok: false, error: "unauthorized" });
    if (!RU || !RT) return res.status(503).json({ ok: false, error: "no_store" });
    try {
      let body = req.body;
      if (typeof body === "string") { try { body = JSON.parse(body); } catch (e) { body = {}; } }
      await recordPurchase(body, "360", (cmd) => redisPost(RU, RT, cmd));
      await histBuy(body, "360", (cmd) => redisPost(RU, RT, cmd));
      const out = await promo360Charge(body, (cmd) => redisPost(RU, RT, cmd));
      if (out.status === 200 && out.json.months) { try { await bumpRev(RU, RT); } catch (e) {} }
      return res.status(out.status).json(out.json);
    } catch (e) { return res.status(500).json({ ok: false, error: "store_failed" }); }
  }
  // **דף המתנה בכנס: תיעוד הצהרת הבריאות. v8.52.** ראה `api/_gift.js`. פתוח בלי מפתח, כי
  // הדף ציבורי, ומגיע מ-sendBeacon כטקסט. **בדב אין שום כתיבה למניצ'ט.**
  if (req.query.gift !== undefined) {
    if (req.method !== "POST") return res.status(405).json({ ok: false });
    if (!RU || !RT) return res.status(503).json({ ok: false, error: "no_store" });
    try {
      const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || String(req.headers["x-real-ip"] || "");
      const out = await giftEvent(req.body, ip, req.headers.origin || "", {
        redis: (cmd) => redisPost(RU, RT, cmd),
        tag: giftTag,
        writeMc: !!process.env.MANYCHAT_TOKEN && process.env.VERCEL_ENV !== "preview",
      });
      return res.status(out.status).json(out.json);
    } catch (e) { return res.status(500).json({ ok: false, error: "store_failed" }); }
  }
  // **"שילמו ולא נרשמו". v8.50.** כל 5 דקות, מוורסל בלבד. ראה `api/_paywatch.js`.
  // מייל אחד לכל אישה ששילמה לפני 20 דקות ואין לה שורה בשרת.
  if (req.query.paywatch !== undefined) {
    const auth = req.headers.authorization || "";
    if (!process.env.CRON_SECRET || auth !== `Bearer ${process.env.CRON_SECRET}`) return res.status(401).json({ ok: false, error: "unauthorized" });
    if (!RU || !RT) return res.status(503).json({ ok: false, error: "no_store" });
    try {
      const chatOf = async (phone) => {
        const p = String(phone || "").replace(/[^\d]/g, "");
        if (!p || !process.env.MANYCHAT_TOKEN) return "";
        const f = await mc(`/fb/subscriber/findByCustomField?field_id=${MC_WA_PHONE_FIELD}&field_value=${encodeURIComponent(p)}`);
        const d = f && f.ok && f.j && f.j.data;
        const sub = Array.isArray(d) ? d[0] : d;
        return sub && sub.id ? `https://app.manychat.com/fb111742985290180/chat/${sub.id}` : "";
      };
      const out = await payWatch((cmd) => redisPost(RU, RT, cmd), { send: sendReport, chatOf });
      // דף המתנה, v8.52: תגיות שמניצ'ט דחה בזמן האישור. תקלה כאן אינה נוגעת בשאר.
      let gift = null;
      if (process.env.MANYCHAT_TOKEN && process.env.VERCEL_ENV !== "preview") {
        try { gift = await giftRetry({ redis: (cmd) => redisPost(RU, RT, cmd), tag: giftTag }); } catch (e) { gift = { error: true }; }
      }
      return res.status(200).json({ ok: true, ...out, gift });
    } catch (e) { return res.status(500).json({ ok: false, error: "watch_failed" }); }
  }
  // **השדה "סוף גישה" במניצ'ט. v9.09.** כל שעה מוורסל, ובמנהל ידנית (`?endsync`, תצוגה
  // בלבד, ו-`&run=1` כותב). ראה `api/_endsync.js`. הרשימה נבנית באותו מסלול בדיוק של
  // מסך הניהול, ולכן התאריך הוא אותו `until` שהכרטיס מציג. **בדב לא נכתב דבר**, כי לדב
  // אותו מניצ'ט כמו לייצור (v8.02).
  if (req.query.endsync !== undefined && !req.__endsync) {
    const auth = req.headers.authorization || "";
    const cron = !!process.env.CRON_SECRET && auth === `Bearer ${process.env.CRON_SECRET}`;
    const owner = !!process.env.ADMIN_KEY && keyOf(req) === process.env.ADMIN_KEY;
    if (!cron && !owner) return res.status(401).json({ ok: false, error: "unauthorized" });
    if (!RU || !RT) return res.status(503).json({ ok: false, error: "no_store" });
    const writeMc = !!process.env.MANYCHAT_TOKEN && process.env.VERCEL_ENV !== "preview";
    // **מתג ב-Redis, `mc:endsync:on`.** עד שרון רואה כמה נשים ואיזה תאריכים ומאשר, הריצה
    // השעתית רק סופרת ושומרת דוח ב-`mc:endsync:last`, ולא כותבת למניצ'ט.
    let on = false;
    try { on = (await redisPost(RU, RT, ["GET", "mc:endsync:on"])) === "1"; } catch (e) { on = false; }
    const live = writeMc && (req.query.run === "1" ? owner : (cron && on));
    try {
      let body = null;
      const fake = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { body = b; return this; }, setHeader() {}, end() {} };
      await handler({ method: "GET", query: { key: process.env.ADMIN_KEY }, headers: {}, __endsync: true }, fake);
      if (!body || !body.ok || !Array.isArray(body.women)) return res.status(502).json({ ok: false, error: "list_failed" });
      // v9.11: יום הגישה האחרון לכל מי שזכאית להתראת מסלולי ההמשך, לשימוש `api/notify.js`.
      // **בלי קשר למתג של מניצ'ט**, כי זו רשומה אצלנו בלבד. נבנית בצד ומוחלפת ב-RENAME, כדי
      // שמי שקנתה מנוי בינתיים תצא מהרשימה. תקלה כאן אינה עוצרת את הכתיבה למניצ'ט.
      try {
        const cp = Object.entries(contPushTargets(body.women, body.today)).flat();
        if (cp.length) {
          await redisPost(RU, RT, ["DEL", CONT_END_KEY + ":new"]);
          await redisPost(RU, RT, ["HSET", CONT_END_KEY + ":new", ...cp]);
          await redisPost(RU, RT, ["RENAME", CONT_END_KEY + ":new", CONT_END_KEY]);
        } else {
          await redisPost(RU, RT, ["DEL", CONT_END_KEY]);
        }
      } catch (e) {}
      let sent = await redisPost(RU, RT, ["HGETALL", END_SENT_KEY]) || {};
      if (Array.isArray(sent)) { const flat = sent; sent = {}; for (let i = 0; i < flat.length; i += 2) sent[flat[i]] = flat[i + 1]; }
      mcPace = 150;
      let out;
      try {
        out = await endSync({
          women: body.women, today: body.today, sent, live,
          cap: Math.min(300, Math.max(1, parseInt(req.query.cap, 10) || 150)),
          find: async (phone) => {
            const f = await mc(`/fb/subscriber/findByCustomField?field_id=${MC_WA_PHONE_FIELD}&field_value=${encodeURIComponent(phone)}`);
            if (f.off || !f.ok) return { ok: false };
            const d = f.j && f.j.data;
            const sub = Array.isArray(d) ? d[0] : d;
            const tags = sub && Array.isArray(sub.tags) ? sub.tags.map((t) => String((t && t.name) || "")) : null;
            return { ok: true, id: sub && sub.id ? sub.id : "", tags };
          },
          write: async (id, date) => {
            const w = await mc("/fb/subscriber/setCustomField", { subscriber_id: id, field_id: MC_END_FIELD, field_value: date });
            return !!w.ok;
          },
          tagApp: async (id) => {
            const t = await mc("/fb/subscriber/addTagByName", { subscriber_id: id, tag_name: APP_TAG });
            return !!t.ok;
          },
        });
      } finally { mcPace = 0; }
      const pairs = Object.entries(out.store || {}).flat();
      if (pairs.length) await redisPost(RU, RT, ["HSET", END_SENT_KEY, ...pairs]);
      const { store, ...report } = out;
      try { await redisPost(RU, RT, ["SET", "mc:endsync:last", JSON.stringify({ at: new Date().toISOString(), live, ...report }), "EX", "604800"]); } catch (e) {}
      // **השדה "מצב התקנה", v9.51.** אותה רשימה, באותה ריצה. ראה `api/_instsync.js`. מתג משלו,
      // `mc:instsync:on`, ובמנהל `&instrun=1` כותב. **תקלה כאן לעולם אינה נוגעת בתשובה של
      // "סוף גישה לתוכנית".**
      let inst = null;
      try { inst = await runInstSync(body, { RU, RT, cron, owner, writeMc, instrun: req.query.instrun === "1" }); } catch (e) { inst = { error: "inst_failed" }; }
      return res.status(200).json({ ok: true, live, ...report, inst });
    } catch (e) { return res.status(500).json({ ok: false, error: "endsync_failed" }); }
  }
  // **בדיקה מול מניצ'ט, הרצת ניסיון. v9.45.** ראה `api/_mcrecon.js`. כל שעה מוורסל, עד 100
  // נשים שעוד לא נבדקו היום. **קריאה בלבד ממניצ'ט, ושום דבר לא נכתב לשורות בשרת.** מנהל:
  // `?mcrecon` מציג את הדף, `&run=1` מריץ סבב, `&format=json` מחזיר נתונים.
  if (req.query.mcrecon !== undefined && !req.__endsync) {
    const auth = req.headers.authorization || "";
    const cron = !!process.env.CRON_SECRET && auth === `Bearer ${process.env.CRON_SECRET}`;
    const owner = !!process.env.ADMIN_KEY && keyOf(req) === process.env.ADMIN_KEY;
    if (!cron && !owner) return res.status(401).json({ ok: false, error: "unauthorized" });
    if (!RU || !RT) return res.status(503).json({ ok: false, error: "no_store" });
    const toObj = (v) => { if (!Array.isArray(v)) return v || {}; const o = {}; for (let i = 0; i < v.length; i += 2) o[v[i]] = v[i + 1]; return o; };
    try {
      let last = null;
      if (cron || req.query.run === "1") {
        if (!process.env.MANYCHAT_TOKEN) return res.status(503).json({ ok: false, error: "no_manychat" });
        let body = null;
        const fake = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { body = b; return this; }, setHeader() {}, end() {} };
        await handler({ method: "GET", query: { key: process.env.ADMIN_KEY }, headers: {}, __endsync: true }, fake);
        if (!body || !body.ok || !Array.isArray(body.women)) return res.status(502).json({ ok: false, error: "list_failed" });
        const today = body.today || israelDay(0);
        const targets = reconTargets(body.women, today);
        const day = toObj(await redisPost(RU, RT, ["HGETALL", RECON_DAY]));
        // v9.47: סוף הגישה שהשרת מחשב, ומה שהוא כבר כתב. תקלה בקריאה: לא משווים את השדה בריצה הזאת.
        const ends = endTargets(body.women, today);
        let sentEnd = null;
        try { sentEnd = toObj(await redisPost(RU, RT, ["HGETALL", END_SENT_KEY])); } catch (e) { sentEnd = null; }
        try { await redisPost(RU, RT, ["SET", RECON_NOMAIL, JSON.stringify(noMailList(body.noEmail, today)), "EX", "604800"]); } catch (e) {}
        mcPace = 150;
        let out;
        try {
          out = await reconRun({
            targets, today, day, ends: sentEnd ? ends : null, sent: sentEnd,
            cap: Math.min(300, Math.max(1, parseInt(req.query.cap, 10) || RECON_CAP)),
            find: async (phone) => {
              const f = await mc(`/fb/subscriber/findByCustomField?field_id=${MC_WA_PHONE_FIELD}&field_value=${encodeURIComponent(phone)}`);
              if (f.off || !f.ok) return { ok: false };
              const d = f.j && f.j.data;
              const list = Array.isArray(d) ? d : d ? [d] : [];
              // תשובה בלי תגיות או בלי שדות אינה שלמה, ולא משווים לפיה.
              if (list.some((x) => !x || !Array.isArray(x.tags) || x.custom_fields === undefined)) return { ok: false };
              return { ok: true, list };
            },
            getRow: async (phone) => {
              const raw = await redisPost(RU, RT, ["HGET", "mc:rows", phone]);
              if (!raw) return null;
              return JSON.parse(raw);
            },
          });
        } finally { mcPace = 0; }
        const pairs = Object.entries(out.found).flatMap(([p, r]) => [p, JSON.stringify(r)]);
        if (pairs.length) await redisPost(RU, RT, ["HSET", RECON_FOUND, ...pairs]);
        // מי שכבר אינה ברשימה, או שעכשיו אין לה הבדל, יוצאת מהדף.
        const found0 = toObj(await redisPost(RU, RT, ["HGETALL", RECON_FOUND]));
        const gone = Object.keys(found0).filter((p) => !targets[p] && !out.found[p]).concat(out.clear);
        if (gone.length) await redisPost(RU, RT, ["HDEL", RECON_FOUND, ...gone]);
        const dpairs = Object.entries(out.day).flat();
        if (dpairs.length) await redisPost(RU, RT, ["HSET", RECON_DAY, ...dpairs]);
        last = { at: new Date().toISOString(), targets: out.targets, checkedToday: out.checkedToday, ran: out.ran, failed: out.failed, found: Object.keys(out.found).length };
        try { await redisPost(RU, RT, ["SET", RECON_LAST, JSON.stringify(last), "EX", "604800"]); } catch (e) {}
        if (cron || req.query.format === "json") return res.status(200).json({ ok: true, ...last });
      }
      const found = {};
      for (const [p, raw] of Object.entries(toObj(await redisPost(RU, RT, ["HGETALL", RECON_FOUND])))) { try { found[p] = JSON.parse(raw); } catch (e) {} }
      if (!last) { try { last = JSON.parse(await redisPost(RU, RT, ["GET", RECON_LAST]) || "null"); } catch (e) { last = null; } }
      let noMail = [];
      try { noMail = JSON.parse(await redisPost(RU, RT, ["GET", RECON_NOMAIL]) || "[]"); } catch (e) { noMail = []; }
      if (req.query.format === "json") return res.status(200).json({ ok: true, last, found, noMail });
      res.setHeader("content-type", "text/html; charset=utf-8");
      return res.status(200).send(reconHtml({ found, last, noMail }));
    } catch (e) { mcPace = 0; return res.status(500).json({ ok: false, error: "mcrecon_failed" }); }
  }
  // הסריקה היומית שמורידה את התגית כשהמנוי הסתיים. מוורסל בלבד.
  if (req.query.subsweep !== undefined) {
    const auth = req.headers.authorization || "";
    if (!process.env.CRON_SECRET || auth !== `Bearer ${process.env.CRON_SECRET}`) return res.status(401).json({ ok: false, error: "unauthorized" });
    if (!RU || !RT) return res.status(503).json({ ok: false, error: "no_store" });
    try {
      const out = await subSweep(subDeps(RU, RT, "סריקה יומית"), israelDay(0), new Date().toISOString());
      return res.status(200).json({ ok: true, checked: out.checked, ended: out.ended.length, untagged: out.untagged.length, failed: out.failed.length });
    } catch (e) { return res.status(500).json({ ok: false, error: "sweep_failed" }); }
  }
  // סוף הקפאה ביום החזרה, ותגית ההקפאה יורדת במניצ'ט. מוורסל בלבד. v8.20.
  if (req.query.freezesweep !== undefined) {
    const auth = req.headers.authorization || "";
    if (!process.env.CRON_SECRET || auth !== `Bearer ${process.env.CRON_SECRET}`) return res.status(401).json({ ok: false, error: "unauthorized" });
    if (!RU || !RT) return res.status(503).json({ ok: false, error: "no_store" });
    try {
      const writeMc = !!process.env.MANYCHAT_TOKEN && process.env.VERCEL_ENV !== "preview";
      const untag = async (phone) => {
        // לא דרך mcFind, כי שם תקלה ו"לא נמצאה" נראות אותו דבר, ותקלה כאן חייבת לנסות שוב.
        const p = String(phone || "").replace(/[^\d]/g, "");
        if (!p) return true;
        const f = await mc(`/fb/subscriber/findByCustomField?field_id=${MC_WA_PHONE_FIELD}&field_value=${encodeURIComponent(p)}`);
        if (f.off || !f.ok) return false;
        const d = f.j && f.j.data;
        const sub = Array.isArray(d) ? d[0] : d;
        if (!sub || !sub.id) return true;
        const w = await mc("/fb/subscriber/removeTagByName", { subscriber_id: sub.id, tag_name: MC_FREEZE_TAG });
        return !!w.ok;
      };
      const out = await freezeSweep({ RU, RT, today: israelDay(0), at: new Date().toISOString(), writeMc, untag });
      return res.status(200).json({ ok: true, checked: out.checked, ended: out.ended.length, failed: out.failed.length });
    } catch (e) { return res.status(500).json({ ok: false, error: "sweep_failed" }); }
  }
  // **תיקון השמות השבועי. v8.00.** ראה `api/_namefix.js`. יושב כאן ולא בקובץ חדש, כי
  // בוורסל יש תקרה של 12 פונקציות. **מוורסל ביום חמישי**, או מהמנהל לתצוגה מקדימה.
  if (req.query.namefix !== undefined) {
    const auth = req.headers.authorization || "";
    const cron = !!process.env.CRON_SECRET && auth === `Bearer ${process.env.CRON_SECRET}`;
    // **תצוגה מקדימה לכל מפתח של המשרד**, כי היא קריאה בלבד ומראה את מה שהמסך כבר מראה.
    // **ריצה אמיתית ידנית, `run=1`, למנהל בלבד.**
    let staff = false, owner = false, by = "";
    if (!cron) { const who = await whoIs(key, RU, RT); staff = !!who.ok; owner = staff && who.owner; by = owner ? "מנהל" : String(who.name || "עובדת").slice(0, 40); }
    if (!cron && !staff) return res.status(401).json({ ok: false, error: "unauthorized" });
    // ===== המסך במסך הניהול. v8.02, ומ-v8.08 גם לקוד עובדת =====
    // רון, 11.10.2026: "מאשר", לפתוח לטלי. **מי ששמרה נקבע כאן מהקוד ולא מהמסך**, ונרשם
    // ביומן לצד השם הישן. הריצה הידנית בכתובת (`run=1`) ויום חמישי לא השתנו.
    // **הלחיצה של רון היא האישור**, ולכן כאן אין צורך ב-`NAMEFIX_LIVE`. המתג בוורסל נשאר רק
    // לריצה האוטומטית של יום חמישי. רון אישר את זה, 11.10.2026.
    if (!cron && (req.query.screen !== undefined || req.method === "POST")) {
      if (!RU || !RT) return res.status(500).json({ ok: false, error: "no_store" });
      let body = req.body;
      if (typeof body === "string") { try { body = JSON.parse(body); } catch (e) { body = {}; } }
      body = body || {};
      if (req.method === "GET") {
        try {
          const raw = await redis(RU, RT, "GET", NAMEFIX_REPORT);
          const rep = raw ? JSON.parse(raw) : null;
          if (rep && rep.at && Date.now() - Date.parse(rep.at) < NAMEFIX_REPORT_DAYS * 86400000) return res.status(200).json({ ok: true, ...rep });
        } catch (e) {}
        const out = await nameFix({ RU, RT, live: false, cap: NAME_CAP, batch: false });
        if (!out.ok) return res.status(500).json({ ok: false, error: out.error });
        try { return res.status(200).json({ ok: true, ...JSON.parse(await redis(RU, RT, "GET", NAMEFIX_REPORT)) }); }
        catch (e) { return res.status(500).json({ ok: false, error: "store_failed" }); }
      }
      // **בדב לא כותבים.** לדב יש אותו חיבור למניצ'ט כמו לייצור, ולכן לחיצה שם הייתה משנה
      // שמות של נשים אמיתיות, בלי שהשרת של הייצור יידע. בדב בודקים רק את הפתיחה והרשימות.
      if (process.env.VERCEL_ENV === "preview" && process.env.NAMEFIX_LIVE !== "1") return res.status(409).json({ ok: false, error: "preview" });
      // "תקני את כל ה-..." · קבוצה אחת בכל קריאה, והמסך ממשיך לבד עד הסוף.
      if (body.fixAll) {
        const skip = new Set((Array.isArray(body.skip) ? body.skip : []).map(String));
        let prefer = new Set();
        try {
          const raw = await redis(RU, RT, "GET", NAMEFIX_REPORT);
          if (raw) prefer = new Set((JSON.parse(raw).items || []).filter((x) => x.cat === "excel" || x.cat === "clean").map((x) => String(x.phone)));
        } catch (e) {}
        const out = await nameFix({ RU, RT, live: true, cap: NAMEFIX_SCREEN_BATCH, batch: true, prefer, skip, by });
        if (!out.ok) return res.status(500).json({ ok: false, error: out.error });
        return res.status(200).json({ ok: true, fixed: out.fixedPhones, failed: out.failedPhones, more: out.more });
      }
      // שם אחד שרון בחר: מהאקסל, או שהקליד בעצמו.
      if (body.setName) {
        const phone = String(body.setName.phone || "").replace(/[^\d]/g, "");
        const first = String(body.setName.first || "").replace(/\s+/g, " ").trim().slice(0, 40);
        const last = String(body.setName.last || "").replace(/\s+/g, " ").trim().slice(0, 40);
        if (!phone || !first) return res.status(400).json({ ok: false, error: "missing_name" });
        if (!process.env.MANYCHAT_TOKEN) return res.status(500).json({ ok: false, error: "no_mc" });
        try {
          // **השם הישן נשמר לפני הכתיבה**, כמו בתיקון האוטומטי.
          await redis(RU, RT, "LPUSH", NAMEFIX_LOG, JSON.stringify({ at: new Date().toISOString(), phone, email: String(body.setName.email || ""), from: body.setName.from || null, to: { first, last }, cat: "screen", by }));
          await redis(RU, RT, "LTRIM", NAMEFIX_LOG, "0", "1999");
        } catch (e) { return res.status(500).json({ ok: false, error: "store_failed" }); }
        const r = await mcPush({ phone, hasName: true, first, last });
        if (r !== "ok") return res.status(200).json({ ok: false, error: r });
        try { await mcSetName(RU, RT, phone, first, last); } catch (e) {}
        await bumpRev(RU, RT);
        await nameReportDrop(RU, RT, [phone]);
        return res.status(200).json({ ok: true });
      }
      // "להשאיר": השם שלה נשאר, והיא לא חוזרת לרשימה.
      if (body.keep) {
        const phone = String(body.keep).replace(/[^\d]/g, "");
        if (!phone) return res.status(400).json({ ok: false });
        try { await redis(RU, RT, "HSET", NAMEFIX_KEEP, phone, JSON.stringify({ at: new Date().toISOString(), by })); }
        catch (e) { return res.status(500).json({ ok: false, error: "store_failed" }); }
        await nameReportDrop(RU, RT, [phone]);
        return res.status(200).json({ ok: true });
      }
      return res.status(400).json({ ok: false });
    }
    // **כתיבה רק כשרון הדליק `NAMEFIX_LIVE=1` בוורסל**, אחרי שראה תצוגה מקדימה ואישר. עד אז
    // גם ההרצה של יום חמישי היא תצוגה מקדימה בלבד.
    const liveOn = process.env.NAMEFIX_LIVE === "1";
    const live = liveOn && (cron || (owner && req.query.run === "1"));
    const cap = owner && req.query.max ? Math.min(200, Math.max(1, parseInt(req.query.max, 10) || NAME_CAP)) : NAME_CAP;
    // הריצה הידנית של המנהל היא בקבוצות, כדי שמאות שמות בשבוע הראשון ייכנסו בזמן הריצה.
    const out = await nameFix({ RU, RT, live, cap, batch: live && !cron });
    const mail = cron || req.query.mail === "1";
    if (mail && out.html) out.emailed = await sendReport("MyPrime · תיקון שמות שבועי · " + israelDay(0), out.html);
    if (staff && req.query.format !== "json" && out.html) {
      res.setHeader("content-type", "text/html; charset=utf-8");
      return res.status(200).send(out.html);
    }
    const { html, ...rest } = out;
    return res.status(out.ok ? 200 : 500).json(rest);
  }
  // **מפתח לדוח בלבד, `REPORT_KEY`. v8.16.** פותח את רשימת המסלולים ושום דבר אחר, כדי
  // שהסקריפט בגוגל שיטס לא יחזיק את מפתח המנהל. **בלי המשתנה בוורסל הוא אינו קיים.**
  const reportKey = process.env.REPORT_KEY || "";
  if (req.method === "GET" && req.query.tracks !== undefined && reportKey && key.length === reportKey.length && key === reportKey) {
    return sendTracks(res, RU, RT, String(req.query.tracks) === "360");
  }
  // v9.12: המונים של מסלולי ההמשך לדשבורד, באותו מפתח דוח. גם בכותרת `x-report-key`.
  // v9.19: ובנוסף `CONTSTATS_KEY`, מפתח נפרד לדשבורד שפותח את המונים האלה בלבד. בלי המשתנה אין שינוי.
  const repKey = key || String((req.headers || {})["x-report-key"] || "").trim();
  const contKey = process.env.CONTSTATS_KEY || "";
  const keyIs = (k) => !!k && repKey.length === k.length && repKey === k;
  if (req.method === "GET" && req.query.contstats !== undefined && (keyIs(reportKey) || keyIs(contKey))) {
    if (!RU || !RT) return res.status(503).json({ ok: false, error: "no_store" });
    let stats;
    try { stats = await contStats((cmds) => redisPipe(RU, RT, cmds), israelDay(0)); }
    catch (e) { return res.status(502).json({ ok: false, error: "read_failed" }); }
    // v9.23: נשים שהגיעו ליום 70, מאותה רשימה של מסך הניהול. תקלה בבנייה אינה מפילה את המונים,
    // והשדות האלה בלבד חוזרים null.
    let list = null;
    try {
      let body = null;
      const fake = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { body = b; return this; }, setHeader() {}, end() {} };
      if (process.env.ADMIN_KEY) await handler({ method: "GET", query: { key: process.env.ADMIN_KEY }, headers: {}, __endsync: true }, fake);
      if (body && body.ok && Array.isArray(body.women)) list = day70List(body.women);
    } catch (e) { list = null; }
    return res.status(200).json(addDay70(stats, list));
  }
  // v9.21: תאריכי המנוי לדשבורד, לכל מייל. באותם מפתחות של המונים, קריאה בלבד. `subStart` הוא היום
  // שבו המנוי מתחיל לתת גישה (סוף התוכנית כשקנתה לפניו), ו-`subUntil` סוף הגישה מהמנוי. **התאריך
  // שדף התשלום מחשב אינו סוף הגישה האמיתי**, כי הוא אינו יודע כמה ימים נשארו לה בתוכנית.
  if (req.method === "GET" && req.query.subdates !== undefined && (keyIs(reportKey) || keyIs(contKey))) {
    if (!RU || !RT) return res.status(503).json({ ok: false, error: "no_store" });
    try {
      const raw = await redisPost(RU, RT, ["HGETALL", SUB_HASH]);
      const fl = {};
      if (Array.isArray(raw)) { for (let i = 0; i < raw.length; i += 2) fl[raw[i]] = raw[i + 1]; } else if (raw && typeof raw === "object") Object.assign(fl, raw);
      const rows = Object.keys(fl).map((em) => {
        const r = parseSubRec(fl[em]);
        if (!r || !r.paidUntil) return null;
        return { email: em, plan: recPlan(r), firstCharge: r.firstCharge || "", lastCharge: r.lastCharge || "", subStart: subShifted(r.firstCharge || "", r) || "", subUntil: r.paidUntil, shiftDays: Number(r.shift) || 0, status: subStatus(r, israelDay(0)), payEmail: (r.payEmail && String(r.payEmail).toLowerCase() !== em) ? String(r.payEmail).toLowerCase() : "" };
      }).filter(Boolean).sort((a, b) => (a.firstCharge < b.firstCharge ? -1 : 1));
      return res.status(200).json({ ok: true, count: rows.length, rows });
    } catch (e) { return res.status(502).json({ ok: false, error: "read_failed" }); }
  }
  const me = await whoIs(key, RU, RT);
  if (!me.ok) return res.status(401).json({ ok: false, error: "unauthorized" });

  // **"היה שינוי?"**, כל 15 שניות מהמסך. מספר אחד, ולכן כמעט אינו עולה זמן. v7.95.
  if (req.method === "GET" && req.query.rev !== undefined) {
    let rev = "0";
    try { rev = String((await redis(RU, RT, "GET", ADMIN_REV)) || "0"); } catch (e) { return res.status(200).json({ ok: false }); }
    return res.status(200).json({ ok: true, rev });
  }

  // **רשימת המסלולים לדוח הביטולים בגוגל שיטס. v8.15.** מנהל בלבד, קריאה בלבד.
  // GET /api/admin?tracks&key=<ADMIN_KEY> -> { ok, count, rows: [{ phone, track, start }] }
  // GET /api/admin?tracks=360&key=...       -> אותו מבנה, נשות 360 בלבד. v8.18
  if (req.method === "GET" && req.query.tracks !== undefined) {
    if (!me.owner) return res.status(403).json({ ok: false, error: "owner_only" });
    return sendTracks(res, RU, RT, String(req.query.tracks) === "360");
  }

  // ההשוואה בין מניצ'ט לגיליון, לשבעת הימים האחרונים.
  if (req.method === "GET" && req.query.mcstatus !== undefined) {
    if (!RU || !RT) return res.status(200).json({ ok: true, configured: false });
    try {
      const days = [0, 1, 2, 3, 4, 5, 6].map((o) => israelDay(o));
      const st = await mcStatus(RU, RT, days);
      return res.status(200).json({ ok: true, configured: !!process.env.MC_SYNC_SECRET, ...st });
    } catch (e) { return res.status(200).json({ ok: false, error: "read_failed" }); }
  }

  // **ביטול מנוי חודשי, מהכרטיס אל דף התשלום. v8.10.** כל מפתח של המשרד, כמו כל פעולה אחרת
  // במסך. **רק תשובה 200 משם משנה משהו אצלנו**, וכל השאר נאמר לפקידה כביטול שנכשל.
  if (req.method === "POST" && req.body && (typeof req.body === "string" ? req.body.includes("subCancel") : req.body.subCancel)) {
    let body = req.body;
    if (typeof body === "string") { try { body = JSON.parse(body); } catch (e) { body = {}; } }
    if (!RU || !RT) return res.status(500).json({ ok: false, error: "no_store" });
    const by = me.owner ? (String((body && body.by) || "").trim().slice(0, 40) || "מנהל") : me.name;
    const out = await cancelSub({ email: String((body && body.subCancel) || ""), by, src: "admin" }, subDeps(RU, RT, by), new Date().toISOString(), israelDay(0));
    return res.status(out.status).json(out.json);
  }

  // **שיוך ידני של חברה למזמינה. v8.41.** כל מפתח של המשרד. `refLink` הוא המייל של החברה, ו-`refFrom`
  // הקוד או המייל של המזמינה. עובר באותו `refCharge`, ושורה ביומן של שתיהן.
  if (req.method === "POST" && req.body && (typeof req.body === "string" ? req.body.includes("refLink") : req.body.refLink)) {
    let body = req.body;
    if (typeof body === "string") { try { body = JSON.parse(body); } catch (e) { body = {}; } }
    if (!RU || !RT) return res.status(500).json({ ok: false, error: "no_store" });
    const by = me.owner ? (String((body && body.by) || "").trim().slice(0, 40) || "מנהל") : me.name;
    const rpost = (cmd) => redisPost(RU, RT, cmd);
    const phonesOf = async (email) => Object.keys(JSON.parse((await redisPost(RU, RT, ["HGET", "mc:byemail", email])) || "{}"));
    try {
      const out = await refLink(body.refFrom, body.refLink, rpost, phonesOf);
      if (out.status === 200 && out.json.from && out.json.friend) {
        const note = async (email, entry) => {
          let cur = {};
          const old = await redis(RU, RT, "HGET", "admin:overrides", email);
          if (old) cur = JSON.parse(old) || {};
          const log = Array.isArray(cur.log) ? cur.log.slice() : [];
          log.unshift({ at: new Date().toISOString(), by, ...entry });
          cur.log = await capLog((c) => redisPost(RU, RT, c), email, log);
          await redisPost(RU, RT, ["HSET", "admin:overrides", email, JSON.stringify(cur)]);
        };
        try { await note(out.json.friend, { field: "refby", to: out.json.from }); await note(out.json.from, { field: "reffriend", to: out.json.friend }); } catch (e) {}
        try { await bumpRev(RU, RT); } catch (e) {}
      }
      return res.status(out.status).json(out.json);
    } catch (e) { return res.status(500).json({ ok: false, error: "store_failed" }); }
  }

  // ייבוא הגיליון לשרת, פעם אחת. v7.66. **מנהל בלבד**, וכותב אך ורק ל-mc:.
  if (req.method === "POST" && req.body && req.body.mcImport) {
    if (!me.owner) return res.status(403).json({ ok: false, error: "owner_only" });
    if (!RU || !RT) return res.status(500).json({ ok: false, error: "no_store" });
    const url = process.env.ACCESS_SHEET_CSV_URL;
    if (!url) return res.status(500).json({ ok: false, error: "no_sheet" });
    let text;
    try { text = await fetchSheetText(url, RU, RT); }
    catch (e) { return res.status(502).json({ ok: false, error: "sheet_failed" }); }
    try {
      const out = await mcImportSheet(text, parseCsvLine, RU, RT);
      return res.status(200).json({ ok: true, ...out });
    } catch (e) { return res.status(500).json({ ok: false, error: "write_failed" }); }
  }

  // **התראת ניסיון לטלפון אחד. v8.62. מנהל בלבד.** רון רוצה לראות בטלפון שלו איך נראית
  // התראת בוקר באורכים שונים, לפני שענת כותבת אותן. נשלחת רק למכשירים שרשומים למייל
  // שהוקלד, ולעולם לא לרשימה כולה. שום רישום של שליחה אינו נכתב.
  if (req.method === "POST" && req.body && req.body.testPush) {
    if (!me.owner) return res.status(403).json({ ok: false, error: "owner_only" });
    if (!RU || !RT) return res.status(500).json({ ok: false, error: "no_store" });
    const PUB = process.env.VAPID_PUBLIC, PRIV = process.env.VAPID_PRIVATE;
    if (!PUB || !PRIV) return res.status(500).json({ ok: false, error: "no_vapid" });
    const b = req.body;
    const email = String(b.email || "").trim().toLowerCase();
    const title = String(b.title || "").slice(0, 2000), text = String(b.text || "").slice(0, 20000);
    if (!EMAIL_RE.test(email)) return res.status(400).json({ ok: false, error: "bad_email" });
    if (!title && !text) return res.status(400).json({ ok: false, error: "empty" });
    const payload = JSON.stringify({ title, body: text, url: "/", tag: "test-push" });
    const bytes = Buffer.byteLength(payload, "utf8");
    // התקרה של שירותי ההתראות היא 4,096 בתים אחרי ההצפנה, וההצפנה מוסיפה בערך 100.
    if (bytes > TEST_PUSH_MAX) return res.status(200).json({ ok: false, error: "too_long", bytes, max: TEST_PUSH_MAX });
    let subs = [];
    try {
      const flat = toObj(await redis(RU, RT, "HGETALL", "push:subs"));
      for (const k of Object.keys(flat)) {
        try { const j = JSON.parse(flat[k]); if (j && j.sub && String(j.email || "").trim().toLowerCase() === email) subs.push(j.sub); } catch (e) {}
      }
    } catch (e) { return res.status(502).json({ ok: false, error: "store_failed" }); }
    if (!subs.length) return res.status(200).json({ ok: false, error: "no_devices", bytes });
    webpush.setVapidDetails(process.env.VAPID_SUBJECT || "mailto:hello@myprime.co.il", PUB, PRIV);
    let sent = 0, tooLong = 0, failed = 0;
    for (const s of subs) {
      try { await webpush.sendNotification(s, payload, { timeout: 10000 }); sent++; }
      catch (e) { if (e && (e.statusCode === 413 || /too large|payload/i.test(String(e.message || "")))) tooLong++; else failed++; }
    }
    if (!sent && tooLong) return res.status(200).json({ ok: false, error: "too_long", bytes, max: TEST_PUSH_MAX });
    return res.status(200).json({ ok: sent > 0, sent, failed, tooLong, total: subs.length, bytes, max: TEST_PUSH_MAX, ...(sent ? {} : { error: "send_failed" }) });
  }

  // **הודעה חד פעמית לכל המשתתפות הפעילות. v8.81. מנהל בלבד.** רון, על הכתוביות: "רק מי
  // שהתוכנית שלה עדיין פעילה שרשומה להתראות, הודעת מערכת בלי חתימה". בלי `send` רק סופרים.
  // **עם `send` חייבים לשלוח את המספר שהוצג**, כדי שלא תצא לרשימה שגדלה בלי שראה. מי מקבלת:
  // `api/_announce.js`.
  if (req.method === "POST" && req.body && req.body.announce) {
    if (!me.owner) return res.status(403).json({ ok: false, error: "owner_only" });
    if (!RU || !RT) return res.status(500).json({ ok: false, error: "no_store" });
    const b = req.body;
    const title = String(b.title || "").trim().slice(0, 200), text = String(b.text || "").trim().slice(0, 1000);
    if (!title || !text) return res.status(400).json({ ok: false, error: "empty" });
    const today = israelDay(0);
    if (announceQuiet(today)) return res.status(200).json({ ok: false, error: "quiet_day" });
    let targets;
    try { targets = await loadTargets((cmd) => redisPost(RU, RT, cmd), today); }
    catch (e) { return res.status(502).json({ ok: false, error: "store_failed" }); }
    const sum = announceSummary(targets);
    if (!b.send) return res.status(200).json({ ok: true, preview: true, ...sum });
    if (Number(b.expect) !== sum.devices) return res.status(200).json({ ok: false, error: "changed", ...sum });
    const PUB = process.env.VAPID_PUBLIC, PRIV = process.env.VAPID_PRIVATE;
    if (!PUB || !PRIV) return res.status(500).json({ ok: false, error: "no_vapid" });
    const lock = announceLock(today, title, text);
    try {
      const got = await redisPost(RU, RT, ["SET", lock, "1", "NX", "EX", "172800"]);
      if (got !== "OK") return res.status(200).json({ ok: false, error: "already" });
    } catch (e) { return res.status(502).json({ ok: false, error: "store_failed" }); }
    webpush.setVapidDetails(process.env.VAPID_SUBJECT || "mailto:hello@myprime.co.il", PUB, PRIV);
    const payload = JSON.stringify({ title, body: text, url: "/", tag: ANNOUNCE_TAG });
    const out = await announceSend(targets, payload);
    try {
      await redisPost(RU, RT, ["LPUSH", ANNOUNCE_LOG, JSON.stringify({ at: new Date().toISOString(), by: me.name || "מנהל", title, text, ...out, devices: sum.devices })]);
      await redisPost(RU, RT, ["LTRIM", ANNOUNCE_LOG, "0", "49"]);
    } catch (e) { /* הרישום אינו מבטל את מה שכבר נשלח */ }
    return res.status(200).json({ ok: true, ...out, devices: sum.devices });
  }

  // The office codes. Only the owner key may see them or touch them, so a clerk cannot make
  // herself another code or take away someone else's.
  if (req.query.codes !== undefined || (req.method === "POST" && req.body && (req.body.newCode || req.body.dropCode))) {
    if (!me.owner) return res.status(403).json({ ok: false, error: "owner_only" });
    if (!RU || !RT) return res.status(500).json({ ok: false, error: "no_store" });
    let body = req.body;
    if (typeof body === "string") { try { body = JSON.parse(body); } catch (e) { body = {}; } }
    try {
      if (req.method === "POST" && body && body.newCode) {
        const name = String(body.newCode || "").trim().slice(0, 40);
        if (!name) return res.status(400).json({ ok: false, error: "missing_name" });
        const code = makeCode();
        await redis(RU, RT, "HSET", "admin:codes", code, JSON.stringify({ name, by: String(body.by || "").slice(0, 40), at: new Date().toISOString() }));
        return res.status(200).json({ ok: true, code, name });
      }
      if (req.method === "POST" && body && body.dropCode) {
        await redis(RU, RT, "HDEL", "admin:codes", String(body.dropCode));
        return res.status(200).json({ ok: true });
      }
      const flatH = (v) => {
        const out = {};
        if (Array.isArray(v)) { for (let i = 0; i < v.length; i += 2) out[v[i]] = v[i + 1]; return out; }
        return v && typeof v === "object" ? v : out;
      };
      const all = flatH(await redis(RU, RT, "HGETALL", "admin:codes"));
      const codes = Object.keys(all).map((code) => {
        let r = {};
        try { r = JSON.parse(all[code]) || {}; } catch (e) {}
        return { code, name: r.name || "", at: r.at || "" };
      }).sort((a, b) => String(a.name).localeCompare(String(b.name), "he"));
      return res.status(200).json({ ok: true, codes });
    } catch (e) { return res.status(500).json({ ok: false, error: "codes_failed" }); }
  }

  // בנק התשובות. שאלה ותשובה שאושרו, שמהן המסך מציע ניסוח להערה חדשה. הבנק יושב
  // ב-Redis ולא בקוד, כדי שתוספת של רון תיכנס לתוקף מיד בלי העלאת גרסה.
  if (req.method === "GET" && req.query.bank !== undefined) {
    try {
      const raw = await redis(RU, RT, "GET", "admin:faq");
      return res.status(200).json({ ok: true, bank: raw ? JSON.parse(raw) : [] });
    } catch (e) { return res.status(200).json({ ok: false, error: "bank_failed" }); }
  }

  // The notes one woman wrote, and the answers already sent to her. Read on demand when
  // her card is opened, like the ManyChat block: the list screen only needs the count.
  // כל ההערות הפתוחות בבת אחת, לתור המענה. הרשימה קטנה כי היא רק מי שממתינה,
  // ולכן זה נשאר קריאה אחת ולא אחת לכל שורה.
  if (req.method === "GET" && req.query.notes === "all") {
    try {
      let pend = (await redis(RU, RT, "HGETALL", "notes:pending")) || {};
      if (Array.isArray(pend)) {
        const flat = pend; pend = {};
        for (let i = 0; i < flat.length; i += 2) pend[flat[i]] = flat[i + 1];
      }
      const mails = Object.keys(pend).filter((e) => parseInt(pend[e], 10) > 0).slice(0, 60);
      const out = {};
      for (const em of mails) {
        const [rawNotes, rawReplies] = await Promise.all([
          redis(RU, RT, "LRANGE", `notes:${em}`, "0", "40"),
          redis(RU, RT, "HGET", "notes:replies", em),
        ]);
        out[em] = {
          notes: (rawNotes || []).map((x) => { try { return JSON.parse(x); } catch (e) { return null; } }).filter(Boolean),
          replies: rawReplies ? JSON.parse(rawReplies) : [],
        };
      }
      return res.status(200).json({ ok: true, all: out });
    } catch (e) { return res.status(200).json({ ok: false, error: "notes_failed" }); }
  }

  if (req.method === "GET" && req.query.notes) {
    const em = String(req.query.notes).trim().toLowerCase();
    try {
      const [rawNotes, rawReplies] = await Promise.all([
        redis(RU, RT, "LRANGE", `notes:${em}`, "0", "40"),
        redis(RU, RT, "HGET", "notes:replies", em),
      ]);
      const notes = (rawNotes || []).map((x) => { try { return JSON.parse(x); } catch (e) { return null; } }).filter(Boolean);
      const replies = rawReplies ? JSON.parse(rawReplies) : [];
      return res.status(200).json({ ok: true, notes, replies });
    } catch (e) { return res.status(200).json({ ok: false, error: "notes_failed" }); }
  }

  // **נתוני השימוש של אישה אחת, כשהכרטיס שלה נפתח. v7.53.** עד כאן הרשימה משכה את
  // כולן בבת אחת בכל טעינה: 927 אלף בתים ל-466 נשים, ו-Upstash אינו מחזיר יותר מ-10
  // מיליון בבקשה, כלומר המסך היה נשבר בסביבות 5,300 נשים. **הרשימה עצמה מעולם לא
  // השתמשה בהם**, רק הכרטיס.
  if (req.method === "GET" && req.query.usage) {
    const em = String(req.query.usage).trim().toLowerCase();
    if (!RU || !RT) return res.status(200).json({ ok: false, error: "no_store" });
    try {
      const raw = await redis(RU, RT, "HGET", "admin:usage", em);
      let usage = null;
      if (raw) { try { usage = JSON.parse(raw); } catch (e) {} }
      // v8.71: היומן ממניצ'ט ומהקניות, באותה פנייה. תקלה בו אינה מפילה את נתוני השימוש.
      let hist = [];
      try { const h = JSON.parse((await redis(RU, RT, "HGET", HIST_KEY, em)) || "[]"); if (Array.isArray(h)) hist = h; } catch (e) {}
      return res.status(200).json({ ok: true, usage, hist });
    } catch (e) { return res.status(200).json({ ok: false, error: "usage_failed" }); }
  }

  // **v9.01: השורות הישנות של היומן, בלחיצה על "הצגת שורות ישנות".** ראה `api/_logarch.js`.
  // לכל קוד של המשרד, קריאה בלבד. מוחזרות החדשה ראשונה.
  if (req.method === "GET" && req.query.logold) {
    const em = String(req.query.logold).trim().toLowerCase();
    if (!RU || !RT) return res.status(200).json({ ok: false, error: "no_store" });
    try {
      const raw = await redisPost(RU, RT, ["LRANGE", LOG_OLD + em, "0", "-1"]);
      const list = (Array.isArray(raw) ? raw : []).map((x) => { try { return JSON.parse(x); } catch (e) { return null; } }).filter(Boolean).reverse();
      return res.status(200).json({ ok: true, log: list });
    } catch (e) { return res.status(200).json({ ok: false, error: "logold_failed" }); }
  }

  // **v9.50: הפניות שנענו דרך פינג, כשלשונית "פניות" נפתחת.** צ'אט התמיכה כותב
  // `ping:hist:<טלפון>` (RPUSH, JSON לכל פנייה). לכל קוד של המשרד, קריאה בלבד, 200 אחרונות,
  // החדשה ראשונה. **טקסט של לקוחות, ולכן לא נכתב ללוג ואינו עובר ברשימה הכללית.**
  if (req.method === "GET" && req.query.pings !== undefined) {
    const out = await readPings(req.query.pings, RU, RT);
    return res.status(200).json(out);
  }

  // **v8.65: התשלומים שלה בקארדקום, כשלשונית "תשלומים" נפתחת.** ראה `api/_payments.js`.
  // **לכל קוד של המשרד**, החלטת רון. קריאה בלבד, ושום דבר לא נשמר אצלנו.
  if (req.method === "GET" && req.query.payments !== undefined) {
    const out = await fetchPayments({ phone: req.query.phone, email: req.query.payments, year: req.query.year === "1" });
    return res.status(200).json(out);
  }

  // One woman's live state in ManyChat, read when the clerk opens her card. It is per-woman
  // and on demand on purpose: ManyChat has no endpoint that lists everyone carrying a tag,
  // so the only alternative would be one call per row, and the screen would never load.
  if (req.method === "GET" && req.query.mc) {
    if (!process.env.MANYCHAT_TOKEN) return res.status(200).json({ ok: true, off: true });
    let sub = null;
    try { sub = await mcFind(req.query.mc); }
    catch (e) { return res.status(200).json({ ok: false, error: "mc_failed" }); }
    if (!sub) return res.status(200).json({ ok: true, found: false });
    const names = (sub.tags || []).map((t) => t.name);
    const gf = (sub.custom_fields || []).find((f) => f.name === MC_GROUP_FIELD);
    // v8.80: לפי המספר של השדה, כי השם שלו במניצ'ט השתנה ב-30.11.2026.
    const sf = (sub.custom_fields || []).find((f) => f.id === MC_START_FIELD_ID || f.name === MC_START_FIELD);
    return res.status(200).json({
      ok: true,
      found: true,
      // v8.43: כפתור "מניצ'ט" פותח את השיחה איתה שם, לפי המזהה של איש הקשר.
      id: String(sub.id || ""),
      group: (gf && gf.value) || "",
      start: (sf && sf.value) || "",
      tags: {
        demo: names.includes(MC_TAGS.demo),
        full: names.includes(MC_TAGS.full),
        app: names.includes(MC_TAGS.app),
        cancelproc: names.includes(MC_TAGS.cancelproc),
        freeze: names.includes(MC_FREEZE_TAG),
      },
    });
  }

  // Changing her address. Its own route, because it is not a field beside the others: it is
  // the key everything else is filed under, so it writes to ManyChat FIRST and only moves
  // our records once that has actually landed. The other way round would leave her records
  // under an address the source never adopted.
  // "נסחי לי תשובה". A draft for the clerk to read, correct and send - it is never sent to a
  // participant by itself, and nothing here writes anything anywhere. Three things go into
  // it: the knowledge brief in api/_kb.js, which is the only source about how the app
  // behaves; the answer bank, which is what Ron and Tali actually approved and sent before,
  // so their corrections are what the next draft is built on; and where she is in the
  // programme, because the same question has a different answer in week 1 and in week 5.
  //
  // Office matters are deliberately out of scope. Ron: "השאלות של המשרד לא קשורות ולא
  // רלוונטיות בכלל... שאלות שקשורות במשרד צריכות להגיע לוואטסאפ המשרדי." So payment,
  // cancellation, freezing, cohort dates and the WhatsApp group are not answered here at
  // all; the draft says so in one line and stops.
  if (req.method === "POST" && req.body && (typeof req.body === "string" ? req.body.includes("draftFor") : req.body.draftFor)) {
    let body = req.body;
    if (typeof body === "string") { try { body = JSON.parse(body); } catch (e) { body = {}; } }
    const note = String((body && body.draftFor) || "").trim().slice(0, 2000);
    if (!note) return res.status(400).json({ ok: false, error: "empty" });
    const key = process.env.ANTHROPIC_API_KEY;
    if (!key) return res.status(200).json({ ok: false, error: "no_key" });

    const about = (body && body.about) || {};
    const where = [
      about.day ? "היא ביום " + String(about.day).slice(0, 12) + " בתוכנית" : "",
      about.week ? "שבוע " + String(about.week).slice(0, 4) : "",
      about.screen ? 'ההערה נכתבה מהמסך "' + String(about.screen).slice(0, 40) + '"' : "",
    ].filter(Boolean).join(", ");

    // The corrections. Saved answers first, because they are the ones a person approved.
    let bank = [];
    try {
      const raw = await redis(RU, RT, "GET", "admin:faq");
      bank = raw ? JSON.parse(raw) : [];
    } catch (e) { bank = []; }
    const nearby = Array.isArray(body && body.nearby) ? body.nearby.slice(0, 4) : [];
    const pairs = bank.slice(-30).concat(nearby)
      .filter((e) => e && e.q && e.a)
      .map((e) => "ש: " + String(e.q).slice(0, 300) + "\nת: " + String(e.a).slice(0, 900))
      .join("\n\n");

    const system = [
      { type: "text", text:
`את מנסחת טיוטת תשובה עבור המשרד של מיי פריים. משתתפת כתבה הערה מתוך האפליקציה,
ורון או טלי יקראו את מה שתכתבי, יתקנו אותו, וישלחו אותה בעצמם. את לא מדברת איתה.

## החומר שממנו עונים
${KB}

## תשובות שכבר נשלחו בעבר, אחרי שאדם אישר אותן
אם אחת מהן עונה על השאלה, קחי את הניסוח שלה כמעט כמו שהוא. הן מתקנות אותך.

${pairs || "(אין עדיין)"}

## כללים
1. עברית, פנייה בגוף שני נקבה, חם אבל עובדתי. שתיים עד ארבע שורות.
2. **בלי חתימה ובלי שם.** התשובה נכתבת בשם המשרד, ולעולם לא בשמה של ענת.
3. **בלי להבטיח תיקון שלא קרה.** אם היא מדווחת על תקלה, אל תכתבי "תיקנו" ואל
   תבטיחי מתי. אפשר לומר שרשמנו ושזה נבדק.
4. **רק שאלות על האפליקציה.** כסף, ביטול, החזר, הקפאה, תאריך התחלה, מעבר מחזור,
   קבוצת הוואטסאפ, והליווי עצמו הם ענייני משרד. אל תעני עליהם, ואל תמציאי מדיניות.
   במקרה כזה כתבי שורה אחת שמפנה אותה לוואטסאפ של המשרד, וסמני office.
5. **ייעוץ רפואי, תרופות, מצב רפואי והריון: לא עונים.** מפנים לרופא או לדיאטנית.
6. אל תמציאי מסך, כפתור או פיצ'ר שלא כתוב עליו בחומר למעלה. אם החומר לא מכסה,
   מותר לך לחשוב ולהציע תשובה סבירה, אבל אז סמני guess ואמרי במשפט מה לא ידעת.
7. אמוג'י אחד לכל היותר, ורק אם הוא מתאים.

## הפלט
JSON בלבד, בלי שום טקסט אחר:
{"answer":"<הטיוטה>","based":"kb"|"bank"|"office"|"guess","why":"<משפט קצר לפקידה: על מה זה נשען, או מה לא ידעת>"}`,
        cache_control: { type: "ephemeral" } },
    ];

    try {
      const r = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": key,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model: process.env.AI_MODEL || "claude-sonnet-4-6",
          max_tokens: 700,
          system,
          messages: [{ role: "user", content: (where ? where + ".\n\n" : "") + "ההערה שלה:\n" + note }],
        }),
      });
      const j = await r.json();
      if (!r.ok) return res.status(200).json({ ok: false, error: "ai_failed", detail: (j && j.error && j.error.message) || "" });
      const txt = ((j.content || []).find((c) => c.type === "text") || {}).text || "";
      const m = txt.match(/\{[\s\S]*\}/);
      let out = null;
      if (m) { try { out = JSON.parse(m[0]); } catch (e) { out = null; } }
      if (!out || !out.answer) return res.status(200).json({ ok: false, error: "bad_json" });
      return res.status(200).json({
        ok: true,
        answer: String(out.answer).slice(0, 1500),
        based: ["kb", "bank", "office", "guess"].includes(out.based) ? out.based : "guess",
        why: String(out.why || "").slice(0, 300),
      });
    } catch (e) { return res.status(200).json({ ok: false, error: "ai_failed" }); }
  }

  // התעלמות משורה במסך "בעיות בגיליון". נשמרת אצלנו בלבד ולעולם לא נוגעת
  // בגיליון, במניצ'ט או באישה עצמה: **זו החלטה של המשרד על מה להציג לו.**
  if (req.method === "POST" && req.body && (typeof req.body === "string" ? req.body.includes("ignore") : req.body.ignore)) {
    let body = req.body;
    if (typeof body === "string") { try { body = JSON.parse(body); } catch (e) { body = {}; } }
    const ig = body.ignore || {};
    const kind = ig.kind === "dup" ? "dup" : "mail";
    const id = String(ig.id || "").trim();
    const by = me.owner ? String((body && body.by) || "").trim().slice(0, 40) : me.name;
    if (!id) return res.status(400).json({ ok: false, error: "bad_id" });
    if (!RU || !RT) return res.status(500).json({ ok: false, error: "no_store" });
    const field = ignoreKey(kind, id);
    if (ig.on === false) {
      try { await redis(RU, RT, "HDEL", "admin:ignore", field); } catch (e) { return res.status(500).json({ ok: false, error: "write_failed" }); }
      await bumpRev(RU, RT);
      return res.status(200).json({ ok: true });
    }
    // החתימה נלקחת מהקובץ עצמו ולא ממה שהדפדפן שלח, כי היא זו שקובעת מתי
    // ההתעלמות פגה, ואסור שהמסך יוכל לקבוע לה תוקף ארוך יותר.
    let sig = "";
    try {
      const sheetNow = await loadSheet(process.env.ACCESS_SHEET_CSV_URL);
      if (kind === "dup") {
        const w = sheetNow.women.find((x) => x.email === id.toLowerCase());
        if (!w) return res.status(409).json({ ok: false, error: "row_gone" });
        sig = probSig("dup", w);
      } else {
        const r = (sheetNow.noEmail || []).find((x) => x.phone === field.slice(5));
        if (!r) return res.status(409).json({ ok: false, error: "row_gone" });
        sig = probSig("mail", r);
      }
    } catch (e) { return res.status(502).json({ ok: false, error: "sheet_failed" }); }
    try {
      await redis(RU, RT, "HSET", "admin:ignore", field, JSON.stringify({ sig, by, at: new Date().toISOString() }));
      await bumpRev(RU, RT); // מסכים פתוחים אחרים יתעדכנו. v7.95.
    } catch (e) { return res.status(500).json({ ok: false, error: "write_failed" }); }
    return res.status(200).json({ ok: true });
  }

  // A row in the file that carries a phone and no address. She is registered, she paid, and
  // nothing about her exists on any screen, because every record we hold is filed under an
  // address. The clerk supplies one here. It is written into ManyChat, which is where the
  // sheet is exported from, so the file heals itself on the next export; and it is stored on
  // our side at once, so she can sign in tonight rather than whenever that export runs.
  if (req.method === "POST" && req.body && (typeof req.body === "string" ? req.body.includes("fixEmail") : req.body.fixEmail)) {
    let body = req.body;
    if (typeof body === "string") { try { body = JSON.parse(body); } catch (e) { body = {}; } }
    const phone = String((body && body.phone) || "").replace(/[^\d]/g, "");
    const to = cleanEmail(body && body.fixEmail);
    const by = me.owner ? String((body && body.by) || "").trim().slice(0, 40) : me.name;
    if (!phone || phone.length < 9) return res.status(400).json({ ok: false, error: "bad_phone" });
    if (!EMAIL_RE.test(to)) return res.status(400).json({ ok: false, error: "bad_email" });
    if (!RU || !RT) return res.status(500).json({ ok: false, error: "no_store" });
    // The row itself is read again here rather than trusted from the browser: her start date
    // decides her whole window, and it must come from the file and not from the screen.
    let row = null, taken = false;
    try {
      const sheetNow = await loadSheet(process.env.ACCESS_SHEET_CSV_URL);
      taken = sheetNow.women.some((w) => w.email === to);
      row = (sheetNow.noEmail || []).find((r) => r.phone === phone) || null;
    } catch (e) { return res.status(502).json({ ok: false, error: "sheet_failed" }); }
    if (taken) return res.status(409).json({ ok: false, error: "email_taken" });
    if (!row) return res.status(409).json({ ok: false, error: "row_gone" });
    // Two rows on one address is a state the sheet reader silently drops one of, so it is
    // never created from here. The manual store is checked for the same reason.
    try {
      const already = await redis(RU, RT, "HGET", "admin:manual", to);
      if (already) return res.status(409).json({ ok: false, error: "email_taken" });
    } catch (e) {}
    if (!process.env.MANYCHAT_TOKEN) return res.status(500).json({ ok: false, error: "mc_off" });
    const mcState = await mcPush({ phone, newEmail: to });
    if (String(mcState).indexOf("ok") !== 0) return res.status(200).json({ ok: false, mc: mcState });
    const rec = {
      first: row.first || "", last: row.last || "", phone,
      group: row.group || "", start: row.start || "",
      months: row.months || null, solo: row.solo || 0, glow: !!row.glow,
      by, at: new Date().toISOString(), src: "noemail",
    };
    // No start date in her row means there is nothing to open the programme on, and the
    // address is still worth writing: ManyChat has it now, and the sheet will carry it.
    if (!rec.start) return res.status(200).json({ ok: true, mc: "ok", noStart: true });
    try { await redis(RU, RT, "HSET", "admin:manual", to, JSON.stringify(rec)); }
    catch (e) { return res.status(200).json({ ok: false, error: "store_failed", mc: "ok" }); }
    try {
      let cur = {};
      const old = await redis(RU, RT, "HGET", "admin:overrides", to);
      if (old) cur = JSON.parse(old) || {};
      const log = Array.isArray(cur.log) ? cur.log.slice() : [];
      log.unshift({ at: rec.at, by, field: "fixemail", from: phone, to });
      cur.log = await capLog((c) => redisPost(RU, RT, c), to, log);
      await redis(RU, RT, "HSET", "admin:overrides", to, JSON.stringify(cur));
      await bumpRev(RU, RT); // מסכים פתוחים אחרים יתעדכנו. v7.95.
    } catch (e) {}
    return res.status(200).json({ ok: true, mc: "ok" });
  }

  // A woman the file does not hold at all. Ron's decision: this writes to our side only, and
  // NOTHING is sent to ManyChat - no record is created there and no automation can fire from
  // it. She gets the standard window, start plus 70 days plus three months, and the moment
  // the export does carry her the file's row is the one on screen and this record stops
  // being consulted. Tali may do this too, like every other action on this screen.
  if (req.method === "POST" && req.body && (typeof req.body === "string" ? req.body.includes("addWoman") : req.body.addWoman)) {
    let body = req.body;
    if (typeof body === "string") { try { body = JSON.parse(body); } catch (e) { body = {}; } }
    const a = (body && body.addWoman) || {};
    const email = cleanEmail(a.email);
    const start = String(a.start || "").trim();
    const phone = String(a.phone || "").replace(/[^\d]/g, "");
    const first = String(a.first || "").trim().slice(0, 60);
    const last = String(a.last || "").trim().slice(0, 60);
    const group = String(a.group || "").trim();
    const by = me.owner ? String((body && body.by) || "").trim().slice(0, 40) : me.name;
    if (!EMAIL_RE.test(email)) return res.status(400).json({ ok: false, error: "bad_email" });
    if (!DATE_RE.test(start)) return res.status(400).json({ ok: false, error: "bad_start" });
    // A cohort always begins on a Sunday. A start on any other day splits the two things the
    // app derives from it - her day in the programme and the day of the week the tasks open
    // on - and her diary card opens with no tasks at all.
    if (new Date(start + "T00:00:00Z").getUTCDay() !== 0) return res.status(400).json({ ok: false, error: "not_sunday" });
    if (group && !GROUP_RE.test(group)) return res.status(400).json({ ok: false, error: "bad_group" });
    if (!first && !last) return res.status(400).json({ ok: false, error: "no_name" });
    if (!RU || !RT) return res.status(500).json({ ok: false, error: "no_store" });
    try {
      const sheetNow = await loadSheet(process.env.ACCESS_SHEET_CSV_URL);
      if (sheetNow.women.some((w) => w.email === email)) return res.status(409).json({ ok: false, error: "email_taken" });
    } catch (e) { return res.status(502).json({ ok: false, error: "sheet_failed" }); }
    try {
      const already = await redis(RU, RT, "HGET", "admin:manual", email);
      if (already) return res.status(409).json({ ok: false, error: "email_taken" });
    } catch (e) {}
    // **וגם לא אישה שכבר בשרת.** מסך הניהול קורא משם מ-v7.95, ואישה שמניצ'ט כבר שלח עליה
    // הייתה נוצרת פעמיים: פעם מהשרת ופעם מההוספה הידנית.
    if (process.env.MC_SYNC_SECRET) {
      try {
        const inServer = await redis(RU, RT, "HGET", "mc:byemail", email);
        if (inServer) return res.status(409).json({ ok: false, error: "email_taken" });
      } catch (e) {}
    }
    const rec = { first, last, phone, group, start, months: null, solo: 0, glow: false, by, at: new Date().toISOString(), src: "add" };
    try { await redis(RU, RT, "HSET", "admin:manual", email, JSON.stringify(rec)); }
    catch (e) { return res.status(500).json({ ok: false, error: "store_failed" }); }
    try {
      let cur = {};
      const old = await redis(RU, RT, "HGET", "admin:overrides", email);
      if (old) cur = JSON.parse(old) || {};
      const log = Array.isArray(cur.log) ? cur.log.slice() : [];
      log.unshift({ at: rec.at, by, field: "added", to: start });
      cur.log = await capLog((c) => redisPost(RU, RT, c), email, log);
      await redis(RU, RT, "HSET", "admin:overrides", email, JSON.stringify(cur));
      await bumpRev(RU, RT); // מסכים פתוחים אחרים יתעדכנו. v7.95.
    } catch (e) {}
    return res.status(200).json({ ok: true });
  }

  if (req.method === "POST" && req.body && (typeof req.body === "string" ? req.body.includes("newEmail") : req.body.newEmail)) {
    let body = req.body;
    if (typeof body === "string") { try { body = JSON.parse(body); } catch (e) { body = {}; } }
    const from = cleanEmail(body && body.email);
    const to = cleanEmail(body && body.newEmail);
    const by = me.owner ? String((body && body.by) || "").trim().slice(0, 40) : me.name;
    const phone = String((body && body.phone) || "").replace(/[^\d]/g, "");
    if (!from || !EMAIL_RE.test(to)) return res.status(400).json({ ok: false, error: "bad_email" });
    if (from === to) return res.status(400).json({ ok: false, error: "same_email" });
    if (!RU || !RT) return res.status(500).json({ ok: false, error: "no_store" });
    // The address must be free. Two rows on one address is a state the sheet reader silently
    // drops one of, so it must never be created from here.
    try {
      const sheetNow = await loadSheet(process.env.ACCESS_SHEET_CSV_URL);
      if (sheetNow.women.some((w) => w.email === to)) return res.status(409).json({ ok: false, error: "email_taken" });
    } catch (e) { /* an unreadable sheet must not block a fix she is waiting for */ }
    if (!process.env.MANYCHAT_TOKEN) return res.status(500).json({ ok: false, error: "mc_off" });
    const mcState = await mcPush({ phone, newEmail: to });
    if (String(mcState).indexOf("ok") !== 0) return res.status(200).json({ ok: false, mc: mcState });
    const { moved, kept } = await moveRecords(RU, RT, from, to);
    // The bridge that carries her until the export catches up: the gate looks the new
    // address up here and searches the file for the old one. Cleared automatically the
    // moment the file itself carries the new address.
    try {
      await redis(RU, RT, "HSET", "admin:emailmap", to, from);
      await redis(RU, RT, "HSET", "admin:emailold", from, to);
    } catch (e) {}
    // The log travels with her, under the new address, so the history is not left behind.
    try {
      let cur = {};
      const old = await redis(RU, RT, "HGET", "admin:overrides", to);
      if (old) cur = JSON.parse(old) || {};
      const log = Array.isArray(cur.log) ? cur.log.slice() : [];
      log.unshift({ at: new Date().toISOString(), by, field: "email", from, to, ...(kept.length ? { kept } : {}) });
      cur.log = await capLog((c) => redisPost(RU, RT, c), to, log);
      await redis(RU, RT, "HSET", "admin:overrides", to, JSON.stringify(cur));
      await bumpRev(RU, RT); // מסכים פתוחים אחרים יתעדכנו. v7.95.
    } catch (e) {}
    return res.status(200).json({ ok: true, mc: "ok", moved, kept });
  }

  if (req.method === "POST") {
    let body = req.body;
    if (typeof body === "string") { try { body = JSON.parse(body); } catch (e) { body = {}; } }
    const email = cleanEmail(body && body.email);
    // With an issued code the name is the code's, not whatever was typed in the browser, so
    // the line in her card saying who did this cannot be faked.
    const by = me.owner ? String((body && body.by) || "").trim().slice(0, 40) : me.name;
    // Adding to, or removing from, the answer bank. Nothing here reaches a participant:
    // the bank only supplies wording for the clerk to send herself.
    if (body && (body.bankAdd || body.bankDrop)) {
      try {
        const raw = await redis(RU, RT, "GET", "admin:faq");
        let bank = raw ? JSON.parse(raw) : [];
        if (body.bankDrop) {
          bank = bank.filter((e) => e.id !== String(body.bankDrop));
        } else {
          const q = String(body.bankAdd.q || "").trim().slice(0, 400);
          const a = String(body.bankAdd.a || "").trim().slice(0, 1500);
          if (!q || !a) return res.status(400).json({ ok: false, error: "bank_empty" });
          bank.push({ id: "b" + Date.now().toString(36), q, a, by, at: new Date().toISOString() });
        }
        await redis(RU, RT, "SET", "admin:faq", JSON.stringify(bank.slice(-200)));
        return res.status(200).json({ ok: true, bank });
      } catch (e) { return res.status(500).json({ ok: false, error: "bank_failed" }); }
    }

    // שאלה שהגיעה מחוץ לאפליקציה, בוואטסאפ או במייל. היא נרשמת כהערה רגילה ונענית
    // באותה פעולה, ולכן היא לעולם אינה מופיעה בתור כממתינה ואינה מייצרת עבודה חדשה.
    // שתי סיבות שזה נכתב ולא רק מועתק לוואטסאפ: התשובה מופיעה אצלה גם באפליקציה,
    // וההתכתבות איתה נשארת במקום אחד במקום להתפצל בין המסך לבין הטלפון של המשרד.
    // זו אותה צורה שבה הועברו 14 ההערות מהקובץ ב-v5.78. בקשה של רון, 17 בספטמבר 2026.
    if (body && body.outside) {
      if (!EMAIL_RE.test(email)) return res.status(400).json({ ok: false, error: "bad_email" });
      const askText = String((body.outside && body.outside.text) || "").trim().slice(0, 1500);
      const ansText = String((body.outside && body.outside.answer) || "").trim().slice(0, 1500);
      // בלי אחד משניהם אין מה לרשום: הערה בלי תשובה הייתה נוחתת בתור כממתינה,
      // וזו בדיוק העבודה שהמסך הזה בא לחסוך.
      if (!askText || !ansText) return res.status(400).json({ ok: false, error: "no_text" });
      const via = String((body.outside && body.outside.via) || "").slice(0, 20) || "וואטסאפ";
      try {
        const one = {
          id: "n" + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36),
          screen: via,
          text: askText,
          at: new Date().toISOString(),
        };
        await redis(RU, RT, "LPUSH", `notes:${email}`, JSON.stringify(one));
        await redis(RU, RT, "LTRIM", `notes:${email}`, "0", "39");
        const raw = await redis(RU, RT, "HGET", "notes:replies", email);
        const list = raw ? JSON.parse(raw) : [];
        list.push({ id: "r" + Date.now().toString(36), to: one.id, text: ansText, by, at: new Date().toISOString(), read: "" });
        await redis(RU, RT, "HSET", "notes:replies", email, JSON.stringify(list.slice(-60)));
        await bumpRev(RU, RT); // מסכים פתוחים אחרים יתעדכנו. v7.95.
        // שני דברים שבמכוון אינם נוגעים כאן. המונה `notes:pending`: ההערה נולדה כבר עם
        // תשובה ומעולם לא הייתה ממתינה, והגדלה ואז הקטנה שלו היו מציגות רגע של מספר
        // שגוי. ויומן השינויים שב-`admin:overrides`: הוא מתעד שינויים במצב שלה, וזו
        // התכתבות ולא שינוי. היא מתועדת ב-`notes:` ומוצגת ב"ההתכתבות עד היום".
        return res.status(200).json({ ok: true, id: one.id });
      } catch (e) { return res.status(500).json({ ok: false, error: "save_failed" }); }
    }

    // An answer to a note she wrote. It is the one thing on this screen that reaches the
    // participant herself, so it is deliberately its own route and returns straight away:
    // nothing else about her is touched by it.
    if (body && (body.reply || body.noteDone)) {
      if (!EMAIL_RE.test(email)) return res.status(400).json({ ok: false, error: "bad_email" });
      const noteId = String((body.reply && body.reply.to) || body.noteDone || "").slice(0, 40);
      if (!noteId) return res.status(400).json({ ok: false, error: "no_note" });
      const text = String((body.reply && body.reply.text) || "").trim().slice(0, 1500);
      if (body.reply && !text) return res.status(400).json({ ok: false, error: "no_text" });
      try {
        const raw = await redis(RU, RT, "HGET", "notes:replies", email);
        const list = raw ? JSON.parse(raw) : [];
        if (list.some((r) => r && r.to === noteId)) return res.status(200).json({ ok: false, error: "already" });
        list.push({
          id: "r" + Date.now().toString(36),
          to: noteId,
          // No text means the clerk marked it handled without answering: a bug report gets a
          // fix, not a message, and nothing lights up on her bubble.
          text,
          by,
          at: new Date().toISOString(),
          read: "",
        });
        await redis(RU, RT, "HSET", "notes:replies", email, JSON.stringify(list.slice(-60)));
        await bumpRev(RU, RT); // מסכים פתוחים אחרים יתעדכנו. v7.95.
        try {
          const left = await redis(RU, RT, "HINCRBY", "notes:pending", email, "-1");
          if (Number(left) <= 0) await redis(RU, RT, "HDEL", "notes:pending", email);
        } catch (e) {}
        return res.status(200).json({ ok: true, sent: !!text });
      } catch (e) { return res.status(500).json({ ok: false, error: "reply_failed" }); }
    }

    // Each field is edited on its own, and an empty string means "back to the sheet". The
    // key being absent is what distinguishes "not touched" from "cleared".
    const hasUntil = body && Object.prototype.hasOwnProperty.call(body, "until");
    const hasGroup = body && Object.prototype.hasOwnProperty.call(body, "group");
    // תיקון השם ברישום. חל על מסך הניהול בלבד: שם ומשפחה הם שדות מערכת במניצ'ט
    // ואינם ניתנים לכתיבה, ולכן הגיליון וההודעות שם ממשיכים עם השם הישן.
    const hasName = body && (Object.prototype.hasOwnProperty.call(body, "first") || Object.prototype.hasOwnProperty.call(body, "last"));
    const first = String((body && body.first) || "").trim().slice(0, 60);
    const last = String((body && body.last) || "").trim().slice(0, 60);
    // Her cohort start. Approved by Ron on 19 August 2026, including the write into
    // ManyChat: "it is the same as if she had done it in ManyChat, and if an automation is
    // wired to it, that is as it should be." Always a Sunday, and the screen only ever
    // offers Sundays, so anything else is a bug rather than a choice.
    const hasStart = body && Object.prototype.hasOwnProperty.call(body, "start");
    const start = String((body && body.start) || "").trim();
    // Freeze. Two fields the clerk sets: the Sunday she comes back on, and the week she
    // comes back to. Everything else is derived from them, because the app reads one number
    // - her start date - and week W on day D means she started (W-1) weeks before D.
    //
    // Deliberately not a scheduled job: nothing has to run at midnight for her to come back.
    // The date simply passes, and the next time she opens the app the same arithmetic gives
    // a different answer. There is no job to fail or to run late.
    const hasFreeze = body && Object.prototype.hasOwnProperty.call(body, "freeze");
    const fz = (body && body.freeze) || null;
    // The מיי פריים Glow bonus. "" means back to the sheet, "1" grants it, "0" takes it away
    // even when the sheet says TRUE. Set here rather than in the sheet because Google serves
    // the published CSV from a cache and takes minutes; this takes effect on her next load.
    const hasGlow = body && Object.prototype.hasOwnProperty.call(body, "glow");
    const glow = String((body && body.glow) || "").trim();
    // קורס האיפור המלא. **המסלול זהה לחלוטין לזה של הבונוס**: נשמר אצלנו וחל
    // בכניסה הבאה שלה, ובמקביל נכתב למניצ'ט. `api/access.js` כבר קורא את הסימון.
    const hasGlowFull = body && Object.prototype.hasOwnProperty.call(body, "glowFull");
    const glowFull = String((body && body.glowFull) || "").trim();
    const until = String((body && body.until) || "").trim();
    const group = String((body && body.group) || "").trim();
    // The two Glow-course and new-app tags have no column of their own in the sheet, so
    // ManyChat is the only place they are written. Her phone travels with the request
    // because ManyChat is keyed by it and the sheet is not reloaded on this path.
    const phone = String((body && body.phone) || "").replace(/[^\d]/g, "");
    const tag = String((body && body.tag) || "").trim();
    const on = !!(body && body.on);
    // איפוס הסימון "כבר תויגה במניצ'ט על צפייה בבונוס". הסימון נכתב פעם אחת
    // בחיים ואינו פג, ולכן בלי איפוס אי אפשר לבדוק את המסלול הזה פעמיים על אותה
    // אישה. הוא יושב כאן ולא בסרגל `?dev=1`, כי סרגל הבדיקות פתוח לכל מי שמוסיף
    // את הפרמטר לכתובת ומסך הניהול מוגן במפתח. **הוא אינו מסיר שום תג במניצ'ט.**
    const glowTagReset = !!(body && body.glowtag);
    if (!email) return res.status(400).json({ ok: false, error: "missing_email" });
    if (!hasUntil && !hasGroup && !hasGlow && !hasGlowFull && !hasStart && !hasFreeze && !tag && !glowTagReset && !hasName) return res.status(400).json({ ok: false, error: "nothing_to_do" });
    if (glowTagReset) {
      if (!RU || !RT) return res.status(500).json({ ok: false, error: "no_store" });
      try { await redis(RU, RT, "DEL", `glowtag:${email}`); }
      catch (e) { return res.status(500).json({ ok: false, error: "write_failed" }); }
      return res.status(200).json({ ok: true, mc: "off" });
    }
    if (tag && tag !== "full" && tag !== "app" && tag !== "cancelproc") return res.status(400).json({ ok: false, error: "bad_tag" });
    if (hasGlow && glow && glow !== "1" && glow !== "0") return res.status(400).json({ ok: false, error: "bad_glow" });
    if (hasGlowFull && glowFull && glowFull !== "1" && glowFull !== "0") return res.status(400).json({ ok: false, error: "bad_glowfull" });
    // שם ריק לגמרי היה מוחק לה את השם במניצ'ט, שהוא המקור. אין מסלול כזה.
    if (hasName && !first && !last) return res.status(400).json({ ok: false, error: "bad_name" });
    if (hasUntil && until && !DATE_RE.test(until)) return res.status(400).json({ ok: false, error: "bad_date" });
    if (hasGroup && group && !GROUP_RE.test(group)) return res.status(400).json({ ok: false, error: "bad_group" });
    if (hasStart && start && !DATE_RE.test(start)) return res.status(400).json({ ok: false, error: "bad_date" });
    // A cohort that does not begin on a Sunday splits the two things the app derives from
    // this date: the tracker card opens on days elapsed, its tasks open on the day of the
    // week. On a Sunday cohort they are the same day; on any other, the card renders with
    // no tasks at all. See section 28.
    if (hasStart && start && new Date(start + "T12:00:00Z").getUTCDay() !== 0) return res.status(400).json({ ok: false, error: "not_sunday" });
    if (hasFreeze && fz) {
      // "עוד לא יודעת" is a real answer and is stored as an empty return date, so she shows
      // up on the chase list instead of quietly sitting frozen for ever.
      if (fz.back && !DATE_RE.test(fz.back)) return res.status(400).json({ ok: false, error: "bad_date" });
      if (fz.back && new Date(fz.back + "T12:00:00Z").getUTCDay() !== 0) return res.status(400).json({ ok: false, error: "not_sunday" });
      // Either half can be unknown. A freeze that is missing one of them cannot resolve, so
      // she stays frozen and stays on the chase list until the office fills it in.
      const wk = parseInt(fz.week, 10);
      if (fz.week !== "" && fz.week != null && !(Number.isFinite(wk) && wk >= 1 && wk <= 10)) return res.status(400).json({ ok: false, error: "bad_week" });
    }
    if (!RU || !RT) return res.status(500).json({ ok: false, error: "no_store" });
    try {
      // Every change is kept: who, when, and the exact move from one date to another. A
      // clearing is a change too, so the record stays with an empty `until` rather than being
      // deleted, which would take the history with it.
      let cur = {};
      try {
        const old = await redis(RU, RT, "HGET", "admin:overrides", email);
        if (old) cur = JSON.parse(old) || {};
      } catch (e) {}

      // What the value was before this edit. With no override in force that is the sheet's
      // own value, so read it rather than logging a blank.
      let sheetRow = null;
      if ((hasUntil && !cur.until) || (hasGroup && !cur.group) || (hasGlow && !cur.glow) || (hasGlowFull && !cur.glowFull) || (hasStart && !cur.start) || (hasFreeze && !cur.start) || (hasName && !cur.first && !cur.last)) {
        try {
          const sheet = await loadSheet(process.env.ACCESS_SHEET_CSV_URL);
          sheetRow = sheet.women.find((w) => w.email === email) || null;
        } catch (e) { /* an unreadable sheet must not block the save */ }
      }

      const log = Array.isArray(cur.log) ? cur.log.slice() : [];
      const at = new Date().toISOString();
      if (hasUntil) {
        log.unshift({ at, by, field: "until", from: cur.until || (sheetRow ? sheetRow.sheetEnd : "") || "", to: until });
      }
      if (hasGroup) {
        log.unshift({ at, by, field: "group", from: cur.group || (sheetRow ? sheetRow.group : "") || "", to: group });
      }
      if (hasStart) {
        log.unshift({ at, by, field: "start", from: cur.start || (sheetRow ? sheetRow.start : "") || "", to: start });
      }
      if (hasName) {
        const wasF = cur.first || (sheetRow ? sheetRow.first : "") || "";
        const wasL = cur.last || (sheetRow ? sheetRow.last : "") || "";
        log.unshift({ at, by, field: "name", from: (wasF + " " + wasL).trim(), to: (first + " " + last).trim() });
      }
      // The freeze writes the start date too, so the two can never disagree about which week
      // she is in. `back` empty means she does not know yet: frozen, with no date.
      let freeze = cur.freeze || null;
      let freezeStart = "";
      if (hasFreeze) {
        if (!fz || fz.off) {
          log.unshift({ at, by, field: "freeze", from: freeze ? (freeze.back || "ללא תאריך") : "", to: "", since: (freeze && freeze.from) || "" });
          // **v8.20: הקפאה שהזיזה את תאריך ההתחלה אינה נמחקת**, אלא מסתיימת היום. מחיקה
          // הייתה לוקחת איתה את `origStart`, ואז האפליקציה מסתירה לה כל יום שמילאה לפני
          // ההקפאה (`stripFrom` ב-`src/App.jsx`). הקפאה בלי תאריך או בלי שבוע לא הזיזה דבר,
          // ולכן היא נמחקת כמו קודם.
          if (freeze && freeze.back && freeze.week) {
            const td = israelDay(0);
            freeze = { ...freeze, back: freeze.back > td ? td : freeze.back, ended: td, endedBy: by };
          } else {
            freeze = null;
          }
        } else {
          const wkRaw = parseInt(fz.week, 10);
          const wk = Number.isFinite(wkRaw) && wkRaw >= 1 && wkRaw <= 10 ? wkRaw : 0;
          freeze = {
            // הקפאה חדשה אחרי שקודמת הסתיימה מתחילה היום. `origStart` נשאר המקורי.
            from: (freeze && !freeze.ended && freeze.from) || israelDay(0),
            // Where her diary really began, kept so the app can still show her every day she
            // actually filled. Moving her start date forward would otherwise hide her own
            // history behind it, which is the one thing that must not happen.
            origStart: (freeze && freeze.origStart) || cur.start || (sheetRow ? sheetRow.start : "") || "",
            back: fz.back || "",
            week: wk,
            by, at,
          };
          if (fz.back && wk) {
            const d = new Date(fz.back + "T12:00:00Z");
            d.setUTCDate(d.getUTCDate() - (wk - 1) * 7);
            freezeStart = ymd(d);
          }
          log.unshift({ at, by, field: "freeze", from: "", to: (fz.back ? fz.back : "בלי תאריך") + " · " + (wk ? `שבוע ${wk}` : "בלי שבוע"), since: freeze.from });
        }
      }
      if (hasGlow) {
        const was = cur.glow || (sheetRow ? (sheetRow.glow ? "1" : "0") : "");
        log.unshift({ at, by, field: "glow", from: was, to: glow });
      }
      if (hasGlowFull) {
        const was = cur.glowFull || (sheetRow ? (sheetRow.glowFull ? "1" : "0") : "");
        log.unshift({ at, by, field: "glowfull", from: was, to: glowFull });
      }
      // A tag has no stored value of its own here, only a line in the record, so that the
      // office can still see who turned it on and when.
      if (tag) {
        log.unshift({ at, by, field: "tag:" + tag, from: "", to: on ? "1" : "0" });
      }
      // Marking her as cancelling also takes the new app away from her, by Ron's decision.
      // It is one field, reversible by the same switch, and it is what api/access.js reads.
      const blocked = tag === "cancelproc" ? (on ? "1" : "") : (cur.blocked || "");
      // **`...cur` קודם, כדי ששדה שהמסך הזה אינו מכיר לא יימחק בשמירה.** עד v8.46 הרשומה
      // נבנתה מחדש משדות ידועים בלבד, ולכן כל שמירה של המשרד הייתה מוחקת את `bf26`
      // (מבצע בלאק נובמבר, נכתב ב-`api/_ref.js`). נבדק בייצור: עוד אין אף רשומה כזאת.
      const rec = JSON.stringify({
        ...cur,
        blocked,
        freeze,
        until: hasUntil ? until : (cur.until || ""),
        group: hasGroup ? group : (cur.group || ""),
        start: hasStart ? start : (freezeStart || cur.start || ""),
        first: hasName ? first : (cur.first || ""),
        last: hasName ? last : (cur.last || ""),
        glow: hasGlow ? glow : (cur.glow || ""),
        glowFull: hasGlowFull ? glowFull : (cur.glowFull || ""),
        by, at, log: await capLog((c) => redisPost(RU, RT, c), email, log),
      });
      await redis(RU, RT, "HSET", "admin:overrides", email, rec);
      await bumpRev(RU, RT); // מסכים פתוחים אחרים יתעדכנו. v7.95.
      // **v7.74: "ביטול בתהליך" לוקח גם את היתר הצפייה בסרטונים מיד**, ולא בכניסה הבאה שלה.
      // אלה הסימונים ש-`api/bunny-token.js` קורא, ובדיוק מה שהשער מוחק כשהוא חוסם. **ניקוי
      // שנכשל אינו מכשיל את השמירה**, והשער ימחק אותם ממילא בבדיקה הבאה.
      if (tag === "cancelproc" && on) {
        try {
          await redis(RU, RT, "DEL", `glow:${email}`);
          await redis(RU, RT, "DEL", `glowfull:${email}`);
        } catch (e) {}
      }
      // Only after the local write, and never allowed to undo it. The local store is what
      // the app reads within seconds; ManyChat is what makes the change permanent and
      // carries it to WhatsApp and to the sheet.
      let mcState = "off";
      const mcOut = {};
      // The computed start date travels to ManyChat exactly like a cohort move, because the
      // automations there hang off her start date and not off the day she comes back.
      const mcStart = hasStart ? start : freezeStart;
      const freezeTag = hasFreeze ? (freeze && !freeze.ended ? "on" : "off") : "";
      if (process.env.MANYCHAT_TOKEN && (hasGroup || mcStart || glow === "1" || glow === "0" || glowFull === "1" || glowFull === "0" || tag || freezeTag || hasName)) {
        mcState = await mcPush({ phone, hasGroup, group, start: mcStart, glow: hasGlow ? glow : "", glowFull: hasGlowFull ? glowFull : "", tag, on, freezeTag, hasName, first, last, out: mcOut });
      }
      return res.status(200).json({ ok: true, mc: mcState, mcMulti: mcOut.multi || 0 });
    } catch (e) {
      return res.status(500).json({ ok: false, error: "write_failed" });
    }
  }

  const csvUrl = process.env.ACCESS_SHEET_CSV_URL;
  if (!csvUrl) return res.status(500).json({ ok: false, error: "no_sheet" });

  let sheet;
  // **מהעותק המשותף של הגיליון, שמתעדכן כל דקה. v7.53.** עד כאן המסך משך מגוגל בכל
  // טעינה, **וכל שמירה טוענת את הרשימה מחדש**, כלומר כל פעולה של הפקידה חיכתה לגוגל,
  // וברבע מהפעמים זה 14 עד 19 שניות (נמדד ב-22.09.2026). **ומה שהפקידה שומרת אינו
  // עובר דרך הגיליון** אלא דרך admin:overrides, ולכן הוא נראה מיד גם עכשיו. מה שמגיע
  // ממניצ'ט דרך הגיליון מתעכב אצל גוגל ממילא דקות, ודקה נוספת אינה מורגשת.
  // **ובכל תקלה במטמון זה נופל לגוגל, בדיוק כמו קודם.** ראה fetchSheetText.
  // **מהשרת, ולא מהגיליון. v7.95.** רון: "למה לא לעבור לשרת בלי הגיליון בכלל". בכל תקלה,
  // או כשהעותק הרזה עוד ריק, זה נופל לגיליון בדיוק כמו קודם. **לעולם לא מסך ריק.**
  // המונה נקרא **לפני** הרשימה, כדי ששינוי שקורה בזמן הבנייה יטען אותה שוב.
  let rev = "0";
  try { rev = String((await redis(RU, RT, "GET", ADMIN_REV)) || "0"); } catch (e) {}
  let source = "sheet";
  try { sheet = await serverSheet(RU, RT); if (sheet) source = "server"; } catch (e) { sheet = null; }
  if (!sheet) {
    try { sheet = await loadSheet(csvUrl, RU, RT); }
    catch (e) { return res.status(502).json({ ok: false, error: "sheet_failed" }); }
  }

  // Two HGETALLs for the whole cohort, not one lookup per woman: at 1,300 rows the
  // per-woman version would be 2,600 round trips and the screen would never load.
  let overrides = {}, seen = {}, emailMap = {}, emailOld = {}, manual = {}, glowStart = {}, mcFlags = {}, subs = {}, refBonus = {}, refBy = {}, refMine = {}, promoStart = {};
  const appEmails = new Set();
  if (RU && RT) {
    const flat = (v) => {
      const out = {};
      if (Array.isArray(v)) { for (let i = 0; i < v.length; i += 2) out[v[i]] = v[i + 1]; return out; }
      return v && typeof v === "object" ? v : out;
    };
    try { overrides = flat(await redis(RU, RT, "HGETALL", "admin:overrides")); } catch (e) {}
    try { emailMap = flat(await redis(RU, RT, "HGETALL", "admin:emailmap")); } catch (e) {}
    try { emailOld = flat(await redis(RU, RT, "HGETALL", "admin:emailold")); } catch (e) {}
    // Women the office entered by hand, and women whose sheet row carries no address until
    // the clerk supplies one. Ours alone: the registration sheet is never written to.
    try { manual = flat(await redis(RU, RT, "HGETALL", "admin:manual")); } catch (e) {}
    try { seen = flat(await redis(RU, RT, "HGETALL", "admin:seen")); } catch (e) {}
    // היום הראשון שבו נכנסה לקורס. **זה אינו תאריך הקנייה**, שאינו קיים אצלנו
    // בשום מקום, אלא הרגע שבו הקורס נפתח לה בפועל. נתפס ב-HSETNX בשער.
    try { glowStart = flat(await redis(RU, RT, "HGETALL", "glow:start")); } catch (e) {}
    // המנויות החודשיות מדף התשלום. v8.10. **קריאה של מסמך POST**, כי הערכים כוללים רשימת חיובים.
    try { subs = flat(await redisPost(RU, RT, ["HGETALL", SUB_HASH])); } catch (e) {}
    // חברה מביאה חברה, v8.39. **תקלה כאן משאירה את החלון בלי הבונוס**, כמו בשער.
    try { refBonus = flat(await redisPost(RU, RT, ["HGETALL", REF_BONUS])); } catch (e) {}
    try { promoStart = flat(await redisPost(RU, RT, ["HGETALL", PROMO360_START])); } catch (e) {}
    try { refBy = flat(await redisPost(RU, RT, ["HGETALL", REF_BY])); } catch (e) {}
    try { refMine = flat(await redisPost(RU, RT, ["HGETALL", REF_MINE])); } catch (e) {}
    // **מה שמניצ'ט אומר, גם כשהגיליון מפגר.** קורס האיפור המלא ואפליקציית תזונה, לפי
    // הטלפון. רק כשהחיבור למניצ'ט פעיל, בדיוק כמו בשער. תקלה כאן משאירה את הגיליון לבדו. v7.89.
    if (process.env.MC_SYNC_SECRET) { try { mcFlags = flat(await redis(RU, RT, "HGETALL", "mc:flags")); } catch (e) {} }
    // admin:usage אינו נקרא כאן יותר. הכרטיס מושך אישה אחת ב-?usage=. v7.53.

    // Who is on the new app. admin:seen only starts at v4.87, so it alone would report far
    // fewer women than really moved over. Every other durable trace a woman leaves by
    // opening the app counts too: her encrypted backup (written automatically since v4.72),
    // her device list, and her notification registration. None of these can be forgotten or
    // mistyped the way a manual tag can.
    Object.keys(seen).forEach((e) => appEmails.add(e.toLowerCase()));
    // **בלי סריקה של כל המסד בכל טעינה. v7.53.** ראה api/_appemails.js.
    (await oldAppEmails((arr) => redis(RU, RT, ...arr), israelDay(0))).forEach((e) => appEmails.add(e));
    try {
      const subs = flat(await redis(RU, RT, "HGETALL", "push:subs"));
      Object.values(subs).forEach((v) => {
        try { const j = JSON.parse(v); if (j && j.email) appEmails.add(String(j.email).toLowerCase()); } catch (e) {}
      });
    } catch (e) {}
  }

  // A rename the export has already carried through needs no bridge, so it is dropped the
  // first time the file itself shows the new address. Nothing here waits on that: this is
  // only tidying, and a failure leaves the bridge in place, which is harmless.
  // **מהגיליון עצמו ולא מהרשימה. v8.03.** מ-v7.95 הרשימה באה מהשרת, שמחזיק את הכתובת
  // החדשה מיד, והגשר נמחק לפני שהגיליון התעדכן. השער, שקורא את הגיליון, ענה לה "לא רשומה".
  // נמצא ב-11.10.2026 על אישה אמיתית. **בלי עותק של הגיליון לא נמחק כלום.**
  const fileEmails = source === "server" ? sheet.fileEmails : sheet.women.map((w) => w.email);
  const sheetEmails = new Set(fileEmails || []);
  for (const to of Object.keys(emailMap)) {
    if (!sheetEmails.has(to)) continue;
    const from = emailMap[to];
    try {
      await redis(RU, RT, "HDEL", "admin:emailmap", to);
      await redis(RU, RT, "HDEL", "admin:emailold", from);
      delete emailMap[to]; delete emailOld[from];
    } catch (e) {}
  }
  // While it is still pending, the clerk sees both: the address in the file, and the one
  // already in force. She must never have to guess which of the two she is looking at.
  const pendingBySheetEmail = {};
  for (const to of Object.keys(emailMap)) pendingBySheetEmail[emailMap[to]] = to;

  const addDaysStr = (d, n) => { const t = new Date(d + "T12:00:00Z"); t.setUTCDate(t.getUTCDate() + n); return ymd(t); };
  const today = israelDay(0);
  // A woman with no group letter cannot be placed in the partnership feature. Exactly two
  // cohorts matter: the one running this week, and next week's, which Ron assigns on the
  // Thursday before it starts. Anything older has missed its window, and anything further
  // out is not being placed yet. Cohorts always begin on a Sunday.
  const sundayOfWeek = (weeksAhead) => {
    const d = new Date(israelDay(0) + "T00:00:00Z");
    d.setUTCDate(d.getUTCDate() - d.getUTCDay() + weeksAhead * 7);
    return d.toISOString().slice(0, 10);
  };
  const thisWeek = sundayOfWeek(0), nextWeek = sundayOfWeek(1);

  // Manual records, added last and only where the file has nothing. The sheet always wins:
  // the moment ManyChat's export carries her, the file's row is the one on screen and the
  // record here simply stops being consulted. Nothing is deleted, so a row that disappears
  // from the file again does not take her with it.
  const inSheet = new Set(sheet.women.map((w) => w.email));
  const manualRows = [];
  for (const em of Object.keys(manual)) {
    if (inSheet.has(em)) continue;
    let m = null;
    try { m = JSON.parse(manual[em]); } catch (e) { m = null; }
    if (!m || !m.start) continue;
    const st = new Date(m.start + "T00:00:00Z");
    const mMonths = (Number.isFinite(m.months) && m.months > 0) ? m.months : null;
    const mSolo = (m.solo === 6 || m.solo === 12 || m.solo === 10) ? m.solo : 0;
    manualRows.push({
      email: em,
      first: m.first || "",
      last: m.last || "",
      phone: String(m.phone || "").replace(/[^\d]/g, ""),
      group: m.group || "",
      start: m.start,
      months: mMonths,
      cancelled: false,
      sheetNewApp: true,
      glow: !!m.glow,
      solo: mSolo,
      sheetEnd: ymd(accessEnd(st, mMonths, mSolo)),
      manual: { by: m.by || "", at: m.at || "", src: m.src || "add" },
    });
  }
  const women = sheet.women.concat(manualRows).map((w) => {
    let ovr = null;
    const raw = overrides[w.email];
    if (raw) { try { ovr = JSON.parse(raw); } catch (e) {} }
    // Her cohort. Moving it moves everything that hangs off it, and the end of her access
    // is the one that would otherwise be left behind: it is start plus 70 days plus her
    // months, so it is recomputed here rather than carried over from the sheet.
    const start = (ovr && ovr.start) || w.start || "";
    // **SMART מהשרת. v7.93.** השער נותן את החלון שנגמר קודם מבין השרת והגיליון (v7.91),
    // ו-SMART הוא הקצר שבהם, ולכן מספיק שאחד מהם אומר SMART. קנייה חוזרת משאירה את
    // הסימון בשורה הישנה בגיליון, והמסך הציג 360 בזמן שהאפליקציה נתנה 10 שבועות.
    const srvFlags = (w.phone && mcFlags[w.phone]) || "";
    const solo = srvFlags.includes("s") ? 10 : w.solo;
    const sheetEnd = ((ovr && ovr.start && start) || (start && solo !== w.solo))
      ? ymd(accessEnd(new Date(start + "T00:00:00Z"), w.months, solo))
      : (w.sheetEnd || "");
    // **החודשים מחברה מביאה חברה, כמו בשער: רק לסמארט, ועל כל תאריך סוף.** v8.39.
    const refB = (() => { try { return solo === 10 && refBonus[w.email] ? JSON.parse(refBonus[w.email]) : null; } catch (e) { return null; } })();
    const refMonths = refB ? Math.max(0, Number(refB.m) || 0) : 0;
    const refDays = refB ? Math.max(0, Number(refB.pd) || 0) : 0;
    // **מבצע בלאק נובמבר, v8.44.** אותו חישוב של השער: 70 יום ועוד 6 חודשים מתאריך ההתחלה
    // הראשון, ולעולם אינו מקצר. תאריך שהמשרד קבע גובר.
    const bf26 = (ovr && ovr.bf26) || null;
    const promoFirst = bf26 ? (promoStart[w.email] || start || "") : "";
    const promoUntil = promoFirst ? ymd(accessEnd(new Date(promoFirst + "T00:00:00Z"), PROMO360_MONTHS, 0)) : "";
    let until = addDaysYmd(addMonthsYmd((ovr && ovr.until) || sheetEnd || "", refMonths), refDays);
    if (promoUntil && !(ovr && ovr.until) && promoUntil > until) until = promoUntil;
    const blocked = !!(ovr && ovr.blocked === "1");
    // Frozen right now: she is on a freeze and either has no return date, or it has not
    // arrived. From the return date on she is simply a participant again, and the record is
    // kept only so the app knows which days to skip in her diary.
    const freeze = (ovr && ovr.freeze) || null;
    const frozen = !!freeze && (!freeze.back || !freeze.week || today < freeze.back);
    // What is still missing, so the clerk is told which half to chase rather than left to
    // compare two fields herself.
    const freezeTodo = !freeze ? "" : (!freeze.back && !freeze.week) ? "חסרים תאריך חזרה ושבוע"
      : !freeze.back ? "חסר תאריך חזרה" : !freeze.week ? "חסר שבוע חזרה" : "";
    // Two work lists the office needs: who has no date and must be chased, and who comes
    // back this coming week and has to be put in the right WhatsApp group.
    const backSoon = !!freeze && !!freeze.back && !!freeze.week && freeze.back >= today && freeze.back <= addDaysStr(today, 7);
    const group = (ovr && ovr.group) || w.group || "";
    // השם ברישום מגיע ממניצ'ט דרך הגיליון, ולא מהאישה. חלק מהנשים נרשמו בוואטסאפ
    // בשם של בעלן, והמשרד צריך לתקן את זה כדי לדעת למי הוא כותב. **שם ומשפחה הם
    // שדות מערכת במניצ'ט ואינם ניתנים לכתיבה, ולכן התיקון חל על המסך הזה בלבד**,
    // והגיליון נשאר כפי שהוא. השם שהאישה רואה באפליקציה הוא זה שהיא הקלידה
    // בעצמה בכניסה, ואינו מושפע מכאן.
    const first = (ovr && ovr.first) || w.first || "";
    const last = (ovr && ovr.last) || w.last || "";
    const seenAt = seen[w.email] || "";
    // **מה יש לה עכשיו, ומה המסך שהיא רואה.** מחושב מ-`api/_product.js`, שהוא אותו
    // קובץ בדיוק שהשער מריץ, ולכן המסך והאפליקציה אינם יכולים לחלוק. זה מה שנשבר
    // ב-v6.77 כששני הקבצים החזיקו כל אחד עותק משלו.
    const glowFullNow = (ovr && ovr.glowFull) ? ovr.glowFull === "1" : (!!w.glowFull || srvFlags.includes("g"));
    const glowPaidNow = (ovr && ovr.glowPaid) ? ovr.glowPaid === "1" : !!w.glowPaid;
    const glowStartAt = glowStart[w.email] || "";
    // המנוי יושב תחת הכתובת שבתוקף, כמו שהשער קורא אותו.
    const subRec = parseSubRec(subs[pendingBySheetEmail[w.email] || w.email]);
    const state = decideAccess({
      startSunday: start ? new Date(start + "T00:00:00Z") : null,
      cancelled: !!w.cancelled,
      clerkBlocked: blocked,
      clerkUntil: (ovr && ovr.until) || "",
      freeze,
      extraMonths: w.months,
      solo,
      glowFull: glowFullNow,
      glowPaid: glowPaidNow,
      glowSolo: !!w.glowSolo,
      glowMonths: w.glowM,
      glowStart: glowStartAt,
      subUntil: (subRec && subRec.paidUntil) || "",
      bonusMonths: refMonths,
      bonusDays: refDays,
      promoUntil,
      today,
    });
    return {
      ...w,
      solo,
      first,
      last,
      sheetFirst: w.first || "",
      sheetLast: w.last || "",
      nameOverride: (ovr && (ovr.first || ovr.last) && (first !== (w.first || "") || last !== (w.last || ""))) ? { by: ovr.by || "" } : null,
      // Both values travel, here as everywhere on this screen: what is in force, and what
      // the sheet says. The clerk must never have to guess which one she is looking at.
      start,
      sheetStart: w.start || "",
      sheetEnd,
      startOverride: (ovr && ovr.start) ? { start: ovr.start, by: ovr.by || "" } : null,
      pendingEmail: pendingBySheetEmail[w.email] || "",
      freeze,
      frozen,
      freezeTodo,
      backSoon,
      // The cohort she belongs to when she returns IS her computed start date, so the clerk
      // is told the group to look for rather than being left to work it out.
      backCohort: (freeze && freeze.back && freeze.week) ? start : "",
      blocked,
      seen: seenAt,
      // Opening the app at least once is what puts her on the new app. This only counts
      // from the day admin:seen started being written, so the list fills in over a few days
      // as each woman next opens the app.
      newApp: !!w.sheetNewApp || appEmails.has(w.email) || srvFlags.includes("a"),
      group,
      sheetGroup: w.group || "",
      groupOverride: (ovr && ovr.group) ? { group: ovr.group, by: ovr.by || "" } : null,
      // Both values travel to the screen: what the sheet says, and what is in force. The
      // clerk must never have to guess which of the two she is looking at.
      glow: (ovr && ovr.glow) ? ovr.glow === "1" : !!w.glow,
      sheetGlow: !!w.glow,
      // שני הערכים נוסעים, כאן כמו בכל המסך: מה שבתוקף ומה שהגיליון אומר.
      sheetGlowFull: !!w.glowFull,
      glowFullOverride: (ovr && ovr.glowFull) ? { glowFull: ovr.glowFull, by: ovr.by || "" } : null,
      // קורס האיפור המלא, ומאיפה הוא הגיע אליה. `glowSource` הוא "paid", "gift",
      // "solo" או ריק, וזה מה שקובע מה יקרה לה כשחלון 360 ייגמר.
      glowFull: glowFullNow,
      glowPaid: glowPaidNow,
      glowStart: glowStartAt,
      state: {
        product: state.product,
        allowed: state.allowed,
        reason: state.reason,
        open360: state.open360,
        glowOpen: state.glowOpen,
        // **הקורס המלא נפתח לה ביום 1 ולא לפניו**, ולכן הכרטיס חייב להבדיל בין
        // "יש לה והוא פתוח" לבין "יש לה והוא עוד לא נפתח".
        preStart: state.preStart,
        glowFullOpen: state.glowFullOpen,
        glowSource: state.glowSource,
        subOn: !!state.subOn,
        open360Base: !!state.open360Base,
        end360: state.end360,
        endGlow: state.endGlow,
      },
      glowOverride: (ovr && ovr.glow) ? { glow: ovr.glow, by: ovr.by || "" } : null,
      // המנוי החודשי, כפי שהכרטיס מציג אותו. **בלי רשימת החיובים המלאה**, שאין לה מה לעשות במסך.
      sub: subRec ? {
        status: subStatus(subRec, today), plan: recPlan(subRec), paidUntil: subRec.paidUntil || "", lastCharge: subRec.lastCharge || "",
        firstCharge: subRec.firstCharge || "", count: Number(subRec.count) || 0, cancelledAt: subRec.cancelledAt || "",
        declinedAt: subRec.declinedAt || "", cancelSrc: subRec.cancelSrc || "", endedAt: subRec.endedAt || "",
        nextCharge: recPlan(subRec) === "half" || !/^\d{4}-\d{2}-\d{2}$/.test(String(subRec.lastCharge || "")) ? "" : subAddMonth(subRec.lastCharge),
        cancelledBy: subRec.cancelledBy || "", payEmail: subRec.payEmail || "", matched: subRec.matched || "",
        // v9.21: עד מתי היא פתוחה אם מבטלים עכשיו: יום החיוב הבא, ועוד הימים שנשארו לה בתוכנית.
        cancelUntil: recPlan(subRec) === "half" || !/^\d{4}-\d{2}-\d{2}$/.test(String(subRec.lastCharge || "")) ? "" : subShifted(subAddMonth(subRec.lastCharge), subRec),
        photoKey: subPhotoKey(pendingBySheetEmail[w.email] || w.email, subRec, today),
        // v9.08: חבילת חצי שנה שנקנתה בזמן שהוראת הקבע החודשית עוד רצה. הכפתור בכרטיס עוצר אותה.
        orderOpen: recPlan(subRec) === "half" && !!subRec.recurringId && !subRec.orderStoppedAt,
        orderStoppedAt: subRec.orderStoppedAt || "",
      } : null,
      until,
      // מבצע בלאק נובמבר, v8.44.
      bf26: bf26 ? { paidAt: bf26.paidAt || "", order: bf26.order || "" } : null,
      // חברה מביאה חברה: כמה הזמינה, כמה חודשים, ודרך מי הגיעה. v8.39.
      refCode: solo === 10 ? (refMine[w.email] || "") : "",
      ref: refB ? { friends: Number(refB.f) || 0, months: refMonths, days: refDays, ny: refB ? Math.min(refDays, Math.max(0, Number(refB.py) || 0)) : 0, from: (() => { try { return refBy[w.email] ? JSON.parse(refBy[w.email]).from || "" : ""; } catch (e) { return ""; } })() } : null,
      // `override` is only in force while it carries a date. The log survives a clearing, so
      // the office can always see what was done and by whom.
      // **התאריך שהמשרד מקליד, לפני התוספות. v8.46.** חודשי חברה מביאה חברה וימי הטבת
      // נובמבר נוספים על התאריך שהמשרד קובע, ולכן שדה העריכה נפתח עליו ולא על `until`.
      // עד כאן הוא נפתח על `until`, ושמירה בלי שינוי הוסיפה את התוספות פעם שנייה.
      // בלי תוספות הוא `until` עצמו, כולל מבצע 360, שאינו נוסף על תאריך של המשרד.
      untilBase: (ovr && ovr.until) || ((refMonths || refDays) ? sheetEnd : until),
      override: (ovr && ovr.until) ? { until: ovr.until, by: ovr.by || "", at: ovr.at || "" } : null,
      log: (ovr && Array.isArray(ovr.log)) ? ovr.log : [],
      // **עד מתי היא באמת נכנסת**, כולל המנוי החודשי. `until` נשאר מה שהמשרד והגיליון אומרים,
      // כי משם הוא נערך. v8.10.
      accessUntil: (state.subOn && subRec && subRec.paidUntil > until) ? subRec.paidUntil : until,
      expired: !!until && today > until && !state.subOn,
      needsGroup: !w.cancelled && !group && !solo && (start === thisWeek || start === nextWeek),
      // כפילות בגיליון. `dupRows` הוא כמה שורות נושאות את הכתובת שלה ו-`dupStarts`
      // מה כתוב בכל אחת, ו-`dupPhone` הוא הכתובות האחרות שיושבות על אותו טלפון.
      // בלי שתי השורות האלה שתי שורות נראות בדיוק כמו שורה אחת, וזה בדיוק מה
      // שגרם למסך להציג מחזור אחד ולאפליקציה לתת מחזור אחר.
      dupRows: w.dupRows || 0,
      dupStarts: w.dupStarts || null,
      dupPhone: w.dupPhone || null,
    };
  });

  // Who is waiting for an answer. One read of a small hash, and the number rides on each
  // woman so the list can mark her without a second call.
  let pending = {};
  if (RU && RT) {
    try { pending = (await redis(RU, RT, "HGETALL", "notes:pending")) || {}; } catch (e) { pending = {}; }
    if (Array.isArray(pending)) {
      const flat = pending; pending = {};
      for (let i = 0; i < flat.length; i += 2) pending[flat[i]] = flat[i + 1];
    }
  }
  women.forEach((w) => { const n = parseInt(pending[w.email], 10); if (n > 0) w.notes = n; });

  // ===== שימוש בבינה, לכל אישה. v7.41 =====
  //
  // **רון, 23 בספטמבר 2026, על נילי קוניאק: "איך אני יכול לדעת כמה תמונות היא בפועל
  // צרכה?"** המונים יושבים ב-Redis מאז ומתמיד, ושום מסך לא הציג אותם. אלה אותם מונים
  // בדיוק ש-`api/ai.js` סופר ועוצר לפיהם, **ואותן תקרות, שמיובאות משם ולא מועתקות.**
  //
  // **קריאה בלבד.** שום דבר כאן אינו כותב למונה של אישה.
  //
  // **המפתח הוא המייל שבתוקף**, כי זה מה שהאפליקציה שולחת: מי שהמשרד החליף לה כתובת
  // נספרת תחת הכתובת החדשה עוד לפני שהגיליון התעדכן.
  //
  // **קריאה אחת לכל 200 נשים**, בגוף הבקשה ולא בכתובת, כי 2,000 מפתחות בכתובת אחת
  // חורגים מהאורך שהשרת מקבל. **ותקלה משאירה את השורה על "לא ידוע"**, ולא על אפס.
  const forAi = women.filter((w) => w.newApp);
  if (RU && RT && forAi.length) {
    const mget = async (keys) => {
      const out = [];
      for (let i = 0; i < keys.length; i += 200) {
        const r = await fetch(RU, { method: "POST", headers: { Authorization: `Bearer ${RT}`, "Content-Type": "application/json" }, body: JSON.stringify(["MGET", ...keys.slice(i, i + 200)]) });
        if (!r.ok) throw new Error("redis " + r.status);
        const d = await r.json();
        if (!Array.isArray(d.result)) throw new Error("redis mget");
        out.push(...d.result);
      }
      return out;
    };
    try {
      const aiEmail = (w) => String(w.pendingEmail || w.email || "").trim().toLowerCase();
      const photos = await mget(forAi.map((w) => `ai:photos:${aiEmail(w)}`));
      const days = await mget(forAi.map((w) => `ai:day:${aiEmail(w)}:${today}`));
      forAi.forEach((w, i) => { w.ai = { photos: parseInt(photos[i], 10) || 0, today: parseInt(days[i], 10) || 0 }; });
      // ומנויה בתוקף: הצילומים של החודש הנוכחי, מאותו מונה ש-api/ai.js עוצר לפיו. v8.10.
      const subbed = forAi.filter((w) => w.sub && w.sub.status !== "ended");
      if (subbed.length) {
        const sp = await mget(subbed.map((w) => w.sub.photoKey));
        subbed.forEach((w, i) => { w.ai.subPhotos = parseInt(sp[i], 10) || 0; });
      }
    } catch (e) { /* the line reads "not known", never zero */ }
  }
  women.forEach((w) => { if (w.sub) delete w.sub.photoKey; });

  // The tile and the queue must say the same number. The tile used to add up only the women
  // the list itself holds, and the queue reads the pending hash straight, so a woman who
  // wrote a note and is not on the list - no address in her row, or a row the reader had to
  // drop - was counted by one and not by the other. Ron saw 9 on the tile and 12 in the
  // queue. Counted here, once, from the source the queue uses.
  const onList = new Set(women.map((w) => w.email));
  let notesTotal = 0, notesOff = 0;
  Object.keys(pending).forEach((em) => {
    const n = parseInt(pending[em], 10);
    if (!(n > 0)) return;
    notesTotal += n;
    if (!onList.has(em)) notesOff += n;
  });

  // Rows in the file with a phone and no address. Everything we hold about a woman is filed
  // under her address, so until one exists she cannot sign in and nothing about her is
  // visible anywhere. Cancelled rows are left out: there is nothing to fix there.
  // A phone the office has already supplied an address for drops off this list at once,
  // even though her row in the file still has none. Otherwise the clerk would keep seeing
  // her there for as long as the export takes and would fill it in a second time.
  const fixedPhones = new Set(manualRows.map((r) => r.phone).filter(Boolean));
  const noEmail = (sheet.noEmail || []).filter((r) => !r.cancelled && !fixedPhones.has(r.phone)).map((r) => ({
    ...r,
    end: r.start ? ymd(accessEnd(new Date(r.start + "T00:00:00Z"), r.months, r.solo)) : "",
  }));

  // מי שהמשרד ביקש להתעלם ממנה במסך "בעיות בגיליון". קריאה אחת לכולן.
  //
  // **ההתעלמות תקפה למצב שהיה כשלחצו עליה בלבד.** אם השורות שלה בגיליון
  // השתנו מאז, היא חוזרת לרשימה ונאמר לה למה. **הרשומה עצמה נשארת** ואינה
  // נמחקת כאן: מחיקה במסלול קריאה הייתה מוחקת החלטה של המשרד בכל פעם
  // שחישוב החתימה זז ולו במעט.
  let ign = {};
  if (RU && RT) {
    try { ign = (await redis(RU, RT, "HGETALL", "admin:ignore")) || {}; } catch (e) { ign = {}; }
    if (Array.isArray(ign)) {
      const flat = ign; ign = {};
      for (let i = 0; i < flat.length; i += 2) ign[flat[i]] = flat[i + 1];
    }
  }
  const markIgnore = (kind, id, x) => {
    const raw = ign[ignoreKey(kind, id)];
    if (!raw) return;
    let rec = null;
    try { rec = JSON.parse(raw); } catch (e) { return; }
    if (!rec) return;
    const same = rec.sig === probSig(kind, x);
    x.ign = { by: rec.by || "", at: rec.at || "", on: same, stale: !same };
  };
  women.forEach((w) => { if (w.dupRows > 1 || (w.dupPhone && w.dupPhone.length)) markIgnore("dup", w.email, w); });
  noEmail.forEach((r) => markIgnore("mail", r.phone, r));

  // "שילמו ולא נרשמו", v8.50. קריאה בלבד, ותקלה מחזירה `null` ולא רשימה ריקה שנראית תקינה.
  let paidUnreg = null;
  if (RU && RT) { try { paidUnreg = await paidUnregistered((cmd) => redisPost(RU, RT, cmd)); } catch (e) { paidUnreg = null; } }
  const listBody = { ok: true, today, version: ADMIN_VERSION, paidUnreg, owner: !!me.owner, me: me.name || "", headers: sheet.headers, skipped: sheet.skipped, sheetNewAppRows: sheet.sheetNewAppRows, rawHeaders: sheet.rawHeaders, aiLimits: { photos: PHOTO_LIMIT, day: DAILY_LIMIT, subPhotos: SUB_PHOTO_LIMIT }, women, notesTotal, notesOff, noEmail, source, rev };
  return sendList(req, res, listBody);
}

// ===== הרשימה יוצאת דחוסה. v7.82 =====
//
// **התשובה הזאת נושאת כל אישה בגיליון**, כולל קג'אבי. נמדד על הגיליון והנתונים האמיתיים,
// שלוש פעמים, 06.10.2026: **2,570,514 בתים ל-2,553 נשים**, כ-1,000 לאישה. **ולוורסל יש
// תקרה של 4.5MB לתשובה של פונקציה** (אומת בתיעוד שלהם, FUNCTION_PAYLOAD_TOO_LARGE), כלומר
// המסך היה מפסיק להיטען בסביבות 4,400 נשים.
//
// **דחוסה היא 132,863 בתים, פי 19 פחות, ב-20 עד 30 אלפיות שנייה.** הדפדפן פותח אותה לבד,
// כמו כל אתר, ולכן המסך עצמו לא השתנה. **דפדפן שלא ביקש דחיסה מקבל אותה כמו קודם**, וכל
// תקלה בדחיסה נופלת לתשובה הרגילה.
//
// **מה שלא נמדד:** שוורסל סופרת את הגודל אחרי הדחיסה. זו הערכה, כי התקרה היא על מה
// שהפונקציה שולחת. **ומה שזה אינו פותר:** הרשימה עדיין גדלה עם כל אישה. הפתרון לטווח ארוך
// הוא שהמסך יבקש רק את מה שהוא מציג.
function sendList(req, res, body) {
  const accept = String((req.headers && (req.headers["accept-encoding"] || req.headers["Accept-Encoding"])) || "");
  if (/\bgzip\b/i.test(accept) && typeof res.setHeader === "function" && typeof res.end === "function") {
    try {
      const buf = gzipSync(JSON.stringify(body));
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Content-Encoding", "gzip");
      res.setHeader("Vary", "Accept-Encoding");
      res.statusCode = 200;
      return res.end(buf);
    } catch (e) { /* נופל לתשובה הרגילה */ }
  }
  return res.status(200).json(body);
}
