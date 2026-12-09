// ===== מנוי חודשי מדף התשלום. v8.10 =====
//
// **הרקע:** `pay.myprime.co.il/monthly-smart1` גובה 49 ₪ לחודש בהוראת קבע בקארדקום,
// ממסיימות סמארט או 360. **החלוקה, החלטת רון:** דף התשלום אחראי על הכסף בלבד, והאפליקציה
// ומסך הניהול מנהלים את המנויה: גישה, תגית במניצ'ט, ביטול ותצוגה למשרד.
//
// **ההחלטות של רון, 12 באוקטובר 2026:**
// 1. מי שאינה קיימת אצלנו **אינה נוצרת.** החיוב נרשם ורון מקבל מייל
// 2. המייל לא נמצא והטלפון כן: **מאריכים לפי הטלפון**, ורון מקבל מייל שהמיילים שונים
// 3. **המנוי גובר על ביטול ועל הקפאה.** מי שמשלמת נכנסת
// 4. מנויה מקבלת צילום ארוחות ותזכורות ערב גם אחרי יום 70
// 5. **30 צילומים בחודש**, ומתחילים מחדש בכל חיוב
// 6. קורס Glow שניתן במתנה או בהטבת סולו **אינו** ממשיך בזמן המנוי
//
// **המפתח:** admin:subs, שדה = המייל שבתוקף, ערך = JSON של הרשומה למטה. **נפרד מהגיליון
// ומהשורות שמגיעות ממניצ'ט**, ולכן שום ייבוא ושום טריגר אינם יכולים לדרוס אותו.
//
// קובץ שמתחיל בקו תחתון אינו נספר כפונקציה בוורסל. ראה v5.21.

export const SUB_HASH = "admin:subs";
export const SUB_TAG_ID = 98746811;
export const SUB_TAG_NAME = "מנוי חודשי - פעיל";
export const SUB_PHOTO_LIMIT = 30;
// ===== תגיות במניצ'ט, v8.96. החלטת רון, 03.12.2026 =====
// **הוספת תגית המסלול נעשית בדף התשלום בלבד**, שם היא מפעילה את אישור הקנייה. אצלנו רק
// מורידים אותה, ביום שהגישה נגמרת. תגית לכל מסלול: 98746811 חודשי, 103599614 חצי שנה.
export const SUB_TAG_HALF_ID = 103599614;
export const SUB_PLAN_TAG_IDS = [SUB_TAG_ID, SUB_TAG_HALF_ID];
// **בכל ביטול, ובכל חיוב שנכשל, מכל מקום שהגיע**, נכתב קודם השדה עם התאריך שהגישה פתוחה
// עד אליו, ואז התגית מוסרת ומתווספת מחדש, כדי שהאוטומציה במניצ'ט תירה גם בפעם השנייה.
export const SUB_CANCEL_TAG = "מנוי חודשי - בוטל";
export const SUB_DECLINE_TAG = "מנוי חודשי - חיוב נכשל";
export const SUB_UNTIL_FIELD = "מנוי - גישה עד";
// v9.17, רון: "מנוי - חיוב הבא" נכתב בדף התשלום רק בקנייה הראשונה ומתיישן. מעכשיו השרת
// כותב אותו בכל חיוב חודשי ומרוקן אותו בביטול ובחיוב שנכשל, כי אז אין חיוב הבא.
// ו"מנוי - גישה עד" מקבל את הסוף החדש בחבילה שנייה (v9.14). ריקון הוא `null`: נבדק ב-08.12
// על איש הקשר של רון, ומחרוזת ריקה נדחית ב-"Invalid field value".
export const SUB_NEXT_FIELD_ID = 15223636;
export const SUB_UNTIL_FIELD_ID = 15223524;
// כמה מזהי חיוב נשמרים כדי לזהות חיוב שהגיע פעמיים. חמש שנים של חיובים חודשיים.
const ROWS_KEEP = 60;
const HIST_KEEP = 24;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const PAY_RECURRING_PROD = "https://pay.myprime.co.il/api/recurring";
export const PAY_RECURRING_DEV = "https://myprime-pay-git-dev-barburais-projects.vercel.app/api/recurring";
// הדב של האפליקציה מדבר עם הדב של דף התשלום, והייצור עם הייצור. בלי משתנה סביבה נוסף.
export function payRecurringUrl(env) {
  if (env.PAY_RECURRING_URL) return env.PAY_RECURRING_URL;
  return env.VERCEL_ENV === "production" ? PAY_RECURRING_PROD : PAY_RECURRING_DEV;
}

const low = (s) => String(s || "").trim().toLowerCase();
// 2026-12-31 → 31.12.2026, כמו בכל מסך אצלנו. זה מה שנכתב לשדה במניצ'ט.
export const ilDate = (d) => DATE_RE.test(String(d || "")) ? String(d).split("-").reverse().join(".") : "";

// ===== שני מסלולי ההמשך. v8.88 =====
//
// רון, 02.12.2026: מנוי חודשי ב-69 ₪, מתחדש עד שמבטלים, או **"חבילת חצי שנה"** ב-299 ₪,
// תשלום אחד (אפשר בתשלומים) ובלי חידוש. דף התשלום שולח את שניהם לאותה כתובת, ומבדיל
// בשדה `product`: "half-299" לחבילה, וכל השאר חודשי. **רשומה ישנה בלי `plan` היא חודשית**,
// כי עד כאן היה רק המנוי של 49.
export const PLAN_LABEL = { monthly: "מנוי חודשי", half: "חבילת חצי שנה" };
export function planOf(product) {
  return /half/i.test(String(product || "")) ? "half" : "monthly";
}
export function recPlan(rec) {
  return rec && rec.plan === "half" ? "half" : "monthly";
}
export const planLabel = (plan) => PLAN_LABEL[plan === "half" ? "half" : "monthly"];

// הטלפון בגיליון ובמניצ'ט הוא 9725XXXXXXXX, ודף התשלום שולח 05XXXXXXXX.
export function normPhone(p) {
  let d = String(p || "").replace(/[^\d]/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.startsWith("0")) d = "972" + d.slice(1);
  return d;
}

