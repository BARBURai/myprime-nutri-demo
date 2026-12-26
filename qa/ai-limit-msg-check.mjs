// הודעת המכסה היומית של הבינה, וההתראה אחרי הפנייה ה-25. v9.52
//
//   node qa/ai-limit-msg-check.mjs
//
// ימימה, 26.12.2026: הגיעה ל-30 במסך "מה כדאי לאכול?" וקיבלה "ודאי שמפתח ה-API מוגדר
// ב-Vercel". רון: "אני לא רוצה שהם יתעצבנו עליי בסיפור הזה של ה-30 ביום."
// הבדיקה מריצה את api/ai.js האמיתי, ומושכת מ-src/App.jsx את מה שהמסכים עושים בתשובה.
import { readFileSync } from "node:fs";

let pass = 0, fail = 0;
const check = (n, c, extra) => { if (c) { pass++; console.log("  ✓ " + n); } else { fail++; console.log("  ✗ " + n + (extra ? "  → " + extra : "")); } };

process.env.ANTHROPIC_API_KEY = "test-key";
process.env.UPSTASH_REDIS_REST_URL = "https://redis.test";
process.env.UPSTASH_REDIS_REST_TOKEN = "t";
const { default: handler, DAY_LIMIT_MSG } = await import("../api/ai.js");

let store;
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.indexOf("https://redis.test") === 0) {
    const [c, k, ...rest] = u.slice("https://redis.test/".length).split("/").map(decodeURIComponent);
    if (c === "GET") return { ok: true, json: async () => ({ result: store[k] ?? null }) };
    if (c === "INCR") { store[k] = (Number(store[k]) || 0) + 1; return { ok: true, json: async () => ({ result: store[k] }) }; }
    if (c === "SET") { if (rest.includes("NX") && store[k] !== undefined) return { ok: true, json: async () => ({ result: null }) }; store[k] = rest[0]; return { ok: true, json: async () => ({ result: "OK" }) }; }
    return { ok: true, json: async () => ({ result: 1 }) };
  }
  return { ok: true, status: 200, json: async () => ({ content: [{ type: "text", text: "{}" }], usage: { input_tokens: 5, output_tokens: 5 } }) };
};
const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
async function call({ had = 0, kind = null } = {}) {
  store = { ["ai:day:a@b.com:" + day]: String(had) };
  const headers = { "x-user-id": "a@b.com" }; if (kind) headers["x-ai-kind"] = kind;
  let out = null, code = 0; const hdrs = {};
  await handler({ method: "POST", headers, body: { messages: [{ role: "user", content: "תפוח" }], model: "m", max_tokens: 10 } },
    { setHeader: (k, v) => { hdrs[k] = v; }, status: (c) => { code = c; return { json: (j) => { out = j; } }; } });
  return { code, out, hdrs };
}

console.log("\nהודעת המכסה\n");
const lim = await call({ had: 30 });
check("ב-30 נחסמת, עם ההודעה החדשה", lim.code === 429 && lim.out.message === DAY_LIMIT_MSG);
for (const w of ["30 הפניות", "מתחדשות בחצות", "חיפוש מזון לפי שם", "ברקוד", "מועדפים ואחרונים", "בהודעה אחת, עם כמויות", "לשמור במועדפים"])
  check(`ההודעה אומרת "${w}"`, DAY_LIMIT_MSG.includes(w));
check("קול המערכת: בלי אמוג'י", !/\p{Extended_Pictographic}/u.test(DAY_LIMIT_MSG));
check("בלי מילים טכניות", !/API|Vercel|קרדיט|Anthropic/.test(DAY_LIMIT_MSG));
check("לא נשאר \"לפעם הבאה\"", !DAY_LIMIT_MSG.includes("לפעם הבאה"));
check("וההודעה הישנה אינה קיימת יותר", !readFileSync("api/ai.js", "utf8").includes("הגעת למכסת ניתוחי ה-AI להיום"));

console.log("\nכמה פניות נשארו\n");
for (const [had, left] of [[0, "29"], [24, "5"], [25, "4"], [29, "0"]]) {
  const r = await call({ had });
  check(`אחרי ${had + 1} פניות נשארו ${left}`, r.code === 200 && r.hdrs["x-ai-left"] === left, JSON.stringify(r.hdrs));
}
const aux = await call({ had: 24, kind: "aux" });
check("פנייה נסתרת אינה מדווחת כמה נשארו", aux.code === 200 && aux.hdrs["x-ai-left"] === undefined);

console.log("\nהאפליקציה\n");
const app = readFileSync("src/App.jsx", "utf8");
check("ההתראה אחרי ה-25 בנוסח שאושר", app.includes('const AI_LEFT_NOTE = "נשארו לך עוד 5 פניות לבינה להיום.\\nטיפ קטן: כשכותבים את כל הארוחה בהודעה אחת, עם כמויות, מספיקה פנייה אחת. וחיפוש, ברקוד ומועדפים לא נספרים בכלל.";'));
check("ההתראה כשנשארו 5", /const AI_LEFT_WARN_AT = 5;/.test(app));
check("שיחת תיעוד האוכל מוסיפה את ההתראה לתשובה", app.includes('(leftNote ? "\\n\\n" + AI_LEFT_NOTE : "")'));
const rec = app.slice(app.indexOf("function RecommendModal("), app.indexOf("function RecommendModal(") + 30000);
check("מה כדאי לאכול: במכסה מוצגת הודעת השרת", rec.includes("if (r.limit) { setLoading(false); setLimitMsg(r.message"));
check("ובודקת את המכסה לפני התקלה", rec.indexOf("if (r.limit)") < rec.indexOf("if (r.error || !r.text)"));
check("מה כדאי לאכול: ההתראה אחרי ה-25", rec.includes("leftNote: r.left === AI_LEFT_WARN_AT"));
const meal = app.slice(app.indexOf("async function aiMealChat("), app.indexOf("async function extractPreferences("));
check("מה כדאי לאכול: רשת שנופלת אינה תוקעת את המסך", meal.includes(".catch(() => null);") && meal.includes("if (!res) return { error: true, text: \"\" };"));

console.log(`\n${pass} עברו, ${fail} נכשלו`);
process.exit(fail ? 1 : 0);
