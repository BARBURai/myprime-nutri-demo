// שכבה 3 למסך הניהול. דפדפן אמיתי, בלי רשת חיצונית.
//
//   npm --prefix qa/e2e install && node qa/e2e/admin.mjs
//
// למה היא קיימת: 271 הבדיקות של qa/admin-check.mjs קוראות את הקוד ומריצות את
// השרת, ואף אחת מהן לא פותחת דפדפן. לכן שגיאת ריצה במסך הזה אינה נתפסת בשום
// מקום. תפריט "פעולות מהירות" זרק "jumpTo is not defined" בכל בחירה מ-v5.70 ועד
// v6.32, בשקט מוחלט, ורון גילה את זה בטלפון שלו. זו בדיוק הצורה של v5.20.
//
// הכלל: כל בדיקה כאן נופלת על כל שגיאת JavaScript, גם אם מה שהיא בדקה עבד.

import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { chromium } from "playwright-core";

const BROWSER = process.env.QA_CHROMIUM || "/opt/pw-browsers/chromium";
const HTML = readFileSync(new URL("../../public/admin.html", import.meta.url), "utf8");
const TODAY = "2026-08-27";

const server = createServer((req, res) => {
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(HTML);
});
await new Promise((r) => server.listen(0, r));
const BASE = "http://127.0.0.1:" + server.address().port + "/admin.html";

// שתי נשים, כדי שיהיה מה לסנן ומה לחפש. אחת מהן נושאת כתובת מייל שיש בה ספרות,
// והשנייה מספר טלפון בקידומת 050-66, וזה בדיוק הצירוף שהחזיר 11 תוצאות ב-v6.28.
const WOMEN = [
  {
    email: "lior5066@gmail.com", first: "אורלי", last: "לוי", phone: "972501111111",
    group: "א", start: "2026-08-16", until: "2026-11-24", sheetEnd: "2026-11-24",
    newApp: true, cancelled: false, glow: false, sheetGlow: false, solo: 0,
    months: 3, expired: false, notes: 0, log: [], needsGroup: false,
  },
  {
    email: "ronit@test.com", first: "רונית", last: "כהן", phone: "972506612345",
    group: "ב", start: "2026-08-09", until: "2026-11-17", sheetEnd: "2026-11-17",
    newApp: true, cancelled: false, glow: false, sheetGlow: false, solo: 6,
    months: 3, expired: false, notes: 0, log: [], needsGroup: false,
  },
  // שתי נשים בלי אות קבוצה במחזור הנוכחי, אחת באפליקציה החדשה ואחת בקג'אבי.
  // זה מה שמבדיל בין אריח שמסנן לאריח שאינו מסנן.
  {
    email: "hadas@test.com", first: "הדס", last: "קהלני", phone: "972503333333",
    group: "", start: "2026-08-23", until: "2026-12-01", sheetEnd: "2026-12-01",
    newApp: true, cancelled: false, glow: false, sheetGlow: false, solo: 0,
    months: 3, expired: false, notes: 0, log: [], needsGroup: true,
  },
  {
    email: "kajabi@test.com", first: "עדי", last: "מזרחי", phone: "972504444444",
    group: "", start: "2026-08-23", until: "2026-12-01", sheetEnd: "2026-12-01",
    newApp: false, cancelled: false, glow: false, sheetGlow: false, solo: 0,
    months: 3, expired: false, notes: 0, log: [], needsGroup: true,
  },
  // אישה אחת על שתי שורות בגיליון, ושתי נשים שחולקות טלפון. שני המקרים באותה
  // רשימה, כי אריח שסופר תמיד נראה בדיוק כמו אריח שאינו סופר אף פעם.
  {
    email: "dup@test.com", first: "מיכל", last: "לוי", phone: "972505555555",
    group: "ג", start: "2026-09-13", sheetStart: "2026-09-13", until: "2026-12-22", sheetEnd: "2026-12-22",
    newApp: true, cancelled: false, glow: false, sheetGlow: false, solo: 0,
    months: 3, expired: false, notes: 0, log: [], needsGroup: false,
    dupRows: 2, dupStarts: ["2026-06-14", "2026-09-13"], dupPhone: null,
  },
  {
    email: "twin-a@test.com", first: "תמר", last: "שדה", phone: "972507777777",
    group: "א", start: "2026-08-16", sheetStart: "2026-08-16", until: "2026-11-24", sheetEnd: "2026-11-24",
    newApp: true, cancelled: false, glow: false, sheetGlow: false, solo: 0,
    months: 3, expired: false, notes: 0, log: [], needsGroup: false,
    dupRows: 0, dupStarts: null, dupPhone: ["twin-b@test.com"],
  },
  {
    email: "twin-b@test.com", first: "תמר", last: "שדה", phone: "972507777777",
    group: "ב", start: "2026-08-23", sheetStart: "2026-08-23", until: "2026-12-01", sheetEnd: "2026-12-01",
    newApp: true, cancelled: false, glow: false, sheetGlow: false, solo: 0,
    months: 3, expired: false, notes: 0, log: [], needsGroup: false,
    dupRows: 0, dupStarts: null, dupPhone: ["twin-a@test.com"],
  },
];
// שורה בגיליון שיש בה טלפון ואין בה מייל, וספירת הערות שגדולה ממה שיש ברשימה:
// שלוש מתוך החמש שייכות לאישה שאינה ברשימה בכלל, וזה בדיוק הפער שהאריח החמיץ.
// שתי שורות בלי מייל, אחת מסומנת באפליקציה החדשה ואחת לא. זה מה שמבדיל בין
// אריח שמסנן לאריח שאינו מסנן, וזה מה שרון ראה: עשר נשים שכולן בקג'אבי.
const NOEMAIL = [
  { phone: "972502222222", first: "נילי", last: "לביא", group: "ב", start: "2026-08-16", end: "2026-11-24", months: 3, solo: 0, cancelled: false, sheetNewApp: true },
  { phone: "972508888888", first: "אתי", last: "רון", group: "א", start: "2026-08-16", end: "2026-11-24", months: 3, solo: 0, cancelled: false, sheetNewApp: false },
];
const DATA = { ok: true, today: TODAY, me: "רון", owner: true, version: "test", women: WOMEN, headers: {}, skipped: {}, rawHeaders: [],
  noEmail: NOEMAIL, notesTotal: 5, notesOff: 3 };

const DEVICES = [
  { name: "טלפון", viewport: { width: 390, height: 664 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1" },
  { name: "מחשב", viewport: { width: 1280, height: 900 } },
];

const results = [];
const record = (device, name, ok, detail, skip) => {
  results.push({ device, name, ok, detail, skip });
  console.log(`${skip ? "מדולג" : ok ? "עובר " : "נכשל "} | ${device} | ${name}${detail ? `\n        ${detail}` : ""}`);
};

// `patch` נותן לתרחיש לשנות את הנתונים שהמסך מקבל, בלי לגעת בשאר התרחישים.
// v8.56: הכלים עברו לתפריט ☰, ו"חסרות קבוצה" מאחורי "לטיפול". פותחים לפני שלוחצים.
async function menu(page) { if (!(await page.locator(".menu").count())) { await page.locator("[data-menu]").click(); await page.waitForTimeout(200); } }
async function work(page) { if (!(await page.locator("[data-m]").count())) { await page.locator("[data-work]").click(); await page.waitForTimeout(200); } }

async function open(browser, device, patch) {
  const DATA0 = patch ? patch(JSON.parse(JSON.stringify(DATA))) : DATA;
  const ctx = await browser.newContext({ ...device, locale: "he-IL", timezoneId: "Asia/Jerusalem" });
  const posts = [];
  const usageCalls = [];
  const payCalls = [];
  const pingCalls = [];
  await ctx.route("**/api/**", (route) => {
    const url = route.request().url();
    const json = (b) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(b) });
    if (route.request().method() === "POST") {
      let b = {};
      try { b = JSON.parse(route.request().postData() || "{}"); } catch (e) { b = {}; }
      posts.push(b);
      // בקשת ניסוח מקבלת תשובה כמו מהשרת. בלי זה אי אפשר לבדוק את המסך שמציג אותה,
      // והבדיקה הייתה נעצרת על תיבה ריקה בלי לדעת אם זה המסך או ה-mock.
      if (b && b.mcImport) return json({ ok: true, imported: 2485, keptMc: 0, total: 2485 });
      // התראת ניסיון, v8.62: מעל 2,000 תווים כמו השרת, "ארוכה מדי".
      // v8.81: הודעה לכל המשתתפות. ספירה, ואז שליחה עם המספר שהוצג.
      if (b && b.announce) return json(!b.send ? { ok: true, preview: true, women: 12, devices: 15 } : b.expect === 15 ? { ok: true, sent: 14, failed: 0, gone: 1, women: 12, devices: 15 } : { ok: false, error: "changed" });
      if (b && b.testPush) return json(String(b.text || "").length > 2000 ? { ok: false, error: "too_long" } : b.email === "none@test.com" ? { ok: false, error: "no_devices" } : { ok: true, sent: 2 });
      if (b && b.draftFor) return json({ ok: true, answer: "תשובה מנוסחת לבדיקה", based: "kb", why: "לפי הבריף" });
      return json({ ok: true });
    }
    // תור המענה מצפה ל-`all`, ולא ל-`notes`/`replies` של אישה אחת. בלי ההבחנה הזאת
    // QUEUE נשאר undefined והמסך נופל על Object.keys, כלומר הבדיקה נכשלת על המוק.
    if (url.includes("notes=all")) return json({ ok: true, all: DATA0.__queue || {} });
    if (url.includes("notes=")) return json({ ok: true, notes: [], replies: [] });
    if (url.includes("bank=1")) return json({ ok: true, bank: [] });
    if (url.includes("mc=")) return json({ ok: true, found: false });
    // נתוני השימוש של אישה אחת, v7.53. `__usage` הוא מה שהשרת מחזיר, ו-`__usageFail`
    // מדמה תקלה. כל בקשה נספרת, כדי לבדוק שטעינה מחדש של הרשימה אינה מושכת שוב.
    if (url.includes("usage=")) {
      usageCalls.push(decodeURIComponent(url.split("usage=")[1].split("&")[0]));
      if (DATA0.__usageFail) return json({ ok: false, error: "usage_failed" });
      return json({ ok: true, usage: (DATA0.__usage || {})[usageCalls[usageCalls.length - 1]] || null, hist: (DATA0.__hist || {})[usageCalls[usageCalls.length - 1]] || [] });
    }
    // לשונית "תשלומים", v8.65. `__pay` הוא מה שהשרת מחזיר, ו-`__payDelay` מעכב כדי לראות את הטעינה.
    if (url.includes("payments=")) {
      payCalls.push(url);
      const year = url.includes("year=1");
      const body = (year ? DATA0.__payYear : DATA0.__pay) || { ok: true, days: year ? 365 : 120, transactions: [] };
      if (year && DATA0.__payYearDelay) return new Promise((r) => setTimeout(r, DATA0.__payYearDelay)).then(() => json(body));
      if (DATA0.__payDelay) return new Promise((r) => setTimeout(r, DATA0.__payDelay)).then(() => json(body));
      return json(body);
    }
    // לשונית "פניות", v9.50. `__pings` הוא מה שהשרת מחזיר, ו-`__pingDelay` מעכב כדי לראות את הטעינה.
    if (url.includes("pings=")) {
      pingCalls.push(url);
      const body = DATA0.__pings || { ok: true, pings: [] };
      if (DATA0.__pingDelay) return new Promise((r) => setTimeout(r, DATA0.__pingDelay)).then(() => json(body));
      return json(body);
    }
    if (url.includes("codes=1")) return json({ ok: true, codes: [] });
    // שורת המצב של מניצ'ט, v7.66.
    if (url.includes("mcstatus=")) return json(DATA0.__mc || { ok: false });
    return json(DATA0);
  });
  await ctx.addInitScript(() => {
    localStorage.setItem("mp_admin_key", "k");
    localStorage.setItem("mp_admin_who", "רון");
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e.message || e)));
  // כל אישור במסך הזה שואל לפני. בלי המאזין הזה הדפדפן דוחה אותו והפעולה
  // פשוט לא קורית, כלומר הבדיקה הייתה נכשלת מסיבה שאינה קשורה למה שהיא בודקת.
  page.on("dialog", (d) => d.accept().catch(() => {}));
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(700);
  await page.addStyleTag({ content: "*,*::before,*::after{animation:none!important;transition:none!important}" }).catch(() => {});
  return { ctx, page, errors, posts, usageCalls, payCalls, pingCalls };
}

// שבע האפשרויות בתפריט, ולאיזה שדה כל אחת אמורה לקפוץ.
const ACTIONS = [
  ["fld-coh", "העברת מחזור"],
  ["fld-grp", "שיוך קבוצה"],
  ["fld-frz", "הכנסה להקפאה"],
  ["fld-until", "הארכת גישה"],
  ["fld-name", "שינוי השם"],
  ["fld-mail", "שינוי כתובת מייל"],
  ["fld-cancel", "ביטול בתהליך"],
];