export function parseRec(raw) {
  if (!raw) return null;
  try { const r = JSON.parse(raw); return r && typeof r === "object" ? r : null; } catch (e) { return null; }
}

// **האם המנוי פותח לה את האפליקציה היום.** `paidUntil` כולל את 15 ימי החסד, ואחרי ביטול
// מקוצר ליום החיוב הבא (`clampCancelled`). והיום
// האחרון עצמו בכלל.
export function subOpen(rec, today) {
  return !!(rec && DATE_RE.test(String(rec.paidUntil || "")) && String(today) <= rec.paidUntil);
}

// ===== סוף הגישה אחרי ביטול. v8.98, החלטת רון =====
//
// `paidUntil` שדף התשלום שולח כולל את 15 ימי החסד, והם נועדו **רק** לחיוב שנכשל. **מי
// שביטלה פתוחה עד יום החיוב הבא**, כלומר חודש קלנדרי מהחיוב האחרון, בלי ימי חסד. 31 בינואר
// עובר לסוף פברואר. וכשיום החיוב הבא כבר עבר (ביטלה אחרי חיוב שנכשל), היא פתוחה עד היום.
// **לעולם אינו מאריך**, ותאריך שכבר נגמר נשאר. חבילת חצי שנה אינה מתבטלת ולכן אינה כאן.
export function addMonthIso(d) {
  const [y, m, dd] = String(d).split("-").map(Number);
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(dd, last))).toISOString().slice(0, 10);
}
// ===== המנוי מתחיל בסוף התוכנית. v9.21, החלטת רון =====
//
// מי שקונה מנוי או חבילה לפני שהגישה לתוכנית נגמרה לא מפסידה את הימים שנשארו לה. **הימים
// נספרים פעם אחת, ביום הקנייה הראשונה** (סוף הגישה פחות יום הקנייה, עד 120), נשמרים ב-`shift`,
// ומתווספים לכל תאריך שמגיע מבחוץ: החיוב, הביטול בקארדקום, והתשובה של דף התשלום אחרי ביטול.
// **יום החיוב האמיתי (`nextCharge`) לא זז**, רק סוף הגישה. רשומה בלי `shift` מתנהגת כמו קודם.
export const SHIFT_MAX = 120;
export function addDaysIso(d, n) {
  if (!DATE_RE.test(String(d || "")) || !n) return d;
  const t = new Date(String(d) + "T00:00:00Z");
  t.setUTCDate(t.getUTCDate() + Number(n));
  return t.toISOString().slice(0, 10);
}
export function shiftDays(accessEnd, chargedAt) {
  if (!DATE_RE.test(String(accessEnd || "")) || !DATE_RE.test(String(chargedAt || ""))) return 0;
  const n = Math.round((Date.parse(accessEnd + "T00:00:00Z") - Date.parse(chargedAt + "T00:00:00Z")) / 86400000);
  return n > 0 ? Math.min(n, SHIFT_MAX) : 0;
}
export const recShift = (rec) => Math.max(0, Math.min(SHIFT_MAX, parseInt(rec && rec.shift, 10) || 0));
export const shifted = (d, rec) => addDaysIso(d, recShift(rec));

export function clampCancelled(rec, today) {
  if (!rec || !rec.cancelledAt || recPlan(rec) === "half") return;
  if (!DATE_RE.test(String(rec.lastCharge || "")) || !DATE_RE.test(String(rec.paidUntil || ""))) return;
  let end = shifted(addMonthIso(rec.lastCharge), rec);
  if (today && end < today && rec.paidUntil >= today) end = today;
  if (end < rec.paidUntil) { rec.graceUntil = rec.paidUntil; rec.paidUntil = end; }
}

// מה מוצג לפקידה. **"בוטל" רק כל עוד הגישה עדיין רצה**, ומשם זה "הסתיים", כמו בנוסח של רון.
export function subStatus(rec, today) {
  if (!rec || !rec.paidUntil) return "";
  if (!subOpen(rec, today)) return "ended";
  return rec.cancelledAt ? "cancelled" : "active";
}

// המונה של הצילומים בחודש הנוכחי. **מתחיל מחדש בכל חיוב**, כי המפתח נושא את תאריך החיוב.
// v9.08: **בחבילת חצי שנה יש חיוב אחד**, ולכן המפתח נושא גם את מספר החודש מאז התשלום, וכל
// חודש קלנדרי מתחיל מחדש. בלי זה המפתח לא השתנה שישה חודשים, והיא קיבלה 30 צילומים בערך
// כל חודשיים, כשפג תוקף המונה. במנוי החודשי המפתח לא השתנה.
export function halfMonthIndex(lastCharge, today) {
  if (!DATE_RE.test(String(lastCharge || "")) || !DATE_RE.test(String(today || ""))) return 0;
  let n = 0, d = lastCharge;
  for (let i = 0; i < 24; i++) { d = addMonthIso(d); if (d <= today) n++; else break; }
  return n;
}
export function subPhotoKey(email, rec, today) {
  const base = `ai:subphotos:${low(email)}:${(rec && rec.lastCharge) || "none"}`;
  if (recPlan(rec) !== "half") return base;
  const n = halfMonthIndex(rec && rec.lastCharge, today);
  return n ? base + ":m" + n : base;
}

// v9.08: **כתיבה אחרי המתנה לשירות חיצוני קוראת את הרשומה מחדש**, ומחילה את השינוי על מה
// שבמסד עכשיו. בלי זה, חיוב שהגיע בזמן שחיכינו לדף התשלום או למניצ'ט נדרס בעותק הישן, ודף
// התשלום כבר קיבל עליו 200 ולא ינסה שוב. **תקלה בקריאה חוזרת לעותק שבידינו**, כמו קודם.
// `apply` מחזיר false כשאין מה לכתוב.
async function writeFresh(deps, em, stale, apply) {
  let fresh = null;
  try { fresh = parseRec(await deps.cmd(["HGET", SUB_HASH, em])); } catch (e) { fresh = null; }
  const rec = fresh || stale;
  if (apply(rec) === false) return rec;
  await deps.cmd(["HSET", SUB_HASH, em, JSON.stringify(rec)]);
  return rec;
}

