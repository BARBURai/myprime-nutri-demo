#!/usr/bin/env node
/* ============================================================================
   שכבה 3: תרחישים פונקציונליים ומטריצת מכשירים

   מריץ את האפליקציה **הבנויה** בדפדפן אמיתי, בשלושה גדלי מסך, ובודק מה שאישה
   רואה בפועל: שהמסך נטען, שהכרטיסים נמצאים, שהוספת מזון מגיעה ליומן, ושחלון
   פתוח לא משאיר את הסרגל התחתון מעליו.

   **מה זה כן בודק:** את הקוד של האפליקציה, את הלוגיקה שתלויה ביום בתוכנית,
   ואת הפריסה בשלושה רוחבי מסך.

   **מה זה לא בודק, וחשוב לא להתבלבל:** אייפון אמיתי. הדפדפן כאן הוא כרום בכל
   שלושת הפרופילים, כי ספארי לא קיים על לינוקס. לכן הבאגים של iOS שרשומים
   בסעיף 5.1 של CLAUDE.md (גובה המסך `--vvh`, תפריט השיתוף, המקלדת) **לא
   ייתפסו כאן לעולם**, והדרך היחידה לבדוק אותם היא מכשיר אמיתי.

   שום קריאה לא יוצאת החוצה: כל `/api/*` נענה מכאן, ולכן ההרצה בחינם, מהירה,
   ולא נוגעת בייצור ולא בנתונים של אף אישה.

   הרצה:  npm --prefix qa/e2e install   (פעם אחת)
          node qa/e2e/run.mjs
   ========================================================================== */

import { createServer } from "node:http";
import { readFileSync, existsSync, statSync } from "node:fs";
import { join, extname, resolve } from "node:path";
import { chromium } from "playwright-core";

const ROOT = resolve(new URL("../..", import.meta.url).pathname);
const DIST = join(ROOT, "dist");
const BROWSER = process.env.QA_CHROMIUM || "/opt/pw-browsers/chromium";

if (!existsSync(join(DIST, "index.html"))) {
  console.log("נכשל | לא נמצא dist/index.html. הריצו קודם: npm run build");
  process.exit(1);
}

/* ---------- a static server for dist/ ---------- */
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json", ".pdf": "application/pdf", ".ico": "image/x-icon" };
const server = createServer((req, res) => {
  const path = decodeURIComponent((req.url || "/").split("?")[0]);
  let file = join(DIST, path);
  if (!existsSync(file) || statSync(file).isDirectory()) file = join(DIST, "index.html");
  res.writeHead(200, { "content-type": MIME[extname(file)] || "application/octet-stream" });
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const BASE = `http://127.0.0.1:${server.address().port}`;

/* ---------- dates ---------- */
// The app's "today" is the date in Israel, not in UTC. Between 21:00 and midnight UTC the
// two are different days, and a harness that works in UTC then puts her on the wrong
// programme day and reports a bug that does not exist. This was found the hard way.
const israelToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
// **נמדד מחדש לפני כל תרחיש, ולא פעם אחת בטעינה.** ב-10 בספטמבר 2026 חבילה
// שהתחילה ב-23:5x נכשלה בשלושת המכשירים על תרחיש היומן: הזרע נכתב עם התאריך של
// אתמול, והדפדפן כבר נטען אחרי חצות וראה את היום החדש. **האפליקציה הייתה תקינה
// לגמרי.** זו המלכודת הראשונה מסעיף 20, בפעם הרביעית.
let TODAY = israelToday();
// To put her on day N we walk back N-1 days from today, which is what the app does with
// the date that comes from the registration sheet.
let lastPage = null;
const startForDay = (n) => new Date(Date.parse(TODAY + "T00:00:00Z") - (n - 1) * 86400000).toISOString().slice(0, 10);

// A real cohort ALWAYS begins on a Sunday, so a woman's program day and her day of the week
// are the same thing. Counting back N days from today ignores that and, depending on which
// day the suite happens to run, invents a cohort that started on a Friday. Nothing in the
// app is built for that: the tracker card unlocks on elapsed days while its tasks unlock by
// weekday, and on such a cohort the two disagree and the card renders empty. That is not a
// bug a participant can ever hit, and chasing it cost a session. Anything that depends on
// which day of the week it is must be built from these two instead.
const sundayWeeksAgo = (weeksAgo) => {
  const d = new Date(TODAY + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() - d.getUTCDay() - weeksAgo * 7);
  return d.toISOString().slice(0, 10);
};
const programDayOn = (startDate) =>
  Math.round((Date.parse(TODAY + "T00:00:00Z") - Date.parse(startDate + "T00:00:00Z")) / 86400000) + 1;

/* ---------- the three profiles ---------- */
const UA_ANDROID = "Mozilla/5.0 (Linux; Android 13; SM-S911B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";
const UA_IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
const UA_DESKTOP = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

const DEVICES = [
  { name: "סמסונג, כרום", viewport: { width: 360, height: 800 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, userAgent: UA_ANDROID },
  { name: "אייפון (מנוע כרום)", viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, userAgent: UA_IPHONE },
  { name: "מחשב", viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false, userAgent: UA_DESKTOP },
];

/* ---------- canned API answers: nothing leaves this machine ---------- */
async function stubApi(context, { startDate, glow = false, glowFull = false, product = "360", replies = null, aiAnswer = null, catalog = null, ilFood = null, accessExtra = null }) {
  await context.route("**/api/**", async (route) => {
    const url = route.request().url();
    const json = (body) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    if (url.includes("/api/access")) return json({ allowed: true, name: "בדיקה", startDate, glow, glowFull, product, ...(replies ? { replies } : {}), ...(accessExtra || {}) });
    // ברירת המחדל היא תשובה שלא סיימה, כדי ששום תרחיש אחר לא יקבל בטעות כרטיס
    // תוצאות. תרחיש שצריך שיחה גמורה מוסר aiAnswer משלו.
    if (url.includes("/api/ai")) return json({ content: [{ type: "text", text: JSON.stringify(aiAnswer || { reply: "רשמתי לך", done: false, items: [] }) }] });
    // catalog מאפשר לתרחיש להעמיד מוצר במאגר, וזה מה שנותן ל-reconcileWithDb מה
    // לדרוס. בלי זה אף מסלול השוואה אינו רץ בכלל, ובדיקה על "המאגר לא דרס" הייתה
    // עוברת גם על הקוד השבור.
    if (url.includes("/api/catalog")) return json({ items: catalog || [] });
    if (url.includes("/api/il-food")) return json({ items: ilFood || [] });
    return json({ ok: true });
  });
}

// מ-v6.89 כפתור ההוספה עוצר את מי שלא נגעה בכמות ושואל אותה עליה. תרחיש שכל
// מה שהוא רוצה זה להוסיף פריט עובר דרך החלונית ומאשר את ברירת המחדל. החלונית
// עצמה נבדקת בתרחיש ייעודי, ולכן כאן היא רק לא אמורה לחסום.
async function addFromQty(page) {
  await page.locator("text=/הוסיפי ל/").first().click();
  await page.waitForTimeout(350);
  if (await page.locator('[data-ask="qty"]').count()) {
    await page.locator('[data-ask="qty"] >> text=/^אכלתי /').click();
    await page.waitForTimeout(350);
  }
}

async function openApp(browser, device, { day = 10, startDate: fixedStart = null, seed = {}, neverAskedNotify = false, glow = false, glowFull = false, product = "360", clock = null, replies = null, aiAnswer = null, catalog = null, ilFood = null, accessExtra = null, beforeLoad = null, path = "" } = {}) {
  // `day` is the convenient form and is fine wherever the day of the week does not matter.
  // Pass `startDate` instead when it does, and build it with sundayWeeksAgo.
  const startDate = fixedStart || startForDay(day);
  const context = await browser.newContext({ ...device, locale: "he-IL", timezoneId: "Asia/Jerusalem" });
  await stubApi(context, { startDate, glow, glowFull, product, replies, aiAnswer, catalog, ilFood, accessExtra });
  // שעון נעוץ, לתרחיש שתלוי ביום בשבוע. בלעדיו הוא היה עובר בימים מסוימים
  // ונופל באחרים, וזו בדיוק המלכודת מסעיף 20.
  if (clock) {
    await context.addInitScript((iso) => {
      const Real = Date;
      let shift = Real.parse(iso) - Real.now();
      // __qaShift מזיז את השעון הלאה אחרי הטעינה, כדי לדמות אפליקציה שפתוחה
      // אצלה שעות. בלעדיו אי אפשר לבדוק כלל שתלוי בכמה זמן היא בפנים.
      window.__qaShift = (ms) => { shift += ms; };
      window.Date = new Proxy(Real, {
        construct: (t, a) => (a.length === 0 ? new Real(Real.now() + shift) : new Real(...a)),
        get: (t, k) => (k === "now" ? () => Real.now() + shift : Reflect.get(t, k)),
      });
    }, clock);
  }
  await context.addInitScript(([sd, extra, neverAsked]) => {
    localStorage.setItem("myprime_access_email", "qa@myprime.co.il");
    localStorage.setItem("myprime_access_name", "בדיקה");
    localStorage.setItem("myprime_start_date", sd);
    localStorage.setItem("myprime_install_ack", "1"); // she already installed it
    const state = {
      onboarded: true,
      profile: { age: 50, heightCm: 165, weightKg: 72, activity: "יושבני", weeklyRateG: 250, goalWeightKg: 66, returnPct: 50, startDate: sd, calorieOverride: null, stepGoal: null, stepBaseline: null, tipsSeen: ["cal", "steps", "tracker", "cabinet", "trackerfill", "stepbaseline", "water", "protein", "weeklysummary", "notifyAsked"], keepShabbat: false, fasting: false, cupMl: 250, diet: [], allergies: [], dislikes: "", name: "בדיקה", catchup: "done" },
      log: [], weights: [], activityLog: [], waterByDate: {}, stepsByDate: {}, favorites: [], recents: [], checkins: {}, goalAckWeek: 99,
      ...extra,
    };
    // addInitScript runs on every navigation, so a reload would put this mark back and the
    // prompt would never appear. It has to be decided here, not patched afterwards.
    if (neverAsked) state.profile.tipsSeen = state.profile.tipsSeen.filter((k) => k !== "notifyAsked");
    localStorage.setItem("myprime_demo_state_v1", JSON.stringify(state));
  }, [startDate, seed, neverAskedNotify]);
  // v8.37: מה שחייב לחול כבר בטעינה הראשונה, כמו שער שאינו עונה.
  if (beforeLoad) await beforeLoad(context);
  const page = await context.newPage();
  lastPage = page;
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e.message || e)));
  await page.goto(BASE + path, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2600); // the splash holds for 2s
  // The central plus button carries two endless CSS animations, so it never stops moving
  // and a normal click waits for it for ever. Motion is not what this layer tests.
  await page.addStyleTag({ content: "*,*::before,*::after{animation:none!important;transition:none!important}" }).catch(() => {});
  return { context, page, errors, startDate };
}

/* ---------- the checks ---------- */
const results = [];
const record = (device, name, ok, detail, skip) => {
  results.push({ device, name, ok, detail, skip });
  const tag = skip ? "מדולג" : ok ? "עובר " : "נכשל ";
  console.log(`${tag} | ${device} | ${name}${detail ? `\n        ${detail}` : ""}`);
};