const CHECKS = [
  {
    // v9.50: לשונית "פניות". נטענת רק כשנפתחת, החדשה למעלה, טקסט הלקוחה לעולם אינו HTML.
    name: "פניות: לשונית בכרטיס, נטענת רק כשנפתחת",
    async run(browser, device) {
      const PS = [
        { id: "b", at: "24.12.2026 10:00", q: "שאלה שנייה", sentAt: "24.12.2026 11:00", a: "תשובה שנייה" },
        { id: "a", at: "20.12.2026 09:00", q: "<b>x</b><script>window.__pwn=1</script>\nשורה 2", sentAt: "20.12.2026 09:30", a: "ענינו" },
      ];
      const o = await open(browser, device, (d) => Object.assign(d, { owner: false, __pings: { ok: true, pings: PS }, __pingDelay: 800 }));
      const p = o.page;
      await p.locator('[data-open="lior5066@gmail.com"]').first().click(); await p.waitForTimeout(300);
      const before = o.pingCalls.length;
      const tab = await p.locator('[data-tab="ping"]').count();
      await p.locator('[data-tab="ping"]').first().click(); await p.waitForTimeout(150);
      const loading = (await p.locator('[data-pingstate="loading"]').innerText().catch(() => "")).trim();
      await p.waitForTimeout(1000);
      const rows = (await p.locator(".pingrow").allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim());
      const bold = await p.locator(".pingrow b").count();
      const pwn = await p.evaluate(() => window.__pwn || 0);
      const br = await p.locator(".pingrow br").count();
      const call = o.pingCalls[0] || "";
      await p.locator('[data-tab="info"]').first().click(); await p.waitForTimeout(150);
      await p.locator('[data-tab="ping"]').first().click(); await p.waitForTimeout(300);
      const calls = o.pingCalls.length;
      await o.ctx.close();
      const e = await open(browser, device, (d) => Object.assign(d, { __pings: { ok: false, error: "pings_failed" } }));
      await e.page.locator('[data-open="lior5066@gmail.com"]').first().click(); await e.page.waitForTimeout(300);
      await e.page.locator('[data-tab="ping"]').first().click(); await e.page.waitForTimeout(400);
      const failTxt = (await e.page.locator('[data-pingstate]').innerText()).trim();
      await e.ctx.close();
      const n = await open(browser, device);
      await n.page.locator('[data-open="lior5066@gmail.com"]').first().click(); await n.page.waitForTimeout(300);
      await n.page.locator('[data-tab="ping"]').first().click(); await n.page.waitForTimeout(400);
      const noneTxt = (await n.page.locator('[data-pingstate]').innerText()).trim();
      await n.ctx.close();
      const errs = o.errors.concat(e.errors, n.errors);
      const ok = before === 0 && tab === 1 && loading === "טוען פניות..." && rows.length === 2
        && rows[0] === "כתבה ב-24.12.2026 10:00 שאלה שנייה ענינו ב-24.12.2026 11:00 תשובה שנייה"
        && rows[1].includes("<b>x</b><script>") && bold === 0 && pwn === 0 && br === 1
        && call.includes("pings=972501111111") && calls === 1
        && failTxt === "הפניות לא נטענו. אפשר לנסות שוב בעוד רגע." && noneTxt === "עדיין אין פניות שמורות."
        && !errs.length;
      return { ok, detail: `לפני ${before} · לשונית ${tab} · "${loading}" · "${rows[0]}" | "${(rows[1]||"").slice(0,40)}" · b ${bold} · br ${br} · פניות ${calls} · ${call.slice(-40)} · "${failTxt}" · "${noneTxt}" · שגיאות ${errs[0] || "אין"}` };
    },
  },
  {
    // v8.65: לשונית "תשלומים". נטענת רק כשנפתחת, עם טעינה, שורות, זיכוי, ריק ותקלה. גם לפקידה.
    name: "תשלומים: לשונית בכרטיס, נטענת רק כשנפתחת",
    async run(browser, device) {
      const TXS = [
        { at: "2026-11-19T22:27:00", amount: 49, payments: 1, refund: false, dealType: "Debit", doc: "1001", docUrl: "https://cardcom.test/doc/1001", last4: "1234" },
        { at: "2026-11-20T10:00:00", amount: -49, payments: 1, refund: true, dealType: "Credit", doc: "1002", docUrl: "", last4: "" },
      ];
      const YTX = TXS.concat([{ at: "2026-03-02T08:00:00", amount: 1490, payments: 10, refund: false, docUrl: "https://cardcom.test/doc/9", last4: "1234" }]);
      const o = await open(browser, device, (d) => Object.assign(d, { owner: false, __pay: { ok: true, days: 120, transactions: TXS }, __payDelay: 900, __payYear: { ok: true, days: 365, transactions: YTX }, __payYearDelay: 900 }));
      const p = o.page;
      await p.locator('[data-open="lior5066@gmail.com"]').first().click(); await p.waitForTimeout(300);
      const before = o.payCalls.length;
      const tab = await p.locator('[data-tab="pay"]').count();
      await p.locator('[data-tab="pay"]').first().click(); await p.waitForTimeout(150);
      const loading = await p.locator('[data-paystate="loading"]').count();
      await p.waitForTimeout(1200);
      const rows = await p.locator(".payrow").allInnerTexts();
      const link = await p.locator('.payrow a').first().getAttribute("href").catch(() => "");
      const refRed = await p.locator(".payref").count();
      const note = (await p.locator(".paynote").innerText().catch(() => "")).trim();
      const call = o.payCalls[0] || "";
      const btnAfter = await p.evaluate(() => { const b = document.querySelector("[data-payyear]"), r = [...document.querySelectorAll(".payrow")].pop(); return !!(b && r && (r.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)); });
      await p.locator('[data-tab="info"]').first().click(); await p.waitForTimeout(150);
      await p.locator('[data-tab="pay"]').first().click(); await p.waitForTimeout(300);
      const calls = o.payCalls.length;
      await p.locator("[data-payyear]").first().click(); await p.waitForTimeout(200);
      const yLoad = (await p.locator('[data-paystate="yearloading"]').innerText().catch(() => "")).trim();
      const rowsDuring = await p.locator(".payrow").count();
      await p.waitForTimeout(1300);
      const yRows = await p.locator(".payrow").count();
      const yNote = (await p.locator(".paynote").innerText().catch(() => "")).trim();
      const yBtn = await p.locator("[data-payyear]").count();
      const yCall = o.payCalls[1] || "";
      const yCalls = o.payCalls.length;
      await o.ctx.close();
      const e = await open(browser, device, (d) => Object.assign(d, { __pay: { ok: false, error: "pay_failed" } }));
      await e.page.locator('[data-open="lior5066@gmail.com"]').first().click(); await e.page.waitForTimeout(300);
      await e.page.locator('[data-tab="pay"]').first().click(); await e.page.waitForTimeout(400);
      const failTxt = (await e.page.locator('[data-paystate]').innerText()).trim();
      await e.ctx.close();
      const n = await open(browser, device);
      await n.page.locator('[data-open="lior5066@gmail.com"]').first().click(); await n.page.waitForTimeout(300);
      await n.page.locator('[data-tab="pay"]').first().click(); await n.page.waitForTimeout(400);
      const noneTxt = (await n.page.locator('[data-paystate="none"] .empty').innerText().catch(() => "")).trim();
      const noneBtn = await n.page.locator('[data-paystate="none"] [data-payyear]').count();
      await n.ctx.close();
      const errs = o.errors.concat(e.errors, n.errors);
      const r0 = (rows[0] || "").replace(/\s+/g, " ").trim();
      const ok = before === 0 && tab === 1 && loading === 1 && rows.length === 2
        && r0 === "19.11.2026 22:27 · 49 ₪ · תשלום אחד · כרטיס 1234 · חשבונית"
        && link === "https://cardcom.test/doc/1001" && refRed === 1 && /זיכוי · \u200E?-49 ₪/.test(rows[1] || "")
        && call.includes("payments=lior5066%40gmail.com") && call.includes("phone=972501111111") && !call.includes("year=") && calls === 1
        && failTxt === "קארדקום לא ענה. אפשר לנסות שוב בעוד רגע."
        && note === "מוצגים התשלומים מ-120 הימים האחרונים." && btnAfter
        && yLoad === "טוען שנה אחורה מקארדקום, זה יכול לקחת עד דקה..." && rowsDuring === 2
        && yRows === 3 && yNote === "מוצגים התשלומים מהשנה האחרונה בלבד." && yBtn === 0 && yCall.includes("year=1") && yCall.includes("phone=972501111111") && yCalls === 2
        && noneTxt === "לא נמצאו תשלומים ב-120 הימים האחרונים לפי הטלפון והמייל שלה. אם היא שילמה עם פרטים של מישהו אחר, התשלום לא יופיע כאן." && noneBtn === 1
        && !errs.length;
      return { ok, detail: `לפני ${before} · לשונית ${tab} · טעינה ${loading} · "${r0}" | "${(rows[1]||"").trim()}" · קישור ${link} · פניות ${calls} · כפתור אחרי ${btnAfter} · שנה "${yLoad}" ${rowsDuring}→${yRows} "${yNote}" כפתור ${yBtn} פניות ${yCalls} · "${failTxt}" · "${noneTxt.slice(0,30)}" · שגיאות ${errs[0] || "אין"}` };
    },
  },
  {
    // v8.81: הודעה לכל המשתתפות הפעילות. מנהל בלבד, קודם ספירה ורק אז שליחה.
    name: "הודעה לכל המשתתפות: ספירה, אישור ושליחה",
    async run(browser, device) {
      const o = await open(browser, device);
      const p = o.page;
      await menu(p);
      await p.locator('[data-anopen="1"]').click(); await p.waitForTimeout(250);
      const sendBefore = await p.locator('[data-ansend]').count();
      const title = await p.locator("#ant").inputValue();
      const body = await p.locator("#anb").inputValue();
      await p.locator('[data-ancount]').click(); await p.waitForTimeout(400);
      const cnt = await p.locator('[data-ancnt]').innerText();
      const btn = await p.locator('[data-ansend]').innerText();
      const postsBefore = o.posts.filter((x) => x.announce && x.send).length;
      p.removeAllListeners("dialog");
      p.once("dialog", (d) => d.dismiss());
      await p.locator('[data-ansend]').click(); await p.waitForTimeout(300);
      const afterCancel = o.posts.filter((x) => x.announce && x.send).length;
      p.once("dialog", (d) => d.accept());
      await p.locator('[data-ansend]').click(); await p.waitForTimeout(400);
      const msg = await p.locator('[data-anmsg]').innerText();
      const sentBody = o.posts.find((x) => x.announce && x.send) || {};
      await o.ctx.close();
      const c = await open(browser, device, (d) => Object.assign(d, { owner: false }));
      await menu(c.page);
      const clerk = await c.page.locator('[data-anopen="1"]').count();
      await c.ctx.close();
      const errs = o.errors.concat(c.errors);
      const ok = sendBefore === 0 && title === "חדש באפליקציה: כתוביות לסרטונים 💜" && body === "מקישים פעם אחת על הסרטון, ואז על כפתור ה-CC בפס התחתון."
        && cnt === "12 משתתפות, 15 מכשירים." && btn === "שליחה ל-12 משתתפות" && postsBefore === 0 && afterCancel === 0
        && sentBody.expect === 15 && msg === "נשלחה ל-12 משתתפות (14 מכשירים). לא הגיעה ל-1 מכשירים." && clerk === 0 && !errs.length;
      return { ok, detail: `לפני ${sendBefore} · "${title}" · "${cnt}" · "${btn}" · ביטול ${afterCancel} · "${msg}" · פקידה ${clerk} · שגיאות ${errs[0] || "אין"}` };
    },
  },
  {
    // v8.62: התראת ניסיון. מנהל בלבד, ארבע דוגמאות, מונה תווים, ושלוש התשובות של השרת.
    name: "התראת ניסיון: דוגמאות, מונה, ומה השרת ענה",
    async run(browser, device) {
      const o = await open(browser, device);
      const p = o.page;
      await menu(p);
      await p.locator('[data-tpopen="1"]').click(); await p.waitForTimeout(250);
      const shown = await p.locator('[data-tpsend]').count();
      await p.locator("#tpe").fill("ron@test.com");
      await p.locator('[data-tpset="rec"]').click(); await p.waitForTimeout(200);
      const recN = [await p.locator("#tptn").innerText(), await p.locator("#tpbn").innerText()];
      const mailKept = await p.locator("#tpe").inputValue();
      await p.locator('[data-tpsend]').click(); await p.waitForTimeout(400);
      const msgOk = await p.locator('[data-tpmsg]').innerText();
      const sentBody = o.posts.find((x) => x.testPush) || {};
      await p.locator('[data-tpset="max"]').click(); await p.waitForTimeout(200);
      const maxN = await p.locator("#tpbn").innerText();
      await p.locator('[data-tpset="over"]').click(); await p.waitForTimeout(200);
      await p.locator('[data-tpsend]').click(); await p.waitForTimeout(400);
      const msgLong = await p.locator('[data-tpmsg]').innerText();
      await p.locator("#tpe").fill("none@test.com");
      await p.locator('[data-tpset="rec"]').click(); await p.waitForTimeout(200);
      await p.locator('[data-tpsend]').click(); await p.waitForTimeout(400);
      const msgNone = await p.locator('[data-tpmsg]').innerText();
      await p.locator("#tpb").fill("שלום");
      const typedN = await p.locator("#tpbn").innerText();
      await o.ctx.close();
      const c = await open(browser, device, (d) => Object.assign(d, { owner: false }));
      await menu(c.page);
      const clerk = await c.page.locator('[data-tpopen="1"]').count();
      await c.ctx.close();
      const errs = o.errors.concat(c.errors);
      const ok = shown === 1 && recN[0] === "30 תווים" && recN[1] === "100 תווים" && mailKept === "ron@test.com"
        && msgOk === "נשלחה ל-2 מכשירים." && sentBody.email === "ron@test.com" && sentBody.title.length === 30 && sentBody.text.length === 100
        && maxN === "1,800 תווים" && /^עד כאן 8 · עד כאן 20/.test(sentBody.text) && sentBody.text.endsWith(" 100")
        && msgLong === "ההודעה ארוכה מדי ולא נשלחה. שירות ההתראות לא מקבל הודעה באורך הזה."
        && msgNone === "לא נמצא מכשיר שרשום להתראות עם המייל הזה." && typedN === "4 תווים"
        && clerk === 0 && !errs.length;
      return { ok, detail: `מוצג ${shown} · ${recN} · מייל ${mailKept} · "${msgOk}" · מקסימום ${maxN} · "${msgLong}" · "${msgNone}" · הקלדה ${typedN} · פקידה ${clerk} · שגיאות ${errs[0] || "אין"}` };
    },
  },
  {
    // v8.50: "שילמו ולא נרשמו". שני הצדדים באותה הרצה: עם רשימה האריח מוצג בנוסח שאושר,
    // ובלי רשימה, וגם כשהשרת מחזיר null בתקלה, אין אריח בכלל.
    name: "שילמו ולא נרשמו: כפתור בשורת הדחופים, והרשימה במסך משלה",
    run: async (browser, device) => {
      const o = await open(browser, device, (d) => ({ ...d, paidUnreg: [
        { email: "moran_atlas@yahoo.com", paidAt: "2026-11-13T20:25:25.790Z", product: "SMART", name: "מורן שקל", phone: "972507000000" },
        { email: "x@y.com", paidAt: "2026-11-14T08:00:00.000Z", product: "360", name: "", phone: "" },
      ] }));
      const ub = o.page.locator('.ub[data-v="paid"]');
      const ubTxt = (await ub.innerText()).replace(/\s+/g, " ").trim();
      const red = await ub.evaluate((el) => el.classList.contains("red"));
      const top = await ub.evaluate((el) => el.getBoundingClientRect().top);
      const before = await o.page.locator(".paidunreg").count();
      await ub.click();
      await o.page.waitForTimeout(300);
      const box = o.page.locator(".paidunreg");
      const has = await box.count();
      const t = has ? (await box.innerText()).replace(/\s+/g, " ") : "";
      const btns = has ? await box.locator("[data-mcopen]").count() : 0;
      await o.ctx.close();
      const grey = async (patch) => {
        const x = await open(browser, device, patch);
        const b = x.page.locator('.ub[data-v="paid"]');
        const r = { txt: (await b.innerText()).replace(/\s+/g, " ").trim(), off: await b.evaluate((el) => el.classList.contains("off")) };
        await b.click(); await x.page.waitForTimeout(300);
        r.empty = (await x.page.locator("body").innerText()).includes("אין כרגע אף אחת ששילמה ולא נרשמה.");
        r.box = await x.page.locator(".paidunreg").count();
        r.errors = x.errors; await x.ctx.close(); return r;
      };
      const none = await grey((d) => ({ ...d, paidUnreg: [] }));
      const nul = await grey((d) => ({ ...d, paidUnreg: null }));
      const ok = ubTxt === "שילמו ולא נרשמו 2" && red && top < 300 && before === 0 && t.includes("שילמו ולא נרשמו (2)") && t.includes("מורן שקל") && t.includes("moran_atlas@yahoo.com")
        && t.includes("972507000000") && t.includes("שילמה על SMART ב-13.11 22:25") && t.includes("שילמה על 360 ב-14.11 10:00") && btns === 1
        && none.txt === "שילמו ולא נרשמו 0" && none.off && none.empty && none.box === 0 && nul.off && nul.empty && nul.box === 0
        && !o.errors.length && !none.errors.length && !nul.errors.length;
      return { ok, detail: `כפתור "${ubTxt}" אדום ${red} גובה ${Math.round(top)} · לפני ${before} · טקסט ${t.slice(0, 120)} · מניצ'ט ${btns} · ריק ${JSON.stringify(none)} · null ${nul.off}/${nul.empty} · שגיאות ${o.errors[0] || "אין"}` };
    },
  },
  {
    // v8.54: מי ששילמה ולא נרשמה נמצאת בחיפוש, לפי מייל ולפי טלפון בכל צורה, ומי שאינה
    // ברשימה אינה מוצגת. שני הצדדים באותה הרצה, כי קופסה שתמיד מוצגת נראית כמו קופסה שעובדת.
    name: "חיפוש: מוצא גם את מי ששילמה ולא נרשמה",
    run: async (browser, device) => {
      const o = await open(browser, device, (d) => ({ ...d, paidUnreg: [
        { email: "moran_atlas@yahoo.com", paidAt: "2026-11-13T20:25:25.790Z", product: "SMART", name: "מורן שקל", phone: "972507000000" },
      ] }));
      const q = o.page.locator("#q");
      const hits = async (v) => { await q.fill(v); await o.page.waitForTimeout(500); const b = o.page.locator(".paidhits"); return (await b.count()) ? (await b.innerText()).replace(/\s+/g, " ") : ""; };
      const byMail = await hits("moran_atlas");
      const btn = await o.page.locator(".paidhits [data-mcopen]").count();
      const byPhone = await hits("050-700-0000");
      const byName = await hits("מורן");
      const other = await hits("lior5066@gmail.com");
      await q.fill(""); await o.page.waitForTimeout(500);
      const cleared = await o.page.locator(".paidhits").count();
      await o.ctx.close();
      const ok = byMail.includes("שילמה ולא נרשמה") && byMail.includes("שילמה על SMART ב-13.11 22:25") && btn === 1
        && byPhone.includes("moran_atlas@yahoo.com") && byName.includes("מורן שקל") && other === "" && cleared === 0 && !o.errors.length;
      return { ok, detail: `מייל ${byMail.slice(0, 90)} · כפתור ${btn} · טלפון ${byPhone ? "כן" : "לא"} · שם ${byName ? "כן" : "לא"} · אחרת ${other ? "מוצגת" : "לא"} · ריק ${cleared} · שגיאות ${o.errors[0] || "אין"}` };
    },
  },
  {
    // v8.20: הקפאה שתאריך החזרה שלה עבר מוצגת כמה שהייתה, בלי "בהקפאה" ובלי כפתור "סיום
    // ההקפאה", ובשני המצבים כתוב ממתי ההקפאה. שני הצדדים באותה הרצה, כי כרטיס שתמיד אומר
    // "בהקפאה" נראה בדיוק כמו כרטיס שעובד, אם בודקים רק אישה שעדיין מוקפאת.
    name: "הקפאה: ממתי, ומה רואים אחרי החזרה",
    async run(browser, device) {
      const fz = (from, back, week, frozen) => ({ freeze: { from, back, week, origStart: "2026-08-09" }, frozen, freezeTodo: "" });
      const { ctx, page, errors } = await open(browser, device, (d) => {
        Object.assign(d.women[0], fz("2026-08-20", "2026-09-06", 2, true));
        Object.assign(d.women[1], fz("2026-08-01", "2026-08-23", 3, false));
        return d;
      });
      const read = async (email) => {
        await page.locator('[data-open="' + email + '"]').first().click();
        await page.waitForTimeout(400);
        await page.locator(".card.open .tab", { hasText: "מחזור וקבוצה" }).first().click();
        await page.waitForTimeout(300);
        const box = page.locator(".card.open #fld-frz").first();
        const out = { text: (await box.innerText()).replace(/\s+/g, " ").trim(), end: await box.locator("[data-unfreeze]").count() };
        await page.goto(BASE, { waitUntil: "domcontentloaded" }); await page.waitForTimeout(700);
        return out;
      };
      const a = await read("lior5066@gmail.com");
      const b = await read("ronit@test.com");
      await ctx.close();
      const okA = a.text.includes("בהקפאה מ-20.08.2026") && a.text.includes("חוזרת 06.09.2026 לשבוע 2") && a.end === 0;
      const okB = b.text.includes("הקפאה מ-01.08.2026") && b.text.includes("חזרה מהקפאה ב-23.08.2026 לשבוע 3") && !b.text.includes("בהקפאה") && b.end === 0;
      return { ok: okA && okB && !errors.length, detail: `בזמן: "${a.text.slice(0, 70)}" סיום ${a.end} · אחרי: "${b.text.slice(0, 70)}" סיום ${b.end}${errors.length ? " · " + errors[0] : ""}` };
    },
  },
  {
    // **v8.24:** סימן ? פותח ונסגר, והעתקת ההודעה אליה רק בזמן הקפאה. שני הצדדים: מי שחזרה
    // מהקפאה אינה מקבלת כפתור העתקה.
    name: "הקפאה: הסבר ב-? והודעה אליה",
    async run(browser, device) {
      const fz = (from, back, week, frozen) => ({ freeze: { from, back, week, origStart: "2026-08-09" }, frozen, freezeTodo: "" });
      const { ctx, page, errors } = await open(browser, device, (d) => {
        Object.assign(d.women[0], fz("2026-08-20", "2026-09-06", 2, true), { first: "ליאור" });
        Object.assign(d.women[1], fz("2026-08-01", "2026-08-23", 3, false));
        return d;
      });
      await page.evaluate(() => { window.__copied = []; navigator.clipboard.writeText = (t) => { window.__copied.push(t); return Promise.resolve(); }; });
      const tab = async (email) => {
        await page.locator('[data-open="' + email + '"]').first().click();
        await page.waitForTimeout(400);
        await page.locator(".card.open .tab", { hasText: "מחזור וקבוצה" }).first().click();
        await page.waitForTimeout(300);
        return page.locator(".card.open #fld-frz").first();
      };
      let box = await tab("lior5066@gmail.com");
      const before = await box.locator(".frzhelp").count();
      const btn = box.locator("button[data-frzhelp]", { hasText: "איך עובדת הקפאה?" });
      const label = (await btn.innerText()).trim();
      const underline = await btn.evaluate((e) => getComputedStyle(e).textDecorationLine.includes("underline"));
      await btn.click(); await page.waitForTimeout(300);
      // חלונית קופצת במרכז המסך: קבועה, מעל הכל, וכולה בתוך המסך.
      const pop = await page.evaluate(() => { const o = document.querySelector(".frzpop"), d = document.querySelector(".frzhelp"); if (!o || !d) return null; const r = d.getBoundingClientRect(); return { fixed: getComputedStyle(o).position === "fixed", inView: r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth }; });
      const helpText = (await page.locator(".frzhelp").innerText().catch(() => "")).replace(/\s+/g, " ");
      await page.locator(".frzhelp li").first().click(); await page.waitForTimeout(200);
      const stays = await page.locator(".frzhelp").count();
      await page.locator(".frzx").click(); await page.waitForTimeout(300);
      const afterX = await page.locator(".frzpop").count();
      await page.locator("button[data-frzhelp]", { hasText: "איך עובדת הקפאה?" }).click(); await page.waitForTimeout(300);
      await page.mouse.click(5, 5); await page.waitForTimeout(300);
      const after = (await page.locator(".frzpop").count()) + afterX;
      await page.locator(".card.open #fld-frz button", { hasText: "העתקת הודעת אישור אליה" }).click(); await page.waitForTimeout(300);
      const copied = (await page.evaluate(() => window.__copied))[0] || "";
      await page.goto(BASE, { waitUntil: "domcontentloaded" }); await page.waitForTimeout(700);
      const boxB = await tab("ronit@test.com");
      const copyB = await boxB.locator("button", { hasText: "העתקת הודעת אישור אליה" }).count();
      await ctx.close();
      const WANT = "היי ליאור 🌸\nההקפאה שלך נרשמה מ-20.08.2026.\nב-06.09.2026 האפליקציה תיפתח לך שוב לבד, ותחזרי לשבוע 2 בתוכנית. אין צורך לעשות דבר.\nכל מה שמילאת עד עכשיו נשמר.\nאם תרצי לחזור מוקדם יותר, כתבי לנו ונחזיר אותך.\nצוות מיי פריים";
      const ok = before === 0 && label === "איך עובדת הקפאה?" && underline && pop && pop.fixed && pop.inView && stays === 1 && helpText.includes("איך עובדת הקפאה") && helpText.includes("רוצה לחזור לפני הזמן") && after === 0 && copied === WANT && copyB === 0 && !errors.length;
      return { ok, detail: `חלונית ${JSON.stringify(pop)} · נשארת ${stays} · לפני ${before} · נפתח ${helpText.includes("איך עובדת הקפאה")} · נסגר ${after === 0} · הועתק ${copied === WANT ? "נכון" : JSON.stringify(copied.slice(0, 60))} · אחרי חזרה ${copyB}${errors.length ? " · " + errors[0] : ""}` };
    },
  },
  {
    // **v8.22:** הפס הצהוב של החזרה מתחיל בתאריך ההקפאה, ואצל סמארט אין "להכניס לקבוצה".
    // שני הצדדים באותה הרצה, כי שורה שלעולם אינה מוצגת נראית בדיוק כמו שורה שהוסתרה נכון.
    name: "פס החזרה מהקפאה: ממתי, ובלי קבוצה לסמארט",
    async run(browser, device) {
      const fz = (solo) => ({ freeze: { from: "2026-08-20", back: "2026-09-06", week: 2, origStart: "2026-08-09" }, frozen: true, freezeTodo: "", backSoon: true, backCohort: "2026-08-30", solo });
      const { ctx, page, errors } = await open(browser, device, (d) => {
        Object.assign(d.women[0], fz(0));
        Object.assign(d.women[1], fz(10));
        return d;
      });
      const read = async (email) => {
        await page.locator('[data-open="' + email + '"]').first().click();
        await page.waitForTimeout(400);
        const t = (await page.locator(".card.open .workline").first().innerText()).replace(/\s+/g, " ").trim();
        await page.goto(BASE, { waitUntil: "domcontentloaded" }); await page.waitForTimeout(700);
        return t;
      };
      const a = await read("lior5066@gmail.com");
      const b = await read("ronit@test.com");
      await ctx.close();
      const okA = a.startsWith("בהקפאה מ-20.08.2026 · חוזרת 06.09.2026 לשבוע 2") && a.includes("להכניס לקבוצה של מחזור 30.08.2026");
      const okB = b.startsWith("בהקפאה מ-20.08.2026 · חוזרת 06.09.2026 לשבוע 2") && !b.includes("קבוצה");
      return { ok: okA && okB && !errors.length, detail: `360: "${a}" · סמארט: "${b}"${errors.length ? " · " + errors[0] : ""}` };
    },
  },
  {
    // **v7.95: המסך מתעדכן לבד.** שני הצדדים באותה הרצה: אישה חדשה מופיעה בלי רענון, ושינוי
    // שלא נשמר בכרטיס עוצר את הרענון עד שהוא מתבטל. רענון שמוחק בחירה של הפקידה נראה בדיוק
    // כמו רענון שעובד, אם בודקים רק שהאישה הופיעה.
    name: "המסך מתעדכן לבד, ולא באמצע עריכה",
    async run(browser, device) {
      const { ctx, page, errors } = await open(browser, device, (d) => { d.rev = "1"; return d; });
      const state = { rev: "1", data: JSON.parse(JSON.stringify(DATA)) };
      state.data.rev = "1";
      const extra = (email, first) => ({ ...JSON.parse(JSON.stringify(DATA.women[0])), email, first, last: "חדשה", phone: "97250" + Math.floor(Math.random() * 1e7), group: "", needsGroup: false });
      let revCalls = 0;
      await ctx.route("**/api/**", (route) => {
        const url = route.request().url();
        if (route.request().method() !== "GET") return route.fallback();
        if (url.includes("rev=1")) { revCalls++; return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, rev: state.rev }) }); }
        if (/[?&](notes|bank|mc|usage|codes|mcstatus)=/.test(url)) return route.fallback();
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(state.data) });
      });
      await page.evaluate(() => { window.__ADMIN_REV_MS = 250; });
      // הטיימר כבר רץ עם 15 שניות. טעינה מחדש של הדף מפעילה אותו עם הערך הקצר.
      await ctx.addInitScript(() => { window.__ADMIN_REV_MS = 250; });
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.waitForTimeout(800);
      const n0 = await page.locator("[data-open]").count();
      state.data.women.push(extra("auto1@test.com", "נועה")); state.rev = "2"; state.data.rev = "2";
      await page.waitForTimeout(1200);
      const n1 = await page.locator("[data-open]").count();
      const got1 = await page.locator('[data-open="auto1@test.com"]').count();
      await page.locator('[data-open="lior5066@gmail.com"]').first().click();
      await page.waitForTimeout(400);
      await page.locator(".card.open .tab", { hasText: "מחזור וקבוצה" }).first().click();
      await page.waitForTimeout(300);
      const sel = page.locator('select[id="g_lior5066@gmail.com"]');
      const hasSel = await sel.count();
      if (hasSel) await sel.selectOption("ד");
      state.data.women.push(extra("auto2@test.com", "שירה")); state.rev = "3"; state.data.rev = "3";
      await page.waitForTimeout(1200);
      const heldBack = await page.locator('[data-open="auto2@test.com"]').count() === 0;
      const kept = hasSel ? await sel.inputValue() : "";
      const stillOpen = await page.locator(".card.open").count();
      if (hasSel) await sel.selectOption("א");
      await page.waitForTimeout(1200);
      const got2 = await page.locator('[data-open="auto2@test.com"]').count();
      const openAfter = await page.locator(".card.open").count();
      const calls = revCalls;
      await page.waitForTimeout(800);
      const quiet = await page.locator("[data-open]").count();
      await ctx.close();
      const ok = n1 === n0 + 1 && got1 >= 1 && hasSel === 1 && heldBack && kept === "ד" && stillOpen === 1 && got2 >= 1 && openAfter === 1 && calls > 3 && errors.length === 0;
      return { ok, detail: `לפני ${n0} · אחרי ${n1} · נכנסה ${got1} · בחירה ${hasSel} · עוכב ${heldBack} · נשאר ${kept} · כרטיס ${stillOpen}/${openAfter} · אחרי ביטול ${got2} · שאלות ${calls} · שקט ${quiet} · שגיאות ${errors[0] || "אין"}` };
    },
  },
  {
    name: "המסך נטען וכרטיס נפתח, בלי שגיאת JavaScript",
    async run(browser, device) {
      const { ctx, page, errors } = await open(browser, device);
      // שש מתוך שבע, כי ברירת המחדל של המסך היא האפליקציה החדשה בלבד ואחת
      // מהן בקג'אבי.
      const rows = await page.locator("[data-open]").count();
      await page.locator("[data-open]").first().click();
      await page.waitForTimeout(400);
      const card = await page.locator(".card.open").count();
      await ctx.close();
      return { ok: rows === 6 && card === 1 && errors.length === 0, detail: `שורות ${rows} · כרטיס ${card} · שגיאות ${errors[0] || "אין"}` };
    },
  },
  {
    // שימוש בבינה, v7.41. בודק את שני הצדדים באותה הרצה: אישה עם מונים רואה מספרים,
    // ואישה שהמונים שלה לא נקראו רואה "לא ידוע" ולא אפס. קופסה שמציגה תמיד אפס נראית
    // בדיוק כמו קופסה שעובדת.
    name: "שימוש בבינה: מספרים למי שנקראה, 'לא ידוע' למי שלא",
    async run(browser, device) {
      const { ctx, page, errors } = await open(browser, device, (d) => {
        d.aiLimits = { photos: 70, day: 30 };
        d.women[0].ai = { photos: 70, today: 4 };
        return d;
      });
      await page.locator('[data-open="lior5066@gmail.com"]').first().click();
      await page.waitForTimeout(400);
      const a = (await page.locator(".card.open").innerText()).replace(/\s+/g, " ");
      if (process.env.SHOT && device.isMobile) await page.locator(".card.open .statebox").nth(1).screenshot({ path: process.env.SHOT });
      await ctx.close();
      // בטלפון הכרטיס הפתוח מכסה את הרשימה, ולכן השנייה נפתחת בדף חדש.
      const two = await open(browser, device, (d) => { d.aiLimits = { photos: 70, day: 30 }; return d; });
      await two.page.locator('[data-open="ronit@test.com"]').first().click();
      await two.page.waitForTimeout(400);
      const b = (await two.page.locator(".card.open").innerText()).replace(/\s+/g, " ");
      errors.push(...two.errors);
      await two.ctx.close();
      const okA = a.includes("שימוש בבינה") && a.includes("70 מתוך 70 · הגיעה למכסה") && a.includes("4 מתוך 30");
      const okB = b.includes("שימוש בבינה") && (b.match(/לא ידוע/g) || []).length >= 2;
      return { ok: okA && okB && errors.length === 0, detail: `עם מונים ${okA ? "מוצג" : a.slice(0, 160)} · בלי מונים ${okB ? "לא ידוע" : b.slice(0, 160)} · שגיאות ${errors[0] || "אין"}` };
    },
  },
  {
    // v7.53: נתוני השימוש כבר לא מגיעים עם הרשימה אלא נטענים כשהכרטיס נפתח. שני הצדדים
    // באותה הרצה: נטענו, ונכשלו. תקלה שמוצגת כ"אין נתונים" נראית בדיוק כמו אישה בלי שימוש.
    name: "נתוני השימוש נטענים כשהכרטיס נפתח, ותקלה נאמרת כתקלה",
    async run(browser, device) {
      const U = { standalone: 1, trackerDays: 23, videosDone: 41, days: { "1-1": [2, 3] } };
      const { ctx, page, errors, usageCalls } = await open(browser, device, (d) => { d.__usage = { "lior5066@gmail.com": U }; return d; });
      await page.locator('[data-open="lior5066@gmail.com"]').first().click();
      await page.waitForTimeout(500);
      const box = (await page.locator(".card.open").innerText()).replace(/\s+/g, " ");
      await page.locator('[data-tab="usage"]').first().click();
      await page.waitForTimeout(300);
      const tab = (await page.locator(".card.open").innerText()).replace(/\s+/g, " ");
      await page.locator('[data-tab="info"]').first().click();
      await page.waitForTimeout(300);
      const calls = usageCalls.length;
      await ctx.close();
      const two = await open(browser, device, (d) => { d.__usageFail = true; return d; });
      await two.page.locator('[data-open="lior5066@gmail.com"]').first().click();
      await two.page.waitForTimeout(500);
      const fb = (await two.page.locator(".card.open").innerText()).replace(/\s+/g, " ");
      await two.page.locator('[data-tab="usage"]').first().click();
      await two.page.waitForTimeout(300);
      const ft = (await two.page.locator(".card.open").innerText()).replace(/\s+/g, " ");
      errors.push(...two.errors);
      await two.ctx.close();
      const okA = box.includes("אפליקציה מותקנת") && tab.includes("23") && tab.includes("ימי יומן מעקב") && calls === 1;
      const okB = fb.includes("לא ידוע עדיין") && ft.includes("נתוני השימוש לא נטענו") && !ft.includes("אין עדיין נתוני שימוש");
      return { ok: okA && okB && errors.length === 0, detail: `נטען ${okA ? "כן" : box.slice(0, 120) + " | " + tab.slice(0, 120)} · בקשות ${calls} · תקלה ${okB ? "נאמרת" : ft.slice(0, 120)} · שגיאות ${errors[0] || "אין"}` };
    },
  },
  {
    // זה מה שהיה שבור: כל בחירה בתפריט זרקה שגיאה ושום דבר לא קרה.
    name: "כל שבע הפעולות המהירות קופצות לשדה שלהן",
    async run(browser, device) {
      const { ctx, page, errors } = await open(browser, device);
      await page.locator("[data-open]").first().click();
      await page.waitForTimeout(400);
      const bad = [];
      for (const [id, label] of ACTIONS) {
        const sel = page.locator("select[data-qa]").first();
        if (!(await sel.count())) { bad.push(label + ": אין תפריט"); break; }
        await sel.selectOption(id);
        await page.waitForTimeout(350);
        const target = page.locator("#" + id);
        if (!(await target.count())) { bad.push(label + ": השדה לא נמצא"); continue; }
        if (!(await target.isVisible())) { bad.push(label + ": השדה מוסתר"); continue; }
        if (!(await page.locator("#" + id + ".lit").count())) bad.push(label + ": לא הודגש");
      }
      await ctx.close();
      return { ok: bad.length === 0 && errors.length === 0, detail: bad.length ? bad.join(" · ") : `שבע עברו · שגיאות ${errors[0] || "אין"}` };
    },
  },
  {
    // v7.59: העברת מחזור מציעה גם מחזורים שכבר התחילו, והרשימה נפתחת על המחזור שלה.
    // עד כאן היא נפתחה על "המחזור הנוכחי", ושמירה בלי לשים לב העבירה אותה בטעות.
    name: "העברת מחזור: מחזורים קודמים ברשימה, והיא נפתחת על המחזור שלה",
    async run(browser, device) {
      const { ctx, page, errors } = await open(browser, device);
      await page.locator('[data-open="lior5066@gmail.com"]').first().click();
      await page.waitForTimeout(400);
      await page.locator("select[data-qa]").first().selectOption("fld-coh");
      await page.waitForTimeout(350);
      const sel = page.locator("#fld-coh select").first();
      const opts = await sel.locator("option").allInnerTexts();
      const chosen = await sel.inputValue();
      await ctx.close();
      const bad = [];
      if (opts.length !== 18) bad.push("מספר אפשרויות " + opts.length);
      if (chosen !== "2026-08-16") bad.push("נבחר " + chosen);
      if (!opts.includes("16.08.2026 · היום בשבוע 2 · המחזור שלה עכשיו")) bad.push("אין שורת המחזור שלה");
      if (!opts.includes("23.08.2026 · המחזור הנוכחי")) bad.push("אין המחזור הנוכחי");
      if (!opts.some((o) => o.startsWith("14.06.2026 · היום בשבוע 11"))) bad.push("אין עשרה שבועות אחורה");
      if (errors.length) bad.push("שגיאה " + errors[0]);
      return { ok: bad.length === 0, detail: bad.join(" · ") || `${opts.length} אפשרויות · נבחר המחזור שלה` };
    },
  },
  {
    name: "כל שמונה הלשוניות נפתחות בלי שגיאה",
    async run(browser, device) {
      const { ctx, page, errors } = await open(browser, device);
      await page.locator("[data-open]").first().click();
      await page.waitForTimeout(400);
      const tabs = await page.locator("[data-tab]").count();
      for (let i = 0; i < tabs; i++) {
        await page.locator("[data-tab]").nth(i).click();
        await page.waitForTimeout(250);
      }
      const body = await page.locator(".tabwrap").count();
      await ctx.close();
      return { ok: tabs === 8 && body === 1 && errors.length === 0, detail: `לשוניות ${tabs} · שגיאות ${errors[0] || "אין"}` };
    },
  },
  {
    // v6.29: הדבקת מייל שיש בו ספרות נקראה כמספר טלפון, וכל אישה בקידומת
    // 050-66 נכנסה לתוצאות. כאן זה נבדק על המסך עצמו ולא על הקוד.
    name: "חיפוש לפי מייל מחזיר אותה בלבד",
    async run(browser, device) {
      const { ctx, page, errors } = await open(browser, device);
      await page.locator("#q").fill("lior5066@gmail.com");
      await page.waitForTimeout(500);
      const rows = await page.locator("[data-open]").count();
      const byPhone = async () => { await page.locator("#q").fill("050-661-2345"); await page.waitForTimeout(500); return page.locator("[data-open]").count(); };
      const phoneRows = await byPhone();
      await ctx.close();
      return { ok: rows === 1 && phoneRows === 1 && errors.length === 0, detail: `לפי מייל ${rows} · לפי טלפון ${phoneRows} · שגיאות ${errors[0] || "אין"}` };
    },
  },
  {
    // v6.31: כרטיס פתוח של מישהי אחרת נשאר על המסך בזמן חיפוש חדש.
    name: "כרטיס פתוח נסגר כשמחפשים מישהי אחרת",
    async run(browser, device) {
      // בטלפון שורת החיפוש מוסתרת כל עוד כרטיס פתוח, לפי v5.72, ולכן אי אפשר
      // בכלל להקליד חיפוש חדש בלי לחזור לרשימה. זו התנהגות נכונה ולא כשל.
      if (device.isMobile) return { ok: true, skip: true, detail: "בטלפון שורת החיפוש מוסתרת כשכרטיס פתוח" };
      const { ctx, page, errors } = await open(browser, device);
      await page.locator("[data-open]").first().click();
      await page.waitForTimeout(400);
      const openBefore = await page.locator(".card.open").count();
      await page.locator("#q").fill("רונית");
      await page.waitForTimeout(500);
      const openAfter = await page.locator(".card.open").count();
      const rows = await page.locator("[data-open]").count();
      await ctx.close();
      return { ok: openBefore === 1 && openAfter === 0 && rows === 1 && errors.length === 0, detail: `לפני ${openBefore} · אחרי ${openAfter} · תוצאות ${rows} · שגיאות ${errors[0] || "אין"}` };
    },
  },
  {
    // v6.30: תגי הצבע היו מתים, כי .grp נכתב אחריהם ודרס להם את הרקע.
    // כאן נמדד הצבע בפועל שהדפדפן מצייר, ולא מה שכתוב בקובץ.
    name: "תג 360 סגול ותג סולו סגול, בפועל על המסך",
    async run(browser, device) {
      const { ctx, page, errors } = await open(browser, device);
      const bg = (sel) => page.locator(sel).first().evaluate((el) => getComputedStyle(el).backgroundColor);
      const p360 = await bg(".p360pill");
      const solo = await bg(".solopill");
      await ctx.close();
      const purple = "rgb(237, 231, 246)";
      return { ok: p360 === purple && solo === purple && errors.length === 0, detail: `360 ${p360} · סולו ${solo}` };
    },
  },
];


