// 🔢 اختيار نسخة واتساب ويب للاتصال (خطأ 405 = واتساب رفض نسخة المكتبة القديمة).
// مصادر (بالترتيب): WA_VERSION يدوي ← واتساب ويب (Baileys) ← sw.js مباشرة ← check-update ←
// آخر نسخة نجح بها اتصال (محفوظة بالقاعدة) أو النسخة المضمّنة (الأحدث) ← قائمة Baileys.
// ما نرجع لنسخة المكتبة الافتراضية أبداً إلا لو كل شي فشل (هي القديمة المرفوضة)
const { getDb } = require("./db");

const BUNDLED = [2, 3000, 1057620564]; // آخر نسخة شفناها مقبولة (من sw.js، 6 ديسمبر 2026)
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

let liveCache = null;
const LIVE_TTL_MS = 30 * 60 * 1000;
const toKey = (v) => v.join(".");
const rev = (v) => v[2];

async function fetchText(url, ms = 10000) {
  const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "*/*", "Accept-Language": "en-US,en;q=0.9" }, signal: AbortSignal.timeout(ms) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}
async function fromSwJs() {
  const t = await fetchText("https://web.whatsapp.com/sw.js");
  const m = t.match(/client_revision\\?["']?\s*[:=]\s*(\d{6,})/);
  if (!m) throw new Error("ما لقيت client_revision بـsw.js");
  return [2, 3000, parseInt(m[1], 10)];
}
async function fromCheckUpdate() {
  const j = JSON.parse(await fetchText("https://web.whatsapp.com/check-update?version=2.3000.0&platform=web"));
  const m = String(j.currentVersion || "").match(/^(\d+)\.(\d+)\.(\d+)$/);
  if (!m) throw new Error("رد check-update غير متوقع");
  return [+m[1], +m[2], +m[3]];
}

async function loadCached() {
  const db = getDb();
  if (!db) return null;
  try {
    const d = await db.collection("botMeta").findOne({ _id: "waVersion" });
    return d && Array.isArray(d.version) && d.version.length === 3 ? d.version : null;
  } catch (e) {
    return null;
  }
}
// أي نسخة حية أحدث من المحفوظة نخزنها (تفيدنا لو واتساب ويب حجبنا لاحقاً)
async function saveSeen(v) {
  const cur = await loadCached();
  if (!cur || rev(v) > rev(cur)) await saveGood(v);
}
// نحفظ النسخة اللي نجح بها الاتصال فعلاً (احتياط لو فشل الجلب لاحقاً)
async function saveGood(v) {
  const db = getDb();
  if (!db || !Array.isArray(v)) return;
  try {
    await db.collection("botMeta").updateOne({ _id: "waVersion" }, { $set: { version: v, at: Date.now() } }, { upsert: true });
  } catch (e) {
    /* غير مهم */
  }
}

// api: { fetchLatestWaWebVersion, fetchLatestBaileysVersion }, withTimeout: دالة المهلة. يرجع { cands:[{v,key,src}], errors:[] }
async function collect(api, withTimeout) {
  const cands = [];
  const errors = [];
  const add = (v, src) => {
    // نرفض النسخ القديمة جداً (مثل 2.2413.51 اللي يرجعها check-update): واتساب يرفضها بـ405
    if (Array.isArray(v) && v.length === 3 && v.every(Number.isFinite) && v[1] >= 3000 && v[2] >= 1e9 && !cands.some((c) => c.key === toKey(v))) cands.push({ v, key: toKey(v), src });
  };
  const env = String(process.env.WA_VERSION || "").match(/\d+/g);
  if (env && env.length === 3) add(env.map(Number), "WA_VERSION");
  const attempt = async (name, fn) => {
    try {
      return await fn();
    } catch (e) {
      errors.push(`${name}: ${(e && e.message) || e}`);
      return null;
    }
  };
  // كل إعادة اتصال تجلب النسخة من جديد = واتساب يرد 429 (Too Many Requests) على عناوين Render المشتركة.
  // فنحفظ آخر نسخة حية 30 دقيقة بالذاكرة ولا نجلب إلا بعدها
  if (liveCache && Date.now() - liveCache.at < LIVE_TTL_MS) add(liveCache.v, "واتساب ويب (محفوظة بالذاكرة)");
  else {
    let live = await attempt("واتساب ويب (Baileys)", async () => {
      if (!api.fetchLatestWaWebVersion) throw new Error("غير متوفرة");
      const r = await withTimeout(api.fetchLatestWaWebVersion(), 10000);
      if (!r || !r.version || r.error) throw new Error((r && r.error && (r.error.message || String(r.error))) || "فشل الجلب");
      return r.version;
    });
    if (!live) live = await attempt("sw.js", fromSwJs);
    if (live && live[1] >= 3000 && live[2] >= 1e9) {
      liveCache = { v: live, at: Date.now() };
      saveSeen(live);
      add(live, "واتساب ويب");
    }
  }
  // احتياطي: الأحدث بين المحفوظة بالقاعدة والمضمّنة
  const cached = await loadCached();
  const best = cached && rev(cached) > rev(BUNDLED) ? cached : BUNDLED;
  add(best, best === BUNDLED ? "نسخة احتياطية مضمّنة" : "آخر نسخة ناجحة محفوظة");
  if (best !== BUNDLED) add(BUNDLED, "نسخة احتياطية مضمّنة");
  const list = await attempt("قائمة Baileys", async () => {
    if (!api.fetchLatestBaileysVersion) throw new Error("غير متوفرة");
    const r = await withTimeout(api.fetchLatestBaileysVersion(), 8000);
    if (!r || !r.version || r.error) throw new Error("فشل الجلب");
    return r.version;
  });
  if (list) add(list, "قائمة Baileys");
  return { cands, errors };
}

module.exports = { collect, saveGood, _resetCache: () => { liveCache = null; }, BUNDLED, _fromSwJs: fromSwJs };
