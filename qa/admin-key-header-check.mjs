// מפתח המשרד גם בכותרת, ולא רק בכתובת. v8.85
//
//   node qa/admin-key-header-check.mjs
//
// צ'אט התמיכה שולח תשובות להערות עם קוד עובדת משלו, והכספת של הסביבה מזריקה מפתח רק
// בכותרת. מריצה את `api/admin.js` האמיתי מול Redis מדומה, בלי רשת.

let pass = 0, fail = 0;
const check = (n, c, extra) => { if (c) { pass++; console.log("  ✓ " + n); } else { fail++; console.log("  ✗ " + n + (extra ? "  → " + extra : "")); } };

process.env.ADMIN_KEY = "owner-key";
process.env.UPSTASH_REDIS_REST_URL = "https://redis.test";
process.env.UPSTASH_REDIS_REST_TOKEN = "t";

let store = {};
globalThis.fetch = async (url, opt) => {
  const u = String(url);
  if (u.indexOf("https://redis.test") !== 0) throw new Error("network " + u);
  const cmd = opt && opt.body ? JSON.parse(opt.body) : u.slice("https://redis.test/".length).split("/").map(decodeURIComponent);
  const c = String(cmd[0]).toUpperCase();
  const ok = (result) => ({ ok: true, json: async () => ({ result }) });
  if (c === "HGET" && cmd[1] === "admin:codes") return ok(cmd[2] === "support-code" ? JSON.stringify({ name: "תמיכה" }) : null);
  if (c === "HGET") return ok((store[cmd[1]] || {})[cmd[2]] ?? null);
  if (c === "HSET") { (store[cmd[1]] = store[cmd[1]] || {})[cmd[2]] = cmd[3]; return ok(1); }
  if (c === "HSCAN") return ok(["0", []]);
  return ok(null);
};

const mod = await import("../api/admin.js");
const handler = mod.default, keyOf = mod.keyOf;

async function call({ query = {}, headers = {}, method = "GET", body } = {}) {
  let code = 0, out = null;
  const res = { status(c) { code = c; return this; }, json(o) { out = o; return this; }, setHeader() {}, end() { return this; }, send(o) { out = o; return this; } };
  await handler({ method, query, headers, body }, res);
  return { code, out };
}

console.log("keyOf:");
check("מהכתובת", keyOf({ query: { key: "a" }, headers: {} }) === "a");
check("מ-x-admin-key", keyOf({ query: {}, headers: { "x-admin-key": "b" } }) === "b");
check("מ-Authorization: Bearer", keyOf({ query: {}, headers: { authorization: "Bearer c" } }) === "c");
check("הכתובת גוברת על הכותרת", keyOf({ query: { key: "a" }, headers: { "x-admin-key": "b" } }) === "a");
check("בלי כלום, ריק", keyOf({ query: {}, headers: {} }) === "");
check("Authorization שאינו Bearer אינו נקרא", keyOf({ query: {}, headers: { authorization: "Basic xyz" } }) === "");

console.log("\nבשרת:");
let r = await call({ query: { tracks: "" } });
check("בלי מפתח: 401", r.code === 401, r.code);
r = await call({ query: { tracks: "" }, headers: { "x-admin-key": "owner-key" } });
check("מפתח מנהל בכותרת פותח את הרשימה", r.code === 200 && r.out && r.out.ok, r.code);
r = await call({ query: { tracks: "" }, headers: { "x-admin-key": "nope" } });
check("מפתח שגוי בכותרת: 401", r.code === 401, r.code);
r = await call({ query: { key: "nope", tracks: "" }, headers: { "x-admin-key": "owner-key" } });
check("מפתח שגוי בכתובת אינו נעקף בכותרת", r.code === 401, r.code);

store = {};
r = await call({ method: "POST", query: {}, headers: { authorization: "Bearer support-code" },
  body: { email: "a@b.co", by: "מנהל", reply: { to: "n1", text: "שלום" } } });
const saved = JSON.parse((store["notes:replies"] || {})["a@b.co"] || "[]");
check("תשובה להערה עם קוד עובדת בכותרת נשמרת", r.code === 200 && r.out && r.out.ok && saved.length === 1, JSON.stringify(r));
check("ונרשמת בשם הקוד ולא במה שנשלח בגוף", saved[0] && saved[0].by === "תמיכה", saved[0] && saved[0].by);

console.log(`\n${pass} עברו, ${fail} נכשלו`);
process.exit(fail ? 1 : 0);
