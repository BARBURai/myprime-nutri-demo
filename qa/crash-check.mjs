// דיווח קריסות, v9.32. בלי רשת: Redis בזיכרון ומייל מדומה.
//   node qa/crash-check.mjs
import { readFileSync } from "node:fs";
import { validCrash, recordCrash, crashSummary, isNoise, SAME_WOMEN, HOUR_WOMEN, RL_MAX, CNT } from "../api/_crash.js";

let pass = 0, fail = 0;
const check = (name, ok) => { if (ok) { pass++; console.log("  ✓ " + name); } else { fail++; console.log("  ✗ " + name); } };

function memRedis() {
  const kv = new Map();
  const set = (k) => { if (!kv.has(k)) kv.set(k, new Set()); return kv.get(k); };
  const run = (c) => {
    const [op, k, ...a] = c;
    switch (op) {
      case "INCR": { const n = (Number(kv.get(k)) || 0) + 1; kv.set(k, n); return n; }
      case "EXPIRE": return 1;
      case "SADD": { const s = set(k); const had = s.has(a[0]); s.add(a[0]); return had ? 0 : 1; }
      case "SCARD": return set(k).size;
      case "LPUSH": { const l = kv.get(k) || []; l.unshift(a[0]); kv.set(k, l); return l.length; }
      case "LTRIM": { const l = kv.get(k) || []; kv.set(k, l.slice(0, Number(a[1]) + 1)); return "OK"; }
      case "HINCRBY": { const h = kv.get(k) || {}; h[a[0]] = (h[a[0]] || 0) + Number(a[1]); kv.set(k, h); return h[a[0]]; }
      case "SET": { if (a.includes("NX") && kv.has(k)) return null; kv.set(k, a[0]); return "OK"; }
      default: throw new Error("op " + op);
    }
  };
  return { kv, pipe: async (cmds) => cmds.map((c) => ({ result: run(c) })) };
}

const base = { kind: "render", msg: "Cannot read properties of undefined (reading 'x')", v: "9.32", where: "DayScreen < App", dev: "iphone · safari · installed" };
const at = "18.12 10:00";

console.log("\nקלט");
check("דיווח תקין עובר", !!validCrash({ ...base, email: "a@b.co" }));
check("סוג לא מוכר נדחה", validCrash({ ...base, kind: "x" }) === null);
check("בלי שגיאה נדחה", validCrash({ ...base, msg: "  " }) === null);
check("מייל לא תקין נמחק ולא נדחה", validCrash({ ...base, email: "zzz" }).email === "");
check("גרסה לא תקינה הופכת ל-?", validCrash({ ...base, v: "<script>" }).v === "?");
check("שגיאה ארוכה נחתכת ל-300", validCrash({ ...base, msg: "x".repeat(900) }).msg.length === 300);
check("רעש רשת מזוהה", isNoise("TypeError: Failed to fetch") && isNoise("Load failed") && !isNoise(base.msg));

