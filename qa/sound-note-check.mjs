#!/usr/bin/env node
// ההנחיה על הקול בסרטונים. בלי רשת.
//
//   node qa/sound-note-check.mjs
//
// **הסרטון נפתח מושתק, וזה הדפדפן ולא אנחנו.** שתי משתתפות עם סמסונג דיווחו
// שהן לא מוצאות את הכפתור, ורון ביקש שההנחיה תהיה מפורשת: על מה מקישים ובאיזה
// סדר. ההדרכה מוצגת פעם אחת ביום הראשון, ולכן השורה מתחת לנגן היא העיקר.

import { readFileSync, existsSync } from "node:fs";
const app = readFileSync(new URL("../src/App.jsx", import.meta.url), "utf8");
const content = readFileSync(new URL("../src/content/ContentModule.jsx", import.meta.url), "utf8");

let pass = 0, fail = 0;
const check = (n, c, extra) => { if (c) { pass++; console.log("  ✓ " + n); } else { fail++; console.log("  ✗ " + n + (extra ? "  → " + extra : "")); } };

console.log("\nהשורה שמתחת לכל סרטון, וזו החשובה\n");
check("קיימת", content.includes("אין קול?"));
check("אומרת להקיש על הסרטון", /הקישי פעם אחת על הסרטון/.test(content));
check("ואז על סמל הרמקול", /VolumeX size=\{15\}/.test(content) && /import \{ Play, Maximize2, VolumeX,/.test(content));
// v9.28: פס הקול יורד מהנגן בבאני, ולכן גם מההנחיה. ונוספה הסיבה הראשונה: עוצמת הקול בטלפון.
check("אומרת קודם להגביר בכפתורי הטלפון", content.includes("הגבירי בכפתורי הקול שבצד הטלפון. אם עדיין שקט"));
check("ואינה מזכירה יותר את בורר הקול", !/בורר הקול/.test(content));
// היא יושבת מתחת לשורת "לחצי לצפייה", כלומר צמוד לנגן ולא בתחתית העמוד.
check("מיד אחרי שורת ההפעלה", content.indexOf("הגדלת המסך") < content.indexOf("אין קול?"));
check("ולפני הנגן עצמו", content.indexOf("אין קול?") < content.indexOf('title="סרטון"'));

console.log("\nההדרכה\n");
const both = ["ONBOARD_SLIDES", "CATCHUP_GUIDE"];
for (const key of both) {
  const a = app.indexOf(`const ${key} = [`);
  const blk = app.slice(a, app.indexOf("\n];", a));
  check(`${key}: יש שקופית קול, בתמונה בלי הפס`, blk.includes("/pdf/onboard-sound-2.jpg"));
  check(`${key}: שתי הסיבות, בנוסח שרון אישר (v9.28)`,
    blk.includes("יש שתי סיבות אפשריות:\\n1. עוצמת הקול בטלפון נמוכה מדי. מגבירים בכפתורי הקול שבצד הטלפון. במחשב, מגבירים את עוצמת הקול של המחשב.\\n2. הסרטון מושתק. מקישים פעם אחת על הסרטון, ואז פעם אחת על סמל הרמקול, והקול חוזר"));
  check(`${key}: בלי בורר הקול`, !blk.includes("בורר הקול"));
  // **המשפט "לפעמים הסרטון נפתח בלי קול" ירד.** רון: בהדרכה הוא דוחף את ההנחיה
  // עצמה מתחת לקצה המסך, והיא נשארת עם משפט שלא אומר לה מה לעשות.
  check(`${key}: בלי משפט הפתיחה שנפסל`, !blk.includes("לפעמים הסרטון נפתח בלי קול"));
  // **הנוסח הישן היה שגוי ולא רק חסר.** "לשלוט בעוצמת הקול לפי מה שנוח לך"
  // מנוסח כאילו הקול עובד והיא רק מכווננת אותו, ובפועל הוא סגור.
  check(`${key}: הנוסח הישן ירד`, !blk.includes("לשלוט בעוצמת הקול"));
  check(`${key}: שקופית הקול לפני זו של הגדלת המסך`,
    blk.indexOf("/pdf/onboard-sound-2.jpg") < blk.indexOf("/pdf/onboard-9.jpg"));
}

console.log("\nריווח השורות בהדרכה\n");
// רון: "הם יורדים מתחת לפולד ואז היא לא קוראת את הכל". שורה שלמה ריקה בין שורה
// לשורה דחפה את סוף הטקסט אל מחוץ למסך, והיא ראתה רק את המשפט הראשון.
check("צומצם בשתי ההדרכות", (app.match(/lineHeight: 1\.5, margin: 0/g) || []).length >= 2 && !/lineHeight: 1\.75, margin: 0 \}\}>\{s\.text\}/.test(app));

console.log("\nהדגשה, והמקום שנפתח לטקסט\n");
// רון: "תדגיש את הטקסט שאומר לשינוי עוצמת הקול, להגדיל את הסרטון למסך מלא,
// מסך הסרטונים". הביטוי יושב בשדה נפרד ולא בתוך המחרוזת, כמו בשאלות ותשובות.
for (const phrase of ["להגדיל את הסרטון למסך מלא", "מסך הסרטונים"])
  check(`מודגש בשתי ההדרכות: ${phrase}`, (app.match(new RegExp(`b: "${phrase}"`, "g")) || []).length === 2);
check("שתי הסיבות מודגשות בשתי ההדרכות ובשאלות ותשובות", (app.match(/"1\. עוצמת הקול בטלפון נמוכה מדי\.", "2\. הסרטון מושתק\."\]/g) || []).length === 3);
check("והרינדור מדגיש אותו", (app.match(/withBold\(s\.text, s\.b\)/g) || []).length === 2);
// **החלונית נמתחה למטה.** רון ראה שורה אחת יורדת מתחת לקצה המסך, ונמדד בדפדפן
// בגובה 640 ובגובה 580: לפני השינוי שלוש שקופיות נחתכו, ואחריו כולן נכנסות.
check("החלונית תופסת כמעט את כל הגובה", (app.match(/maxHeight: "98%"/g) || []).length === 2);
check("והשוליים סביבה צומצמו", (app.match(/justifyContent: "center", padding: 8, zIndex: 48/g) || []).length === 2);

console.log("\nובשאלות ותשובות\n");
check("יש שאלה על הקול", /q: "אין קול בסרטון, מה עושים\?"/.test(app));
check("ובאותו ניסוח", app.includes('q: "אין קול בסרטון, מה עושים?", a: "יש שתי סיבות אפשריות:\\n1. עוצמת הקול בטלפון נמוכה מדי.'));

console.log("\nהתמונה\n");
check("הקובץ קיים", existsSync(new URL("../public/pdf/onboard-sound-2.jpg", import.meta.url)));

console.log("\n" + pass + " מתוך " + (pass + fail) + " עברו.");
process.exit(fail ? 1 : 0);
