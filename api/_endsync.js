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

// מסוג תאריך ושעה, 12:00 שעון ישראל, כמו תאריך ההתחלה. v9.10 (השדה הראשון, 15235487, היה
// תאריך בלבד, ורון ביקש שעה).
export const MC_END_FIELD = 15235599;

// "2027-01-11" ל-"2027-01-11T12:00:00+02:00", עם ההפרש של ישראל באותו יום (חורף +02, קיץ +03).
export function noonIL(ymd) {
  const d = new Date(ymd + "T12:00:00Z");
  const tz = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Jerusalem", timeZoneName: "shortOffset" })
    .formatToParts(d).find((x) => x.type === "timeZoneName").value;
  const m = /GMT([+-])(\d+)/.exec(tz);
  const h = m ? m[2].padStart(2, "0") : "02";
  return `${ymd}T12:00:00${m ? m[1] : "+"}${h}:00`;
}
export const END_SENT_KEY = "mc:endsent";
// התגית במניצ'ט שמסמנת אישה באפליקציה החדשה. v9.13
export const APP_TAG = "אפליקציה תזונה";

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
export async function endSync({ women, today, sent, find, write, tagApp, cap = 150, live = true }) {
  const targets = endTargets(women, today);
  const phones = Object.keys(targets);
  const changed = phones.filter((p) => {
    const was = String((sent && sent[p]) || "");
    return was !== targets[p] && was !== "nf:" + targets[p];
  });
  // הסדר, רון: קודם מי שעוד בפנים, מהקרובה לסיום, ואחריהן מי שכבר סיימה, מהאחרונה.
  changed.sort((a, b) => {
    const A = targets[a], B = targets[b], fa = A >= today, fb = B >= today;
    if (fa !== fb) return fa ? -1 : 1;
    return fa ? (A < B ? -1 : A > B ? 1 : 0) : (A > B ? -1 : A < B ? 1 : 0);
  });
  const out = { targets: phones.length, changed: changed.length, written: 0, notFound: 0, failed: 0, tagged: 0, tagFailed: 0, left: 0, store: {}, sample: [] };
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
    try { ok = await write(f.id, noonIL(targets[p])); } catch (e) { ok = false; }
    if (ok) { out.written++; out.store[p] = targets[p]; } else out.failed++;
    // v9.13: כל מי שנכתבת היא מהאפליקציה החדשה, ואוטומציית ההודעה של שבוע אחרון בוחרת נוסח
    // לפי התגית APP_TAG. חסרה לה: מוסיפים. תקלה כאן אינה נוגעת בתאריך שנכתב.
    if (ok && tagApp && f.tags && !f.tags.includes(APP_TAG)) {
      let t = false;
      try { t = await tagApp(f.id); } catch (e) { t = false; }
      if (t) out.tagged++; else out.tagFailed++;
    }
  }
  return out;
}

// ===== התראה ביום החול האחרון של הגישה. v9.11 =====
//
// רון, 07.12.2026, אישר את הנוסח: "עשית דרך מדהימה 💜" / "ההטבה למסיימות התוכנית מחכה לך
// באפליקציה". השרת צריך לדעת לכל אישה את יום הגישה האחרון שלה, וזה אותו `until` שנכתב
// למניצ'ט. **הריצה השעתית של `?endsync` כותבת אותו גם ל-`push:contend`** (מייל לתאריך),
// ו-`api/notify.js?kind=cont` קורא משם.
//
// **מי נכנסת לרשימה:** אותן נשים של `endTargets`, ובנוסף רק מי שהשער נותן לה את מסלולי
// ההמשך: לא ביטלה, לא חסומה, לא בהקפאה, לא קונת Glow לבדו, ובלי מנוי או חבילה פתוחים.
// והגישה שלה עוד לא נגמרה.
export const CONT_END_KEY = "push:contend";

export function contPushTargets(women, today) {
  const out = {};
  for (const w of women || []) {
    const email = String((w && w.email) || "").trim().toLowerCase();
    if (!email || !w.newApp || !w.start || !DATE_RE.test(String(w.until || ""))) continue;
    if (w.until < today) continue;
    const st = w.state || {};
    if (w.cancelled || st.reason === "cancelled" || w.blocked || w.frozen) continue;
    if (st.product === "glow" || st.subOn) continue;
    out[email] = w.until;
  }
  return out;
}

// היום שבו ההתראה יוצאת: יום הגישה האחרון, ואם הוא שבת או חג, היום הקודם שאינו כזה.
// `isQuiet(ymd)` מגיע מ-`api/_hebcal.js`.
export function contPushDay(until, isQuiet) {
  let d = until;
  for (let i = 0; i < 7; i++) {
    if (!isQuiet(d)) return d;
    d = addDays(d, -1);
  }
  return d;
}