// שלושת המסכים החדשים של v6.68. הם קוד שרץ בדפדפן, וזו הצורה של v6.32: הבדיקות
// שקוראות את הקוד לא תופסות שגיאת ריצה, ולכן כל אחת מהן נופלת גם על שגיאה.
CHECKS.push(
  {
    // האריח ספר את הרשימה שעל המסך, והתור ספר את כל ההערות הפתוחות. רון ראה
    // 9 באריח ו-12 בתור. עכשיו שניהם קוראים את אותו מספר מהשרת.
    name: "אריח ההערות אומר את המספר שהשרת אמר",
    async run(browser, device) {
      const { ctx, page, errors } = await open(browser, device);
      const txt = await page.locator('[data-v="notes"]').first().innerText();
      await ctx.close();
      return { ok: /^הערות\s*5$/.test(txt.trim()) && errors.length === 0, detail: `האריח אומר "${txt.trim()}"` };
    },
  },
  {
    name: "חלק חסר המייל נפתח, והשמירה שולחת את הטלפון והכתובת",
    async run(browser, device) {
      const { ctx, page, errors, posts } = await open(browser, device);
      await menu(page);
      await page.locator('[data-v="probs"]').first().click();
      await page.waitForTimeout(400);
      const rows = await page.locator("[data-fixmail]").count();
      await page.locator("#nm_972502222222").fill("nili@test.com");
      await page.locator("[data-fixmail]").first().click();
      await page.waitForTimeout(600);
      await ctx.close();
      const sent = posts.filter((p) => p.fixEmail);
      return {
        ok: rows === 1 && sent.length === 1 && sent[0].fixEmail === "nili@test.com" &&
            sent[0].phone === "972502222222" && errors.length === 0,
        detail: `שורות ${rows} · נשלח ${JSON.stringify(sent[0] || null)} · שגיאות ${errors[0] || "אין"}`,
      };
    },
  },
  {
    // ההחלטה של רון: ההוספה נשמרת אצלנו בלבד. הבדיקה כאן היא שמה שהוזן הוא
    // מה שנשלח, ושלא נשלחה שום בקשה נוספת מלבדה.
    name: "הוספת משתתפת שולחת בדיוק את מה שהוזן",
    async run(browser, device) {
      const { ctx, page, errors, posts } = await open(browser, device);
      await menu(page);
      await page.locator('[data-v="add"]').first().click();
      await page.waitForTimeout(400);
      await page.locator("#ad_first").fill("דנה");
      await page.locator("#ad_last").fill("אבידן");
      await page.locator("#ad_email").fill("dana@test.com");
      await page.locator("#ad_group").selectOption("ג");
      const start = await page.locator("#ad_start").inputValue();
      await page.locator("#ad_save").click();
      await page.waitForTimeout(600);
      await ctx.close();
      const sent = posts.filter((p) => p.addWoman);
      const a = sent[0] && sent[0].addWoman;
      return {
        ok: sent.length === 1 && a && a.first === "דנה" && a.email === "dana@test.com" &&
            a.group === "ג" && a.start === start &&
            new Date(start + "T00:00:00Z").getUTCDay() === 0 && errors.length === 0,
        detail: `נשלח ${JSON.stringify(a || null)} · מחזור ${start} · שגיאות ${errors[0] || "אין"}`,
      };
    },
  },
);

