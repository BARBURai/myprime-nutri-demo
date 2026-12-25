// v9.50: הפניות שנענו דרך פינג, ללשונית "פניות" בכרטיס במסך הניהול.
// צ'אט התמיכה כותב לכל אישה רשימה `ping:hist:<טלפון>` (972...), RPUSH, ובכל איבר JSON:
// { id, at, q, sentAt, a, ch }. כאן קריאה בלבד.
// **הטקסטים נכתבו על ידי לקוחות ויכולים להכיל פרטים רפואיים:** לא נכתבים ללוג, ולא
// עוברים בשום תשובה אחרת. המסך מציג אותם כטקסט בלבד (esc), לעולם לא כ-HTML.

export const PING_HIST = "ping:hist:";
export const PING_MAX = 200;        // כמה פניות אחרונות מוחזרות
const FIELD_MAX = 20000;            // תקרה לכל שדה, כדי שאיבר פגום לא יפיל את המסך

// הטלפון כמו עמודת ID בגיליון: ספרות בלבד, ו-0 בהתחלה הופך ל-972.
export function pingPhone(raw) {
  let d = String(raw == null ? "" : raw).replace(/\D/g, "");
  if (/^0\d{8,9}$/.test(d)) d = "972" + d.slice(1);
  return /^\d{9,15}$/.test(d) ? d : "";
}

const str = (v) => (v == null ? "" : String(v)).slice(0, FIELD_MAX);

export function cleanPing(o) {
  if (!o || typeof o !== "object") return null;
  const p = { id: str(o.id), at: str(o.at), q: str(o.q), sentAt: str(o.sentAt), a: str(o.a), ch: str(o.ch) };
  return p.q || p.a ? p : null;
}

export async function readPings(phoneRaw, RU, RT, post) {
  const ph = pingPhone(phoneRaw);
  if (!ph) return { ok: true, pings: [], nophone: true };
  if (!RU || !RT) return { ok: false, error: "no_store" };
  const call = post || (async (cmd) => {
    const r = await fetch(RU, {
      method: "POST",
      headers: { Authorization: `Bearer ${RT}`, "content-type": "application/json" },
      body: JSON.stringify(cmd),
    });
    const j = await r.json();
    if (!r.ok || (j && j.error)) throw new Error("redis");
    return j.result;
  });
  try {
    const raw = await call(["LRANGE", PING_HIST + ph, String(-PING_MAX), "-1"]);
    if (!Array.isArray(raw)) throw new Error("bad");
    const list = raw
      .map((x) => { try { return cleanPing(JSON.parse(x)); } catch (e) { return null; } })
      .filter(Boolean)
      .reverse();
    return { ok: true, pings: list };
  } catch (e) {
    return { ok: false, error: "pings_failed" };
  }
}
