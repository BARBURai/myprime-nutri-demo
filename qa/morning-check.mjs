// הודעות הבוקר, v9.39. בלי רשת.
//   node qa/morning-check.mjs
import { readFileSync } from "node:fs";
import { MORNING } from "../src/content/morning.js";

let pass = 0, fail = 0;
const check = (name, ok) => { if (ok) { pass++; console.log("  ✓ " + name); } else { fail++; console.log("  ✗ " + name); } };

const keys = Object.keys(MORNING);
const want = [];
for (let w = 1; w <= 10; w++) for (let d = 1; d <= 6; d++) want.push(`${w}-${d}`);
check("60 הודעות, שבוע 1 עד 10, ימים 1 עד 6", keys.length === 60 && want.every((k) => MORNING[k]));
check("אין הודעה לשבת", !keys.some((k) => k.endsWith("-7") || k.endsWith("-0")));
check("בלי מקף ארוך בשום הודעה", !keys.some((k) => /[\u2013\u2014]/.test(MORNING[k])));
check("בלי שאריות של סימוני התיקונים", !keys.some((k) => /⟦|⟧/.test(MORNING[k])));
check("שבוע 1 יום 1 בנוסח שרון אישר", MORNING["1-1"].startsWith("איזה כיף, את יוצאת היום לדרך! 💜") && MORNING["1-1"].endsWith("ענת וצוות מיי פריים"));
check("שבוע 3 יום 4: משפט ה-110 מודגש כולו, לבקשת ענת", MORNING["3-4"].includes("*אם יעד החלבון שיצא לך בחישוב הוא מעל 110 גרם חלבון ליום -*") && MORNING["3-4"].includes("*מספיק שתגיעי עד 110 גרם ליום.*"));
check("תיקון 96 נכנס: פתרון ולא פיתרון", !MORNING["1-2"].includes("פיתרון") && MORNING["1-2"].includes("פתרון"));
check("תיקון 8 נשאר כמו שהיה, לבקשת ענת", /כדאי שתדעי - על התנודות במצבי הרוח/.test(MORNING["5-1"]));

const mm = readFileSync("src/features/MorningMessage.jsx", "utf8");
const cm = readFileSync("src/content/ContentModule.jsx", "utf8");
check("השורה בראש התכנים של היום", /<MorningRow text=\{morningFor\(todayDay\.week, todayDay\.day\)\}[^\n]*\/>\s*\{todayDay\.lessons\.map/.test(cm));
check("הסינון 'הודעות בוקר' בין 'הכל' ל'אימונים'", cm.includes('[["all", "הכל"], ["morning", "הודעות בוקר"], ["workout", "אימונים"]'));
check("כפתור החזרה סוגר את ההודעה קודם", /if \(morning\) \{ setMorning\(""\); return true; \}\s*if \(zoomPage\)/.test(cm));
{ const all = cm.match(/setMorning\(morningFor/g) || [], onOpen = cm.match(/onOpen=\{\(\) => setMorning\(morningFor/g) || [];
  check("בלי קפיצה לבד: ההודעה נפתחת רק בהקשה", all.length === 3 && onOpen.length === 3); }
check("החלון בגודל הטקסט של השיעורים, 18", mm.includes("fontSize: 18, lineHeight: 1.75"));
check("כפתור סגירה בחלון", mm.includes(">סגירה</button>"));

// v9.40: פסקאות וחתימה אחידה. רץ על כל 60 ההודעות.
const { morningLayout } = await import("../src/features/morningLayout.js");
const strip = (t) => t.replace(/[\s*▪️•.]/g, ""); // v9.41: תבליט "•" ו-".2" שהפך ל-"2." אינם שינוי מילים
let allSig = true, sameWords = true, noRuleBeforeSig = true, linksAlone = true, listsAlone = true;
for (const [k, t] of Object.entries(MORNING)) {
  const r = morningLayout(t);
  if (!/^ענת/.test(r.sig)) allSig = false;
  // המילים לא משתנות: אותו טקסט בלי רווחים, כוכביות וקווים.
  if (strip(r.lines.join("") + r.sig) !== strip(t)) { sameWords = false; console.log("    מילים שונות ב-" + k); }
  const last = r.lines.filter((l) => l.trim()).pop() || "";
  if (/^[\s*▪️]+$/.test(last)) noRuleBeforeSig = false;
  for (const l of r.lines) { if (/\S\s+https?:\/\//.test(l) && !/^https?:/.test(l.trim())) { /* קישור בתוך משפט מותר */ } if (/https?:\/\/\S+\s+\S/.test(l) && /^https?:/.test(l.trim())) linksAlone = false; if (/\S\s+🔸/.test(l)) listsAlone = false; }
}
check("כל 60 ההודעות מסתיימות בחתימה \"ענת\" בשורה משלה", allSig);
check("המילים לא השתנו באף הודעה", sameWords);
check("אין קו הפרדה צמוד לחתימה", noRuleBeforeSig);
check("קישור שעמד לבדו נשאר לבדו", linksAlone);
check("פריט רשימה (🔸) לא מתחבר לשורה שלפניו", listsAlone);
{ const r = morningLayout("ואם לא -\nהיום זה יום נפלא.\nשורה שנייה.\n***\n*ענת*"); check("שורה שנשברה באמצע משפט מתחברת, ומשפט שלם לא", r.lines.join("|") === "ואם לא - היום זה יום נפלא.|שורה שנייה." && r.sig === "ענת"); }
{ const r = morningLayout("שיהיה שבוע מוצלח!! ענת"); check("חתימה צמודה לאיחול יורדת לשורה משלה", r.lines.join("|") === "שיהיה שבוע מוצלח!!" && r.sig === "ענת"); }
{ let lead = 0, stars = 0; for (const t of Object.values(MORNING)) for (const l of morningLayout(t).lines) { if (/^\s+\S/.test(l)) lead++; if (/^\*{1,2}\s/.test(l)) stars++; } check("אין רווח בתחילת שורה באף הודעה", lead === 0); check("תבליט \"* \" של וואטסאפ מוצג •", stars === 0); }
{ const { listMark } = await import("../src/features/morningLayout.js"); const r = morningLayout(MORNING["5-1"]).lines; check("\".2\" בשבוע 5 יום 1 מוצג \"2.\"", r.includes("2. כדאי שתדעי - על התנודות במצבי הרוח.")); check("פריט ממוספר ותבליט מזוהים לרשימה", !!listMark("1. א") && !!listMark("• א") && !!listMark("1️⃣ א") && !listMark("10 דקות")); }
check("לפריט ברשימה יש הזחה תלויה", mm.includes('data-morning-li style={{ paddingInlineStart: "1.3em", textIndent: "-1.3em" }}'));
check("החתימה מודגשת", mm.includes('data-morning-sig style={{ fontWeight: 700 }}'));

console.log(`\n${pass} מתוך ${pass + fail} עברו.`);
process.exit(fail ? 1 : 0);
