// ===== דיווח קריסות מהאפליקציה. v9.32 =====
//
// רון, 18.12.2026: "שאנחנו נוכל לדעת מראש שיש איזושהי בעיה בלי שהיא תדווח לי", ו"כן, תבנה
// בדב עם המייל ובנוסח שהצעת". עד כאן קריסה בטלפון הייתה מסך לבן, ושמענו עליה רק אם כתבה.
//
// האפליקציה שולחת: סוג (render, error, promise), השגיאה, איפה (שמות הרכיבים מהקריסה),
// סוג מכשיר, גרסה, והמייל שלה. **שום נתון על מה שמילאה.** נשמר ב-`crash:log:<יום>`
// (500 אחרונים, 30 יום), ונספר ב-`crash:cnt:<יום>` לפי גרסה וסוג. רעש של רשת ("Failed to
// fetch") אינו נשמר בכלל.
//
// **מייל רק כשזה לא מקרה של אישה אחת.** רון: "כל קריסה של איזה מישהי שיכול להיות שזה בכלל
// משהו מקומי שלה, אני אתחיל לקבל מיילים?" לכן שני כללים בלבד, וכל אחד פעם אחת:
// 1. אותה שגיאה אצל 3 נשים שונות באותו יום (`SAME_WOMEN`).
// 2. 10 נשים שונות עם קריסה כלשהי באותה שעה (`HOUR_WOMEN`), כלומר משהו נשבר בגדול.
// כל השאר מופיע רק בדוח הבוקר. **המספרים הם הערכה ולא מדידה**, ואחרי שבוע של ספירה מכיילים.
// פתוח בלי מפתח, כמו `?contev`, ולכן מוגבל ל-20 דיווחים בדקה לכל כתובת רשת.

import { cleanEmail } from "./_email.js";

export const KINDS = ["render", "error", "promise"];
export const LOG = (d) => "crash:log:" + d;
export const CNT = (d) => "crash:cnt:" + d;
export const SIG = (d) => "crash:sig:" + d;
export const RL = (ip, min) => "crash:rl:" + ip + ":" + min;
export const RL_MAX = 20;
export const SAME_WOMEN = 3;
export const HOUR_WOMEN = 10;
const h32 = (s) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; return h.toString(36); };
const DAYS30 = 30 * 86400;

const NOISE = /ResizeObserver loop|^Script error\.?$|Failed to fetch|Load failed|NetworkError|AbortError|operation was aborted|cancelled|Importing a module script failed|dynamically imported module/i;
export const isNoise = (msg) => NOISE.test(String(msg || ""));

const cut = (v, n) => String(v == null ? "" : v).replace(/[\u0000-\u0008\u000B-\u001F]/g, "").slice(0, n);

export function validCrash(body) {
  let b = body;
  if (typeof b === "string") { try { b = JSON.parse(b); } catch (e) { return null; } }
  if (!b || typeof b !== "object") return null;
  if (!KINDS.includes(b.kind)) return null;
  const msg = cut(b.msg, 300).trim();
  if (!msg) return null;
  const v = /^[0-9]{1,2}\.[0-9]{1,3}$/.test(String(b.v || "")) ? String(b.v) : "?";
  const email = cleanEmail(b.email);
  return {
    kind: b.kind,
    msg,
    stack: cut(b.stack, 600),
    where: cut(b.where, 120),
    dev: cut(b.dev, 40),
    v,
    email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email.slice(0, 120) : "",
  };
}

export const sigOf = (c) => c.kind + "|" + c.msg.toLowerCase().replace(/\d+/g, "#").slice(0, 100);

const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]));
const KIND_HE = { render: "המסך קרס", error: "שגיאה בקוד", promise: "שגיאה ברקע" };

export function crashMail(c, at, women) {
  const row = (k, v) => `<tr><td style="padding:4px 0;color:#6b6b72;font-size:14px;vertical-align:top">${k}</td><td style="padding:4px 0 4px 12px;color:#1f1f24;font-size:14px">${esc(v || "-")}</td></tr>`;
  const subject = `קריסה חדשה באפליקציה · v${c.v}`;
  const html = `<div dir="rtl" style="font-family:Arial,Helvetica,sans-serif;max-width:520px;padding:16px">
    <h2 style="margin:0 0 10px;color:#D45D79;font-size:19px">קריסה חדשה באפליקציה</h2>
    <div style="font-size:14px;color:#1f1f24;margin-bottom:10px">השגיאה הזאת הופיעה היום אצל ${women} נשים שונות. ההמשך נספר בדוח הבוקר, ומייל נוסף על אותה שגיאה לא יישלח היום.</div>
    <table style="border-collapse:collapse">
      ${row("גרסה", "v" + c.v)}${row("סוג", KIND_HE[c.kind] || c.kind)}${row("השגיאה", c.msg)}${row("איפה", c.where)}${row("מכשיר", c.dev)}${row("מייל", c.email)}${row("שעה", at)}
    </table>
    ${c.stack ? `<pre dir="ltr" style="font-size:11px;color:#8a8a90;white-space:pre-wrap;margin-top:12px">${esc(c.stack)}</pre>` : ""}
  </div>`;
  return { subject, html };
}

