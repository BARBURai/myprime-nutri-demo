import React, { useState, useEffect, useRef } from "react";
import { Play, Maximize2, VolumeX, Film, Dumbbell, ClipboardCheck, FileText, Info, Download, ExternalLink, ChevronRight, ChevronLeft, ChevronDown, ChevronUp, X, Loader, Check, Heart, Search, Settings } from "lucide-react";
import { CONTENT_DAYS, PDF_BASE, contentForDay } from "./data";
import { GLOW_DAY, GLOW_TITLE, GLOW_CHIP, GLOW_CARD_LINE, GLOW_ROW, GLOW_EMOJI, hasGlow, glowStarted, markGlowStarted, GLOW_FULL_DAY, GLOW_FULL_SECTIONS, GLOW_FULL_TITLE, GLOW_FULL_ROW, hasGlowFull, GLOW_LOGO, GLOW_HERO, GLOW_C, glowVideoAt, glowListFor } from "./glow";
export { contentForDay } from "./data";
import { morningFor, MorningRow, MorningSheet } from "../features/MorningMessage.jsx";


/* ============================================================
   MyPrime course content module.
   Views: "היום" / "כל התוכנית" (browse opened days) / מועדפים / חיפוש /
   מסך שיעור / תצוגת דף מינימלית. Per-lesson completed + favorites (local),
   search, type filter chips, drip. A "דף" (task page) = a lesson with
   pageImages (page images shown one under the other) + a download file.
   Completion/favorites are on-device only, NOT wired to the daily ring.
   Video lessons auto-mark complete after 80% real (cumulative) watch time
   via Bunny player.js timeupdate; manual mark stays available in parallel.
   Week 1 days 1-2 (intro) have no progress tracking. No em or en dashes.
   ============================================================ */

const DONE_KEY = "mp_content_done_v1";
const FAV_KEY = "mp_content_fav_v1";
// How many times each lesson's video reached the watch threshold. Separate from DONE_KEY,
// which only ever records that it happened once: re-watching keeps a lesson done, so a
// counter is the only way to see that she went back to something.
const VIEWS_KEY = "mp_content_views_v1";
function loadStore(key) { try { return JSON.parse(localStorage.getItem(key) || "{}"); } catch (e) { return {}; } }
function saveStore(key, obj) { try { localStorage.setItem(key, JSON.stringify(obj)); } catch (e) {} }
// שיעורי גלו נושאים שבוע 0 ויום 0, והם היחידים שהרשימה שלהם מתחלפת: ארבעת
// שיעורי הדמו מול 28 שיעורי הקורס המלא. לכן שם המפתח נגזר ממזהה הסרטון ולא
// מהמקום ברשימה. בכל שאר התוכנית המקום נשאר, כי יש שם שיעורים בלי סרטון בכלל
// והרשימה של כל יום קבועה. ראה את ההסבר המלא ב-src/content/glow.js.
function lessonKey(week, day, i) {
  if (week === 0 && day === 0) {
    const v = glowVideoAt(i);
    if (v) return `GV-${v}`;
  }
  return `W${week}D${day}-${i}`;
}

// המרה חד פעמית של מה שכבר שמור על המכשיר. בלעדיה כל אישה שראתה שיעור גלו
// הייתה מאבדת את הווי שלה ברגע שהגרסה הזאת עולה.
//
// **איזו רשימה שימשה כשהמפתח הישן נכתב:** מפתח עם מספר 4 ומעלה יכול היה
// להיכתב רק מול הקורס המלא, כי בדמו יש ארבעה שיעורים בלבד. מי שיש לה מפתח
// כזה הייתה על הקורס, וכל המפתחות שלה מומרים מולו. לכל השאר ההמרה היא מול
// הדמו, וזה נכון לכל אישה בייצור, שם הקורס המלא מעולם לא היה קיים.
const GLOW_MIGRATED_KEY = "mp_glow_key_v2";
function migrateGlowKeys() {
  try {
    if (localStorage.getItem(GLOW_MIGRATED_KEY) === "1") return;
    const old = /^W0D0-(\d+)$/;
    const stores = [DONE_KEY, FAV_KEY, VIEWS_KEY].map((k) => [k, loadStore(k)]);
    const idxOf = (o) => Object.keys(o).map((k) => (old.exec(k) || [])[1]).filter((x) => x !== undefined).map(Number);
    const wasFull = stores.some(([, o]) => idxOf(o).some((i) => i >= 4));
    const list = wasFull ? GLOW_FULL_DAY : GLOW_DAY;
    stores.forEach(([key, obj]) => {
      let touched = false;
      Object.keys(obj).forEach((k) => {
        const m = old.exec(k);
        if (!m) return;
        const v = glowVideoAt(Number(m[1]), list);
        const val = obj[k];
        delete obj[k];
        touched = true;
        if (v) obj[`GV-${v}`] = key === VIEWS_KEY ? (obj[`GV-${v}`] || 0) + val : val;
      });
      if (touched) saveStore(key, obj);
    });
    localStorage.setItem(GLOW_MIGRATED_KEY, "1");
  } catch (e) {}
}
migrateGlowKeys();
function tracksProgress(day) { return !!day; }
// iPhone/iPad: Safari ignores the download attribute, so a plain link NAVIGATES to the PDF.
// Inside an installed PWA there is no toolbar and no back button, so the woman gets stuck on the
// PDF with no way out and no share button. On iOS we open the native share sheet instead
// (Save to Files / WhatsApp / print), which is a system sheet, not a navigation, so the app stays put.
// Android and desktop keep the plain download link, which already works there.
function isIOS() {
  if (typeof navigator === "undefined") return false;
  const ua = (navigator.userAgent || "").toLowerCase();
  if (/iphone|ipad|ipod/.test(ua)) return true;
  return /macintosh/.test(ua) && (navigator.maxTouchPoints || 0) > 1; // iPadOS reports as Mac
}
const DL_HINT = isIOS() ? "לחצי לשמירה או שליחה" : "לחצי להורדה";
function hasTaskWord(l) { return /משימ/.test((l && l.title) || ""); }
function hasPages(l) { return !!(l && l.pageImages && l.pageImages.length); }
function matchesChip(l, chip) {
  if (chip === "all") return true;
  if (chip === "task") return hasTaskWord(l);
  if (chip === "workout") return l.type === "workout";
  if (chip === "video") return l.type === "video" && !hasTaskWord(l);
  return false; // "pdf" (דפים) is handled as its own flat list
}

const TYPE_META = {
  video: { label: "סרטון", Icon: Play },
  workout: { label: "אימון", Icon: Dumbbell },
  task: { label: "משימה", Icon: ClipboardCheck },
  pdf: { label: "דף", Icon: FileText },
  info: { label: "מידע", Icon: Info },
};
function typeMeta(t) { return TYPE_META[t] || TYPE_META.video; }
const FILTER_CHIPS = [["all", "הכל"], ["morning", "הודעות בוקר"], ["workout", "אימונים"], ["task", "משימות"], ["video", "סרטונים"], ["pdf", "דפים"]];

// Load Bunny's player.js once (hosted on Bunny CDN). Resolves when playerjs is ready.
const PLAYERJS_SRC = "https://assets.mediadelivery.net/playerjs/player-0.1.0.min.js";
let playerjsPromise = null;
function loadPlayerJs() {
  if (typeof window === "undefined") return Promise.reject(new Error("no window"));
  if (window.playerjs) return Promise.resolve(window.playerjs);
  if (playerjsPromise) return playerjsPromise;
  playerjsPromise = new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = PLAYERJS_SRC; s.async = true;
    s.onload = () => setTimeout(() => (window.playerjs ? resolve(window.playerjs) : reject(new Error("playerjs missing"))), 0);
    s.onerror = () => reject(new Error("playerjs load failed"));
    document.head.appendChild(s);
  });
  return playerjsPromise;
}

const WATCH_THRESHOLD = 0.8; // mark complete after 80% real watch time
const SEEK_GAP = 3;          // seconds: a jump larger than this between timeupdates is a seek, not playback

// v7.76: המסך נשאר דלוק כל עוד הסרטון רץ. הנגן של באני יושב בחלון נפרד, ולכן
// הטלפון לא תמיד יודע שצופים בו וכבה לפי זמן הנעילה הרגיל, וזה בדיוק המצב באימון
// כשהטלפון מונח בצד. רון: "מאשר, לכל הסרטונים". בעצירה, בסוף ובעזיבת השיעור
// הבקשה משתחררת, והטלפון חוזר להתנהג כרגיל. הטלפון עצמו מבטל אותה כשיוצאים
// מהאפליקציה, ולכן בחזרה היא מתחדשת אם הסרטון עדיין רץ. בלי תמיכה בדפדפן, כלומר
// אייפון לפני 16.4 או אפליקציה מותקנת באייפון לפני 18.4, שום דבר לא משתנה.
function makeWakeKeeper(nav, doc) {
  let sentinel = null, pending = false, want = false;
  const grab = () => {
    if (!want || sentinel || pending) return;
    try {
      if (!nav || !nav.wakeLock || typeof nav.wakeLock.request !== "function") return;
      if (!doc || doc.visibilityState !== "visible") return;
      pending = true;
      Promise.resolve(nav.wakeLock.request("screen")).then((s) => {
        pending = false;
        if (!s) return;
        if (!want) { try { Promise.resolve(s.release()).catch(() => {}); } catch (e) {} return; }
        sentinel = s;
        try { s.addEventListener("release", () => { if (sentinel === s) sentinel = null; }); } catch (e) {}
      }, () => { pending = false; });
    } catch (e) { pending = false; }
  };
  const drop = () => { const s = sentinel; sentinel = null; if (s) { try { Promise.resolve(s.release()).catch(() => {}); } catch (e) {} } };
  const onVis = () => { if (doc.visibilityState === "visible") grab(); };
  try { doc.addEventListener("visibilitychange", onVis); } catch (e) {}
  return {
    play() { want = true; grab(); },
    stop() { want = false; drop(); },
    dispose() { want = false; drop(); try { doc.removeEventListener("visibilitychange", onVis); } catch (e) {} },
    held: () => !!sentinel,
  };
}

