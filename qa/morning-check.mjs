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

console.log(`\n${pass} מתוך ${pass + fail} עברו.`);
process.exit(fail ? 1 : 0);