export function secretOk(req, env) {
  const want = String(env.APP_SUB_KEY || "");
  const got = String((req.headers && req.headers["x-sub-key"]) || "");
  if (!want || got.length !== want.length) return false;
  let d = 0;
  for (let i = 0; i < want.length; i++) d |= want.charCodeAt(i) ^ got.charCodeAt(i);
  return d === 0;
}

// הגוף שדף התשלום שולח. **כל שדה חובה נבדק כאן**, ומה שחסר מחזיר 400, כלומר דף התשלום
// אינו מנסה שוב עם אותו גוף פגום לנצח.
export function parseCharge(body) {
  let b = body;
  if (typeof b === "string") { try { b = JSON.parse(b); } catch (e) { b = null; } }
  if (!b || typeof b !== "object") return { error: "bad_body" };
  if (b.event !== "charge") return { error: "bad_event" };
  const email = low(b.email);
  const paidUntil = String(b.paidUntil || "").trim();
  const chargedAt = String(b.chargedAt || "").trim();
  const rowId = String(b.rowId || "").trim().slice(0, 80);
  if (!EMAIL_RE.test(email)) return { error: "bad_email" };
  if (!DATE_RE.test(paidUntil)) return { error: "bad_paid_until" };
  if (!DATE_RE.test(chargedAt)) return { error: "bad_charged_at" };
  if (!rowId) return { error: "no_row_id" };
  return {
    c: {
      email, paidUntil, chargedAt, rowId,
      phone: normPhone(b.phone),
      first: String(b.firstName || "").trim().slice(0, 60),
      last: String(b.lastName || "").trim().slice(0, 60),
      product: String(b.product || "").slice(0, 60),
      amount: Number(b.amount) || 0,
      paymentNum: parseInt(b.paymentNum, 10) || 0,
      recurringId: String(b.recurringId == null ? "" : b.recurringId).slice(0, 40),
    },
  };
}

// **החיוב עצמו, בלי רשת.** אותו `rowId` משפיע פעם אחת בלבד, וסוף הגישה הוא הגדול מבין מה
// שכבר יש לבין `paidUntil`. **לא מוסיפים חודש בעצמנו**, דף התשלום כבר חישב.
export function applyCharge(prev, c, nowIso, accessEnd) {
  const rec = prev ? { ...prev } : {};
  // v9.21: קנייה שמתחילה מנוי חדש (אין רשומה, או שהקודם כבר נגמר) סופרת מחדש כמה ימים נשארו לה
  // בתוכנית. חיוב שמגיע כשהמנוי פתוח ממשיך עם הימים שכבר נספרו.
  const fresh = !prev || !DATE_RE.test(String(prev.paidUntil || "")) || prev.paidUntil < c.chargedAt;
  let newShift = 0;
  if (fresh) {
    newShift = shiftDays(accessEnd, c.chargedAt);
    if (newShift) rec.shift = newShift; else delete rec.shift;
  }
  const rows = Array.isArray(rec.rows) ? rec.rows.slice() : [];
  if (rows.includes(c.rowId)) return { rec: prev, dup: true };
  rows.unshift(c.rowId);
  rec.rows = rows.slice(0, ROWS_KEEP);
  const plan = planOf(c.product);
  // v9.14, החלטת רון: חבילת חצי שנה שנקנתה לפני שהקודמת נגמרה מתחילה מסוף הקודמת, ולא
  // מיום הקנייה. דף התשלום שולח יום קנייה ועוד שישה חודשים ואינו יודע על החבילה הקיימת,
  // ובלי זה הימים שנשארו לה הלכו לאיבוד. רק חבילה על חבילה, ורק כשהקודמת עוד פתוחה.
  let incoming = shifted(c.paidUntil, rec);
  if (plan === "half" && recPlan(rec) === "half" && DATE_RE.test(String(rec.paidUntil || "")) && rec.paidUntil >= c.chargedAt) {
    let d = rec.paidUntil;
    for (let i = 0; i < 6; i++) d = addMonthIso(d);
    if (d > incoming) incoming = d;
  }
  rec.paidUntil = (rec.paidUntil && rec.paidUntil > incoming) ? rec.paidUntil : incoming;
  // **המסלול הוא של החיוב האחרון בזמן.** מי שעברה מחודשי לחבילה, או להפך, מוצגת לפי מה
  // ששילמה לאחרונה. חיוב ישן שמגיע באיחור אינו מחליף את המסלול.
  if (!rec.lastCharge || c.chargedAt >= rec.lastCharge) rec.plan = plan;
  rec.lastCharge = (rec.lastCharge && rec.lastCharge > c.chargedAt) ? rec.lastCharge : c.chargedAt;
  if (!rec.firstCharge || c.chargedAt < rec.firstCharge) rec.firstCharge = c.chargedAt;
  rec.count = (Number(rec.count) || 0) + 1;
  rec.payEmail = c.email;
  if (c.phone) rec.phone = c.phone;
  if (c.recurringId) rec.recurringId = c.recurringId;
  if (c.product) rec.product = c.product;
  const hist = Array.isArray(rec.hist) ? rec.hist.slice() : [];
  hist.unshift({ at: c.chargedAt, until: incoming, amount: c.amount, n: c.paymentNum, row: c.rowId, plan });
  rec.hist = hist.slice(0, HIST_KEEP);
  // חיוב שמגיע אחרי שהמנוי הסתיים פותח אותו מחדש, ואז התגית צריכה לחזור.
  if (rec.endedAt && rec.paidUntil >= c.chargedAt) delete rec.endedAt;
  // וחיוב שמגיע אחרי ביטול הוא הרשמה מחדש, כי הוראה שבוטלה אינה גובה יותר.
  // v9.04: גם באותו יום, כשהחיוב בא מהוראת קבע אחרת מזו שבוטלה. רון ביטל וחידש באותו יום,
  // והתאריך לבדו (בלי שעה) השאיר את המנוי "בוטל" בזמן שהוראה חדשה גובה.
  const prevRec = prev && prev.recurringId ? String(prev.recurringId) : "";
  // והחיוב הראשון של מנוי חדש מגיע בלי recurringId (דף התשלום פותח את ההוראה אחריו), עם
  // rowId שמתחיל ב-"first-". חיוב ראשון אחרי ביטול הוא תמיד מנוי חדש.
  const newOrder = /^first-/.test(c.rowId) || !!(c.recurringId && prevRec && c.recurringId !== prevRec);
  if (rec.cancelledAt && (c.chargedAt > rec.cancelledAt || (c.chargedAt === rec.cancelledAt && newOrder))) { delete rec.cancelledAt; delete rec.cancelledBy; delete rec.cancelTagged; delete rec.graceUntil; }
  // וחיוב שעבר אחרי חיוב שנכשל: הכרטיס עבר, ואין יותר מה להציג.
  if (rec.declinedAt && c.chargedAt >= rec.declinedAt) { delete rec.declinedAt; delete rec.declinedStatus; delete rec.declineTold; }
  rec.at = nowIso;
  return { rec, dup: false, newShift };
}