const CHECKS = [
  {
    // v9.28: שקופית הקול בהדרכה הראשונה. שתי הסיבות מודגשות, התמונה החדשה בלי הפס, והטקסט
    // נכנס כולו במסך עם הכפתורים, גם בטלפון הקטן.
    name: "שקופית הקול בהדרכה: שתי הסיבות, בלי בורר הקול, ונכנסת למסך",
    async run(browser, device) {
      const { context, page, errors } = await openApp(browser, device, { startDate: TODAY });
      const bad = [];
      await page.locator('[data-tut="onboardcard"]').click();
      await page.waitForTimeout(500);
      for (let k = 0; k < 4; k++) { await page.locator("button", { hasText: /הבא|המשך/ }).last().click(); await page.waitForTimeout(250); }
      const img = await page.locator('img[src="/pdf/onboard-sound-2.jpg"]').count();
      if (!img) bad.push("אין את התמונה החדשה");
      for (const t of ["אין קול?", "1. עוצמת הקול בטלפון נמוכה מדי.", "2. הסרטון מושתק."]) if (!(await page.locator(`b:has-text("${t}")`).count())) bad.push("לא מודגש: " + t);
      if (await page.locator("text=בורר הקול").count()) bad.push("בורר הקול מוזכר");
      const vh = page.viewportSize().height;
      const txt = await page.locator('p:has(b:has-text("2. הסרטון מושתק."))').boundingBox();
      const btn = await page.locator("button", { hasText: /הבא|המשך/ }).last().boundingBox();
      if (!txt || txt.y + txt.height > vh || !btn || btn.y + btn.height > vh) bad.push(`יוצא מהמסך: טקסט ${txt && Math.round(txt.y + txt.height)} כפתור ${btn && Math.round(btn.y + btn.height)} מתוך ${vh}`);
      await page.screenshot({ path: `/tmp/claude-0/s/565866351907/scratchpad/sound-${device.name || "d"}.png` }).catch(() => {});
      await context.close();
      return { ok: bad.length === 0 && errors.length === 0, detail: bad.length ? bad.join(" · ") : `שגיאות ${errors.length ? errors[0].slice(0, 40) : "אין"}` };
    },
  },
  {
    // v9.03: אחרי שבוע 10, "אחרי 10 השבועות" לסמארט ולמנויות, ו"שלב הליווי הסתיים" ל-360 בלי מנוי.
    name: "אחרי שבוע 10: הנוסח לפי המסלול והמנוי",
    async run(browser, device) {
      const bad = [];
      const end = new Date(Date.parse(TODAY + "T00:00:00Z") + 60 * 86400000).toISOString().slice(0, 10);
      const cases = [
        ["360 בלי מנוי", { cont: { track: "360", end } }, "שלב הליווי הסתיים"],
        ["סמארט", { cont: { track: "smart", end } }, "אחרי 10 השבועות"],
        ["360 עם מנוי", { cont: null, sub: { until: end, plan: "monthly", next: end, cancelled: "" } }, "אחרי 10 השבועות"],
      ];
      for (const [label, extra, want] of cases) {
        const { context, page } = await openApp(browser, device, { day: 80, accessExtra: extra });
        await page.waitForTimeout(800);
        const body = await page.locator("body").innerText().catch(() => "");
        const other = want === "אחרי 10 השבועות" ? "שלב הליווי הסתיים" : "אחרי 10 השבועות";
        if (!body.includes(want) || body.includes(other)) bad.push(`${label}: חסר "${want}" או מופיע "${other}"`);
        await context.close();
      }
      return { ok: !bad.length, detail: bad.length ? bad.join(" · ") : "360 ישן · סמארט ומנויה חדש" };
    },
  },
  {
    // v8.99: "המנוי שלי" בפרופיל, וההפסקה מהאפליקציה. שני הצדדים: בלי מנוי אין שורה, חבילה בלי
    // כפתור, הפסקה שהצליחה, ושני כישלונות שמביאים את כפתור הוואטסאפ.
    name: "המנוי שלי בפרופיל: שורה, פרטים, הפסקה, שני כישלונות וחיוב שנכשל",
    async run(browser, device) {
      const bad = [];
      const endIn = (n) => new Date(Date.parse(TODAY + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);
      const dmy = (y) => y.slice(8, 10) + "." + y.slice(5, 7) + "." + y.slice(0, 4);
      const toProfile = async (page) => { await page.locator("text=פרופיל").last().click(); await page.waitForTimeout(700); };
      // בלי מנוי: אין שורה.
      { const { context, page } = await openApp(browser, device); await toProfile(page);
        if (await page.locator("[data-sub-card]").count()) bad.push("בלי מנוי יש שורה");
        await context.close(); }
      // חבילה: שורה בלי כפתור.
      { const { context, page } = await openApp(browser, device, { accessExtra: { sub: { until: endIn(100), plan: "half", next: "", cancelled: "" } } }); await toProfile(page);
        const t = await page.locator("[data-sub-card]").innerText().catch(() => "");
        if (!t.includes("חבילת חצי שנה") || !t.includes(`פעילה עד ${dmy(endIn(100))}. החבילה לא מתחדשת מעצמה.`) || (await page.locator("[data-sub-stop], [data-sub-more]").count())) bad.push("חבילה: " + t);
        await context.close(); }
      // מנוי חודשי: הפסקה שהצליחה.
      { const { context, page, errors } = await openApp(browser, device, { accessExtra: { sub: { until: endIn(40), plan: "monthly", next: endIn(25), cancelled: "" } } });
        const sent = [];
        await page.route("**/api/admin?subself", (rt) => { sent.push(rt.request().postData() || ""); return rt.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, paidUntil: endIn(25), cancelledAt: TODAY }) }); });
        await toProfile(page);
        const t = await page.locator("[data-sub-line]").innerText().catch(() => "");
        if (t !== "מנוי חודשי · פעיל") bad.push("שורה: " + t);
        // v9.01: אין כפתור בשורה. "לפרטים" פותח חלון, ומשם קישור קטן להפסקה.
        if (await page.locator("[data-sub-stop]").count()) bad.push("כפתור הפסקה גלוי בלי לפתוח פרטים");
        await page.locator("[data-sub-more]").click(); await page.waitForTimeout(300);
        // v9.02: במחשב החלון ברוחב האפליקציה ולא ברוחב כל הדפדפן.
        { const sb = await page.locator("[data-sub-sheet]").boundingBox(), fb = await page.locator(".phone-frame").boundingBox();
          if (!sb || !fb || sb.width > fb.width + 1 || Math.abs((sb.x + sb.width / 2) - (fb.x + fb.width / 2)) > 2) bad.push(`חלון הפרטים ברוחב ${sb && Math.round(sb.width)} ולא ${fb && Math.round(fb.width)}`); }
        if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/sub-sheet-${device.name.length}.png` });
        const st = await page.locator("[data-sub-sheet]").innerText().catch(() => "");
        if (!st.includes("מנוי חודשי, פעיל.") || !st.includes(`החיוב הבא: ${dmy(endIn(25))}`) || !st.includes("הגישה שלך פתוחה כל עוד המנוי פעיל.") || !st.includes("סגירה")) bad.push("פרטים: " + st);
        await page.locator("[data-sub-stop]").click(); await page.waitForTimeout(300);
        if (await page.locator("[data-sub-sheet]").count()) bad.push("חלון הפרטים לא נסגר");
        const dt = await page.locator("[data-sub-dialog]").innerText().catch(() => "");
        if (!dt.includes("להפסיק את המנוי?") || !dt.includes(`לא יהיו חיובים נוספים. הגישה לאפליקציה נשארת פתוחה עד ${dmy(endIn(25))}.`)) bad.push("חלונית: " + dt);
        const [y, n] = [await page.locator("[data-sub-yes]").boundingBox(), await page.locator("[data-sub-no]").boundingBox()];
        if (!y || !n || Math.abs(y.width - n.width) > 1 || Math.abs(y.height - n.height) > 1) bad.push("הכפתורים אינם באותו גודל");
        // "לא, להשאיר" אינו שולח כלום.
        await page.locator("[data-sub-no]").click(); await page.waitForTimeout(300);
        if (sent.length || (await page.locator("[data-sub-dialog]").count())) bad.push("לא, להשאיר שלח או לא סגר");
        await page.locator("[data-sub-more]").click(); await page.waitForTimeout(300);
        await page.locator("[data-sub-stop]").click(); await page.waitForTimeout(300);
        await page.locator("[data-sub-yes]").click(); await page.waitForTimeout(600);
        const body = sent[0] ? JSON.parse(sent[0]) : {};
        if (sent.length !== 1 || body.email !== "qa@myprime.co.il" || !body.device || body.attempt !== 1) bad.push("הבקשה: " + sent[0]);
        const t2 = await page.locator("[data-sub-line]").innerText().catch(() => "");
        if (t2 !== `המנוי בוטל. הגישה לאפליקציה פתוחה עד ${dmy(endIn(25))}.` || (await page.locator("[data-sub-stop], [data-sub-more]").count())) bad.push("אחרי הביטול: " + t2);
        if (errors.length) bad.push("שגיאה: " + errors[0]);
        await context.close(); }
      // שני כישלונות: הודעה, ואז כפתור וואטסאפ עם המייל שלה.
      { const { context, page } = await openApp(browser, device, { accessExtra: { sub: { until: endIn(40), plan: "monthly", next: endIn(25), cancelled: "" } } });
        await page.route("**/api/admin?subself", (rt) => rt.fulfill({ status: 502, contentType: "application/json", body: JSON.stringify({ ok: false, error: "pay_failed" }) }));
        await toProfile(page);
        await page.locator("[data-sub-more]").click(); await page.waitForTimeout(300);
        await page.locator("[data-sub-stop]").click(); await page.waitForTimeout(300);
        await page.locator("[data-sub-yes]").click(); await page.waitForTimeout(600);
        const e1 = await page.locator("[data-sub-err]").innerText().catch(() => "");
        if (e1 !== "הביטול לא הצליח, ושום דבר לא בוטל. אפשר לנסות שוב בעוד רגע." || (await page.locator("[data-sub-wa]").count())) bad.push("כישלון ראשון: " + e1);
        await page.locator("[data-sub-yes]").click(); await page.waitForTimeout(600);
        const e2 = await page.locator("[data-sub-err]").innerText().catch(() => "");
        const href = await page.locator("[data-sub-wa]").getAttribute("href").catch(() => "");
        const txt = decodeURIComponent(String(href).split("text=")[1] || "");
        if (!e2.includes("הביטול לא הצליח, ושום דבר לא בוטל.") || !e2.includes("אפשר לשלוח לנו הודעה, ונבטל עבורך.")) bad.push("כישלון שני: " + e2);
        if (!String(href).startsWith("https://wa.me/972547304177?text=") || txt !== "היי, ניסיתי להפסיק את המנוי החודשי מהאפליקציה והביטול לא הצליח.\nהמייל שלי: qa@myprime.co.il") bad.push("וואטסאפ: " + txt);
        const t3 = await page.locator("[data-sub-line]").innerText().catch(() => "");
        if (t3.includes("בוטל")) bad.push("נראה כבוטל אחרי כישלון");
        await context.close(); }
      // v9.01: חיוב שנכשל. בשבוע הראשון לא רואים כלום, מהיום השמיני שורה בלי תאריך וכפתור וואטסאפ.
      for (const [ago, show] of [[3, false], [6, false], [7, true], [10, true]]) {
        const { context, page } = await openApp(browser, device, { accessExtra: { sub: { until: endIn(15 - ago), plan: "monthly", next: endIn(-ago), cancelled: "", declined: endIn(-ago) } } });
        await toProfile(page);
        const t = await page.locator("[data-sub-line]").innerText().catch(() => "");
        const wa = await page.locator("[data-sub-declwa]").getAttribute("href").catch(() => null);
        if (show) {
          const txt = decodeURIComponent(String(wa || "").split("text=")[1] || "");
          if (t !== "החיוב החודשי האחרון לא עבר. כדאי לבדוק מול חברת האשראי, ואפשר גם לכתוב לנו ונעזור." || /\d{2}\.\d{2}\./.test(t)) bad.push(`חיוב נכשל לפני ${ago}: ${t}`);
          if (!String(wa).startsWith("https://wa.me/972547304177?text=") || txt !== "היי, החיוב החודשי במנוי שלי לא עבר.\nהמייל שלי: qa@myprime.co.il") bad.push(`וואטסאפ לפני ${ago}: ${txt}`);
        } else if (t !== "מנוי חודשי · פעיל" || wa !== null) bad.push(`חיוב נכשל לפני ${ago} כבר מוצג: ${t}`);
        await context.close();
      }
      return { ok: bad.length === 0, detail: bad.join(" · ") || "בלי מנוי: אין שורה · חבילה בלי כפתור · לפרטים, ומשם הפסקה: חלונית, כפתורים שווים, בקשה עם מכשיר · שני כישלונות: כפתור וואטסאפ · חיוב שנכשל רק מהיום השמיני" };
    },
  },
  {
    // v8.89: מסלולי ההמשך, שלב 2. כרטיס צר מ-14 ימים לפני סוף הגישה, המסך המלא פעם אחת
    // מ-7 ימים לפני, ואחרי הסוף ההצעה במקום "הגישה הסתיימה". ושני הצדדים: מוקדם מדי,
    // ומנויה פעילה, אינן רואות כלום.
    name: "מסלולי ההמשך: כרטיס, מסך מלא פעם אחת, ומסך אחרי הסוף",
    async run(browser, device) {
      const bad = [];
      const endIn = (n) => new Date(Date.parse(TODAY + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);
      // ביום 60 קופצת "משימה חדשה: צום לסירוגין". המסך המלא ממתין לה בכוונה, ולכן סוגרים אותה.
      const noFast = async (page) => { if (await page.locator("text=משימה חדשה: צום לסירוגין").count()) { await page.locator("text=לא עכשיו").click(); await page.waitForTimeout(400); } };
      const look = async (page) => ({
        card: await page.locator('[data-tut="contcard"]').count(),
        win: await page.locator('[data-cont="win"]').count(),
        alt: await page.locator('[data-cont="alt"]').count(),
        ended: await page.locator('[data-cont="ended"]').count(),
      });
      // v9.11: הקשה על התראת היום האחרון (`/?offer=1`) פותחת את ההצעה גם למי שכבר ראתה אותה,
      // והכתובת מתנקה. ובלי offer=1 מי שכבר ראתה אינה מקבלת אותה שוב.
      for (const withOffer of [true, false]) {
        const { context, page } = await openApp(browser, device, { day: 60, path: withOffer ? "?offer=1" : "", accessExtra: { cont: { track: "smart", end: endIn(1) } }, beforeLoad: (c) => c.addInitScript((e) => { localStorage.setItem("mp_cont_offer_seen_v1", e); }, endIn(1)) });
        await noFast(page); await page.waitForTimeout(400);
        const l = await look(page);
        const shown = !!(l.alt || l.win);
        if (withOffer && !shown) bad.push("offer=1 לא פתח את ההצעה");
        if (!withOffer && shown) bad.push("בלי offer=1 ההצעה קפצה שוב למי שכבר ראתה");
        if (withOffer && /offer=1/.test(page.url())) bad.push("offer=1 נשאר בכתובת");
        await context.close();
      }
      // 1. עשרה ימים לפני: כרטיס, בלי מסך מלא. הקשה פותחת, ✕ סוגר.
      {
        // v9.12: המונים נשלחים ב-sendBeacon. כאן הם נאספים ולא יוצאים.
        const catchEv = (c) => c.addInitScript(() => { window.__ev = []; navigator.sendBeacon = (u, b) => { if (String(u).includes("contev")) window.__ev.push(b); return true; }; });
        const evs = async (page) => (await page.evaluate(() => Promise.all(window.__ev.map((b) => b.text())))).map((t) => JSON.parse(t).ev);
        const { context, page, errors } = await openApp(browser, device, { day: 60, accessExtra: { cont: { track: "smart", end: endIn(10) } }, beforeLoad: catchEv });
        await noFast(page);
        let l = await look(page);
        if (l.card !== 1 || l.alt || l.win) bad.push(`10 ימים: ${JSON.stringify(l)}`);
        if ((await evs(page)).join() !== "card") bad.push(`מונה הכרטיס: ${(await evs(page)).join()}`);
        await page.locator('[data-tut="contcard"]').click(); await page.waitForTimeout(300);
        l = await look(page);
        if (l.alt !== 1) bad.push("הקשה על הכרטיס לא פתחה את המסך");
        // v8.90: פתיחה מהכרטיס מסמנת שראתה, ולכן המסך לא יקפוץ לה שוב שבוע לפני הסוף.
        const seenK = await page.evaluate(() => localStorage.getItem("mp_cont_offer_seen_v1"));
        if (seenK !== endIn(10)) bad.push(`פתיחה מהכרטיס לא סימנה שראתה: ${seenK}`);
        const href = await page.locator('[data-cont="pay-monthly"]').getAttribute("href").catch(() => "");
        if (!/monthly-smart1\?email=qa%40myprime\.co\.il/.test(href || "")) bad.push(`קישור חודשי: ${href}`);
        const half = await page.locator('[data-cont="pay-half"]').getAttribute("href").catch(() => "");
        if (!/\/half-299\?/.test(half || "")) bad.push(`קישור חצי שנה: ${half}`);
        if (!(await page.locator("text=הדרך שלך רק מתחילה").count())) bad.push("אין כותרת הגרסה בלי מספרים");
        await page.evaluate(() => document.addEventListener("click", (e) => e.preventDefault(), true));
        await page.locator('[data-cont="pay-half"]').click(); await page.locator('[data-cont="pay-monthly"]').click(); await page.locator('[data-cont="wa"]').click();
        await page.waitForTimeout(200);
        const got = (await evs(page)).join();
        if (got !== "card,open_card,half,monthly,wa") bad.push(`המונים: ${got}`);
        await page.locator("text=✕ סגירה").click(); await page.waitForTimeout(300);
        if ((await look(page)).alt) bad.push("✕ לא סגר");
        if (errors.length) bad.push("שגיאה: " + errors[0]);
        await context.close();
      }
      // 2. חמישה ימים לפני, עם מספרים מכובדים: המסך המלא מעצמו, "אחר כך" סוגר, ובטעינה הבאה לא חוזר.
      {
        const checkins = {}; const log = [];
        // v8.90: ימי יומן לפי יומן המעקב, גם יום חלקי בלי מדליה. אימוני כוח לפי סרטוני
        // האימון שהפעילה, ולא לפי הסימון ביומן: כאן 20 סימונים ביומן, 7 אימוני כוח ואימון מוביליטי אחד (v8.91), ושיעור ההסבר על המוביליטי אינו אימון.
        for (let i = 0; i < 20; i++) { const d = endIn(-i - 6); checkins[d] = { _done: true, strength: true }; log.push({ id: "x" + i, date: d, name: "תפוח", kcal: 50, p: 0, f: 0, c: 12, g: 100, meal: "בוקר" }); }
        for (let i = 0; i < 4; i++) checkins[endIn(-i - 30)] = { steps: 4000 };
        const vids = { "W2D3-1": 1, "W2D5-0": 1, "W3D1-2": 1, "W3D3-1": 1, "W3D5-0": 1, "W4D1-2": 1, "W4D3-0": 1, "W9D1-2": 1, "W9D1-1": 1 };
        const { context, page, errors } = await openApp(browser, device, { day: 60, seed: { checkins, log }, accessExtra: { cont: { track: "smart", end: endIn(5) } }, beforeLoad: (c) => c.addInitScript((v) => { localStorage.setItem("mp_content_done_v1", JSON.stringify(v)); }, vids) });
        await noFast(page);
        let l = await look(page);
        if (l.win !== 1) bad.push(`5 ימים: המסך המלא לא נפתח מעצמו ${JSON.stringify(l)}`);
        const st = await page.locator('[data-cont="stats"]').innerText().catch(() => "");
        if (!/20[\s\S]*מדליות/.test(st) || !/24[\s\S]*ימי יומן/.test(st) || !/8[\s\S]*אימונים/.test(st) || /אימוני כוח/.test(st)) bad.push(`מספרים: ${st}`);
        // v8.93: שורת טקסט ולא תיבות, והישג חלופי אחרי שלושת הקבועים (20 ימים ברצף).
        if (process.env.E2E_SHOTS && device.name === "אייפון (מנוע כרום)") { await page.locator('[data-cont="stats"]').scrollIntoViewIfNeeded(); await page.screenshot({ path: `${process.env.E2E_SHOTS}/cont-stats.png` }); }
        if (!/הנה כמה דברים חשובים שהשגת עד כה/.test(st) || !/20[\s\S]*ימים ברצף/.test(st)) bad.push(`שורת ההישגים: ${st}`);
        if (!(await page.locator("text=תסתכלי איזו דרך עשית").count())) bad.push("אין כותרת עם מספרים");
        await page.locator("text=אחר כך").click(); await page.waitForTimeout(300);
        if ((await look(page)).win) bad.push("אחר כך לא סגר");
        await page.reload({ waitUntil: "domcontentloaded" }); await page.waitForTimeout(2600);
        await noFast(page);
        l = await look(page);
        if (l.win || l.alt) bad.push("המסך המלא חזר אחרי טעינה");
        if (l.card !== 1) bad.push("הכרטיס נעלם אחרי טעינה");
        if (errors.length) bad.push("שגיאה: " + errors[0]);
        await context.close();
      }
      // 2ב. v8.93: רק שני הישגים מעל הרף (12 מדליות לסירוגין ו-16 ימי יומן, בלי רצף ובלי אימונים):
      // שניים אינם מספיקים, והיא מקבלת את הגרסה בלי מספרים.
      {
        const checkins = {};
        for (let i = 0; i < 12; i++) checkins[endIn(-6 - i * 2)] = { _done: true };
        for (let i = 0; i < 4; i++) checkins[endIn(-40 - i * 2)] = { steps: 4000 };
        const { context, page, errors } = await openApp(browser, device, { day: 60, seed: { checkins }, accessExtra: { cont: { track: "smart", end: endIn(5) } } });
        await noFast(page);
        const l = await look(page);
        if (l.alt !== 1 || l.win || (await page.locator('[data-cont="stats"]').count())) bad.push(`שני הישגים: ${JSON.stringify(l)}`);
        if (errors.length) bad.push("שגיאה: " + errors[0]);
        await context.close();
      }
      // 3. עשרים יום לפני: כלום. 4. מנויה פעילה חמישה ימים לפני: כלום.
      for (const [label, extra] of [["20 ימים", { cont: { track: "smart", end: endIn(20) } }], ["מנויה", { cont: { track: "smart", end: endIn(5) }, sub: { until: endIn(30), plan: "monthly" } }], ["בלי cont", {}]]) {
        const { context, page } = await openApp(browser, device, { day: 60, accessExtra: extra });
        await noFast(page);
        const l = await look(page);
        if (l.card || l.win || l.alt) bad.push(`${label}: ${JSON.stringify(l)}`);
        await context.close();
      }
      // 5. אחרי הסוף: ההצעה במקום "הגישה הסתיימה", עם "כבר שילמתי". ובלי cont, הנוסח הישן.
      for (const withCont of [true, false]) {
        // v8.95: מסך הסיום בלי שורת ההישגים, גם למי שיש לה הרבה.
        const checkins = {}; for (let i = 0; i < 20; i++) checkins[endIn(-i - 6)] = { _done: true, strength: true };
        const { context, page } = await openApp(browser, device, { day: 80, seed: { checkins }, accessExtra: { allowed: false, reason: "expired", ...(withCont ? { cont: { track: "smart", end: endIn(-3) } } : {}) } });
        const l = await look(page);
        if (withCont && (await page.locator('[data-cont="stats"]').count())) bad.push("מסך הסיום מציג את שורת ההישגים");
        const old = await page.locator("text=תקופת השימוש באפליקציה הסתיימה").count();
        if (withCont && (l.ended !== 1 || old || !(await page.locator("text=כבר שילמתי, להיכנס").count()))) bad.push(`אחרי הסוף: ${JSON.stringify(l)} old=${old}`);
        if (!withCont && (l.ended || !old)) bad.push(`אחרי הסוף בלי cont: ended=${l.ended} old=${old}`);
        await context.close();
      }
      // 6. v9.08: כפתור החזרה של הטלפון סוגר את המסך המלא, והאפליקציה נשארת פתוחה.
      // ובמכשיר שהאחסון בו חסום, המסך אינו קופץ שוב אחרי שנסגר.
      {
        const { context, page, errors } = await openApp(browser, device, { day: 60, accessExtra: { cont: { track: "smart", end: endIn(5) } }, beforeLoad: (c) => c.addInitScript(() => {
          const orig = Storage.prototype.setItem;
          Storage.prototype.setItem = function (k, v) { if (k === "mp_cont_offer_seen_v1") throw new Error("blocked"); return orig.call(this, k, v); };
        }) });
        await noFast(page);
        if ((await look(page)).alt !== 1) bad.push("חזרה: המסך המלא לא נפתח");
        await page.goBack().catch(() => {}); await page.waitForTimeout(500);
        let l = await look(page);
        if (l.alt || l.win) bad.push("חזרה לא סגרה את המסך");
        if (!(await page.locator('[data-tut="contcard"]').count())) bad.push("אחרי החזרה האפליקציה לא על המסך");
        await page.waitForTimeout(800);
        l = await look(page);
        if (l.alt || l.win) bad.push("אחסון חסום: המסך קפץ שוב אחרי שנסגר");
        if (errors.length) bad.push("שגיאה: " + errors[0]);
        await context.close();
      }
      // 7. v9.08: אחרי הסוף, התאריך עם השנה, והמאוחר מבין סוף התוכנית לסוף המנוי.
      {
        const dmy = (y) => y.slice(8, 10) + "." + y.slice(5, 7) + "." + y.slice(0, 4);
        const { context, page } = await openApp(browser, device, { day: 120, accessExtra: { allowed: false, reason: "expired", cont: { track: "smart", end: endIn(-40) }, hadSub: { until: endIn(-4), plan: "monthly" } } });
        if (!(await page.locator(`text=הגישה שלך לאפליקציה הסתיימה ב-${dmy(endIn(-4))}`).count())) bad.push("אחרי הסוף עם מנוי: התאריך אינו של סוף המנוי עם השנה");
        await context.close();
      }
      // 8. v9.14: חבילת חצי שנה לקראת הסוף. כרטיס חידוש מ-14 יום, מסך החידוש פעם אחת מ-7,
      // ותאריך סוף החבילה. גם כשאין לה cont. ו-20 יום לפני, או מנוי חודשי, כלום.
      {
        const half = (n) => ({ sub: { until: endIn(n), plan: "half" } });
        let { context, page, errors } = await openApp(browser, device, { day: 60, accessExtra: { cont: { track: "smart", end: endIn(-100) }, ...half(10) } });
        await noFast(page);
        let l = await look(page);
        const ct = await page.locator('[data-tut="contcard"]').innerText().catch(() => "");
        if (l.card !== 1 || !/רוצה להמשיך ליהנות מהאפליקציה\?/.test(ct) || !/לחידוש בלחיצה/.test(ct)) bad.push(`חבילה 10 ימים: ${JSON.stringify(l)} ${ct}`);
        if (await page.locator('[data-cont="renew"]').count()) bad.push("חבילה 10 ימים: המסך קפץ");
        await page.locator('[data-tut="contcard"]').click(); await page.waitForTimeout(300);
        if (!(await page.locator('[data-cont="renew"]').count())) bad.push("חבילה: הקשה לא פתחה את מסך החידוש");
        if (errors.length) bad.push("שגיאה: " + errors[0]);
        await context.close();
        ({ context, page, errors } = await openApp(browser, device, { day: 60, accessExtra: half(5) }));
        await noFast(page);
        const dmy = (y) => y.slice(8, 10) + "." + y.slice(5, 7) + "." + y.slice(0, 4);
        if (!(await page.locator('[data-cont="renew"]').count())) bad.push("חבילה 5 ימים: מסך החידוש לא קפץ");
        for (const t of ["בואי לא נעצור עכשיו 💜", `הגישה שלך פתוחה עד ${dmy(endIn(5))}`, "היומן, האימונים וההרגלים שבנית מחכים לך גם בחודשים הבאים.", "בחירה אחת, וממשיכות בלי הפסקה.", "כן, אני ממשיכה לחצי שנה"]) {
          if (!(await page.locator(`text=${t}`).count())) bad.push(`מסך החידוש בלי: ${t}`);
        }
        await page.locator("text=אחר כך").click(); await page.waitForTimeout(300);
        await page.reload({ waitUntil: "domcontentloaded" }); await page.waitForTimeout(2600); await noFast(page);
        if (await page.locator('[data-cont="renew"]').count()) bad.push("חבילה: מסך החידוש חזר אחרי טעינה");
        if (errors.length) bad.push("שגיאה: " + errors[0]);
        await context.close();
        for (const [label, extra] of [["חבילה 20 ימים", half(20)], ["מנוי חודשי 5 ימים", { sub: { until: endIn(5), plan: "monthly" } }]]) {
          ({ context, page } = await openApp(browser, device, { day: 60, accessExtra: extra }));
          await noFast(page);
          l = await look(page);
          if (l.card || (await page.locator('[data-cont="renew"]').count())) bad.push(`${label}: ${JSON.stringify(l)}`);
          await context.close();
        }
      }
      return { ok: bad.length === 0, detail: bad.join(" · ") || "10 ימים: כרטיס, מסך בהקשה וקישורי תשלום · 5 ימים: מסך מלא עם מספרים, פעם אחת · 20 ימים, מנויה ובלי cont: כלום · אחרי הסוף: ההצעה, ובלי cont הנוסח הישן · חזרה סוגרת, אחסון חסום לא חוזר · תאריך הסיום לפי המנוי ועם שנה · חבילת חצי שנה: כרטיס חידוש, מסך פעם אחת, וחודשי כלום" };
    },
  },
  {
    // v7.50: הזנה ידנית במצב "ל-100 גרם" נשלחת כמועמד לחיפוש לכל הנשים, ובמצב "לכל המנה"
    // לא, כי אלה ערכי הצלחת שלה ולא של המוצר. שני הצדדים באותה הרצה, כי קריאה שלא נשלחת
    // אף פעם נראית בדיוק כמו קריאה שלא נשלחת בכוונה.
    name: "הזנה ידנית: ל-100 גרם נשלח לחיפוש המשותף, ולכל המנה לא",
    async run(browser, device) {
      const bad = [];
      for (const whole of [false, true]) {
        const { context, page, errors } = await openApp(browser, device);
        const sent = [];
        page.on("request", (rq) => { if (rq.url().includes("/api/catalog?action=label")) sent.push(rq.postData() || ""); });
        await page.locator('[aria-label="הוספה"]').click();
        await page.waitForTimeout(400);
        await page.locator("text=הוספת מזון").first().click();
        await page.waitForTimeout(500);
        await page.locator("text=הזנה ידנית").first().click();
        await page.waitForTimeout(400);
        await page.locator('input[placeholder="לדוגמה: חטיף חלבון"]').fill("קוטג' 5% תנובה");
        if (whole) { await page.locator("text=לכל המנה").first().click(); await page.waitForTimeout(200); }
        const nums = page.locator('input[inputmode="decimal"]');
        const n = await nums.count();
        const vals = ["100", "95", "11", "5", "2"];
        for (let i = 0; i < Math.min(n, vals.length); i++) await nums.nth(i).fill(vals[i]);
        await page.getByRole("button", { name: /הוסיפי ליומן/ }).first().click();
        await page.waitForTimeout(900);
        if (!whole && !(sent.length === 1 && sent[0].includes("קוטג") && sent[0].includes('"kcal":95'))) bad.push("ל-100 גרם לא נשלח: " + JSON.stringify(sent).slice(0, 80));
        if (whole && sent.length) bad.push("לכל המנה נשלח, ואסור");
        if (errors.length) bad.push("שגיאה: " + errors[0].slice(0, 60));
        await context.close();
      }
      return { ok: bad.length === 0, detail: bad.join(" · ") || "ל-100 נשלח פעם אחת, לכל המנה לא נשלח" };
    },
  },
  {
    // v7.51: היא מקלידה "קוטג'" בלבד, 5 גרם שומן ויצרן. אחוז השומן נגזר מהשדה, והשם המלא
    // מגיע גם ליומן שלה וגם לחיפוש המשותף. ובמצב "לכל המנה" שדה היצרן אינו קיים.
    name: "הזנה ידנית: אחוז השומן והיצרן נכנסים לשם, ביומן ובחיפוש",
    async run(browser, device) {
      const { context, page, errors } = await openApp(browser, device);
      const bad = [];
      const sent = [];
      page.on("request", (rq) => { if (rq.url().includes("/api/catalog?action=label")) sent.push(rq.postData() || ""); });
      await page.locator('[aria-label="הוספה"]').click();
      await page.waitForTimeout(400);
      await page.locator("text=הוספת מזון").first().click();
      await page.waitForTimeout(500);
      await page.locator("text=הזנה ידנית").first().click();
      await page.waitForTimeout(400);
      await page.locator('input[placeholder="לדוגמה: חטיף חלבון"]').fill("קוטג'");
      const brand = page.locator('input[placeholder="לדוגמה: תנובה"]');
      if (!(await brand.count())) bad.push("שדה היצרן חסר ב-ל-100 גרם");
      else await brand.fill("תנובה");
      await page.locator("text=לכל המנה").first().click(); await page.waitForTimeout(200);
      if (await brand.count()) bad.push("שדה היצרן מוצג בלכל המנה");
      await page.locator("text=ל-100 ג׳").first().click(); await page.waitForTimeout(200);
      const nums = page.locator('input[inputmode="decimal"]');
      const vals = ["100", "95", "11", "5", "2"];
      const n = await nums.count();
      for (let i = 0; i < Math.min(n, vals.length); i++) await nums.nth(i).fill(vals[i]);
      await page.getByRole("button", { name: /הוסיפי ליומן/ }).first().click();
      await page.waitForTimeout(1000);
      const want = "קוטג' 5% תנובה";
      if (!(sent.length === 1 && JSON.parse(sent[0]).name === want)) bad.push("נשלח לחיפוש: " + JSON.stringify(sent).slice(0, 90));
      if (!(await page.locator(`text=${want}`).count())) bad.push("ביומן אין את השם המלא");
      if (errors.length) bad.push("שגיאה: " + errors[0].slice(0, 60));
      await context.close();
      return { ok: bad.length === 0, detail: bad.join(" · ") || `"${want}" ביומן ובחיפוש, ושדה היצרן רק ב-ל-100` };
    },
  },
  {
    // v8.39: חברה מביאה חברה. **שני הצדדים באותה הרצה:** אישת סמארט עם קוד, שסוגרת את היום
    // ומגיעה למדליה החמישית, מקבלת את הכרטיס עם הקישור שלה, פעם אחת. בלי קוד אין כרטיס.
    // ובפרופיל השורה "הזמיני חברה" קיימת רק כשיש קוד. השעון נעוץ ליום שני של שבוע 2.
    name: "חברה מביאה חברה: הכרטיס במדליה החמישית, פעם אחת, והשורה בפרופיל",
    async run(browser, device) {
      const bad = [];
      const T = "2026-11-02";
      const seed = { stepsByDate: { [T]: 6000 }, checkins: { "2026-10-27": { _done: true }, "2026-10-28": { _done: true }, "2026-10-29": { _done: true }, "2026-10-30": { _done: true } } };
      const REF = { code: "MAYA22", friends: 0, months: 0, via: false, until: "" };
      const addFood = async (page) => {
        await page.locator('[aria-label="הוספה"]').click(); await page.waitForTimeout(400);
        await page.locator("text=הוספת מזון").first().click(); await page.waitForTimeout(500);
        await page.locator("text=הזנה ידנית").first().click(); await page.waitForTimeout(400);
        await page.locator('input[placeholder="לדוגמה: חטיף חלבון"]').fill("תפוח");
        const nums = page.locator('input[inputmode="decimal"]');
        const vals = ["150", "80", "0", "0", "20"];
        for (let i = 0; i < Math.min(await nums.count(), vals.length); i++) await nums.nth(i).fill(vals[i]);
        await page.getByRole("button", { name: /הוסיפי ליומן/ }).first().click();
        await page.waitForTimeout(1200);
        // השאלה "לשמור למועדפים?" עולה מעל מסך המדליה.
        await page.getByRole("button", { name: "לא תודה" }).first().click({ timeout: 2500 }).catch(() => {});
        await page.waitForTimeout(400);
      };
      for (const withRef of [true, false]) {
        const { context, page, errors } = await openApp(browser, device, { startDate: "2026-10-25", clock: T + "T08:00:00.000Z", seed, accessExtra: withRef ? { ref: REF } : null });
        await addFood(page);
        const offer = page.locator("[data-ref-offer]");
        const has = await offer.count();
        if (withRef) {
          if (!has) bad.push("עם קוד: אין כרטיס במדליה");
          else {
            const href = await offer.locator("a").first().getAttribute("href");
            const txt = decodeURIComponent(href || "");
            if (!txt.includes("https://myprime.co.il/smart?ref=MAYA22")) bad.push("הקישור: " + txt.slice(0, 80));
            if (!txt.includes("שתינו נקבל חודש נוסף")) bad.push("ההודעה בוואטסאפ חסרה");
            const gift = await offer.locator("[data-ref-gift]").first().textContent().catch(() => "");
            if (gift !== "חודש נוסף במתנה") bad.push("אין 'חודש נוסף במתנה' מודגש");
            // v8.42: "אולי אחר כך" אינו סוגר, אלא אומר לה שההזמנה בפרופיל.
            await offer.locator("text=אולי אחר כך").click(); await page.waitForTimeout(300);
            if (await page.locator("[data-ref-offer]").count()) bad.push("אחרי 'אולי אחר כך' הכרטיס נשאר");
            if (!(await page.locator('text=הקישור שלך נמצא תמיד בפרופיל').count())) bad.push("אחרי 'אולי אחר כך' אין הפניה לפרופיל");
            await page.locator("text=יאללה, ממשיכות").first().click(); await page.waitForTimeout(300);
            if (await page.locator("text=מדליה נכנסה לאוסף").count()) bad.push("המסך לא נסגר");
          }
          const seen = await page.evaluate(() => localStorage.getItem("mp_ref_offer_seen_v1"));
          if (seen !== "1") bad.push("לא סומן שהוצג");
          await page.locator("text=פרופיל").last().click(); await page.waitForTimeout(700);
          if (!(await page.locator("[data-ref-card]").count())) bad.push("עם קוד: אין שורה בפרופיל");
          else if ((await page.locator("[data-ref-card] [data-ref-gift]").first().textContent().catch(() => "")) !== "חודש נוסף במתנה") bad.push("בפרופיל אין 'חודש נוסף במתנה' מודגש");
          // v8.59: אחרי יום 1, גם מהפרופיל, ההודעה הקיימת ולא "ומתחילה ב-".
          { const ph = decodeURIComponent((await page.locator('[data-ref-card] a[href*="wa.me"]').first().getAttribute("href").catch(() => "")) || "");
            if (!ph.includes("ממש נהנית") || ph.includes("ומתחילה ב-")) bad.push("בפרופיל אחרי יום 1: לא ההודעה הקיימת"); }
          // v8.48: שלושת המונים. הכפתורים עובדים כמו קודם, והספירה נרשמת.
          await context.grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => {});
          await page.locator("[data-ref-card] button", { hasText: "העתקת הקישור" }).click(); await page.waitForTimeout(400);
          if (!(await page.locator("[data-ref-card] button", { hasText: "הועתק ✓" }).count())) bad.push("העתקה: לא הופיע 'הועתק ✓'");
          const clip = await page.evaluate(() => navigator.clipboard.readText().catch(() => "")).catch(() => "");
          if (clip !== "https://myprime.co.il/smart?ref=MAYA22") bad.push("העתקה: הועתק " + String(clip).slice(0, 60));
          const pop = context.waitForEvent("page", { timeout: 4000 }).catch(() => null);
          await page.locator("[data-ref-card] a", { hasText: "שליחה לחברה בוואטסאפ" }).click();
          const wa = await pop; if (!wa) bad.push("וואטסאפ בפרופיל: לא נפתח"); else await wa.close().catch(() => {});
          const u = await page.evaluate(() => JSON.parse(localStorage.getItem("mp_usage_v1") || "{}"));
          const f = u.feat || {};
          if (f.ref_shown !== 1) bad.push("ref_shown " + f.ref_shown);
          if (f.ref_copy !== 1) bad.push("ref_copy " + f.ref_copy);
          if (f.ref_wa_profile !== 1) bad.push("ref_wa_profile " + f.ref_wa_profile);
          if (u.refShown !== T) bad.push("refShown " + u.refShown);
        } else {
          if (has) bad.push("בלי קוד: הוצג כרטיס");
          if (!(await page.locator("text=מדליה נכנסה לאוסף").count())) bad.push("בלי קוד: אין מסך מדליה, כלומר הבדיקה לא הגיעה ליעד");
          await page.locator("text=יאללה, ממשיכות").first().click().catch(() => {}); await page.waitForTimeout(300);
          await page.locator("text=פרופיל").last().click(); await page.waitForTimeout(700);
          if (await page.locator("[data-ref-card]").count()) bad.push("בלי קוד: יש שורה בפרופיל");
          const u = await page.evaluate(() => JSON.parse(localStorage.getItem("mp_usage_v1") || "{}"));
          if (Object.keys(u.feat || {}).some((k) => k.startsWith("ref_")) || u.refShown) bad.push("בלי קוד: נרשם מונה של הזמנה");
        }
        if (errors.length) bad.push("שגיאה: " + errors[0].slice(0, 60));
        await context.close();
      }
      return { ok: bad.length === 0, detail: bad.join(" · ") || "עם קוד: כרטיס וקישור נכון, שורה בפרופיל, העתקה ווואטסאפ עובדים ושלושת המונים נרשמו · בלי קוד: מדליה רגילה, בלי שורה ובלי מונה" };
    },
  },
  {
    // v8.38: תמונה מהגלריה שלא נקראה. עד כאן שום דבר לא קרה והמסך לא אמר כלום (lubazalkover).
    // **שני הצדדים:** קובץ ריק מציג את ההודעה ואינו פונה לבינה, ותמונה תקינה נשלחת לבינה כמו
    // היום. ובחירה חוזרת של אותו קובץ מפעילה שוב, כי השדה מתאפס.
    name: "צילום ארוחה: תמונה שלא נקראה מציגה הודעה, ותמונה תקינה נשלחת",
    async run(browser, device) {
      const bad = [];
      const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
      const go = async (page) => {
        await page.locator('[aria-label="הוספה"]').click(); await page.waitForTimeout(400);
        await page.locator("text=הוספת מזון").first().click(); await page.waitForTimeout(500);
        await page.locator("text=צילום ארוחה").first().click(); await page.waitForTimeout(400);
      };
      {
        const { context, page, errors } = await openApp(browser, device);
        let ai = 0; page.on("request", (rq) => { if (rq.url().includes("/api/ai")) ai++; });
        await go(page);
        const input = page.locator('input[type="file"]:not([capture])').first();
        await input.setInputFiles({ name: "empty.jpg", mimeType: "image/jpeg", buffer: Buffer.alloc(0) });
        await page.waitForTimeout(700);
        const t = await page.evaluate(() => document.body.innerText);
        if (!t.includes("התמונה לא נטענה")) bad.push("קובץ ריק: אין הודעה");
        if (ai) bad.push(`קובץ ריק: ${ai} פניות לבינה`);
        if (await input.count() && (await input.inputValue())) bad.push("השדה לא התאפס");
        if (errors.length) bad.push("שגיאה: " + errors[0].slice(0, 60));
        await context.close();
      }
      {
        const { context, page, errors } = await openApp(browser, device);
        let ai = 0; page.on("request", (rq) => { if (rq.url().includes("/api/ai")) ai++; });
        await go(page);
        await page.locator('input[type="file"]:not([capture])').first().setInputFiles({ name: "meal.png", mimeType: "image/png", buffer: PNG });
        await page.waitForTimeout(1500);
        const t = await page.evaluate(() => document.body.innerText);
        if (t.includes("התמונה לא נטענה")) bad.push("תמונה תקינה: הוצגה הודעת שגיאה");
        if (!t.includes("תמונת הארוחה")) bad.push("תמונה תקינה: לא נשלחה לשיחה");
        if (!ai) bad.push("תמונה תקינה: לא נשלחה לבינה");
        if (errors.length) bad.push("שגיאה: " + errors[0].slice(0, 60));
        await context.close();
      }
      return { ok: bad.length === 0, detail: bad.join(" · ") || "ריק: הודעה ואפס פניות · תקינה: נשלחה" };
    },
  },
  {
    // v8.38: עריכת השם בפרופיל. bet243, שהמקלדת תיקנה לה "בטי" ל"בטח" בהרשמה.
    name: "עריכת השם בפרופיל מתעדכנת בראש המסך ונשמרת",
    async run(browser, device) {
      const { context, page, errors } = await openApp(browser, device);
      const bad = [];
      await page.locator("text=פרופיל").last().click(); await page.waitForTimeout(700);
      await page.locator("text=נתוני בסיס").first().click(); await page.waitForTimeout(400);
      const row = page.locator('div:has(> span:text-is("שם"))').first();
      if (await row.count()) await row.click(); else bad.push("השורה לא נמצאה");
      await page.waitForTimeout(400);
      const f = page.locator("[data-name-field]");
      if (!(await f.count())) bad.push("השדה לא נפתח");
      else {
        await f.fill("בטי");
        await page.locator("text=שמור").last().click(); await page.waitForTimeout(500);
        const t = await page.evaluate(() => document.body.innerText);
        if (!t.includes("בטי")) bad.push("השם לא מוצג");
        const saved = await page.evaluate(() => { try { return JSON.parse(localStorage.getItem("myprime_demo_state_v1")).profile.name; } catch (e) { return null; } });
        if (saved !== "בטי") bad.push(`נשמר "${saved}"`);
        const gn = await page.evaluate(() => localStorage.getItem("myprime_access_name"));
        if (gn !== "בטי") bad.push(`בשער "${gn}"`);
      }
      if (errors.length) bad.push("שגיאה: " + errors[0].slice(0, 60));
      await context.close();
      return { ok: bad.length === 0, detail: bad.join(" · ") || "בטי מוצג ונשמר" };
    },
  },
  {
    // משתתפת, 25 בספטמבר 2026: "בחלון של הוספת רגישויות ואלרגיות לא ניתן לרשום דבר."
    // מקלידים בשדה "רגישויות נוספות" בפרופיל כמו אישה, מקישים על הפלוס, ובודקים שהצ'יפ נוצר.
    name: "רגישויות נוספות בפרופיל: אפשר להקליד ולהוסיף",
    async run(browser, device) {
      const { context, page, errors } = await openApp(browser, device);
      const bad = [];
      await page.locator("text=פרופיל").last().click();
      await page.waitForTimeout(700);
      await page.locator("text=העדפות תזונה").first().click();
      await page.waitForTimeout(400);
      const input = page.locator('input[placeholder^="הקלידי והוסיפי"]').first();
      if (!(await input.count())) bad.push("השדה לא נמצא");
      else {
        await input.click();
        await page.keyboard.type("בלי חריף", { delay: 40 });
        const typed = await input.inputValue();
        if (typed !== "בלי חריף") bad.push(`אחרי הקלדה השדה מכיל "${typed}"`);
        await page.locator('button[aria-label="הוספה"]').first().click();
        await page.waitForTimeout(300);
        if (!(await page.locator("text=בלי חריף").count())) bad.push("הצ'יפ לא נוצר");
      }
      if (errors.length) bad.push("שגיאה: " + errors[0].slice(0, 60));
      await context.close();
      return { ok: bad.length === 0, detail: bad.join(" · ") || "הוקלד ונוסף" };
    },
  },
  {
    // **החלבון היה המשימה האוטומטית היחידה שדרשה הצלחה ולא דיווח**, ולכן מי שלא
    // תיעדה את כל מה שאכלה לא סגרה את היום, לא קיבלה מדליה, והרצף שלה נשבר.
    // עכשיו היא מסומנת לבד למי שהגיעה ליעד, ומי שלא יכולה לסמן בעצמה. הבדיקה
    // רצה על אישה שהחלבון שלה נמוך מהיעד, ולכן היא בדיוק המקרה שהיה חסום.
    name: "משימת החלבון ניתנת לסימון ידני כשהיא לא הגיעה ליעד",
    async run(browser, device) {
      const start = sundayWeeksAgo(3);   // שבוע 4, ולכן משימת החלבון כבר פתוחה
      const today = TODAY;
      const seed = {
        log: [{ id: "p1", date: today, meal: "בוקר", name: "תפוח", g: 180, unit: "g", source: "verified", kcal: 94, p: 0, f: 0, c: 25 }],
      };
      const { context, page, errors } = await openApp(browser, device, { startDate: start, seed });
      await page.locator("text=הקישי למילוי המעקב").first().click({ timeout: 8000 });
      await page.waitForTimeout(900);
      await page.locator("text=הבנתי").first().click({ timeout: 2500 }).catch(() => {});
      await page.waitForTimeout(400);
      const label = await page.locator("text=הקפדתי על חלבון בכל ארוחה").count();
      const oldLabel = await page.locator("text=הגעתי ליעד החלבון").count();
      // התיבה שלה: הכפתור שיושב באותה שורה של הכיתוב. כשהיא לא הגיעה ליעד זו
      // חייבת להיות תיבת סימון ולא תג "אוטומטי", אחרת אין לה מה לעשות.
      const box = page.locator('div:has(> div > span:text-is("הקפדתי על חלבון בכל ארוחה")) > button').last();
      const hasBox = await box.count();
      let ticked = 0;
      if (hasBox) { await box.click({ timeout: 5000 }); await page.waitForTimeout(600); ticked = await box.locator("svg").count(); }
      await context.close();
      return {
        ok: label === 1 && oldLabel === 0 && hasBox === 1 && ticked === 1 && !errors.length,
        detail: `כיתוב חדש ${label}, ישן ${oldLabel}, תיבה ${hasBox}, נסמנה ${ticked}, שגיאות ${errors.length ? errors[0].slice(0, 70) : "אין"}`,
      };
    },
  },
  {
    // The lower bound for weight loss is BMI 20, and it is read off her height. A fixed
    // number in kilograms cannot do this job: 50kg blocked a real participant at 152cm who
    // is perfectly healthy, and waved through 51kg at 175cm, which is severe underweight.
    // Both halves are asserted from the same screen, because a rule that only ever fires
    // would be indistinguishable from a rule that never fires.
    name: "מי שאין לה לאן לרדת מקבלת שמירה בלבד, ומי שכן מקבלת את הקצבים",
    async run(browser, device) {
      const context = await browser.newContext({ ...device, locale: "he-IL", timezoneId: "Asia/Jerusalem" });
      await stubApi(context, { startDate: startForDay(1) });
      await context.addInitScript(([sd]) => {
        localStorage.setItem("myprime_access_email", "qa@myprime.co.il");
        localStorage.setItem("myprime_access_name", "בדיקה");
        localStorage.setItem("myprime_start_date", sd);
        localStorage.setItem("myprime_install_ack", "1");
      }, [startForDay(1)]);
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (e) => errors.push(String(e.message || e)));
      const goalStep = async (heightCm, weightKg) => {
        await page.goto(BASE, { waitUntil: "domcontentloaded" });
        await page.waitForTimeout(2600);
        await page.addStyleTag({ content: "*,*::before,*::after{animation:none!important;transition:none!important}" }).catch(() => {});
        const nums = page.locator("input[type=number]");
        await nums.nth(0).fill("50");
        await nums.nth(1).fill(String(heightCm));
        await nums.nth(2).fill(String(weightKg));
        await page.locator("text=כן, כל השבוע").first().click();
        await page.locator("text=המשך").first().click();
        await page.waitForTimeout(600);
        return page.locator("body").innerText();
      };
      // 152cm and 44kg is BMI 19.0 - inside the normal range, and blocked outright before this.
      const low = await goalStep(152, 44);
      const lowOk = low.includes("לפי הנתונים שלך אנו לא ממליצים על ירידה במשקל") && !low.includes("ירידה 250 ג׳ בשבוע") && low.includes("שמירה על המשקל");
      // The same height at 60kg is BMI 26.0, and nothing about her screen may change.
      const norm = await goalStep(152, 60);
      const normOk = norm.includes("ירידה 250 ג׳ בשבוע") && norm.includes("משקל רצוי") && !norm.includes("אנו לא ממליצים על ירידה במשקל");
      await context.close();
      return { ok: lowOk && normOk && !errors.length, detail: `BMI 19 שמירה בלבד ${lowOk} · BMI 26 קצבים ${normOk} · שגיאות ${errors.length ? errors[0].slice(0, 80) : "אין"}` };
    },
  },
  {
    // v8.36. לירון, 22.10.2026: "יעד חלבון 115 ג׳ · ימים ביעד 0/6", כי המספר בכרטיס
    // החלבון ספר ימים ביעד הקלורי. שני הצדדים באותה הרצה: ימים עם הרבה חלבון ומעט
    // קלוריות נספרים בכרטיס החלבון, ואינם נספרים בכרטיס הקלורי.
    name: "כרטיס יעד חלבון סופר ימי חלבון ולא ימי קלוריות",
    async run(browser, device) {
      const start = sundayWeeksAgo(4);
      const d = (k) => new Date(Date.parse(TODAY + "T00:00:00Z") - k * 86400000).toISOString().slice(0, 10);
      const e = (id, date, kcal, p) => ({ id, date, meal: "צהריים", name: "חזה עוף", g: 300, unit: "g", source: "verified", kcal, p, f: 5, c: 0 });
      // 1.6 × 72 = 115. שלושה ימים מעל 95 אחוז ממנו, ויום אחד מתחת. כולם ב-600 קק״ל, מתחת לטווח הקלורי
      const log = [e("a", d(0), 600, 130), e("b", d(1), 600, 120), e("c", d(2), 600, 110), e("x", d(3), 600, 50)];
      const prof = { age: 50, heightCm: 165, weightKg: 72, activity: "יושבני", weeklyRateG: 250, goalWeightKg: 65, returnPct: 50, startDate: start, calorieOverride: null, stepGoal: null, stepBaseline: null, tipsSeen: ["cal", "steps", "tracker", "cabinet", "trackerfill", "stepbaseline", "water", "protein", "weeklysummary", "notifyAsked", "appTour"], keepShabbat: false, fasting: false, cupMl: 250, diet: [], allergies: [], dislikes: "", name: "בדיקה", catchup: "done", lossStopAt: null };
      const { context, page, errors } = await openApp(browser, device, { startDate: start, seed: { profile: prof, log, weights: [{ date: start, kg: 72 }] } });
      await page.locator("text=דוח").last().click();
      await page.waitForTimeout(600);
      const bad = [];
      const prot = (await page.locator("[data-protein-days]").first().innerText().catch(() => "")).trim();
      if (prot !== "3/4") bad.push("כרטיס החלבון " + (prot || "חסר"));
      const body = await page.locator("body").innerText();
      if (!body.includes("115")) bad.push("יעד החלבון אינו 115");
      if (!body.includes("0 מתוך 4")) bad.push("כרטיס הקלורי השתנה");
      await context.close();
      return { ok: bad.length === 0 && errors.length === 0, detail: bad.length ? bad.join(" · ") : `חלבון ${prot} · קלורי 0 מתוך 4` };
    },
  },
  {
    // v9.20, סימולציה: מחזור קבוע (29.11.2026), שעון נעוץ על כל אחד משבעת ימי השבוע,
    // צעדים אקראיים קבועים עם ימים ריקים, והממוצע מחושב כאן בנפרד ומושווה למסך.
    name: "דוח צעדים, סימולציה: כל ימי השבוע, שבוע 1, שבוע 12, 7 ימים וריק",
    async run(browser, device) {
      const START = "2026-11-29";
      const add = (d, n) => new Date(Date.parse(d + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);
      let seed = 7; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
      const steps = {}; for (let i = 0; i < 90; i++) { const r = rnd(); steps[add(START, i)] = r < 0.3 ? 0 : 4000 + Math.round(r * 9000); }
      const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v > 0));
      const prof = { age: 50, heightCm: 165, weightKg: 72, activity: "יושבני", weeklyRateG: 250, goalWeightKg: 65, returnPct: 50, startDate: START, calorieOverride: null, stepGoal: 9000, stepBaseline: 7000, tipsSeen: ["cal", "steps", "tracker", "cabinet", "trackerfill", "stepbaseline", "water", "protein", "weeklysummary", "notifyAsked", "appTour"], keepShabbat: false, fasting: false, cupMl: 250, diet: [], allergies: [], dislikes: "", name: "בדיקה", catchup: "done", lossStopAt: null };
      const fmt = (n) => n.toLocaleString("en-US");
      const bad = []; let cases = 0;
      const run = async (today, opts = {}) => {
        cases++;
        const sbd = opts.empty ? {} : clean(Object.fromEntries(Object.entries(steps).filter(([d]) => d <= today)));
        const { context, page, errors } = await openApp(browser, device, { startDate: START, clock: today + "T08:00:00.000Z", seed: { profile: prof, stepsByDate: sbd, weights: [{ date: START, kg: 72 }] } });
        const tag = today + (opts.last7 ? " 7ימים" : "") + (opts.empty ? " ריק" : "");
        try {
          await page.getByRole("button", { name: "לא עכשיו" }).first().click({ timeout: 1500 }).catch(() => {});   // חלונית צום לסירוגין, משבוע 8
          const ok = await page.locator("text=דוח").last().click({ timeout: 8000 }).then(() => true, () => false);
          if (!ok) { bad.push(`${tag}: לשונית הדוח לא נמצאה`); await page.screenshot({ path: `/tmp/claude-0/-home-user-myprime-nutri-demo/65e0ec34-2ba5-514a-a2a4-6332bfc8cf74/scratchpad/sim-${today}-${device.viewport.width}.png` }); return; }
          await page.waitForTimeout(400);
          const read = async (sel) => (await page.locator(sel).first().innerText().catch(() => "")).trim();
          if (opts.last7) { await page.locator('[data-steps-view="last7"]').click(); await page.waitForTimeout(200); }
          const diff = Math.floor((Date.parse(today) - Date.parse(START)) / 86400000);
          const pw = Math.floor(diff / 7) + 1;
          let expAvg, expNote, expTitle, expBars;
          if (opts.last7) {
            const v = []; for (let i = 6; i >= 0; i--) { const s = sbd[add(today, -i)] || 0; if (s > 0) v.push(s); }
            expAvg = v.length ? fmt(Math.round(v.reduce((a, b) => a + b, 0) / v.length)) : "0";
            expTitle = "צעדים יומיים - 7 הימים האחרונים";
            expBars = Array.from({ length: 7 }, (_, i) => add(today, -6 + i));
          } else {
            const wk = add(START, (pw - 1) * 7);
            const v = []; for (let i = 0; i < 7; i++) { const d = add(wk, i); if (d <= today && (sbd[d] || 0) > 0) v.push(sbd[d]); }
            expAvg = v.length >= 2 ? fmt(Math.round(v.reduce((a, b) => a + b, 0) / v.length)) : "-";
            expNote = v.length >= 2 ? `לפי ${v.length} הימים` : "מיומיים שהזנת";
            const dd = (d) => d.slice(8, 10) + "." + d.slice(5, 7);
            expTitle = `שבוע ${pw} בתוכנית (${dd(wk)} עד ${dd(add(wk, 6))})`;
            expBars = Array.from({ length: 7 }, (_, i) => add(wk, i));
          }
          const avg = await read("[data-steps-avg]");
          if (avg !== expAvg) bad.push(`${tag}: ממוצע ${avg} במקום ${expAvg}`);
          if (expNote && !(await read("[data-steps-note]")).includes(expNote)) bad.push(`${tag}: שורת ההסבר`);
          if (!(await read("[data-steps-title]")).includes(expTitle)) bad.push(`${tag}: כותרת "${await read("[data-steps-title]")}"`);
          const bars = await page.locator("[data-steps-bar]").evaluateAll((els) => els.map((e) => [e.getAttribute("data-steps-bar"), e.innerText.trim()]));
          if (bars.map((b) => b[0]).join() !== expBars.join()) bad.push(`${tag}: ימים בגרף ${bars.map((b) => b[0]).join()}`);
          for (const [d, txt] of bars) {
            const s = sbd[d] || 0;
            const exp = d > today ? "" : s > 0 ? fmt(s) : d === today ? "עוד לא הוזן" : "לא הוזן";
            if (txt !== exp) bad.push(`${tag}: עמודה ${d} "${txt}" במקום "${exp}"`);
          }
          if (errors.length) bad.push(`${tag}: שגיאה ${errors[0]}`);
          // E2E_SHOTS=<תיקייה> שומר צילום של כרטיס הצעדים בכל מצב, להצגה לרון
          if (process.env.E2E_SHOTS) await page.locator("[data-steps-title]").first().locator("xpath=..").screenshot({ path: `${process.env.E2E_SHOTS}/${tag.replace(/ /g, "-")}.png` }).catch(() => {});
        } finally { await context.close(); }
      };
      for (let i = 0; i < 7; i++) await run(add("2026-12-06", i));   // שבוע 2, ראשון עד שבת
      await run("2026-12-02");                                         // שבוע 1
      await run("2027-02-17");                                         // שבוע 12, אחרי התוכנית
      await run("2026-12-09", { last7: true });
      await run("2026-12-09", { empty: true });
      return { ok: bad.length === 0, detail: bad.length ? bad.slice(0, 6).join(" · ") : `${cases} מצבים, כל המספרים תואמים לחישוב הנפרד` };
    },
  },
  {
    // v9.20: דוח הצעדים לפי שבוע בתוכנית. שני הצדדים: יום אחד בשבוע אינו נותן ממוצע,
    // ושני ימים כן. ותצוגת 7 הימים נשמרת במכשיר.
    name: "דוח צעדים: שבוע בתוכנית, ממוצע מיומיים, ו-7 ימים אחרונים",
    async run(browser, device) {
      const start = sundayWeeksAgo(1);          // שבוע 2
      const wk = sundayWeeksAgo(0);             // ראשון של השבוע הזה
      const prof = { age: 50, heightCm: 165, weightKg: 72, activity: "יושבני", weeklyRateG: 250, goalWeightKg: 65, returnPct: 50, startDate: start, calorieOverride: null, stepGoal: 9000, stepBaseline: 7000, tipsSeen: ["cal", "steps", "tracker", "cabinet", "trackerfill", "stepbaseline", "water", "protein", "weeklysummary", "notifyAsked", "appTour"], keepShabbat: false, fasting: false, cupMl: 250, diet: [], allergies: [], dislikes: "", name: "בדיקה", catchup: "done", lossStopAt: null };
      const lastWeek = {}; for (let i = 1; i <= 6; i++) lastWeek[new Date(Date.parse(wk + "T00:00:00Z") - i * 86400000).toISOString().slice(0, 10)] = 8000;
      const bad = [];
      const read = async (page, sel) => (await page.locator(sel).first().innerText().catch(() => "")).trim();
      // א. יום אחד בשבוע הזה, ראשון: אין ממוצע
      {
        const { context, page, errors } = await openApp(browser, device, { startDate: start, seed: { profile: prof, stepsByDate: { ...lastWeek, [wk]: 12000 }, weights: [{ date: start, kg: 72 }] } });
        await page.locator("text=דוח").last().click();
        await page.waitForTimeout(500);
        const avg = await read(page, "[data-steps-avg]");
        if (avg !== "-") bad.push("יום אחד נתן ממוצע " + avg);
        if (!(await read(page, "[data-steps-note]")).includes("מיומיים")) bad.push("חסרה שורת היומיים");
        const t = await read(page, "[data-steps-title]");
        if (!t.includes("שבוע 2 בתוכנית")) bad.push("כותרת הגרף: " + t);
        const bars = await page.locator("[data-steps-bar]").count();
        if (bars !== 7) bad.push(bars + " עמודות בשבוע");
        if (await page.locator(`[data-steps-bar="${start}"]`).count()) bad.push("שבוע קודם בגרף השבוע");
        await page.locator('[data-steps-view="last7"]').click();
        await page.waitForTimeout(300);
        if (!(await read(page, "[data-steps-title]")).includes("7 הימים האחרונים")) bad.push("תצוגת 7 ימים לא נפתחה");
        if ((await page.locator("[data-steps-bar]").count()) !== 7) bad.push("לא 7 עמודות ב-7 ימים");
        await page.reload(); await page.waitForTimeout(800);
        await page.locator("text=דוח").last().click();
        await page.waitForTimeout(500);
        if (!(await read(page, "[data-steps-title]")).includes("7 הימים האחרונים")) bad.push("הבחירה לא נשמרה");
        if (errors.length) bad.push("שגיאה: " + errors[0]);
        await context.close();
      }
      // ב. שני ימים בשבוע הזה: ממוצע (רק כשהיום אינו ראשון)
      if (TODAY > wk) {
        const { context, page, errors } = await openApp(browser, device, { startDate: start, seed: { profile: prof, stepsByDate: { ...lastWeek, [wk]: 12000, [TODAY]: 10000 }, weights: [{ date: start, kg: 72 }] } });
        await page.locator("text=דוח").last().click();
        await page.waitForTimeout(500);
        const avg = await read(page, "[data-steps-avg]");
        if (avg.replace(/,/g, "") !== "11000") bad.push("ממוצע שני ימים " + avg);
        if (!(await read(page, "[data-steps-note]")).includes("לפי 2 הימים")) bad.push("שורת לפי 2 הימים חסרה");
        if (errors.length) bad.push("שגיאה: " + errors[0]);
        await context.close();
      }
      return { ok: bad.length === 0, detail: bad.length ? bad.join(" · ") : "יום אחד בלי ממוצע · שני ימים 11,000 · 7 ימים נשמר" };
    },
  },
  {
    // The whole journey in one scenario, because the halves are meaningless apart: a rule
    // that only ever fires looks exactly like a rule that never fires. She crosses the line
    // on a weight she reports, gets the screen, lands in maintenance with the rate list
    // gone, then gains back past the second line and is offered the way back.
    // v6.01 הפסיקה להציע 500 למי שקרובה לקו, ומי שכבר בחרה 500 המשיכה לקבל את
    // הגירעון המלא. רון: "אין לי בעיה שתהיה ב-250 בלבד." המספר על המסך שלה עולה
    // בכ-275 קלוריות, ולכן זה חייב להיאמר לה.
    name: "מי שבחרה 500 ומתקרבת לקו מועברת ל-250, ורואה על זה מסך",
    async run(browser, device) {
      const start = sundayWeeksAgo(1);
      const prof = { age: 50, heightCm: 165, weightKg: 70, activity: "יושבני", weeklyRateG: 500, goalWeightKg: 60, returnPct: 50, startDate: start, calorieOverride: null, stepGoal: null, stepBaseline: null, tipsSeen: ["cal", "steps", "tracker", "cabinet", "trackerfill", "stepbaseline", "water", "protein", "weeklysummary", "notifyAsked", "appTour"], keepShabbat: false, fasting: false, cupMl: 250, diet: [], allergies: [], dislikes: "", name: "בדיקה", catchup: "done", lossStopAt: null };
      const { context, page, errors } = await openApp(browser, device, { startDate: start, seed: { profile: prof, weights: [{ date: start, kg: 70 }] } });
      const state = () => page.evaluate(() => JSON.parse(localStorage.getItem("myprime_demo_state_v1") || "{}").profile || {});
      const logWeight = async (kg) => {
        await page.locator("text=דוח").last().click();
        await page.waitForTimeout(400);
        await page.locator("text=הזיני משקל").first().click();
        await page.waitForTimeout(400);
        await page.locator('input[inputmode="decimal"]').last().fill(String(kg));
        await page.locator("text=שמור").first().click();
        await page.waitForTimeout(800);
      };
      const bad = [];
      // בגובה 165 הקו הוא 54.5 ק״ג, ו-5 ק״ג מעליו הם 59.5. 62 עדיין רחוק.
      await logWeight(62);
      if ((await state()).weeklyRateG !== 500) bad.push("הקצב זז כשעוד היה מקום");
      if (await page.locator("text=הקצב שלך עודכן").count()) bad.push("המסך הוצג כשעוד היה מקום");

      // 57 כבר בתוך 5 הקילו, ושם התקרה תופסת
      await logWeight(57);
      let body = await page.locator("body").innerText();
      if (!body.includes("הקצב שלך עודכן")) bad.push("המסך לא הוצג");
      if (!body.includes("הקצב שלך עודכן ל-250 גרם בשבוע, והיעד הקלורי היומי עלה בהתאם")) bad.push("הקופי אינו כלשונו");
      const st = await state();
      if (st.weeklyRateG !== 250) bad.push("הקצב נשאר " + st.weeklyRateG);
      if (st.lossStopAt) bad.push("היא הועברה לשמירה במקום ל-250");
      const btn = page.getByRole("button", { name: "הבנתי" }).first();
      if (await btn.count()) await btn.click();
      await page.waitForTimeout(500);
      if (await page.locator("text=הקצב שלך עודכן").count()) bad.push("המסך לא נסגר");

      await context.close();
      return { ok: bad.length === 0 && errors.length === 0, detail: bad.length ? bad.join(" · ") : `שגיאות ${errors.length ? errors[0].slice(0, 40) : "אין"}` };
    },
  },
  {
    name: "חצייה של הקו מעבירה לשמירה, ועלייה חזרה פותחת את הדרך בחזרה",
    async run(browser, device) {
      const start = sundayWeeksAgo(1);
      const prof = { age: 50, heightCm: 152, weightKg: 55, activity: "יושבני", weeklyRateG: 250, goalWeightKg: 50, returnPct: 50, startDate: start, calorieOverride: null, stepGoal: null, stepBaseline: null, tipsSeen: ["cal", "steps", "tracker", "cabinet", "trackerfill", "stepbaseline", "water", "protein", "weeklysummary", "notifyAsked", "appTour"], keepShabbat: false, fasting: false, cupMl: 250, diet: [], allergies: [], dislikes: "", name: "בדיקה", catchup: "done", lossStopAt: null };
      const { context, page, errors } = await openApp(browser, device, { startDate: start, seed: { profile: prof, weights: [{ date: start, kg: 55 }] } });
      // בלי טעינה מחדש לאורך כל התרחיש: addInitScript רץ בכל ניווט ומחזיר את
      // האחסון לזרע, כלומר טעינה מחדש הייתה מוחקת בדיוק את מה שאנחנו בודקים.
      const logWeight = async (kg) => {
        await page.locator("text=דוח").last().click();
        await page.waitForTimeout(400);
        await page.locator("text=הזיני משקל").first().click();
        await page.waitForTimeout(400);
        await page.locator('input[inputmode="decimal"]').last().fill(String(kg));
        await page.locator("text=שמור").first().click();
        await page.waitForTimeout(700);
      };
      // "נתוני בסיס" מגיע מקופל, וכל שורות המשקל והקצב יושבות בתוכו
      const openBase = async () => {
        await page.locator("text=פרופיל").last().click();
        await page.waitForTimeout(500);
        if (!(await page.locator("text=קצב ירידה").count())) {
          await page.locator("text=נתוני בסיס").first().click();
          await page.waitForTimeout(400);
        }
      };
      const state = () => page.evaluate(() => JSON.parse(localStorage.getItem("myprime_demo_state_v1") || "{}").profile || {});

      // 45 ק״ג בגובה 152 הוא BMI 19.5, מתחת לקו של BMI 20 שהוא 46.5 ק״ג
      await logWeight(45);
      let body = await page.locator("body").innerText();
      const shown = body.includes("לא ממליצים על ירידה נוספת במשקל ללא התייעצות עם דיאטנית קלינית")
        && body.includes("אנחנו ממליצים לך ליצור קשר עם הדיאטנית לקבלת הנחיות")
        && body.includes('בלחיצה על "הבנתי" את מאשרת שקראת את ההודעה הזאת')
        && !body.includes("הודעה לצוות בוואטסאפ");
      const st1 = await state();
      const moved = st1.weeklyRateG === 0 && !!st1.lossStopAt;
      // הכפתור ולא הטקסט: שורת האישור שמעליו מכילה את המילה "הבנתי" בתוכה
      await page.getByRole("button", { name: "הבנתי" }).first().click();
      await page.waitForTimeout(500);
      const acked = !!(await state()).lossAckAt;

      // ברשימת הקצבים נשארה שמירה בלבד
      await openBase();
      await page.locator("text=קצב ירידה").first().click();
      await page.waitForTimeout(400);
      body = await page.locator("body").innerText();
      const locked = !body.includes("ירידה 250 ג׳ בשבוע") && !body.includes("ירידה 500 ג׳ בשבוע") && body.includes("שמירה על המשקל");
      // שורת משקל היעד נעלמת בשמירה: אין לה יעד, והמינימום של השדה היה גבוה מהערך שבתוכו
      const noGoalRow = !body.includes("משקל יעד");
      await page.mouse.click(8, 8);   // הרקע של החלון סוגר אותו
      await page.waitForTimeout(400);

      // 48 ק״ג עדיין מתחת לקו השני, שהוא 49 ק״ג בגובה הזה
      // 48 בגובה 152 יושב בין שני הקווים: מעל 46.5 ומתחת ל-49. שם נשבר הכל פעם
      // אחת, כי הנעילה נשענה על המשקל של הרגע ולא על המצב.
      await logWeight(48);
      await openBase();
      body = await page.locator("body").innerText();
      const tooEarly = !body.includes("אפשר לחזור לירידה במשקל") && !body.includes("משקל יעד");
      await page.locator("text=קצב ירידה").first().click();
      await page.waitForTimeout(400);
      body = await page.locator("body").innerText();
      const stillLocked = !body.includes("ירידה 250 ג׳ בשבוע") && !body.includes("ירידה 500 ג׳ בשבוע");
      await page.mouse.click(8, 8);
      await page.waitForTimeout(400);

      // 49.5 בגובה 152 חוצה את הקו השני (49), ולכן ההצעה לחזור קופצת בדוח עצמו.
      // בלי זה היא עולה חזרה מעל הקו ולא יודעת שנפתחה לה הדרך, כי הכרטיס יושב
      // בפרופיל והיא מזינה משקל בדוח.
      await logWeight(49.5);
      body = await page.locator("body").innerText();
      const offered = body.includes("אפשר לחזור לירידה במשקל")
        && body.includes("לפי המשקל שהזנת, אפשר לחזור לירידה מתונה. הקצב המרבי מכאן הוא 250 גרם בשבוע.")
        && body.includes("לא עכשיו");
      await page.getByRole("button", { name: "חזרה לירידה במשקל" }).first().click();
      await page.waitForTimeout(600);
      const st2 = await state();
      const back = st2.weeklyRateG === 250 && !st2.lossStopAt;
      // מי שכבר ירדה מתחת לקו פעם אחת לא רואה 500 שוב, בשום משקל
      await openBase();
      await page.locator("text=קצב ירידה").first().click();
      await page.waitForTimeout(400);
      body = await page.locator("body").innerText();
      const noFast = body.includes("ירידה 250 ג׳ בשבוע") && !body.includes("ירידה 500 ג׳ בשבוע");
      await page.mouse.click(8, 8);
      await page.waitForTimeout(300);

      await context.close();
      const ok = shown && moved && acked && locked && noGoalRow && tooEarly && stillLocked && offered && back && noFast && !errors.length;
      return { ok, detail: `מסך ${shown} · לשמירה ${moved} · אישרה ${acked} · הקצבים נעלמו ${locked} · אין משקל יעד ${noGoalRow} · ב-48 לא מוצע ${tooEarly} · ונשאר נעול ${stillLocked} · ההצעה קפצה ${offered} · חזרה ${back} · בלי 500 ${noFast} · שגיאות ${errors.length ? errors[0].slice(0, 60) : "אין"}` };
    },
  },
  {
    name: "המסך הראשי נטען ואין שגיאת JavaScript",
    async run(browser, device) {
      const { context, page, errors } = await openApp(browser, device);
      const bar = await page.locator("text=יומן").first().isVisible().catch(() => false);
      const fab = await page.locator('[aria-label="הוספה"]').isVisible().catch(() => false);
      await context.close();
      return { ok: bar && fab && !errors.length, detail: `סרגל תחתון ${bar}, כפתור הוספה ${fab}, שגיאות ${errors.length ? errors[0].slice(0, 90) : "אין"}` };
    },
  },
  {
    // v8.37: בקשה לשער שאינה עונה. עד כאן המסך נשאר על "טוען" לנצח, והדרך היחידה הייתה
    // לסגור ולפתוח. **שני הצדדים:** בקשה אחת תקועה והשנייה עונה, והיא בפנים · שתיהן
    // תקועות, והיא מקבלת "תקלת תקשורת" ולא מסך תקוע. התקרה מקוצרת ל-1.5 שניות.
    name: "שער שאינו עונה בפתיחה: ניסיון חוזר אחד, ואז הודעת תקלה ולא מסך תקוע",
    async run(browser, device) {
      const bad = [];
      for (const hangs of [1, 2]) {
        let calls = 0;
        const { context, page, errors } = await openApp(browser, device, {
          beforeLoad: async (ctx) => {
            await ctx.addInitScript(() => localStorage.setItem("mp_access_timeout", "1500"));
            await ctx.route("**/api/access**", (route) => {
              calls++;
              if (calls <= hangs) return; // לעולם אינה עונה
              return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ allowed: true, name: "בדיקה", startDate: startForDay(10) }) });
            });
          },
        });
        await page.waitForTimeout(2500);
        const inApp = (await page.locator('[aria-label="הוספה"]').count()) > 0;
        const txt = await page.evaluate(() => document.body.innerText);
        if (hangs === 1) {
          if (!inApp) bad.push("בקשה אחת תקועה: לא נכנסה אחרי הניסיון החוזר");
          if (calls !== 2) bad.push(`בקשה אחת תקועה: ${calls} פניות ולא 2`);
        } else {
          if (inApp) bad.push("שתי בקשות תקועות: נכנסה");
          if (!txt.includes("תקלת תקשורת")) bad.push("שתי בקשות תקועות: אין הודעת תקלה");
          if (calls !== 2) bad.push(`שתי בקשות תקועות: ${calls} פניות ולא 2`);
        }
        if (errors.length) bad.push("שגיאה: " + errors[0].slice(0, 60));
        await context.close();
      }
      return { ok: bad.length === 0, detail: bad.length ? bad.join(" · ") : "תקועה אחת: נכנסה בניסיון השני · שתיים: תקלת תקשורת, בדיוק שתי פניות" };
    },
  },
  {
    // v7.74: חסימה מיידית. בחזרה לאפליקציה, לכל היותר פעם ב-5 דקות, השער נשאל שוב. **שני
    // הצדדים באותה הרצה:** תקלה, "נכנסת ממכשיר אחר" ו"לא רשומה" אינם מוציאים אותה, וביטול
    // והקפאה כן. ולפני 5 דקות לא יוצאת שום פנייה בכלל.
    name: "חסימה מיידית: חזרה לאפליקציה אחרי 5 דקות, ביטול מוציא ותקלה לא",
    async run(browser, device) {
      const bad = [];
      const { context, page, errors } = await openApp(browser, device, { clock: new Date().toISOString() });
      let mode = "ok", calls = 0;
      await context.route("**/api/access**", async (route) => {
        calls++;
        const json = (body) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
        if (mode === "abort") return route.abort();
        if (mode === "500") return route.fulfill({ status: 500, body: "oops" });
        if (mode === "ok") return json({ allowed: true, name: "בדיקה", startDate: startForDay(10) });
        if (mode === "frozen") return json({ allowed: false, reason: "frozen", back: "" });
        // v7.77: אותה חסימה, כשהשער ענה בלי סימוני המשרד
        if (mode.endsWith("-degraded")) return json({ allowed: false, reason: mode.replace("-degraded", ""), back: "", degraded: true });
        return json({ allowed: false, reason: mode });
      });
      const back = async (ms) => {
        await page.evaluate((m) => { window.__qaShift(m); document.dispatchEvent(new Event("visibilitychange")); }, ms);
        await page.waitForTimeout(700);
      };
      const inApp = async () => (await page.locator('[aria-label="הוספה"]').count()) > 0;
      mode = "cancelled";
      await back(60 * 1000);
      if (calls !== 0) bad.push("פנייה יצאה לפני 5 דקות");
      if (!(await inApp())) bad.push("יצאה מהאפליקציה לפני 5 דקות");
      for (const m of ["abort", "500", "signed_out", "not_registered", "fetch_failed", "expired-degraded", "cancelled-degraded", "frozen-degraded", "ok"]) {
        mode = m; const before = calls;
        await back(6 * 60 * 1000);
        if (calls !== before + 1) bad.push(`${m}: לא יצאה בדיוק פנייה אחת (${calls - before})`);
        if (!(await inApp())) { bad.push(`${m}: הוציא אותה מהאפליקציה`); break; }
      }
      const txt0 = await page.evaluate(() => document.body.innerText);
      if (txt0.includes("נכנסת לאפליקציה ממכשיר אחר")) bad.push("הודעת מכשיר אחר הוצגה");
      mode = "cancelled";
      await back(6 * 60 * 1000);
      const txt = await page.evaluate(() => document.body.innerText);
      if (!txt.includes("המנוי שלך בתוכנית אינו פעיל")) bad.push("ביטול לא הוציא אותה");
      if (await inApp()) bad.push("הכפתור נשאר אחרי ביטול");
      if (errors.length) bad.push("שגיאה: " + errors[0].slice(0, 60));
      await context.close();
      // הקפאה, בהרצה נפרדת
      {
        const o = await openApp(browser, device, { clock: new Date().toISOString() });
        await o.context.route("**/api/access**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ allowed: false, reason: "frozen", back: "" }) }));
        await o.page.evaluate(() => { window.__qaShift(6 * 60 * 1000); document.dispatchEvent(new Event("visibilitychange")); });
        await o.page.waitForTimeout(700);
        const t = await o.page.evaluate(() => document.body.innerText);
        if (!t.includes("התוכנית שלך בהקפאה")) bad.push("הקפאה לא הוציאה אותה");
        await o.context.close();
      }
      return { ok: bad.length === 0, detail: bad.length ? bad.join(" · ") : "5 דקות נאכפות, תשע תשובות שאינן סירוב ודאי לא מוציאות, ביטול והקפאה כן" };
    },
  },
  {
    // The tracker opens on program day 3. Checked against the two most recent real cohorts
    // rather than against a made-up "three days ago", so what the card is expected to do is
    // derived from the same rule the app uses instead of being hard-coded to a day number
    // that only lines up on a Tuesday.
    name: "יומן המעקב נפתח ביום 3 בתוכנית, לפי מחזור אמיתי",
    async run(browser, device) {
      const parts = [];
      let ok = true;
      for (const weeksAgo of [0, 1]) {
        const start = sundayWeeksAgo(weeksAgo);
        const day = programDayOn(start);
        const { context, page } = await openApp(browser, device, { startDate: start });
        const cards = await page.locator("text=יומן המעקב שלי").count();
        await context.close();
        const want = day >= 3;
        if ((cards > 0) !== want) ok = false;
        parts.push(`יום ${day}: ${cards} ${want ? "(מצופה שיופיע)" : "(מצופה שלא)"}`);
      }
      return { ok, detail: parts.join(" · ") };
    },
  },
  {
    name: "כרטיס התוכן קיים גם אחרי יום 70",
    async run(browser, device) {
      const { context, page } = await openApp(browser, device, { day: 80 });
      const n = await page.locator("text=התכנים שלך").count();
      await context.close();
      return { ok: n > 0, detail: `${n} כרטיסים ביום 80` };
    },
  },
  {
    // She can watch the Glow bonus while she waits for day 1. The point of this scenario is
    // the safety half: before her start date NOTHING of the programme is unlocked, and the
    // button must not become a side door into content she has not reached. Asserted by
    // counting programme lessons on the screen the button lands her on, which must be zero.
    name: "לפני תחילת התוכנית: כרטיס הבונוס נפתח, ואין אף שיעור של התוכנית",
    async run(browser, device) {
      // Two days from now, so she is genuinely before day 1.
      const future = new Date(Date.parse(TODAY + "T00:00:00Z") + 2 * 86400000).toISOString().slice(0, 10);
      const { context, page, errors } = await openApp(browser, device, { startDate: future, glow: true });
      const card = await page.locator("text=בונוס שמחכה לך כבר עכשיו").count();
      await page.locator("text=לצפייה בשיעורים").first().click({ timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(900);
      // The four bonus rows must be there...
      const bonus = await page.locator("text=/שיעור \\d+ - /").count();
      // ...and nothing from the programme: no week, no day, no lesson of a day.
      const weeks = await page.locator("text=/^שבוע \\d+$/").count();
      const dayRows = await page.locator('div[role="button"]').filter({ hasText: /יום \d/ }).count();
      const bad = errors.filter((e) => !/favicon|manifest/i.test(e));
      await context.close();
      return {
        ok: card > 0 && bonus >= 3 && weeks === 0 && dayRows === 0 && bad.length === 0,
        detail: `כרטיס ${card} · שיעורי בונוס ${bonus} · שבועות ${weeks} · ימים ${dayRows}`,
      };
    },
  },
  {
    // הטבת סולו לפני יום 1: השורה שלה, בלי "במתנה" ובלי "תוכנית הליווי". v7.55.
    // שני הצדדים באותה הרצה, כי שורה שמוצגת תמיד נראית בדיוק כמו שורה שמסוננת נכון:
    // מתנת הוובינר ממשיכה לקבל את השורה הישנה ולא את החדשה.
    name: "לפני תחילת התוכנית: הטבת סולו מקבלת את השורה שלה, ומתנה את שלה",
    async run(browser, device) {
      const future = new Date(Date.parse(TODAY + "T00:00:00Z") + 2 * 86400000).toISOString().slice(0, 10);
      const SOLO = "💄 קורס הביוטי Glow המלא יפתח באפליקציה ביום הראשון של התוכנית, יחד עם כל התכנים שלך.";
      const GIFT = "💄 קורס הביוטי Glow המלא במתנה יפתח באפליקציה ביום הראשון של התוכנית, יחד עם כל התכנים של תוכנית הליווי.";
      const bad = [];
      for (const [label, extra, want, notWant] of [["סולו", { glowSoonSolo: true }, SOLO, GIFT], ["מתנה", { glowSoon: true }, GIFT, SOLO]]) {
        const { context, page, errors } = await openApp(browser, device, { startDate: future, accessExtra: extra });
        await page.waitForTimeout(600);
        const t = await page.evaluate(() => document.body.innerText);
        if (!t.includes("התוכנית שלך מתחילה ביום")) bad.push(label + ": אין מסך המתנה");
        if (!t.includes(want)) bad.push(label + ": השורה שלה חסרה");
        if (t.includes(notWant)) bad.push(label + ": הוצגה השורה של האחרת");
        if (errors.length) bad.push(label + ": שגיאה " + errors[0].slice(0, 40));
        await context.close();
      }
      return { ok: bad.length === 0, detail: bad.join(" · ") || "כל אחת רואה את השורה שלה" };
    },
  },
  {
    // She is NOT marked for the bonus, so the waiting screen must stay exactly as it was.
    name: "לפני תחילת התוכנית: בלי הסימון אין כרטיס בונוס",
    async run(browser, device) {
      const future = new Date(Date.parse(TODAY + "T00:00:00Z") + 2 * 86400000).toISOString().slice(0, 10);
      const { context, page } = await openApp(browser, device, { startDate: future, glow: false });
      const card = await page.locator("text=בונוס שמחכה לך כבר עכשיו").count();
      const waiting = await page.locator("text=התוכנית שלך מתחילה ביום").count();
      await context.close();
      return { ok: card === 0 && waiting > 0, detail: `כרטיס ${card} (מצופה 0) · מסך המתנה ${waiting}` };
    },
  },
  {
    // v8.58, מסך ההמתנה החדש. שני הצדדים באותה הרצה, כי כרטיס שמוצג תמיד נראה בדיוק
    // כמו כרטיס שמסונן נכון: עם קוד הזמנה מופיע כרטיס החברה, "אולי בהמשך" מעיף אותו
    // גם אחרי טעינה מחדש, ובלי קוד אין כרטיס. בטלפון בדפדפן מופיעה הקופסה הכתומה
    // והכפתור פותח את מסך ההתקנה, ומהאייקון (מותקנת) מופיע ההסבר איך חוזרים.
    name: "מסך ההמתנה: כרטיס החברה, ההתקנה, ונכנס בגובה של טלפון",
    async run(browser, device) {
      const future = new Date(Date.parse(TODAY + "T00:00:00Z") + 3 * 86400000).toISOString().slice(0, 10);
      const REF = { code: "MAYA22", friends: 0, months: 0, via: false, until: "" };
      const bad = [];
      // א. עם קוד, בדפדפן
      {
        const { context, page, errors } = await openApp(browser, device, { startDate: future, accessExtra: { ref: REF } });
        await page.waitForTimeout(700);
        const t = await page.evaluate(() => document.body.innerText);
        if (!t.includes("רוצה לעשות את זה יחד עם חברה?")) bad.push("עם קוד: אין כרטיס חברה");
        if (!t.includes("ניתן לצרף חברה בכל זמן. הקישור נמצא תמיד בפרופיל.")) bad.push("עם קוד: חסר המשפט על הפרופיל");
        const href = await page.locator("[data-prestart-ref] a").first().getAttribute("href").catch(() => "");
        if (!/MAYA22/.test(decodeURIComponent(href || ""))) bad.push("הקישור בלי הקוד");
        // v8.59: לפני יום 1 ההודעה לחברה היא "נרשמתי... ומתחילה ב-", עם התאריך שלה.
        const msg = decodeURIComponent(href || "");
        const [yy, mm, dd] = future.split("-");
        if (!msg.includes(`ומתחילה ב-${dd}.${mm}.${yy}`)) bad.push("לפני יום 1: אין 'ומתחילה ב-' עם התאריך");
        if (msg.includes("ממש נהנית")) bad.push("לפני יום 1: 'ממש נהנית'");
        if (t.includes("הכי קל: הוסיפי")) bad.push("נשאר 'הכי קל'");
        if (device.isMobile) {
          if (!t.includes("האפליקציה עדיין לא מותקנת בטלפון שלך")) bad.push("בדפדפן: אין קופסת התקנה");
          if (t.includes("כדי לחזור")) bad.push("בדפדפן: מוצג ההסבר של מותקנת");
          const h = await page.evaluate(() => { const el = document.querySelector("[data-prestart]"); return el ? [el.scrollHeight, el.clientHeight] : [0, 0]; });
          if (device.viewport.height >= 800 && h[0] > h[1] + 2) bad.push(`גלילה: ${h[0]} מול ${h[1]}`);
          await page.locator("text=איך מתקינים").first().click();
          await page.waitForTimeout(500);
          if (!(await page.locator("[data-prestart-install-screen]").count())) bad.push("מסך ההתקנה לא נפתח");
          await page.locator("[data-install-close]").first().click();
          await page.waitForTimeout(400);
          if (await page.locator("[data-prestart-install-screen]").count()) bad.push("סגירה לא סגרה");
        }
        {
          await page.locator("text=פרופיל").last().click({ timeout: 4000 }).catch(() => {});
          await page.waitForTimeout(600);
          const ph = await page.locator('a[href*="wa.me/?text"]').first().getAttribute("href").catch(() => "");
          const pm = decodeURIComponent(ph || "");
          if (!pm.includes("ומתחילה ב-")) bad.push("בפרופיל לפני יום 1: לא ההודעה החדשה");
          await page.locator("text=יומן").last().click({ timeout: 4000 }).catch(() => {});
          await page.waitForTimeout(600);
        }
        await page.locator("[data-prestart-ref-later]").first().click();
        await page.waitForTimeout(300);
        if (await page.locator("[data-prestart-ref]").count()) bad.push("'אולי בהמשך' לא העיף");
        await page.reload(); await page.waitForTimeout(900);
        if (await page.locator("[data-prestart-ref]").count()) bad.push("הכרטיס חזר אחרי טעינה");
        if (errors.length) bad.push("שגיאה " + errors[0].slice(0, 40));
        await context.close();
      }
      // ב. בלי קוד, מותקנת
      {
        const standalone = async (ctx) => ctx.addInitScript(() => { const mm = window.matchMedia.bind(window); window.matchMedia = (q) => (/standalone/.test(q) ? { matches: true, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} } : mm(q)); });
        const { context, page } = await openApp(browser, device, { startDate: future, beforeLoad: standalone });
        await page.waitForTimeout(700);
        const t = await page.evaluate(() => document.body.innerText);
        if (t.includes("רוצה לעשות את זה יחד עם חברה?")) bad.push("בלי קוד: הופיע כרטיס חברה");
        if (!t.includes("התוכנית שלך מתחילה ביום")) bad.push("בלי קוד: אין מסך המתנה");
        if (device.isMobile) {
          if (t.includes("האפליקציה עדיין לא מותקנת")) bad.push("מותקנת: הופיעה קופסת התקנה");
          if (!t.includes("כדי לחזור")) bad.push("מותקנת: אין הסבר איך חוזרים");
        }
        await context.close();
      }
      return { ok: bad.length === 0, detail: bad.join(" · ") || "שני הצדדים תקינים" };
    },
  },
  {
    // משתתפת דיווחה: "כשנכנסים לאוכל בקטגוריה של אחרונים, לחיצה על back מחזירה
    // למסך הראשי במקום למסך הקודם." חלון ההוספה היה שכבה אחת בעיני כפתור החזרה,
    // ולכן לחיצה מתוך מסך הכמות סגרה את כולו. שלוש הלחיצות כאן הן שלוש השכבות.
    name: "חזרה מתוך מסך הכמות מחזירה לרשימת האחרונים ולא ליומן",
    async run(browser, device) {
      const recent = {
        id: "fav_יוגורט", name: "יוגורט",
        per100: { kcal: 60, p: 10, f: 1, c: 4 },
        exact: { g: 150, kcal: 90, p: 15, f: 2, c: 6 },
        measures: [{ label: "100 ג׳", g: 100 }, { label: "כף", g: 15 }, { label: "כפית", g: 5 }],
        def: 0, unit: "g", lastG: 150,
      };
      const { context, page, errors } = await openApp(browser, device, { day: 15, seed: { recents: [recent] } });
      await page.locator('[aria-label="הוספה"]').click();
      await page.waitForTimeout(400);
      await page.locator("text=הוספת מזון").first().click();
      await page.waitForTimeout(500);
      await page.locator("text=האחרונים והמועדפים שלי").first().click();
      await page.waitForTimeout(500);
      // כפתור הלשונית בדיוק, ולא כותרת המסך שמכילה את אותה מילה.
      await page.getByRole("button", { name: "אחרונים", exact: true }).click();
      await page.waitForTimeout(300);
      const onList = await page.locator("text=יוגורט").count();
      await page.locator("text=יוגורט").first().click();
      await page.waitForTimeout(400);
      // מסך הכמות: כפתור ההוספה ליומן קיים רק שם.
      const inQty = await page.locator("text=/הוסיפי ל/").count();
      // מ-v6.90 הלחיצה הראשונה שואלת קודם, כי רון לא ראה את החלונית בסמסונג:
      // ממסך הכמות היא דרשה שלוש לחיצות. **"יציאה בלי לשמור" ממשיכה בדיוק את
      // החזרה שנקטעה**, ולכן שכבה אחת בכל לחיצה נשמרה, וזה מה שנבדק כאן.
      await page.goBack();
      await page.waitForTimeout(600);
      const asked = (await page.locator('[data-ask="exit"]').count()) > 0;
      if (asked) { await page.locator('[data-ask="exit"] >> text=יציאה בלי לשמור').click(); await page.waitForTimeout(500); }
      // ואחריה: רשימת האחרונים, והחלון עדיין פתוח. זה הבאג שמשתתפת דיווחה
      // עליו, וגם עכשיו הלחיצה הזאת אינה מחזירה אותה ליומן.
      const backOnList = (await page.locator("text=יוגורט").count()) > 0
        && (await page.locator("text=/הוסיפי ל/").count()) === 0;
      await page.goBack();
      await page.waitForTimeout(500);
      // לחיצה שנייה: חזרה לבחירת הדרך, בתוך אותו חלון, ובלי לשאול שוב.
      const askedTwice = (await page.locator('[data-ask="exit"]').count()) > 0;
      const onMethod = (await page.locator("text=חיפוש מזון").count()) > 0;
      await page.goBack();
      await page.waitForTimeout(600);
      const closed = (await page.locator("text=חיפוש מזון").count()) === 0;
      const bad = errors.filter((e) => !/favicon|manifest/i.test(e));
      await context.close();
      return {
        ok: onList > 0 && inQty > 0 && asked && !askedTwice && backOnList && onMethod && closed && bad.length === 0,
        detail: `ברשימה ${onList} · במסך הכמות ${inQty} · נשאלה ${asked} · ולא שוב ${!askedTwice} · חזרה לרשימה ${backOnList} · לבחירת הדרך ${onMethod} · נסגר ${closed} · שגיאות ${bad[0] || "אין"}`,
      };
    },
  },
  {
    // משתתפת, 16 בספטמבר 2026: היא רשמה משקה יוגורט מועשר בחלבון וקיבלה 7 גרם
    // חלבון ל-500 מ"ל במקום 42. **השורש אינו באפליקציה שלנו:** המוצר קיים במאגר
    // העולמי עם ערכי התווית המדויקים, אבל רשום שם באנגלית בלבד, ולכן חיפוש
    // בעברית נפל על הפריט הגנרי שכן יש לו שם בעברית.
    //
    // **ומה שמנע ממנה לתקן:** השורה "הערכים לא נכונים" הופיעה אך ורק מיד
    // אחרי סריקת ברקוד, ולא במסך העריכה. היא כתבה "תיקנתי ולא שונה".
    //
    // המספרים כאן הם של האריזה שהיא צילמה: 53 קק"ל ו-8.4 גרם חלבון ל-100 מ"ל.
    name: "תיקון ערכים מהתווית של פריט שכבר ביומן, בלי להוסיף שורה",
    async run(browser, device) {
      const broken = { id: "y1", date: TODAY, meal: "בוקר", name: "משקה יוגורט", g: 500, unit: "ml", source: "verified", kcal: 215, p: 7, f: 3, c: 40 };
      const { context, page, errors } = await openApp(browser, device, { day: 15, seed: { log: [broken] } });
      const before = (await page.locator("text=חלבון 7 ·").count()) > 0;
      await page.locator("text=משקה יוגורט").first().click();
      await page.waitForTimeout(600);
      const onEdit = (await page.locator("text=עריכת פריט").count()) > 0;
      // זה מה שלא היה קיים לה בכלל.
      const link = page.locator("text=הערכים לא נכונים? עדכני מהתווית");
      const hasLink = (await link.count()) > 0;
      if (hasLink) { await link.first().click(); await page.waitForTimeout(600); }
      const onManual = (await page.locator("text=עדכון מהתווית").count()) > 0;
      const kcalBox = page.locator('label:text-is("קלוריות") + input');
      const protBox = page.locator('label:text-is("חלבון (ג׳)") + input');
      // מגיע מלא במה שיש לה עכשיו, ל-100 מ"ל, ובלי זנב עשרוני.
      const filled = onManual ? await kcalBox.inputValue() : "";
      const filledP = onManual ? await protBox.inputValue() : "";
      if (onManual) {
        await kcalBox.fill("53");
        await protBox.fill("8.4");
        await page.getByRole("button", { name: "עדכני" }).first().click();
        await page.waitForTimeout(800);
      }
      // שורה אחת, ובה המספרים של האריזה.
      const rows = await page.locator("text=משקה יוגורט").count();
      const fixed = (await page.locator("text=חלבון 42 ·").count()) > 0;
      const kcalShown = (await page.locator("text=/265 קק/").count()) > 0;
      const bad = errors.filter((e) => !/favicon|manifest/i.test(e));
      await context.close();
      return {
        ok: before && onEdit && hasLink && onManual && filled === "43" && filledP === "1.4" && rows === 1 && fixed && kcalShown && bad.length === 0,
        detail: `לפני ${before} · בעריכה ${onEdit} · שורת התיקון ${hasLink} · מסך התווית ${onManual} · מלא ${filled}/${filledP} · שורות ${rows} · חלבון 42 ${fixed} · 265 קק"ל ${kcalShown} · שגיאות ${bad[0] || "אין"}`,
      };
    },
  },
  {
    // **מוצר באריזה כמעט תמיד לא יימצא בחיפוש בעברית**, כי הישראליים רשומים
    // במאגר העולמי באנגלית. הברקוד אינו משתמש בשם ולכן הוא חסין לזה, ולכן
    // ההפניה יושבת ברגע שבו היא מחפשת ולא כשורה בתפריט שהיא כבר עברה.
    name: "מסך החיפוש מפנה לברקוד, וההפניה אינה נגללת החוצה",
    async run(browser, device) {
      const { context, page, errors } = await openApp(browser, device, { day: 15 });
      await page.locator('[aria-label="הוספה"]').click();
      await page.waitForTimeout(400);
      await page.locator("text=הוספת מזון").first().click();
      await page.waitForTimeout(500);
      // בתפריט עצמו אין אותה: היא שייכת לרגע שבו היא כבר מחפשת.
      const notOnMenu = (await page.locator("text=יש לך את האריזה ביד?").count()) === 0;
      await page.locator("text=חיפוש מזון").first().click();
      await page.waitForTimeout(600);
      const nudge = page.locator("text=יש לך את האריזה ביד?");
      const shown = (await nudge.count()) > 0;
      await page.locator('input[placeholder="חיפוש מזון…"]').fill("יוגורט");
      await page.waitForTimeout(1200);
      // הכותרת של מסך החיפוש אינה נגללת, ולכן היא נשארת על המסך עם התוצאות.
      const stillShown = (await nudge.count()) > 0 && (await nudge.first().isVisible());
      if (shown) { await nudge.first().click(); await page.waitForTimeout(700); }
      const onScanner = (await page.locator('input[placeholder="חיפוש מזון…"]').count()) === 0
        && (await page.locator("text=סריקת ברקוד").count()) > 0;
      const bad = errors.filter((e) => !/favicon|manifest/i.test(e));
      await context.close();
      return {
        ok: notOnMenu && shown && stillShown && onScanner && bad.length === 0,
        detail: `לא בתפריט ${notOnMenu} · בחיפוש ${shown} · נשארה אחרי הקלדה ${stillShown} · פתחה את הסורק ${onScanner} · שגיאות ${bad[0] || "אין"}`,
      };
    },
  },
  {
    // משתתפת, 2 בספטמבר 2026: "אם דיווחתי אימון כוח האינדיקציה של אימון כוח
    // צריכה להתמלא אוטומטית, כמו שאחרי שהזנתי מספר צעדים האינדיקציה מתעדכנת."
    //
    // הכלל היה בקוד ולא יכול היה לירות, כי הפעילות נשמרת עם משך הזמן בתוך השם.
    // שני הצדדים באותו תרחיש, כי תיבה שמסומנת תמיד נראית כמו תיבה שאף פעם לא.
    //
    // השעון נעוץ ליום שלישי של שבוע 2, שהוא יום 10 בתוכנית, כי רק בראשון,
    // שלישי וחמישי יש בכלל משימת אימון כוח, והיא נפתחת ביום 10.
    name: "אימון כוח שדווח מסמן את המשימה ביומן המעקב לבד",
    async run(browser, device) {
      const opts = { startDate: "2026-08-16", clock: "2026-08-25T09:00:00.000Z" };
      const { context, page, errors } = await openApp(browser, device, opts);
      const openTracker = async () => {
        await page.locator("text=הקישי למילוי המעקב").first().click();
        await page.waitForTimeout(600);
      };
      // לפני שדיווחה: אין שום סימן אוטומטי על אימון הכוח.
      await openTracker();
      const before = await page.locator("text=נרשם ביומן הפעילות").count();
      // סוגרים את היומן דרך כפתור החזרה, בדיוק כמו שהיא הייתה עושה, אחרת הוא
      // נשאר פרוש מעל כפתור הפלוס וההקשה הבאה לא מגיעה אליו.
      await page.goBack();
      await page.waitForTimeout(500);
      await page.locator('[aria-label="הוספה"]').click();
      await page.waitForTimeout(400);
      await page.locator("text=פעילות גופנית").first().click();
      await page.waitForTimeout(500);
      await page.getByText("אימון כוח", { exact: true }).first().click();
      await page.waitForTimeout(250);
      await page.locator("text=הוסף פעילות").first().click();
      await page.waitForTimeout(700);
      // ואחרי: המשימה מסומנת לבד ואומרת מאיפה זה הגיע.
      await openTracker();
      const after = await page.locator("text=נרשם ביומן הפעילות").count();
      const bad = errors.filter((e) => !/favicon|manifest/i.test(e));
      await context.close();
      return {
        ok: before === 0 && after > 0 && bad.length === 0,
        detail: `לפני ${before} · אחרי ${after} · שגיאות ${bad[0] || "אין"}`,
      };
    },
  },
  {
    // רון, 8 בספטמבר 2026: "יש לא מעט נשים שמפספסות שני דברים, אחד את הקטע של
    // כמה גרמים אכלו, ושתיים את הקטע של השמירה בסוף, כלומר הן יוצאות בלי לשמור".
    //
    // התרחיש בודק את שני הצדדים באותה הרצה, כי חלונית שקופצת תמיד נראית בדיוק
    // כמו חלונית שלא קופצת אף פעם: בלי נגיעה בכמות היא קופצת, ואחרי נגיעה בפלוס
    // היא לא, והפריט נכנס ליומן.
    name: "חלוניות הכמות והיציאה, כל אחת שואלת פעם אחת",
    async run(browser, device) {
      const { context, page, errors } = await openApp(browser, device, { day: 15 });
      const pick = async (q, label) => {
        await page.locator('[aria-label="הוספה"]').click();
        await page.waitForTimeout(400);
        await page.locator("text=הוספת מזון").first().click();
        await page.waitForTimeout(500);
        await page.locator("text=חיפוש מזון").first().click();
        await page.waitForTimeout(500);
        await page.locator('input[placeholder="חיפוש מזון…"]').fill(q);
        await page.waitForTimeout(800);
        await page.locator(`text=${label}`).first().click();
        await page.waitForTimeout(400);
      };
      // אחרי הוספה של פריט חדש קופצת מעצמה השאלה "לשמור למועדפים?", והיא חוסמת
      // את המסך עד שעונים עליה.
      const dismissFav = async () => {
        if (await page.locator("text=לשמור למועדפים?").count()) {
          await page.locator("text=לא תודה").first().click();
          await page.waitForTimeout(400);
        }
      };
      const logLen = () => page.evaluate(() => (JSON.parse(localStorage.getItem("myprime_demo_state_v1") || "{}").log || []).length);
      const add = () => page.locator("text=/הוסיפי ל/").first().click();

      // א. בלי לגעת בכמות: הכפתור שואל במקום להוסיף.
      await pick("בננה", "בננה בינונית");
      await add();
      await page.waitForTimeout(400);
      const askedQty = await page.locator('[data-ask="qty"]').count();
      await page.locator('[data-ask="qty"] >> text=אתקן את הכמות').click();
      await page.waitForTimeout(300);
      const stillQty = await page.locator("text=/הוסיפי ל/").count();
      const notYet = await logLen();

      // ב. והיא שואלת פעם אחת בלבד: אותה הקשה בדיוק, בלי לגעת, מוסיפה עכשיו.
      await add();
      await page.waitForTimeout(800);
      const askedTwice = await page.locator('[data-ask="qty"]').count();
      const afterA = await logLen();
      await dismissFav();

      // ג. אבל מזון אחר הוא שאלה אחרת, ושם היא כן נשאלת שוב.
      await pick("תפוח עץ", "תפוח עץ");
      await add();
      await page.waitForTimeout(400);
      const askedNewFood = await page.locator('[data-ask="qty"]').count();
      await page.locator('[data-ask="qty"] >> text=/^אכלתי /').click();
      await page.waitForTimeout(800);
      const afterB = await logLen();
      await dismissFav();

      // ד. והיציאה: נשאלת פעם אחת, ובפעם השנייה פשוט יוצאת.
      await pick("לחם", "לחם פרוס");
      // ההקשה חייבת לנחות בתוך מסגרת האפליקציה ומעל החלון. במחשב המסגרת ממורכזת
      // ואינה תופסת את כל החלון, ולכן אמצע המסך פשוט מפספס אותה.
      const frame = async () => {
        const f = await page.locator(".phone-frame").boundingBox();
        await page.mouse.click(Math.round(f.x + f.width / 2), Math.round(f.y + 8));
      };
      await frame();
      await page.waitForTimeout(400);
      const askedExit = await page.locator('[data-ask="exit"]').count();
      await page.locator('[data-ask="exit"] >> text=חזרה').click();
      await page.waitForTimeout(300);
      const stayed = await page.locator("text=/הוסיפי ל/").count();
      await frame();
      await page.waitForTimeout(600);
      const askedExitTwice = await page.locator('[data-ask="exit"]').count();
      const closed = (await page.locator("text=/הוסיפי ל/").count()) === 0;
      const atEnd = await logLen();

      const bad = errors.filter((e) => !/favicon|manifest/i.test(e));
      await context.close();
      return {
        ok: askedQty === 1 && stillQty > 0 && notYet === 0 && askedTwice === 0 && afterA === 1
          && askedNewFood === 1 && afterB === 2
          && askedExit === 1 && stayed > 0 && askedExitTwice === 0 && closed && atEnd === 2
          && bad.length === 0,
        detail: `נשאלה ${askedQty} · נשארה ${stillQty} · לא נוסף ${notYet} · לא נשאלה שוב ${askedTwice} · ביומן ${afterA} · במזון אחר נשאלה ${askedNewFood} · ביומן ${afterB} · ביציאה נשאלה ${askedExit} · חזרה ${stayed} · ולא שוב ${askedExitTwice} · נסגר ${closed} · בסוף ${atEnd} · שגיאות ${bad[0] || "אין"}`,
      };
    },
  },
  {
    // רון, 9 בספטמבר 2026, אחרי בדיקה בסמסונג: "נכנסתי שוב, לחצתי על גרם, זה
    // הפך ל-1 גרם ושמר ללא חלונית", ו"כשאני עושה אחורנית בסמסונג אני לא רואה
    // שקופצת לי החלונית כי לא שמרתי".
    //
    // שניהם היו אמיתיים. הקשה על המספר מסמנת את כל הספרות, ומקש מחיקה אחד מוחק
    // את כולן: הרצפה של 1 כתבה 1 במקומן, **וזה נספר כ"נגעה בכמות"**, ולכן
    // החלונית שתקה בדיוק ברגע שהמספר הכי שגוי. וכפתור החזרה דרש שלוש לחיצות
    // עד לחלונית, כי הוא יורד שכבה אחת בכל פעם.
    //
    // שני הצדדים באותה הרצה בכוונה: מספר שנמחק ומספר שהוקלד, וחזרה ששואלת
    // ואז חזרה שלא, כי כלל שיורה תמיד נראה בדיוק כמו כלל שלא יורה אף פעם.
    name: "מחיקת הכמות אינה קופצת לגרם אחד, וחזרה שואלת בלחיצה הראשונה",
    async run(browser, device) {
      const { context, page, errors } = await openApp(browser, device, { day: 15 });
      const pick = async (q, label) => {
        await page.locator('[aria-label="הוספה"]').click();
        await page.waitForTimeout(400);
        await page.locator("text=הוספת מזון").first().click();
        await page.waitForTimeout(500);
        await page.locator("text=חיפוש מזון").first().click();
        await page.waitForTimeout(500);
        await page.locator('input[placeholder="חיפוש מזון…"]').fill(q);
        await page.waitForTimeout(800);
        await page.locator(`text=${label}`).first().click();
        await page.waitForTimeout(400);
      };
      // הקלוריות של מסך הכמות עצמו, ולא הראשון שנמצא במסך: ביומן שמאחור יש
      // שורות עם אותה מילה בדיוק.
      const kcalOnScreen = () => page.evaluate(() => {
        const lbl = [...document.querySelectorAll("span")].find((x) => x.textContent.trim() === "קלוריות");
        return lbl ? lbl.parentElement.lastElementChild.textContent.trim() : "?";
      });
      const inp = page.locator('input[inputmode="numeric"]').first();
      const bad = [];

      // א. מחיקת המספר. השדה נשאר ריק, והכמות לא זזה.
      await pick("בננה", "בננה בינונית");
      const start = await inp.inputValue();
      const kcalStart = await kcalOnScreen();
      await inp.click();
      await page.waitForTimeout(250);
      await page.keyboard.press("Backspace");
      await page.waitForTimeout(400);
      const emptied = await inp.inputValue();
      const kcalEmpty = await kcalOnScreen();
      if (start !== "118") bad.push(`נכנסה עם ${start} ולא 118`);
      if (emptied !== "") bad.push(`אחרי מחיקה השדה מכיל "${emptied}"`);
      if (kcalEmpty !== kcalStart) bad.push(`הקלוריות זזו: ${kcalStart} ← ${kcalEmpty}`);

      // ומכיוון שמחיקה אינה בחירה, החלונית עדיין קופצת, ועם המספר המקורי.
      await page.locator("text=/הוסיפי ל/").first().click();
      await page.waitForTimeout(500);
      const askText = (await page.locator('[data-ask="qty"]').innerText().catch(() => "")).replace(/\n/g, " ");
      if (!askText.includes("118")) bad.push(`החלונית לא נוקבת ב-118: "${askText.slice(0, 60)}"`);
      await page.locator('[data-ask="qty"] >> text=/^אכלתי /').click();
      await page.waitForTimeout(900);
      const savedG = await page.evaluate(() => { const l = (JSON.parse(localStorage.getItem("myprime_demo_state_v1") || "{}").log || []); return l.length ? l[l.length - 1].g : null; });
      if (savedG !== 118) bad.push(`נשמרו ${savedG} ג׳ במקום 118`);
      if (await page.locator("text=לשמור למועדפים?").count()) {
        await page.locator("text=לא תודה").first().click();
        await page.waitForTimeout(400);
      }

      // ב. ומספר שהוקלד באמת כן נחשב בחירה, ואינו נעצר.
      await pick("תפוח עץ", "תפוח עץ");
      await inp.click();
      await page.waitForTimeout(200);
      await inp.fill("70");
      await page.waitForTimeout(400);
      await page.locator("text=/הוסיפי ל/").first().click();
      await page.waitForTimeout(900);
      if (await page.locator('[data-ask="qty"]').count()) bad.push("נשאלה אף שהקלידה כמות");
      const typedG = await page.evaluate(() => { const l = (JSON.parse(localStorage.getItem("myprime_demo_state_v1") || "{}").log || []); return l.length ? l[l.length - 1].g : null; });
      if (typedG !== 70) bad.push(`נשמרו ${typedG} ג׳ במקום 70`);
      if (await page.locator("text=לשמור למועדפים?").count()) {
        await page.locator("text=לא תודה").first().click();
        await page.waitForTimeout(400);
      }

      // ג. כפתור החזרה: שואל בלחיצה הראשונה, ולא שוב באותו ביקור.
      await pick("לחם", "לחם פרוס");
      await page.goBack().catch(() => {});
      await page.waitForTimeout(700);
      const askedOnFirstBack = await page.locator('[data-ask="exit"]').count();
      if (askedOnFirstBack !== 1) bad.push("החזרה הראשונה לא שאלה");
      await page.locator('[data-ask="exit"] >> text=חזרה').click();
      await page.waitForTimeout(400);
      if (!(await page.locator("text=/הוסיפי ל/").count())) bad.push('"חזרה" לא השאירה אותה במסך הכמות');
      await page.goBack().catch(() => {});
      await page.waitForTimeout(700);
      if (await page.locator('[data-ask="exit"]').count()) bad.push("נשאלה פעמיים באותו ביקור");
      const backToList = await page.locator('input[placeholder="חיפוש מזון…"]').count();
      if (!backToList) bad.push("החזרה השנייה לא הביאה אותה לרשימה");
      const finalLen = await page.evaluate(() => (JSON.parse(localStorage.getItem("myprime_demo_state_v1") || "{}").log || []).length);
      if (finalLen !== 2) bad.push(`ביומן ${finalLen} פריטים במקום 2`);

      const errs = errors.filter((e) => !/favicon|manifest/i.test(e));
      await context.close();
      return {
        ok: bad.length === 0 && errs.length === 0,
        detail: bad.length ? bad.join(" · ") : `118 ← ריק ← 118 · הוקלד 70 · חזרה שאלה פעם אחת · שגיאות ${errs[0] || "אין"}`,
      };
    },
  },
  {
    // רון, 9 בספטמבר 2026: "קדימה". היא מסיימת שיחה שלמה עם ה-AI, רואה על המסך
    // את הפריטים עם הקלוריות, **וזה נראה כאילו זה כבר נשמר.** מה שמכניס אותם
    // ליומן הוא כפתור אחד שמתחתיהם.
    //
    // ומה שנמדד לפני הבנייה, כי זה משנה את גודל הנזק: **השיחה עצמה אינה הולכת
    // לאיבוד** כל עוד האפליקציה פתוחה, לפי v4.81, והכרטיס חוזר בפתיחה הבאה של
    // החלון. מה שכן: הפריטים אינם ביומן, והיא אינה יודעת את זה.
    //
    // ובמסך ה-AI אין בכלל הקשה מחוץ לחלון, כי הוא במסך מלא. שתי דרכי היציאה
    // היחידות שם הן ה-✕ וכפתור החזרה של הטלפון, ושתיהן נבדקות כאן.
    name: "שיחת AI שלא נשמרה שואלת לפני היציאה, ולא נמחקת",
    async run(browser, device) {
      const answer = { reply: "רשמתי לך תפוח אחד", done: true, items: [{ name: "תפוח", grams: 180, kcal: 94, p: 0, f: 0, c: 25 }] };
      const { context, page, errors } = await openApp(browser, device, { day: 15, aiAnswer: answer });
      const openAi = async () => {
        await page.locator('[aria-label="הוספה"]').click();
        await page.waitForTimeout(400);
        await page.locator("text=הוספת מזון").first().click();
        await page.waitForTimeout(500);
        await page.locator("text=ספרי לי מה אכלת").first().click();
        await page.waitForTimeout(600);
      };
      const logLen = () => page.evaluate(() => (JSON.parse(localStorage.getItem("myprime_demo_state_v1") || "{}").log || []).length);
      const bad = [];

      await openAi();
      await page.locator("textarea").fill("אכלתי תפוח");
      await page.locator("textarea").press("Enter");
      // ההשוואה מול מאגרי המזון מקבלת עד שבע שניות לפני שהיא נופלת חזרה להערכה.
      await page.waitForTimeout(9000);
      if (!(await page.locator("text=הוסיפי ליומן").count())) bad.push("כרטיס התוצאות לא הופיע");

      // א. ה-✕. במסך ה-AI זו דרך היציאה הגלויה היחידה.
      await page.locator('[aria-label="סגירה"]').first().click();
      await page.waitForTimeout(600);
      const askedOnClose = await page.locator('[data-ask="exit"]').count();
      if (askedOnClose !== 1) bad.push("ה-✕ לא שאל");
      const askText = (await page.locator('[data-ask="exit"]').innerText().catch(() => "")).replace(/\n/g, " ");
      if (!askText.includes("בשיחה")) bad.push(`הוצגה ההודעה של מסך הכמות: "${askText.slice(0, 70)}"`);
      if (!askText.includes("הוסיפי ליומן")) bad.push("ההודעה אינה מפנה לכפתור בשמו");

      // "חזרה" משאירה אותה בשיחה, עם הכרטיס.
      await page.locator('[data-ask="exit"] >> text=חזרה').click();
      await page.waitForTimeout(400);
      if (!(await page.locator("text=הוסיפי ליומן").count())) bad.push('"חזרה" הוציאה אותה מהשיחה');

      // ב. ופעם אחת בלבד לכל פתיחה של החלון, כמו בצד השני.
      await page.locator('[aria-label="סגירה"]').first().click();
      await page.waitForTimeout(700);
      if (await page.locator('[data-ask="exit"]').count()) bad.push("נשאלה פעמיים באותו ביקור");
      if (await page.locator("textarea").count()) bad.push("החלון לא נסגר");
      if ((await logLen()) !== 0) bad.push("נשמר ליומן בלי שהיא הקישה על ההוספה");

      // ג. ומה שנמדד לפני הבנייה: השיחה חוזרת, ואפשר לשמור ממנה.
      await openAi();
      if (!(await page.locator("text=רשמתי לך תפוח אחד").count())) bad.push("השיחה לא חזרה");
      if (!(await page.locator("text=הוסיפי ליומן").count())) bad.push("כרטיס התוצאות לא חזר");
      await page.locator("text=הוסיפי ליומן").first().click();
      await page.waitForTimeout(900);
      if ((await logLen()) !== 1) bad.push("ההוספה מהכרטיס שחזר לא עבדה");

      const errs = errors.filter((e) => !/favicon|manifest/i.test(e));
      await context.close();
      return {
        ok: bad.length === 0 && errs.length === 0,
        detail: bad.length ? bad.join(" · ") : `✕ שאל · הודעת השיחה · חזרה נשארה · לא נשאלה שוב · השיחה חזרה ונשמרה · שגיאות ${errs[0] || "אין"}`,
      };
    },
  },
  {
    // משתתפת, 9 בספטמבר 2026: "כשמוסיפים ארוחה מהאחרונים והמועדפים שלי, כפתור
    // back מעיף מהאפליקציה."
    //
    // שוחזר בדפדפן על הקוד שבייצור: היא מוסיפה מזון, קופצת השאלה "לשמור
    // למועדפים?", **הלחיצה הראשונה על חזרה לא עושה כלום, והשנייה סוגרת את
    // האפליקציה כשהחלונית עדיין על המסך.** החלוניות שחיות ברמת האפליקציה לא
    // נחשבו שכבה, ורשומה מתה בהיסטוריה בלעה את הלחיצה הראשונה.
    //
    // שני הצדדים באותה הרצה: החלונית נסגרת בלחיצה, **ולפני כן החלון עצמו עדיין
    // יורד שכבה בכל לחיצה** כפי שנקבע ב-v6.72, כדי שהתיקון לא ידרוס אותו.
    name: "חזרה סוגרת את חלונית המועדפים, ואינה בולעת לחיצות",
    async run(browser, device) {
      const { context, page, errors } = await openApp(browser, device, { day: 15 });
      const bad = [];
      const has = (t) => page.locator(`text=${t}`).count();

      await page.locator('[aria-label="הוספה"]').click();
      await page.waitForTimeout(400);
      await page.locator("text=הוספת מזון").first().click();
      await page.waitForTimeout(500);
      await page.locator("text=חיפוש מזון").first().click();
      await page.waitForTimeout(500);
      await page.locator('input[placeholder="חיפוש מזון…"]').fill("בננה");
      await page.waitForTimeout(900);
      await page.locator("text=בננה בינונית").first().click();
      await page.waitForTimeout(500);

      // א. מתוך מסך הכמות, החלון עדיין יורד שכבה בכל לחיצה (v6.72 ו-v6.90).
      await page.goBack().catch(() => {});
      await page.waitForTimeout(600);
      if (!(await page.locator('[data-ask="exit"]').count())) bad.push("החזרה ממסך הכמות לא שאלה");
      await page.locator('[data-ask="exit"] >> text=יציאה בלי לשמור').click();
      await page.waitForTimeout(500);
      if (!(await page.locator('input[placeholder="חיפוש מזון…"]').count())) bad.push("לא חזרה לרשימת החיפוש");

      // ב. ועכשיו מוסיפים באמת, כדי שתקפוץ השאלה על המועדפים.
      await page.locator("text=בננה בינונית").first().click();
      await page.waitForTimeout(500);
      await addFromQty(page);
      await page.waitForTimeout(900);
      if (!(await has("לשמור למועדפים?"))) bad.push("חלונית המועדפים לא קפצה");

      // הלחיצה הראשונה סוגרת אותה. על הקוד שבייצור היא לא עושה כלום.
      await page.goBack().catch(() => {});
      await page.waitForTimeout(700);
      const stillPrompt = await has("לשמור למועדפים?");
      const outside = page.url().includes("/start");
      if (stillPrompt) bad.push("החלונית נשארה על המסך אחרי לחיצת חזרה");
      if (outside) bad.push("*** יצאה מהאפליקציה ***");
      // ולא נשמרה בטעות: חזרה היא "לא תודה", לא "כן, שמרי".
      const favs = await page.evaluate(() => (JSON.parse(localStorage.getItem("myprime_demo_state_v1") || "{}").favorites || []).length);
      if (favs !== 0) bad.push(`נשמרו ${favs} מועדפים אף שלא אישרה`);
      // והמזון עצמו כן נשמר ליומן, כי ההוספה כבר קרתה לפני החלונית.
      const logged = await page.evaluate(() => (JSON.parse(localStorage.getItem("myprime_demo_state_v1") || "{}").log || []).length);
      if (logged !== 1) bad.push(`ביומן ${logged} פריטים במקום 1`);

      // ג. ואחרי שהכל סגור, אין לחיצה מתה: היומן אינו בולע לחיצה בשקט.
      const stillApp = await page.locator('[aria-label="הוספה"]').count();
      if (!stillApp) bad.push("מסך היומן לא מוצג בסוף");

      const errs = errors.filter((e) => !/favicon|manifest/i.test(e));
      await context.close();
      return {
        ok: bad.length === 0 && errs.length === 0,
        detail: bad.length ? bad.join(" · ") : `שכבות נשמרו · החלונית נסגרה בלחיצה · לא נשמרה · ביומן 1 · שגיאות ${errs[0] || "אין"}`,
      };
    },
  },
  {
    // אותה משתתפת: "כינוי לארוחה, כמו שיש אפשרות בכרטיסי אשראי לתת שם כינוי
    // לכרטיס." ורון: "לא מבין למה לא לרשום גם ביומן." לכן הכינוי נבדק כאן
    // דווקא ביומן, ולא רק במועדפים.
    name: "כינוי שניתן בשמירה למועדפים מופיע גם ביומן",
    async run(browser, device) {
      const { context, page, errors } = await openApp(browser, device);
      await page.locator('[aria-label="הוספה"]').click();
      await page.waitForTimeout(400);
      await page.locator("text=הוספת מזון").first().click();
      await page.waitForTimeout(500);
      await page.locator("text=חיפוש מזון").first().click();
      await page.waitForTimeout(500);
      await page.locator('input[type="text"], input:not([type])').first().fill("בננה");
      await page.waitForTimeout(700);
      await page.locator("text=בננה בינונית").first().click();
      await page.waitForTimeout(400);
      await addFromQty(page);
      await page.waitForTimeout(500);
      // החלונית קופצת מעצמה, והשדה מגיע מלא מראש בשם הקיים.
      const asked = await page.locator("text=לשמור למועדפים?").count();
      const box = page.locator('input[maxlength="60"]').first();
      const prefill = await box.inputValue();
      await box.fill("הבננה של הבוקר");
      await page.locator("text=כן, שמרי").first().click();
      await page.waitForTimeout(800);
      const renamed = await page.locator("text=הבננה של הבוקר").count();
      const oldName = await page.locator("text=בננה בינונית").count();
      const bad = errors.filter((e) => !/favicon|manifest/i.test(e));
      await context.close();
      return {
        ok: asked > 0 && prefill === "בננה בינונית" && renamed > 0 && oldName === 0 && bad.length === 0,
        detail: `חלונית ${asked} · מולא מראש "${prefill}" · ביומן ${renamed} · השם הישן ${oldName} · שגיאות ${bad[0] || "אין"}`,
      };
    },
  },
  {
    // בקשה של משתתפת: "לא רואה את סך הקלוריות שאכלתי בכל ארוחה". התרחיש בודק את
    // שני הצדדים באותה הרצה, כי שורה שמופיעה תמיד נראית בדיוק כמו שורה שאינה
    // מופיעה אף פעם: בסדר ההזנה אין סיכום, ובלחיצה על "לפי הארוחה" יש.
    // יום 15 הוא לפני שמשימת החלבון נפתחת, ולכן כאן גם נבדק שאין שם חלבון.
    name: "סך הקלוריות בכל ארוחה מופיע רק בסידור לפי הארוחה",
    async run(browser, device) {
      const { context, page, errors } = await openApp(browser, device, { day: 15 });
      const add = async (q, pick) => {
        await page.locator('[aria-label="הוספה"]').click();
        await page.waitForTimeout(400);
        await page.locator("text=הוספת מזון").first().click();
        await page.waitForTimeout(500);
        await page.locator("text=חיפוש מזון").first().click();
        await page.waitForTimeout(500);
        await page.locator('input[type="text"], input:not([type])').first().fill(q);
        await page.waitForTimeout(700);
        await page.locator("text=" + pick).first().click();
        await page.waitForTimeout(400);
        await addFromQty(page);
        await page.waitForTimeout(700);
        const fav = await page.locator("text=לא תודה").count();
        if (fav) { await page.locator("text=לא תודה").first().click(); await page.waitForTimeout(400); }
      };
      await add("בננה", "בננה בינונית");
      await add("ביצה", "ביצה גדולה");
      // בסדר ההזנה אין שורת סיכום בכלל.
      const before = await page.locator('text=/^בוקר$/').count();
      await page.locator("text=לפי הארוחה").first().click();
      await page.waitForTimeout(500);
      const head = page.locator('text=/^\\d[\\d,]* קק״ל$/');
      const heads = await head.count();
      const txt = heads ? await head.first().innerText() : "";
      const sum = parseInt(txt.replace(/[^\d]/g, ""), 10);
      // הסכום נמדד מול מה שבאמת רשום בשורות, ולא מול מספר קבוע.
      const rows = await page.locator("text=/· \\d+ קק״ל/").allInnerTexts();
      const want = rows.reduce((a, t) => a + (parseInt((t.match(/(\d+) קק״ל/) || [])[1] || "0", 10)), 0);
      const protein = await page.locator("text=/ג׳ חלבון/").count();
      const bad = errors.filter((e) => !/favicon|manifest/i.test(e));
      await context.close();
      return {
        ok: before === 0 && heads === 1 && sum > 0 && sum === want && protein === 0 && bad.length === 0,
        detail: `לפני ${before} · כותרות ${heads} · "${txt}" מול ${want} · חלבון ${protein} · שגיאות ${bad[0] || "אין"}`,
      };
    },
  },
  {
    // בקשה של משתתפת: "כדאי להוסיף אפשרות לדווח חצאים ולא רק מספר עגול של שעות
    // שינה." המספר שבין הפלוס למינוס הוא שדה, והפלוס עצמו נשאר בשלמים.
    // משימת השינה נפתחת בשבוע 4 יום 2, ולכן היום נבנה מיום ראשון של שבוע 4.
    name: "שעות שינה מקבלות חצאים בהקלדה, והפלוס נשאר בשלמים",
    async run(browser, device) {
      // תאריך קבוע: 26.07 הוא יום ראשון, ו-26.08 הוא רביעי של שבוע 5. משימת השינה
      // נפתחת בשבוע 4 יום 2, ובשבת אין משימות כלל, ולכן בלי שעון נעוץ התרחיש היה
      // עובר בימים מסוימים ונופל באחרים.
      const { context, page, errors } = await openApp(browser, device, { startDate: "2026-07-26", clock: "2026-08-26T09:00:00.000Z" });
      await page.locator("text=הקישי למילוי המעקב").first().click();
      await page.waitForTimeout(600);
      const row = page.locator('text="שעות שינה"').first();
      const has = await row.count();
      const box = page.locator('input[inputmode="decimal"]').first();
      const isField = await box.count();
      await box.fill("6.5");
      await page.waitForTimeout(400);
      const typed = await box.inputValue();
      // הפלוס מוסיף שעה שלמה על גבי החצי, ולא חצי שעה.
      // בסדר ה-DOM: מינוס, שדה, פלוס. ב-RTL ה"ימני" חזותית הוא דווקא המינוס,
      // ולכן הבחירה היא לפי הסדר בקוד ולא לפי המיקום על המסך.
      await page.locator('input[inputmode="decimal"]').first().locator("xpath=following-sibling::button").first().click();
      await page.waitForTimeout(400);
      const afterPlus = await box.inputValue();
      const bad = errors.filter((e) => !/favicon|manifest/i.test(e));
      await context.close();
      return {
        ok: has > 0 && isField === 1 && typed === "6.5" && afterPlus === "7.5" && bad.length === 0,
        detail: `שורה ${has} · שדה ${isField} · הוקלד "${typed}" · אחרי פלוס "${afterPlus}" · שגיאות ${bad[0] || "אין"}`,
      };
    },
  },
  {
    // A participant reported that back from inside a recipe landed her on the diary instead
    // of the recipe list. The open recipe was not a layer the back handler could see. This
    // is the one part of the Android back button a desktop browser can actually reproduce,
    // because both arrive as the same popstate.
    name: "חזרה מתוך מתכון מחזירה לרשימת המתכונים ולא ליומן",
    async run(browser, device) {
      const { context, page, errors } = await openApp(browser, device, { day: 15 });
      await page.locator('text="מתכונים"').last().click();
      await page.waitForTimeout(500);
      const searchBox = page.locator('input[placeholder*="חיפוש מתכון"]');
      const listBefore = await searchBox.count();
      await page.locator("img[alt]").first().click();
      await page.waitForTimeout(400);
      const inDetail = (await searchBox.count()) === 0;
      await page.goBack();
      await page.waitForTimeout(500);
      const backOnList = (await searchBox.count()) > 0;
      const bad = errors.filter((e) => !/favicon|manifest/i.test(e));
      await context.close();
      return {
        ok: listBefore > 0 && inDetail && backOnList && bad.length === 0,
        detail: `רשימה ${listBefore > 0} · נכנסה למתכון ${inDetail} · חזרה לרשימה ${backOnList}`,
      };
    },
  },
  {
    // v9.39: הודעת הבוקר. שורה בראש התכנים של היום, חלון בהקשה, כפתור החזרה סוגר רק את
    // החלון, והסינון "הודעות בוקר" ב"כל התוכנית". ובשבת אין שורה.
    name: "הודעת הבוקר: שורה, חלון, חזרה, וסינון",
    async run(browser, device) {
      const bad = [];
      const { MORNING } = await import("../../src/content/morning.js");
      const o = await openApp(browser, device, { startDate: "2026-12-13", clock: "2026-12-15T08:00:00Z" });
      const p = o.page;
      await p.locator('[data-tut="contentcard"]').first().click();
      await p.waitForTimeout(700);
      const row = p.locator("[data-morning-row]").first();
      if (!(await row.count())) bad.push("אין שורת הודעת בוקר");
      else {
        const box = await row.boundingBox();
        const first = await p.locator('div[role="button"]').filter({ hasText: "הושלם" }).first().boundingBox().catch(() => null);
        await row.click(); await p.waitForTimeout(400);
        const sheet = p.locator("[data-morning-sheet]");
        if (!(await sheet.count())) bad.push("החלון לא נפתח");
        else {
          const t = await sheet.innerText();
          const probe = MORNING["1-3"].split("\n").map((l) => l.replace(/[*▪️]/g, "").trim()).filter((l) => l.length > 25)[1] || "";
          if (!t.includes(probe.slice(0, 20))) bad.push("החלון לא מציג את ההודעה של שבוע 1 יום 3");
          if (/\*[^*\s]/.test(t)) bad.push("כוכביות על המסך");
          await p.goBack(); await p.waitForTimeout(500);
          if (await sheet.count()) bad.push("החזרה לא סגרה את החלון");
          if (!(await p.locator("[data-morning-row]").count())) bad.push("החזרה סגרה את כל מסך התכנים");
        }
      }
      await p.locator('[data-tut="content-tab-all"]').first().click().catch(() => {});
      await p.waitForTimeout(400);
      await p.getByRole("button", { name: "הודעות בוקר", exact: true }).click().catch(() => bad.push("אין סינון הודעות בוקר"));
      await p.waitForTimeout(400);
      const labels = await p.locator("[data-morning-row]").allInnerTexts();
      if (!labels.some((x) => x.includes("שבוע 1 יום 1")) || !labels.some((x) => x.includes("שבוע 1 יום 3"))) bad.push("הסינון לא מציג את ימי השבוע");
      if (labels.some((x) => x.includes("שבוע 1 יום 4"))) bad.push("הסינון מציג יום שעוד לא הגיע");
      if (o.errors.length) bad.push("שגיאה: " + o.errors[0].slice(0, 40));
      await o.context.close();
      // שבת: אין שורה.
      const s = await openApp(browser, device, { startDate: "2026-12-13", clock: "2026-12-19T08:00:00Z" });
      await s.page.locator('[data-tut="contentcard"], [aria-label="כל התוכנית"]').first().click().catch(() => {});
      await s.page.waitForTimeout(600);
      const sat = await s.page.evaluate(() => document.body.innerText.includes("הודעת הבוקר"));
      if (sat) bad.push("בשבת הופיעה הודעת בוקר");
      await s.context.close();
      return { ok: bad.length === 0, detail: bad.length ? bad.join(" · ") : "שורה, חלון עם ההודעה, חזרה שסוגרת רק את החלון, סינון, ובשבת כלום" };
    },
  },
  {
    // לפני מיין: הודעות הבוקר במצבים שאינם יום רגיל. יום 1, לפני ההתחלה, אחרי יום 70,
    // מצטרפת באמצע, קונת Glow לבד, וחזרה מתוך "כל התוכנית". עם E2E_SHOTS נשמר צילום לכל מצב.
    name: "הודעות הבוקר: יום 1, לפני ההתחלה, אחרי יום 70, באמצע, Glow לבד, וחזרה",
    async run(browser, device) {
      const bad = [];
      const { MORNING } = await import("../../src/content/morning.js");
      const shot = async (p, tag) => { if (process.env.E2E_SHOTS) await p.screenshot({ path: `${process.env.E2E_SHOTS}/state-${tag}-${device.name.length}.png` }); };
      const probeOf = (k) => (MORNING[k].split("\n").map((l) => l.replace(/[*▪️•]/g, "").trim()).filter((l) => l.length > 20)[0] || "").slice(0, 14);
      const dismiss = async (p) => { await p.getByRole("button", { name: "לא עכשיו", exact: true }).first().click({ timeout: 1500 }).catch(() => {}); await p.waitForTimeout(200); };
      const openContent = async (p) => { await p.locator('[data-tut="contentcard"], [aria-label="כל התוכנית"]').first().click().catch(() => {}); await p.waitForTimeout(600); };
      const filterRows = async (p, week) => {
        await p.locator('[data-tut="content-tab-all"]').first().click().catch(() => {});
        await p.waitForTimeout(300);
        await p.getByRole("button", { name: "הודעות בוקר", exact: true }).click().catch(() => bad.push("אין סינון הודעות בוקר"));
        await p.waitForTimeout(300);
        if (week) { await p.locator(`button:text-is("שבוע ${week}")`).first().click().catch(() => {}); await p.waitForTimeout(300); }
        return p.locator("[data-morning-row]").allInnerTexts();
      };
      // א. יום 1, ראשון בבוקר.
      {
        const o = await openApp(browser, device, { startDate: "2026-12-13", clock: "2026-12-13T07:30:00Z" });
        const p = o.page; await dismiss(p); await openContent(p);
        const row = p.locator("[data-morning-row]").first();
        if (!(await row.count())) bad.push("יום 1: אין שורה");
        else {
          await row.click(); await p.waitForTimeout(400);
          const t = await p.locator("[data-morning-sheet]").innerText().catch(() => "");
          if (!t.includes(probeOf("1-1"))) bad.push("יום 1: החלון לא מציג את שבוע 1 יום 1");
          await shot(p, "day1");
          await p.goBack(); await p.waitForTimeout(400);
        }
        if (o.errors.length) bad.push("יום 1: שגיאה " + o.errors[0].slice(0, 40));
        await o.context.close();
      }
      // ב. לפני ההתחלה: אין הודעת בוקר בשום מקום, ואין שגיאה.
      {
        const o = await openApp(browser, device, { startDate: "2026-12-27", clock: "2026-12-18T08:00:00Z" });
        const p = o.page; await p.waitForTimeout(700);
        if (await p.evaluate(() => document.body.innerText.includes("הודעת הבוקר"))) bad.push("לפני ההתחלה: הופיעה הודעת בוקר");
        await shot(p, "prestart");
        if (o.errors.length) bad.push("לפני ההתחלה: שגיאה " + o.errors[0].slice(0, 40));
        await o.context.close();
      }
      // ג. אחרי יום 70: אין הודעה של היום, וכל 60 פתוחות בסינון.
      {
        const o = await openApp(browser, device, { startDate: "2026-09-27", clock: "2026-12-17T08:00:00Z" });
        const p = o.page; await dismiss(p); await openContent(p);
        const today = await p.locator("[data-morning-row]").count();
        await shot(p, "after70-today");
        const w10 = await filterRows(p, 10);
        if (!w10.some((x) => x.includes("שבוע 10 יום 6"))) bad.push("אחרי יום 70: אין את שבוע 10 יום 6 בסינון");
        const row = p.locator("[data-morning-row]").filter({ hasText: "שבוע 10 יום 6" }).first();
        if (await row.count()) {
          await row.click(); await p.waitForTimeout(400);
          const sig = await p.locator("[data-morning-sig]").count();
          if (!sig) bad.push("אחרי יום 70: אין חתימה בהודעה האחרונה");
          await shot(p, "after70-w10d6");
          await p.goBack(); await p.waitForTimeout(400);
          if (await p.locator("[data-morning-sheet]").count()) bad.push("אחרי יום 70: החזרה לא סגרה");
        }
        if (today > 0 && !w10.length) bad.push("אחרי יום 70: שורה בלי סינון");
        if (o.errors.length) bad.push("אחרי יום 70: שגיאה " + o.errors[0].slice(0, 40));
        await o.context.close();
      }
      // ד. מצטרפת באמצע: שבוע 3 יום 3. ההודעה של היום היא 3-3, והסינון מראה רק מה שכבר הגיע.
      {
        const o = await openApp(browser, device, { startDate: "2026-11-29", clock: "2026-12-15T08:00:00Z" });
        const p = o.page; await dismiss(p); await openContent(p);
        const row = p.locator("[data-morning-row]").first();
        if (!(await row.count())) bad.push("באמצע: אין שורה היום");
        else {
          await row.click(); await p.waitForTimeout(400);
          const t = await p.locator("[data-morning-sheet]").innerText().catch(() => "");
          if (!t.includes(probeOf("3-3"))) bad.push("באמצע: ההודעה של היום אינה שבוע 3 יום 3");
          await shot(p, "mid-today");
          await p.goBack(); await p.waitForTimeout(400);
        }
        const w1 = await filterRows(p, 1);
        if (w1.length !== 6) bad.push(`באמצע: בשבוע 1 ${w1.length} הודעות ולא 6`);
        await p.locator('button:text-is("שבוע 3")').first().click().catch(() => {});
        await p.waitForTimeout(300);
        const w3 = await p.locator("[data-morning-row]").allInnerTexts();
        if (!w3.some((x) => x.includes("שבוע 3 יום 3"))) bad.push("באמצע: חסר שבוע 3 יום 3");
        if (w3.some((x) => x.includes("שבוע 3 יום 4"))) bad.push("באמצע: מוצג יום שעוד לא הגיע");
        await shot(p, "mid-filter");
        if (o.errors.length) bad.push("באמצע: שגיאה " + o.errors[0].slice(0, 40));
        await o.context.close();
      }
      // ה. קונת Glow לבד: אין לה הודעות בוקר.
      {
        const o = await openApp(browser, device, { glow: true, glowFull: true, product: "glow" });
        const p = o.page; await p.waitForTimeout(900);
        if (await p.evaluate(() => document.body.innerText.includes("הודעת הבוקר") || document.body.innerText.includes("הודעות בוקר"))) bad.push("Glow לבד: הופיעה הודעת בוקר");
        await shot(p, "glow");
        if (o.errors.length) bad.push("Glow: שגיאה " + o.errors[0].slice(0, 40));
        await o.context.close();
      }
      // ו. חזרה מתוך "כל התוכנית" בלי סינון: החלון נסגר, והיום הפתוח נשאר.
      {
        const o = await openApp(browser, device, { startDate: "2026-12-06", clock: "2026-12-16T08:00:00Z" });
        const p = o.page; await dismiss(p); await openContent(p);
        await p.locator('[data-tut="content-tab-all"]').first().click().catch(() => {});
        await p.waitForTimeout(400);
        await p.locator('button:text-is("שבוע 1")').first().click().catch(() => {});
        await p.waitForTimeout(300);
        await p.locator('div[role="button"]').filter({ hasText: /^יום 2/ }).first().click().catch(() => {});
        await p.waitForTimeout(500);
        const row = p.locator("[data-morning-row]").first();
        if (!(await row.count())) bad.push("כל התוכנית: אין שורה ביום שנפתח");
        else {
          await row.click(); await p.waitForTimeout(400);
          const t = await p.locator("[data-morning-sheet]").innerText().catch(() => "");
          if (!t.includes(probeOf("1-2"))) bad.push("כל התוכנית: החלון לא מציג את שבוע 1 יום 2");
          await shot(p, "all-sheet");
          await p.goBack(); await p.waitForTimeout(500);
          if (await p.locator("[data-morning-sheet]").count()) bad.push("כל התוכנית: החזרה לא סגרה");
          if (!(await p.locator("[data-morning-row]").count())) bad.push("כל התוכנית: החזרה סגרה גם את היום");
          await shot(p, "all-after-back");
        }
        if (o.errors.length) bad.push("כל התוכנית: שגיאה " + o.errors[0].slice(0, 40));
        await o.context.close();
      }
      return { ok: bad.length === 0, detail: bad.length ? bad.join(" · ") : "יום 1, לפני ההתחלה, אחרי יום 70, באמצע, Glow לבד, וחזרה מתוך כל התוכנית" };
    },
  },
  {
    // v9.39: כל 60 הודעות הבוקר, אחת אחת, דרך הסינון. כל הודעה נפתחת בלי שגיאה, בלי כוכביות
    // על המסך, בלי גלילה הצידה, עם כל הקישורים שבה, וכפתור הסגירה בתוך המסך. עם E2E_SHOTS
    // נשמר צילום של כל אחת.
    name: "הודעות הבוקר: כל 60 ההודעות נפתחות ונראות תקין",
    async run(browser, device) {
      const bad = [];
      const { MORNING } = await import("../../src/content/morning.js");
      const o = await openApp(browser, device, { startDate: "2026-10-04", clock: "2026-12-11T08:00:00Z" });
      const p = o.page;
      await p.waitForTimeout(600);
      await p.getByRole("button", { name: "לא עכשיו", exact: true }).first().click({ timeout: 2000 }).catch(() => {});
      await p.waitForTimeout(300);
      await p.locator('[data-tut="contentcard"], [aria-label="כל התוכנית"]').first().click().catch(() => {});
      await p.waitForTimeout(600);
      await p.locator('[data-tut="content-tab-all"]').first().click().catch(() => {});
      await p.waitForTimeout(300);
      if (process.env.E2E_SHOTS) await p.screenshot({ path: `${process.env.E2E_SHOTS}/morning-start-${device.name.length}.png` });
      await p.getByRole("button", { name: "הודעות בוקר", exact: true }).click();
      await p.waitForTimeout(300);
      let n = 0;
      for (let w = 1; w <= 10; w++) {
        await p.getByRole("button", { name: String(w), exact: true }).first().click().catch(async () => { await p.locator(`button:text-is("שבוע ${w}")`).first().click().catch(() => {}); });
        await p.waitForTimeout(250);
        for (let d = 1; d <= 6; d++) {
          const row = p.locator("[data-morning-row]").filter({ hasText: `שבוע ${w} יום ${d}` }).first();
          if (!(await row.count())) { bad.push(`אין שורה לשבוע ${w} יום ${d}`); continue; }
          await row.click(); await p.waitForTimeout(250);
          const sheet = p.locator("[data-morning-sheet]");
          if (!(await sheet.count())) { bad.push(`${w}-${d} לא נפתח`); continue; }
          const info = await p.evaluate(() => {
            const b = document.querySelector("[data-morning-body]");
            const sc = b.parentElement;
            const close = [...document.querySelectorAll("[data-morning-sheet] button")].find((x) => x.textContent === "סגירה");
            const r = close.getBoundingClientRect();
            const sig = b.querySelector("[data-morning-sig]");
            return { text: b.innerText, links: b.querySelectorAll("a").length, wide: sc.scrollWidth > sc.clientWidth + 2, closeIn: r.bottom <= window.innerHeight && r.top >= 0,
              sig: sig ? sig.textContent : "", sigLast: !!sig && b.lastElementChild === sig, sigBold: !!sig && Number(getComputedStyle(sig).fontWeight) >= 700,
              ruleBeforeSig: !!sig && !!sig.previousElementSibling && sig.previousElementSibling.tagName === "HR" };
          });
          const src = MORNING[`${w}-${d}`];
          const wantLinks = (src.match(/https?:\/\/[^\s]+|www\.[^\s]+/g) || []).length;
          if (/\*[^\s*]/.test(info.text) || /[^\s*]\*/.test(info.text)) bad.push(`${w}-${d} כוכביות על המסך`);
          if (info.links !== wantLinks) bad.push(`${w}-${d} קישורים ${info.links} מתוך ${wantLinks}`);
          if (info.wide) bad.push(`${w}-${d} גלילה הצידה`);
          if (!info.closeIn) bad.push(`${w}-${d} כפתור הסגירה מחוץ למסך`);
          const lastLine = src.split("\n").map((l) => l.replace(/[*▪️]/g, "").trim()).filter(Boolean).pop() || "";
          // v9.40: סוף ההודעה נבדק בלי רווחים, כי החתימה יורדת לשורה משלה.
          if (!info.text.replace(/\s/g, "").includes(lastLine.replace(/\s/g, "").slice(0, 12))) bad.push(`${w}-${d} חסר סוף ההודעה`);
          if (!/^ענת/.test(info.sig) || !info.sigLast || !info.sigBold) bad.push(`${w}-${d} החתימה לא בשורה משלה ומודגשת`);
          if (info.ruleBeforeSig) bad.push(`${w}-${d} קו הפרדה צמוד לחתימה`);
          if (process.env.E2E_SHOTS) {
            await p.screenshot({ path: `${process.env.E2E_SHOTS}/morning-${device.name.length}-${w}-${d}.png` });
            await p.evaluate(() => { const b = document.querySelector("[data-morning-body]").parentElement; b.scrollTop = b.scrollHeight; });
            await p.waitForTimeout(100);
            await p.screenshot({ path: `${process.env.E2E_SHOTS}/morning-${device.name.length}-${w}-${d}-end.png` });
          }
          await sheet.getByRole("button", { name: "סגירה" }).click(); await p.waitForTimeout(150);
          n++;
        }
      }
      if (o.errors.length) bad.push("שגיאה: " + o.errors[0].slice(0, 50));
      await o.context.close();
      return { ok: bad.length === 0 && n === 60, detail: bad.length ? bad.slice(0, 6).join(" · ") : `${n} הודעות נפתחו ונבדקו` };
    },
  },
  {
    // v8.53: שבוע 2 יום 3 בסדר חדש רק ממחזור 15.11.2026. מי שהתחילה קודם רואה את הסדר
    // הישן, והווי שסימנה נשאר על אותו סרטון. שני הצדדים באותה הרצה.
    name: "שבוע 2 יום 3: סדר חדש ממחזור 15.11, והישנות נשארות כמו שהיו",
    async run(browser, device) {
      const rowsOf = async (page) => {
        await page.locator('[data-tut="contentcard"]').first().click();
        await page.waitForTimeout(700);
        return page.evaluate(() => {
          const want = ["דרגת הקושי", "מבוא לאימוני הכוח", "אימון מס' 1"];
          const rows = [...document.querySelectorAll('div[role="button"]')];
          return want.map((w) => {
            const r = rows.find((el) => el.textContent.includes(w));
            return r ? { w, top: r.getBoundingClientRect().top, done: !!r.querySelector("svg.lucide-check") } : { w, top: -1, done: false };
          });
        });
      };
      const seedDone = (done) => async (ctx) => ctx.addInitScript((d) => localStorage.setItem("mp_content_done_v1", JSON.stringify(d)), done);
      const o = await openApp(browser, device, { startDate: "2026-11-08", clock: "2026-11-17T08:00:00Z", beforeLoad: seedDone({ "W2D3-0": 1 }) });
      const old = await rowsOf(o.page); const oErr = o.errors.filter((e) => !/favicon|manifest/i.test(e)); await o.context.close();
      const n = await openApp(browser, device, { startDate: "2026-11-15", clock: "2026-11-24T08:00:00Z", beforeLoad: seedDone({ "W2D3-1": 1 }) });
      const nu = await rowsOf(n.page); const nErr = n.errors.filter((e) => !/favicon|manifest/i.test(e)); await n.context.close();
      const order = (rs) => rs.slice().filter((r) => r.top >= 0).sort((a, b) => a.top - b.top).map((r) => r.w).join(" > ");
      const oOk = order(old) === "מבוא לאימוני הכוח > אימון מס' 1 > דרגת הקושי" && old.find((r) => r.w === "מבוא לאימוני הכוח").done && !old.find((r) => r.w === "דרגת הקושי").done;
      const nOk = order(nu) === "דרגת הקושי > מבוא לאימוני הכוח > אימון מס' 1" && nu.find((r) => r.w === "מבוא לאימוני הכוח").done && !nu.find((r) => r.w === "דרגת הקושי").done;
      return { ok: oOk && nOk && !oErr.length && !nErr.length, detail: `ישנה: ${order(old)} · חדשה: ${order(nu)}` };
    },
  },
  {
    // Same fault one screen over: back from inside a lesson used to shut the whole content
    // screen. The tab strip only exists in the list views, so its absence is what says a
    // lesson is open, and the close button says we are still inside the content screen.
    name: "חזרה מתוך שיעור נשארת במסך התוכן ולא סוגרת אותו",
    async run(browser, device) {
      const { context, page, errors } = await openApp(browser, device, { day: 15 });
      // Straight into today's lessons. Going through "כל התוכנית" would work too, but the
      // shortest path to an open lesson is the one least likely to break for an unrelated
      // reason and hide what this scenario is actually about.
      // **התרחיש הזה נכשל בשבת, וזו מגבלה שלו ולא באג באפליקציה.** הוא נכנס דרך
      // "התכנים שלך היום", ובשבת אין תוכן חדש ולכן `data-tut="contentcard"`
      // אינו קיים כלל והכרטיס מציג "כל התוכנית פתוחה לך". אומת ב-22 באוגוסט
      // 2026: אין שגיאת ריצה, מסך התוכן תקין, והכניסה בלבד היא שלא נמצאת.
      // התיקון הנכון הוא להיכנס דרך "כל התוכנית" ולפתוח שבוע, כי מ-v5.16 שום
      // יום אינו נפתח מעצמו. ראה סעיף 28.
      await page.locator('[data-tut="contentcard"], [aria-label="כל התוכנית"]').first().click();
      await page.waitForTimeout(700);
      const tabs = page.locator('[data-tut^="content-tab-"]');
      const rows = page.locator('div[role="button"]');
      // Not every role=button on the screen is a lesson, and some are off screen, so try a
      // few and give each a short leash rather than letting one hidden row eat 30 seconds.
      const n = Math.min(await rows.count(), 10);
      for (let i = 0; i < n; i++) {
        const row = rows.nth(i);
        if (!(await row.isVisible().catch(() => false))) continue;
        await row.click({ timeout: 3000 }).catch(() => {});
        await page.waitForTimeout(350);
        if ((await tabs.count()) === 0) break;   // a lesson opened
      }
      const inLesson = (await tabs.count()) === 0;
      await page.goBack();
      await page.waitForTimeout(500);
      const backInList = (await tabs.count()) > 0;
      const stillOpen = (await page.locator('[aria-label="סגירה"]').count()) > 0;
      const bad = errors.filter((e) => !/favicon|manifest/i.test(e));
      await context.close();
      return {
        ok: inLesson && backInList && stillOpen && bad.length === 0,
        detail: `נכנסה לשיעור ${inLesson} · חזרה לרשימה ${backInList} · מסך התוכן עדיין פתוח ${stillOpen}`,
      };
    },
  },
  {
    // Nothing here opened "כל התוכנית" until now, and that is how a plain ReferenceError
    // shipped: a variable was removed while a line below still used it. The build passes on
    // that, and every offline check passes on it, because it only throws while rendering.
    name: "מסך כל התוכנית נפתח, מציג שבועות, ובלי שגיאת JavaScript",
    async run(browser, device) {
      const { context, page, errors } = await openApp(browser, device, { day: 15 });
      // The card carries data-tut; matching on its text hits the heading inside it, which is
      // not the clickable element.
      await page.locator('[data-tut="contentcard"], [aria-label="כל התוכנית"]').first().click();
      await page.waitForTimeout(500);
      await page.locator('[data-tut="content-tab-all"]').first().click();
      await page.waitForTimeout(600);
      const weeks = await page.locator("text=/^שבוע \\d+$/").count();
      // The day heading is not a line of its own: it carries the "היום" badge and the lesson
      // summary beside it, so an anchored "^יום N$" never matched and the screen was reported
      // empty while it was in fact fine. Matched on the row itself rather than on loose text,
      // which would also hit every wrapper around it and then click something unclickable.
      const dayRows = page.locator('div[role="button"]').filter({ hasText: /יום \d/ });
      const days = await dayRows.count();
      // She must be able to open a day and see its lessons.
      if (days > 0) { await dayRows.first().click({ timeout: 5000 }).catch(() => {}); await page.waitForTimeout(400); }
      const bad = errors.filter((e) => !/favicon|manifest/i.test(e));
      await context.close();
      return { ok: weeks > 0 && days > 0 && bad.length === 0, detail: `${weeks} שבועות · ${days} ימים · ${bad.length} שגיאות ${bad[0] || ""}` };
    },
  },
  {
    name: "הוספת מזון מהחיפוש מגיעה ליומן",
    async run(browser, device) {
      const { context, page } = await openApp(browser, device);
      await page.locator('[aria-label="הוספה"]').click();
      await page.waitForTimeout(400);
      await page.locator("text=הוספת מזון").first().click();
      await page.waitForTimeout(500);
      await page.locator("text=חיפוש מזון").first().click();
      await page.waitForTimeout(500);
      const box = page.locator('input[type="text"], input:not([type])').first();
      await box.fill("בננה");
      await page.waitForTimeout(700);
      await page.locator("text=בננה בינונית").first().click();
      await page.waitForTimeout(400);
      const add = page.locator("text=/הוסיפי ל/").first();
      const had = await add.count();
      if (had) await addFromQty(page);
      await page.waitForTimeout(500);
      const inDiary = await page.locator("text=בננה בינונית").count();
      await context.close();
      return { ok: had > 0 && inDiary > 0, detail: `כפתור הוספה ${had}, מופיע ביומן ${inDiary}` };
    },
  },
  {
    // רון: "ההסתברות שבדיוק מה שרשום במאגר זה בדיוק מה שהיא אכלה היא אפסית."
    // לכן אין יותר הוספה מהירה בתוצאות החיפוש, והקשה בכל מקום בשורה פותחת את
    // מסך הכמות. ובאותו תרחיש גם: "לחצתי על המוצר עשיתי איקס, לא חזרתי למסך החיפוש."
    name: "שורת חיפוש נפתחת לכמות, וה-✕ שם מחזיר לתוצאות ולא סוגר הכל",
    async run(browser, device) {
      const { context, page, errors } = await openApp(browser, device);
      const sheetTitle = () => page.evaluate(() => {
        const ov = Array.from(document.querySelectorAll("div")).find((d) => getComputedStyle(d).backgroundColor === "rgba(58, 43, 48, 0.4)" && d.style.position === "absolute");
        if (!ov || !ov.firstElementChild) return "אין חלון פתוח";
        const h = ov.firstElementChild.querySelector("span");
        return h ? h.innerText.trim() : "?";
      });
      await page.locator('[aria-label="הוספה"]').click();
      await page.waitForTimeout(400);
      await page.locator("text=הוספת מזון").first().click();
      await page.waitForTimeout(500);
      await page.locator("text=חיפוש מזון").first().click();
      await page.waitForTimeout(500);
      const box = page.locator('input[placeholder="חיפוש מזון…"]');
      await box.fill("בננה");
      await page.waitForTimeout(800);

      const bad = [];
      // בשורת התוצאה אין יותר שום כפתור, ולכן אין דרך להוסיף כמות של המאגר בטעות.
      const btns = await page.evaluate(() => {
        const row = Array.from(document.querySelectorAll("div")).find((d) => d.children.length === 2 && d.innerText.startsWith("בננה בינונית"));
        return row ? row.querySelectorAll("button").length : -1;
      });
      if (btns !== 0) bad.push("בשורת התוצאה יש " + btns + " כפתורים");
      // הקשה על הקצה של השורה, שם ישב הפלוס, פותחת את מסך הכמות
      const row = page.locator("text=בננה בינונית").first();
      const box2 = await row.boundingBox();
      if (box2) await page.mouse.click(box2.x + 10, box2.y + box2.height / 2);
      await page.waitForTimeout(600);
      if (!(await page.locator("text=שיוך לארוחה").count())) bad.push("מסך הכמות לא נפתח");

      // ✕ בשורת הכותרת: הכפתור האחרון
      await page.evaluate(() => {
        const ov = Array.from(document.querySelectorAll("div")).find((d) => getComputedStyle(d).backgroundColor === "rgba(58, 43, 48, 0.4)" && d.style.position === "absolute");
        const bs = ov.firstElementChild.children[0].querySelectorAll("button");
        bs[bs.length - 1].click();
      });
      await page.waitForTimeout(600);
      const title = await sheetTitle();
      if (title === "אין חלון פתוח") bad.push("✕ סגר את הכל במקום לחזור");
      const left = await page.evaluate(() => { const i = document.querySelector('input[placeholder="חיפוש מזון…"]'); return i ? i.value : ""; });
      if (left !== "בננה") bad.push("החיפוש לא נשמר, נשאר " + JSON.stringify(left));

      await context.close();
      return { ok: bad.length === 0 && errors.length === 0, detail: bad.length ? bad.join(" · ") : `חזרה אל "${title}" · שגיאות ${errors.length ? errors[0].slice(0, 40) : "אין"}` };
    },
  },
  {
    name: "הסרגל התחתון מוסתר כשחלון פתוח",
    async run(browser, device) {
      const { context, page } = await openApp(browser, device);
      const fab = page.locator('[aria-label="הוספה"]');
      await fab.click();
      await page.waitForTimeout(500);
      const stillThere = await fab.isVisible().catch(() => false);
      await context.close();
      return { ok: !stillThere, detail: stillThere ? "הפלוס המרכזי נשאר גלוי מעל החלון" : "מוסתר כמצופה" };
    },
  },
  {
    name: "מסך ההמלצות נפתח ומגיע לשאלה",
    async run(browser, device) {
      const { context, page } = await openApp(browser, device);
      await page.locator('[aria-label="הוספה"]').click();
      await page.waitForTimeout(400);
      const entry = page.locator("text=/מה כדאי/").first();
      if (!(await entry.count())) { await context.close(); return { ok: false, detail: "לא נמצא הכניסה למסך ההמלצות בתפריט ההוספה" }; }
      await entry.click();
      await page.waitForTimeout(600);
      // כפתור ולא טקסט חופשי, וזו הייתה נפילה אמיתית של הבדיקה ב-23 באוגוסט 2026:
      // הביטוי הקודם תפס גם "המשך משימת הצעדים" בכרטיס שמאחורי החלונית, שמופיע
      // רק בימים מסוימים. הבדיקה לחצה על אלמנט מוסתר וחיכתה לו 30 שניות.
      const cont = page.getByRole("button", { name: /הבנתי|קבלי המלצות/ }).first();
      if (await cont.count()) { await cont.click(); await page.waitForTimeout(500); }
      const q = await page.locator("text=/ספרי לי מה את רוצה לאכול/").count();
      const btn = await page.locator("text=קבלי המלצות").count();
      await context.close();
      return { ok: q > 0 && btn > 0, detail: `שאלה ${q}, כפתור ${btn}` };
    },
  },
  {
    name: "כפתור \"קבלי המלצות\" נמצא בתוך המסך ולא מתחתיו",
    async run(browser, device) {
      const { context, page } = await openApp(browser, device);
      await page.locator('[aria-label="הוספה"]').click();
      await page.waitForTimeout(400);
      const entry = page.locator("text=/מה כדאי/").first();
      if (!(await entry.count())) { await context.close(); return { ok: false, detail: "לא נמצא הכניסה למסך ההמלצות" }; }
      await entry.click();
      await page.waitForTimeout(600);
      const cont = page.getByRole("button", { name: /הבנתי|קבלי המלצות/ }).first();
      if (await cont.count()) { await cont.click(); await page.waitForTimeout(500); }
      const btn = page.locator("text=קבלי המלצות").first();
      if (!(await btn.count())) { await context.close(); return { ok: false, detail: "הכפתור לא נמצא" }; }
      const box = await btn.boundingBox();
      const h = device.viewport.height;
      await context.close();
      const ok = !!box && box.y >= 0 && box.y + box.height <= h + 1;
      return { ok, detail: box ? `הכפתור ב-y=${Math.round(box.y)} וגובה המסך ${h}` : "אין מיקום" };
    },
  },
  {
    name: "הודעה שאינה על אוכל מקבלת את המשפט הקבוע ובלי רעיונות",
    async run(browser, device) {
      const context = await browser.newContext({ ...device, locale: "he-IL", timezoneId: "Asia/Jerusalem" });
      const FIXED = "אני מצטערת, אני יכולה לעזור רק ברעיונות לאוכל באפליקציה הזו 🙂 רק רוצה להגיד לך, שתמיד את יכולה לשתף בקבוצת הוואטסאפ שלך, או את ענת בפרטי. אם בא לך רעיון לארוחה, כתבי לי ואשמח לעזור.";
      // The model is not in the loop here: this asserts that the screen RENDERS a refusal
      // with no options, instead of falling onto the v4.47 error path.
      await context.route("**/api/**", (route) => {
        const url = route.request().url();
        const json = (b) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(b) });
        if (url.includes("/api/access")) return json({ allowed: true, name: "בדיקה", startDate: startForDay(10) });
        if (url.includes("/api/ai")) return json({ content: [{ type: "text", text: JSON.stringify({ intro: FIXED, options: [], note: "" }) }] });
        return json({ ok: true, items: [] });
      });
      await context.addInitScript((sd) => {
        localStorage.setItem("myprime_access_email", "qa@myprime.co.il");
        localStorage.setItem("myprime_start_date", sd);
        localStorage.setItem("myprime_install_ack", "1");
        localStorage.setItem("myprime_demo_state_v1", JSON.stringify({ onboarded: true, profile: { age: 50, heightCm: 165, weightKg: 72, activity: "יושבני", weeklyRateG: 250, goalWeightKg: 66, returnPct: 50, startDate: sd, calorieOverride: null, stepGoal: null, stepBaseline: null, tipsSeen: ["cal", "steps", "tracker", "cabinet", "trackerfill", "stepbaseline", "water", "protein", "weeklysummary", "notifyAsked"], keepShabbat: false, fasting: false, cupMl: 250, diet: [], allergies: [], dislikes: "", name: "בדיקה", catchup: "done" }, log: [], weights: [], activityLog: [], waterByDate: {}, stepsByDate: {}, favorites: [], recents: [], checkins: {}, goalAckWeek: 99 }));
      }, startForDay(10));
      const page = await context.newPage();
      await page.goto(BASE, { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(2600);
      await page.addStyleTag({ content: "*,*::before,*::after{animation:none!important;transition:none!important}" }).catch(() => {});
      await page.locator('[aria-label="הוספה"]').click();
      await page.waitForTimeout(400);
      await page.locator("text=/מה כדאי/").first().click();
      await page.waitForTimeout(600);
      const cont = page.getByRole("button", { name: /הבנתי|קבלי המלצות/ }).first();
      if (await cont.count()) { await cont.click(); await page.waitForTimeout(500); }
      await page.locator("textarea, input[type='text']").first().fill("אין לי כוח, בא לי לוותר על כל התוכנית");
      await page.locator("text=קבלי המלצות").first().click();
      await page.waitForTimeout(2500);
      const sentence = await page.locator("text=רק ברעיונות לאוכל").count();
      const cards = await page.locator("text=/^אופציה /").count();
      const error = await page.locator("text=/לא הצלחתי|אופס/").count();
      await context.close();
      return { ok: sentence > 0 && cards === 0 && error === 0, detail: `משפט קבוע ${sentence}, כרטיסי אופציה ${cards}, הודעת שגיאה ${error}` };
    },
  },
  {
    name: "שאלת התזכורת היומית מוצגת פעם אחת ואפשר לסגור אותה",
    async run(browser, device) {
      const { context, page } = await openApp(browser, device, { neverAskedNotify: true });
      await page.waitForTimeout(1800); // the prompt waits 1.4s after the day screen settles
      // The app only asks when push exists AND permission was never answered. A headless
      // browser usually starts at "denied", and then staying quiet is the correct behaviour.
      const env = await page.evaluate(() => ({
        push: "serviceWorker" in navigator && "PushManager" in window && "Notification" in window,
        perm: "Notification" in window ? Notification.permission : "none",
      }));
      if (!env.push || env.perm !== "default") {
        await context.close();
        return { ok: true, skip: true, detail: `בדפדפן כאן ההרשאה היא "${env.perm}" ולא "default", ולכן האפליקציה צודקת בכך שהיא שותקת` };
      }
      const shown = await page.locator("text=שנזכיר לך כל ערב?").count();
      if (shown) await page.locator("text=לא עכשיו").first().click();
      await page.waitForTimeout(400);
      const gone = await page.locator("text=שנזכיר לך כל ערב?").count();
      const fabClickable = await page.locator('[aria-label="הוספה"]').click({ timeout: 4000 }).then(() => true).catch(() => false);
      await context.close();
      return { ok: shown > 0 && gone === 0 && fabClickable, detail: `הוצגה ${shown}, נסגרה ${gone === 0}, המסך משוחרר ${fabClickable}` };
    },
  },
  {
    name: "מסך ההתקנה מוצג בטלפון שעוד לא התקינה",
    async run(browser, device) {
      const context = await browser.newContext({ ...device, locale: "he-IL", timezoneId: "Asia/Jerusalem" });
      await stubApi(context, { startDate: startForDay(10) });
      await context.addInitScript(() => {
        localStorage.setItem("myprime_access_email", "qa@myprime.co.il");
        localStorage.removeItem("myprime_install_ack");
      });
      const page = await context.newPage();
      await page.goto(BASE, { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(2600);
      const shown = await page.locator("text=/מסך הבית|התקנה/").count();
      await context.close();
      const isPhone = device.isMobile;
      // On a desktop there is no home screen, so the app must NOT show it there.
      return { ok: isPhone ? shown > 0 : shown === 0, detail: isPhone ? `בטלפון, נמצאו ${shown}` : `במחשב, נמצאו ${shown} (מצופה 0)` };
    },
  },
  {
    // The install video is an addition and never a route: if Bunny does not answer, the
    // written steps must still be there. Both halves are asserted here, because the screen
    // she lands on from the link is the one place where a blank is a lost participant.
    name: "מסך ההתקנה מציג את ההנחיות הכתובות מעל הסרטון",
    async run(browser, device) {
      if (!device.isMobile) return { skip: true, detail: "מסך ההתקנה מוצג בטלפון בלבד" };
      const context = await browser.newContext({ ...device, locale: "he-IL", timezoneId: "Asia/Jerusalem" });
      await context.route("**/api/**", (route) => {
        const url = route.request().url();
        const json = (b) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(b) });
        if (url.includes("/api/bunny-token")) return json({ url: "about:blank", expires: 0 });
        if (url.includes("/api/access")) return json({ allowed: true, name: "בדיקה", startDate: startForDay(10) });
        return json({ ok: true });
      });
      await context.addInitScript(() => {
        localStorage.setItem("myprime_access_email", "qa@myprime.co.il");
        localStorage.removeItem("myprime_install_ack");
      });
      const page = await context.newPage();
      await page.goto(BASE, { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(3000);
      const intro = await page.locator("text=/ואותם שלבים בסרטון קצר/").count();
      const frame = await page.locator('iframe[title="סרטון התקנה"]').count();
      // באייפון אין נגן מ-v8.10 אלא אנימציה בתוך המסך, ולכן היא שתופסת את מקומו
      const walk = await page.locator('[data-walk="ios"]').count();
      const plain = await page.locator("text=/^אייפון \\(Safari\\)$|^אנדרואיד \\(Chrome\\)$/").count();
      const list = await page.locator("ol li").count();
      const shots = await page.locator('img[src*="/guides/install-ios-"]').count();
      const vidNote = await page.locator("text=בסרטון רואים את המסלול של שלוש הנקודות").count();
      // הכלל החדש: ההנחיות הכתובות קודם והסרטון אחריהן. הסרטון מצלם מסך טלפון
      // שלם, ולכן כשהוא ראשון הוא דוחף את השלבים אל מחוץ לתמונה, וזה בדיוק מה
      // שרון תפס בבדיקה. השוואת המיקום היא על סדר האלמנטים בדף ולא על העין.
      const stepsFirst = await page.evaluate(() => {
        const ol = document.querySelector("ol");
        const f = document.querySelector('iframe[title="סרטון התקנה"], [data-walk="ios"]');
        if (!ol || !f) return null;
        return !!(ol.compareDocumentPosition(f) & Node.DOCUMENT_POSITION_FOLLOWING);
      });
      const isIOS = /iphone|ipad|ipod/i.test(device.userAgent || "");
      await context.close();
      // מערכת הפעלה שאין לה עדיין מזהה סרטון חייבת להיראות בדיוק כמו לפני התוספת:
      // או פתיח ונגן, או אף אחד מהם. אין חצי מסך. הכותרת היא תמיד הרגילה.
      const player = isIOS ? walk === 1 && frame === 0 : frame === 1 && walk === 0;
      const full = intro === 1 && player && stepsFirst === true;
      const none = intro === 0 && frame === 0 && walk === 0;
      // באייפון שתי התמונות של הסרגל חייבות להיות שם, כי בלעדיהן ההנחיה חוזרת
      // לתאר צורה במקום מקום, וזה מה ששלח משתתפת לכפתור ה-AirPlay שעל הסרטון.
      // מ-v8.76 שלוש: נוספה שורת הכתובת עם שלושת הקווים.
      const shotsOk = isIOS ? shots === 3 : true;
      // מ-v8.10 המשפט ירד: ההדרכה באייפון שואלת איזה סרגל היא רואה ומראה רק את המסלול
      // שלה, ולכן אין יותר מסלול אחד שצריך להסביר. ובאנדרואיד הוא מעולם לא הופיע.
      const noteOk = vidNote === 0;
      return { ok: (full || none) && plain === 1 && list >= 4 && shotsOk && noteOk, detail: `${full ? "סרטון אחרי השלבים" : none ? "בלי סרטון (אין עדיין מזהה)" : `לא עקבי: פתיח ${intro}, נגן ${frame}, השלבים ראשונים ${stepsFirst}`} · ${list} שלבים · תמונות ${shots} · הערת הסרטון ${vidNote}` };
    },
  },
  {
    // v8.10: the iPhone install guide is an animation on the screen and not a Bunny video,
    // so that at step 2 it stops and asks which Safari bar she sees, and plays only her
    // path. Ron: a woman who has one bar went looking for the other one. Both sides are
    // asserted in one run: before she answers nothing of step 2 is shown, and after she
    // picks the three dots the share-button path never appears. Then "לצפות שוב" restarts.
    name: "הדרכת ההתקנה באייפון עוצרת בשלב 2 וממשיכה רק במסלול שנבחר",
    async run(browser, device) {
      const isIOS = /iphone|ipad|ipod/i.test(device.userAgent || "");
      if (!device.isMobile || !isIOS) return { skip: true, detail: "ההדרכה מוצגת באייפון בלבד" };
      const context = await browser.newContext({ ...device, locale: "he-IL", timezoneId: "Asia/Jerusalem" });
      await context.route("**/api/**", (route) => {
        const url = route.request().url();
        const json = (b) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(b) });
        if (url.includes("/api/access")) return json({ allowed: true, name: "בדיקה", startDate: startForDay(10) });
        return json({ ok: true });
      });
      await context.addInitScript(() => {
        localStorage.setItem("myprime_access_email", "qa@myprime.co.il");
        localStorage.removeItem("myprime_install_ack");
        localStorage.setItem("mp_walk_speed", "6");
      });
      const page = await context.newPage();
      await page.goto(BASE, { waitUntil: "domcontentloaded" });
      const walk = page.locator('[data-walk="ios"]');
      await walk.waitFor({ timeout: 15000 });
      await walk.scrollIntoViewIfNeeded();
      const text = async () => (await walk.innerText()).replace(/\s+/g, " ");
      const first = await text();
      await page.locator("[data-walk-choice]").first().waitFor({ timeout: 15000 });
      const atChoice = await text();
      const choices = await page.locator("[data-walk-choice]").count();
      await page.locator('[data-walk-choice="dots"]').click();
      const seen = new Set();
      let replay = 0;
      for (let i = 0; i < 200 && !replay; i++) {
        seen.add(await text());
        replay = await page.locator("[data-walk-replay]").count();
        await page.waitForTimeout(150);
      }
      const all = [...seen].join(" | ");
      await page.locator("[data-walk-replay]").click().catch(() => {});
      await page.waitForTimeout(300);
      const again = await text();
      const againChoices = await page.locator("[data-walk-choice]").count();
      await context.close();
      const s1 = first.includes("ודאי שאת בדפדפן Safari.");
      const stopped = choices === 3 && atChoice.includes("מה את רואה בתחתית המסך?") && atChoice.includes("הקישי על התמונה שנראית כמו אצלך.") && !atChoice.includes("הקישי על הכפתור המסומן");
      const onlyDots = all.includes("ואם את רואה רק שלוש נקודות") && !all.includes("אם את רואה את הסרגל הזה");
      const reachedEnd = all.includes("בחרי \"הוספה למסך הבית\" (Add to Home Screen).") && replay === 1;
      const restarted = again.includes("ודאי שאת בדפדפן Safari.") && againChoices === 0;
      // v8.76: המסלול השלישי, שלושה קווים. אחרי "לצפות שוב" בוחרים בו, ורק הוא רץ.
      const page2 = await (async () => {
        const c2 = await browser.newContext({ ...device, locale: "he-IL", timezoneId: "Asia/Jerusalem" });
        await c2.route("**/api/**", (route) => {
          const url = route.request().url();
          const json = (b) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(b) });
          if (url.includes("/api/access")) return json({ allowed: true, name: "בדיקה", startDate: startForDay(10) });
          return json({ ok: true });
        });
        await c2.addInitScript(() => { localStorage.setItem("myprime_access_email", "qa@myprime.co.il"); localStorage.removeItem("myprime_install_ack"); localStorage.setItem("mp_walk_speed", "6"); });
        return { c2, p: await c2.newPage() };
      })();
      const { c2, p: pg } = page2;
      await pg.goto(BASE, { waitUntil: "domcontentloaded" });
      const w2 = pg.locator('[data-walk="ios"]');
      await w2.waitFor({ timeout: 15000 }); await w2.scrollIntoViewIfNeeded();
      await pg.locator('[data-walk-choice="menu"]').waitFor({ timeout: 15000 });
      // שלושת הכפתורים נכנסים כולם בתוך אזור האנימציה, בלי שאחד נחתך
      const fit = await pg.evaluate(() => {
        const box = document.querySelector('[data-walk-choice]').parentElement.getBoundingClientRect();
        return [...document.querySelectorAll('[data-walk-choice]')].every((b) => { const r = b.getBoundingClientRect(); return r.top >= box.top - 1 && r.bottom <= box.bottom + 1; });
      });
      await pg.locator('[data-walk-choice="menu"]').click();
      const seen2 = new Set(); let rep2 = 0;
      for (let i = 0; i < 200 && !rep2; i++) { seen2.add((await w2.innerText()).replace(/\s+/g, " ")); rep2 = await pg.locator("[data-walk-replay]").count(); await pg.waitForTimeout(150); }
      await c2.close();
      const all2 = [...seen2].join(" | ");
      const onlyMenu = all2.includes("ואם את רואה שלושה קווים (≡)") && !all2.includes("ואם את רואה רק שלוש נקודות") && !all2.includes("אם את רואה את הסרגל הזה") && all2.includes("בחרי \"הוספה למסך הבית\" (Add to Home Screen).") && rep2 === 1;
      return { ok: s1 && stopped && onlyDots && reachedEnd && restarted && fit && onlyMenu, detail: `נכנסים ${fit} · רק הקווים ${onlyMenu} · ` + (reachedEnd ? "" : all.slice(-300) + " ### ") + `שלב 1 ${s1} · עצירה ${stopped} · רק שלוש הנקודות ${onlyDots} · הגיעה לסוף ${reachedEnd} · מתחילה שוב ${restarted}` };
    },
  },
  {
    // The invariant behind the iPhone jump (v4.80). While the keyboard is open the page
    // used to stay at full height inside a shrunken viewport, leaving spare page for iOS
    // to scroll into, and the app was dragged out of view. On a phone the page must have
    // NO scroll range at all. Chromium on Linux cannot reproduce the iPhone itself, but it
    // can prove the condition that made it possible is gone: try to scroll the document by
    // force, and fail if it moves even one pixel.
    name: "בטלפון אי אפשר לגלול את העמוד עצמו, גם עם שדה כתיבה פתוח",
    async run(browser, device) {
      if (!device.isMobile) return { skip: true, detail: "רלוונטי לטלפון בלבד" };
      const { page, context } = await openApp(browser, device, { day: 10 });
      await page.locator('[aria-label="הוספה"]').click();
      await page.locator("text=תיאור ב-AI").first().click().catch(() => {});
      await page.waitForTimeout(700);
      const box = page.locator("textarea").first();
      if (await box.count()) { await box.click().catch(() => {}); await page.waitForTimeout(300); }
      const r = await page.evaluate(() => {
        const before = window.scrollY;
        window.scrollTo(0, 900);
        const after = window.scrollY;
        const doc = document.documentElement;
        return { before, after, scrollH: doc.scrollHeight, clientH: doc.clientHeight };
      });
      await context.close();
      const noRange = r.scrollH <= r.clientH + 1;
      const cannotScroll = r.after === 0 && r.before === 0;
      return {
        ok: noRange && cannotScroll,
        detail: `גובה העמוד ${r.scrollH} מול חלון ${r.clientH}, אחרי ניסיון גלילה בכוח sY=${r.after}`,
      };
    },
  },
  {
    // משתתפת ביקשה לראות את היומן לפי הארוחות, כדי לדעת מה אכלה מתי. הכפתור
    // אומר מה יקרה אם לוחצים עליו, ובררת המחדל נשארת סדר ההזנה.
    name: "היומן מתהפך לסדר הארוחות ובחזרה",
    async run(browser, device) {
      const log = [
        { id: "e1", date: TODAY, meal: "ערב", name: "סלמון בדיקה", g: 100, unit: "g", source: "verified", kcal: 200, p: 20, f: 12, c: 0 },
        { id: "e2", date: TODAY, meal: "בוקר", name: "לחם בדיקה", g: 30, unit: "g", source: "verified", kcal: 80, p: 3, f: 1, c: 15 },
        { id: "e3", date: TODAY, meal: "צהריים", name: "אורז בדיקה", g: 150, unit: "g", source: "verified", kcal: 190, p: 4, f: 1, c: 42 },
      ];
      const { page, context, errors } = await openApp(browser, device, { day: 10, seed: { log } });
      // סדר השמות ברשימה, לפי סדר האלמנטים בדף ולא לפי העין.
      const order = async () => page.evaluate(() => {
        const wrap = document.querySelector('[data-tut="diarylist"]');
        if (!wrap) return [];
        const out = [];
        let el = wrap.nextElementSibling;
        while (el) { const t = (el.textContent || ""); const m = t.match(/(סלמון|לחם|אורז) בדיקה/); if (m) out.push(m[1]); el = el.nextElementSibling; }
        return out;
      });
      const before = await order();
      const btn = page.getByRole("button", { name: /לפי הארוחה/ }).first();
      const hadBtn = await btn.count();
      if (hadBtn) { await btn.click(); await page.waitForTimeout(400); }
      const after = await order();
      const backBtn = await page.getByRole("button", { name: /לפי סדר ההזנה/ }).count();
      await context.close();
      const ok = hadBtn > 0 &&
        before.join(",") === "סלמון,לחם,אורז" &&
        after.join(",") === "לחם,אורז,סלמון" &&
        backBtn > 0 && errors.length === 0;
      return { ok, detail: `לפני ${before.join(",") || "אין"} · אחרי ${after.join(",") || "אין"} · כפתור חזרה ${backBtn} · שגיאות ${errors.length ? errors[0].slice(0, 60) : "אין"}` };
    },
  },
  {
    // דיווח של רינת לאון: "המספר 1 נשאר, לא יכולתי לרשום 70 אלא רק 71". השדה
    // מגיע עם ערך בפנים, וההקלדה נדבקה אליו במקום להחליף אותו.
    name: "הקלדה בשדה כמות מחליפה את המספר שכבר בו",
    async run(browser, device) {
      const { context, page, errors } = await openApp(browser, device);
      await page.locator('[aria-label="הוספה"]').click();
      await page.waitForTimeout(400);
      await page.locator("text=הוספת מזון").first().click();
      await page.waitForTimeout(500);
      await page.locator("text=חיפוש מזון").first().click();
      await page.waitForTimeout(500);
      const box = page.locator('input[type="text"], input:not([type])').first();
      await box.fill("בננה");
      await page.waitForTimeout(700);
      await page.locator("text=בננה בינונית").first().click();
      await page.waitForTimeout(500);
      // מונה הכמות: שדה מספרי צר וממורכז, זה שיושב בין המינוס לפלוס.
      const qty = page.locator('input[inputmode="numeric"]').first();
      const before = await qty.inputValue();
      await qty.click();
      await page.waitForTimeout(200);
      await page.keyboard.type("70");
      await page.waitForTimeout(300);
      const after = await qty.inputValue();
      await context.close();
      return {
        ok: before !== "" && after === "70" && errors.length === 0,
        detail: `היה ${before || "ריק"} · הוקלד 70 · יצא ${after} · שגיאות ${errors.length ? errors[0].slice(0, 50) : "אין"}`,
      };
    },
  },
  {
    // רעיון של רון: כפתור בארון הגביעים שאומר מה חסר לגביע של השבוע, בשישי ובשבת
    // בלבד. השעון נעוץ ליום שישי, אחרת התרחיש היה עובר בימים מסוימים ונופל באחרים.
    name: "בארון הגביעים, מה נשאר לגביע מונה את היום ואת המשימה",
    async run(browser, device) {
      // 2026-08-16 הוא יום ראשון. יום 13 בתוכנית הוא שישי של שבוע 2.
      const start = "2026-08-16";
      const day = (n) => { const t = new Date(Date.UTC(2026, 7, 16)); t.setUTCDate(t.getUTCDate() + n - 1); return t.toISOString().slice(0, 10); };
      const THU = day(12);
      const prof = { age: 50, heightCm: 165, weightKg: 72, activity: "יושבני", weeklyRateG: 250, goalWeightKg: 66, returnPct: 50, startDate: start, calorieOverride: null, stepGoal: 8000, stepBaseline: 8000, tipsSeen: ["cal", "steps", "tracker", "cabinet", "trackerfill", "stepbaseline", "water", "protein", "weeklysummary", "notifyAsked", "appTour"], keepShabbat: false, fasting: false, cupMl: 250, diet: [], allergies: [], dislikes: "", name: "בדיקה", catchup: "done" };
      // שבוע 2 מלא, חוץ מאימון הכוח של חמישי. בדיוק המקרה של הילה.
      const checkins = {}, stepsByDate = {}, waterByDate = {}, log = [];
      const IDS = "steps journal strength veg mealorder".split(" ");
      const NUM = new Set(["steps", "veg", "mealorder"]);
      for (let n = 8; n <= 13; n++) {
        const d = day(n);
        stepsByDate[d] = 9000; waterByDate[d] = 2200;
        log.push({ id: "x" + n, date: d, meal: "בוקר", name: "בדיקה", g: 200, unit: "g", source: "verified", kcal: 400, p: 130, f: 10, c: 20 });
        const ans = {};
        for (const id of IDS) ans[id] = NUM.has(id) ? 5 : true;
        if (d === THU) delete ans.strength;
        checkins[d] = ans;
      }
      const { context, page, errors } = await openApp(browser, device, {
        startDate: start, clock: "2026-08-28T14:00:00.000Z",
        seed: { profile: prof, checkins, stepsByDate, waterByDate, log, weights: [{ date: start, kg: 72 }] },
      });
      const bad = [];
      // פותחים את הארון מיומן של יום שישי בשבוע 2, וזה מה שרון עשה
      await page.locator('[data-tut="cabinet"]').first().click().catch(async () => { await page.locator("text=ארון").first().click(); });
      await page.waitForTimeout(700);
      if (!(await page.locator("text=ארון המדליות והגביעים").count())) bad.push("הארון לא נפתח");
      // הקשה על הגביע של שבוע 2 חייבת לדבר על שבוע 2, וזה מה שרון תפס
      await page.evaluate(() => { const im = document.querySelector('img[src*="trophy-2"]'); if (im && im.parentElement) im.parentElement.click(); });
      await page.waitForTimeout(600);
      const byTrophy = await page.evaluate(() => document.body.innerText);
      if (!byTrophy.includes("מה נשאר לגביע של שבוע 2?")) bad.push("הקשה על גביע שבוע 2 לא פתחה את שבוע 2");
      await page.getByRole("button", { name: "סגירה" }).first().click().catch(() => {});
      await page.waitForTimeout(400);
      const btn = page.locator("text=/מה נשאר לגביע של שבוע/").first();
      if (!(await btn.count())) bad.push("הכפתור אינו מוצג בשישי");
      else if (!(await btn.innerText()).includes("שבוע 2")) bad.push("הכפתור נוקב בשבוע הלא נכון: " + (await btn.innerText()));
      else {
        await btn.click();
        await page.waitForTimeout(500);
        const body = await page.evaluate(() => document.body.innerText);
        if (!body.includes("מה נשאר לגביע של שבוע 2?")) bad.push("הכותרת אינה נוקבת בשבוע");
        // כפתור הסגירה חייב להיות נראה בלי לגלול, אחרת החלונית נראית כאילו נחתכה
        const seen = await page.evaluate(() => { const b = Array.from(document.querySelectorAll("button")).find((x) => x.innerText.trim() === "סגירה"); if (!b) return false; const r = b.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; });
        if (!seen) bad.push("כפתור הסגירה אינו נראה");
        if (!body.includes("יום חמישי · 27.08")) bad.push("היום החסר או התאריך שלו אינם מופיעים");
        if (!body.includes("אימון כוח")) bad.push("המשימה החסרה אינה מופיעה");
        if (body.includes("יום רביעי")) bad.push("יום שהושלם מופיע ברשימה");
        // סוגרים את המסך וחוזרים לארון, לבדוק את גביע הכסף עצמו
        await page.getByRole("button", { name: "סגירה" }).first().click().catch(() => {});
        await page.waitForTimeout(400);
      }
      // שבוע 2 חסר בו יום אחד, ולכן הוא כסף. שבוע 1 לא מולא כלל ואינו גביע.
      const silver = await page.evaluate(() => Array.from(document.querySelectorAll("img")).filter((i) => i.src.includes("-silver.webp")).length);
      if (silver !== 1) bad.push("גביעי כסף על המסך: " + silver);
      const cab = await page.evaluate(() => document.body.innerText);
      if (!cab.includes("אם פספסת יום אחד, נכנס גביע כסף")) bad.push("שורת ההסבר אינה מופיעה בארון");
      await context.close();
      return { ok: bad.length === 0 && errors.length === 0, detail: bad.length ? bad.join(" · ") : `שגיאות ${errors.length ? errors[0].slice(0, 40) : "אין"}` };
    },
  },
  {
    // v8.40: אצל שומרת שבת, השבת נפתחת להזנה 35 דקות אחרי השקיעה. 31.10.2026, שקיעה בכ-14:50 UTC.
    name: "שבת נפתחת להזנה 35 דקות אחרי השקיעה",
    async run(browser, device) {
      const start = "2026-10-18";
      const prof = { age: 50, heightCm: 165, weightKg: 72, activity: "יושבני", weeklyRateG: 250, goalWeightKg: 66, returnPct: 50, startDate: start, calorieOverride: null, stepGoal: 8000, stepBaseline: 8000, tipsSeen: ["cal", "steps", "tracker", "cabinet", "trackerfill", "stepbaseline", "water", "protein", "weeklysummary", "notifyAsked", "appTour"], keepShabbat: true, fasting: false, cupMl: 250, diet: [], allergies: [], dislikes: "", name: "בדיקה", catchup: "done" };
      const bad = []; let errs = [];
      const look = async (clock, keep) => {
        const { context, page, errors } = await openApp(browser, device, { startDate: start, clock, seed: { profile: { ...prof, keepShabbat: keep }, weights: [{ date: start, kg: 72 }] } });
        const body = await page.evaluate(() => document.body.innerText);
        errs = errs.concat(errors);
        await context.close();
        return body;
      };
      const before = await look("2026-10-31T14:00:00.000Z", true);
      if (!before.includes("שבת שלום")) bad.push("לפני צאת השבת המסך אינו נעול");
      const justBefore = await look("2026-10-31T15:15:00.000Z", true);
      if (!justBefore.includes("שבת שלום")) bad.push("ננעל רק עד השקיעה ולא עד 35 דקות אחריה");
      const after = await look("2026-10-31T16:00:00.000Z", true);
      if (after.includes("שבת שלום")) bad.push("אחרי צאת השבת המסך עדיין נעול");
      if (!after.includes("מה שהוזן היום")) bad.push("אחרי צאת השבת היומן אינו מוצג");
      const sunday = await look("2026-11-01T08:00:00.000Z", true);
      if (sunday.includes("שבת שלום")) bad.push("ביום ראשון מוצג מסך שבת");
      const nonKeeper = await look("2026-10-31T09:00:00.000Z", false);
      if (nonKeeper.includes("שבת שלום")) bad.push("מי שאינה שומרת שבת קיבלה מסך שבת");
      return { ok: bad.length === 0 && errs.length === 0, detail: bad.length ? bad.join(" · ") : `שגיאות ${errs.length ? errs[0].slice(0, 40) : "אין"}` };
    },
  },
  {
    // משתתפת: "יום שישי הזנתי בטעות את שבת." היא מילאה בשעה מאוחרת, עבר חצות
    // באמצע, והאפליקציה העבירה אותה ליום החדש מתחת לאצבע. השעון נעוץ ל-23:59:45
    // והזמן ממשיך משם, ולכן חצות עובר באמת בזמן שהתרחיש רץ.
    name: "היום לא זז מתחת לאצבע כשעובר חצות",
    async run(browser, device) {
      const start = "2026-08-16";
      const prof = { age: 50, heightCm: 165, weightKg: 72, activity: "יושבני", weeklyRateG: 250, goalWeightKg: 66, returnPct: 50, startDate: start, calorieOverride: null, stepGoal: 8000, stepBaseline: 8000, tipsSeen: ["cal", "steps", "tracker", "cabinet", "trackerfill", "stepbaseline", "water", "protein", "weeklysummary", "notifyAsked", "appTour"], keepShabbat: false, fasting: false, cupMl: 250, diet: [], allergies: [], dislikes: "", name: "בדיקה", catchup: "done" };
      const { context, page, errors } = await openApp(browser, device, {
        startDate: start, clock: "2026-08-28T20:59:45.000Z",   // 23:59:45 בשעון ישראל, יום שישי
        seed: { profile: prof, weights: [{ date: start, kg: 72 }] },
      });
      const bad = [];
      const line = () => page.evaluate(() => document.querySelector("[data-tut='tracker']")?.innerText.split("\n")[1] || "?");
      if (!(await line()).includes("28 באוגוסט")) bad.push("לא התחלנו בשישי: " + (await line()));
      // פותחת את חלון הוספת המזון, ובזמן שהוא פתוח עובר חצות
      await page.locator('[aria-label="הוספה"]').click();
      await page.waitForTimeout(400);
      await page.locator("text=הוספת מזון").first().click();
      await page.waitForTimeout(20000);   // חוצה את חצות
      // והיא קופצת לוואטסאפ באמצע וחוזרת. בקוד הישן זה בדיוק מה שהיה מזיז אותה.
      await page.evaluate(() => {
        Object.defineProperty(document, "visibilityState", { get: () => "hidden", configurable: true });
        document.dispatchEvent(new Event("visibilitychange"));
        Object.defineProperty(document, "visibilityState", { get: () => "visible", configurable: true });
        document.dispatchEvent(new Event("visibilitychange"));
        window.dispatchEvent(new Event("focus"));
      });
      await page.waitForTimeout(600);
      await page.locator("text=חיפוש מזון").first().click();
      await page.waitForTimeout(500);
      await page.locator('input[placeholder="חיפוש מזון…"]').fill("בננה");
      await page.waitForTimeout(800);
      await page.locator("text=בננה בינונית").first().click();
      await page.waitForTimeout(500);
      await addFromQty(page);
      await page.waitForTimeout(600);
      // הפריט חייב לנחות בשישי, היום שממנו היא פתחה
      const dates = await page.evaluate(() => (JSON.parse(localStorage.getItem("myprime_demo_state_v1") || "{}").log || []).map((e) => e.date));
      if (!dates.includes("2026-08-28")) bad.push("הפריט לא נחת בשישי: " + JSON.stringify(dates));
      if (dates.includes("2026-08-29")) bad.push("הפריט נחת בשבת");
      const now = await line();
      if (!now.includes("28 באוגוסט")) bad.push("היום זז מתחת לאצבע: " + now);
      if (!now.includes("אתמול")) bad.push("הכותרת אינה אומרת שזה אתמול: " + now);
      await context.close();
      return { ok: bad.length === 0 && errors.length === 0, detail: bad.length ? bad.join(" · ") : `נשארה על ${now} · שגיאות ${errors.length ? errors[0].slice(0, 40) : "אין"}` };
    },
  },
  {
    // רון: אישה שכמעט לא מילאה קיבלה סיכום שמברך אותה על שבוע מוצלח, ומיד
    // מתחתיו שש שורות של "עוד לא דיווחת". סימן אחד בשבוע הספיק כדי לפתוח אותו.
    name: "שבוע עם דיווח מיום אחד מקבל הודעה במקום סיכום",
    async run(browser, device) {
      const start = "2026-08-16";
      const day = (n) => { const t = new Date(Date.UTC(2026, 7, 16)); t.setUTCDate(t.getUTCDate() + n - 1); return t.toISOString().slice(0, 10); };
      const prof = { age: 50, heightCm: 165, weightKg: 72, activity: "יושבני", weeklyRateG: 250, goalWeightKg: 66, returnPct: 50, startDate: start, calorieOverride: null, stepGoal: 8000, stepBaseline: 8000, tipsSeen: ["cal", "steps", "tracker", "cabinet", "trackerfill", "stepbaseline", "water", "protein", "weeklysummary", "notifyAsked", "appTour"], keepShabbat: false, fasting: false, cupMl: 250, diet: [], allergies: [], dislikes: "", name: "בדיקה", catchup: "done" };
      // שבוע 2, ובו יום אחד בלבד שמולא. זה בדיוק המצב שרון תיאר: סימן אחד בשבוע.
      const d1 = day(9);
      const checkins = { [d1]: { steps: 9000, journal: true, veg: 3 } };
      const { context, page, errors } = await openApp(browser, device, {
        startDate: start, clock: "2026-08-28T14:00:00.000Z",
        seed: { profile: prof, checkins, stepsByDate: { [d1]: 9000 }, waterByDate: { [d1]: 2000 }, log: [{ id: "w1", date: d1, meal: "בוקר", name: "בדיקה", g: 200, unit: "g", source: "verified", kcal: 400, p: 30, f: 10, c: 20 }], weights: [{ date: start, kg: 72 }] },
      });
      const bad = [];
      // "סיכום שבועי" מופיע גם על כרטיס התוכן. זה שבתוך יומן המעקב הוא האחרון.
      await page.locator("text=סיכום שבועי").last().click().catch(() => {});
      await page.waitForTimeout(800);
      const body = await page.evaluate(() => document.body.innerText);
      if (!body.includes("עוד אין מספיק נתונים לסיכום השבועי")) bad.push("הכרטיס אינו מוצג");
      if (!body.includes("דיווח מיום אחד בלבד")) bad.push("מספר ימי הדיווח אינו נכון");
      if (body.includes("הוכחת לעצמך")) bad.push("טקסט השבח עדיין מוצג");
      if (body.includes("ענת")) bad.push("הכרטיס חתום בשמה של ענת");
      await context.close();
      return { ok: bad.length === 0 && errors.length === 0, detail: bad.length ? bad.join(" · ") : `שגיאות ${errors.length ? errors[0].slice(0, 40) : "אין"}` };
    },
  },
  {
    // ובשבת, כשהשבוע כבר נגמר, אותו מצב בדיוק הוא כסף. שני התרחישים נפרדים כי
    // כל אחד נועץ שעון אחר, וזה מה שכל הכלל תלוי בו.
    name: "בשבת, שבוע שחסר בו יום אחד מקבל גביע כסף",
    async run(browser, device) {
      const start = "2026-08-16";
      const day = (n) => { const t = new Date(Date.UTC(2026, 7, 16)); t.setUTCDate(t.getUTCDate() + n - 1); return t.toISOString().slice(0, 10); };
      const THU = day(12);
      const prof = { age: 50, heightCm: 165, weightKg: 72, activity: "יושבני", weeklyRateG: 250, goalWeightKg: 66, returnPct: 50, startDate: start, calorieOverride: null, stepGoal: 8000, stepBaseline: 8000, tipsSeen: ["cal", "steps", "tracker", "cabinet", "trackerfill", "stepbaseline", "water", "protein", "weeklysummary", "notifyAsked", "appTour"], keepShabbat: false, fasting: false, cupMl: 250, diet: [], allergies: [], dislikes: "", name: "בדיקה", catchup: "done" };
      const checkins = {}, stepsByDate = {}, waterByDate = {}, log = [];
      const IDS = "steps journal strength veg mealorder".split(" ");
      const NUM = new Set(["steps", "veg", "mealorder"]);
      for (let n = 8; n <= 13; n++) {
        const d = day(n);
        stepsByDate[d] = 9000; waterByDate[d] = 2200;
        log.push({ id: "s" + n, date: d, meal: "בוקר", name: "בדיקה", g: 200, unit: "g", source: "verified", kcal: 400, p: 130, f: 10, c: 20 });
        const ans = {};
        for (const id of IDS) ans[id] = NUM.has(id) ? 5 : true;
        if (d === THU) delete ans.strength;
        checkins[d] = ans;
      }
      const { context, page, errors } = await openApp(browser, device, {
        startDate: start, clock: "2026-08-29T14:00:00.000Z",
        seed: { profile: prof, checkins, stepsByDate, waterByDate, log, weights: [{ date: start, kg: 72 }] },
      });
      const bad = [];
      await page.locator('[data-tut="cabinet"]').first().click().catch(async () => { await page.locator("text=ארון").first().click(); });
      await page.waitForTimeout(700);
      const silver = await page.evaluate(() => Array.from(document.querySelectorAll("img")).filter((i) => i.src.includes("-silver.webp")).length);
      if (silver !== 1) bad.push("גביעי כסף על המסך: " + silver);
      const cab = await page.evaluate(() => document.body.innerText);
      if (!cab.includes("כסף")) bad.push("לא כתוב שהגביע כסף");
      await context.close();
      return { ok: bad.length === 0 && errors.length === 0, detail: bad.length ? bad.join(" · ") : `שגיאות ${errors.length ? errors[0].slice(0, 40) : "אין"}` };
    },
  },
  {
    // רון: "לחיצה על שאלות ותשובות ועזרה צריכה להוביל ישר לשאלות והתשובות, ואז
    // בסוף השאלות והתשובות שיהיה קו מפריד ומתחתיו מחיקת כל הנתונים והתנתקות."
    // ובאותה שיחה: "כל הטקסטים האפורים... אני רוצה אותם שחורים."
    name: "השורה בפרופיל פותחת ישר את השאלות והתשובות, ובתחתיתן פעולות החשבון",
    async run(browser, device) {
      const { context, page, errors } = await openApp(browser, device);
      const bad = [];
      await page.locator("text=פרופיל").last().click();
      await page.waitForTimeout(700);
      // הטקסט המשני בפרופיל צריך להיות שחור כמו הראשי, בלי שום אפור.
      const grey = await page.evaluate(() => {
        const bads = [];
        document.querySelectorAll("div,span").forEach((el) => {
          if (el.children.length) return;
          const c = getComputedStyle(el).color;
          if (c === "rgb(139, 115, 122)" || c === "rgb(187, 167, 172)") bads.push((el.innerText || "").slice(0, 20));
        });
        return bads.slice(0, 3);
      });
      if (grey.length) bad.push("נשאר טקסט אפור: " + grey.join(" | "));

      await page.locator("text=שאלות, תשובות ועזרה").first().click();
      await page.waitForTimeout(700);
      if (!(await page.locator("text=כל מה שכדאי לדעת על השימוש").count())) bad.push("המסך לא נפתח בהקשה אחת");
      if (await page.locator("text=שאלות ותשובות נפוצות").count()) bad.push("שורת הביניים עדיין קיימת");

      const reset = page.locator("text=מחיקת כל הנתונים והתחלה מחדש").first();
      const out = page.locator("text=התנתקות מהמכשיר הזה").first();
      if (!(await reset.count())) bad.push("מחיקת הנתונים אינה בתוך המסך");
      if (!(await out.count())) bad.push("ההתנתקות אינה בתוך המסך");
      if (await out.count()) {
        await out.scrollIntoViewIfNeeded();
        await out.click();
        await page.waitForTimeout(500);
        if (!(await page.locator("text=להתנתק מהמכשיר?").count())) bad.push("חלונית האישור לא נפתחה");
        const cancel = page.getByRole("button", { name: "ביטול" }).first();
        if (await cancel.count()) await cancel.click();
        await page.waitForTimeout(400);
      }
      await context.close();
      return { ok: bad.length === 0 && errors.length === 0, detail: bad.length ? bad.join(" · ") : `שגיאות ${errors.length ? errors[0].slice(0, 40) : "אין"}` };
    },
  },
  {
    // v9.07: חיפוש בשאלות ותשובות. רון: "שזה יהיה חיפוש טוב, שהם כן ימצאו דברים".
    // שני הצדדים: חיפוש שמוצא (גם רק בתשובה, עם סימון), וחיפוש שלא מוצא.
    name: "חיפוש בשאלות ותשובות מוצא, מסמן, ואומר כשאין",
    async run(browser, device) {
      const { context, page, errors } = await openApp(browser, device);
      const bad = [];
      await page.locator("text=פרופיל").last().click();
      await page.waitForTimeout(600);
      await page.locator("text=שאלות, תשובות ועזרה").first().click();
      await page.waitForTimeout(600);
      const more = await page.locator("[data-faq-more]").innerText().catch(() => "");
      if (!more.includes("בבועת ההערות או בוואטסאפ")) bad.push("שורת ההפניה: " + more.slice(0, 50));
      if (await page.locator("text=אפשר לשלוח אותה בקבוצה").count()) bad.push("נשאר 'בקבוצה'");
      const total = await page.locator("[data-faq-item]").count();
      const s = page.locator("[data-faq-search]");
      await s.fill("משקלים");
      await page.waitForTimeout(300);
      const first = await page.locator("[data-faq-item]").first().innerText().catch(() => "");
      if (!first.startsWith("איך אני יודעת מתי נכון להעלות דרגת קושי")) bad.push("משקלים: " + first.slice(0, 30));
      if (await page.locator("text=סיור באפליקציה").count()) bad.push("כפתור הסיור לא מוסתר בזמן חיפוש");
      if (!(await page.locator("[data-faq-snip] mark").count())) bad.push("אין קטע מסומן מהתשובה");
      await page.locator("[data-faq-item]").first().click();
      await page.waitForTimeout(300);
      const marks = await page.locator("[data-faq-item] mark").count();
      if (marks < 3) bad.push("סימונים בתשובה הפתוחה: " + marks);
      if (!(await page.locator("b:has-text('ומה אם זה ממש קשה לך?')").count())) bad.push("כותרת בתוך התשובה אינה מודגשת");
      await s.fill("מתכון");
      await page.waitForTimeout(300);
      const empty = await page.locator("[data-faq-empty]").innerText().catch(() => "");
      if (!empty.startsWith("לא נמצאה שאלה מתאימה.")) bad.push("ריק: " + empty.slice(0, 30));
      if (!(await page.locator('[data-faq-empty] a[href="https://wa.me/972547304177"]').count())) bad.push("אין קישור וואטסאפ בריק");
      // v9.27: שתי אותיות מוצאות לפי כותרת, ושתי אותיות בלי תוצאה מבקשות עוד אותיות ולא "לא נמצא".
      await s.fill("מח");
      await page.waitForTimeout(300);
      const pc = await page.locator("[data-faq-item]").first().innerText().catch(() => "");
      if (!pc.startsWith("אפשר להשתמש באפליקציה גם מהמחשב")) bad.push("מח: " + pc.slice(0, 30));
      await page.locator("[data-faq-item]").first().click();
      await page.waitForTimeout(300);
      if (!(await page.locator("b:has-text('חשוב לדעת: מה שמזינים ביומן')").count())) bad.push("חשוב לדעת אינו מודגש");
      await s.fill("צז");
      await page.waitForTimeout(300);
      const short = await page.locator("[data-faq-empty]").innerText().catch(() => "");
      if (short.trim() !== "כדאי להקליד עוד כמה אותיות.") bad.push("קצר: " + short.slice(0, 40));
      // v9.28: שתי הסיבות לקול מודגשות גם בזמן חיפוש, ובורר הקול כבר לא מוזכר.
      await s.fill("אין קול");
      await page.waitForTimeout(300);
      await page.locator("[data-faq-item]").first().click();
      await page.waitForTimeout(300);
      for (const t of ["1. עוצמת הקול בטלפון נמוכה מדי.", "2. הסרטון מושתק."]) if (!(await page.locator(`[data-faq-item] b:has-text("${t}")`).count())) bad.push("לא מודגש: " + t);
      if (await page.locator("text=בורר הקול").count()) bad.push("בורר הקול עדיין מוזכר");
      // v9.29: סמל הרמקול מוצג בתשובה, גם בזמן חיפוש.
      if (!(await page.locator("[data-faq-item] [data-mute-icon] svg").count())) bad.push("אין סמל רמקול בתשובה");
      await s.fill("אימון");
      await page.waitForTimeout(300);
      const tr = await page.locator("[data-faq-item]").first().innerText().catch(() => "");
      if (!tr.startsWith("איך אני יודעת מתי נכון")) bad.push("אימון: " + tr.slice(0, 30));
      await page.locator('button[aria-label="ניקוי"]').click();
      await page.waitForTimeout(300);
      const back = await page.locator("[data-faq-item]").count();
      if (back !== total) bad.push(`אחרי ניקוי ${back} מתוך ${total}`);
      await context.close();
      return { ok: bad.length === 0 && errors.length === 0, detail: bad.length ? bad.join(" · ") : `שגיאות ${errors.length ? errors[0].slice(0, 40) : "אין"}` };
    },
  },
  {
    // בקשה של הילה: "כדאי להוסיף חיפוש במאכלים האחרונים שאכלתי." ההחלטה של רון:
    // החיפוש חוצה את שתי הלשוניות, כי מי שמחפשת במועדפים ולא מוצאת לא תחשוב
    // להחליף לשונית ולחפש שוב. שני הצדדים באותו תרחיש בכוונה: שהחיפוש מוצא בשתי
    // הרשימות, ושפריט שנמצא בשתיהן מוצג פעם אחת בלבד.
    name: "החיפוש באחרונים ובמועדפים מוצא בשתי הרשימות, וכפול מוצג פעם אחת",
    async run(browser, device) {
      const item = (name, kcal) => ({ id: "fav_" + name, name, per100: { kcal, p: 5, f: 2, c: 10 }, exact: { g: 100, kcal, p: 5, f: 2, c: 10 }, measures: [{ label: "100 ג׳", g: 100 }, { label: "כף", g: 15 }], def: 0, unit: "g", lastG: 100 });
      const { context, page, errors } = await openApp(browser, device, {
        seed: {
          favorites: [item("יוגורט ביו בדיקה", 90), item("יוגורט עם גרנולה בדיקה", 140), item("סלט ירקות בדיקה", 40), item("לחם מלא בדיקה", 240), item("אגוזי מלך בדיקה", 650)],
          recents: [item("יוגורט יווני בדיקה", 100), item("יוגורט ביו בדיקה", 90), item("ביצה קשה בדיקה", 155), item("אורז בדיקה", 130), item("טונה בדיקה", 116)],
        },
      });
      await page.locator('[aria-label="הוספה"]').click();
      await page.waitForTimeout(400);
      await page.locator("text=הוספת מזון").first().click();
      await page.waitForTimeout(500);
      await page.locator("text=האחרונים והמועדפים שלי").first().click();
      await page.waitForTimeout(500);

      const bad = [];
      const box = page.locator('input[placeholder="חיפוש בפריטים שלי…"]');
      if (!(await box.count())) bad.push("שדה החיפוש לא מוצג אף שיש עשרה פריטים");
      // כותרת המסך היא "האחרונים והמועדפים שלי", ולכן חיפוש טקסט חופשי תופס גם אותה.
      const tab = () => page.getByRole("button", { name: "המועדפים שלי", exact: true });
      const tabsBefore = await tab().count();
      if (!tabsBefore) bad.push("שתי הלשוניות לא מוצגות לפני החיפוש");

      if (await box.count()) {
        await box.fill("יוגורט");
        await page.waitForTimeout(500);
      }
      const txt = () => page.evaluate(() => document.body.innerText);
      let body = await txt();
      const count = (needle) => body.split(needle).length - 1;
      if (count("יוגורט ביו בדיקה") !== 1) bad.push("פריט שנמצא בשתי הרשימות מוצג " + count("יוגורט ביו בדיקה") + " פעמים");
      if (count("יוגורט יווני בדיקה") !== 1) bad.push("הפריט שקיים רק באחרונים אינו מוצג");
      if (count("סלט ירקות בדיקה") !== 0) bad.push("פריט שאינו תואם נשאר על המסך");
      if (!body.includes("מועדפים (2)")) bad.push("כותרת המועדפים חסרה");
      if (!body.includes("אחרונים (1)")) bad.push("כותרת האחרונים חסרה");
      if (body.indexOf("מועדפים (2)") > body.indexOf("אחרונים (1)")) bad.push("האחרונים מוצגים לפני המועדפים");
      if (await tab().count()) bad.push("הלשוניות נשארו בזמן חיפוש");

      if (await box.count()) { await box.fill("פסטה"); await page.waitForTimeout(400); }
      body = await txt();
      if (!body.includes("לא נמצא פריט בשם הזה")) bad.push("חיפוש בלי תוצאות אינו אומר את זה");

      if (await box.count()) { await box.fill(""); await page.waitForTimeout(400); }
      if (!(await tab().count())) bad.push("הלשוניות לא חזרו כשמחקו את החיפוש");
      body = await txt();
      if (!body.includes("סלט ירקות בדיקה")) bad.push("הרשימה המלאה לא חזרה");

      await context.close();
      return { ok: bad.length === 0 && errors.length === 0, detail: bad.length ? bad.join(" · ") : `שגיאות ${errors.length ? errors[0].slice(0, 50) : "אין"}` };
    },
  },
  {
    // בטלפוני סמסונג קישור מוואטסאפ נוחת בדפדפן של סמסונג, ושם ההתקנה נחסמת על
    // ידי אנדרואיד. משתתפת שלחה צילום של Google Play Protect. שני הצדדים באותו
    // תרחיש בכוונה, כי הודעה שמופיעה תמיד נראית בדיוק כמו הודעה שלא מופיעה אף פעם.
    name: "בדפדפן שאי אפשר להתקין ממנו מוצגת ההפניה, ובנכון לא",
    async run(browser, device) {
      if (!device.isMobile) return { ok: true, skip: true, detail: "רלוונטי לטלפון בלבד" };
      // באייפון ההנחיות הן של ספארי ולא של כרום, ולכן הצד השני של ההשוואה אינו קיים שם.
      if (/iphone|ipad/i.test(device.userAgent || "")) return { ok: true, skip: true, detail: "באייפון ההנחיות הן של ספארי" };
      const SAMSUNG = "Mozilla/5.0 (Linux; Android 14; SM-S911B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/23.0 Chrome/115.0.0.0 Mobile Safari/537.36";
      const look = async (ua, standalone) => {
        const context = await browser.newContext({ ...device, ...(ua ? { userAgent: ua } : {}), locale: "he-IL", timezoneId: "Asia/Jerusalem" });
        await stubApi(context, { startDate: startForDay(10) });
        await context.addInitScript((sa) => {
          localStorage.setItem("myprime_access_email", "qa@myprime.co.il");
          localStorage.removeItem("myprime_install_ack");
          // אפליקציה מותקנת: matchMedia מדווח standalone. אין דרך אחרת לדמות את זה.
          if (sa) { const real = window.matchMedia.bind(window); window.matchMedia = (q) => (q === "(display-mode: standalone)" ? { matches: true, media: q, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} } : real(q)); }
        }, !!standalone);
        const page = await context.newPage();
        await page.goto(BASE, { waitUntil: "domcontentloaded" });
        await page.waitForTimeout(2600);
        const note = await page.locator("text=מתקינים רק דרך Chrome").count();
        const chromeSteps = await page.locator("text=ודאי שאת בדפדפן Chrome").count();
        const copyBtn = await page.getByRole("button", { name: /העתקת הקישור/ }).count();
        const iosNote = await page.locator("text=מתקינים רק דרך Safari").count();
        // נספר בתוך ההנחיות הכתובות בלבד. מ-v8.10 אותו משפט מופיע גם בכרטיס של הדרכת
        // האנימציה, שמוצגת באייפון בכל מקרה, בדיוק כמו הסרטון שהיה שם לפניה.
        const iosSteps = await page.locator("ol li", { hasText: "ודאי שאת בדפדפן Safari" }).count();
        await context.close();
        return { note, chromeSteps, copyBtn, iosNote, iosSteps };
      };
      const sam = await look(SAMSUNG);
      const chr = await look(null);
      // ובאייפון: כרום שם הוא ספארי מבפנים בלי אפשרות התקנה, ולכן גם הוא מקבל הפניה.
      const CRIOS = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/120.0.0.0 Mobile/15E148 Safari/604.1";
      const SAF = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
      const cr = await look(CRIOS);
      const sf = await look(SAF);
      // מי שכבר בתוך האפליקציה המותקנת לא תראה את ההודעה לעולם. באייפון הזהות של
      // אפליקציה מותקנת אינה נושאת Version/, בדיוק כמו דפדפן פנימי, ולכן בלי הסייג
      // היא הייתה מקבלת הפניה להתקין למרות שהיא כבר התקינה.
      const PWA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";
      const inst = await look(PWA, true);
      // ובאפליקציה המותקנת יש עוד דרך להגיע להנחיות: הפרופיל. שם ההודעה הייתה
      // מופיעה למי שכבר התקינה, כי מסך ההתקנה עצמו אינו מרונדר שם בכלל.
      const instProfile = await (async () => {
        const context = await browser.newContext({ ...device, userAgent: PWA, locale: "he-IL", timezoneId: "Asia/Jerusalem" });
        await stubApi(context, { startDate: startForDay(10) });
        await context.addInitScript(() => {
          const real = window.matchMedia.bind(window);
          window.matchMedia = (q) => (q === "(display-mode: standalone)" ? { matches: true, media: q, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} } : real(q));
        });
        const page = await context.newPage();
        await page.goto(BASE, { waitUntil: "domcontentloaded" });
        await page.waitForTimeout(2600);
        await page.addStyleTag({ content: "*,*::before,*::after{animation:none!important;transition:none!important}" }).catch(() => {});
        await page.locator("text=פרופיל").last().click().catch(() => {});
        await page.waitForTimeout(700);
        const row = page.locator("text=התקנת האפליקציה על הטלפון").first();
        const had = await row.count();
        if (had) { await row.click(); await page.waitForTimeout(700); }
        const n = await page.locator("text=/מתקינים רק דרך/").count();
        await context.close();
        return { had, n };
      })();
      const ok = sam.note === 1 && sam.chromeSteps === 0 && sam.copyBtn === 1 &&
                 chr.note === 0 && chr.chromeSteps === 1 &&
                 cr.iosNote === 1 && cr.iosSteps === 0 && sf.iosNote === 0 && sf.iosSteps === 1 &&
                 inst.iosNote === 0 && inst.note === 0 && instProfile.n === 0;
      return { ok, detail: `סמסונג ${sam.note}/${sam.chromeSteps} · כרום ${chr.note}/${chr.chromeSteps} · אייפון-כרום ${cr.iosNote}/${cr.iosSteps} · ספארי ${sf.iosNote}/${sf.iosSteps} · מותקנת ${inst.iosNote} · פרופיל במותקנת ${instProfile.n} (שורה ${instProfile.had})` };
    },
  },
  {
    // רון שלח לעצמו תשובה וראה עיגול ירוק בלבד. עד עכשיו התשובה חיכתה בתוך הבועה,
    // ומי שלא הקישה עליה לא ידעה שיש לה תשובה. שלושת השלבים כאן הם ההבטחה כולה:
    // היא קופצת, "אחר כך" מחזיר אותה בפתיחה הבאה, ו"תודה, הבנתי" סוגר אותה לתמיד.
    name: "תשובת המשרד קופצת מעצמה, ואחר כך מחזיר אותה בפתיחה הבאה",
    async run(browser, device) {
      const replies = [{ id: "r1", text: "בדקנו וזה מטופל, תודה שכתבת." }];
      const { context, page, errors } = await openApp(browser, device, { replies });
      const bad = [];
      const seen = () => page.locator("text=תשובה מצוות מיי פריים").count();
      if (await seen() !== 1) bad.push("החלונית לא קפצה");
      const body = await page.evaluate(() => document.body.innerText);
      if (!body.includes("בדקנו וזה מטופל")) bad.push("הטקסט של התשובה אינו מוצג");
      await page.getByRole("button", { name: "אחר כך" }).first().click().catch(() => {});
      await page.waitForTimeout(400);
      if (await seen() !== 0) bad.push('"אחר כך" לא סגר');
      // דחייה לסשן הזה בלבד. אם היא נשמרת, התשובה נעלמת ממנה לתמיד בלי שאישרה.
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.waitForTimeout(2600);
      await page.addStyleTag({ content: "*,*::before,*::after{animation:none!important;transition:none!important}" }).catch(() => {});
      if (await seen() !== 1) bad.push('החלונית לא חזרה אחרי "אחר כך"');
      await page.getByRole("button", { name: "תודה, הבנתי" }).first().click().catch(() => {});
      await page.waitForTimeout(500);
      if (await seen() !== 0) bad.push('"תודה, הבנתי" לא סגר');
      await context.close();
      return { ok: bad.length === 0 && errors.length === 0, detail: bad.length ? bad.join(" · ") : `שגיאות ${errors.length ? errors[0].slice(0, 40) : "אין"}` };
    },
  },
  {
    // אישה שאינה סוגרת את האפליקציה ממשיכה להריץ קוד ישן ימים. כאן מדמים בדיוק
    // את זה: הדף שבשרת מצביע על קובץ קוד אחר, והיא חוזרת לאפליקציה.
    name: "פס הרענון מופיע כשיש גרסה חדשה בשרת, ולא לפני",
    async run(browser, device) {
      const bad = [];
      // **שני דפים ולא אחד, וזו לא קפריזה:** הבדיקה מוגבלת לפעם בחמש דקות, ולכן
      // בדיקה שנייה באותו דף לא הייתה יוצאת כלל והתרחיש היה "עובר" בלי לבדוק כלום.
      const barCount = (page) => page.locator("text=יש גרסה חדשה של האפליקציה").count();

      const NEW_HTML = '<script type="module" crossorigin src="/assets/index-NEWBUILD.js"></script>';
      const CLOCK = "2026-08-26T09:00:00.000Z";

      // א. הדף בשרת זהה לזה שנטען. הפס חייב לא להופיע, אחרת פס שמופיע תמיד
      // נראה בדיוק כמו פס שלא מופיע אף פעם.
      {
        const { context, page, errors } = await openApp(browser, device, { clock: CLOCK });
        await page.evaluate(() => window.__qaShift(13 * 3600 * 1000));
        await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
        await page.waitForTimeout(1200);
        if (await barCount(page) !== 0) bad.push("הפס הופיע כשאין גרסה חדשה");
        if (errors.length) bad.push("שגיאה: " + errors[0].slice(0, 40));
        await context.close();
      }

      // ב. יש גרסה חדשה, אבל האפליקציה נפתחה לפני רגע. **הסף של רון:** מי שפותחת
      // כל בוקר מקבלת את הגרסה החדשה ממילא, ואין סיבה להציג לה פס.
      {
        const { context, page, errors } = await openApp(browser, device, { clock: CLOCK });
        await context.route("**/index.html", (route) => route.fulfill({ status: 200, contentType: "text/html", body: NEW_HTML }));
        await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
        await page.waitForTimeout(1200);
        if (await barCount(page) !== 0) bad.push("הפס הופיע אף שהאפליקציה נפתחה זה עתה");
        if (errors.length) bad.push("שגיאה: " + errors[0].slice(0, 40));
        await context.close();
      }

      // ג. ואצל מי שהאפליקציה פתוחה אצלה 13 שעות, הפס כן מופיע.
      {
        const { context, page, errors } = await openApp(browser, device, { clock: CLOCK });
        await context.route("**/index.html", (route) => route.fulfill({ status: 200, contentType: "text/html", body: NEW_HTML }));
        await page.evaluate(() => window.__qaShift(13 * 3600 * 1000));
        await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
        await page.waitForTimeout(1500);
        if (await barCount(page) !== 1) bad.push("הפס לא הופיע אחרי שהגרסה בשרת השתנתה");
        // ולעולם לא מרעננים לבד: אחרי שהפס מוצג, הדף חייב להישאר אותו דף.
        const url1 = page.url();
        await page.waitForTimeout(1200);
        if (page.url() !== url1) bad.push("הדף רוענן מעצמו");
        if (await barCount(page) !== 1) bad.push("הפס נעלם מעצמו");
        // וה-✕ מסתיר אותו לסשן הזה, בלי לרענן.
        await page.locator('button[aria-label="סגירה"]').first().click().catch(() => {});
        await page.waitForTimeout(400);
        if (await barCount(page) !== 0) bad.push("ה-✕ לא הסתיר את הפס");
        if (page.url() !== url1) bad.push("ה-✕ רענן את הדף");
        if (errors.length) bad.push("שגיאה: " + errors[0].slice(0, 40));
        await context.close();
      }
      return { ok: bad.length === 0, detail: bad.length ? bad.join(" · ") : "בלי גרסה חדשה 0 · נפתחה עכשיו 0 · פתוחה 13 שעות 1 · ✕ מסתיר" };
    },
  },
  {
    // רון: "אל תשים שם בכלל יעדים, פשוט תרשום סכימה של מה שהיא אכלה". שני הצדדים
    // באותו תרחיש: לפני שמשימת החלבון נפתחת אין רצועה בכלל, ואחריה יש בה סכומים
    // בלבד. רצועה שמופיעה תמיד נראית בדיוק כמו רצועה שלא מופיעה אף פעם.
    name: "סכימת המאקרו נפתחת עם משימת החלבון, בלי יעדים ובלי סיבים",
    async run(browser, device) {
      const bad = [];
      const food = (d) => [
        { id: "a", date: d, meal: "בוקר", name: "יוגורט", g: 200, unit: "g", source: "verified", kcal: 180, p: 20, f: 5, c: 14 },
        { id: "b", date: d, meal: "צהריים", name: "עוף ואורז", g: 300, unit: "g", source: "verified", kcal: 520, p: 45, f: 14, c: 52 },
      ];
      // לפני יום 18 אין רצועה.
      {
        const { context, page } = await openApp(browser, device, { day: 12 });
        const today = await page.evaluate(() => new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Jerusalem" }));
        await context.close();
        const { context: c2, page: p2, errors } = await openApp(browser, device, { day: 12, seed: { log: food(today) } });
        if (await p2.locator("text=פחמימות").count() !== 0) bad.push("הרצועה מופיעה לפני שמשימת החלבון נפתחה");
        if (errors.length) bad.push("שגיאה: " + errors[0].slice(0, 40));
        await c2.close();
      }
      // ואחרי יום 18 יש, עם סכומים בלבד.
      {
        const { context, page } = await openApp(browser, device, { day: 25 });
        const today = await page.evaluate(() => new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Jerusalem" }));
        await context.close();
        const { context: c2, page: p2, errors } = await openApp(browser, device, { day: 25, seed: { log: food(today) } });
        const body = await p2.evaluate(() => document.body.innerText);
        if (await p2.locator("text=פחמימות").count() === 0) bad.push("הרצועה אינה מופיעה");
        if (!/65 ג׳/.test(body)) bad.push("סכום החלבון אינו מוצג");
        if (/סיבים/.test(body)) bad.push("סיבים מוצגים");
        if (/ג׳ *\/ */.test(body)) bad.push("מוצג יעד ולא רק סכום");
        // מתחת ליומן המעקב ומעל "מה שהוזן היום", וזה מה שרון ביקש.
        const top = async (t) => { const b = await p2.locator("text=" + t).first().boundingBox().catch(() => null); return b ? Math.round(b.y) : null; };
        const order = { tracker: await top("יומן המעקב שלי"), strip: await top("פחמימות"), list: await top("מה שהוזן היום") };
        if (!(order.tracker != null && order.strip != null && order.list != null && order.tracker < order.strip && order.strip < order.list)) bad.push("הסדר על המסך אינו נכון: " + JSON.stringify(order));
        if (errors.length) bad.push("שגיאה: " + errors[0].slice(0, 40));
        await c2.close();
      }
      return { ok: bad.length === 0, detail: bad.length ? bad.join(" · ") : "לפני 0 · אחרי 1 · בלי יעד ובלי סיבים · הסדר נכון" };
    },
  },
  {
    // משתתפת נתקעה ב-1 בספטמבר 2026: חלונית הטיפ ישבה מתחת לכרטיס יומן המעקב
    // והמשיכה אל מחוץ למסך, הכפתור היה מתחת לקצה, והשכבה המוחשכת בולעת כל הקשה
    // אחרת. לא הייתה לה שום דרך לצאת, וסיבוב הטלפון לרוחב שחרר אותה.
    // **המסך מוקטן כאן בכוונה**, כי בגובה של הפרופילים הרגילים החלונית נכנסת
    // ממילא, והתרחיש היה עובר גם על הקוד השבור.
    name: "חלונית הטיפ נשארת בתוך המסך, גם כשאין מקום מתחת לכרטיס",
    async run(browser, device) {
      if (!device.isMobile) return { skip: true, detail: "נבדק בטלפון" };
      const start = "2026-08-16";
      const prof = { age: 50, heightCm: 165, weightKg: 72, activity: "יושבני", weeklyRateG: 250, goalWeightKg: 66, returnPct: 50, startDate: start, calorieOverride: null, stepGoal: 9000, stepBaseline: 7000, tipsSeen: ["cal", "steps", "tracker", "cabinet", "stepbaseline", "water", "protein", "weeklysummary", "notifyAsked", "appTour"], keepShabbat: false, fasting: false, cupMl: 250, diet: [], allergies: [], dislikes: "", name: "בדיקה", catchup: "done" };
      // שבוע 2 יום 3, היום שבו נפתחת משימת אימון הכוח וטיפ ה-trackerfill יורה.
      // המסך קטן כבר בטעינה ולא משנים אותו אחר כך, כדי שהמדידה תרוץ על המצב
      // הסופי ולא תלויה בשאלה מתי הדפדפן מדווח על שינוי הגודל.
      const small = { ...device, viewport: { width: 360, height: 480 } };
      const { context, page, errors } = await openApp(browser, small, { startDate: start, clock: "2026-08-25T09:00:00.000Z", seed: { profile: prof } });
      const bad = [];
      await page.waitForTimeout(600);
      const body = await page.evaluate(() => document.body.innerText);
      if (!body.includes("מהיום אנחנו מתחילות")) bad.push("הטיפ אינו מוצג");
      const r = await page.evaluate(() => {
        const fr = document.querySelector(".phone-frame").getBoundingClientRect();
        const bub = [...document.querySelectorAll("div")].find((d) => d.style && d.style.zIndex === "99999");
        if (!bub) return null;
        const btns = [...bub.querySelectorAll("button")];
        const last = btns[btns.length - 1];
        if (!last) return null;
        const lb = last.getBoundingClientRect();
        return { btnBottom: Math.round(lb.bottom - fr.top), frameH: Math.round(fr.height), top: Math.round(bub.getBoundingClientRect().top - fr.top) };
      });
      if (!r) bad.push("החלונית או הכפתור לא נמצאו");
      else if (r.btnBottom > r.frameH) bad.push(`הכפתור מתחת לקצה המסך: ${r.btnBottom} מתוך ${r.frameH}`);
      // ושהיא באמת ניתנת ללחיצה, ולא רק נמצאת שם
      const btn = page.locator('div[style*="z-index: 99999"] button').last();
      await btn.click({ timeout: 4000 }).catch(() => bad.push("אי אפשר להקיש על הכפתור"));
      await page.waitForTimeout(500);
      const after = await page.evaluate(() => document.body.innerText);
      if (after.includes("מהיום אנחנו מתחילות")) bad.push("הטיפ לא נסגר אחרי ההקשה");
      if (errors.length) bad.push("שגיאה: " + errors[0].slice(0, 40));
      await context.close();
      return { ok: bad.length === 0, detail: bad.length ? bad.join(" · ") : `הכפתור ב-${r.btnBottom} מתוך ${r.frameH}, ונסגר בהקשה` };
    },
  },
  {
    // רון, 9 בספטמבר 2026: "כששמתי במה כדאי לאכול בחרתי באפשרות לא קיבלתי שום דבר
    // שקופץ למרות שלא שיניתי את הכמות." שני הצדדים באותו תרחיש בכוונה, כי חלונית
    // שקופצת תמיד נראית בדיוק כמו חלונית שאינה קופצת אף פעם. ובאותה הרצה גם
    // כפתור החזרה, שסגר עד עכשיו את כל המסך ומחק איתו את השיחה.
    name: "מה כדאי לאכול: הכמות שלא נגעו בה, היציאה, וחזרה שסוגרת שכבה אחת",
    async run(browser, device) {
      const answer = { intro: "הנה רעיון", options: [{ name: "חביתה עם ירקות בדיקה", desc: "מהיר וקל", unit: "g", grams: 150, kcal: 300, p: 20, f: 18, c: 8 }], note: "" };
      const { context, page, errors } = await openApp(browser, device, { day: 15, aiAnswer: answer });
      const bad = [];
      const txt = () => page.evaluate(() => document.body.innerText);
      const ask = (id) => page.locator(`[data-ask="${id}"]`);

      const toOptions = async () => {
        await page.locator('[aria-label="הוספה"]').click();
        await page.waitForTimeout(400);
        await page.locator("text=מה כדאי לאכול").first().click();
        await page.waitForTimeout(700);
        const go = page.getByRole("button", { name: "הבנתי, בואי נתחיל" });
        if (await go.count()) { await go.first().click(); await page.waitForTimeout(400); }
        await page.locator("textarea").first().fill("משהו קל");
        await page.getByRole("button", { name: /קבלי המלצות/ }).first().click();
        await page.waitForTimeout(900);
      };
      const pick = async () => { await page.locator("text=בחרי את זו").first().click(); await page.waitForTimeout(500); };
      const inBox = async () => (await txt()).includes("אפשר לתקן את הכמות לפני שנרשום");
      const inSheet = async () => (await txt()).includes("חביתה עם ירקות בדיקה");

      await toOptions();
      if (!(await page.locator("text=בחרי את זו").count())) bad.push("האופציה לא הוצגה");

      // א. כפתור החזרה: שואל, ואינו סוגר את המסך עם השיחה שבתוכו.
      await pick();
      await page.goBack();
      await page.waitForTimeout(600);
      if (!(await ask("recexit").count())) bad.push("חזרה מתוך חלונית הכמות לא שאלה כלום");
      await ask("recexit").getByRole("button", { name: "חזרה" }).click().catch(() => {});
      await page.waitForTimeout(400);
      if (!(await inBox())) bad.push('"חזרה" לא השאירה אותה בחלונית הכמות');
      await page.goBack();
      await page.waitForTimeout(600);
      if (await inBox()) bad.push("הלחיצה השנייה לא סגרה את חלונית הכמות");
      if (!(await inSheet())) bad.push("הלחיצה סגרה את כל המסך והשיחה נעלמה");

      // ב. "ביטול" הוא בחירה מפורשת ואינו שואל.
      await pick();
      await page.getByRole("button", { name: "ביטול" }).first().click();
      await page.waitForTimeout(400);
      if (await ask("recexit").count()) bad.push('"ביטול" שאל אף שהוא בחירה מפורשת');
      if (await inBox()) bad.push('"ביטול" לא סגר את חלונית הכמות');

      // ג. הכמות שלא נגעו בה.
      await pick();
      await page.getByRole("button", { name: /הוסיפי ליומן/ }).first().click();
      await page.waitForTimeout(500);
      if (!(await ask("recqty").count())) bad.push("החלונית לא קפצה אף שלא נגעה בכמות");
      else if (!(await ask("recqty").innerText()).includes("150")) bad.push("החלונית אינה נוקבת בכמות שהוצעה");
      await ask("recqty").getByRole("button", { name: "אתקן את הכמות" }).click().catch(() => {});
      await page.waitForTimeout(400);
      if (!(await inBox())) bad.push('"אתקן את הכמות" לא החזיר אותה למסך');

      // ד. ואחרי שנגעה, אין חלונית, והמנה נכנסת ליומן.
      await page.locator("text=אפשר לתקן את הכמות לפני שנרשום").locator("xpath=../..").getByText("+", { exact: true }).click().catch(async () => {
        await page.getByRole("button", { name: "+", exact: true }).last().click();
      });
      await page.waitForTimeout(400);
      await page.getByRole("button", { name: /הוסיפי ליומן/ }).first().click();
      await page.waitForTimeout(800);
      if (await ask("recqty").count()) bad.push("החלונית קפצה אף שהיא כן שינתה את הכמות");
      const diary = await txt();
      if (!diary.includes("חביתה עם ירקות בדיקה")) bad.push("המנה לא נוספה ליומן");

      if (errors.length) bad.push("שגיאה: " + errors[0].slice(0, 40));
      await context.close();
      return { ok: bad.length === 0, detail: bad.length ? bad.join(" · ") : "שאלה, לא שאלה על ביטול, ונסגרה שכבה אחת" };
    },
  },
  {
    // v9.32. קריסה בזמן ציור המסך: במקום מסך לבן, הנוסח שאושר וכפתור, ודיווח לשרת עם המייל
    // שלה. ושני הצדדים: בלי הקריסה האפליקציה רגילה ואין שום דיווח.
    name: "קריסה: מסך עם כפתור במקום מסך לבן, ודיווח לשרת",
    async run(browser, device) {
      const bad = [];
      const reports = [];
      const capture = async (context) => {
        await context.route("**/api/admin?crash*", async (route) => {
          try { reports.push(JSON.parse(route.request().postData() || "{}")); } catch (e) { reports.push({}); }
          await route.fulfill({ status: 200, contentType: "application/json", body: "{\"ok\":true}" });
        });
      };
      // בלי קריסה
      const a = await openApp(browser, device, { day: 10, beforeLoad: capture });
      await a.page.waitForTimeout(800);
      if (await a.page.locator("[data-crash-screen]").count()) bad.push("מסך הקריסה הופיע בלי קריסה");
      if (reports.length) bad.push("נשלח דיווח בלי קריסה");
      await a.context.close();
      // עם קריסה
      const b = await openApp(browser, device, { day: 10, beforeLoad: async (context) => { await capture(context); await context.addInitScript(() => localStorage.setItem("mp_qa_crash", "1")); } });
      await b.page.waitForTimeout(1200);
      const t = await b.page.evaluate(() => document.body.innerText);
      if (!t.includes("משהו השתבש באפליקציה.") || !t.includes("הנתונים שלך שמורים.")) bad.push("הנוסח לא מופיע");
      if (!(await b.page.getByRole("button", { name: "טעינה מחדש" }).count())) bad.push("אין כפתור טעינה מחדש");
      const r = reports.find((x) => x.kind === "render");
      if (!r) bad.push("לא נשלח דיווח");
      else {
        if (r.msg !== "qa crash") bad.push("השגיאה בדיווח שגויה: " + r.msg);
        if (r.email !== "qa@myprime.co.il") bad.push("המייל לא בדיווח");
        if (!/^9\.\d+$/.test(r.v || "")) bad.push("הגרסה לא בדיווח");
      }
      // והכפתור טוען מחדש: בלי הסימון, האפליקציה חוזרת.
      await b.page.evaluate(() => localStorage.removeItem("mp_qa_crash"));
      await b.context.clearCookies();
      await b.context.close();
      return { ok: bad.length === 0, detail: bad.length ? bad.join(" · ") : "מסך עם כפתור, דיווח עם מייל וגרסה, ובלי קריסה אין כלום" };
    },
  },
  {
    // v9.30. רון: "זה צריך להיות קוהרנטי". אישה שהיעד שלה הועלה ל-1,200 מקבלת את ההסבר
    // בנוסח ב, והמשפט "בקצב של..." לפי הקצב שהיעד באמת נותן ולא לפי 250. ושני הצדדים:
    // אישה שאינה מתחת לרף אינה רואה את ההודעה, והקצב שלה נשאר 250.
    name: "התוכנית שלך: יעד שהועלה ל-1,200 והקצב שמוצג",
    async run(browser, device) {
      const bad = [];
      const walk = async (age, h, w) => {
        const { context, page, errors } = await openApp(browser, device, { day: -5, seed: { onboarded: false } });
        const nums = page.locator('input[type="number"]');
        await nums.nth(0).fill(String(age));
        await nums.nth(1).fill(String(h));
        await nums.nth(2).fill(String(w));
        await page.getByRole("button", { name: "כן, כל השבוע" }).click();
        const next = async () => { await page.getByRole("button", { name: "המשך", exact: true }).last().click(); await page.waitForTimeout(400); };
        await next(); // אל המטרה
        // v9.31: בלי משקל רצוי אין "המשך", והשדה מתחיל ריק.
        if (!(await page.locator("text=משקל רצוי").count())) bad.push("השדה משקל רצוי לא מוצג");
        await next();
        if (!(await page.locator("text=יש לבחור משקל רצוי").count())) bad.push("המשך בלי משקל רצוי לא עצר אותה");
        if (!(await page.locator("text=מה המטרה שלך").count())) bad.push("המשך בלי משקל רצוי העביר אותה הלאה");
        const minus = page.locator("button:has(svg.lucide-minus)").first();
        for (let i = 0; i < 10; i++) await minus.click({ timeout: 3000 }).catch(() => {});
        if (await page.locator("text=יש לבחור משקל רצוי").count()) bad.push("השורה האדומה נשארה אחרי שבחרה");
        // ומשקל רצוי שכבר לא מתאים, אחרי תיקון המשקל, מתרוקן.
        if (age === 55) {
          await page.locator("button:has(svg.lucide-chevron-right)").last().click();
          await page.waitForTimeout(300);
          await page.locator('input[type="number"]').nth(2).fill("56");
          await next();
          await next();
          if (!(await page.locator("text=יש לבחור משקל רצוי").count())) bad.push("אחרי שירדה במשקל מתחת ליעד, היעד הישן נשאר");
          await page.locator('input[type="number"]').count();
          await page.locator("button:has(svg.lucide-chevron-right)").last().click();
          await page.waitForTimeout(300);
          await page.locator('input[type="number"]').nth(2).fill(String(w));
          await next();
          for (let i = 0; i < 10; i++) await minus.click({ timeout: 3000 }).catch(() => {});
        }
        await next(); // אל התזונה
        await next();
        const ok = page.getByRole("button", { name: /אישור|כן|המשך/ });
        for (let i = 0; i < 3 && !(await page.locator("text=גיבוי מאובטח").count()); i++) { await ok.last().click().catch(() => {}); await page.waitForTimeout(400); }
        await page.getByRole("button", { name: "לא תודה, רק במכשיר הזה" }).click();
        await page.locator("text=קראתי והבנתי את מדיניות שמירת הנתונים").first().click();
        await page.waitForTimeout(300);
        await next();
        const t = await page.evaluate(() => document.body.innerText);
        if (errors.length) bad.push("שגיאה: " + errors[0].slice(0, 40));
        return { context, page, t };
      };
      // 155, 62, 55: התחזוקה 1,383, ולכן 250 גרם דורשים 1,108 והיעד הועלה. (1,383-1,200)*7/7,700 = 170.
      const a = await walk(55, 155, 62);
      if (!a.t.includes("לפי הנתונים שלך, הקצב שנבחר דורש יעד נמוך מ-1,200 קק״ל. היעד הוגבל ל-1,200, שהוא הרף התחתון בתוכנית.")) bad.push("הנוסח החדש לא מופיע");
      if (a.t.includes("שקלי קצב מתון יותר")) bad.push("הנוסח הישן עדיין מופיע");
      if (!a.t.includes("בקצב של 170 ג׳ בשבוע")) bad.push("הקצב לא 170: " + ((a.t.match(/בקצב של \d+/) || [""])[0]));
      await a.page.screenshot({ path: `/tmp/claude-0/s/565866351907/scratchpad/floor-${device.name.length}.png` }).catch(() => {});
      await a.context.close();
      // 165, 80, 45: רחוקה מהרף. בלי ההודעה, והקצב 250.
      const b = await walk(45, 165, 80);
      if (b.t.includes("הקצב שנבחר דורש יעד נמוך")) bad.push("ההודעה הופיעה למי שאינה מתחת לרף");
      if (!b.t.includes("בקצב של 250 ג׳ בשבוע")) bad.push("אצל מי שאינה מתחת לרף הקצב אינו 250");
      await b.context.close();
      return { ok: bad.length === 0, detail: bad.length ? bad.join(" · ") : "נוסח ב, 170 גרם, ומי שמעל הרף לא רואה הודעה" };
    },
  },
  {
    // רון בדק ב-9 בספטמבר 2026 את מה שמשתתפת דיווחה: היא מסרה את המספרים מהאריזה,
    // הבינה רשמה בדיוק אותם, **והמאגר שלנו דרס אותם והציג "מהמאגר"**. שני הצדדים
    // באותה הרצה, כי מאגר שלא דורס אף פעם נראה בדיוק כמו מאגר שלא נמצא לו מוצר:
    // פריט שהיא מסרה את ערכיו נשאר שלה, ופריט שלא נמסר כן מתעדכן מהמאגר.
    name: "ערכים שהיא מסרה מהאריזה שורדים את המאגר, ומה שלא נמסר מתעדכן",
    async run(browser, device) {
      const answer = {
        reply: "רשמתי לך", done: true,
        items: [
          { name: "יוגורט בדיקה", en: "yogurt", unit: "g", grams: 200, kcal: 112, protein: 20, fat: 0, carbs: 8, stated: true },
          { name: "לחם בדיקה", en: "bread", unit: "g", grams: 100, kcal: 300, protein: 9, fat: 3, carbs: 50 },
        ],
      };
      // אותם שני שמות במאגר הלאומי, עם ערכים אחרים לגמרי. בלי התיקון שניהם נדרסים.
      // **מ-v7.48 המאגר הלאומי ולא המאגר שלנו**, כי המאגר שלנו אינו נשאל בשיחה עם הבינה.
      // ולכן המאגר שלנו מקבל כאן ערך שלישי, 180, שאסור לו להופיע בכרטיס.
      const ilFood = [
        { name: "יוגורט בדיקה", per100: { kcal: 38, p: 8, f: 3, c: 4 } },
        { name: "לחם בדיקה", per100: { kcal: 250, p: 8, f: 3, c: 45 } },
      ];
      const catalog = [{ name: "לחם בדיקה", per100: { kcal: 180, p: 6, f: 2, c: 33 }, source: "verified" }];
      const { context, page, errors } = await openApp(browser, device, { day: 15, aiAnswer: answer, catalog, ilFood });
      const bad = [];
      await page.locator('[aria-label="הוספה"]').click();
      await page.waitForTimeout(400);
      await page.locator("text=הוספת מזון").first().click();
      await page.waitForTimeout(500);
      await page.locator("text=ספרי לי מה אכלת").first().click();
      await page.waitForTimeout(600);
      await page.locator("textarea").first().fill("יוגורט 200 גרם 112 קלוריות חלבון 20 שומן 0, ולחם 100 גרם");
      await page.keyboard.press("Enter");
      await page.waitForTimeout(3500);

      const card = await page.evaluate(() => document.body.innerText);
      if (!card.includes("יוגורט בדיקה")) bad.push("כרטיס התוצאות לא הוצג");
      if (!card.includes("112")) bad.push("הקלוריות שהיא מסרה נדרסו על ידי המאגר");
      if (!card.includes("לפי מה שהזנת")) bad.push('התג "לפי מה שהזנת" אינו מוצג');
      if (!card.includes("250")) bad.push("הפריט שלא נמסרו ערכיו לא התעדכן מהמאגר");
      if (card.includes("180")) bad.push("המאגר שלנו דרס מספר בשיחה עם הבינה, וזה כבוי מ-v7.48");
      if (!/מהמאגר/.test(card)) bad.push('הפריט שהתעדכן אינו מסומן "מהמאגר"');
      if (/עדכנתי את הקלוריות לפי המאגר: סה״כ 288/.test(card)) bad.push("ההודעה על עדכון סוכמת גם את מה שלא נגע");

      // ומשם ליומן, כדי שהתג והמספר יישרדו גם את השמירה. שומרים לפי הרכיבים,
      // כי "כמוצר אחד" מאחד שני פריטים לשורה אחת ואז המקור שלה הוא תערובת.
      const byParts = page.locator("text=לפי הרכיבים");
      if (await byParts.count()) { await byParts.first().click(); await page.waitForTimeout(300); }
      const add = page.getByRole("button", { name: /הוסיפי ליומן/ });
      if (await add.count()) { await add.first().click(); await page.waitForTimeout(900); }
      const closeBtn = page.getByRole("button", { name: /סיום/ });
      if (await closeBtn.count()) { await closeBtn.first().click(); await page.waitForTimeout(700); }
      const diary = await page.evaluate(() => document.body.innerText);
      if (!diary.includes("לפי מה שהזנת")) bad.push("התג אינו נשמר ביומן");

      if (errors.length) bad.push("שגיאה: " + errors[0].slice(0, 40));
      await context.close();
      return { ok: bad.length === 0, detail: bad.length ? bad.join(" · ") : "שלה נשאר 112, ומה שלא נמסר עודכן ל-250" };
    },
  },
  {
    // משתתפת, 11 באוקטובר 2026: "האפליקציה מראה רק את הערך הקלורי הצפוי ורק לאחר
    // הזנה סופית ניתן לראות את כל הערכים... אם הזנתי כמה פריטים אני לא יכולה לראות
    // כמה כל אחד שווה". v7.99: חלבון, שומן ופחמימות לכל פריט ושורת סה״כ, לפני ההוספה.
    // שני הצדדים: שני פריטים מקבלים שורה לכל אחד ושורת סה״כ, ופריט אחד בלי סה״כ.
    name: "כרטיס הבינה מראה חלבון, שומן ופחמימות לכל פריט וסה״כ לפני ההוספה",
    async run(browser, device) {
      const bad = [];
      const run1 = async (answer, text) => {
        const { context, page, errors } = await openApp(browser, device, { day: 5, aiAnswer: answer });
        await page.locator('[aria-label="הוספה"]').click();
        await page.waitForTimeout(400);
        await page.locator("text=הוספת מזון").first().click();
        await page.waitForTimeout(500);
        await page.locator("text=ספרי לי מה אכלת").first().click();
        await page.waitForTimeout(600);
        await page.locator("textarea").first().fill(text);
        await page.keyboard.press("Enter");
        await page.waitForTimeout(9000);
        const per = await page.locator("[data-ai-macros]").allInnerTexts();
        const tot = await page.locator("[data-ai-total]").allInnerTexts();
        const logLen = await page.evaluate(() => (JSON.parse(localStorage.getItem("myprime_demo_state_v1") || "{}").log || []).length);
        if (errors.length) bad.push("שגיאה: " + errors[0].slice(0, 40));
        await context.close();
        return { per, tot, logLen };
      };
      const two = await run1({ reply: "רשמתי", done: true, items: [
        { name: "ביצה בדיקה", unit: "g", grams: 100, kcal: 155, protein: 13, fat: 11, carbs: 1, stated: true },
        { name: "פיתה בדיקה", unit: "g", grams: 100, kcal: 275, protein: 9, fat: 1.4, carbs: 55, stated: true },
      ] }, "ביצה ופיתה");
      if (two.per.length !== 2) bad.push(`שורות מאקרו לפריטים: ${two.per.length} במקום 2`);
      if (two.per[0] !== "חלבון 13 · שומן 11 · פחמ׳ 1 ג׳") bad.push(`פריט ראשון: "${two.per[0]}"`);
      if (two.per[1] !== "חלבון 9 · שומן 1 · פחמ׳ 55 ג׳") bad.push(`פריט שני: "${two.per[1]}"`);
      if (two.tot[0] !== "סה״כ 430 קק״ל · חלבון 22 · שומן 12 · פחמ׳ 56 ג׳") bad.push(`סה״כ: "${two.tot[0]}"`);
      if (two.logLen !== 0) bad.push("נשמר ליומן לפני ההוספה");
      const one = await run1({ reply: "רשמתי", done: true, items: [
        { name: "ביצה בדיקה", unit: "g", grams: 100, kcal: 155, protein: 13, fat: 11, carbs: 1, stated: true },
      ] }, "ביצה");
      if (one.per.length !== 1) bad.push(`פריט אחד: ${one.per.length} שורות מאקרו`);
      if (one.tot.length !== 0) bad.push("לפריט אחד הוצגה שורת סה״כ");
      return { ok: bad.length === 0, detail: bad.length ? bad.join(" · ") : `${two.per.join(" | ")} · ${two.tot[0]}` };
    },
  },
  {
    // v8.34. משתתפת: "לא מצליחה להפעיל את המקרופון". כשזיהוי הדיבור נכשל היא ראתה
    // כפתור שלא עושה כלום. רון: "אם היא באמצע תהליך והיא תלחץ על זה זה יכול להפריע
    // לה". שני הצדדים: השורה מופיעה וההנחיות נפתחות, והשיחה ומה שהקלידה נשארים.
    name: "מיקרופון שנכשל מציג שורה והנחיות, והשיחה נשארת במקומה",
    async run(browser, device) {
      const bad = [];
      const { context, page, errors } = await openApp(browser, device, { day: 5, aiAnswer: { reply: "תשובת בדיקה של הבינה", done: false, items: [] } });
      await page.locator('[aria-label="הוספה"]').click();
      await page.waitForTimeout(400);
      await page.locator("text=הוספת מזון").first().click();
      await page.waitForTimeout(500);
      await page.locator("text=ספרי לי מה אכלת").first().click();
      await page.waitForTimeout(600);
      await page.evaluate(() => {
        window.__micMode = "not-allowed";
        // שני השמות, כי בכרום החדש גם השם בלי הקידומת קיים, והאפליקציה מעדיפה אותו.
        window.SpeechRecognition = window.webkitSpeechRecognition = class {
          start() { setTimeout(() => { if (this.onerror) this.onerror({ error: window.__micMode }); if (this.onend) this.onend(); }, 30); }
          stop() {}
        };
      });
      const ta = page.locator("textarea").first();
      await ta.fill("ביצה");
      await page.keyboard.press("Enter");
      await page.waitForTimeout(2500);
      await ta.fill("שתי פרוסות");
      const micBtn = async () => { await page.evaluate(() => document.querySelector("textarea").previousElementSibling.click()); await page.waitForTimeout(300); };
      if (await page.locator("[data-mic-err]").count()) bad.push("שורה מוצגת לפני תקלה");
      await micBtn();
      const line = (await page.locator("[data-mic-err]").innerText().catch(() => "")).trim();
      if (line !== "המיקרופון חסום. מעבר להנחיות") bad.push(`שורה בחסום: "${line}"`);
      if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/mic-line.png` });
      if (await page.locator("text=הקישי על המיקרופון, דברי").count()) bad.push("ההנחיה הרגילה לא הוסתרה");
      await page.locator("[data-mic-help]").click();
      await page.waitForTimeout(300);
      const sheet = await page.locator("[data-mic-sheet]").innerText().catch(() => "");
      if (!sheet.includes("המיקרופון לא עובד, מה עושים?") || !sheet.includes("באנדרואיד: פותחים את Chrome")) bad.push("ההנחיות לא נפתחו");
      if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/mic-sheet.png` });
      await page.locator("[data-mic-close]").click();
      await page.waitForTimeout(300);
      if (await page.locator("[data-mic-sheet]").count()) bad.push("ההנחיות לא נסגרו ב-✕");
      if ((await ta.inputValue()) !== "שתי פרוסות") bad.push("מה שהקלידה נמחק");
      if (!(await page.locator("text=תשובת בדיקה של הבינה").count())) bad.push("השיחה נמחקה");
      // כפתור החזרה של הטלפון סוגר את ההנחיות ולא את השיחה.
      await page.locator("[data-mic-help]").click();
      await page.waitForTimeout(300);
      await page.goBack().catch(() => {});
      await page.waitForTimeout(500);
      if (await page.locator("[data-mic-sheet]").count()) bad.push("החזרה לא סגרה את ההנחיות");
      if (!(await page.locator("textarea").count()) || (await ta.inputValue()) !== "שתי פרוסות") bad.push("החזרה סגרה את השיחה");
      // הקלדה מחזירה את ההנחיה הרגילה, ושאר השגיאות.
      await ta.fill("שתי פרוסות לחם");
      if (await page.locator("[data-mic-err]").count()) bad.push("השורה לא ירדה בהקלדה");
      await page.evaluate(() => { window.__micMode = "no-speech"; });
      await micBtn();
      const ns = (await page.locator("[data-mic-err]").innerText().catch(() => "")).trim();
      if (ns !== "לא נשמע דיבור. אפשר לנסות שוב.") bad.push(`לא נשמע: "${ns}"`);
      await page.evaluate(() => { window.__micMode = "network"; });
      await micBtn();
      const nw = (await page.locator("[data-mic-err]").innerText().catch(() => "")).trim();
      if (nw !== "זיהוי הדיבור לא עבד הפעם. אפשר לנסות שוב, או להקליד.") bad.push(`רשת: "${nw}"`);
      await page.evaluate(() => { window.__micMode = "aborted"; });
      await micBtn();
      if (await page.locator("[data-mic-err]").count()) bad.push("עצירה שלה הוצגה כתקלה");
      await page.evaluate(() => { delete window.webkitSpeechRecognition; delete window.SpeechRecognition; });
      await micBtn();
      const un = (await page.locator("[data-mic-err]").innerText().catch(() => "")).trim();
      if (un !== "זיהוי דיבור לא נתמך בדפדפן הזה. מעבר להנחיות") bad.push(`לא נתמך: "${un}"`);
      if (errors.length) bad.push("שגיאה: " + errors[0].slice(0, 60));
      await context.close();
      return { ok: bad.length === 0, detail: bad.length ? bad.join(" · ") : `${line} · ${ns} · ${un}` };
    },
  },
  {
    // רון, 9 בספטמבר 2026: "מקבל המלצה, לא לוחץ על שום המלצה, יוצא החוצה והשיחה
    // נמחקה." שני הצדדים באותה הרצה, כי זיכרון שאינו נמחק לעולם נראה בדיוק כמו
    // זיכרון שעובד: השיחה חוזרת אחרי יציאה, ומתאפסת אחרי שנרשמה מנה ליומן.
    name: "השיחה במה כדאי לאכול חוזרת אחרי יציאה, ומתאפסת אחרי שנרשמה מנה",
    async run(browser, device) {
      const answer = { intro: "הנה רעיון", options: [{ name: "חביתה זכורה בדיקה", desc: "מהיר וקל", unit: "g", grams: 150, kcal: 300, p: 20, f: 18, c: 8 }], note: "" };
      const { context, page, errors } = await openApp(browser, device, { day: 15, aiAnswer: answer });
      const bad = [];
      const txt = () => page.evaluate(() => document.body.innerText);
      const openSheet = async () => {
        await page.locator('[aria-label="הוספה"]').click();
        await page.waitForTimeout(400);
        await page.locator("text=מה כדאי לאכול").first().click();
        await page.waitForTimeout(700);
      };
      await openSheet();
      const go = page.getByRole("button", { name: "הבנתי, בואי נתחיל" });
      if (await go.count()) { await go.first().click(); await page.waitForTimeout(400); }
      await page.locator("textarea").first().fill("משהו קל");
      await page.getByRole("button", { name: /קבלי המלצות/ }).first().click();
      await page.waitForTimeout(900);
      if (!(await txt()).includes("חביתה זכורה בדיקה")) bad.push("הרעיון לא הוצג");

      // א. יוצאים בלי לגעת בשום רעיון, וחוזרים. היציאה היא הקשה על האזור הכהה
      // שמעל המסך, כי לכפתור ה-✕ של המסכים הנשלפים אין תווית שאפשר לתפוס בה.
      await page.mouse.click(Math.round(device.viewport.width / 2), 40);
      await page.waitForTimeout(600);
      if ((await txt()).includes("חביתה זכורה בדיקה")) bad.push("המסך לא נסגר");
      await openSheet();
      if (!(await txt()).includes("חביתה זכורה בדיקה")) bad.push("השיחה נמחקה ביציאה");

      // ב. רושמים מנה ליומן, ואז השיחה הבאה מתחילה נקייה.
      await page.locator("text=בחרי את זו").first().click();
      await page.waitForTimeout(500);
      await page.getByRole("button", { name: /הוסיפי ליומן/ }).first().click();
      await page.waitForTimeout(500);
      const ask = page.locator('[data-ask="recqty"]');
      if (await ask.count()) { await ask.getByRole("button", { name: /^אכלתי / }).click(); await page.waitForTimeout(900); }
      // ההוספה ליומן מקפיצה את "לשמור למועדפים?", והיא חוסמת את המסך עד שעונים לה.
      const no = page.getByRole("button", { name: /לא תודה/ });
      if (await no.count()) { await no.first().click(); await page.waitForTimeout(500); }
      const diary = await txt();
      if (!diary.includes("חביתה זכורה בדיקה")) bad.push("המנה לא נוספה ליומן");
      await openSheet();
      const after = await txt();
      if (after.includes("הנה רעיון")) bad.push("השיחה הישנה חזרה אחרי שנרשמה מנה");

      if (errors.length) bad.push("שגיאה: " + errors[0].slice(0, 40));
      await context.close();
      return { ok: bad.length === 0, detail: bad.length ? bad.join(" · ") : "חזרה אחרי יציאה, והתאפסה אחרי הרישום" };
    },
  },
  {
    // מסך הקורס העצמאי, לקונת קורס האיפור לבדו. שני הצדדים באותה הרצה, כי מסך
    // שנעול תמיד נראה בדיוק כמו מסך שאינו נעול אף פעם: אישה של 360 שיש לה גם
    // את הקורס חייבת להמשיך לקבל את התוכנית המלאה עם כל הלשוניות.
    name: "קונת הקורס לבדו מקבלת מסך אחד, ואישה של 360 ממשיכה לקבל את התוכנית",
    async run(browser, device) {
      const bad = [];
      // א. קנתה את הקורס לבדו.
      {
        const { context, page, errors } = await openApp(browser, device, { glow: true, glowFull: true, product: "glow" });
        await page.waitForTimeout(900);
        const t = await page.evaluate(() => document.body.innerText);
        for (const sec of ["להתחיל מהבסיס", "פנים", "עיניים", "מפתחות לאהבה עצמית"]) {
          if (!t.includes(sec)) bad.push("חסר הסעיף " + sec);
        }
        // מה שאסור שיהיה שם: יומן, מדדים, משימות ומסכי הרשמה.
        for (const x of ["יומן המעקב שלי", "מה שהוזן היום", "הסרטונים שלך היום", "מיי פריים 360", "נתוני בסיס"]) {
          if (t.includes(x)) bad.push("מסך 360 דלף לקורס העצמאי: " + x);
        }
        if (t.includes("0 מתוך 28")) bad.push("שורת ההתקדמות הוצגה כשהיא על אפס");
        const hero = await page.locator('img[src*="glow-hero"]').count();
        if (!hero) bad.push("תמונת הפתיחה אינה מוצגת");
        // ההגדרות: המייל שלה, בלי תאריך גישה ובלי שדה שהיא לא מילאה.
        await page.locator('[aria-label="הגדרות"]').first().click().catch(() => {});
        await page.waitForTimeout(500);
        const st = await page.evaluate(() => document.body.innerText);
        if (!st.includes("הגדרות")) bad.push("ההגדרות לא נפתחו");
        if (!st.includes("התנתקות מהמכשיר")) bad.push("אין התנתקות בהגדרות");
        if (st.includes("גישה עד")) bad.push("תאריך הגישה הוצג בהגדרות");
        if (errors.length) bad.push("שגיאה: " + errors[0].slice(0, 60));
        await context.close();
      }
      // ב. אישה של 360 שיש לה גם את הקורס. שום דבר לא נעול אצלה.
      {
        const { context, page, errors } = await openApp(browser, device, { glow: true, glowFull: true });
        await page.waitForTimeout(700);
        const t = await page.evaluate(() => document.body.innerText);
        if (!t.includes("יומן המעקב שלי")) bad.push("היומן נעלם לאישה של 360");
        const hero = await page.locator('img[src*="glow-hero"]').count();
        if (hero) bad.push("תמונת המסך העצמאי הוצגה בתוך 360");
        if (errors.length) bad.push("שגיאה: " + errors[0].slice(0, 60));
        await context.close();
      }
      return { ok: bad.length === 0, detail: bad.length ? bad.join(" · ") : "הקורס העצמאי נעול, ו-360 לא נגע" };
    },
  },
  {
    // קורס האיפור המלא, למי שמסומנת בעמודה GLOW-FULL. שני הצדדים באותה הרצה,
    // כי מסך שמראה תמיד את הקורס נראה בדיוק כמו מסך שמסנן נכון: מי שיש לה רק
    // את הבונוס ממשיכה לראות ארבעה שיעורים ואת השורה בכרטיס היומן, ומי שיש לה
    // את המלא רואה את הסעיפים, את כל השיעורים, ובלי שורה ביומן.
    name: "קורס Glow המלא מוצג בסעיפים, ולמי שיש רק בונוס שום דבר לא משתנה",
    async run(browser, device) {
      const bad = [];
      // א. רק הבונוס.
      {
        const { context, page, errors } = await openApp(browser, device, { glow: true });
        const card = await page.evaluate(() => document.body.innerText);
        if (!card.includes("בונוס: 3 שיעורי Glow")) bad.push("שורת הבונוס חסרה בכרטיס היומן");
        await page.getByText("הסרטונים שלך היום").first().click().catch(() => {});
        await page.waitForTimeout(700);
        await page.locator("text=שיעורי הבונוס שלך במיי פריים Glow").first().click().catch(() => {});
        await page.waitForTimeout(600);
        const t = await page.evaluate(() => document.body.innerText);
        // v8.45: הכפתור נקרא "מיי פריים", בלי 360, כי גם נשות סמארט רואות אותו.
        const tabTxt = ((await page.locator('[data-tut="content-tab-all"]').first().textContent().catch(() => "")) || "").trim();
        if (tabTxt !== "תוכנית מיי פריים") bad.push("הכפתור בסרגל אינו נקרא תוכנית מיי פריים: " + tabTxt);
        // רון: "תבדוק רק שזה נכנס בכפתורים אם יש גם את GLOW". שלושת הכפתורים בשורה, בלי חיתוך.
        const fit = await page.evaluate(() => [...document.querySelectorAll('[data-tut^="content-tab-"]')].map((b) => ({ id: b.dataset.tut, over: b.scrollWidth - b.clientWidth, right: b.getBoundingClientRect().right, left: b.getBoundingClientRect().left, vw: innerWidth })));
        if (fit.length !== 3) bad.push("לא שלושה כפתורים: " + fit.length);
        fit.forEach((f) => { if (f.over > 0 || f.left < 0 || f.right > f.vw) bad.push("הכפתור " + f.id + " אינו נכנס: " + JSON.stringify(f)); });
        if (!t.includes("בונוס: שלושה שיעורי איפור וטיפוח מתוך תוכנית מיי פריים")) bad.push("כותרת הבונוס חסרה");
        if (t.includes("להתחיל מהבסיס")) bad.push("הקורס המלא הוצג למי שיש לה רק בונוס");
        if (t.includes("שיעור 13 - סומק")) bad.push("שיעור מהקורס המלא הוצג למי שיש לה רק בונוס");
        if (errors.length) bad.push("שגיאה: " + errors[0].slice(0, 40));
        await context.close();
      }
      // ב. הקורס המלא.
      {
        const { context, page, errors } = await openApp(browser, device, { glow: true, glowFull: true });
        const card = await page.evaluate(() => document.body.innerText);
        if (card.includes("בונוס: 3 שיעורי Glow")) bad.push("שורת הבונוס נשארה ביומן למי שיש לה את המלא");
        await page.getByText("הסרטונים שלך היום").first().click().catch(() => {});
        await page.waitForTimeout(700);
        const row = page.locator("text=קורס האיפור המלא שלך במיי פריים Glow");
        if (!(await row.count())) bad.push("השורה של הקורס המלא אינה מוצגת");
        await row.first().click().catch(() => {});
        await page.waitForTimeout(700);
        const t = await page.evaluate(() => document.body.innerText);
        if (!t.includes("מיי פריים")) bad.push("כותרת הקורס המלא חסרה");
        if (t.includes("- הקורס המלא")) bad.push("המילים הקורס המלא לא ירדו מהכותרת");
        for (const sec of ["להתחיל מהבסיס", "פנים", "עיניים", "לחיים", "שפתיים", "שיער", "מפתחות לאהבה עצמית"]) {
          if (!t.includes(sec)) bad.push("חסר הסעיף " + sec);
        }
        if (!t.includes("הצללות, הארות, סומק")) bad.push("התיאור הקצר של הסעיף חסר");
        // סגורים כברירת מחדל: הסעיפים על המסך והשיעורים לא.
        if (t.includes("שיעור 13 - סומק")) bad.push("הסעיפים אינם סגורים כברירת מחדל");
        await page.locator("text=לחיים").first().click().catch(() => {});
        await page.waitForTimeout(400);
        const t2 = await page.evaluate(() => document.body.innerText);
        if (!t2.includes("שיעור 13 - סומק")) bad.push("הסעיף לא נפתח בהקשה");
        if (t2.includes("שיעור 2 - עבודה עם גוואשה")) bad.push("סעיף אחר נפתח יחד איתו");
        if (t.includes("בונוס: שלושה שיעורי איפור")) bad.push("כותרת הבונוס הוצגה למי שיש לה את המלא");
        if (errors.length) bad.push("שגיאה: " + errors[0].slice(0, 40));
        await context.close();
      }
      return { ok: bad.length === 0, detail: bad.length ? bad.join(" · ") : "בונוס בלבד ללא שינוי, והמלא בשמונה סעיפים" };
    },
  },
];