function BunnyPlayer({ videoId, C, font, onReach80, onStart }) {
  const [url, setUrl] = useState(null);
  const [err, setErr] = useState(false);
  const liveRef = useRef(true);
  const iframeRef = useRef(null);
  const boxRef = useRef(null);
  // watch-tracking refs (do not trigger re-render)
  const durationRef = useRef(0);
  const watchedRef = useRef(0);     // cumulative real seconds watched
  const lastTimeRef = useRef(null); // previous currentTime seen
  const firedRef = useRef(false);   // 80% already reported
  const reachCbRef = useRef(onReach80);
  const startCbRef = useRef(onStart);
  const startedRef = useRef(false); // "she pressed play", reported once
  const playerRef = useRef(null);
  useEffect(() => { reachCbRef.current = onReach80; }, [onReach80]);
  useEffect(() => { startCbRef.current = onStart; }, [onStart]);

  useEffect(() => {
    liveRef.current = true;
    setUrl(null); setErr(false);
    // Her email rides along so the server can check entitlement for the bonus lessons. It is
    // ignored for the 60 programme days, which every participant may watch.
    let em = "";
    try { em = localStorage.getItem("myprime_access_email") || ""; } catch (e) {}
    fetch(`/api/bunny-token?videoId=${encodeURIComponent(videoId)}${em ? `&email=${encodeURIComponent(em)}` : ""}`)
      .then((r) => r.json())
      .then((d) => { if (!liveRef.current) return; if (d && d.url) setUrl(d.url); else setErr(true); })
      .catch(() => { if (liveRef.current) setErr(true); });
    return () => { liveRef.current = false; };
  }, [videoId]);

  // Reset tracking whenever the video changes.
  useEffect(() => {
    durationRef.current = 0; watchedRef.current = 0; lastTimeRef.current = null; firedRef.current = false; startedRef.current = false;
  }, [videoId]);

  // Attach player.js and accumulate real watch time (seeks ignored).
  useEffect(() => {
    if (!url || !iframeRef.current) return;
    let player = null; let cancelled = false;
    const wake = makeWakeKeeper(typeof navigator !== "undefined" ? navigator : null, typeof document !== "undefined" ? document : null);
    let sawPlay = false;
    loadPlayerJs().then((playerjs) => {
      if (cancelled || !iframeRef.current) return;
      try {
        player = new playerjs.Player(iframeRef.current);
        playerRef.current = player;
        player.on("ready", () => {
          try { player.getDuration((dur) => { if (dur && dur > 0) durationRef.current = dur; }); } catch (e) {}
        });
        player.on("play", () => { sawPlay = true; wake.play(); });
        player.on("pause", () => wake.stop());
        player.on("ended", () => wake.stop());
        player.on("timeupdate", (data) => {
          const t = data && typeof data.seconds === "number" ? data.seconds : (typeof data === "number" ? data : null);
          if (t == null) return;
          // גיבוי לנגן שאינו שולח "play": ההתקדמות עצמה אומרת שהוא רץ.
          if (!sawPlay) wake.play();
          // A second of playback is enough to count as "she has seen it". Used only to stop
          // the bonus line nagging her on the diary card.
          if (!startedRef.current && t > 0) { startedRef.current = true; if (startCbRef.current) startCbRef.current(); }
          if (data && typeof data.duration === "number" && data.duration > 0) durationRef.current = data.duration;
          const prev = lastTimeRef.current;
          if (prev != null) {
            const delta = t - prev;
            // count only forward playback in small increments; ignore seeks/rewinds
            if (delta > 0 && delta <= SEEK_GAP) watchedRef.current += delta;
          }
          lastTimeRef.current = t;
          const dur = durationRef.current;
          if (!firedRef.current && dur > 0 && watchedRef.current >= dur * WATCH_THRESHOLD) {
            firedRef.current = true;
            if (reachCbRef.current) reachCbRef.current();
          }
        });
      } catch (e) {}
    }).catch(() => {});
    return () => { cancelled = true; wake.dispose(); try { if (player && player.off) { player.off("timeupdate"); player.off("ready"); player.off("play"); player.off("pause"); player.off("ended"); } } catch (e) {} };
  }, [url]);

  const box = { position: "relative", width: "100%", paddingTop: "56.25%", borderRadius: 14, overflow: "hidden", background: "#000", marginBottom: 16 };
  if (err) return (<div style={{ ...box, paddingTop: 0, background: C.bg, display: "flex", alignItems: "center", justifyContent: "center", padding: "22px 16px", textAlign: "center" }}><span style={{ fontSize: 14.5, color: C.sub, fontFamily: font, lineHeight: 1.6 }}>לא הצלחנו לטעון את הסרטון כרגע. נסי לרענן את האפליקציה בעוד רגע.</span></div>);
  if (!url) return (<div style={{ ...box, display: "flex", alignItems: "center", justifyContent: "center" }}><span style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", color: "#fff" }}><Loader size={26} className="spin" /></span></div>);
  return (<>
    <div style={{ fontSize: 14, fontWeight: 700, color: C.brandD, marginBottom: 6, display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap", lineHeight: 1.6 }}>
      <span>לחצי</span><Play size={15} /><span>לצפייה, ולאחר מכן לחצי על</span><Maximize2 size={15} /><span>הגדלת המסך</span>
    </div>
    {/* **הסרטון נפתח מושתק, וזה הדפדפן ולא אנחנו.** שתי משתתפות עם סמסונג לא מצאו
        את הכפתור, ורון ביקש שההנחיה תהיה מפורשת: על מה מקישים, ובאיזה סדר. השורה
        הזאת יושבת מתחת לכל סרטון, כי ההדרכה מוצגת פעם אחת ביום הראשון והבעיה
        קורית בשבוע השלישי. */}
    {/* v9.29: טקסט רציף עם הסמל בתוכו. ב-flex הסמל ירד לשורה משלו (רון, 18.12). המילה "על", הסמל והנקודה לא נשברים. */}
    <div style={{ fontSize: 14, color: C.sub, marginBottom: 10, lineHeight: 1.6 }}>
      <b>אין קול?</b> הגבירי בכפתורי הקול שבצד הטלפון. אם עדיין שקט, הקישי פעם אחת על הסרטון ואז <span data-mute-tail style={{ whiteSpace: "nowrap" }}>על <VolumeX size={15} style={{ verticalAlign: "-2px" }} />.</span>
    </div>
    <div ref={boxRef} style={box}><iframe ref={iframeRef} src={url} loading="lazy" allow="accelerometer; gyroscope; autoplay; encrypted-media; picture-in-picture" allowFullScreen style={{ position: "absolute", inset: 0, width: "100%", height: "100%", border: "none" }} title="סרטון" /></div>
  </>);
}



export function ContentDayCard({ week, dow, C, font, onOpen, glow }) {
  const day = contentForDay(week, dow);
  if (!day) return null;
  const n = day.lessons.length;
  const track = tracksProgress(day);
  let doneCount = 0;
  if (track) {
    const done = loadStore(DONE_KEY);
    doneCount = day.lessons.reduce((s, _l, i) => s + (done[lessonKey(day.week, day.day, i)] ? 1 : 0), 0);
  }
  const pct = track && n > 0 ? Math.round(doneCount / n * 100) : 0;
  return (
    <div data-tut="contentcard" onClick={onOpen} role="button" aria-label="הסרטונים שלך היום"
      style={{ background: C.brandBg, border: `1.5px solid ${C.brand}`, borderRadius: 16, padding: "13px 14px", marginBottom: 14, cursor: "pointer", display: "flex", alignItems: "center", gap: 12, fontFamily: font }}>
      <div style={{ flexShrink: 0, display: "flex", flexDirection: "column", alignItems: "center", gap: 4 }}>
        <div style={{ width: 44, height: 44, borderRadius: 12, background: C.brand, display: "flex", alignItems: "center", justifyContent: "center", boxShadow: `0 3px 9px ${C.brand}55` }}><Film size={22} color="#fff" /></div>
        {track && (
          <div data-tut="contentbar" style={{ width: 44, height: 5, borderRadius: 999, background: "#ffffff", overflow: "hidden", boxShadow: `inset 0 0 0 1px ${C.brand}22` }}>
            <div style={{ height: "100%", width: `${pct}%`, background: "#4E9E76", borderRadius: 999, transition: "width .3s" }} />
          </div>
        )}
      </div>
      <div style={{ flex: 1, minWidth: 0, textAlign: "right" }}>
        <div style={{ fontSize: 20, fontWeight: 700, color: C.brandD, lineHeight: 1.4 }}>הסרטונים שלך היום</div>
        <div style={{ fontSize: 15, color: C.brandD, marginTop: 3 }}>{day.theme ? day.theme + " · " : ""}{track ? `${doneCount}/${n}` : `${n} ${n === 1 ? "פריט" : "פריטים"}`}</div>
        {glow && hasGlow() && !glowStarted() && <div style={{ fontSize: 14, color: C.brandD, marginTop: 4, lineHeight: 1.45 }}>{GLOW_CARD_LINE}</div>}
      </div>
      <ChevronLeft size={20} color={C.brand} style={{ flexShrink: 0 }} />
    </div>
  );
}

export function ContentModule({ week, dow, todayWeek, todayDow, C, font, onClose, onTourEvent, glow, glowFull = false, backRef, startGlow = false , onGlowStart, solo = false, onSettings }) {
  const allDays = CONTENT_DAYS;
  // מי שקיבלה את הקורס המלא רואה אותו במקום שלושת החינמיים, ולא לצידם: שלושתם
  // חלק ממנו. החלטת רון, 9 בספטמבר 2026.
  const showFull = !!glowFull && hasGlowFull();
  const showGlow = showFull || (!!glow && hasGlow());
  const glowDay = showFull ? GLOW_FULL_DAY : GLOW_DAY;
  // Saturday carries day-of-week 0, and "everything up to today" then matches nothing, so the
  // whole current week vanished from "כל התוכנית" - on the Saturday of week 1 the screen was
  // empty. Shabbat reads as Friday here, the same way the tracker already treats it.
  const openDow = todayDow === 0 ? 6 : todayDow;
  const isOpenDay = (w, d) => (w < todayWeek) || (w === todayWeek && d <= openDow);
  const openDaysList = allDays.filter((dd) => isOpenDay(dd.week, dd.day)).slice().sort((a, b) => a.week - b.week || a.day - b.day);
  const openWeeks = [...new Set(openDaysList.map((dd) => dd.week))].sort((a, b) => a - b);
  const todayDay = contentForDay(week, dow);

  const [done, setDone] = useState({});
  const [fav, setFav] = useState({});
  const [zoomPage, setZoomPage] = useState(null); // page image opened full-screen
  const [morning, setMorning] = useState(""); // v9.39: הודעת הבוקר הפתוחה, או ריק
  // Zoom happens inside ZoomViewer (transform on the image), so the app-wide
  // pinch lock can stay on and the top/bottom bars are never scaled.
  useEffect(() => { setDone(loadStore(DONE_KEY)); setFav(loadStore(FAV_KEY)); }, []);

  // Opened straight onto the bonus list. A woman who has not started yet has nothing at all
  // unlocked, so the ordinary "today" view would be an empty screen and read as broken. The
  // bonus chip hides the week row anyway, because the bonus belongs to no week.
  // solo = קונת קורס האיפור לבדו, בלי 360. אין לה ימים, אין תוכנית ואין לשוניות,
  // ולכן המסך נפתח על הקורס ונשאר עליו. `setView` נחסם במקום לסנן כל מסלול בנפרד,
  // כדי שגם חזרה משיעור וגם מצב ישן שנשמר לא יוכלו להוציא אותה משם.
  const [view, setViewRaw] = useState(solo || startGlow ? "glow" : "today");
  const setView = (v) => setViewRaw(solo ? "glow" : v);
  const [openL, setOpenL] = useState(null); // {week, day, i, pagesOnly}
  const [origin, setOrigin] = useState("today");
  const [selWeek, setSelWeek] = useState(null);
  const [dayOpen, setDayOpen] = useState({});
  const [query, setQuery] = useState("");
  const [typeF, setTypeF] = useState("all");
  // איזה סעיף פתוח במסך של Glow. סגורים כברירת מחדל, כדי שכל הקורס ייראה במבט אחד.
  const [openSec, setOpenSec] = useState({});

  // The phone's back button, handed up to the app. Each level does exactly what its own
  // on-screen back arrow does, and the return value says whether the press was used up.
  // Without this the app only knew that the whole content screen was open, so one press
  // from inside a lesson shut all of it and landed her back on the diary, several screens
  // further back than she asked for.
  useEffect(() => {
    if (!backRef) return undefined;
    backRef.current = () => {
      if (morning) { setMorning(""); return true; }
      if (zoomPage) { setZoomPage(null); return true; }
      if (openL) { setOpenL(null); setView(origin); return true; }
      if (view === "search" || view === "fav") { setView("all"); return true; }
      return false;   // nothing left in here, so the app closes the screen itself
    };
    return () => { backRef.current = null; };
  }, [backRef, zoomPage, openL, view, origin, morning]);

  useEffect(() => {
    if (view === "all" && selWeek == null) {
      const wk = openWeeks.includes(todayWeek) ? todayWeek : (openWeeks[openWeeks.length - 1] || 1);
      setSelWeek(wk);
      // Nothing is expanded on arrival. Today's day used to open by itself, and on any day
      // it failed to match it stayed shut, so it read as random. She opens what she wants.
    }
  }, [view]);

  // Week 0 is the bonus. Guarded by showGlow as well, so that even a stale open-lesson state
  // cannot render a bonus lesson for a woman who is not marked for it.
  const dayByWD = (w, d) => (w === 0 ? (showGlow ? glowDay : null) : allDays.find((dd) => dd.week === w && dd.day === d));
  const isDone = (w, d, i) => !!done[lessonKey(w, d, i)];
  const isFav = (w, d, i) => !!fav[lessonKey(w, d, i)];
  const toggleDone = (w, d, i) => setDone((s) => { const n = { ...s }; const k = lessonKey(w, d, i); if (n[k]) delete n[k]; else n[k] = 1; saveStore(DONE_KEY, n); return n; });
  // Auto-complete: mark done without ever un-marking (re-watching keeps it done).
  const bumpView = (w, d, i) => {
    const v = loadStore(VIEWS_KEY);
    const k = lessonKey(w, d, i);
    v[k] = (v[k] || 0) + 1;
    saveStore(VIEWS_KEY, v);
  };
  const markDone = (w, d, i) => setDone((s) => { const k = lessonKey(w, d, i); if (s[k]) return s; const n = { ...s, [k]: 1 }; saveStore(DONE_KEY, n); return n; });
  const toggleFav = (w, d, i) => setFav((s) => { const n = { ...s }; const k = lessonKey(w, d, i); if (n[k]) delete n[k]; else n[k] = 1; saveStore(FAV_KEY, n); return n; });
  const dayDoneCount = (dd) => dd.lessons.reduce((s, _l, i) => s + (isDone(dd.week, dd.day, i) ? 1 : 0), 0);

  const flatOpen = [];
  openDaysList.forEach((dd) => dd.lessons.forEach((l, i) => flatOpen.push({ week: dd.week, day: dd.day, i, l })));
  const pageEntries = flatOpen.filter((x) => hasPages(x.l));
  const locLabel = (w, d, l) => `שבוע ${w} יום ${d} · ${typeMeta(l.type).label}`;

  const nextUp = (w, d, i) => {
    const dd = dayByWD(w, d);
    if (dd && dd.lessons[i + 1]) return { week: w, day: d, i: i + 1 };
    if (w === 0) return null; // the bonus is its own set: it never spills into the programme
    const pos = openDaysList.findIndex((x) => x.week === w && x.day === d);
    for (let j = pos + 1; j < openDaysList.length; j++) { if (openDaysList[j].lessons.length) return { week: openDaysList[j].week, day: openDaysList[j].day, i: 0 }; }
    return null;
  };

  const goLesson = (w, d, i, from, pagesOnly) => { setOrigin(from); setOpenL({ week: w, day: d, i, pagesOnly: !!pagesOnly }); if (onTourEvent) onTourEvent("openlesson"); };

  // Report tour-relevant view changes so a guided tour can follow the user's taps.
  useEffect(() => { if (onTourEvent) onTourEvent("contentopen"); }, []);
  useEffect(() => { if (onTourEvent) onTourEvent(view === "all" ? "tab-all" : view === "today" ? "tab-today" : null); }, [view]);

  const overlay = { position: "absolute", inset: 0, zIndex: 36, background: C.panel, display: "flex", flexDirection: "column", fontFamily: font, direction: "rtl" };
  const head = { display: "flex", alignItems: "center", justifyContent: "space-between", padding: "14px 16px", paddingTop: "max(14px, env(safe-area-inset-top, 0px) + 48px)", borderBottom: `1px solid ${C.line}`, flexShrink: 0 };
  const backBtn = { display: "flex", alignItems: "center", gap: 4, border: `1px solid ${C.line}`, background: C.panel, color: C.brandD, borderRadius: 999, padding: "7px 14px", fontSize: 15, fontWeight: 600, fontFamily: font, cursor: "pointer" };
  const closeBtn = { border: "none", background: "transparent", cursor: "pointer", color: C.faint, padding: 4 };
  const scroll = { flex: 1, overflowY: "auto", padding: "14px 16px calc(96px + env(safe-area-inset-bottom, 0px))" };
  const rowStyle = { display: "flex", alignItems: "center", gap: 10, border: `1px solid ${C.line}`, borderRadius: 14, padding: 13, marginBottom: 10, cursor: "pointer", background: C.panel };
  const iconWrap = { width: 44, height: 44, borderRadius: 12, background: C.brandBg, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 };

  // רון, 9 בספטמבר 2026: "שמת את גלו בתור איזשהו סעיף סינון, זה לא טוב. זה צריך
  // להיות למעלה בסרגל העליון... בלי להוסיף עוד שורה." ולכן כפתור שלישי בתוך אותו
  // סרגל, ומוצג רק למי שיש לה גישה.
  function Segmented() {
    const tabs = [["today", "היום"], ["all", "תוכנית מיי פריים"]];
    if (showGlow) tabs.push(["glow", null]);   // null = הלוגו עצמו, ולא טקסט
    return (
      <div style={{ display: "flex", gap: 4, background: C.bg, borderRadius: 12, padding: 4, marginBottom: 14 }}>
        {tabs.map(([id, lbl]) => (
          <button key={id} data-tut={`content-tab-${id}`} onClick={() => setView(id)} style={{ flex: id === "glow" ? 0.72 : 1, border: "none", cursor: "pointer", borderRadius: 9, padding: "10px 4px", fontFamily: font, fontSize: 16, fontWeight: 700, whiteSpace: "nowrap", display: "flex", alignItems: "center", justifyContent: "center", background: view === id ? C.panel : "transparent", color: view === id ? C.brandD : C.sub, boxShadow: view === id ? "0 1px 4px rgba(0,0,0,0.10)" : "none" }}>{lbl === null ? <img src={GLOW_LOGO} alt="Glow" style={{ height: 16, width: "auto", display: "block" }} /> : lbl}</button>
        ))}
      </div>
    );
  }

  // tint צובע את השורה בצבעי הקורס במקום בוורוד של מיי פריים. רון: "תגזור צבעים
  // מהלוגו בכל הסעיף של Glow." מחוץ לסעיף הזה לא מועבר כלום ושום דבר לא משתנה.
  function LessonRow({ w, d, l, i, from, tint }) {
    const tm = typeMeta(l.type);
    const meta = tm.label + (l.pdf || hasPages(l) ? " · כולל דף" : "");
    const trackD = tracksProgress(dayByWD(w, d));
    return (
      <div onClick={() => goLesson(w, d, i, from)} role="button" style={tint ? { ...rowStyle, border: `1px solid ${tint.line}` } : rowStyle}>
        <div style={tint ? { ...iconWrap, background: tint.bg } : iconWrap}><tm.Icon size={21} color={tint ? tint.ink : C.brand} /></div>
        <div style={{ flex: 1, minWidth: 0, textAlign: "right" }}>
          <div style={{ fontSize: 20, fontWeight: 700, color: C.ink, lineHeight: 1.35 }}>{l.title}</div>
          <div style={{ fontSize: 17, color: C.ink, marginTop: 4 }}>{meta}</div>
        </div>
        {trackD && isDone(w, d, i) && <Check size={20} color="#4E9E76" style={{ flexShrink: 0 }} />}
        <ChevronLeft size={18} color={tint ? tint.ink : C.faint} style={{ flexShrink: 0 }} />
      </div>
    );
  }

  function ResultRow({ w, d, l, i, from, pagesOnly, subtitle }) {
    const tm = typeMeta(l.type);
    return (
      <div onClick={() => goLesson(w, d, i, from, pagesOnly)} role="button" style={rowStyle}>
        <div style={iconWrap}><tm.Icon size={21} color={C.brand} /></div>
        <div style={{ flex: 1, minWidth: 0, textAlign: "right" }}>
          <div style={{ fontSize: 19, fontWeight: 700, color: C.ink, lineHeight: 1.35 }}>{l.title}</div>
          <div style={{ fontSize: 16, color: C.ink, marginTop: 4 }}>{subtitle || locLabel(w, d, l)}</div>
        </div>
        <ChevronLeft size={18} color={C.faint} style={{ flexShrink: 0 }} />
      </div>
    );
  }

  function PageImages({ l }) {
    if (!hasPages(l)) return null;
    return (
      <div style={{ marginBottom: 16 }}>
        <div style={{ fontSize: 13, color: C.faint, textAlign: "center", marginBottom: 7 }}>הקישי על הדף כדי להגדיל ולקרוא בנוחות</div>
        {l.pageImages.map((img, i) => (
          <div key={i} onClick={() => setZoomPage(PDF_BASE + img)} role="button" aria-label={`הגדלת עמוד ${i + 1}`} style={{ position: "relative", cursor: "pointer", marginBottom: 10 }}>
            <img src={PDF_BASE + img} alt={`עמוד ${i + 1}`} style={{ width: "100%", display: "block", borderRadius: 12 }} />
            <div style={{ position: "absolute", insetInlineEnd: 8, bottom: 8, background: "rgba(58,43,48,0.72)", color: "#fff", borderRadius: 999, padding: "5px 11px", fontSize: 12.5, fontWeight: 600, pointerEvents: "none" }}>להגדלה</div>
          </div>
        ))}
      </div>
    );
  }

  function ZoomViewer({ src, onClose }) {
    const [z, setZ] = useState(1);
    const [pan, setPan] = useState({ x: 0, y: 0 });
    const st = useRef(null);
    const clamp = (v) => Math.min(4, Math.max(1, v));
    const onStart = (e) => {
      if (e.touches.length === 2) {
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        st.current = { kind: "pinch", d: Math.hypot(dx, dy), z };
      } else if (e.touches.length === 1 && z > 1) {
        st.current = { kind: "pan", x: e.touches[0].clientX - pan.x, y: e.touches[0].clientY - pan.y };
      }
    };
    const onMove = (e) => {
      const c = st.current;
      if (!c) return;
      if (c.kind === "pinch" && e.touches.length === 2) {
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        const nz = clamp(c.z * (Math.hypot(dx, dy) / (c.d || 1)));
        setZ(nz);
        if (nz === 1) setPan({ x: 0, y: 0 });
      } else if (c.kind === "pan" && e.touches.length === 1) {
        setPan({ x: e.touches[0].clientX - c.x, y: e.touches[0].clientY - c.y });
      }
    };
    const onEnd = () => { st.current = null; };
    const reset = () => { setZ(1); setPan({ x: 0, y: 0 }); };
    return (
      <div style={{ position: "fixed", inset: 0, background: "#1E1518", zIndex: 90, display: "flex", flexDirection: "column", touchAction: "none" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 14px", paddingTop: "max(12px, env(safe-area-inset-top, 0px) + 52px)", color: "#fff", flexShrink: 0, gap: 10 }}>
          <button onClick={onClose} style={{ border: "none", background: "#fff", color: "#1E1518", borderRadius: 999, padding: "9px 18px", fontSize: 15, fontWeight: 700, fontFamily: font, cursor: "pointer", display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}><X size={18} /> סגירה</button>
          {z > 1 && <button onClick={reset} style={{ border: "1px solid rgba(255,255,255,0.5)", background: "transparent", color: "#fff", borderRadius: 999, padding: "8px 14px", fontSize: 13.5, fontWeight: 600, fontFamily: font, cursor: "pointer", flexShrink: 0 }}>גודל רגיל</button>}
        </div>
        <div onTouchStart={onStart} onTouchMove={onMove} onTouchEnd={onEnd} onTouchCancel={onEnd}
          style={{ flex: 1, overflow: "hidden", display: "flex", alignItems: "center", justifyContent: "center", padding: 8 }}>
          <img src={src} alt="" draggable={false} style={{ width: "100%", display: "block", transform: `translate(${pan.x}px, ${pan.y}px) scale(${z})`, transformOrigin: "center center", transition: st.current ? "none" : "transform .18s ease-out", willChange: "transform" }} />
        </div>
        <div style={{ display: "flex", justifyContent: "center", gap: 10, padding: "8px 14px max(12px, env(safe-area-inset-bottom, 0px))", flexShrink: 0 }}>
          <button onClick={() => setZ((v) => clamp(v - 0.5))} aria-label="הקטנה" style={{ border: "none", background: "rgba(255,255,255,0.16)", color: "#fff", borderRadius: 999, width: 46, height: 40, fontSize: 22, fontFamily: font, cursor: "pointer" }}>-</button>
          <button onClick={() => setZ((v) => clamp(v + 0.5))} aria-label="הגדלה" style={{ border: "none", background: "rgba(255,255,255,0.16)", color: "#fff", borderRadius: 999, width: 46, height: 40, fontSize: 22, fontFamily: font, cursor: "pointer" }}>+</button>
          <button onClick={onClose} style={{ border: "none", background: "rgba(255,255,255,0.16)", color: "#fff", borderRadius: 999, padding: "0 18px", height: 40, fontSize: 14.5, fontWeight: 600, fontFamily: font, cursor: "pointer" }}>חזרה לדף</button>
        </div>
      </div>
    );
  }

  function DeviceGuide({ g }) {
    // Three collapsible cards: her own phone opens first, the others are one tap away.
    const iosFirst = /iphone|ipad|ipod/i.test((typeof navigator !== "undefined" && navigator.userAgent) || "");
    const [open, setOpen] = useState(iosFirst ? "ios" : "android");
    const toggle = (k) => setOpen(open === k ? null : k);
    // A step's text is a string, a {b,t} pair, or a list of those - the list is what lets a
    // sentence bold something in the middle or at the end, not only its opening words.
    const rich = (t) => {
      if (typeof t === "string") return t;
      if (Array.isArray(t)) return t.map((x, i) => <React.Fragment key={i}>{rich(x)}</React.Fragment>);
      return (<>{t.b ? <b style={{ color: C.brandD }}>{t.b}</b> : null}{t.t}</>);
    };

    const Steps = ({ d }) => (
      <div style={{ paddingTop: 4 }}>
        {(d.steps || []).map((st, i) => (
          <div key={i} style={{ display: "flex", gap: 11, alignItems: "flex-start", marginBottom: 16 }}>
            <div style={{ width: 30, height: 30, borderRadius: 999, background: C.brand, color: "#fff", fontSize: 16, fontWeight: 700, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, marginTop: 2 }}>{i + 1}</div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 18, color: C.ink, lineHeight: 1.8, display: "flex", alignItems: "center", gap: 9, flexWrap: "wrap" }}>
                {st.appIcon && <img src={PDF_BASE + st.appIcon} alt="" width={42} height={42} style={{ borderRadius: 10, display: "block", flexShrink: 0, boxShadow: "0 1px 4px rgba(0,0,0,0.16)" }} />}
                <span>{rich(st.text)}</span>
              </div>
              {st.tip && <div style={{ fontSize: 16, color: C.sub, lineHeight: 1.7, marginTop: 5 }}>{st.tip}</div>}
              {st.img && <img src={PDF_BASE + st.img} alt="" style={{ width: "100%", display: "block", borderRadius: 12, marginTop: 10, border: `1px solid ${C.line}`, background: "#fff" }} />}
            </div>
          </div>
        ))}
      </div>
    );

    const Card = ({ id, label, children }) => (
      <div style={{ background: C.bg, borderRadius: 14, padding: 14, marginBottom: 10 }}>
        <div onClick={() => toggle(id)} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", cursor: "pointer", gap: 10 }}>
          <span style={{ fontSize: 17.5, fontWeight: 700, color: C.brandD }}>{label}</span>
          <ChevronDown size={21} color={C.sub} style={{ flexShrink: 0, transform: open === id ? "rotate(180deg)" : "none", transition: "transform .2s" }} />
        </div>
        {open === id && <div style={{ marginTop: 8 }}>{children}</div>}
      </div>
    );

    const AppList = ({ items, heading }) => (
      <div style={{ marginBottom: 12 }}>
        <div style={{ fontSize: 16.5, fontWeight: 700, color: C.ink, marginBottom: 7 }}>{heading}</div>
        {(items || []).map((a, i) => (
          <a key={i} href={a.url} target="_blank" rel="noreferrer" style={{ display: "flex", alignItems: "center", gap: 10, textDecoration: "none", border: `1px solid ${C.line}`, background: C.panel, borderRadius: 12, padding: "12px 13px", marginBottom: 8 }}>
            <div style={{ flex: 1, fontSize: 17, fontWeight: 600, color: C.brandD, textAlign: "right" }}>{a.label}</div>
            <ExternalLink size={17} color={C.brand} style={{ flexShrink: 0 }} />
          </a>
        ))}
      </div>
    );

    return (
      <div style={{ marginBottom: 18 }}>
        {g.title && <div style={{ fontSize: 21, fontWeight: 700, color: C.brandD, marginBottom: 8 }}>{g.title}</div>}
        {g.intro && g.intro.map((t, i) => (<div key={i} style={{ fontSize: 18, color: C.ink, lineHeight: 1.85, marginBottom: 10 }}>{rich(t)}</div>))}
        <div style={{ fontSize: 16.5, color: C.sub, lineHeight: 1.7, margin: "12px 0 10px" }}>בחרי את ההנחיות המתאימות לטלפון שלך:</div>

        {g.android && <Card id="android" label={g.android.label || "הנחיות לסמסונג / אנדרואיד"}><Steps d={g.android} /></Card>}
        {g.ios && <Card id="ios" label={g.ios.label || "הנחיות לאייפון"}><Steps d={g.ios} /></Card>}

        {((g.android && g.android.apps) || (g.ios && g.ios.apps)) && (
          <Card id="apps" label="אפליקציות חיצוניות מומלצות">
            <div style={{ fontSize: 17, color: C.ink, lineHeight: 1.8, marginBottom: 12 }}>אם תרצי, אפשר להוריד אפליקציה ייעודית למדידת צעדים:</div>
            {g.android && g.android.apps && <AppList items={g.android.apps} heading="למכשירי אנדרואיד" />}
            {g.ios && g.ios.apps && <AppList items={g.ios.apps} heading="לאייפון" />}
          </Card>
        )}
      </div>
    );
  }

  function DownloadBtn({ l }) {
    const items = (l.downloads && l.downloads.length) ? l.downloads : (l.pdf ? [{ label: "הורדת הדף", file: l.pdf }] : []);
    const [busy, setBusy] = useState("");
    const [dlErr, setDlErr] = useState("");
    if (!items.length) return null;
    const rowStyle = (i) => ({ display: "flex", alignItems: "center", gap: 12, textDecoration: "none", border: `1.5px solid ${C.brand}`, background: C.brandBg, borderRadius: 14, padding: "13px 14px", marginTop: i === 0 ? 4 : 10, cursor: "pointer", width: "100%", boxSizing: "border-box", fontFamily: "inherit", textAlign: "right" });
    const rowInner = (it) => (
      <>
        <div style={{ width: 42, height: 42, borderRadius: 11, background: C.brand, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}><FileText size={20} color="#fff" /></div>
        <div style={{ flex: 1, textAlign: "right", minWidth: 0 }}>
          <div style={{ fontSize: 16, fontWeight: 700, color: C.brandD }}>{it.label}</div>
          <div style={{ fontSize: 15, color: C.brandD }}>{busy === it.file ? "רגע, מכינה את הקובץ..." : DL_HINT}</div>
        </div>
        <Download size={20} color={C.brand} style={{ flexShrink: 0 }} />
      </>
    );
    // iOS: fetch the PDF and hand it to the native share sheet. Only the files array is passed,
    // because on iOS adding title/text makes file sharing fail.
    async function iosShare(it) {
      setDlErr(""); setBusy(it.file);
      try {
        const res = await fetch(PDF_BASE + it.file);
        if (!res.ok) throw new Error("fetch");
        const blob = await res.blob();
        const file = new File([blob], it.file, { type: "application/pdf" });
        if (!(navigator.canShare && navigator.canShare({ files: [file] }))) throw new Error("unsupported");
        await navigator.share({ files: [file] });
      } catch (e) {
        if (!(e && e.name === "AbortError")) setDlErr("לא הצלחנו לשמור את הקובץ. אפשר לצפות בדף כאן באפליקציה.");
      } finally {
        setBusy("");
        // The iOS share sheet shrinks the visual viewport like a keyboard, and iOS does not
        // reliably fire a resize when it closes - the app frame stayed at half height with the
        // bottom bar stranded in the middle. Ask App.jsx to measure the screen again.
        try { if (typeof window !== "undefined" && typeof window.__mpRemeasure === "function") window.__mpRemeasure(); } catch (e2) {}
      }
    }
    return (
      <div>
        {items.map((it, i) => (
          isIOS() ? (
            <button key={i} type="button" onClick={() => iosShare(it)} disabled={!!busy} style={rowStyle(i)}>{rowInner(it)}</button>
          ) : (
            <a key={i} href={PDF_BASE + it.file} download={it.file} rel="noreferrer" style={rowStyle(i)}>{rowInner(it)}</a>
          )
        ))}
        {dlErr && <div style={{ fontSize: 14, color: C.brandD, background: C.brandBg, borderRadius: 12, padding: "10px 12px", marginTop: 8 }}>{dlErr}</div>}
      </div>
    );
  }

  // ---------- LESSON DETAIL / PAGE VIEW ----------
  if (openL) {
    const dd = dayByWD(openL.week, openL.day);
    const l = dd && dd.lessons[openL.i];
    if (l) {
      const tm = typeMeta(l.type);
      const track = tracksProgress(dd);
      const nu = nextUp(openL.week, openL.day, openL.i);
      const nuLesson = nu ? dayByWD(nu.week, nu.day).lessons[nu.i] : null;
      const dOn = isDone(openL.week, openL.day, openL.i);
      const fOn = isFav(openL.week, openL.day, openL.i);
      const backLabel = openL.pagesOnly ? "חזרה לדפים" : origin === "today" ? "חזרה לסרטונים שלך היום" : origin === "all" ? "חזרה לכל התוכנית" : origin === "glow" ? "חזרה לשיעורי Glow" : origin === "fav" ? "חזרה למועדפים" : "חזרה לחיפוש";

      if (openL.pagesOnly) {
        // Minimal page view: only the page images + download. No video, no rest.
        return (
          <div style={overlay}>
            <div style={head}><button onClick={() => { setOpenL(null); setView(origin); }} style={backBtn}><ChevronRight size={18} /> {backLabel}</button><button onClick={onClose} aria-label="סגירה" style={closeBtn}><X size={22} /></button></div>
            <div style={scroll}>
              <div style={{ fontSize: 24, fontWeight: 700, color: C.ink, lineHeight: 1.3, marginBottom: 16 }}>{l.title}</div>
              <PageImages l={l} />
              <DownloadBtn l={l} />
            </div>
            {zoomPage && <ZoomViewer src={zoomPage} onClose={() => setZoomPage(null)} />}
          </div>
        );
      }

      const statusBtn = (on, onClick, onColor, offColor, icon, labelOn, labelOff) => (
        <button onClick={onClick} style={{ flex: 1, borderRadius: 12, padding: "11px 8px", fontSize: 15.5, fontWeight: 700, fontFamily: font, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 7, border: on ? "none" : `1.5px solid ${offColor}`, background: on ? onColor : C.panel, color: on ? "#fff" : offColor }}>{icon}{on ? labelOn : labelOff}</button>
      );

      return (
        <div style={overlay}>
          <div style={head}><button onClick={() => { setOpenL(null); setView(origin); }} style={backBtn}><ChevronRight size={18} /> {backLabel}</button><button onClick={onClose} aria-label="סגירה" style={closeBtn}><X size={22} /></button></div>
          <div style={scroll}>
            <div style={{ fontSize: 26, fontWeight: 700, color: C.ink, lineHeight: 1.3, marginBottom: 6 }}>{l.title}</div>
            <div style={{ fontSize: 16, color: C.sub, marginBottom: 14 }}>שיעור {openL.i + 1} מתוך {dd.lessons.length} · {tm.label}</div>

            <div style={{ display: "flex", gap: 10, marginBottom: 20 }}>
              {track && <div data-tut="lesson-done" style={{ flex: 1, display: "flex" }}>{statusBtn(dOn, () => toggleDone(openL.week, openL.day, openL.i), "#4E9E76", C.brand, <Check size={18} />, "הושלם", "סמני כהושלם")}</div>}
              <div data-tut="lesson-fav" style={{ flex: 1, display: "flex" }}>{statusBtn(fOn, () => toggleFav(openL.week, openL.day, openL.i), "#D7263D", "#D7263D", <Heart size={18} fill={fOn ? "#fff" : "none"} />, "במועדפים", "סמני כמועדף")}</div>
            </div>

            {l.text && l.text.length > 0 && (
              <div style={{ fontSize: 18, color: C.ink, lineHeight: 1.85, marginBottom: 20 }}>
                {l.text.map((p, i) => (<div key={i} style={{ marginBottom: 10 }}>{p}</div>))}
              </div>
            )}

            {l.videoId && <div data-tut="lessonplayer"><BunnyPlayer videoId={l.videoId} C={C} font={font} onReach80={track ? () => { bumpView(openL.week, openL.day, openL.i); markDone(openL.week, openL.day, openL.i); } : undefined} onStart={openL.week === 0 ? () => { markGlowStarted(); if (onGlowStart) onGlowStart(); } : undefined} /></div>}
            {l.sections && l.sections.map((sec, si) => (
              <div key={si} style={{ marginBottom: 20 }}>
                {sec.h && <div style={{ fontSize: 21, fontWeight: 700, color: C.brandD, marginBottom: 8 }}>{sec.h}</div>}
                {(sec.p || []).map((t, i) => (
                  <div key={i} style={{ fontSize: 18, color: C.ink, lineHeight: 1.85, marginBottom: 10 }}>
                    {typeof t === "string" ? t : (<><b style={{ color: C.brandD }}>{t.b}</b>{t.t}</>)}
                  </div>
                ))}
                {(sec.list || []).length > 0 && (
                  <div style={{ marginTop: 2 }}>
                    {sec.list.map((li, i) => (
                      <div key={i} style={{ display: "flex", gap: 9, alignItems: "flex-start", marginBottom: 8 }}>
                        <span style={{ color: C.brand, fontSize: 20, lineHeight: 1.4, flexShrink: 0 }}>•</span>
                        <span style={{ fontSize: 18, color: C.ink, lineHeight: 1.8 }}>{typeof li === "string" ? li : (<><b style={{ color: C.brandD }}>{li.b}</b> {li.t}</>)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
            {l.guide && <DeviceGuide g={l.guide} />}
            {l.image && (<div style={{ borderRadius: 14, overflow: "hidden", marginBottom: 16 }}><img src={l.image} alt={l.title} style={{ width: "100%", display: "block", borderRadius: 14 }} /></div>)}
            <PageImages l={l} />

            {l.links && l.links.length > 0 && (
              <div style={{ marginTop: 4, marginBottom: 8 }}>
                <div style={{ fontSize: 15, fontWeight: 700, color: C.ink, marginBottom: 10 }}>לינקים לציוד:</div>
                {l.links.map((lk, i) => (
                  <a key={i} href={lk.url} target="_blank" rel="noreferrer" style={{ display: "flex", alignItems: "center", gap: 12, textDecoration: "none", border: `1.5px solid ${C.line}`, background: C.bg, borderRadius: 14, padding: "13px 14px", marginBottom: 10 }}>
                    <div style={{ width: 42, height: 42, borderRadius: 11, background: C.brandBg, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}><ExternalLink size={20} color={C.brand} /></div>
                    <div style={{ flex: 1, textAlign: "right" }}><div style={{ fontSize: 16, fontWeight: 600, color: C.ink }}>{lk.label}</div><div style={{ fontSize: 15, color: C.sub }}>לחצי לפתיחה</div></div>
                    <ExternalLink size={18} color={C.faint} style={{ flexShrink: 0 }} />
                  </a>
                ))}
              </div>
            )}

            <DownloadBtn l={l} />

            {nu && nuLesson && (
              <div onClick={() => setOpenL({ week: nu.week, day: nu.day, i: nu.i, pagesOnly: false })} role="button" style={{ marginTop: 16, border: `1px solid ${C.line}`, borderRadius: 14, padding: "12px 14px", cursor: "pointer", display: "flex", alignItems: "center", gap: 12, background: C.bg }}>
                <div style={{ flex: 1, minWidth: 0, textAlign: "right" }}><div style={{ fontSize: 14, color: C.sub, marginBottom: 2 }}>הבא בתור</div><div style={{ fontSize: 17, fontWeight: 700, color: C.ink, lineHeight: 1.35 }}>{nuLesson.title}</div></div>
                <ChevronLeft size={20} color={C.brand} style={{ flexShrink: 0 }} />
              </div>
            )}
          </div>
          {zoomPage && <ZoomViewer src={zoomPage} onClose={() => setZoomPage(null)} />}
        </div>
      );
    }
  }

  // ---------- FAVORITES ----------
  if (view === "fav") {
    const favList = flatOpen.filter((x) => isFav(x.week, x.day, x.i));
    return (
      <div style={overlay}>
        <div style={head}><button onClick={() => setView("all")} style={backBtn}><ChevronRight size={18} /> חזרה לכל התוכנית</button><button onClick={onClose} aria-label="סגירה" style={closeBtn}><X size={22} /></button></div>
        <div style={scroll}>
          <div style={{ fontSize: 24, fontWeight: 800, color: C.ink, marginBottom: 14 }}>המועדפים שלי</div>
          {favList.length === 0 ? <div style={{ fontSize: 17, color: C.ink, textAlign: "center", padding: "26px 14px", lineHeight: 1.7 }}>עדיין אין מועדפים. סמני "מועדף" בתוך שיעור והם יופיעו כאן 💜</div> : favList.map((x) => <ResultRow key={lessonKey(x.week, x.day, x.i)} w={x.week} d={x.day} l={x.l} i={x.i} from="fav" />)}
        </div>
      </div>
    );
  }

  // ---------- SEARCH ----------
  if (view === "search") {
    const q = query.trim();
    const results = q ? flatOpen.filter((x) => (x.l.title || "").includes(q)) : [];
    return (
      <div style={overlay}>
        <div style={head}><button onClick={() => setView("all")} style={backBtn}><ChevronRight size={18} /> חזרה לכל התוכנית</button><button onClick={onClose} aria-label="סגירה" style={closeBtn}><X size={22} /></button></div>
        <div style={scroll}>
          <div style={{ position: "relative", marginBottom: 14 }}>
            <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="חיפוש שיעור..." style={{ width: "100%", boxSizing: "border-box", fontFamily: font, fontSize: 17, color: C.ink, background: C.bg, border: `1.5px solid ${C.line}`, borderRadius: 12, padding: "12px 42px 12px 14px", direction: "rtl" }} />
            <Search size={19} color={C.faint} style={{ position: "absolute", right: 14, top: 13 }} />
          </div>
          {q && results.length === 0 && <div style={{ fontSize: 16, color: C.ink, textAlign: "center", padding: "22px 14px" }}>לא נמצאו שיעורים עבור "{q}".</div>}
          {results.map((x) => <ResultRow key={lessonKey(x.week, x.day, x.i)} w={x.week} d={x.day} l={x.l} i={x.i} from="search" />)}
        </div>
      </div>
    );
  }

  // ראש המסך של קונת הקורס לבדו. אין לה סרגל תחתון וגם לא לשוניות, כי יש לה
  // מסך אחד, וסרגל היה מציע לה לבחור בין המסך שהיא כבר נמצאת בו לבין כלום.
  // ההגדרות יושבות בגלגל שבפינת התמונה.
  function SoloHead() {
    const list = showFull ? GLOW_FULL_DAY : GLOW_DAY;
    const watched = list.lessons.reduce((n, _l, i) => n + (isDone(0, 0, i) ? 1 : 0), 0);
    return (
      <div>
        <div style={{ position: "relative" }}>
          <img src={GLOW_HERO} alt={GLOW_FULL_TITLE} style={{ display: "block", width: "100%", height: "auto" }} />
          {onSettings && (
            <button onClick={onSettings} aria-label="הגדרות" style={{ position: "absolute", top: "max(12px, env(safe-area-inset-top, 0px))", left: 12, width: 38, height: 38, borderRadius: 999, border: "none", cursor: "pointer", background: "rgba(255,255,255,0.92)", color: GLOW_C.ink, boxShadow: "0 2px 8px rgba(44,27,52,0.2)", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <Settings size={20} />
            </button>
          )}
        </div>
        {/* אין לה יומן, אין ימים ואין לוח, ולכן המספר הוא ההתמצאות היחידה שלה
            בקורס, ושמונת הסעיפים סגורים בפתיחה. **אינו מוצג כל עוד היא על אפס**,
            כי ביום הראשון "0 מתוך 28" הוא הדבר היחיד שהיא רואה. */}
        {watched > 0 && (
          <div style={{ fontSize: 16, fontWeight: 700, color: GLOW_C.ink, padding: "14px 16px 12px", lineHeight: 1.5 }}>
            צפית ב-{watched} מתוך {list.lessons.length} שיעורים
          </div>
        )}
      </div>
    );
  }

  // ---------- ALL PROGRAM ----------
  if (view === "glow") {
    return (
      <div style={overlay}>
        {!solo && <div style={head}><span style={{ fontSize: 16.5, fontWeight: 700, color: C.brandD }}>התוכן שלי</span><button onClick={onClose} aria-label="סגירה" style={closeBtn}><X size={22} /></button></div>}
        <div style={solo ? { ...scroll, padding: "0 0 calc(28px + env(safe-area-inset-bottom, 0px))" } : scroll}>
          {solo ? <SoloHead /> : <Segmented />}
          <div style={solo ? { padding: "0 16px" } : null}>
          <div hidden={solo} style={{ display: "flex", alignItems: "center", gap: 9, marginBottom: 16, flexWrap: "wrap" }}>
            {/* הכותרת נשארת בדיוק כפי שאושרה, והלוגו יושב במקום המילה Glow שבתוכה
                ולא לפניה. לכן היא מפוצלת סביב המילה ולא נכתבת מחדש. */}
            {(showFull ? GLOW_FULL_TITLE : GLOW_TITLE).split("Glow").map((part, k) => (
              <React.Fragment key={k}>
                {k > 0 && <img src={GLOW_LOGO} alt="Glow" style={{ height: 14, width: "auto", display: "block" }} />}
                {part.trim() && <span style={{ fontSize: 19, fontWeight: 700, color: GLOW_C.ink, lineHeight: 1.4 }}>{part.trim()}</span>}
              </React.Fragment>
            ))}
          </div>
          {showFull
            ? GLOW_FULL_SECTIONS.map((sec) => {
                const open = !!openSec[sec.title];
                return (
                  // רון: "לא מספיק ברור שאלה ספריות שצריך ללחוץ והן נפתחות. אולי גם
                  // לשנות את הצבע ליותר בולט וחזק, ו**חץ למטה** גדול ועבה." ולכן הכותרת
                  // צבועה תמיד בצבע המותג, ולא רק כשהיא פתוחה, והחץ מסתובב בפתיחה.
                  <div key={sec.title} style={{ border: `1.5px solid ${GLOW_C.line}`, borderRadius: 14, marginBottom: 12, overflow: "hidden", background: C.panel, boxShadow: "0 1px 3px rgba(58,43,48,0.07)" }}>
                    <div role="button" onClick={() => setOpenSec((o) => ({ ...o, [sec.title]: !o[sec.title] }))}
                      style={{ display: "flex", alignItems: "center", gap: 11, padding: "15px 14px", cursor: "pointer", background: GLOW_C.bg }}>
                      <span style={{ fontSize: 26, lineHeight: 1, flexShrink: 0 }}>{sec.icon}</span>
                      <div style={{ flex: 1, minWidth: 0, textAlign: "right" }}>
                        <div style={{ fontSize: 19, fontWeight: 800, color: GLOW_C.ink, lineHeight: 1.3 }}>{sec.title}</div>
                        {sec.sub && <div style={{ fontSize: 13.5, color: C.sub, marginTop: 3, lineHeight: 1.4 }}>{sec.sub}</div>}
                      </div>
                      <span style={{ flexShrink: 0, width: 36, height: 36, borderRadius: "50%", background: GLOW_C.accent, display: "flex", alignItems: "center", justifyContent: "center", transform: open ? "rotate(180deg)" : "none", transition: "transform .18s" }}>
                        <ChevronDown size={24} strokeWidth={3} color="#fff" />
                      </span>
                    </div>
                    {open && <div style={{ padding: "4px 10px 6px", borderTop: `1.5px solid ${GLOW_C.line}` }}>{sec.idx.map((i) => <LessonRow key={"g" + i} w={0} d={0} l={GLOW_FULL_DAY.lessons[i]} i={i} from="glow" tint={GLOW_C} />)}</div>}
                  </div>
                );
              })
            : GLOW_DAY.lessons.map((l, i) => <LessonRow key={"g" + i} w={0} d={0} l={l} i={i} from="glow" tint={GLOW_C} />)}
          </div>
        </div>
      </div>
    );
  }

  if (view === "all") {
    const wk = selWeek == null ? (openWeeks[openWeeks.length - 1] || 1) : selWeek;
    const weekDays = openDaysList.filter((dd) => dd.week === wk);
    const isPdf = typeF === "pdf";
    const isMorning = typeF === "morning";
    // The bonus belongs to no week, so its chip hides the week row. Otherwise the same three
    // lessons would appear under every week and read as a bug.
    const visibleDays = isPdf ? [] : weekDays.filter((dd) => dd.lessons.some((l) => matchesChip(l, typeF)));
    const chips = FILTER_CHIPS;
    return (
      <div style={overlay}>
        {morning && <MorningSheet text={morning} C={C} font={font} onClose={() => setMorning("")} />}
        <div style={head}><span style={{ fontSize: 16.5, fontWeight: 700, color: C.brandD }}>התוכן שלי</span><button onClick={onClose} aria-label="סגירה" style={closeBtn}><X size={22} /></button></div>
        <div style={scroll}>
          <Segmented />
          <div style={{ display: "flex", gap: 10, marginBottom: 14 }}>
            <button onClick={() => setView("search")} style={{ flex: 1, border: `1.5px solid ${C.line}`, background: C.panel, color: C.brandD, borderRadius: 12, padding: "11px 8px", fontFamily: font, fontSize: 16, fontWeight: 700, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 8 }}><Search size={18} /> חיפוש</button>
            <button onClick={() => setView("fav")} style={{ flex: 1, border: `1.5px solid ${C.line}`, background: C.panel, color: C.brandD, borderRadius: 12, padding: "11px 8px", fontFamily: font, fontSize: 16, fontWeight: 700, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 8 }}><Heart size={18} /> המועדפים שלי</button>
          </div>

          {!isPdf && (
            <div style={{ display: "flex", gap: 8, overflowX: "auto", paddingBottom: 4, marginBottom: 14 }}>
              {openWeeks.map((w) => (<button key={w} onClick={() => setSelWeek(w)} style={{ flexShrink: 0, border: "none", cursor: "pointer", borderRadius: 999, padding: "8px 16px", fontFamily: font, fontSize: 16, fontWeight: 700, background: w === wk ? C.brand : C.bg, color: w === wk ? "#fff" : C.ink }}>שבוע {w}</button>))}
            </div>
          )}

          <div style={{ display: "flex", gap: 7, flexWrap: "wrap", marginBottom: 16 }}>
            {chips.map(([id, lbl]) => (<button key={id} onClick={() => setTypeF(id)} style={{ border: `1.5px solid ${typeF === id ? C.brand : C.line}`, cursor: "pointer", borderRadius: 999, padding: "6px 13px", fontFamily: font, fontSize: 15, fontWeight: 600, background: typeF === id ? C.brandBg : C.panel, color: typeF === id ? C.brandD : C.ink }}>{lbl}</button>))}
          </div>

          {isMorning ? (
            weekDays.filter((dd) => morningFor(dd.week, dd.day)).map((dd) => <MorningRow key={`m${dd.week}-${dd.day}`} text={morningFor(dd.week, dd.day)} C={C} font={font} label={`שבוע ${dd.week} יום ${dd.day}`} onOpen={() => setMorning(morningFor(dd.week, dd.day))} />)
          ) : isPdf ? (
            pageEntries.length === 0
              ? <div style={{ fontSize: 16, color: C.sub, textAlign: "center", padding: "22px 14px" }}>אין דפים זמינים עדיין.</div>
              : pageEntries.map((x) => <ResultRow key={lessonKey(x.week, x.day, x.i)} w={x.week} d={x.day} l={x.l} i={x.i} from="all" pagesOnly subtitle={`שבוע ${x.week} יום ${x.day} · ${x.l.pageImages.length} עמודים`} />)
          ) : (
            visibleDays.length === 0
              ? <div style={{ fontSize: 16, color: C.sub, textAlign: "center", padding: "22px 14px" }}>אין תוכן מסוג זה בשבוע {wk}.</div>
              : visibleDays.map((dd) => {
                const dk = `${dd.week}-${dd.day}`;
                // Closed by default, today's day included. She opens what she wants to see.
                // isCurrent only drives the "היום" badge. On Shabbat nothing is badged, which
                // is honest: no day of the week matches it.
                const isCurrent = dd.week === todayWeek && dd.day === todayDow;
                const opened = !!dayOpen[dk];
                const track = tracksProgress(dd);
                const shown = dd.lessons.map((l, i) => ({ l, i })).filter(({ l }) => matchesChip(l, typeF));
                return (
                  <div key={dk} style={{ border: `1px solid ${C.line}`, borderRadius: 16, marginBottom: 12, overflow: "hidden" }}>
                    <div onClick={() => setDayOpen((s) => ({ ...s, [dk]: !opened }))} role="button" style={{ display: "flex", alignItems: "center", gap: 10, padding: "14px 14px", cursor: "pointer", background: opened ? C.brandBg : C.panel }}>
                      <div style={{ flex: 1, minWidth: 0, textAlign: "right" }}>
                        <div style={{ fontSize: 19, fontWeight: 800, color: C.ink, display: "flex", alignItems: "center", gap: 8 }}>יום {dd.day}{isCurrent && <span style={{ fontSize: 13, fontWeight: 700, color: "#fff", background: C.brand, borderRadius: 999, padding: "2px 9px" }}>היום</span>}</div>
                        <div style={{ fontSize: 16, color: C.ink, marginTop: 3 }}>{dd.theme ? dd.theme + " · " : ""}{track ? `${dayDoneCount(dd)}/${dd.lessons.length} הושלמו` : `${dd.lessons.length} פריטים`}</div>
                      </div>
                      {opened ? <ChevronUp size={20} color={C.brand} style={{ flexShrink: 0 }} /> : <ChevronDown size={20} color={C.faint} style={{ flexShrink: 0 }} />}
                    </div>
                    {opened && <div style={{ padding: "12px 12px 4px" }}>{typeF === "all" && <MorningRow text={morningFor(dd.week, dd.day)} C={C} font={font} onOpen={() => setMorning(morningFor(dd.week, dd.day))} />}{shown.map(({ l, i }) => <LessonRow key={i} w={dd.week} d={dd.day} l={l} i={i} from="all" />)}</div>}
                  </div>
                );
              })
          )}
        </div>
      </div>
    );
  }

  // ---------- TODAY (default) ----------
  const track = tracksProgress(todayDay);
  const doneCount = todayDay ? todayDay.lessons.reduce((s, _l, i) => s + (isDone(todayDay.week, todayDay.day, i) ? 1 : 0), 0) : 0;
  return (
    <div style={overlay}>
      {morning && <MorningSheet text={morning} C={C} font={font} onClose={() => setMorning("")} />}
      <div style={head}><span style={{ fontSize: 16.5, fontWeight: 700, color: C.brandD }}>התוכן שלי</span><button onClick={onClose} aria-label="סגירה" style={closeBtn}><X size={22} /></button></div>
      <div style={scroll}>
        <Segmented />
        {!todayDay ? (
          <div style={{ fontSize: 16, color: C.sub, textAlign: "center", padding: "26px 14px", lineHeight: 1.7 }}>אין תוכן ליום הזה.<br />אפשר לעבור ל"כל התוכנית" למעלה 💜</div>
        ) : (
          <>
            <div style={{ background: `linear-gradient(135deg, ${C.brand}, ${C.brandD})`, borderRadius: 18, padding: "16px 16px 18px", color: "#fff", marginBottom: 14 }}>
              <div style={{ fontSize: 20, fontWeight: 800, lineHeight: 1.3 }}>הסרטונים שלך היום</div>
              <div style={{ fontSize: 17, opacity: 0.92, marginTop: 5 }}>שבוע {todayDay.week} יום {todayDay.day}{todayDay.theme ? " · " + todayDay.theme : ""}</div>
            </div>
            {track && (
              <div style={{ marginBottom: 14 }}>
                <div style={{ fontSize: 15, color: C.sub, marginBottom: 6 }}>{doneCount} מתוך {todayDay.lessons.length} הושלמו</div>
                <div style={{ height: 8, borderRadius: 999, background: C.line, overflow: "hidden" }}><div style={{ height: "100%", width: `${Math.round(doneCount / Math.max(1, todayDay.lessons.length) * 100)}%`, background: "#4E9E76", borderRadius: 999, transition: "width .3s" }} /></div>
              </div>
            )}
            <MorningRow text={morningFor(todayDay.week, todayDay.day)} C={C} font={font} onOpen={() => setMorning(morningFor(todayDay.week, todayDay.day))} />
            {todayDay.lessons.map((l, i) => <LessonRow key={i} w={todayDay.week} d={todayDay.day} l={l} i={i} from="today" />)}
          </>
        )}
        {showGlow && (
          <>
            <div style={{ borderTop: `1px solid ${C.line}`, margin: "20px 0 14px" }} />
            <div onClick={() => setView("glow")} role="button" style={rowStyle}>
              <div style={{ ...iconWrap, fontSize: 22 }}>{GLOW_EMOJI}</div>
              <div style={{ flex: 1, minWidth: 0, textAlign: "right" }}>
                <div style={{ fontSize: 18, fontWeight: 700, color: C.ink, lineHeight: 1.35 }}>{showFull ? GLOW_FULL_ROW : GLOW_ROW}</div>
              </div>
              <ChevronLeft size={18} color={C.faint} style={{ flexShrink: 0 }} />
            </div>
          </>
        )}
      </div>
      {zoomPage && <ZoomViewer src={zoomPage} onClose={() => setZoomPage(null)} />}
    </div>
  );
}

// Progress as plain numbers, for the office screen. Per programme day: how many lessons she
// finished out of how many exist. Plus video completions and repeat views. Nothing here says
// what she ate, what she weighs, or what she wrote.
// מסלולי ההמשך, v8.90: כמה אימוני כוח שונים היא הפעילה, לפי סרטוני האימון שסומנו
// כנצפו, בלי קשר למה שסימנה ביומן המעקב. החלטת רון. v8.91: גם אימוני המוביליטי נספרים,
// רון: "בטח שאימוני מוביליטי נספרים".
const STRENGTH_TITLE = /^אימון (מוביליטי )?(מס' )?\d+$/;
export function strengthWorkoutsDone() {
  const done = loadStore(DONE_KEY);
  let n = 0;
  CONTENT_DAYS.forEach((d) => (d.lessons || []).forEach((l, i) => {
    if (l.videoId && STRENGTH_TITLE.test((l.title || "").trim()) && done[lessonKey(d.week, d.day, i)]) n++;
  }));
  return n;
}

// מסלולי ההמשך, v8.93: כמה סרטונים בתוכנית היא סיימה, להישג החלופי "שיעורים".
export function videoLessonsDone() {
  const done = loadStore(DONE_KEY);
  let n = 0;
  CONTENT_DAYS.forEach((d) => (d.lessons || []).forEach((l, i) => {
    if (l.videoId && done[lessonKey(d.week, d.day, i)]) n++;
  }));
  return n;
}

export function usageSummary() {
  const done = loadStore(DONE_KEY);
  const views = loadStore(VIEWS_KEY);
  const days = {};
  let vDone = 0, vTotal = 0, vViews = 0;
  CONTENT_DAYS.forEach((d) => {
    const lessons = d.lessons || [];
    let n = 0;
    lessons.forEach((l, i) => {
      const k = lessonKey(d.week, d.day, i);
      if (done[k]) n++;
      if (l.videoId) { vTotal++; if (done[k]) vDone++; }
      vViews += views[k] || 0;
    });
    if (lessons.length) days[`${d.week}-${d.day}`] = [n, lessons.length];
  });
  // The bonus is counted on its own and is never folded into the numbers above. Mixed in it
  // would grow the denominator of "how much of the programme she watched", and every woman
  // who received the bonus would read as behind the rest in the office screen. Who is
  // watching the bonus is a different question, asked so the full Glow course can be
  // offered to exactly those women.
  // **הרשימה שלה ולא הרשימה שקיימת בקוד.** `hasGlowFull()` אומר רק שהקורס
  // אינו ריק, ולכן הוא נכון לכל אישה, וכך מי שיש לה את ארבעת שיעורי הדמו
  // דווחה מ-v6.96 כ"2 מתוך 28" במסך הניהול.
  let gDone = 0, gViews = 0;
  const gList = glowListFor();
  gList.lessons.forEach((l, i) => {
    const k = lessonKey(0, 0, i);
    if (done[k]) gDone++;
    gViews += views[k] || 0;
  });
  return {
    days, videosDone: vDone, videosTotal: vTotal, views: vViews,
    glowDone: gDone, glowTotal: gList.lessons.length, glowViews: gViews, glowStarted: glowStarted(),
  };
}