CHECKS.push({
  // רון, 2 בספטמבר 2026: "בחסרות קבוצה יש נשים לא רלוונטיות כי הן לא עם
  // האפליקציה החדשה." שני הצדדים באותה בדיקה בכוונה: אריח שמסנן תמיד נראה
  // בדיוק כמו אריח שאינו מסנן אף פעם.
  name: "חסרות קבוצה מסונן לאפליקציה החדשה, ואפשר להחזיר את השאר",
  async run(browser, device) {
    const { ctx, page, errors } = await open(browser, device);
    await work(page);
    const tile = () => page.locator('[data-m="1"]').first().innerText();
    const before = await tile();
    await page.locator('[data-m="1"]').first().click();
    await page.waitForTimeout(400);
    const rowsNew = await page.locator("[data-open]").count();
    const hasPicker = await page.locator("#fApp").count();
    await page.locator("#fApp").selectOption("");
    await page.waitForTimeout(400);
    const rowsAll = await page.locator("[data-open]").count();
    await ctx.close();
    return {
      ok: /\(1\)/.test(before) && rowsNew === 1 && hasPicker === 1 && rowsAll === 2 && errors.length === 0,
      detail: `האריח "${before.trim()}" · חדשה ${rowsNew} · הכל ${rowsAll} · בורר ${hasPicker} · שגיאות ${errors[0] || "אין"}`,
    };
  },
});