// **מי היא אצלנו.** `list` הוא [{ email, phone }] של כל מי שרשומה, מהשרת או מהגיליון ומההוספה
// הידנית. `emailOld` הוא { ישן: חדש } של כתובות שהמשרד החליף, כדי שהרשומה תשב תחת הכתובת
// שהיא באמת נכנסת איתה.
export function resolveWoman({ email, phone, list, emailOld }) {
  const inForce = (em) => low((emailOld && emailOld[low(em)]) || em);
  const paid = low(email);
  if (emailOld && emailOld[paid]) return { email: inForce(paid), how: "email" };
  if ((list || []).some((w) => low(w.email) === paid)) return { email: paid, how: "email" };
  const p = normPhone(phone);
  if (p) {
    const hits = [...new Set((list || []).filter((w) => w.email && normPhone(w.phone) === p).map((w) => inForce(w.email)))];
    if (hits.length === 1) return { email: hits[0], how: "phone" };
    if (hits.length > 1) return { email: paid, how: "none", ambiguous: hits };
  }
  return { email: paid, how: "none" };
}

const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]));

// ===== החיוב, מדף התשלום =====
//
// deps:
//   cmd(arr)                 פקודה אחת ל-Redis, מחזירה את התוצאה או זורקת
//   loadList()               [{ email, phone }], או זורקת כשאין ממה לקרוא
//   tag(phone, on)           "ok" | "not_found" | "failed" | "off"
//   mail(subject, html)      מייל לרון. לעולם אינו מכשיל את החיוב
//   log(email, entry)        שורה ביומן השינויים של הכרטיס
//   reactivate(phone, plan)  v9.05, חידוש אחרי ביטול: "ok" | "not_found" | "failed" | "off"
//   bump()                   מסכים פתוחים מתעדכנים
//
// **200 רק אחרי שהשינוי נשמר.** כל תשובה אחרת אומרת לדף התשלום לנסות שוב בסבב הבא.
export async function handleCharge(body, deps, nowIso) {
  const p = parseCharge(body);
  if (p.error) return { status: 400, json: { ok: false, error: p.error } };
  const c = p.c;
  let emailOld = {};
  let list;
  try {
    list = await deps.loadList();
    emailOld = (deps.loadEmailOld ? await deps.loadEmailOld() : {}) || {};
  } catch (e) { return { status: 503, json: { ok: false, error: "list_failed" } }; }
  const who = resolveWoman({ email: c.email, phone: c.phone, list, emailOld });
  // הרשומה יושבת תחת הכתובת שבתוקף. **ומי שלא נמצאה נרשמת תחת הכתובת ששילמה בה**, כך
  // שאם המשרד יוסיף אותה אחר כך באותה כתובת, המנוי כבר שם.
  let prev = null;
  try { prev = parseRec(await deps.cmd(["HGET", SUB_HASH, who.email])); }
  catch (e) { return { status: 503, json: { ok: false, error: "store_failed" } }; }
  // v9.21: סוף הגישה לתוכנית, כדי שהמנוי יתחיל ממנו. תקלה: בלי הזזה, כמו קודם.
  let accessEnd = "";
  const freshBuy = !prev || !DATE_RE.test(String(prev.paidUntil || "")) || prev.paidUntil < c.chargedAt;
  if (freshBuy && deps.accessEnd && who.how !== "none") { try { accessEnd = String((await deps.accessEnd(who.email, c.phone)) || "").slice(0, 10); } catch (e) { accessEnd = ""; } }
  const { rec, dup, newShift } = applyCharge(prev, c, nowIso, accessEnd);
  if (dup) return { status: 200, json: { ok: true, dup: true, email: who.email, paidUntil: prev.paidUntil } };
  rec.matched = who.how;
  // **את התגית מוסיף דף התשלום, v8.96.** כאן רק מסמנים שהיא קיימת, כדי שהסריקה תוריד אותה
  // ביום שהגישה נגמרת. v9.08: באותה כתיבה, ולא בכתיבה שנייה אחרי הפניות למניצ'ט, שהייתה
  // עלולה לדרוס ביטול שהגיע בינתיים.
  if (who.how !== "none" && !rec.tagged) rec.tagged = true;
  try { await deps.cmd(["HSET", SUB_HASH, who.email, JSON.stringify(rec)]); }
  catch (e) { return { status: 503, json: { ok: false, error: "store_failed" } }; }

  // **מכאן הכל הוא תוספת, ושום דבר כבר אינו משנה את התשובה לדף התשלום.**
  const notes = [];
  if (who.how !== "none") {
    // v8.99: גם מתי החיוב הבא, לשורה ביומן. בחבילה אין חיוב הבא.
    const next = recPlan(rec) === "half" ? "" : (DATE_RE.test(String(rec.lastCharge || "")) ? addMonthIso(rec.lastCharge) : "");
    try { await deps.log(who.email, { field: "sub", to: rec.paidUntil, n: rec.count, plan: recPlan(rec), next }); } catch (e) {}
    if (newShift) { try { await deps.log(who.email, { field: "sub_shift", days: newShift, by: "מערכת" }); } catch (e) {} }
    // v9.05: חידוש אחרי ביטול, לפני שהגישה נגמרה. תגית המסלול עדיין עליה, ולכן ההוספה בדף
    // התשלום לא מפעילה את הודעת ההפעלה. כאן מסירים את "בוטל", ומסירים ומוסיפים את תגית המסלול.
    if (prev && prev.cancelledAt && !rec.cancelledAt && deps.reactivate) {
      let t = "failed";
      try { t = await deps.reactivate(rec.phone, recPlan(rec)); } catch (e) {}
      if (t !== "off") { try { await deps.log(who.email, { field: "sub_renew", res: t, by: "מערכת" }); } catch (e) {} }
      if (t === "failed" || t === "not_found") notes.push("חידוש אחרי ביטול: תגיות המנוי במניצ'ט לא עודכנו (" + (t === "not_found" ? "לא נמצאה לפי הטלפון" : "מניצ'ט לא ענה") + "), ולכן לא יצאה הודעת ההפעלה.");
    }
    // v9.17: החיוב הבא, רק כשזה החיוב האחרון בזמן. "מנוי - גישה עד" בקנייה נכתב בדף התשלום
    // בלבד, גם בחבילה שנייה (הוא מחשב בעצמו את ההארכה מסוף הקודמת). החלטת רון: מקור אחד.
    // v9.21, החלטת רון: "מנוי - גישה עד" בקנייה נכתב שוב כאן ולא בדף התשלום, כי רק אנחנו יודעים
    // כמה ימים נשארו לה בתוכנית. בחבילה בכל קנייה, ובמנוי חודשי בקנייה הראשונה בלבד.
    const f = {};
    if (recPlan(rec) === "monthly" && next && c.chargedAt === rec.lastCharge) f.next = ilDate(next);
    if (c.chargedAt === rec.lastCharge && (recPlan(rec) === "half" || freshBuy)) f.until = ilDate(rec.paidUntil);
    if (Object.keys(f).length) await syncFields(who.email, rec, f, deps);
    try { await deps.bump(); } catch (e) {}
  }
  const name = [c.first, c.last].filter(Boolean).join(" ") || "(בלי שם)";
  const line = `${esc(name)} · ${esc(c.email)} · ${esc(c.phone || "בלי טלפון")} · חיוב ${esc(c.chargedAt)} · גישה עד ${esc(c.paidUntil)}`;
  let subject = "";
  let body2 = "";
  const lbl = planLabel(recPlan(rec));
  if (who.how === "none") {
    subject = lbl + ": חיוב של מי שאינה רשומה אצלנו";
    body2 = `<p>${line}</p><p><b>היא לא נמצאה אצלנו, לא לפי המייל ולא לפי הטלפון${who.ambiguous ? ` (הטלפון רשום אצל כמה כתובות: ${esc(who.ambiguous.join(", "))})` : ""}, ולכן לא נוצרה.</b> החיוב נרשם. אם מוסיפים אותה במסך הניהול בכתובת הזאת, המנוי כבר יחול עליה.</p>`;
  } else if (who.how === "phone") {
    subject = lbl + ": המייל בדף התשלום שונה מהרשום אצלנו";
    body2 = `<p>${line}</p><p>היא נמצאה לפי הטלפון, והגישה הוארכה לכתובת הרשומה אצלנו: <b>${esc(who.email)}</b>. היא צריכה להיכנס לאפליקציה עם הכתובת הזאת ולא עם זו ששילמה בה.</p>`;
  }
  if (notes.length) {
    if (!subject) subject = lbl + ": מניצ'ט";
    body2 += (body2 ? "" : `<p>${line}</p>`) + notes.map((n) => `<p>${esc(n)}</p>`).join("");
  }
  if (subject) { try { await deps.mail(subject, body2); } catch (e) {} }
  return { status: 200, json: { ok: true, email: who.email, matched: who.how, paidUntil: rec.paidUntil, count: rec.count, plan: recPlan(rec) } };
}

