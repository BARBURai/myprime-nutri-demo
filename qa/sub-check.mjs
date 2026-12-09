// המנוי החודשי מדף התשלום. v8.10
//
//   node qa/sub-check.mjs
//
// **מה שנבדק, ובלי רשת:** החיוב (פעם אחת לכל `rowId`, הגדול מבין התאריכים, 200 רק אחרי
// שנשמר), שש ההחלטות של רון מ-12 באוקטובר 2026, הסריקה שמורידה את התגית, הביטול מול דף
// התשלום, **והשער האמיתי** (`api/access.js`) מול גיליון מדומה ומול Redis מדומה, **וגם
// `api/ai.js` האמיתי** על 30 הצילומים בחודש.
//
// **והשאלה שחשובה מכולן: האם זה משנה משהו לאישה שאין לה מנוי.** כל קבוצה כאן בודקת גם
// את הצד הזה, כי מנוי שנפתח תמיד נראה בדיוק כמו מנוי שאינו קיים אף פעם.

import { decideAccess } from "../api/_product.js";
import { normPhone, parseCharge, applyCharge, subOpen, subStatus, resolveWoman, handleCharge, sweep, cancelSub, secretOk, SUB_HASH, subPhotoKey, payRecurringUrl, PAY_RECURRING_PROD, PAY_RECURRING_DEV, planOf, recPlan, planLabel, handleEvent, parseEvent, ilDate, addMonthIso, clampCancelled, selfCancel } from "../api/_sub.js";
import { auditPush } from "../api/_pushaudit.js";

let pass = 0, fail = 0;
const check = (n, c, extra) => { if (c) { pass++; console.log("  ✓ " + n); } else { fail++; console.log("  ✗ " + n + (extra ? "  → " + extra : "")); } };
const NOW = "2026-10-12T10:00:00.000Z";
const israelDay = (off = 0) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(Date.now() + off * 86400000));
const TODAY = israelDay(0);

// ===== 1. הכלים הקטנים =====
console.log("\nטלפון, גוף החיוב, ומפתח\n");
check("05X הופך ל-9725X", normPhone("054-730-4177") === "972547304177");
check("972 נשאר כמו שהוא", normPhone("972547304177") === "972547304177");
check("00972 מאבד את האפסים", normPhone("00972547304177") === "972547304177");
const GOOD = { event: "charge", product: "monthly-smart1", email: "Dana@X.com ", phone: "0541234567", firstName: "דנה", lastName: "כהן", chargedAt: "2026-10-12", paidUntil: "2026-11-16", amount: 49, paymentNum: 1, recurringId: 12345, rowId: "r1" };
check("גוף תקין נקרא, והמייל באותיות קטנות", parseCharge(GOOD).c && parseCharge(GOOD).c.email === "dana@x.com");
check("גוף שהגיע כמחרוזת נקרא גם הוא", !!parseCharge(JSON.stringify(GOOD)).c);
for (const [k, v, err] of [["event", "refund", "bad_event"], ["email", "x", "bad_email"], ["paidUntil", "16.11.2026", "bad_paid_until"], ["chargedAt", "", "bad_charged_at"], ["rowId", "", "no_row_id"]]) {
  check(`${k} פגום מחזיר ${err}`, parseCharge({ ...GOOD, [k]: v }).error === err);
}
check("בלי APP_SUB_KEY הכתובת סגורה לכולם", !secretOk({ headers: { "x-sub-key": "" } }, {}));
check("מפתח נכון עובר", secretOk({ headers: { "x-sub-key": "abc123" } }, { APP_SUB_KEY: "abc123" }));
check("מפתח שגוי באותו אורך נדחה", !secretOk({ headers: { "x-sub-key": "abc124" } }, { APP_SUB_KEY: "abc123" }));
check("הדב מדבר עם הדב של דף התשלום", payRecurringUrl({ VERCEL_ENV: "preview" }) === PAY_RECURRING_DEV);
check("והייצור עם הייצור", payRecurringUrl({ VERCEL_ENV: "production" }) === PAY_RECURRING_PROD);

// ===== 2. החיוב עצמו, בלי רשת =====
console.log("\nחיוב: פעם אחת לכל rowId, והגדול מבין התאריכים\n");
const c1 = parseCharge(GOOD).c;
const a1 = applyCharge(null, c1, NOW);
check("חיוב ראשון נקלט", !a1.dup && a1.rec.paidUntil === "2026-11-16" && a1.rec.count === 1);
const a1b = applyCharge(a1.rec, c1, NOW);
check("אותו rowId פעם שנייה אינו משנה דבר", a1b.dup && a1b.rec === a1.rec);
const c2 = parseCharge({ ...GOOD, rowId: "r2", chargedAt: "2026-11-12", paidUntil: "2026-12-16", paymentNum: 2 }).c;
const a2 = applyCharge(a1.rec, c2, NOW);
check("חיוב שני מאריך ל-paidUntil שלו ולא מוסיף חודש משלנו", a2.rec.paidUntil === "2026-12-16" && a2.rec.count === 2);
const cOld = parseCharge({ ...GOOD, rowId: "r0", chargedAt: "2026-09-12", paidUntil: "2026-10-16" }).c;
check("חיוב ישן שמגיע באיחור אינו מקצר", applyCharge(a2.rec, cOld, NOW).rec.paidUntil === "2026-12-16");
// v9.04: ביטול וחידוש באותו יום. הוראה חדשה מחזירה את המנוי, ודיווח מאוחר של ההוראה שבוטלה לא.
{
  const base = { ...a2.rec, recurringId: "111", cancelledAt: "2026-11-20", cancelledBy: "טלי" };
  const sameNew = parseCharge({ ...GOOD, rowId: "rS1", chargedAt: "2026-11-20", paidUntil: "2026-12-30", recurringId: 222 }).c;
  check("חידוש באותו יום, הוראה חדשה: הביטול נמחק", !applyCharge(base, sameNew, NOW).rec.cancelledAt);
  const sameOld = parseCharge({ ...GOOD, rowId: "rS2", chargedAt: "2026-11-20", paidUntil: "2026-12-30", recurringId: 111 }).c;
  check("באותו יום, אותה הוראה שבוטלה: הביטול נשאר", applyCharge(base, sameOld, NOW).rec.cancelledAt === "2026-11-20");
  const sameNoId = parseCharge({ ...GOOD, rowId: "rS3", chargedAt: "2026-11-20", paidUntil: "2026-12-30", recurringId: null }).c;
  check("באותו יום בלי מספר הוראה: הביטול נשאר", applyCharge(base, sameNoId, NOW).rec.cancelledAt === "2026-11-20");
  // כך מגיע בפועל: החיוב הראשון של מנוי חדש, בלי recurringId ועם rowId "first-<הזמנה>".
  const sameFirst = parseCharge({ ...GOOD, rowId: "first-98765", chargedAt: "2026-11-20", paidUntil: "2026-12-30", recurringId: null, paymentNum: 1 }).c;
  check("באותו יום, חיוב ראשון של מנוי חדש (first-, בלי מספר הוראה): הביטול נמחק", !applyCharge(base, sameFirst, NOW).rec.cancelledAt);
}
const cancelled = { ...a2.rec, cancelledAt: "2026-11-20", cancelledBy: "טלי" };
const c3 = parseCharge({ ...GOOD, rowId: "r3", chargedAt: "2026-12-01", paidUntil: "2027-01-05" }).c;
check("חיוב אחרי ביטול הוא הרשמה מחדש, והביטול יורד", !applyCharge(cancelled, c3, NOW).rec.cancelledAt);
check("המנוי פתוח עד היום האחרון כולל", subOpen({ paidUntil: "2026-11-16" }, "2026-11-16") && !subOpen({ paidUntil: "2026-11-16" }, "2026-11-17"));
check("סטטוס: פעיל · בוטל · הסתיים", subStatus({ paidUntil: "2026-11-16" }, "2026-11-01") === "active"
  && subStatus({ paidUntil: "2026-11-16", cancelledAt: "2026-11-02" }, "2026-11-03") === "cancelled"
  && subStatus({ paidUntil: "2026-11-16", cancelledAt: "2026-11-02" }, "2026-11-17") === "ended");
check("המונה של הצילומים מתחלף עם כל חיוב", subPhotoKey("a@b.com", a1.rec) !== subPhotoKey("a@b.com", a2.rec));

// ===== 3. מי היא אצלנו =====
console.log("\nזיהוי: מייל, ואם לא אז טלפון, ואם לא אז לא נוצרת\n");
const LIST = [{ email: "reg@x.com", phone: "972541234567" }, { email: "old@x.com", phone: "972500000001" }, { email: "twin1@x.com", phone: "972522222222" }, { email: "twin2@x.com", phone: "972522222222" }];
check("לפי מייל", resolveWoman({ email: "reg@x.com", phone: "", list: LIST }).how === "email");
const byPhone = resolveWoman({ email: "other@gmail.com", phone: "0541234567", list: LIST });
check("מייל אחר והטלפון רשום: לפי הטלפון, תחת הכתובת הרשומה", byPhone.how === "phone" && byPhone.email === "reg@x.com");
check("לא נמצאה בכלל: none, תחת הכתובת ששילמה", resolveWoman({ email: "nobody@x.com", phone: "0599999999", list: LIST }).how === "none");
check("טלפון שרשום אצל שתי כתובות אינו מנוחש", resolveWoman({ email: "n@x.com", phone: "0522222222", list: LIST }).how === "none");
check("כתובת שהמשרד החליף: הרשומה תחת החדשה", resolveWoman({ email: "x@y.com", phone: "0500000001", list: LIST, emailOld: { "old@x.com": "new@x.com" } }).email === "new@x.com");

