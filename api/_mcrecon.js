// ===== בדיקה מול מניצ'ט, הרצת ניסיון. v9.45 =====
//
// רון, 18.12.2026: "למה צריך תוכנית? ... אם זה סתם בדיקה ... תעשה אותה." ומלפני כן: "בוא
// נעשה לזה הרצת ניסיון, שאני אוכל לראות ולאשר שינויים שהוא תפס."
//
// **הבעיה:** השרת מתעדכן רק כשאוטומציה במניצ'ט שולחת אליו בקשה. שינוי ביד, פעולה על כמה
// אנשי קשר יחד, או אוטומציה בלי בקשה לשרת, לא מגיעים אליו. נמצא על לובה ועל 6483839,
// שהביטול שלהן לא הגיע, ועל מירית, שבמניצ'ט אין לה מייל.
//
// **מה זה עושה:** כל שעה, עד `RECON_CAP` נשים שעוד לא נבדקו היום. לכל אחת קריאה אחת
// למניצ'ט לפי הטלפון, ומשם **אותו חישוב של `ingest`** (המיזוג, התגיות שהוסרו, ההשוואה
// של היומן), בלי לכתוב. מה שהיה משתנה נשמר ב-`mc:recon:found`, ורון רואה אותו בתפריט
// ☰ של מסך הניהול.
//
// **מה זה לא עושה:** לא כותב ל-`mc:rows`, לא לגיליון, לא למניצ'ט, לא ליומן של האישה, ולא
// נוגע בגישה. תקלה במניצ'ט: האישה פשוט תיבדק בריצה הבאה.
//
// **ההגנה שכבר כתובה כאן לקראת השלב הבא:** שדה שהתרוקן במניצ'ט (תאריך התחלה או מייל)
// מסומן `empty`, ובשלב שמתקן לבד הוא לא יועתק לשרת אלא יוצג כהתראה.

import { fromFullContact, isMember, mcHistDiff, emailOf } from "./_mcsync.js";
import { canonStart } from "./_sheet.js";

export const RECON_FOUND = "mc:recon:found"; // טלפון → JSON של מה שהיה משתנה
export const RECON_DAY = "mc:recon:day";     // טלפון → היום (ישראל) שבו נבדקה לאחרונה
export const RECON_LAST = "mc:recon:last";   // דוח הריצה האחרונה
export const RECON_CAP = 100;
export const RECON_NOMAIL = "mc:recon:nomail"; // JSON: מי שאין לה מייל, ולכן גם אין לה תאריך סוף גישה. v9.47