// ===== הסריקה היומית =====
//
// **התגית יורדת כש-`paidUntil` עבר ולא הגיע חיוב חדש**, וזה כולל ביטול מהמסך, ביטול ישירות
// בקארדקום, וכרטיס שנדחה. **לא ברגע הביטול.** ומי שהתגית שלה לא ירדה נשארת מסומנת, ומנסים
// שוב מחר.
export async function sweep(deps, today, nowIso) {
  const raw = await deps.cmd(["HGETALL", SUB_HASH]);
  const flat = {};
  if (Array.isArray(raw)) { for (let i = 0; i < raw.length; i += 2) flat[raw[i]] = raw[i + 1]; }
  else if (raw && typeof raw === "object") Object.assign(flat, raw);
  const out = { checked: 0, ended: [], untagged: [], failed: [] };
  for (const em of Object.keys(flat)) {
    const rec = parseRec(flat[em]);
    if (!rec || !rec.paidUntil) continue;
    out.checked++;
    if (subOpen(rec, today)) continue;
    let changed = false;
    if (!rec.endedAt) { rec.endedAt = today; changed = true; out.ended.push(em); }
    // v8.96, החלטת רון: על חיוב שנכשל היא מקבלת הודעה רק ביום שהגישה נסגרת, כלומר אחרי
    // 15 ימי החסד ובלי שהחיוב הצליח בינתיים. לא למי שביטלה, ופעם אחת בלבד. תקלה: ננסה מחר.
    if (rec.declinedAt && !rec.cancelledAt && !rec.declineTold && recPlan(rec) !== "half" && rec.matched !== "none") {
      const t = await tellCancel(em, rec, "decline", deps, nowIso);
      if (t === "ok" || t === "not_found") { rec.declineTold = true; changed = true; }
    }
    if (rec.tagged) {
      let t = "failed";
      try { t = await deps.tag(rec.phone, false); } catch (e) {}
      if (t === "ok" || t === "not_found") { rec.tagged = false; changed = true; out.untagged.push(em); }
      else if (t !== "off") out.failed.push(em);
    }
    if (changed) {
      rec.at = nowIso;
      // v9.08: חיוב שהגיע בזמן שחיכינו למניצ'ט פתח אותה מחדש. אז כותבים רק את מה שנגע בתגית
      // ובהודעה, ולא את "הסתיים".
      const mine = rec;
      try {
        await writeFresh(deps, em, rec, (r) => {
          if (r === mine) return true;
          if (subOpen(r, today)) { r.tagged = mine.tagged === false ? false : r.tagged; if (mine.declineTold) r.declineTold = true; r.at = nowIso; return true; }
          Object.assign(r, { endedAt: mine.endedAt, tagged: mine.tagged, at: nowIso });
          if (mine.declineTold) r.declineTold = true;
          return true;
        });
      } catch (e) { out.failed.push(em); }
      if (out.ended.includes(em) && rec.matched !== "none") { try { await deps.log(em, { field: "sub_end", to: rec.paidUntil, plan: recPlan(rec), by: "מערכת", untagged: out.untagged.includes(em) }); } catch (e) {} }
    }
  }
  if (out.failed.length) {
    try { await deps.mail("מנוי: התגית לא ירדה במניצ'ט", `<p>המנוי הסתיים ותגית המנוי לא ירדה אצל: ${esc(out.failed.join(", "))}. ננסה שוב מחר.</p>`); } catch (e) {}
  }
  return out;
}

