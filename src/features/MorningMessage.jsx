// ===== הודעת הבוקר באפליקציה. v9.39 =====
//
// רון, 10.12.2026: "משימה חשובה", ההודעות שנשלחו פעם בוואטסאפ כל בוקר. לפי הדמו שאושר:
// שורה "☀️ הודעת הבוקר" בראש רשימת התכנים של היום, ומתחתיה השורה הראשונה של ההודעה.
// הקשה פותחת חלון עם ההודעה המלאה, באותו גודל טקסט של השיעורים, וכפתור "סגירה".
// בלי קפיצה לבד, ובלי שינוי בהתראה של 07:00. בשבת אין הודעה.
// ב"תוכנית מיי פריים" יש סינון "הודעות בוקר", שורה לכל יום בשבוע שנבחר.

import React from "react";
import { MORNING } from "../content/morning.js";
import { morningLayout, isRuleLine, listMark } from "./morningLayout.js";

export const morningFor = (week, day) => MORNING[`${week}-${day}`] || "";

const clean = (l) => l.replace(/[*▪️]/g, "").trim();
// השורה הראשונה שיש בה לפחות ארבע מילים, כדי שהתקציר לא יהיה "בוקר אור🦋" בלבד.
export function morningSummary(text) {
  const ls = String(text || "").split("\n").map(clean).filter(Boolean);
  return ls.find((l) => (l.match(/[א-ת"']+/g) || []).length >= 4) || ls[0] || "";
}

const LINK = /(https?:\/\/[^\s]+|www\.[^\s]+)/g;

function Line({ text, color }) {
  const parts = [];
  text.split(/(\*[^*\n]+\*)/g).forEach((seg, i) => {
    const bold = /^\*[^*\n]+\*$/.test(seg);
    // כוכבית בודדת בלי זוג (שלוש הודעות בגיליון של ענת, למשל "**ומזכירה") לא מוצגת.
    const raw = (bold ? seg.slice(1, -1) : seg).replace(/\*/g, "");
    raw.split(LINK).forEach((p, j) => {
      if (!p) return;
      const k = `${i}-${j}`;
      if (/^(https?:\/\/|www\.)/.test(p)) {
        parts.push(<a key={k} href={p.startsWith("http") ? p : "https://" + p} target="_blank" rel="noopener noreferrer" style={{ color, wordBreak: "break-all", fontWeight: bold ? 700 : 400 }}>{p}</a>);
      } else parts.push(bold ? <b key={k}>{p}</b> : <React.Fragment key={k}>{p}</React.Fragment>);
    });
  });
  return <>{parts}</>;
}

export function MorningBody({ text, C }) {
  // v9.40: פסקאות במקום שורות שנשברו באמצע משפט, וחתימה אחידה בסוף. ראה morningLayout.js.
  const { lines, sig } = morningLayout(text);
  const out = [];
  let lastRule = false;
  lines.forEach((l, i) => {
    if (isRuleLine(l)) { if (!lastRule) out.push(<hr key={i} style={{ border: "none", borderTop: `1px solid ${C.line}`, margin: "14px 0" }} />); lastRule = true; return; }
    lastRule = false;
    out.push(l.trim() === "" ? <div key={i} style={{ height: 12 }} /> : (listMark(l) ? <div key={i} data-morning-li style={{ paddingInlineStart: "1.3em", textIndent: "-1.3em" }}><Line text={l} color={C.brandD} /></div> : <div key={i}><Line text={l} color={C.brandD} /></div>));
  });
  if (sig) out.push(<div key="sig" data-morning-sig style={{ fontWeight: 700 }}>{sig}</div>);
  return <div data-morning-body style={{ fontSize: 18, lineHeight: 1.75, color: C.ink, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{out}</div>;
}

export function MorningRow({ text, C, font, onOpen, label = "הודעת הבוקר" }) {
  if (!text) return null;
  return (
    <div data-morning-row role="button" onClick={onOpen} style={{ display: "flex", alignItems: "center", gap: 12, border: `1px solid ${C.line}`, background: C.panel, borderRadius: 14, padding: "12px 14px", marginBottom: 10, cursor: "pointer", fontFamily: font }}>
      <div style={{ fontSize: 24, flexShrink: 0 }}>☀️</div>
      <div style={{ minWidth: 0, flex: 1, textAlign: "right" }}>
        <div style={{ fontSize: 17, fontWeight: 700, color: C.ink }}>{label}</div>
        <div style={{ fontSize: 15, color: C.sub, marginTop: 2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{morningSummary(text)}</div>
      </div>
    </div>
  );
}

export function MorningSheet({ text, C, font, onClose }) {
  if (!text) return null;
  return (
    <div data-morning-sheet onClick={onClose} style={{ position: "absolute", inset: 0, zIndex: 80, background: "rgba(58,43,48,0.45)", display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: C.panel, width: "100%", maxWidth: 430, maxHeight: "88%", borderRadius: "18px 18px 0 0", display: "flex", flexDirection: "column", fontFamily: font }}>
        <div style={{ padding: "16px 18px 10px", fontSize: 19, fontWeight: 800, color: C.brandD, borderBottom: `1px solid ${C.line}` }}>☀️ הודעת הבוקר</div>
        <div style={{ overflowY: "auto", padding: "14px 18px", flex: 1, textAlign: "right" }}><MorningBody text={text} C={C} /></div>
        <div style={{ padding: "10px 18px max(14px, env(safe-area-inset-bottom))", borderTop: `1px solid ${C.line}` }}>
          <button onClick={onClose} style={{ width: "100%", border: "none", borderRadius: 12, background: C.brand, color: "#fff", fontFamily: font, fontSize: 17, fontWeight: 700, padding: "13px 0", cursor: "pointer" }}>סגירה</button>
        </div>
      </div>
    </div>
  );
}