// pipe: מערך פקודות ← מערך {result}. mail: (subject, html) ← בוליאני. תקלה במייל לעולם אינה מכשילה.
export async function recordCrash(pipe, c, day, ip, minute, mail, at, hour) {
  if (isNoise(c.msg)) return { ok: true, ignored: "noise" };
  const r1 = await pipe([["INCR", RL(ip || "?", minute)], ["EXPIRE", RL(ip || "?", minute), "120"]]);
  const n = Number(r1 && r1[0] && r1[0].result) || 0;
  if (n > RL_MAX) return { ok: true, limited: true };
  const sh = h32(sigOf(c));
  const who = c.email || "ip:" + (ip || "?");
  const hr = String(hour == null ? Math.floor(minute / 60) : hour);
  const rec = JSON.stringify({ at, ...c });
  const r2 = await pipe([
    ["SADD", WHO(day, sh), who], ["SCARD", WHO(day, sh)], ["EXPIRE", WHO(day, sh), String(2 * 86400)],
    ["SADD", HOURW(hr), who], ["SCARD", HOURW(hr)], ["EXPIRE", HOURW(hr), "7200"],
    ["LPUSH", LOG(day), rec], ["LTRIM", LOG(day), "0", "499"], ["EXPIRE", LOG(day), String(DAYS30)],
    ["HINCRBY", CNT(day), c.v + "|" + c.kind, "1"], ["EXPIRE", CNT(day), String(DAYS30)],
  ]);
  const same = Number(r2 && r2[1] && r2[1].result) || 0;
  const inHour = Number(r2 && r2[4] && r2[4].result) || 0;
  let mailed = false;
  const send = async (key, ttl, m) => {
    const r = await pipe([["SET", key, "1", "NX", "EX", String(ttl)]]);
    if (!(r && r[0] && r[0].result === "OK")) return false;
    try { return !!(await mail(m.subject, m.html)); } catch (e) { return false; }
  };
  if (mail && c.kind !== "promise" && same >= SAME_WOMEN) mailed = await send(MAILED(day, sh), 2 * 86400, crashMail(c, at, same));
  if (mail && !mailed && inHour >= HOUR_WOMEN) mailed = await send(MAILED_H(hr), 7200, spikeMail(c, at, inHour));
  return { ok: true, same, inHour, mailed };
}
export const WHO = (d, sh) => "crash:who:" + d + ":" + sh;
export const HOURW = (h) => "crash:hour:" + h;
export const MAILED = (d, sh) => "crash:mailed:" + d + ":" + sh;
export const MAILED_H = (h) => "crash:mailedh:" + h;
export function spikeMail(c, at, n) {
  return {
    subject: `קריסות אצל ${n} נשים באותה שעה · v${c.v}`,
    html: `<div dir="rtl" style="font-family:Arial,Helvetica,sans-serif;max-width:520px;padding:16px"><h2 style="margin:0 0 10px;color:#D45D79;font-size:19px">הרבה קריסות באותה שעה</h2><div style="font-size:14px;color:#1f1f24">${n} נשים שונות קיבלו קריסה באותה שעה. האחרונה: ${esc(c.msg)} (v${esc(c.v)}, ${esc(at)}). אם הגרסה עלתה עכשיו, כדאי לשקול להחזיר את הקודמת בוורסל.</div></div>`,
  };
}

// לדוח הבוקר: סך הכל, ולפי גרסה. flat הוא HGETALL כמערך.
export function crashSummary(flat) {
  const out = { total: 0, byV: {} };
  const a = Array.isArray(flat) ? flat : [];
  for (let i = 0; i < a.length; i += 2) {
    const n = Number(a[i + 1]) || 0;
    const v = String(a[i]).split("|")[0];
    out.total += n;
    out.byV[v] = (out.byV[v] || 0) + n;
  }
  return out;
}
