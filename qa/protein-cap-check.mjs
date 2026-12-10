// v9.24: תקרת חלבון של 110 גרם, רק למחזורים מ-13.12.2026. החלטת רון: אישה שכבר
// בתוכנית לא רואה את היעד שלה משתנה באמצע. מושכת את computeTargets מ-src/App.jsx ומריצה.
import { readFileSync } from "node:fs";
const src = readFileSync(new URL("../src/App.jsx", import.meta.url), "utf8");
const lines = src.split("\n");
const line = (p) => { const h = lines.find((l) => l.startsWith(p)); if (!h) throw new Error(p); return h; };
const grab = (from, to) => { const a = src.indexOf(from), b = src.indexOf(to, a); return src.slice(a, b); };
const A = new Function([
  line("const ACTIVITY_FACTORS ="), line("const KCAL_FLOOR ="), line("const PROTEIN_PER_KG ="),
  line("const KCAL_PER_KG ="), line("const FAT_PER_KG ="),
  grab("function bmrMifflinWoman(", "function projection("),
  grab("function computeTargets(", "\n}\n") + "\n}\n",
  "return { computeTargets };",
].join("\n"))();
let pass = 0, fail = 0;
const t = (name, ok) => { if (ok) pass++; else { fail++; console.log("FAIL", name); } };
const P = (kg, startDate, extra = {}) => A.computeTargets({ age: 52, heightCm: 165, weightKg: kg, weeklyRateG: 250, startDate, ...extra });
const NEW = "2026-12-13", OLD = "2026-12-06";

t("מחזור חדש, 80 ק\"ג: 110", P(80, NEW).protein === 110);
t("מחזור חדש, מחזור מאוחר יותר: 110", P(95, "2027-03-07").protein === 110);
t("מחזור חדש, 60 ק\"ג: 96, מתחת לתקרה", P(60, NEW).protein === 96);
t("מחזור חדש, 68.75 ק\"ג: 110 בדיוק", P(68.75, NEW).protein === 110);
t("מחזור ישן, 80 ק\"ג: 128 כמו קודם", P(80, OLD).protein === 128);
t("מחזור ישן, 100 ק\"ג: 160 כמו קודם", P(100, OLD).protein === 160);
t("בלי תאריך התחלה: כמו קודם", P(80, undefined).protein === 128);
t("תאריך עם שעה: נקרא לפי היום", P(80, "2026-12-13 12:00:00").protein === 110);
t("משקל אחרון גובר גם עם תקרה", P(90, NEW, { proteinKg: 65 }).protein === 104);
t("משקל אחרון, מחזור ישן: 1.6 לק\"ג", P(90, OLD, { proteinKg: 85 }).protein === 136);
t("היעד הקלורי לא זז בגלל התקרה", P(80, NEW).targetKcal === P(80, OLD).targetKcal);
t("השומן לא זז", P(80, NEW).fat === P(80, OLD).fat);
t("הפחמימות מקבלות את מה שהחלבון פינה", P(80, NEW).carbs === P(80, OLD).carbs + Math.round((128 - 110) * 4 / 4));
console.log(`protein-cap-check: ${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);