CHECKS.push({
  // רון, 2 בספטמבר 2026: "כל ה-10 נשים שרשומות שמה זה נשים שהם בקג'אבי, זה
  // לא רלוונטי לי." שני הצדדים באותה בדיקה, כמו באריח חסרות קבוצה.
  // בורר אחד לשני החלקים, ולכן הבדיקה סופרת את שניהם בכל מצב. חלק שמסנן תמיד
  // נראה בדיוק כמו חלק שאינו מסנן אף פעם.
  name: "בעיות בגיליון מסונן לאפליקציה החדשה, ואפשר להחזיר את השאר",
  async run(browser, device) {
    const { ctx, page, errors } = await open(browser, device);
    await menu(page);
    const tile = (await page.locator('[data-v="probs"]').first().innerText()).replace(/\s+/g, " ").replace(/(\d+)$/, "($1)");
    await page.locator('[data-v="probs"]').first().click();
    await page.waitForTimeout(400);
    const at = async () => [await page.locator("[data-fixmail]").count(), await page.locator(".qitem [data-open]").count()];
    const [mNew, dNew] = await at();
    await page.locator("#fApp").selectOption("");
    await page.waitForTimeout(400);
    const [mAll, dAll] = await at();
    await page.locator("#fApp").selectOption("old");
    await page.waitForTimeout(400);
    const [mOld, dOld] = await at();
    await ctx.close();
    return {
      ok: /\(4\)/.test(tile) && mNew === 1 && dNew === 3 && mAll === 2 && dAll === 3 &&
          mOld === 1 && dOld === 0 && errors.length === 0,
      detail: `האריח "${tile.trim()}" · חדשה ${mNew}+${dNew} · הכל ${mAll}+${dAll} · קג'אבי ${mOld}+${dOld} · שגיאות ${errors[0] || "אין"}`,
    };
  },
});