// ===== ביטול מהמסך, אל דף התשלום =====
//
// deps.pay(body) מחזיר { status, json }. **רק 200 משנה משהו אצלנו.** 502 אומר שקארדקום לא
// ענתה ושום דבר לא בוטל, ולכן המסך חייב לומר שהביטול נכשל.
export async function cancelSub({ email, by, src }, deps, nowIso, today) {
  const em = low(email);
  let rec;
  try { rec = parseRec(await deps.cmd(["HGET", SUB_HASH, em])); }
  catch (e) { return { status: 500, json: { ok: false, error: "store_failed" } }; }
  if (!rec) return { status: 404, json: { ok: false, error: "no_sub" } };
  // **חבילת חצי שנה אינה מתחדשת, ולכן אין מה לבטל.** v9.08: **אלא אם נשארה לה הוראת קבע
  // חודשית פתוחה**, כלומר קנתה את החבילה בזמן שהמנוי החודשי רץ. אז אפשר לעצור את ההוראה,
  // והחבילה עצמה אינה נוגעת: בלי קיצור, בלי הודעה בוואטסאפ, והסטטוס נשאר "פעילה". מהמסך
  // בלבד: באפליקציה אין לחבילה כפתור הפסקה.
  const day = today || String(nowIso).slice(0, 10);
  const half = recPlan(rec) === "half";
  if (half && (src === "app" || !rec.recurringId || rec.orderStoppedAt)) return { status: 409, json: { ok: false, error: "half_no_cancel" } };
  let r;
  try { r = await deps.pay({ action: "cancel", email: rec.payEmail || em, by }); }
  catch (e) { return { status: 502, json: { ok: false, error: "pay_failed" } }; }
  if (r.status === 404) return { status: 404, json: { ok: false, error: "no_sub_at_pay" } };
  if (r.status !== 200 || !r.json || r.json.ok !== true) return { status: 502, json: { ok: false, error: "pay_failed" } };
  const j = r.json;
  const srcK = src === "app" ? "app" : "admin";
  if (half) {
    try {
      rec = await writeFresh(deps, em, rec, (x) => { x.orderStoppedAt = day; x.orderStoppedBy = String(by || "").slice(0, 40); x.at = nowIso; });
    } catch (e) { return { status: 200, json: { ok: true, already: !!j.already, paidUntil: rec.paidUntil, saved: false } }; }
    try { await deps.log(em, { field: "sub_cancel", to: rec.paidUntil, src: srcK, order: true }); } catch (e) {}
    try { await deps.bump(); } catch (e) {}
    return { status: 200, json: { ok: true, already: !!j.already, paidUntil: rec.paidUntil, order: true, saved: true } };
  }
  // v9.08: הרשומה נקראת מחדש אחרי ההמתנה לדף התשלום, ראה writeFresh. ותאריך הביטול כשדף
  // התשלום לא שלח הוא היום בישראל, ולא ב-UTC, אחרת ביטול בין חצות ל-03:00 נרשם ליום הקודם.
  let tellHer = false;
  try {
    rec = await writeFresh(deps, em, rec, (x) => {
      if (!x.cancelledAt) {
        x.cancelledAt = DATE_RE.test(String(j.cancelledAt || "").slice(0, 10)) ? String(j.cancelledAt).slice(0, 10) : day;
        x.cancelledBy = String(by || "").slice(0, 40);
        // v8.99: מאיפה בוטל, לסטטוס בכרטיס. "app" מהאפליקציה, "admin" מהמסך.
        x.cancelSrc = srcK;
      }
      if (DATE_RE.test(String(j.paidUntil || "")) && shifted(j.paidUntil, x) > (x.paidUntil || "")) x.paidUntil = shifted(j.paidUntil, x);
      clampCancelled(x, day);
      x.at = nowIso;
      // התגית לוואטסאפ: פעם אחת לכל ביטול. ביטול שהגיע קודם מקארדקום כבר שלח.
      tellHer = !x.cancelTagged;
    });
  }
  catch (e) {
    // ההוראה בקארדקום כבר נעצרה. **המסך אומר את זה**, ולא מציג ביטול שנכשל.
    return { status: 200, json: { ok: true, already: !!j.already, paidUntil: rec.paidUntil, saved: false } };
  }
  try { await deps.log(em, { field: "sub_cancel", to: rec.paidUntil, src: srcK, ...(src === "app" ? { by: "היא עצמה" } : {}) }); } catch (e) {}
  if (tellHer) await tellCancel(em, rec, "cancel", deps, nowIso);
  // v9.17: אחרי ביטול אין חיוב הבא.
  await syncFields(em, rec, { next: null }, deps);
  try { await deps.bump(); } catch (e) {}
  return { status: 200, json: { ok: true, already: !!j.already, paidUntil: rec.paidUntil, cancelledAt: rec.cancelledAt, saved: true } };
}

