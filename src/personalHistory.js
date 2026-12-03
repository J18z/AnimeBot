// سجل شخصي: أفضل 5 نتائج (أسرع وقت) حصل عليها كل شخص بكل فقرة — بعكس
// leaderboard.js اللي يحفظ سجل واحد بس لكل شخص (أفضل نتيجة عامة تنافسية)،
// هذا يحفظ تاريخ شخصي كامل لكل نتيجة سجّلها الشخص، عشان أمر .نقاطي يقدر
// يوريه أفضل 5 نقاط جابها هو بنفسه. تبقى بالذاكرة للسرعة، وتنحفظ بالخلفية
// بقاعدة البيانات (لو متوفرة)

const { getDb } = require("./db");

const POOL_TYPES = ["writing", "images", "questions", "counts", "dismantle", "reverse", "scramble", "repeat", "blur"];
const STORE_CAP = 10; // نحتفظ بأكثر من 5 داخلياً (هامش، مو ضروري فعلياً)
const DISPLAY_CAP = 5;

// userId -> { writing: [...], images: [...], questions: [...], counts: [...] }
const history = new Map();

function getUserBucket(userId) {
  if (!history.has(userId)) {
    history.set(userId, { writing: [], images: [], questions: [], counts: [], dismantle: [], reverse: [], scramble: [], repeat: [], blur: [] });
  }
  return history.get(userId);
}

// ✅ تجميع الكتابة لقاعدة البيانات (debounce): بدل ما نكتب لـMongoDB فورًا
// كل إجابة صحيحة (حذف+إدخال كامل، طلب شبكة حقيقي بنفس لحظة إرسال رد
// واتساب — يزاحمه على موارد السيرفر المحدودة وشكّل جزء من بطء عام لاحظه
// المستخدم بعد كذا أيام تشغيل)، ننتظر شوي من الهدوء (ما فيه إجابة جديدة
// لنفس الشخص/الفقرة) وبعدين نكتب مرة وحدة. البيانات بالذاكرة (history)
// تتحدث فورًا زي العادة — بس الكتابة الفعلية لقاعدة البيانات تتأجل وتتجمع
const PERSIST_DEBOUNCE_MS = 4000;
const pendingPersistTimers = new Map(); // "userId|poolType" -> timeout handle

function schedulePersist(userId, poolType) {
  const key = `${userId}|${poolType}`;
  const existing = pendingPersistTimers.get(key);
  if (existing) clearTimeout(existing);
  const timer = setTimeout(() => {
    pendingPersistTimers.delete(key);
    persistUserPool(userId, poolType);
  }, PERSIST_DEBOUNCE_MS);
  pendingPersistTimers.set(key, timer);
}

// يحفظ سجل شخص واحد بفقرة معينة بقاعدة البيانات (استبدال كامل، القائمة
// صغيرة أصلاً). ✅ نفس إصلاح لوحة الصدارة: حذف+إدخال بعملية وحدة
// (bulkWrite)، وما نبدأ كتابة جديدة لنفس (شخص+فقرة) قبل ما تخلص السابقة —
// بدون هذا، كتابتين متداخلتين تضاعفان السجلات بقاعدة البيانات
const persistRunning = new Map(); // key -> { promise, again }

async function writeUserPool(userId, poolType) {
  const db = getDb();
  if (!db) return;
  const entries = getUserBucket(userId)[poolType];
  const ops = [{ deleteMany: { filter: { userId, poolType } } }];
  for (const e of entries) ops.push({ insertOne: { document: { ...e, userId, poolType } } });
  await db.collection("personalHistory").bulkWrite(ops, { ordered: true });
}

async function persistUserPool(userId, poolType) {
  if (!getDb()) return;
  const key = `${userId}|${poolType}`;
  const running = persistRunning.get(key);
  if (running) {
    running.again = true; // تتعاد بعد الجارية بآخر بيانات
    return running.promise;
  }
  const state = { again: false, promise: null };
  state.promise = (async () => {
    try {
      do {
        state.again = false;
        try {
          await writeUserPool(userId, poolType);
        } catch (err) {
          console.error("خطأ حفظ السجل الشخصي:", err.message);
        }
      } while (state.again);
    } finally {
      persistRunning.delete(key); // ما يتراكم شي بالـMap
    }
  })();
  persistRunning.set(key, state);
  return state.promise;
}