CHECKS.push({
  // רון, 5 בספטמבר 2026: "אני רוצה כפתור התעלמות, יש שם מיילים לבדיקה אני לא
  // צריך את זה." ההתעלמות תקפה למצב שהיה כשלחצו עליה, ולכן שינוי בשורות שלה
  // מחזיר אותה לרשימה ואומר לה למה. "שתחזור."
  name: "התעלמות מסתירה, אומרת כמה הוסתרו, ומחזירה את מי שהמצב שלה השתנה",
  async run(browser, device) {
    const { ctx, page, errors, posts } = await open(browser, device, (d) => {
      const w = (em) => d.women.find((x) => x.email === em);
      w("twin-a@test.com").ign = { by: "טלי", at: "2026-09-05T06:00:00.000Z", on: true, stale: false };
      w("twin-b@test.com").ign = { by: "טלי", at: "2026-09-05T06:00:00.000Z", on: false, stale: true };
      return d;
    });
    // המספר על הכפתור סופר את המוצגות בלבד: אחת מוסתרת, ולכן 3 במקום 4.
    await menu(page);
    const label = (await page.locator('[data-v="probs"]').first().innerText()).replace(/\s+/g, " ").trim().replace(/(\d+)$/, "($1)");
    await page.locator('[data-v="probs"]').first().click();
    await page.waitForTimeout(400);
    const shown = await page.locator(".qitem [data-open]").count();
    const line = (await page.locator(".ignline").first().innerText()).replace(/\s+/g, " ");
    // מי שחזרה מעצמה חייבת לומר למה, אחרת דברים חוזרים והמשרד לא יודע מדוע.
    const back = await page.locator(".ignback").count();
    // ההצגה מגלה את המוסתרת, ואצלה הכפתור הוא ביטול ולא התעלמות.
    await page.locator("[data-ignopen]").first().click();
    await page.waitForTimeout(400);
    const afterOpen = await page.locator(".qitem [data-open]").count();
    const off = await page.locator('[data-ignoff="dup:twin-a@test.com"]').count();
    // ולחיצה על התעלמות שולחת בדיוק את מי שנלחצה.
    await page.locator('[data-ignon="dup:dup@test.com"]').first().click();
    await page.waitForTimeout(600);
    await ctx.close();
    const sent = posts.filter((p) => p.ignore)[0] || null;
    return {
      ok: /\(3\)/.test(label) && shown === 2 && /1 מוסתרות/.test(line) && back === 1 &&
          afterOpen === 3 && off === 1 &&
          !!sent && sent.ignore.kind === "dup" && sent.ignore.id === "dup@test.com" && sent.ignore.on === true &&
          errors.length === 0,
      detail: `האריח "${label}" · מוצגות ${shown} · "${line}" · חזרו ${back} · אחרי הצגה ${afterOpen} · ביטול ${off} · נשלח ${JSON.stringify(sent)} · שגיאות ${errors[0] || "אין"}`,
    };
  },
}, {

  // הכל בתוך המסך ולא בכרטיס. רון, 4 בספטמבר 2026: "אי אפשר לצרף כבר את אלה
  // שחסרות מייל לאותו כפתור של כל הבעיות בקובץ?"
  name: "בעיות בגיליון: שני החלקים במסך אחד, וכל כפילות אומרת מה כפול",
  async run(browser, device) {
    const { ctx, page, errors } = await open(browser, device);
    await menu(page);
    const chip = page.locator('[data-v="probs"]').first();
    const label = (await chip.innerText()).replace(/\s+/g, " ").trim().replace(/(\d+)$/, "($1)");
    await chip.click();
    await page.waitForTimeout(400);
    const secs = await page.locator(".psec").allInnerTexts();
    const mail = await page.locator("[data-fixmail]").count();
    const box = async (em) => (await page.locator(".qitem", { has: page.locator(`[data-open="${em}"]`) })
      .locator(".dupbox").first().innerText()).replace(/\s+/g, " ");
    // המייל הכפול: בכמה שורות היא יושבת, מה כתוב בכל אחת, ובאיזו משתמשים.
    const boxA = await box("dup@test.com");
    // הטלפון הכפול: הכתובת השנייה שיושבת על אותו מספר.
    const boxB = await box("twin-a@test.com");
    // ופתיחת הכרטיס מתוך המסך חייבת באמת לצאת ממנו.
    await page.locator('[data-open="dup@test.com"]').first().click();
    await page.waitForTimeout(400);
    const card = await page.locator(".card.open").count();
    await ctx.close();
    const okSec = secs.length === 2 && secs[0].includes("חסר מייל (1)") && secs[1].includes("כפילות בגיליון (3)");
    const okA = boxA.includes("ב-2 שורות") && boxA.includes("14.06.2026") && boxA.includes("13.09.2026");
    const okB = boxB.includes("כתובת מייל אחרת") && boxB.includes("twin-b@test.com");
    return {
      ok: /\(4\)/.test(label) && okSec && mail === 1 && okA && okB && card === 1 && errors.length === 0,
      detail: `האריח "${label}" · חלקים ${JSON.stringify(secs)} · מייל ${okA ? "אומר" : boxA} · טלפון ${okB ? "אומר" : boxB} · כרטיס ${card} · שגיאות ${errors[0] || "אין"}`,
    };
  },
}, {
  // v8.37: "פרטים" בתור המענה מציג את אותה שורה ואותה קופסה של הכרטיס: מסלול, מחזור,
  // שבוע ויום, גישה עד, ו"מה יש לה עכשיו". רון: "שיהיה רשום לי באיזה תוכנית היא נמצאת
  // ומתי התחילה". שני הצדדים: לפני ההקשה על "פרטים" שום דבר מזה אינו מוצג.
  name: "תור המענה: הפרטים מציגים את התוכנית, המחזור וגישה עד",
  async run(browser, device) {
    const { ctx, page, errors } = await open(browser, device, (d) => {
      d.women[1].state = { allowed: true, open360Base: true, open360: true, product: "360" };
      d.women[1].accessUntil = "2026-11-17";
      d.__queue = { "ronit@test.com": { notes: [{ id: "n1", at: "2026-08-25T10:00:00Z", text: "שאלה לבדיקה" }], replies: [] } };
      return d;
    });
    await page.locator('[data-v="notes"]').click();
    await page.waitForTimeout(400);
    const before = (await page.locator(".qinfo").count());
    await page.locator('[data-qinfo="ronit@test.com"]').first().click();
    await page.waitForTimeout(400);
    const box = page.locator(".qinfo").first();
    const t = (await box.count()) ? (await box.innerText()).replace(/\s+/g, " ") : "";
    await ctx.close();
    const want = ["סולו 6", "מחזור 09.08.2026", "שבוע", "גישה עד 17.11.2026", "מה יש לה עכשיו", "09.08.2026 עד", "המסך שהיא רואה"];
    const miss = want.filter((x) => !t.includes(x));
    return { ok: before === 0 && miss.length === 0 && errors.length === 0, detail: `לפני ${before} · חסר ${JSON.stringify(miss)} · "${t.slice(0, 160)}"${errors.length ? " · " + errors[0] : ""}` };
  },
}, {
  // v8.82: "לכרטיס שלה" בתור ההערות. רון: "מעבר ישירות לכרטיס הלקוח". נפתח על "פרטים",
  // והחזרה מחזירה לתור ולא לרשימה. שני הצדדים: כרטיס שנפתח מהרשימה חוזר לרשימה כמו קודם.
  name: "תור המענה: לכרטיס שלה, וחזרה לתור",
  async run(browser, device) {
    const { ctx, page, errors } = await open(browser, device, (d) => {
      d.__queue = { "ronit@test.com": { notes: [{ id: "n1", at: "2026-08-25T10:00:00Z", text: "שאלה לבדיקה" }], replies: [] } };
      return d;
    });
    await page.locator('[data-v="notes"]').click();
    await page.waitForTimeout(400);
    const btn = await page.locator('[data-qcard="ronit@test.com"]').innerText();
    await page.locator('[data-qcard="ronit@test.com"]').click();
    await page.waitForTimeout(400);
    const open1 = await page.locator(".card.open").count();
    const tab = await page.locator('.card.open [data-tab="info"].on, .card.open [data-tab="info"][aria-selected="true"], .card.open .tabs .on').first().innerText().catch(() => "");
    const back = await page.locator(".card.open [data-back]").innerText();
    await page.locator(".card.open [data-back]").click();
    await page.waitForTimeout(400);
    const inQueue = await page.locator('[data-qcard="ronit@test.com"]').count();
    await page.goto(BASE, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(600);
    await page.locator('[data-open="ronit@test.com"]').first().click();
    await page.waitForTimeout(400);
    const back2 = await page.locator(".card.open [data-back]").innerText();
    await ctx.close();
    const ok = btn === "לכרטיס שלה" && open1 === 1 && tab.trim() === "פרטים" && back.includes("חזרה להערות") && inQueue === 1 && back2.includes("חזרה לרשימה") && errors.length === 0;
    return { ok, detail: `כפתור "${btn}" · כרטיס ${open1} · לשונית "${tab.trim()}" · "${back}" · בתור ${inQueue} · מהרשימה "${back2}"${errors.length ? " · " + errors[0] : ""}` };
  },
}, {
  // v8.44: מבצע בלאק נובמבר בכרטיס, ב"מה יש לה עכשיו" וביומן. שני הצדדים: מי שקנתה במבצע
  // רואה את השורה, ומי שלא, לא.
  name: "מבצע בלאק נובמבר: שורה בכרטיס וביומן",
  async run(browser, device) {
    const { ctx, page, errors } = await open(browser, device, (d) => {
      d.women[1].bf26 = { paidAt: "2026-11-05T10:00:00Z", order: "o1" };
      d.women[1].log = [{ at: "2026-11-05T10:00:01Z", by: "מערכת", field: "bf26", to: "o1" }];
      return d;
    });
    await page.locator('[data-open="ronit@test.com"]').first().click();
    await page.waitForTimeout(400);
    const card0 = (await page.locator(".card.open").innerText()).replace(/\s+/g, " ");
    await page.locator('.card.open [data-tab="log"]').first().click();
    await page.waitForTimeout(300);
    const card = card0 + " | " + (await page.locator(".card.open").innerText()).replace(/\s+/g, " ");
    await page.goto(BASE, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(600);
    await page.locator('[data-open="lior5066@gmail.com"]').first().click();
    await page.waitForTimeout(400);
    const other = (await page.locator(".card.open").innerText()).replace(/\s+/g, " ");
    await ctx.close();
    const ok = card.includes("מבצע בלאק נובמבר +3 חודשים") && card.includes("מבצע בלאק נובמבר · +3 חודשים") && !other.includes("בלאק נובמבר") && errors.length === 0;
    return { ok, detail: `שורה ${card.includes("מבצע בלאק נובמבר +3 חודשים")} · יומן ${card.includes("מבצע בלאק נובמבר · +3 חודשים")} · אחרת ${!other.includes("בלאק נובמבר")}${errors.length ? " · " + errors[0] : ""}` };
  },
}, {
  // v8.71: היומן המלא. שורות ממניצ'ט ומהקניות ממוזגות עם יומן המשרד לפי זמן, החדש למעלה.
  // שני הצדדים: אישה עם יומן רואה את השורות בסדר, ואחרת בלי יומן אינה רואה אף אחת.
  name: "יומן מלא: שינויים ממניצ'ט וקניות, לפי זמן",
  async run(browser, device) {
    const { ctx, page, errors } = await open(browser, device, (d) => {
      d.women[1].log = [{ at: "2026-11-20T10:00:00Z", by: "טלי", field: "group", from: "", to: "א" }];
      d.__hist = { "ronit@test.com": [
        { at: "2026-11-23T10:00:00Z", by: "מניצ'ט", field: "mc:cancelled", to: "" },
        { at: "2026-11-22T10:00:00Z", by: "דף התשלום", field: "buy", to: "SMART", order: "o1" },
        { at: "2026-11-01T10:00:00Z", field: "mc:join", to: "2026-11-01" },
      ] };
      return d;
    });
    await page.locator('[data-open="ronit@test.com"]').first().click();
    await page.waitForTimeout(500);
    await page.locator('.card.open [data-tab="log"]').first().click();
    await page.waitForTimeout(300);
    const card = (await page.locator(".card.open").innerText()).replace(/\s+/g, " ");
    await page.goto(BASE, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(600);
    await page.locator('[data-open="lior5066@gmail.com"]').first().click();
    await page.waitForTimeout(500);
    await page.locator('.card.open [data-tab="log"]').first().click();
    await page.waitForTimeout(300);
    const other = (await page.locator(".card.open").innerText()).replace(/\s+/g, " ");
    await ctx.close();
    const a = card.indexOf("מניצ'ט · הביטול של 360 הוסר"), b = card.indexOf("דף התשלום · קנתה סמארט"),
      c = card.indexOf("טלי · שינתה את הקבוצה"), e = card.indexOf("מניצ'ט · נרשמה, מחזור של 01.11.2026");
    const ok = a >= 0 && b > a && c > b && e > c && !other.includes("קנתה סמארט") && errors.length === 0;
    return { ok, detail: `סדר ${[a, b, c, e].join(",")} · אחרת ${!other.includes("קנתה סמארט")} · "${card.slice(0, 200)}"${errors.length ? " · " + errors[0] : ""}` };
  },
}, {
  // v8.43: תג המסלול בשורת השם בתור המענה, בלי "פרטים", ו"מניצ'ט" במקום "וואטסאפ" בכל
  // המסך. שני הצדדים: נמצאה, ונפתחת השיחה שלה במניצ'ט · לא נמצאה, והחלון נסגר עם הודעה.
  name: "תור המענה: תג המסלול, וכפתור מניצ'ט שפותח את השיחה",
  async run(browser, device) {
    const { ctx, page, errors } = await open(browser, device, (d) => {
      d.women[1].solo = 10;
      d.__queue = { "ronit@test.com": { notes: [{ id: "n1", at: "2026-08-25T10:00:00Z", text: "שאלה לבדיקה" }], replies: [] } };
      return d;
    });
    let found = true;
    await ctx.route("**/api/admin?*mc=*", (route) => route.fulfill({ status: 200, contentType: "application/json",
      body: JSON.stringify(found ? { ok: true, found: true, id: "123456789", tags: {} } : { ok: true, found: false }) }));
    await ctx.route("https://app.manychat.com/**", (route) => route.fulfill({ status: 200, contentType: "text/html", body: "<p>mc</p>" }));
    const alerts = [];
    page.on("dialog", (dlg) => alerts.push(dlg.message()));
    await page.locator('[data-v="notes"]').click();
    await page.waitForTimeout(400);
    const who = (await page.locator(".qitem .qwho").first().innerText()).replace(/\s+/g, " ");
    const html = await page.content();
    const btn = page.locator(".qitem [data-mcopen]").first();
    const label = (await btn.innerText()).trim();
    const [pop] = await Promise.all([page.waitForEvent("popup", { timeout: 5000 }), btn.click()]);
    await pop.waitForURL(/manychat\.com/, { timeout: 5000 }).catch(() => {});
    const popUrl = pop.url();
    found = false;
    const [pop2] = await Promise.all([page.waitForEvent("popup", { timeout: 5000 }), btn.click()]);
    await page.waitForTimeout(800);
    const closed = pop2.isClosed();
    await ctx.close();
    const ok = who.includes("SMART") && !html.includes("wa.me") && label === "מניצ'ט"
      && popUrl === "https://app.manychat.com/fb111742985290180/chat/123456789"
      && closed && alerts.some((m) => m.includes("לא נמצאה רשומה במניצ'ט")) && errors.length === 0;
    return { ok, detail: `שורה "${who.slice(0, 60)}" · wa.me ${html.includes("wa.me")} · "${label}" · ${popUrl} · נסגר ${closed} · ${JSON.stringify(alerts)}${errors.length ? " · " + errors[0] : ""}` };
  },
}, {
  // שאלה שהגיעה בוואטסאפ או במייל. בודק את שני הצדדים באותה הרצה, כי טופס שנפתח
  // תמיד נראה בדיוק כמו טופס שאינו נפתח אף פעם, וכפתור שליחה שקיים תמיד נראה בדיוק
  // כמו אחד שמופיע רק אחרי זיהוי.
  name: "שאלה מבחוץ: הטקסט נשמר, והשליחה נפתחת רק אחרי שזיהו אותה",
  async run(browser, device) {
    const { ctx, page, errors, posts } = await open(browser, device);
    await page.locator('[data-v="notes"]').click();
    await page.waitForTimeout(300);
    await page.locator("[data-outopen]").click();
    await page.waitForTimeout(250);
    // מקלידים תו-תו ולא ב-fill, כי כתיבה בבת אחת מדלגת בדיוק על המסלול שנשבר:
    // המסך נצבע מחדש בכל הקשה, וטקסט שיושב רק בתיבה היה נמחק תחת האצבע.
    await page.locator("#out_q").click();
    await page.keyboard.type("החלבון יצא לי נמוך", { delay: 25 });
    await page.waitForTimeout(250);
    const kept = await page.locator("#out_q").inputValue();
    // לפני זיהוי: אין שליחה אליה, רק העתקה.
    await page.locator("[data-outdraft]").click();
    await page.waitForTimeout(400);
    const ans1 = await page.locator("#out_a").inputValue().catch(() => "");
    const sendBefore = await page.locator("[data-outsend]").count();
    const copyBefore = await page.locator("[data-outcopy]").count();
    // ואחרי שמזהים אותה, השליחה נפתחת.
    await page.locator("#out_f").click();
    await page.keyboard.type("אורלי", { delay: 40 });
    await page.waitForTimeout(400);
    const hits = await page.locator("[data-outpick]").count();
    if (hits) await page.locator("[data-outpick]").first().click();
    await page.waitForTimeout(300);
    const sendAfter = await page.locator("[data-outsend]").count();
    const ansKept = await page.locator("#out_a").inputValue().catch(() => "");
    if (sendAfter) { await page.locator("[data-outsend]").click(); await page.waitForTimeout(500); }
    const sent = posts.filter((b) => b && b.outside)[0] || null;
    await ctx.close();
    const ok = kept === "החלבון יצא לי נמוך" && ans1 === "תשובה מנוסחת לבדיקה"
      && sendBefore === 0 && copyBefore === 1 && hits >= 1 && sendAfter === 1
      && ansKept === "תשובה מנוסחת לבדיקה"
      && !!sent && sent.outside.text === "החלבון יצא לי נמוך" && sent.outside.answer === "תשובה מנוסחת לבדיקה"
      && errors.length === 0;
    return {
      ok,
      detail: `נשמר "${kept}" · טיוטה "${ans1}" · שליחה לפני ${sendBefore} אחרי ${sendAfter} · העתקה ${copyBefore} · התאמות ${hits} · נשלח ${sent ? "כן" : "לא"} · שגיאות ${errors[0] || "אין"}`,
    };
  },
}, {
  name: "אפשר להקליד שם מלא עם רווח בשורת החיפוש",
  async run(browser, device) {
    const { ctx, page, errors } = await open(browser, device);
    if (device.isMobile) { await ctx.close(); return { ok: true, skip: true, detail: "נבדק במחשב" }; }
    await page.locator("#q").click();
    await page.keyboard.type("אורלי לוי", { delay: 60 });
    await page.waitForTimeout(500);
    const val = await page.locator("#q").inputValue();
    const rows = await page.locator("[data-open]").count();
    // ואות גדולה נשארת גדולה מתחת לאצבע, כי גם היא נמחקה שם.
    await page.locator("#q").fill("");
    await page.keyboard.type("Lior", { delay: 60 });
    await page.waitForTimeout(400);
    const caps = await page.locator("#q").inputValue();
    await ctx.close();
    return {
      ok: val === "אורלי לוי" && rows === 1 && caps === "Lior" && errors.length === 0,
      detail: `בשדה "${val}" · תוצאות ${rows} · אותיות גדולות "${caps}" · שגיאות ${errors[0] || "אין"}`,
    };
  },
});

// v7.66: שורת המצב של מניצ'ט לכולן, וכפתור הייבוא למנהל בלבד. **שני הצדדים באותה הרצה.**
CHECKS.push({
  name: "מניצ'ט: שורת מצב, וייבוא למנהל בלבד",
  async run(browser, device) {
    const MC = { ok: true, fromMc: 1240, last: Date.now(), days: [{ same: 830, diff: 3, onlySheet: 12, onlyMc: 0 }] };
    const o = await open(browser, device, (d) => Object.assign(d, { __mc: MC }));
    await o.page.waitForTimeout(500);
    await menu(o.page);
    await o.page.locator('[data-mcshow="1"]').click();
    await o.page.waitForTimeout(300);
    const txt = await o.page.locator("body").innerText();
    const line = txt.includes("עדכון ישיר ממניצ'ט · התקבלו 1,240 נשים") && txt.includes("היום: 830 זהות · 3 פערים · 12 חסרות במניצ'ט · 0 רק במניצ'ט");
    const btn = o.page.locator("[data-mcimport]");
    const hasBtn = await btn.count() === 1;
    if (hasBtn) { await btn.click(); await o.page.waitForTimeout(600); }
    const after = await o.page.locator("body").innerText();
    const result = after.includes("יובאו 2,485 שורות · 0 שורות ממניצ'ט נשארו כמו שהיו") && o.posts.some((p) => p.mcImport === true);
    await o.ctx.close();
    const c = await open(browser, device, (d) => Object.assign(d, { owner: false, __mc: MC }));
    await c.page.waitForTimeout(500);
    await menu(c.page);
    await c.page.locator('[data-mcshow="1"]').click();
    await c.page.waitForTimeout(300);
    const clerkLine = (await c.page.locator("body").innerText()).includes("התקבלו 1,240 נשים");
    const clerkBtn = await c.page.locator("[data-mcimport]").count();
    await c.ctx.close();
    const errs = o.errors.concat(c.errors);
    return { ok: line && hasBtn && result && clerkLine && clerkBtn === 0 && !errs.length,
      detail: `שורה ${line} · כפתור ${hasBtn} · תוצאה ${result} · פקידה רואה שורה ${clerkLine} וכפתורים ${clerkBtn} · שגיאות ${errs[0] || "אין"}` };
  },
});

// v8.02: תיקון שמות מהאקסל, למנהל בלבד. "תקני את כולן" ממשיך לבד עד הסוף, בחירה מהאקסל,
// שם שהוקלד נשמר גם כשהמסך מצויר מחדש, והפקידה אינה רואה את הכפתור. **שני הצדדים באותה הרצה.**
CHECKS.push({
  name: "תיקון שמות מהאקסל",
  async run(browser, device) {
    const o = await open(browser, device);
    const item = (phone, cat, extra) => ({ phone, email: phone + "@t.com", start: "2026-10-04", cur: { first: "iPhone", last: "" }, cat, ...extra });
    const REP = { ok: true, at: new Date().toISOString(), excelRows: 900, items: [
      item("1", "excel", { to: { first: "מיה", last: "ביטון" } }),
      item("2", "excel", { to: { first: "רוית", last: "יוסף" } }),
      item("3", "clean", { to: { first: "טלי", last: "נוטמן" } }),
      item("4", "conflict", { options: [{ first: "דנה", last: "כהן" }, { first: "דנה", last: "לוי" }], suggest: { first: "דנה", last: "כהן" }, mc: { first: "דני", last: "כהן" } }),
      item("5", "mc", { suggest: { first: "שרה", last: "אבן" } }),
    ] };
    const posts = [];
    let fixCalls = 0;
    await o.ctx.route("**/api/**", (route) => {
      const url = route.request().url();
      if (!url.includes("namefix")) return route.fallback();
      const json = (b) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(b) });
      if (route.request().method() === "GET") return json(REP);
      const b = JSON.parse(route.request().postData() || "{}");
      posts.push(b);
      if (b.fixAll) { fixCalls++; return json(fixCalls === 1 ? { ok: true, fixed: ["1", "2"], failed: [], more: true } : { ok: true, fixed: ["3"], failed: [], more: false }); }
      return json({ ok: true });
    });
    const p = o.page;
    await menu(p);
    await p.locator('[data-nfopen="1"]').click();
    await p.waitForTimeout(600);
    const txt = () => p.locator("body").innerText();
    const counts0 = (await txt()).includes("לתיקון אוטומטי: 3 · לבחירה שלך: 1 · לבירור ידני: 1");
    const btn0 = (await txt()).includes("תקני את כל ה-3");
    await p.locator("[data-nfall]").click();
    await p.waitForTimeout(800);
    const after = await txt();
    const allDone = after.includes("לתיקון אוטומטי: 0 · לבחירה שלך: 1 · לבירור ידני: 1") && fixCalls === 2 && !(await p.locator("[data-nfall]").count());
    // שם שהוקלד, ואז פעולה אחרת שמציירת את המסך מחדש.
    const pre = await p.locator('[data-nffirst="5"]').inputValue();
    await p.locator('[data-nflast="5"]').fill("אבן-חן");
    await p.locator('[data-nfpick="4"][data-nfi="1"]').click();
    await p.waitForTimeout(300);
    await p.locator('[data-nfbulk="choose"]').click();
    await p.waitForTimeout(500);
    const picked = posts.some((b) => b.setName && b.setName.phone === "4" && b.setName.first === "דנה" && b.setName.last === "לוי");
    const rowGone = !(await p.locator('[data-nfrow="4"]').count());
    const kept = await p.locator('[data-nflast="5"]').inputValue();
    await p.locator('[data-nfsave="5"]').click();
    await p.waitForTimeout(500);
    const saved = posts.some((b) => b.setName && b.setName.phone === "5" && b.setName.first === "שרה" && b.setName.last === "אבן-חן");
    await o.ctx.close();
    const c = await open(browser, device, (d) => Object.assign(d, { owner: false }));
    await menu(c.page);
    const clerk = await c.page.locator("[data-nfopen]").count();
    await c.ctx.close();
    const errs = o.errors.concat(c.errors);
    return { ok: counts0 && btn0 && allDone && pre === "שרה" && picked && rowGone && kept === "אבן-חן" && saved && clerk === 1 && !errs.length,
      detail: `מספרים ${counts0} · כפתור ${btn0} · כולן ${allDone} (${fixCalls} קריאות) · מוכן מראש "${pre}" · בחירה ${picked} · שורה ירדה ${rowGone} · נשמר בהקלדה "${kept}" · נשמר ${saved} · פקידה ${clerk} · שגיאות ${errs[0] || "אין"}` };
  },
});

// v8.06: בחירה מרובה. **שני הצדדים**: מה שמסומן נשמר בלחיצה אחת, עם השם שנבחר, ומה שבוטל
// אינו נשלח. ובבירור ידני, שורה בלי שם אינה מסומנת ואינה נשלחת.
CHECKS.push({
  name: "תיקון שמות: בחירה מרובה",
  async run(browser, device) {
    const o = await open(browser, device);
    const it = (phone, cat, extra) => ({ phone, email: phone + "@t.com", start: "2026-10-04", cur: { first: "x", last: "" }, cat, ...extra });
    const REP = { ok: true, at: new Date().toISOString(), excelRows: 9, items: [
      it("11", "conflict", { options: [{ first: "דנה", last: "כהן" }, { first: "דנה", last: "לוי" }], suggest: { first: "דנה", last: "כהן" }, mc: { first: "ד", last: "" } }),
      it("12", "conflict", { options: [{ first: "רות", last: "אבן" }, { first: "רותי", last: "אבן" }], suggest: { first: "רות", last: "אבן" }, mc: { first: "ר", last: "" } }),
      it("13", "conflict", { options: [{ first: "נגה", last: "בר" }, { first: "נוגה", last: "בר" }], suggest: { first: "נגה", last: "בר" }, mc: { first: "נ", last: "" } }),
      it("21", "mc", { suggest: { first: "שרה", last: "אבן" } }),
      it("22", "manual", { why: "noname" }),
      it("23", "mc", { suggest: { first: "לאה", last: "גל" } }),
    ] };
    const posts = [];
    await o.ctx.route("**/api/**", (route) => {
      const url = route.request().url();
      if (!url.includes("namefix")) return route.fallback();
      if (route.request().method() === "GET") return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(REP) });
      posts.push(JSON.parse(route.request().postData() || "{}"));
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
    });
    const p = o.page;
    await menu(p);
    await p.locator('[data-nfopen="1"]').click();
    await p.waitForTimeout(500);
    const txt = () => p.locator("body").innerText();
    const t0 = await txt();
    const c0 = t0.includes("שמירת המסומנות (3)") && t0.includes("שמירת המסומנות (2)");
    const noName = !(await p.locator('[data-nfsel="22"]').isChecked());
    await p.locator('[data-nfpick="12"][data-nfi="1"]').click();
    await p.waitForTimeout(200);
    await p.locator('[data-nfsel="13"]').uncheck();
    await p.waitForTimeout(200);
    const c1 = (await txt()).includes("שמירת המסומנות (2)");
    await p.locator('[data-nfbulk="choose"]').click();
    await p.waitForTimeout(800);
    const names = posts.filter((b) => b.setName).map((b) => b.setName.phone + ":" + b.setName.first + " " + b.setName.last);
    const chooseOk = names.join("|") === "11:דנה כהן|12:רותי אבן";
    const left13 = await p.locator('[data-nfrow="13"]').count() === 1 && !(await p.locator('[data-nfrow="11"]').count());
    await p.locator('[data-nfbulk="manual"]').click();
    await p.waitForTimeout(800);
    const names2 = posts.filter((b) => b.setName).map((b) => b.setName.phone).slice(2).join(",");
    const manualOk = names2 === "21,23" && await p.locator('[data-nfrow="22"]').count() === 1;
    await p.locator('[data-nfselall="choose"][data-v="1"]').click();
    await p.waitForTimeout(200);
    const all = await p.locator('[data-nfsel="13"]').isChecked();
    await o.ctx.close();
    const ok = c0 && noName && c1 && chooseOk && left13 && manualOk && all && !o.errors.length;
    return { ok, detail: `מונים ${c0} · בלי שם לא מסומנת ${noName} · אחרי ביטול ${c1} · נשלחו "${names.join("|")}" · נשארה ${left13} · ידני "${names2}" ${manualOk} · סימון הכל ${all} · שגיאות ${o.errors[0] || "אין"}` };
  },
});

