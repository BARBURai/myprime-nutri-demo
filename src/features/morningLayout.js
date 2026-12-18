// ===== סידור הודעת הבוקר לתצוגה. v9.40 =====
//
// רון, 18.12.2026: "הסגירה היא לא תמיד את הסגירה... יש קפיצות של שורות". ענת כתבה לוואטסאפ,
// שברה שורות באמצע משפט, וסיימה כל הודעה אחרת. המילים לא משתנות, רק התצוגה:
// 1. שורות שנשברו באמצע משפט מתחברות לפסקה.
// 2. סיום אחיד: האיחול האחרון, ומתחתיו החתימה בשורה משלה, בלי קו הפרדה צמוד אליה.
// פונקציה טהורה, כדי ש-qa/morning-check.mjs תריץ אותה על כל 60 ההודעות.

export const isRuleLine = (l) => { const s = String(l).trim(); return !!s && /^[\*▪️\s]+$/.test(s); };
const isLink = (l) => /^(https?:\/\/|www\.)/.test(l.trim());
// שורה שפותחת פריט ברשימה, ולכן לא מתחברת לקודמת.
const LIST_START = /^[\s*]*(🔸|🔹|⬅️|➡️|▪️|✅|✔️|👈|💡|❗|•|-\s|\d+[.)]\s|[א-ט][.)]\s)/u;
// סוף משפט: נקודה, סימן קריאה או שאלה, נקודתיים, סוגר, או אימוג'י.
const ENDS = /([.!?:;)\]"״׳'…]|\p{Extended_Pictographic}[\u{FE0F}\u{1F3FB}-\u{1F3FF}\u200D\p{Extended_Pictographic}]*)\s*$/u;

const bare = (l) => l.replace(/\*/g, "").trim();
const SIG = /^(.*?)\s*\**\s*(ענת(?:\s*וצוות מיי פריים)?)\s*\**\s*([\p{Extended_Pictographic}\u{FE0F}\u{1F3FB}-\u{1F3FF}\u200D\s]*)$/u;

// v9.41: ענת סימנה תבליט בוואטסאפ ב"* " או "** " בתחילת שורה. הכוכביות נמחקו בתצוגה והשאירו
// רווח בתחילת השורה. עכשיו הן תבליט "•". ו".2" (שבוע 5 יום 1) מוצג "2.".
const tidy = (l) => l.replace(/^\s+(?=\S)/, "").replace(/^\*{1,2}\s+(?=\S)/, "• ").replace(/^\.(\d+)\s/, "$1. ");
// שורה שהיא פריט ממוספר או תבליט מקבלת הזחה תלויה, כדי שההמשך שלה יתיישר אחרי המספר.
export const listMark = (l) => { const m = String(l).match(/^(\d+[.)]|\d\uFE0F?\u20E3\.?|•|🔸|🔹)\s*/u); return m ? m[0] : ""; };

export function morningLayout(text) {
  let lines = String(text || "").replace(/\r/g, "").split("\n").map(tidy);
  // החתימה: השורה האחרונה שאינה ריקה, אם היא נגמרת ב"ענת".
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  let sig = "";
  const last = lines.length ? bare(lines[lines.length - 1]) : "";
  const m = last.match(SIG);
  if (m) {
    lines.pop();
    sig = (m[2] + (m[3].trim() ? " " + m[3].trim() : "")).trim();
    if (m[1].trim()) lines.push(m[1].trim());
    // בלי שורות ריקות וקווי הפרדה בין האיחול לחתימה.
    while (lines.length && (!lines[lines.length - 1].trim() || isRuleLine(lines[lines.length - 1]))) lines.pop();
  }
  // חיבור שורות שנשברו באמצע משפט.
  const out = [];
  for (const raw of lines) {
    const l = raw.replace(/\s+$/, "");
    const prev = out[out.length - 1];
    const canJoin = prev != null && prev.trim() && !isRuleLine(prev) && !isLink(prev)
      && l.trim() && !isRuleLine(l) && !isLink(l) && !LIST_START.test(l) && !ENDS.test(bare(prev));
    if (canJoin) out[out.length - 1] = prev.replace(/\s+$/, "") + " " + l.trim();
    else out.push(l);
  }
  return { lines: out, sig };
}