// **סוף הגישה במניצ'ט. v9.47.** רון, 21.12.2026: "אני לא רוצה שייווצר מצב שנשים יקבלו הודעות
// בזמן שהן לא אמורות לקבל, או שהן בכלל לא יקבלו הודעות שהן אמורות לקבל." השדה "סוף גישה
// לתוכנית" נכתב מהשרת (`api/_endsync.js`), אבל השרת זוכר רק מה הוא כתב ואינו קורא מה כתוב
// בפועל. כאן קוראים אותו מאותה קריאה למניצ'ט שהבדיקה כבר עושה, בלי קריאה נוספת.
export const END_FIELD_ID = 15235599;
export const END_FIELD_NAME = "סוף גישה לתוכנית";
export function endOf(sub) {
  const cf = (sub && Array.isArray(sub.custom_fields)) ? sub.custom_fields : [];
  const f = cf.find((x) => x && (Number(x.id) === END_FIELD_ID || x.name === END_FIELD_NAME));
  const m = f && /^(\d{4}-\d{2}-\d{2})/.exec(String(f.value || ""));
  return m ? m[1] : "";
}
// מי שבגיליון בלי מייל, עם תאריך התחלה, באפליקציה החדשה, לא ביטלה, והגישה עוד לא נגמרה.
export function noMailList(noEmail, today) {
  return (noEmail || []).filter((r) => r && r.phone && r.start && r.sheetNewApp && !r.cancelled && (!r.end || r.end >= today))
    .map((r) => ({ phone: String(r.phone), name: [r.first, r.last].filter(Boolean).join(" ").trim(), start: r.start, end: r.end || "" }));
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// מי נבדקת: באפליקציה החדשה, עם תאריך התחלה וטלפון, שהגישה שלה עוד פתוחה לפי השרת.
// אותה אישה על שתי כתובות עם אותו טלפון: פעם אחת.
export function reconTargets(women, today) {
  const out = {};
  for (const w of women || []) {
    const phone = String((w && w.phone) || "").replace(/[^\d]/g, "");
    if (!phone || !w.newApp || !w.start || !DATE_RE.test(String(w.until || ""))) continue;
    if (w.until < today) continue;
    if (out[phone]) continue;
    const name = [w.first, w.last].filter(Boolean).join(" ").trim();
    out[phone] = { email: String(w.email || ""), name };
  }
  return out;
}

// מה `ingest` היה עושה לשורה `prev` אילו מניצ'ט היה שולח את `sub` עכשיו. **בלי לכתוב.**
// מחזיר { kind, changes }:
//   same     אין הבדל
//   diff     changes: רשימה בשפת היומן (mc:start, mc:cancelled, ...) ועוד mc:email
//   missing  אין לה שורה בשרת, ובמניצ'ט היא חברה
//   remove   יש לה שורה בשרת, ולפי מניצ'ט היא כבר לא חברה
export function reconDiff(prev, sub) {
  const { cells: inc, tags } = fromFullContact(sub);
  const pc = prev && prev.cells ? canonStart(prev.cells) : null;
  const cells = canonStart(Object.assign({}, pc, canonStart(inc)));
  if (tags && prev && Array.isArray(prev.tags)) for (const t of prev.tags) if (!tags.includes(t)) cells[t] = "";
  if (!prev || !pc) return { kind: isMember(cells) ? "missing" : "same", changes: [] };
  if (!isMember(cells)) return { kind: "remove", changes: [] };
  const changes = mcHistDiff(prev, cells, tags).map((e) => {
    if (e.field === "mc:start" && !e.to) return { ...e, empty: true };
    return e;
  });
  const e0 = emailOf(pc), e1 = emailOf(cells);
  if (e0 !== e1) changes.push(e1 ? { field: "mc:email", from: e0, to: e1 } : { field: "mc:email", from: e0, to: "", empty: true });
  return { kind: changes.length ? "diff" : "same", changes };
}

// ריצה אחת. `find(phone)` מחזיר { ok, list } (list: כל אנשי הקשר עם הטלפון), `getRow(phone)`
// את השורה בשרת או null. `day` הוא מה שכבר נבדק (טלפון → יום).
// `ends`: טלפון → סוף הגישה שהשרת מחשב (`endTargets`). `sent`: מה שהשרת כבר כתב (`mc:endsent`).
export async function reconRun({ targets, today, day, find, getRow, ends = null, sent = null, cap = RECON_CAP, now = Date.now() }) {
  const phones = Object.keys(targets).sort();
  const todo = phones.filter((p) => (day && day[p]) !== today).slice(0, cap);
  const out = { targets: phones.length, checkedToday: phones.length - phones.filter((p) => (day && day[p]) !== today).length, ran: 0, failed: 0, found: {}, clear: [], day: {} };
  const at = new Date(now).toISOString();
  for (const p of todo) {
    let f;
    try { f = await find(p); } catch (e) { f = null; }
    if (!f || !f.ok) { out.failed++; continue; }
    out.ran++;
    out.day[p] = today;
    const who = targets[p];
    const list = Array.isArray(f.list) ? f.list : [];
    if (list.length === 0) { out.found[p] = { ...who, at, kind: "notfound", changes: [] }; continue; }
    if (list.length > 1) { out.found[p] = { ...who, at, kind: "multi", count: list.length, changes: [] }; continue; }
    let endIssue = null;
    if (ends) {
      const want = ends[p] || "", have = endOf(list[0]);
      if (want && have !== want) endIssue = { want, have, pending: !sent || sent[p] !== want };
    }
    let prev = null;
    try { prev = await getRow(p); } catch (e) { out.failed++; out.ran--; delete out.day[p]; continue; }
    let r;
    try { r = reconDiff(prev, list[0]); } catch (e) { out.failed++; out.ran--; delete out.day[p]; continue; }
    if (r.kind === "same" && !endIssue) out.clear.push(p);
    else out.found[p] = { ...who, at, kind: r.kind === "same" ? "end" : r.kind, changes: r.changes, ...(endIssue ? { endIssue } : {}) };
  }
  out.checkedToday += out.ran;
  return out;
}

// ===== הדף שרון רואה =====
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const dmy = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || "")); return m ? `${m[3]}.${m[2]}.${m[1]}` : String(s || ""); };
const ON_OFF = {
  "mc:cancelled": ["סומנה במניצ'ט כמבטלת 360", "הביטול של 360 הוסר במניצ'ט"],
  "mc:cancelproc": ["סומנה במניצ'ט ביטול בתהליך", "ביטול בתהליך הוסר במניצ'ט"],
  "mc:freeze": ["סומנה במניצ'ט בהקפאה", "ההקפאה הוסרה במניצ'ט"],
  "mc:smart": ["סומנה במניצ'ט סמארט", "סמארט הוסר במניצ'ט"],
  "mc:glowfull": ["קורס האיפור המלא נוסף במניצ'ט", "קורס האיפור המלא הוסר במניצ'ט"],
  "mc:glowsolo": ["הטבת Glow נוספה במניצ'ט", "הטבת Glow הוסרה במניצ'ט"],
};
export function changeText(e) {
  if (e.field === "mc:start") return e.empty ? `תאריך ההתחלה ריק במניצ'ט (בשרת ${dmy(e.from)})` : `תאריך התחלה: בשרת ${dmy(e.from)}, במניצ'ט ${dmy(e.to)}`;
  if (e.field === "mc:join") return `תאריך התחלה: בשרת ריק, במניצ'ט ${dmy(e.to)}`;
  if (e.field === "mc:email") return e.empty ? `המייל ריק במניצ'ט (בשרת ${e.from})` : `מייל: בשרת ${e.from || "ריק"}, במניצ'ט ${e.to}`;
  if (e.field === "mc:group") return `קבוצה: בשרת ${e.from || "ללא"}, במניצ'ט ${e.to || "ללא"}`;
  const t = ON_OFF[e.field];
  return t ? (e.to ? t[0] : t[1]) : e.field;
}
export function endText(x) {
  return `סוף גישה: לפי השרת ${dmy(x.want)}, במניצ'ט ${x.have ? dmy(x.have) : "ריק"}` + (x.pending ? " · השרת עוד לא כתב אותו, והוא ייכתב בריצה הקרובה" : "");
}
const KIND = {
  end: "תאריך סוף הגישה במניצ'ט שונה ממה שהשרת חישב",
  diff: "יתעדכנו בשרת",
  missing: "חסרות בשרת, ובמניצ'ט הן רשומות",
  remove: "בשרת הן רשומות, ובמניצ'ט כבר לא",
  notfound: "לא נמצאו במניצ'ט לפי הטלפון",
  multi: "כמה אנשי קשר במניצ'ט עם אותו טלפון. תאריך סוף הגישה נכתב רק לאחד מהם",
};
export function reconHtml({ found, last, noMail }) {
  const rows = Object.entries(found || {});
  const by = {};
  for (const [phone, r] of rows) (by[r.kind] = by[r.kind] || []).push([phone, r]);
  let body = "";
  for (const k of Object.keys(KIND)) {
    const list = by[k] || [];
    if (!list.length) continue;
    list.sort((a, b) => String(a[1].name).localeCompare(String(b[1].name), "he"));
    body += `<h2>${KIND[k]} (${list.length})</h2>`;
    for (const [phone, r] of list) {
      const warn = (r.changes || []).some((e) => e.empty) || (r.endIssue && !r.endIssue.pending);
      body += `<div class="w${warn ? " warn" : ""}"><b>${esc(r.name || "ללא שם")}</b> · ${esc(r.email)} · <span dir="ltr">${esc(phone)}</span>` +
        (r.changes && r.changes.length ? "<ul>" + r.changes.map((e) => `<li${e.empty ? ' class="e"' : ""}>${esc(changeText(e))}${e.empty ? " · לא יועתק לשרת, צריך לבדוק במניצ'ט" : ""}</li>`).join("") + "</ul>" : "") +
        (r.endIssue ? `<ul><li class="${r.endIssue.pending ? "" : "e"}">${esc(endText(r.endIssue))}</li></ul>` : "") +
        (k === "multi" ? `<div class="s">${r.count} אנשי קשר</div>` : "") +
        `<div class="s">נבדקה ${esc(dmy(String(r.at).slice(0, 10)))}</div></div>`;
    }
  }
  const nm = Array.isArray(noMail) ? noMail : [];
  if (nm.length) {
    body += `<h2>אין להן מייל, ולכן אין להן כניסה לאפליקציה ואין להן תאריך סוף גישה במניצ'ט (${nm.length})</h2><p class="s">התיקון: במסך הניהול, ☰ ← בעיות בגיליון ← חסר מייל. אחרי שהמייל נשמר, השרת כותב את תאריך סוף הגישה לבד תוך שעה.</p>`;
    for (const r of nm.slice().sort((a, b) => String(a.start).localeCompare(String(b.start)))) {
      body += `<div class="w warn"><b>${esc(r.name || "ללא שם")}</b> · <span dir="ltr">${esc(r.phone)}</span><div class="s">התחלה ${esc(dmy(r.start))}${r.end ? ` · גישה עד ${esc(dmy(r.end))}` : ""}</div></div>`;
    }
  }
  if (!body) body = "<p>לא נמצא שום הבדל בין השרת למניצ'ט עד עכשיו.</p>";
  const head = last
    ? `<p class="s">נבדקו היום ${last.checkedToday} מתוך ${last.targets} נשים · ריצה אחרונה ${esc(new Date(last.at).toLocaleString("he-IL", { timeZone: "Asia/Jerusalem" }))}${last.failed ? ` · ${last.failed} לא נבדקו בגלל תקלה במניצ'ט, וייבדקו בריצה הבאה` : ""}</p>`
    : `<p class="s">הבדיקה עוד לא רצה.</p>`;
  return `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>בדיקה מול מניצ'ט</title>
<style>body{font-family:system-ui,Arial,sans-serif;max-width:760px;margin:0 auto;padding:16px;color:#111;line-height:1.5}h1{font-size:20px}h2{font-size:16px;margin-top:24px}.w{border:1px solid #ddd;border-radius:10px;padding:10px 12px;margin:8px 0}.w.warn{border-color:#e8a33d;background:#fff8ec}ul{margin:6px 0;padding-inline-start:20px}li.e{color:#a35a00}.s{color:#555;font-size:13px}.box{background:#f3f0fa;border-radius:10px;padding:10px 12px}</style></head><body>
<h1>בדיקה מול מניצ'ט · הרצת ניסיון</h1>
<div class="box">הבדיקה לא משנה כלום. היא מראה מה היה משתנה בשרת אילו היינו מעדכנים אותו לפי מניצ'ט, ואם תאריך סוף הגישה במניצ'ט שונה ממה שהשרת חישב. כל אישה פעילה נבדקת פעם ביום.</div>
${head}${body}</body></html>`;
}