// يسجل نتيجة جديدة لتاريخ شخص معين — بعكس leaderboard، هنا كل نتيجة تُضاف
// (مو استبدال)، ونحتفظ بأفضل STORE_CAP نتيجة بس (الأسرع)
function record(poolType, entry) {
  if (!POOL_TYPES.includes(poolType)) return;
  const bucket = getUserBucket(entry.userId);
  bucket[poolType].push(entry);
  bucket[poolType].sort((a, b) => a.elapsed - b.elapsed);
  if (bucket[poolType].length > STORE_CAP) {
    bucket[poolType].length = STORE_CAP;
  }
  // ✅ مؤجلة ومجمّعة الحين (مو فورية) — راجع schedulePersist فوق
  schedulePersist(entry.userId, poolType);
}


function getTop(userId, poolType, n = DISPLAY_CAP) {
  const bucket = history.get(userId);
  if (!bucket) return [];
  return (bucket[poolType] || []).slice(0, n);
}

// يمسح بس أفضل نتيجة (الأسرع) من تاريخ شخص بفقرة معينة — يُستخدم مع
// .ريسيت توب <نوع> <شخص> عشان يبقى متزامن مع لوحة الصدارة العامة (اللي
// أصلاً تحتفظ بنفس هذي النتيجة بالضبط كسجلها الوحيد لهذا الشخص). باقي
// تاريخه الشخصي (بقية أفضل 10 نتائج) يبقى كامل بدون أي تأثير. يرجع
// النتيجة التالية اللي صارت الأفضل بعد الحذف (لو موجودة)، عشان المستدعي
// يقدر يدخلها تلقائياً بلوحة الصدارة لو تستاهل مركز فيها
function removeTopEntry(poolType, userId) {
  const bucket = history.get(userId);
  if (!bucket || !bucket[poolType] || bucket[poolType].length === 0) return null;
  bucket[poolType].shift(); // القائمة مرتبة تصاعدياً (الأسرع أول) — نشيل بس أول عنصر
  persistUserPool(userId, poolType);
  return bucket[poolType][0] || null;
}

// يشيل أفضل نتيجة (الأسرع) ويرجّعها مع باقي النتائج — للحذف الإداري
function popTopEntry(poolType, userId) {
  const bucket = history.get(userId);
  if (!bucket || !bucket[poolType] || bucket[poolType].length === 0) return { removed: null, remaining: [] };
  const removed = bucket[poolType].shift();
  persistUserPool(userId, poolType);
  return { removed, remaining: [...bucket[poolType]] };
}

// يحذف نتيجة بعينها (نفس الوقت ونفس لحظة التسجيل) من تاريخ شخص بفقرة
function removeEntryMatching(userId, poolType, entry) {
  const bucket = history.get(userId);
  if (!bucket || !bucket[poolType] || !entry) return false;
  const idx = bucket[poolType].findIndex((e) => e.ts === entry.ts && e.elapsed === entry.elapsed);
  if (idx === -1) return false;
  bucket[poolType].splice(idx, 1);
  persistUserPool(userId, poolType);
  return true;
}

// يمسح كل نتائج شخص بفقرة وحدة، ويرجع عددها
function clearPool(userId, poolType) {
  const bucket = history.get(userId);
  if (!bucket || !bucket[poolType] || bucket[poolType].length === 0) return 0;
  const n = bucket[poolType].length;
  bucket[poolType] = [];
  persistUserPool(userId, poolType);
  return n;
}

// يمسح تاريخ شخص بكل الفقرات (يُستخدم مع .ريسيت توب بدون نوع، أو
// .ازالة تصفير)
function removeUser(userId) {
  const bucket = history.get(userId);
  if (!bucket) return;
  for (const t of POOL_TYPES) {
    if (bucket[t].length > 0) {
      bucket[t] = [];
      persistUserPool(userId, t);
    }
  }
}

