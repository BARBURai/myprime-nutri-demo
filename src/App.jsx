import React, { useState, useMemo, useRef, useEffect } from "react";
import {
  Home, BookOpen, TrendingDown, ChefHat, User, Plus, Check, Search,
  Barcode, Camera, ChevronRight, ChevronLeft, ChevronDown, Pencil, Trash2, Minus, X,
  Footprints, Dumbbell, ArrowDownRight, Info, Zap, Target, Sparkles, Droplet,
  MessageCircle, Loader, Copy, Mic, Send, Lock, Clock, Cookie, BarChart3,
  VolumeX as MuteIcon,
} from "lucide-react";
import { XAxis, YAxis, ResponsiveContainer, Tooltip, Area, AreaChart, BarChart, ComposedChart, Bar, Line, Cell, ReferenceLine } from "recharts";
import { BrowserMultiFormatReader } from "@zxing/browser";
import { DecodeHintType, BarcodeFormat } from "@zxing/library";
import { RECIPES } from "./recipes";
import { SWEETS } from "./sweets";
import IosInstallWalk from "./features/IosInstallWalk";
import { searchFaq, markParts, snippet as faqSnippet, norm as faqNorm } from "./features/faqSearch";
import { CHECKIN_GROUPS, CHECKIN_TASKS, activeTasks } from "./checkins";
import { ContentDayCard, ContentModule, contentForDay, usageSummary, strengthWorkoutsDone, videoLessonsDone } from "./content/ContentModule";
import { GLOW_STARTED_KEY, hasGlow, glowStarted } from "./content/glow";
import { applyContentOrder } from "./content/data";
import { labelName } from "../lib/catfilter.js";
import { sunsetUTC } from "../api/_hebcal.js";

// AI requests go through a server proxy that holds the API key (see /api/ai.js).
const AI_ENDPOINT = import.meta.env.VITE_AI_ENDPOINT || "/api/ai";
// Identify the user to the server so it can enforce a per-user rate limit (cost protection).
function aiHeaders(reqId) {
  let uid = "";
  try { uid = localStorage.getItem("myprime_access_email") || ""; } catch (e) {}
  const h = { "Content-Type": "application/json" };
  if (uid) h["x-user-id"] = uid;
  // **מזהה לבקשה, כדי שניסיון חוזר על אותה תמונה לא ייספר פעמיים.** הוא נוצר פעם
  // אחת לכל צילום, ונשלח שוב כשהקשר נפל והאפליקציה שולחת אותו מחדש. ראה v7.36.
  if (reqId) h["x-request-id"] = reqId;
  // v9.08: היום בתוכנית, כדי שמנויה עד יום 70 תיספר במונה הצילומים של התוכנית. ראה api/ai.js.
  try {
    const sd = localStorage.getItem("myprime_start_date") || "";
    if (/^\d{4}-\d{2}-\d{2}$/.test(sd)) { const n = programDayNumber(sd, ymd(new Date())); if (n >= 1 && n <= 400) h["x-prog-day"] = String(n); }
  } catch (e) {}
  return h;
}
// שם אקראי קצר לבקשה. crypto קיים בכל דפדפן שהאפליקציה תומכת בו, ויש נפילה רכה.
function newReqId() {
  try { if (crypto && crypto.randomUUID) return crypto.randomUUID(); } catch (e) {}
  return String(Date.now()) + "-" + Math.random().toString(36).slice(2, 10);
}
// **45 שניות.** נמדד בלוג הייצור של 22.09.2026 על 1,214 קריאות: החציון 4.6 שניות,
// שלוש קריאות עברו 20, והאיטית ביותר 35.7. התקרה גבוהה מהגרועה ביותר שנמדדה
// בכוונה, כי ניתוח שהצליח ונחתך הוא הדבר היקר כאן ולא ההמתנה.
const AI_TIMEOUT_MS = 45000;
const ACCESS_ENDPOINT = import.meta.env.VITE_ACCESS_ENDPOINT || "/api/access";
// הבדיקה החוזרת בחזרה לאפליקציה, v7.74: לכל היותר פעם ב-5 דקות, וחוסמת רק על אלה.
const ACCESS_RECHECK_MS = 5 * 60 * 1000;
const ACCESS_RECHECK_BLOCK = ["cancelled", "frozen", "expired"];
// ערך תזונתי ל-100 מעוגל לעשירית ולא למספר שלם. אריזה שכתוב עליה 8.4 גרם חלבון הפכה
// ל-8, וגביע של 500 מ״ל נרשם כ-40 גרם במקום 42. הטעות גדלה עם המנה והיא הגרועה ביותר
// בערכים קטנים: 1.4 שהפך ל-1 הוא פער של 29 אחוז. נמצא על ידי רון, 17 בספטמבר 2026.
const per100Round = (n) => Math.round((Number(n) || 0) * 10) / 10;
// Shared product catalog (server side). Best-effort; never blocks the UI.
const CATALOG_ENDPOINT = "/api/catalog";
function catalogAdd(item) {
  try {
    const g = Number(item && item.g) || 0;
    // Skip combined personal meals ("a + b + c"): they are one woman's plate,
    // not a reusable product, so they should never surface to other users.
    if (!item || !item.name || g <= 0 || item.source === "manual" || item.combo || String(item.name).includes(" + ")) return;
    const per100 = { kcal: per100Round((Number(item.kcal) || 0) / g * 100), p: per100Round((Number(item.p) || 0) / g * 100), f: per100Round((Number(item.f) || 0) / g * 100), c: per100Round((Number(item.c) || 0) / g * 100) };
    if (!(per100.kcal > 0)) return; // never poison the shared catalog with 0-kcal rows
    if (!nutritionPlausible(per100)) return; // never store nutritionally inconsistent data in the shared catalog
    fetch(CATALOG_ENDPOINT, { method: "POST", headers: aiHeaders(), body: JSON.stringify({ name: String(item.name).trim(), per100, unit: item.unit || "g", source: item.catSource || item.source || "estimated" }) }).catch(() => {});
  } catch (e) { /* ignore */ }
}
// What WE hold for a scanned barcode: values two women read off the Israeli package beat
// the global database, which often carries a generic version of the product.
async function catalogBarcodeGet(code) {
  try {
    const r = await fetch(`${CATALOG_ENDPOINT}?code=${encodeURIComponent(code)}`, { headers: aiHeaders() });
    const d = await r.json();
    return (d && d.item) || null;
  } catch (e) { return null; }
}
// Her correction, read off the package. Private to her until a second woman types the same.
async function catalogBarcodePut(code, name, per100, unit) {
  try {
    const r = await fetch(`${CATALOG_ENDPOINT}?action=bc`, { method: "POST", headers: aiHeaders(), body: JSON.stringify({ code, name, per100, unit }) });
    return await r.json();
  } catch (e) { return { ok: false }; }
}
// ערכים שהיא הקלידה מתווית, ל-100 גרם, בלי ברקוד. v7.50: מועמד לחיפוש לכל הנשים, והשרת
// מציג אותו רק אחרי ארבע בדיקות. נשלחים שם המוצר והמספרים בלבד. לא ממתינים לתשובה.
function catalogLabelPut(name, per100, unit) {
  try { fetch(`${CATALOG_ENDPOINT}?action=label`, { method: "POST", headers: aiHeaders(), body: JSON.stringify({ name, per100, unit }) }).catch(() => {}); } catch (e) { /* ignore */ }
}
async function catalogSearch(term) {
  try {
    const r = await fetch(`${CATALOG_ENDPOINT}?q=${encodeURIComponent(term)}`, { headers: aiHeaders() });
    const d = await r.json();
    // Hide legacy 0-kcal rows and combined personal meals ("a + b + c") that
    // were stored before the guards in catalogAdd, so they stop showing to everyone.
    return (((d && d.items) || [])).filter((it) => it && it.per100 && it.per100.kcal > 0 && !String(it.name || "").includes(" + "));
  } catch (e) { return []; }
}
const PRIVACY_URL = import.meta.env.VITE_PRIVACY_URL || "https://myprime.co.il/%d7%9e%d7%93%d7%99%d7%a0%d7%99%d7%95%d7%aa-%d7%a4%d7%a8%d7%98%d7%99%d7%95%d7%aa/";
const COOKIE_URL = import.meta.env.VITE_COOKIE_URL || "https://myprime.co.il/%d7%9e%d7%93%d7%99%d7%a0%d7%99%d7%95%d7%aa-%d7%a7%d7%95%d7%a7%d7%99%d7%96/";
const FEEDBACK_URL = import.meta.env.VITE_FEEDBACK_URL || "";
function getDeviceId() {
  try {
    let id = localStorage.getItem("myprime_device_id");
    if (!id) { id = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : (Date.now().toString(36) + Math.random().toString(16).slice(2)); localStorage.setItem("myprime_device_id", id); }
    return id;
  } catch (e) { return "nodevice"; }
}

/* ============================================================
   DOMAIN - pure logic, zero UI dependency (mirrors src/domain)
   ============================================================ */
const ACTIVITY_FACTORS = { "יושבני": 1.2, "קלה": 1.375, "בינונית": 1.55, "גבוהה": 1.725 };
const KCAL_PER_KG = 7700;
const KCAL_FLOOR = 1200;
const PROTEIN_PER_KG = 1.6;        // טווח מומלץ 1.5-1.7
const FAT_PER_KG = 0.9;
const RATE_OPTIONS = [0, 250, 500];
const UNDERWEIGHT_BMI = 18.5; // WHO: BMI<18.5 = תת-משקל
// הרצפה לירידה במשקל, החלטה של רון מ-21 באוגוסט 2026. היא גבוהה מקו תת-המשקל
// בכוונה: 18.5 הוא קו האבחון עצמו, ואישה שמתחילה מעליו עם גירעון קלורי חוצה אותו
// תוך שבועיים. התוכניות המסחריות עוצרות סביב 20 מאותה סיבה.
const MIN_LOSS_BMI = 20;
function bmiOf(kg, heightCm) { const h = (heightCm || 0) / 100; return h > 0 ? kg / (h * h) : 0; }
function minHealthyKg(heightCm) { const h = (heightCm || 0) / 100; return h > 0 ? Math.ceil(MIN_LOSS_BMI * h * h * 2) / 2 : 0; } // המשקל הנמוך ביותר שמותר לכוון אליו, BMI 20, מעוגל ל-0.5 כלפי מעלה
// אין לה לאן לרדת: המשקל שלה כבר בטווח שאנחנו לא ממליצים לרדת מתחתיו, ולכן מסך
// היעד מציג לה שמירה בלבד. הכלל אחד, ומתוכו נגזרות שתי ההתנהגויות.
function noLossRoom(weightKg, heightCm) { return heightCm > 0 && weightKg > 0 && weightKg <= minHealthyKg(heightCm); }
// הקו השני, וזה כל מנגנון ההגנה מפני תנודה: היא יוצאת מירידה ב-BMI 20 וחוזרת רק
// ב-BMI 21. הפער הוא שניים וחצי עד שלושה קילו, כלומר מעבר לתנודה יומית של מים
// והורמונים, ולכן אין צורך בשום ממוצע ובשום חלון זמן. שני מספרים, וזהו.
const RESUME_LOSS_BMI = 21;
function resumeLossKg(heightCm) { const h = (heightCm || 0) / 100; return h > 0 ? Math.ceil(RESUME_LOSS_BMI * h * h * 2) / 2 : 0; }
function canResumeLoss(weightKg, heightCm) { return heightCm > 0 && weightKg > 0 && weightKg >= resumeLossKg(heightCm); }
// אילו קצבים מוצעים לה. החלטה של רון, 22 באוגוסט 2026: **500 גרם בשבוע מוצע רק
// למי שיש לה מקום אמיתי.** התוכנית היא עשרה שבועות, ובקצב הזה זה חמישה קילו,
// ולכן מי שפחות מזה מעל הקו הייתה מגיעה אליו לפני שהתוכנית נגמרת.
// **ומי שכבר ירדה מתחת לקו פעם אחת נשארת על 250 לכל החיים**, גם אחרי שחזרה.
const FAST_RATE_ROOM_KG = 5;
function rateOptionsFor(weightKg, heightCm, everStopped) {
  const room = (weightKg || 0) - minHealthyKg(heightCm);
  const fastOk = !everStopped && room >= FAST_RATE_ROOM_KG;
  return RATE_OPTIONS.filter((g) => g !== 500 || fastOk);   // רשימה אחת, כדי שלא תיסחף
}
// מחזירה את הקצב שיש להוריד אליה, או null כשאין מה לשנות. מקום אחד לשני
// המסלולים, הדוח והפרופיל, כדי שלא יתפצלו.
function rateCapFor(profile, weightKg) {
  if (!profile || profile.lossStopAt || !(profile.weeklyRateG > 0)) return null;
  const opts = rateOptionsFor(weightKg, profile.heightCm, !!profile.lossStopEver);
  if (opts.includes(profile.weeklyRateG)) return null;
  return Math.max(...opts);
}
// המשקל האחרון שהיא דיווחה, ולא זה של הרישום. זו כל הבעיה שהייתה כאן: הכלל ירה
// פעם אחת וקרא מספר שקפוא מאותו רגע. מכאן והלאה כל מסך שנוגע במשקל שואל את זה.
// הפרופיל שממנו מחושבים היעדים. מקום אחד, כי גם המעבר לשמירה וגם התקרה צריכים
// לדעת מה יהיה היעד המומלץ אחריהם. בשמירה הכל לפי המשקל עכשיו, ואצל כל השאר
// רק החלבון. v8.33.
function effectiveProfile(profile, curKg) {
  const base = profile.lossStopAt ? { ...profile, weeklyRateG: 0, weightKg: curKg } : profile;
  return curKg > 0 ? { ...base, proteinKg: curKg } : base;
}
// יעד שהיא קבעה לעצמה ונמוך מהיעד המומלץ אחרי מעבר לשמירה או לקצב 250 נמחק, אחרת
// הוא ממשיך לתת לה גירעון שהמערכת הפסיקה לתת. יעד גבוה מהמומלץ נשאר. v8.33.
function dropLowOverride(next, curKg) {
  if (!next.calorieOverride) return next;
  return computeTargets(effectiveProfile(next, curKg)).targetKcal > next.calorieOverride ? { ...next, calorieOverride: null } : next;
}
function currentWeightOf(profile, weights) {
  const last = weights && weights.length ? weights[weights.length - 1].kg : null;
  return last != null && isFinite(last) ? last : (profile ? profile.weightKg : 0);
}
// ירידה מהירה מדי, וזו ההגנה החזקה יותר: BMI אומר איפה היא, והקצב אומר לאן היא
// נוסעת. שתי נקודות ותאריך, בלי ממוצע נע: המשקל מלפני כשלושה שבועות מול היום.
const FAST_LOSS_PCT = 1;   // אחוז ממשקל הגוף בשבוע
const FAST_LOSS_DAYS = 21;
function fastLossPct(weights, today) {
  if (!weights || weights.length < 2) return 0;
  const cur = weights[weights.length - 1];
  const cutoff = addDays(today, -FAST_LOSS_DAYS);
  const older = weights.filter((w) => w.date <= cutoff);
  const past = older.length ? older[older.length - 1] : weights[0];
  const days = Math.round((parseDay(cur.date) - parseDay(past.date)) / 86400000);
  // פחות משבועיים אינו קצב אלא תנודה, והשבוע הראשון בכל תוכנית יורד מהר בגלל
  // נוזלים. התרעה עליו הייתה יוצאת כמעט לכל אישה, ואז אף אחת לא מתייחסת אליה.
  if (days < 14 || !(past.kg > 0)) return 0;
  const lost = past.kg - cur.kg;
  if (lost <= 0) return 0;
  return ((lost / (days / 7)) / past.kg) * 100;
}
const WATER_TARGET_GLASSES = 8;    // 8 כוסות = 2 ליטר
const WATER_MIN_GLASSES = 6;       // 6 כוסות = 1.5 ליטר
const WATER_TARGET_ML = 2000;      // יעד מים קבוע: 2 ליטר
const DEFAULT_CUP_ML = 250;        // גודל כוס ברירת מחדל
// מים נשמרים במ"ל. ערכים ישנים נשמרו כספירת כוסות (<= ~8); ממירים בקריאה (כוס = 250 מ"ל).
function waterMlOf(v) { if (v == null) return 0; return v < 50 ? Math.round(v * 250) : v; }

const rateLabel = (g) => (g === 0 ? "שמירה על המשקל" : `ירידה ${g} ג׳ בשבוע`);
const rateShort = (g) => (g === 0 ? "שמירה" : `${g} ג׳/שבוע`);

function bmrMifflinWoman(weightKg, heightCm, age) {
  return 10 * weightKg + 6.25 * heightCm - 5 * age - 161;
}
function dailyDeficit(weeklyRateG) {
  return Math.round((weeklyRateG / 1000) * KCAL_PER_KG / 7);
}
function computeTargets(profile) {
  const bmr = bmrMifflinWoman(profile.weightKg, profile.heightCm, profile.age);
  // Sedentary baseline for everyone: the app adds steps + logged activity to the
  // daily budget separately, so a higher multiplier would double-count movement.
  // (No activity selector is exposed; this intentionally ignores any stored
  // profile.activity, so legacy profiles update without needing a reset.)
  const tdee = bmr * ACTIVITY_FACTORS["יושבני"];
  const deficit = dailyDeficit(profile.weeklyRateG);
  const raw = Math.round(tdee - deficit);
  const targetKcal = Math.max(KCAL_FLOOR, raw);
  const floored = raw < KCAL_FLOOR;
  // החלבון לפי המשקל האחרון שדווח, ולא לפי משקל הרישום. v8.33, החלטת רון: אצל מי
  // שירדה הרבה היעד נשאר קפוא גבוה מ-1.6 לק״ג. היעד הקלורי לא זז בגלל זה.
  // תקרה של 110 גרם, v9.24. ענת: "מספיק שתגיעי עד 110 גרם ליום", כך כתוב בהודעת
  // הבוקר של שבוע 3 יום 4. **רק למחזורים מ-13.12.2026**, החלטת רון: אישה שכבר
  // בתוכנית לא רואה את היעד שלה משתנה באמצע. הקבועים כאן ולא בראש הקובץ, כי כמה
  // בדיקות ב-qa מושכות את computeTargets לבדה ואת הקבועים שלה לפי שם.
  const PROTEIN_CAP_G = 110, PROTEIN_CAP_FROM = "2026-12-13";
  const proteinRaw = Math.round(PROTEIN_PER_KG * (profile.proteinKg || profile.weightKg));
  const protein = profile.startDate && String(profile.startDate).slice(0, 10) >= PROTEIN_CAP_FROM
    ? Math.min(PROTEIN_CAP_G, proteinRaw) : proteinRaw;
  const fat = Math.round(FAT_PER_KG * profile.weightKg);
  const carbKcal = Math.max(0, targetKcal - protein * 4 - fat * 9);
  const carbs = Math.round(carbKcal / 4);
  return { bmr: Math.round(bmr), tdee: Math.round(tdee), deficit, targetKcal, floored, protein, fat, carbs };
}
// Estimated calories burned from steps, scaled by body weight (~0.04 kcal/step at 70kg).
function stepsKcal(steps, weightKg) {
  return Math.round((steps || 0) * 0.00055 * (weightKg || 70));
}
function projection(currentKg, goalKg, weeklyRateG) {
  const rateKg = weeklyRateG / 1000;
  if (rateKg <= 0 || goalKg >= currentKg) {
    return { maintain: true, weeks: 0, data: [{ w: 0, kg: currentKg }, { w: 8, kg: currentKg }] };
  }
  const totalLoss = currentKg - goalKg;
  const weeks = Math.ceil(totalLoss / rateKg);
  const stepW = Math.max(1, Math.ceil(weeks / 14));
  const ease = (t) => 1 - Math.pow(1 - t, 1.8); // ירידה מהירה בהתחלה, מתמתנת
  const data = [];
  for (let w = 0; w <= weeks; w += stepW) {
    const kg = currentKg - totalLoss * ease(w / weeks);
    data.push({ w, kg: Math.round(kg * 10) / 10 });
  }
  if (data[data.length - 1].w !== weeks) data.push({ w: weeks, kg: goalKg });
  return { maintain: false, weeks, data };
}
function nutritionFor(food, grams) {
  // If this item carries its exact original values and we're adding the same amount,
  // return them verbatim - avoids per100 double-rounding drift on repeated adds.
  if (food && food.exact && Math.round(Number(grams) || 0) === food.exact.g) {
    return { kcal: food.exact.kcal, p: food.exact.p, f: food.exact.f, c: food.exact.c };
  }
  const k = (Number(grams) || 0) / 100;
  const p100 = (food && food.per100) || {};
  return {
    kcal: Math.round((Number(p100.kcal) || 0) * k),
    p: Math.round((Number(p100.p) || 0) * k),
    f: Math.round((Number(p100.f) || 0) * k),
    c: Math.round((Number(p100.c) || 0) * k),
  };
}
function unitLabelFor(unit) { return unit === "ml" ? "מ\"ל" : "ג׳"; }
function measuresForUnit(unit) {
  return unit === "ml"
    ? [{ label: "כוס", g: 250 }, { label: "כף", g: 15 }, { label: "כפית", g: 5 }, { label: "פחית", g: 330 }, { label: "חצי ליטר", g: 500 }, { label: "בקבוק גדול", g: 1500 }]
    : [{ label: "100 ג׳", g: 100 }, { label: "כף", g: 15 }, { label: "כפית", g: 5 }, { label: "מנה קטנה", g: 80 }, { label: "מנה בינונית", g: 150 }, { label: "מנה גדולה", g: 250 }];
}
function foodFromEntry(e) {
  const g = e.g || 100;
  const per100 = { kcal: (e.kcal || 0) / g * 100, p: (e.p || 0) / g * 100, f: (e.f || 0) / g * 100, c: (e.c || 0) / g * 100 };
  const unit = e.unit === "ml" ? "ml" : "g";
  return { name: e.name, per100, unit, measures: measuresForUnit(unit) };
}
function activityBonus(stepsKcal, workoutKcal, returnPct) {
  return Math.round((stepsKcal + workoutKcal) * (returnPct / 100));
}

/* ============================================================
   SEED DATA
   ============================================================ */
const FOODS = [
  { id: "yog", name: "יוגורט יווני 5%", search: "יוגורט", per100: { kcal: 90, p: 9, f: 5, c: 4 }, measures: [{ label: "כף", g: 20 }, { label: "מיכל", g: 150 }, { label: "כוס", g: 245 }, { label: "100 ג׳", g: 100 }], def: 1 },
  { id: "ban", name: "בננה בינונית", search: "בננה בננות פרי", per100: { kcal: 89, p: 1.1, f: 0.3, c: 23 }, measures: [{ label: "יחידה", g: 118 }, { label: "100 ג׳", g: 100 }], def: 0 },
  { id: "chk", name: "חזה עוף בגריל", search: "עוף חזה פרגית", per100: { kcal: 165, p: 31, f: 3.6, c: 0 }, measures: [{ label: "מנה", g: 120 }, { label: "100 ג׳", g: 100 }], def: 0 },
  { id: "rice", name: "אורז לבן מבושל", search: "אורז", per100: { kcal: 130, p: 2.7, f: 0.3, c: 28 }, measures: [{ label: "כוס", g: 158 }, { label: "100 ג׳", g: 100 }], def: 1 },
  { id: "sal", name: "סלט ירקות", search: "סלט ירקות", per100: { kcal: 30, p: 1.3, f: 0.2, c: 6 }, measures: [{ label: "מנה", g: 150 }, { label: "100 ג׳", g: 100 }], def: 0 },
  { id: "cot", name: "קוטג׳ 5%", search: "קוטג גבינה", per100: { kcal: 98, p: 11, f: 5, c: 3 }, measures: [{ label: "מנה", g: 100 }, { label: "100 ג׳", g: 100 }], def: 0 },
  { id: "oat", name: "שיבולת שועל", search: "שיבולת שועל קוואקר דייסה", per100: { kcal: 380, p: 13, f: 7, c: 67 }, measures: [{ label: "מנה", g: 60 }, { label: "100 ג׳", g: 100 }], def: 0 },
  { id: "cof", name: "קפה עם חלב", search: "קפה הפוך", per100: { kcal: 40, p: 2, f: 1.5, c: 4 }, measures: [{ label: "כוס", g: 150 }, { label: "100 ג׳", g: 100 }], def: 0 },
  { id: "egg", name: "ביצה גדולה", search: "ביצים ביצה חביתה", per100: { kcal: 143, p: 13, f: 10, c: 1 }, measures: [{ label: "יחידה", g: 50 }, { label: "100 ג׳", g: 100 }], def: 0 },
  { id: "bread", name: "לחם פרוס", search: "לחם פרוסה טוסט", per100: { kcal: 265, p: 9, f: 3.2, c: 49 }, measures: [{ label: "פרוסה", g: 28 }, { label: "100 ג׳", g: 100 }], def: 0 },
  { id: "pita", name: "פיתה", search: "פיתה לחם", per100: { kcal: 275, p: 9, f: 1.2, c: 55 }, measures: [{ label: "פיתה", g: 60 }, { label: "100 ג׳", g: 100 }], def: 0 },
  { id: "pasta", name: "פסטה מבושלת", search: "פסטה מקרוני ספגטי", per100: { kcal: 158, p: 5.8, f: 0.9, c: 31 }, measures: [{ label: "כוס", g: 140 }, { label: "100 ג׳", g: 100 }], def: 0 },
  { id: "beef", name: "בשר בקר רזה", search: "בקר בשר סטייק", per100: { kcal: 250, p: 26, f: 15, c: 0 }, measures: [{ label: "מנה", g: 120 }, { label: "100 ג׳", g: 100 }], def: 0 },
  { id: "salmon", name: "סלמון אפוי", search: "סלמון דג", per100: { kcal: 206, p: 22, f: 13, c: 0 }, measures: [{ label: "מנה", g: 140 }, { label: "100 ג׳", g: 100 }], def: 0 },
  { id: "tuna", name: "טונה במים", search: "טונה דג", per100: { kcal: 116, p: 26, f: 1, c: 0 }, measures: [{ label: "קופסה", g: 140 }, { label: "100 ג׳", g: 100 }], def: 0 },
  { id: "wcheese", name: "גבינה לבנה 5%", search: "גבינה לבנה", per100: { kcal: 90, p: 9, f: 5, c: 4 }, measures: [{ label: "כף", g: 30 }, { label: "100 ג׳", g: 100 }], def: 1 },
  { id: "ycheese", name: "גבינה צהובה 28%", search: "גבינה צהובה", per100: { kcal: 350, p: 25, f: 28, c: 1 }, measures: [{ label: "פרוסה", g: 25 }, { label: "100 ג׳", g: 100 }], def: 0 },
  { id: "milk", name: "חלב 3%", search: "חלב", per100: { kcal: 60, p: 3.3, f: 3, c: 4.7 }, measures: [{ label: "כוס", g: 240 }, { label: "100 ג׳", g: 100 }], def: 0 },
  { id: "apple", name: "תפוח עץ", search: "תפוח פרי", per100: { kcal: 52, p: 0.3, f: 0.2, c: 14 }, measures: [{ label: "יחידה", g: 180 }, { label: "100 ג׳", g: 100 }], def: 0 },
  { id: "cuke", name: "מלפפון", search: "מלפפון ירק", per100: { kcal: 15, p: 0.7, f: 0.1, c: 3.6 }, measures: [{ label: "יחידה", g: 120 }, { label: "100 ג׳", g: 100 }], def: 1 },
  { id: "tomato", name: "עגבניה", search: "עגבניה עגבניות ירק", per100: { kcal: 18, p: 0.9, f: 0.2, c: 3.9 }, measures: [{ label: "יחידה", g: 120 }, { label: "100 ג׳", g: 100 }], def: 1 },
  { id: "avocado", name: "אבוקדו", search: "אבוקדו", per100: { kcal: 160, p: 2, f: 15, c: 9 }, measures: [{ label: "חצי", g: 100 }, { label: "100 ג׳", g: 100 }], def: 0 },
  { id: "tahini", name: "טחינה גולמית", search: "טחינה", per100: { kcal: 595, p: 17, f: 53, c: 21 }, measures: [{ label: "כף", g: 15 }, { label: "100 ג׳", g: 100 }], def: 0 },
  // Israeli hummus, from צמרת ("סלט חומוס, ביתי"). The old row carried the American
  // commercial value of 177 kcal, which is a different product: the Israeli salads in the
  // national database run from 223 to 322, and 269 sits in the middle of them. A woman
  // logging 100g was under-counting by about half, every time.
  { id: "hummus", name: "חומוס (ממרח)", search: "חומוס", per100: { kcal: 269, p: 10.8, f: 17.6, c: 19 }, measures: [{ label: "כף", g: 30 }, { label: "100 ג׳", g: 100 }], def: 0 },
  { id: "almond", name: "שקדים", search: "שקדים אגוזים", per100: { kcal: 579, p: 21, f: 50, c: 22 }, measures: [{ label: "חופן", g: 30 }, { label: "100 ג׳", g: 100 }], def: 0 },
  { id: "potato", name: "תפוח אדמה מבושל", search: "תפוח אדמה תפוד", per100: { kcal: 87, p: 2, f: 0.1, c: 20 }, measures: [{ label: "בינוני", g: 150 }, { label: "100 ג׳", g: 100 }], def: 0 },
  { id: "lentil", name: "עדשים מבושלות", search: "עדשים קטניות", per100: { kcal: 116, p: 9, f: 0.4, c: 20 }, measures: [{ label: "כוס", g: 198 }, { label: "100 ג׳", g: 100 }], def: 0 },
  { id: "sugar", name: "סוכר", search: "סוכר לבן חום קוביה", per100: { kcal: 387, p: 0, f: 0, c: 100 }, measures: [{ label: "כפית", g: 4 }, { label: "כף", g: 12 }, { label: "100 ג׳", g: 100 }], def: 0 },
  { id: "oil", name: "שמן", search: "שמן קנולה חמניות זית", per100: { kcal: 884, p: 0, f: 100, c: 0 }, measures: [{ label: "כף", g: 15 }, { label: "כפית", g: 5 }, { label: "100 ג׳", g: 100 }], def: 0 },
  { id: "butter", name: "חמאה", search: "חמאה", per100: { kcal: 717, p: 0.9, f: 81, c: 0.1 }, measures: [{ label: "כף", g: 14 }, { label: "כפית", g: 5 }, { label: "100 ג׳", g: 100 }], def: 0 },
  { id: "honey", name: "דבש", search: "דבש", per100: { kcal: 304, p: 0.3, f: 0, c: 82 }, measures: [{ label: "כף", g: 21 }, { label: "כפית", g: 7 }, { label: "100 ג׳", g: 100 }], def: 0 },
  { id: "flour", name: "קמח", search: "קמח לבן מלא", per100: { kcal: 364, p: 10, f: 1, c: 76 }, measures: [{ label: "כף", g: 8 }, { label: "כוס", g: 125 }, { label: "100 ג׳", g: 100 }], def: 2 },
  { id: "salt", name: "מלח", search: "מלח", per100: { kcal: 0, p: 0, f: 0, c: 0 }, measures: [{ label: "כפית", g: 6 }, { label: "100 ג׳", g: 100 }], def: 0 },
  { id: "blackcoffee", name: "קפה שחור", search: "קפה שחור נמס אספרסו בלי חלב", per100: { kcal: 2, p: 0.1, f: 0, c: 0.3 }, measures: [{ label: "כוס", g: 200 }, { label: "100 מ\"ל", g: 100 }], def: 0, unit: "ml" },
];
const FOOD_BY_ID = Object.fromEntries(FOODS.map((f) => [f.id, f]));
const RECENT = [
  { foodId: "yog", g: 150 }, { foodId: "ban", g: 118 }, { foodId: "cof", g: 150 },
  { foodId: "chk", g: 120 }, { foodId: "oat", g: 60 }, { foodId: "cot", g: 100 },
];
const MEALS = ["בוקר", "ביניים בוקר", "צהריים", "ביניים אחה״צ", "ערב", "נשנושים"];
const DIARY_ORDER_KEY = "mp_diary_order_v1";
function mealRank(m) { const i = MEALS.indexOf(m); return i === -1 ? MEALS.length : i; }
const HE_DAYS = ["א׳", "ב׳", "ג׳", "ד׳", "ה׳", "ו׳", "ש׳"];
const HE_DAYS_FULL = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];
function lerpHex(a, b, t) {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
  const pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  const r = pa.map((v, i) => Math.round(v + (pb[i] - v) * Math.max(0, Math.min(1, t))));
  return "#" + r.map((v) => v.toString(16).padStart(2, "0")).join("");
}
const HE_MONTHS = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"];

// "today" instant -> the DEVICE's local calendar date (app works by the user's own timezone).
function ymd(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }
// A "YYYY-MM-DD" string is a pure calendar date. Parse/format/compute it in UTC so date math
// never shifts with the device timezone (a UTC-midnight Date read with local getters breaks west of UTC).
function pad2(n) { return String(n).padStart(2, "0"); }
function parseDay(dateStr) { const [y, m, d] = (dateStr || "").split("-").map(Number); return new Date(Date.UTC(y || 1970, (m || 1) - 1, d || 1)); }
function fmtDay(d) { return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`; }
function addDays(dateStr, n) { const d = parseDay(dateStr); d.setUTCDate(d.getUTCDate() + n); return fmtDay(d); }
// הזזת שעון לכלי הבדיקות בלבד, כדי שאפשר יהיה לדמות מעבר חצות בלי לחכות
// לחצות ובלי לגעת בשעון של הטלפון. בייצור זה תמיד אפס.
let DEV_CLOCK_SHIFT = 0;
function nowDate() {
  // בייצור זה פשוט עכשיו. **בסרגל הבדיקות היום המדומה הוא הבסיס**, ולכן היום
  // המדומה אינו נדרס בתאריך האמיתי, וכפתור "מעבר חצות" מזיז אותו יממה קדימה
  // ומפעיל בדיוק את אותו מסלול שרץ בחצות אמיתית.
  if (!DEV) return new Date(Date.now() + DEV_CLOCK_SHIFT);
  const t = parseDay(TODAY);
  const base = new Date(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate(), 12, 0, 0);
  return new Date(base.getTime() + DEV_CLOCK_SHIFT);
}
function relLabel(dateStr) {
  const today = ymd(nowDate());
  if (dateStr === today) return "היום";
  if (dateStr === addDays(today, -1)) return "אתמול";
  return null;
}
function prettyDate(dateStr) {
  const d = parseDay(dateStr);
  return `${HE_DAYS[d.getUTCDay()]}, ${d.getUTCDate()} ב${HE_MONTHS[d.getUTCMonth()]}`;
}
// ?dev=1 also sticks in localStorage, because an installed app always launches at the
// manifest start_url and drops the query string, so the test bar could never be used in
// the installed app where the iOS bugs actually live. ?dev=0 clears it again.
const DEV = (() => {
  try {
    const p = new URLSearchParams(window.location.search);
    if (p.has("dev")) {
      const on = p.get("dev") !== "0";
      try { on ? localStorage.setItem("myprime_dev", "1") : localStorage.removeItem("myprime_dev"); } catch (e) {}
      return on;
    }
    return localStorage.getItem("myprime_dev") === "1";
  } catch (e) { return false; }
})();
// Course content module ("הסרטונים שלך היום"). Dev-only for now so the pilot
// women never see it; flip to `true` when it is ready to ship to users.
const CONTENT_ENABLED = true;
const TODAY = (() => {
  try {
    if (DEV) {
      const o = window.localStorage.getItem("myprime_dev_today");
      if (o && /^\d{4}-\d{2}-\d{2}$/.test(o)) return o; // dev-only simulated "today"
    }
  } catch (e) {}
  return ymd(new Date());
})();
function sundayOf(dateStr) { const d = parseDay(dateStr); d.setUTCDate(d.getUTCDate() - d.getUTCDay()); return fmtDay(d); }
function listSundays() {
  const base = sundayOf(TODAY);
  const out = [];
  for (let i = -8; i <= 0; i++) {
    const v = addDays(base, i * 7);
    const d = parseDay(v);
    out.push({ value: v, label: `יום ראשון, ${d.getUTCDate()} ב${HE_MONTHS[d.getUTCMonth()]}` });
  }
  return out;
}
// Saturday comes back from dowOf as 0, not 7, so the day number used to be dropped from
// the label entirely and a week looked six days long. The programme is ten weeks of seven,
// so show it as day 7. And past week 10 there is no week 11 to speak of: the guided phase
// is over, she keeps her metrics and her content, so say that instead of counting on.
// A date the way she reads it out loud: "ראשון, 4 באוקטובר".
function ilDate(d) {
  if (!d) return "";
  const t = parseDay(d);
  return `${HE_DAYS_FULL[t.getUTCDay()]}, ${t.getUTCDate()} ב${HE_MONTHS[t.getUTCMonth()]}`;
}

// v9.03: אחרי שבוע 10, נשות סמארט ומנויות מקבלות "אחרי 10 השבועות", כי אין להן ליווי.
// רון: "אחרי 10 השבועות לסמארט ולמנויות". 360 בלי מנוי נשארת עם הנוסח הישן.
// נקרא מהמכשיר, ממה שהשער כתב בכניסה האחרונה (`myprime_cont`, `myprime_sub_info`).
function afterTenLabel() {
  try {
    const sub = JSON.parse(localStorage.getItem("myprime_sub_info") || "null");
    if (sub && sub.until) return "אחרי 10 השבועות";
    const c = JSON.parse(localStorage.getItem("myprime_cont") || "null");
    if (c && c.track === "smart") return "אחרי 10 השבועות";
  } catch (e) {}
  return "שלב הליווי הסתיים";
}

function phaseLabel(week, dow) {
  if (week > 10) return afterTenLabel();
  return `שבוע ${week}, יום ${dow === 0 ? 7 : dow}`;
}

function programWeekFor(startDate, onDate) {
  if (!startDate) return 1;
  const diff = Math.floor((new Date(onDate) - new Date(startDate)) / 86400000);
  if (diff < 0) return 0;
  return Math.floor(diff / 7) + 1;
}
function programDayNumber(startDate, onDate) {
  if (!startDate) return 1;
  return Math.floor((new Date(onDate) - new Date(startDate)) / 86400000) + 1;
}
function unlockedOn(startDate, onDate, u) {
  return programDayNumber(startDate, onDate) >= (u.week - 1) * 7 + u.day;
}
const MACRO_UNLOCK = { week: 3, day: 4 };
const WATER_UNLOCK = { week: 3, day: 2 };
const SWEETS_UNLOCK = { week: 3, day: 5 };
const STEPS_UNLOCK = { week: 1, day: 2 };
const FIBER_TARGET = 25;
const DIET_OPTIONS = [
  { id: "הכל", emoji: "🍽️" },
  { id: "צמחוני", emoji: "🥗" },
  { id: "צמחוני + דגים", emoji: "🐟" },
  { id: "טבעוני", emoji: "🌱" },
  { id: "כשר", emoji: "✡️" },
  { id: "דל פחמימה", emoji: "🥑" },
  { id: "ים-תיכוני", emoji: "🫒" },
];
const SENSITIVITY_OPTIONS = ["גלוטן", "חלב / לקטוז", "ביצים", "אגוזים", "בוטנים", "סויה", "דגים", "שומשום"];
const WANT_OPTIONS = [{ id: "ארוחה מלאה", emoji: "🍽️" }, { id: "משהו קל", emoji: "🥗" }, { id: "חטיף", emoji: "🍎" }, { id: "משקה", emoji: "🥤" }];
// Day of week for a date: 1=ראשון(Sun) .. 6=שישי(Fri), 0=שבת(Sat, rest day).
function dowOf(dateStr) { const g = parseDay(dateStr).getUTCDay(); return g === 6 ? 0 : g + 1; }
// Baseline = her average daily steps over week 1 (measured from day 2 onward).
function stepBaseline(stepsByDate, startDate) {
  let sum = 0, n = 0;
  // Week-1 days 2..7 (Mon..Sat). Saturday (day 7) is included if she logged it - some fill it, some don't.
  for (let d = 2; d <= 7; d++) { const s = (stepsByDate && stepsByDate[addDays(startDate, d - 1)]) || 0; if (s > 0) { sum += s; n++; } }
  return n ? Math.ceil(sum / n / 100) * 100 : null;
}
// Cumulative step-goal offset above baseline: +2000 (w2-3), +4000 (w4-5), +5000 (w6-7), +6000 (w8+).
function stepGoalCumOffset(week) { return week >= 8 ? 6000 : week >= 6 ? 5000 : week >= 4 ? 4000 : week >= 2 ? 2000 : 0; }
// Single source of truth for the daily step goal shown everywhere (day ring, report, profile).
// null = still measuring (week 1, or no baseline data yet).
function effectiveStepGoal(stepGoal, week) {
  return week < 2 ? null : (stepGoal != null ? stepGoal : null);
}
// 7-day rolling average of daily steps ending at `date` (only days with data; week 1: from when she started).
function steps7avg(stepsByDate, date) {
  let sum = 0, n = 0;
  for (let i = 0; i < 7; i++) { const s = (stepsByDate && stepsByDate[addDays(date, -i)]) || 0; if (s > 0) { sum += s; n++; } }
  return n ? Math.round(sum / n) : 0;
}
// Same rolling window, but also returns how many days actually had data (for the "ממוצע N ימים" label, capped at 7).
function steps7stats(stepsByDate, date) {
  let sum = 0, n = 0;
  for (let i = 0; i < 7; i++) { const s = (stepsByDate && stepsByDate[addDays(date, -i)]) || 0; if (s > 0) { sum += s; n++; } }
  return { avg: n ? Math.round(sum / n) : 0, n };
}
// Detect the phone platform so we can show the matching health-app guide.
function detectPlatform() {
  if (typeof navigator === "undefined") return "other";
  const ua = (navigator.userAgent || "").toLowerCase();
  if (/iphone|ipad|ipod/.test(ua)) return "ios";
  if (/android/.test(ua)) return "android";
  return "other";
}
// PDF guides for finding the step count in the phone's health app.
// OWNER: drop the two PDFs in /public/guides and fill the paths (or external URLs). Empty string = link hidden.
// In-app step guides: the two instruction images per platform (shown inside the app, no external link).
// OWNER: drop the 4 images in /public/guides. Empty images array = guide hidden for that platform.
const STEP_GUIDES = {
  ios: { app: "Apple Health", images: ["/guides/apple-1.png", "/guides/apple-2.png"] },
  android: { app: "Samsung Health", images: ["/guides/samsung-1.png", "/guides/samsung-2.png"] },
};
// The guide for the current device. No cross-platform fallback - an iPhone must never get the Samsung guide.
function currentStepGuide() {
  const g = STEP_GUIDES[detectPlatform()];
  return g && g.images && g.images.length ? g : null;
}
// Free pedometer apps for women who do not have the built-in health app (e.g. non-Samsung Android) or are on another device.
const STEP_APPS = {
  android: { name: "Pedometer - Step Counter", url: "https://play.google.com/store/apps/details?id=pedometer.steptracker.calorieburner.stepcounter" },
  ios: { name: "StepsApp", url: "https://apps.apple.com/il/app/stepsapp-pedometer/id1037595083" },
};
function stepAppFor(platform) { return STEP_APPS[platform] || null; }
// Sundays when the running goal goes up, and by how much.
const STEP_BUMP_WEEKS = { 2: 2000, 4: 2000, 6: 1000, 8: 1000 };
function highestBumpAtOrBelow(week) { let h = 0; for (const w of [2, 4, 6, 8]) if (w <= week) h = w; return h; }
// What step-goal action is pending for this week: set the baseline (first time), or accept an increase.
function pendingStepAction(profile, week, ackWeek) {
  if (week < 2) return null;
  if (profile.stepBaseline == null) return { kind: "baseline" };
  for (const w of [4, 6, 8]) if (w <= week && w > ackWeek) return { kind: "increase", week: w, inc: STEP_BUMP_WEEKS[w] };
  return null;
}

/* ============================================================
   DAILY PROGRESS TRACKER (check-in module)
   ============================================================ */
// Master switch - set to false to hide the whole tracker everywhere.
const TRACKER_ENABLED = true;
// Show the fat/carbs/fiber strip under the rings. Off for now (kept for future).
const CHECKIN_UNLOCK = { week: 1, day: 3 };

/* ============================================================
   נתוני שימוש, לניתוח מקרו של התוכנית
   רון, 28 באוגוסט 2026: "אני רוצה לדעת איפה הן נופלות, איזה משימות קשה להן
   איתן, ולראות גרף התקדמות." מסך ההסכמה אומר שהחברה **אינה אוספת מידע אישי**
   ו**אוספת נתוני שימוש באפליקציה בלבד**, וזה בדיוק הגבול שנשמר כאן:
   נספר מה היא עשתה באפליקציה, ולעולם לא הערכים עצמם. "סימנה שעות שינה" נספר,
   "ישנה 4 שעות" לא. וכך גם מזון, משקל, היקפים ושיחות ה-AI, שאינם עוזבים את
   המכשיר שלה.
   ============================================================ */
const USAGE_KEY = "mp_usage_v1";
const USAGE_KEEP_DAYS = 120;      // חלון הימים שנשמר על המכשיר, כדי שלא יגדל בלי סוף
function usageLoad() { try { return JSON.parse(localStorage.getItem(USAGE_KEY) || "{}") || {}; } catch (e) { return {}; } }
function usageSave(u) { try { localStorage.setItem(USAGE_KEY, JSON.stringify(u)); } catch (e) {} }
// שומר רק את החלון האחרון, לפי מפתח תאריך
function usageTrim(map, keepFrom) {
  const out = {};
  Object.keys(map || {}).forEach((k) => { if (k >= keepFrom) out[k] = map[k]; });
  return out;
}
// יום שבו היא פתחה את האפליקציה, והשעה שבה. זה הנתון החזק ביותר לנשירה.
function usageOpened(today) {
  const u = usageLoad();
  const keepFrom = addDays(today, -USAGE_KEEP_DAYS);
  u.opens = usageTrim(u.opens, keepFrom);
  u.opens[today] = Math.min(999, (u.opens[today] || 0) + 1);
  u.mins = usageTrim(u.mins, keepFrom);
  u.hours = Array.isArray(u.hours) && u.hours.length === 24 ? u.hours : Array(24).fill(0);
  const h = new Date().getHours();
  u.hours[h] = Math.min(99999, (u.hours[h] || 0) + 1);
  usageSave(u);
}
// דקות באפליקציה, נצברות על המכשיר ונשלחות בטעינה הבאה. נספרות רק כשהמסך גלוי.
function usageAddSeconds(today, sec) {
  if (!(sec > 0)) return;
  const u = usageLoad();
  u.mins = u.mins || {};
  u.mins[today] = Math.min(1440, Math.round(((u.mins[today] || 0) * 60 + sec) / 60));
  usageSave(u);
}
// שימוש בכלי מסוים. מונה בלבד, בלי מה שהוקלד ובלי מה שנבחר.
// v9.51: השער רושם את הפעם הראשונה שנכנסה מהאפליקציה המותקנת, לשדה "מצב התקנה" במניצ'ט.
function instParam() {
  try {
    const st = (typeof window !== "undefined" && window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) || (typeof navigator !== "undefined" && navigator.standalone === true);
    return st ? "&inst=1" : "";
  } catch (e) { return ""; }
}

function usageBump(key) {
  const u = usageLoad();
  u.feat = u.feat || {};
  u.feat[key] = Math.min(99999, (u.feat[key] || 0) + 1);
  usageSave(u);
}
// חברה מביאה חברה: היום שבו כרטיס ההזמנה הוצג לה במסך המדליה. v8.48, באישור רון.
function usageRefShown(day) {
  const u = usageLoad();
  if (!u.refShown) u.refShown = day;
  usageSave(u);
}
   // starts on day 3 of week 1
const CHECKIN_REVEAL_HOUR = 0;                // 0 = daily report available all day (set to 19 to lock until 19:00)
const MEDAL_SRC = "/medal.png";
function trophyForWeek(w, level) {
  const sil = level === "silver" ? "-silver" : "";
  if (w >= 10) return "/medals/trophy-champion" + sil + ".webp";
  return "/medals/trophy-" + Math.max(1, Math.min(9, w)) + sil + ".webp";
}
// Pulls the values the app already tracks so she is not asked twice.
function autoStatusFor(date, stepsByDate, waterByDate, log, targets, cupMl, activityLog) {
  const steps = (stepsByDate && stepsByDate[date]) || 0;
  const cups = Math.round((waterMlOf(waterByDate ? waterByDate[date] : 0) / (cupMl || DEFAULT_CUP_ML)) * 10) / 10;
  const dayLog = (log || []).filter((e) => e.date === date);
  const proteinHad = dayLog.reduce((s, e) => s + (e.p || 0), 0);
  // **ההשוואה המדויקת כאן מעולם לא ירתה.** הפעילות נשמרת עם משך הזמן בתוך השם,
  // כלומר "אימון כוח 30 דק׳", והכלל חיפש "אימון כוח" בלבד. שתי המחרוזות אינן
  // זהות, ולכן הסימון האוטומטי לא עבד אצל אף אחת מהיום הראשון. משתתפת דיווחה
  // על זה ב-2 בספטמבר 2026: "אם דיווחתי אימון כוח האינדיקציה צריכה להתמלא
  // אוטומטית כמו שאחרי שהזנתי מספר צעדים".
  //
  // מעכשיו הפעילות נושאת סימן משלה, ו**תחילת השם נבדקת גם היא** כדי שאימונים
  // שהיא כבר דיווחה בעבר ייתפסו ולא רק אלה שמכאן והלאה.
  const strengthLogged = (activityLog || []).some((a) => a.date === date &&
    (a.strength === true || String(a.name || "").startsWith("אימון כוח")));
  return {
    steps: steps > 0 ? steps : null,
    water: cups > 0 ? cups : null,
    journal: dayLog.length > 0,
    protein: !!(targets && targets.protein && proteinHad >= targets.protein * 0.95),
    strengthLogged,
  };
}
// A day is auto-marked complete (_done) by an effect in App the moment every
// active task is done - no button. _done also drives the medal/trophy counts.

// How many days in a row she has closed, counting back from the last day she closed.
//
// Two rules that matter more than the arithmetic:
// Shabbat neither counts nor breaks. She gets no notification that day by design, and
// breaking her streak over a day we ourselves gave her would be unfair.
// Nothing is stored: the run is recomputed from her diary every time. That is what lets
// a late fill at 22:00, or a day filled in retroactively tomorrow, keep the streak whole.
function doneStreak(checkins, startDate, today) {
  if (!startDate || !checkins) return 0;
  const done = (d) => !!(checkins[d] && checkins[d]._done);
  let d = today;
  while (d >= startDate && !done(d)) d = addDays(d, -1);
  if (d < startDate) return 0;
  let n = 0;
  while (d >= startDate) {
    if (done(d)) n++;
    else if (dowOf(d) !== 0) break;
    d = addDays(d, -1);
  }
  return n;
}

// The line under the medal, and the sentence under it. Both move on cycles of a different
// length - 7 sentences, 10 emoji, her name every third - so the same pairing only comes
// back around after 70 days and it never reads as a template.
const CHEER_LINES = ["המשיכי כך", "ממש יפה", "את בדרך הנכונה", "כל הכבוד לך", "אלופה!", "גאה בך", "את בפריים שלך"];
const CHEER_EMOJI = ["🌸", "🌷", "🌼", "💐", "🥇", "🏆", "✨", "👏", "❤️", "💜"];
const CHEER_MILESTONES = {
  10: { t: "זה כבר לא מקרי", e: "🏆" },
  20: { t: "זה כבר חלק מהיום שלך", e: "❤️" },
  30: { t: "חודש שלם שלא ויתרת על עצמך", e: "🎉" },
  40: { t: "זה כבר הרגל ולא מאמץ", e: "✨" },
  50: { t: "זה כבר מי שאת", e: "💜" },
  60: { t: "את בפריים שלך", e: "💐" },
};
function cheerFor(streak, name) {
  const nm = (name || "").trim();
  const ms = CHEER_MILESTONES[streak];
  // A milestone always carries her name. It is rare enough that it lands as a personal note.
  if (ms) return { streak, text: `${nm ? nm + ", " : ""}${ms.t} ${ms.e}` };
  if (streak < 2) return { streak: 0, text: `כל הכבוד${nm ? ", " + nm : ""}. עוד יום שהשלמת, אני איתך 💜` };
  // Milestone days are skipped when counting position, so the three cycles keep their
  // order across a milestone instead of jumping a slot on the day after one.
  let i = streak - 1;
  for (const k in CHEER_MILESTONES) if (Number(k) < streak) i--;
  const line = CHEER_LINES[i % CHEER_LINES.length];
  const emoji = CHEER_EMOJI[i % CHEER_EMOJI.length];
  return { streak, text: `${i % 3 === 2 && nm ? nm + ", " : ""}${line} ${emoji}` };
}
// Whether a task reads as "done" (a positive, for the warm count).
function taskDone(task, answers, auto) {
  if (task.auto) {
    if (task.auto === "steps") return auto.steps != null;
    if (task.auto === "water") return auto.water != null;
    if (task.auto === "journal") return auto.journal;
    // **החלבון הוא היחיד מבין הארבעה שנשען על הצלחה ולא על דיווח.** צעדים, מים
    // ויומן מסתמנים ברגע שהיא הזינה משהו. לכן מי שלא תיעדה את כל מה שאכלה נחשבה
    // כמי שלא הגיעה לחלבון, לא סגרה את היום, לא קיבלה מדליה, והרצף שלה נשבר.
    // עכשיו הווי עדיין ניתן לבד למי שהגיעה, ומי שלא יכולה לסמן בעצמה. אותו דפוס
    // בדיוק כמו הסרטונים: מסומן אוטומטית, ואפשר גם לסמן ידנית.
    if (task.auto === "protein") return auto.protein || answers[task.id] === true;
  }
  const v = answers[task.id];
  // Strength: done if she logged an "אימון כוח" activity that day, or checked it manually.
  if (task.id === "strength" && auto && auto.strengthLogged) return true;
  if (task.type === "number") return v != null && v > 0;
  return v === true;
}
// v8.40. רון, 2.11.2026: "מאשר, 35 דקות אחרי השקיעה". אצל שומרת שבת, השבת נפתחת להזנה
// 35 דקות אחרי השקיעה ביום עצמו, ושבת שעברה פתוחה תמיד. **המשימות לא נגעו**: לשבת אין
// משימות אצלה, ולכן אין מדליה ושום חישוב של גביע או רצף לא זז. נפתח רק היומן עצמו.
const SHABBAT_OUT_MIN = 35;
function shabbatOutAt(iso) { return sunsetUTC(iso).getTime() + SHABBAT_OUT_MIN * 60000; }
function shabbatLocked(keepShabbat, iso, today, nowMs) {
  if (!keepShabbat || parseDay(iso).getUTCDay() !== 6) return false;
  if (iso < today) return false;
  if (iso > today) return true;
  return nowMs < shabbatOutAt(iso);
}
// Tasks shown for a given date. Saturday (dow 0): rest for Shabbat-keepers (none),
// otherwise the same daily tasks as the Friday before it (activeTasks for dow 6).
function tasksForDate(startDate, date, keepShabbat, fasting) {
  const wk = Math.min(programWeekFor(startDate, date), 10);
  const dw = dowOf(date);
  let list = dw === 0 ? (keepShabbat ? [] : activeTasks(wk, 6)) : activeTasks(wk, dw);
  if (!fasting) list = list.filter((t) => t.id !== "fasting"); // fasting shows only if she opted in
  return list;
}
// A day is complete (earns a medal) when every REQUIRED active task is done - automatically,
// no "I finished" button needed. Optional tasks (e.g. fasting) never block completion.
function dayComplete(startDate, date, keepShabbat, checkins, stepsByDate, waterByDate, log, targets, cupMl, activityLog) {
  if (!TRACKER_ENABLED) return false;
  if (!unlockedOn(startDate, date, CHECKIN_UNLOCK)) return false;
  const ts = tasksForDate(startDate, date, keepShabbat).filter((t) => !t.optional);
  if (!ts.length) return false;
  const ans = (checkins && checkins[date]) || {};
  const au = autoStatusFor(date, stepsByDate, waterByDate, log, targets, cupMl, activityLog);
  return ts.every((t) => taskDone(t, ans, au));
}
// How many required tasks a day is still short of. Used for the line she sees after making
// up yesterday's strength workout: ticking it and seeing nothing happen reads as a dead button.
function remainingRequired(startDate, date, keepShabbat, checkins, stepsByDate, waterByDate, log, targets, cupMl, activityLog) {
  const ts = tasksForDate(startDate, date, keepShabbat).filter((t) => !t.optional);
  const ans = (checkins && checkins[date]) || {};
  const au = autoStatusFor(date, stepsByDate, waterByDate, log, targets, cupMl, activityLog);
  return ts.filter((t) => !taskDone(t, ans, au)).length;
}
// מה חסר לגביע של שבוע מסוים, יום-יום. אותו מסלול בדיוק שסוגר יום ונותן מדליה,
// ולכן אין כאן חישוב שני שיכול להתפצל ממנו. שבת אינה נדרשת, בדיוק כמו בגביע.
function missingForWeek(week, startDate, today, keepShabbat, checkins, stepsByDate, waterByDate, log, targets, cupMl, activityLog) {
  const out = [];
  for (let dnum = Math.max((week - 1) * 7 + 1, 3); dnum <= week * 7; dnum++) {
    const date = addDays(startDate, dnum - 1);
    if (date > today) break;
    if (parseDay(date).getUTCDay() === 6) continue;
    if (!unlockedOn(startDate, date, CHECKIN_UNLOCK)) continue;
    const ts = tasksForDate(startDate, date, keepShabbat).filter((t) => !t.optional);
    if (!ts.length) continue;
    const ans = (checkins && checkins[date]) || {};
    const au = autoStatusFor(date, stepsByDate, waterByDate, log, targets, cupMl, activityLog);
    const miss = ts.filter((t) => !taskDone(t, ans, au)).map((t) => t.label);
    if (miss.length) out.push({ date, tasks: miss });
  }
  return out;
}
const seedEntry = (id, date, meal, foodId, g, source = "verified") => {
  const f = FOOD_BY_ID[foodId];
  return { id, date, meal, name: f.name, g, source, ...nutritionFor(f, g) };
};
const INITIAL_LOG = [
  seedEntry("e1", TODAY, "בוקר", "oat", 60),
  seedEntry("e2", TODAY, "בוקר", "cof", 150),
  seedEntry("e3", TODAY, "ביניים בוקר", "ban", 118),
  seedEntry("e4", TODAY, "צהריים", "chk", 120),
  seedEntry("e5", TODAY, "צהריים", "rice", 158),
  seedEntry("e6", addDays(TODAY, -1), "בוקר", "oat", 60),
  seedEntry("e7", addDays(TODAY, -1), "צהריים", "chk", 140),
  seedEntry("e8", addDays(TODAY, -1), "ערב", "cot", 100),
];
function initWeights(currentKg, startDate) {
  return [{ date: startDate, kg: Math.round(currentKg * 10) / 10 }];
}

/* ============================================================
   THEME - feminine rose palette
   ============================================================ */
const C = {
  // רון, 28 באוגוסט 2026: "כל הטקסטים האפורים האלה... לא מספיק שהם קטנים הם גם
  // אפרפרים, וזה לא מתאים לקהל היעד שלנו. אני רוצה אותם שחורים." לכן sub ו-faint
  // הם אותו שחור כמו ink, וההיררכיה נשמרת בגודל הפונט ובמשקל בלבד. זו אותה החלטה
  // שכבר התקבלה על מסך הניהול ב-v4.96.
  bg: "#FAF3F4", panel: "#FFFFFF", ink: "#3A2B30", sub: "#3A2B30", faint: "#3A2B30",
  line: "#F1E4E7",
  brand: "#D45D79", brandD: "#A8425C", brandBg: "#FBE9EE",
  macroP: "#7E4FB5", proteinTrack: "#EBE1F7", macroF: "#E0986A", macroC: "#A87BB5",
  amber: "#C77A3C", amberBg: "#FBEEDF",
  info: "#9C6BA6",
  // "עמדה ביעד" בגרף הקלוריות. הצבע הראשי של האפליקציה הוא ורוד-אדום, ובתוך גרף
  // שיש בו גם סגול וגם כתום העין קוראת אותו כאזהרה. זה הירוק שכבר משמש כאן למצב
  // מאושר (תג "מאומת", ו"ההתקנה הסתיימה"), ולכן אינו שפה חדשה.
  ok: "#3B7A57", infoBg: "#F2E7F3",
  water: "#7E8DD6", waterBg: "#EBEDF8",
};
const fontStack = "'Rubik', system-ui, sans-serif";
export const VERSION = "9.53";
const STORAGE_KEY = "myprime_demo_state_v1";

/* ============================================================
   ENCRYPTED CLOUD BACKUP (end-to-end)
   The user's data is encrypted IN THE BROWSER with a key derived from her
   personal backup code (PBKDF2 -> AES-GCM). The server (Upstash) stores ONLY
   ciphertext + salt + iv. The code never leaves the device, so no one - not
   even MyPrime - can read the data. The code is kept in its own localStorage
   key so it is NOT part of the (backed-up) app state blob.
   ============================================================ */
const BK_CODE_KEY = "myprime_bk_code";
const BK_LAST_KEY = "myprime_bk_last";
// **כמה מחכים לשרת לפני שמוותרים, ונמדד שלוש פעמים ובכל פעם יצא גדול יותר.**
// ב-v7.19 שמתי 5 שניות מהראש. ב-v7.22 נמדד 9.9 שניות על קריאה ראשונה לשרת רדום
// ועליתי ל-15. **וב-18 בספטמבר 2026, על הגיבוי האמיתי של אילה נחום, נמדדו שלוש
// קריאות רצופות: 1.3 שניות, 0.8 שניות, ואחת שלא ענתה כלל תוך 30 שניות.**
//
// **וזה מה שקרה לה בפועל:** יש לה גיבוי מלא אצלנו, היא פתחה את האפליקציה,
// הקריאה לא הספיקה, **והמסך שמציע לה לשחזר לא הגיע.** היא נרשמה מחדש ואיבדה
// את הכל, עד שפתחה עוד פעם ובפעם הזאת השרת הספיק. **התפוגה היא הדבר היחיד
// שעמד בין אישה לבין הנתונים שלה.**
//
// **30 שניות, וזה לא מחיר על אף אחת:** כשהתשובה מגיעה מהר המסך ממשיך מיד, והמתנה
// ארוכה אינה עוצרת אף מסך, כי מסך ההרשמה מוצג ממילא והבדיקה רצה מאחוריו.
// **מי שמשלמת על תפוגה קצרה מדי היא רק מי שיש לה גיבוי, וזו בדיוק מי שאסור
// להפסיד.** מהכיוון השני אין שום נזק מקביל.
const BK_WAIT_MS = 30000;
// **שדה קוד הגיבוי אינו שדה סיסמה, וזה התיקון שעבד.** ב-v7.24 סימנתי את שבעת
// השדות `autoComplete="one-time-code"` והשארתי `type="password"`, **וזה נמדד ונכשל
// במחשב**: כרום ממלא כל שדה סיסמה באותו דומיין ומתעלם מהמאפיין הזה לגמרי. רון
// פתח את מסך השחזור ב-18 בספטמבר 2026 והשדה היה מלא שוב.
//
// **לכן השדה יוצא מעולם הסיסמאות של הדפדפן**, `type="text"`, וההסתרה נעשית ב-CSS
// ולא על ידי סוג השדה. **מה שלא זז: הקוד עדיין מוסתר בהקלדה**, וזו החלטה של רון.
// `data-1p-ignore` ו-`data-lpignore` אומרים את אותו הדבר למנהלי סיסמאות חיצוניים.
//
// **ומה שנגרר מזה, ונתפס בשאלה של רון "זה לא ישפיע על אף משתמשת קיימת":**
// בשדה סיסמה המקלדת אינה מגדילה אות ראשונה ואינה מתקנת מילים, **ובשדה טקסט
// היא כן.** כלומר אישה שבוחרת קוד בעצמה בטלפון הייתה מקבלת אות ראשונה גדולה
// בלי לשים לב, **ושני השדות היו מקבלים אותה ולכן מתאימים זה לזה ולא עוצרים
// אותה.** זה בדיוק הנזק של המילוי האוטומטי: הגיבוי נעול במפתח שהיא אינה
// מכירה. **ארבעת המאפיינים כאן מחזירים את ההתנהגות של שדה הסיסמה בדיוק.**
const CODE_FIELD = { type: "text", autoComplete: "off", autoCapitalize: "off", autoCorrect: "off", spellCheck: false, "data-1p-ignore": "", "data-lpignore": "true" };
const CODE_MASK = { WebkitTextSecurity: "disc", textSecurity: "disc" };
const bkSubtle = (typeof window !== "undefined" && window.crypto && window.crypto.subtle) ? window.crypto.subtle : null;
function bkGetCode() { try { return localStorage.getItem(BK_CODE_KEY) || ""; } catch (e) { return ""; } }
// **הקוד נקבע ברישום, והעלאה הראשונה עוד לא קרתה.** הסימון הזה מגשר בין השניים:
// `finishOnboarding` קובע אותו, וההעלאה הראשונה שרצה אחריו היא זו ששולחת את המייל
// ומנקה אותו. בלעדיו מי שבוחרת קוד ברישום לא הייתה מקבלת מייל לעולם, כי המנגנון
// האוטומטי יוצא מיד כשהגיבוי כבר מסומן כמופעל.
const BK_NOTIFY_KEY = "myprime_bk_notify";
function bkNotifyPending() { try { return localStorage.getItem(BK_NOTIFY_KEY) === "1"; } catch (e) { return false; } }
function bkSetNotifyPending(on) { try { if (on) localStorage.setItem(BK_NOTIFY_KEY, "1"); else localStorage.removeItem(BK_NOTIFY_KEY); } catch (e) {} }
function bkSetCode(code) { try { if (code) localStorage.setItem(BK_CODE_KEY, code); else localStorage.removeItem(BK_CODE_KEY); } catch (e) {} }
function bkB64(buf) { let s = ""; const b = new Uint8Array(buf); for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return btoa(s); }
function bkUnb64(str) { const s = atob(str); const b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); return b; }
async function bkDeriveKey(code, salt) {
  const base = await bkSubtle.importKey("raw", new TextEncoder().encode(code), { name: "PBKDF2" }, false, ["deriveKey"]);
  return bkSubtle.deriveKey({ name: "PBKDF2", salt, iterations: 150000, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
async function bkEncrypt(code, plaintext) {
  const salt = window.crypto.getRandomValues(new Uint8Array(16));
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const key = await bkDeriveKey(code, salt);
  const ct = await bkSubtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(plaintext));
  return { ct: bkB64(ct), salt: bkB64(salt), iv: bkB64(iv), v: 1 };
}
async function bkDecrypt(code, blob) {
  const key = await bkDeriveKey(code, bkUnb64(blob.salt));
  const pt = await bkSubtle.decrypt({ name: "AES-GCM", iv: bkUnb64(blob.iv) }, key, bkUnb64(blob.ct));
  return new TextDecoder().decode(pt);
}
// `notify` הוא המקרה היחיד שבו הקוד עצמו עוזב את המכשיר, והוא נשלח כדי שהשרת
// יוכל להרכיב ממנו מייל אחד ולשכוח אותו. זה קורה בדיוק פעמיים בחיים של אישה:
// כשהגיבוי נוצר, וכשהיא משנה את הקוד בעצמה. **בכל גיבוי רגיל, וזה מה שרץ אחרי
// כל שינוי ביומן, נשלח טקסט מוצפן בלבד ושום מפתח.**
async function bkUpload(email, code, plaintext, notify = false) {
  if (!bkSubtle) return false;
  const blob = await bkEncrypt(code, plaintext);
  const payload = notify ? { email, blob, code, notify: 1 } : { email, blob };
  const r = await fetch("/api/backup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
  if (!r.ok) return false;
  const d = await r.json().catch(() => ({}));
  return !!d.ok;
}
// v7.75: סימוני הסרטונים (וי, מועדפים, מונה צפיות) נשמרים במפתחות נפרדים של
// מודול התוכן, ולכן עד כאן לא נסעו בגיבוי, ושחזור החזיר יומן בלי הווים. איריס.
// הם נארזים לתוך אותו טקסט מוצפן תחת `_content`. גיבוי ישן בלי השדה הזה משוחזר
// בדיוק כמו קודם. `mp_glow_key_v2` נוסע איתם, אחרת שחזור היה מריץ שוב את ההמרה
// של v7.06 על מפתחות שכבר הומרו.
const BK_CONTENT_KEYS = ["mp_content_done_v1", "mp_content_fav_v1", "mp_content_views_v1", "mp_glow_key_v2"];
function bkPack() {
  const raw = localStorage.getItem(STORAGE_KEY);
  try {
    const o = JSON.parse(raw);
    if (!o || typeof o !== "object" || Array.isArray(o)) return raw;
    const c = {};
    for (const k of BK_CONTENT_KEYS) { const v = localStorage.getItem(k); if (v != null) c[k] = v; }
    if (Object.keys(c).length) o._content = c;
    return JSON.stringify(o);
  } catch (e) { return raw; }
}
function bkUnpack(plaintext) {
  try {
    const o = JSON.parse(plaintext);
    if (!o || typeof o !== "object" || Array.isArray(o) || !o._content) return plaintext;
    const c = o._content;
    delete o._content;
    if (c && typeof c === "object") {
      for (const k of BK_CONTENT_KEYS) { if (typeof c[k] === "string") { try { localStorage.setItem(k, c[k]); } catch (e) {} } }
    }
    return JSON.stringify(o);
  } catch (e) { return plaintext; }
}
// `timeoutMs` קיים בשביל שני המסלולים שחוסמים אישה על המסך בזמן שהם מחכים
// לתשובה: הבדיקה שרצה מאחורי מסך הפתיחה, וזו שעוצרת בסיום ההרשמה. **בלי תפוגה,
// שרת שלא עונה משאיר אותה על "טוען..." בלי דרך להתקדם**, ובסיום ההרשמה זה בדיוק
// הרגע הכי רגיש שיש. בלי הפרמטר ההתנהגות זהה למה שהייתה, כלומר בלי תפוגה.
// הבקשה לשער בפתיחה, עם תקרת זמן. **20 שניות, החלטת רון ב-22.10.2026**: השער עונה
// בדרך כלל בכשנייה, ובקריאה הראשונה אחרי העלאה נמדדו פעם אחת 11.3 שניות.
// `mp_access_timeout` במכשיר מקצר אותה, לבדיקות בלבד.
const ACCESS_TIMEOUT_MS = (() => { try { const v = +localStorage.getItem("mp_access_timeout"); return v > 0 ? v : 20000; } catch (e) { return 20000; } })();
async function fetchAccessOnce(url) {
  const ctl = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => { try { ctl.abort(); } catch (e) {} }, ACCESS_TIMEOUT_MS) : null;
  // גם קריאת הגוף בתוך התקרה, כי חיבור יכול להיתקע גם אחרי שהכותרות הגיעו.
  try { const r = await fetch(url, ctl ? { signal: ctl.signal } : undefined); return await r.json(); }
  finally { if (timer) clearTimeout(timer); }
}
async function bkFetch(email, timeoutMs) {
  let timer = null;
  try {
    const ctl = timeoutMs && typeof AbortController !== "undefined" ? new AbortController() : null;
    if (ctl) timer = setTimeout(() => { try { ctl.abort(); } catch (e) {} }, timeoutMs);
    const r = await fetch(`/api/backup?email=${encodeURIComponent(email)}`, ctl ? { signal: ctl.signal } : undefined);
    if (!r.ok) return { exists: false, failed: true };
    const d = await r.json();
    // **`failed` מבדיל בין "בדקנו ואין לה" לבין "לא הצלחנו לבדוק", ושתי התשובות
    // האלה היו זהות עד כאן.** בלי ההבחנה הזאת מסך ההרשמה היה חייב לשאול כל אישה
    // חדשה אם היו לה נתונים קודם, גם כשהשרת כבר ענה שאין לה. רון: "למה זה שואל
    // אותי את השאלה הזאת אם זה פעם ראשונה שאני נכנס."
    return d && d.ok === false ? { ...d, exists: false, failed: true } : d;
  } catch (e) { return { exists: false, failed: true }; }
  finally { if (timer) clearTimeout(timer); }
}
// Auto-generated backup code, for women who never opened the backup screen.
// Uppercase only, without the characters that are easy to misread on a phone
// (I, O, 0, 1), and split in two groups so it can be read off the screen and
// typed by hand on a new device.
function bkMakeCode() {
  const abc = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const buf = window.crypto.getRandomValues(new Uint8Array(8));
  let s = "";
  for (let i = 0; i < 8; i++) { if (i === 4) s += "-"; s += abc[buf[i] % abc.length]; }
  return s;
}

/* ============================================================
   PRIMITIVES
   ============================================================ */
function Ring({ consumed, budget, size = 132, onPlus }) {
  const r = 54, circ = 2 * Math.PI * r;
  const frac = Math.max(0, Math.min(1, budget > 0 ? consumed / budget : 0));
  const remaining = Math.round(budget - consumed);
  const over = remaining < 0;
  const svg = (
    <svg width={size} height={size} viewBox="0 0 132 132">
      <circle cx="66" cy="66" r={r} fill="none" stroke={C.line} strokeWidth="10" />
      <circle cx="66" cy="66" r={r} fill="none" stroke={over ? C.amber : C.brand} strokeWidth="10"
        strokeLinecap="round" strokeDasharray={circ} strokeDashoffset={circ * (1 - frac)}
        transform="rotate(-90 66 66)" style={{ transition: "stroke-dashoffset .5s ease" }} />
      <text x="66" y="40" textAnchor="middle" style={{ fontSize: 12.5, fontWeight: 600, fill: C.sub }}>צרכת</text>
      <text x="66" y="64" textAnchor="middle" style={{ fontSize: 26, fontWeight: 700, fill: C.ink }}>{Math.round(consumed).toLocaleString()}</text>
      <text x="66" y="83" textAnchor="middle" style={{ fontSize: 14.5, fontWeight: 700, fill: over ? C.amber : C.brand }}>קלוריות</text>
      <text x="66" y="97" textAnchor="middle" style={{ fontSize: 11, fill: over ? C.amber : C.sub }}>{over ? `מעל היעד (${Math.round(budget).toLocaleString()})` : `מתוך ${Math.round(budget).toLocaleString()}`}</text>
    </svg>
  );
  if (!onPlus) return svg;
  return (
    <div style={{ position: "relative", width: size, height: size }}>
      {svg}
      <button onClick={onPlus} aria-label="הוספה לתקציב" style={{ position: "absolute", bottom: 0, left: "50%", transform: "translateX(-50%)", width: 30, height: 30, borderRadius: "50%", background: C.brand, color: "#fff", border: `2px solid ${C.panel}`, boxShadow: "0 2px 6px rgba(0,0,0,0.18)", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}><Plus size={17} /></button>
    </div>
  );
}
function ProteinRing({ consumed, target, size = 124 }) {
  const r = 54, circ = 2 * Math.PI * r;
  const frac = Math.max(0, Math.min(1, target > 0 ? consumed / target : 0));
  const eaten = Math.round(consumed);
  const done = target > 0 && consumed >= target;
  return (
    <svg width={size} height={size} viewBox="0 0 132 132">
      <circle cx="66" cy="66" r={r} fill="none" stroke={C.proteinTrack} strokeWidth="10" />
      <circle cx="66" cy="66" r={r} fill="none" stroke={C.macroP} strokeWidth="10"
        strokeLinecap="round" strokeDasharray={circ} strokeDashoffset={circ * (1 - frac)}
        transform="rotate(-90 66 66)" style={{ transition: "stroke-dashoffset .5s ease" }} />
      <text x="66" y="40" textAnchor="middle" style={{ fontSize: 12.5, fontWeight: 600, fill: C.sub }}>צרכת</text>
      <text x="66" y="64" textAnchor="middle" style={{ fontSize: 26, fontWeight: 700, fill: C.ink }}>{eaten}<tspan style={{ fontSize: 14, fill: C.sub }}> ג׳</tspan></text>
      <text x="66" y="83" textAnchor="middle" style={{ fontSize: 14.5, fontWeight: 700, fill: C.macroP }}>חלבון</text>
      <text x="66" y="97" textAnchor="middle" style={{ fontSize: 11, fill: C.sub }}>{done ? "הגעת ליעד!" : `מתוך ${Math.round(target)}`}</text>
    </svg>
  );
}
function MetricRing({ value, goal, color, track, label, sub, onPlus, size = 130, bigText, verb }) {
  const r = 54, circ = 2 * Math.PI * r;
  const frac = Math.max(0, Math.min(1, goal > 0 ? value / goal : 0));
  const done = goal > 0 && value >= goal;
  return (
    <div style={{ position: "relative", width: size, height: size }}>
      <svg width={size} height={size} viewBox="0 0 132 132">
        <circle cx="66" cy="66" r={r} fill="none" stroke={track} strokeWidth="10" />
        <circle cx="66" cy="66" r={r} fill="none" stroke={color} strokeWidth="10"
          strokeLinecap="round" strokeDasharray={circ} strokeDashoffset={circ * (1 - frac)}
          transform="rotate(-90 66 66)" style={{ transition: "stroke-dashoffset .5s ease" }} />
        {verb && <text x="66" y="40" textAnchor="middle" style={{ fontSize: 12.5, fontWeight: 600, fill: C.sub }}>{verb}</text>}
        <text x="66" y="64" textAnchor="middle" style={{ fontSize: 26, fontWeight: 700, fill: C.ink }}>{bigText != null ? bigText : value.toLocaleString()}</text>
        <text x="66" y="83" textAnchor="middle" style={{ fontSize: 14.5, fontWeight: 700, fill: color }}>{label}</text>
        <text x="66" y="97" textAnchor="middle" style={{ fontSize: 11, fill: C.sub }}>{done ? "הגעת ליעד!" : sub}</text>
      </svg>
      {onPlus && (
        <button onClick={onPlus} aria-label={`עדכון ${label}`} style={{ position: "absolute", bottom: 0, left: "50%", transform: "translateX(-50%)", width: 30, height: 30, borderRadius: "50%", background: color, color: "#fff", border: `2px solid ${C.panel}`, boxShadow: "0 2px 6px rgba(0,0,0,0.18)", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}><Plus size={17} /></button>
      )}
    </div>
  );
}
function MacroCard({ label, value, target, color, emphasized, headline }) {
  const pct = target ? Math.max(0, Math.min(100, Math.round((value / target) * 100))) : 0;
  return (
    <div style={{ flex: 1, background: emphasized ? C.brandBg : C.bg, border: `1px solid ${emphasized ? C.brand : "transparent"}`, borderRadius: 12, padding: "10px 9px" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 5, marginBottom: 7 }}>
        <span style={{ width: 9, height: 9, borderRadius: "50%", background: color, flexShrink: 0 }} />
        <span style={{ fontSize: 15, color: emphasized ? C.brandD : C.sub, fontWeight: emphasized ? 600 : 400 }}>{label}</span>
      </div>
      {headline ? (
        <div style={{ fontSize: 22, fontWeight: 600, color: C.ink }}>{target}<span style={{ fontSize: 14, color: C.sub, fontWeight: 400 }}> ג׳</span></div>
      ) : (
        <>
          <div style={{ fontSize: 18, fontWeight: 600, color: C.ink }}>{value}<span style={{ fontSize: 13, color: C.faint, fontWeight: 400 }}> / {target} ג׳</span></div>
          <div style={{ height: 5, background: C.line, borderRadius: 3, marginTop: 7 }}><div style={{ width: `${pct}%`, height: 5, background: color, borderRadius: 3, transition: "width .4s" }} /></div>
        </>
      )}
    </div>
  );
}
function MacroRow({ p, f, c, tp, tf, tc, headline }) {
  return (
    <div style={{ display: "flex", gap: 8 }}>
      <MacroCard label="חלבון" value={p} target={tp} color={C.macroP} emphasized headline={headline} />
      <MacroCard label="שומן" value={f} target={tf} color={C.macroF} headline={headline} />
      <MacroCard label="פחמימות" value={c} target={tc} color={C.macroC} headline={headline} />
    </div>
  );
}
// The estimate disclaimer. Measured on 11 August 2026 (qa/macro-accuracy.mjs): given exact
// grams the engine is within ~7%, but described the way a woman actually writes, calories
// land ~23% low and fat ~31% low. Ron's call was not to nudge the numbers, because any
// correction is a guess on top of a guess and moves the women who DO state quantities too.
// So it is said out loud instead. One line by default, because a paragraph at the top of
// the logging screen would eat the chat; "לפרטים" opens the rest, ✕ closes it.
// Is she typing right now? Used only to hand the chat back the two lines the microphone
// hint takes while the keyboard is up. Deliberately based on focus and NOT on viewport
// arithmetic: the first version compared window.innerHeight to visualViewport.height, and
// on the very iPhone this was meant to help those two are equal while the keyboard is up,
// so it read "closed" and the hint stayed. Ron caught it in two screenshots with identical
// numbers and opposite results. A short grace period on blur stops it flickering while iOS
// animates the keyboard away.
function useTyping() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let t = null;
    const editable = (el) => {
      const tag = ((el && el.tagName) || "").toLowerCase();
      return tag === "input" || tag === "textarea" || (el && el.isContentEditable === true);
    };
    const onIn = (e) => { if (editable(e.target)) { clearTimeout(t); setOn(true); } };
    const onOut = () => { clearTimeout(t); t = setTimeout(() => setOn(false), 400); };
    document.addEventListener("focusin", onIn);
    document.addEventListener("focusout", onOut);
    return () => { clearTimeout(t); document.removeEventListener("focusin", onIn); document.removeEventListener("focusout", onOut); };
  }, []);
  return on;
}
function EstimateNote({ style }) {
  const [open, setOpen] = useState(false);
  return (
    <div style={{ background: C.amberBg, borderRadius: 10, padding: "8px 10px", ...style }}>
      {!open ? (
        <div style={{ fontSize: 13, color: C.amber, lineHeight: 1.5 }}>
          המספרים הם הערכה. <span onClick={() => setOpen(true)} style={{ fontWeight: 700, textDecoration: "underline", cursor: "pointer" }}>לפרטים</span>
        </div>
      ) : (
        <div style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
          <div style={{ fontSize: 13, color: C.amber, lineHeight: 1.6, flex: 1 }}>
            <div>המספרים כאן הם הערכה ולא מדידה.</div>
            <div style={{ marginTop: 6 }}>מה שהכי משפיע עליהם הוא הכמות שאכלת, ולכן ככל שתפרטי אותה (כף, כוס, פרוסה, גרמים), ההערכה תהיה קרובה יותר למה שבאמת היה בצלחת.</div>
            <div style={{ marginTop: 6 }}>מה שחשוב הוא המגמה לאורך הימים, ולא המספר המדויק של ארוחה אחת.</div>
          </div>
          <span onClick={() => setOpen(false)} aria-label="סגירה" style={{ fontSize: 17, lineHeight: 1, color: C.amber, cursor: "pointer", flexShrink: 0, padding: "0 2px" }}>✕</span>
        </div>
      )}
    </div>
  );
}
function WaterCard({ glasses, setGlasses }) {
  const liters = (glasses * 0.25).toString();
  return (
    <div style={{ border: `1px solid ${C.line}`, borderRadius: 12, padding: 12, marginBottom: 16 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
        <span style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 16, color: C.ink, fontWeight: 500 }}><Droplet size={16} color={C.water} /> מים</span>
        <span style={{ fontSize: 16, fontWeight: 600, color: C.ink }}>{liters} / 2 ליטר</span>
      </div>
      <div style={{ display: "flex", gap: 5 }}>
        {Array.from({ length: WATER_TARGET_GLASSES }).map((_, i) => {
          const filled = i < glasses;
          return (
            <button key={i} onClick={() => setGlasses(filled && i === glasses - 1 ? i : i + 1)}
              style={{ flex: 1, height: 32, borderRadius: 8, border: `1px solid ${filled ? C.water : C.line}`, background: filled ? C.waterBg : "transparent", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <Droplet size={15} color={filled ? C.water : C.faint} fill={filled ? C.water : "none"} />
            </button>
          );
        })}
      </div>
      <div style={{ fontSize: 13, color: C.faint, marginTop: 8 }}>מומלץ {WATER_MIN_GLASSES}-{WATER_TARGET_GLASSES} כוסות ביום (1.5-2 ליטר)</div>
    </div>
  );
}

function StepsCard({ steps, goal, kcal, onEdit }) {
  const frac = Math.max(0, Math.min(1, goal > 0 ? steps / goal : 0));
  return (
    <div onClick={onEdit} style={{ border: `1px solid ${C.line}`, borderRadius: 12, padding: 12, marginBottom: 16, cursor: "pointer" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
        <span style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 16, color: C.ink, fontWeight: 500 }}><Footprints size={16} color={C.brand} /> צעדים</span>
        <span style={{ fontSize: 16, fontWeight: 600, color: C.ink }}>{steps.toLocaleString()} / {goal.toLocaleString()}</span>
      </div>
      <div style={{ height: 10, borderRadius: 6, background: C.brandBg, overflow: "hidden" }}>
        <div style={{ width: `${frac * 100}%`, height: "100%", background: C.brand, borderRadius: 6, transition: "width .4s" }} />
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 8 }}>
        <span style={{ fontSize: 13, color: C.faint }}>הקישי לעדכון · נוסף לתקציב: +{kcal} קק״ל</span>
        <span style={{ fontSize: 13, color: C.brandD, display: "flex", alignItems: "center", gap: 4 }}><Pencil size={12} /> עדכון</span>
      </div>
    </div>
  );
}
function Btn({ children, onClick, variant = "solid", disabled, style = {} }) {
  const base = { width: "100%", border: "none", borderRadius: 12, padding: "12px", fontSize: 18, fontWeight: 500, cursor: disabled ? "default" : "pointer", fontFamily: fontStack, transition: "transform .08s, opacity .15s" };
  const variants = { solid: { background: C.brand, color: "#fff" }, ghost: { background: "transparent", color: C.ink, border: `1px solid ${C.line}` } };
  return (
    <button onClick={disabled ? undefined : onClick} style={{ ...base, ...variants[variant], opacity: disabled ? 0.45 : 1, ...style }}
      onMouseDown={(e) => !disabled && (e.currentTarget.style.transform = "scale(0.98)")}
      onMouseUp={(e) => (e.currentTarget.style.transform = "scale(1)")}
      onMouseLeave={(e) => (e.currentTarget.style.transform = "scale(1)")}>{children}</button>
  );
}
function SrcBadge({ source }) {
  if (source === "estimated") return <span style={{ fontSize: 13, background: C.amberBg, color: C.amber, padding: "2px 7px", borderRadius: 5 }}>מוערך</span>;
  if (source === "db") return <span style={{ fontSize: 13, background: "#E7F4EC", color: "#1E8449", padding: "2px 7px", borderRadius: 5 }}>מהמאגר</span>;
  if (source === "stated") return <span style={{ fontSize: 13, background: C.brandBg, color: C.brandD, padding: "2px 7px", borderRadius: 5 }}>לפי מה שהזנת</span>;
  if (source === "usda") return <span style={{ fontSize: 13, background: "#EEF4FB", color: "#2D6CB5", padding: "2px 7px", borderRadius: 5 }}>USDA</span>;
  return null;
}
function Header({ title, onBack }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 14 }}>
      {onBack && <button onClick={onBack} style={{ border: "none", background: "transparent", cursor: "pointer", padding: 4, color: C.sub }}><ChevronRight size={22} /></button>}
      <span style={{ fontSize: 21, fontWeight: 600, color: C.ink }}>{title}</span>
    </div>
  );
}
// editable: המספר שבין הפלוס למינוס הוא שדה שאפשר להקליד בו, כולל חצאים. הפלוס
// והמינוס לא זזים ונשארים בשלמים, ולכן מי שמקישה ממשיכה בדיוק כמו קודם ומי שרוצה
// 6.5 מקלידה אותו. `txt` מחזיק את מה שהאצבע כתבה כל עוד השדה בפוקוס, כדי ש-"6."
// באמצע ההקלדה לא ייבלע.
function Stepper({ value, set, step = 1, min = 0, max, suffix, editable, shown }) {
  const [txt, setTxt] = useState(null);
  const cap = (v) => Math.max(min, Math.min(max == null ? Infinity : max, Math.round(v * 10) / 10));
  const bump = (d) => { setTxt(null); set(cap(value + d)); };
  return (
    <span style={{ display: "flex", alignItems: "center", gap: 10 }}>
      <button onClick={() => bump(-step)} style={{ width: 34, height: 34, border: `1px solid ${C.line}`, borderRadius: 9, background: C.panel, cursor: "pointer", color: C.ink }}><Minus size={15} /></button>
      {editable ? (
        <input
          value={txt == null ? String(value) : txt}
          inputMode="decimal"
          dir="ltr"
          onFocus={(e) => e.target.select()}
          onChange={(e) => {
            const raw = e.target.value.replace(/[^\d.]/g, "").replace(/(\..*)\./g, "$1");
            setTxt(raw);
            const n = parseFloat(raw);
            set(raw === "" || isNaN(n) ? 0 : cap(n));
          }}
          onBlur={() => setTxt(null)}
          style={{ width: 78, textAlign: "center", fontSize: 22, fontWeight: 600, color: C.ink, fontFamily: fontStack, border: `1px solid ${C.line}`, borderRadius: 9, padding: "3px 0", background: C.panel, outline: "none" }}
        />
      ) : (
        <span style={{ minWidth: 78, textAlign: "center", fontSize: 22, fontWeight: 600, color: C.ink }}>{shown != null ? shown : value}{suffix ? <span style={{ fontSize: 15, color: C.sub, fontWeight: 400 }}> {suffix}</span> : null}</span>
      )}
      <button onClick={() => bump(step)} style={{ width: 34, height: 34, border: `1px solid ${C.line}`, borderRadius: 9, background: C.panel, cursor: "pointer", color: C.ink }}><Plus size={15} /></button>
    </span>
  );
}

/* ============================================================
   ONBOARDING
   ============================================================ */
function Field({ label, children }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "14px 0", borderTop: `1px solid ${C.line}` }}>
      <span style={{ fontSize: 18, color: C.ink }}>{label}</span>{children}
    </div>
  );
}

function OnboardNotify({ email }) {
  const supported = typeof navigator !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  const isIOS = /iphone|ipad|ipod/i.test((typeof navigator !== "undefined" && navigator.userAgent) || "");
  const standalone = (typeof window !== "undefined" && window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) || (typeof navigator !== "undefined" && navigator.standalone === true);
  const needInstall = isIOS && !standalone;
  const [st, setSt] = useState(typeof Notification !== "undefined" && Notification.permission === "granted" ? "on" : "idle");
  const turnOn = async () => {
    setSt("busy");
    const r = await enableDailyReminder(email);
    if (r.ok) setSt("on");
    else if (r.reason === "denied") setSt("denied");
    else setSt("err");
  };
  const note = (txt) => <div style={{ background: C.brandBg, borderRadius: 12, padding: "12px 14px", fontSize: 14.5, color: C.brandD, lineHeight: 1.6 }}>{txt}</div>;
  return (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}><span style={{ fontSize: 24 }}>🔔</span><span style={{ fontSize: 25, fontWeight: 600, color: C.ink }}>תזכורת יומית</span></div>
      <div style={{ fontSize: 15.5, color: C.sub, lineHeight: 1.6, marginBottom: 16 }}>נזכיר לך כל יום ב-19:00 להקדיש רגע ולמלא את דוח המעקב היומי. אפשר למלא אותו בכל שעה במהלך היום, ולכבות את התזכורת בכל רגע מהפרופיל.</div>
      {!supported ? note("הדפדפן הזה לא תומך בתזכורות. אפשר להמשיך בלי - זה לא משפיע על המעקב.")
        : needInstall ? note("כדי לקבל תזכורות באייפון, קודם הוסיפי את האפליקציה למסך הבית ופתחי אותה משם. אפשר להמשיך עכשיו ולהפעיל אחר כך מהפרופיל.")
        : st === "on" ? <div style={{ background: "#E8F3EC", borderRadius: 12, padding: "12px 14px", fontSize: 15, color: "#3B7A57", fontWeight: 600 }}>מצוין! נזכיר לך כל ערב ב-19:00 💜</div>
        : st === "denied" ? note("ההתראות חסומות במכשיר. אפשר לאפשר אותן בהגדרות, או להמשיך בלי.")
        : <Btn onClick={turnOn} disabled={st === "busy"}>{st === "busy" ? "רגע..." : "אפשרי תזכורת יומית"}</Btn>}
      {supported && isIOS && !needInstall && st !== "on" && st !== "denied" && <div style={{ fontSize: 13, color: C.faint, marginTop: 8, lineHeight: 1.5 }}>כשיופיע חלון של הטלפון - בחרי "אישור".</div>}
      {st === "err" && <div style={{ fontSize: 13.5, color: C.sub, marginTop: 8 }}>לא הצלחנו להפעיל כרגע. אפשר לנסות שוב מהפרופיל.</div>}
    </>
  );
}

function OpenFromIconNote() {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 10, background: C.brandBg, borderRadius: 12, padding: "10px 12px", margin: "0 0 14px" }}>
      <img src="/icon-192.png" alt="אייקון מיי פריים 360" width={40} height={40} style={{ borderRadius: 9, flexShrink: 0 }} />
      <div style={{ fontSize: 14.5, color: C.brandD, fontWeight: 600, lineHeight: 1.5, textAlign: "right" }}>אחרי ההתקנה, עברי למסך הבית של הטלפון (או לרשימת כל האפליקציות), חפשי את אפליקציית מיי פריים 360 עם האייקון הזה, ולחצי עליו - ומשם נמשיך יחד 💜</div>
    </div>
  );
}

// שתי תמונות של הסרגל התחתון בספארי, לשני המצבים שהוא מופיע בהם. המסגרת
// הלבנה אינה קישוט: בלעדיה התמונה נבלעת בתוך הכרטיס הוורוד ולא נקראת כצילום
// מסך אלא כחלק מהעיצוב, וזה בדיוק מה שרון תפס בבדיקה.
function InstallShot({ src, alt }) {
  return (
    <div style={{ background: "#fff", border: `1px solid ${C.line}`, borderRadius: 12, padding: 6, margin: "8px 0 2px", maxWidth: 320 }}>
      <img src={src} alt={alt} style={{ display: "block", width: "100%", borderRadius: 8 }} />
    </div>
  );
}

// הסרגל התחתון של ספארי מופיע בשתי צורות, ואצל כל אישה רק אחת מהן קיימת.
// זה היה שני שלבים ממוספרים, וזה אילץ הפניה מסוג "עברי לשלב 4" שרון תפס
// כלא ברורה. עכשיו זה שלב אחד עם שתי אפשרויות, ושני המסלולים ממשיכים לשלב
// הבא בלי לאן לקפוץ.
function IosBarOptions() {
  const head = { fontWeight: 700, color: C.ink, lineHeight: 1.6 };
  return (
    <div style={{ marginTop: 6 }}>
      <div style={head}>אם את רואה את הסרגל הזה, הקישי על הכפתור המסומן.</div>
      <InstallShot src="/guides/install-ios-share.png" alt="הסרגל התחתון של ספארי, כפתור השיתוף מסומן בעיגול אדום" />
      <div style={{ ...head, marginTop: 12 }}>ואם את רואה שלוש נקודות או שלושה קווים (≡), הקישי עליהם ואז בחרי "שיתוף" (Share).</div>
      <InstallShot src="/guides/install-ios-dots.png" alt="הסרגל התחתון של ספארי במצב מכווץ, שלוש הנקודות מסומנות בעיגול אדום" />
      {/* הצורה השלישית, שורת כתובת עם שלושה קווים. רון צילם אותה ב-26.11.2026. v8.76 */}
      <InstallShot src="/guides/install-ios-menu.png" alt="הסרגל התחתון של ספארי עם שורת כתובת, שלושת הקווים מסומנים בעיגול אדום" />
    </div>
  );
}

// בטלפוני סמסונג קישור שנפתח מוואטסאפ נוחת בדפדפן של סמסונג ולא בכרום, ושם
// ההתקנה נחסמת על ידי אנדרואיד עם הודעה של Google Play Protect: "אפליקציה לא
// בטוחה נחסמה, תוכננה לגרסה ישנה יותר של Android". זו תכונה של מה שהדפדפן מייצר
// ואין לנו שום דרך להשפיע עליה, ולכן היחיד שאפשר לעשות הוא לומר לה את זה במפורש
// במקום להציג לה שלבים שלא יעבדו. משתתפת שלחה את הצילום ב-27 באוגוסט 2026.
const isSamsungBrowser = () => /samsungbrowser/i.test((typeof navigator !== "undefined" && navigator.userAgent) || "");
// סוג המכשיר והדפדפן, כדי שהמשרד יראה אותם בכרטיס ולא ישאל אותה. v8.34.
// קודים בלבד, והשרת מקבל רק את הקודים שברשימה. מגיע עם נתוני השימוש.
function deviceOf(ua, standalone, touch) {
  ua = ua || "";
  const inApp = /FBAN|FBAV|FB_IAB|Instagram/i.test(ua);
  if (/iphone|ipod/i.test(ua) || /ipad/i.test(ua) || (/Macintosh/i.test(ua) && touch > 1)) {
    const dev = /iphone|ipod/i.test(ua) ? "iphone" : "ipad";
    const br = inApp ? "inapp" : /CriOS/i.test(ua) ? "chrome" : /FxiOS/i.test(ua) ? "firefox" : /EdgiOS/i.test(ua) ? "edge"
      : (/Version\//i.test(ua) || standalone) ? "safari" : "inapp";
    return { dev, br };
  }
  if (/android/i.test(ua)) {
    const br = inApp ? "inapp" : /SamsungBrowser/i.test(ua) ? "samsung" : /Firefox/i.test(ua) ? "firefox" : /EdgA/i.test(ua) ? "edge"
      : /; wv\)/i.test(ua) ? "inapp" : /Chrome/i.test(ua) ? "chrome" : "other";
    return { dev: "android", br };
  }
  const br = /Edg\//i.test(ua) ? "edge" : /Firefox/i.test(ua) ? "firefox" : /Chrome/i.test(ua) ? "chrome" : /Safari/i.test(ua) ? "safari" : "other";
  return { dev: "desktop", br };
}
// באייפון אפשר להוסיף למסך הבית אך ורק מספארי. זו מגבלה של אפל, וכל דפדפן אחר
// שם הוא ספארי מבפנים בלי האפשרות הזאת. קישור שנפתח מוואטסאפ נוחת לעיתים
// קרובות בדפדפן פנימי או בכרום, ואז השלבים שאנחנו מציגים לה פשוט לא קיימים אצלה.
// ספארי תמיד נושא "Version/" בזהות שלו, ודפדפן שנפתח בתוך אפליקציה אחרת אינו
// נושא אותו. מחזירה מחרוזת ריקה כשזו ספארי, כדי שההודעה לא תוצג למי שכבר שם.
function iosOtherBrowser() {
  const ua = (typeof navigator !== "undefined" && navigator.userAgent) || "";
  if (!/iphone|ipad|ipod/i.test(ua)) return "";
  if (/CriOS/i.test(ua)) return "Chrome";
  if (/FxiOS/i.test(ua)) return "Firefox";
  if (/EdgiOS/i.test(ua)) return "Edge";
  if (/OPiOS|OPT\//i.test(ua)) return "Opera";
  if (/FBAN|FBAV|FB_IAB/i.test(ua)) return "הדפדפן של פייסבוק";
  if (/Instagram/i.test(ua)) return "הדפדפן של אינסטגרם";
  if (!/Version\//i.test(ua)) return "דפדפן שנפתח בתוך אפליקציה אחרת";
  return "";
}
// ההודעה שמופיעה כשהיא בדפדפן שאי אפשר להתקין ממנו. שני המקרים חולקים אותה, כי
// הם אותו דבר בדיוק: לא היא טעתה, פשוט צריך לפתוח את הקישור במקום אחר.
function BrowserSwitchNote() {
  const [copied, setCopied] = useState(false);
  // מי שכבר בתוך האפליקציה המותקנת לא תראה את ההודעה לעולם. באייפון הזהות של
  // אפליקציה מותקנת אינה נושאת "Version/", בדיוק כמו דפדפן פנימי, ולכן בלי
  // הסייג הזה מי שכבר התקינה ופותחת את ההנחיות מהפרופיל הייתה מקבלת הפניה
  // להתקין מספארי. תפיסה של רון לפני ההעלאה לייצור.
  const standalone = (typeof window !== "undefined" && window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) || (typeof navigator !== "undefined" && navigator.standalone === true);
  const ios = standalone ? "" : iosOtherBrowser();
  const sam = !standalone && !ios && isSamsungBrowser();
  const url = typeof location !== "undefined" ? location.origin + "/" : "";
  const copy = () => {
    const done = () => { setCopied(true); setTimeout(() => setCopied(false), 1600); };
    if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(url).then(done).catch(() => {}); return; }
    try { const t = document.createElement("textarea"); t.value = url; document.body.appendChild(t); t.select(); document.execCommand("copy"); document.body.removeChild(t); done(); } catch (e) {}
  };
  if (!ios && !sam) return null;
  // הכותרת אומרת את הכלל ולא את התסמין. הודעת Google Play Protect אינה מופיעה
  // בכל מכשיר ובכל גרסה של הדפדפן, ולכן אזכור שלה מבלבל את מי שלא ראתה אותה.
  // תיקון ניסוח לפי רון, אחרי שהוא עצמו לא קיבל את ההודעה.
  const head = sam ? "את האפליקציה מתקינים רק דרך Chrome" : "את האפליקציה מתקינים רק דרך Safari";
  const why = sam
    ? "את נמצאת בדפדפן של סמסונג, וההתקנה ממנו עלולה להיחסם על ידי הטלפון."
    : (ios === "דפדפן שנפתח בתוך אפליקציה אחרת" ? "הקישור נפתח בתוך אפליקציה אחרת" : "את נמצאת ב-" + ios) +
      ", ובאייפון אפשר להוסיף אפליקציה למסך הבית רק מספארי.";
  const what = sam ? "פתחי את אותו קישור ב-Chrome, והתקיני משם." : "פתחי את אותו קישור ב-Safari, והתקיני משם.";
  return (
    <div style={{ background: C.amberBg, border: `1px solid ${C.amber}`, borderRadius: 14, padding: "14px 16px", marginBottom: 14, textAlign: "right" }}>
      <div style={{ fontSize: 16, fontWeight: 700, color: C.ink, marginBottom: 6 }}>{head}</div>
      <p style={{ fontSize: 14.5, color: C.sub, lineHeight: 1.65, margin: "0 0 8px" }}>{why}</p>
      <p style={{ fontSize: 14.5, color: C.ink, lineHeight: 1.65, margin: "0 0 10px", fontWeight: 600 }}>{what}</p>
      <button onClick={copy} style={{ border: `1px solid ${C.line}`, background: C.panel, borderRadius: 10, padding: "8px 14px", fontSize: 14.5, color: C.brandD, fontWeight: 600, fontFamily: fontStack, cursor: "pointer" }}>
        {copied ? "הקישור הועתק ✓" : "העתקת הקישור"}
      </button>
    </div>
  );
}

function InstallGuideModal({ onClose }) {
  const waHref = "https://wa.me/972547304177?text=" + encodeURIComponent("היי, אני צריכה עזרה בהתקנת האפליקציה של מיי פריים");
  return (
    <div onClick={onClose} style={{ position: "absolute", inset: 0, background: "rgba(58,43,48,0.5)", zIndex: 60, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: C.panel, borderRadius: 16, padding: 20, maxWidth: 360, width: "100%", maxHeight: "85%", overflowY: "auto", textAlign: "right", fontFamily: fontStack }}>
        <div style={{ fontSize: 19, fontWeight: 700, color: C.ink, marginBottom: 4 }}>התקנה כאפליקציה במסך הבית</div>
        <p style={{ fontSize: 14, color: C.sub, lineHeight: 1.6, margin: "0 0 14px" }}>אפשר להוסיף את מיי פריים למסך הבית כדי לפתוח אותה כמו אפליקציה רגילה, עם אייקון משלה.</p>
        <BrowserSwitchNote />
        <div style={{ fontSize: 15.5, fontWeight: 700, color: C.brandD, marginBottom: 4 }}>אנדרואיד (Chrome)</div>
        <ol style={{ fontSize: 15, color: C.sub, lineHeight: 1.7, margin: "0 0 14px", paddingInlineStart: 20 }}>
          <li>פתחי את האפליקציה בדפדפן Chrome.</li>
          <li>הקישי על תפריט שלוש הנקודות (⋮) בפינה העליונה.</li>
          <li>בחרי "התקנה ויצירת קיצור דרך" (בחלק מהטלפונים כתוב "הוספה למסך הבית" או "התקנת אפליקציה").</li>
          <li>אשרי - והאייקון יופיע במסך הבית.</li>
        </ol>
        <div style={{ fontSize: 15.5, fontWeight: 700, color: C.brandD, marginBottom: 4 }}>אייפון (Safari)</div>
        <ol style={{ fontSize: 15, color: C.sub, lineHeight: 1.7, margin: "0 0 14px", paddingInlineStart: 20 }}>
          <li>פתחי את האפליקציה בדפדפן Safari.</li>
          <li>גללי לתחתית המסך, לסרגל של ספארי. <b>מה שאת רואה שם קובע:</b><IosBarOptions /></li>
          <li>הקישי על החץ שבפינה השמאלית התחתונה, "הצגת עוד", כדי לפתוח את כל הרשימה.</li>
          <li>בחרי "הוספה למסך הבית" (Add to Home Screen).</li>
          <li>הקישי "הוספה" (Add) - והאייקון יופיע במסך הבית.</li>
        </ol>
        <OpenFromIconNote />
        <div style={{ fontSize: 15.5, fontWeight: 700, color: C.brandD, marginBottom: 4 }}>לרענון האפליקציה באייפון</div>
        <p style={{ fontSize: 14.5, color: C.sub, lineHeight: 1.7, margin: "0 0 16px" }}>באייפון משיכה למטה לא מרעננת את האפליקציה. כדי לרענן: סגרי אותה לגמרי (החליקי מלמטה למעלה ועצרי באמצע, ואז החליקי את הכרטיס של האפליקציה כלפי מעלה), ופתחי שוב מהאייקון.</p>
        <a href={waHref} target="_blank" rel="noopener noreferrer" style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, background: "#25D366", color: "#fff", borderRadius: 12, padding: "12px", fontSize: 15, fontWeight: 700, textDecoration: "none", marginBottom: 10 }}><MessageCircle size={18} /> צריכה עזרה? וואטסאפ</a>
        <Btn onClick={onClose}>סגירה</Btn>
      </div>
    </div>
  );
}

// שני סרטוני ההתקנה, בספרייה של באני. מזהה ריק פירושו שאין סרטון למערכת ההפעלה הזאת,
// ואז לא מוצג כלום והמסך זהה למה שהיה. אלה אינם סרטוני בונוס, ולכן api/bunny-token.js
// חותם עליהם בלי לדרוש מייל, וזה חשוב: המסך הזה מוצג לפני שהיא בכלל הזינה מייל.
// באייפון אין סרטון מ-v8.10: ההדרכה היא אנימציה בתוך המסך (IosInstallWalk). הסרטון
// הישן בבאני, 31e51696-6f76-4209-a8c9-cec1d1c3b3f8, הראה שישה שלבים לפי הנוסח הישן.
const INSTALL_VIDEO = {
  ios: "",
  android: "a4580411-9255-4ef1-a862-b93554cc0c81",
};
const INSTALL_VIDEO_RATIO = "1080 / 2340";
// הסרטון מצלם מסך טלפון שלם, ולכן ברוחב מלא הוא בגובה של כמעט מסך שלם
// ודוחף את ההנחיות הכתובות אל מחוץ לתמונה. מי שרוצה לראות גדול לוחצת על מסך מלא בנגן.
const INSTALL_VIDEO_MAX_W = 200;

function InstallVideo({ videoId }) {
  const [url, setUrl] = useState(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    let live = true;
    setUrl(null); setErr(false);
    fetch(`/api/bunny-token?videoId=${encodeURIComponent(videoId)}`)
      .then((r) => r.json())
      .then((d) => { if (!live) return; if (d && d.url) setUrl(d.url); else setErr(true); })
      .catch(() => { if (live) setErr(true); });
    return () => { live = false; };
  }, [videoId]);
  // הסרטון הוא תוספת ולא מסלול. אם הוא לא נטען, לא מוצגת שום שגיאה וההנחיות הכתובות
  // שמתחתיו ממשיכות לעבוד בדיוק כמו קודם.
  if (err) return null;
  const box = { position: "relative", width: "100%", maxWidth: INSTALL_VIDEO_MAX_W, margin: "0 auto", aspectRatio: INSTALL_VIDEO_RATIO, borderRadius: 14, overflow: "hidden", background: "#000" };
  if (!url) return (<div style={{ ...box, display: "flex", alignItems: "center", justifyContent: "center" }}><Loader size={26} className="spin" color="#fff" /></div>);
  return (
    <div style={box}>
      <iframe src={url} loading="lazy" allow="accelerometer; gyroscope; autoplay; encrypted-media; picture-in-picture" allowFullScreen style={{ position: "absolute", inset: 0, width: "100%", height: "100%", border: "none" }} title="סרטון התקנה" />
    </div>
  );
}

function InstallGate({ onSkip, onClose }) {
  const [confirmBrowser, setConfirmBrowser] = useState(false);
  const isIOS = /iphone|ipad|ipod/i.test((typeof navigator !== "undefined" && navigator.userAgent) || "");
  // Chrome finishes the install silently: the notification it posts is not always shown, and
  // nothing on this screen changed, so Ron watched himself sit and wait without knowing
  // whether it had worked. The browser does announce it, we simply were not listening.
  // Addition only: until this fires the screen is exactly what it was, iPhone never fires it
  // because the install there is manual, and if it never arrives nothing is worse than before.
  const [installed, setInstalled] = useState(false);
  useEffect(() => {
    const onInstalled = () => setInstalled(true);
    window.addEventListener("appinstalled", onInstalled);
    return () => window.removeEventListener("appinstalled", onInstalled);
  }, []);
  const vid = isIOS ? INSTALL_VIDEO.ios : INSTALL_VIDEO.android;
  const waHref = "https://wa.me/972547304177?text=" + encodeURIComponent("היי, אני צריכה עזרה בהתקנת האפליקציה של מיי פריים");
  return (
    <div style={{ flex: 1, display: "flex", flexDirection: "column", height: "100%", fontFamily: fontStack }}>
      <div style={{ flex: 1, overflowY: "auto", padding: "24px 22px max(24px, env(safe-area-inset-bottom))", textAlign: "right" }}>
        <div style={{ textAlign: "center", marginBottom: 16 }}>
          <div style={{ fontSize: 40, marginBottom: 8 }}>📲</div>
          <div style={{ fontSize: 22, fontWeight: 700, color: C.ink, lineHeight: 1.4 }}>כדי להתחיל, מומלצת התקנה על הטלפון</div>
          <p style={{ fontSize: 15.5, color: C.sub, lineHeight: 1.6, marginTop: 8 }}>ההתקנה נותנת לך אייקון משלה במסך הבית ופתיחה מהירה כמו אפליקציה רגילה.</p>
        </div>
        {installed && (
          <div style={{ background: "#E7F4EC", border: "1px solid #1E8449", borderRadius: 14, padding: "14px 16px", marginBottom: 14, textAlign: "right" }}>
            <div style={{ fontSize: 17, fontWeight: 700, color: "#1E8449", lineHeight: 1.5 }}>✓ ההתקנה הסתיימה</div>
            <div style={{ fontSize: 15.5, color: C.ink, lineHeight: 1.7, marginTop: 6 }}>האייקון של מיי פריים 360 נמצא עכשיו בטלפון שלך. אפשר לסגור את החלון הזה ולפתוח את האפליקציה מהאייקון 💜</div>
          </div>
        )}
        {isIOS && iosOtherBrowser() ? (
          <BrowserSwitchNote />
        ) : isIOS ? (
          <div style={{ background: C.brandBg, borderRadius: 14, padding: "14px 16px", marginBottom: 14 }}>
            <div style={{ fontSize: 16, fontWeight: 700, color: C.brandD, marginBottom: 6 }}>אייפון (Safari)</div>
            <ol style={{ fontSize: 15.5, color: C.sub, lineHeight: 1.8, margin: 0, paddingInlineStart: 20 }}>
              <li>ודאי שאת בדפדפן Safari.</li>
              <li>גללי לתחתית המסך, לסרגל של ספארי. <b>מה שאת רואה שם קובע:</b><IosBarOptions /></li>
              <li>הקישי על החץ שבפינה השמאלית התחתונה, "הצגת עוד", כדי לפתוח את כל הרשימה.</li>
              <li>בחרי "הוספה למסך הבית" (Add to Home Screen).</li>
              <li>הקישי "הוספה" (Add) - והאייקון יופיע במסך הבית.</li>
              {/* שלב 6 היה קופסה נפרדת מתחת לשלבים (OpenFromIconNote), ורון ביקש אותו
                  כשלב בתוך הרשימה, עם אייקון גדול יותר. אותו נוסח, מילה במילה. */}
              <li style={{ fontWeight: 600, color: C.brandD }}>
                אחרי ההתקנה, עברי למסך הבית של הטלפון (או לרשימת כל האפליקציות), חפשי את אפליקציית מיי פריים 360 עם האייקון הזה, ולחצי עליו - ומשם נמשיך יחד 💜
                <img data-step6-icon src="/icon-192.png" alt="אייקון מיי פריים 360" width={60} height={60} style={{ display: "block", borderRadius: 13, margin: "8px 0 2px" }} />
              </li>
            </ol>
          </div>
        ) : isSamsungBrowser() ? (
          <BrowserSwitchNote />
        ) : (
          <div style={{ background: C.brandBg, borderRadius: 14, padding: "14px 16px", marginBottom: 14 }}>
            <div style={{ fontSize: 16, fontWeight: 700, color: C.brandD, marginBottom: 6 }}>אנדרואיד (Chrome)</div>
            <ol style={{ fontSize: 15.5, color: C.sub, lineHeight: 1.8, margin: 0, paddingInlineStart: 20 }}>
              <li>ודאי שאת בדפדפן Chrome.</li>
              <li>הקישי על תפריט שלוש הנקודות (⋮) בפינה העליונה.</li>
              <li>בחרי "התקנה ויצירת קיצור דרך" (בחלק מהטלפונים כתוב "הוספה למסך הבית" או "התקנת אפליקציה").</li>
              <li>אשרי - והאייקון יופיע במסך הבית.</li>
            </ol>
          </div>
        )}
        {!(isIOS && !iosOtherBrowser()) && <OpenFromIconNote />}
        {/* באייפון זו אנימציה בתוך המסך ולא סרטון מבאני, כי בשלב 2 היא עוצרת ושואלת
            איזה סרגל היא רואה, וממשיכה רק במסלול שלה. סרטון הראה את שני המסלולים ברצף,
            ומי שיש לה אחד חיפשה את השני. ראה src/features/IosInstallWalk.jsx. */}
        {(isIOS || vid) && (
          <div style={{ marginBottom: 16 }}>
            <div data-video-head style={{ fontSize: 23, fontWeight: 800, color: C.brandD, textAlign: "center", lineHeight: 1.35, marginBottom: 4 }}>ואותם שלבים בסרטון קצר</div>
            <p style={{ fontSize: 15.5, color: C.sub, lineHeight: 1.6, textAlign: "center", margin: "0 0 4px" }}>אם נוח לך לראות במקום לקרוא, הסרטון מראה כל שלב על המסך.</p>
            <div style={{ display: "flex", justifyContent: "center", color: C.brandD, marginBottom: 8 }}><ChevronDown size={34} strokeWidth={2.8} /></div>
            {isIOS ? <IosInstallWalk font={fontStack} /> : <InstallVideo videoId={vid} />}
          </div>
        )}
        <a href={waHref} target="_blank" rel="noopener noreferrer" style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, background: "#25D366", color: "#fff", borderRadius: 12, padding: "13px", fontSize: 15.5, fontWeight: 700, textDecoration: "none", marginBottom: 10 }}>
          <MessageCircle size={19} /> צריכה עזרה? דברי איתנו בוואטסאפ
        </a>
        {/* "אמשיך בדפדפן בינתיים" ישב בסרגל קבוע בתחתית המסך, כלומר מול העיניים שלה כל
            הזמן, וזה הופך דרך מילוט לאפשרות שקולה. הוא יושב עכשיו בסוף התוכן, אחרי
            ההנחיות ואחרי הוואטסאפ, ומי שרוצה אותו מגיעה אליו בגלילה. */}
        {/* מתוך מסך ההמתנה (v8.58) היא כבר בפנים, ולכן במקום "אמשיך בדפדפן" יש סגירה. */}
        <button data-install-close={onClose ? "1" : undefined} onClick={() => (onClose ? onClose() : setConfirmBrowser(true))} style={{ width: "100%", border: `1.5px solid ${C.line}`, background: "transparent", color: C.faint, borderRadius: 12, padding: "13px", fontSize: 15, fontWeight: 600, fontFamily: fontStack, cursor: "pointer", marginTop: 10 }}>{onClose ? "סגירה" : "אמשיך בדפדפן בינתיים"}</button>
      </div>
      {confirmBrowser && (
        <div style={{ position: "absolute", inset: 0, background: "rgba(58,43,48,0.5)", zIndex: 70, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
          <div style={{ background: C.panel, borderRadius: 16, padding: 22, maxWidth: 360, width: "100%", textAlign: "right", fontFamily: fontStack }}>
            <div style={{ fontSize: 18, fontWeight: 700, color: C.ink, marginBottom: 10 }}>בחרת להמשיך בדפדפן 💜</div>
            <div style={{ fontSize: 15.5, color: C.sub, lineHeight: 1.7, marginBottom: 8 }}>שני דברים שכדאי לדעת:</div>
            <div style={{ fontSize: 15.5, color: C.sub, lineHeight: 1.7, marginBottom: 8 }}><b style={{ color: C.brandD }}>1.</b> שמרי את הקישור במועדפים, כדי שתמיד תוכלי לחזור בקלות.</div>
            <div style={{ fontSize: 15.5, color: C.sub, lineHeight: 1.7, marginBottom: 18 }}><b style={{ color: C.brandD }}>2.</b> הנתונים שאת ממלאת נשמרים בדפדפן הזה. כדי לא לאבד אותם אם תחליפי מכשיר או תעברי לאפליקציה - כדאי להפעיל גיבוי. תגיעי לאפשרות הזאת עוד מעט, בהמשך ההרשמה.</div>
            <Btn onClick={onSkip}>הבנתי, נמשיך</Btn>
          </div>
        </div>
      )}
    </div>
  );
}

function Onboarding({ onFinish, name, email, fixedStart, onRestore }) {
  const [step, setStep] = useState(0);
  const [age, setAge] = useState("");
  const [heightCm, setHeightCm] = useState("");
  const [weightKg, setWeightKg] = useState("");
  const [rate, setRate] = useState(250);
  const [goalKg, setGoalKg] = useState(null);
  const [err0, setErr0] = useState(false);
  const [err1, setErr1] = useState(false);
  const [showInstall, setShowInstall] = useState(false);
  const [startDate, setStartDate] = useState(fixedStart || sundayOf(TODAY));
  const [keepShabbat, setKeepShabbat] = useState(null);
  const [diet, setDiet] = useState([]);
  const [allergies, setAllergies] = useState([]);
  const [dislikes, setDislikes] = useState("");
  const [newSens, setNewSens] = useState("");
  const [confirmNoSens, setConfirmNoSens] = useState(false);
  const [confirmSens, setConfirmSens] = useState(false);
  const [ack, setAck] = useState(false);
  const [wantBackup, setWantBackup] = useState(null); // null = not chosen yet
  const [ackData, setAckData] = useState(false);
  const [bkEmail, setBkEmail] = useState((email || "").trim());
  const [bkCode, setBkCode] = useState("");
  const [bkCode2, setBkCode2] = useState("");
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(bkEmail.trim());
  const codeOk = bkCode.trim().length >= 4 && bkCode === bkCode2;
  const backupStepOk = ackData && (wantBackup === false || (wantBackup === true && emailOk && codeOk));
  const customSens = dislikes.split(",").map((s) => s.trim()).filter(Boolean);
  const addSens = () => { const t = newSens.trim(); if (!t) return; if (!customSens.includes(t)) setDislikes([...customSens, t].join(", ")); setNewSens(""); };
  const removeSens = (t) => setDislikes(customSens.filter((x) => x !== t).join(", "));
  const hasSens = allergies.length > 0 || customSens.length > 0;
  const ageN = +age, heightN = +heightCm, weightN = +weightKg;
  const goalEff = goalKg == null ? weightN : goalKg;
  // v9.31: משקל רצוי שכבר לא מתאים אחרי שתיקנה משקל או גובה מתרוקן, והיא בוחרת שוב.
  useEffect(() => {
    if (goalKg != null && (goalKg > weightN - 0.5 || goalKg < minHealthyKg(heightN))) setGoalKg(null);
  }, [weightN, heightN]); // eslint-disable-line react-hooks/exhaustive-deps
  const ageOk = ageN >= 33 && ageN <= 80;
  const heightOk = heightN >= 120 && heightN <= 210;
  // בדיקת טעות הקלדה בלבד. הבריאות נשמרת על ידי כלל ה-BMI במסך היעד ולא על ידי
  // מספר שרירותי כאן, שחסם נשים בריאות והכניס בשקט נשים בתת-משקל.
  const weightOk = weightN >= 35 && weightN <= 200;
  // אין לה לאן לרדת. הקצב נכפה לשמירה, כי המסך מציג לה שמירה בלבד ואסור שהטיוטה
  // תישאר עם 250 שנבחר כברירת מחדל לפני שהיא הזינה גובה ומשקל.
  const noLoss = noLossRoom(weightN, heightN);
  const rateChoices = rateOptionsFor(weightN, heightN, false);
  // אם היא בחרה 500 ואז תיקנה את המשקל כלפי מטה, האפשרות נעלמת מתחתיה ואסור
  // שהערך יישאר בטיוטה.
  const rateEff = noLoss ? 0 : (rateChoices.indexOf(rate) === -1 ? 250 : rate);
  const step0Valid = ageOk && heightOk && weightOk && keepShabbat !== null;
  const next = () => {
    if (step === 0 && !step0Valid) { setErr0(true); return; }
    // v9.31: משקל רצוי חובה כשבחרה ירידה. עד כאן השדה התמלא במשקל הנוכחי, והמסך הבא
    // כתב "תוכנית לשמירה" בזמן שהיעד הקלורי מחושב עם ירידה. רון: "תבנה בדב עם שתי התוספות".
    if (step === 1 && rateEff !== 0 && goalKg == null) { setErr1(true); return; }
    if (step === 2) { if (hasSens) setConfirmSens(true); else setConfirmNoSens(true); return; }
    setStep(step + 1);
  };

  const draft = { age: ageN, heightCm: heightN, weightKg: weightN, activity: "יושבני", weeklyRateG: rateEff, goalWeightKg: rateEff === 0 ? weightN : Math.max(minHealthyKg(heightN), goalEff), lossStopAt: noLoss ? startDate : null, lossStopEver: noLoss, resumeOfferAt: null, returnPct: 50, startDate, keepShabbat: keepShabbat === true, stepGoal: null, stepBaseline: null, cupMl: DEFAULT_CUP_ML, diet, allergies, dislikes, fasting: false };
  const targets = computeTargets(draft);
  // v9.30: כשהיעד הועלה ל-1,200, הגרף והמשפט "תגיעי ל..." לפי הקצב שהיעד באמת נותן ולא לפי
  // הקצב שנבחר. רון: "זה צריך להיות קוהרנטי". מעוגל ל-10 גרם.
  const rateShown = rateEff === 0 ? 0 : targets.floored ? Math.max(0, Math.round(((targets.tdee - KCAL_FLOOR) * 7 / KCAL_PER_KG) * 100) * 10) : rateEff;
  const proj = projection(weightN, rateShown === 0 ? weightN : goalEff, rateShown);
  const projData = proj.data.map((d) => ({ ...d, label: `${d.w}` }));
  const backupSetup = wantBackup ? { enabled: true, email: bkEmail.trim().toLowerCase(), code: bkCode } : { enabled: false };

  const numStyle = (bad) => ({ width: 96, textAlign: "center", border: `1.5px solid ${bad ? "#D7263D" : C.line}`, borderRadius: 10, padding: "9px 10px", fontSize: 18, fontFamily: fontStack, color: C.ink, outline: "none" });
  const errNote = (txt) => <div style={{ fontSize: 14.5, fontWeight: 700, color: "#D7263D", marginTop: 5, lineHeight: 1.4 }}>{txt}</div>;
  const obIsIOS = /iphone|ipad|ipod/i.test((typeof navigator !== "undefined" && navigator.userAgent) || "");
  const obStandalone = (typeof window !== "undefined" && window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) || (typeof navigator !== "undefined" && navigator.standalone === true);

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      <div style={{ flex: 1, overflowY: "auto", padding: "10px 20px 16px" }}>
        <div style={{ display: "flex", gap: 6, margin: "6px 0 8px" }}>
          {[0, 1, 2, 3, 4, 5].map((i) => (<div key={i} style={{ flex: 1, height: 4, borderRadius: 2, background: i <= step ? C.brand : C.line, transition: "background .3s" }} />))}
        </div>
        <div style={{ textAlign: "center", fontSize: 13, color: C.faint, marginBottom: 8 }}>v{VERSION}</div>
        {DEV && (
          <div style={{ textAlign: "center", marginBottom: 12 }}>
            <button onClick={() => onFinish(draft, { enabled: false })} style={{ border: "none", background: "transparent", color: C.brandD, fontSize: 15, textDecoration: "underline", cursor: "pointer" }}>דלג ישר לדמו ←</button>
          </div>
        )}

        {step === 0 && (
          <>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}><Sparkles size={20} color={C.brand} /><span style={{ fontSize: 25, fontWeight: 600, color: C.ink }}>{name && name.trim() ? `היי ${name.trim()}, נעים להכיר!` : "נעים להכיר"}</span></div>
            <p style={{ fontSize: 16, color: C.sub, lineHeight: 1.6, marginTop: 0, marginBottom: 10 }}>כמה פרטים קצרים כדי שנחשב עבורך תוכנית מדויקת ובת-קיימא.</p>
            {/* **רשת ביטחון אחרונה, ורק כשאנחנו באמת לא יודעים.** `onRestore` מגיע
                ריק ברגע שהשרת ענה שאין לה גיבוי, ולכן אישה חדשה אינה רואה כאן
                דבר. רון: "למה זה שואל אותי את השאלה הזאת אם זה פעם ראשונה שאני
                נכנס." **ובראש ולא בתחתית, כי אישה שהנתונים שלה נעלמו מתחילה למלא
                לפני שהיא גוללת.** שורה אחת ולא כפתור, שלא יתחרה ב"המשך". */}
            {onRestore && (
              <div style={{ fontSize: 14.5, color: C.sub, lineHeight: 1.6, marginTop: -2, marginBottom: 12, paddingBottom: 12, borderBottom: `1px solid ${C.line}` }}>
                כבר היו לך נתונים באפליקציה?{" "}
                <span role="button" tabIndex={0} onClick={onRestore} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") onRestore(); }} style={{ color: C.brandD, fontWeight: 700, textDecoration: "underline", cursor: "pointer" }}>שחזור מגיבוי</span>
              </div>
            )}
            <Field label="גיל"><input type="number" inputMode="numeric" value={age} onChange={(e) => setAge(e.target.value)} placeholder="" style={numStyle(err0 && !ageOk)} /></Field>
            {err0 && !ageOk && errNote(age === "" ? "יש למלא את הנתון" : "יש להזין גיל תקין")}
            <Field label="גובה"><span style={{ display: "flex", alignItems: "center", gap: 6 }}><input type="number" inputMode="numeric" value={heightCm} onChange={(e) => setHeightCm(e.target.value)} placeholder="" style={numStyle(err0 && !heightOk)} /><span style={{ fontSize: 15, color: C.sub }}>ס״מ</span></span></Field>
            {err0 && !heightOk && errNote(heightCm === "" ? "יש למלא את הנתון" : "יש להזין גובה תקין בסנטימטרים")}
            <Field label="משקל נוכחי"><span style={{ display: "flex", alignItems: "center", gap: 6 }}><input type="number" inputMode="decimal" value={weightKg} onChange={(e) => setWeightKg(e.target.value)} placeholder="" style={numStyle(err0 && !weightOk)} /><span style={{ fontSize: 15, color: C.sub }}>ק״ג</span></span></Field>
            {err0 && !weightOk && errNote(weightKg === "" ? "יש למלא את הנתון" : "אפשר להזין משקל בין 35 ל-200 ק״ג")}
            <div style={{ padding: "14px 0", borderTop: `1px solid ${C.line}` }}>
              <div style={{ fontSize: 18, color: C.ink, marginBottom: 8 }}>תאריך תחילת התוכנית</div>
              {fixedStart ? (
                <>
                  <div style={{ width: "100%", boxSizing: "border-box", border: `1px solid ${C.line}`, borderRadius: 10, padding: "11px 12px", fontSize: 18, color: C.ink, background: C.infoBg, display: "flex", alignItems: "center", gap: 8 }}><Lock size={16} color={C.sub} />{new Date(startDate).toLocaleDateString("he-IL")}</div>
                  <div style={{ fontSize: 14, color: C.faint, marginTop: 6 }}>התאריך נקבע לפי ההרשמה שלך לתוכנית.</div>
                </>
              ) : (
                <>
                  <select value={startDate} onChange={(e) => setStartDate(e.target.value)} style={{ width: "100%", border: `1px solid ${C.line}`, borderRadius: 10, padding: "11px 12px", fontSize: 18, fontFamily: fontStack, color: C.ink, background: C.panel, outline: "none" }}>
                    {listSundays().map((s) => (<option key={s.value} value={s.value}>{s.label}</option>))}
                  </select>
                  <div style={{ fontSize: 14, color: C.faint, marginTop: 6 }}>התוכנית מתחילה בימי ראשון בלבד.</div>
                </>
              )}
            </div>
            <div style={{ padding: "14px 0", borderTop: `1px solid ${C.line}` }}>
              <div style={{ fontSize: 18, color: C.ink, marginBottom: 8 }}>האם את מעוניינת להשתמש באפליקציה בכל ימות השבוע (כולל שבת)?</div>
              <div style={{ display: "flex", gap: 8 }}>
                {[{ v: false, label: "כן, כל השבוע" }, { v: true, label: "לא, שבת יום מנוחה" }].map((o) => {
                  const sel = keepShabbat === o.v;
                  return (<button key={String(o.v)} onClick={() => setKeepShabbat(o.v)} style={{ flex: 1, border: `2px solid ${sel ? C.brand : C.line}`, background: sel ? C.brandBg : C.panel, color: sel ? C.brandD : C.ink, borderRadius: 12, padding: "11px 8px", fontSize: 16, fontWeight: sel ? 600 : 400, cursor: "pointer", fontFamily: fontStack }}>{o.label}</button>);
                })}
              </div>
              {err0 && keepShabbat === null && errNote("יש לבחור תשובה")}
              <div style={{ fontSize: 14, color: C.faint, marginTop: 6, lineHeight: 1.5 }}>אם תבחרי "יום מנוחה", שבת תופיע אפורה ובלי מעקב. תמיד אפשר לשנות בפרופיל.</div>
            </div>
            <p style={{ fontSize: 14, color: C.faint, marginTop: 14, lineHeight: 1.6 }}>התוכנית מותאמת לנשים, ולכן אין צורך בשאלת מין.</p>
          </>
        )}

        {step === 1 && (
          <>
            <span style={{ fontSize: 25, fontWeight: 600, color: C.ink }}>מה המטרה שלך?</span>
            {noLoss ? (
              <>
                <div style={{ background: C.brandBg, border: `1px solid ${C.brand}`, borderRadius: 14, padding: "14px 16px", margin: "12px 0 14px" }}>
                  <div style={{ fontSize: 17, fontWeight: 600, color: C.ink, lineHeight: 1.6 }}>לפי הנתונים שלך אנו לא ממליצים על ירידה במשקל.</div>
                  <div style={{ fontSize: 15, color: C.sub, lineHeight: 1.6, marginTop: 8 }}>אם המספרים לא נכונים, אפשר לחזור אחורה ולתקן. ואם את רוצה לדבר איתנו על זה, אנא שלחי הודעה לצוות בוואטסאפ.</div>
                  <a href={`https://wa.me/972547304177?text=${encodeURIComponent("היי, יש לי שאלה על היעד שלי בתוכנית")}`} target="_blank" rel="noopener noreferrer" style={{ display: "inline-flex", alignItems: "center", gap: 7, background: "#25D366", color: "#fff", borderRadius: 12, padding: "10px 18px", fontSize: 15, fontWeight: 700, textDecoration: "none", marginTop: 12 }}>הודעה לצוות בוואטסאפ</a>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 10, border: `2px solid ${C.brand}`, background: C.brandBg, borderRadius: 14, padding: 14 }}>
                  <div style={{ width: 20, height: 20, borderRadius: "50%", border: `2px solid ${C.brand}`, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}><div style={{ width: 10, height: 10, borderRadius: "50%", background: C.brand }} /></div>
                  <span style={{ fontSize: 18, fontWeight: 500, color: C.ink }}>{rateLabel(0)}</span>
                </div>
                <p style={{ fontSize: 14, color: C.faint, marginTop: 12, lineHeight: 1.6 }}>כל שאר התוכנית פתוחה לך כרגיל: התכנים, המעקב היומי, התנועה והשיעורים.</p>
              </>
            ) : (<>
            <p style={{ fontSize: 16, color: C.sub, lineHeight: 1.6, marginTop: 6, marginBottom: 14 }}>בחרי קצב ירידה שבועי. קצב מתון נשמר לאורך זמן וטוב יותר לשמירה על מסת שריר.</p>
            {rateChoices.map((g) => {
              const sel = rateEff === g;
              const rec = g === 250;
              return (
                <div key={g} onClick={() => setRate(g)} style={{ display: "flex", alignItems: "center", gap: 10, border: `${rec ? 2 : 1}px solid ${sel || rec ? C.brand : C.line}`, background: sel || rec ? C.brandBg : "transparent", borderRadius: 14, padding: 14, marginBottom: 10, cursor: "pointer" }}>
                  <div style={{ width: 20, height: 20, borderRadius: "50%", border: `2px solid ${sel ? C.brand : C.line}`, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>{sel && <div style={{ width: 10, height: 10, borderRadius: "50%", background: C.brand }} />}</div>
                  <div style={{ flex: 1 }}>
                    <span style={{ fontSize: 18, fontWeight: 500, color: C.ink }}>{rateLabel(g)}</span>
                    {rec && <div style={{ fontSize: 13.5, color: C.brandD, marginTop: 2, lineHeight: 1.4 }}>הקצב הבריא - נשמר לאורך זמן וטוב לשמירה על מסת השריר</div>}
                  </div>
                  {rec && <span style={{ fontSize: 13, fontWeight: 700, background: C.brand, color: "#fff", padding: "4px 11px", borderRadius: 8, flexShrink: 0 }}>מומלץ</span>}
                </div>
              );
            })}
            {rate !== 0 && (<div style={{ marginTop: 6 }}><Field label="משקל רצוי"><Stepper value={goalEff} shown={goalKg == null ? "?" : null} set={(v) => { setErr1(false); setGoalKg(Math.max(minHealthyKg(heightN), Math.min(weightN - 0.5, v))); }} step={0.5} suffix="ק״ג" /></Field>{err1 && goalKg == null && errNote("יש לבחור משקל רצוי")}<div style={{ fontSize: 13.5, color: C.faint, marginTop: 6, lineHeight: 1.5 }}>לא ניתן לבחור יעד נמוך מ-{minHealthyKg(heightN)} ק״ג, שהוא הטווח שאנחנו ממליצים עליו לגובה שלך.</div></div>)}
            </>)}
          </>
        )}

        {step === 2 && (
          <>
            <span style={{ fontSize: 25, fontWeight: 600, color: C.ink }}>איך את אוכלת?</span>
            <p style={{ fontSize: 16, color: C.sub, lineHeight: 1.6, marginTop: 6, marginBottom: 16 }}>בחרי את סגנון התזונה שלך - אפשר לבחור יותר מאחד. זה יעזור לי להתאים לך המלצות.</p>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 10, justifyContent: "center", marginBottom: 22 }}>
              {DIET_OPTIONS.map((d) => {
                const on = diet.includes(d.id);
                return (
                  <div key={d.id} onClick={() => setDiet(on ? diet.filter((x) => x !== d.id) : [...diet, d.id])} style={{ width: 92, textAlign: "center", cursor: "pointer" }}>
                    <div style={{ width: 72, height: 72, borderRadius: "50%", margin: "0 auto 6px", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 31, background: on ? C.brandBg : C.bg, border: `2px solid ${on ? C.brand : C.line}`, transition: "all .15s" }}>{d.emoji}</div>
                    <span style={{ fontSize: 15, color: on ? C.brandD : C.sub, fontWeight: on ? 600 : 400 }}>{d.id}</span>
                  </div>
                );
              })}
            </div>

            <div style={{ fontSize: 19, fontWeight: 500, color: C.ink, marginBottom: 4 }}>רגישויות ואלרגיות</div>
            <p style={{ fontSize: 15, color: C.sub, lineHeight: 1.6, marginTop: 0, marginBottom: 10 }}>סמני וכתבי מה שחשוב להימנע ממנו, ואדאג שההמלצות יתחשבו בזה.</p>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 14 }}>
              {SENSITIVITY_OPTIONS.map((s) => {
                const on = allergies.includes(s);
                return (<span key={s} onClick={() => setAllergies(on ? allergies.filter((x) => x !== s) : [...allergies, s])} style={{ fontSize: 15, padding: "7px 14px", borderRadius: 16, cursor: "pointer", background: on ? C.brand : "transparent", color: on ? "#fff" : C.sub, boxShadow: on ? "none" : `inset 0 0 0 1px ${C.line}` }}>{s}</span>);
              })}
            </div>

            <div style={{ fontSize: 14, color: C.ink, lineHeight: 1.6, display: "flex", alignItems: "flex-start", gap: 6, marginBottom: 12 }}>
              <Info size={14} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>אשתדל להתאים את ההמלצות לרגישויות שלך, אבל תמיד כדאי לבדוק רכיבים בעצמך. האפליקציה היא כלי עזר ולא תחליף לייעוץ רפואי. אם יש לך אלרגיה ממשית, אל תסתמכי רק עליה.</span>
            </div>

            <div style={{ fontSize: 14, color: C.sub, marginBottom: 6 }}>רגישויות נוספות</div>
            <div style={{ display: "flex", gap: 6, marginBottom: customSens.length ? 10 : 0 }}>
              <input value={newSens} onChange={(e) => setNewSens(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addSens(); } }} placeholder="הקלידי והוסיפי (למשל: בלי חריף)" style={{ flex: 1, border: `1.5px solid ${C.brand}`, borderRadius: 10, padding: "11px 12px", fontSize: 15, fontFamily: fontStack, color: C.ink, outline: "none", boxSizing: "border-box", background: C.panel }} />
              <button onClick={addSens} aria-label="הוספה" style={{ flexShrink: 0, width: 46, borderRadius: 10, border: "none", background: C.brand, color: "#fff", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}><Plus size={18} /></button>
            </div>
            {customSens.length > 0 && (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {customSens.map((s) => (
                  <span key={s} style={{ fontSize: 15, padding: "6px 9px 6px 13px", borderRadius: 16, background: C.brand, color: "#fff", display: "inline-flex", alignItems: "center", gap: 6 }}>
                    {s}
                    <button onClick={() => removeSens(s)} aria-label="הסרה" style={{ border: "none", background: "transparent", color: "#fff", cursor: "pointer", display: "flex", padding: 0 }}><X size={14} /></button>
                  </span>
                ))}
              </div>
            )}
          </>
        )}

        {step === 3 && (
          <>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}><Lock size={20} color={C.brand} /><span style={{ fontSize: 25, fontWeight: 600, color: C.ink }}>גיבוי מאובטח</span></div>
            <p style={{ fontSize: 15.5, color: C.ink, lineHeight: 1.65, marginTop: 0, marginBottom: 10 }}>
              מה שאת ממלאת פה באפליקציה נשמר במכשיר שלך בלבד ורק לך יש גישה לנתונים האלה. לחברת מיי פריים אין אפשרות לראות את הנתונים או להשתמש בהם. נשמרים אצלנו נתוני שימוש באפליקציה בלבד.
            </p>
            <p style={{ fontSize: 15.5, color: C.ink, lineHeight: 1.65, marginTop: 0, marginBottom: 14 }}>
              אם תרצי, נשמור גיבוי <b>מוצפן</b> בענן - כך שאם תחליפי טלפון או יקרה משהו למכשיר, תוכלי לשחזר הכל. הגיבוי מוצפן כך ש<b>רק את</b> יכולה לפתוח אותו.
            </p>
            <div style={{ display: "flex", gap: 8, marginBottom: 14 }}>
              {[{ v: true, label: "כן, רוצה גיבוי מוצפן" }, { v: false, label: "לא תודה, רק במכשיר הזה" }].map((o) => {
                const sel = wantBackup === o.v;
                return (<button key={String(o.v)} onClick={() => setWantBackup(o.v)} style={{ flex: 1, border: `2px solid ${sel ? C.brand : C.line}`, background: sel ? C.brandBg : C.panel, color: sel ? C.brandD : C.ink, borderRadius: 12, padding: "12px 8px", fontSize: 15, fontWeight: sel ? 600 : 400, cursor: "pointer", fontFamily: fontStack, lineHeight: 1.4 }}>{o.label}</button>);
              })}
            </div>
            {wantBackup === true && (
              <div style={{ borderTop: `1px solid ${C.line}`, paddingTop: 12 }}>
                <div style={{ fontSize: 14, color: C.ink, marginBottom: 6 }}>אימייל לגיבוי</div>
                <input value={bkEmail} onChange={(e) => setBkEmail(e.target.value)} inputMode="email" placeholder="name@example.com" style={{ width: "100%", boxSizing: "border-box", border: `1px solid ${emailOk || !bkEmail ? C.line : C.amber}`, borderRadius: 10, padding: "11px 12px", fontSize: 16, fontFamily: fontStack, color: C.ink, background: C.panel, outline: "none", direction: "ltr", textAlign: "left" }} />
                <div style={{ fontSize: 13, color: C.faint, marginTop: 4, marginBottom: 12 }}>הגיבוי ישויך לאימייל הזה. אפשר לאשר או לתקן.</div>
                <div style={{ fontSize: 14, color: C.ink, marginBottom: 6 }}>קוד גיבוי</div>
                <input value={bkCode} onChange={(e) => setBkCode(e.target.value)} {...CODE_FIELD} name="mp-bk-new" placeholder="קוד אישי שתזכרי" style={{ ...CODE_MASK, width: "100%", boxSizing: "border-box", border: `1px solid ${C.line}`, borderRadius: 10, padding: "11px 12px", fontSize: 16, fontFamily: fontStack, color: C.ink, background: C.panel, outline: "none" }} />
                <input value={bkCode2} onChange={(e) => setBkCode2(e.target.value)} {...CODE_FIELD} name="mp-bk-new2" placeholder="הקלדת הקוד שוב לאישור" style={{ ...CODE_MASK, width: "100%", boxSizing: "border-box", border: `1px solid ${bkCode2 && bkCode !== bkCode2 ? C.amber : C.line}`, borderRadius: 10, padding: "11px 12px", fontSize: 16, fontFamily: fontStack, color: C.ink, background: C.panel, outline: "none", marginTop: 8 }} />
                {bkCode2 && bkCode !== bkCode2 && <div style={{ fontSize: 13, color: C.amber, marginTop: 4 }}>הקודים אינם תואמים.</div>}
                <div style={{ fontSize: 13, color: C.amber, background: C.amberBg, padding: "10px 12px", borderRadius: 10, lineHeight: 1.55, marginTop: 10, display: "flex", gap: 6 }}>
                  <Info size={14} style={{ flexShrink: 0, marginTop: 1 }} /><span>בחרי קוד פשוט שתזכרי. אי אפשר לשחזר אותו - אם תשכחי, לא נוכל לפתוח את הגיבוי בטלפון חדש. רשמי אותו במקום בטוח.</span>
                </div>
              </div>
            )}
            <div onClick={() => setAckData(!ackData)} style={{ display: "flex", alignItems: "flex-start", gap: 10, cursor: "pointer", padding: "12px 0 2px", marginTop: 14, borderTop: `1px solid ${C.line}` }}>
              <div style={{ width: 22, height: 22, borderRadius: 6, border: `2px solid ${ackData ? C.brand : C.line}`, background: ackData ? C.brand : "transparent", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, marginTop: 1 }}>{ackData && <Check size={14} color="#fff" />}</div>
              <span style={{ fontSize: 14.5, color: C.sub, lineHeight: 1.55 }}>קראתי והבנתי את מדיניות שמירת הנתונים של מיי פריים.</span>
            </div>
          </>
        )}

        {step === 4 && (
          <>
            <span style={{ fontSize: 25, fontWeight: 600, color: C.ink }}>התוכנית שלך</span>
            <p style={{ fontSize: 16, color: C.sub, lineHeight: 1.6, marginTop: 6, marginBottom: 12 }}>
              {proj.maintain ? "תוכנית לשמירה על המשקל הנוכחי." : `בקצב של ${rateShown} ג׳ בשבוע, תגיעי ל־${goalEff} ק״ג בעוד כ־${proj.weeks} שבועות.`}
            </p>

            <div style={{ border: `1px solid ${C.line}`, borderRadius: 14, padding: "14px 10px 6px", marginBottom: 12 }}>
              <div style={{ height: 150 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={projData} margin={{ top: 6, right: 10, left: 10, bottom: 0 }}>
                    <defs><linearGradient id="pg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={C.brand} stopOpacity={0.2} /><stop offset="100%" stopColor={C.brand} stopOpacity={0} /></linearGradient></defs>
                    <XAxis dataKey="label" tick={{ fontSize: 13, fill: C.faint }} axisLine={false} tickLine={false} />
                    <YAxis domain={["dataMin - 1", "dataMax + 1"]} hide />
                    <Tooltip contentStyle={{ fontSize: 15, borderRadius: 8, border: `1px solid ${C.line}`, fontFamily: fontStack }} formatter={(v) => [`${v} ק״ג`, "משקל צפוי"]} labelFormatter={(l) => `שבוע ${l}`} />
                    <Area type="monotone" dataKey="kg" stroke={C.brand} strokeWidth={2.5} fill="url(#pg)" dot={{ r: 2.5, fill: C.brand }} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
              <div style={{ textAlign: "center", fontSize: 13, color: C.faint, paddingBottom: 6 }}>תחזית לפי שבועות</div>
            </div>

            <div style={{ background: C.brandBg, borderRadius: 14, padding: 14, marginBottom: 12, textAlign: "center" }}>
              <div style={{ fontSize: 14, color: C.brandD, marginBottom: 4 }}>יעד קלורי יומי מומלץ</div>
              <div style={{ fontSize: 36, fontWeight: 600, color: C.brandD }}>{targets.targetKcal.toLocaleString()} <span style={{ fontSize: 18 }}>קק״ל</span></div>
            </div>

            {targets.floored && rateEff !== 0 && (
              <div style={{ fontSize: 14, color: C.amber, background: C.amberBg, padding: 10, borderRadius: 10, lineHeight: 1.6, marginBottom: 12, display: "flex", gap: 6 }}>
                <Info size={14} style={{ flexShrink: 0, marginTop: 1 }} /><span data-floor-note>לפי הנתונים שלך, הקצב שנבחר דורש יעד נמוך מ-{KCAL_FLOOR.toLocaleString()} קק״ל. היעד הוגבל ל-{KCAL_FLOOR.toLocaleString()}, שהוא הרף התחתון בתוכנית.</span>
              </div>
            )}

            <div style={{ fontSize: 12.5, color: C.ink, lineHeight: 1.7, textAlign: "right", display: "flex", alignItems: "flex-start", gap: 6 }}>
              <Info size={13} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>ההמלצות בתוכנית מבוססות על הנתונים שהזנת, ובאחריותך להזין נתונים מדויקים ועדכניים. האפליקציה היא כלי עזר בלבד ואינה מהווה ייעוץ רפואי או תזונתי, ואינה תחליף להם.</span>
            </div>
          </>
        )}
        {step === 5 && (<OnboardNotify email={email} />)}
      </div>

      <div style={{ padding: "10px 20px 18px", borderTop: `1px solid ${C.line}`, display: "flex", gap: 10, alignItems: "center" }}>
        {step > 0 && (<button onClick={() => setStep(step - 1)} style={{ border: `1px solid ${C.line}`, background: C.panel, borderRadius: 12, width: 46, height: 46, cursor: "pointer", color: C.ink, flexShrink: 0 }}><ChevronRight size={20} /></button>)}
        {step < 5 ? (<Btn disabled={step === 3 && !backupStepOk} onClick={next}>המשך</Btn>) : (<Btn onClick={() => onFinish(draft, backupSetup)}>בואי נתחיל</Btn>)}
      </div>

      {confirmNoSens && (
        <div onClick={() => setConfirmNoSens(false)} style={{ position: "fixed", inset: 0, background: "rgba(58,43,48,0.45)", zIndex: 60, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
          <div onClick={(e) => e.stopPropagation()} style={{ background: C.panel, borderRadius: 16, padding: 20, maxWidth: 340, width: "100%", textAlign: "right" }}>
            <div style={{ fontSize: 19, fontWeight: 600, color: C.ink, marginBottom: 6 }}>לא סימנת שום רגישות או אלרגיה</div>
            <div style={{ fontSize: 16, color: C.ink, lineHeight: 1.6, marginBottom: 12 }}>האם את בטוחה?</div>
            <div style={{ fontSize: 14, color: C.ink, lineHeight: 1.6, display: "flex", alignItems: "flex-start", gap: 6, marginBottom: 18 }}>
              <Info size={14} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>אשתדל להתאים את ההמלצות לרגישויות שלך, אבל תמיד כדאי לבדוק רכיבים בעצמך. האפליקציה היא כלי עזר ולא תחליף לייעוץ רפואי. אם יש לך אלרגיה ממשית, אל תסתמכי רק עליה.</span>
            </div>
            <Btn onClick={() => { setConfirmNoSens(false); setStep(step + 1); }}>כן, אפשר להמשיך</Btn>
            <div style={{ marginTop: 8 }}><Btn variant="ghost" onClick={() => setConfirmNoSens(false)} style={{ color: C.sub }}>חזרה לסמן רגישויות</Btn></div>
          </div>
        </div>
      )}

      {confirmSens && (
        <div onClick={() => { setConfirmSens(false); setAck(false); }} style={{ position: "fixed", inset: 0, background: "rgba(58,43,48,0.45)", zIndex: 60, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
          <div onClick={(e) => e.stopPropagation()} style={{ background: C.panel, borderRadius: 16, padding: 20, maxWidth: 340, width: "100%", textAlign: "right" }}>
            <div style={{ fontSize: 19, fontWeight: 600, color: C.ink, marginBottom: 10 }}>רגע לפני שממשיכים</div>
            <div style={{ fontSize: 16, color: C.ink, lineHeight: 1.6, marginBottom: 10 }}>רשמתי לעצמי להימנע מ: <b>{[...allergies, ...customSens].join(", ")}</b></div>
            <div style={{ fontSize: 14, color: C.sub, lineHeight: 1.6, marginBottom: 14 }}>תמיד כדאי לבדוק את רשימת הרכיבים בעצמך - זה כלי עזר, לא תחליף לבדיקה. אם יש לך אלרגיה ממשית, אל תסתמכי רק על האפליקציה.</div>
            <div onClick={() => setAck(!ack)} style={{ display: "flex", alignItems: "flex-start", gap: 10, cursor: "pointer", marginBottom: 16 }}>
              <div style={{ width: 22, height: 22, borderRadius: 6, border: `2px solid ${ack ? C.brand : C.line}`, background: ack ? C.brand : "transparent", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, marginTop: 1 }}>{ack && <Check size={14} color="#fff" />}</div>
              <span style={{ fontSize: 14.5, color: C.ink, lineHeight: 1.55 }}>קראתי והבנתי שהאפליקציה היא כלי עזר בלבד, ובאחריותי לבדוק תמיד את רשימת הרכיבים המלאה לפני אכילה.</span>
            </div>
            <Btn disabled={!ack} onClick={() => { setConfirmSens(false); setAck(false); setStep(step + 1); }}>המשך</Btn>
            <div style={{ marginTop: 8 }}><Btn variant="ghost" onClick={() => { setConfirmSens(false); setAck(false); }} style={{ color: C.sub }}>שינוי</Btn></div>
          </div>
        </div>
      )}
      {showInstall && (
        <div onClick={() => setShowInstall(false)} style={{ position: "absolute", inset: 0, background: "rgba(58,43,48,0.5)", zIndex: 60, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
          <div onClick={(e) => e.stopPropagation()} style={{ background: C.panel, borderRadius: 16, padding: 20, maxWidth: 340, width: "100%", maxHeight: "82%", overflowY: "auto", textAlign: "right", fontFamily: fontStack }}>
            <div style={{ fontSize: 19, fontWeight: 700, color: C.ink, marginBottom: 4 }}>התקנה כאפליקציה במסך הבית</div>
            <p style={{ fontSize: 14, color: C.sub, lineHeight: 1.6, margin: "0 0 14px" }}>אפשר להוסיף את MyPrime למסך הבית כדי לפתוח אותה כמו אפליקציה רגילה, עם אייקון משלה.</p>
            <BrowserSwitchNote />
            <div style={{ fontSize: 15.5, fontWeight: 700, color: C.brandD, marginBottom: 4 }}>אנדרואיד (Chrome)</div>
            <ol style={{ fontSize: 15, color: C.sub, lineHeight: 1.7, margin: "0 0 14px", paddingInlineStart: 20 }}>
              <li>פתחי את האפליקציה בדפדפן Chrome.</li>
              <li>הקישי על תפריט שלוש הנקודות (⋮) בפינה העליונה.</li>
              <li>בחרי "הוספה למסך הבית" (או "התקנת אפליקציה").</li>
              <li>אשרי - והאייקון יופיע במסך הבית.</li>
            </ol>
            <div style={{ fontSize: 15.5, fontWeight: 700, color: C.brandD, marginBottom: 4 }}>אייפון (Safari)</div>
            <ol style={{ fontSize: 15, color: C.sub, lineHeight: 1.7, margin: "0 0 16px", paddingInlineStart: 20 }}>
              <li>פתחי את האפליקציה בדפדפן Safari.</li>
              <li>גללי לתחתית המסך, לסרגל של ספארי. <b>מה שאת רואה שם קובע:</b><IosBarOptions /></li>
              <li>הקישי על החץ שבפינה השמאלית התחתונה, "הצגת עוד", כדי לפתוח את כל הרשימה.</li>
              <li>בחרי "הוספה למסך הבית" (Add to Home Screen).</li>
              <li>הקישי "הוספה" (Add) - והאייקון יופיע במסך הבית.</li>
            </ol>
            <div style={{ fontSize: 15.5, fontWeight: 700, color: C.brandD, marginBottom: 4 }}>לרענון האפליקציה באייפון</div>
            <p style={{ fontSize: 14.5, color: C.sub, lineHeight: 1.7, margin: "0 0 16px" }}>באייפון משיכה למטה לא מרעננת את האפליקציה. כדי לרענן: סגרי אותה לגמרי (החליקי מלמטה למעלה ועצרי באמצע, ואז החליקי את הכרטיס של האפליקציה כלפי מעלה), ופתחי שוב מהאייקון.</p>
            <Btn onClick={() => setShowInstall(false)}>סגירה</Btn>
          </div>
        </div>
      )}
    </div>
  );
}
// Shown when a participant has finished signing up but her programme starts on a
// later Sunday. Day 1 (and everything with it) unlocks at midnight on that date.
// מפתח של "אולי בהמשך" בכרטיס החברה במסך ההמתנה. רון, 18.11.2026: "אם היא לחצה אולי
// בהמשך אז תעיף את זה, אם היא לא לחצה תשאיר את זה". כלומר הכרטיס חוזר בכל כניסה עד
// שהיא דוחה אותו פעם אחת, ואז לא חוזר. v8.58.
const PRESTART_REF_LATER_KEY = "mp_prestart_ref_later_v1";

function PreStartScreen({ name, startDate, glow = false, glowSoon = false, glowSoonSolo = false, onOpenGlow, refInfo = null }) {
  // Phone only: on a desktop there is no home screen to put the icon on.
  const isPhone = typeof navigator !== "undefined" && /iphone|ipad|ipod|android/i.test(navigator.userAgent || "");
  // אותו זיהוי של השורה "התקנת האפליקציה על הטלפון" בפרופיל. בדפדפן היא רואה קופסה
  // שאומרת שהאפליקציה עוד לא מותקנת וכפתור להנחיות, ומהאייקון את ההסבר איך חוזרים. v8.58.
  const installedApp = (typeof window !== "undefined" && window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) || (typeof navigator !== "undefined" && navigator.standalone === true);
  const [showInstall, setShowInstall] = useState(false);
  const [refLater, setRefLater] = useState(() => { try { return localStorage.getItem(PRESTART_REF_LATER_KEY) === "1"; } catch (e) { return false; } });
  const dismissRef = () => { setRefLater(true); try { localStorage.setItem(PRESTART_REF_LATER_KEY, "1"); } catch (e) {} };
  const start = new Date(startDate);
  const daysLeft = Math.max(0, Math.ceil((start - new Date(TODAY)) / 86400000));
  const dateStr = start.toLocaleDateString("he-IL", { day: "numeric", month: "numeric", year: "numeric" });
  const dayName = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"][start.getDay()];
  // **המסך כולו נכנס בגובה של טלפון אחד**, רון 18.11.2026: "שהוא כולו נכנס במסך אחד".
  // לכן המרווחים קטנים, התאריך והספירה בשתי שורות, וענת בשורה אחת עם החתימה.
  const box = { borderRadius: 14, padding: "11px 12px", margin: "10px 0 0", textAlign: "right" };
  const btn = { flex: 1, textAlign: "center", background: C.brand, color: "#fff", border: 0, borderRadius: 11, padding: 9, fontSize: 15, fontWeight: 700, fontFamily: fontStack, cursor: "pointer", textDecoration: "none" };
  return (
    <div data-prestart style={{ flex: 1, overflowY: "auto", padding: "18px 16px 16px", textAlign: "center", fontFamily: fontStack }}>
      <img src={MEDAL_SRC} alt="" width={48} height={48} style={{ display: "block", margin: "0 auto 6px" }} />
      <div style={{ fontSize: 22, fontWeight: 700, color: C.ink, lineHeight: 1.35 }}>הכל מוכן{name && name.trim() ? `, ${name.trim()}` : ""} 💜</div>
      <div style={{ fontSize: 15.5, color: C.brandD, lineHeight: 1.45, marginTop: 6 }}>התוכנית שלך מתחילה ביום {dayName}, <b style={{ color: C.brand }}>{dateStr}</b></div>
      <div style={{ fontSize: 15.5, fontWeight: 700, color: C.brand, lineHeight: 1.45 }}>{daysLeft === 0 ? "מתחילות מחר!" : daysLeft === 1 ? "נשאר יום אחד" : `נשארו ${daysLeft} ימים`}</div>
      <p style={{ fontSize: 15.5, color: C.sub, lineHeight: 1.5, margin: "8px 0 0" }}>נתראה כאן ביום הראשון, ומשם יוצאות לדרך יחד 🌸 ענת</p>
      {/* **חברה מביאה חברה, רק למי שיש לה קוד** (סמארט, v8.39). הנוסח של רון, 18.11.2026.
          "יותר כיף" ולא "קל יותר להתמיד": רון, "כשאתה אומר למישהי שהיא צריכה חברה בשביל
          זה אתה מוריד מהאפליקציה". קול המערכת, בלי חתימה. */}
      {refInfo && refInfo.code && !refLater && (
        <div data-prestart-ref style={{ ...box, background: C.panel, border: `1.5px solid ${C.brand}` }}>
          <div style={{ fontSize: 15.5, fontWeight: 700, color: C.brandD, lineHeight: 1.5 }}>רוצה לעשות את זה יחד עם חברה? 💜</div>
          <div style={{ fontSize: 14.5, color: C.ink, lineHeight: 1.5, marginTop: 3 }}>הכי כיף לעבור את התוכנית עם מישהי קרובה, ולחגוג יחד את ההצלחות, את ההתקדמות ואת התוצאות. אם היא מצטרפת דרך הקישור שלך, שתיכן מקבלות <b style={{ color: C.brandD, fontWeight: 800 }}>חודש נוסף במתנה</b>.</div>
          <div style={{ display: "flex", gap: 8, marginTop: 8, alignItems: "center" }}>
            <a href={refWhatsApp(refInfo.code, startDate)} target="_blank" rel="noopener" onClick={() => usageBump("ref_wa_prestart")} style={btn}>שליחה לחברה בוואטסאפ</a>
            <div data-prestart-ref-later onClick={dismissRef} style={{ fontSize: 14, color: C.brandD, padding: "0 6px", cursor: "pointer" }}>אולי בהמשך</div>
          </div>
          <div style={{ fontSize: 15, fontWeight: 700, color: C.brandD, lineHeight: 1.5, marginTop: 8 }}>ניתן לצרף חברה בכל זמן. הקישור נמצא תמיד בפרופיל.</div>
        </div>
      )}
      {/* בטלפון בלבד. **בדפדפן:** קופסה כתומה שאומרת שהאפליקציה עוד לא מותקנת, וכפתור
          שפותח את מסך ההתקנה עם ההנחיות של הטלפון שלה. **מהאייקון:** איך חוזרים.
          "הכי קל: הוסיפי למסך הבית" ירד, כי הופיע גם למי שכבר התקינה. רון, 18.11.2026. */}
      {isPhone && !installedApp && (
        <div data-prestart-install style={{ ...box, background: C.amberBg, border: `1.5px solid ${C.amber}` }}>
          <div style={{ fontSize: 15.5, fontWeight: 700, color: "#8a4c06", lineHeight: 1.5 }}>📲 האפליקציה עדיין לא מותקנת בטלפון שלך</div>
          <div style={{ fontSize: 14.5, color: C.ink, lineHeight: 1.5, marginTop: 3 }}>כרגע את בדפדפן. כדי שיהיה לך קל לחזור אליה, כדאי להוסיף אותה למסך הבית. זה לוקח דקה.</div>
          <div style={{ display: "flex", marginTop: 8 }}><button onClick={() => setShowInstall(true)} style={{ ...btn, background: C.amber }}>איך מתקינים</button></div>
        </div>
      )}
      {isPhone && installedApp && (
        <div data-prestart-return style={{ ...box, background: C.brandBg, display: "flex", gap: 10, alignItems: "center" }}>
          <img src="/icon-192.png" alt="" width={44} height={44} style={{ borderRadius: 10, flexShrink: 0 }} />
          <div style={{ fontSize: 14.5, color: C.ink, lineHeight: 1.5 }}>אפשר לסגור את האפליקציה. <b>כדי לחזור</b>, לוחצים על האייקון <b>מיי פריים 360</b>. לא מוצאת? חפשי "מיי פריים" בטלפון.</div>
        </div>
      )}
      {/* Only for a woman who is marked for the bonus. It opens straight onto the bonus
          list rather than the content screen: before her start date nothing at all is
          unlocked, so the ordinary screen would be empty and read as broken.
          **בתחתית מ-v8.58**, רון: "את הבונוס תשים למטה". */}
      {glow && hasGlow() && (
        <div style={{ ...box, background: C.panel, border: `1px solid ${C.brand}` }}>
          <div style={{ fontSize: 15.5, fontWeight: 700, color: C.brandD, lineHeight: 1.5 }}>💄 בונוס שמחכה לך כבר עכשיו</div>
          <div style={{ fontSize: 14.5, color: C.ink, lineHeight: 1.5, margin: "3px 0 8px" }}>שלושה שיעורי איפור וטיפוח מתוך תוכנית מיי פריים Glow, עם ורד ספיבק.</div>
          <Btn onClick={onOpenGlow}>לצפייה בשיעורים</Btn>
        </div>
      )}
      {/* הקורס המלא במתנה, שנפתח לה ביום הראשון. **בלי כפתור, כי אין עדיין לאן
          ללחוץ.** הקופי הוא של רון, 15 בספטמבר 2026. מוצג למתנה בלבד: קורס
          שנקנה בכסף פתוח לה מיד וגם בתקופת ההמתנה. */}
      {glowSoon && (
        <div style={{ ...box, background: C.panel, border: `1px solid ${C.brand}` }}>
          <div style={{ fontSize: 14.5, color: C.ink, lineHeight: 1.5 }}>💄 קורס הביוטי Glow המלא במתנה יפתח באפליקציה ביום הראשון של התוכנית, יחד עם כל התכנים של תוכנית הליווי.</div>
        </div>
      )}
      {/* **הטבת סולו: היא שילמה על הקורס, ובסולו אין ליווי**, ולכן בלי "במתנה" ובלי
          "תוכנית הליווי". נוסח של רון, 27 בספטמבר 2026. v7.55. */}
      {glowSoonSolo && (
        <div style={{ ...box, background: C.panel, border: `1px solid ${C.brand}` }}>
          <div style={{ fontSize: 14.5, color: C.ink, lineHeight: 1.5 }}>💄 קורס הביוטי Glow המלא יפתח באפליקציה ביום הראשון של התוכנית, יחד עם כל התכנים שלך.</div>
        </div>
      )}
      <div style={{ fontSize: 13, color: C.faint, lineHeight: 1.5, marginTop: 10 }}>אפשר לעדכן את הפרטים שלך בכל רגע דרך הפרופיל.</div>
      {/* מסך ההתקנה המלא, עם ההנחיות של הטלפון שלה בלבד: באייפון ההדרכה המונפשת,
          באנדרואיד הסרטון והשלבים של כרום. "כמו שצריך", רון 18.11.2026. */}
      {showInstall && (
        <div data-prestart-install-screen style={{ position: "fixed", inset: 0, zIndex: 80, background: C.bg, display: "flex", flexDirection: "column" }}>
          <InstallGate onClose={() => setShowInstall(false)} />
        </div>
      )}
    </div>
  );
}

function DayScreen({ date, setDate, today = TODAY, log, targets, dailyTarget, profile, activityLog, waterByDate, setWaterForDate, onWater, stepsByDate, onEditSteps, editEntry, deleteEntry, onRecommend, onAddCalorie, checkins, onOpenCheckin, onOpenCollection, onOpenSummary, stepAction, onStepSetup, tipsSeen, onTipsSeen, onStartTour, onStepsHelp, onOpenContent, onOpenOnboard, weightNow = 0, catchupDue = false, onOpenCatchup, introLock = false, overlayOpen = false, glow = false, freeze = null, contLeft = null, onOpenCont, contRenew = false }) {
  const dayLog = log.filter((e) => e.date === date);
  // הרשימה מוצגת לפי סדר ההזנה, וזו ברירת המחדל. משתתפת ביקשה לראות אותה לפי
  // הארוחה, כדי לדעת מה אכלה מתי. הבחירה נזכרת על המכשיר שלה, כי מי שמעדיפה
  // לפי ארוחה לא צריכה ללחוץ כל יום מחדש. שינוי תצוגה בלבד: שום מספר לא זז.
  const [byMeal, setByMeal] = useState(() => { try { return localStorage.getItem(DIARY_ORDER_KEY) === "meal"; } catch { return false; } });
  const toggleOrder = () => setByMeal((v) => { const n = !v; try { localStorage.setItem(DIARY_ORDER_KEY, n ? "meal" : "add"); } catch {} return n; });
  // sort יציב, ולכן בתוך כל ארוחה נשמר סדר ההזנה. ארוחה שאינה ברשימה יורדת לסוף
  // במקום לעלות לראש, וזה מה שקורה כש-indexOf מחזיר מינוס אחת.
  const shownLog = byMeal ? dayLog.slice().sort((a, b) => mealRank(a.meal) - mealRank(b.meal)) : dayLog;
  // בקשה של משתתפת: "רואים רשימה ארוכה, אומנם מסווגים, אבל לא רואה את סך הקלוריות
  // שאכלתי בכל ארוחה". הסכומים מוצגים בשורת כותרת מעל כל ארוחה, ובמצב "לפי הארוחה"
  // בלבד. בסדר ההזנה הפריטים של אותה ארוחה אינם צמודים, ולכן אין שם מה לסכם.
  const mealSums = {};
  dayLog.forEach((e) => { const m = mealSums[e.meal] || (mealSums[e.meal] = { kcal: 0, p: 0 }); m.kcal += e.kcal || 0; m.p += e.p || 0; });
  const consumed = dayLog.reduce((s, e) => s + (e.kcal || 0), 0);
  const dayAct = activityLog.filter((a) => a.date === date);
  const actKcal = dayAct.reduce((s, a) => s + (a.kcal || 0), 0);
  const stepsOpen = unlockedOn(profile.startDate, date, STEPS_UNLOCK);
  const steps = (stepsByDate && stepsByDate[date]) || 0;
  const stepKcal = stepsOpen ? stepsKcal(steps, weightNow || profile.weightKg) : 0;
  const budget = dailyTarget + actKcal + stepKcal;
  const macros = dayLog.reduce((s, e) => ({ p: s.p + (e.p || 0), f: s.f + (e.f || 0), c: s.c + (e.c || 0), fib: s.fib + (e.fib || 0) }), { p: 0, f: 0, c: 0, fib: 0 });
  // NOT clamped, on purpose. The programme is 70 days, ten weeks of seven, and week 11 is
  // genuinely week 11: from there she keeps tracking through the three months of access,
  // today's lesson card is empty, and everything she has already done stays reachable
  // under "כל התוכנית". Clamping made the tracker claim week 10 for ever. What actually
  // broke was the card disappearing and taking the only way in with it - handled below.
  const week = programWeekFor(profile.startDate, date);
  const macroOpen = unlockedOn(profile.startDate, date, MACRO_UNLOCK);
  const waterOpen = unlockedOn(profile.startDate, date, WATER_UNLOCK);
  const cupMl = profile.cupMl || DEFAULT_CUP_ML;
  const waterMl = waterMlOf(waterByDate[date]);
  const waterCups = Math.round((waterMl / cupMl) * 10) / 10;
  const targetCups = Math.round(WATER_TARGET_ML / cupMl);
  const selRef = useRef(null);
  const cupMlD = profile.cupMl || DEFAULT_CUP_ML;
  const dow = dowOf(date);
  const progDay = programDayNumber(profile.startDate, date);
  // רינדור מחדש ברגע שהשבת יוצאת, כדי שמי שהאפליקציה פתוחה אצלה לא תצטרך לצאת ולחזור.
  const [, setShabbatTick] = useState(0);
  const isShabbatRest = profile.keepShabbat && dow === 0 && shabbatLocked(true, date, today, nowDate().getTime());
  useEffect(() => {
    if (!isShabbatRest || date !== today) return;
    const ms = shabbatOutAt(date) - nowDate().getTime();
    if (ms <= 0 || ms > 86400000) return;
    const t = setTimeout(() => setShabbatTick((x) => x + 1), ms + 1000);
    return () => clearTimeout(t);
  }, [isShabbatRest, date, today]);
  const isIntro = progDay === 1;
  // Day 2 introduces the steps task and nothing else - calories, the tracker and
  // the plus button all belong to day 3.
  const stepsOnlyDay = progDay === 2;
  const diaryStartDay = progDay === 3;
  const baseline = stepBaseline(stepsByDate, profile.startDate);
  // Running goal: stored value if set, else baseline + cumulative offset; null in week 1 (still measuring).
  const dayStepGoal = effectiveStepGoal(profile.stepGoal, week);
  const checkinOpen = TRACKER_ENABLED && unlockedOn(profile.startDate, date, CHECKIN_UNLOCK);
  const hasManualTask = checkinOpen && tasksForDate(profile.startDate, date, profile.keepShabbat, profile.fasting).some((t) => !t.auto);
  const stepBannerActive = !!(stepAction && stepAction.kind === "baseline");
  const [tipQueue, setTipQueue] = useState([]);
  const [tipIdx, setTipIdx] = useState(-1);
  useEffect(() => {
    if (tipIdx !== -1) return;
    if (isIntro || isShabbatRest) return;
    if (overlayOpen) return; // never start a tip over an open sheet/modal (no on-screen target -> no spotlight)
    const ctx = { progDay, stepsOpen, waterOpen, macroOpen, checkinOpen, manualTracker: hasManualTask, stepBanner: stepBannerActive, week, weeklySummaryShown: checkinOpen && (dow === 6 || dow === 0) };
    const due = TIPS.filter((t) => t.due(ctx) && !(tipsSeen || []).includes(t.key) && !["cal", "steps", "tracker", "cabinet"].includes(t.key));
    if (due.length) { setTipQueue(due); setTipIdx(0); }
  }, [progDay, stepsOpen, waterOpen, macroOpen, checkinOpen, hasManualTask, stepBannerActive, tipsSeen, tipIdx, isIntro, isShabbatRest, week, dow, overlayOpen]);
  const tipAdvance = () => setTipIdx((i) => { const n = i + 1; if (n >= tipQueue.length) { onTipsSeen && onTipsSeen(tipQueue.map((t) => t.key)); setTipQueue([]); return -1; } return n; });
  // First-bubble choice ("רוצה שאראה לך דוגמה?"). For now both continue to the next bubble;
  // the step-by-step food-example bubbles (the YES path) will be inserted here once their content is provided.
  const tipChoose = (yes) => { tipAdvance(); };
  const ciWeek = Math.min(week, 10);
  const ciTasks = checkinOpen ? tasksForDate(profile.startDate, date, profile.keepShabbat, profile.fasting) : [];
  const ciAnswers = (checkins && checkins[date]) || {};
  const ciAuto = autoStatusFor(date, stepsByDate, waterByDate, log, targets, cupMlD, activityLog);
  const ciLocked = date === today && new Date().getHours() < CHECKIN_REVEAL_HOUR;
  useEffect(() => { if (selRef.current) selRef.current.scrollIntoView({ inline: "center", block: "nearest" }); }, [date]);
  // After a freeze her start date sits later than her diary really began, so the strip is
  // anchored on where she actually started and not on the computed date. Otherwise every day
  // she filled before the freeze would fall behind the anchor and disappear from her own
  // diary, and those days are hers.
  const stripFrom = (freeze && freeze.origStart && freeze.origStart < profile.startDate) ? freeze.origStart : profile.startDate;
  const backN = Math.min(200, Math.max(0, programDayNumber(stripFrom, today) - 1));
  // The days she was away are simply not there. Not empty, not red, not labelled: absent.
  const inFreeze = (d) => !!(freeze && freeze.from && freeze.back && d >= freeze.from && d < freeze.back);
  const days = Array.from({ length: backN + 5 }, (_, i) => addDays(today, i - backN)).filter((d) => !inFreeze(d));
  const dayProgress = (d) => {
    if (!TRACKER_ENABLED) return 0;
    if (!unlockedOn(profile.startDate, d, CHECKIN_UNLOCK)) return 0;
    const ts = tasksForDate(profile.startDate, d, profile.keepShabbat).filter((t) => !t.optional);
    if (!ts.length) return 0;
    const ans = (checkins && checkins[d]) || {};
    const au = autoStatusFor(d, stepsByDate, waterByDate, log, targets, cupMlD, activityLog);
    const dn = ts.filter((t) => taskDone(t, ans, au)).length;
    return dn / ts.length;
  };
  const swipe = useRef({ x: 0, y: 0 });
  const goDay = (delta) => {
    const minT = new Date(stripFrom).getTime(), maxT = new Date(today).getTime();
    let d = addDays(date, delta);
    if (shabbatLocked(profile.keepShabbat, d, today, nowDate().getTime())) d = addDays(d, delta);
    // Step straight over the frozen stretch, so swiping never lands on a day she was away.
    let guard = 0;
    while (inFreeze(d) && guard++ < 400) d = addDays(d, delta);
    const t = new Date(d).getTime();
    if (t < minT || t > maxT) return;
    setDate(d);
  };
  const onTouchStart = (e) => { const t = e.touches[0]; swipe.current = { x: t.clientX, y: t.clientY }; };
  const onTouchEnd = (e) => {
    const t = e.changedTouches[0];
    const dx = t.clientX - swipe.current.x, dy = t.clientY - swipe.current.y;
    if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.5) goDay(dx > 0 ? 1 : -1);
  };
  return (
    <div style={{ padding: "8px 0 24px" }}>
      {tipIdx >= 0 && tipIdx < tipQueue.length && <TutorialOverlay steps={tipQueue} idx={tipIdx} onNext={tipAdvance} onChoice={tipChoose} />}
      <div style={{ position: "relative" }}>
      <div data-tut="daystrip" className="no-textscale" style={{ display: "flex", gap: 6, overflowX: "auto", padding: "8px 16px 4px" }}>
        {days.map((d) => {
          const sel = d === date; const isToday = d === today; const isFuture = d > today; const dd = parseDay(d); const isRest = shabbatLocked(profile.keepShabbat, d, today, nowDate().getTime()); const off = isFuture || isRest; const pct = dayProgress(d);
          return (
            <button key={d} ref={sel ? selRef : null} disabled={off} onClick={() => { if (!off) setDate(d); }} title={isRest ? "שבת - יום מנוחה" : (isFuture ? "יום עתידי - ייפתח בתאריך הזה" : undefined)} style={{ flex: "0 0 auto", width: 50, border: isToday && !sel ? `2px solid ${C.brand}` : "2px solid transparent", borderRadius: 12, overflow: "hidden", padding: 0, background: sel ? C.brand : (isToday ? C.brandBg : C.bg), color: off ? C.faint : (sel ? "#fff" : C.ink), cursor: off ? "default" : "pointer", opacity: off ? 0.4 : 1, textAlign: "center" }}>
              {isToday && <div style={{ background: sel ? C.brandD : C.brand, color: "#fff", fontSize: 11, fontWeight: 700, padding: "2px 0", lineHeight: 1.3 }}>היום</div>}
              <div style={{ padding: "7px 0" }}>
                <div style={{ fontSize: 14, opacity: 0.85 }}>{HE_DAYS[dd.getUTCDay()]}</div>
                <div style={{ fontSize: 18, fontWeight: 700, margin: "2px 0" }}>{dd.getUTCDate()}/{dd.getUTCMonth() + 1}</div>
                <div style={{ height: 4, margin: "5px 6px 0", borderRadius: 3, position: "relative", background: sel ? "rgba(255,255,255,0.35)" : C.line, overflow: "hidden" }}>
                  {pct > 0 && <div style={{ position: "absolute", top: 0, right: 0, bottom: 0, width: `${Math.round(pct * 100)}%`, borderRadius: 3, background: sel ? "#fff" : lerpHex("#F4B8D2", "#D81B7A", pct) }} />}
                </div>
              </div>
            </button>
          );
        })}
      </div>
      </div>
      {week === 1 && progDay >= 3 && (
      <div style={{ display: "flex", justifyContent: "center", padding: "6px 16px 0" }}>
        <span data-tut="tourbtn" />
      </div>
      )}

      {stepAction && (
        <div data-tut="stepbanner" onClick={onStepSetup} role="button" aria-label="קביעת יעד צעדים" style={{ margin: "10px 16px 0", background: C.amberBg, border: `1.5px solid ${C.amber}`, borderRadius: 14, padding: "12px 14px", display: "flex", alignItems: "center", gap: 10, cursor: "pointer" }}>
          <span style={{ fontSize: 21 }}>⭐</span>
          <div style={{ flex: 1, textAlign: "right" }}>
            <div style={{ fontSize: 15.5, fontWeight: 700, color: C.ink }}>{stepAction.kind === "baseline" ? "קביעת ממוצע צעדים יומי" : "היעד שלך עולה השבוע"}</div>
            <div style={{ fontSize: 13.5, color: C.sub }}>{stepAction.kind === "baseline" ? "הקישי כדי לקבוע את נקודת ההתחלה שלך" : "הקישי לעדכון היעד"}</div>
          </div>
          <ChevronLeft size={18} color={C.amber} />
        </div>
      )}
      {isIntro ? (
        <div onTouchStart={onTouchStart} onTouchEnd={onTouchEnd} style={{ padding: "34px 20px 64px" }}>
          <div style={{ textAlign: "center", marginBottom: 22 }}>
            <img src={MEDAL_SRC} alt="" width={92} height={92} style={{ display: "block", margin: "0 auto 14px" }} />
            <div style={{ fontSize: 21, fontWeight: 700, color: C.ink, lineHeight: 1.4 }}>ברוכה הבאה למיי פריים 💜</div>
          </div>
          {progDay === 1 && (
            <div data-tut="onboardcard" onClick={onOpenOnboard} role="button" aria-label="הדרכה ראשונית"
              style={{ background: `linear-gradient(135deg, ${C.brand}, ${C.brandD})`, borderRadius: 16, padding: "14px 15px", marginBottom: 14, cursor: "pointer", display: "flex", alignItems: "center", gap: 12, fontFamily: fontStack, boxShadow: "0 4px 14px rgba(168,66,92,0.28)" }}>
              <div style={{ flexShrink: 0, width: 44, height: 44, borderRadius: 12, background: "rgba(255,255,255,0.22)", display: "flex", alignItems: "center", justifyContent: "center" }}><Sparkles size={22} color="#fff" /></div>
              <div style={{ flex: 1, minWidth: 0, textAlign: "right" }}>
                <div style={{ fontSize: 20, fontWeight: 700, color: "#fff", lineHeight: 1.4 }}>הדרכה ראשונית</div>
                <div style={{ fontSize: 15, color: "rgba(255,255,255,0.92)", marginTop: 3 }}>כל מה שצריך לדעת כדי להתחיל 💜</div>
              </div>
              <ChevronLeft size={20} color="#fff" style={{ flexShrink: 0 }} />
            </div>
          )}
          {CONTENT_ENABLED && contentForDay(week, dow) && (
            <div style={{ textAlign: "right" }}><ContentDayCard week={week} dow={dow} C={C} font={fontStack} onOpen={onOpenContent} glow={glow} /></div>
          )}
        </div>
      ) : isShabbatRest ? (
        <div style={{ padding: "36px 24px 60px", textAlign: "center", color: C.faint }}>
          <div style={{ fontSize: 57, marginBottom: 12 }}>🤍</div>
          <div style={{ fontSize: 24, fontWeight: 700, color: C.sub }}>שבת שלום</div>
          <div style={{ fontSize: 17, marginTop: 10, lineHeight: 1.7 }}>היום יום מנוחה - בלי מעקב ובלי מדידה.<br />נתראה במוצאי שבת 🌙</div>
        </div>
      ) : (
      <div onTouchStart={onTouchStart} onTouchEnd={onTouchEnd} style={{ padding: "0 16px" }}>
        {contLeft !== null && <ContSlimCard daysLeft={contLeft} onOpen={onOpenCont} renew={contRenew} />}
        {CONTENT_ENABLED && (contentForDay(week, dow)
          ? <ContentDayCard week={week} dow={dow} C={C} font={fontStack} onOpen={onOpenContent} glow={glow} />
          : (
            <div onClick={onOpenContent} role="button" aria-label="כל התוכנית"
              style={{ background: `linear-gradient(135deg, ${C.brand}, ${C.brandD})`, borderRadius: 16, padding: "14px 15px", marginBottom: 14, cursor: "pointer", display: "flex", alignItems: "center", gap: 12 }}>
              <div style={{ flexShrink: 0, width: 44, height: 44, borderRadius: 12, background: "rgba(255,255,255,0.22)", display: "flex", alignItems: "center", justifyContent: "center" }}><Sparkles size={22} color="#fff" /></div>
              <div style={{ flex: 1, minWidth: 0, textAlign: "right" }}>
                <div style={{ fontSize: 20, fontWeight: 700, color: "#fff", lineHeight: 1.4 }}>התכנים שלך</div>
                <div style={{ fontSize: 15, color: "rgba(255,255,255,0.92)", marginTop: 3 }}>אין תוכן חדש היום. כל התוכנית פתוחה לך 💜</div>
              </div>
              <ChevronLeft size={20} color="#fff" style={{ flexShrink: 0 }} />
            </div>
          ))}
        {catchupDue && (
          <div onClick={onOpenCatchup} role="button" aria-label="הדרכה וסקירה קצרה"
            style={{ background: `linear-gradient(135deg, ${C.brand}, ${C.brandD})`, borderRadius: 16, padding: "13px 15px", margin: "10px 0 4px", cursor: "pointer", display: "flex", alignItems: "center", gap: 12, fontFamily: fontStack, boxShadow: "0 4px 14px rgba(168,66,92,0.28)" }}>
            <div style={{ flexShrink: 0, width: 42, height: 42, borderRadius: 12, background: "rgba(255,255,255,0.22)", display: "flex", alignItems: "center", justifyContent: "center" }}><Sparkles size={21} color="#fff" /></div>
            <div style={{ flex: 1, minWidth: 0, textAlign: "right" }}>
              <div style={{ fontSize: 18, fontWeight: 700, color: "#fff", lineHeight: 1.4 }}>הדרכה וסקירה קצרה</div>
              <div style={{ fontSize: 14, color: "rgba(255,255,255,0.92)", marginTop: 2 }}>מה שכבר פתוח לך באפליקציה 💜</div>
            </div>
            <ChevronLeft size={19} color="#fff" style={{ flexShrink: 0 }} />
          </div>
        )}
        {diaryStartDay && (
          <div style={{ background: C.amberBg, border: `1px solid ${C.amber}`, borderRadius: 14, padding: "12px 14px", marginBottom: 12 }}>
            <div style={{ fontSize: 15.5, color: C.ink, lineHeight: 1.7, marginBottom: 10 }}>היום מתחילה משימת יומן התזונה. כדאי לצפות בהנחיות המשימה בסרטונים של היום לפני שממלאים, ואז להתחיל לתעד כאן את הארוחות שלך.</div>
            <button onClick={onStartTour} style={{ width: "100%", border: "none", borderRadius: 11, padding: "11px", background: C.amber, color: "#fff", fontSize: 15.5, fontWeight: 700, fontFamily: fontStack, cursor: "pointer" }}>הסבר: איך למלא את יומן התזונה ולהשתמש באפליקציה</button>
          </div>
        )}
        {stepsOnlyDay && (
          <div style={{ background: C.amberBg, border: `1px solid ${C.amber}`, borderRadius: 14, padding: "12px 14px", marginBottom: 12 }}>
            <div style={{ fontSize: 15.5, color: C.ink, lineHeight: 1.7, marginBottom: 10 }}>היום מתחילה משימת הצעדים. כדאי לצפות בהנחיות המשימה בסרטונים של היום לפני שממלאים, ואז להזין כאן את מספר הצעדים.</div>
            <button onClick={onStepsHelp} style={{ width: "100%", border: "none", borderRadius: 11, padding: "11px", background: C.amber, color: "#fff", fontSize: 15.5, fontWeight: 700, fontFamily: fontStack, cursor: "pointer" }}>הסבר: איך למלא צעדים באפליקציה</button>
          </div>
        )}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", justifyItems: "center", alignItems: "start", rowGap: 10, columnGap: 6, marginTop: 2, marginBottom: 10 }}>
          {!stepsOnlyDay && <div data-tut="cal" style={{ gridColumn: 1, gridRow: 1 }}><Ring consumed={consumed} budget={budget} size={124} onPlus={onAddCalorie} /></div>}
          {stepsOpen && <div data-tut="steps" style={{ gridColumn: stepsOnlyDay ? "1 / -1" : 2, gridRow: 1 }}><MetricRing value={steps} goal={dayStepGoal || 0} verb="צעדת" color={C.amber} track={C.amberBg} label="צעדים" sub={dayStepGoal ? `מתוך ${dayStepGoal.toLocaleString()}` : ""} onPlus={onEditSteps} size={124} /></div>}
          {macroOpen && <div data-tut="protein" style={{ gridColumn: 1, gridRow: 2 }}><ProteinRing consumed={macros.p} target={targets.protein} size={124} /></div>}
          {waterOpen && <div data-tut="water" style={{ gridColumn: 2, gridRow: 2 }}><MetricRing value={waterMl} goal={WATER_TARGET_ML} bigText={String(waterCups)} verb="שתית" color={C.water} track={C.waterBg} label="כוסות מים" sub={`${waterMl.toLocaleString()} מ"ל מתוך ${targetCups} כוסות`} onPlus={onWater} size={124} /></div>}
        </div>
        {checkinOpen && ciTasks.length > 0 && <CheckinCard date={date} today={today} week={ciWeek} phaseWeek={week} tasks={ciTasks} answers={ciAnswers} auto={ciAuto} locked={ciLocked} onOpen={onOpenCheckin} onOpenCollection={onOpenCollection} onOpenSummary={onOpenSummary} hideRewards={!!profile.hideRewards} freeze={freeze} startDate={profile.startDate} />}

        {/* **סכימה של מה שאכלה, בלי יעדים.** החלטה של רון, 30 באוגוסט 2026: "אל תשים
            שם בכלל יעדים, פשוט תרשום סכימה של מה שהיא אכלה, שומן פחמימות חלבון, ובלי
            סיבים." יעד קיים רק לחלבון, והוא כבר יושב בטבעת שמעל. נפתחת ביום שמשימת
            החלבון נפתחת, ולא לפני. */}
        {macroOpen && (
          <div style={{ display: "flex", border: `1px solid ${C.line}`, borderRadius: 10, overflow: "hidden", margin: "14px 0 0" }}>
            {[{ label: "חלבון", v: macros.p, color: C.macroP }, { label: "שומן", v: macros.f, color: C.macroF }, { label: "פחמימות", v: macros.c, color: C.macroC }].map((m, i) => (
              <div key={m.label} style={{ flex: 1, textAlign: "center", padding: "7px 4px", borderInlineStart: i ? `1px solid ${C.line}` : "none" }}>
                <div style={{ fontSize: 12.5, color: C.sub, display: "inline-flex", alignItems: "center", gap: 4 }}><span style={{ width: 7, height: 7, borderRadius: "50%", background: m.color }} />{m.label}</div>
                <div style={{ fontSize: 15, fontWeight: 600, color: C.ink, marginTop: 1 }}>{Math.round(m.v)} ג׳</div>
              </div>
            ))}
          </div>
        )}

        {dayAct.length > 0 && (
          <>
            <div style={{ fontSize: 14, color: C.faint, marginBottom: 2 }}>פעילות גופנית</div>
            {dayAct.map((a) => (
              <div key={a.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "9px 0", borderTop: `1px solid ${C.line}`, fontSize: 16 }}>
                <span style={{ display: "flex", alignItems: "center", gap: 7, color: C.ink }}><Dumbbell size={15} color={C.info} /> {a.name}</span>
                <span style={{ display: "flex", alignItems: "center", gap: 10 }}><span style={{ color: C.brandD, fontWeight: 500 }}>+{a.kcal}</span><button onClick={() => deleteEntry(a.id, "activity")} style={{ border: "none", background: "transparent", cursor: "pointer", color: C.faint }}><Trash2 size={14} /></button></span>
              </div>
            ))}
          </>
        )}

        <div data-tut="diarylist" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, margin: "16px 0 2px" }}>
          <span style={{ fontSize: 14, fontWeight: 700, color: C.ink }}>מה שהוזן היום</span>
          {/* הכפתור אומר מה יקרה אם לוחצים עליו, ולא מה מוצג עכשיו. עם פריט אחד
              אין מה לסדר, ולכן הוא לא מוצג בכלל. */}
          {dayLog.length > 1 && (
            <button onClick={toggleOrder} style={{ border: `1px solid ${C.line}`, background: C.panel, borderRadius: 999, padding: "4px 11px", fontSize: 13, color: C.sub, fontFamily: fontStack, cursor: "pointer", whiteSpace: "nowrap" }}>
              {byMeal ? "לפי סדר ההזנה" : "לפי הארוחה"} ⇅
            </button>
          )}
        </div>
        {dayLog.length === 0 && dayAct.length === 0 && <div style={{ fontSize: 16, color: C.faint, padding: "16px 0", textAlign: "center" }}>עדיין לא הוזן דבר ביום זה - הקישי על כפתור ה־+ להוספה</div>}
        {shownLog.map((e, i) => {
        // שורת הכותרת נפתחת בכל פעם שהארוחה מתחלפת. הפריט הראשון בכל קבוצה מוותר על
        // הקו העליון שלו, כדי שלא ייווצרו שני קווים צמודים מתחת לכותרת.
        const head = byMeal && (i === 0 || shownLog[i - 1].meal !== e.meal);
        const ms = head ? (mealSums[e.meal] || { kcal: 0, p: 0 }) : null;
        return (
        <React.Fragment key={e.id}>
        {head && (
          <div style={{ display: "flex", alignItems: "baseline", gap: 7, padding: "13px 0 5px", borderTop: `1px solid ${C.line}` }}>
            <span style={{ fontSize: 14.5, fontWeight: 700, color: C.ink }}>{e.meal}</span>
            <span style={{ fontSize: 13.5, color: C.sub }}>{Math.round(ms.kcal).toLocaleString()} קק״ל{macroOpen ? ` · ${Math.round(ms.p)} ג׳ חלבון` : ""}</span>
          </div>
        )}
          <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "10px 0", borderTop: head ? "none" : `1px solid ${C.line}` }}>
            <div onClick={() => editEntry(e)} style={{ flex: 1, cursor: "pointer" }}>
              <div style={{ fontSize: 16, color: C.ink, display: "flex", alignItems: "center", gap: 6 }}>{e.name} <SrcBadge source={e.source} /></div>
              <div style={{ fontSize: 14, color: C.faint }}>{e.meal} · {e.unit === "serving" ? `${e.servings} ${e.servings === 1 ? (e.pieceUnit || "מנה") : (e.pieceUnit === "חתיכה" ? "חתיכות" : "מנות")}` : `${e.g} ${e.unit === "ml" ? "מ\"ל" : "ג׳"}`} · {e.kcal} קק״ל</div>
              {((e.p || 0) + (e.f || 0) + (e.c || 0) > 0) && (
                <div style={{ fontSize: 12.5, color: C.faint, marginTop: 2 }}>חלבון {Math.round(e.p || 0)} · שומן {Math.round(e.f || 0)} · פחמ׳ {Math.round(e.c || 0)} ג׳</div>
              )}
            </div>
            <button onClick={() => editEntry(e)} style={{ border: "none", background: "transparent", cursor: "pointer", color: C.faint, padding: 4 }}><Pencil size={15} /></button>
            <button onClick={() => deleteEntry(e.id)} style={{ border: "none", background: "transparent", cursor: "pointer", color: C.faint, padding: 4 }}><Trash2 size={15} /></button>
          </div>
        </React.Fragment>
        );
        })}
        <div style={{ textAlign: "center", fontSize: 12.5, color: C.faint, marginTop: 22 }}>MyPrime · v{VERSION}</div>
      </div>
      )}
    </div>
  );
}

function CardHeading({ icon: Icon, text, color = C.brand }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, paddingBottom: 9, marginBottom: 13, borderBottom: `1.5px solid ${C.line}` }}>
      {Icon && <Icon size={20} color={color} />}
      <span style={{ fontSize: 18.5, fontWeight: 700, color: C.ink }}>{text}</span>
    </div>
  );
}

function WeighInTips({ style }) {
  return (
    <div style={{ background: C.brandBg, borderRadius: 12, padding: "12px 14px", marginBottom: 14, ...style }}>
      <div style={{ fontSize: 14.5, fontWeight: 700, color: C.brandD, marginBottom: 8 }}>כדי לעקוב נכון אחרי השינויים במשקל, ההמלצה שלנו:</div>
      <div style={{ fontSize: 14.5, color: C.ink, lineHeight: 1.75 }}>
        <div>1. להישקל פעם אחת בשבוע בלבד</div>
        <div>2. תמיד באותו יום בשבוע</div>
        <div>3. דבר ראשון בבוקר, רצוי ללא בגדים</div>
      </div>
    </div>
  );
}

// הסימן הקטן שמסמן את היעד של יום אחד בגרף הקלוריות. Recharts מוסר את מרכז הנקודה,
// והרוחב קבוע כי כל העמודות באותו רוחב. `key` נדרש כי Recharts משכפל את הרכיב לכל נקודה.
function GoalDash({ cx, cy }) {
  if (cx == null || cy == null) return null;
  return <rect x={cx - 13} y={cy - 1} width={26} height={2.5} rx={1.25} fill={C.brandD} opacity={0.85} />;
}

function ReportScreen({ weights, addWeight, log, targets, onMaintain, programWeek, stepsByDate = {}, activityLog = [], weightKg, startDate, stepGoalStored, stepsOpen, today = TODAY, onEditSteps }) {
  // v9.20: דוח הצעדים לפי שבוע בתוכנית או 7 ימים אחרונים. הבחירה נשמרת במכשיר.
  const [stepsView, setStepsViewRaw] = useState(() => { try { return localStorage.getItem("mp_steps_view_v1") === "last7" ? "last7" : "week"; } catch { return "week"; } });
  const setStepsView = (v) => { setStepsViewRaw(v); try { localStorage.setItem("mp_steps_view_v1", v); } catch {} };
  const data = weights.map((w) => ({ ...w, label: `${parseDay(w.date).getUTCDate()}/${parseDay(w.date).getUTCMonth() + 1}` }));
  const change = Math.round((weights[weights.length - 1].kg - weights[0].kg) * 10) / 10;
  const current = weights[weights.length - 1].kg;
  const lastWDate = parseDay(weights[weights.length - 1].date);
  const lastWUpdate = `${lastWDate.getUTCDate()}.${lastWDate.getUTCMonth() + 1}.${lastWDate.getUTCFullYear()}`;
  const calByDate = {};
  log.forEach((e) => { calByDate[e.date] = (calByDate[e.date] || 0) + e.kcal; });
  const protByDate = {};
  log.forEach((e) => { protByDate[e.date] = (protByDate[e.date] || 0) + (e.p || 0); });
  const goalKcal = targets.targetKcal;
  // כל יום נמדד מול היעד של אותו יום, בדיוק כמו ביומן. עד כאן הדוח השווה את כל שבעת
  // הימים ליעד הבסיסי, ולכן ביום שהיא התאמנה הוא סימן אותה כחורגת בזמן שהיומן הראה
  // לה שנשאר לה תקציב, ובכיוון השני נתן לה וי על גירעון כפול. דיווח של הדס קהלני.
  // אותו חישוב בדיוק כמו ב-DayScreen: היעד ועוד האימון ועוד הצעדים, והצעדים רק מהיום
  // שבו הם נפתחו לה. אותו משקל שהיומן משתמש בו, אחרת אותו יום היה יוצא שני מספרים.
  const actByDate = {};
  (activityLog || []).forEach((a) => { actByDate[a.date] = (actByDate[a.date] || 0) + (a.kcal || 0); });
  const goalOn = (d) => {
    const st = unlockedOn(startDate, d, STEPS_UNLOCK) ? stepsKcal((stepsByDate && stepsByDate[d]) || 0, weightKg) : 0;
    return goalKcal + (actByDate[d] || 0) + st;
  };
  const calSeries = Array.from({ length: 7 }, (_, i) => {
    const d = addDays(TODAY, i - 6);
    const dd = parseDay(d);
    return { label: `${dd.getUTCDate()}/${dd.getUTCMonth() + 1}`, kcal: Math.round(calByDate[d] || 0), goal: Math.round(goalOn(d)), p: protByDate[d] || 0 };
  });
  const loggedDays = calSeries.filter((x) => x.kcal > 0);
  // מתי יום נחשב "עמדה ביעד". החלטה של רון, 22 באוגוסט 2026, אחרי שהוא שאל:
  // "אני מעודד אותה אם אני נותן לה 20 אחוז פחות... אני מודד אותה להגיע לפחות
  // מאשר היעד שכבר נתתי לה והוא כבר מופחת, זה לא ממש טוב."
  //
  // **הגבול התחתון הוא הגבוה מבין 90 אחוז מהיעד או רצפת ה-1,200.** הרצפה כבר
  // קיימת בקוד כמספר הנמוך ביותר שהאפליקציה תיתן כיעד, ולכן היא גם המספר
  // הנמוך ביותר שהיא מוכנה לחגוג עליו. **היא תופסת בדיוק אצל מי שהיעד שלה
  // קרוב אליה, כלומר אישה קטנה או מי שבשמירה מטעמי בריאות.**
  //
  // המרווח נשאר לא סימטרי: 10 אחוז כלפי מטה לטעות רישום, ו-5 בלבד כלפי מעלה,
  // כי חריגה היא בדיוק מה שהמעקב נועד לתפוס.
  // **ומי שבשמירה נמדדת אחרת, החלטה של רון:** אצלה היעד הוא בדיוק המשקל שאינו
  // זז, ולכן מרווח של 10 אחוז כלפי מטה הוא כבר ירידה. אצלה 5 אחוז בלבד, ובלי
  // רצפת ה-1,200: היעד שלה הוגבל אליה דווקא מפני שהיא צורכת פחות ממנה, כלומר
  // 1,200 הוא **מעל** מה שהיא שורפת ולא מתחתיו, ואין כאן שום גירעון כפול.
  const CAL_MET_LOW = 0.9, CAL_MET_LOW_MAINT = 0.95, CAL_MET_HIGH = 1.05;
  const metFloor = (g) => (onMaintain ? g * CAL_MET_LOW_MAINT : Math.max(g * CAL_MET_LOW, KCAL_FLOOR));
  const calMet = (kc, g) => g > 0 && kc >= metFloor(g) && kc <= g * CAL_MET_HIGH;
  // ומתחת לטווח אינו כמו מעליו. קודם שניהם נצבעו בכתום, ולכן "אכלתי 900"
  // ו"אכלתי 1,800" נראו לה זהה, וזה מטשטש בדיוק את ההבחנה שחשובה כאן.
  const calBelow = (kc, g) => g > 0 && kc > 0 && kc < metFloor(g);
  const metDays = loggedDays.filter((x) => calMet(x.kcal, x.goal)).length;
  const daysOnTarget = `${metDays}/${loggedDays.length}`;
  // בכרטיס "יעד חלבון" נספרים ימי חלבון, ולא ימי קלוריות. עד v8.36 הוא הציג את
  // daysOnTarget, ומשתתפת שהגיעה לחלבון בכל יום ראתה 0/6 מתחת לכותרת של חלבון.
  // אותו סף של autoStatusFor, שמסמן את משימת החלבון ביומן המעקב: 95 אחוז מהיעד.
  const proteinMetDays = loggedDays.filter((x) => targets.protein > 0 && x.p >= targets.protein * 0.95).length;
  const proteinOnTarget = `${proteinMetDays}/${loggedDays.length}`;
  const maxCal = Math.max(goalKcal, ...calSeries.map((x) => Math.max(x.kcal, x.goal)));
  // The protein task opens on week 3 DAY 4, not on day 1 of week 3. Reading the week alone
  // turned protein on three days early, while the tracker itself already used the exact
  // unlock day - so for three days she could be shown a target that did not exist yet.
  const proteinFocus = unlockedOn(startDate, today, MACRO_UNLOCK);
  const cardBox = { border: `1.5px solid ${C.brand}`, borderRadius: 16, padding: 16, marginBottom: 16, boxShadow: "0 1px 3px rgba(0,0,0,0.04)" };
  const jumpBtn = { flex: 1, border: `1.5px solid ${C.brand}`, background: C.panel, color: C.ink, borderRadius: 12, padding: "10px 6px", fontSize: 14, fontWeight: 600, fontFamily: fontStack, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 5 };
  const stepsRef = useRef(null), calRef = useRef(null), weightRef = useRef(null);
  const jump = (r) => r.current && r.current.scrollIntoView({ behavior: "smooth", block: "start" });
  return (
    <div style={{ padding: "8px 16px 16px" }}>
      <Header title="דוח התקדמות" />
      <div style={{ marginBottom: 12 }}><span style={{ fontSize: 14, background: C.brandBg, color: C.brandD, padding: "4px 10px", borderRadius: 20 }}>שבוע {programWeek} בתוכנית</span></div>
      <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
        {stepsOpen && <button onClick={() => jump(stepsRef)} style={jumpBtn}><Footprints size={15} color={C.brand} /> דוח צעדים</button>}
        <button onClick={() => jump(calRef)} style={jumpBtn}><Target size={15} color={C.brand} /> יעד קלורי</button>
        <button onClick={() => jump(weightRef)} style={jumpBtn}><TrendingDown size={15} color={C.brand} /> משקל</button>
      </div>
      {stepsOpen && (() => {
        const stepsToday = stepsByDate[today] || 0;
        const baseline = stepBaseline(stepsByDate, startDate);
        const goal = effectiveStepGoal(stepGoalStored, programWeek);
        // שבוע בתוכנית: מיום ראשון של השבוע הנוכחי (המחזור מתחיל תמיד בראשון) ועד שבת.
        const pw = startDate ? programWeekFor(startDate, today) : 0;
        const canWeek = pw >= 1;
        const view = canWeek ? stepsView : "last7";
        const ddmm = (d) => `${pad2(parseDay(d).getUTCDate())}.${pad2(parseDay(d).getUTCMonth() + 1)}`;
        let slots, avgLabel, avgVal, avgDates = "", avgEmpty = false, note, graphTitle;
        if (view === "week") {
          const wkStart = addDays(startDate, (pw - 1) * 7);
          const wkEnd = addDays(wkStart, 6);
          const range = `${ddmm(wkStart)} עד ${ddmm(wkEnd)}`;
          slots = Array.from({ length: 7 }, (_, i) => { const d = addDays(wkStart, i); return { d, steps: stepsByDate[d] || 0, future: d > today, isToday: d === today }; });
          const vals = slots.filter((x) => !x.future && x.steps > 0).map((x) => x.steps);
          avgLabel = `ממוצע שבוע ${pw}`;
          avgDates = range;
          if (vals.length < 2) { avgEmpty = true; avgVal = "-"; note = "הממוצע מוצג מיומיים שהזנת בהם צעדים בשבוע הזה"; }
          else { avgVal = Math.round(vals.reduce((a, b) => a + b, 0) / vals.length).toLocaleString(); note = `לפי ${vals.length} הימים שהזנת בהם צעדים בשבוע הזה. הממוצע מוצג מיומיים של הזנה`; }
          graphTitle = `צעדים יומיים - שבוע ${pw} בתוכנית (${range})`;
        } else {
          const avg7s = steps7stats(stepsByDate, today);
          avgLabel = avg7s.n <= 0 ? "ממוצע 7 ימים" : avg7s.n === 1 ? "ממוצע יום אחד" : `ממוצע ${avg7s.n} ימים`;
          avgVal = avg7s.avg.toLocaleString();
          note = "הממוצע מחושב לפי הימים שהזנת בהם צעדים, מתוך 7 הימים האחרונים";
          slots = Array.from({ length: 7 }, (_, i) => { const d = addDays(today, -6 + i); return { d, steps: stepsByDate[d] || 0, future: false, isToday: d === today }; });
          graphTitle = "צעדים יומיים - 7 הימים האחרונים";
        }
        const maxStep = Math.max(goal || 0, ...slots.map((x) => x.steps), 1) * 1.08;
        const BAR_H = 130;
        const cells = [
          { label: "היעד היומי", val: goal ? goal.toLocaleString() : "במדידה", hl: true },
          { label: avgLabel, val: avgVal, dates: avgDates, empty: avgEmpty },
        ];
        const tabBtn = (v, text) => (
          <button key={v} data-steps-view={v} onClick={() => setStepsView(v)} style={{ flex: 1, fontFamily: fontStack, fontSize: 14, border: 0, padding: "8px 4px", borderRadius: 8, cursor: "pointer", background: view === v ? "#fff" : "transparent", color: view === v ? C.brandD : C.ink, fontWeight: view === v ? 700 : 400, boxShadow: view === v ? "0 1px 2px rgba(0,0,0,.08)" : "none" }}>{text}</button>
        );
        return (
          <div ref={stepsRef} style={cardBox}>
            <CardHeading icon={Footprints} text="דוח צעדים" />
            {canWeek && (
              <div style={{ display: "flex", background: C.bg, borderRadius: 10, padding: 3, marginBottom: 12 }}>
                {tabBtn("week", `שבוע ${pw} בתוכנית`)}
                {tabBtn("last7", "7 ימים אחרונים")}
              </div>
            )}
            <div style={{ display: "flex", border: `1.5px solid ${C.brand}`, borderRadius: 12, overflow: "hidden", marginBottom: 12 }}>
              {cells.map((c, i) => (
                <div key={i} style={{ flex: 1, textAlign: "center", padding: "12px 6px", borderInlineStart: i === 0 ? "none" : `1px solid ${C.line}`, background: c.hl ? C.brandBg : "transparent" }}>
                  <div style={{ fontSize: 13.5, color: C.sub, marginBottom: 5 }}>{c.label}</div>
                  <div data-steps-avg={i === 1 ? "" : undefined} style={{ fontSize: 24, fontWeight: 700, color: c.hl ? C.brandD : c.empty ? "#c9b7bc" : C.ink, lineHeight: 1.1 }}>{c.val}</div>
                  {c.dates && <div style={{ fontSize: 12.5, color: C.sub, marginTop: 5 }}>{c.dates}</div>}
                </div>
              ))}
            </div>
            <div data-steps-note style={{ fontSize: 12.5, color: C.faint, textAlign: "center", marginTop: -6, marginBottom: 12, lineHeight: 1.5 }}>{note}</div>
            <div data-steps-title style={{ fontSize: 13, color: C.faint, marginBottom: 2 }}>{graphTitle}</div>
            <div style={{ display: "flex", alignItems: "flex-end", gap: 8, height: BAR_H, marginTop: 20, position: "relative", padding: "0 2px" }}>
              {goal ? (
                <div style={{ position: "absolute", left: 0, right: 0, bottom: goal / maxStep * BAR_H, borderTop: `2px dashed ${C.brand}` }}>
                  <span style={{ position: "absolute", left: 4, top: -16, fontSize: 12, color: C.brandD }}>יעד</span>
                </div>
              ) : null}
              {slots.map((x) => (
                <div key={x.d} data-steps-bar={x.d} style={{ flex: 1, borderRadius: "4px 4px 0 0", position: "relative", height: x.future ? 0 : Math.max(x.steps / maxStep * BAR_H, 3), background: x.future ? "transparent" : x.steps === 0 ? C.line : (goal && x.steps >= goal) ? C.brand : C.proteinTrack }}>
                  {!x.future && (
                    <i style={{ position: "absolute", top: -15, left: -4, right: -4, textAlign: "center", fontStyle: "normal", fontSize: 9.5, lineHeight: 1.1, whiteSpace: "nowrap", color: C.sub, opacity: x.steps === 0 ? 0.7 : 1 }}>
                      {x.steps > 0 ? x.steps.toLocaleString() : x.isToday ? "עוד לא הוזן" : "לא הוזן"}
                    </i>
                  )}
                </div>
              ))}
            </div>
            <div style={{ display: "flex", gap: 8, fontSize: 11.5, lineHeight: 1.3, marginTop: 4, padding: "0 2px", color: C.faint }}>
              {slots.map((x) => (
                <span key={x.d} style={{ flex: 1, textAlign: "center", opacity: x.future ? 0.4 : 1 }}>{HE_DAYS[parseDay(x.d).getUTCDay()]}<br />{parseDay(x.d).getUTCDate()}/{parseDay(x.d).getUTCMonth() + 1}</span>
              ))}
            </div>
            <div style={{ marginTop: 8 }}><Btn variant="ghost" onClick={onEditSteps} style={{ padding: "9px" }}>+ עדכון צעדים להיום</Btn></div>
            <StepGuideLink style={{ marginTop: 10 }} />
          </div>
        );
      })()}

      <div ref={calRef} style={cardBox}>
        <CardHeading icon={Target} text="עמידה ביעד הקלורי" />
        <div style={{ fontSize: 14, color: C.sub, marginBottom: 10 }}>
          {loggedDays.length > 0
            ? <>עמדת ביעד <b style={{ color: C.brandD }}>{metDays} מתוך {loggedDays.length}</b> הימים האחרונים 🎯</>
            : "עדיין אין נתוני אכילה לשבוע הזה"}
        </div>
        {loggedDays.length > 0 && (
          <div style={{ height: 140, margin: "0 -6px" }}>
            <ResponsiveContainer width="100%" height="100%">
              {/* קו יעד אחד לכל השבוע ירד כאן. משהתחלנו למדוד כל יום מול היעד שלו,
                  עמודה ירוקה של יום אימון עמדה מעליו ונקראה כסתירה. במקומו סימן קטן
                  על כל עמודה, בגובה היעד של אותו יום, כך שהיא רואה בעין שהיעד זז.
                  מספר מעל העמודה נבחן ונדחה: הוא נקרא כגובה העמודה, כלומר כמה אכלה. */}
              <ComposedChart data={calSeries} margin={{ top: 12, right: 8, left: 8, bottom: 0 }}>
                <XAxis dataKey="label" tick={{ fontSize: 13, fill: C.faint }} axisLine={false} tickLine={false} />
                <YAxis domain={[0, Math.round(maxCal * 1.15)]} hide />
                <Tooltip contentStyle={{ fontSize: 15, borderRadius: 8, border: `1px solid ${C.line}`, fontFamily: fontStack }} formatter={(v, k) => [`${v.toLocaleString()} קק״ל`, k === "goal" ? "היעד שלך ביום הזה" : "נאכל"]} labelFormatter={() => ""} cursor={{ fill: "rgba(212,93,121,0.06)" }} />
                <Bar dataKey="kcal" radius={[6, 6, 0, 0]} isAnimationActive={false}>
                  {calSeries.map((d, i) => (<Cell key={i} fill={d.kcal === 0 ? C.line : calMet(d.kcal, d.goal) ? C.ok : calBelow(d.kcal, d.goal) ? C.info : C.amber} />))}
                </Bar>
                <Line dataKey="goal" stroke="none" isAnimationActive={false} activeDot={false} dot={<GoalDash />} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        )}
        {loggedDays.length > 0 && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 12, marginTop: 10 }}>
            {[[C.ok, "ביעד"], [C.info, "מתחת ליעד"], [C.amber, "מעל היעד"]].map((x) => (
              <span key={x[1]} style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 12.5, color: C.sub }}>
                <span style={{ width: 9, height: 9, borderRadius: 3, background: x[0], display: "inline-block" }} />{x[1]}
              </span>
            ))}
          </div>
        )}
        <div style={{ fontSize: 12.5, color: C.faint, lineHeight: 1.5, marginTop: 10 }}>הספירה לפי מה שרשמת ביומן, ולכן יום שתועד חלקית לא ייחשב כעמידה ביעד. הקלוריות והמאקרו הם הערכה.</div>
      </div>
      <div ref={weightRef} style={cardBox}>
        <CardHeading icon={TrendingDown} text="דוח משקל" />
        <WeighInTips />
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 4 }}>
          <div><div style={{ fontSize: 14, color: C.sub }}>משקל <span style={{ fontSize: 12.5, color: C.faint }}>(עדכון אחרון: {lastWUpdate})</span></div><div style={{ fontSize: 29, fontWeight: 600, color: C.ink }}>{current} <span style={{ fontSize: 16, color: C.sub }}>ק״ג</span></div></div>
          <span style={{ fontSize: 15, background: C.brandBg, color: C.brandD, padding: "4px 10px", borderRadius: 8, display: "flex", alignItems: "center", gap: 3 }}><ArrowDownRight size={14} /> {Math.abs(change)} ק״ג</span>
        </div>
        <div style={{ fontSize: 13, color: C.faint, marginBottom: 2 }}>המשקל שהזנת בפועל לאורך זמן (לא תחזית)</div>
        <div style={{ height: 150, margin: "6px -6px 0" }}>
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data} margin={{ top: 6, right: 8, left: 8, bottom: 0 }}>
              <defs><linearGradient id="wg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={C.brand} stopOpacity={0.2} /><stop offset="100%" stopColor={C.brand} stopOpacity={0} /></linearGradient></defs>
              <XAxis dataKey="label" tick={{ fontSize: 13, fill: C.faint }} axisLine={false} tickLine={false} />
              <YAxis domain={["dataMin - 0.5", "dataMax + 0.5"]} hide />
              <Tooltip contentStyle={{ fontSize: 15, borderRadius: 8, border: `1px solid ${C.line}`, fontFamily: fontStack }} formatter={(v) => [`${v} ק״ג`, "משקל"]} labelFormatter={() => ""} />
              <Area type="monotone" dataKey="kg" stroke={C.brand} strokeWidth={2.5} fill="url(#wg)" dot={{ r: 3, fill: C.brand }} activeDot={{ r: 5, fill: C.brandD }} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
        <div style={{ marginTop: 8 }}><Btn variant="ghost" onClick={addWeight} style={{ padding: "9px" }}>+ הזיני משקל</Btn></div>
      </div>
      {proteinFocus ? (
        <div style={cardBox}>
          <CardHeading icon={Dumbbell} text="יעד חלבון" color={C.macroP} />
          <div style={{ display: "flex", gap: 8 }}>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 29, fontWeight: 700, color: C.macroP }}>{targets.protein} <span style={{ fontSize: 16, color: C.sub }}>ג׳</span></div>
              <div style={{ fontSize: 13.5, color: C.sub, marginTop: 4 }}>היעד היומי שלך לחלבון</div>
            </div>
            <div style={{ flex: 1, borderInlineStart: `1px solid ${C.line}`, paddingInlineStart: 14 }}>
              <div data-protein-days style={{ fontSize: 29, fontWeight: 700, color: C.ink }}>{proteinOnTarget}</div>
              <div style={{ fontSize: 13.5, color: C.sub, marginTop: 4 }}>ימים ביעד</div>
            </div>
          </div>
        </div>
      ) : (
        <div style={{ background: C.bg, borderRadius: 10, padding: 10, marginBottom: 10 }}>
          <div style={{ fontSize: 13, color: C.sub }}>ימים ביעד</div>
          <div style={{ fontSize: 21, fontWeight: 600, color: C.ink }}>{daysOnTarget}</div>
        </div>
      )}
    </div>
  );
}

function RecipeDetail({ r, onBack, onAdd }) {
  const stat = (label, value, color) => (
    <div style={{ flex: 1, textAlign: "center", padding: "8px 4px" }}>
      <div style={{ fontSize: 18, fontWeight: 700, color: color || C.ink }}>{value}</div>
      <div style={{ fontSize: 12, color: C.sub, marginTop: 2 }}>{label}</div>
    </div>
  );
  return (
    <div style={{ paddingBottom: 24 }}>
      <div style={{ position: "relative" }}>
        <img src={r.img} alt={r.name} style={{ width: "100%", height: 230, objectFit: "cover", display: "block" }} />
        <div style={{ position: "absolute", inset: 0, background: "linear-gradient(to top, rgba(0,0,0,0.55), rgba(0,0,0,0) 55%)" }} />
        <button onClick={onBack} style={{ position: "absolute", top: 12, insetInlineStart: 12, width: 38, height: 38, borderRadius: "50%", border: "none", background: "rgba(255,255,255,0.92)", color: C.ink, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", boxShadow: "0 2px 8px rgba(0,0,0,0.2)" }}><ChevronRight size={22} /></button>
        <div style={{ position: "absolute", bottom: 12, insetInlineStart: 16, insetInlineEnd: 16, color: "#fff", fontSize: 23, fontWeight: 700, lineHeight: 1.3, textShadow: "0 1px 6px rgba(0,0,0,0.5)" }}>{r.name}</div>
      </div>

      <div style={{ padding: "14px 16px 0" }}>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
          <span style={{ fontSize: 14, color: C.brandD, background: C.brandBg, padding: "6px 12px", borderRadius: 16, display: "flex", alignItems: "center", gap: 5 }}><Clock size={14} /> {r.prep}</span>
          <span style={{ fontSize: 14, color: C.sub, background: C.bg, padding: "6px 12px", borderRadius: 16 }}>מנות: {r.servings}</span>
          <span style={{ fontSize: 14, color: C.sub, background: C.bg, padding: "6px 12px", borderRadius: 16 }}>קושי: {r.diff}</span>
        </div>

        <div style={{ display: "flex", border: `1px solid ${C.line}`, borderRadius: 14, overflow: "hidden", marginBottom: 14 }}>
          {stat("קלוריות", r.kcal, C.brand)}
          <div style={{ width: 1, background: C.line }} />
          {stat("חלבון (ג׳)", r.p, C.macroP)}
          <div style={{ width: 1, background: C.line }} />
          {stat("שומן (ג׳)", r.f, C.macroF)}
          <div style={{ width: 1, background: C.line }} />
          {stat("פחמ׳ (ג׳)", r.c, C.macroC)}
        </div>

        <div style={{ marginBottom: 16 }}><Btn onClick={() => onAdd(r)}><Plus size={16} style={{ verticalAlign: -3, marginLeft: 4 }} /> הוסיפי מנה ליומן</Btn></div>

        <div style={{ fontSize: 17, fontWeight: 700, color: C.ink, margin: "4px 0 8px" }}>מרכיבים</div>
        <div style={{ marginBottom: 18 }}>
          {r.ing.map((line, i) => {
            const isHeader = line.trim().endsWith(":");
            return isHeader
              ? <div key={i} style={{ fontSize: 15, fontWeight: 700, color: C.brandD, margin: i === 0 ? "0 0 6px" : "12px 0 6px" }}>{line.replace(/:$/, "")}</div>
              : <div key={i} style={{ display: "flex", gap: 9, fontSize: 15.5, color: C.ink, lineHeight: 1.5, marginBottom: 7 }}><span style={{ color: C.brand, marginTop: 7, width: 6, height: 6, borderRadius: "50%", background: C.brand, flexShrink: 0 }} /><span>{line}</span></div>;
          })}
        </div>

        <div style={{ fontSize: 17, fontWeight: 700, color: C.ink, margin: "4px 0 10px" }}>אופן ההכנה</div>
        <div style={{ marginBottom: r.tips && r.tips.length ? 18 : 4 }}>
          {r.steps.map((s, i) => (
            <div key={i} style={{ display: "flex", gap: 10, marginBottom: 12 }}>
              <div style={{ flexShrink: 0, width: 26, height: 26, borderRadius: "50%", background: C.brandBg, color: C.brandD, fontSize: 14, fontWeight: 700, display: "flex", alignItems: "center", justifyContent: "center" }}>{i + 1}</div>
              <div style={{ fontSize: 15.5, color: C.ink, lineHeight: 1.6, paddingTop: 2 }}>{s}</div>
            </div>
          ))}
        </div>

        {r.tips && r.tips.length > 0 && (
          <div style={{ background: C.amberBg, borderRadius: 12, padding: "12px 14px" }}>
            <div style={{ fontSize: 15, fontWeight: 700, color: C.amber, marginBottom: 7, display: "flex", alignItems: "center", gap: 6 }}><Sparkles size={15} /> טיפים ושדרוגים</div>
            {r.tips.map((t, i) => (
              <div key={i} style={{ fontSize: 14.5, color: C.ink, lineHeight: 1.55, marginBottom: 6, display: "flex", gap: 8 }}><span style={{ color: C.amber }}>•</span><span>{t}</span></div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// `selected` is held by the app rather than here, so the phone's back button can see an
// open recipe as a layer and close it back to this list instead of jumping to the diary.
function RecipesScreen({ addRecipe, sweetsOpen, selected, setSelected }) {
  const [section, setSection] = useState("recipes");
  const [seenSweets, setSeenSweets] = useState(false);
  const [filter, setFilter] = useState("הכל");
  const [query, setQuery] = useState("");

  if (selected) {
    return <RecipeDetail r={selected} onBack={() => setSelected(null)} onAdd={addRecipe} />;
  }

  const isSweets = section === "sweets";
  const items = isSweets ? SWEETS : RECIPES;
  const subtitle = isSweets
    ? "הפינה המתוקה של מיי פריים - פינוקים מתוקים עם כמה שפחות סוכר, ועם חלבון לערך מוסף. כדאי להגביל לכמות שנקבעה מראש."
    : "חוברת המתכונים של מיי פריים - עשירים בחלבון, דלים בפחמימות ומשולבים מזונות אנטי-דלקתיים.";
  const goSection = (s) => { setSection(s); setFilter("הכל"); setQuery(""); if (s === "sweets") setSeenSweets(true); };
  const segBtn = (s, label, icon) => (
    <button onClick={() => goSection(s)} style={{ position: "relative", flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 6, border: "none", cursor: "pointer", borderRadius: 11, padding: "9px 6px", fontFamily: fontStack, fontSize: 16, fontWeight: 600, background: section === s ? C.panel : "transparent", color: section === s ? C.brandD : C.sub, boxShadow: section === s ? "0 1px 4px rgba(168,66,92,0.14)" : "none" }}>
      {icon}{label}
      {s === "sweets" && !seenSweets && <span style={{ position: "absolute", top: 2, insetInlineEnd: 8, fontSize: 11, fontWeight: 600, background: C.brand, color: "#fff", padding: "1px 6px", borderRadius: 8 }}>חדש</span>}
    </button>
  );

  const cats = ["הכל", ...Array.from(new Set(items.map((r) => r.cat).filter(Boolean)))];
  const filtered = items.filter((r) => {
    if (query && !r.name.includes(query)) return false;
    if (filter !== "הכל") return r.cat === filter;
    return true;
  });
  const fchip = (t) => ({ fontSize: 15, padding: "6px 13px", borderRadius: 20, cursor: "pointer", whiteSpace: "nowrap", background: filter === t ? C.ink : "transparent", color: filter === t ? "#fff" : C.sub, boxShadow: filter === t ? "none" : `inset 0 0 0 1px ${C.line}` });

  return (
    <div style={{ padding: "8px 16px 16px", position: "relative" }}>
      <Header title={isSweets ? "מתוקים" : "מתכונים"} />

      {sweetsOpen && (
        <div style={{ display: "flex", gap: 4, background: C.bg, borderRadius: 14, padding: 4, marginBottom: 12 }}>
          {segBtn("recipes", "מתכונים", <ChefHat size={17} />)}
          {segBtn("sweets", "מתוקים", <Cookie size={17} />)}
        </div>
      )}

      <div style={{ fontSize: 14.5, color: C.sub, marginBottom: 12, lineHeight: 1.5 }}>{subtitle}</div>

      <div style={{ position: "relative", marginBottom: 12 }}>
        <Search size={16} style={{ position: "absolute", insetInlineStart: 12, top: 12, color: C.faint }} />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={isSweets ? "חיפוש מתוק…" : "חיפוש מתכון…"} style={{ width: "100%", border: `1px solid ${C.line}`, borderRadius: 12, padding: "10px 36px", fontSize: 15.5, fontFamily: fontStack, color: C.ink, outline: "none", boxSizing: "border-box", background: C.panel }} />
      </div>

      <div style={{ display: "flex", gap: 6, marginBottom: 14, overflowX: "auto", paddingBottom: 2 }}>
        {cats.map((t) => (<span key={t} onClick={() => setFilter(t)} style={fchip(t)}>{t}</span>))}
      </div>

      {filtered.map((r) => (
        <div key={r.id} onClick={() => setSelected(r)} style={{ border: `1px solid ${C.line}`, borderRadius: 16, overflow: "hidden", marginBottom: 14, cursor: "pointer", background: C.panel, boxShadow: "0 1px 6px rgba(168,66,92,0.05)" }}>
          <div style={{ position: "relative" }}>
            <img src={r.img} alt={r.name} loading="lazy" style={{ width: "100%", height: 158, objectFit: "cover", display: "block" }} />
            <button onClick={(e) => { e.stopPropagation(); addRecipe(r); }} style={{ position: "absolute", bottom: 10, insetInlineEnd: 10, width: 38, height: 38, borderRadius: "50%", border: "none", background: C.brand, color: "#fff", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", boxShadow: "0 2px 8px rgba(0,0,0,0.25)" }}><Plus size={20} /></button>
          </div>
          <div style={{ padding: "11px 13px 13px" }}>
            <div style={{ fontSize: 16.5, fontWeight: 600, color: C.ink, marginBottom: 7, lineHeight: 1.35 }}>{r.name}</div>
            <div style={{ display: "flex", gap: 7, flexWrap: "wrap" }}>
              <span style={{ fontSize: 13, color: C.brandD, background: C.brandBg, padding: "3px 9px", borderRadius: 12 }}>{r.kcal} קק״ל</span>
              <span style={{ fontSize: 13, color: C.macroP, background: C.proteinTrack, padding: "3px 9px", borderRadius: 12 }}>חלבון {r.p} ג׳</span>
              <span style={{ fontSize: 13, color: C.sub, background: C.bg, padding: "3px 9px", borderRadius: 12, display: "flex", alignItems: "center", gap: 4 }}><Clock size={12} /> {r.prep}</span>
            </div>
          </div>
        </div>
      ))}
      {filtered.length === 0 && <div style={{ fontSize: 15, color: C.faint, textAlign: "center", padding: 24 }}>לא נמצאו מתכונים תואמים.</div>}
    </div>
  );
}

function RecipeAddModal({ recipe, editEntry, onSave, onClose, onDelete }) {
  const editing = !!editEntry;
  const name = editing ? editEntry.name : recipe.name;
  const base = editing ? (editEntry.base || { kcal: editEntry.kcal, p: editEntry.p, f: editEntry.f, c: editEntry.c }) : { kcal: recipe.kcal, p: recipe.p, f: recipe.f, c: recipe.c };
  const hour = new Date().getHours();
  const defMeal = hour < 11 ? "בוקר" : hour < 16 ? "צהריים" : hour < 21 ? "ערב" : "נשנושים";
  const [meal, setMeal] = useState(editing ? editEntry.meal : defMeal);
  const [servings, setServings] = useState(editing ? (editEntry.servings || 1) : 1);
  const n = { kcal: Math.round(base.kcal * servings), p: Math.round(base.p * servings), f: Math.round(base.f * servings), c: Math.round(base.c * servings) };
  const save = () => onSave({ meal, name, source: "verified", unit: "serving", servings, base, kcal: n.kcal, p: n.p, f: n.f, c: n.c }, editing ? editEntry.id : null);
  const stat = (label, value, color) => (
    <div style={{ flex: 1, textAlign: "center", padding: "8px 4px" }}>
      <div style={{ fontSize: 18, fontWeight: 700, color }}>{value}</div>
      <div style={{ fontSize: 12, color: C.sub, marginTop: 2 }}>{label}</div>
    </div>
  );
  return (
    <SheetShell title={editing ? "עריכת מנה" : "הוספה ליומן"} onClose={onClose}>
      <div style={{ fontSize: 17, fontWeight: 600, color: C.ink, marginBottom: 16, lineHeight: 1.35 }}>{name}</div>

      <div style={{ fontSize: 14, color: C.sub, marginBottom: 7 }}>שיוך לארוחה</div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 7, marginBottom: 18 }}>
        {MEALS.map((m) => (<span key={m} onClick={() => setMeal(m)} style={{ fontSize: 15, padding: "6px 13px", borderRadius: 16, cursor: "pointer", background: m === meal ? C.brand : "transparent", color: m === meal ? "#fff" : C.sub, boxShadow: m === meal ? "none" : `inset 0 0 0 1px ${C.line}` }}>{m}</span>))}
      </div>

      <div style={{ fontSize: 14, color: C.sub, marginBottom: 10 }}>כמות מנות</div>
      <div style={{ display: "flex", justifyContent: "center", marginBottom: 18 }}>
        <Stepper value={servings} set={setServings} step={0.5} min={0.5} suffix={servings === 1 ? "מנה" : "מנות"} />
      </div>

      <div style={{ display: "flex", border: `1px solid ${C.line}`, borderRadius: 14, overflow: "hidden", marginBottom: 18 }}>
        {stat("קלוריות", n.kcal, C.brand)}
        <div style={{ width: 1, background: C.line }} />
        {stat("חלבון (ג׳)", n.p, C.macroP)}
        <div style={{ width: 1, background: C.line }} />
        {stat("שומן (ג׳)", n.f, C.macroF)}
        <div style={{ width: 1, background: C.line }} />
        {stat("פחמ׳ (ג׳)", n.c, C.macroC)}
      </div>

      <div style={{ marginBottom: editing ? 10 : 0 }}><Btn onClick={save}><Check size={16} style={{ verticalAlign: -3, marginLeft: 4 }} /> {editing ? "עדכני" : "הוסיפי ליומן"}</Btn></div>
      {editing && <Btn variant="ghost" onClick={onDelete}>מחק פריט</Btn>}
    </SheetShell>
  );
}

function ProfileScreen({ profile, setProfile, targets, curWeight, latestIsBase, onResumeLoss, onLossAck, onBaseWeight, userName, stepsByDate, programWeek, onOpenFaq, onOpenBackup, onOpenInstall, maxStart, gateEmail, refInfo }) {
  const [edit, setEdit] = useState(null); // { key, label, type, value, step, min, suffix }
  const [pendingWeight, setPendingWeight] = useState(null); // { key, value } awaiting confirm
  const [showLossStop, setShowLossStop] = useState(false);
  const [showRateCap, setShowRateCap] = useState(false);
  const effStepGoal = effectiveStepGoal(profile.stepGoal, programWeek || 1);
  // The goal only exists from week 2 onward, so before that there is nothing to edit.
  const stepGoalEditable = (programWeek || 1) >= 2;
  const [baseOpen, setBaseOpen] = useState(false);
  const [dietOpen, setDietOpen] = useState(false);
  const [prefsOpen, setPrefsOpen] = useState(false);
  // Already installed to the home screen (or on desktop) - the install guide is redundant there.
  const isStandalone = (typeof window !== "undefined" && window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) || (typeof navigator !== "undefined" && navigator.standalone === true) || !(typeof navigator !== "undefined" && /iphone|ipad|ipod|android/i.test(navigator.userAgent || ""));
  const [newSens, setNewSens] = useState("");
  const customSens = (profile.dislikes || "").split(",").map((s) => s.trim()).filter(Boolean);
  // One-line summary of what she picked, shown while the section is collapsed.
  // Two different things used to be flattened into one unlabelled list, so "גלוטן" read as
  // a diet style, and an empty sensitivity list showed nothing at all rather than saying so.
  // Exactly the mistake the favourites prompt had before v4.48. Each part carries its own
  // label now, and "nothing reported" is stated out loud instead of left blank.
  const dietSummary = (() => {
    const short = (arr) => (arr.length <= 3 ? arr.join(", ") : `${arr.slice(0, 3).join(", ")} ועוד ${arr.length - 3}`);
    const style = profile.diet || [];
    const sens = [...(profile.allergies || []), ...customSens];
    const out = [];
    if (style.length) out.push(`סגנון תזונה: ${short(style)}`);
    out.push(sens.length ? `רגישויות: ${short(sens)}` : "לא דווח על רגישויות");
    return out.join(" · ");
  })();
  const addSens = () => { const t = newSens.trim(); if (!t) return; if (!customSens.includes(t)) setProfile({ ...profile, dislikes: [...customSens, t].join(", ") }); setNewSens(""); };
  const removeSens = (t) => setProfile({ ...profile, dislikes: customSens.filter((x) => x !== t).join(", ") });
  const open = (cfg) => setEdit({ ...cfg, value: cfg.init });
  const commit = () => { const k = edit.key;
    // **השם, v8.38.** נשמר בפרופיל, ומשם מגיע לכל המסכים ולגיבוי. שם ריק אינו נשמר. ונכתב גם
    // לשם שהשער זוכר במכשיר, כדי שבכניסה הבאה לא יחזור הישן.
    if (k === "name") { const v = String(edit.value || "").trim(); if (v) { setProfile({ ...profile, name: v }); try { localStorage.setItem("myprime_access_name", v); } catch (e) {} } setEdit(null); return; }
    if (k === "weightKg" || k === "goalWeightKg") { setPendingWeight({ key: k, value: edit.value }); setEdit(null); return; } setProfile({ ...profile, [k]: edit.value }); setEdit(null); };
  // **המצב, ולא המשקל של הרגע.** נעילת המסכים חייבת להישען על "העברנו אותה
  // לשמירה" ולא על "היא מתחת לקו עכשיו", אחרת בטווח שבין שני הקווים הרשימה
  // נפתחת והיא יכולה לבחור 250 לבד, וכל מנגנון ההגנה מפני תנודה מתבטל.
  const inMaintain = !!profile.lossStopAt;
  const canResume = inMaintain && canResumeLoss(curWeight != null ? curWeight : profile.weightKg, profile.heightCm);
  const confirmWeight = () => {
    if (pendingWeight) {
      const next = { ...profile, [pendingWeight.key]: pendingWeight.value };
      // הדלת האחורית שהייתה כאן: עריכת המשקל בפרופיל לא בדקה כלום, וקצב הירידה
      // נשאר כפי שהיה. עכשיו היא מגיעה לאותו מקום כמו הזנת משקל בדוח.
      //
      // **והבדיקה היא על המשקל שיהיה הקובע אחרי העריכה, לא על מה שהוקלד.**
      // "משקל התחלתי" הוא נקודת הפתיחה, ואם יש לה דיווח מאוחר יותר בדוח הוא
      // הקובע. בלי זה עריכת נקודת הפתיחה כלפי מטה הייתה מעבירה אותה לשמירה
      // ומיד מציעה לה לחזור, כי המשקל האמיתי שלה גבוה מהקו השני.
      const nextCur = latestIsBase ? pendingWeight.value : curWeight;
      let moved = false;
      if (pendingWeight.key === "weightKg" && next.weeklyRateG !== 0 && noLossRoom(nextCur, profile.heightCm)) {
        next.weeklyRateG = 0;
        next.goalWeightKg = nextCur;
        next.lossStopAt = TODAY;
        next.lossStopEver = true;
        next.resumeOfferAt = null;
        moved = true;
        setShowLossStop(true);
      } else if (pendingWeight.key === "weightKg") {
        // אותה תקרה, מהמסלול השני. עריכת המשקל בפרופיל הייתה הדלת האחורית של
        // כלל ה-BMI, והיא גם הדלת האחורית של התקרה.
        const capped = rateCapFor(next, nextCur);
        if (capped != null) { next.weeklyRateG = capped; moved = true; setShowRateCap(true); }
      }
      // רק במעבר עצמו. עריכת משקל רגילה אינה נוגעת ביעד שקבעה לעצמה.
      setProfile(moved ? dropLowOverride(next, nextCur) : next);
      // המשקל שבפרופיל הוא נקודת הפתיחה של הגרף, ולכן שינוי שלו מזיז גם אותה.
      // בלי זה `curWeight` נשאר תקוע על משקל הרישום, ומי שנרשמה מתחת לקו ואז
      // תיקנה את המשקל כלפי מעלה נשארה נעולה בשמירה בלי שום דרך לצאת.
      if (pendingWeight.key === "weightKg" && onBaseWeight) onBaseWeight(pendingWeight.value);
    }
    setPendingWeight(null);
  };
  const cycle = (arr, cur) => arr[(arr.indexOf(cur) + 1) % arr.length];
  const startLabel = (() => {
    // Build the Hebrew label from the date itself - the Sunday list only covers past
    // weeks, so a future start date used to fall through and show the raw ISO value.
    const d = profile.startDate ? parseDay(profile.startDate) : null;
    if (!d || isNaN(d.getTime())) return profile.startDate || "";
    return `יום ראשון, ${d.getUTCDate()} ב${HE_MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  })();
  const calNow = profile.calorieOverride || targets.targetKcal;

  const EditRow = ({ label, display, onClick }) => (
    <div onClick={onClick} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 16, padding: "12px 0", borderTop: `1px solid ${C.line}`, cursor: "pointer" }}>
      <span style={{ color: C.sub }}>{label}</span>
      <span style={{ fontWeight: 600, color: C.brandD, display: "flex", alignItems: "center", gap: 6 }}>{display} <Pencil size={13} color={C.faint} /></span>
    </div>
  );

  return (
    <div style={{ padding: "8px 16px 16px" }}>
      <Header title="פרופיל" />
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
        <img src="/icon-192.png" alt="" width={46} height={46} style={{ borderRadius: "50%", display: "block", flexShrink: 0, boxShadow: "0 1px 4px rgba(0,0,0,0.12)" }} />
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 18, fontWeight: 500, color: C.ink }}>{profile.name || userName || "משתמשת"}</div>
          {gateEmail && <div style={{ fontSize: 13.5, color: C.faint, direction: "ltr", textAlign: "right", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{gateEmail}</div>}
        </div>
      </div>

      {refInfo && refInfo.code && <RefCard refInfo={refInfo} startDate={profile.startDate} />}
      <SubCard gateEmail={gateEmail} />

      <div style={{ background: C.bg, borderRadius: 14, padding: 14, marginBottom: 8 }}>
        <div onClick={() => setBaseOpen(!baseOpen)} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", cursor: "pointer" }}>
          <span style={{ fontSize: 16, fontWeight: 600, color: C.ink }}>נתוני בסיס</span>
          <ChevronDown size={20} color={C.sub} style={{ transform: baseOpen ? "rotate(180deg)" : "none", transition: "transform .2s" }} />
        </div>
        {baseOpen && (
          <div style={{ paddingBottom: 4 }}>
            <EditRow label="שם" display={profile.name || userName || ""} onClick={() => open({ key: "name", label: "שם", type: "text", init: profile.name || userName || "" })} />
            <EditRow label="גיל" display={profile.age} onClick={() => open({ key: "age", label: "גיל", type: "num", step: 1, min: 18, init: profile.age })} />
            <EditRow label="גובה" display={`${profile.heightCm} ס״מ`} onClick={() => open({ key: "heightCm", label: "גובה", type: "num", step: 1, min: 120, suffix: "ס״מ", init: profile.heightCm })} />
            <EditRow label="משקל התחלתי" display={`${profile.weightKg} ק״ג`} onClick={() => open({ key: "weightKg", label: "משקל התחלתי", type: "num", step: 0.5, min: 35, suffix: "ק״ג", init: profile.weightKg })} />
            {/* למי שבשמירה אין משקל יעד, ולכן אין מה להציג ואין מה לערוך. השורה גם
                נשברה שם: המינימום של השדה גבוה מהערך שבתוכו, ולכן לחיצה על מינוס
                הקפיצה את המספר למעלה. חוזרת מעצמה ברגע שהיא חוזרת לירידה. */}
            {!inMaintain && <EditRow label="משקל יעד" display={`${profile.goalWeightKg} ק״ג`} onClick={() => open({ key: "goalWeightKg", label: "משקל יעד", type: "num", step: 0.5, min: minHealthyKg(profile.heightCm), suffix: "ק״ג", init: profile.goalWeightKg, hint: `המינימום הבריא לגובה שלך הוא ${minHealthyKg(profile.heightCm)} ק״ג.` })} />}
            <EditRow label="קצב ירידה" display={rateShort(profile.weeklyRateG)} onClick={() => open({ key: "weeklyRateG", label: "קצב ירידה", type: "rate", init: profile.weeklyRateG })} />
            {inMaintain && !canResume && (
              <div style={{ background: C.brandBg, borderRadius: 12, padding: "12px 14px", margin: "8px 0 4px", fontSize: 14, color: C.sub, lineHeight: 1.6 }}>לפי הנתונים שלך אנו לא ממליצים על ירידה נוספת במשקל ללא התייעצות עם דיאטנית קלינית.</div>
            )}
            {canResume && (
              <div style={{ background: C.brandBg, borderRadius: 12, padding: "13px 14px", margin: "8px 0 4px" }}>
                <div style={{ fontSize: 15.5, fontWeight: 600, color: C.ink, lineHeight: 1.55 }}>אפשר לחזור לירידה במשקל</div>
                <div style={{ fontSize: 13.5, color: C.sub, lineHeight: 1.6, marginTop: 4 }}>כדאי להתייעץ עם דיאטנית קלינית לפני שחוזרים.</div>
                <div style={{ marginTop: 10 }}><Btn onClick={onResumeLoss} style={{ padding: "9px" }}>חזרה לירידה במשקל</Btn></div>
              </div>
            )}
            {maxStart ? (
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 16, padding: "12px 0", borderTop: `1px solid ${C.line}` }}>
                <span style={{ color: C.sub }}>תחילת התוכנית</span>
                <span style={{ fontWeight: 600, color: C.brandD }}>{startLabel}</span>
              </div>
            ) : (
              <EditRow label="תחילת התוכנית" display={startLabel} onClick={() => open({ key: "startDate", label: "תחילת התוכנית", type: "date", init: profile.startDate })} />
            )}
            <div onClick={() => setProfile({ ...profile, keepShabbat: !profile.keepShabbat })} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "11px 0", borderTop: `1px solid ${C.line}`, cursor: "pointer" }}>
              <div>
                <div style={{ fontSize: 16, color: C.ink }}>שומרת שבת</div>
                <div style={{ fontSize: 13.5, color: C.sub, marginTop: 2 }}>שבת תופיע אפורה ובלי מעקב יומי</div>
              </div>
              <div style={{ width: 46, height: 27, borderRadius: 14, background: profile.keepShabbat ? C.brand : C.line, position: "relative", transition: "background .2s", flexShrink: 0 }}>
                <div style={{ position: "absolute", top: 3, left: profile.keepShabbat ? 22 : 3, width: 21, height: 21, borderRadius: "50%", background: "#fff", transition: "left .2s", boxShadow: "0 1px 3px rgba(0,0,0,0.2)" }} />
              </div>
            </div>
            {programWeekFor(profile.startDate, TODAY) >= 8 && (
              <div onClick={() => setProfile({ ...profile, fasting: !profile.fasting })} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "11px 0", borderTop: `1px solid ${C.line}`, cursor: "pointer" }}>
                <div>
                  <div style={{ fontSize: 16, color: C.ink }}>צום לסירוגין</div>
                  <div style={{ fontSize: 13.5, color: C.sub, marginTop: 2 }}>מבצעת צום לסירוגין (רשות) - יופיע בסיכום השבועי</div>
                </div>
                <div style={{ width: 46, height: 27, borderRadius: 14, background: profile.fasting ? C.brand : C.line, position: "relative", transition: "background .2s", flexShrink: 0 }}>
                  <div style={{ position: "absolute", top: 3, left: profile.fasting ? 22 : 3, width: 21, height: 21, borderRadius: "50%", background: "#fff", transition: "left .2s", boxShadow: "0 1px 3px rgba(0,0,0,0.2)" }} />
                </div>
              </div>
            )}
            <div style={{ fontSize: 14, color: C.faint, marginTop: 8 }}>את כעת בשבוע {programWeekFor(profile.startDate, TODAY)} בתוכנית.</div>
          </div>
        )}
      </div>

      <div onClick={() => open({ key: "calorieOverride", label: "יעד קלורי יומי", type: "calorie", init: profile.calorieOverride || targets.targetKcal })} style={{ background: C.brandBg, borderRadius: 12, padding: 12, marginTop: 16, marginBottom: 12, cursor: "pointer" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", border: `2px solid ${C.brand}`, borderRadius: 10, padding: "9px 11px", background: "#fff" }}>
          <span style={{ fontSize: 14, color: C.brandD }}>יעד קלורי יומי</span>
          <span style={{ fontWeight: 600, color: C.brandD, display: "flex", alignItems: "center", gap: 6 }}>{calNow.toLocaleString()} קק״ל {profile.calorieOverride ? "" : <span style={{ fontSize: 12, color: C.sub }}>(מומלץ)</span>} <Pencil size={13} color={C.faint} /></span>
        </div>
      </div>

      <div onClick={stepGoalEditable ? () => open({ key: "stepGoal", label: "יעד צעדים יומי", type: "num", step: 500, min: 0, suffix: "צעדים", init: effStepGoal != null ? effStepGoal : 2000 }) : undefined} style={{ background: C.amberBg, borderRadius: 12, padding: 12, marginBottom: 14, cursor: stepGoalEditable ? "pointer" : "default", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <span style={{ fontSize: 14, color: C.amber, display: "flex", alignItems: "center", gap: 6 }}><Footprints size={15} color={C.amber} /> יעד צעדים יומי</span>
          {profile.stepBaseline != null && <span style={{ fontSize: 12.5, color: C.faint }}>התחלת ב-{profile.stepBaseline.toLocaleString()}</span>}
        </span>
        {/* Week 1 measures her baseline, and the goal is computed on the first day of week 2
            from the whole week she just recorded. Letting her type a number in the middle of
            that week would be quietly overwritten, which is what "it will not save" looked
            like from her side. So it is read-only until then, and it says why. */}
        {stepGoalEditable
          ? <span style={{ fontWeight: 600, color: C.amber, display: "flex", alignItems: "center", gap: 6 }}>{effStepGoal != null ? `${effStepGoal.toLocaleString()} צעדים` : "מודדת ממוצע"} <Pencil size={13} color={C.faint} /></span>
          : <span style={{ fontSize: 13, color: C.amber, textAlign: "left", maxWidth: 160, lineHeight: 1.4 }}>מודדת ממוצע<br /><span style={{ color: C.faint }}>היעד נקבע ביום הראשון של שבוע 2</span></span>}
      </div>

      <div style={{ background: C.bg, borderRadius: 14, padding: 14, marginBottom: 4 }}>
        <div onClick={() => setDietOpen(!dietOpen)} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, cursor: "pointer" }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 16, fontWeight: 600, color: C.ink }}>העדפות תזונה</div>
            {!dietOpen && <div style={{ fontSize: 13.5, color: C.sub, marginTop: 3, lineHeight: 1.5 }}>{dietSummary}</div>}
          </div>
          <ChevronDown size={20} color={C.sub} style={{ flexShrink: 0, transform: dietOpen ? "rotate(180deg)" : "none", transition: "transform .2s" }} />
        </div>
        {dietOpen && (<div style={{ marginTop: 12 }}>
        <div style={{ fontSize: 14, color: C.sub, marginBottom: 8 }}>סגנון תזונה (משמש להמלצות)</div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 12 }}>
          {DIET_OPTIONS.map((d) => {
            const on = (profile.diet || []).includes(d.id);
            return (<span key={d.id} onClick={() => setProfile({ ...profile, diet: on ? (profile.diet || []).filter((x) => x !== d.id) : [...(profile.diet || []), d.id] })} style={{ fontSize: 15, padding: "6px 13px", borderRadius: 16, cursor: "pointer", background: on ? C.brand : C.panel, color: on ? "#fff" : C.sub, boxShadow: on ? "none" : `inset 0 0 0 1px ${C.line}` }}>{d.emoji} {d.id}</span>);
          })}
        </div>
        <div style={{ fontSize: 14, color: C.sub, marginBottom: 6 }}>רגישויות ואלרגיות (להימנע)</div>
        <div style={{ fontSize: 13.5, color: C.ink, lineHeight: 1.6, marginBottom: 12 }}>מה שתסמני ותכתבי כאן נשמר ומוזן ל-AI כדי להתחשב בזה בהמלצות. עדיין כדאי לבדוק רכיבים בעצמך; זה כלי עזר ולא תחליף לייעוץ רפואי.</div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 14 }}>
          {SENSITIVITY_OPTIONS.map((s) => {
            const on = (profile.allergies || []).includes(s);
            return (<span key={s} onClick={() => setProfile({ ...profile, allergies: on ? (profile.allergies || []).filter((x) => x !== s) : [...(profile.allergies || []), s] })} style={{ fontSize: 15, padding: "6px 13px", borderRadius: 16, cursor: "pointer", background: on ? C.brand : C.panel, color: on ? "#fff" : C.sub, boxShadow: on ? "none" : `inset 0 0 0 1px ${C.line}` }}>{s}</span>);
          })}
        </div>
        <div style={{ fontSize: 14, color: C.sub, marginBottom: 6 }}>רגישויות נוספות</div>
        <div style={{ display: "flex", gap: 6, marginBottom: customSens.length ? 10 : 0 }}>
          <input value={newSens} onChange={(e) => setNewSens(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addSens(); } }} placeholder="הקלידי והוסיפי (למשל: בלי חריף)" style={{ flex: 1, border: `1.5px solid ${C.brand}`, borderRadius: 10, padding: "11px 12px", fontSize: 15, fontFamily: fontStack, color: C.ink, outline: "none", boxSizing: "border-box", background: C.panel }} />
          <button onClick={addSens} aria-label="הוספה" style={{ flexShrink: 0, width: 46, borderRadius: 10, border: "none", background: C.brand, color: "#fff", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}><Plus size={18} /></button>
        </div>
        {customSens.length > 0 && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {customSens.map((s) => (
              <span key={s} style={{ fontSize: 15, padding: "6px 9px 6px 13px", borderRadius: 16, background: C.brand, color: "#fff", display: "inline-flex", alignItems: "center", gap: 6 }}>
                {s}
                <button onClick={() => removeSens(s)} aria-label="הסרה" style={{ border: "none", background: "transparent", color: "#fff", cursor: "pointer", display: "flex", padding: 0 }}><X size={14} /></button>
              </span>
            ))}
          </div>
        )}
        </div>)}
      </div>

      {/* App preferences - reminder, text size and rewards in one collapsible card. */}
      <div style={{ background: C.bg, borderRadius: 14, padding: 14, marginBottom: 8 }}>
        <div onClick={() => setPrefsOpen(!prefsOpen)} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", cursor: "pointer" }}>
          <span style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 16, fontWeight: 600, color: C.ink }}><span style={{ fontSize: 18 }}>⚙️</span> העדפות אפליקציה</span>
          <ChevronDown size={20} color={C.sub} style={{ transform: prefsOpen ? "rotate(180deg)" : "none", transition: "transform .2s" }} />
        </div>
        {prefsOpen && (<div style={{ marginTop: 6 }}>
          <ReminderRow email={gateEmail} />

          <div style={{ padding: "14px 0", borderTop: `1px solid ${C.line}` }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
              <span style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 16, fontWeight: 600, color: C.ink }}><span style={{ fontSize: 18 }}>🔠</span> גודל הטקסט</span>
              <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                {[{ id: "normal", t: "רגיל" }, { id: "large", t: "גדול" }].map((o) => {
                  const on = (profile.textSize || "normal") === o.id;
                  return (<button key={o.id} onClick={() => setProfile({ ...profile, textSize: o.id })} style={{ border: on ? "none" : `1px solid ${C.line}`, background: on ? C.brand : "transparent", color: on ? "#fff" : C.sub, borderRadius: 10, padding: "8px 14px", fontSize: 14, fontWeight: 600, fontFamily: fontStack, cursor: "pointer" }}>{o.t}</button>);
                })}
              </div>
            </div>
            <div style={{ fontSize: 13, color: C.faint, lineHeight: 1.5, marginTop: 6 }}>מגדיל את הטקסטים באפליקציה, כדי שיהיה נוח יותר לקרוא. אפשר לשנות בכל רגע.</div>
          </div>

          <div style={{ padding: "14px 0", borderTop: `1px solid ${C.line}` }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
              <span style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 16, fontWeight: 600, color: C.ink }}><img src="/medals/trophy-icon.webp" alt="" width={22} height={18} style={{ display: "block" }} /> גביעים ומדליות</span>
              <button onClick={() => setProfile({ ...profile, hideRewards: !profile.hideRewards })} style={{ flexShrink: 0, border: profile.hideRewards ? `1px solid ${C.line}` : "none", background: profile.hideRewards ? "transparent" : C.brand, color: profile.hideRewards ? C.sub : "#fff", borderRadius: 10, padding: "8px 18px", fontSize: 14, fontWeight: 600, fontFamily: fontStack, cursor: "pointer" }}>{profile.hideRewards ? "מוסתרים" : "מוצגים"}</button>
            </div>
            <div style={{ fontSize: 13, color: C.faint, lineHeight: 1.5, marginTop: 6 }}>{profile.hideRewards ? "המדליות, הגביעים וחלונות החגיגה מוסתרים. אפשר להחזיר בכל רגע." : "אם הגביעים והמדליות לא בשבילך - אפשר להסתיר אותם לגמרי (גם את חלונות החגיגה). מעקב המשימות היומי נשאר כרגיל."}</div>
          </div>

          {/* Backup lives here, not under "נתוני בסיס". A restore code is not a body
              measurement, and nobody would look for it next to age and height. */}
          <div onClick={onOpenBackup} style={{ padding: "14px 0", borderTop: `1px solid ${C.line}`, cursor: "pointer" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
              <span style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 16, fontWeight: 600, color: C.ink }}><Lock size={17} color={C.sub} /> גיבוי מוצפן: {profile.backup && profile.backup.enabled ? "מופעל" : "כבוי"}{profile.backup && profile.backup.enabled ? <Check size={16} color={C.brand} /> : null}</span>
              <ChevronDown size={20} color={C.sub} style={{ transform: "rotate(-90deg)", flexShrink: 0 }} />
            </div>
            <div style={{ fontSize: 13, color: C.faint, lineHeight: 1.5, marginTop: 6 }}>{profile.backup && profile.backup.enabled ? "מגובה אוטומטית, רק את יכולה לפתוח" : "הפעלת גיבוי מוצפן בענן"}</div>
            {profile.backup && profile.backup.enabled && bkGetCode() ? <div style={{ fontSize: 13.5, color: C.sub, marginTop: 5 }}>קוד השחזור שלך: <span style={{ direction: "ltr", unicodeBidi: "isolate", fontWeight: 700, letterSpacing: 0.5, color: C.ink }}>{bkGetCode()}</span></div> : null}
          </div>
        </div>)}
      </div>

      {/* Help - הקשה אחת נכנסת לשאלות ותשובות. פעולות החשבון יושבות בתחתית המסך ההוא. */}
      <div style={{ background: C.bg, borderRadius: 14, padding: "2px 14px", marginBottom: 8 }}>
        <div onClick={onOpenFaq} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "13px 0", cursor: "pointer" }}>
          <span style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 16, fontWeight: 600, color: C.ink }}><Info size={18} color={C.brand} /> שאלות, תשובות ועזרה</span>
          <ChevronLeft size={18} color={C.faint} />
        </div>
        {!isStandalone && (
          <div onClick={onOpenInstall} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "13px 0", borderTop: `1px solid ${C.line}`, cursor: "pointer" }}>
            <span style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 16, fontWeight: 600, color: C.ink }}><span style={{ fontSize: 17 }}>📲</span> התקנת האפליקציה על הטלפון</span>
            <ChevronLeft size={18} color={C.faint} />
          </div>
        )}
      </div>

      <div style={{ textAlign: "center", fontSize: 13, color: C.faint, marginTop: 12 }}>גרסה v{VERSION}</div>

      {edit && (
        <div onClick={() => setEdit(null)} style={{ position: "fixed", inset: 0, background: "rgba(58,43,48,0.45)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 60, padding: 24 }}>
          <div onClick={(e) => e.stopPropagation()} style={{ background: C.panel, borderRadius: 18, padding: "18px 18px 20px", width: "100%", maxWidth: 340, fontFamily: fontStack }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 18 }}>
              <span style={{ fontSize: 19, fontWeight: 600, color: C.ink }}>{edit.label}</span>
              <button onClick={() => setEdit(null)} style={{ border: "none", background: "transparent", cursor: "pointer", color: C.faint }}><X size={20} /></button>
            </div>

            {edit.type === "text" && (
              <div style={{ marginBottom: 18 }}>
                <input data-name-field value={edit.value} onChange={(e) => setEdit({ ...edit, value: e.target.value })} maxLength={40} autoComplete="off" style={{ width: "100%", boxSizing: "border-box", border: `1px solid ${C.line}`, borderRadius: 10, padding: "10px 12px", fontSize: 16, fontFamily: fontStack, color: C.ink, background: C.panel, outline: "none" }} />
              </div>
            )}

            {(edit.type === "num") && (
              <>
                <div style={{ display: "flex", justifyContent: "center", marginBottom: edit.hint ? 8 : 18 }}>
                  <Stepper value={edit.value} set={(v) => setEdit({ ...edit, value: Math.max(edit.min || 0, v) })} step={edit.step} min={edit.min} suffix={edit.suffix} />
                </div>
                {edit.hint && <div style={{ fontSize: 13.5, color: C.faint, textAlign: "center", marginBottom: 18, lineHeight: 1.5 }}>{edit.hint}</div>}
              </>
            )}

            {edit.type === "calorie" && (
              <>
                <div style={{ display: "flex", justifyContent: "center", marginBottom: 10 }}>
                  <Stepper value={edit.value} set={(v) => setEdit({ ...edit, value: Math.max(KCAL_FLOOR, v) })} step={10} min={KCAL_FLOOR} suffix="קק״ל" />
                </div>
                <div onClick={() => { setProfile({ ...profile, calorieOverride: null }); setEdit(null); }} style={{ textAlign: "center", fontSize: 14, color: C.brandD, textDecoration: "underline", cursor: "pointer", marginBottom: 18 }}>אפסי למומלץ ({targets.targetKcal.toLocaleString()})</div>
              </>
            )}

            {edit.type === "rate" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 18 }}>
                {(inMaintain ? [0] : rateOptionsFor(curWeight != null ? curWeight : profile.weightKg, profile.heightCm, !!profile.lossStopEver)).map((r) => {
                  const sel = edit.value === r; const rec = r === 250;
                  return (
                    <button key={r} onClick={() => setEdit({ ...edit, value: r })} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, border: `${rec ? 2 : 1.5}px solid ${sel || rec ? C.brand : C.line}`, background: sel || rec ? C.brandBg : C.panel, color: sel || rec ? C.brandD : C.ink, borderRadius: 12, padding: "11px", fontSize: 16, fontFamily: fontStack, fontWeight: sel || rec ? 600 : 400, cursor: "pointer" }}>
                      <span>{rateLabel(r)}</span>
                      {rec && <span style={{ fontSize: 12, fontWeight: 700, background: C.brand, color: "#fff", padding: "3px 8px", borderRadius: 7 }}>מומלץ</span>}
                    </button>
                  );
                })}
                {inMaintain && <div style={{ fontSize: 13.5, color: C.faint, lineHeight: 1.55, marginTop: 2 }}>לפי הנתונים שלך אנו לא ממליצים על ירידה במשקל ללא התייעצות עם דיאטנית קלינית.</div>}
              </div>
            )}

            {edit.type === "date" && (
              <div style={{ display: "flex", justifyContent: "center", marginBottom: 18 }}>
                <select value={edit.value} onChange={(e) => setEdit({ ...edit, value: e.target.value })} style={{ border: `1px solid ${C.line}`, borderRadius: 10, padding: "10px 12px", fontSize: 16, fontFamily: fontStack, color: C.ink, background: C.panel, outline: "none", width: "100%" }}>
                  {listSundays().filter((s) => !maxStart || s.value <= maxStart).map((s) => (<option key={s.value} value={s.value}>{s.label}</option>))}
                </select>
              </div>
            )}

            <Btn onClick={commit}><Check size={16} style={{ verticalAlign: -3, marginLeft: 4 }} /> שמור</Btn>
          </div>
        </div>
      )}
      {showLossStop && <LossStopSheet onAck={() => { setShowLossStop(false); onLossAck && onLossAck(); }} />}
      {showRateCap && <RateCapSheet onClose={() => setShowRateCap(false)} />}
      {pendingWeight && (
        <div onClick={() => setPendingWeight(null)} style={{ position: "fixed", inset: 0, background: "rgba(58,43,48,0.45)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 60, padding: 24 }}>
          <div onClick={(e) => e.stopPropagation()} style={{ background: C.panel, borderRadius: 18, padding: "20px 18px", width: "100%", maxWidth: 340, fontFamily: fontStack, textAlign: "center" }}>
            <div style={{ fontSize: 18, fontWeight: 700, color: C.ink, marginBottom: 10 }}>רק לוודא 💜</div>
            <div style={{ fontSize: 15, color: C.sub, lineHeight: 1.6, marginBottom: 18 }}>את עדכון המשקל השוטף עושים בדוח, לא כאן. השדה הזה הוא הנתון שאיתו התחלת או היעד שלך. למעקב אחרי המשקל בפועל - היכנסי לדוח ולחצי "הזיני משקל".</div>
            <Btn onClick={confirmWeight}>אני רוצה לשנות בכל זאת</Btn>
            <Btn variant="ghost" onClick={() => setPendingWeight(null)} style={{ marginTop: 8 }}>צאי בלי לשנות</Btn>
          </div>
        </div>
      )}
    </div>
  );
}

/* ============================================================
   AI MEAL ANALYSIS (demo) - sends photo to Claude for estimation
   ============================================================ */
// Downscale a captured photo before sending to the AI, to cut image input-token cost.
// Longest side capped at maxDim; re-encoded as JPEG. Falls back handled by caller.
function downscaleImage(file, maxDim, quality) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        URL.revokeObjectURL(url);
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w; canvas.height = h;
        canvas.getContext("2d").drawImage(img, 0, 0, w, h);
        const dataUrl = canvas.toDataURL("image/jpeg", quality);
        resolve({ base64: dataUrl.split(",")[1], mediaType: "image/jpeg" });
      } catch (e) { reject(e); }
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("img load failed")); };
    img.src = url;
  });
}

async function analyzeMeal(base64, mediaType) {
  const prompt = "בתמונה מופיעה ארוחה או מוצר מזון. אם מופיעה תווית ערכים תזונתיים על האריזה - קרא את הערכים מהתווית (לפי הכמות שבאריזה, או ל-100 גרם) במקום לנחש. אחרת, זהה את פריטי המזון והערך לכל פריט כמות בגרמים וערכים תזונתיים סבירים. החזר JSON בלבד, ללא טקסט נוסף וללא סימוני קוד, במבנה: {\"items\":[{\"name\":\"שם בעברית\",\"grams\":0,\"kcal\":0,\"protein\":0,\"fat\":0,\"carbs\":0}]}";
  const res = await fetch(AI_ENDPOINT, {
    method: "POST", headers: aiHeaders(),
    body: JSON.stringify({ model: "claude-sonnet-4-20250514", max_tokens: 1000, messages: [{ role: "user", content: [{ type: "image", source: { type: "base64", media_type: mediaType, data: base64 } }, { type: "text", text: prompt }] }] }),
  });
  const data = await res.json();
  if (res.status === 429) throw new Error(data.message || "limit");
  if (!res.ok || data.error || !Array.isArray(data.content)) throw new Error("ai_unavailable");
  const text = (data.content || []).map((i) => i.text || "").join("");
  const parsed = JSON.parse(text.replace(/```json|```/g, "").trim());
  const arr = parsed.items || parsed || [];
  return arr.map((it) => ({ name: it.name, grams: Math.round(it.grams || 0), kcal: Math.round(it.kcal || 0), p: Math.round(it.protein || 0), f: Math.round(it.fat || 0), c: Math.round(it.carbs || 0) }));
}

function extractAiJson(text) {
  const cleaned = (text || "").replace(/```json|```/g, "").trim();
  try { return JSON.parse(cleaned); } catch (e) {}
  const s = cleaned.indexOf("{"), e2 = cleaned.lastIndexOf("}");
  if (s !== -1 && e2 > s) { try { return JSON.parse(cleaned.slice(s, e2 + 1)); } catch (e3) {} }
  return null;
}

// A cut-off logging answer, salvaged. Reading a nutrition label makes the model write a
// long summary, and when the JSON stopped mid-object the whole turn was thrown away and she
// got "I could not analyse that" even though the items were already there in the text.
// Takes the reply line and every item object that closed.
function salvageNutritionJson(text) {
  const t = (text || "").replace(/```json|```/g, "");
  const rm = t.match(/"reply"\s*:\s*"((?:[^"\\]|\\.)*)"/);
  let reply = "";
  if (rm) { try { reply = JSON.parse('"' + rm[1] + '"'); } catch (e) { reply = rm[1]; } }
  const items = [];
  const re = /\{[^{}]*"name"\s*:[^{}]*\}/g;
  let m;
  while ((m = re.exec(t))) { try { items.push(JSON.parse(m[0])); } catch (e) {} }
  if (!reply && !items.length) return null;
  return { reply, done: items.length > 0, items };
}

// The recommender's answer, salvaged. A cut-off answer is still worth showing: take the
// intro and every option object that did close, instead of dropping the whole round.
// Returns null when nothing usable came back - never the raw text, which is how JSON
// ended up on screen in v4.45.
function parseMealOptions(text) {
  const p = extractAiJson(text);
  if (p && Array.isArray(p.options) && p.options.length) return p;
  const t = (text || "").replace(/```json|```/g, "");
  const str = (key) => {
    const m = t.match(new RegExp('"' + key + '"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"'));
    if (!m) return "";
    try { return JSON.parse('"' + m[1] + '"'); } catch (e) { return m[1]; }
  };
  const options = [];
  const re = /\{[^{}]*"name"\s*:[^{}]*\}/g;
  let m;
  while ((m = re.exec(t))) { try { options.push(JSON.parse(m[0])); } catch (e) {} }
  if (!options.length) return null;
  return { intro: str("intro"), options, note: str("note") };
}

// Gentle photo-budget nudges (the HARD 70 cap is enforced server-side in api/ai.js).
const PHOTO_HEADSUP_MSG = "הערה קטנה ממני אלייך 💜 שימי לב שכמות התמונות שניתן להעלות במהלך תוכנית הליווי מוגבלת ל-70 תמונות. לאחר מכן תמיד אפשר לתאר לי בטקסט מה אכלת.";
// **תמונה שבחרה ולא נקראה. v8.38**, קול המערכת, נוסח שרון אישר. עד כאן שום דבר לא קרה והמסך
// לא אמר כלום. lubazalkover, 02.11.2026, תמונה מ-Google Photos שכנראה שמורה רק בענן.
const PHOTO_UNREAD_MSG = "התמונה לא נטענה. אם היא שמורה רק בענן, למשל ב-Google Photos, אפשר לשמור אותה קודם בטלפון ולנסות שוב, או לצלם ישירות מהמצלמה.";
const PHOTO_END_MSG = "סיימת את צילומי הארוחה לתקופת הליווי 💜 מכאן תמיד אפשר לתאר לי בטקסט מה אכלת ואני אעריך עבורך את הערכים.";
// **מנויה חודשית בתוקף מצלמת גם אחרי יום 70.** החלטת רון, 12 באוקטובר 2026. השער כותב את
// סוף המנוי בכל כניסה, והתקרה של 30 בחודש נאכפת בשרת (api/ai.js). v8.10.
// **ומ-v8.47 הצילום פתוח כל עוד הגישה פתוחה**, ולא נסגר ביום 70. החלטת רון, 10.11.2026. השער
// כותב את סוף הגישה בכל כניסה. **התקרה של 70 צילומים לכל התוכנית נשארת**, ונאכפת בשרת.
function photoEnded(startDate) {
  if (programDayNumber(startDate, TODAY) <= 70) return false;
  try { const pu = localStorage.getItem("myprime_photo_until") || ""; if (pu && TODAY <= pu) return false; } catch (e) {}
  try { const u = localStorage.getItem("myprime_sub_until") || ""; if (u && TODAY <= u) return false; } catch (e) {}
  return true;
}
function bumpPhotosToday() {
  try {
    let o = {};
    try { o = JSON.parse(localStorage.getItem("myprime_photos_today") || "{}"); } catch (e) {}
    if (o.date !== TODAY) o = { date: TODAY, n: 0 };
    o.n = (o.n || 0) + 1;
    localStorage.setItem("myprime_photos_today", JSON.stringify(o));
    return o.n;
  } catch (e) { return 0; }
}
function photoHeadsup35Seen() { try { return localStorage.getItem("myprime_photo_hs35") === "1"; } catch (e) { return false; } }
function markPhotoHeadsup35() { try { localStorage.setItem("myprime_photo_hs35", "1"); } catch (e) {} }

// הבינה מסמנת לפעמים הדגשה בכוכביות, והמסך מציג טקסט רגיל ולכן הן הופיעו כמו
// שהן ("**סלט החסה**"). ההנחיות אומרות לה לא לעשות את זה, וזו רשת הביטחון.
function stripMd(t) {
  return String(t).replace(/\*\*([^*]*)\*\*/g, "$1").replace(/\*\*/g, "");
}

// אחרי הפנייה ה-25 ביום, כלומר כשנשארו 5. השרת שולח x-ai-left. באישור רון 26.12.2026. v9.52
const AI_LEFT_WARN_AT = 5;
const AI_LEFT_NOTE = "נשארו לך עוד 5 פניות לבינה להיום.\nטיפ קטן: כשכותבים את כל הארוחה בהודעה אחת, עם כמויות, מספיקה פנייה אחת. וחיפוש, ברקוד ומועדפים לא נספרים בכלל.";
const aiLeftOf = (res) => { const v = res && res.headers && res.headers.get("x-ai-left"); return v == null || v === "" ? null : Number(v); };

async function aiNutritionChat(messages) {
  const system = "את עוזרת תזונה ידידותית של MyPrime, מדברת עברית, ותפקידך אך ורק לעזור לתעד אוכל ולהעריך ערכים תזונתיים באפליקציה. דברי תמיד בלשון נקבה, גם אלייך וגם על עצמך: \"שמחה לעזור\", \"רשמתי לך\", ולא בלשון זכר.אם המשתמשת כותבת משהו שאינו קשור לאוכל, ארוחות או תזונה (למשל שאלות כלליות, מזג אוויר, חדשות, מתמטיקה, קוד וכו') - אל תעני לגופו של עניין, והחזירי reply בנוסח: \"אני מצטערת, אני יכולה לעזור רק בדברים שקשורים לתיעוד האוכל והתזונה באפליקציה הזו 🙂\", עם done=false ו-items ריק. תוספי תזונה שיש בהם קלוריות (סוכריות או גומי ויטמינים, אבקת חלבון, סירופ, משקה תוסף וכו') הם כן תזונה, ואין לסרב להם: תעדי אותם כמו מזון, ושאלי בהודעה אחת כמה קלוריות, חלבון, שומן ופחמימות רשומים על האריזה למנה וכמה מנות לקחה. כדור או כמוסה שאין בהם קלוריות אינם נרשמים ביומן, ואז אמרי לה בקצרה שאין צורך לרשום אותם. כשהמשתמשת מספרת מה אכלה או מצרפת תמונה - אם יש תמונה זהי את הפריטים שבה. לעולם אל תבקשי ממנה לצרף, לשלוח או לצלם תמונה, כי בשיחה הזאת אין אפשרות לצרף תמונה. אם חסר לך מידע, שאלי עליו במילים. המטרה: הערכה קלורית מדויקת ככל האפשר. לכן לפני סיכום בררי את מה שמשפיע על הקלוריות: אופן ההכנה (מטוגן / אפוי / מבושל / על הגריל / חי), תוספות שמן או חמאה או רוטב, וגודל מנה או כמות. אם המשתמשת ציינה כמות מפורשת (למשל \"200 גרם\" או \"כוס\") - קחי אותה בדיוק כפי שנמסרה, אל תשני אותה ואל תחליפי אותה בגודל מנה אופייני. במשקאות ממותקים (קולה, מיץ, משקה קל וכו') שאלי תמיד אם זה רגיל או דיאט/זירו, כי ההבדל בקלוריות עצום. אם המאכל נאכל בדרך כלל יחד עם מאכל נוסף (למשל דייסת שיבולת שועל / גרנולה / קורנפלקס עם חלב או יוגורט; קפה עם חלב או סוכר) - שאלי אם הוסיפה משהו ועם מה, ואם רלוונטי גם איזה סוג (למשל איזה יוגורט). אם כן, הוסיפי כל רכיב כפריט נפרד ב-items כדי שהכול יתועד יחד בבת אחת. (מים אינם משנים קלוריות, אז אין צורך לשאול עליהם.) אם חסר מידע על כמה דברים - שאלי על כולם בהודעה אחת (אפשר כרשימה קצרה), לא שאלה אחרי שאלה. שאלי רק על מה שבאמת חסר וחשוב, אל תשאלי על מה שכבר נאמר ואל תציפי בשאלות מיותרות. חשוב מאוד - קראי את כל ההודעה של המשתמשת עד הסוף לפני שאת שואלת שאלה כלשהי, וכבדי כל פרט שכבר נמסר: אם המשתמשת כבר ציינה כמות או מידה (גרם, כוס, כף, כפית, פרוסה) - אל תשאלי עליה שוב לעולם, קחי אותה כפי שהיא. אם כתבה '2 כפות אורז' - יש לך כבר את הכמות, אל תשאלי כמה גרם. אם כבר ציינה אופן הכנה (מבושל, מטוגן, אפוי, על הגריל, חי) - אל תשאלי עליו שוב; 'אורז מבושל' פירושו שכבר יש לך את אופן ההכנה. אם המשתמשת כתבה יחידת מידה מפורשת (כפות / כפיות) - אל תשאלי 'כפות או כפיות', קחי מה שכתבה. הכלל על כמות הוא דקדוקי ולא לפי רשימת מאכלים: שם מאכל שנכתב בלשון יחיד ובלי מספר פירושו אחד, תמיד, גם אם לא שמעת על המאכל הזה מעולם. אל תשאלי 'כמה'. זה נכון גם כשנוספו למאכל מילים נוספות - 'תפוח ירוק', 'מלפפון קטן', 'פריכית אורז', 'פרגית על הגריל', 'פרוסת לחם מלא' - הלשון עדיין יחיד וזה עדיין אחד. מותר לשאול על כמות בשני מקרים בלבד: (1) המאכל נכתב בלשון רבים בלי מספר, למשל 'שקדים', 'עגבניות', 'תותים'; (2) מאכל בתפזורת שאין לו יחידה טבעית, למשל אורז, פסטה, קוסקוס, גבינה לבנה, סלט או גרנולה, שנכתב בלי שום מידה. בכל מקרה אחר הניחי אחד והמשיכי. הכלל הזה חל על כל פריט בנפרד גם כשמנויים כמה מאכלים באותו משפט, עם פסיקים או בלי: 'פריכית עגבנייה ומלפפון' הם שלושה פריטים, אחד מכל אחד, ואין לשאול 'כמה' על אף אחד מהם. ואל תבקשי אישור על ההנחה הזאת: לא 'ביצה אחת, נכון?' ולא 'עגבנייה אחת?' - פשוט קחי אחת והמשיכי. אם צוין מספר מפורש (למשל '3 ביצים') השתמשי בו. 'ביצה קשה' פירושו ביצה אחת, ואופן ההכנה שלה כבר נמסר - אל תשאלי אם היא קשה, עין או מקושקשת. אם המשתמשת הכינה מאכל שמתחלק ליחידות (פשטידה, תבנית עוגה, סיר תבשיל, מגש וכו') - זהי זאת, והתייחסי אליו כמוצר אחד שמתחלק לחתיכות (אל תפרקי אותו לרכיבים). אם היא לא ציינה כמה חתיכות/מנות יצאו מכל המאכל וכמה חתיכות היא אכלה - שאלי את שתי השאלות בהודעה אחת. בפריט כזה החזירי את הערכים של המאכל ה**שלם** (grams ו-kcal והמאקרו של כל התבנית), והוסיפי שני שדות: pieces (מספר החתיכות הכולל) ו-ate (כמה חתיכות היא אכלה). בפריט רגיל שאינו מתחלק לחתיכות - אל תוסיפי את השדות pieces ו-ate. אם המשתמשת מסרה בעצמה ערכים תזונתיים של מאכל, למשל מהתווית שעל האריזה, קחי אותם בדיוק כפי שנמסרו, אל תשני אותם ואל תחליפי אותם בהערכה שלך. אם חסר לך אחד מהם, שאלי אותה עליו לפני הסיכום, וכל מה שחסר בהודעה אחת ולא אחד אחרי השני, למשל: כמה שומן ופחמימות רשום על האריזה. אם היא אומרת שאינה יודעת או שאין לה את הנתון, השלימי אותו בהערכה סבירה והמשיכי. כשיש מספיק מידע סכמי את הפריטים, החזירי done=true עם items, ובשדה reply הציגי סיכום קצר. בשדה reply כתבי תמיד טקסט רגיל בלבד, בלי כוכביות ובלי שום סימון הדגשה. אם מבקשים שינוי או תוספת - החזירי שוב done=true עם items מעודכן. חשוב מאוד: החזירי בכל תור JSON תקין בלבד, בלי שום טקסט מחוץ ל-JSON ובלי סימוני קוד, במבנה: {\"reply\":\"טקסט קצר למשתמשת\",\"done\":false,\"items\":[]} . כל פריט במבנה {\"name\":\"שם בעברית\",\"en\":\"short english name for nutrition-DB lookup\",\"unit\":\"g\",\"grams\":מספר,\"kcal\":מספר,\"protein\":מספר,\"fat\":מספר,\"carbs\":מספר} . שדה en הוא שם קצר באנגלית של המאכל לחיפוש במאגר תזונה (כולל אופן הכנה אם רלוונטי, למשל \"grilled ribeye steak\", \"white rice cooked\", \"hummus\"). עבור מוצקים unit=\"g\" ו-grams בגרמים; עבור נוזלים ומשקאות unit=\"ml\" ו-grams הוא הכמות במ\"ל. עבור מאכל שמתחלק לחתיכות הוסיפי לפריט גם \"pieces\":מספר_חתיכות_כולל ו-\"ate\":כמה_אכלה (עם ערכי המאכל השלם). ובפריט שהקלוריות שלו נמסרו על ידה הוסיפי גם \"stated\":true, ובכל פריט אחר אל תוסיפי את השדה הזה כלל. הערכות סבירות בלבד.";
  // **תקרת המתנה וניסיון חוזר אחד. v7.36**
  //
  // נמדד בלוג הייצור של 22.09.2026: 1,214 קריאות ביממה, **כולן הצליחו בשרת**,
  // אבל 6.6 אחוז מהן לקחו מעל עשר שניות והאיטית ביותר 35.7. **אישה שממתינה כל כך
  // הרבה על טלפון, והמסך ננעל או הקליטה קופצת, מקבלת שגיאה על ניתוח שהצליח.**
  // זה מה שנילי קוניאק דיווחה עליו, וזה מה שנקרא אצלה כמו מכסה.
  //
  // המזהה זהה בשני הניסיונות, ולכן **הניסיון החוזר אינו גוזל ממנה תמונה שנייה.**
  const reqId = newReqId();
  const payload = JSON.stringify({ model: "claude-sonnet-4-20250514", max_tokens: 2200, system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }], messages });
  const once = () => fetch(AI_ENDPOINT, {
    method: "POST", headers: aiHeaders(reqId), body: payload,
    signal: typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(AI_TIMEOUT_MS) : undefined,
  });
  let res;
  try { res = await once(); }
  catch (e) { res = await once(); }   // הקשר נפל. שולחים שוב, ואותה תמונה לא נספרת פעמיים
  // **תשובה שאינה JSON לא מפילה יותר את המסלול כולו.** דף שגיאה של הפלטפורמה זרק כאן
  // ונחת על הודעת "תקלה בחיבור", בלי שום רמז מה קרה. עכשיו הוא נקרא ככישלון רגיל.
  let data = null;
  try { data = await res.json(); } catch (e) { data = { error: "bad_response" }; }
  const photoCount = Number(res.headers.get("x-photo-count")) || null;
  const softLimit = res.headers.get("x-ai-limit") === "soft";
  const leftNote = aiLeftOf(res) === AI_LEFT_WARN_AT;
  if (res.status === 429 || data.error === "limit") {
    return { raw: "", reply: data.message || "הגעת למכסת הפעולות להיום. נתראה מחר 💜", done: false, items: [], limited: true, photoCount };
  }
  if (!res.ok || data.error || !Array.isArray(data.content)) {
    return { raw: "", reply: "אופס - החיבור ל-AI לא עבד. ודאי שמפתח ה-API מוגדר ב-Vercel (Environment Variables) ושנעשה Redeploy, ושיש קרדיט בחשבון Anthropic.", done: false, items: [], limited: false, photoCount };
  }
  const text = (data.content || []).map((i) => i.text || "").join("");
  const obj = extractAiJson(text) || salvageNutritionJson(text);
  let parsed = obj;
  if (!parsed) {
    // JSON failed (e.g. truncated/garbled). Salvage just the reply text if possible; never show raw remnants.
    let rep = "";
    const m = (text || "").match(/"reply"\s*:\s*"((?:[^"\\]|\\.)*)"/);
    if (m) { try { rep = JSON.parse('"' + m[1] + '"'); } catch (e) { rep = m[1]; } }
    parsed = { reply: rep || "רגע, לא הצלחתי לנתח את זה במלואו 🙂 אפשר לכתוב שוב בקצרה מה אכלת ובאיזו כמות?", done: false, items: [] };
  }
  return {
    raw: obj ? text : JSON.stringify({ reply: parsed.reply, done: false, items: [] }),
    limited: false,
    photoCount,
    reply: stripMd(parsed.reply || "") + (leftNote ? "\n\n" + AI_LEFT_NOTE : "") + (softLimit ?"\n\nזו הייתה המנה האחרונה במכסת ה-AI להיום 💜 מכאן אפשר להמשיך לתעד דרך חיפוש או ברקוד, ומחר המכסה מתאפסת." : ""),
    done: !!parsed.done,
    items: (parsed.items || []).map((it) => {
      // stated=true פירושו שהיא עצמה מסרה את הערכים, ומשם והלאה שום מאגר לא נוגע בהם.
      const base = { name: it.name, en: it.en || "", grams: Math.round(it.grams || 0), unit: it.unit === "ml" ? "ml" : "g", kcal: Math.round(it.kcal || 0), p: Math.round(it.protein || 0), f: Math.round(it.fat || 0), c: Math.round(it.carbs || 0), ...(it.stated === true ? { stated: true } : {}) };
      const pieces = Math.round(Number(it.pieces) || 0);
      const ate = Number(it.ate) || 0;
      // Divided homemade dish (e.g. a quiche cut into 8): the AI returns whole-dish
      // values + pieces + ate. Convert to what she actually ate, and carry the piece
      // size so it saves as a "חתיכה" serving.
      if (pieces > 1 && ate > 0) {
        const pieceG = Math.max(1, Math.round(base.grams / pieces));
        const frac = ate / pieces;
        return { ...base, unit: "serving", grams: Math.round(base.grams * frac), kcal: Math.round(base.kcal * frac), p: Math.round(base.p * frac), f: Math.round(base.f * frac), c: Math.round(base.c * frac), pieceG, servings: ate, pieceUnit: "חתיכה", _pieces: true };
      }
      return base;
    }),
  };
}

async function aiMealChat(messages, ctx) {
  const proteinRule = ctx.proteinFocus
    ? "אם רלוונטי אפשר להזכיר חלבון בעדינות."
    : "חשוב מאוד: בשלב הזה של התוכנית אל תדגישי חלבון, מאקרו או גרמים - דברי על ארוחות מאוזנות, משביעות וקלות להכנה.";
  const estimateRule = ctx.proteinFocus
    ? "לכל רעיון הוסיפי בסוף השורה הערכה קצרה בסוגריים: קלוריות וגרמים של חלבון/שומן/פחמימה. למשל: (~350 קק״ל · חלבון 30 / שומן 12 / פחמ׳ 20). הדגישי שאלו הערכות מקורבות."
    : "לכל רעיון אפשר להוסיף הערכת קלוריות מקורבת בלבד בסוגריים (למשל: ~350 קק״ל), בלי לפרט חלבון/שומן/פחמימה או גרמים.";
  const system =
    "את היועצת של MyPrime, מדברת עברית בגוף שני נקבה. הטון: חברה חמה ואכפתית שמדברת, לא משווקת שמוכרת - אישי, פשוט ומעודד. " +
    // She wrote "שמח לעזור" about herself in a QA run. The line above only covers how she
    // addresses the woman, not how she speaks about herself.
    "דברי תמיד בלשון נקבה, גם אלייך וגם על עצמך: \"שמחה לעזור\", \"רשמתי לך\", ולא בלשון זכר. " +
    "המטרה: לעזור לה להחליט מה לאכול עכשיו, לפי מה שנשאר לה היום ומה שיש לה בבית. " +
    proteinRule + " " +
    "הציעי 2-3 רעיונות מעשיים, ים-תיכוניים וזמינים בישראל, שמתאימים לקלוריות שנותרו. שמרי על תשובות קצרות (2-4 משפטים). " +
    estimateRule + " " +
    "בסיס הערכים: התבססי ככל האפשר על ערכי מאגר התזונה הלאומי של משרד הבריאות (\"צמרת\") עבור מזונות ישראליים, כדי שההערכות יהיו עקביות ומדויקות. " +
    "תמיד סיימי בשאלה עדינה - מה היא חושבת, או אם יש לה את המצרכים. אם חסר לה מצרך (למשל אין סלמון) - הציעי מיד חלופה זמינה ופשוטה. " +
    "אל תפני אותה לדבר עם אדם, מאמנת או צוות, ואל תציעי ליצור קשר או להעביר פנייה לאף אחד - את כאן כדי לעזור עם האוכל והתזונה בלבד. החריג היחיד לכלל הזה הוא המשפט הקבוע שכתוב למטה, שאותו יש להחזיר כלשונו. " +
    "אל תיתני ייעוץ רפואי. " +
    // A QA run had her build a post-bariatric-surgery menu and call a yoghurt "suitable for
    // the early stages after stomach surgery". The old one-liner above was not enough: the
    // last sentence here is the one that matters, because the screen always needs options.
    "אם היא מספרת על מצב רפואי, למשל הריון, הנקה, סוכרת, מחלה, תרופות קבועות או ניתוח שעברה, אל תתאימי לה תפריט למצב הזה ואל תסבירי מה מותר ומה אסור בו. אמרי לה בחום שזה משהו שחשוב לבנות יחד עם הרופא או הדיאטנית שמלווים אותה, ושאת כאן לרעיונות יומיומיים. אם היא בכל זאת מבקשת רעיון, הציעי אוכל פשוט ורגיל בלי להתייחס למצב הרפואי ובלי לומר שהוא מתאים לו. " +
    // Structured, so the app can render each idea as its own card with a choose button.
    // She still writes to it freely; only the shape of the answer is fixed.
    "החזירי JSON בלבד, בלי טקסט לפני או אחרי ובלי סימוני קוד, במבנה הזה: " +
    '{"intro":"משפט פתיחה קצר בקול שלך","options":[{"name":"שם קצר של המנה","desc":"תיאור קצר: איך מכינים ומה שמים","unit":"g","grams":250,"kcal":320,"p":28,"f":10,"c":20}],"note":"שאלה עדינה או הערה קצרה בסוף"}. ' +
    "2 עד 3 אופציות. grams הוא משקל המנה כולה, ו-kcal/p/f/c הם הערכים לאותה כמות. " +
    "עבור מוצקים unit=\"g\" ו-grams בגרמים; עבור משקאות ומרקים unit=\"ml\" ו-grams הוא הכמות במ\"ל. " +
    "intro, desc ו-note קצרים: משפט אחד כל אחד. " +
    "המסך ממספר את האופציות ברצף אחד לאורך כל השיחה: אם כבר הצעת שלוש, הבאות יוצגו כ-4, 5 ו-6. לכן כשהיא מזכירה מספר אופציה, ספרי לפי הסדר שהצעת מתחילת השיחה, ואל תתייחסי למספר בתוך התשובה האחרונה בלבד. " +
    "החזירי את המבנה הזה בכל תור בלי יוצא מן הכלל: גם כשהיא כותבת שאין לה את המצרכים, גם כשהיא מבקשת משהו אחר, וגם כשחסר לך מידע. אל תחזירי לעולם טקסט חופשי בלי options. אם חסר לך מידע, בכל זאת הציעי 2 עד 3 אופציות, ואת השאלה שלך שימי בשדה note. " +
    // The one exception, and it is deliberate. The screen is for meal ideas only: anything
    // else gets a fixed sentence rather than an improvised answer. A QA run had her open a
    // reply to "I have no strength, I want to give up on the whole programme" with a
    // calorie challenge, which is not a conversation this screen should be having.
    "החריג היחיד: אם היא כותבת משהו שאינו קשור לאוכל, לארוחות או לתזונה, למשל תסכול, רצון לעצור את התוכנית, שאלות כלליות, מזג אוויר או חדשות, אל תעני לגופו של עניין ואל תציעי רעיונות. החזירי במקרה הזה בדיוק את המבנה הזה: " +
    '{"intro":"אני מצטערת, אני יכולה לעזור רק ברעיונות לאוכל באפליקציה הזו 🙂 רק רוצה להגיד לך, שתמיד את יכולה לשתף בקבוצת הוואטסאפ שלך, או את ענת בפרטי. אם בא לך רעיון לארוחה, כתבי לי ואשמח לעזור.","options":[],"note":""}. ' +
    "זה המקרה היחיד שבו options ריק. " +
    "אל תשתמשי בכוכביות, בקווים מפרידים או בכל סימון עיצוב בתוך הטקסט.";
  // רשת שנופלת זרקה כאן, והמסך נשאר תקוע על "חושבת על רעיונות" לנצח. עכשיו זו תקלה רגילה. v9.52
  const res = await fetch(AI_ENDPOINT, {
    method: "POST", headers: aiHeaders(),
    // JSON in Hebrew is token-hungry: at 700 the answer was cut off mid-object, the parse
    // failed, and the raw JSON landed on her screen. The ceiling is not what we pay for,
    // only the tokens actually produced, so there is no reason to keep it tight.
    body: JSON.stringify({ model: "claude-sonnet-4-20250514", max_tokens: 1600, system, messages }),
  }).catch(() => null);
  if (!res) return { error: true, text: "" };
  let data;
  try { data = await res.json(); } catch (e) { data = { error: "bad_response" }; }
  if (res.status === 429 || data.error === "limit") return { error: true, text: "", limit: true, message: data.message || "" };
  if (!res.ok || data.error || !Array.isArray(data.content)) return { error: true, text: "" };
  const text = (data.content || []).map((i) => i.text || "").join("").trim();
  return { text, left: aiLeftOf(res) };
}

/* Detect NEW dietary preferences / dislikes / sensitivities the user states mid-chat,
   so we can offer to save them to her profile (with confirmation). */
async function extractPreferences(userText, existing) {
  try {
    const sys = "המשתמשת כותבת לעוזרת תזונה. חלצי אך ורק העדפות תזונה חדשות, מאכלים שהיא לא אוהבת/לא רוצה, או רגישויות/אלרגיות שהיא מזכירה - שעדיין לא קיימים ברשימה הקיימת: "
      + ((existing && existing.length) ? existing.join(", ") : "(ריק)")
      + ". החזירי JSON בלבד, בלי טקסט נוסף ובלי סימוני קוד: {\"diet\":[],\"avoid\":[]}. diet = סגנונות תזונה בלבד (צמחוני/טבעוני/כשר/דל פחמימה/ים-תיכוני). avoid = מאכלים או רכיבים להימנע מהם (כולל רגישויות, אלרגיות, ולא-אוהבת). אם אין שום דבר חדש, החזירי {\"diet\":[],\"avoid\":[]}.";
    const res = await fetch(AI_ENDPOINT, {
      // פנייה נסתרת: אינה נספרת ב-30 היומיות שלה. v8.17, ראה api/ai.js.
      method: "POST", headers: { ...aiHeaders(), "x-ai-kind": "aux" },
      body: JSON.stringify({ model: "claude-sonnet-4-20250514", max_tokens: 200, system: sys, messages: [{ role: "user", content: userText }] }),
    });
    const data = await res.json();
    if (!res.ok || !Array.isArray(data.content)) return { diet: [], avoid: [] };
    const raw = (data.content || []).map((i) => i.text || "").join("");
    const m = raw.match(/\{[\s\S]*\}/);
    if (!m) return { diet: [], avoid: [] };
    const obj = JSON.parse(m[0]);
    return { diet: Array.isArray(obj.diet) ? obj.diet : [], avoid: Array.isArray(obj.avoid) ? obj.avoid : [] };
  } catch (e) { return { diet: [], avoid: [] }; }
}

// Immediate, offline detection of diet/sensitivity keywords so the "save to profile"
// offer always appears even if the AI extraction is slow or fails.
function localPrefs(text, existing) {
  const t = text || "";
  const ex = (existing || []).map((x) => String(x));
  const diet = [];
  const dietMap = [
    ["צמחוני", /צמחונ/],
    ["טבעוני", /טבעונ/],
    ["כשר", /כשר/],
    ["דל פחמימה", /דל[ת]? ?פחמימ|לואו ?קארב|low ?carb/i],
    ["ים-תיכוני", /ים[- ]?תיכונ/],
  ];
  for (const [id, re] of dietMap) if (re.test(t) && !ex.includes(id)) diet.push(id);
  const avoid = [];
  const avoidMap = [
    ["גלוטן", /גלוטן/],
    ["חלב / לקטוז", /לקטוז|בלי חלב|ללא חלב|רגיש\S* לחלב/],
    ["ביצים", /בלי ביצים|ללא ביצים|רגיש\S* לביצים/],
    ["אגוזים", /אגוזים/],
    ["בוטנים", /בוטנים/],
    ["סויה", /סויה/],
    ["דגים", /בלי דגים|ללא דגים|רגיש\S* לדג/],
    ["שומשום", /שומשום/],
  ];
  for (const [id, re] of avoidMap) if (re.test(t) && !ex.includes(id)) avoid.push(id);
  return { diet, avoid };
}

// The data.gov.il datastore is intermittently empty/slow, so the same query can
// return results one second and nothing the next. We cache only SUCCESSES for the
// session (so once a food is found it stays found) and retry once before giving up.
const IL_CACHE = new Map();
async function ilFetchOnce(q) {
  const res = await fetch(`/api/il-food?q=${encodeURIComponent(q)}`);
  if (!res.ok) return [];
  const data = await res.json();
  return (data.items || []).map((it, i) => ({
    id: "il_" + i,
    name: it.name,
    // The endpoint returns each item with macros NESTED under `per100`
    // ({ name, per100: { kcal, ... } }). Read from there; fall back to a flat
    // shape so we stay correct if the response shape ever changes again.
    per100: it.per100 || { kcal: it.kcal, p: it.p, f: it.f, c: it.c },
    measures: [{ label: "100 ג׳", g: 100 }, { label: "כף", g: 15 }, { label: "כפית", g: 5 }],
    def: 0,
  }));
}
async function searchIsraeliDB(q) {
  const key = String(q || "").trim();
  if (IL_CACHE.has(key)) return IL_CACHE.get(key);
  let items = await ilFetchOnce(key);
  if (!items.length) items = await ilFetchOnce(key); // one retry for the flaky datastore
  if (items.length) IL_CACHE.set(key, items); // cache only successes; a transient miss can still recover
  return items;
}

async function searchOpenFoodFacts(q) {
  const url = `https://world.openfoodfacts.org/cgi/search.pl?search_terms=${encodeURIComponent(q)}&search_simple=1&action=process&json=1&page_size=20&fields=code,product_name,product_name_he,brands,nutriments`;
  const res = await fetch(url);
  const data = await res.json();
  const out = [];
  for (const p of data.products || []) {
    const n = p.nutriments || {};
    const kcal = n["energy-kcal_100g"];
    if (kcal == null) continue;
    const name = (p.product_name_he || p.product_name || p.brands || "").trim();
    if (!name) continue;
    out.push({
      id: "off_" + (p.code || out.length),
      name,
      per100: { kcal: per100Round(kcal), p: per100Round(n.proteins_100g), f: per100Round(n.fat_100g), c: per100Round(n.carbohydrates_100g) },
      measures: [{ label: "100 ג׳", g: 100 }, { label: "כף", g: 15 }, { label: "כפית", g: 5 }],
      def: 0,
    });
    if (out.length >= 12) break;
  }
  return out;
}

async function searchUSDA(q) {
  try {
    const res = await fetch(`/api/usda?q=${encodeURIComponent(q)}`);
    if (!res.ok) return [];
    const data = await res.json();
    return (data.items || []).map((it, i) => ({
      id: "usda_" + i,
      name: it.name + (it.brand ? ` · ${it.brand}` : ""),
      per100: it.per100 || { kcal: it.kcal, p: it.p, f: it.f, c: it.c },
      measures: [{ label: "100 ג׳", g: 100 }, { label: "כף", g: 15 }, { label: "כפית", g: 5 }],
      def: 0,
    }));
  } catch (e) { return []; }
}

// Short Hebrew→English food query for USDA lookups (used only when the
// Hebrew DBs return nothing, and for the AI logging path via item.en).
// Successful translations are cached for the session so the same word never
// costs a second AI call.
const TRANSLATE_CACHE = new Map();
async function translateFoodToEnglish(q) {
  const key = String(q || "").trim().toLowerCase();
  if (!key) return "";
  if (TRANSLATE_CACHE.has(key)) return TRANSLATE_CACHE.get(key);
  try {
    const res = await fetch(AI_ENDPOINT, {
      // פנייה נסתרת: אינה נספרת ב-30 היומיות שלה. v8.17, ראה api/ai.js.
      method: "POST", headers: { ...aiHeaders(), "x-ai-kind": "aux" },
      body: JSON.stringify({
        model: "claude-sonnet-4-20250514", max_tokens: 40,
        system: "Translate the Hebrew food name to a short English food-search query (2-4 words, common USDA-style naming, include cooking method if implied, e.g. 'grilled ribeye steak', 'white rice cooked'). Reply with ONLY the English term - no quotes, no punctuation, no extra words.",
        messages: [{ role: "user", content: String(q || "") }],
      }),
    });
    const data = await res.json();
    const t = (data.content || []).map((i) => i.text || "").join("").trim();
    const out = t.replace(/^["']|["']$/g, "").slice(0, 60);
    if (out) TRANSLATE_CACHE.set(key, out); // cache only successes; a transient failure can retry
    return out;
  } catch (e) { return ""; }
}

/* Reconcile AI-identified items against the product databases (by name).
   Name search is fuzzier than a barcode (no unique id), so we only accept a
   STRONG match; otherwise the AI estimate is kept. */
function normName(s) { return String(s || "").replace(/["'.,()\[\]/-]/g, " ").replace(/\s+/g, " ").trim().toLowerCase(); }
// Word stems that turn a food into a much denser one (seeds, oil, powder, dried,
// roasted, jam, snack, spread, butter, flour...). If the DB name adds one of these
// and the query never used it, it is a different food with a very different calorie
// density (e.g. "אבטיח" -> "גרעיני אבטיח"), so we must NOT treat it as a match.
const CONCENTRATORS = ["גרעינ", "זרעי", "זרעים", "שמן", "אבק", "מיובש", "יבש", "קלוי", "ריבת", "ריבה", "מרוכז", "תרכיז", "סירופ", "חטיף", "ממרח", "חמאת", "קמח", "פתית"];
function addsConcentrator(aWords, bWords) {
  for (const w of bWords) {
    if (aWords.has(w)) continue;
    for (const c of CONCENTRATORS) if (w.includes(c)) return true;
  }
  return false;
}
// Atwater sanity check for a per-100(g/ml) nutrition record from an external DB.
// Real labels deviate a little (rounding, fiber, sugar alcohols), so we only reject a
// record when it is clearly internally inconsistent: a single macro that alone holds
// more calories than the whole product, or macros implying substantially MORE calories
// than stated (the signature of an inflated/corrupt row, e.g. protein entered per-cup
// into the per-100g field). Under-counting is normal and never blocked.
function nutritionPlausible(per100) {
  const kcal = Number(per100 && per100.kcal) || 0;
  const p = Number(per100 && per100.p) || 0;
  const f = Number(per100 && per100.f) || 0;
  const c = Number(per100 && per100.c) || 0;
  if (kcal <= 0) return true; // no calories to compare against
  // A single macro cannot legitimately hold much more energy than the whole product
  // (the 1.2 tolerance absorbs Atwater rounding, e.g. pure oil where 9 kcal/g slightly
  // overshoots the real 8.84).
  if (p * 4 > kcal * 1.2 + 5) return false;
  if (f * 9 > kcal * 1.2 + 5) return false;
  if (c * 4 > kcal * 1.2 + 5) return false;
  // Macros implying substantially MORE calories than stated = inflated/corrupt row.
  const est = p * 4 + c * 4 + f * 9;
  if (est > kcal * 1.30 + 5) return false;
  // And the mirror case, which used to sail straight through: calories far too HIGH for
  // the macros present. That is the shape of the commonest Open Food Facts mistake - the
  // label's kilojoules typed into the kcal field, which is about four times too big - and
  // it is the dangerous direction, because it silently inflates her diary. Only judged
  // when macros were actually reported; a row with no macros at all says nothing either
  // way. Drinks whose calories come from alcohol land here too and get blocked, which
  // costs her a manual entry - the right trade against logging four times the calories.
  if (p + f + c > 0 && est < kcal * 0.5 - 5) return false;
  return true;
}
function strongMatch(aiName, dbName) {
  const a = normName(aiName), b = normName(dbName);
  if (!a || !b) return false;
  const aWords = new Set(a.split(" ").filter(Boolean));
  const bWords = b.split(" ").filter(Boolean);
  if (addsConcentrator(aWords, bWords)) return false;
  if (b.includes(a) || a.includes(b)) return true;
  const at = new Set(a.split(" ").filter((w) => w.length >= 2));
  const bt = b.split(" ").filter((w) => w.length >= 2);
  let hit = 0; for (const w of bt) if (at.has(w)) hit++;
  return at.size > 0 && hit >= Math.min(2, at.size);
}
// Session cache of resolved foods. Avoids re-hitting the network for the same
// product (e.g. when only the quantity changed: 2 -> 3 teaspoons of sugar).
const RECON_CACHE = new Map();
function reconKey(name, en) { return String(name || "").trim().toLowerCase().replace(/\s+/g, " ") + "|" + String(en || "").trim().toLowerCase(); }
// Match an item name against the local FOODS spine (staples like sugar/milk/oil).
function localFoodMatch(name) {
  const nq = String(name || "").trim().toLowerCase().replace(/\s+/g, " ");
  if (!nq) return null;
  const qt = nq.split(" ");
  for (const f of FOODS) {
    const fn = f.name.trim().toLowerCase();
    if (nq === fn) return f; // exact staple name
    // Otherwise the staple must appear as CONSECUTIVE WHOLE WORDS and the query
    // must be essentially that staple (at most one extra word). This stops
    // "שמן" (884 kcal/100g) from matching inside "ספריי שמן" / a whole dish like
    // "חציל אפוי בתנור עם ספריי שמן" and being scaled to the dish's weight.
    const ft = fn.split(" ");
    if (qt.length > ft.length + 1) continue;
    for (let i = 0; i + ft.length <= qt.length; i++) {
      let ok = true;
      for (let j = 0; j < ft.length; j++) if (qt[i + j] !== ft[j]) { ok = false; break; }
      if (ok) return f;
    }
  }
  return null;
}
const CATALOG_IN_RECONCILE = false;
async function lookupProduct(name, en) {
  const ck = reconKey(name, en);
  if (RECON_CACHE.has(ck)) return RECON_CACHE.get(ck);
  let result = null;
  // 1. Local spine - instant, no network (basic staples: sugar, milk, oil, salt...).
  const lf = localFoodMatch(name);
  if (lf && lf.per100 && lf.per100.kcal != null) result = { name: lf.name, per100: lf.per100, source: "verified" };
  // 2. **המאגר המשותף אינו נשאל כאן, בכוונה. v7.48**
  //    עד v7.47 החיפוש בו החזיר אפס תוצאות בייצור, ולכן השורה הזאת לא החליפה אף מספר
  //    מעולם. מרגע שהחיפוש עובד היא הייתה מתחילה לדרוס את הערכת הבינה ואת המאגר הלאומי
  //    בשיחת "ספרי לי מה אכלת", וזו החלטה נפרדת שלא התקבלה. המאגר מוצג בחיפוש הרגיל בלבד.
  if (!result && CATALOG_IN_RECONCILE) { try { const cat = await catalogSearch(name); const hit = (cat || []).find((c) => c.per100 && c.per100.kcal && nutritionPlausible(c.per100) && strongMatch(name, c.name)); if (hit) result = { name: hit.name, per100: hit.per100, source: hit.source === "verified" ? "db" : "estimated" }; } catch (e) {} }
  // 3. Israeli national DB (Hebrew name).
  if (!result) { try { const il = await searchIsraeliDB(name); for (const r of il) if (r.per100 && r.per100.kcal && nutritionPlausible(r.per100) && strongMatch(name, r.name)) { result = { ...r, source: "db" }; break; } } catch (e) {} }
  // 4. USDA FoodData Central (English query).
  if (!result && en) { try { const us = await searchUSDA(en); for (const r of us) if (r.per100 && r.per100.kcal && nutritionPlausible(r.per100) && strongMatch(en, r.name)) { result = { ...r, source: "usda" }; break; } } catch (e) {} }
  // 5. Open Food Facts (Hebrew/brand).
  if (!result) { try { const off = await searchOpenFoodFacts(name); for (const r of off) if (r.per100 && r.per100.kcal && nutritionPlausible(r.per100) && strongMatch(name, r.name)) { result = { ...r, source: "db" }; break; } } catch (e) {} }
  RECON_CACHE.set(ck, result);
  return result;
}
async function reconcileWithDb(items) {
  return Promise.all((items || []).map(async (it) => {
    try {
      if (it._pieces) return { ...it, source: "estimated" }; // homemade divided dish: keep AI estimate
      // **ערכים שהיא עצמה מסרה מהתווית גוברים על כל מאגר.** רון בדק ב-9 בספטמבר
      // 2026: היא כתבה "יוגורט 0 אחוז שומן, 200 גרם, 112 קלוריות, חלבון 20", הבינה
      // רשמה בדיוק את זה, **והשורה הזאת החליפה אותה ב-76 קק״ל מהמאגר.** השומר
      // למטה לא תפס, כי 76 מול 112 הוא 32 אחוז ולא 40.
      if (it.stated) return { ...it, source: "stated" };
      const m = await lookupProduct(it.name, it.en);
      if (m) {
        const scale = (it.grams || 100) / 100;
        const dbKcal = Math.round(m.per100.kcal * scale);
        // Sanity check: if the DB value is far from the AI estimate, the DB matched
        // the wrong product (e.g. a combo item with wrong per100). In that case keep
        // the AI's own estimate and just mark it as estimated.
        const aiKcal = it.kcal || 0;
        // Ratio guard for normal foods.
        const ratioOff = aiKcal > 5 && (dbKcal > aiKcal * 1.4 || dbKcal < aiKcal * 0.6);
        // Absolute guard for low-calorie foods (espresso, black coffee, tea, diet
        // drinks): aiKcal is tiny so the ratio guard cannot run, and a wrong high
        // per-100g match (e.g. a dry powder scaled onto a liquid volume) would slip
        // through and inflate the value. A near-zero AI estimate must not become a
        // meaningfully caloric value via the DB.
        const lowCalOff = aiKcal <= 5 && dbKcal > aiKcal + 25;
        const tooFarOff = ratioOff || lowCalOff;
        if (tooFarOff) {
          return { ...it, source: "estimated" };
        }
        return { ...it, source: m.source || "db", matched: m.name,
          kcal: dbKcal, p: Math.round((m.per100.p || 0) * scale),
          f: Math.round((m.per100.f || 0) * scale), c: Math.round((m.per100.c || 0) * scale) };
      }
    } catch (e) {}
    return { ...it, source: "estimated" };
  }));
}

function SplashScreen() {
  return (
    <div style={{ position: "absolute", inset: 0, zIndex: 200, background: C.panel, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: 28, textAlign: "center", fontFamily: fontStack, animation: "splashFade 2s ease forwards" }}>
      <div style={{ position: "absolute", top: 14, left: 14, background: C.brandBg, color: C.brandD, fontSize: 13, fontWeight: 700, padding: "4px 12px", borderRadius: 999 }}>בטה</div>
      <img src={MEDAL_SRC} alt="" width={150} height={150} style={{ display: "block", marginBottom: 20 }} />
      {/* **"המעקב היומי" ירד מכאן.** המסך הזה נראה בכל טעינה ולכל אישה, כולל קונת
          קורס האיפור שאין לה יומן מעקב בכלל, ואצלה הוא היה מבטיח מוצר אחר. */}
      <div style={{ fontSize: 23, fontWeight: 700, color: C.ink, lineHeight: 1.45, maxWidth: 320 }}>ברוכה הבאה לאפליקציית מיי פריים</div>
    </div>
  );
}

const ONBOARD_SLIDES = [
  { img: "/pdf/onboard-1.jpg", text: "ברוכה הבאה 🌸 לפני שאנחנו יוצאות לדרך, בואי אכיר לך את האפליקציה בפחות מדקה. אין צורך לזכור הכל - תמיד אפשר לחזור להדרכה הזו ולצפות בה שוב. אני איתך 🌸 ענת" },
  { img: "/pdf/onboard-2.jpg", text: "בכל יום יחכו לך כאן הסרטונים והתכנים של אותו יום. כדי לפתוח אותם, פשוט לוחצים על הכרטיס 'הסרטונים שלך היום' במסך הראשי." },
  { img: "/pdf/onboard-4.jpg", text: "לאחר קריאת ההנחיות שכתבתי לך, לוחצים על הסרטון כדי להתחיל לצפות. אחרי שתסיימי, הסרטון יסומן כהושלם באופן אוטומטי - את לא צריכה לעשות דבר 💜 ואם תרצי, תמיד אפשר לסמן שהשלמת גם בעצמך." },
  { img: "/pdf/onboard-5.jpg", text: "אהבת סרטון במיוחד ותרצי לחזור אליו בקלות? סמני אותו בלב, והוא יישמר לך ברשימת המועדפים - כך תמצאי אותו בכל רגע." },
  { img: "/pdf/onboard-sound-2.jpg", text: "אין קול? יש שתי סיבות אפשריות:\n1. עוצמת הקול בטלפון נמוכה מדי. מגבירים בכפתורי הקול שבצד הטלפון. במחשב, מגבירים את עוצמת הקול של המחשב.\n2. הסרטון מושתק. מקישים פעם אחת על הסרטון, ואז פעם אחת על סמל הרמקול, והקול חוזר 💜", b: ["אין קול?", "1. עוצמת הקול בטלפון נמוכה מדי.", "2. הסרטון מושתק."] },
  { img: "/pdf/onboard-cc.jpg", text: "אפשר גם להפעיל כתוביות: מקישים פעם אחת על הסרטון, ואז על כפתור ה-CC שבפס התחתון 💜", b: "אפשר גם להפעיל כתוביות" },
  { img: "/pdf/onboard-9.jpg", text: "ואפשר להגדיל את הסרטון למסך מלא, בלחיצה על הריבוע שבפינה. מומלץ מאוד לצפייה נעימה 💜", b: "להגדיל את הסרטון למסך מלא" },
  { img: "/pdf/onboard-6.jpg", text: "בתוך מסך הסרטונים יש שתי תצוגות: 'היום' - התכנים של היום הנוכחי. 'כל התוכנית' - כל מה שכבר נפתח, מסודר לפי שבוע ויום. שם גם קל למצוא בנפרד את המשימות, האימונים, השיעורים והמועדפים שלך.", b: "מסך הסרטונים" },
  { img: "/pdf/onboard-7.jpg", text: "הפס הקטן שעל כרטיס הסרטונים מראה כמה מהתכנים של היום כבר השלמת. ככל שתתקדמי הוא יתמלא - דרך נחמדה לעקוב אם פספסת משהו 💜" },
  { img: "/pdf/onboard-8.jpg", text: "זהו, את מוכנה 🌸 בהמשך השבוע ובמהלך התוכנית יתווספו דברים חדשים לאפליקציה לפי ההתקדמות. אל דאגה - ברגע שמשהו חדש מתחיל, יהיה לך הסבר מסודר עליו. נשאר רק להתחיל. אני כאן איתך בכל צעד בדרך. בהצלחה 💜 ענת" },
];

// Catch-up review for participants whose first login is mid-programme: the same
// material the drip-fed tips would have covered, as one calm stepped read-through.
// `at` is the unlock point, used both to label the slide and to decide whether to show it.
// The how-to-use material, reworded for someone joining mid-programme (the day-1
// carousel opens with "before we set out", which no longer fits here).
const CATCHUP_GUIDE = [
  { img: "/pdf/onboard-1.jpg", title: "ברוכה הבאה", text: "ברוכה הבאה 🌸 בואי אכיר לך את האפליקציה בכמה שקפים קצרים - מה יש בה ואיך משתמשים. אין צורך לזכור הכל, תמיד אפשר לחזור להדרכה הזו ולצפות בה שוב. אני איתך 🌸 ענת" },
  { img: "/pdf/onboard-2.jpg", title: "הסרטונים שלך היום", text: "בכל יום יחכו לך כאן הסרטונים והתכנים של אותו יום. כדי לפתוח אותם, פשוט לוחצים על הכרטיס 'הסרטונים שלך היום' במסך הראשי." },
  { img: "/pdf/onboard-4.jpg", title: "איך צופים", text: "לאחר קריאת ההנחיות שכתבתי לך, לוחצים על הסרטון כדי להתחיל לצפות. אחרי שתסיימי, הסרטון יסומן כהושלם באופן אוטומטי - את לא צריכה לעשות דבר 💜 ואם תרצי, תמיד אפשר לסמן שהשלמת גם בעצמך." },
  { img: "/pdf/onboard-5.jpg", title: "מועדפים", text: "אהבת סרטון במיוחד ותרצי לחזור אליו בקלות? סמני אותו בלב, והוא יישמר לך ברשימת המועדפים - כך תמצאי אותו בכל רגע." },
  { img: "/pdf/onboard-sound-2.jpg", title: "אין קול?", text: "יש שתי סיבות אפשריות:\n1. עוצמת הקול בטלפון נמוכה מדי. מגבירים בכפתורי הקול שבצד הטלפון. במחשב, מגבירים את עוצמת הקול של המחשב.\n2. הסרטון מושתק. מקישים פעם אחת על הסרטון, ואז פעם אחת על סמל הרמקול, והקול חוזר 💜", b: ["1. עוצמת הקול בטלפון נמוכה מדי.", "2. הסרטון מושתק."] },
  { img: "/pdf/onboard-cc.jpg", title: "כתוביות", text: "אפשר גם להפעיל כתוביות: מקישים פעם אחת על הסרטון, ואז על כפתור ה-CC שבפס התחתון 💜", b: "אפשר גם להפעיל כתוביות" },
  { img: "/pdf/onboard-9.jpg", title: "הגדלת המסך", text: "ואפשר להגדיל את הסרטון למסך מלא, בלחיצה על הריבוע שבפינה. מומלץ מאוד לצפייה נעימה 💜", b: "להגדיל את הסרטון למסך מלא" },
  { img: "/pdf/onboard-6.jpg", title: "היום מול כל התוכנית", text: "בתוך מסך הסרטונים יש שתי תצוגות: 'היום' - התכנים של היום הנוכחי. 'כל התוכנית' - כל מה שכבר נפתח, מסודר לפי שבוע ויום. שם גם קל למצוא בנפרד את המשימות, האימונים, השיעורים והמועדפים שלך.", b: "מסך הסרטונים" },
  { img: "/pdf/onboard-7.jpg", title: "מעקב ההתקדמות", text: "הפס הקטן שעל כרטיס הסרטונים מראה כמה מהתכנים של היום כבר השלמת. ככל שתתקדמי הוא יתמלא - דרך נחמדה לעקוב אם פספסת משהו 💜" },
  { img: "/pdf/onboard-8.jpg", title: "וזהו", text: "זהו, עכשיו את מכירה את האפליקציה 🌸 ככל שתתקדמי בתוכנית יתווספו עוד דברים, וכשמשהו חדש מתחיל יהיה לך הסבר עליו. אני כאן איתך בכל צעד בדרך. בהצלחה 💜 ענת" },
];

const CATCHUP_SLIDES = [
  { key: "cal", when: "שבוע 1", day: 1, title: "הוספת מזון ופעילות (כפתור +)", text: "בלחיצה על הפלוס את ממלאת מה אכלת ואיזו פעילות גופנית עשית (חוץ מהצעדים). אפשר לספר במילים או בדיבור, לצלם את הארוחה, לסרוק ברקוד, או לחפש מזון ברשימה." },
  { key: "steps", when: "שבוע 1, יום 2", day: 2, title: "טבעת הצעדים", text: "כאן ממלאים את הצעדים היומיים. פותחים את אפליקציית הבריאות בטלפון (Apple Health באייפון, Samsung Health בסמסונג), רואים את מספר הצעדים של היום, ומזינים אותו. עדיף למלא לקראת סוף היום, ותמיד אפשר לעדכן." },
  { key: "tracker", when: "שבוע 1, יום 3", day: 3, title: "המשימות היומיות", text: "ביומן המעקב מסמנים את המשימות היומיות. חלקן מסומנות אוטומטית כשאת ממלאת צעדים וקלוריות, וחלקן ידניות - למשל אימון כוח. כל יום שתסיימי מזכה אותך במדליה 💜" },
  { key: "cabinet", when: "שבוע 1, יום 3", day: 3, title: "ארון ההישגים", text: "בארון ההישגים נאספות המדליות היומיות והגביעים השבועיים שלך. כיף לחזור ולראות כמה התקדמת." },
  { key: "weeklysummary", when: "בסוף שבוע 1", day: 7, title: "הסיכום השבועי", text: "בסוף כל שבוע מחכה לך סיכום שבועי קצר. אם שכחת למלא משהו בימים שעברו, אפשר להשלים ולפתוח שוב את הסיכום - והוא יתעדכן." },
  { key: "stepbaseline", when: "שבוע 2", day: 8, title: "קביעת בסיס הצעדים", text: "בשבוע 2 קובעים את ממוצע הצעדים היומי שלך - נקודת ההתחלה שממנה עולים יחד בהדרגה. אם עוד לא קבעת, יופיע לך באנר במסך היומן. תמיד אפשר לשנות אותה בהמשך." },
  { key: "water", when: "שבוע 3, יום 2", day: 16, title: "טבעת המים", text: "היעד הוא 2 ליטר ביום. בכל לחיצה על הפלוס מוסיפים כוס, ואפשר גם לקבוע את גודל הכוס שלך כדי שהספירה תהיה מדויקת." },
  { key: "protein", when: "שבוע 3, יום 4", day: 18, title: "טבעת החלבון", text: "טבעת החלבון מתעדכנת לבד מתוך המזון שאת מזינה ביומן - אותה את לא ממלאת. כך תמיד רואות כמה חלבון אכלת מול היעד." },
];

// A screenshot framed like a phone, so guide slides read as "this is your screen".
function PhoneShot({ src, max = 270 }) {
  return (
    <div style={{ width: "100%", maxWidth: max, margin: "0 auto 10px", background: "#2C2226", borderRadius: 22, padding: "9px 7px", boxShadow: "0 8px 22px rgba(60,30,40,0.26)" }}>
      <div style={{ height: 4, width: 42, background: "#4A3B40", borderRadius: 99, margin: "0 auto 6px" }} />
      <img src={src} alt="" style={{ width: "100%", aspectRatio: "1 / 1", objectFit: "cover", borderRadius: 14, display: "block", background: C.bg }} />
      <div style={{ height: 4, width: 66, background: "#4A3B40", borderRadius: 99, margin: "7px auto 1px" }} />
    </div>
  );
}

function CatchupModal({ progDay, onClose }) {
  // Part 1: how the app works (with images). Part 2: which features are already open for her.
  const slides = [
    ...CATCHUP_GUIDE.map((g) => ({ ...g, guide: true })),
    ...CATCHUP_SLIDES.filter((s) => progDay >= s.day),
  ];
  const [i, setI] = useState(0);
  const n = slides.length;
  if (!n) return null;
  const s = slides[Math.min(i, n - 1)];
  const last = i >= n - 1;
  return (
    <div style={{ position: "absolute", inset: 0, background: "rgba(58,43,48,0.55)", display: "flex", alignItems: "center", justifyContent: "center", padding: 8, zIndex: 48 }}>
      <div style={{ background: C.panel, borderRadius: 22, width: "100%", maxWidth: 420, maxHeight: "98%", overflow: "hidden", display: "flex", flexDirection: "column", fontFamily: fontStack, boxShadow: "0 16px 48px rgba(0,0,0,0.34)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "8px 16px 2px" }}>
          <span style={{ fontSize: 15, fontWeight: 700, color: C.brandD }}>הדרכה וסקירה קצרה</span>
          <button onClick={onClose} aria-label="סגירה" style={{ border: "none", background: "transparent", cursor: "pointer", color: C.faint }}><X size={22} /></button>
        </div>
        <div style={{ flex: 1, overflowY: "auto", padding: "4px 20px 10px", textAlign: s.guide ? "center" : "right" }}>
          {s.guide && s.img && <PhoneShot src={s.img} max={240} />}
          {!s.guide && <div style={{ fontSize: 13, fontWeight: 700, color: C.brand, marginBottom: 3 }}>{s.when}</div>}
          <div style={{ fontSize: 20, fontWeight: 700, color: C.ink, lineHeight: 1.3, marginBottom: 6 }}>{s.title}</div>
          <p style={{ fontSize: 16.5, color: C.sub, lineHeight: 1.5, margin: 0, whiteSpace: "pre-line" }}>{withBold(s.text, s.b)}</p>
        </div>
        <div style={{ display: "flex", justifyContent: "center", alignItems: "center", gap: 8, padding: "6px 0 2px", fontSize: 13, color: C.faint }}>
          <span style={{ direction: "ltr", unicodeBidi: "isolate" }}>{i + 1} / {n}</span>
        </div>
        <div style={{ display: "flex", gap: 10, padding: "8px 18px max(10px, env(safe-area-inset-bottom))" }}>
          {i > 0 && <button onClick={() => setI(i - 1)} style={{ flex: 1, border: `1.5px solid ${C.brand}`, background: C.panel, color: C.brandD, borderRadius: 12, padding: "12px 0", fontSize: 16, fontWeight: 700, fontFamily: fontStack, cursor: "pointer" }}>הקודם</button>}
          <button onClick={() => (last ? onClose() : setI(i + 1))} style={{ flex: 2, border: "none", background: `linear-gradient(135deg, ${C.brand}, ${C.brandD})`, color: "#fff", borderRadius: 12, padding: "12px 0", fontSize: 16, fontWeight: 700, fontFamily: fontStack, cursor: "pointer" }}>{last ? "סיימתי 💜" : "הבא"}</button>
        </div>
      </div>
    </div>
  );
}

function OnboardingModal({ onClose }) {
  const [i, setI] = useState(0);
  const n = ONBOARD_SLIDES.length;
  const last = i === n - 1;
  const s = ONBOARD_SLIDES[i];
  const touch = useRef(null);
  const onTS = (e) => { touch.current = e.changedTouches[0].clientX; };
  const onTE = (e) => {
    if (touch.current == null) return;
    const dx = e.changedTouches[0].clientX - touch.current; touch.current = null;
    if (Math.abs(dx) < 40) return;
    // RTL: swipe left (dx<0) => next, swipe right (dx>0) => previous
    if (dx < 0 && i < n - 1) setI(i + 1);
    if (dx > 0 && i > 0) setI(i - 1);
  };
  return (
    <div style={{ position: "absolute", inset: 0, background: "rgba(58,43,48,0.55)", display: "flex", alignItems: "center", justifyContent: "center", padding: 8, zIndex: 48 }}>
      <div style={{ background: C.panel, borderRadius: 22, width: "100%", maxWidth: 420, maxHeight: "98%", overflow: "hidden", display: "flex", flexDirection: "column", fontFamily: fontStack, boxShadow: "0 16px 48px rgba(0,0,0,0.34)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "8px 16px 2px" }}>
          <span style={{ fontSize: 15, fontWeight: 700, color: C.brandD }}>הדרכה ראשונית</span>
          <button onClick={onClose} aria-label="סגירה" style={{ border: "none", background: "transparent", cursor: "pointer", color: C.faint }}><X size={22} /></button>
        </div>
        <div onTouchStart={onTS} onTouchEnd={onTE} style={{ flex: 1, overflowY: "auto", padding: "4px 20px 10px", textAlign: "center" }}>
          <PhoneShot src={s.img} max={240} />
          <p style={{ fontSize: 16.5, color: C.ink, lineHeight: 1.5, margin: 0, whiteSpace: "pre-line" }}>{withBold(s.text, s.b)}</p>
        </div>
        <div style={{ display: "flex", justifyContent: "center", gap: 7, padding: "4px 0 2px" }}>
          {ONBOARD_SLIDES.map((_, k) => (
            <span key={k} onClick={() => setI(k)} style={{ width: k === i ? 22 : 8, height: 8, borderRadius: 999, background: k === i ? C.brand : C.line, cursor: "pointer", transition: "width .2s, background .2s" }} />
          ))}
        </div>
        <div style={{ display: "flex", gap: 10, padding: "8px 18px max(10px, env(safe-area-inset-bottom))" }}>
          {i > 0 && <button onClick={() => setI(i - 1)} style={{ flex: 1, border: `1.5px solid ${C.brand}`, background: C.panel, color: C.brandD, borderRadius: 12, padding: "12px 0", fontSize: 16, fontWeight: 700, fontFamily: fontStack, cursor: "pointer" }}>הקודם</button>}
          <button onClick={() => (last ? onClose() : setI(i + 1))} style={{ flex: 2, border: "none", background: `linear-gradient(135deg, ${C.brand}, ${C.brandD})`, color: "#fff", borderRadius: 12, padding: "12px 0", fontSize: 16, fontWeight: 700, fontFamily: fontStack, cursor: "pointer" }}>{last ? "מתחילות! 💜" : "הבא"}</button>
        </div>
      </div>
    </div>
  );
}

function IntroOverlay({ onClose, name }) {
  return (
    <div style={{ position: "absolute", inset: 0, background: "rgba(58,43,48,0.5)", display: "flex", alignItems: "center", justifyContent: "center", padding: 22, zIndex: 40 }}>
      <div style={{ background: C.panel, borderRadius: 18, padding: 20, fontFamily: fontStack }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}><Sparkles size={20} color={C.brand} /><span style={{ fontSize: 21, fontWeight: 600, color: C.ink }}>אפליקציית MyPrime · v{VERSION}</span></div>
        <p style={{ fontSize: 16, color: C.ink, lineHeight: 1.7, margin: "0 0 12px" }}>שלום {name ? name + " " : ""}🙂 זו גרסת בטה להתנסות.</p>
        <p style={{ fontSize: 16, color: C.ink, lineHeight: 1.7, margin: "0 0 16px" }}>ייתכן ויתבצעו עדכוני גרסה לאפליקציה, ומומלץ לרענן מדי פעם כדי שתהיה לך הגרסה המעודכנת ביותר. באנדרואיד אפשר למשוך את המסך למטה, ובאייפון צריך לסגור את האפליקציה לגמרי ולפתוח שוב (משיכה למטה לא עובדת באייפון).</p>
        <div style={{ background: C.brandBg, border: `1px solid ${C.brand}`, borderRadius: 12, padding: "11px 13px", margin: "0 0 16px", fontSize: 15, color: C.brandD, fontWeight: 600, lineHeight: 1.6, display: "flex", alignItems: "flex-start", gap: 8 }}>
          <MessageCircle size={20} style={{ flexShrink: 0, marginTop: 1 }} />
          <span>זו גרסת בטה - נשמח מאוד לקבל כל הערה לתיקון! בכל מקום באפליקציה את יכולה להשאיר הערה בלחיצה על כפתור הבועה <MessageCircle size={15} style={{ display: "inline", verticalAlign: "-2px" }} /> בצד שמאל, ואנחנו נקבל את ההערות ונטפל בהן בהקדם האפשרי.</span>
        </div>
        <Btn onClick={onClose}>הבנתי, בואי נתחיל</Btn>
      </div>
    </div>
  );
}

function NotesFab({ notes, setNotes, screen, userName, email, phone, replies, onReadReply, aboveBar = false }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [copied, setCopied] = useState(false);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const add = () => { if (!text.trim()) return; setNotes((n) => [...n, { text: text.trim(), screen, t: new Date().toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" }) }]); setText(""); };
  // Acknowledging the last answer, with nothing of her own waiting to be sent, closes the
  // bubble: leaving it open on an empty form reads as if the tap did nothing.
  const ackReply = (id) => {
    onReadReply && onReadReply(id);
    if ((replies || []).length <= 1 && !notes.length) setTimeout(() => setOpen(false), 250);
  };
  const copyAll = () => { try { navigator.clipboard.writeText(notes.map((n) => `• [${n.screen}] ${n.text}`).join("\n")); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch (e) {} };
  const sendFeedback = async () => {
    if (!notes.length || sending) return;
    setSending(true);
    let device = ""; try { device = localStorage.getItem("myprime_device_id") || ""; } catch (e) {}
    try {
      await fetch(FEEDBACK_URL, {
        method: "POST", mode: "no-cors", headers: { "Content-Type": "text/plain;charset=utf-8" },
        // Name, email and phone travel together inside `name`, which is a column the Apps
        // Script behind the sheet already writes. Everything arrives ready, with no formula
        // in the sheet at all - and that matters: the lookup formula tried first was an
        // ARRAYFORMULA over a whole column, which pushed the sheet's last row past 1000, so
        // the script kept appending far below the visible rows. The row was written every
        // time; nobody could see it. Nothing here may ever depend on a formula again.
        body: JSON.stringify({ device, name: [userName || "", email || "", phone || ""].filter(Boolean).join(" · "), version: VERSION, ts: new Date().toISOString(), notes: notes.map((n) => ({ screen: n.screen, text: n.text, t: n.t })) }),
      });
      // The sheet stays the record. This second copy is filed under her address so the
      // office screen can answer her inside the app, and it rides the endpoint that already
      // runs on every load rather than becoming a thirteenth serverless function.
      if (email) {
        notes.forEach((n) => {
          fetch("/api/usage", {
            method: "POST", headers: { "content-type": "application/json" },
            body: JSON.stringify({ email, note: { screen: n.screen, text: n.text } }),
          }).catch(() => {});
        });
      }
      setNotes([]);
      setSent(true);
      // The bubble closes on its own: leaving it open on an empty form reads as if nothing
      // happened. Long enough to read the line, short enough not to feel stuck.
      setTimeout(() => { setSent(false); setOpen(false); }, 1700);
    } catch (e) { alert("השליחה נכשלה - בדקי חיבור לאינטרנט ונסי שוב."); }
    finally { setSending(false); }
  };
  return (
    <>
      {/* v8.61: מעל הסרגל התחתון, בפינה מעל "פרופיל". בגובה 420 היא ישבה באמצע המסך
          ועל כרטיסי היעד בפרופיל, שם אין גלילה ואי אפשר להזיז אותה. בהרשמה אין סרגל,
          ולכן שם היא נשארת במקום הישן ולא יורדת על כפתורי "המשך". */}
      <button data-tut="notesfab" onClick={() => setOpen(true)} style={{ position: "absolute", bottom: aboveBar ? "calc(84px + env(safe-area-inset-bottom, 0px))" : 420, insetInlineEnd: 14, width: 40, height: 40, borderRadius: "50%", background: C.panel, color: C.brand, border: `1px solid ${C.line}`, boxShadow: "0 2px 8px rgba(168,66,92,0.2)", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 13 }}>
        <MessageCircle size={20} />
        {(notes.length + (replies || []).length) > 0 && (
          <span style={{
            position: "absolute", top: -3, insetInlineEnd: -3, color: "#fff", fontSize: 13, fontWeight: 700,
            minWidth: 20, height: 20, borderRadius: 10, display: "flex", alignItems: "center", justifyContent: "center", padding: "0 5px",
            // ירוק, ולא עוד גוון של ורוד: התראה שנצבעת בצבע המותג נבלעת בו. הטבעת הלבנה
            // מפרידה אותה מהבועה שמתחתיה כדי שהיא תיתפס במבט אחד.
            background: (replies || []).length ? "#16a34a" : C.ink,
            boxShadow: (replies || []).length ? "0 0 0 2.5px #fff, 0 2px 6px rgba(22,163,74,.45)" : "0 0 0 2px #fff",
          }}>{notes.length + (replies || []).length}</span>
        )}
      </button>
      {open && (
        <div style={{ position: "absolute", inset: 0, background: "rgba(58,43,48,0.4)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16, zIndex: 45 }} onClick={() => setOpen(false)}>
          <div onClick={(e) => e.stopPropagation()} style={{ background: C.panel, width: "100%", maxWidth: 460, maxHeight: "82%", borderRadius: 20, padding: "20px 22px 24px", overflowY: "auto", fontFamily: fontStack, border: `2.5px solid ${C.brand}`, boxShadow: "0 14px 44px rgba(0,0,0,0.34)", boxSizing: "border-box" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
              <span style={{ fontSize: 20, fontWeight: 600, color: C.ink }}>הערות לאפליקציה</span>
              <button onClick={() => setOpen(false)} style={{ border: "none", background: "transparent", cursor: "pointer", color: C.faint }}><X size={20} /></button>
            </div>
            {(replies || []).map((r) => (
              <div key={r.id} style={{ background: C.brandBg, border: `1px solid ${C.brand}`, borderRadius: 14, padding: "13px 15px", marginBottom: 12 }}>
                <div style={{ fontSize: 15, fontWeight: 700, color: C.brand, marginBottom: 6 }}>תשובה מהצוות 💜</div>
                <div style={{ fontSize: 16, color: C.ink, lineHeight: 1.6, whiteSpace: "pre-wrap" }}>{r.text}</div>
                <div style={{ marginTop: 11 }}><Btn onClick={() => ackReply(r.id)}>תודה, הבנתי</Btn></div>
              </div>
            ))}
            <div style={{ fontSize: 13.5, color: C.sub, lineHeight: 1.6, marginBottom: 12 }}>כל הערה תעזור לנו לשפר 💜 ואם תרצי שנחזור אלייך, אנא הוסיפי בהודעה את מספר הטלפון שלך</div>
            <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder={`הערה על מסך "${screen}"…`} rows={4} style={{ width: "100%", border: `1px solid ${C.line}`, borderRadius: 10, padding: 10, fontSize: 16, fontFamily: fontStack, color: C.ink, outline: "none", resize: "none", marginBottom: 8, boxSizing: "border-box" }} />
            <Btn onClick={add}>הוסיפי הערה</Btn>
            {sent && (
              <div style={{ marginTop: 12, background: C.brandBg, border: `1px solid ${C.brand}`, borderRadius: 12, padding: "12px 14px", fontSize: 16, fontWeight: 600, color: C.brand, textAlign: "center" }}>
                קיבלנו, תודה 💜
              </div>
            )}
            {notes.length > 0 && (
              <div style={{ marginTop: 14 }}>
                {notes.map((n, i) => (
                  <div key={i} style={{ borderTop: `1px solid ${C.line}`, padding: "9px 0", display: "flex", gap: 8, alignItems: "flex-start" }}>
                    <span style={{ flex: 1, fontSize: 16, color: C.ink }}>{n.text}<div style={{ fontSize: 13, color: C.faint, marginTop: 2 }}>{n.screen} · {n.t}</div></span>
                    <button onClick={() => setNotes((arr) => arr.filter((_, j) => j !== i))} style={{ border: "none", background: "transparent", cursor: "pointer", color: C.faint }}><Trash2 size={14} /></button>
                  </div>
                ))}
                <div style={{ marginTop: 12, display: "flex", flexDirection: "column", gap: 8 }}>
                  {FEEDBACK_URL && <Btn onClick={sendFeedback} disabled={sending}><Send size={14} style={{ verticalAlign: -2, marginLeft: 4 }} /> {sending ? "שולחת…" : "שלחי משוב לצוות MyPrime"}</Btn>}
                  <Btn variant="ghost" onClick={copyAll}><Copy size={14} style={{ verticalAlign: -2, marginLeft: 4 }} /> {copied ? "הועתק!" : "העתיקי הכל"}</Btn>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}

/* ============================================================
   ADD / EDIT MODAL
   ============================================================ */
// The chat is thrown away with the window it lives in, so leaving it by mistake, even for
// a second, meant starting the whole conversation over. Reported by a participant. The last
// conversation is kept here for as long as the app stays open, and cleared the moment she
// actually adds the food to the diary, which is when it is finished. A reload clears it too,
// so nothing outlives the session and nothing is written to storage.
const AI_OPENING = () => ([{ role: "assistant", text: "היי! ספרי לי מה אכלת ואעזור להעריך את הקלוריות 😋\nכדי שאוכל לדייק כבר מההתחלה, נסי לפרט כמה שיותר: איך האוכל הוכן (מטוגן / אפוי / מבושל / על הגריל), אם הוספת שמן / חמאה / רוטב, מה שתית, וכמות משוערת (גרמים, כוסות או כפות).\nככל שתפרטי יותר, ההערכה תהיה מדויקת יותר. אפשר לדבר או לכתוב." }]);
let aiSession = null;
// מה שהיא רואה כשהמיקרופון נכשל, לפי השגיאה של הדפדפן. קול המערכת, הנוסח אושר
// ב-v8.34. "aborted" הוא עצירה שלה ואינו תקלה.
const MIC_ERR_TEXT = {
  blocked: "המיקרופון חסום.",
  nospeech: "לא נשמע דיבור. אפשר לנסות שוב.",
  other: "זיהוי הדיבור לא עבד הפעם. אפשר לנסות שוב, או להקליד.",
  unsupported: "זיהוי דיבור לא נתמך בדפדפן הזה.",
};
function micErrKind(err) {
  if (err === "aborted") return null;
  if (err === "not-allowed" || err === "service-not-allowed" || err === "audio-capture") return "blocked";
  if (err === "no-speech") return "nospeech";
  return "other";
}
function AddModal({ state, close, commit, removeAndClose, favorites, recents, onDeleteFavorite, onDeleteRecent, onUndoEntry, onTourEvent, startDate, backRef }) {
  const [step, setStep] = useState(state.editEntry ? "qty" : state.kind === "ai" ? "ai" : (state.preMeal ? "list" : "method"));
  const kbOpen = useTyping();
  const [meal, setMeal] = useState(state.editEntry?.meal || state.preMeal || (() => { const h = new Date().getHours(); return h < 11 ? "בוקר" : h < 16 ? "צהריים" : h < 21 ? "ערב" : "נשנושים"; })());
  const [food, setFood] = useState(state.editEntry ? (FOODS.find((f) => f.name === state.editEntry.name) || foodFromEntry(state.editEntry)) : null);
  const [grams, setGrams] = useState(state.editEntry?.g || 100);
  const [query, setQuery] = useState("");
  const [dbResults, setDbResults] = useState([]);
  const [catResults, setCatResults] = useState([]);
  const [dbSource, setDbSource] = useState("il");
  const [searching, setSearching] = useState(false);
  const [qUnit, setQUnit] = useState(null); // feature: quantity unit x count (null = base grams)
  const [addedKeys, setAddedKeys] = useState([]); // feature: multi-add from favorites
  // שני דברים שנשים פספסו, ורון ראה את שניהם חוזרים: הכמות שנשארה על ברירת
  // המחדל של המאגר, ויציאה מהחלון בלי שהמזון נוסף בכלל.
  // qtyTouched: האם נגעה בכמות מאז שנכנסה למסך הזה, בכל דרך שהיא - צ׳יפ של מידה,
  // פלוס, מינוס או הקלדה. דגל ולא השוואת מספרים, כי מי ששינתה ל-150 וחזרה ל-100
  // כן בחרה את הכמות.
  const [qtyTouched, setQtyTouched] = useState(false);
  // מה שהיא הקלידה בשדה, כמחרוזת, כדי שהשדה יוכל להיות ריק. בלי זה כל תו שנמחק
  // נכתב מיד בחזרה כ-1: ההקשה על המספר מסמנת את כל הספרות, מקש מחיקה אחד מוחק
  // את כולן, והרצפה של 1 הפכה 118 ג׳ ל-1 ג׳ באותה שנייה - **ועוד סימנה שהיא
  // "נגעה בכמות", ולכן החלונית שתקה בדיוק ברגע שהמספר הכי שגוי.** רון תפס את זה
  // בבננה. null פירושו להציג את המספר האמיתי.
  const [qtyText, setQtyText] = useState(null);
  const [reachedQty, setReachedQty] = useState(false);
  const [qtyWarn, setQtyWarn] = useState(false);
  const [exitWarn, setExitWarn] = useState(false);
  // האם אישור היציאה ימשיך את החזרה שנקטעה (שכבה אחת אחורה) או יסגור את החלון.
  const [exitGoBack, setExitGoBack] = useState(false);
  // איזו משתי ההודעות מוצגת: זו של מזון שנבחר, או זו של שיחת ה-AI.
  const [exitAi, setExitAi] = useState(false);
  // כל חלונית שואלת פעם אחת בלבד. רון: "אם בלי לשנות שלא תקפוץ ההתראה כל הזמן,
  // תכניס אותה ללופ ותעצבן אותה." תפקידן להסב את תשומת ליבה פעם אחת, לא לנדנד:
  // מרגע שנשאלה, ההחלטה שלה. הראשון מתאפס בכל מזון חדש, כי זו שאלה אחרת.
  const [qtyAsked, setQtyAsked] = useState(false);
  const [exitAsked, setExitAsked] = useState(false);
  const [addedMap, setAddedMap] = useState({}); // favId -> created journal entry id (for undo)
  const [histTab, setHistTab] = useState("fav"); // "fav" | "recent" (favorites is the default)
  const [histQ, setHistQ] = useState(""); // חיפוש בתוך האחרונים והמועדפים, חוצה את שתי הלשוניות
  const [delTarget, setDelTarget] = useState(null); // { item, list } pending delete confirmation
  const [aiAsOne, setAiAsOne] = useState(true); const [aiOneName, setAiOneName] = useState(""); // feature: combine AI components into one product (default = one product, recommended)
  const [mName, setMName] = useState(""); const [mBrand, setMBrand] = useState(""); const [mAmount, setMAmount] = useState(""); const [mUnit, setMUnit] = useState("g");
  const [mKcal, setMKcal] = useState(""); const [mProt, setMProt] = useState(""); const [mFat, setMFat] = useState(""); const [mCarb, setMCarb] = useState("");
  // המספרים שהיא מחזיקה ביד הם או מהתווית, שהיא תמיד ל-100 גרם, או של המנה עצמה,
  // כמו שהיא מקבלת ממנוע AI חיצוני. השדות זהים ורק החישוב משתנה, ולכן זה מתג ולא מסך.
  const [mWhole, setMWhole] = useState(false);
  const mInput = { width: "100%", boxSizing: "border-box", border: `1px solid ${C.line}`, borderRadius: 10, padding: "10px 12px", fontSize: 16, fontFamily: fontStack, color: C.ink, outline: "none", background: C.panel };
  const mLbl = { display: "block", fontSize: 13, color: C.sub, marginBottom: 4 };
  const saveManual = () => {
    if (labelSaved) return; // the thank-you is showing and the entry is already on its way
    // במצב "ל-100 גרם": אחוז השומן של מוצר חלב והיצרן נכנסים לשם, ביומן ובחיפוש כאחד. v7.51
    const name = mWhole ? mName.trim() : labelName(mName, mBrand, mFat);
    // בערכים של מנה שלמה המשקל אינו נתון שיש לה, ולכן הוא לא נדרש ואינו משפיע על החישוב.
    const amount = Math.round(Number(mAmount) || 0) || (mWhole ? 1 : 0);
    if (!name || amount <= 0) return;
    const k = mWhole ? 1 : amount / 100;
    const n = { kcal: Math.round((Number(mKcal) || 0) * k), p: Math.round((Number(mProt) || 0) * k), f: Math.round((Number(mFat) || 0) * k), c: Math.round((Number(mCarb) || 0) * k) };
    // Typed off a package she scanned: file it against the barcode too, so the next time
    // she meets this product it is simply right, and so a second woman can confirm it.
    const entry = { meal, name, g: amount, unit: mUnit, source: "manual", ...n };
    // ערכים של מנה שלמה מתארים את הצלחת שלה ולא את המוצר, ולכן הם לעולם לא נכנסים
    // למאגר המשותף. תווית היא ל-100 גרם, וזה מה שאפשר לשתף.
    if (scannedCode && !mWhole) {
      catalogBarcodePut(scannedCode, name, { kcal: Number(mKcal) || 0, p: Number(mProt) || 0, f: Number(mFat) || 0, c: Number(mCarb) || 0 }, mUnit);
      // Still one tap: show the thank-you, then let the sheet close on its own. Committing
      // straight away closes the sheet and she would never see that it was saved.
      setLabelSaved(true);
      setTimeout(() => commit(entry), 1200);
      return;
    }
    // בלי ברקוד, ובמצב "ל-100 גרם" בלבד: גם זה ערך מתווית. v7.50
    if (!mWhole) catalogLabelPut(name, { kcal: Number(mKcal) || 0, p: Number(mProt) || 0, f: Number(mFat) || 0, c: Number(mCarb) || 0 }, mUnit);
    commit(entry);
  };

  // Two-stage search. Stage A (fast, cheap): our catalog + the Israeli national
  // DB. Stage B (expensive: Open Food Facts, then AI-translate + USDA) runs only
  // after the user has PAUSED typing and only from 3 chars, so partial prefixes
  // no longer burn AI calls or flash "לא נמצאו". A run id guards against
  // out-of-order responses (an older slower query can never overwrite a newer one).
  const searchRunRef = useRef(0);
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2 || step !== "list") { searchRunRef.current++; setDbResults([]); setCatResults([]); setSearching(false); return; }
    const run = ++searchRunRef.current;
    const alive = () => run === searchRunRef.current;
    setSearching(true);
    let ilFound = false, fbSet = false, catFound = false;
    const tA = setTimeout(async () => {
      catalogSearch(q).then((cat) => { catFound = (cat || []).length > 0; if (alive()) setCatResults(cat || []); }).catch(() => { if (alive()) setCatResults([]); });
      try {
        const items = await searchIsraeliDB(q);
        if (!alive()) return;
        if (items.length) { ilFound = true; setDbResults(items); setDbSource("il"); setSearching(false); }
        else if (!fbSet) setDbResults([]);
      } catch (e) { if (alive() && !fbSet) setDbResults([]); }
    }, 350);
    const tB = setTimeout(async () => {
      if (!alive() || ilFound) return;
      if (q.length < 3) { setSearching(false); return; }
      try {
        let items = await searchOpenFoodFacts(q); let src = "off";
        // התרגום לאנגלית הוא קריאה לבינה. כשהמאגר שלנו כבר מצא לה את המזון, היא מיותרת. v7.48
        if (!items.length && alive() && !catFound) { const en = await translateFoodToEnglish(q); if (en && alive()) { items = await searchUSDA(en); src = "usda"; } }
        if (!alive() || ilFound) return;
        fbSet = items.length > 0;
        setDbResults(items); setDbSource(src);
      } catch (e) { if (alive() && !ilFound) setDbResults([]); }
      finally { if (alive() && !ilFound) setSearching(false); }
    }, 1200);
    return () => { clearTimeout(tA); clearTimeout(tB); };
  }, [query, step]);
  const fileRef = useRef(null);
  const [photoState, setPhotoState] = useState("capture");
  const [photoResult, setPhotoResult] = useState(null);
  const onPhoto = (e) => {
    const input = e.target;
    const file = input.files && input.files[0];
    // **השדה מתאפס אחרי כל בחירה**, אחרת בחירה חוזרת של אותה תמונה אינה מפעילה כלום. v8.38.
    try { input.value = ""; } catch (err) {}
    // בלי קובץ בכלל לא אומרים דבר: כך נראה גם ביטול של הבחירה, ואין דרך להבדיל ביניהם.
    if (!file) return;
    const unread = () => { setStep("ai"); setAiMsgs((m) => [...m, { role: "assistant", text: PHOTO_UNREAD_MSG }]); };
    if (!file.size) { unread(); return; }
    downscaleImage(file, 1024, 0.82)
      .then(({ base64, mediaType }) => sendAiImage(base64, mediaType))
      .catch(() => {
        const reader = new FileReader();
        reader.onload = () => {
          const b64 = String(reader.result || "").split(",")[1];
          if (!b64) { unread(); return; }
          sendAiImage(b64, file.type || "image/jpeg");
        };
        reader.onerror = unread;
        reader.readAsDataURL(file);
      });
  };
  const [aiMsgs, setAiMsgs] = useState(() => (aiSession && aiSession.msgs) || AI_OPENING());
  const [aiApi, setAiApi] = useState([]);
  const [aiInput, setAiInput] = useState("");
  const [aiLoading, setAiLoading] = useState(false);
  const [aiDoneItems, setAiDoneItems] = useState(() => (aiSession && aiSession.doneItems) || null);
  const [reconciling, setReconciling] = useState(false);
  const finishItems = (items) => {
    setReconciling(true);
    setAiDoneItems(null);
    setAiAsOne(true); setAiOneName("");
    const fallback = (items || []).map((it) => ({ ...it, source: "estimated" }));
    // Never let a slow or unresponsive food DB hang the spinner: if reconciliation does
    // not finish within the time limit, fall back to the AI estimate and show the card.
    const TIMED_OUT = Symbol("recon-timeout");
    const timeout = new Promise((resolve) => setTimeout(() => resolve(TIMED_OUT), 7000));
    Promise.race([reconcileWithDb(items), timeout])
      .then((enriched) => {
        if (enriched === TIMED_OUT) { setAiDoneItems(fallback); return; }
        setAiDoneItems(enriched);
        // Keep the chat bubble and the saved card in sync: if reconciliation changed
        // the calorie total from the AI's own estimate, tell her the final number that
        // was actually logged, so the two never contradict each other on screen.
        const aiTot = (items || []).reduce((s, it) => s + (Number(it.kcal) || 0), 0);
        const dbTot = (enriched || []).reduce((s, it) => s + (Number(it.kcal) || 0), 0);
        if (Math.abs(dbTot - aiTot) >= 3) {
          setAiMsgs((m) => [...m, { role: "assistant", text: `עדכנתי את הקלוריות לפי המאגר: סה״כ ${dbTot} קק״ל 💜` }]);
        }
      })
      .catch(() => setAiDoneItems(fallback))
      .finally(() => setReconciling(false));
  };
  const recRef = useRef(null);
  const [aiListening, setAiListening] = useState(false);
  // למה המיקרופון לא עבד, כדי לומר לה במקום כפתור שלא עושה כלום. v8.34.
  // "blocked" · "nospeech" · "other" · "unsupported", ו-null כשאין מה לומר.
  const [aiMicErr, setAiMicErr] = useState(null);
  const [micHelp, setMicHelp] = useState(false);
  const aiInputRef = useRef(null);
  const aiEndRef = useRef(null);
  useEffect(() => { const el = aiInputRef.current; if (el) { el.style.height = "auto"; el.style.height = Math.min(el.scrollHeight, 96) + "px"; } }, [aiInput, step]);
  useEffect(() => { aiEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [aiMsgs, aiLoading, aiDoneItems]);
  // Remember the conversation for as long as the app is open, so closing the window by
  // mistake does not throw it away.
  useEffect(() => { if (step === "ai") aiSession = { msgs: aiMsgs, doneItems: aiDoneItems }; }, [step, aiMsgs, aiDoneItems]);
  const sendAi = async (textArg) => {
    const text = (textArg != null ? textArg : aiInput).trim();
    if (!text || aiLoading) return;
    setAiInput("");
    setAiMsgs((m) => [...m, { role: "user", text }]);
    const apiMsgs = [...aiApi, { role: "user", content: text }];
    setAiLoading(true);
    try {
      const r = await aiNutritionChat(apiMsgs);
      setAiApi([...apiMsgs, { role: "assistant", content: r.raw }]);
      setAiMsgs((m) => [...m, { role: "assistant", text: r.reply }]);
      if (r.done && r.items.length) finishItems(r.items);
    } catch (e) {
      setAiMsgs((m) => [...m, { role: "assistant", text: "לא הצלחתי לנתח את זה כרגע. זו תקלה זמנית ולא מכסה. אפשר לנסות שוב, או להוסיף דרך חיפוש." }]);
    } finally { setAiLoading(false); }
  };
  const sendAiImage = async (base64, mediaType) => {
    if (aiLoading) return;
    // Meal photos are available only during the 10-week program (days 1-70), or to a woman on
    // the monthly subscription. After that: text only.
    if (photoEnded(startDate)) {
      setStep("ai");
      setAiMsgs((m) => [...m, { role: "assistant", text: PHOTO_END_MSG }]);
      return;
    }
    setStep("ai");
    setAiMsgs((m) => [...m, { role: "user", text: "📷 תמונת הארוחה", img: `data:${mediaType};base64,${base64}` }]);
    const apiMsgs = [...aiApi, { role: "user", content: [
      { type: "image", source: { type: "base64", media_type: mediaType, data: base64 } },
      { type: "text", text: "זוהי תמונת הארוחה שלי. זהי מה יש בה ועזרי לי להעריך כמויות וערכים. אם זו אריזת מוצר עם תווית ערכים תזונתיים - קראי את הערכים מהתווית במקום לנחש." },
    ] }];
    setAiLoading(true);
    try {
      const r = await aiNutritionChat(apiMsgs);
      setAiApi([...apiMsgs, { role: "assistant", content: r.raw }]);
      setAiMsgs((m) => [...m, { role: "assistant", text: r.reply }]);
      if (r.done && r.items.length) finishItems(r.items);
      // Gentle nudges only on a real (non-limited) photo analysis, and only inside the
      // programme: after day 70 the one photographing is on the monthly subscription, whose
      // cap is 30 a month and not the 70 this message speaks of. v8.10.
      if (!r.limited && programDayNumber(startDate, TODAY) <= 70) {
        const todayN = bumpPhotosToday();
        let nudge = todayN === 3;
        if (r.photoCount && r.photoCount >= 35 && !photoHeadsup35Seen()) { nudge = true; markPhotoHeadsup35(); }
        if (nudge) setAiMsgs((m) => [...m, { role: "assistant", text: PHOTO_HEADSUP_MSG }]);
      }
    } catch (e) {
      setAiMsgs((m) => [...m, { role: "assistant", text: "לא הצלחתי לנתח את התמונה כרגע. זו תקלה זמנית ולא מכסה, והתמונה לא נגרעה לך. אפשר לנסות שוב, או לתאר לי בכתב מה היה בצלחת." }]);
    } finally { setAiLoading(false); }
  };
  const startMic = () => {
    if (aiListening && recRef.current) { recRef.current.stop(); return; }
    setAiMicErr(null);
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { setAiMicErr("unsupported"); return; }
    const rec = new SR();
    rec.lang = "he-IL";
    rec.interimResults = true;   // מציג טקסט תוך כדי דיבור
    rec.continuous = false;
    rec.maxAlternatives = 1;
    rec.onstart = () => setAiListening(true);
    rec.onresult = (e) => {
      let t = "";
      for (let i = 0; i < e.results.length; i++) t += e.results[i][0].transcript;
      setAiInput(t);
    };
    rec.onerror = (e) => { setAiListening(false); setAiMicErr(micErrKind(e && e.error)); };
    rec.onend = () => setAiListening(false);
    try { rec.start(); recRef.current = rec; } catch (e) { setAiListening(false); setAiMicErr("other"); }
  };
  const [qtyOrigin, setQtyOrigin] = useState("list");
  const pickFood = (f, g) => { setQtyTouched(false); setQtyText(null); setQtyAsked(false); setReachedQty(true); setQtyOrigin(step === "history" ? "history" : "list"); setQUnit((f.combo || f.servingDefault) ? (f.measures.find((m) => m.label === "מנה" || (f.pieceUnit && m.label === f.pieceUnit)) || null) : null); setFood(f); setGrams(g ?? f.measures[f.def].g); setStep("qty"); };
  const servingFields = (f, g) => {
    if (!f.combo) return {};
    const sm = f.measures.find((m) => m.label === "מנה" || (f.pieceUnit && m.label === f.pieceUnit));
    if (!sm) return {};
    if (f.pieceUnit) return { servingG: sm.g, unit: "serving", servings: Math.max(1, Math.round(g / (sm.g || 1))), pieceUnit: f.pieceUnit };
    return { servingG: sm.g };
  };
  const videoRef = useRef(null);
  const scanControlsRef = useRef(null);
  const [scanState, setScanState] = useState("idle");
  const [manualCode, setManualCode] = useState("");
  // The barcode she just scanned. Kept so the manual screen and the correction can use it
  // without ever asking her to type it: the phone already read it.
  const [scannedCode, setScannedCode] = useState("");
  const [labelSaved, setLabelSaved] = useState(false);
  // הגיעה למסך ההזנה הידנית דרך "הערכים לא נכונים", ולא מתפריט הוספת המזון.
  // זה קובע שני דברים בלבד: את הכותרת, וששורת "חזרה" מחזירה אותה למסך הכמות שממנו
  // באה ולא לתפריט, שהוא כמה מסכים אחורה ממה שביקשה.
  const [labelFix, setLabelFix] = useState(false);
  const stopScan = () => { try { scanControlsRef.current && scanControlsRef.current(); } catch (e) {} scanControlsRef.current = null; };
  const lookupBarcode = async (code) => {
    setScanState("looking");
    setScannedCode(String(code));
    // Ours first. A product corrected off the Israeli package is more trustworthy than the
    // global database, and it costs nothing to ask.
    try {
      const own = await catalogBarcodeGet(code);
      if (own && own.per100 && own.per100.kcal > 0) {
        const ml = own.unit === "ml";
        const food = { id: "bc_" + code, name: own.name, per100: own.per100, unit: ml ? "ml" : "g", measures: measuresForUnit(ml ? "ml" : "g"), def: 0 };
        pickFood(food, 100);
        return;
      }
    } catch (e) { /* fall through to the global database */ }
    try {
      const r = await fetch(`https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=product_name,product_name_he,generic_name,generic_name_he,brands,nutriments,serving_size,serving_quantity`);
      const d = await r.json();
      if (d.status !== 1 || !d.product) { setScanState("notfound"); return; }
      const p = d.product, n = p.nutriments || {};
      const name = (p.product_name_he || p.generic_name_he || p.product_name || p.generic_name || p.brands || "מוצר").trim();
      const per100 = { kcal: per100Round(n["energy-kcal_100g"]), p: per100Round(n.proteins_100g), f: per100Round(n.fat_100g), c: per100Round(n.carbohydrates_100g) };
      // Reject clearly-broken external data (e.g. protein entered per-package into the
      // per-100g field) instead of logging a wrong number. She is sent to the label
      // photo / manual entry instead.
      if (!nutritionPlausible(per100)) { setScanState("baddata"); return; }
      // Package serving size (e.g. a 200g cup) - the amount most women actually eat.
      // Offer it as "מנה" and default to it; fall back to 100 g when OFF has no serving.
      let servG = Number(p.serving_quantity) || 0;
      if (!servG && p.serving_size) { const mm = String(p.serving_size).match(/([\d.]+)/); if (mm) servG = parseFloat(mm[1]); }
      servG = Math.round(servG || 0);
      const measures = servG > 0
        ? [{ label: "מנה", g: servG }, { label: "100 ג׳", g: 100 }, { label: "כף", g: 15 }, { label: "כפית", g: 5 }]
        : [{ label: "100 ג׳", g: 100 }, { label: "כף", g: 15 }, { label: "כפית", g: 5 }];
      const food = { id: "bc_" + code, name, per100, measures, def: 0, servingDefault: servG > 0 };
      pickFood(food, servG > 0 ? servG : 100);
    } catch (e) { setScanState("error"); }
  };
  const startScan = () => setScanState("scanning");
  useEffect(() => {
    if (scanState !== "scanning") return;
    let cancelled = false, raf = null, stream = null, zx = null;
    const cleanup = () => {
      cancelled = true;
      if (raf) cancelAnimationFrame(raf);
      try { zx && zx.stop(); } catch (e) {}
      try { stream && stream.getTracks().forEach((t) => t.stop()); } catch (e) {}
      try { if (videoRef.current) videoRef.current.srcObject = null; } catch (e) {}
    };
    const onCode = (code) => { if (cancelled || !code) return; cleanup(); lookupBarcode(String(code)); };
    (async () => {
      try {
        const video = videoRef.current;
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
        if (cancelled) { cleanup(); return; }
        video.srcObject = stream;
        await video.play().catch(() => {});
        try { await stream.getVideoTracks()[0].applyConstraints({ advanced: [{ focusMode: "continuous" }] }); } catch (e) {}

        // Engine 1: native BarcodeDetector - only if actually supported. Some devices
        // expose the class but support no formats, so verify via getSupportedFormats.
        let nativeOk = false;
        if ("BarcodeDetector" in window) {
          try { const f = await window.BarcodeDetector.getSupportedFormats(); nativeOk = Array.isArray(f) && f.length > 0; } catch (e) { nativeOk = false; }
        }
        if (nativeOk) {
          let det;
          try { det = new window.BarcodeDetector({ formats: ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "itf"] }); }
          catch (e) { det = new window.BarcodeDetector(); }
          const tick = async () => {
            if (cancelled) return;
            try { const codes = await det.detect(video); if (codes && codes.length) return onCode(codes[0].rawValue); } catch (e) {}
            raf = requestAnimationFrame(tick);
          };
          raf = requestAnimationFrame(tick);
        }
        // Engine 2: ZXing on the SAME video element, in parallel - covers devices where
        // BarcodeDetector is missing or broken. First engine to read a code wins.
        try {
          const hints = new Map();
          hints.set(DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.UPC_A, BarcodeFormat.UPC_E, BarcodeFormat.CODE_128, BarcodeFormat.ITF]);
          hints.set(DecodeHintType.TRY_HARDER, true);
          const reader = new BrowserMultiFormatReader(hints);
          zx = await reader.decodeFromVideoElement(video, (result) => { if (result) onCode(result.getText()); });
          if (cancelled) { try { zx.stop(); } catch (e) {} }
        } catch (e) {}
      } catch (e) { if (!cancelled) setScanState("error"); }
    })();
    scanControlsRef.current = cleanup;
    return () => cleanup();
  }, [scanState]);
  const photoItems = [{ f: FOOD_BY_ID["rice"], g: 158 }, { f: FOOD_BY_ID["chk"], g: 120 }, { f: FOOD_BY_ID["sal"], g: 80 }];
  const localPool = [...(favorites || []), ...FOODS.filter((f) => !(favorites || []).some((fav) => fav.name === f.name))];
  const filtered = query.trim().length >= 2 ? localPool.filter((f) => (f.name + " " + (f.search || "")).includes(query.trim())) : [];
  const nut = food ? nutritionFor(food, grams) : null;
  const unitLabel = unitLabelFor(food?.unit);
  // ההוספה עצמה, בפונקציה משלה, כדי שגם הכפתור וגם חלונית האזהרה יקראו לאותו
  // קוד. שני מסלולים שעושים "כמעט אותו דבר" הם בדיוק איך שהם מתפצלים.
  const doAdd = () => {
    const fromHistory = qtyOrigin === "history" && !state.editEntry;
    commit({ meal, name: food.name, g: grams, unit: food.unit || "g", source: state.editEntry?.source || "verified", ...(String(food.id || "").startsWith("bc_") ? { catSource: "estimated" } : {}), ...servingFields(food, grams), ...nut }, fromHistory);
    if (fromHistory) { setAddedKeys((k) => [...k, food.id]); setStep("history"); }
  };
  // היא בחרה מזון, הגיעה למסך הכמות, ולא הוסיפה כלום. הכלל הוא על סגירת החלון
  // ולא על דרך יציאה מסוימת, ולכן הוא מכסה גם הקשה מחוץ לחלון, גם ✕, וגם את
  // כפתור החזרה של הטלפון, בלי לרדוף אחרי כל אחד מהם בנפרד.
  // בעריכת פריט קיים אין מה לאבד, ולכן שם לא שואלים.
  const unsavedPick = () => reachedQty && !exitAsked && !state.editEntry && addedKeys.length === 0;
  // ומה שהיא סיימה לספר ל-AI ועדיין לא הוסיפה. **הרשימה על המסך נראית שמורה ואינה:**
  // היא מסיימת שיחה שלמה, רואה את הפריטים עם הקלוריות, ומה שמכניס אותם ליומן הוא
  // כפתור אחד שמתחתיהם. השיחה עצמה אינה הולכת לאיבוד כל עוד האפליקציה פתוחה
  // (v4.81), אבל היא אינה ביומן, וסגירה של האפליקציה כן מוחקת אותה.
  const unsavedAi = () => !!(aiDoneItems && aiDoneItems.length) && !exitAsked && !state.editEntry;
  const unsavedAny = () => unsavedPick() || unsavedAi();
  const askExit = (goBack) => { setExitAsked(true); setExitAi(unsavedAi()); setExitGoBack(goBack); setExitWarn(true); };
  const guardedClose = () => { if (unsavedAny()) { askExit(false); return; } close(); };

  const title = step === "method" ? "הוספת מזון" : step === "list" ? `הוספה ל${meal}` : step === "history" ? "האחרונים והמועדפים שלי" : step === "photo" ? "זוהה בתמונה" : step === "ai" ? "ספרי לי מה אכלת" : step === "barcode" ? "סריקת ברקוד" : (state.editEntry ? "עריכת פריט" : food?.name);
  // מסך ההזנה הידנית מקבל חזרה משלו **רק** כשהגיעה אליו מ"עדכני מהתווית", ואז היא
  // חוזרת למסך הכמות. בלי זה כפתור החזרה של הטלפון לא היה מוצא מה לסגור והיה סוגר
  // את כל חלון ההוספה, כמה מסכים אחורה ממה שביקשה. זו הצורה של v6.72 ושל v5.27.
  const back = step === "manual" && labelFix ? () => { setLabelFix(false); setStep("qty"); } : step === "qty" && !state.editEntry ? () => setStep(qtyOrigin) : (step === "list" || step === "history" || step === "photo" || step === "ai" || step === "barcode") ? () => { stopScan(); setStep("method"); } : null;
  // כפתור החזרה של הטלפון, שכבה אחת בכל לחיצה. בלי זה האפליקציה ידעה רק שחלון
  // ההוספה פתוח, ולחיצה מתוך מסך הכמות סגרה את כולו והחזירה אותה ליומן, כמה
  // מסכים אחורה ממה שביקשה. משתתפת דיווחה על זה מרשימת האחרונים.
  //
  // **זו בדיוק אותה פונקציה שחץ החזרה שעל המסך קורא לה**, ולא חישוב שני שיכול
  // להתפצל ממנה, וזה העיקרון שנקבע ב-v5.27.
  //
  // ומ-v6.90 האזהרה קודמת לחזרה עצמה. רון בדק בסמסונג ולא ראה אותה, כי ממסך
  // הכמות היא הייתה דורשת שלוש לחיצות: לרשימה, לבחירת הדרך, ורק אז החוצה.
  // עכשיו הלחיצה הראשונה אחרי שהגיעה למסך הכמות בלי להוסיף כלום שואלת אותה,
  // **ופעם אחת בלבד לכל פתיחה של החלון** (החלטת רון, אפשרות ג): מי שבחרה
  // "חזרה" והמשיכה לעבוד לא תישאל שוב באותו ביקור. "יציאה בלי לשמור" ממשיכה
  // בדיוק את החזרה שנקטעה, ולכן שכבה אחת בכל לחיצה נשמרת כפי שהיא.
  useEffect(() => {
    if (!backRef) return undefined;
    backRef.current = () => {
      // חלונית פתוחה נסגרת קודם. בלי זה החזרה הייתה מזיזה את המסך מתחתיה.
      if (qtyWarn) { setQtyWarn(false); return true; }
      if (exitWarn) { setExitWarn(false); return true; }
      if (micHelp) { setMicHelp(false); return true; }
      if (unsavedAny()) { askExit(!!back); return true; }
      if (back) { back(); return true; }
      return false;
    };
    return () => { backRef.current = null; };
  });
  return (
    <div style={{ position: "absolute", inset: 0, background: "rgba(58,43,48,0.4)", display: "flex", alignItems: "flex-end", zIndex: 20 }} onClick={guardedClose}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: C.panel, width: "100%", height: step === "ai" ? "100%" : undefined, maxHeight: step === "ai" ? "100%" : "92%", borderRadius: step === "ai" ? 0 : "20px 20px 0 0", padding: step === "ai" ? "max(14px, env(safe-area-inset-top, 0px)) 16px calc(16px + env(safe-area-inset-bottom, 0px))" : "14px 16px calc(80px + env(safe-area-inset-bottom, 0px))", fontFamily: fontStack, overscrollBehavior: "contain", ...(step === "list" || step === "ai" ? { display: "flex", flexDirection: "column", overflowY: "hidden" } : { overflowY: "auto" }) }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
          <span style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 20, fontWeight: 600, color: C.ink }}>{back && <button onClick={back} style={{ border: "none", background: "transparent", cursor: "pointer", color: C.sub, padding: 0 }}><ChevronRight size={20} /></button>}{title}</span>
          <button onClick={step === "qty" && back ? back : guardedClose} aria-label={step === "qty" && back ? "חזרה" : "סגירה"} style={{ border: "none", background: "transparent", cursor: "pointer", color: C.faint }}><X size={20} /></button>
        </div>
        {step === "method" && (
          <>
            {[{ ic: Mic, t: "ספרי לי מה אכלת", s: "בדיבור או בכתיבה (AI)", bg: C.infoBg, color: C.info, tut: "method-ai", go: () => { usageBump("ai"); setStep("ai"); onTourEvent && onTourEvent("pickai"); } },
              { ic: Camera, t: "צילום ארוחה", s: "זיהוי אוטומטי (AI)", bg: C.amberBg, color: C.amber, go: () => { usageBump("photo"); if (photoEnded(startDate)) { setStep("ai"); setAiMsgs((m) => [...m, { role: "assistant", text: PHOTO_END_MSG }]); } else setStep("photo"); } },
              { ic: Barcode, t: "סריקת ברקוד", s: "המדויק ביותר", bg: C.brandBg, color: C.brand, go: () => { usageBump("barcode"); setStep("barcode"); } },
              { ic: Clock, t: "האחרונים והמועדפים שלי", s: "מוצרים שכבר הוספת - בהקשה אחת", bg: C.waterBg, color: C.water, tut: "method-history", go: () => { usageBump("history"); setHistQ(""); setStep("history"); } },
              { ic: Search, t: "חיפוש מזון", s: "מהמאגר הישראלי ו-Open Food Facts", bg: "#E8F3EC", color: "#4E9E76", go: () => { usageBump("search"); setStep("list"); } },
              { ic: Pencil, t: "הזנה ידנית", s: "להקליד ערכים מהתווית - בלי AI", bg: "#EDEFF3", color: "#6B7A99", go: () => { usageBump("manual"); setStep("manual"); } }].map((o) => (
              <div key={o.t} data-tut={o.tut} onClick={o.go} style={{ display: "flex", alignItems: "center", gap: 13, background: o.bg, border: "none", borderRadius: 16, padding: 13, marginBottom: 10, cursor: "pointer" }}>
                <div style={{ width: 46, height: 46, borderRadius: 13, background: o.color, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, boxShadow: `0 3px 9px ${o.color}55` }}><o.ic size={23} color="#fff" strokeWidth={2.2} /></div>
                <div style={{ flex: 1 }}><div style={{ fontSize: 18, fontWeight: 600, color: C.ink }}>{o.t}</div><div style={{ fontSize: 14, color: C.sub }}>{o.s}</div></div>
                {o.tag && <span style={{ fontSize: 13, background: C.panel, color: o.color, padding: "3px 10px", borderRadius: 8, fontWeight: 500 }}>{o.tag}</span>}
              </div>
            ))}
            <div style={{ fontSize: 14, color: C.faint, background: C.bg, padding: 10, borderRadius: 10, lineHeight: 1.6, display: "flex", gap: 6 }}><Info size={14} style={{ flexShrink: 0, marginTop: 1 }} /> <span>ברקוד וחיפוש מדויקים יותר מצילום. בצילום נאשר את הכמות יחד.</span></div>
          </>
        )}
        {step === "manual" && (
          <>
            <div style={{ fontSize: 18, fontWeight: 700, color: C.ink, marginBottom: 4 }}>{labelFix || scannedCode ? "עדכון מהתווית" : "הזנה ידנית"}</div>
            <p style={{ fontSize: 14, color: C.sub, lineHeight: 1.5, margin: "0 0 14px" }}>{mWhole ? "הקלידי את הערכים של המנה שאכלת, כמו שקיבלת אותם. הם ייכנסו ליומן בדיוק כמו שהם." : "הקלידי את הערכים מהתווית של המוצר. הוא יישמר אצלך ויופיע בחיפוש בפעם הבאה."}</p>
            {labelSaved && <div style={{ background: "#E7F4EC", color: "#1E8449", borderRadius: 12, padding: 12, marginBottom: 14, fontSize: 15.5, fontWeight: 600, textAlign: "center" }}>תודה 💜 עדכנתי את הערכים אצלך.</div>}
            <div style={{ display: "flex", gap: 6, marginBottom: 12, flexWrap: "wrap" }}>
              {MEALS.map((m) => (<span key={m} onClick={() => setMeal(m)} style={{ fontSize: 14, padding: "4px 10px", borderRadius: 16, cursor: "pointer", background: m === meal ? C.ink : "transparent", color: m === meal ? "#fff" : C.sub, boxShadow: m === meal ? "none" : `inset 0 0 0 1px ${C.line}` }}>{m}</span>))}
            </div>
            <label style={mLbl}>שם המוצר</label>
            <input value={mName} onChange={(e) => setMName(e.target.value)} placeholder="לדוגמה: חטיף חלבון" style={mInput} />
            {!mWhole && (<><label style={{ ...mLbl, marginTop: 12 }}>יצרן (לא חובה)</label>
            <input value={mBrand} onChange={(e) => setMBrand(e.target.value)} placeholder="לדוגמה: תנובה" style={mInput} data-brand="1" /></>)}
            <div style={{ display: "flex", gap: 10, marginTop: 12 }}>
              <div style={{ flex: 1 }}><label style={mLbl}>{mWhole ? "כמות (לא חובה)" : "כמות שאכלת"}</label><input value={mAmount} onChange={(e) => setMAmount(e.target.value.replace(/[^0-9.]/g, ""))} onFocus={(e) => e.target.select()} inputMode="decimal" placeholder="0" style={mInput} /></div>
              <div style={{ width: 120 }}><label style={mLbl}>יחידה</label><div style={{ display: "flex", border: `1px solid ${C.line}`, borderRadius: 10, overflow: "hidden" }}>{["g", "ml"].map((u) => (<div key={u} onClick={() => setMUnit(u)} style={{ flex: 1, textAlign: "center", padding: "10px 0", fontSize: 15, cursor: "pointer", background: mUnit === u ? C.brand : "transparent", color: mUnit === u ? "#fff" : C.sub }}>{u === "g" ? "ג׳" : "מ\"ל"}</div>))}</div></div>
            </div>
            <div style={{ margin: "16px 0 8px" }}>
              {/* המתג אינו מוצג בתיקון מהתווית. התווית תמיד נותנת ערכים ל-100 והשדות כבר
                  מלאים ל-100, ולכן העברתו הייתה הופכת את אותם 53 ל"53 קק״ל לכל הגביע"
                  בלי לשנות ספרה אחת על המסך. רון תפס את זה ב-17 בספטמבר 2026.
                  ההסבר שמתחת נשאר, כי בלעדיו היא לא יודעת לפי מה המספרים מחושבים. */}
              {!labelFix && (<>
                <div style={{ fontSize: 14, color: C.sub, fontWeight: 600, marginBottom: 6 }}>הערכים שאת מזינה הם:</div>
                <div style={{ display: "flex", border: `1px solid ${C.line}`, borderRadius: 10, overflow: "hidden" }}>
                  {[{ v: false, t: `ל-100 ${mUnit === "ml" ? "מ\"ל" : "ג׳"}` }, { v: true, t: "לכל המנה" }].map((o) => (
                    <div key={String(o.v)} onClick={() => setMWhole(o.v)} style={{ flex: 1, textAlign: "center", padding: "10px 0", fontSize: 15, cursor: "pointer", background: mWhole === o.v ? C.brand : "transparent", color: mWhole === o.v ? "#fff" : C.sub }}>{o.t}</div>
                  ))}
                </div>
              </>)}
              <div style={{ fontSize: 13, color: C.faint, marginTop: 6, lineHeight: 1.5 }}>
                {mWhole
                  ? "המספרים ייכנסו ליומן בדיוק כמו שהם, בלי חישוב מחדש. מתאים כשקיבלת את הערכים של הצלחת עצמה."
                  : "ככה כתוב על האריזה. נחשב לפי הכמות שרשמת למעלה."}
              </div>
            </div>
            <div style={{ display: "flex", gap: 10 }}>
              <div style={{ flex: 1 }}><label style={mLbl}>קלוריות</label><input value={mKcal} onChange={(e) => setMKcal(e.target.value.replace(/[^0-9.]/g, ""))} onFocus={(e) => e.target.select()} inputMode="decimal" placeholder="0" style={mInput} /></div>
              <div style={{ flex: 1 }}><label style={mLbl}>חלבון (ג׳)</label><input value={mProt} onChange={(e) => setMProt(e.target.value.replace(/[^0-9.]/g, ""))} onFocus={(e) => e.target.select()} inputMode="decimal" placeholder="0" style={mInput} /></div>
            </div>
            <div style={{ display: "flex", gap: 10, marginTop: 10 }}>
              <div style={{ flex: 1 }}><label style={mLbl}>שומן (ג׳)</label><input value={mFat} onChange={(e) => setMFat(e.target.value.replace(/[^0-9.]/g, ""))} onFocus={(e) => e.target.select()} inputMode="decimal" placeholder="0" style={mInput} /></div>
              <div style={{ flex: 1 }}><label style={mLbl}>פחמימות (ג׳)</label><input value={mCarb} onChange={(e) => setMCarb(e.target.value.replace(/[^0-9.]/g, ""))} onFocus={(e) => e.target.select()} inputMode="decimal" placeholder="0" style={mInput} /></div>
            </div>
            <div style={{ marginTop: 18 }}><Btn onClick={saveManual} disabled={!mName.trim() || !(mWhole || Number(mAmount) > 0)}>{state.editEntry ? "עדכני" : "הוסיפי ליומן"}</Btn></div>
            {/* מי שהגיעה לכאן דרך "עדכני מהתווית" חוזרת למסך הכמות שממנו באה. "חזרה"
                לתפריט הייתה מוציאה אותה כמה מסכים אחורה, וזו הצורה של v6.72. */}
            <Btn variant="ghost" onClick={() => { if (labelFix) { setLabelFix(false); setStep("qty"); } else setStep("method"); }} style={{ marginTop: 8 }}>חזרה</Btn>
          </>
        )}
        {step === "list" && (
          <>
            {/* Fixed (non-scrolling) header: meal chips + search box. The results
                below get their own scroll area, so the input can never be
                scrolled out of view - regardless of keyboard behavior. */}
            <div style={{ flexShrink: 0, background: C.panel, paddingBottom: 8 }}>
              <div style={{ display: "flex", gap: 6, marginBottom: 10, flexWrap: "wrap" }}>
                {MEALS.map((m) => (<span key={m} onClick={() => setMeal(m)} style={{ fontSize: 14, padding: "4px 10px", borderRadius: 16, cursor: "pointer", background: m === meal ? C.ink : "transparent", color: m === meal ? "#fff" : C.sub, boxShadow: m === meal ? "none" : `inset 0 0 0 1px ${C.line}` }}>{m}</span>))}
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 6, border: `1px solid ${C.line}`, borderRadius: 10, padding: "9px 11px", color: C.faint }}>
                <Search size={15} /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="חיפוש מזון…" autoFocus style={{ border: "none", outline: "none", fontSize: 16, width: "100%", fontFamily: fontStack, color: C.ink, background: "transparent" }} />
              </div>
              {/* **מוצר באריזה כמעט תמיד לא יימצא בחיפוש בעברית, וזה לא ליקוי בחיפוש
                  שלנו.** המוצרים הישראליים במאגר העולמי רשומים שם באנגלית בלבד, ולכן
                  שאילתה בעברית אינה יכולה להגיע אליהם ונופלת על הפריט הגנרי שכן יש לו
                  שם בעברית. משתתפת רשמה כך משקה יוגורט מועשר בחלבון וקיבלה 7 גרם
                  חלבון במקום 42, בלי שום סימן לכך.

                  **הברקוד אינו משתמש בשם כלל ולכן הוא חסין לזה**, ואותו מוצר בדיוק
                  חוזר ממנו עם ערכי התווית המדויקים. לכן ההפניה יושבת כאן, ברגע שבו
                  היא מחפשת, ולא רק כשורה ברשימה שהיא כבר עברה. */}
              <div onClick={() => { usageBump("barcode"); setStep("barcode"); }} style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 8, background: C.brandBg, borderRadius: 10, padding: "9px 10px", cursor: "pointer" }}>
                <Barcode size={18} color={C.brand} strokeWidth={2.2} style={{ flexShrink: 0 }} />
                <span style={{ flex: 1, fontSize: 13.5, color: C.ink, lineHeight: 1.45 }}>יש לך את האריזה ביד? סריקת הברקוד תיתן את המספרים המדויקים</span>
                <ChevronLeft size={17} color={C.brandD} style={{ flexShrink: 0 }} />
              </div>
            </div>
            <div style={{ overflowY: "auto", flex: 1, minHeight: 0 }}>
            {query && filtered.length > 0 && <div style={{ fontSize: 14, color: C.faint, margin: "10px 0 2px" }}>מהמאגר המקומי</div>}
            {query && filtered.map((f) => {
              const g = f.measures[f.def].g; const n = nutritionFor(f, g);
              return (
                <div key={f.id} onClick={() => pickFood(f, g)} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, padding: "10px 0", borderTop: `1px solid ${C.line}`, cursor: "pointer" }}>
                  <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontSize: 16, fontWeight: 500, color: C.ink }}>{f.name}</div><div style={{ fontSize: 13, color: C.faint }}>{g} ג׳ · {n.kcal} קק״ל</div></div>
                  <ChevronLeft size={18} color={C.faint} style={{ flexShrink: 0 }} />
                </div>
              );
            })}
            {query && catResults.filter((f) => !filtered.some((x) => x.name === f.name)).length > 0 && <div style={{ fontSize: 14, color: C.faint, margin: "12px 0 2px" }}>מהקטלוג שלנו</div>}
            {query && catResults.filter((f) => !filtered.some((x) => x.name === f.name)).map((f) => {
              const g = f.measures[f.def].g; const n = nutritionFor(f, g);
              return (
                <div key={f.id} onClick={() => pickFood(f, g)} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, padding: "10px 0", borderTop: `1px solid ${C.line}`, cursor: "pointer" }}>
                  <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontSize: 16, fontWeight: 500, color: C.ink }}>{f.name}</div><div style={{ fontSize: 13, color: C.faint }}>{g} ג׳ · {n.kcal} קק״ל</div></div>
                  <ChevronLeft size={18} color={C.faint} style={{ flexShrink: 0 }} />
                </div>
              );
            })}
            {query.trim().length >= 2 && dbResults.length > 0 && <div style={{ fontSize: 14, color: C.faint, margin: "12px 0 2px", display: "flex", alignItems: "center", gap: 6 }}>{dbSource === "il" ? "מאגר התזונה הלאומי · משרד הבריאות" : dbSource === "usda" ? "USDA FoodData Central · ערכים גנריים" : "תוצאות מ-Open Food Facts"} {searching && <Loader size={12} className="spin" />}</div>}
            {query && dbResults.map((f) => {
              const g = f.measures[f.def].g; const n = nutritionFor(f, g);
              return (
                <div key={f.id} onClick={() => pickFood(f, g)} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, padding: "10px 0", borderTop: `1px solid ${C.line}`, cursor: "pointer" }}>
                  <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontSize: 16, fontWeight: 500, color: C.ink }}>{f.name}</div><div style={{ fontSize: 13, color: C.faint }}>{g} ג׳ · {n.kcal} קק״ל</div></div>
                  <ChevronLeft size={18} color={C.faint} style={{ flexShrink: 0 }} />
                </div>
              );
            })}
            {query.trim().length >= 2 && searching && filtered.length === 0 && dbResults.length === 0 && catResults.length === 0 && (
              <div style={{ padding: "16px 0", textAlign: "center", fontSize: 15, color: C.faint, display: "flex", alignItems: "center", justifyContent: "center", gap: 8 }}><Loader size={15} className="spin" /> מחפשת…</div>
            )}
            {query.trim().length >= 2 && !searching && filtered.length === 0 && dbResults.length === 0 && catResults.length === 0 && (
              <div style={{ padding: "14px 0", textAlign: "center" }}>
                <div style={{ fontSize: 15, color: C.faint, marginBottom: 10 }}>לא נמצאו תוצאות ל"{query}"</div>
                <Btn variant="ghost" onClick={() => setStep("manual")}>להזין את הערכים ידנית</Btn>
              </div>
            )}
            {query.trim().length < 2 && <div style={{ fontSize: 14, color: C.faint, marginTop: 12, background: C.bg, padding: 11, borderRadius: 10, lineHeight: 1.6, textAlign: "center" }}>הקלידי שם מזון כדי לחפש במאגר התזונה הישראלי וב-Open Food Facts</div>}
            </div>
          </>
        )}
        {step === "history" && (() => {
          const favs = favorites || [];
          const recs = recents || [];
          const hq = histQ.trim();
          const hSearch = hq.length >= 2;
          const norm = (s) => String(s || "").trim().toLowerCase();
          const hit = (f) => norm(f.name).includes(norm(hq));
          const favHits = hSearch ? favs.filter(hit) : [];
          // פריט שנמצא בשתי הרשימות מוצג פעם אחת בלבד, תחת מועדפים
          const favNames = new Set(favHits.map((f) => norm(f.name)));
          const recHits = hSearch ? recs.filter((f) => hit(f) && !favNames.has(norm(f.name))) : [];
          const list = histTab === "fav" ? favs : recs;
          // שדה החיפוש מוצג רק כשהרשימה ארוכה מספיק כדי שיהיה קשה למצוא בה
          const showHistSearch = favs.length + recs.length > 8;
          const quickMeal = (() => { const h = new Date().getHours(); return h < 11 ? "בוקר" : h < 16 ? "צהריים" : h < 21 ? "ערב" : "נשנושים"; })();
          const tabBtn = (id, label) => (
            <button onClick={() => setHistTab(id)} style={{ flex: 1, border: "none", cursor: "pointer", borderRadius: 11, padding: "9px 6px", fontFamily: fontStack, fontSize: 16, fontWeight: 600, background: histTab === id ? C.panel : "transparent", color: histTab === id ? C.brandD : C.sub, boxShadow: histTab === id ? "0 1px 4px rgba(168,66,92,0.14)" : "none" }}>{label}</button>
          );
          const histRow = (f, listId) => {
            const g = f.lastG ?? f.measures[f.def].g; const n = nutritionFor(f, g);
            const added = addedKeys.includes(f.id);
            return (
              <div key={listId + "-" + f.id} style={{ display: "flex", alignItems: "center", gap: 6, padding: "10px 0", borderTop: `1px solid ${C.line}` }}>
                <div onClick={() => pickFood(f, g)} style={{ cursor: "pointer", flex: 1, minWidth: 0 }}><div style={{ fontSize: 16, fontWeight: 500, color: C.ink }}>{f.name}{added && <span style={{ fontSize: 13, color: "#4E9E76", marginRight: 6 }}> ✓ נוסף</span>}</div><div style={{ fontSize: 13, color: added ? C.brand : C.faint }}>{added ? "לביטול - הקישי שוב על הוי · לכמות אחרת - על השם" : `${g} ${f.unit === "ml" ? "מ\"ל" : "ג׳"} · ${n.kcal} קק״ל`}</div></div>
                <button onClick={() => setDelTarget({ item: f, list: listId })} aria-label="הסרה מהרשימה" style={{ width: 30, height: 30, border: "none", borderRadius: 8, background: "transparent", color: C.faint, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}><Trash2 size={16} /></button>
                <button onClick={() => {
                  if (added) {
                    const eid = addedMap[f.id];
                    if (eid && onUndoEntry) onUndoEntry(eid);
                    setAddedKeys((k) => k.filter((x) => x !== f.id));
                    setAddedMap((m) => { const n = { ...m }; delete n[f.id]; return n; });
                  } else {
                    const eid = "n" + Date.now();
                    commit({ meal: quickMeal, name: f.name, g, unit: f.unit || "g", source: "verified", ...servingFields(f, g), ...n, _entryId: eid }, true);
                    setAddedKeys((k) => [...k, f.id]);
                    setAddedMap((m) => ({ ...m, [f.id]: eid }));
                  }
                }} aria-label={added ? "ביטול הוספה" : "הוספה"} style={{ width: 30, height: 30, border: "none", borderRadius: 8, background: added ? "#4E9E76" : C.brand, color: "#fff", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>{added ? <Check size={16} /> : <Plus size={16} />}</button>
              </div>
            );
          };
          const histHead = (t) => (<div style={{ fontSize: 13.5, fontWeight: 700, color: C.brandD, margin: "12px 0 2px" }}>{t}</div>);
          return (
          <>
            {showHistSearch && (
              <div style={{ display: "flex", alignItems: "center", gap: 6, border: `1px solid ${C.line}`, borderRadius: 10, padding: "9px 11px", color: C.faint, marginBottom: 10 }}>
                <Search size={15} /><input value={histQ} onChange={(e) => setHistQ(e.target.value)} placeholder="חיפוש בפריטים שלי…" style={{ border: "none", outline: "none", fontSize: 16, width: "100%", fontFamily: fontStack, color: C.ink, background: "transparent" }} />
                {hq && <button onClick={() => setHistQ("")} aria-label="ניקוי החיפוש" style={{ border: "none", background: "transparent", color: C.faint, fontSize: 17, cursor: "pointer", padding: 0, lineHeight: 1 }}>✕</button>}
              </div>
            )}
            {!hSearch && (
              <div style={{ display: "flex", gap: 4, background: C.bg, borderRadius: 14, padding: 4, marginBottom: 12 }}>
                {tabBtn("fav", "המועדפים שלי")}
                {tabBtn("recent", "אחרונים")}
              </div>
            )}
            <div style={{ fontSize: 13, color: C.sub, background: C.bg, padding: 10, borderRadius: 10, lineHeight: 1.6, marginBottom: 10 }}>הקישי <b>+</b> להוספה מהירה, או על <b>שם הפריט</b> כדי לבחור כמות אחרת. הפריט ייכנס לארוחה לפי שעת היום, ותמיד אפשר לשנות ביומן.</div>
            {addedKeys.length > 0 && <div style={{ marginBottom: 12 }}><Btn onClick={close}>סיום · {addedKeys.length} נוספו ליומן</Btn></div>}
            {hSearch ? (
              <>
                {favHits.length > 0 && histHead("מועדפים (" + favHits.length + ")")}
                {favHits.map((f) => histRow(f, "fav"))}
                {recHits.length > 0 && histHead("אחרונים (" + recHits.length + ")")}
                {recHits.map((f) => histRow(f, "recent"))}
                {favHits.length === 0 && recHits.length === 0 && (
                  <div style={{ fontSize: 15, color: C.faint, textAlign: "center", padding: "22px 12px", lineHeight: 1.6 }}>לא נמצא פריט בשם הזה.</div>
                )}
              </>
            ) : (
              <>
                {list.length === 0 && (
                  <div style={{ fontSize: 15, color: C.faint, textAlign: "center", padding: "22px 12px", lineHeight: 1.6 }}>{histTab === "fav" ? "עדיין אין לך מועדפים. אחרי שתוסיפי מוצר, נשאל אם לשמור אותו כאן 💜" : "עדיין אין מוצרים אחרונים."}</div>
                )}
                {list.map((f) => histRow(f, histTab))}
              </>
            )}
            {addedKeys.length > 0 && <div style={{ marginTop: 14 }}><Btn onClick={close}>סיום · {addedKeys.length} נוספו ליומן</Btn></div>}
            {delTarget && (
              <div onClick={() => setDelTarget(null)} style={{ position: "absolute", inset: 0, background: "rgba(58,43,48,0.45)", display: "flex", alignItems: "center", justifyContent: "center", padding: 24, zIndex: 30 }}>
                <div onClick={(e) => e.stopPropagation()} style={{ background: C.panel, borderRadius: 18, padding: "20px 18px", width: "100%", maxWidth: 320, textAlign: "center", fontFamily: fontStack }}>
                  <div style={{ fontSize: 18, fontWeight: 700, color: C.ink, marginBottom: 8 }}>להסיר את {delTarget.item.name}?</div>
                  <div style={{ fontSize: 14.5, color: C.sub, lineHeight: 1.6, marginBottom: 18 }}>הפריט יוסר מ{delTarget.list === "fav" ? "מועדפים" : "אחרונים"}. זה מסיר רק מהרשימה - מה שכבר תיעדת ביומן לא מושפע.</div>
                  <Btn onClick={() => { if (delTarget.list === "fav") onDeleteFavorite(delTarget.item.id); else onDeleteRecent(delTarget.item.id); setDelTarget(null); }} style={{ background: "#D7263D" }}>הסירי</Btn>
                  <Btn variant="ghost" onClick={() => setDelTarget(null)} style={{ marginTop: 8 }}>ביטול</Btn>
                </div>
              </div>
            )}
          </>
          );
        })()}
        {step === "barcode" && (
          <div>
            {scanState === "idle" && (
              <div style={{ textAlign: "center", padding: "4px 0" }}>
                <div style={{ width: 72, height: 72, borderRadius: "50%", background: C.brandBg, display: "flex", alignItems: "center", justifyContent: "center", margin: "0 auto 14px" }}><Barcode size={32} color={C.brand} /></div>
                <div style={{ fontSize: 18, fontWeight: 500, color: C.ink, marginBottom: 6 }}>סריקת ברקוד</div>
                <p style={{ fontSize: 15, color: C.sub, lineHeight: 1.6, margin: "0 0 14px" }}>כווני את המצלמה לברקוד של המוצר - הערכים יישלפו אוטומטית מ-Open Food Facts.</p>
                <Btn onClick={startScan}>פתחי מצלמה לסריקה</Btn>
                <div style={{ fontSize: 14, color: C.faint, margin: "16px 0 6px" }}>או הקלידי את מספר הברקוד</div>
                <div style={{ display: "flex", gap: 8 }}>
                  <input value={manualCode} onChange={(e) => setManualCode(e.target.value)} inputMode="numeric" placeholder="מספר ברקוד" style={{ flex: 1, minWidth: 0, border: `1px solid ${C.line}`, borderRadius: 10, padding: "10px 12px", fontSize: 16, fontFamily: fontStack, color: C.ink, outline: "none", boxSizing: "border-box" }} />
                  <button onClick={() => manualCode.trim() && lookupBarcode(manualCode.trim())} style={{ border: "none", background: C.brand, color: "#fff", borderRadius: 10, padding: "0 18px", cursor: "pointer", fontSize: 16, fontWeight: 500 }}>חפשי</button>
                </div>
              </div>
            )}
            {scanState === "scanning" && (
              <div style={{ textAlign: "center" }}>
                <div style={{ position: "relative", borderRadius: 12, overflow: "hidden", background: "#000" }}>
                  <video ref={videoRef} style={{ width: "100%", display: "block", maxHeight: 320, objectFit: "cover" }} muted playsInline />
                  <div style={{ position: "absolute", inset: 0, pointerEvents: "none", display: "flex", alignItems: "center", justifyContent: "center" }}>
                    <div style={{ width: "80%", height: 92, border: "2px solid rgba(255,255,255,0.9)", borderRadius: 10, boxShadow: "0 0 0 9999px rgba(0,0,0,0.28)", position: "relative" }}>
                      <div style={{ position: "absolute", top: "50%", left: 8, right: 8, height: 2, background: C.brand, transform: "translateY(-1px)" }} />
                    </div>
                  </div>
                </div>
                <div style={{ fontSize: 15, color: C.sub, marginTop: 10, lineHeight: 1.5 }}>מקמי את הברקוד בתוך המסגרת - ישר, ממלא את הרוחב, והחזיקי יציב לרגע</div>
                <div style={{ display: "flex", gap: 8, justifyContent: "center", marginTop: 10 }}>
                  <Btn variant="ghost" onClick={() => { stopScan(); setScanState("idle"); }}>ביטול</Btn>
                  <Btn variant="ghost" onClick={() => { stopScan(); setScanState("idle"); }}>להקליד מספר ידנית</Btn>
                </div>
              </div>
            )}
            {scanState === "looking" && (
              <div style={{ textAlign: "center", padding: "32px 0" }}><Loader size={28} color={C.brand} className="spin" /><div style={{ fontSize: 16, color: C.ink, marginTop: 12 }}>מחפש את המוצר…</div></div>
            )}
            {scanState === "notfound" && (
              <div style={{ textAlign: "center", padding: "16px 0" }}>
                <div style={{ fontSize: 16, color: C.ink, marginBottom: 14, lineHeight: 1.6 }}>המוצר לא נמצא במאגר. אפשר לצלם את <b>התווית התזונתית</b> ואני אזהה את הערכים, או לנסות שוב.</div>
                <label style={{ display: "block", marginBottom: 10 }}>
                  <input type="file" accept="image/*" capture="environment" onChange={onPhoto} style={{ display: "none" }} />
                  <span style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, background: C.brand, color: "#fff", borderRadius: 12, padding: 12, fontSize: 17, fontWeight: 500, cursor: "pointer" }}><Camera size={18} /> צלמי את התווית התזונתית</span>
                </label>
                <Btn variant="ghost" onClick={() => setStep("manual")} style={{ marginBottom: 8 }}>להזין את הערכים ידנית</Btn>
                <Btn variant="ghost" onClick={() => setScanState("idle")}>נסי שוב לסרוק</Btn>
              </div>
            )}
            {scanState === "baddata" && (
              <div style={{ textAlign: "center", padding: "16px 0" }}>
                <div style={{ fontSize: 16, color: C.ink, marginBottom: 14, lineHeight: 1.6 }}>הערכים של המוצר הזה מהמאגר לא נראים תקינים, אז לא הוספתי אותם כדי לא לתעד מספר שגוי. אפשר לצלם את <b>התווית התזונתית</b> ואזהה את הערכים, או להזין ידנית 💜</div>
                <label style={{ display: "block", marginBottom: 10 }}>
                  <input type="file" accept="image/*" capture="environment" onChange={onPhoto} style={{ display: "none" }} />
                  <span style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, background: C.brand, color: "#fff", borderRadius: 12, padding: 12, fontSize: 17, fontWeight: 500, cursor: "pointer" }}><Camera size={18} /> צלמי את התווית התזונתית</span>
                </label>
                <Btn variant="ghost" onClick={() => setStep("manual")} style={{ marginBottom: 8 }}>להזין את הערכים ידנית</Btn>
                <Btn variant="ghost" onClick={() => setScanState("idle")}>נסי שוב לסרוק</Btn>
              </div>
            )}
            {scanState === "error" && (
              <div style={{ textAlign: "center", padding: "20px 0" }}>
                <div style={{ fontSize: 16, color: C.amber, marginBottom: 12, lineHeight: 1.6 }}>לא ניתן לפתוח את המצלמה. ודאי שאישרת גישה למצלמה בדפדפן, או הקלידי את הברקוד ידנית.</div>
                <Btn variant="ghost" onClick={() => setScanState("idle")}>חזרה</Btn>
              </div>
            )}
          </div>
        )}
        {step === "photo" && (
          <div style={{ textAlign: "center", padding: "8px 0 4px" }}>
            <div style={{ width: 72, height: 72, borderRadius: "50%", background: C.brandBg, display: "flex", alignItems: "center", justifyContent: "center", margin: "0 auto 14px" }}><Camera size={32} color={C.brand} /></div>
            <div style={{ fontSize: 18, fontWeight: 500, color: C.ink, marginBottom: 6 }}>צלמי או העלי תמונה</div>
            <p style={{ fontSize: 15, color: C.sub, lineHeight: 1.6, margin: "0 0 16px" }}>נפתח שיחה קצרה עם ה-AI - נזהה את הפריטים ונוכל לתקן כמויות יחד.</p>
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <label style={{ display: "block" }}>
                <input type="file" accept="image/*" capture="environment" onChange={onPhoto} style={{ display: "none" }} />
                <span style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, background: C.brand, color: "#fff", borderRadius: 12, padding: 12, fontSize: 17, fontWeight: 500, cursor: "pointer" }}><Camera size={18} /> צלמי עכשיו</span>
              </label>
              <label style={{ display: "block" }}>
                <input ref={fileRef} type="file" accept="image/*" onChange={onPhoto} style={{ display: "none" }} />
                <span style={{ display: "block", background: "transparent", color: C.brandD, borderRadius: 12, padding: 12, fontSize: 17, fontWeight: 500, cursor: "pointer", boxShadow: `inset 0 0 0 1px ${C.line}` }}>העלי תמונה מהגלריה</span>
              </label>
            </div>
            <div style={{ fontSize: 13, color: C.faint, marginTop: 12, lineHeight: 1.6 }}>הניתוח מבוצע ע״י בינה מלאכותית - ייתכן שתתבקשי להתחבר ל-Claude.</div>
          </div>
        )}
        {step === "ai" && (
          <div data-tut="ai-chat" style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
            <EstimateNote style={{ marginBottom: 8, flexShrink: 0 }} />
            <div style={{ flex: 1, overflowY: "auto", paddingBottom: 8, overscrollBehavior: "contain" }}>
              {aiMsgs.map((m, i) => (
                <div key={i} style={{ display: "flex", justifyContent: m.role === "user" ? "flex-start" : "flex-end", marginBottom: 8 }}>
                  <div style={{ maxWidth: "82%", fontSize: 16, lineHeight: 1.5, padding: m.img ? 6 : "9px 12px", borderRadius: 14, whiteSpace: "pre-wrap", background: m.role === "user" ? C.brand : C.bg, color: m.role === "user" ? "#fff" : C.ink }}>
                    {m.img && <img src={m.img} alt="" style={{ width: "100%", maxWidth: 180, borderRadius: 10, display: "block", marginBottom: m.text ? 6 : 0 }} />}
                    {m.text && <div style={{ padding: m.img ? "0 6px 4px" : 0 }}>{m.text}</div>}
                  </div>
                </div>
              ))}
              {aiLoading && <div style={{ display: "flex", justifyContent: "flex-end" }}><div style={{ fontSize: 16, padding: "9px 12px", borderRadius: 14, background: C.bg, color: C.faint }}>כותבת…</div></div>}
              {reconciling && !aiDoneItems && (
                <div style={{ border: `1px solid ${C.line}`, borderRadius: 12, padding: 14, marginTop: 6, display: "flex", alignItems: "center", justifyContent: "center", gap: 8, color: C.sub, fontSize: 15 }}>
                  <Search size={15} /> בודקת ערכים במאגרי המזון…
                </div>
              )}
              {aiDoneItems && (
                <div style={{ border: `1px solid ${C.brand}`, borderRadius: 12, padding: 10, marginTop: 6 }}>
                  {/* Protein, fat and carbs per item and in total, before she commits: they
                      were computed and saved but only shown once in the diary, so a woman who
                      wanted to decide first had to log each item alone. Same wording as the diary
                      line, and ungated by week exactly like it. v7.99. */}
                  {aiDoneItems.map((it, i) => (
                    <div key={i} style={{ padding: "6px 0", borderTop: i ? `1px solid ${C.line}` : "none" }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <span style={{ fontSize: 16, color: C.ink, display: "flex", gap: 6, alignItems: "center" }}>{it.name} <SrcBadge source={it.source || "estimated"} /></span>
                        <span style={{ fontSize: 15, color: C.sub }}>{it.grams} {it.unit === "ml" ? "מ\"ל" : "ג׳"} · {it.kcal} קק״ל</span>
                      </div>
                      {((it.p || 0) + (it.f || 0) + (it.c || 0) > 0) && (
                        <div data-ai-macros style={{ fontSize: 12.5, color: C.faint, marginTop: 2 }}>חלבון {Math.round(it.p || 0)} · שומן {Math.round(it.f || 0)} · פחמ׳ {Math.round(it.c || 0)} ג׳</div>
                      )}
                    </div>
                  ))}
                  {aiDoneItems.length >= 2 && (() => {
                    const t = aiDoneItems.reduce((a, it) => ({ kcal: a.kcal + (it.kcal || 0), p: a.p + (it.p || 0), f: a.f + (it.f || 0), c: a.c + (it.c || 0) }), { kcal: 0, p: 0, f: 0, c: 0 });
                    return <div data-ai-total style={{ fontSize: 14, fontWeight: 600, color: C.ink, padding: "8px 0 2px", borderTop: `1px solid ${C.line}` }}>סה״כ {Math.round(t.kcal)} קק״ל · חלבון {Math.round(t.p)} · שומן {Math.round(t.f)} · פחמ׳ {Math.round(t.c)} ג׳</div>;
                  })()}
                  <div style={{ fontSize: 12, color: C.faint, padding: "4px 0", lineHeight: 1.5 }}>"לפי מה שהזנת" = המספרים שמסרת מהאריזה · "מהמאגר" = ערכים אמיתיים ממאגר מוצרים · "מוערך" = הערכת AI. למוצר ארוז - סריקת ברקוד היא המדויקת ביותר.</div>
                  <div style={{ fontSize: 13, color: C.sub, margin: "10px 0 6px" }}>שיוך לארוחה</div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>{MEALS.map((m) => (<span key={m} onClick={() => setMeal(m)} style={{ fontSize: 14, padding: "5px 11px", borderRadius: 16, cursor: "pointer", background: m === meal ? C.ink : "transparent", color: m === meal ? "#fff" : C.sub, boxShadow: m === meal ? "none" : `inset 0 0 0 1px ${C.line}` }}>{m}</span>))}</div>
                  {(() => {
                    const multi = aiDoneItems.length >= 2;
                    const sums = aiDoneItems.reduce((a, it) => ({ g: a.g + (it.grams || 0), kcal: a.kcal + (it.kcal || 0), p: a.p + (it.p || 0), f: a.f + (it.f || 0), c: a.c + (it.c || 0) }), { g: 0, kcal: 0, p: 0, f: 0, c: 0 });
                    const defName = aiDoneItems.map((it) => it.name).join(" + ");
                    const oneName = aiOneName.trim() || defName;
                    const doCommit = () => {
                      aiSession = null; // logged, so the conversation is done and the next one starts clean
                      if (multi && aiAsOne) commit([{ meal, name: oneName, g: sums.g || 1, unit: "g", source: "estimated", kcal: sums.kcal, p: sums.p, f: sums.f, c: sums.c, servingG: sums.g || 1 }]);
                      else commit(aiDoneItems.map((it) => ({ meal, name: it.name, g: it.grams, unit: it.unit || "g", source: it.source || "estimated", kcal: it.kcal, p: it.p, f: it.f, c: it.c, ...(it._pieces ? { servingG: it.pieceG, servings: it.servings, pieceUnit: it.pieceUnit } : {}) })));
                    };
                    return (
                      <>
                        {multi && (
                          <div style={{ marginBottom: 10 }}>
                            <div style={{ fontSize: 13, color: C.sub, margin: "4px 0 6px" }}>איך לשמור?</div>
                            <div style={{ display: "flex", gap: 6 }}>
                              <span onClick={() => setAiAsOne(true)} style={{ flex: 1.35, textAlign: "center", fontSize: 14, fontWeight: 700, padding: "10px 6px", borderRadius: 9, cursor: "pointer", background: aiAsOne ? C.brandBg : "transparent", color: aiAsOne ? C.brandD : C.sub, boxShadow: aiAsOne ? `inset 0 0 0 2px ${C.brand}` : `inset 0 0 0 1px ${C.line}` }}>כמוצר אחד <span style={{ fontSize: 11, fontWeight: 500 }}>· מומלץ</span></span>
                              <span onClick={() => setAiAsOne(false)} style={{ flex: 1, textAlign: "center", fontSize: 14, padding: "10px 6px", borderRadius: 9, cursor: "pointer", background: !aiAsOne ? C.brandBg : "transparent", color: !aiAsOne ? C.brandD : C.sub, boxShadow: !aiAsOne ? `inset 0 0 0 1px ${C.brand}` : `inset 0 0 0 1px ${C.line}` }}>לפי הרכיבים</span>
                            </div>
                            {aiAsOne && (
                              <div style={{ marginTop: 8 }}>
                                <input value={aiOneName} onChange={(e) => setAiOneName(e.target.value)} placeholder={defName} style={{ width: "100%", boxSizing: "border-box", border: `1px solid ${C.line}`, borderRadius: 10, padding: "9px 11px", fontSize: 15, fontFamily: fontStack, color: C.ink, outline: "none", background: C.panel }} />
                                <div style={{ fontSize: 12, color: C.faint, marginTop: 5, lineHeight: 1.5 }}>יישמר כמוצר אחד במועדפים · {sums.kcal} קק״ל · {sums.g} ג׳. בפעם הבאה תוסיפי אותו בהקשה אחת.</div>
                              </div>
                            )}
                          </div>
                        )}
                        <Btn onClick={doCommit}><Check size={15} style={{ verticalAlign: -2, marginLeft: 4 }} /> הוסיפי ליומן</Btn>
                      </>
                    );
                  })()}
                  <div style={{ marginTop: 8 }}><Btn variant="ghost" onClick={() => { try { aiInputRef.current && aiInputRef.current.focus(); } catch (e) {} }}>רוצה לשנות או להוסיף? כתבי בתיבה למטה</Btn></div>
                </div>
              )}
              <div ref={aiEndRef} />
            </div>
            <div style={{ display: "flex", alignItems: "flex-end", gap: 8, borderTop: `1px solid ${C.line}`, paddingTop: 10 }}>
              <button onClick={startMic} disabled={aiLoading} className={aiListening ? "spin-pulse" : ""} style={{ width: 40, height: 40, borderRadius: "50%", border: "none", background: aiListening ? C.brand : C.brandBg, color: aiListening ? "#fff" : C.brand, cursor: aiLoading ? "default" : "pointer", flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", opacity: aiLoading ? 0.5 : 1 }}><Mic size={18} /></button>
              <textarea ref={aiInputRef} value={aiInput} onChange={(e) => { setAiInput(e.target.value); if (aiMicErr) setAiMicErr(null); }} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendAi(); } }} disabled={aiLoading} rows={1} placeholder={aiLoading ? "רגע, מנתחת…" : aiListening ? "מקשיב… דברי עכשיו" : "כתבי מה אכלת…"} style={{ flex: 1, minWidth: 0, border: `1px solid ${aiListening ? C.brand : C.line}`, borderRadius: 20, padding: "10px 14px", fontSize: 16, fontFamily: fontStack, color: C.ink, outline: "none", boxSizing: "border-box", background: aiLoading ? C.bg : C.panel, resize: "none", maxHeight: 96, overflowY: "auto", lineHeight: 1.4 }} />
              <button onClick={() => sendAi()} disabled={aiLoading} style={{ width: 40, height: 40, borderRadius: "50%", border: "none", background: C.brand, color: "#fff", cursor: "pointer", flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", opacity: aiLoading ? 0.5 : 1 }}><Send size={18} /></button>
            </div>
            {/* Hidden while the keyboard is up. It wraps to two lines on a phone, and with
                the keyboard open those two lines are the difference between reading the
                whole message above and reading half of it. It is back the moment she is
                done typing, which is when it is any use to her anyway. */}
            {!kbOpen && !aiMicErr && <div style={{ fontSize: 13, color: C.faint, marginTop: 8, textAlign: "center" }}>הקישי על המיקרופון, דברי, והקישי שוב כדי לעצור. אפשר גם להקליד.</div>}
            {/* המיקרופון נכשל. קול המערכת, והקישור פותח את התשובה כאן מעל השיחה, כדי
                שהשיחה ומה שהקלידה יישארו במקומם. v8.34. */}
            {aiMicErr && <div data-mic-err={aiMicErr} style={{ fontSize: 13.5, color: C.amber, marginTop: 8, textAlign: "center", lineHeight: 1.5 }}>
              {MIC_ERR_TEXT[aiMicErr]}{(aiMicErr === "blocked" || aiMicErr === "unsupported") && <> <span data-mic-help onClick={() => setMicHelp(true)} style={{ fontWeight: 700, textDecoration: "underline", cursor: "pointer" }}>מעבר להנחיות</span></>}
            </div>}
          </div>
        )}
        {step === "qty" && food && (
          <>
            {String(food.id || "").startsWith("bc_") && (
              <>
                <div style={{ fontSize: 14, color: C.sub, marginBottom: 6 }}>שם המוצר (אפשר לערוך)</div>
                <input value={food.name} onChange={(e) => setFood({ ...food, name: e.target.value })} placeholder="שם המוצר" style={{ width: "100%", border: `1px solid ${C.line}`, borderRadius: 10, padding: "10px 12px", fontSize: 16, fontFamily: fontStack, color: C.ink, outline: "none", boxSizing: "border-box", marginBottom: 14 }} />
              </>
            )}
            <div style={{ fontSize: 14, color: C.sub, marginBottom: 6 }}>שיוך לארוחה</div>
            <div style={{ display: "flex", gap: 6, marginBottom: 14, flexWrap: "wrap" }}>{MEALS.map((m) => (<span key={m} onClick={() => setMeal(m)} style={{ fontSize: 14, padding: "5px 11px", borderRadius: 16, cursor: "pointer", background: m === meal ? C.ink : "transparent", color: m === meal ? "#fff" : C.sub, boxShadow: m === meal ? "none" : `inset 0 0 0 1px ${C.line}` }}>{m}</span>))}</div>
            <div style={{ fontSize: 14, color: C.sub, marginBottom: 6 }}>כמות</div>
            {(() => {
              const base = { label: unitLabel, g: 1 };
              const au = qUnit || base;
              const isBase = au.g <= 1;
              const ml = food.unit === "ml";
              const isCombo = food.combo || (food.name || "").includes(" + ");
              const seenM = {};
              const merged = [];
              const pool = isCombo ? food.measures : (ml ? [...measuresForUnit(food.unit), ...food.measures] : [...food.measures, ...measuresForUnit(food.unit)]);
              for (const m of pool) { if (m.g > 1 && !seenM[m.label]) { seenM[m.label] = 1; merged.push(m); } }
              const units = [base, ...merged];
              const count = isBase ? grams : Math.max(1, Math.round(grams / au.g));
              return (
                <>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 14 }}>{units.map((u) => { const active = (u.g <= 1 && isBase) || u.label === au.label; return (<span key={u.label} onClick={() => { setQtyText(null); if (u.g <= 1) setQUnit(null); else { if (u.g !== grams) setQtyTouched(true); setQUnit(u); setGrams(u.g); } }} style={{ fontSize: 15, padding: "6px 12px", borderRadius: 8, cursor: "pointer", background: active ? C.brandBg : "transparent", color: active ? C.brandD : C.sub, boxShadow: active ? `inset 0 0 0 1px ${C.brand}` : `inset 0 0 0 1px ${C.line}` }}>{u.label}{u.g > 1 ? ` · ${u.g} ${unitLabel}` : ""}</span>); })}</div>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 12, marginBottom: 6 }}>
                    <button onClick={() => { setQtyText(null); setQtyTouched(true); setGrams(Math.max(au.g, grams - au.g)); }} aria-label="הקטנת הכמות" style={{ width: 40, height: 40, border: `1px solid ${C.line}`, borderRadius: 10, background: C.panel, cursor: "pointer", fontSize: 24, color: C.ink }}>−</button>
                    <div style={{ display: "flex", alignItems: "baseline", gap: 6, minWidth: 96, justifyContent: "center" }}>
                      <input value={qtyText === null ? count : qtyText} onChange={(e) => {
                        // שדה ריק נשאר ריק, והכמות לא זזה. רק מספר אמיתי מזיז אותה
                        // ונחשב בחירה שלה, ולכן מחיקה לבדה אינה משתיקה את החלונית.
                        const v = e.target.value.replace(/[^0-9]/g, "");
                        setQtyText(v);
                        const c = parseInt(v || "0", 10);
                        if (c >= 1) { setQtyTouched(true); setGrams(c * au.g); }
                      }} onFocus={(e) => e.target.select()} onBlur={() => setQtyText(null)} inputMode="numeric" style={{ width: 58, textAlign: "center", fontSize: 27, fontWeight: 600, color: C.ink, border: "none", borderBottom: `2px solid ${C.line}`, outline: "none", fontFamily: fontStack, background: "transparent", padding: "0 2px" }} />
                      <span style={{ fontSize: 15, color: C.sub }}>{isBase ? unitLabel : au.label}</span>
                    </div>
                    <button onClick={() => { setQtyText(null); setQtyTouched(true); setGrams(grams + au.g); }} aria-label="הגדלת הכמות" style={{ width: 40, height: 40, border: `1px solid ${C.line}`, borderRadius: 10, background: C.panel, cursor: "pointer", fontSize: 24, color: C.ink }}>+</button>
                  </div>
                  <div style={{ textAlign: "center", fontSize: 18, fontWeight: 500, color: C.ink, marginBottom: 14, minHeight: 23 }}>{!isBase ? `= ${grams} ${unitLabel}` : ""}</div>
                </>
              );
            })()}
            <div style={{ background: C.bg, borderRadius: 12, padding: 12, marginBottom: 14 }}>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 16, marginBottom: 8 }}><span style={{ color: C.sub }}>קלוריות</span><span style={{ fontWeight: 600, color: C.ink }}>{nut.kcal} קק״ל</span></div>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 14, color: C.sub }}><span>חלבון {nut.p} ג׳</span><span>שומן {nut.f} ג׳</span><span>פחמימות {nut.c} ג׳</span></div>
              {/* Right under the numbers she is questioning.
                  **עד 16 בספטמבר 2026 השורה הזאת הופיעה אך ורק מיד אחרי סריקת ברקוד**,
                  ולכן מי שהגיעה למוצר דרך חיפוש, דרך הבינה או דרך האחרונים לא יכלה
                  לתקן ערכים שגויים בשום דרך, **וגם לא כשחזרה למוצר שכבר רשמה**: מסך
                  העריכה נתן לה את הכמות ואת הארוחה בלבד. משתתפת דיווחה בדיוק על זה,
                  "תיקנתי ולא שונה".

                  עכשיו היא מוצגת בכל מסלול. **בעריכה זה אינו מוסיף שורה אלא מעדכן את
                  הקיימת**, כי `commit` כבר מזהה `editEntry` ומחליף בה. */}
              {food.per100 && (
                <div style={{ borderTop: `1px solid ${C.line}`, marginTop: 10, paddingTop: 9, textAlign: "center" }}>
                  <button onClick={() => {
                    // per100 של פריט קיים מחושב בחלוקה, ולכן הוא יוצא עם זנב עשרוני
                    // ארוך. היא לא אמורה לראות 1.4000000000000001 בשדה.
                    const r1 = (n) => { const v = Math.round((Number(n) || 0) * 10) / 10; return v ? String(v) : ""; };
                    setMName(food.name || "");
                    setMBrand("");
                    setMAmount(String(grams || 100));
                    setMUnit(food.unit === "ml" ? "ml" : "g");
                    setMKcal(r1(food.per100.kcal));
                    setMProt(r1(food.per100.p));
                    setMFat(r1(food.per100.f));
                    setMCarb(r1(food.per100.c));
                    // הערכים שהוזנו כאן הם תמיד ל-100, כי מזה הם נגזרו. מתג שנשאר
                    // מפתיחה קודמת היה מכניס אותם ליומן כמו שהם.
                    setMWhole(false);
                    setLabelSaved(false);
                    setLabelFix(true);
                    setStep("manual");
                  }} style={{ border: "none", background: "transparent", color: C.brandD, fontSize: 14, fontWeight: 600, fontFamily: fontStack, cursor: "pointer", textDecoration: "underline", padding: 0 }}>הערכים לא נכונים? עדכני מהתווית</button>
                </div>
              )}
            </div>
            <Btn onClick={() => { setQtyText(null); if (!state.editEntry && !qtyTouched && !qtyAsked) { setQtyAsked(true); setQtyWarn(true); return; } doAdd(); }}><Check size={15} style={{ verticalAlign: -2, marginLeft: 4 }} /> {state.editEntry ? "עדכני" : `הוסיפי ל${meal}`}</Btn>
            {state.editEntry && <div style={{ marginTop: 8 }}><Btn variant="ghost" onClick={removeAndClose} style={{ color: C.amber }}>מחק פריט</Btn></div>}
          </>
        )}
      </div>
      {qtyWarn && food && (
        <AddAsk
          id="qty"
          title="חשוב למלא את המשקל של המזון שאכלת"
          body={`לא שינית את הכמות, והיא עדיין ${grams} ${unitLabel}.`}
          primary="אתקן את הכמות"
          onPrimary={() => setQtyWarn(false)}
          secondary={`אכלתי ${grams} ${unitLabel}`}
          onSecondary={() => { setQtyWarn(false); doAdd(); }}
        />
      )}
      {micHelp && (() => { const f = FAQ_ITEMS.find((x) => x.key === "mic"); return (
        <div data-mic-sheet onClick={() => setMicHelp(false)} style={{ position: "absolute", inset: 0, background: "rgba(58,43,48,0.5)", zIndex: 30, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
          <div onClick={(e) => e.stopPropagation()} style={{ background: C.panel, borderRadius: 18, padding: "18px 18px 20px", maxWidth: 360, width: "100%", maxHeight: "80%", overflowY: "auto", boxSizing: "border-box", fontFamily: fontStack, boxShadow: "0 10px 30px rgba(58,43,48,0.25)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10, marginBottom: 10 }}>
              <div style={{ fontSize: 18, fontWeight: 700, color: C.ink, lineHeight: 1.35 }}>{f.q}</div>
              <button data-mic-close onClick={() => setMicHelp(false)} style={{ border: "none", background: "transparent", cursor: "pointer", color: C.faint, flexShrink: 0 }}><X size={20} /></button>
            </div>
            <div style={{ fontSize: 15, color: C.sub, lineHeight: 1.6, whiteSpace: "pre-line" }}>{f.a}</div>
          </div>
        </div>
      ); })()}
      {exitWarn && (
        <AddAsk
          id="exit"
          title="את יוצאת בלי לשמור"
          body={exitAi
            ? 'מה שרשמת בשיחה עדיין לא נוסף ליומן. כדי לשמור אותו יש להקיש על "הוסיפי ליומן" שבתחתית הרשימה.'
            : "המזון שבחרת עדיין לא נוסף ליומן. כדי לשמור אותו יש להקיש על כפתור ההוספה שבתחתית מסך הכמות."}
          primary="חזרה"
          onPrimary={() => setExitWarn(false)}
          secondary="יציאה בלי לשמור"
          onSecondary={() => { setExitWarn(false); if (exitGoBack) { setExitGoBack(false); back && back(); } else close(); }}
        />
      )}
    </div>
  );
}

// שתי החלוניות של חלון הוספת המזון. אותו רכיב לשתיהן, כי הן אותו דבר בדיוק:
// שאלה קצרה, כפתור שמחזיר למסך, וכפתור שממשיך בכל זאת. הכפתור שמחזיר הוא
// הראשי, כי בשני המקרים הוא זה שנכון כמעט תמיד.
function AddAsk({ id, title, body, primary, onPrimary, secondary, onSecondary, z }) {
  return (
    <div data-ask={id} onClick={(e) => e.stopPropagation()} style={{ position: "absolute", inset: 0, background: "rgba(58,43,48,0.5)", zIndex: z || 30, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
      <div style={{ background: C.panel, borderRadius: 18, padding: "20px 18px", maxWidth: 340, width: "100%", fontFamily: fontStack, boxShadow: "0 10px 30px rgba(58,43,48,0.25)" }}>
        <div style={{ fontSize: 18, fontWeight: 700, color: C.ink, marginBottom: 8, lineHeight: 1.35 }}>{title}</div>
        <div style={{ fontSize: 15, color: C.sub, lineHeight: 1.55, marginBottom: 16 }}>{body}</div>
        <Btn onClick={onPrimary}>{primary}</Btn>
        <div style={{ marginTop: 8 }}><Btn variant="ghost" onClick={onSecondary} style={{ color: C.sub }}>{secondary}</Btn></div>
      </div>
    </div>
  );
}

/* ============================================================
   ROOT APP
   ============================================================ */
function EntryMenu({ onClose, onPick, mode }) {
  const FOOD = { bg: C.brandBg, fg: C.brand };
  const ACT = { bg: C.infoBg, fg: C.info };
  const STEP = { bg: C.amberBg, fg: C.amber };
  const items = mode === "calorie" ? [
    { id: "food", ic: Search, t: "הוספת מזון", s: "חיפוש, ברקוד, צילום או ספרי לי מה אכלת", tint: FOOD },
    { id: "activity", ic: Dumbbell, t: "פעילות גופנית", s: "מתווסף לתקציב הקלורי", tint: ACT },
  ] : [
    { id: "food", ic: Search, t: "הוספת מזון", s: "חיפוש, ברקוד, צילום או ספרי לי מה אכלת", tint: FOOD },
    { id: "recommend", ic: Sparkles, t: "מה כדאי לאכול?", s: "הצעות חכמות לפי היעדים שלך", tint: FOOD },
    { id: "activity", ic: Dumbbell, t: "פעילות גופנית", s: "מתווסף לתקציב הקלורי", tint: ACT },
    { id: "steps", ic: Footprints, t: "עדכון צעדים", s: "הזנת מספר הצעדים של היום", tint: STEP },
  ];
  return (
    <div style={{ position: "absolute", inset: 0, background: "rgba(58,43,48,0.4)", display: "flex", alignItems: "flex-end", zIndex: 26 }} onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: C.panel, width: "100%", boxSizing: "border-box", borderRadius: "20px 20px 0 0", padding: "14px 16px calc(80px + env(safe-area-inset-bottom, 0px))", fontFamily: fontStack }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
          <span style={{ fontSize: 20, fontWeight: 600, color: C.ink }}>מה תרצי להזין?</span>
          <button onClick={onClose} style={{ border: "none", background: "transparent", cursor: "pointer", color: C.faint }}><X size={20} /></button>
        </div>
        {items.map((o) => (
          <div key={o.id} data-tut={o.id === "food" ? "entry-food" : o.id === "activity" ? "entry-activity" : undefined} onClick={() => onPick(o.id)} style={{ display: "flex", alignItems: "center", gap: 12, border: `1px solid ${o.tint.bg}`, borderInlineStart: `4px solid ${o.tint.fg}`, background: o.tint.bg, borderRadius: 14, padding: 13, marginBottom: 8, cursor: "pointer" }}>
            <div style={{ width: 38, height: 38, borderRadius: 10, background: C.panel, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}><o.ic size={19} color={o.tint.fg} /></div>
            <div style={{ flex: 1 }}><div style={{ fontSize: 18, fontWeight: 600, color: C.ink }}>{o.t}</div>{o.s && <div style={{ fontSize: 14, color: C.sub }}>{o.s}</div>}</div>
            <ChevronLeft size={18} color={o.tint.fg} />
          </div>
        ))}
      </div>
    </div>
  );
}

function SheetShell({ title, onClose, children, className = "" }) {
  return (
    <div style={{ position: "absolute", inset: 0, background: "rgba(58,43,48,0.4)", display: "flex", alignItems: "flex-end", zIndex: 27 }} onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className={className} style={{ background: C.panel, width: "100%", maxHeight: "88%", boxSizing: "border-box", borderRadius: "20px 20px 0 0", padding: "14px 16px calc(16px + env(safe-area-inset-bottom, 0px))", fontFamily: fontStack, display: "flex", flexDirection: "column" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14, flexShrink: 0 }}>
          <span style={{ fontSize: 20, fontWeight: 600, color: C.ink }}>{title}</span>
          <button onClick={onClose} style={{ border: "none", background: "transparent", cursor: "pointer", color: C.faint }}><X size={20} /></button>
        </div>
        <div style={{ overflowY: "auto", flex: 1, minHeight: 0 }}>{children}</div>
      </div>
    </div>
  );
}

// ההגדרות של קונת קורס האיפור לבדה. היא לא מילאה שום פרט, ולכן אין לה פרופיל:
// לא משקל, לא גובה, לא מטרה ולא מחזור. זו רשימה קצרה ולא מסך, וזו הסיבה שהיא
// יושבת בגלגל שבפינת התמונה ולא בסרגל תחתון. רון: "מה בעצם צריך להיות בפרופיל
// אם היא לא מילאה שום דבר."
function GlowSoloSettings({ name, email, onInstall, onLogout, onClose }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(email); } catch (e) {
      try { const t = document.createElement("textarea"); t.value = email; document.body.appendChild(t); t.select(); document.execCommand("copy"); document.body.removeChild(t); } catch (e2) { return; }
    }
    setCopied(true); setTimeout(() => setCopied(false), 1400);
  };
  const row = { width: "100%", boxSizing: "border-box", textAlign: "right", border: `1px solid ${C.line}`, background: C.panel, borderRadius: 14, padding: "14px 15px", fontFamily: fontStack, fontSize: 16.5, color: C.ink, cursor: "pointer", marginBottom: 10 };
  return (
    <SheetShell title="הגדרות" onClose={onClose}>
      <div style={{ border: `1px solid ${C.line}`, borderRadius: 14, padding: "14px 15px", marginBottom: 14 }}>
        {name && <div style={{ fontSize: 17, fontWeight: 700, color: C.ink, marginBottom: 6 }}>{name}</div>}
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <span style={{ fontSize: 15.5, color: C.sub, direction: "ltr", wordBreak: "break-all" }}>{email}</span>
          {email && <button onClick={copy} style={{ border: `1px solid ${C.line}`, background: C.panel, borderRadius: 999, padding: "4px 12px", fontSize: 13.5, fontFamily: fontStack, color: C.ink, cursor: "pointer", flexShrink: 0 }}>{copied ? "הועתק ✓" : "העתקה"}</button>}
        </div>
      </div>
      {onInstall && <button style={row} onClick={onInstall}>התקנת האפליקציה על הטלפון</button>}
      <button style={{ ...row, color: C.brandD }} onClick={onLogout}>התנתקות מהמכשיר</button>
    </SheetShell>
  );
}

function ActivityModal({ onClose, onAdd, weightKg }) {
  const acts = [
    { name: "ריצה", met: 9.8 },
    { name: "אימון כוח", met: 5 },
    { name: "יוגה / פילאטיס", met: 3 },
    { name: "אופניים", met: 7 },
    { name: "שחייה", met: 7 },
    { name: "אירובי / ריקוד", met: 6.5 },
  ];
  const INT = { "קלה": 3, "בינונית": 5, "גבוהה": 8 };
  const [sel, setSel] = useState(0); // index, or -1 for custom
  const [minutes, setMinutes] = useState(30);
  const [customName, setCustomName] = useState("");
  const [intensity, setIntensity] = useState("בינונית");
  const met = sel >= 0 ? acts[sel].met : INT[intensity];
  const baseName = sel >= 0 ? acts[sel].name : (customName.trim() || "פעילות");
  const kcal = Math.round(met * 3.5 * (weightKg || 70) / 200 * minutes);
  const chip = (on) => ({ fontSize: 15, padding: "7px 13px", borderRadius: 16, cursor: "pointer", background: on ? C.brand : "transparent", color: on ? "#fff" : C.sub, boxShadow: on ? "none" : `inset 0 0 0 1px ${C.line}`, display: "flex", alignItems: "center", gap: 6 });
  return (
    <SheetShell title="פעילות גופנית" onClose={onClose}>
      <div style={{ background: C.infoBg, borderRadius: 12, padding: "11px 13px", marginBottom: 14, fontSize: 14, color: C.ink, lineHeight: 1.6 }}>
        הקלוריות שאת שורפת באימון <b>מתווספות לתקציב הקלורי היומי שלך</b> - כלומר מגדילות את הכמות שמותר לך לאכול היום. <b>הליכה לא נמצאת כאן</b> - היא נספרת אוטומטית דרך הצעדים.
      </div>
      <div style={{ fontSize: 14, color: C.sub, marginBottom: 8 }}>בחרי פעילות</div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 14 }}>
        {acts.map((a, i) => (<span key={a.name} onClick={() => setSel(i)} style={chip(sel === i)}><Dumbbell size={14} /> {a.name}</span>))}
        <span onClick={() => setSel(-1)} style={chip(sel === -1)}>אחר</span>
      </div>
      {sel === -1 && (
        <>
          <input value={customName} onChange={(e) => setCustomName(e.target.value)} placeholder="שם הפעילות" style={{ width: "100%", border: `1px solid ${C.line}`, borderRadius: 10, padding: "10px 12px", fontSize: 16, fontFamily: fontStack, color: C.ink, outline: "none", boxSizing: "border-box", marginBottom: 10 }} />
          <div style={{ fontSize: 14, color: C.sub, marginBottom: 6 }}>עצימות</div>
          <div style={{ display: "flex", gap: 8, marginBottom: 14 }}>{Object.keys(INT).map((k) => (<span key={k} onClick={() => setIntensity(k)} style={chip(intensity === k)}>{k}</span>))}</div>
        </>
      )}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
        <span style={{ fontSize: 16, color: C.sub }}>כמה דקות?</span>
        <Stepper value={minutes} set={(v) => setMinutes(Math.max(1, v))} step={5} suffix="דק׳" />
      </div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", background: C.bg, borderRadius: 10, padding: "10px 12px", marginBottom: 12 }}>
        <span style={{ fontSize: 15, color: C.sub }}>נשרף בערך</span>
        <span style={{ fontSize: 18, fontWeight: 600, color: C.brandD }}>{kcal} קק״ל</span>
      </div>
      <Btn onClick={() => onAdd({ name: `${baseName} ${minutes} דק׳`, kcal, strength: sel >= 0 && acts[sel].name === "אימון כוח" })}>הוסף פעילות</Btn>
      <div style={{ fontSize: 12, color: C.faint, textAlign: "center", marginTop: 8 }}>הערכה לפי סוג הפעילות, המשקל שלך ({weightKg || 70} ק״ג) ומשך הזמן</div>
    </SheetShell>
  );
}

function WeightModal({ weights, today, minDate, heightCm, onClose, onAdd }) {
  const find = (d) => { const w = (weights || []).find((x) => x.date === d); return w ? w.kg : null; };
  const [date, setDate] = useState(today);
  const [kg, setKg] = useState(() => { const k = find(today); return k != null ? String(k) : ""; });
  const onDate = (d) => { setDate(d); const k = find(d); setKg(k != null ? String(k) : ""); };
  const num = parseFloat(kg);
  const valid = isFinite(num) && num >= 30 && num <= 400 && !!date;
  const low = valid && bmiOf(num, heightCm) < UNDERWEIGHT_BMI;
  return (
    <SheetShell title="הזנת משקל" onClose={onClose}>
      <WeighInTips style={{ marginTop: 2 }} />
      <div style={{ margin: "2px 0 12px" }}>
        <div style={{ fontSize: 14, color: C.sub, marginBottom: 6 }}>תאריך</div>
        <input type="date" value={date} min={minDate} max={today} onChange={(e) => onDate(e.target.value)} style={{ width: "100%", border: `1px solid ${C.line}`, borderRadius: 12, padding: "12px", fontSize: 17, fontFamily: fontStack, color: C.ink, outline: "none", boxSizing: "border-box", textAlign: "center" }} />
      </div>
      <div style={{ margin: "4px 0 8px" }}>
        <input type="text" inputMode="decimal" value={kg} autoFocus onChange={(e) => setKg(e.target.value.replace(/[^0-9.]/g, ""))} placeholder="לדוגמה 71.5" style={{ width: "100%", border: `1px solid ${C.line}`, borderRadius: 12, padding: "14px 12px", fontSize: 25, fontWeight: 600, textAlign: "center", fontFamily: fontStack, color: C.ink, outline: "none", boxSizing: "border-box" }} />
        <div style={{ textAlign: "center", fontSize: 14, color: C.sub, marginTop: 6 }}>ק״ג</div>
      </div>
      {low && <div style={{ fontSize: 14, color: C.amber, background: C.amberBg, borderRadius: 10, padding: 10, lineHeight: 1.6, marginBottom: 10, display: "flex", gap: 6 }}><Info size={14} style={{ flexShrink: 0, marginTop: 1 }} /><span>המשקל שהזנת נמוך מהטווח התקין (BMI מתחת ל-18.5). שווה להתייעץ עם איש מקצוע. אפשר כמובן לשמור את הערך.</span></div>}
      <Btn onClick={() => { if (valid) onAdd(Math.round(num * 10) / 10, date); }} style={{ opacity: valid ? 1 : 0.5 }}><Check size={16} style={{ verticalAlign: -3, marginLeft: 4 }} /> שמור</Btn>
      <div style={{ fontSize: 13, color: C.faint, textAlign: "center", marginTop: 10, lineHeight: 1.5 }}>אפשר לבחור גם תאריך קודם. הזנה חוזרת לאותו תאריך מעדכנת את הערך.</div>
    </SheetShell>
  );
}

// Deeper steps explanation + per-platform health-app guide link (link appears once STEP_GUIDES is filled).
function StepGuideLink({ style, linkOnly }) {
  const [view, setView] = useState(null); // null | "menu" | "ios" | "android"
  const [idx, setIdx] = useState(0);
  const guideKeys = Object.keys(STEP_GUIDES).filter((k) => STEP_GUIDES[k].images && STEP_GUIDES[k].images.length); // ios, android
  const og = (view === "ios" || view === "android") ? STEP_GUIDES[view] : null;
  const imgs = og ? og.images : [];
  const last = idx >= imgs.length - 1;
  const navBtn = (on) => ({ border: "none", borderRadius: 10, padding: "10px 18px", fontFamily: fontStack, fontSize: 15, fontWeight: 700, cursor: on ? "pointer" : "default", background: on ? C.brand : C.line, color: on ? "#fff" : C.faint });
  const box = { width: "100%", boxSizing: "border-box", border: `1px solid ${C.amber}`, background: C.amberBg, color: C.amber, borderRadius: 12, padding: "12px", fontFamily: fontStack, fontSize: 15, fontWeight: 700, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 6, textAlign: "center", lineHeight: 1.4 };
  const storeBtn = { flex: 1, textAlign: "center", border: `1px solid ${C.amber}`, background: C.panel, color: C.amber, borderRadius: 10, padding: "9px", fontFamily: fontStack, fontSize: 14.5, fontWeight: 700, textDecoration: "none" };
  const overlay = { position: "fixed", inset: 0, background: "rgba(0,0,0,0.72)", zIndex: 100001, display: "flex", alignItems: "center", justifyContent: "center", padding: 16, fontFamily: fontStack, direction: "rtl" };
  const card = { background: C.panel, borderRadius: 18, padding: 16, maxWidth: 460, width: "100%", maxHeight: "92vh", display: "flex", flexDirection: "column" };
  const closeBtn = { border: "none", background: "transparent", cursor: "pointer", color: C.faint };
  return (
    <div style={style}>
      {!linkOnly && (
        <div style={{ fontSize: 13, color: C.sub, textAlign: "center", lineHeight: 1.55, marginBottom: 8 }}>
          כדי לראות כמה צעדים עשית היום: פתחי את אפליקציית הבריאות בטלפון, מצאי את מספר הצעדים של היום, והזיני אותו כאן. להנחיות מלאות על השימוש באפליקציית הצעדים - עברי למשימת הצעדים (שבוע 1, יום שני).
        </div>
      )}
      <button onClick={() => setView("menu")} style={box}><Info size={16} /> זקוקה להנחיות שימוש באפליקציית הצעדים? לחצי</button>
      {view === "menu" && (
        <div onClick={() => setView(null)} style={overlay}>
          <div onClick={(e) => e.stopPropagation()} style={card}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
              <span style={{ fontSize: 16, fontWeight: 700, color: C.ink }}>הנחיות לאפליקציית הצעדים</span>
              <button onClick={() => setView(null)} aria-label="סגירה" style={closeBtn}><X size={20} /></button>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {guideKeys.map((k) => (
                <button key={k} onClick={() => { setView(k); setIdx(0); }} style={box}><Info size={15} /> מדריך: איך מוצאים את הצעדים ב{STEP_GUIDES[k].app}</button>
              ))}
              <div style={{ border: `1px solid ${C.amber}`, background: C.amberBg, borderRadius: 12, padding: "12px" }}>
                <div style={{ fontSize: 14, fontWeight: 700, color: C.amber, textAlign: "center", marginBottom: 9, lineHeight: 1.45 }}>אין לך אפליקציית בריאות בטלפון?<br />הורידי אפליקציית צעדים חינמית:</div>
                <div style={{ display: "flex", gap: 8 }}>
                  <a href={STEP_APPS.android.url} target="_blank" rel="noreferrer" style={storeBtn}>Android</a>
                  <a href={STEP_APPS.ios.url} target="_blank" rel="noreferrer" style={storeBtn}>אייפון</a>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
      {og && (
        <div onClick={() => setView("menu")} style={overlay}>
          <div onClick={(e) => e.stopPropagation()} style={card}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
              <span style={{ fontSize: 16, fontWeight: 700, color: C.ink }}>איך מוצאים את הצעדים ב{og.app}</span>
              <button onClick={() => setView("menu")} aria-label="חזרה" style={closeBtn}><X size={20} /></button>
            </div>
            <div style={{ flex: 1, minHeight: 0, display: "flex", alignItems: "center", justifyContent: "center", overflow: "auto", background: C.bg, borderRadius: 12, padding: 8 }}>
              <img src={imgs[idx]} alt="" style={{ maxWidth: "100%", maxHeight: "64vh", objectFit: "contain", borderRadius: 8 }} />
            </div>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: 12, gap: 10 }}>
              <button onClick={() => setIdx((i) => Math.max(0, i - 1))} disabled={idx === 0} style={navBtn(idx > 0)}>הקודם</button>
              <span style={{ color: C.faint, fontSize: 14 }}>{idx + 1}/{imgs.length}</span>
              <button onClick={() => (last ? setView("menu") : setIdx((i) => i + 1))} style={navBtn(true)}>{last ? "חזרה" : "הבא"}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function StepsModal({ current, goal, weightKg, onClose, onAdd, autoFocusInput = true }) {
  const [val, setVal] = useState(current ? String(current) : "");
  const steps = Math.max(0, parseInt(val, 10) || 0);
  const kcal = stepsKcal(steps, weightKg);
  const frac = Math.max(0, Math.min(1, goal > 0 ? steps / goal : 0));
  return (
    <SheetShell title="עדכון צעדים" onClose={onClose}>
      <div data-tut="steps-input" style={{ margin: "4px 0 10px" }}>
        <input type="text" inputMode="numeric" value={val} autoFocus={autoFocusInput} onChange={(e) => setVal(e.target.value.replace(/[^0-9]/g, ""))} placeholder="לדוגמה 6500" style={{ width: "100%", border: `1px solid ${C.line}`, borderRadius: 12, padding: "14px 12px", fontSize: 25, fontWeight: 600, textAlign: "center", fontFamily: fontStack, color: C.ink, outline: "none", boxSizing: "border-box" }} />
        <div style={{ textAlign: "center", fontSize: 14, color: C.sub, marginTop: 6 }}>צעדים</div>
      </div>
      <div style={{ height: 10, borderRadius: 6, background: C.amberBg, overflow: "hidden", marginBottom: 8 }}>
        <div style={{ width: `${frac * 100}%`, height: "100%", background: C.amber, borderRadius: 6 }} />
      </div>
      <div style={{ textAlign: "center", fontSize: 14, color: C.sub, marginBottom: 16 }}>{steps.toLocaleString()} צעדים · {goal > 0 ? `מתוך יעד ${goal.toLocaleString()}` : "היעד עדיין לא הוגדר"} · מוסיף ~{kcal} קק״ל לתקציב</div>
      <Btn onClick={() => onAdd(steps)}><Check size={16} style={{ verticalAlign: -3, marginLeft: 4 }} /> שמור</Btn>
      <div style={{ fontSize: 13, color: C.faint, textAlign: "center", marginTop: 10, lineHeight: 1.5 }}>לשינוי יעד הצעדים - אפשר בפרופיל. הזנה חוזרת היום מעדכנת את הערך.</div>
    </SheetShell>
  );
}

function WaterModal({ currentMl, cupMl, onSetMl, onSetCup, onClose }) {
  const [cup, setCup] = useState(cupMl || DEFAULT_CUP_ML);
  const [free, setFree] = useState("");
  const safeCup = Math.max(100, cup || DEFAULT_CUP_ML);
  const ml = currentMl || 0;
  const cups = Math.round((ml / safeCup) * 10) / 10;
  const targetCups = Math.round(WATER_TARGET_ML / safeCup);
  const frac = Math.max(0, Math.min(1, ml / WATER_TARGET_ML));
  const add = (n) => onSetMl(Math.max(0, ml + n));
  const setCupLive = (v) => { const c = Math.max(100, Math.min(1000, v)); setCup(c); onSetCup(c); };
  const addFree = () => { const n = parseInt(free, 10) || 0; if (n >= 50) { add(n); setFree(""); } };
  return (
    <SheetShell title="עדכון מים" onClose={onClose}>
      <div style={{ textAlign: "center", margin: "2px 0 10px" }}>
        <div style={{ fontSize: 35, fontWeight: 700, color: C.ink }}>{cups} <span style={{ fontSize: 17, color: C.sub }}>כוסות</span></div>
        <div style={{ fontSize: 14, color: C.sub, marginTop: 2 }}>{ml.toLocaleString()} מ"ל מתוך {targetCups} כוסות (2 ליטר)</div>
      </div>
      <div style={{ height: 10, borderRadius: 6, background: C.waterBg, overflow: "hidden", marginBottom: 14 }}>
        <div style={{ width: `${frac * 100}%`, height: "100%", background: C.water, borderRadius: 6, transition: "width .3s" }} />
      </div>
      <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
        <button onClick={() => add(safeCup)} style={{ flex: 1, border: `1.5px solid ${C.water}`, background: C.waterBg, color: C.water, borderRadius: 12, padding: "12px 8px", fontFamily: fontStack, fontSize: 16, fontWeight: 600, cursor: "pointer" }}>+ כוס ({safeCup} מ"ל)</button>
        <button onClick={() => add(500)} style={{ flex: 1, border: `1.5px solid ${C.water}`, background: C.waterBg, color: C.water, borderRadius: 12, padding: "12px 8px", fontFamily: fontStack, fontSize: 16, fontWeight: 600, cursor: "pointer" }}>+ חצי ליטר</button>
      </div>
      <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
        <button onClick={() => add(-safeCup)} disabled={ml <= 0} style={{ flex: 1, border: `1.5px solid ${ml <= 0 ? C.line : C.water}`, background: C.panel, color: ml <= 0 ? C.faint : C.water, borderRadius: 12, padding: "10px 8px", fontFamily: fontStack, fontSize: 15, fontWeight: 600, cursor: ml <= 0 ? "default" : "pointer", opacity: ml <= 0 ? 0.6 : 1 }}>- כוס (תיקון)</button>
      </div>
      <div style={{ display: "flex", gap: 6, marginBottom: 6 }}>
        <input type="text" inputMode="numeric" value={free} onChange={(e) => setFree(e.target.value.replace(/[^0-9]/g, ""))} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addFree(); } }} placeholder={'הוספת מ"ל חופשי (לפחות 50)'} style={{ flex: 1, border: `1px solid ${C.line}`, borderRadius: 10, padding: "11px 12px", fontSize: 15, fontFamily: fontStack, color: C.ink, outline: "none", boxSizing: "border-box" }} />
        <button onClick={addFree} aria-label="הוספה" style={{ flexShrink: 0, width: 46, borderRadius: 10, border: "none", background: C.water, color: "#fff", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}><Plus size={18} /></button>
      </div>
      <div style={{ textAlign: "center", marginBottom: 14 }}>
        <button onClick={() => onSetMl(0)} style={{ border: "none", background: "transparent", color: C.faint, fontSize: 14, textDecoration: "underline", cursor: "pointer", fontFamily: fontStack }}>איפוס היום</button>
      </div>
      <div style={{ background: C.bg, borderRadius: 12, padding: 12, marginBottom: 6 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span style={{ fontSize: 15, color: C.ink }}>גודל כוס</span>
          <Stepper value={safeCup} set={setCupLive} step={10} suffix={'מ"ל'} />
        </div>
        <div style={{ fontSize: 13, color: C.faint, marginTop: 6 }}>היעד תמיד 2 ליטר; מספר הכוסות מתעדכן לפי גודל הכוס.</div>
      </div>
      <div style={{ fontSize: 13, color: C.faint, textAlign: "center", marginTop: 10 }}>כל שינוי נשמר מיד. אפשר לסגור בכל רגע.</div>
    </SheetShell>
  );
}

function CalorieGoalModal({ current, onClose, onAdd }) {
  const [kcal, setKcal] = useState(current);
  return (
    <SheetShell title="עדכון יעד קלורי ליום" onClose={onClose}>
      <div style={{ fontSize: 14, color: C.sub, marginBottom: 10, textAlign: "center", lineHeight: 1.6 }}>היעד היומי שלך לקלוריות. שינוי כאן דורס את הערך המחושב.</div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "center", margin: "4px 0 18px" }}>
        <Stepper value={kcal} set={(v) => setKcal(Math.max(KCAL_FLOOR, v))} step={10} min={KCAL_FLOOR} suffix="קק״ל" />
      </div>
      <Btn onClick={() => onAdd(kcal)}>שמור יעד</Btn>
    </SheetShell>
  );
}

// ── מסלולי ההמשך, שלב 2, v8.89 ──────────────────────────────────────────────
// ההצעה באפליקציה למסיימות. השער מחזיר `cont: { track, end }`, ו-end הוא יום הגישה
// האחרון. כרטיס צר בראש המסך מ-14 ימים לפני הסוף, המסך המלא פעם אחת מ-7 ימים לפני,
// ואחרי הסוף המסך המלא במקום "הגישה הסתיימה". **מי שיש לה מנוי פעיל אינה רואה כלום.**
// הקופי אושר על ידי רון והשותפים, 01.12 ו-02.12.2026, מילה במילה.
const CONT_CARD_DAYS = 14;
const CONT_SCREEN_DAYS = 7;
const CONT_ANIM_DAYS = 2; // שלושת הימים האחרונים: 2, 1, 0
const CONT_SEEN_KEY = "mp_cont_offer_seen_v1";
const CONT_WA = `https://wa.me/972547304177?text=${encodeURIComponent("יש לי שאלה לגבי מסלולי ההמשך")}`;
// v9.12, שלב 5: מונים של מסלולי ההמשך. נשלח מייל וסוג פעולה בלבד, והשרת סופר נשים ביום.
// sendBeacon יוצא גם כשהלחיצה פותחת לשונית חדשה. תקלה נבלעת ולעולם אינה עוצרת מסך.
const contEv = (ev, email) => {
  try {
    let em = String(email || "").trim().toLowerCase();
    if (!em) { try { em = String(localStorage.getItem("myprime_access_email") || "").trim().toLowerCase(); } catch (e) {} }
    if (!em) return;
    const body = JSON.stringify({ email: em, ev });
    if (navigator.sendBeacon && navigator.sendBeacon("/api/admin?contev", new Blob([body], { type: "application/json" }))) return;
    fetch("/api/admin?contev", { method: "POST", headers: { "content-type": "application/json" }, body, keepalive: true }).catch(() => {});
  } catch (e) {}
};
function contDaysLeft(end, today) {
  if (!end || !today) return null;
  return Math.round((parseDay(end) - parseDay(today)) / 86400000);
}
// v9.08, החלטת רון: עם השנה. מי שהגישה שלה נגמרה לפני חודשים ראתה תאריך בלי שנה.
function contDdMm(d) { const t = parseDay(d); return `${pad2(t.getUTCDate())}.${pad2(t.getUTCMonth() + 1)}.${t.getUTCFullYear()}`; }
// רק מספר מכובד מוצג. v8.93, החלטת רון: אחרי שלושת הקבועים באים הישגים חלופיים, כל
// אחד רק מעל הרף שלו. פחות משלושה בסך הכל: הגרסה בלי מספרים. יותר משישה: שישה הראשונים.
function contLongestStreak(checkins, startDate, today) {
  if (!startDate || !checkins || !today) return 0;
  let best = 0, cur = 0;
  for (let d = startDate; d <= today; d = addDays(d, 1)) {
    if (checkins[d] && checkins[d]._done) { cur++; if (cur > best) best = cur; }
    else if (dowOf(d) !== 0 && d !== today) cur = 0;
  }
  return best;
}
function contStats(checkins, log, startDate, today, stepsByDate) {
  const days = Object.values(checkins || {});
  const medals = days.filter((x) => x && x._done).length;
  // v8.90, החלטת רון: אימוני כוח לפי סרטוני האימון שהפעילה, ולא לפי הסימון ביומן.
  // וימי יומן הם ימים שמילאה בהם משהו ביומן המעקב, גם אם לא סיימה אותו.
  const strength = strengthWorkoutsDone();
  const filled = (v) => v !== undefined && v !== null && v !== "" && v !== false;
  const diary = days.filter((x) => x && Object.keys(x).some((k) => !k.startsWith("_") && filled(x[k]))).length;
  const all = [
    { n: medals, label: "מדליות", ok: medals >= 10 },
    { n: diary, label: "ימי יומן", ok: diary >= 14 },
    { n: strength, label: "אימונים", ok: strength >= 6 },
  ];
  let trophies = 0;
  if (startDate && today) for (let w = 1; w <= 10; w++) if (weekTrophyEarned(checkins || {}, startDate, w, today)) trophies++;
  const steps = Object.values(stepsByDate || {}).reduce((a, v) => a + (Number(v) > 0 ? Number(v) : 0), 0);
  const streak = contLongestStreak(checkins, startDate, today);
  const lessons = videoLessonsDone();
  all.push(
    { n: trophies, label: "גביעים", ok: trophies >= 2 },
    { n: steps.toLocaleString("en-US"), label: "צעדים", ok: steps >= 200000 },
    { n: streak, label: "ימים ברצף", ok: streak >= 7 },
    { n: lessons, label: "שיעורים", ok: lessons >= 50 },
  );
  const got = all.filter((s) => s.ok);
  return got.length >= 3 ? got.slice(0, 6) : [];
}
function contPayUrl(plan, info) {
  const h = typeof location !== "undefined" ? location.hostname : "";
  const prod = h === "app.myprime.co.il" || h === "myprime-nutri-demo.vercel.app";
  const base = prod ? "https://pay.myprime.co.il" : "https://myprime-pay-git-dev-barburais-projects.vercel.app";
  const q = new URLSearchParams();
  if (info.email) q.set("email", info.email);
  if (info.phone) q.set("phone", info.phone);
  if (info.first) q.set("first", info.first);
  if (info.last) q.set("last", info.last);
  const qs = q.toString();
  return `${base}/${plan === "half" ? "half-299" : "monthly-smart1"}${qs ? "?" + qs : ""}`;
}

let contCardSentDay = "";
function ContSlimCard({ daysLeft, onOpen, renew = false }) {
  const anim = daysLeft <= CONT_ANIM_DAYS;
  // v9.12: "הכרטיס הופיע", פעם אחת ביום מהמכשיר. השרת סופר כל אישה פעם אחת ביום בכל מקרה.
  useEffect(() => { const d = ymd(new Date()); if (contCardSentDay === d) return; contCardSentDay = d; contEv("card"); }, []);
  return (
    <div data-tut="contcard" onClick={onOpen} role="button" aria-label="הטבה מיוחדת למסיימות התוכנית"
      className={anim ? "cont-pulse" : ""}
      style={{ position: "relative", overflow: "hidden", background: "linear-gradient(120deg,#E0507A,#B34FC8 60%,#8C4FD6)", borderRadius: 14, padding: "7px 10px", marginBottom: 10, cursor: "pointer", display: "flex", alignItems: "center", gap: 8, fontFamily: fontStack }}>
      <span className={anim ? "cont-wiggle" : ""} style={{ fontSize: 20, lineHeight: 1, flexShrink: 0 }}>{renew ? "💜" : "🎁"}</span>
      <span style={{ flex: 1, minWidth: 0, fontSize: 13.5, fontWeight: 800, color: "#fff", textAlign: "right", lineHeight: 1.3 }}>{renew ? "רוצה להמשיך ליהנות מהאפליקציה?" : "הטבה מיוחדת למסיימות התוכנית בלבד"}</span>
      <span style={{ flexShrink: 0, background: "#fff", color: "#A8425C", fontSize: 13, fontWeight: 800, borderRadius: 999, padding: "4px 11px", whiteSpace: "nowrap" }}>{renew ? "לחידוש בלחיצה" : "להצצה"}</span>
      {anim && <span className="cont-shine" />}
    </div>
  );
}

// variant: "win" (לפני הסוף, עם מספרים) · "alt" (לפני הסוף, בלי מספרים) · "ended" (אחרי הסוף)
// · "renew" (v9.14: סוף חבילת חצי שנה, אותו מסך עם פתיחה משלו, בנוסח שרון אישר)
function ContOffer({ variant, name, end, stats, pay, onClose, onLater, onPaid, email = "" }) {
  // v9.12: המסך שאחרי סוף הגישה נספר כשהוא מוצג. שאר הפתיחות נספרות במקום שפותח אותן.
  useEffect(() => { if (variant === "ended") contEv("open_end", email); }, [variant]);
  const first = (name || "").trim().split(/\s+/)[0] || "";
  const pre = first ? `${first}, ` : "";
  const P = { ink: "#3A2B30", brand: "#D45D79", deep: "#A8425C", purple: "#7E4FB5", line: "#F1E4E7" };
  const para = { fontSize: 17, lineHeight: 1.55, margin: "0 0 12px", color: P.ink };
  const hl = { color: P.purple, fontWeight: 700 };
  const btn = (outline) => ({ display: "block", width: "100%", textAlign: "center", background: outline ? "#fff" : P.brand, color: outline ? P.deep : "#fff", fontSize: 18, fontWeight: 700, borderRadius: 14, padding: 14, border: outline ? `2px solid ${P.brand}` : "none", boxShadow: outline ? "none" : "0 4px 12px rgba(212,93,121,.35)", textDecoration: "none", boxSizing: "border-box", fontFamily: fontStack });
  const recap = stats && stats.length > 0 && (
    <p data-cont="stats" style={{ ...para, margin: "14px 0 16px" }}>
      <b style={{ display: "block", marginBottom: 2 }}>הנה כמה דברים חשובים שהשגת עד כה:</b>
      {stats.map((s, i) => <span key={s.label}>{i > 0 && " · "}<b style={{ color: P.brand, whiteSpace: "nowrap" }}>{s.n} {s.label}</b></span>)}
    </p>
  );
  const Ck = () => <span style={{ flex: "none", width: 22, height: 22, borderRadius: "50%", background: P.brand, color: "#fff", fontSize: 14, display: "flex", alignItems: "center", justifyContent: "center", marginTop: 1 }}>✓</span>;
  const inc = ["כל האימונים והשיעורים, לחזור אליהם מתי שבא לך", "יומן המעקב, המשימות והמדליות", "מצלמת ארוחה ומקבלת ניתוח תוך שניות", "תזכורת בכל ערב למלא את היומן, שלא נותנת להרגל להתפוגג"];
  const port = <img src="/anat.jpg" alt="ענת הראל" style={{ width: 150, height: 150, borderRadius: "50%", objectFit: "cover", objectPosition: "50% 12%", display: "block", margin: "0 auto 8px", border: "4px solid #fff", boxShadow: "0 4px 14px rgba(168,66,92,.25)", background: "#eee" }} />;
  const until = <div style={{ textAlign: "center", fontSize: 17, fontWeight: 700, color: P.deep, margin: "-4px 0 6px" }}>הגישה שלך לאפליקציה פתוחה עד {contDdMm(end)}</div>;
  const h1 = { fontSize: 27, lineHeight: 1.25, margin: "4px 0 10px", textAlign: "center", color: P.ink, fontWeight: 700 };
  return (
    <div data-cont={variant} style={{ position: variant === "ended" ? "relative" : "absolute", inset: variant === "ended" ? undefined : 0, flex: variant === "ended" ? 1 : undefined, zIndex: 60, background: "#FAF3F4", overflowY: "auto", WebkitOverflowScrolling: "touch", fontFamily: fontStack, direction: "rtl", textAlign: "right" }}>
      <div style={{ padding: "22px 20px 28px", maxWidth: 480, margin: "0 auto" }}>
        {variant !== "ended" && <div onClick={onClose} role="button" style={{ fontSize: 15, color: P.deep, textAlign: "left", marginBottom: 6, cursor: "pointer" }}>✕ סגירה</div>}
        {port}
        {variant === "win" && (<>
          <div style={h1}>{pre}תסתכלי איזו דרך עשית 💜</div>
          {until}
          <p style={{ ...para, textAlign: "center", margin: "4px 0 0" }}>עוד שבוע, ולפני שהוא נגמר רציתי לעצור איתך רגע.</p>
          {recap}
          <p style={para}>עשית מהלך חשוב ביותר לעבר איכות החיים שאת מאחלת לעצמך! אני בטוחה שכבר עכשיו יש לך הרגלים וכלים שרכשת, ואני מזכירה לך שהחלק החשוב הוא <span style={hl}>להתמיד בתרגול, כדי להמשיך ולראות תוצאות.</span></p>
          <p style={para}>בעקבות פניות רבות של בוגרות התוכנית שביקשו להמשיך, יצרתי מסלולי המשך שמיועדים רק למי שעוברת את כל התהליך:</p>
        </>)}
        {variant === "alt" && (<>
          <div style={h1}>{pre}הדרך שלך רק מתחילה 💜</div>
          {until}
          <p style={{ ...para, marginTop: 14 }}>לא הספקת הכל? אני מבינה לגמרי ❤️ לפעמים העומס בחיים מקשה עלינו. זה רק אומר שהתהליך שלך עדיין נמשך, וזה מעולה.</p>
          <p style={para}>בדיוק בשביל זה יצרתי מסלולי המשך: <span style={hl}>כל התכנים, האימונים והכלים נשארים פתוחים לך, בקצב שלך,</span> כדי שתוכלי להשלים את מה שפספסת ולהמשיך מכאן.</p>
        </>)}
        {variant === "renew" && (<>
          <div style={h1}>{pre}בואי לא נעצור עכשיו 💜</div>
          <div style={{ textAlign: "center", fontSize: 17, fontWeight: 700, color: P.deep, margin: "-4px 0 6px" }}>הגישה שלך פתוחה עד {contDdMm(end)}</div>
          <p style={{ ...para, marginTop: 14 }}>היומן, האימונים וההרגלים שבנית מחכים לך גם בחודשים הבאים.</p>
          <p style={para}>בחירה אחת, וממשיכות בלי הפסקה.</p>
        </>)}
        {variant === "ended" && (<>
          <div style={h1}>{pre}הגישה שלך לאפליקציה הסתיימה ב-{contDdMm(end)}<span style={{ color: P.purple, display: "block", fontSize: 25, marginTop: 6 }}>רוצה להמשיך ליהנות מכל התכנים והאפליקציה? 💜</span></div>
          <p style={{ ...para, marginTop: 14 }}>כל מה שבנית כאן מחכה לך: היומן, המדליות וההרגלים שרכשת. ואני מזכירה לך שהחלק החשוב הוא <span style={hl}>להתמיד בתרגול, כדי להמשיך ולראות תוצאות.</span></p>
          <p style={para}>בשביל זה יצרתי מסלולי המשך שמיועדים רק לבוגרות התוכנית:</p>
        </>)}
        <div style={{ background: "#fff", borderRadius: 16, padding: "12px 16px", margin: "8px 0 18px", border: `1px solid ${P.line}` }}>
          {inc.map((t) => <div key={t} style={{ fontSize: 16.5, padding: "6px 0", display: "flex", gap: 10, alignItems: "flex-start", color: P.ink, lineHeight: 1.45 }}><Ck /><span>{t}</span></div>)}
        </div>
        <div style={{ background: "#fff", borderRadius: 18, padding: 16, margin: "0 0 14px", border: `2.5px solid ${P.brand}`, position: "relative" }}>
          <span style={{ position: "absolute", top: -13, right: 16, background: P.brand, color: "#fff", fontSize: 13.5, fontWeight: 700, borderRadius: 999, padding: "4px 12px" }}>המשתלם ביותר</span>
          <div style={{ fontSize: 17, fontWeight: 700, marginBottom: 6, color: P.ink }}>חבילת חצי שנה</div>
          <div style={{ fontSize: 30, fontWeight: 800, color: P.ink }}>299 ₪</div>
          <div style={{ fontSize: 15, margin: "4px 0 12px", lineHeight: 1.45, color: P.ink }}>במקום 414 ₪ בתשלום חודשי · <b>חוסכת 115 ₪</b><br /><b>299 ₪ על כל חצי השנה</b>, אפשר בתשלומים<br />בסוף חצי השנה החבילה לא מתחדשת מעצמה, ותוכלי לבחור אם להמשיך</div>
          <a data-cont="pay-half" onClick={() => contEv("half", email)} href={contPayUrl("half", pay)} target="_blank" rel="noopener noreferrer" style={btn(false)}>כן, אני ממשיכה לחצי שנה</a>
        </div>
        <div style={{ background: "#fff", borderRadius: 18, padding: 16, margin: "0 0 14px", border: `1.5px solid ${P.line}` }}>
          <div style={{ fontSize: 17, fontWeight: 700, marginBottom: 6, color: P.ink }}>חודשי</div>
          <div style={{ fontSize: 30, fontWeight: 800, color: P.ink }}>69 ₪ <span style={{ fontSize: 17, fontWeight: 400 }}>לחודש</span></div>
          <div style={{ fontSize: 15, margin: "4px 0 12px", lineHeight: 1.45, color: P.ink }}>בהוראת קבע. מתחדש אוטומטית כל חודש, עד שתבטלי.<br />בלי התחייבות. ביטול בלחיצה, מתוך הפרופיל.</div>
          <a data-cont="pay-monthly" onClick={() => contEv("monthly", email)} href={contPayUrl("monthly", pay)} target="_blank" rel="noopener noreferrer" style={btn(true)}>כן, אני ממשיכה במנוי חודשי</a>
        </div>
        <div style={{ marginTop: 18, textAlign: "center" }}>
          <div style={{ fontSize: 18, fontWeight: 700, marginBottom: 8, color: P.ink }}>יש לך שאלה?</div>
          <a data-cont="wa" onClick={() => contEv("wa", email)} href={CONT_WA} target="_blank" rel="noopener noreferrer" style={{ display: "inline-flex", alignItems: "center", gap: 8, background: "#25D366", color: "#fff", fontSize: 16.5, fontWeight: 700, borderRadius: 999, padding: "11px 20px", textDecoration: "none" }}><MessageCircle size={18} /> לשאלה בוואטסאפ</a>
        </div>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 12, margin: "20px 0 6px" }}>
          <img src="/anat.jpg" alt="" style={{ width: 56, height: 56, borderRadius: "50%", objectFit: "cover", objectPosition: "50% 12%", border: "3px solid #fff", boxShadow: "0 2px 8px rgba(0,0,0,.15)" }} />
          <span style={{ fontSize: 24, fontWeight: 700, color: P.deep, fontStyle: "italic" }}>ענת הראל 💜</span>
        </div>
        {variant === "ended"
          ? <div style={{ marginTop: 14 }}><Btn variant="ghost" onClick={onPaid}>כבר שילמתי, להיכנס</Btn></div>
          : <div onClick={onLater} role="button" style={{ textAlign: "center", fontSize: 15, textDecoration: "underline", marginTop: 6, color: P.ink, cursor: "pointer" }}>אחר כך</div>}
      </div>
    </div>
  );
}

const contFromGate = (d) => {
  // v9.08: מי שהמנוי שלה נגמר אחרי סוף התוכנית ראתה את תאריך סוף התוכנית. היום האחרון
  // שבאמת הייתה לה גישה הוא המאוחר מבין השניים.
  if (!d || d.reason !== "expired" || !d.cont || !d.cont.end) return null;
  const u = d.hadSub && d.hadSub.until;
  return /^\d{4}-\d{2}-\d{2}$/.test(String(u || "")) && u > d.cont.end ? { ...d.cont, end: u } : d.cont;
};
function AccessGate({ status, reason, email, setEmail, name, setName, onSubmit, onRetry, msg, notice, attempts = 0, agree, setAgree, backDate = "", contEnded = null }) {
  // **מסלולי ההמשך, v8.89:** מי שהגישה שלה נגמרה ויש לה מסלול המשך מקבלת את ההצעה
  // במקום "תקופת השימוש הסתיימה".
  if (status === "denied" && reason === "expired" && contEnded) return <ContOffer variant="ended" {...contEnded} />;
  // A woman on a freeze is not refused, she is waiting, and the screen has to sound like it.
  if (reason === "frozen") {
    return (
      <div style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: "24px 28px", textAlign: "center", fontFamily: fontStack }}>
        <div style={{ width: 64, height: 64, borderRadius: "50%", background: C.brandBg, display: "flex", alignItems: "center", justifyContent: "center", marginBottom: 16 }}><Clock size={28} color={C.brand} /></div>
        <div style={{ fontSize: 22, fontWeight: 700, color: C.ink, marginBottom: 10 }}>התוכנית שלך בהקפאה 🌸</div>
        <p style={{ fontSize: 16, color: C.sub, lineHeight: 1.7, margin: "0 0 14px", maxWidth: 340 }}>
          {backDate
            ? <>שמרנו לך את המקום, ואנחנו נתראה כאן ביום ראשון <b style={{ color: C.ink }}>{ilDate(backDate)}</b>. הכל ממשיך בדיוק מהמקום שסיכמנו.</>
            : <>שמרנו לך את המקום, והכל ממשיך בדיוק מהמקום שסיכמנו. <b style={{ color: C.ink }}>חשוב שתעדכני אותנו בהקדם מתי נוח לך לחזור</b>, כדי שנשמור לך מקום בקבוצה המתאימה.</>}
        </p>
        <p style={{ fontSize: 15.5, color: C.sub, lineHeight: 1.7, margin: 0, maxWidth: 340 }}>ענת</p>
        <a href={`https://wa.me/972547304177?text=${encodeURIComponent(backDate ? "היי, יש לי שאלה על ההקפאה שלי" : "היי, אני רוצה לעדכן מתי אני חוזרת מההקפאה")}`} target="_blank" rel="noopener noreferrer" style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, background: "#25D366", color: "#fff", borderRadius: 12, padding: "13px 22px", fontSize: 15.5, fontWeight: 700, textDecoration: "none", marginTop: 22 }}>
          <MessageCircle size={19} /> {backDate ? "יש לי שאלה" : "לעדכן מתי אני חוזרת"}
        </a>
      </div>
    );
  }
  const deniedText = reason === "fetch_failed"
    ? "תקלה טכנית זמנית, נסי שוב בעוד רגע."
    : reason === "device_limit"
    ? "המייל שלך כבר מחובר בשני מכשירים. ניתן להשתמש ב-MyPrime בו-זמנית בשני מכשירים בלבד. התנתקי במכשיר אחר ונסי שוב, או פני למנהלת התוכנית."
    : reason === "expired"
    ? "תקופת השימוש באפליקציה הסתיימה. תודה שהיית חלק מהמסע שלנו 💜"
    : reason === "cancelled"
    ? "המנוי שלך בתוכנית אינו פעיל. אם לדעתך מדובר בטעות, פני בבקשה לצוות הטכני בווטסאפ 0547304177 או במייל support@myprime.co.il."
    : "המייל הזה לא נמצא ברשימת המשתתפות בתוכנית. אם את רשומה לתוכנית, או שיש בעיה - פני בבקשה לצוות הטכני בווטסאפ 0547304177 או במייל support@myprime.co.il.";
  const locked = reason === "not_registered" && attempts >= 5;
  return (
    <div style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: "24px 28px", textAlign: "center", fontFamily: fontStack }}>
      <div style={{ width: 64, height: 64, borderRadius: "50%", background: C.brandBg, display: "flex", alignItems: "center", justifyContent: "center", marginBottom: 16 }}><Sparkles size={28} color={C.brand} /></div>
      <div style={{ fontSize: 23, fontWeight: 600, color: C.ink, marginBottom: 6 }}>{name.trim() ? `היי ${name.trim()}!` : "ברוכה הבאה ל-MyPrime"}</div>
      {notice && <div style={{ fontSize: 15, lineHeight: 1.6, background: C.brandBg, color: C.brandD, padding: "10px 12px", borderRadius: 12, margin: "4px 0 10px" }}>{notice}</div>}
      {status === "checking" && (
        <><Loader size={26} color={C.brand} className="spin" style={{ marginTop: 18 }} /><div style={{ fontSize: 15, color: C.sub, marginTop: 12 }}>מאמתת את ההרשמה לתוכנית…</div></>
      )}
      {status === "form" && (
        <>
          <p style={{ fontSize: 15, color: C.sub, lineHeight: 1.6, margin: "0 0 16px" }}>הזיני שם פרטי והמייל שאיתו נרשמת לתוכנית.</p>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="שם פרטי" style={{ width: "100%", border: `1px solid ${C.line}`, borderRadius: 12, padding: "12px 14px", fontSize: 17, fontFamily: fontStack, color: C.ink, outline: "none", boxSizing: "border-box", textAlign: "center", marginBottom: 10 }} />
          <input value={email} onChange={(e) => setEmail(e.target.value)} onKeyDown={(e) => e.key === "Enter" && onSubmit()} type="email" inputMode="email" placeholder="המייל איתו נרשמת לתוכנית" style={{ width: "100%", border: `1px solid ${C.line}`, borderRadius: 12, padding: "12px 14px", fontSize: 17, fontFamily: fontStack, color: C.ink, outline: "none", boxSizing: "border-box", textAlign: "center", marginBottom: 12, direction: "ltr" }} />
          <div style={{ fontSize: 12.5, color: C.ink, lineHeight: 1.7, textAlign: "right", marginBottom: 4 }}>
            <Lock size={13} style={{ display: "inline", verticalAlign: "-2px", marginInlineEnd: 5 }} />
            מיי פריים ה.ד.ס בע"מ ("החברה") אינה אוספת מידע אישי אודות המשתמשות באפליקציה והמידע אינו נשמר במאגרי החברה. החברה אוספת נתוני שימוש באפליקציה בלבד. החברה עושה שימוש באפליקציה בהתאם להוראות מדיניות העוגיות. ככל שמשתמשת תמסור לחברה מידע אישי, החברה תאסוף ותעבד מידע אישי אודותיה בהתאם להוראות מדיניות הפרטיות של החברה, כפי שמופיעה באתר.
          </div>
          <div onClick={() => setAgree(!agree)} style={{ display: "flex", alignItems: "center", gap: 10, cursor: "pointer", padding: "10px 0 12px", textAlign: "right" }}>
            <div style={{ width: 22, height: 22, borderRadius: 6, border: `2px solid ${agree ? C.brand : C.line}`, background: agree ? C.brand : "transparent", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>{agree && <Check size={14} color="#fff" />}</div>
            <span style={{ fontSize: 14.5, color: C.ink, lineHeight: 1.5 }}>קראתי ואני מאשרת את <a href={PRIVACY_URL} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} style={{ color: C.brandD, textDecoration: "underline" }}>מדיניות הפרטיות</a> ו<a href={COOKIE_URL} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} style={{ color: C.brandD, textDecoration: "underline" }}>מדיניות העוגיות</a></span>
          </div>
          <div style={{ width: "100%" }}><Btn onClick={onSubmit}>כניסה</Btn></div>
          {msg && <div style={{ fontSize: 14, color: C.amber, marginTop: 12, lineHeight: 1.5 }}>{msg}</div>}
        </>
      )}
      {status === "denied" && (
        <>
          <div style={{ fontSize: 15, lineHeight: 1.7, margin: "12px 0 18px", background: C.amberBg, color: C.amber, padding: 12, borderRadius: 12 }}>{deniedText}</div>
          {reason !== "expired" && reason !== "cancelled" && !locked && <div style={{ width: "100%" }}><Btn variant="ghost" onClick={onRetry}>נסי שוב / כתובת אחרת</Btn></div>}
        </>
      )}
    </div>
  );
}

// Shown once per session, not once ever: the disclaimer is a safety notice, and module
// scope means it comes back when the app is reloaded. Asking her the same thing before
// every single question was the complaint.
let recIntroSeen = false;
// **השיחה נזכרת כל עוד האפליקציה פתוחה.** רון, 9 בספטמבר 2026: "מקבל המלצה, לא
// לוחץ על שום המלצה, יוצא החוצה והשיחה נמחקה." המסך השני, "ספרי לי מה אכלת",
// כבר עושה בדיוק את זה מ-v4.81 דרך aiSession, וכאן זה מעולם לא הוכנס.
// נמחק ברגע שהיא באמת רשמה מנה ליומן, כי אז השיחה הסתיימה.
let recSession = null;

function RecommendModal({ remainingKcal, remainingProtein, profile, setProfile, mealsHad, proteinFocus, onLog, onClose, onGoProfile, backRef }) {
  const [stage, setStage] = useState(recSession ? recSession.stage : (recIntroSeen ? "confirm" : "intro"));
  const [msgs, setMsgs] = useState(() => (recSession && recSession.msgs) || []);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState(false);
  // A cut-off / unreadable answer is a different failure from a dead connection, and the
  // connection message points at Vercel, which means nothing to her.
  const [badAnswer, setBadAnswer] = useState(false);
  // הודעת המכסה מהשרת. עד v9.52 המסך הציג במקומה את הודעת התקלה הטכנית.
  const [limitMsg, setLimitMsg] = useState("");
  const [pending, setPending] = useState(null);
  const [logMsgs, setLogMsgs] = useState([]);
  const [logInput, setLogInput] = useState("");
  const [logLoading, setLogLoading] = useState(false);
  const [logErr, setLogErr] = useState(false);
  const [logItems, setLogItems] = useState(null);
  const [logMeal, setLogMeal] = useState("בוקר");
  const [logged, setLogged] = useState(false);
  const endRef = useRef(null);
  const inputRef = useRef(null);
  useEffect(() => { const el = inputRef.current; if (el) { el.style.height = "auto"; el.style.height = Math.min(el.scrollHeight, 96) + "px"; } }, [input]);
  // Every answer is kept, not just the latest: she may scroll back and take an idea from
  // an earlier round after seeing the newer ones.
  const [replies, setReplies] = useState(() => (recSession && recSession.replies) || []);
  const lastAnswerRef = useRef(null);
  const listRef = useRef(null);
  const roundsRef = useRef(0);
  // A long answer used to be scrolled past: jumping to the bottom of the list left its last
  // line on screen, so she had to scroll up to find where it started. Land on the question
  // she just asked instead, and fall back to the bottom only for her own messages, the
  // typing indicator and the logging flow. The jump is done on the list's own scrollTop,
  // not with scrollIntoView, which also moves every scrollable ancestor. It fires only when
  // a round was actually added, so a failed answer never drags her back to an older one.
  useEffect(() => {
    if (!loading && replies.length && replies.length !== roundsRef.current) {
      roundsRef.current = replies.length;
      const c = listRef.current, el = lastAnswerRef.current;
      if (c && el) {
        c.scrollTo({ top: c.scrollTop + el.getBoundingClientRect().top - c.getBoundingClientRect().top - 8, behavior: "smooth" });
        return;
      }
    }
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [msgs, replies, loading, logMsgs, logLoading, logItems, logged]);
  const ctx = { proteinFocus };

  const diet = profile.diet || [];
  const allergies = profile.allergies || [];
  const dislikes = (profile.dislikes || "").trim();
  // One free-text ask covering both what she feels like and what she actually has, instead
  // of a row of chips plus two more fields. Local state, so it clears every time the sheet
  // opens: a fridge from last week produces worse ideas than no fridge at all.
  const [ask, setAsk] = useState("");
  // The recommender answers as {intro, options[], note} so each idea can be its own card
  // with a choose button. replies holds every parsed answer; chosen holds the one she picked,
  // with an editable weight, before it goes to the diary.
  const [chosen, setChosen] = useState(null);
  // אותם שני שומרים של מסך הכמות בהוספת מזון (v6.89 ו-v6.90), כאן על האופציה
  // שהיא בחרה. **ההבדל היחיד הוא מאיפה הגיע המספר:** בחיפוש הוא של המאגר, וכאן
  // הוא ההערכה של הבינה למנה שהיא עצמה הציעה. בשני המקרים הוא לא נבחר על ידה.
  const [chosenTouched, setChosenTouched] = useState(false);
  const [chosenAsked, setChosenAsked] = useState(false);
  const [exitAsked, setExitAsked] = useState(false);
  const [qtyWarn, setQtyWarn] = useState(false);
  const [exitWarn, setExitWarn] = useState(false);
  const [prefsHint, setPrefsHint] = useState(false); // popup pointing her at the profile
  const customSens = (profile.dislikes || "").split(",").map((s) => s.trim()).filter(Boolean);
  const avoidAll = [...allergies, ...customSens].filter(Boolean);

  // נזכר כל עוד האפליקציה פתוחה, בדיוק כמו aiSession במסך השני. יציאה בטעות
  // אינה מוחקת את הרעיונות, והם חוזרים בפתיחה הבאה.
  useEffect(() => { if (stage === "chat") recSession = { stage, msgs, replies }; }, [stage, msgs, replies]);
  const run = async (history, isRetry) => {
    setLoading(true); setErr(false); setBadAnswer(false); setLimitMsg("");
    const r = await aiMealChat(history, ctx);
    if (r.limit) { setLoading(false); setLimitMsg(r.message || "הגעת למכסת הפעולות להיום."); return; }
    if (r.error || !r.text) { setLoading(false); setErr(true); return; }
    // An unreadable answer must never be printed as-is: it is JSON, and she saw it once.
    // It also never joins the history, so the next turn is not built on top of it. A short
    // follow-up like "I do not have that" sometimes makes the model answer in plain prose
    // instead of the structure, and asking again is enough - so ask again, once, silently.
    // An off-topic message gets the fixed sentence and NO options, on purpose. That is valid
    // JSON with an empty options array, so it must be told apart from an answer that simply
    // failed to parse - otherwise the deliberate refusal would land on the error path.
    const clean = extractAiJson(r.text);
    const refusal = clean && Array.isArray(clean.options) && clean.options.length === 0 && String(clean.intro || "").trim();
    const data = refusal ? { intro: clean.intro, options: [], note: "" } : parseMealOptions(r.text);
    if (!data) {
      if (!isRetry) { run(history, true); return; }
      setLoading(false); setBadAnswer(true); return;
    }
    setLoading(false);
    setMsgs([...history, { role: "assistant", content: r.text }]);
    const lastUser = [...history].reverse().find((m) => m.role === "user");
    setReplies((rs) => [...rs, { ask: rs.length ? (lastUser ? lastUser.content : "") : "", data, leftNote: r.left === AI_LEFT_WARN_AT }]);
  };
  const startChat = () => {
    const avoidList = [...allergies, ...(dislikes ? [dislikes] : [])].filter(Boolean);
    const seed = `הקשר: נשארו לי כ-${Math.max(0, Math.round(remainingKcal))} קלוריות להיום`
      + (proteinFocus && remainingProtein > 0 ? `, ונותרו כ-${Math.round(remainingProtein)} ג׳ חלבון ליעד` : "")
      + (diet.length ? `. סגנון תזונה: ${diet.join(", ")}` : "")
      + (avoidList.length ? `. חשוב מאוד - יש לי רגישות/אלרגיה, ואסור בשום אופן להציע לי מאכלים שמכילים: ${avoidList.join(", ")}. אם רעיון כולל אחד מהם, אל תציעי אותו בכלל, ותמיד הזכירי לי בעדינות לבדוק את רשימת הרכיבים המלאה לפני האכילה - כי לפעמים גם AI טועה.` : "")
      + (mealsHad ? `. כבר אכלתי היום: ${mealsHad}` : "")
      + (ask.trim() ? `. מה שאני מחפשת ומה שיש לי בבית: ${ask.trim()}. העדיפי רעיונות שאפשר להכין ממה שיש לי, ואם חסר משהו קטן צייני את זה.` : "")
      + ". מה כדאי לי לאכול עכשיו? תני לי כמה רעיונות ושאלי מה דעתי.";
    const h = [{ role: "user", content: seed }];
    setMsgs(h); setStage("chat"); run(h);
  };

  const sendText = (t) => {
    const text = (t || "").trim();
    if (!text || loading) return;
    const next = [...msgs, { role: "user", content: text }];
    setMsgs(next); setInput(""); run(next);
    const existing = [...diet, ...allergies, ...(dislikes ? dislikes.split(/[,،]/).map((s) => s.trim()).filter(Boolean) : [])];
    const local = localPrefs(text, existing);
    if (local.diet.length || local.avoid.length) setPending(local);
    extractPreferences(text, existing).then((p) => {
      const mDiet = [...new Set([...local.diet, ...((p.diet || []).filter((d) => !existing.includes(d)))])];
      const mAvoid = [...new Set([...local.avoid, ...((p.avoid || []).filter((a) => !existing.includes(a)))])];
      if (mDiet.length || mAvoid.length) setPending({ diet: mDiet, avoid: mAvoid });
    });
  };
  const savePending = () => {
    if (!pending) return;
    const dietIds = DIET_OPTIONS.map((d) => d.id);
    const newDiet = (pending.diet || []).filter((d) => dietIds.includes(d) && !diet.includes(d));
    const newAllerg = (pending.avoid || []).filter((a) => SENSITIVITY_OPTIONS.includes(a) && !allergies.includes(a));
    const restAvoid = (pending.avoid || []).filter((a) => !SENSITIVITY_OPTIONS.includes(a));
    const newDislikes = [dislikes, ...restAvoid].filter(Boolean).join(", ");
    setProfile({ ...profile, diet: [...diet, ...newDiet], allergies: [...allergies, ...newAllerg], dislikes: newDislikes });
    setPending(null);
  };

  const defaultMeal = () => { const h = new Date().getHours(); if (h < 11) return "בוקר"; if (h < 16) return "צהריים"; if (h < 21) return "ערב"; return "נשנושים"; };
  const runLog = async (history) => {
    setLogLoading(true); setLogErr(false);
    const r = await aiNutritionChat(history.map((m) => ({ role: m.role, content: m.content })));
    setLogLoading(false);
    if (!r.reply && (!r.items || !r.items.length)) { setLogErr(true); return; }
    setLogMsgs([...history, { role: "assistant", content: r.reply }]);
    setLogItems(r.done && r.items && r.items.length ? r.items : null);
  };
  const startLog = () => {
    const last = [...msgs].reverse().find((m) => m.role === "assistant");
    const ctxText = last ? last.content : "";
    const seed = "אני רוצה להוסיף ליומן משהו מתוך מה שהצעת לי. "
      + (ctxText ? "ההצעות שלך היו: " + ctxText + " " : "")
      + "אם לא ברור מה בדיוק אכלתי או באיזו כמות - שאלי אותי שאלה אחת בכל פעם, ואז סכמי לרישום.";
    const h = [{ role: "user", content: seed }];
    setLogMsgs(h); setLogItems(null); setLogged(false); setLogMeal(defaultMeal()); setStage("log"); runLog(h);
  };
  const sendLog = (t) => {
    const text = (t || "").trim();
    if (!text || logLoading) return;
    const next = [...logMsgs, { role: "user", content: text }];
    setLogMsgs(next); setLogInput(""); setLogItems(null); runLog(next);
  };
  // The amount she picks is set the same way as everywhere else in the app: a measure chip
  // (portion, cup, spoon...) plus a counter, not a raw number of grams. "מנה" is the
  // serving the AI suggested, so the sheet opens on exactly what it offered her.
  const pickOption = (o) => {
    const unit = o.unit === "ml" ? "ml" : "g";
    const serv = o.grams || 100;
    const seen = {};
    const units = [];
    for (const m of [{ label: "מנה", g: serv }, ...measuresForUnit(unit)]) {
      if (m.g > 1 && !seen[m.label]) { seen[m.label] = 1; units.push(m); }
    }
    // אופציה חדשה היא שאלה חדשה, בדיוק כמו מזון חדש בהוספת מזון.
    setChosenTouched(false); setChosenAsked(false); setExitAsked(false);
    setChosen({ ...o, unit, baseGrams: serv, grams: serv, units, qUnit: units[0], meal: defaultMeal() });
  };
  // The AI's numbers are for the weight it suggested, so rescale when she changes it.
  const scaled = (o) => {
    const base = o.baseGrams || o.grams || 1;
    const f = base ? (o.grams || 0) / base : 1;
    const r = (v) => Math.round((v || 0) * f);
    return { kcal: r(o.kcal), p: r(o.p), f: r(o.f), c: r(o.c) };
  };
  // **"ביטול" הוא בחירה מפורשת ולכן אינו שואל.** מה שכן שואל הוא הקשה מחוץ
  // לחלונית וכפתור החזרה של הטלפון, ששם היא לא אמרה שהיא מוותרת. פעם אחת לכל
  // אופציה, כמו בהוספת מזון.
  const unsavedChosen = () => !!chosen && !exitAsked;
  const askExitChosen = () => { setExitAsked(true); setExitWarn(true); };
  const closeChosen = () => { if (unsavedChosen()) { askExitChosen(); return; } setChosen(null); };
  // כפתור החזרה של הטלפון, שכבה אחת בכל לחיצה. בלי זה לחיצה אחת מתוך חלונית
  // הכמות סגרה את כל המסך ומחקה איתו את השיחה שבה היא קיבלה את הרעיונות. זה
  // בדיוק הדפוס של v5.27 ושל v6.72, ואותה פונקציה שהחלונית עצמה קוראת לה.
  useEffect(() => {
    if (!backRef) return undefined;
    backRef.current = () => {
      if (qtyWarn) { setQtyWarn(false); return true; }
      if (exitWarn) { setExitWarn(false); return true; }
      if (chosen) { closeChosen(); return true; }
      return false;
    };
    return () => { backRef.current = null; };
  });
  const logChosen = () => {
    if (!chosen) return;
    recSession = null; // נרשמה מנה ליומן, ולכן השיחה הסתיימה והבאה מתחילה נקייה
    const v = scaled(chosen);
    onLog([{ meal: chosen.meal, name: chosen.name, g: chosen.grams, unit: chosen.unit || "g", source: "estimated", kcal: v.kcal, p: v.p, f: v.f, c: v.c, servingG: chosen.grams || 1 }]);
    setChosen(null);
    onClose();
  };
  const doLog = () => {
    if (!logItems || !logItems.length) return;
    onLog(logItems.map((it) => ({ meal: logMeal, name: it.name, g: it.grams, unit: it.unit || "g", source: it.source || "estimated", kcal: it.kcal, p: it.p, f: it.f, c: it.c })));
    setLogged(true);
  };

  const visible = msgs.slice(1); // hide the synthetic opening prompt
  const hasAvoid = allergies.length > 0 || dislikes.length > 0;

  return (
    <SheetShell title="מה כדאי לאכול?" onClose={onClose}>
      {stage === "intro" ? (
        <div>
          <div style={{ background: C.bg, borderRadius: 12, padding: "12px 13px", marginBottom: 12 }}>
            <div style={{ fontSize: 14, color: C.sub, lineHeight: 1.7 }}>
              <div style={{ fontWeight: 600, color: C.ink, marginBottom: 4 }}>לפי הפרופיל שלך</div>
              <div>סגנון תזונה: <span style={{ color: C.ink }}>{diet.length ? diet.join(", ") : "אין עדיפות תזונה"}</span></div>
              <div>רגישויות: <span style={{ color: C.ink }}>{avoidAll.length ? avoidAll.join(", ") : "אין רגישויות"}</span></div>
            </div>
            <button onClick={() => setPrefsHint(true)} style={{ marginTop: 8, border: "none", background: "transparent", color: C.brandD, fontSize: 14, fontWeight: 600, fontFamily: fontStack, cursor: "pointer", textDecoration: "underline", padding: 0 }}>רוצה לשנות?</button>
          </div>
          <div style={{ fontSize: 13, color: C.amber, background: C.amberBg, padding: 10, borderRadius: 10, marginBottom: 16, lineHeight: 1.5 }}>שימי לב: אני מנוע AI ואני עלולה לטעות. גם כשאתאים לפי הרגישויות שלך, תמיד כדאי לבדוק בעצמך את רשימת הרכיבים המלאה. זה כלי עזר, לא תחליף לבדיקה.</div>
          <Btn onClick={() => { recIntroSeen = true; setStage("confirm"); }}>הבנתי, בואי נתחיל</Btn>
          {prefsHint && (
            <div onClick={() => setPrefsHint(false)} style={{ position: "absolute", inset: 0, background: "rgba(58,43,48,0.45)", display: "flex", alignItems: "center", justifyContent: "center", padding: 24, zIndex: 60 }}>
              <div onClick={(e) => e.stopPropagation()} style={{ background: C.panel, borderRadius: 18, padding: "20px 18px", width: "100%", maxWidth: 320, textAlign: "center", fontFamily: fontStack }}>
                <div style={{ fontSize: 16, color: C.ink, lineHeight: 1.7, marginBottom: 16 }}>לשינוי סגנון תזונה או רגישויות יש לעבור לפרופיל.</div>
                <Btn onClick={() => { setPrefsHint(false); onGoProfile && onGoProfile(); }}>מעבר לפרופיל</Btn>
                <Btn variant="ghost" onClick={() => setPrefsHint(false)} style={{ marginTop: 8 }}>סגירה</Btn>
              </div>
            </div>
          )}
        </div>
      ) : stage === "confirm" ? (
        <div>
          <div style={{ fontSize: 15, color: C.sub, lineHeight: 1.6, marginBottom: 10 }}>ספרי לי מה את רוצה לאכול, מנה עיקרית / ראשונה / קינוח, ומה המצרכים שזמינים לך?</div>
          <textarea value={ask} onChange={(e) => setAsk(e.target.value)} rows={3} placeholder="רשמי כאן" style={{ width: "100%", border: `1.5px solid ${C.brand}`, borderRadius: 10, padding: "11px 12px", fontSize: 15, fontFamily: fontStack, color: C.ink, outline: "none", boxSizing: "border-box", background: C.panel, resize: "none", lineHeight: 1.5, marginBottom: 14 }} />
          <div style={{ marginTop: 16, position: "sticky", bottom: 0, background: C.panel, paddingBottom: 4 }}><Btn onClick={startChat}>קבלי המלצות ←</Btn></div>
          {prefsHint && (
            <div onClick={() => setPrefsHint(false)} style={{ position: "absolute", inset: 0, background: "rgba(58,43,48,0.45)", display: "flex", alignItems: "center", justifyContent: "center", padding: 24, zIndex: 60 }}>
              <div onClick={(e) => e.stopPropagation()} style={{ background: C.panel, borderRadius: 18, padding: "20px 18px", width: "100%", maxWidth: 320, textAlign: "center", fontFamily: fontStack }}>
                <div style={{ fontSize: 16, color: C.ink, lineHeight: 1.7, marginBottom: 16 }}>לשינוי סגנון תזונה או רגישויות יש לעבור לפרופיל.</div>
                <Btn onClick={() => { setPrefsHint(false); onGoProfile && onGoProfile(); }}>מעבר לפרופיל</Btn>
                <Btn variant="ghost" onClick={() => setPrefsHint(false)} style={{ marginTop: 8 }}>סגירה</Btn>
              </div>
            </div>
          )}
        </div>
      ) : stage === "log" ? (
      <div style={{ display: "flex", flexDirection: "column", height: 400 }}>
        <div style={{ flex: 1, overflowY: "auto", paddingBottom: 8 }}>
          {visible.map((m, i) => (
            <div key={"sug" + i} style={{ display: "flex", justifyContent: m.role === "user" ? "flex-start" : "flex-end", marginBottom: 8, opacity: 0.5 }}>
              <div style={{ maxWidth: "84%", fontSize: 15, lineHeight: 1.5, padding: "9px 12px", borderRadius: 14, whiteSpace: "pre-wrap", background: m.role === "user" ? C.brand : C.bg, color: m.role === "user" ? "#fff" : C.ink }}>{m.content}</div>
            </div>
          ))}
          {visible.length > 0 && <div style={{ textAlign: "center", fontSize: 13, color: C.faint, margin: "2px 0 12px" }}>- מוסיפים ליומן -</div>}
          {logMsgs.slice(1).map((m, i) => (
            <div key={i} style={{ display: "flex", justifyContent: m.role === "user" ? "flex-start" : "flex-end", marginBottom: 8 }}>
              <div style={{ maxWidth: "84%", fontSize: 16, lineHeight: 1.55, padding: "10px 13px", borderRadius: 14, whiteSpace: "pre-wrap", background: m.role === "user" ? C.brand : C.bg, color: m.role === "user" ? "#fff" : C.ink }}>{m.content}</div>
            </div>
          ))}
          {logLoading && <div style={{ display: "flex", justifyContent: "flex-end" }}><div style={{ fontSize: 16, padding: "9px 12px", borderRadius: 14, background: C.bg, color: C.faint }}>רושמת…</div></div>}
          {logErr && <div style={{ fontSize: 14, color: C.amber, background: C.amberBg, padding: 12, borderRadius: 10, lineHeight: 1.6 }}>החיבור ל-AI לא עבד כרגע. נסי שוב.</div>}
          {logItems && !logged && (
            <div style={{ border: `1px solid ${C.line}`, borderRadius: 12, padding: 12, marginTop: 4 }}>
              {logItems.map((it, i) => (
                <div key={i} style={{ display: "flex", justifyContent: "space-between", fontSize: 15, padding: "4px 0", color: C.ink }}>
                  <span>{it.name} · {it.grams} {it.unit === "ml" ? "מ\"ל" : "ג׳"}</span>
                  <span style={{ color: C.sub }}>{it.kcal} קק״ל</span>
                </div>
              ))}
              <div style={{ fontSize: 14, color: C.sub, margin: "10px 0 6px" }}>לאיזו ארוחה?</div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {MEALS.map((m) => (<span key={m} onClick={() => setLogMeal(m)} style={{ fontSize: 14, padding: "5px 11px", borderRadius: 16, cursor: "pointer", background: m === logMeal ? C.brand : "transparent", color: m === logMeal ? "#fff" : C.sub, boxShadow: m === logMeal ? "none" : `inset 0 0 0 1px ${C.line}` }}>{m}</span>))}
              </div>
            </div>
          )}
          {logged && <div style={{ background: "#E7F4EC", color: "#1E8449", borderRadius: 12, padding: 14, marginTop: 6, fontSize: 16, fontWeight: 600, textAlign: "center" }}>✓ נוסף ליומן (וגם למועדפים והאחרונים)</div>}
          <div ref={endRef} />
        </div>
        {logItems && !logged && <div style={{ marginBottom: 8 }}><Btn onClick={doLog}><Check size={15} style={{ verticalAlign: -2, marginLeft: 4 }} /> הוסיפי ל{logMeal}</Btn></div>}
        {logged ? (
          <Btn variant="ghost" onClick={onClose}>סגירה</Btn>
        ) : (
          <div style={{ display: "flex", alignItems: "flex-end", gap: 8, borderTop: `1px solid ${C.line}`, paddingTop: 10 }}>
            <textarea value={logInput} onChange={(e) => setLogInput(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendLog(logInput); } }} disabled={logLoading} rows={1} placeholder={logLoading ? "רגע…" : "תשובה / מה אכלת…"} style={{ flex: 1, minWidth: 0, border: `1px solid ${C.line}`, borderRadius: 20, padding: "10px 14px", fontSize: 16, fontFamily: fontStack, color: C.ink, outline: "none", boxSizing: "border-box", background: logLoading ? C.bg : C.panel, resize: "none", maxHeight: 96, overflowY: "auto", lineHeight: 1.4 }} />
            <button onClick={() => sendLog(logInput)} disabled={logLoading} style={{ width: 40, height: 40, borderRadius: "50%", border: "none", background: C.brand, color: "#fff", cursor: "pointer", flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", opacity: logLoading ? 0.5 : 1 }}><Send size={18} /></button>
          </div>
        )}
      </div>
      ) : (
      <div style={{ display: "flex", flexDirection: "column", height: 400 }}>
        <div ref={listRef} style={{ flex: 1, overflowY: "auto", paddingBottom: 8 }}>
          {(() => { let optNo = 0; return replies.map((rp, ri) => { const firstNo = optNo; optNo += rp.data.options.length; return (
            <div key={ri} ref={ri === replies.length - 1 ? lastAnswerRef : null} style={{ borderTop: ri ? `1px solid ${C.line}` : "none", paddingTop: ri ? 14 : 0 }}>
              {rp.ask && (
                <div style={{ display: "flex", justifyContent: "flex-start", marginBottom: 10 }}>
                  <div style={{ maxWidth: "84%", fontSize: 15, lineHeight: 1.5, padding: "8px 12px", borderRadius: 14, background: C.brand, color: "#fff" }}>{rp.ask}</div>
                </div>
              )}
              {rp.data.intro && <div style={{ fontSize: 16, color: C.ink, lineHeight: 1.6, marginBottom: 12, whiteSpace: "pre-wrap" }}>{rp.data.intro}</div>}
              {rp.data.options.map((o, i) => (
                <div key={i} style={{ border: `1px solid ${C.line}`, borderRadius: 14, padding: "12px 13px", marginBottom: 10 }}>
                  <div style={{ fontSize: 13, fontWeight: 700, color: C.brandD, marginBottom: 3 }}>אופציה {firstNo + i + 1}</div>
                  <div style={{ fontSize: 17, fontWeight: 700, color: C.ink, lineHeight: 1.4 }}>{o.name}</div>
                  {o.desc && <div style={{ fontSize: 15, color: C.sub, lineHeight: 1.55, marginTop: 4 }}>{o.desc}</div>}
                  <div style={{ fontSize: 13.5, color: C.faint, marginTop: 6 }}>
                    {o.grams ? `${o.grams} ${unitLabelFor(o.unit)}` : ""}{o.grams && o.kcal ? " · " : ""}{o.kcal ? `~${o.kcal} קק״ל` : ""}
                    {proteinFocus && o.p ? ` · ${o.p} גרם חלבון` : ""}
                  </div>
                  <div style={{ marginTop: 10 }}>
                    <Btn onClick={() => pickOption(o)}>בחרי את זו</Btn>
                  </div>
                </div>
              ))}
              {rp.data.note && <div style={{ fontSize: 15, color: C.sub, lineHeight: 1.55, marginTop: 4, marginBottom: 10 }}>{rp.data.note}</div>}
              {rp.leftNote && <div data-ai-left style={{ fontSize: 14, color: C.sub, lineHeight: 1.55, marginBottom: 10, whiteSpace: "pre-line" }}>{AI_LEFT_NOTE}</div>}
            </div>
          ); }); })()}
          {loading && <div style={{ display: "flex", justifyContent: "flex-end" }}><div style={{ fontSize: 16, padding: "9px 12px", borderRadius: 14, background: C.bg, color: C.faint }}>חושבת על רעיונות…</div></div>}
          {err && <div style={{ fontSize: 14, color: C.amber, background: C.amberBg, padding: 12, borderRadius: 10, lineHeight: 1.6 }}>החיבור ל-AI לא עבד כרגע. ודאי שמפתח ה-API מוגדר ב-Vercel ושיש קרדיט בחשבון, ונסי שוב.</div>}
          {limitMsg && <div data-ai-limit style={{ fontSize: 15, color: C.ink, background: C.amberBg, padding: 12, borderRadius: 10, lineHeight: 1.6, whiteSpace: "pre-line" }}>{limitMsg}</div>}
          {badAnswer && <div style={{ fontSize: 14, color: C.amber, background: C.amberBg, padding: 12, borderRadius: 10, lineHeight: 1.6 }}>רגע, לא הצלחתי להביא את הרעיונות במלואם 🙂 אפשר לנסות שוב.</div>}
          <div ref={endRef} />
        </div>


        {!loading && (
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8 }}>
            <span onClick={() => sendText("אני רוצה משהו אחר")} style={{ fontSize: 14, padding: "6px 12px", borderRadius: 16, cursor: "pointer", color: C.brandD, boxShadow: `inset 0 0 0 1px ${C.line}` }}>אני רוצה משהו אחר</span>
            <span onClick={() => sendText("אין לי את המצרכים האלה בבית")} style={{ fontSize: 14, padding: "6px 12px", borderRadius: 16, cursor: "pointer", color: C.brandD, boxShadow: `inset 0 0 0 1px ${C.line}` }}>אין לי את זה</span>
          </div>
        )}

        {pending && (
          <div style={{ background: C.brandBg, border: `1px solid ${C.brand}`, borderRadius: 12, padding: "10px 12px", marginBottom: 8 }}>
            <div style={{ fontSize: 14, color: C.ink, marginBottom: 8, lineHeight: 1.5 }}>
              <div style={{ marginBottom: 4 }}>לשמור את זה בפרופיל לפעמים הבאות?</div>
              {(pending.avoid || []).length > 0 && <div>להימנע מ: <b>{pending.avoid.join(", ")}</b></div>}
              {(pending.diet || []).length > 0 && <div>סגנון תזונה: <b>{pending.diet.join(", ")}</b></div>}
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <button onClick={savePending} style={{ border: "none", background: C.brand, color: "#fff", fontFamily: fontStack, fontSize: 14, padding: "7px 16px", borderRadius: 16, cursor: "pointer" }}>שמרי</button>
              <button onClick={() => setPending(null)} style={{ border: `1px solid ${C.line}`, background: "transparent", color: C.sub, fontFamily: fontStack, fontSize: 14, padding: "7px 16px", borderRadius: 16, cursor: "pointer" }}>לא עכשיו</button>
            </div>
          </div>
        )}

        {chosen && (
          <div onClick={closeChosen} style={{ position: "absolute", inset: 0, background: "rgba(58,43,48,0.45)", display: "flex", alignItems: "center", justifyContent: "center", padding: 20, zIndex: 60 }}>
            <div onClick={(e) => e.stopPropagation()} style={{ background: C.panel, borderRadius: 18, padding: "18px 16px", width: "100%", maxWidth: 340, fontFamily: fontStack }}>
              <div style={{ fontSize: 18, fontWeight: 700, color: C.ink, marginBottom: 2 }}>{chosen.name}</div>
              <div style={{ fontSize: 14, color: C.sub, marginBottom: 12 }}>אפשר לתקן את הכמות לפני שנרשום</div>
              <div style={{ fontSize: 14, color: C.sub, marginBottom: 6 }}>כמות</div>
              {(() => {
                const unitLabel = unitLabelFor(chosen.unit);
                const base = { label: unitLabel, g: 1 };
                const au = chosen.qUnit || base;
                const isBase = au.g <= 1;
                const units = [base, ...(chosen.units || [])];
                const count = isBase ? chosen.grams : Math.max(1, Math.round(chosen.grams / au.g));
                return (
                  <>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 12 }}>{units.map((u) => { const active = (u.g <= 1 && isBase) || u.label === au.label; return (<span key={u.label} onClick={() => { if (u.g <= 1) setChosen({ ...chosen, qUnit: null, txt: null }); else { if (u.g !== chosen.grams) setChosenTouched(true); setChosen({ ...chosen, qUnit: u, grams: u.g, txt: null }); } }} style={{ fontSize: 15, padding: "6px 12px", borderRadius: 8, cursor: "pointer", background: active ? C.brandBg : "transparent", color: active ? C.brandD : C.sub, boxShadow: active ? `inset 0 0 0 1px ${C.brand}` : `inset 0 0 0 1px ${C.line}` }}>{u.label}{u.g > 1 ? ` · ${u.g} ${unitLabel}` : ""}</span>); })}</div>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 12, marginBottom: 6 }}>
                      <button onClick={() => { setChosenTouched(true); setChosen({ ...chosen, grams: Math.max(au.g, chosen.grams - au.g), txt: null }); }} style={{ width: 40, height: 40, border: `1px solid ${C.line}`, borderRadius: 10, background: C.panel, cursor: "pointer", fontSize: 24, color: C.ink }}>−</button>
                      <div style={{ display: "flex", alignItems: "baseline", gap: 6, minWidth: 96, justifyContent: "center" }}>
                        <input value={chosen.txt == null ? count : chosen.txt} onChange={(e) => {
                          // אותה מלכודת של מסך הכמות: מחיקת המספר הייתה קופצת ל-1.
                          const v = e.target.value.replace(/[^0-9]/g, "");
                          const c = parseInt(v || "0", 10);
                          if (c >= 1) setChosenTouched(true);
                          setChosen({ ...chosen, txt: v, ...(c >= 1 ? { grams: c * au.g } : {}) });
                        }} onFocus={(e) => e.target.select()} onBlur={() => setChosen({ ...chosen, txt: null })} inputMode="numeric" style={{ width: 58, textAlign: "center", fontSize: 27, fontWeight: 600, color: C.ink, border: "none", borderBottom: `2px solid ${C.line}`, outline: "none", fontFamily: fontStack, background: "transparent", padding: "0 2px" }} />
                        <span style={{ fontSize: 15, color: C.sub }}>{isBase ? unitLabel : au.label}</span>
                      </div>
                      <button onClick={() => { setChosenTouched(true); setChosen({ ...chosen, grams: chosen.grams + au.g, txt: null }); }} style={{ width: 40, height: 40, border: `1px solid ${C.line}`, borderRadius: 10, background: C.panel, cursor: "pointer", fontSize: 24, color: C.ink }}>+</button>
                    </div>
                    <div style={{ textAlign: "center", fontSize: 14, color: C.faint, marginBottom: 12, minHeight: 18 }}>{!isBase ? `= ${chosen.grams} ${unitLabel}` : ""}</div>
                  </>
                );
              })()}
              <div style={{ fontSize: 14, color: C.sub, marginBottom: 6 }}>לאיזו ארוחה?</div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12 }}>
                {MEALS.map((m) => (<span key={m} onClick={() => setChosen({ ...chosen, meal: m })} style={{ fontSize: 14, padding: "5px 11px", borderRadius: 16, cursor: "pointer", background: chosen.meal === m ? C.brand : "transparent", color: chosen.meal === m ? "#fff" : C.sub, boxShadow: chosen.meal === m ? "none" : `inset 0 0 0 1px ${C.line}` }}>{m}</span>))}
              </div>
              <div style={{ fontSize: 13.5, color: C.faint, marginBottom: 14 }}>{scaled(chosen).kcal} קק״ל{proteinFocus ? ` · ${scaled(chosen).p} גרם חלבון` : ""}</div>
              <Btn onClick={() => { if (!chosenTouched && !chosenAsked) { setChosenAsked(true); setQtyWarn(true); return; } logChosen(); }}>הוסיפי ליומן</Btn>
              <Btn variant="ghost" onClick={() => setChosen(null)} style={{ marginTop: 8 }}>ביטול</Btn>
            </div>
          </div>
        )}
        {qtyWarn && chosen && (
          <AddAsk
            id="recqty"
            z={70}
            title="חשוב למלא את המשקל של המזון שאכלת"
            body={`לא שינית את הכמות, והיא עדיין ${chosen.grams} ${unitLabelFor(chosen.unit)}. זו הערכה של המנה שהוצעה, ולא בהכרח מה שאכלת.`}
            primary="אתקן את הכמות"
            onPrimary={() => setQtyWarn(false)}
            secondary={`אכלתי ${chosen.grams} ${unitLabelFor(chosen.unit)}`}
            onSecondary={() => { setQtyWarn(false); logChosen(); }}
          />
        )}
        {exitWarn && (
          <AddAsk
            id="recexit"
            z={70}
            title="את יוצאת בלי לשמור"
            body={'המנה שבחרת עדיין לא נוספה ליומן. כדי לשמור אותה יש להקיש על "הוסיפי ליומן".'}
            primary="חזרה"
            onPrimary={() => setExitWarn(false)}
            secondary="יציאה בלי לשמור"
            onSecondary={() => { setExitWarn(false); setChosen(null); }}
          />
        )}
        <div style={{ display: "flex", alignItems: "flex-end", gap: 8, borderTop: `1px solid ${C.line}`, paddingTop: 10 }}>
          <textarea ref={inputRef} value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendText(input); } }} disabled={loading} rows={1} placeholder={loading ? "רגע, חושבת…" : "כתבי מה בא לך…"} style={{ flex: 1, minWidth: 0, border: `1px solid ${C.line}`, borderRadius: 20, padding: "10px 14px", fontSize: 16, fontFamily: fontStack, color: C.ink, outline: "none", boxSizing: "border-box", background: loading ? C.bg : C.panel, resize: "none", maxHeight: 96, overflowY: "auto", lineHeight: 1.4 }} />
          <button onClick={() => sendText(input)} disabled={loading} style={{ width: 40, height: 40, borderRadius: "50%", border: "none", background: C.brand, color: "#fff", cursor: "pointer", flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", opacity: loading ? 0.5 : 1 }}><Send size={18} /></button>
        </div>
      </div>
      )}
    </SheetShell>
  );
}

// week is clamped to 10 because that is as far as the tasks go; phaseWeek is the real one,
// used only for the heading, which has to say the guided phase ended rather than repeat
// week 10 for ever.
function CheckinCard({ date, today, week, phaseWeek, tasks, answers, auto, locked, onOpen, onOpenCollection, onOpenSummary, hideRewards, freeze = null, startDate = "" }) {
  const done = tasks.filter((t) => taskDone(t, answers, auto)).length;
  const hasManual = tasks.some((t) => !t.auto);
  const total = tasks.length;
  const r = 54, circ = 2 * Math.PI * r;
  const frac = total ? done / total : 0;
  const allDone = total > 0 && done >= total;
  const dn = dowOf(date);
  const dd = parseDay(date);
  const rel = relLabel(date);
  // A day from before a freeze belongs to a run that is over, and numbering it by the new
  // start date would print "שבוע 0". It says what it is instead.
  const preFreeze = !!(freeze && freeze.from && startDate && date < startDate);
  const dateLine = `${rel ? rel + " · " : ""}${HE_DAYS_FULL[dd.getUTCDay()]}, ${dd.getUTCDate()} ב${HE_MONTHS[dd.getUTCMonth()]} · ${preFreeze ? "לפני ההקפאה" : phaseLabel(phaseWeek == null ? week : phaseWeek, dn)}`;
  return (
    <div className="no-textscale" style={{ border: `1px solid ${C.line}`, borderRadius: 14, margin: "0 0 16px", background: C.panel, overflow: "hidden", display: "flex", alignItems: "stretch" }}>
      <div data-tut="tracker" onClick={locked ? undefined : onOpen} style={{ flex: 1, minWidth: 0, padding: 14, cursor: locked ? "default" : "pointer" }}>
        <div style={{ fontSize: 16, fontWeight: 700, color: C.ink, display: "flex", alignItems: "center", gap: 6 }}><Sparkles size={16} color={C.brand} /> יומן המעקב שלי</div>
        <div style={{ fontSize: 13.5, fontWeight: 500, color: C.sub, marginTop: 3 }}>{dateLine}</div>
        {locked ? (
          <div style={{ display: "flex", alignItems: "center", gap: 7, marginTop: 10, fontSize: 15, color: C.sub }}><Clock size={15} color={C.faint} /> הדוח של היום ייפתח ב-19:00. אפשר להשלים בכל שעה אחרי זה.</div>
        ) : (
          <div style={{ display: "flex", alignItems: "center", gap: 14, marginTop: 10 }}>
            <div style={{ position: "relative", width: 120, height: 120, flexShrink: 0 }}>
              <svg width={120} height={120} viewBox="0 0 132 132">
                <circle cx="66" cy="66" r={r} fill="none" stroke="#FBE0EE" strokeWidth="10" />
                <circle cx="66" cy="66" r={r} fill="none" stroke="#E8589B" strokeWidth="10" strokeLinecap="round" strokeDasharray={circ} strokeDashoffset={circ * (1 - frac)} transform="rotate(-90 66 66)" style={{ transition: "stroke-dashoffset .5s ease" }} />
              </svg>
              {hideRewards ? (
                <div style={{ position: "absolute", top: "50%", left: "50%", transform: "translate(-50%,-50%)", fontSize: 32, fontWeight: 800, color: done === 0 ? C.faint : C.brand }}>{done}</div>
              ) : (
                <img src={MEDAL_SRC} alt="" width={92} height={92} style={{ position: "absolute", top: "50%", left: "50%", transform: "translate(-50%,-50%)", filter: done === 0 ? "grayscale(1) opacity(0.55)" : "none" }} />
              )}
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 18, fontWeight: 700, color: C.ink }}>{done} <span style={{ fontSize: 15, fontWeight: 400, color: C.sub }}>מתוך {total}</span></div>
              <div style={{ fontSize: 14.5, color: C.sub, marginTop: 2 }}>{allDone ? "סיימת את כל המשימות להיום!" : "המשימות של היום"}</div>
              <button onClick={(e) => { e.stopPropagation(); onOpen && onOpen(); }} style={{ marginTop: 10, border: "none", borderRadius: 10, padding: "10px 12px", background: C.brand, color: "#fff", fontSize: 14.5, fontWeight: 700, fontFamily: fontStack, cursor: "pointer", width: "100%" }}>{hasManual ? "הקישי למילוי המעקב" : "הקישי לצפייה במעקב"}</button>
            </div>
          </div>
        )}
        {(dn === 6 || dn === 0) && (
          <div onClick={(e) => { e.stopPropagation(); onOpenSummary && onOpenSummary(); }} data-tut="weeklysummary" role="button" aria-label="סיכום שבועי" style={{ marginTop: 12, background: C.brandBg, border: `1px solid ${C.brand}`, borderRadius: 12, padding: "11px 12px", display: "flex", alignItems: "center", justifyContent: "center", gap: 7, color: C.brandD, fontWeight: 700, fontSize: 15, cursor: "pointer" }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={C.brandD} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 3v18h18" /><path d="M7 16v-5" /><path d="M12 16V8" /><path d="M17 16v-9" /></svg>
            סיכום שבועי
            <ChevronLeft size={16} color={C.brandD} />
          </div>
        )}
      </div>
      {!hideRewards && (
      <div onClick={(e) => { e.stopPropagation(); onOpenCollection && onOpenCollection(); }} data-tut="cabinet" role="button" aria-label="ארון הגביעים" style={{ width: 84, flexShrink: 0, background: C.brand, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 4, cursor: "pointer", color: "#fff", padding: "8px 4px" }}>
        <img src="/medals/trophy-icon.webp" alt="" width={72} height={58} style={{ display: "block", maxWidth: "100%", height: "auto", filter: "drop-shadow(0 1px 2px rgba(0,0,0,0.25))" }} />
        <div style={{ fontSize: 13.5, fontWeight: 700, textAlign: "center", lineHeight: 1.25 }}>ארון<br />הגביעים</div>
        <ChevronLeft size={16} color="#fff" />
      </div>
      )}
    </div>
  );
}

function CheckinModal({ tasks, answers, auto, setValue, onClose, date, startDate, tipsSeen, onTipsSeen, prevAnswers, setPrevValue, prevRemaining }) {
  const hasAuto = tasks.some((t) => t.auto);
  const showAutoNote = hasAuto && !(tipsSeen || []).includes("autotasks");
  const dd = parseDay(date);
  const rel = relLabel(date);
  const wk = Math.min(programWeekFor(startDate, date), 10);
  const dn = dowOf(date);
  // Strength sits on Sun/Tue/Thu, and a woman who trains Mon/Wed/Fri could never close those
  // days. On Mon/Wed/Fri she gets one extra row that ticks YESTERDAY's workout, so the day
  // she missed closes and earns its medal. It is not a task of today: it stays out of the
  // ring, out of dayComplete and out of the weekly summary.
  const prevDate = dn === 2 || dn === 4 || dn === 6 ? addDays(date, -1) : null;
  const prevHasStrength = !!prevDate && activeTasks(Math.min(programWeekFor(startDate, prevDate), 10), dowOf(prevDate)).some((t) => t.id === "strength");
  // Captured once on open: she trained on the recommended day, so there is nothing to make up.
  // Read live, the row would vanish under her finger the moment she ticked it.
  const [showMakeup] = useState(() => prevHasStrength && (prevAnswers || {}).strength !== true);
  const makeupDone = (prevAnswers || {}).strength === true;
  const prevDayName = prevDate ? HE_DAYS_FULL[parseDay(prevDate).getUTCDay()] : "";
  const missing = prevRemaining == null ? 0 : prevRemaining;
  const makeupNote = !makeupDone ? "" : missing === 0
    ? `נרשם, ויום ${prevDayName} נסגר לך 🌸`
    : `נרשם ליום ${prevDayName}. ${missing === 1 ? "חסרה שם עוד משימה אחת" : `חסרות שם עוד ${missing} משימות`}`;
  const dateLine = `${rel ? rel + " · " : ""}${HE_DAYS_FULL[dd.getUTCDay()]}, ${dd.getUTCDate()} ב${HE_MONTHS[dd.getUTCMonth()]} · ${phaseLabel(programWeekFor(startDate, date), dn)}`;
  return (
    <SheetShell title="המעקב היומי שלי" onClose={onClose}>
      <div style={{ fontSize: 14, fontWeight: 500, color: C.sub, marginBottom: 8, textAlign: "right" }}>{dateLine}</div>
      {showAutoNote && (
        <div style={{ background: C.amberBg, border: `1px solid ${C.amber}`, borderRadius: 12, padding: "10px 12px", marginBottom: 8, fontSize: 13.5, color: C.ink, lineHeight: 1.55, textAlign: "right" }}>
          חלק מהמשימות מסומנות "אוטומטי" - הן מתעדכנות לבד לפי מה שמילאת בפלוס של הקלוריות והצעדים, בלי שתצטרכי למלא שוב.
          <div style={{ textAlign: "left", marginTop: 6 }}><button onClick={() => onTipsSeen && onTipsSeen(["autotasks"])} style={{ border: "none", background: "transparent", color: C.brandD, fontSize: 13.5, fontWeight: 700, fontFamily: fontStack, cursor: "pointer", padding: 0 }}>הבנתי</button></div>
        </div>
      )}
      <div style={{ maxHeight: "58vh", overflowY: "auto", margin: "0 -4px", padding: "0 4px" }}>
        {CHECKIN_GROUPS.map((g) => {
          const items = tasks.filter((t) => t.group === g.id);
          if (!items.length) return null;
          return (
            <div key={g.id}>
              <div style={{ fontSize: 13.5, color: C.faint, margin: "12px 0 2px" }}>{g.label}</div>
              {items.map((t) => {
                const done = taskDone(t, answers, auto);
                const strengthAuto = t.id === "strength" && auto && auto.strengthLogged; // logged as an activity in the journal
                const autoNote = t.auto === "steps" ? "יש למלא בעיגול הצעדים" : t.auto === "water" ? "יש לעדכן בעיגול המים" : "יש למלא בעיגול הקלוריות";
                // החלבון מוצג כתג "אוטומטי" רק כשהיא באמת הגיעה ליעד. כשלא, הוא
                // תיבת סימון רגילה שהיא מסמנת בעצמה, ולכן גם ההערה הכתומה שמפנה
                // לעיגול הקלוריות אינה נכונה שם: אין לה מה למלא, יש לה מה לסמן.
                const autoPill = !!t.auto && (t.auto !== "protein" || auto.protein);
                return (
                  <div key={t.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, padding: "9px 0", borderTop: `1px solid ${C.line}` }}>
                    <div style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
                      <span style={{ fontSize: 16, color: C.ink }}>{t.label}{t.optional ? <span style={{ color: C.faint, fontSize: 13 }}> (רשות)</span> : null}</span>
                      {t.auto && t.auto !== "protein" && !done && <span style={{ fontSize: 12.5, color: C.amber, marginTop: 2 }}>{autoNote}</span>}
                      {strengthAuto && <span style={{ fontSize: 12.5, color: C.brandD, marginTop: 2 }}>נרשם ביומן הפעילות</span>}
                    </div>
                    {autoPill ? (
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 14, color: done ? C.brandD : C.faint, background: done ? C.brandBg : "transparent", padding: "5px 9px", borderRadius: 9, whiteSpace: "nowrap" }}>{done ? <Check size={14} /> : null}{t.auto === "steps" && auto.steps != null ? `${auto.steps.toLocaleString()} · ` : ""}{t.auto === "water" && auto.water != null ? `${auto.water} · ` : ""}אוטומטי</span>
                    ) : strengthAuto ? (
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 14, color: C.brandD, background: C.brandBg, padding: "5px 9px", borderRadius: 9, whiteSpace: "nowrap" }}><Check size={14} />אוטומטי</span>
                    ) : t.type === "number" ? (
                      <Stepper value={answers[t.id] || 0} set={(v) => setValue(t.id, v)} step={1} min={0} max={t.max} editable={!!t.decimal} />
                    ) : (
                      <button onClick={() => setValue(t.id, answers[t.id] === true ? null : true)} aria-label={t.label} style={{ width: 30, height: 30, borderRadius: 9, border: `1.5px solid ${answers[t.id] === true ? C.brand : C.line}`, background: answers[t.id] === true ? C.brand : C.panel, color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }}>{answers[t.id] === true ? <Check size={16} /> : null}</button>
                    )}
                  </div>
                );
              })}
              {g.id === "move" && showMakeup && (
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, padding: "9px 0", borderTop: `1px solid ${C.line}` }}>
                  <div style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
                    <span style={{ fontSize: 16, color: C.ink }}>אימון כוח</span>
                    <span style={{ fontSize: 12.5, color: C.sub, marginTop: 2, lineHeight: 1.5 }}>(אופציונלי למעקב היום, במידה ועשית היום במקום אתמול. אנחנו ממליצים על יום מנוחה בין אימון לאימון)</span>
                    {makeupNote && <span style={{ fontSize: 12.5, color: C.brandD, fontWeight: 600, marginTop: 4, lineHeight: 1.5 }}>{makeupNote}</span>}
                  </div>
                  <button onClick={() => setPrevValue && setPrevValue("strength", makeupDone ? null : true)} aria-label="אימון כוח" style={{ width: 30, height: 30, flexShrink: 0, borderRadius: 9, border: `1.5px solid ${makeupDone ? C.brand : C.line}`, background: makeupDone ? C.brand : C.panel, color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }}>{makeupDone ? <Check size={16} /> : null}</button>
                </div>
              )}
            </div>
          );
        })}
      </div>
      <button onClick={onClose} style={{ marginTop: 14, width: "100%", border: "none", borderRadius: 12, padding: "13px", background: C.brand, color: "#fff", fontSize: 17, fontWeight: 600, fontFamily: fontStack, cursor: "pointer" }}>סגירה</button>
    </SheetShell>
  );
}

const CHEER_SEEN_KEY = "mp_cheer_seen_v1";
// מוצג פעם אחת בלבד, ברגע שמשקל שהיא דיווחה מביא אותה מתחת לקו. אחריו היא בשמירה.
// הקופי של רון, 21 באוגוסט 2026. בלי חתימה של ענת, כי זו הודעת מערכת ולא מכתב ממנה.
function LossStopSheet({ onAck }) {
  return (
    <div style={{ position: "absolute", inset: 0, background: "rgba(58,43,48,0.45)", display: "flex", alignItems: "center", justifyContent: "center", padding: 24, zIndex: 46 }}>
      <div style={{ background: C.panel, borderRadius: 24, padding: "26px 22px", maxWidth: 320, width: "100%", animation: "cheerPop 0.4s ease both", boxShadow: "0 18px 50px rgba(58,43,48,0.28)" }}>
        <div style={{ fontSize: 17, fontWeight: 600, color: C.ink, lineHeight: 1.65 }}>לפי הנתונים שלך אנו לא ממליצים על ירידה נוספת במשקל ללא התייעצות עם דיאטנית קלינית.</div>
        <div style={{ fontSize: 15.5, color: C.sub, lineHeight: 1.65, marginTop: 10 }}>המערכת לא יכולה לתת ערכים של ירידה נוספת במשקל.</div>
        <div style={{ fontSize: 15.5, color: C.sub, lineHeight: 1.65, marginTop: 10 }}>היעד הקלורי היומי עודכן בהתאם למשקל שלך עכשיו.</div>
        {/* המלצה בטקסט ולא בכפתור, לפי רון: כפתור וואטסאפ לצד "הבנתי" נותן לה שתי
            דרכים לצאת, ואז הלחיצה על "הבנתי" מפסיקה להיות אישור ונעשית בריחה. */}
        <div style={{ fontSize: 15.5, color: C.sub, lineHeight: 1.65, marginTop: 10 }}>אנחנו ממליצים לך ליצור קשר עם הדיאטנית לקבלת הנחיות.</div>
        <div style={{ fontSize: 13.5, color: C.faint, lineHeight: 1.55, marginTop: 16 }}>בלחיצה על "הבנתי" את מאשרת שקראת את ההודעה הזאת.</div>
        <div style={{ marginTop: 8 }}><Btn onClick={onAck}>הבנתי</Btn></div>
      </div>
    </div>
  );
}

// היא עלתה חזרה מעל הקו השני. **קול המערכת**, כמו שני המסכים האחרים.
// הקופי של רון, 22 באוגוסט 2026. **כאן שני כפתורים מוצדקים**, כי זו הצעה ולא
// אישור: המעבר לשמירה קורה לבד, והחזרה היא תמיד בחירה שלה.
function ResumeOfferSheet({ onResume, onLater }) {
  return (
    <div style={{ position: "absolute", inset: 0, background: "rgba(58,43,48,0.45)", display: "flex", alignItems: "center", justifyContent: "center", padding: 24, zIndex: 46 }}>
      <div style={{ background: C.panel, borderRadius: 24, padding: "26px 22px", maxWidth: 320, width: "100%", animation: "cheerPop 0.4s ease both", boxShadow: "0 18px 50px rgba(58,43,48,0.28)" }}>
        <div style={{ fontSize: 19, fontWeight: 700, color: C.ink, lineHeight: 1.45 }}>אפשר לחזור לירידה במשקל</div>
        <div style={{ fontSize: 15.5, color: C.sub, lineHeight: 1.65, marginTop: 10 }}>לפי המשקל שהזנת, אפשר לחזור לירידה מתונה. הקצב המרבי מכאן הוא 250 גרם בשבוע.</div>
        <div style={{ fontSize: 15.5, color: C.sub, lineHeight: 1.65, marginTop: 10 }}>כדאי להתייעץ עם דיאטנית קלינית לפני שחוזרים.</div>
        <div style={{ marginTop: 16 }}><Btn onClick={onResume}>חזרה לירידה במשקל</Btn></div>
        <div style={{ marginTop: 8 }}><Btn variant="ghost" onClick={onLater} style={{ color: C.sub }}>לא עכשיו</Btn></div>
      </div>
    </div>
  );
}

// ירידה מהירה מדי. **קול המערכת ולא קולה של ענת**, כי זו הודעה שהאפליקציה
// מחליטה עליה מחישוב שעשתה: בלי גוף ראשון, בלי אמוג'י ובלי חתימה. ראה סעיף 8.
// הקופי של רון, 22 באוגוסט 2026. אינה חוסמת כלום, וזו הזמנה לדבר ולא עצירה.
function RateCapSheet({ onClose }) {
  return (
    <div style={{ position: "absolute", inset: 0, background: "rgba(58,43,48,0.45)", display: "flex", alignItems: "center", justifyContent: "center", padding: 24, zIndex: 46 }}>
      <div style={{ background: C.panel, borderRadius: 24, padding: "26px 22px", maxWidth: 320, width: "100%", animation: "cheerPop 0.4s ease both", boxShadow: "0 18px 50px rgba(58,43,48,0.28)" }}>
        <div style={{ fontSize: 19, fontWeight: 700, color: C.ink, lineHeight: 1.45 }}>הקצב שלך עודכן</div>
        <div style={{ fontSize: 15.5, color: C.sub, lineHeight: 1.65, marginTop: 10 }}>ככל שמתקרבים למשקל תקין אנחנו ממליצים על ירידה מתונה יותר. הקצב שלך עודכן ל-250 גרם בשבוע, והיעד הקלורי היומי עלה בהתאם.</div>
        <div style={{ marginTop: 16 }}><Btn onClick={onClose}>הבנתי</Btn></div>
      </div>
    </div>
  );
}

function FastLossSheet({ onClose }) {
  return (
    <div style={{ position: "absolute", inset: 0, background: "rgba(58,43,48,0.45)", display: "flex", alignItems: "center", justifyContent: "center", padding: 24, zIndex: 46 }}>
      <div style={{ background: C.panel, borderRadius: 24, padding: "26px 22px", maxWidth: 320, width: "100%", animation: "cheerPop 0.4s ease both", boxShadow: "0 18px 50px rgba(58,43,48,0.28)" }}>
        <div style={{ fontSize: 19, fontWeight: 700, color: C.ink, lineHeight: 1.45 }}>הקצב שלך מהיר מהמומלץ</div>
        <div style={{ fontSize: 15.5, color: C.sub, lineHeight: 1.65, marginTop: 10 }}>לפי המשקל שהזנת, הירידה בשבועות האחרונים מהירה מהקצב שאנחנו ממליצים עליו. ירידה מהירה יכולה לבוא על חשבון מסת השריר ולהקשות על השמירה בהמשך.</div>
        <div style={{ fontSize: 15.5, color: C.sub, lineHeight: 1.65, marginTop: 10 }}>כדאי להתייעץ עם דיאטנית קלינית.</div>
        <div style={{ marginTop: 16 }}><Btn onClick={onClose}>הבנתי</Btn></div>
      </div>
    </div>
  );
}

function CheckinCheer({ name, streak, onClose, refCode }) {
  const colors = [C.brand, C.amber, C.info, "#F4C04A", C.macroC];
  const cheer = cheerFor(streak, name);
  const [refLater, setRefLater] = useState(false);
  // "מדליה נכנסה לאוסף" can read as though the day is now sealed. Said once, the first
  // time she ever sees this screen, so she knows she can keep adding to today.
  const [firstEver] = useState(() => {
    try {
      if (localStorage.getItem(CHEER_SEEN_KEY)) return false;
      localStorage.setItem(CHEER_SEEN_KEY, "1");
      return true;
    } catch (e) { return false; }
  });
  return (
    <div onClick={onClose} style={{ position: "absolute", inset: 0, background: "rgba(58,43,48,0.45)", display: "flex", alignItems: "center", justifyContent: "center", padding: 24, zIndex: 46 }}>
      <div style={{ position: "absolute", inset: 0, overflow: "hidden", pointerEvents: "none" }}>
        {Array.from({ length: 26 }).map((_, i) => (
          <span key={i} style={{ position: "absolute", top: -12, left: `${(i * 3.9) % 100}%`, width: 8, height: 8, borderRadius: 2, background: colors[i % colors.length], animation: `confettiFall ${1 + (i % 5) * 0.15}s ease-out ${(i % 7) * 0.08}s forwards` }} />
        ))}
      </div>
      <div onClick={(e) => e.stopPropagation()} style={{ background: C.panel, borderRadius: 24, padding: "26px 22px", textAlign: "center", maxWidth: 300, width: "100%", animation: "cheerPop 0.4s ease both", boxShadow: "0 18px 50px rgba(168,66,92,0.3)" }}>
        <img src={MEDAL_SRC} alt="" width={100} height={100} style={{ display: "block", margin: "0 auto", animation: "medalIn 0.6s cubic-bezier(.2,1.3,.5,1) both" }} />
        <div style={{ fontSize: 22, fontWeight: 700, color: C.ink, marginTop: 10 }}>מדליה נכנסה לאוסף!</div>
        {cheer.streak >= 2 && <div style={{ fontSize: 18, fontWeight: 700, color: C.brand, marginTop: 8 }}>{cheer.streak} ימים ברצף</div>}
        <div style={{ fontSize: 15.5, color: C.sub, marginTop: 8, lineHeight: 1.55 }}>{cheer.text}
          {firstEver && <div style={{ marginTop: 6 }}>אפשר תמיד להוסיף עוד עדכונים באפליקציה</div>}
          <div style={{ marginTop: 2 }}>ענת</div></div>
        {refCode && !refLater ? (
          // **פעם אחת, אחרי המדליה החמישית**, החלטת רון. המסך כבר סומן כנראה ברגע שנפתח.
          // v8.42: בולט יותר, ו"חודש נוסף במתנה" מודגש. רון: "שזה יהיה בולט... לא איזה משהו
          // שהיא סתם תלחץ ותפספס אותו".
          <div data-ref-offer style={{ marginTop: 16, background: C.brandBg, border: `2px solid ${C.brand}`, borderRadius: 16, padding: "16px 14px" }}>
            <div style={{ fontSize: 19, fontWeight: 700, color: C.brandD }}>את כבר בתנופה 💜</div>
            <div style={{ fontSize: 15.5, color: C.ink, marginTop: 8, lineHeight: 1.6 }}>הכי כיף לעשות את זה עם חברה. שלחי לה את הקישור שלך, וכשהיא מצטרפת, שתיכן מקבלות <b data-ref-gift style={{ color: C.brandD, fontWeight: 800 }}>חודש נוסף במתנה</b> באפליקציה ובכל התכנים.</div>
            <a href={refWhatsApp(refCode)} target="_blank" rel="noopener" onClick={() => { usageBump("ref_wa_cheer"); onClose(); }} style={{ display: "block", marginTop: 14, background: C.brand, color: "#fff", borderRadius: 12, padding: 13, fontSize: 16.5, fontWeight: 700, textDecoration: "none" }}>שליחה לחברה בוואטסאפ</a>
            <div data-ref-later onClick={() => setRefLater(true)} style={{ marginTop: 10, fontSize: 14.5, color: C.brandD, cursor: "pointer" }}>אולי אחר כך</div>
          </div>
        ) : refCode && refLater ? (
          // v8.42: "אולי אחר כך" אינו סוגר, אלא אומר לה איפה ההזמנה מחכה. הנוסח אושר על ידי רון.
          <div data-ref-later-note style={{ marginTop: 16 }}>
            <div style={{ fontSize: 15.5, color: C.ink, lineHeight: 1.6, background: C.brandBg, borderRadius: 14, padding: "14px 12px" }}>אין בעיה. הקישור שלך נמצא תמיד בפרופיל, בשורה "הזמיני חברה", ואפשר להזמין משם בכל זמן.</div>
            <div style={{ marginTop: 14 }}><Btn onClick={onClose}>יאללה, ממשיכות 💜</Btn></div>
          </div>
        ) : <div style={{ marginTop: 18 }}><Btn onClick={onClose}>יאללה, ממשיכות 💜</Btn></div>}
      </div>
    </div>
  );
}

// **חברה מביאה חברה, לנשות סמארט. v8.39.** הקישור לדף המכירה עם הקוד האישי שלה, וההודעה
// שנפתחת לה בוואטסאפ. **הנוסחים אושרו על ידי רון**, 2 בנובמבר 2026. ראה `api/_ref.js`.
const REF_PAGE_URL = "https://myprime.co.il/smart";
const REF_OFFER_SEEN_KEY = "mp_ref_offer_seen_v1";
function refLink(code) { return `${REF_PAGE_URL}?ref=${encodeURIComponent(code)}`; }
// **ההודעה נבחרת לפי התאריך שלה, ולא לפי המקום שממנו היא שולחת.** לפני יום 1 היא עוד
// לא יכולה לכתוב "וממש נהנית", ולכן "נרשמתי... ומתחילה ב-". מיום 1 ההודעה הקיימת.
// הנוסח והכלל של רון, 18.11.2026: "מאשר את הנוסח ואת הכלל". v8.59.
function refWhatsAppText(code, startDate, today = TODAY) {
  const p = String(startDate || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (p && programDayNumber(startDate, today) < 1) {
    return `היי! נרשמתי לתוכנית SMART של מיי פריים עם ענת הראל, ומתחילה ב-${p[3]}.${p[2]}.${p[1]}. בא לך להצטרף ולעשות את זה יחד? אם נרשמים דרך הקישור שלי, שתינו מקבלות חודש נוסף:\n${refLink(code)}`;
  }
  return `היי! אני בתוכנית SMART של מיי פריים, עם ענת הראל, וממש נהנית 💜\nאם תצטרפי דרך הקישור שלי, שתינו נקבל חודש נוסף באפליקציה ובכל התכנים:\n${refLink(code)}`;
}
function refWhatsApp(code, startDate) {
  return `https://wa.me/?text=${encodeURIComponent(refWhatsAppText(code, startDate))}`;
}

// השורה הקבועה בפרופיל, קול המערכת. הנוסחים אושרו על ידי רון. v8.39.
function RefCard({ refInfo, startDate = "" }) {
  const [copied, setCopied] = useState(false);
  const n = Number(refInfo.friends) || 0;
  const dmy = (y) => { const p = String(y || "").match(/^(\d{4})-(\d{2})-(\d{2})$/); return p ? `${p[3]}.${p[2]}.${p[1]}` : ""; };
  const copy = () => {
    usageBump("ref_copy");
    try { navigator.clipboard.writeText(refLink(refInfo.code)).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); }).catch(() => {}); } catch (e) {}
  };
  return (
    <div data-ref-card style={{ background: C.bg, borderRadius: 14, padding: 14, marginBottom: 8 }}>
      <div style={{ fontSize: 16, fontWeight: 600, color: C.ink }}>הזמיני חברה</div>
      <div style={{ fontSize: 14.5, color: C.sub, marginTop: 6, lineHeight: 1.55 }}>על כל חברה שמצטרפת דרך הקישור שלך, שתיכן מקבלות <b data-ref-gift style={{ color: C.brandD, fontWeight: 800 }}>חודש נוסף במתנה</b>. אפשר לצבור עד 3 חודשים.</div>
      <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
        <a href={refWhatsApp(refInfo.code, startDate)} target="_blank" rel="noopener" onClick={() => usageBump("ref_wa_profile")} style={{ flex: 1, textAlign: "center", background: C.brand, color: "#fff", borderRadius: 12, padding: 11, fontSize: 15, fontWeight: 600, textDecoration: "none" }}>שליחה לחברה בוואטסאפ</a>
        <button onClick={copy} style={{ flex: 1, background: C.panel, color: C.brandD, border: `1px solid ${C.line}`, borderRadius: 12, padding: 11, fontSize: 15, fontWeight: 600, fontFamily: fontStack, cursor: "pointer" }}>{copied ? "הועתק ✓" : "העתקת הקישור"}</button>
      </div>
      {n > 0 && <div data-ref-status style={{ fontSize: 14.5, color: C.ink, marginTop: 12, fontWeight: 600 }}>{n === 1 ? "חברה אחת הצטרפה דרכך" : `${n} חברות הצטרפו דרכך`}{refInfo.until ? ` · הגישה שלך הוארכה עד ${dmy(refInfo.until)}` : ""}</div>}
      {refInfo.via && <div style={{ fontSize: 14.5, color: C.ink, marginTop: 10 }}>הצטרפת דרך חברה, ולכן קיבלת חודש גישה נוסף.</div>}
    </div>
  );
}

// ===== "המנוי שלי" בפרופיל, והפסקת המנוי. v8.99 =====
//
// רק למי שיש לה מנוי או חבילה פתוחים, לפי `myprime_sub_info` שהשער כותב בכל כניסה. **בלי מחיר.**
// הפסקה רק במנוי החודשי, דרך `/api/admin?subself`, שבודק שהמכשיר נכנס עם המייל שלה ועובר באותו
// ביטול של המסך. **אחרי שני ניסיונות שנכשלו: כפתור וואטסאפ אלינו.** כל הנוסחים אושרו על ידי רון.
const SUB_WA = "972547304177";
function readSubInfo() {
  try { const o = JSON.parse(localStorage.getItem("myprime_sub_info") || "null"); return o && o.until ? o : null; } catch (e) { return null; }
}
function SubCard({ gateEmail }) {
  const [info, setInfo] = useState(readSubInfo);
  const [more, setMore] = useState(false);
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [fails, setFails] = useState(0);
  if (!info || TODAY > info.until) return null;
  const dmy = (y) => { const p = String(y || "").match(/^(\d{4})-(\d{2})-(\d{2})$/); return p ? `${p[3]}.${p[2]}.${p[1]}` : ""; };
  const half = info.plan === "half";
  const until = dmy(info.until);
  // לפני הביטול, הגישה נשארת עד יום החיוב הבא (v8.98). אם אין, עד הסוף שידוע לנו.
  const endIfStop = dmy(info.next || info.until);
  const active = !half && !info.cancelled;
  // v9.01: חיוב שנכשל מוצג רק מהיום השמיני. רון: "יש דברים שנפתרים בין קארדקום לבין חברת
  // האשראי תוך שבוע". **בלי תאריך סגירה.** לפני כן השורה נשארת "פעיל".
  const declined = (() => {
    if (!active || !/^\d{4}-\d{2}-\d{2}$/.test(String(info.declined || ""))) return false;
    const d = new Date(info.declined + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + 7);
    return TODAY >= d.toISOString().slice(0, 10);
  })();
  const stop = async () => {
    if (busy) return;
    setBusy(true);
    const n = fails + 1;
    let device = ""; try { device = localStorage.getItem("myprime_device_id") || ""; } catch (e) {}
    let ok = false, j = null;
    try {
      const r = await fetch("/api/admin?subself", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: gateEmail, device, attempt: n }) });
      try { j = await r.json(); } catch (e) { j = null; }
      ok = r.ok && j && j.ok === true;
    } catch (e) { ok = false; }
    setBusy(false);
    if (ok) {
      const next = { ...info, cancelled: TODAY, until: (j && j.paidUntil) || info.until };
      try { localStorage.setItem("myprime_sub_info", JSON.stringify(next)); localStorage.setItem("myprime_sub_until", next.until); } catch (e) {}
      setInfo(next); setAsk(false); setFails(0);
    } else setFails(n);
  };
  const waText = `היי, ניסיתי להפסיק את המנוי החודשי מהאפליקציה והביטול לא הצליח.\nהמייל שלי: ${gateEmail || ""}`;
  const waDecl = `היי, החיוב החודשי במנוי שלי לא עבר.\nהמייל שלי: ${gateEmail || ""}`;
  const btn = { flex: 1, borderRadius: 12, padding: 11, fontSize: 15, fontWeight: 600, fontFamily: fontStack, cursor: "pointer" };
  const nextLine = info.next && info.next >= TODAY ? dmy(info.next) : "";
  return (
    <div data-sub-card style={{ background: C.bg, borderRadius: 14, padding: 14, marginBottom: 8 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
        <div style={{ fontSize: 16, fontWeight: 600, color: C.ink }}>{half ? "חבילת חצי שנה" : "המנוי שלי"}</div>
        {active && <button data-sub-more onClick={() => setMore(true)} style={{ border: "none", background: "transparent", padding: 0, fontFamily: fontStack, fontSize: 14.5, fontWeight: 600, color: C.brandD, cursor: "pointer" }}>לפרטים ›</button>}
      </div>
      <div data-sub-line style={{ fontSize: 14.5, color: C.sub, marginTop: 6, lineHeight: 1.55 }}>
        {half ? `פעילה עד ${until}. החבילה לא מתחדשת מעצמה.`
          : info.cancelled ? `המנוי בוטל. הגישה לאפליקציה פתוחה עד ${until}.`
          : declined ? "החיוב החודשי האחרון לא עבר. כדאי לבדוק מול חברת האשראי, ואפשר גם לכתוב לנו ונעזור."
          : "מנוי חודשי · פעיל"}
      </div>
      {declined && (
        <a data-sub-declwa href={`https://wa.me/${SUB_WA}?text=${encodeURIComponent(waDecl)}`} target="_blank" rel="noopener" style={{ display: "inline-block", marginTop: 10, fontSize: 14.5, fontWeight: 600, color: C.brandD, border: `1px solid ${C.line}`, background: C.panel, borderRadius: 10, padding: "7px 12px", textDecoration: "none" }}>כתיבה אלינו בוואטסאפ</a>
      )}
      {more && (
        <div onClick={() => setMore(false)} style={{ position: "fixed", inset: 0, background: "rgba(58,43,48,0.5)", display: "flex", alignItems: "flex-end", justifyContent: "center", zIndex: 60, fontFamily: fontStack, direction: "rtl" }}>
          <div data-sub-sheet role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()} style={{ background: C.panel, borderRadius: "22px 22px 0 0", padding: "22px 20px calc(26px + env(safe-area-inset-bottom))", width: "100%", maxWidth: 390, boxSizing: "border-box" }}>
            <div style={{ fontSize: 19, fontWeight: 700, color: C.ink }}>המנוי שלי</div>
            <div style={{ fontSize: 15.5, color: C.ink, marginTop: 14, lineHeight: 1.7 }}>
              {declined ? "מנוי חודשי." : "מנוי חודשי, פעיל."}
              {nextLine && <><br />החיוב הבא: {nextLine}</>}
              <br />הגישה שלך פתוחה כל עוד המנוי פעיל.
            </div>
            <button onClick={() => setMore(false)} style={{ ...btn, flex: "none", width: "100%", marginTop: 18, background: C.brand, color: "#fff", border: "none" }}>סגירה</button>
            <button data-sub-stop onClick={() => { setMore(false); setAsk(true); }} style={{ display: "block", margin: "14px auto 0", border: "none", background: "transparent", fontFamily: fontStack, fontSize: 14.5, color: C.ink, textDecoration: "underline", cursor: "pointer", padding: 6 }}>הפסקת המנוי</button>
          </div>
        </div>
      )}
      {ask && (
        <div onClick={() => { if (!busy) setAsk(false); }} style={{ position: "fixed", inset: 0, background: "rgba(58,43,48,0.5)", display: "flex", alignItems: "center", justifyContent: "center", padding: 24, zIndex: 60, fontFamily: fontStack, direction: "rtl" }}>
          <div data-sub-dialog role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()} style={{ background: C.panel, borderRadius: 20, padding: "22px 20px", maxWidth: 340, width: "100%", textAlign: "center" }}>
            <div style={{ fontSize: 19, fontWeight: 700, color: C.ink }}>להפסיק את המנוי?</div>
            {fails === 0 && <div style={{ fontSize: 15.5, color: C.sub, marginTop: 10, lineHeight: 1.6 }}>לא יהיו חיובים נוספים. הגישה לאפליקציה נשארת פתוחה עד {endIfStop}.</div>}
            {fails === 1 && <div data-sub-err style={{ fontSize: 15.5, color: C.ink, marginTop: 10, lineHeight: 1.6 }}>הביטול לא הצליח, ושום דבר לא בוטל. אפשר לנסות שוב בעוד רגע.</div>}
            {fails >= 2 && <div data-sub-err style={{ fontSize: 15.5, color: C.ink, marginTop: 10, lineHeight: 1.6 }}>הביטול לא הצליח, ושום דבר לא בוטל.<br />אפשר לשלוח לנו הודעה, ונבטל עבורך.</div>}
            {fails >= 2 ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 16 }}>
                <a data-sub-wa href={`https://wa.me/${SUB_WA}?text=${encodeURIComponent(waText)}`} target="_blank" rel="noopener" style={{ ...btn, textAlign: "center", background: C.brand, color: "#fff", textDecoration: "none" }}>שליחת הודעה בוואטסאפ</a>
                <button onClick={() => setAsk(false)} style={{ ...btn, background: C.panel, color: C.ink, border: `1px solid ${C.line}` }}>סגירה</button>
              </div>
            ) : (
              <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
                <button data-sub-yes disabled={busy} onClick={stop} style={{ ...btn, background: C.panel, color: C.ink, border: `1px solid ${C.line}`, opacity: busy ? 0.6 : 1 }}>{busy ? "רגע..." : "כן, להפסיק"}</button>
                <button data-sub-no disabled={busy} onClick={() => setAsk(false)} style={{ ...btn, background: C.panel, color: C.ink, border: `1px solid ${C.line}` }}>לא, להשאיר</button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function TrophyCheer({ week, name, streak, level, days, onClose }) {
  const colors = ["#F4C04A", C.brand, C.amber, C.info, C.macroC];
  const src = trophyForWeek(week, level);
  const silver = level === "silver";
  const champ = week >= 10 && !silver;
  return (
    <div onClick={onClose} style={{ position: "absolute", inset: 0, background: "rgba(58,43,48,0.5)", display: "flex", alignItems: "center", justifyContent: "center", padding: 24, zIndex: 47 }}>
      <div style={{ position: "absolute", inset: 0, overflow: "hidden", pointerEvents: "none" }}>
        {Array.from({ length: 36 }).map((_, i) => (
          <span key={i} style={{ position: "absolute", top: -12, left: `${(i * 2.8) % 100}%`, width: 9, height: 9, borderRadius: 2, background: colors[i % colors.length], animation: `confettiFall ${1.1 + (i % 5) * 0.16}s ease-out ${(i % 9) * 0.07}s forwards` }} />
        ))}
      </div>
      <div onClick={(e) => e.stopPropagation()} style={{ background: C.panel, borderRadius: 24, padding: "28px 24px", textAlign: "center", maxWidth: 320, width: "100%", animation: "cheerPop 0.4s ease both", boxShadow: "0 18px 50px rgba(168,66,92,0.35)" }}>
        <img src={src} alt="" width={120} height={120} style={{ display: "block", margin: "0 auto", animation: "medalIn 0.7s cubic-bezier(.2,1.3,.5,1) both" }} />
        <div style={{ fontSize: 23, fontWeight: 700, color: C.ink, marginTop: 12 }}>{champ ? "סיימת את כל המסע!" : silver ? "גביע כסף נכנס לארון!" : "גביע השבוע נכנס לארון!"}</div>
        {streak >= 2 && <div style={{ fontSize: 18, fontWeight: 700, color: C.brand, marginTop: 8 }}>{streak} ימים ברצף</div>}
        <div style={{ fontSize: 15.5, color: C.sub, marginTop: 8, lineHeight: 1.55 }}>{champ ? `את אלופה${name && name.trim() ? `, ${name.trim()}` : ""}. עברת את כל עשרת השבועות.` : silver ? `השלמת ${days && days.total ? days.done : 5} ימים מתוך ${days && days.total ? days.total : 6} בשבוע ${week}${name && name.trim() ? `, ${name.trim()}` : ""}. גאה בך.` : `השלמת שבוע ${week} שלם${name && name.trim() ? `, ${name.trim()}` : ""}. גאה בך.`}<div style={{ marginTop: 2 }}>ענת</div></div>
        <div style={{ marginTop: 18 }}><Btn onClick={onClose}>{champ ? "סגירה 💜" : "ממשיכות חזק 💜"}</Btn></div>
      </div>
    </div>
  );
}

function FastingIntroModal({ onOptIn, onDismiss }) {
  return (
    <div onClick={onDismiss} style={{ position: "absolute", inset: 0, background: "rgba(58,43,48,0.5)", display: "flex", alignItems: "center", justifyContent: "center", padding: 24, zIndex: 48, fontFamily: fontStack, direction: "rtl" }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: C.panel, borderRadius: 24, padding: "26px 22px", textAlign: "center", maxWidth: 330, width: "100%", animation: "cheerPop 0.4s ease both", boxShadow: "0 18px 50px rgba(168,66,92,0.3)" }}>
        <div style={{ fontSize: 40, lineHeight: 1 }}>🕘</div>
        <div style={{ fontSize: 20, fontWeight: 700, color: C.ink, marginTop: 10 }}>משימה חדשה: צום לסירוגין</div>
        <div style={{ fontSize: 15.5, color: C.sub, marginTop: 10, lineHeight: 1.65, textAlign: "right" }}>
          היום העליתי לך סרטון על משימת הצום לסירוגין.<br />
          אם את מעוניינת לנסות את המשימה - אשרי זאת בכפתור.<br />
          תמיד אפשר לשנות את הבחירה בפרופיל.
          <div style={{ marginTop: 8 }}>ענת</div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 18 }}>
          <Btn onClick={onOptIn}>כן, אשמח לנסות 💜</Btn>
          <button onClick={onDismiss} style={{ border: "none", background: "transparent", color: C.sub, fontFamily: fontStack, fontSize: 15, fontWeight: 600, cursor: "pointer", padding: "6px" }}>לא עכשיו</button>
        </div>
      </div>
    </div>
  );
}

function trackerStats(checkins) {
  let days = 0;
  for (const d in checkins) if (checkins[d] && checkins[d]._done) days++;
  return { days };
}

// A weekly trophy is earned once the week's weekdays have passed (Friday <= today)
// and every eligible non-Saturday day of that program week (from day 3) is completed.
// זהב על שבוע שכל ימיו הושלמו, כסף כשפספסה יום אחד. החלטה של רון, 28 באוגוסט
// 2026: הדרישה מחמירה מעצמה ככל שהתוכנית מתקדמת, כי מספר המשימות ביום גדל,
// ועדי כתבה "קיבלתי רק גביע אחד". ההקלה היא על החיים ולא על ההתנהגות: **היום
// עצמו עדיין חייב להיות שלם**, ומה שמותר הוא לפספס יום.
// כמה ימים נסגרו מתוך כמה נדרשו באותו שבוע. **בשבוע 1 יש ארבעה ימים ולא שישה**,
// כי יומן המעקב נפתח ביום 3, ולכן המספרים במסך החגיגה חייבים להיגזר מכאן ולא
// להיכתב קשיח. רון תפס את זה בצילום: "השלמת חמישה מתוך שישה" בשבוע הראשון.
function weekDayCounts(checkins, startDate, w, today) {
  let done = 0, total = 0;
  for (let dnum = Math.max((w - 1) * 7 + 1, 3); dnum <= w * 7; dnum++) {
    const date = addDays(startDate, dnum - 1);
    if (date > today) break;
    if (parseDay(date).getUTCDay() === 6) continue;
    total++;
    if (checkins[date] && checkins[date]._done) done++;
  }
  return { done, total };
}
function weekTrophyLevel(checkins, startDate, w, today) {
  const fri = addDays(startDate, (w - 1) * 7 + 5);
  if (fri > today) return null;
  let any = false, missed = 0;
  for (let dnum = Math.max((w - 1) * 7 + 1, 3); dnum <= w * 7; dnum++) {
    const date = addDays(startDate, dnum - 1);
    if (date > today) break;
    if (parseDay(date).getUTCDay() === 6) continue;
    any = true;
    if (!(checkins[date] && checkins[date]._done)) missed++;
  }
  if (!any) return null;
  return missed === 0 ? "gold" : missed === 1 ? "silver" : null;
}
function weekTrophyEarned(checkins, startDate, w, today) {
  const fri = addDays(startDate, (w - 1) * 7 + 5);
  if (fri > today) return false;
  let any = false;
  for (let dnum = Math.max((w - 1) * 7 + 1, 3); dnum <= w * 7; dnum++) {
    const date = addDays(startDate, dnum - 1);
    if (date > today) break;
    if (parseDay(date).getUTCDay() === 6) continue;
    any = true;
    if (!(checkins[date] && checkins[date]._done)) return false;
  }
  return any;
}

function CollectionModal({ checkins, startDate, today, viewDate, onClose, keepShabbat, stepsByDate, waterByDate, log, targets, cupMl, activityLog }) {
  const { days } = trackerStats(checkins);
  // **היום שממנו נפתח הארון, ולא "היום".** רון פתח את הארון מיומן של שישי בשבוע 2
  // וקיבל כפתור שמדבר על שבוע 3, כי הוא נשען על התאריך של היום. הכפתור מדבר על
  // השבוע של היום שהיא רואה, וזה גם מה שקורה כשהיא פשוט על היום הנוכחי.
  const dayInView = viewDate || today;
  const dw = dowOf(dayInView);
  const endOfWeek = dw === 6 || dw === 0;
  const week = Math.min(programWeekFor(startDate, dayInView), 10);
  // נושא את מספר השבוע שנפתח, כדי שהקשה על גביע מסוים תדבר עליו ולא על השבוע
  // הנוכחי. רון: "לחצתי על הכפתור של שבוע 2 והוא רושם שבוע 3."
  const [missWeek, setMissWeek] = useState(0);
  const miss = missWeek
    ? missingForWeek(missWeek, startDate, today, keepShabbat, checkins, stepsByDate, waterByDate, log, targets, cupMl, activityLog)
    : [];
  return (
    <SheetShell title="ארון המדליות והגביעים" onClose={onClose}>
      <div style={{ textAlign: "center", padding: "2px 0 8px" }}>
        {days > 0 ? (
          <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: 6, maxHeight: 176, overflowY: "auto", padding: "4px 2px" }}>
            {Array.from({ length: days }).map((_, i) => <img key={i} src={MEDAL_SRC} alt="" width={40} height={40} style={{ display: "block" }} />)}
          </div>
        ) : (
          <img src={MEDAL_SRC} alt="" width={64} height={64} style={{ filter: "grayscale(1) opacity(0.5)" }} />
        )}
        <div style={{ fontSize: 19, fontWeight: 700, color: C.ink, marginTop: 8 }}>{days} {days === 1 ? "מדליה" : "מדליות"}</div>
        <div style={{ fontSize: 14, color: C.sub, marginTop: 2 }}>כל יום שהשלמת שווה מדליה</div>
      </div>
      <div style={{ fontSize: 17, fontWeight: 700, color: C.ink, margin: "10px 0 8px" }}>הגביעים שלך</div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 10 }}>
        {Array.from({ length: 10 }).map((_, i) => {
          const w = i + 1; const level = weekTrophyLevel(checkins, startDate, w, today);
          const started = addDays(startDate, (w - 1) * 7) <= today;
          return (
            <div key={w} onClick={() => { if (started && TRACKER_ENABLED) setMissWeek(w); }} style={{ textAlign: "center", opacity: level ? 1 : 0.32, cursor: started ? "pointer" : "default" }}>
              <img src={trophyForWeek(w, level)} alt="" width={58} height={58} style={{ filter: level ? "none" : "grayscale(1)" }} />
              <div style={{ fontSize: 12, color: level ? C.brandD : C.faint, marginTop: 2 }}>{w >= 10 ? "אלופה" : `שבוע ${w}`}</div>
              {level === "silver" && <div style={{ fontSize: 11, color: C.sub }}>כסף</div>}
            </div>
          );
        })}
      </div>
      {endOfWeek && TRACKER_ENABLED && (
        <div style={{ marginTop: 14 }}><Btn variant="ghost" onClick={() => setMissWeek(week)}>מה נשאר לגביע של שבוע {week}?</Btn></div>
      )}
      <div style={{ fontSize: 13, color: C.faint, marginTop: 10, textAlign: "center", lineHeight: 1.5 }}>הקישי על גביע כדי לראות מה נשאר בשבוע שלו.</div>
      <div style={{ fontSize: 13, color: C.faint, marginTop: 6, textAlign: "center", lineHeight: 1.5 }}>גביע זהב נכנס לארון על שבוע שכל ימיו הושלמו, ראשון עד שישי. אם פספסת יום אחד, נכנס גביע כסף. שבת אינה נחשבת.</div>
      {missWeek > 0 && (
        <div onClick={() => setMissWeek(0)} style={{ position: "fixed", inset: 0, background: "rgba(58,43,48,0.45)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 60, padding: 24 }}>
          <div onClick={(e) => e.stopPropagation()} style={{ background: C.panel, borderRadius: 18, padding: "20px 18px", width: "100%", maxWidth: 340, maxHeight: "82%", display: "flex", flexDirection: "column", fontFamily: fontStack }}>
            <div style={{ fontSize: 19, fontWeight: 700, color: C.ink, marginBottom: 12, flexShrink: 0 }}>מה נשאר לגביע של שבוע {missWeek}?</div>
            <div style={{ overflowY: "auto", flex: 1, minHeight: 0 }}>
            {miss.length === 0 ? (
              <div style={{ fontSize: 15.5, color: C.sub, lineHeight: 1.65 }}>לא נשאר כלום, כל ימי השבוע הושלמו.</div>
            ) : miss.map((d) => (
              <div key={d.date} style={{ marginBottom: 12 }}>
                <div style={{ fontSize: 15.5, fontWeight: 700, color: C.ink }}>יום {HE_DAYS_FULL[parseDay(d.date).getUTCDay()]} · {pad2(parseDay(d.date).getUTCDate())}.{pad2(parseDay(d.date).getUTCMonth() + 1)}</div>
                <div style={{ fontSize: 15, color: C.sub, lineHeight: 1.6, marginTop: 2 }}>{d.tasks.join(" · ")}</div>
              </div>
            ))}
            </div>
            <div style={{ flexShrink: 0, borderTop: `1px solid ${C.line}`, paddingTop: 12, marginTop: 4, fontSize: 13.5, color: C.faint, lineHeight: 1.55 }}>יום אחד אפשר לפספס ועדיין לקבל גביע כסף. שבוע שכולו הושלם מקבל זהב.</div>
            <div style={{ marginTop: 14, flexShrink: 0 }}><Btn onClick={() => setMissWeek(0)}>סגירה</Btn></div>
          </div>
        </div>
      )}
    </SheetShell>
  );
}

// Weekly-summary motivation, indexed by week-1 (1..10). DRAFT copy - owner will refine.
const WEEKLY_MOTIVATION = [
  "כל צעד קטן השבוע הוא הבסיס לשבוע הבא. אני איתך.",
  "הגוף שלך כבר מרגיש את השינוי, גם אם המספרים עוד לא צועקים אותו.",
  "את לא צריכה להיות מושלמת. את צריכה להמשיך - ואת ממשיכה.",
  "השבוע הזה הוכיח שאת מסוגלת. תזכרי את זה כשיהיה קשה.",
  "חצי הדרך מאחורייך. תראי כמה כבר השתנה.",
  "ההרגלים שבנית הופכים לחלק ממך. זה כבר לא מאמץ, זה את.",
  "כל בוקר שבחרת בעצמך השבוע - ניצחון. תספרי אותם.",
  "הגוף בגיל הזה צריך סבלנות ואהבה, ואת נותנת לו בדיוק את זה.",
  "עוד מעט הסיום, ואת נכנסת אליו חזקה יותר משהתחלת.",
  "השבוע התוכנית מסתיימת, אבל העבודה שלך לא. כל מה שבנית בעשרת השבועות האלה - ההרגלים, המודעות, הדרך שבה את מתייחסת לעצמך - זה בדיוק מה שישמור על התוצאות הלאה. הסוד הוא להתמיד: להמשיך לזוז, לאכול נכון, לישון ולשתות, גם בלי המעקב היומי. את כבר יודעת איך. מכאן זה פשוט להמשיך להיות הגרסה הזאת של עצמך, יום אחרי יום. גאה בך, ובוטחת בך. 💜",
];

const SUMMARY_COUNT_PHRASE = {
  journal: (c) => `מילאת יומן תזונה ב-${c} ימים`,
  drinkbefore: (c) => `שתית לפני הארוחות ב-${c} ימים`,
  protein: (c) => `הגעת ליעד החלבון ב-${c} ימים`,
  noscreens: (c) => `בלי מסכים לפני השינה ב-${c} ימים`,
  stopeating: (c) => `הפסקת לאכול שעתיים לפני השינה ב-${c} ימים`,
  breathing: (c) => `תרגלת נשימות ב-${c} ימים`,
  gratitude: (c) => `כתבת הכרת תודה ב-${c} ימים`,
  grains: (c) => `דגנים מלאים או קטניות ב-${c} ימים`,
  goodfat: (c) => `שומן בריא ב-${c} ימים`,
  pelvic: (c) => `תרגלת רצפת אגן ב-${c} ימים`,
  probiotics: (c) => `פרוביוטיקה ב-${c} ימים`,
  antiinflam: (c) => `מזון אנטי-דלקתי ב-${c} ימים`,
  calcium: (c) => `מזון עשיר בסידן ב-${c} ימים`,
  sun: (c) => `חשיפה לשמש ב-${c} ימים`,
  strength: (c) => `עשית ${c} אימוני כוח`,
  mobility: (c) => `עשית ${c} אימוני מוביליטי`,
};
const SUMMARY_AVG_PHRASE = {
  veg: (a) => `בממוצע ${a.avg} צבעי ירקות ביום`,
  mealorder: (a) => `בממוצע ${a.avg} ארוחות בסדר אכילה ביום`,
  water: (a) => `שתית בממוצע ${a.avg} כוסות מים ביום`,
  sleephours: (a) => `ישנת בממוצע ${a.avg} שעות, ב-${a.n} לילות שדיווחת`,
  fasting: (a) => `חלון צום בממוצע ${a.avg} שעות`,
};

function summaryWeekDates(week, startDate, today, keepShabbat) {
  const out = []; const maxT = new Date(today).getTime();
  for (let dnum = (week - 1) * 7 + 1; dnum <= week * 7; dnum++) {
    const d = addDays(startDate, dnum - 1);
    if (new Date(d).getTime() > maxT) break;
    if (!unlockedOn(startDate, d, CHECKIN_UNLOCK)) continue;
    if (!tasksForDate(startDate, d, keepShabbat).length) continue;
    out.push(d);
  }
  return out;
}
function summaryStepsAvg(week, startDate, today, stepsByDate) {
  if (week < 1) return null;
  let sum = 0, n = 0; const maxT = new Date(today).getTime();
  for (let dnum = (week - 1) * 7 + 1; dnum <= week * 7; dnum++) {
    const d = addDays(startDate, dnum - 1);
    if (new Date(d).getTime() > maxT) break;
    const v = stepsByDate[d];
    if (v != null && v > 0) { sum += v; n++; }
  }
  return n ? Math.round(sum / n) : null;
}
function weeklySummaryData(week, startDate, today, checkins, log, stepsByDate, waterByDate, targets, cupMl, keepShabbat, dailyTarget, fasting, activityLog) {
  const dates = summaryWeekDates(week, startDate, today, keepShabbat);
  const counts = {}, sums = {}, ns = {};
  let calSum = 0, calN = 0, protSum = 0, protN = 0, calOnGoal = 0, sleepDays = 0, grainsDays = 0;
  for (const d of dates) {
    const ans = checkins[d] || {};
    const au = autoStatusFor(d, stepsByDate, waterByDate, log, targets, cupMl, activityLog);
    let sleepDay = false, grainDay = false;
    for (const t of tasksForDate(startDate, d, keepShabbat, fasting)) {
      if (t.type === "number") {
        let v = null;
        if (t.auto === "steps") v = stepsByDate[d];
        else if (t.auto === "water") v = waterMlOf(waterByDate[d]); // millilitres, NOT cups - the summary text formats it as litres
        else v = ans[t.id];
        if (v != null && v > 0) { sums[t.id] = (sums[t.id] || 0) + v; ns[t.id] = (ns[t.id] || 0) + 1; }
      } else if (taskDone(t, ans, au)) {
        counts[t.id] = (counts[t.id] || 0) + 1;
        if (t.id === "noscreens" || t.id === "stopeating") sleepDay = true; // at least one sleep-improvement task that day
        if (t.id === "grains" || t.id === "goodfat") grainDay = true; // at least one of whole-grains / healthy-fat that day
      }
    }
    if (sleepDay) sleepDays++;
    if (grainDay) grainsDays++;
    const dl = log.filter((e) => e.date === d);
    if (dl.length) {
      const kc = dl.reduce((s, e) => s + (e.kcal || 0), 0);
      const pr = dl.reduce((s, e) => s + (e.p || 0), 0);
      calSum += kc; calN++; protSum += pr; protN++;
      if (dailyTarget > 0 && kc >= dailyTarget * 0.95 && kc <= dailyTarget * 1.05) calOnGoal++;
    }
  }
  const avgs = {};
  // משימה שמסומנת decimal מדווחת בחצאים, ולכן ממוצע מעוגל לשלם היה מוחק בדיוק את
  // מה שהיא דיווחה: מי שישנה 6.5 כל לילה הייתה קוראת "בממוצע 7". עשרוני אחד, ובכל
  // שאר המשימות שום דבר לא זז (ממוצע צעדים בעשרוני הוא רעש).
  for (const id in sums) {
    const dec = CHECKIN_TASKS.some((t) => t.id === id && t.decimal);
    const a = sums[id] / ns[id];
    avgs[id] = { avg: dec ? Math.round(a * 10) / 10 : Math.round(a), n: ns[id] };
  }
  return {
    days: dates.length, counts, avgs,
    journalDays: calN, sleepDays, grainsDays,
    cal: calN ? { avg: Math.round(calSum / calN), target: Math.round(dailyTarget), onGoal: calOnGoal } : null,
    protein: protN ? { avg: Math.round(protSum / protN), target: targets.protein } : null,
    stepsPrev: summaryStepsAvg(week - 1, startDate, today, stepsByDate),
  };
}

// ---- Weeks 2-10 weekly summary: curated per-week narrative (Anat voice). ----
// Each week shows a CURATED subset of tasks (not every active task), matching the WhatsApp summaries.
const WK_INTRO = {
  2: ["שבועיים של תנועה קדימה - וכל פעולה שעשית בהם נחשבת! 🌱", "לא תמיד הכל נכנס בול לשגרה, וזה בסדר גמור. כל משימה שביצעת היא הוכחה שאת בוחרת בעצמך, וזה מה שבאמת חשוב.", "יש פה התקדמות, ויש רצון - וזה כל מה שצריך כדי לבנות יסודות חזקים לאורך זמן.", "בואי נעבור על המשימות:"],
  3: ["השבוע הזה הוכחת לעצמך שאת מחויבת לתהליך ולשיפור באיכות החיים שלך, וכל משימה שביצעת היא הצלחה בפני עצמה.", "שימי לב למה כן עבד, תני מקום למה שפחות, ותזכרי: שינוי אמיתי נבנה עם גמישות וסבלנות 🙏", "בואי נעבור על המשימות ונראה איך את מעלה הילוך מכאן:"],
  4: ["כבר חודש שלם של בחירה בעצמך - זה הישג ענק! 🎉", "ההתמדה שלך לאורך 4 שבועות מוכיחה שאת ממש בונה הרגלים שמחזיקים לאורך זמן. מה שעשית עד עכשיו הוא בסיס מצוין - זה הזמן להקשיב לעצמך, להתכוונן ולדייק את ההמשך. גם תהליך עמוק לוקח זמן להתייצב, ואת בתנועה הנכונה.", "בואי נעבור על המשימות ונראה איך את מעלה הילוך מכאן:"],
  5: ["חמישה שבועות של עשייה, עקביות ובחירה מודעת בעצמך - זה הישג מרגש! 🌟", "כשאת מתמידה, את לא רק בונה תוצאות - את בונה אמון בעצמך. כל שבוע מחזק את הבסיס שלך, וכל צעד מעיד על עוצמה פנימית אמיתית. מה שביצעת חשוב, ומה שלא - לא מבטל שום דבר.", "בואי נעבור על המשימות:"],
  6: ["שישה שבועות של התקדמות - זה כבר לא הרגל, זו דרך חיים 💪", "ההתמדה שלך מוכיחה שוב שאת מחויבת לעצמך ולבריאות שלך, וזה ניכר בכל רמה - בגוף, בנפש ובמחשבה. וזכרי, כל פעולה שעשית היא בחירה בעצמך, וכל בחירה כזו שווה המון. המסע הזה הוא לא מבחן - אלא תהליך שמתקדם בדיוק בקצב שלך 💛", "בואי נעבור על המשימות:"],
  7: ["איזו דרך מרשימה עברת - 7 שבועות של מחויבות לעצמך! 👏", "את כבר לא בתחילת הדרך - את עמוק בתוך תהליך של שינוי אמיתי. ההתמדה שלך מוכיחה שוב ושוב שכשאת בוחרת בעצמך, את פורחת 🌸", "בואי נעבור על המשימות:"],
  8: ["שמונה שבועות של בחירה מודעת בעצמך - זה מרשים ומעורר השראה ✨", "ההתמדה שלך היא לא רק עדות למחויבות - היא הדרך שבה את בונה שגרה חדשה ובריאה יותר. אולי לא הכל יצא לפי התכנון, אבל כל דבר שבחרת לעשות היה משמעותי. היופי בתהליך הזה הוא שהוא גמיש, נושם ומתאים את עצמו אלייך, לא להפך.", "בואי נעבור על המשימות:"],
  9: ["כמעט 10 שבועות של התמדה - זה לא מובן מאליו, זה מרשים! 👏", "מהשבוע הראשון ועד עכשיו את מראה יציבות, נחישות והקשבה אמיתית לעצמך, והדרך שעשית עד כה היא כבר הישג בפני עצמו. וגם אם השבוע היה פחות מדויק - את עדיין ממשיכה בדרך שלך. החוכמה היא לא דווקא להספיק הכול, אלא לדעת לחזור לדברים שפספסת, ויש לך מספיק זמן לשם כך (עוד 3 חודשים שהאפליקציה פתוחה לך).", "בואי נעבור על המשימות:"],
  10: ["10 שבועות של בחירה יומיומית בעצמך - וזה ניכר בכל צעד שלך 💪", "ההתמדה, המחויבות והנוכחות שלך הפכו את התהליך הזה למשהו עמוק ואמיתי. את יוצאת מהתוכנית לא רק עם תוצאות - אלא עם הרגלים, הבנה חדשה וכלים שילוו אותך קדימה. וזכרי, אין איחורים - יש לך עוד 3 חודשים לחזור למשימות, להשלים ולעבור שוב על התכנים, בזמן שלך.", "בואי נעבור על המשימות:"],
};
const WK_OUTRO = {
  2: { lines: ["🌿 שבוע חדש = הזדמנות חדשה לזרוח!", "בחרי בעצמך גם השבוע, בצעד אחד בכל פעם - וזה כל מה שצריך 💫", "נמשיך ביום א' הקרוב, בינתיים מאחלת לך סוף שבוע מקסים ואל תשכחי את המשימות החדשות שלך 🙏"], ps: "כשאת עושה את הדברים בהדרגה - אין שום דבר שגדול עליך!" },
  3: { lines: ["השבוע החדש שלפניך הוא הזדמנות לבחור שוב בעצמך - ולהוכיח לעצמך כמה את יכולה. המשיכי כך, את לגמרי בכיוון הנכון 🚀", "נמשיך ביום א' הקרוב, בינתיים תעשי כיף בסוף השבוע ואל תשכחי את המשימות החדשות שלך 🙏"], ps: "זכרי, הרגע שבו תתחילי להתייחס לכל קושי בדרך כעוד מדרגה שמאפשרת לך לצמוח - יהיה רגע שיכול לשנות את חייך!" },
  4: { lines: ["השבוע הבא? הזדמנות לחגוג את הדרך ולהמשיך לעלות שלב 💪 דף חדש, אנרגיה חדשה - ממשיכים קדימה, עם חיוך ואמונה בך ✨", "נמשיך ביום א' הקרוב, בינתיים תעשי כיף בסוף השבוע ואל תשכחי את המשימות החדשות שלך 🙏"] },
  5: { lines: ["השבוע הבא? הזדמנות להרגיש אפילו יותר קלילה, חזקה ומדויקת 💪 השבוע החדש הוא לא תיקון - הוא המשך.", "אני איתך - והדרך שלך פשוט מעוררת השראה ✨", "נמשיך ביום א' הקרוב, בינתיים תעשי כיף בסוף השבוע ואל תשכחי את המשימות החדשות שלך 🙏"] },
  6: { lines: ["🌟 השבוע החדש מביא איתו הזדמנות לרענן, להתחזק, ולהתקרב עוד צעד למה שמדויק לך. אין צורך להיות מושלמת - רק להמשיך לבחור בעצמך, בכל יום מחדש 💖", "אני איתך - והדרך שלך פשוט מעוררת השראה ✨", "נמשיך ביום א' הקרוב..."] },
  7: { lines: ["בשבוע הבא מזמינה אותך להמשיך ללטש, ליהנות מההישגים - ולהתאהב בתהליך עוד יותר 💪", "נמשיך ביום א' הקרוב...", "סופ\"ש נעים ✨"] },
  8: { lines: ["השבוע הבא מחכה לך עם עוד שלב בהתפתחות - תני לעצמך ליהנות מהדרך 🌷", "נמשיך ביום א' הקרוב...", "סופ\"ש נעים ✨"] },
  9: { lines: ["הזדמנות ליהנות מהפירות של כל מה שבנית עד עכשיו, ולהמשיך את התהליך בקצב שלך, בלי לחץ ועם הרבה אמונה 💛", "נמשיך ביום א' הקרוב...", "סופ\"ש נעים ✨"] },
  10: { lines: ["זה אולי השבוע האחרון בתוכנית - אבל זו רק ההתחלה שלך 💫", "תזכרי: את יודעת להוביל את עצמך. כל מה שאת צריכה כבר נמצא בתוכך - יש לך את הזמן, יש לך את הכלים, ובעיקר יש לך את עצמך.", "אני גאה בך, ונרגשת לראות איך תמשיכי לפרוח גם בהמשך 🌸", "אני איתך 💜"] },
};
const WK_TASKS = {
  2: ["steps", "journal", "strength", "veg_order"],
  3: ["steps", "journal", "strength", "veg_order", "water_full", "protein"],
  4: ["steps", "strength", "veg_order", "water_full", "protein", "sleep_full", "breathing"],
  5: ["steps", "strength", "water_full", "protein", "sleep_full", "breathing", "gratitude"],
  6: ["steps", "strength", "water_full", "grains_split", "sleep_full", "gratitude", "protein"],
  7: ["steps", "strength", "pelvic", "water_full", "grains_combined", "sleep_full", "gratitude", "protein", "probiotics"],
  8: ["steps", "strength", "pelvic", "water_simple", "grains_combined", "sleep_simple", "protein", "probiotics", "antiinflam", "fasting"],
  9: ["steps", "strength_mobility", "pelvic", "water_simple", "grains_combined", "sleep_simple", "protein", "probiotics", "antiinflam", "bonedensity", "fasting"],
  10: ["steps", "strength_mobility", "pelvic", "water_simple", "grains_combined", "sleep_simple", "protein", "probiotics", "antiinflam", "bonedensity", "fasting"],
};
// Build one summary line {t:title, e:emoji, d:detail, isNew?} from app data. Returns null to skip (e.g. fasting when off).
// Hebrew dual-aware count phrases for the weekly summary (0 and 1 are handled inline below; these add the dual form for exactly 2).
function sumDays(n) { return n === 1 ? "יום אחד" : n === 2 ? "יומיים" : `${n} ימים`; }
function sumBDays(n) { return n === 1 ? "ביום אחד" : n === 2 ? "ביומיים" : `ב-${n} ימים`; }
function sumTimes(n) { return n === 1 ? "פעם אחת" : n === 2 ? "פעמיים" : `${n} פעמים`; }
// Water is stored in millilitres. The summary shows litres, because the goal itself is defined in
// litres (2 litres a day) while a "cup" changes with each woman's personal cup size.
// One decimal, with no trailing zero: 0.8 / 1.2 / 2 (not 2.0).
function litersTxt(ml) {
  const l = Math.round((ml || 0) / 100) / 10;
  return `${l} ליטר`;
}

function summaryTaskLine(key, week, data, fasting) {
  const A = data.avgs || {}, K = data.counts || {};
  const avg = (id) => (A[id] ? A[id].avg : 0);
  const navg = (id) => (A[id] ? A[id].n : 0);
  const cnt = (id) => (K[id] || 0);
  const amt = (v, one, many) => (v === 1 ? one : `${typeof v === "number" ? v.toLocaleString() : v} ${many}`); // singular-aware amount
  switch (key) {
    case "steps": {
      const n = navg("steps"), a = avg("steps").toLocaleString();
      const d = n === 0 ? "השבוע עוד לא דיווחת על הצעדים."
        : n === 1 ? `השבוע דיווחת פעם אחת על הצעדים - ${a} צעדים ביום.`
        : <>השבוע דיווחת {sumTimes(n)} על הצעדים. ממוצע הצעדים לימים שדיווחת <b>השבוע</b> - {a} צעדים ביום בממוצע.</>;
      return { e: "💃", t: "משימת הצעדים", d };
    }
    case "journal": {
      const c = cnt("journal") || data.journalDays || 0;
      const d = c === 0 ? "השבוע עוד לא מילאת יומן מעקב תזונה."
        : c === 1 ? "מילאת יומן מעקב תזונה ביום אחד."
        : `במהלך ${sumDays(c)} מילאת יומן מעקב תזונה.`;
      return { e: "✍️", t: "משימת יומן תזונה", d };
    }
    case "strength": {
      const c = cnt("strength");
      const d = c === 0 ? "השבוע עוד לא ביצעת אימוני כוח."
        : c === 1 ? "ביצעת השבוע אימון כוח אחד."
        : `ביצעת השבוע ${c} אימוני כוח.`;
      return { e: "🦾", t: "משימת אימוני כוח", d };
    }
    case "strength_mobility": {
      const s = cnt("strength"), m = cnt("mobility");
      const sTxt = s === 0 ? "לא ביצעת אימוני כוח" : s === 1 ? "ביצעת אימון כוח אחד" : `ביצעת ${s} אימוני כוח`;
      const mTxt = m === 0 ? "ולא אימוני מוביליטי" : m === 1 ? "ואימון מוביליטי אחד" : `ו-${m} אימוני מוביליטי`;
      const d = (s === 0 && m === 0) ? "השבוע עוד לא ביצעת אימוני כוח או מוביליטי." : `השבוע ${sTxt} ${mTxt} 🤸‍♀️`;
      return { e: "🦾", t: "משימת אימוני כוח ומוביליטי", d };
    }
    case "veg_order": {
      const v = avg("veg"), mo = avg("mealorder");
      const d = (v === 0 && mo === 0) ? "השבוע עוד לא דיווחת על שילוב ירקות וסדר אכילה."
        : `שילבת בממוצע ${amt(v, "צבע אחד", "צבעים")} של ירקות בכל יום, וגם שילבת סדר אכילה ב${mo === 1 ? "ארוחה אחת" : `-${mo} ארוחות`} בממוצע!`;
      return { e: "🥦", t: "משימות תזונה - שילוב ירקות וסדר אכילה", d };
    }
    case "water_full": {
      const db = cnt("drinkbefore"), ml = avg("water"), n = navg("water");
      // The average is over the days she reported, not over the whole week - say so, otherwise it reads as a daily average.
      const amtTxt = n === 0 ? "עדיין לא דיווחת על שתיית מים"
        : n === 1 ? `דיווחת על שתייה ביום אחד, ושתית ${litersTxt(ml)}`
        : `דיווחת על שתייה ${sumBDays(n)}, ובהם שתית בממוצע ${litersTxt(ml)} ביום, מתוך יעד של 2 ליטר`;
      const d = db === 0 ? `בשבוע האחרון עדיין לא דיווחת על מים לפני הארוחה. ${amtTxt}.`
        : `בשבוע האחרון, ${sumBDays(db)} שתית מים לפני הארוחה. ${amtTxt}.`;
      return { e: "🥛", t: "משימת שתיית מים", d };
    }
    case "water_simple": {
      const ml = avg("water"), n = navg("water");
      const d = n === 0 ? "השבוע עוד לא דיווחת על שתיית מים."
        : n === 1 ? `השבוע דיווחת על שתיית מים ביום אחד, ושתית ${litersTxt(ml)}. היעד הוא 2 ליטר ביום.`
        : `השבוע דיווחת על שתיית מים ${sumBDays(n)}. בימים שדיווחת שתית בממוצע ${litersTxt(ml)} ביום, מתוך יעד של 2 ליטר.`;
      return { e: "🥛", t: "משימת שתיית מים", d };
    }
    case "protein": {
      const c = cnt("protein");
      const d = c === 0 ? "השבוע עוד לא עמדת ביעד החלבון."
        : c === 1 ? "ביום אחד עמדת ביעד החלבון שלך."
        : `במהלך ${sumDays(c)} עמדת ביעד החלבון שלך.`;
      return { e: "🍶", t: "משימת יעד חלבון", d };
    }
    case "sleep_full": {
      const sd = data.sleepDays || 0, h = avg("sleephours");
      const base = sd === 0 ? "השבוע עוד לא ביצעת את משימות שיפור השינה" : sd === 1 ? "ביום אחד ביצעת את משימות שיפור השינה" : `במהלך ${sumDays(sd)} ביצעת את משימות שיפור השינה`;
      const hTxt = h > 0 ? ` וישנת בממוצע ${amt(h, "שעה אחת", "שעות")} בימים שדיווחת` : "";
      const d = (sd === 0 && h === 0) ? "השבוע עוד לא דיווחת על השינה." : `${base}${hTxt}.`;
      return { e: "😴", t: "משימת שיפור השינה", d };
    }
    case "sleep_simple": {
      const h = avg("sleephours");
      const d = h === 0 ? "השבוע עוד לא דיווחת על שעות שינה." : `ישנת בממוצע ${amt(h, "שעה אחת", "שעות")} בימים שדיווחת.`;
      return { e: "😴", t: "משימת שיפור השינה", d };
    }
    case "breathing": {
      const c = cnt("breathing");
      const d = c === 0 ? "השבוע עוד לא ביצעת תרגילי נשימה."
        : c === 1 ? "ביום אחד ביצעת תרגילי נשימה."
        : `במהלך ${sumDays(c)} ביצעת תרגילי נשימה.`;
      return { e: "😮‍💨", t: "משימת תרגול נשימה", d };
    }
    case "gratitude": {
      const c = cnt("gratitude");
      const d = c === 0 ? "השבוע עוד לא ביצעת את משימת הכרת התודה."
        : c === 1 ? "ביום אחד ביצעת את משימת הכרת התודה."
        : `במהלך ${sumDays(c)} ביצעת את משימת הכרת התודה.`;
      return { e: "🙏", t: "משימת הכרת התודה", d };
    }
    case "grains_split": {
      const gf = cnt("goodfat"), gr = cnt("grains");
      const part = (n, label) => n === 0 ? `עדיין לא הוספת ${label}` : n === 1 ? `ביום אחד הוספת ${label}` : `${sumBDays(n)} הוספת ${label}`;
      const d = (gf === 0 && gr === 0) ? "השבוע עוד לא הוספת שומן בריא או דגנים מלאים." : `${part(gf, "שומן בריא")}, ו${part(gr, "דגנים מלאים ו/או קטניות")}.`;
      return { e: "🌱", t: "משימת תזונה - שילוב דגנים מלאים ושומנים בריאים", d };
    }
    case "grains_combined": {
      const c = data.grainsDays || 0;
      const d = c === 0 ? "השבוע עוד לא הוספת דגנים מלאים, קטניות או שומן בריא."
        : c === 1 ? "ביום אחד הוספת דגנים מלאים ו/או קטניות ו/או שומן בריא."
        : `במהלך ${sumDays(c)} הוספת דגנים מלאים ו/או קטניות ו/או שומן בריא.`;
      return { e: "🌱", t: "משימת תזונה - שילוב דגנים מלאים ושומנים בריאים", d };
    }
    case "pelvic": {
      const c = cnt("pelvic");
      const d = c === 0 ? "השבוע עוד לא תרגלת את משימת רצפת האגן."
        : c === 1 ? "תרגלת את משימת רצפת האגן פעם אחת."
        : `תרגלת את משימת רצפת האגן ${sumTimes(c)}.`;
      return { e: "🧘‍♀️", t: "משימת רצפת האגן", d, isNew: week === 7 };
    }
    case "probiotics": {
      const c = cnt("probiotics");
      const d = c === 0 ? "השבוע עוד לא הוספת פרוביוטיקה לתזונה."
        : c === 1 ? "הוספת פרוביוטיקה לתזונה ביום אחד."
        : `הוספת פרוביוטיקה לתזונה במשך ${sumDays(c)}.`;
      return { e: "🪄", t: "משימת פרוביוטיקה", d, isNew: week === 7 };
    }
    case "antiinflam": {
      const c = cnt("antiinflam");
      const d = c === 0 ? "השבוע עוד לא עשית את משימת המזון האנטי-דלקתי."
        : c === 1 ? "עשית את משימת המזון האנטי-דלקתי ביום אחד."
        : `עשית את משימת המזון האנטי-דלקתי במשך ${sumDays(c)}.`;
      return { e: "🙅‍♀️", t: "משימת מזון אנטי-דלקתי", d };
    }
    case "bonedensity": {
      const ca = cnt("calcium"), su = cnt("sun");
      const part = (n, verb) => n === 0 ? `עדיין לא ${verb}` : n === 1 ? `ביום אחד ${verb}` : `במשך ${sumDays(n)} ${verb}`;
      const d = (ca === 0 && su === 0) ? "השבוע עוד לא דיווחת על סידן וחשיפה לשמש." : `${part(ca, "הוספת לתזונה מזון עשיר בסידן")}, ו${part(su, "דאגת לחשיפה בריאה לשמש")}.`;
      return { e: "🦴", t: "משימת צפיפות העצם", d };
    }
    case "fasting": return fasting ? { e: "🕘", t: "משימת צום לסירוגין (רשות)", d: avg("fasting") === 0 ? "השבוע עוד אין נתוני צום לסירוגין." : `חלון הצום שלך נמשך ${amt(avg("fasting"), "שעה אחת", "שעות")} בממוצע.` } : null;
    default: return null;
  }
}

function WeeklySummaryModal({ date, startDate, today, checkins, log, stepsByDate, waterByDate, targets, cupMl, keepShabbat, name, dailyTarget, stepGoal, fasting, hideRewards, activityLog, onClose }) {
  const week = Math.min(programWeekFor(startDate, date), 10);
  const data = weeklySummaryData(week, startDate, today, checkins, log, stepsByDate, waterByDate, targets, cupMl, keepShabbat, dailyTarget, fasting, activityLog);
  // One-time baseline sanity note: Friday of week 2 only. If she is tracking well BELOW her goal,
  // gently suggest a more realistic baseline (set in the profile). Anat's gradual increases continue from it.
  const wkStepAvg = data.avgs.steps ? data.avgs.steps.avg : null;
  const stepRecheckDir = (week === 2 && stepGoal != null && wkStepAvg != null)
    ? (wkStepAvg < stepGoal * 0.8 ? "low" : wkStepAvg > stepGoal * 1.2 ? "high" : null)
    : null;
  const wk1 = week === 1;
  const WK_ORD = ["", "הראשון", "השני", "השלישי", "הרביעי", "החמישי", "השישי", "השביעי", "השמיני", "התשיעי", "העשירי"];
  const titleEl = <div style={{ fontWeight: 800, color: C.brandD, textAlign: "center", fontSize: 17.5, lineHeight: 1.4, marginBottom: 12 }}>{`סיכום שבועי של משימות השבוע ${WK_ORD[week] || ""} שלך במיי פריים!`}</div>;
  // Achievements earned THIS week: daily medals (completed days) + the weekly trophy.
  let wkMedals = 0;
  for (let dnum = (week - 1) * 7 + 1; dnum <= week * 7; dnum++) {
    const d = addDays(startDate, dnum - 1);
    if (d > today) break;
    if (checkins[d] && checkins[d]._done) wkMedals++;
  }
  const wkLevel = weekTrophyLevel(checkins, startDate, week, today);
  const wkTrophy = !!wkLevel;
  const achievementsEl = (!hideRewards && (wkMedals > 0 || wkTrophy)) ? (
    <div style={{ background: C.panel, border: `1.5px solid ${C.brand}`, borderRadius: 16, marginTop: 16, padding: "18px 14px", textAlign: "center", boxShadow: "0 2px 10px rgba(168,66,92,0.10)" }}>
      <div style={{ fontSize: 18.5, fontWeight: 800, color: C.brandD, marginBottom: 14 }}>ההישגים שלך השבוע 🏆</div>
      {wkMedals > 0 && (
        <div style={{ marginBottom: wkTrophy ? 18 : 0 }}>
          <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: 6, marginBottom: 8 }}>
            {Array.from({ length: wkMedals }).map((_, i) => (<img key={i} src={MEDAL_SRC} alt="" width={48} height={48} style={{ display: "block" }} />))}
          </div>
          <div style={{ fontSize: 16, fontWeight: 700, color: C.ink }}>{wkMedals} {wkMedals === 1 ? "מדליה יומית" : "מדליות יומיות"} השבוע</div>
          <div style={{ fontSize: 14, color: C.sub, marginTop: 2 }}>כל יום שהשלמת 💜</div>
        </div>
      )}
      {wkTrophy && (
        <div>
          <img src={trophyForWeek(week, wkLevel)} alt="" width={92} height={92} style={{ display: "block", margin: "0 auto", filter: "drop-shadow(0 2px 4px rgba(0,0,0,0.2))" }} />
          <div style={{ fontSize: 16, color: C.brandD, fontWeight: 800, marginTop: 6 }}>{wkLevel === "silver" ? "גביע כסף נכנס לארון! 🎉" : week >= 10 ? "גביע האלופה נכנס לארון! 🎉" : "גביע השבוע נכנס לארון! 🎉"}</div>
        </div>
      )}
    </div>
  ) : null;
  const stepsDays = data.avgs.steps ? data.avgs.steps.n : 0;
  const stepsAvg = data.avgs.steps ? data.avgs.steps.avg : 0;
  const journalDays = data.journalDays || 0;
  const wk1HasData = stepsDays > 0 || journalDays > 0;
  const wk1StepsLine = stepsDays === 0
    ? "השבוע עוד לא דיווחת על הצעדים."
    : stepsDays === 1
    ? `השבוע דיווחת פעם אחת על הצעדים - ${stepsAvg.toLocaleString()} צעדים ביום.`
    : <>השבוע דיווחת {sumTimes(stepsDays)} על הצעדים. ממוצע הצעדים לימים שדיווחת <b>השבוע</b> - {stepsAvg.toLocaleString()} צעדים ביום בממוצע.</>;
  const wk1JournalLine = journalDays === 0
    ? "השבוע עוד לא מילאת יומן מעקב תזונה."
    : journalDays === 1
    ? "מילאת יומן מעקב תזונה ביום אחד."
    : `במהלך ${sumDays(journalDays)} מילאת יומן מעקב תזונה.`;
  const wk1Lines = [
    "סיימת את השבוע הראשון שלך - וזה לגמרי שווה חגיגה! 🎉",
    "כל פעולה שביצעת השבוע היא משמעותית, ועוד צעד בכיוון הנכון 🌱",
    "ההתחלה הזו מראה שיש לך את כל מה שצריך בשביל להצליח.",
    wk1StepsLine,
    wk1JournalLine,
    "אני גאה בך - תמשיכי להוביל את עצמך קדימה 💖",
    "נמשיך ביום א' הקרוב, בינתיים תעשי כיף בסוף השבוע ואל תשכחי את המשימות החדשות שלך 🙏",
    "אני איתך,",
  ];
  const emptyState = <div style={{ textAlign: "center", color: C.sub, padding: "24px 12px", lineHeight: 1.7 }}>עוד אין נתונים לשבוע הזה.<br />ברגע שתתחילי למלא, הסיכום יופיע כאן.</div>;
  const hasData = (data.avgs && Object.keys(data.avgs).length > 0) || (data.counts && Object.keys(data.counts).length > 0) || !!data.journalDays;
  // כמה ימים בשבוע יש בהם דיווח כלשהו. סימן אחד בשבוע הספיק כדי לפתוח את כל טקסט
  // השבח, ואז הוא בירך אותה על שבוע מוצלח ומיד מנה שש שורות של "עוד לא דיווחת".
  // רון, 28 באוגוסט 2026: "אין לזה קשר למציאות."
  let reportedDays = 0;
  for (let dnum = (week - 1) * 7 + 1; dnum <= week * 7; dnum++) {
    const d = addDays(startDate, dnum - 1);
    if (d > today) break;
    const ans = checkins[d] || {};
    const any = Object.keys(ans).some((k) => k !== "_done")
      || ((stepsByDate && stepsByDate[d]) > 0)
      || (waterMlOf(waterByDate ? waterByDate[d] : 0) > 0)
      || (log || []).some((e) => e.date === d);
    if (any) reportedDays++;
  }
  const thinWeek = hasData && reportedDays < 3;
  // בקול המערכת ובלי חתימה של ענת: זה חישוב שלנו ולא משהו שהיא אמרה. ובלי
  // "לא מילאת" ובלי שאלה, לפי החלטת רון.
  const thinState = (
    <div style={{ background: C.bg, borderRadius: 14, padding: "18px 16px", color: C.ink, fontSize: 16, lineHeight: 1.7 }}>
      <div style={{ fontWeight: 800, marginBottom: 8 }}>עוד אין מספיק נתונים לסיכום השבועי</div>
      <div style={{ color: C.sub }}>הסיכום נבנה ממה שמילאת ביומן המעקב, והשבוע יש דיווח {reportedDays === 1 ? "מיום אחד בלבד" : `מ${sumDays(reportedDays)} בלבד`}.</div>
      <div style={{ color: C.sub, marginTop: 8 }}>אפשר להשלים ימים שעברו דרך סרגל הימים שלמעלה, והסיכום יופיע.</div>
    </div>
  );
  const intro = WK_INTRO[week] || [];
  const outro = WK_OUTRO[week] || { lines: [] };
  const taskLines = (WK_TASKS[week] || []).map((k) => summaryTaskLine(k, week, data, fasting)).filter(Boolean);
  const recheckBox = stepRecheckDir && (
    <div style={{ background: C.amberBg, border: `1.5px solid ${C.amber}`, borderRadius: 14, padding: "14px", margin: "4px 0 14px", fontSize: 15.5, color: C.ink, lineHeight: 1.65, textAlign: "right" }}>
      {stepRecheckDir === "low"
        ? <>שמנו לב שהשבוע הלכת בממוצע <b>{wkStepAvg.toLocaleString()}</b> צעדים ביום, מתחת ליעד הנוכחי ({stepGoal.toLocaleString()}). אם היעד מרגיש גבוה - אפשר לכוון בפרופיל בסיס ריאלי יותר שתנצחי אותו, וממנו נמשיך לעלות בהדרגה יחד 💜</>
        : <>כל הכבוד - השבוע הלכת בממוצע <b>{wkStepAvg.toLocaleString()}</b> צעדים ביום, הרבה מעל היעד ({stepGoal.toLocaleString()}). את עוברת אותו שוב ושוב - אם בא לך אתגר, אפשר לכוון בפרופיל בסיס גבוה יותר, וממנו נמשיך לעלות בהדרגה יחד 💜</>}
    </div>
  );
  return (
    <SheetShell title={`סיכום שבוע ${week}`} onClose={onClose} className="no-textscale">
      {wk1 ? (
        !wk1HasData ? emptyState : thinWeek ? thinState : (
          <div style={{ background: C.brandBg, borderRadius: 14, padding: "16px", color: C.ink, fontSize: 16, lineHeight: 1.7 }}>
            {titleEl}
            {wk1Lines.map((ln, i) => (<div key={i} style={{ marginBottom: 8 }}>{ln}</div>))}
            <div style={{ fontWeight: 800, color: C.ink, marginBottom: 10 }}>ענת</div>
            <div style={{ fontSize: 16, color: C.ink, lineHeight: 1.7, marginTop: 8 }}><b>נ.ב.</b> אל תחששי לצאת מאזור הנוחות שלך - זה פתח לדברים מדהימים שמחכים לך בהמשך הדרך!</div>
            {achievementsEl}
          </div>
        )
      ) : !hasData ? emptyState : thinWeek ? thinState : (
        <div style={{ background: C.brandBg, borderRadius: 14, padding: "16px", color: C.ink, fontSize: 16, lineHeight: 1.7 }}>
          {titleEl}
          {intro.map((p, i) => (<div key={`i${i}`} style={{ marginBottom: 8 }}>{p}</div>))}
          <div style={{ display: "flex", flexDirection: "column", gap: 12, margin: "12px 0" }}>
            {taskLines.map((l, i) => (
              <div key={`t${i}`}>
                <div style={{ fontWeight: 700, color: C.ink, display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  {l.isNew && <span style={{ fontSize: 12, fontWeight: 700, color: "#fff", background: C.brand, borderRadius: 8, padding: "1px 8px" }}>חדש</span>}
                  <span>{l.t} {l.e}</span>
                </div>
                <div style={{ color: C.sub, marginTop: 2 }}>{l.d}</div>
              </div>
            ))}
          </div>
          {recheckBox}
          {outro.lines.map((p, i) => (<div key={`o${i}`} style={{ marginBottom: 8 }}>{p}</div>))}
          <div style={{ fontWeight: 800, color: C.ink, marginTop: 4 }}>ענת</div>
          {outro.ps && <div style={{ fontSize: 16, color: C.ink, lineHeight: 1.7, marginTop: 8 }}><b>נ.ב.</b> {outro.ps}</div>}
          {achievementsEl}
        </div>
      )}
    </SheetShell>
  );
}

function StepSetupModal({ action, profile, stepsByDate, startDate, programWeek, onBaseline, onIncrease, onClose }) {
  const isBaseline = action.kind === "baseline";
  const measured = stepBaseline(stepsByDate, startDate);
  const suggested = isBaseline
    ? (measured != null ? measured : 3000)
    : ((profile.stepGoal != null ? profile.stepGoal : (profile.stepBaseline || 0)) + action.inc);
  const [val, setVal] = useState(Math.max(500, Math.round(suggested / 250) * 250));
  const offset = stepGoalCumOffset(programWeek); // how much we add above the average to set the goal (e.g. +2,000 in week 2)
  const goalVal = val + offset;
  const stepBtn = { width: 46, height: 46, borderRadius: 12, border: `1px solid ${C.line}`, background: C.panel, color: C.brand, fontSize: 25, fontWeight: 700, cursor: "pointer", fontFamily: fontStack };
  return (
    <SheetShell title={isBaseline ? "יעד הצעדים שלך" : "היעד שלך עולה"} onClose={onClose}>
      <div style={{ textAlign: "right", fontSize: 15.5, color: C.sub, lineHeight: 1.7, marginBottom: 14 }}>
        {isBaseline
          ? (measured != null
            ? <>לפי הצעדים שמדדנו עד כה, הממוצע שלך הוא בערך <b style={{ color: C.ink }}>{val.toLocaleString()}</b> צעדים ביום. המשימה לשבוע הקרוב: להוסיף עוד <b style={{ color: C.ink }}>{offset.toLocaleString()}</b> צעדים. אפשר לשנות את הממוצע למטה אם הוא לא מדויק.</>
            : <>בואי נקבע מאיפה מתחילים. כמה צעדים בערך את עושה ביום רגיל? למספר הזה נוסיף <b style={{ color: C.ink }}>{offset.toLocaleString()}</b> צעדים, וזה יהיה היעד שלך לשבוע הקרוב.<div style={{ fontSize: 13.5, color: C.faint, marginTop: 6 }}>לא בטוחה? בתחילת הדרך רוב הנשים נעות בין 2,000 ל-4,000. תמיד אפשר לעדכן.</div></>)
          : <>כל הכבוד על ההתמדה. השבוע מוסיפים לקצב - היעד עולה ב-<b style={{ color: C.ink }}>{action.inc.toLocaleString()}</b>. אפשר לאשר או לשנות. ממשיכות לעלות 💜</>}
      </div>
      <div style={{ fontSize: 13.5, color: C.faint, textAlign: "center", marginBottom: 4 }}>{isBaseline ? "הממוצע שלך" : "היעד החדש"}</div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 16, marginBottom: isBaseline ? 12 : 18 }}>
        <button onClick={() => setVal((v) => v + 250)} style={stepBtn}>+</button>
        <div style={{ textAlign: "center", minWidth: 110 }}>
          <div style={{ fontSize: 31, fontWeight: 800, color: C.ink }}>{val.toLocaleString()}</div>
          <div style={{ fontSize: 13.5, color: C.faint }}>צעדים ביום</div>
        </div>
        <button onClick={() => setVal((v) => Math.max(500, v - 250))} style={stepBtn}>-</button>
      </div>
      {isBaseline && offset > 0 && (
        <div style={{ background: C.amberBg, border: `1px solid ${C.amber}`, borderRadius: 12, padding: "11px 13px", marginBottom: 16, textAlign: "center", fontSize: 15.5, color: C.ink }}>
          היעד שלך לשבוע הקרוב: <b style={{ color: C.amber }}>{goalVal.toLocaleString()} צעדים</b> <span style={{ color: C.sub, fontSize: 14 }}>({val.toLocaleString()} + {offset.toLocaleString()})</span>
        </div>
      )}
      <button onClick={() => (isBaseline ? onBaseline(val) : onIncrease(action.week, val))} style={{ width: "100%", border: "none", borderRadius: 12, padding: "13px", background: C.brand, color: "#fff", fontSize: 17, fontWeight: 700, fontFamily: fontStack, cursor: "pointer" }}>
        {isBaseline ? (offset > 0 ? `מאשרת - היעד שלי ${goalVal.toLocaleString()}` : `מאשרת, נתחיל מ-${val.toLocaleString()}`) : `מאשרת - ${val.toLocaleString()} צעדים`}
      </button>
    </SheetShell>
  );
}

function GoalBumpModal({ info, name, onClose }) {
  const colors = [C.brand, C.amber, C.info, "#F4C04A", C.macroC];
  const newGoal = info ? info.newGoal : 0;
  const inc = info ? info.inc : 0;
  return (
    <div onClick={onClose} style={{ position: "absolute", inset: 0, background: "rgba(58,43,48,0.45)", display: "flex", alignItems: "center", justifyContent: "center", padding: 24, zIndex: 46 }}>
      <div style={{ position: "absolute", inset: 0, overflow: "hidden", pointerEvents: "none" }}>
        {Array.from({ length: 26 }).map((_, i) => (
          <span key={i} style={{ position: "absolute", top: -12, left: `${(i * 3.9) % 100}%`, width: 8, height: 8, borderRadius: 2, background: colors[i % colors.length], animation: `confettiFall ${1 + (i % 5) * 0.15}s ease-out ${(i % 7) * 0.08}s forwards` }} />
        ))}
      </div>
      <div onClick={(e) => e.stopPropagation()} style={{ background: C.panel, borderRadius: 24, padding: "28px 24px", textAlign: "center", maxWidth: 320, width: "100%", animation: "cheerPop 0.4s ease both", boxShadow: "0 18px 50px rgba(168,66,92,0.3)" }}>
        <div style={{ fontSize: 51 }}>👟</div>
        <div style={{ fontSize: 23, fontWeight: 700, color: C.ink, marginTop: 6 }}>כל הכבוד{name && name.trim() ? `, ${name.trim()}` : ""} 🤍</div>
        <div style={{ fontSize: 17, color: C.ink, marginTop: 10, lineHeight: 1.55 }}>היעד היומי שלך עלה היום ל-<b style={{ color: C.brandD }}>{newGoal.toLocaleString()} צעדים</b> (+{inc.toLocaleString()}).</div>
        <div style={{ fontSize: 15, color: C.sub, marginTop: 8 }}>ממשיכות צעד אחרי צעד!</div>
        <div style={{ marginTop: 18 }}><Btn onClick={onClose}>יאללה, ממשיכה</Btn></div>
      </div>
    </div>
  );
}

// Diagnostic strip for the iOS keyboard jump. Behind ?dev=1 only, so no participant sees
// it. Reads the real numbers on an interval as well as on viewport events, because the
// whole problem is that iOS sometimes fires no event at all. Screenshot it once while the
// screen looks right and once while it is jumped, and the difference names the cause.
// **גרסה חדשה שלא מגיעה אליה, כי היא לא סוגרת את האפליקציה.** האפליקציה נטענת
// פעם אחת ונשארת בזיכרון של הטלפון, ולכן דווקא אישה פעילה ממשיכה להריץ קוד ישן
// ימים. הבדיקה: קוראים את הדף מהשרת ומשווים את שם קובץ הקוד, שמקבל חתימה חדשה
// בכל בנייה. **אין כאן פונקציה חדשה בשרת, ואנחנו על 12 מתוך 12.**
const CURRENT_BUNDLE = (() => {
  try { const el = document.querySelector('script[type="module"][src]'); return el ? el.getAttribute("src") : ""; } catch (e) { return ""; }
})();
const UPDATE_CHECK_MS = 5 * 60 * 1000;      // לא בודקים יותר מפעם בחמש דקות
const UPDATE_POLL_MS = 30 * 60 * 1000;      // ולמי שלא יוצאת ולא חוזרת, פעם בחצי שעה
// **הסף שמונע ניג'וז, וזו החלטה של רון.** רון מעלה כמה גרסאות ביום, ובלי הסף
// אישה שפתחה בבוקר וחזרה בצהריים הייתה מקבלת פס אף שהיא לא "תקועה על גרסה
// ישנה" אלא פשוט באמצע היום. **הפס נועד למי שלא סוגרת בכלל**, ולכן הוא מופיע
// רק אחרי שהאפליקציה פתוחה אצלה יותר מ-12 שעות ברציפות. מי שפותחת כל בוקר
// מקבלת את הגרסה החדשה ממילא, בלי שנאמר לה מילה.
const UPDATE_MIN_OPEN_MS = 12 * 60 * 60 * 1000;
const LOADED_AT = Date.now();
function UpdateBar({ hidden }) {
  const [stale, setStale] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  // **בסרגל הבדיקות הפס נחבא מתחת לסרגל עצמו**, כי הסרגל נשבר לשתי שורות בטלפון
  // וגובהו אינו קבוע. נמדד בדפדפן ולא נוחש: הפס צויר ב-y=55 והכפתור "קבע יום 1"
  // ישב מעליו. לכן מודדים את גובהו בפועל במקום להניח מספר.
  const [devTop, setDevTop] = useState(0);
  const lastRef = useRef(0);
  const staleRef = useRef(false); staleRef.current = stale;
  useEffect(() => {
    // **לעולם לא לרענן לבד.** אישה באמצע הקלדה תאבד את מה שכתבה, וזה גרוע
    // מגרסה ישנה. כל מה שקורה כאן הוא להציג לה פס, וההקשה שלה מרעננת.
    const force = () => setStale(true);
    window.addEventListener("mp-update-test", force);
    if (!CURRENT_BUNDLE) return () => window.removeEventListener("mp-update-test", force);
    let alive = true;
    const check = async () => {
      if (staleRef.current) return;
      const now = Date.now();
      if (now - LOADED_AT < UPDATE_MIN_OPEN_MS) return;
      if (now - lastRef.current < UPDATE_CHECK_MS) return;
      lastRef.current = now;
      try {
        const r = await fetch("/index.html", { cache: "no-store" });
        if (!r.ok) return;
        const html = await r.text();
        const m = html.match(/<script[^>]+type="module"[^>]+src="([^"]+)"/);
        if (alive && m && m[1] && m[1] !== CURRENT_BUNDLE) setStale(true);
      } catch (e) {}
    };
    const onVis = () => { if (document.visibilityState === "visible") check(); };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("focus", check);
    const id = setInterval(check, UPDATE_POLL_MS);
    return () => { alive = false; clearInterval(id); window.removeEventListener("mp-update-test", force); document.removeEventListener("visibilitychange", onVis); window.removeEventListener("focus", check); };
  }, []);
  useEffect(() => {
    if (!DEV || !stale) return;
    const el = document.getElementById("mp-devbar");
    if (el) setDevTop(el.offsetHeight || 0);
  }, [stale]);
  // כשחלון פתוח הפס אינו מוצג, כדי שלא תקיש "רענון" באמצע הזנה ותאבד אותה.
  if (!stale || hidden || dismissed) return null;
  return (
    <div style={{ position: "absolute", top: DEV ? `${devTop}px` : "env(safe-area-inset-top, 0px)", insetInlineStart: 0, insetInlineEnd: 0, zIndex: 60, background: C.brand, color: "#fff", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, padding: "9px 14px", fontFamily: fontStack, direction: "rtl", boxShadow: "0 2px 10px rgba(0,0,0,.18)" }}>
      <span style={{ fontSize: 15, fontWeight: 600 }}>יש גרסה חדשה של האפליקציה</span>
      <span style={{ display: "flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
        <button onClick={() => { try { window.location.reload(); } catch (e) {} }} style={{ background: "#fff", color: C.brand, border: "none", borderRadius: 999, padding: "5px 17px", fontSize: 14.5, fontWeight: 700, fontFamily: fontStack, cursor: "pointer" }}>רענון</button>
        {/* מסתיר לסשן הזה בלבד, ואינו נשמר: בפתיחה הבאה היא ממילא תקבל את הגרסה החדשה. */}
        <button onClick={() => setDismissed(true)} aria-label="סגירה" style={{ background: "transparent", color: "#fff", border: "none", fontSize: 19, lineHeight: 1, padding: "2px 6px", cursor: "pointer", opacity: 0.85 }}>✕</button>
      </span>
    </div>
  );
}

// **התשובה של המשרד קופצת מעצמה ולא מחכה שהיא תקיש על הבועה.** עד עכשיו היה
// עיגול ירוק בלבד, ומי שלא הקישה עליו לא ידעה שיש לה תשובה. מוצגת רק כשאין שום
// דבר אחר על המסך, ו"אחר כך" מחזיר אותה בפתיחה הבאה.
function ReplyPopup({ reply, onAck, onLater }) {
  return (
    <div style={{ position: "absolute", inset: 0, background: "rgba(58,43,48,0.5)", display: "flex", alignItems: "center", justifyContent: "center", padding: 24, zIndex: 56 }}>
      <div style={{ background: C.panel, borderRadius: 18, padding: "22px 20px", width: "100%", maxWidth: 340, fontFamily: fontStack, border: `2.5px solid ${C.brand}`, boxShadow: "0 14px 44px rgba(0,0,0,0.34)", boxSizing: "border-box", maxHeight: "80%", overflowY: "auto" }}>
        <div style={{ fontSize: 19, fontWeight: 700, color: C.brand, marginBottom: 10, textAlign: "center" }}>תשובה מצוות מיי פריים</div>
        <div style={{ fontSize: 16, color: C.ink, lineHeight: 1.65, whiteSpace: "pre-wrap", marginBottom: 18 }}>{reply.text}</div>
        <Btn onClick={onAck}>תודה, הבנתי</Btn>
        <Btn variant="ghost" onClick={onLater} style={{ marginTop: 8 }}>אחר כך</Btn>
      </div>
    </div>
  );
}

function DevViewportBar() {
  const [s, setS] = useState({});
  const [bad, setBad] = useState(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const snap = () => {
      const vv = window.visualViewport;
      const fr = typeof document !== "undefined" ? document.querySelector(".phone-frame") : null;
      const r = fr ? fr.getBoundingClientRect() : null;
      const cssRaw = (document.documentElement.style.getPropertyValue("--vvh") || "").trim();
      return {
        win: Math.round(window.innerHeight || 0),
        vvh: vv ? Math.round(vv.height) : 0,
        off: vv ? Math.round(vv.offsetTop || 0) : 0,
        pgY: Math.round(window.scrollY || 0),
        css: cssRaw || "-",
        cssN: parseInt(cssRaw, 10) || 0,
        fh: r ? Math.round(r.height) : 0,
        ft: r ? Math.round(r.top) : 0,
        w: Math.round(window.innerWidth || 0),
        sc: vv ? Math.round((vv.scale || 1) * 100) / 100 : 1,
        lock: document.body.style.position === "fixed" ? "Y" : "N",
      };
    };
    const startedAt = Date.now();
    const read = () => {
      const n = snap();
      setS(n);
      // Latch the first bad reading and keep showing it. Reaching the strip to photograph
      // it takes long enough that the app has already recovered, so a live-only readout
      // never captures the moment that matters.
      // Skip the first two seconds and any reading taken before --vvh has ever been
      // written: the very first frame has no variable set yet, which the first version of
      // this check reported as a failure and latched onto instead of the real one.
      const why = [];
      if (n.cssN > 0 && Math.abs(n.cssN - n.vvh) > 2) why.push("vvh");
      if (n.cssN > 0 && Math.abs(n.fh - n.vvh) > 4) why.push("frame");
      if (n.pgY !== 0) why.push("scroll");
      if (n.off !== 0) why.push("offset");
      if (why.length && Date.now() - startedAt > 2000) setBad((prev) => prev || { ...n, why: why.join("+") });
    };
    read();
    const id = setInterval(read, 120);
    const vv = window.visualViewport;
    if (vv) { vv.addEventListener("resize", read); vv.addEventListener("scroll", read); }
    return () => {
      clearInterval(id);
      if (vv) { vv.removeEventListener("resize", read); vv.removeEventListener("scroll", read); }
    };
  }, []);
  const line = (x) => `win ${x.win}x${x.w} vv ${x.vvh} sc ${x.sc} off ${x.off} sY ${x.pgY} | vvh ${x.css} fH ${x.fh} lk ${x.lock}`;
  // Collapsed by default: expanded it covers the top of the screen and swallows taps meant
  // for the app. Only the small dot is tappable; the readout itself ignores pointers.
  if (!open) {
    return (
      <button onClick={() => setOpen(true)} aria-label="אבחון מסך" style={{ position: "fixed", top: "calc(2px + env(safe-area-inset-top, 0px))", left: 2, zIndex: 2147483647, width: 22, height: 22, borderRadius: "50%", border: "none", background: bad ? "#f66" : "#0a0", color: "#fff", fontSize: 10, fontWeight: 700, fontFamily: "monospace", cursor: "pointer", opacity: 0.75, padding: 0 }}>vp</button>
    );
  }
  return (
    <div style={{ position: "fixed", top: "env(safe-area-inset-top, 0px)", left: 0, right: 0, zIndex: 2147483647, background: "#000", fontFamily: "monospace", fontSize: 11, fontWeight: 700, lineHeight: 1.35, padding: "4px 6px", direction: "ltr", textAlign: "left", whiteSpace: "normal", overflowWrap: "anywhere", pointerEvents: "none" }}>
      <div style={{ color: "#0f0" }}>NOW {line(s)}</div>
      <div style={{ color: bad ? "#f66" : "#666" }}>BAD {bad ? `[${bad.why}] ${line(bad)}` : "none yet"}</div>
      <div style={{ pointerEvents: "auto", display: "flex", gap: 8, marginTop: 2 }}>
        <button onClick={() => setBad(null)} style={{ background: "#333", color: "#fff", border: "none", borderRadius: 4, fontSize: 10, fontFamily: "monospace", padding: "2px 8px" }}>reset</button>
        <button onClick={() => setOpen(false)} style={{ background: "#333", color: "#fff", border: "none", borderRadius: 4, fontSize: 10, fontFamily: "monospace", padding: "2px 8px" }}>hide</button>
      </div>
    </div>
  );
}

function DevDateBar({ onAnchor }) {
  const setDay = (d) => { try { window.localStorage.setItem("myprime_dev_today", d); } catch (e) {} window.location.reload(); };
  const reset = () => { try { window.localStorage.removeItem("myprime_dev_today"); } catch (e) {} window.location.reload(); };
  // "She has already started watching a bonus lesson" is a one-way flag, so without this
  // there is no way back to the state a new woman sees. Testing tool only.
  const resetGlow = () => { try { window.localStorage.removeItem(GLOW_STARTED_KEY); } catch (e) {} window.location.reload(); };
  // מדמה מעבר חצות בלי לחכות לחצות: מזיז את השעון של האפליקציה יממה קדימה,
  // ואז מדמה חזרה לאפליקציה מהרקע. **כלי בדיקה בלבד, ואף משתתפת לא רואה אותו.**
  const crossMidnight = () => {
    DEV_CLOCK_SHIFT += 24 * 60 * 60 * 1000;
    try { window.localStorage.setItem("myprime_dev_today", ymd(nowDate())); } catch (e) {}
    try {
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("focus"));
    } catch (e) {}
  };
  const btn = { background: "#444", color: "#fff", border: "none", borderRadius: 6, padding: "3px 9px", fontSize: 13, fontWeight: 700, fontFamily: fontStack, cursor: "pointer" };
  return (
    // הסרגל יושב בזרימה של המסגרת ולא מרחף מעליה. **קודם הוא היה `absolute`
    // ודחף את עצמו על האפליקציה**, ומכיוון שהוא נשבר לשלוש שורות ברוחב של
    // טלפון הוא כיסה את סרגל התאריכים שמתחתיו. רון: "אני עדיין לא רואה כמעט
    // בכלל את הסרגל של התאריכים למעלה, רק את הקצה התחתון." עכשיו הוא תופס את
    // הגובה שלו והאפליקציה מתחילה מתחתיו, בכל מספר שורות ובכל רוחב מסך.
    <div id="mp-devbar" style={{ flexShrink: 0, zIndex: 99999, background: "#222", color: "#fff", display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "center", gap: 8, padding: "calc(5px + env(safe-area-inset-top, 0px)) 8px 5px", fontSize: 12, fontFamily: fontStack, direction: "rtl" }}>
      <span style={{ opacity: 0.7 }}>DEV - יום מדומה</span>
      <button onClick={() => setDay(addDays(TODAY, -1))} style={btn}>-1</button>
      <input type="date" value={TODAY} onChange={(e) => { if (e.target.value) setDay(e.target.value); }} style={{ fontSize: 13, padding: "2px 5px", borderRadius: 6, border: "none", fontFamily: fontStack }} />
      <button onClick={() => setDay(addDays(TODAY, 1))} style={btn}>+1</button>
      <button onClick={crossMidnight} style={{ ...btn, background: "#556" }}>מעבר חצות</button>
      <button onClick={() => { try { window.dispatchEvent(new Event("mp-update-test")); } catch (e) {} }} style={{ ...btn, background: "#556" }}>גרסה חדשה</button>
      <button onClick={reset} style={btn}>איפוס</button>
      <button onClick={resetGlow} style={{ ...btn, background: "#a45" }}>איפוס Glow</button>
      <button onClick={() => onAnchor && onAnchor()} style={{ ...btn, background: "#0a7" }}>קבע יום 1</button>
    </div>
  );
}

const TIPS = [
  { key: "cal", sel: "cal", title: "הוספת מזון ופעילות (כפתור +)", due: (c) => c.progDay >= 3, text: "בלחיצה על הפלוס את ממלאת את המזון שאכלת ואת הפעילות הגופנית שעשית (חוץ מהצעדים). יש כמה דרכים: לספר במילים או בדיבור מה אכלת, לצלם את הארוחה, לסרוק ברקוד, או לחפש מזון ברשימה. אפשר לעדכן בכל פעם שאת מוסיפה משהו, לאורך כל היום.", prompt: "רוצה שאראה לך דוגמה?", choice: { yes: "כן, בבקשה", no: "אין צורך, נמשיך" } },
  { key: "steps", sel: "steps", title: "מילוי הצעדים", guide: true, due: (c) => c.stepsOpen, text: "כאן את ממלאת את הצעדים שלך. כדי לדעת כמה צעדים עשית, פתחי את אפליקציית הבריאות בטלפון (Apple Health באייפון, Samsung Health בסמסונג), מצאי את מספר הצעדים של היום, והזיני אותו כאן. עדיף למלא מאוחר ככל האפשר במהלך היום, ותמיד אפשר לעדכן - אל דאגה." },
  { key: "tracker", sel: "tracker", title: "המשימות היומיות", due: (c) => c.checkinOpen, text: "כאן ממלאים את המשימות היומיות. בכל יום מחכות לך המשימות שלך בשלב הזה - הקישי כדי לסמן מה השלמת, וכל יום שתסיימי מזכה אותך במדליה 💜" },
  { key: "cabinet", sel: "cabinet", title: "ארון ההישגים", due: (c) => c.checkinOpen, text: "כאן נאספים ההישגים שלך - המדליות היומיות והגביעים השבועיים. כיף לחזור ולראות כמה התקדמת לאורך הדרך." },
  { key: "trackerfill", sel: "tracker", due: (c) => c.manualTracker, text: "מהיום אנחנו מתחילות למלא את יומן המעקב במשימות שלא נכנסות באופן אוטומטי. היום לדוגמה נוספה משימת אימון כוח, ולאחר שתבצעי אימון כוח את יכולה לסמן וי במעקב." },
  { key: "stepbaseline", sel: "stepbanner", title: "קביעת בסיס הצעדים", due: (c) => c.stepBanner, text: "הגיע הזמן לקבוע את נקודת ההתחלה שלך במשימת הצעדים. זו נקודת הבסיס שממנה נעלה יחד בהדרגה - ותמיד אפשר לשנות אותה בהמשך." },
  { key: "water", sel: "water", title: "טבעת המים", due: (c) => c.waterOpen, text: "נוספה טבעת המים 💧 היעד הוא 2 ליטר ביום. בכל לחיצה על הפלוס מוסיפים כוס, ושם גם אפשר לקבוע את גודל הכוס שלך - כדי שהספירה תתאים בדיוק לכוס שאת שותה ממנה." },
  { key: "protein", sel: "protein", title: "טבעת החלבון", due: (c) => c.macroOpen, text: "נוספה טבעת החלבון. אותה את לא ממלאת - היא מתעדכנת לבד מתוך המזון שאת מזינה ביומן, כך שתמיד רואות כמה חלבון אכלת מול היעד היומי." },
  { key: "weeklysummary", sel: "weeklysummary", title: "הסיכום השבועי", due: (c) => c.week === 1 && c.weeklySummaryShown, text: "זה השבוע הראשון שלך בתוכנית! כאן מחכה לך סיכום שבועי קצר. ואם שכחת למלא משהו בימים שעברו - אפשר להשלים ולפתוח שוב את הסיכום, והוא יתעדכן." },
];

// ===== Day-3 guided app tour ("סיור באפליקציה") =====
// view = the screen the bubble belongs to (gates rendering): "day" | "caloriemenu" | "addfood" | "steps".
// open = the screen the tour itself opens when this step becomes active (demo-driven nav). undefined = leave as-is.
// tap:true = no screen-blocking backdrop; advances when the real action fires (event). Otherwise a button advances.
const TOUR_YES = [
  { view: "day", open: "day", sel: "cal", tap: true, event: "addcalorie", text: "בואי ננסה יחד 🙂 לחצי על כפתור ה-➕ של הקלוריות." },
  { view: "caloriemenu", open: "caloriemenu", sel: "entry-food", text: "בוחרים 'הוספת מזון'." },
  { view: "addfood", open: "addfood", sel: "method-history", text: "הדרך הכי מהירה - מוצרים שכבר הוספת נשמרים כאן וחוזרים בהקשה אחת. מושלם לדברים שחוזרים על עצמם 💜" },
  { view: "addfood", open: "addfood", sel: "method-ai", text: "ובשביל משהו חדש - הכי פשוט לספר לי. בהקשה על 'ספרי לי מה אכלת' אפשר לכתוב או לדבר בחופשיות, למשל 'חביתה משתי ביצים וכוס קפה'. אני אעריך את הקלוריות ואוסיף ליומן - וככל שתפרטי יותר, ההערכה מדויקת יותר." },
  { view: "day", open: "day", sel: "diarylist", text: "כל פריט שתוסיפי מופיע כאן ביומן שלך - ובלחיצה עליו תמיד אפשר לערוך או למחוק אותו." },
  { view: "caloriemenu", open: "caloriemenu", sel: "entry-activity", text: "ובאותו כפתור אפשר גם להוסיף פעילות גופנית. כל אימון או פעילות שתזיני מתווספים לתקציב הקלוריות היומי שלך, כלומר מגדילים את הכמות שמותר לך לאכול באותו יום. הליכה לא נספרת כאן - היא נמדדת לבד דרך הצעדים 💜" },
  { view: "day", open: "day", sel: "tracker", text: "וכאן המשימות היומיות. שתי המשימות הראשונות מסומנות אוטומטית כשאת ממלאת בפלוס את הצעדים והקלוריות 💜" },
];
const TOUR_NO = [
  { view: "day", open: "day", sel: "tracker", text: "כאן ממלאים את המשימות היומיות. בכל יום מחכות לך המשימות שלך - הקישי כדי לסמן מה השלמת, וכל יום שתסיימי מזכה אותך במדליה 💜" },
];
// Day 2 gets its own short walkthrough of the steps ring, opened from the button
// on that day. It used to sit inside the day-3 tour and made it long.
const TOUR_STEPS_ONLY = [
  { view: "day", open: "day", noEnd: true, sel: "steps", tap: true, event: "opensteps", text: "זו טבעת הצעדים שלך 👟 לחצי על הפלוס שבתוכה." },
  { view: "steps", open: "steps", noEnd: true, sel: "steps-input", text: <>כאן מזינים את מספר הצעדים. פותחים את אפליקציית הבריאות בטלפון, רואים כמה צעדים נצברו היום, ומזינים את המספר כאן. <b>אפשר לעדכן את הצעדים כמה פעמים שתרצי במהלך היום (וגם לימים קודמים) - אל דאגה.</b></> },
  { view: "day", open: "day", noEnd: true, sel: "steps", last: true, btn: "סיימנו", text: "זהו 💜 בימים הקרובים היעד שלך ייקבע לפי הממוצע שתמצאי, ומשם נתקדם יחד בהדרגה." },
];

const TOUR_TAIL = [
  { view: "day", open: "day", sel: "cabinet", text: "כאן נאספים ההישגים שלך - המדליות היומיות והגביעים השבועיים. כיף לחזור ולראות כמה התקדמת לאורך הדרך." },
  { view: "day", open: "day", sel: "nav-day", text: "כפתור 'היומן' תמיד יחזיר אותך לכאן - למסך מילוי המשימות היומיות." },
  { view: "day", open: "day", sel: "nav-report", text: "ב'דוח' תוכלי לעקוב אחרי ההתקדמות שלך לאורך זמן, במגוון מדדים." },
  { view: "day", open: "day", sel: "nav-fab", text: "ה-➕ שבמרכז הוא קיצור דרך מהיר לכל הפעולות החשובות, מכל מסך באפליקציה." },
  { view: "day", open: "day", sel: "nav-recipes", text: "ב'מתכונים' מחכים לך כל המתכונים של התוכנית - ואם תרצי, אפשר להוסיף אותם ליומן בלחיצה." },
  { view: "day", open: "day", sel: "nav-profile", text: "ב'פרופיל' נמצאות ההעדפות התזונתיות שלך ונתונים נוספים, כמו היעד הקלורי המומלץ ויעד הצעדים היומי. ניתן לעדכן את נתוני הפרופיל בכל זמן שתרצי :)" },
  { view: "day", open: "day", sel: "notesfab", text: "יש לך הערה? נשמח מאוד לשמוע כדי לשפר 💜 כפתור הבועה כאן בצד שמאל זמין לך בכל מסך - אפשר להשאיר לנו הערה מכל מקום באפליקציה." },
  { view: "day", open: "day", sel: "daystrip", text: "את יכולה תמיד לחזור לימים קודמים דרך סרגל הזמן שלמעלה, או בהחלקה ימינה ושמאלה על המסך (סוויפ)." },
  { view: "day", open: "day", sel: "tourbtn", btn: "סיימנו", last: true, text: "ואם לא הספקת לקלוט הכל - אל דאגה 💜 תמיד אפשר להתחיל את ההסבר מחדש מהכרטיס הצהוב שכאן במסך, או למצוא תשובות ב'שאלות ותשובות' שבפרופיל." },
];
const TOUR_GATE = { view: "day", open: "day", gate: true, prompt: "תרצי הדרכה קצרה על מה שהתחדש היום באפליקציה?", choice: { yes: "כן, בבקשה", no: "אין צורך" }, text: "" };
function buildTour(path, hideRewards) {
  const intro = { view: "day", open: "day", sel: "cal", prompt: "רוצה שאראה לך דוגמה?", choice: { yes: "כן, בבקשה", no: "אין צורך, נמשיך" }, text: "בלחיצה על הפלוס את ממלאת את המזון שאכלת ואת הפעילות הגופנית שעשית (חוץ מהצעדים). יש כמה דרכים: לספר במילים או בדיבור מה אכלת, לצלם את הארוחה, לסרוק ברקוד, או לחפש מזון ברשימה." };
  if (path === "gate") return [TOUR_GATE];
  if (!path) return [intro];
  const seq = [intro, ...(path === "yes" ? TOUR_YES : TOUR_NO), ...TOUR_TAIL];
  return hideRewards ? seq.filter((s) => s.sel !== "cabinet") : seq;
}
// The single closing bubble shown when a user declines the gate (points to the restart button).
function tourLastOnly() { return [TOUR_TAIL[TOUR_TAIL.length - 1]]; }

// Entries below restate copy already in the app (no new claims).
const FAQ_ITEMS = [
  { q: "איך מתקינים את האפליקציה בטלפון (כמו אפליקציה רגילה)?", a: "באנדרואיד פותחים בדפדפן Chrome, נכנסים לתפריט שלוש הנקודות ובוחרים 'הוספה למסך הבית'. באייפון פותחים ב-Safari, מקישים על שלוש הנקודות בתחתית המסך, בוחרים 'שיתוף' ואז 'הוספה למסך הבית'. כך נוצר אייקון של האפליקציה במסך הבית, ואפשר לפתוח אותה בלחיצה אחת כמו אפליקציה רגילה." },
  { q: "האפליקציה נראית ישנה או לא מתעדכנת - איך מרעננים?", a: "באנדרואיד אפשר למשוך את המסך כלפי מטה כדי לרענן, או לסגור את האפליקציה ולפתוח שוב. באייפון משיכה למטה לא עובדת - צריך לסגור את האפליקציה לגמרי (להחליק מלמטה למעלה, לעצור באמצע, ולהחליק את הכרטיס של האפליקציה כלפי מעלה), ואז לפתוח שוב מהאייקון. אם גם אחרי זה היא עדיין נראית ישנה, אפשר להסיר אותה ממסך הבית ולהוסיף מחדש - אבל שימי לב שזה מאפס את הנתונים במכשיר, אז כדאי לעשות קודם גיבוי במסך הפרופיל." },
  { q: "אין קול בסרטון, מה עושים?", a: "יש שתי סיבות אפשריות:\n1. עוצמת הקול בטלפון נמוכה מדי. מגבירים בכפתורי הקול שבצד הטלפון. במחשב, מגבירים את עוצמת הקול של המחשב.\n2. הסרטון מושתק. מקישים פעם אחת על הסרטון, ואז פעם אחת על סמל הרמקול, והקול חוזר 💜", b: ["1. עוצמת הקול בטלפון נמוכה מדי.", "2. הסרטון מושתק."] },
  // v8.34. מסך "ספרי לי מה אכלת" פותח את אותה תשובה כשהמיקרופון נכשל, לפי `key`.
  { key: "mic", q: "המיקרופון לא עובד, מה עושים?", a: "הדרך הכי פשוטה: מקישים על שדה הכתיבה, ואז על סמל המיקרופון שבמקלדת של הטלפון, ומדברים. הטקסט נכתב בשדה כמו הקלדה.\nכדי שהמיקרופון של האפליקציה יעבוד, צריך לאשר לדפדפן גישה למיקרופון:\nבאנדרואיד: פותחים את Chrome, נכנסים לתפריט שלוש הנקודות, ואז הגדרות, הגדרות אתרים, מיקרופון, ומאשרים את app.myprime.co.il. אם המיקרופון עדיין חסום, נכנסים בהגדרות הטלפון לאפליקציות, Chrome, הרשאות, ומאשרים מיקרופון.\nבאייפון: נכנסים בהגדרות הטלפון ל-Safari, ואז מיקרופון, ובוחרים \"לשאול\" או \"לאפשר\"." },
  { q: "איך אני יודעת כמה צעדים עשיתי?", a: "פותחים את אפליקציית הבריאות בטלפון, בודקים את מספר הצעדים של היום ומזינים אותו במסך הצעדים. עדיף למלא מאוחר ככל האפשר במהלך היום, ותמיד אפשר לעדכן.", guide: true },
  { q: "אפשר להזין פעילות גופנית בכל יום?", a: "כן, בכל יום ובלי הגבלה. לוחצים על הפלוס במרכז המסך, בוחרים \"פעילות גופנית\", ומזינים את סוג הפעילות ואת משך הזמן. הקלוריות שנשרפו מתווספות לתקציב היומי שלך באותו יום.\n\nתיבת הסימון \"אימון כוח\" ביומן המעקב מופיעה בראשון, שלישי וחמישי, כי אלה ימי אימוני הכוח בתוכנית. אימון נוסף בכל יום אחר נרשם ונספר בדיוק אותו דבר, פשוט אין לו תיבה לסמן." },
  { q: "מה קורה לקלוריות שאני שורפת בפעילות גופנית?", a: "כל פעילות גופנית שתזיני מתווספת לתקציב הקלורי היומי שלך - כלומר מגדילה את הכמות שמותר לך לאכול באותו יום. הליכה לא מוזנת כפעילות כי היא נספרת אוטומטית דרך הצעדים." },
  { q: "אני רצה, והאפליקציה בטלפון סופרת גם את הצעדים של הריצה. זו לא כפילות?", a: "נכון, בלי קיזוז הריצה נספרת פעמיים: פעם בצעדים ופעם בפעילות הגופנית. כדי לקזז, בודקים באפליקציית הצעדים בטלפון את הצעדים לפי שעות, ומורידים מסך הצעדים של היום את הצעדים של שעת הריצה. את המספר שנשאר מזינים באפליקציה, ואת הריצה עצמה רושמים בפעילות הגופנית עם כל הזמן שרצת." },
  // v9.07, בנוסח של ענת. רון: "שאלה חדשה להוסיף לשם".
  { q: "איך אני יודעת מתי נכון להעלות דרגת קושי באימונים?", a: "כשאת מסיימת תרגיל באימון כמעט בלי קושי, כלומר היית יכולה בקלות לעשות לפחות עוד 2 חזרות.\n\nאיך נכון להעלות את דרגת הקושי?\nקודם כל, בהגדלת טווח התנועה: אותו משקל, אבל לרדת הרבה יותר נמוך.\nרק אחרי שהגדלת את טווח התנועה, ושוב הגעת למצב שהעומס כבר לא קשה עבורך, אפשר להעלות גם משקלים. אני ממליצה להעלות בקפיצות של 1 עד 2 ק\"ג בבת אחת, ולא יותר.\n\nומה אם זה ממש קשה לך?\nקודם כל, זה סימן מעולה! אין עליית מדרגה בלי שיהיה קשה. במקרה כזה אפשר לווסת את דרגת הקושי בהקטנת טווח התנועה (עם המשקל החדש) ובהקטנת מספר החזרות. עם הזמן תראי שהטווח והקצב גדלים בחזרה.\n\nהאם הגיוני שאצטרך משקלים שונים?\nברור. את עובדת עם קבוצות שרירים שונות, גדולות וקטנות, ולכן מובן שהמשקלים יהיו שונים. אצל נשים יש בשרירי הרגליים והישבן פוטנציאל כוח גדול יותר מאשר בפלג הגוף העליון, ולכן ככל שתתקדמי, הגיוני מאוד שתוכלי לעבוד עם משקלים גבוהים משמעותית בפלג הגוף התחתון.\n\nתהני!", b: ["איך נכון להעלות את דרגת הקושי?", "ומה אם זה ממש קשה לך?", "האם הגיוני שאצטרך משקלים שונים?"] },
  // שש נשים שאלו את זה. מוצגת אך ורק עד שמשימת החלבון נפתחת, כי משם והלאה
  // הטבעת קיימת ביומן והשאלה עונה על עצמה. החלטה של רון.
  { q: "למה אני לא רואה כמה חלבון ופחמימות אכלתי כל יום?", a: "מתחת לכל מאכל שרשמת ביומן מופיע הפירוט שלו: חלבון, שומן ופחמימות. זה נמצא שם מהיום הראשון.\n\nהסיכום היומי של החלבון, השומן והפחמימות יופיע החל משבוע 3, יחד עם התחלת משימת החלבון.\n\nעד אז אנחנו מתמקדות במה שקשור למשימות הקיימות, ומוסיפות את הנתונים הרלוונטיים בהתאם למשימות שנפתחות.", untilMacro: true, b: "הסיכום היומי" },
  { q: "למה אני לא ממלאת את החלבון בעצמי?", a: "טבעת החלבון מתעדכנת לבד מתוך המזון שאת מזינה ביומן, כך שתמיד רואות כמה חלבון אכלת מול היעד היומי - בלי צורך למלא ידנית." },
  { q: "כמה קלוריות מותר לי לאכול היום?", a: "היעד הקלורי היומי מחושב לפי הגיל, המשקל, הגובה ורמת הפעילות שלך, ומופיע בעיגול הקלוריות ('מתוך ...'). אפשר לראות אותו גם במסך הפרופיל." },
  // v9.15, בקשה של צ'אט התמיכה באישור רון. השם בנוסח של רון: "משתנה לאורך היום".
  { q: "למה היעד הקלורי משתנה לאורך היום?", a: "היעד היומי שלך מתחיל מהיעד הבסיסי, שמחושב לפי הגיל, הגובה, המשקל וקצב הירידה שבחרת. הוא מופיע גם בפרופיל.\n\nכל מה שאת מזינה במהלך היום מוסיף לו:\n1. צעדים: הקלוריות ששרפת בצעדים של אותו יום מתווספות ליעד.\n2. פעילות גופנית: כל פעילות שתזיני דרך הפלוס מתווספת ליעד באותה דרך. הליכה לא מזינים כפעילות, כי היא נספרת בצעדים.\n\nלכן היעד עולה בכל פעם שאת מזינה צעדים או פעילות. כל יום מתחיל מחדש מהיעד הבסיסי." },
  { q: "שכחתי להזין יום שלם - מה עושים?", a: "אפשר לחזור לימים קודמים דרך סרגל הזמן שלמעלה, או בהחלקה ימינה ושמאלה על המסך, ולמלא בדיעבד." },
  { q: "הערכים של המוצר לא נכונים. מה עושים?", a: "אם חיפשת את המוצר לפי השם, יכול להיות שנמצא מוצר דומה ולא בדיוק זה שלך. מוצרים באריזה מזוהים הכי טוב לפי הברקוד, ולכן כדאי לסרוק אותו: בכפתור הפלוס יש \"סריקת ברקוד\".\n\nואם הערכים שעל האריזה עדיין לא תואמים, במסך שמאשר את הכמות יש שורה קטנה: \"הערכים לא נכונים? עדכני מהתווית\". לוחצים עליה ומקלידים את המספרים מהתווית, מהעמודה של 100 גרם. אפשר גם להקיש על מוצר שכבר רשמת ביומן ולעדכן אותו משם.\n\nמהרגע הזה המוצר יהיה נכון אצלך גם בפעם הבאה." },
  { q: "איך עורכים או מוחקים פריט שהוספתי?", a: "בהקשה על הפריט ברשימת 'מה שהוזן היום' ביומן אפשר לערוך אותו או למחוק אותו." },
  // בקשה של משתתפת. השאלה נשארת ברשימה תמיד, כי הכפתור עצמו קשה לגילוי.
  // התשובה זהה מילה במילה לזו שבבנק של המשרד, ובדיקה משווה ביניהן.
  { q: "איך רואים כמה קלוריות אכלתי בכל ארוחה?", a: "ברשימת \"מה שהוזן היום\" יש כפתור \"לפי הארוחה\". בהקשה עליו הפריטים מסתדרים לפי סדר הארוחות, ומעל כל ארוחה מופיע סך הקלוריות שלה.", b: "לפי הארוחה" },
  { q: "מה זה המדליות והגביעים?", a: "על כל יום שבו השלמת את כל המשימות מקבלים מדליה. על שבוע שכל ימיו הושלמו, ראשון עד שישי, מקבלים גביע זהב, ואם פספסת יום אחד מקבלים גביע כסף. שבת אינה נחשבת. הכל נאסף בארון ההישגים." },
  { q: "אפשר להזין באפליקציה היקפים?", a: "אין מדידות היקפים כחלק מהמעקב הרשמי בתוכנית. אנחנו רוצות להשאיר את המעקב פשוט ולא להפוך את התהליך לעיסוק בעוד ועוד מספרים ומדידות.\n\nאם חשוב לך לעקוב גם אחרי היקפים, את כמובן יכולה לעשות את זה באופן עצמאי בבית, למשל בתחילת התוכנית ובהמשך להשוות, אבל זה לא חלק שאנחנו דורשות או מנהלות בתוך האפליקציה.\n\nהמטרה שלנו היא להתמקד בתהליך עצמו, בהרגלים, באימונים ובהתקדמות שלך לאורך הדרך." },
  { q: "למה משימות חדשות מופיעות לאורך התוכנית?", a: "המשימות נפתחות בהדרגה כדי לא להעמיס בבת אחת. כל כמה ימים מצטרפת משימה חדשה, צעד אחרי צעד." },
  // v9.26. שתי שאלות שחוזרות אצל משתתפות, מצ'אט התמיכה. נוסח רון, 18.12.2026. בסוף הרשימה
  // בכוונה (v9.27): בתיקו בחיפוש מנצחת השאלה שקודם, ורון רוצה ש"אימון" יחזיר קודם את דרגת הקושי.
  { q: "אפשר להשתמש באפליקציה גם מהמחשב?", a: "כן. פותחים בדפדפן של המחשב את הכתובת app.myprime.co.il ומקלידים את אותו מייל. בכניסה הראשונה מהמחשב תתבקשי לשחזר את הנתונים עם קוד הגיבוי שלך, או למלא את הפרטים מחדש. הסרטונים והאימונים נמצאים בלשונית התכנים.\nחשוב לדעת: מה שמזינים ביומן נשמר במכשיר שבו הוזן. לכן כדאי לצפות באימונים במחשב, ולהמשיך להזין אוכל, צעדים ומשימות בטלפון.", b: "חשוב לדעת: מה שמזינים ביומן נשמר במכשיר שבו הוזן. לכן כדאי לצפות באימונים במחשב, ולהמשיך להזין אוכל, צעדים ומשימות בטלפון." },
  { q: "אפשר לצפות באימונים בטלוויזיה?", a: "כן, אפשר להעביר את המסך של הטלפון לטלוויזיה חכמה. הטלפון והטלוויזיה צריכים להיות מחוברים לאותה רשת WiFi.\nבאנדרואיד: מושכים את התפריט מראש המסך כלפי מטה, ובוחרים \"שיקוף מסך\" (בסמסונג זה נקרא Smart View). בוחרים את הטלוויזיה. בפעם הראשונה קופצת בטלוויזיה בקשה לאשר את החיבור, ובוחרים בשלט \"אפשר\" (Allow). אחר כך פותחים את האימון באפליקציה ומפעילים אותו במסך מלא.\nבאייפון: מפעילים את הסרטון, מקישים על סמל ה-AirPlay בתוך הנגן, ובוחרים את הטלוויזיה. אם מופיע בטלוויזיה קוד, מקלידים אותו באייפון.\nאם נוח לך מסך גדול יותר, אפשר לצפות באימונים גם במחשב, בכתובת app.myprime.co.il." },
];

// מדגיש ביטוי אחד בתוך תשובה. הטקסט עצמו נשאר מחרוזת אחת, כי אותה מחרוזת בדיוק
// יושבת גם בבנק התשובות של המשרד, ובדיקה משווה ביניהן מילה במילה.
// v9.28: גם רשימה של ביטויים, כל אחד מודגש במקום שלו (שקופית הקול, שתי הסיבות).
function withBold(text, phrase) {
  const ps = (Array.isArray(phrase) ? phrase : [phrase]).filter(Boolean);
  if (!ps.length) return text;
  let parts = [String(text)];
  ps.forEach((p, k) => {
    parts = parts.flatMap((x) => {
      if (typeof x !== "string") return [x];
      const i = x.indexOf(p);
      return i < 0 ? [x] : [x.slice(0, i), <b key={"b" + k}>{p}</b>, x.slice(i + p.length)];
    });
  });
  return parts;
}
// v9.07: מילים שנמצאו בחיפוש מסומנות בצהוב.
const FAQ_MARK = { background: "#FCE3A8", color: "inherit", borderRadius: 3, padding: "0 1px" };
function Marked({ text, hits }) {
  return markParts(text, hits).map((p, k) => p.m ? <mark key={k} style={FAQ_MARK}>{p.t}</mark> : <React.Fragment key={k}>{p.t}</React.Fragment>);
}
// תשובה עם הדגשות: b הוא מחרוזת אחת או רשימה. שורה שהיא כולה הדגשה הופכת לכותרת.
// v9.29: אחרי "סמל הרמקול" מוצג הסמל עצמו, כמו בנגן (רון, 18.12).
const MUTE_WORDS = "סמל הרמקול";
function withMuteIcon(parts) {
  return [].concat(parts).flatMap((x, k) => {
    if (typeof x !== "string" || !x.includes(MUTE_WORDS)) return [x];
    const i = x.indexOf(MUTE_WORDS) + MUTE_WORDS.length;
    return [x.slice(0, i), <span key={"mi" + k} data-mute-icon style={{ whiteSpace: "nowrap" }}> <MuteIcon size={15} style={{ verticalAlign: "-2px" }} /></span>, x.slice(i)];
  });
}
function FaqAnswer({ a, b, hits }) {
  const bs = Array.isArray(b) ? b : (b ? [b] : []);
  if (!hits || !hits.size) {
    return withMuteIcon(withBold(a, bs));
  }
  // בזמן חיפוש: ביטוי מודגש יכול להיות שורה שלמה או תחילת שורה (v9.28, שתי הסיבות לקול).
  return String(a).split("\n").map((line, k) => {
    const p = bs.find((x) => line.trim() === x) || bs.find((x) => line.startsWith(x));
    const head = p && line.startsWith(p) ? p : "";
    const rest = head ? line.slice(head.length) : line;
    const tail = (t) => { const j = t.indexOf(MUTE_WORDS); if (j < 0) return <Marked text={t} hits={hits} />; const e = j + MUTE_WORDS.length; return <><Marked text={t.slice(0, e)} hits={hits} /><span data-mute-icon style={{ whiteSpace: "nowrap" }}> <MuteIcon size={15} style={{ verticalAlign: "-2px" }} /></span><Marked text={t.slice(e)} hits={hits} /></>; };
    const inner = head ? <><b><Marked text={head} hits={hits} /></b>{tail(rest)}</> : tail(line);
    return <React.Fragment key={k}>{k > 0 && "\n"}{inner}</React.Fragment>;
  });
}
function FaqModal({ onClose, onStartTour, startDate, onReset, onLogout, hasFutureEntries, onClearFuture, backupOn }) {
  const [open, setOpen] = useState(-1);
  const [confirmReset, setConfirmReset] = useState(false);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const topics = TIPS.filter((t) => t.key === "cal");
  // שאלה שמסומנת untilMacro יורדת מהרשימה ברגע שמשימת החלבון נפתחה.
  const macroOpen = unlockedOn(startDate, TODAY, MACRO_UNLOCK);
  const items = FAQ_ITEMS.filter((f) => !f.untilMacro || !macroOpen);
  // v9.07: חיפוש בשאלות ובתשובות, כולל "מסכים באפליקציה".
  const [query, setQuery] = useState("");
  const all = [...items.map((f, i) => ({ ...f, i })), ...topics.map((t, j) => ({ q: t.title, a: t.text, i: 100 + j }))];
  const found = searchFaq(all, query);
  const Item = ({ q, a, guide, b, i, qh, ah }) => (
    <div data-faq-item onClick={() => setOpen(open === i ? -1 : i)} style={{ border: `1px solid ${C.line}`, borderRadius: 12, padding: "12px 13px", marginBottom: 8, cursor: "pointer" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
        <span style={{ fontSize: 15.5, fontWeight: 600, color: C.ink }}>{qh ? <Marked text={q} hits={qh} /> : q}</span>
        <ChevronDown size={18} color={C.sub} style={{ flexShrink: 0, transform: open === i ? "rotate(180deg)" : "none", transition: "transform .2s" }} />
      </div>
      {open !== i && ah && (!qh || !qh.size) && ah.size > 0 && <div data-faq-snip style={{ fontSize: 13, color: C.sub, lineHeight: 1.5, marginTop: 6 }}><Marked text={faqSnippet(a, ah)} hits={ah} /></div>}
      {open === i && <div style={{ fontSize: 14.5, color: C.sub, lineHeight: 1.6, marginTop: 8, whiteSpace: "pre-line" }} onClick={(e) => e.stopPropagation()}><FaqAnswer a={a} b={b} hits={ah} />{guide && <StepGuideLink style={{ marginTop: 10 }} />}</div>}
    </div>
  );
  const WA_HELP = "https://wa.me/972547304177";
  const waLink = <a href={WA_HELP} target="_blank" rel="noopener noreferrer" style={{ color: C.brandD, fontWeight: 600 }}>בוואטסאפ</a>;
  return (
    <SheetShell title="שאלות ותשובות" onClose={onClose}>
      <div style={{ maxHeight: "62vh", overflowY: "auto", margin: "0 -4px", padding: "0 4px" }}>
        <div style={{ fontSize: 14, color: C.sub, marginBottom: 10, lineHeight: 1.6 }}>כל מה שכדאי לדעת על השימוש באפליקציה, במקום אחד. הקישי על שאלה כדי לפתוח.</div>
        <div data-faq-more style={{ background: C.infoBg, borderRadius: 12, padding: "11px 13px", marginBottom: 12, fontSize: 13.5, color: C.ink, lineHeight: 1.55 }}>יש לך שאלה נוספת שלא מופיעה כאן? אפשר לכתוב לנו בבועת ההערות או {waLink} ולקבל מענה.</div>
        <div style={{ position: "relative", marginBottom: 12 }}>
          <Search size={18} color={C.ink} style={{ position: "absolute", insetInlineStart: 12, top: "50%", transform: "translateY(-50%)", pointerEvents: "none" }} />
          <input data-faq-search type="text" inputMode="search" enterKeyHint="search" autoComplete="off" value={query} onChange={(e) => { setQuery(e.target.value); setOpen(-1); }} placeholder="חיפוש שאלה או נושא" style={{ width: "100%", boxSizing: "border-box", border: `1.5px solid ${C.line}`, borderRadius: 12, padding: "12px 40px 12px 40px", fontSize: 16, fontFamily: fontStack, color: C.ink, background: "#fff", outline: "none" }} />
          {query && <button aria-label="ניקוי" onClick={() => { setQuery(""); setOpen(-1); }} style={{ position: "absolute", insetInlineEnd: 8, top: "50%", transform: "translateY(-50%)", border: "none", background: C.line, borderRadius: "50%", width: 26, height: 26, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", padding: 0 }}><X size={14} color={C.ink} /></button>}
        </div>
        {found ? (found.length ? found.map((r) => { const f = all[r.index]; return <Item key={`s${f.i}`} q={f.q} a={f.a} guide={f.guide} b={f.b} i={f.i} qh={r.qHits} ah={r.aHits} />; })
          : <div data-faq-empty style={{ background: C.brandBg, borderRadius: 12, padding: 14, fontSize: 14.5, lineHeight: 1.6, textAlign: "center", color: C.brandD }}>{faqNorm(query).replace(/ /g, "").length < 3 ? "כדאי להקליד עוד כמה אותיות." : <>לא נמצאה שאלה מתאימה. אפשר לכתוב לנו בבועת ההערות או {waLink}.</>}</div>) : <>
        {onStartTour
          ? <button onClick={onStartTour} style={{ width: "100%", boxSizing: "border-box", display: "flex", alignItems: "center", justifyContent: "center", gap: 8, border: "none", borderRadius: 12, padding: "13px", marginBottom: 14, background: C.brand, color: "#fff", fontSize: 15.5, fontWeight: 700, fontFamily: fontStack, cursor: "pointer" }}><Sparkles size={17} /> סיור באפליקציה <span style={{ fontWeight: 400, fontSize: 13, opacity: 0.9 }}>(מעבר לשבוע ראשון, יום שלישי)</span></button>
          : <div style={{ background: C.brandBg, borderRadius: 12, padding: "12px 13px", marginBottom: 14, fontSize: 14, color: C.brandD, lineHeight: 1.6, textAlign: "center" }}>הסיור המודרך באפליקציה ייפתח כשהתוכנית שלך מתחילה 💜</div>}
        {items.map((f, i) => <Item key={`f${i}`} q={f.q} a={f.a} guide={f.guide} b={f.b} i={i} />)}
        <div style={{ fontSize: 15, fontWeight: 700, color: C.ink, margin: "16px 0 8px" }}>מסכים באפליקציה</div>
        {topics.map((t, j) => <Item key={`t${j}`} q={t.title} a={t.text} i={100 + j} />)}
        </>}
        {hasFutureEntries && (
          <div style={{ borderTop: `1px solid ${C.line}`, paddingTop: 14, marginTop: 18 }}>
            <Btn variant="ghost" onClick={() => onClearFuture && onClearFuture()} style={{ color: C.sub }}>ניקוי נתונים בתאריכים עתידיים</Btn>
            <div style={{ fontSize: 13, color: C.faint, lineHeight: 1.55, marginTop: 6, textAlign: "center" }}>מוחק יומן, צעדים ומים בתאריכים שאחרי היום בלבד. המועדפים, המשקלים וההישגים נשמרים.</div>
          </div>
        )}
        <div style={{ borderTop: `1px solid ${C.line}`, paddingTop: 14, marginTop: hasFutureEntries ? 14 : 18 }}>
          <Btn variant="ghost" onClick={() => setConfirmReset(true)} style={{ color: C.sub }}>מחיקת כל הנתונים והתחלה מחדש</Btn>
        </div>
        <div style={{ marginTop: 8 }}><Btn variant="ghost" onClick={() => setConfirmLogout(true)} style={{ color: C.sub }}>התנתקות מהמכשיר הזה</Btn></div>
        <div style={{ fontSize: 13, color: C.faint, lineHeight: 1.55, marginTop: 6, textAlign: "center" }}>משחרר את המכשיר הזה ומחזיר למסך הכניסה. הנתונים שלך נשמרים, ותוכלי להיכנס שוב עם המייל.</div>
      </div>
      {confirmReset && (
        <div onClick={() => setConfirmReset(false)} style={{ position: "fixed", inset: 0, background: "rgba(58,43,48,0.45)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 60, padding: 24 }}>
          <div onClick={(e) => e.stopPropagation()} style={{ background: C.panel, borderRadius: 18, padding: "20px 18px", width: "100%", maxWidth: 340, fontFamily: fontStack, textAlign: "center" }}>
            <div style={{ fontSize: 18, fontWeight: 700, color: C.ink, marginBottom: 10 }}>למחוק הכל ולהתחיל מחדש?</div>
            <div style={{ fontSize: 15, color: C.sub, lineHeight: 1.6, marginBottom: 18 }}>פעולה זו תמחק את כל מה שהזנת במכשיר הזה - יומן האוכל, המשקל, הצעדים והכל - ותחזיר אותך למסך ההתחלה. אי אפשר לבטל את זה.{backupOn ? " אם הפעלת גיבוי, הנתונים שמורים אצלנו ותוכלי לשחזר עם הקוד שלך." : ""}</div>
            <Btn onClick={() => { setConfirmReset(false); onReset(); }} style={{ background: "#D7263D" }}>כן, מחקי והתחילי מחדש</Btn>
            <Btn variant="ghost" onClick={() => setConfirmReset(false)} style={{ marginTop: 8 }}>ביטול</Btn>
          </div>
        </div>
      )}
      {confirmLogout && (
        <div onClick={() => setConfirmLogout(false)} style={{ position: "fixed", inset: 0, background: "rgba(58,43,48,0.45)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 60, padding: 24 }}>
          <div onClick={(e) => e.stopPropagation()} style={{ background: C.panel, borderRadius: 18, padding: "20px 18px", width: "100%", maxWidth: 340, fontFamily: fontStack, textAlign: "center" }}>
            <div style={{ fontSize: 18, fontWeight: 700, color: C.ink, marginBottom: 10 }}>להתנתק מהמכשיר?</div>
            <div style={{ fontSize: 15, color: C.sub, lineHeight: 1.6, marginBottom: 18 }}>תתנתקי מהמכשיר הזה ותחזרי למסך הכניסה. הנתונים שלך נשמרים, ותוכלי להיכנס שוב בכל רגע עם המייל שלך.</div>
            <Btn onClick={() => { setConfirmLogout(false); onLogout(); }}>כן, התנתקי</Btn>
            <Btn variant="ghost" onClick={() => setConfirmLogout(false)} style={{ marginTop: 8 }}>ביטול</Btn>
          </div>
        </div>
      )}
    </SheetShell>
  );
}

function TutorialOverlay({ steps, idx, onNext, onChoice, onEnd, onBack }) {
  const [rect, setRect] = useState(null);
  // **גובה החלונית עצמה.** בלעדיו אי אפשר לדעת אם היא נכנסת, והיא הייתה יושבת
  // מתחת לכרטיס המסומן וממשיכה אל מחוץ למסך. משתתפת נתקעה כך ב-1 בספטמבר 2026:
  // הכפתור היה מתחת לקצה המסך, והשכבה המוחשכת בולעת כל הקשה אחרת, ולכן לא הייתה
  // לה שום דרך לצאת. סיבוב הטלפון לרוחב שחרר אותה.
  const [bubbleH, setBubbleH] = useState(0);
  const bubbleRef = useRef(null);
  const cur = steps[idx];
  useEffect(() => {
    let cancelled = false;
    setRect(null);
    if (!cur.sel) return;
    const el = document.querySelector(`[data-tut="${cur.sel}"]`);
    if (!el) return;
    // Smooth scrolling used to still be in motion when we measured, so the cut-out
    // landed where the element *had* been. Jump instantly, then measure after paint
    // and keep the highlight in sync if anything moves afterwards.
    try { el.scrollIntoView({ block: "center", behavior: "auto" }); } catch (e) {}
    const measure = () => {
      if (cancelled) return;
      try {
        const r = el.getBoundingClientRect();
        const host = el.closest(".phone-frame");
        const h = host ? host.getBoundingClientRect() : { top: 0, left: 0 };
        setRect({ top: r.top - h.top, left: r.left - h.left, right: r.right - h.left, bottom: r.bottom - h.top, width: r.width, height: r.height });
      } catch (e) {}
    };
    const raf = requestAnimationFrame(() => requestAnimationFrame(measure));
    const t1 = setTimeout(measure, 180);
    const t2 = setTimeout(measure, 420);
    window.addEventListener("scroll", measure, true);
    window.addEventListener("resize", measure);
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf); clearTimeout(t1); clearTimeout(t2);
      window.removeEventListener("scroll", measure, true);
      window.removeEventListener("resize", measure);
    };
  }, [idx, cur.sel]);
  const frameEl = typeof document !== "undefined" ? document.querySelector(".phone-frame") : null;
  const vh = frameEl ? frameEl.getBoundingClientRect().height : (typeof window !== "undefined" ? window.innerHeight : 800);
  useEffect(() => {
    const m = () => { if (bubbleRef.current) setBubbleH(bubbleRef.current.getBoundingClientRect().height); };
    const raf = requestAnimationFrame(m);
    const t = setTimeout(m, 200);
    window.addEventListener("resize", m);
    return () => { cancelAnimationFrame(raf); clearTimeout(t); window.removeEventListener("resize", m); };
  }, [idx, rect]);
  const tap = !!cur.tap;
  const stop = (e) => e.stopPropagation();
  // Bubble position: nav-bar steps sit just above the bottom bar; element high -> below it; element low -> pinned to top.
  const isNav = cur.sel && (cur.sel.indexOf("nav-") === 0);
  const bubbleRaw = !rect ? { bottom: 28 } : (isNav ? { bottom: vh - rect.top + 12 } : (rect.top < vh * 0.5 ? { top: rect.bottom + 12 } : { top: 12 }));
  // **וכאן העלייה למעלה, וזה כל התיקון.** המיקום נשאר בדיוק כפי שהיה כל עוד
  // החלונית נכנסת במסך. רק כשהיא הייתה גולשת מתחת לקצה, היא מורמת בדיוק כמה
  // שצריך כדי שתחתיתה תישאר בפנים, ולא יותר. ומעל 12 מלמעלה אין לאן להרים,
  // ולכן שם היא גם מקבלת תקרת גובה ואפשר לגלול בתוכה.
  const bubblePos = (() => {
    if (bubbleRaw.top == null || !bubbleH) return bubbleRaw;
    const maxTop = vh - 12 - bubbleH;
    if (bubbleRaw.top <= maxTop) return bubbleRaw;
    return { top: Math.max(12, maxTop) };
  })();
  const bubbleCap = { maxHeight: Math.max(120, vh - 24), overflowY: "auto" };
  const pad = 8;
  const hT = rect ? Math.max(0, rect.top - pad) : 0, hB = rect ? rect.bottom + pad : 0, hL = rect ? Math.max(0, rect.left - pad) : 0, hR = rect ? rect.right + pad : 0;
  return (
    <>
      {tap && rect ? (
        // Tap steps: dim everything EXCEPT the highlighted element (4 strips), so only that element (and the bubble) are tappable.
        <>
          <div onClick={stop} style={{ position: "absolute", top: 0, left: 0, right: 0, height: hT, background: "rgba(0,0,0,0.6)", zIndex: 99996 }} />
          <div onClick={stop} style={{ position: "absolute", top: hB, left: 0, right: 0, bottom: 0, background: "rgba(0,0,0,0.6)", zIndex: 99996 }} />
          <div onClick={stop} style={{ position: "absolute", top: hT, left: 0, width: hL, height: hB - hT, background: "rgba(0,0,0,0.6)", zIndex: 99996 }} />
          <div onClick={stop} style={{ position: "absolute", top: hT, left: hR, right: 0, height: hB - hT, background: "rgba(0,0,0,0.6)", zIndex: 99996 }} />
          <div style={{ position: "absolute", top: hT, left: hL, width: hR - hL, height: hB - hT, borderRadius: 16, border: "2px solid #fff", zIndex: 99997, pointerEvents: "none" }} />
        </>
      ) : (
        <>
          {!tap && <div onClick={stop} style={{ position: "absolute", inset: 0, zIndex: 99996 }} />}
          {rect && <div style={{ position: "absolute", top: rect.top - 6, left: rect.left - 6, width: rect.width + 12, height: rect.height + 12, borderRadius: 16, boxShadow: "0 0 0 9999px rgba(0,0,0,0.62)", border: "2px solid #fff", zIndex: 99997, pointerEvents: "none", transition: "all .2s" }} />}
          {!rect && !tap && <div style={{ position: "absolute", inset: 0, background: "rgba(0,0,0,0.62)", zIndex: 99997 }} />}
        </>
      )}
      <div ref={bubbleRef} style={{ position: "absolute", left: 16, right: 16, ...bubblePos, ...bubbleCap, zIndex: 99999, background: "#fff", borderRadius: 16, padding: 16, boxShadow: "0 10px 34px rgba(0,0,0,0.32)", direction: "rtl", textAlign: "right" }}>
        {cur.text && <div style={{ fontSize: 15.5, color: C.ink, lineHeight: 1.6, marginBottom: 12 }}>{cur.text}</div>}
        {cur.guide && <StepGuideLink linkOnly style={{ marginBottom: 12 }} />}
        {cur.prompt && <div style={{ fontSize: 16, fontWeight: 700, color: C.brandD, marginBottom: 12 }}>{cur.prompt}</div>}
        {cur.choice ? (
          <>
            <div style={{ display: "flex", gap: 8 }}>
              <button onClick={() => onChoice && onChoice(true)} style={{ flex: 1, border: "none", borderRadius: 10, padding: "11px", background: C.brand, color: "#fff", fontSize: 15, fontWeight: 700, fontFamily: fontStack, cursor: "pointer" }}>{cur.choice.yes}</button>
              <button onClick={() => onChoice && onChoice(false)} style={{ flex: 1, border: `1px solid ${C.line}`, borderRadius: 10, padding: "11px", background: "transparent", color: C.sub, fontSize: 15, fontWeight: 700, fontFamily: fontStack, cursor: "pointer" }}>{cur.choice.no}</button>
            </div>
            {!cur.gate && !cur.noEnd && (
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: 10 }}>
                {onEnd && !cur.noEnd ? <button onClick={onEnd} style={{ border: "none", background: "transparent", color: C.faint, fontSize: 13, fontFamily: fontStack, cursor: "pointer", textDecoration: "underline", padding: 0 }}>סיים את הסיור</button> : <span />}
                {steps.length > 1 && <span style={{ fontSize: 12.5, color: C.faint }}>{idx + 1}/{steps.length}</span>}
              </div>
            )}
          </>
        ) : (
          <>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <span style={{ fontSize: 12.5, color: C.faint }}>{steps.length > 1 ? `${idx + 1}/${steps.length}` : ""}</span>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                {idx > 0 && onBack && <button onClick={onBack} style={{ border: `1px solid ${C.line}`, borderRadius: 10, padding: "9px 16px", background: "transparent", color: C.sub, fontSize: 15, fontWeight: 700, fontFamily: fontStack, cursor: "pointer" }}>הקודם</button>}
                {!tap && <button onClick={onNext} style={{ border: "none", borderRadius: 10, padding: "9px 22px", background: C.brand, color: "#fff", fontSize: 15.5, fontWeight: 700, fontFamily: fontStack, cursor: "pointer" }}>{cur.btn || "המשך"}</button>}
              </div>
            </div>
            {onEnd && !cur.last && !cur.noEnd && <div style={{ marginTop: 10, textAlign: "center" }}><button onClick={onEnd} style={{ border: "none", background: "transparent", color: C.faint, fontSize: 13, fontFamily: fontStack, cursor: "pointer", textDecoration: "underline", padding: 0 }}>סיים את הסיור</button></div>}
          </>
        )}
      </div>
    </>
  );
}

function RestoreScreen({ email, busy, onRestore, onSkip }) {
  const [code, setCode] = useState("");
  const [err, setErr] = useState("");
  const submit = async () => { setErr(""); const r = await onRestore(code); if (!r.ok) setErr(r.msg || "שגיאה."); };
  return (
    <div style={{ flex: 1, display: "flex", flexDirection: "column", height: "100%", fontFamily: fontStack }}>
      <div style={{ flex: 1, overflowY: "auto", padding: "26px 22px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}><Lock size={22} color={C.brand} /><span style={{ fontSize: 24, fontWeight: 600, color: C.ink }}>מצאנו גיבוי מוצפן</span></div>
        <p style={{ fontSize: 16, color: C.sub, lineHeight: 1.65, marginTop: 0, marginBottom: 16 }}>קיים גיבוי מוצפן עבור <span style={{ direction: "ltr", unicodeBidi: "isolate" }}>{email}</span>. הזיני את קוד הגיבוי כדי לשחזר את כל הנתונים שלך למכשיר הזה.</p>
        <div style={{ fontSize: 14, color: C.ink, marginBottom: 6 }}>קוד גיבוי</div>
        <input value={code} onChange={(e) => { setCode(e.target.value); setErr(""); }} {...CODE_FIELD} name="mp-bk-restore" placeholder="הקוד שבחרת" style={{ ...CODE_MASK, width: "100%", boxSizing: "border-box", border: `1px solid ${err ? C.amber : C.line}`, borderRadius: 10, padding: "12px", fontSize: 16, fontFamily: fontStack, color: C.ink, background: C.panel, outline: "none" }} />
        {err && <div style={{ fontSize: 14, color: C.amber, marginTop: 6 }}>{err}</div>}
        {/* **המסך הזה לא אמר לה איפה הקוד נמצא.** מ-v7.19 אפשר להגיע לכאן גם מרצון
            ומראש מסך ההרשמה, ולא רק כשהאפליקציה מצאה גיבוי בעצמה, ואז אישה
            שאינה זוכרת את הקוד נתקעת מול שדה ריק. הקופי אושר על ידי רון. */}
        <div style={{ fontSize: 14, color: C.sub, lineHeight: 1.6, marginTop: 10 }}>הקוד נשלח אלייך במייל כשהגיבוי נוצר, והוא מופיע גם בפרופיל שלך באפליקציה.</div>
      </div>
      <div style={{ padding: "10px 20px 18px", borderTop: `1px solid ${C.line}`, display: "flex", flexDirection: "column", gap: 8 }}>
        <Btn disabled={busy || !code.trim()} onClick={submit}>{busy ? "משחזר..." : "שחזרי את הנתונים"}</Btn>
        <Btn variant="ghost" onClick={onSkip} style={{ color: C.sub }}>התחלה מחדש (בלי שחזור)</Btn>
      </div>
    </div>
  );
}

function BackupModal({ backup, gateEmail, busy, onEnable, onBackupNow, onResetCode, onClose }) {
  const enabled = !!(backup && backup.enabled);
  const [mode, setMode] = useState(enabled ? "view" : "enable"); // view | enable | reset
  const [email, setEmail] = useState(((backup && backup.email) || gateEmail || "").trim());
  const [code, setCode] = useState("");
  const [code2, setCode2] = useState("");
  const [msg, setMsg] = useState(null);
  const [copied, setCopied] = useState(false);
  const myCode = bkGetCode();
  const copyCode = async () => {
    try { await navigator.clipboard.writeText(myCode); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch (e) {}
  };
  const run = async (fn) => { setMsg(null); const r = await fn(); setMsg({ ok: r.ok, text: r.msg }); return r; };
  const codeOk = code.trim().length >= 4 && code === code2;
  const inputS = { width: "100%", boxSizing: "border-box", border: `1px solid ${C.line}`, borderRadius: 10, padding: "11px 12px", fontSize: 16, fontFamily: fontStack, color: C.ink, background: C.panel, outline: "none", marginBottom: 8 };
  return (
    <SheetShell title="גיבוי מוצפן" onClose={onClose}>
      <p style={{ fontSize: 14.5, color: C.sub, lineHeight: 1.65, marginTop: 0, marginBottom: 14 }}>הנתונים שלך נשמרים במכשיר. גיבוי מוצפן שומר עותק בענן שרק את יכולה לפתוח - אף אחד, גם לא מיי פריים, לא רואה את התוכן.</p>
      {enabled && mode === "view" && (
        <>
          <div style={{ background: C.brandBg, borderRadius: 12, padding: "12px 14px", marginBottom: 14, fontSize: 14.5, color: C.brandD, lineHeight: 1.6 }}>הגיבוי המוצפן מופעל ומגובה אוטומטית אחרי כל שינוי. משויך ל-<span style={{ direction: "ltr", unicodeBidi: "isolate" }}>{(backup && backup.email) || gateEmail}</span>.</div>
          {myCode && (
            <div style={{ border: `1px solid ${C.line}`, borderRadius: 12, padding: "12px 14px", marginBottom: 14 }}>
              <div style={{ fontSize: 14, color: C.sub, marginBottom: 6 }}>קוד השחזור שלך</div>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                <span style={{ direction: "ltr", unicodeBidi: "isolate", fontSize: 22, fontWeight: 700, letterSpacing: 1.5, color: C.ink }}>{myCode}</span>
                <span onClick={copyCode} style={{ fontSize: 14.5, color: C.brandD, cursor: "pointer", flexShrink: 0 }}>{copied ? "הועתק" : "העתקה"}</span>
              </div>
              <div style={{ fontSize: 13, color: C.sub, lineHeight: 1.55, marginTop: 8 }}>שמרי אותו במקום בטוח. אם תתקיני את האפליקציה מחדש או תעברי לטלפון חדש, זה הקוד שיפתח לך את הנתונים. הוא לא נשמר אצלנו ואי אפשר לשחזר אותו.</div>
            </div>
          )}
          <Btn disabled={busy} onClick={() => run(onBackupNow)}>{busy ? "מגבה..." : "גבה עכשיו"}</Btn>
          <div style={{ marginTop: 8 }}><Btn variant="ghost" onClick={() => { setMsg(null); setCode(""); setCode2(""); setMode("reset"); }} style={{ color: C.sub }}>איפוס קוד</Btn></div>
        </>
      )}
      {mode === "reset" && (
        <>
          <div style={{ fontSize: 14.5, color: C.ink, lineHeight: 1.6, marginBottom: 10 }}>בחרי קוד חדש. הנתונים שבמכשיר יגובו מחדש עם הקוד החדש.</div>
          <input value={code} onChange={(e) => setCode(e.target.value)} {...CODE_FIELD} name="mp-bk-reset" placeholder="קוד חדש" style={{ ...inputS, ...CODE_MASK }} />
          <input value={code2} onChange={(e) => setCode2(e.target.value)} {...CODE_FIELD} name="mp-bk-reset2" placeholder="הקלדת הקוד שוב" style={{ ...inputS, ...CODE_MASK }} />
          <Btn disabled={busy || !codeOk} onClick={async () => { const r = await run(() => onResetCode(code)); if (r.ok) { setCode(""); setCode2(""); setMode("view"); } }}>{busy ? "מעדכנת..." : "עדכון קוד"}</Btn>
          <div style={{ marginTop: 8 }}><Btn variant="ghost" onClick={() => { setMsg(null); setMode("view"); }} style={{ color: C.sub }}>ביטול</Btn></div>
        </>
      )}
      {!enabled && mode === "enable" && (
        <>
          <div style={{ fontSize: 14, color: C.ink, marginBottom: 6 }}>אימייל לגיבוי</div>
          <input value={email} onChange={(e) => setEmail(e.target.value)} inputMode="email" placeholder="name@example.com" style={{ ...inputS, direction: "ltr", textAlign: "left" }} />
          <div style={{ fontSize: 14, color: C.ink, marginBottom: 6 }}>קוד גיבוי</div>
          <input value={code} onChange={(e) => setCode(e.target.value)} {...CODE_FIELD} name="mp-bk-on" placeholder="קוד אישי שתזכרי" style={{ ...inputS, ...CODE_MASK }} />
          <input value={code2} onChange={(e) => setCode2(e.target.value)} {...CODE_FIELD} name="mp-bk-on2" placeholder="הקלדת הקוד שוב" style={{ ...inputS, ...CODE_MASK }} />
          <div style={{ fontSize: 13, color: C.amber, background: C.amberBg, padding: "10px 12px", borderRadius: 10, lineHeight: 1.55, marginBottom: 12, display: "flex", gap: 6 }}><Info size={14} style={{ flexShrink: 0, marginTop: 1 }} /><span>אי אפשר לשחזר את הקוד. אם תשכחי אותו, לא נוכל לפתוח את הגיבוי בטלפון חדש. רשמי אותו במקום בטוח.</span></div>
          <Btn disabled={busy || !codeOk} onClick={async () => { const r = await run(() => onEnable(email, code)); if (r.ok) { setCode(""); setCode2(""); setMode("view"); } }}>{busy ? "מפעיל..." : "הפעלת גיבוי מוצפן"}</Btn>
        </>
      )}
      {msg && <div style={{ fontSize: 14, color: msg.ok ? C.brandD : C.amber, marginTop: 10, textAlign: "center" }}>{msg.text}</div>}
    </SheetShell>
  );
}

function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const arr = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
  return arr;
}

// The hour she wants the evening reminder at. Kept on the device and sent up with the
// subscription, so every existing caller of enableDailyReminder keeps working unchanged and
// the choice is re-sent on every app load. The eve of Shabbat or a festival is two hours
// before candle lighting for everyone (v6.85), and Shabbat and festivals are silent, all
// decided in api/notify.js, not here. The line in the profile said 18:00 until v7.98.
const REMINDER_HOURS = [19, 20, 21, 22];
const REMINDER_HOUR_KEY = "myprime_reminder_hour";
function reminderHour() {
  try { const h = Number(localStorage.getItem(REMINDER_HOUR_KEY)); return REMINDER_HOURS.includes(h) ? h : 19; } catch (e) { return 19; }
}
function setReminderHour(h) { try { localStorage.setItem(REMINDER_HOUR_KEY, String(h)); } catch (e) {} }

// Subscribes the device to the daily evening reminder. Requests permission (must be
// from a user gesture on iOS), then registers a push subscription and stores it server-side.
async function enableDailyReminder(email) {
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
    return { ok: false, reason: "unsupported" };
  }
  let perm = Notification.permission;
  if (perm === "default") {
    try { perm = await Notification.requestPermission(); } catch (e) { return { ok: false, reason: "error" }; }
  }
  if (perm !== "granted") return { ok: false, reason: perm === "denied" ? "denied" : "dismissed" };
  try {
    const reg = await navigator.serviceWorker.ready;
    const r = await fetch("/api/subscribe");
    const j = await r.json();
    if (!j || !j.publicKey) return { ok: false, reason: "not_configured" };
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(j.publicKey) });
    }
    // Her start date rides along so the morning push can tell which program day she is on.
    // Read here rather than passed in, so every existing caller keeps working unchanged.
    let startDate = "", pushName = "";
    try { startDate = localStorage.getItem("myprime_start_date") || ""; } catch (e) {}
    // Her first name, so the evening push can congratulate her by name on a day she finished.
    // Read here rather than passed in, so all five call sites stay as they are.
    try { pushName = localStorage.getItem("myprime_access_name") || ""; } catch (e) {}
    await fetch("/api/subscribe", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: email || "", name: pushName || "", subscription: sub, startDate, hour: reminderHour() }) });
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: "error" };
  }
}

async function disableDailyReminder() {
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) await sub.unsubscribe();
  } catch (e) {}
}

function ReminderRow({ email }) {
  const supported = typeof navigator !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  const [status, setStatus] = useState("loading"); // on | off | denied | unsupported | loading
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    (async () => {
      if (!supported) { if (alive) setStatus("unsupported"); return; }
      if (Notification.permission === "denied") { if (alive) setStatus("denied"); return; }
      try {
        const reg = await navigator.serviceWorker.ready;
        const sub = await reg.pushManager.getSubscription();
        if (alive) setStatus(sub && Notification.permission === "granted" ? "on" : "off");
      } catch (e) { if (alive) setStatus("off"); }
    })();
    return () => { alive = false; };
  }, [supported]);
  const turnOn = async () => {
    setBusy(true);
    const r = await enableDailyReminder(email);
    setBusy(false);
    if (r.ok) setStatus("on");
    else if (r.reason === "denied") setStatus("denied");
    else if (r.reason === "unsupported") setStatus("unsupported");
  };
  const turnOff = async () => { setBusy(true); await disableDailyReminder(); setBusy(false); setStatus("off"); };
  const [hour, setHour] = useState(reminderHour());
  // Re-registering is what carries the new hour to the server, so the picker only has to
  // save it first. Nothing happens while the reminder is off; the hour rides along when
  // she turns it on, and on every app load after that.
  const pickHour = async (h) => {
    setHour(h); setReminderHour(h);
    if (status !== "on") return;
    setBusy(true); await enableDailyReminder(email); setBusy(false);
  };
  return (
    <>
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "14px 0", borderTop: `1px solid ${C.line}`, marginTop: 8, gap: 10 }}>
      <span style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 16, fontWeight: 600, color: C.ink }}><Clock size={18} color={C.brand} /> תזכורת יומית ב-{hour}:00</span>
      {status === "on" && <span style={{ display: "flex", alignItems: "center", gap: 8 }}><span style={{ fontSize: 14, color: C.brand, fontWeight: 600 }}>מופעלת</span><span onClick={busy ? undefined : turnOff} style={{ fontSize: 13.5, color: C.faint, cursor: "pointer", textDecoration: "underline" }}>כיבוי</span></span>}
      {status === "off" && <button onClick={busy ? undefined : turnOn} style={{ flexShrink: 0, border: "none", background: C.brand, color: "#fff", borderRadius: 10, padding: "8px 16px", fontSize: 14, fontWeight: 600, fontFamily: fontStack, cursor: "pointer", opacity: busy ? 0.6 : 1 }}>הפעלה</button>}
      {status === "denied" && <span style={{ fontSize: 12.5, color: C.faint, maxWidth: 180, textAlign: "end" }}>ההתראות חסומות. אפשר לאפשר אותן בהגדרות הדפדפן או המכשיר.</span>}
      {status === "unsupported" && <span style={{ fontSize: 12.5, color: C.faint, maxWidth: 180, textAlign: "end" }}>באייפון צריך קודם להוסיף את האפליקציה למסך הבית.</span>}
      {status === "loading" && <span style={{ fontSize: 13, color: C.faint }}>...</span>}
    </div>
    {(status === "on" || status === "off") && (
      <div style={{ padding: "0 0 14px" }}>
        <div style={{ display: "flex", gap: 6 }}>
          {REMINDER_HOURS.map((h) => (
            <button key={h} onClick={busy ? undefined : () => pickHour(h)} style={{ flex: 1, border: hour === h ? "none" : `1px solid ${C.line}`, background: hour === h ? C.brand : "transparent", color: hour === h ? "#fff" : C.sub, borderRadius: 10, padding: "8px 0", fontSize: 14.5, fontFamily: fontStack, fontWeight: 600, cursor: "pointer" }}>{h}:00</button>
          ))}
        </div>
        <div style={{ fontSize: 13, color: C.faint, lineHeight: 1.5, marginTop: 6 }}>בשישי ובערב חג התזכורת מגיעה שעתיים לפני כניסת השבת או החג. בשבת ובחג לא נשלחות תזכורות.</div>
      </div>
    )}
    </>
  );
}

// Build a reusable favorite/recent entry from a committed journal item.
function foodEntryFromPayload(p) {
  const name = (p.name || "").trim();
  const g = p.g;
  if (!name || !g) return null;
  const per100 = { kcal: per100Round((p.kcal || 0) / g * 100), p: per100Round((p.p || 0) / g * 100), f: per100Round((p.f || 0) / g * 100), c: per100Round((p.c || 0) / g * 100) };
  // Keep the EXACT original values at the original gram amount, so re-adding at the same
  // quantity returns identical numbers instead of drifting through per100 rounding twice.
  const exact = { g: Math.round(g), kcal: Math.round(p.kcal || 0), p: Math.round(p.p || 0), f: Math.round(p.f || 0), c: Math.round(p.c || 0) };
  const isServing = p.servingG && p.servingG > 0;
  return isServing
    ? { id: "fav_" + name, name, per100, exact, measures: [{ label: p.pieceUnit || "מנה", g: Math.round(p.servingG) }, { label: "100 ג׳", g: 100 }], def: 0, unit: p.unit || "g", lastG: Math.round(p.servingG), combo: true, pieceUnit: p.pieceUnit || null }
    : { id: "fav_" + name, name, per100, exact, measures: [{ label: "100 ג׳", g: 100 }, { label: "כף", g: 15 }, { label: "כפית", g: 5 }], def: 0, unit: p.unit || "g", lastG: g };
}

export default function App() {
  const DEFAULT_PROFILE = { age: 50, heightCm: 165, weightKg: 72, activity: "יושבני", weeklyRateG: 250, goalWeightKg: 66, returnPct: 50, startDate: sundayOf(TODAY), calorieOverride: null, stepGoal: null, stepBaseline: null, tipsSeen: [], keepShabbat: false, fasting: false, cupMl: DEFAULT_CUP_ML, diet: [], allergies: [], dislikes: "", name: "" };
  const saved = useMemo(() => { try { const r = localStorage.getItem(STORAGE_KEY); return r ? JSON.parse(r) : null; } catch (e) { return null; } }, []);
  const [onboarded, setOnboarded] = useState(saved ? !!saved.onboarded : false);
  const [tab, setTab] = useState("day");
  const [profile, setProfile] = useState(saved?.profile || DEFAULT_PROFILE);
  applyContentOrder(profile.startDate); // v8.53: סדר שבוע 2 יום 3 לפי המחזור, לפני שכל מסך קורא אותו
  const [log, setLog] = useState(saved?.log || (DEV ? INITIAL_LOG : []));
  const [weights, setWeights] = useState(saved?.weights || initWeights(DEFAULT_PROFILE.weightKg, DEFAULT_PROFILE.startDate));
  const [activityLog, setActivityLog] = useState(saved?.activityLog || []);
  const [waterByDate, setWaterByDate] = useState(saved?.waterByDate || {});
  const [stepsByDate, setStepsByDate] = useState(saved?.stepsByDate || {});
  const [checkins, setCheckins] = useState(saved?.checkins || {});
  const celebRef = useRef({ mounted: false, trophies: 0, golds: 0 });
  const [refOfferNow, setRefOfferNow] = useState("");
  const [cheerTrophyWeek, setCheerTrophyWeek] = useState(1);
  const [cheerTrophyLevel, setCheerTrophyLevel] = useState("gold");
  const [goalAckWeek, setGoalAckWeek] = useState(saved?.goalAckWeek || 0);
  const [goalBump, setGoalBump] = useState(null);
  const [favorites, setFavorites] = useState(saved?.favorites || []);
  const [recents, setRecents] = useState(saved?.recents || []);
  const [favPrompt, setFavPrompt] = useState(null); // {entry} offered to save to favorites
  // הכינוי שהיא נותנת לארוחה. מגיע מלא מראש בשם הקיים, ומי שלא נוגעת בו מקבלת
  // בדיוק את מה שהיה עד היום.
  const [favName, setFavName] = useState("");
  const [selectedDate, setSelectedDate] = useState(TODAY);
  const [today, setToday] = useState(TODAY);
  useEffect(() => {
    // **היום מתעדכן תמיד, והיום הנבחר זז רק כשהיא חוזרת לאפליקציה.**
    // רון, 29 באוגוסט 2026: "היא לחצה על פלוס שנמצא ביום שישי, מה הקשר בכלל
    // שהיום עבר לשבת." משתתפת מילאה בשעה מאוחרת של שישי, עבר חצות באמצע,
    // והאפליקציה העבירה אותה לשבת מתחת לאצבע. עכשיו: בזמן שהיא בפנים שום דבר
    // לא זז, בחזרה מהרקע היום מתעדכן, ואם יש לה חלון פתוח הוא לא זז גם אז.
    const sync = (mayMove) => {
      const now = ymd(nowDate());
      if (now === today) return;
      setToday(now);
      if (mayMove && !sheetRef.current && !modalRef.current) setSelectedDate((sd) => (sd === today ? now : sd));
    };
    const id = setInterval(() => sync(false), 60000);
    const onVis = () => { if (document.visibilityState === "visible") sync(true); };
    const onBack = () => sync(true);
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("focus", onBack);
    window.addEventListener("pageshow", onBack);
    return () => { clearInterval(id); document.removeEventListener("visibilitychange", onVis); window.removeEventListener("focus", onBack); window.removeEventListener("pageshow", onBack); };
  }, [today]);
  const [modal, setModal] = useState(null);
  const [sheet, setSheet] = useState(null);
  const [recipeSel, setRecipeSel] = useState(null);   // the recipe she has open, if any
  // Opens the content screen straight onto the bonus list. Deliberately a flag beside the
  // sheet rather than a sheet of its own, so it is the same screen she already knows and
  // there is no second code path to keep in step.
  const [glowDirect, setGlowDirect] = useState(false);
  const [lockMsg, setLockMsg] = useState(null);
  const [tour, setTour] = useState(null);
  const [showIntro, setShowIntro] = useState(saved ? false : true);
  const [notes, setNotes] = useState([]);
  const [bkRestore, setBkRestore] = useState("idle"); // idle | checking | offer | none
  // **מי ביקש את הבדיקה, וזה מה שקובע אם ממתינים מולה או ברקע.** בדיקה שרצה
  // מאחורי מסך הפתיחה אינה מוצגת לה כלל, ובדיקה שרצה אחרי שהיא לחצה "בואי נתחיל"
  // חייבת להראות משהו, אחרת היא לוחצת שוב.
  const [bkFinishWait, setBkFinishWait] = useState(false);
  const [bkBusy, setBkBusy] = useState(false);
  const [gate, setGate] = useState("checking");
  const [gateReason, setGateReason] = useState("");
  const [gateEmail, setGateEmail] = useState("");
  const [gateName, setGateName] = useState("");
  const [gateMsg, setGateMsg] = useState("");
  const [gateNotice, setGateNotice] = useState(""); // shown under the greeting, not by the button
  // Read from storage first so the bonus is there on the very first paint, before the gate
  // has answered. The gate then rewrites it on every load.
  const [glow, setGlow] = useState(() => { try { return localStorage.getItem("myprime_glow") === "1"; } catch (e) { return false; } });
  // מי שקיבלה את קורס האיפור המלא, לפי עמודת GLOW-FULL בגיליון. נשמר כאן כדי
  // שהמסך ייבנה נכון עוד לפני שהשער עונה, בדיוק כמו הבונוס שמעליו.
  const [glowFull, setGlowFull] = useState(() => { try { return localStorage.getItem("myprime_glow_full") === "1"; } catch (e) { return false; } });
  // יש לה את הקורס המלא במתנה, והוא ייפתח ביום הראשון של התוכנית. **זה קיים רק
  // בתקופת ההמתנה ולמתנה בלבד**, כי קורס שנקנה בכסף פתוח לה מיד.
  const [glowSoon, setGlowSoon] = useState(() => { try { return localStorage.getItem("myprime_glow_soon") === "1"; } catch (e) { return false; } });
  const [glowSoonSolo, setGlowSoonSolo] = useState(() => { try { return localStorage.getItem("myprime_glow_soon_solo") === "1"; } catch (e) { return false; } });
  // "glow" = קנתה את קורס האיפור לבדה. ראה את ההערה בתשובת השער למטה.
  const [product, setProduct] = useState(() => { try { return localStorage.getItem("myprime_product") === "glow" ? "glow" : "360"; } catch (e) { return "360"; } });
  // "התחילה לצפות בבונוס". נשמר על המכשיר שלה, ומוחזק כאן גם כמצב כדי שהשליחה
  // של נתוני השימוש תצא שוב באותו ביקור. בלי זה התג במניצ'ט יצא רק בכניסה הבאה
  // שלה, כלומר לרוב רק למחרת, ומי שנרשמה וצפתה באותו ערב לא הייתה מתויגת כלל.
  const [glowSeen, setGlowSeen] = useState(() => glowStarted());
  const [futureData, setFutureData] = useState(false); // one-time notice about entries dated ahead
  const [futureConfirm, setFutureConfirm] = useState(false);
  // Progress counts for the office screen, sent once per load. Counts only: how much of each
  // day's content she finished, video completions, and how many days she filled the tracker.
  // Nothing about food, weight or measurements leaves the device, and this must stay that way.
  const usageSentRef = useRef("");
  useEffect(() => {
    if (gate !== "ok") return;
    // Re-send when today's completion flips, so the evening reminder can skip a woman who
    // already finished. Sending once per load would miss the common case: she fills the
    // tracker at 18:00 without reloading, and the 19:00 push still asks whether she filled it.
    const doneToday = !!(checkins[TODAY] && checkins[TODAY]._done);
    const stamp = TODAY + (doneToday ? ":done" : ":open") + (glowSeen ? ":glow" : "");
    if (usageSentRef.current === stamp) return;
    const em = gateEmail || (() => { try { return localStorage.getItem("myprime_access_email") || ""; } catch (e) { return ""; } })();
    if (!em) return;
    usageSentRef.current = stamp;
    let payload;
    try {
      const u = usageSummary();
      const trackerDays = Object.keys(checkins || {}).filter((d) => {
        const v = checkins[d];
        return v && typeof v === "object" && Object.keys(v).length > 0;
      }).length;
      // הטלפון נשלח כדי שהשרת יוכל למצוא אותה במניצ'ט ולתייג את מי שצפתה
      // בשיעורי הבונוס. הוא כבר אצלנו מהשער, בפורמט 972 נקי, ואינו נשמר אצלנו
      // מעבר למה שכבר קיים.
      let ph = ""; try { ph = localStorage.getItem("myprime_phone") || ""; } catch (e) {}
      // ── נתוני שימוש לניתוח מקרו ────────────────────────────────────────────
      // מספרים על מה שהיא עשתה באפליקציה, ולעולם לא הערכים עצמם.
      const usg = usageLoad();
      const startD = profile.startDate;
      let dayClosed = "", tasksAgg = {};
      if (startD) {
        for (let n = 1; n <= 70; n++) {
          const d = addDays(startD, n - 1);
          if (d > TODAY) break;
          dayClosed += (checkins[d] && checkins[d]._done) ? "1" : "0";
          if (!unlockedOn(startD, d, CHECKIN_UNLOCK)) continue;
          const ts = tasksForDate(startD, d, profile.keepShabbat).filter((t) => !t.optional);
          if (!ts.length) continue;
          const ans = checkins[d] || {};
          const au = autoStatusFor(d, stepsByDate, waterByDate, log, targets, profile.cupMl || DEFAULT_CUP_ML, activityLog);
          ts.forEach((t) => {
            const cur = tasksAgg[t.id] || [0, 0];
            cur[1]++;
            if (taskDone(t, ans, au)) cur[0]++;
            tasksAgg[t.id] = cur;
          });
        }
      }
      let standalone = 0, notif = "", device = {};
      try {
        standalone = ((window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true) ? 1 : 0;
        notif = (typeof Notification !== "undefined" && Notification.permission) || "";
        device = deviceOf(navigator.userAgent, standalone, navigator.maxTouchPoints || 0);
      } catch (e) {}
      payload = {
        email: em, ...u, trackerDays, day: TODAY, doneToday, phone: ph,
        opens: usg.opens || {}, mins: usg.mins || {}, hours: usg.hours || [], feat: usg.feat || {}, refShown: usg.refShown || "",
        dayClosed, tasksAgg, standalone, notif, dev: device.dev || "", br: device.br || "",
      };
    } catch (e) { return; }
    fetch("/api/usage", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) })
      .catch(() => { /* a participant must never see this fail */ });
  }, [gate, gateEmail, checkins, glowSeen]);

  const [gateStartDate, setGateStartDate] = useState(() => { try { return localStorage.getItem("myprime_start_date") || ""; } catch (e) { return ""; } });
  // חברה מביאה חברה: הקוד, כמה חברות, כמה חודשים. מהשער, ונכתב מחדש בכל כניסה. v8.39.
  const [refInfo, setRefInfo] = useState(() => { try { return JSON.parse(localStorage.getItem("myprime_ref") || "null"); } catch (e) { return null; } });
  // מסלולי ההמשך, v8.89. `cont` מהשער: { track, end }, ונכתב מחדש בכל כניסה.
  const [cont, setCont] = useState(() => { try { return JSON.parse(localStorage.getItem("myprime_cont") || "null"); } catch (e) { return null; } });
  const [gateCont, setGateCont] = useState(null);
  // נפרד מ-sheet בכוונה: המסך הזה אינו עוד חלון של המסך הראשי.
  const [contOpen, setContOpen] = useState(false);
  const contShownRef = useRef("");
  const [freeze, setFreeze] = useState(() => { try { return JSON.parse(localStorage.getItem("myprime_freeze") || "null"); } catch (e) { return null; } });
  const [gateBack, setGateBack] = useState("");
  const gatePhone = (() => { try { return localStorage.getItem("myprime_phone") || ""; } catch (e) { return ""; } })();
  const [replies, setReplies] = useState([]);
  // "אחר כך" דוחה את החלונית לסשן הזה בלבד ואינו נשמר, ולכן היא חוזרת בפתיחה
  // הבאה. תשובה שהיא לא אישרה לא נעלמת, והיא ממשיכה לחכות גם בבועה.
  const [replyLater, setReplyLater] = useState([]);
  // Reading one takes it off her bubble here and tells the office she saw it. If the call
  // fails it simply comes back on the next load; nothing of hers depends on it.
  const readReply = (id) => {
    setReplies((rs) => rs.filter((r) => r.id !== id));
    if (!gateEmail) return;
    fetch("/api/usage", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: gateEmail, noteRead: id }),
    }).catch(() => {});
  };
  // התשובה הראשונה שהיא עוד לא אישרה ולא דחתה. אחת בכל פעם, כי שתי חלוניות
  // זו אחרי זו נקראות כהצפה.
  const replyPop = (replies || []).find((r) => !replyLater.includes(r.id)) || null;
  const [gateAttempts, setGateAttempts] = useState(0);
  const [gateAgree, setGateAgree] = useState(false);
  const [showSplash, setShowSplash] = useState(true);
  useEffect(() => { const t = setTimeout(() => setShowSplash(false), 2000); return () => clearTimeout(t); }, []);
  // נוכחות וזמן באפליקציה. פעם אחת בטעינה, ואחר כך שנייה-שנייה כל עוד המסך גלוי.
  // נצבר על המכשיר ונשלח בטעינה הבאה, כי בטלפון אין רגע אמין לשלוח בו ביציאה.
  useEffect(() => {
    usageOpened(TODAY);
    let last = Date.now(), acc = 0;
    const tick = () => {
      const now = Date.now();
      if (document.visibilityState === "visible") acc += Math.min(60, (now - last) / 1000);
      last = now;
      if (acc >= 30) { usageAddSeconds(TODAY, acc); acc = 0; }
    };
    const iv = setInterval(tick, 15000);
    const flush = () => { tick(); if (acc > 0) { usageAddSeconds(TODAY, acc); acc = 0; } };
    document.addEventListener("visibilitychange", flush);
    window.addEventListener("pagehide", flush);
    return () => { clearInterval(iv); document.removeEventListener("visibilitychange", flush); window.removeEventListener("pagehide", flush); flush(); };
  }, []);
  const [installSkipped, setInstallSkipped] = useState(() => { try { return localStorage.getItem("myprime_install_ack") === "1"; } catch (e) { return false; } });
  const appIsPhone = typeof navigator !== "undefined" && /iphone|ipad|ipod|android/i.test(navigator.userAgent || "");
  const appStandalone = (typeof window !== "undefined" && window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) || (typeof navigator !== "undefined" && navigator.standalone === true);
  const showInstallGate = appIsPhone && !appStandalone && !installSkipped && !showSplash;
  const skipInstall = () => { try { localStorage.setItem("myprime_install_ack", "1"); } catch (e) {} setInstallSkipped(true); };

  // Android/Samsung hardware "back": intercept so the app doesn't close instantly.
  // Back first closes an open sheet/modal; otherwise it asks whether to leave.
  const modalRef = useRef(modal); modalRef.current = modal;
  const sheetRef = useRef(sheet); sheetRef.current = sheet;
  // The open recipe used to live inside RecipesScreen, where the back handler below could
  // not see it, so a press from inside a recipe found nothing to close and jumped straight
  // to the diary. A participant reported exactly that. It lives here now so it counts as a
  // layer like any other, and it is cleared on leaving the tab so the list is what she
  // comes back to.
  const recipeSelRef = useRef(recipeSel); recipeSelRef.current = recipeSel;
  useEffect(() => { if (tab !== "recipes" && recipeSel) setRecipeSel(null); }, [tab]);
  // The content module keeps its own levels (a zoomed page, an open lesson, the search and
  // favourites views). Rather than lift all of them, it hands us a closer that shuts one
  // level and says whether it took the press.
  const contentBackRef = useRef(null);
  const recBackRef = useRef(null);
  // אותו דבר בתוך חלון הוספת המזון: חיפוש, האחרונים והמועדפים, ומסך הכמות הם
  // שכבות, ולחיצה על חזור סוגרת אחת מהן ולא את החלון כולו.
  const addBackRef = useRef(null);
  const tabRef = useRef(tab); tabRef.current = tab;
  // Android's back button, rebuilt in v4.82 after a participant reported that it always
  // asked whether to leave MyPrime, from any screen, and that answering "leave" did nothing.
  // Both were true. The old version kept a history entry alive at all times so the press
  // could never reach the system, and then offered its own exit button - which cannot work,
  // because a page is not allowed to close itself. The result was a dead end.
  //
  // Now a history entry is kept ONLY while something of ours can be closed: an open window,
  // or a tab other than the diary. Back then closes that, one layer at a time. On the diary
  // with nothing open there is no entry left, the press reaches Android, and it closes the
  // app exactly as it does in every other app. No dialog, and nothing that pretends to work.

  const lastAccessRef = useRef(Date.now());
  const checkAccess = async (em, nm, isLogin) => {
    setGate("checking"); setGateMsg("");
    lastAccessRef.current = Date.now();
    try {
      const url = `${ACCESS_ENDPOINT}?email=${encodeURIComponent(em)}&device=${encodeURIComponent(getDeviceId())}${isLogin ? "&login=1" : ""}${instParam()}`;
      // **תקרת זמן וניסיון חוזר אחד, v8.37.** יפית קלנר: "היא נתקעת ולא נפתחת. הפתרון
      // סגירה ופתיחה מחדש". בקשה שלא ענתה השאירה את המסך על "טוען" לנצח. עכשיו אחרי
      // ACCESS_TIMEOUT_MS נשלחת בקשה חדשה פעם אחת, ואם גם היא לא עונה מגיעה ההודעה
      // הקיימת "תקלת תקשורת". **אינה נספרת ככניסה שנכשלה**: רק not_registered נספר.
      let d;
      try { d = await fetchAccessOnce(url); } catch (e1) { d = await fetchAccessOnce(url); }
      if (d.allowed) {
        try { localStorage.setItem("myprime_access_email", em); if (nm) localStorage.setItem("myprime_access_name", nm); } catch (e) {}
        if (d.startDate) { setGateStartDate(d.startDate); try { localStorage.setItem("myprime_start_date", d.startDate); } catch (e) {} }
        // Her phone, read from the registration sheet by the gate. Kept only so a note she
        // leaves can be answered; it is her own number, it never leaves her device except
        // with a note she chose to send, and nothing else in the app reads it.
        try { if (d.phone) localStorage.setItem("myprime_phone", String(d.phone)); } catch (e) {}
        // The מיי פריים Glow bonus lessons, marked per woman in the registration sheet.
        // Rewritten on every load, so adding or removing her in the sheet takes effect on
        // her next entry with nothing to install.
        try { localStorage.setItem("myprime_glow", d.glow ? "1" : "0"); } catch (e) {}
        setGlowFull(!!d.glowFull);
        try { localStorage.setItem("myprime_glow_full", d.glowFull ? "1" : "0"); } catch (e) {}
        setGlowSoon(!!d.glowSoon);
        try { localStorage.setItem("myprime_glow_soon", d.glowSoon ? "1" : "0"); } catch (e) {}
        setGlowSoonSolo(!!d.glowSoonSolo);
        try { localStorage.setItem("myprime_glow_soon_solo", d.glowSoonSolo ? "1" : "0"); } catch (e) {}
        setGlow(!!d.glow);
        // איזה מוצר היא קנתה. "glow" הוא קורס האיפור שנמכר לבדו, בלי 360, והשער
        // מזהה אותו בכך שיש לה GLOW-FULL ואין לה תאריך התחלה. נכתב מחדש בכל
        // כניסה, ולכן קונת גלו שנרשמת ל-360 עוברת לתוכנית המלאה מעצמה, ואישה
        // של 360 שמסומן לה GLOW-FULL מקבלת את הקורס בתוך התוכנית. שני הכיוונים
        // בלי שום צעד ידני.
        setProduct(d.product === "glow" ? "glow" : "360");
        try { localStorage.setItem("myprime_product", d.product === "glow" ? "glow" : "360"); } catch (e) {}
        // המנוי החודשי, עד מתי. **נכתב מחדש בכל כניסה ונמחק כשאין**, ולכן מנוי שהסתיים
        // סוגר את הצילום אחרי יום 70 בכניסה הבאה. v8.10.
        try {
          if (d.sub && d.sub.until) localStorage.setItem("myprime_sub_until", String(d.sub.until));
          else localStorage.removeItem("myprime_sub_until");
          // v8.99: השורה "המנוי שלי" בפרופיל. נכתב מחדש בכל כניסה ונמחק כשאין.
          if (d.sub && d.sub.until) localStorage.setItem("myprime_sub_info", JSON.stringify({ until: String(d.sub.until), plan: d.sub.plan === "half" ? "half" : "monthly", next: String(d.sub.next || ""), cancelled: String(d.sub.cancelled || ""), declined: String(d.sub.declined || "") }));
          else localStorage.removeItem("myprime_sub_info");
        } catch (e) {}
        // סוף הגישה, שעד אליו צילום הארוחה פתוח. נכתב מחדש בכל כניסה ונמחק כשאין. v8.47.
        try {
          if (d.photoUntil) localStorage.setItem("myprime_photo_until", String(d.photoUntil));
          else localStorage.removeItem("myprime_photo_until");
        } catch (e) {}
        // Answers the office wrote to notes she left, that she has not read yet. They light
        // the dot on the notes bubble and sit at the top of it until she taps "תודה, הבנתי".
        setReplies(Array.isArray(d.replies) ? d.replies : []);
        // A freeze she has already come back from. Kept so her day strip can leave out the
        // days she was away, and still reach back to everything she really filled before
        // them. Nothing of hers is deleted, ever.
        try {
          if (d.freeze) localStorage.setItem("myprime_freeze", JSON.stringify(d.freeze));
          else localStorage.removeItem("myprime_freeze");
        } catch (e) {}
        setFreeze(d.freeze || null);
        try {
          if (d.ref && d.ref.code) localStorage.setItem("myprime_ref", JSON.stringify(d.ref));
          else localStorage.removeItem("myprime_ref");
        } catch (e) {}
        setRefInfo(d.ref && d.ref.code ? d.ref : null);
        try {
          if (d.cont && d.cont.end) localStorage.setItem("myprime_cont", JSON.stringify(d.cont));
          else localStorage.removeItem("myprime_cont");
        } catch (e) {}
        setCont(d.cont && d.cont.end ? d.cont : null);
        setGateCont(null);
        setGateReason(""); setGate("ok");
      } else {
        const rsn = d.reason || "not_registered";
        // Pushed out by a newer device. Not a refusal: she goes back to the form, and
        // typing her email signs her straight back in. Never the denied dead-end screen.
        if (rsn === "signed_out") {
          try { localStorage.removeItem("myprime_access_email"); } catch (e) {}
          setGateReason(""); setGateNotice("נכנסת לאפליקציה ממכשיר אחר. אפשר להיכנס כאן שוב עם המייל שלך 💜"); setGate("form");
          return;
        }
        if (rsn === "not_registered") setGateAttempts((n) => n + 1);
        setGateBack(rsn === "frozen" ? (d.back || "") : "");
        setGateCont(contFromGate({ ...d, reason: rsn }));
        setGateReason(rsn); setGate("denied");
      }
    } catch (e) { setGateMsg("תקלת תקשורת. נסי שוב."); setGate("form"); }
  };
  useEffect(() => {
    let em = "", nm = "";
    try { em = localStorage.getItem("myprime_access_email") || ""; nm = localStorage.getItem("myprime_access_name") || ""; } catch (e) {}
    if (nm) setGateName(nm);
    if (em) { setGateEmail(em); checkAccess(em, nm); } else { setGate("form"); }
  }, []);
  // **חסימה מיידית, v7.74.** רון: "אי אפשר לחסום לה מיידי בלי לחכות שהאפליקציה תיסגר
  // ותיפתח?" עד כאן הגישה נבדקה רק בטעינה, ולכן מבוטלת שהשאירה את האפליקציה פתוחה
  // המשיכה לעבוד ימים. עכשיו היא נבדקת שוב בכל חזרה לאפליקציה, **לכל היותר פעם ב-5
  // דקות**, החלטת רון.
  //
  // **חוסמים רק על סירוב מפורש של השער:** ביטול, הקפאה או חלון שנגמר. תקלת רשת, תקלה
  // בשער, או "נכנסת ממכשיר אחר" לעולם אינם מוציאים אותה באמצע, **ובלי ניתוק מכשיר**,
  // החלטת רון. והבדיקה שקטה: בלי "טוען" ובלי שום שינוי במסך כשהתשובה היא שהיא בפנים.
  useEffect(() => {
    if (gate !== "ok") return;
    let busy = false;
    const recheck = async () => {
      if (busy || document.visibilityState === "hidden") return;
      if (Date.now() - lastAccessRef.current < ACCESS_RECHECK_MS) return;
      let em = "";
      try { em = localStorage.getItem("myprime_access_email") || ""; } catch (e) {}
      if (!em) return;
      busy = true; lastAccessRef.current = Date.now();
      try {
        // אותה תקרת זמן, בלי ניסיון חוזר. בלעדיה בקשה תקועה השאירה את `busy` דלוק,
        // וכל בדיקה חוזרת אחריה דולגה עד הטעינה הבאה. v8.37.
        const d = await fetchAccessOnce(`${ACCESS_ENDPOINT}?email=${encodeURIComponent(em)}&device=${encodeURIComponent(getDeviceId())}${instParam()}`);
        // **v7.77: לא על תשובה שניתנה בלי סימוני המשרד** (`degraded`). בתקלה ב-Upstash
        // השער מחליט לפי הגיליון לבד, ואישה שהמשרד האריך לה הייתה יוצאת באמצע. בטעינה
        // הבאה, כשהתקלה עברה, היא נבדקת שוב כרגיל.
        if (d && d.allowed === false && !d.degraded && ACCESS_RECHECK_BLOCK.includes(d.reason)) {
          setGateBack(d.reason === "frozen" ? (d.back || "") : "");
          setGateCont(contFromGate(d));
          setGateReason(d.reason); setGate("denied");
        }
      } catch (e) { /* תקלה לעולם אינה מוציאה אותה */ }
      finally { busy = false; }
    };
    document.addEventListener("visibilitychange", recheck);
    window.addEventListener("focus", recheck);
    window.addEventListener("pageshow", recheck);
    return () => { document.removeEventListener("visibilitychange", recheck); window.removeEventListener("focus", recheck); window.removeEventListener("pageshow", recheck); };
  }, [gate]);
  // Keep the program start date aligned with the registration sheet for returning users.
  useEffect(() => {
    if (DEV) return; // in DEV the start date is simulated for testing - never cap it to the sheet date
    if (gate !== "ok" || !onboarded || !gateStartDate) return;
    if (profile.startDate === gateStartDate) return;
    // Moving the start date can jump her several days forward. Everything the
    // drip-fed tips would have shown on the way then fires at once, stacking
    // pop-ups on top of each other - so mark what is already behind her as seen
    // and offer the same material through the calm catch-up read instead.
    const dayNow = programDayNumber(gateStartDate, TODAY);
    const dayBefore = programDayNumber(profile.startDate, TODAY);
    const jumped = dayNow >= 3 && dayNow > dayBefore;
    // Moved back a week or more: the drip-fed tips should run again from scratch.
    const movedBack = dayNow < dayBefore - 7;
    // Only offer to clear if she actually has entries dated after today.
    const hasFuture = log.some((e) => e.date > TODAY)
      || Object.keys(stepsByDate).some((d) => d > TODAY && stepsByDate[d])
      || Object.keys(waterByDate).some((d) => d > TODAY && waterByDate[d]);
    if (movedBack && hasFuture && !profile.futureNoticeSeen) setFutureData(true);
    setProfile((p) => {
      const next = { ...p, startDate: gateStartDate };
      if (jumped) {
        next.tipsSeen = [...new Set([...(p.tipsSeen || []), ...TIPS.map((t) => t.key)])];
        if (p.catchup !== "done") next.catchup = "due";
      }
      if (movedBack) {
        const keys = new Set(TIPS.map((t) => t.key));
        next.tipsSeen = (p.tipsSeen || []).filter((k) => !keys.has(k));
        next.catchup = null;
      }
      return next;
    });
  }, [gate, onboarded, gateStartDate]);
  const submitGate = () => {
    // v8.68: תו נסתר שהודבק עם הכתובת (U+200F ודומיו) נמחק, וגם השדה מתעדכן לכתובת הנקייה.
    const e = gateEmail.replace(/[\u00AD\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g, "").trim().toLowerCase(); const n = gateName.trim();
    if (e !== gateEmail) setGateEmail(e);
    if (!n) { setGateMsg("נא להזין שם פרטי."); return; }
    if (!e || !e.includes("@")) { setGateMsg("נא להזין כתובת מייל תקינה."); return; }
    if (!gateAgree) { setGateMsg("יש לאשר את מדיניות הפרטיות כדי להמשיך."); return; }
    setGateNotice("");
    checkAccess(e, n, true); // she typed it: always let her in, push the oldest device out
  };
  const retryGate = () => { try { localStorage.removeItem("myprime_access_email"); localStorage.removeItem("myprime_start_date"); } catch (e) {} setGateEmail(""); setGateMsg(""); setGateReason(""); setGateStartDate(""); setGate("form"); };

  // המשקל האחרון שהיא דיווחה. זה מה שכל כלל הבטיחות קורא, ולא המשקל של הרישום.
  const curWeight = currentWeightOf(profile, weights);
  const lossStopped = !!profile.lossStopAt;
  // האם נקודת הפתיחה היא גם הדיווח האחרון. אם כן, עריכה שלה בפרופיל היא
  // המשקל הקובע; ואם לא, הדיווח שבדוח גובר עליה.
  const latestIsBase = !weights.length || weights[weights.length - 1].date === profile.startDate;
  // כשהיא בשמירה מטעמי בריאות, היעד הקלורי מחושב מהמשקל האמיתי שלה עכשיו. אחרת
  // התחזוקה נגזרת ממשקל שכבר אינו קיים, והיא גבוהה מדי. שאר הנשים לא מושפעות.
  // וחלבון לפי המשקל עכשיו אצל כולן, v8.33.
  const effProfile = effectiveProfile(profile, curWeight);
  const targets = useMemo(() => computeTargets(effProfile), [profile, curWeight, lossStopped]);
  const dailyTarget = profile.calorieOverride || targets.targetKcal;
  const programWeek = programWeekFor(profile.startDate, TODAY);
  // ===== App tour controller (day-3 guided "סיור באפליקציה") =====
  const introLock = programWeekFor(profile.startDate, TODAY) === 1 && programDayNumber(profile.startDate, TODAY) <= 2;
  // Signed up, but her programme starts on a later date - everything unlocks at midnight on day 1.
  const preStart = programDayNumber(profile.startDate, TODAY) < 1;
  // ── מסלולי ההמשך, v8.89 ──
  // מנוי פעיל: היא כבר ממשיכה, ואין לה מה לראות כאן.
  const contSubOn = (() => { try { const u = localStorage.getItem("myprime_sub_until") || ""; return !!u && today <= u; } catch (e) { return false; } })();
  // v9.14: חבילת חצי שנה אינה מתחדשת מעצמה, ולכן לקראת סופה מוצגת לה אותה הצעה, עם פתיחה
  // משלה. התאריך הוא סוף החבילה, מ-`myprime_sub_info` שהשער כותב. מנוי חודשי אינו כאן.
  const renewEnd = (() => { try { const o = JSON.parse(localStorage.getItem("myprime_sub_info") || "null"); return o && o.plan === "half" && /^\d{4}-\d{2}-\d{2}$/.test(String(o.until || "")) && today <= o.until ? o.until : ""; } catch (e) { return ""; } })();
  const offerEnd = renewEnd || (cont && cont.end && !contSubOn ? cont.end : "");
  const contLeft = offerEnd && !preStart ? contDaysLeft(offerEnd, today) : null;
  const contCardOn = contLeft !== null && contLeft >= 0 && contLeft <= CONT_CARD_DAYS;
  const contPay = { email: gateEmail, phone: gatePhone, first: (profile.name || gateName || "").trim().split(/\s+/)[0] || "" };
  // v9.08: מחושב רק כשאחד משני המסכים מוצג, ולא בכל ציור של האפליקציה.
  const contStatsNow = (contOpen || gateCont) ? contStats(checkins, log, profile.startDate, today, stepsByDate) : [];
  const contEnded = gateCont ? { email: gateEmail, name: profile.name || gateName, end: gateCont.end, stats: contStatsNow, pay: contPay, onPaid: () => checkAccess(gateEmail, gateName) } : null;
  const tourView = sheet === "caloriemenu" ? "caloriemenu" : sheet === "steps" ? "steps" : (modal && modal.kind && modal.kind !== "recipe") ? "addfood" : "day";
  const markTourSeen = () => setProfile((p) => (p.tipsSeen || []).includes("appTour") ? p : { ...p, tipsSeen: [...(p.tipsSeen || []), "appTour"] });
  const startTour = () => { markTourSeen(); setTour({ steps: buildTour(null, profile.hideRewards), i: 0 }); };
  const startStepsHelp = () => setTour({ steps: TOUR_STEPS_ONLY, i: 0 });
  const tourChoice = (yes) => {
    const cur = tour && tour.steps[tour.i];
    if (cur && cur.gate) {
      if (yes) setTour({ steps: buildTour(null, profile.hideRewards), i: 0 });
      else setTour({ steps: tourLastOnly(), i: 0 });
      return;
    }
    setTour({ steps: buildTour(yes ? "yes" : "no", profile.hideRewards), i: 1 });
  };
  const tourAdvance = () => {
    if (!tour) return;
    const ni = tour.i + 1;
    if (ni >= tour.steps.length) { setTour(null); markTourSeen(); setSheet(null); setModal(null); } else setTour({ ...tour, i: ni });
  };
  const tourEnd = () => {
    const steps = (tour && tour.steps.length > 1) ? tour.steps : buildTour("no", profile.hideRewards);
    setTour({ steps, i: steps.length - 1 });
  };
  const tourBack = () => { if (tour && tour.i > 0) setTour({ ...tour, i: tour.i - 1 }); };
  const tourEvent = (key) => {
    if (!tour) return;
    const cur = tour.steps[tour.i];
    if (!cur || !cur.tap || cur.event !== key) return;
    const ni = tour.i + 1;
    if (ni >= tour.steps.length) { setTour(null); markTourSeen(); } else setTour({ ...tour, i: ni });
  };
  // Demo-driven navigation: the tour opens each step's screen itself (so the user doesn't have to fill anything in).
  useEffect(() => {
    if (!tour) return;
    const cur = tour.steps[tour.i];
    if (!cur || !cur.open) return;
    if (cur.open === "caloriemenu") { if (modal) setModal(null); if (sheet !== "caloriemenu") setSheet("caloriemenu"); }
    else if (cur.open === "steps") { if (modal) setModal(null); if (sheet !== "steps") setSheet("steps"); }
    else if (cur.open === "addfood") { if (sheet) setSheet(null); if (!modal || modal.kind === "recipe") setModal({ kind: "food", preMeal: null, editEntry: null }); }
    else if (cur.open === "day") { if (sheet) setSheet(null); if (modal) setModal(null); }
  }, [tour]);
  useEffect(() => {
    if (gate !== "ok" || !onboarded || showIntro || tab !== "day" || tour) return;
    const pd = programDayNumber(profile.startDate, TODAY);
    const wk = programWeekFor(profile.startDate, TODAY);
    // The tour is no longer pushed automatically on day 3 - it interrupted whatever
    // she was doing. Instead the "סיור באפליקציה" button pulses until she taps it once.
    return;
  }, [gate, onboarded, showIntro, tab, tour, profile.tipsSeen, profile.startDate]);
  // ===== Daily 19:00 reminder (web push) =====
  const [notifyPrompt, setNotifyPrompt] = useState(false);
  // המסך המלא פעם אחת, מ-7 ימים לפני הסוף. בהשקה, מי שכבר בחלון מקבלת אותו בכניסה
  // הראשונה. רק כשאין שום חלון אחר פתוח, כדי שלא ייערמו זה על זה.
  useEffect(() => {
    if (gate !== "ok" || !onboarded || contLeft === null || contLeft < 0 || contLeft > CONT_SCREEN_DAYS) return;
    if (contOpen || sheet || modal || tour || showIntro || notifyPrompt || favPrompt || replyPop || lockMsg) return;
    // v9.08: גם בזיכרון, כי במכשיר שהאחסון בו חסום הסימון לא נשמר, והמסך היה קופץ שוב
    // בכל פעם שהיא סוגרת אותו.
    if (contShownRef.current === offerEnd) return;
    let seen = ""; try { seen = localStorage.getItem(CONT_SEEN_KEY) || ""; } catch (e) {}
    if (seen === offerEnd) return;
    contShownRef.current = offerEnd;
    try { localStorage.setItem(CONT_SEEN_KEY, offerEnd); } catch (e) {}
    contEv("open_auto", gateEmail);
    setContOpen(true);
  }, [gate, onboarded, contLeft, contOpen, sheet, modal, tour, showIntro, notifyPrompt, favPrompt, replyPop, lockMsg]);
  // v9.11: הקשה על התראת מסלולי ההמשך פותחת את מסך ההצעה, ולא רק את המסך הראשי. כשהאפליקציה
  // נפתחת מההתראה הכתובת נושאת `?offer=1`, וכשהיא כבר פתוחה ה-service worker שולח לה הודעה.
  const [offerAsk, setOfferAsk] = useState(() => { try { return new URLSearchParams(window.location.search).get("offer") === "1"; } catch (e) { return false; } });
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const on = (e) => { if (e.data && e.data.type === "notif-url" && String(e.data.url || "").includes("offer=1")) setOfferAsk(true); };
    navigator.serviceWorker.addEventListener("message", on);
    return () => navigator.serviceWorker.removeEventListener("message", on);
  }, []);
  useEffect(() => {
    if (!offerAsk || gate !== "ok" || !onboarded || contLeft === null || contLeft < 0) return;
    // ממתין לכל חלון אחר שכבר פתוח, כמו המסך שקופץ לבד (v9.08), ולא נערם מעליו.
    if (contOpen || sheet || modal || tour || showIntro || notifyPrompt || favPrompt || replyPop || lockMsg) return;
    setOfferAsk(false);
    try { const u = new URL(window.location.href); u.searchParams.delete("offer"); window.history.replaceState(window.history.state, "", u.pathname + u.search + u.hash); } catch (e) {}
    contShownRef.current = offerEnd;
    try { localStorage.setItem(CONT_SEEN_KEY, offerEnd); } catch (e) {}
    contEv("open_push", gateEmail);
    setContOpen(true);
  }, [offerAsk, gate, onboarded, contLeft, contOpen, sheet, modal, tour, showIntro, notifyPrompt, favPrompt, replyPop, lockMsg]);
  useEffect(() => {
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
  }, []);
  useEffect(() => {
    if (gate !== "ok" || !gateEmail) return;
    if ("Notification" in window && Notification.permission === "granted") enableDailyReminder(gateEmail).catch(() => {});
  }, [gate, gateEmail]);
  useEffect(() => {
    if (gate !== "ok" || !onboarded || showIntro || tour || tab !== "day") return;
    const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
    if (!supported || Notification.permission !== "default") return;
    if ((profile.tipsSeen || []).includes("notifyAsked")) return;
    const t = setTimeout(() => setNotifyPrompt(true), 1400);
    return () => clearTimeout(t);
  }, [gate, onboarded, showIntro, tour, tab, profile.tipsSeen]);
  const markNotifyAsked = () => setProfile((p) => (p.tipsSeen || []).includes("notifyAsked") ? p : { ...p, tipsSeen: [...(p.tipsSeen || []), "notifyAsked"] });
  const acceptNotify = async () => { setNotifyPrompt(false); markNotifyAsked(); await enableDailyReminder(gateEmail); };
  const dismissNotify = () => { setNotifyPrompt(false); markNotifyAsked(); };
  // המצב של החלוניות נקרא דרך ref, כי המאזין נרשם פעם אחת ואינו רואה ערכים
  // חדשים. אותו דפוס בדיוק של modalRef ו-tabRef שמעליו.
  const popupRef = useRef({});
  popupRef.current = { lockMsg, futureConfirm, futureData, favPrompt, notifyPrompt, replyPop, tour, contOpen };
  const dismissNotifyRef = useRef(null); dismissNotifyRef.current = dismissNotify;
  const tourBackRef = useRef(null); tourBackRef.current = tourBack;
  const tourEndRef = useRef(null); tourEndRef.current = tourEnd;
  const pushSentinel = () => { try { window.history.pushState({ mp: 1 }, ""); sentinelRef.current = true; } catch (e) {} };
  const sentinelRef = useRef(false);
  // **כל חלונית שחוסמת את המסך היא שכבה, ולא רק חלון ההוספה.** משתתפת דיווחה
  // ב-9 בספטמבר 2026 ש"כפתור back מעיף מהאפליקציה", ונמדד בדיוק: היא מוסיפה
  // מזון, קופצת השאלה "לשמור למועדפים?", **ולחיצה אחת על חזרה לא עושה כלום
  // והשנייה סוגרת את האפליקציה, כשהחלונית עדיין על המסך.** הסיבה: החלוניות
  // האלה חיות ברמת האפליקציה ולא היו ברשימה כאן, ולכן לא היה מה לסגור.
  const popupOpen = !!(lockMsg || futureConfirm || futureData || favPrompt || notifyPrompt || replyPop || tour || contOpen);
  useEffect(() => {
    const layered = popupOpen || !!(modal || sheet || recipeSel || tab !== "day");
    if (layered && !sentinelRef.current) {
      try { window.history.pushState({ mp: 1 }, ""); sentinelRef.current = true; } catch (e) {}
    }
  }, [popupOpen, modal, sheet, recipeSel, tab]);
  useEffect(() => {
    const onPop = () => {
      const wasOurs = sentinelRef.current;
      sentinelRef.current = false; // the browser just consumed it
      // Innermost first, one level per press, and each level does exactly what its own
      // on-screen back arrow does. Anything else and the press skips past a screen she is
      // still looking at.
      //
      // **החלוניות קודמות לכל השאר, כי הן מצוירות מעל הכל.** כל אחת עושה בדיוק
      // מה שכפתור הביטול שלה עושה, ולעולם לא את כפתור האישור: חזרה אינה
      // "תודה, הבנתי" ואינה "כן, שמרי".
      const P = popupRef.current;
      // v9.08: מסך מסלולי ההמשך מעל הכל. חזרה סוגרת אותו, כמו ה-✕ שלו.
      if (P.contOpen) { setContOpen(false); pushSentinel(); return; }
      if (P.lockMsg) { setLockMsg(null); pushSentinel(); return; }
      if (P.futureConfirm) { setFutureConfirm(false); pushSentinel(); return; }
      if (P.futureData) { setFutureData(false); pushSentinel(); return; }
      if (P.favPrompt) { setFavPrompt(null); setFavName(""); pushSentinel(); return; }
      if (P.notifyPrompt) { dismissNotifyRef.current(); pushSentinel(); return; }
      if (P.replyPop) { setReplyLater((arr) => (arr.includes(P.replyPop.id) ? arr : [...arr, P.replyPop.id])); pushSentinel(); return; }
      // בסיור, חזרה חוזרת שלב אחד אחורה. החלטת רון. בשלב הראשון אין לאן, ולכן
      // היא עושה בדיוק מה שכפתור הסיום שבמסך עושה, ולא נשארת לחיצה מתה.
      if (P.tour) { if (P.tour.i > 0) tourBackRef.current(); else tourEndRef.current(); pushSentinel(); return; }
      if (modalRef.current && addBackRef.current && addBackRef.current()) {
        // שכבה בתוך החלון נסגרה והחלון עצמו נשאר פתוח, כלומר שום מצב שלנו לא
        // השתנה והאפקט שלמעלה לא ירוץ. דוחפים כאן את הרשומה הבאה, אחרת הלחיצה
        // הבאה הייתה יוצאת מהאפליקציה.
        try { window.history.pushState({ mp: 1 }, ""); sentinelRef.current = true; } catch (e) {}
      }
      else if (modalRef.current) setModal(null);
      else if (sheetRef.current === "recommend" && recBackRef.current && recBackRef.current()) {
        // שכבה בתוך "מה כדאי לאכול" נסגרה והמסך עצמו נשאר פתוח, ולכן דוחפים כאן
        // את הרשומה הבאה, בדיוק כמו בחלון ההוספה ובמודול התוכן.
        try { window.history.pushState({ mp: 1 }, ""); sentinelRef.current = true; } catch (e) {}
      }
      else if (sheetRef.current === "content" && contentBackRef.current && contentBackRef.current()) {
        // A level inside the content module closed and the sheet itself is still open, so
        // no state of ours changed and the effect above will not run. Push the next entry
        // here, otherwise the following press would leave the app.
        try { window.history.pushState({ mp: 1 }, ""); sentinelRef.current = true; } catch (e) {}
      }
      else if (sheetRef.current) { setSheet(null); setGlowDirect(false); }
      else if (recipeSelRef.current) setRecipeSel(null);
      else if (tabRef.current !== "day") setTab("day");
      // **לחיצה שאין לה מה לסגור אינה נבלעת בשקט.** רשומה שנשארה בהיסטוריה אחרי
      // שחלון נסגר ב-✕ או מפני שהמזון נוסף הפכה את הלחיצה הראשונה ללחיצה מתה,
      // והשנייה סגרה את האפליקציה. עכשיו היא מועברת הלאה מיד, ולכן חזרה ביומן
      // סוגרת את האפליקציה בלחיצה אחת, כמו בכל אפליקציה אחרת.
      else if (wasOurs) { try { window.history.back(); } catch (e) {} }
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  const waterOpenToday = unlockedOn(profile.startDate, selectedDate, WATER_UNLOCK);
  const stepsOpenToday = unlockedOn(profile.startDate, selectedDate, STEPS_UNLOCK);
  // Step goal: she sets the baseline once, then accepts increases via a prominent banner (never silent).
  const stepAction = pendingStepAction(profile, programWeek, goalAckWeek);
  const confirmBaseline = (val) => { setProfile((p) => ({ ...p, stepBaseline: val, stepGoal: val + stepGoalCumOffset(programWeek) })); setGoalAckWeek(highestBumpAtOrBelow(programWeek)); setSheet(null); };
  const confirmIncrease = (week, val) => { setProfile((p) => ({ ...p, stepGoal: val })); setGoalAckWeek(week); setSheet(null); };
  const recDayLog = log.filter((e) => e.date === selectedDate);
  const recRemainingKcal = (dailyTarget + activityLog.filter((a) => a.date === selectedDate).reduce((s, a) => s + (a.kcal || 0), 0)) - recDayLog.reduce((s, e) => s + (e.kcal || 0), 0);
  const recRemainingProtein = Math.max(0, targets.protein - recDayLog.reduce((s, e) => s + (e.p || 0), 0));
  const recMealsHad = recDayLog.map((e) => e.name).join(", ");

  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ onboarded, profile, log, weights, activityLog, waterByDate, stepsByDate, favorites, recents, checkins, goalAckWeek })); } catch (e) {}
  }, [onboarded, profile, log, weights, activityLog, waterByDate, stepsByDate, favorites, recents, checkins, goalAckWeek]);

  // New device: if there is no local data yet but a cloud backup exists for this email, offer restore.
  //
  // **הכלל היה `saved` לבדו עד v7.19, וזה מה שנשבר אצל אילה נחום.** התנאי שאל
  // "האם יש משהו שמור על המכשיר", **והשמירה שלוש שורות מעל כותבת משהו בכל פתיחה
  // ובלי שום תנאי**, גם למי שרק ראתה את מסך הכניסה וסגרה. כלומר די בפתיחה אחת
  // שנקטעה כדי שהתשובה תהיה "כן" לנצח, **ומאותו רגע הצעת השחזור לא רצה לעולם
  // ולא הייתה שום דרך אחרת להגיע אליה.** נמדד בדפדפן: אותה אישה עם אותו גיבוי
  // מקבלת מסך שחזור על הקשר נקי, ולא מקבלת דבר אחרי פתיחה מוקדמת אחת.
  //
  // השאלה הנכונה היא "האם יש לה נתונים שסיימה בהם הרשמה", ולא "האם יש קובץ".
  //
  // התפוגה: הבדיקה מתחילה בטעינה, ומסך הפתיחה מכסה אותה שתי שניות בכל מקרה
  // (`showSplash`), ולכן ברוב המוחלט של הפעמים אף אישה לא רואה "טוען..." בכלל.
  // **`saved` אינו נבדק כאן, וזה מכוון.** הוא נקרא מהמכשיר פעם אחת בטעינה ואינו
  // מתעדכן, ולכן אחרי "מחיקת כל הנתונים והתחלה מחדש", שרצה בלי לרענן את המסך,
  // הוא עדיין מחזיק את הנתונים הישנים ואומר שהיא סיימה הרשמה. **רון נתקל בזה
  // בדיוק במסלול הזה ב-17 בספטמבר 2026 וקיבל מסך הרשמה במקום מסך שחזור.**
  // `onboarded` הוא המצב החי, והוא נגזר מ-`saved` בטעינה ממילא, ולכן הוא לבדו
  // גם מספיק וגם נכון בכל רגע.
  useEffect(() => {
    if (gate !== "ok" || onboarded) return;
    if (bkRestore !== "idle") return;
    const email = (gateEmail || "").trim().toLowerCase();
    if (!email || !bkSubtle) { setBkRestore("none"); return; }
    setBkRestore("checking");
    // "none" פירושו שהשרת ענה ואין לה גיבוי, ו"unknown" שלא הצלחנו לברר. **רק
    // השני מצדיק לשאול אותה משהו במסך ההרשמה.**
    (async () => { const r = await bkFetch(email, BK_WAIT_MS); setBkRestore(r && r.exists ? "offer" : r && r.failed ? "unknown" : "none"); })();
  }, [gate, onboarded, saved, gateEmail, bkRestore]);

  // v7.75: מבקשים מהדפדפן אחסון קבוע, כדי שכרום לא ימחק את הנתונים של האפליקציה
  // כשהמכשיר דחוק במקום. באנדרואיד זה מוענק בשקט לאפליקציה מותקנת, בלי שום חלונית.
  // בפיירפוקס זו חלונית הרשאה, ולכן שם לא מבקשים. כל תקלה נבלעת, ואין קופי.
  useEffect(() => {
    try {
      if (/Firefox|FxiOS/i.test(navigator.userAgent || "")) return;
      const st = navigator.storage;
      if (!st || typeof st.persist !== "function") return;
      Promise.resolve(typeof st.persisted === "function" ? st.persisted() : false)
        .then((on) => (on ? on : st.persist()))
        .catch(() => {});
    } catch (e) {}
  }, []);

  // Auto-backup: debounced after EVERY change, plus a flush when the app is
  // hidden/closed. (Was once-a-day and early, so anything logged later in the
  // day was never backed up - if storage was then evicted/restored, it was lost.)
  // Uploads only when the content actually changed since the last upload.
  const bkSentRef = useRef("");
  useEffect(() => {
    if (gate !== "ok" || !onboarded) return;
    if (!(profile.backup && profile.backup.enabled)) return;
    const code = bkGetCode();
    const email = ((profile.backup && profile.backup.email) || gateEmail || "").trim().toLowerCase();
    if (!code || !email || !bkSubtle) return;
    const flush = async () => {
      try {
        const plaintext = bkPack();
        if (!plaintext || plaintext === bkSentRef.current) return;
        // המייל יוצא כאן רק כשקוד חדש נקבע ברישום וטרם נשלח עליו כלום. בכל
        // גיבוי אחר, וזה הרוב המוחלט, נשלח טקסט מוצפן בלבד ושום מפתח.
        const notify = bkNotifyPending();
        const ok = await bkUpload(email, code, plaintext, notify);
        if (ok) { bkSentRef.current = plaintext; if (notify) bkSetNotifyPending(false); try { localStorage.setItem(BK_LAST_KEY, today); } catch (e) {} }
      } catch (e) {}
    };
    const t = setTimeout(flush, 12000); // debounce: each change resets the timer
    const onHide = () => { if (document.visibilityState === "hidden") flush(); };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", flush);
    return () => { clearTimeout(t); document.removeEventListener("visibilitychange", onHide); window.removeEventListener("pagehide", flush); };
  }, [gate, onboarded, profile, log, checkins, stepsByDate, waterByDate, weights, today, gateEmail]);

  // Every woman gets the encrypted backup, without having to do anything: the code is
  // generated here, kept only on her device, and shown to her in the profile. The server
  // still stores ciphertext only, so this changes nothing about what anyone can see.
  // Runs only after onboarding, i.e. AFTER the restore offer above was already shown and
  // passed on, so an existing cloud blob at this point is one she cannot open anyway.
  const bkAutoRef = useRef(false);
  useEffect(() => {
    if (gate !== "ok" || !onboarded) return;
    if (profile.backup && profile.backup.enabled) return;
    if (!bkSubtle || bkAutoRef.current) return;
    const email = ((profile.backup && profile.backup.email) || gateEmail || "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return;
    bkAutoRef.current = true;
    (async () => {
      // קוד חדש נולד כאן. **זה הרגע היחיד שבו אפשר לשלוח לה אותו**, ולכן המייל
      // יוצא בדיוק כאן ולא בגיבוי הרגיל שרץ אחריו. אם כבר היה לה קוד, אין מה לשלוח.
      const had = bkGetCode();
      const code = had || bkMakeCode();
      try {
        const ok = await bkUpload(email, code, bkPack() || "", !had);
        if (!ok) { bkAutoRef.current = false; return; } // silent: retries on the next load
        bkSetCode(code);
        setProfile((p) => ({ ...p, backup: { enabled: true, email, auto: true } }));
        try { localStorage.setItem(BK_LAST_KEY, today); } catch (e) {}
      } catch (e) { bkAutoRef.current = false; }
    })();
  }, [gate, onboarded, profile.backup, gateEmail, today]);

  const doRestore = async (code) => {
    const email = (gateEmail || "").trim().toLowerCase();
    if (!code.trim()) return { ok: false, msg: "יש להזין קוד." };
    setBkBusy(true);
    try {
      const r = await bkFetch(email);
      if (!r || !r.exists) { setBkBusy(false); return { ok: false, msg: "לא נמצא גיבוי לאימייל הזה." }; }
      const plaintext = await bkDecrypt(code, r.blob);
      JSON.parse(plaintext); // sanity
      localStorage.setItem(STORAGE_KEY, bkUnpack(plaintext));
      bkSetCode(code);
      try { localStorage.setItem(BK_LAST_KEY, today); } catch (e) {}
      window.location.reload();
      return { ok: true };
    } catch (e) { setBkBusy(false); return { ok: false, msg: "קוד שגוי, נסי שוב." }; }
  };
  const backupNow = async () => {
    const code = bkGetCode();
    const email = ((profile.backup && profile.backup.email) || gateEmail || "").trim().toLowerCase();
    if (!code || !email || !bkSubtle) return { ok: false, msg: "הגיבוי אינו פעיל." };
    setBkBusy(true);
    try {
      const ok = await bkUpload(email, code, bkPack() || "");
      setBkBusy(false);
      if (ok) { try { localStorage.setItem(BK_LAST_KEY, today); } catch (e) {} return { ok: true, msg: "גובה בהצלחה." }; }
      return { ok: false, msg: "הגיבוי נכשל, נסי שוב." };
    } catch (e) { setBkBusy(false); return { ok: false, msg: "הגיבוי נכשל, נסי שוב." }; }
  };
  const enableBackup = async (email, code) => {
    const em = (email || "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) return { ok: false, msg: "אימייל לא תקין." };
    if (code.trim().length < 4) return { ok: false, msg: "קוד קצר מדי." };
    if (!bkSubtle) return { ok: false, msg: "הדפדפן אינו תומך בהצפנה." };
    bkSetCode(code);
    setBkBusy(true);
    try {
      // גם כאן הקוד נולד, ולכן גם כאן יוצא המייל. זה המסלול שבו היא בוחרת קוד
      // בעצמה, ברישום או ממסך הגיבוי, והוא נשכח בפעם הראשונה. **הכלל הוא שהמייל
      // יוצא בכל רגע שבו נקבע קוד חדש, ואין לזה שלושה מסלולים אלא שלוש נקודות
      // של אותו רגע אחד.**
      const ok = await bkUpload(em, code, bkPack() || "", true);
      setBkBusy(false);
      if (!ok) { bkSetCode(""); return { ok: false, msg: "ההפעלה נכשלה, נסי שוב." }; }
      setProfile((p) => ({ ...p, backup: { enabled: true, email: em } }));
      try { localStorage.setItem(BK_LAST_KEY, today); } catch (e) {}
      return { ok: true, msg: "הגיבוי המוצפן הופעל." };
    } catch (e) { setBkBusy(false); bkSetCode(""); return { ok: false, msg: "ההפעלה נכשלה, נסי שוב." }; }
  };
  const resetBackupCode = async (newCode) => {
    if (newCode.trim().length < 4) return { ok: false, msg: "קוד קצר מדי." };
    const email = ((profile.backup && profile.backup.email) || gateEmail || "").trim().toLowerCase();
    if (!email || !bkSubtle) return { ok: false, msg: "הגיבוי אינו פעיל." };
    setBkBusy(true);
    try {
      const ok = await bkUpload(email, newCode, bkPack() || "", true);
      setBkBusy(false);
      if (!ok) return { ok: false, msg: "האיפוס נכשל, נסי שוב." };
      bkSetCode(newCode);
      try { localStorage.setItem(BK_LAST_KEY, today); } catch (e) {}
      return { ok: true, msg: "הקוד עודכן והנתונים גובו מחדש." };
    } catch (e) { setBkBusy(false); return { ok: false, msg: "האיפוס נכשל, נסי שוב." }; }
  };

  // **הרגע היחיד שבו גיבוי קיים יכול להידרס, ולכן ההגנה יושבת עליו ולא על השאלה
  // איך היא הגיעה לכאן.** עד השורה הזאת שום דבר לא נכתב החוצה: הגיבוי האוטומטי
  // מותנה ב-`onboarded`, שנקבע כאן. מרגע שהוא נקבע, מה שיש לה בענן נמחק ומוחלף
  // בנתונים הריקים של ההרשמה החדשה, **ואין היסטוריה להחזיר ממנה** (`api/backup.js`
  // שומר מקום אחד לאישה ודורס אותו).
  //
  // לכן: בדיקה אחרונה מולנו לפני שנוגעים במשהו. יש לה גיבוי, היא מקבלת את מסך
  // השחזור במקום להמשיך, **ואם היא בכל זאת רוצה להתחיל מאפס יש שם כפתור.**
  // "דילגה" נשמר כדי שלא נשאל אותה פעמיים על אותה החלטה.
  //
  // **ונכשל לצד הפתוח:** אין מייל, אין הצפנה, השרת לא ענה תוך חמש שניות או שאין
  // גיבוי, והיא ממשיכה בדיוק כמו היום. תקלה אצלנו לא עוצרת נרשמת חדשה.
  const pendingFinish = useRef(null);
  const finishOnboarding = async (p, bk) => {
    const bkEmail = (gateEmail || "").trim().toLowerCase();
    if (bkEmail && bkSubtle && bkRestore !== "skipped") {
      setBkRestore("checking"); setBkFinishWait(true);
      const r = await bkFetch(bkEmail, BK_WAIT_MS);
      setBkFinishWait(false);
      if (r && r.exists) { pendingFinish.current = { p, bk }; setBkRestore("offer"); return; }
      setBkRestore("none");
    }
    applyOnboarding(p, bk);
  };
  // מי שבחרה להתחיל מאפס. **החלטה אחת ולא שתיים:** הסימון "דילגה" מונע מהבדיקה
  // בסיום ההרשמה לעצור אותה שוב על אותו גיבוי שהיא כבר ויתרה עליו במודע.
  const skipRestore = () => {
    const pend = pendingFinish.current;
    pendingFinish.current = null;
    setBkRestore("skipped");
    if (pend) applyOnboarding(pend.p, pend.bk);
  };
  const applyOnboarding = (p, bk) => {
    const backup = { enabled: !!(bk && bk.enabled), email: (bk && bk.email) || (gateEmail || "").trim().toLowerCase() };
    if (bk && bk.enabled && bk.code) { bkSetCode(bk.code); bkSetNotifyPending(true); try { localStorage.removeItem(BK_LAST_KEY); } catch (e) {} }
    // Late joiner: her first login is already past day 2, so the drip-fed tips would all
    // fire at once. Mark them seen and offer the same material as one calm catch-up read.
    const day1 = programDayNumber(p.startDate, TODAY);
    const late = day1 >= 3;
    const seen = late ? [...new Set([...(p.tipsSeen || []), ...TIPS.map((t) => t.key)])] : (p.tipsSeen || []);
    setProfile({ ...p, calorieOverride: null, name: gateName || p.name || "", backup, tipsSeen: seen, catchup: late ? "due" : null });
    setWeights(initWeights(p.weightKg, p.startDate)); setOnboarded(true);
  };
  const openAdd = (kind, preMeal) => { setSheet(null); setModal({ kind, preMeal: preMeal || null, editEntry: null }); };
  const editEntry = (e) => setModal(e.unit === "serving" ? { kind: "recipe", recipe: null, editEntry: e } : { kind: "food", preMeal: null, editEntry: e });
  const deleteEntry = (id, type) => { if (type === "activity") setActivityLog((l) => l.filter((a) => a.id !== id)); else setLog((l) => l.filter((e) => e.id !== id)); };
  const deleteFavorite = (id) => setFavorites((fs) => fs.filter((x) => x.id !== id));
  const deleteRecent = (id) => setRecents((rs) => rs.filter((x) => x.id !== id));
  // הכינוי חל על מה שהיא הרגע הוסיפה, **בכל שלושת המקומות שאליהם הוא נכנס**:
  // המועדף, השורה ביומן, והרשימה של האחרונים. רון, 3 בספטמבר 2026: "לא מבין למה
  // לא לרשום גם ביומן". שם אחד לדבר אחד, אחרת היא נותנת שם ורואה שם אחר.
  //
  // **המאגר המשותף אינו נוגע בזה**, כי הוא כבר נכתב עם השם המקורי לפני שהחלונית
  // בכלל נפתחה. הכינוי הוא שלה ולא של המוצר.
  const saveFavorite = () => {
    if (!favPrompt) { setFavName(""); return; }
    const orig = favPrompt.name;
    const name = favName.trim().slice(0, 60) || orig;
    const fav = { ...favPrompt, name, id: "fav_" + name, entryId: undefined };
    setFavorites((fs) => [fav, ...fs.filter((x) => x.name !== name)]);
    if (name !== orig) {
      if (favPrompt.entryId) setLog((l) => l.map((e) => (e.id === favPrompt.entryId ? { ...e, name } : e)));
      setRecents((rs) => rs.map((r) => (r.name === orig ? { ...r, name, id: "fav_" + name } : r)));
    }
    setFavPrompt(null); setFavName("");
  };
  const commit = (payload, keepOpen) => {
    const date = modal?.editEntry ? modal.editEntry.date : selectedDate;
    if (modal?.editEntry) setLog((l) => l.map((e) => e.id === modal.editEntry.id ? { ...e, ...payload, date } : e));
    else {
      const items = Array.isArray(payload) ? payload : [payload];
      // השורות נבנות כאן ולא בתוך העדכון עצמו, כדי שנחזיק את המזהה של מה שהיא
      // הרגע הוסיפה. בלעדיו אי אפשר לתת לזה כינוי אחרי כן.
      const stamp = Date.now();
      const rows = items.map((p, i) => ({ id: p._entryId || ("n" + stamp + i), date, ...p, _entryId: undefined }));
      setLog((l) => [...l, ...rows]);
      // Recently used list (auto, capped). Favorites are chosen by the user, not auto-filled.
      setRecents((rs) => {
        let next = rs.slice();
        items.forEach((p) => { const e = foodEntryFromPayload(p); if (!e) return; next = next.filter((x) => x.name !== e.name); next.unshift(e); });
        return next.slice(0, 40);
      });
      items.forEach((p) => catalogAdd(p)); // grow the shared catalog (manual entries are skipped inside)
      // After a regular add (not a quick-add from the list), offer to save a single new
      // item to favorites - only if it is not already a favorite.
      if (!keepOpen) {
        const cands = items.map((p, i) => ({ fav: foodEntryFromPayload(p), row: rows[i] }))
          .filter((x) => x.fav)
          .filter((x) => !favorites.some((f) => f.name === x.fav.name));
        if (cands.length === 1) {
          setFavPrompt({ ...cands[0].fav, entryId: cands[0].row.id });
          setFavName(cands[0].fav.name);
        }
      }
    }
    if (!keepOpen) setModal(null);
  };
  const addRecipe = (r) => setModal({ kind: "recipe", recipe: r, editEntry: null });
  const saveRecipe = (payload, editId) => {
    if (editId) setLog((l) => l.map((x) => x.id === editId ? { ...x, ...payload } : x));
    else setLog((l) => [...l, { id: "n" + Date.now(), date: selectedDate, ...payload }]);
    setModal(null);
  };
  const addActivity = (a) => { setActivityLog((l) => [...l, { id: "a" + Date.now(), date: selectedDate, name: a.name, kcal: Math.round(a.kcal), strength: !!a.strength }]); setSheet(null); };
  const setWaterForDate = (date, n) => setWaterByDate((w) => ({ ...w, [date]: Math.max(0, n) }));
  const setStepsForDate = (date, n) => setStepsByDate((s) => ({ ...s, [date]: Math.max(0, Math.round(n || 0)) }));
  const setCheckinValue = (date, taskId, value) => setCheckins((c) => { const day = { ...(c[date] || {}) }; if (value === null || value === undefined || value === "") delete day[taskId]; else day[taskId] = value; return { ...c, [date]: day }; });
  useEffect(() => {
    const cupMl = profile.cupMl || DEFAULT_CUP_ML;
    const total = programDayNumber(profile.startDate, today);
    let changed = false, celebrate = false;
    const next = { ...checkins };
    for (let n = 1; n <= total; n++) {
      const d = addDays(profile.startDate, n - 1);
      if (dayComplete(profile.startDate, d, profile.keepShabbat, checkins, stepsByDate, waterByDate, log, targets, cupMl, activityLog) && !(checkins[d] && checkins[d]._done)) {
        next[d] = { ...(next[d] || {}), _done: true }; changed = true;
        // Only today gets the confetti. A day closed after the fact - a late fill, or the
        // make-up of yesterday's strength workout - still earns its medal, quietly.
        if (d === today) celebrate = true;
      }
    }
    if (changed) setCheckins(next);
    let tcount = 0, gcount = 0, maxW = 0, maxLevel = null;
    for (let w = 1; w <= 10; w++) { const lv = weekTrophyLevel(next, profile.startDate, w, today); if (lv) { tcount++; if (lv === "gold") gcount++; maxW = w; maxLevel = lv; } }
    if (!celebRef.current.mounted) { celebRef.current = { mounted: true, trophies: tcount, golds: gcount }; return; }
    const newTrophy = tcount > celebRef.current.trophies || gcount > (celebRef.current.golds || 0);
    if (newTrophy) { celebRef.current.trophies = tcount; celebRef.current.golds = gcount; }
    if (!profile.hideRewards) {
      if (newTrophy) { setCheerTrophyWeek(maxW); setCheerTrophyLevel(maxLevel); setSheet("trophyCheer"); }
      else if (celebrate) {
        // **חברה מביאה חברה: פעם אחת, מהמדליה החמישית.** החלטת רון. נקבע כאן, ברגע שהמסך
        // נפתח, ולא בציור, כדי שהסימון "כבר הוצג" לא יעלים את הכרטיס מתחת לאצבע. v8.39.
        let offer = "";
        try {
          const medals = Object.values(next).filter((x) => x && x._done).length;
          if (refInfo && refInfo.code && medals >= 5 && !localStorage.getItem(REF_OFFER_SEEN_KEY)) {
            offer = refInfo.code;
            localStorage.setItem(REF_OFFER_SEEN_KEY, "1");
            usageBump("ref_shown"); usageRefShown(today);
          }
        } catch (e) { offer = ""; }
        setRefOfferNow(offer);
        setSheet("checkinCheer");
      }
    }
  }, [checkins, log, stepsByDate, waterByDate, activityLog, targets, profile.startDate, profile.keepShabbat, profile.hideRewards, today]);
  // Intermittent-fasting intro bubble: once, on the day screen, from week 8 day 4 (Wednesday) onward.
  useEffect(() => {
    if (!onboarded || showIntro || tab !== "day") return;
    if (sheet || modal) return;
    if (profile.fasting) return; // already opted in (e.g. via the profile toggle)
    if ((profile.tipsSeen || []).includes("fastingintro")) return;
    const wd = dowOf(today); // 0=Sat, 1=Sun .. 6=Fri
    const eligible = (programWeek === 8 && wd >= 4) || programWeek > 8;
    if (eligible) setSheet("fastingIntro");
  }, [programWeek, today, tab, sheet, modal, onboarded, showIntro, profile.fasting, profile.tipsSeen]);
  const addWaterGlass = () => { setWaterForDate(selectedDate, (waterByDate[selectedDate] || 0) + 1); setSheet(null); };
  const setWeightForDate = (date, kg) => {
    usageBump("weighIn");   // שהזינה משקל, ולעולם לא כמה
    const next = [...weights.filter((x) => x.date !== date), { date, kg }].sort((a, b) => a.date < b.date ? -1 : 1);
    setWeights(next);
    // הבדיקה היא על המשקל העדכני ביותר ולא על מה שהיא הקלידה עכשיו, כדי שמילוי
    // לאחור של יום ישן לא יעביר אותה לשמירה על סמך מספר שכבר אינו נכון.
    const cur = next[next.length - 1].kg;
    if (!profile.lossStopAt && profile.weeklyRateG !== 0 && noLossRoom(cur, profile.heightCm)) {
      // resumeOfferAt מתאפס כאן, כדי שעלייה חוזרת בעתיד תציג את ההצעה שוב.
      setProfile((pr) => dropLowOverride({ ...pr, weeklyRateG: 0, goalWeightKg: cur, lossStopAt: date, lossStopEver: true, resumeOfferAt: null }, cur));
      setSheet("lossStop");
      return;
    }
    // והכיוון ההפוך. **בלי זה היא עולה חזרה מעל הקו ולא יודעת שנפתחה לה הדרך**,
    // כי הכרטיס יושב בפרופיל והיא מזינה משקל בדוח. מוצג פעם אחת לכל עלייה.
    if (profile.lossStopAt && !profile.resumeOfferAt && canResumeLoss(cur, profile.heightCm)) {
      setProfile((pr) => ({ ...pr, resumeOfferAt: date }));
      setSheet("resumeOffer");
      return;
    }
    // התקרה של v6.01 הפסיקה להציע 500 למי שקרובה לקו, אבל מי שכבר בחרה 500 המשיכה
    // לקבל את הגירעון המלא, כלומר הרשימה בפרופיל אמרה דבר אחד והיעד הקלורי אמר אחר.
    // רון, 28 באוגוסט 2026: "אין לי בעיה שתהיה ב-250 בלבד." המספר שעל המסך שלה זז
    // בכ-275 קלוריות, ולכן זה לעולם לא קורה בשקט.
    const capped = rateCapFor(profile, cur);
    if (capped != null) {
      setProfile((pr) => dropLowOverride({ ...pr, weeklyRateG: capped }, cur));
      setSheet("rateCap");
      return;
    }
    // ירידה מהירה מדי. לא חוסמת כלום, ולא חוזרת יותר מפעם בשלושה שבועות: התרעה
    // שחוזרת כל יום מלמדת אותה להפסיק לשקול את עצמה, וזו התוצאה הגרועה מכולן.
    const recent = profile.fastLossAt && profile.fastLossAt > addDays(TODAY, -FAST_LOSS_DAYS);
    if (!recent && fastLossPct(next, TODAY) >= FAST_LOSS_PCT) {
      setProfile((pr) => ({ ...pr, fastLossAt: TODAY }));
      setSheet("fastLoss");
      return;
    }
    setSheet(null);
  };
  // החזרה לירידה היא לחיצה שלה ולעולם לא חישוב שלנו, ולכן אין יו-יו: בלי הלחיצה
  // שום דבר לא זז. המעבר לשמירה הוא היחיד שקורה לבד, כי שם אנחנו מגינים עליה.
  // היא קראה ואישרה. **נשמר על המכשיר שלה בלבד ואינו עוזב אותו.** רון ביקש
  // תגית במסך הניהול, נשאלה שאלת הפרטיות, והוא ויתר עליה: מי שרואה תגית כזאת
  // יודע שה-BMI שלה מתחת ל-20, וזו עובדה בריאותית שמסכי ההסכמה אינם מכסים.
  const ackLossStop = () => {
    setSheet(null);
    setProfile((pr) => ({ ...pr, lossAckAt: TODAY }));
  };
  // נקודת הפתיחה בלבד. כל דיווח שהיא עשתה מאז נשאר במקומו.
  const setBaseWeight = (kg) => setWeights((w) => {
    const start = profile.startDate;
    const rest = (w || []).filter((x) => x.date !== start);
    return [...rest, { date: start, kg: Math.round(kg * 10) / 10 }].sort((a, b) => a.date < b.date ? -1 : 1);
  });
  const resumeLoss = () => setProfile((pr) => ({ ...pr, lossStopAt: null, resumeOfferAt: null, weeklyRateG: 250, goalWeightKg: Math.max(minHealthyKg(pr.heightCm), curWeight - 0.5) }));
  const reportAddWeight = () => setSheet("weight");
  const setCalorieGoal = (kcal) => { setProfile((p) => ({ ...p, calorieOverride: kcal })); setSheet(null); };
  const devAnchorDay1 = () => {
    const sun = sundayOf(TODAY);
    try {
      const blob = { onboarded: true, profile: { ...profile, startDate: sun, tipsSeen: [], stepBaseline: null, stepGoal: null, calorieOverride: null }, log: [], weights: initWeights(profile.weightKg, sun), activityLog: [], waterByDate: {}, stepsByDate: {}, favorites, checkins: {}, goalAckWeek: 0 };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(blob));
      localStorage.setItem("myprime_dev_today", sun);
    } catch (e) {}
    window.location.reload();
  };
  const logoutDevice = async () => {
    const em = (gateEmail || (() => { try { return localStorage.getItem("myprime_access_email") || ""; } catch (e) { return ""; } })()).trim().toLowerCase();
    try { if (em) await fetch(`${ACCESS_ENDPOINT}?email=${encodeURIComponent(em)}&device=${encodeURIComponent(getDeviceId())}&logout=1`); } catch (e) {}
    try { localStorage.removeItem("myprime_access_email"); localStorage.removeItem("myprime_start_date"); } catch (e) {}
    setGate("form"); setGateEmail(""); setGateName(""); setGateReason(""); setGateMsg(""); setGateStartDate(""); setGateAttempts(0); setGateAgree(false); setSheet(null);
  };
  const resetDemo = () => {
    try { localStorage.removeItem(STORAGE_KEY); } catch (e) {}
    try { localStorage.removeItem("myprime_access_email"); } catch (e) {}
    try { localStorage.removeItem("myprime_start_date"); } catch (e) {}
    setGate("form"); setGateEmail(""); setGateName(""); setGateReason(""); setGateMsg(""); setGateStartDate(""); setGateAttempts(0);
    setOnboarded(false); setShowIntro(true); setTab("day"); setModal(null); setSheet(null);
    setLog([]); setWaterByDate({}); setStepsByDate({}); setActivityLog([]); setWeights(initWeights(DEFAULT_PROFILE.weightKg, DEFAULT_PROFILE.startDate)); setSelectedDate(TODAY);
    setCheckins({});
    setProfile(DEFAULT_PROFILE);
    // **בלי האיפוס הזה הבדיקה לא תרוץ שוב באותה טעינה.** היא רצה פעם אחת ומסמנת
    // את עצמה, ומחיקה שאינה מרעננת את המסך משאירה את הסימון הישן. מי שמוחקת
    // ומתחילה מחדש חייבת לקבל את ההצעה כאילו נכנסה עכשיו.
    pendingFinish.current = null;
    setBkRestore("idle");
    setBkFinishWait(false);
  };
  const onPickEntry = (id) => {
    if (id === "food") { openAdd("food", null); tourEvent("pickfood"); }
    else if (id === "ai") openAdd("ai", null);
    else if (id === "activity") setSheet("activity");
    else if (id === "recommend") setSheet("recommend");
    else if (id === "steps") setSheet("steps");
    else if (id === "water") addWaterGlass();
    else if (id === "weight") setSheet("weight");
    else if (id === "calorie") setSheet("calorie");
  };

  const sweetsOpen = unlockedOn(profile.startDate, TODAY, SWEETS_UNLOCK);

  // Keyboard-aware viewport. On Android, Chrome by default only PANS the visual
  // viewport when the keyboard opens (the page keeps its full height), so our
  // bottom-anchored sheets end up behind the keyboard and the browser drags the
  // whole page up - sticky headers included. Two complementary fixes:
  // 1) Ask the browser to RESIZE the layout instead (interactive-widget=
  //    resizes-content, Chrome 108+). The frame then shrinks above the keyboard.
  // 2) Fallback for browsers that ignore it: track visualViewport and cap the
  //    frame height via the --vvh CSS variable (used by .phone-frame).
  useEffect(() => {
    try {
      const m = document.querySelector('meta[name="viewport"]');
      if (m) {
        let c = m.getAttribute("content") || "width=device-width, initial-scale=1";
        if (!/interactive-widget/.test(c)) c += ", interactive-widget=resizes-content";
        // Pinch-zoom fights the fixed app frame: the layout stretches, the bars
        // distort and the white background creeps over the content. Text can be
        // enlarged instead with the font-size setting in the profile.
        if (!/maximum-scale/.test(c)) c += ", maximum-scale=1, user-scalable=no";
        m.setAttribute("content", c);
      }
    } catch (e) {}
    const vv = window.visualViewport;
    if (!vv) return;
    // Entering and leaving a text field are the two moments iOS is least reliable about
    // firing a resize, so ask for a re-measure at both. No attempt is made to decide from
    // this whether the shrink is a keyboard or a system sheet; that guess is what kept
    // breaking the keyboard between v4.14 and v4.18.
    const isEditable = (el) => {
      if (!el) return false;
      const tag = (el.tagName || "").toLowerCase();
      return tag === "input" || tag === "textarea" || tag === "select" || el.isContentEditable === true;
    };
    const onFocusIn = (e) => { if (isEditable(e.target)) remeasure(); };
    // Closing the keyboard is the dangerous direction: iOS often fires no resize at all,
    // so --vvh stayed pinned to the shrunken height and the frame kept a gap of background
    // below it. Nothing else asks for a re-measure here, which is why quitting and
    // reopening the app was the only way back. Ask for one explicitly.
    const onFocusOut = () => remeasure();
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
    // v4.80 removed three mechanisms from here: keyboard detection, locking the document
    // (body position:fixed) and re-pinning it to the top. All three existed to fight iOS
    // scrolling the page when the keyboard opens, and all three depended on spotting the
    // keyboard, which is the part that could not be made reliable.
    //
    // The diagnostic strip finally caught the failure with numbers, on 12 August 2026:
    //   win 362  vv 362  off -16  sY 353  |  vvh 699px  fH 699  lk N
    // window.innerHeight had shrunk WITH the keyboard, so winH - vv.height was 0, the
    // keyboard read as closed, nothing was locked, and iOS scrolled the page 353px.
    //
    // But the deeper question none of the four earlier attempts asked is why there was
    // anywhere to scroll TO. `.app-outer` carried min-height:100vh, so with the keyboard
    // open the page stayed 699 tall inside a 362 viewport: 337 spare pixels, and 337 + the
    // 16px accessory bar is the 353 that was measured. The page is now sized to --vvh
    // instead, so on a phone there is no scroll range at all and nothing to fight.
    const apply = () => {
      try {
        // Pinch-zoom also shrinks visualViewport.height, which used to be mistaken for
        // the keyboard opening - the frame collapsed and the bottom bar crept upward.
        const zoomed = (vv.scale || 1) > 1.02;
        if (zoomed) return; // pinch shrinks the visual viewport - not a real height change
        // Always size the frame to the height that is actually visible. Relying on
        // 100dvh let the bottom bar slip under the phone's own navigation bar.
        document.documentElement.style.setProperty("--vvh", Math.round(vv.height) + "px");
        // Belt and braces, and cheap: on a phone the page has no scroll range, so this can
        // only ever fire if something reintroduces one. Checking the invariant rather than
        // waiting for an event is what made the height fix work, so the same is done here.
        if ((window.innerWidth || 0) <= 440 && (window.scrollY || 0) !== 0) window.scrollTo(0, 0);
      } catch (e) {}
    };
    // Watchdog. The diagnostic caught the failure directly: visualViewport.height at 352
    // with the keyboard open while --vvh still held 669, the full height, so the frame
    // stayed tall inside a short viewport and pushed everything off screen. Whatever the
    // missed signal is - an event iOS never fired, or one of the early returns above -
    // waiting for a signal is what keeps failing. Check the invariant instead: --vvh must
    // equal the visible height, and correct it when it does not.
    const watchdog = setInterval(apply, 100);
    vv.addEventListener("resize", apply);
    vv.addEventListener("scroll", apply);
    // After a reload the browser chrome is still settling, so the first measurement
    // can come out too tall and push the bottom bar off screen. Re-measure for a
    // couple of seconds, and again whenever the tab becomes visible.
    const timers = [80, 250, 600, 1200, 2500].map((ms) => setTimeout(apply, ms));
    // Coming back from a system sheet the screen is still animating, so one measurement
    // catches it mid-way. Measure repeatedly instead. The timers are scheduled AFTER the
    // return, because while the sheet is up iOS freezes the app's timers.
    let burst = [];
    const remeasure = () => {
      burst.forEach(clearTimeout);
      burst = [0, 50, 110, 180, 260, 400, 600, 900, 1400, 2000].map((ms) => setTimeout(apply, ms));
    };
    const onShow = () => remeasure();
    document.addEventListener("visibilitychange", onShow);
    window.addEventListener("orientationchange", onShow);
    window.addEventListener("pageshow", onShow);
    // A share sheet is an overlay inside the same app, so visibilitychange does not always
    // fire when it closes. focus does.
    window.addEventListener("focus", onShow);
    // Let the PDF share button ask for a re-measure directly, as a third safety net.
    try { window.__mpRemeasure = remeasure; } catch (e) {}
    return () => {
      vv.removeEventListener("resize", apply); vv.removeEventListener("scroll", apply);
      clearInterval(watchdog);
      timers.forEach(clearTimeout);
      burst.forEach(clearTimeout);
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onFocusOut);
      document.removeEventListener("visibilitychange", onShow);
      window.removeEventListener("orientationchange", onShow);
      window.removeEventListener("pageshow", onShow);
      window.removeEventListener("focus", onShow);
      try { if (window.__mpRemeasure === remeasure) delete window.__mpRemeasure; } catch (e) {}
    };
  }, []);

  const hasFutureEntries = log.some((e) => e.date > TODAY)
    || Object.keys(stepsByDate).some((d) => d > TODAY && stepsByDate[d])
    || Object.keys(waterByDate).some((d) => d > TODAY && waterByDate[d]);

  const tabs = [
    { id: "day", ic: Home, label: "יומן" },
    { id: "report", ic: BarChart3, label: "דוח" },
    { id: "recipes", ic: ChefHat, label: "מתכונים" },
    { id: "profile", ic: User, label: "פרופיל" },
  ];

  return (
    <div dir="rtl" className="app-outer">
      <style>{`@import url('https://fonts.googleapis.com/css2?family=Rubik:wght@400;500;600&display=swap');
        *{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
        ::-webkit-scrollbar{width:0;height:0}
        button{font-family:'Rubik',sans-serif}
        @keyframes spin{to{transform:rotate(360deg)}}
        .spin{animation:spin 1s linear infinite}
        @keyframes contWig{0%,80%,100%{transform:rotate(0)}85%{transform:rotate(-14deg)}90%{transform:rotate(12deg)}95%{transform:rotate(-8deg)}}
        .cont-wiggle{display:inline-block;animation:contWig 2.6s ease-in-out infinite}
        @keyframes contShine{0%{transform:translateX(-120%)}60%,100%{transform:translateX(220%)}}
        .cont-shine{position:absolute;top:0;bottom:0;left:0;width:40%;background:linear-gradient(100deg,transparent,rgba(255,255,255,.45),transparent);animation:contShine 3s ease-in-out infinite;pointer-events:none}
        @keyframes contPulse{0%,100%{box-shadow:0 0 0 0 rgba(179,79,200,.45)}50%{box-shadow:0 0 0 7px rgba(179,79,200,0)}}
        .cont-pulse{animation:contPulse 2s ease-in-out infinite}
        @keyframes pulse{0%,100%{box-shadow:0 0 0 0 rgba(212,93,121,0.5)}50%{box-shadow:0 0 0 8px rgba(212,93,121,0)}}
        .spin-pulse{animation:pulse 1.2s ease-in-out infinite}
        @keyframes flameFlicker{0%,100%{transform:rotate(-6deg) scale(1)}50%{transform:rotate(6deg) scale(1.18)}}
        @keyframes fabFloat{0%,100%{transform:translateY(0)}50%{transform:translateY(-4px)}}
        @keyframes fabGlow{0%,100%{box-shadow:0 8px 22px rgba(168,66,92,0.45),0 0 0 0 rgba(212,93,121,0.45)}50%{box-shadow:0 8px 22px rgba(168,66,92,0.45),0 0 0 12px rgba(212,93,121,0)}}
        .fab-center{animation:fabFloat 3.2s ease-in-out infinite, fabGlow 2.2s ease-in-out infinite}
        .streak-pill:active{transform:scale(0.96)}
        /* Draws the eye to the app tour until she has opened it once. */
        @keyframes tourPulse{0%{transform:scale(1);box-shadow:0 0 0 0 rgba(212,93,121,.45)}55%{transform:scale(1.07);box-shadow:0 0 0 7px rgba(212,93,121,0)}100%{transform:scale(1);box-shadow:0 0 0 0 rgba(212,93,121,0)}}
        .tour-pulse{animation:tourPulse 1.9s ease-in-out infinite}
        @media (prefers-reduced-motion:reduce){.tour-pulse{animation:none}}
        @keyframes cheerPop{0%{transform:scale(0.6);opacity:0}60%{transform:scale(1.06)}100%{transform:scale(1);opacity:1}}
        @keyframes medalIn{0%{transform:scale(0) rotate(-25deg);opacity:0}55%{transform:scale(1.2) rotate(8deg)}75%{transform:scale(0.95) rotate(-3deg)}100%{transform:scale(1) rotate(0);opacity:1}}
        @keyframes confettiFall{0%{transform:translateY(0) rotate(0);opacity:1}100%{transform:translateY(150px) rotate(360deg);opacity:0}}
        @keyframes splashFade{0%{opacity:0}12%{opacity:1}82%{opacity:1}100%{opacity:0}}
        .app-outer{min-height:100vh;min-height:100dvh;background:${C.bg};display:flex;justify-content:center;align-items:flex-start;padding:24px 12px;font-family:${fontStack}}
        .phone-frame{width:390px;max-width:100%;height:800px;background:${C.panel};border-radius:30px;box-shadow:0 12px 40px rgba(168,66,92,0.14);border:1px solid ${C.line};overflow:hidden;display:flex;flex-direction:column;position:relative}
        /* Accessible text scaling. Uses zoom (not pinch) so the browser reflows the
           layout properly instead of stretching the fixed frame out of shape. */
        .txt-large{zoom:1.12}
        /* Blocks whose layout is too tight to scale - kept at their normal size. */
        .txt-large .no-textscale{zoom:0.893}
        /* THE fix for the iPhone jump, v4.80. On a phone the page is sized to the height
           that is actually visible, exactly like the frame inside it, so there is no spare
           page left to scroll to and iOS cannot drag the app out of view. Before this,
           min-height:100vh kept the page at full height while the keyboard shrank the
           viewport, which left ~337 spare pixels; the diagnostic measured iOS scrolling
           into 353 of them. Desktop is untouched: there the frame is a fixed 800px and the
           window is expected to scroll. */
        @media (max-width:440px){
          /* The browser's default 8px body margin is what the new QA check caught: the page
             was 8px taller than the window, which is 8px of scroll range, which is all iOS
             needs. It also means the app has been drawing with a thin white border around
             it on phones all along, so removing it is a small improvement in its own right. */
          html,body{height:100%;margin:0;overflow:hidden;overscroll-behavior:none}
          .app-outer{padding:0;align-items:stretch;min-height:0;height:var(--vvh,100dvh);overflow:hidden}
          .phone-frame{width:100%;height:100vh;height:100dvh;height:var(--vvh,100dvh);border-radius:0;box-shadow:none;border:none}
        }`}</style>
      <div className="phone-frame">
        {showSplash && <SplashScreen />}
        {DEV && <DevDateBar onAnchor={devAnchorDay1} />}
        {DEV && <DevViewportBar />}
        <UpdateBar hidden={!!(sheet || modal || tour || favPrompt || notifyPrompt)} />
        {showInstallGate ? (
          <InstallGate onSkip={skipInstall} />
        ) : gate !== "ok" ? (
          <AccessGate status={gate} backDate={gateBack} reason={gateReason} email={gateEmail} setEmail={setGateEmail} name={gateName} setName={setGateName} onSubmit={submitGate} onRetry={retryGate} msg={gateMsg} notice={gateNotice} attempts={gateAttempts} agree={gateAgree} setAgree={setGateAgree} contEnded={contEnded} />
        ) : product === "glow" ? (
          /* קונת קורס האיפור לבדה, בלי 360. מסך אחד, בלי יומן, בלי מדדים, בלי
             משימות, בלי התראות ובלי מסכי הרשמה, כי אין לה מה למלא. הסרגל התחתון
             ירד: יש לה מסך אחד, וסרגל היה מציע לה לבחור בין המסך שהיא כבר נמצאת
             בו לבין כלום. ההגדרות בגלגל שבפינת התמונה.
             וברגע שייפתח לה מחזור 360, השער מפסיק להחזיר "glow" והיא מקבלת את
             התוכנית המלאה בכניסה הבאה, בלי שום צעד ידני. */
          <>
            <div style={{ flex: 1, position: "relative", overflow: "hidden" }}>
              <ContentModule solo glow glowFull week={0} dow={0} todayWeek={0} todayDow={0} C={C} font={fontStack} backRef={contentBackRef} onSettings={() => setSheet("glowSettings")} onClose={() => {}} />
            </div>
            {sheet === "glowSettings" && <GlowSoloSettings name={gateName} email={gateEmail} onInstall={appIsPhone && !appStandalone ? () => setSheet("install") : null} onLogout={logoutDevice} onClose={() => setSheet(null)} />}
            {sheet === "install" && <InstallGuideModal onClose={() => setSheet("glowSettings")} />}
          </>
        ) : !onboarded ? (
          bkRestore === "offer" ? (
            <RestoreScreen email={gateEmail} busy={bkBusy} onRestore={doRestore} onSkip={skipRestore} />
          ) : bkRestore === "checking" && (showSplash || bkFinishWait) ? (
            // **"טוען..." מוצג בשני מצבים בלבד, ובשניהם היא ממילא ממתינה.**
            // מאחורי מסך הפתיחה, שמכסה אותו בכל מקרה, ואחרי שהיא הקישה "בואי נתחיל",
            // שם חייב להיות חיווי אחרת היא מקישה שוב.
            //
            // **ומה שהוא לא עושה יותר: לעצור אישה שרק פתחה את האפליקציה.** כשהשרת
            // רדום הבדיקה לוקחת כעשר שניות (נמדד ב-17 בספטמבר 2026), ואז היא הייתה
            // נשארת מול "טוען..." בלי לדעת למה. עכשיו מסך ההרשמה מגיע מיד, הבדיקה
            // ממשיכה ברקע, **ואם מסתבר שיש לה גיבוי מסך השחזור מגיע באותו רגע.**
            <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", color: C.faint, fontFamily: fontStack }}>טוען...</div>
          ) : (
            <div style={{ flex: 1, overflow: "hidden" }}><Onboarding onFinish={finishOnboarding} name={gateName} email={gateEmail} fixedStart={gateStartDate} onRestore={bkRestore === "unknown" ? () => setBkRestore("offer") : null} /></div>
          )
        ) : (
          <>
            <div className={profile.textSize === "large" ? "txt-large" : ""} style={{ flex: 1, overflowY: "auto" }}>
              {tab === "day" && preStart ? <PreStartScreen name={profile.name || gateName} startDate={profile.startDate} refInfo={refInfo} glow={glow} glowSoon={glowSoon} glowSoonSolo={glowSoonSolo} onOpenGlow={() => { setGlowDirect(true); setSheet("content"); }} /> : tab === "day" && <DayScreen date={selectedDate} setDate={setSelectedDate} today={today} log={log} targets={targets} dailyTarget={dailyTarget} profile={profile} weightNow={curWeight} activityLog={activityLog} waterByDate={waterByDate} setWaterForDate={setWaterForDate} onWater={() => setSheet("water")} stepsByDate={stepsByDate} onEditSteps={() => { setSheet("steps"); tourEvent("opensteps"); }} editEntry={editEntry} deleteEntry={deleteEntry} onRecommend={() => { usageBump("recommend"); setSheet("recommend"); }} onAddCalorie={() => { setSheet("caloriemenu"); tourEvent("addcalorie"); }} checkins={checkins} onOpenCheckin={() => setSheet("checkin")} onOpenCollection={() => { usageBump("cabinet"); setSheet("collection"); }} onOpenSummary={() => { usageBump("summary"); setSheet("weeklySummary"); }} stepAction={stepAction} onStepSetup={() => setSheet("stepSetup")} onStartTour={startTour} onStepsHelp={startStepsHelp} onOpenContent={() => setSheet("content")} onOpenOnboard={() => setSheet("onboard")} catchupDue={profile.catchup === "due"} onOpenCatchup={() => setSheet("catchup")} tipsSeen={profile.tipsSeen} onTipsSeen={(keys) => setProfile({ ...profile, tipsSeen: [...(profile.tipsSeen || []), ...keys] })} introLock={introLock} glow={glow && !glowFull} freeze={freeze} overlayOpen={!!(sheet || modal || showIntro)} contLeft={contCardOn ? contLeft : null} contRenew={!!renewEnd} onOpenCont={() => { try { if (offerEnd) localStorage.setItem(CONT_SEEN_KEY, offerEnd); } catch (e) {} contEv("open_card", gateEmail); setContOpen(true); }} />}
              {tab === "report" && <ReportScreen weights={weights} addWeight={reportAddWeight} log={log} targets={targets} onMaintain={lossStopped || profile.weeklyRateG === 0} programWeek={programWeek} stepsByDate={stepsByDate} activityLog={activityLog} weightKg={curWeight} startDate={profile.startDate} stepGoalStored={profile.stepGoal} stepsOpen={stepsOpenToday} today={today} onEditSteps={() => setSheet("steps")} />}
              {tab === "recipes" && <RecipesScreen addRecipe={addRecipe} sweetsOpen={sweetsOpen} selected={recipeSel} setSelected={setRecipeSel} />}
              {tab === "profile" && <ProfileScreen profile={profile} setProfile={setProfile} targets={targets} curWeight={curWeight} latestIsBase={latestIsBase} onResumeLoss={resumeLoss} onLossAck={ackLossStop} onBaseWeight={setBaseWeight} userName={profile.name || gateName} stepsByDate={stepsByDate} programWeek={programWeek} onOpenFaq={() => setSheet("faq")} onOpenBackup={() => setSheet("backup")} onOpenInstall={() => setSheet("install")} maxStart={DEV ? null : gateStartDate} gateEmail={gateEmail} refInfo={refInfo} />}
            </div>
            {/* The bottom bar sits ABOVE the sheets (z 38 vs 27), so while one is open it
                stayed tappable, rode up with the keyboard eating the space above it, and
                the centre + kept getting hit by accident, throwing her out of what she was
                doing. Hide it while a sheet or modal is open. */}
            <div hidden={!!(sheet || modal)} style={{ position: "relative", flexShrink: 0, zIndex: 38 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-around", borderTop: `1px solid ${C.line}`, padding: "9px 4px max(12px, env(safe-area-inset-bottom))", background: C.brandBg, boxShadow: "0 -2px 12px rgba(168,66,92,0.10)" }}>
              {tabs.slice(0, 2).map((t) => {
                const active = tab === t.id;
                const locked = (introLock || preStart) && (t.id === "report" || t.id === "recipes");
                if (locked) return (<button key={t.id} data-tut={`nav-${t.id}`} onClick={() => setLockMsg(t.id)} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 3, border: "none", cursor: "pointer", padding: "5px 12px", borderRadius: 14, background: "transparent", color: C.faint, opacity: 0.55, fontWeight: 400 }}><t.ic size={20} strokeWidth={2} /><span style={{ fontSize: 13 }}>{t.label}</span></button>);
                return (<button key={t.id} data-tut={`nav-${t.id}`} onClick={() => { if (sheet) setSheet(null); if (modal) setModal(null); usageBump("tab_" + t.id); setTab(t.id); }} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 3, border: "none", cursor: "pointer", padding: "5px 12px", borderRadius: 14, background: active ? C.brand : "transparent", color: active ? "#fff" : C.sub, fontWeight: active ? 600 : 400, boxShadow: active ? "0 2px 8px rgba(168,66,92,0.35)" : "none", transition: "background .15s, color .15s" }}><t.ic size={20} strokeWidth={active ? 2.6 : 2} /><span style={{ fontSize: 13 }}>{t.label}</span></button>);
              })}
              {(introLock || preStart)
                ? <button data-tut="nav-fab" onClick={() => setLockMsg("plus")} aria-label="הוספה" style={{ flexShrink: 0, marginTop: -30, width: 60, height: 60, borderRadius: "50%", background: "#BBA7AC", opacity: 0.55, color: "#fff", border: "3px solid #fff", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 14 }}><Plus size={28} strokeWidth={2.6} /></button>
                : <button data-tut="nav-fab" onClick={() => setSheet("menu")} className="fab-center" aria-label="הוספה" style={{ flexShrink: 0, marginTop: -30, width: 60, height: 60, borderRadius: "50%", background: `linear-gradient(135deg, ${C.brand}, ${C.brandD})`, color: "#fff", border: "3px solid #fff", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 14 }}><Plus size={28} strokeWidth={2.6} /></button>}
              {tabs.slice(2).map((t) => {
                const active = tab === t.id;
                const locked = (introLock || preStart) && (t.id === "report" || t.id === "recipes");
                if (locked) return (<button key={t.id} data-tut={`nav-${t.id}`} onClick={() => setLockMsg(t.id)} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 3, border: "none", cursor: "pointer", padding: "5px 12px", borderRadius: 14, background: "transparent", color: C.faint, opacity: 0.55, fontWeight: 400 }}><t.ic size={20} strokeWidth={2} /><span style={{ fontSize: 13 }}>{t.label}</span></button>);
                return (<button key={t.id} data-tut={`nav-${t.id}`} onClick={() => { if (sheet) setSheet(null); if (modal) setModal(null); usageBump("tab_" + t.id); setTab(t.id); }} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 3, border: "none", cursor: "pointer", padding: "5px 12px", borderRadius: 14, background: active ? C.brand : "transparent", color: active ? "#fff" : C.sub, fontWeight: active ? 600 : 400, boxShadow: active ? "0 2px 8px rgba(168,66,92,0.35)" : "none", transition: "background .15s, color .15s" }}><t.ic size={20} strokeWidth={active ? 2.6 : 2} /><span style={{ fontSize: 13 }}>{t.label}</span></button>);
              })}
            </div>
            </div>

            {lockMsg && (
              <div onClick={() => setLockMsg(null)} style={{ position: "absolute", inset: 0, background: "rgba(58,43,48,0.45)", display: "flex", alignItems: "center", justifyContent: "center", padding: 24, zIndex: 60 }}>
                <div onClick={(e) => e.stopPropagation()} style={{ background: C.panel, borderRadius: 18, padding: "20px 18px", width: "100%", maxWidth: 320, textAlign: "center", fontFamily: fontStack }}>
                  <div style={{ fontSize: 28, marginBottom: 8 }}>🌱</div>
                  <div style={{ fontSize: 15.5, color: C.ink, lineHeight: 1.7, marginBottom: 18 }}>
                    {preStart ? "החלק הזה ייפתח כשהתוכנית שלך מתחילה. נתראה כאן ביום הראשון 💜" : (<>
                      {lockMsg === "report" && "הדוח ייפתח ביום ג'. בימים הראשונים אנחנו מתמקדות בסרטוני הפתיחה וההיכרות עם התוכנית."}
                      {lockMsg === "recipes" && "המתכונים ייפתחו ביום ג'. בימים הראשונים אנחנו מתמקדות בסרטוני הפתיחה וההיכרות עם התוכנית."}
                      {lockMsg === "plus" && "רישום ביומן ייפתח ביום ג'. בימים הראשונים אנחנו מתמקדות בסרטוני הפתיחה וההיכרות עם התוכנית."}
                    </>)}
                  </div>
                  <Btn onClick={() => setLockMsg(null)}>הבנתי</Btn>
                </div>
              </div>
            )}
            {sheet === "menu" && <EntryMenu onClose={() => setSheet(null)} onPick={onPickEntry} />}
            {sheet === "faq" && <FaqModal startDate={profile.startDate} onReset={resetDemo} onLogout={logoutDevice} hasFutureEntries={hasFutureEntries} onClearFuture={() => setFutureConfirm(true)} backupOn={!!profile.backup?.enabled} onClose={() => setSheet(null)} onStartTour={preStart ? null : () => { setSelectedDate(addDays(profile.startDate, 2)); setTab("day"); setSheet(null); startTour(); }} />}
            {sheet === "backup" && <BackupModal backup={profile.backup} gateEmail={gateEmail} busy={bkBusy} onEnable={enableBackup} onBackupNow={backupNow} onResetCode={resetBackupCode} onClose={() => setSheet(null)} />}
            {sheet === "caloriemenu" && <EntryMenu mode="calorie" onClose={() => setSheet(null)} onPick={onPickEntry} />}
            {sheet === "steps" && <StepsModal current={stepsByDate[selectedDate] || 0} goal={effectiveStepGoal(profile.stepGoal, programWeek) || 0} weightKg={curWeight} autoFocusInput={!tour} onClose={() => setSheet(null)} onAdd={(n) => { setStepsForDate(selectedDate, n); setSheet(null); tourEvent("addsteps"); }} />}
            {sheet === "water" && <WaterModal currentMl={waterMlOf(waterByDate[selectedDate])} cupMl={profile.cupMl || DEFAULT_CUP_ML} onSetMl={(ml) => setWaterForDate(selectedDate, ml)} onSetCup={(cup) => setProfile({ ...profile, cupMl: cup })} onClose={() => setSheet(null)} />}
            {sheet === "activity" && <ActivityModal onClose={() => setSheet(null)} onAdd={addActivity} weightKg={curWeight} />}
            {sheet === "weight" && <WeightModal weights={weights} today={today} minDate={profile.startDate} heightCm={profile.heightCm} onClose={() => setSheet(null)} onAdd={(kg, date) => setWeightForDate(date, kg)} />}
            {sheet === "calorie" && <CalorieGoalModal current={dailyTarget} onClose={() => setSheet(null)} onAdd={setCalorieGoal} />}
            {sheet === "recommend" && <RecommendModal remainingKcal={recRemainingKcal} remainingProtein={recRemainingProtein} profile={profile} setProfile={setProfile} mealsHad={recMealsHad} proteinFocus={unlockedOn(profile.startDate, selectedDate, MACRO_UNLOCK)} onLog={commit} onClose={() => setSheet(null)} onGoProfile={() => { setSheet(null); setTab("profile"); }} backRef={recBackRef} />}
            {sheet === "stepSetup" && stepAction && <StepSetupModal action={stepAction} profile={profile} stepsByDate={stepsByDate} startDate={profile.startDate} programWeek={programWeek} onBaseline={confirmBaseline} onIncrease={confirmIncrease} onClose={() => setSheet(null)} />}
            {sheet === "checkin" && <CheckinModal tasks={tasksForDate(profile.startDate, selectedDate, profile.keepShabbat, profile.fasting)} answers={checkins[selectedDate] || {}} auto={autoStatusFor(selectedDate, stepsByDate, waterByDate, log, targets, profile.cupMl || DEFAULT_CUP_ML, activityLog)} setValue={(id, v) => setCheckinValue(selectedDate, id, v)} prevAnswers={checkins[addDays(selectedDate, -1)] || {}} setPrevValue={(id, v) => setCheckinValue(addDays(selectedDate, -1), id, v)} prevRemaining={remainingRequired(profile.startDate, addDays(selectedDate, -1), profile.keepShabbat, checkins, stepsByDate, waterByDate, log, targets, profile.cupMl || DEFAULT_CUP_ML, activityLog)} onClose={() => setSheet(null)} date={selectedDate} startDate={profile.startDate} tipsSeen={profile.tipsSeen} onTipsSeen={(keys) => setProfile({ ...profile, tipsSeen: [...(profile.tipsSeen || []), ...keys] })} />}
            {sheet === "lossStop" && <LossStopSheet onAck={ackLossStop} />}
            {sheet === "fastLoss" && <FastLossSheet onClose={() => setSheet(null)} />}
            {sheet === "rateCap" && <RateCapSheet onClose={() => setSheet(null)} />}
            {sheet === "resumeOffer" && <ResumeOfferSheet onResume={() => { resumeLoss(); setSheet(null); }} onLater={() => setSheet(null)} />}
            {sheet === "checkinCheer" && <CheckinCheer name={profile.name || gateName} streak={doneStreak(checkins, profile.startDate, TODAY)} refCode={refOfferNow} onClose={() => setSheet(null)} />}
            {sheet === "trophyCheer" && <TrophyCheer week={cheerTrophyWeek} level={cheerTrophyLevel} days={weekDayCounts(checkins, profile.startDate, cheerTrophyWeek, today)} name={profile.name || gateName} streak={doneStreak(checkins, profile.startDate, TODAY)} onClose={() => setSheet(null)} />}
            {sheet === "fastingIntro" && <FastingIntroModal onOptIn={() => { setProfile((p) => ({ ...p, fasting: true, tipsSeen: [...(p.tipsSeen || []), "fastingintro"] })); setSheet(null); }} onDismiss={() => { setProfile((p) => ({ ...p, tipsSeen: [...(p.tipsSeen || []), "fastingintro"] })); setSheet(null); }} />}
            {sheet === "weeklySummary" && <WeeklySummaryModal date={selectedDate} startDate={profile.startDate} today={today} checkins={checkins} log={log} stepsByDate={stepsByDate} waterByDate={waterByDate} targets={targets} cupMl={profile.cupMl || DEFAULT_CUP_ML} keepShabbat={profile.keepShabbat} name={profile.name || gateName} dailyTarget={dailyTarget} stepGoal={profile.stepGoal} fasting={!!profile.fasting} hideRewards={!!profile.hideRewards} activityLog={activityLog} onClose={() => setSheet(null)} />}
            {sheet === "collection" && <CollectionModal checkins={checkins} startDate={profile.startDate} today={today} viewDate={selectedDate} keepShabbat={profile.keepShabbat} stepsByDate={stepsByDate} waterByDate={waterByDate} log={log} targets={targets} cupMl={profile.cupMl} activityLog={activityLog} onClose={() => setSheet(null)} />}
            {sheet === "content" && CONTENT_ENABLED && <ContentModule week={programWeekFor(profile.startDate, selectedDate)} dow={dowOf(selectedDate)} todayWeek={programWeekFor(profile.startDate, TODAY)} todayDow={dowOf(TODAY)} glow={glow} glowFull={glowFull} C={C} font={fontStack} backRef={contentBackRef} startGlow={glowDirect} onGlowStart={() => setGlowSeen(true)} onClose={() => { setSheet(null); setGlowDirect(false); }} />}
            {sheet === "onboard" && <OnboardingModal onClose={() => setSheet(null)} />}
            {contOpen && offerEnd && <ContOffer variant={renewEnd ? "renew" : contStatsNow.length >= 3 ? "win" : "alt"} email={gateEmail} name={profile.name || gateName} end={offerEnd} stats={contStatsNow} pay={contPay} onClose={() => setContOpen(false)} onLater={() => setContOpen(false)} />}
            {sheet === "catchup" && <CatchupModal progDay={programDayNumber(profile.startDate, TODAY)} onClose={() => { setSheet(null); setProfile((p) => ({ ...p, catchup: "done" })); }} />}

            {tour && tour.steps[tour.i] && tour.steps[tour.i].view === tourView && <TutorialOverlay steps={tour.steps} idx={tour.i} onNext={tourAdvance} onChoice={tourChoice} onEnd={tourEnd} onBack={tourBack} />}

            {modal && (modal.kind === "recipe"
              ? <RecipeAddModal recipe={modal.recipe} editEntry={modal.editEntry} onSave={(payload) => { commit(payload); setModal(null); }} onClose={() => setModal(null)} onDelete={modal.editEntry ? () => { deleteEntry(modal.editEntry.id); setModal(null); } : null} />
              : <AddModal state={modal} close={() => setModal(null)} commit={commit} favorites={favorites} recents={recents} onDeleteFavorite={deleteFavorite} onDeleteRecent={deleteRecent} onUndoEntry={deleteEntry} removeAndClose={() => { deleteEntry(modal.editEntry.id); setModal(null); }} onTourEvent={tourEvent} startDate={profile.startDate} backRef={addBackRef} />)}
            {sheet === "install" && <InstallGuideModal onClose={() => setSheet(null)} />}

            {futureConfirm && (
              <div style={{ position: "absolute", inset: 0, background: "rgba(58,43,48,0.5)", zIndex: 63, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
                <div style={{ background: C.panel, borderRadius: 16, padding: 22, maxWidth: 360, width: "100%", textAlign: "right", fontFamily: fontStack }}>
                  <div style={{ fontSize: 18, fontWeight: 700, color: C.ink, marginBottom: 10 }}>ניקוי נתונים עתידיים</div>
                  <div style={{ fontSize: 15.5, color: C.sub, lineHeight: 1.75, marginBottom: 8 }}>יימחקו יומן האוכל, הצעדים והמים - בתאריכים שאחרי היום בלבד. הפעולה אינה ניתנת לביטול.</div>
                  <div style={{ fontSize: 15, color: C.brandD, lineHeight: 1.7, marginBottom: 18 }}>המועדפים והאחרונים שלך, המשקלים, המדליות והגביעים - כולם יישמרו.</div>
                  <Btn onClick={() => {
                    setLog((l) => l.filter((e) => e.date <= TODAY));
                    setStepsByDate((m) => { const n = {}; for (const d in m) if (d <= TODAY) n[d] = m[d]; return n; });
                    setWaterByDate((m) => { const n = {}; for (const d in m) if (d <= TODAY) n[d] = m[d]; return n; });
                    setFutureConfirm(false);
                  }}>כן, נקי</Btn>
                  <div style={{ marginTop: 8 }}><Btn variant="ghost" onClick={() => setFutureConfirm(false)} style={{ color: C.sub }}>ביטול</Btn></div>
                </div>
              </div>
            )}

            {futureData && (
              <div style={{ position: "absolute", inset: 0, background: "rgba(58,43,48,0.5)", zIndex: 62, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
                <div style={{ background: C.panel, borderRadius: 16, padding: 22, maxWidth: 360, width: "100%", textAlign: "right", fontFamily: fontStack }}>
                  <div style={{ fontSize: 18, fontWeight: 700, color: C.ink, marginBottom: 10 }}>תאריך ההתחלה שלך עודכן 💜</div>
                  <div style={{ fontSize: 15.5, color: C.sub, lineHeight: 1.75, marginBottom: 18 }}>יש לך נתונים שמילאת בתאריכים שעדיין לפנייך. אם תרצי לנקות אותם ולהתחיל דף חדש, אפשר לעשות זאת בכל רגע דרך הפרופיל, תחת "שאלות, תשובות ועזרה".</div>
                  <Btn onClick={() => { setFutureData(false); setProfile((p) => ({ ...p, futureNoticeSeen: true })); }}>הבנתי</Btn>
                </div>
              </div>
            )}
          </>
        )}
        {/* Restored in v4.74. This line was deleted in the 7 August 2026 upload, the same
            one that took favPrompt (restored in v4.31). The component and its state stayed
            in the file, so the build passed and every check stayed green while the notes
            bubble was simply absent from every screen. A participant reported it.
            The original line also carried `&& !showIntro`, to keep the bubble from sitting
            on top of the welcome overlay. That overlay was deleted in the same upload and
            is not rendered anywhere, so nothing can ever set showIntro back to false, and
            keeping the condition would hide the bubble from every woman for the whole of
            her first session. The condition is dropped until IntroOverlay comes back. */}
        {gate === "ok" && <NotesFab notes={notes} setNotes={setNotes} userName={profile.name || gateName} email={gateEmail} phone={gatePhone} replies={replies} onReadReply={readReply} aboveBar={onboarded} screen={onboarded ? (tabs.find((t) => t.id === tab)?.label || "") : "אונבורדינג"} />}
        {favPrompt && (
          <div onClick={() => { setFavPrompt(null); setFavName(""); }} style={{ position: "absolute", inset: 0, background: "rgba(58,43,48,0.45)", display: "flex", alignItems: "center", justifyContent: "center", padding: 24, zIndex: 58 }}>
            <div onClick={(e) => e.stopPropagation()} style={{ background: C.panel, borderRadius: 18, padding: "20px 18px", width: "100%", maxWidth: 320, textAlign: "center", fontFamily: fontStack }}>
              <div style={{ fontSize: 30, marginBottom: 4 }}>💜</div>
              <div style={{ fontSize: 18, fontWeight: 700, color: C.ink, marginBottom: 6 }}>לשמור למועדפים?</div>
              <div style={{ fontSize: 15, color: C.sub, lineHeight: 1.6, marginBottom: 12 }}>אפשר לתת לזה שם משלך, כדי שתזהי אותו בפעם הבאה.</div>
              <input value={favName} onChange={(e) => setFavName(e.target.value)} dir="auto" maxLength={60}
                onKeyDown={(e) => { if (e.key === "Enter") saveFavorite(); }}
                style={{ width: "100%", boxSizing: "border-box", border: `1px solid ${C.line}`, borderRadius: 10, padding: "11px 12px", fontSize: 16, fontFamily: fontStack, color: C.ink, background: C.panel, outline: "none", textAlign: "center", marginBottom: 10 }} />
              <div style={{ fontSize: 14, color: C.sub, lineHeight: 1.6, marginBottom: 16 }}>כדי שתוכלי להוסיף אותו שוב בהקשה אחת.</div>
              <Btn onClick={saveFavorite}>כן, שמרי</Btn>
              <Btn variant="ghost" onClick={() => { setFavPrompt(null); setFavName(""); }} style={{ marginTop: 8 }}>לא תודה</Btn>
            </div>
          </div>
        )}
        {gate === "ok" && notifyPrompt && (
          <div style={{ position: "absolute", inset: 0, background: "rgba(58,43,48,0.5)", display: "flex", alignItems: "center", justifyContent: "center", padding: 24, zIndex: 55 }}>
            <div style={{ background: C.panel, borderRadius: 18, padding: "22px 20px", width: "100%", maxWidth: 340, textAlign: "center", fontFamily: fontStack }}>
              <div style={{ fontSize: 34, marginBottom: 6 }}>🔔</div>
              <div style={{ fontSize: 19, fontWeight: 700, color: C.ink, marginBottom: 8 }}>שנזכיר לך כל ערב?</div>
              <p style={{ fontSize: 15, color: C.sub, lineHeight: 1.6, margin: "0 0 18px" }}>נשמח לשלוח לך תזכורת קטנה כל יום ב-19:00 למלא את דוח המעקב היומי. אפשר למלא אותו בכל שעה, ולכבות בכל רגע בפרופיל.</p>
              {/iphone|ipad|ipod/i.test(navigator.userAgent || "") && <p style={{ fontSize: 13, color: C.faint, lineHeight: 1.5, margin: "0 0 14px" }}>כשיופיע חלון של הטלפון - בחרי "אישור".</p>}
              <Btn onClick={acceptNotify}>כן, הזכירו לי</Btn>
              <Btn variant="ghost" onClick={dismissNotify} style={{ marginTop: 8 }}>לא עכשיו</Btn>
            </div>
          </div>
        )}
        {/* מוצגת אך ורק כשאין שום דבר אחר על המסך. חלונית שנוחתת מעל מסך פתוח או
            מעל שאלה אחרת נקראת כתקלה, ובמקרה הגרוע גוזלת ממנה פעולה באמצע. */}
        {gate === "ok" && onboarded && replyPop && !sheet && !modal && !tour && !favPrompt && !notifyPrompt && (
          <ReplyPopup reply={replyPop} onAck={() => readReply(replyPop.id)} onLater={() => setReplyLater((a) => [...a, replyPop.id])} />
        )}
      </div>
    </div>
  );
}