// ===== 4. handleCharge, עם תלויות מדומות =====
console.log("\nהחיוב מקצה לקצה: שמירה, תגית, מייל לרון\n");
function fakeDeps(opt = {}) {
  const st = { hash: {}, tags: [], mails: [], logs: [], bumps: 0 };
  const deps = {
    st,
    cmd: async (arr) => {
      const [c, k, f, v] = arr;
      if (opt.storeDown || (opt.hsetDown && c === "HSET")) throw new Error("down");
      const H = (st.hash[k] = st.hash[k] || {});
      if (c === "HGET") return H[f] ?? null;
      if (c === "HSET") { H[f] = v; return 1; }
      if (c === "HGETALL") return Object.entries(H).flat();
      return null;
    },
    loadList: async () => { if (opt.listDown) throw new Error("down"); return LIST; },
    loadEmailOld: async () => ({}),
    tag: async (phone, on) => { st.tags.push([phone, on]); return opt.tag || "ok"; },
    notify: async (phone, kind, until) => { st.notes = st.notes || []; st.notes.push([phone, kind, until]); return opt.notify || "ok"; },
    reactivate: async (phone, plan) => { st.renew = st.renew || []; st.renew.push([phone, plan]); return opt.renew || "ok"; },
    fields: async (phone, f) => { st.fields = st.fields || []; st.fields.push([phone, f]); return opt.fields || "ok"; },
    mail: async (s, h) => { st.mails.push(s); },
    log: async (em, e) => { st.logs.push([em, e.field]); },
    bump: async () => { st.bumps++; },
    pay: async (b) => { st.paid = b; if (opt.payThrow) throw new Error("t"); return opt.pay || { status: 200, json: { ok: true, paidUntil: "2026-11-16", cancelledAt: "2026-10-20" } }; },
  };
  return deps;
}
let d = fakeDeps();
let r = await handleCharge({ ...GOOD, email: "reg@x.com" }, d, NOW);
const saved = JSON.parse(d.st.hash[SUB_HASH]["reg@x.com"]);
check("רשומה: 200 ונשמרה תחת המייל", r.status === 200 && saved.paidUntil === "2026-11-16");
check("v8.96: את התגית מוסיף דף התשלום. אצלנו לא נקראת, רק מסומנת להורדה", d.st.tags.length === 0 && saved.tagged === true);
check("שורה ביומן השינויים של הכרטיס", d.st.logs.some((l) => l[0] === "reg@x.com" && l[1] === "sub"));
check("ולרון לא נשלח מייל, כי אין מה לדווח", d.st.mails.length === 0);
r = await handleCharge({ ...GOOD, email: "reg@x.com" }, d, NOW);
check("אותו rowId שוב: 200, dup", r.status === 200 && r.json.dup && d.st.tags.length === 0);
r = await handleCharge({ ...GOOD, email: "reg@x.com", rowId: "r2", chargedAt: "2026-11-12", paidUntil: "2026-12-16" }, d, NOW);
check("חיוב חודשי: מאריך, ושום תגית לא נקראת", r.json.paidUntil === "2026-12-16" && d.st.tags.length === 0);

// v9.05: חידוש אחרי ביטול, באותו יום, מחזיר את המנוי ומפעיל מחדש את התגיות במניצ'ט.
{
  const dd = fakeDeps();
  await handleCharge({ ...GOOD, email: "reg@x.com", rowId: "first-1", chargedAt: "2026-11-20", paidUntil: "2026-12-30" }, dd, NOW);
  check("חיוב ראשון רגיל: אין חידוש", !(dd.st.renew || []).length);
  const rec0 = JSON.parse(dd.st.hash[SUB_HASH]["reg@x.com"]); rec0.cancelledAt = "2026-11-20"; dd.st.hash[SUB_HASH]["reg@x.com"] = JSON.stringify(rec0);
  const rr = await handleCharge({ ...GOOD, email: "reg@x.com", rowId: "first-2", chargedAt: "2026-11-20", paidUntil: "2026-12-30", recurringId: null }, dd, NOW);
  const rec1 = JSON.parse(dd.st.hash[SUB_HASH]["reg@x.com"]);
  check("חידוש באותו יום: הביטול נמחק", rr.status === 200 && !rec1.cancelledAt);
  check("חידוש: התגיות במניצ'ט מופעלות מחדש, פעם אחת, לפי המסלול", (dd.st.renew || []).length === 1 && dd.st.renew[0][1] === "monthly");
  check("וחידוש נרשם ביומן", dd.st.logs.some((l) => l[1] === "sub_renew"));
  const dd2 = fakeDeps({ renew: "failed" });
  await handleCharge({ ...GOOD, email: "reg@x.com", rowId: "first-1", chargedAt: "2026-11-20", paidUntil: "2026-12-30" }, dd2, NOW);
  const rc = JSON.parse(dd2.st.hash[SUB_HASH]["reg@x.com"]); rc.cancelledAt = "2026-11-20"; dd2.st.hash[SUB_HASH]["reg@x.com"] = JSON.stringify(rc);
  const r2b = await handleCharge({ ...GOOD, email: "reg@x.com", rowId: "first-2", chargedAt: "2026-11-20", paidUntil: "2026-12-30", recurringId: null }, dd2, NOW);
  check("מניצ'ט נכשל בחידוש: החיוב עדיין 200 ורון מקבל מייל", r2b.status === 200 && dd2.st.mails.some((m) => /מניצ/.test(m)));
}

d = fakeDeps();
r = await handleCharge({ ...GOOD, email: "other@gmail.com" }, d, NOW);
check("החלטה 2: לפי הטלפון, תחת הכתובת הרשומה", r.status === 200 && r.json.matched === "phone" && !!d.st.hash[SUB_HASH]["reg@x.com"]);
check("ורון מקבל מייל שהמיילים שונים", d.st.mails.length === 1 && /שונה/.test(d.st.mails[0]));

d = fakeDeps();
r = await handleCharge({ ...GOOD, email: "nobody@x.com", phone: "0599999999" }, d, NOW);
check("החלטה 1: לא נמצאה: 200, כדי שדף התשלום לא ינסה לנצח", r.status === 200 && r.json.matched === "none");
check("החיוב נרשם תחת הכתובת ששילמה", !!d.st.hash[SUB_HASH]["nobody@x.com"]);
check("ולא נוצרה: אין תגית, אין שורה ביומן", d.st.tags.length === 0 && d.st.logs.length === 0);
check("ורון מקבל מייל", d.st.mails.length === 1 && /אינה רשומה/.test(d.st.mails[0]));

d = fakeDeps({ hsetDown: true });
r = await handleCharge({ ...GOOD, email: "reg@x.com" }, d, NOW);
check("שמירה שנכשלה: לא 200, כדי שדף התשלום ינסה שוב", r.status === 503);
check("ושום תגית לא נוספה על חיוב שלא נשמר", d.st.tags.length === 0);
d = fakeDeps({ listDown: true });
r = await handleCharge({ ...GOOD, email: "reg@x.com" }, d, NOW);
check("רשימה שלא נקראה: 503, ולא 'לא רשומה'", r.status === 503 && !d.st.hash[SUB_HASH]);
d = fakeDeps({ tag: "failed" });
r = await handleCharge({ ...GOOD, email: "reg@x.com" }, d, NOW);
check("מניצ'ט לא ענה: החיוב עדיין 200 ונשמר", r.status === 200 && !!d.st.hash[SUB_HASH]["reg@x.com"]);
check("ומניצ'ט אינו נשאל בחיוב, ולכן אין מייל", d.st.mails.length === 0 && d.st.tags.length === 0);
r = await handleCharge({ ...GOOD, rowId: "" }, fakeDeps(), NOW);
check("גוף פגום: 400", r.status === 400);

// ===== 5. הסריקה היומית =====
console.log("\nהסריקה: התגית יורדת כש-paidUntil עבר, לא ברגע הביטול\n");
d = fakeDeps();
d.st.hash[SUB_HASH] = {
  "live@x.com": JSON.stringify({ paidUntil: "2026-11-16", tagged: true, phone: "1", cancelledAt: "2026-10-20" }),
  "done@x.com": JSON.stringify({ paidUntil: "2026-10-11", tagged: true, phone: "2" }),
};
let sw = await sweep(d, "2026-10-12", NOW);
check("מי שביטלה ועדיין בתוקף: התגית נשארת", !d.st.tags.some((t) => t[0] === "1"));
check("מי שהתאריך שלה עבר: התגית יורדת והמנוי מסומן כהסתיים", d.st.tags.some((t) => t[0] === "2" && t[1] === false) && JSON.parse(d.st.hash[SUB_HASH]["done@x.com"]).endedAt === "2026-10-12");
sw = await sweep(d, "2026-10-13", NOW);
check("ולמחרת לא נוגעים בה שוב", d.st.tags.filter((t) => t[0] === "2").length === 1);
d = fakeDeps({ tag: "failed" });
d.st.hash[SUB_HASH] = { "done@x.com": JSON.stringify({ paidUntil: "2026-10-11", tagged: true, phone: "2" }) };
sw = await sweep(d, "2026-10-12", NOW);
check("מניצ'ט לא ענה: נשארת מסומנת וננסה מחר, ורון מקבל מייל", JSON.parse(d.st.hash[SUB_HASH]["done@x.com"]).tagged === true && d.st.mails.length === 1);
const back = applyCharge(JSON.parse(d.st.hash[SUB_HASH]["done@x.com"]), parseCharge({ ...GOOD, rowId: "r9", chargedAt: "2026-10-20", paidUntil: "2026-11-24" }).c, NOW).rec;
check("חוזרת לשלם אחרי שהסתיים: המנוי נפתח שוב", !back.endedAt && subOpen(back, "2026-10-21"));

// ===== 6. ביטול מול דף התשלום =====
console.log("\nביטול: רק 200 משם משנה משהו אצלנו\n");
const withSub = () => { const x = fakeDeps(); x.st.hash[SUB_HASH] = { "reg@x.com": JSON.stringify({ paidUntil: "2026-11-16", payEmail: "pay@gmail.com", tagged: true }) }; return x; };
d = withSub();
r = await cancelSub({ email: "reg@x.com", by: "טלי" }, d, NOW);
const cs = JSON.parse(d.st.hash[SUB_HASH]["reg@x.com"]);
check("200: מסומן כבוטל, ומי ביטלה", r.status === 200 && cs.cancelledAt === "2026-10-20" && cs.cancelledBy === "טלי");
check("הביטול נשלח עם המייל ששילמה בו", d.st.paid.email === "pay@gmail.com" && d.st.paid.action === "cancel");
check("הגישה נשארת עד paidUntil, והתגית לא ירדה", subOpen(cs, "2026-11-16") && d.st.tags.length === 0);
check("שורה ביומן: מי ביטלה", d.st.logs.some((l) => l[1] === "sub_cancel"));
for (const [label, pay, code] of [["502, קארדקום לא ענתה", { status: 502, json: { ok: false } }, 502], ["404, אין לה מנוי שם", { status: 404, json: { ok: false } }, 404]]) {
  d = withSub(); d.st.hash[SUB_HASH]["reg@x.com"] = d.st.hash[SUB_HASH]["reg@x.com"];
  const dd = fakeDeps({ pay }); dd.st.hash = d.st.hash;
  r = await cancelSub({ email: "reg@x.com", by: "טלי" }, dd, NOW);
  check(`${label}: לא מוצג כמבוטל`, r.status === code && !r.json.ok && !JSON.parse(dd.st.hash[SUB_HASH]["reg@x.com"]).cancelledAt);
}
{ const dd = fakeDeps({ payThrow: true }); dd.st.hash = withSub().st.hash;
  r = await cancelSub({ email: "reg@x.com", by: "טלי" }, dd, NOW);
  check("דף התשלום לא ענה בכלל: נכשל, ושום דבר לא השתנה", r.status === 502 && !JSON.parse(dd.st.hash[SUB_HASH]["reg@x.com"]).cancelledAt); }
{ const dd = fakeDeps({ pay: { status: 200, json: { ok: true, already: true, paidUntil: "2026-11-16" } } }); dd.st.hash = withSub().st.hash;
  r = await cancelSub({ email: "reg@x.com", by: "טלי" }, dd, NOW);
  check("already: נאמר לפקידה שכבר בוטל", r.status === 200 && r.json.already === true); }