// يمسح تاريخ كل الأشخاص بفقرة معينة (أو كل الفقرات لو ما تحدد نوع) —
// يُستخدم مع .ريسيت توب بدون منشن/اسم (تصفير شامل)
function resetAll(poolType) {
  const db = getDb();
  for (const [userId, bucket] of history.entries()) {
    if (poolType) {
      if (bucket[poolType].length > 0) bucket[poolType] = [];
    } else {
      for (const t of POOL_TYPES) bucket[t] = [];
    }
  }
  if (!db) return;
  (async () => {
    try {
      const col = db.collection("personalHistory");
      if (poolType) await col.deleteMany({ poolType });
      else await col.deleteMany({});
    } catch (err) {
      console.error("خطأ تصفير السجل الشخصي:", err.message);
    }
  })();
}

// عند أول تشغيل بعد إضافة هذي الميزة، نبذر تاريخ كل شخص بأفضل نتيجة له
// موجودة أصلاً بلوحة الصدارة العامة (leaderboard) — عشان تظهر بـ.نقاطي
// فورًا بدون ما يحتاج يلعب من جديد. آمنة نكررها كل تشغيل (idempotent):
// لو الشخص عنده تاريخ أصلاً بهذي الفقرة، نتخطاه ولا نكرر
// يبذر تاريخ شخصي من بيانات لوحة صدارة موجودة أصلاً، لكن بس للفقرات
// اللي فعلاً عندها تاريخ شخصي (POOL_TYPES هنا) — أي نوع لوحة صدارة ثاني
// (زي "writing2".."writing5" المستخدمة لأمر .توب كت <رقم> فقط، بدون أي
// تاريخ شخصي مقابل) نتجاهله بأمان بدل ما نحاول نوصل لمفتاح مو موجود
function seedFromLeaderboard(leaderboardEntries, poolType) {
  if (!POOL_TYPES.includes(poolType)) return;
  for (const e of leaderboardEntries) {
    const bucket = getUserBucket(e.userId);
    if (bucket[poolType].length > 0) continue; // عنده تاريخ أصلاً، تخطاه
    bucket[poolType].push({ userId: e.userId, displayName: e.displayName, elapsed: e.elapsed, answer: e.answer, ts: e.ts });
    persistUserPool(e.userId, poolType);
  }
}

async function loadFromDb() {
  const db = getDb();
  if (!db) return;
  try {
    const docs = await db.collection("personalHistory").find({}).toArray();
    let count = 0;
    for (const doc of docs) {
      const bucket = getUserBucket(doc.userId);
      // تخطي تكرارات قديمة (نفس النتيجة بالضبط انكتبت أكثر من مرة)
      if (bucket[doc.poolType] && bucket[doc.poolType].some((e) => e.ts === doc.ts && e.elapsed === doc.elapsed)) continue;
      if (bucket[doc.poolType]) {
        bucket[doc.poolType].push({
          userId: doc.userId,
          displayName: doc.displayName,
          elapsed: doc.elapsed,
          answer: doc.answer,
          ts: doc.ts,
          ...(doc.wc ? { wc: doc.wc } : {}),
        });
        count++;
      }
    }
    for (const bucket of history.values()) {
      for (const t of POOL_TYPES) bucket[t].sort((a, b) => a.elapsed - b.elapsed);
    }
    console.log(`📥 تحميل ${count} سجل تاريخ شخصي من قاعدة البيانات.`);
  } catch (err) {
    console.error("خطأ تحميل السجل الشخصي:", err.message);
  }
}

// يفرّغ كل الكتابات المؤجلة فورًا (يُستخدم وقت إغلاق البرنامج بأمان،
// عشان ما نخسر آخر بضع ثواني من النتائج لو انطفى السيرفر بالمنتصف)
async function flushPending() {
  const entries = [...pendingPersistTimers.entries()];
  pendingPersistTimers.clear();
  for (const [key, timer] of entries) {
    clearTimeout(timer);
    const [userId, poolType] = key.split("|");
    await persistUserPool(userId, poolType);
  }
  await Promise.all([...persistRunning.values()].map((st) => st.promise));
}

module.exports = { POOL_TYPES, record, getTop, removeUser, removeTopEntry, popTopEntry, removeEntryMatching, clearPool, resetAll, seedFromLeaderboard, loadFromDb, flushPending };