/* ---------- run ---------- */
const browser = await chromium.launch({ executablePath: BROWSER });
// E2E_ONLY="חלק מהשם" מריץ תרחישים שהשם שלהם מכיל את המחרוזת, ו-E2E_DEVICE
// מצמצם למכשיר אחד. נועד לחזור על תרחיש שנפל בלי לשלם על כל החבילה, וזה מה
// שהיה חסר כשצריך היה לחקור נפילה אחת. שתיהן ריקות בהרצה רגילה.
const ONLY = process.env.E2E_ONLY || "";
const ONE_DEV = process.env.E2E_DEVICE || "";
const RUN_DEV = DEVICES.filter((d) => !ONE_DEV || d.name.includes(ONE_DEV));
const RUN_CHK = CHECKS.filter((c) => !ONLY || c.name.includes(ONLY));
console.log(`\n  MyPrime QA שכבה 3 - ${RUN_CHK.length} בדיקות × ${RUN_DEV.length} מכשירים\n`);
for (const device of RUN_DEV) {
  for (const c of RUN_CHK) {
    try {
      TODAY = israelToday();   // כדי שהזרע והדפדפן יסכימו גם כשהחבילה חוצה חצות
      const { ok, detail, skip } = await c.run(browser, device);
      record(device.name, c.name, ok, detail, skip);
    } catch (e) {
      record(device.name, c.name, false, `שגיאה: ${String(e.message || e).split("\n").slice(0, 3).join(" | ").slice(0, 300)}`);
      // E2E_SHOT=/path שומר צילום מסך של הכשל. בלי זה חוקרים לפי שם התרחיש,
      // וזה בדיוק מה שכבר שלח אותנו פעם למסקנה שגויה.
      if (process.env.E2E_SHOT && lastPage) { try { await lastPage.screenshot({ path: process.env.E2E_SHOT, fullPage: true }); } catch (e2) {} }
    }
  }
}
await browser.close();
server.close();

const failed = results.filter((r) => !r.ok && !r.skip);
const skipped = results.filter((r) => r.skip);
console.log(`\n  ── סיכום ──`);
console.log(`  עברו: ${results.length - failed.length - skipped.length}/${results.length - skipped.length}${skipped.length ? `   מדולגים: ${skipped.length}` : ""}`);
if (failed.length) {
  console.log(`  נכשלו:`);
  for (const f of failed) console.log(`   · ${f.device} | ${f.name}`);
}
console.log("");
process.exit(failed.length ? 1 : 0);
