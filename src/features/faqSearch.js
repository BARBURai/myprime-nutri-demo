// v9.07. חיפוש בשאלות ותשובות. פונקציות טהורות בלבד, בלי React, כדי שהבדיקה תייבא אותן.
// רון: "שזה יהיה חיפוש טוב, שהם כן ימצאו דברים". מחפש בשאלה ובתשובה, מכיר תחיליות
// (ה, ו, ב, ל, מ, ש, כ), רבים (ים, ות), אותיות סופיות, ומילים קרובות.

const FIN = { "ך": "כ", "ם": "מ", "ן": "נ", "ף": "פ", "ץ": "צ" };
export function norm(s) {
  return String(s == null ? "" : s)
    .replace(/[֑-ׇ]/g, "")
    .replace(/[ךםןףץ]/g, (c) => FIN[c])
    .toLowerCase()
    .replace(/[^א-תa-z0-9]+/g, " ")
    .trim();
}

const PRE = ["וכשה", "כשה", "וכש", "ושה", "וה", "וב", "ול", "ומ", "וש", "שה", "שב", "של", "מה", "בה", "לה", "כש", "ש", "ה", "ו", "ב", "ל", "מ", "כ"];
export function variants(w) {
  const out = new Set([w]);
  const add = (x) => {
    if (x.length < 2) return;
    out.add(x);
    for (const suf of ["יות", "ים", "ות"]) if (x.length - suf.length >= 3 && x.endsWith(suf)) out.add(x.slice(0, -suf.length));
  };
  add(w);
  for (const p of PRE) if (w.startsWith(p) && w.length - p.length >= 3) add(w.slice(p.length));
  return [...out];
}

const STOP = new Set(["איך", "מה", "למה", "אני", "את", "של", "זה", "זו", "לא", "יש", "אפשר", "עם", "על", "גם", "כל", "מתי", "כמה", "האם", "שלי", "לי", "או", "אם", "הוא", "היא", "כן", "רק", "עוד", "כדי", "אחרי", "לפני", "צריך", "צריכה", "יודעת", "נכון", "דבר", "משהו"].map(norm));

const SYN = [
  ["משקל", "משקלים", "משקולת", "משקולות", "קילו", "קג"],
  ["קושי", "קשה", "דרגה", "דרגת", "להעלות", "התקדמות", "לשדרג"],
  ["אימון", "אימונים", "כוח", "תרגיל", "תרגילים", "חזרות", "חזרה", "התעמלות"],
  ["קול", "סאונד", "שמע", "שומעת", "רמקול", "ווליום", "עוצמה", "מושתק", "השתקה", "שקט"],
  ["מיקרופון", "דיבור", "הקלטה", "להקליט", "הכתבה", "לדבר"],
  ["צעד", "צעדים", "הליכה", "הולכת", "פדומטר", "שעון"],
  ["ריצה", "רצה", "לרוץ", "ריצות", "ריצת"],
  ["קלוריה", "קלוריות", "קקל", "אנרגיה"],
  ["פחמימה", "פחמימות", "שומן", "שומנים", "מאקרו", "רכיבים", "ערכים"],
  ["להתקין", "התקנה", "מותקנת", "מתקינים", "אייקון", "סמל"],
  ["רענון", "לרענן", "מרעננים", "עדכון", "מתעדכנת", "גרסה", "ישנה", "תקוע", "נתקע"],
  ["מדליה", "מדליות", "גביע", "גביעים", "ארון", "הישגים", "פרס"],
  ["היקף", "היקפים", "מידות", "מותניים", "ירכיים", "סנטימטר"],
  ["ברקוד", "סריקה", "לסרוק", "סרקתי", "אריזה", "תווית", "מוצר"],
  ["למחוק", "מחיקה", "מוחקים", "לערוך", "עריכה", "עורכים", "לתקן", "טעות", "לשנות"],
  ["שכחתי", "להשלים", "אתמול", "פספסתי", "השלמה"],
  ["ארוחה", "ארוחות", "בוקר", "צהריים"],
  ["פעילות", "ספורט", "יוגה", "שחייה", "אופניים", "פילאטיס"],
  ["משימה", "משימות", "יומן", "מעקב"],
  ["מזון", "אוכל", "אכלתי", "מאכל", "להוסיף", "הוספה"],
].map((g) => g.map(norm));