console.log("\nמייל רק כשזה לא מקרה של אישה אחת");
{
  const r = memRedis(); const mails = [];
  const mail = async (s, h) => { mails.push({ s, h }); return true; };
  const send = (email, ip, min = 1000, hour = 16) => recordCrash(r.pipe, validCrash({ ...base, email }), "2026-12-18", ip, min, mail, at, hour);
  await send("a@x.co", "1.1.1.1"); await send("a@x.co", "1.1.1.1", 1001);
  check("אותה אישה פעמיים: אין מייל", mails.length === 0);
  await send("b@x.co", "2.2.2.2");
  check(`שתי נשים: אין מייל`, mails.length === 0);
  await send("c@x.co", "3.3.3.3");
  check(`${SAME_WOMEN} נשים עם אותה שגיאה: מייל אחד`, mails.length === 1 && mails[0].s.includes("9.32"));
  check("במייל כתוב בכמה נשים מדובר", mails[0] && mails[0].h.includes(`${SAME_WOMEN} נשים`));
  await send("d@x.co", "4.4.4.4"); await send("e@x.co", "5.5.5.5");
  check("נשים נוספות באותו יום: אין מייל נוסף", mails.length === 1);
  const cnt = r.kv.get(CNT("2026-12-18"));
  check("כל הדיווחים נספרו לדוח הבוקר", cnt && cnt["9.32|render"] === 6);
  const sum = crashSummary(Object.entries(cnt).flat());
  check("סיכום לדוח הבוקר לפי גרסה", sum.total === 6 && sum.byV["9.32"] === 6);
}
{
  const r = memRedis(); const mails = [];
  const mail = async (s) => { mails.push(s); return true; };
  for (let i = 0; i < 3; i++) await recordCrash(r.pipe, validCrash({ ...base, kind: "promise", email: `p${i}@x.co` }), "d", "ip" + i, 1, mail, at, 1);
  check("שגיאה ברקע אצל 3 נשים: אין מייל של אותה שגיאה", mails.length === 0);
}
{
  const r = memRedis(); const mails = [];
  const mail = async (s) => { mails.push(s); return true; };
  for (let i = 0; i < HOUR_WOMEN; i++) await recordCrash(r.pipe, validCrash({ ...base, msg: "err " + "abcdefghijklmnop"[i], email: `w${i}@x.co` }), "d", "ip" + i, 1, mail, at, 7);
  check(`${HOUR_WOMEN} נשים עם שגיאות שונות באותה שעה: מייל אחד`, mails.length === 1 && mails[0].includes(`${HOUR_WOMEN} נשים`));
  await recordCrash(r.pipe, validCrash({ ...base, msg: "err zz", email: "w99@x.co" }), "d", "ipz", 1, mail, at, 7);
  check("עוד אחת באותה שעה: אין מייל נוסף", mails.length === 1);
}
{
  const r = memRedis(); let mailed = 0;
  const bad = async () => { mailed++; throw new Error("resend down"); };
  let ok = true;
  for (const e of ["a@x.co", "b@x.co", "c@x.co"]) { const o = await recordCrash(r.pipe, validCrash({ ...base, email: e }), "d", e, 1, bad, at, 1); ok = ok && o.ok; }
  check("תקלה במייל אינה מכשילה את הדיווח", ok && mailed === 1);
}
{
  const r = memRedis(); let last;
  for (let i = 0; i < RL_MAX + 3; i++) last = await recordCrash(r.pipe, validCrash({ ...base, email: "a@x.co" }), "d", "9.9.9.9", 5, null, at, 1);
  check(`יותר מ-${RL_MAX} בדקה מאותה כתובת: נעצר`, last.limited === true);
}
{
  const r = memRedis();
  const o = await recordCrash(r.pipe, validCrash({ ...base, msg: "TypeError: Failed to fetch" }), "d", "x", 1, null, at, 1);
  check("רעש רשת אינו נשמר", o.ignored === "noise" && r.kv.size === 0);
}

console.log("\nחיבור");
const admin = readFileSync("api/admin.js", "utf8");
const main = readFileSync("src/main.jsx", "utf8");
const guard = readFileSync("src/features/CrashGuard.jsx", "utf8");
const rep = readFileSync("api/usage-report.js", "utf8");
check("הנתיב ?crash קיים במסך הניהול", admin.includes("req.query.crash !== undefined") && admin.includes("recordCrash("));
check("האפליקציה עטופה בהגנה", /<CrashBoundary version=\{VERSION\}>\s*<App \/>/.test(main) && main.includes("installCrashListeners(VERSION)"));
check("הנוסח שאושר, מילה במילה", guard.includes("משהו השתבש באפליקציה.") && guard.includes("הנתונים שלך שמורים.") && guard.includes("טעינה מחדש"));
check("בלי חתימה של ענת במסך הקריסה", !guard.includes("ענת"));
check("שורה בדוח הבוקר", rep.includes('row("קריסות באפליקציה", crashTxt)'));

console.log(`\n${pass} מתוך ${pass + fail} עברו.`);
process.exit(fail ? 1 : 0);