// ===== התגית לוואטסאפ, בביטול ובחיוב שנכשל. v8.96 =====
//
// deps.notify(phone, kind, untilIl) מחזיר "ok" | "not_found" | "failed" | "off". **קודם
// השדה עם התאריך, אחר כך התגית**, כדי שההודעה במניצ'ט תקרא את התאריך הנכון. **תקלה לעולם
// אינה משנה את הביטול עצמו**: רון מקבל מייל, ואפשר לשלוח לה ביד מהכרטיס.
async function tellCancel(email, rec, kind, deps, nowIso) {
  let t = "failed";
  try { t = await deps.notify(rec.phone, kind, ilDate(rec.paidUntil)); } catch (e) {}
  // v8.99: שורה ביומן, אם ההודעה יצאה ואם לא ולמה. רון: "כל דבר שבוצע".
  if (t !== "off" && rec.matched !== "none") { try { await deps.log(email, { field: "sub_tell", kind, res: t, by: "מערכת" }); } catch (e) {} }
  if (t === "ok") {
    if (kind === "cancel") rec.cancelTagged = true;
    rec.at = nowIso;
    // v9.08: הסימון נכתב על הרשומה כפי שהיא עכשיו, ולא על העותק שלפני ההמתנה למניצ'ט.
    if (kind === "cancel") { try { await writeFresh(deps, email, rec, (x) => { if (x !== rec) { x.cancelTagged = true; x.at = nowIso; } }); } catch (e) {} }
    else { try { await deps.cmd(["HSET", SUB_HASH, email, JSON.stringify(rec)]); } catch (e) {} }
    return t;
  }
  if (t === "off") return t;
  const what = kind === "cancel" ? SUB_CANCEL_TAG : SUB_DECLINE_TAG;
  const why = t === "not_found" ? "לא נמצאה במניצ'ט לפי הטלפון " + (rec.phone || "(אין)") : "מניצ'ט לא ענה";
  try { await deps.mail(`מנוי: התגית "${what}" לא נוספה`, `<p>${esc(email)}: ${esc(why)}, ולכן היא לא קיבלה את ההודעה בוואטסאפ. אפשר לשלוח לה ביד מהכרטיס במסך הניהול.</p>`); } catch (e) {}
  return t;
}

// v9.17. deps.fields(phone, { next, until }) מחזיר "ok" | "not_found" | "failed" | "off".
// `next: null` מרוקן. **לעולם אינו משנה את התשובה**, ותקלה שולחת מייל לרון.
async function syncFields(email, rec, f, deps) {
  if (!deps.fields || rec.matched === "none") return "off";
  let t = "failed";
  try { t = await deps.fields(rec.phone, f); } catch (e) {}
  if (t === "failed" || t === "not_found") {
    const what = Object.keys(f).map((k) => k === "next" ? "מנוי - חיוב הבא" : "מנוי - גישה עד").join(" ו");
    const why = t === "not_found" ? "לא נמצאה במניצ'ט לפי הטלפון " + (rec.phone || "(אין)") : "מניצ'ט לא ענה";
    try { await deps.mail(`מנוי: השדה "${what}" לא עודכן`, `<p>${esc(email)}: ${esc(why)}. הגישה שלה לא נפגעה. אפשר לעדכן ביד במניצ'ט.</p>`); } catch (e) {}
  }
  return t;
}

// ===== ביטול בקארדקום וחיוב שנכשל, מדף התשלום. v8.96 =====
// חיוב שנכשל: נרשם בלבד. ההודעה אליה יוצאת מ-sweep, ביום שהגישה נסגרת.
//
// דף התשלום שולח לאותה כתובת של החיוב:
//   { event: "cancelled", reason: "cardcom", email, phone, recurringId, paidUntil }
//   { event: "declined", status, email, phone, recurringId, paidUntil }
// **שום דבר כאן אינו מקצר את הגישה.** היא פתוחה עד `paidUntil`, והסריקה הלילית סוגרת.
// **ביטול מהכפתור במסך הניהול כבר נרשם**, ולכן "cancelled" שמגיע אחריו אינו שולח שוב.
// חיוב שנכשל שולח הודעה אחת לכל תקופה: קארדקום יכולה לנסות שוב כמה פעמים.
export function parseEvent(body) {
  let b = body;
  if (typeof b === "string") { try { b = JSON.parse(b); } catch (e) { b = null; } }
  if (!b || typeof b !== "object") return { error: "bad_body" };
  if (b.event !== "cancelled" && b.event !== "declined") return { error: "bad_event" };
  const email = low(b.email);
  const phone = normPhone(b.phone);
  const recurringId = String(b.recurringId == null ? "" : b.recurringId).slice(0, 40);
  if (!EMAIL_RE.test(email) && !phone && !recurringId) return { error: "no_id" };
  const paidUntil = String(b.paidUntil || "").trim();
  return { e: { kind: b.event, email, phone, recurringId, paidUntil: DATE_RE.test(paidUntil) ? paidUntil : "", status: String(b.status || b.reason || "").slice(0, 60) } };
}

