// ===== הגנה מפני קריסה. v9.32 =====
//
// רון, 18.12.2026: "שאנחנו נוכל לדעת מראש שיש איזושהי בעיה בלי שהיא תדווח לי".
// עד כאן קריסה בזמן ציור המסך השאירה מסך לבן, ואף אחד לא ידע. עכשיו:
// 1. במקום מסך לבן: "משהו השתבש באפליקציה. הנתונים שלך שמורים." וכפתור "טעינה מחדש".
//    קול המערכת, בלי חתימה (סעיף 8). הנוסח אושר: "כן, תבנה בדב עם המייל ובנוסח שהצעת".
// 2. דיווח קצר לשרת (`/api/admin?crash`): גרסה, סוג, השגיאה, שמות הרכיבים, מכשיר והמייל
//    שלה. **שום נתון על מה שמילאה.** לכל היותר 5 דיווחים בפתיחה, ושגיאה זהה פעם אחת.
//
// `mp_qa_crash` במכשיר מפיל את המסך בכוונה, לבדיקות בלבד.

import React from "react";

const MAX_REPORTS = 5;
const sent = new Set();
let count = 0;

function deviceLabel() {
  try {
    const ua = navigator.userAgent || "";
    const sa = (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true;
    const dev = /iphone|ipod/i.test(ua) ? "iphone" : /ipad/i.test(ua) ? "ipad" : /android/i.test(ua) ? "android" : "desktop";
    const br = /SamsungBrowser/i.test(ua) ? "samsung" : /CriOS|Chrome/i.test(ua) ? "chrome" : /Firefox|FxiOS/i.test(ua) ? "firefox" : /Safari/i.test(ua) ? "safari" : "other";
    return `${dev} · ${br} · ${sa ? "installed" : "browser"}`;
  } catch (e) { return ""; }
}

export function reportCrash(kind, err, where, version) {
  try {
    const msg = String((err && (err.message || err.reason)) || err || "").slice(0, 300);
    if (!msg) return false;
    const key = kind + "|" + msg;
    if (sent.has(key) || count >= MAX_REPORTS) return false;
    sent.add(key);
    count++;
    let email = "";
    try { email = localStorage.getItem("myprime_access_email") || ""; } catch (e) {}
    const body = JSON.stringify({
      kind, msg, v: version || "",
      stack: String((err && err.stack) || "").slice(0, 600),
      where: String(where || "").slice(0, 120),
      dev: deviceLabel(), email,
    });
    const url = "/api/admin?crash";
    if (navigator.sendBeacon && navigator.sendBeacon(url, new Blob([body], { type: "application/json" }))) return true;
    fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body, keepalive: true }).catch(() => {});
    return true;
  } catch (e) { return false; }
}

// שלושת שמות הרכיבים הראשונים מהקריסה, כדי לדעת באיזה מסך זה קרה.
const whereOf = (componentStack) => String(componentStack || "")
  .split("\n").map((l) => (l.trim().match(/^at ([A-Z][\w$]*)/) || l.trim().match(/^([A-Z][\w$]*)@/) || [])[1])
  .filter(Boolean).slice(0, 3).join(" < ");

export function installCrashListeners(version) {
  if (typeof window === "undefined") return;
  // רק שגיאות קוד. שגיאה של קובץ שלא נטען מטופלת ב-index.html (v8.43).
  window.addEventListener("error", (e) => {
    if (e && e.target && e.target !== window) return;
    reportCrash("error", (e && e.error) || (e && e.message), "", version);
  });
  window.addEventListener("unhandledrejection", (e) => {
    reportCrash("promise", e && e.reason, "", version);
  });
}

function QaBomb() {
  let on = false;
  try { on = localStorage.getItem("mp_qa_crash") === "1"; } catch (e) {}
  if (on) throw new Error("qa crash");
  return null;
}

export class CrashBoundary extends React.Component {
  constructor(p) { super(p); this.state = { crashed: false }; }
  static getDerivedStateFromError() { return { crashed: true }; }
  componentDidCatch(err, info) { reportCrash("render", err, whereOf(info && info.componentStack), this.props.version); }
  render() {
    if (!this.state.crashed) return <>{this.props.children}<QaBomb /></>;
    return (
      <div data-crash-screen dir="rtl" style={{ minHeight: "100vh", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: 28, textAlign: "center", fontFamily: "system-ui, -apple-system, Segoe UI, Arial, sans-serif", background: "#fff", color: "#3A2B30" }}>
        <div style={{ fontSize: 20, fontWeight: 700, lineHeight: 1.5 }}>משהו השתבש באפליקציה.</div>
        <div style={{ fontSize: 17, lineHeight: 1.6, marginTop: 6 }}>הנתונים שלך שמורים.</div>
        <button onClick={() => { try { location.reload(); } catch (e) {} }} style={{ marginTop: 22, border: "none", borderRadius: 14, background: "#D45D79", color: "#fff", fontSize: 18, fontWeight: 700, padding: "14px 34px", cursor: "pointer" }}>טעינה מחדש</button>
      </div>
    );
  }
}
