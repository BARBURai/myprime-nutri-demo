// ===== השדה "סוף גישה" במניצ'ט. v9.09 =====
//
// רון, 07.12.2026: האוטומציה של מסלולי ההמשך במניצ'ט צריכה את יום הגישה האחרון של כל אישה,
// ולא ספירה מיום ההתחלה, כי הקפאות, הארכות של המשרד, חודשי חברה מביאה חברה והטבות מזיזים
// אותו. **השרת יודע את התאריך הזה, ומניצ'ט לא.** כאן הוא נכתב לשדה "סוף גישה" (תאריך).
//
// **התאריך הוא `until` של מסך הניהול**, אותו חישוב שהכרטיס מציג ושהשער נותן לאפליקציה
// כדי להחליט מתי להציג את ההצעה (`qa/admin-until-check.mjs`).
//
// **מי נכתבת:** באפליקציה החדשה, עם תאריך התחלה וטלפון, שהגישה שלה לא נגמרה לפני יותר
// מ-30 יום. קג'אבי לא, החלטת רון: "תעזוב את נשות [קג'אבי] כרגע".
//
// **רק מה שהשתנה.** `mc:endsent` (שדה = טלפון) זוכר מה נכתב, ולכן ריצה בלי שינויים אינה
// פונה למניצ'ט בכלל. **עד `cap` כתיבות בריצה**, כי מניצ'ט מגביל קריאות בשנייה (v8.00),
// והמילוי הראשון מתפזר על כמה ריצות.
//
// **תקלה אינה נשמרת**, ולכן היא מנוסה שוב בריצה הבאה. אישה שלא נמצאה במניצ'ט נשמרת עם
// סימון, כדי שלא תיבדק שוב כל שעה, ותיבדק שוב כשהתאריך שלה ישתנה.

export const MC_END_FIELD = 15235487;
export const END_SENT_KEY = "mc:endsent";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function addDays(ymd, n) {
  const d = new Date(ymd + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// מי צריכה תאריך, ומה התאריך. אישה על שתי כתובות עם אותו טלפון: התאריך המאוחר.
export function endTargets(women, today) {
  const floor = addDays(today, -30);
  const byPhone = {};
  for (const w of women || []) {
    const phone = String((w && w.phone) || "").replace(/[^\d]/g, "");
    if (!phone || !w.newApp || !w.start || !DATE_RE.test(String(w.until || ""))) continue;
    if (w.until < floor) continue;
    if (!byPhone[phone] || w.until > byPhone[phone]) byPhone[phone] = w.until;
  }
  return byPhone;
}

// `sent`: מה שכבר נכתב, טלפון לערך. ערך של אישה שלא נמצאה הוא "nf:<תאריך>".
// `find(phone)` מחזיר { ok, id } (id ריק כשלא נמצאה). `write(id, date)` מחזיר true כשנשמר.
export async function endSync({ women, today, sent, find, write, cap = 150, live = true }) {
  const targets = endTargets(women, today);
  const phones = Object.keys(targets);
  const changed = phones.filter((p) => {
    const was = String((sent && sent[p]) || "");
    return was !== targets[p] && was !== "nf:" + targets[p];
  });
  const out = { targets: phones.length, changed: changed.length, written: 0, notFound: 0, failed: 0, left: 0, store: {}, sample: [] };
  if (!live) {
    out.left = changed.length;
    out.sample = changed.slice(0, 5).map((p) => ({ phone: p.slice(0, 6) + "…", until: targets[p] }));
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
