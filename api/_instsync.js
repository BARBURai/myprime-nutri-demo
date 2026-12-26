// ===== השדה "מצב התקנה" במניצ'ט. v9.51 =====
//
// רון, 26.12.2026: הודעת יום ראשון במניצ'ט (08:00 ביום ההתחלה) תהיה שונה למי שהאפליקציה
// מותקנת אצלה ולמי שלא, "לפי הידע שיש לנו" ולא לפי כפתור "התקנתי בהצלחה". אישר את השם ואת
// שלושת הערכים, ואותם בדיוק האוטומציה קוראת. **אסור לשנות אותם בלי לעדכן את האוטומציה.**
//
// **מאיפה זה בא:** האפליקציה מוסיפה `inst=1` לפנייה לשער כשהיא פתוחה מהאפליקציה המותקנת,
// והשער רושם ב-`admin:inst` (HSETNX, מייל לתאריך) את הפעם הראשונה. **לעולם לא חוזר אחורה**,
// ולכן מי שהתקינה ואחר כך נכנסה מהמחשב נשארת "מותקנת". למי שהייתה לפני v9.51: מי ש-
// `admin:usage` שלה אומר standalone מסומנת כאן פעם אחת (`backfill`).
//
// **מי:** באפליקציה החדשה, עם טלפון, לא ביטלה, והמחזור שלה מתחיל בשבועיים הקרובים או
// התחיל בשבוע האחרון. **רק מה שהשתנה נכתב** (`mc:instsent`, טלפון לערך).

export const INST_FIELD_NAME = "מצב התקנה";
export const INST_VALUES = { installed: "מותקנת", browser: "רק בדפדפן", none: "עוד לא נכנסה" };
export const INST_KEY = "admin:inst";
export const INST_SENT_KEY = "mc:instsent";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const RANK = { [INST_VALUES.installed]: 3, [INST_VALUES.browser]: 2, [INST_VALUES.none]: 1 };

function addDays(ymd, n) {
  const d = new Date(ymd + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function emailsOf(w) {
  return [w && w.email, w && w.pendingEmail].map((e) => String(e || "").trim().toLowerCase()).filter(Boolean);
}

// הנשים שבטווח, לפני שיודעים מה מצבן. טלפון לרשימת מיילים.
export function instCandidates(women, today) {
  const from = addDays(today, -7), to = addDays(today, 14);
  const byPhone = {};
  for (const w of women || []) {
    const phone = String((w && w.phone) || "").replace(/[^\d]/g, "");
    if (!phone || !w.newApp || !DATE_RE.test(String(w.start || ""))) continue;
    if (w.start < from || w.start > to) continue;
    if (w.cancelled || (w.state && w.state.reason === "cancelled")) continue;
    (byPhone[phone] = byPhone[phone] || { emails: [], seen: false });
    for (const e of emailsOf(w)) if (!byPhone[phone].emails.includes(e)) byPhone[phone].emails.push(e);
    if (w.seen) byPhone[phone].seen = true;
  }
  return byPhone;
}

// `inst`: מייל לתאריך מ-`admin:inst`. `seen`: מייל לתאריך מ-`admin:seen`.
export function instValue(emails, inst, seenAny) {
  if (emails.some((e) => inst && inst[e])) return INST_VALUES.installed;
  if (seenAny) return INST_VALUES.browser;
  return INST_VALUES.none;
}

export function instTargets(women, today, inst, seen) {
  const cand = instCandidates(women, today);
  const out = {};
  for (const [phone, c] of Object.entries(cand)) {
    const seenAny = c.seen || c.emails.some((e) => seen && seen[e]);
    const v = instValue(c.emails, inst, seenAny);
    if (!out[phone] || RANK[v] > RANK[out[phone]]) out[phone] = v;
  }
  return out;
}

// `find(phone)` מחזיר { ok, id }. `write(id, value)` מחזיר true כשנשמר.
export async function instSync({ targets, sent, find, write, cap = 100, live = true }) {
  const phones = Object.keys(targets);
  const changed = phones.filter((p) => {
    const was = String((sent && sent[p]) || "");
    return was !== targets[p] && was !== "nf:" + targets[p];
  });
  const count = (v) => phones.filter((p) => targets[p] === v).length;
  const out = {
    targets: phones.length, changed: changed.length,
    installed: count(INST_VALUES.installed), browser: count(INST_VALUES.browser), none: count(INST_VALUES.none),
    written: 0, notFound: 0, failed: 0, left: 0, store: {}, sample: [],
  };
  if (!live) {
    out.left = changed.length;
    out.sample = changed.slice(0, 5).map((p) => ({ phone: p.slice(0, 6) + "…", value: targets[p] }));
    return out;
  }
  const todo = changed.slice(0, cap);
  out.left = changed.length - todo.length;
  for (const p of todo) {
    let f;
    try { f = await find(p); } catch (e) { f = { ok: false }; }
    if (!f || !f.ok) { out.failed++; continue; }
    if (!f.id) { out.notFound++; out.store[p] = "nf:" + targets[p]; continue; }
    let ok = false;
    try { ok = await write(f.id, targets[p]); } catch (e) { ok = false; }
    if (ok) { out.written++; out.store[p] = targets[p]; } else out.failed++;
  }
  return out;
}

// נתוני השימוש של אישה (JSON מ-`admin:usage`), האם הכניסה האחרונה הייתה מהמותקנת.
export function usageStandalone(raw) {
  try { const u = typeof raw === "string" ? JSON.parse(raw) : raw; return !!(u && Number(u.standalone) === 1); } catch (e) { return false; }
}
