// v9.01: היומן המלא. שום שורה לא נמחקת: מה שיוצא מ-20 השורות שבכרטיס עובר ל-`logold:<מייל>`,
// והשער לעולם אינו קורא אותו. בלי רשת.
import { capLog, LOG_OLD, LOG_KEEP } from "../api/_logarch.js";
import { readFileSync } from "fs";
let pass = 0, fail = 0;
const ck = (n, ok, d) => { if (ok) { pass++; console.log("  ✓ " + n); } else { fail++; console.log("  ✗ " + n + (d !== undefined ? " · " + JSON.stringify(d) : "")); } };
const store = {};
const cmd = async (c) => { if (c[0] === "RPUSH") { (store[c[1]] ||= []).push(...c.slice(2)); return store[c[1]].length; } throw new Error("unexpected " + c[0]); };

// יומן מלא של 20, ומוסיפים אחת בכל פעם, 30 פעמים.
let log = [];
for (let i = 1; i <= 50; i++) { log.unshift({ at: String(i).padStart(3, "0"), field: "x", to: String(i) }); log = await capLog(cmd, "a@b.c", log); }
ck("ברשומה נשארות 20", log.length === LOG_KEEP, log.length);
ck("ברשומה 20 החדשות", log[0].to === "50" && log[19].to === "31");
const old = (store[LOG_OLD + "a@b.c"] || []).map((x) => JSON.parse(x));
ck("ביומן הישן 30", old.length === 30, old.length);
ck("ביומן הישן לפי סדר הזמן, הישנה ראשונה", old[0].to === "1" && old[29].to === "30", [old[0].to, old[29].to]);
ck("אף שורה לא אבדה ולא נכפלה", new Set([...log, ...old].map((x) => x.to)).size === 50);

// כמה שורות בבת אחת (שמירה במסך עם כמה שינויים).
const s2 = {}; const c2 = async (c) => { (s2[c[1]] ||= []).push(...c.slice(2)); };
let l2 = Array.from({ length: 20 }, (_, i) => ({ to: "o" + (20 - i) }));
l2.unshift({ to: "n1" }, { to: "n2" }, { to: "n3" });
l2 = await capLog(c2, "x@y.z", l2);
const o2 = s2[LOG_OLD + "x@y.z"].map((x) => JSON.parse(x).to);
ck("שלוש חדשות: שלוש הישנות ביותר עוברות, בסדר", l2.length === 20 && JSON.stringify(o2) === JSON.stringify(["o1", "o2", "o3"]), o2);

// תקלה ביומן הישן אינה מכשילה את השמירה.
const r = await capLog(async () => { throw new Error("down"); }, "q@q.q", Array.from({ length: 25 }, (_, i) => ({ to: String(i) })));
ck("תקלה: השמירה ממשיכה עם 20", r.length === 20);
// בלי מה להעביר, אין פנייה.
let called = 0; await capLog(async () => { called++; }, "q@q.q", [{ to: "1" }]);
ck("פחות מ-20: אין פנייה", called === 0);

// השער לעולם אינו קורא את היומן הישן, ואף קובץ אינו חותך את היומן בלי להעביר.
const read = (f) => readFileSync(new URL("../" + f, import.meta.url), "utf8");
ck("השער אינו נוגע ביומן הישן", !/logold|_logarch/.test(read("api/access.js")));
for (const f of ["api/admin.js", "api/_mcsync.js", "api/_ref.js"]) {
  const s = read(f);
  ck(f + ": אין חיתוך של היומן בלי העברה", !/log\.slice\(0, ?(19|20)\)/.test(s) && !/cur\.log\.slice\(0, ?19\)/.test(s));
}
const adm = read("api/admin.js");
ck("החלפת מייל מעבירה גם את היומן הישן", /MOVE_KEYS_NX = \[[^\]]*LOG_OLD/.test(adm));
ck("המסך מושך את היומן הישן רק בלחיצה", /req\.query\.logold/.test(adm) && read("public/admin.html").includes('data-logold='));
ck("יומן מניצ'ט (100) גם הוא עובר ולא נמחק", /dropped = all\.slice\(HIST_MAX\)/.test(read("api/_mcsync.js")));
console.log(`\nlogold-check: ${pass} מתוך ${pass + fail}`);
process.exit(fail ? 1 : 0);