export function findSub(flat, e, emailOld) {
  const recs = Object.keys(flat).map((em) => ({ em, rec: parseRec(flat[em]) })).filter((x) => x.rec);
  if (e.recurringId) { const h = recs.filter((x) => String(x.rec.recurringId || "") === e.recurringId); if (h.length === 1) return h[0]; }
  if (e.email) {
    const inForce = low((emailOld && emailOld[e.email]) || e.email);
    const h = recs.find((x) => x.em === inForce) || recs.find((x) => low(x.rec.payEmail) === e.email);
    if (h) return h;
  }
  if (e.phone) { const h = recs.filter((x) => normPhone(x.rec.phone) === e.phone); if (h.length === 1) return h[0]; }
  return null;
}

export async function handleEvent(body, deps, nowIso, today) {
  const p = parseEvent(body);
  if (p.error) return { status: 400, json: { ok: false, error: p.error } };
  const e = p.e;
  const day = today || String(nowIso).slice(0, 10);
  let flat = {};
  let emailOld = {};
  try {
    const raw = await deps.cmd(["HGETALL", SUB_HASH]);
    if (Array.isArray(raw)) { for (let i = 0; i < raw.length; i += 2) flat[raw[i]] = raw[i + 1]; }
    else if (raw && typeof raw === "object") flat = raw;
    emailOld = (deps.loadEmailOld ? await deps.loadEmailOld() : {}) || {};
  } catch (err) { return { status: 503, json: { ok: false, error: "store_failed" } }; }
  const hit = findSub(flat, e, emailOld);
  if (!hit) {
    try { await deps.mail("מנוי: דיווח על " + (e.kind === "cancelled" ? "ביטול" : "חיוב שנכשל") + " של מי שאינה אצלנו", `<p>${esc(e.email || "(בלי מייל)")} · ${esc(e.phone || "בלי טלפון")} · הוראה ${esc(e.recurringId || "(אין)")}. לא נמצא אצלנו מנוי, ולכן לא נעשה דבר.</p>`); } catch (err) {}
    return { status: 200, json: { ok: true, found: false } };
  }
  const { em, rec } = hit;
  // בחבילת חצי שנה אין הוראת קבע, ואין מה לבטל או לחייב.
  if (recPlan(rec) === "half") return { status: 200, json: { ok: true, ignored: "half" } };
  if (e.paidUntil && shifted(e.paidUntil, rec) > (rec.paidUntil || "")) rec.paidUntil = shifted(e.paidUntil, rec);
  const open = subOpen(rec, day);
  let tell = false;
  if (e.kind === "cancelled") {
    if (rec.cancelledAt) return { status: 200, json: { ok: true, dup: true, email: em } };
    rec.cancelledAt = day;
    rec.cancelledBy = "קארדקום";
    rec.cancelSrc = "cardcom";
    clampCancelled(rec, day);
    tell = open && subOpen(rec, day) && !rec.cancelTagged;
  } else {
    // **ביום החיוב שנכשל לא שולחים לה דבר**, החלטת רון: רוב החיובים מסתדרים בתוך 15 ימי
    // החסד. ההודעה יוצאת בסריקה הלילית, ביום שהגישה נסגרת. כאן רק נרשם, לכרטיס במסך.
    if (!rec.declinedAt) rec.declinedAt = day;
    rec.declinedStatus = e.status;
    clampCancelled(rec, day);
  }
  rec.at = nowIso;
  try { await deps.cmd(["HSET", SUB_HASH, em, JSON.stringify(rec)]); }
  catch (err) { return { status: 503, json: { ok: false, error: "store_failed" } }; }
  if (rec.matched !== "none") {
    try { await deps.log(em, e.kind === "cancelled" ? { field: "sub_cancel", to: rec.paidUntil, src: "cardcom", by: "קארדקום" } : { field: "sub_decline", to: rec.paidUntil }); } catch (err) {}
    if (tell) await tellCancel(em, rec, e.kind === "cancelled" ? "cancel" : "decline", deps, nowIso);
    // v9.17: ביטול או חיוב שנכשל, ואין חיוב הבא. חיוב שיעבור בהמשך כותב אותו שוב.
    await syncFields(em, rec, { next: null }, deps);
    try { await deps.bump(); } catch (err) {}
  }
  return { status: 200, json: { ok: true, email: em, paidUntil: rec.paidUntil, told: tell } };
}

// ===== הפסקת המנוי מתוך האפליקציה. v8.99 =====
//
// רון: "הפסקת המנוי" בפרופיל, רק במנוי חודשי. **מותר רק ממכשיר שנכנס עם המייל שלה**:
// deps.deviceOk(email, device) בודק שהמכשיר רשום תחת `devices:<email>`. עובר באותו `cancelSub`
// של המסך, ולכן התגית, ההודעה בוואטסאפ והקיצור לחיוב הבא חלים בדיוק אותו דבר.
// **ניסיון שנכשל נרשם ביומן, ובניסיון השני רון מקבל מייל.** ראה v8.99.
export async function selfCancel({ email, device, attempt }, deps, nowIso, today) {
  const em = low(email);
  const dev = String(device || "").trim();
  if (!em || !em.includes("@") || !dev || dev.length > 100) return { status: 400, json: { ok: false, error: "bad_body" } };
  let ok = false;
  try { ok = await deps.deviceOk(em, dev); } catch (e) { ok = false; }
  if (!ok) return { status: 403, json: { ok: false, error: "device" } };
  const out = await cancelSub({ email: em, by: "היא עצמה", src: "app" }, deps, nowIso, today);
  if (out.status === 200) return out;
  const n = Math.max(1, Math.min(9, parseInt(attempt, 10) || 1));
  try { await deps.log(em, { field: "sub_selffail", err: out.json && out.json.error, by: "היא עצמה" }); } catch (e) {}
  if (n >= 2) {
    try { await deps.mail("מנוי: הפסקה מהאפליקציה נכשלה פעמיים", `<p>${esc(em)} ניסתה להפסיק את המנוי החודשי מהאפליקציה, ושני הניסיונות נכשלו (${esc((out.json && out.json.error) || "")}). שום דבר לא בוטל. היא קיבלה כפתור לשלוח לנו הודעה בוואטסאפ.</p>`); } catch (e) {}
  }
  return out;
}
