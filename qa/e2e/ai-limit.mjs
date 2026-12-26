// מה היא רואה על המסך כשהיא מגיעה למכסת הבינה, כשנשארו לה 5, וכשהרשת נופלת. v9.52
// שני המסכים: "מה כדאי לאכול?" ו"ספרי לי מה אכלת". בדפדפן אמיתי ובלי רשת חיצונית.
//   npm run build && node qa/e2e/ai-limit.mjs
import { createServer } from "node:http";
import { readFileSync, existsSync, statSync } from "node:fs";
import { join, extname } from "node:path";
import { chromium } from "playwright-core";
process.env.UPSTASH_REDIS_REST_URL = "";
const { DAY_LIMIT_MSG } = await import("../../api/ai.js");
const DIST = new URL("../../dist", import.meta.url).pathname;
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json", ".jpg": "image/jpeg" };
const server = createServer((q, s) => {
  const path = decodeURIComponent((q.url || "/").split("?")[0]);
  const f = join(DIST, path);
  if (path !== "/" && existsSync(f) && !statSync(f).isDirectory()) { s.writeHead(200, { "content-type": MIME[extname(f)] || "application/octet-stream" }); return s.end(readFileSync(f)); }
  s.writeHead(200, { "content-type": "text/html" }); s.end(readFileSync(join(DIST, "index.html")));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const BASE = `http://127.0.0.1:${server.address().port}/`;
const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", args: ["--no-sandbox"] });
let pass = 0, fail = 0;
const ok = (n, c, extra) => { console.log(`${c ? "עובר " : "נכשל "}| ${n}` + (!c && extra !== undefined ? "  → " + extra : "")); c ? pass++ : fail++; };
const TECH = /API|Vercel|קרדיט|Anthropic|Redeploy/;
const NOTE = "נשארו לך עוד 5 פניות לבינה להיום";
const TODAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(new Date());
const sd = new Date(Date.parse(TODAY + "T00:00:00Z") - 9 * 86400000).toISOString().slice(0, 10);
const OPTIONS = { intro: "הנה כמה רעיונות:", options: [{ name: "חביתה עם סלט", desc: "ביצה וירקות", grams: 250, unit: "g", kcal: 300, p: 15 }], note: "" };
const DEVICES = [
  { name: "טלפון", viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
  { name: "מחשב", viewport: { width: 1280, height: 860 } },
];

async function open(device, ai) {
  const c = await browser.newContext({ ...device, locale: "he-IL", timezoneId: "Asia/Jerusalem" });
  await c.route("**/api/**", (route) => {
    const url = route.request().url();
    const json = (b, status = 200, headers = {}) => route.fulfill({ status, contentType: "application/json", headers, body: JSON.stringify(b) });
    if (url.includes("/api/access")) return json({ allowed: true, name: "בדיקה", startDate: sd });
    if (url.includes("/api/ai")) {
      const aux = route.request().headers()["x-ai-kind"] === "aux";
      if (aux) return json({ content: [{ type: "text", text: "[]" }] });
      if (ai === "limit") return json({ error: "limit", scope: "day", message: DAY_LIMIT_MSG }, 429);
      if (ai === "down") return route.abort("failed");
      return json({ content: [{ type: "text", text: JSON.stringify(ai.body) }] }, 200, { "x-ai-left": "5" });
    }
    return json({ ok: true, items: [] });
  });
  await c.addInitScript((sd) => {
    localStorage.setItem("myprime_access_email", "qa@myprime.co.il");
    localStorage.setItem("myprime_start_date", sd);
    localStorage.setItem("myprime_install_ack", "1");
    localStorage.setItem("myprime_demo_state_v1", JSON.stringify({ onboarded: true, profile: { age: 50, heightCm: 165, weightKg: 72, activity: "יושבני", weeklyRateG: 250, goalWeightKg: 66, returnPct: 50, startDate: sd, calorieOverride: null, stepGoal: null, stepBaseline: null, tipsSeen: ["cal", "steps", "tracker", "cabinet", "trackerfill", "stepbaseline", "water", "protein", "weeklysummary", "notifyAsked"], keepShabbat: false, fasting: false, cupMl: 250, diet: [], allergies: [], dislikes: "", name: "בדיקה", catchup: "done" }, log: [], weights: [], activityLog: [], waterByDate: {}, stepsByDate: {}, favorites: [], recents: [], checkins: {}, goalAckWeek: 99 }));
  }, sd);
  const p = await c.newPage();
  await p.goto(BASE, { waitUntil: "domcontentloaded" });
  await p.waitForTimeout(2600);
  await p.addStyleTag({ content: "*,*::before,*::after{animation:none!important;transition:none!important}" }).catch(() => {});
  await p.locator('[aria-label="הוספה"]').click();
  await p.waitForTimeout(400);
  return { c, p };
}
async function recommend(device, ai) {
  const { c, p } = await open(device, ai);
  await p.locator("text=/מה כדאי/").first().click();
  await p.waitForTimeout(600);
  const cont = p.getByRole("button", { name: /הבנתי|קבלי המלצות/ }).first();
  if (await cont.count()) { await cont.click(); await p.waitForTimeout(500); }
  await p.locator("text=קבלי המלצות").first().click();
  await p.waitForTimeout(2500);
  const text = await p.evaluate(() => document.body.innerText);
  await c.close();
  return text;
}
async function chat(device, ai) {
  const { c, p } = await open(device, ai);
  await p.locator("text=הוספת מזון").first().click();
  await p.waitForTimeout(500);
  await p.locator("text=ספרי לי מה אכלת").first().click();
  await p.waitForTimeout(600);
  await p.locator("textarea").first().fill("אכלתי תפוח");
  await p.keyboard.press("Enter");
  await p.waitForTimeout(2500);
  const text = await p.evaluate(() => document.body.innerText);
  await c.close();
  return text;
}

for (const d of DEVICES) {
  console.log(`\n--- ${d.name} ---`);
  let t = await recommend(d, "limit");
  ok("מה כדאי לאכול, במכסה: הודעת המכסה החדשה", t.includes("מתחדשות בחצות") && t.includes("בהודעה אחת, עם כמויות"));
  ok("מה כדאי לאכול, במכסה: בלי מילים טכניות", !TECH.test(t));
  t = await recommend(d, { body: OPTIONS });
  ok("מה כדאי לאכול, אחרי ה-25: הרעיון וההתראה", t.includes("חביתה עם סלט") && t.includes(NOTE));
  t = await recommend(d, "down");
  ok("מה כדאי לאכול, רשת שנופלת: המסך אינו נתקע", !t.includes("חושבת על רעיונות") && /לא עבד|לא הצלחתי/.test(t));
  t = await chat(d, "limit");
  ok("ספרי לי מה אכלת, במכסה: הודעת המכסה החדשה", t.includes("מתחדשות בחצות") && t.includes("לשמור במועדפים"));
  ok("ספרי לי מה אכלת, במכסה: בלי מילים טכניות", !TECH.test(t));
  t = await chat(d, { body: { reply: "רשמתי לך תפוח", done: false, items: [] } });
  ok("ספרי לי מה אכלת, אחרי ה-25: התשובה וההתראה", t.includes("רשמתי לך תפוח") && t.includes(NOTE));
}
await browser.close(); server.close();
console.log(`\nסה"כ: ${pass} עוברים, ${fail} נכשלים`);
process.exit(fail ? 1 : 0);
