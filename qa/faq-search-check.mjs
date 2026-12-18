// v9.07: החיפוש בשאלות ותשובות. מייבא את המודול האמיתי ומריץ אותו על השאלות האמיתיות מ-src/App.jsx.
import fs from "node:fs";
import { searchFaq, markParts, snippet, norm } from "../src/features/faqSearch.js";
const src = fs.readFileSync(new URL("../src/App.jsx", import.meta.url), "utf8");
const a0 = src.indexOf("const FAQ_ITEMS = ["), a1 = src.indexOf("\n];", a0) + 3;
let FAQ; eval(src.slice(a0, a1).replace("const FAQ_ITEMS", "FAQ"));
const cal = src.match(/\{ key: "cal", when:[^\n]*\}/)[0]; const T = eval("(" + cal + ")");
const ALL = [...FAQ, { q: T.title, a: T.text }];
let pass = 0, fail = 0;
const check = (name, ok) => { ok ? pass++ : fail++; console.log((ok ? "  ✓ " : "  ✗ ") + name); };
const top = (q) => { const r = searchFaq(ALL, q); return r && r.length ? ALL[r[0].index].q : null; };
const has = (q, start) => { const r = searchFaq(ALL, q) || []; return r.some((x) => ALL[x.index].q.startsWith(start)); };
check("השאלה של ענת קיימת", FAQ.some((f) => f.q === "איך אני יודעת מתי נכון להעלות דרגת קושי באימונים?"));
check("ענת אחרי השאלה על ריצה", FAQ.findIndex((f) => f.q.startsWith("איך אני יודעת מתי נכון")) === FAQ.findIndex((f) => f.q.startsWith("אני רצה")) + 1);
check("שורת ההפניה בלי 'בקבוצה'", !src.includes("אפשר לשלוח אותה בקבוצה") && src.includes("אפשר לכתוב לנו בבועת ההערות או {waLink} ולקבל מענה."));
check("נוסח 'לא נמצאה'", src.includes("לא נמצאה שאלה מתאימה. אפשר לכתוב לנו בבועת ההערות או {waLink}."));
check("placeholder", src.includes('placeholder="חיפוש שאלה או נושא"'));
check("ריק אינו חיפוש", searchFaq(ALL, "   ") === null && searchFaq(ALL, "איך מה") === null);
const cases = [["משקלים","איך אני יודעת מתי נכון"],["להעלות דרגה","איך אני יודעת מתי נכון"],["אין קול","אין קול בסרטון"],["הסרטון שקט","אין קול בסרטון"],["ברקוד","הערכים של המוצר"],["שכחתי","שכחתי להזין"],["מדליות","מה זה המדליות"],["גביע","מה זה המדליות"],["להתקין","איך מתקינים"],["ריצה","אני רצה"],["מחיקה","איך עורכים או מוחקים"],["מיקרופון","המיקרופון לא עובד"],["היקפים","אפשר להזין באפליקציה היקפים"],["עדכון","האפליקציה נראית ישנה"],["צעדים","איך אני יודעת כמה צעדים"],["טלוויזיה","אפשר לצפות באימונים בטלוויזיה"],["מחשב","אפשר להשתמש באפליקציה גם מהמחשב"],["סמסונג","אפשר לצפות באימונים בטלוויזיה"],["אימון","איך אני יודעת מתי נכון"],["מח","אפשר להשתמש באפליקציה גם מהמחשב"],["טלו","אפשר לצפות באימונים בטלוויזיה"]];
// v9.26: מאז שנוספה השאלה על טלוויזיה, "אימון" מוצא גם אותה ("באימונים" בכותרת). השאלה על דרגת הקושי חייבת להישאר בשתיים הראשונות.
{ const r = searchFaq(ALL, "אימון") || []; check(`"אימון" מחזיר את "איך אני יודעת מתי נכון..." בשתיים הראשונות`, r.slice(0, 2).some((x) => ALL[x.index].q.startsWith("איך אני יודעת מתי נכון"))); }
for (const [q, s] of cases) check(`"${q}" מחזיר ראשונה את "${s}..."`, (top(q) || "").startsWith(s));
check("'פילאטיס' מוצא פעילות גופנית", has("פילאטיס", "אפשר להזין פעילות גופנית"));
check("'חלבון' מוצא את שתי שאלות החלבון", has("חלבון", "למה אני לא ממלאת את החלבון") && has("חלבון", "למה אני לא רואה כמה חלבון"));
check("'מתכון' ריק", (searchFaq(ALL, "מתכון") || []).length === 0);
check("אותיות סופיות", norm("משקלים") === "משקלימ");
const r = searchFaq(ALL, "משקלים")[0];
check("סימון בתשובה", markParts("עם משקלים גבוהים", r.aHits).some((p) => p.m && p.t === "משקלים"));
check("קטע מהתשובה", snippet(ALL[r.index].a, r.aHits).includes("משקל"));
console.log(`\n${pass} מתוך ${pass + fail} עברו.`); process.exit(fail ? 1 : 0);
