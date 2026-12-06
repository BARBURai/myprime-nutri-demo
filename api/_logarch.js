// v9.01: היומן המלא. **יומן השינויים בכרטיס יושב ב-`admin:overrides`, שהשער קורא בכל כניסה,
// ולכן הוא מוגבל ל-20 השורות האחרונות.** מה שיוצא מהן לא נמחק יותר: הוא עובר לרשימה נפרדת,
// `logold:<מייל>`, שהשער לעולם אינו קורא, והמסך מושך אותה רק בלחיצה על "הצגת שורות ישנות".
// הרשימה לפי סדר הזמן, הישנה ראשונה (RPUSH). תקלה בה אינה מכשילה שום שמירה, והשורה פשוט
// אובדת כמו שאבדה עד היום.
export const LOG_KEEP = 20;
export const LOG_OLD = "logold:";

// log: היומן כולו, החדש ראשון, אחרי שנוספו לו השורות החדשות. cmd: פקודה אחת ל-Redis כמערך.
// מחזיר את 20 השורות שנשארות ברשומה.
export async function capLog(cmd, email, log) {
  const list = Array.isArray(log) ? log : [];
  const dropped = list.slice(LOG_KEEP);
  if (dropped.length && email) {
    try { await cmd(["RPUSH", LOG_OLD + email, ...dropped.slice().reverse().map((e) => JSON.stringify(e))]); }
    catch (e) { /* היומן הישן אינו שווה שמירה שנכשלת */ }
  }
  return list.slice(0, LOG_KEEP);
}