function expand(tok) {
  const vs = variants(tok);
  const alts = new Map();
  vs.forEach((v) => alts.set(v, 1));
  for (const g of SYN) {
    const hit = g.some((m) => {
      const mv = variants(m);
      return vs.some((v) => mv.includes(v) || (v.length >= 4 && mv.some((x) => x.startsWith(v))));
    });
    if (hit) for (const m of g) for (const mv of variants(m)) if (!alts.has(mv) && mv.length >= 3) alts.set(mv, 0.7);
  }
  return alts;
}

function words(text) {
  return norm(text).split(" ").filter(Boolean).map((w) => ({ w, v: variants(w) }));
}

// v9.27: בכותרת של שאלה, השלמה כבר משתי אותיות, כדי ש"מח" ימצא את "מהמחשב". רון: מי שמקלידה
// שתי אותיות ומקבלת "לא נמצא" עלולה להתייאש. בגוף התשובה נשאר שלוש, אחרת כמעט כל תשובה נמצאת.
function matchWord(qv, t, strict, title) {
  if (t.v.includes(qv)) return 2;
  if (qv.length >= (strict ? 4 : title ? 2 : 3) && t.v.some((d) => d.startsWith(qv))) return 1.5;
  return 0;
}

// מחזיר null כשאין מה לחפש, ואחרת רשימה ממוינת של { index, qHits, aHits }.
// qHits ו-aHits הן מילים מנורמלות שנמצאו, לסימון בצהוב.
export function searchFaq(items, raw) {
  const toks = norm(raw).split(" ").filter((t) => t && !STOP.has(t));
  if (!toks.length) return null;
  const exp = toks.map(expand);
  const scored = [];
  items.forEach((f, index) => {
    const tq = words(f.q);
    const ta = words(f.a);
    let total = 0, all = true, any = false;
    const qHits = new Set(), aHits = new Set();
    for (const alts of exp) {
      let best = 0;
      for (const [v, wgt] of alts) {
        for (const t of tq) { const m = matchWord(v, t, wgt < 1, true); if (m) { best = Math.max(best, m * wgt * 3); qHits.add(t.w); } }
        for (const t of ta) { const m = matchWord(v, t, wgt < 1); if (m) { best = Math.max(best, m * wgt); aHits.add(t.w); } }
      }
      if (best) { total += best; any = true; } else all = false;
    }
    if (any) scored.push({ index, total, all, qHits, aHits });
  });
  let res = scored.filter((s) => s.all);
  if (!res.length) res = scored.filter((s) => s.total >= 2);
  res.sort((a, b) => b.total - a.total || a.index - b.index);
  if (res.length) { const top = res[0].total; res = res.filter((r) => r.total >= top * 0.45); }
  return res;
}

// מפרק טקסט לחלקים, וכל חלק שהמילה שלו נמצאה מסומן mark.
export function markParts(text, hits) {
  const s = String(text);
  if (!hits || !hits.size) return [{ t: s, m: false }];
  return s.split(/(\s+)/).filter((p) => p !== "").map((p) => {
    const n = norm(p);
    return { t: p, m: !!n && n.split(" ").some((x) => hits.has(x)) };
  });
}

// שורה קצרה מתוך התשובה סביב המילה הראשונה שנמצאה, למי שנמצאה רק בתשובה.
export function snippet(text, hits) {
  const ws = String(text).replace(/\n/g, " ").split(/\s+/);
  const k = ws.findIndex((w) => norm(w).split(" ").some((x) => hits.has(x)));
  if (k < 0) return "";
  const s = Math.max(0, k - 6), e = Math.min(ws.length, k + 10);
  return (s > 0 ? "…" : "") + ws.slice(s, e).join(" ") + (e < ws.length ? "…" : "");
}