r = await cancelSub({ email: "none@x.com", by: "טלי" }, fakeDeps(), NOW);
check("אין לה מנוי אצלנו: 404, ושום קריאה לדף התשלום", r.status === 404);

// ===== 7. ההכרעה, decideAccess =====
console.log("\nההכרעה: המנוי רק מאריך, גובר על ביטול והקפאה, ולא נוגע ב-Glow\n");
const sun = (y, m, d) => new Date(Date.UTC(y, m - 1, d));
const base = { startSunday: sun(2025, 1, 5), solo: 10, today: "2026-10-12" };
check("בלי מנוי: סמארט שנגמר חסום", decideAccess(base).allowed === false);
check("החלטה: מנוי פעיל פותח אותה", decideAccess({ ...base, subUntil: "2026-11-16" }).allowed === true);
check("מנוי שהסתיים: חסומה שוב", decideAccess({ ...base, subUntil: "2026-10-11" }).allowed === false);
check("החלטה 3: מנוי גובר על ביטול", decideAccess({ ...base, cancelled: true, subUntil: "2026-11-16" }).allowed === true);
check("החלטה 3: ועל ביטול בתהליך מהמשרד", decideAccess({ ...base, clerkBlocked: true, subUntil: "2026-11-16" }).allowed === true);
check("החלטה 3: ועל הקפאה", decideAccess({ ...base, freeze: { from: "2026-10-01" }, subUntil: "2026-11-16" }).allowed === true);
const long = { startSunday: sun(2026, 9, 6), today: "2026-10-12" };
check("המנוי לעולם אינו מקצר: 360 פתוח והמנוי נגמר אתמול", decideAccess({ ...long, subUntil: "2026-10-11" }).allowed === true && decideAccess({ ...long, subUntil: "2026-10-11" }).open360 === true);
const gift = { ...base, solo: 0, startSunday: sun(2025, 1, 5), glowFull: true };
check("החלטה 6: מתנת הוובינר אינה נפתחת שוב בזמן המנוי", decideAccess({ ...gift, subUntil: "2026-11-16" }).glowOpen === false);
check("החלטה 6: וגם לא הטבת סולו", decideAccess({ ...base, glowSolo: true, subUntil: "2026-11-16" }).glowOpen === false);
const paid = decideAccess({ ...gift, glowPaid: true, glowStart: "2026-06-01", subUntil: "2026-11-16" });
check("קורס בתשלום: נשאר פתוח, והמסך הוא התוכנית ולא הקורס לבדו", paid.glowOpen === true && paid.product === "360");
const paidNoSub = decideAccess({ ...gift, glowPaid: true, glowStart: "2026-06-01" });
check("ובלי המנוי: אותה אישה מקבלת את מסך הקורס, בדיוק כמו קודם", paidNoSub.product === "glow" && paidNoSub.glowOpen === true);
check("בלי תאריך התחלה: המנוי אינו פותח משהו שלא היה", decideAccess({ today: "2026-10-12", subUntil: "2026-11-16" }).subOn === false);

// ===== 8. הדוח של ההתראות =====
console.log("\nהדוח: מנויה נספרת כמי שהייתה אמורה לקבל תזכורת ערב\n");
const W = [{ email: "s@x.com", start: "2025-01-05", cancelled: true, sheetNewApp: true }];
const who = { sent: new Set(["s@x.com"]), failed: new Set(), pruned: new Set(), done: new Set() };
const wed = "2026-10-14";
check("בלי מנוי: לא נספרת", auditPush({ kind: "evening", date: wed, women: W, who }).should === 0);
check("עם מנוי: נספרת ונספרת כמי שקיבלה", auditPush({ kind: "evening", date: wed, women: W, who, subs: { "s@x.com": JSON.stringify({ paidUntil: "2026-11-16" }) } }).got === 1);
check("ובבוקר שום דבר לא משתנה", auditPush({ kind: "morning", date: wed, women: W, who, subs: { "s@x.com": JSON.stringify({ paidUntil: "2026-11-16" }) } }).should === 0);

