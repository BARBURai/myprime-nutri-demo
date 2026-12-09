// מונים של מסלולי ההמשך, שלב 5. v9.12
//
// רון, 07.12.2026: "תספור נשים כמובן", ובלי שורות ביומן של הכרטיס. המונים נצרכים בלשונית
// שנייה של קובץ המנויות בדשבורד, שמושך אותם כל שעה עם `REPORT_KEY`.
//
// **כל אישה נספרת פעם אחת ביום לכל פעולה:** קבוצה ב-Redis לכל יום ולכל פעולה, והמספר הוא
// כמה כתובות בה. הכתובות עצמן אינן יוצאות מהשרת, והתשובה היא מספרים בלבד.


export const CONT_EVS = ["card", "open_auto", "open_card", "open_push", "open_end", "half", "monthly", "wa"];
export const CONT_SINCE = "cont:ev:since";
export const CONT_TTL = 70 * 86400;
export const CONT_DAYS = 60;
const setKey = (day, ev) => `cont:ev:${day}:${ev}`;
// v9.22: רשימה מצטברת לכל פעולה, בלי תפוגה, כדי לספור נשים שונות "מאז ההתחלה" גם אחרי
// שהרשימות היומיות נמחקות ב-70 יום. רק מיילים, ושום דבר מהם אינו יוצא מהשרת.
const allKey = (ev) => `cont:ev:all:${ev}`;
const OPEN_EVS = ["open_auto", "open_card", "open_push", "open_end"];
// `addDaysYmd` של `_product.js` מוסיף בלבד, ולכן צעד אחורה משלנו.
const backDays = (ymd, n) => { const d = new Date(`${ymd}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };

export function validEv(body) {
  let b = body;
  if (typeof b === "string") { try { b = JSON.parse(b); } catch (e) { b = null; } }
  if (!b || typeof b !== "object") return null;
  const email = String(b.email || "").trim().toLowerCase();
  const ev = String(b.ev || "");
  if (!CONT_EVS.includes(ev)) return null;
  if (email.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  return { email, ev };
}

// pipe(cmds) -> מערך של { result } כמו ה-pipeline של Upstash.
export async function recordEv(pipe, { email, ev }, day) {
  const k = setKey(day, ev);
  await pipe([["SADD", k, email], ["EXPIRE", k, CONT_TTL], ["SADD", allKey(ev), email], ["SETNX", CONT_SINCE, day]]);
}

// 60 ימים אחורה כולל היום, הישן ראשון. יום לפני תחילת הספירה: null ולא 0.
export async function contStats(pipe, today, days = CONT_DAYS) {
  const list = [];
  for (let i = days - 1; i >= 0; i--) list.push(backDays(today, i));
  const cmds = [["GET", CONT_SINCE]];
  for (const d of list) for (const ev of CONT_EVS) cmds.push(["SCARD", setKey(d, ev)]);
  const out = await pipe(cmds);
  if (!Array.isArray(out) || out.length !== cmds.length || out.some((x) => !x || x.error)) throw new Error("read_failed");
  const since = out[0].result || null;
  let i = 1;
  const rows = list.map((day) => {
    const n = {};
    for (const ev of CONT_EVS) n[ev] = Number(out[i++].result) || 0;
    const measured = since && day >= since;
    const v = (x) => (measured ? x : null);
    return {
      day,
      cardShown: v(n.card),
      offerOpened: { auto: v(n.open_auto), card: v(n.open_card), push: v(n.open_push), afterEnd: v(n.open_end) },
      clickHalf: v(n.half),
      clickMonthly: v(n.monthly),
      clickWa: v(n.wa),
    };
  });
  // v9.22, בקשת הדשבורד באישור רון: נשים שונות. לכל יום `opened` (כל דרך יחד), ולשלושה חלונות
  // (7 ימים כולל היום, 30, ומאז ההתחלה) כל אישה פעם אחת. הכתובות נקראות כאן ונספרות, ורק המספר יוצא.
  const all70 = [];
  for (let k = 69; k >= 0; k--) all70.push(backDays(today, k));
  const uni = (dayList, evs, withAll) => {
    const keys = [];
    for (const d of dayList) for (const ev of evs) keys.push(setKey(d, ev));
    if (withAll) for (const ev of evs) keys.push(allKey(ev));
    return ["SUNION", ...keys];
  };
  const wins = { "7": all70.slice(-7), "30": all70.slice(-30), all: all70 };
  const fields = [["cardShown", ["card"]], ["opened", OPEN_EVS], ["auto", ["open_auto"]], ["card", ["open_card"]], ["push", ["open_push"]], ["afterEnd", ["open_end"]], ["clickHalf", ["half"]], ["clickMonthly", ["monthly"]], ["clickWa", ["wa"]]];
  const cmds2 = rows.map((r) => uni([r.day], OPEN_EVS, false));
  for (const w of Object.keys(wins)) for (const [, evs] of fields) cmds2.push(uni(wins[w], evs, w === "all"));
  const out2 = await pipe(cmds2);
  if (!Array.isArray(out2) || out2.length !== cmds2.length || out2.some((x) => !x || x.error || !Array.isArray(x.result))) throw new Error("read_failed");
  let j = 0;
  rows.forEach((r) => { const n = out2[j++].result.length; r.opened = since && r.day >= since ? n : null; });
  const windows = {};
  for (const w of Object.keys(wins)) {
    const n = {};
    for (const [f] of fields) n[f] = out2[j++].result.length;
    windows[w] = { cardShown: n.cardShown, opened: n.opened, offerOpened: { auto: n.auto, card: n.card, push: n.push, afterEnd: n.afterEnd }, clickHalf: n.clickHalf, clickMonthly: n.clickMonthly, clickWa: n.clickWa };
  }
  return { ok: true, today, since, unit: "women", days: rows, windows };
}

// v9.23, בקשת הדשבורד באישור רון: המכנה לערך לקוח מהמנויות. נשים שיום 70 בתוכנית שלהן נפל
// בכל יום. **מאותה רשימה של מסך הניהול**, ולכן `start` כבר מוזז בהקפאה. סמארט (סולו 10) ו-360
// (בלי סולו) בלבד, באפליקציה החדשה. בחוץ: מי שביטלה או סומנה "ביטול בתהליך" (אין לנו תאריך
// ביטול, ולכן כל מי שביטלה יוצאת), מי שבהקפאה עכשיו, וקונת Glow לבדו. רק מספרים יוצאים.
const YMD = /^\d{4}-\d{2}-\d{2}$/;
const plusDays = (ymd, n) => { const d = new Date(`${ymd}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export function day70List(women) {
  const out = [];
  for (const w of women || []) {
    if (!w || !w.newApp || !YMD.test(String(w.start || ""))) continue;
    const st = w.state || {};
    if (w.cancelled || st.reason === "cancelled" || w.blocked || w.frozen || st.product === "glow") continue;
    const solo = Number(w.solo) || 0;
    const track = solo === 10 ? "smart" : solo === 0 ? "360" : "";
    if (!track) continue;
    out.push({ d70: plusDays(String(w.start), 69), track });
  }
  return out;
}
export function day70Counts(list, from, to) {
  const n = { reachedDay70: 0, reachedDay70Smart: 0, reachedDay70_360: 0 };
  for (const x of list) {
    if (x.d70 > to || (from && x.d70 < from)) continue;
    n.reachedDay70++;
    if (x.track === "smart") n.reachedDay70Smart++; else n.reachedDay70_360++;
  }
  return n;
}
// מוסיף לתשובת `contStats` את השדות. `list` הוא null כשהרשימה לא נבנתה, ואז השדות null.
export function addDay70(stats, list) {
  const nul = { reachedDay70: null, reachedDay70Smart: null, reachedDay70_360: null };
  const c = (from, to) => (list ? day70Counts(list, from, to) : nul);
  for (const r of stats.days) Object.assign(r, c(r.day, r.day));
  const t = stats.today;
  Object.assign(stats.windows["7"], c(backDays(t, 6), t));
  Object.assign(stats.windows["30"], c(backDays(t, 29), t));
  Object.assign(stats.windows.all, c(stats.since || backDays(t, 69), t));
  stats.windows.allTime = c("", t);
  return stats;
}