// v8.05: בדב הכפתורים אינם שומרים, והמסך אומר את זה ולא "לא נשמר". **שני הצדדים**: תשובת
// "preview" מקבלת את הנוסח של הדב, ותקלה רגילה את הנוסח הקיים. בחלונית ובשורה של "תקני את כולן".
CHECKS.push({
  name: "תיקון שמות: ההודעה בדב",
  async run(browser, device) {
    const o = await open(browser, device);
    const REP = { ok: true, at: new Date().toISOString(), excelRows: 9, items: [
      { phone: "1", email: "1@t.com", start: "2026-10-04", cur: { first: "x", last: "" }, cat: "excel", to: { first: "מיה", last: "ביטון" } },
      { phone: "5", email: "5@t.com", start: "2026-10-04", cur: { first: "x", last: "" }, cat: "mc", suggest: { first: "שרה", last: "אבן" } },
    ] };
    let mode = "preview";
    await o.ctx.route("**/api/**", (route) => {
      const url = route.request().url();
      if (!url.includes("namefix")) return route.fallback();
      if (route.request().method() === "GET") return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(REP) });
      return mode === "preview"
        ? route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ ok: false, error: "preview" }) })
        : route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ ok: false, error: "x" }) });
    });
    const alerts = [];
    o.page.on("dialog", (d) => { alerts.push(d.message()); });
    const p = o.page;
    await menu(p);
    await p.locator('[data-nfopen="1"]').click();
    await p.waitForTimeout(500);
    await p.locator('[data-nfsave="5"]').click();
    await p.waitForTimeout(500);
    mode = "fail";
    await p.locator('[data-nfsave="5"]').click();
    await p.waitForTimeout(500);
    mode = "preview";
    await p.locator("[data-nfall]").click();
    await p.waitForTimeout(500);
    const runTxt = await p.locator("body").innerText();
    await o.ctx.close();
    const DEV = "בדב הכפתורים אינם שומרים. השמירה פועלת בייצור בלבד.", FAIL = "לא נשמר. אפשר לנסות שוב בעוד רגע.";
    const ok = alerts[0] === DEV && alerts[1] === FAIL && runTxt.includes(DEV) && !o.errors.length;
    return { ok, detail: `חלונית בדב "${alerts[0]}" · תקלה "${alerts[1]}" · שורת "כולן" ${runTxt.includes(DEV)} · שגיאות ${o.errors[0] || "אין"}` };
  },
});

// **המנוי החודשי בכרטיס. v8.10.** שני הצדדים באותה הרצה: אישה עם מנוי מקבלת את השורה ואת
// הכפתור, ואישה בלי מנוי אינה מקבלת כלום. **וביטול שנכשל אצל קארדקום נאמר כנכשל**, ולא
// מוצג כמבוטל. קופסה שנעלמת תמיד נראית בדיוק כמו קופסה שאינה מרונדרת אף פעם.
CHECKS.push({
  name: "מנוי חודשי: השורה, הכפתור, וביטול שנכשל",
  async run(browser, device) {
    const SUB = { status: "active", paidUntil: "2026-11-16", lastCharge: "2026-10-12", firstCharge: "2026-09-12", count: 2, cancelledAt: "", cancelledBy: "", payEmail: "other@gmail.com", matched: "phone", nextCharge: "2026-11-12" };
    const patch = (d) => { d.women[0].sub = SUB; d.women[0].ai = { photos: 70, today: 2, subPhotos: 4 }; d.aiLimits = { photos: 70, day: 30, subPhotos: 30 }; return d; };
    const o = await open(browser, device, patch);
    const alerts = [];
    o.page.on("dialog", (dlg) => alerts.push(dlg.message()));
    let payOk = false;
    await o.ctx.route("**/api/**", (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      let b = {}; try { b = JSON.parse(route.request().postData() || "{}"); } catch (e) {}
      if (!b.subCancel) return route.fallback();
      o.posts.push(b);
      return route.fulfill({ status: payOk ? 200 : 502, contentType: "application/json", body: JSON.stringify(payOk ? { ok: true, paidUntil: "2026-11-16", cancelledAt: "2026-10-12", saved: true } : { ok: false, error: "pay_failed" }) });
    });
    await o.page.locator('[data-open="lior5066@gmail.com"]').first().click();
    await o.page.waitForTimeout(400);
    const card = await o.page.locator(".card.open").innerText();
    const btn = o.page.locator("[data-subcancel]");
    const hasBtn = await btn.count();
    // צילום לעין, רק כשמבקשים: QA_SHOT_DIR=<תיקייה>.
    if (process.env.QA_SHOT_DIR) { await o.page.locator(".statebox", { hasText: "מנוי חודשי" }).first().scrollIntoViewIfNeeded().catch(() => {}); await o.page.screenshot({ path: process.env.QA_SHOT_DIR + "/admin-sub-" + (device.name === "טלפון" ? "phone" : "desktop") + ".png" }).catch(() => {}); }
    await btn.first().click();
    await o.page.waitForTimeout(500);
    const failAlert = alerts.find((m) => m.includes("הביטול נכשל")) || "";
    const btnAfterFail = await o.page.locator("[data-subcancel]").first().textContent();
    payOk = true;
    await o.page.locator("[data-subcancel]").first().click();
    await o.page.waitForTimeout(500);
    const okAlert = alerts.find((m) => m.includes("המנוי בוטל")) || "";
    // ואישה בלי מנוי: אין קופסה ואין כפתור.
    await o.page.goto(BASE, { waitUntil: "domcontentloaded" });
    await o.page.waitForTimeout(600);
    await o.page.locator('[data-open="ronit@test.com"]').first().click();
    await o.page.waitForTimeout(400);
    const other = await o.page.locator(".card.open").innerText();
    await o.ctx.close();
    const ok = card.includes("מנוי חודשי: פעיל · החיוב הבא ב-12.11.2026") && card.includes("4 מתוך 30") && card.includes("other@gmail.com")
      && hasBtn === 1 && o.posts.filter((p) => p.subCancel === "lior5066@gmail.com").length === 2
      && failAlert.includes("שום דבר לא בוטל") && btnAfterFail === "ביטול מנוי"
      && okAlert.includes("16.11.2026") && alerts.some((m) => m.startsWith("לבטל את המנוי החודשי"))
      && !other.includes("מנוי חודשי") && !o.errors.length;
    return { ok, detail: `שורה ${card.includes("מנוי חודשי: פעיל · החיוב הבא ב-12.11.2026")} · צילומים ${card.includes("4 מתוך 30")} · כפתור ${hasBtn} · נכשל "${failAlert.slice(0, 40)}" · הצליח "${okAlert.slice(0, 30)}" · בלי מנוי ${!other.includes("מנוי חודשי")} · שגיאות ${o.errors[0] || "אין"}` };
  },
});