// ===== 9. השער האמיתי =====
console.log("\nהשער, api/access.js האמיתי\n");
process.env.ACCESS_SHEET_CSV_URL = "https://sheet.test/csv";
process.env.UPSTASH_REDIS_REST_URL = "https://redis.test";
process.env.UPSTASH_REDIS_REST_TOKEN = "t";
let CSV = "ID,F_NAME,L_NAME,CF_EMAIL,360 - FINAL  PERSONAL START,ביטלה,SOLO10WEEK\n972541234567,דנה,כהן,dana@x.com,2025-01-05 12:00,,TRUE\n972541234568,רות,לוי,ruth@x.com,2025-01-05 12:00,TRUE,TRUE";
let gstore = { hash: {}, kv: {} };
let SUB_BROKEN = false;
let aiStore = {};
const gateFetch = globalThis.fetch = async (url, opt) => {
  const u = String(url);
  if (u.startsWith("https://sheet.test")) return { ok: true, status: 200, text: async () => CSV };
  if (u.startsWith("https://redis.test")) {
    const parts = u.replace("https://redis.test/", "").split("/").map(decodeURIComponent);
    const [cmd, a, b, c] = parts;
    const H = (k) => (gstore.hash[k] = gstore.hash[k] || {});
    let result = null;
    if (cmd === "HGET" && a === SUB_HASH && SUB_BROKEN) return { ok: true, json: async () => ({ error: "WRONGPASS" }) };
    if (cmd === "HSET") { H(a)[b] = c; result = 1; }
    else if (cmd === "HSETNX") { if (H(a)[b] === undefined) { H(a)[b] = c; result = 1; } else result = 0; }
    else if (cmd === "HGET") result = H(a)[b] ?? null;
    else if (cmd === "SET") { const nx = parts.includes("NX"); if (nx && aiStore[a] !== undefined) result = null; else { gstore.kv[a] = b; aiStore[a] = b; result = "OK"; } }
    else if (cmd === "GET") result = aiStore[a] ?? gstore.kv[a] ?? null;
    else if (cmd === "INCR") { aiStore[a] = (Number(aiStore[a]) || 0) + 1; result = aiStore[a]; }
    else if (cmd === "DEL") { delete gstore.kv[a]; result = 1; }
    else result = 0;
    return { ok: true, json: async () => ({ result }) };
  }
  if (u.startsWith("https://api.anthropic.com")) return { ok: true, status: 200, json: async () => ({ content: [{ type: "text", text: "{}" }], usage: { input_tokens: 1, output_tokens: 1 } }) };
  throw new Error("unexpected fetch " + u);
};
const { default: accessHandler } = await import("../api/access.js");
const gate = async (email) => {
  const res = { code: 0, body: null };
  res.status = (c) => { res.code = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  res.setHeader = () => {};
  await accessHandler({ query: { email, device: "dev-1" }, method: "GET", headers: {} }, res);
  return res.body || {};
};
let g = await gate("dana@x.com");
check("בלי מנוי: סמארט שנגמר מקבלת expired, כמו היום", g.allowed === false && g.reason === "expired", JSON.stringify(g));
const future = israelDay(30);
gstore.hash[SUB_HASH] = { "dana@x.com": JSON.stringify({ paidUntil: future, lastCharge: TODAY }) };
g = await gate("dana@x.com");
check("עם מנוי פעיל: נכנסת, והאפליקציה מקבלת עד מתי", g.allowed === true && g.sub && g.sub.until === future, JSON.stringify(g));
gstore.hash[SUB_HASH] = { "dana@x.com": JSON.stringify({ paidUntil: israelDay(-1) }) };
g = await gate("dana@x.com");
check("מנוי שהסתיים אתמול: חסומה שוב", g.allowed === false && !g.sub);
gstore.hash[SUB_HASH] = { "ruth@x.com": JSON.stringify({ paidUntil: future }) };
g = await gate("ruth@x.com");
check("החלטה 3 בשער: מי שביטלה ומשלמת נכנסת", g.allowed === true, JSON.stringify(g));
gstore.hash[SUB_HASH] = {};
g = await gate("ruth@x.com");
check("ובלי מנוי היא חסומה כמו היום", g.allowed === false && g.reason === "cancelled");
gstore.hash[SUB_HASH] = { "nobody@x.com": JSON.stringify({ paidUntil: future }) };
g = await gate("nobody@x.com");
check("החלטה 1 בשער: מנוי של מי שאינה רשומה אינו יוצר אותה", g.allowed === false && g.reason === "not_registered");
SUB_BROKEN = true;
g = await gate("dana@x.com");
check("קריאת המנוי נכשלה: התשובה מסומנת degraded, והאפליקציה לא תוציא אותה עליה", g.allowed === false && g.degraded === true, JSON.stringify(g));
SUB_BROKEN = false;

// ===== 10. api/ai.js האמיתי: 30 צילומים בחודש =====
console.log("\n30 צילומים בחודש, api/ai.js האמיתי\n");
process.env.ANTHROPIC_API_KEY = "k";
const { default: aiHandler } = await import("../api/ai.js");
const PHOTO = [{ role: "user", content: [{ type: "image", source: {} }, { type: "text", text: "ארוחה" }] }];
const shoot = async (email) => {
  let code = 0, out = null;
  await aiHandler({ method: "POST", headers: { "x-user-id": email }, body: { messages: PHOTO, model: "m", max_tokens: 5 } },
    { setHeader: () => {}, status: (c) => { code = c; return { json: (j) => { out = j; } }; } });
  return { code, out };
};
const rec = { paidUntil: future, lastCharge: TODAY };
gstore.hash[SUB_HASH] = { "dana@x.com": JSON.stringify(rec) };
aiStore = { "ai:photos:dana@x.com": "70" };
let s = await shoot("dana@x.com");
check("מנויה שגמרה את 70 של התוכנית מצלמת שוב", s.code === 200, JSON.stringify(s));
check("והצילום נספר במונה של החודש, לא של התוכנית", aiStore[subPhotoKey("dana@x.com", rec)] === 1 && aiStore["ai:photos:dana@x.com"] === "70");
aiStore[subPhotoKey("dana@x.com", rec)] = "29";
s = await shoot("dana@x.com");
check("הצילום ה-30 עובר", s.code === 200);
s = await shoot("dana@x.com");
check("וה-31 נחסם, בהודעה של המנוי", s.code === 429 && s.out.scope === "photos" && /החודש/.test(s.out.message));
const rec2 = { paidUntil: future, lastCharge: israelDay(1) };
gstore.hash[SUB_HASH] = { "dana@x.com": JSON.stringify(rec2) };
s = await shoot("dana@x.com");
check("חיוב חדש: המכסה מתחילה מחדש", s.code === 200);
gstore.hash[SUB_HASH] = {};
s = await shoot("dana@x.com");
check("בלי מנוי: 70 של התוכנית נשאר החסם, בדיוק כמו היום", s.code === 429 && /תקופת הליווי/.test(s.out.message));
aiStore = {};
s = await shoot("new@x.com");
check("ואישה רגילה באמצע התוכנית: הצילום נספר כמו תמיד", s.code === 200 && aiStore["ai:photos:new@x.com"] === 1);

// v9.08, החלטת רון: עד יום 70 נספרים צילומי התוכנית, ומיום 71 המכסה של המנוי
const shootDay = async (email, day) => {
  let code = 0, out = null;
  await aiHandler({ method: "POST", headers: { "x-user-id": email, "x-prog-day": String(day) }, body: { messages: PHOTO, model: "m", max_tokens: 5 } },
    { setHeader: () => {}, status: (c) => { code = c; return { json: (j) => { out = j; } }; } });
  return { code, out };
};
{
  const rp = { paidUntil: future, lastCharge: TODAY };
  gstore.hash[SUB_HASH] = { "dana@x.com": JSON.stringify(rp) };
  aiStore = { "ai:photos:dana@x.com": "40" };
  s = await shootDay("dana@x.com", 60);
  check("מנויה ביום 60 עם 40 של התוכנית: נספר בתוכנית", s.code === 200 && aiStore["ai:photos:dana@x.com"] === 41 && !aiStore[subPhotoKey("dana@x.com", rp, TODAY)]);
  aiStore = { "ai:photos:dana@x.com": "70" };
  s = await shootDay("dana@x.com", 60);
  check("מנויה ביום 60 שגמרה את 70: עוברת למכסה של המנוי", s.code === 200 && aiStore[subPhotoKey("dana@x.com", rp, TODAY)] === 1 && aiStore["ai:photos:dana@x.com"] === "70");
  aiStore = { "ai:photos:dana@x.com": "40" };
  s = await shootDay("dana@x.com", 71);
  check("מנויה ביום 71: המכסה של המנוי, גם כשנשארו בתוכנית", s.code === 200 && aiStore[subPhotoKey("dana@x.com", rp, TODAY)] === 1 && aiStore["ai:photos:dana@x.com"] === "40");
  gstore.hash[SUB_HASH] = {};
  aiStore = { "ai:photos:dana@x.com": "70" };
  s = await shootDay("dana@x.com", 60);
  check("בלי מנוי, היום בתוכנית אינו משנה דבר", s.code === 429 && /תקופת הליווי/.test(s.out.message));
  aiStore = {};
}

// ===== 11. api/notify.js האמיתי: תזכורת ערב למנויה =====
// אחרון בקובץ, כי הוא מקפיא את השעון.
console.log("\nתזכורת ערב, api/notify.js האמיתי\n");
{
  const hebcal = await import("../api/_hebcal.js");
  const addDays = (iso, n) => { const x = new Date(iso + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
  let D = "2026-10-06";
  while (new Date(D + "T12:00:00Z").getUTCDay() !== 2 || hebcal.isQuietDay(D) || hebcal.isErev(D)) D = addDays(D, 1);
  const RealDate = Date;
  const FIXED = new RealDate(D + "T19:30:00+03:00").getTime();
  globalThis.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(FIXED); } static now() { return FIXED; } };
  process.env.NOTIFY_SECRET = "t"; process.env.VAPID_PUBLIC = "p"; process.env.VAPID_PRIVATE = "q";
  const webpush = (await import("web-push")).default;
  webpush.setVapidDetails = () => {};
  const pushed = [];
  webpush.sendNotification = async (sub) => { pushed.push(sub.endpoint); return {}; };
  const OLD = addDays(D, -86);   // יום 87, אחרי סוף התוכנית
  const IN = addDays(D, -9);     // יום 10
  const db = { hash: {}, str: {}, sets: {} };
  globalThis.fetch = async (url, opt) => {
    const u = String(url);
    if (!u.startsWith("https://redis.test")) throw new Error("unexpected fetch " + u);
    const [op, key, ...a] = JSON.parse(opt.body);
    let result = null;
    if (op === "HGETALL") result = Object.entries(db.hash[key] || {}).flat();
    else if (op === "HSET") { (db.hash[key] = db.hash[key] || {})[a[0]] = a[1]; result = 1; }
    else if (op === "GET") result = db.str[key] ?? null;
    else if (op === "MGET") result = [key, ...a].map((k) => db.str[k] ?? null);
    else if (op === "SET") { if (a.includes("NX") && db.str[key] != null) result = null; else { db.str[key] = a[0]; result = "OK"; } }
    else if (op === "SADD") result = 1;
    else result = null;
    return { ok: true, json: async () => ({ result }) };
  };
  const reg = (email, ep, start) => [ep, JSON.stringify({ email, sub: { endpoint: ep }, startDate: start, hour: 19 })];
  db.hash["push:subs"] = Object.fromEntries([reg("sub@x.co", "ep-sub", OLD), reg("old@x.co", "ep-old", OLD), reg("frz@x.co", "ep-frz", IN), reg("frzsub@x.co", "ep-frzsub", IN), reg("mid@x.co", "ep-mid", IN)]);
  db.hash["admin:overrides"] = { "frz@x.co": JSON.stringify({ freeze: { from: IN } }), "frzsub@x.co": JSON.stringify({ freeze: { from: IN } }) };
  db.hash[SUB_HASH] = { "sub@x.co": JSON.stringify({ paidUntil: addDays(D, 20) }), "frzsub@x.co": JSON.stringify({ paidUntil: addDays(D, 20) }) };
  const notify = (await import("../api/notify.js")).default;
  const res = { code: 0, body: null, status(c) { this.code = c; return this; }, json(o) { this.body = o; return this; }, setHeader() {} };
  await notify({ headers: {}, query: { secret: "t", force: "1" } }, res);
  check("החלטה 4: מנויה אחרי יום 70 מקבלת תזכורת ערב", pushed.includes("ep-sub"), pushed.join(","));
  check("ואותה אישה בלי מנוי לא, כמו היום", !pushed.includes("ep-old"));
  check("החלטה 3: מנויה בהקפאה מקבלת", pushed.includes("ep-frzsub"));
  check("ובהקפאה בלי מנוי לא, כמו היום", !pushed.includes("ep-frz"));
  check("ואישה רגילה באמצע התוכנית מקבלת כמו תמיד", pushed.includes("ep-mid"));
  pushed.length = 0;
  db.str = {};
  const mres = { ...res, status(c) { this.code = c; return this; }, json(o) { this.body = o; return this; } };
  await notify({ headers: {}, query: { secret: "t", force: "1", kind: "morning" } }, mres);
  check("ובבוקר מנויה אחרי יום 70 אינה מקבלת תוכן חדש, כי אין", !pushed.includes("ep-sub"));
  globalThis.Date = RealDate;
}


// ===== 12. שני מסלולי ההמשך: חודשי 69 וחבילת חצי שנה. v8.88 =====
console.log("\nשני מסלולי ההמשך, v8.88\n");
check("product של חבילה הוא half, וכל השאר חודשי", planOf("half-299") === "half" && planOf("monthly-69") === "monthly" && planOf("monthly-smart1") === "monthly" && planOf("") === "monthly");
check("רשומה ישנה בלי plan היא חודשית", recPlan({ paidUntil: "2026-11-16" }) === "monthly" && recPlan(null) === "monthly");
check("השמות שאושרו", planLabel("half") === "חבילת חצי שנה" && planLabel("monthly") === "מנוי חודשי" && planLabel(undefined) === "מנוי חודשי");
const HALF = { ...GOOD, product: "half-299", rowId: "h1", amount: 299, paidUntil: "2027-06-12", recurringId: "" };
const h1 = applyCharge(null, parseCharge(HALF).c, NOW);
check("חבילה: נשמרת עם plan=half וסוף הגישה שלה", h1.rec.plan === "half" && h1.rec.paidUntil === "2027-06-12" && h1.rec.hist[0].plan === "half");
const m1 = applyCharge(null, c1, NOW);
check("חודשי: plan=monthly", m1.rec.plan === "monthly");
const toHalf = applyCharge(m1.rec, parseCharge({ ...HALF, chargedAt: "2026-11-12" }).c, NOW);
check("מחודשי לחבילה: המסלול של החיוב האחרון, והתאריך הגדול", toHalf.rec.plan === "half" && toHalf.rec.paidUntil === "2027-06-12");
const lateMonthly = applyCharge(toHalf.rec, parseCharge({ ...GOOD, rowId: "late", chargedAt: "2026-10-01", paidUntil: "2026-11-05" }).c, NOW);
check("חיוב חודשי ישן שמגיע באיחור אינו מחליף את המסלול", lateMonthly.rec.plan === "half");
{
  const dh = fakeDeps();
  dh.st.hash[SUB_HASH] = { "reg@x.com": JSON.stringify(h1.rec) };
  const rc = await cancelSub({ email: "reg@x.com", by: "טלי" }, dh, NOW);
  check("ביטול של חבילה: 409, ודף התשלום אינו נקרא בכלל", rc.status === 409 && rc.json.error === "half_no_cancel" && !dh.st.paid);
  const dn = fakeDeps();
  const rn = await handleCharge({ ...HALF, email: "nobody@x.com", phone: "0599999999" }, dn, NOW);
  check("חבילה של מי שאינה רשומה: 200, והמייל לרון בשם החבילה", rn.status === 200 && rn.json.plan === "half" && /^חבילת חצי שנה: /.test(dn.st.mails[0] || ""), JSON.stringify(dn.st.mails));
  const dm = fakeDeps();
  await handleCharge({ ...GOOD, email: "nobody@x.com", phone: "0599999999" }, dm, NOW);
  check("ובחודשי המייל נשאר בשם המנוי החודשי", /^מנוי חודשי: /.test(dm.st.mails[0] || ""));
}

// השער: המסלול נוסע עם המנוי, ו-cont אומר לאפליקציה מתי להציע.
CSV = "ID,F_NAME,L_NAME,CF_EMAIL,360 - FINAL  PERSONAL START,ביטלה,SOLO10WEEK\n972541234567,דנה,כהן,dana@x.com,2025-01-05 12:00,,TRUE\n972541234568,רות,לוי,ruth@x.com,2025-01-05 12:00,TRUE,TRUE\n972541234569,נועה,בר,noa@x.com," + israelDay(-3) + " 12:00,,TRUE\n972541234570,שירה,גל,shira@x.com," + israelDay(-3) + " 12:00,,\n972541234571,גלית,רז,galit@x.com,2025-01-05 12:00,,";
globalThis.fetch = gateFetch;
aiStore = {}; gstore.kv = {};
gstore.hash[SUB_HASH] = { "dana@x.com": JSON.stringify({ paidUntil: future, lastCharge: TODAY, plan: "half" }) };
g = await gate("dana@x.com");
check("מנויה בחבילה: נכנסת, ו-sub.plan=half", g.allowed === true && g.sub && g.sub.plan === "half", JSON.stringify(g));
gstore.hash[SUB_HASH] = { "dana@x.com": JSON.stringify({ paidUntil: future, lastCharge: TODAY }) };
g = await gate("dana@x.com");
check("רשומה ישנה בלי plan: sub.plan=monthly", g.sub && g.sub.plan === "monthly");
gstore.hash[SUB_HASH] = {};
g = await gate("noa@x.com");
check("סמארט באמצע התוכנית: cont עם track=smart ויום הגישה האחרון", g.allowed === true && g.cont && g.cont.track === "smart" && /^\d{4}-\d{2}-\d{2}$/.test(g.cont.end) && g.cont.end === g.photoUntil, JSON.stringify(g));
g = await gate("shira@x.com");
check("360 באמצע התוכנית: track=360", g.allowed === true && g.cont && g.cont.track === "360", JSON.stringify(g.cont));
g = await gate("dana@x.com");
check("סמארט שנגמרה: expired עם cont, כדי שהאפליקציה תציע", g.allowed === false && g.reason === "expired" && g.cont && g.cont.track === "smart" && !g.sub, JSON.stringify(g));
g = await gate("galit@x.com");
check("360 שנגמרה: expired עם track=360", g.reason === "expired" && g.cont && g.cont.track === "360");
gstore.hash[SUB_HASH] = { "dana@x.com": JSON.stringify({ paidUntil: israelDay(-1), plan: "half" }) };
g = await gate("dana@x.com");
check("חבילה שהסתיימה: expired, ו-hadSub אומר שהייתה לה חבילה", g.reason === "expired" && g.hadSub && g.hadSub.plan === "half" && !g.sub, JSON.stringify(g));
gstore.hash[SUB_HASH] = {};
g = await gate("ruth@x.com");
check("מי שביטלה אינה מקבלת cont", g.reason === "cancelled" && !g.cont);

// ===== v8.96: ביטול בקארדקום, חיוב שנכשל, והתגית לוואטסאפ =====
console.log("\nv8.96: תגיות הביטול והחיוב שנכשל\n");
const OPEN_UNTIL = "2026-12-20";
const mkSub = (extra = {}) => JSON.stringify({ paidUntil: OPEN_UNTIL, payEmail: "pay@gmail.com", phone: "972541234567", recurringId: "777", tagged: true, matched: "email", ...extra });
let e9 = fakeDeps(); e9.st.hash[SUB_HASH] = { "reg@x.com": mkSub() };
r = await handleEvent({ event: "cancelled", reason: "cardcom", email: "pay@gmail.com", recurringId: "777", paidUntil: OPEN_UNTIL }, e9, NOW, "2026-12-03");
let rec9 = JSON.parse(e9.st.hash[SUB_HASH]["reg@x.com"]);
check("ביטול בקארדקום: 200, נמצאה לפי ההוראה, ומסומנת בוטלה בקארדקום", r.status === 200 && rec9.cancelledAt === "2026-12-03" && rec9.cancelledBy === "קארדקום");
check("והגישה לא קוצרה", rec9.paidUntil === OPEN_UNTIL && subOpen(rec9, "2026-12-03"));
check("התגית לוואטסאפ נשלחה פעם אחת, עם התאריך בפורמט שלנו", e9.st.notes.length === 1 && e9.st.notes[0][1] === "cancel" && e9.st.notes[0][2] === "20.12.2026" && rec9.cancelTagged === true);
check("ושורה ביומן: בוטל בקארדקום", e9.st.logs.some((l) => l[1] === "sub_cancel"));
r = await handleEvent({ event: "cancelled", email: "pay@gmail.com", recurringId: "777" }, e9, NOW, "2026-12-03");
check("אותו ביטול שוב: dup, ואין הודעה שנייה", r.json.dup === true && e9.st.notes.length === 1);
r = await cancelSub({ email: "reg@x.com", by: "טלי" }, e9, NOW);
check("ואחריו הכפתור במסך: אין הודעה שנייה", e9.st.notes.length === 1);

e9 = fakeDeps(); e9.st.hash[SUB_HASH] = { "reg@x.com": mkSub() };
r = await cancelSub({ email: "reg@x.com", by: "טלי" }, e9, NOW);
check("ביטול מהמסך: התגית לוואטסאפ נשלחת", r.status === 200 && e9.st.notes.length === 1 && e9.st.notes[0][1] === "cancel");
r = await handleEvent({ event: "cancelled", recurringId: "777" }, e9, NOW, "2026-12-03");
check("והדיווח מקארדקום שמגיע אחריו: dup, בלי הודעה שנייה", r.json.dup === true && e9.st.notes.length === 1);

e9 = fakeDeps({ pay: { status: 502, json: { ok: false } } }); e9.st.hash[SUB_HASH] = { "reg@x.com": mkSub() };
r = await cancelSub({ email: "reg@x.com", by: "טלי" }, e9, NOW);
check("ביטול שנכשל בדף התשלום: אין הודעה אליה", r.status === 502 && !(e9.st.notes || []).length);

e9 = fakeDeps(); e9.st.hash[SUB_HASH] = { "reg@x.com": mkSub() };
r = await handleEvent({ event: "declined", status: "DECLINED", phone: "0541234567" }, e9, NOW, "2026-12-03");
rec9 = JSON.parse(e9.st.hash[SUB_HASH]["reg@x.com"]);
check("חיוב שנכשל: נמצאה לפי הטלפון, מסומן, והגישה לא זזה", r.status === 200 && rec9.declinedAt === "2026-12-03" && rec9.paidUntil === OPEN_UNTIL && !rec9.cancelledAt);
check("החלטת רון: ביום החיוב שנכשל לא נשלח לה דבר", !(e9.st.notes || []).length);
r = await handleEvent({ event: "declined", status: "DECLINED", phone: "0541234567" }, e9, NOW, "2026-12-08");
check("ניסיון חוזר של קארדקום: עדיין כלום, ותאריך הכישלון הראשון נשמר", !(e9.st.notes || []).length && JSON.parse(e9.st.hash[SUB_HASH]["reg@x.com"]).declinedAt === "2026-12-03");
await sweep(e9, "2026-12-15", NOW);
check("בתוך ימי החסד הסריקה לא שולחת", !(e9.st.notes || []).length);
await sweep(e9, "2026-12-21", NOW);
rec9 = JSON.parse(e9.st.hash[SUB_HASH]["reg@x.com"]);
check("ביום שהגישה נסגרת: הודעת חיוב שנכשל, עם התאריך", e9.st.notes.length === 1 && e9.st.notes[0][1] === "decline" && e9.st.notes[0][2] === "20.12.2026" && rec9.declineTold === true && rec9.endedAt === "2026-12-21");
await sweep(e9, "2026-12-22", NOW);
check("ולמחרת לא שוב", e9.st.notes.length === 1);
e9 = fakeDeps(); e9.st.hash[SUB_HASH] = { "reg@x.com": mkSub() };
await handleEvent({ event: "declined", recurringId: "777" }, e9, NOW, "2026-12-03");
rec9 = applyCharge(JSON.parse(e9.st.hash[SUB_HASH]["reg@x.com"]), parseCharge({ ...GOOD, rowId: "rz", chargedAt: "2026-12-05", paidUntil: "2027-01-20" }).c, NOW).rec;
check("חיוב שעבר בתוך ימי החסד: הסימון נמחק", !rec9.declinedAt && !rec9.declineTold);
e9.st.hash[SUB_HASH]["reg@x.com"] = JSON.stringify(rec9);
await sweep(e9, "2026-12-21", NOW);
check("ואין הודעה כשהגישה ממשיכה", !(e9.st.notes || []).length);
e9 = fakeDeps({ notify: "failed" }); e9.st.hash[SUB_HASH] = { "reg@x.com": mkSub({ declinedAt: "2026-12-03" }) };
await sweep(e9, "2026-12-21", NOW);
check("מניצ'ט לא ענה בסריקה: לא מסומן כנשלח, ורון מקבל מייל", !JSON.parse(e9.st.hash[SUB_HASH]["reg@x.com"]).declineTold && e9.st.mails.length >= 1);
e9 = fakeDeps(); e9.st.hash[SUB_HASH] = { "reg@x.com": mkSub({ cancelledAt: "2026-12-01" }) };
r = await handleEvent({ event: "declined", recurringId: "777" }, e9, NOW, "2026-12-03");
await sweep(e9, "2026-12-21", NOW);
check("חיוב שנכשל אצל מי שכבר ביטלה: גם כשהגישה נסגרת אין הודעה", !(e9.st.notes || []).length);
e9 = fakeDeps(); e9.st.hash[SUB_HASH] = { "reg@x.com": mkSub({ paidUntil: "2026-11-30" }) };
r = await handleEvent({ event: "cancelled", recurringId: "777" }, e9, NOW, "2026-12-03");
check("ביטול שמגיע אחרי שהגישה כבר נגמרה: נרשם, ואין הודעה 'פתוחה עד'", r.status === 200 && !(e9.st.notes || []).length);
e9 = fakeDeps(); e9.st.hash[SUB_HASH] = { "reg@x.com": mkSub({ plan: "half" }) };
r = await handleEvent({ event: "cancelled", recurringId: "777" }, e9, NOW, "2026-12-03");
check("חבילת חצי שנה: מתעלמים", r.json.ignored === "half" && !JSON.parse(e9.st.hash[SUB_HASH]["reg@x.com"]).cancelledAt);
e9 = fakeDeps(); e9.st.hash[SUB_HASH] = { "reg@x.com": mkSub() };
r = await handleEvent({ event: "cancelled", email: "nobody@x.com", phone: "0599999999" }, e9, NOW, "2026-12-03");
check("לא נמצאה: 200 ומייל לרון, ושום דבר לא השתנה", r.status === 200 && r.json.found === false && e9.st.mails.length === 1 && !JSON.parse(e9.st.hash[SUB_HASH]["reg@x.com"]).cancelledAt);
e9 = fakeDeps({ notify: "failed" }); e9.st.hash[SUB_HASH] = { "reg@x.com": mkSub() };
r = await handleEvent({ event: "cancelled", recurringId: "777" }, e9, NOW, "2026-12-03");
check("מניצ'ט לא ענה: הביטול נשמר, 200, ורון מקבל מייל", r.status === 200 && JSON.parse(e9.st.hash[SUB_HASH]["reg@x.com"]).cancelledAt && e9.st.mails.length === 1);
e9 = fakeDeps({ hsetDown: true }); e9.st.hash[SUB_HASH] = { "reg@x.com": mkSub() };
r = await handleEvent({ event: "cancelled", recurringId: "777" }, e9, NOW, "2026-12-03");
check("שמירה שנכשלה: 503 ובלי הודעה, כדי שדף התשלום ינסה שוב", r.status === 503 && !(e9.st.notes || []).length);
check("אירוע לא מוכר: 400", (await handleEvent({ event: "refund", email: "a@b.co" }, fakeDeps(), NOW)).status === 400);
check("ilDate", ilDate("2026-12-20") === "20.12.2026" && ilDate("x") === "");

// ===== v8.98: מי שביטלה אינה מקבלת את 15 ימי החסד =====
console.log("\nv8.98: ביטול נגמר ביום החיוב הבא, בלי ימי חסד\n");
check("חודש קלנדרי", addMonthIso("2026-12-03") === "2027-01-03" && addMonthIso("2026-12-31") === "2027-01-31");
check("31 בינואר עובר לסוף פברואר, גם בשנה מעוברת", addMonthIso("2027-01-31") === "2027-02-28" && addMonthIso("2028-01-31") === "2028-02-29");
const G = { lastCharge: "2026-12-03", paidUntil: "2027-01-18" };
let e10 = fakeDeps({ pay: { status: 200, json: { ok: true, paidUntil: "2027-01-18", cancelledAt: "2026-12-10" } } });
e10.st.hash[SUB_HASH] = { "reg@x.com": mkSub(G) };
r = await cancelSub({ email: "reg@x.com", by: "טלי" }, e10, NOW, "2026-12-10");
let rec10 = JSON.parse(e10.st.hash[SUB_HASH]["reg@x.com"]);
check("ביטול מהמסך: פתוחה עד יום החיוב הבא, גם כשדף התשלום שלח את ימי החסד", rec10.paidUntil === "2027-01-03" && rec10.graceUntil === "2027-01-18" && r.json.paidUntil === "2027-01-03");
check("ובהודעה לוואטסאפ: 03.01.2027", e10.st.notes.length === 1 && e10.st.notes[0][2] === "03.01.2027");
check("פתוחה ביום החיוב הבא, וסגורה למחרת", subOpen(rec10, "2027-01-03") && !subOpen(rec10, "2027-01-04"));
e10 = fakeDeps(); e10.st.hash[SUB_HASH] = { "reg@x.com": mkSub(G) };
r = await handleEvent({ event: "cancelled", reason: "cardcom", recurringId: "777", paidUntil: "2027-01-18" }, e10, NOW, "2026-12-10");
rec10 = JSON.parse(e10.st.hash[SUB_HASH]["reg@x.com"]);
check("ביטול בקארדקום: אותו דבר, ובהודעה 03.01.2027", rec10.paidUntil === "2027-01-03" && e10.st.notes[0][2] === "03.01.2027");
r = await handleEvent({ event: "declined", recurringId: "777", paidUntil: "2027-01-18" }, e10, NOW, "2026-12-12");
check("דיווח מאוחר יותר אינו מחזיר לה את ימי החסד", JSON.parse(e10.st.hash[SUB_HASH]["reg@x.com"]).paidUntil === "2027-01-03");
e10 = fakeDeps(); e10.st.hash[SUB_HASH] = { "reg@x.com": mkSub(G) };
await handleEvent({ event: "declined", recurringId: "777", paidUntil: "2027-01-18" }, e10, NOW, "2027-01-03");
check("חיוב שנכשל ולא ביטלה: 15 ימי החסד נשארים", JSON.parse(e10.st.hash[SUB_HASH]["reg@x.com"]).paidUntil === "2027-01-18");
e10 = fakeDeps(); e10.st.hash[SUB_HASH] = { "reg@x.com": mkSub(G) };
await handleEvent({ event: "declined", recurringId: "777" }, e10, NOW, "2027-01-03");
r = await handleEvent({ event: "cancelled", recurringId: "777" }, e10, NOW, "2027-01-06");
rec10 = JSON.parse(e10.st.hash[SUB_HASH]["reg@x.com"]);
check("ביטלה בתוך ימי החסד: הגישה נגמרת היום, ולא נפתחת אחורה", rec10.paidUntil === "2027-01-06" && subOpen(rec10, "2027-01-06") && !subOpen(rec10, "2027-01-07"));
const back10 = applyCharge({ ...JSON.parse(mkSub(G)), cancelledAt: "2026-12-10", paidUntil: "2027-01-03", graceUntil: "2027-01-18" }, parseCharge({ ...GOOD, rowId: "r10", chargedAt: "2027-02-01", paidUntil: "2027-03-16" }).c, NOW).rec;
check("נרשמה מחדש אחרי ביטול: תאריך חדש, והסימון יורד", back10.paidUntil === "2027-03-16" && !back10.cancelledAt && !back10.graceUntil);
{ const h = { ...G, cancelledAt: "2026-12-10", plan: "half" }; clampCancelled(h, "2026-12-10");
  const o = { paidUntil: "2027-01-18", cancelledAt: "2026-12-10" }; clampCancelled(o, "2026-12-10");
  const n = { ...G }; clampCancelled(n, "2026-12-10");
  check("לא נוגע: חבילת חצי שנה, רשומה בלי תאריך חיוב, ומי שלא ביטלה", h.paidUntil === "2027-01-18" && o.paidUntil === "2027-01-18" && n.paidUntil === "2027-01-18"); }
{ const x = { ...G, paidUntil: "2026-12-20", cancelledAt: "2027-01-10" }; clampCancelled(x, "2027-01-10");
  check("גישה שכבר נגמרה אינה נפתחת מחדש", x.paidUntil === "2026-12-20"); }

// ===== v8.99: הפסקה מהאפליקציה, ויומן מלא =====
console.log("\nv8.99: הפסקת המנוי מהאפליקציה, ויומן עם מי ואיך\n");
const fullLog = (dd) => { dd.st.full = []; dd.log = async (em, e) => { dd.st.full.push([em, e]); }; return dd; };
const mk99 = (opt = {}) => { const dd = fullLog(fakeDeps({ pay: { status: 200, json: { ok: true, paidUntil: "2027-01-18", cancelledAt: "2026-12-10" } }, ...opt })); dd.st.hash[SUB_HASH] = { "reg@x.com": mkSub(G) }; dd.deviceOk = async (em, dev) => em === "reg@x.com" && dev === "dev-1"; return dd; };
let e11 = mk99();
r = await selfCancel({ email: "Reg@X.com", device: "dev-2", attempt: 1 }, e11, NOW, "2026-12-10");
check("מכשיר שלא נכנס עם המייל שלה: 403, ושום דבר לא בוטל", r.status === 403 && !e11.st.paid && !JSON.parse(e11.st.hash[SUB_HASH]["reg@x.com"]).cancelledAt);
check("בלי מכשיר בכלל: 400", (await selfCancel({ email: "reg@x.com", device: "" }, e11, NOW)).status === 400);
r = await selfCancel({ email: "Reg@X.com", device: "dev-1", attempt: 1 }, e11, NOW, "2026-12-10");
let rec11 = JSON.parse(e11.st.hash[SUB_HASH]["reg@x.com"]);
check("מהמכשיר שלה: בוטל, פתוחה עד יום החיוב הבא", r.status === 200 && rec11.paidUntil === "2027-01-03" && rec11.cancelSrc === "app" && rec11.cancelledBy === "היא עצמה");
check("אותו ביטול של המסך: דף התשלום נקרא, וההודעה לוואטסאפ יצאה", e11.st.paid && e11.st.paid.action === "cancel" && e11.st.notes.length === 1);
const L11 = e11.st.full.map((x) => x[1]);
check("ביומן: 'היא עצמה', מהאפליקציה, ועד מתי", L11.some((e) => e.field === "sub_cancel" && e.src === "app" && e.by === "היא עצמה" && e.to === "2027-01-03"));
check("וביומן: ההודעה בוואטסאפ נשלחה, מאת 'מערכת'", L11.some((e) => e.field === "sub_tell" && e.kind === "cancel" && e.res === "ok" && e.by === "מערכת"));
let e12 = mk99({ notify: "not_found" });
await cancelSub({ email: "reg@x.com", by: "טלי", src: "admin" }, e12, NOW, "2026-12-10");
check("ביטול מהמסך: מקור 'admin', והשם של הפקידה", JSON.parse(e12.st.hash[SUB_HASH]["reg@x.com"]).cancelSrc === "admin" && e12.st.full.some((x) => x[1].field === "sub_cancel" && x[1].src === "admin" && !x[1].by));
check("הודעה שלא יצאה נרשמת עם הסיבה", e12.st.full.some((x) => x[1].field === "sub_tell" && x[1].res === "not_found"));
let e13 = mk99({ payThrow: true });
r = await selfCancel({ email: "reg@x.com", device: "dev-1", attempt: 1 }, e13, NOW, "2026-12-10");
check("ניסיון ראשון שנכשל: 502, ושורה ביומן, ובלי מייל לרון", r.status === 502 && e13.st.full.some((x) => x[1].field === "sub_selffail" && x[1].by === "היא עצמה") && e13.st.mails.length === 0);
check("ושום דבר לא בוטל", !JSON.parse(e13.st.hash[SUB_HASH]["reg@x.com"]).cancelledAt);
r = await selfCancel({ email: "reg@x.com", device: "dev-1", attempt: 2 }, e13, NOW, "2026-12-10");
check("ניסיון שני שנכשל: מייל לרון", r.status === 502 && e13.st.mails.length === 1 && /נכשלה פעמיים/.test(e13.st.mails[0]));
let e14 = mk99(); e14.st.hash[SUB_HASH] = { "reg@x.com": mkSub({ ...G, plan: "half" }) };
r = await selfCancel({ email: "reg@x.com", device: "dev-1", attempt: 1 }, e14, NOW, "2026-12-10");
check("חבילת חצי שנה אינה מתבטלת מהאפליקציה", r.status === 409 && !e14.st.paid);
let e15 = mk99(); e15.st.hash[SUB_HASH] = { "reg@x.com": mkSub({ ...G, cancelledAt: "2026-12-05", cancelTagged: true }) };
await handleEvent({ event: "cancelled", email: "reg@x.com", recurringId: "777" }, e15, NOW, "2026-12-10");
check("ביטול בקארדקום של מי שכבר בוטלה: לא נרשם פעמיים", !e15.st.full.length);
let e16 = fullLog(fakeDeps());
await handleCharge({ ...GOOD, email: "reg@x.com" }, e16, NOW);
check("חיוב ראשון ביומן: עם החיוב הבא", e16.st.full.some((x) => x[1].field === "sub" && Number(x[1].n) === 1 && x[1].next === "2026-11-12"));


// ===== v9.08: מהביקורת שלפני העלייה למיין =====
console.log("\nv9.08: חיוב באמצע ביטול, חבילה עם הוראה פתוחה, מונה החבילה\n");
{
  // חיוב שנכנס בזמן שהשרת מחכה לדף התשלום אינו נמחק בכתיבה שאחרי ההמתנה
  const dr = fullLog(fakeDeps());
  dr.st.hash[SUB_HASH] = { "reg@x.com": mkSub(G) };
  dr.pay = async () => {
    const cur = JSON.parse(dr.st.hash[SUB_HASH]["reg@x.com"]);
    cur.lastCharge = "2027-01-03"; cur.paidUntil = "2027-02-18"; cur.n = 9;
    dr.st.hash[SUB_HASH]["reg@x.com"] = JSON.stringify(cur);
    return { status: 200, json: { ok: true, paidUntil: "2027-01-18", cancelledAt: "2027-01-05" } };
  };
  const rr = await cancelSub({ email: "reg@x.com", by: "טלי" }, dr, NOW, "2027-01-05");
  const after = JSON.parse(dr.st.hash[SUB_HASH]["reg@x.com"]);
  check("חיוב שנכנס באמצע ביטול נשמר (החיוב האחרון והמונה)", rr.status === 200 && after.lastCharge === "2027-01-03" && after.n === 9, JSON.stringify(after));
  check("והביטול נרשם עליו", after.cancelledAt === "2027-01-05");
}
{
  // ביטול בלי cancelledAt מדף התשלום: היום בישראל שהועבר, ולא היום ב-UTC
  const dc = fullLog(fakeDeps({ pay: { status: 200, json: { ok: true } } }));
  dc.st.hash[SUB_HASH] = { "reg@x.com": mkSub(G) };
  await cancelSub({ email: "reg@x.com", by: "טלי" }, dc, "2026-12-09T22:30:00.000Z", "2026-12-10");
  check("בלי cancelledAt: היום בישראל", JSON.parse(dc.st.hash[SUB_HASH]["reg@x.com"]).cancelledAt === "2026-12-10");
}
{
  // חבילת חצי שנה עם הוראה חודשית פתוחה: מהמסך נעצרת ההוראה, מהאפליקציה לא
  const half = { ...G, plan: "half", recurringId: "777" };
  const dh2 = fullLog(fakeDeps());
  dh2.st.hash[SUB_HASH] = { "reg@x.com": mkSub(half) };
  let rh = await cancelSub({ email: "reg@x.com", by: "טלי", src: "app" }, dh2, NOW, "2026-12-10");
  check("חבילה מהאפליקציה: 409, ודף התשלום לא נשאל", rh.status === 409 && !dh2.st.paid);
  rh = await cancelSub({ email: "reg@x.com", by: "טלי" }, dh2, NOW, "2026-12-10");
  const hrec = JSON.parse(dh2.st.hash[SUB_HASH]["reg@x.com"]);
  check("חבילה מהמסך: ההוראה נעצרת", rh.status === 200 && rh.json.order === true && hrec.orderStoppedAt === "2026-12-10" && hrec.orderStoppedBy === "טלי");
  check("והחבילה עצמה לא נוגעה: בלי ביטול, בלי קיצור, בלי וואטסאפ", !hrec.cancelledAt && hrec.paidUntil === G.paidUntil && !(dh2.st.notes || []).length);
  rh = await cancelSub({ email: "reg@x.com", by: "טלי" }, dh2, NOW, "2026-12-11");
  check("ופעם שנייה: 409", rh.status === 409);
  const dh3 = fullLog(fakeDeps());
  dh3.st.hash[SUB_HASH] = { "reg@x.com": mkSub({ ...G, plan: "half", recurringId: "" }) };
  rh = await cancelSub({ email: "reg@x.com", by: "טלי" }, dh3, NOW, "2026-12-10");
  check("חבילה בלי הוראה: 409", rh.status === 409 && !dh3.st.paid);
}
{
  // מונה הצילומים של החבילה מתחלף בכל חודש
  const hr = { plan: "half", lastCharge: "2026-12-03", paidUntil: "2027-06-18" };
  const k1 = subPhotoKey("a@x.com", hr, "2026-12-20");
  const k2 = subPhotoKey("a@x.com", hr, "2027-01-02");
  const k3 = subPhotoKey("a@x.com", hr, "2027-01-03");
  const k4 = subPhotoKey("a@x.com", hr, "2027-03-10");
  check("חבילה: אותו חודש, אותו מונה", k1 === k2);
  check("חבילה: חודש חדש, מונה חדש", k2 !== k3 && k3 !== k4);
  const mr = { lastCharge: "2026-12-03", paidUntil: "2027-01-18" };
  check("מנוי חודשי: המונה לפי החיוב, כמו קודם", subPhotoKey("a@x.com", mr, "2026-12-20") === subPhotoKey("a@x.com", mr, "2027-01-10"));
}
{
  // חיוב ראשון: tagged נכתב באותה כתיבה, בלי כתיבה שנייה
  const dt = fakeDeps(); let hsets = 0;
  const orig = dt.cmd; dt.cmd = async (a) => { if (a[0] === "HSET") hsets++; return orig(a); };
  await handleCharge({ ...GOOD, email: "reg@x.com" }, dt, NOW);
  check("חיוב ראשון: כתיבה אחת, ו-tagged בפנים", hsets === 1 && JSON.parse(dt.st.hash[SUB_HASH]["reg@x.com"]).tagged === true, String(hsets));
}

{
  // v9.14: חבילת חצי שנה לפני שהקודמת נגמרה מתחילה מסוף הקודמת
  const H1 = parseCharge({ ...GOOD, product: "half-299", rowId: "h1", chargedAt: "2026-12-07", paidUntil: "2027-06-07" }).c;
  const h1 = applyCharge(null, H1, NOW).rec;
  check("חבילה ראשונה: התאריך מדף התשלום", h1.paidUntil === "2027-06-07");
  const H2 = parseCharge({ ...GOOD, product: "half-299", rowId: "h2", chargedAt: "2027-05-20", paidUntil: "2027-11-20" }).c;
  const h2 = applyCharge(h1, H2, NOW).rec;
  check("חבילה שנייה לפני הסוף: מסוף הקודמת ועוד שישה חודשים", h2.paidUntil === "2027-12-07", h2.paidUntil);
  check("וההיסטוריה רושמת את התאריך המוארך", h2.hist[0].until === "2027-12-07");
  const H3 = parseCharge({ ...GOOD, product: "half-299", rowId: "h3", chargedAt: "2027-06-07", paidUntil: "2027-12-07" }).c;
  check("ביום האחרון עצמו: עדיין מסוף הקודמת", applyCharge(h1, H3, NOW).rec.paidUntil === "2027-12-07");
  const H4 = parseCharge({ ...GOOD, product: "half-299", rowId: "h4", chargedAt: "2027-06-20", paidUntil: "2027-12-20" }).c;
  check("אחרי שהקודמת נגמרה: מיום הקנייה, כמו קודם", applyCharge(h1, H4, NOW).rec.paidUntil === "2027-12-20");
  const M1 = parseCharge({ ...GOOD, rowId: "m1", chargedAt: "2026-12-01", paidUntil: "2027-01-16" }).c;
  const m1 = applyCharge(null, M1, NOW).rec;
  const H5 = parseCharge({ ...GOOD, product: "half-299", rowId: "h5", chargedAt: "2026-12-10", paidUntil: "2027-06-10" }).c;
  check("חבילה על מנוי חודשי: לא משתנה, מיום הקנייה", applyCharge(m1, H5, NOW).rec.paidUntil === "2027-06-10");
  const M2 = parseCharge({ ...GOOD, rowId: "m2", chargedAt: "2027-01-01", paidUntil: "2027-02-16" }).c;
  check("חיוב חודשי על חבילה פתוחה: לא מאריך שישה חודשים", applyCharge(h1, M2, NOW).rec.paidUntil === "2027-06-07");
  const h2b = applyCharge(h2, H2, NOW);
  check("אותה קנייה פעמיים: לא מאריכה פעם שנייה", h2b.dup && h2b.rec.paidUntil === "2027-12-07");
}

{
  // v9.17: "מנוי - חיוב הבא" בכל חיוב חודשי, ריקון בביטול ובחיוב שנכשל, וסוף חדש בחבילה שנייה
  let f = fakeDeps();
  await handleCharge({ ...GOOD, email: "reg@x.com", chargedAt: "2026-12-08", paidUntil: "2027-01-23", rowId: "n1" }, f, NOW);
  check("v9.17: חיוב חודשי כותב חיוב הבא, ו-v9.21 בקנייה הראשונה גם גישה עד", JSON.stringify(f.st.fields) === JSON.stringify([["972541234567", { next: "08.01.2027", until: "23.01.2027" }]]), JSON.stringify(f.st.fields));
  await handleCharge({ ...GOOD, email: "reg@x.com", chargedAt: "2027-01-08", paidUntil: "2027-02-23", rowId: "n2" }, f, NOW);
  check("v9.17: והחיוב השני מעדכן אותו", f.st.fields.length === 2 && f.st.fields[1][1].next === "08.02.2027", JSON.stringify(f.st.fields));
  await handleCharge({ ...GOOD, email: "reg@x.com", chargedAt: "2026-12-20", paidUntil: "2027-02-04", rowId: "n0" }, f, NOW);
  check("v9.17: חיוב ישן שמגיע באיחור אינו כותב", f.st.fields.length === 2);
  await handleCharge({ ...GOOD, email: "reg@x.com", chargedAt: "2027-01-08", paidUntil: "2027-02-23", rowId: "n2" }, f, NOW);
  check("v9.17: אותו חיוב פעמיים אינו כותב שוב", f.st.fields.length === 2);
  const g = fakeDeps();
  await handleCharge({ ...GOOD, email: "nobody@x.com", phone: "0599999999", rowId: "n3" }, g, NOW);
  check("v9.17: מי שאינה אצלנו: לא נוגעים במניצ'ט", !g.st.fields);
  // ביטול מהמסך
  const c = fakeDeps();
  await handleCharge({ ...GOOD, email: "reg@x.com", rowId: "c1" }, c, NOW);
  await cancelSub({ email: "reg@x.com", by: "טלי" }, c, NOW, "2026-10-20");
  check("v9.17: ביטול מרוקן את חיוב הבא", c.st.fields.length === 2 && c.st.fields[1][1].next === null, JSON.stringify(c.st.fields));
  // ביטול שנכשל בדף התשלום: לא נוגעים
  const c2 = fakeDeps({ pay: { status: 502, json: { ok: false } } });
  await handleCharge({ ...GOOD, email: "reg@x.com", rowId: "c2" }, c2, NOW);
  await cancelSub({ email: "reg@x.com", by: "טלי" }, c2, NOW, "2026-10-20");
  check("v9.17: ביטול שנכשל אינו מרוקן", c2.st.fields.length === 1);
  // ביטול ושנכשל מקארדקום
  for (const ev of ["cancelled", "declined"]) {
    const e = fakeDeps();
    await handleCharge({ ...GOOD, email: "reg@x.com", rowId: "e-" + ev, recurringId: 555 }, e, NOW);
    await handleEvent({ event: ev, email: "reg@x.com", recurringId: "555" }, e, NOW, "2026-10-20");
    check("v9.17: " + ev + " מקארדקום מרוקן את חיוב הבא", e.st.fields.length === 2 && e.st.fields[1][1].next === null, JSON.stringify(e.st.fields));
  }
  // תקלה במניצ'ט: החיוב נשמר, ומייל לרון
  const bad = fakeDeps({ fields: "failed" });
  r = await handleCharge({ ...GOOD, email: "reg@x.com", rowId: "b1" }, bad, NOW);
  check("v9.17: תקלה במניצ'ט אינה מכשילה את החיוב", r.status === 200 && !!bad.st.hash[SUB_HASH]["reg@x.com"]);
  check("v9.17: ורון מקבל מייל", bad.st.mails.some((m) => m.includes("מנוי - חיוב הבא")), JSON.stringify(bad.st.mails));
  // חבילה: ראשונה אינה כותבת (דף התשלום כותב), שנייה שהוארכה כותבת את הסוף החדש
  const h = fakeDeps();
  await handleCharge({ ...GOOD, email: "reg@x.com", product: "half-299", rowId: "hh1", chargedAt: "2026-12-07", paidUntil: "2027-06-07" }, h, NOW);
  check("v9.21: חבילה ראשונה כותבת גישה עד, ולא חיוב הבא", JSON.stringify(h.st.fields) === JSON.stringify([["972541234567", { until: "07.06.2027" }]]), JSON.stringify(h.st.fields));
  await handleCharge({ ...GOOD, email: "reg@x.com", product: "half-299", rowId: "hh2", chargedAt: "2027-05-20", paidUntil: "2027-11-20" }, h, NOW);
  check("v9.21: חבילה שנייה כותבת את הסוף שהוארך מסוף הקודמת", h.st.fields.length === 2 && h.st.fields[1][1].until === "07.12.2027", JSON.stringify(h.st.fields));
}

// ===== v9.21: המנוי מתחיל בסוף התוכנית =====
console.log("\nv9.21: מנוי שנקנה לפני סוף התוכנית מתחיל ממנו\n");
{
  const { shiftDays, shifted, addDaysIso, SHIFT_MAX } = await import("../api/_sub.js");
  check("ימים שנשארו: 13.12 פחות 07.12 הם 6", shiftDays("2026-12-13", "2026-12-07") === 6);
  check("סוף שכבר עבר: 0", shiftDays("2026-12-01", "2026-12-07") === 0);
  check("בלי תאריך: 0", shiftDays("", "2026-12-07") === 0 && shiftDays("nf:x", "2026-12-07") === 0);
  check("תקרה של 120", shiftDays("2028-01-01", "2026-12-07") === SHIFT_MAX);
  check("מעבר חודש ושנה", addDaysIso("2027-12-30", 5) === "2028-01-04" && shifted("2027-06-07", { shift: 6 }) === "2027-06-13");
  check("רשומה בלי shift לא זזה", shifted("2027-06-07", {}) === "2027-06-07");
  const mk = (end) => { const x = fakeDeps(); x.accessEnd = async () => end; return x; };
  // חבילה: 4 הקונות האמיתיות
  for (const [bought, until, days] of [["2026-12-07", "2027-06-07", 6], ["2026-12-08", "2027-06-08", 5], ["2026-12-09", "2027-06-09", 4]]) {
    const x = mk("2026-12-13");
    const out = await handleCharge({ ...GOOD, email: "reg@x.com", product: "half-299", rowId: "s" + bought, chargedAt: bought, paidUntil: until, recurringId: "" }, x, NOW);
    const rec = JSON.parse(x.st.hash[SUB_HASH]["reg@x.com"]);
    check("חבילה שנקנתה ב-" + bought + ": פתוחה עד 13.06.2027, נוספו " + days, out.json.paidUntil === "2027-06-13" && rec.shift === days, JSON.stringify([out.json.paidUntil, rec.shift]));
    check("ושורה ביומן sub_shift", x.st.logs.some((l) => l[1] === "sub_shift"));
    check("ומניצ'ט מקבל את התאריך עם הימים", x.st.fields[0][1].until === "13.06.2027");
  }
  // אחרי סוף התוכנית: כלום לא זז
  let x = mk("2026-12-01");
  let out = await handleCharge({ ...GOOD, email: "reg@x.com", rowId: "late", chargedAt: "2026-12-07", paidUntil: "2027-01-22" }, x, NOW);
  check("קנתה אחרי סוף התוכנית: בלי הזזה ובלי שורה ביומן", out.json.paidUntil === "2027-01-22" && !x.st.logs.some((l) => l[1] === "sub_shift"));
  // אין מקור לסוף התוכנית, או שהוא נופל
  x = fakeDeps(); x.accessEnd = async () => { throw new Error("down"); };
  out = await handleCharge({ ...GOOD, email: "reg@x.com", rowId: "dn", chargedAt: "2026-12-07", paidUntil: "2027-01-22" }, x, NOW);
  check("תקלה בקריאת סוף התוכנית: החיוב נשמר כמו קודם", out.status === 200 && out.json.paidUntil === "2027-01-22");
  // מי שלא נמצאה אצלנו: לא שואלים
  x = fakeDeps(); let asked = 0; x.accessEnd = async () => { asked++; return "2026-12-13"; };
  out = await handleCharge({ ...GOOD, email: "nobody@x.com", phone: "0599999999", rowId: "nb", chargedAt: "2026-12-07", paidUntil: "2027-01-22" }, x, NOW);
  check("מי שאינה רשומה: בלי הזזה", asked === 0 && out.json.paidUntil === "2027-01-22");
  // מנוי חודשי: קנייה, חיוב שני, ביטול
  x = mk("2026-12-13");
  await handleCharge({ ...GOOD, email: "reg@x.com", rowId: "m1", chargedAt: "2026-12-07", paidUntil: "2027-01-22", recurringId: 777 }, x, NOW);
  let rec = JSON.parse(x.st.hash[SUB_HASH]["reg@x.com"]);
  check("מנוי חודשי: נוספו 6 ימים לסוף הגישה", rec.paidUntil === "2027-01-28" && rec.shift === 6, rec.paidUntil);
  check("ויום החיוב הבא לא זז", x.st.fields[0][1].next === "07.01.2027", JSON.stringify(x.st.fields));
  await handleCharge({ ...GOOD, email: "reg@x.com", rowId: "m2", chargedAt: "2027-01-07", paidUntil: "2027-02-22", recurringId: 777 }, x, NOW);
  rec = JSON.parse(x.st.hash[SUB_HASH]["reg@x.com"]);
  check("חיוב שני: הימים נשמרים ולא נספרים שוב", rec.paidUntil === "2027-02-28" && rec.shift === 6, rec.paidUntil);
  check("ושורת sub_shift אחת בלבד", x.st.logs.filter((l) => l[1] === "sub_shift").length === 1);
  await cancelSub({ email: "reg@x.com", by: "טלי" }, Object.assign(x, { pay: async () => ({ status: 200, json: { ok: true, paidUntil: "2027-02-22" } }) }), NOW, "2027-01-20");
  rec = JSON.parse(x.st.hash[SUB_HASH]["reg@x.com"]);
  check("ביטול: פתוחה עד יום החיוב הבא ועוד הימים", rec.paidUntil === "2027-02-13", rec.paidUntil);
  // ביטול מקארדקום
  x = mk("2026-12-13");
  await handleCharge({ ...GOOD, email: "reg@x.com", rowId: "k1", chargedAt: "2026-12-07", paidUntil: "2027-01-22", recurringId: 888 }, x, NOW);
  await handleEvent({ event: "cancelled", email: "reg@x.com", recurringId: "888", paidUntil: "2027-01-22" }, x, NOW, "2026-12-20");
  rec = JSON.parse(x.st.hash[SUB_HASH]["reg@x.com"]);
  check("ביטול בקארדקום: 07.01 ועוד 6 ימים", rec.paidUntil === "2027-01-13", rec.paidUntil);
  // חיוב שנכשל: 15 ימי החסד ועוד הימים
  x = mk("2026-12-13");
  await handleCharge({ ...GOOD, email: "reg@x.com", rowId: "d1", chargedAt: "2026-12-07", paidUntil: "2027-01-22", recurringId: 999 }, x, NOW);
  await handleEvent({ event: "declined", email: "reg@x.com", recurringId: "999", paidUntil: "2027-01-22" }, x, NOW, "2027-01-08");
  rec = JSON.parse(x.st.hash[SUB_HASH]["reg@x.com"]);
  check("חיוב שנכשל: ימי החסד נשמרים, ועוד הימים", rec.paidUntil === "2027-01-28", rec.paidUntil);
  // קנייה מחדש אחרי שהמנוי הקודם נגמר: נספר מחדש
  x = mk("2026-12-13");
  await handleCharge({ ...GOOD, email: "reg@x.com", rowId: "o1", chargedAt: "2026-12-07", paidUntil: "2027-01-22", recurringId: 1 }, x, NOW);
  x.accessEnd = async () => "2026-12-13";
  await handleCharge({ ...GOOD, email: "reg@x.com", rowId: "first-o2", chargedAt: "2027-03-01", paidUntil: "2027-04-16", recurringId: "" }, x, NOW);
  rec = JSON.parse(x.st.hash[SUB_HASH]["reg@x.com"]);
  check("קנייה חדשה אחרי שהמנוי נגמר: בלי הימים הישנים", rec.paidUntil === "2027-04-16" && !rec.shift, JSON.stringify([rec.paidUntil, rec.shift]));
}

console.log(`\n${pass} עברו, ${fail} נכשלו\n`);
process.exit(fail ? 1 : 0);
