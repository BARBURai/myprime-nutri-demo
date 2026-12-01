// הודעה חד פעמית לכל המשתתפות הפעילות. v8.81
//
// רון, 01.12.2026, על הכתוביות: "הייתי שולח היום איזה נוטיפיקציה לכולם". ואחר כך: "רק מי
// שהתוכנית שלה עדיין פעילה שרשומה להתראות, הודעת מערכת בלי חתימה".
//
// **מי מקבלת:** מכשיר שרשום להתראות (`push:subs`), שהתאריך בו הוא יום 1 עד 70 בתוכנית, ואינה
// בהקפאה או חסומה על ידי המשרד. **ומנויה חודשית שהמנוי שלה פתוח**, גם אחרי יום 70.
// **בלי תאריך התחלה לא נשלח**, בניגוד להתראות הקבועות, כי כאן אין נזק בשתיקה.
// **בשבת ובחג לא נשלח בכלל**, כמו כל ההתראות.
//
// **פעמיים אותה הודעה באותו יום אינה יוצאת**, כדי שלחיצה כפולה לא תשלח שוב לכולן.
import webpush from "web-push";
import { isQuietDay } from "./_hebcal.js";
// **המנוי נקרא כאן ישירות ולא מ-`_sub.js`**, כדי שהקובץ יהיה זהה בדב ובמיין, שאין בו מנוי.
// אותו כלל של `subOpen`: `paidUntil` כולל את ימי החסד, והיום האחרון בכלל. מסד בלי מנויות
// מחזיר רשימה ריקה, ואז שום דבר אינו משתנה.
const SUB_HASH = "admin:subs";
function subOpen(raw, today) {
  let r = null;
  try { r = JSON.parse(raw); } catch (e) { return false; }
  return !!(r && /^\d{4}-\d{2}-\d{2}$/.test(String(r.paidUntil || "")) && String(today) <= r.paidUntil);
}

export const PROGRAM_DAYS = 70;
export const ANNOUNCE_TAG = "announce";
export const ANNOUNCE_LOG = "push:announce:log";
export const announceLock = (day, title, text) => {
  let h = 0;
  const s = String(title) + "\u0000" + String(text);
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return "push:announce:" + day + ":" + (h >>> 0).toString(36);
};

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})/;
export function programDay(startDate, today) {
  const m = String(startDate || "").match(DATE_RE);
  if (!m) return null;
  const a = Date.UTC(+m[1], +m[2] - 1, +m[3]);
  const t = String(today).match(DATE_RE);
  const b = Date.UTC(+t[1], +t[2] - 1, +t[3]);
  return Math.floor((b - a) / 86400000) + 1;
}

const flat = (raw) => {
  const out = {};
  if (Array.isArray(raw)) { for (let i = 0; i + 1 < raw.length; i += 2) out[raw[i]] = raw[i + 1]; }
  else if (raw && typeof raw === "object") Object.assign(out, raw);
  return out;
};

// הבחירה עצמה, בלי שום קריאה החוצה, כדי שהבדיקה תריץ אותה ישירות.
export function pickTargets(subsRaw, overridesRaw, subRecsRaw, today) {
  const blocked = new Set();
  for (const [em, v] of Object.entries(flat(overridesRaw))) {
    let o = null;
    try { o = JSON.parse(v); } catch (e) { continue; }
    if (o && o.blocked === "1") blocked.add(em.toLowerCase());
    else if (o && o.freeze && (!o.freeze.back || !o.freeze.week || today < o.freeze.back)) blocked.add(em.toLowerCase());
  }
  const subbed = new Set();
  for (const [em, v] of Object.entries(flat(subRecsRaw))) if (subOpen(v, today)) subbed.add(em.toLowerCase());
  const out = [];
  for (const [endpoint, v] of Object.entries(flat(subsRaw))) {
    let rec = null;
    try { rec = JSON.parse(v); } catch (e) { continue; }
    if (!rec || !rec.sub) continue;
    const email = String(rec.email || "").trim().toLowerCase();
    if (!email) continue;
    const isSub = subbed.has(email);
    if (!isSub && blocked.has(email)) continue;
    const day = programDay(rec.startDate, today);
    const inProgram = day != null && day >= 1 && day <= PROGRAM_DAYS;
    if (!inProgram && !isSub) continue;
    out.push({ endpoint, sub: rec.sub, email });
  }
  return out;
}

export async function loadTargets(redis, today) {
  const [subs, ov, sr] = await Promise.all([
    redis(["HGETALL", "push:subs"]),
    redis(["HGETALL", "admin:overrides"]),
    redis(["HGETALL", SUB_HASH]),
  ]);
  return pickTargets(subs, ov, sr, today);
}

export function summary(targets) {
  return { devices: targets.length, women: new Set(targets.map((t) => t.email)).size };
}

// שליחה עם תקרת המתנה לכל מכשיר ו-25 במקביל, כמו ההתראות הקבועות (v7.68).
export async function sendAll(targets, payload, { timeout = 10000, concurrency = 25 } = {}) {
  let sent = 0, failed = 0, gone = 0, i = 0;
  const women = new Set();
  async function one(t) {
    let timer;
    const stop = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error("timeout")), timeout); });
    try {
      await Promise.race([webpush.sendNotification(t.sub, payload, { timeout }), stop]);
      sent++; women.add(t.email);
    } catch (e) {
      if (e && (e.statusCode === 404 || e.statusCode === 410)) gone++; else failed++;
    } finally { clearTimeout(timer); }
  }
  async function worker() { while (i < targets.length) { const t = targets[i++]; await one(t); } }
  await Promise.all(Array.from({ length: Math.min(concurrency, targets.length) }, worker));
  return { sent, failed, gone, women: women.size };
}

export { isQuietDay };