// **v9.08: חבילת חצי שנה עם הוראה חודשית שנשארה פתוחה.** שני הצדדים: עם הוראה פתוחה יש
// כפתור עצירה ולא כפתור ביטול, ואחרי שנעצרה אין כפתור ויש שורה.
CHECKS.push({
  name: "חבילת חצי שנה: עצירת ההוראה החודשית",
  async run(browser, device) {
    const SUB = { status: "active", plan: "half", paidUntil: "2027-06-18", lastCharge: "2026-12-03", count: 1, cancelledAt: "", payEmail: "", matched: "email", orderOpen: true, orderStoppedAt: "" };
    const o = await open(browser, device, (d) => { d.women[0].sub = SUB; return d; });
    const alerts = [];
    o.page.on("dialog", (dlg) => alerts.push(dlg.message()));
    await o.ctx.route("**/api/**", (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      let b = {}; try { b = JSON.parse(route.request().postData() || "{}"); } catch (e) {}
      if (!b.subCancel) return route.fallback();
      o.posts.push(b);
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, order: true, paidUntil: "2027-06-18", saved: true }) });
    });
    await o.page.locator('[data-open="lior5066@gmail.com"]').first().click();
    await o.page.waitForTimeout(400);
    const card = await o.page.locator(".card.open").innerText();
    const nOrder = await o.page.locator(".card.open [data-suborder]").count();
    const nCancel = await o.page.locator(".card.open [data-subcancel]").count();
    if (nOrder) await o.page.locator(".card.open [data-suborder]").first().click();
    await o.page.waitForTimeout(500);
    await o.ctx.close();
    const o2 = await open(browser, device, (d) => { d.women[0].sub = { ...SUB, orderOpen: false, orderStoppedAt: "2026-12-10" }; return d; });
    await o2.page.locator('[data-open="lior5066@gmail.com"]').first().click();
    await o2.page.waitForTimeout(400);
    const card2 = await o2.page.locator(".card.open").innerText();
    const nOrder2 = await o2.page.locator(".card.open [data-suborder]").count();
    await o2.ctx.close();
    const ok = card.includes("עדיין פתוחה") && nOrder === 1 && nCancel === 0
      && alerts.some((m) => m.startsWith("לעצור את הוראת הקבע החודשית")) && alerts.some((m) => m.includes("ההוראה החודשית נעצרה") && m.includes("18.06.2027"))
      && o.posts.filter((p) => p.subCancel === "lior5066@gmail.com").length === 1
      && nOrder2 === 0 && card2.includes("הוראה חודשית נעצרה") && card2.includes("10.12.2026") && !o.errors.length && !o2.errors.length;
    return { ok, detail: `פתוחה ${card.includes("עדיין פתוחה")} · כפתור עצירה ${nOrder} · ביטול ${nCancel} · חלוניות ${alerts.length} · אחרי ${nOrder2} / ${card2.includes("הוראה חודשית נעצרה")} · שגיאות ${o.errors[0] || o2.errors[0] || "אין"}` };
  },
});

// **כפתור ההודעה אחרי ביטול. v8.14.** מופיע רק במנוי שבוטל, ומעתיק את הנוסח שרון אישר עם השם
// ועם התאריך. ובמנוי פעיל הוא אינו קיים, כי שם היא עוד לא ביטלה.
CHECKS.push({
  name: "מנוי חודשי: הודעה אליה אחרי ביטול",
  async run(browser, device) {
    const SUB = { status: "cancelled", paidUntil: "2026-11-16", lastCharge: "2026-10-12", firstCharge: "2026-10-12", count: 1, cancelledAt: "2026-10-12", cancelledBy: "טלי", payEmail: "", matched: "email" };
    const o = await open(browser, device, (d) => { d.women[0].sub = SUB; return d; });
    await o.page.evaluate(() => { window.__copied = []; navigator.clipboard.writeText = (t) => { window.__copied.push(t); return Promise.resolve(); }; });
    await o.page.locator('[data-open="lior5066@gmail.com"]').first().click();
    await o.page.waitForTimeout(400);
    const card = await o.page.locator(".card.open").innerText();
    const btn = o.page.locator(".card.open button", { hasText: "העתקת הודעה אליה" });
    const n = await btn.count();
    const noCancel = await o.page.locator(".card.open [data-subcancel]").count();
    if (n) await btn.first().click();
    await o.page.waitForTimeout(300);
    const copied = (await o.page.evaluate(() => window.__copied))[0] || "";
    // ובמנוי פעיל אין כפתור כזה.
    await o.ctx.close();
    const o2 = await open(browser, device, (d) => { d.women[0].sub = { ...SUB, status: "active", cancelledAt: "", cancelledBy: "" }; return d; });
    await o2.page.locator('[data-open="lior5066@gmail.com"]').first().click();
    await o2.page.waitForTimeout(400);
    const n2 = await o2.page.locator(".card.open button", { hasText: "העתקת הודעה אליה" }).count();
    await o2.ctx.close();
    const WANT = "היי אורלי 🌸\nהמנוי החודשי שלך בוטל, ולא יהיו חיובים נוספים.\nהגישה שלך לאפליקציה נשארת פתוחה עד 16.11.2026, ואפשר להמשיך להשתמש בה כרגיל עד אז.\nאם תרצי לחזור בהמשך, אנחנו כאן.\nצוות מיי פריים";
    const ok = card.includes("מנוי חודשי: בוטל ב-12.10.2026 מהמסך, טלי · פתוח עד 16.11.2026") && n === 1 && noCancel === 0 && copied === WANT && n2 === 0 && !o.errors.length && !o2.errors.length;
    return { ok, detail: `שורה ${card.includes("בוטל ב-12.10.2026 מהמסך, טלי · פתוח עד 16.11.2026")} · כפתור ${n} · ביטול ${noCancel} · הועתק ${copied === WANT ? "נכון" : JSON.stringify(copied.slice(0, 60))} · בפעיל ${n2} · שגיאות ${o.errors[0] || o2.errors[0] || "אין"}` };
  },
});

// **חברה מביאה חברה בכרטיס. v8.41.** הקוד מוצג, חיפוש לפי קוד מוצא אותה, ושיוך ידני שולח
// את המייל שלה ואת מה שהוקלד. ושני הצדדים: אישה שכבר הגיעה דרך חברה אינה מקבלת שדה שיוך,
// ואישה שאינה בסמארט אינה מקבלת קופסה בכלל.
CHECKS.push({
  name: "חברה מביאה חברה: קוד, חיפוש ושיוך ידני",
  async run(browser, device) {
    const patch = (d) => {
      d.women[0].solo = 10; d.women[0].refCode = "MAYA22";
      d.women[0].ref = { friends: 0, months: 0, days: 28, from: "" };
      return d;
    };
    const o = await open(browser, device, patch);
    const alerts = [];
    o.page.on("dialog", (dlg) => alerts.push(dlg.message()));
    await o.ctx.route("**/api/**", (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      let b = {}; try { b = JSON.parse(route.request().postData() || "{}"); } catch (e) {}
      if (!b.refLink) return route.fallback();
      o.posts.push(b);
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, from: "noa@test.com", friend: b.refLink, months: 1 }) });
    });
    await o.page.fill("#q", "maya22");
    await o.page.waitForTimeout(400);
    const found = await o.page.locator('[data-open="lior5066@gmail.com"]').count();
    await o.page.locator('[data-open="lior5066@gmail.com"]').first().click();
    await o.page.waitForTimeout(400);
    const card = await o.page.locator(".card.open").innerText();
    await o.page.fill('.card.open input[id^="rl_"]', "noa@test.com");
    await o.page.locator(".card.open [data-reflink]").first().click();
    await o.page.waitForTimeout(500);
    const post = o.posts.find((p) => p.refLink) || {};
    await o.ctx.close();
    // מי שכבר הגיעה דרך חברה: אין שדה שיוך. ומי שאינה בסמארט: אין קופסה.
    const o2 = await open(browser, device, (d) => { d.women[0].solo = 10; d.women[0].refCode = "MAYA22"; d.women[0].ref = { friends: 0, months: 1, days: 0, from: "noa@test.com" }; return d; });
    await o2.page.locator('[data-open="lior5066@gmail.com"]').first().click();
    await o2.page.waitForTimeout(400);
    const linkedField = await o2.page.locator(".card.open [data-reflink]").count();
    await o2.page.goto(BASE, { waitUntil: "domcontentloaded" });
    await o2.page.waitForTimeout(600);
    await o2.page.locator('[data-open="ronit@test.com"]').first().click();
    await o2.page.waitForTimeout(400);
    const other = await o2.page.locator(".card.open").innerText();
    await o2.ctx.close();
    const ok = found >= 1 && card.includes("MAYA22") && card.includes("הטבת נובמבר") && card.includes("+28 יום")
      && post.refLink === "lior5066@gmail.com" && post.refFrom === "noa@test.com"
      && alerts.some((m) => m.startsWith("לשייך אותה")) && alerts.some((m) => m.includes("שויכה"))
      && linkedField === 0 && !other.includes("הקוד שלה") && !o.errors.length && !o2.errors.length;
    return { ok, detail: `חיפוש ${found} · קוד ${card.includes("MAYA22")} · נובמבר ${card.includes("+28 יום")} · נשלח ${JSON.stringify(post).slice(0, 80)} · הודעות ${alerts.length} · משויכת ${linkedField} · אחרת ${!other.includes("הקוד שלה")} · שגיאות ${o.errors[0] || o2.errors[0] || "אין"}` };
  },
});

const browser = await chromium.launch({ executablePath: BROWSER });
// v8.56: תפריט ☰ ושורה אחת נמוכה לשלושת הדחופים. רון אישר את הדמו, 17.11.2026.
// שני הצדדים: מנהל רואה חמישה פריטים ופקידה ארבעה, "לטיפול" נפתח ונסגר, והתפריט נסגר בבחירה.
CHECKS.push({
  name: "תפריט ☰ ושורת הדחופים",
  async run(browser, device) {
    const o = await open(browser, device);
    const p = o.page;
    const closed0 = await p.locator(".menu").count();
    const hint = await p.locator(".qhint").count();
    const dot = (await p.locator(".bdot").innerText().catch(() => "")).trim();
    const tops = await p.locator(".urg .ub").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
    const h = await p.locator(".urg").evaluate((el) => el.getBoundingClientRect().height);
    const work0 = await p.locator("[data-m]").count();
    await p.locator("[data-work]").click(); await p.waitForTimeout(200);
    const workOpen = (await p.locator(".chips.todo .chip").allInnerTexts()).map((x) => x.replace(/\s*\(\d+\)$/, ""));
    await p.locator("[data-work]").click(); await p.waitForTimeout(200);
    const work1 = await p.locator("[data-m]").count();
    await p.locator("[data-menu]").click(); await p.waitForTimeout(200);
    const items = (await p.locator(".menu .mi").allInnerTexts()).map((x) => x.replace(/\d+/g, "").trim());
    await p.locator('.menu [data-v="add"]').click(); await p.waitForTimeout(300);
    const closedAfter = await p.locator(".menu").count();
    const addOpen = await p.locator("#ad_first").count();
    await o.ctx.close();
    const c = await open(browser, device, (d) => Object.assign(d, { owner: false }));
    await c.page.locator("[data-menu]").click(); await c.page.waitForTimeout(200);
    const clerkItems = await c.page.locator(".menu .mi").count();
    await c.ctx.close();
    const errs = o.errors.concat(c.errors);
    const ok = closed0 === 0 && hint === 0 && dot === "4" && tops.length === 3 && new Set(tops).size === 1 && h < 50
      && work0 === 0 && workOpen.join("|") === "חסרות קבוצה|הקפאה להשלמה|חוזרות מהקפאה השבוע" && work1 === 0
      && items.join("|") === "עדכון ממניצ'ט וייבוא|צוות המשרד|התראת ניסיון|הודעה לכל המשתתפות|בדיקה מול מניצ'ט|תיקון שמות מהאקסל|בעיות בגיליון|הוספת משתתפת"
      && closedAfter === 0 && addOpen === 1 && clerkItems === 4 && !errs.length;
    return { ok, detail: `סגור ${closed0} · הסבר ${hint} · נקודה "${dot}" · שורות ${tops} גובה ${Math.round(h)} · לטיפול ${work0}/${workOpen.join(",")}/${work1} · תפריט ${items.join(",")} · נסגר ${closedAfter} · הוספה ${addOpen} · פקידה ${clerkItems} · שגיאות ${errs[0] || "אין"}` };
  },
});

const ONLY = process.env.E2E_ONLY || "";
const RUN = CHECKS.filter((c) => !ONLY || c.name.includes(ONLY));
console.log(`\n  MyPrime QA שכבה 3 · מסך הניהול - ${RUN.length} בדיקות × ${DEVICES.length} מכשירים\n`);
for (const device of DEVICES) {
  for (const c of RUN) {
    try {
      const { ok, detail, skip } = await c.run(browser, device);
      record(device.name, c.name, ok, detail, skip);
    } catch (e) {
      record(device.name, c.name, false, "שגיאה: " + String(e.message || e).split("\n")[0].slice(0, 120));
    }
  }
}
await browser.close();
server.close();

const skipN = results.filter((r) => r.skip).length;
const okN = results.filter((r) => r.ok && !r.skip).length;
const total = results.length - skipN;
console.log("\n  ── סיכום ──");
console.log(`  עברו: ${okN}/${total}` + (skipN ? `   מדולגים: ${skipN}` : ""));
if (okN < total) {
  console.log("  נכשלו:");
  results.filter((r) => !r.ok && !r.skip).forEach((r) => console.log(`   · ${r.device} | ${r.name}`));
}
process.exit(okN === total ? 0 : 1);
